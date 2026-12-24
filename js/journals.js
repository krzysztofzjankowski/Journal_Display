/* Works out where papers go when grouped by journal: the article in the middle and a block for
   each journal in columns around it, biggest nearest. Pure geometry; no drawing here. */
(function (root) {
  // Sizes in screen pixels when the whole map is in view, so names can be read without zooming.
  const COLUMN = 122, GAP = 9, LINE = 12.6, LETTER = 6.3;
  const CELL_GAP = 12;

  // So "City & Community" and "City and Community" count as one journal.
  const key = (venue) => venue.toLowerCase().replace(/&/g, 'and').replace(/^the /, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  /* Roughly how many lines a name needs in a block this many pixels wide, up to three. */
  function linesFor(name, width) {
    const most = Math.max(6, Math.floor((width - 12) / LETTER));
    let lines = 1, used = 0;
    for (const word of name.split(' ')) {
      if (used && used + 1 + word.length > most) { lines++; used = 0; }
      used += (used ? 1 : 0) + word.length;
    }
    return Math.min(3, lines);
  }

  /* Lays papers out in rows, returning their spots relative to the block's top-left corner. */
  function shape(papers, w, head) {
    const rows = [[]];
    let used = CELL_GAP / 2;
    for (const n of papers) {
      if (rows[rows.length - 1].length && used + n.w + CELL_GAP / 2 > w) { rows.push([]); used = CELL_GAP / 2; }
      rows[rows.length - 1].push(n); used += n.w + CELL_GAP;
    }
    const spots = [];
    let y = head;
    for (const row of rows) {
      const h = Math.max(...row.map((n) => n.h));
      let x = CELL_GAP / 2;
      for (const n of row) { spots.push([n.id, x + n.w / 2, y + h / 2]); x += n.w + CELL_GAP; }
      y += h + CELL_GAP;
    }
    return { w, h: y, spots };
  }

  /* `width` and `height` are the space on screen. Picks the biggest tiles that still fit. */
  function journalLayout(nodes, { width = 1000, height = 700 } = {}) {
    const groups = new Map();
    for (const n of nodes) {
      if (n.isSeed) continue;
      const k = key(n.venue || '');
      if (!groups.has(k)) groups.set(k, { name: n.venue || 'No journal listed', papers: [] });
      groups.get(k).papers.push(n);
    }
    const newestFirst = (a, b) => (b.year || 0) - (a.year || 0) || b.citations - a.citations || a.id.localeCompare(b.id);
    for (const g of groups.values()) g.papers.sort(newestFirst);
    const all = [...groups.values()];
    const shared = all.filter((g) => g.papers.length > 1).sort((a, b) => b.papers.length - a.papers.length || a.name.localeCompare(b.name));
    const single = all.filter((g) => g.papers.length === 1).map((g) => g.papers[0]).sort(newestFirst);

    // An odd number of columns, so the article can sit in the middle one.
    let columns = Math.max(3, Math.floor((width + GAP) / (COLUMN + GAP)));
    if (columns % 2 === 0) columns--;
    columns = Math.min(columns, Math.max(3, shared.length + 1 + (shared.length % 2)));
    const column = Math.min(190, (width - GAP * (columns - 1)) / columns);

    let made;
    for (let k = 0.5; k > 0.03; k *= 0.94) {
      made = pack(nodes.filter((n) => n.isSeed), shared, single, k, columns, column);
      if (made.tall * k <= height) break;
    }
    return { places: made.places, blocks: made.blocks };
  }

  function pack(seeds, shared, single, k, columns, column) {
    const col = column / k, gap = GAP / k, middle = (columns - 1) / 2;
    const left = (c) => (c - columns / 2) * (col + gap) + gap / 2;
    // Articles at the centre stand in a row across the middle.
    const places = new Map(), blocks = [], seed = seeds[0], step = Math.max(seed.w + CELL_GAP, 132 / k);
    seeds.forEach((n, i) => places.set(n.id, [(i - (seeds.length - 1) / 2) * step, 0]));
    // How far each column is filled, above and below the middle.
    const up = new Array(columns).fill(gap / 2), down = new Array(columns).fill(gap / 2);
    const reach = ((seeds.length - 1) * step + seed.w) / 2;
    for (let c = 0; c < columns; c++) {
      if (c !== middle && (left(c) > reach || left(c) + col < -reach)) continue;
      up[c] = seed.h / 2 + gap; down[c] = seed.h / 2 + gap + 16 / k; // room for the article's label
    }
    const settle = (name, papers, x, y, made, head) => {
      blocks.push({ name, x, y, w: made.w, h: made.h, head, ids: papers.map((n) => n.id) });
      for (const [id, dx, dy] of made.spots) places.set(id, [x + dx, y + dy]);
    };

    for (const { name, papers } of shared) {
      // Bigger journals get more columns, so blocks stay wider than they are tall.
      const cell = papers.reduce((t, n) => t + n.w, 0) / papers.length + CELL_GAP;
      const span = Math.max(1, Math.min(3, columns, Math.round((Math.sqrt(papers.length * 1.7) * cell) / col)));
      const w = span * col + (span - 1) * gap;
      const head = (linesFor(`${name} (${papers.length})`, w * k) * LINE + 5) / k;
      const made = shape(papers, w, head);
      let best = null;
      for (let c = 0; c + span <= columns; c++) {
        const across = Math.abs(c + (span - 1) / 2 - middle) * (col + gap);
        for (const side of [up, down]) {
          const from = Math.max(...side.slice(c, c + span));
          const waste = side.slice(c, c + span).reduce((t, v) => t + from - v, 0);
          const cost = from + made.h / 2 + across * 0.45 + waste * 0.5;
          if (!best || cost < best.cost - 1e-6) best = { cost, c, side, from };
        }
      }
      const { c, side, from } = best;
      settle(name, papers, left(c), side === up ? -from - made.h : from, made, head);
      for (let i = c; i < c + span; i++) side[i] = from + made.h + gap;
    }

    // Journals with a single paper share one block along the bottom.
    let foot = Math.max(...down);
    if (single.length) {
      const w = columns * col + (columns - 1) * gap, head = (LINE + 5) / k;
      const made = shape(single, w, head);
      settle(shared.length ? 'Journals with one paper here' : 'One paper from each journal', single, left(0), foot, made, head);
      foot += made.h;
    }
    return { places, blocks, tall: Math.max(...up) + foot };
  }

  root.journals = { journalLayout, linesFor };
  if (typeof module !== 'undefined') module.exports = { journalLayout, linesFor };
})(typeof window !== 'undefined' ? window : globalThis);
