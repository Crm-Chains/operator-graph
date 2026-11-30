import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  buildGraph,
  extractWikilinks,
  isOrphanExempt,
  listPages,
  parseFrontmatter,
  parsePage,
  scanVault,
} from "../src/scan.mjs";

// A minimal page for buildGraph: path, links and optional frontmatter fields.
function page(relPath, links = [], extra = {}) {
  return {
    path: relPath,
    name: path.posix.basename(relPath).replace(/\.md$/i, ""),
    tags: [],
    aliases: [],
    type: null,
    links,
    ...extra,
  };
}

function byPath(graph) {
  return Object.fromEntries(graph.nodes.map((n) => [n.path, n]));
}

function edgeList(graph) {
  return graph.edges.map(([from, to]) => `${graph.nodes[from].path} -> ${graph.nodes[to].path}`).sort();
}

test("extractWikilinks reads plain, alias and heading forms", () => {
  assert.deepEqual(extractWikilinks("See [[Alpha]] and [[Beta|the beta]]."), ["Alpha", "Beta"]);
  assert.deepEqual(extractWikilinks("[[Gamma#Usage]] [[Delta#Setup|setup]] [[Epsilon#^block-1]]"), [
    "Gamma",
    "Delta",
    "Epsilon",
  ]);
});

test("extractWikilinks reads embeds, .md targets, folder paths and table-escaped aliases", () => {
  assert.deepEqual(extractWikilinks("![[Diagram]] [[Notes.md]] [[raw/field notes]] | [[Zeta\\|z]] |"), [
    "Diagram",
    "Notes",
    "raw/field notes",
    "Zeta",
  ]);
});

test("extractWikilinks dedupes and ignores same-page and empty links", () => {
  assert.deepEqual(extractWikilinks("[[A]] [[A|again]] [[A#Part]] [[#Local heading]] [[]]"), ["A"]);
});

test("extractWikilinks ignores links inside code", () => {
  const md = [
    "Real [[Linked]]",
    "```",
    "[[In Fence]]",
    "```",
    "~~~md",
    "[[In Tilde Fence]]",
    "~~~",
    "Inline `[[In Code]]` here, then [[After Code]]",
  ].join("\r\n");
  assert.deepEqual(extractWikilinks(md), ["Linked", "After Code"]);
});

test("parseFrontmatter reads tags, aliases and type in flow, block and scalar forms", () => {
  const fm = parseFrontmatter(
    [
      "---",
      "type: hub",
      'tags: [concept, "framework"]   # required',
      "aliases:",
      "  - Feedback Loop",
      "  - 'Loops, feedback'",
      "---",
      "Body text",
    ].join("\r\n"),
  );
  assert.equal(fm.type, "hub");
  assert.deepEqual(fm.tags, ["concept", "framework"]);
  assert.deepEqual(fm.aliases, ["Feedback Loop", "Loops, feedback"]);
  assert.equal(fm.body, "Body text");

  assert.deepEqual(parseFrontmatter("---\ntags: alpha, beta\n---\n").tags, ["alpha", "beta"]);
});

test("parseFrontmatter returns empty fields when there is no frontmatter", () => {
  const fm = parseFrontmatter("# Title\n\ntags: [not, frontmatter]\n");
  assert.deepEqual(fm.tags, []);
  assert.deepEqual(fm.aliases, []);
  assert.equal(fm.type, null);
  assert.equal(fm.body, "# Title\n\ntags: [not, frontmatter]\n");
});

test("parseFrontmatter reads the page title", () => {
  assert.equal(parseFrontmatter('---\ntitle: "Meta - Index"\ntype: meta\n---\n').title, "Meta - Index");
  assert.equal(parseFrontmatter("---\r\ntitle: Concept - Loops   # shown as the heading\r\n---\r\n").title, "Concept - Loops");
  assert.equal(parseFrontmatter("# No frontmatter\n").title, null);
  assert.equal(parsePage("wiki/_meta/index.md", "---\ntitle: Meta - Index\n---\n").title, "Meta - Index");
});

test("parsePage collects frontmatter and inline tags, normalized", () => {
  const p = parsePage(
    "wiki/Concept - Loops.md",
    [
      "---",
      "tags: [Concept, '#framework']",
      "---",
      "# Heading",
      "Text #inline-tag and #nested/child, not#this, [[A#B]], `#code`, #1984, http://example.com/#frag",
      "See [[Other Page|other]].",
    ].join("\n"),
  );
  assert.equal(p.path, "wiki/Concept - Loops.md");
  assert.equal(p.name, "Concept - Loops");
  assert.deepEqual(p.tags, ["concept", "framework", "inline-tag", "nested/child"]);
  assert.deepEqual(p.links, ["A", "Other Page"]);
});

