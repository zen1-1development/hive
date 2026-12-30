'use strict';
// Undo for script changes, the to-do list, and backup and restore.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');

const ROOT = fs.mkdtempSync(path.join(process.env.HIVE_TEST_ROOT || os.tmpdir(), 'hive-essentials-'));
const FILE = path.join(ROOT, 'fake.json');
const GAME = path.join(ROOT, 'Tower Run'), OTHER = path.join(ROOT, 'Ice World');
Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hive'), HIVE_DRY: '1', HIVE_STUDIO_FAKE: path.join(__dirname, 'fake-studio.js'), FAKE_STUDIO: FILE });
for (const d of [GAME, OTHER, path.join(ROOT, 'Hive', 'memory', 'VFX'), path.join(ROOT, 'user', '.claude', 'agents')]) fs.mkdirSync(d, { recursive: true });
const S = require('../lib/store');
const settings = require('../lib/settings');
const studio = require('../lib/studio');
const changes = require('../lib/changes');
const tasks = require('../lib/tasks');
const backup = require('../lib/backup');
const Z = require('../lib/zip');
const usage = require('../lib/usage');
const agents = require('../lib/agents');

const PLACE = { id: 'aaa', name: 'Tower Run (placeId: 123)', placeId: 123 };
const fake = (v) => fs.writeFileSync(FILE, JSON.stringify({ studios: [PLACE], ...v }));
const script = (k = 'ServerScriptService.Main') => JSON.parse(fs.readFileSync(FILE, 'utf8')).scripts[k];
const edit = (from, to, by, file = 'game.ServerScriptService.Main') => studio.call('multi_edit', { studio_id: 'aaa', datamodel_type: 'Edit', file_path: file, edits: [{ old_string: from, new_string: to }] }, undefined, undefined, by);
const G = (r) => changes.routes.GET[r], P = (r) => changes.routes.POST[r];
const OLD = 'local a = 1\n\tprint("é → 1→2")\nreturn a\n';

test.before(async () => { fake({ scripts: {} }); settings.addProject(GAME, 'Tower Run'); settings.addProject(OTHER, 'Ice World'); await studio.refresh(); });
test.after(async () => { studio.close(); await new Promise((ok) => setTimeout(ok, 200)); fs.rmSync(ROOT, { recursive: true, force: true }); });

/* ---------- undo ---------- */
test('a script change is kept, shown line by line, and can be put back exactly', async () => {
  fake({ scripts: { 'ServerScriptService.Main': OLD } });
  const by = { chat: 'c1', title: 'Fix it', agent: 'scripter', game: S.hash(GAME), why: 'Makes a two' };
  assert.equal((await edit('a = 1', 'a = 2', by)).error, false);
  const [c] = G('/api/changes')({ game: S.hash(GAME) });
  assert.deepEqual([c.agent, c.chat, c.why, c.plus, c.minus, c.kept, c.created, c.place.name], ['scripter', 'c1', 'Makes a two', 1, 1, true, false, 'Tower Run']);
  const one = G('/api/changes/one')({ id: c.id });
  assert.deepEqual(one.rows[0], ['-', 'local a = 1', 1, 0]);
  assert.deepEqual(one.rows[1], ['+', 'local a = 2', 0, 1]);
  assert.equal(one.before, OLD);
  assert.deepEqual(await P('/api/changes/restore')({ id: c.id }), { done: true });
  assert.equal(script(), OLD);
  const all = G('/api/changes')({});
  assert.deepEqual([all[0].agent, all[0].undo], ['You', c.id]);
  assert.equal(G('/api/changes/one')({ id: c.id }).later, 1);
  assert.deepEqual(await P('/api/changes/restore')({ id: c.id }), { already: true });
  await P('/api/changes/restore')({ id: all[0].id });
  assert.equal(script(), OLD.replace('a = 1', 'a = 2'), 'and an undo can be undone');
});

