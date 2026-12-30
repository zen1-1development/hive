'use strict';
// The AIs a person has connected. Keys are kept locked (lib/keys.js) and never leave the engine.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./store');
const keys = require('./keys');
const system = require('./system');
const P = require('./providers');

const FILE = path.join(S.DATA, 'connections.json');
let cache = null, games = [], shelf = null, choice = null; // choice: { was, id } once a plan was taken away: which AI the agents without one of their own use now. id is '' until the person says so.
// games: the Roblox keys of lib/stats.js. shelf: the ChatGPT sign-in of lib/chatgpt.js
function all() {
  if (cache) return cache;
  const saved = S.readJson(FILE, null);
  if (!saved && S.exists(FILE)) fs.copyFileSync(FILE, path.join(S.DATA, `connections-unreadable-${Date.now()}.json`));
  cache = (Array.isArray(saved) ? saved : []).filter((c) => c && P.KINDS[c.kind] && c.id);
  games = (Array.isArray(saved) ? saved : []).filter((c) => c && c.kind === 'roblox' && c.game && c.secret);
  shelf = (Array.isArray(saved) ? saved : []).find((c) => c && c.kind === 'chatgpt-accounts') || null;
  choice = (Array.isArray(saved) ? saved : []).find((c) => c && c.kind === 'choice') || null;
  return cache;
}
const store = () => S.writeJson(FILE, [...all(), ...games, ...(shelf ? [shelf] : []), ...(choice ? [choice] : [])]);
const find = (id) => { const c = all().find((x) => x.id === id); if (!c) throw new S.Fail(404, 'That AI is not connected any more.'); return c; };
// both: for agents and for pictures. text: only agents. pictures: never an agent's.
const planned = (c) => !!P.KINDS[c.kind].plan;
const useOf = (c) => (/^(text|pictures)$/.test(c.use) ? c.use : 'both');
const pub = (c) => ({ id: c.id, kind: c.kind, name: c.name, baseUrl: c.baseUrl, model: c.model, models: c.models || [], pictures: c.pictures || [], use: useOf(c), tail: c.tail || '', ok: !c.problem, problem: c.problem || '', ...(planned(c) ? { plan: true } : {}), ...(c.kind === 'openai-plan' ? { names: Object.fromEntries((c.models || []).map((m) => [m, c.info?.[m]?.name || m])) } : {}) });

// What can be connected with a key or an address. The plans have their own list, /api/plans.
const kinds = Object.entries(P.KINDS).filter(([, k]) => !k.plan).map(([kind, k]) => ({ kind, name: k.name, keyPage: k.keyPage, needsKey: k.needsKey, needsUrl: !!k.needsUrl }));
// On macOS the first look into the keychain can ask the person something, so there it waits until a key is needed.
const state = () => { if (system.kind() === 'windows') warm(); const open = undecided(), note = keys.note(); return { kinds, list: all().map(pub), first: first(), ...(open ? { choose: open } : {}), ...(note ? { note } : {}) }; }; // note: these keys are not saved, and why.
// choose: { was } while the person has to say which AI comes after a plan
// Opens the saved keys once, in the background, so the first message does not have to wait for Windows.
let warming = null;
const warm = () => (warming ||= Promise.allSettled([...all().filter((c) => c.secret).map((c) => keys.unlock(c.secret)), ...(all(), shelf ? [require('./chatgpt').warm()] : [])]));

// Opens every saved key, those of Roblox and the ChatGPT sign-in too, and gives the names of what stayed shut. For lib/share.js.
async function openAll() {
  const list = [...all().filter((c) => c.secret).map((c) => [c.name, c.secret]), ...games.map((c) => ['a game on the Stats page', c.secret]), ...(shelf?.accounts || []).filter((a) => a.secret).map((a) => ['your ChatGPT plan', a.secret])];
  const shut = await Promise.all(list.map(([name, secret]) => keys.unlock(secret).then(() => '', () => name)));
  return [...new Set(shut.filter(Boolean))];
}

