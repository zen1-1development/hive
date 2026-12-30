'use strict';
// One file with everything you made in Hive: agents, notes, library, thumbnails, tasks and settings.
// Never in it: keys, connected AIs, chats. Backups are kept in <Hive>\backups.
const fs = require('fs');
const path = require('path');
const S = require('./store');
const system = require('./system');
const Z = require('./zip');
const settings = require('./settings');
const agents = require('./agents');
const memory = require('./memory');
const connections = require('./connections');
const { GAMES } = require('./projects');
const tasks = require('./tasks');
const knowledge = require('./knowledge');
const usage = require('./usage');
const thumbs = require('./thumbs');

const DIR = path.join(S.HOME, 'backups');
const FOLDERS = ['memory', 'library', 'thumbnails'];
const MANIFEST = 'hive-backup.json';
const EXT = '.zip';
const UPLOAD = 3.5e9;
const SAFETY = 'Before restore ';

const two = (n) => String(n).padStart(2, '0');
const when = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
// Never the name of a file that is there already, not even for two backups in one second.
function fresh(start) { const base = start + when(); let name = base + EXT; for (let i = 2; S.exists(path.join(DIR, name)); i++) name = `${base} (${i})${EXT}`; return name; }
const okName = (n) => typeof n === 'string' && n.endsWith(EXT) && n === path.basename(n) && !/[<>:"/\\|?*\x00-\x1f]/.test(n);
const pathOf = (name) => { const f = okName(name) && path.join(DIR, name); if (!f || !S.exists(f)) throw new S.Fail(404, 'That backup is not there any more.'); return f; };

// Every file of a folder, also in folders that start with a dot, but never through a link to somewhere else.
function files(root, match = () => true) {
  const out = [], stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    let items;
    try { items = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const it of items) {
      const r = rel ? rel + '/' + it.name : it.name;
      let dir = it.isDirectory(), file = it.isFile();
      // OneDrive marks its files as links, so ask the disk when the entry is unclear.
      if (!dir && !file) { try { const full = path.join(root, r), st = fs.statSync(full); dir = st.isDirectory() && !fs.lstatSync(full).isSymbolicLink(); file = st.isFile(); } catch { continue; } }
      if (dir) stack.push(r);
      else if (file && !it.name.endsWith('.hive-tmp') && match(r)) out.push(r);
    }
  }
  return out.sort();
}
const inside = (p, root) => (p + path.sep).toLowerCase().startsWith((root + path.sep).toLowerCase());

/* ---------- making one ---------- */
let working = false;
async function alone(run) {
  if (working) throw new S.Fail(409, 'Hive is already busy with a backup.');
  working = true;
  try { return await run(); } finally { working = false; }
}
async function build(name) {
  S.mkdir(DIR);
  const target = path.join(DIR, name), half = target + '.part';
  fs.rmSync(half, { force: true });
  const z = Z.create(half);
  const n = { agents: 0, memory: 0, library: 0, thumbnails: 0 }, missed = [];
  let turn = 0;
  const add = async (as, file) => {
    try {
      const st = fs.statSync(file);
      if (st.size > Z.FILE) { missed.push(as); return false; } // it could never be read back
      z.add(as, fs.readFileSync(file), st.mtimeMs);
    } catch (e) { if (e instanceof S.Fail) throw e; missed.push(as); return false; }
    if (++turn % 20 === 0) await new Promise(setImmediate); // the window stays alive meanwhile
    return true;
  };
  try {
    for (const s of agents.scopes()) for (const f of ['agents', 'agents-paused']) for (const r of files(path.join(s.root, f), (x) => /\.md$/i.test(x))) if (await add(`agents/${s.id}/${f}/${r}`, path.join(s.root, f, r))) n.agents++;
    for (const f of FOLDERS) for (const r of files(path.join(S.HOME, f))) if (await add(`${f}/${r}`, path.join(S.HOME, f, r)) && (f !== 'memory' || /\.md$/i.test(r)) && !(f === 'thumbnails' && r.includes('/')) && !r.startsWith('.')) n[f]++;
    if (S.exists(tasks.FILE)) await add('tasks.json', tasks.FILE);
    const { look, projects, libraries, icons, crew, allow, ...rest } = settings.get(); // allow: "always allow" is said on this PC, and never comes out of a file
    // Own libraries live inside Hive's folder, which may be somewhere else on the next PC.
    z.add('settings.json', JSON.stringify({ ...rest, look, projects, icons, crew, libraries: libraries.map((l) => (l.own && inside(l.path, S.HOME) ? { ...l, path: '', dir: path.relative(S.HOME, l.path) } : l)) }, null, 2));
    n.tasks = tasks.routes.GET['/api/tasks']({}).length;
    n.library = libraries.filter((l) => l.own).length;
    z.add(MANIFEST, JSON.stringify({ app: 'hive', kind: 'backup', v: 1, made: Date.now(), home: S.HOME, scopes: agents.scopes().map((s) => ({ id: s.id, name: s.name, path: s.path })), n }, null, 2));
    z.end();
    fs.renameSync(half, target);
  } catch (e) { z.drop(); throw e; }
  return { name, size: fs.statSync(target).size, n, missed };
}
const make = () => alone(() => build(fresh('Hive backup ')));

