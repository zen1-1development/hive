// Stats: the games you connected, with their public numbers, the history Hive builds, and Roblox's own numbers with a key.
import { S, h, fill, icon, link, go, get, post, load, act, ask, toast, dialog, empty, field, input, menu, pageHead, seg, hexBadge, locked } from './core.js';

const MIN = 60e3, HOUR = 36e5, DAY = 864e5;
const KEYS = 'https://create.roblox.com/dashboard/credentials';
let days = 7, measure = 'playing'; // kept while Hive is open

/* ---------- words and numbers ---------- */
const no = (v) => v === null || v === undefined || !Number.isFinite(v);
const full = (v) => (no(v) ? 'Not known' : Math.round(v).toLocaleString('en-US'));
const big = (v, digits = 1) => (no(v) ? '?' : Math.abs(v) < 999999.5 ? (v % 1 && Math.abs(v) < 10 ? v.toLocaleString('en-US', { maximumFractionDigits: 1 }) : full(v)) : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: digits }).format(v));
const share = (v, digits = 1) => { if (no(v)) return '?'; const p = v * 100; return p.toLocaleString('en-US', { maximumFractionDigits: p && p < 1 ? Math.max(2, digits) : digits }) + '%'; };
const minutes = (v) => (no(v) ? '?' : v.toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' min');
const robux = (v) => (no(v) ? '?' : big(v) + ' Robux');
const plus = (v, f = big) => (v > 0 ? '+' : v < 0 ? '-' : '') + f(Math.abs(v));
const date = (t, o) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...o });
const utc = (t, o) => date(t, { timeZone: 'UTC', ...o });
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const isToday = (t) => new Date(t).toDateString() === new Date().toDateString();
const moment = (t) => (isToday(t) ? clock(t) : `${date(t)}, ${clock(t)}`);
const bad = (e) => toast(e.message, { bad: true });
function gameIcon(g, size) {
  const none = () => h('span', { class: 'stat-icon none', style: { '--s': size + 'px' } }, icon('gamepad', Math.round(size * 0.5)));
  if (!g.icon) return none();
  const pic = h('img', { class: 'stat-icon', style: { '--s': size + 'px' }, src: `/api/stats/icon?id=${g.id}&v=${g.icon}`, alt: '', onerror: () => pic.replaceWith(none()) });
  return pic;
}

/* "8% more than the 7 days before", for an amount or, with points, for a share. Gives [true: up, false: down, null: neither, the words].
   Next to zero or less a percentage means nothing, so the number of before is shown. */
export function compare(now, before, { points, n = days } = {}) {
  if (no(now) || no(before)) return null;
  const were = `the ${n} days before`;
  if (points) {
    const d = (now - before) * 100;
    return Math.abs(d) < 0.05 ? [null, `The same as ${were}`] : [d > 0, `${Math.abs(d).toLocaleString('en-US', { maximumFractionDigits: 1 })} points ${d > 0 ? 'higher' : 'lower'} than ${were}`];
  }
  if (before <= 0 || now < 0) return [null, `${before < 0 ? '-' : ''}${big(Math.abs(before))} in ${were}`];
  const r = now / before - 1;
  if (Math.abs(r) < 0.005) return [null, `About the same as ${were}`];
  return [r > 0, r > 4 ? `${big(Math.round(now / before))} times ${were}` : `${Math.max(1, Math.round(Math.abs(r) * 100))}% ${r > 0 ? 'more' : 'less'} than ${were}`];
}
function versus(now, before, o) {
  const c = compare(now, before, o);
  return c && h('span', { class: 'versus' }, c[0] !== null && icon(c[0] ? 'up' : 'down', 14), c[1]);
}

/* ---------- charts ---------- */
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, a, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); e.append(...kids.filter(Boolean)); return e; };
// Parts of a line that really were measured. A point is [time, value, 1 when nothing was measured before it].
function runs(points) {
  const out = []; let run = null;
  for (const p of points) { if (no(p[1])) { run = null; continue; } if (!run || p[2]) out.push(run = []); run.push(p); }
  return out;
}
const lineOf = (run, x, y) => run.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('');
function draw(points, x, y, floor) {
  return runs(points).flatMap((r) => (r.length < 2 ? [svg('circle', { class: 'c-dot', cx: x(r[0][0]), cy: y(r[0][1]), r: 2.2 })]
    : [floor !== undefined && svg('path', { class: 'c-area', d: `${lineOf(r, x, y)}L${x(r.at(-1)[0]).toFixed(1)} ${floor}L${x(r[0][0]).toFixed(1)} ${floor}Z` }), svg('path', { class: 'c-line', d: lineOf(r, x, y) })])).filter(Boolean);
}
// The last 24 hours, small. The numbers beside it say it in words.
function spark(points, now) {
  const w = 132, t = 34, top = Math.max(1, ...points.map((p) => p[1] || 0));
  return svg('svg', { class: 'spark', viewBox: `0 0 ${w} ${t}`, 'aria-hidden': 'true' }, svg('line', { class: 'c-base', x1: 0, x2: w, y1: t - 1, y2: t - 1 }), ...draw(points, (v) => 3 + (v - now + DAY) / DAY * (w - 6), (v) => t - 3 - v / top * (t - 7), t - 1));
}
// Round steps for a scale.
function steps(lo, hi, n, whole) {
  const raw = (hi - lo) / n || 1, p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(whole ? 1 : 0, [1, 2, 2.5, 5, 10].find((m) => m * p >= raw) * p);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step * 0.999; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return out;
}
// The words of a scale, with as many digits as it takes to tell them apart.
function scale(ticks, format) { for (let n = 1; n < 6; n++) { const out = ticks.map((v) => format(v, n)); if (n === 5 || new Set(out).size === out.length) return out; } return []; }
/* points: [time, value, gap, note]. With axis: a scale on the left and dates below. Without: a small one.
   Mouse and arrow keys show each moment. The table beside it has the same numbers. */
