'use strict';
// What the AIs use and what it costs, the monthly limit and the saving modes. Against pretend AIs (fake-ai.js), in a temp folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-usage-'));
Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hive'), HIVE_DRY: '1' });
const test = require('node:test');
const assert = require('node:assert/strict');
const fake = require('./fake-ai');
const S = require('../lib/store');
const prices = require('../lib/prices');
const usage = require('../lib/usage');
const connections = require('../lib/connections');
const P = require('../lib/providers');
const chat = require('../lib/chat');
const { GET, POST } = chat.routes;
P.tune.wait = 5;

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { for (const end = performance.now() + ms; ;) { const v = fn(); if (v) return v; if (performance.now() > end) throw new Error('waited too long for ' + fn); await nap(5); } };
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why || ''} ${a} is not ${b}`);
const crew = {};
const id = (n) => 'global:a:' + n;
const agent = (name, more = {}) => { crew[name] = { id: id(name), name, scope: 'global', scopeName: 'All projects', project: null, color: 'yellow', icon: 'code', description: `Does ${name}`, instructions: `You are the ${name}.`, team: [], ai: '', aiModel: '', studio: 'off', topics: [], libraries: [], maxTurns: 0, effort: '', ...more }; };
chat.use({ studio: null, thumbs: null, brief: (x) => crew[x.split(':')[2]] });
const fresh = (name) => POST['/api/chat/new']({ agent: id(name) }).id;
const look = (c) => GET['/api/chat']({ id: c });
const done = (c, ms) => until(() => !look(c).running && look(c), ms);
const say = async (c, text) => { await POST['/api/chat/send']({ id: c, text }); return done(c); };
// Teammates on a key ask first, once in each chat. groups.test.js is about that; here the yes comes by itself.
const paid = (i) => i.tool === 'paid_ai';
setInterval(() => { for (const id of chat.state().waiting) for (const i of look(id).items) if (paid(i) && i.state === 'waiting') POST['/api/chat/answer']({ id, item: i.id, allow: 'once' }); }, 5).unref();
const waits = (c) => look(c).items.filter((i) => i.state === 'waiting' && !paid(i));
const press = (c, i, allow) => POST['/api/chat/answer']({ id: c, item: i.id, allow });
const errorOf = (c) => c.items.filter((i) => i.kind === 'error').at(-1);
const to = (name, task = 'x') => ({ name: 'ask_teammate', input: { name, task } });
const me = (q) => /^You are (\w+)/.exec(q.system)[1];
const clean = () => { usage._.forget(); fs.rmSync(usage._.FILE, { force: true }); usage.set({ limit: 0, mode: 'balanced' }); };
const fileOf = (c) => path.join(S.DATA, 'chats', `${c}.json`);
let ai;
const conn = {};

test.before(async () => {
  ai = await fake.start();
  for (const kind of ['claude', 'openai', 'grok', 'openrouter', 'gemini']) conn[kind] = await connections.save({ kind, baseUrl: { claude: ai.claude, openai: ai.responses, grok: ai.responses }[kind]?.url || ai.chat.url, key: 'fake-key-1234567' });
  conn.custom = await connections.save({ kind: 'custom', name: 'Mine', baseUrl: ai.chat.url, model: 'qwen4:14b' });
  conn.ollama = await connections.save({ kind: 'ollama', baseUrl: ai.chat.url, model: 'qwen4:14b' });
});
test.after(async () => { await ai.close(); usage._.forget(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
test.beforeEach(() => { clean(); ai.wrong = ''; ai.asked.length = 0; chat.use({ studio: null, thumbs: null }); });

test('prices: every kind of token at its own price, and no guesses', () => {
  const cost = (kind, model, u, info) => prices.costOf({ kind, info }, model, { in: 0, out: 0, ...u });
  near(cost('claude', 'claude-opus-5-6', { in: 3e6, cached: 1e6, wrote: 2e6, hour: 1e6 }), 0.2 + 5 + 8);
  near(cost('claude', 'claude-haiku-4-5-20251001', { in: 1e6 }), 1); // the same model with its date
  assert.equal(cost('ollama', 'anything', { in: 1e9 }), 0); assert.equal(cost('openrouter', 'x/y', { in: 5, cost: 0.5 }), 0.5);
  near(cost('openrouter', 'a/b', { in: 1e6, out: 1e6 }, { 'a/b': { price: [1, 0.1, 1.25, 5] } }), 6);
  assert.equal(prices.find({ kind: 'gemini' }, 'gemini-3.8-flash', '2026-12-31').rates[0], 0.75); assert.equal(prices.find({ kind: 'gemini' }, 'gemini-3.8-flash', '2027-01-01').rates[0], 1.5);
  for (const [k, m] of [['claude', 'claude-opus-9'], ['openai', 'gpt-7'], ['custom', 'gpt-6.1-sol'], ['openrouter', 'x/y'], ['claude', 'constructor'], ['toString', 'x'], ['claude', undefined]]) assert.equal(cost(k, m, { in: 5 }), null, `${k} ${m}`);
});

test('the book: by day, agent and AI, kept on disk, with the choices in the settings', () => {
  assert.deepEqual(usage.state(), { month: { cost: 0, known: true, in: 0, cached: 0, wrote: 0, out: 0, pictures: 0, requests: 0 }, limit: 0, mode: 'balanced' });
  const c = { id: 'c1', kind: 'claude', name: 'Claude', secret: 'hush' };
  near(usage.add({ kind: 'text', conn: c, model: 'claude-opus-5-6', agent: 'a1', name: 'Ann', chat: 'x', in: 1000, out: 100 }), 0.006);
  usage.add({ conn: c, model: 'claude-opus-5-6', agent: 'a1', name: 'Ann', chat: 'x', in: 1000, out: 100 });
  assert.equal(usage.add({ kind: 'text', conn: { id: 'c2', kind: 'custom', name: 'Mine' }, model: 'm', agent: 'a2', name: 'Bob', chat: 'x', in: 7, out: 3 }), null);
  assert.equal(usage.add({ kind: 'picture', conn: 'c1', model: 'img', cost: 0.04, pictures: 2 }), 0.04); assert.equal(usage.add({ kind: 'picture', conn: 'c1', model: 'img' }), null); // left out: one
  usage.add({ kind: 'picture', conn: 'c1', model: 'img', cost: 0.01, pictures: 0 }); // failed, and perhaps on the bill
  const s = usage.state(); near(s.month.cost, 0.062); assert.deepEqual([s.month.known, s.month.in, s.month.out, s.month.pictures, s.month.requests], [false, 2007, 203, 3, 6]);
  usage._.store(); usage._.forget(); // as after a restart
  assert.ok(!S.read(usage._.FILE).includes('hush'));
  const r = usage.routes.GET['/api/usage']({ days: '30' });
  assert.equal(r.days.length, 1); near(r.days[0].cost, 0.062); assert.match(r.days[0].day, /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(r.agents.map((a) => [a.id, a.name, a.known, a.in]), [['', 'Thumbnails page', false, 0], ['a1', 'Ann', true, 2000], ['a2', 'Bob', false, 7]]);
  assert.deepEqual(r.ais.map((a) => [a.conn, a.name, a.model]), [['c1', '', 'img'], ['c1', 'Claude', 'claude-opus-5-6'], ['c2', 'Mine', 'm']]); assert.match(r.prices.read, /^20/);

  assert.deepEqual([usage.set({ limit: '20.004' }).limit, usage.set({ mode: 'saver' }).mode, usage.state().limit], [20, 'saver', 20]);
  assert.deepEqual(S.readJson(path.join(S.DATA, 'settings.json')).spending, { limit: 20, mode: 'saver' });
  for (const bad of [{ limit: -1 }, { limit: 'x' }, { limit: 1e9 }, { mode: 'cheap' }]) assert.throws(() => usage.set(bad), (e) => e.status === 400);
  assert.ok(usage.room(19) && !usage.room(19.96)); const free = usage.hold(10); assert.ok(!usage.room(10)); free(); free(); assert.ok(usage.room(10)); assert.ok(usage.set({ limit: null }).limit === 0 && usage.room(1e9));

  // Older days are kept without the chat they came from, very old ones go, and a broken file is set aside.
  const day = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const row = (from) => ({ kind: 'text', agent: 'a', conn: 'c', model: 'm', chat: from, in: 5, out: 1, cost: 1, times: 1 });
  S.writeJson(usage._.FILE, { days: { [day(500)]: [row('x')], [day(60)]: [row('x'), row('y')], [day(1)]: [row('x'), row('y'), null] } }); usage._.forget();
  near(usage.look({ days: 400 }).total.cost, 4); usage._.store();
  const kept = S.readJson(usage._.FILE).days; assert.deepEqual([kept[day(500)], kept[day(60)].length, kept[day(60)][0].in, kept[day(60)][0].chat, kept[day(1)].length], [undefined, 1, 10, undefined, 2]);
  S.write(usage._.FILE, '{"days": {'); usage._.forget(); assert.equal(usage.look({}).total.cost, 0); assert.ok(fs.readdirSync(S.DATA).some((f) => f.startsWith('usage-unreadable-')));
});

test('every service: what it really counted, in the chat, in the job and in the month', async () => {
  const u = { in: 10000, cached: 6000, wrote: 3000, hour: 1000, out: 500 };
  for (const kind of ['claude', 'openai', 'grok', 'openrouter', 'gemini', 'custom', 'ollama']) {
    clean(); ai.wrong = '';
    agent('lead', { ai: conn[kind].id, team: [id('b')] }); agent('b', { ai: conn[kind].id });
    ai.use((q) => ({ usage: { ...u, ...(kind === 'openrouter' ? { cost: 0.0123 } : {}) }, ...(me(q) === 'lead' && !q.steps ? { calls: [to('b')] } : { say: 'ok' }) }));
    const c = await say(fresh('lead'), 'go'), job = c.items.find((i) => i.kind === 'task');
    assert.equal(ai.wrong, '', kind); assert.equal(errorOf(c), undefined, kind);
    const known = kind === 'openrouter' || prices.costOf(connections.pick(conn[kind].id), conn[kind].model, { in: 1, out: 1 }) !== null;
    if (/claude|openai|grok|openrouter|ollama/.test(kind)) assert.ok(known, kind); if (kind === 'custom') assert.ok(!known);
    assert.deepEqual([c.usage.in, c.usage.cached, c.usage.out, c.usage.known], [30000, 18000, 1500, known], kind);
    assert.deepEqual([job.usage.in, job.usage.cached, job.usage.out, job.usage.known, job.model], [10000, 6000, 500, known, conn[kind].model], kind);
    near(c.usage.cost, job.usage.cost * 3, kind); near(usage.state().month.cost, c.usage.cost, kind);
    if (kind === 'claude') near(job.usage.cost, (1000 * 4 + 6000 * 0.2 + 2000 * 5 + 1000 * 8 + 500 * 20) / 1e6);
    if (kind === 'openrouter') near(job.usage.cost, 0.0123);
    if (kind === 'ollama') assert.equal(c.usage.cost, 0);
    const by = usage.look({}); assert.deepEqual(by.agents.map((a) => [a.name, a.in]).sort(), [['b', 10000], ['lead', 20000]]); assert.deepEqual([by.ais[0].conn, by.ais[0].name], [conn[kind].id, conn[kind].name]);
  }
  // An answer that broke off was paid for as well, as far as the service said so. A request it turned down was not.
  agent('solo', { ai: conn.claude.id }); let n = 0;
  ai.use(() => (++n === 1 ? { status: 529, error: { type: 'overloaded_error', message: 'x' } } : { say: 'A long answer that breaks off', cut: 5, usage: { in: 5000 } }));
  clean(); const cut = await say(fresh('solo'), 'go'); assert.match(errorOf(cut).text, /cut off/); assert.equal(cut.usage.in, 5000); assert.equal(usage.state().month.requests, 1);
});

test('summing up and another model that took over are counted too, each at its price', async () => {
  agent('solo', { ai: conn.claude.id });
  const it = (type, model, i, o) => ({ type, ...(model ? { model } : {}), input_tokens: i, output_tokens: o, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  ai.use(() => ({ say: 'ok', usage: { in: 23000, cached: 0 }, iterations: [it('compaction', '', 180000, 3500), it('message', 'claude-opus-5-6', 1000, 0), it('fallback_message', 'claude-sonnet-5-6', 23000, 1000)] }));
  const c = await say(fresh('solo'), 'go');
  assert.deepEqual([c.usage.in, c.usage.out], [203000, 4500]); near(c.usage.cost, (180000 * 4 + 3500 * 20 + 23000 * 2 + 1000 * 10) / 1e6); // declined before a word: not counted
  assert.deepEqual(usage.look({}).ais.map((a) => a.model).sort(), ['claude-opus-5-6', 'claude-sonnet-5-6']);
});

test('a summary by the service goes back unchanged, and nothing from before is lost here', async () => {
  let old = '';
  for (const kind of ['claude', 'openai']) {
    agent('solo', { ai: conn[kind].id, team: [id('b')] }); agent('b', { ai: conn[kind].id }); ai.asked.length = 0;
    ai.use((q) => (me(q) === 'b' ? { say: 'report' } : /third/.test(q.user) && q.results.length === 0 ? { compact: '<summary>We build a bay.</summary>', calls: [to('b')] } : { say: 'ok' }));
    const c = fresh('solo'); await say(c, 'first'); await say(c, 'second'); await say(c, 'third'); const r = await say(c, 'fourth');
    assert.equal(ai.wrong, '', kind); assert.equal(errorOf(r), undefined, kind); assert.ok(!JSON.stringify(r.items).includes('We build a bay'));
    const file = S.read(fileOf(c)); assert.ok(file.includes('first') && file.includes('second'));
    const b = ai.asked.at(-1).body;
    if (kind === 'claude') { old = c; assert.ok(b.messages.some((m) => Array.isArray(m.content) && m.content.some((x) => x.type === 'compaction' && /We build/.test(x.content)))); assert.ok(JSON.stringify(b.messages[0]).includes('first')); }
    else { assert.equal(b.input[0].type, 'compaction'); assert.ok(!JSON.stringify(b.input).includes('second')); }
  }
  // "best" asks for no summaries. A talk that has one keeps the setting, because Claude wants it with that.
  usage.set({ mode: 'best' }); ai.use(() => ({ say: 'ok' })); assert.equal(errorOf(await say(old, 'fifth')), undefined); assert.equal(ai.wrong, ''); assert.ok(ai.asked.at(-1).body.context_management);
});

test('a service that knows none of the saving settings gets the request without them', async () => {
  ai.simple = true;
  try {
    for (const kind of ['claude', 'openai', 'grok', 'openrouter']) {
      const other = await connections.save({ kind, name: `Old ${kind}`, baseUrl: conn[kind].baseUrl, key: 'fake-key-7654321' });
      agent('lead', { ai: other.id, team: [id('b')] }); agent('b', { ai: other.id });
      ai.use((q) => (me(q) === 'lead' && !q.steps ? { calls: [to('b')] } : { say: 'ok' }));
      const c = await say(fresh('lead'), 'go'); assert.equal(errorOf(c), undefined, `${kind} ${errorOf(c)?.text}`); assert.equal(c.items.at(-1).text, 'ok');
      ai.wrong = ''; await say(fresh('b'), 'go'); assert.equal(ai.wrong, '', kind); // remembered
    }
  } finally { ai.simple = false; }
});

test('the cache is kept for an hour where people or teams take long', async () => {
  agent('lead', { ai: conn.claude.id, team: [id('b')] }); agent('b', { ai: conn.claude.id });
  ai.use((q) => (me(q) === 'lead' && !q.steps ? { calls: [to('b'), to('b', 'y')] } : { say: 'ok' }));
  await say(fresh('lead'), 'go');
  const ttl = (n) => ai.asked.filter((q) => me(q) === n).map((q) => [q.body.cache_control.ttl, q.body.system[0].cache_control.ttl]);
  assert.deepEqual(ttl('lead'), [['1h', '1h'], ['1h', '1h']]); assert.deepEqual(ttl('b'), [[undefined, undefined], [undefined, undefined]]);
  // One agent keeps one name for its requests in one chat, and it says nothing.
  agent('lead', { ai: conn.openai.id, team: [id('b')] }); agent('b', { ai: conn.openai.id }); ai.asked.length = 0; const d = fresh('lead'); await say(d, 'go');
  const keys = (n) => [...new Set(ai.asked.filter((q) => me(q) === n).map((q) => q.body.prompt_cache_key))]; assert.equal(keys('b').length, 1); assert.notEqual(keys('b')[0], keys('lead')[0]); assert.ok(!keys('b')[0].includes(d));
  // A person who came back after a while.
  agent('solo', { ai: conn.claude.id }); ai.use(() => ({ say: 'ok' })); const e = fresh('solo'); ai.asked.length = 0; await say(e, 'one'); await say(e, 'two');
  const now = Date.now; Date.now = () => now() + 6 * 60000; try { await say(e, 'three'); } finally { Date.now = now; } await say(e, 'four');
  assert.deepEqual(ai.asked.map((q) => q.body.cache_control.ttl), [undefined, undefined, '1h', '1h']); assert.equal(ai.wrong, '');
});

test('a chat of 2.0.2 opens, keeps its tokens and goes on', async () => {
  for (const kind of ['claude', 'openai', 'gemini']) {
    agent('solo', { ai: conn[kind].id }); ai.use(() => ({ say: 'ok' })); ai.wrong = ''; const c = fresh('solo'); await say(c, 'zero');
    // What that version sent and kept: a plain prompt, one list of tools, two numbers.
    const system = 'You are solo, an old one.', tools = [{ name: 'list_roblox_studios', description: 'Lists.', input_schema: { type: 'object', properties: {} } }];
    const full = connections.pick(conn[kind].id), wire = P.wireOf(full), history = P.user(wire, 'first');
    const r = await P.turn({ conn: full, key: 'fake-key-1234567', model: full.model, effort: '', system, tools, history, signal: new AbortController().signal }); history.push(...r.add);
    const old = c.slice(0, -4) + 'aaaa';
    S.writeJson(fileOf(old), { ...S.readJson(fileOf(c)), id: old, usage: { in: 1000, out: 50 }, items: [{ id: 't', kind: 'task', by: 'solo', parent: null, to: 'b', text: 'x', result: 'y', state: 'done' }],
      lead: { place: '', id: id('solo'), name: 'solo', chain: [], team: [], topics: [], libraries: [], wire, conn: { id: full.id, kind, name: full.name }, model: full.model, effort: '', steps: 60, missing: false, studio: 'off', system, tools, safe: ['list_roblox_studios'], history } });
    assert.deepEqual(look(old).usage, { in: 1000, out: 50 });
    const next = await say(old, 'second'); assert.equal(ai.wrong, '', kind); assert.equal(errorOf(next), undefined, errorOf(next)?.text); assert.equal(next.items.at(-1).text, 'ok');
    assert.equal(next.usage.known, false); assert.equal(next.usage.in, 2200); assert.ok(next.usage.out > 50 && next.usage.cost >= 0); // the part from before has no price
  }
});

/* ---------- the monthly limit ---------- */
const big = { in: 100000, out: 1000 }; // about $0.84 with the first model of ChatGPT
// How the page tells the monthly limit from the other question (public/js/work.js).
const monthly = (i) => i.tool === 'go_on' && /limit/i.test(i.label);

test('the monthly limit: asked before it is passed, and a no sends nothing', async () => {
  agent('solo', { ai: conn.openai.id }); ai.use(() => ({ say: 'ok', usage: big }));
  const c = fresh('solo'); await say(c, 'one'); assert.equal(look(c).items.filter((i) => i.kind === 'ask').length, 0); // off at first
  usage.set({ limit: 0.9 }); ai.asked.length = 0; // most of the next one is read again for little, so it is about $0.08
  await POST['/api/chat/send']({ id: c, text: 'two' });
  const i = await until(() => waits(c)[0]);
  assert.ok(monthly(i)); assert.deepEqual([i.always, i.label], [true, 'Your AIs have used about $0.84 this month, and your limit is $0.90. Go on past it? Hive asks again after about $1 more.']); assert.equal(ai.asked.length, 0);
  press(c, i, 'no'); let r = await done(c);
  assert.equal(ai.asked.length, 0); assert.equal(errorOf(r).text, 'Nothing was sent, as you chose. Your limit is $0.90 a month. You can change it on the AIs page.');
  usage.set({ limit: 0 }); r = await say(c, 'four'); assert.equal(r.items.at(-1).text, 'ok'); assert.equal(ai.wrong, '');
  // One on this PC is free, so it is never held back.
  usage.set({ limit: 1 }); assert.ok(usage.spent() > 1); agent('solo', { ai: conn.ollama.id }); assert.equal((await say(fresh('solo'), 'go')).items.at(-1).text, 'ok');
});

test('the monthly limit with an AI whose price nobody knows: asked once the limit is reached', async () => {
  agent('solo', { ai: conn.custom.id }); ai.use(() => ({ say: 'ok' })); usage.set({ limit: 1 });
  const c = fresh('solo'); assert.equal((await say(c, 'below it')).items.filter((i) => i.kind === 'ask').length, 0);
  usage.add({ conn: 'z', model: 'm', in: 1, cost: 1 }); ai.asked.length = 0; // exactly at the limit
  await POST['/api/chat/send']({ id: c, text: 'at it' }); let i = await until(() => waits(c)[0]);
  assert.ok(monthly(i)); assert.match(i.label, /Hive does not know beforehand what this AI costs/); assert.equal(ai.asked.length, 0); press(c, i, 'no'); assert.match(errorOf(await done(c)).text, /Nothing was sent/); assert.equal(ai.asked.length, 0);
  await POST['/api/chat/send']({ id: c, text: 'again' }); i = await until(() => waits(c)[0]); press(c, i, 'once'); assert.equal((await done(c)).items.at(-1).text, 'ok'); assert.equal(ai.asked.length, 1);
});

test('OpenRouter as 2.0.2 saved it gets its prices once by itself', async () => {
  const lists = []; let broken = false;
  const router = http.createServer((q, r) => { lists.push(q.url); r.writeHead(broken ? 500 : 200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ data: [{ id: 'anthropic/claude-opus-5.6', supported_parameters: ['tools'], pricing: { prompt: '0.000004', completion: '0.00002' } }] })); });
  await new Promise((ok) => router.listen(0, '127.0.0.1', ok));
  const made = [];
  try {
    const old = async () => { const x = await connections.save({ kind: 'openrouter', name: 'Router', baseUrl: `http://127.0.0.1:${router.address().port}/v1`, key: 'fake-key-router99' }); made.push(x.id); const c = connections.pick(x.id); c.info = { [c.model]: { images: true } }; lists.length = 0; return c; };
    let c = await old(); agent('solo', { ai: c.id }); usage.set({ limit: 5 }); usage.add({ conn: 'z', model: 'm', in: 1, cost: 4.99 }); // a request of 2 cents would pass it
    const id1 = fresh('solo'), id2 = fresh('solo'); for (const x of [id1, id2]) await POST['/api/chat/send']({ id: x, text: 'go' });
    for (const x of [id1, id2]) { const i = await until(() => waits(x)[0]); assert.ok(monthly(i)); assert.doesNotMatch(i.label, /does not know/); press(x, i, 'no'); await done(x); }
    assert.deepEqual(lists, ['/v1/models']); assert.deepEqual(connections.pick(c.id).info[c.model].price, [4, 4, 4, 20]);
    assert.ok(S.readJson(path.join(S.DATA, 'connections.json')).find((x) => x.id === c.id).info[c.model].price); // also after a restart
    // Without an answer the message still goes on, and the limit still counts.
    c = await old(); broken = true; agent('solo', { ai: c.id }); usage.set({ limit: 4 }); const d = fresh('solo'); await POST['/api/chat/send']({ id: d, text: 'go' });
    const i = await until(() => waits(d)[0]); assert.match(i.label, /does not know beforehand/); press(d, i, 'no'); await done(d); assert.equal(lists.length, 1); assert.equal(connections.pick(c.id).problem, '');
  } finally { for (const x of made) connections.remove({ id: x }); router.closeAllConnections(); router.close(); }
});

