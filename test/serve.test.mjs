import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_HOST, startServer, vaultSignature } from "../src/serve.mjs";

const DEMO = fileURLToPath(new URL("../examples/demo-vault", import.meta.url));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "operator-graph-serve-"));
}

function copyDemo() {
  const dir = tempDir();
  fs.cpSync(DEMO, dir, { recursive: true });
  return dir;
}

function request(port, urlPath, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: urlPath, method, agent: false }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

function readGraphData(html) {
  const m = /<script id="graph-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, "graph data block present");
  return JSON.parse(m[1]);
}

async function waitFor(check, timeoutMs = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test("startServer serves the graph, writes the output file and rebuilds when the vault changes", async () => {
  const root = copyDemo();
  const outDir = tempDir();
  const out = path.join(outDir, "graph.html");
  const logs = [];
  const server = await startServer({ root, name: "demo", port: 0, host: "127.0.0.1", out, pollMs: 60_000, log: (m) => logs.push(m) });
  try {
    let res = await request(server.port, "/");
    assert.equal(res.status, 200);
    assert.match(res.headers["content-type"], /^text\/html/);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(readGraphData(res.body).nodes.length, 15);
    assert.ok(res.body.includes("/__version"), "the served page live-reloads");

    const onDisk = fs.readFileSync(out, "utf8");
    assert.equal(readGraphData(onDisk).nodes.length, 15);
    assert.ok(!onDisk.includes("/__version"), "the file on disk stays standalone");

    const before = (await request(server.port, "/__version")).body;
    fs.writeFileSync(path.join(root, "New page.md"), "Links to [[Hub - Home]].\n", "utf8");
    const after = (await request(server.port, "/__version")).body;
    assert.notEqual(after, before);

    res = await request(server.port, "/graph.html");
    assert.equal(readGraphData(res.body).nodes.length, 16);
    assert.equal(readGraphData(fs.readFileSync(out, "utf8")).nodes.length, 16);
    assert.ok(logs.some((m) => /rebuilt/.test(m)), "logs the rebuild");
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test("startServer notices changes in the background, without a request", async () => {
  const root = copyDemo();
  const logs = [];
  const server = await startServer({ root, name: "demo", port: 0, host: "127.0.0.1", pollMs: 50, log: (m) => logs.push(m) });
  try {
    assert.equal(server.model.stats.pages, 15);
    fs.rmSync(path.join(root, "Stray note.md"));
    await waitFor(() => server.model.stats.pages === 14);
    assert.equal(server.model.stats.orphans, 0);
    assert.ok(logs.some((m) => /rebuilt/.test(m)));
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("startServer listens on 127.0.0.1 unless given another host", async () => {
  assert.equal(DEFAULT_HOST, "127.0.0.1");
  const root = copyDemo();
  const server = await startServer({ root, name: "demo", port: 0, pollMs: 60_000 });
  try {
    assert.equal(server.host, "127.0.0.1");
    assert.equal(server.server.address().address, "127.0.0.1");
    assert.equal((await request(server.port, "/")).status, 200);
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("startServer serves only the graph", async () => {
  const root = copyDemo();
  const server = await startServer({ root, name: "demo", port: 0, host: "127.0.0.1", pollMs: 60_000 });
  try {
    assert.equal((await request(server.port, "/graph.html")).status, 200);
    assert.equal((await request(server.port, "/Hub%20-%20Home.md")).status, 404);
    assert.equal((await request(server.port, "/.obsidian/graph.json")).status, 404);
    assert.equal((await request(server.port, "/../package.json")).status, 404);
    assert.equal((await request(server.port, "/", "POST")).status, 405);
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("vaultSignature changes with pages and the palette, not with other files", () => {
  const root = copyDemo();
  try {
    const first = vaultSignature(root);
    assert.equal(vaultSignature(root), first, "stable when nothing changes");

    const graphJson = path.join(root, ".obsidian", "graph.json");
    fs.writeFileSync(graphJson, JSON.stringify({ colorGroups: [] }), "utf8");
    const second = vaultSignature(root);
    assert.notEqual(second, first, "palette edits count");

    fs.writeFileSync(path.join(root, "Another.md"), "# Another\n", "utf8");
    const third = vaultSignature(root);
    assert.notEqual(third, second, "new pages count");

    fs.writeFileSync(path.join(root, "image.png"), "not a page", "utf8");
    assert.equal(vaultSignature(root), third, "other files do not");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