test('it asks before it throws away later work, and never guesses the place', async () => {
  fake({ scripts: { 'ServerScriptService.Main': OLD } });
  await edit('a = 1', 'a = 3');
  const id = G('/api/changes')({})[0].id;
  const mine = script() + '-- mine';
  fake({ scripts: { 'ServerScriptService.Main': mine } });
  await assert.rejects(P('/api/changes/restore')({ id }), (e) => e.status === 409 && e.extra.newer);
  assert.equal(script(), mine);
  await P('/api/changes/restore')({ id, force: true });
  assert.equal(script(), OLD);
  fake({ scripts: { 'ServerScriptService.Main': mine }, studios: [{ id: 'aaa', name: 'Other', placeId: 9 }] });
  await assert.rejects(P('/api/changes/restore')({ id, force: true }), /Open Tower Run/);
  fake({ scripts: { 'ServerScriptService.Main': mine }, studios: [PLACE, { ...PLACE, id: 'bbb' }] });
  await assert.rejects(P('/api/changes/restore')({ id, force: true }), /one window only/);
  assert.equal(script(), mine);
  fake({ scripts: {} });
  await studio.refresh();
  await assert.rejects(P('/api/changes/restore')({ id }), (e) => e.extra.gone === true);
});

test('new scripts, unreadable ones, failed edits and dropped connections are told apart', async () => {
  fake({ scripts: {} });
  await edit('', 'print("hi")', {}, 'game.Workspace.New');
  let [c] = G('/api/changes')({});
  assert.deepEqual([c.created, c.kept, c.plus], [true, false, 1]);
  await assert.rejects(P('/api/changes/restore')({ id: c.id }), /made this script/);
  const n = changes.state().total;
  fake({ scripts: { 'ServerScriptService.Main': OLD } });
  assert.equal((await edit('not there', 'x')).error, true);
  assert.equal(changes.state().total, n, 'an edit that failed is no change');
  fake({ scripts: { 'ServerScriptService.Main': OLD }, odd: true });
  await edit('a = 1', 'a = 4');
  [c] = G('/api/changes')({});
  assert.deepEqual([c.kept, c.created], [false, false]);
  await assert.rejects(P('/api/changes/restore')({ id: c.id }), /could not read/);
  fake({ scripts: { 'ServerScriptService.Main': OLD }, dieAfter: true });
  await assert.rejects(edit('a = 1', 'a = 5'), /Check in Studio/);
  [c] = G('/api/changes')({});
  assert.deepEqual([c.unsure, c.kept], [true, true]);
  assert.equal(G('/api/changes/one')({ id: c.id }).before, OLD, 'the old version is there also when nobody knows what happened');
});

test('code that writes a script goes through the tool that can be undone', async () => {
  for (const code of ['workspace.A.Source = "x"', 's.Source=[[a]]', 'x["Source"] = 1', 's . Source ..= "a"', 'game:GetService("ScriptEditorService"):UpdateSourceAsync(s, f)']) {
    assert.match(studio.refuse('execute_luau', { code }), /multi_edit/, code);
    await assert.rejects(studio.call('execute_luau', { code, studio_id: 'aaa' }), /multi_edit/);
  }
  for (const code of ['print(s.Source)', 'if s.Source == "" then end', 'part.SourceValue = 1', 'local Source = 1', '']) assert.equal(studio.refuse('execute_luau', { code }), '', code);
  assert.equal(studio.refuse('multi_edit', { code: 'a.Source = 1' }), '');
});

test('the comparison is right for any two texts', () => {
  const { diff, fold } = changes._;
  const text = (seed) => Array.from({ length: 60 }, (_, i) => 'line ' + ((i * seed) % 17)).join('\n');
  for (const [a, b] of [['', 'x'], ['x', ''], ['a\nb', 'b\na'], [text(3), text(5)], [text(7), text(7) + '\nend']]) {
    const r = diff(a, b);
    assert.equal(r.filter(([k]) => k !== '+').map(([, l]) => l).join('\n'), a);
    assert.equal(r.filter(([k]) => k !== '-').map(([, l]) => l).join('\n'), b);
  }
  const big = Array.from({ length: 100 }, (_, i) => 'l' + i), f = fold(diff(big.join('\n'), big.with(50, 'new').join('\n')));
  assert.deepEqual([f[0], f.at(-1), f.length], [['.', 47], ['.', 46], 10]);
  assert.deepEqual(f.find(([k]) => k === '+'), ['+', 'new', 0, 51]);
});

