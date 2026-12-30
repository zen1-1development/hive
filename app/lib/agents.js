'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./store');
const system = require('./system');
const F = require('./frontmatter');
const settings = require('./settings');
const memory = require('./memory');

const START = '<!-- hive:memory:start -->';
const END = '<!-- hive:memory:end -->';
const BLOCK = new RegExp(`(?<!\\n)\\n*${START}[\\s\\S]*?${END}\\n*`);
const TEAM_START = '<!-- hive:team:start -->';
const TEAM_END = '<!-- hive:team:end -->';
const TEAM_BLOCK = new RegExp(`(?<!\\n)\\n*${TEAM_START}[\\s\\S]*?${TEAM_END}\\n*`);
const NAME = /^[A-Za-z0-9_][A-Za-z0-9 _.-]*$/;

const unix = (s) => String(s ?? '').replace(/\r\n/g, '\n');
// Every whole part between two of Hive's marks, taken out in one walk through the text.
function cut(s, from, to) {
  let out = '', at = 0;
  for (;;) {
    const a = s.indexOf(from, at), b = a < 0 ? -1 : s.indexOf(to, a);
    if (b < 0) return out + s.slice(at);
    let end = a;
    while (end > at && s[end - 1] === '\n') end--;
    out += s.slice(at, end) + '\n\n';
    for (at = b + to.length; s[at] === '\n';) at++;
  }
}
// What the person wrote, without the parts Hive looks after. In someone's own file only Hive's exact marks go, so a remark
// like <!-- hive: ask Tom --> stays. In a text from someone else every mark that looks like Hive's goes, however broken it is.
const OURS = /<!-- hive:(?:(?:memory|team):(?:start|end)|topics \{[^\n]*?\}|team \[[^\n]*?\]) -->/g;
const LOOKS_LIKE = /<!--\s*hive:(?:[^<>\n]*?-->)?/gi;
const strip = (body) => words(body, LOOKS_LIKE);
function words(body, marks = OURS) {
  let s = unix(body);
  for (let i = 0; ; i++) {
    const was = s;
    s = cut(cut(s, START, END), TEAM_START, TEAM_END).replace(marks, '');
    if (s === was) return s.trim();
    if (i > 20) s = s.replace(/<!--/g, '('); // marks inside marks inside marks: nobody writes that by hand
  }
}
const low = (s) => String(s).toLowerCase();
const alike = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const crewKey = (a) => `${a.scope}/${a.name}`;

function scopes() {
  const list = [{ id: 'global', name: 'Every game', path: null, root: path.join(S.USER, '.claude') }];
  for (const p of settings.get().projects) list.push({ id: S.hash(p.path), name: p.name, path: p.path, root: path.join(p.path, '.claude'), missing: !S.isDir(p.path) });
  return list;
}
const scopeOf = (id) => { const s = scopes().find((x) => x.id === id); if (!s) throw new S.Fail(404, 'That game is not in Hive any more.'); return s; };

// Team names written in the file: in Hive's own block, and in the tools list as Agent(a, b).
function teamInFile(body, tools) {
  const block = TEAM_BLOCK.exec(body);
  let names = null;
  if (block) { try { names = JSON.parse(/<!-- hive:team (\[.*?\]) -->/.exec(block[0])[1]).map(String); } catch { names = []; /* edited by hand */ } }
  return { block: names, tools: F.teamIn(tools)?.names || [] };
}

