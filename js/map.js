/* Draws the network of article tiles on a canvas. Knows nothing about where the data came from. */
(function (root) {
  const { shortCite } = root.network;
  const { ringLayout } = root.rings;
  const { journalLayout } = root.journals;
  const { boxLayout, nameSpot } = root.boxes;
  const { clusterLayout, ownTiles } = root.clusters;
  const { groupLayout } = root.groups;
  const { connectedGroups, topClusters } = root.stats;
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

  /* A tile's width grows with how many other papers on the map cite it: 42 for none, 57 for 1,
     74 for 5 and 115 for 50. It rises more and more slowly, so one paper can't swamp the map. */
  const tileWidth = (citers) => 42 + 115 * (1 - Math.exp(-Math.sqrt(citers) / 7));

  function createMap(canvas, { onSelect, onHover, onArrange, onCentre, topSpace, boxButton }) {
    const ctx = canvas.getContext('2d');
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    let nodes = [], links = [], seen = [], seenLinks = [], seenSet = new Set(), seed = null, byId = new Map();
    let layout = 'network', byJournal = false, selected = null, hovered = null, matches = null;
    let transform = d3.zoomIdentity, width = 0, height = 0, theme = {}, touched = false;
    let years = [2000, 2020], columns = [], colour = null, labelOrder = [], queued = false;
    let dragged = null, gliding = false, views = {};

    /* Where every tile sits in the network view, kept per article for the session, separately for
       rings, journals and connected groups.
       `arranged` means the person has moved something; `moved` holds the papers they moved.
       `mids` is how far out each year's ring was when its papers were last placed, and `angles`
       the direction each paper takes when every year is showing. `boxes` holds the papers boxed up
       with the ones citing them. `spread` means the papers showing have been spread out to fill the
       map, leaving no places for hidden ones. `rest` is where tiles go back to when a box is undone, and
       `widths` is how wide tiles were when placed: one that has grown since needs more room.
       `tidy` means nothing but boxes has changed the automatic layout. */
    const records = new Map();
    let rec = null;
    const storeKey = (id) => 'citation-map-sized:' + id;
    const blank = () => ({ places: new Map(), moved: new Set(), rings: [], centre: 0, blocks: [], arranged: false, wide: 1, mids: new Map(), angles: null, centres: '', boxes: [], rest: new Map(), tidy: false, spread: false, widths: new Map() });

    // `layout` is the view chosen: 'network', 'timeline', 'groups' or 'clusters'. The network can be in rings or by journal.
    const mode = () => (layout !== 'network' ? layout : byJournal ? 'journals' : 'rings');
    const inBlocks = () => mode() === 'journals' || mode() === 'groups';
    const recordKey = () => seed.id + (inBlocks() || mode() === 'clusters' ? ':' + mode() : '');

    function recordFor(id) {
      if (!records.has(id)) {
        const r = blank();
        try {
          const kept = JSON.parse(sessionStorage.getItem(storeKey(id)));
          if (kept) Object.assign(r, { arranged: true, spread: !!kept.spread, tidy: !!kept.tidy, wide: kept.wide, rings: kept.rings, centre: kept.centre || 0, centres: kept.centres || '', boxes: (kept.boxes || []).map(([hub, pins, colour = 0, moved = false, name]) => ({ hub, pins: new Map(pins), colour, moved, name })), rest: new Map(kept.rest), widths: new Map(kept.widths), blocks: kept.blocks || [], moved: new Set(kept.moved), places: new Map(kept.places), mids: new Map(kept.mids || kept.rings.map((b) => [b.year, b.mid])) });
        } catch { /* storage blocked or unreadable: start fresh */ }
        records.set(id, r);
      }
      return records.get(id);
    }

    /* The network's rings are only for years with a paper showing. Papers from other years are out
       of the layout until their year comes back. */
    const yearOf = (n) => n.year || null;
    let ringYears = new Set(), laid = new Set(); // laid: the papers given places last time
    const yearsShowing = () => new Set(nodes.filter((n) => !n.hidden && !n.isSeed).map(yearOf));
    const inLayout = (n) => (mode() === 'groups' || mode() === 'clusters' ? seenSet.has(n) : mode() !== 'rings' || n.isSeed || (ringYears.has(yearOf(n)) && !(rec.spread && n.hidden && !rec.places.has(n.id))));

    /* Notes the current places, or where tiles are heading if they're on their way. */
    function remember() {
      if (!rec || layout === 'timeline' || !nodes.length || nodes[0].x == null) return;
      for (const n of nodes) {
        if (n === visitor) continue; // its new place isn't settled yet
        if (!inLayout(n) || (rec.spread && !laid.has(n.id) && !rec.places.has(n.id))) continue; // keeps the place it had when its year was last showing
        const [x, y] = gliding ? n.goal : [n.x, n.y];
        rec.places.set(n.id, [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
        rec.widths.set(n.id, Math.round(n.w * 10) / 10);
      }
      if (!rec.arranged) return;
      try { sessionStorage.setItem(storeKey(recordKey()), JSON.stringify({ spread: rec.spread, tidy: rec.tidy, wide: rec.wide, rings: rec.rings, centre: rec.centre, centres: rec.centres, boxes: rec.boxes.map((b) => [b.hub, [...b.pins], b.colour, b.moved, b.name]), rest: [...rec.rest], widths: [...rec.widths], blocks: rec.blocks, moved: [...rec.moved], places: [...rec.places], mids: [...rec.mids] })); } catch { /* still kept in memory */ }
    }

    const sim = d3.forceSimulation().stop().on('tick', draw).on('end', finish);

    function finish() {
      if (gliding) { for (const n of nodes) [n.x, n.y] = n.goal; gliding = false; }
      for (const n of nodes) n.fx = n.fy = null;
      remember(); draw();
    }

    function readTheme() {
      const css = getComputedStyle(document.documentElement);
      for (const k of ['stage', 'ink', 'ink-soft', 'edge', 'edge-strong', 'seed', 'year-old', 'year-mid', 'year-new', 'page', 'page-ink', 'page-soft', 'page-line', 'page-edge', 'layer-2', 'layer-3', 'box-1', 'box-2', 'box-3', 'box-4', 'box-5', 'box-6']) theme[k] = css.getPropertyValue('--' + k).trim();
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
      if (layout !== 'timeline') arrangeNetwork(); else {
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
      const placed = nodes.filter(inLayout);
      laid = new Set(placed.map((n) => n.id));
      for (const n of nodes) { // papers left out wait, hidden, wherever they are
        if (inLayout(n)) continue;
        if (n.x == null) n.x = n.y = 0;
        n.goal = n.home = [n.x, n.y];
      }
      let sets = null, sameSets = true; // the connected groups, and whether they're the ones already laid out
      if (mode() === 'groups' || mode() === 'clusters') {
        sets = mode() === 'groups' ? connectedGroups({ nodes, byId }) : clusters.map((c) => [c.paper, ...c.citers]);
        const name = (ids) => [...ids].sort().join(' '), had = new Set(rec.blocks.map((b) => name(b.ids)));
        const now = new Set(sets.map((g) => name(g.map((n) => n.id))));
        sameSets = had.size === now.size && [...now].every((s) => had.has(s));
        // A tile moved within a group that has since changed goes where the new layout puts it.
        for (const b of rec.blocks) if (!now.has(name(b.ids))) for (const id of b.ids) rec.moved.delete(id);
        if (!sameSets && mode() === 'clusters') rec.moved.clear();
        if (!sameSets && rec.arranged && !rec.moved.size) { rec.arranged = false; onArrange(false); try { sessionStorage.removeItem(storeKey(recordKey())); } catch { /* storage blocked */ } }
      }
      const sameRings = inBlocks() || mode() === 'clusters' ? sameSets : rec.centre && rec.rings.length === ringYears.size && rec.rings.every((r) => ringYears.has(r.year));
      if (rec.arranged && sameRings && sameCentres && placed.every((n) => rec.places.has(n.id) && n.w <= (rec.widths.get(n.id) || 0) + 0.1)) {
        // Everything has a place in the layout someone made: go back to it.
        for (const n of placed) { n.goal = rec.places.get(n.id).slice(); if (n.x == null) [n.x, n.y] = n.goal; }
        sim.nodes(nodes);
        return glide();
      }

      // Stretch the rings to the shape of the window. A layout someone has made keeps its shape.
      const own = rec.arranged && !rec.tidy; // a layout someone has made, not just boxed
      rec.rest = new Map(); // tiles have new places to go back to
      const wide = own ? rec.wide : Math.max(0.65, Math.min(1.45, Math.sqrt((width || 1) / (height || 1))));
      const before = { mids: rec.mids, blocks: rec.blocks };
      let places;
      const room = { width: Math.max(300, width - 48), height: Math.max(260, height - topSpace() - 100) };
      if (mode() === 'clusters') {
        const made = clusterLayout(clusters, room);
        rec.blocks = sets.map((g) => ({ ids: g.map((n) => n.id) })); // kept to tell when they change
        rec.rings = []; rec.centre = 0; rec.wide = 1;
        for (const b of rec.boxes) { b.name = made.names.get(b.hub); b.pins = new Map(); }
        for (const n of placed) { n.goal = made.places.get(n.id); if (n.x == null) [n.x, n.y] = n.goal.map((v) => v * 0.6); }
        sim.nodes(nodes);
        return glide();
      }
      if (sets) ({ places, blocks: rec.blocks } = groupLayout(sets, room));
      else if (inBlocks()) ({ places, blocks: rec.blocks } = journalLayout(nodes, room));
      else {
        const anglesOf = (spots) => new Map([...spots].filter(([id]) => id !== seed.id).map(([id, [x, y]]) => [id, Math.atan2(y * wide, x / wide)]));
        const all = placed.length === nodes.length;
        // With some years left out, papers still take roughly the direction they have on the full map.
        if (!own && !all && !(rec.angles && nodes.every((n) => n.isSeed || rec.angles.has(n.id)))) rec.angles = anglesOf(ringLayout(nodes, { wide }).places);
        const known = own ? anglesOf(rec.places) : all ? null : rec.angles;
        ({ places, rings: rec.rings, centre: rec.centre } = ringLayout(placed, { wide, known, even: rec.spread, last: new Set(rec.spread ? liveBoxes().flatMap((b) => b.ids) : []) }));
        if (all && !own) rec.angles = anglesOf(places);
        rec.mids = new Map([...before.mids, ...rec.rings.map((r) => [r.year, r.mid])]);
      }
      rec.wide = wide;

      const liveHubs = new Set(liveBoxes().map((b) => b.hub));
      const held = rec.arranged ? placed.filter((n) => rec.moved.has(n.id) && rec.places.has(n.id) && (inBlocks() || !n.isSeed) && (liveHubs.has(n.id) || !rec.boxes.some((b) => b.hub === n.id && !b.moved))) : [];
      for (const n of placed) n.goal = places.get(n.id);
      if (!inBlocks() && liveBoxes().length) {
        const at = new Map(placed.map((n) => [n.id, n.goal]));
        for (const n of held) {
          const [x, y] = rec.places.get(n.id), was = before.mids.get(yearOf(n)), by = was ? rec.mids.get(yearOf(n)) / was : 1;
          at.set(n.id, [x * by, y * by]);
        }
        settleBoxes(at);
        for (const n of placed) if (n.x == null) [n.x, n.y] = n.goal.map((v) => v * 0.6);
        sim.nodes(nodes);
        return glide();
      }
      if (!held.length) {
        for (const n of placed) if (n.x == null) [n.x, n.y] = n.goal.map((v) => v * 0.6);
        sim.nodes(nodes);
        return glide();
      }
      // The rings or blocks may have shifted to fit new papers. Tiles someone moved shift with them.
      const blockOf = (blocks, id) => blocks.find((b) => b.ids.includes(id));
      for (const n of placed) { n.home = n.goal; [n.x, n.y] = n.home; }
      if (!inBlocks()) for (const n of placed) if (n.isSeed) [n.fx, n.fy] = n.home;
      for (const n of held) {
        const [x, y] = rec.places.get(n.id);
        if (inBlocks()) {
          const was = blockOf(before.blocks, n.id), now = blockOf(rec.blocks, n.id);
          n.home = was && now ? [x + now.x + now.w / 2 - was.x - was.w / 2, y + now.y + now.h / 2 - was.y - was.h / 2] : [x, y];
        } else {
          const was = before.mids.get(yearOf(n)), by = was && !n.isSeed ? rec.mids.get(yearOf(n)) / was : 1;
          n.home = [x * by, y * by];
        }
        n.goal = n.home;
        [n.x, n.y] = [n.fx, n.fy] = n.home;
      }
      sim.nodes(nodes);
      makeRoom();
    }

    /* The boxes with something to show, each with the papers now showing that cite its hub. */
    const showing = (n) => n && !n.isSeed && !n.hidden && inLayout(n);
    const citersOf = (n) => [...n.citedBy].filter((id) => showing(byId.get(id)));
    const liveBoxes = () => (mode() !== 'rings' && mode() !== 'clusters' ? [] : rec.boxes.map((b) => ({ ...b, box: b, n: byId.get(b.hub) }))
      .filter((b) => showing(b.n)).map((b) => ({ ...b, ids: citersOf(b.n) })).filter((b) => b.ids.length));

    /* Sets every tile's goal so the boxes are packed and clear of everything else. */
    function settleBoxes(at, loose) {
      const goals = boxLayout(nodes.filter((n) => (n.isSeed && mode() === 'rings') || showing(n)), at, liveBoxes(),
        (n, x, y) => mode() !== 'rings' || Math.hypot(x / rec.wide, y * rec.wide) > rec.centre + Math.hypot(n.w, n.h) * 0.45, loose);
      for (const [id, [x, y]] of goals) {
        const from = at.get(id);
        if (!rec.rest.has(id) && Math.hypot(x - from[0], y - from[1]) > 0.05) rec.rest.set(id, from.slice());
      }
      for (const n of nodes) n.goal = goals.get(n.id) || at.get(n.id) || [n.x, n.y];
    }
    function resettle(at, loose) {
      for (const n of nodes) n.fx = n.fy = null;
      sim.alphaTarget(0);
      settleBoxes(at, loose);
      glide(); remember(); run();
    }

    /* Settles the boxes again after some papers have left them: anything no longer in a box, or in
       the way of one, goes back to its own place. */
    function release() {
      const live = liveBoxes(), held = new Set([...rec.boxes.map((b) => b.hub), ...live.flatMap((b) => b.ids)]);
      const loose = new Set([...rec.rest.keys()].filter((id) => !held.has(id)));
      resettle(new Map(nodes.map((n) => [n.id, loose.has(n.id) ? rec.rest.get(n.id) : [n.x, n.y]])), loose);
    }

    const isBoxed = (n) => rec.boxes.some((b) => b.hub === n.id);
    function unbox(n) {
      if (gliding) finish();
      if (!rec.boxes.find((b) => b.hub === n.id).moved) rec.moved.delete(n.id);
      rec.boxes = rec.boxes.filter((b) => b.hub !== n.id);
      hovered = null; onHover(null);
      release();
      if (rec.boxes.length) return;
      rec.rest = new Map();
      if (!rec.tidy) return;
      rec.arranged = rec.tidy = false; onArrange(false); // back to the automatic layout
      try { sessionStorage.removeItem(storeKey(recordKey())); } catch { /* storage blocked */ }
    }

    /* Boxes a paper up with everything citing it. */
    function boxUp(n) {
      if (gliding) finish();
      if (!rec.arranged) rec.tidy = true;
      const used = rec.boxes.map((b) => b.colour), colour = used.length < 6 ? d3.range(6).find((c) => !used.includes(c)) : used.length % 6;
      rec.boxes = [...rec.boxes, { hub: n.id, pins: new Map(), colour, moved: rec.moved.has(n.id) }];
      rec.moved.add(n.id);
      if (!rec.rest.has(n.id)) rec.rest.set(n.id, [n.x, n.y]);
      rec.arranged = true; onArrange(true);
      hovered = null; onHover(null);
      resettle(new Map(nodes.map((m) => [m.id, [m.x, m.y]])));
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
      }).force('separate', separate(8, (d) => seenSet.has(d)));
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
        if (m.isSeed && mode() === 'rings') { m.fx = m.x; m.fy = m.y; }
      }
      n.fx = n.x; n.fy = n.y;
      const box = liveBoxes().find((b) => b.hub === n.id); // a box moves with the paper it's built on
      carried = box ? box.ids.map((id) => byId.get(id)) : [];
      for (const m of carried) { m.fx = m.x; m.fy = m.y; }
      rec.moved.add(n.id);
      if (!rec.arranged) { rec.arranged = true; onArrange(true); }
      makeRoom();
      sim.alpha(0.3).alphaTarget(0.3).restart();
    }
    let carried = [];
    function moveDrag(x, y) {
      const n = dragged, dx = x - n.fx, dy = y - n.fy;
      n.fx = n.x = x; n.fy = n.y = y;
      for (const m of carried) { m.fx = m.x += dx; m.fy = m.y += dy; m.home = [m.x, m.y]; }
      if (!n.isSeed) {
        const boxed = new Set(liveBoxes().flatMap((b) => [b.hub, ...b.ids])); // these stay with their box
        if (!boxed.has(n.id)) for (const id of n.neighbours) {
          const m = byId.get(id);
          if (!m.isSeed && !boxed.has(id)) { m.home[0] += dx * 0.3; m.home[1] += dy * 0.3; }
        }
      }
      draw();
    }
    /* The central circle. Dropping a paper in it puts that paper at the centre as well, and
       dragging it out again takes it away. The article the map was opened for always stays. */
    let before = null, visitor = null;
    const inCentre = (n) => mode() === 'rings' && Math.hypot(n.x / rec.wide, n.y * rec.wide) <= rec.centre;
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
      if (mode() === 'rings' && (dragged.isSeed || joining())) {
        const n = dragged, joins = !n.isSeed, leaves = n.isSeed && n !== seed && !inCentre(n);
        undoDrag(joins || leaves ? n : null);
        if (joins || leaves) onCentre(n, joins);
        return;
      }
      const live = liveBoxes(), inBox = new Set(live.flatMap((b) => [b.hub, ...b.ids]));
      if (!inBox.has(dragged.id)) rec.tidy = false;
      for (const m of nodes) { // tiles moved by hand, or that leant after one, have a new place of their own
        const [x, y] = m === dragged ? [m.x, m.y] : m.home, was = before.spots.get(m.id);
        if (!inBox.has(m.id) && rec.rest.has(m.id) && Math.hypot(x - was[0], y - was[1]) > 0.5) rec.rest.set(m.id, [x, y]);
      }
      if (live.length) {
        // Put the boxes straight again: a tile moved within its box keeps its new spot there.
        const n = dragged, at = new Map(nodes.map((m) => [m.id, m === n || carried.includes(m) ? [m.x, m.y] : m.home]));
        for (const b of live) if (b.ids.includes(n.id)) b.box.pins.set(n.id, [n.x - at.get(b.hub)[0], n.y - at.get(b.hub)[1]]);
        if (live.some((b) => b.ids.includes(n.id)) && !live.some((b) => b.hub === n.id)) rec.moved.delete(n.id); // it's held by its box, not by itself
        dragged = null; carried = []; canvas.style.cursor = 'pointer';
        return resettle(at);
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
        n.w = n.isSeed ? 130 : tileWidth([...n.citedBy].filter((id) => !byId.get(id).isSeed).length);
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
      labelOrder = [...nodes].sort((a, b) => b.isSeed - a.isSeed || b.w - a.w || b.citations - a.citations);
      selected = hovered = matches = dragged = null; touched = false;
      readTheme(); resize(); applyForces();
      return years;
    }

    let clusters = [];
    function listSeen(settled = true) {
      // The Groups view shows only papers in a group, not the central article or unlinked papers.
      // The Clusters view shows only the most cited papers and those citing them. In both, nothing is
      // regrouped while a slider is still moving.
      const m = mode();
      if (!settled && (m === 'groups' || m === 'clusters')) seen = nodes.filter((n) => !n.hidden && laid.has(n.id));
      else if (m === 'groups') seen = connectedGroups({ nodes, byId }).flat();
      else if (m === 'clusters') {
        clusters = topClusters({ nodes, byId });
        seen = [...new Set(clusters.flatMap((c) => [c.paper, ...c.citers]))];
        const had = new Map(rec.boxes.map((b) => [b.hub, b])), kept = clusters.map((c) => had.get(c.paper.id)).filter(Boolean).map((b) => b.colour);
        const spare = d3.range(6).filter((c) => !kept.includes(c));
        rec.boxes = clusters.map((c) => had.get(c.paper.id) || { hub: c.paper.id, pins: new Map(), colour: spare.shift(), moved: false });
      } else seen = nodes.filter((n) => !n.hidden);
      seenSet = new Set(seen);
      seenLinks = links.filter((l) => seenSet.has(l.source) && seenSet.has(l.target));
    }

    /* Call after changing `hidden` on any papers. While a slider is moving (`settled` false) tiles
       only appear and disappear; once it stops, the view tidies itself around what's left. */
    let tidied = new Set();
    function updateHidden(settled) {
      listSeen(settled);
      if (hovered && !seenSet.has(hovered)) { hovered = null; onHover(null); }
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
      if (mode() === 'rings' && rec.spread && seen.some((n) => !n.isSeed && !rec.places.has(n.id))) {
        // Papers left out when the rest were spread are back, so everything makes space for them.
        if (gliding) finish(); else remember();
        touched = false; tidied = new Set(seen);
        return applyForces();
      }
      const back = new Set(seen.filter((n) => !tidied.has(n))), changed = back.size || seen.length !== tidied.size;
      tidied = new Set(seen);
      if (layout === 'timeline') return applyForces();
      if (changed && (mode() === 'groups' || mode() === 'clusters')) { // what belongs together has changed
        if (gliding) finish(); else remember();
        touched = false;
        return applyForces();
      }
      if (changed && mode() === 'rings' && rec.boxes.length) { // what belongs in the boxes has changed
        if (gliding) finish();
        return release();
      }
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
      if (!seen.length || seen[0].x == null || !width) return;
      const spot = (n) => (gliding ? n.goal : [n.x, n.y]);
      let x0 = d3.min(seen, (n) => spot(n)[0] - n.w / 2), x1 = d3.max(seen, (n) => spot(n)[0] + n.w / 2);
      let y0 = d3.min(seen, (n) => spot(n)[1] - n.h / 2);
      let y1 = d3.max(seen, (n) => spot(n)[1] + n.h / 2);
      if (inBlocks()) {
        const heads = rec.blocks.filter((b) => b.ids.some((id) => byId.has(id) && !byId.get(id).hidden));
        y0 = Math.min(y0, d3.min(heads, (b) => b.y) ?? y0);
        if (mode() === 'groups') for (const b of heads) { x0 = Math.min(x0, b.x); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
      }
      for (const { x, y, w, h } of clusterNames(liveBoxes(), spot)) {
        x0 = Math.min(x0, x - w / 2); x1 = Math.max(x1, x + w / 2); y0 = Math.min(y0, y - h / 2);
      }
      if (mode() === 'rings' && rec.rings.length) { // leave room for the outermost year's label
        const shown = new Set(seen.map((n) => n.year));
        const outermost = d3.max(rec.rings.filter((r) => shown.has(r.year)), (r) => r.mid) || 0;
        y0 = Math.min(y0, -outermost / rec.wide - 20);
      }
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
      const focus = hovered || (seenSet.has(selected) ? selected : null);
      const on = (n) => (matches && !n.isSeed && !matches.has(n.id) ? false : !focus || n === focus || n.isSeed || focus.citedBy.has(n.id) || dragged);

      ({ timeline: paintYears, rings: paintRings, journals: paintBlocks, groups: paintBlocks, clusters() {} })[mode()]();
      const boxes = liveBoxes();
      paintBoxes(boxes, focus);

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
      stroke(seenLinks.filter((l) => l.spoke && !toAdded(l)), theme.edge, 0.35 * dim, 0.7);
      stroke(seenLinks.filter(toAdded), theme.seed, 0.3 * dim, 0.9);
      const between = seenLinks.filter((l) => !l.spoke);
      // The more lines there are, the fainter each one is.
      const faint = Math.min(0.8, 14 / Math.sqrt(between.length || 1)) * (layout === 'timeline' ? 0.55 : mode() === 'journals' ? 0.5 : 1);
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
      /* An arrowhead where each line meets the paper being cited. They're drawn over the tiles, as
         the ends of the lines are usually hidden behind neighbours. The hundreds of lines to a central
         article have theirs beside the citing paper instead (`atStart`), or they'd pile up into a blur. */
      const heads = (list, style, alpha, px, atStart) => {
        const size = Math.min(px / k, 26);
        ctx.beginPath();
        for (const { source: a, target: b } of list) {
          const dx = a.x - b.x, dy = a.y - b.y, d = Math.hypot(dx, dy);
          if (!d) continue;
          const t = Math.min((b.w / 2 + 2 / k) / Math.abs(dx || 1e-9), (b.h / 2 + 2 / k) / Math.abs(dy || 1e-9));
          if (t >= 1) continue;
          const ux = dx / d, uy = dy / d;
          let x = b.x + dx * t, y = b.y + dy * t;
          if (atStart) {
            const s = Math.min(a.w / 2 / Math.abs(dx || 1e-9), a.h / 2 / Math.abs(dy || 1e-9)), off = size + 3 / k;
            if (d * (1 - s - t) < off * 1.5) continue;
            x = a.x - dx * s - ux * off; y = a.y - dy * s - uy * off;
          }
          ctx.moveTo(x, y);
          ctx.lineTo(x + (ux - uy * 0.45) * size, y + (uy + ux * 0.45) * size);
          ctx.lineTo(x + (ux + uy * 0.45) * size, y + (uy - ux * 0.45) * size);
          ctx.closePath();
        }
        ctx.fillStyle = style; ctx.globalAlpha = alpha; ctx.fill(); ctx.globalAlpha = 1;
      };
      const arrows = (about) => {
        heads(seenLinks.filter((l) => l.spoke && !toAdded(l)), theme['edge-strong'], 0.8 * dim, Math.min(7, 3 + k * 8), true);
        heads(seenLinks.filter(toAdded), theme.seed, 0.6 * dim, Math.min(7, 3 + k * 8), true);
        heads(between, theme['ink-soft'], 0.85 * dim, Math.min(9, 5 + k * 6));
        if (about) heads(seenLinks.filter((l) => l.target === about || (dragged && l.source === about)), theme.ink, about.isSeed ? 0.3 : 1, 9);
      };
      const front = seen.filter(on);
      if (front.length < seen.length) for (const n of seen) if (!on(n)) tile(n, 0.22);
      if (focus) stroke(seenLinks.filter((l) => l.target === focus || (dragged && l.source === focus)), theme.ink, focus.isSeed ? 0.25 : 0.8, 1.6);
      for (const n of front) if (n !== focus) tile(n, 1);
      arrows(focus);
      if (focus) tile(focus, 1);
      ctx.restore();
      if (inBlocks()) {
        placeBoxButton();
        paintLabels(focus, mode() === 'groups' ? on : (n) => n === focus || n.isSeed, // journal names matter more than papers'
          k, paintBlockNames());
        return;
      }
      placeBoxButton();
      const names = mode() === 'rings' ? ringNames() : [], titles = mode() === 'clusters' ? paintClusterNames(boxes) : [];
      paintLabels(focus, mode() === 'clusters' ? (n) => on(n) && (n === focus || boxes.some((b) => b.n === n)) : on, k, titles.length ? titles : names.map(({ x, y, w }) => [x - w / 2, y - 8, x + w / 2, y + 8]));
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

    /* Breaks a name over up to `most` lines of width `w`, shortening it if need be but never the count after it. */
    function fold(name, tail, w, most) {
      const wide = (t) => ctx.measureText(t).width, lines = [''];
      for (const word of (name + tail).split(' ')) {
        const joined = lines[lines.length - 1] ? lines[lines.length - 1] + ' ' + word : word;
        if (wide(joined) <= w || !lines[lines.length - 1]) lines[lines.length - 1] = joined; else lines.push(word);
      }
      if (lines.length > most || wide(lines[most - 1] || '') > w) {
        let rest = lines.slice(most - 1).join(' ').slice(0, -tail.length || undefined);
        while (rest && wide(rest + '…' + tail) > w) rest = rest.slice(0, -1);
        lines.length = most; lines[most - 1] = rest.trimEnd() + '…' + tail;
      }
      return lines;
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
        let name = b.name, tail = ` (${b.count})`;
        if (mode() === 'groups' && w < 90) { // no room for a title
          name = [name.replace(/:.*/, '') + tail, String(b.count)].find((t) => wide(t) <= w + 8);
          if (!name) continue;
          tail = '';
        }
        const lines = tail ? fold(name, tail, w, most) : [name];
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

    /* Where each cluster's name goes. It follows the tiles as they move. */
    function clusterNames(boxes, spot = (n) => [n.x, n.y]) {
      if (mode() !== 'clusters') return [];
      const all = boxes.map((b) => ({ paper: b.n, citers: b.ids.map((id) => byId.get(id)), b }));
      return all.filter((c) => c.b.name).map((c) => {
        const tiles = ownTiles(c, all).map((n) => { const [x, y] = spot(n); return { x, y, w: n.w, h: n.h }; });
        return { ...nameSpot(tiles, c.b.name), w: c.b.name.w, h: c.b.name.h, b: c.b };
      });
    }
    /* Writes each cluster's name above it, with a bar in its colour. Returns the boxes used. */
    function paintClusterNames(boxes) {
      return clusterNames(boxes).map((c) => {
        const w = c.w * transform.k, size = Math.max(11, Math.min(20, (w / 190) * 12.5)), tall = size * 1.14;
        ctx.font = `700 ${size}px "Schibsted Grotesk", sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        const lines = fold(c.b.n.title, ` (${c.b.ids.length})`, w - 12, 3), wide = d3.max(lines, (t) => ctx.measureText(t).width);
        const [x, bottom] = transform.apply([c.x, c.y + c.h / 2]), left = x - (wide + 12) / 2, top = bottom - lines.length * tall;
        ctx.globalAlpha = 0.92; ctx.fillStyle = theme.stage; ctx.fillRect(left, top - 3, wide + 16, lines.length * tall + 4); ctx.globalAlpha = 1;
        ctx.fillStyle = theme['box-' + (c.b.colour + 1)]; ctx.fillRect(left, top - 2, 4, lines.length * tall + 2);
        ctx.fillStyle = theme.ink; ctx.globalAlpha = hovered && !dragged && hovered !== c.b.n && !c.b.ids.includes(hovered.id) ? 0.45 : 1;
        lines.forEach((t, i) => ctx.fillText(t, left + 10, top + i * tall)); ctx.globalAlpha = 1;
        return [left, top - 3, left + wide + 16, bottom + 1];
      });
    }

    /* The outline of a box: everything close to its papers, or to the lines joining them to the paper
       they cite. Kept until a tile in it moves. */
    const outlines = new WeakMap();
    function outline(b) {
      const spots = [b.n, ...b.ids.map((id) => byId.get(id))].map((n) => [...(gliding ? n.goal : [n.x, n.y]), n.w / 2, n.h / 2]);
      // In the Clusters view a boundary never reaches across papers outside its cluster, or a name.
      const mine = new Set([b.hub, ...b.ids]), where = (n) => (gliding ? n.goal : [n.x, n.y]);
      const inWay = mode() !== 'clusters' ? [] : [...seen.filter((n) => !mine.has(n.id)).map((n) => [...where(n), n.w / 2, n.h / 2]), ...clusterNames(liveBoxes(), where).map((c) => [c.x, c.y, c.w / 2, c.h / 2])];
      const key = [...spots, ...inWay];
      const kept = outlines.get(b.box), slack = dragged ? 3 : 0.5;
      if (kept && kept.key.length === key.length && kept.key.every((s, i) => Math.abs(s[0] - key[i][0]) < slack && Math.abs(s[1] - key[i][1]) < slack)) return kept.path;
      const CELL = 12, pad = mode() === 'clusters' ? 9 + b.colour * 4 : 14 + (b.colour % 3) * 4, // so both lines show round a shared paper
         arm = 14, edge = pad + CELL * 2;
      const x0 = d3.min(spots, (s) => s[0] - s[2]) - edge, y0 = d3.min(spots, (s) => s[1] - s[3]) - edge;
      const cols = Math.ceil((d3.max(spots, (s) => s[0] + s[2]) + edge - x0) / CELL), rows = Math.ceil((d3.max(spots, (s) => s[1] + s[3]) + edge - y0) / CELL);
      const field = new Float64Array(cols * rows).fill(-CELL * 3);
      const near = (ax, ay, bx, by, depth) => { // raises the cells inside a rectangle to `depth` where that's more
        for (let j = Math.max(0, Math.floor((ay - y0) / CELL)); j < Math.min(rows, Math.ceil((by - y0) / CELL)); j++) {
          for (let i = Math.max(0, Math.floor((ax - x0) / CELL)); i < Math.min(cols, Math.ceil((bx - x0) / CELL)); i++) {
            const d = depth(x0 + (i + 0.5) * CELL, y0 + (j + 0.5) * CELL);
            if (d > field[j * cols + i]) field[j * cols + i] = d;
          }
        }
      };
      const [hx, hy] = spots[0];
      for (const [x, y, w, h] of spots) {
        near(x - w - edge, y - h - edge, x + w + edge, y + h + edge, (px, py) => pad - Math.hypot(Math.max(0, Math.abs(px - x) - w), Math.max(0, Math.abs(py - y) - h)));
        const dx = x - hx, dy = y - hy, long = dx * dx + dy * dy;
        const reach = Math.ceil(Math.sqrt(long) / 8), crosses = inWay.some(([ox, oy, ow, oh]) => d3.range(1, reach).some((i) => Math.abs(hx + (dx * i) / reach - ox) < ow + arm && Math.abs(hy + (dy * i) / reach - oy) < oh + arm));
        if (long && !crosses) near(Math.min(x, hx) - edge, Math.min(y, hy) - edge, Math.max(x, hx) + edge, Math.max(y, hy) + edge, (px, py) => {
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
      outlines.set(b.box, { key, path });
      return path;
    }
    function paintBoxes(boxes, focus) {
      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k);
      const all = boxes.map((b) => ({ path: outline(b), hue: theme['box-' + (b.colour + 1)], about: !focus || dragged || b.n === focus || b.ids.includes(focus.id) }));
      // Lines go on last, so where boxes overlap every colour still shows.
      ctx.fillStyle = theme.stage; ctx.globalAlpha = 0.85; for (const { path } of all) ctx.fill(path); // quietens the rings behind
      for (const { path, hue, about } of all) { ctx.fillStyle = hue; ctx.globalAlpha = about ? 0.16 : 0.05; ctx.fill(path); }
      for (const { path, hue, about } of all) { ctx.strokeStyle = hue; ctx.globalAlpha = about ? 1 : 0.3; ctx.lineWidth = 2 / transform.k; ctx.stroke(path); }
      ctx.restore();
    }

    /* Puts the button for boxing up a paper beside the one being pointed at or selected. */
    let boxable = null;
    function placeBoxButton() {
      const n = !dragged && mode() === 'rings' ? hovered || selected : null;
      boxable = n && showing(n) && citersOf(n).length ? n : null;
      boxButton.hidden = !boxable;
      if (!boxable) return;
      const [x, y] = transform.apply([n.x, n.y]), half = (n.w / 2) * transform.k, size = 30;
      const previewLeft = half * 2 < PREVIEW_BELOW && x + half + 14 + Math.min(PREVIEW_W, width * 0.6) + 8 > width;
      const left = previewLeft ? x + half - 3 : x - half - size + 3; // the side the enlarged copy isn't on
      boxButton.style.transform = `translate(${Math.max(2, Math.min(width - size - 2, left))}px, ${Math.max(2, Math.min(height - size - 2, y - size / 2))}px)`;
      const count = citersOf(n).length, on = isBoxed(n);
      boxButton.classList.toggle('on', on);
      if (on) {
        boxButton.title = 'Undo this box';
        boxButton.setAttribute('aria-label', `Undo the box around ${shortCite(n)}`);
        return;
      }
      boxButton.title = `Box up with the ${count === 1 ? 'paper' : count + ' papers'} citing it`;
      boxButton.setAttribute('aria-label', `Box up ${shortCite(n)} with the ${count === 1 ? 'paper' : count + ' papers'} citing it`);
    }
    boxButton.onclick = () => { if (boxable) (isBoxed(boxable) ? unbox : boxUp)(boxable); };
    boxButton.onpointerleave = (e) => { if (e.relatedTarget !== canvas) { hovered = null; onHover(null); draw(); } };

    function paintRings() {
      ctx.save();
      ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k);
      [...rec.rings].map((r, i) => [r, i]).reverse().forEach(([r, i]) => {
        ctx.beginPath(); ctx.ellipse(0, 0, r.outer * rec.wide, r.outer / rec.wide, 0, 0, 7);
        ctx.fillStyle = theme.stage; ctx.fill();
        if (i % 2 === 0) { ctx.globalAlpha = 0.2; ctx.fillStyle = theme.edge; ctx.fill(); ctx.globalAlpha = 1; }
      });
      ctx.beginPath(); ctx.ellipse(0, 0, rec.centre * rec.wide, rec.centre / rec.wide, 0, 0, 7);
      ctx.fillStyle = theme.stage; ctx.fill();
      ctx.fillStyle = theme.seed; ctx.globalAlpha = joining() ? 0.32 : 0.1; ctx.fill();
      ctx.globalAlpha = joining() ? 1 : 0.7; ctx.strokeStyle = theme.seed; ctx.lineWidth = (joining() ? 3 : 1.5) / transform.k; ctx.stroke();
      ctx.restore();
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
      const hubs = liveBoxes().map((b) => b.n), order = hubs.length ? [...hubs, ...labelOrder.filter((n) => !hubs.includes(n))] : labelOrder;
      const first = focus ? [focus, ...order.filter((n) => n !== focus)] : order;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const n of first) {
        if (placed.length - taken.length >= 10) break;
        if (!seenSet.has(n) || !on(n) || n.w * k > 62) continue;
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
      let shown = 0, joins = [];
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
        joins = placed.map(({ box }) => [box.x + box.w / 2, box.y + box.h / 2]);
      }
      if (!readable || shown) put(n, main);
      c.strokeStyle = n.isSeed ? theme.seed : theme.ink; c.lineWidth = 3;
      c.strokeRect(main.x - 1.5, main.y - 1.5, main.w + 3, main.h + 3);

      c.fillStyle = theme.ink; c.beginPath();
      for (const [x, y] of joins) { // arrows from the citing papers to the one they cite
        const mx = main.x + main.w / 2, my = main.y + main.h / 2, dx = x - mx, dy = y - my, d = Math.hypot(dx, dy) || 1;
        const t = Math.min((main.w / 2 + 3) / Math.abs(dx || 1e-9), (main.h / 2 + 3) / Math.abs(dy || 1e-9)), px = mx + dx * t, py = my + dy * t, ux = dx / d, uy = dy / d;
        c.moveTo(px, py); c.lineTo(px + (ux - uy * 0.5) * 11, py + (uy + ux * 0.5) * 11); c.lineTo(px + (ux + uy * 0.5) * 11, py + (uy - ux * 0.5) * 11); c.closePath();
      }
      c.fill();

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
      .filter((e) => layout !== 'timeline' && !e.ctrlKey && !e.button)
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
      .on('pointerleave', (e) => { if (dragged || e.relatedTarget === boxButton) return; // still at the same tile
        hovered = null; onHover(null); draw(); })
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
      listSeen(); tidied = new Set(seen);
      onArrange(rec.arranged);
      const view = views[mode()];
      touched = !!(view && view.touched);
      if (touched) d3.select(canvas).call(zoom.transform, view.transform);
      applyForces();
    }

    return {
      setData, fit: () => { touched = false; fit(true); },
      setLayout(l) { if (l !== layout) switchTo(() => { layout = l; }); },
      setByJournal(on) { if (on !== byJournal) switchTo(() => { byJournal = on; }); },
      /* Spreads the papers showing around the whole circle, closing the gaps hidden ones left. */
      spread() {
        if (mode() !== 'rings' || !seed) return;
        if (gliding) finish(); else { sim.stop(); remember(); }
        rec.spread = rec.arranged = true; rec.tidy = false;
        rec.moved.clear();
        for (const n of nodes) if (n.hidden) rec.places.delete(n.id);
        rec.rings = []; // so the layout is worked out afresh
        views = {}; touched = false; onArrange(true);
        tidied = new Set(seen);
        applyForces();
      },
      reset() {
        try { sessionStorage.removeItem(storeKey(recordKey())); } catch { /* storage blocked */ }
        records.set(recordKey(), blank());
        rec = records.get(recordKey());
        listSeen();
        views = {}; touched = false; onArrange(false);
        if (layout !== 'timeline') applyForces();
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