test('an answer that was stopped or cut off is counted, and marked as not certain', async () => {
  for (const kind of ['claude', 'openai', 'grok', 'openrouter', 'gemini', 'custom', 'ollama']) for (const how of ['stop', 'cut']) {
    clean(); agent('solo', { ai: conn[kind].id, instructions: 'You are the solo. ' + 'Careful work. '.repeat(500) }); agent('lead', { ai: conn.ollama.id, team: [id('solo')] });
    ai.set({ slow: how === 'stop' ? 5 : 0 }); ai.use((q) => (me(q) === 'lead' ? (q.steps ? { say: 'end' } : { calls: [to('solo')] }) : { say: 'word '.repeat(1000), ...(how === 'cut' ? { cut: 400 } : {}) }));
    try {
      const c = fresh('lead'); await POST['/api/chat/send']({ id: c, text: 'go' });
      if (how === 'stop') { await until(() => look(c).items.some((i) => i.kind === 'text' && i.by === 'solo' && i.text.length > 60)); await POST['/api/chat/stop']({ id: c }); }
      const r = await done(c), job = r.items.find((i) => i.kind === 'task').usage, free = kind === 'ollama', why = `${kind} ${how} ${JSON.stringify(job)}`;
      assert.ok(job.in > (kind === 'claude' ? 1000 : 1900) && job.out > 10 && job.out < 600, why); assert.equal(job.known, free, why); assert.equal(r.usage.known, free, why);
      const row = usage.look({}).agents.find((a) => a.name === 'solo'); assert.deepEqual([row.in, row.out, row.known], [job.in, job.out, free], why);
      if (/claude|openai|grok|openrouter/.test(kind)) assert.ok(job.cost > 0, why);
    } finally { ai.set({ slow: 0 }); }
  }
  // One that the service called off before a word is not counted, and one that ended well is certain.
  for (const kind of ['claude', 'openai', 'grok', 'openrouter']) { clean(); agent('solo', { ai: conn[kind].id }); let n = 0; ai.use(() => (++n < 2 ? { status: 503 } : { say: 'ok' })); const r = await say(fresh('solo'), 'go'); assert.equal(usage.state().month.requests, 1); assert.equal(r.usage.known, true, kind); }
});

