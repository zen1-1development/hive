'use strict';
// Talks to Roblox Studio through the MCP server that comes with it (stdio, one JSON message per line).
// The process starts when it is needed and goes away after five quiet minutes.
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const S = require('./store');
const system = require('./system');
const bus = require('./bus');

const SERVER = system.studioServer();
// Tests bring their own Studio, so a dry run never reaches a real one.
const FAKE = process.env.HIVE_DRY ? process.env.HIVE_STUDIO_FAKE || '' : '';
const cfg = {
  start: () => (FAKE
    ? spawn(process.execPath, [FAKE], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    : spawn(SERVER.file, SERVER.args, { windowsHide: true, ...SERVER.options, stdio: ['pipe', 'pipe', 'ignore'], env: S.cleanEnv() })),
  installed: () => (process.env.HIVE_DRY ? !!FAKE : SERVER.there()),
  open: () => (FAKE ? Promise.resolve(true) : system.studioOpen()),
  idle: 5 * 60000, answer: 20000, work: 10 * 60000, settle: 6000, check: 30000, again: 10000,
};

const NOT_INSTALLED = SERVER.never ? 'Roblox Studio is not available for Linux, so agents cannot work in Studio on this PC. Everything else in Hive works.' : 'Roblox Studio is not on this PC, or it is too old. Install or update it from create.roblox.com, open it once, then check again.';
const CLOSED = 'Roblox Studio is closed. Open your game in Studio, then check again.';
const SWITCH_OFF = 'Studio is open, but Hive cannot reach it. In Studio, open Assistant, press the ... menu, choose Manage MCP Servers and turn on "Enable Studio as MCP server". Then check again.';
const SILENT = 'Roblox Studio did not answer. Restart Studio, then check again.';

/* ---------- what each tool may do ----------
   Sorted by hand from the descriptions of the real server (December 2026, 50 tools). A tool that is not here,
   or that the server itself no longer calls read-only, counts as changing things. */
const LOOKS = new Set([
  'list_roblox_studios', 'get_studio_state', 'list_place', 'search_game_tree', 'inspect_instance', 'script_read', 'script_search', 'script_grep',
  'get_console_output', 'screen_capture', 'capture_plugin_gui', 'list_plugin_guis', 'list_plugin_actions', 'get_permissions', 'search_asset',
  'wait_job_finished', 'get_best_practices', 'list_roblox_skills', 'get_roblox_skill', 'http_get', // http_get only opens Roblox's own docs
]);
const NEVER = new Set(['request_permission_change', 'open_cloud_invoke', 'submit_feedback', 'create_skill', 'edit_skill', 'subagent']);
const ALWAYS = new Set(['upload_image', 'save_place', 'close_place', 'open_place', 'insert_asset', 'store_image']);
// The list of places must never wait in the line: every change in the line waits for that list.
const LIST = 'list_roblox_studios';
const isSafe = (t) => t.name === LIST || LOOKS.has(t.name) && t.annotations?.readOnlyHint !== false && !t.annotations?.destructiveHint;
const always = (name) => ALWAYS.has(name);

/* ---------- the connection ---------- */
const known = { on: false, places: [], problem: '', checked: 0 };
let live = null; // { child, waiting, tools, stale, dead }
let opening = null;
let quiet = null;
let nextId = 0;

const gone = (message) => Object.assign(new S.Fail(503, message, { fix: 'studio' }), { gone: true });
const stopped = () => Object.assign(new S.Fail(499, 'Stopped.'), { name: 'AbortError' });

function rest() {
  clearTimeout(quiet);
  if (!live || live.waiting.size) return;
  quiet = setTimeout(close, cfg.idle);
  quiet.unref();
}
// The real server leaves by itself when its input closes, also when Hive is stopped the hard way.
function close() {
  clearTimeout(quiet);
  const link = live;
  live = null;
  if (link) end(link, gone('The connection to Studio was closed.'));
}
function end(link, error) {
  if (link.dead) return;
  link.dead = true;
  if (live === link) live = null;
  for (const w of [...link.waiting.values()]) w.no(error);
  const { child } = link;
  try { child.stdin.end(); } catch { /* already closed */ }
  if (child.exitCode !== null || child.signalCode || !child.pid) return;
  const late = setTimeout(() => {
    if (child.exitCode !== null) return;
    system.endTree(child);
  }, 2500);
  child.once('exit', () => clearTimeout(late));
}

function begin() {
  const child = cfg.start();
  const link = { child, waiting: new Map(), tools: null, stale: false, dead: false };
  let buffer = '';
  child.stdin.on('error', () => {});
  child.on('error', () => end(link, gone(NOT_INSTALLED)));
  child.on('exit', () => end(link, gone('The connection to Studio dropped.')));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (text) => {
    buffer += text;
    if (buffer.length > 80e6) return end(link, gone(SILENT));
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line) { try { take(link, JSON.parse(line)); } catch { /* not a message */ } }
    }
  });
  return link;
}
const write = (link, message) => { if (!link.dead) link.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); };

