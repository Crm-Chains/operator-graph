// --serve: a local HTTP server for the rendered graph that rebuilds when the vault changes.
//
// It serves only the graph page (at / and /graph.html) and a version endpoint the page
// polls to reload itself after a rebuild; vault files are never served. Changes are
// detected from a signature of every page's and palette file's size and mtime, checked
// on each request and on a timer. A failed rebuild keeps the last good graph online.

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { buildModel } from "./build.mjs";
import { PALETTE_FILES } from "./palette.mjs";
import { renderHtml } from "./render.mjs";
import { listPages } from "./scan.mjs";

export const DEFAULT_PORT = 8765;
/** This machine only. A rendered vault can hold private data, so LAN sharing is opt-in. */
export const DEFAULT_HOST = "127.0.0.1";
const VERSION_PATH = "/__version";

/** A short hash that changes whenever a page or palette file is added, removed or edited. */
export function vaultSignature(root) {
  const hash = crypto.createHash("sha1");
  for (const rel of [...listPages(root), ...PALETTE_FILES]) {
    let stat;
    try {
      stat = fs.statSync(path.join(root, ...rel.split("/")));
    } catch {
      continue;
    }
    hash.update(`${rel}\0${stat.size}\0${stat.mtimeMs}\n`);
  }
  return hash.digest("hex").slice(0, 16);
}

/** Non-internal IPv4 addresses, for printing LAN URLs. */
export function lanAddresses() {
  const addresses = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const iface of list || []) {
      if ((iface.family === "IPv4" || iface.family === 4) && !iface.internal) addresses.push(iface.address);
    }
  }
  return addresses;
}

/**
 * Build the vault and start serving it. Resolves once listening with
 * `{ server, host, port, warnings, model, refresh(), close() }`. Rejects if the first
 * build fails or the port cannot be bound. `out`, when given, is rewritten on every
 * rebuild with the standalone page (no live reload).
 */
export async function startServer({
  root,
  name,
  port = DEFAULT_PORT,
  host = DEFAULT_HOST,
  out = null,
  pollMs = 1000,
  log = () => {},
}) {
  let current = null;
  let failedSignature = null;

  const build = (signature) => {
    const { model, warnings } = buildModel(root, { name });
    if (out) fs.writeFileSync(out, renderHtml(model), "utf8");
    current = {
      signature,
      model,
      html: renderHtml(model, { liveReload: { endpoint: VERSION_PATH, version: signature } }),
    };
    return warnings;
  };

  const refresh = () => {
    const signature = vaultSignature(root);
    if (signature === current.signature || signature === failedSignature) return false;
    try {
      build(signature);
      failedSignature = null;
    } catch (err) {
      failedSignature = signature;
      log(`[serve] rebuild failed: ${err.message}; still serving the previous graph`);
      return false;
    }
    const { pages, links, orphans } = current.model.stats;
    log(`[serve] vault changed, rebuilt: ${pages} pages, ${links} links, ${orphans} orphans`);
    return true;
  };

  const safeRefresh = () => {
    try {
      refresh();
    } catch (err) {
      log(`[serve] could not check the vault for changes: ${err.message}`);
    }
  };

  const warnings = build(vaultSignature(root));

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...headers, allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" });
      res.end("method not allowed\n");
      return;
    }
    let status = 200;
    let type = "text/plain; charset=utf-8";
    let body;
    if (urlPath === "/" || urlPath === "/graph.html" || urlPath === "/index.html") {
      safeRefresh();
      type = "text/html; charset=utf-8";
      body = current.html;
    } else if (urlPath === VERSION_PATH) {
      safeRefresh();
      body = current.signature;
    } else {
      status = 404;
      body = "not found\n";
    }
    res.writeHead(status, { ...headers, "content-type": type, "content-length": Buffer.byteLength(body) });
    res.end(req.method === "HEAD" ? undefined : body);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const timer = setInterval(safeRefresh, pollMs);
  timer.unref();

  return {
    server,
    host,
    port: server.address().port,
    warnings,
    get model() {
      return current.model;
    },
    refresh,
    close() {
      clearInterval(timer);
      return new Promise((resolve) => {
        server.close(() => resolve());
        if (typeof server.closeAllConnections === "function") server.closeAllConnections();
      });
    },
  };
}
