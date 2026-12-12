import { getLocale } from "./app-i18n.js";

// Compare like-for-like text nodes only. A moved block, changed link destination
// or different table structure must never be presented as a word replacement.
const words = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(getLocale(), { granularity: "word" }) : null;

function changedText(a, b) {
  const left = [...words.segment(a.data)];
  const right = [...words.segment(b.data)];
  let start = 0, end = 0;
  const count = Math.min(left.length, right.length);
  while (start < count && left[start].segment === right[start].segment) start++;
  while (end < count - start && left.at(-1 - end).segment === right.at(-1 - end).segment) end++;
  function span(node, tokens) {
    if (tokens.length === start + end) return null;
    const range = document.createRange();
    range.setStart(node, tokens[start].index);
    range.setEnd(node, tokens[tokens.length - end]?.index ?? node.length);
    return range;
  }
  return [span(a, left), span(b, right)];
}

function compare(before, after) {
  if (!words || before.textContent.length + after.textContent.length > 12000) return;
  const ranges = [];
  const pending = [[before, after]];
  while (pending.length) {
    const [a, b] = pending.pop();
    if (a.childNodes.length !== b.childNodes.length) return;
    if (a.children.length > 1) {
      const labels = [...a.children].map(child => child.textContent);
      const known = new Set(labels);
      if ([...b.children].some((child, i) => child.textContent !== labels[i] && known.has(child.textContent))) return;
    }
    for (let i = 0; i < a.childNodes.length; i++) {
      const x = a.childNodes[i], y = b.childNodes[i];
      if (x.nodeType !== y.nodeType) return;
      if (x.nodeType === Node.TEXT_NODE) {
        if (x.data !== y.data) ranges.push(changedText(x, y));
      } else if (x.nodeType === Node.ELEMENT_NODE) {
        if (x.matches("span.task-checkbox") && y.matches("input[data-detail-checklist-offset]")) {
          if ((x.textContent === "☑") !== y.checked) return;
          continue;
        }
        if (x.tagName !== y.tagName || x.attributes.length !== y.attributes.length ||
            [...x.attributes].some(attr => y.getAttribute(attr.name) !== attr.value)) return;
        pending.push([x, y]);
      }
    }
  }
  return ranges;
}

// Trim only identical complete sentences around the change. Keep inline Markdown
// by slicing the rendered paragraph, never parsing fragments of the source.
function narrowSentences(before, after) {
  const paragraphs = [before, after].map(root => root.querySelector(":scope > p:only-child"));
  if (paragraphs.some(p => !p || p.querySelector("a, img, br, code, input, .task-checkbox"))) return;
  const segmenter = new Intl.Segmenter(getLocale(), { granularity: "sentence" });
  const [oldText, newText] = paragraphs.map(p => [...segmenter.segment(p.textContent)]);
  let first = 0, last = 0;
  const count = Math.min(oldText.length, newText.length);
  while (first < count && oldText[first].segment === newText[first].segment) first++;
  while (last < count - first && oldText.at(-1 - last).segment === newText.at(-1 - last).segment) last++;
  if (first + last === 0 || first + last === count) return;
  for (const [i, tokens] of [oldText, newText].entries()) {
    const p = paragraphs[i];
    const start = tokens[first].index;
    const end = tokens[tokens.length - last]?.index ?? p.textContent.length;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.length;
      node.data = node.data.slice(Math.max(0, start - offset), Math.max(0, end - offset));
      offset += length;
    }
  }
}

