import { t } from "./app-i18n.js";
import { inboxChanges } from "./app-inbox-render.js";
import { missingLane, missingTag } from "./app-custom-view-settings.js";

export function inboxRequestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function actionDefinitionsPath(boardId) {
  return `/api/boards/${boardId}/inbox-actions`;
}

export function createInboxActionEditor({ panel, catalog, boardId, api, sendJson, esc, closed, onSave, onClose }) {
  let current = catalog.find(board => board.id === boardId) ?? catalog[0];
  const forms = new Map();
  let loading = false;
  let saving = false;
  let result = "";
  let error = "";
  let selection = 0;
  const isDirty = () => [...forms.values()].some(form => JSON.stringify(form.actions) !== form.initial);

  function render() {
    const form = forms.get(current.id);
    const choices = catalog.map(board => `<option value="${board.id}" ${current.id === board.id ? "selected" : ""}>${esc(board.name)}</option>`);
    panel.innerHTML = `<header class="cv-header"><h2 id="custom-view-heading" tabindex="-1">${t("Actions by board")}</h2></header>
      <div class="cv-form inbox-action-editor" aria-busy="${loading || saving}">
        <label class="cv-field">${t("Board to configure")}<select id="inbox-action-board" ${saving ? "disabled" : ""}>${choices.join("")}</select></label>
        ${form ? form.actions.map(renderAction).join("") : loading ? `<p role="status">${t("Loading...")}</p>` : ""}
        ${result ? `<p role="status" class="inbox-saved">${esc(result)}</p>` : ""}
        <p class="cv-error" role="alert" ${error ? "" : "hidden"}>${esc(error)}</p>
        <div class="cv-actions">
          ${form ? `<button type="button" data-inbox-editor="add" ${saving || form.actions.length >= 100 ? "disabled" : ""}>${t("Add action")}</button>` :
            loading ? "" : `<button type="button" data-inbox-editor="reload">${t("Retry")}</button>`}
          <div class="cv-confirm-actions">
            <button type="button" data-inbox-editor="cancel" ${saving ? "disabled" : ""}>${isDirty() ? t("Cancel") : t("Back to inbox")}</button>
            ${form ? `<button type="button" class="primary-action" data-inbox-editor="save" ${saving || !valid(form) ? "disabled" : ""}>
              ${esc(t("Save actions for {board}", { board: current.name }))}</button>` : ""}
          </div>
        </div>
      </div>`;
  }

  function renderAction(action, index) {
    const field = name => `data-inbox-field="${name}" data-inbox-index="${index}" ${saving ? "disabled" : ""}`;
    const lanes = new Map(current.lanes.map(lane => [lane.id, lane.name]));
    if (action.laneId && !lanes.has(action.laneId)) lanes.set(action.laneId, missingLane(action.laneId));
    const tags = new Map(current.tags.map(tag => [tag.id, tag.name]));
    for (const id of action.removeTagIds) if (!tags.has(id)) tags.set(id, missingTag(id));
    return `<fieldset data-inbox-editor-item="${index}"><legend>${esc(action.name || t("New action"))}</legend>
      <label class="cv-field">${t("Action name")}<input type="text" required maxlength="200" ${field("name")} value="${esc(action.name)}"></label>
      <label class="cv-field">${t("Template comment")}<textarea rows="3" maxlength="32768" ${field("commentMarkdown")}>\n${esc(action.commentMarkdown)}</textarea></label>
      <label class="cv-field">${t("Move to lane")}<select ${field("laneId")}>
        <option value="">${t("Keep current lane")}</option>
        ${[...lanes].map(([id, name]) => `<option value="${id}" ${id === action.laneId ? "selected" : ""}>${esc(name)}</option>`).join("")}
      </select></label>
      ${tags.size ? `<fieldset><legend>${t("Tags to remove")}</legend><div class="cv-choices">${[...tags].map(([id, name]) => `<label>
        <input type="checkbox" ${field("removeTagIds")} value="${id}" ${action.removeTagIds.includes(id) ? "checked" : ""}> ${esc(name)}</label>`).join("")}</div></fieldset>` : ""}
      <label class="inbox-include"><input type="checkbox" ${field("requiresSupplement")} ${action.requiresSupplement ? "checked" : ""}> ${t("Require a supplement when executing")}</label>
      <div class="inbox-editor-preview"><strong>${t("Preview")}</strong>
        <p class="inbox-original" data-inbox-preview="${index}">${esc(preview(action))}</p>
      </div>
      <button type="button" class="cv-text-action" data-inbox-editor="delete" data-inbox-index="${index}" ${saving ? "disabled" : ""}>${t("Delete action")}</button>
    </fieldset>`;
  }

  function preview(action) {
    return inboxChanges(action, current) || t("Choose at least one operation.");
  }

  function valid(form) {
    return form.actions.every(action =>
      action.name.trim()
      && (action.commentMarkdown.trim() || action.laneId || action.removeTagIds.length || action.requiresSupplement)
      && (!action.laneId || current.lanes.some(lane => lane.id === action.laneId))
      && action.removeTagIds.every(id => current.tags.some(tag => tag.id === id))
      && action.removeTagIds.length <= 100);
  }

  async function select(board) {
    const request = ++selection;
    current = board;
    result = "";
    error = "";
    loading = !forms.has(board.id);
    render();
    if (!loading) return;
    try {
      const saved = await api(actionDefinitionsPath(board.id));
      if (closed() || request !== selection) return;
      forms.set(board.id, { version: saved.version, actions: saved.actions, initial: JSON.stringify(saved.actions) });
    } catch (failure) {
      if (!closed() && request === selection) error = failure.message;
    } finally {
      if (!closed() && request === selection) {
        loading = false;
        const focus = panel.contains(document.activeElement) ? document.activeElement.id : "";
        render();
        if (focus === "inbox-action-board") panel.querySelector("#inbox-action-board").focus();
      }
    }
  }

  async function save() {
    const board = current;
    const form = forms.get(board.id);
    if (saving || !form || !valid(form)) return;
    saving = true;
    error = "";
    result = "";
    render();
    try {
      const actions = form.actions.map(action => ({ ...action, name: action.name.trim() }));
      const saved = await sendJson(actionDefinitionsPath(board.id), { method: "PUT", body: { expectedVersion: form.version, actions } });
      if (closed()) return;
      forms.set(board.id, { version: saved.version, actions: saved.actions, initial: JSON.stringify(saved.actions) });
      result = t("Saved actions for {board}.", { board: board.name });
      onSave(board.id, saved);
    } catch (failure) {
      if (closed()) return;
      error = failure.status === 409 ? t("These actions changed elsewhere. Your draft is here. Reopen the editor to load the latest actions.") : failure.message;
    } finally {
      if (!closed()) {
        saving = false;
        render();
        panel.querySelector('[data-inbox-editor="save"]')?.focus();
      }
    }
  }

  function fieldChange(field) {
    if (field.id === "inbox-action-board") {
      const board = catalog.find(board => board.id === Number(field.value));
      if (board && board !== current) {
        void select(board);
        panel.querySelector("#inbox-action-board").focus();
      }
      return;
    }
    const name = field.dataset.inboxField;
    if (!name || saving) return;
    const form = forms.get(current.id);
    const index = Number(field.dataset.inboxIndex);
    const action = form.actions[index];
    if (name === "requiresSupplement") action[name] = field.checked;
    else if (name === "laneId") action[name] = Number(field.value) || null;
    else if (name === "removeTagIds") {
      const values = panel.querySelectorAll(`[data-inbox-field="removeTagIds"][data-inbox-index="${index}"]:checked`);
      action[name] = [...values].map(input => Number(input.value));
    } else action[name] = field.value;
    panel.querySelector(`[data-inbox-preview="${index}"]`).textContent = preview(action);
    panel.querySelector(`[data-inbox-editor-item="${index}"] > legend`).textContent = action.name || t("New action");
    panel.querySelector('[data-inbox-editor="save"]').disabled = !valid(form);
    panel.querySelector('[data-inbox-editor="cancel"]').textContent = isDirty() ? t("Cancel") : t("Back to inbox");
  }

  function click(button) {
    if (saving) return;
    const form = forms.get(current.id);
    switch (button.dataset.inboxEditor) {
      case "cancel": onClose(); break;
      case "reload": void select(current); break;
      case "save": void save(); break;
      case "add":
        form.actions.push({ id: inboxRequestId(), name: "", commentMarkdown: "", laneId: null, removeTagIds: [], requiresSupplement: false });
        render();
        panel.querySelector('[data-inbox-editor-item]:last-of-type [data-inbox-field="name"]')?.focus();
        break;
      case "delete":
        form.actions.splice(Number(button.dataset.inboxIndex), 1);
        render();
        panel.querySelector('[data-inbox-editor="add"]').focus();
        break;
    }
  }

  void select(current);
  panel.querySelector("#inbox-action-board").focus();
  return { click, fieldChange, isDirty, get busy() { return saving; } };
}
