// Shared building blocks. Every page imports from here.
import { icon, hexShape, ICONS } from './icons.js';
export { icon, hexShape, ICONS };

export const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];

/* ---------- elements ----------
   h('button', { class: 'btn', onclick: fn, disabled: false }, icon('plus'), 'New')   text is always escaped */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [a, b] of Object.entries(v)) el.style.setProperty(a, b);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids.flat(Infinity)) if (k !== undefined && k !== null && k !== false && k !== '') el.append(k instanceof Node ? k : String(k));
}
export function fill(el, ...kids) { el.replaceChildren(); add(el, kids); return el; }

/* ---------- what not every browser has ---------- */
// Runs fn when nothing else goes on. Safari has no idle callback, so there it is a short wait.
export const idle = (fn, ms) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: ms }) : setTimeout(fn, 24));
// Whether the browser keeps your place by itself when something is added above it. Safari does not.
const can = (what, how) => !window.CSS || CSS.supports(what, how); // no CSS at all: a test, not a browser
export const HOLDS = can('overflow-anchor', 'auto');
// Boxes that grow with their text (field-sizing). Without it they get their height here.
const GROWS = can('field-sizing', 'content');
const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + t.offsetHeight - t.clientHeight + 'px'; };
export function fitText(root) { if (!GROWS) for (const t of root.querySelectorAll('textarea')) if (getComputedStyle(t).getPropertyValue('--grows')) grow(t); }
if (!GROWS) for (const on of ['input', 'focusin']) addEventListener(on, (e) => { if (e.target.parentNode && e.target.matches?.('textarea')) fitText(e.target.parentNode); });

/* ---------- talking to the engine ---------- */
export class ApiError extends Error { constructor(m, d, s) { super(m); this.data = d || {}; this.status = s; } }
async function reach(url, opts) {
  try {
    let res = await fetch(url, opts);
    if (res.status === 403 && await knock()) res = await fetch(url, opts); // the engine was started again and does not know this window yet
    offline(false); return res;
  } catch { offline(true); throw new ApiError('Hive stopped running. Open it again from its icon.', {}, 0); }
}
async function call(url, opts) { return read(await reach(url, opts)); }
async function read(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || 'Something went wrong.', data, res.status);
  return data;
}
export const get = (path, q) => call('/api/' + path + (q ? '?' + new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '')) : ''));
export const post = (path, body) => call('/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hive': '1' }, body: JSON.stringify(body || {}) });
/* After a restart of the engine an open window shows who it is, and the engine does too (server.js, the door). Neither says the secret itself, so a
   program that only pretends to be Hive on this port learns nothing. True when it is the real engine. */
