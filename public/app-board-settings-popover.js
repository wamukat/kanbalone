// Keep the desktop settings form out of the sidebar's scrolling/clipping box.
export function createBoardSettingsPopover({ state, elements }, close) {
  const panel = elements.sidebarBoardActionsPanel;
  const desktop = matchMedia("(min-width: 901px)");
  const closeButton = panel.querySelector("[data-settings-close]");
  const supported = typeof panel.showPopover === "function" && typeof panel.hidePopover === "function";
  const toolbar = elements.shell.querySelector(".toolbar");

  function position() {
    // Search and view controls remain available while the non-modal panel is open.
    const top = Math.max(12, (toolbar?.getBoundingClientRect().bottom ?? 0) + 8);
    panel.style.setProperty("--settings-panel-top", `${top}px`);
  }

  function sync() {
    if (!supported) return;
    const visible = state.boardSettingsExpanded && !state.sidebarCollapsed
      && !elements.shell.classList.contains("custom-view-active") && !elements.sidebarBoardSection.hidden;
    const open = panel.matches(":popover-open");
    if (open && (!desktop.matches || !visible)) panel.hidePopover();
    if (desktop.matches) {
      position();
      panel.setAttribute("popover", "manual");
      if (visible && !panel.matches(":popover-open")) panel.showPopover();
    } else {
      panel.removeAttribute("popover");
    }
  }

  function dismiss() {
    close();
    elements.boardSettingsToggleButton.focus();
  }
  closeButton.addEventListener("click", dismiss);
  document.addEventListener("click", event => {
    if (!supported || !desktop.matches || !state.boardSettingsExpanded || !panel.matches(":popover-open")) return;
    const target = event.target;
    if (!(target instanceof Node) || panel.contains(target) || elements.boardSettingsToggleButton.contains(target)) return;
    // Confirmations opened from settings own their interaction until dismissed.
    if (document.querySelector("dialog[open]")) return;
    close();
  }, true);
  panel.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 || !supported || !desktop.matches) return;
    // The shared help listener closes its balloon at the document level first.
    if (panel.querySelector('[data-section-help][aria-expanded="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  });
  desktop.addEventListener("change", sync);
  if (toolbar && supported) new ResizeObserver(position).observe(toolbar);
  return { sync, focus: () => { if (supported && desktop.matches) closeButton.focus({ preventScroll: true }); } };
}
