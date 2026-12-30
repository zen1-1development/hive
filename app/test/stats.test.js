'use strict';
// Stats of games, with a pretend Roblox. Nothing here asks the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(process.env.HIVE_TEST_ROOT || os.tmpdir(), 'hive-stats-'));
const MIN = 60e3, HOUR = 36e5, DAY = 864e5, NOON = Date.UTC(2026, 11, 20, 12);
const KEY = 'rbxkey-' + crypto.randomBytes(40).toString('base64url'), OTHER = 'rbxkey-' + crypto.randomBytes(40).toString('base64url');
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(400)]);
let S, st, conns, keys, base, now = NOON, real = null; // real: the time at Roblox, when this PC has another

/* ---------- the pretend Roblox ---------- */
let asked = [], say = {};
const game = (id, o = {}) => ({ id, rootPlaceId: id * 10, name: 'Game ' + id, creator: { name: 'Maker', type: 'User' }, playing: 100, visits: 5000, maxPlayers: 20, created: '2026-01-01T00:00:00Z', updated: '2026-12-01T00:00:00Z', favoritedCount: 70, ...o });
const values = (n, f, more = {}) => ({ breakdowns: [], dataPoints: Array.from({ length: n }, (_x, i) => ({ time: new Date(Math.floor(now / DAY) * DAY - (n - i) * DAY).toISOString(), value: f(i) })), ...more });
const right = { name: 'k', enabled: true, expired: false, expirationTimeUtc: '2027-06-01T00:00:00Z', scopes: [{ name: 'universe.analytics', operations: ['read'], universeIds: ['1'] }] };
const usual = {
  universe: (id) => ({ json: { universeId: id % 10 ? null : id / 10 } }), games: (ids) => ({ json: { data: ids.map((i) => game(i)) } }), votes: (ids) => ({ json: { data: ids.map((id) => ({ id, upVotes: 90, downVotes: 10 })) } }),
  icons: (ids) => ({ json: { data: ids.map((targetId) => ({ targetId, state: 'Completed', imageUrl: base + '/cdn/a.png' })) } }), cdn: () => ({ raw: PNG }), badges: () => ({ json: { data: [{ name: 'First', enabled: true, statistics: { pastDayAwardedCount: 3, awardedCount: 30, winRatePercentage: 0.083 } }] } }),
  introspect: () => ({ json: right }), metrics: () => ({ json: { done: true, response: { values: [values(66, () => 10)] } } }), poll: () => ({ json: { done: true, response: { values: [] } } }),
};
const web = http.createServer((q, r) => {
  let body = '';
  q.on('data', (c) => { body += c; }).on('end', () => {
    const u = new URL(q.url, base), p = u.pathname, ids = (u.searchParams.get('universeIds') || '').split(',').map(Number);
    const what = /^\/apis\/universes\/v1\/places\/(\d+)\/universe$/.exec(p) ? 'universe' : { '/games/v1/games': 'games', '/games/v1/games/votes': 'votes', '/thumbnails/v1/games/icons': 'icons', '/apis/api-keys/v1/introspect': 'introspect' }[p] || (/^\/cdn\//.test(p) ? 'cdn' : /^\/badges\//.test(p) ? 'badges' : /\/metrics$/.test(p) ? 'metrics' : /\/operations\//.test(p) ? 'poll' : '');
    const sent = body ? JSON.parse(body) : null;
    asked.push({ what, url: q.url, method: q.method, headers: q.headers, body: sent });
    const f = say[what] || usual[what];
    const a = !f ? { status: 404, json: {} } : f(what === 'universe' ? Number(/places\/(\d+)/.exec(p)[1]) : what === 'metrics' || what === 'introspect' ? sent : ids, asked.filter((x) => x.what === what).length, q);
    if (a.drop) return r.destroy();
    r.writeHead(a.status || 200, { 'content-type': 'application/json', date: new Date(real ?? now).toUTCString(), ...a.headers });
    r.end(a.raw || a.text || JSON.stringify(a.json ?? {}));
  });
});
const G = (r, q = {}) => st.routes.GET['/api/' + r](q), P = (r, b = {}) => st.routes.POST['/api/' + r](b);
const until = async (ok, why) => { for (let i = 0; i < 800 && !(await ok()); i++) await new Promise((x) => setTimeout(x, 10)); assert.ok(await ok(), why || 'in time'); };
const idle = () => until(() => st._.idle());
const clean = async () => { await idle(); for (const g of (await G('stats')).games) P('stats/remove', { id: g.id }); say = {}; asked = []; st._.pauses.clear(); now = NOON; real = null; };
const count = (w) => asked.filter((x) => x.what === w).length;

test.before(async () => {
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${web.address().port}`;
  Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hive'), HIVE_DRY: '1', HIVE_STATS_FROM: base }, process.platform === 'win32' ? {} : require('./fake-system').env);
  S = require('../lib/store'); keys = require('../lib/keys'); conns = require('../lib/connections'); st = require('../lib/stats');
  Object.assign(st._.use, { now: () => now, sleep: () => new Promise((r) => { setTimeout(r, 5); }), perMinute: 1e6 });
});
test.beforeEach(() => clean());
test.after(() => { web.closeAllConnections(); web.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

test('links and place numbers are understood, anything else is refused before a request', async () => {
  const ok = { '920587237': { place: 920587237 }, ' 920587237 ': { place: 920587237 }, 'https://www.roblox.com/games/920587237/Adopt-Me': { place: 920587237 }, 'roblox.com/games/920587237': { place: 920587237 }, 'https://www.roblox.com/de/games/920587237/x?a=1#b': { place: 920587237 },
    'https://www.roblox.com/games/start?placeId=77': { place: 77 }, 'https://create.roblox.com/dashboard/creations/experiences/383310974/overview': { universe: 383310974 }, 'https://create.roblox.com/dashboard/creations/experiences/383310974/places/5/configure': { place: 5 } };
  for (const [t, v] of Object.entries(ok)) assert.deepEqual(st._.read(t), v, t);
  for (const t of ['', 'abc', '0', '-5', '99999999999999999999', 'https://evil.example/games/5', 'https://roblox.com.evil.example/games/5', 'https://evilroblox.com/games/5', 'javascript:alert(1)//roblox.com/games/5', 'file:///games/5', 'https://www.roblox.com/users/5/profile', 'https://www.roblox.com/share?code=abc&type=ExperienceDetails', 'https://ro.blox.com/Ebh5']) {
    await assert.rejects(async () => P('stats/add', { link: t }), (e) => e.status === 400 && e.extra.field === 'link' && e.message.length > 20, t);
  }
  assert.equal(asked.length, 0);
});

test('a game is connected once, with its numbers and its icon', async () => {
  const { id } = await P('stats/add', { link: '10' });
  assert.equal(id, 1);
  assert.ok((await P('stats/add', { link: 'https://www.roblox.com/games/10/x' })).had);
  await until(async () => (await G('stats')).games[0].icon);
  const { games: [g] } = await G('stats');
  assert.deepEqual([g.name, g.creator, g.playing, g.visits, g.favorites, g.likes, g.trend.length, g.gone, g.key], ['Game 1', 'Maker', 100, 5000, 70, 0.9, 1, false, false]);
  assert.deepEqual(st.state().games.map((x) => [x.id, x.places]), [[1, [10]]]);
  const res = { writeHead(s, h) { this.s = s; this.h = h; }, end(b) { this.b = b; } };
  st.stream['/api/stats/icon']({}, res, { id: '1' });
  assert.deepEqual([res.s, res.h['Content-Type'], res.b.equals(PNG)], [200, 'image/png', true]);
  assert.ok(asked.every((x) => !x.headers['x-api-key'] && !x.headers.cookie && x.headers['user-agent'] === 'Hive'));
  await assert.rejects(P('stats/add', { link: '11' }), /no game with this number/);
  say.games = () => ({ json: { data: [] } });
  await assert.rejects(P('stats/add', { link: '20' }), /private or deleted/);
});

test('icons come only from the picture address of Roblox', async () => {
  for (const u of ['https://tr.rbxcdn.com/a', 'https://t0.rbxcdn.com/b?c=1']) assert.ok(st._.fromRoblox(u), u);
  for (const u of ['http://tr.rbxcdn.com/a', 'https://rbxcdn.com.evil.example/a', 'https://evilrbxcdn.com/a', 'https://tr.rbxcdn.com:8080/a', 'https://a@tr.rbxcdn.com/a', 'https://127.0.0.1/a', 'file:///c:/a', '', null]) assert.ok(!st._.fromRoblox(u), String(u));
  say.cdn = () => ({ raw: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') });
  await P('stats/add', { link: '10' }); await until(() => count('cdn'));
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!fs.existsSync(path.join(st._.DIR, '1.img')));
  say.icons = (ids) => ({ json: { data: ids.map((targetId) => ({ targetId, state: 'Completed', imageUrl: 'https://evil.example/a.png' })) } });
  now += 2 * HOUR; await G('stats', { fresh: 1 });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(count('cdn'), 1);
});

test('twenty games go in one request, and one point is kept a quarter of an hour', async () => {
  for (let i = 1; i <= 20; i++) await P('stats/add', { link: String(i * 10) });
  asked = [];
  for (let i = 0; i < 30; i++) { now += MIN; await G('stats', { fresh: 1 }); }
  assert.deepEqual([count('games'), count('votes')], [30, 30]);
  assert.equal(new URL(asked.find((x) => x.what === 'games').url, base).searchParams.get('universeIds').split(',').length, 20);
  assert.deepEqual(st._.history(1).map((p) => [(p[0] - NOON) / MIN, p[6]]), [[0, 1], [15, 0], [30, 0]]);
  await G('stats', { fresh: 1 }); assert.equal(count('games'), 30, 'not again within a minute');
  assert.equal(JSON.parse(fs.readFileSync(path.join(st._.DIR, '1.json'))).length, 3);
});

test('time that nobody measured is a gap, also after a restart and when old points become fewer', async () => {
  await P('stats/add', { link: '10' });
  now += 15 * MIN; await G('stats', { fresh: 1 });
  now += 3 * HOUR; st._.fresh(); await G('stats', { fresh: 1 });
  assert.deepEqual(st._.history(1).map((p) => p[6]), [1, 0, 1]);
  const old = Array.from({ length: 4 * 24 * 60 }, (_x, i) => [NOON - 60 * DAY + i * 15 * MIN, 1, 1, 1, 1, 1, i === 10 ? 1 : 0]);
  const few = st._.thin(old, NOON);
  assert.ok(few.length < 35 * 96 + 25 * 8 + 5 && few.length > 35 * 96, few.length);
  assert.equal(few.filter((p) => p[6]).length, 1, 'the gap is still known');
  assert.deepEqual(st._.thin(few, NOON), few, 'thinning twice changes nothing');
});

test('missing or strange fields never become numbers', async () => {
  say.games = (ids) => ({ json: { data: ids.map((id) => ({ id, rootPlaceId: 10, name: 'A\u202eB\n<b>', playing: '5', visits: -1, favoritedCount: null })) } });
  say.votes = (ids) => ({ json: { data: ids.map((id) => ({ id, upVotes: 0, downVotes: 0 })) } });
  await P('stats/add', { link: '10' });
  const { games: [g] } = await G('stats');
  assert.deepEqual([g.name, g.playing, g.visits, g.favorites, g.likes, g.creator], ['A B <b>', null, null, null, null, '']);
  const d = await G('stats/game', { id: 1, days: 7 });
  assert.deepEqual([d.change.playing, d.change.visits, d.change.likes], [null, null, null]);
});

test('without an answer the last numbers stay, and Roblox gets the pause it asks for', async () => {
  await P('stats/add', { link: '10' });
  say.games = () => ({ status: 429, headers: { 'retry-after': '300' }, json: {} });
  asked = []; now += MIN;
  let b = await G('stats', { fresh: 1 });
  assert.deepEqual([b.games[0].playing, b.games[0].at, b.trouble.next], [100, NOON, now + 300e3]);
  for (let i = 0; i < 4; i++) { now += MIN; await G('stats', { fresh: 1 }); }
  assert.equal(count('games'), 1);
  say.games = () => ({ status: 503, text: '<html>' }); now += 2 * MIN;
  const waits = [];
  for (let i = 0; i < 4; i++) { b = await G('stats', { fresh: 1 }); waits.push(Math.round((b.trouble.next - now) / MIN)); now = b.trouble.next + 1000; }
  assert.deepEqual(waits, [2, 4, 8, 16], 'twice as long each time');
  for (const bad of [{ drop: true }, { text: 'hello' }, { json: { data: 'x' } }]) { say.games = () => bad; now += HOUR; b = await G('stats', { fresh: 1 }); assert.ok(b.trouble.text && b.games[0].at === NOON); }
  say.games = null; now += HOUR; b = await G('stats', { fresh: 1 });
  assert.deepEqual([b.trouble, b.games[0].at], [null, now]);
  say.votes = () => ({ status: 500 }); now += HOUR; b = await G('stats', { fresh: 1 });
  assert.deepEqual([b.trouble, b.games[0].likes, b.games[0].voted, b.games[0].at], [null, 0.9, now - HOUR, now]);
});

test('a game that is gone keeps its numbers, and comes back', async () => {
  await P('stats/add', { link: '10' });
  say.games = () => ({ json: { data: [] } }); now += MIN;
  let { games: [g] } = await G('stats', { fresh: 1 });
  assert.deepEqual([g.gone, g.playing], [true, 100]);
  say.games = null; now += MIN; ({ games: [g] } = await G('stats', { fresh: 1 }));
  assert.equal(g.gone, false);
  P('stats/remove', { id: 1 });
  assert.ok(!fs.existsSync(path.join(st._.DIR, '1.json')));
  await assert.rejects(async () => G('stats/game', { id: 1 }), (e) => e.status === 404);
});

test('changes are only told when both periods were measured', () => {
  const every = (from, to, f) => { const out = []; for (let t = from; t <= to; t += 15 * MIN) out.push([t, ...f(t), 0]); return out; };
  const f = (t) => [t < NOON - 7 * DAY ? 100 : 150, 1000 + (t - (NOON - 14 * DAY)) / DAY * 10, 5, 90, 10], last = { visits: 1140, favorites: 5, up: 95, down: 5 };
  const all = st._.against(every(NOON - 14 * DAY, NOON, f), last, 7, NOON);
  assert.deepEqual([Math.round(all.playing.avg), Math.round(all.playing.before), Math.round(all.visits.gain), Math.round(all.visits.before), all.likes.gain.toFixed(2)], [150, 100, 70, 70, '0.05']);
  const short = st._.against(every(NOON - 2 * DAY, NOON, f), last, 7, NOON);
  assert.deepEqual([short.playing.before, short.visits.before, short.visits.since, short.likes], [null, undefined, NOON - 2 * DAY, null]);
  const evenings = every(NOON - 14 * DAY, NOON, f).filter((p) => new Date(p[0]).getUTCHours() > 19);
  assert.equal(st._.against(evenings, last, 7, NOON).playing.before, null, 'a few evenings are not a week');
  assert.deepEqual(st._.against([], null, 7, NOON), { playing: null, visits: null, favorites: null, likes: null });
});

test('places Hive knows are offered without asking about them', async () => {
  const settings = require('../lib/settings');
  settings.get().projects = [{ path: 'C:\\x', name: 'Mine', place: { name: 'P', placeId: 10 } }, { path: 'C:\\y', name: 'New', place: { name: 'Q', placeId: 0 } }, { path: 'C:\\z', name: 'None' }];
  assert.deepEqual((await G('stats')).known, [{ place: 10, name: 'Mine' }]);
  assert.equal(asked.length, 0);
  await P('stats/add', { link: '10' }); assert.deepEqual((await G('stats')).known, []);
});

/* ---------- found by the review ---------- */
const onDisk = () => JSON.parse(fs.readFileSync(path.join(st._.DIR, '1.json')));
test('a wrong clock never costs any history, and measuring goes on once it is right', async () => {
  await P('stats/add', { link: '10' });
  for (let i = 0; i < 5; i++) { now += 15 * MIN; await G('stats', { fresh: 1 }); }
  const good = onDisk(); real = now;
  for (const wrong of [-30 * DAY, -2 * DAY, 3 * DAY, 500 * DAY]) {
    now = real + wrong; const b = await G('stats', { fresh: 1 });
    assert.deepEqual(onDisk(), good, wrong / DAY + ' days');
    assert.match(b.trouble.text, /clock/);
  }
  now = real += 15 * MIN; const b = await G('stats', { fresh: 1 });
  assert.equal(b.trouble, null);
  assert.deepEqual([onDisk().length, onDisk().at(-1)[0], onDisk().at(-1)[6]], [7, now, 0]);
});

test('points written with a clock ahead stay, are not shown, and do not stop the history', async () => {
  await P('stats/add', { link: '10' });
  st._.history(1).push([NOON + 90 * DAY, 5, 5, 5, 5, 5, 1]);
  for (let i = 0; i < 3; i++) { now += 15 * MIN; await G('stats', { fresh: 1 }); }
  assert.deepEqual(onDisk().map((p) => (p[0] - NOON) / MIN), [0, 15, 30, 45, 90 * 24 * 60]);
  const d = await G('stats/game', { id: 1, days: 7 });
  assert.equal(d.points.length, 4); assert.equal((await G('stats')).games[0].trend.length, 4);
});

test('the timer asks for a game that is gone once an hour', async () => {
  await P('stats/add', { link: '10' });
  say.games = () => ({ json: { data: [] } }); now += 15 * MIN; await G('stats', { fresh: 1 });
  say = {}; asked = [];
  for (let i = 0; i < 59; i++) { now += MIN; st._.tick(); await idle(); }
  assert.equal(count('games'), 0);
  now += MIN; st._.tick(); await idle();
  assert.deepEqual([count('games'), (await G('stats')).games[0].gone], [1, false]);
});

test('28 days are compared too, although older points are fewer', () => {
  let points = []; for (let t = NOON - 100 * DAY; t <= NOON; t += 15 * MIN) points.push([t, t < NOON - 28 * DAY ? 100 : 150, 1, 1, 1, 1, 0]);
  const { playing: p } = st._.against(st._.thin(points, NOON), { visits: 1, favorites: 1, up: 1, down: 1 }, 28, NOON);
  assert.deepEqual([Math.round(p.avg), Math.round(p.before)], [150, 100]);
  points = points.filter((x) => x[0] > NOON - 38 * DAY);
  assert.equal(st._.against(st._.thin(points, NOON), null, 28, NOON).playing.before, null, '10 of 28 days are not enough');
});

test('a game removed while its key is being locked leaves no key behind', async () => {
  await P('stats/add', { link: '10' });
  const lock = keys.lock; keys.lock = async (k) => { const s = await lock(k); P('stats/remove', { id: 1 }); return s; };
  try { await assert.rejects(P('stats/key', { id: 1, key: KEY }), (e) => e.status === 404); } finally { keys.lock = lock; }
  assert.ok(!conns.roblox.of(1) && !fs.readFileSync(file(), 'utf8').includes('roblox'));
});

test('a change is only a percentage when that makes sense', async () => {
  const none = () => {}, el = { addEventListener: none, classList: { toggle: none }, style: {}, dataset: {} };
  Object.assign(globalThis, { window: { addEventListener: none }, addEventListener: none, MutationObserver: class { observe() {} }, matchMedia: () => ({ matches: false }), document: { ...el, documentElement: el } });
  const { compare } = await import('../public/js/stats.js');
  const say = (a, b, o) => compare(a, b, { n: 7, ...o })?.[1];
  assert.equal(say(50, 0), '0 in the 7 days before'); assert.equal(say(-5, 0), '0 in the 7 days before');
  assert.equal(say(20, -40), '-40 in the 7 days before'); assert.equal(say(-20, -40), '-40 in the 7 days before');
  assert.equal(say(-20, 40), '40 in the 7 days before');
  assert.equal(say(108, 100), '8% more than the 7 days before'); assert.equal(say(0, 100), '100% less than the 7 days before');
  assert.equal(say(0.12, 0.1, { points: true }), '2 points higher than the 7 days before'); assert.equal(say(1, null), undefined);
});

test('a long name gives way to the numbers beside it', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/css/stats.css'), 'utf8');
  assert.match(css, /\.stat-list :is\(th, td\):first-child \{[^}]*width: 100%; max-width: 0;/);
});

/* ---------- the key ---------- */
const file = () => path.join(S.DATA, 'connections.json');
test('a key is checked first: unknown, ended, off, without analytics, another game', async () => {
  await P('stats/add', { link: '10' });
  const no = async (r, re) => { say.introspect = () => r; await assert.rejects(P('stats/key', { id: 1, key: KEY }), (e) => { assert.match(e.message, re); assert.equal(e.extra.field, 'key'); assert.ok(!e.message.includes(KEY.slice(0, 12))); return true; }); };
  await no({ status: 400, json: { message: 'bad ' + KEY } }, /does not know this key/);
  await no({ status: 401, json: {} }, /does not know this key/);
  await no({ json: { ...right, enabled: false } }, /turned off/);
  await no({ json: { ...right, expirationTimeUtc: '2020-01-01T00:00:00Z' } }, /has ended/);
  await no({ json: { ...right, scopes: [{ name: 'asset', operations: ['read'] }] } }, /cannot read analytics/);
  await no({ json: { ...right, scopes: [{ name: 'universe.analytics', operations: ['read'], universeIds: ['2'] }] } }, /another game/);
  await no({ json: { hello: 1 } }, /not saved/);
  await no({ status: 429, json: {} }, /not saved/);
  await no({ drop: true }, /internet/);
  for (const key of ['', 'short', 'with space ' + KEY, 'x'.repeat(5000)]) await assert.rejects(P('stats/key', { id: 1, key }), (e) => e.extra.field === 'key');
  say = { metrics: () => ({ status: 401 }) };
  await assert.rejects(P('stats/key', { id: 1, key: KEY }), /does not let this key read this game/);
  assert.equal((await G('stats/game', { id: 1 })).more, null);
  assert.ok(!conns.roblox.of(1));
});

test('a key that can do more is only kept after a second yes', async () => {
  await P('stats/add', { link: '10' });
  say.introspect = () => ({ json: { ...right, expirationTimeUtc: null, scopes: [{ name: 'universe.analytics', operations: ['read'], universeIds: ['*'] }, { name: 'universe-datastores.objects', operations: ['create', 'delete'] }] } });
  assert.deepEqual((await P('stats/key', { id: 1, key: KEY })).warn, { other: ['universe-datastores.objects (create, delete)'], others: 1, all: true, forever: true });
  assert.ok(!conns.roblox.of(1)); assert.equal(count('metrics'), 0);
  assert.ok((await P('stats/key', { id: 1, key: KEY, anyway: true })).ok);
  await idle();
  const { more } = await G('stats/game', { id: 1 });
  assert.deepEqual([more.wide.others, more.wide.all, more.ends, more.tail], [1, true, 0, KEY.slice(-4)]);
});

test('the key never leaves: not in files, answers, state, errors or logs, and only with requests for this game', async () => {
  const said = [], old = console.error; console.error = (...a) => said.push(a.join(' '));
  try {
    await P('stats/add', { link: '10' }); await P('stats/add', { link: '20' });
    const out = [JSON.stringify(await P('stats/key', { id: 1, key: KEY }))];
    await idle();
    await G('stats', { fresh: 1 }); now += MIN; await G('stats', { fresh: 1 });
    out.push(JSON.stringify([await G('stats'), await G('stats/game', { id: 1, days: 28, fresh: 1 }), st.state(), conns.state()]), said.join());
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]));
    for (const f of walk(ROOT)) out.push(fs.readFileSync(f, 'latin1'));
    for (const t of out) for (let i = 0; i + 8 <= KEY.length; i += 4) assert.ok(!t.includes(KEY.slice(i, i + 8)));
    assert.ok(!walk(ROOT).some((f) => f !== file() && fs.readFileSync(f, 'latin1').includes(conns.roblox.of(1).secret.slice(0, 40))));
    for (const x of asked) { const w = JSON.stringify([x.url, x.headers, x.body]).includes(KEY); assert.equal(w, ['introspect', 'metrics', 'poll'].includes(x.what), x.url); if (w) assert.match(x.url, /^\/apis\/(api-keys\/v1\/introspect$|analytics-query-api\/v1\/universes\/1\/)/); }
    assert.match(keys.scrub('x ' + KEY), /hidden/);
  } finally { console.error = old; }
});

test('the key lives with the AI keys, so it stays out of backups and goes with Hive', async () => {
  S.writeJson(file(), [{ id: 'abc', kind: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:1', models: [] }]);
  const run = (code) => { const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: process.env, cwd: path.join(__dirname, '..') }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const both = run(`const c = require('./lib/connections'); c.roblox.keep({ game: 7 }, '${OTHER}').then(() => { c.remove({ id: 'none' }); }).catch(() => {}).then(() => c.roblox.keep({ game: 8 }, '${OTHER}')).then(() => console.log(require('fs').readFileSync(${JSON.stringify(file())}, 'utf8')))`);
  assert.deepEqual(JSON.parse(both).map((c) => c.kind + (c.game || '')), ['ollama', 'roblox7', 'roblox8']);
  assert.deepEqual(JSON.parse(run('const c = require("./lib/connections"); console.log(JSON.stringify([c.state().list.map((x) => x.kind), c.roblox.of(7).tail, c.roblox.of(9)]))')), [['ollama'], OTHER.slice(-4), null]);
  const backup = run('const b = require("./lib/backup"); b.routes.POST["/api/backup/make"]({}).then((r) => { const z = require("./lib/zip").open(require("path").join(b._.DIR, r.name)); console.log(z.names.join() + z.names.map((n) => z.read(n).toString("latin1")).join()); z.close(); })');
  assert.ok(!backup.includes('connections') && !backup.includes('stats/') && !backup.includes(JSON.parse(both)[1].secret.slice(0, 40)));
  fs.rmSync(file()); // written by other engines, not by this one
});

test('a redirect is never followed, and an answer cannot send the key somewhere else', async () => {
  await P('stats/add', { link: '10' });
  let hit = 0;
  const evil = http.createServer((_q, r) => { hit++; r.end('{}'); }); await new Promise((r) => evil.listen(0, '127.0.0.1', r));
  const to = `http://127.0.0.1:${evil.address().port}/x`;
  say.introspect = () => ({ status: 307, headers: { location: to } });
  await assert.rejects(P('stats/key', { id: 1, key: KEY }), /not saved/);
  say = { metrics: (b, n) => (n === 1 ? { json: { done: false } } : { status: 202, json: { done: false, path: [to, '//evil.example/x', 'v1/universes/2/operations/metrics/a', 'v1/universes/1/operations/metrics/../../../../x', 'v1/universes/1/operations/metrics/a?b=c'][n % 5] } }) };
  await P('stats/key', { id: 1, key: KEY }); await idle();
  assert.equal(hit, 0); assert.equal(count('poll'), 0);
  assert.ok(Object.values((await G('stats/game', { id: 1 })).more.parts).every((p) => p.error));
  evil.close();
});

test('numbers arrive part by part, are kept for the day, and the newest days are left out', async () => {
  await P('stats/add', { link: '10' });
  say.metrics = (b, n) => {
    if (b.breakdown) return { json: { done: true, response: { values: Array.from({ length: 9 }, (_x, i) => values(28, () => 90 - i * 10, { breakdowns: [{ dimension: b.breakdown[0], value: 'P' + i, ...(i ? {} : { displayValue: 'Phone' }) }] })) } } };
    if (b.metric === 'ForwardD7Retention' && n < 40) return { status: 202, json: { done: false, path: 'v1/universes/1/operations/metrics/op-1_a' } };
    return { json: { done: true, response: { values: [values(65, (i) => ({ DailyActiveUsers: i, DailyRevenue: 1000, AverageRevenuePerPayingUser: 100, PayingUsersCVR: 0.1, ForwardD1Retention: 0.004, ClickCVR: 0.5 }[b.metric] ?? 7))] } } };
  };
  let polls = 0; say.poll = () => (++polls < 3 ? { json: { done: false, path: 'v1/universes/1/operations/metrics/op-1_a' } } : { json: { done: true, response: { values: [values(65, () => 0.02)] } } });
  await P('stats/key', { id: 1, key: KEY });
  assert.ok((await G('stats/game', { id: 1 })).more.loading > 0);
  await idle();
  const sent = asked.filter((x) => x.what === 'metrics').map((x) => x.body);
  assert.equal(sent.length, 12); // one to check the key
  assert.deepEqual([sent[1].granularity, sent[1].startTime, sent[1].endTime], ['OneDay', '2026-10-16T00:00:00Z', '2026-12-20T00:00:00Z']);
  const { more: m } = await G('stats/game', { id: 1, days: 7 });
  const at = (d) => Date.UTC(2026, 11, d);
  assert.deepEqual([m.loading, m.parts.DailyActiveUsers.from, m.parts.DailyActiveUsers.to, m.parts.DailyActiveUsers.n], [0, at(11), at(17), 7]);
  assert.deepEqual([m.parts.DailyActiveUsers.value, m.parts.DailyActiveUsers.before], [59, 52]);
  assert.equal(m.parts.ForwardD7Retention.to, at(10));
  assert.equal(m.parts.DailyRevenue.value, 7000);
  assert.deepEqual([m.parts.ForwardD1Retention.value.toFixed(3), m.parts.ClickCVR.value], ['0.004', 0.5], 'shares are fractions');
  assert.deepEqual(m.splits.Platform.groups.map((g) => g.name), ['Phone', 'P1', 'P2', 'P3', 'P4', 'P5', '3 others']);
  asked = []; st._.fresh(); now += HOUR; await G('stats/game', { id: 1 }); await idle();
  assert.equal(count('metrics'), 0, 'kept, also after a restart');
  now += DAY; await G('stats/game', { id: 1 }); await idle();
  assert.equal(count('metrics'), 11, 'and asked again the next day');
});

test('a share is read right, as 0.12 and as 12', () => {
  const p = (v) => ({ points: Array.from({ length: 20 }, (_x, i) => [i * DAY, v, 0]) });
  const m = (cvr, d1) => ({ DailyActiveUsers: p(1000), DailyRevenue: p(500), AverageRevenuePerPayingUser: p(100), PayingUsersCVR: p(cvr), ForwardD1Retention: p(d1) });
  assert.equal(st._.hundred(m(0.005, 0.2)), false);
  assert.equal(st._.hundred(m(0.0043, 0.0297)), false, 'as in real answers of Roblox: 0.4% and 3%');
  assert.equal(st._.hundred({ ForwardD1Retention: p(20) }), true);
  assert.equal(st._.hundred({ ForwardD1Retention: p(0.2), DailyRevenue: { error: 'x' } }), false);
  assert.deepEqual(st._.pointsOf({ dataPoints: [{ time: 'x', value: 1 }, { time: '2026-01-02T00:00:00Z', value: 2, status: 'NotStatisticallySignificant' }, { time: '2026-01-01T00:00:00Z', value: 1 }, { time: '2026-01-03T00:00:00Z', value: 9, status: 'Projected' }, { time: '2026-01-04T00:00:00Z' }] }), [[Date.UTC(2026, 0, 1), 1, 0], [Date.UTC(2026, 0, 2), 2, 1]]);
});

test('too many questions, unknown numbers and a key that stops working', async () => {
  await P('stats/add', { link: '10' });
  let busy = 0;
  say.metrics = (b, n) => (n > 1 && busy++ < 1 ? { status: 429, headers: { 'retry-after': '1' } } : b.metric === 'ClickCVR' ? { status: 400, json: { done: true, error: { code: 2001 } } } : b.metric === 'DailyRevenue' ? { status: 429, json: { error: { code: 3000 } } } : usual.metrics());
  await P('stats/key', { id: 1, key: KEY }); await idle();
  let { more: m } = await G('stats/game', { id: 1 });
  assert.match(m.parts.ClickCVR.error, /does not give this number/); assert.match(m.parts.DailyRevenue.error, /does not give/);
  assert.equal(Object.values(m.parts).filter((p) => !p.error).length, 7);
  say.metrics = () => ({ status: 401 }); now += DAY; asked = [];
  await G('stats/game', { id: 1 }); await idle();
  ({ more: m } = await G('stats/game', { id: 1 }));
  assert.match(m.problem, /does not accept this key/);
  assert.ok(count('metrics') <= 3, 'and it stops asking'); assert.equal(m.parts.DailyActiveUsers.value, 10, 'the old numbers stay');
  say.metrics = null; P('stats/again', { id: 1 }); await idle();
  assert.equal((await G('stats/game', { id: 1 })).more.problem, '');
  say.metrics = () => ({ drop: true }); now += DAY; await G('stats/game', { id: 1 }); await idle();
  ({ more: m } = await G('stats/game', { id: 1 })); assert.ok(m.parts.DailyActiveUsers.late && m.parts.DailyActiveUsers.value === 10);
  P('stats/key/remove', { id: 1 });
  assert.equal((await G('stats/game', { id: 1 })).more, null);
  assert.ok(!fs.existsSync(path.join(st._.DIR, '1-roblox.json')) && !fs.readFileSync(file(), 'utf8').includes('roblox'));
});

test('no more than 25 questions a minute go out', async () => {
  await P('stats/add', { link: '10' }); await P('stats/key', { id: 1, key: KEY }); await idle();
  st._.use.perMinute = 5; asked = []; now += DAY;
  await G('stats/game', { id: 1 }); await new Promise((r) => setTimeout(r, 150));
  assert.equal(count('metrics'), 0, 'the ones before count too');
  assert.ok((await G('stats/game', { id: 1 })).more.loading === 11);
  P('stats/remove', { id: 1 }); st._.use.perMinute = 1e6; assert.ok(st._.idle());
});

test('only tests can send Hive to another address', () => {
  const at = (env) => spawnSync(process.execPath, ['-e', 'console.log(require("./lib/stats")._.url("games", "/x"))'], { encoding: 'utf8', cwd: path.join(__dirname, '..'), env: { ...process.env, ...env } }).stdout.trim();
  assert.equal(at({}), base + '/games/x');
  assert.equal(at({ HIVE_DRY: '' }), 'https://games.roblox.com/x');
  assert.equal(at({ HIVE_STATS_FROM: 'http://evil.example' }), 'https://games.roblox.com/x');
});
