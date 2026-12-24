/* Works out where papers go when the network is split into its connected groups: a block for each
   group, biggest first, with linked papers close together inside it. Papers linked to nothing
   share a last block. Pure geometry; no drawing here. */
(function (root) {
  const { board } = root.boxes || require('./boxes.js');
  const GAP = 10, HEAD = 18, NAME = 82; // on screen: between blocks, for a name, and the width a name needs
  const PAD = 16; // around the tiles in a block

  /* Places the best-linked paper first, then the ones linked to it, and so on outwards, each in the
     nearest free spot to those of its links already placed. */
  function cluster(papers, wide) {
    if (papers.length < 4) return row([...papers].sort((a, b) => b.w - a.w), 34);
    const mine = new Map(papers.map((n) => [n.id, n])), near = new Map(papers.map((n) => [n.id, [...n.neighbours].filter((id) => mine.has(id))]));
    const best = (a, b) => near.get(b.id).length - near.get(a.id).length || b.w - a.w || a.id.localeCompare(b.id);
    const spots = new Map(), order = [[...papers].sort(best)[0]], met = new Set([order[0].id]);
    for (const n of order) for (const m of near.get(n.id).filter((id) => !met.has(id)).map((id) => mine.get(id)).sort(best)) { met.add(m.id); order.push(m); }
    const taken = board(Math.max(...papers.map((n) => Math.max(n.w, n.h))) + 9), full = new Map(), extra = papers.length < 12 ? 14 : 3;
    const step = papers.length > 400 ? 22 : 11; // a coarser search keeps big groups quick
    for (const n of order) {
      const to = near.get(n.id).map((id) => spots.get(id)).filter(Boolean);
      const x = to.length ? to.reduce((t, p) => t + p[0], 0) / to.length : 0, y = to.length ? to.reduce((t, p) => t + p[1], 0) / to.length : 0;
      // The space around a much-cited paper fills up, so later ones start looking further out.
      const key = Math.round(x / 60) + ' ' + Math.round(y / 60);
      let found = null, r = Math.max(0, (full.get(key) || 0) - 60);
      for (; !found; r += step) {
        const tries = r ? Math.ceil((Math.PI * 2 * r) / (step * 1.6)) : 1;
        for (let i = 0; i < tries && !found; i++) {
          const a = (i / tries) * Math.PI * 2 + r, px = x + r * wide * Math.cos(a), py = y + (r / wide) * Math.sin(a);
          if (taken.clear(n, px, py, extra)) found = [px, py];
        }
      }
      full.set(key, r - step);
      spots.set(n.id, found); taken.put(n, ...found);
    }
    return trim(papers, spots);
  }

  const row = (papers, gap) => {
    const spots = new Map();
    let x = 0;
    for (const n of papers) { spots.set(n.id, [x + n.w / 2, 0]); x += n.w + gap; }
    return trim(papers, spots);
  };

  /* Rows of papers, about `want` across. */
  function grid(papers, want) {
    const spots = new Map();
    let x = 0, y = 0, tall = 0;
    for (const n of [...papers].sort((a, b) => (b.year || 0) - (a.year || 0) || b.citations - a.citations || a.id.localeCompare(b.id))) {
      if (x && x + n.w > want) { x = 0; y += tall + 12; tall = 0; }
      spots.set(n.id, [x + n.w / 2, y + n.h / 2]);
      x += n.w + 12; tall = Math.max(tall, n.h);
    }
    return trim(papers, spots);
  }

  /* Measures spots from the top left of the tiles they hold. */
  function trim(papers, spots) {
    const edge = (f) => papers.map((n) => f(n, spots.get(n.id)));
    const x0 = Math.min(...edge((n, p) => p[0] - n.w / 2)), y0 = Math.min(...edge((n, p) => p[1] - n.h / 2));
    return {
      w: Math.max(...edge((n, p) => p[0] + n.w / 2)) - x0 + PAD * 2, h: Math.max(...edge((n, p) => p[1] + n.h / 2)) - y0 + PAD * 2,
      spots: papers.map((n) => [n.id, spots.get(n.id)[0] - x0 + PAD, spots.get(n.id)[1] - y0 + PAD]),
    };
  }

  /* `groups` is a list of lists of papers, biggest first. `width` and `height` are the space on
     screen; blocks are packed to suit its shape. */
  function groupLayout(nodes, groups, { width = 1000, height = 700 } = {}) {
    const shape = width / height, wide = Math.max(0.85, Math.min(1.2, Math.sqrt(shape)));
    const linked = new Set(groups.flat()), seeds = nodes.filter((n) => n.isSeed);
    const alone = nodes.filter((n) => !n.isSeed && !linked.has(n));
    const parts = groups.map((papers, i) => ({ name: `Group ${i + 1}`, papers, ...cluster(papers, wide) }));
    if (alone.length) {
      const area = alone.reduce((t, n) => t + (n.w + 12) * (n.h + 12), 0);
      parts.push({ name: 'Unlinked', papers: alone, ...grid(alone, Math.sqrt(area * 1.8)) });
    }
    const centre = { seeds: true, papers: seeds, ...row(seeds, 46) };
    const area = [...parts, centre].reduce((t, p) => t + p.w * p.h, 0);
    let made;
    for (let k = Math.min(1, Math.sqrt((width * height) / area)); k > 0.02; k *= 0.92) {
      made = pack(parts, centre, k, shape);
      if (made.w * k <= width && made.h * k <= height) break;
    }
    return { places: made.places, blocks: made.blocks };
  }

  /* Sets the blocks down one at a time, each touching those before it and as near the middle as it can get. */
  function pack(parts, centre, k, shape) {
    const gap = GAP / k, head = HEAD / k, least = parts.length <= 20 ? NAME / k : 0;
    const boxes = [...parts.filter((p) => p.papers.length > 3), centre, ...parts.filter((p) => p.papers.length <= 3)]
      .map((p) => ({ p, w: Math.max(p.w, p.seeds ? 0 : least), h: p.h + (p.seeds ? 24 / k : head) }));
    const set = [];
    const free = (x, y, b) => !set.some((o) => x < o.x + o.w + gap - 0.01 && x + b.w + gap - 0.01 > o.x && y < o.y + o.h + gap - 0.01 && y + b.h + gap - 0.01 > o.y);
    let x0 = 0, y0 = 0, x1 = 0, y1 = 0;
    for (const b of boxes) {
      let best = { x: -b.w / 2, y: -b.h / 2, cost: Infinity };
      if (set.length) {
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        for (const o of set) {
          const xs = [o.x, o.x + o.w - b.w, o.x + (o.w - b.w) / 2], ys = [o.y, o.y + o.h - b.h, o.y + (o.h - b.h) / 2];
          for (const [x, y] of [...xs.flatMap((x) => [[x, o.y - gap - b.h], [x, o.y + o.h + gap]]), ...ys.flatMap((y) => [[o.x - gap - b.w, y], [o.x + o.w + gap, y]])]) {
            const w = Math.max(x1, x + b.w) - Math.min(x0, x), h = Math.max(y1, y + b.h) - Math.min(y0, y);
            // Keep the whole thing the shape of the window, then stay close in.
            const cost = Math.max(w / shape, h) + Math.hypot((x + b.w / 2 - mx) / shape, y + b.h / 2 - my) * 0.12;
            if (cost < best.cost - 1e-6 && free(x, y, b)) best = { x, y, cost };
          }
        }
      }
      set.push({ ...b, x: best.x, y: best.y });
      x0 = Math.min(...set.map((o) => o.x)); x1 = Math.max(...set.map((o) => o.x + o.w));
      y0 = Math.min(...set.map((o) => o.y)); y1 = Math.max(...set.map((o) => o.y + o.h));
    }
    const places = new Map(), blocks = [], mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    for (const { p, x, y, w, h } of set) {
      const left = x - mx + (w - p.w) / 2, top = y - my + (p.seeds ? 0 : head - PAD / 2);
      for (const [id, dx, dy] of p.spots) places.set(id, [left + dx, top + dy]);
      if (!p.seeds) blocks.push({ name: p.name, x: x - mx, y: y - my, w, h, head, ids: p.papers.map((n) => n.id) });
    }
    return { places, blocks, w: x1 - x0, h: y1 - y0 };
  }

  root.groups = { groupLayout };
  if (typeof module !== 'undefined') module.exports = { groupLayout };
})(typeof window !== 'undefined' ? window : globalThis);
