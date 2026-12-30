// Thumbnails: the picture large, the order form beside it, and everything that was made below.
import { S, h, fill, icon, get, post, act, load, toast, undoToast, menu, dialog, ask, field, input, textarea, select, seg, toggle, count, pageHead, ago, copyText } from './core.js';

const RULES = 'https://create.roblox.com/docs/production/publishing/thumbnails#content-guidelines';
const src = (m, size = 'full') => `/api/thumbs/picture?id=${m.id}&size=${size}&v=${m.rev}`;
const money = (n) => `$${n.toFixed(n < 0.005 ? 3 : 2)}`;
const things = (n, kind) => count(n, kind === 'icon' ? 'icon' : 'thumbnail');
const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
// The person's own AI, opened as the normal website. Nothing is ever added to these addresses.
const SITES = [['chatgpt', 'ChatGPT', 'https://chatgpt.com/'], ['gemini', 'Gemini', 'https://gemini.google.com/app'], ['grok', 'Grok', 'https://grok.com/']];
const PLAIN = /^image\/(png|jpeg|webp)$/;
// What a picture that is sent along is for: name, what happens with it.
const ROLES = { game: ['My game', 'Keeps its characters, objects and colours.'], character: ['Character', 'This one has to be in the picture.'], style: ['Style', 'Copies its light, colours and layout, not what it shows.'] };
const refSrc = (id) => '/api/thumbs/picture?ref=' + id;
const say = (e) => toast(e.message, { bad: true });

// What was typed stays while Hive is open, also on another page. refs: [{ id, name, role, note }]
const draft = { kind: 'thumbnail', scene: '', title: '', look: '', count: 1, refs: [], from: '', words: '' };
// A change came back: what was typed for that picture is done. Words for another picture stay.
function changeDone(d, from) { if (from && d.from === from) { d.from = ''; d.words = ''; } }
let chosen = ''; // the picture on screen
let watching = ''; // the order this window is waiting for
let handing = ''; // the order this window shows the steps of
let site = ''; // the AI that was opened last
let onlyKept = false;

