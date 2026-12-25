const test = require('node:test');
const assert = require('node:assert/strict');
const { identify } = require('../js/identify.js');
const { toPaper, firstSentence } = require('../js/openalex.js');
const { buildNetwork, hideUnclustered, shortCite, toCsv, surname } = require('../js/network.js');

test('recognises DOIs, links and titles', () => {
  const cases = {
    '10.1068/a37268': ['doi', '10.1068/a37268'],
    'doi: 10.1068/A37268.': ['doi', '10.1068/a37268'],
    'https://doi.org/10.1111/j.0309-1317.2004.00549.x': ['doi', '10.1111/j.0309-1317.2004.00549.x'],
    'https://www.tandfonline.com/doi/full/10.1080/17450100500489189?src=recsys': ['doi', '10.1080/17450100500489189'],
    'https://onlinelibrary.wiley.com/doi/10.1111/j.0309-1317.2004.00549.x/abstract': ['doi', '10.1111/j.0309-1317.2004.00549.x'],
    'https://link.springer.com/content/pdf/10.1007/s11116-020-10143-5.pdf': ['doi', '10.1007/s11116-020-10143-5'],
    'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0123456': ['doi', '10.1371/journal.pone.0123456'],
    'https://academic.oup.com/jeg/article/doi/10.1093/jeg/lbz001/5304993': ['doi', '10.1093/jeg/lbz001'],
    '10.1016/S0140-6736(05)67890-1': ['doi', '10.1016/s0140-6736(05)67890-1'],
    '(see 10.1068/a37268)': ['doi', '10.1068/a37268'],
    'https://arxiv.org/pdf/2205.01833v2.pdf': ['doi', '10.48550/arxiv.2205.01833'],
    'https://www.nature.com/articles/s41586-020-2649-2': ['doi', '10.1038/s41586-020-2649-2'],
    'https://www.sciencedirect.com/science/article/abs/pii/S0966692313002202': ['pii', 'S0966692313002202'],
    'https://openalex.org/works/w2153919312': ['openalex', 'W2153919312'],
    'Motility: mobility as capital': ['title', 'Motility: mobility as capital'],
  };
  for (const [input, [kind, value]] of Object.entries(cases)) assert.deepEqual(identify(input), { kind, value }, input);
  assert.equal(identify('https://scholar.google.com/scholar?cites=123').kind, 'unsupported');
  assert.equal(identify('https://example.com/article/42').kind, 'unsupported');
  assert.equal(identify('  ').kind, 'empty');
});

test('copes with sparse records', () => {
  const p = toPaper({ id: 'https://openalex.org/W1', title: null, authorships: [], primary_location: null, open_access: null, primary_topic: null });
  assert.equal(p.title, 'Untitled');
  assert.equal(p.subject, 'Unclassified');
  assert.equal(shortCite(p), 'Untitled');
  assert.equal(toPaper({ id: 'W2', title: 'On <i>place</i>' }).title, 'On place');
});

test('links citing papers to the article and to each other', () => {
  const p = (id, references) => ({ id, references, citations: 1, authors: [], title: id });
  const net = buildNetwork(p('S', ['X']), [[p('A', ['S']), p('B', ['S', 'A', 'Z', 'A']), p('A', ['S'])]]);
  assert.equal(net.nodes.length, 3);
  assert.deepEqual(net.links.map((l) => [l.source, l.target, l.spoke]), [['A', 'S', true], ['B', 'S', true], ['B', 'A', false]]);
  assert.equal(net.byId.get('A').links, 1);
});