const field = (name, message) => new S.Fail(400, message, { field: name });
// Only https, or http on this PC. The built-in services keep their own address, except for one on this PC.
function address(kind, wanted) {
  const own = P.KINDS[kind].url;
  const text = String(wanted || '').trim();
  if (!text) { if (own) return own; throw field('baseUrl', 'Fill in the address of this AI, such as https://example.com/v1'); }
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(text) ? text : (P.isLocal(text.split(/[:/]/)[0]) ? 'http://' : 'https://') + text); } catch { throw field('baseUrl', 'This is not a web address.'); }
  if (u.username || u.password || u.search || u.hash) throw field('baseUrl', 'Use the plain address, without a name, password or anything after a question mark.');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && P.isLocal(u.hostname))) throw field('baseUrl', 'The address must start with https://. Only an AI on this PC may use http://');
  const clean = u.href.replace(/\/+$/, '').replace(/\/(chat\/completions|models|messages|responses)$/, '');
  if (own && kind !== 'ollama' && clean !== own && !P.isLocal(u.hostname)) throw field('baseUrl', `${P.KINDS[kind].name} has its own address. For another service, choose "${P.KINDS.custom.name}".`);
  return clean;
}

// Asks for the list of models, which costs nothing and shows whether the key works.
async function probe(entry, key) {
  try { return await P.models(entry, key); }
  catch (e) {
    // People often leave out the /v1 at the end.
    if (e.why === 'model' && /^(custom|ollama)$/.test(entry.kind) && !/\/v\d\w*$/.test(entry.baseUrl)) {
      const other = { ...entry, baseUrl: entry.baseUrl + '/v1' };
      try { const r = await P.models(other, key); entry.baseUrl = other.baseUrl; return r; } catch (again) { if (again.why === 'key') throw again; }
    }
    throw e;
  }
}
const plain = (e) => (e instanceof P.Trouble ? e.message : 'Something went wrong while checking this AI.');
function take(entry, found) {
  Object.assign(entry, { models: found.models, pictures: found.pictures || [], info: found.info, checked: Date.now(), problem: '' });
  if (useOf(entry) === 'pictures') return; // its model is picked where the pictures are made
  if (!entry.model) entry.model = P.best(entry.kind, found.models);
  if (!entry.model) entry.problem = entry.kind === 'ollama' ? 'Ollama has no models yet. Download one in Ollama, then check again.' : `${entry.name} has no models to chat with.`;
  else if (found.models.length && !found.models.includes(entry.model)) entry.problem = `${entry.name} no longer has the model ${entry.model}. Pick another one.`;
}

