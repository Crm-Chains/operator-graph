// Build pipeline: palette + scan -> a render model -> HTML.

import path from "node:path";

import { DEFAULT_COLOR, assignGroup, loadPalette } from "./palette.mjs";
import { renderHtml } from "./render.mjs";
import { buildGraph, scanVault } from "./scan.mjs";

/**
 * Scan a vault and color it with its own palette. Returns `{ model, warnings }`, where
 * `model` is everything the page needs: nodes (with color and legend group), edges
 * as `[from, to]` node ids, the legend in palette order, and summary stats.
 */
export function buildModel(root, { name = path.basename(root), generatedAt = new Date() } = {}) {
  const palette = loadPalette(root);
  const graph = buildGraph(scanVault(root));

  const counts = palette.groups.map(() => 0);
  let ungrouped = 0;
  const nodes = graph.nodes.map((node) => {
    // The graph-visuals schema defines `tag:#orphan` as the tag wiki-lint gives pages with
    // no inbound links, so a computed orphan matches it even before the tag is written.
    const tags = node.orphan && !node.tags.includes("orphan") ? [...node.tags, "orphan"] : node.tags;
    const group = assignGroup({ name: node.name, path: node.path, tags }, palette.groups);
    if (group === -1) ungrouped++;
    else counts[group]++;
    return { ...node, group, color: group === -1 ? DEFAULT_COLOR : palette.groups[group].color };
  });

  const legend = palette.groups.map((g, i) => ({
    group: i,
    label: g.label,
    query: g.query,
    color: g.color,
    count: counts[i],
  }));
  if (ungrouped > 0 || palette.groups.length === 0) {
    legend.push({
      group: -1,
      label: palette.groups.length ? "Other" : "Page",
      query: null,
      color: DEFAULT_COLOR,
      count: ungrouped,
    });
  }

  return {
    model: {
      name,
      generatedAt: generatedAt.toISOString(),
      palette: { source: palette.source, groups: palette.groups.length },
      stats: { pages: nodes.length, links: graph.edges.length, orphans: nodes.filter((n) => n.orphan).length },
      legend,
      nodes,
      edges: graph.edges,
    },
    warnings: palette.warnings,
  };
}

/** Build a vault's model and render it: `{ html, model, warnings }`. */
export function renderVault(root, options = {}) {
  const { model, warnings } = buildModel(root, options);
  return { html: renderHtml(model), model, warnings };
}
