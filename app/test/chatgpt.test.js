'use strict';
// "Use your ChatGPT plan" against a pretend OpenAI on this PC (fake-openai.js), in a temp folder. Nothing here reaches the internet.
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const ROOT = fs.mkdtempSync(path.join(process.env.HIVE_TEST_ROOT || os.tmpdir(), 'hive-chatgpt-'));
Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hive'), HIVE_DRY: '1' }, process.platform === 'win32' ? {} : require('./fake-system').env);
const { start, SCOPES } = require('./fake-openai');

// Everything Hive writes to its log, to look for tokens in.
const logged = [];
for (const k of ['log', 'error', 'warn', 'info']) { const was = console[k]; console[k] = (...a) => { logged.push(a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')); if (process.env.SHOW) was(...a); }; }

let ai, S, G, P, C, keys;
const FILE = () => path.join(S.DATA, 'connections.json'), saved = () => JSON.parse(fs.readFileSync(FILE(), 'utf8')).find((x) => x.kind === 'chatgpt-accounts');
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = ok(); if (v) return v; if (Date.now() > end) throw new Error('waited too long for ' + ok); await nap(10); } };
const conn = (more) => ({ id: 'plan1', kind: 'openai-plan', name: 'ChatGPT', baseUrl: ai.url + '/v1', info: {}, ...more });
// The whole sign-in as a person does it. each: may change an address on the way.
async function signIn(how = {}, account, each) {
  ai.set(how);
  const { waiting, start: at } = await G.signIn({ account });
  assert.equal(waiting, true); assert.equal(G.state().waiting, true);
  const end = G.finished(), page = await ai.browse(at, each);
  return { page, end };
}
const good = async (how, account) => { const { page, end } = await signIn(how, account); await end; ai.set({}); assert.equal(G.state().problem, ''); assert.notEqual(G.state().state, 'signedout'); return page; };
const TOOLS = [{ name: 'script_read', description: 'Reads a script.', input_schema: { type: 'object', properties: { file: { type: 'string' } }, required: ['file'] } }, { name: 'ask_teammate', description: 'Asks a teammate.', input_schema: { type: 'object', properties: {} } }];
const ask = async (history, more = {}) => { let text = ''; const uses = []; const r = await P.turn({ conn: conn(), key: await G.token(conn()), model: 'gpt-6.2-sol', effort: 'high', system: 'You build Roblox games.', tools: TOOLS, history, onText: (t) => { text += t; }, onUse: (u) => uses.push(u), tag: 'abc', compact: 150000, ...more }); return { ...r, shown: text, uses }; };
const user = (t) => P.user('responses', t);
const fails = async (p, re, why) => { const e = await p.then(() => { throw new Error('it worked'); }, (x) => x); assert.match(e.message, re); if (why) assert.equal(e.why, why); return e; };

test.before(async () => {
  ai = await start();
  process.env.HIVE_OPENAI_FAKE = ai.url;
  S = require('../lib/store'); keys = require('../lib/keys'); P = require('../lib/providers'); C = require('../lib/connections'); G = require('../lib/chatgpt');
  assert.equal(P.KINDS['openai-plan'].url, 'https://api.openai.com/v1'); P.KINDS['openai-plan'].url = ai.url + '/v1';
  P.tune.wait = 5; P.tune.tries = 2; G.tune.back = 5;
});
test.after(async () => { G.cancel(); await ai.close(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('before anything: signed out, and there is no token to get', async () => {
  assert.deepEqual([G.state().kind, G.state().state, G.state().limits, G.state().waiting], ['openai-plan', 'signedout', null, false]);
  await fails(G.token(conn()), /Sign in with ChatGPT/, 'key');
});

test('saying no, a wrong state and a missing registration link nothing', async () => {
  const no = await signIn({ decline: true }); await no.end;
  assert.match(no.page.text, /Nothing was linked/); assert.match(G.state().problem, /did not allow/); assert.equal(ai.tokens.length, 0);
  // A wrong state changes nothing at all, and the real answer still counts afterwards.
  let real; const odd = await signIn({}, undefined, (to) => { if (!to.includes('/auth/callback')) return ''; real = to; const u = new URL(to); u.searchParams.set('state', 'x'.repeat(43)); return u.href; });
  assert.equal(odd.page.status, 400); assert.match(odd.page.text, /not the sign-in/); assert.equal(ai.tokens.length, 0); assert.deepEqual([G.state().state, G.state().waiting], ['signedout', true]);
  assert.equal((await fetch(real.replace('/auth/callback', '/callback'))).status, 404);
  G.cancel(); await odd.end; assert.equal(G.state().waiting, false); assert.equal(G.state().problem, '');
  await assert.rejects(fetch(real)); // nobody listens any more
  for (const client of [undefined, 'dynamic_agent_client']) { const x = await signIn({ client }); await x.end; assert.match(G.state().problem, /did not finish registering/); }
  assert.equal(ai.tokens.length, 0); assert.equal(saved().accounts.length, 0);
});

test('an id token that is not right in every way is turned down', async () => {
  for (const [how, re] of [[{ nonce: 'other' }, /nonce/], [{ aud: 'oaiapp_other' }, /audience/], [{ aud: ['x', 'y'] }, /audience/], [{ azp: 'oaiapp_other' }, /audience/], [{ iss: 'https://evil.example' }, /issuer/], [{ alg: 'HS256' }, /algorithm/], [{ alg: 'none' }, /algorithm/], [{ forged: true }, /signature/], [{ kid: 'k9' }, /signature/], [{ exp: -600 }, /time/], [{ sub: ' ' }, /subject/]]) {
    logged.length = 0;
    const x = await signIn(how); await x.end;
    assert.equal(x.page.status, 400, JSON.stringify(how)); assert.equal(G.state().state, 'signedout'); assert.match(logged.join('\n'), re, JSON.stringify(how));
    assert.match(G.state().problem, how.exp ? /clock/ : /safety check/); assert.ok(!saved().accounts.some((a) => a.secret));
  }
  assert.ok(ai.signins.length > 5);
});

test('a sign-in that nobody finishes stops by itself, and a second press starts over', async () => {
  const was = G.tune.wait; G.tune.wait = 60;
  await G.signIn(); await G.finished(); G.tune.wait = was;
  assert.match(G.state().problem, /Nothing came back/); assert.equal(G.state().waiting, false);
  const first = await G.signIn(), second = await G.signIn();
  await assert.rejects(fetch(first.start)); assert.equal((await fetch(second.start, { redirect: 'manual' })).status, 302);
  assert.equal((await fetch(second.start, { redirect: 'manual' })).status, 404); // works once
  G.cancel();
  // Stopped while the tokens are on their way: nothing is kept.
  ai.set({ hang: 150 }); const slow = await G.signIn(), end = G.finished(), page = ai.browse(slow.start).catch(() => {});
  await nap(70); G.cancel(); await end; await page; await nap(250); ai.set({});
  assert.equal(G.state().state, 'signedout'); assert.ok(!saved().accounts.some((a) => a.secret));
});

test('a good sign-in: everything OpenAI asks for, and nothing readable on disk', async () => {
  const before = ai.signins.length, page = await good({}, 'new');
  assert.match(page.text, /You are signed in/); assert.equal(ai.wrong, undefined);
  const q = ai.signins.at(-1); assert.equal(ai.signins.length, before + 1);
  assert.equal(new Set(ai.signins.map((x) => x.ext_agent_host_id)).size, 1); assert.equal(q.ext_agent_host_id, saved().host);
  assert.equal(new Set(ai.signins.map((x) => x.state)).size, ai.signins.length); assert.equal(new Set(ai.signins.map((x) => x.nonce)).size, ai.signins.length);
  const st = G.state();
  assert.deepEqual([st.state, st.account, st.problem, st.waiting, st.limits], ['ready', 'ro…@example.com', '', false, null]);
  const file = fs.readFileSync(FILE(), 'utf8');
  assert.ok(!file.includes('robin.builder') && !JSON.stringify(st).includes('robin.builder')); for (const s of ai.secrets) assert.ok(!file.includes(s));
  assert.ok(!file.includes('dynamic_agent_client')); assert.match(await G.token(conn()), /^acc_/);
});

test('the models are the account\'s own, in OpenAI\'s order', async () => {
  const r = await G.models(conn());
  assert.deepEqual([r.models, r.pictures], [['gpt-6.2-sol', 'gpt-6.3-astra'], []]); assert.equal(r.info['gpt-6.2-sol'].name, 'GPT-6.2 Sol');
  await fails(P.models(conn({ baseUrl: 'https://example.com/v1' }), 'x'), /only goes to OpenAI/);
});

test('tools travel in a namespace, and their answers come back over several steps', async () => {
  ai.wrong = undefined;
  ai.use((q) => (q.steps < 2 ? { say: `Step ${q.steps + 1}.`, calls: [{ name: 'script_read', input: { file: 'Shop' + q.steps } }] } : { say: `Read ${q.results.length} scripts.` }));
  const history = user('Look at the shop');
  for (let i = 0; i < 2; i++) {
    const r = await ask(history);
    assert.equal(r.stop, 'tools'); assert.deepEqual(r.calls.map((c) => [c.name, c.input.file]), [['script_read', 'Shop' + i]]); assert.equal(r.shown, `Step ${i + 1}.`);
    history.push(...r.add, ...P.results(conn(), 'gpt-6.2-sol', [{ id: r.calls[0].id, name: 'script_read', text: 'print(1)', images: i ? [{ mime: 'image/png', data: 'AAAA' }] : [] }]));
  }
  assert.deepEqual(P.unanswered('responses', history), []);
  const last = await ask(history);
  assert.deepEqual([last.text, last.stop, last.uses[0].in, last.uses[0].cached], ['Read 2 scripts.', 'end', 1200, 200]); assert.equal(ai.wrong, undefined);
  const b = ai.asked.at(-1).body;
  assert.deepEqual([b.store, b.stream, b.tools.length, b.tools[0].type, b.instructions], [false, true, 1, 'namespace', 'You build Roblox games.']); assert.equal(b.input[0].content, 'Look at the shop'); assert.ok(b.input.length >= 7); // all of it, every time
  assert.equal(b.input.at(-1).output[1].type, 'input_image');
});

test('a setting the plan does not know is left out, and the paid ChatGPT still sends plain functions', async () => {
  ai.use(() => ({ say: 'Fine.' })); ai.set({ reject: 'context_management' });
  assert.equal((await ask(user('hi'))).text, 'Fine.'); assert.ok(!('context_management' in ai.asked.at(-1).body)); ai.set({ reject: 'reasoning' });
  assert.equal((await ask(user('hi'), { model: 'gpt-6.3-astra' })).text, 'Fine.'); assert.ok(!('reasoning' in ai.asked.at(-1).body)); ai.set({});
  const paid = await require('./fake-ai').start({ script: () => ({ say: 'Paid.' }) });
  try { const r = await P.turn({ conn: { ...conn(), id: 'p2', kind: 'openai', baseUrl: paid.responses.url }, key: 'sk-test-123456789', model: 'gpt-6.3-astra', effort: 'high', system: 'x', tools: TOOLS, history: user('hi') }); assert.equal(r.text, 'Paid.'); assert.deepEqual(paid.asked[0].body.tools.map((t) => t.type), ['function', 'function']); } finally { await paid.close(); }
});

test('a reached limit is said plainly, stops the team, and is over once an answer comes', async () => {
  let n = 0; const code = 'subscription_sharing_usage_limit_exceeded';
  for (const r of [{ status: 429, code, message: 'Limit' }, { fail: code }]) {
    ai.use(() => { n++; return r; });
    const e = await fails(ask(user('hi')), /reached a limit.*Manage usage/, 'credit');
    assert.equal(e.fix, 'chatgpt-usage'); assert.ok(!e.retry); assert.equal(G.state().limited, true); assert.match(G.state().problem, /reached a limit/);
    const now = n; await fails(G.token(conn()), /reached a limit/, 'credit'); assert.equal(n, now); // nobody else asks for a while
    G.tune.pause = 0; ai.use(() => ({ say: 'Back.' })); assert.equal((await ask(user('hi'))).text, 'Back.'); G.tune.pause = 30000;
    assert.deepEqual([G.state().limited, G.state().problem], [false, '']);
  }
  assert.equal(n, 2); // asked once each time, never again by itself
});

test('other refusals say what to do, and none of them asks for a key', async () => {
  for (const [r, re, why, times = 1] of [
    [{ status: 403, code: 'subscription_sharing_user_not_eligible' }, /does not let this ChatGPT account/, 'key'], [{ status: 503, code: 'subscription_sharing_usage_unavailable' }, /could not check how much/, 'down', 2], [{ status: 503, code: 'subscription_sharing_user_unavailable' }, /could not look up/, 'down', 2],
    [{ status: 400, code: 'subscription_sharing_unsupported_capability', param: 'model' }, /does not work with a ChatGPT plan/, 'bad'], [{ status: 403, code: 'subscription_sharing_route_not_supported' }, /does not offer this/, 'bad'], [{ status: 401, code: 'subscription_sharing_invalid_user' }, /could not check your ChatGPT account/, 'key'],
    [{ status: 403, code: 'chatpass_v2_scope_not_authorized' }, /Sign in again/, 'key'], [{ status: 401, detail: 'no' }, /did not accept your ChatGPT sign-in/, 'key'], [{ status: 403, detail: 'region' }, /account or country/, 'key'], [{ status: 503, detail: 'off' }, /does not work at OpenAI right now/, 'down', 2],
  ]) {
    let n = 0; ai.use(() => { n++; return r; });
    const e = await fails(ask(user('hi')), re, why); assert.equal(n, times, r.code || r.detail); assert.equal(e.request, 'req_test123'); assert.ok(!/\bkey\b/i.test(e.message)); assert.equal(e.status, r.status);
  }
  assert.equal(G.state().state, 'ready'); // a hiccup never throws the sign-in away
});

test('an answer that breaks off is not taken for a whole one', async () => {
  for (const r of [{ say: 'Half an ans', cut: true }, { say: 'Half an ans', quiet: true }]) { ai.use(() => r); await fails(ask(user('hi')), /cut off/, 'cut'); }
  ai.use(() => ({ say: 'Whole.' }));
});

test('tokens are renewed in time, one at a time, also after a restart', async () => {
  const count = () => ai.tokens.filter((t) => t.grant_type === 'refresh_token').length;
  const acc = () => saved().accounts.find((a) => a.on), age = (v) => { const k = saved(); C.chatgpt.set({ ...k, accounts: k.accounts.map((a) => (a.on ? { ...a, ...v } : a)) }); };
  let was = count(); const old = await G.token(); assert.equal(count(), was);
  age({ renew: 0 }); const all = await Promise.all([G.token(), G.token(), G.token(), G.token()]);
  assert.equal(count(), was + 1); assert.equal(new Set(all).size, 1); assert.notEqual(all[0], old); assert.ok(acc().renew > Date.now() + 30 * 60000);
  // OpenAI has trouble: the old token does its work a little longer, and the sign-in stays.
  was = count(); age({ renew: 0 }); ai.set({ refresh: 503 }); assert.equal(await G.token(), all[0]); assert.equal(await G.token(), all[0]); assert.equal(count(), was + 1);
  age({ expires: 0 }); const down = await fails(G.token(), /could not renew/, 'down'); assert.ok(down.retry); ai.set({ refresh: 'break' }); await fails(G.token(), /could not reach OpenAI/, 'offline'); assert.equal(G.state().state, 'ready');
  ai.set({}); assert.match(await G.token(), /^acc_/);
  // Another Hive process reads the same file: the newest tokens are in it.
  const out = spawnSync(process.execPath, ['-e', `const G = require('./lib/chatgpt'); G.token().then((t) => console.log(t))`], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: process.env });
  assert.equal(out.stdout.trim(), await G.token());
});

test('a refresh that is refused ends the sign-in, and the next one uses the same registration', async () => {
  const k = saved(), mine = k.accounts.find((a) => a.on);
  for (const code of ['invalid_grant', 'refresh_token_reused', 'token_expired']) {
    const now = saved(); C.chatgpt.set({ ...now, accounts: now.accounts.map((a) => (a.on ? { ...a, renew: 0, expires: 0 } : a)) });
    ai.set({ refresh: code }); await fails(G.token(), /has ended/, 'key'); assert.deepEqual([G.state().state, /has ended/.test(G.state().problem)], ['signedout', true]); await fails(G.token(), /has ended/, 'key');
    await good({}); const q = ai.signins.at(-1);
    assert.deepEqual([q.client_id, 'agent_name_hint' in q, 'prompt' in q], [mine.client, false, false]); assert.ok(q.id_token_hint.startsWith('eyJ'));
  }
  const now = saved(); C.chatgpt.set({ ...now, accounts: now.accounts.map((a) => (a.on ? { ...a, renew: 0, expires: 0 } : a)) });
  ai.set({ refresh: 'invalid_client' }); await fails(G.token(), /did not renew/, 'bad'); assert.equal(G.state().state, 'ready'); assert.match(G.state().problem, /Another account/); ai.set({}); await G.token(); assert.equal(G.state().problem, '');
});

test('Windows cannot lock the new tokens for a moment: they work from memory, and are locked later', async () => {
  const lock = keys.lock, old = () => { const k = saved(); C.chatgpt.set({ ...k, accounts: k.accounts.map((a) => (a.on ? { ...a, renew: 0, expires: 0 } : a)) }); };
  let fails = 0; keys.lock = async () => { fails++; throw new S.Fail(500, 'Windows could not lock the key, so it was not saved.'); }; G.tune.relock = 40;
  try {
    const was = saved().accounts.find((a) => a.on).secret; old(); const one = await G.token(); assert.match(one, /^acc_/); assert.equal(await G.token(), one); assert.equal(G.state().state, 'ready');
    old(); const two = await G.token(); assert.notEqual(two, one); // the refresh token in memory is the newest one
    await until(() => fails > 3); assert.equal(saved().accounts.find((a) => a.on).secret, was); assert.ok(G.busy());
    keys.lock = lock; await until(() => saved().accounts.find((a) => a.on).secret !== was); assert.equal(await G.token(), two); assert.ok(!G.busy());
    const out = spawnSync(process.execPath, ['-e', "require('./lib/chatgpt').token().then((t) => console.log(t))"], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: process.env }); assert.equal(out.stdout.trim(), two);
    // Signing out before they are locked: the newest one is revoked, and nothing comes back later.
    keys.lock = async () => { throw new S.Fail(500, 'no'); }; old(); await G.token(); const n = ai.revoked.length; await G.forget(); keys.lock = lock; await nap(120);
    assert.equal(ai.revoked.length, n + 1); assert.ok(!saved().accounts.some((a) => a.secret)); assert.equal(G.state().signedIn, false);
  } finally { keys.lock = lock; G.tune.relock = 5000; }
  await good({});
});

test('signed in but never used: there is a way to sign out, also without the plan permission', async () => {
  const out = G.routes.POST['/api/chatgpt/signout'];
  assert.deepEqual([C.state().list.length, G.state().state, G.state().signedIn], [0, 'ready', true]); assert.deepEqual(await out({}), { told: true }); assert.deepEqual([G.state().state, G.state().signedIn], ['signedout', false]);
  const x = await signIn({ scope: SCOPES.slice(0, 5) }); await x.end; assert.deepEqual([G.state().state, G.state().signedIn], ['signedout', true]); await out({}); assert.ok(!saved().accounts.some((a) => a.secret)); await good({});
});

test('disconnected in the settings of ChatGPT: Hive notices, and asks to sign in again', async () => {
  const now = Date.now; ai.set({ refresh: 'refresh_token_invalidated' }); ai.expire();
  try { Date.now = () => now() + 40000; await fails(ask(user('hi')), /did not accept your ChatGPT sign-in/, 'key'); } finally { Date.now = now; }
  await until(() => G.state().state === 'signedout'); assert.match(G.state().problem, /has ended/); await good({});
});

test('another person or registration never takes the place of the one that was picked', async () => {
  const mine = saved().active;
  for (const how of [{ sub: 'somebody-else' }, { client: 'oaiapp_other' }]) { const x = await signIn(how); await x.end; assert.match(G.state().problem, /another/); assert.deepEqual([saved().active, G.state().state], [mine, 'ready']); }
  const no = await signIn({ decline: true }); await no.end; assert.match(G.state().problem, /nothing was changed/);
  await good({ sub: 'user-two' }, 'new'); const [one, two] = G.state().accounts.slice(-2);
  assert.notEqual(saved().active, mine); assert.equal(ai.signins.at(-1).client_id, 'dynamic_agent_client'); assert.ok(!('id_token_hint' in ai.signins.at(-1)));
  assert.deepEqual([one.name, two.name, one.on, two.on], ['ro…@example.com', 'ro…@example.com (2)', false, true]);
  await until(() => !saved().accounts.find((a) => a.client === mine).secret); assert.ok(ai.revoked.length > 0); // the first one is signed out
  await good({}, one.id); assert.equal(saved().active, mine); assert.equal(ai.signins.at(-1).client_id, mine);
  await assert.rejects(G.signIn({ account: 'nope' }), /does not know that account/);
});

test('a sign-in without the plan permission is kept but not used, and asks again only when the person wants it', async () => {
  const x = await signIn({ scope: SCOPES.slice(0, 5) }); await x.end;
  assert.match(x.page.text, /may not use your plan/); assert.equal(G.state().state, 'signedout'); assert.match(G.state().problem, /did not allow/); await fails(G.token(), /may not use your ChatGPT plan/, 'key');
  assert.ok(!('prompt' in ai.signins.at(-1))); await good({}); assert.equal(ai.signins.at(-1).prompt, 'consent'); assert.ok(SCOPES.every((s) => ai.signins.at(-1).scope.includes(s)));
});

test('signing out tells OpenAI, forgets the tokens and remembers the registration', async () => {
  const mine = saved().active, n = ai.revoked.length;
  assert.deepEqual(await G.forget(conn()), { told: true });
  assert.equal(ai.revoked.length, n + 1); assert.deepEqual([G.state().state, G.state().problem], ['signedout', '']); assert.ok(!saved().accounts.some((a) => a.secret)); await fails(G.token(), /Sign in with ChatGPT/);
  await good({}); assert.equal(ai.signins.at(-1).client_id, mine); assert.ok(!('id_token_hint' in ai.signins.at(-1)));
  ai.set({ revoke: 503 }); assert.deepEqual(await G.forget(conn()), { told: false }); assert.match(G.state().problem, /could not tell OpenAI/); assert.ok(!saved().accounts.some((a) => a.secret)); ai.set({});
});

test('the address of a pretend OpenAI counts only in a test', () => {
  const out = spawnSync(process.execPath, ['-e', `
    globalThis.fetch = async (u) => { console.log(String(u)); throw new Error('no'); };
    const http = require('http'), cp = require('child_process'); cp.spawn = (f, a) => { http.get(a[1], (r) => { console.log(r.headers.location.split('?')[0]); process.exit(0); }); return { on() {}, unref() {} }; };
    require('./lib/chatgpt').signIn();`], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: { ...process.env, HIVE_DRY: '', HIVE_HOME: path.join(ROOT, 'other') } });
  assert.equal(out.stdout.trim(), 'https://auth.openai.com/api/accounts/authorize', out.stderr);
});

test('linked as an AI: agents get a fresh token, another account brings its own models, and removing it signs out', async () => {
  await good({}); const c = await C.link('openai-plan', '');
  assert.deepEqual([c.kind, c.plan, c.ok, c.model, c.models, c.names['gpt-6.2-sol'], c.tail], ['openai-plan', true, true, 'gpt-6.2-sol', ['gpt-6.2-sol', 'gpt-6.3-astra'], 'GPT-6.2 Sol', '']); assert.equal(G.state().state, 'linked');
  assert.equal(await C.keyOf(C.pick(c.id)), await G.token()); assert.ok((await C.check({ id: c.id })).ok);
  ai.use(() => ({ say: 'Hello.' })); const r = await P.turn({ conn: C.pick(c.id), key: await C.keyOf(C.pick(c.id)), model: c.model, system: 'x', tools: [], history: user('hi') }); assert.equal(r.text, 'Hello.');
  assert.ok(saved().accounts.some((a) => a.on)); // both live in the same file
  await C.remove({ id: c.id }); assert.deepEqual([G.state().state, C.state().list.length, saved().accounts.some((a) => a.secret)], ['signedout', 0, false]);
});

test('no token in any log, state, error or file', async () => {
  await good({}); await G.token(); assert.ok(ai.secrets.length > 40);
  const texts = [logged.join('\n'), JSON.stringify(G.state()), JSON.stringify(C.state())];
  for (const f of S.walk(S.HOME, () => true)) texts.push(fs.readFileSync(f, 'utf8'));
  for (const t of texts) for (const s of ai.secrets) assert.ok(!t.includes(s) && !t.includes(s.slice(0, 30)), 'a token got out');
  assert.equal(keys.scrub(`x ${await G.token()} y`), 'x [key hidden] y');
});
