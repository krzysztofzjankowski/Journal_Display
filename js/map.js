/* Draws the network on a canvas. Knows nothing about where the data came from. */
(function (root) {
  const { shortCite } = root.network;

  function createMap(canvas, { onSelect, onHover }) {
    const ctx = canvas.getContext('2d');
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let nodes = [], links = [], seed = null, byId = new Map();
    let layout = 'network', selected = null, hovered = null, matches = null;
    let transform = d3.zoomIdentity, width = 0, height = 0, theme = {}, touched = false;
    let years = [2000, 2020], xYear = null, colour = null, labelOrder = [], queued = false;

    const radius = (n) => (n.isSeed ? 15 : 3.5 + Math.min(13, Math.sqrt(n.citations) * 0.42));
    const sim = d3.forceSimulation().stop().on('tick', () => { if (!touched) fit(false); draw(); });

    function readTheme() {
      const css = getComputedStyle(document.documentElement);
      for (const k of ['stage', 'ink', 'ink-soft', 'edge', 'edge-strong', 'seed', 'year-old', 'year-mid', 'year-new']) theme[k] = css.getPropertyValue('--' + k).trim();
      const ramp = d3.piecewise(d3.interpolateLab, [theme['year-old'], theme['year-mid'], theme['year-new']]);
      colour = d3.scaleSequential(years, ramp).clamp(true);
    }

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
      const n = nodes.length;
      const spread = Math.sqrt(n) * 24;
      sim.nodes(nodes).force('collide', d3.forceCollide((d) => radius(d) + 2).iterations(2));
      seed.fx = seed.fy = null;
      if (layout === 'network') {
        const degree = (l) => Math.min(l.source.links, l.target.links) || 1;
        seed.fx = 0; seed.fy = 0;
        sim.force('link', d3.forceLink(links.filter((l) => !l.spoke)).id((d) => d.id).distance(46).strength((l) => 0.5 / degree(l)))
          .force('charge', d3.forceManyBody().strength((d) => (d.isSeed ? -500 : -55)).distanceMax(500))
          .force('x', d3.forceX(0).strength(0.05)).force('y', d3.forceY(0).strength(0.07))
          .force('ring', d3.forceRadial((d) => (d.isSeed ? 0 : d.links ? spread * 0.45 : spread * 1.05)).strength((d) => (d.links ? 0.02 : 0.25)));
      } else {
        const w = Math.max(700, spread * 3);
        xYear = d3.scaleLinear(years, [-w / 2, w / 2]);
        const x = (d) => xYear(d.year || years[0]);
        seed.fx = x(seed); seed.fy = 0;
        sim.force('link', null).force('ring', null)
          .force('charge', null)
          // Height carries no meaning here; papers are spread out evenly so each stays readable.
          .force('x', d3.forceX(x).strength(0.9)).force('y', d3.forceY((d) => (d.isSeed ? 0 : (((d.index * 0.618034) % 1) - 0.5) * w * 0.6)).strength(0.15));
      }
      sim.alpha(1);
      if (calm.matches) { sim.stop(); for (let i = 0; i < 300; i++) sim.tick(); if (!touched) fit(false); draw(); } else sim.restart();
    }

    function setData(net) {
      const old = byId;
      ({ nodes, byId } = net);
      seed = nodes.find((n) => n.isSeed);
      for (const n of nodes) { const o = old.get(n.id); if (o && o.x != null) { n.x = o.x; n.y = o.y; } }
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
      const pad = 48;
      const [x0, x1] = [d3.min(nodes, (n) => n.x - radius(n)), d3.max(nodes, (n) => n.x + radius(n))];
      const [y0, y1] = [d3.min(nodes, (n) => n.y - radius(n)), d3.max(nodes, (n) => n.y + radius(n))];
      const k = Math.min(2, (width - pad * 2) / (x1 - x0 || 1), (height - pad * 2) / (y1 - y0 || 1));
      const t = d3.zoomIdentity.translate(width / 2, height / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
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
      const near = (n) => !focus || n === focus || focus.neighbours.has(n.id);
      const on = (n) => (matches && !n.isSeed && !matches.has(n.id) ? false : near(n));

      if (layout === 'timeline') paintYears();

      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(k, k);

      const stroke = (list, style, alpha, w) => {
        ctx.beginPath();
        for (const l of list) { ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); }
        ctx.strokeStyle = style; ctx.globalAlpha = alpha; ctx.lineWidth = w / k; ctx.stroke(); ctx.globalAlpha = 1;
      };
      const dim = focus || matches ? 0.25 : 1;
      stroke(links.filter((l) => l.spoke), theme.edge, 0.4 * dim, 0.7);
      stroke(links.filter((l) => !l.spoke), theme['edge-strong'], (links.length > 1500 ? 0.35 : 0.6) * dim, 0.9);
      if (focus) stroke(links.filter((l) => l.source === focus || l.target === focus), theme.ink, focus.isSeed ? 0.2 : 0.75, 1.3);

      for (const n of nodes) {
        const r = radius(n);
        ctx.globalAlpha = on(n) ? 1 : 0.14;
        ctx.beginPath(); ctx.arc(n.x, n.y, r + 1.5 / k, 0, 7); ctx.fillStyle = theme.stage; ctx.fill();
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 7);
        ctx.fillStyle = n.isSeed ? theme.seed : n.year ? colour(n.year) : theme.stage; ctx.fill();
        if (!n.isSeed && !n.year) { ctx.strokeStyle = theme['ink-soft']; ctx.lineWidth = 1 / k; ctx.stroke(); }
        if (n === selected) { ctx.beginPath(); ctx.arc(n.x, n.y, r + 4 / k, 0, 7); ctx.strokeStyle = theme.ink; ctx.lineWidth = 2 / k; ctx.stroke(); }
      }
      ctx.restore(); ctx.globalAlpha = 1;
      paintLabels(focus, on, k);
    }

    function paintYears() {
      ctx.font = '12px "Schibsted Grotesk", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      const span = (transform.k * (xYear.range()[1] - xYear.range()[0]));
      for (const y of xYear.ticks(Math.max(2, Math.min(years[1] - years[0], span / 80)))) {
        if (y % 1) continue;
        const x = transform.applyX(xYear(y));
        ctx.fillStyle = theme.edge; ctx.globalAlpha = 0.45; ctx.fillRect(Math.round(x), 0, 1, height - 26); ctx.globalAlpha = 1;
        ctx.fillStyle = theme['ink-soft']; ctx.fillText(String(y), x, height - 10);
      }
    }

    function paintLabels(focus, on, k) {
      const placed = [];
      const budget = Math.round(14 * Math.max(1, k * k));
      const first = focus ? [focus, ...labelOrder.filter((n) => n !== focus)] : labelOrder;
      ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
      for (const n of first) {
        if (placed.length >= budget) break;
        if (!on(n)) continue;
        const [cx, y0] = transform.apply([n.x, n.y]);
        if (cx < 0 || cx > width || y0 < -20 || y0 > height + 20) continue;
        const strong = n === focus || n.isSeed;
        ctx.font = `${strong ? 700 : 500} ${strong ? 13.5 : 12}px "Schibsted Grotesk", sans-serif`;
        const text = shortCite(n), w = ctx.measureText(text).width, x = Math.max(w / 2 + 6, Math.min(width - w / 2 - 6, cx)), y = y0 + radius(n) * k + 4;
        const box = [x - w / 2 - 4, y - 2, x + w / 2 + 4, y + 15];
        if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        placed.push(box);
        ctx.strokeStyle = theme.stage; ctx.lineWidth = 4; ctx.strokeText(text, x, y);
        ctx.fillStyle = theme.ink; ctx.fillText(text, x, y);
      }
    }

    function at(event) {
      const [px, py] = d3.pointer(event, canvas);
      const [x, y] = transform.invert([px, py]);
      let best = null, bestGap = 8 / transform.k;
      for (const n of nodes) {
        const gap = Math.hypot(n.x - x, n.y - y) - radius(n);
        if (gap < bestGap) { best = n; bestGap = gap; }
      }
      return { node: best, px, py };
    }

    const zoom = d3.zoom().scaleExtent([0.08, 8]).on('zoom', (e) => {
      transform = e.transform;
      if (e.sourceEvent) touched = true;
      draw();
    });
    d3.select(canvas).call(zoom).on('dblclick.zoom', null)
      .on('pointermove', (e) => {
        if (e.pointerType === 'touch' || e.buttons) return;
        const hit = at(e);
        if (hit.node !== hovered) { hovered = hit.node; canvas.style.cursor = hovered ? 'pointer' : ''; draw(); }
        onHover(hovered, hit.px, hit.py);
      })
      .on('pointerleave', () => { hovered = null; onHover(null); draw(); })
      .on('click', (e) => { const { node } = at(e); onSelect(node); });

    new ResizeObserver(resize).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readTheme(); draw(); });
    if (document.fonts) document.fonts.load('500 12px "Schibsted Grotesk"').then(draw, () => {});

    return {
      setData, fit: () => { touched = false; fit(true); },
      setLayout(l) { layout = l; touched = false; if (seed) applyForces(); },
      select(n) { selected = n; draw(); },
      highlight(ids) { matches = ids; draw(); },
      zoomBy(f) { touched = true; d3.select(canvas).call(zoom.scaleBy, f); },
    };
  }

  root.createMap = createMap;
})(window);
