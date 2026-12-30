'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-door-'));
const APP = path.join(__dirname, '..');
const env = (who, port, more) => { const e = { ...process.env, HIVE_USER: path.join(T, who), HIVE_HOME: path.join(T, who, 'Hive'), HIVE_DRY: '1', HIVE_STAY: '1', HIVE_PORT: String(port), ...more }; fs.mkdirSync(e.HIVE_HOME, { recursive: true }); return e; };
const info = (who) => JSON.parse(fs.readFileSync(path.join(T, who, 'Hive', 'data', 'running.json'), 'utf8'));
const up = async (who) => { for (let i = 0; i < 80; i++) { try { const r = info(who); if ((await fetch(`http://127.0.0.1:${r.port}/api/ping`)).ok) return r; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 60)); } throw new Error('no engine'); };
const pids = new Set();
test.after(async () => { for (const p of pids) try { process.kill(p); } catch { /* gone */ } await new Promise((r) => setTimeout(r, 200)); fs.rmSync(T, { recursive: true, force: true, maxRetries: 5 }); });

test('only a window with the key gets in', async () => {
  pids.add(spawn(process.execPath, [path.join(APP, 'server.js')], { env: env('parent', 48900, { HIVE_DOOR: '1' }), stdio: 'ignore' }).pid);
  const { port, pid } = await up('parent');
  const at = `http://127.0.0.1:${port}`;
  assert.deepEqual(Object.keys(await (await fetch(at + '/api/ping')).json()).sort(), ['app', 'pid', 'version']);
  assert.equal((await (await fetch(at + '/api/ping')).json()).pid, pid);
  const key = fs.readFileSync(path.join(T, 'parent', 'Hive', 'data', 'door.txt'), 'utf8');
  assert.match(key, /^2:[0-9a-f]{64}$/);
  for (const p of ['/api/state', '/api/events', '/api/library/asset?lib=a&name=b', '/api/chat/events?id=x']) assert.equal((await fetch(at + p)).status, 403, p);
  assert.equal((await fetch(at + '/api/look', { method: 'POST', headers: { 'x-hive': '1' }, body: '{}' })).status, 403);
  assert.equal((await fetch(at + '/api/state', { headers: { cookie: 'hive=' + '0'.repeat(64) } })).status, 403);
  const wrong = await fetch(at + '/?k=nope', { redirect: 'manual' });
  assert.equal(wrong.headers.get('set-cookie'), null);
  assert.equal((await fetch(at + '/?k=' + key, { redirect: 'manual' })).headers.get('set-cookie'), null); // not even the key itself
  const right = await fetch(at + '/?k=' + require('../lib/door').make(path.join(T, 'parent', 'Hive', 'data')), { redirect: 'manual' });
  assert.equal(right.status, 302); assert.equal(right.headers.get('location'), '/');
  assert.match(right.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const cookie = right.headers.get('set-cookie').split(';')[0];
  const state = await (await fetch(at + '/api/state', { headers: { cookie } })).text();
  assert.ok(state.includes('"agents"') && !state.includes(key));
});

test("a stale note about the port never opens or stops somebody else's Hive", async () => {
  const theirs = await up('parent');
  const e = env('kid', 48900);
  fs.mkdirSync(path.join(e.HIVE_HOME, 'data'), { recursive: true });
  const bystander = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); pids.add(bystander.pid);
  fs.writeFileSync(path.join(e.HIVE_HOME, 'data', 'running.json'), JSON.stringify({ port: theirs.port, pid: bystander.pid, version: '0.9.0' }));
  const out = spawnSync(process.execPath, [path.join(APP, 'launch.js'), '--no-window'], { env: e, encoding: 'utf8', timeout: 20000 }).stdout.trim();
  const mine = info('kid'); pids.add(mine.pid);
  assert.equal(out, `http://127.0.0.1:${mine.port}/`);
  assert.notEqual(mine.port, theirs.port);
  assert.equal(bystander.exitCode, null);
  assert.equal((await (await fetch(`http://127.0.0.1:${theirs.port}/api/ping`)).json()).pid, theirs.pid);
  // Starting it again finds the same engine.
  assert.equal(spawnSync(process.execPath, [path.join(APP, 'launch.js'), '--no-window'], { env: e, encoding: 'utf8', timeout: 20000 }).stdout.trim(), out);
  assert.equal(info('kid').pid, mine.pid);
});

test('saving one note a lot keeps the older versions of others', () => {
  const home = path.join(T, 'history');
  const code = `const S = require(${JSON.stringify(path.join(APP, 'lib/store.js'))}); const fs = require('fs'), path = require('path'); S.mkdir(S.HOME); const a = path.join(S.HOME, 'a.md'); fs.writeFileSync(a, 'x'); S.keepHistory(a, 'First note'); for (let i = 0; i < 60; i++) { const t = Date.now(); while (Date.now() === t); S.keepHistory(a, 'Busy note'); } const l = fs.readdirSync(S.HISTORY); process.stdout.write([l.filter((f) => f.includes('First')).length, l.filter((f) => f.includes('Busy')).length].join());`;
  assert.equal(spawnSync(process.execPath, ['-e', code], { env: { ...process.env, HIVE_HOME: home, HIVE_USER: T }, encoding: 'utf8' }).stdout, '1,20');
});