let pass = '', knocking = null;
const hexOf = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function mac(...words) {
  const t = new TextEncoder(), k = await crypto.subtle.importKey('raw', t.encode(pass), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hexOf(await crypto.subtle.sign('HMAC', k, t.encode(words.join(':'))));
}
export function knock() {
  if (!pass) return Promise.resolve(false);
  return knocking ||= (async () => {
    const ask = hexOf(crypto.getRandomValues(new Uint8Array(32)));
    const r = await (await fetch('/api/door?ask=' + ask)).json();
    if (r.proof !== await mac('engine', ask, r.number, location.port)) return false;
    return (await fetch('/api/door', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hive': '1' }, body: JSON.stringify({ number: r.number, proof: await mac('window', r.number, location.port) }) })).ok;
  })().catch(() => false).finally(() => { knocking = null; });
}
// The connection was gone for a moment. Is it still Hive that answers?
export const stillHive = () => (pass ? knock() : Promise.resolve(true));
export const learnPass = async () => { try { pass = (await get('door/pass')).pass || ''; } catch { /* without it a restart asks for a new window */ } };
function offline(on) { document.documentElement.classList.toggle('offline', on); }

/* ---------- state ----------
   S holds the last /api/state answer: look, scopes, agents, topics, notes, libraries, templates, trash, skill, home, memoryPath */
export const S = {};
// What this computer calls things: { os: 'windows' | 'mac' | 'linux', name, files, key }. Windows until the engine has answered.
const WINDOWS = { os: 'windows', name: 'Windows', files: 'File Explorer', key: 'Ctrl' };
export const sys = () => S.system || WINDOWS;
// The key of a shortcut is down: Ctrl, and on a Mac also Cmd.
export const cmd = (e) => e.ctrlKey || (sys().os === 'mac' && e.metaKey);
// How saved keys are kept, for after "on this PC, ". The note is there when they cannot be saved (lib/keys.js).
export const locked = () => (S.connections?.note ? 'only until Hive closes' : { windows: 'encrypted for your Windows account', mac: 'encrypted with a key in your Mac\'s keychain', linux: 'encrypted with a key in your keyring' }[sys().os]);
const listeners = new Set();
let tag = '', asked = 0, shown = 0;
export async function load() {
  const mine = ++asked, res = await reach('/api/state', tag ? { headers: { 'if-none-match': tag } } : undefined);
  if (res.status !== 304) { // 304: the same as last time
    const now = await read(res);
    if (mine > shown) { shown = mine; Object.assign(S, now); tag = res.headers.get('etag') || ''; } // a slow older answer never goes over a newer one
  }
  applyLook(S.look);
  for (const fn of [...listeners]) fn();
  return S;
}
// The place of a game as one text, to see that it is another one now, and the line for when that turned always allow off.
export const placeOf = (game) => { const p = S.projects?.[S.scopes.find((x) => x.id === game)?.path]?.place; return p ? `${p.placeId || ''} ${p.name}` : ''; };
export const allowEnded = (game) => toast(`Always allow is off now, because ${S.scopes.find((x) => x.id === game)?.name || 'the game'} ${placeOf(game) ? 'has another place' : 'has no place any more'}.`, { ms: 9000 });
export const onState = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
// Runs a change, reloads the state and shows any error as a toast. Returns undefined when it failed.
export async function act(path, body, done) {
  try { const r = await post(path, body); await load(); if (done) toast(done); return r; } catch (e) { toast(e.message, { bad: true }); return undefined; }
}
/* ---------- dots: something is new ----------
   Kinds: 'ask' it needs you, 'error' it went wrong, 'done' it is finished. Each has its own shape and words, not only a colour. */
const NEWS = { ask: 'Needs you', error: 'Went wrong', done: 'Done' };
export const news = (kind) => (NEWS[kind] ? h('i', { class: 'news', dataset: { k: kind }, title: NEWS[kind] }, h('span', { class: 'hidden-text' }, NEWS[kind])) : null);
export const worst = (kinds) => ['ask', 'error', 'done'].find((k) => kinds.includes(k)) || '';
let titled = 'Hive';
export const setTitle = (t = titled) => { titled = t; const n = (S.dots?.chats || 0) + (S.dots?.tasks || 0), now = (n ? `(${n}) ` : '') + t; if (document.title !== now) document.title = now; };

/* ---------- is everything connected ---------- */
export function syncOf() {
  const s = S.sync, st = S.studio, c = S.connections?.list || [], place = st?.places?.[0]?.name;
  const ai = s?.ai || { ok: hasAi(), name: c[0]?.name, text: hasAi() ? c.find((x) => x.plan)?.name || c[0].name : 'No AI linked' };
  const studio = s?.studio || { ok: !!st?.on && st.places.length > 0, place, text: !st?.installed ? 'Not installed' : st.on ? place || 'No game open' : 'Not open' };
  const memory = s?.memory || { ok: true, text: count(S.notes.length, 'note') };
  return { ai, studio, memory, ok: !!(ai.ok && studio.ok && memory.ok), text: !ai.ok ? 'No AI linked' : !studio.ok ? (st?.installed === false ? 'Get Studio' : 'Open Studio') : !memory.ok ? 'Check memory' : 'All connected' };
}
let syncing = null;
// Checks the AI, Studio and the memory at once.
export function syncNow(quiet) {
  return syncing ||= (async () => {
    document.documentElement.classList.add('syncing');
    try { try { await post('sync'); } catch (e) { if (e.status !== 404) throw e; await post('studio/refresh'); } await load(); const s = syncOf(); if (!quiet) toast(s.text, { bad: !s.ok }); return s; } catch (e) { toast(e.message, { bad: true }); return syncOf(); } finally { syncing = null; document.documentElement.classList.remove('syncing'); }
  })();
}
// Is there an AI that agents can work with? One that only makes pictures, or that does not answer, is none.
export const hasAi = () => (S.connections?.list || []).some((c) => c.ok !== false && c.use !== 'pictures');
// The AI an agent works with. None of its own means the one the engine picks (first, from lib/connections.js).
const aiOf = (a) => (S.connections?.list || []).find((c) => c.id === (a?.ai || S.connections.first) && c.use !== 'pictures');
export const USAGE = 'https://chatgpt.com/settings/usage';
// Under the box you type in: what pays for this. OpenAI asks for the line about ChatGPT.
// chat: the status of a chat. Its own AI counts, because a chat stays with the one it started with. Without a chat it is about the AI of the agent.
export function planLine(a, chat) {
  const ai = chat?.ai || aiOf(a), say = (...x) => h('p', { class: 'plan-line muted small-text' }, x);
  if (ai?.kind === 'openai-plan') return say('Using ChatGPT plan. ', h('a', { href: USAGE, target: '_blank', rel: 'noopener noreferrer' }, 'Manage usage'));
  if (!chat?.ai) return null;
  if (/-plan$/.test(ai.kind)) { const l = chat.plan?.kind === ai.kind && chat.plan.limits?.session; return say(`Using your plan through ${ai.kind === 'claude-plan' ? 'Claude Code' : 'Grok'}.`, l && ` ${Math.round(l.used * 100)}% used this session.`); }
  // Ollama is free, a Gemini key often is, and Hive cannot know it for an AI somebody added.
  return /^(claude|openai|grok|openrouter)$/.test(ai.kind) ? say('This chat uses your paid key.') : null;
}
export const topicOf = (name) => S.topics.find((t) => t.name === name);
export const scopeOf = (id) => S.scopes.find((s) => s.id === id);

/* ---------- moving around ---------- */
export const go = (path) => { location.hash = '#/' + path; };
export const link = (...parts) => '#/' + parts.map(encodeURIComponent).join('/');
let guard = null;
// setGuard(() => true) while a form has unsaved changes. setGuard(null) when it is saved.
export const setGuard = (fn) => { guard = fn; };
export const isDirty = () => !!(guard && guard());
window.addEventListener('beforeunload', (e) => { if (isDirty()) e.preventDefault(); });

/* ---------- themes ---------- */
export const THEMES = [
  { id: 'hive', name: 'Hive', dark: true, v: ['#0b0a09', '#141210', '#1f1b17', '#332c23', '#fbf5ea', '#b3a896', '#ffe10d', '#ff9500', '#1c1100'] },
  { id: 'daylight', name: 'Daylight', dark: false, v: ['#ffffff', '#f6f4f0', '#ffffff', '#ded8cd', '#1d1912', '#675f52', '#ffc400', '#ff9d00', '#1c1100'] },
  { id: 'baseplate', name: 'Baseplate', dark: true, v: ['#0b1a12', '#10241a', '#183325', '#28503a', '#effaf2', '#9dbfab', '#8cf06a', '#2fbf5b', '#06210f'] },
  { id: 'lagoon', name: 'Lagoon', dark: true, v: ['#08141f', '#0d1e2d', '#152c40', '#24455f', '#eef7fd', '#98b4c8', '#5fe3ff', '#1f8bff', '#021526'] },
  { id: 'lava', name: 'Lava', dark: true, v: ['#160908', '#210e0c', '#301613', '#53261f', '#fff1ec', '#cfa297', '#ffb03a', '#ff4326', '#220600'] },
  { id: 'candy', name: 'Candy', dark: false, v: ['#fff5fa', '#ffe8f3', '#ffffff', '#f3c6dc', '#3a1029', '#85526d', '#ff8cc3', '#f25fa8', '#3a0322'] },
];
export const FONTS = [
  { id: 'hive', name: 'Hive', css: '"Hive Display", "Trebuchet MS", "Segoe UI", sans-serif' },
  { id: 'trebuchet', name: 'Rounded', css: '"Trebuchet MS", "Segoe UI", sans-serif' },
  { id: 'bahnschrift', name: 'Technical', css: 'Bahnschrift, "Segoe UI", sans-serif' },
  { id: 'segoe', get name() { return sys().os === 'windows' ? 'Windows' : 'System'; }, get css() { return `"Segoe UI Variable Display", "Segoe UI", ${sys().os === 'windows' ? '' : 'system-ui, '}sans-serif`; } },
  { id: 'gothic', name: 'Geometric', css: '"Century Gothic", "Segoe UI", sans-serif' },
  { id: 'montserrat', name: 'Montserrat (if installed)', css: 'Montserrat, "Trebuchet MS", sans-serif' },
];
const VARS = ['bg', 'surface', 'raised', 'line', 'ink', 'muted', 'a1', 'a2', 'on-accent'];
function lum(hex) { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const mix = (a, b, n) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - n) + parseInt(b.slice(i, i + 2), 16) * n).toString(16).padStart(2, '0')).join('');
export function lookVars(look) {
  const t = THEMES.find((x) => x.id === look.theme) || THEMES[0];
  const out = Object.fromEntries(VARS.map((k, i) => ['--' + k, t.v[i]]));
  // Accent used as text or thin lines needs contrast with the ground.
  out['--accent-ink'] = t.dark ? 'var(--a1)' : 'color-mix(in oklab, var(--a2), black 48%)';
  if (look.accent) {
    // Any colour can be picked, so nudge it until words on it and words in it stay readable.
    let a = look.accent;
    const darkInk = contrast(a, '#17100a') >= 4.5;
    if (!darkInk) while (contrast(a, '#ffffff') < 4.6) a = mix(a, '#000000', 0.06);
    out['--a1'] = darkInk ? mix(a, '#ffffff', 0.2) : a;
    out['--a2'] = darkInk ? a : mix(a, '#000000', 0.16);
    out['--on-accent'] = darkInk ? '#17100a' : '#ffffff';
    let ink = look.accent;
    const grounds = [t.v[0], t.v[1], t.v[2]];
    for (let i = 0; i < 30 && grounds.some((g) => contrast(ink, g) < 4.6); i++) ink = mix(ink, t.dark ? '#ffffff' : '#000000', 0.08);
    out['--accent-ink'] = ink;
  }
  return { vars: out, dark: t.dark };
}
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let wearing = '', worn = '';
// A new theme or font fades in over the old one. now = no fade, for a colour that is still being dragged.
export function applyLook(look, now) {
  const all = JSON.stringify(look);
  if (all === worn) return; // live updates arrive often, and putting on the same look again makes the browser style everything anew
  worn = all;
  const wear = [look.theme, look.accent, look.font, look.corners, look.pattern, look.rail].join();
  const fade = wearing && wear !== wearing && !now && !calm.matches && document.startViewTransition && !document.querySelector('dialog[open]');
  wearing = wear;
  if (!fade) return wearLook(look);
  const v = document.startViewTransition(() => wearLook(look));
  v.ready.catch(() => {}); v.finished.catch(() => {});
}
function wearLook(look) {
  const root = document.documentElement;
  root.classList.add('wearing'); // the whole window fades at once, not piece by piece
  setTimeout(() => root.classList.remove('wearing'), 80);
  const { vars, dark } = lookVars(look);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.style.setProperty('--display', (FONTS.find((f) => f.id === look.font) || FONTS[0]).css);
  root.style.fontSize = look.textSize + 'px';
  root.style.colorScheme = dark ? 'dark' : 'light';
  Object.assign(root.dataset, { tone: dark ? 'dark' : 'light', corners: look.corners, density: look.density, rail: look.rail, side: look.side, compact: look.compactRail ? '1' : '0', pattern: look.pattern });
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', vars['--bg']);
}

/* ---------- hexagons ---------- */
// Small hexagon badge with an icon: hexBadge('orange', 'spark', 44)
export function hexBadge(color, name, size = 40) {
  return h('span', { class: 'hexbadge', dataset: { c: color || 'yellow' }, style: { '--s': size + 'px' } }, hexShape(), icon(name || 'agents', Math.round(size * 0.44)));
}
// Honeycomb of links. items: { href, onclick, color, icon, title, sub, off, add, label }
// arrive: the cells come in one after another, for the first time a page shows them.
export function comb(items, { arrive } = {}) {
  const box = h('div', { class: 'comb' });
  const cells = items.map((it) => {
    const inside = [hexShape(), h('span', { class: 'cell-in' }, icon(it.icon || 'agents', 30), h('b', {}, it.title), it.sub && h('small', {}, it.sub))];
    const props = { class: 'cell' + (it.off ? ' off' : '') + (it.add ? ' add' : ''), dataset: { c: it.color || 'yellow' }, 'aria-label': it.label || it.title, title: it.label || it.title };
    return it.href ? h('a', { ...props, href: it.href }, inside) : h('button', { ...props, type: 'button', onclick: it.onclick }, inside);
  });
  let last = 0;
  const lay = () => {
    const cell = parseFloat(getComputedStyle(box).getPropertyValue('--cell')) || 156;
    const n = Math.max(2, Math.floor((box.clientWidth - cell / 2) / (cell + 8)));
    if (n === last || !box.clientWidth) return;
    last = n;
    const rows = [];
    for (let i = 0; i < cells.length; i += n) rows.push(h('div', { class: 'comb-row' }, cells.slice(i, i + n)));
    const focus = document.activeElement;
    if (arrive) { arrive = false; cells.forEach((c, i) => { c.classList.add('rise'); c.style.setProperty('--i', i); c.addEventListener('animationend', () => c.classList.remove('rise'), { once: true }); }); }
    box.replaceChildren(...rows);
    if (cells.includes(focus)) focus.focus();
  };
  const watch = new ResizeObserver(lay);
  watch.observe(box);
  return box;
}

/* ---------- toasts, menus, dialogs ---------- */
// Plays an element's way out (class "leaving"), then removes it.
export function leave(el) {
  if (el.classList.contains('leaving')) return;
  el.classList.add('leaving'); el.inert = true;
  Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(() => el.remove());
}
export function toast(text, { bad, action, run, ms } = {}) {
  const host = document.getElementById('toasts');
  const el = h('div', { class: 'toast' + (bad ? ' bad' : '') }, icon(bad ? 'warn' : 'check', 18), h('span', {}, text),
    action && h('button', { class: 'btn small', type: 'button', onclick: () => { leave(el); run(); } }, action));
  // Everything behind an open dialog is dimmed and cannot be clicked, so the message goes in front with it.
  const top = [...document.querySelectorAll('dialog[open]')].pop() || document.body;
  if (host.parentNode !== top) top.append(host);
  host.append(el);
  while (host.children.length > 3) host.firstChild.remove();
  setTimeout(() => leave(el), ms || (action ? 9000 : bad ? 7000 : 3200));
}
// Shows "Deleted" with an Undo button. id comes back from the delete call as .trash
export const undoToast = (text, id) => toast(text, { action: 'Undo', run: () => act('restore', { id }, 'Restored') });

let closeMenu = null;
// menu(button, [{ icon or badge: agent, label, hint, run, danger, on (it is the one that is picked) }, { note }, null (divider), ...])
export function menu(anchor, items) {
  if (closeMenu) closeMenu();
  const was = document.activeElement, before = was && was !== document.body ? was : anchor;
  const el = h('div', { class: 'menu', role: 'menu' }, items.map((it) => (!it ? h('hr') : it.note ? h('p', { class: 'menu-note' }, it.note) : h('button', { type: 'button', role: it.on === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': it.on === undefined ? null : String(!!it.on), class: it.danger ? 'danger' : '', disabled: it.disabled, onclick: () => { close(); before.focus?.({ preventScroll: true }); it.run(); } },
    it.badge ? hexBadge(it.badge.color, it.badge.icon || 'agents', 26) : (it.icon || it.on === undefined) && icon(it.icon || 'forward', 18), it.hint ? h('span', { class: 'menu-in' }, it.label, h('small', {}, it.hint)) : h('span', { class: 'menu-in' }, it.label), it.on && icon('check', 16)))));
  document.getElementById('layer').append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth, t = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
  const above = r.bottom + t + 8 > innerHeight;
  el.style.top = (above ? Math.max(8, r.top - t - 6) : r.bottom + 6) + 'px';
  el.style.transformOrigin = `${r.left + r.width / 2 > innerWidth / 2 ? 'right' : 'left'} ${above ? 'bottom' : 'top'}`;
  const out = (e) => { if (!el.contains(e.target)) close(); };
  const key = (e) => {
    const all = [...el.querySelectorAll('button:not(:disabled)')];
    const i = all.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.stopPropagation(); close(); before.focus?.(); } else if (e.key === 'Tab') { close(); before.focus?.(); } else if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
  };
  function close() { leave(el); closeMenu = null; removeEventListener('pointerdown', out, true); removeEventListener('keydown', key, true); removeEventListener('hashchange', close); }
  closeMenu = close;
  addEventListener('pointerdown', out, true);
  addEventListener('keydown', key, true);
  addEventListener('hashchange', close);
  (el.querySelector('[aria-checked=true]') || el.querySelector('button'))?.focus();
}
// Returns { el, close }. Closes on Escape and on a click outside.
export function dialog({ title, body, actions, wide, onclose }) {
  const before = document.activeElement;
  const box = h('dialog', { class: 'dialog' + (wide ? ' wide' : ''), 'aria-label': title }, h('div', { class: 'dialog-in' },
    title && h('header', {}, h('h2', {}, title), h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'Close', onclick: () => close() }, icon('close'))),
    h('div', { class: 'dialog-body' }, body), actions && h('footer', {}, actions)));
  let open = true;
  function close(v) { if (!open) return; open = false; const said = box.querySelector(':scope > #toasts'); if (said) document.body.append(said); box.close(); leave(box); before?.focus?.(); onclose?.(v); }
  box.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  box.addEventListener('pointerdown', (e) => { if (e.target === box && !(typed && actions)) close(); }); // a click beside it never throws away what was typed
  let typed = false;
  box.addEventListener('input', () => { typed = true; });
  document.getElementById('layer').append(box);
  box.showModal();
  box.querySelector('[autofocus]')?.focus();
  return { el: box, close };
}
// const ok = await ask({ title, text, yes: 'Delete', danger: true })
export const ask = ({ title, text, yes = 'OK', no = 'Cancel', danger }) => new Promise((done) => {
  const d = dialog({ title, body: h('p', {}, text), onclose: (v) => done(!!v),
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, no), h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', autofocus: true, onclick: () => d.close(true) }, yes)] });
});
// const p = await pickFolder('Choose a game folder')  -> path or undefined
export const pickFolder = (title) => new Promise((done) => {
  const list = h('div', { class: 'folder-list' });
  const input = h('input', { class: 'input', id: 'folder-path', placeholder: { windows: 'C:\\...', mac: '/Users/...', linux: '/home/...' }[sys().os], spellcheck: 'false', 'aria-label': 'Folder path', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); show(input.value); } } });
  const d = dialog({ title, wide: true, onclose: done, body: [h('div', { class: 'row' }, input, h('button', { class: 'btn', type: 'button', onclick: () => show(input.value) }, 'Open')), list],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: () => { if (input.value.trim()) d.close(input.value.trim()); } }, 'Use this folder')] });
  async function show(p) {
    try {
      const r = await get('folders', { path: p });
      input.value = r.path;
      const item = (name, path, ic = 'folder') => h('button', { type: 'button', class: 'list-item', onclick: () => show(path) }, icon(ic), h('span', {}, name));
      fill(list, r.parent !== null && item('Up one folder', r.parent, 'up'), r.known?.length ? [h('p', { class: 'muted small-text' }, 'Used with Claude before'), r.known.map((k) => item(k, k)), h('p', { class: 'muted small-text' }, 'Browse')] : null, r.dirs.map((x) => item(x.name, x.path)), !r.dirs.length && h('p', { class: 'muted' }, 'No folders inside.'));
      list.scrollTop = 0;
    } catch (e) { toast(e.message, { bad: true }); }
  }
  show('');
});

