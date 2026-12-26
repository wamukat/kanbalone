import { randomUUID } from "node:crypto";
import { markdownTaskOffsets } from "./markdown-checklist.js";
import { marked } from "marked";
import hljs from "highlight.js";
import sanitizeHtml from "sanitize-html";

const renderer = new marked.Renderer();

renderer.code = ({ text, lang }) => {
  const language = (lang ?? "").trim().split(/\s+/)[0];
  const highlighted = language && hljs.getLanguage(language)
    ? hljs.highlight(text, { language }).value
    : hljs.highlightAuto(text).value;
  const languageClass = language ? ` language-${sanitizeClassName(language)}` : "";
  return `<pre><code class="hljs${languageClass}">${highlighted}</code></pre>\n`;
};

// Task state is content, not an editable form control. Keep raw HTML inputs disallowed.
renderer.checkbox = ({ checked }) =>
  `<span class="task-checkbox" role="img" aria-label="${checked ? "Completed" : "Not completed"}">${checked ? "☑" : "☐"}</span> `;

marked.setOptions({
  breaks: true,
  gfm: true,
  renderer,
});

type RenderOptions = {
  visitUrl?: (url: string) => void;
  editableTasks?: boolean;
  activity?: boolean;
  inline?: boolean;
  links?: boolean;
};

export function renderMarkdown(markdown: string, visitUrl?: (url: string) => void, editableTasks = false): string {
  return render(markdown, { visitUrl, editableTasks });
}

// Activity only interprets Markdown syntax. Raw HTML stays visible as text.
export function renderActivityMarkdown(markdown: string, { inline = false, links = true } = {}): string {
  return render(markdown, { activity: true, inline, links });
}

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function render(markdown: string, { visitUrl, editableTasks, activity, inline, links = true }: RenderOptions): string {
  const offsets = editableTasks && /\[[ xX]\]/.test(markdown) ? markdownTaskOffsets(markdown) : [];
  const marker = offsets.length ? `kanbalone-${randomUUID()}` : "";
  let taskIndex = 0;
  const localRenderer = new marked.Renderer();
  localRenderer.code = renderer.code;
  localRenderer.checkbox = offsets.length
    ? token => `${renderer.checkbox(token)}${marker}:${taskIndex++}:end`
    : renderer.checkbox;
  if (activity) localRenderer.html = token => escapeText(token.text);
  // Compact excerpts show the image label without issuing a network request.
  if (inline) {
    localRenderer.image = token => escapeText(token.text);
    localRenderer.code = token => `<code>${escapeText(token.text)}</code>\n`;
    localRenderer.br = () => " ";
  }
  const options = offsets.length || activity ? { renderer: localRenderer } : {};
  const rawHtml = marked.parse(markdown ?? "", options) as string;
  const sanitizedHtml = sanitizeHtml(rawHtml, {
    allowedTags: inline ? ["strong", "em", "del", "s", "code", "span", ...(links ? ["a"] : [])] : sanitizeHtml.defaults.allowedTags.concat([
      "h1",
      "h2",
      "img",
      "span",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "pre",
      "code",
    ]),
    allowedAttributes: {
      a: ["href", "name", "target", "rel"],
      code: ["class"],
      img: ["src", "alt", "title"],
      span: ["class", "role", "aria-label"],
    },
    exclusiveFilter: visitUrl && (({ tag, attribs }) => {
      const url = tag === "img" ? attribs.src : tag === "a" ? attribs.href : undefined;
      if (url) visitUrl(url);
      return false;
    }),
    allowedSchemes: ["http", "https", "mailto"],
  });
  const withOffsets = offsets.length ? sanitizedHtml.replace(
    new RegExp(`(<span class="task-checkbox" role="img" aria-label="[^"]+">[☑☐]</span>) ${marker}:(\\d+):end`, "g"),
    (_match, span: string, index: string) => offsets[Number(index)] >= 0
      ? span.replace("<span ", `<span data-task-offset="${offsets[Number(index)]}" `) + " "
      : span + " ",
  ) : sanitizedHtml;
  return links ? linkifyTicketRefs(withOffsets) : withOffsets;
}

function sanitizeClassName(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "");
}

function linkifyTicketRefs(html: string): string {
  const protectedTags = new Set(["a", "code", "pre"]);
  const activeProtectedTags: string[] = [];
  return html
    .split(/(<[^>]+>)/g)
    .map((part) => {
      if (!part) {
        return "";
      }
      if (part.startsWith("<")) {
        updateProtectedTagStack(part, protectedTags, activeProtectedTags);
        return part;
      }
      if (activeProtectedTags.length > 0) {
        return part;
      }
      return linkifyTicketRefsInText(part);
    })
    .join("");
}

function updateProtectedTagStack(tagHtml: string, protectedTags: Set<string>, activeProtectedTags: string[]): void {
  const tagMatch = /^<\/?\s*([a-zA-Z0-9-]+)/.exec(tagHtml);
  if (!tagMatch) {
    return;
  }
  const tagName = tagMatch[1].toLowerCase();
  if (!protectedTags.has(tagName)) {
    return;
  }
  if (/^<\s*\//.test(tagHtml)) {
    const index = activeProtectedTags.lastIndexOf(tagName);
    if (index >= 0) {
      activeProtectedTags.splice(index, 1);
    }
    return;
  }
  if (!/\/\s*>$/.test(tagHtml)) {
    activeProtectedTags.push(tagName);
  }
}

function linkifyTicketRefsInText(text: string): string {
  return text.replace(/(^|[^\p{L}\p{N}_&])#([1-9]\d*)\b/gu, (_match, prefix: string, ticketId: string) => {
    return `${prefix}<a href="/tickets/${ticketId}">#${ticketId}</a>`;
  });
}
