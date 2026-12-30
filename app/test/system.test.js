'use strict';
// Windows, macOS and Linux side by side. The platform is passed in and nothing is started, except the pretend keychain (fake-system.js) and the way a folder is watched.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-system-'));
Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hi ve'), HIVE_DRY: '1' });
const s = require('../lib/system');
const WIN = 'win32', MAC = 'darwin', LIN = 'linux';
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (fn) => { for (let i = 0; i < 100; i++) { if (fn()) return; await wait(30); } assert.fail('waited too long for ' + fn); };
const FILE = path.join(ROOT, "it's, a file.md");
test.before(() => { fs.mkdirSync(process.env.HIVE_HOME, { recursive: true }); fs.writeFileSync(FILE, 'x'); });
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

test('Windows gets its own commands, each with its whole path', { skip: process.platform !== 'win32' && 'the paths are those of Windows' }, () => {
  const raw = { windowsVerbatimArguments: true }, sys = (n) => path.join(process.env.SystemRoot, 'System32', n), explorer = path.join(process.env.SystemRoot, 'explorer.exe');
  assert.deepEqual(s.show(FILE, undefined, WIN), { file: explorer, args: [`/select,"${FILE}"`], options: raw });
  assert.deepEqual(s.show(ROOT, undefined, WIN), { file: explorer, args: [`"${ROOT}"`], options: raw });
  assert.deepEqual(s.show(FILE, 'edit', WIN), { file: sys('notepad.exe'), args: [FILE] });
  assert.deepEqual(s.page('https://x.example/?a=1&b', WIN), { file: sys('rundll32.exe'), args: ['url.dll,FileProtocolHandler', 'https://x.example/?a=1&b'] });
  const env = { A: '1' }, more = { windowsVerbatimArguments: true, windowsHide: true, env: { ...env, NoDefaultCurrentDirectoryInExePath: '1' } }, cmd = sys('cmd.exe');
  assert.deepEqual(s.terminal({ title: 'Hive - ui artist', dir: 'C:\\My Game', exe: 'C:\\a b\\claude.exe', args: ['--agent', 'ui artist'], env }, WIN), { file: cmd, args: ['/d', '/c', `start "Hive - ui artist" /D "C:\\My Game" "${cmd}" /k ""C:\\a b\\claude.exe" --agent "ui artist""`], options: more });
  // A program with its whole path is in quotes, and its words are plain.
  assert.deepEqual(s.terminal({ title: 'Hive - Claude Code', dir: 'C:\\room', exe: 'C:\\a b\\claude.exe', args: ['auth', 'login', '--claudeai'], env }, WIN).args, ['/d', '/c', `start "Hive - Claude Code" /D "C:\\room" "${cmd}" /k ""C:\\a b\\claude.exe" auth login --claudeai"`]);
  const edge = path.join(process.env['ProgramFiles(x86)'], 'Microsoft\\Edge\\Application\\msedge.exe');
  assert.deepEqual(s.appWindow('http://127.0.0.1:1/', 'C:\\d\\window', WIN, (f) => f === edge), { file: edge, args: ['--app=http://127.0.0.1:1/', '--user-data-dir=C:\\d\\window', '--disable-sync', '--disable-extensions', '--disable-features=msImplicitSignin', '--no-first-run', '--no-default-browser-check', '--window-size=1320,860'] });
  assert.deepEqual(s.appWindow('http://127.0.0.1:1/', 'C:\\d', WIN, () => false), { file: explorer, args: ['http://127.0.0.1:1/'] });
  const mcp = s.studioServer(WIN);
  assert.deepEqual([mcp.args, mcp.options, mcp.file], [['/d', '/s', '/c', `""${path.join(process.env.LOCALAPPDATA, 'Roblox', 'mcp.bat')}""`], raw, process.env.ComSpec]);
});

test('files are shown the way each system does it', () => {
  assert.deepEqual(s.show(FILE, undefined, MAC), { file: '/usr/bin/open', args: ['-R', FILE] });
  assert.deepEqual(s.show(ROOT, undefined, MAC), { file: '/usr/bin/open', args: [ROOT] });
  assert.deepEqual(s.show(FILE, 'edit', MAC), { file: '/usr/bin/open', args: ['-t', FILE] });
  const l = s.show(FILE, undefined, LIN);
  assert.match(l.args.at(-2), /^array:string:file:\/\/\/[^,]+%2C%20a%20file\.md$/, 'a comma would make two files of it');
  assert.deepEqual(l.or.args, [ROOT]);
  assert.deepEqual(s.show(ROOT, undefined, LIN).args, [ROOT]);
});

