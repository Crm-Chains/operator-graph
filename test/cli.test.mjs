import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { UsageError, parseArgs } from "../src/cli.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const BIN = path.join(REPO, "bin", "operator-graph.mjs");
const DEMO = path.join(REPO, "examples", "demo-vault");
const VERSION = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")).version;

// The demo vault's palette (operator-os's canonical colorGroups) applied by hand.
const EXPECTED_COLORS = {
  "Project - Demo Launch": "#facc15",
  "Swarm - Research": "#ec4899",
  "Swarm - Publishing": "#ec4899",
  "Agent - Scout": "#a78bfa",
  "Agent - Analyst": "#a78bfa",
  "Agent - Editor": "#a78bfa",
  "Skill - Summarize": "#38bdf8",
  "MCP - Calendar": "#be185d",
  "Task - Draft Brief": "#ef4444",
  "Idea - Weekly Digest": "#fda4af",
  "Source - Interview Notes": "#bef264",
  "field-notes": "#bef264",
  "Concept - Feedback Loops": "#475569",
  "Stray note": "#f59e0b",
  "Hub - Home": "#9ca3af",
};

const hasGit = spawnSync("git", ["--version"]).status === 0;

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "operator-graph-cli-"));
}

function run(args, options = {}) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd: REPO, encoding: "utf8", ...options });
}

function readGraphData(html) {
  const m = /<script id="graph-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, "graph data block present");
  return JSON.parse(m[1]);
}

// Every Markdown page under dir (dot-folders skipped), as forward-slash relative paths.
function markdownPages(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".")) return [];
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) return markdownPages(abs, base);
    return entry.name.endsWith(".md") ? [path.relative(base, abs).split(path.sep).join("/")] : [];
  });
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

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, { agent: false }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      })
      .on("error", reject);
  });
}

test("parseArgs reads the vault, the flags and their values", () => {
  assert.deepEqual(parseArgs(["./vault"]), {
    input: "./vault",
    out: "graph.html",
    serve: false,
    port: 8765,
    host: "127.0.0.1",
    help: false,
    version: false,
  });
  assert.deepEqual(parseArgs(["./vault", "-o", "out/g.html", "--serve", "--port", "9000", "--host", "0.0.0.0"]), {
    input: "./vault",
    out: "out/g.html",
    serve: true,
    port: 9000,
    host: "0.0.0.0",
    help: false,
    version: false,
  });
  assert.equal(parseArgs(["--out=x.html", "v"]).out, "x.html");
  assert.equal(parseArgs(["v", "-p", "0"]).port, 0);
  assert.equal(parseArgs(["--port=1234", "v"]).port, 1234);
  assert.equal(parseArgs(["-h"]).help, true);
  assert.equal(parseArgs(["-v"]).version, true);
});

test("parseArgs rejects bad usage", () => {
  for (const argv of [
    ["v", "--bogus"],
    ["v", "-o"],
    ["v", "--out="],
    ["v", "--port", "http"],
    ["v", "--port", "70000"],
    ["v", "--serve=yes"],
    ["a", "b"],
  ]) {
    assert.throws(() => parseArgs(argv), UsageError, argv.join(" "));
  }
});

test("--help documents every flag and exits 0", () => {
  const r = run(["--help"]);
  assert.equal(r.status, 0);
  for (const text of ["Usage:", "<path-or-git-url>", "-o, --out <file>", "--serve", "-p, --port <n>", "--host <addr>", "-h, --help", "-v, --version"]) {
    assert.ok(r.stdout.includes(text), text);
  }
});

test("--version prints the package version", () => {
  const r = run(["--version"]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), VERSION);
});

test("usage errors exit 2 and point to --help", () => {
  for (const args of [[], ["--bogus"]]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /--help/);
  }
});

