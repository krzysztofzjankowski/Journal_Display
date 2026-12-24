/* Pure data: sums up the part of the network that is showing. No drawing here.
   Central articles are left out of the counts, as almost everything cites them. */
(function (root) {
  /* The sets of two or more papers showing that are joined to each other by any chain of citations,
     biggest first. Links to a central article don't count, or they would all be one group. */
  function connectedGroups({ nodes, byId }) {
    const met = new Set(), groups = [], shown = (n) => !n.isSeed && !n.hidden;
    for (const n of nodes) {
      if (!shown(n) || met.has(n)) continue;
      const group = [n];
      met.add(n);
      for (const m of group) for (const id of m.neighbours) { const o = byId.get(id); if (shown(o) && !met.has(o)) { met.add(o); group.push(o); } }
      if (group.length > 1) groups.push(group);
    }
    return groups.sort((a, b) => b.length - a.length);
  }

  /* A cluster is a paper cited by at least `least` of the others showing, with the ones citing it. */
  function networkStats({ nodes, byId }, least = 1) {
    const centres = nodes.filter((n) => n.isSeed);
    const papers = nodes.filter((n) => !n.isSeed && !n.hidden), shown = (id) => { const n = byId.get(id); return !n.isSeed && !n.hidden; };
    const citers = new Map(papers.map((n) => [n.id, [...n.citedBy].filter(shown)]));
    const near = new Map(papers.map((n) => [n.id, new Set([...n.neighbours].filter(shown))]));
    const total = (list, f) => list.reduce((t, x) => t + f(x), 0), count = papers.length;
    const citations = total(papers, (n) => citers.get(n.id).length), pairs = total(papers, (n) => near.get(n.id).size) / 2;

    const groups = connectedGroups({ nodes, byId });

    // Of all pairs of papers linked to the same paper, the share that are linked to each other.
    let closed = 0, open = 0;
    for (const set of near.values()) {
      const list = [...set];
      open += (list.length * (list.length - 1)) / 2;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (near.get(list[i]).has(list[j])) closed++;
    }

    const ranked = papers.filter((n) => citers.get(n.id).length).sort((a, b) => citers.get(b.id).length - citers.get(a.id).length || b.citations - a.citations);
    const hubs = ranked.filter((n) => citers.get(n.id).length >= least), cites = new Map();
    for (const h of hubs) for (const id of citers.get(h.id)) cites.set(id, (cites.get(id) || 0) + 1);
    const years = papers.map((n) => n.year).filter(Boolean).sort((a, b) => a - b);
    return {
      papers: count, loaded: nodes.filter((n) => !n.isSeed).length, centres: centres.length,
      layers: [1, 2, 3].map((l) => papers.filter((n) => n.layer === l).length),
      citations, average: count ? citations / count : 0, density: count > 1 ? pairs / ((count * (count - 1)) / 2) : 0,
      years: years.length ? [years[0], years[years.length - 1]] : null,
      journals: new Set(papers.map((n) => n.venue).filter(Boolean)).size,
      unlinked: papers.filter((n) => !near.get(n.id).size).length,
      clusters: hubs.length, largest: hubs.length ? citers.get(hubs[0].id).length : 0,
      clusterAverage: hubs.length ? total(hubs, (n) => citers.get(n.id).length) / hubs.length : 0,
      bridging: [...cites.values()].filter((c) => c > 1).length,
      groups: groups.length, largestGroup: groups.length ? groups[0].length : 0,
      clustering: open ? closed / open : 0,
      // Papers showing that cite every article at the centre.
      citingAllCentres: papers.filter((n) => centres.every((c) => c.citedBy.has(n.id))).length,
      top: ranked.slice(0, 5).map((n) => ({ paper: n, citers: citers.get(n.id).length })),
    };
  }

  /* In a sparse network around a heavily cited article, the paper cited most by the others showing
     stands out as a key development. `total` is how many papers cite the central article. The
     density is rounded as it is on screen, so the sign and the figure always agree. */
  function keyDevelopment(s, total) {
    const sparse = Math.round(s.density * 10000) / 100 <= 0.1;
    return total >= 1000 && sparse && s.top.length ? s.top[0] : null;
  }

  root.stats = { networkStats, connectedGroups, keyDevelopment };
  if (typeof module !== 'undefined') module.exports = { networkStats, connectedGroups, keyDevelopment };
})(typeof window !== 'undefined' ? window : globalThis);