test('names and CSV', () => {
  assert.equal(surname('Ludwig van Beethoven'), 'van Beethoven');
  const csv = toCsv([{ title: '=1+1', authors: ['A, B'], year: 2020, citations: 1, links: 0, venue: 'J "x"' }]);
  assert.match(csv, /'=1\+1,"A, B",2020,"J ""x"""/);
});

test('first sentence of the abstract', () => {
  const p = toPaper({ id: 'W3', title: 'T', abstract_inverted_index: { Abstract: [0], Mobility: [1, 4], matters: [2], 'here.': [3], 'ends.': [5] } });
  assert.equal(p.firstSentence, 'Mobility matters here.');
  assert.equal(firstSentence('Following Kaufmann et al. (2004), e.g. on motility, we ask why. Then more.'), 'Following Kaufmann et al. (2004), e.g. on motility, we ask why.');
  assert.equal(firstSentence('Up 3.5 per cent in the U.K. since 2004! Next.'), 'Up 3.5 per cent in the U.K. since 2004!');
  assert.equal(firstSentence('no full stop'), 'no full stop');
  assert.equal(toPaper({ id: 'W4', abstract_inverted_index: null }).firstSentence, '');
});

test('layers', () => {
  const p = (id, references) => ({ id, references, citations: 1, authors: [], title: id });
  const net = buildNetwork(p('S', []), [[p('A', ['S'])], [p('B', ['A']), p('A', ['S'])], [p('C', ['B'])]]);
  assert.deepEqual(net.nodes.map((n) => [n.id, n.layer]), [['S', 0], ['A', 1], ['B', 2], ['C', 3]]);
  assert.deepEqual(net.links.map((l) => l.source + l.target), ['AS', 'BA', 'CB']);
});

test('rings run from the newest year outwards, without overlaps', () => {
  const { ringLayout } = require('../js/rings.js');
  const nodes = [{ id: 'S', isSeed: true, year: 2004, w: 104, h: 147, neighbours: new Set() }];
  for (let i = 0; i < 260; i++) nodes.push({ id: 'P' + i, year: i % 40 === 0 ? null : 2025 - Math.floor((i * i) / 3400), subject: 's' + (i % 4), w: 50 + (i % 30), h: (50 + (i % 30)) * 1.41, neighbours: new Set(['P' + ((i * 7) % 260)]) });
  const { places, rings, centre } = ringLayout(nodes, { wide: 1.2 });
  assert.equal(rings[0].inner, centre);
  assert.equal(places.size, nodes.length);
  assert.equal(rings[0].year, 2025);
  assert.equal(rings.at(-1).year, null);
  const radius = (n) => { const [x, y] = places.get(n.id); return Math.hypot(x / 1.2, y * 1.2); };
  for (const n of nodes) if (!n.isSeed) { const r = rings.find((g) => g.year === n.year); assert.ok(radius(n) > r.inner && radius(n) < r.outer); }
  for (const a of nodes) for (const b of nodes) if (a !== b) {
    const [ax, ay] = places.get(a.id), [bx, by] = places.get(b.id);
    assert.ok(Math.abs(ax - bx) >= (a.w + b.w) / 2 || Math.abs(ay - by) >= (a.h + b.h) / 2, a.id + ' overlaps ' + b.id);
  }
  assert.deepEqual([...ringLayout(nodes, { wide: 1.2 }).places], [...places]);
});

test('groups papers by journal without overlaps', () => {
  const { journalLayout } = require('../js/journals.js');
  const names = ['Mobilities', 'City & Community', 'The City and Community', 'Urban Studies', ''];
  const nodes = [{ id: 'S', isSeed: true, w: 104, h: 147 }];
  for (let i = 0; i < 90; i++) nodes.push({ id: 'P' + i, venue: i < 70 ? names[i % 5] : 'Lone journal ' + i, year: 2000 + (i % 20), citations: i, w: 50 + (i % 30), h: (50 + (i % 30)) * 1.41 });
  const { places, blocks } = journalLayout(nodes, { width: 900, height: 600 });
  assert.equal(places.size, 91);
  assert.deepEqual(blocks.map((b) => [b.name, b.ids.length]).sort(), [['City & Community', 28], ['Journals with one paper here', 20], ['Mobilities', 14], ['No journal listed', 14], ['Urban Studies', 14]]);
  for (const a of blocks) for (const b of blocks) if (a !== b) assert.ok(a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h);
  for (const a of nodes) for (const b of nodes) if (a !== b) {
    const [ax, ay] = places.get(a.id), [bx, by] = places.get(b.id);
    assert.ok(Math.abs(ax - bx) >= (a.w + b.w) / 2 || Math.abs(ay - by) >= (a.h + b.h) / 2);
  }
});

test('citedBy holds only the papers that cite it', () => {
  const p = (id, references) => ({ id, references, citations: 1, authors: [], title: id });
  const net = buildNetwork(p('S', []), [[p('OLD', ['S']), p('NEW', ['S', 'OLD'])]]);
  assert.deepEqual([...net.byId.get('OLD').citedBy], ['NEW']);
  assert.deepEqual([...net.byId.get('NEW').citedBy], []);
  assert.deepEqual([...net.byId.get('NEW').neighbours].sort(), ['OLD', 'S']);
});

test('several articles at the centre', () => {
  const { ringLayout } = require('../js/rings.js');
  const { journalLayout } = require('../js/journals.js');
  const p = (id, references) => ({ id, references, citations: 1, authors: [], title: id, subject: 's', venue: 'V' + (id.charCodeAt(1) % 3), year: 2010 });
  const papers = Array.from({ length: 40 }, (_, i) => p('P' + i, i % 2 ? ['S'] : ['A']));
  const net = buildNetwork(p('S', []), [[p('A', ['S']), ...papers]], [p('A', ['S']), p('B', []), p('C', [])]);
  assert.deepEqual(net.nodes.filter((n) => n.isSeed).map((n) => n.id), ['S', 'A', 'B', 'C']);
  assert.ok(net.links.every((l) => l.spoke));
  for (const n of net.nodes) { n.w = n.isSeed ? 104 : 60; n.h = n.w * 1.41; }
  const rings = ringLayout(net.nodes, { wide: 1.2 });
  for (const n of net.nodes) { const [x, y] = rings.places.get(n.id); assert.equal(Math.hypot(x / 1.2, y * 1.2) < rings.centre, n.isSeed); }
  for (const { places } of [rings, journalLayout(net.nodes, { width: 900, height: 600 })]) {
    for (const a of net.nodes) for (const b of net.nodes) if (a !== b) {
      const [ax, ay] = places.get(a.id), [bx, by] = places.get(b.id);
      assert.ok(Math.abs(ax - bx) >= (a.w + b.w) / 2 || Math.abs(ay - by) >= (a.h + b.h) / 2, a.id + ' overlaps ' + b.id);
    }
  }
});

test('only shows clusters', () => {
  const p = (id, references) => ({ id, references, citations: 1, authors: [], title: id });
  const net = buildNetwork(p('S', []), [[p('A', ['S']), p('B', ['S', 'A']), p('C', ['S', 'B']), p('ALONE', ['S'])]]);
  const showing = () => net.nodes.filter((n) => !n.hidden).map((n) => n.id);
  hideUnclustered(net);
  assert.deepEqual(showing(), ['S', 'A', 'B', 'C']);
  for (const n of net.nodes) n.hidden = n.id === 'B'; // hidden by a slider, which leaves A and C on their own
  hideUnclustered(net);
  assert.deepEqual(showing(), ['S']);
  const big = buildNetwork(p('S', []), [[p('A', ['S']), p('B', ['S', 'A']), p('C', ['S', 'A']), p('D', ['S', 'C'])]]);
  hideUnclustered(big, 2); // A has two citing it, C only one
  assert.deepEqual(big.nodes.filter((n) => !n.hidden).map((n) => n.id), ['S', 'A', 'B', 'C']);
});

test('boxes gather citing papers and keep the rest out', () => {
  const { boxLayout } = require('../js/boxes.js');
  const nodes = [{ id: 'S', isSeed: true, w: 130, h: 183 }], at = new Map([['S', [0, 0]]]);
  for (let i = 0; i < 120; i++) { nodes.push({ id: 'P' + i, w: 50 + (i % 40), h: (50 + (i % 40)) * 1.41 }); at.set('P' + i, [300 + (i % 12) * 100, (Math.floor(i / 12) - 5) * 140]); }
  const ids = (a, b) => Array.from({ length: b - a }, (_, i) => 'P' + (a + i));
  const boxes = [{ hub: 'P0', ids: ids(20, 35) }, { hub: 'P60', ids: ['P34', ...ids(80, 90)], pins: new Map([['P80', [200, 0]]]) }];
  const allowed = (n, x, y) => Math.hypot(x, y) > 250;
  const places = boxLayout(nodes, at, boxes, allowed);
  assert.equal(places.size, nodes.length);
  const box = (n, m) => { const [x, y] = places.get(n.id); return [x - n.w / 2 - m, y - n.h / 2 - m, x + n.w / 2 + m, y + n.h / 2 + m]; };
  const hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const inside = new Set(boxes.flatMap((b) => [b.hub, ...b.ids]));
  for (const a of nodes) {
    if (!a.isSeed && inside.has(a.id)) assert.ok(allowed(a, ...places.get(a.id)));
    for (const b of nodes) if (a !== b) assert.ok(!hit(box(a, inside.has(a.id) && !inside.has(b.id) && !b.isSeed ? 20 : 0), box(b, 0)), a.id + ' meets ' + b.id);
  }
  const far = (a, b) => Math.hypot(places.get(a)[0] - places.get(b)[0], places.get(a)[1] - places.get(b)[1]);
  for (const id of ids(20, 34)) assert.ok(far(id, 'P0') < 420);
  assert.ok(Math.abs(places.get('P80')[0] - places.get('P60')[0] - 200) < 1);
  assert.ok(far('P34', 'P0') < far('P0', 'P60') && far('P34', 'P60') < far('P0', 'P60'));
});

test('spreading spaces each year evenly round its ring', () => {
  const { ringLayout } = require('../js/rings.js');
  const nodes = [{ id: 'S', isSeed: true, w: 130, h: 183, neighbours: new Set() }];
  // Everything linked to one paper, which would otherwise pull it all to one side.
  for (let i = 0; i < 24; i++) nodes.push({ id: 'P' + i, year: 2020 + (i % 3), subject: 'x', w: 50, h: 70, neighbours: new Set(i ? ['P0'] : []) });
  const known = new Map(nodes.slice(1).map((n, i) => [n.id, i * 0.02]));
  const { places } = ringLayout(nodes, { known, even: true });
  for (const year of [2020, 2021, 2022]) {
    const at = nodes.filter((n) => n.year === year).map((n) => Math.atan2(places.get(n.id)[1], places.get(n.id)[0])).sort((a, b) => a - b);
    // Eight papers each, so 0.8 apart, or up to twice that where the year labels are kept clear.
    const gaps = at.map((a, i) => (i ? a - at[i - 1] : a - at[at.length - 1] + Math.PI * 2));
    assert.ok(Math.max(...gaps) < 1.6, 'a wide gap in ' + year + ': ' + Math.max(...gaps));
  }
});

test('undoing a box returns tiles to their places, or beside them if taken', () => {
  const { boxLayout } = require('../js/boxes.js');
  const nodes = ['S', 'A', 'B', 'C'].map((id) => ({ id, isSeed: id === 'S', w: 50, h: 70 }));
  const at = new Map([['S', [0, 0]], ['A', [300, 0]], ['B', [500, 0]], ['C', [510, 10]]]);
  const places = boxLayout(nodes, at, [], undefined, new Set(['A', 'B']));
  assert.deepEqual([places.get('A'), places.get('C')], [[300, 0], [510, 10]]); // C was there already
  const [x, y] = places.get('B');
  assert.ok(Math.abs(x - 510) >= 50 || Math.abs(y - 10) >= 70);
});

test('figures describe only the papers showing', () => {
  const { networkStats } = require('../js/stats.js');
  const { buildNetwork: build } = require('../js/network.js');
  const p = (id, references, year, venue) => ({ id, references, year, venue, citations: 0, authors: [], title: id });
  // B, C and D cite A; C also cites B (one triangle). F cites E. G stands alone. All cite the seed.
  const net = build(p('S', [], 2000), [[p('A', ['S'], 2005, 'J'), p('B', ['S', 'A'], 2006, 'J'), p('C', ['S', 'A', 'B'], 2008, 'K'), p('D', ['S', 'A'], 2010, 'K'), p('E', ['S'], 2011, 'K'), p('F', ['S', 'E'], 2012), p('G', ['S'], null)]]);
  const s = networkStats(net);
  assert.equal(s.papers, 7); assert.equal(s.citations, 5); assert.equal(s.unlinked, 1); assert.equal(s.journals, 2);
  assert.ok(Math.abs(s.density - 5 / 21) < 1e-9);
  assert.deepEqual(s.years, [2005, 2012]);
  assert.equal(s.clusters, 3); assert.equal(s.largest, 3); assert.equal(s.bridging, 1);
  assert.equal(s.groups, 2); assert.equal(s.largestGroup, 4);
  assert.ok(Math.abs(s.clustering - 3 / 5) < 1e-9); // pairs around A: 3, around B: 1, around C: 1
  assert.equal(s.top[0].paper.id, 'A');
  const two = build(p('S', [], 2000), [[p('A', ['S', 'T'], 2005), p('B', ['S'], 2006), p('C', ['T'], 2007)]], [p('T', [], 2001)]);
  assert.equal(networkStats(two).citingAllCentres, 1); assert.equal(networkStats(two).centres, 2);
  assert.equal(networkStats(net, 2).clusters, 1);
  net.byId.get('C').hidden = true;
  const less = networkStats(net);
  assert.equal(less.papers, 6); assert.equal(less.citations, 3); assert.equal(less.clustering, 0); assert.equal(less.loaded, 7);
  for (const n of net.nodes) if (!n.isSeed) n.hidden = true;
  const none = networkStats(net);
  assert.deepEqual([none.papers, none.average, none.density, none.largestGroup, none.years], [0, 0, 0, 0, null]);
});

test('the key development paper needs a sparse network and 1,000 citing papers', () => {
  const { keyDevelopment } = require('../js/stats.js');
  const top = [{ paper: { id: 'A' }, citers: 9 }];
  assert.equal(keyDevelopment({ density: 0.001, top }, 1000), top[0]);
  assert.equal(keyDevelopment({ density: 0.0002, top }, 5000), top[0]);
  assert.equal(keyDevelopment({ density: 0.001, top }, 999), null);
  assert.equal(keyDevelopment({ density: 0.0011, top }, 5000), null);
  assert.equal(keyDevelopment({ density: 0, top: [] }, 5000), null);
});

test('the Groups view gives each connected group a block of its own', () => {
  const { groupLayout } = require('../js/groups.js');
  const { connectedGroups } = require('../js/stats.js');
  const p = (id, references) => ({ id, references, year: 2010, citations: 0, authors: [], title: id });
  const papers = [p('X', ['S']), p('Y', ['S', 'X']), p('Z', ['S'])];
  for (let i = 0; i < 40; i++) papers.push(p('A' + i, i ? ['S', 'A' + Math.floor(i / 3)] : ['S']));
  const net = buildNetwork(p('S', []), [papers]);
  for (const n of net.nodes) { n.w = n.isSeed ? 130 : 42 + n.citedBy.size * 6; n.h = n.w * 1.4; }
  const sets = connectedGroups(net);
  assert.deepEqual(sets.map((g) => g.length), [40, 2]);
  const { places, blocks } = groupLayout(sets);
  assert.deepEqual(blocks.map((b) => b.ids.length).sort((a, b) => a - b), [2, 40]);
  assert.equal(places.size, 42);
  assert.deepEqual(blocks.map((b) => b.name).sort(), ['Group 1: A1', 'Group 2: X']);
  const all = sets.flat();
  for (const b of blocks) for (const n of all) {
    const [x, y] = places.get(n.id), inside = x - n.w / 2 >= b.x && x + n.w / 2 <= b.x + b.w && y - n.h / 2 >= b.y && y + n.h / 2 <= b.y + b.h;
    assert.equal(inside, b.ids.includes(n.id), n.id + ' and ' + b.name);
  }
  for (const a of all) for (const b of all) if (a.id < b.id) {
    const [ax, ay] = places.get(a.id), [bx, by] = places.get(b.id);
    assert.ok(Math.abs(ax - bx) >= (a.w + b.w) / 2 || Math.abs(ay - by) >= (a.h + b.h) / 2, a.id + ' overlaps ' + b.id);
  }
  assert.deepEqual(groupLayout([]).blocks, []);
  net.byId.get('A0').hidden = true; // breaks the big group into pieces
  assert.ok(connectedGroups(net).length > 2);
});

test('the Clusters view keeps five clusters apart and puts shared papers in both', () => {
  const { clusterLayout } = require('../js/clusters.js');
  const { topClusters, networkStats } = require('../js/stats.js');
  const p = (id, references) => ({ id, references, year: 2010, citations: 0, authors: [], title: 'A title for ' + id });
  const hubs = ['A', 'B', 'C', 'D', 'E', 'F'], papers = hubs.map((h) => p(h, ['S']));
  hubs.forEach((h, i) => { for (let j = 0; j < 14 - i * 2; j++) papers.push(p(h + j, ['S', h])); });
  papers.push(p('AB', ['S', 'A', 'B']), p('lone', ['S']));
  const net = buildNetwork(p('S', []), [papers]);
  for (const n of net.nodes) { n.w = 42 + n.citedBy.size * 4; n.h = n.w * 1.4; }
  const top = topClusters(net), s = networkStats(net);
  assert.deepEqual(top.map((c) => c.paper.id), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(s.top.map((t) => t.citers), [15, 13, 10, 8, 6]);
  assert.equal(s.papers - s.inTop, 6); // F, the four citing it, and the paper on its own
  const { places } = clusterLayout(top), all = [...new Set(top.flatMap((c) => [c.paper, ...c.citers]))];
  assert.equal(places.size, all.length); assert.equal(places.size, s.inTop);
  for (const a of all) for (const b of all) if (a.id < b.id) {
    const [ax, ay] = places.get(a.id), [bx, by] = places.get(b.id);
    assert.ok(Math.abs(ax - bx) >= (a.w + b.w) / 2 || Math.abs(ay - by) >= (a.h + b.h) / 2, a.id + ' overlaps ' + b.id);
  }
  assert.equal(clusterLayout([]).places.size, 0);
});
