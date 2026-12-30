'use strict';
// Hive's engine: a small local web server. It only listens on this PC (127.0.0.1).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./lib/store');
const system = require('./lib/system');
const door = require('./lib/door');
const settings = require('./lib/settings');
const memory = require('./lib/memory');
const agents = require('./lib/agents');
const bus = require('./lib/bus');
const optional = (f) => (S.exists(path.join(__dirname, f)) ? require(path.join(__dirname, f)) : null);
const templates = optional('templates.js') || [];
const crews = optional('crews.js') || [];
const parts = Object.fromEntries(['connections', 'bridge', 'plans', 'chatgpt', 'studio', 'usage', 'thumbs', 'allow', 'chat', 'sync', 'share', 'projects', 'knowledge', 'tasks', 'changes', 'backup', 'update', 'stats'].map((n) => [n, optional(`lib/${n}.js`)]).filter(([, m]) => m));

const VERSION = require('./package.json').version;
const PUBLIC = path.join(__dirname, 'public');
const sum = (v) => crypto.createHash('sha1').update(v).digest('hex').slice(0, 16);
const STAY = process.argv.includes('--stay') || !!process.env.HIVE_STAY;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.webmanifest': 'application/manifest+json' };

// First start: put the starter notes in place. Never overwrites a memory that exists.
const seed = path.join(__dirname, 'memory-seed');
if (!S.isDir(S.MEMORY) && S.isDir(seed)) fs.cpSync(seed, S.MEMORY, { recursive: true });
S.mkdir(S.MEMORY);
system.closeOff(S.HOME); // before the key of the door is made, also when the engine was started without launch.js

// How many chats and tasks have news, and the most urgent kind of it.
const urgent = (list) => ['ask', 'error', 'done'].find((k) => list.includes(k)) || '';
const dots = () => { const c = parts.chat?.dots() || [], t = parts.tasks?.dots() || []; return { chats: c.length, tasks: t.length, kind: urgent(c), taskKind: urgent(t) }; };
const state = () => ({
  version: VERSION, system: system.about(), home: S.HOME, memoryPath: S.MEMORY, look: settings.get().look,
  scopes: agents.scopes().map(({ root, ...s }) => ({ ...s, agentsPath: path.join(root, 'agents') })),
  agents: agents.list().map((a) => ({ ...a, color: a.color || a.autoColor })), topics: memory.topics(), notes: memory.list(), libraries: memory.libraryState(), templates: templates.map(({ body, ...t }) => t),
  trash: S.listTrash(), skill: memory.skillOn(), crews,
  ...Object.fromEntries(Object.entries(parts).filter(([, m]) => m.state).map(([n, m]) => [n, m.state()])),
  dots: dots(),
});

function reveal(file, how) {
  if (process.env.HIVE_DRY) return;
  system.reveal(file, how);
}

