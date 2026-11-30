import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DEFAULT_COLOR,
  assignGroup,
  colorToCss,
  compileGroups,
  compileQuery,
  labelForQuery,
  loadPalette,
  parseQuery,
} from "../src/palette.mjs";

// A page as the matcher sees it: file name without .md, vault-relative path, tags.
function page(relPath, tags = []) {
  return { name: path.posix.basename(relPath).replace(/\.md$/i, ""), path: relPath, tags };
}

// operator-os's canonical palette (wiki/schema/graph-visuals.md), in order.
const OPERATOR_OS_GROUPS = [
  { query: 'file:"Project - "', color: { a: 1, rgb: 16436245 } },
  { query: 'file:"Swarm - "', color: { a: 1, rgb: 15485081 } },
  { query: 'file:"Agent - "', color: { a: 1, rgb: 10980346 } },
  { query: 'file:"Skill - "', color: { a: 1, rgb: 3718648 } },
  { query: 'file:"MCP - "', color: { a: 1, rgb: 12458077 } },
  { query: 'file:"Task - "', color: { a: 1, rgb: 15680580 } },
  { query: 'file:"Idea - "', color: { a: 1, rgb: 16622767 } },
  { query: 'file:"Source - " OR path:"raw/"', color: { a: 1, rgb: 12513892 } },
  { query: 'file:"Concept - " OR file:"Synthesis - " OR file:"Meta - "', color: { a: 1, rgb: 4674921 } },
  { query: "tag:#orphan", color: { a: 1, rgb: 16096779 } },
];

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "operator-graph-palette-"));
}

function writeFile(root, rel, content) {
  const abs = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
}

test("parseQuery reads quoted file: and path: terms", () => {
  assert.deepEqual(parseQuery('file:"Project - "'), [[{ op: "file", value: "Project - " }]]);
  assert.deepEqual(parseQuery('path:"raw/"'), [[{ op: "path", value: "raw/" }]]);
  assert.deepEqual(parseQuery("path:raw/"), [[{ op: "path", value: "raw/" }]]);
});

test("parseQuery splits on OR and treats space-separated terms as AND", () => {
  assert.deepEqual(parseQuery('file:"Source - " OR path:"raw/"'), [
    [{ op: "file", value: "Source - " }],
    [{ op: "path", value: "raw/" }],
  ]);
  assert.deepEqual(parseQuery('file:"Agent - " path:"swarms/"'), [
    [
      { op: "file", value: "Agent - " },
      { op: "path", value: "swarms/" },
    ],
  ]);
});

test("parseQuery normalizes tag terms with or without #", () => {
  assert.deepEqual(parseQuery("tag:#orphan"), [[{ op: "tag", value: "orphan" }]]);
  assert.deepEqual(parseQuery("tag:Orphan"), [[{ op: "tag", value: "orphan" }]]);
});

test("parseQuery rejects syntax it cannot evaluate", () => {
  for (const query of [
    'content:"x"',
    "orphan",
    '(file:"a")',
    '-file:"a"',
    "",
    'file:"a" OR',
    'OR file:"a"',
    'file:"unterminated',
    'file:""',
    "tag:#",
  ]) {
    assert.throws(() => parseQuery(query), undefined, `expected ${JSON.stringify(query)} to be rejected`);
  }
});

test("file: matches a case-insensitive substring of the file name, without .md", () => {
  const isAgent = compileQuery('file:"Agent - "');
  assert.equal(isAgent(page("agents/Agent - Scout.md")), true);
  assert.equal(isAgent(page("agent - lowercase.md")), true);
  assert.equal(isAgent(page("Agents overview.md")), false);
  assert.equal(isAgent(page("Agent - Scout/notes.md")), false, "folder names are not file names");
  assert.equal(compileQuery('file:"Scout.md"')(page("Agent - Scout.md")), false);
});

test("path: matches a case-insensitive substring of the vault-relative path", () => {
  const isRaw = compileQuery('path:"raw/"');
  assert.equal(isRaw(page("raw/field notes.md")), true);
  assert.equal(isRaw(page("wiki/RAW/field notes.md")), true);
  assert.equal(isRaw(page("wiki/drawings.md")), false);
});

test("tag: matches the exact tag and nested tags beneath it", () => {
  const isOrphan = compileQuery("tag:#orphan");
  assert.equal(isOrphan(page("a.md", ["orphan"])), true);
  assert.equal(isOrphan(page("a.md", ["orphan/stale"])), true);
  assert.equal(isOrphan(page("a.md", ["Orphan"])), true);
  assert.equal(isOrphan(page("a.md", ["orphaned"])), false);
  assert.equal(isOrphan(page("a.md", [])), false);
});

test("OR matches either side; AND needs every term", () => {
  const intake = compileQuery('file:"Source - " OR path:"raw/"');
  assert.equal(intake(page("Source - Interview.md")), true);
  assert.equal(intake(page("raw/notes.md")), true);
  assert.equal(intake(page("Concept - Loops.md")), false);

  const both = compileQuery('file:"Agent - " path:"swarms/"');
  assert.equal(both(page("swarms/Agent - Scout.md")), true);
  assert.equal(both(page("agents/Agent - Scout.md")), false);
});

