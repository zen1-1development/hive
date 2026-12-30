// Agents: teams and single agents, the ready-made ones, and the editor.
import {
  S, h, fill, icon, hexShape, get, post, act, load, link, go, setGuard, comb, hexBadge, toast, undoToast, menu, dialog, ask, leave,
  field, input, textarea, select, seg, toggle, chips, pickColor, pickIcon, count, copyText, empty, pageHead, scopeOf, ago, sys, cmd,
} from './core.js';

export function render(ctx) {
  const [view, id] = ctx.parts;
  if (view === 'new') return ctx.query.template ? newAgent(ctx) : gallery(ctx);
  if (view === 'edit' && id) return editAgent(ctx, id);
  return overview(ctx);
}

const newLink = (q) => '#/agents/new' + (Object.values(q).some(Boolean) ? '?' + new URLSearchParams(Object.entries(q).filter(([, v]) => v)) : '');
const MODELS = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable' };
const low = (s) => String(s).toLowerCase();
const alike = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const editLink = (a) => link('agents', 'edit', a.id);
// The agent a name means for somebody in this place: one from the same project first, then one from All projects.
const reach = (scope, name) => S.agents.find((a) => a.scope === scope && low(a.name) === low(name)) || S.agents.find((a) => a.scope === 'global' && low(a.name) === low(name));
const ais = () => (S.connections?.list || []).filter((c) => c.use !== 'pictures').sort((a, b) => (b.id === S.connections.first) - (a.id === S.connections.first)); // one that only makes pictures cannot run an agent. The one the engine uses by itself goes first

/* ---------- actions shared by the list and the editor ---------- */
function chooseScope(title, text, except) {
  return new Promise((done) => {
    const open = S.scopes.filter((s) => s.id !== except && !s.missing);
    const d = dialog({
      title, onclose: done,
      body: open.length
        ? [text && h('p', { class: 'muted' }, text), h('div', { class: 'list' }, open.map((s) => h('button', { type: 'button', class: 'list-item', onclick: () => d.close(s.id) }, icon(s.id === 'global' ? 'agents' : 'folder'), h('div', {}, h('b', {}, s.name), h('p', {}, s.path || 'Works everywhere on this PC')))))]
        : h('p', {}, 'Add another game first, on the Games page.'),
      actions: h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'),
    });
  });
}

async function launch(a) {
  let project;
  if (a.scope === 'global') {
    const projects = S.scopes.filter((s) => s.path && !s.missing);
    if (projects.length) {
      project = await new Promise((done) => {
        const d = dialog({
          title: 'Open where?', onclose: done,
          body: h('div', { class: 'list' },
            projects.map((s) => h('button', { type: 'button', class: 'list-item', onclick: () => d.close(s.path) }, icon('folder'), h('div', {}, h('b', {}, s.name), h('p', {}, s.path)))),
            h('button', { type: 'button', class: 'list-item', onclick: () => d.close('none') }, icon('home'), h('div', {}, h('b', {}, 'No game'), h('p', {}, 'Starts in your user folder')))),
          actions: h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'),
        });
      });
      if (!project) return;
      if (project === 'none') project = undefined;
    }
  }
  try { const r = await post('agent/launch', { id: a.id, project }); toast('Opened a terminal in ' + (r.in.split('\\').pop() || r.in)); } catch (e) { toast(e.message, { bad: true }); }
}
const copyPrompt = (a) => copyText(`Use the ${a.name} agent to `, 'Prompt copied. Paste it into Claude and finish the sentence.');
const chatWith = (a, fresh) => go('work?agent=' + encodeURIComponent(a.id) + (fresh ? '&new=1' : ''));
// The way to talk to an agent, inside its cell. The cell itself opens the page of the agent.
const chatPill = (a) => { const open = (e) => { e.preventDefault(); e.stopPropagation(); chatWith(a); }; return h('span', { class: 'chat-pill', role: 'button', tabindex: '0', 'aria-label': 'Chat with ' + a.name, onclick: open, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); } }, icon('chat', 14), 'Chat'); };
const useItems = (a) => [
  { icon: 'terminal', label: 'Open in Claude Code', disabled: a.paused || !!a.problems?.length, run: () => launch(a) },
  { icon: 'chat', label: 'Copy a prompt for Claude', run: () => copyPrompt(a) },
];

// tools.moved(newId): the file now has another address. tools.before(): false stops the action. tools.gone(): it was deleted.
function fileItems(a, { before = async () => true, moved = () => {}, gone = () => {}, hold = () => {}, raw } = {}) {
  const run = async (path, body, done, after) => {
    if (!(await before())) return;
    hold(true);
    try {
      const r = await post(path, body);
      after?.(r);
      await load();
      toast(typeof done === 'function' ? done(r) : done);
    } catch (e) { hold(false); toast(e.message, { bad: true }); }
  };
  // A lead takes its team along.
  const way = a.team?.length ? 'crew/copy' : 'agent/copy';
  const along = (r) => (r.along?.length ? ` with ${count(r.along.length, 'teammate')}` : '');
  return [
    { icon: a.paused ? 'play' : 'pause', label: a.paused ? 'Wake up' : 'Pause', run: () => run('agent/pause', { id: a.id, paused: !a.paused }, a.paused ? `${a.name} is awake` : `${a.name} is paused and gets no work`, (r) => moved(r.id)) },
    { icon: 'copy', label: 'Duplicate', run: () => run('agent/copy', { id: a.id, scope: a.scope }, 'Duplicated', (r) => moved(r.id)) },
    { icon: 'folder', label: 'Copy to a game', run: async () => { const s = await chooseScope(`Copy ${a.name}`, 'Pick where the copy goes.', a.scope); if (s) run(way, { id: a.id, scope: s }, (r) => `Copied to ${scopeOf(s)?.name}${along(r)}`, () => hold(false)); } },
    { icon: 'move', label: 'Move to a game', run: async () => { const s = await chooseScope(`Move ${a.name}`, 'Pick its new home.', a.scope); if (s) run(way, { id: a.id, scope: s, move: true }, (r) => `Moved to ${scopeOf(s)?.name}${along(r)}`, (r) => moved(r.id)); } },
    null,
    raw && { icon: 'code', label: 'Edit the file as text', run: raw },
    { icon: 'external', label: 'Show in folder', run: () => post('open', { agent: a.id }).catch((e) => toast(e.message, { bad: true })) },
    null,
    { icon: 'trash', label: 'Delete', danger: true, run: async () => {
      hold(true);
      try { const r = await post('agent/delete', { id: a.id }); gone(); await load(); undoToast(`Deleted ${a.name}`, r.trash); } catch (e) { hold(false); toast(e.message, { bad: true }); }
    } },
  ].filter((x) => x !== undefined);
}

/* ---------- overview: each lead with its team, then everyone else ---------- */
const filters = { scope: 'all', text: '', show: 'all' }; // kept while Hive is open

