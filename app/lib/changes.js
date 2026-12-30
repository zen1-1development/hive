'use strict';
// Every script an agent changes: how it was, how it became, and the way back.
// data/changes/index.json lists them, data/changes/<id>.json holds the two texts of one change.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./store');
const bus = require('./bus');
const studio = require('./studio');

const DIR = path.join(S.DATA, 'changes');
const INDEX = path.join(DIR, 'index.json');
const KEEP = 400, BYTES = 80e6;
const okId = (id) => /^[a-z0-9]{8,24}$/.test(String(id || ''));
const file = (id) => path.join(DIR, id + '.json');

let heads = null;
function list() {
  if (!heads) { const v = S.readJson(INDEX, []); heads = Array.isArray(v) ? v.filter((x) => x && okId(x.id)) : []; }
  return heads;
}
function store() {
  let size = 0;
  const stay = [];
  // Newest first. The oldest go when there are too many, or when they take too much room.
  for (const c of list()) { size += c.size || 0; if (stay.length < KEEP && (size <= BYTES || !stay.length)) stay.push(c); else fs.rmSync(file(c.id), { force: true }); }
  heads = stay;
  S.writeJson(INDEX, heads);
  bus.changed();
}

/* ---------- what is different, line by line ---------- */
const lines = (t) => (t === '' || t === null || t === undefined ? [] : String(t).split('\n'));
function diff(before, after) {
  const a = lines(before), b = lines(after);
  let top = 0, end = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(top, a.length - end), y = b.slice(top, b.length - end), out = [];
  for (let i = 0; i < top; i++) out.push([' ', a[i]]);
  if (x.length * y.length > 6e6) { for (const l of x) out.push(['-', l]); for (const l of y) out.push(['+', l]); } // too much to compare: all old, then all new
  else {
    const w = y.length + 1, t = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push([' ', x[i]]); i++; j++; }
      else if (i < x.length && (j >= y.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) out.push(['-', x[i++]]);
      else out.push(['+', y[j++]]);
    }
  }
  for (let i = a.length - end; i < a.length; i++) out.push([' ', a[i]]);
  return out;
}
// Only the changed lines with a few around them. A gap is ['.', how many lines are left out].
function fold(rows, around = 3) {
  const near = new Uint8Array(rows.length);
  rows.forEach(([k], i) => { if (k !== ' ') for (let j = Math.max(0, i - around); j <= Math.min(rows.length - 1, i + around); j++) near[j] = 1; });
  const out = [];
  let a = 0, b = 0, gap = 0;
  rows.forEach(([k, text], i) => {
    if (k !== '+') a++;
    if (k !== '-') b++;
    if (!near[i]) { gap++; return; }
    if (gap) { out.push(['.', gap]); gap = 0; }
    out.push([k, text, k === '+' ? 0 : a, k === '-' ? 0 : b]);
  });
  if (gap) out.push(['.', gap]);
  return out;
}

/* ---------- keeping one ---------- */
// studio.js calls this around every script change. before and after: text, null when it could not be read.
function keep({ path: script, place, before, after, created, unsure, by = {} }) {
  if (before !== null && before === after) return null; // nothing changed
  const rows = before !== null && after !== null ? diff(before, after) : created && after !== null ? diff('', after) : null;
  const c = {
    id: Date.now().toString(36) + crypto.randomBytes(4).toString('hex'), at: Date.now(), path: String(script).slice(0, 500), place: { name: String(place?.name || '').slice(0, 120), placeId: String(place?.placeId || '') },
    game: String(by.game || ''), chat: String(by.chat || ''), title: String(by.title || '').slice(0, 120), agent: String(by.agent || '').slice(0, 80), why: String(by.why || '').slice(0, 200),
    created: !!created, kept: before !== null, unsure: !!unsure, undo: String(by.undo || ''), plus: rows ? rows.filter((r) => r[0] === '+').length : 0, minus: rows ? rows.filter((r) => r[0] === '-').length : 0,
  };
  const text = JSON.stringify({ ...c, before, after });
  S.write(file(c.id), text);
  c.size = Buffer.byteLength(text);
  list().unshift(c);
  store();
  return c.id;
}

