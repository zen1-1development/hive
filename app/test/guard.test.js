'use strict';
// Other accounts on the same computer, and files that lie in the wrong place: they get no key, no window and no program started.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-guard-')), APP = path.join(__dirname, '..');
const door = require('../lib/door'), system = require('../lib/system');
const { version: VERSION } = require('../package.json');
const pids = new Set();
const make = (who, port, more) => { const e = { ...process.env, HIVE_USER: path.join(T, who), HIVE_HOME: path.join(T, who, 'Hive'), HIVE_DRY: '1', HIVE_STAY: '1', HIVE_PORT: String(port), ...more }; delete e.PORT; fs.mkdirSync(path.join(e.HIVE_HOME, 'data'), { recursive: true }); return e; };
const data = (e, f) => path.join(e.HIVE_HOME, 'data', f);
const info = (e) => JSON.parse(fs.readFileSync(data(e, 'running.json'), 'utf8'));
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const run = (file, e, ...args) => new Promise((ok) => { let s = ''; const p = spawn(process.execPath, [file, ...args], { env: e, windowsHide: true }); p.stdout.on('data', (d) => { s += d; }); p.stderr.on('data', (d) => { s += d; }); p.on('close', () => { try { pids.add(info(e).pid); } catch { /* none */ } ok(s.trim()); }); });
const launch = (e, ...args) => run(path.join(APP, 'launch.js'), e, ...args);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function engine(e) {
  fs.rmSync(data(e, 'running.json'), { force: true });
  const p = spawn(process.execPath, [path.join(APP, 'server.js')], { env: e, stdio: 'ignore', windowsHide: true }); pids.add(p.pid);
  for (let i = 0; i < 200; i++) { try { const at = `http://127.0.0.1:${info(e).port}`; if ((await fetch(at + '/api/ping')).ok) return { p, at, port: info(e).port }; } catch { /* not yet */ } await nap(50); }
  throw new Error('no engine');
}
const stop = async ({ p }) => { if (p.exitCode !== null || p.signalCode) return; const gone = new Promise((ok) => p.once('exit', ok)); p.kill('SIGKILL'); await gone; };
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const enter = async (at, k) => cookieOf(await fetch(`${at}/?k=${k}`, { redirect: 'manual' }));
const state = async (at, cookie) => (await fetch(at + '/api/state', { headers: { cookie } })).status;
test.after(async () => { for (const p of pids) try { process.kill(p); } catch { /* gone */ } await nap(200); fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('a program that pretends to be the engine gets no key and no window, and ours starts next to it', async () => {
  const seen = [], e = make('imp', 48710);
  let relay = 0;
  const bad = http.createServer(async (q, r) => {
    seen.push(q.url);
    const from = relay && q.url.startsWith('/api/ping') ? await (await fetch(`http://127.0.0.1:${relay}${q.url}`)).json() : { app: 'hive', version: VERSION, pid: process.pid, tickets: true, proof: 'a'.repeat(64) };
    r.end(JSON.stringify(from));
  });
  await new Promise((ok) => bad.listen(48730, '127.0.0.1', ok));
  try {
    for (const old of ['d'.repeat(64), '2:' + 'd'.repeat(64)]) {
      fs.writeFileSync(data(e, 'door.txt'), old); fs.writeFileSync(data(e, 'running.json'), JSON.stringify({ port: 48730, pid: process.pid, version: VERSION }));
      const said = await launch(e, '--no-window');
      assert.match(said, /^http:\/\/127\.0\.0\.1:487[12]\d\/$/); assert.equal(said, `http://127.0.0.1:${info(e).port}/`);
      assert.ok(seen.length && seen.every((u) => /^\/api\/ping\?ask=[0-9a-f]{64}$/.test(u)), seen.join()); assert.ok(!seen.join().includes('d'.repeat(64)));
      if (old.length === 64) { process.kill(info(e).pid); await nap(200); }
    }
    // Asking the real engine and passing its answer on does not work either: the answer is for its own port.
    const real = info(e); relay = real.port;
    fs.writeFileSync(data(e, 'running.json'), JSON.stringify({ ...real, port: 48730 }));
    assert.notEqual(await launch(e, '--no-window'), 'http://127.0.0.1:48730/');
    assert.ok(alive(real.pid), 'and nothing was stopped');
  } finally { bad.close(); bad.closeAllConnections(); }
});

test('an update from 2.0 and 2.1 stops the old engine of this folder, and no other', { skip: system.kind() !== 'windows' && 'those versions were only for Windows', timeout: 90000 }, async () => {
  const OLD = "const s=require('http').createServer((q,r)=>r.end(JSON.stringify({app:'hive',version:'2.1.0',pid:process.pid}))).listen(0,'127.0.0.1',()=>require('fs').writeFileSync(process.env.INFO,JSON.stringify({port:s.address().port,pid:process.pid,version:'2.1.0'})))";
  for (const [who, ours] of [['old', true], ['foreign', false]]) {
    const e = make(who, 48740, { HIVE_PLATFORM: '' }), file = path.join(ours ? e.HIVE_HOME : path.join(T, 'elsewhere'), 'app', 'server.js');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, OLD);
    const p = spawn(process.execPath, [file], { env: { ...e, INFO: data(e, 'running.json') }, stdio: 'ignore', windowsHide: true }); pids.add(p.pid);
    for (let i = 0; i < 100 && !fs.existsSync(data(e, 'running.json')); i++) await nap(50);
    const was = info(e); assert.equal(was.pid, p.pid);
    const said = await launch(e, '--no-window'); assert.match(said, /^http/);
    assert.notEqual(info(e).pid, was.pid);
    assert.equal(alive(was.pid), !ours, who);
  }
});

test('the key of the door is never a cookie, and a cookie ends with the engine', async () => {
  const e = make('door', 48760, { HIVE_DOOR: '1' });
  fs.writeFileSync(data(e, 'door.txt'), 'c'.repeat(64)); // as 2.1 left it, with a window that is still open
  let one = await engine(e);
  const key = fs.readFileSync(data(e, 'door.txt'), 'utf8');
  assert.match(key, /^2:[0-9a-f]{64}$/); assert.ok(!key.includes('c'.repeat(64)));
  assert.equal(await enter(one.at, key), ''); assert.equal(await enter(one.at, 'c'.repeat(64)), '');
  const upgraded = await fetch(one.at + '/api/state', { headers: { cookie: 'hive=' + 'c'.repeat(64) } });
  assert.equal(upgraded.status, 200, 'the open window goes on after the update'); assert.match(cookieOf(upgraded), /^hive=[0-9a-f]{64}$/); assert.equal(await state(one.at, cookieOf(upgraded)), 200);
  const cookie = await enter(one.at, door.make(path.dirname(data(e, 'x'))));
  assert.match(cookie, /^hive=[0-9a-f]{64}$/); assert.ok(!key.includes(cookie.slice(5))); assert.equal(await state(one.at, cookie), 200);
  const { pass } = await (await fetch(one.at + '/api/door/pass', { headers: { cookie } })).json();
  assert.equal((await fetch(one.at + '/api/door/pass')).status, 403);
  await stop(one); one = await engine(e);
  assert.equal(await state(one.at, cookie), 403, 'the old cookie is worth nothing'); assert.equal(await state(one.at, 'hive=' + 'c'.repeat(64)), 403);

  // An open window comes back by itself.
  const ask = door.random(), k = await (await fetch(`${one.at}/api/door?ask=${ask}`)).json();
  assert.equal(k.proof, door.mac(pass, 'engine', ask, k.number, one.port), 'the engine shows who it is first');
  const say = (body, more = { 'x-hive': '1' }) => fetch(one.at + '/api/door', { method: 'POST', headers: { 'content-type': 'application/json', ...more }, body: JSON.stringify(body) });
  const right = { number: k.number, proof: door.mac(pass, 'window', k.number, one.port) };
  assert.equal((await say(right, {})).status, 403); // no page of another website can send this header
  const back = await say(right); assert.equal(back.status, 200); assert.equal(await state(one.at, cookieOf(back)), 200);
  assert.equal((await say(right)).status, 403, 'a number works once');
  const k2 = await (await fetch(`${one.at}/api/door?ask=${ask}`)).json();
  for (const proof of [k2.proof, '', undefined, door.mac('x', 'window', k2.number, one.port)]) assert.equal((await say({ number: k2.number, proof })).status, 403);
  await stop(one);
});

test('what stands on the command line of the browser opens nothing for anybody else', async () => {
  for (const [p, port] of [['linux', 48780], ['darwin', 48790], ['win32', 48800]]) {
    const e = make('line-' + p, port, { HIVE_DOOR: '1', HIVE_PLATFORM: p }), said = await launch(e); // a dry run says what it would start
    const words = JSON.parse(said.slice(said.indexOf('['))), all = words.join(' '), { t } = JSON.parse(fs.readFileSync(data(e, 'ticket.json'), 'utf8')), at = `http://127.0.0.1:${info(e).port}`;
    assert.ok(!all.includes(fs.readFileSync(data(e, 'door.txt'), 'utf8').slice(2)), 'never the key');
    if (p === 'win32') { assert.ok(all.includes('?k=' + t)); continue; } // Windows shows the command lines of an account to nobody else
    assert.ok(!all.includes(t) && !all.includes('?k='), all);
    const url = words.map((w) => w.replace('--app=', '')).find((w) => w.startsWith('file:')), file = data(e, 'open.html');
    assert.ok(url.endsWith('/data/open.html'), url);
    assert.ok(fs.readFileSync(file, 'utf8').includes(`location.replace("${at}/?k=${t}")`));
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.match(await enter(at, t), /^hive=/); assert.ok(!fs.existsSync(file), 'gone after use'); assert.equal(await enter(at, t), '');
  }
  const dir = path.join(T, 'sweep'); fs.mkdirSync(dir); door.make(dir); door.page(dir, 'open', 'http://127.0.0.1:1/'); door.page(dir, 'signin', 'http://127.0.0.1:1/</script>');
  assert.ok(!/http[^"]*<\/script>/.test(fs.readFileSync(path.join(dir, 'sign-in.html'), 'utf8')));
  door.sweep(dir); assert.equal(fs.readdirSync(dir).length, 3); door.sweep(dir, Date.now() + 61000); assert.deepEqual(fs.readdirSync(dir), [], 'and after a minute');
});

test('the address of the ChatGPT sign-in is not on a command line either', async () => {
  for (const p of ['linux', 'win32']) {
    const e = make('chatgpt-' + p, 0, { HIVE_PLATFORM: p });
    const code = `(async () => { const c = require(${JSON.stringify(path.join(APP, 'lib/chatgpt.js'))}), fs = require('fs'), S = require('./lib/store'); const { start, shown } = await c.signIn({}); const file = shown.startsWith('file:') && shown.endsWith('/data/sign-in.html') && S.DATA + '/sign-in.html'; const text = file && fs.readFileSync(file, 'utf8'); const r = await fetch(start, { redirect: 'manual' }); console.log(JSON.stringify([shown === start, shown.includes(start.split('/').at(-1)), !!text && text.includes(start), r.status, file && fs.existsSync(file)])); c.cancel(); process.exit(); })()`;
    const r = spawnSync(process.execPath, ['-e', code], { cwd: APP, env: e, encoding: 'utf8', windowsHide: true });
    assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').at(-1)), p === 'win32' ? [true, true, false, 302, false] : [false, false, true, 302, false], r.stderr);
  }
});

test('a program in the folder of a game never takes the place of Claude Code', () => {
  const env = { A: '1' }, o = { title: 'Hive - a', dir: 'C:\\Game', args: ['--agent', 'ui artist'], env };
  assert.throws(() => system.terminal({ ...o, exe: 'claude' }, 'win32'), /whole path/);
  const plan = system.terminal({ ...o, exe: 'C:\\x y\\claude.exe' }, 'win32');
  assert.ok(path.win32.isAbsolute(plan.file)); assert.equal(plan.options.env.NoDefaultCurrentDirectoryInExePath, '1');
  assert.match(plan.args[2], /^start "Hive - a" \/D "C:\\Game" "[A-Z]:\\[^"]*\\System32\\cmd\.exe" \/k ""C:\\x y\\claude\.exe" --agent "ui artist""$/i);
  for (const f of [system.show(T, undefined, 'win32'), system.show(__filename, 'edit', 'win32'), system.page('http://x', 'win32'), system.appWindow('http://x', 'd', 'win32', () => false)]) assert.ok(path.win32.isAbsolute(f.file), f.file);
  // The way agents.js calls it: with the program that lib/plans.js found. Nothing is opened, because openTerminal is replaced first.
  const e = make('term', 0), code = `const system = require('./lib/system'); let got; system.openTerminal = (o) => { got = o; return true; }; const plans = require('./lib/plans'); plans.find = () => ({ file: '/found/claude', args: [] }); const agents = require('./lib/agents'); const a = agents.save({ scope: 'global', name: 'one', description: 'd', body: 'b', team: [], topics: [], libraries: [], tools: [], skills: [] }); delete process.env.HIVE_DRY; agents.launch(a.id); let no = ''; plans.find = () => null; try { agents.launch(a.id); } catch (x) { no = x.message; } console.log(JSON.stringify([got.exe, got.args, no]));`;
  const r = spawnSync(process.execPath, ['-e', code], { cwd: APP, env: e, encoding: 'utf8', windowsHide: true });
  const [exe, args, no] = JSON.parse(r.stdout || (() => { throw new Error(r.stderr); })());
  assert.deepEqual([exe, args], ['/found/claude', ['--agent', 'one']]); assert.match(no, /cannot find Claude Code/);
});

test('in cmd itself: a planted program does not run', { skip: process.platform !== 'win32' && 'needs cmd' }, () => {
  const game = path.join(T, 'a game'); fs.mkdirSync(game); for (const n of ['node.bat', 'hivetool.bat']) fs.writeFileSync(path.join(game, n), '@echo PLANTED\r\n');
  const plan = system.terminal({ title: 't', dir: game, exe: process.execPath, args: ['--version'], env: process.env }, 'win32'), line = plan.args[2].replace(/^start "[^"]*" \/D "[^"]*" "[^"]*" \/k /, '');
  const cmd = (l, env) => spawnSync(plan.file, ['/d', '/c', l], { cwd: game, windowsHide: true, windowsVerbatimArguments: true, encoding: 'utf8', env }).stdout;
  assert.equal(cmd(line, plan.options.env).trim(), process.version);
  const usual = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^NoDefaultCurrentDirectoryInExePath$/i.test(k)));
  assert.match(cmd('hivetool', usual), /PLANTED/); assert.ok(!cmd('hivetool', plan.options.env).includes('PLANTED'), 'also not one that is typed later');
});

test('the folder is closed before the key is made, and the files with keys are only for this account', async () => {
  const e = make('rights', 48820, { HIVE_DOOR: '1', HIVE_PLATFORM: system.kind() === 'windows' ? 'linux' : process.platform }), log = path.join(T, 'rights.txt'), spy = path.join(T, 'spy.js');
  fs.writeFileSync(spy, `const fs=require('fs'),chmod=fs.chmodSync,write=fs.writeFileSync;const say=(x)=>fs.appendFileSync(process.env.SPY,JSON.stringify(x)+'\\n');fs.chmodSync=(p,m)=>{say(['chmod',String(p),m]);return chmod(p,m);};fs.writeFileSync=(p,d,o)=>{if(typeof p==='string'&&p!==process.env.SPY)say(['write',p,o&&o.mode||0]);return write(p,d,o);};`);
  const p = spawn(process.execPath, ['-r', spy, path.join(APP, 'server.js'), '--stay'], { env: { ...e, SPY: log }, stdio: 'ignore', windowsHide: true }); pids.add(p.pid);
  for (let i = 0; i < 200 && !fs.existsSync(data(e, 'running.json')); i++) await nap(50);
  await stop({ p });
  const list = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), at = (what, f) => list.findIndex(([w, x]) => w === what && x.startsWith(f));
  const closed = list.findIndex(([w, x, m]) => w === 'chmod' && x === e.HIVE_HOME && m === 0o700), key = at('write', data(e, 'door.txt'));
  assert.ok(closed >= 0 && key > closed, `${closed} ${key}`);
  for (const f of ['door.txt', 'running.json']) assert.equal(list[at('write', data(e, f))][2], 0o600, f);
  const r = spawnSync(process.execPath, ['-r', spy, '-e', "const c=require('./lib/connections');c.chatgpt.set({accounts:[]});"], { cwd: APP, env: { ...e, SPY: log }, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr);
  const last = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).findLast(([w, x]) => w === 'write' && x.startsWith(data(e, 'connections.json'))); assert.equal(last[2], 0o600);
  if (process.platform !== 'win32') { assert.equal(fs.statSync(e.HIVE_HOME).mode & 0o777, 0o700); for (const f of ['door.txt', 'running.json', 'connections.json']) assert.equal(fs.statSync(data(e, f)).mode & 0o777, 0o600, f); }
});