async function save(input) {
  const old = input.id ? find(input.id) : null;
  const kind = old ? old.kind : input.kind;
  if (!Object.hasOwn(P.KINDS, kind)) throw new S.Fail(400, 'Pick one of the AIs in the list.', { field: 'kind' });
  const K = P.KINDS[kind];
  if (K.plan) return savePlan(old, input);
  const key = String(input.key || '').trim();
  if (key && !/^[\x21-\x7e]{1,2000}$/.test(key)) throw field('key', 'This does not look like a key. Copy it again, without spaces or line breaks.');
  const model = input.model === undefined ? old?.model || '' : String(input.model).trim();
  if (model.length > 200 || /[\x00-\x1f]/.test(model)) throw field('model', 'This is not a model name.');
  const use = input.use === undefined ? old?.use || 'both' : input.use;
  if (!/^(both|text|pictures)$/.test(use)) throw field('use', 'Pick what this AI is for.');
  const baseUrl = input.baseUrl === undefined && old ? old.baseUrl : address(kind, input.baseUrl);
  // A saved key only ever goes to the address it was given for.
  if (old?.secret && !key && new URL(baseUrl).origin !== new URL(old.baseUrl).origin) throw field('key', 'The address changed, so paste the key again.');
  if (K.needsKey && !key && !old?.secret) throw field('key', `Paste your ${K.name} key.`);

  const entry = {
    id: old ? old.id : crypto.randomBytes(5).toString('hex'), kind, name: String(input.name ?? old?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || (kind === 'ollama' ? 'Ollama' : K.name), baseUrl, model, use,
    secret: old?.secret || '', tail: old?.tail || '', models: old?.models || [], pictures: old?.pictures || [], info: old?.info || {}, checked: old?.checked || 0, problem: '',
  };
  if (key) keys.know(key);
  const real = key || (old?.secret ? await keys.unlock(old.secret) : '');
  try { take(entry, await probe(entry, real)); }
  catch (e) {
    if (e.why === 'key') throw field('key', e.message);
    if (kind === 'custom' && e.why === 'model' && !entry.model && use !== 'pictures') throw field(/did not answer like/.test(e.message) ? 'baseUrl' : 'model', `${entry.name} does not list its models. Check the address, or type the name of the model.`);
    if (kind === 'custom' && e.why !== 'model') throw field('baseUrl', plain(e));
    if (!(kind === 'custom' && e.why === 'model')) entry.problem = plain(e); // no internet right now is no reason to lose the key
    entry.checked = Date.now();
  }
  if (key) { entry.secret = await keys.lock(key); entry.tail = keys.tail(key); }
  const at = all().findIndex((c) => c.id === entry.id);
  if (old && at < 0) throw new S.Fail(404, 'That AI is not connected any more.');
  if (at >= 0) all()[at] = entry; else all().push(entry);
  if (!old && undecided() && use !== 'pictures') choice.id = entry.id; // connected just now, so this is the one they want
  if (key && old?.secret) keys.forget(old.secret);
  store();
  return pub(entry);
}
/* ---------- the plans: no key, no address, only a model to pick ---------- */
const MODELS = { 'claude-plan': ['opus', 'sonnet', 'haiku', 'fable'], 'grok-plan': ['default'] };
const FITS = { 'claude-plan': /^(opus|sonnet|haiku|fable|claude-[a-z0-9.-]{1,80})$/, 'grok-plan': /^(default|grok[\w.:-]{0,80})$/ };
// An agent may still name a model of another service. A plan only takes its own.
const fits = (c, model) => (!planned(c) ? !!model : !!model && (FITS[c.kind] ? FITS[c.kind].test(model) : (c.models || []).includes(model)));
function savePlan(old, input) {
  if (!old) throw new S.Fail(400, 'Link this plan on the AIs page. It needs no key.', { field: 'kind' });
  if (input.model !== undefined && !fits(old, String(input.model).trim())) throw field('model', 'Pick one of the models in the list.');
  if (input.model !== undefined) old.model = String(input.model).trim();
  if (input.name !== undefined) old.name = String(input.name).replace(/\s+/g, ' ').trim().slice(0, 60) || P.KINDS[old.kind].name;
  store();
  return pub(old);
}
// Adds a plan somebody is signed in to. The bigger plans start with the bigger model.
async function link(kind, plan = '') {
  let c = all().find((x) => x.kind === kind);
  if (!c) {
    c = { id: crypto.randomBytes(5).toString('hex'), kind, name: P.KINDS[kind].name, baseUrl: P.KINDS[kind].url, model: kind === 'claude-plan' ? (/max|ultra|team|enterprise/i.test(plan) ? 'opus' : 'sonnet') : MODELS[kind]?.[0] || '', use: 'text', secret: '', tail: '', models: MODELS[kind] || [], pictures: [], info: {}, checked: 0, problem: '' };
    all().push(c);
    choice = null;
    store();
  }
  return check({ id: c.id });
}
// The program said which models it has.
// efforts: how hard that one of them can think, when it said so.
function learn(id, models, model, efforts) {
  const c = all().find((x) => x.id === id), list = [...new Set([...(MODELS[c?.kind] || []), ...models])];
  const news = c && Array.isArray(efforts) && JSON.stringify(c.info?.[model]?.effort) !== JSON.stringify(efforts);
  if (!c || (!news && JSON.stringify(list) === JSON.stringify(c.models))) return;
  c.models = list;
  if (news) c.info = { ...c.info, [model]: { ...c.info?.[model], effort: efforts } };
  store();
}
async function look(entry) {
  if (!planned(entry)) return take(entry, await probe(entry, await keys.unlock(entry.secret)));
  if (entry.kind === 'openai-plan') return take(entry, await require('./chatgpt').models(entry));
  return Object.assign(entry, { problem: await require('./plans').check(entry.kind), checked: Date.now() });
}

async function check({ id }) {
  const before = find(id), was = { ...before }, entry = { ...before };
  try { await look(entry); }
  catch (e) { Object.assign(entry, { checked: Date.now(), problem: e instanceof S.Fail ? e.message : e.why === 'model' && entry.kind === 'custom' && (entry.model || useOf(entry) === 'pictures') ? '' : plain(e) }); }
  const at = all().indexOf(before);
  if (at < 0) return pub(find(id)); // it was changed or removed while Hive was asking
  // What the person picked while Hive was asking stays.
  for (const k of ['model', 'name', 'use']) if (before[k] !== was[k]) { entry[k] = before[k]; if (k === 'model' && entry.models.includes(entry.model) && /no longer has the model/.test(entry.problem)) entry.problem = ''; }
  if (before.models !== was.models && entry.models === was.models) entry.models = before.models;
  all()[at] = entry;
  store();
  return pub(entry);
}
function remove({ id }) {
  const c = find(id);
  keys.forget(c.secret);
  cache = all().filter((x) => x !== c);
  if (planned(c) && !cache.some(planned)) choice = { kind: 'choice', was: c.name, id: '' };
  store();
  // Signs out of ChatGPT. Claude Code and Grok stay signed in, because they are the person's own programs.
  return c.kind === 'openai-plan' ? require('./chatgpt').forget() : undefined;
}

// For the engine: the connection an agent uses. '' means a plan when there is one, because it costs nothing extra, and else the first one that is not only for pictures.
// A plan that is used up or signed out is still the answer. It must never turn into a key by itself, also not when it is taken away.
const talks = () => all().filter((x) => useOf(x) !== 'pictures');
const undecided = () => { all(); return choice && !cache.some(planned) && !talks().some((x) => x.id === choice.id) ? { was: choice.was } : null; };
// The person says which AI the agents without one of their own use from now on.
function choose({ id }) {
  const c = find(id);
  if (useOf(c) === 'pictures') throw new S.Fail(400, `${c.name} is only for pictures. Pick another AI.`);
  if (choice) { choice.id = c.id; store(); }
  return pub(c);
}
function pick(id) {
  const open = !id && undecided();
  if (open && talks().length) throw new P.Trouble('key', `This agent used your ${open.was} plan, which is not linked any more. Hive does not move to another AI by itself, because that could cost money. Link a plan again on the AIs page, or pick an AI for this agent.`, { fix: 'connect' });
  const c = id ? all().find((x) => x.id === id) : all().find(planned) || talks().find((x) => x.id === choice?.id) || talks()[0];
  if (!c) throw new P.Trouble('key', id ? 'The AI picked for this agent is not connected any more. Pick another one for it.' : 'Connect an AI first. Hive needs one to work with.', { fix: 'connect' });
  return c;
}
// The id of the one that agents without an AI of their own use, for the page. '' when there is none, or when the person has to choose first.
function first() { try { return pick('').id; } catch { return ''; } }
const keyOf = (c) => (c.kind === 'openai-plan' ? require('./chatgpt').token(c) : planned(c) ? Promise.resolve('') : keys.unlock(c.secret));
// What Hive 2.0 saved of OpenRouter has no prices in it. They are fetched once, for free, and kept. Never fails, and never makes a message wait long.
const asked = new Map();
function priced(c) {
  if (c.kind !== 'openrouter' || Object.values(c.info || {}).some((i) => i?.price)) return Promise.resolve();
  if (!asked.has(c.id)) {
    const get = async () => {
      const found = await P.models(c, await keyOf(c)), now = all().find((x) => x.id === c.id);
      if (!now || now.baseUrl !== c.baseUrl || !found.models.length) return;
      Object.assign(now, { info: found.info, models: found.models, pictures: found.pictures });
      store();
    };
    let t;
    asked.set(c.id, Promise.race([get().catch(() => {}), new Promise((ok) => { t = setTimeout(ok, 10000); })]).finally(() => clearTimeout(t)));
  }
  return asked.get(c.id);
}

// Roblox keys, one a game. They are kept in the same file, so they are locked the same way, stay out of backups and go when Hive is removed.
const roblox = {
  of: (game) => { all(); return games.find((c) => c.game === game) || null; },
  async keep(entry, key) { const secret = await keys.lock(key); roblox.drop(entry.game); games.push({ ...entry, kind: 'roblox', secret, tail: keys.tail(key) }); store(); },
  drop(game) { const c = roblox.of(game); if (c) { keys.forget(c.secret); games = games.filter((x) => x !== c); store(); } },
};
// The ChatGPT sign-in, kept here for the same reasons. Only lib/chatgpt.js reads and writes it.
const chatgpt = { get() { all(); return shelf; }, set(v) { all(); shelf = { ...v, kind: 'chatgpt-accounts' }; store(); } };

module.exports = { roblox, chatgpt, state, warm, openAll, save, check, remove, pick, choose, keyOf, priced, link, learn, fits, planned, routes: { POST: { '/api/connection/save': save, '/api/connection/check': check, '/api/connection/remove': remove, '/api/connection/choose': choose } } };
