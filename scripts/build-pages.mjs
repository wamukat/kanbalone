import { access, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { marked } from "marked";

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, "dist/pages");
const ASSET_DIR = path.join(OUT_DIR, "assets");
const BASE_PATH = (process.env.KANBALONE_PAGES_BASE_PATH ?? "").replace(/\/$/, "");
const SITE_ORIGIN = "https://wamukat.github.io";
const SITE_BASE_URL = `${SITE_ORIGIN}${BASE_PATH}`;

const packageJson = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));

const topics = [
  ["first-ticket", "最初のチケットを完了する", "Finish your first ticket", "ボードを作り、カードを動かす", "Create a board and move a card"],
  ["tickets", "チケットを編集する", "Work on a ticket", "本文・Task・コメント・変更履歴", "Notes, Tasks, comments and change history"],
  ["organize", "探す・まとめて移動する", "Find and move tickets", "検索・タグ・リスト・一括操作・復元", "Search, tags, List, bulk actions and restore"],
  ["planning", "グループとフロー", "Groups and Flow", "目的別の進捗と作業の順序", "Track progress and follow dependencies"],
  ["inbox", "インボックスで回答する", "Respond in an inbox", "複数ボードの確認依頼と定型アクション", "Review requests across boards and set up actions"],
  ["remote", "外部Issueと連携する", "Connect external issues", "GitHub・GitLab・Redmine、PR・MR", "GitHub, GitLab, Redmine and PR or MR links"],
  ["records", "実装記録を残す", "Record code changes", "パッチの添付とGitからの投稿", "Attach a patch or post from Git"],
  ["settings", "ボードと表示の設定", "Board and display settings", "レーン・完了条件・言語・外観", "Lanes, completion, language and appearance"],
];

const apiTopics = [
  ["basics", "接続と更新の準備", "Connect and prepare writes", "稼働確認、リクエストの形式、更新条件、Codex Skill", "Health checks, request bodies, write conditions and the Codex Skill"],
  ["boards", "ボードとレーンの設定", "Set up a board", "ボードとタグの作成、完了レーンの設定、書き出しと取り込み", "Boards, tags, completion lanes, export and import"],
  ["tickets", "チケットの作成と移動", "Create and move tickets", "本文の追記、完了と再開、一括移動、アーカイブと復元", "Append text, complete, reopen, move in bulk, archive and restore"],
  ["search", "検索と並べ替え", "Find and reorder tickets", "絞り込み、ページング、レーン内の表示順", "Filters, pagination and positions within a lane"],
  ["comments", "Taskとコメント", "Tasks and comments", "確認項目の管理、コメントの取得・追加・編集・削除", "Track work within a ticket and read, post, edit or delete comments"],
  ["relations", "チケット同士の関連付け", "Link tickets", "関連候補の検索、ブロッカーと親チケットの設定", "Find related tickets and set blockers or a parent"],
  ["groups", "グループと所属の変更", "Manage Groups", "所属先の変更、親子関係の一括保存、グループの編集と削除", "Membership, parent and child updates, editing and deletion"],
  ["inbox", "インボックスの操作", "Work with inboxes", "複数ボードの抽出条件、並び順、定型アクション", "Cross-board filters, sorting and saved actions"],
  ["remote", "外部IssueとPR・MR", "Connect issues and PRs or MRs", "Issueの取り込み、コメントの送信と照合、PR・MRの登録と解除", "Import issues, reconcile comments and manage change request links"],
  ["history", "履歴と実装記録", "Track activity and patches", "更新者の記録、変更履歴、更新通知の購読、パッチの投稿", "Record the updater, compare changes, subscribe to events and post patches"],
];

function topicPages(directory, entries) {
  const isApi = directory === "api-examples";
  return entries.flatMap(([slug, ja, en, jaSummary, enSummary]) => ["ja", "en"].map(lang => ({
    lang,
    title: (lang === "ja" ? ja : en) + " · Kanbalone",
    description: lang === "ja" ? jaSummary : enSummary,
    source: `docs/${lang}/${isApi ? "api-" : ""}${slug}.md`,
    output: `${lang}/${directory}/${slug}/index.html`,
    path: `/${lang}/${directory}/${slug}/`,
    section: isApi ? "api" : "user-guide",
    directory,
    switchLabel: lang === "ja" ? "English" : "日本語",
    switchHref: `${BASE_PATH}/${lang === "ja" ? "en" : "ja"}/${directory}/${slug}/`,
  })));
}

