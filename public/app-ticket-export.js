import { t as tr } from "./app-i18n.js";
import { getPriorityLevel } from "./app-priority.js";
import { createZip, ZIP_PAYLOAD_LIMIT } from "./app-zip.js";

const attachmentPath = /^\/api\/attachments\/([a-f0-9]{64})$/;
const imageExtensions = new Map([
  ["image/png", "png"], ["image/jpeg", "jpg"], ["image/gif", "gif"], ["image/webp", "webp"],
]);

function localAttachment(url) {
  try {
    const parsed = new URL(url, location.href);
    const id = parsed.origin === location.origin && attachmentPath.exec(parsed.pathname)?.[1];
    if (id) return { id, url: parsed.href };
  } catch {
    // Invalid URLs cannot refer to an attachment.
  }
}

function attachmentReferences(parts) {
  const template = document.createElement("template");
  const references = new Map();
  for (const part of parts) {
    template.innerHTML = part.bodyHtml;
    const urls = new Map();
    for (const element of template.content.querySelectorAll("img[src], a[href]")) {
      const attachment = localAttachment(element.getAttribute(element.tagName === "IMG" ? "src" : "href"));
      if (attachment) urls.set(attachment.url, attachment.id);
    }
    references.set(part, urls);
  }
  return references;
}

const linkDestination = /(\]\([ \t]*<?|^ {0,3}\[[^\]\n]+\]:[ \t]*<?|\b(?:src|href)[ \t]*=[ \t]*["']?)([^\s<>"')]+)|<(https?:\/\/[^\s<>]+)>/gim;

function protectInlineCode(markdown, token, spans) {
  const markers = [...markdown.matchAll(/\x60+/g)];
  if (!markers.length) return markdown;
  const output = [];
  const next = [];
  const byLength = new Map();
  for (let index = markers.length - 1; index >= 0; index--) {
    const length = markers[index][0].length;
    next[index] = byLength.get(length);
    byLength.set(length, index);
  }
  let from = 0;
  for (let index = 0; index < markers.length; index++) {
    if (next[index] === undefined) continue;
    const start = markers[index].index;
    const closing = markers[next[index]];
    const end = closing.index + closing[0].length;
    output.push(markdown.slice(from, start), token + spans.length + token);
    spans.push(markdown.slice(start, end));
    from = end;
    index = next[index];
  }
  return output.join("") + markdown.slice(from);
}

// A description, each Task and each comment have their own Markdown scope.
// Keep reference definitions local when joining them into one file.
function scopeReferences(chunks, scope, restoreCode) {
  const labels = new Map();
  const key = label => restoreCode(label).trim().replace(/\s+/g, " ").toLowerCase();
  for (const { text } of chunks) {
    if (!text) continue;
    for (const match of text.matchAll(/^ {0,3}\[([^\[\]\n]+)\]:[ \t]*(?=\S|\n[ \t]*\S)/gm)) {
      const label = key(match[1]);
      if (!labels.has(label)) labels.set(label, "kb-" + scope + "-" + labels.size);
    }
  }
  if (!labels.size) return text => text;
  return text => text.replace(/(?<!\\)\[([^\[\]\n]*)\](?:\[([^\[\]\n]*)\]|(:))?/g,
    (original, caption, ref, colon, offset) => {
      const label = labels.get(key(ref || caption));
      if (!label || text[offset + original.length] === "(") return original;
      if (colon && /^ {0,3}$/.test(text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset))) return "[" + label + "]:";
      return "[" + caption + "][" + label + "]" + (colon || "");
    });
}

