/* operator-graph page script: draws the embedded graph with vis-network. */
(function () {
  "use strict";

  var DATA = JSON.parse(document.getElementById("graph-data").textContent);
  var INK = "#e6e8eb";
  var DIM = "#3a3f48";

  var container = document.getElementById("graph");
  var search = document.getElementById("search");
  var matchCount = document.getElementById("match-count");
  var legendEl = document.getElementById("legend");
  var detail = document.getElementById("detail");

  var nodes = null;
  var network = null;
  var activeGroup = null;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function swatch(color) {
    var sw = el("span", "sw");
    sw.style.background = color;
    return sw;
  }

  function notice(text) {
    container.textContent = "";
    container.appendChild(el("div", "notice", text));
  }

  var legendByGroup = {};
  DATA.legend.forEach(function (g) {
    legendByGroup[g.group] = g;
  });

  var outLinks = DATA.nodes.map(function () { return []; });
  var inLinks = DATA.nodes.map(function () { return []; });
  DATA.edges.forEach(function (e) {
    outLinks[e[0]].push(e[1]);
    inLinks[e[1]].push(e[0]);
  });

  function byName(a, b) {
    return DATA.nodes[a].name.localeCompare(DATA.nodes[b].name);
  }

  // Search and legend filter: matching pages stay lit, the rest fade.
  function matches(n, q) {
    if (activeGroup !== null && n.group !== activeGroup) return false;
    if (!q) return true;
    var group = legendByGroup[n.group];
    return (
      n.name.toLowerCase().indexOf(q) !== -1 ||
      n.path.toLowerCase().indexOf(q) !== -1 ||
      (group !== undefined && group.label.toLowerCase().indexOf(q) !== -1)
    );
  }

  function applyFilter() {
    var q = search.value.trim().toLowerCase();
    var filtering = q !== "" || activeGroup !== null;
    var hits = [];
    var lit = {};
    DATA.nodes.forEach(function (n) {
      if (matches(n, q)) {
        hits.push(n.id);
        lit[n.id] = true;
      }
    });
    matchCount.textContent = filtering ? hits.length + " of " + DATA.nodes.length + " pages match" : "";
    if (nodes) {
      nodes.update(DATA.nodes.map(function (n) {
        var on = !filtering || lit[n.id] === true;
        return { id: n.id, opacity: on ? 1 : 0.12, font: { color: on ? INK : DIM } };
      }));
    }
    return hits;
  }

  // Legend: one row per palette group, in palette order. Click to filter to a group.
  var legendButtons = DATA.legend.map(function (g) {
    var b = el("button", g.count ? "" : "empty");
    b.type = "button";
    b.setAttribute("aria-pressed", "false");
    if (g.query) b.title = g.query;
    b.appendChild(swatch(g.color));
    b.appendChild(el("span", "label", g.label));
    b.appendChild(el("span", "count", String(g.count)));
    b.addEventListener("click", function () {
      activeGroup = activeGroup === g.group ? null : g.group;
      legendButtons.forEach(function (other, i) {
        other.setAttribute("aria-pressed", String(DATA.legend[i].group === activeGroup));
      });
      applyFilter();
    });
    legendEl.appendChild(b);
    return b;
  });

  // Detail panel.
  function row(label, value) {
    var r = el("div", "row");
    r.appendChild(document.createTextNode(label + ": "));
    r.appendChild(el("b", null, value));
    detail.appendChild(r);
  }

  function linkList(title, ids) {
    if (!ids.length) return;
    detail.appendChild(el("h3", null, title + " (" + ids.length + ")"));
    var list = el("div", "links");
    ids.slice().sort(byName).forEach(function (id) {
      var n = DATA.nodes[id];
      var b = el("button");
      b.type = "button";
      b.title = n.path;
      b.appendChild(swatch(n.color));
      b.appendChild(el("span", null, n.name));
      b.addEventListener("click", function () { select(id); });
      list.appendChild(b);
    });
    detail.appendChild(list);
  }

  function showDetail(id) {
    var n = DATA.nodes[id];
    var group = legendByGroup[n.group];
    detail.textContent = "";
    detail.appendChild(el("div", "title", n.name));
    row("Group", group ? group.label : "none");
    row("Path", n.path);
    row("Links", "in " + n.inbound + " · out " + n.outbound + " · degree " + n.degree);
    if (n.orphan) row("Orphan", "no inbound links");
    if (n.tags.length) row("Tags", n.tags.map(function (t) { return "#" + t; }).join(" "));
    linkList("Links to", outLinks[id]);
    linkList("Linked from", inLinks[id]);
  }

  function clearDetail() {
    detail.textContent = "";
    detail.appendChild(el("div", "empty", "Click a node to inspect it."));
  }

  function select(id) {
    if (!network) return;
    network.selectNodes([id]);
    network.focus(id, { scale: Math.max(network.getScale(), 1), animation: { duration: 400 } });
    showDetail(id);
  }

  search.addEventListener("input", applyFilter);
  search.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      var hits = applyFilter();
      if (hits.length) select(hits[0]);
    } else if (e.key === "Escape") {
      search.value = "";
      applyFilter();
      search.blur();
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "/" && document.activeElement !== search) {
      e.preventDefault();
      search.focus();
    }
  });

  if (!DATA.nodes.length) {
    notice("No Markdown pages found in this vault.");
    return;
  }
  if (typeof vis === "undefined") {
    notice("Could not load the graph library (vis-network from unpkg.com). Check your connection and reload.");
    return;
  }

  nodes = new vis.DataSet(DATA.nodes.map(function (n) {
    return {
      id: n.id,
      label: n.name,
      title: n.path,
      value: Math.max(1, n.degree),
      color: {
        background: n.color,
        border: n.color,
        highlight: { background: n.color, border: "#ffffff" },
        hover: { background: n.color, border: "#ffffff" },
      },
    };
  }));
  var edges = new vis.DataSet(DATA.edges.map(function (e, i) {
    return { id: i, from: e[0], to: e[1] };
  }));

  network = new vis.Network(container, { nodes: nodes, edges: edges }, {
    nodes: {
      shape: "dot",
      font: { color: INK, size: 11, face: "ui-sans-serif, system-ui, sans-serif" },
      scaling: { min: 6, max: 28, label: { enabled: true, min: 10, max: 18 } },
    },
    edges: {
      arrows: { to: { enabled: true, scaleFactor: 0.4 } },
      width: 0.6,
      selectionWidth: 1.5,
      color: { color: "#2b313a", opacity: 0.55, highlight: "#7dd3fc", hover: "#7dd3fc" },
      smooth: { type: "continuous" },
    },
    physics: {
      solver: "forceAtlas2Based",
      forceAtlas2Based: { gravitationalConstant: -45, springLength: 90, springConstant: 0.08, damping: 0.5 },
      stabilization: { iterations: 250 },
    },
    interaction: { hover: true, tooltipDelay: 120, keyboard: false },
  });

  network.on("selectNode", function (params) {
    if (params.nodes.length) showDetail(params.nodes[0]);
  });
  network.on("deselectNode", function (params) {
    if (!params.nodes.length) clearDetail();
  });

  document.getElementById("fit").addEventListener("click", function () {
    network.fit({ animation: { duration: 400 } });
  });
  var physicsOn = true;
  var physicsButton = document.getElementById("physics");
  physicsButton.addEventListener("click", function () {
    physicsOn = !physicsOn;
    network.setOptions({ physics: { enabled: physicsOn } });
    physicsButton.textContent = physicsOn ? "Pause layout" : "Resume layout";
  });
})();
