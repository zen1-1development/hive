'use strict';
// Runs the real server against a made-up user folder in the temp directory.
// Nothing here may touch the real .claude folder or real projects.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = fs.mkdtempSync(path.join(process.env.HIVE_TEST_ROOT || os.tmpdir(), 'hive-test-'));
const USER = path.join(ROOT, 'user');
const HOME = path.join(ROOT, 'Hive');
const A = path.join(USER, 'Projects', 'Game A');
const B = path.join(USER, 'Projects', 'Game & B');
const LIB = path.join(USER, 'vault');
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const text = (f) => fs.readFileSync(f, 'utf8');
let child, port;

const HOOKS = 'hooks:\n  PreToolUse:\n    - matcher: "Bash"\n      hooks:\n        - type: command\n          command: "./x.sh"';

function call(method, url, body, headers = {}) {
  return new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: { ...(method === 'POST' ? { 'x-hive': '1', 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => { const raw = Buffer.concat(parts); let data; try { data = JSON.parse(raw); } catch { data = raw; } ok({ status: res.statusCode, data, headers: res.headers }); });
    });
    req.on('error', no);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}
const get = async (u) => { const r = await call('GET', u); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const post = async (u, b) => { const r = await call('POST', u, b); assert.equal(r.status, 200, `${u} ${JSON.stringify(r.data)}`); return r.data; };
const refused = async (u, b, status = 400) => { const r = await call('POST', u, b); assert.equal(r.status, status, JSON.stringify(r.data)); assert.ok(r.data.error); return r.data; };
const state = () => get('/api/state');
const agent = async (name, scope) => (await state()).agents.find((a) => a.name === name && (!scope || a.scope === scope));
const scopeId = async (name) => (await state()).scopes.find((s) => s.name === name).id;
const edit = (a, over = {}) => ({ id: a.id, scope: a.scope, name: a.name, description: a.description, model: a.model, tools: a.tools, disallowedTools: a.disallowedTools, color: a.color, effort: a.effort, maxTurns: a.maxTurns, permissionMode: a.permissionMode, skills: a.skills, icon: a.icon, topics: a.topics, libraries: a.libraries, body: a.body, mtime: a.mtime, ...over });

test.before(async () => {
  assert.ok(!USER.toLowerCase().startsWith(path.join(os.homedir(), '.claude').toLowerCase()));
  put(path.join(A, '.claude', 'agents', 'ui.md'), `---\nname: ui-maker\ndescription: Makes UI: menus, "HUDs" and more\ntools: Read, Grep\nmodel: sonnet\n${HOOKS}\n---\n\nYou make UI.\n\n## Rules\n- One\n`);
  put(path.join(A, '.claude', 'agents', 'team', 'deep.md'), '---\nname: deep\ndescription: In a subfolder\n---\nDeep.\n');
  put(path.join(A, '.claude', 'agents', 'README.md'), '# Not an agent\n');
  fs.mkdirSync(B, { recursive: true });
  put(path.join(USER, '.claude.json'), JSON.stringify({ projects: { [A.replace(/\\/g, '/')]: {}, [B.replace(/\\/g, '/')]: {}, 'C:/nope': {} } }));
  put(path.join(HOME, 'memory', '_topics.json'), JSON.stringify({ VFX: { about: 'Effects', icon: 'spark', color: 'orange', tags: ['vfx'] }, UI: { about: 'Windows', icon: 'window', color: 'cyan', tags: ['ui'] } }));
  put(path.join(HOME, 'memory', 'VFX', 'Layers.md'), '---\ntitle: Layers\ntags: [vfx]\npinned: true\n---\n\nEight layers of zigzag.\n');
  put(path.join(HOME, 'memory', 'UI', 'Plates.md'), '---\ntitle: Plates\ntags: [ui]\n---\n\nStuds.\n');
  put(path.join(LIB, 'Beams.md'), '---\ntags: [vfx, beams]\n---\n# Beams\n\nA zigzag beam. ![[Pic One.PNG|300]]\n');
  put(path.join(LIB, 'sub', 'Untagged.md'), '# Heading\n\nplain\n');
  put(path.join(LIB, 'sub', 'pic one.png'), 'PNGDATA');
  put(path.join(LIB, '.obsidian', 'hidden.md'), 'zigzag');
  put(path.join(USER, 'secret.txt'), 'top secret');
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--stay'], { env: { ...process.env, HIVE_USER: USER, HIVE_HOME: HOME, HIVE_DRY: '1', PORT: '48911' }, stdio: ['ignore', 'pipe', 'inherit'] });
  port = await new Promise((ok, no) => { let s = ''; child.stdout.on('data', (d) => { s += d; const m = /127\.0\.0\.1:(\d+)/.exec(s); if (m) ok(Number(m[1])); }); child.on('exit', () => no(new Error('server stopped'))); });
});
test.after(() => { child.kill(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('first start finds projects that have agents, and nothing else', async () => {
  const s = await state();
  assert.deepEqual(s.scopes.map((x) => x.name), ['Every game', 'Game A']);
  assert.deepEqual([s.look.theme, s.look.font], ['hive', 'hive']);
  assert.deepEqual(s.agents.map((a) => a.name).sort(), ['README', 'deep', 'ui-maker']);
  const readme = s.agents.find((a) => a.name === 'README');
  assert.equal(readme.problems.length, 1);
  assert.equal(s.agents.find((a) => a.name === 'ui-maker').description, 'Makes UI: menus, "HUDs" and more');
});

test('projects can be added, renamed, removed; bad folders are refused', async () => {
  await post('/api/project/add', { path: B });
  await refused('/api/project/add', { path: B.toUpperCase() });
  await refused('/api/project/add', { path: 'C:\\definitely\\not\\here' });
  await refused('/api/project/add', { path: '..\\..' });
  await post('/api/project/rename', { path: B, name: 'Bee' });
  assert.ok((await state()).scopes.some((s) => s.name === 'Bee' && s.path === B));
  const f = await get('/api/folders?path=' + encodeURIComponent(path.dirname(A)));
  assert.deepEqual(f.dirs.map((d) => d.name), ['Game & B', 'Game A']);
  assert.ok((await get('/api/folders')).known.includes(path.normalize(A)));
});

test('create, edit and rename an agent', async () => {
  const made = await post('/api/agent/save', { scope: 'global', name: 'VFX Artist', description: 'Use for: "effects" #1', color: 'orange', icon: 'spark', model: 'opus', maxTurns: 20, tools: ['Read', 'Write', 'mcp__Roblox_Studio__*'], body: 'You make effects.' });
  assert.equal(path.basename(made.file), 'vfx-artist.md');
  assert.ok(made.file.startsWith(path.join(USER, '.claude', 'agents')));
  assert.equal(made.description, 'Use for: "effects" #1');
  assert.deepEqual([made.icon, made.color, made.maxTurns, made.body], ['spark', 'orange', '20', 'You make effects.']);
  await refused('/api/agent/save', { scope: 'global', name: 'vfx artist', description: 'x' });
  for (const name of ['', '../evil', 'a:b', '-x', 'a\nb', 'x'.repeat(81)]) await refused('/api/agent/save', { scope: 'global', name, description: 'x' });
  await refused('/api/agent/save', { scope: 'global', name: 'ok', description: '  ' });
  await refused('/api/agent/save', { scope: 'nope', name: 'ok', description: 'x' }, 404);
  const renamed = await post('/api/agent/save', edit(made, { name: 'effects', model: '', icon: '' }));
  assert.equal(renamed.id, made.id);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(HOME, 'data', 'settings.json'), 'utf8')).icons), []); // nothing stored
  assert.equal(renamed.icon, 'spark'); // so the screen shows one that fits the name
  assert.ok(!/^model:/m.test(renamed.raw));
  assert.ok(!(await agent('VFX Artist')));
});

