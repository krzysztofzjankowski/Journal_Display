/* Turns whatever the person pastes (DOI, link, title) into something we can look up. */
(function (root) {
  const DOI = /10\.\d{4,9}\/[^\s"]+/i;
  const VIEW_SUFFIX = /(\/(full|fulltext|full-text|abstract|abs|pdf|epdf|pdfdirect|html|meta|summary|references|figures)|\.(pdf|full|abstract|html?))$/i;

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch { return s; }
  }

  function cleanDoi(doi, fromUrl) {
    let d = doi;
    for (let before = null; before !== d;) {
      before = d;
      d = d.replace(/[.,;:'’”\]}]+$/, '');
      // Keep a closing bracket only when the DOI itself opened one.
      if (d.endsWith(')') && d.split(')').length > d.split('(').length) d = d.slice(0, -1);
      if (fromUrl) d = d.replace(/\/+$/, '').replace(VIEW_SUFFIX, '');
    }
    return d.toLowerCase();
  }

  function fromUrl(url) {
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    const path = safeDecode(url.pathname);
    let m;

    if (host.startsWith('scholar.google.')) {
      return { kind: 'unsupported', reason: 'Google Scholar links don’t say which article they point to. Paste the article’s DOI or title instead.' };
    }
    if (host.endsWith('openalex.org') && (m = /\b(W\d+)\b/i.exec(path))) return { kind: 'openalex', value: m[1].toUpperCase() };

    for (const text of [path, ...[...url.searchParams.values()], safeDecode(url.hash)]) {
      if ((m = DOI.exec(text))) {
        let doi = cleanDoi(m[0], true);
        // Oxford adds its own article number after the DOI.
        if (host === 'academic.oup.com') doi = doi.replace(/\/\d{5,}$/, '');
        return { kind: 'doi', value: doi };
      }
    }
    if (host === 'arxiv.org' && (m = /^\/(?:abs|pdf|html)\/(.+?)(?:v\d+)?(?:\.pdf)?\/?$/.exec(path))) return { kind: 'doi', value: '10.48550/arxiv.' + m[1].toLowerCase() };
    if (host === 'nature.com' && (m = /^\/articles\/([^/]+?)(?:\.pdf)?\/?$/.exec(path))) return { kind: 'doi', value: '10.1038/' + m[1].toLowerCase() };
    if (host === 'jstor.org' && (m = /^\/stable\/(?:pdf\/)?(\d+)/.exec(path))) return { kind: 'doi', value: '10.2307/' + m[1] };
    if (host.endsWith('sciencedirect.com') && (m = /\/pii\/([SB][0-9X]+)/i.exec(path))) return { kind: 'pii', value: m[1].toUpperCase() };
    if (host === 'pubmed.ncbi.nlm.nih.gov' && (m = /^\/(\d+)/.exec(path))) return { kind: 'pmid', value: m[1] };
    if (/(^|\.)ncbi\.nlm\.nih\.gov$/.test(host) && (m = /\/(PMC\d+)/i.exec(path))) return { kind: 'pmcid', value: m[1].toUpperCase() };

    return { kind: 'unsupported', reason: 'That link doesn’t contain a DOI. Paste the DOI (usually printed near the title) or the article’s title.' };
  }

  function identify(input) {
    const text = String(input || '').trim();
    if (!text) return { kind: 'empty' };
    if (/^W\d{4,}$/i.test(text)) return { kind: 'openalex', value: text.toUpperCase() };

    const looksLikeUrl = /^https?:\/\//i.test(text) || (/^[\w-]+(\.[\w-]+)+\/\S*$/.test(text) && !/^10\./.test(text));
    if (looksLikeUrl && !/\s/.test(text)) {
      try { return fromUrl(new URL(/^https?:/i.test(text) ? text : 'https://' + text)); } catch { /* fall through */ }
    }
    const m = DOI.exec(text);
    if (m) return { kind: 'doi', value: cleanDoi(m[0], false) };
    return { kind: 'title', value: text };
  }

  root.identify = identify;
  if (typeof module !== 'undefined') module.exports = { identify };
})(typeof window !== 'undefined' ? window : globalThis);