test('the window: Edge, Chrome, Chromium, Brave, and else the usual browser', () => {
  const at = (list) => (f) => list.includes(f), url = 'http://127.0.0.1:1/', chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  assert.equal(s.browser(MAC, at([chrome, '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'])), '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  const w = s.appWindow(url, '/Users/j d/Hive/data/window', MAC, at([chrome]));
  assert.equal(w.file, chrome); assert.ok(w.args.includes('--user-data-dir=/Users/j d/Hive/data/window') && w.args[0] === '--app=' + url);
  assert.deepEqual(s.appWindow(url, 'x', MAC, () => false), { file: '/usr/bin/open', args: [url] });
  for (const n of ['microsoft-edge', 'google-chrome', 'chromium-browser', 'brave-browser']) assert.equal(s.browser(LIN, at(['/usr/bin/' + n])), '/usr/bin/' + n);
  const l = s.appWindow(url, 'x', LIN, at(['/usr/bin/chromium']));
  assert.ok(l.args.includes('--class=hive') && l.args.includes('--password-store=basic'));
  for (const p of [WIN, MAC, LIN]) assert.ok(!s.appWindow(url, 'x', p, () => true).args.some((a) => /gpu|software|sandbox/.test(a)), 'the graphics card and the sandbox stay on');
  assert.deepEqual(s.appWindow(url, 'x', LIN, () => false).args, [url]);
});

test('a terminal gets a script that takes the keys out and survives every name', () => {
  const o = { title: 'Hive - it\'s "me"', dir: "/home/j/it's $(touch x) `y`", exe: 'claude', args: ['--agent', "o'neil"] };
  const m = s.terminal(o, MAC);
  assert.deepEqual([m.file, m.args], ['/usr/bin/open', ['-a', 'Terminal']]);
  assert.ok(m.text.includes(`cd '/home/j/it'\\''s $(touch x) \`y\`' || exit 1\n'claude' '--agent' 'o'\\''neil'\n`), m.text);
  assert.ok(m.text.includes('ANTHROPIC_*') && m.text.includes('unset "$v"') && !m.text.includes('\r'));
  assert.deepEqual(s.terminal(o, LIN, (f) => f === '/usr/bin/konsole').args, ['-e']);
  assert.equal(s.terminal(o, LIN, () => false), null);
});

// The script itself, with the sh of this computer. On Windows there is usually none.
test('the script for a terminal runs, without the keys', { skip: process.platform === 'win32' && 'needs sh, so it runs on macOS and Linux' }, () => {
  const dir = path.join(ROOT, "it's $(x)"), f = path.join(ROOT, 'open.command');
  fs.mkdirSync(dir);
  fs.writeFileSync(f, s.terminal({ title: 't', dir, exe: process.execPath, args: ['-e', 'console.log(JSON.stringify([process.cwd(),Object.keys(process.env)]))'] }, MAC).text, { mode: 0o700 });
  const r = spawnSync(f, { encoding: 'utf8', input: '', env: { PATH: process.env.PATH, HOME: ROOT, SHELL: '/bin/sh', ANTHROPIC_API_KEY: 'k', MY_API_KEY: 'k', OPENAI_BASE_URL: 'x', CLAUDE_CONFIG_DIR: '/c', LANG: 'C' } });
  const [cwd, names] = JSON.parse(r.stdout.slice(r.stdout.indexOf('[')));
  assert.equal(cwd, fs.realpathSync(dir));
  assert.ok(names.includes('CLAUDE_CONFIG_DIR') && names.includes('LANG') && !names.some((n) => /ANTHROPIC|API_KEY|OPENAI/.test(n)), names.join());
  assert.ok(!fs.existsSync(f), 'it removes itself');
});

test('programs, Studio and folders', async () => {
  assert.deepEqual([s.exe('claude', WIN), s.exe('claude', MAC), s.exe('claude', LIN)], ['claude.exe', 'claude', 'claude']);
  assert.match(s.installLine('claude', LIN), /^curl .*install\.sh \| bash$/); assert.match(s.installLine('grok', WIN), /^irm /);
  assert.ok(s.folders(MAC).includes('/opt/homebrew/bin') && s.homes('claude', MAC)[0].endsWith(path.join('.local', 'bin')));
  assert.equal(s.studioServer(MAC, () => true).file, '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP');
  const none = s.studioServer(LIN); assert.deepEqual([none.there(), none.never], [false, true]);
  const asked = []; const run = (answer) => (f, a, _o, cb) => { asked.push([f, ...a]); cb(answer ? null : new Error('1'), answer); };
  assert.deepEqual([await s.studioOpen(MAC, run('412\n')), await s.studioOpen(MAC, run('')), await s.studioOpen(LIN, run('1'))], [true, false, false]);
  assert.deepEqual(asked, [['/usr/bin/pgrep', '-x', 'RobloxStudio'], ['/usr/bin/pgrep', '-x', 'RobloxStudio']]);
  assert.deepEqual(['win32', 'darwin', 'linux'].map((p) => s.programFolders('u', p).map((d) => path.basename(d)).join()), ['AppData', 'Library', '.config,.cache,.local']);
  assert.deepEqual(s.about(MAC), { os: 'mac', name: 'macOS', files: 'Finder', key: 'Cmd' });
});

test('a program is ended together with what it started', async () => {
  const child = spawn(process.execPath, ['-e', 'const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); console.log(c.pid); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'], ...s.group(process.platform) });
  const pid = Number(await new Promise((ok) => child.stdout.once('data', (d) => ok(String(d)))));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.ok(alive()); s.endTree(child); await until(() => !alive() && (child.exitCode !== null || child.signalCode));
});

