'use strict';
// Packs: one .hive file with agents and, if chosen, notes. Every pack that comes in is treated as hostile.
const path = require('path');
const S = require('./store');
const system = require('./system');
const F = require('./frontmatter');
const agents = require('./agents');
const memory = require('./memory');
const settings = require('./settings');
const keys = require('./keys');
const connections = require('./connections');

const SETUP = path.join(S.HOME, 'share', 'Hive Setup.exe');
// Every agent that is added is checked against all the others, so 30 at once is what stays quick.
const MAX = { file: 2e6, agents: 30, steps: 60, notes: 400, topics: 60, instructions: 60000, note: 100000, tools: 80 };
const NAME = /^[A-Za-z0-9_][A-Za-z0-9 _.-]*$/;
const EFFORT = /^(low|medium|high|xhigh|max)$/;
const COLOR = /^(red|blue|green|yellow|purple|orange|pink|cyan)$/;
const ICON = /^[a-z]{2,20}$/;
const TOOL = /^[A-Za-z][\w.*-]{0,120}(\([^()\r\n]{0,200}\))?$/;
const KIND = /^(claude|openai|gemini|grok|openrouter|ollama|custom)$/;
const low = (s) => String(s).toLowerCase();
const flat = (s, max) => str(s, max * 2).replace(/\s+/g, ' ').trim().slice(0, max);

/* ---------- text that can hide something ---------- */
// Control, zero-width, direction and "tag" characters can hide words from the person who reads a pack.
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/gu;
const str = (v, max = 1000) => (typeof v === 'string' ? v.slice(0, max).replace(/\r\n?/g, '\n').replace(HIDDEN, '') : '');
const hides = (v) => typeof v === 'string' && v.replace(/^\ufeff/, '').search(HIDDEN) >= 0;