const kept = S.keeper(500);
function parse(file, scope, paused) {
  const { text, plain } = kept(file, S.decode);
  const doc = F.split(text);
  const name = F.get(doc, 'name');
  const str = (k) => { const v = F.get(doc, k); return v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v); };
  const block = BLOCK.exec(doc.body);
  const ref = block && /<!-- hive:topics (.*?) -->/.exec(block[0]);
  let links = { topics: [], libraries: [] };
  if (ref) { try { links = { ...links, ...JSON.parse(ref[1]) }; } catch { /* edited by hand */ } }
  const crew = settings.get().crew[`${scope.id}/${name}`] || {};
  const tools = F.list(F.get(doc, 'tools'));
  const inFile = teamInFile(doc.body, tools);
  const problems = [];
  if (!plain) problems.push(`The file uses an old text encoding, so Hive will not save it. Open it in ${system.EDITOR}, choose Save as and pick UTF-8.`);
  if (!doc.has) problems.push('The file has no settings block at the top, so Claude skips it.');
  else {
    if (!name) problems.push('It has no name, so Claude skips it.');
    if (!str('description')) problems.push('It has no description, so Claude skips it.');
  }
  return {
    id: `${scope.id}:${paused ? 'p' : 'a'}:${S.hash(file)}`, scope: scope.id, scopeName: scope.name, paused, file,
    name: name ? String(name) : path.basename(file, path.extname(file)), description: str('description'), model: str('model'),
    tools, disallowedTools: F.list(F.get(doc, 'disallowedTools')), color: str('color'),
    effort: str('effort'), maxTurns: str('maxTurns'), permissionMode: str('permissionMode'), skills: F.list(F.get(doc, 'skills')), memoryField: str('memory'),
    noTools: F.get(doc, 'tools') !== undefined && !tools.length,
    ai: crew.ai || '', aiModel: crew.aiModel || '', studio: /^(off|look)$/.test(crew.studio) ? crew.studio : 'work', pictures: crew.pictures === true,
    // named: the team as written down. byHive: names Hive may take out of a tools list again. team (added in scan): the ones that exist.
    named: [...new Set([...(inFile.block || crew.team || []), ...inFile.tools])], byHive: [...(inFile.block || []), ...(crew.team || [])], hasBlock: !!inFile.block,
    icon: settings.get().icons[`${scope.id}/${name}`] || '', topics: links.topics, libraries: links.libraries, problems,
    mtime: S.mtime(file), doc,
  };
}

// The agent another one means by a name: one from the same project first, then one from All projects.
const reach = (all, scope, name) => all.find((x) => x.scope === scope && low(x.name) === low(name)) || all.find((x) => x.scope === 'global' && low(x.name) === low(name));
// Keeps the names that exist, once each, and never the agent itself.
function teamFor(all, names, self) {
  const out = [];
  for (const n of Array.isArray(names) ? names : []) {
    const x = reach(all, self.scope, String(n));
    if (x && low(x.name) !== low(self.name) && NAME.test(x.name) && !out.includes(x.name)) out.push(x.name);
  }
  return out;
}

const known = (all, scope) => all.filter((x) => x.scope === scope || x.scope === 'global').map((x) => x.name);