test('watching a folder with one watcher for each folder', async () => {
  const dir = path.join(ROOT, 'watched'), seen = [];
  fs.mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(dir, 'a', `${i}.md`), 'x');
  const w = s.watch(dir, true, (f) => seen.push(f), LIN);
  try {
    assert.equal(w.size, 3, 'files cost nothing');
    fs.writeFileSync(path.join(dir, 'a', 'b', 'deep.md'), 'x'); await until(() => seen.includes(path.join('a', 'b', 'deep.md')));
    fs.mkdirSync(path.join(dir, 'new')); fs.writeFileSync(path.join(dir, 'new', 'first.md'), 'x'); await until(() => seen.includes(path.join('new', 'first.md')) && w.size === 4);
    fs.writeFileSync(path.join(dir, 'new', 'later.md'), 'x'); await until(() => seen.includes(path.join('new', 'later.md')));
  } finally { w.close(); }
  assert.equal(w.size, 0);
});

/* ---------- keys: a new engine each time, with the pretend security or secret-tool ---------- */
const KEY = 'sk-hive-test-Zq83kfPw0aLmXv71';
const vault = (home) => path.join(home, 'fake-keychain.json');
function engine(p, home, code, more = {}) {
  const r = spawnSync(process.execPath, ['-e', `const keys = require('./lib/keys'); (async () => { ${code} })().catch((e) => { console.log('ERR ' + e.message); })`], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: { ...process.env, HIVE_HOME: home, HIVE_PLATFORM: p, HIVE_KEYCHAIN_FAKE: path.join(__dirname, 'fake-system.js'), ...more } });
  assert.equal(r.stderr, '');
  return r.stdout.trim();
}
const lock = `const a = await keys.lock('${KEY}'), b = await keys.lock('${KEY}'); console.log(JSON.stringify([a, b, keys.note()]))`;
const unlock = (v) => `console.log(await keys.unlock(${JSON.stringify(v)}))`;
for (const p of [MAC, LIN]) test(`${p}: one master key in the keychain, and only locked text on the disk`, () => {
  const home = path.join(ROOT, 'keys ' + p); fs.mkdirSync(home);
  const [a, b, note] = JSON.parse(engine(p, home, lock));
  assert.ok(a.startsWith('v1:') && a !== b && note === '' && !Buffer.from(a.slice(3), 'base64').includes(KEY));
  assert.equal(engine(p, home, unlock(a) + ';' + unlock(b)), `${KEY}\n${KEY}`, 'the next engine can read it');
  const v = JSON.parse(fs.readFileSync(vault(home), 'utf8')), master = Object.values(v.items);
  assert.equal(master.length, 1);
  assert.ok(!JSON.stringify(v.seen).includes(master[0]) && !JSON.stringify(v).includes(KEY), 'the master key was on no command line, and the key went nowhere');
  assert.equal(v.seen.filter((x) => /find|lookup/.test(x[1])).length, 2, 'asked once by each engine');
  assert.ok(!fs.readFileSync(path.join(home, 'data', 'keychain.txt'), 'utf8').includes(master[0]));
  for (const bad of [a.slice(0, -8) + 'AAAAAAA=', 'v1:', 'AQAAANCMnd8BFdERjHoAwE']) assert.match(engine(p, home, unlock(bad)), /^ERR .*Paste the key again/);
  // The keychain says no: the item is not replaced, nothing is written in the clear, and the person hears it.
  fs.writeFileSync(vault(home), JSON.stringify({ ...v, locked: true }));
  assert.match(engine(p, home, unlock(a)), /^ERR .*(keychain|keyring).*Unlock it/);
  const [c, , said] = JSON.parse(engine(p, home, lock));
  assert.match(c, /^session:[0-9a-f]{24}$/); assert.match(said, /does not save your keys/);
  assert.match(engine(p, home, unlock(c)), /^ERR .*only until it closed.*Paste the key again/);
  fs.writeFileSync(vault(home), JSON.stringify(v));
  assert.equal(engine(p, home, unlock(a)), KEY, 'unlocked again, everything is still there');
  assert.ok(!fs.readdirSync(path.join(home, 'data')).some((f) => fs.readFileSync(path.join(home, 'data', f), 'utf8').includes(KEY)));
});
test('without a keychain a key lives as long as the engine', () => {
  const home = path.join(ROOT, 'none'); fs.mkdirSync(home);
  assert.equal(engine(LIN, home, `console.log(await keys.unlock(await keys.lock('${KEY}')))`, { HIVE_KEYCHAIN_FAKE: '' }), KEY);
});

