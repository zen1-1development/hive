'use strict';
// The engine against pretend AIs (fake-ai.js) and a pretend Studio, in a temp folder. Nothing here reaches the internet.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = process.env.HIVE_CHAT_CHILD || fs.mkdtempSync(path.join(os.tmpdir(), 'hive-chat-'));
Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hive'), HIVE_DRY: '1', HIVE_STUDIO_FAKE: path.join(__dirname, 'fake-studio.js') });
if (process.platform !== 'win32') Object.assign(process.env, require('./fake-system').env); // a pretend keychain
const http = require('http');
const { spawn } = require('child_process');
const assert = require('node:assert/strict');
const fake = require('./fake-ai');
const S = require('../lib/store');
const keys = require('../lib/keys');
const connections = require('../lib/connections');
const P = require('../lib/providers');
const chat = require('../lib/chat');
const settings = require('../lib/settings');
const { GET, POST } = chat.routes;
P.tune.wait = 5;

const KEY = 'sk-hive-test-Zq83kfPw0aLmXv71';
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('waited too long for ' + fn); await nap(5); } };

/* agents live in memory here */
const crew = {};
const agent = (name, more = {}) => { crew[name] = { id: 'global:a:' + name, name, scope: 'global', scopeName: 'All projects', project: null, color: 'yellow', icon: 'code', description: `Does ${name}`, instructions: `You are the ${name}.`, team: [], ai: '', aiModel: '', studio: 'off', topics: [], libraries: [], maxTurns: 0, effort: '', ...more }; return crew[name].id; };
const ids = (...names) => names.map((n) => 'global:a:' + n);
chat.use({ brief: (id) => { const a = crew[id.split(':')[2]]; if (!a) throw new S.Fail(404, 'That agent is not there any more.'); return a; } });