function scan() {
  const out = [];
  for (const scope of scopes()) {
    for (const [dir, paused] of [['agents', false], ['agents-paused', true]]) {
      for (const file of S.walk(path.join(scope.root, dir), (n) => n.toLowerCase().endsWith('.md'), 500)) {
        try { out.push(parse(file, scope, paused)); } catch { /* unreadable right now */ }
      }
    }
  }
  for (const a of out) { a.team = teamFor(out, a.named, a); a.byHive.push(...known(out, a.scope)); }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// Files without a colour or icon get a fitting one on screen. The file itself is not changed.
const GUESS = [
  [/\b(lead|leader|director)\b/, 'yellow', 'flag'],
  [/vfx|effect|particle/, 'orange', 'spark'], [/sfx|sound|audio|music/, 'purple', 'wave'], [/security|qa|review|test|audit/, 'red', 'shield'],
  [/\bui\b|interface|hud|menu/, 'cyan', 'window'], [/thumbnail/, 'pink', 'brush'], [/anim|rig/, 'pink', 'run'], [/model|mesh|blender/, 'yellow', 'cube'], [/world|map|level|build/, 'green', 'map'],
  [/perf|speed|optimi/, 'red', 'gauge'], [/econom|shop|monet|money/, 'yellow', 'coin'], [/architect|plan/, 'yellow', 'chart'], [/gameplay|design/, 'green', 'gamepad'],
  [/script|luau|code|engineer/, 'blue', 'code'],
];
const guess = (name) => GUESS.find(([re]) => re.test(name.toLowerCase().replace(/[-_]+/g, ' '))) || [];
const pub = ({ doc, named, byHive, hasBlock, ...a }) => ({ ...a, icon: a.icon || guess(a.name)[2] || '', autoColor: guess(a.name)[1] || 'yellow' });
const list = () => scan().map(pub);
const pick = (all, id) => { const a = all.find((x) => x.id === id); if (!a) throw new S.Fail(404, 'That agent is not there any more.'); return a; };
const find = (id) => pick(scan(), id);

function one(id) {
  const a = find(id);
  return { ...pub(a), body: words(a.doc.body), raw: S.read(a.file), otherFields: a.doc.entries.map((e) => e.key).filter((k) => k && !KNOWN.includes(k)) };
}
// Everything the engine needs to run an agent. Paused teammates stay on the team but get no work.
function brief(id) {
  const all = scan();
  const a = pick(all, id);
  const p = pub(a);
  return {
    id: a.id, name: a.name, scope: a.scope, scopeName: a.scopeName, project: scopeOf(a.scope).path, color: a.color || p.autoColor, icon: p.icon,
    description: a.description, instructions: words(a.doc.body), team: a.team.map((n) => reach(all, a.scope, n)).filter((x) => x && !x.paused).map((x) => x.id),
    ai: a.ai, aiModel: a.aiModel, studio: a.studio, pictures: a.pictures, topics: a.topics, libraries: a.libraries, maxTurns: Number(a.maxTurns) || 0, effort: a.effort,
  };
}

const KNOWN = ['name', 'description', 'model', 'tools', 'disallowedTools', 'color', 'effort', 'maxTurns', 'permissionMode', 'skills', 'memory'];

/* ---------- teams ---------- */
function putCrew(key, e) {
  const { crew } = settings.get();
  const v = { ai: e.ai || '', aiModel: e.aiModel || '', team: e.team || [], studio: e.studio || 'work', ...(e.pictures === true ? { pictures: true } : {}) };
  if (v.ai || v.aiModel || v.team.length || v.studio !== 'work' || v.pictures) crew[key] = v; else delete crew[key];
}
function teamBlock(team) {
  if (!team.length) return '';
  return [TEAM_START, `<!-- hive:team ${JSON.stringify(team)} -->`, '## Your team', '',
    `You lead these agents: ${team.map((n) => `\`${n}\``).join(', ')}. Give each one the part it is best at, and several at once when their parts don't depend on each other. In Claude Code you reach them by name with the Agent tool.`, '',
    'A teammate sees only the brief you write: not this chat, and not what the others are doing. Put in the goal, the game and the exact scripts and objects, what must stay as it is, how you will check it, and what to report back. Check every report before you pass it on.',
    TEAM_END].join('\n');
}
// Changes the team in an agent's text without touching anything else in it.
function writeTeam(a, team) {
  const { doc } = a;
  if (a.tools.length || a.noTools) {
    const next = F.withTeam(a.tools, a.byHive, team);
    if (next.length) F.set(doc, 'tools', next); else F.setNone(doc, 'tools');
  }
  const block = teamBlock(team);
  const body = unix(doc.body);
  if (TEAM_BLOCK.test(body)) doc.body = body.replace(TEAM_BLOCK, () => (block ? `\n\n${block}\n\n` : '\n\n'));
  else if (block) {
    const at = body.search(BLOCK);
    doc.body = at < 0 ? `${body.trimEnd()}\n\n${block}\n` : `${body.slice(0, at)}\n\n${block}\n\n${body.slice(at).trimStart()}`;
  }
}
// Gives an agent another team, in its file and in the settings. The caller saves the settings.
function putTeam(a, team) {
  if (alike(a.team, team)) return;
  if (S.decode(a.file).plain) {
    writeTeam(a, team);
    S.keepHistory(a.file, a.name);
    S.write(a.file, F.join(a.doc));
  }
  putCrew(crewKey(a), { ...a, team });
}
const leadsOf = (all, a) => all.filter((l) => l.id !== a.id && l.team.some((n) => reach(all, l.scope, n)?.id === a.id));
const without = (a, name) => a.team.filter((n) => low(n) !== low(name));
// What is kept under an agent's name goes along when that name changes, and so does its place in every team.
function renamed(old, name, leads) {
  const { icons, crew } = settings.get();
  const from = crewKey(old), to = `${old.scope}/${name}`;
  if (icons[from]) { icons[to] = icons[from]; delete icons[from]; }
  if (crew[from]) { crew[to] = crew[from]; delete crew[from]; }
  for (const l of leads) putTeam(l, l.team.map((n) => (low(n) === low(old.name) ? name : n)));
}
// Forgets an agent whose file is gone: its settings, and its place in every team that can't reach that name any more.
function forget(a, leads) {
  const { icons, crew } = settings.get();
  delete icons[crewKey(a)];
  delete crew[crewKey(a)];
  const all = scan();
  for (const l of leads) if (!reach(all, l.scope, a.name)) putTeam(l, without(l, a.name));
  settings.save();
}