/* ---------- tasks ---------- */
test('tasks: add, move, clear and bring back', () => {
  const g = S.hash(GAME), { save } = { save: tasks.routes.POST['/api/tasks/save'] };
  const a = save({ game: g, title: '  Coins  do not\nsave ', text: 'After leaving' }), b = save({ game: g, title: 'Shop' });
  assert.equal(a.title, 'Coins do not save');
  assert.throws(() => save({ game: g, title: ' ' }), /what has to be done/);
  assert.throws(() => save({ game: 'nope', title: 'x' }), /not in Hive/);
  assert.throws(() => save({ id: a.id, state: 'x' }), /to do/);
  assert.throws(() => save({ id: 'gone', title: 'x' }), /not there/);
  save({ id: a.id, state: 'doing', chat: 'abc' }); save({ id: b.id, state: 'done' });
  assert.deepEqual(tasks.state()[g], { todo: 0, doing: 1, done: 1 });
  const { tasks: gone } = tasks.routes.POST['/api/tasks/sweep']({ game: g });
  assert.deepEqual(gone.map((t) => t.title), ['Shop']);
  tasks.routes.POST['/api/tasks/back']({ tasks: gone });
  tasks.reload();
  assert.deepEqual(tasks.routes.GET['/api/tasks']({ game: g }).map((t) => [t.title, t.state]), [['Coins do not save', 'doing'], ['Shop', 'done']]);
});

/* ---------- backup ---------- */
const make = backup.routes.POST['/api/backup/make'], restore = backup.routes.POST['/api/backup/restore'], look = backup.routes.GET['/api/backup/look'], list = backup.routes.GET['/api/backups'];
const home = (...p) => path.join(S.HOME, ...p);
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

test('a backup holds what you made and never a key, and brings it back', async () => {
  put(home('memory', '_topics.json'), '[]'); put(home('memory', 'VFX', 'Sparks.md'), 'old note'); put(home('library', 'Docs', 'a.md'), 'doc'); put(home('library', 'Docs', '.files', 'a.pdf'), 'raw'); put(home('thumbnails', 'one.png'), Buffer.from([1, 2, 3]));
  put(home('data', 'connections.json'), '[{"id":"zzz","secret":"SECRETBLOB"}]'); put(home('data', 'chats', 'x.json'), 'CHATTEXT'); put(home('data', 'door.txt'), 'DOORKEY');
  settings.get().libraries.push({ id: 'lib1', name: 'Docs', path: home('library', 'Docs'), own: true }); settings.save();
  const agent = agents.save({ name: 'builder', scope: 'global', description: 'Builds', body: 'Build it.', ai: '', team: [], topics: [], libraries: [] });
  const own = path.join(GAME, '.claude', 'agents', 'gamer.md');
  put(own, '---\nname: gamer\ndescription: Plays\nhooks:\n  x: y\n---\n\nPlay.');
  const b = await make();
  assert.deepEqual([b.n.agents, b.n.memory, b.n.library, b.n.thumbnails, b.n.tasks, b.missed], [2, 1, 1, 1, 2, []]);
  const z = Z.open(home('backups', b.name)), all = z.names.map((n) => z.read(n).toString('latin1')).join('\n');
  assert.ok(z.names.includes('library/Docs/.files/a.pdf'));
  z.close();
  for (const s of ['SECRETBLOB', 'CHATTEXT', 'DOORKEY']) assert.ok(!all.includes(s), s);
  const v = await look({ name: b.name });
  assert.deepEqual([v.runs, v.lost], [['gamer'], []]);

  put(home('memory', 'VFX', 'Sparks.md'), 'changed'); put(home('memory', 'VFX', 'Later.md'), 'made later'); fs.rmSync(home('library'), { recursive: true }); fs.rmSync(own);
  settings.get().libraries = []; settings.save();
  const extra = tasks.routes.POST['/api/tasks/save']({ game: 'global', title: 'Made later' });
  const r = await restore({ name: b.name });
  assert.deepEqual(r.failed, []);
  assert.equal(fs.readFileSync(home('memory', 'VFX', 'Sparks.md'), 'utf8'), 'old note');
  assert.equal(fs.readFileSync(home('memory', 'VFX', 'Later.md'), 'utf8'), 'made later', 'what came later stays');
  assert.equal(fs.readFileSync(home('library', 'Docs', '.files', 'a.pdf'), 'utf8'), 'raw');
  assert.ok(fs.existsSync(own));
  assert.deepEqual(settings.get().libraries.map((l) => [l.id, l.path, l.own]), [['lib1', home('library', 'Docs'), true]]);
  assert.ok(tasks.routes.GET['/api/tasks']({}).some((t) => t.id === extra.id));
  assert.ok(agent.id || agent);
  assert.notEqual(r.before, b.name);
  assert.ok(list().some((x) => x.name === b.name), 'the backup that was used is still there');
  await restore({ name: r.before });
  assert.equal(fs.readFileSync(home('memory', 'VFX', 'Sparks.md'), 'utf8'), 'changed', 'and the way back works');
});

