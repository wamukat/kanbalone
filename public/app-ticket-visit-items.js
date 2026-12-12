// Compare endpoints, not activity events. A new completed task is just one
// addition, and reverting an edit leaves no change to display.
export function visitItemChanges(before, current) {
  if (!before) return { comments: [], tasks: [] };
  return {
    comments: changes(before.comments, current.comments, "id"),
    tasks: changes(before.tasks, current.tasks, "number"),
  };
}

function changes(before, current, key) {
  const remaining = new Map(before.map(item => [item[key], item]));
  const result = [];
  for (const item of current) {
    const previous = remaining.get(item[key]);
    if (!previous) {
      result.push({ kind: "added", current: item });
      continue;
    }
    remaining.delete(item[key]);
    const edited = previous.bodyMarkdown !== item.bodyMarkdown;
    const statusChanged = key === "number" && previous.done !== item.done;
    if (edited || statusChanged) {
      result.push({ kind: "changed", previous, current: item, edited, statusChanged });
    }
  }
  for (const previous of remaining.values()) result.push({ kind: "removed", previous });
  return result;
}
