'use strict';
/* Updates. Asks GitHub once a day which Hive is the newest. After a click it gets the setup file, checks it and starts it.
   Setup swaps the app and starts the engine again, and the open window comes back by itself (build/Setup.cs).
   On macOS and Linux the file is hive-app.tar.gz, and the install.sh in it does what Setup does on Windows (build/install.sh).
   data/update.json: { off, checked, found, trying }. trying is the version Setup was started for, so the next engine can tell how it went. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const S = require('./store');
const system = require('./system');
const bus = require('./bus');

const REPO = 'zen1-1development/hive', WINDOWS = system.kind() === 'windows', ASSET = WINDOWS ? 'Hive-Setup.exe' : 'hive-app.tar.gz', DAY = 864e5, MOST = 300e6;
const TEST = (process.env.HIVE_DRY && process.env.HIVE_UPDATE_FROM) || ''; // a pretend GitHub on this PC, only for tests
const LATEST = TEST || `https://api.github.com/repos/${REPO}/releases/latest`;
const FILES = TEST ? new URL('/', TEST).href : `https://github.com/${REPO}/releases/download/`;
const FILE = path.join(S.DATA, 'update.json'), LOG = path.join(S.DATA, 'update.log'), DIR = path.join(S.DATA, 'update');
const EXE = path.join(DIR, WINDOWS ? 'Hive Setup.exe' : ASSET);
const HERE = path.join(__dirname, '..');

const numbers = (v) => { const m = /^v?(\d{1,5})\.(\d{1,5})(?:\.(\d{1,5}))?$/.exec(String(v || '').trim()); return m && [+m[1], +m[2], +(m[3] || 0)]; };
function newer(a, b) {
  const x = numbers(a), y = numbers(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
const VERSION = require('../package.json').version;
const use = { version: VERSION, busy: () => false, run: (file, args) => spawn(file, args, { detached: true, windowsHide: true, stdio: 'ignore', cwd: os.tmpdir(), ...(WINDOWS ? {} : { env: { ...process.env, HIVE_NODE: process.execPath } }) }), tar: WINDOWS ? '' : 'tar' };

let kept = null;
function saved() {
  if (!kept) { const v = S.readJson(FILE, {}); kept = v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  return kept;
}
const keep = (patch) => { S.writeJson(FILE, Object.assign(saved(), patch)); };
const found = () => { const f = saved().found; return f && newer(f.version, use.version) && /^[0-9a-f]{64}$/.test(f.sha) && String(f.url).startsWith(FILES) ? f : null; };

let step = '', got = 0, error = '', done = '', failed = false, stop = null, asking = null;

/* ---------- is there a newer one? ---------- */
// The points of the release text, as plain words.
const points = (text) => String(text || '').split('\n').map((l) => /^\s*[-*]\s+(.+)/.exec(l.slice(0, 1000))?.[1]).filter(Boolean)
  .map((l) => l.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]+/g, '').trim().slice(0, 200)).filter(Boolean).slice(0, 8);
function read(r) {
  const n = numbers(r?.tag_name);
  if (!n) throw new S.Fail(502, 'GitHub did not say which version is the newest.');
  const version = n.join('.');
  if (!newer(version, use.version)) return null;
  const a = (Array.isArray(r.assets) ? r.assets : []).find((x) => x?.name === ASSET && x.state !== 'starter');
  const sha = /^sha256:([0-9a-f]{64})$/i.exec(a?.digest || '')?.[1]?.toLowerCase();
  if (!a || !sha || !String(a.browser_download_url).startsWith(FILES) || !Number.isSafeInteger(a.size) || a.size < 1 || a.size > MOST) throw new S.Fail(502, `Hive ${version} is out, but its setup file is not ready. Try again later.`);
  return { version, sha, size: a.size, url: a.browser_download_url, notes: points(r.body) };
}
async function text(res, most) {
  const parts = []; let n = 0;
  for await (const c of res.body) { n += c.length; if (n > most) throw new S.Fail(502, 'GitHub sent an answer that is too long.'); parts.push(c); }
  return Buffer.concat(parts).toString('utf8');
}
async function look() {
  let res;
  try { res = await fetch(LATEST, { headers: { 'User-Agent': 'Hive', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) }); }
  catch { throw new S.Fail(502, 'Hive could not reach GitHub. Check your internet connection.'); }
  if (res.status === 403 || res.status === 429) throw new S.Fail(502, 'GitHub is answering too many questions right now. Try again in an hour.');
  if (!res.ok) throw new S.Fail(502, `GitHub did not answer as expected (${res.status}). Try again later.`);
  let r;
  try { r = JSON.parse(await text(res, 2e6)); } catch (e) { throw e instanceof S.Fail ? e : new S.Fail(502, 'GitHub did not answer as expected. Try again later.'); }
  const f = read(r);
  if (!step) keep({ checked: Date.now(), found: f });
  return state();
}
const check = () => (asking ||= look().finally(() => { asking = null; }));

