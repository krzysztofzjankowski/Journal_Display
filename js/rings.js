/* Works out where papers go when arranged by year: the article in a circle of its own in the
   middle, the newest year on the ring nearest to it, older years further out. Pure geometry; no drawing here.

   Rings are ellipses, stretched by `wide` to suit the window. A ring's radius r reaches
   r * wide across and r / wide up. */
(function (root) {
  const TAU = Math.PI * 2;
  const CENTRE = 190;    // least radius of the central circle
  const YEAR_GAP = 42;   // least distance between one year and the next
  const LABEL_HALF = 62; // half-width of the lane kept clear above the middle for the year labels

  const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a)); // brings an angle into -π..π

  /* Gives each paper a direction from the centre, near the papers it is linked to, with
     everything spread evenly around. Starts from `known` directions where there are any. */
  function directions(papers, known) {
    const at = new Map();
    [...papers].sort((a, b) => a.subject.localeCompare(b.subject) || a.id.localeCompare(b.id))
      .forEach((n, i, all) => at.set(n.id, known && known.has(n.id) ? known.get(n.id) : (i / all.length) * TAU - Math.PI));
    const near = papers.map((n) => [n.id, [...n.neighbours].filter((id) => at.has(id))]);
    for (let pass = 0; pass < 70; pass++) {
      for (const [id, ids] of near) {
        if (!ids.length) continue;
        let x = 0, y = 0;
        for (const other of ids) { x += Math.cos(at.get(other)); y += Math.sin(at.get(other)); }
        const a = at.get(id);
        at.set(id, turn(a + turn(Math.atan2(y, x) - a) * 0.5));
      }
      const order = [...at].sort((a, b) => a[1] - b[1]);
      order.forEach(([id, a], i) => at.set(id, a + ((i + 0.5) / order.length * TAU - Math.PI - a) * 0.35));
    }
    return at;
  }

  /* Spaces each year's papers evenly the whole way round, in the order they're already in. */
  function evenly(papers, at, year) {
    const years = new Map();
    for (const n of papers) { if (!years.has(year(n))) years.set(year(n), []); years.get(year(n)).push(n); }
    for (const list of years.values()) {
      list.sort((a, b) => at.get(a.id) - at.get(b.id));
      let x = 0, y = 0; // how far round to start, so tiles turn as little as possible
      list.forEach((n, i) => { const off = at.get(n.id) - (i / list.length) * TAU; x += Math.cos(off); y += Math.sin(off); });
      const start = Math.atan2(y, x);
      list.forEach((n, i) => at.set(n.id, turn(start + (i / list.length) * TAU)));
    }
  }

  /* `even` spaces each year evenly round its ring, instead of leaving linked papers close together.
     Papers in `last` don't count towards that: they're about to be moved into a box. */
  function ringLayout(nodes, { wide = 1, gap = 9, known = null, even = false, last: later = new Set() } = {}) {
    const seed = nodes.find((n) => n.isSeed);
    const papers = nodes.filter((n) => !n.isSeed);
    // Everything at the centre goes in tidy rows, with room under each for its label.
    const seeds = nodes.filter((n) => n.isSeed), places = new Map();
    const across = Math.ceil(Math.sqrt(seeds.length)), down = Math.ceil(seeds.length / across);
    const cellW = seed.w + 46, cellH = seed.h + 46;
    seeds.forEach((n, i) => {
      const row = Math.floor(i / across), inRow = Math.min(across, seeds.length - row * across);
      places.set(n.id, [(i % across - (inRow - 1) / 2) * cellW, (row - (down - 1) / 2) * cellH]);
    });
    const centre = Math.max(CENTRE, Math.hypot((across * cellW - 46) / 2 / wide, ((down * cellH - 46) / 2) * wide) + 70);
    const angle = directions(papers, known);
    if (even) evenly(papers.filter((n) => !later.has(n.id)), angle, (n) => n.year || null);

    // A coarse grid of what's been placed, so checking for a clash only looks nearby.
    const CELL = 100, grid = new Map(), reach = Math.max(...nodes.map((n) => Math.max(n.w, n.h))) + gap;
    const cellKey = (i, j) => i * 100003 + j;
    const put = (n, x, y) => {
      const k = cellKey(Math.floor(x / CELL), Math.floor(y / CELL));
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push({ x, y, w: n.w, h: n.h });
    };
    const clear = (n, x, y) => {
      if (y < 0 && Math.abs(x) < LABEL_HALF + n.w / 2) return false;
      for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) {
        for (let j = Math.floor((y - reach) / CELL); j <= Math.floor((y + reach) / CELL); j++) {
          for (const o of grid.get(cellKey(i, j)) || []) {
            if (Math.abs(o.x - x) < (o.w + n.w) / 2 + gap && Math.abs(o.y - y) < (o.h + n.h) / 2 + gap) return false;
          }
        }
      }
      return true;
    };
    for (const n of seeds) put(n, ...places.get(n.id));

    /* The free spot on ring r closest to the direction a paper wants, or null. */
    const spot = (n, r) => {
      const step = 9 / r, tries = Math.ceil(Math.PI / step), a = angle.get(n.id);
      for (let i = 0; i <= tries; i++) {
        for (const side of i ? [1, -1] : [1]) {
          const x = r * wide * Math.cos(a + side * i * step), y = (r / wide) * Math.sin(a + side * i * step);
          if (clear(n, x, y)) return [x, y];
        }
      }
      return null;
    };
    const fill = (list, r) => {
      const left = [], done = [];
      for (const n of list) {
        const p = spot(n, r);
        if (p) { put(n, ...p); done.push([n, p]); } else left.push(n);
      }
      return { left, done };
    };
    const undo = (done) => {
      for (const [, [x, y]] of done) grid.get(cellKey(Math.floor(x / CELL), Math.floor(y / CELL))).pop();
    };

    const byYear = new Map();
    for (const n of papers) { const y = n.year || null; if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(n); }
    const order = [...byYear.keys()].sort((a, b) => (b === null ? -1 : a === null ? 1 : b - a)); // undated last, outermost

    const rings = [];
    // Far enough out that the newest year's tiles, whatever their size, clear the central circle.
    let r = centre + 10 + Math.max(0, ...(byYear.get(order[0]) || []).map((n) => Math.hypot(n.w, n.h) / 2)) * 0.9;
    for (const year of order) {
      const list = byYear.get(year).sort((a, b) => later.has(a.id) - later.has(b.id) || b.w - a.w || a.id.localeCompare(b.id));
      // One tidy ring if a little extra room allows it; otherwise as many rows as it takes.
      let first = r, last = r, placed = false;
      for (let extra = 0; extra <= 160 && !placed; extra += 20) {
        const { left, done } = fill(list, r + extra);
        if (!left.length) { for (const [n, p] of done) places.set(n.id, p); first = last = r + extra; placed = true; } else undo(done.reverse());
      }
      if (!placed) {
        let left = list;
        first = null;
        for (let at = r; left.length; at += 22) {
          const got = fill(left, at);
          for (const [n, p] of got.done) places.set(n.id, p);
          if (got.done.length) { if (first === null) first = at; last = at; }
          left = got.left;
        }
      }
      rings.push({ year, first, last });
      r = last + YEAR_GAP;
    }
    rings.forEach((ring, i) => {
      ring.inner = i ? rings[i - 1].outer : centre;
      ring.outer = i < rings.length - 1 ? (ring.last + rings[i + 1].first) / 2 : ring.last + YEAR_GAP;
      ring.mid = (ring.first + ring.last) / 2;
    });
    return { places, rings, centre };
  }

  root.rings = { ringLayout };
  if (typeof module !== 'undefined') module.exports = { ringLayout };
})(typeof window !== 'undefined' ? window : globalThis);
