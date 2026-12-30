'use strict';
/* AIs that run on a plan the person already pays for: Claude Code and Grok (their own programs, started by lib/runner.js) and ChatGPT (lib/chatgpt.js).
   Hive never sees a sign-in: the person signs in inside the program itself. Hive opens no file of these programs, and asks only whether somebody is signed in.
   What a program says about the person (address, organisation) is dropped right where it comes in.
   data/plans.json holds how much of a plan is used, in parts of 1, and when that starts again. Nothing else. */
const path = require('path');
const { spawn, execFile } = require('child_process');
const S = require('./store');
const system = require('./system');
const bus = require('./bus');
const P = require('./providers');

const { Trouble } = P;
const FILE = path.join(S.DATA, 'plans.json');
const tune = { fresh: 5 * 60000, brief: 20000, wait: 20000, pause: 60000 };

/* ---------- the environment these programs get ----------
   A key in the environment would be used instead of the plan and would cost money, so no key of any service goes along, and nothing that sends the program elsewhere. */
const DROP = /^(ANTHROPIC_.*|CLAUDE.*|XAI_.*|GROK_.*|OPENAI_.*|HIVE_.*|PORT|NODE_OPTIONS|NODE_CHANNEL_.*|AWS_BEARER_TOKEN.*|VERTEX_.*|CLOUD_ML_.*|MCP_.*|MAX_MCP_.*|ENABLE_TOOL_SEARCH)$|(^|_)(API_?KEY|ACCESS_KEY|AUTH_TOKEN|API_TOKEN|ACCESS_TOKEN|SECRET|SECRET_KEY)$/i;
const KEEP = /^(CLAUDE_CONFIG_DIR|GROK_HOME)$/i; // where the person's own sign-in lives, when they moved it
const env = (more = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => KEEP.test(k) || !DROP.test(k))), ...more });
const QUIET = {
  'claude-plan': { DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_ARTIFACT: '1', CLAUDE_CODE_DISABLE_ATTACHMENTS: '1', CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1' }, // the last two: no text may pull a file of this PC into a message
  'grok-plan': { GROK_MEMORY: '0', GROK_SUBAGENTS: '0', GROK_WEB_FETCH: '0', GROK_WORKFLOWS: '0', GROK_CLAUDE_MCPS_ENABLED: 'false', GROK_CURSOR_MCPS_ENABLED: 'false' },
};

/* ---------- finding the program ---------- */
const APPS = {
  'claude-plan': {
    name: 'Claude Code', exe: 'claude', fake: 'HIVE_CLAUDE_FAKE', login: ['auth', 'login', '--claudeai'],
    install: { text: system.installLine('claude'), url: 'https://code.claude.com/docs/en/setup' },
    places: system.homes('claude'),
  },
  'grok-plan': {
    name: 'Grok', exe: 'grok', fake: 'HIVE_GROK_FAKE', login: ['login'],
    install: { text: system.installLine('grok'), url: 'https://docs.grok.com' },
    places: system.homes('grok'),
  },
};
// { file, args }: what to start. args go first, for the pretend programs of the tests. A dry run never finds a real one.
function find(kind) {
  const app = APPS[kind];
  if (process.env.HIVE_DRY) { const f = process.env[app.fake]; return f && S.exists(f) ? { file: process.execPath, args: [f] } : null; }
  const dirs = [...app.places, ...system.folders()];
  for (const d of dirs) { const f = path.join(d, system.exe(app.exe)); if (S.exists(f) && !S.isDir(f)) return { file: f, args: [] }; }
  return null;
}
// An empty folder, always the same one. The programs never start in a game of the person.
const room = () => { const d = path.join(S.DATA, 'plan-room'); S.mkdir(d); return d; };

/* ---------- is somebody signed in, and with a plan ---------- */
const known = new Map(); // kind -> { at, state, plan, problem }
const asking = new Map();
const title = (s) => (/^[a-z][\w -]{0,20}$/i.test(s || '') ? s[0].toUpperCase() + s.slice(1).toLowerCase() : '');
const WHO = {
  // Only these four fields are read. The answer also holds the address and the organisation, and they stop here.
  'claude-plan': (app) => new Promise((ok) => {
    execFile(app.file, [...app.args, 'auth', 'status'], { cwd: room(), env: env(QUIET['claude-plan']), windowsHide: true, timeout: tune.wait, maxBuffer: 1e6 }, (_e, out) => {
      let a = null;
      try { a = JSON.parse(String(out).slice(String(out).indexOf('{'))); } catch { /* said below */ }
      if (!a || typeof a !== 'object') return ok({ state: 'signedout', plan: '', problem: 'Claude Code did not say whether you are signed in. Update it with "claude update", then try again.' });
      const { loggedIn, authMethod, subscriptionType, apiProvider } = a;
      if (loggedIn !== true) return ok({ state: 'signedout', plan: '', problem: '' });
      if (authMethod !== 'claude.ai' || (apiProvider !== undefined && apiProvider !== 'firstParty')) return ok({ state: 'signedout', plan: '', problem: 'Claude Code is signed in with an account that pays for each use, so Hive does not use it. Sign in with your Claude plan.' });
      if (!subscriptionType || typeof subscriptionType !== 'string' || /free/i.test(subscriptionType)) return ok({ state: 'signedout', plan: '', problem: 'This Claude account has no plan that includes Claude Code. It needs Pro, Max or a team plan.' });
      return ok({ state: 'ready', plan: title(subscriptionType), problem: '' });
    });
  }),
  'grok-plan': (app) => require('./runner').grokWho(app),
};
// How it is now. fresh: ask again, also when it was asked a moment ago.
async function status(kind, fresh) {
  const app = find(kind), was = known.get(kind);
  if (!app) { const now = { at: Date.now(), state: 'missing', plan: '', problem: '' }; known.set(kind, now); return now; }
  if (!fresh && was && was.state !== 'missing' && Date.now() - was.at < (was.state === 'ready' ? tune.fresh : tune.brief)) return was;
  if (!asking.has(kind)) asking.set(kind, WHO[kind](app).catch(() => ({ state: 'signedout', plan: '', problem: `${APPS[kind].name} did not answer. Try again.` })).then((r) => {
    const now = { ...r, at: Date.now() };
    known.set(kind, now);
    if (was && (was.state !== now.state || was.problem !== now.problem)) bus.changed();
    return now;
  }).finally(() => asking.delete(kind)));
  return asking.get(kind);
}
const signIn = (kind) => new Trouble('key', `Sign in to ${APPS[kind].name} with your plan first, on the AIs page.`, { fix: 'connect' });
// Before a program gets a message: it is there, and somebody is signed in with a plan. Gives back what to start.
async function ready(kind) {
  const app = find(kind);
  if (!app) throw new Trouble('key', `${APPS[kind].name} is not on this PC any more. The AIs page shows how to get it.`, { fix: 'connect' });
  const s = await status(kind);
  if (s.state !== 'ready') { const now = await status(kind, true); if (now.state !== 'ready') throw now.problem ? new Trouble('key', now.problem, { fix: 'connect' }) : signIn(kind); }
  const stop = full(kind);
  if (stop) throw stop;
  return app;
}
const lost = (kind) => known.delete(kind); // the program itself said that the sign-in is over

/* ---------- how much of the plan is used ---------- */
let book = null, timer = null;
const shelf = () => (book ||= (() => { const b = S.readJson(FILE, {}); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; })());
function store() { clearTimeout(timer); timer = null; try { S.writeJson(FILE, shelf()); } catch (e) { console.error(e.message); } }
const later = () => { timer ||= setTimeout(store, 500); timer.unref(); };
const part = (w) => { const used = Number(w?.utilization), at = Number(w?.resetsAt); return Number.isFinite(used) ? { used: Math.min(1, Math.max(0, used)), resets: Number.isFinite(at) && at > 0 ? (at < 1e11 ? at * 1000 : at) : 0 } : null; };
const WINDOWS = { five_hour: 'session', seven_day: 'week' };
const gone = (w) => w?.status === 'rejected' || Number(w?.utilization) >= 1;
// Until when a plan counts as used up. When going on could cost money and nobody said when it starts again, five hours, the length of the short window.
const until = (b) => (b?.full ? b.full.until || (b.spend ? b.full.at + 5 * 3600e3 : b.full.at + tune.pause) : 0);
// One rate_limit_event of Claude Code. Gives back { over, spend, limits }.
function heard(kind, info) {
  const b = (shelf()[kind] ||= {}), now = { ...b.limits };
  for (const [k, to] of Object.entries(WINDOWS)) { const w = part(info.unifiedWindows?.[k]); if (w) now[to] = w; }
  if (!info.unifiedWindows && WINDOWS[info.rateLimitType]) { const w = part(info); if (w) now[WINDOWS[info.rateLimitType]] = w; }
  // spend: past the limit this account would go on and pay. When it does not say, Hive counts on it.
  const spend = !(info.overageStatus === 'rejected' || info.overageEnabled === false);
  // A no can be about one model only: one that has its own limit, or that is not part of this plan.
  const only = info.status === 'rejected' && (info.errorCode === 'credits_required' || (!!info.rateLimitType && !WINDOWS[info.rateLimitType] && info.rateLimitType !== 'overage'));
  const full = (info.status === 'rejected' && !only) || Object.keys(WINDOWS).some((k) => gone(info.unifiedWindows?.[k]));
  Object.assign(b, { limits: now, spend, at: Date.now() });
  const was = until(b) > Date.now() ? b.full : null;
  if (full || info.isUsingOverage) {
    // The window that is used up, and the one that takes longest when there are more.
    const hit = Object.keys(WINDOWS).filter((k) => gone(info.unifiedWindows?.[k])).map((k) => [k, part(info.unifiedWindows[k])?.resets || 0]).sort((x, y) => y[1] - x[1])[0];
    const next = { at: Date.now(), until: hit?.[1] || part({ utilization: 1, resetsAt: info.resetsAt })?.resets || 0, window: hit?.[0] || info.rateLimitType || '' };
    if (!was || was.window === next.window || next.until >= was.until) b.full = next;
  } else if (!was) delete b.full;
  else { // Only good news about that same window counts. Another one says nothing about it.
    const w = info.unifiedWindows?.[was.window];
    if (was.window && (w ? !gone(w) && Number.isFinite(Number(w.utilization)) : !info.unifiedWindows && info.rateLimitType === was.window)) delete b.full;
  }
  later();
  return { full, spend, extra: only && !full && info.errorCode === 'credits_required', over: info.isUsingOverage === true, limits: limits(kind) };
}
function limits(kind) {
  const l = shelf()[kind]?.limits, now = Date.now();
  if (!l) return null;
  const one = (w) => (w ? (w.resets && w.resets <= now ? { used: 0, resets: 0 } : { used: w.used, resets: w.resets }) : null);
  return l.session || l.week ? { session: one(l.session), week: one(l.week) } : null;
}
const clock = (ms) => { const d = new Date(ms), same = d.toDateString() === new Date().toDateString(); return `${same ? '' : `${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} at `}${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };
// The sentence for a plan that is used up. Never followed by another way to pay.
function used(kind, { over } = {}) {
  const b = shelf()[kind] || {}, l = limits(kind) || {}, name = APPS[kind].name;
  const at = b.full?.until || Math.max(0, ...[l.session, l.week].filter((w) => w && w.used >= 1).map((w) => w.resets)) || 0;
  const when = at > Date.now() ? ` It starts again ${/ at /.test(clock(at)) ? 'on' : 'at'} ${clock(at)}.` : '';
  return new Trouble('credit', over ? `Your ${name} plan is used up, and going on would cost extra. So Hive stopped here.${when}` : `Your ${name} plan has reached its limit.${when} Wait until then, or use another AI for now.`, { fix: 'connect' });
}
// Told by an answer without numbers: the limit is reached.
// spend: what it said was about money, so another try could cost some.
function reached(kind, spend) { const b = (shelf()[kind] ||= {}); if (spend) b.spend = true; b.full = { window: '', until: 0, ...(until(b) > Date.now() ? b.full : {}), at: Date.now() }; later(); bus.changed(); }
// Known to be used up: nothing is started. Where going on could cost money that holds until the plan starts again. Otherwise the next try may find out after a minute.
function full(kind) {
  const b = shelf()[kind], f = b?.full;
  if (!f || until(b) <= Date.now()) return null;
  if (!b.spend && Date.now() - f.at > tune.pause) return null;
  return used(kind, { over: !!b.spend });
}

/* ---------- what the page can ask for ---------- */
const connections = () => require('./connections');
const chatgpt = () => { try { return S.exists(path.join(__dirname, 'chatgpt.js')) ? require('./chatgpt') : null; } catch (e) { console.error('chatgpt', e.message); return null; } };
const linked = (kind) => connections().state().list.some((c) => c.kind === kind);
const entry = (kind, s) => ({ kind, name: APPS[kind].name, state: s.state === 'ready' && linked(kind) ? 'linked' : s.state, plan: s.plan || '', limits: limits(kind), install: APPS[kind].install, problem: s.problem || (s.state === 'ready' && full(kind)?.message) || '' });
async function list({ fresh } = {}) {
  const all = await Promise.all(Object.keys(APPS).map(async (k) => entry(k, await status(k, !!fresh))));
  const c = chatgpt()?.state();
  return c ? [all[0], { install: null, ...c }, ...all.slice(1)] : all;
}
const kindOf = (b) => { if (!Object.hasOwn(APPS, b?.kind) && b?.kind !== 'openai-plan') throw new S.Fail(400, 'Pick one of the plans in the list.'); return b.kind; };
// Opens the program's own sign-in in a window the person can see. What happens there is between them and the program.
async function signin(b) {
  const kind = kindOf(b);
  if (kind === 'openai-plan') { const r = await chatgpt().signIn({ account: typeof b.account === 'string' ? b.account : undefined }); return { waiting: !!r.waiting }; }
  const app = find(kind), { name, exe, login } = APPS[kind];
  if (!app) throw new S.Fail(400, `Install ${name} first. The line for it is shown here.`);
  known.delete(kind);
  if (process.env.HIVE_DRY) return { ran: [exe, ...login].join(' ') };
  if (system.kind() === 'windows' && /["%^&]/.test(app.file + room())) throw new S.Fail(400, `Hive cannot open ${name} in its folder. Open a terminal yourself and type: ${[exe, ...login].join(' ')}`);
  if (!system.openTerminal({ title: `Hive - ${name}`, dir: room(), exe: app.file, args: login, env: env() }, path.join(S.DATA, 'terminal'))) throw new S.Fail(500, `Hive found no terminal it knows. Open one yourself and type: ${[exe, ...login].join(' ')}`);
  return { waiting: true };
}
async function link(b) {
  const kind = kindOf(b);
  if (kind === 'openai-plan') { if (!/^(ready|linked)$/.test(chatgpt()?.state().state)) throw new S.Fail(400, 'Sign in with ChatGPT first.'); return connections().link(kind); }
  const s = await status(kind, true);
  if (s.state === 'missing') throw new S.Fail(400, `Install ${APPS[kind].name} first. The line for it is shown here.`);
  if (s.state !== 'ready') throw new S.Fail(400, s.problem || `Sign in to ${APPS[kind].name} first.`);
  return connections().link(kind, s.plan);
}
// For connections.check: what is wrong with this plan right now, or ''. The person asked, so a limit that was reached is tried again too,
// but never one behind which the account would go on and pay: that one holds until the plan starts again.
async function check(kind) { const b = shelf()[kind]; if (b?.full && !(b.spend && until(b) > Date.now())) { delete shelf()[kind].full; later(); } const s = await status(kind, true); return s.state === 'ready' ? '' : s.state === 'missing' ? `${APPS[kind].name} is not on this PC any more.` : s.problem || signIn(kind).message; }

/* ---------- programs that run ---------- */
const running = new Set();
// Ends this one program and what it started, and nothing else.
const kill = system.endTree;
function start(app, args, more) {
  const child = spawn(app.file, [...app.args, ...args], { cwd: room(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: env(more), ...system.group() });
  running.add(child);
  child.on('error', () => running.delete(child));
  child.on('exit', () => running.delete(child));
  child.stdin.on('error', () => {});
  return child;
}
process.on('exit', () => { for (const c of running) kill(c, true); });

module.exports = {
  APPS, QUIET, tune, env, find, room, status, ready, lost, limits, heard, used, reached, full, check, start, kill, list,
  routes: { GET: { '/api/plans': (q) => list({ fresh: q?.fresh === '1' }) }, POST: { '/api/plans/signin': signin, '/api/plans/link': link } },
  _: { FILE, forget: () => { known.clear(); book = null; clearTimeout(timer); timer = null; }, store, running },
};