function chart({ points, from, to, format, axis, label, height = 220, zero = true, whole, when, f }) {
  const real = points.filter((p) => !no(p[1]));
  const tip = h('div', { class: 'chart-tip', hidden: true });
  const box = h('div', { class: 'chart' + (axis ? '' : ' mini'), tabindex: '0', role: 'img', 'aria-label': label, dataset: { f }, style: { height: height + 'px' } }, tip);
  const lo0 = zero ? 0 : Math.min(...real.map((p) => p[1])), hi0 = Math.max(...real.map((p) => p[1]));
  // A scale never closer than 2 points of a share or 4 of a count, so a tiny change does not look like a big one.
  const flat = Math.max(0, ((whole ? 4 : 0.02) - (hi0 - lo0)) / 2), over = whole ? 0 : Math.max(0, hi0 + flat - 1);
  const ticks = zero ? steps(0, hi0 || (whole ? 2 : 1), 3, whole) : steps(Math.max(0, lo0 - flat - over), hi0 + flat - over, 3, whole), lo = ticks[0], hi = axis ? ticks.at(-1) : hi0 * 1.06 || 1;
  const cross = svg('g', { class: 'c-cross', visibility: 'hidden' }, svg('line', {}), svg('circle', { r: 4.5 }));
  const names = axis ? scale(ticks, axis) : [];
  const under = axis ? 26 : 3, above = axis ? 10 : 7;
  let at = -1, x, y, last = 0;
  function paint() {
    const w = box.clientWidth;
    if (!w || w === last) return;
    last = w;
    const left = axis ? Math.max(...names.map((n) => n.length)) * 7.4 + 12 : 5, right = axis ? 10 : 6;
    x = (t) => left + (to > from ? (t - from) / (to - from) : 1) * (w - left - right);
    y = (v) => height - under - (v - lo) / (hi - lo || 1) * (height - above - under);
    const kids = axis ? ticks.flatMap((v, i) => [svg('line', { class: 'c-grid', x1: left, x2: w - right, y1: y(v), y2: y(v) }), svg('text', { class: 'c-text', x: left - 10, y: y(v) + 4, 'text-anchor': 'end' }, names[i])]) : [svg('line', { class: 'c-grid', x1: 0, x2: w, y1: height - under, y2: height - under })];
    if (axis) kids.push(...along(w, left, right));
    const end = real.at(-1);
    kids.push(...draw(points, x, y, zero ? y(lo) : undefined), svg('circle', { class: 'c-end', cx: x(end[0]), cy: y(end[1]), r: 4 }), cross);
    box.querySelector('svg')?.remove();
    box.prepend(svg('svg', { width: w, height, 'aria-hidden': 'true' }, ...kids));
    if (at >= 0) show(at);
  }
  // Times below: hours for a short stretch, else days, never closer than they fit.
  function along(w, left, right) {
    const span = to - from, room = Math.max(2, Math.floor((w - left - right) / 84)), hours = span < 2.2 * DAY;
    const step = (hours ? [0.25, 0.5, 1, 2, 3, 6, 12, 24].map((n) => n * HOUR) : [1, 2, 4, 7, 14, 28].map((n) => n * DAY)).find((s) => span / s <= room) || 28 * DAY;
    const out = [], d = new Date(from); d.setHours(0, 0, 0, 0);
    for (let t = d.getTime(), i = 0; t <= to && i < 4000; i++) {
      if (t >= from && x(t) > left + 14 && x(t) < w - right - 14) out.push(svg('text', { class: 'c-text', x: x(t), y: height - 6, 'text-anchor': 'middle' }, hours && new Date(t).getHours() + new Date(t).getMinutes() ? clock(t) : date(t)));
      if (step >= DAY) { d.setDate(d.getDate() + step / DAY); t = d.getTime(); } else t += step;
    }
    return out;
  }
  function show(i) {
    at = i;
    const on = i >= 0 && x && real[i];
    tip.hidden = !on; cross.setAttribute('visibility', on ? 'visible' : 'hidden');
    if (!on) return;
    const [t, v, , note] = on, px = x(t), py = y(v), [line, dot] = cross.children;
    for (const [k, n] of Object.entries({ x1: px, x2: px, y1: 4, y2: height - under })) line.setAttribute(k, n);
    dot.setAttribute('cx', px); dot.setAttribute('cy', py);
    fill(tip, h('b', {}, format(v)), h('span', {}, when(t)), note && h('span', {}, note));
    const wide = tip.offsetWidth, tall = tip.offsetHeight, up = py - tall - 14;
    tip.style.transform = `translate(${Math.max(0, Math.min(box.clientWidth - wide, px - wide / 2))}px, ${!axis ? -tall - 2 : up > 0 ? up : py + 14}px)`;
  }
  const near = (e) => { const px = e.clientX - box.getBoundingClientRect().left; let b = -1, d = Infinity; if (x) real.forEach((p, i) => { const n = Math.abs(x(p[0]) - px); if (n < d) { d = n; b = i; } }); return b; };
  box.addEventListener('pointermove', (e) => { const i = near(e); if (i !== at) show(i); });
  box.addEventListener('pointerleave', () => show(-1));
  box.addEventListener('focus', () => { if (box.matches(':focus-visible')) show(real.length - 1); });
  box.addEventListener('blur', () => show(-1));
  box.addEventListener('keydown', (e) => {
    const jump = Math.max(1, Math.round(real.length / 100)), next = { ArrowLeft: at - jump, ArrowRight: at + jump, Home: 0, End: real.length - 1 }[e.key];
    if (e.key === 'Escape') show(-1); else if (next !== undefined) { e.preventDefault(); show(Math.max(0, Math.min(real.length - 1, next))); }
  });
  new ResizeObserver(paint).observe(box);
  return box;
}
const scroller = (label, ...kids) => h('div', { class: 'stat-scroll', tabindex: '0', role: 'group', 'aria-label': label }, kids);
const table = (head, rows, open, f) => h('details', { class: 'stat-table', open: open.has(f), ontoggle: (e) => { if (e.target.open) open.add(f); else open.delete(f); } }, h('summary', { dataset: { f: 'table-' + f } }, 'Show as a table'),
  scroller('Table', h('table', {}, h('thead', {}, h('tr', {}, head.map((x) => h('th', { scope: 'col' }, x)))), h('tbody', {}, rows.map(([first, ...rest]) => h('tr', {}, h('th', { scope: 'row' }, first), rest.map((x) => h('td', {}, x))))))));

