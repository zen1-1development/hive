// The window itself: sidebar, moving between pages, quick search, live updates.
import { S, load, post, idle, fitText, h, fill, icon, get, onState, link, dialog, hexBadge, isDirty, setGuard, ask, empty, act, sys, cmd, stillHive, learnPass, news, setTitle, syncOf, syncNow, menu, go, placeOf, allowEnded } from './core.js';
import { updateDialog, updateNews } from './update.js';

export const NAV = { home: ['Home', 'home', ''], work: ['Chat', 'chat', 'work'], agents: ['Agents', 'agents', 'agents'], memory: ['Memory', 'book', 'memory'], library: ['Library', 'shelf', 'library'], thumbs: ['Thumbnails', 'image', 'thumbs'], projects: ['Games', 'gamepad', 'projects'], stats: ['Stats', 'chart', 'stats'], connect: ['AIs', 'plug', 'connect'], share: ['Share', 'share', 'share'], customize: ['Customize', 'sliders', 'customize'] };
// These stand under More, so the sidebar stays short. Stats belongs to Games and is there too.
export const MORE = ['library', 'connect', 'share', 'stats', 'customize'];
const HOME_OF = { stats: 'projects' }; // the page that lights up in the sidebar

/* Each page module exports render(ctx) -> element (or a promise of one).
   ctx = { parts: ['edit', id], query: {..}, onState(fn): runs fn on every state change while the page is open } */
const PAGES = { '': './home.js', agents: './agents.js', memory: './memory.js', library: './library.js', thumbs: './thumbs.js', projects: './projects.js', stats: './stats.js', customize: './customize.js', work: './work.js', connect: './connect.js', share: './share.js', privacy: './privacy.js' };

const main = h('main', { class: 'main', id: 'main' });
const rail = h('nav', { class: 'rail', 'aria-label': 'Pages' });
let current = '';
let cleanups = [];
let shown = null; // hash on screen
let turn = 0;
let asking = false;

