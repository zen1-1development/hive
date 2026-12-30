'use strict';
/* What the AIs used and about what it cost. data/usage.json: { days: { '2026-12-29': [rows] } }. The limit and the saving mode are in data/settings.json, under spending.
   A row is one agent with one AI in one chat on one day. It holds numbers and names, never a word of a chat. Nothing here leaves the PC. */
const fs = require('fs');
const path = require('path');
const S = require('./store');
const settings = require('./settings');
const prices = require('./prices');

const FILE = path.join(S.DATA, 'usage.json');
const MODES = ['best', 'balanced', 'saver'];
const KEEP = 400, FINE = 35; // days in the file, and days that still say which chat it was
const SUMS = ['in', 'cached', 'wrote', 'out', 'cost', 'pictures', 'times', 'unknown', 'planned', 'planIn', 'planOut']; // plan...: the part that a plan of the person took
const dayOf = (at = Date.now()) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ago = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return dayOf(d); };
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const zero = () => ({ in: 0, cached: 0, wrote: 0, out: 0, cost: 0, pictures: 0, times: 0, unknown: 0, planned: 0, planIn: 0, planOut: 0 });
const plus = (to, row) => { for (const k of SUMS) to[k] = num(to[k]) + num(row[k]); return to; };
const same = (a, b) => ['kind', 'agent', 'conn', 'model', 'chat'].every((k) => (a[k] || '') === (b[k] || ''));

let cache = null;
function book() {
  if (cache) return cache;
  const saved = S.readJson(FILE, null);
  if (!saved && S.exists(FILE)) fs.copyFileSync(FILE, path.join(S.DATA, `usage-unreadable-${Date.now()}.json`));
  const days = {};
  for (const [d, rows] of Object.entries(saved?.days && typeof saved.days === 'object' ? saved.days : {})) if (/^\d{4}-\d\d-\d\d$/.test(d) && Array.isArray(rows)) days[d] = rows.filter((r) => r && typeof r === 'object');
  cache = { days };
  return cache;
}
let timer = null;
function store() {
  clearTimeout(timer);
  timer = null;
  const b = book(), first = ago(KEEP), fine = ago(FINE);
  for (const [d, rows] of Object.entries(b.days)) {
    if (d < first) { delete b.days[d]; continue; }
    if (d >= fine || !rows.some((r) => r.chat)) continue;
    const less = [];
    for (const { chat, ...r } of rows) { const at = less.find((x) => same(x, r)); if (at) plus(at, r); else less.push(r); }
    b.days[d] = less;
  }
  S.writeJson(FILE, b);
}
// Many requests can end at once, so the file follows a moment later.
const soon = () => { timer ||= setTimeout(() => { try { store(); } catch (e) { console.error(e.message); timer = null; } }, 500); timer.unref(); };
process.on('exit', () => { if (timer && S.isDir(S.DATA)) try { store(); } catch { /* the folder is gone */ } });

/* One request that was answered, or pictures that were made. Gives back its cost, or null when nobody knows it.
     { kind: 'text', conn, model, agent, name, chat, in, cached, wrote, hour, out }            the cost follows from prices.js
     { kind: 'picture', conn, model, agent, name, chat, pictures, cost }                       cost left out or null: not known
   unsure: true when the counts are an estimate, so the sum is shown as "and more".
   conn: the connection, or its id. agent: its id, or '' for a page of Hive. */
function add(e) {
  const conn = e.conn && typeof e.conn === 'object' ? e.conn : { id: String(e.conn || '') };
  const kind = e.kind === 'picture' ? 'picture' : 'text';
  const plan = prices.inPlan(conn);
  const cost = plan ? 0 : Number.isFinite(e.cost) ? Math.max(0, e.cost) : kind === 'text' ? prices.costOf(conn, e.model, { in: num(e.in), cached: num(e.cached), wrote: num(e.wrote), hour: num(e.hour), out: num(e.out) }) : null;
  const rows = (book().days[dayOf()] ||= []);
  const row = { kind, agent: String(e.agent || ''), conn: String(conn.id || ''), model: String(e.model || ''), chat: String(e.chat || '') };
  let at = rows.find((r) => same(r, row));
  if (!at) rows.push(at = { ...row, ...zero() });
  if (e.name) at.name = String(e.name).slice(0, 80);
  if (conn.name) at.ai = conn.name;
  plus(at, { ...e, cost: cost || 0, pictures: kind === 'picture' ? num(e.pictures ?? 1) : 0, times: 1, unknown: !plan && (cost === null || e.unsure) ? 1 : 0, planned: plan ? 1 : 0, planIn: plan ? e.in : 0, planOut: plan ? e.out : 0 });
  soon();
  for (const fn of ears) fn({ ...e, kind }, cost);
  return cost;
}
const ears = [];
const listen = (fn) => { ears.push(fn); };

