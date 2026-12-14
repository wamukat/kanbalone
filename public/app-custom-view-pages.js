// A live cursor belongs to one query. Rebuild the path to the reader's current
// page if the definition changes or a server rejects an older cursor.
const PAGE_SIZE = 50;

export async function readViewPage(query, definition, cursors, index, isCurrent, revision = undefined) {
  const request = cursor => query({ definition, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
  async function showPage(page, position, used) {
    if (!isCurrent()) return null;
    if (position > 0 && page.tickets.length === 0) {
      page = await request(null);
      position = 0;
      used = [null];
    }
    return isCurrent() ? { page, index: position, cursors: [...used, page.nextCursor] } : null;
  }
  const known = cursors.slice(0, index + 1);
  if (index === 0 || known[index]) {
    try {
      const page = await request(known[index]);
      // Board-first sorts allow older cursors in the API. Rebuild the inbox
      // page boundaries when rows have moved since we read the previous page.
      if (!index || page.revision === revision) return showPage(page, index, known);
    } catch (error) {
      if (error.status !== 409 || !index) throw error;
    }
  }
  const fresh = [null];
  let freshRevision;
  for (let position = 0; isCurrent(); position++) {
    let page;
    try {
      page = await request(fresh[position]);
      if (!position) freshRevision = page.revision;
      else if (page.revision !== freshRevision) return showPage(await request(null), 0, [null]);
    } catch (error) {
      if (!position || error.status !== 409 || !isCurrent()) throw error;
      // A server running an older version may also reject the rebuilt cursor.
      page = await request(null);
      return showPage(page, 0, [null]);
    }
    if (!page.nextCursor || position === index) return showPage(page, position, fresh);
    fresh.push(page.nextCursor);
  }
  return null;
}