/* ---------- getting it and starting Setup ---------- */
const fail = (words) => { step = ''; error = words; stop = null; bus.changed(); };
async function fetchFile(f) {
  S.mkdir(DIR);
  const half = EXE + '.part';
  stop = new AbortController();
  const { signal } = stop;
  let quiet, out;
  const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => stop?.abort(new S.Fail(502, 'The download stopped. Check your internet connection and try again.')), 60000); };
  try {
    alive();
    const res = await fetch(f.url, { headers: { 'User-Agent': 'Hive' }, signal });
    if (!TEST && !/^https:\/\/([\w-]+\.)*(github\.com|githubusercontent\.com)\//.test(res.url)) throw new S.Fail(502, 'The download went to another website, so Hive stopped it.');
    if (!res.ok) throw new S.Fail(502, `GitHub did not give the file (${res.status}). Try again later.`);
    const sum = crypto.createHash('sha256');
    out = await fs.promises.open(half, 'w');
    for await (const c of res.body) {
      got += c.length;
      if (got > f.size) break;
      sum.update(c); await out.writeFile(c); alive();
    }
    await out.close(); out = null;
    if (got !== f.size || sum.digest('hex') !== f.sha) throw new S.Fail(502, 'The file did not arrive in one piece, so Hive did not use it. Try again.');
    fs.renameSync(half, EXE);
  } catch (e) {
    if (signal.aborted) throw signal.reason;
    if (e instanceof S.Fail) throw e;
    throw new S.Fail(502, e.code === 'ENOSPC' ? 'The disk is full. The update needs about 300 MB for a moment.' : 'The download did not work. Check your internet connection and try again.');
  } finally { clearTimeout(quiet); await out?.close().catch(() => {}); try { fs.rmSync(half, { force: true }); } catch { /* next time */ } }
}
// Is this the Hive that was installed? On macOS and Linux part of the path may be a link, and Node gives the real one.
const real = (d) => { try { return fs.realpathSync(d); } catch { return path.resolve(d); } };
const inPlace = () => (WINDOWS ? path.resolve(HERE).toLowerCase() === path.resolve(S.HOME, 'app').toLowerCase() : real(HERE) === real(path.join(S.HOME, 'app')));
const whole = (f) => { try { return fs.statSync(EXE).size === f.size && crypto.createHash('sha256').update(fs.readFileSync(EXE)).digest('hex') === f.sha; } catch { return false; } };
const WORKING = 'A team is still working. Update when it is done.';

function start() {
  if (step) return state();
  const f = found();
  if (!f) throw new S.Fail(400, 'There is no newer Hive.');
  if (!TEST && !inPlace()) throw new S.Fail(400, 'This Hive was started from its source folder, so it cannot update itself.');
  if (use.busy()) throw new S.Fail(409, WORKING);
  step = 'download'; got = 0; error = ''; failed = false;
  (async () => {
    if (whole(f)) got = f.size; else await fetchFile(f);
    if (use.busy()) throw new S.Fail(409, WORKING); // one may have started meanwhile. The file waits here.
    await install(f);
  })().catch((e) => fail(e === CANCEL ? '' : e instanceof S.Fail ? e.message : 'The update did not work. Try again.'));
  return state();
}
const CANCEL = new Error('cancelled');
function cancel() { if (step === 'download') stop?.abort(CANCEL); }

