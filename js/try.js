// Home page: the parts you can play with. Everything is made up and stays in the page: no AI, nothing sent, nothing saved.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const move = (el, frames, ms, more) => (calm.matches ? Promise.resolve() : el.animate(frames, { duration: ms, easing: 'cubic-bezier(.16,1,.3,1)', ...more }).finished.catch(() => {}));

  // Each demo takes the place of the picture before it.
  $$('.try').forEach((p) => { p.hidden = false; });
  $$('.demo').forEach((d) => { d.hidden = false; if (d.previousElementSibling?.classList.contains('shot')) d.previousElementSibling.hidden = true; });

  /* ---------- say yes, then hatch ---------- */
  const egg = $('[data-demo=egg]');
  if (egg) {
    const stage = $('.stage', egg), shell = $('.shell', egg), top = $('.top', egg), pet = $('.pet', egg), glow = $('.glow', egg), sparks = $$('.sparks path', egg);
    const got = $('.got', egg), hatch = $('.hatch', egg), says = $('.says', egg), title = $('h3', egg), yes = $('.yes', egg), no = $('.no', egg), back = $('.back', egg);
    const PETS = [['Common', 'teal', 0.4], ['Rare', 'purple', 0.4], ['Legendary', 'gold', 0.9]];
    let changed = false, turn = 0;
    const close = () => { stage.classList.remove('open'); got.textContent = ''; };
    hatch.addEventListener('click', async () => {
      if (hatch.getAttribute('aria-disabled') === 'true') return;
      hatch.setAttribute('aria-disabled', 'true');
      close();
      const [rarity, colour, hold] = PETS[turn++ % PETS.length];
      stage.dataset.pet = colour;
      if (changed) {
        for (const far of [3, 6, 10]) { await move(shell, [0, -far, far, -far * 0.6, 0].map((r) => ({ transform: `rotate(${r}deg)` })), 300, { easing: 'ease-in-out' }); await wait(calm.matches ? 0 : 90); }
        move(glow, [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 0.8, transform: 'scale(.6)' }], hold * 1000, { fill: 'forwards', id: 'hold' });
        await wait(calm.matches ? 0 : hold * 1000);
        stage.classList.add('open');
        glow.getAnimations().forEach((a) => a.cancel());
        move(glow, [{ opacity: 1, transform: 'scale(.6)' }, { opacity: 0.55, transform: 'scale(1)' }], 900);
        move(top, [{ opacity: 1, transform: 'none' }, { opacity: 1, transform: 'translate(-90px, -380px) rotate(-38deg)', offset: 0.5 }, { opacity: 0, transform: 'translate(-190px, -260px) rotate(-80deg)' }], 900, { easing: 'ease-out' });
        move(pet, [{ transform: 'translateY(330px) scale(.8, 1.1)' }, { transform: 'translateY(-50px) scale(1.03, .98)', offset: 0.45 }, { transform: 'none' }], 750, { easing: 'ease-out' });
        const far = rarity === 'Legendary' ? 1 : 0.72;
        sparks.forEach((s, i) => { const a = i / sparks.length * 6.283 + 0.2, d = (560 + (i % 4) * 90) * far; move(s, [{ opacity: 1, transform: 'translate(960px, 620px) scale(.4)' }, { opacity: 1, transform: `translate(${960 + Math.cos(a) * d * 0.8}px, ${600 + Math.sin(a) * d * 0.55}px) scale(1.5) rotate(60deg)`, offset: 0.6 }, { opacity: 0, transform: `translate(${960 + Math.cos(a) * d}px, ${640 + Math.sin(a) * d * 0.7}px) scale(.3) rotate(120deg)` }], 1000 + (i % 3) * 120, { easing: 'cubic-bezier(.1,.8,.3,1)' }); });
        await wait(calm.matches ? 0 : 420);
      } else { stage.classList.add('open'); await wait(120); }
      got.textContent = `${rarity} dragon`;
      move(got, [{ opacity: 0, transform: 'translate(-50%, 12px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], 350);
      hatch.textContent = 'Hatch another';
      hatch.removeAttribute('aria-disabled');
    });
    // The card keeps the same buttons, so the keyboard never loses its place.
    const card = (state) => {
      changed = state === 'yes';
      egg.dataset.state = state;
      says.textContent = { ask: 'needs your OK', yes: 'is done', no: 'changed nothing' }[state];
      title.textContent = { ask: 'Changes the script EggService', yes: 'The egg now shakes, waits and bursts', no: 'You said no, so your game stays as it is' }[state];
      const had = [yes, no, back].includes(document.activeElement);
      yes.hidden = state === 'yes'; no.hidden = state !== 'ask'; back.hidden = state !== 'yes';
      yes.textContent = state === 'no' ? 'Allow after all' : 'Allow';
      if (had) (state === 'yes' ? back : yes).focus();
      close();
      hatch.textContent = state === 'yes' ? 'Hatch it now' : 'Hatch the egg';
    };
    yes.addEventListener('click', () => { card('yes'); move(hatch, [{ transform: 'none' }, { transform: 'scale(1.08)' }, { transform: 'none' }], 600); });
    no.addEventListener('click', () => card('no'));
    back.addEventListener('click', () => card('ask'));
  }

  /* ---------- the thumbnail ---------- */
  const thumb = $('[data-demo=thumb]');
  if (thumb) {
    const words = $('#t-words'), near = $('#t-near'), text = $('.t-title', thumb), big = $('.big', thumb);
    const LOOK = { bright: 'on a bright day', cosy: 'in the evening', dark: 'at night' };
    const paint = () => {
      const t = words.value.trim();
      text.textContent = t;
      text.style.fontSize = `${Math.min(230, Math.round(2700 / Math.max(t.length, 1)))}px`;
      thumb.style.setProperty('--z', near.value / 100);
      big.setAttribute('aria-label', `A thumbnail with a small ${thumb.dataset.pet} dragon in a golden egg, ${LOOK[thumb.dataset.look]}${t ? `, with the title ${t}` : ''}`);
    };
    for (const what of ['look', 'pet']) {
      const all = $$(`button[data-${what}]`, thumb);
      all.forEach((b) => b.addEventListener('click', () => { all.forEach((x) => x.setAttribute('aria-pressed', String(x === b))); thumb.dataset[what] = b.dataset[what]; paint(); }));
    }
    words.addEventListener('input', paint);
    near.addEventListener('input', paint);
    paint();
  }

  /* ---------- the task board ---------- */
  const board = $('[data-demo=tasks]');
  if (board) {
    const cols = Object.fromEntries($$('[data-col]', board).map((u) => [u.dataset.col, u])), say = $('[role=status]', board), field = $('#k-new');
    const count = () => Object.values(cols).forEach((u) => { $('span', u.previousElementSibling).textContent = u.children.length || ''; });
    const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
    const put = (li, col, first) => {
      const from = li.isConnected ? li.getBoundingClientRect() : null, had = li.contains(document.activeElement);
      if (first) cols[col].prepend(li); else cols[col].append(li);
      draw(li, col);
      count();
      const to = li.getBoundingClientRect();
      if (from) move(li, [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: 'none' }], 600);
      else move(li, [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }], 350);
      if (had) (li.querySelector('button') || li).focus({ preventScroll: true });
    };
    const draw = (li, col) => {
      const name = li.dataset.name;
      li.replaceChildren(el('b', '', name));
      li.tabIndex = -1;
      li.className = col;
      if (col === 'todo') { const b = el('button', 'btn', 'Give to a team'); b.type = 'button'; b.setAttribute('aria-label', `Give to a team: ${name}`); b.addEventListener('click', () => { put(li, 'doing', true); say.textContent = `A team is on it: ${name}`; work(li); }); li.append(b); }
      if (col === 'doing') li.append(el('span', 'on', 'A team is on it'));
      if (col === 'done') li.append(el('span', 'ok', 'Done'));
    };
    const work = async (li) => {
      await wait(2200);
      if (li.parentElement !== cols.doing) return;
      const b = el('button', 'btn yes', 'Allow'), had = li === document.activeElement;
      b.type = 'button'; b.setAttribute('aria-label', `Allow: ${li.dataset.name}`);
      b.addEventListener('click', () => { put(li, 'done', true); say.textContent = `Done: ${li.dataset.name}`; });
      $('.on', li).replaceWith(el('span', 'needs', 'Needs your OK'), b);
      say.textContent = `Needs your OK: ${li.dataset.name}`;
      if (had) b.focus({ preventScroll: true });
    };
    const add = (name, col) => { const li = el('li'); li.dataset.name = name; put(li, col); return li; };
    const fresh = () => {
      const name = field.value.trim().replace(/\s+/g, ' ');
      if (!name) return field.focus();
      if ($$('li', board).length >= 9) (cols.done.lastElementChild || cols.todo.lastElementChild)?.remove(); // the demo stays small
      field.value = '';
      add(name, 'todo');
      say.textContent = `Added: ${name}`;
    };
    $('.add .btn', board).addEventListener('click', fresh);
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) fresh(); });
    ['Show the odds next to every egg', 'Add a sound to the coin pickup'].forEach((t) => add(t, 'todo'));
    work(add('Make the shop button larger on phones', 'doing'));
    add('Save pets when a player leaves', 'done');
  }

  /* ---------- the hexagons notice the mouse ---------- */
  const comb = $('.comb');
  if (comb && matchMedia('(hover: hover) and (pointer: fine)').matches && !calm.matches) {
    const cells = $$('.cell', comb);
    let spots = null, x = 0, y = 0, asked = 0;
    const look = () => {
      asked = 0;
      if (!spots) { const o = comb.getBoundingClientRect(); spots = cells.map((c) => { const r = c.getBoundingClientRect(); return [r.x - o.x + r.width / 2, r.y - o.y + r.height / 2, r.width]; }); }
      const o = comb.getBoundingClientRect();
      cells.forEach((c, i) => c.style.setProperty('--near', Math.max(0, 1 - Math.hypot(x - o.x - spots[i][0], y - o.y - spots[i][1]) / (spots[i][2] * 2.1)).toFixed(2)));
    };
    comb.addEventListener('pointerenter', () => { spots = null; });
    comb.addEventListener('pointermove', (e) => { x = e.clientX; y = e.clientY; asked ||= requestAnimationFrame(look); }, { passive: true });
    comb.addEventListener('pointerleave', () => { cancelAnimationFrame(asked); asked = 0; cells.forEach((c) => c.style.setProperty('--near', 0)); });
  }
})();
