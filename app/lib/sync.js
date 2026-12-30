'use strict';
// Is everything linked: the AI, Studio and the memory? One look at all three, and one button that links again what fell away.
const connections = require('./connections');
const plans = require('./plans');
const studio = require('./studio');
const memory = require('./memory');

const some = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
function ai() {
  const s = connections.state(), c = s.list.find((x) => x.id === s.first);
  if (!c) return { name: '', ok: false, text: s.choose ? `Your ${s.choose.was} plan is not linked any more. Pick another AI on the AIs page.` : 'No AI is linked yet.' };
  const problem = c.problem || (plans.APPS[c.kind] && plans.full(c.kind)?.message) || '';
  return { name: c.name, ok: !problem, text: problem || (c.plan ? 'Linked, on your own plan.' : 'Linked with a key.') };
}
function place() {
  const s = studio.state(), [first] = s.places;
  if (s.on && first) return { ok: true, place: first.name, text: s.places.length > 1 ? `Linked. ${some(s.places.length, 'place')} are open.` : `Linked to "${first.name}".` };
  return { ok: false, place: '', text: s.problem || 'Not checked yet.' };
}
function notes() {
  const n = memory.list().length, lost = memory.libraryState().filter((l) => l.status === 'missing');
  return { ok: !lost.length, notes: n, text: lost.length ? `Hive can't find the folder of ${lost.map((l) => `"${l.name}"`).join(', ')}.` : `${some(n, 'note')} ready.` };
}
const state = () => ({ ai: ai(), studio: place(), memory: notes() });

let busy = null;
const run = () => (busy ||= Promise.allSettled([
  ...connections.state().list.filter((c) => c.id === connections.state().first || c.problem).map((c) => connections.check({ id: c.id })),
  studio.renew(),
  ...memory.libraryState().filter((l) => l.status === 'missing').map((l) => memory.refreshLibrary(l.id)),
]).then(state).finally(() => { busy = null; }));

module.exports = { state, routes: { POST: { '/api/sync': run } } };
