/** @param {Element} button @param {boolean} expanded */
export function setSectionHelpExpanded(button, expanded) {
  const panel = document.getElementById(button.getAttribute("aria-controls") ?? "");
  if (!panel) return;
  button.setAttribute("aria-expanded", String(expanded));
  const nativePopover = typeof panel.showPopover === "function";
  if (!expanded && nativePopover && panel.matches(":popover-open")) panel.hidePopover();
  panel.hidden = !expanded;
  if (expanded) {
    panel.classList.add("section-help-balloon");
    panel.setAttribute("role", "tooltip");
    const descriptions = new Set((button.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean));
    descriptions.add(panel.id);
    button.setAttribute("aria-describedby", [...descriptions].join(" "));
    if (nativePopover) {
      panel.setAttribute("popover", "manual");
      panel.showPopover();
    }
    positionSectionHelp(button, panel);
  }
}

/** @param {Element} button @param {HTMLElement} panel */
function positionSectionHelp(button, panel) {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? window.innerWidth;
  const height = viewport?.height ?? window.innerHeight;
  const margin = 8;
  panel.style.maxWidth = `${Math.max(0, width - margin * 2)}px`;
  panel.style.maxHeight = `${Math.max(0, height - margin * 2)}px`;
  const rect = button.getBoundingClientRect();
  if (!button.getClientRects().length || rect.bottom <= top || rect.top >= top + height ||
      rect.right <= left || rect.left >= left + width) {
    setSectionHelpExpanded(button, false);
    return;
  }
  for (let ancestor = button.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(ancestor).overflowY)) continue;
    const bounds = ancestor.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
      setSectionHelpExpanded(button, false);
      return;
    }
  }
  const box = panel.getBoundingClientRect();
  const below = rect.bottom + margin;
  const y = below + box.height <= top + height - margin ? below : rect.top - margin - box.height;
  panel.style.left = `${Math.max(left + margin, Math.min(rect.left, left + width - margin - box.width))}px`;
  panel.style.top = `${Math.max(top + margin, Math.min(y, top + height - margin - box.height))}px`;
}

export function bindSectionHelp() {
  const balloons = () => document.querySelectorAll("button[data-section-help][aria-expanded=true]");
  const positionBalloons = () => balloons().forEach(button => {
    const panel = document.getElementById(button.getAttribute("aria-controls") ?? "");
    if (panel) positionSectionHelp(button, panel);
  });
  document.addEventListener("click", event => {
    const button = event.target instanceof Element && event.target.closest("button[data-section-help]");
    for (const open of balloons()) {
      const panel = document.getElementById(open.getAttribute("aria-controls") ?? "");
      if (open !== button && !(event.target instanceof Node && panel?.contains(event.target))) setSectionHelpExpanded(open, false);
    }
    if (!button) return;
    setSectionHelpExpanded(button, button.getAttribute("aria-expanded") !== "true");
  });
  document.addEventListener("focusin", event => {
    if (!(event.target instanceof Element)) return;
    for (const button of balloons()) {
      const panelId = button.getAttribute("aria-controls");
      const panel = document.getElementById(panelId ?? "");
      const scope = button.closest("[data-section-help-scope]");
      if (!button.contains(event.target) && !event.target.contains(button) && !panel?.contains(event.target) &&
          event.target.getAttribute("data-section-help-target") !== panelId && !scope?.contains(event.target)) {
        setSectionHelpExpanded(button, false);
      }
    }
  });
  document.addEventListener("scroll", event => {
    if (!(event.target instanceof Element && event.target.closest(".section-help-balloon"))) positionBalloons();
  }, true);
  window.addEventListener("resize", positionBalloons);
  window.visualViewport?.addEventListener("resize", positionBalloons);
  window.visualViewport?.addEventListener("scroll", positionBalloons);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229 || !(event.target instanceof Element)) return;
    const selector = "button[data-section-help][aria-expanded=true]";
    const scope = event.target.closest("[data-section-help-scope]");
    const inputPanel = event.target.getAttribute("data-section-help-target");
    const inputHelp = inputPanel && [...document.querySelectorAll(selector)].find(candidate =>
      candidate.getAttribute("aria-controls") === inputPanel && candidate.getClientRects().length);
    const button = event.target.closest(selector) ?? inputHelp ?? (scope && [...scope.querySelectorAll(selector)].find(candidate =>
      candidate.closest("[data-section-help-scope]") === scope && candidate.getClientRects().length)) ??
      [...balloons()].find(candidate => candidate.getClientRects().length);
    if (!(button instanceof HTMLButtonElement)) return;
    event.preventDefault();
    event.stopPropagation();
    setSectionHelpExpanded(button, false);
    button.focus();
  }, true);
}