test('a chat with a summary goes on with a Claude that cannot sum up, and back', async () => {
  const has = (type) => ai.asked.at(-1).body.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === type)), next = async (c, model, text) => { crew.solo.aiModel = model; ai.wrong = ''; const r = await say(c, text); assert.equal(ai.wrong, '', model); assert.equal(errorOf(r), undefined, model); assert.equal(ai.asked.at(-1).model, model); return ai.asked.at(-1).body; };
  agent('solo', { ai: conn.claude.id }); let first = true;
  ai.use(() => (first ? (first = false, { compact: 'SUMMARY', say: 'One.' }) : { say: 'Two.' })); const c = fresh('solo');
  await next(c, 'claude-opus-5-6', 'start with this'); await next(c, 'claude-opus-5-6', 'more'); assert.ok(has('compaction') && has('thinking'));
  for (const model of ['claude-haiku-4-5', 'claude-opus-4-5', 'claude-sonnet-4-5']) { const b = await next(c, model, 'on'); assert.ok(!b.context_management && !has('compaction')); assert.match(JSON.stringify(b.messages[0]), /start with this/); }
  assert.ok((await next(c, 'claude-opus-5-6', 'back')).context_management); first = true; await next(c, 'claude-opus-5-6', 'sum up again'); await next(c, 'claude-sonnet-5-6', 'another that can'); assert.ok(has('compaction'));
  // The other way round from the start.
  first = false; const d = fresh('solo'); assert.ok(!(await next(d, 'claude-haiku-4-5', 'start')).context_management); first = true; assert.ok((await next(d, 'claude-opus-5-6', 'on')).context_management); await next(d, 'claude-opus-5-6', 'on'); assert.ok(has('compaction'));
});