const pages = [
  ...topicPages("user-guide", topics),
  ...topicPages("api-examples", apiTopics),
  {
    lang: "ja",
    title: "Kanbalone バージョン間の移行ガイド",
    description: "更新元と更新先から、必要な作業、APIの変更、バックアップと復元の手順を確認できます。",
    source: "docs/ja/migration-guide.md",
    output: "ja/migration/index.html",
    path: "/ja/migration/",
    section: "migration",
    switchLabel: "English",
    switchHref: `${BASE_PATH}/en/migration/`,
  },
  {
    lang: "en",
    title: "Kanbalone | Upgrading between versions",
    description: "Find the migration steps, API changes, backup and recovery instructions for your upgrade path.",
    source: "docs/en/migration-guide.md",
    output: "en/migration/index.html",
    path: "/en/migration/",
    section: "migration",
    switchLabel: "日本語",
    switchHref: `${BASE_PATH}/ja/migration/`,
  },
  {
    lang: "ja",
    title: "Kanbalone ユーザーガイド",
    description: "Kanbalone の初回起動、ボード作成、チケット作成、整理方法を順番に説明します。",
    source: "docs/ja/user-guide.md",
    output: "ja/user-guide/index.html",
    path: "/ja/user-guide/",
    section: "user-guide",
    switchLabel: "English",
    switchHref: `${BASE_PATH}/en/user-guide/`,
  },
  {
    lang: "en",
    title: "Kanbalone User Guide",
    description: "Learn Kanbalone from first launch through board setup, ticket creation, and cleanup.",
    source: "docs/en/user-guide.md",
    output: "en/user-guide/index.html",
    path: "/en/user-guide/",
    section: "user-guide",
    switchLabel: "日本語",
    switchHref: `${BASE_PATH}/ja/user-guide/`,
  },
  {
    lang: "ja",
    title: "Kanbalone API ガイド",
    description: "curlでボードを確認し、チケットを作成して完了するまでの手順と、更新が競合した場合の対処を紹介します。",
    source: "docs/ja/ai-api-guide.md",
    output: "ja/api/index.html",
    path: "/ja/api/",
    section: "api",
    switchLabel: "English",
    switchHref: `${BASE_PATH}/en/api/`,
  },
  {
    lang: "ja",
    title: "Kanbalone APIの使用例",
    description: "ボードの準備、チケットの操作、外部連携など、目的別にKanbalone APIの使用例を探せます。",
    source: "docs/ja/api-examples.md",
    output: "ja/api-examples/index.html",
    path: "/ja/api-examples/",
    section: "api",
    switchLabel: "English",
    switchHref: `${BASE_PATH}/en/api-examples/`,
  },
  {
    lang: "ja",
    title: "Kanbalone データモデルと概念",
    description: "Kanbalone の Board、Lane、Ticket、Relation、Archive の考え方を説明します。",
    source: "docs/ja/concepts.md",
    output: "ja/concepts/index.html",
    path: "/ja/concepts/",
    section: "api",
    switchLabel: "English",
    switchHref: `${BASE_PATH}/en/concepts/`,
  },
  {
    lang: "en",
    title: "Kanbalone API Guide",
    description: "Use curl to inspect a board, create and complete a ticket, and handle conflicting updates.",
    source: "docs/en/ai-api-guide.md",
    output: "en/api/index.html",
    path: "/en/api/",
    section: "api",
    switchLabel: "日本語",
    switchHref: `${BASE_PATH}/ja/api/`,
  },
  {
    lang: "en",
    title: "Kanbalone API Examples",
    description: "Practical curl examples for using the Kanbalone API.",
    source: "docs/en/api-examples.md",
    output: "en/api-examples/index.html",
    path: "/en/api-examples/",
    section: "api",
    switchLabel: "日本語",
    switchHref: `${BASE_PATH}/ja/api-examples/`,
  },
  {
    lang: "en",
    title: "Kanbalone Data Model And Concepts",
    description: "Learn the Kanbalone Board, Lane, Ticket, Relation, and Archive model.",
    source: "docs/en/concepts.md",
    output: "en/concepts/index.html",
    path: "/en/concepts/",
    section: "api",
    switchLabel: "日本語",
    switchHref: `${BASE_PATH}/ja/concepts/`,
  },
];