test('editing keeps hooks and the body, and leaves an unchanged file alone', async () => {
  const a = await get('/api/agent?id=' + (await agent('ui-maker')).id);
  assert.deepEqual(a.otherFields, ['hooks']);
  const before = text(a.file);
  const same = await post('/api/agent/save', edit(a));
  assert.equal(text(a.file), before);
  const b = await post('/api/agent/save', edit(same, { effort: 'high', body: a.body + '\n- Two' }));
  assert.ok(text(a.file).includes(HOOKS));
  assert.ok(b.body.endsWith('- One\n- Two'));
  assert.ok(fs.readdirSync(path.join(HOME, 'data', 'history')).length >= 2);
});

test('the memory block is added, updated and removed cleanly', async () => {
  let a = await get('/api/agent?id=' + (await agent('effects')).id);
  const lib = await post('/api/library/add', { path: LIB, name: 'Vault' }).then(state).then((s) => s.libraries[0].id);
  a = await post('/api/agent/save', edit(a, { topics: ['VFX', 'No such topic'], libraries: [lib] }));
  assert.deepEqual([a.topics, a.libraries, a.body], [['VFX'], [lib], 'You make effects.']);
  assert.ok(a.raw.includes(path.join(HOME, 'memory', 'VFX')) && a.raw.includes(LIB) && a.raw.includes('save it as one short note'));
  a = await post('/api/agent/save', edit(a, { topics: ['UI', 'VFX'], tools: ['Read'] }));
  assert.equal(a.raw.match(/hive:memory:start/g).length, 1);
  assert.ok(a.raw.includes('You cannot write files') && !a.raw.includes('save it as one short note'));
  a = await post('/api/agent/save', edit(a, { tools: [], disallowedTools: ['Write'] }));
  assert.ok(a.raw.includes('You cannot write files'));
  a = await post('/api/agent/save', edit(a, { topics: [], libraries: [], disallowedTools: [] }));
  assert.ok(!a.raw.includes('hive:') && a.raw.endsWith('---\n\nYou make effects.\n'));
});