/* ---------- form pieces ---------- */
let uid = 0;
// field('Name', control, { hint, id }) -> element with .error(text) to show or clear a problem
export function field(label, control, { hint } = {}) {
  const target = control.matches?.('input,select,textarea') ? control : control.querySelector?.('input,select,textarea');
  if (target && !target.id) target.id = 'f' + ++uid;
  const err = h('p', { class: 'field-error', hidden: true, id: 'e' + ++uid });
  const el = h('div', { class: 'field' }, h('label', { for: target?.id }, label), hint && h('p', { class: 'hint' }, hint), control, err);
  el.error = (t) => { err.textContent = t || ''; err.hidden = !t; el.classList.toggle('bad', !!t); if (t && target) { target.setAttribute('aria-describedby', err.id); target.focus(); target.scrollIntoView({ block: 'center' }); } };
  return el;
}
export const input = (value, props) => h('input', { class: 'input', value: value ?? '', autocomplete: 'off', ...props });
export const textarea = (value, props) => h('textarea', { class: 'input', value: value ?? '', ...props });
// select(value, [[value, label], ...], onchange)
export const select = (value, options, onchange, props) => h('select', { class: 'input', onchange: (e) => onchange?.(e.target.value), ...props }, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
/* Every group of radio buttons: the arrow keys, Home and End pick, Tab goes past it. Many pages paint again after a choice.
   Then the button that had the focus is gone, so the focus goes to the picked one of the same group. */
const rove = (all) => { const on = all.find((b) => b.getAttribute('aria-checked') === 'true') || all[0]; all.forEach((b) => { b.tabIndex = b === on ? 0 : -1; }); return all; };
const groupOf = (el) => (el instanceof Element && el.matches('[role=radio]') ? el.closest('[role=radiogroup]') : null);
let held = null; // { name, until }: the group that was used last
const lost = new MutationObserver(() => {
  if (!held || Date.now() > held.until) { held = null; lost.disconnect(); return; }
  if (document.activeElement && document.activeElement !== document.body) return;
  const top = [...document.querySelectorAll('dialog[open]')].pop() || document;
  const box = [...top.querySelectorAll('[role=radiogroup]')].find((g) => g.getAttribute('aria-label') === held.name);
  (box?.querySelector('[aria-checked=true]') || box?.querySelector('[role=radio]'))?.focus({ preventScroll: true });
});
const letGo = (e) => { if (held && !groupOf(e.target?.closest?.('[role=radio]'))) { held = null; lost.disconnect(); } };
addEventListener('pointerdown', letGo, true);
addEventListener('click', (e) => {
  const g = groupOf(e.target.closest?.('[role=radio]'));
  if (!g) return;
  held = { name: g.getAttribute('aria-label'), until: Date.now() + 10000 };
  lost.observe(document.body, { childList: true, subtree: true });
}, true);
addEventListener('keydown', (e) => {
  const g = groupOf(e.target);
  if (!g || e.key === 'Tab') return letGo(e.key === 'Tab' ? {} : e);
  if (e.ctrlKey || e.altKey || e.metaKey) return undefined;
  const all = [...g.querySelectorAll('[role=radio]:not(:disabled)')], i = all.indexOf(e.target), n = all.length;
  const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1 + n, ArrowUp: i - 1 + n, Home: 0, End: n - 1 }[e.key];
  if (to === undefined) return undefined;
  e.preventDefault();
  all[to % n].focus(); all[to % n].click();
  return undefined;
}, true);
// segmented control: seg(value, [[value, label, icon?], ...], onchange, 'Accessible name')
export function seg(value, options, onchange, label) {
  const box = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
  const all = options.map(([o, l, ic]) => h('button', { type: 'button', role: 'radio', 'aria-label': l, onclick: () => { if (o !== value) { slide(o); onchange(o); } } }, ic && icon(ic, 18), l));
  const paint = (v) => { value = v; all.forEach((b, i) => b.setAttribute('aria-checked', String(options[i][0] === v))); rove(all); };
  // The highlight glides from the old choice to the new one.
  const slide = (v) => {
    const from = box.querySelector('[aria-checked=true]')?.getBoundingClientRect();
    paint(v);
    const to = box.querySelector('[aria-checked=true]'), r = to.getBoundingClientRect();
    if (from && !calm.matches) to.animate([{ '--x': `${from.left - r.left}px`, '--y': `${from.top - r.top}px`, '--w': from.width / r.width }, { '--x': '0px', '--y': '0px', '--w': 1 }], { duration: 420, easing: getComputedStyle(box).getPropertyValue('--spring') });
  };
  fill(box, all);
  paint(value);
  return box;
}
export const toggle = (on, label, onchange) => h('label', { class: 'toggle' }, h('input', { type: 'checkbox', role: 'switch', checked: on, onchange: (e) => onchange(e.target.checked) }), h('i'), h('span', {}, label));
// Word chips that are typed in. el.value() gives the list.
export function chips(values, { placeholder, onchange, label } = {}) {
  let list = [...values];
  const inp = h('input', { placeholder: placeholder || 'Add', 'aria-label': label || placeholder || 'Add', autocomplete: 'off' });
  const box = h('div', { class: 'chips input', onclick: (e) => { if (e.target === box) inp.focus(); } });
  const paint = () => { fill(box, list.map((v) => h('span', { class: 'chip' }, v, h('button', { type: 'button', 'aria-label': 'Remove ' + v, onclick: () => { list = list.filter((x) => x !== v); paint(); onchange?.(list); inp.focus(); } }, icon('close', 14)))), inp); };
  const take = () => { const v = inp.value.split(',').map((x) => x.trim()).filter((x) => x && !list.includes(x)); inp.value = ''; if (v.length) { list.push(...v); paint(); onchange?.(list); } };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); take(); inp.focus(); } else if (e.key === 'Backspace' && !inp.value && list.length) { list.pop(); paint(); onchange?.(list); inp.focus(); } });
  inp.addEventListener('blur', take);
  paint();
  box.value = () => { take(); return [...list]; };
  return box;
}
// Colour and icon choosers
export function pickColor(value, onchange) {
  const box = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Colour' });
  const paint = (v) => fill(box, rove(COLORS.map((c) => h('button', { type: 'button', role: 'radio', class: 'swatch', dataset: { c }, 'aria-checked': String(c === v), 'aria-label': c, title: c, onclick: () => { paint(c); onchange(c); } }, hexShape()))));
  paint(value);
  return box;
}
export function pickIcon(value, onchange) {
  const box = h('div', { class: 'iconpick', role: 'radiogroup', 'aria-label': 'Icon' });
  const paint = (v) => fill(box, rove(ICONS.map((n) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(n === v), 'aria-label': n, title: n, onclick: () => { paint(n); onchange(n); } }, icon(n, 20)))));
  paint(value);
  return box;
}