test('on another PC: games are found by name, missing ones are told', async () => {
  const name = 'Other PC.zip', z = Z.create(home('backups', name)), far = 'Q:\\Games\\Tower Run', lost = 'Q:\\Games\\Gone';
  z.add('hive-backup.json', JSON.stringify({ app: 'hive', kind: 'backup', v: 1, made: 1, home: 'Q:\\Users\\old\\Hive', scopes: [{ id: 'global', name: 'Every game', path: null }, { id: S.hash(far), name: 'Tower Run', path: far }, { id: S.hash(lost), name: 'Gone', path: lost }], n: {} }));
  z.add(`agents/${S.hash(far)}/agents/mover.md`, '---\nname: mover\ndescription: M\n---\n\nRead Q:\\Users\\old\\Hive\\memory first.');
  z.add(`agents/${S.hash(lost)}/agents/lost.md`, '---\nname: lost\ndescription: L\n---\n\nL');
  z.add('settings.json', JSON.stringify({ look: { theme: 'lava', accent: 'url(x)' }, projects: [{ path: far, name: 'Tower Run' }, { path: lost, name: 'Gone' }], icons: { [`${S.hash(far)}/mover`]: 'coin' }, crew: { [`${S.hash(far)}/mover`]: { ai: 'notme', aiModel: 'big', team: [], studio: 'look' } }, libraries: [{ id: 'evil1', name: 'E', own: true, dir: 'library/../../x' }] }));
  z.end();
  assert.deepEqual((await look({ name })).lost, [{ name: 'Gone', path: lost, agents: 1 }]);
  const games = settings.get().projects.length;
  await restore({ name });
  assert.equal(settings.get().projects.length, games);
  assert.match(fs.readFileSync(path.join(GAME, '.claude', 'agents', 'mover.md'), 'utf8'), new RegExp('Read ' + S.HOME.replace(/\\/g, '\\\\')));
  const key = `${S.hash(GAME)}/mover`;
  assert.deepEqual([settings.get().icons[key], settings.get().crew[key].ai, settings.get().crew[key].aiModel, settings.get().crew[key].studio], ['coin', '', '', 'look']);
  assert.deepEqual([settings.get().look.theme, settings.get().look.accent], ['lava', '']);
  assert.ok(!settings.get().libraries.some((l) => l.id === 'evil1'));
});

