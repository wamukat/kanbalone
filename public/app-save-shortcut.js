// Shared IME lifetime and modifier policy; each consumer owns save eligibility.
export function createSaveShortcutGuard(root) {
  let compositionTarget = null;
  const start = event => { compositionTarget = event.target; };
  const clear = event => { if (event.target === compositionTarget) compositionTarget = null; };
  root.addEventListener("compositionstart", start);
  root.addEventListener("compositionend", clear);
  root.addEventListener("focusout", clear);
  const isComposing = event => event.isComposing || event.keyCode === 229 || event.target === compositionTarget;
  return {
    isComposing,
    matches: event => !event.defaultPrevented && !isComposing(event)
      && event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey,
    get composing() { return Boolean(compositionTarget); },
    reset() { compositionTarget = null; },
  };
}
