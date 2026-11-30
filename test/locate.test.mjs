import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { findVaultRoot, isGitUrl, locateVault, repoNameFromUrl } from "../src/locate.mjs";

function tempDir(prefix = "operator-graph-locate-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root, rel, content = "") {
  const abs = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
}

// Run git for a throwaway fixture repo, isolated from the machine's git config.
function git(cwd, ...args) {
  const isolated = path.join(cwd, "..", path.basename(cwd) + ".gitconfig");
  fs.writeFileSync(isolated, "", "utf8");
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: isolated,
      GIT_AUTHOR_NAME: "operator-graph test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "operator-graph test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    },
  });
  fs.rmSync(isolated, { force: true });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
}

const hasGit = spawnSync("git", ["--version"]).status === 0;

test("isGitUrl recognizes URLs and scp-style remotes, not local paths", () => {
  for (const url of [
    "https://github.com/someone/their-operator-os.git",
    "http://example.com/vault",
    "ssh://git@example.com/someone/vault.git",
    "git://example.com/vault.git",
    "file:///tmp/vault",
    "git@github.com:someone/vault.git",
  ]) {
    assert.equal(isGitUrl(url), true, url);
  }
  for (const local of ["./vault", "vault", "../their-operator-os", "C:\\vaults\\mine", "C:/vaults/mine", "/home/me/vault", "-x@host:path"]) {
    assert.equal(isGitUrl(local), false, local);
  }
});

test("repoNameFromUrl names a vault after its repository", () => {
  assert.equal(repoNameFromUrl("https://github.com/someone/their-operator-os.git"), "their-operator-os");
  assert.equal(repoNameFromUrl("git@github.com:someone/vault.git"), "vault");
  assert.equal(repoNameFromUrl("https://example.com/a/b/"), "b");
  assert.equal(repoNameFromUrl("file:///C:/work/demo-vault"), "demo-vault");
});

test("findVaultRoot accepts a folder holding .obsidian/", () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, ".obsidian"));
    assert.deepEqual(findVaultRoot(dir), { root: dir, marker: ".obsidian" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findVaultRoot accepts a folder holding wiki/schema/graph-visuals.md", () => {
  const dir = tempDir();
  try {
    writeFile(dir, "wiki/schema/graph-visuals.md", "# Schema");
    assert.deepEqual(findVaultRoot(dir), { root: dir, marker: "wiki/schema/graph-visuals.md" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findVaultRoot finds the shallowest vault nested inside the folder", () => {
  const dir = tempDir();
  try {
    writeFile(dir, "README.md");
    fs.mkdirSync(path.join(dir, "examples", "deep", "nested-vault", ".obsidian"), { recursive: true });
    fs.mkdirSync(path.join(dir, "examples", "my-vault", ".obsidian"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".git", "hidden-vault", ".obsidian"), { recursive: true });
    assert.deepEqual(findVaultRoot(dir), { root: path.join(dir, "examples", "my-vault"), marker: ".obsidian" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findVaultRoot falls back to the folder itself when it finds no vault", () => {
  const dir = tempDir();
  try {
    writeFile(dir, "notes/a.md", "# A");
    fs.mkdirSync(path.join(dir, "a", "b", "c", "too-deep", ".obsidian"), { recursive: true });
    assert.deepEqual(findVaultRoot(dir), { root: dir, marker: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findVaultRoot never climbs into parent folders", () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, ".obsidian"));
    fs.mkdirSync(path.join(dir, "sub"));
    assert.deepEqual(findVaultRoot(path.join(dir, "sub")), { root: path.join(dir, "sub"), marker: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("locateVault resolves a local path and rejects missing ones", () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, "my-vault", ".obsidian"), { recursive: true });
    writeFile(dir, "file.md", "# not a folder");
    const vault = locateVault(path.join(dir, "my-vault"));
    assert.equal(vault.root, path.join(dir, "my-vault"));
    assert.equal(vault.marker, ".obsidian");
    assert.equal(vault.name, "my-vault");
    vault.cleanup();
    assert.ok(fs.existsSync(vault.root), "cleanup must never delete a local vault");
    assert.throws(() => locateVault(path.join(dir, "missing")), /not found/);
    assert.throws(() => locateVault(path.join(dir, "file.md")), /not a directory/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("locateVault shallow-clones a git URL into a temp folder and cleans it up", { skip: !hasGit && "git not found" }, () => {
  const repo = tempDir("operator-graph-repo-");
  const tmpBase = tempDir("operator-graph-clones-");
  try {
    writeFile(repo, ".obsidian/graph.json", "{}");
    writeFile(repo, "Note.md", "# Note\n");
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "fixture");

    const vault = locateVault(pathToFileURL(repo).href, { tmpDir: tmpBase });
    assert.ok(vault.root.startsWith(tmpBase), "the clone lives under the temp folder");
    assert.equal(vault.marker, ".obsidian");
    assert.equal(vault.name, path.basename(repo));
    assert.ok(fs.existsSync(path.join(vault.root, "Note.md")));
    vault.cleanup();
    assert.deepEqual(fs.readdirSync(tmpBase), [], "cleanup removes the clone");
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test("locateVault reports a failed clone and leaves nothing behind", { skip: !hasGit && "git not found" }, () => {
  const tmpBase = tempDir("operator-graph-clones-");
  try {
    const missing = pathToFileURL(path.join(tmpBase, "no-such-repo")).href;
    assert.throws(() => locateVault(missing, { tmpDir: tmpBase }), /git clone failed/);
    assert.deepEqual(fs.readdirSync(tmpBase), []);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});