test('a yes to one picture at the limit is not a yes to anything else', async () => {
  let fails = false;
  const tool = { description: 'x', input_schema: { type: 'object', properties: { scene: { type: 'string' } }, required: ['scene'] } };
  chat.use({ studio: fake.studio(), thumbs: { tool: () => tool, quote: () => ({ label: 'Makes 1 thumbnail', cost: 0.2, text: 'about $0.20. This passes the monthly limit you set.' }), run: async (_i, _s, who) => { if (fails) throw new S.Fail(502, 'It did not work.'); usage.add({ kind: 'picture', conn: 'p', model: 'm', agent: who.agent, chat: who.chat, cost: 0.2 }); return { text: 'made', images: [] }; } } });
  agent('art', { ai: conn.openai.id, pictures: true, studio: 'look' });
  for (fails of [false, true]) {
    clean(); usage.set({ limit: 100 }); usage.add({ conn: 'z', model: 'm', in: 1, cost: 99.9 }); ai.asked.length = 0;
    ai.use((q) => ({ usage: { in: 1000, out: 1 }, ...(q.mute ? { say: 'summed up' } : q.steps === 0 ? { calls: [{ name: 'make_thumbnail', input: { scene: 'x' } }] } : { usage: { in: 5000, out: 1000 }, calls: [{ name: 'list_roblox_studios' }] }) }));
    const c = fresh('art'); await POST['/api/chat/send']({ id: c, text: 'go' });
    press(c, await until(() => waits(c).find((i) => i.tool === 'make_thumbnail')), 'once'); const i = await until(() => waits(c).find((x) => x.tool === 'go_on')); assert.ok(monthly(i));
    const { cost } = usage.state().month; assert.ok(cost <= 100 + (fails ? 0 : 0.2), `${fails} ${cost}`); // what was left before the picture, and the picture
    press(c, i, 'no'); await done(c);
  }
});

