# operator-graph

> Visualize any onboarded [operator-os](https://github.com/nexuschains/operator-os) as an interactive knowledge graph.

`operator-graph` is a zero-infra companion to **operator-os**. Point it at an operator's
vault — a local folder or a git URL — and it reads *that vault's own palette* and emits a
self-contained, browser-openable graph of their whole OS: every concept, swarm, agent,
skill, source, and the links between them.

```bash
# render a local operator-os checkout
operator-graph ./path/to/their-operator-os

# render straight from a git URL (shallow-cloned to a temp dir)
operator-graph https://github.com/someone/their-operator-os.git

# serve it on this machine with auto-rebuild (add --host 0.0.0.0 to share on your LAN)
operator-graph ./their-operator-os --serve
```

It writes `graph.html` — open it in any browser. No build step, no account, no server
required. (The page loads the vis-network library from unpkg when it opens.)

It needs Node 18 or later and has no dependencies. From a clone, run
`node bin/operator-graph.mjs …`, or run `npm link` once to put the `operator-graph` command
on your PATH.

## Try it

The repo ships a small synthetic vault:

```bash
git clone https://github.com/nexuschains/operator-graph.git
cd operator-graph

node bin/operator-graph.mjs examples/demo-vault
# Rendered demo-vault: 15 pages, 32 links, 1 orphan
# then open graph.html in a browser

node bin/operator-graph.mjs examples/demo-vault --serve
# open http://127.0.0.1:8765/, edit a page in examples/demo-vault, and the graph reloads
```

## Usage

```text
operator-graph <path-or-git-url> [options]

  -o, --out <file>   Output file (default: ./graph.html)
      --serve        Also serve the graph over HTTP, rebuilding when the vault changes
  -p, --port <n>     Port for --serve (default: 8765)
      --host <addr>  Address for --serve to listen on (default: 127.0.0.1, this
                     machine only; use 0.0.0.0 to share the graph on your LAN)
  -h, --help         Show this help
  -v, --version      Print the version
```

Exit codes: 0 on success, 1 when the vault cannot be read or rendered, 2 for bad usage.

## Why it's a companion, not a fork

operator-graph does **not** hardcode any colors. It reads the target vault's own
`.obsidian/graph.json` `colorGroups` — the `file:"Prefix - "`, `path:"…"`, and
`tag:#orphan` queries standardized by operator-os's `graph-visuals.md` schema — and applies
them. So whatever taxonomy an operator onboarded (agency, algo-trading, research, anything)
renders in their own same-family palette.

**operator-os defines the palette. operator-graph visualizes it.**

## How it works

1. **Locate the vault** — use a local path as given, or shallow-clone a git URL
   (`git clone --depth 1`) into a temp folder that is deleted afterwards. The vault root is the
   folder holding `.obsidian/` or `wiki/schema/graph-visuals.md`: the path you give, or the
   shallowest such folder up to three levels inside it.
2. **Load the palette** — parse `colorGroups` from `.obsidian/graph.json` (or, if it has none,
   the canonical block in `wiki/schema/graph-visuals.md`) and interpret the queries into a
   node-color matcher. A page takes the color of the first matching group, as in Obsidian.
   Falls back to a neutral default if no palette is present.
3. **Scan** — walk every `.md` page (skipping dot-folders such as `.obsidian/` and `.git/`, and
   `node_modules/`), extract `[[wikilinks]]`, build nodes and edges, compute orphans and node
   degree.
4. **Render** — emit a self-contained [vis-network](https://visjs.github.io/vis-network/)
   HTML with search, a legend (click a group to filter), and a node detail panel.

### Palette queries

**The rule:** a page takes the color of the **first** matching group, which is how Obsidian
behaves. `tag:#orphan` (usually last) therefore colors only pages that no other group claims.

| Query | Matches |
|---|---|
| `file:"Prefix - "` | the file name (without `.md`) contains the text, in any case |
| `path:"dir/"` | the vault-relative path contains the text, in any case |
| `tag:#name` | pages tagged `name` (in frontmatter or inline), or a nested `name/…` tag |
| `a OR b` | either side; terms separated only by spaces must all match |

`tag:#orphan` follows the graph-visuals schema: it matches pages tagged `orphan` and pages
with no inbound links, except `type: hub` pages, `Hub - ` pages and the `index`, `log` and
`CLAUDE` admin files. Groups that use other search syntax (content search, parentheses,
negation) are skipped with a warning.

### Links

`[[Page]]`, `[[Page|alias]]`, `[[Page#Heading]]`, `[[Page#^block]]` and `![[Page]]` all link to
`Page`. A link resolves by folder path, or by name: the file name first, then frontmatter
`aliases`, then frontmatter `title`, since operator-os links pages by title (`[[Meta - Index]]`
for `_meta/index.md`). Names match in any case; when pages share a title, the first by path
wins. Links inside code, same-page links and self-links are ignored.

## Privacy

The tool is open source, but a rendered vault can contain private or client data. This repo
**never** commits rendered output or scanned vaults — `.gitignore` excludes them. Only the
engine and a small synthetic demo vault ship here. Render your real OS locally; share the
HTML deliberately, not by committing it.

`--serve` listens on `127.0.0.1`, so only this machine can open the graph. Sharing it on your
LAN is opt-in with `--host 0.0.0.0`: anyone on the network can then open it, and a rendered
vault can hold private data. The server serves only the rendered page, never the vault's files. The vis-network script is pinned with a Subresource Integrity
hash, so a tampered CDN copy cannot run inside a page that holds your vault data.

## Status

**v0.1.0 — first working release.** Everything on the v1 roadmap works: local paths and git
URLs, the palette loader, the scanner, the HTML renderer and `--serve`. Developed and tested on
Node 24; run the tests with `npm test`.

Known limits:

- Only `[[wikilinks]]` count as links; Markdown links such as `[text](page.md)` are not followed.
- Links to pages that do not exist are not drawn (Obsidian shows them as faint nodes).
- Obsidian's "Excluded files" setting is not read.

## Roadmap (v1)

- [x] Vault location (local path + git-URL clone)
- [x] Palette loader (read `.obsidian/graph.json` colorGroups + query interpreter)
- [x] Scanner (wikilinks → nodes/edges, orphans, degree)
- [x] Self-contained HTML renderer
- [x] `--serve` local/LAN server with auto-rebuild

Out of scope for v1: hosted service, auth/OAuth, multi-user accounts.

## License

[MIT](LICENSE)
