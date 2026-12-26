import { t } from "./app-i18n.js";
import { icon } from "./icons.js";

export function bindTicketLightbox(view, editor) {
  // Body, Tasks and comments render independently, including after inline saves.
  view.addEventListener("load", ({ target }) => {
    if (!(target instanceof HTMLImageElement) || target.closest("a, button")
      || !/^\/api\/attachments\/[a-f0-9]{64}$/.test(target.getAttribute("src") ?? "")) return;
    target.classList.add("ticket-attachment");
    target.tabIndex = 0;
    target.setAttribute("role", "button");
    target.setAttribute("aria-haspopup", "dialog");
    target.setAttribute("aria-label", [t("Enlarge image"), target.alt].filter(Boolean).join(" — "));
    if (!target.title) target.title = t("Enlarge image");
  }, true);

  view.addEventListener("keydown", event => {
    if (!event.target.matches("img.ticket-attachment") || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) event.target.click();
  });

  view.addEventListener("click", ({ target }) => {
    if (!target.matches("img.ticket-attachment")) return;
    const images = Array.from(view.querySelectorAll("img.ticket-attachment"))
      .filter(image => image.getClientRects().length && !image.closest("[inert]"));
    const index = images.indexOf(target);
    if (index >= 0) openLightbox(editor, images, index);
  });
}

function openLightbox(editor, images, index) {
  const dialog = document.createElement("dialog");
  dialog.className = "ticket-lightbox";
  dialog.setAttribute("aria-label", t("Image viewer"));
  const image = document.createElement("img");
  const counter = document.createElement("output");
  function show(step) {
    index = (index + step + images.length) % images.length;
    image.style.setProperty("--image-ratio", images[index].naturalWidth / images[index].naturalHeight);
    image.src = images[index].getAttribute("src");
    image.alt = images[index].alt;
    counter.textContent = `${index + 1} / ${images.length}`;
  }
  function control(name, label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "icon-button lightbox-" + name;
    button.title = t(label);
    button.setAttribute("aria-label", t(label));
    button.innerHTML = icon(name);
    button.addEventListener("click", action);
    dialog.append(button);
  }
  control("x", "Close", () => dialog.close());
  if (images.length > 1) {
    dialog.append(counter);
    control("chevron-left", "Previous image", () => show(-1));
    control("chevron-right", "Next image", () => show(1));
    dialog.addEventListener("keydown", event => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      show(event.key === "ArrowLeft" ? -1 : 1);
    });
  }
  dialog.append(image);
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
  const close = () => dialog.close();
  // History traversal can reuse the open editor for another ticket.
  window.addEventListener("popstate", close);
  editor.addEventListener("close", close);
  dialog.addEventListener("close", () => {
    window.removeEventListener("popstate", close);
    editor.removeEventListener("close", close);
    dialog.remove();
  });
  show(0);
  document.body.append(dialog);
  dialog.showModal();
}