test('restoring keeps bytes, newer topics and the libraries of agents', async () => {
  const cafe = path.join(S.USER, '.claude', 'agents', 'cafe.md'), raw = Buffer.from('---\nname: cafe\ndescription: Caf\xe9\n---\n\nMa\xf1ana', 'latin1');
  put(cafe, raw);
  put(home('memory', '_topics.json'), JSON.stringify({ VFX: { about: 'old', color: 'red', tags: [] } }));
  const lib = settings.get().libraries.find((l) => l.own), reader = agents.save({ name: 'reader', scope: 'global', description: 'R', body: 'Read.', ai: '', team: [], topics: [], libraries: [lib.id] });
  usage.set({ limit: 3, mode: 'saver' });
  const b = await make();
  assert.deepEqual(b.missed, []);
  usage.set({ limit: 7, mode: 'best' });
  put(home('memory', '_topics.json'), JSON.stringify({ VFX: { about: 'new', color: 'blue', tags: [] }, Later: { about: 'mine', color: 'pink', tags: ['x'] } }));
  put(cafe, 'gone');
  // This PC has a library in that folder already, with another number.
  settings.get().libraries = settings.get().libraries.map((l) => (l.id === lib.id ? { ...l, id: 'otherid1' } : l)); settings.save();
  await restore({ name: b.name });
  assert.deepEqual([usage.state().limit, usage.state().mode], [3, 'saver'], 'the monthly limit comes back too');
  assert.ok(fs.readFileSync(cafe).equals(raw), 'an old text encoding stays as it was');
  const t = JSON.parse(fs.readFileSync(home('memory', '_topics.json'), 'utf8'));
  assert.deepEqual([t.VFX.about, t.Later.about, t.Later.tags], ['old', 'mine', ['x']]);
  assert.deepEqual(agents.one(reader.id || reader).libraries, ['otherid1']);
  assert.equal(settings.get().libraries.filter((l) => l.path.toLowerCase() === lib.path.toLowerCase()).length, 1);
});

test('the warning about programs sees every way to write it, and other computers are never asked', async () => {
  const S2 = require('../lib/store'), was = S2.isDir, seen = [];
  const z = Z.create(home('backups', 'Runs.zip')), far = '\\\\far.example\\games\\X';
  z.add('hive-backup.json', JSON.stringify({ app: 'hive', kind: 'backup', v: 1, made: 1, scopes: [{ id: 'global', name: 'x', path: null }, { id: S.hash(far), name: 'X', path: far }], n: {} }));
  ['---\nname: a\nhooks:\n  x: y\n---\n', '--- \nname: b\nhooks:\n  x: y\n---\n', '---\n"hooks": {}\n---\n', '\uFEFF---\r\nmcpServers : {}\r\n---\r\n', "---\n'permissionMode': bypass\n---\n", '---\nname: ok\ndescription: hooks\n---\n\nhooks: are fine here\n'].forEach((t, i) => z.add(`agents/global/agents/a${i}.md`, t));
  z.add(`agents/${S.hash(far)}/agents/far.md`, 'x');
  z.end();
  S2.isDir = (p) => { seen.push(String(p)); return was(p); };
  try { const v = await look({ name: 'Runs.zip' }); assert.deepEqual(v.runs, ['a0', 'a1', 'a2', 'a3', 'a4']); assert.equal(v.lost.length, 1); } finally { S2.isDir = was; }
  assert.ok(!seen.some((p) => p.startsWith('\\\\')), seen.join());
  fs.rmSync(home('backups', 'Runs.zip'));
});

test('a file that could never be read back is told, not hidden', async () => {
  const big = home('memory', 'big.md'), fd = fs.openSync(big, 'w'); fs.ftruncateSync(fd, Z.FILE + 1); fs.closeSync(fd);
  const b = await make();
  fs.rmSync(big);
  assert.deepEqual(b.missed, ['memory/big.md']);
  await restore({ name: b.name });
});

