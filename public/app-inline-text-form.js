import { t as tr } from "./app-i18n.js";

/** @typedef {"escape" | "outside"} NameCancelReason */
/** @typedef {{onCancel(reason?: NameCancelReason): void, onSubmit(input: HTMLInputElement): unknown}} FormCallbacks */
/** @type {Set<HTMLFormElement>} */
const savingNames = new Set();
/** @type {WeakMap<Element, {scope: Element, cancel: () => void}>} */
const nameEdits = new WeakMap();
let watchingNameClicks = false;

export function hasPendingInlineNameSave() {
  return savingNames.size > 0;
}

/** @param {EventTarget | null} target */
function isBrowserDisplaySetting(target) {
  return target instanceof Element && target.closest("#language-select, #appearance-select, label[for='language-select'], label[for='appearance-select']") !== null;
}

function watchNameClicks() {
  if (watchingNameClicks) return;
  watchingNameClicks = true;
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Node) || isBrowserDisplaySetting(target) || (target instanceof Element && target.closest("#ux-dialog"))) return;
    for (const form of document.querySelectorAll("form[data-inline-name-edit]")) {
      if (form instanceof HTMLFormElement) {
        const edit = nameEdits.get(form);
        if (edit && !edit.scope.contains(target) && !savingNames.has(form)) window.setTimeout(edit.cancel);
      }
    }
  }, true);
}

// An IME can finish composition before the form's implicit Enter submission.
/** @param {HTMLFormElement} form */
function trackComposition(form) {
  let composing = false;
  let compositionEnter = false;
  form.addEventListener("compositionstart", () => { composing = true; });
  form.addEventListener("compositionend", () => { composing = false; });
  form.addEventListener("keydown", event => {
    if (event.key === "Enter") compositionEnter = composing || event.isComposing || event.keyCode === 229;
  });
  form.addEventListener("keyup", event => {
    if (event.key === "Enter") compositionEnter = false;
  });
  form.addEventListener("focusout", () => { composing = compositionEnter = false; });
  return (/** @type {KeyboardEvent | undefined} */ event = undefined) =>
    composing || (event ? event.isComposing || event.keyCode === 229 : compositionEnter);
}

/** @typedef {{validateName?: (value: string) => string, nameSaveErrorMessage?: string}} NameValidation */
/** @param {HTMLFormElement} form @param {HTMLInputElement} input @param {FormCallbacks & NameValidation & {validate(): boolean, nameEditScope?: Element | null}} handlers */
function bindInlineNameEditing(form, input, { onCancel, onSubmit, validate, validateName, nameSaveErrorMessage, nameEditScope }) {
  const scope = nameEditScope ?? form;
  const composing = trackComposition(form);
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
    scope.removeEventListener("focusout", handleFocusOut);
    onCancel(reason);
  };
  nameEdits.set(form, { scope, cancel });
  watchNameClicks();
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    if (composing(event)) {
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
  /** @param {Event} event */
  function handleFocusOut(event) {
    if (!(event instanceof FocusEvent)) return;
    if (isBrowserDisplaySetting(event.relatedTarget) || savingNames.has(form)) return;
    window.setTimeout(() => {
      if (!scope.contains(document.activeElement)) cancel();
    });
  }
  scope.addEventListener("focusout", handleFocusOut);
  const clearError = () => {
    error.hidden = true;
    error.textContent = "";
    if (validateName) input.removeAttribute("aria-invalid");
  };
  form.addEventListener("input", clearError);
  return async () => {
    if (closed || !form.isConnected || composing() || savingNames.has(form)) return;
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
      if (!form.isConnected) scope.removeEventListener("focusout", handleFocusOut);
    }
  };
}

/** @param {FormCallbacks & NameValidation & {className: string, html: string, inputSelector: string, cancelOnFocusOut?: string, requiredMessage?: string, nameEdit?: boolean, nameEditScope?: Element | null}} options */
export function createInlineTextForm({
  className,
  html,
  inputSelector,
  onSubmit,
  onCancel,
  cancelOnFocusOut = "empty",
  requiredMessage = "",
  nameEdit = false,
  nameEditScope,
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
    ? bindInlineNameEditing(form, input, { onCancel, onSubmit, validate, validateName, nameSaveErrorMessage, nameEditScope })
    : null;
  const composing = nameEdit ? null : trackComposition(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (composing?.()) return;
    if (submitName) await submitName();
    else if (validate()) await onSubmit(input);
  });
  form.addEventListener("input", () => {
    if (requiredMessage) input.setCustomValidity("");
  });
  if (!nameEdit) {
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" && event.key !== "Enter") return;
      if (composing?.(event)) {
        event.stopPropagation();
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCancel();
    });
    form.addEventListener("focusout", (event) => {
      // Language selection can ask about discarding this draft. Appearance is
      // applied in place. Both controls need to be reachable with the draft open.
      if (isBrowserDisplaySetting(event.relatedTarget)) return;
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
