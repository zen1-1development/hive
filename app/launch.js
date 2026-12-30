'use strict';
// Started by Hive.exe, or by the hive script on macOS and Linux: makes sure the engine is running, then opens the window.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const system = require('./lib/system');
const door = require('./lib/door');

const HOME = process.env.HIVE_HOME || path.join(process.env.HIVE_USER || os.homedir(), 'Hive');
const DATA = path.join(HOME, 'data');
const RUNNING = path.join(DATA, 'running.json');
const VERSION = require('./package.json').version;
const QUIET = process.argv.includes('--no-window');
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const running = () => { try { return JSON.parse(fs.readFileSync(RUNNING, 'utf8')); } catch { return null; } };

function ping(port, ask = '') {
  return new Promise((ok) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/ping' + (ask && '?ask=' + ask), timeout: 1200 }, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; });
      res.on('end', () => { try { const v = JSON.parse(s); ok(v.app === 'hive' ? v : null); } catch { ok(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => ok(null));
  });
}

async function alive() {
  // running.json can be old, and by now anybody's program may answer on that port, also one of another account that pretends to be Hive.
  // Only an engine that can read our key can answer the random number, for this port and with its own process number.
  const r = running(), ask = door.random(), key = door.key(DATA);
  const found = r && Number.isInteger(r.port) ? await ping(r.port, ask) : null;
  if (!found || !Number.isInteger(r.pid)) return null;
  if (key && Number.isInteger(found.pid) && door.same(found.proof, door.prove(key, ask, r.port, found.pid, found.version))) return { ...r, pid: found.pid, version: found.version };
  return (!found.pid || found.pid === r.pid) && oldEngine(r.pid) ? { ...r, version: '' } : null;
}
// Up to 2.1 an engine did not know that answer, so look at the process itself: Node with the server.js of this folder. It only gets stopped.
// Those versions were only for Windows.
function oldEngine(pid) {
  if (system.kind() !== 'windows') return false;
  const p = spawnSync(system.tool('WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "Name = 'node.exe' AND ProcessId = ${pid}").CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  return (p.stdout || '').toLowerCase().includes(path.join(HOME, 'app', 'server.js').toLowerCase());
}

// Two quick double-clicks must not start two engines.
const LOCK = path.join(DATA, 'starting.lock');
async function engine() {
  fs.mkdirSync(DATA, { recursive: true });
  system.closeOff(HOME);
  for (;;) {
    try { fs.closeSync(fs.openSync(LOCK, 'wx')); break; } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e;
      let age = 0;
      try { age = Date.now() - fs.statSync(LOCK).mtimeMs; } catch { /* just released */ }
      if (age > 15000) fs.rmSync(LOCK, { force: true });
      await wait(100);
    }
  }
  try { return await start(); } finally { fs.rmSync(LOCK, { force: true }); }
}
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_PID|CLAUDE_AGENT_.*|ANTHROPIC_BASE_URL)$/i.test(k)));

async function start() {
  let now = await alive();
  if (now && now.version === VERSION) return now;
  if (now && Number.isInteger(now.pid)) {
    try { process.kill(now.pid); } catch { /* already gone */ }
    for (let i = 0; i < 20 && await ping(now.port); i++) await wait(100);
  }
  try { fs.rmSync(RUNNING, { force: true }); } catch { /* the engine rewrites it */ }
  const log = fs.openSync(path.join(DATA, 'engine.log'), 'w');
  spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: HOME, detached: true, windowsHide: true, stdio: ['ignore', log, log], env: ENV }).unref();
  for (const end = Date.now() + 10000; Date.now() < end;) {
    now = await alive();
    if (now) return now;
    await wait(20);
  }
  throw new Error(`Hive's engine did not start. Details: ${path.join(DATA, 'engine.log')}`);
}

engine().then(async ({ port }) => {
  const url = `http://127.0.0.1:${port}/`;
  if (QUIET) return console.log(url);
  for (let i = 0; i < 100 && door.waiting(DATA); i++) await wait(100); // another window is just opening with its own ticket
  // A ticket that works once, and never the key (lib/door.js). Everybody on a Mac or a Linux PC can read a command line, so there it is not on it.
  const to = `${url}?k=${door.make(DATA)}`;
  const plan = system.appWindow(system.kind() === 'windows' ? to : door.page(DATA, 'open', to), path.join(DATA, 'window'));
  if (process.env.HIVE_DRY) return console.log(JSON.stringify([plan.file, ...plan.args])); // a test only hears what would be opened
  system.go({ ...plan, options: { env: ENV } }, () => { console.error(`Hive found no browser. Hive runs at ${url}. Install Chrome, Edge, Chromium or Brave, then open Hive again.`); process.exitCode = 1; });
}).catch((e) => { console.error(e.message); process.exitCode = 1; });
