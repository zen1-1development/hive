'use strict';
// Everything real at once: chat, agents, Studio client, undo, library, tasks and costs. Only the AI and Studio itself are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(process.env.HIVE_TEST_ROOT || os.tmpdir(), 'hive-together-'));
const FILE = path.join(ROOT, 'fake.json'), GAME = path.join(ROOT, 'Tower Run');
Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hive'), HIVE_DRY: '1', HIVE_STUDIO_FAKE: path.join(__dirname, 'fake-studio.js'), FAKE_STUDIO: FILE });
fs.mkdirSync(GAME, { recursive: true }); fs.mkdirSync(path.join(ROOT, 'Hive', 'memory'), { recursive: true });
const fake = require('./fake-ai');
const S = require('../lib/store');
const settings = require('../lib/settings');
const connections = require('../lib/connections');
const agents = require('../lib/agents');
const studio = require('../lib/studio');
const chat = require('../lib/chat');
const changes = require('../lib/changes');
const knowledge = require('../lib/knowledge');
const memory = require('../lib/memory');
const usage = require('../lib/usage');
const { GET, POST } = chat.routes;

const PLACE = { id: 'aaa', name: 'Tower Run (placeId: 123)', placeId: 123 };
const OLD = 'local a = 1\nreturn a\n';
const script = () => JSON.parse(fs.readFileSync(FILE, 'utf8')).scripts['ServerScriptService.Main'];
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn) => { for (const end = Date.now() + 10000; ;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('waited too long for ' + fn); await nap(10); } };
const look = (id) => GET['/api/chat']({ id });
let ai, game, agent;
const start = async (text) => { const { id } = POST['/api/chat/new']({ agent, project: game }); await POST['/api/chat/send']({ id, text }); return id; };
const asked = (id) => until(() => look(id).items.find((i) => i.state === 'waiting') || (!look(id).running && assert.fail('no question came: ' + JSON.stringify(look(id).items.map((i) => [i.kind, i.label || i.text])))));
const done = (id) => until(() => !look(id).running && look(id));

test.before(async () => {
  fs.writeFileSync(FILE, JSON.stringify({ studios: [PLACE], scripts: { 'ServerScriptService.Main': OLD } }));
  ai = await fake.start();
  const c = await connections.save({ kind: 'claude', baseUrl: ai.claude.url, key: 'sk-hive-test-Zq83kfPw0aLmXv71' });
  settings.addProject(GAME, 'Tower Run');
  game = S.hash(GAME);
  const lib = await knowledge.routes.POST['/api/knowledge/new']({ name: 'Rules' });
  const lid = settings.get().libraries.find((l) => l.name === 'Rules').id;
  assert.ok(lib);
  await knowledge.routes.POST['/api/knowledge/add/text']({ library: lid, title: 'Coin rules', text: 'A coin is worth exactly seven points in Tower Run.' });
  await until(() => memory.search('seven points').length);
  const made = agents.save({ name: 'scripter', scope: 'global', description: 'Writes', body: 'You write.', ai: c.id, team: [], topics: [], libraries: [lid], studio: 'work' });
  agent = made.id || made;
  await studio.refresh();
});
test.after(async () => { studio.close(); await ai.close(); await nap(200); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('an agent finds what was added to its library, changes a script after a yes, and the change can be undone', async () => {
  let found = '';
  ai.use((q) => {
    if (q.steps === 0) return { calls: [{ name: 'search_notes', input: { words: 'seven points' } }] };
    if (q.steps === 1) { found = q.results.at(-1).text; return { calls: [{ name: 'multi_edit', input: { studio_id: 'aaa', datamodel_type: 'Edit', file_path: 'game.ServerScriptService.Main', hive_purpose: 'Makes a coin worth seven', edits: [{ old_string: 'a = 1', new_string: 'a = 7' }] } }] }; }
    return { say: 'Done.' };
  });
  const id = await start('Set the coin value from my rules');
  const q = await asked(id);
  assert.match(found, /Coin rules/);
  assert.equal(script(), OLD, 'nothing changes before the yes');
  assert.equal(changes.state().total, 0);
  POST['/api/chat/answer']({ id, item: q.id, allow: 'once' });
  const c = await done(id);
  assert.ok(!ai.wrong, ai.wrong);
  assert.equal(script(), OLD.replace('a = 1', 'a = 7'));
  const [x] = changes.routes.GET['/api/changes']({ game });
  assert.deepEqual([x.chat, x.agent, x.why, x.kept, x.plus, x.minus, x.place.name], [id, 'scripter', 'Makes a coin worth seven', true, 1, 1, 'Tower Run']);
  assert.ok(c.usage.cost > 0 && c.usage.known);
  assert.ok(Math.abs(usage.state().month.cost - c.usage.cost) < 1e-9);
  assert.deepEqual(await changes.routes.POST['/api/changes/restore']({ id: x.id }), { done: true });
  assert.equal(script(), OLD);
});

test('a no changes nothing, and code that writes a script is stopped before anybody is asked', async () => {
  const before = changes.state().total;
  ai.use((q) => (q.steps === 0 ? { calls: [{ name: 'multi_edit', input: { studio_id: 'aaa', datamodel_type: 'Edit', file_path: 'game.ServerScriptService.Main', edits: [{ old_string: 'a = 1', new_string: 'a = 9' }] } }] } : { say: 'All right.' }));
  let id = await start('Try');
  const q = await asked(id);
  POST['/api/chat/answer']({ id, item: q.id, allow: 'no' });
  await done(id);
  assert.equal(script(), OLD);
  assert.equal(changes.state().total, before);

  let told = '';
  ai.use((q2) => { if (q2.steps === 0) return { calls: [{ name: 'execute_luau', input: { studio_id: 'aaa', datamodel_type: 'Edit', code: 'game.ServerScriptService.Main.Source = "x"' } }] }; told = q2.results.at(-1).text; return { say: 'I will use the other tool.' }; });
  id = await start('Again');
  const c = await done(id);
  assert.match(told, /multi_edit/);
  assert.ok(!c.items.some((i) => i.kind === 'ask'));
  assert.equal(script(), OLD);
});