function overview(ctx) {
  if (ctx.query.scope) filters.scope = ctx.query.scope;
  if (filters.scope !== 'all' && !scopeOf(filters.scope)) filters.scope = 'all';
  const results = h('div', { class: 'stack agent-groups' });
  const scopeBox = h('div', { class: 'agent-scope' });
  const add = h('a', { class: 'btn primary' }, icon('plus'), 'New agent');
  const find = input(filters.text, { type: 'search', id: 'agent-find', placeholder: 'Filter by name or job', 'aria-label': 'Filter agents', oninput: (e) => { filters.text = e.target.value; paint(); } });
  let seen = '', scopesSeen = '', first = true;

  const cell = (a) => ({
    href: editLink(a), title: a.name, color: a.problems.length ? 'red' : a.color, icon: a.problems.length ? 'warn' : a.icon,
    sub: a.problems.length ? 'Needs a fix' : a.paused ? 'Paused' : chatPill(a), off: a.paused, label: `${a.name}${a.paused ? ' (paused)' : ''}. ${a.problems[0] || a.description}`,
  });
  const row = (a) => h('div', { class: 'agent-row' + (a.paused ? ' off' : '') },
    h('a', { class: 'list-item', href: editLink(a) }, hexBadge(a.problems.length ? 'red' : a.color, a.problems.length ? 'warn' : a.icon, 38),
      h('div', {}, h('b', {}, a.name), h('p', { class: a.problems.length ? 'agent-bad' : '' }, a.problems[0] || a.description)), a.paused && h('span', { class: 'tag' }, 'Paused')),
    !a.paused && !a.problems.length && h('button', { class: 'btn small', type: 'button', 'aria-label': 'Chat with ' + a.name, onclick: () => chatWith(a) }, icon('chat', 16), 'Chat'),
    h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'More for ' + a.name, onclick: (e) => menu(e.currentTarget, [{ icon: 'plus', label: 'New chat', disabled: a.paused, run: () => chatWith(a, true) }, ...useItems(a), null, ...fileItems(a)]) }, icon('more')));

  function team(lead, look) {
    const mates = lead.team.map((n) => reach(lead.scope, n)).filter(Boolean);
    return h('section', { class: 'agent-team', 'aria-label': `${lead.name} and its team` },
      look === 'list'
        ? [row(lead), h('div', { class: 'list mates' }, mates.map(row))]
        : [h('div', { class: 'lead-cell' }, comb([cell(lead)], { arrive: first })), h('div', { class: 'mates' }, comb(mates.map(cell), { arrive: first }))]);
  }

  function paintScopes() {
    const now = JSON.stringify(S.scopes.map((s) => [s.id, s.name]));
    if (now === scopesSeen) return;
    scopesSeen = now;
    if (filters.scope !== 'all' && !scopeOf(filters.scope)) filters.scope = 'all';
    fill(scopeBox, select(filters.scope, [['all', 'Every place'], ...S.scopes.map((s) => [s.id, s.name])], (v) => { filters.scope = v; paint(); }, { 'aria-label': 'Game', id: 'agent-scope' }));
  }
  function paint() {
    paintScopes();
    const look = S.look.agentView;
    const words = low(filters.text).split(/\s+/).filter(Boolean);
    const narrowed = words.length > 0 || filters.show !== 'all';
    const list = S.agents.filter((a) => (filters.scope === 'all' || a.scope === filters.scope) && (filters.show === 'all' || a.paused === (filters.show === 'paused')) && words.every((w) => low(a.name + ' ' + a.description).includes(w)));
    add.href = newLink({ scope: filters.scope === 'all' ? '' : filters.scope });
    const now = JSON.stringify([look, filters, list, S.scopes, S.agents.map((a) => [a.id, a.color, a.icon, a.paused])]);
    if (now === seen) return;
    seen = now;
    const groups = S.scopes.filter((s) => filters.scope === 'all' || s.id === filters.scope).map((s) => ({ s, items: list.filter((a) => a.scope === s.id) }))
      .filter((g) => g.items.length || !narrowed).sort((a, b) => !a.items.length - !b.items.length);
    const at = results.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
    fill(results, groups.length ? groups.map(({ s, items }) => {
      const adder = { add: true, icon: 'plus', title: 'New agent', href: newLink({ scope: s.id }), label: 'New agent in ' + s.name };
      // While a filter is on, only what matches is shown, without teams around it.
      const leads = narrowed ? [] : items.filter((a) => a.team.length);
      const onTeam = new Set(leads.flatMap((l) => l.team.map((n) => reach(l.scope, n)?.id)));
      const rest = items.filter((a) => !leads.includes(a) && !onTeam.has(a.id));
      return h('section', { class: 'agent-group' },
        h('header', {}, h('h2', {}, s.name), h('span', { class: 'muted' }, s.missing ? 'This folder is missing' : items.length ? count(items.length, 'agent') : 'No agents yet'),
          !items.length && !s.missing && h('a', { class: 'btn small', href: adder.href, 'aria-label': adder.label }, icon('plus', 16), 'New agent')),
        leads.map((l) => team(l, look)),
        !items.length ? null : [leads.length && rest.length ? h('h3', { class: 'agent-rest' }, 'On their own') : null, look === 'list'
          ? h('div', { class: 'list' }, rest.map(row), !narrowed && !s.missing && h('a', { class: 'list-item agent-add', href: adder.href, 'aria-label': adder.label }, icon('plus'), h('div', {}, h('b', {}, 'New agent'))))
          : comb([...rest.map(cell), ...(narrowed || s.missing ? [] : [adder])], { arrive: first })]);
    }) : empty('search', 'No agents match', 'Try fewer words, or show every place.', h('button', { class: 'btn', type: 'button', onclick: () => { Object.assign(filters, { scope: 'all', text: '', show: 'all' }); ctx.query.scope = ''; find.value = ''; scopesSeen = ''; showBox(); paint(); find.focus(); } }, 'Clear the filters')));
    first = false;
    if (at) requestAnimationFrame(() => requestAnimationFrame(() => [...results.querySelectorAll('a')].find((x) => x.getAttribute('href') === at)?.focus()));
  }
  const showWrap = h('div');
  const showBox = () => fill(showWrap, seg(filters.show, [['all', 'All'], ['awake', 'Awake'], ['paused', 'Paused']], (v) => { filters.show = v; paint(); }, 'Awake or paused'));
  showBox();
  paint();
  ctx.onState(paint);
  return h('div', { class: 'page' },
    pageHead('Agents', [add]),
    h('div', { class: 'agent-bar' }, find, scopeBox, showWrap, h('span', { class: 'grow' }),
      seg(S.look.agentView, [['comb', 'Comb', 'comb'], ['list', 'List', 'list']], (v) => { S.look.agentView = v; paint(); act('look', { agentView: v }); }, 'View')),
    results);
}

