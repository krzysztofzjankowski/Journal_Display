/* Works out where papers go in the Clusters view: the papers cited most by others here, each with
   the ones citing it packed around it and room for a name above. A paper citing two of them sits
   between, in both clusters. Pure geometry; no drawing here. */
(function (root) {
  const { boxLayout, nameSpot } = root.boxes || require('./boxes.js');
  const { linesFor } = root.journals || require('./journals.js');
  const NAME = 190, LINE = 14; // on screen: how wide a name can be, and how tall a line of it is
  // Directions for the clusters after the first: spread all round, either side, or above and below.
  const PLANS = [[-90, 0, 90, 180], [-35, 35, 145, 215], [-125, -55, 55, 125]];

  const orders = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest])));

  /* `clusters` is a list of { paper, citers }, biggest first, with `citers` a list of papers.
     Returns where each paper goes, and the size of each cluster's name by the paper's id. */
  function clusterLayout(clusters, { width = 1000, height = 700 } = {}) {
    if (!clusters.length) return { places: new Map(), names: new Map() };
    const nodes = [...new Set(clusters.flatMap((c) => [c.paper, ...c.citers]))];
    const sets = clusters.map((c) => new Set([c.paper, ...c.citers])), shared = (i, j) => [...sets[i]].filter((n) => sets[j].has(n)).length;
    const others = clusters.map((_, i) => i).slice(1), apart = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
    let best = null;
    for (const plan of PLANS) {
      // Clusters with papers in common go next to each other.
      const cost = (order) => order.reduce((t, i, p) => t + order.slice(p + 1).reduce((u, j, q) => u + shared(i, j) * apart(plan[p], plan[p + 1 + q]), 0), 0);
      const order = orders(others).map((o) => [o, cost(o)]).sort((a, b) => a[1] - b[1])[0];
      const at = new Map([[clusters[0].paper.id, [0, 0]]]);
      if (order) order[0].forEach((i, p) => at.set(clusters[i].paper.id, [Math.cos((plan[p] * Math.PI) / 180) * 260, Math.sin((plan[p] * Math.PI) / 180) * 260]));
      let k = 0.45;
      for (let pass = 0; pass < 3; pass++) { // names need more room the further out the map is zoomed
        const names = new Map(clusters.map((c) => [c.paper.id, { w: NAME / k, h: (linesFor(`${c.paper.title} (${c.citers.length})`, NAME) * LINE + 4) / k }]));
        const places = boxLayout(nodes, at, clusters.map((c) => ({ hub: c.paper.id, ids: c.citers.map((n) => n.id), name: names.get(c.paper.id) })));
        const size = extent(nodes, places, clusters, names), fits = Math.min(1.6, width / size.w, height / size.h);
        if (!best || fits > best.fits) best = { places, names, fits };
        k = fits;
      }
    }
    return best;
  }

  function extent(nodes, places, clusters, names) {
    const boxes = nodes.map((n) => ({ x: places.get(n.id)[0], y: places.get(n.id)[1], w: n.w, h: n.h }));
    for (const c of clusters) {
      const name = names.get(c.paper.id), tiles = ownTiles(c, clusters).map((n) => ({ x: places.get(n.id)[0], y: places.get(n.id)[1], w: n.w, h: n.h }));
      boxes.push({ ...nameSpot(tiles, name), ...name });
    }
    const x0 = Math.min(...boxes.map((b) => b.x - b.w / 2)), y0 = Math.min(...boxes.map((b) => b.y - b.h / 2));
    return { w: Math.max(...boxes.map((b) => b.x + b.w / 2)) - x0, h: Math.max(...boxes.map((b) => b.y + b.h / 2)) - y0 };
  }

  /* The paper a cluster is built on, and those citing it that are in no other cluster. */
  function ownTiles(c, clusters) {
    const elsewhere = new Set(clusters.flatMap((o) => (o === c ? [] : [o.paper, ...o.citers])));
    return [c.paper, ...c.citers.filter((n) => !elsewhere.has(n))];
  }

  root.clusters = { clusterLayout, ownTiles };
  if (typeof module !== 'undefined') module.exports = { clusterLayout, ownTiles };
})(typeof window !== 'undefined' ? window : globalThis);