const GET = {
  '/api/ping': (q, req) => ({ app: 'hive', version: VERSION, pid: process.pid, ...(/^[0-9a-f]{64}$/.test(q.ask) ? { proof: door.prove(KEY, q.ask, req.socket.localPort, process.pid, VERSION) } : {}) }), // proof: only the real engine can make it (lib/door.js)
  '/api/door/pass': () => ({ pass: DOOR ? PASS : '' }),
  '/api/state': state,
  '/api/agent': (q) => agents.one(q.id),
  '/api/template': (q) => templates.find((t) => t.id === q.id) || (() => { throw new S.Fail(404, 'No such starter.'); })(),
  '/api/note': (q) => memory.one(q.id),
  '/api/library': (q) => memory.libraryNotes(q),
  '/api/library/note': (q) => memory.libraryNote(q.lib, q.id),
  '/api/search': (q) => memory.search(q.q),
  '/api/folders': (q) => settings.browse(q.path),
};
const POST = {
  // A window went to the background or came back. w is the name it gave itself in /api/events?w=
  '/api/window': ({ w, hidden: gone }) => { if (typeof w !== 'string' || !w || ![...clients].some((c) => c.hiveWindow === w)) return; if (gone === true) hidden.add(w); else hidden.delete(w); },
  '/api/agent/save': (b) => agents.save(b),
  '/api/agent/raw': (b) => agents.saveRaw(b.id, b.text, b.mtime, b.force),
  '/api/agent/delete': (b) => ({ trash: agents.remove(b.id) }),
  '/api/agent/pause': (b) => agents.pause(b.id, !!b.paused),
  '/api/agent/copy': (b) => agents.copyTo(b.id, b.scope, !!b.move),
  '/api/agent/launch': (b) => agents.launch(b.id, b.project),
  '/api/note/save': (b) => memory.save(b),
  '/api/note/pin': (b) => memory.pin(b.id, !!b.on),
  '/api/note/delete': (b) => ({ trash: memory.remove(b.id) }),
  '/api/topic/save': (b) => { const r = memory.saveTopic(b); if (b.old && b.old !== r.name) agents.renameTopic(b.old, r.name); return r; },
  '/api/topic/delete': (b) => memory.removeTopic(b.name),
  '/api/library/add': (b) => { settings.addLibrary(b.path, b.name); memory.loadLibraries(); },
  '/api/library/remove': (b) => { settings.removeLibrary(b.id); memory.loadLibraries(); },
  '/api/library/reload': (b) => memory.reloadLibrary(b.id),
  '/api/project/add': (b) => { settings.addProject(b.path, b.name); watch(); },
  '/api/project/remove': (b) => { settings.removeProject(b.path); watch(); },
  '/api/project/rename': (b) => settings.renameProject(b.path, b.name),
  '/api/look': (b) => (b.reset ? settings.resetLook() : settings.setLook(b)),
  '/api/skill': (b) => memory.setSkill(!!b.on),
  '/api/restore': (b) => agents.restore(b.id),
  '/api/open': (b) => {
    if (b.agent) return reveal(agents.find(b.agent).file, b.how);
    if (b.note) return reveal(memory.find(b.note).file, b.how);
    if (b.library) return reveal(memory.libraryNote(b.library, b.id).file, b.how);
    if (b.memory) return reveal(S.MEMORY);
    if (b.project && settings.get().projects.some((p) => p.path === b.project)) return reveal(b.project);
    throw new S.Fail(404, 'Nothing to open.');
  },
};
const STREAM = {}, LIMITS = {}, RAW = {};
for (const m of [agents, ...Object.values(parts)]) { Object.assign(GET, m.routes?.GET); Object.assign(POST, m.routes?.POST); Object.assign(STREAM, m.stream); Object.assign(LIMITS, m.limits); Object.assign(RAW, m.raw); }

/* ---------- live updates ---------- */
const clients = new Set(), hidden = new Set(); // hidden: windows that said nobody can see them now
const watched = () => [...clients].some((c) => !hidden.has(c.hiveWindow));
let emptySince = Date.now();
const tell = (what) => { for (const c of clients) c.write(`data: ${what}\n\n`); };
let pending = null;
const changed = () => { clearTimeout(pending); pending = setTimeout(() => tell('changed'), 250); };
bus.listen(() => changed());
let watchers = [];
function watch() {
  watchers.forEach((w) => w.close());
  watchers = [];
  const add = (dir, recursive, filter) => {
    if (!S.isDir(dir)) return;
    try {
      watchers.push(system.watch(dir, recursive, (f) => { if (!f || filter(f)) changed(); }));
    } catch { /* folder went away */ }
  };
  add(S.MEMORY, true, (f) => !f.endsWith('.hive-tmp'));
  for (const s of agents.scopes()) {
    add(path.join(s.root, 'agents'), true, (f) => f.endsWith('.md'));
    add(path.join(s.root, 'agents-paused'), true, (f) => f.endsWith('.md'));
    add(s.root, false, (f) => { if (/^agents(-paused)?$/.test(f)) { setTimeout(watch, 400); return true; } return false; });
  }
}

/* ---------- the door ----------
   Hive's own window brings a ticket that works once (launch.js makes it) and gets a cookie that is only good for this run of the engine.
   Other programs and other accounts on this PC get nothing. data/door.txt holds the key: it makes the proofs and is never sent anywhere.
   After a restart an open window knocks (js/core.js): both sides show that they know PASS, without saying it, and the window gets the new cookie. */