/* ---------- text that looks personal ---------- */
const USER = path.basename(S.USER);
const words = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Folder names can have spaces, and so does the sentence around them. A next word belongs to the folder when it looks like a
// name (My Game/), or inside your user folder and before a backslash also when it is small (my game\), unless it is a joining word.
const FOLDER = (() => {
  const sep = '(?:\\\\{1,2}|/)', word = '(?:[^\\\\/\\s"\'`<>|*?:()]{1,80}|\\([^()\\s]{1,40}\\))';
  const drive = '\\b[A-Za-z]:(?:\\\\{1,2}|/(?!/))', claude = '(?<![\\w:/.])//[A-Za-z]/', bash = '(?<![\\w/.])(?:/mnt)?/[A-Za-z]/', people = '(?:Users|home|Documents and Settings)';
  const root = `(?:${drive}|\\\\\\\\[\\w.$-]+\\\\{1,2}|${claude}|${bash}(?=${people}/)|(?<![\\w/.])/(?=${people}/))`;
  const joins = 'and|or|then|to|in|is|are|was|for|with|from|into|as|if|when|while|but|so|on|at|by|use|uses|choose|pick|open|run|put|see|has|have|that|which|where|you|we|not|do|can|should|must|will|via|because|before|after';
  const gap = '(?<![,;.!]) ';
  const loose = `${word}(?:${gap}(?!(?:${joins})\\b)${word}){0,6}`, named = `${word}(?:${gap}(?=[A-Z0-9_&(-]|(?:of|the) [A-Z])${word}){0,6}`, last = `(?:${word})?`;
  return new RegExp([
    `(?<=\\b[A-Z]\\w*\\()${root}(?:[^\\\\/\\r\\n"'\`<>|*?:()]{1,80}${sep})*${last}`, // a tool rule, such as Read(C:/a b/c), is a path from start to end
    `${root}(?:${people}${sep}(?:${loose}${sep})*|(?<=["'\`]${root})(?:${loose}${sep})*|(?:${loose}\\\\{1,2}|${named}/)*)${last}`,
  ].join('|'), 'g');
})();
const PERSONAL = [
  ['a key or password', /\b(?:sk|pk|rk|xai|ghp|gho|ghs|github_pat|glpat|xox[abprs]|hf|AIza|AKIA)[-_]?[A-Za-z0-9][A-Za-z0-9_-]{15,}|_\|WARNING:-DO-NOT-SHARE[^\s"'`]*|\beyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]*)?|https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"'`)]+|\b[0-9a-f]{40,}\b|\b(?=[A-Za-z0-9+_]*\d)(?=[A-Za-z0-9+_]*[a-z])(?=[A-Za-z0-9+_]*[A-Z])[A-Za-z0-9+_]{40,}={0,2}/g],
  ['an email address', /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}\b/g],
  // C:\a\b, C:/a/b, //c/a/b (how Claude Code writes it), /c/Users/a, /mnt/c/Users/a, \\server\a, /Users/a and /home/a.
  ['a folder on your PC', FOLDER],
];
// A Windows name that is an ordinary word would match half of every prompt.
const COMMON = /^(user|users|admin|administrator|owner|guest|public|default|dev|developer|test|tester|player|game|gamer|games|roblox|studio|home|laptop|desktop|builder|artist|designer)$/i;
if (USER.length > 2 && !COMMON.test(USER)) PERSONAL.push([`your ${system.NAME} name`, new RegExp(`(?<![\\p{L}\\p{N}_])${words(USER)}(?![\\p{L}\\p{N}_])`, 'giu')]);

const KEYS = PERSONAL[0];
const GONE = '[removed]';
const blank = (text) => PERSONAL.reduce((t, [, re]) => t.replace(re, GONE), text);
// Where something personal stands: [{ in, name, what, text, line }]. out: it never goes in the file. stays: it always does.
function personal(where, name, text, into) {
  let rest = text;
  for (const [what, re] of PERSONAL) {
    for (const m of rest.matchAll(re)) into.push({ in: where, name, what, text: what === KEYS[0] ? `${m[0].slice(0, 6)}...` : m[0].slice(0, 90), line: text.slice(0, m.index).split('\n').length, ...(what === KEYS[0] && { out: true }) });
    rest = rest.replace(re, (x) => ' '.repeat(x.length)); // one find, one line in the list
  }
  for (const p of settings.get().projects) {
    if (p.name.length < 4) continue;
    const at = rest.search(new RegExp(`(?<![\\p{L}\\p{N}_])${words(p.name)}(?![\\p{L}\\p{N}_])`, 'iu'));
    if (at >= 0) into.push({ in: where, name, what: 'the name of your game', text: p.name, line: text.slice(0, at).split('\n').length, stays: true });
  }
}

/* ---------- making a pack ---------- */
const links = () => { try { return require('./connections').state().list || []; } catch { return []; } };
const waits = () => { try { return !!require('./connections').state().choose; } catch { return false; } };
function hint(a) {
  const c = links().find((x) => x.id === a.ai);
  return c && KIND.test(c.kind) ? { kind: c.kind, model: c.kind === 'custom' ? '' : flat(a.aiModel || c.model, 200) } : null;
}
function withTeams(ids) {
  const all = agents.list();
  const out = [];
  const take = (a) => {
    if (!a || out.includes(a)) return;
    out.push(a);
    for (const n of a.team || []) take(mate(all, a, n));
  };
  for (const id of Array.isArray(ids) ? ids : []) {
    const a = all.find((x) => x.id === id);
    if (!a) throw new S.Fail(404, 'One of those agents is not there any more.');
    take(a);
  }
  if (out.length > MAX.agents) throw new S.Fail(400, `One file holds up to ${MAX.agents} agents.`);
  return { all, out };
}
const mate = (all, a, name) => all.find((x) => x.scope === a.scope && low(x.name) === low(name)) || all.find((x) => x.scope === 'global' && low(x.name) === low(name));
// Names an agent from a pack can't get in this place. One in a game would stand in front of the one with that name from
// Every game, one in Every game would be there for every team, and a name a team only has on paper would come to life.
function takenIn(scope, all) {
  const near = (id) => scope === 'global' || id === scope;
  const taken = new Set();
  for (const a of all) {
    if (near(a.scope) || a.scope === 'global') taken.add(low(a.name));
    if (near(a.scope)) for (const n of F.teamIn(a.tools)?.names || []) taken.add(low(n));
  }
  for (const [key, c] of Object.entries(settings.get().crew)) if (near(key.split('/')[0])) for (const n of c.team || []) taken.add(low(n));
  return taken;
}
// The name each agent of a pack gets in this place: [[from, to]]
const newNames = (list, taken) => list.map((a) => [a.name, freeName(a.name, taken)]);
function freeName(name, taken) {
  let next = name;
  for (let i = 2; taken.has(low(next)); i++) next = `${name.slice(0, 74)}-${i}`;
  taken.add(low(next));
  return next;
}

function make({ name, agents: ids, topics, keep }) {
  const { all, out } = withTeams(ids);
  const wanted = (Array.isArray(topics) ? topics : []).map(String);
  const chosen = memory.topics().filter((t) => wanted.includes(t.name));
  if (!out.length && !chosen.length) throw new S.Fail(400, 'Pick an agent or a memory topic first.');
  const found = [];
  // Every text that leaves goes through here. Keys never leave, whatever was asked.
  const wash = (where, label, text) => {
    const safe = keys.scrub(text), name = keys.scrub(label);
    if (safe !== text) { let i = 0; while (text[i] === safe[i]) i++; found.push({ in: where, name, what: KEYS[0], text: 'a key of your AIs', line: text.slice(0, i).split('\n').length, out: true }); }
    personal(where, name, safe, found);
    return keep ? safe.replace(KEYS[1], GONE) : blank(safe);
  };
  const exact = (label, v) => { const t = String(v || ''); return wash('agent', label, t) === t ? t : ''; }; // half a model name is no use
  const rules = (label, list) => list.filter((t) => TOOL.test(t) && !F.isTeam(t)).map((t) => wash('agent', label, t)).filter((t) => TOOL.test(t));
  const named = (a) => { const n = wash('agent', a.name, a.name); return NAME.test(n) ? n : n.replace(/[^A-Za-z0-9 _.]+/g, '-').replace(/^[^A-Za-z0-9_]+|[-\s]+$/g, '') || 'agent'; };
  const topicAs = new Map(chosen.map((t) => [t.name, wash('topic', t.name, t.name)]));
  const topicOf = (n) => { if (!topicAs.has(n)) topicAs.set(n, wash('topic', n, n)); return topicAs.get(n); };

  const taken = new Set(), names = new Map();
  for (const a of out) names.set(a.id, freeName(named(a), taken));
  const title = S.cleanName(blank(keys.scrub(str(name, 200))), 60) || (out[0] ? names.get(out[0].id) : topicOf(chosen[0].name));
  const packed = out.map((a) => {
    const body = agents.strip(F.split(S.read(a.file)).body), ai = hint(a), tools = rules(a.name, a.tools);
    return {
      name: names.get(a.id), description: wash('agent', a.name, flat(a.description, 2000)), instructions: wash('agent', a.name, str(body, MAX.instructions)), icon: ICON.test(a.icon) ? a.icon : '', color: COLOR.test(a.color) ? a.color : a.autoColor || '',
      team: (a.team || []).map((n) => names.get(mate(all, a, n)?.id)).filter(Boolean), studio: a.studio || 'work', ai: ai && { kind: ai.kind, model: exact(a.name, ai.model) },
      // A list of tools that ends up empty means none here, never every tool.
      model: exact(a.name, a.model), tools, noTools: a.noTools || (a.tools.length > 0 && !tools.length), disallowedTools: rules(a.name, a.disallowedTools), effort: EFFORT.test(a.effort) ? a.effort : '', maxTurns: steps(a.maxTurns), topics: a.topics.map((t) => topicOf(String(t))),
    };
  });
  const notes = memory.list().filter((n) => chosen.some((t) => t.name === n.topic)).slice(0, MAX.notes)
    .map((n) => ({ topic: topicOf(n.topic), title: wash('note', n.title, n.title), tags: n.tags.map((t) => wash('note', n.title, String(t))).filter((t) => !t.includes(GONE)), text: wash('note', n.title, str(noteText(n), MAX.note)) }));
  const pack = { hive: 'pack', version: 1, name: title, made: new Date().toISOString().slice(0, 10), agents: packed, topics: chosen.map(({ name: n, about, icon, color }) => ({ name: topicOf(n), about: wash('topic', n, String(about || '')), icon: ICON.test(icon) ? icon : 'book', color: COLOR.test(color) ? color : 'yellow' })), notes };
  const text = keys.scrub(JSON.stringify(pack, null, 1)); // once more over the whole file
  if (text.length > MAX.file) throw new S.Fail(400, 'That is too much for one file. Leave out a memory topic.');
  return { file: `${title}.hive`, text, contains: { ...read(text).shown, personal: found.slice(0, 200) } };
}

// Hive can only take a key out of a text when it knows the key. So all saved keys are opened first, and without one of them there is no pack.
async function give(b) {
  const shut = await connections.openAll();
  if (shut.length) throw new S.Fail(409, `Hive could not open the saved key of ${shut.join(' and ')}, so it cannot check that the key is not in this file. ${system.kind() === 'windows' ? '' : 'Unlock your keychain or keyring and try again, or '}${system.kind() === 'windows' ? 'Paste' : 'paste'} that key again or remove it, then make the file.`);
  return make(b);
}

/* ---------- reading a pack ---------- */
const DANGER = { hooks: 'can run commands on your PC', mcpServers: 'can start programs on your PC', permissionMode: 'can skip the questions Claude asks before it does something' };
const FIELDS = new Set(['name', 'description', 'instructions', 'icon', 'color', 'team', 'studio', 'ai', 'model', 'tools', 'noTools', 'disallowedTools', 'effort', 'maxTurns', 'topics']);
const steps = (v) => (/^[1-9]\d*$/.test(String(v ?? '')) ? String(Math.min(MAX.steps, Number(v))) : '');
const array = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const topicName = (v) => S.cleanName(str(v, 200), 40).replace(/^[_.\s]+/, ''); // a name that starts with a dot would be hidden

function read(text) {
  if (typeof text !== 'string' || !text.trim()) throw new S.Fail(400, 'That file is empty.');
  if (text.length > MAX.file) throw new S.Fail(413, 'That file is too large to be a Hive pack.');
  let raw;
  try { raw = JSON.parse(text.replace(/^\ufeff/, '')); } catch { throw new S.Fail(400, 'This is not a Hive pack. Ask for the file that ends in .hive.'); }
  if (!raw || typeof raw !== 'object' || raw.hive !== 'pack') throw new S.Fail(400, 'This is not a Hive pack. Ask for the file that ends in .hive.');
  if (Number(raw.version) > 1) throw new S.Fail(400, 'This pack was made with a newer Hive. Update Hive, then try again.');

  const removed = [], warnings = [];
  const list = (label, v, max) => { if (Array.isArray(v) && v.length > max) warnings.push(`Only the first ${max} ${label} are used.`); return array(v, max); };
  const taken = new Set(), firstOf = new Map();
  const made = [];
  for (const a of list('agents', raw.agents, MAX.agents)) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) { warnings.push('Something that is not an agent was left out.'); continue; }
    const asked = str(a.name, 200).trim();
    const clean = asked.length <= 80 && NAME.test(asked) ? asked : S.cleanName(asked, 80).replace(/[^A-Za-z0-9 _.-]+/g, '-').replace(/^[^A-Za-z0-9_]+|[-\s]+$/g, '');
    if (!clean) { warnings.push('An agent without a usable name was left out.'); continue; }
    const name = freeName(clean, taken);
    if (!firstOf.has(low(asked))) firstOf.set(low(asked), name);
    for (const k of Object.keys(a).slice(0, 200)) if (!FIELDS.has(k)) removed.push({ agent: name, field: flat(k, 40), why: Object.hasOwn(DANGER, k) ? DANGER[k] : 'is not part of a pack' });
    if (hides(a.instructions) || hides(a.description)) warnings.push(`${name} had hidden characters in its text. They were taken out.`);
    if (typeof a.instructions === 'string' && a.instructions.length > MAX.instructions) warnings.push(`The instructions of ${name} were too long and are cut off.`);
    // The preview shows the text as it will be saved: without marks that would give an agent a team or topics of its own.
    const said = str(a.instructions, MAX.instructions).trim(), instructions = agents.strip(said);
    if (instructions !== said) warnings.push(`${name} had marks in its text that only Hive writes. They were taken out.`);
    if (Number(a.maxTurns) > MAX.steps) warnings.push(`${name} asked for more than ${MAX.steps} steps. It gets ${MAX.steps}.`);
    const wantTools = array(a.tools, MAX.tools).map((t) => str(t, 300).trim()).filter(Boolean);
    const tools = wantTools.filter((t) => TOOL.test(t) && !F.isTeam(t));
    made.push({
      name, description: flat(agents.strip(str(a.description, 4000)), 2000) || 'Came in a pack without a description.', instructions,
      icon: ICON.test(a.icon) ? a.icon : '', color: COLOR.test(a.color) ? a.color : '', studio: /^(off|look|work)$/.test(a.studio) ? a.studio : 'look',
      ai: a.ai && KIND.test(a.ai.kind) ? { kind: a.ai.kind, model: /^[^\r\n\t]{1,200}$/.test(a.ai.model) ? flat(a.ai.model, 200) : '' } : null,
      model: typeof a.model === 'string' && /^[\w.:/@[\]-]{1,200}$/.test(a.model) ? a.model : '', tools, noTools: a.noTools === true || (wantTools.length > 0 && !tools.length), // a list Hive can't read must not turn into "every tool"
      disallowedTools: array(a.disallowedTools, MAX.tools).map((t) => str(t, 300).trim()).filter((t) => TOOL.test(t)),
      effort: EFFORT.test(a.effort) ? a.effort : '', maxTurns: steps(a.maxTurns),
      topics: array(a.topics, MAX.topics).map(topicName).filter(Boolean), wants: array(a.team, MAX.agents).map((n) => low(str(n, 200).trim())),
    });
  }
  for (const a of made) { a.team = [...new Set(a.wants.map((n) => firstOf.get(n)).filter((n) => n && n !== a.name))]; delete a.wants; }

  const notes = [];
  for (const n of list('notes', raw.notes, MAX.notes)) {
    const topic = topicName(n?.topic), title = flat(n?.title, 120).replace(/^[.\\/\s]+/, '');
    if (!topic || !title) { warnings.push('A note without a topic or a title was left out.'); continue; }
    if (hides(n.text)) warnings.push(`The note ${title} had hidden characters in its text. They were taken out.`);
    notes.push({ topic, title, tags: array(n.tags, 20).map((t) => flat(t, 40).replace(/[,[\]]/g, '')).filter(Boolean), text: str(n.text, MAX.note).trim() });
  }
  const about = new Map(array(raw.topics, MAX.topics).filter((t) => t && typeof t === 'object').map((t) => [low(topicName(t.name)), t]));
  const topics = [...new Map(notes.map((n) => [low(n.topic), n.topic])).values()].slice(0, MAX.topics)
    .map((name) => { const t = about.get(low(name)) || {}; return { name, about: flat(agents.strip(str(t.about, 320)), 160), icon: ICON.test(t.icon) ? t.icon : 'book', color: COLOR.test(t.color) ? t.color : 'yellow', notes: notes.filter((n) => low(n.topic) === low(name)).length }; });
  if (!made.length && !notes.length) throw new S.Fail(400, 'There is nothing in this pack that Hive can use.');
  const shown = { name: S.cleanName(str(raw.name, 200), 60) || 'Pack', made: /^\d{4}-\d\d-\d\d$/.test(raw.made) ? raw.made : '', agents: made, notes, topics, removed: removed.slice(0, 200), warnings: [...new Set(warnings)].slice(0, 60) };
  return { shown };
}
// becomes: per place, the names that change there.
function look({ text }) {
  const { shown } = read(text), all = agents.list();
  return { ...shown, becomes: Object.fromEntries(agents.scopes().filter((s) => !s.missing).map((s) => [s.id, newNames(shown.agents, takenIn(s.id, all)).filter(([a, b]) => a !== b)])) };
}

