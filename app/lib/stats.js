'use strict';
/* Stats of Roblox games.
   Without a login: public numbers of any game, asked for all games in one request. Hive builds the history of them itself.
   With a key of the owner: Roblox's own analytics of one game, a day's answers at a time.
     data/stats.json              { games: [{ id (universe), place, places, name, creator, added, last, badges, icon, gone }] }
     data/stats/<id>.json         [[time, playing, visits, favourites, likes, dislikes, 1 when nothing was measured before it], ...]
     data/stats/<id>-roblox.json  what the key gave
     data/stats/<id>.img          the icon
   The key itself is in connections.json (lib/connections.js) and goes only to apis.roblox.com. */
const fs = require('fs');
const path = require('path');
const S = require('./store');
const bus = require('./bus');
const keys = require('./keys');
const settings = require('./settings');
const { roblox } = require('./connections');

const FROM = process.env.HIVE_STATS_FROM || '';
const TEST = process.env.HIVE_DRY && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(FROM) ? FROM : ''; // a pretend Roblox on this PC, only for tests
const url = (host, rest) => (TEST ? `${TEST}/${host}` : `https://${host}.roblox.com`) + rest;
const FILE = path.join(S.DATA, 'stats.json'), DIR = path.join(S.DATA, 'stats');
const MIN = 60e3, HOUR = 36e5, DAY = 864e5;
const EVERY = 15 * MIN, GAP = 25 * MIN; // one point a quarter of an hour. Further apart than GAP: nobody measured
const FINE = 35 * DAY, COARSE = 3 * HOUR, KEEP = 400 * DAY; // older points are kept every 3 hours
const MOST = 50;
const use = { now: () => Date.now(), sleep: (ms) => new Promise((ok) => { setTimeout(ok, ms).unref(); }), perMinute: 25 };

/* ---------- reading what comes in ---------- */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const idOf = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
const words = (v, most) => (typeof v === 'string' ? [...v.replace(/[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim()].slice(0, most).join('') : '');
const list = (v) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object');

/* ---------- asking Roblox ---------- */
let skew = NaN; // the time at Roblox minus the time on this PC, from its last answer
class Trouble extends S.Fail { constructor(why, message, more) { super(502, message); this.why = why; Object.assign(this, more); } }
const OFFLINE = 'Hive could not reach Roblox. Check your internet connection.';
const ODD = 'Roblox did not answer as expected. Try again later.';
async function bytes(res, most) {
  const parts = []; let n = 0;
  for await (const c of res.body || []) { n += c.length; if (n > most) throw new Trouble('odd', ODD); parts.push(c); }
  return Buffer.concat(parts);
}
// How long Roblox wants to be left alone: a number of seconds or a date.
function wanted(res) {
  const h = res.headers.get('retry-after');
  if (!h) return 0;
  const ms = /^\d+$/.test(h.trim()) ? Number(h) * 1000 : Date.parse(h) - use.now();
  return Number.isFinite(ms) ? Math.min(HOUR, Math.max(1000, ms)) : 0;
}
// Never follows a redirect, so nothing that is sent along ever reaches another address.
async function ask(host, rest, { key, body } = {}) {
  let res, text;
  try {
    res = await fetch(url(host, rest), { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000), body: body && JSON.stringify(body),
      headers: { 'User-Agent': 'Hive', Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }), ...(key && { 'x-api-key': key }) } });
    skew = Date.parse(res.headers.get('date')) - use.now(); // not a number when Roblox does not say
    text = (await bytes(res, 8e6)).toString('utf8');
  } catch (e) { throw e instanceof Trouble ? e : new Trouble('net', OFFLINE); }
  let v = null;
  try { v = JSON.parse(text); } catch { /* seen below */ }
  if (res.status === 429) throw new Trouble('wait', 'Roblox is getting too many questions right now. Hive tries again by itself.', { wait: wanted(res), code: Number(v?.error?.code ?? v?.code) || 0 });
  if (res.status >= 500) throw new Trouble('down', 'Roblox has a problem right now. Hive tries again by itself.', { status2: res.status, wait: wanted(res) });
  if (!res.ok) throw new Trouble('no', ODD, { status2: res.status });
  if (v === null && text.trim() !== 'null') throw new Trouble('odd', ODD);
  return v;
}