const DOOR = !process.env.HIVE_DRY || !!process.env.HIVE_DOOR, COOKIE = door.random();
let old = ''; // up to Hive 2.1 the cookie was the key itself. A window that was open during the update may come in with it, in this run only.
const KEY = doorKey(), PASS = door.mac(KEY, 'page');
function doorKey() {
  let key = door.key(S.DATA);
  if (/^2:[0-9a-f]{64}$/.test(key)) return key;
  if (/^[0-9a-f]{64}$/.test(key)) old = key;
  key = '2:' + door.random();
  S.write(path.join(S.DATA, 'door.txt'), key);
  return key;
}
const cookie = () => `hive=${COOKIE}; HttpOnly; SameSite=Strict; Path=/`;
function mayEnter(req, res) {
  if (!DOOR) return true;
  const mine = (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter(([k]) => k === 'hive').map(([, v]) => v);
  if (mine.some((v) => door.same(v, COOKIE))) return true;
  if (!old || !mine.some((v) => door.same(v, old))) return false;
  res.setHeader('Set-Cookie', cookie());
  return true;
}
const knocks = new Map(); // number -> until when it can be answered
function knock(ask, port) {
  for (const [n, until] of knocks) if (until < Date.now() || knocks.size > 50) knocks.delete(n);
  const number = door.random();
  knocks.set(number, Date.now() + 30000);
  return { number, proof: door.mac(PASS, 'engine', ask, number, port) };
}
const answers = (b, port) => { const until = knocks.get(b?.number); knocks.delete(b?.number); return until > Date.now() && door.same(b.proof, door.mac(PASS, 'window', b.number, port)); };

/* ---------- requests ---------- */
let PORT = 0;
const okHost = (h) => h === `127.0.0.1:${PORT}` || h === `localhost:${PORT}`;
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'", ...extra,
  });
  res.end(body);
}
// Not changed since the page asked last: the answer says only that, without the whole thing again.
function tagged(req, res, body, type, cache = 'no-cache') {
  const tag = `"${sum(body)}"`, more = { 'Cache-Control': cache, ETag: tag };
  return req.headers['if-none-match'] === tag ? send(res, 304, undefined, type, more) : send(res, 200, body, type, more);
}
/* The page's own files have an address with a stamp in it: /v/<stamp>/js/app.js. The browser may keep such a file for good, because another
   version of any file means another stamp. The modules find each other by relative addresses, so index.html is the only place that needs it. */
const stamp = () => sum(VERSION + S.walk(PUBLIC, () => true).sort().map((f) => { const st = fs.statSync(f); return `${f} ${st.size} ${st.mtimeMs}`; }).join('\n'));
const json = (res, status, v) => send(res, status, JSON.stringify(v ?? { ok: true }));

