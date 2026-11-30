// @ts-check
/** @typedef {import("./app-group-types.js").GroupView} GroupView */
/** @typedef {import("./app-group-types.js").GroupTarget} Target */
/** @typedef {"rename" | "description"} Kind */

/** Owns session drafts and their original revisions; rendering stays in the board.
 * @param {import("./app-group-types.js").GroupContext["sendJson"]} sendJson
 */
export function createGroupDraftSession(sendJson) {
  const view = {
    renaming: false, renameName: "", descriptionEditing: false, descriptionDraft: "",
    descriptionPreview: /** @type {string | null} */ (null),
  };
  /** @type {Record<Kind, Map<number, {value: string, revision: number}>>} */
  const drafts = { rename: new Map(), description: new Map() };
  /** @type {Record<Kind, Target | null>} */
  const targets = { rename: null, description: null };
  /** @param {Kind} kind @param {string} value */
  function update(kind, value) {
    if (kind === "rename") view.renameName = value;
    else view.descriptionDraft = value;
    const target = targets[kind];
    if (target) drafts[kind].set(target.id, { value, revision: target.revision });
  }
  /** @param {Kind} kind */
  function hide(kind) {
    if (kind === "rename") view.renaming = false;
    else view.descriptionEditing = false;
  }
  return {
    view, update,
    hide() { hide("rename"); hide("description"); },
    /** @param {import("./app-group-types.js").GroupSelection} id */
    restore(id) {
      const description = typeof id === "number" ? drafts.description.get(id) : null;
      const rename = typeof id === "number" ? drafts.rename.get(id) : null;
      if (targets.description?.id !== id) view.descriptionPreview = null;
      view.descriptionEditing = !!description;
      view.renaming = !!rename;
      targets.description = description && typeof id === "number" ? { id, revision: description.revision } : null;
      targets.rename = rename && typeof id === "number" ? { id, revision: rename.revision } : null;
      view.descriptionDraft = description?.value ?? "";
      view.renameName = rename?.value ?? "";
    },
    /** @param {Kind} kind @param {GroupView} group */
    begin(kind, group) {
      targets[kind] = { id: group.id, revision: group.revision };
      if (kind === "rename") view.renaming = true;
      else { view.descriptionEditing = true; view.descriptionPreview = null; }
      update(kind, kind === "rename" ? group.name : group.descriptionMarkdown || "");
    },
    /** @param {Kind} kind */
    cancel(kind) {
      const target = targets[kind];
      if (target) drafts[kind].delete(target.id);
      hide(kind);
    },
    /** @param {number} id */
    forget(id) { drafts.rename.delete(id); drafts.description.delete(id); },
    /** @param {Kind} kind @param {string} name */
    async save(kind, name) {
      const target = targets[kind];
      if (!target) return false;
      await sendJson(`/api/groups/${target.id}`, {
        method: "PATCH",
        body: {
          ...(kind === "rename" ? { name: name.trim() } : { descriptionMarkdown: view.descriptionDraft }),
          expectedRevision: target.revision,
        },
      });
      drafts[kind].delete(target.id);
      hide(kind);
      return true;
    },
  };
}
