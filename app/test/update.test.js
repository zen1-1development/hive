'use strict';
// Updates, with a pretend GitHub and a pretend Setup. Swapping a real Hive is tried by build/test-update.ps1.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(process.env.HIVE_TEST_ROOT || os.tmpdir(), 'hive-update-'));
const file = crypto.randomBytes(300000), sha = crypto.createHash('sha256').update(file).digest('hex');
let answer, send, asked = [];
const web = http.createServer((q, r) => { asked.push([q.url, q.headers]); if (q.url === '/latest') { r.statusCode = answer.status || 200; r.end(typeof answer === 'string' ? answer : JSON.stringify(answer)); } else send(q, r); });
let up, started = [], busy = false, base;
const release = (o = {}, a = {}) => ({ tag_name: 'v9.1.0', body: 'Hello\n\n- **Undo** for [agents](https://x.example)\n* `Second` <img src=x onerror=alert(1)>\nno point', assets: [{ name: 'Other.exe' }, { name: 'Hive-Setup.exe', size: file.length, digest: 'sha256:' + sha, state: 'uploaded', browser_download_url: base + 'v9.1.0/Hive-Setup.exe', ...a }], ...o });
const P = (r, b = {}) => up.routes.POST['/api/update/' + r](b), state = () => up.state();
const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(ok(), JSON.stringify(state())); };
const child = () => { const c = new EventEmitter(); c.unref = () => {}; return c; };