// Paints a part of the page again only when it says something new, and gives the keyboard its place back.
function part(host, paint) {
  let seen = '';
  return (what) => {
    const now = JSON.stringify(what);
    if (now === seen) return;
    seen = now;
    const f = host.contains(document.activeElement) ? document.activeElement.dataset.f : '';
    paint();
    if (f) [...host.querySelectorAll('[data-f]')].find((e) => e.dataset.f === f)?.focus({ preventScroll: true });
  };
}
// Asks again every minute while the page is open and in sight.
function everyMinute(page, run) {
  let last = Date.now();
  const due = () => { if (page.isConnected && !document.hidden && Date.now() - last > 55e3) { last = Date.now(); run(); } };
  const t = setInterval(() => { if (page.isConnected) due(); else { clearInterval(t); document.removeEventListener('visibilitychange', due); } }, 5000);
  document.addEventListener('visibilitychange', due);
}
const troubled = (t, at) => t && h('div', { class: 'note-box' }, icon('warn', 18), h('div', {}, t.text, at ? ` These numbers are from ${moment(at)}.` : '', t.next > Date.now() ? ` Next try at ${clock(t.next)}.` : ''));

/* ---------- connecting ---------- */
function connectForm({ known, value = '', done }) {
  const box = input(value, { spellcheck: 'false', maxlength: 500, placeholder: 'https://www.roblox.com/games/...', autofocus: true, oninput: () => f.error('') });
  const f = field('Your game', box, { hint: 'Paste the link of its page on Roblox, or its place number.' });
  const ok = h('button', { class: 'btn primary', type: 'button', onclick: () => send(box.value) }, 'Connect');
  const busy = (on) => { el.querySelectorAll('button').forEach((b) => { b.disabled = on; }); ok.textContent = on ? 'Looking' : 'Connect'; };
  async function send(text) {
    if (ok.disabled) return;
    if (!String(text).trim()) { f.error('Paste the link of the game first.'); return; }
    busy(true);
    try { const r = await post('stats/add', { link: String(text) }); await load().catch(() => {}); if (r.had) toast('This game is connected already'); done(r.id); } catch (e) { box.value = String(text); f.error(e.message); }
    busy(false);
  }
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(box.value); } });
  const el = h('div', { class: 'stat-connect', role: 'form', 'aria-label': 'Connect a game' }, f, h('div', { class: 'row' }, ok),
    known.length > 0 && h('div', { class: 'stat-known' }, h('p', { class: 'muted small-text' }, 'Or pick one you work on'), h('div', { class: 'row' }, known.map((k) => h('button', { class: 'btn small', type: 'button', onclick: () => send(k.place) }, icon('plus', 16), h('span', {}, k.name))))));
  return el;
}
function connectDialog(known, value) {
  const d = dialog({ title: 'Connect a game', body: connectForm({ known, value, done: (id) => { d.close(); go('stats/' + id); } }) });
}

