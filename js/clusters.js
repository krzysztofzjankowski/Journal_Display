/* Finds clusters among the papers showing and works out where to put them. A cluster is a paper
   and the papers citing it. A paper citing the heart of two clusters belongs to both, and goes
   between them. Pure geometry; no drawing here. */
(function (root) {
  const GAP = 9;      // between tiles
  const APART = 46;   // between the edges of clusters with nothing in common
  const CENTRE = 190; // radius of the circle for the articles at the centre

  const LEAST = 3; // new papers a cluster must bring in to be worth its own boundary

  /* Picks clusters starting with the paper most cited on this map, until few papers are left.
     Those join the cluster of a paper they cite or are cited by, so there aren't dozens of pairs.
     Returns [{ hub, ids, via }]: `ids` has the hub first, and `via` says which paper each of the
     late joiners is linked to. Only papers with at least `least` citing them can be a hub. */
  function findClusters(papers, least = 1) {
    const here = new Map(papers.map((n) => [n.id, n]));
    const citers = new Map(papers.map((n) => [n.id, [...n.citedBy].filter((id) => here.has(id))]));
    const left = new Set(papers.filter((n) => citers.get(n.id).length || [...n.neighbours].some((id) => here.has(id))).map((n) => n.id));
    const order = papers.filter((n) => citers.get(n.id).length >= least)
      .sort((a, b) => citers.get(b.id).length - citers.get(a.id).length || b.citations - a.citations || a.id.localeCompare(b.id));
    const clusters = [], used = new Set();
    while (left.size) {
      let best = null, most = 0;
      for (const n of order) {
        if (used.has(n.id)) continue;
        const gain = citers.get(n.id).reduce((t, id) => t + left.has(id), +left.has(n.id));
        if (gain > most) { best = n; most = gain; }
      }
      if (most < LEAST) {
        // The stragglers: each joins the biggest cluster it has a link to.
        let joined = false;
        for (const id of [...left].sort()) {
          const n = here.get(id);
          let home = null, link = null;
          for (const c of clusters) {
            const to = c.ids.find((other) => n.neighbours.has(other));
            if (to && (!home || c.size > home.size)) { home = c; link = to; }
          }
          if (!home) continue;
          home.ids.push(id); home.via.set(id, link); left.delete(id); joined = true;
        }
        if (joined) continue;
      }
      if (!best) break;
      used.add(best.id);
      const ids = [best.id, ...citers.get(best.id)];
      for (const id of ids) left.delete(id);
      clusters.push({ hub: best.id, ids, via: new Map(), size: ids.length });
    }
    // Clusters that share a paper get different colours, so crossing boundaries can be told apart.
    const holds = new Map();
    clusters.forEach((c, i) => c.ids.forEach((id) => holds.set(id, [...(holds.get(id) || []), i])));
    clusters.forEach((c, i) => {
      const near = new Array(6).fill(0);
      for (const id of c.ids) for (const j of holds.get(id)) if (j < i) near[clusters[j].colour]++;
      c.colour = near.map((n, k) => [n, (k - i % 6 + 6) % 6, k]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][2];
    });
    return { clusters, holds };
  }

  /* Remembers where tiles are, and finds the free spot nearest to where one wants to be. */
  function board(reach) {
    const CELL = 120, cells = new Map(), key = (i, j) => i * 100003 + j;
    const clear = (n, x, y) => {
      for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) {
        for (let j = Math.floor((y - reach) / CELL); j <= Math.floor((y + reach) / CELL); j++) {
          for (const o of cells.get(key(i, j)) || []) {
            if (Math.abs(o.x - x) < (o.w + n.w) / 2 + GAP && Math.abs(o.y - y) < (o.h + n.h) / 2 + GAP) return false;
          }
        }
      }
      return true;
    };
    const put = (n, x, y) => {
      const k = key(Math.floor(x / CELL), Math.floor(y / CELL));
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push({ x, y, w: n.w, h: n.h });
    };
    const nearest = (n, x, y, allowed = () => true) => {
      for (let r = 0; ; r += 10) {
        const tries = r ? Math.ceil((Math.PI * 2 * r) / 14) : 1;
        for (let i = 0; i < tries; i++) {
          const a = (i / tries) * Math.PI * 2 + r, px = x + r * Math.cos(a), py = y + r * Math.sin(a);
          if (clear(n, px, py) && (r > 2500 || allowed(px, py))) return [px, py];
        }
      }
    };
    return { put, nearest };
  }

  function clusterLayout(nodes, { aspect = 1.4, least = 1 } = {}) {
    const seeds = nodes.filter((n) => n.isSeed), papers = nodes.filter((n) => !n.isSeed);
    const byId = new Map(papers.map((n) => [n.id, n]));
    const { clusters, holds } = findClusters(papers, least);
    const places = new Map(), reach = Math.max(...nodes.map((n) => Math.max(n.w, n.h))) + GAP;

    // The articles at the centre, in rows inside their circle.
    const across = Math.ceil(Math.sqrt(seeds.length)), down = Math.ceil(seeds.length / across);
    const cellW = seeds[0].w + 46, cellH = seeds[0].h + 46;
    seeds.forEach((n, i) => {
      const row = Math.floor(i / across), inRow = Math.min(across, seeds.length - row * across);
      places.set(n.id, [(i % across - (inRow - 1) / 2) * cellW, (row - (down - 1) / 2) * cellH]);
    });
    const centre = Math.max(CENTRE, Math.hypot((across * cellW - 46) / 2, (down * cellH - 46) / 2) + 70);

    // Each cluster's own papers sit around its heart; shared ones wait until the clusters are placed.
    const hubs = new Set(clusters.map((c) => c.hub));
    const shared = papers.filter((n) => !hubs.has(n.id) && (holds.get(n.id) || []).length > 1);
    const isShared = new Set(shared.map((n) => n.id));
    const cores = clusters.map((c) => {
      const b = board(reach), hub = byId.get(c.hub), spots = [[c.hub, 0, 0]];
      b.put(hub, 0, 0);
      let r = Math.hypot(hub.w, hub.h) / 2;
      const own = c.ids.slice(1).filter((id) => !isShared.has(id) && !hubs.has(id)).map((id) => byId.get(id))
        .sort((p, q) => q.w - p.w || p.id.localeCompare(q.id));
      for (const n of own) {
        const [x, y] = b.nearest(n, 0, 0);
        b.put(n, x, y); spots.push([n.id, x, y]);
        r = Math.max(r, Math.hypot(Math.abs(x) + n.w / 2, Math.abs(y) + n.h / 2));
      }
      return { spots, r: r + 18, x: 0, y: 0 };
    });

    // How many papers each pair of clusters has in common.
    const ties = new Map();
    for (const list of holds.values()) for (const i of list) for (const j of list) if (i < j) ties.set(i * 1000 + j, (ties.get(i * 1000 + j) || 0) + 1);
    const tie = (i, j) => ties.get(Math.min(i, j) * 1000 + Math.max(i, j)) || 0;
    const room = (i, j) => { const t = tie(i, j); return cores[i].r + cores[j].r + (t ? 34 + 38 * Math.sqrt(Math.min(t, 12)) : APART); };

    // Put each cluster, biggest first, near those it shares papers with, then let them settle.
    const slant = Math.sqrt(aspect);
    cores.forEach((c, i) => {
      let x = 0, y = 0, t = 0;
      for (let j = 0; j < i; j++) { const s = tie(i, j); x += cores[j].x * s; y += cores[j].y * s; t += s; }
      const a = t && Math.hypot(x, y) > 1 ? Math.atan2(y, x) + Math.sin(i * 7) * 0.5 : i * 2.399963;
      let d = centre + c.r + 30;
      for (; d < 9000; d += 30) {
        let ok = true;
        for (let j = 0; ok && j < i; j++) ok = Math.hypot(cores[j].x - d * Math.cos(a) * slant, cores[j].y - (d * Math.sin(a)) / slant) >= room(i, j) * 0.8;
        if (ok) break;
      }
      c.x = d * Math.cos(a) * slant; c.y = (d * Math.sin(a)) / slant;
    });
    const STEPS = 420;
    for (let step = 0; step < STEPS; step++) {
      const cool = 1 - step / STEPS;
      if (step < STEPS - 90) {
        cores.forEach((c, i) => {
          c.x -= (c.x / aspect) * 0.02 * cool; c.y -= c.y * aspect * 0.02 * cool;
          for (let j = i + 1; j < cores.length; j++) {
            const s = tie(i, j);
            if (!s) continue;
            const o = cores[j], dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy) || 1, over = d - room(i, j);
            if (over <= 0) continue;
            const pull = (over / d) * Math.min(0.12, 0.025 * s) * cool, mine = o.r / (c.r + o.r);
            c.x += dx * pull * mine; c.y += dy * pull * mine; o.x -= dx * pull * (1 - mine); o.y -= dy * pull * (1 - mine);
          }
        });
      }
      cores.forEach((c, i) => {
        for (let j = i + 1; j < cores.length; j++) {
          const o = cores[j], dx = o.x - c.x || 0.1 * (i - j), dy = o.y - c.y || 0.1, d = Math.hypot(dx, dy), under = room(i, j) - d;
          if (under <= 0) continue;
          const push = (under / d) * 0.5, mine = o.r / (c.r + o.r);
          c.x -= dx * push * mine; c.y -= dy * push * mine; o.x += dx * push * (1 - mine); o.y += dy * push * (1 - mine);
        }
      });
      for (const c of cores) {
        const d = Math.hypot(c.x, c.y) || 1, least = centre + c.r + 22;
        if (d < least) { c.x *= least / d; c.y *= least / d; }
      }
    }

    const all = board(reach);
    cores.forEach((c) => c.spots.forEach(([id, x, y]) => {
      const n = byId.get(id), clash = all.nearest(n, c.x + x, c.y + y); // only moves if two clusters still touch
      places.set(id, clash); all.put(n, ...clash);
    }));

    // Shared papers go midway between their clusters, clear of any cluster they aren't in.
    shared.sort((p, q) => holds.get(p.id).length - holds.get(q.id).length || q.w - p.w || p.id.localeCompare(q.id));
    for (const n of shared) {
      const mine = new Set(holds.get(n.id)), list = [...mine].map((i) => cores[i]);
      const mx = list.reduce((t, c) => t + c.x, 0) / list.length, my = list.reduce((t, c) => t + c.y, 0) / list.length;
      let x = 0, y = 0;
      for (const c of list) { // the side of each cluster that faces the others
        const d = Math.hypot(mx - c.x, my - c.y) || 1;
        x += c.x + ((mx - c.x) / d) * Math.min(c.r, d); y += c.y + ((my - c.y) / d) * Math.min(c.r, d);
      }
      const size = Math.hypot(n.w, n.h) / 2;
      const spot = all.nearest(n, x / list.length, y / list.length, (px, py) => Math.hypot(px, py) > centre + size + 6
        && cores.every((c, i) => mine.has(i) || Math.hypot(px - c.x, py - c.y) > c.r + size * 0.8));
      places.set(n.id, spot); all.put(n, ...spot);
    }
    return { places, clusters, centre };
  }

  root.clusters = { clusterLayout, findClusters };
  if (typeof module !== 'undefined') module.exports = { clusterLayout, findClusters };
})(typeof window !== 'undefined' ? window : globalThis);
