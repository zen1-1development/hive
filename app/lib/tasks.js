'use strict';
// The to-do list of each game. Everything is in data/tasks.json.
const path = require('path');
const crypto = require('crypto');
const S = require('./store');
const settings = require('./settings');

const FILE = path.join(S.DATA, 'tasks.json');
const STATES = ['todo', 'doing', 'done'];
const MOST = 2000;

let cache = null;
function all() {
  if (cache) return cache;
  const v = S.readJson(FILE, null);
  // A file that can't be read is set aside, never written over.
  if (!v && S.exists(FILE)) require('fs').copyFileSync(FILE, path.join(S.DATA, `tasks-unreadable-${Date.now()}.json`));
  cache = (Array.isArray(v?.list) ? v.list : []).filter((t) => t && typeof t.id === 'string' && typeof t.title === 'string' && STATES.includes(t.state));
  return cache;
}
const store = () => S.writeJson(FILE, { list: all() });
const reload = () => { cache = null; };
const word = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').slice(0, max).trim().toWellFormed();
const isGame = (id) => id === 'global' || settings.get().projects.some((p) => S.hash(p.path) === id);

function save(b) {
  const old = b.id ? all().find((t) => t.id === b.id) : null;
  if (b.id && !old && !b.back) throw new S.Fail(404, 'That task is not there any more.');
  if (!old && all().length >= MOST) throw new S.Fail(400, 'That is a lot of tasks. Delete some that are done first.');
  const t = old || { id: crypto.randomBytes(6).toString('hex'), game: '', title: '', text: '', state: 'todo', chat: '', made: Date.now(), done: 0 };
  const next = { ...t };
  if (b.game !== undefined) next.game = String(b.game);
  if (b.title !== undefined) next.title = word(b.title, 200).replace(/\s+/g, ' ');
  if (b.text !== undefined) next.text = word(b.text, 20000);
  if (b.state !== undefined) next.state = String(b.state);
  if (b.chat !== undefined) next.chat = /^[\w-]{0,60}$/.test(String(b.chat)) ? String(b.chat) : '';
  if (!next.title) throw new S.Fail(400, 'Say what has to be done.', { field: 'title' });
  if (!STATES.includes(next.state)) throw new S.Fail(400, 'A task is to do, being done, or done.');
  if ((!old || b.game !== undefined) && !isGame(next.game)) throw new S.Fail(404, 'That game is not in Hive any more.');
  if (next.state !== t.state) next.done = next.state === 'done' ? Date.now() : 0;
  if (old) Object.assign(old, next); else all().push(next);
  store();
  return next;
}
function remove({ id }) {
  const at = all().findIndex((t) => t.id === id);
  if (at < 0) throw new S.Fail(404, 'That task is not there any more.');
  const [task] = all().splice(at, 1);
  store();
  return { task };
}
// Takes away everything that is done, and gives it back for Undo.
function sweep({ game }) {
  const gone = all().filter((t) => t.game === game && t.state === 'done');
  cache = all().filter((t) => !gone.includes(t));
  store();
  return { tasks: gone };
}
const back = ({ tasks }) => { for (const t of (Array.isArray(tasks) ? tasks : []).slice(0, MOST)) if (t && !all().some((x) => x.id === t.id)) save({ ...t, id: '', back: true }); };

// The dot of a task is the one of the chat that works on it.
const unread = (t) => (t.chat ? require('./chat').unread(t.chat) : '');
const show = ({ game }) => all().filter((t) => !game || t.game === game).map((t) => ({ ...t, unread: unread(t) }));
const state = () => { const by = {}; for (const t of all()) { const n = (by[t.game] ||= { todo: 0, doing: 0, done: 0 }); n[t.state]++; } return by; };
module.exports = {
  state, reload, FILE, dots: () => all().map(unread).filter(Boolean),
  routes: { GET: { '/api/tasks': show }, POST: { '/api/tasks/save': save, '/api/tasks/delete': remove, '/api/tasks/sweep': sweep, '/api/tasks/back': back } },
};