/* ---------- small helpers ---------- */
export function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  if (m < 60 * 24) return Math.round(m / 60) + ' h ago';
  const d = Math.round(m / 1440);
  return d === 1 ? 'yesterday' : d < 30 ? d + ' days ago' : new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
export const count = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many || one + 's'}`;
export async function copyText(text, done = 'Copied') { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast(`${sys().name} blocked the clipboard. Try again.`, { bad: true }); } }
export const empty = (ic, title, text, ...actions) => h('div', { class: 'empty' }, hexBadge('yellow', ic, 72), h('h2', {}, title), text && h('p', {}, text), actions.length ? h('div', { class: 'row center' }, actions) : null);
// pageHead('Agents', [buttons], { crumbs: [['Memory', '#/memory']], lead: element })
export const pageHead = (title, actions, { crumbs, lead, sub } = {}) => h('header', { class: 'page-head' },
  crumbs && h('nav', { class: 'crumbs', 'aria-label': 'Where you are' }, crumbs.map(([l, href]) => [h('a', { href }, l), icon('forward', 14)]), h('span', { 'aria-current': 'page' }, title)),
  h('div', { class: 'page-title' }, lead, h('div', {}, h('h1', { tabindex: '-1' }, title), sub && h('p', { class: 'muted' }, sub)), actions && h('div', { class: 'row actions' }, actions)));