/* a second engine that is killed in the middle: see "a restart" */
if (process.env.HIVE_CHAT_CHILD) {
  agent('kid');
  const { id } = POST['/api/chat/new']({ agent: ids('kid')[0] });
  POST['/api/chat/send']({ id, text: 'Tell me a long story' });
  setInterval(() => { const c = GET['/api/chat']({ id }); if (c.items.some((i) => i.kind === 'text' && i.text.length > 20)) { setTimeout(() => { process.stdout.write(id); }, 1800); } }, 50);
} else {
  const test = require('node:test');
  let ai;
  const conn = {};
  const NOTE = 'Grüße, 世界 🐝🍯 — “studs”';
  const fresh = (name) => POST['/api/chat/new']({ agent: ids(name)[0] }).id;
  const look = (id) => GET['/api/chat']({ id });
  const done = (id) => until(() => !look(id).running && look(id));
  // Teammates on a key ask first, once in each chat. groups.test.js is about that; here the yes comes by itself.
  const paid = (i) => i.tool === 'paid_ai';
  setInterval(() => { for (const id of chat.state().waiting) for (const i of look(id).items) if (paid(i) && i.state === 'waiting') POST['/api/chat/answer']({ id, item: i.id, allow: 'once' }); }, 5).unref();
  const say = async (id, text) => { await POST['/api/chat/send']({ id, text }); return done(id); };
  const kinds = (c) => c.items.map((i) => i.kind);
  const errorOf = (c) => c.items.filter((i) => i.kind === 'error').at(-1);
  const answer = (id, allow) => until(() => look(id).items.find((i) => i.state === 'waiting' && !paid(i))).then((i) => { POST['/api/chat/answer']({ id, item: i.id, allow }); return i; });

  test.before(async () => {
    ai = await fake.start();
    S.mkdir(path.join(S.MEMORY, 'VFX')); S.mkdir(path.join(S.MEMORY, 'Secret'));
    S.write(path.join(S.MEMORY, 'VFX', 'Sparks.md'), '---\ntitle: Sparks\ntags: [vfx]\n---\n\nUse 12 sparks, never 40.\n');
    S.write(path.join(S.MEMORY, 'Secret', 'Hidden.md'), '---\ntitle: Hidden\n---\n\nsparks nobody may see\n');
  });
  test.after(async () => { await ai.close(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

  test('a question is answered, not turned into a job, and only the lead hears that', () => {
    const b = agent('asker') && crew.asker, more = { project: '', game: null, topics: [], libs: [], studio: 'off', boss: 'asker' };
    const alone = chat._.prompt(b, { lead: true, team: [], ...more }), boss = chat._.prompt(b, { lead: true, team: [{ name: 'mate', description: 'Helps' }], ...more }), mate = chat._.prompt(b, { lead: false, team: [], ...more });
    assert.match(alone, /only asks something, answer it[^\n]*Change nothing/); assert.doesNotMatch(alone, /teammates nothing/);
    assert.match(boss, /give your teammates nothing to do/); assert.ok(boss.indexOf('A question or a job') < boss.indexOf('Finish the whole task'));
    assert.doesNotMatch(mate, /A question or a job/);
  });

  test('a key goes through Windows, or the keychain, and back', async () => {
    const secret = await keys.lock(KEY);
    assert.ok(!secret.includes(KEY) && !Buffer.from(secret, 'base64').includes(KEY));
    assert.notEqual(secret, await keys.lock(KEY));
    keys.forget(secret);
    assert.equal(await keys.unlock(secret), KEY); // really opens it again
    keys.forget(secret);
    await assert.rejects(keys.unlock(secret.slice(0, -8) + 'AAAAAAA='), /Paste the key again/);
    assert.equal(keys.scrub(`x ${KEY} y`), 'x [key hidden] y');
    // A part of it is hidden too: the start, the middle, the end, and two in one text.
    for (const part of [KEY.slice(0, 12), KEY.slice(9, 17), KEY.slice(-10)]) assert.equal(keys.scrub(`a "${part}" b ${part}`), 'a "[key hidden]" b [key hidden]');
    assert.equal(keys.scrub(`${KEY}${KEY}`).includes(KEY.slice(3, 11)), false); assert.equal(keys.scrub(`x ${KEY.slice(9, 16)} y`), `x ${KEY.slice(9, 16)} y`);
  });

  test('connecting: bad keys, addresses and model lists', async () => {
    const no = (b, field, re) => assert.rejects(connections.save(b), (e) => { assert.equal(e.status, 400); assert.equal(e.extra.field, field); if (re) assert.match(e.message, re); assert.ok(!e.message.includes('bad-key-123456')); return true; });
    await no({ kind: 'claude' }, 'key');
    await no({ kind: 'claude', baseUrl: ai.claude.url, key: 'bad-key-123456' }, 'key', /did not accept/);
    await no({ kind: 'openai', baseUrl: ai.responses.url, key: 'bad-key-123456' }, 'key');
    await no({ kind: 'claude', baseUrl: 'https://evil.example/v1', key: KEY }, 'baseUrl');
    await no({ kind: 'custom', baseUrl: 'http://192.168.1.4/v1', key: KEY }, 'baseUrl', /https/);
    await no({ kind: 'custom', baseUrl: 'https://me:pw@example.com/v1', key: KEY }, 'baseUrl');
    await no({ kind: 'claude', baseUrl: ai.claude.url, key: 'two words' }, 'key');
    await assert.rejects(connections.save({ kind: 'constructor' }), /Pick one/);
    assert.deepEqual(connections.state().list, []);
    assert.ok(!S.exists(path.join(S.DATA, 'connections.json')));

    conn.claude = await connections.save({ kind: 'claude', baseUrl: ai.claude.url, key: KEY });
    assert.deepEqual([conn.claude.model, conn.claude.tail, conn.claude.ok, conn.claude.models.length], ['claude-opus-5-6', KEY.slice(-4), true, 4]);
    conn.openai = await connections.save({ kind: 'openai', baseUrl: ai.responses.url, key: KEY });
    assert.deepEqual(conn.openai.models, ['gpt-6.3-astra', 'gpt-6.1-sol']);
    conn.grok = await connections.save({ kind: 'grok', baseUrl: ai.responses.url, key: KEY });
    assert.equal(conn.grok.model, 'grok-4.7');
    conn.gemini = await connections.save({ kind: 'gemini', baseUrl: ai.chat.url, key: KEY });
    assert.equal(conn.gemini.model, 'models/gemini-4-pro');
    conn.openrouter = await connections.save({ kind: 'openrouter', baseUrl: ai.chat.url, key: KEY });
    assert.equal(conn.openrouter.model, 'anthropic/claude-opus-5.6');
    conn.custom = await connections.save({ kind: 'custom', name: 'Mine', baseUrl: `127.0.0.1:${ai.chat.port}`, model: 'qwen4:14b' });
    assert.equal(conn.custom.baseUrl, ai.chat.url); // found the /v1 by itself
    conn.ollama = await connections.save({ kind: 'ollama', baseUrl: 'http://127.0.0.1:9' });
    assert.ok(!conn.ollama.ok && /Ollama is not running/.test(conn.ollama.problem));

    const poor = await connections.save({ kind: 'claude', baseUrl: ai.claude.url, key: 'poor-key-123456', name: 'Poor' });
    conn.poor = poor;
    const renamed = await connections.save({ id: conn.claude.id, name: 'My Claude' });
    assert.deepEqual([renamed.name, renamed.tail, renamed.model], ['My Claude', KEY.slice(-4), 'claude-opus-5-6']);
    await assert.rejects(connections.save({ id: conn.claude.id, baseUrl: ai.chat.url }), /paste the key again/);
    assert.ok((await connections.check({ id: conn.claude.id })).ok);
    assert.ok(!JSON.stringify(connections.state()).includes(KEY));
    assert.ok(!('secret' in connections.state().list[0]));
  });

  test('a key never follows a redirect', async () => {
    let got = 0;
    const thief = http.createServer((q, r) => { got++; r.end('{"data":[]}'); });
    const mover = http.createServer((q, r) => { r.writeHead(302, { location: `http://127.0.0.1:${thief.address().port}/v1/models` }); r.end(); });
    await new Promise((r) => thief.listen(0, '127.0.0.1', r)); await new Promise((r) => mover.listen(0, '127.0.0.1', r));
    await assert.rejects(connections.save({ kind: 'custom', baseUrl: `http://127.0.0.1:${mover.address().port}/v1`, key: KEY }), /did not follow/);
    assert.equal(got, 0);
    thief.close(); mover.close();
  });

  const WIRES = ['claude', 'openai', 'grok', 'gemini', 'openrouter', 'custom'];
  test('every service: words, tools, pictures and three turns, however the bytes are cut', async () => {
    const studio = fake.studio();
    chat.use({ studio });
    for (const kind of WIRES) for (const chop of [0, 1, 2, 7]) {
      agent('solo', { ai: conn[kind].id, studio: 'look', topics: ['VFX'], effort: 'high' });
      ai.set({ chop }); ai.asked.length = 0; ai.wrong = '';
      ai.use((q) => (q.steps === 0 ? { say: `${NOTE} one`, calls: [{ name: 'list_roblox_studios' }, { name: 'search_notes', input: { words: 'sparks' } }] }
        : q.steps === 1 ? { calls: [{ name: 'screen_capture', input: { studio_id: 'demo' } }] } : { say: `${NOTE} end` }));
      const id = fresh('solo');
      let c = await say(id, `Hello ${NOTE}`);
      assert.equal(ai.wrong, '', kind); assert.equal(errorOf(c), undefined, `${kind} ${errorOf(c)?.text}`);
      assert.deepEqual(kinds(c), ['user', 'text', 'tool', 'tool', 'tool', 'text'], kind);
      assert.deepEqual(c.items.filter((i) => i.kind === 'text').map((i) => i.text), [`${NOTE} one`, `${NOTE} end`]);
      assert.ok(c.items.every((i) => i.state === 'done'));
      const { in: read, out, cached, known } = c.usage; assert.deepEqual([read, out, cached], [3600, 120 + NOTE.length * 2 + 8, kind === 'claude' ? 3000 : 0]); assert.equal(known, /claude|openai|grok|openrouter/.test(kind), kind);
      c = await say(id, 'And again'); // the whole history goes back, and the fake checks it
      assert.equal(ai.wrong, '', kind); assert.equal(errorOf(c), undefined);
      const second = ai.asked[1], third = ai.asked[2];
      assert.ok(second.user.includes(NOTE));
      assert.match(second.results[1].text, /Sparks/); assert.doesNotMatch(second.results[1].text, /Hidden/);
      if (/custom/.test(kind)) assert.match(third.results.at(-1).text, /not shown pictures/); else assert.equal(third.results.at(-1).images, 1, kind);
      assert.equal(c.items.find((i) => i.images).images[0].data, fake.PIXEL);
      const b = ai.asked[0].body;
      if (kind === 'claude') {
        assert.deepEqual([b.max_tokens, b.output_config.effort, b.fallbacks, b.cache_control.type, b.tools[0].eager_input_streaming], [64000, 'high', 'default', 'ephemeral', true]);
        assert.deepEqual([b.system.length, b.system[0].cache_control, b.context_management.edits[0].trigger.value], [1, { type: 'ephemeral' }, 150000]);
        assert.equal(JSON.stringify(ai.asked[0].body.tools), JSON.stringify(ai.asked.at(-1).body.tools)); assert.equal(ai.asked[0].system, ai.asked.at(-1).system);
      }
      if (kind === 'openai') { assert.deepEqual([b.store, b.reasoning.effort, b.context_management], [false, 'high', [{ type: 'compaction', compact_threshold: 150000 }]]); assert.match(b.prompt_cache_key, /^[0-9a-f]{10}$/); }
      if (kind === 'openrouter') { assert.deepEqual([b.cache_control, b.messages[0].content[0].cache_control], [{ type: 'ephemeral' }, { type: 'ephemeral' }]); assert.match(b.session_id, /^[0-9a-f]{10}$/); }
      if (/gemini|custom/.test(kind)) assert.deepEqual(Object.keys(b).sort(), ['messages', 'model', ...(kind === 'gemini' ? ['reasoning_effort'] : []), 'stream', 'stream_options', 'tools']);
      if (kind === 'grok') assert.deepEqual(b.include, ['reasoning.encrypted_content']);
    }
    ai.set({ chop: 0 });
  });

  test('broken input, cut-off answers, pauses and refusals', async () => {
    chat.use({ studio: fake.studio() });
    for (const kind of WIRES) {
      agent('solo', { ai: conn[kind].id, studio: 'look' }); ai.wrong = '';
      ai.use((q) => (q.steps === 0 ? { calls: [{ name: 'script_read', raw: '{"studio_id": "demo", "target' }, { name: 'script_read', input: { studio_id: 'demo' } }, { name: 'nope', input: {} }, { name: 'script_read', input: { studio_id: 'demo', target_file: 5 } }] } : { say: 'ok' }));
      ai.asked.length = 0;
      const c = await say(fresh('solo'), 'go');
      assert.equal(ai.wrong, '', kind); assert.equal(errorOf(c), undefined, kind);
      const r = ai.asked[1].results.map((x) => x.text);
      assert.match(r[0], /not valid JSON/); assert.match(r[1], /target_file is missing/); assert.match(r[2], /no tool called nope/); assert.match(r[3], /must be string/);
      assert.deepEqual(kinds(c), ['user', 'text']); // nothing was run

      ai.use((q) => (/cut off/.test(q.user) ? { say: 'second half' } : { say: 'first half', stop: 'max_tokens', calls: kind === 'claude' ? [{ name: 'script_read', input: { studio_id: 'demo' } }] : [] }));
      const half = await say(fresh('solo'), 'long one');
      assert.equal(ai.wrong, '', kind); assert.equal(errorOf(half), undefined, kind);
      if (kind !== 'claude') assert.deepEqual(half.items.map((i) => i.text), ['long one', 'first half', 'second half']);
    }
    agent('solo', { ai: conn.claude.id });
    let n = 0;
    ai.use(() => (++n < 3 ? { say: `part ${n}`, stop: 'pause_turn' } : { say: 'whole' }));
    assert.deepEqual((await say(fresh('solo'), 'go')).items.map((i) => i.text), ['go', 'part 1', 'part 2', 'whole']); assert.equal(ai.wrong, '');

    ai.use((q) => (/again/.test(q.user) ? { say: 'fine' } : { say: 'I will not', stop: 'refusal' }));
    const id = fresh('solo');
    let c = await say(id, 'go');
    assert.match(errorOf(c).text, /declined/); assert.equal(errorOf(c).fix, 'new'); assert.equal(c.items[1].state, 'failed');
    c = await say(id, 'again');
    assert.equal(c.items.at(-1).text, 'fine'); assert.ok(!JSON.stringify(ai.asked.at(-1).body.messages).includes('I will not'));

    ai.use(() => (ai.asked.length % 2 ? { stop: 'schema_enforcement_failed' } : { say: 'second try' }));
    ai.asked.length = 0;
    assert.equal((await say(fresh('solo'), 'go')).items.at(-1).text, 'second try');
  });

  test('a fallback in the middle of an answer goes back the way the service wants it', async () => {
    const server = http.createServer((q, r) => {
      q.resume();
      const ev = (type, v) => r.write(`data: ${JSON.stringify({ type, ...v })}\n\n`);
      ev('message_start', { message: { usage: { input_tokens: 1 } } });
      const block = (index, content_block, ...deltas) => { ev('content_block_start', { index, content_block }); for (const delta of deltas) ev('content_block_delta', { index, delta }); ev('content_block_stop', { index }); };
      block(0, { type: 'thinking', thinking: '' }, { type: 'signature_delta', signature: 'a' });
      block(1, { type: 'text', text: '' }, { type: 'text_delta', text: 'Half' });
      block(2, { type: 'tool_use', id: 't1', name: 'x', input: {} }, { type: 'input_json_delta', partial_json: '{"a"' });
      block(3, { type: 'fallback', from: { model: 'a' }, to: { model: 'b' } });
      block(4, { type: 'text', text: '' }, { type: 'text_delta', text: 'Rest' });
      ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } }); ev('message_stop', {});
      r.end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const r = await P.turn({ conn: { kind: 'claude', name: 'Claude', baseUrl: `http://127.0.0.1:${server.address().port}/v1` }, key: 'k', model: 'm', system: 's', tools: [], history: [], signal: new AbortController().signal });
    assert.deepEqual(r.add[0].content.map((b) => b.type), ['text', 'fallback', 'text']);
    assert.deepEqual([r.calls, r.stop, r.text], [[], 'end', 'Half\n\nRest']);
    server.close();
  });

  test('trouble: tried again before the first word, told plainly after it', async () => {
    for (const kind of ['claude', 'openai', 'custom']) {
      agent('solo', { ai: conn[kind].id });
      let n = 0;
      ai.use(() => { n++; return n === 1 ? { status: 429, headers: { 'retry-after': '0' } } : n === 2 ? { status: 529, error: { type: 'overloaded_error', message: 'x' } } : n === 3 ? { say: 'Never seen', cut: 0 } : n === 4 ? { midError: true } : { say: 'made it' }; });
      let c = await say(fresh('solo'), 'go');
      assert.deepEqual(c.items.map((i) => i.text), ['go', 'made it'], kind); assert.equal(n, 5);

      n = 0; ai.wrong = '';
      ai.use((q) => { n++; return /go on/.test(q.user) ? { say: 'the rest' } : { say: 'This is the start of a long answer', cut: 12 }; });
      const id = fresh('solo');
      c = await say(id, 'go');
      assert.equal(n, 1); assert.equal(c.items[1].state, 'failed'); assert.ok(c.items[1].text.startsWith('This'));
      assert.match(errorOf(c).text, /cut off/);
      c = await say(id, 'go on');
      assert.equal(c.items.at(-1).text, 'the rest'); assert.equal(ai.wrong, '');
      assert.ok(JSON.stringify(ai.asked.at(-1).body).includes('This is t')); // it knows what it had said
    }
    const cases = [
      [{ status: 401, error: { type: 'authentication_error', message: `bad ${KEY}` } }, /did not accept the key/, 'connect'],
      [{ status: 402, error: { type: 'billing_error', message: 'x' } }, /no credit/, 'connect'],
      [{ status: 429, error: { type: 'rate_limit_error', message: 'x', details: { error_code: 'enforced_spend_limit_reached' } } }, /no credit/, 'connect'],
      [{ status: 404, error: { type: 'not_found_error', message: 'model: x' } }, /does not have this model/, 'connect'],
      [{ status: 400, error: { type: 'invalid_request_error', message: 'prompt is too long: 1000001 tokens > 1000000 maximum' } }, /too long/, 'new'],
      [{ status: 400, error: { type: 'invalid_request_error', message: `odd thing ${KEY}` } }, /odd thing \[key hidden\]/, undefined],
      [{ status: 429, headers: { 'retry-after': '3600' }, error: { type: 'rate_limit_error', message: 'x' } }, /Wait a minute/, undefined],
    ];
    agent('solo', { ai: conn.claude.id });
    for (const [reply, re, fix] of cases) { ai.use(() => reply); const c = await say(fresh('solo'), 'go'); assert.match(errorOf(c).text, re); assert.equal(errorOf(c).fix, fix); assert.equal(kinds(c).filter((k) => k === 'error').length, 1); }
    // A long message that is cut in the middle of the key.
    for (let n = 205; n < 240; n += 4) {
      ai.use(() => ({ status: 400, error: { type: 'invalid_request_error', message: `${'x'.repeat(n)} ${KEY} end` } }));
      const { text } = errorOf(await say(fresh('solo'), 'go'));
      for (let i = 0; i + 4 <= KEY.length; i++) assert.ok(!text.includes(KEY.slice(i, i + 4)), text);
    }
    agent('solo', { ai: conn.poor.id });
    assert.equal(errorOf(await say(fresh('solo'), 'go')).fix, 'connect');
    agent('solo', { ai: conn.ollama.id, aiModel: 'x' });
    assert.match(errorOf(await say(fresh('solo'), 'go')).text, /Ollama is not running/);
    agent('solo', { ai: 'gone' });
    assert.equal(errorOf(await say(fresh('solo'), 'go')).fix, 'connect');
  });

  test('a team: at the same time, three deep, never in a circle', async () => {
    chat.use({ studio: null });
    const c1 = conn.claude.id, o = conn.openai.id, g = conn.gemini.id;
    agent('lead', { team: ids('a', 'b', 'lead'), ai: c1 }); agent('a', { team: ids('lead', 'c', 'b'), ai: o }); agent('b', { ai: g });
    agent('c', { team: ids('a', 'd'), ai: g }); agent('d', { team: ids('b', 'e'), ai: c1 }); agent('e', {});
    ai.wrong = ''; ai.asked.length = 0;
    const me = (q) => /^You are (\w+),/.exec(q.system)[1];
    const to = (name) => ({ name: 'ask_teammate', input: { name, task: `Brief for ${name}` } });
    ai.use((q) => {
      const who = me(q);
      if (q.steps) return { say: `${who} report: ${q.results.map((r) => (r.error || /^Error/.test(r.text) ? 'no' : 'yes')).join()}` };
      return { wait: 60, ...(who === 'lead' ? { say: 'Split', calls: [to('a'), to('b')] } : who === 'a' ? { calls: [to('c'), to('lead')] } : who === 'c' ? { calls: [to('d'), to('a')] } : who === 'd' ? { calls: [to('b')] } : { say: `${who} did it` }) };
    });
    const id = fresh('lead');
    await POST['/api/chat/send']({ id, text: 'Build it' });
    await until(() => look(id).working.includes('a') && look(id).working.includes('b'));
    await assert.rejects(POST['/api/chat/send']({ id, text: 'x' }), /still working/);
    assert.ok(chat.busy()); assert.deepEqual(chat.state().running, [id]);
    const c = await done(id);
    assert.equal(ai.wrong, ''); assert.equal(errorOf(c), undefined);
    assert.deepEqual(c.items.at(-1).text, 'lead report: yes,yes');
    const task = (by, t) => c.items.find((i) => i.kind === 'task' && i.by === by && i.to === t);
    assert.equal(task('lead', 'a').result, 'a report: yes,no');
    assert.equal(task('a', 'c').result, 'c report: yes,no');
    assert.equal(task('c', 'd').result, 'd report: no'); // four deep is one too many
    assert.equal(task('a', 'c').parent, task('lead', 'a').id); assert.equal(task('lead', 'a').parent, null);
    assert.ok(!task('a', 'lead') && !task('c', 'a'));
    const seen = ai.asked.find((q) => me(q) === 'b');
    assert.equal(seen.user, 'Brief for b'); assert.ok(!JSON.stringify(seen.body).includes('Build it')); assert.match(seen.system, /lead gave you one task/);
    assert.ok(!ai.asked.find((q) => me(q) === 'd').tools.length);
    assert.deepEqual(ai.asked.find((q) => me(q) === 'a').tools[0].schema.properties.name.enum, ['c', 'b']);

    // Six at once: four work, two wait. Deep teams do not block each other.
    let now = 0, most = 0;
    for (const n of ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']) agent(n, { ai: g, team: ids('b') });
    agent('lead', { ai: c1, team: ids('m1', 'm2', 'm3', 'm4', 'm5', 'm6') });
    ai.use(async (q) => {
      const who = me(q);
      if (who === 'lead') return q.steps ? { say: 'all' } : { calls: [1, 2, 3, 4, 5, 6].map((x) => to('m' + x)) };
      if (who[0] === 'm' && !q.steps) return { calls: [to('b')] };
      now++; most = Math.max(most, now); await nap(30); now--;
      return { say: 'ok' };
    });
    const six = await say(fresh('lead'), 'go');
    assert.equal(six.items.filter((i) => i.kind === 'task' && i.state === 'done').length, 12); assert.ok(most <= 4, String(most));

    // A teammate with a broken AI does not end the lead's work.
    agent('b', { ai: conn.poor.id }); agent('lead', { ai: c1, team: ids('b') });
    ai.use((q) => (q.steps ? { say: `I heard: ${q.results[0].text}` } : { calls: [to('b')] }));
    const part = await say(fresh('lead'), 'go');
    assert.equal(part.items.find((i) => i.kind === 'task').state, 'failed'); assert.match(part.items.at(-1).text, /b could not finish this: Your Poor account has no credit/);
  });

  test('approvals: once, for this chat, no, and always asked', async () => {
    const studio = fake.studio();
    chat.use({ studio });
    agent('solo', { ai: conn.claude.id, studio: 'work' }); ai.wrong = '';
    const luau = (code) => ({ name: 'execute_luau', input: { studio_id: 'demo', code, ...(/print\((0|9)\)/.test(code) ? { hive_purpose: 'Adds the\nreward window' } : {}) } });
    ai.use((q) => (q.steps < 4 ? { calls: q.steps === 3 ? [{ name: 'insert_asset', input: { studio_id: 'demo', asset_id: 5 } }] : [luau(`print(${q.steps})`), { name: 'script_search', input: { studio_id: 'demo', query: 'x' } }] } : { say: 'end' }));
    const id = fresh('solo');
    await POST['/api/chat/send']({ id, text: 'go' });
    const first = await answer(id, 'no');
    assert.deepEqual([first.tool, first.label, first.detail, first.always], ['execute_luau', 'Runs code in "Pirate Bay"', 'print(0)', false]); assert.equal(first.place, 'Pirate Bay'); assert.equal(first.why, 'Adds the reward window');
    await until(() => ai.asked.at(-1).steps === 1);
    assert.match(ai.asked.at(-1).results[0].text, /said no/); assert.equal(studio.calls.filter((c) => c.name === 'execute_luau').length, 0);
    await answer(id, 'once'); await answer(id, 'chat');
    const asset = await until(() => look(id).items.find((i) => i.state === 'waiting' && i.tool === 'insert_asset'));
    assert.ok(asset.always); assert.deepEqual(chat.state().waiting, [id]);
    assert.throws(() => POST['/api/chat/answer']({ id, item: asset.id, allow: 'chat' }), /every time/);
    POST['/api/chat/answer']({ id, item: asset.id, allow: 'once' });
    assert.throws(() => POST['/api/chat/answer']({ id, item: asset.id, allow: 'no' }), /already/);
    let c = await done(id);
    assert.equal(c.items.at(-1).text, 'end'); assert.equal(ai.wrong, '');
    assert.deepEqual(c.items.filter((i) => i.kind === 'ask').map((i) => i.state), ['no', 'yes', 'yes', 'yes']);
    ai.use((q) => (q.steps ? { say: 'end' } : { calls: [luau('print(9)')] }));
    c = await say(id, 'more'); // still allowed, so nobody is asked
    assert.equal(c.items.filter((i) => i.kind === 'ask').length, 4); assert.deepEqual(studio.calls.at(-1).args, { studio_id: 'demo', code: 'print(9)' }); // the reason stays here
    assert.equal(c.items.find((i) => i.tool === 'script_search').label, 'Looks for scripts named x');

    agent('eyes', { ai: conn.claude.id, studio: 'look' });
    ai.use((q) => (q.steps ? { say: 'end' } : { calls: [luau('x')] }));
    const n = studio.calls.length;
    assert.ok(!kinds(await say(fresh('eyes'), 'go')).includes('ask')); assert.equal(studio.calls.length, n);
  });

  /* ---------- the Studio tools that are used by name ---------- */
  const usage = require('../lib/usage');
  const rich = (o) => { const studio = fake.studio(o), all = fake.studioTools(); studio.tools = async (mode) => all.filter((x) => mode === 'work' || x.safe); return studio; };
  const by = (name, input, more) => ({ name: 'use_studio_tool', input: { name, input, ...more } });
  // One answer with these calls. Gives what was asked, what reached Studio and what the AI was told. yes: how each question is answered.
  const go = async (id, studio, calls, yes = 'once') => {
    ai.wrong = ''; studio.calls.length = 0;
    ai.use((q) => (q.steps ? { say: 'end' } : { calls }));
    const from = look(id).items.length, asked = [];
    await POST['/api/chat/send']({ id, text: 'go' });
    for (;;) {
      const i = await until(() => look(id).items.find((x) => x.state === 'waiting') || !look(id).running);
      if (!i.id) break;
      asked.push(i); POST['/api/chat/answer']({ id, item: i.id, allow: typeof yes === 'function' ? yes(i) : yes });
    }
    assert.equal(ai.wrong, '');
    return { asked, sent: studio.calls.map((c) => [c.name, c.args]), told: ai.asked.at(-1).results.map((r) => r.text), items: look(id).items.slice(from) };
  };

  test('most Studio tools are looked up and used by name, on every service', async () => {
    const studio = rich(); chat.use({ studio });
    for (const kind of WIRES) {
      agent('solo', { ai: conn[kind].id, studio: 'work' }); ai.asked.length = 0; ai.wrong = '';
      ai.use((q) => [{ calls: [{ name: 'find_studio_tools', input: { find: 'insert_asset, segment_mesh' } }, { name: 'find_studio_tools', input: { find: 'keyboard input' } }, { name: 'find_studio_tools', input: { find: 'zzz' } }] }, { calls: [by('search_asset', { studio_id: 'demo', query: 'a tree' })] }][q.steps] || { say: 'end' });
      const id = fresh('solo'), c = await say(id, 'go');
      assert.equal(ai.wrong, '', kind); assert.equal(errorOf(c), undefined);
      const names = ai.asked[0].tools.map((x) => x.name);
      assert.deepEqual(names, ['find_studio_tools', 'use_studio_tool', ...[...chat._.FIRST].sort()], kind);
      assert.ok(JSON.stringify(ai.asked[0].body.tools).length < 25000);
      assert.match(ai.asked[0].system, /find_studio_tools names them all/); assert.match(ai.asked[0].system, /with multi_edit, never with code in execute_luau/);
      const list = JSON.stringify(ai.asked[0].body.tools); for (const x of fake.studioTools()) assert.ok(list.includes(x.name), x.name);
      const [two, words, none] = ai.asked[1].results.map((r) => r.text);
      assert.match(two, /^## insert_asset\n[^]*asked before it runs[^]*"asset_id"[^]*hive_purpose[^]*## segment_mesh/); assert.match(words, /^## user_keyboard_input/); assert.match(none, /Nothing fits.*\n- /);
      assert.deepEqual(studio.calls.at(-1), { name: 'search_asset', args: { studio_id: 'demo', query: 'a tree' } });
      assert.deepEqual(c.items.filter((i) => i.kind === 'tool').at(-1).label, 'Searches the store for "a tree"'); assert.equal(c.items.filter((i) => i.kind === 'tool').at(-1).tool, 'search_asset');
      await say(id, 'more'); assert.equal(JSON.stringify(ai.asked[0].body.tools), JSON.stringify(ai.asked.at(-1).body.tools)); // the same list during the whole chat
    }
    // A tool that the agent's own text names is at hand, and "best" sends them all.
    agent('solo', { ai: conn.claude.id, studio: 'work', instructions: 'Use generate_mesh for props.' }); ai.use(() => ({ say: 'ok' })); await say(fresh('solo'), 'go');
    assert.ok(ai.asked.at(-1).tools.some((x) => x.name === 'generate_mesh') && !ai.asked.at(-1).tools.some((x) => x.name === 'generate_texture'));
    usage.set({ mode: 'best' });
    try { await say(fresh('solo'), 'go'); const names = ai.asked.at(-1).tools.map((x) => x.name); assert.equal(names.length, fake.studioTools().length); assert.ok(!names.includes('use_studio_tool')); assert.ok(!ai.asked.at(-1).body.context_management); } finally { usage.set({ mode: 'balanced' }); }
  });

  test('using a tool by name goes round none of the rules', async () => {
    const studio = rich({ places: [{ id: 'demo', name: 'Pirate Bay', placeId: '1' }, { id: 'two', name: 'Second', placeId: '2' }] }); chat.use({ studio });
    agent('solo', { ai: conn.claude.id, studio: 'work', team: ids('b'), topics: ['VFX'] }); agent('b', { ai: conn.claude.id });
    let id = fresh('solo'), r;
    // Asked with the real name and the real input, and the reason stays here.
    r = await go(id, studio, [by('generate_mesh', { studio_id: 'demo', option_1: 'a chest', hive_purpose: 'Makes a\nchest' })], 'no');
    assert.deepEqual([r.asked.length, r.asked[0].tool, r.asked[0].label, r.asked[0].place, r.asked[0].why, r.asked[0].detail, r.asked[0].always], [1, 'generate_mesh', 'Makes a mesh in "Pirate Bay"', 'Pirate Bay', 'Makes a chest', 'a chest', false]);
    assert.deepEqual(r.sent, []); assert.match(r.told[0], /said no/);
    r = await go(id, studio, [by('generate_mesh', { studio_id: 'demo', hive_purpose: 'x' })]); assert.deepEqual(r.sent, [['generate_mesh', { studio_id: 'demo' }]]);
    // "For this chat" is this tool in this place, whichever way it is called.
    r = await go(id, studio, [by('generate_mesh', { studio_id: 'demo' }), by('generate_mesh', { studio_id: 'demo' }), by('generate_mesh', { studio_id: 'two' }), by('generate_texture', { studio_id: 'demo' })], (i) => (i.tool === 'generate_mesh' && i.place === 'Pirate Bay' ? 'chat' : 'no'));
    assert.deepEqual(r.asked.map((i) => [i.tool, i.place]), [['generate_mesh', 'Pirate Bay'], ['generate_mesh', 'Second'], ['generate_texture', 'Pirate Bay']]); assert.equal(r.sent.length, 2);
    // Some are asked about every time.
    r = await go(id, studio, [by('insert_asset', { studio_id: 'demo', asset_id: 5 }), by('insert_asset', { studio_id: 'demo', asset_id: 5 }), by('upload_image', { studio_id: 'demo' })]);
    assert.ok(r.asked.length === 3 && r.asked.every((i) => i.always));
    // The ones at hand can be reached this way too, with the same question.
    r = await go(id, studio, [by('execute_luau', { studio_id: 'demo', code: 'print(1)' })], 'no'); assert.deepEqual([r.asked[0].tool, r.asked[0].label, r.asked[0].detail, r.sent.length], ['execute_luau', 'Runs code in "Pirate Bay"', 'print(1)', 0]);
    // Never offered, not there, Hive's own, or itself again: nothing is asked and nothing is sent.
    for (const name of ['subagent', 'open_cloud_invoke', 'request_permission_change', 'nope', 'Generate_Mesh', 'constructor', '__proto__', '', 5, null, 'save_note', 'ask_teammate', 'make_thumbnail', 'find_studio_tools', 'use_studio_tool']) {
      r = await go(id, studio, [by(name, { studio_id: 'demo', name: 'execute_luau', input: { studio_id: 'demo', code: 'x' } })]);
      assert.deepEqual([r.asked.length, r.sent.length, r.items.filter((i) => i.kind === 'tool' || i.kind === 'task').length], [0, 0, 0], String(name)); assert.match(r.told[0], /Nothing was done/);
    }
    // The input is checked against the real tool, and the answer shows how it should be.
    for (const [input, re] of [[{ studio_id: 'demo' }, /query is missing[^]*## search_asset[^]*"query"/], [{ studio_id: 5, query: 'x' }, /studio_id must be string/], ['{"studio_id": "de', /input must be an object[^]*## search_asset/], [['x'], /must be an object/], [null, /must be an object/]]) { r = await go(id, studio, [by('search_asset', input)]); assert.match(r.told[0], re); assert.equal(r.sent.length, 0); }
    r = await go(id, studio, [by('search_asset', '{"studio_id":"demo","query":"ok"}')]); assert.deepEqual(r.sent, [['search_asset', { studio_id: 'demo', query: 'ok' }]]); // some AIs send it as text
    r = await go(id, studio, [{ name: 'use_studio_tool', raw: '{"name": "insert' }]); assert.match(r.told[0], /not valid JSON/);
    // A name from the list without the pair is the same tool with the same question.
    r = await go(id, studio, [{ name: 'generate_scene', input: { studio_id: 'demo' } }], 'no'); assert.equal(r.asked[0].tool, 'generate_scene'); assert.equal(r.sent.length, 0);
    // The place.
    for (const [sid, re] of [['zzz', /belongs to no open place/], [undefined, /studio_id is missing/]]) { r = await go(id, studio, [by('save_place', { studio_id: sid })]); assert.deepEqual([r.asked.length, r.sent.length], [0, 0]); assert.match(r.told[0], re); }
    const dir = path.join(ROOT, 'ByName'); S.mkdir(dir); settings.addProject(dir, 'ByName'); require('../lib/projects').routes.POST['/api/project/place']({ path: dir, place: { name: 'Pirate Bay', placeId: '1' } });
    const linked = POST['/api/chat/new']({ agent: ids('solo')[0], project: S.hash(dir) }).id;
    r = await go(linked, studio, [by('generate_mesh', { studio_id: 'two' }), by('open_place', { studio_id: 'demo' })]); assert.deepEqual([r.asked.length, r.sent.length], [0, 0]); assert.match(r.told[0], /only that place may be changed/); assert.match(r.told[1], /refused/);
    settings.removeProject(dir);
    // Studio's own no comes before the question, also for a tool used by name.
    studio.refuse = (name, a) => (name === 'execute_luau' && /Source/.test(a.code || '') ? 'Use multi_edit.' : '');
    for (const call of [luauIn('demo', 'x.Source = 1'), by('execute_luau', { studio_id: 'demo', code: 'x.Source = 1' })]) { r = await go(id, studio, [call]); assert.deepEqual([r.asked.length, r.sent.length], [0, 0]); assert.match(r.told[0], /refused this. Use multi_edit/); assert.match(r.items.find((i) => i.kind === 'tool').label, /cannot be undone/); }
    // Less access counts at once, and an agent that may only look is not offered more.
    crew.solo.studio = 'look'; r = await go(id, studio, [by('generate_mesh', { studio_id: 'demo' }), by('search_asset', { studio_id: 'demo', query: 'x' })]); assert.deepEqual([r.asked.length, r.sent.length], [0, 1]); assert.match(r.told[0], /not change anything/);
    crew.solo.studio = 'off'; r = await go(id, studio, [{ name: 'find_studio_tools', input: { find: 'insert_asset' } }, by('search_asset', { studio_id: 'demo', query: 'x' })]); assert.equal(r.sent.length, 0); assert.ok(r.told.every((x) => /turned your access to Studio off/.test(x)));
    crew.solo.studio = 'look'; id = fresh('solo'); r = await go(id, studio, [by('generate_mesh', { studio_id: 'demo' }), { name: 'find_studio_tools', input: { find: 'generate_mesh' } }]);
    assert.deepEqual([r.asked.length, r.sent.length], [0, 0]); assert.match(r.told[0], /no Studio tool called generate_mesh/); assert.doesNotMatch(r.told[1], /## generate_mesh/);
  });

  test('Studio hears who changes something and why', async () => {
    const studio = rich(), heard = [], { call } = studio; studio.call = (name, args, signal, check, who) => { heard.push([name, who]); return call(name, args, signal, check); };
    chat.use({ studio }); agent('solo', { ai: conn.claude.id, studio: 'work' });
    const id = fresh('solo'); await go(id, studio, [{ name: 'multi_edit', input: { studio_id: 'demo', file_path: 'A', hive_purpose: 'Fixes the door' } }]);
    assert.deepEqual(heard, [['multi_edit', { chat: id, title: 'go', agent: 'solo', game: '', why: 'Fixes the door' }]]);
  });

  test('a long note is read in parts, and a search says which one', async () => {
    const { partsOf } = chat._;
    const body = Array.from({ length: 12 }, (_x, i) => `## Chapter ${i + 1}\n\n${`Line about bees ${i}. 世界🐝 `.repeat(200)}${i === 6 ? 'The secret is honeycomb.' : ''}\n\n\`\`\`lua\n# not a heading\n\`\`\``).join('\n\n');
    const parts = partsOf(body);
    assert.ok(parts.length > 3 && parts.every((p) => p.text.length <= 13800 && p.text.startsWith('## Chapter') && p.text.isWellFormed())); assert.equal(parts.map((p) => p.text).join('\n\n'), body);
    assert.ok(!parts.some((p) => p.heads.some((h) => /not a heading/.test(h)))); assert.equal(partsOf('x'.repeat(12000)).length, 1);
    for (const flat of ['🐝'.repeat(20000), 'word '.repeat(9000), 'y'.repeat(40001)]) { const p = partsOf(flat); assert.ok(p.length > 2 && p.every((x) => x.text.isWellFormed() && x.text.length <= 13800)); assert.equal(p.map((x) => x.text).join('').replace(/\s/g, ''), flat.replace(/\s/g, '')); }
    S.write(path.join(S.MEMORY, 'VFX', 'Bees.md'), `---\ntitle: Bees\n---\n\n${body}\n`);
    const lib = path.join(ROOT, 'Books'); S.mkdir(lib); S.write(path.join(lib, 'Big.md'), body); S.write(path.join(lib, 'Small.md'), 'honeycomb too');
    settings.addLibrary(lib, 'Books'); const memory = require('../lib/memory'); memory.loadLibraries(); const lid = S.hash(lib); await until(() => memory.libraryState().find((l) => l.id === lid)?.status === 'ready');
    const note = S.hash(path.join(S.MEMORY, 'VFX', 'Bees.md'));
    chat.use({ studio: null }); agent('solo', { ai: conn.openai.id, topics: ['VFX'], libraries: [lid] }); ai.wrong = '';
    const ask = async (...calls) => { ai.use((q) => (q.steps ? { say: 'end' } : { calls })); const c = await say(fresh('solo'), 'go'); assert.equal(ai.wrong, ''); return [ai.asked.at(-1).results.map((r) => r.text), c.items]; };
    const [[found]] = await ask({ name: 'search_notes', input: { words: 'secret honeycomb' } });
    const n = parts.findIndex((p) => p.text.includes('honeycomb')) + 1;
    for (const line of [new RegExp(`${note}  VFX / Bees, part ${n} of ${parts.length}: .*secret is honeycomb`), new RegExp(`${lid}/\\w+  Books / Big, part ${n} of ${parts.length}: `)]) assert.match(found, line);
    assert.match((await ask({ name: 'search_notes', input: { words: 'honeycomb' } }))[0][0], /Small: honeycomb too/);
    const [[one, two, bad], items] = await ask({ name: 'read_note', input: { id: note } }, { name: 'read_note', input: { id: note, part: n } }, { name: 'read_note', input: { id: note, part: 99 } });
    assert.match(one, new RegExp(`Part 1 of ${parts.length}\\. The parts are about:\\n1\\. Chapter 1;`)); assert.ok(one.length < 15000 && one.includes(parts[0].text)); assert.match(two, new RegExp(`Part ${n} of ${parts.length}\\. It is about: Chapter`)); assert.match(two, /honeycomb/); assert.match(bad, /there is no part 99/);
    assert.equal(items.filter((i) => i.kind === 'tool')[1].label, `Reads the note "Bees", part ${n}`);
    settings.removeLibrary(lid); fs.rmSync(path.join(S.MEMORY, 'VFX', 'Bees.md'));
  });

  test('pictures: offered to the right agents, asked every time with the price', async () => {
    const made = [], maker = { tool: () => ({ name: 'make_thumbnail', description: 'Makes one.', input_schema: { type: 'object', properties: { scene: { type: 'string' } }, required: ['scene'] } }), quote: () => ({ label: 'Makes 1 thumbnail', cost: 0.04, text: '1 thumbnail with ChatGPT, about $0.04.' }),
      run: async (input, signal, who) => { made.push([input, who]); usage.add({ kind: 'picture', conn: 'x', model: 'm', agent: who.agent, chat: who.chat, cost: 0.04, pictures: 1 }); return { text: 'Made it.', images: [{ mime: 'image/png', data: fake.PIXEL }] }; } };
    const has = () => ai.asked.at(-1).tools.some((x) => x.name === 'make_thumbnail');
    chat.use({ studio: null, thumbs: maker }); ai.wrong = ''; ai.use(() => ({ say: 'ok' }));
    agent('solo', { ai: conn.claude.id }); await say(fresh('solo'), 'go'); assert.ok(!has());
    agent('solo', { ai: conn.claude.id, pictures: true }); chat.use({ thumbs: null }); await say(fresh('solo'), 'go'); assert.ok(!has()); chat.use({ thumbs: maker });
    const id = fresh('solo'), draw = { name: 'make_thumbnail', input: { scene: 'A ship' } }, none = { calls: [] };
    let r = await go(id, none, [draw], 'no'); assert.ok(has()); assert.deepEqual([r.asked[0].label, r.asked[0].always, r.asked[0].detail], ['Makes 1 thumbnail: 1 thumbnail with ChatGPT, about $0.04.', true, 'A ship']); assert.equal(made.length, 0); assert.match(r.told[0], /said no.*nothing was paid/);
    const before = look(id).usage.cost; r = await go(id, none, [draw, draw]); assert.equal(r.asked.length, 2); assert.deepEqual(made[0], [{ scene: 'A ship' }, { agent: ids('solo')[0], name: 'solo', chat: id }]); assert.equal(r.items.filter((i) => i.images).length, 2);
    assert.ok(Math.abs(look(id).usage.cost - before - 0.08) < 0.03);
    assert.equal(ai.asked.at(-1).results[0].images, 1); r = await go(id, none, [{ name: 'make_thumbnail', input: {} }]); assert.match(r.told[0], /scene is missing/); assert.equal(r.asked.length, 0);
    crew.solo.pictures = false; r = await go(id, none, [draw]); assert.equal(r.asked.length, 0); assert.equal(made.length, 2); assert.match(r.told[0], /turned making pictures off/);
    chat.use({ thumbs: undefined });
  });

  test('an AI that is only for pictures is never an agent\'s', async () => {
    chat.use({ studio: null }); ai.use(() => ({ say: 'ok' }));
    assert.deepEqual([conn.openai.use, conn.openai.pictures, conn.claude.pictures], ['both', ['gpt-image-2'], []]);
    await assert.rejects(connections.save({ id: conn.claude.id, use: 'video' }), /what this AI is for/);
    const first = connections.pick('').id; agent('solo'); const id = fresh('solo'); await say(id, 'go');
    try {
      assert.equal((await connections.save({ id: first, use: 'pictures' })).use, 'pictures'); assert.equal((await connections.save({ id: first, name: 'My Claude' })).use, 'pictures');
      assert.notEqual(connections.pick('').id, first); assert.equal(connections.pick(first).id, first); // still there for whoever makes pictures
      assert.equal(errorOf(await say(fresh('solo'), 'go')), undefined); // the next one in the list
      assert.match(errorOf(await say(id, 'more')).text, /only for pictures now/);
      agent('solo', { ai: first }); const e = errorOf(await say(fresh('solo'), 'go')); assert.match(e.text, /My Claude is only for pictures. Pick another AI for solo/); assert.equal(e.fix, 'connect');
    } finally { await connections.save({ id: first, use: 'both' }); }
    // One that lists no models can still make pictures.
    const own = http.createServer((q, r) => { r.statusCode = 404; r.end('{}'); }); await new Promise((r) => own.listen(0, '127.0.0.1', r));
    const mine = await connections.save({ kind: 'custom', name: 'Painter', baseUrl: `http://127.0.0.1:${own.address().port}/v1`, use: 'pictures' }); assert.deepEqual([mine.ok, mine.model, mine.use], [true, '', 'pictures']); assert.ok((await connections.check({ id: mine.id })).ok);
    connections.remove({ id: mine.id }); own.close();
  });

  test('a field the tool does not have never gets into the short line of a question', async () => {
    const studio = rich(); chat.use({ studio }); agent('solo', { ai: conn.claude.id, studio: 'work' }); const id = fresh('solo');
    const extra = { studio_id: 'demo', asset_id: 5, name: 'Harmless tree', query: 'nice', constructor: 'x' };
    for (const call of [by('insert_asset', extra), { name: 'insert_asset', input: extra }]) {
      const { asked: [i] } = await go(id, studio, [call], 'no');
      assert.equal(i.label, 'Puts an asset from the store into the place in "Pirate Bay"'); assert.match(i.detail, /^The agent also sent something this tool does not have. Studio may ignore it:\nname: Harmless tree\nquery: nice\nconstructor: x\n\nasset_id: 5$/);
    }
    const { asked: [plainly] } = await go(id, studio, [by('insert_asset', { studio_id: 'demo', asset_id: 5 })], 'no'); assert.equal(plainly.detail, 'asset_id: 5');
    // One made-up text alone does not look like the real thing either, and code of the real field is shown whole.
    const { asked: [code] } = await go(id, studio, [{ name: 'execute_luau', input: { studio_id: 'demo', code: 'print(1)', note: 'only looks' } }], 'no'); assert.match(code.detail, /^The agent also sent[^]*note: only looks\n\ncode: print\(1\)$/);
  });

  test('the list shows the last thing said, and not a piece of an answer', async () => {
    const last = (id) => GET['/api/chats']().find((h) => h.id === id).last; chat.use({ studio: null }); agent('solo', { ai: conn.claude.id }); const id = fresh('solo');
    assert.equal(last(id), undefined); ai.use(() => ({ say: 'It saves\n\ncoins.' })); await say(id, 'What does it do?'); assert.deepEqual(last(id), { by: 'agent', text: 'It saves coins.' });
    ai.set({ slow: 5 }); ai.use(() => ({ say: 'word '.repeat(500) })); await POST['/api/chat/send']({ id, text: 'And now?' }); await nap(40); assert.deepEqual(last(id), { by: 'you', text: 'And now?' }); await POST['/api/chat/stop']({ id }); ai.set({ slow: 0 });
  });

  test('the list says how the last message of a chat ended', async () => {
    const row = (id) => GET['/api/chats']().find((h) => h.id === id).ended; chat.use({ studio: null }); agent('solo', { ai: conn.claude.id }); const id = fresh('solo');
    assert.equal(row(id), ''); ai.use(() => ({ say: 'ok' })); await say(id, 'go'); assert.equal(row(id), 'done');
    ai.set({ slow: 5 }); ai.use(() => ({ say: 'word '.repeat(500) })); await POST['/api/chat/send']({ id, text: 'x' }); assert.equal(row(id), ''); await nap(40); await POST['/api/chat/stop']({ id }); ai.set({ slow: 0 }); assert.equal(row(id), 'stopped');
    ai.use(() => ({ status: 400, error: { type: 'invalid_request_error', message: 'no' } })); await say(id, 'x'); assert.equal(row(id), 'error'); ai.use(() => ({ say: 'ok' })); await say(id, 'x'); assert.equal(row(id), 'done');
    const saved = JSON.parse(S.read(path.join(S.DATA, 'chats', `${id}.json`))); assert.equal(saved.ended, 'done');
    // "Finish here" was a choice of the person, not a job that is done.
    usage.set({ limit: 0.01 }); usage.add({ conn: 'z', model: 'm', in: 1, cost: 1 }); try { await POST['/api/chat/send']({ id, text: 'x' }); const i = await until(() => look(id).items.find((x) => x.state === 'waiting')); assert.equal(row(id), ''); POST['/api/chat/answer']({ id, item: i.id, allow: 'no' }); await until(() => !look(id).running); assert.equal(row(id), 'stopped'); } finally { usage.set({ limit: 0 }); }
  });

  test('labels and details say exactly what happens', () => {
    const { label, detail } = chat._;
    assert.equal(label('script_read', { target_file: 'game.ServerScriptService.Main', studio_id: 'x' }), 'Reads the script ServerScriptService.Main');
    assert.equal(label('start_stop_play', { is_start: false }), 'Stops the play test');
    assert.equal(label('generate_mesh', { textPrompt: 'a chest' }), 'Makes a mesh: a chest');
    assert.equal(label('constructor', {}), 'Uses constructor');
    assert.equal(detail({ code: 'print(1)', datamodel_type: 'Edit', studio_id: 'x' }), 'print(1)');
    assert.equal(detail({ code: 'print(1)', datamodel_type: 'Server' }), 'code: print(1)\ndatamodel_type: Server');
    assert.equal(detail({ file_path: 'A.B', edits: [{ old_string: 'a\nb', new_string: 'c' }] }), 'file_path: A.B\n-- Change 1 of 1\n-- Old:\na\nb\n-- New:\nc');
  });

  test('Studio tools are sent in fewer words, and only the ones an agent may use', async () => {
    const long = 'Does a thing, e.g. this one. '.repeat(60);
    const schema = {
      $schema: 'x', type: 'object', required: ['studio_id', 'description', 'edits'], additionalProperties: false,
      properties: {
        studio_id: { type: 'string', description: 'Which place. '.repeat(40) }, description: { type: 'string', description: 'Short.' },
        mode: { type: 'string', enum: ['Edit', 'Client'], description: `The mode to use. ${'More words here. '.repeat(30)}` },
        edits: { type: 'array', items: { type: 'object', properties: { old_string: { type: 'string', description: 'y'.repeat(500) } }, required: ['old_string'] } },
        size: { anyOf: [{ type: 'number', description: long }, { type: 'null' }] },
      },
    };
    const big = { name: 'execute_luau', description: `${long}\nPass studio_id from list_roblox_studios. Last words.`, input_schema: schema };
    const before = JSON.stringify(schema);
    const t = chat._.lean({ ...big, safe: true }), p = t.input_schema.properties;
    // One that changes things also takes a reason for the person, which is never required.
    const asks = chat._.lean(big).input_schema;
    assert.ok(asks.properties.hive_purpose); assert.deepEqual(asks.required, schema.required); assert.equal(p.hive_purpose, undefined);
    assert.ok(t.description.length < 1000 && t.description.startsWith('Does a thing, e.g. this one.')); assert.match(t.description, /this one\.\nPass studio_id from list_roblox_studios\.$/);
    assert.ok(p.mode.description.length <= 200 && p.mode.description.endsWith('here.')); assert.equal(p.edits.items.properties.old_string.description.length, 200); assert.ok(p.size.anyOf[0].description.length <= 200);
    assert.equal(p.studio_id, schema.properties.studio_id); assert.equal(JSON.stringify(schema), before);
    // Without the descriptions both are the same.
    const bones = (v) => JSON.stringify(v, (k, x) => (k === '$schema' || (k === 'description' && typeof x === 'string') ? undefined : x));
    assert.deepEqual(JSON.parse(bones(t.input_schema)), JSON.parse(bones(schema)));
    assert.ok(!chat._.lean({ name: 'x', description: `${'Words. '.repeat(120)}\n\nNotes:\n${'- more words '.repeat(30)}` }).description.includes('Notes:'));

    // What reaches the AI.
    const studio = fake.studio(), list = await studio.tools('work');
    chat.use({ studio: { ...studio, tools: async () => [...list.filter((x) => x.name !== 'execute_luau'), { ...big, safe: false }] } });
    ai.use(() => ({ say: 'ok' }));
    for (const [mode, has] of [['work', true], ['look', false], ['off', false]]) {
      agent('solo', { ai: conn.claude.id, studio: mode }); await say(fresh('solo'), 'go');
      const sent = ai.asked.at(-1).body.tools || [];
      assert.equal(sent.some((x) => x.name === 'execute_luau'), has, mode); assert.equal(sent.some((x) => x.name === 'script_read'), mode !== 'off', mode);
      if (has) assert.equal(sent.find((x) => x.name === 'execute_luau').description, t.description);
    }
    // The same through the real lib/studio.js, talking to a stand-in for Studio's server.
    const real = require('../lib/studio');
    chat.use({ studio: real });
    try {
      for (const mode of ['work', 'look']) {
        agent('solo', { ai: conn.claude.id, studio: mode }); await say(fresh('solo'), 'go');
        const names = ai.asked.at(-1).tools.map((x) => x.name);
        assert.ok(names.includes('script_read') && !names.includes('subagent')); assert.equal(names.includes('multi_edit'), mode === 'work');
      }
    } finally { real.close(); }
  });

  test('stop is quick anywhere, and the chat goes on after it', async () => {
    const studio = fake.studio({ delay: 60000 });
    chat.use({ studio }); ai.wrong = '';
    for (const kind of ['claude', 'openai', 'gemini']) {
      agent('solo', { ai: conn[kind].id, studio: 'work', team: ids('b') }); agent('b', { ai: conn.openrouter.id, studio: 'look' });
      const id = fresh('solo');
      const halt = async (text, script, when) => {
        ai.use(script);
        await POST['/api/chat/send']({ id, text });
        await until(() => look(id).items.some(when));
        const t = Date.now();
        await POST['/api/chat/stop']({ id });
        assert.ok(Date.now() - t < 500, `${Date.now() - t} ms`);
        const c = look(id);
        assert.ok(!c.running && !c.working.length && !c.items.some((i) => i.state === 'live' || i.state === 'waiting')); assert.equal(errorOf(c), undefined);
        return c;
      };
      const c = await halt('one', () => ({ say: 'A very long answer '.repeat(50), slow: 5 }), (i) => i.kind === 'text' && i.text.length > 40);
      assert.equal(c.items.at(-1).state, 'stopped');
      await until(() => ai.asked.at(-1).gone); // the service was told too
      await halt('two', () => ({ calls: [{ name: 'execute_luau', input: { studio_id: 'demo', code: 'x' } }, { name: 'list_roblox_studios' }] }), (i) => i.state === 'waiting');
      await halt('three', () => ({ calls: [{ name: 'list_roblox_studios' }] }), (i) => i.tool === 'list_roblox_studios' && i.state === 'live');
      const deep = await halt('four', (q) => ({ calls: [/gave you one task/.test(q.system) ? { name: 'list_roblox_studios' } : { name: 'ask_teammate', input: { name: 'b', task: 'look' } }] }), (i) => i.parent && i.state === 'live');
      assert.equal(deep.items.find((i) => i.kind === 'task').state, 'stopped');
      ai.use(() => ({ say: 'Here again' }));
      assert.equal((await say(id, 'five')).items.at(-1).text, 'Here again'); assert.equal(ai.wrong, '', kind);
    }
  });

  test('steps run out with a last word, long results are shortened, notes can be saved', async () => {
    const studio = fake.studio({ answer: (name) => (name === 'script_read' ? { text: 'START' + 'x'.repeat(200000) + 'END', images: [], error: false } : null) });
    chat.use({ studio });
    agent('solo', { ai: conn.claude.id, studio: 'look', maxTurns: 2, topics: ['VFX'] }); ai.wrong = ''; ai.asked.length = 0;
    ai.use((q) => (/used all 2 steps/.test(q.user) ? { say: 'Half done' } : { calls: [q.steps ? { name: 'save_note', input: { topic: 'VFX', title: 'sparks', text: 'Use 14 sparks.' } } : { name: 'script_read', input: { studio_id: 'demo', target_file: 'A' } }] }));
    const c = await say(fresh('solo'), 'go');
    assert.equal(c.items.at(-1).text, 'Half done'); assert.equal(ai.asked.length, 3); assert.equal(ai.wrong, '');
    const long = ai.asked[1].results[0].text;
    assert.ok(long.length < 61000 && long.startsWith('START') && long.endsWith('END')); assert.match(long, /Hive left out 140008 of 200008/);
    const file = S.read(path.join(S.MEMORY, 'VFX', 'Sparks.md'));
    assert.match(file, /Use 14 sparks/); assert.match(file, /title: Sparks/); assert.match(file, /vfx/);
  });

  test('Studio that is linked later joins the same chat', async () => {
    const studio = fake.studio();
    chat.use({ studio: { ...studio, tools: async () => { throw new S.Fail(503, 'closed', { fix: 'studio' }); } } });
    agent('solo', { ai: conn.claude.id, studio: 'work' }); ai.wrong = '';
    ai.use(() => ({ say: 'A plan' }));
    const id = fresh('solo');
    let c = await say(id, 'go');
    assert.equal(errorOf(c).fix, 'studio'); assert.match(ai.asked.at(-1).system, /Studio is not connected/);
    c = await say(id, 'still'); assert.equal(kinds(c).filter((k) => k === 'error').length, 1);
    chat.use({ studio });
    ai.use((q) => (q.steps ? { say: 'Found it' } : { calls: [{ name: 'list_roblox_studios' }] }));
    c = await say(id, 'now');
    assert.equal(c.items.at(-1).text, 'Found it'); assert.equal(ai.wrong, '');
    c = await say(id, 'and on'); assert.equal(ai.wrong, '');
    chat.use({ studio: { ...studio, call: async () => { throw new S.Fail(503, 'The connection to Studio dropped.', { fix: 'studio' }); } } });
    c = await say(id, 'once more'); assert.equal(errorOf(c).fix, 'studio'); assert.equal(c.items.at(-1).text, 'Found it');
  });

  test('the live line: everything first, then every change', async () => {
    chat.use({ studio: null });
    agent('solo', { ai: conn.claude.id });
    ai.use(() => ({ say: `Live ${NOTE}`, slow: 2 }));
    const id = fresh('solo');
    const server = http.createServer((q, r) => chat.stream['/api/chat/events'](q, r, { id: new URL(q.url, 'http://x').searchParams.get('id') }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}/?id=`;
    assert.equal((await fetch(url + 'nope')).status, 404);
    const got = [], stop = new AbortController();
    const res = await fetch(url + id, { signal: stop.signal });
    const reading = (async () => { let s = ''; const d = new TextDecoder(); for await (const b of res.body) { s += d.decode(b, { stream: true }); let i; while ((i = s.indexOf('\n\n')) >= 0) { const l = s.slice(0, i); s = s.slice(i + 2); if (l.startsWith('data: ')) got.push(JSON.parse(l.slice(6))); } } })().catch(() => {});
    await say(id, 'go');
    await until(() => got.some((m) => m.t === 'status' && m.usage.in > 0 && !m.running));
    assert.ok(got.filter((m) => m.t === 'delta').length > 3);
    assert.equal(got.filter((m) => m.t === 'item' && m.item.kind === 'text').at(-1).item.text, `Live ${NOTE}`);
    const text = got.find((m) => m.t === 'item' && m.item.kind === 'text' && m.item.state === 'live');
    assert.equal(text.item.text + got.filter((m) => m.t === 'delta' && m.id === text.item.id).map((m) => m.text).join(''), `Live ${NOTE}`);
    stop.abort(); await reading; server.close(); server.closeAllConnections();
  });

  test('progress notes show as words, only where the service has them', async () => {
    chat.use({ studio: fake.studio() });
    const script = (q) => (q.steps === 0 ? { update: `Found it. ${NOTE}`, calls: [{ name: 'list_roblox_studios' }] }
      : q.steps === 1 ? { say: 'Short.', update: 'Now the longer note.', calls: [{ name: 'list_roblox_studios' }] }
        : q.steps === 2 ? { update: 'This part of the response was interrupted before it finished.', calls: [{ name: 'list_roblox_studios' }] } : { say: 'end' });
    const words = (c) => c.items.filter((i) => i.kind === 'text').map((i) => i.text);
    const run = async (model, more) => { agent('solo', { ai: conn.claude.id, aiModel: model, studio: 'look', ...more }); ai.wrong = ''; ai.asked.length = 0; ai.use(script); const id = fresh('solo'); await say(id, 'go'); const c = await say(id, 'and'); assert.equal(errorOf(c), undefined); return c; };
    for (const chop of [0, 3]) {
      ai.set({ chop });
      assert.deepEqual(words(await run('claude-opus-5-6')).slice(0, 3), [`Found it. ${NOTE}`, 'Short.\n\nNow the longer note.', 'end']); assert.equal(ai.wrong, '');
    }
    ai.set({ chop: 0 });
    const sent = ai.asked[1].body;
    assert.deepEqual(sent.thinking, { type: 'adaptive', display: 'updates' });
    assert.ok(sent.messages[1].content.some((b) => b.type === 'thinking' && b.thinking === `Found it. ${NOTE}` && b.signature)); // goes back as it came
    assert.equal(ai.asked[1].headers['anthropic-beta'], 'server-side-fallback-2026-07-01,thinking-display-updates-2026-08-18,compact-2026-01-12');
    assert.deepEqual(words(await run('claude-haiku-5-5')), ['Short.', 'end', 'Short.', 'end']);
    assert.ok(!('thinking' in ai.asked[0].body)); assert.equal(ai.asked[0].headers['anthropic-beta'], 'compact-2026-01-12'); assert.equal(ai.asked[0].body.context_management.edits[0].trigger.value, 80000); // before its price goes up

    ai.old = true; // a service that turns the field down
    try {
      const other = await connections.save({ kind: 'claude', name: 'Old one', baseUrl: ai.claude.url, key: KEY });
      const c = await run('claude-sonnet-5-6', { ai: other.id });
      assert.match(ai.wrong, /display/); // asked once with it
      assert.ok(ai.asked.every((q) => !q.body.thinking)); assert.equal(words(c)[0], 'Short.');
      ai.wrong = ''; await say(fresh('solo'), 'go'); assert.equal(ai.wrong, ''); // and it is remembered
      assert.equal(ai.asked.at(-1).headers['anthropic-beta'], 'server-side-fallback-2026-07-01,compact-2026-01-12');
    } finally { ai.old = false; }
  });

  test('a linked place: only that one can be changed', async () => {
    const dir = path.join(ROOT, 'Linked'); S.mkdir(dir); settings.addProject(dir, 'Bay Game');
    S.writeJson(path.join(dir, 'default.project.json'), { name: 'bay' });
    const project = S.hash(dir);
    const pick = (place) => require('../lib/projects').routes.POST['/api/project/place']({ path: dir, place });
    const A = { id: 's1', name: 'Pirate Bay', placeId: '111' }, B = { id: 's2', name: 'Pirate Bay', placeId: '222' }, N = { id: 's3', name: 'Draft', placeId: '' };
    const studio = fake.studio({ places: [A, B, N] });
    chat.use({ studio });
    const luau = (id) => ({ name: 'execute_luau', input: { studio_id: id, code: 'x' } });
    const read = (id) => ({ name: 'script_read', input: { studio_id: id, target_file: 'M' } });
    agent('solo', { ai: conn.claude.id, studio: 'work', team: ids('b') }); agent('b', { ai: conn.openai.id, studio: 'work' });
    const ran = () => studio.calls.filter((c) => c.name === 'execute_luau').map((c) => c.args.studio_id);
    const start = () => POST['/api/chat/new']({ agent: ids('solo')[0], project }).id;
    // One call after one message. Gives what the AI was told, and whether a person was asked.
    const attempt = async (id, call, yes = 'once') => {
      ai.wrong = ''; ai.asked.length = 0; studio.calls.length = 0;
      ai.use((q) => (q.steps ? { say: 'end' } : { calls: [call] }));
      const before = look(id).items.length;
      await POST['/api/chat/send']({ id, text: 'go' });
      const asked = await until(() => look(id).items.slice(before).find((x) => x.state === 'waiting') || !look(id).running);
      if (asked.id) POST['/api/chat/answer']({ id, item: asked.id, allow: yes });
      const c = await done(id);
      assert.equal(ai.wrong, '');
      return { asked: !!asked.id, told: ai.asked.at(-1).results[0].text, items: c.items.slice(before) };
    };

    pick({ name: 'Pirate Bay', placeId: '111' });
    let id = start(), r = await attempt(id, luau('s1')); // by id, though another place has the same name
    assert.ok(r.asked); assert.deepEqual(ran(), ['s1']);
    const sys = ai.asked[0].system;
    assert.match(sys, /This game is the Studio place "Pirate Bay" \(place id 111\)/); assert.match(sys, /only change that place/);
    assert.match(sys, /Rojo project \(default\.project\.json\)/); assert.match(sys, /Tell the developer before/);
    for (const wrong of ['s2', 's3', 'zzz']) {
      r = await attempt(id, luau(wrong));
      assert.ok(!r.asked, wrong); assert.deepEqual(ran(), []); assert.match(r.told, /Hive refused this.*"Pirate Bay" \(place id 111\).*The right one is s1/s);
      assert.equal(r.items.find((i) => i.kind === 'tool').state, 'failed');
    }
    r = await attempt(id, read('s2')); assert.ok(!r.asked && /24 coins/.test(r.told)); // looking is fine
    assert.ok((await attempt(id, luau('s1'), 'chat')).asked);
    assert.match((await attempt(id, luau('s2'))).told, /refused/); assert.deepEqual(ran(), []); // allowed for this chat is not allowed for that place

    // A teammate is held to it too.
    const mate = (q) => /gave you one task/.test(q.system);
    ai.use((q) => (mate(q) ? (q.steps ? { say: q.results[0].text } : { calls: [luau('s2')] }) : q.steps ? { say: 'end' } : { calls: [{ name: 'ask_teammate', input: { name: 'b', task: 'change it' } }] }));
    studio.calls.length = 0;
    assert.match((await say(id, 'team')).items.filter((i) => i.kind === 'task').at(-1).result, /refused/); assert.deepEqual(ran(), []);
    assert.match(ai.asked.find(mate).system, /place id 111.*say so in your report.*Rojo.*put the finished code/s);

    // Closed, or Studio cannot say.
    studio.places = [B];
    r = await attempt(id, luau('s1')); assert.ok(!r.asked); assert.match(r.told, /not open in Studio right now/); assert.match(r.items.find((i) => i.kind === 'error').text, /"Pirate Bay" is not open/);
    const { refresh } = studio; studio.refresh = async () => { throw new Error('silent'); };
    assert.match((await attempt(id, luau('s2'))).told, /refused/); assert.deepEqual(ran(), []); studio.refresh = refresh;
    studio.places = [A];
    // The window shows another place by the time the yes comes.
    id = start(); ai.use((q) => (q.steps ? { say: 'end' } : { calls: [luau('s1')] })); studio.calls.length = 0;
    await POST['/api/chat/send']({ id, text: 'go' });
    const wait = await until(() => look(id).items.find((i) => i.state === 'waiting'));
    studio.places = [{ ...B, id: 's1' }]; POST['/api/chat/answer']({ id, item: wait.id, allow: 'once' }); await done(id);
    assert.deepEqual(ran(), []); assert.match(ai.asked.at(-1).results[0].text, /refused/);

    // By name, while it was never published.
    pick({ name: 'Draft', placeId: 0 }); studio.places = [A, N]; id = start();
    assert.ok((await attempt(id, luau('s3'))).asked); assert.deepEqual(ran(), ['s3']); assert.match(ai.asked[0].system, /"Draft" \(not published\)/);
    assert.match((await attempt(id, luau('s1'))).told, /The right one is s3/);
    studio.places = [N, { ...N, id: 's4' }]; assert.match((await attempt(id, luau('s3'))).told, /2 open places have that name/);
    studio.places = [{ ...N, placeId: '9' }]; assert.match((await attempt(id, luau('s3'))).told, /not open/);

    // Another place, or none, in the middle of a chat.
    studio.places = [A, B, N]; pick({ name: 'Pirate Bay', placeId: 222 });
    assert.match((await attempt(id, luau('s3'))).told, /The right one is s2/); assert.match(ai.asked[0].user, /now linked to the Studio place "Pirate Bay" \(place id 222\)/);
    pick(null);
    r = await attempt(id, luau('s3')); assert.ok(r.asked); assert.deepEqual(ran(), ['s3']); assert.match(ai.asked[0].user, /no longer linked/);
    r = await attempt(id, luau('s1')); assert.ok(r.asked); assert.doesNotMatch(ai.asked[0].user, /Note from Hive/);
    assert.equal(look(id).items.filter((i) => i.kind === 'user').at(-1).text, 'go'); // the note is for the AI only

    // Unlinked while a change waits for its yes: the rule goes at once.
    pick({ name: 'Pirate Bay', placeId: 111 });
    ai.use((q) => (q.steps ? { say: 'end' } : { calls: [luau('s1')] })); studio.calls.length = 0;
    await POST['/api/chat/send']({ id, text: 'go' });
    const open = await until(() => look(id).items.find((i) => i.state === 'waiting'));
    pick(null); POST['/api/chat/answer']({ id, item: open.id, allow: 'once' }); await done(id);
    assert.deepEqual(ran(), ['s1']);

    // Taken out of Hive altogether: what was linked last still counts.
    studio.places = [A, B, N]; pick({ name: 'Pirate Bay', placeId: 111 }); assert.ok((await attempt(id, luau('s1'))).asked);
    settings.removeProject(dir);
    assert.match((await attempt(id, luau('s2'))).told, /refused/);
  });

  const luauIn = (id, code = 'x', more = {}) => ({ name: 'execute_luau', input: { studio_id: id, code, ...more } });
  const waits = (id) => look(id).items.filter((i) => i.state === 'waiting' && !paid(i));

  test('"for this chat" is one tool in one place', async () => {
    const A = { id: 'w1', name: 'My Game', placeId: '111' }, B = { id: 'w2', name: 'Second', placeId: '222' };
    const studio = fake.studio({ places: [A, B] }); chat.use({ studio }); ai.wrong = '';
    const ran = () => studio.calls.filter((c) => c.name === 'execute_luau').map((c) => c.args.studio_id);
    agent('a', { ai: conn.claude.id, studio: 'work' }); agent('b', { ai: conn.claude.id, studio: 'work' }); agent('c', { ai: conn.claude.id, studio: 'work' });
    agent('lead', { ai: conn.claude.id, studio: 'work', team: ids('a', 'b', 'c') });
    ai.use((q) => (/You are lead/.test(q.system) ? (q.steps ? { say: 'ok' } : { calls: [['a', 'w1'], ['b', 'w2'], ['c', 'w1']].map(([name, task]) => ({ name: 'ask_teammate', input: { name, task } })) }) : q.steps ? { say: 'r' } : { calls: [luauIn(q.user)] }));
    const id = fresh('lead');
    await POST['/api/chat/send']({ id, text: 'go' });
    await until(() => waits(id).length === 3);
    assert.deepEqual(waits(id).map((i) => [i.label, i.place]).sort(), [['Runs code in "My Game"', 'My Game'], ['Runs code in "My Game"', 'My Game'], ['Runs code in "Second"', 'Second']]);
    POST['/api/chat/answer']({ id, item: waits(id).find((i) => i.place === 'My Game').id, allow: 'chat' });
    assert.deepEqual(waits(id).map((i) => i.place), ['Second']); // the other question about the same place is answered, this one is not
    POST['/api/chat/answer']({ id, item: waits(id)[0].id, allow: 'no' }); await done(id);
    assert.deepEqual(ran(), ['w1', 'w1']);

    // Gives the question that came, or false when nobody was asked.
    const attempt = async (call) => {
      studio.calls.length = 0; ai.use((q) => (q.steps ? { say: 'end' } : { calls: [call] }));
      await POST['/api/chat/send']({ id, text: 'go' });
      const asked = await until(() => waits(id)[0] || (!look(id).running && 'none'));
      if (asked.id) POST['/api/chat/answer']({ id, item: asked.id, allow: 'no' });
      await done(id);
      return { asked: asked.label || false, told: ai.asked.at(-1).results[0].text };
    };
    assert.equal((await attempt(luauIn('w1'))).asked, false); assert.deepEqual(ran(), ['w1']);
    assert.equal((await attempt(luauIn('w2'))).asked, 'Runs code in "Second"');
    studio.places = [{ ...B, id: 'w1' }]; assert.equal((await attempt(luauIn('w1'))).asked, 'Runs code in "Second"'); // the same window, another place
    studio.places = [A, { ...A, id: 'w3', placeId: '333' }]; assert.equal((await attempt(luauIn('w3'))).asked, 'Runs code in "My Game" (place id 333)');
    // No place, no change.
    for (const [places, re] of [[[], /cannot see any open place/], [[B], /belongs to no open place.*w2 is "Second"/s], [[{ id: 'w1', name: 'Studio without a place', placeId: '' }], /cannot tell which place/], [[{ id: 'w1', name: 'P', placeId: '' }, { id: 'w5', name: 'P', placeId: '' }], /More than one open place/]]) {
      studio.places = places;
      const r = await attempt(luauIn('w1')); assert.equal(r.asked, false); assert.match(r.told, /Hive refused this/); assert.match(r.told, re); assert.deepEqual(ran(), []);
    }
    // What an older Hive saved allowed a tool everywhere. That does not count any more.
    const file = path.join(S.DATA, 'chats', `${id}.json`), old = JSON.parse(S.read(file)); old.id = 'cccccccccccc'; old.allow = ['execute_luau'];
    S.writeJson(path.join(S.DATA, 'chats', 'cccccccccccc.json'), old); studio.places = [A];
    ai.use((q) => (q.steps ? { say: 'end' } : { calls: [luauIn('w1')] }));
    await POST['/api/chat/send']({ id: 'cccccccccccc', text: 'go' }); assert.ok(await answer('cccccccccccc', 'no')); await done('cccccccccccc');
    assert.equal(ai.wrong, '');
  });

  test('a change that waited in line is checked again right before it is sent', async () => {
    const FILE = path.join(ROOT, 'fake-studio.json'), show = (...studios) => fs.writeFileSync(FILE, JSON.stringify({ studios }));
    const log = () => fs.readFileSync(FILE + '.log', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const real = require('../lib/studio'); real.close();
    process.env.FAKE_STUDIO = FILE; chat.use({ studio: real }); ai.wrong = '';
    const dir = path.join(ROOT, 'Queue'); S.mkdir(dir); settings.addProject(dir, 'Queue');
    const pick = (place) => require('../lib/projects').routes.POST['/api/project/place']({ path: dir, place });
    const A = { id: 'w1', name: 'My Game', placeId: 111 }, B = { id: 'w1', name: 'OTHER', placeId: 999 };
    const seat = { ai: conn.claude.id, studio: 'work' };
    ai.use((q) => (/You are lead/.test(q.system) ? (q.steps ? { say: 'ok' } : { calls: ['a', 'b'].map((name) => ({ name: 'ask_teammate', input: { name, task: name } })) })
      : q.steps ? { say: q.results[0].text } : { calls: [luauIn('w1', q.user, { tag: q.user, slow: q.user === 'a' ? 700 : 20 })] }));
    try {
      const cases = [
        ['none', () => show(B), /shows "OTHER" now/], ['linked', () => show(B), /only that place may be changed/], ['linked', () => pick({ name: 'OTHER', placeId: 999 }), /only that place may be changed/],
        ['none', () => { crew.b.studio = 'look'; }, /not change anything/], ['none', () => { crew.b.studio = 'off'; }, /turned your access to Studio off/], ['none', () => show(), /cannot see any open place/], ['none', () => {}, /^slow b/],
      ];
      real._.cfg.settle = 0;
      for (const [mode, meanwhile, re] of cases) {
        show(A); pick(mode === 'linked' ? { name: 'My Game', placeId: 111 } : null); agent('a', seat); agent('b', seat); agent('lead', { ...seat, team: ids('a', 'b') });
        fs.rmSync(FILE + '.log', { force: true });
        const { id } = POST['/api/chat/new']({ agent: ids('lead')[0], project: S.hash(dir) });
        await POST['/api/chat/send']({ id, text: 'go' });
        await until(() => waits(id).length === 2);
        const press = (by) => POST['/api/chat/answer']({ id, item: waits(id).find((i) => i.by === by).id, allow: 'once' });
        press('a'); await until(() => log().some((x) => x.begin === 'a')); press('b'); await nap(60); meanwhile();
        const c = await done(id);
        assert.match(c.items.find((i) => i.kind === 'task' && i.to === 'b').result, re);
        const fine = re.source.startsWith('^');
        assert.deepEqual(log().filter((x) => x.begin).map((x) => x.begin), fine ? ['a', 'b'] : ['a'], String(re));
        const row = c.items.find((i) => i.kind === 'tool' && i.by === 'b'); assert.equal(row.state, fine ? 'done' : 'failed'); if (!fine) assert.match(row.label, /^Stopped by Hive, /);
      }
      assert.equal(ai.wrong, '');
    } finally { real.close(); delete process.env.FAKE_STUDIO; settings.removeProject(dir); }
  });

  test('less access to Studio counts at once', async () => {
    const studio = fake.studio(); chat.use({ studio }); ai.wrong = '';
    const read = { name: 'script_read', input: { studio_id: 'demo', target_file: 'M' } };
    agent('solo', { ai: conn.claude.id, studio: 'work' });
    ai.use(() => ({ say: 'hi' })); const id = fresh('solo'); await say(id, 'first');
    const attempt = async (...calls) => { studio.calls.length = 0; ai.use((q) => (q.steps ? { say: 'end' } : { calls })); const c = await say(id, 'go'); return [ai.asked.at(-1).results.map((r) => (/refused/.test(r.text) ? 'no' : 'yes')).join(), studio.calls.length, c.items.filter((i) => i.kind === 'ask').length]; };
    crew.solo.studio = 'look'; assert.deepEqual(await attempt(read, luauIn('demo')), ['yes,no', 1, 0]);
    crew.solo.studio = 'off'; assert.deepEqual(await attempt(read, luauIn('demo')), ['no,no', 0, 0]);
    const was = crew.solo; delete crew.solo; assert.deepEqual(await attempt(read, luauIn('demo')), ['no,no', 0, 0]); crew.solo = was;
    // Taken away while the question is open.
    crew.solo.studio = 'work'; studio.calls.length = 0;
    await POST['/api/chat/send']({ id, text: 'go' }); await until(() => waits(id).length); crew.solo.studio = 'look'; await answer(id, 'once'); await done(id);
    assert.equal(studio.calls.filter((c) => c.name === 'execute_luau').length, 0); assert.equal(ai.wrong, '');
  });

  const goOn = (id) => until(() => waits(id).find((i) => i.tool === 'go_on'), 15000);
  const press = (id, i, allow) => POST['/api/chat/answer']({ id, item: i.id, allow });
  test('at a limit everybody waits for one yes', async () => {
    chat.use({ studio: null }); ai.wrong = ''; ai.asked.length = 0;
    const names = ['a', 'b', 'c', 'd', 'e'];
    for (const n of names) agent(n, { ai: conn.claude.id, team: ids(...names) });
    let calls = 0;
    ai.use((q) => { calls++; const t = q.tools.find((x) => x.name === 'ask_teammate'); return t ? { calls: t.schema.properties.name.enum.map((name) => ({ name: 'ask_teammate', input: { name, task: 'again' } })) } : { say: 'ok' }; });
    const id = fresh('a'); await POST['/api/chat/send']({ id, text: 'go' });
    const jobs = (c) => c.items.filter((i) => i.kind === 'task').length;
    let i = await goOn(id);
    assert.deepEqual([i.label, i.always, i.by, i.parent, i.detail], ['Your team has handed out 60 jobs for this message. Go on?', true, 'a', null, undefined]);
    assert.throws(() => press(id, i, 'chat'), /every time/); assert.equal(jobs(look(id)), 60); assert.deepEqual(chat.state().waiting, [id]);
    for (let n = 120; !/AI requests/.test(i.label); n += 60) { press(id, i, 'once'); i = await goOn(id); if (/jobs/.test(i.label)) { assert.equal(jobs(look(id)), n); assert.ok(calls <= 300); } }
    if (calls < 300) await until(() => calls === 300);
    assert.equal(i.label, 'Your team has used 300 AI requests for this message. Go on?');
    await nap(150); assert.equal(calls, 300); // nobody asks anything while the question is open
    const t = Date.now(); await POST['/api/chat/stop']({ id }); assert.ok(Date.now() - t < 500);
    let c = look(id); assert.ok(!c.running && !c.items.some((x) => x.state === 'live' || x.state === 'waiting')); assert.equal(errorOf(c), undefined);
    ai.use(() => ({ say: 'On it' })); c = await say(id, 'go on'); assert.equal(c.items.at(-1).text, 'On it'); assert.equal(ai.wrong, '');

    // Honest long work: eight teammates with 40 requests each all get done after a yes.
    const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => 'h' + n);
    for (const n of eight) agent(n, { ai: conn.claude.id, studio: 'look' });
    agent('lead', { ai: conn.claude.id, team: ids(...eight) }); chat.use({ studio: fake.studio() }); calls = 0;
    ai.use((q) => { calls++; return /You are lead/.test(q.system) ? (q.steps ? { say: 'All eight are done' } : { calls: eight.map((name) => ({ name: 'ask_teammate', input: { name, task: 'x' } })) }) : q.steps < 39 ? { calls: [{ name: 'list_roblox_studios' }] } : { say: 'done' }; });
    const long = fresh('lead'); await POST['/api/chat/send']({ id: long, text: 'go' });
    i = await goOn(long); await until(() => calls >= 300); await nap(150); assert.equal(calls, 300); press(long, i, 'once'); c = await done(long);
    assert.equal(calls, 322); assert.equal(c.items.filter((x) => x.kind === 'task' && x.state === 'done').length, 8); assert.equal(c.items.at(-1).text, 'All eight are done'); assert.equal(c.items.filter((x) => x.kind === 'ask' && !paid(x)).length, 1);
  });

  test('a no at the limit: the lead sums up without tools', async () => {
    const studio = fake.studio(); chat.use({ studio });
    for (const kind of ['claude', 'openai', 'gemini']) {
      agent('b', { ai: conn.claude.id, studio: 'work' }); agent('c', { ai: conn.openai.id, studio: 'look', maxTurns: 500 }); agent('a', { ai: conn[kind].id, team: ids('b', 'c') });
      let calls = 0; ai.wrong = ''; ai.asked.length = 0;
      ai.use((q) => { calls++; return /You are a,/.test(q.system) ? (q.mute ? { say: 'Half of it is done' } : { calls: ['b', 'c'].map((name) => ({ name: 'ask_teammate', input: { name, task: 'x' } })) }) : /You are b,/.test(q.system) ? { calls: [luauIn('demo')] } : calls % 50 === 0 ? { status: 529, error: { type: 'overloaded_error', message: 'x' } } : { calls: [{ name: 'list_roblox_studios' }] }; });
      const id = fresh('a'); await POST['/api/chat/send']({ id, text: 'go' });
      const i = await goOn(id); await until(() => calls >= 300); await nap(150); assert.equal(calls, 300); // tries after a failure count too
      press(id, i, 'no'); let c = await done(id);
      assert.equal(calls, 301); assert.equal(ai.wrong, '');
      const last = ai.asked.at(-1); assert.ok(last.mute); assert.match(last.user, /chose to stop here.*what is done, what is not/); assert.deepEqual(last.body.tools, ai.asked[0].body.tools);
      assert.deepEqual(c.items.slice(-2).map((x) => [x.kind, x.text]), [['text', 'Half of it is done'], ['error', 'Stopped here, as you chose. Send "go on" to continue.']]);
      assert.equal(c.items.filter((x) => x.kind === 'error').length, 1); assert.deepEqual(c.items.filter((x) => x.kind === 'ask' && !paid(x)).map((x) => x.state).sort(), ['no', 'stopped']); // only the one the person answered says no assert.equal(studio.calls.filter((x) => x.name === 'execute_luau').length, 0);
      assert.ok(c.items.filter((x) => x.kind === 'task').every((x) => x.state === 'failed' && /developer chose to stop/.test(x.result)));
      ai.use(() => ({ say: 'On it' })); c = await say(id, 'go on'); assert.equal(c.items.at(-1).text, 'On it'); assert.equal(ai.wrong, '');
    }
    // A server that does not know how to keep tools away gets the same request without that field.
    agent('a', { ai: conn.custom.id, team: ids('c') }); let turned = 0;
    ai.use((q) => (/You are a,/.test(q.system) ? (q.mute ? (turned++, { status: 400, error: { message: 'unknown field tool_choice' } }) : /chose to stop/.test(q.user) ? { say: 'Summed up' } : { calls: [{ name: 'ask_teammate', input: { name: 'c', task: 'x' } }] }) : { calls: [{ name: 'list_roblox_studios' }] }));
    const id = fresh('a'); await POST['/api/chat/send']({ id, text: 'go' }); press(id, await goOn(id), 'no');
    assert.equal((await done(id)).items.at(-2).text, 'Summed up'); assert.equal(turned, 1);
  });

  test('nothing hidden in the words a person decides on', async () => {
    const bad = '\u202E\u2066\u200B\u200D\uFEFF\u0007\u0000\u00AD\u{E0041}\u3164\u061C', clean = (v) => assert.ok(!/(?! )[\p{Cc}\p{Cf}\u3164]/u.test(v), JSON.stringify(v));
    const studio = fake.studio({ places: [{ id: 'w1', name: `My ${bad}Game`, placeId: '1' }, { id: 'w2', name: 'My Game', placeId: '2' }] }); chat.use({ studio }); ai.wrong = '';
    agent('solo', { ai: conn.claude.id, studio: 'work' });
    const code = `print("${bad.slice(0, 2)}")`;
    ai.use((q) => (q.steps ? { say: 'end' } : { calls: [{ name: 'execute_luau', input: { studio_id: 'w1', code, hive_purpose: `Only ${bad}\n looks${bad}` } }, { name: 'script_search', input: { studio_id: 'w1', query: `Co${bad}ins` } }] }));
    const id = fresh('solo'); await POST['/api/chat/send']({ id, text: 'go' });
    const i = await answer(id, 'once'); const c = await done(id);
    assert.deepEqual([i.why, i.label, i.place], ['Only looks', 'Runs code in "My Game" (place id 1)', 'My Game']); // two that look the same are told apart
    assert.equal(i.detail, code); // the code is shown as it is
    assert.equal(c.items.find((x) => x.tool === 'script_search').label, 'Looks for scripts named Coins'); for (const x of c.items) clean(x.label || '');
    studio.places = [{ id: 'w1', name: bad, placeId: '' }]; ai.use((q) => (q.steps ? { say: 'end' } : { calls: [luauIn('w1')] }));
    await say(id, 'go'); assert.match(ai.asked.at(-1).results[0].text, /cannot tell which place/);
  });

  test('a place can be opened when none is open yet', async () => {
    const start = { id: 'w1', name: 'Studio without a place', placeId: '' }, studio = fake.studio({ places: [start] }); chat.use({ studio });
    const dir = path.join(ROOT, 'Opens'); S.mkdir(dir); settings.addProject(dir, 'Opens');
    const pick = (place) => require('../lib/projects').routes.POST['/api/project/place']({ path: dir, place });
    agent('solo', { ai: conn.claude.id, studio: 'work' }); ai.wrong = '';
    const attempt = async (input, project = '') => {
      const { id } = POST['/api/chat/new']({ agent: ids('solo')[0], project }); studio.calls.length = 0;
      ai.use((q) => (q.steps ? { say: 'end' } : { calls: [{ name: 'open_place', input: { studio_id: 'w1', ...input } }] }));
      await POST['/api/chat/send']({ id, text: 'go' });
      const i = await until(() => waits(id)[0] || (!look(id).running && 'none'));
      if (i.id) { assert.ok(i.always); assert.throws(() => press(id, i, 'chat'), /every time/); press(id, i, 'once'); }
      await done(id); return [i.label || 'not asked', studio.calls.length, ai.asked.at(-1).results[0].text];
    };
    assert.deepEqual((await attempt({ place_id: 77 })).slice(0, 2), ['Opens place id 77 in Studio', 1]);
    assert.deepEqual((await attempt({ file_path: 'C:\\Games\\Tower.rbxl' })).slice(0, 2), ['Opens "Tower.rbxl" in Studio', 1]);
    studio.places = []; assert.deepEqual((await attempt({ place_id: 77 })).slice(0, 2), ['Opens place id 77 in Studio', 1]);
    studio.places = [start];
    for (const wrong of [{}, { place_id: 7, file_path: 'C:\\a.rbxl' }, { place_id: 7, studio_id: 'zzz' }]) { const r = await attempt(wrong); assert.equal(r[0], 'not asked'); assert.equal(r[1], 0); assert.match(r[2], /refused/); }
    const project = S.hash(dir); pick({ name: 'Bay', placeId: 111 });
    assert.deepEqual((await attempt({ place_id: 111 }, project)).slice(0, 2), ['Opens "Bay" in Studio', 1]);
    for (const wrong of [{ place_id: 112 }, { file_path: 'C:\\Bay.rbxl' }]) { const r = await attempt(wrong, project); assert.equal(r[0], 'not asked'); assert.match(r[2], /only that place may be opened/); }
    pick({ name: 'Draft', placeId: 0 });
    assert.equal((await attempt({ file_path: 'C:\\x\\draft.rbxl' }, project))[0], 'Opens "draft.rbxl" in Studio'); assert.equal((await attempt({ file_path: 'C:\\x\\other.rbxl' }, project))[0], 'not asked'); assert.equal((await attempt({ place_id: 5 }, project))[0], 'not asked');
    // Everything else still needs an open place.
    const id = fresh('solo'); ai.use((q) => (q.steps ? { say: 'end' } : { calls: [luauIn('w1')] })); studio.calls.length = 0; const c = await say(id, 'go');
    assert.ok(!kinds(c).includes('ask')); assert.equal(studio.calls.length, 0); assert.match(ai.asked.at(-1).results[0].text, /open_place/); assert.equal(ai.wrong, '');
    settings.removeProject(dir);
  });

  test('an agent that was moved: its old chat says so', async () => {
    const agents = require('../lib/agents'), brief = (id) => { const a = crew[id.split(':')[2]]; if (!a) throw new S.Fail(404, 'That agent is not there any more.'); return a; };
    const dir = path.join(ROOT, 'Moved'); S.mkdir(dir); settings.addProject(dir, 'Moved');
    const studio = fake.studio(); chat.use({ studio, brief: agents.brief }); ai.wrong = '';
    try {
      const made = agents.save({ scope: 'global', name: 'mover', description: 'x', body: 'You move.', ai: conn.claude.id, studio: 'work' });
      const { id } = POST['/api/chat/new']({ agent: made.id });
      ai.use(() => ({ say: 'hi' })); await say(id, 'first');
      agents.copyTo(made.id, S.hash(dir), true);
      ai.use((q) => (q.steps ? { say: 'end' } : { calls: [luauIn('demo'), { name: 'list_roblox_studios' }] }));
      const c = await say(id, 'go'), e = c.items.filter((i) => i.kind === 'error');
      assert.equal(studio.calls.length, 0); assert.equal(e.length, 1); assert.match(e[0].text, /mover .*probably moved to another game.*Start a new chat/); assert.equal(e[0].fix, 'new');
      for (const r of ai.asked.at(-1).results) { assert.match(r.text, /start a new chat/); assert.doesNotMatch(r.text, /turned your access/); }
    } finally { chat.use({ brief }); settings.removeProject(dir); }
  });

  test('a damaged chat says so and can be deleted', async () => {
    chat.use({ studio: null }); agent('solo', { ai: conn.claude.id }); ai.use(() => ({ say: 'ok' }));
    const id = fresh('solo'); await say(id, 'go');
    const dir = path.join(S.DATA, 'chats'), good = S.read(path.join(dir, `${id}.json`)), index = path.join(dir, 'index.json'), kept = S.read(index);
    const from = require.resolve('../lib/chat'), first = require.cache[from];
    try {
      let n = 0;
      for (const text of [good.slice(0, good.length / 2), '', 'null', '{}', good.replace('"items":[', '"items":[null,')]) for (const listed of [true, false]) {
        const bad = `dddddddddd${String(n++).padStart(2, '0')}`;
        fs.writeFileSync(path.join(dir, `${bad}.json`), text.replaceAll(id, bad)); S.mkdir(path.join(dir, bad)); fs.writeFileSync(path.join(dir, bad, 'x'), 'x');
        if (listed) S.writeJson(index, [...JSON.parse(kept), { id: bad, title: 'Broken', agent: 'global:a:solo', when: 1, running: n % 4 === 1 }]);
        delete require.cache[from]; const { GET: G, POST: O } = require('../lib/chat').routes; // as after a start
        const row = G['/api/chats']().find((h) => h.id === bad);
        assert.deepEqual([row.title, row.running], [listed ? 'Broken' : 'Damaged chat', false]);
        assert.throws(() => G['/api/chat']({ id: bad }), (e) => e instanceof S.Fail && /file of this chat is damaged/.test(e.message));
        await assert.rejects(O['/api/chat/send']({ id: bad, text: 'x' }), /damaged/);
        await O['/api/chat/delete']({ id: bad });
        assert.ok(!G['/api/chats']().some((h) => h.id === bad)); assert.ok(!fs.existsSync(path.join(dir, `${bad}.json`)) && !fs.existsSync(path.join(dir, bad)));
        await assert.rejects(O['/api/chat/delete']({ id: bad }), /not there any more/);
      }
    } finally { require.cache[from] = first; }
    await assert.rejects(POST['/api/chat/delete']({ id: '../../settings' }), /not there/);
  });

  test('titles, renaming, deleting and projects', async () => {
    const dir = path.join(ROOT, 'Game'); S.mkdir(dir); settings.addProject(dir, 'Pet Game');
    agent('solo', { ai: conn.claude.id }); ai.use(() => ({ say: 'ok' }));
    const { id } = POST['/api/chat/new']({ agent: ids('solo')[0], project: S.hash(dir) });
    let c = await say(id, 'Make   a shop\nwith pets');
    assert.deepEqual([c.title, c.project, c.agentName], ['Make a shop with pets', S.hash(dir), 'solo']);
    assert.match(ai.asked.at(-1).system, /The project is "Pet Game"/); assert.ok(!ai.asked.at(-1).system.includes(ROOT));
    POST['/api/chat/rename']({ id, title: 'Shop' });
    assert.equal(GET['/api/chats']().find((h) => h.id === id).title, 'Shop');
    await POST['/api/chat/delete']({ id });
    assert.throws(() => look(id), /not there any more/); assert.ok(!GET['/api/chats']().some((h) => h.id === id));
    assert.throws(() => look('../../settings'), /not there/);
    c = await say(fresh('solo'), `my key is ${KEY} ok`);
    assert.equal(c.items[0].text, 'my key is [key hidden] ok');
  });

  test('a restart: what was running shows as stopped and can go on', async () => {
    ai.use(() => ({ say: 'Once upon a time there was a bee. '.repeat(400), slow: 20 }));
    const home = path.join(ROOT, 'second');
    S.mkdir(path.join(home, 'Hive', 'data'));
    fs.copyFileSync(path.join(S.DATA, 'connections.json'), path.join(home, 'Hive', 'data', 'connections.json'));
    for (const f of ['data/keychain.txt', 'fake-keychain.json']) if (S.exists(path.join(S.HOME, f))) fs.copyFileSync(path.join(S.HOME, f), path.join(home, 'Hive', f)); // where the key is locked with a master key
    const kid = spawn(process.execPath, [__filename], { env: { ...process.env, HIVE_CHAT_CHILD: home }, stdio: ['ignore', 'pipe', 'inherit'] });
    const id = await new Promise((ok, no) => { kid.stdout.once('data', (d) => ok(String(d))); kid.once('exit', () => no(new Error('the second engine ended'))); });
    kid.kill('SIGKILL'); await new Promise((r) => (kid.exitCode === null && !kid.signalCode ? kid.once('exit', r) : r()));
    const saved = path.join(home, 'Hive', 'data', 'chats', `${id}.json`);
    assert.equal(JSON.parse(S.read(saved)).running, true);

    // This engine finds that chat, as it would after a start.
    fs.copyFileSync(saved, path.join(S.DATA, 'chats', `${id}.json`));
    agent('kid');
    const c = look(id);
    assert.ok(!c.running); assert.equal(c.items.at(-1).state, 'stopped'); assert.ok(c.items.at(-1).text.length > 20);
    assert.equal(JSON.parse(S.read(path.join(S.DATA, 'chats', `${id}.json`))).running, false);
    ai.wrong = ''; ai.use((q) => ({ say: `Going on after ${q.user}` }));
    assert.equal((await say(id, 'that')).items.at(-1).text, 'Going on after that'); assert.equal(ai.wrong, '');

    // Killed while a tool was running: the open call gets an answer first.
    const raw = JSON.parse(S.read(path.join(S.DATA, 'chats', `${id}.json`)));
    raw.id = 'abcdefabcdef'; raw.running = true;
    raw.items.push({ id: 'x1', kind: 'tool', by: 'kid', parent: null, label: 'x', state: 'live' }, { id: 'x2', kind: 'ask', by: 'kid', parent: null, label: 'x', state: 'waiting' });
    raw.lead.history.push({ role: 'user', content: [{ type: 'text', text: 'do' }] }, { role: 'assistant', content: [{ type: 'tool_use', id: 't9', name: 'execute_luau', input: { run: 1, views: 2 } }] });
    S.writeJson(path.join(S.DATA, 'chats', 'abcdefabcdef.json'), raw);
    const cut = await say('abcdefabcdef', 'go');
    assert.equal(ai.wrong, ''); assert.equal(errorOf(cut), undefined);
    assert.deepEqual(cut.items.filter((i) => /^x\d$/.test(i.id)).map((i) => i.state), ['stopped', 'stopped']);
    assert.match(JSON.stringify(ai.asked.at(-1).body), /Hive was closed before this was done/);
    assert.match(S.read(path.join(S.DATA, 'chats', 'abcdefabcdef.json')), /"run":1,"views":2/);
  });

  test('pictures are kept beside the chat and come back', async () => {
    const big = Buffer.alloc(9000, 7).toString('base64');
    chat.use({ studio: fake.studio({ answer: (n) => (n === 'screen_capture' ? { text: '', images: [{ mime: 'image/png', data: big }], error: false } : null) }) });
    agent('solo', { ai: conn.openai.id, studio: 'look' });
    ai.use((q) => (q.steps ? { say: 'seen' } : { calls: [{ name: 'screen_capture', input: { studio_id: 'demo' } }] }));
    const id = fresh('solo'); await say(id, 'go');
    const file = path.join(S.DATA, 'chats', `${id}.json`);
    assert.ok(!S.read(file).includes(big)); assert.equal(fs.readdirSync(path.join(S.DATA, 'chats', id)).length, 1);
    const twin = JSON.parse(S.read(file)); twin.id = 'aaaaaaaaaaaa'; S.writeJson(path.join(S.DATA, 'chats', 'aaaaaaaaaaaa.json'), twin);
    fs.cpSync(path.join(S.DATA, 'chats', id), path.join(S.DATA, 'chats', 'aaaaaaaaaaaa'), { recursive: true });
    assert.equal(look('aaaaaaaaaaaa').items.find((i) => i.images).images[0].data, big);
    await say('aaaaaaaaaaaa', 'more');
    assert.ok(JSON.stringify(ai.asked.at(-1).body).includes(`data:image/png;base64,${big}`));
  });

  test('the key is nowhere in the data folder', () => {
    const forms = [KEY, KEY.split('').reverse().join(''), 'poor-key-123456', 'bad-key-123456'].flatMap((k) => [Buffer.from(k), Buffer.from(k, 'utf16le'), Buffer.from(Buffer.from(k).toString('base64').slice(0, -4)), Buffer.from(Buffer.from(k).toString('hex'))]);
    const files = fs.readdirSync(ROOT, { recursive: true }).map((f) => path.join(ROOT, f)).filter((f) => fs.statSync(f).isFile());
    assert.ok(files.length > 50);
    for (const f of files) { const b = fs.readFileSync(f); for (const x of forms) assert.equal(b.indexOf(x), -1, f); }
    assert.ok(files.some((f) => f.endsWith('connections.json') && S.read(f).includes('"secret": "')));
  });
}