test('an outside change is never overwritten silently', async () => {
  const a = await get('/api/agent?id=' + (await agent('deep')).id);
  fs.writeFileSync(a.file, text(a.file) + '\nOutside.\n');
  fs.utimesSync(a.file, new Date(), new Date(Date.now() + 5000));
  assert.equal((await refused('/api/agent/save', edit(a), 409)).conflict, true);
  assert.ok(text(a.file).includes('Outside.'));
  await refused('/api/agent/raw', { id: a.id, text: a.raw, mtime: a.mtime }, 409);
  await post('/api/agent/save', edit(a, { force: true }));
  assert.ok(!text(a.file).includes('Outside.'));
  const now = await get('/api/agent?id=' + a.id);
  await refused('/api/agent/raw', { id: a.id, text: 'no settings', mtime: now.mtime });
  const raw = await post('/api/agent/raw', { id: a.id, text: now.raw + '\nRaw.\n', mtime: now.mtime });
  assert.ok(raw.body.endsWith('Raw.'));
});

test('pause, wake, copy, move, delete and restore', async () => {
  let a = await agent('deep');
  const { id } = await post('/api/agent/pause', { id: a.id, paused: true });
  assert.ok(fs.existsSync(path.join(A, '.claude', 'agents-paused', 'team', 'deep.md')) && !fs.existsSync(a.file));
  assert.equal((await agent('deep')).paused, true);
  await refused('/api/agent/launch', { id });
  await post('/api/agent/pause', { id, paused: false });
  assert.ok(fs.existsSync(a.file));

  const bee = await scopeId('Bee');
  const copy = await post('/api/agent/copy', { id: a.id, scope: bee });
  assert.equal(copy.name, 'deep');
  const twin = await post('/api/agent/copy', { id: a.id, scope: a.scope });
  assert.equal(twin.name, 'deep-2');
  await refused('/api/agent/copy', { id: a.id, scope: bee, move: true });
  const bin = (await state()).trash.length;
  await post('/api/agent/copy', { id: twin.id, scope: bee, move: true });
  assert.ok(!(await agent('deep-2', a.scope)) && (await agent('deep-2', bee)));
  assert.equal((await state()).trash.length, bin, 'moving is not deleting');

  a = await agent('deep', bee);
  const { trash } = await post('/api/agent/delete', { id: a.id });
  assert.ok(!(await agent('deep', bee)));
  assert.equal((await state()).trash[0].title, 'deep');
  await post('/api/restore', { id: trash });
  assert.ok(await agent('deep', bee));
  await refused('/api/restore', { id: trash }, 404);
  assert.equal((await post('/api/agent/launch', { id: a.id })).in, B);
  await refused('/api/agent/launch', { id: (await agent('effects')).id, project: USER + '\\Projects' });
});

test('notes: save, move, pin, delete and restore', async () => {
  let n = await post('/api/note/save', { topic: 'VFX', title: 'Glow: a/b?', tags: ['#vfx', 'glow'], body: 'Text' });
  assert.equal(path.basename(n.file), 'Glow a b.md');
  assert.deepEqual([n.title, n.tags, n.body], ['Glow: a/b?', ['vfx', 'glow'], 'Text']);
  await refused('/api/note/save', { topic: 'VFX', title: ' ', body: '' });
  await refused('/api/note/save', { topic: '..\\..', title: 'x', body: '' }, 404);
  await post('/api/note/pin', { id: n.id, on: true });
  n = await get('/api/note?id=' + n.id);
  assert.equal(n.pinned, true);
  const old = n.file;
  n = await post('/api/note/save', { ...n, topic: 'UI', body: 'Moved' });
  assert.ok(!fs.existsSync(old) && n.topic === 'UI' && n.body === 'Moved' && n.pinned);
  fs.utimesSync(n.file, new Date(), new Date(Date.now() + 9000));
  await refused('/api/note/save', { ...n, body: 'x' }, 409);
  const { trash } = await post('/api/note/delete', { id: n.id });
  await post('/api/restore', { id: trash });
  assert.ok((await state()).notes.some((x) => x.title === 'Glow: a/b?'));
});

