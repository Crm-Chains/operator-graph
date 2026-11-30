// Palette loader and Obsidian graph-query interpreter.
//
// A vault's palette is `colorGroups` in `.obsidian/graph.json`: an ordered list of
// `{ query, color: { a, rgb } }`, where `rgb` is a decimal integer (R<<16 | G<<8 | B).
// Supported query syntax, the subset operator-os's graph-visuals schema standardizes:
//
//   file:"Prefix - "   case-insensitive substring of the file name (without .md)
//   path:"dir/"        case-insensitive substring of the vault-relative path
//   tag:#name          the page has tag `name`, or a nested tag `name/...`
//   a OR b             either side matches; terms separated only by spaces must all match
//
// As in Obsidian, the first group whose query matches a page colors it. Queries using
// anything else (content search, parentheses, negation, ...) are skipped with a warning.

import fs from "node:fs";
import path from "node:path";

/** Color for pages no group claims, and for every page when the vault has no palette. */
export const DEFAULT_COLOR = "#9ca3af";

/** Files a palette can come from, relative to the vault root, in priority order. */
export const PALETTE_FILES = [".obsidian/graph.json", "wiki/schema/graph-visuals.md"];

const OPERATORS = new Set(["file", "path", "tag"]);

export class QueryError extends Error {}

function tokenize(query) {
  const s = String(query);
  const tokens = [];
  let i = 0;
  const readWord = () => {
    const start = i;
    while (i < s.length && !/\s/.test(s[i])) i++;
    return s.slice(start, i);
  };
  while (i < s.length) {
    if (/\s/.test(s[i])) {
      i++;
      continue;
    }
    const op = /^([A-Za-z]+):/.exec(s.slice(i));
    if (op) {
      const name = op[1].toLowerCase();
      i += op[0].length;
      let value;
      if (s[i] === '"') {
        const end = s.indexOf('"', i + 1);
        if (end === -1) throw new QueryError(`unterminated quote in ${JSON.stringify(s)}`);
        value = s.slice(i + 1, end);
        i = end + 1;
      } else {
        value = readWord();
      }
      if (!OPERATORS.has(name)) throw new QueryError(`unsupported operator "${name}:"`);
      tokens.push({ op: name, value });
      continue;
    }
    const word = readWord();
    if (word === "OR") tokens.push("OR");
    else throw new QueryError(`unsupported term ${JSON.stringify(word)}`);
  }
  return tokens;
}

/**
 * Parse a query into disjunctive normal form: an array of clauses (any may match),
 * each an array of terms (all must match). Throws QueryError on unsupported syntax.
 */
