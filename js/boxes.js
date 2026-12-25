/* Works out where tiles go when papers are boxed up with the ones citing them. A box is
   { hub, ids, pins }: the paper cited, the papers citing it, and where in the box (measured from
   the hub) any that were dragged should stay. Pure geometry; no drawing here. */
(function (root) {
  const GAP = 9;    // between tiles
  const MARGIN = 26; // kept clear around a box for its boundary

  /* Remembers where tiles are, and finds free spots among them. */
  function board(reach) {
    const CELL = 120, cells = new Map(), key = (i, j) => i * 100003 + j;
    const clear = (n, x, y, margin = 0) => {
      const far = reach + margin;
      for (let i = Math.floor((x - far) / CELL); i <= Math.floor((x + far) / CELL); i++) {
        for (let j = Math.floor((y - far) / CELL); j <= Math.floor((y + far) / CELL); j++) {
          for (const o of cells.get(key(i, j)) || []) {
            if (Math.abs(o.x - x) < (o.w + n.w) / 2 + GAP + margin && Math.abs(o.y - y) < (o.h + n.h) / 2 + GAP + margin) return false;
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
    return { clear, put };
  }

  /* The spot nearest to (x, y) that `ok` accepts, looking in widening circles. */
  function nearest(x, y, step, ok) {
    for (let r = 0; r < 12000; r += step) {
      const tries = r ? Math.ceil((Math.PI * 2 * r) / (step * 1.4)) : 1;
      for (let i = 0; i < tries; i++) {
        const a = (i / tries) * Math.PI * 2 + r, px = x + r * Math.cos(a), py = y + r * Math.sin(a);
        if (ok(px, py)) return [px, py];
      }
    }
    return [x, y];
  }

  /* Where a box's name goes: centred above its own tiles, clear of its boundary. */
  function nameSpot(tiles, name) {
    const left = Math.min(...tiles.map((t) => t.x - t.w / 2)), right = Math.max(...tiles.map((t) => t.x + t.w / 2));
    return { x: (left + right) / 2, y: Math.min(...tiles.map((t) => t.y - t.h / 2)) - 30 - name.h / 2 };
  }

  /* `at` says where each tile is now. Returns where each should go: boxes packed together, papers
     in two boxes between them, and everything else left alone unless a box needs its place. `loose`
     are papers coming out of a box, which must also fit in among the ones already there. */
  function boxLayout(nodes, at, boxes, allowed = () => true, loose = new Set()) {
    const byId = new Map(nodes.map((n) => [n.id, n])), reach = Math.max(...nodes.map((n) => Math.max(n.w, n.h)), ...boxes.map((b) => (b.name ? b.name.w : 0))) + GAP;
    const places = new Map(), boxed = board(reach), all = board(reach);
    const place = (n, x, y, inBox) => { if (n.id) places.set(n.id, [x, y]); all.put(n, x, y); if (inBox) boxed.put(n, x, y); };
    for (const n of nodes) if (n.isSeed) place(n, ...at.get(n.id), false);

    const hubs = new Set(boxes.map((b) => b.hub)), within = new Map();
    for (const b of boxes) for (const id of b.ids) within.set(id, [...(within.get(id) || []), b]);
    const shared = [];
    for (const b of boxes) {
      const hub = byId.get(b.hub), own = board(reach), spots = [[hub, 0, 0]];
      own.put(hub, 0, 0);
      const mine = b.ids.filter((id) => !hubs.has(id)).map((id) => byId.get(id));
      shared.push(...mine.filter((n) => within.get(n.id).length > 1 && within.get(n.id)[0] === b));
      const pin = (n) => b.pins && b.pins.get(n.id);
      const only = mine.filter((n) => within.get(n.id).length === 1).sort((p, q) => !!pin(q) - !!pin(p) || q.w - p.w || p.id.localeCompare(q.id));
      for (const n of only) {
        const [x, y] = nearest(...(pin(n) || [0, 0]), 9, (px, py) => own.clear(n, px, py));
        own.put(n, x, y); spots.push([n, x, y]);
      }
      if (b.name) {
        const { x, y } = nameSpot(spots.map(([n, x, y]) => ({ x, y, w: n.w, h: n.h })), b.name);
        spots.push([b.name, x, y]);
      }
      // The whole box goes as near as it can to where the cited paper was.
      const [cx, cy] = nearest(...at.get(b.hub), 22, (px, py) => spots.every(([n, x, y]) => allowed(n, px + x, py + y) && boxed.clear(n, px + x, py + y, MARGIN * 2)));
      for (const [n, x, y] of spots) place(n, cx + x, cy + y, true);
    }
    const spare = boxes.some((b) => b.name) ? 18 : 0; // room for a patch of colour round each
    for (const n of shared) {
      const list = within.get(n.id), pinned = list.find((b) => b.pins && b.pins.get(n.id));
      const middle = [0, 1].map((k) => list.reduce((t, b) => t + places.get(b.hub)[k], 0) / list.length);
      const from = pinned ? [0, 1].map((k) => places.get(pinned.hub)[k] + pinned.pins.get(n.id)[k]) : middle;
      place(n, ...nearest(...from, 12, (px, py) => allowed(n, px, py) && boxed.clear(n, px, py, spare)), true);
    }

    // The boundary reaches along the line to any paper that isn't packed round its hub, so keep that clear too.
    for (const b of boxes) for (const id of b.ids) {
      if (!hubs.has(id) && within.get(id).length === 1) continue;
      const [hx, hy] = places.get(b.hub), [x, y] = places.get(id), steps = Math.ceil(Math.hypot(x - hx, y - hy) / 18);
      for (let i = 1; i < steps; i++) boxed.put({ w: 2, h: 2 }, hx + ((x - hx) * i) / steps, hy + ((y - hy) * i) / steps);
    }

    const rest = nodes.filter((n) => !n.isSeed && !places.has(n.id)), moving = [];
    for (const n of rest) {
      const [x, y] = at.get(n.id);
      if (!loose.has(n.id) && boxed.clear(n, x, y, MARGIN)) place(n, x, y, false); else moving.push(n);
    }
    // Those whose own spot is still free take it before the others go looking for one.
    const free = (n) => { const [x, y] = at.get(n.id); return allowed(n, x, y) && all.clear(n, x, y, -4) && boxed.clear(n, x, y, MARGIN); };
    const stuck = moving.filter((n) => !loose.has(n.id) || !free(n) || place(n, ...at.get(n.id), false));
    for (const n of stuck) place(n, ...nearest(...at.get(n.id), 14, (px, py) => allowed(n, px, py) && all.clear(n, px, py) && boxed.clear(n, px, py, MARGIN)), false);
    return places;
  }

  root.boxes = { boxLayout, board, nameSpot };
  if (typeof module !== 'undefined') module.exports = { boxLayout, board, nameSpot };
})(typeof window !== 'undefined' ? window : globalThis);
