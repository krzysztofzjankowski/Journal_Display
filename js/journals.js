/* Works out where papers go when grouped by journal: the article in the middle and a block for
   each journal packed around it, biggest nearest. Pure geometry; no drawing here. */
(function (root) {
  const HEAD = 104;      // space above each block for the journal's name
  const MIN_W = 320;     // wide enough for a name to be readable
  const GAP = 34, CELL_GAP = 12;

  // So "City & Community" and "City and Community" count as one journal.
  const key = (venue) => venue.toLowerCase().replace(/&/g, 'and').replace(/^the /, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  /* Lays papers out in rows, returning their spots relative to the block's top-left corner. */
  function shape(papers, across) {
    const cell = Math.max(...papers.map((n) => n.w)) + CELL_GAP;
    const w = Math.max(MIN_W, across * cell + CELL_GAP);
    const spots = [];
    let y = HEAD;
    for (let i = 0; i < papers.length; i += across) {
      const row = papers.slice(i, i + across), h = Math.max(...row.map((n) => n.h));
      const inset = (w - row.length * cell) / 2;
      const left = papers.length > across ? (w - across * cell) / 2 : inset; // only a lone row is centred
      row.forEach((n, j) => spots.push([n.id, left + (j + 0.5) * cell, y + h / 2]));
      y += h + CELL_GAP;
    }
    return { w, h: y, spots };
  }

  function journalLayout(nodes, { wide = 1 } = {}) {
    const seed = nodes.find((n) => n.isSeed);
    const groups = new Map();
    for (const n of nodes) {
      if (n.isSeed) continue;
      const k = key(n.venue || '');
      if (!groups.has(k)) groups.set(k, { name: n.venue || 'No journal listed', papers: [] });
      groups.get(k).papers.push(n);
    }
    const newestFirst = (a, b) => (b.year || 0) - (a.year || 0) || b.citations - a.citations || a.id.localeCompare(b.id);
    const shared = [...groups.values()].filter((g) => g.papers.length > 1)
      .sort((a, b) => b.papers.length - a.papers.length || a.name.localeCompare(b.name));
    const single = [...groups.values()].filter((g) => g.papers.length === 1).map((g) => g.papers[0]);

    const places = new Map([[seed.id, [0, 0]]]), blocks = [];
    const taken = [{ x: -seed.w / 2, y: -seed.h / 2, w: seed.w, h: seed.h + 30 }];
    const settle = (name, papers, x, y, made) => {
      taken.push({ x, y, w: made.w, h: made.h });
      blocks.push({ name, x, y, w: made.w, h: made.h, head: HEAD, ids: papers.map((n) => n.id) });
      for (const [id, dx, dy] of made.spots) places.set(id, [x + dx, y + dy]);
    };
    const free = (x, y, w, h) => taken.every((t) => x >= t.x + t.w + GAP || x + w + GAP <= t.x || y >= t.y + t.h + GAP || y + h + GAP <= t.y);

    for (const g of shared) {
      const papers = g.papers.sort(newestFirst);
      const made = shape(papers, Math.max(Math.min(papers.length, 4), Math.round(Math.sqrt(papers.length * 1.9))));
      let found = null;
      for (let r = 0; !found; r += 26) { // spiral outwards to the nearest gap that fits
        const steps = Math.max(1, Math.ceil((Math.PI * 2 * r) / 30));
        for (let i = 0; i < steps && !found; i++) {
          const a = (i / steps) * Math.PI * 2 - Math.PI / 2;
          const x = Math.cos(a) * r * wide - made.w / 2, y = (Math.sin(a) * r) / wide - made.h / 2;
          if (free(x, y, made.w, made.h)) found = [x, y];
        }
      }
      settle(g.name, papers, ...found, made);
    }

    // Journals with a single paper share one block along the bottom.
    if (single.length) {
      const x0 = Math.min(...taken.map((t) => t.x)), x1 = Math.max(...taken.map((t) => t.x + t.w)), y1 = Math.max(...taken.map((t) => t.y + t.h));
      const cell = Math.max(...single.map((n) => n.w)) + CELL_GAP;
      const least = Math.ceil(Math.sqrt(single.length * 2.6));
      const made = shape(single.sort(newestFirst), Math.min(single.length, Math.max(least, Math.floor((x1 - x0 - CELL_GAP) / cell))));
      settle(shared.length ? 'Journals with one paper here' : 'One paper from each journal', single, (x0 + x1) / 2 - made.w / 2, y1 + GAP, made);
    }
    return { places, blocks };
  }

  root.journals = { journalLayout };
  if (typeof module !== 'undefined') module.exports = { journalLayout };
})(typeof window !== 'undefined' ? window : globalThis);