/* ---------- ready-made teams and agents ---------- */
const starter = (id) => S.templates.find((t) => t.id === id);
const mark = (t, size) => hexBadge(t.color, t.icon, size);
function crewCard(c, onclick) {
  const lead = starter(c.lead), mates = c.members.map(starter).filter(Boolean);
  return h('button', { type: 'button', class: 'kit', onclick }, h('span', { class: 'kit-comb', 'aria-hidden': 'true' }, mark({ ...lead, color: c.color, icon: c.icon }, 58), h('span', {}, mates.map((m) => mark(m, 28)))),
    h('b', {}, c.name), h('span', { class: 'muted' }, c.tagline), h('span', { class: 'kit-n' }, `${1 + mates.length} agents`));
}
function crewDialog(c, scope) {
  let ai = '', making = false;
  const lead = starter(c.lead), mates = c.members.map(starter).filter(Boolean);
  const list = h('div', { class: 'kit-list' });
  const paint = () => fill(list, [lead, ...mates].map((t, i) => {
    const there = i ? reach(scope, t.name) : S.agents.find((a) => a.scope === scope && low(a.name) === low(t.name));
    return h('div', { class: 'kit-mate' }, mark(there || t, i ? 32 : 42), h('div', {}, h('b', {}, t.name), h('p', {}, i ? t.tagline : 'Leads the team')), there && h('span', { class: 'tag', title: 'This agent is there already, so it joins as it is.' }, 'You have it'));
  }));
  paint();
  const where = select(scope, S.scopes.filter((s) => !s.missing).map((s) => [s.id, s.name]), (v) => { scope = v; paint(); });
  const button = h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: async () => {
    if (making) return;
    making = true; button.disabled = true;
    try {
      const r = await post('crew/create', { crew: c.id, scope, ai });
      await load();
      d.close();
      location.hash = link('agents', 'edit', r.lead);
      toast([r.made.length ? `Made ${count(r.made.length, 'agent')}.` : `${c.name} is ready.`, r.reused.length ? `${count(r.reused.length, 'agent')} you had already joined in.` : ''].join(' '));
    } catch (e) { making = false; button.disabled = false; toast(e.message, { bad: true }); }
  } }, 'Make this team');
  const d = dialog({ title: c.name, body: [h('div', { class: 'agent-pair' }, field('Lives in', where), ais().length > 1 && field('Works with', select('', aiChoices(), (v) => { ai = v; }))), list],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), button] });
}
function gallery(ctx) {
  const scope = scopeOf(ctx.query.scope) ? ctx.query.scope : '';
  const box = h('div', { class: 'stack agent-groups' });
  let seen = '';
  const paint = () => {
    const have = new Set(S.agents.map((a) => low(a.name)));
    const now = JSON.stringify([[...have], S.crews, S.templates.length]);
    if (now === seen) return;
    seen = now;
    const singles = S.templates.filter((t) => !t.lead);
    const groups = [...new Set(singles.map((t) => t.group || 'Starters'))];
    fill(box,
      S.crews?.length ? h('section', { class: 'agent-group' }, h('header', {}, h('h2', {}, 'Ready-made teams')), h('div', { class: 'kits' }, S.crews.map((c) => crewCard(c, () => crewDialog(c, scope || 'global'))))) : null,
      h('section', { class: 'agent-group' }, h('header', {}, h('h2', {}, 'Single agents')),
        h('div', { class: 'starters' }, h('a', { class: 'starter', href: newLink({ template: 'blank', scope }) }, h('span', { class: 'starter-plus' }, icon('plus')), h('div', {}, h('b', {}, 'Blank agent'), h('p', {}, 'You write its job'))),
          groups.flatMap((g) => singles.filter((t) => (t.group || 'Starters') === g)).map((t) => h('a', { class: 'starter', href: newLink({ template: t.id, scope }), title: t.description }, mark(t, 42),
            h('div', {}, h('b', {}, t.name), h('p', {}, t.tagline || t.description)), have.has(low(t.name)) && h('span', { class: 'have', title: 'You have this one' }, icon('check', 16), h('span', { class: 'hidden-text' }, 'You have this one')))))));
  };
  paint();
  ctx.onState(paint);
  // Home links straight to a team.
  const crew = (S.crews || []).find((c) => c.id === ctx.query.crew);
  if (crew) setTimeout(() => { if (box.isConnected && !document.querySelector('dialog[open]')) crewDialog(crew, scope || 'global'); }, 60);
  return h('div', { class: 'page' }, pageHead('New agent', null, { crumbs: [['Agents', '#/agents']] }), box);
}

