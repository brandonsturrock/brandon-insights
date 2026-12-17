// paths: [[count, [viewIndex, ...], exitIndex], ...] with consecutive repeats already collapsed.
// Each path becomes a trace: the ordered node ids it passes through. Links and node values are
// derived from traces, so a highlight can count exactly the visits behind any node or link.
var SankeyCore = (() => {
  const add = (m, k, n) => m.set(k, (m.get(k) || 0) + n);

  function nodeMaker(info) {
    return (id, label, step, kind) => {
      if (!info.has(id)) info.set(id, { id, label, step, kind, value: 0, members: new Map() });
      return info.get(id);
    };
  }

  function finish(info, traces) {
    const links = new Map();
    let total = 0;
    for (const { n, ids } of traces) {
      total += n;
      ids.forEach((id, i) => {
        info.get(id).value += n;
        if (i) add(links, ids[i - 1] + ">" + id, n);
      });
    }
    return {
      nodes: [...info.values()],
      links: [...links].map(([k, value]) => { const [source, target] = k.split(">"); return { source, target, value }; }),
      traces,
      total,
    };
  }

  // Column i = i-th step of the path. Steps outside the top `topN` for that column collapse into
  // "Other". A path ends in its exit, or Continues if longer than `depth`.
  function buildVisits(paths, views, exits, depth, topN, kindOf = () => "view") {
    const vol = Array.from({ length: depth }, () => new Map());
    for (const [n, p] of paths) p.slice(0, depth).forEach((v, i) => add(vol[i], v, n));
    // An "Other" holding a single page hides nothing useful, so keep topN + 1 outright.
    const keep = vol.map((m) => new Set(m.size <= topN + 1 ? m.keys() : [...m].sort((a, b) => b[1] - a[1]).slice(0, topN).map((e) => e[0])));
    const info = new Map(), node = nodeMaker(info), traces = [];
    for (const [n, p, e] of paths) {
      const ids = p.slice(0, depth).map((v, i) => {
        if (keep[i].has(v)) return node(`${i}:${v}`, views[v], i, kindOf(v)).id;
        const o = node(`${i}:other`, "Other", i, "other");
        add(o.members, views[v], n);
        return o.id;
      });
      const L = ids.length;
      ids.push(p.length > depth ? node(`${L}:cont`, "Continues", L, "cont").id : node(`${L}:exit:${e}`, exits[e], L, "exit").id);
      traces.push({ n, ids, p });
    }
    return finish(info, traces);
  }

  // Traces that satisfy `hit(ids, trace)`, with the node and link counts of just those traces.
  function trace(traces, hit) {
    const nodes = new Map(), links = new Map();
    let n = 0;
    for (const t of traces) {
      if (!hit(t.ids, t)) continue;
      n += t.n;
      t.ids.forEach((id, i) => { add(nodes, id, t.n); if (i) add(links, t.ids[i - 1] + ">" + id, t.n); });
    }
    return { n, nodes, links };
  }

  return { buildVisits, trace };
})();
