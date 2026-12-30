'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');
const F = require('./frontmatter');
const settings = require('./settings');
const system = require('./system');

const TOPICS = path.join(S.MEMORY, '_topics.json');
const isMd = (n) => n.toLowerCase().endsWith('.md');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/* ---------- topics ---------- */
function topics() {
  const meta = S.readJson(TOPICS, {});
  if (!S.isDir(S.MEMORY)) return [];
  const names = fs.readdirSync(S.MEMORY, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name);
  const order = Object.keys(meta);
  const at = (n) => { const i = order.indexOf(n); return i < 0 ? 999 : i; };
  return names.sort((a, b) => at(a) - at(b) || a.localeCompare(b)).map((name) => ({ name, about: '', icon: 'book', color: 'yellow', tags: [], ...(meta[name] || {}) }));
}
const hasTopic = (n) => { if (!topics().some((t) => t.name === n)) throw new S.Fail(404, 'That topic does not exist.'); return n; };

// The topic list for changing it. An unreadable one is set aside first, never overwritten.
function topicList() {
  const meta = S.readJson(TOPICS, null);
  if (!meta && S.exists(TOPICS)) fs.copyFileSync(TOPICS, path.join(S.MEMORY, `_topics unreadable ${Date.now()}.json`));
  return meta || {};
}
function saveTopic({ old, name, about, icon, color, tags }) {
  name = S.cleanName(name, 40).replace(/^_+/, '');
  if (!name) throw new S.Fail(400, 'Give the topic a name.', { field: 'name' });
  const meta = topicList();
  const clash = topics().find((t) => t.name.toLowerCase() === name.toLowerCase());
  if (clash && clash.name !== old) throw new S.Fail(400, 'There is already a topic with that name.', { field: 'name' });
  if (old) {
    hasTopic(old);
    if (old !== name) fs.renameSync(path.join(S.MEMORY, old), path.join(S.MEMORY, name));
  } else S.mkdir(path.join(S.MEMORY, name));
  const item = {
    about: String(about || '').replace(/\s+/g, ' ').trim().slice(0, 160),
    icon: /^[a-z]{2,20}$/.test(icon || '') ? icon : 'book',
    color: /^(red|blue|green|yellow|purple|orange|pink|cyan)$/.test(color || '') ? color : 'yellow',
    tags: (Array.isArray(tags) ? tags : []).map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 30),
  };
  const next = {};
  for (const [k, v] of Object.entries(meta)) next[k === old ? name : k] = k === old ? item : v;
  next[name] = item;
  S.writeJson(TOPICS, next);
  return { name };
}
function removeTopic(name) {
  hasTopic(name);
  if (S.walk(path.join(S.MEMORY, name), () => true, 1).length) throw new S.Fail(400, 'Move or delete the notes in this topic first.');
  try { fs.rmdirSync(path.join(S.MEMORY, name)); } catch { throw new S.Fail(400, `This topic folder still has other files in it. Empty it in ${system.MANAGER} first.`); }
  const meta = topicList();
  delete meta[name];
  S.writeJson(TOPICS, meta);
}

/* ---------- Hive's own notes ---------- */
// Plain words for previews: no pictures, bare links or Markdown marks. Only for a few thousand letters at a time.
// No pattern looks past the next sign of its own kind, or a text with nothing but such signs would keep all of Hive waiting.
const tidy = (s) => s.replace(/```[\s\S]*?```/g, ' ').replace(/<!--(?:(?!<!--)[\s\S])*?-->/g, ' ').replace(/!\[\[[^[\]]*\]\]|!\[[^[\]]*\]\([^)[]*\)/g, ' ')
  .replace(/\[\[([^[\]|]*\|)?([^[\]]*)\]\]/g, '$2').replace(/\[([^[\]]*)\]\([^)[]*\)/g, '$1').replace(/https?:\/\/\S+/g, ' ');
