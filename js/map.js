/* Draws the network of article tiles on a canvas. Knows nothing about where the data came from. */
(function (root) {
  const { shortCite } = root.network;
  const { PAGE_W, PAGE_H, drawTile } = root.tile;
  const PREVIEW_BELOW = 190; // tiles narrower than this on screen get a readable preview on hover

  /* Pushes overlapping rectangles apart along whichever axis needs the smaller move. */
  function separate(gap) {
    let nodes;
    function force() {
      for (let pass = 0; pass < 6; pass++) {
        const row = [...nodes].sort((a, b) => a.x - b.x);
        const widest = d3.max(row, (n) => n.w);
        for (let i = 0; i < row.length; i++) {
          const a = row[i];
          for (let j = i + 1; j < row.length; j++) {
            const b = row[j];
            if (b.x - a.x > (a.w + widest) / 2 + gap) break;
            const dx = b.x - a.x, dy = b.y - a.y;
            const ox = (a.w + b.w) / 2 + gap - Math.abs(dx), oy = (a.h + b.h) / 2 + gap - Math.abs(dy);
            if (ox <= 0 || oy <= 0) continue;
            const axis = ox < oy ? 'x' : 'y';
            const push = (Math.min(ox, oy) / 2) * 0.7 * ((axis === 'x' ? dx : dy) < 0 ? -1 : 1);
            if (a.isSeed) b[axis] += push * 2; else if (b.isSeed) a[axis] -= push * 2;
            else { a[axis] -= push; b[axis] += push; }
          }
        }
      }
    }
    force.initialize = (n) => { nodes = n.filter((d) => d.layer < 2); };
    return force;
  }

  function createMap(canvas, { onSelect, onHover }) {
    const ctx = canvas.getContext('2d');
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let nodes = [], links = [], seed = null, byId = new Map();
    let layout = 'network', selected = null, hovered = null, matches = null;
    let transform = d3.zoomIdentity, width = 0, height = 0, theme = {}, touched = false;
    let years = [2000, 2020], columns = [], bands = [], colour = null, labelOrder = [], queued = false;

    const sim = d3.forceSimulation().stop().on('tick', () => { if (!touched) fit(false); draw(); });

    function readTheme() {
      const css = getComputedStyle(document.documentElement);
      for (const k of ['stage', 'ink', 'ink-soft', 'edge', 'edge-strong', 'seed', 'year-old', 'year-mid', 'year-new', 'page', 'page-ink', 'page-soft', 'page-line', 'page-edge']) theme[k] = css.getPropertyValue('--' + k).trim();
      colour = d3.scaleSequential(years, d3.piecewise(d3.interpolateLab, [theme['year-old'], theme['year-mid'], theme['year-new']])).clamp(true);
    }
    const band = (n) => (n.isSeed ? theme.seed : n.year ? colour(n.year) : theme['page-line']);

    function resize() {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      width = box.width; height = box.height;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      if (!touched) fit(false);
      draw();
    }

    function applyForces() {
      sim.nodes(nodes);
      for (const n of nodes) n.fx = n.fy = null;
      if (layout === 'network') {
        const core = nodes.filter((n) => n.layer < 2);
        const deepest = d3.max(nodes, (n) => n.layer);
        const area = d3.sum(core, (n) => (n.w + 16) * (n.h + 16));
        const reach = Math.sqrt((area * 1.75) / Math.PI);
        // Stretch the cloud to the shape of the window, so tiles use the space.
        const wide = Math.max(0.6, Math.min(1.6, Math.sqrt((width || 1) / (height || 1))));
        const degree = (l) => Math.min(l.source.links, l.target.links) || 1;
        bands = [{ layer: 1, a: reach * wide + 45, b: reach / wide + 60 }];
        for (let layer = 2; layer <= deepest; layer++) bands.push(placeRing(layer, bands[bands.length - 1]));
        seed.fx = 0; seed.fy = 0;
        const ring = (k) => {
          for (const n of nodes) {
            if (n.isSeed) continue;
            if (n.layer > 1) { n.x += (n.tx - n.x) * 0.12; n.y += (n.ty - n.y) * 0.12; n.vx = n.vy = 0; continue; }
            const ex = n.x / wide, ey = n.y * wide, r = Math.hypot(ex, ey) || 1;
            const aim = n.links ? Math.min(r, reach * (deepest > 1 ? 0.92 : 0.72)) : reach * 0.96;
            const pull = ((aim - r) / r) * (n.links ? 0.3 : 0.25) * k;
            n.vx += n.x * pull; n.vy += n.y * pull;
          }
        };
        sim.force('link', d3.forceLink(links.filter((l) => !l.spoke && l.source.layer < 2 && l.target.layer < 2)).id((d) => d.id).distance(95).strength((l) => 0.22 / degree(l)))
          .force('charge', d3.forceManyBody().strength((d) => (d.isSeed ? -900 : d.layer > 1 ? 0 : -160)).distanceMax(700))
          .force('x', d3.forceX(0).strength(0.03)).force('y', d3.forceY(0).strength(0.04))
          .force('separate', separate(11)).force('ring', ring);
      } else {
        placeByYear();
        sim.force('link', null).force('charge', null).force('ring', null).force('separate', null)
          .force('x', d3.forceX((d) => d.tx).strength(0.3)).force('y', d3.forceY((d) => d.ty).strength(0.3));
      }
      sim.alpha(1);
      if (calm.matches) { sim.stop(); for (let i = 0; i < 300; i++) sim.tick(); if (!touched) fit(false); draw(); } else sim.restart();
    }

    /* Sets places for an outer layer: rows of evenly spaced tiles around the layer inside it,
       in the order that keeps each paper as near as possible to the ones it cites. */
    function placeRing(layer, inside) {
      const list = nodes.filter((n) => n.layer === layer);
      const at = (n) => (n.layer > 1 ? [n.tx, n.ty] : [n.x || 0, n.y || 0]);
      for (const n of list) {
        const cited = n.references.map((r) => byId.get(r)).filter((r) => r && r.layer < layer && r.layer > 0);
        n.angle = cited.length ? Math.atan2(d3.sum(cited, (c) => at(c)[1]) * inside.a, d3.sum(cited, (c) => at(c)[0]) * inside.b) : 0;
      }
      list.sort((p, q) => p.angle - q.angle);
      const w = d3.max(list, (n) => n.w) || 60, h = (w * PAGE_H) / PAGE_W, step = h + 14;
      const rows = [];
      let room = 0;
      for (let d = 30 + h / 2; room < list.length; d += step) {
        // Tiles need more room where the ring runs vertically than where it runs flat.
        const a = inside.a + d, b = inside.b + d, sums = [0];
        for (let i = 0; i < 720; i++) {
          const t = ((i + 0.5) / 720) * 2 * Math.PI - Math.PI;
          sums.push(sums[i] + ((Math.abs(a * Math.sin(t)) / (w + 12) + Math.abs(b * Math.cos(t)) / (h + 12)) * 2 * Math.PI) / 720);
        }
        rows.push({ a, b, sums, room: Math.floor(sums[720]), list: [] });
        room += rows[rows.length - 1].room;
      }
      // Deal papers out across the rows in proportion to their room.
      for (const n of list) d3.least(rows, (r) => (r.list.length + 1) / r.room).list.push(n);
      for (const r of rows) {
        const angles = r.list.map((_, i) => d3.bisectLeft(r.sums, ((i + 0.5) / r.list.length) * r.sums[720]) / 720 * 2 * Math.PI - Math.PI);
        r.list.forEach((n, i) => {
          n.tx = r.a * Math.cos(angles[i]); n.ty = r.b * Math.sin(angles[i]);
          if (n.x == null) { n.x = n.tx * 0.9; n.y = n.ty * 0.9; }
        });
      }
      const depth = 30 + rows.length * step;
      return { layer, a: inside.a + depth, b: inside.b + depth };
    }

    /* One block of tiles per year, the most cited nearest the middle. Papers with no date go last. */
    function placeByYear() {
      const groups = d3.groups(nodes, (n) => n.year || Infinity).sort((a, b) => a[0] - b[0]);
      const cell = d3.max(nodes, (n) => n.w) + 10, gapY = 12, gutter = 34;
      const plan = (perRow) => {
        let x = 0, tallest = 0;
        const cols = groups.map(([year, list]) => {
          const across = Math.min(perRow, list.length);
          const w = across * cell;
          const rows = Math.ceil(list.length / across);
          tallest = Math.max(tallest, rows * 98);
          const col = { year, list, across, x: x + w / 2, w };
          x += w + gutter;
          return col;
        });
        return { cols, total: x - gutter, tallest };
      };
      const want = (width || 4) / (height || 3);
      const best = d3.least(d3.range(1, 9).map(plan), (p) => Math.abs(Math.log(p.total / p.tallest / want)));
      columns = best.cols;
      for (const c of columns) {
        c.x -= best.total / 2;
        c.list.sort((a, b) => b.isSeed - a.isSeed || b.citations - a.citations);
        let up = 0, down = 0;
        d3.range(0, c.list.length, c.across).forEach((start, r) => {
          const row = c.list.slice(start, start + c.across);
          const h = d3.max(row, (n) => n.h);
          let y = 0;
          if (r === 0) up = down = h / 2 + gapY / 2;
          else if (r % 2) { y = down + gapY / 2 + h / 2; down += h + gapY; } else { y = -(up + gapY / 2 + h / 2); up += h + gapY; }
          row.forEach((n, i) => { n.tx = c.x + (i - (row.length - 1) / 2) * cell; n.ty = y; });
        });
      }
    }

    function setData(net) {
      const old = byId;
      ({ nodes, byId } = net);
      seed = nodes.find((n) => n.isSeed);
      for (const n of nodes) {
        n.w = n.isSeed ? (net.nodes.some((m) => m.layer > 1) ? 130 : 104) : 46 + Math.min(38, Math.sqrt(n.citations) * 1.05);
        n.h = (n.w * PAGE_H) / PAGE_W;
        const o = old.get(n.id);
        if (o && o.x != null) { n.x = o.x; n.y = o.y; } else { delete n.x; delete n.y; }
      }
      links = net.links.map((l) => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) }));
      const ys = nodes.map((n) => n.year).filter(Boolean);
      years = ys.length ? d3.extent(ys) : [2000, 2020];
      if (years[0] === years[1]) years = [years[0] - 1, years[1] + 1];
      labelOrder = [...nodes].sort((a, b) => b.isSeed - a.isSeed || b.citations - a.citations);
      selected = hovered = matches = null; touched = false;
      readTheme(); resize(); applyForces();
      return years;
    }

    function fit(animate) {
      if (!nodes.length || nodes[0].x == null || !width) return;
      const x0 = d3.min(nodes, (n) => n.x - n.w / 2), x1 = d3.max(nodes, (n) => n.x + n.w / 2);
      const y0 = d3.min(nodes, (n) => n.y - n.h / 2), y1 = d3.max(nodes, (n) => n.y + n.h / 2);
      const top = width < 620 ? 118 : 72, bottom = 66, side = 24;
      const k = Math.min(2, (width - side * 2) / (x1 - x0 || 1), (height - top - bottom) / (y1 - y0 || 1));
      const t = d3.zoomIdentity.translate(width / 2, top + (height - top - bottom) / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
      const s = d3.select(canvas);
      (animate && !calm.matches ? s.transition().duration(350) : s).call(zoom.transform, t);
    }

    function draw() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; paint(); });
    }

    function paint() {
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (!nodes.length || nodes[0].x == null) return;
      const { k } = transform;
      const focus = hovered || selected;
      const on = (n) => (matches && !n.isSeed && !matches.has(n.id) ? false : !focus || n === focus || focus.neighbours.has(n.id));

      if (layout === 'timeline') paintYears(); else if (bands.length > 1) paintRings();

      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(k, k);

      const stroke = (list, style, alpha, w) => {
        ctx.beginPath();
        for (const l of list) { ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); }
        ctx.strokeStyle = style; ctx.globalAlpha = alpha; ctx.lineWidth = w / k; ctx.stroke(); ctx.globalAlpha = 1;
      };
      const dim = focus || matches ? 0.3 : 1;
      stroke(links.filter((l) => l.spoke), theme.edge, 0.35 * dim, 0.7);
      const between = links.filter((l) => !l.spoke);
      // The more lines there are, the fainter each one is.
      const faint = Math.min(0.8, 14 / Math.sqrt(between.length || 1)) * (layout === 'timeline' ? 0.55 : 1);
      stroke(between, theme['edge-strong'], faint * dim, 1.1);

      const [vx0, vy0] = transform.invert([0, 0]), [vx1, vy1] = transform.invert([width, height]);
      const tile = (n, alpha) => {
        if (n.x + n.w / 2 < vx0 || n.x - n.w / 2 > vx1 || n.y + n.h / 2 < vy0 || n.y - n.h / 2 > vy1) return;
        const s = n.w / PAGE_W;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(n.x - n.w / 2, n.y - n.h / 2); ctx.scale(s, s);
        drawTile(ctx, n, band(n), theme, s * k);
        if (n === selected || n.isSeed) {
          const o = 2.5 / (s * k);
          ctx.strokeStyle = n === selected ? theme.ink : theme.seed; ctx.lineWidth = o;
          ctx.strokeRect(-o / 2, -o / 2, PAGE_W + o, PAGE_H + o);
        }
        ctx.restore();
      };
      const front = nodes.filter(on);
      if (front.length < nodes.length) for (const n of nodes) if (!on(n)) tile(n, 0.22);
      if (focus) stroke(links.filter((l) => l.source === focus || l.target === focus), theme.ink, focus.isSeed ? 0.25 : 0.8, 1.6);
      for (const n of front) if (n !== focus) tile(n, 1);
      if (focus) tile(focus, 1);
      ctx.restore();
      paintLabels(focus, on, k);
      if (layout === 'network' && bands.length > 1) paintRingNames();
    }

    function paintRings() {
      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k);
      for (const b of [...bands].reverse()) {
        ctx.beginPath(); ctx.ellipse(0, 0, b.a, b.b, 0, 0, 7);
        ctx.fillStyle = theme.stage; ctx.fill();
        if (b.layer % 2) { ctx.globalAlpha = 0.2; ctx.fillStyle = theme.edge; ctx.fill(); ctx.globalAlpha = 1; }
        ctx.strokeStyle = theme.edge; ctx.lineWidth = 1 / transform.k; ctx.stroke();
      }
      ctx.restore();
    }

    function paintRingNames() {
      ctx.font = '700 12px "Schibsted Grotesk", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const b of bands) {
        const [x, y] = transform.apply([0, -b.b]);
        const text = `Layer ${b.layer}`, w = ctx.measureText(text).width + 14;
        ctx.fillStyle = theme.stage; ctx.strokeStyle = theme['edge-strong']; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect(x - w / 2, y - 10, w, 20, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = theme.ink; ctx.fillText(text, x, y + 0.5);
      }
    }

    function paintYears() {
      ctx.font = '12px "Schibsted Grotesk", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      let clear = -Infinity;
      columns.forEach((c, i) => {
        const x = transform.applyX(c.x), w = (c.w + 20) * transform.k;
        if (i % 2 === 0) { ctx.fillStyle = theme.edge; ctx.globalAlpha = 0.16; ctx.fillRect(x - w / 2, 0, w, height); ctx.globalAlpha = 1; }
        const text = c.year === Infinity ? 'No date' : String(c.year);
        const half = ctx.measureText(text).width / 2 + 5;
        if (x - half < clear) return;
        clear = x + half;
        ctx.fillStyle = theme['ink-soft']; ctx.fillText(text, x, height - 10);
      });
    }

    /* Short names under the most cited tiles, until the tiles are big enough to read. */
    function paintLabels(focus, on, k) {
      const placed = [];
      const first = focus ? [focus, ...labelOrder.filter((n) => n !== focus)] : labelOrder;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const n of first) {
        if (placed.length >= 10) break;
        if (!on(n) || n.w * k > 62) continue;
        const [cx, cy] = transform.apply([n.x, n.y]);
        if (cx < 0 || cx > width || cy < 0 || cy > height) continue;
        const strong = n === focus || n.isSeed;
        ctx.font = `${strong ? 700 : 500} 12px "Schibsted Grotesk", sans-serif`;
        const text = shortCite(n), w = ctx.measureText(text).width + 10;
        const x = Math.max(w / 2 + 2, Math.min(width - w / 2 - 2, cx)), y = cy + (n.h / 2) * k + 6;
        const box = [x - w / 2, y - 9, x + w / 2, y + 9];
        if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        placed.push(box);
        ctx.fillStyle = strong ? theme.ink : theme.stage; ctx.globalAlpha = strong ? 1 : 0.92;
        ctx.beginPath(); ctx.roundRect(box[0], box[1], w, 18, 3); ctx.fill(); ctx.globalAlpha = 1;
        ctx.fillStyle = strong ? theme.stage : theme.ink; ctx.fillText(text, x, y + 0.5);
      }
    }

    function at(event) {
      const [px, py] = d3.pointer(event, canvas);
      const [x, y] = transform.invert([px, py]);
      const slack = 3 / transform.k;
      const hits = nodes.filter((n) => Math.abs(n.x - x) < n.w / 2 + slack && Math.abs(n.y - y) < n.h / 2 + slack);
      return { node: d3.least(hits, (n) => Math.hypot(n.x - x, n.y - y)) || null, px, py };
    }

    const zoom = d3.zoom().scaleExtent([0.05, 8]).on('zoom', (e) => {
      transform = e.transform;
      if (e.sourceEvent) { touched = true; onHover(null); }
      draw();
    });
    d3.select(canvas).call(zoom).on('dblclick.zoom', null)
      .on('pointermove', (e) => {
        if (e.pointerType === 'touch' || e.buttons) return;
        const hit = at(e);
        if (hit.node !== hovered) { hovered = hit.node; canvas.style.cursor = hovered ? 'pointer' : ''; draw(); }
        onHover(hovered && hovered.w * transform.k < PREVIEW_BELOW ? hovered : null, hit.px, hit.py);
      })
      .on('pointerleave', () => { hovered = null; onHover(null); draw(); })
      .on('click', (e) => onSelect(at(e).node));

    new ResizeObserver(resize).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readTheme(); draw(); });
    if (document.fonts) {
      Promise.all(['500 12px "Schibsted Grotesk"', '700 12px "Source Serif 4"'].map((f) => document.fonts.load(f, 'aż')))
        .then(() => { root.tile.reset(); draw(); }, () => {});
    }

    return {
      setData, fit: () => { touched = false; fit(true); },
      setLayout(l) { layout = l; touched = false; if (seed) applyForces(); },
      select(n) { selected = n; draw(); },
      highlight(ids) { matches = ids; draw(); },
      zoomBy(f) { touched = true; d3.select(canvas).call(zoom.scaleBy, f); },
      /* Paints one tile into another canvas, for the hover preview. */
      preview(target, n, w) {
        const dpr = window.devicePixelRatio || 1, s = w / PAGE_W, c = target.getContext('2d');
        target.width = w * dpr; target.height = PAGE_H * s * dpr;
        target.style.width = w + 'px'; target.style.height = PAGE_H * s + 'px';
        c.scale(dpr * s, dpr * s);
        drawTile(c, n, band(n), theme, s);
      },
    };
  }

  root.createMap = createMap;
})(window);