export function parseQuery(query) {
  const clauses = [[]];
  for (const token of tokenize(query)) {
    if (token === "OR") {
      clauses.push([]);
      continue;
    }
    let { op, value } = token;
    if (op === "tag") value = value.replace(/^#/, "").toLowerCase();
    if (value === "") throw new QueryError(`empty value for "${op}:" in ${JSON.stringify(query)}`);
    clauses[clauses.length - 1].push({ op, value });
  }
  if (clauses.some((clause) => clause.length === 0)) {
    throw new QueryError(`empty query or dangling OR in ${JSON.stringify(query)}`);
  }
  return clauses;
}

function matchTerm(term, page) {
  const value = term.value.toLowerCase();
  switch (term.op) {
    case "file":
      return page.name.toLowerCase().includes(value);
    case "path":
      return page.path.toLowerCase().includes(value);
    case "tag":
      return page.tags.some((tag) => {
        const t = tag.toLowerCase();
        return t === value || t.startsWith(value + "/");
      });
    default:
      return false;
  }
}

function matcher(clauses) {
  return (page) => clauses.some((clause) => clause.every((term) => matchTerm(term, page)));
}

/**
 * Compile a query into a predicate over `{ name, path, tags }`, where `name` is the file
 * name without `.md` and `path` is vault-relative with forward slashes.
 */
export function compileQuery(query) {
  return matcher(parseQuery(query));
}

/** A short legend label for a parsed query: `file:"Agent - "` becomes "Agent". */
export function labelForQuery(clauses) {
  return clauses
    .map((clause) =>
      clause
        .map((term) => {
          if (term.op === "tag") return "#" + term.value;
          if (term.op === "file") return term.value.replace(/[\s\-–—:_.]+$/u, "").trim() || term.value.trim();
          return term.value;
        })
        .join(" + "),
    )
    .join(" / ");
}

/** Convert Obsidian's `{ a, rgb }` color to CSS, or null if it is not a valid color. */
export function colorToCss(color) {
  if (!color || !Number.isInteger(color.rgb) || color.rgb < 0 || color.rgb > 0xffffff) return null;
  const alpha = typeof color.a === "number" && color.a >= 0 && color.a < 1 ? color.a : 1;
  if (alpha === 1) return "#" + color.rgb.toString(16).padStart(6, "0");
  const r = (color.rgb >> 16) & 255;
  const g = (color.rgb >> 8) & 255;
  const b = color.rgb & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Compile raw colorGroups into `{ query, color, label, test }` groups, keeping their order.
 * Groups with no query, an invalid color or an unsupported query are skipped with a warning.
 */
export function compileGroups(colorGroups, source = "colorGroups") {
  const groups = [];
  const warnings = [];
  colorGroups.forEach((group, i) => {
    const where = `${source}: group ${i + 1}`;
    if (!group || typeof group.query !== "string") {
      warnings.push(`${where} has no query; skipped`);
      return;
    }
    const color = colorToCss(group.color);
    if (!color) {
      warnings.push(`${where} (${group.query}) has an invalid color; skipped`);
      return;
    }
    let clauses;
    try {
      clauses = parseQuery(group.query);
    } catch (err) {
      warnings.push(`${where} (${group.query}) is not supported: ${err.message}; skipped`);
      return;
    }
    groups.push({ query: group.query, color, label: labelForQuery(clauses), test: matcher(clauses) });
  });
  return { groups, warnings };
}

function readGraphJson(root) {
  const file = path.join(root, ".obsidian", "graph.json");
  if (!fs.existsSync(file)) return null;
  let json;
  try {
    json = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`could not parse .obsidian/graph.json (${err.message})`);
  }
  return Array.isArray(json && json.colorGroups) ? json.colorGroups : null;
}

// The schema's "canonical colorGroups block": the first ```json fence holding a list of
// `{ query, color }` objects.
function readSchemaBlock(root) {
  const file = path.join(root, "wiki", "schema", "graph-visuals.md");
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, "utf8").replace(/\r\n?/g, "\n");
  for (const fence of text.matchAll(/^```json[ \t]*\n([\s\S]*?)\n```/gm)) {
    let value;
    try {
      value = JSON.parse(fence[1]);
    } catch {
      continue;
    }
    if (Array.isArray(value) && value.length && value.every((g) => g && typeof g.query === "string" && g.color)) {
      return value;
    }
  }
  return null;
}

/**
 * Load a vault's palette: `.obsidian/graph.json` colorGroups first, then the canonical
 * block in `wiki/schema/graph-visuals.md`, then the neutral default (no groups).
 * Returns `{ source, groups, warnings }`; `source` is null for the neutral default.
 */
export function loadPalette(root) {
  const warnings = [];
  const readers = [readGraphJson, readSchemaBlock];
  for (let i = 0; i < readers.length; i++) {
    let raw;
    try {
      raw = readers[i](root);
    } catch (err) {
      warnings.push(err.message);
      continue;
    }
    if (!raw || raw.length === 0) continue;
    const compiled = compileGroups(raw, PALETTE_FILES[i]);
    warnings.push(...compiled.warnings);
    if (compiled.groups.length) return { source: PALETTE_FILES[i], groups: compiled.groups, warnings };
  }
  return { source: null, groups: [], warnings };
}

/** Index of the first group whose query matches the page, or -1. */
export function assignGroup(page, groups) {
  return groups.findIndex((group) => group.test(page));
}
