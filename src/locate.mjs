// Vault location: a local folder, or a git URL shallow-cloned into a temp folder.
//
// The vault root is the folder holding `.obsidian/` or `wiki/schema/graph-visuals.md`.
// It is the folder given, or the shallowest such folder inside it (up to three levels
// down). The search never climbs into parent folders, so pointing at a folder never
// pulls in more than that folder. With no marker anywhere, the folder itself is used.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const SCHEMA_MARKER = "wiki/schema/graph-visuals.md";

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** True for git URLs (`https://`, `ssh://`, `git://`, `file://`, `user@host:path`). */
export function isGitUrl(input) {
  const s = String(input).trim();
  return /^(https?|ssh|git|file):\/\//i.test(s) || /^[A-Za-z0-9_][\w.-]*@[\w.-]+:/.test(s);
}

/** The repository name in a git URL: `.../their-operator-os.git` -> `their-operator-os`. */
export function repoNameFromUrl(url) {
  const trimmed = String(url).trim().replace(/[/\\]+$/, "").replace(/\.git$/i, "");
  return trimmed.split(/[/\\:]/).pop() || "vault";
}

// Hide credentials embedded in a URL (`https://user:token@host/...`) before printing it.
function redact(url) {
  return String(url).replace(/\/\/[^/@]+@/, "//***@");
}

function markerAt(dir) {
  try {
    if (fs.statSync(path.join(dir, ".obsidian")).isDirectory()) return ".obsidian";
  } catch {}
  try {
    if (fs.statSync(path.join(dir, ...SCHEMA_MARKER.split("/"))).isFile()) return SCHEMA_MARKER;
  } catch {}
  return null;
}

/**
 * Find the vault root at or below `dir` (breadth-first, skipping dot-folders and
 * node_modules). Returns `{ root, marker }`; `marker` is null when none was found.
 */
export function findVaultRoot(dir, { maxDepth = 3 } = {}) {
  const start = path.resolve(dir);
  let level = [start];
  for (let depth = 0; level.length; depth++) {
    for (const candidate of level) {
      const marker = markerAt(candidate);
      if (marker) return { root: candidate, marker };
    }
    if (depth === maxDepth) break;
    const next = [];
    for (const candidate of level) {
      let entries = [];
      try {
        entries = fs.readdirSync(candidate, { withFileTypes: true });
      } catch {}
      entries
        .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
        .map((e) => e.name)
        .sort(compare)
        .forEach((name) => next.push(path.join(candidate, name)));
    }
    level = next;
  }
  return { root: start, marker: null };
}

function cloneVault(url, tmpDir) {
  const parent = fs.mkdtempSync(path.join(tmpDir, "operator-graph-"));
  const cleanup = () => fs.rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
  const dest = path.join(parent, "vault");
  const result = spawnSync("git", ["clone", "--depth", "1", "--quiet", "--", url, dest], {
    stdio: ["inherit", "ignore", "pipe"],
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) {
    cleanup();
    if (result.error && result.error.code === "ENOENT") {
      throw new Error("git is required to render a git URL, but it was not found on PATH");
    }
    const lines = String(result.stderr || "").split(/\r?\n/).filter((line) => line.trim());
    const detail = lines.pop() || (result.error && result.error.message) || `exit code ${result.status}`;
    throw new Error(`git clone failed for ${redact(url)}: ${redact(detail.trim())}`);
  }
  const { root, marker } = findVaultRoot(dest);
  return { root, marker, name: root === dest ? repoNameFromUrl(url) : path.basename(root), cleanup };
}

/**
 * Resolve a local path or git URL to `{ root, marker, name, cleanup }`. For a git URL,
 * the vault is shallow-cloned under `tmpDir` and `cleanup()` deletes the clone; for a
 * local path, `cleanup()` does nothing.
 */
export function locateVault(input, { tmpDir = os.tmpdir() } = {}) {
  if (isGitUrl(input)) return cloneVault(input, tmpDir);
  const abs = path.resolve(input);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    throw new Error(`vault not found: ${input}`);
  }
  if (!stat.isDirectory()) throw new Error(`not a directory: ${input}`);
  const { root, marker } = findVaultRoot(abs);
  return { root, marker, name: path.basename(root), cleanup() {} };
}
