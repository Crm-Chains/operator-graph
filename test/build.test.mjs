import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildModel } from "../src/build.mjs";
import { DEFAULT_COLOR } from "../src/palette.mjs";

function makeVault(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-graph-build-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return root;
}

const PALETTE = JSON.stringify({
  colorGroups: [
    { query: 'file:"Agent - "', color: { a: 1, rgb: 0xa78bfa } },
    { query: 'path:"raw/"', color: { a: 1, rgb: 0xbef264 } },
    { query: "tag:#orphan", color: { a: 1, rgb: 0xf59e0b } },
  ],
});

function colorsByPath(model) {
  return Object.fromEntries(model.nodes.map((n) => [n.path, n.color]));
}

test("buildModel colors each page with the first palette group it matches", () => {
  const root = makeVault({
    ".obsidian/graph.json": PALETTE,
    "Hub - Home.md": "[[Agent - Scout]] [[raw/notes]] [[Plain]]",
    "Agent - Scout.md": "[[Hub - Home]]",
    "Agent - Stray.md": "No one links here.",
    "raw/notes.md": "",
    "Stray.md": "Nor here.",
    "Plain.md": "",
  });
  try {
    const { model, warnings } = buildModel(root, { name: "fixture", generatedAt: new Date("2026-01-01T00:00:00Z") });
    assert.deepEqual(warnings, []);
    assert.equal(model.name, "fixture");
    assert.equal(model.generatedAt, "2026-01-01T00:00:00.000Z");
    assert.deepEqual(model.palette, { source: ".obsidian/graph.json", groups: 3 });
    assert.deepEqual(colorsByPath(model), {
      "Agent - Scout.md": "#a78bfa",
      "Agent - Stray.md": "#a78bfa", // an orphan, but the Agent group comes first
      "Hub - Home.md": DEFAULT_COLOR, // exempt from orphan status, matches no group
      "Plain.md": DEFAULT_COLOR,
      "Stray.md": "#f59e0b",
      "raw/notes.md": "#bef264",
    });
    assert.deepEqual(
      model.legend.map((g) => [g.group, g.label, g.color, g.count]),
      [
        [0, "Agent", "#a78bfa", 2],
        [1, "raw/", "#bef264", 1],
        [2, "#orphan", "#f59e0b", 1],
        [-1, "Other", DEFAULT_COLOR, 2],
      ],
    );
    assert.deepEqual(model.stats, { pages: 6, links: 4, orphans: 2 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an explicit orphan tag matches tag:#orphan, as it does in Obsidian", () => {
  const root = makeVault({
    ".obsidian/graph.json": PALETTE,
    "Index page.md": "[[Tagged]]",
    "Tagged.md": "---\ntags: [orphan]\n---\nStill tagged by an earlier lint run.",
  });
  try {
    const { model } = buildModel(root, { name: "fixture" });
    const tagged = model.nodes.find((n) => n.name === "Tagged");
    assert.equal(tagged.orphan, false);
    assert.equal(tagged.color, "#f59e0b");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("buildModel falls back to a neutral default when the vault has no palette", () => {
  const root = makeVault({ "a.md": "[[b]]", "b.md": "", "lonely.md": "" });
  try {
    const { model } = buildModel(root, { name: "plain" });
    assert.deepEqual(model.palette, { source: null, groups: 0 });
    assert.ok(model.nodes.every((n) => n.color === DEFAULT_COLOR));
    assert.deepEqual(model.legend, [{ group: -1, label: "Page", query: null, color: DEFAULT_COLOR, count: 3 }]);
    assert.equal(model.stats.orphans, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