// The sidebar is only rebuilt when its pages change, so the marker can glide from page to page.
const mark = h('i', { class: 'rail-mark', 'aria-hidden': 'true' });
let railShape = '', opened = false, forNow = false; // forNow: open because one of its pages is open
try { opened = localStorage.getItem('hive:more') === '1'; } catch { /* private window */ }
const railPages = () => { const on = S.look.nav.filter((id) => !S.look.hidden.includes(id)); return [on.filter((id) => !MORE.includes(id)), on.filter((id) => MORE.includes(id))]; };
function paintRail() {
  const asks = S.chat?.waiting?.length || 0;
  const [main, more] = railPages();
  if (asks && !main.includes('work')) main.splice(1, 0, 'work'); // a question for you shows even when Chat is hidden
  const shape = JSON.stringify([main, more, S.look.compactRail, S.update?.found?.version]);
  if (shape !== railShape) { railShape = shape; buildRail(main, more); }
  const here = Object.keys(NAV).find((id) => NAV[id][2] === current), lit = HOME_OF[here] && !(opened && more.includes(here)) ? HOME_OF[here] : here;
  for (const a of rail.querySelectorAll('a.nav')) {
    const on = a.dataset.id === lit;
    if (on !== a.hasAttribute('aria-current')) { if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  }
  // Something finished, went wrong or waits for a yes: it shows from every page.
  const busy = S.chat?.running?.length || 0;
  const mark1 = (id, kind, n, name) => {
    const a = rail.querySelector(`a.nav[data-id=${id}]`), sig = JSON.stringify([kind, n]);
    if (!a || a.dataset.news === sig) return;
    a.dataset.news = sig;
    fill(a.querySelector('.n'), kind === 'busy' ? h('i', { class: 'pulse' }) : kind && [news(kind), n > 1 && n]);
    a.title = a.ariaLabel = name;
  };
  const chats = Math.max(asks, S.dots?.chats || 0), tasks = S.dots?.tasks || 0;
  mark1('work', asks ? 'ask' : chats ? S.dots.kind || 'done' : busy ? 'busy' : '', chats, asks ? 'Chat, waiting for your OK' : chats ? `Chat, ${chats} new` : busy ? 'Chat, a team is working' : 'Chat');
  mark1('projects', tasks ? S.dots.taskKind || 'done' : '', tasks, tasks ? `Games, ${tasks} tasks have news` : 'Games');
  setTitle();
  paintSync();
  moveMark();
}
/* one small status: is everything connected */
const syncDot = h('i', { class: 'dot', 'aria-hidden': 'true' }), syncText = h('span', {});
const syncBox = h('div', { class: 'sync' },
  h('button', { class: 'sync-says', type: 'button', 'aria-haspopup': 'menu', onclick: (e) => { const s = syncOf(), row = (x, name, ic, to) => ({ icon: x.ok ? 'check' : 'warn', label: name, hint: x.text || (x.ok ? 'Connected' : 'Not connected'), run: () => go(to) }); menu(e.currentTarget, [row(s.ai, 'AI', 'plug', 'connect'), row(s.studio, 'Roblox Studio', 'studio', 'connect?part=studio'), row(s.memory, 'Memory', 'book', 'memory'), null, { icon: 'refresh', label: 'Sync now', run: () => syncNow() }]); } }, syncDot, syncText),
  h('button', { class: 'btn small sync-go', type: 'button', title: 'Check the AI, Studio and memory, and connect again', onclick: () => syncNow() }, icon('refresh', 15), 'Sync'));
function paintSync() {
  const s = syncOf();
  syncDot.classList.toggle('on', s.ok); syncDot.classList.toggle('off', !s.ok);
  say(syncText, s.text);
  const t = `${s.text}. Show details`;
  if (syncBox.firstChild.title !== t) syncBox.firstChild.title = syncBox.firstChild.ariaLabel = t;
}
const say = (el, t) => { if (el.textContent !== t) el.textContent = t; };
function moveMark() {
  const on = rail.querySelector('[aria-current]');
  mark.classList.toggle('off', !on);
  if (!on) return;
  mark.style.height = on.offsetHeight + 'px';
  mark.style.transform = `translateY(${on.offsetTop}px)`;
  if (!mark.classList.contains('ready')) requestAnimationFrame(() => requestAnimationFrame(() => mark.classList.add('ready')));
}
new ResizeObserver(() => { if (rail.isConnected) moveMark(); }).observe(rail);
function buildRail(main, more) {
  const focus = document.activeElement?.closest?.('.rail .nav')?.dataset.id;
  fill(rail, mark,
    h('a', { class: 'brand', href: '#/', 'aria-label': 'Hive home' }, h('img', { src: '/img/mark.png', alt: '' }), h('span', {}, 'Hive')),
    h('button', { class: 'nav', type: 'button', dataset: { id: 'find' }, title: `Search everything (${sys().key}+K)`, 'aria-label': 'Search everything', onclick: palette }, icon('search'), h('span', {}, 'Search'), h('kbd', {}, sys().key + ' K')),
    main.map(railLink),
    more.length > 0 && [moreButton, more.map((id) => { const a = railLink(id); a.classList.add('sub'); a.hidden = !opened; return a; })],
    h('div', { class: 'grow' }),
    S.update?.found && h('button', { class: 'nav', type: 'button', dataset: { id: 'update' }, title: 'Update to Hive ' + S.update.found.version, 'aria-label': 'Update to Hive ' + S.update.found.version, onclick: updateDialog }, icon('refresh'), h('span', {}, 'Update Hive'), h('span', { class: 'n' }, S.update.found.version)),
    h('button', { class: 'nav', type: 'button', dataset: { id: 'fold' }, title: S.look.compactRail ? 'Wider sidebar' : 'Narrow sidebar', 'aria-label': S.look.compactRail ? 'Wider sidebar' : 'Narrow sidebar', onclick: () => act('look', { compactRail: !S.look.compactRail }) }, icon('sidebar'), h('span', {}, 'Narrow sidebar')), syncBox);
  if (focus) rail.querySelector(`[data-id=${focus}]`)?.focus();
}

const railLink = (id) => { const [name, ic, path] = NAV[id]; return h('a', { class: 'nav', dataset: { id }, href: '#/' + path, title: name, 'aria-label': name }, icon(ic), h('span', {}, name), h('span', { class: 'n' })); };
const moreButton = h('button', { class: 'nav', type: 'button', dataset: { id: 'more' }, title: 'More', 'aria-expanded': String(opened), onclick: () => openMore(!opened) }, icon('more'), h('span', {}, 'More'), icon('down', 15));
function openMore(on, just) {
  opened = on; forNow = !!just;
  if (!just) try { localStorage.setItem('hive:more', on ? '1' : ''); } catch { /* private window */ }
  moreButton.setAttribute('aria-expanded', String(on));
  for (const a of rail.querySelectorAll('.sub')) a.hidden = !on;
  paintRail();
}

async function route() {
  const hash = location.hash || '#/';
  if (hash === shown) return;
  if (shown !== null && isDirty()) {
    const target = hash;
    history.replaceState(null, '', shown);
    if (asking) return;
    asking = true;
    const leave = await ask({ title: 'Leave without saving?', text: 'Your changes on this page will be lost.', yes: 'Leave', no: 'Keep editing', danger: true });
    asking = false;
    if (!leave) return;
    setGuard(null);
    location.hash = target;
    return;
  }
  setGuard(null);
  shown = hash;
  const mine = ++turn;
  const [path, qs] = hash.slice(2).split('?');
  const parts = path.split('/').map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  current = parts[0] in PAGES ? parts[0] : '';
  if (!opened && MORE.some((id) => NAV[id][2] === current && !HOME_OF[id])) openMore(true, true); // you see where you are
  else if (forNow && !MORE.some((id) => NAV[id][2] === current)) openMore(false, true);
  cleanups.forEach((fn) => fn());
  cleanups = [];
  paintRail();
  let el;
  try {
    const page = await import(PAGES[current]);
    el = await page.render({ parts: parts.slice(1).filter(Boolean), query: Object.fromEntries(new URLSearchParams(qs)), onState: (fn) => { if (mine === turn) cleanups.push(onState(fn)); } });
  } catch (e) {
    console.error(e);
    el = h('div', { class: 'page' }, empty('warn', 'This page could not open', e.message, h('a', { class: 'btn primary', href: '#/' + current }, 'Go back')));
  }
  if (mine !== turn) return;
  fill(main, h('div', { class: 'stopped', role: 'alert' }, icon('warn'), 'Hive stopped running. Open it again from its icon.'), el);
  fitText(main);
  main.scrollTop = 0;
  setTitle((main.querySelector('h1')?.textContent || 'Home') + ' - Hive');
  if (el?.placeCursor) el.placeCursor(); // an editor that carries on where you were typing
  else if (!main.querySelector('[autofocus]')) main.querySelector('h1')?.focus({ preventScroll: true }); else main.querySelector('[autofocus]').focus();
}
// Opens the page that is already on screen again, for example after its address stayed the same.
export function reopen() { shown = null; route(); }

/* ---------- quick search ---------- */
let open = null;
function palette() {
  if (open) return;
  let items = [], at = 0, timer, seq = 0;
  const box = h('div', { class: 'results', role: 'listbox', id: 'palette-list', 'aria-label': 'Results' });
  const inp = h('input', { id: 'palette-find', placeholder: 'Find an agent, a note or a page', autofocus: true, role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-label': 'Search everything', autocomplete: 'off', spellcheck: 'false' });
  const d = dialog({ wide: true, body: [h('div', { class: 'find' }, icon('search'), inp, h('kbd', {}, 'Esc')), box], onclose: () => { open = null; } });
  d.el.classList.add('palette');
  d.el.setAttribute('aria-label', 'Search everything');
  open = d;
  const run = (it) => { d.close(); location.hash = it.href; };
  const paint = (more) => {
    at = Math.min(at, Math.max(0, items.length - 1));
    fill(box, items.length ? items.map((it, i) => h('a', { class: 'list-item', role: 'option', id: 'opt' + i, tabindex: '-1', 'aria-selected': String(i === at), href: it.href, onclick: (e) => { e.preventDefault(); run(it); } }, hexBadge(it.color, it.icon, 34), h('div', {}, h('b', {}, it.title), it.text && h('p', {}, it.text)), h('span', { class: 'muted small-text' }, it.where))) : h('p', {}, more || 'Nothing found. Try fewer words.'));
    inp.setAttribute('aria-activedescendant', items.length ? 'opt' + at : '');
    box.children[at]?.scrollIntoView?.({ block: 'nearest' });
  };
  const local = (q) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const ok = (t) => words.every((w) => t.toLowerCase().includes(w));
    const starts = (a) => a.name.toLowerCase().split(/[-_ ]+/).some((w) => w.startsWith(words[words.length - 1])); // "ui" is ui-artist before builder
    return [
      ...(q ? S.agents.filter((a) => !a.paused && !a.problems?.length && ok(`Chat with ${a.name} ${a.name.replace(/[-_]+/g, ' ')}`)).sort((a, b) => starts(b) - starts(a)).slice(0, 5).map((a) => ({ href: '#/work?agent=' + encodeURIComponent(a.id), title: `Chat with ${a.name.replace(/[-_]+/g, ' ')}`, where: 'Chat', color: a.color, icon: 'chat' })) : []),
      ...S.agents.filter((a) => ok(a.name + ' ' + a.description)).slice(0, q ? 8 : 5).map((a) => ({ href: link('agents', 'edit', a.id), title: a.name, text: a.description, where: a.scopeName, color: a.color, icon: a.icon })),
      ...Object.values(NAV).filter(([n, , p]) => ok(p === 'work' ? n + ' work' : n)).map(([n, ic, p]) => ({ href: '#/' + p, title: n, where: 'Page', icon: ic })),
      ...(q && ok('Privacy policy data delete') ? [{ href: '#/privacy', title: 'Privacy policy', where: 'Page', icon: 'shield' }] : []),
      ...[['Script changes', 'projects/changes', 'undo'], ['New group', 'work?group=1', 'agents'], ['New chat', 'work', 'plus'], ['Tasks for every game', 'projects/tasks/global', 'check'], ['Backup', 'customize', 'save'], ['Updates', 'customize', 'refresh'], ['New agent', 'agents/new', 'plus'], ['New note', 'memory/new', 'plus']].filter(([n]) => ok(n)).map(([n, p, ic]) => ({ href: '#/' + p, title: n, where: 'Action', icon: ic })),
    ];
  };
  const find = () => {
    const q = inp.value.trim(); const mine = ++seq;
    items = local(q); at = 0; paint(q ? 'Searching' : '');
    clearTimeout(timer);
    if (q.length > 1) timer = setTimeout(async () => {
      const hits = await get('search', { q }).catch(() => []);
      if (mine !== seq) return;
      items = [...local(q), ...hits.map((x) => ({ href: x.kind === 'note' ? link('memory', 'note', x.id) : link('library', x.lib, x.id), title: x.title, text: x.text, where: x.where, color: x.kind === 'note' ? S.topics.find((t) => t.name === x.where)?.color : 'blue', icon: x.kind === 'note' ? S.topics.find((t) => t.name === x.where)?.icon : 'book' }))];
      paint();
    }, 130);
  };
  inp.addEventListener('input', find);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; paint(); } } else if (e.key === 'Enter' && items[at]) { e.preventDefault(); run(items[at]); }
  });
  find();
}

addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!document.querySelector('dialog[open]')) palette(); }
  if (cmd(e) && !e.altKey && /^[1-9]$/.test(e.key) && !document.querySelector('dialog[open]')) { const id = railPages().flat()[e.key - 1]; if (id) { e.preventDefault(); location.hash = '#/' + NAV[id][2]; } }
});
addEventListener('hashchange', route);

/* ---------- live updates: Claude or an editor changed a file ---------- */
let stream; // the newest connection
const me = Math.random().toString(36).slice(2) + Date.now().toString(36); // this window, so the engine knows whether anybody looks
const tell = () => post('window', { w: me, hidden: document.hidden }).catch(() => {}); // when it does not arrive this window counts as seen
document.addEventListener('visibilitychange', tell);
function listen(again) {
  const es = stream = new EventSource('/api/events?w=' + me);
  let first = !again, sure = Promise.resolve(true);
  const look = () => sure.then((ok) => { document.documentElement.classList.toggle('offline', !ok); return ok && load(); }).catch(() => {});
  es.onopen = () => { tell(); if (!first) { sure = stillHive(); look(); } first = false; document.documentElement.classList.remove('offline'); };
  es.onmessage = look;
  es.onerror = () => {
    if (es.readyState === 2) { es.close(); setTimeout(async () => { await stillHive(); listen(true); }, 1500); } // the engine is a new one and does not know this window yet
    setTimeout(() => { if (stream.readyState !== 1) document.documentElement.classList.add('offline'); }, 3000);
  };
}