/* ---------- memory ---------- */
function memoryBlock(topics, libraries, canWrite) {
  const libs = settings.get().libraries.filter((l) => libraries.includes(l.id));
  const known = memory.topics().filter((t) => topics.includes(t.name));
  if (!known.length && !libs.length) return '';
  const lines = [START, `<!-- hive:topics ${JSON.stringify({ topics: known.map((t) => t.name), libraries: libs.map((l) => l.id) })} -->`, '## Hive memory', ''];
  if (known.length) {
    lines.push('Before you start, list these folders and read the notes that fit the task:', '');
    for (const t of known) lines.push(`- \`${path.join(S.MEMORY, t.name)}\`${t.about ? ': ' + words(t.about) : ''}`);
    lines.push('');
  }
  if (libs.length) {
    lines.push('For more depth, search these note libraries by file name and tags. Open only what you need:', '');
    for (const l of libs) lines.push(`- \`${l.path}\` (${l.name})`);
    lines.push('');
  }
  lines.push('What the user says now beats any note, and a newer note beats an older one. Check engine APIs against the current Roblox docs before you rely on them.');
  if (known.length) {
    lines.push('', canWrite
      ? `When you learn something that will matter next time (a verdict from the user, a fix, a number that worked), save it as one short note in the folder it fits. Update a note that already covers it instead of adding a second one. Start each note with \`---\`, \`title:\`, \`tags: [..]\`, \`updated: YYYY-MM-DD\`, \`---\`.`
      : 'You cannot write files. End your report with "Worth remembering:" and list anything that belongs in this memory.');
  }
  lines.push(END);
  return lines.join('\n');
}

const canWrite = (tools, blocked, none) => (tools.length ? tools.includes('Write') : !none) && !blocked.includes('Write');

// A renamed topic keeps its agents: their files are pointed at the new folder.
function renameTopic(from, to) {
  for (const a of scan()) {
    if (!a.topics.includes(from) || !S.decode(a.file).plain) continue;
    const block = memoryBlock(a.topics.map((t) => (t === from ? to : t)), a.libraries, canWrite(a.tools, a.disallowedTools, a.noTools));
    a.doc.body = unix(a.doc.body).replace(BLOCK, () => `\n\n${block}\n\n`);
    S.keepHistory(a.file, a.name);
    S.write(a.file, F.join(a.doc));
  }
}

