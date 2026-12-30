'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-games-'));
process.env.HIVE_USER = path.join(T, 'user'); process.env.HIVE_HOME = path.join(T, 'home'); process.env.HIVE_DRY = '1';
fs.mkdirSync(process.env.HIVE_USER, { recursive: true });
const A = path.join(T, 'Sky Pets'), B = path.join(T, 'Plain');
for (const d of [A, B]) fs.mkdirSync(d);
const settings = require('../lib/settings');
const games = require('../lib/projects');
const place = games.routes.POST['/api/project/place'];
test.after(() => fs.rmSync(T, { recursive: true, force: true }));

test('a game shows its Rojo project, and a broken one does no harm', () => {
  settings.addProject(A); settings.addProject(B);
  assert.equal(games.state()[A].rojo, null);
  fs.writeFileSync(path.join(A, 'default.project.json'), '{"name":"sky-pets","servePlaceIds":[12,"x",34]}');
  assert.deepEqual(games.state()[A].rojo, { file: 'default.project.json', name: 'sky-pets', placeIds: [12, 34] });
  fs.writeFileSync(path.join(B, 'other.project.json'), '{ not json');
  assert.equal(games.state()[B].rojo.name, 'Plain');
});

test('a Studio place can be linked, kept and unlinked', () => {
  place({ path: A, place: { name: '  Sky Pets [ALPHA] ', placeId: '123' } });
  assert.deepEqual(games.forPath(A).place, { name: 'Sky Pets [ALPHA]', placeId: 123 });
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.HIVE_HOME, 'data', 'settings.json'), 'utf8')).projects[0].place.placeId, 123);
  assert.throws(() => place({ path: A, place: { name: ' ' } }), /Pick a place/);
  assert.throws(() => place({ path: 'C:\\nowhere', place: { name: 'x' } }), /not in Hive/);
  place({ path: A, place: null });
  assert.equal(games.forPath(A).place, null);
  assert.equal(games.forPath('C:\\nowhere'), null);
});

test('coming from version 1 gives the Hive font, but keeps one that was chosen', () => {
  const font = (saved) => {
    const home = fs.mkdtempSync(path.join(T, 'v1-'));
    fs.mkdirSync(path.join(home, 'data')); fs.writeFileSync(path.join(home, 'data', 'settings.json'), JSON.stringify(saved));
    return spawnSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(path.join(__dirname, '../lib/settings.js'))}).get().look.font)`], { env: { ...process.env, HIVE_HOME: home }, encoding: 'utf8' }).stdout;
  };
  assert.equal(font({ look: { font: 'trebuchet' } }), 'hive');
  assert.equal(font({ look: { font: 'segoe' } }), 'segoe');
  assert.equal(font({ look: { font: 'trebuchet' }, crew: {} }), 'trebuchet');
});

test('no name can hide a file or climb out of its folder', () => {
  const { cleanName } = require('../lib/store');
  for (const [bad, good] of [['../../x', 'x'], ['. . a', 'a'], ['.hidden', 'hidden'], ['a. ', 'a'], ['CON', '_CON'], ['..', '']]) assert.equal(cleanName(bad), good);
});

test('a strange note cannot slow the memory down', () => {
  const memory = require('../lib/memory');
  const dir = path.join(process.env.HIVE_HOME, 'memory', 'UI');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'odd.md'), '['.repeat(100000));
  const t = Date.now();
  assert.equal(memory.list().length, 1);
  assert.ok(Date.now() - t < 1500);
});

test('the privacy policy names every AI Hive can send something to', () => {
  const text = fs.readFileSync(path.join(__dirname, '../public/privacy.md'), 'utf8');
  const { KINDS } = require('../lib/providers');
  const kinds = Object.entries(KINDS);
  assert.ok(kinds.length >= 6);
  for (const [id, k] of kinds) assert.ok(text.includes(id === 'custom' ? 'Another AI that you add yourself' : k.name.split(' (')[0]), id);
});
