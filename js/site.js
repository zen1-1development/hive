// Hive website. Everything can be read without this file; it adds the team picker, the guide's search and Copy.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  /* ---------- home: the team ---------- */
  const comb = $('.comb');
  if (comb) {
    const cells = $$('.cell', comb);
    const who = $('.who');
    const crews = $$('.crews button');
    let last = 0;
    // Rows of whole hexagons, however wide the page is.
    const lay = () => {
      const cell = cells[0].offsetWidth + 8;
      const n = Math.max(2, Math.min(6, Math.floor((comb.clientWidth + 8 - cell / 2) / cell)));
      if (n === last || !comb.clientWidth) return;
      last = n;
      const focus = document.activeElement;
      const rows = [];
      for (let i = 0; i < cells.length; i += n) {
        const row = document.createElement('div');
        row.className = 'comb-row';
        row.append(...cells.slice(i, i + n));
        rows.push(row);
      }
      comb.replaceChildren(...rows);
      comb.classList.add('laid');
      if (cells.includes(focus)) focus.focus({ preventScroll: true });
    };
    new ResizeObserver(lay).observe(comb);

    const tell = (title, text) => {
      $('h3', who).textContent = title;
      $('p', who).textContent = text;
      who.classList.remove('new');
      void who.offsetWidth; // start the little arrival again
      who.classList.add('new');
    };
    const pick = (cell) => {
      cells.forEach((c) => c.setAttribute('aria-pressed', String(c === cell)));
      tell(cell.dataset.name, cell.dataset.about);
    };
    cells.forEach((c) => c.addEventListener('click', () => pick(c)));
    crews.forEach((b) => b.addEventListener('click', () => {
      const names = b.dataset.team ? b.dataset.team.split(' ') : [];
      crews.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      comb.classList.toggle('picking', names.length > 0);
      cells.forEach((c) => { c.classList.toggle('in-crew', names.includes(c.dataset.id)); c.setAttribute('aria-pressed', String(c.dataset.id === names[0])); });
      tell(b.dataset.title, b.dataset.about);
    }));
  }

  /* ---------- copy ---------- */
  $$('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const say = $('span', b);
    const before = say.textContent;
    const code = document.getElementById(b.dataset.copy);
    try { await navigator.clipboard.writeText(code.textContent.trim()); say.textContent = 'Copied'; }
    catch { getSelection().selectAllChildren(code); say.textContent = 'Press Ctrl+C'; }
    setTimeout(() => { say.textContent = before; }, 2000);
  }));

  /* ---------- guide: search and contents ---------- */
  const find = $('#find');
  if (!find) return;
  const chapters = $$('.chapter').map((el) => ({ el, title: $('h2', el), link: $(`.toc a[href="#${el.id}"]`), entries: $$('.entry', el).map((e) => ({ el: e, text: e.textContent.toLowerCase() + ' ' + (e.dataset.words || '') })) }));
  const found = $('.found');
  const clear = $('.find button');
  const hint = $('.find kbd');
  const toc = $('.toc details');
  $('.find').hidden = false;

  const mark = (words) => {
    if (!window.Highlight || !CSS.highlights) return;
    CSS.highlights.delete('found');
    if (!words.length) return;
    const ranges = [];
    for (const c of chapters) for (const e of c.entries) {
      if (e.el.hidden) continue;
      const walk = document.createTreeWalker(e.el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const low = n.data.toLowerCase();
        for (const w of words) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) { const r = new Range(); r.setStart(n, i); r.setEnd(n, i + w.length); ranges.push(r); }
      }
    }
    CSS.highlights.set('found', new Highlight(...ranges));
  };
  const search = () => {
    const q = find.value.trim();
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    let total = 0;
    for (const c of chapters) {
      let n = 0;
      for (const e of c.entries) { const ok = words.every((w) => e.text.includes(w)); e.el.hidden = !ok; if (ok) n++; }
      c.el.hidden = !n;
      total += n;
      c.link.parentElement.classList.toggle('none', !n);
      $('span', c.link)?.remove();
      if (words.length && n) { const s = document.createElement('span'); s.textContent = n; c.link.append(s); }
    }
    clear.hidden = !q;
    hint.hidden = !!q;
    found.textContent = !words.length ? '' : total ? `${total} ${total === 1 ? 'answer' : 'answers'} for “${q}”` : `Nothing about “${q}”. Try one shorter word.`;
    mark(words);
  };
  const reset = () => { find.value = ''; search(); };
  find.addEventListener('input', search);
  find.addEventListener('keydown', (e) => { if (e.key === 'Escape' && find.value) { e.preventDefault(); reset(); } });
  clear.addEventListener('click', () => { reset(); find.focus(); });
  addEventListener('keydown', (e) => { if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); find.focus(); find.select(); } });

  const wide = matchMedia('(min-width: 961px)');
  const fold = () => { toc.open = wide.matches; };
  fold();
  wide.addEventListener('change', fold);
  // A link to a part that the search is hiding brings everything back first.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const target = document.getElementById(a.hash.slice(1));
    if (target?.closest('[hidden]')) reset();
    if (a.closest('.toc') && !wide.matches) toc.open = false;
  });
  addEventListener('hashchange', () => { const t = document.getElementById(location.hash.slice(1)); if (t?.closest('[hidden]')) { reset(); t.scrollIntoView(); } });

  // Shows which chapter is on screen.
  let now = null;
  const where = () => {
    let at = chapters.find((c) => !c.el.hidden);
    for (const c of chapters) if (!c.el.hidden && c.el.getBoundingClientRect().top < innerHeight * 0.35) at = c;
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) at = chapters.filter((c) => !c.el.hidden).pop() || at;
    if (at === now) return;
    now?.link.removeAttribute('aria-current');
    at?.link.setAttribute('aria-current', 'true');
    now = at;
  };
  addEventListener('scroll', where, { passive: true });
  find.addEventListener('input', where);
  where();
})();