function rewriteAssetLinks(markdown) {
  return markdown.replaceAll("../assets/", `${BASE_PATH}/assets/`)
    .replaceAll("](../openapi.yaml)", `](${BASE_PATH}/openapi.yaml)`);
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function navLink(href, label, active) {
  return `<a${active ? ' class="active"' : ""} href="${href}">${label}</a>`;
}

function guideMenu(lang, pagePath, directory, contents) {
  const home = `/${lang}/${directory}/`;
  const isApi = directory === "api-examples";
  const overview = isApi
    ? (lang === "ja" ? "APIの使用例一覧" : "All API examples")
    : (lang === "ja" ? "ガイドの目次" : "Guide overview");
  const items = [
    [home, overview],
    ...(isApi ? apiTopics : topics).map(([slug, ja, en]) => [home + slug + "/", lang === "ja" ? ja : en]),
  ];
  return items.map(([href, label]) => {
    const current = href === pagePath;
    const link = `<a href="${BASE_PATH}${href}"${current ? ' aria-current="page"' : ""}>${escapeHtml(label)}</a>`;
    return current && isApi ? `${link}<div class="topic-sections">${contents}</div>` : link;
  }).join("\n");
}

function renderPage({ lang, contents, title, description, body, switchLabel, switchHref, path: pagePath, section, directory }) {
  const pageUrl = `${SITE_BASE_URL}${pagePath}`;
  const imageUrl = `${SITE_BASE_URL}/assets/app-icon-512.png`;
  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="description" content="${escapeHtml(description)}" />
    <meta name="theme-color" content="#1f6f5f" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Kanbalone" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${pageUrl}" />
    <meta property="og:image" content="${imageUrl}" />
    <meta property="og:image:width" content="512" />
    <meta property="og:image:height" content="512" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${imageUrl}" />
    <title>${title}</title>
    <link rel="canonical" href="${pageUrl}" />
    <link rel="icon" href="${BASE_PATH}/assets/favicon.svg" type="image/svg+xml" />
    <link rel="icon" href="${BASE_PATH}/assets/favicon-32.png" sizes="32x32" type="image/png" />
    <link rel="apple-touch-icon" href="${BASE_PATH}/assets/apple-touch-icon.png" />
    <link rel="stylesheet" href="${BASE_PATH}/assets/pages.css" />
  </head>
  <body>
    <header class="site-header">
      <a class="brand" href="${BASE_PATH}/${lang}/user-guide/">
        <img src="${BASE_PATH}/assets/app-icon.svg" alt="" width="40" height="40" />
        <span>Kanbalone</span>
      </a>
      <nav>
        ${navLink(`${BASE_PATH}/${lang}/user-guide/`, lang === "ja" ? "ユーザーガイド" : "User Guide", section === "user-guide")}
        ${navLink(`${BASE_PATH}/${lang}/api/`, "API", section === "api")}
        ${navLink(`${BASE_PATH}/${lang}/migration/`, lang === "ja" ? "移行ガイド" : "Migration", section === "migration")}
        <a href="${switchHref}">${switchLabel}</a>
        <a href="https://github.com/wamukat/kanbalone">GitHub</a>
      </nav>
    </header>
    <div class="layout">
      <nav class="chapters" aria-label="${lang === "ja" ? "目次" : "Contents"}">
        ${directory ? guideMenu(lang, pagePath, directory, contents) : contents}
      </nav>
      <main class="content">
        ${body}
      </main>
    </div>
    <footer class="site-footer">
      <a href="https://github.com/wamukat/kanbalone">Kanbalone (v${packageJson.version})</a>
    </footer>
  </body>
</html>
`;
}

const css = `:root {
  --bg: #f3f2ea;
  --panel: #fffdf7;
  --text: #1c1c17;
  --muted: #686355;
  --line: #d7d1c2;
  --accent: #1f6f5f;
  font-family: "Avenir Next", "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", sans-serif;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
}

a {
  color: var(--accent);
}

.site-header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.8rem max(1rem, calc((100vw - 1160px) / 2));
  border-bottom: 1px solid rgba(104, 99, 85, 0.18);
  background: rgba(243, 242, 234, 0.94);
  backdrop-filter: blur(8px);
}

.brand,
.site-header nav,
.site-footer a {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  color: var(--text);
  text-decoration: none;
}

.brand {
  font-weight: 700;
}

.brand img {
  border-radius: 8px;
}

.site-header nav {
  flex-wrap: wrap;
  justify-content: flex-end;
}

.site-header nav a,
.site-footer a {
  color: var(--muted);
}

.site-header nav a.active {
  color: var(--accent);
  font-weight: 700;
}

.site-header nav a:hover,
.site-footer a:hover {
  color: var(--accent);
}

.layout {
  display: grid;
  grid-template-columns: 15rem minmax(0, 1fr);
  gap: 3.5rem;
  max-width: calc(1160px + 2rem);
  margin: 0 auto;
  padding: 2.5rem 1rem 4rem;
}

.chapters {
  position: sticky;
  top: 6.5rem;
  align-self: start;
  max-height: calc(100vh - 8rem);
  overflow: auto;
  border-left: 1px solid var(--line);
  font-size: .93rem;
}

.chapters a {
  display: block;
  padding: .55rem .85rem;
  line-height: 1.5;
  text-decoration: none;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.topic-sections a {
  padding: .25rem .85rem .25rem 1.6rem;
  font-size: .88em;
}

.chapters a:hover, .chapters [aria-current] {
  color: var(--accent);
  background: #e0ebe4;
}

.chapters [aria-current] {
  box-shadow: inset 3px 0 var(--accent);
  font-weight: 700;
}

.content { overflow-wrap: anywhere; }
.content [id] { scroll-margin-top: 6rem; }
.content li > a[id]:target ~ a[href] { background: #e0ebe4; }
.content a { text-underline-offset: .2em; }
.content li + li { margin-top: .5rem; }
.content table { display: block; overflow-x: auto; border-collapse: collapse; }
.content td, .content th { border: 1px solid var(--line); padding: .5rem; text-align: left; }
.content h1 { margin: 0 0 1.2rem; font-size: clamp(1.6rem, 3vw, 2.15rem); line-height: 1.35; }

@media (max-width: 850px) {
  .site-header { position: static; flex-wrap: wrap; }
  .site-header nav { justify-content: flex-start; }
  .layout { display: flex; flex-direction: column-reverse; gap: 1.5rem; padding-top: 1.5rem; }
  .chapters { position: static; max-height: none; width: 100%; }
}

.content h2 {
  margin: 2.2rem 0 0.8rem;
  padding-top: 0.3rem;
  font-size: 1.35rem;
}

.content p,
.content li {
  line-height: 1.75;
}

.content img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 1.1rem auto 1.6rem;
  border: 1px solid rgba(104, 99, 85, 0.18);
  border-radius: 8px;
  box-shadow: 0 10px 25px rgba(38, 35, 28, 0.08);
}

.content code {
  border-radius: 6px;
  background: rgba(31, 111, 95, 0.08);
  padding: 0.1rem 0.28rem;
}

.content pre {
  overflow-x: auto;
  padding: 1rem;
  border: 1px solid rgba(104, 99, 85, 0.16);
  border-radius: 8px;
  background: var(--panel);
}

.content pre code {
  background: transparent;
  padding: 0;
}

.site-footer {
  display: flex;
  justify-content: center;
  padding: 1.4rem 1rem 2rem;
  border-top: 1px solid rgba(104, 99, 85, 0.16);
}
`;

function buildApiIntro(page) {
  const ja = page.lang === "ja";
  const links = [
    ["api", ja ? "APIガイド" : "API guide"],
    ["api-examples", ja ? "APIの使用例" : "API examples"],
    ["concepts", ja ? "データモデルと概念" : "Data model and concepts"],
  ].filter(([slug]) => page.path !== `/${page.lang}/${slug}/`)
    .map(([slug, label]) => `[${label}](${BASE_PATH}/${page.lang}/${slug}/)`);
  return [...links, `[OpenAPI YAML](${BASE_PATH}/openapi.yaml)`].join(" · ");
}

async function readPageMarkdown(page) {
  const markdown = rewriteAssetLinks(await readFile(path.join(ROOT, page.source), "utf8")).replace(/\]\(([^)\s]+\.md)(#[^)\s]*)?\)/g, (match, href, anchor = "") => {
    const target = path.resolve(ROOT, path.dirname(page.source), href);
    const linked = pages.find((entry) => path.resolve(ROOT, entry.source) === target);
    return linked ? `](${BASE_PATH}${linked.path}${anchor})` : match;
  });
  if (page.section === "user-guide") return markdown;
  const intro = page.section === "migration"
    ? `[${page.lang === "ja" ? "AIに渡せるMarkdown版" : "Markdown version for AI"}](${BASE_PATH}/${page.lang}/migration-guide.md)`
    : buildApiIntro(page);
  return markdown.replace(/^# .+/, heading => `${heading}\n\n${intro}`);
}

async function writePage(page) {
  const markdown = await readPageMarkdown(page);
  // Preserve explicit anchors, including the ones linked from older guides.
  const ids = new Set(Array.from(markdown.matchAll(/<a id="([^"]+)"/g), match => match[1]));
  const headings = [];
  const body = marked.parse(markdown).replace(/<h([23])>(.*?)<\/h\1>/g, (_, level, html) => {
    const label = html.replace(/<[^>]*>/g, "");
    const slug = label.toLowerCase().replace(/&[^;]+;|[^\p{L}\p{N}_ -]/gu, "").replaceAll(" ", "-") || "section";
    let id = slug;
    for (let n = 1; ids.has(id); n++) id = slug + "-" + n;
    ids.add(id);
    if (level === "2") headings.push(`<a href="#${id}">${label}</a>`);
    return `<h${level} id="${id}">${html}</h${level}>`;
  });
  const contents = headings.join("\n");
  const outputPath = path.join(OUT_DIR, page.output);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, renderPage({ ...page, body, contents }), "utf8");
}

await rm(OUT_DIR, { recursive: true, force: true });
await mkdir(ASSET_DIR, { recursive: true });
await cp(path.join(ROOT, "docs/assets"), ASSET_DIR, { recursive: true });
await cp(path.join(ROOT, "public/app-icon.svg"), path.join(ASSET_DIR, "app-icon.svg"));
await cp(path.join(ROOT, "public/app-icon-512.png"), path.join(ASSET_DIR, "app-icon-512.png"));
await cp(path.join(ROOT, "public/favicon.svg"), path.join(ASSET_DIR, "favicon.svg"));
await cp(path.join(ROOT, "public/favicon-32.png"), path.join(ASSET_DIR, "favicon-32.png"));
await cp(path.join(ROOT, "public/apple-touch-icon.png"), path.join(ASSET_DIR, "apple-touch-icon.png"));
await cp(path.join(ROOT, "docs/openapi.yaml"), path.join(OUT_DIR, "openapi.yaml"));
await writeFile(path.join(ASSET_DIR, "pages.css"), css, "utf8");

for (const page of pages) {
  await writePage(page);
  await cp(path.join(ROOT, page.source), path.join(OUT_DIR, page.lang, path.basename(page.source)));
}

await writeFile(
  path.join(OUT_DIR, "index.html"),
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="description" content="Kanbalone user guide and API guide." />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Kanbalone" />
    <meta property="og:title" content="Kanbalone Guides" />
    <meta property="og:description" content="Kanbalone user guide and API guide." />
    <meta property="og:url" content="${SITE_BASE_URL}/" />
    <meta property="og:image" content="${SITE_BASE_URL}/assets/app-icon-512.png" />
    <meta name="twitter:card" content="summary" />
    <meta http-equiv="refresh" content="0; url=${BASE_PATH}/ja/user-guide/" />
    <title>Kanbalone Guides</title>
    <link rel="canonical" href="${SITE_BASE_URL}/" />
    <link rel="icon" href="${BASE_PATH}/assets/favicon.svg" type="image/svg+xml" />
  </head>
  <body>
    <p><a href="${BASE_PATH}/ja/user-guide/">Kanbalone ユーザーガイド</a></p>
    <p><a href="${BASE_PATH}/ja/api/">Kanbalone API ガイド</a></p>
    <p><a href="${BASE_PATH}/en/user-guide/">Kanbalone User Guide</a></p>
    <p><a href="${BASE_PATH}/en/api/">Kanbalone API Guide</a></p>
  </body>
</html>
`,
  "utf8",
);

// Check the actual output, including language switches and subpath deployments.
const documents = new Map();
for (const page of [...pages, { path: "/", output: "index.html" }]) {
  const html = await readFile(path.join(OUT_DIR, page.output), "utf8");
  documents.set(BASE_PATH + page.path, html);
}
for (const [source, html] of documents) {
  for (const [, href] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
    const url = new URL(href, SITE_ORIGIN + source);
    if (url.origin !== SITE_ORIGIN) continue;
    const target = documents.get(url.pathname);
    if (target !== undefined) {
      if (!url.hash || target.includes(`id="${decodeURIComponent(url.hash.slice(1))}"`)) continue;
    } else if (url.pathname.startsWith(BASE_PATH + "/") && !url.pathname.endsWith("/")) {
      await access(path.join(OUT_DIR, url.pathname.slice(BASE_PATH.length)));
      continue;
    }
    throw new Error(`Broken guide link in ${source}: ${href}`);
  }
}
