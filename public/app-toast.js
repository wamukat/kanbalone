import { t, translateError } from "./app-i18n.js";
export function createToastModule(state, elements) {
  let currentToast;

  function showToast(message, kind = "info", action) {
    function dismiss() {
      if (currentToast !== dismiss) return;
      clearTimeout(state.toastTimer);
      currentToast = undefined;
      elements.toast.hidden = true;
    }
    currentToast = dismiss;
    elements.toast.textContent = kind === "error" ? translateError(message) : message;
    elements.toast.dataset.kind = kind;
    if (action?.filterContext) elements.toast.dataset.filterContext = action.filterContext;
    else delete elements.toast.dataset.filterContext;
    elements.toast.hidden = false;
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
    }
    if (action) {
      const link = action.run ? document.createElement("button") : document.createElement("a");
      const close = document.createElement("button");
      link.textContent = action.label;
      if (link instanceof HTMLButtonElement) {
        link.type = "button";
        link.className = "toast-action";
        link.onclick = async () => {
          if (link.getAttribute("aria-disabled") === "true") return;
          const hadFocus = document.activeElement === link;
          link.setAttribute("aria-disabled", "true");
          let restoreFocus;
          try {
            restoreFocus = await action.run(() => currentToast === dismiss);
          } finally {
            link.removeAttribute("aria-disabled");
            if (hadFocus && restoreFocus && currentToast === dismiss) {
              link.focus({ preventScroll: true });
            }
          }
        };
      } else {
        link.href = action.href;
        link.addEventListener("click", event => {
          if (!action.open || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          dismiss();
          void action.open().then(handled => {
            if (!handled) window.location.assign(action.href);
          });
        });
      }
      close.type = "button";
      close.textContent = "×";
      close.setAttribute("aria-label", t("Dismiss"));
      close.onclick = () => {
        dismiss();
        document.querySelector("#search-input")?.focus({ preventScroll: true });
      };
      if (action.run) {
        const status = document.createElement("span");
        status.setAttribute("role", "status");
        status.textContent = elements.toast.textContent;
        elements.toast.replaceChildren(status);
      }
      elements.toast.append(" ", link, close);
    } else {
      state.toastTimer = window.setTimeout(dismiss, 2800);
    }
    return dismiss;
  }

  return { showToast };
}