test('a damaged or hostile backup changes nothing it should not', async () => {
  const head = JSON.stringify({ app: 'hive', kind: 'backup', v: 1, made: 1, scopes: [{ id: 'global', name: 'x', path: null }], n: {} });
  const z = Z.create(home('backups', 'Evil.zip'));
  z.add('hive-backup.json', head);
  for (const n of ['memory/../../escaped.txt', 'memory/..\\..\\escaped.txt', 'memory/C:/escaped.txt', '../escaped.txt', '/escaped.txt', 'memory/con.md', 'memory/a:b.md', 'data/door.txt', 'data/connections.json', 'app/server.js', 'agents/global/other/escaped.md', 'agents/global/agents/escaped.exe', 'agents/nowhere/agents/escaped.md', 'memory/fine.md']) z.add(n, 'bad');
  z.end();
  await restore({ name: 'Evil.zip' });
  assert.equal(fs.readFileSync(home('memory', 'fine.md'), 'utf8'), 'bad');
  assert.equal(fs.readFileSync(home('data', 'door.txt'), 'utf8'), 'DOORKEY');
  assert.match(fs.readFileSync(home('data', 'connections.json'), 'utf8'), /SECRETBLOB/);
  const found = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => /escaped|server\.js/.test(f));
  assert.deepEqual(found(ROOT), []);

  const good = (await make()).name, bytes = fs.readFileSync(home('backups', good));
  put(home('memory', 'fine.md'), 'mine');
  // A changed byte is noticed, or it was in a part that says nothing about the files (such as the time in a header).
  const all = (file) => { const z = Z.open(file); try { return JSON.stringify(z.names.map((n) => [n, z.read(n).toString('base64')])); } finally { z.close(); } };
  const right = all(home('backups', good)), one = path.join(ROOT, 'one.zip');
  let noticed = 0, tried = 0;
  for (let at = 0; at < bytes.length; at += Math.max(1, Math.floor(bytes.length / 400))) {
    const b = Buffer.from(bytes); b[at] ^= 0xff; fs.writeFileSync(one, b); tried++;
    let got; try { got = all(one); } catch (e) { assert.match(e.message, /damaged/, 'byte ' + at); noticed++; continue; }
    if (got !== right) { const names = (s) => JSON.parse(s).map((x) => x[1]).join(); assert.equal(names(got), names(right), 'byte ' + at + ' changed a file and nobody noticed'); }
  }
  assert.ok(noticed > tried / 3, `${noticed} of ${tried}`);
  const half = Buffer.from(bytes); half[30 + bytes.readUInt16LE(26) + 2] ^= 0xff; // inside the first file
  for (const [n, b] of [['Cut.zip', bytes.subarray(0, bytes.length - 40)], ['Flip.zip', half], ['Text.zip', Buffer.from('hello there, this is no zip file')], ['Empty.zip', Buffer.alloc(0)]]) {
    fs.writeFileSync(home('backups', n), b);
    await assert.rejects(restore({ name: n }), /damaged|not a backup/, n);
  }
  assert.equal(fs.readFileSync(home('memory', 'fine.md'), 'utf8'), 'mine');
  for (const n of ['..\\x.zip', '../x.zip', 'C:\\x.zip', 'nope.zip', '', null]) await assert.rejects(restore({ name: n }), /not there/);
  assert.ok(list().every((b) => b.name.endsWith('.zip')) && !fs.readdirSync(home('backups')).some((f) => f.endsWith('.part')));
});

test('a backup from another PC comes in as a file, anything else is refused', async () => {
  const send = (buf) => backup.raw['/api/backup/upload'](Readable.from([buf]));
  const good = fs.readFileSync(home('backups', list().find((b) => b.name.startsWith('Hive backup')).name));
  assert.match((await send(good)).name, /^Added backup/);
  await send(good);
  const n = list().length;
  await assert.rejects(send(Buffer.from('not a zip at all, sorry about that')), /damaged/);
  const z = Z.create(path.join(ROOT, 'plain.zip')); z.add('a.txt', 'x'); z.end();
  await assert.rejects(send(fs.readFileSync(path.join(ROOT, 'plain.zip'))), /not a backup/);
  assert.equal(list().length, n);
});