function list() {
  if (!S.isDir(DIR)) return [];
  return fs.readdirSync(DIR).filter(okName).map((name) => { const st = fs.statSync(path.join(DIR, name)); return { name, size: st.size, when: Math.round(st.mtimeMs), safety: name.startsWith(SAFETY) }; }).sort((a, b) => b.when - a.when);
}

/* ---------- looking inside ---------- */
// Rather one warning too many: any way of writing these keys counts, also one that only some readers accept.
const RUNS = /^[ \t]*(["']?)(hooks|mcpServers|permissionMode)\1[ \t]*:/m;
const front = (text) => { const s = text.replace(/^\uFEFF/, ''); if (!/^\s*---/.test(s)) return ''; const end = s.search(/\n[ \t]*---[ \t]*(\r?\n|$)/); return end < 0 ? s.slice(0, 200000) : s.slice(0, end); };
// Only folders on a drive of this PC. Just asking for \\\\server\\folder makes Windows sign in over there.
// The same for /net on macOS and Linux.
const onDrive = (p) => typeof p === 'string' && (/^[A-Za-z]:[\\/]/.test(p) || (system.kind() !== 'windows' && /^\/(?!\/|net\/)/.test(p)));
// A name from the file only counts when it stays inside its own folder and Windows can write it.
function safe(rel) {
  const parts = rel.split('/');
  return parts.length < 40 && parts.every((p) => p && p !== '.' && p !== '..' && !/[<>:"\\|?*\x00-\x1f]/.test(p) && !/[. ]$/.test(p) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p));
}
function parse(z, name, most = 20e6) { try { return JSON.parse(z.read(name, most).toString('utf8')); } catch { return null; } }
function open(name) {
  const z = Z.open(pathOf(name));
  const m = parse(z, MANIFEST);
  if (m?.app !== 'hive' || m.kind !== 'backup' || !Array.isArray(m.scopes)) { z.close(); throw new S.Fail(400, 'This zip file is not a backup from Hive.'); }
  if (m.v !== 1) { z.close(); throw new S.Fail(400, 'This backup was made with a newer Hive. Update Hive first.'); }
  return { z, m };
}
// Where the agents of each game go on this PC: the same folder, or a game with the same name.
function targets(m) {
  const now = agents.scopes(), out = new Map();
  for (const s of m.scopes.slice(0, 500)) {
    if (!s || typeof s.id !== 'string') continue;
    const dir = typeof s.path === 'string' ? s.path : '';
    if (s.id === 'global') { out.set(s.id, now[0]); continue; }
    // A game that Hive made itself, from a place in Studio, has its folder in Hive. So it can be made again here.
    const at = typeof m.home === 'string' ? path.relative(path.join(m.home, 'games'), dir) : '', own = dir && at && !/[\\/]/.test(at) && safe(at) ? path.join(GAMES, at) : '';
    const hit = now.find((x) => x.path && !x.missing && x.path.toLowerCase() === dir.toLowerCase()) || (onDrive(dir) && S.isDir(dir) ? { id: S.hash(dir), name: String(s.name), path: dir, root: path.join(dir, '.claude'), add: true } : null) || (own ? now.find((x) => x.path && !x.missing && x.path.toLowerCase() === own.toLowerCase()) || { id: S.hash(own), name: String(s.name), path: own, root: path.join(own, '.claude'), add: true } : null) || now.find((x) => x.path && !x.missing && x.name.toLowerCase() === String(s.name).toLowerCase());
    out.set(s.id, hit || null);
  }
  return out;
}
async function look({ name }) {
  const { z, m } = open(name);
  try {
    const to = targets(m), runs = [], per = {};
    for (const f of z.names) {
      const a = /^agents\/([^/]+)\/agents(?:-paused)?\/(.+\.md)$/i.exec(f);
      if (!a) continue;
      per[a[1]] = (per[a[1]] || 0) + 1;
      if (RUNS.test(front(z.read(f, 5e6).toString('utf8')))) runs.push(path.basename(a[2], '.md'));
      await new Promise(setImmediate);
    }
    return { name, made: Number(m.made) || 0, n: m.n || {}, runs, lost: m.scopes.filter((s) => s && per[s.id] && !to.get(s.id)).map((s) => ({ name: String(s.name).slice(0, 80), path: String(s.path || '').slice(0, 300), agents: per[s.id] })) };
  } finally { z.close(); }
}

/* ---------- putting it back ---------- */
// The text of an agent on this PC: Hive's folder and the numbers of its libraries can be others here.
// Anything that is not UTF-8, or needs no change, stays exactly as it is.
function fit(data, home, ids) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data); } catch { return data; }
  let out = typeof home === 'string' && home.length > 4 && home !== S.HOME ? text.split(home).join(S.HOME) : text;
  if (ids.size) out = out.replace(/<!-- hive:topics (\{.*?\}) -->/g, (all, json) => { try { const v = JSON.parse(json); return Array.isArray(v.libraries) ? `<!-- hive:topics ${JSON.stringify({ ...v, libraries: [...new Set(v.libraries.map((l) => ids.get(l) || l))] })} -->` : all; } catch { return all; } });
  return out === text ? data : Buffer.from(out, 'utf8');
}
// Where each library of the backup goes. One that meets a library in the same folder here becomes that one.
function shelves(theirs) {
  const now = settings.get().libraries, ids = new Map(), add = [];
  for (const l of Array.isArray(theirs.libraries) ? theirs.libraries : []) {
    if (!l || !/^[\w-]{4,40}$/.test(String(l.id))) continue;
    const own = l.own === true && typeof l.dir === 'string' && /^library[\\/]/i.test(l.dir) && safe(l.dir.replace(/\\/g, '/'));
    const dir = own ? path.join(S.HOME, l.dir.replace(/\\/g, '/')) : onDrive(l.path) ? l.path : '';
    if (!dir) continue;
    const here = now.find((x) => x.path.toLowerCase() === dir.toLowerCase());
    if (here) { if (here.id !== l.id) ids.set(l.id, here.id); continue; }
    if (now.some((x) => x.id === l.id)) continue;
    add.push({ id: l.id, name: String(l.name || path.basename(dir)).slice(0, 60), path: dir, ...(own ? { own: true } : {}) });
  }
  return { ids, add };
}
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const restore = ({ name }) => alone(async () => {
  const { z, m } = open(name);
  knowledge.pause?.(true); // it would register a library that is only half there
  try {
    // Every file is read and checked once before anything is touched, so a damaged backup changes nothing.
    for (const f of z.names) { z.read(f); await new Promise(setImmediate); }
    const before = await build(fresh(SAFETY));
    for (const old of list().filter((b) => b.safety && b.name !== name).slice(5)) fs.rmSync(path.join(DIR, old.name), { force: true });
    const theirs = obj(parse(z, 'settings.json')), { ids, add } = shelves(theirs);
    const to = targets(m), n = { written: 0, same: 0, failed: [] };
    const put = (file, data) => {
      try {
        if (S.exists(file) && fs.readFileSync(file).equals(data)) { n.same++; return; }
        S.mkdir(path.dirname(file));
        fs.writeFileSync(file + '.hive-tmp', data);
        fs.renameSync(file + '.hive-tmp', file);
        n.written++;
      } catch { fs.rmSync(file + '.hive-tmp', { force: true }); n.failed.push(path.basename(file)); }
    };
    for (const f of z.names) {
      const [top, ...rest] = f.split('/'), rel = rest.join('/');
      if (!rel || !safe(rel)) continue;
      if (f === 'memory/_topics.json') {
        // Topics made since the backup keep their colour, icon and tags.
        const old = parse(z, f), file = path.join(S.HOME, f), mine = S.readJson(file, null);
        put(file, obj(old) === old && obj(mine) === mine ? Buffer.from(JSON.stringify({ ...mine, ...old }, null, 2)) : z.read(f));
      } else if (FOLDERS.includes(top)) put(path.join(S.HOME, top, ...rest), z.read(f));
      else if (top === 'agents') {
        const s = to.get(rest[0]);
        if (!s || !/^agents(-paused)?$/.test(rest[1]) || rest.length < 3 || !/\.md$/i.test(f)) continue;
        put(path.join(s.root, ...rest.slice(1)), fit(z.read(f), m.home, ids));
      }
      if ((n.written + n.same) % 20 === 0) await new Promise(setImmediate);
    }
    if (z.names.includes('tasks.json')) {
      const old = parse(z, 'tasks.json');
      if (Array.isArray(old?.list)) {
        const mine = tasks.routes.GET['/api/tasks']({}), had = new Set(old.list.map((t) => t?.id));
        S.writeJson(tasks.FILE, { list: [...old.list.map((t) => ({ ...t, game: to.get(t?.game)?.id || t?.game })), ...mine.filter((t) => !had.has(t.id))] });
        tasks.reload();
      }
    }
    merge(theirs, to, add);
    thumbs.reload?.();
    return { ...n, before: before.name };
  } finally { z.close(); knowledge.pause?.(false); memory.loadLibraries(); }
});
function merge(theirs, to, add) {
  const now = settings.get();
  if (theirs.look) settings.setLook(obj(theirs.look));
  const { limit, mode } = obj(theirs.spending);
  for (const part of [limit !== undefined && { limit }, mode && { mode }]) if (part) { try { usage.set(part); } catch { /* not a limit or a mode this Hive knows */ } }
  for (const p of Array.isArray(theirs.projects) ? theirs.projects : []) {
    if (!p || typeof p.path !== 'string') continue;
    const s = to.get(S.hash(p.path));
    if (!s) continue;
    let mine = now.projects.find((x) => x.path.toLowerCase() === s.path.toLowerCase());
    if (!mine && inside(s.path, GAMES)) S.mkdir(s.path);
    if (!mine) now.projects.push(mine = { path: s.path, name: String(p.name || s.name).slice(0, 60) });
    if (p.place && !mine.place && typeof p.place.name === 'string') mine.place = { name: p.place.name.slice(0, 100), placeId: Number.isSafeInteger(Number(p.place.placeId)) ? Number(p.place.placeId) : 0 };
  }
  for (const l of add) if (S.isDir(l.path) && !now.libraries.some((x) => x.id === l.id || x.path.toLowerCase() === l.path.toLowerCase())) now.libraries.push(l);
  const here = new Set(connections.state().list.map((c) => c.id));
  const key = (k) => { const at = k.indexOf('/'), s = at > 0 && to.get(k.slice(0, at)); return s ? s.id + k.slice(at) : ''; };
  for (const [k, v] of Object.entries(obj(theirs.icons))) if (key(k) && /^[a-z]{2,20}$/.test(String(v))) now.icons[key(k)] = v;
  for (const [k, v] of Object.entries(obj(theirs.crew))) {
    if (!key(k) || !v || typeof v !== 'object') continue;
    const known = !v.ai || here.has(v.ai); // an AI that is not connected here can't be used
    now.crew[key(k)] = { ...v, ai: known ? v.ai || '' : '', aiModel: known ? v.aiModel || '' : '' };
  }
  settings.save();
}

/* ---------- a backup from another PC ---------- */
// The file comes in as it is, not as JSON, because it can be large.
const upload = (req) => new Promise((ok, no) => {
  S.mkdir(DIR);
  for (const f of fs.readdirSync(DIR)) if (/^incoming-.*\.part$/.test(f) && Date.now() - fs.statSync(path.join(DIR, f)).mtimeMs > 3600e3) fs.rmSync(path.join(DIR, f), { force: true });
  const half = path.join(DIR, `incoming-${process.pid}-${Date.now()}.part`), out = fs.createWriteStream(half, { flags: 'wx' });
  let size = 0, over = false;
  const fail = (e) => { if (over) return; over = true; out.destroy(); out.once('close', () => fs.rmSync(half, { force: true })); no(e); };
  req.on('data', (b) => { size += b.length; if (size > UPLOAD) { fail(new S.Fail(413, 'That file is too large.')); req.destroy(); } });
  req.on('aborted', () => fail(new S.Fail(400, 'The file did not arrive completely.')));
  req.on('error', fail); out.on('error', () => fail(new S.Fail(500, 'Hive could not save this file. Is the disk full?')));
  out.on('finish', () => {
    if (over) return;
    over = true;
    const name = fresh('Added backup ');
    try {
      fs.renameSync(half, path.join(DIR, name));
      look({ name }).then(ok, drop);
    } catch (e) { drop(e); }
    function drop(e) { fs.rmSync(half, { force: true }); fs.rmSync(path.join(DIR, name), { force: true }); no(e); }
  });
  req.pipe(out);
});
function show() { S.mkdir(DIR); system.reveal(DIR); }

module.exports = {
  busy: () => working, raw: { '/api/backup/upload': upload },
  routes: { GET: { '/api/backups': list, '/api/backup/look': look }, POST: { '/api/backup/make': make, '/api/backup/restore': restore, '/api/backup/show': show } }, _: { safe, DIR },
};
