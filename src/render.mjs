// Renderer: a render model -> one self-contained HTML page.
//
// The graph data, styles and page script are inlined; the only external resource is
// vis-network, loaded from unpkg at a pinned version.

import fs from "node:fs";

import { VERSION } from "./version.mjs";

export const VIS_NETWORK_URL = "https://unpkg.com/vis-network@9.1.9/standalone/umd/vis-network.min.js";
// Subresource Integrity for that exact file: the page holds vault data, so the browser
// refuses to run the library if the CDN ever serves different bytes.
export const VIS_NETWORK_SRI = "sha384-yxKDWWf0wwdUj/gPeuL11czrnKFQROnLgY8ll7En9NYoXibgg3C6NK/UDHNtUgWJ";

const CLIENT_JS = fs.readFileSync(new URL("./client.js", import.meta.url), "utf8");
const CLIENT_CSS = fs.readFileSync(new URL("./client.css", import.meta.url), "utf8");

export function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}

// JSON that is safe inside a <script> element: every "<" is written as a JSON unicode
// escape, so no page name can close the element early.
function scriptJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Polls the server and reloads the page when the vault has been rebuilt (--serve only).
function liveReloadScript({ endpoint, version, intervalMs = 1500 }) {
  return `<script>
(function () {
  var version = ${scriptJson(version)};
  setInterval(function () {
    fetch(${scriptJson(endpoint)}, { cache: "no-store" })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (v) { if (v && v !== version) location.reload(); })
      .catch(function () {});
  }, ${Number(intervalMs) || 1500});
})();
</script>`;
}

/**
 * Render the page. `liveReload: { endpoint, version }` adds a script that reloads the
 * page when `endpoint` reports a different version; only the server uses it.
 */
export function renderHtml(model, { liveReload = null } = {}) {
  const name = escapeHtml(model.name);
  const { pages, links, orphans } = model.stats;
  const palette = model.palette.source
    ? `${escapeHtml(model.palette.source)} (${plural(model.palette.groups, "group")})`
    : "none found, neutral default";
  const generated = escapeHtml(model.generatedAt.replace("T", " ").slice(0, 16)) + " UTC";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="operator-graph ${escapeHtml(VERSION)}">
<title>${name} — operator-graph</title>
<script src="${VIS_NETWORK_URL}" integrity="${VIS_NETWORK_SRI}" crossorigin="anonymous"></script>
<style>
${CLIENT_CSS}
</style>
</head>
<body>
<div id="app">
  <aside id="side">
    <header>
      <h1>${name}</h1>
      <div class="meta">${plural(pages, "page")} · ${plural(links, "link")} · ${plural(orphans, "orphan")}</div>
      <div class="meta">Palette: ${palette}</div>
      <div class="meta">Generated ${generated}</div>
    </header>
    <section>
      <label class="heading" for="search">Search</label>
      <input id="search" type="search" placeholder="Name or path (press / to focus)" autocomplete="off" spellcheck="false">
      <div class="meta" id="match-count" aria-live="polite"></div>
    </section>
    <div class="controls">
      <button id="fit" type="button">Fit</button>
      <button id="physics" type="button">Pause layout</button>
    </div>
    <section>
      <h2>Legend</h2>
      <div class="legend" id="legend"></div>
    </section>
    <section>
      <h2>Selected</h2>
      <div id="detail"><div class="empty">Click a node to inspect it.</div></div>
    </section>
    <footer class="meta">Rendered by <a href="https://github.com/nexuschains/operator-graph">operator-graph</a> ${escapeHtml(VERSION)}</footer>
  </aside>
  <main id="graph" aria-label="Knowledge graph"></main>
</div>
<script id="graph-data" type="application/json">${scriptJson(model)}</script>
<script>
${CLIENT_JS}
</script>
${liveReload ? liveReloadScript(liveReload) : ""}
</body>
</html>
`;
}