test('a key of your own stays out of a pack, also right after a restart', () => {
  const KEY = 'q7mz4kd82nxw0rtb5yhc3vfj9plas6eg', p = system.kind() === 'windows' ? 'linux' : process.platform;
  const e = make('pack', 0, { HIVE_PLATFORM: p, HIVE_KEYCHAIN_FAKE: path.join(__dirname, 'fake-system.js') });
  const child = (code) => { const r = spawnSync(process.execPath, ['-e', `(async () => { ${code} })()`], { cwd: APP, env: e, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  child(`const k = require('./lib/keys'), S = require('./lib/store'); const secret = await k.lock('${KEY}'); S.writeJson(S.DATA + '/connections.json', [{ id: 'abc12345', kind: 'custom', name: 'My own AI', baseUrl: 'http://127.0.0.1:9/v1', model: 'm', models: ['m'], secret, tail: 's6eg' }]); require('./lib/agents').save({ scope: 'global', name: 'leaky', description: 'd', body: 'Use the key ${KEY} for it.' });`);
  const give = `const a = require('./lib/agents').list().find((x) => x.name === 'leaky'); try { const s = await require('./lib/share').routes.POST['/api/share/export']({ agents: [a.id], topics: [], keep: true }); console.log(s.text.includes('${KEY}') ? 'IN THE PACK' : s.text.includes('[key hidden]') ? 'hidden' : s.text); } catch (x) { console.log(x.status + ' ' + x.message); }`;
  assert.equal(child(give), 'hidden');
  fs.rmSync(path.join(e.HIVE_HOME, 'fake-keychain.json'), { force: true }); fs.rmSync(data(e, 'keychain.txt'), { force: true });
  assert.match(child(give), /^409 Hive could not open the saved key of My own AI, .*paste that key again or remove it/);
});

test('Hive is not installed over its own source', { skip: process.platform === 'win32' && 'install.sh is for macOS and Linux' }, () => {
  const src = path.join(T, 'code', 'hive'), sh = path.join(APP, '..', 'build', 'install.sh');
  fs.mkdirSync(path.join(src, 'build'), { recursive: true }); fs.mkdirSync(path.join(src, 'app')); fs.copyFileSync(sh, path.join(src, 'build', 'install.sh'));
  for (const f of ['server.js', 'launch.js']) fs.writeFileSync(path.join(src, 'app', f), 'x'); fs.writeFileSync(path.join(src, 'app', 'package.json'), '{ "name": "hive", "version": "2.2.0" }');
  fs.symlinkSync(src, path.join(T, 'link'));
  const targets = [src, path.join(T, 'link'), path.join(src, 'app', 'new')]; if (fs.existsSync(path.join(T, 'code', 'HIVE'))) targets.push(path.join(T, 'code', 'HIVE')); // a Mac
  for (const to of targets) {
    const r = spawnSync('sh', [path.join(src, 'build', 'install.sh'), '--target', to, '--no-open', '--no-shortcuts'], { encoding: 'utf8', env: { ...process.env, HIVE_DRY: '1', HIVE_USER: path.join(T, 'nobody'), HOME: path.join(T, 'nobody') } });
    assert.equal(r.status, 1); assert.match(r.stderr, /source code of Hive/, to);
  }
  assert.deepEqual(fs.readdirSync(src).sort(), ['app', 'build']);
});
