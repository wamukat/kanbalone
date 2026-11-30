import { createSaveShortcutGuard } from "./app-save-shortcut.js";

// Character shortcuts must never consume text entry or escape an active modal.
export function createCharacterShortcutGuard(root = document) {
  const composition = createSaveShortcutGuard(root);
  return event => {
    const target = event.target;
    return !event.defaultPrevented && !event.repeat && !composition.isComposing(event)
      && !event.ctrlKey && !event.metaKey && !event.altKey
      && !document.querySelector('dialog[open]')
      && !(target instanceof Element && (target.closest('input, textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"]')
        || (target instanceof HTMLElement && target.isContentEditable)));
  };
}
