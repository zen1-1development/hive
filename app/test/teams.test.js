'use strict';
// Teams, ready-made crews and the settings Hive keeps beside an agent's file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const F = require('../lib/frontmatter');
const templates = require('../templates');
const crews = require('../crews');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-teams-'));
const USER = path.join(ROOT, 'user');
const HOME = path.join(ROOT, 'Hive');
const GLOBAL = path.join(USER, '.claude', 'agents');
const A = path.join(USER, 'Games', 'One');
const B = path.join(USER, 'Games', 'Two');
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const text = (f) => fs.readFileSync(f, 'utf8');
const saved = () => JSON.parse(text(path.join(HOME, 'data', 'settings.json')));
let child, port;

function call(method, url, body) {
  return new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: method === 'POST' ? { 'x-hive': '1', 'content-type': 'application/json' } : {} }, (res) => {
      let s = ''; res.setEncoding('utf8'); res.on('data', (d) => { s += d; }); res.on('end', () => ok({ status: res.statusCode, data: JSON.parse(s) }));
    });
    req.on('error', no);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const get = async (u) => good(await call('GET', u));
const post = async (u, b) => good(await call('POST', u, b));
const refused = async (u, b, status = 400) => { const r = await call('POST', u, b); assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const state = () => get('/api/state');
const scope = async (name) => (await state()).scopes.find((s) => s.name === name).id;
const open = async (name, where) => { const a = (await state()).agents.find((x) => x.name === name && (!where || x.scope === where)); assert.ok(a, `${name} exists`); return get('/api/agent?id=' + a.id); };
const make = (name, over) => post('/api/agent/save', { scope: 'global', name, description: `Does ${name}`, body: `You are ${name}.`, ...over });
const change = async (name, over, where) => post('/api/agent/save', { ...(await open(name, where)), ...over });

// Files the way people really write them. None of them may change by opening and saving.
const RAW = {
  'tight.md': '---\nname: tight\ndescription: No empty line, no last line end\n---\nBody right here.',
  'loose.md': '---   \nname: loose\ndescription: >\n  Folded\n  words\ntools:\n  - Read\n  - Agent(tight, Explore)\nhooks:\n  Stop: []\n---\n\n\n\nBody.   \n\n\n',
  'crlf.md': '\uFEFF---\r\nname: crlf\r\ndescription: Windows\r\nmodel: opus # big\r\n---\r\n\r\nOne\r\n\r\nTwo\r\n\r\n',
  'none.md': '---\nname: none\ndescription: No tools\ntools: []\n---\n\nHi\n',
  'any.md': '---\nname: any\ndescription: Calls anybody\ntools: Agent, Read, mcp__x__*\n---\n\nHi\n',
};

test.before(async () => {
  for (const [f, t] of Object.entries(RAW)) put(path.join(GLOBAL, f), t);
  put(path.join(A, '.claude', 'agents', 'local.md'), '---\nname: local\ndescription: Lives in One\n---\n\nLocal.\n');
  fs.mkdirSync(B, { recursive: true });
  put(path.join(USER, '.claude.json'), JSON.stringify({ projects: { [A]: {} } }));
  put(path.join(HOME, 'memory', '_topics.json'), JSON.stringify({ VFX: { about: 'Effects', icon: 'spark', color: 'orange', tags: ['vfx'] }, UI: { about: 'Windows', icon: 'window', color: 'cyan', tags: ['ui'] } }));
  for (const t of ['VFX', 'UI']) put(path.join(HOME, 'memory', t, 'One.md'), '# One\n');
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--stay'], { env: { ...process.env, HIVE_USER: USER, HIVE_HOME: HOME, HIVE_DRY: '1', PORT: '49031' }, stdio: ['ignore', 'pipe', 'inherit'] });
  port = await new Promise((ok, no) => { let s = ''; child.stdout.on('data', (d) => { s += d; const m = /127\.0\.0\.1:(\d+)/.exec(s); if (m) ok(Number(m[1])); }); child.on('exit', () => no(new Error('server stopped'))); });
  await post('/api/project/add', { path: B });
});
test.after(() => { child.kill(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('Agent(a, b) goes into a tools list and comes out again, everything else stays', () => {
  assert.deepEqual(F.withTeam(['Read', 'Grep'], [], ['a', 'b']), ['Read', 'Grep', 'Agent(a, b)']);
  assert.deepEqual(F.withTeam(['Agent(a, Explore)', 'Read'], ['a'], ['b']), ['Agent(Explore, b)', 'Read']);
  assert.deepEqual(F.withTeam(['Read', 'Task(a)', 'Bash(git *)'], ['a'], ['a', 'c']), ['Read', 'Task(a, c)', 'Bash(git *)']);
  assert.deepEqual(F.withTeam(['Read', 'Agent(a)'], ['a'], []), ['Read']);
  assert.deepEqual(F.withTeam(['Agent', 'Read'], [], ['a']), ['Agent', 'Read']);
  assert.deepEqual(F.withTeam(['Agent(a)', 'Read', 'Agent(b)'], ['a', 'b'], ['b']), ['Agent(b)', 'Read']);
  assert.equal(F.isTeam('AgentX'), false);
});

test('opening and saving an untouched agent leaves its file byte for byte the same', async () => {
  for (const [f, t] of Object.entries(RAW)) {
    const a = await open(f.replace('.md', ''));
    // The way the page sends it, and the way a caller sends it that has never heard of teams.
    await post('/api/agent/save', a);
    const { team, ai, aiModel, studio, pictures, ...older } = a;
    await post('/api/agent/save', older);
    assert.ok(Buffer.from(t).equals(fs.readFileSync(a.file)), f);
  }
  assert.ok(!fs.existsSync(path.join(HOME, 'data', 'history')), 'nothing was written, so nothing was kept');
  // A changed setting leaves the words alone.
  const a = await change('loose', { color: 'red' });
  assert.equal(text(a.file), RAW['loose.md'].replace('---   ', '---').replace('  Stop: []\n', '  Stop: []\ncolor: red\n'));
  const c = await change('crlf', { color: 'red' });
  assert.ok(text(c.file).endsWith('color: red\r\n---\r\n\r\nOne\r\n\r\nTwo\r\n\r\n'));
  await change('loose', { color: '' });
});

test('new agents start with plain values', async () => {
  const a = await make('one');
  assert.deepEqual([a.ai, a.aiModel, a.team, a.studio], ['', '', [], 'work']);
  assert.equal(saved().crew['global/one'], undefined, 'nothing is stored while everything is plain');
  const b = await change('one', { ai: 'c1', aiModel: 'anthropic/claude-x:free', studio: 'look' });
  assert.deepEqual([b.ai, b.aiModel, b.studio], ['c1', 'anthropic/claude-x:free', 'look']);
  assert.ok(!text(b.file).includes('claude-x'), 'the AI is Hive\'s own setting, not Claude Code\'s');
  await refused('/api/agent/save', { ...b, studio: 'everything' });
  await refused('/api/agent/save', { ...b, ai: '../x' });
  // A caller that leaves them out keeps them.
  const { ai, aiModel, studio, team, ...rest } = b;
  assert.equal((await post('/api/agent/save', { ...rest, description: 'Other' })).studio, 'look');
});

test('making thumbnails is off until somebody turns it on, and then follows the agent everywhere', async () => {
  const at = () => Object.fromEntries(Object.entries(saved().crew).filter(([, c]) => c.pictures).map(([k, c]) => [k, c.pictures]));
  let a = await make('painter');
  assert.equal(a.pictures, false);
  assert.equal(saved().crew['global/painter'], undefined);
  for (const v of ['yes', 1, 'true', null]) assert.equal((await change('painter', { pictures: v })).pictures, false, 'only a clear yes');
  const before = text(a.file);
  a = await change('painter', { pictures: true });
  assert.deepEqual([a.pictures, text(a.file) === before, at()], [true, true, { 'global/painter': true }]);
  const { pictures, ...older } = a;
  assert.equal((await post('/api/agent/save', { ...older, description: 'Other' })).pictures, true, 'left out means kept');
  await change('painter', { name: 'artist' });
  assert.deepEqual(at(), { 'global/artist': true });
  a = await open('artist');
  await post('/api/agent/raw', { id: a.id, text: a.raw.replace('name: artist', 'name: drawer'), mtime: a.mtime });
  assert.deepEqual(at(), { 'global/drawer': true });
  const one = await scope('One'), two = await scope('Two');
  const copy = await post('/api/agent/copy', { id: (await open('drawer')).id, scope: two });
  assert.deepEqual(at(), { 'global/drawer': true, [`${two}/drawer`]: true });
  await post('/api/agent/copy', { id: copy.id, scope: one, move: true });
  assert.equal((await open('drawer', one)).pictures, true);
  await post('/api/agent/delete', { id: (await open('drawer', one)).id });
  const { trash } = await post('/api/agent/delete', { id: (await open('drawer', 'global')).id });
  assert.deepEqual(at(), {});
  await post('/api/restore', { id: trash });
  assert.equal((await open('drawer')).pictures, true);
  assert.equal((await change('drawer', { pictures: false })).pictures, false);
  assert.deepEqual(at(), {});
  await post('/api/agent/delete', { id: (await open('drawer')).id });
  assert.deepEqual(templates.filter((t) => t.pictures).map((t) => t.id), ['thumbnail-artist']);
});

test('a team is written in the file next to the memory, and both survive every edit', async () => {
  await make('two'); await make('three');
  let lead = await make('lead', { topics: ['VFX'], team: ['one', 'TWO', 'two', 'lead', 'nobody'] });
  assert.deepEqual(lead.team, ['one', 'two'], 'each once, never itself, only ones that exist');
  assert.equal(lead.body, 'You are lead.');
  const both = (a) => { for (const m of ['team', 'memory']) for (const e of ['start', 'end']) assert.equal(a.raw.split(`<!-- hive:${m}:${e} -->`).length, 2, `${m}:${e}`); };
  both(lead);
  assert.ok(!/^tools:/m.test(lead.raw), 'without a tools list it may call anybody already');
  lead = await change('lead', { body: 'You are lead.\n\nNew $& words' });
  both(lead);
  assert.equal(lead.body, 'You are lead.\n\nNew $& words');
  await post('/api/topic/save', { old: 'VFX', name: 'Effects', about: 'x', icon: 'spark', color: 'orange', tags: [] });
  lead = await open('lead');
  both(lead);
  assert.deepEqual([lead.topics, lead.team, lead.body], [['Effects'], ['one', 'two'], 'You are lead.\n\nNew $& words']);
  const before = text(lead.file);
  await post('/api/agent/save', lead);
  assert.equal(text(lead.file), before);
  lead = await change('lead', { topics: [] });
  assert.ok(!lead.raw.includes('hive:memory') && lead.raw.includes('hive:team:start'));
  lead = await change('lead', { topics: ['UI'], team: [] });
  assert.ok(lead.raw.includes('hive:memory:start') && !lead.raw.includes('hive:team'));
  assert.deepEqual(saved().crew['global/lead'], undefined);
  // Pasting a whole file into the instructions does not leave a second block behind.
  lead = await change('lead', { team: ['one'] });
  lead = await change('lead', { body: lead.raw.split('---\n\n')[1] });
  both(lead);
});

test('a tools list gets the team, and an empty one never turns into every tool', async () => {
  let a = await change('lead', { tools: ['Read', 'Grep'], team: ['one', 'two'] });
  assert.deepEqual(a.tools, ['Read', 'Grep', 'Agent(one, two)']);
  a = await change('lead', { team: ['two'] });
  assert.deepEqual(a.tools, ['Read', 'Grep', 'Agent(two)']);
  // The page may still hold the list from before the last save.
  a = await post('/api/agent/save', { ...a, tools: ['Read', 'Grep', 'Agent(one, two)'], team: ['two'] });
  assert.deepEqual(a.tools, ['Read', 'Grep', 'Agent(two)']);
  a = await change('lead', { team: [], tools: ['Agent(two)'] });
  assert.equal(a.noTools, true);
  assert.match(a.raw, /^tools: \[\]$/m);
  a = await change('lead', { team: ['one'] });
  assert.deepEqual(a.tools, ['Agent(one)']);
  a = await change('lead', { team: [] });
  assert.equal(a.noTools, true);
  a = await change('lead', { tools: ['Read'] });
  await change('lead', { tools: [], team: ['one', 'two'] });
  a = await open('lead');
  assert.ok(!a.noTools && !a.tools.length && !/^tools:/m.test(a.raw), 'choosing everything removes the list');

  const none = await change('none', { team: ['one'] });
  assert.deepEqual(none.tools, ['Agent(one)']);
  const any = await change('any', { team: ['one'] });
  assert.deepEqual(any.tools, ['Agent', 'Read', 'mcp__x__*'], 'Agent alone already means everybody');
  // A team somebody wrote by hand is read, and names from elsewhere are kept.
  const loose = await open('loose');
  assert.deepEqual(loose.team, ['tight']);
  const more = await change('loose', { team: ['tight', 'one'] });
  assert.deepEqual(more.tools, ['Read', 'Agent(Explore, tight, one)']);
  assert.ok(text(more.file).includes('hooks:\n  Stop: []\n'));
  for (const n of ['none', 'any', 'loose']) await change(n, { team: [] });
  assert.deepEqual((await open('loose')).tools, ['Read', 'Agent(Explore)']);
});

test('a renamed teammate is renamed in every team, also through the text editor', async () => {
  await change('three', { team: ['one'] });
  await change('one', { name: 'first' });
  for (const n of ['lead', 'three']) { const a = await open(n); assert.ok(a.team.includes('first') && !a.raw.includes('`one`'), n); }
  assert.deepEqual([(await open('first')).studio, Object.keys(saved().crew).filter((k) => k.endsWith('/one'))], ['look', []]);
  const two = await open('two');
  await post('/api/agent/raw', { id: two.id, text: two.raw.replace('name: two', 'name: second'), mtime: two.mtime });
  assert.deepEqual((await open('lead')).team, ['first', 'second']);
  const s = await open('second');
  await refused('/api/agent/raw', { id: s.id, text: s.raw.replace('name: second', 'name: First'), mtime: s.mtime });
  // Taking the block out of the text takes the team away.
  const l = await open('lead');
  const gone = await post('/api/agent/raw', { id: l.id, text: l.raw.replace(/<!-- hive:team:start[\s\S]*team:end -->/, ''), mtime: l.mtime });
  assert.deepEqual(gone.team, []);
  await change('lead', { team: ['first', 'second'], ai: 'c9' });
  await change('lead', { name: 'boss' });
  assert.deepEqual([(await open('boss')).team, (await open('boss')).ai, saved().crew['global/lead']], [['first', 'second'], 'c9', undefined]);
});

test('deleting takes an agent out of its teams, restoring puts it back', async () => {
  const id = (await open('first')).id;
  const { trash } = await post('/api/agent/delete', { id });
  let boss = await open('boss');
  assert.ok(!boss.raw.includes('first'));
  assert.deepEqual([boss.team, (await open('three')).team, saved().crew['global/first']], [['second'], [], undefined]);
  await post('/api/restore', { id: trash });
  assert.deepEqual([(await open('boss')).team.sort(), (await open('three')).team, (await open('first')).studio], [['first', 'second'], ['first'], 'look']);
  const gone = await post('/api/agent/delete', { id: (await open('boss')).id });
  await post('/api/restore', { id: gone.trash });
  boss = await open('boss');
  assert.deepEqual([boss.team.sort(), boss.ai], [['first', 'second'], 'c9']);
});

test('a paused teammate keeps its place but gets no work', async () => {
  const { id } = await post('/api/agent/pause', { id: (await open('second')).id, paused: true });
  assert.deepEqual((await open('boss')).team.sort(), ['first', 'second']);
  await post('/api/agent/pause', { id, paused: false });
  const boss = await open('boss');
  const { id: asleep } = await post('/api/agent/pause', { id: boss.id, paused: true });
  assert.deepEqual([(await open('boss')).team.length, (await open('boss')).ai], [2, 'c9']);
  await post('/api/agent/pause', { id: asleep, paused: false });
});

test('copying and moving: the team follows as far as the new place reaches', async () => {
  const one = await scope('One'), two = await scope('Two');
  // A project's lead may use that project's agents and the ones in All projects.
  await make('captain', { scope: one, team: ['local', 'first'], studio: 'off' });
  let c = await post('/api/agent/copy', { id: (await open('captain')).id, scope: two });
  assert.deepEqual([(await open('captain', two)).team, (await open('captain', two)).studio], [['first'], 'off']);
  assert.ok(!(await open('captain', two)).raw.includes('local'));
  await post('/api/agent/delete', { id: c.id });
  // With its team along.
  c = await post('/api/crew/copy', { id: (await open('captain')).id, scope: two });
  assert.deepEqual(c.along, ['local']);
  assert.deepEqual((await open('captain', two)).team, ['local', 'first']);
  await post('/api/agent/delete', { id: c.id });
  await post('/api/agent/delete', { id: (await open('local', two)).id });
  // Moved: the original goes too, unless another lead there needs it.
  await make('mate', { scope: one, team: ['local'] });
  c = await post('/api/crew/copy', { id: (await open('captain')).id, scope: two, move: true });
  assert.ok(await open('local', one) && await open('local', two));
  assert.ok(!(await state()).agents.some((a) => a.name === 'captain' && a.scope === one));
  await refused('/api/crew/copy', { id: (await open('captain')).id, scope: two, move: true });
  // A member moved to All projects stays on the team, one moved to another project can't.
  await post('/api/agent/delete', { id: (await open('local', two)).id });
  const m = await post('/api/agent/copy', { id: (await open('local', one)).id, scope: 'global', move: true });
  assert.deepEqual((await open('mate')).team, ['local']);
  await post('/api/agent/copy', { id: m.id, scope: two, move: true });
  assert.deepEqual((await open('mate')).team, []);
  // A duplicate in the same place has the same team.
  const twin = await post('/api/agent/copy', { id: (await open('boss')).id, scope: 'global' });
  assert.deepEqual([twin.name, (await open('boss-2')).team.sort(), (await open('boss-2')).ai], ['boss-2', ['first', 'second'], 'c9']);
});

test('brief gives the engine clean instructions and the ids of the team', async () => {
  const run = (js) => new Promise((ok, no) => { let s = ''; const p = spawn(process.execPath, ['-e', js], { cwd: path.join(__dirname, '..'), env: { ...process.env, HIVE_USER: USER, HIVE_HOME: HOME } }); p.stdout.on('data', (d) => { s += d; }); p.stderr.on('data', (d) => { s += d; }); p.on('exit', (code) => (code ? no(new Error(s)) : ok(JSON.parse(s)))); });
  const boss = await change('boss', { topics: ['UI'], maxTurns: '30' });
  const first = await open('first'), second = await open('second');
  const b = await run(`console.log(JSON.stringify(require('./lib/agents').brief(${JSON.stringify(boss.id)})))`);
  assert.deepEqual(Object.keys(b).sort(), ['ai', 'aiModel', 'color', 'description', 'effort', 'icon', 'id', 'instructions', 'libraries', 'maxTurns', 'name', 'pictures', 'project', 'scope', 'scopeName', 'studio', 'team', 'topics']);
  assert.ok(!b.instructions.includes('hive:') && b.instructions.startsWith('You are lead.'));
  assert.deepEqual([b.team.sort(), b.topics, b.maxTurns, b.project], [[first.id, second.id].sort(), ['UI'], 30, null]);
  await post('/api/agent/pause', { id: second.id, paused: true });
  assert.deepEqual((await run(`console.log(JSON.stringify(require('./lib/agents').brief(${JSON.stringify(boss.id)})))`)).team, [first.id]);
});

test('a ready-made team is made once, and agents that exist are used again', async () => {
  const two = await scope('Two');
  const crew = (await state()).crews.find((c) => c.id === 'look-and-feel');
  await make('vfx-artist', { description: 'Mine' });
  const r = await post('/api/crew/create', { crew: crew.id, scope: two, ai: 'c1' });
  assert.deepEqual(r.reused, ['vfx-artist']);
  assert.deepEqual(r.made.sort(), ['animator', 'feel-director', 'sfx-designer', 'ui-designer']);
  const lead = await get('/api/agent?id=' + r.lead);
  assert.deepEqual([lead.team, lead.ai, lead.scope, lead.studio], [crew.members, 'c1', two, 'look']);
  assert.ok(lead.tools.includes(`Agent(${crew.members.join(', ')})`));
  assert.deepEqual([(await open('animator')).ai, (await open('vfx-artist')).description, (await open('vfx-artist')).ai], ['c1', 'Mine', '']);
  const again = await post('/api/crew/create', { crew: crew.id, scope: two });
  assert.deepEqual([again.lead, again.made, again.reused.length], [r.lead, [], 5]);
  await refused('/api/crew/create', { crew: 'nope', scope: two }, 404);
  await refused('/api/crew/create', { crew: crew.id, scope: 'nope' }, 404);
  for (const c of crews) { const x = await post('/api/crew/create', { crew: c.id, scope: await scope('One') }); assert.equal((await get('/api/agent?id=' + x.lead)).team.length, c.members.length, c.id); }
});

test('the ready-made agents and teams fit together and hold nothing personal', () => {
  const ids = templates.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of crews) {
    assert.ok(templates.find((t) => t.id === c.lead)?.lead, c.id);
    for (const m of c.members) assert.ok(templates.some((t) => t.id === m && !t.lead), `${c.id}: ${m}`);
  }
  for (const t of templates) {
    assert.ok(t.name && t.description && t.tagline && t.body.length > 500, t.id);
    assert.match(t.studio, /^(off|look|work)$/);
    assert.ok(!/C:\\|\bmy game\b|\u2014|\u2013/i.test(JSON.stringify(t)), t.id);
    // Tool names differ between Claude Code and Hive's chat, so the words never lean on one.
    assert.ok(!/mcp__|execute_luau|\b(Read|Grep|Glob|Bash) tool\b|ask_teammate/.test(t.body), t.id);
  }
});