/* ---------- adding a pack ---------- */
const noteText = (n) => F.split(S.read(n.file)).body.replace(/\r\n/g, '\n').trim();
// Hundreds of notes at once: one look at what is there, then every note goes straight into its own file.
function addNotes(pack) {
  const here = new Map(memory.topics().map((t) => [low(t.name), t.name]));
  for (const t of pack.topics) if (!here.has(low(t.name))) here.set(low(t.name), memory.saveTopic({ name: t.name, about: t.about, icon: t.icon, color: t.color, tags: [] }).name);
  const key = (topic, title, text) => `${low(topic)}\n${low(title)}\n${text}`;
  const has = new Set(memory.list().map((n) => key(n.topic, n.title, noteText(n)))), last = new Map();
  const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let added = 0;
  for (const n of pack.notes) {
    const topic = here.get(low(n.topic));
    if (!topic || has.has(key(topic, n.title, n.text))) continue; // you already have this very note
    has.add(key(topic, n.title, n.text));
    const doc = { entries: [], body: n.text, has: true };
    F.set(doc, 'title', n.title); F.set(doc, 'tags', n.tags.map((t) => t.replace(/^#/, '')).filter(Boolean), 'flow'); F.set(doc, 'updated', today);
    const base = path.join(S.MEMORY, topic, S.cleanName(n.title) || 'note');
    let i = last.get(low(base)) || 1;
    const file = () => (i > 1 ? `${base} ${i}.md` : `${base}.md`);
    while (S.exists(file())) i++;
    S.write(file(), F.join(doc));
    last.set(low(base), i + 1);
    added++;
  }
  return added;
}
function add({ text, scope, notes }) {
  const pack = read(text).shown;
  const place = agents.scopes().find((s) => s.id === (scope || 'global'));
  if (!place) throw new S.Fail(404, 'That game is not in Hive any more.');
  if (place.missing) throw new S.Fail(400, "That game's folder is missing.");

  const added = notes && pack.notes.length ? addNotes(pack) : 0;
  const known = memory.topics().map((t) => t.name);
  const names = new Map(newNames(pack.agents, takenIn(place.id, agents.list())));
  // Members go before their lead, so most files are written once.
  const order = [], byName = new Map(pack.agents.map((a) => [a.name, a])), seen = new Set();
  const put = (a) => { if (seen.has(a)) return; seen.add(a); for (const n of a.team) put(byName.get(n)); order.push(a); };
  pack.agents.forEach(put);

  const made = new Map(), later = [], free = links().some((c) => c.plan) || waits();
  try {
    for (const a of order) {
      // With a plan the new agents use that. A pack must never tie them to a key that costs money. The same while the person still has to say what comes after a plan.
      const link = !free && a.ai && links().find((c) => c.kind === a.ai.kind);
      const models = (link?.models || []).map((m) => (typeof m === 'string' ? m : m?.id));
      const team = a.team.map((n) => names.get(n));
      const wait = team.length > 0 && (a.noTools || a.team.some((n) => !made.has(n)));
      let saved = agents.save({
        scope: place.id, name: names.get(a.name), description: a.description, body: a.instructions, icon: a.icon, color: a.color, studio: a.studio, model: a.model, tools: a.tools, disallowedTools: a.disallowedTools,
        effort: a.effort, maxTurns: a.maxTurns, permissionMode: '', skills: [], libraries: [], topics: a.topics.map((t) => known.find((k) => low(k) === low(t))).filter(Boolean),
        ai: link ? link.id : '', aiModel: link && models.includes(a.ai.model) ? a.ai.model : '', team: wait ? [] : team,
      });
      made.set(a.name, saved.id);
      if (a.noTools) { const doc = F.split(saved.raw); F.setNone(doc, 'tools'); saved = agents.saveRaw(saved.id, F.join(doc), saved.mtime); }
      if (wait) later.push({ ...saved, team });
    }
    // Agents that lead each other, now that everyone is there.
    for (const a of later) agents.save(a);
  } catch (e) {
    for (const id of made.values()) { try { agents.remove(id); } catch { /* already gone */ } }
    throw e;
  }
  return { made: pack.agents.map((a) => ({ id: made.get(a.name), name: names.get(a.name) })), renamed: [...names].filter(([a, b]) => a !== b).map(([from, to]) => ({ from, to })), notes: added };
}

/* ---------- Hive itself ---------- */
const setup = () => system.kind() === 'windows' && S.exists(SETUP); // the setup is a Windows program. For the others there is the website
function show() {
  if (!setup()) throw new S.Fail(404, 'The setup file is not on this PC. Install Hive with it once, and a copy is kept here.');
  system.reveal(SETUP);
  return { ok: true, file: SETUP };
}

module.exports = {
  state: () => ({ setup: setup() }),
  routes: { GET: {}, POST: { '/api/share/export': give, '/api/share/look': look, '/api/share/import': add, '/api/share/setup': show } },
  _: { make },
};