test('"Go on" past the limit works on, and asks again after what it said', async () => {
  chat.use({ studio: fake.studio() }); agent('solo', { ai: conn.openai.id, studio: 'look' });
  ai.use((q) => ({ usage: big, ...(q.steps < 5 ? { calls: [{ name: 'list_roblox_studios' }] } : { say: 'all done' }) }));
  usage.set({ limit: 1 }); const c = fresh('solo'); await POST['/api/chat/send']({ id: c, text: 'go' });
  const at = [];
  for (;;) { const i = await until(() => waits(c)[0] || !look(c).running); if (!i.id) break; assert.ok(monthly(i)); assert.equal(waits(c).length, 1); at.push(usage.state().month.cost); press(c, i, 'once'); }
  const r = look(c); assert.equal(r.items.at(-1).text, 'all done'); assert.equal(ai.asked.length, 6); assert.equal(ai.wrong, ''); assert.equal(errorOf(r), undefined);
  assert.ok(at.length >= 2 && at.length < 6, String(at)); at.reduce((a, b) => (assert.ok(b > a && b - a <= 2, String(at)), b)); // not with every request
  near(usage.spent(), usage.state().month.cost); // nothing stays set aside
});

test('"Finish here" with a teammate still at work: nothing new starts, and the lead sums up', async () => {
  for (const kind of ['claude', 'openai', 'gemini']) {
    clean(); usage.set({ limit: 2 }); ai.wrong = ''; ai.asked.length = 0;
    const studio = fake.studio(); chat.use({ studio });
    agent('lead', { ai: conn[kind].id, team: ['b', 'slow'].map(id) }); for (const n of ['b', 'slow']) agent(n, { ai: conn.openai.id, studio: 'work' });
    let open; const gate = new Promise((ok) => { open = ok; });
    ai.use(async (q) => {
      if (q.mute) return { say: 'b looked around. The rest is not done.' };
      if (me(q) === 'lead') return { calls: [to('b'), to('slow')] };
      if (me(q) === 'slow') { await gate; return { say: 'I will change it now.', usage: big, calls: [{ name: 'execute_luau', input: { studio_id: 'demo', code: 'x' } }, { name: 'list_roblox_studios' }] }; }
      return { usage: big, calls: [{ name: 'list_roblox_studios' }] };
    });
    const c = fresh('lead'); await POST['/api/chat/send']({ id: c, text: 'go' });
    const i = await until(() => waits(c)[0]); assert.ok(monthly(i)); await until(() => ai.asked.some((q) => me(q) === 'slow'));
    const asked = ai.asked.length, calls = studio.calls.length;
    press(c, i, 'no'); await nap(60); assert.ok(look(c).running); // slow is still waiting for its answer
    open(); const r = await done(c);
    assert.equal(ai.asked.length, asked + 1, kind); assert.ok(ai.asked.at(-1).mute && me(ai.asked.at(-1)) === 'lead'); // only the last words of the lead
    assert.equal(studio.calls.length, calls); assert.deepEqual(r.items.filter((x) => x.kind === 'ask' && !paid(x)).map((x) => x.tool), ['go_on']); // its change was neither asked about nor made
    assert.deepEqual(r.items.slice(-2).map((x) => x.text), ['b looked around. The rest is not done.', 'Stopped here, as you chose. Send "go on" to continue.']);
    assert.equal(ai.wrong, '', kind); assert.ok(r.items.every((x) => !/^(live|waiting)$/.test(x.state || ''))); near(usage.spent(), usage.state().month.cost);
    // "go on" carries on in the same chat.
    ai.use(() => ({ say: 'carrying on', usage: big })); await POST['/api/chat/send']({ id: c, text: 'go on' });
    const again = await until(() => waits(c)[0] || !look(c).running); if (again.id) press(c, again, 'once'); assert.equal((await done(c)).items.at(-1).text, 'carrying on', kind); assert.equal(ai.wrong, '', kind);
  }
});