test.before(async () => {
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${web.address().port}/`;
  Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hi ve'), HIVE_DRY: '1', HIVE_PLATFORM: 'win32', HIVE_UPDATE_FROM: base + 'latest' }); // as on Windows, on every system. The others are in system.test.js
  up = require('../lib/update');
  answer = release(); send = (q, r) => r.end(file);
  up.begin({ version: '2.1.0', busy: () => busy, run: (exe, args) => { const c = child(); started.push({ args, right: fs.readFileSync(exe).equals(file), c }); return c; } });
});
test.after(() => { web.closeAllConnections(); web.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

test('versions are compared as numbers', () => {
  for (const [a, b] of [['2.1.1', '2.1.0'], ['2.10.0', '2.9.9'], ['v3.0', '2.99.99'], ['10.0.0', '9.0.0']]) { assert.ok(up.newer(a, b), a); assert.ok(!up.newer(b, a), b); }
  for (const a of ['2.1.0', 'v2.1', '', null, 'latest', '2.1.1-beta', '99', '1e9.0.0']) assert.ok(!up.newer(a, '2.1.0'), String(a));
});

test('it finds the newer version by itself, and says what is new in plain words', async () => {
  await until(() => state().found);
  assert.deepEqual(state().found, { version: '9.1.0', size: file.length, notes: ['Undo for agents', 'Second <img src=x onerror=alert(1)>'] });
  assert.equal(asked.length, 1);
  assert.equal(asked[0][1]['user-agent'], 'Hive');
  assert.ok(!started.length, 'nothing is installed without a click');
});

test('the same or an older version, and answers that make no sense, are never offered', async () => {
  for (const tag_name of ['v2.1.0', 'v2.0.2']) { answer = release({ tag_name }); assert.equal((await P('check')).found, null); }
  for (const bad of [release({ tag_name: 'soon' }), release({ assets: [] }), release({}, { digest: null }), release({}, { digest: 'sha256:abc' }), release({}, { size: 5e9 }), release({}, { browser_download_url: 'https://evil.example/Hive-Setup.exe' }), '{', { status: 403 }, { status: 500 }]) {
    answer = bad; await assert.rejects(P('check'), (e) => e.status === 502 && e.message.length > 20);
    assert.equal(state().found, null);
    assert.throws(() => P('start'), /no newer/);
  }
});

test('a file that is cut off, changed or too long is never started', async () => {
  answer = release(); await P('check');
  const wrong = Buffer.from(file); wrong[1000] ^= 1;
  for (const how of [(q, r) => r.end(wrong), (q, r) => r.end(file.subarray(0, 5000)), (q, r) => r.end(Buffer.concat([file, file])), (q, r) => { r.statusCode = 404; r.end(); }, (q, r) => { r.write(file.subarray(0, 9000)); setTimeout(() => r.destroy(), 30); }]) {
    send = how; P('start'); await until(() => !state().step);
    assert.ok(state().error, 'it says so');
    assert.ok(!fs.existsSync(up.EXE) && !fs.existsSync(up.EXE + '.part') && !started.length);
  }
});

test('it can be stopped, and waits for a team that works', async () => {
  send = (q, r) => { r.write(file.subarray(0, 9000)); };
  P('start'); await until(() => state().got === 9000);
  assert.ok(up.busy());
  P('cancel'); await until(() => !state().step);
  assert.equal(state().error, '');
  busy = true; assert.throws(() => P('start'), /team is still working/); busy = false;
  send = (q, r) => { busy = true; r.end(file); }; // a team starts during the download
  P('start'); await until(() => !state().step);
  assert.match(state().error, /team is still working/);
  assert.ok(!started.length); busy = false;
});

test('Setup gets the right file and folder, and a problem is told', async () => {
  asked = []; send = () => assert.fail('the file is here already');
  P('start'); await until(() => started.length);
  assert.equal(asked.length, 0);
  assert.ok(started[0].right);
  assert.deepEqual(started[0].args, ['--target', path.join(ROOT, 'Hi ve'), '--quiet', '--no-open', '--log', up.LOG, '--no-shortcuts']);
  assert.equal(state().step, 'install');
  P('start'); assert.equal(started.length, 1, 'a second click starts nothing');
  fs.writeFileSync(up.LOG, 'Unpacking\r\nFAILED: That folder is full.\r\n');
  started[0].c.emit('exit', 1);
  assert.deepEqual([state().step, state().error], ['', 'That folder is full.']);
  P('start'); await until(() => started.length === 2);
  fs.writeFileSync(up.LOG, 'FAILED: System.IO.IOException: secret stack\r\n   at x\r\n');
  started[1].c.emit('exit', 1);
  assert.match(state().error, /^Windows did not let/);
  P('start'); await until(() => started.length === 3);
  started[2].c.emit('error', new Error('blocked'));
  assert.match(state().error, /website/);
  P('seen'); assert.equal(state().error, '');
});

test('the next engine knows how it went', () => {
  const next = (version, log) => {
    fs.writeFileSync(path.join(ROOT, 'Hi ve', 'data', 'update.json'), JSON.stringify({ trying: '9.1.0', checked: Date.now(), found: { version: '9.1.0', sha, size: 5, url: base + 'x', notes: [] } }));
    fs.writeFileSync(up.LOG, log);
    const r = spawnSync(process.execPath, ['-e', `const u = require(${JSON.stringify(require.resolve('../lib/update'))}); u.begin({ version: '${version}' }); console.log(JSON.stringify(u.state())); process.exit()`], { encoding: 'utf8', env: process.env });
    return JSON.parse(r.stdout);
  };
  const good = next('9.1.0', 'Done'), bad = next('2.1.0', 'FAILED: A file is in use.');
  assert.deepEqual([good.done, good.error, good.found], ['9.1.0', '', null]);
  assert.deepEqual([bad.done, bad.error, bad.found.version], ['', 'A file is in use.', '9.1.0']);
});

test('the daily question can be turned off, and only tests can ask another address', () => {
  const ask = (env, code) => spawnSync(process.execPath, ['-e', `const u = require(${JSON.stringify(require.resolve('../lib/update'))}); ${code}`], { encoding: 'utf8', env: { ...process.env, ...env } }).stdout.trim();
  assert.equal(ask({ HIVE_DRY: '' }, 'console.log(u.LATEST)'), 'https://api.github.com/repos/zen1-1development/hive/releases/latest');
  asked = [];
  const off = ask({ HIVE_HOME: path.join(ROOT, 'off') }, 'u.routes.POST["/api/update/auto"]({ on: false }); u.begin({ version: "2.1.0" }); setTimeout(() => { console.log(JSON.stringify(u.state())); process.exit(); }, 400)');
  assert.deepEqual([JSON.parse(off).on, JSON.parse(off).checked], [false, 0]);
});
