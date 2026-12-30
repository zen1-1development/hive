'use strict';
// One test for each problem found in the independent review.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-review-'));
const USER = path.join(ROOT, 'user');
const HOME = path.join(ROOT, 'Hive');
const AGENTS = path.join(USER, '.claude', 'agents');
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const text = (f) => fs.readFileSync(f, 'utf8');
let child, port;

function call(method, url, body) {
  return new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, timeout: 5000, headers: method === 'POST' ? { 'x-hive': '1', 'content-type': 'application/json' } : {} }, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; });
      res.on('end', () => ok({ status: res.statusCode, data: JSON.parse(s) }));
    });
    req.on('timeout', () => req.destroy(new Error('no answer')));
    req.on('error', no);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const get = async (u) => good(await call('GET', u));
const post = async (u, b) => good(await call('POST', u, b));
const refused = async (u, b) => { const r = await call('POST', u, b); assert.equal(r.status, 400, JSON.stringify(r.data)); return r.data; };
const state = () => get('/api/state');
const open = async (name) => get('/api/agent?id=' + (await state()).agents.find((a) => a.name === name).id);

const ODD = '---\nname: odd\ndescription: Odd one\n# keep me\nmodel: us.anthropic.claude-opus-4-1-20250805-v1:0\ntools: []\npermissionMode: delegate\ncolor: magenta\n# about the hooks\nhooks:\n  Stop: []\n---\n\nBody.\n';