test('"Finish here" while Hive looks which place is open: no question comes after it', async () => {
  let open, looking = false; const gate = new Promise((ok) => { open = ok; });
  const studio = fake.studio(), { refresh } = studio; studio.refresh = async () => { looking = true; await gate; return refresh.call(studio); };
  chat.use({ studio }); usage.set({ limit: 2 });
  agent('lead', { ai: conn.openai.id, team: ['b', 'c'].map(id) }); for (const n of ['b', 'c']) agent(n, { ai: conn.openai.id, studio: 'work' });
  ai.use((q) => (q.mute ? { say: 'Summed up' } : me(q) === 'lead' ? { calls: [to('b'), to('c')] } : me(q) === 'c' ? { calls: [{ name: 'execute_luau', input: { studio_id: 'demo', code: 'x' } }] } : { usage: big, calls: [{ name: 'list_roblox_studios' }] }));
  const c = fresh('lead'); await POST['/api/chat/send']({ id: c, text: 'go' });
  const i = await until(() => looking && waits(c)[0]); press(c, i, 'no'); await nap(30); open();
  const r = await done(c); assert.deepEqual(r.items.filter((x) => x.kind === 'ask' && !paid(x)).map((x) => x.tool), ['go_on']); assert.ok(!studio.calls.some((x) => x.name === 'execute_luau')); assert.ok(r.items.some((x) => x.text === 'Summed up'));
});