export function render(ctx) {
  const T = () => S.thumbs || { ais: [], pick: {}, items: [], jobs: [], looks: [], sizes: [], refs: [], hands: [], way: 'plan', most: 8 };
  if (ctx.query?.hand) { handing = ctx.query.hand; watching = ''; }
  const byPlan = () => T().way === 'plan'; // the person makes it in their own AI
  const handed = (id) => T().hands.find((x) => x.id === id);
  const item = (id) => T().items.find((x) => x.id === id);
  const live = () => T().jobs.filter((j) => j.state === 'live');
  const root = h('div', { class: 'page thumbs-page' });
  const news = h('div', { class: 'stack thumbs-news', role: 'status' });
  const stage = h('div', { class: 'stage' });
  const order = h('div', { class: 'panel order' });
  const small = h('section', { class: 'smalls', 'aria-label': 'How it looks small' });
  const shelf = h('section', { class: 'thumbs-all' });
  const left = h('div', { class: 'thumbs-left' }, stage, small);
  const main = h('div', { class: 'thumbs-main' }, left, order);
  const head = h('div');
  let price = null; // the last answer about the price
  let asking = 0, sending = false, able = Infinity; // able: how many pictures the model looks at
  const was = {};
  // Repaints a part only when something in it changed, so nothing flickers and the focus stays.
  const once = (key, value, run) => { const now = JSON.stringify(value); if (was[key] === now) return; was[key] = now; run(); };

  /* ---------- the head: which AI makes the pictures ---------- */
  function paintHead() {
    const { ais, pick } = T();
    once('head', [ais, pick, byPlan()], () => {
      const ai = ais.find((a) => a.id === pick.conn);
      fill(head, pageHead('Thumbnails', ais.length && !byPlan() ? [h('button', { class: 'btn', type: 'button', title: 'Change the AI or its model', onclick: aiDialog }, icon('brush', 18), h('span', { class: 'thumbs-ai' }, ai ? [ai.name, h('span', { class: 'muted' }, ` ${pick.modelName || 'no model yet'}`)] : 'Pick an AI'))] : null));
    });
  }

  /* ---------- where the picture is made ---------- */
  function wayPart() {
    const one = (v, name, about) => h('label', { class: 'way' }, h('input', { type: 'radio', name: 'thumbs-way', value: v, checked: T().way === v, dataset: { key: 'way-' + v }, onchange: () => act('thumbs/pick', { way: v }) }), h('span', {}, h('b', {}, name), h('small', {}, about)));
    return h('fieldset', { class: 'ways' }, h('legend', { class: 'label' }, 'Where it is made'),
      one('plan', 'In ChatGPT, Gemini or Grok', 'With your own plan. You take the text and pictures there yourself.'), one('key', 'Inside Hive', 'With a paid key. Each picture costs money, and you see the price first.'));
  }
  const noKey = () => h('div', { class: 'thumbs-nokey' }, h('p', {}, 'For this you need an AI that makes pictures, connected with its key: ChatGPT, Gemini, Grok or OpenRouter. A model made for thumbnails works too, as "Another AI". Claude cannot make pictures.'),
    h('a', { class: 'btn primary', href: '#/connect' }, icon('plug', 18), 'Connect an AI'));

  /* ---------- the steps to make it in one's own AI ---------- */
  function handCard(m) {
    const n = m.files.length, what = m.kind === 'icon' ? 'icon' : 'thumbnail';
    const pre = h('pre', { class: 'thumbs-sent', tabindex: '0', 'aria-label': 'The text for your AI' }, 'One moment');
    const words = get('thumbs/hand', { id: m.id }).then((r) => { pre.textContent = r.text; return r.text; }, (e) => { pre.textContent = e.message; return ''; });
    const copy = h('button', { class: 'btn primary', type: 'button', dataset: { key: 'copy' }, onclick: async () => { const text = await words; if (text) copyText(text, 'Text copied. Paste it in the chat.'); } }, icon('copy', 18), 'Copy the text');
    const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { bringBack(m.id, [...file.files]); file.value = ''; } });
    const step = (title, ...kids) => h('li', {}, h('div', {}, h('h3', {}, title), kids));
    return h('div', { class: 'panel hand' },
      h('header', {}, h('div', {}, h('h2', {}, m.from ? `Change this ${what} in your own AI` : `Make this ${what} in your own AI`), h('p', { class: 'muted small-text' }, m.by ? `${m.by} got it ready: ${m.scene}` : m.scene)),
        h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'Do this later', title: 'Later. It waits at the top of this page.', dataset: { key: 'later' }, onclick: () => { handing = ''; paint(); order.querySelector('textarea')?.focus({ preventScroll: true }); } }, icon('close', 18))),
      h('ol', { class: 'steps' },
        step('Copy the text', h('div', { class: 'row' }, copy), h('details', {}, h('summary', {}, 'Read it first'), pre)),
        n ? step(n === 1 ? 'Get the picture' : `Get the ${n} pictures`,
          h('div', { class: 'hand-pics' }, m.files.map((f, i) => h('figure', { title: f }, h('img', { src: `/api/thumbs/picture?hand=${m.id}&n=${i}`, alt: '' }), h('figcaption', { class: 'small-text' }, f.replace(/\.\w+$/, ''))))),
          h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', dataset: { key: 'folder' }, onclick: () => post('thumbs/show', { hand: m.id }).catch(say) }, icon('folder', 18), 'Show the folder'), h('span', { class: 'muted small-text' }, n === 1 ? 'Drag it from there into the chat.' : 'Select them all and drag them into the chat together.'))) : null,
        step('Open your AI and send it', h('div', { class: 'row' }, SITES.map(([id, name, url]) => h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer', dataset: { key: id }, onclick: () => { site = id; } }, `Open ${name}`, icon('external', 16)))),
          h('p', { class: 'muted small-text' }, `Start a new chat, ${n ? 'drag the ' + (n === 1 ? 'picture' : 'pictures') + ' in, ' : ''}paste the text and send it. Then download the finished picture there.`)),
        step('Bring the picture back', h('div', { class: 'drop' }, icon('image', 28), h('p', {}, h('b', {}, 'Drop the finished picture here')), h('p', { class: 'muted small-text' }, 'Or paste it. Hive cuts it to the right size.'), h('button', { class: 'btn', type: 'button', dataset: { key: 'choose' }, onclick: () => file.click() }, 'Choose the file'), file))),
      h('footer', {}, h('p', { class: 'hint' }, 'This uses your own plan. Hive sends nothing and signs in nowhere.'),
        h('button', { class: 'link', type: 'button', onclick: async () => { if (!(await ask({ title: 'Throw this order away?', text: 'The text and the copies of the pictures go away. Your thumbnails and references stay.', yes: 'Throw away', danger: true }))) return; try { await post('thumbs/hand/drop', { id: m.id }); handing = ''; await load(); } catch (e) { say(e); } } }, 'Throw away')));
  }
  let bringing = false;
  async function bringBack(id, files) {
    if (bringing) return;
    bringing = true;
    const from = handed(id)?.from;
    let last = '';
    stage.querySelector('.drop')?.classList.add('busy');
    for (const f of files.slice(0, 8)) {
      try {
        // The file stays as it is when Hive can keep it. Any other kind of picture becomes a PNG first.
        let blob = f;
        if (!PLAIN.test(f.type)) { const pic = await createImageBitmap(f), c = document.createElement('canvas'); c.width = pic.width; c.height = pic.height; c.getContext('2d').drawImage(pic, 0, 0); blob = await new Promise((ok) => c.toBlob(ok, 'image/png')); }
        const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('This file cannot be read.')); r.readAsDataURL(blob); });
        const r = await post('thumbs/hand/back', { id, data, site });
        last = r.id;
        if (r.problem) toast(r.problem, { bad: true, ms: 12000 });
      } catch (e) { toast(e.status || e.message === 'This file cannot be read.' ? e.message : `${f.name || 'This'} is not a picture Hive can open.`, { bad: true }); }
    }
    bringing = false;
    if (last) { chosen = last; handing = ''; changeDone(draft, from); }
    await load();
    stage.querySelector('.drop')?.classList.remove('busy');
    if (last) { toast('Your picture is in Hive'); stage.scrollIntoView({ block: 'nearest' }); }
  }

  /* ---------- the picture ---------- */
  const clock = (ms) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const timer = setInterval(() => { if (!root.isConnected && was.shown) return clearInterval(timer); if (root.isConnected) was.shown = 1; root.querySelectorAll('[data-since]').forEach((x) => { x.textContent = clock(Number(x.dataset.since)); }); return undefined; }, 1000);
  const since = (j) => h('span', { class: 'mono', dataset: { since: j.since }, 'aria-hidden': 'true' }, clock(j.since));
  const halt = (j) => h('button', { class: 'btn small', type: 'button', onclick: async (e) => {
    const b = e.currentTarget;
    if (!(await ask({ title: 'Stop this order?', text: 'It was sent already, so your AI may charge for it anyway.', yes: 'Stop', no: 'Let it finish' }))) return;
    b.disabled = true;
    post('thumbs/stop', { job: j.id }).catch(say);
  } }, icon('stop', 16), 'Stop');

  function paintStage() {
    const { items, jobs } = T();
    const job = jobs.find((j) => j.id === watching && j.state === 'live');
    if (!item(chosen)) chosen = items[0]?.id || '';
    const steps = !job && handed(handing);
    const m = !job && !steps && item(chosen);
    once('stage', [job?.id, steps?.id, m, m && !!handed(m.batch), m && items.filter((x) => x.batch === m.batch).map((x) => [x.id, x.rev, x.kept])], () => {
      const at = stage.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      if (job) fill(stage, h('div', { class: `frame making ${job.kind}` }, h('div', { class: 'making-in' }, h('b', {}, job.from ? 'Changing your picture' : `Making ${things(job.count, job.kind)}`), since(job), h('p', { class: 'muted' }, 'This can take a few minutes. You can go on with something else.'), halt(job))));
      else if (steps) fill(stage, handCard(steps));
      else if (m) fill(stage, shown(m));
      else fill(stage, h('div', { class: 'frame blank' }, h('div', { class: 'making-in' }, icon('image', 34), h('p', { class: 'muted' }, 'Your picture shows up here.'))));
      if (at) stage.querySelector(`[data-key="${at}"]`)?.focus();
    });
  }
  function shown(m) {
    const same = T().items.filter((x) => x.batch === m.batch).reverse();
    const heavy = m.kind === 'thumbnail' && m.bytes >= 3e6;
    const facts = [m.file ? (m.kind === 'icon' ? '512 x 512' : '1920 x 1080') : m.unsaved ? 'Not on the disk yet' : 'Not cut to size yet', m.bytes && `${(m.bytes / 1e6).toFixed(1)} MB`, ...(m.own ? [`made in ${m.ai} with your plan`, m.by && `prepared by ${m.by}`] : [m.cost === null ? 'price not known' : `about ${money(m.cost)}`, m.ai, m.by && `by ${m.by}`]), ago(m.made)].filter(Boolean).join(', ');
    return [
      h('div', { class: `frame ${m.kind}` }, h('img', { src: src(m), alt: m.scene, width: m.kind === 'icon' ? 512 : 1920, height: m.kind === 'icon' ? 512 : 1080 })),
      same.length > 1 ? h('div', { class: 'versions', role: 'group', 'aria-label': 'Versions' }, same.map((x, i) => tile(x, `Version ${i + 1}`, 'v' + i))) : null,
      h('div', { class: 'row stage-bar' },
        h('button', { class: 'btn', type: 'button', dataset: { key: 'change' }, onclick: () => { Object.assign(draft, { from: m.id, words: '' }); paintOrder(true); order.querySelector('textarea')?.focus(); order.scrollIntoView({ block: 'nearest' }); } }, icon('edit', 18), 'Change something'),
        h('button', { class: 'btn', type: 'button', dataset: { key: 'move' }, onclick: () => moveDialog(m) }, icon('move', 18), 'Move'),
        h('button', { class: 'btn', type: 'button', dataset: { key: 'keep' }, 'aria-pressed': String(m.kept), title: m.kept ? 'Take it out of the ones you keep' : 'Mark it as one you keep', onclick: () => act('thumbs/keep', { id: m.id, on: !m.kept }) }, icon(m.kept ? 'check' : 'star', 18), m.kept ? 'Kept' : 'Keep'),
        m.file ? h('a', { class: 'btn', dataset: { key: 'save' }, href: src(m) + '&save=1', download: m.file }, icon('save', 18), 'Save as PNG') : [h('button', { class: 'btn primary', type: 'button', dataset: { key: 'again' }, onclick: (e) => { e.currentTarget.disabled = true; act('thumbs/crop', { id: m.id, ...m.crop }, 'Saved').then((r) => { if (!r) { was.stage = ''; paintStage(); } }); } }, icon('refresh', 18), m.unsaved ? 'Save again' : 'Try again'),
          h('a', { class: 'btn', dataset: { key: 'save' }, href: src(m, 'ai') + '&save=1', download: `${m.name}.${m.ext}` }, icon('save', 18), 'Save the original')],
        h('button', { class: 'btn icon', type: 'button', dataset: { key: 'more' }, 'aria-label': 'More for this picture', onclick: (e) => menu(e.currentTarget, [
          { icon: 'save', label: 'Save as JPG (smaller)', disabled: !m.file, run: () => saveJpg(m) },
          { icon: 'external', label: 'Show in folder', disabled: !m.file, run: () => post('thumbs/show', { id: m.id }).catch(say) },
          { icon: 'copy', label: 'Use these words again', run: () => { Object.assign(draft, { from: '', kind: m.kind, scene: m.scene, title: m.title, look: m.look }); paintOrder(true); order.querySelector('textarea')?.focus(); } },
          { icon: 'eye', label: m.own ? 'The text for your AI' : 'What was sent', run: () => sentDialog(m) },
          m.own && handed(m.batch) && { icon: 'plus', label: 'Bring in another version', run: () => { handing = m.batch; paint(); stage.scrollIntoView({ block: 'start' }); } }, null,
          { icon: 'trash', label: 'Delete', danger: true, run: async () => { if (m.unsaved && !(await ask({ title: 'Delete this picture?', text: 'It is not on the disk, so it cannot come back.', yes: 'Delete', danger: true }))) return; try { const r = await post('thumbs/delete', { id: m.id }); const next = same.find((x) => x.id !== m.id); chosen = next?.id || ''; if (draft.from === m.id) { draft.from = ''; } await load(); if (r.trash) undoToast('Picture deleted', r.trash); else toast('Picture deleted'); } catch (e) { say(e); } } },
        ].filter((x) => x !== false && x !== undefined)) }, icon('more'))),
      h('p', { class: 'muted small-text' }, facts),
      heavy ? h('p', { class: 'small-text thumbs-tip' }, icon('warn', 16), h('span', {}, 'Roblox asks for less than 3 MB on the home page. Save this one as JPG.')) : null,
    ];
  }
  const tile = (m, name, key) => h('button', { type: 'button', class: `tile ${m.kind}`, dataset: { key }, title: m.scene, 'aria-label': `${name}: ${m.scene}${m.kept ? ' (kept)' : ''}`, 'aria-current': m.id === chosen ? 'true' : null, onclick: () => show(m.id) }, h('img', { src: src(m, 'small'), alt: '', loading: 'lazy' }), m.kept && h('span', { class: 'tile-kept' }, icon('star', 14)));
  function show(id) {
    chosen = id;
    watching = '';
    handing = '';
    paint();
    if (shelf.contains(document.activeElement)) document.getElementById('main')?.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  async function saveJpg(m) {
    try {
      const pic = new Image();
      pic.src = src(m);
      await pic.decode();
      const c = document.createElement('canvas');
      c.width = pic.naturalWidth; c.height = pic.naturalHeight;
      c.getContext('2d').drawImage(pic, 0, 0);
      let q = 0.94, file;
      do { file = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q)); q -= 0.06; } while (file.size >= 2.9e6 && q > 0.6);
      const a = h('a', { href: URL.createObjectURL(file), download: m.file.replace(/\.png$/, '.jpg') });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      toast(`Saved as JPG, ${(file.size / 1e6).toFixed(1)} MB`);
    } catch { toast('This picture could not be saved as JPG.', { bad: true }); }
  }
  async function sentDialog(m) {
    try {
      const { prompt, used = [] } = await get('thumbs/one', { id: m.id });
      dialog({ title: m.own ? `The text for ${m.ai}` : `Sent to ${m.ai}`, wide: true, body: [h('p', { class: 'muted small-text' }, `${m.own ? 'You took this there yourself.' : `Model: ${m.model}.`} ${m.refs || m.from ? count(m.refs + (m.from ? 1 : 0), 'picture') + ' went along.' : 'No pictures went along.'}`), used.length ? h('p', { class: 'small-text' }, used.map((r, i) => `Image ${i + 1 + (m.from ? 1 : 0)}: ${r.name || 'a picture'}, ${ROLES[r.role]?.[0] || ''}`).join('. ') + '.') : null, h('pre', { class: 'thumbs-sent' }, prompt)] });
    } catch (e) { say(e); }
  }

  // Which part of the picture is used. Drag it, or use the arrow keys.
  function moveDialog(m) {
    const at = { ...m.crop }, [tw, th] = m.kind === 'icon' ? [512, 512] : [1920, 1080];
    const pic = h('img', { src: src(m, 'ai'), alt: '', draggable: 'false' });
    const box = h('div', { class: `frame mover ${m.kind}`, tabindex: '0', role: 'group', autofocus: true, 'aria-label': 'The part that is used. Move it with the arrow keys, zoom with plus and minus.' }, pic);
    const zoom = h('input', { type: 'range', min: 1, max: 3, step: 0.01, value: at.zoom, 'aria-label': 'Closer', oninput: () => { at.zoom = Number(zoom.value); lay(); } });
    const size = () => { const fit = Math.min(m.w / tw, m.h / th) / at.zoom, k = box.clientWidth / (tw * fit); return { k, rx: m.w - tw * fit, ry: m.h - th * fit }; };
    const limit = (v) => Math.min(1, Math.max(0, v));
    const lay = () => { const { k, rx, ry } = size(); pic.style.width = m.w * k + 'px'; pic.style.height = m.h * k + 'px'; pic.style.transform = `translate(${-rx * at.x * k}px, ${-ry * at.y * k}px)`; };
    const move = (dx, dy) => { const { k, rx, ry } = size(); if (rx > 0.5) at.x = limit(at.x - dx / (rx * k)); if (ry > 0.5) at.y = limit(at.y - dy / (ry * k)); lay(); };
    let from = null;
    box.addEventListener('pointerdown', (e) => { from = [e.clientX, e.clientY]; box.setPointerCapture(e.pointerId); });
    box.addEventListener('pointermove', (e) => { if (!from) return; move(e.clientX - from[0], e.clientY - from[1]); from = [e.clientX, e.clientY]; });
    for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, () => { from = null; });
    box.addEventListener('keydown', (e) => {
      const by = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] }[e.key];
      if (by) { e.preventDefault(); move(...by); } else if (/^[+=-]$/.test(e.key)) { e.preventDefault(); at.zoom = Math.min(3, Math.max(1, at.zoom + (e.key === '-' ? -0.05 : 0.05))); zoom.value = at.zoom; lay(); }
    });
    new ResizeObserver(lay).observe(box);
    const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      go.disabled = true;
      try { await post('thumbs/crop', { id: m.id, ...at }); await load(); d.close(); } catch (e) { go.disabled = false; say(e); }
    } }, 'Use this part');
    const d = dialog({ title: 'Move the picture', wide: true, body: [box, h('label', { class: 'zoom' }, h('span', {}, 'Closer'), zoom), h('p', { class: 'hint' }, 'Drag the picture. Whatever is outside the frame is cut off. This costs nothing.')], actions: [
      h('button', { class: 'btn', type: 'button', onclick: () => { Object.assign(at, { x: 0.5, y: 0.5, zoom: 1 }); zoom.value = 1; lay(); } }, 'Back to the middle'), go] });
  }

  /* ---------- small, the way players meet it ---------- */
  function paintSmall() {
    const m = !handed(handing) && item(chosen);
    small.hidden = !m;
    once('small', m && [m.id, m.rev, m.file], () => {
      if (!m) return fill(small);
      const pic = () => h('img', { src: src(m, 'small'), alt: '' });
      const game = (mine) => h('div', { class: 'game' + (mine ? ' mine' : '') }, h('div', { class: `game-pic ${m.kind}` }, mine ? pic() : null, h('span', { class: 'game-n' }, icon('people', 11), mine ? '1.2K' : '')), mine ? h('b', {}, 'Your game') : h('i'));
      return fill(small, h('h2', {}, 'How it looks small'), h('div', { class: 'smalls-in' },
        h('figure', {}, h('div', { class: 'phone', 'aria-hidden': 'true' }, h('i'), h('div', { class: `phone-in ${m.kind}` }, game(true), game(), m.kind === 'icon' ? [game(), game(), game(), game()] : null)), h('figcaption', { class: 'muted small-text' }, 'On a phone')),
        h('figure', {}, h('div', { class: `games ${m.kind}`, 'aria-hidden': 'true' }, game(), game(true), game(), game()), h('figcaption', { class: 'muted small-text' }, 'In a row of other games. If the main thing is hard to see here, make it larger.'))));
    });
  }

  /* ---------- the order ---------- */
  let quoteText, makeButton;
  const sceneOf = () => (draft.from ? draft.words : draft.scene);
  function paintOrder(force) {
    const t = T(), from = item(draft.from);
    if (!from) draft.from = '';
    if (force) was.order = '';
    once('order', [draft.from, draft.kind, draft.refs.map((r) => r.id), t.pick, t.ais.map((a) => a.id), S.studio?.installed, t.refs, !!t.items.length, t.way], () => {
      const had = order.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      const kind = from ? from.kind : draft.kind;
      if (!byPlan() && !t.ais.length) { makeButton = null; fill(order, wayPart(), noKey()); if (had) order.querySelector(`[data-key="${had}"]`)?.focus(); return; }
      const words = textarea(sceneOf(), { rows: from ? 3 : 4, maxlength: 2000, dataset: { key: 'words' }, placeholder: from ? 'Make the dragon larger and the sky orange.' : 'A player opens a golden egg and a small dragon bursts out. Green field, evening light.', oninput: (e) => { draft[from ? 'words' : 'scene'] = e.target.value; what.error(''); } });
      const what = field(from ? 'What should be different?' : 'What happens in the picture?', words);
      order.what = what;
      quoteText = h('span');
      makeButton = h('button', { class: 'btn primary make', type: 'button', dataset: { key: 'make' }, onclick: () => make() });
      const known = !byPlan() && t.pick.conn && t.ais.find((a) => a.id === t.pick.conn)?.kind !== 'custom';
      fill(order,
        wayPart(),
        from ? h('div', { class: 'changing' }, h('img', { src: src(from, 'small'), alt: '', class: from.kind }), h('div', {}, h('h2', {}, 'Change this picture'), h('button', { class: 'btn small', type: 'button', onclick: () => { draft.from = ''; paintOrder(true); order.querySelector('textarea').focus(); } }, 'Make a new one instead')))
          : seg(kind, [['thumbnail', 'Thumbnail'], ['icon', 'Icon']], (v) => { draft.kind = v; paintOrder(); }, 'What to make'),
        what,
        refsPart(from),
        from ? null : h('div', { class: 'order-pair' }, field('Title in the picture', input(draft.title, { maxlength: 60, dataset: { key: 'title' }, placeholder: 'No words', oninput: (e) => { draft.title = e.target.value; } })),
          field('Look', select(draft.look, [['', 'Like my game'], ...t.looks.map((l) => [l.id, l.name])], (v) => { draft.look = v; }, { dataset: { key: 'look' } }))),
        byPlan() ? null : h('div', { class: 'order-pair' },
          h('div', { class: 'field' }, h('span', { class: 'label' }, 'How many'), seg(draft.count, [1, 2, 3, 4].map((n) => [n, String(n)]), (v) => { draft.count = v; ask4price(); }, 'How many')),
          known ? h('div', { class: 'field' }, h('span', { class: 'label' }, 'Quality'), seg(t.pick.quality, [['low', 'Quick'], ['medium', 'Good'], ['high', 'Best']], (v) => { act('thumbs/pick', { quality: v }); }, 'Quality')) : null),
        h('div', { class: 'order-go' }, makeButton, h('p', { class: 'hint', 'aria-live': 'polite' }, quoteText)),
        h('p', { class: 'hint rules' }, 'Show what players really get. Roblox checks every picture and may refuse it. ', out(RULES, "Roblox's rules")));
      if (had) order.querySelector(`[data-key="${had}"]`)?.focus();
      ask4price();
    });
  }

  /* ---------- references ---------- */
  const room = () => Math.max(0, Math.min(T().most, able - (draft.from ? 1 : 0)));
  const kept = (id) => T().refs.find((r) => r.id === id);
  let refsCount, refsWarn, adders = [];
  function refsPart(from) {
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/bmp,image/gif', multiple: true, hidden: true, onchange: () => { addFiles([...file.files]); file.value = ''; } });
    const b = (key, ic, label, run) => h('button', { class: 'btn small', type: 'button', dataset: { key }, onclick: (e) => run(e.currentTarget) }, icon(ic, 16), label);
    adders = [b('file', 'plus', 'Add pictures', () => file.click()), T().refs.length && b('saved', 'star', 'Saved ones', savedDialog), S.studio?.installed && b('studio', 'studio', 'From Studio', (x) => fromStudio(x)), b('game', 'gamepad', 'From a game', gameDialog), T().items.length && b('mine', 'image', 'One you made', mineDialog)].filter(Boolean);
    refsCount = h('span', { class: 'muted small-text' });
    refsWarn = h('p', { class: 'field-error', role: 'status', hidden: true });
    const part = h('section', { class: 'refs-part', 'aria-label': 'References' },
      h('div', { class: 'refs-head' }, h('h3', {}, 'References'), refsCount),
      draft.refs.length ? h('ul', { class: 'refs' }, draft.refs.map((r, i) => refCard(r, i + (from ? 2 : 1)))) : h('p', { class: 'hint' }, from ? 'Pictures that help with the change, such as another character or a style.' : 'Pictures the AI looks at: your game, a character, or a style you like. You can also paste or drop them here.'),
      h('div', { class: 'refs-add' }, adders), refsWarn,
      h('p', { class: 'hint' }, 'Only use pictures you may use. With Style, Hive tells the AI to leave characters and logos out.'), file);
    return part;
  }
  function refCard(r, n) {
    const about = h('p', { class: 'hint' }), keep = h('button', { type: 'button', class: 'link', dataset: { key: 'keep' + r.id } });
    const tell = () => {
      const k = kept(r.id), same = k && k.role === r.role && k.note === r.note.trim();
      about.textContent = ROLES[r.role][1];
      keep.textContent = !k ? 'Save for next time' : same ? 'Saved for next time' : 'Save the change';
      keep.disabled = !!same;
    };
    keep.onclick = () => (kept(r.id) ? act('thumbs/ref/save', { id: r.id, role: r.role, note: r.note }, 'Saved') : nameDialog(r));
    const note = input(r.note, { maxlength: 160, 'aria-label': `Note for ${r.name}`, placeholder: 'Such as: use this pose', dataset: { key: 'note' + r.id }, oninput: () => { r.note = note.value; tell(); } });
    note.hidden = !r.note;
    const more = h('button', { type: 'button', class: 'link', hidden: !!r.note, onclick: () => { note.hidden = false; more.hidden = true; note.focus(); } }, 'Add a note');
    tell();
    return h('li', { class: 'ref' },
      h('div', { class: 'ref-pic' }, h('img', { src: refSrc(r.id), alt: '', onerror: () => { if (draft.refs.includes(r)) { takeOut(r); toast(`${r.name} is gone. Add it again.`, { bad: true }); } } }), h('span', { title: `The AI knows it as image ${n}` }, String(n))),
      h('div', { class: 'ref-in' },
        h('div', { class: 'ref-name' }, h('b', { title: r.name }, r.name), h('button', { type: 'button', class: 'btn icon ghost small', 'aria-label': `Take out ${r.name}`, dataset: { key: 'out' + r.id }, onclick: () => takeOut(r) }, icon('close', 16))),
        seg(r.role, Object.entries(ROLES).map(([id, [name]]) => [id, name]), (v) => { r.role = v; tell(); }, `What ${r.name} is for`), about, note,
        h('div', { class: 'ref-do' }, more, keep)));
  }
  function takeOut(r) {
    const i = draft.refs.indexOf(r), here = order.contains(document.activeElement);
    draft.refs = draft.refs.filter((x) => x !== r);
    paintOrder();
    const next = draft.refs[Math.min(i, draft.refs.length - 1)];
    if (here) order.querySelector(`[data-key="${next ? 'out' + next.id : 'file'}"]`)?.focus();
  }
  // Says no when it is full, so nothing is thrown away without a word.
  function isFull() {
    if (draft.refs.length < room()) return false;
    toast(room() ? `${room()} references are the most here. Take one out first.` : 'This model cannot look at pictures. Pick another one.', { bad: true });
    return true;
  }
  const putIn = (r) => { draft.refs = [...draft.refs, { note: '', ...r }]; };
  const isIn = (id) => draft.refs.some((r) => r.id === id);
  async function addFiles(files, role = 'game') {
    for (const f of files) {
      if (isFull()) break;
      try {
        // Drawn again here, so only plain picture points leave this PC: no place, camera or name inside the file.
        const pic = await createImageBitmap(f), k = Math.min(1, 2048 / Math.max(pic.width, pic.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(pic.width * k)); c.height = Math.max(1, Math.round(pic.height * k));
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(pic, 0, 0, c.width, c.height);
        const r = await post('thumbs/ref', { data: c.toDataURL('image/jpeg', 0.92) });
        putIn({ id: r.id, role, name: (f.name || '').replace(/\.\w{2,5}$/, '').slice(0, 60) || 'Pasted picture', of: f.of });
      } catch (e) { toast(e.status ? e.message : `${f.name || 'This'} is not a picture Hive can open.`, { bad: true }); }
    }
    paintOrder();
  }
  const pickTile = (m) => h('button', { type: 'button', class: 'pick-pic', 'aria-pressed': String(!!m.on), title: m.name, 'aria-label': m.label || m.name, onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { b.setAttribute('aria-pressed', String(await m.run())); } catch (x) { say(x); } b.disabled = false; b.focus(); } }, h('img', { src: m.src, alt: '', loading: 'lazy' }), h('span', { class: 'pick-on' }, icon('check', 16)));
  const done = (d) => h('button', { class: 'btn primary', type: 'button', onclick: () => d().close() }, 'Done');
  const leaveOut = (find) => { draft.refs = draft.refs.filter((r) => !find(r)); paintOrder(); return false; };

  function mineDialog() {
    const add = async (m) => {
      if (draft.refs.some((r) => r.of === m.id)) return leaveOut((r) => r.of === m.id);
      if (isFull()) return false;
      const res = await fetch(src(m)), pic = res.ok && await res.blob();
      if (!pic) throw new Error('That picture is gone.');
      await addFiles([Object.assign(new File([pic], (m.title || m.scene).slice(0, 40), { type: pic.type }), { of: m.id })], 'style');
      return draft.refs.some((r) => r.of === m.id);
    };
    const d = dialog({ title: 'Pictures you made', wide: true, actions: [done(() => d)], body: [h('p', { class: 'hint' }, 'It starts as Style, so the new one gets the same look. You can change that in the order.'),
      h('div', { class: 'pick-pics' }, T().items.map((m) => pickTile({ name: m.scene, src: src(m, 'small'), on: draft.refs.some((r) => r.of === m.id), run: () => add(m) })))] });
  }

  function savedDialog() {
    const box = h('div', { class: 'stack' });
    const paintSaved = () => {
      const list = T().refs;
      fill(box, list.length ? h('ul', { class: 'saved-refs' }, list.map((r) => h('li', {},
        pickTile({ name: r.name, src: refSrc(r.id), on: isIn(r.id), run: () => { if (isIn(r.id)) return leaveOut((x) => x.id === r.id); if (isFull()) return false; putIn({ id: r.id, name: r.name, role: r.role, note: r.note }); paintOrder(); return true; } }),
        h('div', { class: 'ref-name' }, h('b', { title: r.name }, r.name),
          h('button', { type: 'button', class: 'btn icon ghost small', 'aria-label': `Rename ${r.name}`, onclick: () => nameDialog(r, paintSaved) }, icon('edit', 16)),
          h('button', { type: 'button', class: 'btn icon ghost small', 'aria-label': `Delete ${r.name}`, onclick: async () => { try { const x = await post('thumbs/ref/delete', { id: r.id }); draft.refs = draft.refs.filter((y) => y.id !== r.id); await load(); paintSaved(); paintOrder(); toast(`${r.name} deleted`, { action: 'Undo', run: async () => { await act('restore', { id: x.trash }, 'Restored'); if (box.isConnected) paintSaved(); } }); } catch (e) { say(e); } } }, icon('trash', 16))),
        h('p', { class: 'hint' }, ROLES[r.role][0] + (r.note ? `: ${r.note}` : ''))))) : h('p', { class: 'muted' }, 'Nothing is saved yet. Add a picture, then press "Save for next time".'));
    };
    paintSaved();
    const d = dialog({ title: 'Saved references', wide: true, actions: [done(() => d)], body: [h('p', { class: 'hint' }, 'Click a picture to send it along. Agents that may make thumbnails can use these too, by name.'), box] });
  }
  function nameDialog(r, after) {
    const name = input(r.name, { maxlength: 60, autofocus: true, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } } });
    const f = field('Name', name, { hint: 'Your agents see this name, what it is for and the note.' });
    const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      go.disabled = true;
      try {
        const m = await post('thumbs/ref/save', { id: r.id, name: name.value, role: r.role, note: r.note });
        for (const x of draft.refs) if (x.id === r.id) x.name = m.name;
        await load(); paintOrder(true); d.close(); after?.(); toast('Saved');
      } catch (e) { go.disabled = false; if (e.data?.field === 'name') f.error(e.message); else say(e); }
    } }, 'Save');
    const d = dialog({ title: kept(r.id) ? 'Rename this reference' : 'Save for next time', body: f, actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), go] });
    name.select();
  }

  function gameDialog() {
    const link = input('', { type: 'text', inputmode: 'url', spellcheck: 'false', autofocus: true, placeholder: 'https://www.roblox.com/games/...', oninput: () => f.error(''), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); find.click(); } } });
    const f = field('Address of the game page', link, { hint: 'Hive gets the public pictures of this game from Roblox. You are not signed in for it.' });
    const found = h('div', { class: 'stack', 'aria-live': 'polite' });
    let turn = 0;
    const find = h('button', { class: 'btn', type: 'button', onclick: async () => {
      const mine = ++turn;
      find.disabled = true; f.error(''); fill(found, h('p', { class: 'muted' }, 'Looking at the game'));
      try {
        const r = await post('thumbs/game', { link: link.value });
        if (mine !== turn) return;
        const name = (p, i) => `${r.name || 'Game'} ${p.kind === 'icon' ? 'icon' : i + 1}`;
        fill(found, h('div', { class: 'pick-pics' }, r.pics.map((p, i) => pickTile({ name: name(p, i), src: refSrc(p.id), on: false, run: async () => {
          if (isIn(p.id)) return leaveOut((x) => x.id === p.id);
          if (isFull()) return false;
          await post('thumbs/ref', { take: p.id });
          putIn({ id: p.id, name: name(p, i), role: 'style' }); paintOrder();
          return true;
        } }))), h('p', { class: 'hint' }, 'Click the ones to send along. They start as Style, which copies the look and tells the AI to leave characters and logos out. Is it your own game? Then change them to My game.'));
      } catch (e) { fill(found); if (e.data?.field === 'link') f.error(e.message); else say(e); }
      find.disabled = false;
    } }, icon('search', 18), 'Show its pictures');
    const d = dialog({ title: 'Pictures from a Roblox game', wide: true, body: [f, h('div', { class: 'row' }, find), found], actions: [done(() => d)] });
  }

  async function fromStudio(button, place) {
    if (isFull()) return;
    button.disabled = true;
    try { const r = await post('thumbs/studio', { place }); putIn({ id: r.id, name: r.place, role: 'game' }); paintOrder(); } catch (e) {
      if (e.data?.places) menu(button, e.data.places.map((p) => ({ icon: 'gamepad', label: p.name, run: () => fromStudio(button, p.id) }))); else say(e);
    }
    button.disabled = false;
  }
  // With the steps on screen a picture is the finished one, unless it lands on the order form.
  const toHand = (at) => !!stage.querySelector('.hand') && !order.contains(at);
  const calm = () => { order.classList.remove('over'); stage.querySelector('.drop')?.classList.remove('over'); };
  root.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); const back = toHand(e.target); order.classList.toggle('over', !back); stage.querySelector('.drop')?.classList.toggle('over', back); } });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) calm(); });
  root.addEventListener('drop', (e) => {
    calm();
    const files = [...e.dataTransfer.files];
    if (files.length) { e.preventDefault(); if (toHand(e.target)) bringBack(handing, files); else if (order.querySelector('.refs-part')) addFiles(files); } else if (toHand(e.target)) { e.preventDefault(); toast('That was a link, not a file. Download the picture in the chat first, then drop the file here.', { bad: true }); }
  });
  const paste = (e) => {
    if (!root.isConnected) { if (was.shown) document.removeEventListener('paste', paste); return; }
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length || document.querySelector('dialog[open]')) return;
    if (toHand(document.activeElement)) { e.preventDefault(); bringBack(handing, files); } else if (order.querySelector('.refs-part')) { e.preventDefault(); addFiles(files); }
  };
  document.addEventListener('paste', paste);

  async function ask4price() {
    const mine = ++asking, { pick } = T();
    price = null;
    if (byPlan()) able = Infinity;
    tellPrice();
    if (byPlan()) return;
    if (!pick.conn || !pick.model) { able = Infinity; return; }
    const q = { conn: pick.conn, model: pick.model, quality: pick.quality, kind: item(draft.from)?.kind || draft.kind, count: draft.count, refs: draft.refs.length + (draft.from ? 1 : 0) };
    try { const r = await get('thumbs/quote', q); if (mine === asking) { price = r; able = r.takes; tellPrice(); } } catch (e) { if (mine === asking) { price = { problem: e.message }; tellPrice(); } }
  }
  function tellPrice() {
    if (!makeButton) return;
    const { pick, ais } = T(), ai = ais.find((a) => a.id === pick.conn), kind = item(draft.from)?.kind || draft.kind;
    const own = byPlan(), ready = !own && !!pick.conn && !!pick.model;
    const most = room(), extra = draft.refs.length - most;
    const none = able === 0 && (draft.refs.length || draft.from);
    refsCount.textContent = !able ? '' : draft.refs.length || most < T().most ? `${draft.refs.length} of ${most}` : `up to ${most}`;
    refsWarn.hidden = !(none || extra > 0 || (!able && price));
    refsWarn.textContent = !able ? `${pick.modelName || 'This model'} cannot look at pictures. ${none ? 'Take them out, or pick' : 'For references, pick'} another model.` : extra > 0 ? `${able < T().most ? `${ai?.name} takes` : 'Hive sends'} at most ${most}${draft.from ? ' next to the one you change' : ''}. Take ${extra} out.` : '';
    refsWarn.className = none || extra > 0 ? 'field-error' : 'hint';
    refsCount.title = most < T().most && able ? `${ai?.name} takes at most ${able} pictures in one order` : '';
    adders.forEach((b) => { b.disabled = draft.refs.length >= most && b.dataset.key !== 'saved'; });
    makeButton.disabled = sending || (ready && (!price || !!price.problem || !!none || extra > 0));
    if (own) {
      fill(makeButton, icon('forward', 18), sending ? 'Getting it ready' : draft.from ? 'Get the change ready' : `Get the ${kind} ready`);
      fill(quoteText, 'Uses your own plan. Next you get the text to copy', draft.refs.length || draft.from ? ' and a folder with the pictures' : '', '. Hive sends nothing.');
      return;
    }
    const task = !draft.from ? `Make ${things(draft.count, kind)}` : draft.count === 1 ? 'Change it' : `Make ${draft.count} versions`;
    fill(makeButton, icon(ready ? 'send' : 'brush', 18), !ready ? (pick.conn ? 'Pick a model first' : 'Pick an AI first') : sending ? 'Sending' : !price ? 'Looking up the price' : price.problem ? 'No price' : price.cost === null ? `${task}, price not known` : `${task} for about ${money(price.cost)}${price.more === 'apart' ? ' plus the references' : ''}`);
    fill(quoteText, !ready || !price ? '' : price.problem ? price.problem
      : [price.room === false ? h('b', {}, 'This passes your monthly limit. ') : '', none ? h('b', {}, 'This model cannot look at pictures. Pick another one. ') : '',
        `Your words${draft.refs.length || draft.from ? ' and the pictures' : ''} go to ${ai?.name}${ai?.tail ? ', and you pay there with your own key' : ''}.`,
        price.cost === null ? [' Hive does not know what this model costs. ', h('button', { type: 'button', class: 'link', onclick: aiDialog }, 'Fill in its price')] : price.own ? ' The price is the one you filled in.' : '',
        price.more === 'apart' ? ` ${ai?.name} counts the pictures you send along apart, and they can cost more than the result.${price.learns ? ' After one order Hive knows how much, and shows it here.' : ''}` : '']);
  }
  let press = 0;
  async function getReady() {
    if (sending) return;
    if (!sceneOf().trim()) { order.what.error(draft.from ? 'Say what should change.' : 'Say what happens in the picture.'); return; }
    sending = true;
    tellPrice();
    try {
      const { id } = await post('thumbs/hand', { kind: draft.kind, scene: sceneOf(), title: draft.from ? '' : draft.title, look: draft.look, from: draft.from, refs: draft.refs.map(({ id: ref, role, note, name }) => ({ id: ref, role, note, name })) });
      handing = id;
      await load();
      stage.scrollIntoView({ block: 'start' });
      stage.querySelector('[data-key=copy]')?.focus({ preventScroll: true });
    } catch (e) { if (e.data?.field === 'scene') order.what.error(e.message); else if (e.data?.field === 'refs') warnRefs(e.message); else say(e); }
    sending = false;
    tellPrice();
  }
  function warnRefs(text) { refsWarn.hidden = false; refsWarn.className = 'field-error'; refsWarn.textContent = text; refsWarn.scrollIntoView({ block: 'nearest' }); }
  async function make(over) {
    if (byPlan()) return getReady();
    const { pick } = T();
    if (!pick.conn || !pick.model) return aiDialog();
    if (sending || !price || price.problem) return undefined;
    if (!sceneOf().trim()) return order.what.error(draft.from ? 'Say what should change.' : 'Say what happens in the picture.');
    sending = true;
    press = over ? press : `${Date.now()}-${Math.random()}`;
    tellPrice();
    try {
      const { job } = await post('thumbs/make', { conn: pick.conn, model: pick.model, quality: pick.quality, kind: draft.kind, count: draft.count, scene: sceneOf(), title: draft.from ? '' : draft.title, look: draft.look, from: draft.from, refs: draft.refs.map(({ id, role, note, name }) => ({ id, role, note, name })), cost: price.cost, once: press, over: !!over });
      watching = job;
      await load();
      if (innerWidth < 1000) stage.scrollIntoView({ block: 'start' });
    } catch (e) {
      sending = false;
      if (e.data?.limit) { if (await ask({ title: 'Go over your monthly limit?', text: `This order is ${price.cost === null ? 'of unknown price' : 'about ' + money(price.cost)} and passes the limit you set on the AIs page.`, yes: 'Make it anyway' })) return make(true); } else if (e.data?.field === 'scene') order.what.error(e.message); else if (e.data?.field === 'refs') warnRefs(e.message); else { say(e); if (e.data?.price) ask4price(); }
    }
    sending = false;
    tellPrice();
    return undefined;
  }

  /* ---------- which AI, which model ---------- */
  function aiDialog() {
    const { ais, pick, sizes } = T();
    let conn = pick.conn || ais[0].id, model = pick.conn ? pick.model : '', size = pick.size, list = null, turn = 0;
    const box = h('div', { class: 'stack' }), own = h('div'), cost = h('div');
    const kindOf = () => ais.find((a) => a.id === conn)?.kind;
    const nameOf = (a) => a.name + (ais.filter((x) => x.name === a.name).length > 1 && a.tail ? ` (${a.tail})` : '');
    let modelField, priceField, priceInput;
    async function look() {
      const mine = ++turn;
      list = null; paint();
      try { const r = await get('thumbs/models', { conn }); if (mine === turn) { list = r; if (!model && !/^(custom|openrouter)$/.test(kindOf())) model = r.models[0]?.id || ''; paint(); } } catch (e) { if (mine === turn) { list = { models: [], problem: e.message }; paint(); } }
    }
    let priced = 0;
    async function prices() {
      const mine = ++priced;
      fill(cost); priceInput = null;
      if (!model) return;
      try {
        const r = await get('thumbs/quote', { conn, model, kind: draft.kind, count: 1, quality: pick.quality });
        if (mine !== priced) return;
        if (r.cost !== null && !r.own) { fill(cost, h('p', { class: 'hint' }, `One ${draft.kind} in this quality costs about ${money(r.cost)}.${kindOf() === 'openrouter' ? '' : ` Price read on ${new Date(list?.read || 0).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.`}`)); return; }
        priceInput = input(r.own ? String(r.cost) : '', { inputmode: 'decimal', placeholder: '0.04' });
        priceField = field('What one picture costs, in dollars', priceInput, { hint: 'Hive does not know it. Fill it in if you do, so the price shows and counts for your limit.' });
        fill(cost, priceField);
      } catch { /* the page shows the price later */ }
    }
    function paint() {
      const kind = kindOf(), free = /^(custom|openrouter)$/.test(kind);
      const known = list?.models || [];
      let control;
      if (free) {
        const type = input(model, { list: 'thumb-models', spellcheck: 'false', placeholder: kind === 'custom' ? 'Name of the model' : 'Pick or type a model', onchange: (e) => { model = e.target.value.trim(); prices(); }, oninput: (e) => { model = e.target.value.trim(); } });
        control = h('div', {}, type, h('datalist', { id: 'thumb-models' }, known.map((m) => h('option', { value: m.id }, m.name))));
      } else {
        const other = input(known.some((m) => m.id === model) ? '' : model, { spellcheck: 'false', placeholder: 'Name of the model', 'aria-label': 'Name of the model', onchange: (e) => { model = e.target.value.trim(); prices(); }, oninput: (e) => { model = e.target.value.trim(); } });
        other.hidden = !list || known.some((m) => m.id === model);
        control = h('div', { class: 'stack tight' }, select(list && !known.some((m) => m.id === model) ? 'own' : model, [...known.map((m) => [m.id, m.name + (m.about ? `: ${m.about.toLowerCase()}` : '')]), ['own', 'Another model']], (v) => { other.hidden = v !== 'own'; model = v === 'own' ? '' : v; if (v === 'own') other.focus(); prices(); }, { disabled: !list }), other);
      }
      modelField = field('Model', control, { hint: !list ? 'Looking up its models' : list.problem || (kind === 'openrouter' ? count(known.length, 'model') + ' can make pictures.' : '') });
      fill(own, kind === 'custom' ? field('Size it makes', select(size, sizes.map((x) => [x, x ? x.replace('x', ' x ') : 'Its own size']), (v) => { size = v; }), { hint: 'Pick one your model knows. Hive cuts and sizes the result to exactly what Roblox wants.' }) : null);
      fill(box, field('Made by', select(conn, ais.map((a) => [a.id, nameOf(a)]), (v) => { conn = v; model = ''; look().then(prices); })), modelField, own, cost,
        kind === 'custom' ? h('p', { class: 'hint' }, 'Hive talks to it in the OpenAI pictures format: /images/generations, and /images/edits when pictures go along.') : null,
        h('p', { class: 'hint' }, h('a', { href: '#/connect', onclick: () => d.close() }, 'Connect another AI')));
    }
    const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (!model) return modelField.error('Say which model makes the pictures.');
      go.disabled = true;
      try { await post('thumbs/pick', { conn, model, size, ...(priceInput ? { price: priceInput.value } : {}) }); await load(); d.close(); } catch (e) { go.disabled = false; const f = { price: priceField, model: modelField }[e.data?.field]; if (f) f.error(e.message); else say(e); }
      return undefined;
    } }, 'Use this one');
    const d = dialog({ title: 'AI for pictures', body: box, actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), go] });
    look().then(prices);
  }

  /* ---------- everything that was made ---------- */
  function paintShelf() {
    const { items, folder } = T();
    shelf.hidden = !items.length;
    const list = onlyKept ? items.filter((m) => m.kept) : items;
    once('shelf', [list.map((m) => [m.id, m.rev, m.kept, m.file]), chosen, onlyKept, items.length], () => {
      const at = shelf.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      fill(shelf, h('header', {}, h('h2', {}, 'Your pictures'), h('span', { class: 'muted' }, String(items.length)), h('span', { class: 'grow' }),
        toggle(onlyKept, 'Only kept', (on) => { onlyKept = on; paintShelf(); }),
        h('button', { class: 'btn small', type: 'button', title: folder, onclick: () => post('thumbs/show', {}).catch(say) }, icon('folder', 16), 'Open folder')),
      list.length ? h('div', { class: 'tiles' }, list.map((m) => tile(m, m.kind === 'icon' ? 'Icon' : 'Thumbnail', m.id))) : h('p', { class: 'muted' }, 'You have not kept any yet.'));
      if (at) shelf.querySelector(`[data-key="${at}"]`)?.focus({ preventScroll: true });
    });
  }

  /* ---------- news: orders that wait elsewhere, and what went wrong ---------- */
  function paintNews() {
    const jobs = T().jobs.filter((j) => (j.state === 'live' ? j.id !== watching : j.text));
    const waits = T().hands.filter((x) => !x.got && x.id !== handing);
    news.hidden = !jobs.length && !waits.length;
    once('news', [jobs.map((j) => [j.id, j.state, j.text]), waits.map((x) => x.id)], () => fill(news, waits.map((x) => h('div', { class: 'note-box' }, icon('brush'), h('div', {}, `${x.by ? `${x.by} got ${x.kind === 'icon' ? 'an icon' : 'a thumbnail'} ready for you to make` : `This ${x.kind} waits for its picture`}: ${x.scene.length > 160 ? x.scene.slice(0, 160) + '...' : x.scene}`),
      h('button', { class: 'btn small', type: 'button', 'aria-label': `Show the steps: ${x.scene.slice(0, 60)}`, onclick: () => { handing = x.id; watching = ''; paint(); stage.scrollIntoView({ block: 'start' }); } }, 'Show'))), jobs.map((j) => (j.state === 'live'
      ? h('div', { class: 'note-box' }, icon('brush'), h('div', {}, `${j.by || 'Hive'} is making ${things(j.count, j.kind)}: ${j.scene} `, since(j)), j.by ? null : h('button', { class: 'btn small', type: 'button', onclick: () => { watching = j.id; paint(); } }, 'Show'), halt(j))
      : h('div', { class: 'note-box' + (j.state === 'failed' ? ' bad' : '') }, icon('warn'), h('div', {}, h('p', {}, j.text), (j.links || []).map((l) => h('p', { class: 'mono' }, l.open ? out(l.url, l.url) : l.url)), /connect|studio/.test(j.fix || '') ? h('p', {}, h('a', { href: '#/connect' }, 'Open the AIs page')) : j.fix === 'model' ? h('p', {}, h('button', { type: 'button', class: 'link', onclick: aiDialog }, 'Pick another model')) : null),
        h('button', { class: 'btn small', type: 'button', onclick: () => act('thumbs/forget', { job: j.id }) }, 'OK'))))));
  }

  function paint() {
    const t = T(), mine = t.jobs.find((j) => j.id === watching);
    if (!watching && !was.stage && live().some((j) => !j.by)) watching = live().find((j) => !j.by).id; // the page was opened again while an order runs
    if (mine && mine.state !== 'live') {
      watching = '';
      if (mine.items.length) { chosen = mine.items[0]; changeDone(draft, mine.from); }
    }
    paintHead();
    if (handing && !handed(handing)) handing = '';
    once('shape', [1], () => fill(root, head, news, main, shelf));
    paintNews(); paintStage(); paintSmall(); paintShelf(); paintOrder();
  }
  ctx.onState(paint);
  paint();
  return root;
}