function take(link, m) {
  if (!m || typeof m !== 'object') return;
  if (m.method) {
    if (m.id !== undefined) write(link, m.method === 'ping' ? { id: m.id, result: {} } : { id: m.id, error: { code: -32601, message: 'Not supported' } });
    else if (m.method === 'notifications/tools/list_changed') link.stale = true;
    return;
  }
  const w = link.waiting.get(m.id);
  if (!w) return;
  if (m.error) w.no(new S.Fail(502, `Studio answered: ${String(m.error.message || 'something went wrong').slice(0, 500)}`));
  else w.ok(m.result || {});
}

function ask(link, method, params, { signal, timeout = cfg.answer } = {}) {
  return new Promise((ok, no) => {
    if (link.dead) return no(gone('The connection to Studio dropped.'));
    if (signal?.aborted) return no(stopped());
    const id = ++nextId;
    const done = (fn) => (v) => { clearTimeout(timer); signal?.removeEventListener('abort', halt); link.waiting.delete(id); rest(); fn(v); };
    const cancel = (reason) => write(link, { method: 'notifications/cancelled', params: { requestId: id, reason } });
    const w = { ok: done(ok), no: done(no) };
    const halt = () => { cancel('Stopped by the user'); w.no(stopped()); };
    const timer = setTimeout(() => { cancel('Took too long'); w.no(Object.assign(new S.Fail(504, SILENT, { fix: 'studio' }), { late: true })); }, timeout);
    signal?.addEventListener('abort', halt, { once: true });
    clearTimeout(quiet);
    link.waiting.set(id, w);
    write(link, { id, method, params });
  });
}

async function list(link) {
  const all = [];
  let cursor;
  for (let page = 0; page < 50; page++) {
    const r = await ask(link, 'tools/list', cursor ? { cursor } : {});
    all.push(...(Array.isArray(r.tools) ? r.tools : []).filter((t) => t && typeof t.name === 'string'));
    if (!r.nextCursor || r.nextCursor === cursor) break;
    cursor = r.nextCursor;
  }
  link.tools = all;
  link.stale = false;
}

async function connect() {
  if (live && !live.dead) { if (live.stale) await list(live); return live; }
  if (!cfg.installed()) throw gone(NOT_INSTALLED);
  opening ||= (async () => {
    const link = begin();
    try {
      await ask(link, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'hive', title: 'Hive', version: require('../package.json').version } });
      write(link, { method: 'notifications/initialized' });
      await list(link);
      live = link;
      rest();
      return link;
    } catch (e) { end(link, e); throw e; }
  })().finally(() => { opening = null; });
  return opening;
}

/* ---------- for the engine ---------- */
async function tools(mode) {
  const link = await connect();
  return link.tools.filter((t) => !NEVER.has(t.name)).map((t) => ({ name: t.name, description: String(t.description || ''), input_schema: t.inputSchema || { type: 'object', properties: {} }, safe: isSafe(t) }))
    .filter((t) => t.safe || mode === 'work');
}

const flat = (r) => {
  const texts = [], images = [];
  for (const c of Array.isArray(r.content) ? r.content : []) {
    if (c.type === 'text') texts.push(String(c.text ?? ''));
    else if (c.type === 'image' && typeof c.data === 'string') images.push({ mime: String(c.mimeType || 'image/png'), data: c.data });
    else if (c.type === 'resource' && c.resource?.text) texts.push(String(c.resource.text));
  }
  if (!texts.length && !images.length && r.structuredContent) texts.push(JSON.stringify(r.structuredContent));
  return { text: texts.join('\n'), images, error: !!r.isError };
};

// Changes wait for each other. Looking does not wait.
let line = Promise.resolve();
function inLine(run, signal) {
  const mine = line.then(() => { if (signal?.aborted) throw stopped(); return run(); });
  line = mine.catch(() => {});
  if (!signal) return mine;
  return new Promise((ok, no) => {
    const halt = () => no(stopped());
    if (signal.aborted) return halt();
    signal.addEventListener('abort', halt, { once: true });
    mine.then(ok, no).finally(() => signal.removeEventListener('abort', halt));
  });
}

