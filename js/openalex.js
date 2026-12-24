/* All network access lives here. Swap this file to use another citation source. */
(function (root) {
  const API = 'https://api.openalex.org';
  const FIELDS = 'id,doi,title,publication_year,cited_by_count,type,authorships,primary_location,open_access,referenced_works,primary_topic,abstract_inverted_index';
  const PAGE = 100;       // the API's maximum page size
  const PAGING_CAP = 10000; // the API's limit for numbered pages

  class LookupError extends Error {}

  const shortId = (id) => String(id || '').split('/').pop();

  function plain(text) {
    return String(text || '').replace(/<\/?[a-z][^>]*>/gi, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  }

  /* OpenAlex stores abstracts as { word: [positions] }. */
  function abstractText(index) {
    if (!index) return '';
    const words = [];
    for (const [word, places] of Object.entries(index)) for (const i of places) words[i] = word;
    return plain(words.filter(Boolean).join(' ')).replace(/^(abstract|summary|résumé|resumen)\b[\s:.\-–—]*/i, '');
  }

  const ABBREVIATION = /(?:^|[\s(])(?:[A-Z]|e\.g|i\.e|cf|vs|etc|al|Dr|Mr|Mrs|Ms|Prof|St|No|Vol|pp|ca|approx|Fig|U\.S|U\.K)\.$/;
  function firstSentence(text) {
    const end = /[.!?]+["'’”)\]]*(?=\s|$)/g;
    for (let m; (m = end.exec(text));) {
      const upTo = text.slice(0, m.index + m[0].length);
      if (m[0] === '.' && ABBREVIATION.test(upTo)) continue;
      return upTo;
    }
    return text;
  }

  function toPaper(w) {
    const authors = (w.authorships || []).map((a) => (a.author && a.author.display_name) || a.raw_author_name).filter(Boolean);
    const topic = w.primary_topic;
    return {
      id: shortId(w.id),
      doi: w.doi ? w.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '') : null,
      title: plain(w.title) || 'Untitled',
      year: w.publication_year || null,
      citations: w.cited_by_count || 0,
      type: w.type || '',
      authors,
      venue: (w.primary_location && w.primary_location.source && w.primary_location.source.display_name) || '',
      openUrl: (w.open_access && w.open_access.oa_url) || null,
      subject: (topic && topic.subfield && topic.subfield.display_name) || 'Unclassified',
      firstSentence: firstSentence(abstractText(w.abstract_inverted_index)),
      references: (w.referenced_works || []).map(shortId),
    };
  }

  function apiKey() {
    try { return localStorage.getItem('openalex_key') || ''; } catch { return ''; }
  }

  async function get(path, params = {}, signal) {
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const key = apiKey();
    if (key) url.searchParams.set('api_key', key);

    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetch(url, { signal });
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        throw new LookupError('Couldn’t reach OpenAlex. Check your connection, then try again.');
      }
      if (res.status !== 429 && res.status < 500) break;
      let reason = '';
      try { reason = (await res.clone().json()).reason || ''; } catch { /* no body */ }
      if (reason === 'daily_budget' || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
      if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
    }
    if (res.status === 404) return null;
    if (res.status === 429) {
      throw new LookupError(key
        ? 'Your OpenAlex allowance is used up for now. It resets at midnight UTC.'
        : 'The free OpenAlex allowance is used up for now. Add a free API key under Settings for ten times more.');
    }
    if (res.status === 401 || res.status === 403) throw new LookupError('OpenAlex refused the request. Check the API key under Settings.');
    if (!res.ok) throw new LookupError(`OpenAlex returned an error (${res.status}). Try again in a minute.`);
    return res.json();
  }

  async function doiFromPii(pii, signal) {
    try {
      const res = await fetch(`https://api.crossref.org/works?filter=alternative-id:${encodeURIComponent(pii)}&select=DOI&rows=1`, { signal });
      const item = res.ok && (await res.json()).message.items[0];
      return item ? item.DOI : null;
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      return null;
    }
  }

  /* Returns the paper, or null when OpenAlex has no record of it. */
  async function findPaper(target, signal) {
    let ref;
    if (target.kind === 'pii') {
      const doi = await doiFromPii(target.value, signal);
      if (!doi) throw new LookupError('Couldn’t find the DOI behind that ScienceDirect link. Paste the DOI itself.');
      ref = 'doi:' + doi;
    } else if (target.kind === 'openalex') ref = target.value;
    else ref = `${target.kind}:${target.value}`;
    const w = await get('/works/' + ref.split('/').map(encodeURIComponent).join('/').replace('%3A', ':'), { select: FIELDS }, signal);
    return w && toPaper(w);
  }

  async function searchTitle(title, signal) {
    const data = await get('/works', { search: title, per_page: 6, select: FIELDS }, signal);
    return ((data && data.results) || []).map(toPaper);
  }

  /* Fetches numbered pages [from, from + pages) of the works that cite `id`. */
  async function citingPapers(id, { order, from, pages }, signal) {
    const sort = order === 'newest' ? 'publication_date:desc' : 'cited_by_count:desc';
    const one = (page) => get('/works', { filter: 'cites:' + id, sort, per_page: PAGE, page, select: FIELDS }, signal);
    const first = await one(from);
    const total = first.meta.count;
    const last = Math.min(from + pages - 1, Math.ceil(Math.min(total, PAGING_CAP) / PAGE));
    const rest = [];
    for (let p = from + 1; p <= last; p++) rest.push(one(p));
    const all = [first, ...(await Promise.all(rest))];
    return {
      total,
      papers: all.flatMap((d) => d.results).map(toPaper),
      nextPage: last * PAGE < Math.min(total, PAGING_CAP) ? last + 1 : null,
    };
  }

  /* The next layer out: papers citing any of `papers`, leaving out those that cite anything nearer.
     `nearer` is a list of layers, starting with the article itself. */
  async function nextLayer(papers, nearer, { order, limit }, signal) {
    const sort = order === 'newest' ? 'publication_date:desc' : 'cited_by_count:desc';
    const seed = nearer[0][0];
    const known = new Set([...nearer.flat(), ...papers].map((p) => p.id));
    const tooNear = new Set(nearer.flat().map((p) => p.id));
    const batches = [];
    for (let i = 0; i < papers.length; i += 50) batches.push(papers.slice(i, i + 50));
    const found = new Map();
    await Promise.all(batches.map(async (batch) => {
      const filter = `cites:${batch.map((p) => p.id).join('|')},cites:!${seed.id}`;
      const data = await get('/works', { filter, sort, per_page: PAGE, select: FIELDS }, signal);
      for (const p of data.results.map(toPaper)) {
        if (!known.has(p.id) && !p.references.some((r) => tooNear.has(r))) found.set(p.id, p);
      }
    }));
    const rank = order === 'newest' ? (a, b) => (b.year || 0) - (a.year || 0) || b.citations - a.citations : (a, b) => b.citations - a.citations;
    return [...found.values()].sort(rank).slice(0, limit);
  }

  /* How many papers, out of everything OpenAlex lists, cite several articles in common. `articles` is
     a list of { id, total }, where `total` is how many papers cite that one. Returns how many cite all
     of them, how many cite at least one, and with three or four articles, each pair. */
  async function sharedCitations(articles, signal) {
    const count = async (filter) => (await get('/works', { filter, per_page: 1, select: 'id' }, signal)).meta.count;
    const citingAll = (list) => count(list.map((a) => 'cites:' + a.id).join(','));
    if (articles.length === 2) {
      const all = await citingAll(articles);
      return { all, any: articles[0].total + articles[1].total - all, pairs: [] };
    }
    const pairs = articles.length > 4 ? [] : articles.flatMap((a, i) => articles.slice(i + 1).map((b) => [a, b]));
    const [all, any, ...both] = await Promise.all([citingAll(articles), count('cites:' + articles.map((a) => a.id).join('|')), ...pairs.map(citingAll)]);
    return { all, any, pairs: pairs.map(([a, b], i) => ({ ids: [a.id, b.id], count: both[i] })) };
  }

  root.openalex = { findPaper, searchTitle, citingPapers, nextLayer, sharedCitations, LookupError };
  if (typeof module !== 'undefined') module.exports = { toPaper, plain, firstSentence };
})(typeof window !== 'undefined' ? window : globalThis);