/* ---------- the team picture: the agent in the middle, its teammates joined to it ---------- */
// Places on a honeycomb in steps of one cell. Small teams get a shape of their own, larger ones fill up sideways.
const FEW = { 2: [[-0.5, 0], [0.5, 0]], 3: [[-1, 0], [1, 0]], 4: [[-1, 0], [0.5, -1], [0.5, 1]], 5: [[-0.5, -1], [-0.5, 1], [0.5, -1], [0.5, 1]], 6: [[-1, 0], [-0.5, -1], [-0.5, 1], [0.5, -1], [0.5, 1]] };
const SLOTS = [[-1, 0], [-0.5, -1], [-0.5, 1], [0.5, -1], [0.5, 1], [1, 0]];
for (let i = 1.5; i < 9; i++) SLOTS.push([-i, -1], [-i, 1], [i, -1], [i, 1], [-i - 0.5, 0], [i + 0.5, 0]);
function places(n) {
  if (n === 1) return { me: [-0.5, 0], at: [[0.5, 0]] };
  return { me: [0, 0], at: FEW[n + 1] || SLOTS.slice(0, n) };
}
// opts: me() -> { name, color, icon, off }, team() -> names, scope() -> id, remove(name), add()
function teamView(opts) {
  const map = h('div', { class: 'team-map', role: 'list', 'aria-label': 'Team' });
  const rows = h('div', { class: 'team-list' });
  const el = h('div', { class: 'team' }, map, rows);
  const nodes = new Map(); // name, '' for the agent itself, '+' for the add button
  let width = 0, first = true, was = '';
  const who = (name) => reach(opts.scope(), name) || { name, color: 'red', icon: 'warn', description: 'This agent is missing.', missing: true };
  const inner = (a, ic) => [hexShape(), h('span', { class: 'cell-in' }, icon(ic || a.icon || 'agents', 26), h('b', {}, a.name), a.paused && h('small', {}, 'Paused'))];

  function build(key) {
    if (key === '') { const m = opts.me(); return [h('span', { class: 'cell me', dataset: { c: m.color } }, inner(m))]; }
    if (key === '+') return [h('button', { type: 'button', class: 'cell add', 'aria-label': 'Add a teammate', onclick: opts.add }, inner({ name: 'Add' }, 'plus'))];
    const a = who(key);
    return [h(a.missing ? 'span' : 'a', { class: 'cell' + (a.paused || a.missing ? ' off' : ''), dataset: { c: a.color }, href: a.missing ? null : editLink(a), title: a.description, 'aria-label': `${a.name}${a.paused ? ', paused' : ''}. ${a.description}` }, inner(a)),
      h('button', { type: 'button', class: 'mate-out', 'aria-label': `Take ${a.name} off the team`, title: 'Take off the team', onclick: () => opts.remove(key) }, icon('close', 14))];
  }
  function lay() {
    const team = opts.team();
    const keys = [...team, '+'];
    const { me, at } = places(keys.length);
    const wide = Math.max(...at.map(([x]) => Math.abs(x)), Math.abs(me[0]));
    const cell = Math.max(64, Math.min(122, width / (2 * wide * 1.16 + 1.02)));
    const dx = cell * 1.16, dy = cell * 1.155 * 0.75 + cell * 0.14;
    const tall = at.some(([, y]) => y) ? 2 : 0;
    map.style.setProperty('--cell', cell + 'px');
    map.style.height = cell * 1.155 + tall * dy + 8 + 'px';
    const set = (key, [x, y], i) => {
      let n = nodes.get(key);
      const fresh = !n;
      if (fresh) {
        n = { box: h('div', { class: 'team-cell' + (key === '' ? ' mid' : ''), role: 'listitem' }), tie: key === '' ? null : h('i', { class: 'tie' + (key === '+' ? ' soft' : ''), 'aria-hidden': 'true' }) };
        nodes.set(key, n);
        if (n.tie) map.prepend(n.tie);
        const last = nodes.get('+')?.box; // the add button stays last, also for the Tab key
        if (last && last !== n.box) last.before(n.box); else map.append(n.box);
        for (const p of [n.box, n.tie]) if (p) { p.classList.add('arrive'); p.style.setProperty('--i', first ? i : 0); }
      }
      const look = JSON.stringify(key === '' ? opts.me() : key === '+' ? '+' : [who(key).id, who(key).name, who(key).color, who(key).icon, who(key).paused, who(key).description]);
      if (look !== n.look) { n.look = look; const had = n.box.contains(document.activeElement); fill(n.box, build(key)); if (had) n.box.querySelector('a,button')?.focus(); }
      n.box.style.transform = `translate(${x * dx}px, ${y * dy}px)`;
      if (n.tie) {
        const ax = me[0] * dx, ay = me[1] * dy, bx = x * dx - ax, by = y * dy - ay;
        n.tie.style.transform = `translate(${ax}px, ${ay}px) rotate(${Math.atan2(by, bx)}rad) scaleX(${Math.hypot(bx, by) / 100})`;
      }
    };
    for (const [k, n] of nodes) if (k !== '' && !keys.includes(k)) { nodes.delete(k); leave(n.box); if (n.tie) leave(n.tie); }
    set('', me, 0);
    keys.forEach((k, i) => set(k, at[i], i + 1));
    first = false;
  }
  function list() {
    const team = opts.team();
    fill(rows, team.map((n) => {
      const a = who(n);
      return h('div', { class: 'agent-row' + (a.paused ? ' off' : '') }, h(a.missing ? 'div' : 'a', { class: 'list-item', href: a.missing ? null : editLink(a) }, hexBadge(a.color, a.icon, 36), h('div', {}, h('b', {}, a.name), h('p', {}, a.paused ? 'Paused' : a.description))),
        h('button', { type: 'button', class: 'btn icon ghost', 'aria-label': `Take ${a.name} off the team`, title: 'Take off the team', onclick: () => opts.remove(n) }, icon('close', 18)));
    }), h('button', { type: 'button', class: 'btn', onclick: opts.add }, icon('plus', 18), 'Add a teammate'));
  }
  const sync = () => {
    const now = JSON.stringify([opts.team(), opts.me(), opts.team().map((n) => { const a = who(n); return [a.id, a.name, a.color, a.icon, a.paused, a.description]; })]);
    if (now === was) return;
    was = now;
    const had = el.contains(document.activeElement);
    if (width) lay();
    list();
    // Whoever took a teammate out by keyboard goes on at the add button.
    if (had && (!el.contains(document.activeElement) || document.activeElement.closest('.leaving'))) [...el.querySelectorAll('.cell.add, .team-list > .btn')].find((b) => b.offsetParent)?.focus();
  };
  new ResizeObserver(() => {
    const w = map.clientWidth;
    if (!w || w === width) return;
    width = w;
    map.classList.add('still'); // a new window size is not a move worth showing
    lay();
    requestAnimationFrame(() => requestAnimationFrame(() => map.classList.remove('still')));
  }).observe(map);
  sync();
  return { el, sync };
}

// Search, tick and untick. Agents can also be made here, so the page behind keeps what was typed.
function teamPicker({ me, scope, ai, team, change }) {
  const find = input('', { type: 'search', placeholder: 'Search', 'aria-label': 'Search agents', autofocus: true, oninput: () => paint() });
  const box = h('div', { class: 'mate-pick' });
  let busy = false;
  const has = (n) => team().some((x) => low(x) === low(n));
  const flip = (n) => { change(has(n) ? team().filter((x) => low(x) !== low(n)) : [...team(), n]); paint(n); };
  async function make(t, button) {
    if (busy) return;
    busy = true;
    if (button) button.disabled = true;
    try {
      const a = await post('agent/save', { ...t, id: undefined, scope, ai, topics: (t.topics || []).filter((x) => S.topics.some((y) => y.name === x)), libraries: t.useLibrary ? S.libraries.map((l) => l.id) : [] });
      await load();
      change([...team(), a.name]);
      find.value = '';
      paint();
      toast(`${a.name} is ready and on the team`);
      return a;
    } catch (e) { toast(e.message, { bad: true }); return undefined; } finally { busy = false; if (button) button.disabled = false; }
  }
  function own(name) {
    const n = input(name, { maxlength: 80, spellcheck: 'false' }), does = textarea('', { rows: 3, placeholder: 'Use for lighting, sky and mood in Roblox places.' });
    const fields = [field('Name', n), field('What is it for?', does)];
    const x = dialog({ title: 'New teammate', body: fields, actions: [h('button', { class: 'btn', type: 'button', onclick: () => x.close() }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: async (e) => {
      fields.forEach((f) => f.error(''));
      if (!does.value.trim()) return fields[1].error('Say what it is for, so the lead knows when to ask it.');
      if (!n.value.trim()) return fields[0].error('Give it a name.');
      if (await make({ name: n.value, description: does.value, body: `You are ${n.value.trim()}. ${does.value.trim()}` }, e.currentTarget)) x.close();
      return undefined;
    } }, 'Make it')] });
    (name ? does : n).focus();
  }
  function paint(at) {
    const words = low(find.value).split(/\s+/).filter(Boolean);
    const ok = (a) => words.every((w) => low(`${a.name} ${a.description} ${a.tagline || ''}`).includes(w));
    const there = [];
    for (const a of S.agents) if ((a.scope === scope || a.scope === 'global') && low(a.name) !== low(me()) && reach(scope, a.name) === a && ok(a)) there.push(a);
    const fresh = S.templates.filter((t) => !t.lead && low(t.name) !== low(me()) && !reach(scope, t.name) && ok(t));
    fill(box,
      there.map((a) => h('button', { type: 'button', role: 'checkbox', class: 'list-item', dataset: { name: a.name }, 'aria-checked': String(has(a.name)), onclick: () => flip(a.name) },
        hexBadge(a.color, a.icon, 36), h('div', {}, h('b', {}, a.name), h('p', {}, a.description)), a.paused && h('span', { class: 'tag' }, 'Paused'), h('span', { class: 'mate-pick-mark' }, icon('check', 16)))),
      h('h3', {}, 'Make a new one'),
      h('button', { type: 'button', class: 'list-item', onclick: () => own(find.value.trim()) }, h('span', { class: 'starter-plus small' }, icon('plus', 18)), h('div', {}, h('b', {}, find.value.trim() && !there.length ? `New agent "${find.value.trim()}"` : 'Blank agent'), h('p', {}, 'You say what it is for'))),
      fresh.map((t) => h('button', { type: 'button', class: 'list-item', title: t.description, onclick: async (e) => { const b = e.currentTarget; const full = await get('template', { id: t.id }).catch((x) => { toast(x.message, { bad: true }); }); if (full) make(full, b); } },
        hexBadge(t.color, t.icon, 36), h('div', {}, h('b', {}, t.name), h('p', {}, t.tagline)), h('span', { class: 'muted' }, icon('plus', 18)))));
    if (at) [...box.children].find((x) => x.dataset?.name === at)?.focus();
  }
  paint();
  const d = dialog({ title: 'Teammates', wide: true, body: [find, box], actions: h('button', { class: 'btn primary', type: 'button', onclick: () => d.close() }, 'Done') });
}