/* ---------- looking and putting back ---------- */
const public_ = ({ size, ...c }) => c;
const all = ({ game } = {}) => list().filter((c) => !game || c.game === game).map(public_);
function read(id) {
  const c = okId(id) && list().find((x) => x.id === id) && S.readJson(file(id), null);
  if (!c) throw new S.Fail(404, 'This change is not kept any more.');
  return c;
}
function one({ id }) {
  const c = read(id), { before, after, ...head } = c;
  const known = after !== null && (before !== null || c.created);
  const later = list().filter((x) => x.path === c.path && x.place.name === c.place.name && x.place.placeId === c.place.placeId && x.at > c.at).length;
  return { ...head, before, rows: known ? fold(diff(before || '', after)) : null, later };
}

// The place this change was made in, when exactly one open window shows it.
function placeOf(c, places, was) {
  const same = places.filter((p) => (c.place.placeId ? p.placeId === c.place.placeId : !p.placeId && p.name === c.place.name));
  const here = same.length === 1 ? same[0] : null;
  if (!here || (was && here.id !== was)) throw new S.Fail(409, `Open ${c.place.name || 'this place'} in Roblox Studio${same.length > 1 ? ' in one window only' : ''}, then try again. Nothing was changed.`, { fix: 'studio' });
  return here;
}
async function restore({ id, force }) {
  const c = read(id);
  if (c.before === null) throw new S.Fail(400, c.created ? 'The agent made this script, so there is no older version. Delete it in Studio if you don\'t want it.' : 'Hive could not read this script before the change, so it has no older version.');
  const now = await studio.refresh();
  if (!now.places.length) throw new S.Fail(409, now.problem || 'Open the place in Roblox Studio first.', { fix: 'studio' });
  const here = placeOf(c, now.places);
  const current = await studio.script(here.id, c.path);
  if (current.missing) throw new S.Fail(409, 'This script is not in the place any more. It may have been moved or renamed. You can copy the old version instead.', { gone: true });
  if (current.text === null) throw new S.Fail(502, 'Studio did not show this script, so nothing was changed. Try again, or copy the old version instead.');
  if (current.text === c.before) return { already: true };
  if (current.text !== c.after && !force) throw new S.Fail(409, 'This script was changed again after this. Putting the old version back also removes those later changes.', { newer: true });
  // The whole text is swapped in one step. When it changed in the meantime it no longer matches, and Studio does nothing.
  const r = await studio.call('multi_edit', { studio_id: here.id, datamodel_type: 'Edit', file_path: c.path, edits: [{ old_string: current.text, new_string: c.before }] }, undefined,
    (places) => { placeOf(c, places, here.id); }, { game: c.game, agent: 'You', undo: c.id });
  if (r.error) throw new S.Fail(502, `Studio did not put it back: ${String(r.text).slice(0, 300)}`);
  const check = await studio.script(here.id, c.path).catch(() => ({ text: null }));
  if (check.text !== c.before) throw new S.Fail(502, 'Studio said it is done, but the script does not look like the old version. Look at it in Studio.');
  return { done: true };
}
function clear({ game } = {}) {
  const gone = list().filter((c) => !game || c.game === game);
  for (const c of gone) fs.rmSync(file(c.id), { force: true });
  heads = list().filter((c) => !gone.includes(c));
  store();
  return { removed: gone.length };
}

const state = () => { const by = {}; for (const c of list()) by[c.game] = (by[c.game] || 0) + 1; return { total: list().length, by }; };

studio.onScript?.(keep);
module.exports = {
  state, keep, routes: { GET: { '/api/changes': all, '/api/changes/one': one }, POST: { '/api/changes/restore': restore, '/api/changes/clear': clear } }, _: { diff, fold, placeOf },
};