test('topics: create, rename, refuse bad ones, delete only when empty', async () => {
  await post('/api/topic/save', { name: 'Quests', about: 'Goals', icon: 'flag', color: 'green', tags: ['Quest'] });
  await refused('/api/topic/save', { name: 'quests' });
  await refused('/api/topic/save', { name: '///' });
  await post('/api/note/save', { topic: 'Quests', title: 'One', body: 'a' });
  await post('/api/topic/save', { old: 'Quests', name: 'Missions', color: 'nope', icon: '<b>' });
  const s = await state();
  const t = s.topics.find((x) => x.name === 'Missions');
  assert.deepEqual([t.color, t.icon], ['yellow', 'book']);
  assert.ok(!s.topics.some((x) => x.name === 'Quests') && s.notes.some((n) => n.topic === 'Missions'));
  await refused('/api/topic/delete', { name: 'Missions' });
  await post('/api/note/delete', { id: s.notes.find((n) => n.topic === 'Missions').id });
  await post('/api/topic/delete', { name: 'Missions' });
  assert.ok(!(await state()).topics.some((x) => x.name === 'Missions'));
});

test('library: index, topic match, search and pictures', async () => {
  let lib;
  for (let i = 0; i < 50; i++) { lib = (await state()).libraries[0]; if (lib.status === 'ready') break; await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(lib.count, 2, 'hidden folders are left out');
  assert.deepEqual((await get(`/api/library?lib=${lib.id}&topic=VFX`)).map((n) => n.title), ['Beams']);
  assert.equal((await get(`/api/library/note?lib=${lib.id}&id=beams`)).title, 'Beams');
  const hits = await get('/api/search?q=ZIGZAG');
  assert.deepEqual(hits.map((h) => h.kind).sort(), ['library', 'note']);
  assert.deepEqual(await get('/api/search?q='), []);
  const pic = await call('GET', `/api/library/asset?lib=${lib.id}&name=${encodeURIComponent('Pic One.PNG')}`);
  assert.equal(String(pic.data), 'PNGDATA');
  assert.equal((await call('GET', `/api/library/asset?lib=${lib.id}&name=${encodeURIComponent('../../secret.txt')}`)).status, 404);
  await refused('/api/library/add', { path: ROOT });
  await post('/api/library/remove', { id: lib.id });
  assert.equal((await state()).libraries.length, 0);
});

test('only Hive\'s own page may talk to it', async () => {
  assert.equal((await call('GET', '/api/state', undefined, { host: 'evil.example' })).status, 403);
  assert.equal((await call('GET', '/api/state', undefined, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await call('POST', '/api/look', { theme: 'x' }, { 'x-hive': '' })).status, 403);
  assert.equal((await call('OPTIONS', '/api/look')).status, 405);
  for (const p of ['/..%5c..%5cserver.js', '/%2e%2e/%2e%2e/server.js', '/..%2fserver.js', '/..%5c..%5cpackage.json', '/%00', '/%E0%A4%A']) assert.notEqual((await call('GET', p)).status, 200, p);
  assert.equal((await call('GET', '/api/agent?id=' + encodeURIComponent('../../x'))).status, 404);
  const r = await call('GET', '/api/ping');
  assert.equal(r.data.app, 'hive');
  assert.match(r.headers['content-security-policy'], /default-src 'self'/);
});

test('files are kept by the browser under the address of this version, and an unchanged state is not sent again', async () => {
  const raw = (u, headers = {}) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: u, headers }, (r) => { let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => ok({ status: r.statusCode, head: r.headers, body: s })); }).on('error', no));
  const page = await raw('/'), at = /src="(\/v\/[0-9a-f]{16})\/js\/app\.js"/.exec(page.body)[1];
  assert.equal(page.head['cache-control'], 'no-store'); assert.ok(!/(href|src)="\/(js|css|fonts)\//.test(page.body));
  const file = await raw(at + '/js/core.js'); assert.match(file.head['cache-control'], /immutable/); assert.equal(file.body, text(path.join(__dirname, '../public/js/core.js')));
  const other = await raw('/v/0123456789abcdef/js/core.js'); assert.equal(other.status, 200); assert.equal(other.head['cache-control'], 'no-store'); // never kept under the address of another version
  for (const u of [at + '/../server.js', at + '/%2e%2e/server.js', at + '/..%5cserver.js']) assert.equal((await raw(u)).status, 404, u);
  const pic = await raw('/img/mark.png'); assert.equal((await raw('/img/mark.png', { 'if-none-match': pic.head.etag })).status, 304);
  const one = await raw('/api/state'); assert.equal(one.head['cache-control'], 'no-store');
  const same = await raw('/api/state', { 'if-none-match': one.head.etag }); assert.equal(same.status, 304); assert.equal(same.body, '');
  // A note that another program changes shows at once, also when it stays just as long.
  const n = await post('/api/note/save', { topic: one.body && JSON.parse(one.body).topics[0].name, title: 'Kept', tags: [], body: 'aaaa' }), was = text(n.file);
  for (const word of ['bbbb', 'cccc', 'dddd']) { fs.writeFileSync(n.file, was.replace('aaaa', word)); const now = await raw('/api/state', { 'if-none-match': one.head.etag }); assert.equal(now.status, 200); assert.equal(JSON.parse(now.body).notes.find((x) => x.id === n.id).excerpt, word); }
  await post('/api/note/delete', { id: n.id });
});

