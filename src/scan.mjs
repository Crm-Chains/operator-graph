// Vault scanner: Markdown pages -> nodes and [[wikilink]] edges, with orphans and degree.
//
// Every `.md` file under the vault root is a page (dot-folders such as `.obsidian/` and
// `.git/`, and `node_modules/`, are skipped). A link resolves by folder path, or by name:
// the file name first, then a frontmatter alias (both as Obsidian does), then the
// frontmatter `title`, which operator-os pages are linked by (`[[Meta - Index]]` for
// `_meta/index.md`). Names match in any case. A page is an orphan when no other page
// links to it, unless the graph-visuals schema exempts it: `type: hub` pages,
// `Hub - ` file names, and the admin files index, log and CLAUDE.

import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set(["node_modules"]);
const ADMIN_FILES = new Set(["index", "log", "CLAUDE"]);

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function normalizeText(text) {
  return String(text).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

// Remove fenced code blocks and inline code spans, so links and tags inside code are ignored.
function stripCode(text) {
  const kept = [];
  let fence = null;
  for (const line of text.split("\n")) {
    const marker = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const closes = marker && marker[1][0] === fence[0] && marker[1].length >= fence.length;
      if (closes && /^[ \t]{0,3}(`+|~+)[ \t]*$/.test(line)) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n").replace(/`[^`\n]+`/g, "");
}

/** The file name of a vault-relative path, without `.md`. */
export function pageName(relPath) {
  return path.posix.basename(relPath).replace(/\.md$/i, "");
}

/**
 * Wikilink targets in a page, in order of first appearance: `[[Target]]`,
 * `[[Target|alias]]`, `[[Target#Heading]]`, `[[Target#^block]]` and `![[Target]]` all
 * yield `Target`. Same-page links (`[[#Heading]]`) and links inside code are ignored.
 */
export function extractWikilinks(markdown) {
  const seen = new Set();
  const targets = [];
  for (const match of stripCode(normalizeText(markdown)).matchAll(/!?\[\[([^[\]\n]*)\]\]/g)) {
    let target = match[1];
    const pipe = target.search(/\\?\|/); // `\|` is the alias pipe inside Markdown tables
    if (pipe !== -1) target = target.slice(0, pipe);
    const hash = target.indexOf("#");
    if (hash !== -1) target = target.slice(0, hash);
    target = target.trim().replace(/\.md$/i, "");
    if (target && !seen.has(target)) {
      seen.add(target);
      targets.push(target);
    }
  }
  return targets;
}

function unquote(value) {
  const v = value.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) return v.slice(1, -1);
  return v;
}

// A plain scalar with any trailing ` # comment` removed; quoted scalars are kept whole.
function cleanScalar(value) {
  const v = value.trim();
  if (v.startsWith('"') || v.startsWith("'")) return v;
  const comment = /(^|\s)#/.exec(v);
  return (comment ? v.slice(0, comment.index) : v).trim();
}

// Items of a YAML flow sequence such as `[a, "b, c", 'd']`; text after `]` is ignored.
function parseFlowSequence(s) {
  const items = [];
  let i = 1;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    if (i >= s.length || s[i] === "]") break;
    if (s[i] === '"' || s[i] === "'") {
      const end = s.indexOf(s[i], i + 1);
      const stop = end === -1 ? s.length : end;
      items.push(s.slice(i + 1, stop));
      i = stop + 1;
      while (i < s.length && s[i] !== "," && s[i] !== "]") i++;
    } else {
      let j = i;
      while (j < s.length && s[j] !== "," && s[j] !== "]") j++;
      items.push(s.slice(i, j).trim());
      i = j;
    }
  }
  return items.filter((item) => item !== "");
}

// A list-valued key in flow (`[a, b]`), block (`- a`) or scalar (`a, b`) form.
function yamlList(lines, keys, { splitOnSpaces = false } = {}) {
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(lines[i]);
    if (!m || !keys.includes(m[1].toLowerCase())) continue;
    const value = m[2].trim();
    if (value.startsWith("[")) return parseFlowSequence(value);
    const scalar = cleanScalar(value);
    if (scalar !== "") {
      if (scalar.startsWith('"') || scalar.startsWith("'")) return [unquote(scalar)].filter(Boolean);
      return scalar
        .split(splitOnSpaces ? /[,\s]+/ : /,/)
        .map((item) => item.trim())
        .filter(Boolean);
    }
    const items = [];
    for (let j = i + 1; j < lines.length; j++) {
      const item = /^[ \t]*-[ \t]+(.*)$/.exec(lines[j]);
      if (item) items.push(unquote(cleanScalar(item[1])));
      else if (lines[j].trim() !== "") break;
    }
    return items.filter(Boolean);
  }
  return [];
}

function yamlScalar(lines, key) {
  for (const line of lines) {
    const m = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (m && m[1].toLowerCase() === key) {
      const value = unquote(cleanScalar(m[2]));
      return value === "" ? null : value;
    }
  }
  return null;
}

/**
 * Read the frontmatter fields the graph needs: `tags`, `aliases`, `type` and `title`.
 * Returns them with the page body (the text after the frontmatter).
 */
export function parseFrontmatter(markdown) {
  const text = normalizeText(markdown);
  const m = /^---[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { tags: [], aliases: [], type: null, title: null, body: text };
  const lines = (m[1] || "").split("\n");
  return {
    tags: yamlList(lines, ["tags", "tag"], { splitOnSpaces: true }),
    aliases: yamlList(lines, ["aliases", "alias"]),
    type: yamlScalar(lines, "type"),
    title: yamlScalar(lines, "title"),
    body: text.slice(m[0].length),
  };
}

// Inline `#tags`: preceded by whitespace or line start, with at least one non-digit.
function extractInlineTags(body) {
  const tags = [];
  for (const match of stripCode(body).matchAll(/(^|\s)#([\p{L}\p{N}_\/-]+)/gu)) {
    if (/\D/.test(match[2])) tags.push(match[2]);
  }
  return tags;
}

function normalizeTag(tag) {
  return String(tag).trim().replace(/^#+/, "").replace(/\/+$/, "").toLowerCase();
}

/** Parse one page: `{ path, name, tags, aliases, type, title, links }`. */
export function parsePage(relPath, markdown) {
  const text = normalizeText(markdown);
  const fm = parseFrontmatter(text);
  const tags = [...new Set([...fm.tags, ...extractInlineTags(fm.body)].map(normalizeTag).filter(Boolean))];
  return {
    path: relPath,
    name: pageName(relPath),
    tags,
    aliases: fm.aliases,
    type: fm.type,
    title: fm.title,
    links: extractWikilinks(text),
  };
}

/** Vault-relative paths (forward slashes) of every Markdown page, sorted. */
export function listPages(root) {
  const pages = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        pages.push(path.relative(root, abs).split(path.sep).join("/"));
      }
    }
  };
  walk(root);
  return pages.sort(compare);
}

/** Read and parse every page in the vault. */
export function scanVault(root) {
  return listPages(root).map((rel) => parsePage(rel, fs.readFileSync(path.join(root, ...rel.split("/")), "utf8")));
}

/** Pages the graph-visuals schema exempts from orphan status. */
export function isOrphanExempt(page) {
  return (
    String(page.type || "").toLowerCase() === "hub" || page.name.startsWith("Hub - ") || ADMIN_FILES.has(page.name)
  );
}

function pickNearest(candidates, source, pages) {
  if (candidates.length === 1) return candidates[0];
  const dir = path.posix.dirname(source.path);
  const sameFolder = candidates.find((i) => path.posix.dirname(pages[i].path) === dir);
  if (sameFolder !== undefined) return sameFolder;
  return [...candidates].sort(
    (a, b) => pages[a].path.length - pages[b].path.length || compare(pages[a].path, pages[b].path),
  )[0];
}

function resolveLink(target, source, index) {
  const t = target.trim().replace(/\\/g, "/").replace(/\.md$/i, "").toLowerCase();
  if (t.includes("/")) {
    if (t.startsWith("./") || t.startsWith("../")) {
      const dir = path.posix.dirname(source.path).toLowerCase();
      const relative = path.posix.normalize(path.posix.join(dir, t));
      if (index.byPath.has(relative)) return index.byPath.get(relative);
    }
    const abs = t.replace(/^\/+/, "");
    if (index.byPath.has(abs)) return index.byPath.get(abs);
    const suffix = [];
    for (const [key, i] of index.byPath) if (key.endsWith("/" + abs)) suffix.push(i);
    return suffix.length ? pickNearest(suffix, source, index.pages) : -1;
  }
  const named = index.byName.get(t) || index.byAlias.get(t);
  if (named) return pickNearest(named, source, index.pages);
  // Titles are a fallback; when several pages share one, the first path wins.
  const titled = index.byTitle.get(t);
  return titled ? [...titled].sort((a, b) => compare(index.pages[a].path, index.pages[b].path))[0] : -1;
}

/**
 * Build the link graph: one node per page (ids are page indexes) and one edge per
 * distinct `[from, to]` link between two different pages. Unresolved links and
 * self-links are dropped.
 */
export function buildGraph(pages) {
  const index = { pages, byPath: new Map(), byName: new Map(), byAlias: new Map(), byTitle: new Map() };
  const add = (map, key, i) => {
    if (!map.has(key)) map.set(key, []);
    if (!map.get(key).includes(i)) map.get(key).push(i);
  };
  pages.forEach((p, i) => {
    index.byPath.set(p.path.replace(/\.md$/i, "").toLowerCase(), i);
    add(index.byName, p.name.toLowerCase(), i);
    for (const alias of p.aliases || []) add(index.byAlias, String(alias).toLowerCase(), i);
    if (p.title) add(index.byTitle, String(p.title).trim().toLowerCase(), i);
  });

  const outgoing = pages.map(() => new Set());
  pages.forEach((p, i) => {
    for (const target of p.links || []) {
      const j = resolveLink(target, p, index);
      if (j !== -1 && j !== i) outgoing[i].add(j);
    }
  });

  const edges = [];
  const inbound = pages.map(() => 0);
  outgoing.forEach((targets, i) => {
    for (const j of [...targets].sort((a, b) => a - b)) {
      edges.push([i, j]);
      inbound[j]++;
    }
  });

  const nodes = pages.map((p, i) => ({
    id: i,
    path: p.path,
    name: p.name,
    tags: p.tags || [],
    type: p.type || null,
    inbound: inbound[i],
    outbound: outgoing[i].size,
    degree: inbound[i] + outgoing[i].size,
    orphan: inbound[i] === 0 && !isOrphanExempt(p),
  }));
  return { nodes, edges };
}
