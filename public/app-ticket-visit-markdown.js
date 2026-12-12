import { t } from "./app-i18n.js";

// Render complete Markdown through the same sanitizer as the current ticket.
// Only visible previews enter the two-request queue; closed details stay lazy.
export function createVisitMarkdown({ content, scroll, api, onRendered }) {
  let observer;
  let generation = 0;
  function reset() {
    generation++;
    observer?.disconnect();
  }
  function observe(texts, view) {
    const current = generation;
    const valid = () => current === generation && view.isCurrent();
    const queue = [];
    const queued = new WeakSet();
    let active = 0;
    const cache = new Map();
    const expanded = new WeakSet();
    const showMore = (node, text, plain) => {
      const box = node.querySelector('.ticket-visit-markdown-content');
      const oldButton = node.querySelector('[data-visit-expand-markdown]');
      oldButton?.remove();
      if (box.scrollHeight <= 320 && text.length <= 12000) return;
      box.classList.toggle('ticket-visit-clipped', !expanded.has(node));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ghost ticket-visit-link';
      button.dataset.visitExpandMarkdown = '';
      button.textContent = t(expanded.has(node) ? 'Show less' : 'Show full text');
      button.setAttribute('aria-expanded', String(expanded.has(node)));
      button.onclick = () => {
        const opening = !expanded.has(node);
        if (opening) expanded.add(node); else expanded.delete(node);
        if (plain) box.textContent = opening ? text : text.slice(0, 12000);
        box.classList.toggle('ticket-visit-clipped', !opening);
        button.textContent = t(opening ? 'Show less' : 'Show full text');
        button.setAttribute('aria-expanded', String(opening));
      };
      node.append(button);
    };
    async function run(node) {
      const text = texts[Number(node.dataset.visitMarkdown)];
      const box = node.querySelector('.ticket-visit-markdown-content');
      node.querySelector('.ticket-visit-markdown-error')?.remove();
      box.setAttribute('aria-busy', 'true');
      try {
        // This is the existing preview endpoint's documented request limit.
        if (text.length > 100000) throw new RangeError();
        let request = cache.get(text);
        if (!request) {
          request = api('/api/markdown/preview', { method: 'POST', body: JSON.stringify({ bodyMarkdown: text }), signal: view.controller.signal });
          cache.set(text, request);
        }
        const result = await request;
        if (!valid() || !node.isConnected) return;
        box.classList.remove('ticket-visit-plain');
        box.classList.add('markdown');
        box.innerHTML = result.bodyHtml;
        showMore(node, text, false);
      } catch (error) {
        cache.delete(text);
        if (!valid() || !node.isConnected) return;
        box.classList.remove('markdown');
        box.classList.add('ticket-visit-plain');
        box.textContent = expanded.has(node) ? text : text.slice(0, 12000);
        const notice = document.createElement('div');
        notice.className = 'ticket-visit-markdown-error muted';
        notice.textContent = t(error instanceof RangeError ? 'This text exceeds the Markdown preview limit.' : 'Markdown unavailable; showing plain text.');
        if (!(error instanceof RangeError)) {
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.className = 'ghost ticket-visit-link';
          retry.textContent = t('Retry');
          retry.onclick = () => { retry.disabled = true; queue.push(node); pump(); };
          notice.append(' ', retry);
        }
        node.append(notice);
        showMore(node, text, true);
      } finally {
        box.removeAttribute('aria-busy');
        if (valid() && node.isConnected && box.classList.contains("markdown")) onRendered?.();
      }
    }
    function pump() {
      if (!valid()) return;
      while (active < 2 && queue.length) {
        active++;
        void run(queue.shift()).finally(() => { active--; pump(); });
      }
    }
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || queued.has(entry.target)) continue;
        queued.add(entry.target);
        observer.unobserve(entry.target);
        queue.push(entry.target);
      }
      pump();
    }, { root: scroll, rootMargin: '160px' });
    for (const node of content.querySelectorAll('[data-visit-markdown]')) observer.observe(node);
  }
  return { observe, reset };
}
