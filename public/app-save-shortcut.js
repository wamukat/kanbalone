// Shared IME lifetime and modifier policy; each consumer owns save eligibility.
/** @param {Document | HTMLElement} root */
export function createSaveShortcutGuard(root) {
  /** @type {EventTarget | null} */
  let compositionTarget = null;
  /** @param {Event} event */
  const start = event => { compositionTarget = event.target; };
  /** @param {Event} event */
  const clear = event => { if (event.target === compositionTarget) compositionTarget = null; };
  root.addEventListener("compositionstart", start);
  root.addEventListener("compositionend", clear);
  root.addEventListener("focusout", clear);
  /** @param {KeyboardEvent} event */
  const isComposing = event => event.isComposing || event.keyCode === 229 || event.target === compositionTarget;
  /** @param {KeyboardEvent} event */
  const matches = event => !event.defaultPrevented && !isComposing(event)
    && event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  return {
    isComposing,
    matches,
    get composing() { return Boolean(compositionTarget); },
    reset() { compositionTarget = null; },
  };
}