function body(req, most = 5e6) {
  return new Promise((ok, no) => {
    let size = 0; const parts = [];
    req.on('data', (c) => { size += c.length; if (size > most) { no(new S.Fail(413, 'That is too large.')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { no(new S.Fail(400, 'Bad request.')); } });
    req.on('error', no);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    // The tools of an agent that runs in Claude Code or Grok. It has its own guard, which is stricter than this one.
    if (parts.bridge && req.url.startsWith(parts.bridge.PATH)) return await parts.bridge.handle(req, res);
    // Other websites must not be able to talk to Hive.
    if (!okHost(req.headers.host || '')) return json(res, 403, { error: 'Forbidden' });
    const site = req.headers['sec-fetch-site'];
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/') && site && site !== 'same-origin' && site !== 'none') return json(res, 403, { error: 'Forbidden' });

    if (DOOR && url.pathname === '/' && url.searchParams.has('k')) {
      return send(res, 302, '', 'text/plain', { Location: '/', ...(door.take(S.DATA, url.searchParams.get('k')) ? { 'Set-Cookie': cookie() } : {}) });
    }
    if (DOOR && url.pathname === '/api/door') {
      const ask = url.searchParams.get('ask');
      if (req.method === 'GET' && /^[0-9a-f]{64}$/.test(ask)) return json(res, 200, knock(ask, req.socket.localPort));
      if (req.method !== 'POST' || req.headers['x-hive'] !== '1' || !answers(await body(req, 1000), req.socket.localPort)) return json(res, 403, { error: 'Forbidden' });
      return send(res, 200, '{"ok":true}', undefined, { 'Set-Cookie': cookie() });
    }
    if (url.pathname.startsWith('/api/') && url.pathname !== '/api/ping' && !mayEnter(req, res)) return json(res, 403, { error: 'Close this window and open Hive from its icon.' });

    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 1500\n\n');
      res.hiveWindow = url.searchParams.get('w') || '';
      clients.add(res);
      req.on('close', () => { clients.delete(res); if (![...clients].some((c) => c.hiveWindow === res.hiveWindow)) hidden.delete(res.hiveWindow); if (!clients.size) emptySince = Date.now(); });
      return;
    }
    if (STREAM[url.pathname] && req.method === 'GET') {
      res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Connection', 'keep-alive');
      return STREAM[url.pathname](req, res, Object.fromEntries(url.searchParams));
    }
    if (req.method === 'POST') {
      const run = POST[url.pathname], raw = RAW[url.pathname];
      if (!run && !raw) return json(res, 404, { error: 'Not found' });
      if (req.headers['x-hive'] !== '1') return json(res, 403, { error: 'Forbidden' });
      const out = raw ? await raw(req) : await run(await body(req, LIMITS[url.pathname]));
      if (url.pathname.startsWith('/api/agent/') || /^\/api\/(restore|crew\/|share\/import|backup\/restore|games\/)/.test(url.pathname)) watch(); // a first agent creates new folders
      if (!/^\/api\/(chat\/|window$|share\/(look|export)$)/.test(url.pathname)) changed(); // chats have their own stream, and looking changes nothing
      return json(res, 200, out);
    }
    if (req.method !== 'GET') return json(res, 405, { error: 'Not allowed' });
    if (url.pathname === '/api/library/asset') {
      const file = memory.libraryAsset(url.searchParams.get('lib'), url.searchParams.get('name'));
      if (!file) return json(res, 404, { error: 'No such picture' });
      return send(res, 200, await fs.promises.readFile(file), TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
    }
    if (url.pathname === '/api/state') return tagged(req, res, JSON.stringify(state()), undefined, 'no-store'); // what is in it stays out of the browser's folder
    if (GET[url.pathname]) return json(res, 200, await GET[url.pathname](Object.fromEntries(url.searchParams), req));
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });

    let wanted;
    try { wanted = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); } catch { return send(res, 400, 'Bad address', 'text/plain'); }
    if (wanted.includes('\0')) return send(res, 400, 'Bad address', 'text/plain');
    const old = /^\/v\/([0-9a-f]{16})(\/.*)$/.exec(wanted);
    if (old) wanted = old[2];
    const file = path.join(PUBLIC, path.normalize(wanted));
    if (!file.startsWith(PUBLIC + path.sep) || !S.exists(file) || S.isDir(file)) return send(res, 404, 'Not found', 'text/plain');
    const type = TYPES[path.extname(file)] || 'application/octet-stream', data = await fs.promises.readFile(file);
    if (wanted === '/index.html') { const now = stamp(); return send(res, 200, data.toString().replace(/(href|src)="\/(js|css|fonts)\//g, (_m, a, dir) => `${a}="/v/${now}/${dir}/`), type); }
    // The stamp of another version still works, for a window that is open during an update, but the browser does not keep that.
    if (old) return send(res, 200, data, type, old[1] === stamp() ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {});
    return tagged(req, res, data, type);
  } catch (e) {
    if (!(e instanceof S.Fail)) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e instanceof S.Fail ? e.message : `Something went wrong: ${e.message}`, ...(e.extra || {}) });
  }
});

let port = Number(process.env.PORT || process.env.HIVE_PORT || 47811);
const last = port + 20;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && port < last) server.listen(++port, '127.0.0.1');
  else { console.error(e.message); process.exit(1); }
});
server.on('listening', () => {
  PORT = server.address().port;
  parts.bridge?.at(PORT);
  S.writeJson(path.join(S.DATA, 'running.json'), { port: PORT, pid: process.pid, version: VERSION });
  console.log(`Hive is running at http://127.0.0.1:${PORT}`);
  watch();
  memory.loadLibraries(() => tell('changed'));
  setTimeout(() => { try { state(); } catch { /* the page says it */ } }, 150).unref(); // reads the notes while the window is still opening
  parts.update?.begin({ version: VERSION, busy: () => Object.entries(parts).some(([n, m]) => n !== 'update' && m.busy?.()) });
});
server.listen(port, '127.0.0.1');

// Finds Studio again when it was closed and opened. Only while a window is open.
setInterval(() => parts.studio?.pulse(watched()), 15000).unref();

// Keep connections alive, and stop once every Hive window has been closed for a while.
setInterval(() => {
  for (const c of clients) c.write(': hi\n\n');
  door.sweep(S.DATA);
  if (Object.values(parts).some((m) => m.busy?.())) emptySince = Date.now(); // a team is still working
  if (!STAY && !clients.size && Date.now() - emptySince > 60000) process.exit(0);
}, 10000);
