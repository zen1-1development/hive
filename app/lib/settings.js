'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');
const system = require('./system');

const FILE = path.join(S.DATA, 'settings.json');
const LOOK = {
  theme: 'hive', accent: '', rail: 'plain', side: 'left', compactRail: false, corners: 'soft', density: 'comfortable',
  textSize: 16, font: 'hive', pattern: 'hex', agentView: 'comb', notify: false,
  nav: ['home', 'work', 'agents', 'memory', 'library', 'thumbs', 'projects', 'stats', 'connect', 'share', 'customize'], hidden: [],
};

// Folders Claude has been opened in before. Only the paths are used.
function knownFolders() {
  const cfg = S.readJson(path.join(S.USER, '.claude.json'), {});
  return Object.keys(cfg.projects || {}).map((p) => path.normalize(p))
    .filter((p) => !system.programFolders(S.USER).some((d) => (p + path.sep).toLowerCase().startsWith((d + path.sep).toLowerCase())) && p.toLowerCase() !== S.USER.toLowerCase() && S.isDir(p));
}

function firstRun() {
  const projects = [];
  const add = (p) => { if (S.isDir(p) && !projects.some((x) => x.path.toLowerCase() === p.toLowerCase())) projects.push({ path: p, name: path.basename(p) }); };
  for (const p of knownFolders()) if (S.isDir(path.join(p, '.claude', 'agents'))) add(p);
  return { look: { ...LOOK }, projects, libraries: [], icons: {}, crew: {} };
}

let cache = null;
function get() {
  if (cache) return cache;
  const saved = S.readJson(FILE, null);
  if (!saved && S.exists(FILE)) fs.copyFileSync(FILE, path.join(S.DATA, `settings-unreadable-${Date.now()}.json`));
  cache = saved || firstRun();
  cache.look = { ...LOOK, ...(cache.look || {}) };
  if (saved && !saved.crew && cache.look.font === 'trebuchet') cache.look.font = 'hive'; // version 1 had no font of its own
  cache.look.nav = [...cache.look.nav];
  // A page that is new in this version takes its usual place in a saved order.
  LOOK.nav.forEach((n, i) => { if (!cache.look.nav.includes(n)) cache.look.nav.splice(i ? cache.look.nav.indexOf(LOOK.nav[i - 1]) + 1 : 0, 0, n); });
  cache.projects ||= []; cache.libraries ||= []; cache.icons ||= {}; cache.crew ||= {};
  if (!saved) save();
  return cache;
}
function save() { S.writeJson(FILE, cache); return cache; }

const PICK = {
  theme: /^[a-z]{2,20}$/, accent: /^(#[0-9a-f]{6})?$/i, rail: /^(color|plain)$/, side: /^(left|right)$/, corners: /^(sharp|soft|round)$/,
  density: /^(compact|comfortable|roomy)$/, font: /^[a-z]{2,20}$/, pattern: /^(none|hex|studs)$/, agentView: /^(comb|list)$/,
};
function setLook(patch) {
  const look = get().look;
  for (const [k, re] of Object.entries(PICK)) if (typeof patch[k] === 'string' && re.test(patch[k])) look[k] = patch[k];
  for (const k of ['compactRail', 'notify']) if (typeof patch[k] === 'boolean') look[k] = patch[k];
  if (Number.isFinite(patch.textSize)) look.textSize = Math.min(20, Math.max(14, Math.round(patch.textSize)));
  if (Array.isArray(patch.nav)) { const n = patch.nav.filter((x) => LOOK.nav.includes(x)); if (new Set(n).size === LOOK.nav.length) look.nav = n; }
  if (Array.isArray(patch.hidden)) look.hidden = patch.hidden.filter((x) => LOOK.nav.includes(x) && x !== 'customize');
  save();
  return look;
}
function resetLook() { get().look = { ...LOOK, nav: [...LOOK.nav], hidden: [] }; save(); return cache.look; }

function folder(p) {
  p = path.normalize(String(p || '').trim().replace(/^"|"$/g, ''));
  if (!path.isAbsolute(p) || !S.isDir(p)) throw new S.Fail(400, 'That folder does not exist.');
  return p.length > 3 ? p.replace(/[\\/]+$/, '') : p;
}
function addProject(p, name) {
  p = folder(p);
  const s = get();
  if (s.projects.some((x) => x.path.toLowerCase() === p.toLowerCase())) throw new S.Fail(400, 'That game is already in Hive.');
  s.projects.push({ path: p, name: S.cleanName(name) || path.basename(p) });
  save();
}
function removeProject(p) { const s = get(); s.projects = s.projects.filter((x) => x.path !== p); if (s.allow) delete s.allow[S.hash(p)]; save(); }
function renameProject(p, name) {
  const x = get().projects.find((q) => q.path === p);
  if (x && String(name || '').trim()) { x.name = String(name).trim().slice(0, 60); save(); }
}
function addLibrary(p, name) {
  p = folder(p);
  const s = get();
  if (s.libraries.some((x) => x.path.toLowerCase() === p.toLowerCase())) throw new S.Fail(400, 'That library is already linked.');
  if ((S.MEMORY + path.sep).toLowerCase().startsWith((p + path.sep).toLowerCase())) throw new S.Fail(400, 'That folder contains Hive itself. Pick a notes folder.');
  s.libraries.push({ id: S.hash(p), name: String(name || '').trim().slice(0, 60) || path.basename(p), path: p });
  save();
}
function removeLibrary(id) { const s = get(); s.libraries = s.libraries.filter((x) => x.id !== id); save(); }

function browse(p) {
  if (!p) {
    const starts = [S.USER, path.join(S.USER, 'OneDrive', 'Documents'), path.join(S.USER, 'Documents'), path.join(S.USER, 'Downloads')].filter(S.isDir);
    return { path: '', parent: null, dirs: starts.map((d) => ({ name: d, path: d })), known: knownFolders() };
  }
  p = folder(p);
  let dirs = [];
  try {
    dirs = fs.readdirSync(p, { withFileTypes: true }).filter((d) => !d.name.startsWith('.') && !d.name.startsWith('$'))
      .map((d) => ({ name: d.name, path: path.join(p, d.name), dir: d.isDirectory() })).filter((d) => d.dir || S.isDir(d.path))
      .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 400);
  } catch { throw new S.Fail(403, `${system.NAME} will not let Hive look inside that folder.`); }
  const up = path.dirname(p);
  return { path: p, parent: up === p ? '' : up, dirs };
}

module.exports = { get, save, setLook, resetLook, addProject, removeProject, renameProject, addLibrary, removeLibrary, browse, knownFolders };