test.before(async () => {
  put(path.join(AGENTS, 'odd.md'), ODD);
  put(path.join(AGENTS, 'wide.md'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('---\nname: wide\ndescription: UTF-16\n---\nHi\n', 'utf16le')]));
  put(path.join(AGENTS, 'Up.MD'), '---\nname: up\ndescription: Capital ending\n---\nUp\n');
  put(path.join(HOME, 'memory', '_topics.json'), JSON.stringify({ VFX: { about: 'Effects', icon: 'spark', color: 'orange', tags: ['vfx'] }, UI: { about: 'Windows', icon: 'window', color: 'cyan', tags: ['ui'] } }));
  put(path.join(HOME, 'memory', 'VFX', 'Old.md'), Buffer.from('---\ntitle: Old\n---\ncaf\xe9 5\xb0\n', 'latin1'));
  put(path.join(HOME, 'memory', 'UI', 'One.md'), '# One\n');
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--stay'], { env: { ...process.env, HIVE_USER: USER, HIVE_HOME: HOME, HIVE_DRY: '1', PORT: '48951' }, stdio: ['ignore', 'pipe', 'inherit'] });
  port = await new Promise((ok, no) => { let s = ''; child.stdout.on('data', (d) => { s += d; const m = /127\.0\.0\.1:(\d+)/.exec(s); if (m) ok(Number(m[1])); }); child.on('exit', () => no(new Error('server stopped'))); });
});
test.after(() => { child.kill(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('settings Hive does not recognise stay in the file', async () => {
  const a = await open('odd');
  assert.equal(a.noTools, true);
  let b = await post('/api/agent/save', { ...a, body: 'New body.' });
  assert.equal(text(a.file), ODD.replace('Body.', 'New body.'));
  b = await post('/api/agent/save', { ...b, description: 'Changed' });
  assert.equal(text(a.file), ODD.replace('Body.', 'New body.').replace('Odd one', 'Changed'));
  assert.equal((await refused('/api/agent/save', { ...b, model: 'not a model!' })).field, 'model');
  b = await post('/api/agent/save', { ...b, model: 'eu.anthropic.x/y@1:0' });
  assert.equal(b.model, 'eu.anthropic.x/y@1:0');
});

test('an agent without tools is told it cannot write', async () => {
  const a = await post('/api/agent/save', { ...(await open('odd')), topics: ['VFX'] });
  assert.ok(a.raw.includes('You cannot write files'));
  await post('/api/agent/save', { ...a, topics: [] });
});

test('a renamed topic keeps its agents, awake and paused', async () => {
  const made = await post('/api/agent/save', { scope: 'global', name: 'fx', description: 'x', topics: ['VFX', 'UI'], body: 'Hello $& there' });
  const nap = await post('/api/agent/save', { scope: 'global', name: 'nap', description: 'x', topics: ['VFX'], body: 'Zzz' });
  await post('/api/agent/pause', { id: nap.id, paused: true });
  await post('/api/topic/save', { old: 'VFX', name: 'Effects', about: 'Effects', icon: 'spark', color: 'orange', tags: ['vfx'] });
  const a = await open('fx');
  assert.deepEqual([...a.topics].sort(), ['Effects', 'UI']);
  assert.ok(a.raw.includes(path.join(HOME, 'memory', 'Effects')) && !a.raw.includes(path.join(HOME, 'memory', 'VFX')));
  assert.equal(a.body, 'Hello $& there');
  assert.equal(made.id, a.id);
  assert.deepEqual((await open('nap')).topics, ['Effects']);
});

test('files in another encoding are never written back', async () => {
  const wide = await open('wide');
  assert.equal(wide.description, 'UTF-16');
  assert.match(wide.problems[0], /encoding/);
  const before = fs.readFileSync(wide.file);
  await refused('/api/agent/save', { ...wide, body: 'x' });
  await refused('/api/agent/copy', { id: wide.id, scope: 'global' });
  assert.ok(before.equals(fs.readFileSync(wide.file)));

  const n = (await state()).notes.find((x) => x.title === 'Old');
  const bytes = fs.readFileSync(n.file);
  assert.ok(n.excerpt.includes('caf\u00e9 5\u00b0'));
  await refused('/api/note/pin', { id: n.id, on: true });
  assert.ok(bytes.equals(fs.readFileSync(n.file)));
});

test('the topic list survives a BOM, and an unreadable one is set aside', async () => {
  const f = path.join(HOME, 'memory', '_topics.json');
  fs.writeFileSync(f, '\uFEFF' + text(f));
  await post('/api/topic/save', { old: 'UI', name: 'UI', about: 'New words', icon: 'window', color: 'cyan', tags: [] });
  assert.equal((await state()).topics.find((t) => t.name === 'Effects').about, 'Effects');
  fs.writeFileSync(f, '{ broken');
  await post('/api/topic/save', { old: 'UI', name: 'UI', about: 'Again', icon: 'window', color: 'cyan', tags: [] });
  const kept = fs.readdirSync(path.dirname(f)).find((x) => x.startsWith('_topics unreadable'));
  assert.equal(text(path.join(path.dirname(f), kept)), '{ broken');
});

test('deleting a topic never takes hidden files with it', async () => {
  await post('/api/topic/save', { name: 'Tmp' });
  const secret = path.join(HOME, 'memory', 'Tmp', '.obsidian', 'x.json');
  put(secret, '1');
  await refused('/api/topic/delete', { name: 'Tmp' });
  assert.ok(fs.existsSync(secret));
});

test('restoring with a capital .MD works, and never makes twins', async () => {
  const up = await open('up');
  const { trash } = await post('/api/agent/delete', { id: up.id });
  const again = await post('/api/agent/save', { scope: 'global', name: 'up', description: 'Second' });
  await refused('/api/restore', { id: trash });
  await post('/api/agent/save', { ...again, name: 'other' });
  // 'other' still lives in up.md, so the restored file needs a new name
  await post('/api/restore', { id: trash });
  assert.equal((await state()).agents.filter((a) => a.name === 'up' && a.description === 'Capital ending').length, 1);
});

test('two launches at once share one engine', async () => {
  const home = path.join(ROOT, 'twice');
  const env = { ...process.env, HIVE_USER: path.join(ROOT, 'u2'), HIVE_HOME: home, HIVE_DRY: '1', HIVE_PORT: '48971' };
  const run = () => new Promise((ok) => { let s = ''; const p = spawn(process.execPath, [path.join(__dirname, '..', 'launch.js'), '--no-window'], { env }); p.stdout.on('data', (d) => { s += d; }); p.on('exit', () => ok(s.trim())); });
  const urls = await Promise.all([run(), run(), run()]);
  const { pid } = JSON.parse(text(path.join(home, 'data', 'running.json')));
  try {
    assert.match(urls[0], /^http:/);
    assert.equal(new Set(urls).size, 1, urls.join(' '));
    assert.ok(!fs.existsSync(path.join(home, 'data', 'starting.lock')));
  } finally { process.kill(pid); await new Promise((r) => setTimeout(r, 200)); }
});
