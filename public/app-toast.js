import { t, translateError } from "./app-i18n.js";
export function createToastModule(state, elements) {
  function showToast(message, kind = "info", action) {
    elements.toast.textContent = kind === "error" ? translateError(message) : message;
    elements.toast.dataset.kind = kind;
    if (action?.filterContext) elements.toast.dataset.filterContext = action.filterContext;
    else delete elements.toast.dataset.filterContext;
    elements.toast.hidden = false;
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
    }
    if (action) {
      const link = document.createElement("a");
      const close = document.createElement("button");
      link.href = action.href;
      link.textContent = action.label;
      link.addEventListener("click", event => {
        if (!action.open || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        elements.toast.hidden = true;
        void action.open().then(handled => {
          if (!handled) window.location.assign(action.href);
        });
      });
      close.type = "button";
      close.textContent = "×";
      close.setAttribute("aria-label", t("Dismiss"));
      close.onclick = () => {
        elements.toast.hidden = true;
        document.querySelector("#search-input")?.focus({ preventScroll: true });
      };
      elements.toast.append(" ", link, close);
    } else {
      state.toastTimer = window.setTimeout(() => {
        elements.toast.hidden = true;
      }, 2800);
    }
  }

  return { showToast };
}