// Only change the disposable preview. Leave the report and editable DOM intact.
export function focusPreview(popup) {
  const pair = popup.querySelector(".ticket-visit-pair");
  // A delayed second response must not remove a focused link, selection or
  // the reader's scroll anchor on the side they have already started using.
  const selection = document.getSelection();
  if (!pair || pair.contains(document.activeElement) || popup.scrollTop ||
      (selection && !selection.isCollapsed && selection.containsNode(pair, true))) return;
  const [before, after] = pair.querySelectorAll(".ticket-visit-markdown-content.markdown");
  if (!before || !after) return;
  const links = root => [...root.querySelectorAll("a[href]")];
  const previous = links(before), current = links(after);
  if (previous.length !== current.length || previous.some((a, i) => a.getAttribute("href") !== current[i].getAttribute("href"))) {
    for (const a of [...previous, ...current]) {
      const address = document.createElement("code");
      address.textContent = a.getAttribute("href");
      a.after(" ", address);
    }
    return;
  }
  if (pair.querySelector(".ticket-visit-clipped, [data-visit-expand-markdown]")) return;
  const ranges = compare(before, after);
  if (!ranges?.length) return;
  // Keep the complete list/table/code block as context and discard only equal siblings.
  const oldBlocks = [...before.children], newBlocks = [...after.children];
  if (oldBlocks.length === newBlocks.length && oldBlocks.some((el, i) => !el.isEqualNode(newBlocks[i]))) {
    oldBlocks.forEach((el, i) => {
      if (el.isEqualNode(newBlocks[i])) {
        el.remove();
        newBlocks[i].remove();
      }
    });
  }
  for (const range of ranges.flat()) {
    if (range && popup.contains(range.startContainer)) range.surroundContents(document.createElement("mark"));
  }
  narrowSentences(before, after);
  if ([before, after].every(root => root.querySelector(":scope > p:only-child") &&
      !root.querySelector("br, img, input, .task-checkbox") && root.textContent.trim().length <= 22)) {
    pair.dataset.shortPair = "";
  }
}

// Load the earlier rendered state only for visible markers. Never replace a
// current text node: selection, checklist offsets and edit handlers stay live.
export function createVisitHighlights(api, scroll) {
  const entries = new Map();
  const queue = [];
  let running = 0;
  const observer = new IntersectionObserver(records => {
    for (const record of records) {
      if (!record.isIntersecting) continue;
      const entry = entries.get(record.target);
      if (!entry) continue;
      observer.unobserve(record.target);
      queue.push(entry);
    }
    pump();
  }, { root: scroll });

  function paint() {
    if (!CSS.highlights || !entries.size) return;
    const highlight = new Highlight();
    for (const entry of entries.values()) {
      const { marker, template } = entry;
      if (!template || marker.button.hidden) continue;
      const content = marker.target?.querySelector(".ticket-detail-body-content, .ticket-task-markdown, .comment-display");
      if (!content) continue;
      if (entry.content !== content || entry.first !== content.firstChild) {
        entry.content = content;
        entry.first = content.firstChild;
        entry.ranges = compare(template.content, content) ?? [];
      }
      for (const [, range] of entry.ranges) if (range) highlight.add(range);
    }
    CSS.highlights.set("visit-edit", highlight);
  }

  function pump() {
    while (running < 2 && queue.length) {
      const entry = queue.shift();
      running++;
      api("/api/markdown/preview", {
        method: "POST", body: JSON.stringify({ bodyMarkdown: entry.text }), signal: entry.view.controller.signal,
      }).then(result => {
        if (!entries.has(entry.marker.button) || !entry.view.isCurrent()) return;
        entry.template = document.createElement("template");
        entry.template.innerHTML = result.bodyHtml;
        paint();
      }).catch(() => {
        // The marker and the full report remain usable when a preview fails.
      }).finally(() => {
        running--;
        pump();
      });
    }
  }

  function watch(marker, view, text) {
    if (!CSS.highlights || !words || !text || text.length > 12000) return;
    entries.set(marker.button, { marker, view, text });
    observer.observe(marker.button);
  }

  function reset() {
    observer.disconnect();
    entries.clear();
    queue.length = 0;
    CSS.highlights?.delete("visit-edit");
  }
  return { watch, paint, reset };
}
