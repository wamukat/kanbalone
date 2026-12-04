// @ts-check
import { t } from "./app-i18n.js";
import { createInlineTextForm } from "./app-inline-text-form.js";
import policy from "./operation-updater-policy.json" with { type: "json" };

const STORAGE_KEY = "kanbalone:operation-updater";
const invalidCharacters = new RegExp(policy.invalidCharacters, "u");
const routes = Object.entries(policy.routes).map(([route, methods]) => ({
  path: new RegExp(`^${route.replace(/:\w+/gu, "[^/]+")}$`, "u"),
  methods,
}));

/** @param {unknown} value @returns {value is string} */
function isValidUpdater(value) {
  return typeof value === "string" && Boolean(value.trim()) && [...value].length <= policy.maxLength && !invalidCharacters.test(value);
}

function readUpdater() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isValidUpdater(stored)) return stored;
  } catch {
    // The default is usable with browser storage disabled.
  }
  return policy.defaultBrowserUpdater;
}

/** @param {string} value */
function saveUpdater(value) {
  const previous = localStorage.getItem(STORAGE_KEY);
  if (previous === value) return;
  localStorage.setItem(STORAGE_KEY, value);
  let stored;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    // A write with failed readback must not change subsequent attribution.
    if (previous === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, previous);
    throw error;
  }
  if (stored !== value) throw new Error("Updater was not stored");
}

/** @param {URL} url @param {RequestInit} init @param {string} origin @returns {RequestInit} */
export function withOperationUpdater(url, init, origin) {
  const method = init.method?.toUpperCase() ?? "GET";
  if (url.origin !== origin || !routes.some(route => route.methods.includes(method) && route.path.test(url.pathname))) return init;
  if (init.body == null) return { ...init, body: JSON.stringify({ updater: readUpdater() }) };
  if (typeof init.body !== "string") return init;
  try {
    const body = JSON.parse(init.body);
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return { ...init, body: JSON.stringify({ ...body, updater: readUpdater() }) };
    }
  } catch {
    // Let the API report an invalid JSON body as usual.
  }
  return init;
}

export function bindOperationUpdaterSettings() {
  const host = document.querySelector("#operation-updater-host");
  const display = document.querySelector("#operation-updater-value");
  const button = document.querySelector("#edit-operation-updater");
  const row = button?.parentElement;
  if (!host || !(display instanceof HTMLElement) || !(button instanceof HTMLButtonElement) || !row) return () => false;

  /** @type {{form: HTMLFormElement, input: HTMLInputElement} | null} */
  let edit = null;
  const hasDraft = () => edit !== null && edit.input.value !== edit.input.defaultValue;
  const refresh = (value = readUpdater()) => {
    display.textContent = value;
    display.title = value;
    if (edit && edit.input.value !== value) edit.input.value = edit.input.defaultValue = value;
  };
  refresh();
  window.addEventListener("storage", event => {
    if ((event.key === STORAGE_KEY || event.key === null) && !hasDraft()) refresh();
  });
  const finish = (restoreFocus = false, value = readUpdater()) => {
    edit?.form.remove();
    edit = null;
    row.hidden = false;
    refresh(value);
    if (restoreFocus) button.focus({ preventScroll: true });
  };
  button.addEventListener("click", () => {
    if (edit) return;
    const form = createInlineTextForm({
      className: "sidebar-board-name-form",
      html: `<input id="operation-updater" type="text" autocomplete="off" aria-label="${t("Updater")}" aria-describedby="operation-updater-help" />`,
      inputSelector: "#operation-updater",
      nameEdit: true,
      nameEditScope: host.closest("[data-section-help-scope]"),
      validateName: value => isValidUpdater(value) ? ""
        : t("Enter an updater of 1 to 80 valid Unicode characters, with at least one non-whitespace character and no control characters."),
      nameSaveErrorMessage: t("Updater could not be saved. Allow browser storage and try again."),
      onCancel: reason => finish(reason === "escape"),
      onSubmit: input => {
        saveUpdater(input.value);
        finish(form.contains(document.activeElement), input.value);
      },
    });
    form.id = "operation-updater-form";
    const input = form.querySelector("input");
    if (!input) return;
    input.value = input.defaultValue = readUpdater();
    edit = { form, input };
    row.hidden = true;
    host.append(form);
    requestAnimationFrame(() => {
      if (form.isConnected) input.select();
    });
  });
  return hasDraft;
}
