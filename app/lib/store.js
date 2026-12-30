'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const system = require('./system');

const USER = process.env.HIVE_USER || os.homedir();
const HOME = process.env.HIVE_HOME || path.join(USER, 'Hive');
const DATA = path.join(HOME, 'data');
const MEMORY = path.join(HOME, 'memory');
const TRASH = path.join(DATA, 'trash');
const HISTORY = path.join(DATA, 'history');
const SKILL = path.join(USER, '.claude', 'skills', 'hive-memory');

class Fail extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

const hash = (s) => crypto.createHash('sha1').update(String(s).toLowerCase()).digest('hex').slice(0, 10);
const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
// Text of a file. plain is false when it isn't UTF-8, and Hive must not write such a file back.
function decode(p) {
  const b = fs.readFileSync(p);
  if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b), plain: false };
  if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(b), plain: false };
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b), plain: true }; }
  catch { return { text: new TextDecoder('windows-1252').decode(b), plain: false }; }
}
const read = (p) => decode(p).text;
function guardText(p) {
  if (exists(p) && !decode(p).plain) throw new Fail(400, `This file uses an old text encoding, and saving it here could damage letters. Open it in ${system.EDITOR}, choose Save as, pick UTF-8, then try again.`);
}
// Keeps what was worked out from a file until that file changes: looking at its times costs a fortieth of reading it.
// A file written a moment ago is read again, because a disk may not tell two quick saves apart.
function keeper(most = 5000) {
  const had = new Map();
  return (file, make) => {
    const st = fs.statSync(file), sig = `${st.mtimeMs} ${st.ctimeMs} ${st.size} ${st.ino}`, old = had.get(file);
    if (old?.sig === sig) return old.value;
    const value = make(file, st);
    if (Date.now() - Math.max(st.mtimeMs, st.ctimeMs) > 2000) { if (had.size >= most) had.clear(); had.set(file, { sig, value }); } else had.delete(file);
    return value;
  };
}
const mkdir = (p) => fs.mkdirSync(p, { recursive: true });

function write(file, text) {
  mkdir(path.dirname(file));
  const tmp = file + '.hive-tmp', own = path.resolve(file).startsWith(path.resolve(DATA) + path.sep); // keys, chats and settings: only this account may read them (macOS and Linux)
  if (own) fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, text, own ? { encoding: 'utf8', mode: 0o600 } : 'utf8');
  try { fs.renameSync(tmp, file); }
  catch { fs.writeFileSync(file, text, 'utf8'); fs.rmSync(tmp, { force: true }); }
}

function readJson(file, fallback) {
  try { return JSON.parse(read(file).replace(/^\uFEFF/, '')); } catch { return fallback; }
}
const writeJson = (file, v) => write(file, JSON.stringify(v, null, 2));

// Windows file names: no reserved characters, no trailing dots, no device names.
function cleanName(s, max = 90) {
  s = String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, max).trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = '_' + s;
  return s;
}

function walk(dir, match, limit = 20000) {
  const out = [];
  const stack = [dir];
  while (stack.length && out.length < limit) {
    const d = stack.pop();
    let items;
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const it of items) {
      if (it.name.startsWith('.') || it.name === 'node_modules') continue;
      const full = path.join(d, it.name);
      // OneDrive marks its files as links, so ask the disk when the entry is unclear.
      let dirHere = it.isDirectory(), fileHere = it.isFile();
      if (!dirHere && !fileHere) {
        try { const st = fs.statSync(full); dirHere = st.isDirectory() && !fs.lstatSync(full).isSymbolicLink(); fileHere = st.isFile(); } catch { continue; }
      }
      if (dirHere) stack.push(full);
      else if (fileHere && match(it.name)) out.push(full);
    }
  }
  return out;
}

// Keeps the previous text of anything Hive overwrites.
function keepHistory(file, label) {
  if (!exists(file)) return;
  mkdir(HISTORY);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(file, path.join(HISTORY, `${stamp} ${cleanName(label, 60)}.md`));
  // The newest 20 of each file, so saving one note a lot never pushes out the others.
  const seen = {};
  for (const f of fs.readdirSync(HISTORY).sort().reverse()) { const of = f.slice(stamp.length); seen[of] = (seen[of] || 0) + 1; if (seen[of] > 20) fs.rmSync(path.join(HISTORY, f), { force: true }); }
}

function trash(file, info) {
  mkdir(TRASH);
  const id = Date.now().toString(36) + hash(file + Math.random()).slice(0, 4);
  fs.copyFileSync(file, path.join(TRASH, id + '.md'));
  writeJson(path.join(TRASH, id + '.json'), { id, file, when: Date.now(), ...info });
  fs.rmSync(file);
  return id;
}

function listTrash() {
  if (!isDir(TRASH)) return [];
  return fs.readdirSync(TRASH).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(TRASH, f), null))
    .filter(Boolean).sort((a, b) => b.when - a.when).slice(0, 60);
}

function restore(id) {
  const item = listTrash().find((t) => t.id === id);
  if (!item) throw new Fail(404, 'That item is no longer in the bin.');
  let target = item.file;
  const { dir, name, ext } = path.parse(item.file);
  for (let i = 2; exists(target); i++) target = path.join(dir, `${name} ${i}${ext || '.md'}`);
  mkdir(path.dirname(target));
  fs.copyFileSync(path.join(TRASH, id + '.md'), target);
  fs.rmSync(path.join(TRASH, id + '.md'), { force: true });
  fs.rmSync(path.join(TRASH, id + '.json'), { force: true });
  return { ...item, file: target };
}

// Settings of the Claude session that started Hive must not leak into terminals opened from it.
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_PID|CLAUDE_AGENT_.*|ANTHROPIC_BASE_URL|HIVE_PORT|PORT)$/i.test(k)));

const mtime = (file) => Math.round(fs.statSync(file).mtimeMs);

function guardMtime(file, seen, force) {
  if (force || !seen || !exists(file)) return;
  if (mtime(file) !== seen) throw new Fail(409, 'This file was changed outside Hive since you opened it.', { conflict: true });
}

module.exports = {
  USER, HOME, DATA, MEMORY, TRASH, HISTORY, SKILL, Fail, hash, exists, isDir, read, decode, keeper, guardText, mkdir, write, readJson, writeJson,
  cleanName, walk, keepHistory, trash, listTrash, restore, mtime, guardMtime, cleanEnv,
};