test('look settings are checked and can be reset', async () => {
  const look = await post('/api/look', { theme: 'lava', accent: 'red;}', corners: 'wavy', textSize: 99, nav: ['home'], hidden: ['customize', 'projects', 'x'] });
  assert.deepEqual([look.theme, look.accent, look.corners, look.textSize, look.nav.length, look.hidden], ['lava', '', 'soft', 20, 11, ['projects']]);
  assert.equal((await post('/api/look', { accent: '#12abEF' })).accent, '#12abEF');
  assert.equal((await post('/api/look', { reset: true })).theme, 'hive');
});

test('the skill switch only touches what Hive made', async () => {
  const dir = path.join(USER, '.claude', 'skills', 'hive-memory');
  await post('/api/skill', { on: true });
  assert.equal((await state()).skill, true);
  assert.ok(text(path.join(dir, 'SKILL.md')).includes(path.join(HOME, 'memory')));
  await post('/api/skill', { on: false });
  assert.ok(!fs.existsSync(dir));
  put(path.join(dir, 'SKILL.md'), 'mine');
  await refused('/api/skill', { on: true });
  await post('/api/skill', { on: false });
  assert.equal(text(path.join(dir, 'SKILL.md')), 'mine');
});

test('changes made outside show up live', async () => {
  const got = new Promise((ok, no) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/events?w=one' }, (res) => res.on('data', (d) => { if (String(d).includes('data: changed')) { req.destroy(); ok(); } }));
    req.on('error', () => {});
    setTimeout(() => no(new Error('no live update')), 4000).unref();
  });
  await new Promise((r) => setTimeout(r, 400));
  // A window may say that nobody sees it. One Hive does not know changes nothing.
  for (const b of [{ w: 'one', hidden: true }, { w: 'two', hidden: true }, { w: 5 }]) await post('/api/window', b);
  put(path.join(B, '.claude', 'agents', 'late.md'), '---\nname: late\ndescription: x\n---\n');
  await got;
  assert.ok(await agent('late'));
});

test('copies of real agents survive a save unchanged', { skip: !process.env.HIVE_REAL_COPY }, async () => {
  const dir = path.join(B, '.claude', 'agents');
  for (const f of fs.readdirSync(process.env.HIVE_REAL_COPY)) fs.copyFileSync(path.join(process.env.HIVE_REAL_COPY, f), path.join(dir, f));
  let seen = 0;
  for (const f of fs.readdirSync(process.env.HIVE_REAL_COPY)) {
    const meta = (await state()).agents.find((a) => a.file === path.join(dir, f));
    assert.deepEqual(meta.problems, []);
    const a = await get('/api/agent?id=' + meta.id);
    const before = text(a.file);
    await post('/api/agent/save', edit(a));
    assert.equal(text(a.file).replace(/\r\n/g, '\n').trim(), before.replace(/\r\n/g, '\n').trim(), f);
    seen++;
  }
  assert.ok(seen > 0);
});
