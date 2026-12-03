// @ts-check
/** @typedef {import("./app-group-types.js").GroupView} GroupView */
/** @typedef {import("./app-group-types.js").GroupTarget} Target */
/** Owns description drafts and their original revisions; rendering stays in the board.
 * @param {import("./app-group-types.js").GroupContext["sendJson"]} sendJson
 */
export function createGroupDraftSession(sendJson) {
  const view = {
    descriptionEditing: false, descriptionDraft: "",
    descriptionPreview: /** @type {string | null} */ (null),
  };
  /** @type {Map<number, {value: string, revision: number}>} */
  const drafts = new Map();
  /** @type {Target | null} */ let target = null;
  /** @param {string} value */
  function update(value) {
    view.descriptionDraft = value;
    if (target) drafts.set(target.id, { value, revision: target.revision });
  }
  function hide() {
    view.descriptionEditing = false;
  }
  return {
    view, update,
    hide,
    /** @param {import("./app-group-types.js").GroupSelection} id */
    restore(id) {
      const description = typeof id === "number" ? drafts.get(id) : null;
      if (target?.id !== id) view.descriptionPreview = null;
      view.descriptionEditing = !!description;
      target = description && typeof id === "number" ? { id, revision: description.revision } : null;
      view.descriptionDraft = description?.value ?? "";
    },
    /** @param {GroupView} group */
    begin(group) {
      target = { id: group.id, revision: group.revision };
      view.descriptionEditing = true;
      view.descriptionPreview = null;
      update(group.descriptionMarkdown || "");
    },
    cancel() {
      if (target) drafts.delete(target.id);
      hide();
    },
    /** @param {number} id */
    forget(id) { drafts.delete(id); },
    async save() {
      const saving = target;
      if (!saving) return false;
      await sendJson(`/api/groups/${saving.id}`, {
        method: "PATCH",
        body: {
          descriptionMarkdown: view.descriptionDraft,
          expectedRevision: saving.revision,
        },
      });
      drafts.delete(saving.id);
      if (target?.id === saving.id) hide();
      return true;
    },
  };
}