test('a ticket opens the door once', () => {
  const door = require('../lib/door'), dir = path.join(ROOT, 'door'); fs.mkdirSync(dir);
  const t = door.make(dir);
  assert.deepEqual([door.take(dir, 'x'), door.take(dir, ''), door.take(dir, '0'.repeat(64)), door.take(dir, t), door.take(dir, t)], [false, false, false, true, false]);
  const old = door.make(dir); fs.writeFileSync(path.join(dir, 'ticket.json'), JSON.stringify({ t: old, until: Date.now() - 1 })); assert.equal(door.take(dir, old), false);
});

test('the pack for macOS and Linux: no tests, nothing personal, and tar can open it', () => {
  const { pack } = require('../../build/pack.js'), out = path.join(ROOT, 'pack'), r = pack({ out });
  const x = path.join(ROOT, 'un pack'); fs.mkdirSync(x);
  const tar = spawnSync(process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xzf', r.file, '-C', x], { encoding: 'utf8' }); assert.equal(tar.status, 0, tar.stderr);
  const app = path.join(x, 'hive', 'app');
  assert.ok(fs.existsSync(path.join(app, 'server.js')) && !fs.existsSync(path.join(app, 'test')) && !fs.readFileSync(path.join(x, 'hive', 'install.sh'), 'utf8').includes('\r'));
  assert.deepEqual(fs.readFileSync(path.join(app, 'public', 'img', 'mark.png')), fs.readFileSync(path.join(__dirname, '..', 'public', 'img', 'mark.png')));
  assert.equal(pack({ out: path.join(ROOT, 'again') }).sha, r.sha, 'the same files give the same pack');
  assert.throws(() => pack({ out, notInside: ['Hive is running at'] }), /Something personal/);
});

/* ---------- updates on macOS and Linux ---------- */
test('an update unpacks the pack and hands over to install.sh', async () => {
  const http = require('http'), crypto = require('crypto'), file = fs.readFileSync(path.join(ROOT, 'pack', 'hive-app.tar.gz'));
  const web = http.createServer((q, r) => r.end(q.url === '/latest' ? JSON.stringify({ tag_name: 'v9.1.0', body: '', assets: [{ name: 'Hive-Setup.exe', size: 5, digest: 'sha256:' + '0'.repeat(64), browser_download_url: base + 'Hive-Setup.exe' }, { name: 'hive-app.tar.gz', size: file.length, digest: 'sha256:' + crypto.createHash('sha256').update(file).digest('hex'), browser_download_url: base + 'hive-app.tar.gz' }] }) : file));
  await new Promise((ok) => web.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${web.address().port}/`, home = path.join(ROOT, 'up date');
  const code = `const u = require('./lib/update'), { EventEmitter } = require('events'); u.begin({ version: '2.1.0', busy: () => false, ...(process.platform === 'win32' ? { tar: process.env.SystemRoot + '/System32/tar.exe' } : {}), run: (f, a) => { const c = new EventEmitter(); c.unref = () => {}; setTimeout(() => { require('fs').writeFileSync(u.LOG, 'FAILED: The disk is full.'); c.emit('exit', 1); console.log(JSON.stringify([f, a, u.state().error])); process.exit(); }, 50); return c; } }); u.routes.POST['/api/update/check']().then(() => u.routes.POST['/api/update/start']());`;
  const out = await new Promise((ok) => { let t = ''; const c = spawn(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), env: { ...process.env, HIVE_PLATFORM: LIN, HIVE_HOME: home, HIVE_UPDATE_FROM: base + 'latest' } }); c.stdout.on('data', (d) => { t += d; }); c.stderr.on('data', (d) => { t += d; }); c.on('close', () => ok(t)); });
  web.closeAllConnections(); web.close();
  const [f, args, error] = JSON.parse(out), script = path.join(home, 'data', 'update', 'new', 'hive', 'install.sh');
  assert.deepEqual([f, args, error], ['/bin/sh', [script, '--target', home, '--quiet', '--no-open', '--log', path.join(home, 'data', 'update.log'), '--no-shortcuts'], 'The disk is full.']);
  assert.ok(fs.existsSync(script));
});