// A notification of the system when a team is done or needs an OK, only while you are looking at something else.
let teams = null;
async function notice() {
  const now = { running: S.chat?.running || [], waiting: S.chat?.waiting || [] }, old = teams;
  teams = now;
  if (!old || !S.look.notify || document.hasFocus() || !('Notification' in window) || Notification.permission !== 'granted') return;
  const asks = now.waiting.filter((id) => !old.waiting.includes(id)), done = old.running.filter((id) => !now.running.includes(id));
  if (!asks.length && !done.length) return;
  const chats = await get('chats').catch(() => []);
  for (const [ids, title] of [[asks, 'Your team needs your OK'], [done, 'Your team is finished']]) for (const id of ids) {
    const c = chats.find((x) => x.id === id);
    if (!c) continue; // it was deleted
    const n = new Notification(title, { body: c.title, icon: '/img/mark.png', tag: 'hive-' + id });
    n.onclick = () => { window.focus(); location.hash = link('work', id); n.close(); };
  }
}
onState(notice);

// Always allow belongs to the place that was linked. With another place it is off, and that is said once.
let trusted = null;
onState(() => {
  const now = Object.fromEntries(S.scopes.filter((s) => s.path && S.allow?.[s.id]).map((s) => [s.id, placeOf(s.id)])), old = trusted;
  trusted = now;
  for (const id in old || {}) if (!(id in now) && S.scopes.some((s) => s.id === id) && placeOf(id) !== old[id]) allowEnded(id);
});

// After an update the open window gets the new pages too, as soon as nothing unsaved is on screen.
let running = '';
onState(() => { running ||= S.version; if (S.version !== running && !isDirty()) location.reload(); });

const pageOf = (hash) => { const p = hash.slice(2).split(/[/?]/)[0]; return PAGES[p in PAGES ? p : '']; };
import(pageOf(location.hash)).catch(() => {}); // on its way while the engine answers
load().then(() => {
  document.getElementById('app').replaceChildren(h('div', { class: 'shell' }, rail, main));
  onState(paintRail);
  route();
  listen();
  post('sync').then(load).catch(() => {}); // once, when the window opens
  learnPass();
  updateNews();
  if (sys().os !== 'windows') import('./cut.js').catch(() => {}); // there the page cuts the pictures
  // The other pages come one by one while nothing else goes on, so the first visit to a page does not stutter.
  const rest = Object.values(PAGES), next = () => { const p = rest.shift(); if (p) import(p).catch(() => {}).then(() => idle(next, 500)); };
  setTimeout(next, 900);
}).catch((e) => fill(document.getElementById('app'), h('div', { class: 'boot' }, h('h1', {}, 'Hive could not start'), h('p', {}, e.message))));