/* ---------- the monthly limit and the saving mode ---------- */
const limit = () => num(settings.get().spending?.limit); // 0: off
const mode = () => (MODES.includes(settings.get().spending?.mode) ? settings.get().spending.mode : 'balanced');
function month() {
  const now = dayOf().slice(0, 7), sum = zero();
  for (const [d, rows] of Object.entries(book().days)) if (d.startsWith(now)) for (const r of rows) plus(sum, r);
  return sum;
}
let held = 0; // requests that are on their way, by what they may cost
function hold(cost) { cost = num(cost); held += cost; let on = true; return () => { if (on) held = Math.max(0, held - cost); on = false; }; }
const spent = () => month().cost + held;
const room = (cost = 0) => !limit() || spent() + num(cost) <= limit();

/* ---------- what the page can ask for ---------- */
const show = (s) => ({ cost: s.cost, known: !s.unknown, in: s.in, cached: s.cached, wrote: s.wrote, out: s.out, pictures: s.pictures, requests: s.times, ...(s.planned ? { plan: { requests: s.planned, in: s.planIn, out: s.planOut } } : {}) });
const state = () => ({ month: show(month()), limit: limit(), mode: mode() });
function look({ days } = {}) {
  const n = Math.min(KEEP, Math.max(1, Math.round(Number(days)) || 30)), first = ago(n - 1);
  const by = { days: new Map(), agents: new Map(), ais: new Map() }, total = zero();
  const into = (map, key, start, r) => { if (!map.has(key)) map.set(key, { ...start, sum: zero() }); const x = map.get(key); plus(x.sum, r); return x; };
  for (const [d, rows] of Object.entries(book().days).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (d < first) continue;
    for (const r of rows) {
      plus(total, r);
      into(by.days, d, { day: d }, r);
      const a = into(by.agents, r.agent || '', { id: r.agent || '', name: r.agent ? '' : 'Thumbnails page' }, r); if (r.name) a.name = r.name;
      const c = into(by.ais, `${r.conn} ${r.model}`, { conn: r.conn || '', name: '', model: r.model || '' }, r); if (r.ai) c.name = r.ai;
    }
  }
  const out = (map) => [...map.values()].map(({ sum, ...x }) => ({ ...x, ...show(sum) }));
  const most = (list) => list.sort((a, b) => b.cost - a.cost || b.in + b.out - a.in - a.out);
  return { days: out(by.days), agents: most(out(by.agents)), ais: most(out(by.ais)), total: show(total), ...state(), prices: { read: prices.READ, sources: prices.SOURCES } };
}
function set(input) {
  const now = { limit: limit(), mode: mode() };
  if (input.limit !== undefined) {
    const n = input.limit === null || input.limit === '' ? 0 : Number(input.limit);
    if (!Number.isFinite(n) || n < 0 || n > 1e6) throw new S.Fail(400, 'Type an amount in US dollars, such as 20.', { field: 'limit' });
    now.limit = Math.round(n * 100) / 100;
  }
  if (input.mode !== undefined) { if (!MODES.includes(input.mode)) throw new S.Fail(400, 'Pick one of the saving modes.', { field: 'mode' }); now.mode = input.mode; }
  settings.get().spending = now;
  settings.save();
  return state();
}

module.exports = { state, add, listen, room, hold, spent, look, set, mode, limit, routes: { GET: { '/api/usage': look }, POST: { '/api/usage/set': set } }, _: { FILE, forget: () => { clearTimeout(timer); timer = null; cache = null; }, store } };
