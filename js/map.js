/* Draws the network of article tiles on a canvas. Knows nothing about where the data came from. */
(function (root) {
  const { shortCite } = root.network;
  const { ringLayout } = root.rings;
  const { journalLayout } = root.journals;
  const { clusterLayout } = root.clusters;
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

  /* A tile's width grows with how often the paper is cited: about 36 for none, 59 for 100, 98 for
     1,000 and 158 for 10,000. It rises more and more slowly, so one famous paper can't swamp the map. */
  const tileWidth = (citations) => 36 + 150 * (1 - Math.exp(-Math.sqrt(Math.max(0, citations)) / 60));

  function createMap(canvas, { onSelect, onHover, onArrange, onCentre, topSpace }) {
    const ctx = canvas.getContext('2d');
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let nodes = [], links = [], seen = [], seenLinks = [], seed = null, byId = new Map();
    let layout = 'network', grouped = false, clustered = false, clusterSize = 1, selected = null, hovered = null, matches = null;
    let transform = d3.zoomIdentity, width = 0, height = 0, theme = {}, touched = false;
    let years = [2000, 2020], columns = [], colour = null, labelOrder = [], queued = false;
    let dragged = null, gliding = false, views = {};

    /* Where every tile sits in the network view, kept per article for the session, separately for
       rings and journals.
       `arranged` means the person has moved something; `moved` holds the papers they moved.
       `mids` is how far out each year's ring was when its papers were last placed, and `angles`
       the direction each paper takes when every year is showing. */
    const records = new Map();
    let rec = null;
    const storeKey = (id) => 'citation-map-sized:' + id;
    const blank = () => ({ places: new Map(), moved: new Set(), rings: [], centre: 0, blocks: [], arranged: false, wide: 1, mids: new Map(), angles: null, centres: '' });

    const recordKey = () => seed.id + (grouped ? ':journals' : clustered ? ':clusters' : '');
    const mode = () => (layout === 'timeline' ? 'timeline' : grouped ? 'journals' : clustered ? 'clusters' : 'rings');
    const hasCentre = () => mode() === 'rings' || mode() === 'clusters'; // these draw the central circle

    function recordFor(id) {
      if (!records.has(id)) {
        const r = blank();
        try {
          const kept = JSON.parse(sessionStorage.getItem(storeKey(id)));
          if (kept) Object.assign(r, { arranged: true, wide: kept.wide, rings: kept.rings, centre: kept.centre || 0, centres: kept.centres || '', blocks: kept.blocks || [], moved: new Set(kept.moved), places: new Map(kept.places), mids: new Map(kept.mids || kept.rings.map((b) => [b.year, b.mid])) });
        } catch { /* storage blocked or unreadable: start fresh */ }
        records.set(id, r);
      }
      return records.get(id);
    }

    /* The network's rings are only for years with a paper showing. Papers from other years are out
       of the layout until their year comes back. */
    const yearOf = (n) => n.year || null;
    let ringYears = new Set();
    const yearsShowing = () => new Set(nodes.filter((n) => !n.hidden && !n.isSeed).map(yearOf));
    let clusterIds = new Set(); // the papers in the cluster layout: just those that were showing
    const inLayout = (n) => n.isSeed || (mode() === 'rings' ? ringYears.has(yearOf(n)) : mode() === 'clusters' ? clusterIds.has(n.id) : true);

    /* Notes the current places, or where tiles are heading if they're on their way. */
    function remember() {
      if (!rec || layout !== 'network' || !nodes.length || nodes[0].x == null) return;
      for (const n of nodes) {
        if (n === visitor) continue; // its new place isn't settled yet
        if (!inLayout(n)) continue; // keeps the place it had when its year was last showing
        const [x, y] = gliding ? n.goal : [n.x, n.y];
        rec.places.set(n.id, [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
      }
      if (!rec.arranged) return;
      try { sessionStorage.setItem(storeKey(recordKey()), JSON.stringify({ wide: rec.wide, rings: rec.rings, centre: rec.centre, centres: rec.centres, blocks: rec.blocks, moved: [...rec.moved], places: [...rec.places], mids: [...rec.mids] })); } catch { /* still kept in memory */ }
    }

    const sim = d3.forceSimulation().stop().on('tick', draw).on('end', finish);

    function finish() {
      if (gliding) { for (const n of nodes) [n.x, n.y] = n.goal; gliding = false; }
      for (const n of nodes) n.fx = n.fy = null;
      remember(); draw();
    }

    function readTheme() {
      const css = getComputedStyle(document.documentElement);
      for (const k of ['stage', 'ink', 'ink-soft', 'edge', 'edge-strong', 'seed', 'year-old', 'year-mid', 'year-new', 'page', 'page-ink', 'page-soft', 'page-line', 'page-edge', 'layer-2', 'layer-3', 'cluster-1', 'cluster-2', 'cluster-3', 'cluster-4', 'cluster-5', 'cluster-6']) theme[k] = css.getPropertyValue('--' + k).trim();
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
      for (const name of ['x', 'y', 'home', 'separate']) sim.force(name, null);
    }
    /* Sends every tile to its `goal`. */
    function glide() {
      gliding = true;
      clearForces();
      sim.force('x', d3.forceX((d) => d.goal[0]).strength(0.3)).force('y', d3.forceY((d) => d.goal[1]).strength(0.3));
    }
    function run(animate = true) {
      if (!touched) fit(animate);
      sim.alpha(1);
      if (calm.matches) { sim.stop(); for (let i = 0; i < 300; i++) sim.tick(); finish(); } else sim.restart();
    }

    function applyForces() {
      const firstTime = nodes.every((n) => n.x == null);
      gliding = false;
      sim.alphaTarget(0).stop();
      clearForces(); // the last layout's forces may point at places these tiles don't have
      for (const n of nodes) { n.fx = n.fy = null; n.vx = n.vy = 0; }
      listSeen();
      if (layout === 'network') { arrangeNetwork(); listSeen(); } else {
        placeByYear();
        for (const n of nodes) { n.goal = [n.tx, n.ty]; if (n.x == null) [n.x, n.y] = n.goal; }
        sim.nodes(nodes);
        glide();
      }
      run(!firstTime);
    }

    /* Which articles are at the centre, so a layout made for a different set is redone. */
    const centresNow = () => nodes.filter((n) => n.isSeed).map((n) => n.id).join(' ');

    function arrangeNetwork() {
      visitor = null;
      if (rec.centres !== centresNow()) {
        // Papers that have just joined or left the centre go where the layout puts them.
        const was = new Set(rec.centres.split(' ')), now = new Set(centresNow().split(' '));
        for (const id of [...was, ...now]) if (!(was.has(id) && now.has(id))) { rec.moved.delete(id); rec.places.delete(id); }
      }
      const sameCentres = rec.centres === centresNow();
      rec.centres = centresNow();
      ringYears = yearsShowing();
      clusterIds = new Set(nodes.filter((n) => !n.hidden).map((n) => n.id));
      const placed = nodes.filter(inLayout);
      for (const n of nodes) { // papers left out wait, hidden, wherever they are
        if (inLayout(n)) continue;
        if (n.x == null) n.x = n.y = 0;
        n.goal = n.home = [n.x, n.y];
      }
      const papersNow = [clusterSize, ...clusterIds].join(' '), sameClusters = rec.clusters && rec.clustersFor === papersNow;
      const sameRings = grouped || (clustered ? sameClusters : null) || (!clustered && rec.centre && rec.rings.length === ringYears.size && rec.rings.every((r) => ringYears.has(r.year)));
      if (rec.arranged && sameRings && sameCentres && placed.every((n) => rec.places.has(n.id))) {
        // Everything has a place in the layout someone made: go back to it.
        for (const n of placed) { n.goal = rec.places.get(n.id).slice(); if (n.x == null) [n.x, n.y] = n.goal; }
        sim.nodes(nodes);
        return glide();
      }

      // Stretch the rings to the shape of the window. A layout someone has made keeps its shape.
      const wide = mode() === 'clusters' ? 1 : rec.arranged ? rec.wide : Math.max(0.65, Math.min(1.45, Math.sqrt((width || 1) / (height || 1))));
      const before = { mids: rec.mids, blocks: rec.blocks };
      let places;
      if (grouped) ({ places, blocks: rec.blocks } = journalLayout(nodes, { width: Math.max(300, width - 48), height: Math.max(260, height - topSpace() - 100) }));
      else if (clustered) {
        const tall = Math.max(260, height - topSpace() - 100);
        ({ places, clusters: rec.clusters, centre: rec.centre } = clusterLayout(placed, { least: clusterSize, aspect: Math.max(0.6, Math.min(1.9, (width || 1) / tall)) }));
        rec.clustersFor = papersNow;
      } else {
        const anglesOf = (spots) => new Map([...spots].filter(([id]) => id !== seed.id).map(([id, [x, y]]) => [id, Math.atan2(y * wide, x / wide)]));
        const all = placed.length === nodes.length;
        // With some years left out, papers still take roughly the direction they have on the full map.
        if (!rec.arranged && !all && !(rec.angles && nodes.every((n) => n.isSeed || rec.angles.has(n.id)))) rec.angles = anglesOf(ringLayout(nodes, { wide }).places);
        const known = rec.arranged ? anglesOf(rec.places) : all ? null : rec.angles;
        ({ places, rings: rec.rings, centre: rec.centre } = ringLayout(placed, { wide, known }));
        if (all && !rec.arranged) rec.angles = anglesOf(places);
        rec.mids = new Map([...before.mids, ...rec.rings.map((r) => [r.year, r.mid])]);
      }
      rec.wide = wide;

      const held = rec.arranged ? placed.filter((n) => rec.moved.has(n.id) && rec.places.has(n.id) && (grouped || !n.isSeed)) : [];
      for (const n of placed) n.goal = places.get(n.id);
      if (!held.length) {
        for (const n of placed) if (n.x == null) [n.x, n.y] = n.goal.map((v) => v * 0.6);
        sim.nodes(nodes);
        return glide();
      }
      // The rings or blocks may have shifted to fit new papers. Tiles someone moved shift with them.
      const blockOf = (blocks, id) => blocks.find((b) => b.ids.includes(id));
      for (const n of placed) { n.home = n.goal; [n.x, n.y] = n.home; }
      if (!grouped) for (const n of placed) if (n.isSeed) [n.fx, n.fy] = n.home;
      for (const n of held) {
        const [x, y] = rec.places.get(n.id);
        if (grouped) {
          const was = blockOf(before.blocks, n.id), now = blockOf(rec.blocks, n.id);
          n.home = was && now ? [x + now.x + now.w / 2 - was.x - was.w / 2, y + now.y + now.h / 2 - was.y - was.h / 2] : [x, y];
        } else if (clustered) n.home = [x, y];
        else {
          const was = before.mids.get(yearOf(n)), by = was && !n.isSeed ? rec.mids.get(yearOf(n)) / was : 1;
          n.home = [x * by, y * by];
        }
        n.goal = n.home;
        [n.x, n.y] = [n.fx, n.fy] = n.home;
      }
      sim.nodes(nodes);
      makeRoom();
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
      if (gliding) finish();
      sim.stop();
      before = { arranged: rec.arranged, moved: rec.moved.has(n.id), touched, spots: new Map(nodes.map((m) => [m.id, [m.x, m.y]])) };
      dragged = n; hovered = n; touched = true;
      onHover(null); canvas.style.cursor = 'grabbing';
      for (const m of nodes) {
        m.home = [m.x, m.y]; m.vx = m.vy = 0; m.fx = m.fy = null;
        if (m.isSeed && hasCentre()) { m.fx = m.x; m.fy = m.y; }
      }
      n.fx = n.x; n.fy = n.y;
      rec.moved.add(n.id);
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
    /* The central circle. Dropping a paper in it puts that paper at the centre as well, and
       dragging it out again takes it away. The article the map was opened for always stays. */
    let before = null, visitor = null;
    const inCentre = (n) => hasCentre() && Math.hypot(n.x / rec.wide, n.y * rec.wide) <= rec.centre;
    const joining = () => dragged && !dragged.isSeed && inCentre(dragged);

    /* Puts everything back as it was before the drag, leaving `keep` where it was dropped. */
    function undoDrag(keep) {
      const n = dragged;
      dragged = null; canvas.style.cursor = 'pointer';
      rec.arranged = before.arranged; onArrange(rec.arranged);
      if (!before.moved) rec.moved.delete(n.id);
      touched = before.touched;
      for (const m of nodes) { m.goal = m === keep ? [m.x, m.y] : before.spots.get(m.id); m.fx = m.fy = null; }
      visitor = keep;
      sim.alphaTarget(0);
      glide(); run();
    }
    /* Returns a paper that couldn't join the centre to where it came from. */
    function sendBack(id) {
      if (!visitor || visitor.id !== id || dragged) return;
      for (const m of nodes) m.goal = m === visitor ? before.spots.get(m.id) : gliding ? m.goal : [m.x, m.y];
      visitor = null;
      glide(); run();
    }

    function endDrag() {
      if (hasCentre() && (dragged.isSeed || joining())) {
        const n = dragged, joins = !n.isSeed, leaves = n.isSeed && n !== seed && !inCentre(n);
        undoDrag(joins || leaves ? n : null);
        if (joins || leaves) onCentre(n, joins);
        return;
      }
      dragged.home = [dragged.x, dragged.y]; // stays held where it was dropped until the rest settle
      dragged = null; canvas.style.cursor = 'pointer';
      sim.alphaTarget(0);
      remember(); draw();
    }

    /* One block of tiles per year, the most cited nearest the middle. Papers with no date go last. */
    function placeByYear() {
      const groups = d3.groups(seen, (n) => n.year || Infinity).sort((a, b) => a[0] - b[0]);
      for (const n of nodes) if (n.hidden) { n.tx = n.x || 0; n.ty = n.y || 0; }
      const gapY = 12, gutter = 34;
      for (const g of groups) { g.cell = d3.max(g[1], (n) => n.w) + 10; g.tall = d3.mean(g[1], (n) => n.h) + gapY; }
      const plan = (perRow) => {
        let x = 0, tallest = 0;
        const cols = groups.map(({ 0: year, 1: list, cell, tall }) => {
          const across = Math.min(perRow, list.length);
          const w = across * cell;
          const rows = Math.ceil(list.length / across);
          tallest = Math.max(tallest, rows * tall);
          const col = { year, list, across, cell, x: x + w / 2, w };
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
          row.forEach((n, i) => { n.tx = c.x + (i - (row.length - 1) / 2) * c.cell; n.ty = y; });
        });
      }
    }

    function setData(net) {
      if (nodes.length) remember();
      visitor = null;
      sim.stop(); gliding = false; // the tiles that were moving belong to the old set
      const old = byId;
      views = {};
      ({ nodes, byId } = net);
      seed = nodes.find((n) => n.isSeed);
      rec = recordFor(recordKey());
      onArrange(rec.arranged); onHover(null);
      for (const n of nodes) {
        n.w = n.isSeed ? 130 : tileWidth(n.citations);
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
      seen = nodes.filter((n) => !n.hidden && (mode() !== 'clusters' || inLayout(n)));
      const shown = new Set(seen);
      seenLinks = links.filter((l) => shown.has(l.source) && shown.has(l.target));
    }

    /* Call after changing `hidden` on any papers. While a slider is moving (`settled` false) tiles
       only appear and disappear; once it stops, the view tidies itself around what's left. */
    let tidied = new Set();
    function updateHidden(settled) {
      listSeen();
      if (hovered && hovered.hidden) { hovered = null; onHover(null); }
      if (mode() === 'rings') {
        const now = yearsShowing();
        if (now.size !== ringYears.size || [...now].some((y) => !ringYears.has(y))) {
          if (gliding) finish(); else remember();
          touched = false; // the map changes size, so bring it all back into view
          applyForces();
          tidied = new Set(seen);
          return;
        }
      }
      if (!settled) return draw();
      if (mode() === 'clusters' && (seen.length !== clusterIds.size || !rec.clustersFor.startsWith(clusterSize + ' ') || nodes.some((n) => !n.hidden && !inLayout(n)))) {
        if (gliding) finish(); else remember();
        touched = false;
        applyForces();
        tidied = new Set(seen);
        return;
      }
      const back = new Set(seen.filter((n) => !tidied.has(n)));
      tidied = new Set(seen);
      if (layout === 'timeline') return applyForces();
      if (back.size && rec.arranged) {
        // Something may have been dragged into a returning paper's place, so let it find room beside it.
        if (gliding) finish();
        for (const n of nodes) {
          n.home = [n.x, n.y]; n.vx = n.vy = 0;
          if (back.has(n)) n.fx = n.fy = null; else [n.fx, n.fy] = n.home;
        }
        makeRoom();
        return run();
      }
      if (!touched) fit(true);
      draw();
    }

    function fit(animate) {
      if (!nodes.length || nodes[0].x == null || !width) return;
      const spot = (n) => (gliding ? n.goal : [n.x, n.y]);
      const x0 = d3.min(seen, (n) => spot(n)[0] - n.w / 2), x1 = d3.max(seen, (n) => spot(n)[0] + n.w / 2);
      let y0 = d3.min(seen, (n) => spot(n)[1] - n.h / 2);
      const y1 = d3.max(seen, (n) => spot(n)[1] + n.h / 2);
      if (mode() === 'journals') {
        const heads = rec.blocks.filter((b) => b.ids.some((id) => byId.has(id) && !byId.get(id).hidden));
        y0 = Math.min(y0, d3.min(heads, (b) => b.y) ?? y0);
      }
      if (mode() === 'rings' && rec.rings.length) { // leave room for the outermost year's label
        const shown = new Set(seen.map((n) => n.year));
        const outermost = d3.max(rec.rings.filter((r) => shown.has(r.year)), (r) => r.mid) || 0;
        y0 = Math.min(y0, -outermost / rec.wide - 20);
      }
      if (mode() === 'clusters') y0 -= 30;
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
      const on = (n) => (matches && !n.isSeed && !matches.has(n.id) ? false : !focus || n === focus || n.isSeed || focus.citedBy.has(n.id) || dragged);

      ({ timeline: paintYears, rings: paintRings, journals: paintBlocks, clusters: () => paintClusters(focus) })[mode()]();

      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(k, k);

      const stroke = (list, style, alpha, w) => {
        ctx.beginPath();
        for (const l of list) { ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); }
        ctx.strokeStyle = style; ctx.globalAlpha = alpha; ctx.lineWidth = w / k; ctx.stroke(); ctx.globalAlpha = 1;
      };
      const dim = (focus && !dragged) || matches ? 0.3 : 1;
      // With more than one article at the centre, links to the added ones stand out from the first's.
      const toAdded = (l) => l.spoke && l.source !== seed && l.target !== seed;
      stroke(seenLinks.filter((l) => l.spoke && !toAdded(l)), theme.edge, (mode() === 'clusters' ? 0.14 : 0.35) * dim, 0.7);
      stroke(seenLinks.filter(toAdded), theme.seed, (mode() === 'clusters' ? 0.12 : 0.3) * dim, 0.9);
      const between = seenLinks.filter((l) => !l.spoke);
      // The more lines there are, the fainter each one is.
      const faint = Math.min(0.8, 14 / Math.sqrt(between.length || 1)) * (layout === 'timeline' ? 0.55 : grouped ? 0.5 : 1);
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
        if (n.layer > 1) { // a dot on the corner marks papers further from the article than one citation
          const px = Math.max(2.6, Math.min(9, n.w * k * 0.13)), r = px / (s * k);
          ctx.beginPath(); ctx.arc(PAGE_W - r * 0.5, r * 0.5, r, 0, 7);
          ctx.fillStyle = theme['layer-' + n.layer]; ctx.fill();
          ctx.strokeStyle = theme.stage; ctx.lineWidth = 1 / (s * k); ctx.stroke();
          if (px >= 7) {
            ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.font = `700 ${r * 1.35}px "Schibsted Grotesk", sans-serif`; ctx.fillText(n.layer, PAGE_W - r * 0.5, r * 0.55);
          }
        }
        ctx.restore();
      };
      const front = seen.filter(on);
      if (front.length < seen.length) for (const n of seen) if (!on(n)) tile(n, 0.22);
      if (focus) stroke(seenLinks.filter((l) => l.target === focus || (dragged && l.source === focus)), theme.ink, focus.isSeed ? 0.25 : 0.8, 1.6);
      for (const n of front) if (n !== focus) tile(n, 1);
      if (focus) tile(focus, 1);
      ctx.restore();
      if (mode() === 'journals') {
        paintLabels(focus, (n) => n === focus || n.isSeed, k, paintBlockNames()); // journal names matter more here
        return;
      }
      const names = layout === 'network' ? ringNames() : [];
      paintLabels(focus, on, k, names.map(({ x, y, w }) => [x - w / 2, y - 8, x + w / 2, y + 8]));
      paintRingNames(names);
    }

    /* Blocks with at least one paper showing, and how many that is. */
    const shownBlocks = () => rec.blocks.map((b) => ({ ...b, count: b.ids.filter((id) => byId.has(id) && !byId.get(id).hidden).length })).filter((b) => b.count);

    function paintBlocks() {
      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k);
      ctx.fillStyle = theme.edge; ctx.globalAlpha = 0.22;
      for (const b of shownBlocks()) { ctx.beginPath(); ctx.roundRect(b.x, b.y, b.w, b.h, 10); ctx.fill(); }
      ctx.restore();
    }

    /* Writes each journal's name above its papers. Returns the boxes used, so nothing else is written there. */
    function paintBlockNames() {
      const size = Math.max(11, Math.min(20, transform.k * 30)), boxes = [];
      ctx.font = `700 ${size}px "Schibsted Grotesk", sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const wide = (t) => ctx.measureText(t).width;
      for (const b of shownBlocks()) {
        const [x, y] = transform.apply([b.x, b.y]), w = b.w * transform.k - 12, head = b.head * transform.k;
        if (x > width || x + w < 0 || y > height || y + head < 0 || w < 24) continue;
        const most = Math.max(1, Math.min(3, Math.floor((head - 2) / (size * 1.12))));
        const tail = ` (${b.count})`, lines = [''];
        for (const word of (b.name + tail).split(' ')) {
          const joined = lines[lines.length - 1] ? lines[lines.length - 1] + ' ' + word : word;
          if (wide(joined) <= w || !lines[lines.length - 1]) lines[lines.length - 1] = joined; else lines.push(word);
        }
        if (lines.length > most || wide(lines[most - 1]) > w) { // shorten the name, never the count
          let rest = lines.slice(most - 1).join(' ').slice(0, -tail.length);
          while (rest && wide(rest + '…' + tail) > w) rest = rest.slice(0, -1);
          lines.length = most; lines[most - 1] = rest.trimEnd() + '…' + tail;
        }
        const top = y + Math.max(2, (head - lines.length * size * 1.12) / 2);
        // Clears the citation lines from behind the name.
        ctx.fillStyle = theme.stage; ctx.globalAlpha = 0.82;
        ctx.fillRect(x + 3, top - 2, d3.max(lines, wide) + 7, lines.length * size * 1.12 + 3);
        ctx.fillStyle = theme.ink; ctx.globalAlpha = hovered && !dragged ? 0.45 : 1;
        lines.forEach((t, i) => ctx.fillText(t, x + 6, top + i * size * 1.12));
        ctx.globalAlpha = 1;
        boxes.push([x, y, x + w + 12, y + head]);
      }
      return boxes;
    }

    /* The outline of a cluster: everything close to its papers, or to the lines joining them to the
       paper they cite. Kept until a tile in it moves. */
    const outlines = new WeakMap();
    function outline(c) {
      const spots = c.ids.map((id) => { const n = byId.get(id); return n && inLayout(n) ? [...(gliding ? n.goal : [n.x, n.y]), n.w / 2, n.h / 2] : null; }).filter(Boolean);
      const kept = outlines.get(c), slack = dragged ? 5 : 0.5;
      if (kept && kept.spots.length === spots.length && kept.spots.every((s, i) => Math.abs(s[0] - spots[i][0]) < slack && Math.abs(s[1] - spots[i][1]) < slack)) return kept.path;
      const CELL = 12, pad = 15 + (c.colour % 3) * 5, arm = 15, edge = pad + CELL * 2;
      const x0 = d3.min(spots, (s) => s[0] - s[2]) - edge, y0 = d3.min(spots, (s) => s[1] - s[3]) - edge;
      const cols = Math.ceil((d3.max(spots, (s) => s[0] + s[2]) + edge - x0) / CELL), rows = Math.ceil((d3.max(spots, (s) => s[1] + s[3]) + edge - y0) / CELL);
      const field = new Float64Array(cols * rows).fill(-CELL * 3);
      const near = (ax, ay, bx, by, depth) => { // raises the cells inside a box to `depth` where that's more
        for (let j = Math.max(0, Math.floor((ay - y0) / CELL)); j < Math.min(rows, Math.ceil((by - y0) / CELL)); j++) {
          for (let i = Math.max(0, Math.floor((ax - x0) / CELL)); i < Math.min(cols, Math.ceil((bx - x0) / CELL)); i++) {
            const d = depth(x0 + (i + 0.5) * CELL, y0 + (j + 0.5) * CELL);
            if (d > field[j * cols + i]) field[j * cols + i] = d;
          }
        }
      };
      const at = new Map(c.ids.filter((id) => byId.has(id) && inLayout(byId.get(id))).map((id, i) => [id, spots[i]]));
      for (const [id, [x, y, w, h]] of at) {
        const [hx, hy] = at.get(c.via.get(id)) || spots[0]; // the paper that ties this one to the cluster
        near(x - w - edge, y - h - edge, x + w + edge, y + h + edge, (px, py) => pad - Math.hypot(Math.max(0, Math.abs(px - x) - w), Math.max(0, Math.abs(py - y) - h)));
        const dx = x - hx, dy = y - hy, long = dx * dx + dy * dy;
        if (long) near(Math.min(x, hx) - edge, Math.min(y, hy) - edge, Math.max(x, hx) + edge, Math.max(y, hy) + edge, (px, py) => {
          const t = Math.max(0, Math.min(1, ((px - hx) * dx + (py - hy) * dy) / long));
          return arm - Math.hypot(px - hx - t * dx, py - hy - t * dy);
        });
      }
      const path = new Path2D();
      for (const shape of d3.contours().size([cols, rows]).thresholds([0])(field)[0].coordinates) {
        const ring = shape[0].map(([x, y]) => [x0 + x * CELL, y0 + y * CELL]);
        ring.pop();
        d3.line().curve(d3.curveBasisClosed).context(path)(ring); // holes are left out, so a boundary is one line
      }
      outlines.set(c, { spots, path });
      return path;
    }

    let clusterLabels = [];
    function paintClusters(focus) {
      const about = (c) => !focus || dragged || c.ids.includes(focus.id);
      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k);
      for (const c of rec.clusters || []) {
        const path = outline(c), hue = theme['cluster-' + (c.colour + 1)];
        ctx.fillStyle = hue; ctx.globalAlpha = about(c) ? 0.13 : 0.04; ctx.fill(path);
        ctx.strokeStyle = hue; ctx.globalAlpha = about(c) ? 0.95 : 0.25; ctx.lineWidth = 1.7 / transform.k; ctx.stroke(path);
      }
      paintCentre();
      ctx.restore();
      const hearts = (rec.clusters || []).map((c) => byId.get(c.hub)).filter(Boolean);
      clusterLabels = [...nodes.filter((n) => n.isSeed), ...hearts]; // name each cluster by the paper it's built on
    }

    function paintRings() {
      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k);
      [...rec.rings].map((r, i) => [r, i]).reverse().forEach(([r, i]) => {
        ctx.beginPath(); ctx.ellipse(0, 0, r.outer * rec.wide, r.outer / rec.wide, 0, 0, 7);
        ctx.fillStyle = theme.stage; ctx.fill();
        if (i % 2 === 0) { ctx.globalAlpha = 0.2; ctx.fillStyle = theme.edge; ctx.fill(); ctx.globalAlpha = 1; }
      });
      paintCentre();
      ctx.restore();
    }

    function paintCentre() {
      ctx.beginPath(); ctx.ellipse(0, 0, rec.centre * rec.wide, rec.centre / rec.wide, 0, 0, 7);
      ctx.fillStyle = theme.stage; ctx.fill();
      ctx.fillStyle = theme.seed; ctx.globalAlpha = joining() ? 0.32 : 0.1; ctx.fill();
      ctx.globalAlpha = joining() ? 1 : 0.7; ctx.strokeStyle = theme.seed; ctx.lineWidth = (joining() ? 3 : 1.5) / transform.k; ctx.stroke();
    }

    /* Year labels run up from the middle, newest first, skipping any that would touch. */
    function ringNames() {
      ctx.font = '600 11.5px "Schibsted Grotesk", sans-serif';
      const all = rec.rings.map((r) => {
        const [x, y] = transform.apply([0, -r.mid / rec.wide]);
        const text = r.year === null ? 'No date' : String(r.year);
        return { text, x, y, w: ctx.measureText(text).width + 10 };
      });
      const [x, y] = transform.apply([0, -rec.centre / rec.wide]), text = joining() ? 'Drop to add to the centre' : nodes.filter((n) => n.isSeed).length > 1 ? 'Central Articles' : 'Central Article';
      all.unshift({ text, x, y: y + 12, w: ctx.measureText(text).width + 10, central: true });
      const last = all[all.length - 1];
      let clear = Infinity;
      return all.filter((s) => {
        if (s.y + 8 > clear || (s !== last && s.y - 16 < last.y)) return false;
        clear = s.y - 8;
        return true;
      });
    }
    function paintRingNames(names) {
      ctx.font = '600 11.5px "Schibsted Grotesk", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const { text, x, y, w, central } of names) {
        ctx.globalAlpha = 0.92; ctx.fillStyle = theme.stage;
        ctx.beginPath(); ctx.roundRect(x - w / 2, y - 7.5, w, 15, 3); ctx.fill(); ctx.globalAlpha = 1;
        ctx.fillStyle = central ? theme.ink : theme['ink-soft']; ctx.fillText(text, x, y + 0.5);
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
    function paintLabels(focus, on, k, taken) {
      const placed = [...taken];
      const order = mode() === 'clusters' ? clusterLabels : labelOrder, most = mode() === 'clusters' ? 26 : 10;
      const first = focus ? [focus, ...order.filter((n) => n !== focus)] : order;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const n of first) {
        if (placed.length - taken.length >= most) break;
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

    /* Changes the arrangement, keeping the zoom and layout of the one being left. */
    function switchTo(change) {
      if (dragged) endDrag();
      if (seed) { remember(); views[mode()] = { transform, touched }; }
      change();
      hovered = null; onHover(null);
      if (!seed) return;
      rec = recordFor(recordKey());
      onArrange(rec.arranged);
      const view = views[mode()];
      touched = !!(view && view.touched);
      if (touched) d3.select(canvas).call(zoom.transform, view.transform);
      applyForces();
      tidied = new Set(seen);
    }

    return {
      setData, fit: () => { touched = false; fit(true); },
      setLayout(l) { if (l !== layout) switchTo(() => { layout = l; }); },
      setClustered(on) { if (on === clustered) return; if (layout === 'network' && !grouped) switchTo(() => { clustered = on; }); else clustered = on; },
      setClusterSize(n) { clusterSize = n; },
      setGrouped(on) { if (on !== grouped) switchTo(() => { grouped = on; }); },
      reset() {
        try { sessionStorage.removeItem(storeKey(recordKey())); } catch { /* storage blocked */ }
        records.set(recordKey(), blank());
        rec = records.get(recordKey());
        views = {}; touched = false; onArrange(false);
        if (layout === 'network') applyForces();
      },
      sendBack,
      select(n) { selected = n; draw(); },
      updateHidden,
      highlight(ids) { matches = ids; draw(); },
      zoomBy(f) { touched = true; d3.select(canvas).call(zoom.scaleBy, f); },
      preview,
    };
  }

  root.createMap = createMap;
})(window);