function rewriteAttachments(markdown, urls, images, missing, scope) {
  if (!urls.size && !markdown.includes("]:") && !/^(?: {0,3})(?:\x60{3}|~{3})/m.test(markdown)) return markdown;
  const template = document.createElement("template");
  const replaced = new Set();
  const rewrite = text => text.replace(linkDestination, (original, prefix, source, autolink) => {
    // The candidate excludes '<', so entity decoding cannot create elements.
    template.innerHTML = source ?? autolink;
    const attachment = localAttachment(template.content.textContent);
    if (!attachment || !urls.has(attachment.url)) return original;
    replaced.add(attachment.url);
    const path = images.get(attachment.id).name;
    return autolink ? "[" + path + "](" + path + ")" : prefix + path;
  });
  const chunks = [];
  // Keep reference captions such as [run `test`][docs] intact during rewriting.
  const spans = [];
  let token = "\u0000";
  while (markdown.includes(token)) token += token;
  const addText = text => chunks.push({ text: protectInlineCode(text, token, spans) });
  let from = 0;
  let fence;
  for (const marker of markdown.matchAll(/^ {0,3}(\x60{3,}|~{3,})([^\n]*)/gm)) {
    const [line, ticks, rest] = marker;
    if (!fence) {
      addText(markdown.slice(from, marker.index));
      from = marker.index;
      fence = ticks;
    } else if (fence[0] === ticks[0] && ticks.length >= fence.length && !rest.trim()) {
      const end = marker.index + line.length;
      chunks.push({ code: markdown.slice(from, end) });
      from = end;
      fence = undefined;
    }
  }
  const last = markdown.slice(from);
  if (fence) chunks.push({ code: last + "\n" + fence });
  else addText(last);
  const placeholder = new RegExp(token + "([0-9]+)" + token, "g");
  const restoreCode = text => spans.length ? text.replace(placeholder, (_, index) => spans[index]) : text;
  const scoped = scopeReferences(chunks, scope, restoreCode);
  const result = chunks.map(({ text, code }) => code ?? rewrite(scoped(text)));
  for (const [url, id] of urls) {
    if (!replaced.has(url)) missing.add(id);
  }
  return restoreCode(result.join(""));
}

