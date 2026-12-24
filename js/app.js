(function () {
  const { findPaper, searchTitle, citingPapers, nextLayer, sharedCitations, LookupError } = openalex;
  const { buildNetwork, hideUnclustered, shortCite, toCsv } = network;
  const { networkStats, keyDevelopment } = stats;
  const PAGES_PER_LOAD = 3; // 100 papers a page
  const OUTER_LAYER = 150; // most papers shown in each of layers 2 and 3
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => n.toLocaleString('en-GB');

  const state = { seed: null, papers: [], added: [], net: null, total: 0, nextPage: null, order: 'cited', selected: null, depth: 1, outer: [], least: 0, years: [], from: null, to: null, size: 0 };
  let request = null, previewed = null, citingTimer = 0;

  const map = createMap($('map'), {
    onSelect: (n) => select(n && n.id !== state.seed.id ? n : null),
    onCentre: (n, joins) => (joins ? addCentre(n) : removeCentre(n.id)),
    topSpace: () => $('controls').offsetHeight,
    boxButton: $('box'),
    onArrange: (moved) => { $('reset').disabled = !moved; },
    onHover(n) {
      if (n === previewed) return;
      previewed = n;
      clearTimeout(citingTimer);
      $('tip').hidden = !n;
      if (!n) return;
      map.preview($('tip'), n, false);
      // A short pause, so sweeping across the map doesn't flash up every paper's citations.
      // Everything in layer 1 cites the central article, so it only shows itself.
      if (!n.isSeed) citingTimer = setTimeout(() => map.preview($('tip'), n, true), 180);
    },
  });

  // Every value from the API goes in as text, never as HTML.
  function el(tag, text, props = {}) {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    return Object.assign(e, props);
  }
  function byline(p) {
    const a = p.authors;
    const who = a.length > 3 ? `${a.slice(0, 3).join(', ')} and ${a.length - 3} more` : a.join(', ');
    return [who, p.year].filter(Boolean).join(', ');
  }
  function link(text, href) {
    return /^https?:\/\//i.test(href) ? el('a', text, { href, target: '_blank', rel: 'noopener noreferrer' }) : el('span', text);
  }

  function status(message, kind) {
    for (const node of [$('status'), $('start-status')]) {
      node.textContent = message || '';
      node.className = 'status' + (kind ? ' ' + kind : '');
    }
  }
  function busy(on) {
    for (const f of document.querySelectorAll('form.lookup')) f.querySelector('button').disabled = on;
    $('more').disabled = on; $('order').disabled = on; $('depth').disabled = on;
  }

  /* Runs one lookup at a time; starting another cancels it. */
  async function run(message, work) {
    if (request) request.abort();
    const mine = (request = new AbortController());
    busy(true); status(message, 'busy');
    try {
      await work(mine.signal);
      if (request === mine) status('');
    } catch (e) {
      if (e.name === 'AbortError' || request !== mine) return;
      if (!(e instanceof LookupError)) console.error(e);
      status(e instanceof LookupError ? e.message : 'Something went wrong while building the map. Try again.', 'error');
    } finally {
      if (request === mine) { request = null; busy(false); }
    }
  }

  function lookUp(input) {
    const target = identify(input);
    $('choices').replaceChildren();
    if (target.kind === 'empty') return status('Paste a DOI, link or title first.', 'error');
    if (target.kind === 'unsupported') return status(target.reason, 'error');
    if (target.kind === 'title') {
      return run('Searching for that title…', async (signal) => {
        const found = await searchTitle(target.value, signal);
        if (!found.length) throw new LookupError('No article found with that title. Try its DOI.');
        showStart(); offer(found);
      });
    }
    return run('Finding the article…', async (signal) => {
      const seed = await findPaper(target, signal);
      if (!seed) throw new LookupError(`OpenAlex has no record of ${target.value}. Check it for typos, or try the title.`);
      await open(seed, signal);
    });
  }

  function offer(papers) {
    const list = el('ul');
    for (const p of papers) {
      const b = el('button', null, { type: 'button' });
      b.append(el('strong', p.title), el('span', [byline(p), p.venue].filter(Boolean).join('. ')));
      b.onclick = () => run('Loading citing papers…', (signal) => open(p, signal));
      const li = el('li'); li.append(b); list.append(li);
    }
    $('choices').replaceChildren(el('h2', 'Which article is it?'), list);
  }

  /* Makes a paper on the map the new central article. */
  function centreOn(n) {
    if (!n.citations) {
      select(n);
      return status(`Nothing cites “${n.title}” yet, so it can’t be the centre of a map.`, 'error');
    }
    run(`Loading papers that cite “${n.title}”…`, (signal) => open(n, signal));
  }

  /* Puts another paper at the centre beside the main article, with the papers citing it. Each entry
     in `state.added` is separate from the main article's data, so removing one leaves no trace. */
  function addCentre(n) {
    const back = (message) => { map.sendBack(n.id); status(message, 'error'); };
    if (!n.citations) return back(`Nothing cites “${n.title}” yet, so there’s nothing to add.`);
    const seed = state.seed;
    run(`Loading papers that cite “${n.title}”…`, async (signal) => {
      try {
        const batch = await citersOf(n, signal);
        if (!batch.total) throw new LookupError(`OpenAlex lists no papers citing “${n.title}” yet, so there’s nothing to add.`);
        if (state.seed !== seed || state.added.some((a) => a.paper.id === n.id)) return;
        state.added.push({ paper: n, papers: batch.papers, total: batch.total, nextPage: batch.nextPage });
      } catch (e) { map.sendBack(n.id); throw e; }
      state.outer = []; // layer 1 has grown, so the outer layers need finding again
      refresh();
      await deepen(signal);
    });
  }
  function removeCentre(id) {
    state.added = state.added.filter((a) => a.paper.id !== id);
    state.outer = [];
    refresh();
    if (state.depth > 1) run('Loading…', deepen); else status('');
  }
  /* Every article at the centre, with the papers citing it loaded so far. */
  const centres = () => [{ paper: state.seed, papers: state.papers, total: state.total }, ...state.added];
  const layerOne = () => centres().flatMap((c) => c.papers);

  const opened = new Map(); // articles already looked up, so going back to one is instant
  async function citersOf(paper, signal) {
    const visit = paper.id + state.order;
    if (!opened.has(visit)) opened.set(visit, await citingPapers(paper.id, { order: state.order, from: 1, pages: PAGES_PER_LOAD }, signal));
    return opened.get(visit);
  }

  async function open(seed, signal, keep = []) {
    if (!opened.has(seed.id + state.order)) status('Loading citing papers…', 'busy');
    const batch = await citersOf(seed, signal);
    if (!batch.total) throw new LookupError(`OpenAlex lists no papers citing “${seed.title}” yet, so there’s nothing to map.`);
    const added = [];
    for (const paper of keep) added.push({ paper, ...(await citersOf(paper, signal)) });
    Object.assign(state, { seed, added, papers: batch.papers, total: batch.total, nextPage: batch.nextPage, outer: [] });
    const hash = '#' + (seed.doi || seed.id);
    if (safeHash() !== hash.slice(1)) history.pushState(null, '', '#' + encodeURI(hash.slice(1)));
    document.title = `${shortCite(seed)}: citation map`;
    document.body.classList.remove('starting');
    $('q').value = seed.doi || seed.title;
    refresh();
    await deepen(signal);
  }

  /* Fetches whichever outer layers the slider asks for and we don't have yet. */
  async function deepen(signal) {
    try {
      while (state.outer.length < state.depth - 1) {
        const near = new Set(centres().map((c) => c.paper.id));
        const first = [...new Map(layerOne().filter((p) => !near.has(p.id)).map((p) => [p.id, p])).values()];
        const layers = [centres().map((c) => c.paper), first, ...state.outer];
        const last = layers.pop();
        status(`Loading layer ${layers.length + 1}…`, 'busy');
        state.outer.push(last.length ? await nextLayer(last, layers, { order: state.order, limit: OUTER_LAYER }, signal) : []);
        refresh();
      }
    } catch (e) {
      if (e.name !== 'AbortError') setDepth(state.outer.length + 1);
      throw e;
    }
  }

  const DEPTHS = ['', 'Papers citing your article', 'Plus papers citing those', 'Plus papers citing those in turn'];
  function setDepth(d) {
    state.depth = d;
    $('depth').value = d; showDepth(d);
  }
  function showDepth(d) {
    $('depth-value').textContent = d;
    $('depth').setAttribute('aria-valuetext', `${d}. ${DEPTHS[d]}`);
    $('depth-control').title = DEPTHS[d];
  }

  function loadMore() {
    run('Loading more papers…', async (signal) => {
      const growing = [state, ...state.added].filter((c) => c.nextPage);
      const batches = await Promise.all(growing.map((c) => citingPapers((c.paper || c.seed).id, { order: state.order, from: c.nextPage, pages: PAGES_PER_LOAD }, signal)));
      growing.forEach((c, i) => { c.papers = c.papers.concat(batches[i].papers); c.nextPage = batches[i].nextPage; });
      state.outer = []; // layer 1 has grown, so the outer layers need finding again
      refresh();
      await deepen(signal);
    });
  }

  function refresh() {
    state.net = buildNetwork(state.seed, [layerOne(), ...state.outer.slice(0, state.depth - 1)], state.added.map((a) => a.paper));
    state.selected = null;
    setYears(); setSizes(); markHidden();
    const [from, to] = map.setData(state.net);
    $('year-from').textContent = from; $('year-to').textContent = to;

    const sizes = [1, 2, 3].map((l) => state.net.nodes.filter((n) => n.layer === l).length);
    const shown = sizes[0], loaded = Math.min(state.depth, state.outer.length + 1);
    const linked = state.net.links.filter((l) => !l.spoke).length;
    $('seed').replaceChildren(...card(state.seed), ...addedList());
    const citers = (c) => `${fmt(c.papers.length)}${c.papers.length < c.total ? ` of ${fmt(c.total)}` : ''} citing ${shortCite(c.paper)}`;
    const first = state.added.length ? `${fmt(shown)} papers`
      : shown < state.total ? `Showing ${fmt(shown)} of ${fmt(state.total)} citing papers` : `${fmt(shown)} citing papers`;
    const made = state.added.length ? ` That’s ${centres().map(citers).join(', and ')}${layerOne().length > shown ? ', with any overlap counted once' : ''}.` : '';
    const which = state.order === 'newest' ? 'newest' : 'most cited';
    const outer = sizes.slice(1, loaded).map((n, i) => (n ? `Layer ${i + 2} adds the ${fmt(n)} ${which} papers found citing layer ${i + 1}.` : `No papers found for layer ${i + 2}.`));
    $('count').textContent = loaded === 1
      ? `${first}, with ${fmt(linked)} citations between them.${made}`
      : `${first} in layer 1.${made} ${outer.join(' ')} ${fmt(linked)} citations connect them all.`;
    $('more').hidden = !state.nextPage && !state.added.some((a) => a.nextPage);

    $('filter').value = $('subject').value = $('layer').value = '';
    fillFilters(); showLimits(); showStats(); loadShared();
    showSelected(); renderList();
  }

  /* Sets the year slider's stops to the years of the loaded papers, keeping the chosen years. */
  function setYears() {
    const years = state.years = [...new Set(state.net.nodes.filter((n) => !n.isSeed && n.year).map((n) => n.year))].sort((a, b) => a - b);
    let low = state.from == null ? 0 : years.findIndex((y) => y >= state.from);
    let high = state.to == null ? years.length - 1 : years.findLastIndex((y) => y <= state.to);
    // A range with none of this article's papers in it would leave an empty map, so start afresh.
    if (low < 0 || high < low) { state.from = state.to = null; low = 0; high = years.length - 1; }
    $('year-low').max = $('year-high').max = Math.max(1, years.length - 1);
    $('year-low').value = low; $('year-high').value = Math.max(0, high);
    $('years').hidden = years.length < 2;
  }

  /* Sets the cluster slider's stops, up to the most times any paper is cited on this map. */
  const SIZES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200];
  function setSizes() {
    const most = d3.max(state.net.nodes, (n) => (n.isSeed ? 0 : [...n.citedBy].filter((id) => !state.net.byId.get(id).isSeed).length)) || 0;
    state.sizes = SIZES.filter((n) => n <= most);
    const at = Math.max(0, d3.bisectRight(state.sizes, state.size) - 1);
    state.size = state.sizes[at];
    $('size').max = Math.max(1, state.sizes.length - 1); $('size').value = at;
    $('size-control').hidden = most < 1;
  }

  /* Updates the text beside the sliders, and the note saying what they hide. */
  function showLimits() {
    const n = state.least;
    $('least-value').textContent = !n ? 'All' : n >= 1000 ? '1,000+' : fmt(n);
    $('least').setAttribute('aria-valuetext', n ? `Cited by at least ${fmt(n)} in all literature` : 'All papers');

    $('size-value').textContent = state.size ? `${state.size}+` : 'All';
    $('size').setAttribute('aria-valuetext', state.size ? `Clusters with at least ${state.size} citing ${state.size === 1 ? 'paper' : 'papers'}` : 'All papers');

    const last = state.years.length - 1, low = +$('year-low').value, high = +$('year-high').value;
    const from = state.years[low], to = state.years[high];
    if (last > 0) {
      $('years-value').textContent = from === to ? from : `${from}\u2013${to}`;
      $('year-low').setAttribute('aria-valuetext', String(from)); $('year-high').setAttribute('aria-valuetext', String(to));
      $('years').style.setProperty('--low', low / last); $('years').style.setProperty('--high', high / last);
    }

    const limited = state.from != null || state.to != null, note = $('limits-note');
    note.hidden = !state.net || (!n && !limited && !state.size);
    if (note.hidden) return;
    const rules = [];
    if (limited) rules.push(from === to ? `from ${from}` : `from ${from} to ${to}`);
    if (n) rules.push(`cited by at least ${fmt(n)} in all literature`);
    if (state.size) rules.push(`in a cluster with at least ${fmt(state.size)} citing ${state.size === 1 ? 'paper' : 'papers'}`);
    const undated = limited ? state.net.nodes.filter((p) => !p.isSeed && !p.year).length : 0;
    note.textContent = `${fmt(papers().length)} of the ${fmt(state.net.nodes.filter((p) => !p.isSeed).length)} loaded papers are ${[rules.slice(0, -1).join(', '), rules[rules.length - 1]].filter(Boolean).join(' and ')}. The rest are hidden${undated ? `, including ${fmt(undated)} with no date` : ''}.`;
  }

  /* Lists the subjects and layers now showing, keeping the current choice where it still applies. */
  function fillFilters() {
    const fill = (id, all, options) => {
      const was = $(id).value;
      $(id).replaceChildren(el('option', all, { value: '' }), ...options.map(([value, text]) => el('option', text, { value })));
      $(id).value = options.some(([value]) => String(value) === was) ? was : '';
    };
    const subjects = d3.rollups(papers(), (v) => v.length, (p) => p.subject).sort((a, b) => b[1] - a[1]);
    fill('subject', 'All subjects', subjects.map(([s, n]) => [s, `${s} (${fmt(n)})`]));
    const loaded = Math.min(state.depth, state.outer.length + 1);
    $('layer-filter').hidden = loaded === 1;
    $('layer-key').hidden = loaded === 1;
    $('layer-3-mark').hidden = $('layer-3-name').hidden = loaded < 3;
    fill('layer', 'All layers', d3.range(1, loaded + 1).map((l) => [l, `Layer ${l} (${fmt(papers().filter((p) => p.layer === l).length)})`]));
  }

  const papers = () => state.net.nodes.filter((n) => !n.isSeed && !n.hidden);

  /* Leaves out papers cited too little or outside the chosen years. The article itself always stays.
     Undated papers show only while every year does. */
  function markHidden() {
    const { from, to, least } = state;
    const outside = (n) => (from != null && !(n.year >= from)) || (to != null && !(n.year && n.year <= to));
    for (const n of state.net.nodes) n.hidden = !n.isSeed && (n.citations < least || outside(n));
    if (state.size) hideUnclustered(state.net, state.size);
  }

  const percent = (n, of) => (of ? `${((n / of) * 100).toLocaleString('en-GB', { maximumFractionDigits: 1 })}%` : '–');
  function rows(id, list) {
    $(id).replaceChildren(...list.filter(Boolean).map(([name, value, note, button]) => {
      const row = el('div'), term = el('dt', name);
      if (note) term.append(el('small', note));
      const cell = el('dd', value);
      if (button) cell.append(button);
      row.append(term, cell);
      return row;
    }));
  }

  /* How far the central articles are cited by the same papers. This counts every citing paper, not
     only the ones loaded, so it's asked for separately, once for each set of articles. */
  const shared = new Map();
  const sharedKey = () => centres().map((c) => c.paper.id).sort().join(' ');
  async function loadShared() {
    const key = sharedKey(), had = shared.get(key);
    if (centres().length < 2 || (had && !had.error)) return;
    shared.set(key, { loading: true });
    try {
      shared.set(key, await sharedCitations(centres().map((c) => ({ id: c.paper.id, total: c.total }))));
    } catch (e) {
      shared.set(key, { error: e instanceof LookupError ? e.message : 'Something went wrong while counting these.' });
    }
    if (state.net && sharedKey() === key) showStats();
  }
  function showShared(onMap) {
    const all = centres(), n = all.length, got = shared.get(sharedKey());
    $('shared').classList.toggle('off', n < 2);
    if (n < 2) {
      $('shared-note').textContent = 'Add a second central article to see how many papers cite both. Drag a paper into the Central Article circle, or select it and choose “Add to the centre”.';
      return rows('stats-shared', [['Papers citing both', '–'], ['Share of all citing papers', '–']]);
    }
    const those = n === 2 ? 'both' : `all ${['three', 'four', 'five', 'six'][n - 3] || n}`;
    if (!got || got.loading || got.error) {
      $('shared-note').textContent = got && got.error ? got.error : 'Counting…';
      return rows('stats-shared', [[`Papers citing ${those}`, '–'], ['Share of all citing papers', '–']]);
    }
    $('shared-note').textContent = 'Counts every citing paper OpenAlex lists, not only those loaded here.';
    const name = (id) => shortCite(all.find((c) => c.paper.id === id).paper);
    rows('stats-shared', [
      [`Papers citing ${those}`, fmt(got.all)],
      ['Share of all citing papers', percent(got.all, got.any), `${fmt(got.all)} of the ${fmt(got.any)} that cite ${n === 2 ? 'either' : 'any of them'}`],
      ...all.map((c) => [`Share of ${shortCite(c.paper)}’s citations`, percent(got.all, c.total), `${fmt(got.all)} of ${fmt(c.total)}`]),
      ...got.pairs.map((p) => [`${name(p.ids[0])} and ${name(p.ids[1])}`, fmt(p.count), 'Papers citing this pair']),
      [`Showing on the map now`, fmt(onMap), `Papers citing ${those}`],
    ]);
  }

  /* The yellow sign in the top bar. */
  function showKey(found) {
    $('key-paper').hidden = !found;
    if (!found) return;
    const { paper, citers } = found;
    $('key-title').textContent = paper.title;
    $('key-paper').title = `${paper.title}\n${byline(paper)}\nCited by ${fmt(citers)} papers here, more than any other. Shown when density is 0.1% or less and a central article has 1,000 or more citing papers.`;
    $('key-paper').onclick = () => select(paper);
  }

  /* Sets the connected groups apart on the map, each in a block of its own. Pressing again puts them back. */
  let split = false;
  const inNetwork = () => !$('group-control').hidden;
  const splitShown = () => split && inNetwork();
  const splitButton = el('button', 'Split', { type: 'button', id: 'split', title: 'Set each connected group apart on the map' });
  splitButton.setAttribute('aria-pressed', 'false');
  splitButton.onclick = () => {
    arrange(splitShown() ? false : 'groups');
    if (inNetwork()) return;
    document.querySelector('[name=layout][value=network]').click();
  };
  /* Papers go in rings by year (false), or in blocks: 'journals' or 'groups'. */
  function arrange(by) {
    split = by === 'groups';
    $('group').checked = by === 'journals';
    showArrangement();
    map.setGrouped(by);
  }
  function showArrangement() {
    $('spread').hidden = !inNetwork() || split || $('group').checked; // only for the rings
    splitButton.setAttribute('aria-pressed', String(splitShown()));
    splitButton.title = splitShown() ? 'Put the groups back together' : 'Set each connected group apart on the map';
    if (splitShown() && $('stage').getBoundingClientRect().bottom < 120) $('stage').scrollIntoView(); // on a phone the map is above
  }

  /* The right-hand column: figures for whatever the map is showing now. */
  function showStats() {
    const s = networkStats(state.net, Math.max(1, state.size));
    const share = (n, of) => (of ? `${fmt(n)} (${Math.round((n / of) * 100)}%)` : fmt(n));
    const decimal = (n, places) => n.toLocaleString('en-GB', { maximumFractionDigits: places, minimumFractionDigits: places });
    showShared(s.citingAllCentres);
    showKey(keyDevelopment(s, Math.max(...centres().map((c) => c.total))));
    $('stats-scope').textContent = s.papers < s.loaded
      ? `For the ${fmt(s.papers)} of ${fmt(s.loaded)} loaded papers now showing. Central articles aren’t counted.`
      : `For all ${fmt(s.loaded)} papers on the map. Central articles aren’t counted.`;
    rows('stats-network', [
      ['Papers', fmt(s.papers)],
      ...(state.depth > 1 ? s.layers.slice(0, state.depth).map((n, i) => [`Papers in layer ${i + 1}`, fmt(n)]) : []),
      s.centres > 1 && ['Central articles', fmt(s.centres)],
      ['Citations between papers', fmt(s.citations)],
      ['Average citations per paper', decimal(s.average, 1)],
      ['Density', `${decimal(s.density * 100, s.density < 0.01 ? 2 : 1)}%`, 'Share of all possible pairs of papers that are linked'],
      ['Unlinked papers', share(s.unlinked, s.papers), 'Neither cite nor are cited by others here'],
      ['Years', s.years ? (s.years[0] === s.years[1] ? String(s.years[0]) : s.years.join('–')) : 'None'],
      ['Journals and other sources', fmt(s.journals)],
    ]);
    $('stats-cluster-note').textContent = `A cluster is a paper cited by at least ${fmt(Math.max(1, state.size))} ${state.size > 1 ? 'others' : 'other'} here, with the papers citing it.`;
    rows('stats-clusters', [
      ['Clusters', fmt(s.clusters)],
      ['Largest cluster', fmt(s.largest), 'Citing papers'],
      ['Average cluster', decimal(s.clusterAverage, 1), 'Citing papers'],
      ['Papers bridging clusters', share(s.bridging, s.papers), 'Cite the main paper of two or more clusters'],
      ['Connected groups', fmt(s.groups), 'Sets of papers joined by any chain of citations'],
      ['Largest connected group', share(s.largestGroup, s.papers), null, splitButton],
      ['Clustering coefficient', decimal(s.clustering, 2), 'From 0 to 1: how often two papers linked to the same paper are linked to each other'],
    ]);
    splitButton.disabled = !s.groups && !splitShown();
    $('stats-top-section').hidden = !s.top.length;
    $('stats-top').replaceChildren(...s.top.map(({ paper, citers }) => {
      const item = el('li'), b = el('button', null, { type: 'button', title: paper.title });
      b.append(el('span', shortCite(paper)), el('b', fmt(citers)));
      b.setAttribute('aria-label', `${shortCite(paper)}, cited by ${fmt(citers)} here`);
      b.onclick = () => select(paper);
      item.append(b);
      return item;
    }));
  }

  function card(p) {
    const links = el('p', null, { className: 'links' });
    if (p.doi) links.append(link('View article', 'https://doi.org/' + encodeURI(p.doi)));
    if (p.openUrl) links.append(link('Free full text', p.openUrl));
    links.append(link('OpenAlex record', 'https://openalex.org/' + p.id));
    const parts = [el('h2', p.title), el('p', byline(p)), el('p', p.venue, { className: 'venue' })];
    if (p.firstSentence) parts.push(el('p', p.firstSentence, { className: 'abstract' }));
    return [...parts, links];
  }

  /* The other articles at the centre, each with a button to take it away. */
  function addedList() {
    if (!state.added.length) return [];
    const list = el('ul', null, { className: 'added' });
    for (const { paper } of state.added) {
      const li = el('li'), text = el('span'), off = el('button', 'Remove', { type: 'button' });
      off.setAttribute('aria-label', `Remove ${paper.title} from the centre`);
      off.onclick = () => removeCentre(paper.id);
      text.append(el('strong', paper.title), el('span', byline(paper)));
      li.append(text, off); list.append(li);
    }
    return [el('h3', 'Also at the centre'), list];
  }

  function select(n) {
    state.selected = n;
    map.select(n); showSelected();
    for (const b of $('list').querySelectorAll('button')) b.setAttribute('aria-pressed', String(!!n && b.dataset.id === n.id));
  }

  /* Splits a paper's links by direction, since only the papers citing it are highlighted. */
  function onThisMap(n) {
    const by = n.citedBy.size, cites = [...n.neighbours].filter((id) => id !== state.seed.id && !n.citedBy.has(id)).length;
    const papers = (x) => `${x ? fmt(x) : 'no'} other ${x === 1 ? 'paper' : 'papers'}`;
    return `On this map, ${papers(by)} ${by === 1 ? 'cites' : 'cite'} it, and it cites ${cites ? fmt(cites) : 'none'} of the others.`;
  }

  function showSelected() {
    const box = $('selected'), n = state.selected;
    box.hidden = !n;
    if (!n) return box.replaceChildren();
    const go = el('button', 'Make this the centre', { type: 'button', className: 'primary' });
    go.disabled = !n.citations;
    go.onclick = () => centreOn(n);
    const close = el('button', 'Close', { type: 'button' });
    close.onclick = () => select(null);
    const beside = el('button', n.isSeed ? 'Remove from the centre' : 'Add to the centre', { type: 'button' });
    beside.disabled = !n.citations;
    beside.onclick = () => (n.isSeed ? removeCentre(n.id) : addCentre(n));
    const actions = el('p', null, { className: 'actions' }); actions.append(go, beside, close);
    box.replaceChildren(...card(n), el('p', `${state.net.nodes.some((m) => m.layer > 1) && !n.isSeed ? `In layer ${n.layer}. ` : ''}Cited ${fmt(n.citations)} times. ${onThisMap(n)}`), actions);
    $('panel').scrollTop = 0;
  }

  function renderList() {
    const text = $('filter').value.trim().toLowerCase(), subject = $('subject').value, layer = +$('layer').value, sort = $('sort').value;
    const by = { cited: (a, b) => b.citations - a.citations, linked: (a, b) => b.links - a.links || b.citations - a.citations, newest: (a, b) => (b.year || 0) - (a.year || 0) || b.citations - a.citations }[sort];
    const found = papers().filter((p) => (!subject || p.subject === subject) && (!layer || p.layer === layer)
      && (!text || [p.title, p.venue, ...p.authors].join(' ').toLowerCase().includes(text))).sort(by);
    const filtering = !!(text || subject || layer);
    map.highlight(filtering ? new Set(found.map((p) => p.id)) : null);
    state.visible = found;
    $('matches').textContent = filtering ? `${fmt(found.length)} ${found.length === 1 ? 'match' : 'matches'}, highlighted on the map` : '';
    $('list').replaceChildren(...found.map((p) => {
      const b = el('button', null, { type: 'button' });
      b.dataset.id = p.id;
      b.setAttribute('aria-pressed', String(p === state.selected));
      b.append(el('strong', p.title), el('span', byline(p)), el('span', sort === 'linked' ? `Linked to ${fmt(p.links)} on this map` : `Cited ${fmt(p.citations)} times`));
      b.onclick = () => select(p);
      const li = el('li'); li.append(b); return li;
    }));
  }

  function showStart() { document.body.classList.add('starting'); }

  function safeHash() {
    try { return decodeURIComponent(location.hash.slice(1)); } catch { return location.hash.slice(1); }
  }
  function route() {
    const h = safeHash();
    if (h) { if (!state.seed || (state.seed.doi || state.seed.id) !== h || document.body.classList.contains('starting')) lookUp(h); }
    else { if (request) request.abort(); showStart(); status(''); document.title = 'Citation map'; }
  }

  for (const f of document.querySelectorAll('form.lookup')) f.onsubmit = (e) => { e.preventDefault(); lookUp(f.elements.q.value); };
  for (const b of document.querySelectorAll('[data-example]')) b.onclick = () => { $('start-q').value = b.dataset.example; lookUp(b.dataset.example); };
  for (const r of document.querySelectorAll('[name=layout]')) r.onchange = () => {
    $('group-control').hidden = r.value !== 'network'; // grouping only applies to the network
    showArrangement();
    map.setLayout(r.value);
  };
  $('group').checked = false;
  $('group').onchange = () => arrange($('group').checked && 'journals');
  $('fit').onclick = () => map.fit();
  $('reset').onclick = () => map.reset();
  $('spread').onclick = () => map.spread();
  $('zoom-in').onclick = () => map.zoomBy(1.4);
  $('zoom-out').onclick = () => map.zoomBy(1 / 1.4);
  $('depth').oninput = () => showDepth(+$('depth').value);
  $('depth').onchange = () => {
    setDepth(+$('depth').value);
    refresh();
    if (state.outer.length < state.depth - 1) run('Loading…', deepen);
  };
  showDepth(1); $('depth').value = 1;
  $('more').onclick = loadMore;
  $('order').onchange = () => { state.order = $('order').value; run('Loading citing papers…', (s) => open(state.seed, s, state.added.map((a) => a.paper))); };
  /* Even steps of the slider cover small numbers finely and large ones coarsely. */
  const STEPS = [0, 1, 2, 3, 4, 5, 7, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600, 750, 1000];
  $('least').max = STEPS.length - 1; $('least').value = 0; $('size').value = 0;
  /* The sliders hide papers as they move; the lists are rebuilt once they stop. */
  let sliderFrame = 0;
  const hidePapers = (settled) => {
    markHidden(); showLimits(); showStats();
    if (state.selected && state.selected.hidden) select(null);
    map.updateHidden(settled);
    if (settled) { fillFilters(); renderList(); }
  };
  const slider = (id, read) => {
    $(id).oninput = () => {
      read();
      if (!state.net) return showLimits();
      cancelAnimationFrame(sliderFrame);
      sliderFrame = requestAnimationFrame(() => hidePapers(false));
    };
    $(id).onchange = () => { if (state.net) { cancelAnimationFrame(sliderFrame); hidePapers(true); } };
  };
  slider('least', () => { state.least = STEPS[+$('least').value]; });
  slider('size', () => { state.size = state.sizes[+$('size').value] || 0; });
  // Each dot stops at the other, so they can meet on a single year but not cross. Dragging from
  // where they meet moves whichever dot suits the direction, as only one of them can be on top.
  let met = null;
  for (const id of ['year-low', 'year-high']) {
    $(id).addEventListener('pointerdown', () => { met = $('year-low').value === $('year-high').value ? +$(id).value : null; });
    slider(id, () => {
      const at = +$(id).value;
      let low = id === 'year-low' ? at : +$('year-low').value, high = id === 'year-high' ? at : +$('year-high').value;
      if (met != null) { low = Math.min(at, met); high = Math.max(at, met); }
      else if (id === 'year-low') low = Math.min(low, high);
      else high = Math.max(low, high);
      $('year-low').value = low; $('year-high').value = high;
      state.from = low === 0 ? null : state.years[low];
      state.to = high === state.years.length - 1 ? null : state.years[high];
    });
  }
  window.addEventListener('pointerup', () => { met = null; });
  showLimits();
  $('filter').oninput = $('subject').onchange = $('layer').onchange = $('sort').onchange = renderList;
  $('csv').onclick = () => {
    const url = URL.createObjectURL(new Blob([toCsv(state.visible)], { type: 'text/csv' }));
    el('a', null, { href: url, download: `citing-${shortCite(state.seed).replace(/[^\w]+/g, '-')}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  for (const b of document.querySelectorAll('.open-settings')) b.onclick = () => {
    try { $('key').value = localStorage.getItem('openalex_key') || ''; } catch { /* storage blocked */ }
    $('settings').showModal();
  };
  $('settings').onclose = () => {
    if ($('settings').returnValue !== 'save') return;
    const key = $('key').value.trim();
    try { key ? localStorage.setItem('openalex_key', key) : localStorage.removeItem('openalex_key'); status(''); }
    catch { status('This browser is blocking storage, so the key wasn’t saved.', 'error'); }
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.selected && !$('settings').open) select(null); });
  addEventListener('popstate', route);
  addEventListener('hashchange', route);
  route();
})();