/* ---------- editor ---------- */
const LISTS = ['tools', 'disallowedTools', 'skills', 'topics', 'libraries', 'team'];
const FORM = ['name', 'description', 'body', 'color', 'icon', 'team', 'ai', 'aiModel', 'studio', 'pictures', 'model', 'effort', 'maxTurns', 'permissionMode', 'tools', 'disallowedTools', 'skills', 'topics', 'libraries'];
const READ_ONLY = ['Read', 'Grep', 'Glob'];
const TOOLS = [
  ['Read', 'Read files'], ['Grep', 'Search in files'], ['Glob', 'Find files'], ['Edit', 'Edit files'], ['Write', 'Create files'], ['Bash', 'Run commands (Bash)'], ['PowerShell', 'Run commands (PowerShell)'],
  ['WebSearch', 'Search the web'], ['WebFetch', 'Open web pages'], ['Skill', 'Use skills'], ['mcp__Roblox_Studio__*', 'Roblox Studio'], ['mcp__Blender__*', 'Blender'],
];
const isTool = (t) => TOOLS.some(([id]) => id === t);
const isTeam = (t) => /^(Agent|Task)(\(.*\))?$/s.test(t); // Hive writes this one itself, from the team
const aiName = (c) => c.name + (ais().filter((x) => x.name === c.name).length < 2 ? '' : c.plan ? ' (your plan)' : c.tail ? ` (${c.tail})` : '');
function aiChoices(now) {
  const list = ais(), there = !now || list.some((c) => c.id === now);
  if (list.length === 1 && there) return [[now || '', aiName(list[0])]];
  return [['', S.connections.first ? `The first one (${aiName(list[0])})` : 'The one you choose on the AIs page'], ...list.map((c) => [c.id, aiName(c)]), ...(there ? [] : [[now, S.connections?.list.some((c) => c.id === now) ? 'Only for pictures now' : 'Not connected any more']])];
}

async function newAgent(ctx) {
  const t = ctx.query.template === 'blank' ? {} : await get('template', { id: ctx.query.template });
  const start = Object.fromEntries(FORM.map((k) => [k, t[k] ?? (LISTS.includes(k) ? [] : '')]));
  start.studio ||= 'work';
  start.pictures = start.pictures === true;
  if (t.useLibrary) start.libraries = S.libraries.map((l) => l.id);
  start.topics = start.topics.filter((x) => S.topics.some((y) => y.name === x));
  return editor(ctx, { ...start, scope: scopeOf(ctx.query.scope) ? ctx.query.scope : 'global', problems: [], otherFields: [], paused: false }, true);
}
let carry = null; // what you kept typing while a new agent was being created
async function editAgent(ctx, id) {
  try { return editor(ctx, await get('agent', { id }), false); } catch (e) {
    if (e.status !== 404) throw e;
    return h('div', { class: 'page' }, pageHead('Agent not found', null, { crumbs: [['Agents', '#/agents']] }), empty('search', 'This agent is gone', 'It was deleted, moved or paused somewhere else.', h('a', { class: 'btn primary', href: '#/agents' }, 'All agents')));
  }
}

