import { t as tr } from "./app-i18n.js";

/** @typedef {"escape" | "outside"} NameCancelReason */
/** @typedef {{onCancel(reason?: NameCancelReason): void, onSubmit(input: HTMLInputElement): unknown}} FormCallbacks */
/** @type {Set<HTMLFormElement>} */
const savingNames = new Set();
/** @type {WeakMap<Element, () => void>} */
const cancelNameEdits = new WeakMap();
let watchingNameClicks = false;

export function hasPendingInlineNameSave() {
  return savingNames.size > 0;
}

function watchNameClicks() {
  if (watchingNameClicks) return;
  watchingNameClicks = true;
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Node) || (target instanceof Element && target.closest("#language-select, #ux-dialog"))) return;
    for (const form of document.querySelectorAll("form[data-inline-name-edit]")) {
      if (form instanceof HTMLFormElement && !form.contains(target)) {
        const cancel = cancelNameEdits.get(form);
        if (cancel && !savingNames.has(form)) window.setTimeout(cancel);
      }
    }
  }, true);
}

/** @typedef {{validateName?: (value: string) => string, nameSaveErrorMessage?: string}} NameValidation */
/** @param {HTMLFormElement} form @param {HTMLInputElement} input @param {FormCallbacks & NameValidation & {validate(): boolean}} handlers */
function bindInlineNameEditing(form, input, { onCancel, onSubmit, validate, validateName, nameSaveErrorMessage }) {
  let composing = false;
  let compositionEnter = false;
  let closed = false;
  const error = document.createElement("div");
  error.className = "danger";
  error.dataset.inlineNameError = "";
  error.setAttribute("role", "alert");
  error.hidden = true;
  if (validateName && input.id) {
    error.id = `${input.id}-error`;
    input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), error.id].filter(Boolean).join(" "));
  }
  form.dataset.inlineNameEdit = "";
  form.append(error);
  /** @param {NameCancelReason} [reason] */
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
    if ((event.relatedTarget instanceof Element && event.relatedTarget.id === "language-select") || savingNames.has(form)) return;
    window.setTimeout(() => {
      if (!form.contains(document.activeElement)) cancel();
    });
  });
  const clearError = () => {
    error.hidden = true;
    error.textContent = "";
    if (validateName) input.removeAttribute("aria-invalid");
  };
  form.addEventListener("input", clearError);
  return async () => {
    if (closed || !form.isConnected || composing || compositionEnter || savingNames.has(form)) return;
    if (!validate()) return;
    clearError();
    const validationMessage = validateName?.(input.value);
    if (validationMessage) {
      error.textContent = validationMessage;
      error.hidden = false;
      input.setAttribute("aria-invalid", "true");
      return;
    }
    savingNames.add(form);
    form.setAttribute("aria-busy", "true");
    input.readOnly = true;
    try {
      await onSubmit(input);
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : String(failure);
      error.textContent = nameSaveErrorMessage || tr("Could not save the name: {reason}", { reason });
      error.hidden = false;
    } finally {
      input.readOnly = false;
      form.removeAttribute("aria-busy");
      savingNames.delete(form);
    }
  };
}

/** @param {FormCallbacks & NameValidation & {className: string, html: string, inputSelector: string, cancelOnFocusOut?: string, requiredMessage?: string, nameEdit?: boolean}} options */
export function createInlineTextForm({
  className,
  html,
  inputSelector,
  onSubmit,
  onCancel,
  cancelOnFocusOut = "empty",
  requiredMessage = "",
  nameEdit = false,
  validateName,
  nameSaveErrorMessage,
}) {
  const form = document.createElement("form");
  form.className = className;
  form.innerHTML = html;
  const input = /** @type {HTMLInputElement} */ (form.querySelector(inputSelector));
  const validate = () => {
    if (requiredMessage && !input.value.trim()) {
      input.setCustomValidity(requiredMessage);
      input.reportValidity();
      return false;
    }
    return true;
  };
  const submitName = nameEdit
    ? bindInlineNameEditing(form, input, { onCancel, onSubmit, validate, validateName, nameSaveErrorMessage })
    : null;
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