function reason() {
  const said = S.exists(LOG) ? /^FAILED: (?!System\.)(.{1,300})/m.exec(S.read(LOG))?.[1] : '';
  return said ? said.trim() : WINDOWS ? 'Windows did not let Setup replace the files of Hive. Try again in a minute.' : 'The files of Hive could not be replaced. Try again in a minute.';
}
// Takes the pack apart next to itself. Its digest was right, so it is what was released.
const unpack = () => new Promise((ok, no) => {
  const to = path.join(DIR, 'new');
  fs.rmSync(to, { recursive: true, force: true });
  S.mkdir(to);
  execFile(use.tar, ['-xzf', EXE, '-C', to], { windowsHide: true, timeout: 120000, env: S.cleanEnv() }, (e) => (e || !S.exists(path.join(to, 'hive', 'install.sh')) ? no(new S.Fail(500, 'The update could not be unpacked. Is the disk full?')) : ok(path.join(to, 'hive', 'install.sh'))));
});
async function install(f) {
  step = 'install'; stop = null;
  try { fs.rmSync(LOG, { force: true }); } catch { /* Setup adds to it */ }
  keep({ trying: f.version });
  const over = (words) => { if (step !== 'install') return; keep({ trying: undefined }); fail(words); };
  let p, script;
  if (!WINDOWS) try { script = await unpack(); } catch (e) { return over(e.message); }
  const blocked = `${system.NAME} did not let Hive start the update. Get the new version from the Hive website instead.`;
  const [file, first] = WINDOWS ? [EXE, []] : ['/bin/sh', [script]];
  try { p = use.run(file, [...first, '--target', S.HOME, '--quiet', '--no-open', '--log', LOG, ...(process.env.HIVE_DRY ? ['--no-shortcuts'] : [])]); } catch { return over(blocked); }
  p.on('error', () => over(blocked));
  // When all goes well Setup stops this engine first, so hearing from it here means that it gave up.
  p.on('exit', (code) => over(code === 2 ? WINDOWS ? 'Hive Setup is already open. Close it and try again.' : 'Another install of Hive is still busy. Try again in a minute.' : reason()));
  p.unref();
  bus.changed();
}

/* ---------- after a start ---------- */
function begin(o) {
  Object.assign(use, o);
  const { trying } = saved();
  if (trying) {
    if (newer(trying, use.version)) failed = true; else done = use.version;
    keep({ trying: undefined });
  }
  if (saved().found && !found()) keep({ found: null });
  // Setup may still be closing, and it can't be deleted until then.
  setTimeout(() => { if (!step) try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* next time */ } }, 20000).unref();
  if (process.env.HIVE_DRY && !TEST) return;
  const daily = () => { const at = saved().checked || 0; if (!saved().off && !step && (Date.now() - at > DAY || at > Date.now())) check().then(() => bus.changed(), () => {}); };
  setTimeout(daily, TEST ? 50 : 15000).unref();
  setInterval(daily, 36e5).unref();
}

function state() {
  const f = found();
  return { on: !saved().off, checked: saved().checked || 0, found: f && { version: f.version, size: f.size, notes: f.notes || [] }, step, got, error: failed ? reason() : error, done };
}
const routes = {
  GET: { '/api/update': () => state() },
  POST: {
    '/api/update/check': () => check(),
    '/api/update/start': () => start(),
    '/api/update/cancel': () => cancel(),
    '/api/update/auto': (b) => { keep({ off: b.on === false }); return state(); },
    '/api/update/seen': () => { done = ''; error = ''; failed = false; },
  },
};
module.exports = { routes, state, begin, busy: () => !!step, newer, read, LATEST, EXE, LOG };