// Gives up on something slow, so one silent answer can't hold up every change after it.
const within = (promise, ms, signal, late) => new Promise((ok, no) => {
  const end = (fn) => (v) => { clearTimeout(timer); signal?.removeEventListener('abort', halt); fn(v); };
  const halt = () => end(no)(stopped());
  const timer = setTimeout(() => end(no)(new S.Fail(504, late, { fix: 'studio' })), ms);
  signal?.addEventListener('abort', halt, { once: true });
  promise.then(end(ok), end(no));
});

// check(places, problem) runs when a change is at the front of the line, right before it is sent, with the places that are open
// at that moment. It throws to keep the change from happening. A change may wait here for minutes, and a window can show another place by then.
// by: { chat, title, agent, game, why } for the list of script changes.
async function call(name, args, signal, check, by) {
  if (NEVER.has(name)) throw new S.Fail(403, `Hive does not let agents use ${name}.`);
  const no = refuse(name, args);
  if (no) throw new S.Fail(400, no);
  const run = async () => {
    for (let again = false; ; again = true) {
      const link = await connect();
      const tool = link.tools.find((t) => t.name === name);
      if (!tool) throw new S.Fail(404, `Studio has no tool called ${String(name).slice(0, 60)}.`);
      let sent = false, was = null, place = null;
      const keep = (after, unsure) => { try { onScript({ path: args.file_path, place, before: was.text, after, created: !!was.missing, unsure, by }); } catch (e) { console.error(e); } };
      try {
        if (check) {
          const now = await within(look(), cfg.check, signal, 'Studio did not say in time which place is open, so this change was not sent. Nothing was changed. Try again in a minute.');
          if (signal?.aborted) throw stopped();
          if (link.dead) throw gone('The connection to Studio dropped.');
          check(now.places, now.problem);
        }
        if (isScript(name, args)) {
          place = known.places.find((p) => p.id === args.studio_id) || null;
          try { was = await askScript(link, args.studio_id, args.file_path, signal); } catch (e) { if (e.gone || e.name === 'AbortError') throw e; was = { text: null }; }
          check?.script?.(was);
        }
        sent = true;
        const out = flat(await ask(link, 'tools/call', { name, arguments: args || {} }, { signal, timeout: name === LIST ? cfg.answer : cfg.work }));
        if (name === LIST) learn(out);
        // Not stopped by Stop: the change is there, so it has to be in the list.
        if (was && !out.error) keep((await askScript(link, args.studio_id, args.file_path).catch(() => ({ text: null }))).text);
        return out;
      } catch (e) {
        const change = sent && !isSafe(tool);
        if (change && was) keep(null, true); // nobody knows whether it happened
        if (change && e.late) throw new S.Fail(504, 'Studio did not answer in time, so this change may or may not have happened. Look in Studio before it is tried again.', { fix: 'studio' });
        if (!e.gone) throw e;
        // Doing a change twice is worse than not doing it, so only looking is tried again.
        if (change) throw gone('The connection to Studio dropped during this change. Check in Studio whether it happened before you try again.');
        if (again) throw e;
      }
    }
  };
  if (signal?.aborted) throw stopped();
  const tool = live?.tools?.find((t) => t.name === name) || (await connect()).tools.find((t) => t.name === name);
  return tool && isSafe(tool) ? run() : inLine(run, signal);
}

/* ---------- scripts, and the way back ----------
   Right before a script is changed Hive reads it, and once more after that. changes.js keeps both. */
