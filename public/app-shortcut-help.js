import { t } from "./app-i18n.js";
import { createCharacterShortcutGuard } from "./app-shortcut-policy.js";

export function initializeShortcutHelp() {
  const button = document.querySelector('#shortcut-help-button');
  const dialog = document.querySelector('#shortcut-help-dialog');
  const hint = document.querySelector('#shortcut-hint');
  const dismiss = document.querySelector('#shortcut-hint-dismiss');
  const close = document.querySelector('#shortcut-help-close');
  const storageKey = 'kanbalone:shortcut-hint-dismissed';
  const allowed = createCharacterShortcutGuard();
  let origin = null;
  const row = (keys, label) => `<div class="shortcut-row"><dt><kbd>${keys}</kbd></dt><dd>${t(label)}</dd></div>`;
  const section = (title, rows) => `<section><h3>${t(title)}</h3><dl>${rows.map(args => row(...args)).join('')}</dl></section>`;
  document.querySelector('#shortcut-help-content').innerHTML = [
    section('Across the screen', [
      ['N', 'Create a ticket on the current board'],
      ['/', 'Focus the visible search field'],
      ['?', 'Open keyboard shortcuts'],
    ]),
    section('On a ticket', [
      ['↑ ↓', 'Move between tickets (Kanban / List)'],
      ['← →', 'Move between lanes (Kanban)'],
      ['Enter', 'Open the focused ticket'],
      ['M', 'Move the focused ticket to a lane (Kanban / List)'],
      ['Esc', 'Return to search (Kanban / List)'],
    ]),
    section('While editing', [
      ['Ctrl / ⌘ + Enter', 'Save the ticket, comment or Task; confirm a dialog'],
      ['Esc', 'Close or cancel the current operation; unsaved ticket edits ask before discarding'],
      ['Tab / Shift + Tab', 'Move between controls'],
    ]),
  ].join('');
  function remember() {
    hint.hidden = true;
    try { localStorage.setItem(storageKey, '1'); } catch { /* Keep this session usable without storage. */ }
  }
  function open() {
    if (document.querySelector('dialog[open]')) return;
    origin = document.activeElement;
    dialog.showModal();
    remember();
    close.focus();
  }
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (origin instanceof HTMLElement && origin.isConnected && origin.getClientRects().length) origin.focus({ preventScroll: true });
  });
  button.addEventListener('click', open);
  dismiss.addEventListener('click', () => { remember(); button.focus({ preventScroll: true }); });
  document.addEventListener('keydown', event => {
    // ? commonly requires Shift: use the produced character, not a physical key.
    if (event.key !== '?' || !allowed(event)) return;
    event.preventDefault();
    open();
  });
  try { hint.hidden = localStorage.getItem(storageKey) === '1'; } catch { hint.hidden = false; }
}