function filename(ticket) {
  const sanitized = ticket.title.normalize("NFC").replace(/[\p{C}<>:"/\\|?*]/gu, " ").trim().replace(/\s+/g, "-");
  const title = Array.from(sanitized).slice(0, 45).join("").replace(/[. -]+$/, "");
  return "ticket-" + ticket.id + (title ? "-" + title : "");
}

function inlineMarkdown(text) {
  return text.replace(/\s+/g, " ").replace(/[\\\x60*_[\]{}<>#~&]/g, "\\$&");
}

function exportMarkdown(ticket, tasks, board, lanes, images, references) {
  const metadata = {
    source: "kanbalone",
    board: board.name,
    board_id: ticket.boardId,
    ticket_id: ticket.id,
    ticket_ref: ticket.shortRef,
    title: ticket.title,
    exported_at: new Date().toISOString(),
    updated_at: ticket.updatedAt,
    lane: lanes.find(lane => lane.id === ticket.laneId)?.name ?? null,
    priority: getPriorityLevel(ticket.priority).key,
    group: ticket.group?.name ?? null,
    tags: ticket.tags.map(tag => tag.name),
    resolved: ticket.isResolved,
    archived: ticket.isArchived,
  };
  const properties = Object.entries(metadata).map(([key, value]) => key + ": " + JSON.stringify(value));
  const missing = new Set();
  let scope = 0;
  const body = part => rewriteAttachments(part.bodyMarkdown, references.get(part), images, missing, scope++);
  const sections = [
    ["---", ...properties, "---"].join("\n"),
    "# " + inlineMarkdown(ticket.title),
    "## Description\n\n" + body(ticket),
  ];
  if (tasks.length) {
    sections.push("## Tasks", tasks.map(task =>
      "- [" + (task.done ? "x" : " ") + "] Task " + task.number + "\n\n" +
      body(task).split("\n").map(line => line ? "  " + line : "").join("\n")
    ).join("\n\n"));
  }
  const relationships = [
    ["Parent", ticket.parent ? [ticket.parent] : []],
    ["Child", ticket.children],
    ["Depends on", ticket.blockers],
    ["Blocks", ticket.blockedBy],
    ["Related", ticket.related],
  ].flatMap(([label, tickets]) => tickets.map(item =>
    "- " + label + " " + (item.shortRef || "#" + item.id) + " · " + inlineMarkdown(item.title)
  ));
  if (relationships.length) sections.push("## Related tickets", relationships.join("\n"));
  if (ticket.comments.length) {
    sections.push("## Comments", ...ticket.comments.map(comment =>
      "### " + inlineMarkdown(comment.updater || "Comment") + " · " + comment.createdAt + "\n\n" + body(comment)
    ));
  }
  if (missing.size) {
    sections.push("## Attached images", [...missing].map((id, index) =>
      "- [Image " + (index + 1) + "](" + images.get(id).name + ")"
    ).join("\n"));
  }
  return sections.join("\n\n") + "\n";
}

async function readImages(ids, images, remaining) {
  for (const id of ids) {
    if (images.has(id)) continue;
    const response = await fetch("/api/attachments/" + id, { redirect: "error" });
    const extension = imageExtensions.get(response.headers.get("Content-Type"));
    if (!response.ok || !extension) throw new Error(tr("Could not save a ticket image. Check its attachments and try again."));
    if (Number(response.headers.get("Content-Length")) > remaining) {
      throw new Error(tr("Ticket content and images exceed the 64 MiB export limit."));
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) throw new Error(tr("Could not save a ticket image. Check its attachments and try again."));
    remaining -= bytes.length;
    if (remaining < 0) throw new Error(tr("Ticket content and images exceed the 64 MiB export limit."));
    images.set(id, { name: "images/" + id + "." + extension, bytes });
  }
  return remaining;
}

async function prepareDownload(ctx, { boardId, ticketIds }) {
  const { board, lanes } = await ctx.api("/api/boards/" + boardId);
  const images = new Map();
  const files = [];
  const encoder = new TextEncoder();
  let remaining = ZIP_PAYLOAD_LIMIT;
  // Only retain encoded files and shared attachments as the selection grows.
  for (const ticketId of ticketIds) {
    const path = "/api/tickets/" + ticketId;
    const [ticket, { tasks }] = await Promise.all([ctx.api(path), ctx.api(path + "/tasks")]);
    if (ticket.boardId !== boardId) throw new Error(tr("A ticket changed boards. Select the tickets again."));
    const references = attachmentReferences([ticket, ...tasks, ...ticket.comments]);
    const ids = new Set([...references.values()].flatMap(urls => [...urls.values()]));
    remaining = await readImages(ids, images, remaining);
    const markdown = exportMarkdown(ticket, tasks, board, lanes, images, references);
    const name = filename(ticket) + ".md";
    if (ticketIds.length === 1 && !images.size) {
      return { name, download: new Blob([markdown], { type: "text/markdown;charset=utf-8" }) };
    }
    const bytes = encoder.encode(markdown);
    remaining -= bytes.length;
    if (remaining < 0) throw new Error(tr("Ticket content and images exceed the 64 MiB export limit."));
    files.push({ name, bytes });
  }
  const basename = files.length === 1 ? files[0].name.slice(0, -3) : "board-" + boardId + "-tickets-" + files.length;
  return { name: basename + ".zip", download: createZip([...files, ...images.values()]) };
}

export async function saveTicketMarkdown(ctx, snapshot) {
  let file;
  try {
    if (snapshot.ticketIds.length > 1) ctx.showToast(tr("Preparing ZIP…"));
    file = await prepareDownload(ctx, snapshot);
  } catch (error) {
    ctx.showToast(error.message || tr("Could not save the ticket. Please try again."), "error");
    return;
  }

  const url = URL.createObjectURL(file.download);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ctx.showToast(tr("Download started"));
}
