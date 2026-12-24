/* Pure data: works out who cites whom among the loaded papers. No drawing here. */
(function (root) {
  /* `layers` is a list of lists: papers citing the article, papers citing those, and so on.
     `added` holds any other articles put at the centre with it. */
  function buildNetwork(seed, layers, added = []) {
    const byId = new Map([[seed.id, { ...seed, isSeed: true, layer: 0 }]]);
    for (const p of added) if (!byId.has(p.id)) byId.set(p.id, { ...p, isSeed: true, layer: 0 });
    layers.forEach((papers, i) => {
      for (const p of papers) if (!byId.has(p.id)) byId.set(p.id, { ...p, isSeed: false, layer: i + 1 });
    });

    const nodes = [...byId.values()];
    const links = [];
    for (const n of nodes) { n.links = 0; n.neighbours = new Set(); n.citedBy = new Set(); }
    for (const n of nodes) {
      for (const ref of new Set(n.references)) {
        const target = byId.get(ref);
        if (!target || target === n) continue;
        const spoke = target.isSeed || n.isSeed;
        links.push({ source: n.id, target: ref, spoke });
        n.neighbours.add(ref);
        target.neighbours.add(n.id);
        target.citedBy.add(n.id); // one direction only, unlike `neighbours`
        if (!spoke) { n.links++; target.links++; }
      }
    }
    return { nodes, links, byId };
  }

  /* Of the papers still showing, keeps those cited by at least `least` others, and the ones citing
     them. Citing an article at the centre doesn't count, as every paper does that. */
  function hideUnclustered({ nodes, byId }, least = 1) {
    const kept = new Set();
    for (const n of nodes) {
      if (n.isSeed || n.hidden) continue;
      const citers = [...n.citedBy].filter((id) => !byId.get(id).isSeed && !byId.get(id).hidden);
      if (citers.length >= least) { kept.add(n.id); for (const id of citers) kept.add(id); }
    }
    for (const n of nodes) if (!n.isSeed && !kept.has(n.id)) n.hidden = true;
  }

  const PARTICLES = /^(van|von|der|den|de|del|della|di|da|dos|du|la|le|ter|ten|bin|al)$/i;
  function surname(name) {
    const parts = name.trim().split(/\s+/);
    let i = parts.length - 1;
    while (i > 1 && PARTICLES.test(parts[i - 1])) i--;
    return parts.slice(i).join(' ');
  }

  function shortCite(p) {
    const a = p.authors;
    const who = a.length === 0 ? p.title.split(' ').slice(0, 3).join(' ')
      : a.length === 1 ? surname(a[0])
      : a.length === 2 ? `${surname(a[0])} & ${surname(a[1])}`
      : `${surname(a[0])} et al.`;
    return p.year ? `${who} ${p.year}` : who;
  }

  function toCsv(papers) {
    const cell = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t]/.test(s)) s = "'" + s; // stop spreadsheets running it as a formula
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [['Title', 'Authors', 'Year', 'Publication', 'Subject', 'Times cited', 'Layer', 'Links to other papers on map', 'DOI', 'OpenAlex ID']];
    for (const p of papers) rows.push([p.title, p.authors.join('; '), p.year, p.venue, p.subject, p.citations, p.layer, p.links, p.doi, p.id]);
    return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
  }

  root.network = { buildNetwork, hideUnclustered, shortCite, toCsv };
  if (typeof module !== 'undefined') module.exports = { buildNetwork, hideUnclustered, shortCite, toCsv, surname };
})(typeof window !== 'undefined' ? window : globalThis);