test("the first matching group wins", () => {
  const { groups } = compileGroups([
    { query: 'path:"swarms/"', color: { a: 1, rgb: 0x111111 } },
    { query: 'file:"Agent - "', color: { a: 1, rgb: 0x222222 } },
    { query: "tag:#orphan", color: { a: 1, rgb: 0x333333 } },
  ]);
  assert.equal(assignGroup(page("swarms/Agent - Scout.md"), groups), 0);
  assert.equal(assignGroup(page("agents/Agent - Scout.md", ["orphan"]), groups), 1);
  assert.equal(assignGroup(page("Stray note.md", ["orphan"]), groups), 2);
  assert.equal(assignGroup(page("Stray note.md"), groups), -1);
});

test("colorToCss converts Obsidian's decimal RGB", () => {
  assert.equal(colorToCss({ a: 1, rgb: 16436245 }), "#facc15");
  assert.equal(colorToCss({ rgb: 0 }), "#000000");
  assert.equal(colorToCss({ a: 0.5, rgb: 0xff0000 }), "rgba(255, 0, 0, 0.5)");
  assert.equal(colorToCss({ a: 1, rgb: -1 }), null);
  assert.equal(colorToCss({ a: 1, rgb: "16436245" }), null);
  assert.equal(colorToCss(undefined), null);
});

test("labelForQuery turns queries into legend labels", () => {
  assert.equal(labelForQuery(parseQuery('file:"Project - "')), "Project");
  assert.equal(labelForQuery(parseQuery('file:"Source - " OR path:"raw/"')), "Source / raw/");
  assert.equal(
    labelForQuery(parseQuery('file:"Concept - " OR file:"Synthesis - " OR file:"Meta - "')),
    "Concept / Synthesis / Meta",
  );
  assert.equal(labelForQuery(parseQuery("tag:#orphan")), "#orphan");
  assert.equal(labelForQuery(parseQuery('file:"Agent - " path:"swarms/"')), "Agent + swarms/");
});

test("loadPalette reads colorGroups from .obsidian/graph.json, in order", () => {
  const root = tempDir();
  try {
    writeFile(root, ".obsidian/graph.json", JSON.stringify({ showTags: false, colorGroups: OPERATOR_OS_GROUPS }));
    const palette = loadPalette(root);
    assert.equal(palette.source, ".obsidian/graph.json");
    assert.deepEqual(palette.warnings, []);
    assert.equal(palette.groups.length, 10);
    assert.deepEqual(
      palette.groups.map((g) => g.color),
      ["#facc15", "#ec4899", "#a78bfa", "#38bdf8", "#be185d", "#ef4444", "#fda4af", "#bef264", "#475569", "#f59e0b"],
    );
    assert.equal(palette.groups[0].label, "Project");
    assert.equal(palette.groups[9].query, "tag:#orphan");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("loadPalette falls back to a neutral default when the vault has no palette", () => {
  const root = tempDir();
  try {
    writeFile(root, "note.md", "# A note\n");
    const palette = loadPalette(root);
    assert.equal(palette.source, null);
    assert.deepEqual(palette.groups, []);
    assert.deepEqual(palette.warnings, []);
    assert.match(DEFAULT_COLOR, /^#[0-9a-f]{6}$/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("loadPalette uses the schema's canonical block when graph.json has no groups", () => {
  const root = tempDir();
  try {
    writeFile(root, ".obsidian/graph.json", JSON.stringify({ colorGroups: [] }));
    const schema = [
      "# Schema — Graph Visuals",
      "",
      "```json",
      JSON.stringify(OPERATOR_OS_GROUPS.slice(0, 2), null, 2),
      "```",
      "",
    ].join("\r\n");
    writeFile(root, "wiki/schema/graph-visuals.md", schema);
    const palette = loadPalette(root);
    assert.equal(palette.source, "wiki/schema/graph-visuals.md");
    assert.deepEqual(
      palette.groups.map((g) => g.label),
      ["Project", "Swarm"],
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("loadPalette skips groups it cannot evaluate, with a warning for each", () => {
  const root = tempDir();
  try {
    writeFile(
      root,
      ".obsidian/graph.json",
      JSON.stringify({
        colorGroups: [
          { query: 'content:"draft"', color: { a: 1, rgb: 1 } },
          { query: 'file:"Task - "', color: { a: 1, rgb: "red" } },
          { query: 'file:"Idea - "', color: { a: 1, rgb: 16622767 } },
        ],
      }),
    );
    const palette = loadPalette(root);
    assert.equal(palette.groups.length, 1);
    assert.equal(palette.groups[0].label, "Idea");
    assert.equal(palette.warnings.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("loadPalette warns about malformed graph.json and falls back", () => {
  const root = tempDir();
  try {
    writeFile(root, ".obsidian/graph.json", "{ not json");
    const palette = loadPalette(root);
    assert.equal(palette.source, null);
    assert.deepEqual(palette.groups, []);
    assert.equal(palette.warnings.length, 1);
    assert.match(palette.warnings[0], /graph\.json/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