let onScript = () => {};
// "    12→local x = 1" for every line, numbered from 1. Anything else is no script Hive can trust to put back.
function plainScript(r) {
  if (r.error) return /script not found/i.test(r.text) ? { missing: true, text: null } : { text: null };
  if (r.text === '') return { text: '' };
  const out = [];
  for (const line of r.text.split('\n')) { const m = /^\s*(\d+)\u2192([\s\S]*)$/.exec(line); if (!m || Number(m[1]) !== out.length + 1) return { text: null }; out.push(m[2]); }
  return { text: out.join('\n') };
}
const askScript = async (link, id, file, signal) => plainScript(flat(await ask(link, 'tools/call', { name: 'script_read', arguments: { studio_id: id, datamodel_type: 'Edit', target_file: file } }, { signal, timeout: cfg.answer })));
const script = async (id, file) => plainScript(await call('script_read', { studio_id: id, datamodel_type: 'Edit', target_file: file }));
const isScript = (name, a) => name === 'multi_edit' && typeof a?.file_path === 'string' && !!a.file_path && typeof a.studio_id === 'string';
// Code that writes a script's text would go around all of this, and multi_edit does the same job.
const WRITES = /\.\s*Source\s*(?:=(?!=)|\.\.=)|\[\s*(["'])Source\1\s*\]\s*(?:=(?!=)|\.\.=)|\b(?:UpdateSourceAsync|EditTextAsync)\b/;
const refuse = (name, a) => (name === 'execute_luau' && WRITES.test(String(a?.code || '')) ? 'Hive keeps the old version of every script, so the developer can undo a change. Code that writes a script\'s Source goes around that. Use multi_edit to change or create scripts.' : '');

/* ---------- which places are open ---------- */
function readPlaces(text) {
  let v;
  try { v = JSON.parse(text); } catch { try { v = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { return []; } }
  return (Array.isArray(v?.studios) ? v.studios : []).filter((s) => s && s.id).slice(0, 30).map((s) => ({
    id: String(s.id), name: String(s.name || '').replace(/\s*\(placeId: \d+\)\s*$/, '').trim().slice(0, 120) || 'Studio without a place', placeId: s.placeId ? String(s.placeId) : '',
  }));
}
let onPlaces = () => {}; // told every time Hive hears which places are open
function set(next) {
  const before = JSON.stringify([known.on, known.places, known.problem]);
  Object.assign(known, { on: false, places: [], problem: '' }, next, { checked: Date.now() });
  onPlaces(known.places);
  if (JSON.stringify([known.on, known.places, known.problem]) !== before) bus.changed();
}
function learn(out) { const places = readPlaces(out.text); if (places.length) set({ on: true, places }); }

let checking = null;
const refresh = () => (checking ||= look().finally(() => { checking = null; }));
async function look() {
  try {
    // A server that was just started needs a moment before Studio finds it.
    for (const until = Date.now() + cfg.settle; ;) {
      const out = await call(LIST, {});
      if (readPlaces(out.text).length) break; // call() has stored them
      const open = await cfg.open();
      if (!open || Date.now() >= until) { set({ problem: open ? SWITCH_OFF : CLOSED }); break; }
      await new Promise((ok) => setTimeout(ok, 700));
    }
  } catch (e) { set({ problem: e instanceof S.Fail ? e.message : SILENT }); }
  return state();
}

/* The person pressed Sync. A connection that was there all the time but finds no place is made anew once, because Studio may have been closed and opened since. */
async function renew() {
  const s = await refresh();
  if (s.on || !cfg.installed() || !live || live.waiting.size || !(await cfg.open())) return s;
  close();
  return refresh();
}
/* While somebody has Hive open, and Studio was looked for before: asks over the connection that is there which places are open, so Studio that was closed and opened again
   is found by itself. A connection that is gone is made again, later and later when that does not work. When nobody looks nothing happens here, and the connection ends after its quiet time. */
let tries = 0, rested = 0, empty = 0, pulsing = false;
async function pulse(looking) {
  if (!looking || !known.checked || pulsing || checking || Date.now() < rested || !cfg.installed()) return;
  pulsing = true;
  try {
    const out = flat(await ask(await connect(), 'tools/call', { name: LIST, arguments: {} }));
    tries = 0;
    if (readPlaces(out.text).length) { empty = 0; learn(out); }
    else if (known.on) await refresh(); // it was open a moment ago: says once what happened
    else if (++empty % 20 === 0 && live && !live.waiting.size) close(); // the next time with a new one
  } catch (e) {
    rested = Date.now() + Math.min(5 * 60000, cfg.again * 2 ** ++tries);
    if (known.on) set({ problem: e instanceof S.Fail ? e.message : SILENT });
  } finally { pulsing = false; }
}

const state = () => {
  const installed = cfg.installed();
  return { installed, on: installed && known.on, places: installed ? known.places : [], problem: installed ? known.problem : NOT_INSTALLED, checked: known.checked, ...(SERVER.never && !installed ? { never: true } : {}) };
};

module.exports = {
  state, tools, call, always, refresh, renew, pulse, close, refuse, script, onScript: (fn) => { onScript = fn; }, onPlaces: (fn) => { onPlaces = fn; },
  routes: { GET: {}, POST: { '/api/studio/refresh': refresh } },
  _: { cfg, known, pid: () => live?.child.pid, LOOKS, NEVER, ALWAYS, readPlaces, plainScript },
};