/* ---------- all games ---------- */
async function boardPage(ctx) {
  let b = await get('stats'), order = [];
  const host = h('div', { class: 'stat-board' }), note = h('div', { class: 'stat-note' }), foot = h('p', { class: 'muted small-text stat-foot' });
  const button = h('button', { class: 'btn primary', type: 'button', onclick: () => connectDialog(b.known) }, icon('plus', 18), 'Connect a game');
  const row = (g) => h('tr', { class: g.gone ? 'gone' : '' },
    h('th', { scope: 'row' }, h('div', { class: 'stat-game' }, gameIcon(g, 52), h('div', {}, h('a', { href: link('stats', g.id), dataset: { f: 'g' + g.id } }, g.name), h('p', {}, g.gone ? 'Roblox does not show it any more' : g.creator && 'by ' + g.creator)))),
    h('td', { class: 'stat-live', title: full(g.playing) }, big(g.playing)),
    h('td', { class: 'stat-trend' }, spark(g.trend, b.now)),
    h('td', { class: 'stat-visits', title: full(g.visits) }, big(g.visits)), h('td', { class: 'stat-likes' }, no(g.likes) ? 'No votes' : share(g.likes)), h('td', { class: 'stat-favs', title: full(g.favorites) }, big(g.favorites)));
  const body = part(host, () => {
    if (!b.games.length) {
      fill(host, h('div', { class: 'stat-first' }, hexBadge('yellow', 'chart', 72), h('h2', {}, 'See how your game is doing'), h('p', { class: 'muted' }, 'Players right now, visits, likes and badges. No login needed.'), connectForm({ known: b.known, value: ctx.query.place || '', done: (id) => go('stats/' + id) })));
      return;
    }
    // Busiest first when the page opens. After that rows stay where they are.
    if (!order.length) order = [...b.games].sort((x, y) => (y.playing || 0) - (x.playing || 0) || (y.visits || 0) - (x.visits || 0)).map((g) => g.id);
    const at = (g) => { const i = order.indexOf(g.id); return i < 0 ? 999 : i; }, sum = b.games.reduce((s, g) => s + (g.gone ? 0 : g.playing || 0), 0);
    fill(host, b.games.length > 1 && h('p', { class: 'stat-sum' }, h('b', { title: full(sum) }, big(sum)), ` playing now in ${b.games.length} games`),
      h('table', { class: 'stat-list' }, h('thead', {}, h('tr', {}, [['Game', ''], ['Playing now', 'stat-live'], ['Last 24 hours', 'stat-trend'], ['Visits', 'stat-visits'], ['Likes', 'stat-likes'], ['Favourites', 'stat-favs']].map(([t, c]) => h('th', { scope: 'col', class: c }, t)))), h('tbody', {}, [...b.games].sort((x, y) => at(x) - at(y)).map(row))));
  });
  const paint = () => {
    const at = Math.max(0, ...b.games.map((g) => g.at));
    button.hidden = !b.games.length;
    body([b.games.map(({ at: _a, voted: _v, ...g }) => g), b.games.length ? 0 : b.known]);
    fill(note, b.games.length > 0 && troubled(b.trouble, at));
    fill(foot, b.games.length > 0 && [!b.trouble && `Updated at ${moment(at)}. `, 'Hive measures every 15 minutes while it runs. The history starts when you connect a game, and has gaps for the time Hive was closed.']);
  };
  const pull = async (fresh) => { try { b = await get('stats', fresh ? { fresh: 1 } : {}); paint(); } catch { /* the bar on top says when Hive stopped */ } };
  const page = h('div', { class: 'page stats' }, pageHead('Stats', [button]), note, host, foot);
  paint();
  if (b.games.length) pull(true);
  let mine = JSON.stringify(S.stats?.games);
  ctx.onState(() => { const now = JSON.stringify(S.stats?.games); if (now !== mine) { mine = now; pull(); } });
  everyMinute(page, () => { if (b.games.length) pull(true); });
  if (ctx.query.place && b.games.length) setTimeout(() => { if (page.isConnected) connectDialog(b.known, ctx.query.place); }, 50);
  return page;
}

/* ---------- one game ---------- */
const MEASURES = {
  playing: ['Playing', 1, full, true, 'Players at the same time'], visits: ['Visits', 2, full, true, 'All visits so far'], likes: ['Likes', 4, share, false, 'Likes out of all votes'], favorites: ['Favourites', 3, full, true, 'People who made it a favourite'],
};
const GROUPS = [
  ['Players', [
    ['DailyActiveUsers', 'Players a day', full, 'How many different people played, on an average day.'], ['ForwardD1Retention', 'Back the next day', share, 'Also called D1. Of the people who played for the first time, how many came back one day later.'],
    ['ForwardD7Retention', 'Back a week later', share, 'Also called D7. Of the people who played for the first time, how many came back seven days later.'], ['AverageSessionLengthMinutes', 'Time per visit', minutes, 'How long people play before they leave.']]],
  ['Money', [
    ['DailyRevenue', 'Earned', robux, 'Everything together in this time.'], ['PayingUsersCVR', 'Players who pay', share, 'Of everyone who played on a day, how many spent Robux.'], ['AverageRevenuePerPayingUser', 'Per paying player', robux, 'What one of them brought in on an average day.']]],
  ['Being found', [
    ['UniqueUsersWithImpressions', 'People who saw it', full, 'How many people saw the game somewhere on Roblox, on an average day.'], ['ClickCVR', 'Opened its page', share, 'Of the people who saw it, how many opened its page.']]],
];
const SPLITS = [['Platform', 'What they play on'], ['AcquisitionSource', 'How they get to the game']];
const apart = (s) => s.replace(/([a-z])([A-Z])/g, (_m, a, c) => a + ' ' + c.toLowerCase()).replace(/_/g, ' ');