test('several teammates at the limit: one question for all, and stopping while it is open', async () => {
  const team = ['b', 'c', 'd', 'e']; chat.use({ studio: fake.studio() });
  for (const n of team) agent(n, { ai: conn.openai.id, studio: 'look' }); agent('lead', { ai: conn.claude.id, team: team.map(id) });
  usage.set({ limit: 4 }); ai.use((q) => (q.mute ? { say: 'Half done' } : me(q) === 'lead' ? { calls: team.map((n) => to(n)) } : { usage: big, calls: [{ name: 'list_roblox_studios' }] }));
  const c = fresh('lead'); await POST['/api/chat/send']({ id: c, text: 'go' });
  await until(() => waits(c)[0]); await nap(150); assert.equal(waits(c).length, 1); const n = ai.asked.length; await nap(80); assert.equal(ai.asked.length, n);
  await POST['/api/chat/stop']({ id: c }); const r = await done(c); assert.equal(waits(c).length, 0); assert.equal(ai.asked.length, n); assert.ok(r.items.every((x) => x.state !== 'live')); near(usage.spent(), usage.state().month.cost);
});

/* ---------- a picture, through the real thumbs.js and a pretend picture service ---------- */
function png(w, h) {
  const crc = (b) => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
  const chunk = (type, data) => { const n = Buffer.alloc(4), e = Buffer.alloc(4), t = Buffer.concat([Buffer.from(type), data]); n.writeUInt32BE(data.length); e.writeUInt32BE(crc(t)); return Buffer.concat([n, t, e]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h))), chunk('IEND', Buffer.alloc(0))]);
}
const split = (label) => /^([^:]+): (.+)$/s.exec(label); // as the page does: what is made, then the price