function describe(text, file) {
  const doc = F.split(text);
  const h1 = /^#\s+(.+)$/m.exec(doc.body);
  const plain = tidy(doc.body.slice(0, 4000)).replace(/^#.*$/gm, ' ').replace(/^>\s*\[!.*$/gm, ' ').replace(/[*_`>#|[\]-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    title: String(F.get(doc, 'title') || (h1 && h1[1].replace(/[*_`]/g, '')) || path.basename(file, path.extname(file))),
    tags: F.list(F.get(doc, 'tags')).map((t) => t.replace(/^#/, '')), updated: String(F.get(doc, 'updated') || ''),
    pinned: String(F.get(doc, 'pinned')) === 'true', source: String(F.get(doc, 'source') || ''), excerpt: plain.slice(0, 170), body: doc.body.trim(), doc,
  };
}
const known = S.keeper();
const note = (file, topic) => ({ id: S.hash(file), topic, file, mtime: S.mtime(file), ...describe(S.read(file), file) });
function scan() {
  const out = [];
  for (const t of topics()) {
    for (const file of S.walk(path.join(S.MEMORY, t.name), isMd, 5000)) {
      try { out.push({ ...known(file, () => note(file, t.name)), topic: t.name }); } catch { /* being written */ }
    }
  }
  return out.sort((a, b) => b.pinned - a.pinned || a.title.localeCompare(b.title));
}
const pub = ({ doc, body, ...n }) => n;
const list = () => scan().map(pub);
// Read from the disk every time, because saving changes what comes out of here.
const find = (id) => { const n = scan().find((x) => x.id === id); if (!n) throw new S.Fail(404, 'That note is not there any more.'); return note(n.file, n.topic); };
const one = (id) => { const n = find(id); return { ...pub(n), body: n.body }; };

function save(input) {
  const topic = hasTopic(input.topic);
  const title = String(input.title || '').replace(/\s+/g, ' ').trim();
  if (!title) throw new S.Fail(400, 'Give the note a title.', { field: 'title' });
  const old = input.id ? find(input.id) : null;
  if (old) { S.guardMtime(old.file, input.mtime, input.force); S.guardText(old.file); }
  const doc = old ? old.doc : { entries: [], body: '', has: true };
  F.set(doc, 'title', title);
  F.set(doc, 'tags', (Array.isArray(input.tags) ? input.tags : []).map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean), 'flow');
  F.set(doc, 'pinned', input.pinned ? true : '');
  F.set(doc, 'updated', today());
  doc.body = String(input.body || '');
  let file = old ? old.file : null;
  if (!old || old.topic !== topic) {
    const base = path.join(S.MEMORY, topic, (old ? path.basename(old.file, path.extname(old.file)) : S.cleanName(title) || 'note') + '.md');
    file = base;
    for (let i = 2; S.exists(file); i++) file = base.replace(/\.md$/, ` ${i}.md`);
  }
  if (old) S.keepHistory(old.file, old.title);
  S.write(file, F.join(doc));
  if (old && old.file !== file) fs.rmSync(old.file);
  return one(S.hash(file));
}
function pin(id, on) {
  const n = find(id);
  S.guardText(n.file);
  F.set(n.doc, 'pinned', on ? true : '');
  S.keepHistory(n.file, n.title);
  S.write(n.file, F.join(n.doc));
}
function remove(id) { const n = find(id); return S.trash(n.file, { kind: 'note', title: n.title, from: n.topic }); }

/* ---------- libraries: linked folders (read only), and own ones that knowledge.js fills ---------- */
const libs = new Map(); // id -> { status, notes, assets, stamp }
// An own library is one flat folder, so a file that comes, goes or is saved shows in the folder's own time.
const stampOf = (lib) => { try { return fs.statSync(lib.path).mtimeMs; } catch { return 0; } };
let onReady = () => {};
// Resolves when the newest reading of the folder is done, also when that one started later than this call.
function loadLibrary(lib) {
  const was = libs.get(lib.id);
  const entry = { status: lib.own && was?.status === 'ready' ? 'ready' : 'loading', done: 0, total: 0, notes: was?.notes || [], assets: was?.assets || new Map(), stamp: stampOf(lib) };
  const seen = new Map(lib.own ? entry.notes.map((n) => [n.file, n]) : []); // unchanged files are not read again
  libs.set(lib.id, entry);
  return entry.work = fill(lib, entry, was, seen);
}
async function fill(lib, entry, was, seen) {
  if (!S.isDir(lib.path)) { entry.status = 'missing'; onReady(); return; }
  const files = S.walk(lib.path, (n) => /\.(md|png|jpe?g|webp|gif)$/i.test(n), 30000);
  const md = files.filter(isMd);
  const assets = new Map();
  for (const f of files) if (!isMd(f) && !assets.has(path.basename(f).toLowerCase())) assets.set(path.basename(f).toLowerCase(), f);
  entry.total = md.length;
  const notes = [];
  for (let i = 0; i < md.length; i += 24) {
    await Promise.all(md.slice(i, i + 24).map(async (file) => {
      try {
        const old = seen.get(file);
        if (old) { const st = await fs.promises.stat(file); if (Math.round(st.mtimeMs) === old.mtime && st.size === old.size) { notes.push(old); return; } }
        const [text, st] = await Promise.all([fs.promises.readFile(file, 'utf8'), fs.promises.stat(file)]);
        const { doc, body, ...d } = describe(text, file);
        const rel = path.relative(lib.path, file);
        const title = lib.own ? d.title : path.basename(file, '.md');
        const more = lib.own ? { own: true, size: st.size, chars: body.length, kind: String(F.get(doc, 'kind') || 'text'), added: String(F.get(doc, 'added') || ''), from: String(F.get(doc, 'file') || ''), bin: String(F.get(doc, 'bin') || '') } : { chars: body.length };
        notes.push({ id: S.hash(file), lib: lib.id, file, rel, folder: path.dirname(rel) === '.' ? '' : path.dirname(rel), mtime: Math.round(st.mtimeMs), ...d, ...more, title, text: body, low: (title + '\n' + path.basename(file) + '\n' + d.tags.join(' ') + '\n' + body).toLowerCase() });
      } catch { /* offline OneDrive file */ }
    }));
    entry.done = Math.min(md.length, i + 24);
  }
  if (libs.get(lib.id) !== entry) return libs.get(lib.id)?.work;
  notes.sort((a, b) => a.title.localeCompare(b.title));
  const quiet = lib.own && was?.status === 'ready' && notes.length === was.notes.length && notes.every((n) => seen.get(n.file) === n); // nothing new to tell
  Object.assign(entry, { status: 'ready', notes, assets, unread: md.length - notes.length });
  if (!quiet) onReady();
}
function loadLibraries(cb) {
  if (cb) onReady = cb;
  const want = settings.get().libraries;
  for (const id of [...libs.keys()]) if (!want.some((l) => l.id === id)) libs.delete(id);
  for (const l of want) if (!libs.has(l.id)) loadLibrary(l).catch(() => { const e = libs.get(l.id); if (e) e.status = 'missing'; });
}
function reloadLibrary(id) { const l = settings.get().libraries.find((x) => x.id === id); if (l) loadLibrary(l).catch(() => {}); }
function libraryState() {
  const all = settings.get().libraries;
  // Something came back from the bin, or Claude Code or File Explorer changed the folder.
  for (const l of all) { const e = l.own && libs.get(l.id); if (e && e.stamp !== stampOf(l)) loadLibrary(l).catch(() => {}); }
  return all.map((l) => { const e = libs.get(l.id); return { ...l, status: e?.status || 'loading', count: e?.notes.length || 0, done: e?.done || 0, total: e?.total || 0 }; });
}
const slim = (n) => ({ id: n.id, lib: n.lib, title: n.title, rel: n.rel, folder: n.folder, tags: n.tags, excerpt: n.excerpt, mtime: n.mtime, ...(n.own && { kind: n.kind, source: n.source, added: n.added, chars: n.chars }) });
function libraryNotes({ lib, topic }) {
  let notes = libs.get(lib)?.notes || [];
  if (topic) {
    const t = topics().find((x) => x.name === topic);
    const want = new Set(t ? t.tags : []);
    notes = notes.filter((n) => n.tags.some((x) => want.has(x.toLowerCase())) && !n.title.startsWith('Links - '));
  }
  return notes.map(slim);
}
function libraryNote(lib, key) {
  const notes = libs.get(lib)?.notes || [];
  const want = String(key).toLowerCase();
  const n = notes.find((x) => x.id === key) || notes.find((x) => x.title.toLowerCase() === want);
  if (!n) throw new S.Fail(404, 'That note is not in this library.');
  return { ...slim(n), file: n.file, body: n.text };
}
// For knowledge.js: the things of one library, and reading it again after a change.
const libraryThings = (id) => libs.get(id)?.notes || [];
async function refreshLibrary(id) { const l = settings.get().libraries.find((x) => x.id === id); if (l) await loadLibrary(l); }
function libraryAsset(lib, name) { return libs.get(lib)?.assets.get(path.basename(String(name)).toLowerCase()) || null; }

/* ---------- search ---------- */
// The words around a hit. Only the part around it is tidied, because a whole text can be a million letters.
function snippet(text, words) {
  const low = text.toLowerCase(), first = Math.max(0, ...words.map((w) => low.indexOf(w)));
  const part = (at) => {
    let from = Math.max(0, at - 1000);
    const line = from && text.lastIndexOf('\n', from) + 1;
    if (from - line < 500) from = line;
    const code = (text.slice(0, from).match(/^ {0,3}```/gm) || []).length % 2; // it starts in the middle of a code block
    return tidy((code ? '```\n' : '') + text.slice(from, at + 1000)).replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+/gm, '').replace(/^[|: \t-]+$/gm, ' ').replace(/\s+/g, ' ').trim();
  };
  const cut = (s, at) => { const from = Math.max(0, at - 50); return (from ? '…' : '') + s.slice(from, from + 170).replace(/[#*`>|[\]]+/g, '').replace(/\s+/g, ' ').trim(); };
  // A word can be in a link or a picture that is left out, so a few places are tried.
  for (const w of words) for (let at = low.indexOf(w), n = 0; at >= 0 && n < 4; at = low.indexOf(w, at + 1000), n++) {
    const s = part(at), hit = s.toLowerCase().indexOf(w);
    if (hit >= 0) return cut(s, hit);
  }
  return cut(part(0), 0) || cut(text.slice(Math.max(0, first - 50), first + 170), 0);
}
function search(q, limit = 40) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  const score = (title, tags, low) => {
    if (!words.every((w) => low.includes(w))) return 0;
    let s = 1;
    const t = title.toLowerCase();
    for (const w of words) { if (t.includes(w)) s += 12; if (t.startsWith(w)) s += 4; if (tags.some((x) => x.toLowerCase() === w)) s += 6; }
    if (t.startsWith('links - ')) s -= 8;
    return Math.max(1, s);
  };
  const hits = [];
  for (const n of scan()) {
    const s = score(n.title, n.tags, (n.title + '\n' + n.tags.join(' ') + '\n' + n.body).toLowerCase());
    if (s) hits.push({ kind: 'note', id: n.id, title: n.title, where: n.topic, text: snippet(n.body, words), score: s + 10 });
  }
  for (const l of settings.get().libraries) for (const n of libs.get(l.id)?.notes || []) {
    const s = score(n.title, n.tags, n.low);
    if (s) hits.push({ kind: 'library', id: n.id, lib: l.id, title: n.title, where: l.name, text: null, body: n, score: s });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit).map(({ body, score: _s, ...h }) => ({ ...h, text: h.text ?? snippet(body.text, words) }));
}

/* ---------- letting every Claude session use the memory ---------- */
const skillFile = path.join(S.SKILL, 'SKILL.md');
const skillOn = () => S.exists(skillFile);
function setSkill(on) {
  const mine = skillOn() && S.read(skillFile).includes('<!-- hive:skill -->');
  if (!on) {
    if (!mine) return;
    fs.rmSync(skillFile);
    if (!fs.readdirSync(S.SKILL).length) fs.rmdirSync(S.SKILL);
    return;
  }
  if (skillOn() && !mine) throw new S.Fail(400, 'You already have a skill called hive-memory that Hive did not make, so it was left alone.');
  S.write(skillFile, `---
name: hive-memory
description: The user's Roblox memory from the Hive app (VFX, UI, SFX, scripting, game design and their own taste). Use before building, changing or reviewing anything for a Roblox game, and when the user gives a verdict, a preference or a lesson worth keeping.
---
<!-- hive:skill -->

# Hive memory

The notes live in \`${S.MEMORY}\`, one folder per topic. List the folder, then read the notes that fit the task. Read \`My style\` before anything the player sees.

- What the user says now beats any note. A newer note beats an older one.
- Check engine APIs against the current Roblox docs before relying on them.

## Saving something new

Save a verdict from the user, a fix that worked, or a number worth reusing. One fact per note, in the topic it fits. Update a note that already covers it. Format:

\`\`\`markdown
---
title: Short title
tags: [vfx, particles]
updated: YYYY-MM-DD
---

The fact first, then why, then how to apply it.
\`\`\`
`);
}

module.exports = {
  topics, saveTopic, removeTopic, list, one, save, pin, remove, loadLibraries, reloadLibrary, libraryState, libraryNotes, libraryNote, libraryAsset, libraryThings, refreshLibrary,
  search, skillOn, setSkill, find,
};
