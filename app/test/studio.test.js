'use strict';
// The Studio client against a made-up MCP server. The real Studio is never started here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(process.env.HIVE_TEST_ROOT || os.tmpdir(), 'hive-studio-'));
const FILE = path.join(ROOT, 'fake.json');
Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hive'), HIVE_DRY: '1', HIVE_STUDIO_FAKE: path.join(__dirname, 'fake-studio.js'), FAKE_STUDIO: FILE });
const studio = require('../lib/studio');
const { cfg } = studio._;
const GAME = { id: 'aaa', name: 'Tower Run (placeId: 123)', placeId: 123 };
const fake = (v) => fs.writeFileSync(FILE, JSON.stringify(v));
const log = () => fs.readFileSync(FILE + '.log', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (fn) => { for (let i = 0; i < 80; i++) { if (fn()) return; await wait(50); } assert.fail('took too long'); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test.beforeEach(() => { fake({ studios: [GAME] }); cfg.settle = 6000; cfg.idle = 60000; });
test.after(async () => { studio.close(); await wait(200); fs.rmSync(ROOT, { recursive: true, force: true }); });

test('state is cheap and starts nothing', () => {
  assert.deepEqual(studio.state(), { installed: true, on: false, places: [], problem: '', checked: 0 });
  assert.ok(!fs.existsSync(FILE + '.log'));
});

test('refresh finds the open places and reads every page of tools', async () => {
  const s = await studio.refresh();
  assert.equal(s.on, true);
  assert.deepEqual(s.places, [{ id: 'aaa', name: 'Tower Run', placeId: '123' }]);
  const work = await studio.tools('work');
  assert.ok(work.some((t) => t.name === 'brand_new_tool'), 'the last page counts too');
  assert.deepEqual(Object.keys(work[0]).sort(), ['description', 'input_schema', 'name', 'safe']);
});

test('tools are sorted, unknown ones count as changing, forbidden ones are never offered', async () => {
  const work = await studio.tools('work'), look = await studio.tools('look');
  assert.deepEqual(look.map((t) => t.name).sort(), ['get_studio_state', 'list_roblox_studios', 'screen_capture', 'script_read']);
  assert.equal(work.find((t) => t.name === 'brand_new_tool').safe, false);
  assert.equal(work.find((t) => t.name === 'search_asset').safe, false);
  for (const n of ['subagent', 'open_cloud_invoke', 'request_permission_change', 'submit_feedback', 'create_skill', 'edit_skill']) {
    assert.ok(!work.some((t) => t.name === n), n);
    await assert.rejects(studio.call(n, {}), /does not let/);
  }
  assert.ok(studio.always('save_place') && studio.always('insert_asset') && !studio.always('multi_edit'));
  await assert.rejects(studio.call('no_such_tool', {}), /no tool called/);
});

test('answers come back as text, pictures and errors', async () => {
  assert.deepEqual(await studio.call('screen_capture', {}), { text: 'shot', images: [{ mime: 'image/png', data: 'QUJD' }], error: false });
  assert.deepEqual(await studio.call('get_studio_state', {}), { text: 'Studio is gone — sorry', images: [], error: true });
  assert.equal((await studio.call('script_read', { a: 'é' })).text, 'script_read {"a":"é"}');
  const l = log();
  assert.equal(l.find((x) => x.id === 'form').error, -32601, 'forms from the server are refused');
  assert.ok(l.some((x) => x.id === 'hello' && !x.error), 'a ping is answered');
});

test('changes run one at a time, looking does not wait', async () => {
  const jobs = ['x', 'y', 'z'].map((tag) => studio.call('execute_luau', { slow: 60, tag }));
  assert.ok((await studio.call('script_read', {})).text);
  assert.ok(!log().some((x) => x.finish === 'z'), 'reading did not wait for the changes');
  await Promise.all(jobs);
  assert.ok(log().filter((x) => x.begin).every((x) => x.together === 1));
});

test('stopping cancels the call and the ones that wait', async () => {
  const c = new AbortController();
  const first = studio.call('execute_luau', { slow: 5000, tag: 'long' }, c.signal), second = studio.call('multi_edit', { slow: 10, tag: 'never' }, c.signal);
  setTimeout(() => c.abort(), 120);
  await assert.rejects(first, { name: 'AbortError' });
  await assert.rejects(second, { name: 'AbortError' });
  await until(() => log().some((x) => x.got === 'notifications/cancelled'));
  assert.equal((await studio.call('execute_luau', { ok: 1 })).error, false, 'the line moves on');
  assert.ok(!log().some((x) => x.begin === 'never'));
});

test('a dropped connection: looking is tried again, a change is not', async () => {
  fake({ studios: [GAME], dieOn: 'script_read' });
  const old = studio._.pid();
  assert.match((await studio.call('script_read', {})).text, /^script_read/);
  assert.notEqual(studio._.pid(), old);
  fake({ studios: [GAME], dieOn: 'execute_luau' });
  await assert.rejects(studio.call('execute_luau', { tag: 1 }), /Check in Studio whether it happened/);
  assert.equal((await studio.call('execute_luau', { tag: 2 })).error, false);
  assert.equal(log().filter((x) => x.name === 'execute_luau').at(-1).id !== undefined, true);
});

test('a change that takes too long: it may have happened, and that is what it says', async () => {
  const work = cfg.work;
  await studio.refresh();
  cfg.work = 150;
  try {
    await assert.rejects(studio.call('execute_luau', { slow: 5000, tag: 'late' }), (e) => /may or may not have happened/.test(e.message) && /Look in Studio before/.test(e.message) && e.extra.fix === 'studio');
    await assert.rejects(studio.call('script_read', { slow: 5000, tag: 'eyes' }), /did not answer\. Restart/); // looking changes nothing
  } finally { cfg.work = work; }
});

test('the check runs at the front of the line, with the places of that moment', async () => {
  const OTHER = { id: 'aaa', name: 'Other', placeId: 9 };
  const seen = [];
  const only = (id) => (places) => { seen.push(places.map((p) => p.placeId)); if (places[0]?.placeId !== id) throw new Error('another place'); };
  const first = studio.call('execute_luau', { slow: 300, tag: 'q1' }, null, only('123')), second = studio.call('execute_luau', { slow: 10, tag: 'q2' }, null, only('123')), third = studio.call('execute_luau', { slow: 10, tag: 'q3' }, null, only('9'));
  second.catch(() => {});
  await until(() => log().some((x) => x.begin === 'q1'));
  fake({ studios: [OTHER] });
  await first; await assert.rejects(second, /another place/); await third;
  assert.deepEqual(seen, [['123'], ['9'], ['9']]);
  assert.deepEqual(log().filter((x) => /^q/.test(x.begin)).map((x) => x.begin), ['q1', 'q3']);
});

test('the list of places never waits in the line, and the check has a time limit', { timeout: 15000 }, async () => {
  const { answer, check } = cfg;
  try {
    // Studio calls the list a tool that changes things.
    studio.close(); fake({ studios: [GAME], listChanges: true });
    let ran = 0;
    assert.equal((await studio.call('execute_luau', { tag: 1 }, null, () => { ran++; })).error, false); assert.equal(ran, 1);
    assert.equal((await studio.tools('look')).find((t) => t.name === 'list_roblox_studios').safe, true);
    // Studio does not answer the list.
    fake({ studios: [GAME], quiet: 'list_roblox_studios' }); cfg.check = 200;
    const from = Date.now(), n = log().length;
    await assert.rejects(studio.call('execute_luau', { tag: 2 }, null, () => {}), /was not sent. Nothing was changed/);
    assert.ok(Date.now() - from < 2000);
    cfg.check = check; cfg.answer = 200;
    await assert.rejects(studio.call('execute_luau', { tag: 3 }, null, (places) => { if (!places.length) throw new Error('no place'); }), /no place/);
    assert.ok(!log().slice(n).some((x) => x.name === 'execute_luau'));
    cfg.answer = answer; fake({ studios: [GAME] });
    assert.equal((await studio.call('execute_luau', { tag: 4 }, null, () => {})).error, false, 'the line moves on');
  } finally { Object.assign(cfg, { answer, check }); studio.close(); }
});

test('plain problems: closed, switched off, not installed', async () => {
  fake({ studios: [] });
  cfg.settle = 0;
  const was = { open: cfg.open, installed: cfg.installed };
  cfg.open = async () => true;
  assert.match((await studio.refresh()).problem, /Manage MCP Servers.*Enable Studio as MCP server/);
  cfg.open = async () => false;
  const s = await studio.refresh();
  assert.match(s.problem, /Studio is closed/);
  assert.equal(s.on, false);
  studio.close();
  cfg.installed = () => false;
  assert.match((await studio.refresh()).problem, /not on this PC|not available for Linux/);
  assert.match(studio.state().problem, /not on this PC|not available for Linux/);
  await assert.rejects(studio.tools('look'), (e) => e.status === 503 && e.extra.fix === 'studio');
  Object.assign(cfg, was);
});

test('Studio that needs a moment is still found', async () => {
  fake({ studios: [] });
  setTimeout(() => fake({ studios: [GAME] }), 300);
  assert.equal((await studio.refresh()).on, true);
});

test('a silent server gives up and leaves nothing behind', async () => {
  studio.close();
  fake({ silent: true, stubborn: true });
  const answer = cfg.answer;
  cfg.answer = 300;
  assert.match((await studio.refresh()).problem, /did not answer/);
  cfg.answer = answer;
  const pid = log().filter((x) => x.started).at(-1).pid;
  await until(() => !alive(pid));
});

test('it leaves after the quiet time and comes back when needed', async () => {
  cfg.idle = 150;
  await studio.call('script_read', {});
  const pid = studio._.pid();
  await until(() => !alive(pid));
  assert.equal(studio._.pid(), undefined);
  assert.equal(studio.state().installed, true);
  assert.match((await studio.call('script_read', {})).text, /^script_read/);
});