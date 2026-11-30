// Command line: operator-graph <path-or-git-url> [-o <file>] [--serve [--port <n>] [--host <addr>]]

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { renderVault } from "./build.mjs";
import { locateVault } from "./locate.mjs";
import { DEFAULT_PORT, lanAddresses, startServer } from "./serve.mjs";
import { VERSION } from "./version.mjs";

export const DEFAULT_OUT = "graph.html";
export const DEFAULT_HOST = "0.0.0.0";

export const USAGE = `operator-graph ${VERSION}: render an operator-os vault as an interactive knowledge graph

Usage:
  operator-graph <path-or-git-url> [options]

Writes one self-contained HTML file. A git URL is shallow-cloned into a temp folder
and removed afterwards. Colors come from the vault's .obsidian/graph.json colorGroups.

Options:
  -o, --out <file>   Output file (default: ./${DEFAULT_OUT})
      --serve        Also serve the graph over HTTP, rebuilding when the vault changes
  -p, --port <n>     Port for --serve (default: ${DEFAULT_PORT})
      --host <addr>  Address for --serve to listen on (default: ${DEFAULT_HOST}, which is
                     this machine and your LAN; use 127.0.0.1 to keep it local)
  -h, --help         Show this help
  -v, --version      Print the version

Examples:
  operator-graph ./their-operator-os
  operator-graph https://github.com/someone/their-operator-os.git -o their-os.html
  operator-graph ./their-operator-os --serve`;

export class UsageError extends Error {}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function parsePort(value) {
  if (!/^\d+$/.test(value) || Number(value) > 65535) throw new UsageError(`invalid port: ${value}`);
  return Number(value);
}

/** Parse argv (without node and the script). Throws UsageError on bad usage. */
export function parseArgs(argv) {
  const opts = {
    input: null,
    out: DEFAULT_OUT,
    serve: false,
    port: DEFAULT_PORT,
    host: DEFAULT_HOST,
    help: false,
    version: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      positional.push(arg);
      continue;
    }
    const eq = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const value = () => {
      const v = eq !== -1 ? arg.slice(eq + 1) : argv[++i];
      if (v === undefined || v === "") throw new UsageError(`${flag} needs a value`);
      return v;
    };
    const noValue = () => {
      if (eq !== -1) throw new UsageError(`${flag} does not take a value`);
      return true;
    };
    switch (flag) {
      case "-o":
      case "--out":
        opts.out = value();
        break;
      case "-p":
      case "--port":
        opts.port = parsePort(value());
        break;
      case "--host":
        opts.host = value();
        break;
      case "--serve":
        opts.serve = noValue();
        break;
      case "-h":
      case "--help":
        opts.help = noValue();
        break;
      case "-v":
      case "--version":
        opts.version = noValue();
        break;
      default:
        throw new UsageError(`unknown option: ${arg}`);
    }
  }
  if (positional.length > 1) throw new UsageError(`expected one vault, got ${positional.length}: ${positional.join(" ")}`);
  opts.input = positional.length ? positional[0] : null;
  return opts;
}

function displayPath(file) {
  const rel = path.relative(process.cwd(), file);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : file;
}

function summary(model) {
  const { pages, links, orphans } = model.stats;
  const palette = model.palette.source
    ? `${model.palette.source} (${plural(model.palette.groups, "group")})`
    : "none found, neutral default";
  return `Rendered ${model.name}: ${plural(pages, "page")}, ${plural(links, "link")}, ${plural(orphans, "orphan")}\n  palette: ${palette}`;
}

async function serve(opts, vault, out, { say, warn }) {
  let handle;
  try {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    handle = await startServer({ root: vault.root, name: vault.name, port: opts.port, host: opts.host, out, log: say });
  } catch (err) {
    vault.cleanup();
    if (err.code === "EADDRINUSE") warn(`operator-graph: port ${opts.port} is already in use; try --port <n>`);
    else warn(`operator-graph: ${err.message}`);
    return 1;
  }
  for (const w of handle.warnings) warn(`warning: ${w}`);
  say(summary(handle.model));
  say(`  output:  ${displayPath(out)}`);
  const anyHost = opts.host === "0.0.0.0" || opts.host === "::";
  const host = anyHost ? "localhost" : opts.host.includes(":") ? `[${opts.host}]` : opts.host;
  say(`  serving: http://${host}:${handle.port}/`);
  if (anyHost) {
    for (const ip of lanAddresses()) say(`  LAN:     http://${ip}:${handle.port}/`);
    say("Devices on your network can open the LAN address. Use --host 127.0.0.1 to keep it local.");
  }
  say("Rebuilding when the vault changes. Press Ctrl+C to stop.");

  const stop = () => {
    setTimeout(() => process.exit(0), 1000).unref();
    handle.close().finally(() => {
      vault.cleanup();
      process.exit(0);
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return null;
}

/**
 * Run the CLI. Resolves to an exit code, or to null while --serve keeps running.
 */
export async function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const say = (text) => stdout.write(text + "\n");
  const warn = (text) => stderr.write(text + "\n");

  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    warn(`operator-graph: ${err.message}\nRun "operator-graph --help" for usage.`);
    return 2;
  }
  if (opts.help) {
    say(USAGE);
    return 0;
  }
  if (opts.version) {
    say(VERSION);
    return 0;
  }
  if (!opts.input) {
    warn('operator-graph: missing <path-or-git-url>\nRun "operator-graph --help" for usage.');
    return 2;
  }

  let vault;
  try {
    vault = locateVault(opts.input);
  } catch (err) {
    warn(`operator-graph: ${err.message}`);
    return 1;
  }
  if (!vault.marker) {
    warn(`note: no .obsidian/ or wiki/schema/graph-visuals.md found; rendering ${opts.input} as given`);
  }
  const out = path.resolve(opts.out);
  if (opts.serve) return serve(opts, vault, out, { say, warn });

  try {
    const { html, model, warnings } = renderVault(vault.root, { name: vault.name });
    for (const w of warnings) warn(`warning: ${w}`);
    if (!model.stats.pages) warn("warning: no Markdown pages found");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html, "utf8");
    say(summary(model));
    say(`  output:  ${displayPath(out)}`);
    say(`  open:    ${pathToFileURL(out).href}`);
    return 0;
  } catch (err) {
    warn(`operator-graph: ${err.message}`);
    return 1;
  } finally {
    vault.cleanup();
  }
}