test("buildGraph makes one node per page and counts inbound, outbound and degree", () => {
  const graph = buildGraph([
    page("A.md", ["B", "C", "B", "Missing"]),
    page("B.md", ["C"]),
    page("C.md", ["A", "C"]),
    page("D.md", ["A"]),
    page("E.md"),
  ]);
  assert.equal(graph.nodes.length, 5);
  assert.deepEqual(edgeList(graph), ["A.md -> B.md", "A.md -> C.md", "B.md -> C.md", "C.md -> A.md", "D.md -> A.md"]);
  const n = byPath(graph);
  assert.deepEqual(
    ["A.md", "B.md", "C.md", "D.md", "E.md"].map((p) => [n[p].inbound, n[p].outbound, n[p].degree]),
    [
      [2, 2, 4],
      [1, 1, 2],
      [2, 1, 3],
      [0, 1, 1],
      [0, 0, 0],
    ],
  );
});

test("buildGraph marks pages with no inbound links as orphans; self-links do not count", () => {
  // A <- Loner and B <- A; Loner links only to itself (ignored) and out to A.
  const graph = buildGraph([page("A.md", ["B"]), page("B.md"), page("Loner.md", ["Loner", "A"])]);
  const n = byPath(graph);
  assert.equal(n["A.md"].orphan, false);
  assert.equal(n["B.md"].orphan, false);
  assert.equal(n["Loner.md"].orphan, true);
  assert.equal(n["Loner.md"].inbound, 0);
  assert.equal(n["Loner.md"].outbound, 1);
});

test("hubs and admin files are exempt from orphan status, per the graph-visuals schema", () => {
  const graph = buildGraph([
    page("Hub - Home.md"),
    page("Overview.md", [], { type: "hub" }),
    page("index.md"),
    page("log.md"),
    page("CLAUDE.md"),
    page("wiki/index.md"),
    page("Hubcap.md"),
    page("Lonely.md"),
  ]);
  const orphans = graph.nodes.filter((n) => n.orphan).map((n) => n.path);
  assert.deepEqual(orphans, ["Hubcap.md", "Lonely.md"]);
  assert.equal(isOrphanExempt(page("Overview.md", [], { type: "Hub" })), true);
});

test("links resolve by name (any case), alias, folder path and nearest duplicate", () => {
  const graph = buildGraph([
    page("notes/Alpha.md", [], { aliases: ["First Letter"] }),
    page("archive/Alpha.md"),
    page("notes/Beta.md", ["alpha", "first letter", "archive/Alpha", "./Alpha.md"]),
    page("Gamma.md", ["Alpha"]),
  ]);
  assert.deepEqual(edgeList(graph), [
    "Gamma.md -> notes/Alpha.md",
    "notes/Beta.md -> archive/Alpha.md",
    "notes/Beta.md -> notes/Alpha.md",
  ]);
});

test("links fall back to the frontmatter title, as operator-os pages are linked", () => {
  const graph = buildGraph([
    page("wiki/_meta/index.md", [], { title: "Meta - Index", aliases: ["Wiki Index"] }),
    page("wiki/_meta/about-this-wiki.md", ["Meta - Index"], { title: "Meta - About This Wiki" }),
    page("wiki/example-concept.md", ["meta - about this wiki"], { title: "Concept - RAG" }),
    page("notes/reader.md", ["Wiki Index", "Concept - RAG"]),
  ]);
  assert.deepEqual(edgeList(graph), [
    "notes/reader.md -> wiki/_meta/index.md",
    "notes/reader.md -> wiki/example-concept.md",
    "wiki/_meta/about-this-wiki.md -> wiki/_meta/index.md",
    "wiki/example-concept.md -> wiki/_meta/about-this-wiki.md",
  ]);
});

test("file names beat aliases, aliases beat titles, and the first path wins a shared title", () => {
  const graph = buildGraph([
    page("z/second.md", [], { title: "Shared Title" }),
    page("Alpha.md"),
    page("alias-alpha.md", [], { aliases: ["Alpha"] }),
    page("title-alpha.md", [], { title: "Alpha" }),
    page("alias-beta.md", [], { aliases: ["Beta"] }),
    page("title-beta.md", [], { title: "Beta" }),
    page("a/first.md", [], { title: "Shared Title" }),
    page("reader.md", ["Alpha", "Beta", "shared title"]),
  ]);
  assert.deepEqual(
    edgeList(graph).filter((edge) => edge.startsWith("reader.md")),
    ["reader.md -> Alpha.md", "reader.md -> a/first.md", "reader.md -> alias-beta.md"],
  );
});

test("listPages walks Markdown files and skips dot-folders and node_modules", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-graph-scan-"));
  try {
    for (const rel of ["a.md", "sub/deeper/b.md", "sub/c.txt", ".obsidian/x.md", ".git/y.md", "node_modules/pkg/README.md"]) {
      const abs = path.join(root, ...rel.split("/"));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, rel === "a.md" ? "[[b]]" : "", "utf8");
    }
    assert.deepEqual(listPages(root), ["a.md", "sub/deeper/b.md"]);
    const pages = scanVault(root);
    assert.deepEqual(
      pages.map((p) => [p.path, p.name, p.links]),
      [
        ["a.md", "a", ["b"]],
        ["sub/deeper/b.md", "b", []],
      ],
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