async function gamePage(ctx, id) {
  let d;
  const say = (q) => get('stats/game', { id, days, ...q });
  try { d = await say(); } catch (e) { return h('div', { class: 'page' }, pageHead('Stats'), empty('chart', 'This game is not connected', e.message, h('a', { class: 'btn primary', href: '#/stats' }, 'All games'))); }
  const open = new Set(), hosts = Object.fromEntries(['head', 'note', 'now', 'past', 'more', 'badges'].map((n) => [n, h('section', { class: 'stat-' + n })]));

  let over = false; // removed: the page has nothing to ask any more
  async function remove() {
    if (!(await ask({ title: `Remove ${d.game.name}?`, text: `Hive deletes the history it built for this game${d.more ? ', what came with the key, and the key' : ''}. Nothing changes on Roblox.`, yes: 'Remove', danger: true }))) return;
    over = true;
    if (await act('stats/remove', { id: d.game.id }, 'Removed')) go('stats'); else over = false;
  }
  const head = part(hosts.head, () => fill(hosts.head, pageHead(d.game.name, [h('a', { class: 'btn', href: `https://www.roblox.com/games/${d.game.place}`, target: '_blank', rel: 'noopener noreferrer', dataset: { f: 'site' } }, 'Open on Roblox', icon('external', 16)),
    h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'More', title: 'More', dataset: { f: 'more' }, onclick: (e) => menu(e.currentTarget, [{ icon: 'trash', label: 'Remove from Stats', danger: true, run: remove }]) }, icon('more'))],
  { crumbs: [['Stats', '#/stats']], lead: gameIcon(d.game, 64), sub: d.game.creator && 'by ' + d.game.creator })));

  /* right now */
  const figure = (name, value, title, ...lines) => h('div', { class: 'figure' }, h('h2', {}, name), h('p', { class: 'figure-n', title }, value), lines.filter(Boolean).map((l) => h('p', { class: 'figure-l' }, l)));
  const grown = (c) => (!c ? [] : c.since ? [`${plus(c.gain)} since ${moment(c.since)}`] : [`${plus(c.gain)} in ${days} days`, versus(c.gain, c.before)]);
  const now = part(hosts.now, () => {
    const { game: g, change: c } = d, p = c.playing, l = c.likes;
    fill(hosts.now, h('div', { class: 'stat-pick' }, seg(days, [[7, '7 days'], [28, '28 days']], async (v) => { days = v; try { d = await say(); paint(); } catch (e) { bad(e); } }, 'How far back'), g.at > 0 && h('p', { class: 'muted small-text' }, `Updated at ${moment(g.at)}`)),
      h('div', { class: 'figures' },
        figure('Playing now', big(g.playing), full(g.playing), ...(p ? [`${big(p.avg)} on average, ${big(p.top)} at most`, versus(p.avg, p.before)] : [])),
        figure('Visits', big(g.visits), full(g.visits), ...grown(c.visits)),
        figure('Likes', no(g.likes) ? 'No votes' : share(g.likes), `${full(g.up)} likes, ${full(g.down)} dislikes`, !no(g.likes) && `${big(g.up)} likes, ${big(g.down)} dislikes`, l && (Math.abs(l.gain) < 0.0005 ? `The same as ${days} days ago` : `${plus(l.gain * 100, (v) => v.toLocaleString('en-US', { maximumFractionDigits: 1 }))} points in ${days} days`), g.voted > 0 && g.at - g.voted > 10 * MIN && `From ${moment(g.voted)}`),
        figure('Favourites', big(g.favorites), full(g.favorites), ...grown(c.favorites))),
      !c.playing && !c.visits && !g.gone && h('p', { class: 'muted small-text' }, 'How the numbers change shows up here once Hive has measured for a while.'));
  });

  /* the history Hive built */
  const past = part(hosts.past, () => {
    const [, col, format, whole, what] = MEASURES[measure], start = d.now - days * DAY;
    const points = d.points.map((p) => [p[0], p[col], p[5]]), real = points.filter((p) => !no(p[1]));
    const from = Math.max(start, Math.min((real[0]?.[0] || d.now) - 5 * MIN, d.now - 3 * HOUR)), gaps = real.slice(1).some((p) => p[2]);
    const pick = seg(measure, Object.entries(MEASURES).map(([k, [n]]) => [k, n]), (v) => { measure = v; paint(); hosts.past.querySelector('[aria-checked=true]')?.focus({ preventScroll: true }); }, 'What the chart shows');
    const top = real.reduce((m, p) => (!m || p[1] > m[1] ? p : m), null);
    fill(hosts.past, h('div', { class: 'stat-h' }, h('div', {}, h('h2', {}, 'History'), h('p', { class: 'muted small-text' }, what)), pick),
      real.length ? [chart({ points, from, to: d.now, format, axis: measure === 'likes' ? share : big, zero: measure === 'playing', whole, when: moment, f: 'past', height: 240, label: `${what}, the last ${days} days. The most was ${format(top[1])}, ${moment(top[0])}. The table below has the numbers.` }),
        h('p', { class: 'muted small-text' }, `Measured by Hive since ${moment(d.since)}, every 15 minutes while it runs.${gaps ? ' Where the line stops, Hive was closed or Roblox did not answer.' : ''}`), pastTable(real, format)]
        : h('p', { class: 'muted' }, d.since ? 'Nothing was measured in this time.' : 'The first point comes in a moment.'));
  });
  // A short stretch point by point, a longer one a line for each day.
  function pastTable(real, format) {
    if (real.at(-1)[0] - real[0][0] < DAY) return table(['Time', MEASURES[measure][0]], [...real].reverse().map((p) => [moment(p[0]), format(p[1])]), open, 'past');
    const by = new Map();
    for (const p of real) { const k = new Date(p[0]).toDateString(), v = by.get(k) || { t: p[0], lo: p[1], hi: p[1], n: 0 }; v.lo = Math.min(v.lo, p[1]); v.hi = Math.max(v.hi, p[1]); v.n++; by.set(k, v); }
    return table(['Day', 'Lowest', 'Highest', 'Times measured'], [...by.values()].reverse().map((v) => [date(v.t), format(v.lo), format(v.hi), v.n]), open, 'past');
  }

  /* with a key */
  let typing = false; // the steps to add a key are open, so nothing paints over them
  function keyForm() {
    const box = input('', { type: 'text', class: 'input secret', name: 'hive-roblox', spellcheck: 'false', autocapitalize: 'off', placeholder: 'Paste it here', oninput: () => { f.error(''); fill(warn); } });
    const f = field('Your key', box), warn = h('div', { role: 'alert' });
    const ok = h('button', { class: 'btn primary', type: 'button', onclick: () => send() }, 'Save the key');
    const close = () => { typing = false; drawMore(); hosts.more.querySelector('[data-f=addkey], [data-f=newkey]')?.focus(); };
    async function send(anyway) {
      if (ok.disabled) return;
      if (!box.value.trim()) { f.error('Paste your key first.'); return; }
      ok.disabled = true; ok.textContent = 'Checking'; fill(warn);
      try {
        const { warn: w } = await post('stats/key', { id: d.game.id, key: box.value.trim(), anyway });
        if (!w) { box.value = ''; typing = false; toast('The key works'); await load().catch(() => {}); await refreshMore(); hosts.more.querySelector('h2')?.focus(); return; }
        fill(warn, h('div', { class: 'note-box' }, icon('warn', 18), h('div', { class: 'stack' }, h('b', {}, 'This key can do more than Hive needs'),
          h('ul', { class: 'stat-can' }, w.others > 0 && h('li', {}, 'It can also use ', w.other.join(', '), w.others > w.other.length && ` and ${w.others - w.other.length} more`, '.'), w.all && h('li', {}, 'It works for more games than this one.'), w.forever && h('li', {}, 'It has no end date.')),
          h('p', {}, 'Hive only reads the numbers, but anyone who gets hold of this key could do all of that. A smaller key is safer.'),
          h('div', { class: 'row' }, h('a', { class: 'btn small', href: KEYS, target: '_blank', rel: 'noopener noreferrer' }, 'Make a smaller one', icon('external', 15)), h('button', { class: 'btn small ghost', type: 'button', onclick: () => send(true) }, 'Use it anyway')))));
      } catch (e) { f.error(e.message); }
      ok.disabled = false; ok.textContent = 'Save the key';
    }
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
    return h('div', { class: 'stat-keyform', role: 'form', 'aria-label': 'Add a key' },
      h('ol', { class: 'steps-list' }, h('li', {}, h('a', { href: KEYS, target: '_blank', rel: 'noopener noreferrer' }, 'Open the key page of Roblox'), ' and sign in with the account that may see the analytics of this game.'),
        h('li', {}, 'Press ', h('b', {}, 'Create API Key'), ' and give it a name, such as Hive stats.'), h('li', {}, 'Under ', h('b', {}, 'Access Permissions'), ', pick ', h('b', {}, 'universe-analytics'), ' and nothing else.'),
        h('li', {}, 'Pick only this game: ', h('b', {}, d.game.name), '.'), h('li', {}, 'Under ', h('b', {}, 'Select Operations'), ', pick only ', h('b', {}, 'universe.analytics:read'), '.'),
        h('li', {}, 'Set an end date, for example in 3 months. Roblox also ends a key that nobody uses for 60 days.'), h('li', {}, 'Press ', h('b', {}, 'Save & Generate key'), ', copy the key and paste it here.')),
      f, warn, h('div', { class: 'row' }, ok, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel')),
      h('p', { class: 'ai-safe muted' }, icon('shield', 18), h('span', {}, `The key stays on this PC, ${locked()}. Hive sends it only to apis.roblox.com and never shows more than its last 4 characters. `, h('a', { href: '#/privacy' }, 'Privacy policy'))));
  }
  const openForm = () => { typing = true; drawMore(true); hosts.more.querySelector('.stat-keyform a')?.focus(); };
  async function dropKey() {
    if (!(await ask({ title: 'Remove the key?', text: 'Hive forgets the key and the numbers that came with it. To end the key itself, delete it on Roblox.', yes: 'Remove', danger: true }))) return;
    if (await act('stats/key/remove', { id: d.game.id }, 'Key removed')) { typing = false; await refreshMore(); hosts.more.querySelector('.btn')?.focus(); }
  }
  function tile([name, title, format, line]) {
    const x = d.more.parts[name], about = h('p', { class: 'stat-tile-about' }, line), top = h('h3', {}, title);
    if (!x) return h('div', { class: 'stat-tile wait' }, top, h('p', { class: 'stat-tile-n' }, d.more.problem ? 'No number' : 'Coming'), about);
    if (x.error || no(x.value)) return h('div', { class: 'stat-tile wait' }, top, h('p', { class: 'stat-tile-n' }, 'No number'), h('p', { class: 'figure-l' }, x.error || `Roblox has nothing for ${utc(x.from)} to ${utc(x.to)}.`), about);
    // A day that Roblox left out is a gap too.
    const points = x.points.map((p, i, l) => [p[0], p[1], i && p[0] - l[i - 1][0] > DAY ? 1 : 0, p[2] ? 'Few players, so not certain' : '']);
    return h('div', { class: 'stat-tile' }, top, h('p', { class: 'stat-tile-n', title: format === share || format === minutes ? null : full(x.value) }, format(x.value)),
      h('p', { class: 'figure-l' }, x.n < days ? `Only ${x.n} of ${days} days` : versus(x.mean, x.before, { points: format === share }) || `Nothing to compare with yet`),
      chart({ points, from: x.from, to: x.to, format, label: `${title}, ${utc(x.from)} to ${utc(x.to)}. ${format(x.value)}. The table below has every day.`, height: 58, when: (t) => utc(t, { weekday: 'short' }), f: name }),
      h('p', { class: 'stat-tile-days', 'aria-hidden': 'true' }, h('span', {}, utc(x.from)), h('span', {}, utc(x.to))), about, x.unsure && h('p', { class: 'stat-tile-about' }, 'Roblox calls some of these days not certain, because few people played.'), x.late && h('p', { class: 'stat-tile-about' }, x.late));
  }
  function groupTable(name, list) {
    const have = list.filter(([k]) => d.more.parts[k]?.points?.length), all = [...new Set(have.flatMap(([k]) => d.more.parts[k].points.map((p) => p[0])))].sort((a, b) => b - a);
    return all.length > 0 && table(['Day', ...have.map((x) => x[1])], all.map((t) => [utc(t), ...have.map(([k, , format]) => { const p = d.more.parts[k].points.find((q) => q[0] === t); return p ? format(p[1]) : ''; })]), open, name);
  }
  function split([name, title]) {
    const x = d.more.splits[name], all = x?.groups || [], top = all[0]?.value || 1;
    return h('div', { class: 'split' }, h('h3', {}, title), !x ? h('p', { class: 'muted' }, d.more.problem ? 'No numbers' : 'Coming') : x.error ? h('p', { class: 'muted' }, x.error) : !all.length ? h('p', { class: 'muted' }, 'No players in this time.')
      : h('ul', {}, all.map((s) => h('li', {}, h('span', {}, apart(s.name)), h('span', { class: 'split-n' }, big(s.value)), h('i', { 'aria-hidden': 'true' }, h('u', { style: { width: `${s.value / top * 100}%` } }))))));
  }
  const more = part(hosts.more, () => {
    const m = d.more;
    if (!m) {
      fill(hosts.more, h('div', { class: 'stat-h' }, h('div', {}, h('h2', { tabindex: '-1' }, 'Is this your game?'), h('p', { class: 'muted' }, 'With a key, Roblox also tells how many people come back, how long they play, what they spend and how they find the game.')), !typing && h('button', { class: 'btn', type: 'button', dataset: { f: 'addkey' }, onclick: openForm }, icon('key', 18), 'Add a key')), typing && keyForm());
      return;
    }
    const soon = m.ends > d.now && m.ends - d.now < 14 * DAY, left = Math.max(1, Math.round((m.ends - d.now) / DAY));
    fill(hosts.more, h('div', { class: 'stat-h' }, h('div', {}, h('h2', { tabindex: '-1' }, 'From Roblox'), h('p', { class: 'muted' }, `What only the owner can see. The newest ${m.wait} days are left out, because they can still change.`)), m.loading > 0 && h('p', { class: 'muted stat-loading', role: 'status' }, m.waiting ? `Roblox asked Hive to wait until ${clock(m.waiting)}` : `${m.of - m.loading} of ${m.of} are here`)),
      m.problem && h('div', { class: 'note-box bad' }, icon('warn', 18), h('div', { class: 'stack' }, m.problem, h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', dataset: { f: 'again' }, onclick: async () => { if (await act('stats/again', { id: d.game.id })) refreshMore(); } }, 'Try again')))),
      GROUPS.map(([name, list]) => h('div', { class: 'stat-group' }, h('h3', { class: 'group-h' }, name), h('div', { class: 'stat-tiles' }, list.map(tile)), groupTable(name, list))),
      h('div', { class: 'stat-group' }, h('div', { class: 'splits' }, SPLITS.map(split)), h('p', { class: 'muted small-text' }, 'Players on an average day. One player can count in more than one line.')),
      h('div', { class: 'stat-key' }, icon('key', 18), h('p', {}, m.tail ? ['Key ends in ', h('span', { class: 'mono' }, m.tail), '. '] : 'Key saved. ', soon ? h('b', {}, `It stops working in ${left} ${left === 1 ? 'day' : 'days'}. Make a new one in time.`) : m.ends > d.now ? `Works until ${utc(m.ends, { year: 'numeric' })}.` : !m.ends && 'It has no end date.',
        (m.wide?.others > 0 || m.wide?.all) && ' It can do more than Hive needs. One that only reads the analytics of this game is safer.'),
      h('button', { class: 'btn small', type: 'button', dataset: { f: 'newkey' }, onclick: openForm }, 'New key'), h('button', { class: 'btn small ghost', type: 'button', dataset: { f: 'dropkey' }, onclick: dropKey }, 'Remove key')),
      typing && keyForm());
  });
  function drawMore(form) { if (typing && !form) return; const { waiting, ...m } = d.more || {}; more([d.more && m, waiting, typing, days, d.game.name]); }

  /* badges */
  let all = false;
  const badges = part(hosts.badges, () => {
    const b = d.badges, list = [...(b?.list || [])].sort((x, y) => (y.all || 0) - (x.all || 0));
    fill(hosts.badges, h('div', { class: 'stat-h' }, h('h2', {}, 'Badges'), list.length > 0 && h('p', { class: 'muted small-text' }, `From ${moment(b.at)}`)),
      d.badgeTrouble && h('p', { class: 'muted' }, d.badgeTrouble),
      !b ? !d.badgeTrouble && h('p', { class: 'muted' }, 'Looking') : !list.length ? h('p', { class: 'muted' }, 'This game has no badges.')
        : [scroller('Badges', h('table', { class: 'badge-table' }, h('thead', {}, h('tr', {}, ['Badge', 'Won in total', 'Won on the last day', 'Win rate'].map((x) => h('th', { scope: 'col' }, x)))),
          h('tbody', {}, (all ? list : list.slice(0, 8)).map((x) => h('tr', {}, h('th', { scope: 'row' }, x.name, !x.on && h('span', { class: 'tag' }, 'Off')), h('td', { title: full(x.all) }, big(x.all)), h('td', { title: full(x.day) }, big(x.day)), h('td', {}, share(x.rate))))))),
        h('div', { class: 'row' }, list.length > 8 && !all && h('button', { class: 'btn small', type: 'button', onclick: () => { all = true; paint(); hosts.badges.querySelector('.stat-scroll')?.focus({ preventScroll: true }); } }, `Show all ${list.length}`), h('p', { class: 'muted small-text' }, 'Win rate is the part of a day\'s players who won it, as Roblox counts it.', b.more && ' Only the newest 100 are here.'))]);
  });

  const paint = () => {
    const g = d.game;
    head([g.name, g.creator, g.icon, g.place]);
    fill(hosts.note, g.gone ? h('div', { class: 'note-box' }, icon('warn', 18), h('div', {}, `Roblox does not show this game any more. It may be private or deleted. These numbers are from ${moment(g.at)}.`)) : troubled(d.trouble, g.at));
    hosts.note.hidden = !hosts.note.firstChild;
    now([g, d.change, days]); past([d.points, measure, days]); drawMore(); badges([d.badges, d.badgeTrouble, all]);
  };
  let polling = 0;
  // The parts that come with a key arrive one by one.
  const follow = () => { clearTimeout(polling); if (d.more?.loading) polling = setTimeout(() => { if (page.isConnected) refreshMore(); }, d.more.waiting ? 5000 : 1200); };
  async function refreshMore() { if (over) return; try { d = await say(); paint(); follow(); } catch { /* it was removed, or Hive stopped */ } }
  const pull = async (fresh) => { if (over) return; try { d = await say(fresh ? { fresh: 1 } : {}); paint(); follow(); } catch (e) { if (e.status === 404 && page.isConnected) go('stats'); } };
  const page = h('div', { class: 'page stats' }, Object.values(hosts));
  paint();
  setTimeout(() => pull(true));
  const mine = () => JSON.stringify(S.stats?.games.find((g) => g.id === d.game.id));
  let had = mine();
  ctx.onState(() => { if (mine() !== had) { had = mine(); pull(); } });
  everyMinute(page, () => pull(true));
  return page;
}

export const render = (ctx) => (ctx.parts[0] ? gamePage(ctx, ctx.parts[0]) : boardPage(ctx));
