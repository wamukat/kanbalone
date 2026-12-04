/** @param {Element} button @param {boolean} expanded */
export function setSectionHelpExpanded(button, expanded) {
  const panel = document.getElementById(button.getAttribute("aria-controls") ?? "");
  if (!panel) return;
  button.setAttribute("aria-expanded", String(expanded));
  panel.hidden = !expanded;
}

export function bindSectionHelp() {
  document.addEventListener("click", event => {
    const button = event.target instanceof Element && event.target.closest("button[data-section-help]");
    if (!button) return;
    setSectionHelpExpanded(button, button.getAttribute("aria-expanded") !== "true");
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229 || !(event.target instanceof Element)) return;
    const selector = "button[data-section-help][aria-expanded=true]";
    const scope = event.target.closest("[data-section-help-scope]");
    const inputPanel = event.target.getAttribute("data-section-help-target");
    const inputHelp = inputPanel && [...document.querySelectorAll(selector)].find(candidate =>
      candidate.getAttribute("aria-controls") === inputPanel && candidate.getClientRects().length);
    const button = event.target.closest(selector) ?? inputHelp ?? (scope && [...scope.querySelectorAll(selector)].find(candidate =>
      candidate.closest("[data-section-help-scope]") === scope && candidate.getClientRects().length));
    if (!(button instanceof HTMLButtonElement)) return;
    event.preventDefault();
    event.stopPropagation();
    setSectionHelpExpanded(button, false);
    button.focus();
  }, true);
}
