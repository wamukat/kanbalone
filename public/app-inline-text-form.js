import { t as tr } from "./app-i18n.js";

const savingNames = new Set();
const cancelNameEdits = new WeakMap();
let watchingNameClicks = false;

export function hasPendingInlineNameSave() {
  return savingNames.size > 0;
}

function watchNameClicks() {
  if (watchingNameClicks) return;
  watchingNameClicks = true;
  document.addEventListener("click", (event) => {
    if (event.target.closest?.("#language-select, #ux-dialog")) return;
    for (const form of document.querySelectorAll("form[data-inline-name-edit]")) {
      if (!form.contains(event.target)) {
        const cancel = cancelNameEdits.get(form);
        if (!savingNames.has(form)) window.setTimeout(cancel);
      }
    }
  }, true);
}

function bindInlineNameEditing(form, input, { onCancel, onSubmit, validate }) {
  let composing = false;
  let compositionEnter = false;
  let closed = false;
  const error = document.createElement("div");
  error.className = "danger";
  error.dataset.inlineNameError = "";
  error.setAttribute("role", "alert");
  error.hidden = true;
  form.dataset.inlineNameEdit = "";
  form.append(error);
  const cancel = (reason = "outside") => {
    if (closed || !form.isConnected || savingNames.has(form)) return;
    closed = true;
    onCancel(reason);
  };
  cancelNameEdits.set(form, cancel);
  watchNameClicks();
  form.addEventListener("compositionstart", () => { composing = true; });
  form.addEventListener("compositionend", () => { composing = false; });
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    const imeKey = composing || event.isComposing || event.keyCode === 229;
    if (event.key === "Enter") compositionEnter = imeKey;
    if (imeKey) {
      // Leave the key's default action with the IME.
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape" || event.target === input) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") cancel("escape");
      else if (!event.repeat) form.requestSubmit();
    }
  });
  form.addEventListener("keyup", (event) => {
    if (event.key === "Enter") compositionEnter = false;
  });
  form.addEventListener("focusout", (event) => {
    if (event.relatedTarget?.id === "language-select" || savingNames.has(form)) return;
    window.setTimeout(() => {
      if (!form.contains(document.activeElement)) cancel();
    });
  });
  const clearError = () => {
    error.hidden = true;
    error.textContent = "";
  };
  form.addEventListener("input", clearError);
  return async () => {
    if (closed || !form.isConnected || composing || compositionEnter || savingNames.has(form)) return;
    if (!validate()) return;
    clearError();
    savingNames.add(form);
    form.setAttribute("aria-busy", "true");
    input.readOnly = true;
    try {
      await onSubmit(input);
    } catch (failure) {
      error.textContent = tr("Could not save the name: {reason}", { reason: failure.message });
      error.hidden = false;
    } finally {
      input.readOnly = false;
      form.removeAttribute("aria-busy");
      savingNames.delete(form);
    }
  };
}

export function createInlineTextForm({
  className,
  html,
  inputSelector,
  onSubmit,
  onCancel,
  cancelOnFocusOut = "empty",
  requiredMessage = "",
  nameEdit = false,
}) {
  const form = document.createElement("form");
  form.className = className;
  form.innerHTML = html;
  const input = form.querySelector(inputSelector);
  const validate = () => {
    if (requiredMessage && !input.value.trim()) {
      input.setCustomValidity(requiredMessage);
      input.reportValidity();
      return false;
    }
    return true;
  };
  const submitName = nameEdit ? bindInlineNameEditing(form, input, { onCancel, onSubmit, validate }) : null;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitName) await submitName();
    else if (validate()) await onSubmit(input);
  });
  form.addEventListener("input", () => {
    if (requiredMessage) input.setCustomValidity("");
  });
  if (!nameEdit) {
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCancel();
    });
    form.addEventListener("focusout", (event) => {
      // Language selection may open a discard confirmation. Keep this draft until
      // that choice is made, rather than cancelling it as the selector takes focus.
      if (event.relatedTarget === document.querySelector("#language-select")) return;
      window.setTimeout(() => {
        if (
          !form.contains(document.activeElement)
          && (cancelOnFocusOut === "always" || !input?.value.trim())
        ) {
          onCancel();
        }
      });
    });
  }

  requestAnimationFrame(() => {
    if (!nameEdit || form.isConnected) input?.focus();
  });

  return form;
}
