import { test } from "node:test";
import assert from "node:assert/strict";

import { VIS_NETWORK_SRI, VIS_NETWORK_URL, renderHtml } from "../src/render.mjs";

function readGraphData(html) {
  const m = /<script id="graph-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, "graph data block present");
  return JSON.parse(m[1]);
}

const HOSTILE = "</script><script>alert(1)</script>";

function model(overrides = {}) {
  return {
    name: "Demo vault",
    generatedAt: "2026-01-01T00:00:00.000Z",
    palette: { source: ".obsidian/graph.json", groups: 1 },
    stats: { pages: 2, links: 1, orphans: 1 },
    legend: [
      { group: 0, label: "Agent", query: 'file:"Agent - "', color: "#a78bfa", count: 1 },
      { group: -1, label: "Other", query: null, color: "#9ca3af", count: 1 },
    ],
    nodes: [
      { id: 0, name: "Agent - Scout", path: "Agent - Scout.md", group: 0, color: "#a78bfa", tags: [], inbound: 0, outbound: 1, degree: 1, orphan: true },
      { id: 1, name: HOSTILE, path: HOSTILE + ".md", group: -1, color: "#9ca3af", tags: [], inbound: 1, outbound: 0, degree: 1, orphan: false },
    ],
    edges: [[0, 1]],
    ...overrides,
  };
}

test("renderHtml embeds the graph as inert JSON that survives hostile page names", () => {
  const html = renderHtml(model());
  assert.ok(!html.includes("<script>alert(1)"), "page names cannot open a script element");
  const data = readGraphData(html);
  assert.equal(data.nodes.length, 2);
  assert.equal(data.nodes[1].name, HOSTILE);
  assert.deepEqual(data.edges, [[0, 1]]);
});

test("renderHtml escapes the vault name in markup", () => {
  const html = renderHtml(model({ name: "<b>Vault</b>" }));
  assert.match(html, /<title>&lt;b&gt;Vault&lt;\/b&gt; — operator-graph<\/title>/);
  assert.ok(!html.includes("<b>Vault</b>"));
});

test("renderHtml loads vis-network 9.1.9 from unpkg, pinned by an integrity hash", () => {
  assert.equal(VIS_NETWORK_URL, "https://unpkg.com/vis-network@9.1.9/standalone/umd/vis-network.min.js");
  assert.equal(VIS_NETWORK_SRI, "sha384-yxKDWWf0wwdUj/gPeuL11czrnKFQROnLgY8ll7En9NYoXibgg3C6NK/UDHNtUgWJ");
  assert.ok(
    renderHtml(model()).includes(
      `<script src="${VIS_NETWORK_URL}" integrity="${VIS_NETWORK_SRI}" crossorigin="anonymous"></script>`,
    ),
  );
});

test("renderHtml includes search, the legend and a node detail panel", () => {
  const html = renderHtml(model());
  for (const id of ["search", "legend", "detail", "graph"]) {
    assert.match(html, new RegExp(`id="${id}"`), `#${id}`);
  }
  assert.match(html, /2 pages · 1 link · 1 orphan/);
  assert.match(html, /\.obsidian\/graph\.json/);
});

test("renderHtml adds live reload only when asked", () => {
  assert.ok(!renderHtml(model()).includes("/__version"));
  const served = renderHtml(model(), { liveReload: { endpoint: "/__version", version: "abc123" } });
  assert.ok(served.includes("/__version"));
  assert.ok(served.includes('"abc123"'));
});