// The public addresses. One that asks for a pause gets it: as long as it says, or else twice as long each time.
const pauses = new Map(); // address without numbers -> { until, step }
async function open(host, rest) {
  const at = host + rest.split('?')[0].replace(/\d{2,}/g, ''), p = pauses.get(at);
  if (p && use.now() < p.until) throw new Trouble('wait', 'Roblox asked Hive to wait a moment. Hive tries again by itself.', { until: p.until });
  try { const v = await ask(host, rest); pauses.delete(at); return v; } catch (e) {
    if (e.why === 'wait' || e.why === 'down') { const step = Math.min(32 * MIN, p ? p.step * 2 : MIN); e.until = use.now() + (e.wait || step); pauses.set(at, { until: e.until, step }); }
    throw e;
  }
}
async function many(host, rest, ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const r = await open(host, rest + ids.slice(i, i + 50).join(','));
    if (!r || !Array.isArray(r.data)) throw new Trouble('odd', ODD);
    for (const x of list(r.data)) out.set(idOf(x.id ?? x.targetId), x);
  }
  return out;
}

/* ---------- the games ---------- */
let kept = null;
function book() {
  if (kept) return kept;
  const saved = S.readJson(FILE, null);
  if (!saved && S.exists(FILE)) fs.copyFileSync(FILE, path.join(S.DATA, `stats-unreadable-${Date.now()}.json`));
  kept = { games: list(saved?.games).filter((g) => idOf(g.id) && idOf(g.place)).map((g) => ({ ...g, places: Array.isArray(g.places) ? g.places : [g.place], last: g.last || null })) };
  return kept;
}
const store = () => S.writeJson(FILE, book());
const find = (id) => { const g = book().games.find((x) => x.id === Number(id)); if (!g) throw new S.Fail(404, 'That game is not connected any more.'); return g; };
const has = (g) => book().games.includes(g);
const file = (id, end) => path.join(DIR, id + end);

const histories = new Map();
function history(id) {
  if (!histories.has(id)) {
    const f = file(id, '.json'), saved = S.readJson(f, null);
    if (!saved && S.exists(f)) fs.copyFileSync(f, file(id, `-unreadable-${Date.now()}.json`));
    histories.set(id, (Array.isArray(saved) ? saved : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0])));
  }
  return histories.get(id);
}
// What was measured up to now. Points that a wrong clock put later are not shown.
const past = (id, now) => history(id).filter((p) => p[0] <= now);
// Old points become fewer. A gap that is thinned away is remembered by the next point.
function thin(points, now) {
  const out = []; let last = null, gap = 0;
  for (const p of points) {
    if (p[0] < now - KEEP) { gap = 1; continue; }
    if (p[0] < now - FINE) {
      const at = Math.floor(p[0] / COARSE);
      if (at === last) { gap ||= p[6]; continue; }
      last = at;
    }
    out.push(gap && !p[6] ? [...p.slice(0, 6), 1] : p);
    gap = 0;
  }
  return out;
}
/* A wrong clock never costs history. When the newest point is ahead, or more than a day has gone by, the time at Roblox decides.
   Another time there: nothing is measured now. The same time: points ahead came from a wrong clock. They stay, and new ones go before them. */
let wrong = false; // the clock of this PC, at the last measurement
const CLOCK = 'The clock of this PC is wrong, so Hive adds nothing to the history. Set it right and the history goes on.';
function measure(g, now, votes) {
  let points = history(g.id);
  const at = points.findLastIndex((p) => p[0] <= now + HOUR) + 1, before = points[at - 1], later = points.slice(at), l = g.last;
  const odd = later.length > 0 || (!!before && now - before[0] > DAY), told = Number.isFinite(skew);
  if (odd && (told ? Math.abs(skew) > HOUR : later.length)) { wrong = true; return false; }
  if (before && now - before[0] < EVERY - 30e3) return false;
  points = [...points.slice(0, at), [now, l.playing, l.visits, l.favorites, votes ? l.up : null, votes ? l.down : null, !before || now - before[0] > GAP ? 1 : 0], ...later.map((p, i) => (i ? p : [...p.slice(0, 6), 1]))];
  if (!odd || told) points = thin(points, now); // never by a clock that nobody could check
  histories.set(g.id, points);
  S.write(file(g.id, '.json'), JSON.stringify(points));
  return true;
}
function take(g, x, v, now) {
  Object.assign(g, { gone: false, name: words(x.name, 100) || g.name || 'Game ' + g.place, creator: words(x.creator?.name, 60) || g.creator || '', place: idOf(x.rootPlaceId) || g.place });
  const old = g.last || {};
  g.last = { at: now, playing: num(x.playing), visits: num(x.visits), favorites: num(x.favoritedCount), maxPlayers: num(x.maxPlayers), created: Date.parse(x.created) || old.created || 0, updated: Date.parse(x.updated) || old.updated || 0,
    ...(v ? { up: num(v.upVotes), down: num(v.downVotes), voted: now } : { up: old.up ?? null, down: old.down ?? null, voted: old.voted || 0 }) };
}