test('a picture from question to bill: the real thumbnail maker, start to end', async () => {
  const orders = []; let drop = false;
  const service = http.createServer((req, res) => {
    const parts = []; req.on('data', (d) => parts.push(d)); req.on('end', () => {
      const json = (v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
      if (req.method === 'GET') return json({ data: [{ id: 'gpt-image-2' }] });
      const body = JSON.parse(Buffer.concat(parts)); orders.push({ url: req.url, key: req.headers.authorization, body });
      if (drop) return req.socket.destroy();
      return json({ data: Array.from({ length: body.n }, () => ({ b64_json: png(960, 544).toString('base64') })), usage: { input_tokens_details: { text_tokens: 200, image_tokens: 0 }, output_tokens: 1136 * body.n } });
    });
  });
  await new Promise((ok) => service.listen(0, '127.0.0.1', ok));
  const painter = await connections.save({ kind: 'openai', name: 'Painter', baseUrl: `http://127.0.0.1:${service.address().port}/v1`, key: 'fake-key-painter1', use: 'pictures' });
  const thumbs = require('../lib/thumbs'); thumbs.routes.POST['/api/thumbs/pick']({ way: 'key', conn: painter.id });
  try {
    chat.use({ thumbs: undefined }); // as in the app
    agent('solo', { ai: conn.claude.id, pictures: true });
    const draw = { name: 'make_thumbnail', input: { scene: 'A ship at sea: a storm', count: 2 } };
    ai.use((q) => (q.results.length ? { say: 'Here they are.' } : { calls: [draw] }));
    const c = fresh('solo'); await POST['/api/chat/send']({ id: c, text: 'go' });
    const i = await until(() => waits(c)[0]); assert.ok(ai.asked[0].tools.some((x) => x.name === 'make_thumbnail'));
    const [, what, price] = split(i.label); assert.equal(what, 'Makes 2 thumbnails'); assert.match(price, /Painter.*about \$0\.\d\d\./); assert.ok(i.always); assert.equal(orders.length, 0); // nothing before the yes
    const before = look(c).usage.cost, text = usage.state().month.cost;
    press(c, i, 'once'); const r = await done(c, 40000);
    assert.equal(errorOf(r), undefined, errorOf(r)?.text); assert.equal(r.items.at(-1).text, 'Here they are.');
    assert.deepEqual([orders.length, orders[0].url, orders[0].key, orders[0].body.n], [1, '/v1/images/generations', 'Bearer fake-key-painter1', 2]); assert.match(orders[0].body.prompt, /A ship at sea: a storm/);
    const item = r.items.find((x) => x.kind === 'tool' && x.tool === 'make_thumbnail'); assert.deepEqual([item.state, item.images.length, item.images[0].mime], ['done', 2, 'image/jpeg']);
    const told = ai.asked.at(-1).results[0]; assert.match(told.text, /Made 2 thumbnails, about \$/); assert.equal(told.images, 2);
    const cost = (200 * 5 + 2272 * 30) / 1e6, m = usage.state().month;
    const row = usage.look({}).ais.find((x) => x.conn === painter.id); near(row.cost, cost); assert.deepEqual([row.name, row.pictures, m.pictures], ['Painter', 2, 2]);
    assert.equal(usage.look({}).agents.length, 1); assert.ok(m.cost > text + cost - 1e-9); near(r.usage.cost, m.cost); assert.ok(r.usage.cost > before);
    assert.equal(thumbs.state().items.length, 2); assert.ok(!JSON.stringify([r, S.read(fileOf(c))]).includes('fake-key-painter1'));

    // It broke after it was sent: said so, counted as money and not as a picture, and not sent again.
    drop = true; orders.length = 0; const d = fresh('solo'); await POST['/api/chat/send']({ id: d, text: 'go' }); press(d, await until(() => waits(d)[0]), 'once'); const bad = await done(d, 20000);
    assert.equal(orders.length, 1); assert.match(ai.asked.at(-1).results.at(-1).text, /may charge for it anyway/); const after = usage.look({}).ais.find((x) => x.conn === painter.id); assert.equal(after.pictures, 2); assert.ok(after.cost > cost); assert.equal(bad.items.find((x) => x.kind === 'tool').state, 'failed');
    // No: nothing is ordered.
    drop = false; orders.length = 0; const e = fresh('solo'); await POST['/api/chat/send']({ id: e, text: 'go' }); press(e, await until(() => waits(e)[0]), 'no'); await done(e); assert.equal(orders.length, 0);
    // Past the monthly limit the same one question says so, and a yes to it is enough.
    usage.set({ limit: 0.15 }); const f = fresh('solo'); await POST['/api/chat/send']({ id: f, text: 'go' });
    let seen = 0; for (;;) { const w = await until(() => waits(f)[0] || !look(f).running, 40000); if (!w.id) break; if (w.tool === 'make_thumbnail') { seen++; assert.match(split(w.label)[2], /passes the monthly limit/); } press(f, w, 'once'); }
    assert.equal(seen, 1); assert.equal(orders.length, 1); assert.equal(look(f).items.at(-1).text, 'Here they are.');
  } finally { connections.remove({ id: painter.id }); service.closeAllConnections(); service.close(); }
});

test('a label with a colon of its own cannot move the price out of sight', async () => {
  const { tool } = require('../lib/thumbs'); chat.use({ thumbs: { tool, quote: () => ({ label: 'Makes 2: wide ones', cost: 0.07, text: 'ChatGPT, about $0.07.' }), run: () => { throw new Error('not here'); } } });
  agent('solo', { ai: conn.claude.id, pictures: true }); ai.use((q) => (q.steps ? { say: 'ok' } : { calls: [{ name: 'make_thumbnail', input: { scene: 'x' } }] }));
  const c = fresh('solo'); await POST['/api/chat/send']({ id: c, text: 'go' }); const i = await until(() => waits(c)[0]); assert.deepEqual([...split(i.label)].slice(1), ['Makes 2 wide ones', 'ChatGPT, about $0.07.']); press(c, i, 'no'); await done(c);
});

/* ---------- the saving modes ---------- */
test('the saving mode: only teammates without a model of their own, and it says so', async () => {
  usage.set({ mode: 'saver' });
  const effort = (q) => q.body.output_config?.effort || q.body.reasoning?.effort;
  const run = async (c1, more = {}) => { agent('lead', { ai: c1, team: [id('b')] }); agent('b', { ai: c1, ...more }); ai.asked.length = 0; ai.use((q) => (me(q) === 'lead' && !q.steps ? { calls: [to('b')] } : { say: 'ok' })); const c = await say(fresh('lead'), 'go'); assert.equal(ai.wrong, ''); const mate = ai.asked.find((q) => me(q) === 'b'); return [ai.asked[0].model, effort(ai.asked[0]), mate.model, effort(mate), c.items.find((i) => i.kind === 'task').saver]; };
  const claude = conn.claude.model, gpt = conn.openai.model, small = (k) => prices.smaller(connections.pick(conn[k].id), conn[k].model);
  assert.ok(small('claude') && small('claude') !== claude && small('openai') && small('openai') !== gpt);
  assert.deepEqual(await run(conn.claude.id), [claude, undefined, small('claude'), 'medium', true]);
  assert.deepEqual(await run(conn.openai.id), [gpt, undefined, small('openai'), 'low', true]);
  assert.deepEqual(await run(conn.claude.id, { aiModel: claude }), [claude, undefined, claude, undefined, undefined]); // the person picked it
  usage.set({ mode: 'balanced' }); assert.deepEqual(await run(conn.claude.id), [claude, undefined, claude, undefined, undefined]);
  assert.equal(prices.smaller({ kind: 'custom', models: ['a'] }, 'b'), '');
});

test('old results: sent shorter only where the service cannot do it itself, and only when it pays', async () => {
  const long = 'some code '.repeat(3000), studio = fake.studio({ answer: (n) => (n === 'script_read' ? { text: `START${long}`, images: [], error: false } : null) }); chat.use({ studio });
  const read = { name: 'script_read', input: { studio_id: 'demo', target_file: 'A' } };
  const run = async (kind, steps) => { agent('solo', { ai: conn[kind].id, studio: 'look', maxTurns: 100 }); ai.asked.length = 0; ai.wrong = ''; ai.use((q) => (q.steps < steps ? { calls: [read] } : { say: 'ok' })); const c = fresh('solo'); const r = await say(c, 'go'); assert.equal(ai.wrong, ''); assert.equal(errorOf(r), undefined); return c; };
  const short = (q) => q.results.filter((r) => r.text.length < 25000).length;
  for (const kind of ['gemini', 'claude', 'openai', 'openrouter']) {
    const c = await run(kind, 20), n = ai.asked.map(short);
    assert.ok(ai.asked.at(-1).results.slice(-8).every((r) => r.text.length > 25000), `${kind}: ${ai.asked.at(-1).results.at(-1).text.length}`); // the newest always whole
    if (kind !== 'gemini') { assert.deepEqual([...new Set(n)], [0], kind); continue; }
    assert.equal(S.readJson(fileOf(c)).lead.history.filter((m) => m.role === 'tool' && m.content.length > 25000).length, 20); // whole in the file
    assert.ok(n.at(-1) > 0, String(n)); assert.equal(new Set(n).size, 2, String(n)); // moved once, so the service can keep what it has
  }
  usage.set({ mode: 'best' }); const c = await run('gemini', 20); assert.equal(short(ai.asked.at(-1)), 0); assert.equal(S.readJson(fileOf(c)).lead.history.filter((m) => m.role === 'tool' && m.content.length > 25000).length, 20);
});

test('the measured job stays small', () => {
  const child = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'fake-ai.js'), '--measure', '--json'], { encoding: 'utf8', windowsHide: true });
  const r = JSON.parse(child.stdout); assert.equal(Object.keys(r).length, 4);
  for (const [kind, m] of Object.entries(r)) { assert.ok(m.tools < 25000 && m.perRequest < 45000 && m.bytes < 1.05e6, `${kind} ${JSON.stringify(m)}`); assert.ok(m.cached / m.in > 0.7, `${kind} reads ${m.cached} of ${m.in} again`); }
});
