// Games: the folders you build in, the Studio place each one belongs to, and its agents.
import { S, h, fill, icon, link, hexBadge, count, act, ask, dialog, empty, field, input, load, menu, pageHead, pickFolder, post, toast } from './core.js';
import { render as gamePage } from './game.js';

async function add() {
  const path = await pickFolder('Choose a game folder');
  if (path) await act('project/add', { path }, 'Game added');
}
function rename(p) {
  const name = input(p.name, { maxlength: 60, autofocus: true, id: 'project-name' });
  const f = field('Name in Hive', name, { hint: 'The folder keeps its own name.' });
  const save = async () => {
    if (!name.value.trim()) return f.error('Type a name.');
    if (await act('project/rename', { path: p.path, name: name.value.trim() }, 'Renamed')) d.close();
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  const d = dialog({ title: 'Rename game', body: f, actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save')] });
  name.select();
}
async function remove(p) {
  const n = S.agents.filter((a) => a.scope === p.id).length;
  const ok = await ask({ title: `Remove ${p.name} from Hive?`, yes: 'Remove', danger: true, text: `Hive stops showing this game${n ? ` and its ${count(n, 'agent')}` : ''}. Nothing on your PC is deleted, and you can add the folder again later.` });
  if (ok) await act('project/remove', { path: p.path }, 'Removed from Hive');
}
const show = (p) => post('open', { project: p.path }).catch((e) => toast(e.message, { bad: true }));

// Which open Studio place is this game?
function linkPlace(p) {
  const box = h('div', { class: 'list' });
  const set = async (place) => { if (await act('project/place', { path: p.path, place }, place ? 'Linked to ' + place.name : 'Unlinked')) d.close(); };
  const paint = (busy) => fill(box, busy ? h('p', { class: 'muted' }, 'Looking for open places') : S.studio?.places?.length
    ? S.studio.places.map((x) => h('button', { class: 'list-item', type: 'button', onclick: () => set({ name: x.name, placeId: x.placeId }) }, icon('studio', 22), h('div', {}, h('b', {}, x.name), h('p', {}, x.placeId ? 'Place ' + x.placeId : 'Not published yet'))))
    : h('p', { class: 'muted' }, S.studio?.problem || 'No place is open. Open this game in Roblox Studio, then look again.'));
  const look = async () => { paint(true); try { await post('studio/refresh'); await load(); } catch (e) { toast(e.message, { bad: true }); } paint(); };
  const d = dialog({ title: 'Which place is ' + p.name + '?', body: [h('p', { class: 'muted' }, 'Agents working on this game will only touch the place you pick.'), box],
    actions: [S.projects?.[p.path]?.place && h('button', { class: 'btn ghost', type: 'button', onclick: () => set(null) }, 'Unlink'), h('button', { class: 'btn', type: 'button', onclick: look }, icon('studio', 18), 'Look again')] });
  look();
}

function facts(p) {
  const about = S.projects?.[p.path] || {};
  const open = about.place && S.studio?.places?.some((x) => (about.place.placeId ? x.placeId === about.place.placeId : x.name === about.place.name));
  return h('div', { class: 'game-facts' },
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => linkPlace(p) }, icon('studio', 17), about.place ? about.place.name : 'Link a Studio place'),
    about.place && h('span', {}, h('i', { class: 'dot' + (open ? ' on' : '') }), open ? 'Open in Studio' : 'Not open'),
    about.rojo && h('span', { title: about.rojo.file }, icon('code', 17), 'Rojo project ' + about.rojo.name));
}

// To-do list and script changes of a game, with how many there are.
function parts(p) {
  const t = S.tasks?.[p.id], n = S.changes?.by?.[p.id] || 0, open = t ? t.todo + t.doing : 0;
  return h('div', { class: 'row game-parts' },
    h('a', { class: 'btn small', href: link('projects', 'tasks', p.id) }, icon('check', 17), 'Tasks', open ? h('span', { class: 'num muted' }, open) : null),
    h('a', { class: 'btn small', href: link('projects', 'changes', p.id) }, icon('code', 17), 'Script changes', n ? h('span', { class: 'num muted' }, n) : null));
}

function card(p) {
  const agents = S.agents.filter((a) => a.scope === p.id);
  const own = p.id === 'global';
  return h('article', { class: 'panel project' + (p.missing ? ' missing' : '') },
    h('div', { class: 'project-head' },
      icon(own ? 'star' : 'gamepad', 30),
      h('div', { class: 'grow' }, h('h2', {}, own ? 'Every game' : p.name), h('p', { class: 'muted' + (own ? '' : ' mono') }, own ? 'Agents here work in all your games.' : p.path)),
      h('div', { class: 'row' },
        !p.missing && h('a', { class: 'btn', href: '#/agents/new?scope=' + encodeURIComponent(p.id) }, icon('plus', 18), 'New agent'),
        !own && h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': `More for ${p.name}`, title: 'More', onclick: (e) => menu(e.currentTarget, [
          { icon: 'folder', label: 'Show folder', run: () => show(p), disabled: p.missing }, { icon: 'edit', label: 'Rename', run: () => rename(p) }, null, { icon: 'close', label: 'Remove from Hive', danger: true, run: () => remove(p) }]) }, icon('more')))),
    p.missing
      ? h('div', { class: 'note-box bad' }, icon('warn'), h('div', {}, 'Hive cannot find this folder. It may have been moved or renamed. Remove it here, then add it from its new place.'))
      : [!own && facts(p), agents.length
        ? h('div', { class: 'project-agents' }, agents.map((a) => h('a', { class: 'mini-agent' + (a.paused ? ' off' : ''), href: link('agents', 'edit', a.id), title: a.paused ? a.name + ' (paused)' : a.name }, hexBadge(a.color, a.icon || 'agents', 34), h('span', {}, a.name.replace(/[-_]+/g, ' ')))))
        : h('p', { class: 'muted' }, 'No agents of its own yet.'), parts(p)]);
}

export function render(ctx) {
  if (ctx.parts.length) return gamePage(ctx);
  const { onState } = ctx;
  const list = h('div', { class: 'games' });
  let seen = '';
  const paint = () => {
    const now = JSON.stringify([S.scopes, S.projects, S.studio, S.tasks, S.changes, S.agents.map((a) => [a.id, a.name, a.color, a.icon, a.paused])]);
    if (now === seen) return;
    seen = now;
    const games = S.scopes.filter((s) => s.id !== 'global');
    fill(list, games.length ? games.map(card) : h('div', { class: 'panel' }, empty('gamepad', 'No games yet', 'Add the folder of a game to give it agents of its own.', h('button', { class: 'btn primary', type: 'button', onclick: add }, icon('plus', 18), 'Add a game'))), S.scopes.filter((s) => s.id === 'global').map(card));
  };
  paint();
  onState(paint);
  return h('div', { class: 'page' }, pageHead('Games', [h('a', { class: 'btn', href: '#/stats' }, icon('chart', 18), 'Stats'), h('a', { class: 'btn', href: '#/projects/changes' }, icon('undo', 18), 'All script changes'), h('button', { class: 'btn primary', type: 'button', onclick: add }, icon('plus', 18), 'Add a game')]), list);
}
