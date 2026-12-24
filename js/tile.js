/* Lays out and draws one article as a miniature front page.
   Everything is measured on a page PAGE_W units wide, then scaled, so it stays sharp at any zoom. */
(function (root) {
  const PAGE_W = 200, PAGE_H = 282; // A4 proportions
  const M = 15, INNER = PAGE_W - M * 2, FOOT = PAGE_H - 13;
  const SERIF = '"Source Serif 4", Georgia, serif', SANS = '"Schibsted Grotesk", sans-serif';
  const LEGIBLE = 4.6; // below this many screen pixels, text is drawn as grey bars
  const measure = document.createElement('canvas').getContext('2d');
  let cache = new WeakMap();

  function wrap(text, font, size, width, maxLines) {
    measure.font = font.replace('$', size * 10); // measured large, for accuracy
    const w = (s) => measure.measureText(s).width / 10;
    const lines = [];
    let line = '';
    for (let word of text.split(' ')) {
      if (line && w(line + ' ' + word) > width) { lines.push(line); line = ''; }
      while (w(word) > width && word.length > 1) { // break words longer than a line
        let n = word.length - 1;
        while (n > 1 && w(word.slice(0, n)) > width) n--;
        lines.push(word.slice(0, n)); word = word.slice(n);
      }
      line = line ? line + ' ' + word : word;
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      let last = lines[maxLines - 1];
      while (last && w(last + '…') > width) last = last.slice(0, -1);
      lines[maxLines - 1] = last.replace(/[\s,;:.]+$/, '') + '…';
    }
    return lines.map((text) => ({ text, w: w(text) }));
  }

  function layout(p) {
    let blocks = cache.get(p);
    if (blocks) return blocks;
    blocks = [];
    let y = 20;
    const add = (text, font, size, lead, max, ink, x = M, width = INNER) => {
      const lines = wrap(text, font, size, width, max);
      blocks.push({ lines, font: font.replace('$', size), size, lead, x, y, ink });
      y += lines.length * lead;
    };
    // The year sits on the right, so a long journal name can't push it off the page.
    if (p.year) { add(String(p.year), `500 $px ${SANS}`, 9, 0, 1, 'soft', PAGE_W - M - 21, 24); }
    if (p.venue || p.type) add(p.venue || p.type, `500 $px ${SANS}`, 9, 0, 1, 'soft', M, INNER - 28);
    y += 11;
    blocks.push({ rule: y + 4 });
    y += 12;
    const size = p.title.length > 130 ? 14 : p.title.length > 75 ? 16.5 : 20;
    add(p.title, `700 $px ${SERIF}`, size, size * 1.16, 6, 'ink');
    y += 6;
    if (p.authors.length) { add(p.authors.join(', '), `400 $px ${SANS}`, 9.5, 12, 2, 'soft'); y += 9; }
    if (p.firstSentence) {
      add('Abstract', `700 $px ${SANS}`, 9, 13, 1, 'ink');
      add(p.firstSentence, `400 $px ${SERIF}`, 10.5, 13.5, Math.max(1, Math.floor((FOOT - 12 - y) / 13.5)), 'ink');
    }
    y += 9;
    // Two columns of body text, shown only as lines, fill the rest of the page.
    if (FOOT - 8 - y > 12) blocks.push({ body: y });
    blocks.push({ lines: wrap(`Cited ${p.citations.toLocaleString('en-GB')} times`, `500 $px ${SANS}`, 9, INNER, 1), font: `500 9px ${SANS}`, size: 9, lead: 10, x: M, y: FOOT - 3, ink: 'soft' });
    cache.set(p, blocks);
    return blocks;
  }

  /* Draws `p` with its top-left corner at the origin. `scale` is screen pixels per page unit. */
  function drawTile(ctx, p, band, theme, scale) {
    ctx.fillStyle = theme.page; ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.strokeStyle = theme['page-edge']; ctx.lineWidth = Math.max(0.8, 0.8 / scale); ctx.strokeRect(0, 0, PAGE_W, PAGE_H);
    ctx.fillStyle = band; ctx.fillRect(0, 0, PAGE_W, Math.max(9, Math.min(22, 3.5 / scale)));
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    for (const b of layout(p)) {
      if (b.rule) { ctx.fillStyle = theme['page-edge']; ctx.fillRect(M, b.rule, INNER, 0.8); continue; }
      if (b.body) {
        if (scale < 0.25) continue;
        ctx.fillStyle = theme['page-line'];
        const col = (INNER - 10) / 2;
        for (let c = 0; c < 2; c++) {
          for (let y = b.body, i = 0; y < FOOT - 12; y += 6, i++) ctx.fillRect(M + c * (col + 10), y, i % 7 === 6 ? col * 0.6 : col, 1.8);
        }
        continue;
      }
      const readable = b.size * scale >= LEGIBLE;
      if (!readable && b.size < 12 && scale < 0.25) continue;
      ctx.fillStyle = readable ? theme[b.ink === 'ink' ? 'page-ink' : 'page-soft'] : theme[b.size >= 12 ? 'page-soft' : 'page-line'];
      if (readable) ctx.font = b.font;
      b.lines.forEach((l, i) => {
        const y = b.y + i * b.lead;
        if (readable) ctx.fillText(l.text, b.x, y);
        else ctx.fillRect(b.x, y + b.size * 0.25, l.w, b.size * 0.45);
      });
    }
  }

  root.tile = { PAGE_W, PAGE_H, drawTile, reset() { cache = new WeakMap(); } };
})(window);