function editor(ctx, first, isNew) {
  let cur = first;          // what is on disk
  let st, base, scope;      // the form, its saved copy, the chosen home for a new agent
  let raw = null;           // text of the file while it is edited as text
  let held = false;         // an action is moving the file, so ignore live updates
  let saving = false;
  let fields = {}, typed = [], crew = null, showAll = false;
  const open = new Set();   // folded parts that are open
  const root = h('div', { class: 'page agent-page' });
  const notice = h('div', { class: 'stack', hidden: true });
  const content = h('div', { class: 'agent-form' });
  const head = h('div');
  const face = h('button', { type: 'button', class: 'agent-face', title: 'Change colour and icon', 'aria-label': 'Change colour and icon', onclick: () => lookDialog() });
  const status = h('span', { class: 'agent-status', role: 'status' });
  const bar = h('div', { class: 'agent-save' });
  const dirtyNow = () => (raw !== null ? raw !== cur.raw : JSON.stringify([st, isNew && scope]) !== base);
  let resting;
  const mark = () => {
    const dirty = dirtyNow();
    setGuard(dirty ? dirtyNow : null);
    status.textContent = saving ? 'Saving' : dirty ? 'Unsaved changes' : isNew ? 'Not made yet' : 'Saved';
    // The bar is there when there is something to save, and slips away a moment after.
    clearTimeout(resting);
    const show = (on) => { bar.classList.toggle('away', !on); bar.inert = !on; };
    if (dirty || saving || isNew || raw !== null) show(true); else if (!bar.classList.contains('away')) resting = setTimeout(() => show(false), bar.isConnected ? 1400 : 0);
  };
  const say = (bad, text, ...buttons) => { notice.hidden = !text; fill(notice, text && h('div', { class: 'note-box' + (bad ? ' bad' : '') }, icon('warn'), h('div', {}, text), buttons)); };

  // The engine writes the team into the tools list and drops names that don't exist. Take that over, unless it changed again meanwhile.
  function adopt(sent, a) {
    for (const k of ['tools', 'team']) { if (JSON.stringify(st[k]) === JSON.stringify(sent[k])) st[k] = [...a[k]]; sent[k] = [...a[k]]; }
    base = JSON.stringify([sent, isNew && scope]);
  }
  // After a save the form stays as it is, so nothing typed meanwhile is lost and the cursor stays put.
  function settle(a, sent, sentRaw) {
    if (sentRaw === null) { cur = a; adopt(JSON.parse(sent), a); crew?.sync(); } else { const text = raw; take(a); raw = text === sentRaw ? a.raw : text; }
    if (trouble) trouble.hidden = !a.problems.length;
    paintHead();
    mark();
  }
  const place = () => {
    const at = document.activeElement;
    const k = Object.keys(fields).find((x) => fields[x].contains(at));
    return k && 'selectionStart' in at ? { k, a: at.selectionStart, b: at.selectionEnd, top: at.scrollTop } : null;
  };
  function take(a) {
    cur = a;
    st = Object.fromEntries(FORM.map((k) => [k, Array.isArray(a[k]) ? [...a[k]] : a[k] ?? (LISTS.includes(k) ? [] : k === 'pictures' ? false : '')]));
    scope = a.scope;
    base = JSON.stringify([st, isNew && scope]);
    if (raw !== null) raw = a.raw;
  }
  const colour = () => st.color || cur.autoColor || 'yellow';
  const paintFace = () => fill(face, hexBadge(colour(), st.icon, 64), h('span', { class: 'agent-pen' }, icon('edit', 14)));
  const more = h('button', { class: 'btn icon', type: 'button', 'aria-label': 'More actions', onclick: (e) => menu(e.currentTarget, [...useItems(cur), null, ...fileItems(cur, {
    before: ready, hold: (v) => { held = v; }, moved: jump, gone: () => { setGuard(null); location.replace('#/agents'); },
    raw: raw === null ? async () => { if (await ready()) { raw = cur.raw; paint(); fields.raw.querySelector('textarea').focus(); } } : undefined,
  })]) }, icon('more'));
  const work = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    if (cur.paused) { const r = await act('agent/pause', { id: cur.id, paused: false }, `${cur.name} is awake`); if (r) jump(r.id); return; }
    if (await ready()) { setGuard(null); chatWith(cur); }
  } });
  function paintHead() {
    paintFace();
    fill(work, icon(cur.paused ? 'play' : 'chat', 18), cur.paused ? 'Wake up' : 'Chat');
    fill(head, pageHead(isNew ? (st.name || 'New agent') : cur.name, isNew ? null : [work, more], {
      lead: face,
      crumbs: isNew ? [['Agents', '#/agents'], ['New agent', newLink({ scope: ctx.query.scope })]] : [['Agents', '#/agents']],
      sub: isNew ? null : [cur.scopeName, cur.paused ? 'paused' : '', `changed ${ago(cur.mtime)}`].filter(Boolean).join(', '),
    }));
  }
  function lookDialog() {
    const show = () => { paintFace(); crew?.sync(); mark(); };
    const d = dialog({ title: 'Colour and icon', body: [pickColor(colour(), (c) => { st.color = c; show(); }), pickIcon(st.icon, (n) => { st.icon = n; show(); })], actions: h('button', { class: 'btn primary', type: 'button', onclick: () => d.close() }, 'Done') });
  }
  let trouble = null;
  function paint() {
    typed = [];
    fields = {};
    crew = null;
    paintHead();
    trouble = cur.problems?.length ? h('div', { class: 'note-box bad' }, icon('warn'), h('div', {}, cur.problems.map((p) => h('p', {}, p)), h('p', {}, 'Fill in the fields below and save to fix it.'))) : null;
    fill(content, trouble, raw !== null ? rawForm() : form());
    mark();
  }

  /* the file as text */
  function rawForm() {
    const area = textarea(raw, { class: 'input mono agent-raw', spellcheck: 'false', wrap: 'off', oninput: (e) => { raw = e.target.value; mark(); } });
    fields.raw = field('File as text', area, { hint: cur.file });
    return h('div', { class: 'stack' }, h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (raw !== cur.raw && !(await ask({ title: 'Drop the text changes?', text: 'What you changed in the text has not been saved.', yes: 'Drop them', no: 'Keep editing', danger: true }))) return;
      raw = null; paint();
    } }, icon('back'), 'Back to the form')), fields.raw);
  }

  /* the normal form: who it is, what it does, its team, its AI, then the rest folded away */
  const part = (title, hint, ...kids) => h('section', { class: 'part' }, h('div', { class: 'part-name' }, h('h2', {}, title), hint && h('p', { class: 'hint' }, hint)), h('div', { class: 'part-in' }, kids));
  function form() {
    const set = (k, v) => { st[k] = v; mark(); };
    const text = (k) => ({ oninput: (e) => { set(k, e.target.value); fields[k]?.error(''); } });
    fields.name = field('Name', input(st.name, { maxlength: 80, spellcheck: 'false', placeholder: 'vfx-artist', autofocus: isNew && !st.name, oninput: (e) => { set('name', e.target.value); fields.name.error(''); if (isNew) head.querySelector('h1').textContent = st.name || 'New agent'; crew?.sync(); } }));
    fields.description = field('When to use it', textarea(st.description, { rows: 2, class: 'input agent-desc', placeholder: 'Use for particle effects, beams and impact moments in Roblox games.', ...text('description') }));
    fields.body = instructions();
    const kept = [...(cur.otherFields || []), ...(cur.memoryField ? ['memory'] : [])];
    return [
      part('About', '', h('div', { class: 'agent-pair' }, fields.name, isNew && field('Lives in', select(scope, S.scopes.filter((s) => !s.missing).map((s) => [s.id, s.name]), (v) => { scope = v; st.team = st.team.filter((n) => reach(v, n)); fields.name.error(''); crew?.sync(); mark(); }))), fields.description),
      part('Instructions', 'Its job, how it works, and what a finished job looks like.', fields.body),
      part('Team', 'Agents it can hand work to.', teamPart(set)),
      part('AI', '', aiPart(set)),
      h('div', { class: 'folds' }, fold('memory', 'Memory', memoryPart(set)), fold('tools', 'Tools in Claude Code', toolsPart(set)), fold('more', 'More options', moreOptions(set)),
        kept.length ? h('p', { class: 'muted small-text' }, `This file also sets ${kept.join(', ')}. Hive keeps ${kept.length === 1 ? 'it' : 'them'} exactly as written.`) : null),
    ];
  }
  // sum() gives the few words that show what is set while the part is closed.
  function fold(key, title, { body, sum }) {
    const short = h('span', { class: 'fold-sum' });
    const tell = () => { short.textContent = sum(); };
    tell();
    const el = h('details', { class: 'fold', open: open.has(key), ontoggle: () => { if (el.open) open.add(key); else open.delete(key); tell(); } }, h('summary', {}, h('h2', {}, title), short, icon('down', 18)), h('div', { class: 'fold-in' }, body));
    return el;
  }

  function instructions() {
    let leaving = false;
    const area = textarea(st.body, {
      class: 'input agent-body', spellcheck: 'false',
      oninput: (e) => { st.body = e.target.value; mark(); size(); },
      onblur: () => { leaving = false; },
      onkeydown: (e) => {
        if (e.key === 'Escape') { leaving = true; return; }
        if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !leaving) { e.preventDefault(); document.execCommand('insertText', false, '  '); }
        if (e.key !== 'Tab') leaving = false;
      },
    });
    const more = h('button', { type: 'button', class: 'btn small ghost', onclick: () => { showAll = !showAll; size(); } });
    const size = () => {
      area.classList.toggle('all', showAll);
      more.textContent = showAll ? 'Show less' : 'Show all';
      const longer = area.scrollHeight > area.clientHeight + 4;
      more.hidden = !showAll && area.clientHeight > 0 && !longer;
      area.classList.toggle('longer', longer);
    };
    new ResizeObserver(size).observe(area);
    const f = field('Instructions', area);
    f.classList.add('no-label');
    area.setAttribute('aria-description', 'Tab indents. Press Escape and then Tab to move on.');
    f.append(more);
    return f;
  }

  function teamPart(set) {
    const box = h('div');
    const change = (team) => { set('team', team); show(); };
    const add = () => teamPicker({ me: () => st.name || cur.name || '', scope, ai: st.ai, team: () => st.team, change });
    const view = teamView({ me: () => ({ name: st.name || 'New agent', color: colour(), icon: st.icon }), team: () => st.team, scope: () => scope, add, remove: (n) => change(st.team.filter((x) => x !== n)) });
    const alone = h('button', { type: 'button', class: 'btn', onclick: add }, icon('plus', 18), 'Add teammates');
    function show() {
      const want = st.team.length ? view.el : alone;
      if (box.firstChild !== want) { const had = box.contains(document.activeElement); fill(box, want); if (had && want === alone) alone.focus(); }
      view.sync();
    }
    show();
    crew = { sync: show };
    return box;
  }

  function aiPart(set) {
    const box = h('div', { class: 'stack' });
    const WORDS = { off: 'It can\'t see or touch your game.', look: 'It can look at the game and read scripts, but change nothing.', work: 'It can build and script. It asks you before it changes anything.' };
    const say2 = h('p', { class: 'hint', 'aria-live': 'polite' });
    const tell = () => { say2.textContent = WORDS[st.studio]; };
    const cost = h('p', { class: 'hint', hidden: !st.pictures }, 'It prepares the picture, and you make it with your own plan on the ', h('a', { href: '#/thumbs' }, 'Thumbnails'), ' page. If you chose a paid key there, it shows you the price and asks every time.');
    const studio = field('In Roblox Studio', h('div', { class: 'stack tight' }, seg(st.studio, [['off', 'Nothing'], ['look', 'Look'], ['work', 'Work']], (v) => { set('studio', v); tell(); }, 'What it may do in Roblox Studio'), say2));
    const pictures = field('Thumbnails', h('div', { class: 'stack tight' }, toggle(st.pictures, 'It can make thumbnails and icons', (on) => { set('pictures', on); cost.hidden = !on; }),
      cost), {});
    const paint = () => {
      if (!ais().length) return fill(box, h('p', {}, 'No AI is connected yet. ', h('a', { href: '#/connect' }, 'Connect one'), ' to give this agent work in Hive.'), studio, pictures);
      const one = ais().find((c) => c.id === st.ai) || ais()[0];
      const id = 'models-' + one.id;
      const model = input(st.aiModel, { list: one.models.length ? id : null, spellcheck: 'false', placeholder: one.model ? `Same as on the AIs page (${one.model})` : 'Name of the model', oninput: (e) => set('aiModel', e.target.value.trim()) });
      return fill(box, h('div', { class: 'agent-pair' },
        field('Works with', select(st.ai, aiChoices(st.ai), (v) => { set('ai', v); if (st.aiModel) set('aiModel', ''); paint(); box.querySelector('select').focus(); })),
        field('Model', h('div', {}, model, h('datalist', { id }, one.models.map((m) => h('option', { value: m })))))),
      one.problem && h('p', { class: 'field-error' }, one.problem), studio, pictures);
    };
    tell();
    paint();
    return box;
  }

  const flip = (list, v, on) => (on ? [...list.filter((x) => x !== v), v] : list.filter((x) => x !== v));
  const tick = (on, label, onchange, lead) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => onchange(e.target.checked) }), lead, h('span', {}, label));
  const named = (list, none) => (list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} more` : list.join(', ') || none);

  function memoryPart(set) {
    return { sum: () => named([...st.topics, ...S.libraries.filter((l) => st.libraries.includes(l.id)).map((l) => l.name)], 'None'), body: [h('p', { class: 'hint' }, 'Topics it reads before it starts, and adds to when it learns something.'),
      S.topics.length ? h('div', { class: 'ticks' }, S.topics.map((t) => tick(st.topics.includes(t.name), t.name, (on) => set('topics', flip(st.topics, t.name, on)), icon(t.icon, 18)))) : h('p', { class: 'muted' }, 'No topics yet. Add one on the Memory page.'),
      S.libraries.length ? [h('p', { class: 'hint' }, 'Libraries, for looking things up'), h('div', { class: 'ticks' }, S.libraries.map((l) => tick(st.libraries.includes(l.id), l.name, (on) => set('libraries', flip(st.libraries, l.id, on)), icon('book', 18))))] : null] };
  }

  function toolsPart(set) {
    const list = h('div', { class: 'stack tight' });
    const shown = () => st.tools.filter((t) => !isTeam(t));
    const pack = (tools) => [...tools, ...(tools.length ? keep : [])];
    let keep = st.tools.filter(isTeam);
    let mode = !st.tools.length ? 'all' : alike(shown(), READ_ONLY) ? 'read' : 'own';
    let mine = mode === 'own' ? shown() : [...READ_ONLY, 'Edit', 'Write'];
    const nothing = h('p', { class: 'hint' });
    const note = () => { nothing.textContent = st.tools.length ? '' : 'Nothing is picked, and that means every tool.'; nothing.hidden = !!st.tools.length; };
    const change = (tools) => { mine = tools; keep = st.tools.some(isTeam) ? st.tools.filter(isTeam) : keep; set('tools', pack(tools)); note(); };
    const show = () => {
      if (mode === 'all' && cur.noTools && !st.tools.length) return fill(list, h('p', { class: 'hint' }, 'This file gives it no tools at all. To give it every tool, open the menu, choose Edit the file as text and remove the tools line.'));
      if (mode === 'all') return fill(list, h('p', { class: 'hint' }, 'It can use everything your chat can, Roblox Studio and Blender too.'));
      if (mode === 'read') return fill(list, h('p', { class: 'hint' }, 'It can read and search files. It can\'t change anything or use Roblox Studio.'));
      const other = chips(shown().filter((t) => !isTool(t)), { placeholder: 'Tool name', label: 'Other tools', onchange: (v) => change([...shown().filter((t) => isTool(t) || v.includes(t)), ...v.filter((t) => !st.tools.includes(t))]) });
      typed.push(other);
      note();
      return fill(list, h('div', { class: 'ticks' }, TOOLS.map(([id, label]) => tick(st.tools.includes(id), label, (on) => change(flip(shown(), id, on))))), field('Other tools', other), nothing);
    };
    show();
    const NAMES = { all: 'Everything', read: 'Read only' };
    return { sum: () => (cur.noTools && !st.tools.length ? 'None' : NAMES[mode] || (st.tools.length ? `${shown().length} picked` : 'Everything')), body: [seg(mode, [['all', 'Everything'], ['read', 'Read only'], ['own', 'Choose']], (v) => { mode = v; set('tools', v === 'all' ? [] : pack(v === 'read' ? [...READ_ONLY] : [...mine])); show(); }, 'Tools'), list] };
  }

  function moreOptions(set) {
    const known = ['', ...Object.keys(MODELS)];
    const own = input(known.includes(st.model) || st.model === 'inherit' ? '' : st.model, { placeholder: 'claude-opus-5-6', spellcheck: 'false', 'aria-label': 'Model ID', oninput: (e) => set('model', e.target.value.trim()) });
    own.hidden = known.includes(st.model) || st.model === 'inherit';
    const model = select(own.hidden ? st.model : 'own', [['', 'Same as your chat'], ...(st.model === 'inherit' ? [['inherit', 'Same as your chat (written in the file)']] : []), ...Object.entries(MODELS), ['own', 'Another model ID']], (v) => {
      own.hidden = v !== 'own';
      set('model', v === 'own' ? own.value.trim() : v);
      if (v === 'own') own.focus();
    });
    const PERM = [['', 'Same as your chat'], ['acceptEdits', 'Edit files without asking'], ['plan', 'Plan only, change nothing'], ['auto', 'Let Claude judge what is safe'], ['dontAsk', 'Never ask, refuse instead'], ['bypassPermissions', 'Skip every check']];
    if (['default', 'manual'].includes(st.permissionMode)) PERM.splice(1, 0, [st.permissionMode, 'Ask before changes']);
    const warn = h('div', { class: 'note-box bad' }, icon('warn'), h('div', {}, 'This agent could delete files or run any command without asking you. Use it only for something you can afford to lose.'));
    warn.hidden = st.permissionMode !== 'bypassPermissions';
    const blocked = chips(st.disallowedTools, { placeholder: 'Bash', label: 'Blocked tools', onchange: (v) => set('disallowedTools', v) });
    const skills = chips(st.skills, { placeholder: 'critic-loop', label: 'Skills', onchange: (v) => set('skills', v) });
    typed.push(blocked, skills);
    const EFFORT = [['', 'Same as your chat'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Maximum']];
    return { sum: () => named([MODELS[st.model] || (st.model !== 'inherit' && st.model), st.effort && EFFORT.find(([v]) => v === st.effort)?.[1] + ' effort', st.maxTurns && `${st.maxTurns} steps`, st.permissionMode && 'permissions', st.disallowedTools.length && 'blocked tools', st.skills.length && 'skills'].filter(Boolean), 'Usual settings'), body: h('div', { class: 'agent-more' },
      field('Effort', select(st.effort, EFFORT, (v) => set('effort', v)), { hint: 'Higher thinks longer and costs more.' }),
      field('Most steps', input(st.maxTurns, { type: 'number', min: 1, max: 1000, placeholder: 'No limit', oninput: (e) => set('maxTurns', e.target.value) }), { hint: 'It stops and reports after this many.' }),
      h('h3', {}, 'Only in Claude Code'),
      field('Model', h('div', { class: 'stack tight' }, model, own)),
      field('Permissions', select(st.permissionMode, PERM, (v) => { set('permissionMode', v); warn.hidden = v !== 'bypassPermissions'; }), {}),
      field('Blocked tools', blocked, { hint: 'Tools it may never use.' }),
      field('Skills', skills, { hint: 'Skills it loads as it starts.' }), warn) };
  }

  /* saving */
  async function save(force) {
    if (saving) return false;
    typed.forEach((c) => { if (c.isConnected) c.value(); });
    if (!isNew && !dirtyNow() && !force) return true;
    const sent = JSON.stringify(st), sentRaw = raw;
    saving = true; mark();
    try {
      const a = raw !== null ? await post('agent/raw', { id: cur.id, text: raw, mtime: cur.mtime, force }) : await post('agent/save', { ...st, id: isNew ? undefined : cur.id, scope, mtime: cur.mtime, force });
      saving = false;
      say();
      if (isNew) { setGuard(null); carry = { id: a.id, sent, read: () => ({ st, at: place() }) }; location.replace(link('agents', 'edit', a.id)); load(); toast(`${a.name} is ready`); return true; }
      settle(a, sent, sentRaw);
      await load();
      return true;
    } catch (e) {
      saving = false; mark();
      if (e.data?.conflict) conflict();
      else if (e.data?.field && fields[e.data.field]) fields[e.data.field].error(e.message);
      else if (raw !== null && e.status === 400) fields.raw.error(e.message);
      else toast(e.message, { bad: true });
      return false;
    }
  }
  function conflict() {
    const d = dialog({ title: 'This file changed outside Hive', body: h('p', {}, 'Claude or another program saved it after you opened it. Which version do you want?'), actions: [
      h('button', { class: 'btn', type: 'button', onclick: () => { d.close(); reload(false); } }, 'Load the newer version'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { d.close(); save(true); } }, 'Keep mine')] });
  }
  const newer = () => say(false, 'The file changed outside Hive while you were editing.', h('button', { class: 'btn small', type: 'button', onclick: () => reload(false) }, 'Load the newer version'));
  // quiet: Hive reloads by itself, so it must never replace something you just typed.
  async function reload(quiet) {
    try { const a = await get('agent', { id: cur.id }); if (quiet && dirtyNow()) { newer(); return; } const y = document.getElementById('main').scrollTop; take(a); say(); paint(); document.getElementById('main').scrollTop = y; } catch (e) { toast(e.message, { bad: true }); }
  }
  async function ready() {
    if (!dirtyNow()) return true;
    if (!(await ask({ title: 'Save your changes first?', text: 'This works on the saved file, so your changes need saving.', yes: 'Save and go on' }))) return false;
    return save();
  }
  function jump(id) { setGuard(null); location.replace(link('agents', 'edit', id)); }

  ctx.onState(() => {
    if (held || saving) return undefined;
    if (isNew) return crew?.sync();
    const now = S.agents.find((a) => a.id === cur.id);
    if (!now) return say(true, 'This file is no longer here. It was moved, paused or deleted outside Hive.', h('a', { class: 'btn small', href: '#/agents' }, 'All agents'));
    if (now.mtime === cur.mtime) return crew?.sync(); // a teammate may have a new colour or be asleep
    if (dirtyNow()) return newer();
    return reload(true);
  });
  const keys = (e) => {
    if (!root.isConnected) { removeEventListener('keydown', keys); return; }
    if (cmd(e) && !e.altKey && !e.shiftKey && low(e.key) === 's') { e.preventDefault(); if (!document.querySelector('dialog[open]')) save(); }
  };
  addEventListener('keydown', keys);

  take(first);
  const from = !isNew && carry?.id === first.id ? carry : null;
  carry = null;
  if (from) {
    const { st: kept, at } = from.read();
    st = JSON.parse(JSON.stringify(kept));
    adopt(JSON.parse(from.sent), first);
    if (at) root.placeCursor = () => { const el = fields[at.k]?.querySelector('input,textarea'); if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(at.a, at.b); } catch { /* number field */ } el.scrollTop = at.top; } };
  }
  fill(bar, status, h('span', { class: 'grow' }), isNew && h('a', { class: 'btn', href: '#/agents' }, 'Cancel'),
    h('button', { class: 'btn primary', type: 'button', title: sys().key + '+S', onclick: () => save() }, icon('save', 18), isNew ? 'Make this agent' : 'Save'));
  if (!isNew) { bar.classList.add('away'); bar.inert = true; }
  paint();
  fill(root, head, notice, content, bar);
  return root;
}