let trouble = null, going = null, tried = 0;
async function pull() {
  const games = [...book().games], ids = games.map((g) => g.id);
  if (!ids.length) return;
  tried = use.now();
  const [infos, votes] = await Promise.allSettled([many('games', '/v1/games?universeIds=', ids), many('games', '/v1/games/votes?universeIds=', ids)]);
  if (infos.status === 'rejected') { trouble = { text: infos.reason.message, next: infos.reason.until || 0 }; return; }
  trouble = null; wrong = false;
  const now = use.now(); let wrote = false;
  for (const g of games) {
    if (!has(g)) continue; // removed meanwhile
    const x = infos.value.get(g.id);
    if (!x) { if (!g.gone) { g.gone = true; wrote = true; } continue; }
    const v = votes.value?.get(g.id);
    if (g.gone) wrote = true;
    take(g, x, v, now);
    if (measure(g, now, !!v)) wrote = true;
  }
  if (wrong) trouble = { text: CLOCK, next: 0 };
  if (wrote) store();
  icons(games.filter(has)).catch(() => {});
}
const refresh = () => (going ||= pull().catch((e) => { trouble = { text: 'Hive could not save the numbers.', next: 0 }; console.error(e.message); }).finally(() => { going = null; }));
const fresh = () => (going || use.now() - tried > 50e3 || use.now() < tried ? refresh() : null);