/* ---------- saving ---------- */
function check(input, scope, self) {
  const name = String(input.name || '').trim();
  if (!name) throw new S.Fail(400, 'Give the agent a name.', { field: 'name' });
  if (name.length > 80 || !NAME.test(name)) throw new S.Fail(400, 'Use letters, numbers, spaces and dashes in the name.', { field: 'name' });
  if (!String(input.description || '').trim()) throw new S.Fail(400, 'Say when Claude should use this agent. Without that, Claude skips it.', { field: 'description' });
  const clash = scan().find((a) => a.scope === scope.id && low(a.name) === low(name) && (!self || a.id !== self.id));
  if (clash) throw new S.Fail(400, `${scope.name} already has an agent called ${name}.`, { field: 'name' });
  return name;
}

function save(input) {
  const all = scan();
  const old = input.id ? pick(all, input.id) : null;
  const scope = scopeOf(input.scope || (old && old.scope) || 'global');
  if (old && scope.id !== old.scope) throw new S.Fail(400, 'Use Move to change the game.');
  if (scope.missing) throw new S.Fail(400, "That game's folder is missing.");
  const name = check(input, scope, old);
  if (old) { S.guardMtime(old.file, input.mtime, input.force); S.guardText(old.file); }

  const arr = (v) => (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter((x) => x && !/[\r\n]/.test(x));
  // What Hive keeps itself. A caller that leaves one of these out keeps what was there.
  const kept = (key, re, label, start) => {
    const was = old ? old[key] : start;
    if (input[key] === undefined) return was;
    const v = String(input[key] ?? '').trim();
    if (v !== was && !re.test(v)) throw new S.Fail(400, label, { field: key });
    return v;
  };
  const team = teamFor(all.filter((x) => !old || x.id !== old.id), input.team ?? (old ? old.team : F.teamIn(arr(input.tools))?.names), { scope: scope.id, name });
  const newTeam = !alike(team, old ? old.team : []);
  const crew = {
    team, ai: kept('ai', /^[\w-]{0,64}$/, 'Pick one of your connected AIs.', ''),
    aiModel: kept('aiModel', /^[^\r\n\t]{0,200}$/, 'That model name is not right.', ''),
    studio: kept('studio', /^(off|look|work)$/, 'Pick what it may do in Studio.', 'work'),
    pictures: input.pictures === undefined ? !!old?.pictures : input.pictures === true, // it costs money, so only a clear yes turns it on
  };
  const leads = old && old.name !== name ? leadsOf(all, old) : [];

  const doc = old ? old.doc : { entries: [], body: '', has: true };
  const before = JSON.stringify(doc.entries);
  // Only settings that were really changed are written. Everything else stays exactly as it is in the file.
  const word = (key, re, label) => {
    const v = String(input[key] ?? '').trim();
    if (old && v === old[key]) return;
    if (v && !re.test(v)) throw new S.Fail(400, `${label} "${v.slice(0, 60)}" is not something Claude accepts.`, { field: key });
    F.set(doc, key, key === 'maxTurns' && v ? Number(v) : v);
  };
  const several = (key, style) => { const v = arr(input[key]); if (!old || JSON.stringify(v) !== JSON.stringify(old[key])) F.set(doc, key, v, style); };
  F.set(doc, 'name', name);
  // A description written over several lines stays as it is unless its words changed.
  const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  if (flat(F.get(doc, 'description')) !== flat(input.description)) F.set(doc, 'description', flat(input.description));
  const tools = arr(input.tools);
  const none = !!old && old.noTools && !tools.length; // "tools: []": no tools at all, which is not the same as no list
  if (!old || newTeam || JSON.stringify(tools) !== JSON.stringify(old.tools)) {
    const next = tools.length || none ? F.withTeam(tools, old ? old.byHive : known(all, scope.id), team) : [];
    if (!next.length && (tools.length || none)) F.setNone(doc, 'tools'); else F.set(doc, 'tools', next);
  }
  several('disallowedTools');
  word('model', /^[\w.:/@[\]-]{1,200}$/, 'The model');
  word('effort', /^(low|medium|high|xhigh|max)$/, 'The effort');
  word('maxTurns', /^[1-9]\d{0,5}$/, 'The number of steps');
  word('permissionMode', /^(default|acceptEdits|auto|dontAsk|bypassPermissions|plan|manual)$/, 'The permission');
  several('skills', 'flow');
  word('color', /^(red|blue|green|yellow|purple|orange|pink|cyan)$/, 'The colour');

  const topics = arr(input.topics), libraries = arr(input.libraries), blocked = arr(input.disallowedTools);
  const writes = canWrite(tools, blocked, none);
  const body = words(input.body);
  const sameBody = !!old && !newTeam && body === words(doc.body) && alike(topics, old.topics) && alike(libraries, old.libraries) && writes === canWrite(old.tools, old.disallowedTools, old.noTools);
  if (!sameBody) doc.body = [body, teamBlock(team), memoryBlock(topics, libraries, writes)].filter(Boolean).join('\n\n');

  let file = old ? old.file : path.join(scope.root, 'agents', S.cleanName(name.toLowerCase().replace(/\s+/g, '-')) + '.md');
  if (!old) for (let i = 2; S.exists(file); i++) file = file.replace(/(-\d+)?\.md$/, `-${i}.md`);
  // Saving an agent nobody changed leaves its file alone, down to the last byte.
  if (!sameBody || JSON.stringify(doc.entries) !== before) {
    if (old) S.keepHistory(file, old.name);
    S.write(file, F.join(doc));
  }

  if (old && old.name !== name) renamed(old, name, leads);
  putCrew(`${scope.id}/${name}`, crew);
  const { icons } = settings.get();
  if (/^[a-z]{2,20}$/.test(String(input.icon || '').trim())) icons[`${scope.id}/${name}`] = input.icon.trim();
  else delete icons[`${scope.id}/${name}`];
  settings.save();
  return one(`${scope.id}:${old && old.paused ? 'p' : 'a'}:${S.hash(file)}`);
}

function saveRaw(id, text, seen, force) {
  const all = scan();
  const a = pick(all, id);
  S.guardMtime(a.file, seen, force);
  S.guardText(a.file);
  const doc = F.split(String(text));
  if (!doc.has || !F.get(doc, 'name') || !F.get(doc, 'description')) throw new S.Fail(400, 'Keep the --- block at the top, with a name and a description. Claude skips the file without them.');
  const name = String(F.get(doc, 'name'));
  if (name !== a.name && all.some((x) => x.scope === a.scope && x.id !== a.id && low(x.name) === low(name))) throw new S.Fail(400, `${a.scopeName} already has an agent called ${name}.`);
  S.keepHistory(a.file, a.name);
  S.write(a.file, String(text));
  // The text is what counts now, for its team too.
  const inFile = teamInFile(doc.body, F.list(F.get(doc, 'tools')));
  const team = inFile.block || inFile.tools.length ? [...(inFile.block || []), ...inFile.tools] : a.hasBlock || F.teamIn(a.tools) ? [] : a.team;
  if (name !== a.name) renamed(a, name, leadsOf(all, a));
  putCrew(`${a.scope}/${name}`, { ...a, team: teamFor(all, team, { scope: a.scope, name }) });
  settings.save();
  return one(id);
}

/* ---------- delete, restore, pause, copy, move ---------- */
// Two agents with one name in the same place: Claude would only load one of them.
function restore(id) {
  const item = S.listTrash().find((t) => t.id === id);
  if (item && item.kind === 'agent') {
    const twin = scan().find((a) => low(a.name) === low(item.title) && item.file.toLowerCase().startsWith(scopeOf(a.scope).root.toLowerCase() + path.sep));
    if (twin) throw new S.Fail(400, `There is already an agent called ${item.title} in ${twin.scopeName}. Rename that one, then restore this.`);
  }
  const back = S.restore(id);
  const all = scan();
  const a = back.kind === 'agent' && all.find((x) => x.file === back.file);
  if (a) {
    const { icons, crew } = settings.get();
    if (back.icon) icons[crewKey(a)] = back.icon;
    if (back.crew) crew[crewKey(a)] = back.crew;
    // Back into every team it was in.
    for (const key of back.leads || []) {
      const l = all.find((x) => crewKey(x) === key);
      if (l && reach(all, l.scope, a.name)?.id === a.id) putTeam(l, [...without(l, a.name), a.name]);
    }
    settings.save();
  }
  return back;
}
function remove(id) {
  const all = scan();
  const a = pick(all, id);
  const leads = leadsOf(all, a);
  const { icons, crew } = settings.get();
  const trash = S.trash(a.file, { kind: 'agent', title: a.name, from: a.scopeName, icon: icons[crewKey(a)], crew: crew[crewKey(a)], leads: leads.map(crewKey) });
  forget(a, leads);
  return trash;
}

function relocate(a, target) {
  let to = target;
  for (let i = 2; S.exists(to); i++) to = target.replace(/(\.md)?$/i, `-${i}.md`);
  S.mkdir(path.dirname(to));
  return to;
}
// A paused agent keeps its name, so it also keeps its team and its place in other teams.
function pause(id, paused) {
  const a = find(id);
  if (a.paused === paused) return pub(a);
  const scope = scopeOf(a.scope);
  const rel = path.relative(path.join(scope.root, a.paused ? 'agents-paused' : 'agents'), a.file);
  const to = relocate(a, path.join(scope.root, paused ? 'agents-paused' : 'agents', rel));
  fs.copyFileSync(a.file, to);
  fs.rmSync(a.file);
  return { id: `${scope.id}:${paused ? 'p' : 'a'}:${S.hash(to)}` };
}
function erase(a, leads) { S.keepHistory(a.file, a.name); fs.rmSync(a.file); forget(a, leads); }
function copyTo(id, scopeId, move) {
  const all = scan();
  const a = pick(all, id);
  const scope = scopeOf(scopeId);
  if (scope.missing) throw new S.Fail(400, "That game's folder is missing.");
  const same = all.filter((x) => x.scope === scope.id).map((x) => low(x.name));
  let name = a.name;
  if (move && same.includes(low(name))) throw new S.Fail(400, `${scope.name} already has an agent called ${name}.`);
  for (let i = 2; same.includes(low(name)); i++) name = `${a.name}-${i}`;
  S.guardText(a.file);
  const leads = move ? leadsOf(all, a) : [];
  const team = teamFor(all, a.team, { scope: scope.id, name });
  if (!alike(team, a.team)) writeTeam(a, team);
  F.set(a.doc, 'name', name);
  const to = relocate(a, path.join(scope.root, a.paused ? 'agents-paused' : 'agents', S.cleanName(name.toLowerCase().replace(/\s+/g, '-')) + '.md'));
  S.write(to, F.join(a.doc));
  if (a.icon) settings.get().icons[`${scope.id}/${name}`] = a.icon;
  putCrew(`${scope.id}/${name}`, { ...a, team });
  if (move) erase(a, leads);
  settings.save();
  return { id: `${scope.id}:${a.paused ? 'p' : 'a'}:${S.hash(to)}`, name };
}
// A lead without its team is not much use, so teammates the new place can't reach come along.
// Moving also takes the originals away, except those another lead still needs.
function copyCrew(id, scopeId, move) {
  const all = scan();
  const lead = pick(all, id);
  const scope = scopeOf(scopeId);
  if (scope.missing) throw new S.Fail(400, "That game's folder is missing.");
  if (move && all.some((x) => x.scope === scope.id && low(x.name) === low(lead.name))) throw new S.Fail(400, `${scope.name} already has an agent called ${lead.name}.`);
  const group = [];
  const collect = (a) => { for (const n of a.team) { const m = reach(all, a.scope, n); if (m && m !== lead && !group.includes(m)) { group.push(m); collect(m); } } };
  if (scope.id !== lead.scope) collect(lead);
  const along = group.filter((m) => !reach(all, scope.id, m.name));
  for (const a of [lead, ...along]) S.guardText(a.file);
  const made = along.map((m) => copyTo(m.id, scope.id, false).id);
  // Now that all of them are there, leads among them get their own teams back.
  along.forEach((m, i) => { const now = scan(), c = pick(now, made[i]); putTeam(c, teamFor(now, m.team, c)); });
  const out = copyTo(lead.id, scope.id, move);
  if (move) for (const m of along) if (leadsOf(all, m).every((l) => l === lead || along.includes(l))) erase(m, []);
  settings.save();
  return { ...out, along: along.map((m) => m.name) };
}

/* ---------- ready-made teams ---------- */
function makeCrew(input) {
  const crew = require('../crews').find((c) => c.id === input.crew);
  if (!crew) throw new S.Fail(404, 'That team is not in Hive.');
  const scope = scopeOf(input.scope || 'global');
  if (scope.missing) throw new S.Fail(400, "That game's folder is missing.");
  const known = memory.topics().map((t) => t.name);
  const libraries = settings.get().libraries.map((l) => l.id);
  const made = [], reused = [];
  const make = (id, team) => {
    const t = require('../templates').find((x) => x.id === id);
    const all = scan();
    // The lead has to live in this place: one in All projects could not reach a project's agents.
    const there = team ? all.find((x) => x.scope === scope.id && low(x.name) === low(t.name)) : reach(all, scope.id, t.name);
    if (there) {
      reused.push(there.name);
      if (team) { putTeam(there, teamFor(all, [...there.team, ...team], there)); settings.save(); }
      return there;
    }
    made.push(t.name);
    return save({ ...t, id: undefined, scope: scope.id, topics: t.topics.filter((x) => known.includes(x)), libraries: t.useLibrary ? libraries : [], ai: input.ai || '', team: team || [] });
  };
  const team = crew.members.map((id) => make(id).name);
  return { lead: make(crew.lead, team).id, made, reused };
}

// Opens a new terminal window running Claude Code as this agent.
function launch(id, projectPath) {
  const a = find(id);
  if (a.paused) throw new S.Fail(400, 'Wake this agent up first.');
  if (!NAME.test(a.name)) throw new S.Fail(400, 'Rename this agent with plain letters first.');
  const home = scopeOf(a.scope).path || projectPath || S.USER;
  if (home !== S.USER && !settings.get().projects.some((p) => p.path === home)) throw new S.Fail(400, 'Pick one of your games.');
  if (!S.isDir(home) || (system.kind() === 'windows' && /["%^]/.test(home))) throw new S.Fail(400, 'Hive cannot open a terminal in that folder.');
  // No key goes along: Claude Code would use it instead of the plan, and that costs money.
  const plans = require('./plans'), env = plans.env();
  if (process.env.HIVE_DRY) return { ran: `claude --agent "${a.name}"`, in: home, env: Object.keys(env) };
  // Always with its whole path: a file called claude in the folder of a game must never run.
  const app = plans.find('claude-plan');
  if (!app) throw new S.Fail(400, 'Hive cannot find Claude Code on this PC. Install it from the AIs page, then try again.');
  if (system.kind() === 'windows' && /["%^&]/.test(app.file)) throw new S.Fail(400, `Hive cannot open Claude Code in its folder. Open a terminal yourself and type: claude --agent "${a.name}"`);
  if (!system.openTerminal({ title: `Hive - ${a.name}`, dir: home, exe: app.file, args: [...app.args, '--agent', a.name], env }, path.join(S.DATA, 'terminal'))) throw new S.Fail(500, `Hive found no terminal it knows. Open one yourself in that folder and type: claude --agent "${a.name}"`);
  return { in: home };
}

const routes = { POST: { '/api/crew/create': makeCrew, '/api/crew/copy': (b) => copyCrew(b.id, b.scope, !!b.move) } };

module.exports = { scopes, list, words, strip, one, find, brief, save, saveRaw, remove, restore, renameTopic, pause, copyTo, copyCrew, makeCrew, launch, routes };
