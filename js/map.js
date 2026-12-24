/* Draws the network of article tiles on a canvas. Knows nothing about where the data came from. */
(function (root) {
  const { shortCite } = root.network;
  const { PAGE_W, PAGE_H, drawTile } = root.tile;
  const PREVIEW_BELOW = 190; // tiles narrower than this on screen get a readable copy on hover
  const PREVIEW_W = 250, CITING_MIN_W = 118; // screen widths of those copies

  /* Pushes overlapping rectangles apart along whichever axis needs the smaller move. */
  function separate(gap, which = () => true) {
    let nodes;
    function force() {
      for (let pass = 0, clash = true; clash && pass < 6; pass++) {
        clash = false;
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
            const aHeld = a.fx != null, bHeld = b.fx != null;
            if (aHeld && bHeld) continue;
            clash = true;
            if (aHeld) b[axis] += push * 2; else if (bHeld) a[axis] -= push * 2;
            else { a[axis] -= push; b[axis] += push; }
          }
        }
      }
    }
    force.initialize = (n) => { nodes = n.filter(which); };
    return force;
  }

  function createMap(canvas, { onSelect, onHover, onArrange, topSpace }) {
    const ctx = canvas.getContext('2d');
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let nodes = [], links = [], seen = [], seenLinks = [], seed = null, byId = new Map();
    let layout = 'network', selected = null, hovered = null, matches = null;
    let transform = d3.zoomIdentity, width = 0, height = 0, theme = {}, touched = false;
    let years = [2000, 2020], columns = [], bands = [], colour = null, labelOrder = [], queued = false;
    let dragged = null, returning = false, views = {};

    /* Where every tile sits in the network view, kept per article for the session.
       `arranged` means the person has moved something, so the layout is theirs to keep. */
    const records = new Map();
    let rec = null;
    const storeKey = (id) => 'citation-map:' + id;

    function recordFor(id) {
      if (!records.has(id)) {
        const r = { places: new Map(), arranged: false, settled: false, band: null, wide: 1 };
        try {
          const kept = JSON.parse(sessionStorage.getItem(storeKey(id)));
          if (kept) Object.assign(r, { arranged: true, settled: true, band: kept.band, wide: kept.wide, places: new Map(kept.places) });
        } catch { /* storage blocked or unreadable: start fresh */ }
        records.set(id, r);
      }
      return records.get(id);
    }

    /* Notes the current places. Skipped while tiles are still travelling back from the timeline. */
    function remember() {
      if (!rec || layout !== 'network' || returning || !nodes.length || nodes[0].x == null) return;
      const resting = !rec.arranged || sim.alpha() < 0.05;
      // Papers still finding a place around someone's layout aren't noted until they've stopped.
      for (const n of nodes) if (resting || !n.arriving) rec.places.set(n.id, [Math.round(n.x * 10) / 10, Math.round(n.y * 10) / 10, n.layer]);
      if (sim.alpha() < 0.05) rec.settled = true;
      if (!rec.arranged) return;
      try { sessionStorage.setItem(storeKey(seed.id), JSON.stringify({ band: rec.band, wide: rec.wide, places: [...rec.places] })); } catch { /* still kept in memory */ }
    }

    const sim = d3.forceSimulation().stop().on('tick', () => { if (!touched) fit(false); draw(); }).on('end', finish);

    function finish() {
      if (returning) { for (const n of nodes) [n.x, n.y] = n.home; returning = false; }
      if (layout === 'network') { for (const n of nodes) if (!n.isSeed) n.fx = n.fy = null; }
      remember(); draw();
    }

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

    function clearForces() {
      for (const name of ['link', 'charge', 'x', 'y', 'home', 'separate', 'ring']) sim.force(name, null);
    }
    function glideTo(place) {
      clearForces();
      sim.force('x', d3.forceX((d) => place(d)[0]).strength(0.3)).force('y', d3.forceY((d) => place(d)[1]).strength(0.3));
    }
    function run() {
      sim.alpha(1);
      if (calm.matches) { sim.stop(); for (let i = 0; i < 300; i++) sim.tick(); finish(); if (!touched) fit(false); draw(); } else sim.restart();
    }

    function applyForces() {
      returning = false;
      sim.alphaTarget(0).stop();
      clearForces(); // the last layout's forces may point at places these tiles don't have
      for (const n of nodes) n.fx = n.fy = null;
      if (layout === 'network') arrangeNetwork(); else { placeByYear(); sim.nodes(nodes); glideTo((d) => [d.tx, d.ty]); }
      run();
    }

    function arrangeNetwork() {
      const deepest = d3.max(nodes, (n) => n.layer);
      const keep = rec.arranged || rec.settled;
      // Stretch the cloud to the shape of the window, so tiles use the space. A kept layout keeps its shape.
      const wide = keep ? rec.wide : Math.max(0.6, Math.min(1.6, Math.sqrt((width || 1) / (height || 1))));
      rec.wide = wide;
      const place = (n) => { const p = rec.places.get(n.id); return p && p[2] === n.layer ? p.slice(0, 2) : null; };
      const core = nodes.filter((n) => n.layer < 2);
      for (const n of core) n.home = place(n);
      const added = core.filter((n) => !n.home);
      // The outer rings move when layer 1 grows, so their old places no longer apply.
      if (added.length) for (const [id, p] of rec.places) if (p[2] > 1) rec.places.delete(id);
      for (const n of nodes) { if (n.layer > 1) n.home = place(n); n.arriving = !n.home; }

      const reach = Math.sqrt((d3.sum(core, (n) => (n.w + 16) * (n.h + 16)) * 1.75) / Math.PI);
      if (!keep || !rec.band || (added.length && !rec.arranged)) rec.band = { layer: 1, a: reach * wide + 45, b: reach / wide + 60 };
      else if (added.length) {
        // Papers added to a layout someone has made go in rows around it.
        const r = d3.quantile(core.filter((n) => n.home), 0.97, (n) => Math.hypot((Math.abs(n.home[0]) + n.w / 2) / wide, (Math.abs(n.home[1]) + n.h / 2) * wide)) || reach;
        rec.band = { layer: 1, ...placeRows(added, { a: r * wide, b: r / wide }) };
      }
      bands = [rec.band];
      for (let layer = 2; layer <= deepest; layer++) {
        const inside = bands[bands.length - 1];
        bands.push({ layer, ...placeRows(nodes.filter((n) => n.layer === layer), inside) });
      }

      if (keep && !nodes.some((n) => n.arriving)) { // everything has a place: go back to it
        returning = true;
        for (const n of nodes) if (n.x == null) [n.x, n.y] = n.home;
        sim.nodes(nodes);
        return glideTo((d) => d.home);
      }
      if (rec.arranged) {
        for (const n of nodes) {
          if (n.arriving) { n.home = [n.tx, n.ty]; n.x = n.tx; n.y = n.ty; } else { [n.x, n.y] = n.home; [n.fx, n.fy] = n.home; }
        }
        sim.nodes(nodes);
        return makeRoom();
      }

      for (const n of nodes) {
        if (n.home) [n.x, n.y] = n.home;
        else if (n.layer > 1) { n.x = n.tx * 0.9; n.y = n.ty * 0.9; }
      }
      seed.fx = 0; seed.fy = 0;
      sim.nodes(nodes);
      const degree = (l) => Math.min(l.source.links, l.target.links) || 1;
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
      clearForces();
      sim.force('link', d3.forceLink(links.filter((l) => !l.spoke && l.source.layer < 2 && l.target.layer < 2)).id((d) => d.id).distance(95).strength((l) => 0.22 / degree(l)))
        .force('charge', d3.forceManyBody().strength((d) => (d.isSeed ? -900 : d.layer > 1 ? 0 : -160)).distanceMax(700))
        .force('x', d3.forceX(0).strength(0.03)).force('y', d3.forceY(0).strength(0.04))
        .force('separate', separate(11, (d) => d.layer < 2)).force('ring', ring);
    }

    /* Tiles rest at home, but give way to any that are being held in place. */
    function makeRoom() {
      clearForces();
      sim.force('home', (alpha) => {
        const pull = 0.1 * Math.min(1, alpha / 0.2);
        for (const m of nodes) {
          if (m.fx != null) continue;
          m.x += (m.home[0] - m.x) * pull; m.y += (m.home[1] - m.y) * pull;
          m.vx = m.vy = 0;
        }
      }).force('separate', separate(8, (d) => !d.hidden));
    }

    /* Dragging. Tiles in the way are pushed aside and drift back once there's room;
       papers linked to the dragged one lean after it. */
    function startDrag(n) {
      if (returning) finish();
      sim.stop();
      dragged = n; hovered = n; touched = true;
      onHover(null); canvas.style.cursor = 'grabbing';
      for (const m of nodes) { m.home = [m.x, m.y]; m.vx = m.vy = 0; m.fx = m.fy = null; m.arriving = false; }
      n.fx = n.x; n.fy = n.y;
      if (!rec.arranged) { rec.arranged = true; onArrange(true); }
      makeRoom();
      sim.alpha(0.3).alphaTarget(0.3).restart();
    }
    function moveDrag(x, y) {
      const n = dragged, dx = x - n.fx, dy = y - n.fy;
      n.fx = n.x = x; n.fy = n.y = y;
      if (!n.isSeed) {
        for (const id of n.neighbours) {
          const m = byId.get(id);
          if (!m.isSeed) { m.home[0] += dx * 0.3; m.home[1] += dy * 0.3; }
        }
      }
      draw();
    }
    function endDrag() {
      dragged.home = [dragged.x, dragged.y]; // stays held where it was dropped until the rest settle
      dragged = null; canvas.style.cursor = 'pointer';
      sim.alphaTarget(0);
      remember(); draw();
    }

    /* Sets places for a group of papers: rows of evenly spaced tiles around whatever is inside,
       in the order that keeps each paper as near as possible to the ones it cites. */
    function placeRows(list, inside) {
      if (!list.length) return { a: inside.a + 60, b: inside.b + 60 };
      const group = new Set(list);
      const at = (n) => (n.layer > 1 ? (n.home || [n.tx, n.ty]) : n.home || [n.x || 0, n.y || 0]);
      for (const n of list) {
        const cited = n.references.map((r) => byId.get(r)).filter((r) => r && !r.isSeed && !group.has(r) && r.layer <= list[0].layer);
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
        });
      }
      const depth = 30 + rows.length * step;
      return { a: inside.a + depth, b: inside.b + depth };
    }

    /* One block of tiles per year, the most cited nearest the middle. Papers with no date go last. */
    function placeByYear() {
      const groups = d3.groups(seen, (n) => n.year || Infinity).sort((a, b) => a[0] - b[0]);
      for (const n of nodes) if (n.hidden) { n.tx = n.x || 0; n.ty = n.y || 0; }
      const cell = d3.max(seen, (n) => n.w) + 10, gapY = 12, gutter = 34;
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
      if (nodes.length) remember();
      const old = byId;
      views = {};
      ({ nodes, byId } = net);
      seed = nodes.find((n) => n.isSeed);
      rec = recordFor(seed.id);
      onArrange(rec.arranged);
      for (const n of nodes) {
        n.w = n.isSeed ? (net.nodes.some((m) => m.layer > 1) ? 130 : 104) : 46 + Math.min(38, Math.sqrt(n.citations) * 1.05);
        n.h = (n.w * PAGE_H) / PAGE_W;
        const o = old.get(n.id);
        if (o && o.x != null) { n.x = o.x; n.y = o.y; } else { delete n.x; delete n.y; }
      }
      links = net.links.map((l) => ({ ...l, source: byId.get(l.source), target: byId.get(l.target) }));
      listSeen();
      tidied = new Set(seen);
      const ys = nodes.map((n) => n.year).filter(Boolean);
      years = ys.length ? d3.extent(ys) : [2000, 2020];
      if (years[0] === years[1]) years = [years[0] - 1, years[1] + 1];
      labelOrder = [...nodes].sort((a, b) => b.isSeed - a.isSeed || b.citations - a.citations);
      selected = hovered = matches = dragged = null; touched = false;
      readTheme(); resize(); applyForces();
      return years;
    }

    function listSeen() {
      seen = nodes.filter((n) => !n.hidden);
      seenLinks = links.filter((l) => !l.source.hidden && !l.target.hidden);
    }

    /* Call after changing `hidden` on any papers. While a slider is moving (`settled` false) tiles
       only appear and disappear; once it stops, the view tidies itself around what's left. */
    let tidied = new Set();
    function updateHidden(settled) {
      listSeen();
      if (hovered && hovered.hidden) { hovered = null; onHover(null); }
      if (!settled) return draw();
      const back = new Set(seen.filter((n) => !tidied.has(n)));
      tidied = new Set(seen);
      if (layout === 'timeline') return applyForces();
      if (back.size && rec.arranged) {
        // Something may have been dragged into a returning paper's place, so let it find room beside it.
        if (returning) finish();
        for (const n of nodes) {
          n.home = [n.x, n.y]; n.vx = n.vy = 0;
          if (back.has(n)) n.fx = n.fy = null; else [n.fx, n.fy] = n.home;
        }
        makeRoom();
        run();
      }
      if (!touched) fit(true);
      draw();
    }

    function fit(animate) {
      if (!nodes.length || nodes[0].x == null || !width) return;
      const x0 = d3.min(seen, (n) => n.x - n.w / 2), x1 = d3.max(seen, (n) => n.x + n.w / 2);
      const y0 = d3.min(seen, (n) => n.y - n.h / 2), y1 = d3.max(seen, (n) => n.y + n.h / 2);
      const top = topSpace() + 32, bottom = 66, side = 24;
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
      const on = (n) => (matches && !n.isSeed && !matches.has(n.id) ? false : !focus || n === focus || focus.neighbours.has(n.id) || dragged);

      if (layout === 'timeline') paintYears(); else if (bands.length > 1) paintRings();

      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(k, k);

      const stroke = (list, style, alpha, w) => {
        ctx.beginPath();
        for (const l of list) { ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); }
        ctx.strokeStyle = style; ctx.globalAlpha = alpha; ctx.lineWidth = w / k; ctx.stroke(); ctx.globalAlpha = 1;
      };
      const dim = (focus && !dragged) || matches ? 0.3 : 1;
      stroke(seenLinks.filter((l) => l.spoke), theme.edge, 0.35 * dim, 0.7);
      const between = seenLinks.filter((l) => !l.spoke);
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
      const front = seen.filter(on);
      if (front.length < seen.length) for (const n of seen) if (!on(n)) tile(n, 0.22);
      if (focus) stroke(seenLinks.filter((l) => l.source === focus || l.target === focus), theme.ink, focus.isSeed ? 0.25 : 0.8, 1.6);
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
        if (n.hidden || !on(n) || n.w * k > 62) continue;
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

    /* Finds room for `count` tiles in a grid around `taken`, as large as will fit. */
    function gridAround(taken, count) {
      const gap = 12;
      let best = [];
      for (let w = PREVIEW_W; w >= CITING_MIN_W; w -= 6) {
        const h = (w * PAGE_H) / PAGE_W;
        const cols = Math.floor((width - gap) / (w + gap)), rows = Math.floor((height - gap) / (h + gap));
        const padX = (width - cols * (w + gap) + gap) / 2, padY = (height - rows * (h + gap) + gap) / 2;
        const cells = [];
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = padX + c * (w + gap), y = padY + r * (h + gap);
            if (x < taken.x + taken.w + gap && x + w + gap > taken.x && y < taken.y + taken.h + gap && y + h + gap > taken.y) continue;
            cells.push({ x, y, w, h });
          }
        }
        if (cells.length > best.length) best = cells;
        if (cells.length >= count) return cells;
      }
      return best;
    }

    /* Draws a readable copy of `n`, and of every paper on the map that cites it if asked. */
    function preview(target, n, withCiting) {
      const dpr = window.devicePixelRatio || 1, c = target.getContext('2d');
      target.width = Math.round(width * dpr); target.height = Math.round(height * dpr);
      c.scale(dpr, dpr);

      const [cx, cy] = transform.apply([n.x, n.y]);
      const own = { w: n.w * transform.k, h: n.h * transform.k };
      const readable = own.w >= PREVIEW_BELOW; // zoomed in far enough to read where it is
      let main = { x: cx - own.w / 2, y: cy - own.h / 2, ...own };
      if (!readable) {
        const w = Math.min(PREVIEW_W, width * 0.6), h = (w * PAGE_H) / PAGE_W;
        const right = cx + own.w / 2 + 14;
        main = {
          x: right + w + 8 <= width ? right : Math.max(8, cx - own.w / 2 - 14 - w),
          y: Math.max(8, Math.min(cy - h / 3, height - h - 40)), w, h,
        };
      }
      const put = (p, box) => {
        c.save();
        c.shadowColor = 'rgba(8, 24, 40, 0.4)'; c.shadowBlur = 16 * dpr; c.shadowOffsetY = 4 * dpr;
        c.fillStyle = theme.page; c.fillRect(box.x, box.y, box.w, box.h);
        c.restore();
        c.save();
        c.translate(box.x, box.y); c.scale(box.w / PAGE_W, box.w / PAGE_W);
        drawTile(c, p, band(p), theme, box.w / PAGE_W);
        c.restore();
      };

      const citing = seenLinks.filter((l) => l.target === n).map((l) => l.source).sort((a, b) => b.citations - a.citations);
      let shown = 0;
      if (withCiting && citing.length) {
        const free = gridAround(main, citing.length);
        const placed = citing.slice(0, free.length).map((p) => {
          // Each goes in the free space nearest to where it sits on the map.
          const [px, py] = transform.apply([p.x, p.y]);
          const box = d3.least(free, (b) => Math.hypot(b.x + b.w / 2 - px, b.y + b.h / 2 - py));
          free.splice(free.indexOf(box), 1);
          return { p, box };
        });
        shown = placed.length;
        c.strokeStyle = theme.ink; c.lineWidth = 1.6; c.globalAlpha = 0.55;
        c.beginPath();
        for (const { box } of placed) { c.moveTo(box.x + box.w / 2, box.y + box.h / 2); c.lineTo(main.x + main.w / 2, main.y + main.h / 2); }
        c.stroke(); c.globalAlpha = 1;
        for (const { p, box } of placed) put(p, box);
      }
      if (!readable || shown) put(n, main);
      c.strokeStyle = n.isSeed ? theme.seed : theme.ink; c.lineWidth = 3;
      c.strokeRect(main.x - 1.5, main.y - 1.5, main.w + 3, main.h + 3);

      const total = citing.length;
      const text = !total ? 'Not cited by other papers here'
        : withCiting && shown < total ? `Cited by ${total} papers here, top ${shown} shown`
        : `Cited by ${total} ${total === 1 ? 'paper' : 'papers'} here`;
      c.font = '700 13px "Schibsted Grotesk", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      const tw = c.measureText(text).width + 20;
      const tx = Math.max(tw / 2 + 4, Math.min(width - tw / 2 - 4, main.x + main.w / 2)), ty = Math.min(height - 16, main.y + main.h + 16);
      c.fillStyle = theme.ink; c.beginPath(); c.roundRect(tx - tw / 2, ty - 13, tw, 26, 4); c.fill();
      c.fillStyle = theme.stage; c.fillText(text, tx, ty + 0.5);
    }

    function pick(px, py) {
      const [x, y] = transform.invert([px, py]);
      const slack = 3 / transform.k;
      const hits = seen.filter((n) => Math.abs(n.x - x) < n.w / 2 + slack && Math.abs(n.y - y) < n.h / 2 + slack);
      return d3.least(hits, (n) => Math.hypot(n.x - x, n.y - y)) || null;
    }
    function at(event) {
      const [px, py] = d3.pointer(event, canvas);
      return { node: pick(px, py), px, py };
    }

    // Attached before zoom, so pressing on a tile moves it and pressing on empty space moves the map.
    let from = null;
    d3.select(canvas).call(d3.drag().container(canvas).clickDistance(4)
      .filter((e) => layout === 'network' && !e.ctrlKey && !e.button)
      .subject((e) => {
        const n = pick(e.x, e.y);
        // On a touchscreen, tap a tile first, so swiping and pinching still move the map.
        if (!n || (e.sourceEvent.touches && n !== selected)) return null;
        const [x, y] = transform.apply([n.x, n.y]);
        return { x, y, node: n };
      })
      .on('start', (e) => { from = [e.x, e.y]; })
      .on('drag', (e) => {
        if (!dragged) {
          if (Math.hypot(e.x - from[0], e.y - from[1]) <= 4) return;
          startDrag(e.subject.node);
        }
        moveDrag(...transform.invert([e.x, e.y]));
      })
      .on('end', () => { if (dragged) endDrag(); }));

    const zoom = d3.zoom().scaleExtent([0.05, 8]).on('zoom', (e) => {
      transform = e.transform;
      if (e.sourceEvent) { touched = true; onHover(null); }
      draw();
    });
    d3.select(canvas).call(zoom).on('dblclick.zoom', null)
      .on('pointermove', (e) => {
        if (e.pointerType === 'touch' || e.buttons || dragged) return;
        const hit = at(e);
        if (hit.node !== hovered) { hovered = hit.node; canvas.style.cursor = hovered ? 'pointer' : ''; draw(); }
        onHover(hovered);
      })
      .on('pointerleave', () => { if (dragged) return; hovered = null; onHover(null); draw(); })
      .on('click', (e) => onSelect(at(e).node));

    new ResizeObserver(resize).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readTheme(); draw(); });
    if (document.fonts) {
      Promise.all(['500 12px "Schibsted Grotesk"', '700 12px "Source Serif 4"'].map((f) => document.fonts.load(f, 'aż')))
        .then(() => { root.tile.reset(); draw(); }, () => {});
    }

    return {
      setData, fit: () => { touched = false; fit(true); },
      setLayout(l) {
        if (l === layout) return;
        if (dragged) endDrag();
        remember();
        views[layout] = { transform, touched };
        layout = l; hovered = null;
        const view = views[l];
        touched = !!(view && view.touched);
        if (!seed) return;
        if (touched) d3.select(canvas).call(zoom.transform, view.transform);
        applyForces();
      },
      reset() {
        try { sessionStorage.removeItem(storeKey(seed.id)); } catch { /* storage blocked */ }
        records.set(seed.id, { places: new Map(), arranged: false, settled: false, band: null, wide: 1 });
        rec = records.get(seed.id);
        views = {}; touched = false; onArrange(false);
        if (layout === 'network') { for (const n of nodes) { delete n.x; delete n.y; n.vx = n.vy = 0; } applyForces(); }
      },
      select(n) { selected = n; draw(); },
      updateHidden,
      highlight(ids) { matches = ids; draw(); },
      zoomBy(f) { touched = true; d3.select(canvas).call(zoom.scaleBy, f); },
      preview,
    };
  }

  root.createMap = createMap;
})(window);