/* ---------- icons ---------- */
// The page may only show pictures from Hive itself, so the engine gets them.
const fromRoblox = (u) => { try { const x = new URL(u); return (x.protocol === 'https:' && /(^|\.)rbxcdn\.com$/.test(x.hostname) && !x.port && !x.username) || (!!TEST && x.origin === TEST); } catch { return false; } };
const typeOf = (b) => (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 ? 'image/png' : b.length > 24 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.length > 24 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : '');
const lookedFor = new Map();
async function icons(games) {
  const now = use.now(), need = games.filter((g) => !g.gone && now - (g.icon || 0) > 7 * DAY && now - (lookedFor.get(g.id) || 0) > HOUR);
  if (!need.length) return;
  for (const g of need) lookedFor.set(g.id, now);
  const found = await many('thumbnails', '/v1/games/icons?size=150x150&format=Png&universeIds=', need.map((g) => g.id));
  let got = 0;
  for (const g of need) {
    const x = found.get(g.id);
    if (x?.state !== 'Completed' || !fromRoblox(x.imageUrl)) continue;
    try {
      const res = await fetch(x.imageUrl, { redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Hive' } });
      const b = res.ok ? await bytes(res, 2e6) : null;
      if (!b || !typeOf(b) || !has(g)) continue;
      S.mkdir(DIR);
      fs.writeFileSync(file(g.id, '.img'), b);
      g.icon = now; got++;
    } catch { /* without a picture it works too */ }
  }
  if (got) { store(); bus.changed(); }
}
function icon(req, res, { id }) {
  let b = null;
  try { b = fs.readFileSync(file(find(id).id, '.img')); } catch { /* none */ }
  const type = b && typeOf(b);
  res.writeHead(type ? 200 : 404, { 'Content-Type': type || 'text/plain', 'Cache-Control': type ? 'private, max-age=86400' : 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'", 'Content-Disposition': 'inline', Connection: 'close' });
  res.end(type ? b : 'No such picture');
}

/* ---------- connecting a game ---------- */
const field = (name, message) => new S.Fail(400, message, { field: name });
const HELP = 'Paste the address of the game\'s page on Roblox, such as https://www.roblox.com/games/920587237, or its place number.';
// What was pasted: a place number, or a link to a game. Gives { place } or { universe }.
function read(text) {
  const t = String(text ?? '').trim();
  if (!t) throw field('link', HELP);
  if (/^\d+$/.test(t)) { const place = idOf(t); if (!place) throw field('link', 'That number is too long for a place on Roblox.'); return { place }; }
  let u;
  try { u = new URL(/^[a-z][a-z\d+.-]*:/i.test(t) ? t : 'https://' + t); } catch { throw field('link', HELP); }
  if (!/^https?:$/.test(u.protocol) || !/(^|\.)roblox\.com$/i.test(u.hostname)) throw field('link', /^(.+\.)?ro\.blox\.com$/i.test(u.hostname) ? 'Hive cannot open short links. Open it in your browser, then copy the address from there.' : HELP);
  const q = [...u.searchParams].find(([k]) => /^placeid$/i.test(k))?.[1];
  const place = idOf(/\/(?:games|places)\/(\d+)(?:\/|$)/i.exec(u.pathname)?.[1] || q);
  if (place) return { place };
  const universe = idOf(/\/experiences\/(\d+)(?:\/|$)/i.exec(u.pathname)?.[1]);
  if (universe) return { universe };
  throw field('link', /\/share/i.test(u.pathname) ? 'Hive cannot open share links. Open it in your browser, then copy the address from there.' : HELP);
}
const plain = (e) => (e instanceof S.Fail ? Object.assign(new S.Fail(e.status, e.why === 'wait' ? 'Roblox is getting too many questions right now. Try again in a few minutes.' : e.why === 'down' ? 'Roblox has a problem right now. Try again later.' : e.message, { field: 'link' }), { why: e.why }) : e);
async function add({ link }) {
  const { place, universe } = read(link);
  const same = () => book().games.find((g) => (place ? g.places.includes(place) || g.place === place : g.id === universe));
  if (same()) return { id: same().id, had: true };
  if (book().games.length >= MOST) throw field('link', `Hive can follow ${MOST} games. Remove one first.`);
  let id = universe, x, v;
  try {
    if (!id) id = idOf((await open('apis', `/universes/v1/places/${place}/universe`).catch((e) => { if (e.status2 === 400 || e.status2 === 404) return null; throw e; }))?.universeId);
    if (!id) throw field('link', 'Roblox has no game with this number.');
    const had = book().games.find((g) => g.id === id);
    if (had) { if (place && !had.places.includes(place)) { had.places.push(place); store(); } return { id, had: true }; }
    x = (await many('games', '/v1/games?universeIds=', [id])).get(id);
    if (!x || !idOf(x.rootPlaceId ?? place)) throw field('link', 'Roblox does not show this game. It may be private or deleted.');
    v = (await many('games', '/v1/games/votes?universeIds=', [id]).catch(() => null))?.get(id);
  } catch (e) { throw plain(e); }
  const twice = book().games.find((g) => g.id === id);
  if (twice) return { id, had: true };
  const now = use.now(), root = idOf(x.rootPlaceId) || place, g = { id, place: root, places: [...new Set([place, root].filter(Boolean))], added: now, last: null };
  take(g, x, v, now);
  book().games.push(g);
  store();
  histories.delete(id);
  measure(g, now, !!v);
  icons([g]).catch(() => {});
  return { id };
}
function remove({ id }) {
  const g = find(id);
  roblox.drop(g.id); forget(g.id);
  kept.games = kept.games.filter((x) => x !== g);
  store();
  histories.delete(g.id); lookedFor.delete(g.id);
  for (const end of ['.json', '.img']) fs.rmSync(file(g.id, end), { force: true });
}
// Places Hive has heard of that are not connected yet. Nothing is asked about them before a click.
function known() {
  const out = new Map(), on = new Set(book().games.flatMap((g) => [g.place, ...g.places]));
  const put = (place, name) => { const n = idOf(place); if (n && !on.has(n) && !out.has(n)) out.set(n, { place: n, name: words(name, 80) || 'Place ' + n }); };
  for (const p of settings.get().projects) put(p.place?.placeId, p.name);
  for (const p of require('./studio').state().places) put(p.placeId, p.name);
  return [...out.values()].slice(0, 20);
}

/* ---------- what the public numbers say ---------- */
const liked = (up, down) => (num(up) !== null && num(down) !== null && up + down > 0 ? up / (up + down) : null);
function against(points, last, days, now) {
  const span = days * DAY;
  // The point nearest to a moment, when there is one near enough.
  const near = (t, k) => { let best = null; for (const p of points) if (k(p) !== null && Math.abs(p[0] - t) <= span * 0.08 && (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t))) best = p; return best; };
  const grown = (at, value) => {
    const k = (p) => num(p[at]);
    if (value === null) return null;
    const a = near(now - span, k), b = near(now - 2 * span, k);
    if (a) return { gain: value - k(a), before: b ? k(a) - k(b) : null };
    const s = points.find((p) => p[0] > now - span && k(p) !== null);
    return s && now - s[0] > 10 * MIN ? { gain: value - k(s), since: s[0] } : null;
  };
  // Older points are only kept every 3 hours, so both periods are averaged and counted in pieces of 3 hours.
  const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  const between = (from, to) => {
    const v = points.filter((p) => p[0] > from && p[0] <= to && p[1] !== null), slots = Object.values(Object.groupBy(v, (p) => Math.floor((to - p[0]) / COARSE))).map((s) => mean(s.map((p) => p[1])));
    return { n: v.length, slots: slots.length, avg: v.length ? mean(slots) : null, top: v.reduce((m, p) => (!m || p[1] > m[1] ? p : m), null) };
  };
  const a = between(now - span, now), b = between(now - 2 * span, now - span), full = span / COARSE;
  const likes = (p) => liked(p[4], p[5]), then = near(now - span, likes), l = liked(last?.up, last?.down);
  return {
    playing: a.n > 3 ? { avg: a.avg, top: a.top[1], topAt: a.top[0], before: a.slots > full / 2 && b.slots > full / 2 ? b.avg : null } : null,
    visits: grown(2, last?.visits ?? null), favorites: grown(3, last?.favorites ?? null), likes: then && l !== null ? { gain: l - likes(then) } : null,
  };
}
const card = (g) => ({
  id: g.id, place: g.place, name: g.name, creator: g.creator, added: g.added, gone: !!g.gone, icon: g.icon || 0, at: g.last?.at || 0, playing: g.last?.playing ?? null, visits: g.last?.visits ?? null, favorites: g.last?.favorites ?? null,
  maxPlayers: g.last?.maxPlayers ?? null, up: g.last?.up ?? null, down: g.last?.down ?? null, likes: liked(g.last?.up, g.last?.down), voted: g.last?.voted || 0, created: g.last?.created || 0, updated: g.last?.updated || 0, key: !!roblox.of(g.id),
});
async function board({ fresh: now } = {}) {
  if (now) await fresh();
  const from = use.now() - DAY;
  return { now: use.now(), trouble, known: known(), most: MOST, games: book().games.map((g) => ({ ...card(g), trend: past(g.id, use.now()).filter((p) => p[0] >= from).map((p) => [p[0], p[1], p[6]]) })) };
}

const badging = new Map();
async function badges(g) {
  if (g.badges && use.now() - g.badges.at < 10 * MIN) return;
  try {
    const r = await open('badges', `/v1/universes/${g.id}/badges?limit=100&sortOrder=Desc`);
    if (!Array.isArray(r?.data)) throw new Trouble('odd', ODD);
    if (!has(g)) return;
    g.badges = { at: use.now(), more: !!r.nextPageCursor, list: list(r.data).map((b) => ({ name: words(b.name, 100) || 'Badge', on: b.enabled !== false, day: num(b.statistics?.pastDayAwardedCount), all: num(b.statistics?.awardedCount), rate: num(b.statistics?.winRatePercentage) })) };
    store();
  } catch (e) { badging.set(g.id, e.message); return; }
  badging.delete(g.id);
}
async function detail({ id, days, fresh: now }) {
  const g = find(id), n = Number(days) === 28 ? 28 : 7;
  if (now) await Promise.all([fresh(), badges(g)]);
  find(id);
  const t = use.now(), points = past(g.id, t);
  analytics(g);
  return { now: t, trouble, days: n, game: card(g), since: points[0]?.[0] || 0, change: against(points, g.last, n, t),
    points: points.filter((p) => p[0] >= t - n * DAY).map((p) => [p[0], p[1], p[2], p[3], liked(p[4], p[5]), p[6]]),
    badges: g.badges || null, badgeTrouble: badging.get(g.id) || '', more: more(g, n) };
}

/* ---------- with a key: Roblox's own numbers ----------
   late: the newest days that are left out. Roblox does not say when a day is final, so two days always wait.
   Who came back after 1 or 7 days is only known 1 or 7 days later. */
const WAIT = 2;
const PARTS = {
  DailyActiveUsers: { late: WAIT }, ForwardD1Retention: { late: WAIT + 1, share: true }, ForwardD7Retention: { late: WAIT + 7, share: true }, AverageSessionLengthMinutes: { late: WAIT },
  DailyRevenue: { late: WAIT, sum: true }, PayingUsersCVR: { late: WAIT, share: true }, AverageRevenuePerPayingUser: { late: WAIT }, UniqueUsersWithImpressions: { late: WAIT }, ClickCVR: { late: WAIT, share: true },
};
const SPLITS = ['Platform', 'AcquisitionSource'];
const JOBS = [...Object.keys(PARTS), ...SPLITS];
const today = () => Math.floor(use.now() / DAY) * DAY;
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');

const answers = new Map(); // game -> { parts: { job: { day, until, points | groups | error } } }
function given(id) {
  if (!answers.has(id)) { const v = S.readJson(file(id, '-roblox.json'), null); answers.set(id, { parts: v?.parts && typeof v.parts === 'object' ? v.parts : {} }); }
  return answers.get(id);
}
const line = [], started = []; // jobs that wait, and when the last ones went out
let active = 0, hold = 0, timer = null;
const inLine = new Map(); // game -> Set of jobs that wait or run
function stop(id) {
  for (let i = line.length - 1; i >= 0; i--) if (line[i].id === id) line.splice(i, 1);
  inLine.delete(id);
}
function forget(id) {
  stop(id); answers.delete(id);
  fs.rmSync(file(id, '-roblox.json'), { force: true });
}
// Roblox allows about 30 questions a minute for one owner. All games share one line, a little below that.
function pump() {
  clearTimeout(timer); timer = null;
  while (line.length && active < 3) {
    const now = Date.now();
    while (started.length && now - started[0] > MIN) started.shift();
    const wait = Math.max(hold - now, started.length >= use.perMinute ? started[0] + MIN - now : 0);
    if (wait > 0) { timer = setTimeout(pump, wait + 20); timer.unref(); return; }
    const job = line.shift();
    active++; started.push(now);
    run(job).catch((e) => console.error(e.message)).finally(() => { active--; pump(); });
  }
}
function analytics(g) {
  const k = roblox.of(g.id);
  if (!k || k.problem || (k.ends && k.ends < use.now())) return;
  const parts = given(g.id).parts, now = use.now(), busy = inLine.get(g.id) || new Set();
  for (const name of JOBS) {
    if (busy.has(name) || now < (parts[name]?.until || 0)) continue;
    busy.add(name);
    line.push({ id: g.id, name, tries: 0, secret: k.secret });
  }
  inLine.set(g.id, busy);
  pump();
}
const question = (name) => (PARTS[name]
  ? { metric: name, granularity: 'OneDay', startTime: iso(today() - (56 + 9) * DAY), endTime: iso(today()) }
  : { metric: 'DailyActiveUsers', granularity: 'OneDay', breakdown: [name], startTime: iso(today() - (28 + WAIT) * DAY), endTime: iso(today() - WAIT * DAY) });

async function query(id, body, key) {
  let r = await ask('apis', `/analytics-query-api/v1/universes/${id}/metrics`, { key, body });
  for (let i = 0; r && r.done !== true; i++) {
    const p = String(r.path || '').replace(/^\/+/, '');
    // The answer says where to look next. Only an address of this very game is used.
    if (!new RegExp(`^v1/universes/${id}/operations/metrics/[\\w~=+:-][\\w.~=+:-]{0,400}$`).test(p)) throw new Trouble('odd', ODD);
    if (i > 24) throw new Trouble('down', 'Roblox takes too long to work this out.');
    await use.sleep(Math.min(8000, 700 * 1.5 ** i));
    r = await ask('apis', '/analytics-query-api/' + p, { key });
  }
  if (r?.error) throw new Trouble(Number(r.error.code) === 2001 ? 'no' : Number(r.error.code) === 3000 ? 'wait' : 'down', ODD, { status2: 400, code: Number(r.error.code) || 0 });
  if (!Array.isArray(r?.response?.values)) throw new Trouble('odd', ODD);
  return list(r.response.values);
}
// [[day, value, 1 when Roblox itself calls it uncertain], ...] in order. Guesses about days to come are left out.
function pointsOf(v) {
  const by = new Map();
  for (const p of list(v.dataPoints)) {
    const day = Math.floor(Date.parse(p.time) / DAY) * DAY;
    if (Number.isFinite(day) && Number.isFinite(p.value) && p.status !== 'Projected') by.set(day, [day, p.value, p.status === 'NotStatisticallySignificant' ? 1 : 0]);
  }
  return [...by.values()].sort((a, b) => a[0] - b[0]);
}
async function run(job) {
  const { id, name } = job, day = today();
  // The key may be removed or replaced while a question is on its way. Its answer is dropped then.
  const mine = () => { const k = roblox.of(id); return k && k.secret === job.secret ? k : null; };
  const over = (part) => {
    if (!mine()) return;
    inLine.get(id)?.delete(name);
    const all = given(id), had = all.parts[name];
    all.parts[name] = part.error && had && !had.error ? { ...had, until: part.until, late: part.error } : { ...part, day };
    if (!part.error) { S.mkdir(DIR); S.write(file(id, '-roblox.json'), JSON.stringify(all)); }
  };
  const k = mine();
  if (!k) return;
  try {
    const values = await query(id, question(name), await keys.unlock(k.secret));
    const next = day + DAY;
    if (!PARTS[name]) return over({ until: next, groups: values.map((v) => { const b = list(v.breakdowns).find((x) => x.dimension === name) || {}; return { name: words(b.displayValue, 60) || words(String(b.value ?? ''), 60) || 'Not known', points: pointsOf(v) }; }).slice(0, 200) });
    const points = values.length ? pointsOf(values[0]) : [];
    // Without the newest day that should be there, Roblox is still counting, so Hive asks again in 3 hours.
    const whole = points.some((p) => p[0] === day - (PARTS[name].late + 1) * DAY);
    over({ until: whole ? next : Math.min(next, use.now() + 3 * HOUR), points });
  } catch (e) {
    if (!mine()) return;
    if (!(e instanceof S.Fail)) { inLine.get(id)?.delete(name); throw e; }
    const locked = !(e instanceof Trouble); // Windows could not open the key
    if (locked || e.status2 === 401 || e.status2 === 403) {
      k.problem = locked ? e.message : 'Roblox does not accept this key any more, or not for this game. It may have ended or been turned off.';
      stop(id);
      return;
    }
    if (e.why === 'wait' && e.code !== 3000 && job.tries < 6) { hold = Math.max(hold, Date.now() + (e.wait || Math.min(8 * MIN, 5000 * 2 ** job.tries))); job.tries++; line.unshift(job); return; }
    if ((e.why === 'net' || e.why === 'down') && job.tries < 2) { job.tries++; await use.sleep(1500 * 3 ** job.tries); if (mine()) line.push(job); return; }
    const never = e.why === 'no' || e.code === 3000;
    over({ error: never ? 'Roblox does not give this number for this game.' : e.why === 'net' ? OFFLINE : 'Roblox did not answer. Hive tries again when you come back to this page.', until: never ? day + DAY : use.now() + 5 * MIN });
  }
}

// Roblox sends a share as a fraction: 0.03 for 3% (seen in real answers, Dec 2026). A value above 1 could only be a percentage.
const hundred = (parts) => Object.keys(PARTS).some((n) => PARTS[n].share && (parts[n]?.points || []).some((p) => p[1] > 1));
function more(g, days) {
  const k = roblox.of(g.id);
  if (!k) return null;
  const { parts } = given(g.id), by = hundred(parts) ? 100 : 1, busy = inLine.get(g.id);
  const mean = (l) => (l.length ? l.reduce((s, p) => s + p[1], 0) / l.length : null);
  const out = {}, splits = {};
  for (const [name, P] of Object.entries(PARTS)) {
    const x = parts[name];
    if (!x) continue;
    if (x.error) { out[name] = { error: x.error }; continue; }
    // From the day it was asked, so numbers of yesterday stay whole until the new ones are here.
    const end = x.day - P.late * DAY, from = end - days * DAY;
    const pts = x.points.map((p) => [p[0], P.share ? p[1] / by : p[1], p[2]]), now = pts.filter((p) => p[0] >= from && p[0] < end), was = pts.filter((p) => p[0] >= from - days * DAY && p[0] < from);
    const enough = now.length >= days * 0.8 && was.length >= days * 0.8;
    out[name] = { from, to: end - DAY, n: now.length, points: now, value: now.length ? (P.sum ? now.reduce((s, p) => s + p[1], 0) : mean(now)) : null, mean: mean(now), before: enough ? mean(was) : null, unsure: now.some((p) => p[2]), late: x.late || '' };
  }
  for (const name of SPLITS) {
    const x = parts[name];
    if (!x) continue;
    if (x.error) { splits[name] = { error: x.error }; continue; }
    const end = x.day - WAIT * DAY, from = end - days * DAY, inside = (p) => p[0] >= from && p[0] < end;
    const n = new Set(x.groups.flatMap((s) => s.points.filter(inside).map((p) => p[0]))).size;
    const all = x.groups.map((s) => ({ name: s.name, value: n ? s.points.filter(inside).reduce((a, p) => a + p[1], 0) / n : 0 })).filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
    const rest = all.length > 7 ? all.splice(6) : [];
    splits[name] = { from, to: end - DAY, groups: [...all, ...(rest.length ? [{ name: `${rest.length} others`, value: rest.reduce((a, s) => a + s.value, 0) }] : [])] };
  }
  return { tail: k.tail, ends: k.ends || 0, wide: k.wide || null, problem: k.problem || (k.ends && k.ends < use.now() ? 'This key has ended. Make a new one.' : ''), loading: busy?.size || 0, of: JOBS.length, waiting: line.length > 0 && hold > Date.now() ? hold : 0, wait: WAIT, parts: out, splits };
}

/* ---------- the key ---------- */
// What a key may do, from Roblox itself. The names in the answer are only partly documented, so more than one way of writing them counts.
const isStats = (s) => /^universe[.-]analytics(:read)?$/i.test(s.name);
function may(r, id) {
  if (r.enabled === false) throw field('key', 'This key is turned off. Turn it on at Roblox, or make a new one.');
  const ends = Date.parse(r.expirationTimeUtc) || 0;
  if (r.expired === true || (ends && ends < use.now())) throw field('key', 'This key has ended. Make a new one.');
  if (!Array.isArray(r.scopes)) throw new Trouble('odd', ODD);
  const scopes = list(r.scopes).map((s) => ({ name: words(s.name, 80), ops: (Array.isArray(s.operations) ? s.operations : []).map((o) => words(String(o), 30)), on: Object.entries(s).filter(([k, v]) => /^universeIds?$/i.test(k) && v !== null).flatMap(([, v]) => (Array.isArray(v) ? v : [v])).map(String) }));
  const mine = scopes.filter((s) => isStats(s) && (/:read$/i.test(s.name) || s.ops.some((o) => /^read$|:read$/i.test(o))));
  if (!mine.length) throw field('key', 'This key cannot read analytics. Add "universe-analytics" with the operation "universe.analytics:read" to it at Roblox, then paste it again.');
  const on = mine.flatMap((s) => s.on);
  if (on.length && !on.includes(String(id)) && !on.includes('*')) throw field('key', 'This key is for another game. Pick this game for it at Roblox, then paste it again.');
  const other = scopes.flatMap((s) => (isStats(s) ? s.ops.filter((o) => !/^read$|:read$/i.test(o)).map((o) => `${s.name} (${o})`) : [s.name + (s.ops.length ? ` (${s.ops.join(', ')})` : '')])).filter(Boolean);
  return { ends, wide: { other: other.slice(0, 12), others: other.length, all: on.includes('*') || new Set(on).size > 1 } };
}
async function setKey({ id, key, anyway }) {
  const g = find(id), text = String(key ?? '').trim();
  if (!text) throw field('key', 'Paste your key first.');
  if (!/^[\x21-\x7e]{20,4000}$/.test(text)) throw field('key', 'This does not look like a key from Roblox. Copy it again, without spaces or line breaks.');
  keys.know(text);
  const say = (e) => (e instanceof S.Fail && !e.extra ? field('key', e.why === 'wait' ? 'Roblox is getting too many questions right now. Try again in a minute. The key was not saved.' : e.why === 'net' ? OFFLINE + ' The key was not saved.' : 'Roblox could not check the key right now. Try again later. The key was not saved.') : e);
  let can;
  try { can = may(await ask('apis', '/api-keys/v1/introspect', { body: { apiKey: text } }) || {}, g.id); } catch (e) { throw e.why === 'no' ? field('key', 'Roblox does not know this key. Copy it again, or make a new one.') : say(e); }
  if (!anyway && (can.wide.other.length || can.wide.all)) return { warn: { ...can.wide, forever: !can.ends } };
  // One small question shows whether the key really opens this game.
  try { started.push(Date.now()); await ask('apis', `/analytics-query-api/v1/universes/${g.id}/metrics`, { key: text, body: { ...question('DailyActiveUsers'), startTime: iso(today() - 7 * DAY) } }); } catch (e) {
    if (e.status2 === 401 || e.status2 === 403) throw field('key', 'Roblox does not let this key read this game. Check that your account may see the analytics of this game, and that this game is picked for the key.');
    if (e.why !== 'no') throw say(e); // it may not know this number for a very new game
  }
  find(id);
  stop(g.id);
  await roblox.keep({ game: g.id, ends: can.ends, wide: can.wide }, text);
  if (!has(g)) { roblox.drop(g.id); throw new S.Fail(404, 'That game is not connected any more.'); } // removed while Windows locked the key
  analytics(g);
  return { ok: true };
}
function dropKey({ id }) { const g = find(id); roblox.drop(g.id); forget(g.id); }
// After "try again": what failed is asked once more.
function again({ id }) {
  const g = find(id), k = roblox.of(g.id);
  if (k) delete k.problem;
  for (const x of Object.values(given(g.id).parts)) if (x.error || x.late) x.until = 0;
  analytics(g);
}

/* ---------- while Hive runs ---------- */
let clock = null;
function tick() {
  const now = use.now(), since = now < tried ? Infinity : now - tried;
  const due = (g) => { const t = history(g.id).at(-1)?.[0] || 0; return g.gone ? since >= HOUR : wrong || t > now + HOUR ? since >= EVERY - 30e3 : now - t >= EVERY - 30e3; };
  if (book().games.some(due)) refresh();
}
function begin() {
  if (clock || (process.env.HIVE_DRY && !TEST)) return;
  clock = setInterval(tick, MIN); clock.unref();
  setTimeout(tick, TEST ? 100 : 5000).unref();
}
function state() { begin(); return { games: book().games.map((g) => ({ id: g.id, name: g.name, icon: g.icon || 0, places: [...new Set([g.place, ...g.places])], key: !!roblox.of(g.id) })) }; }

module.exports = {
  state, stream: { '/api/stats/icon': icon },
  routes: { GET: { '/api/stats': board, '/api/stats/game': detail }, POST: { '/api/stats/add': add, '/api/stats/remove': remove, '/api/stats/key': setKey, '/api/stats/key/remove': dropKey, '/api/stats/again': again } },
  _: { use, tick, read, thin, against, hundred, may, pointsOf, fromRoblox, typeOf, refresh, history, pauses, url, wanted, fresh: () => { kept = null; histories.clear(); answers.clear(); }, idle: () => !active && !line.length && !going, DIR, FILE },
};
