// @ts-check

(() => {
  const storageKey = "kanbalone:appearance";
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;

  /** @param {string | null} value */
  function normalize(value) {
    return value === "light" || value === "dark" ? value : "system";
  }

  let preference = normalize(null);
  try {
    preference = normalize(localStorage.getItem(storageKey));
  } catch {
    // The system preference works even when browser storage is unavailable.
  }

  function render() {
    root.dataset.colorScheme = preference === "system"
      ? (system.matches ? "dark" : "light")
      : preference;
  }

  // Apply the stored appearance before the stylesheet and page are painted.
  render();
  system.addEventListener("change", () => {
    if (preference === "system") render();
  });

  document.addEventListener("DOMContentLoaded", () => {
    const select = document.querySelector("#appearance-select");
    const notice = document.querySelector("#appearance-save-notice");
    const couldNotSave = document.querySelector("#appearance-save-message");
    if (!(select instanceof HTMLSelectElement) || !notice || !couldNotSave) return;
    select.value = preference;
    select.disabled = false;
    select.addEventListener("change", () => {
      preference = normalize(select.value);
      render();
      try {
        localStorage.setItem(storageKey, preference);
        notice.textContent = "";
      } catch {
        notice.textContent = couldNotSave.textContent;
      }
    });
  }, { once: true });
})();