test("a missing vault exits 1", () => {
  const r = run([path.join(REPO, "no-such-vault")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /vault not found/);
});

test("renders the demo vault end to end: one node per page, in the palette's colors", () => {
  const dir = tempDir();
  try {
    const out = path.join(dir, "demo.html");
    const r = run([DEMO, "-o", out]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    assert.match(r.stdout, /15 pages, 32 links, 1 orphan/);

    const html = fs.readFileSync(out, "utf8");
    assert.ok(html.includes('<script src="https://unpkg.com/vis-network@9.1.9/standalone/umd/vis-network.min.js"'));
    const data = readGraphData(html);

    const pages = markdownPages(DEMO);
    assert.equal(pages.length, 15);
    assert.deepEqual(data.nodes.map((n) => n.path).sort(), pages.sort(), "one node per page");
    assert.deepEqual(Object.fromEntries(data.nodes.map((n) => [n.name, n.color])), EXPECTED_COLORS);
    assert.deepEqual(data.nodes.filter((n) => n.orphan).map((n) => n.name), ["Stray note"]);
    assert.equal(data.edges.length, 32);
    assert.deepEqual(
      data.legend.map((g) => [g.label, g.count]),
      [
        ["Project", 1],
        ["Swarm", 2],
        ["Agent", 3],
        ["Skill", 1],
        ["MCP", 1],
        ["Task", 1],
        ["Idea", 1],
        ["Source / raw/", 2],
        ["Concept / Synthesis / Meta", 1],
        ["#orphan", 1],
        ["Other", 1],
      ],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("writes ./graph.html in the working directory by default", () => {
  const dir = tempDir();
  try {
    const r = run([DEMO], { cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readGraphData(fs.readFileSync(path.join(dir, "graph.html"), "utf8")).nodes.length, 15);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a folder without a palette renders in the neutral default", () => {
  const dir = tempDir();
  try {
    fs.mkdirSync(path.join(dir, "notes"));
    fs.writeFileSync(path.join(dir, "notes", "a.md"), "[[b]]", "utf8");
    fs.writeFileSync(path.join(dir, "notes", "b.md"), "", "utf8");
    const out = path.join(dir, "g.html");
    const r = run([path.join(dir, "notes"), "-o", out]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /neutral default/);
    const data = readGraphData(fs.readFileSync(out, "utf8"));
    assert.deepEqual(
      data.nodes.map((n) => n.color),
      ["#9ca3af", "#9ca3af"],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("renders a git URL from a shallow clone and removes the clone", { skip: !hasGit && "git not found" }, () => {
  const repo = tempDir();
  const tmpBase = tempDir();
  const outDir = tempDir();
  try {
    fs.cpSync(DEMO, repo, { recursive: true });
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "demo");
    const out = path.join(outDir, "graph.html");
    const r = run([pathToFileURL(repo).href, "-o", out], {
      env: { ...process.env, TMPDIR: tmpBase, TEMP: tmpBase, TMP: tmpBase },
    });
    assert.equal(r.status, 0, r.stderr);
    const data = readGraphData(fs.readFileSync(out, "utf8"));
    assert.equal(data.nodes.length, 15);
    assert.equal(data.name, path.basename(repo));
    assert.deepEqual(fs.readdirSync(tmpBase), [], "the temp clone is removed");
  } finally {
    for (const dir of [repo, tmpBase, outDir]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("--serve stays on 127.0.0.1 by default, prints its URL and serves the graph", async () => {
  const dir = tempDir();
  const child = spawn(process.execPath, [BIN, DEMO, "--serve", "--port", "0", "-o", path.join(dir, "graph.html")], {
    cwd: dir,
  });
  try {
    let printed = "";
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no URL printed: ${printed}`)), 10_000);
      child.stdout.on("data", (chunk) => {
        printed += chunk;
        const m = /serving: (http:\/\/127\.0\.0\.1:\d+\/)\n[\s\S]*Ctrl\+C/.exec(printed);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`exited with ${code}: ${printed}`));
      });
    });
    assert.doesNotMatch(printed, /LAN/, "no LAN addresses unless --host opts in");
    const res = await httpGet(url);
    assert.equal(res.status, 200);
    assert.equal(readGraphData(res.body).nodes.length, 15);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
