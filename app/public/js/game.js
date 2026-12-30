// One game: its to-do list, and every script an agent changed in it.
import { S, news, hasAi, h, fill, icon, link, go, hexBadge, count, act, ask, dialog, empty, field, input, textarea, select, menu, pageHead, get, post, toast, ago, seg, copyText, scopeOf, sys } from './core.js';
import { reveal } from './md.js';

const nameOf = (id) => (id === 'global' ? 'Every game' : scopeOf(id)?.name || 'A game that is not in Hive any more');
const nice = (s) => String(s).replace(/[-_]+/g, ' ');
const bad = (e) => toast(e.message, { bad: true });
const tabs = (id, on) => h('div', { class: 'game-tabs' }, seg(on, [['tasks', 'Tasks', 'check'], ['changes', 'Script changes', 'code']], (v) => go(`projects/${v}/${encodeURIComponent(id)}`), 'Part of this game'));

// To the numbers of this game, when Hive knows its place on Roblox.
function statsLink(id) {
  const place = Number(S.projects?.[scopeOf(id)?.path]?.place?.placeId) || 0, on = S.stats?.games.find((g) => g.places.includes(place));
  return place ? [h('a', { class: 'btn', href: on ? link('stats', on.id) : '#/stats?place=' + place }, icon('chart', 18), 'Stats')] : null;
}

/* ---------- tasks ---------- */
const COLS = [['todo', 'To do'], ['doing', 'Doing'], ['done', 'Done']];

async function tasksPage(ctx, game) {
  let list = [], ended = {}, seen = '', dragged = '';
  // How the team's work ended comes from its chat.
  const fetchAll = async () => {
    list = await get('tasks', { game });
    if (list.some((t) => t.chat)) { const chats = await get('chats').catch(() => []); ended = Object.fromEntries(chats.map((c) => [c.id, c.ended || 'unknown'])); }
  };
  await fetchAll();
  const board = h('div', { class: 'board' });
  const pull = async () => { await fetchAll(); paint(); };
  const save = async (t, patch) => { try { await post('tasks/save', { id: t.id, ...patch }); await pull(); } catch (e) { bad(e); } };

  const box = input('', { placeholder: 'What has to be done?', maxlength: 200, 'aria-label': 'New task', autofocus: true });
  const add = h('form', { class: 'task-add', onsubmit: async (e) => {
    e.preventDefault();
    if (!box.value.trim()) return box.focus();
    try { await post('tasks/save', { game, title: box.value }); box.value = ''; await pull(); box.focus(); } catch (err) { bad(err); }
  } }, box, h('button', { class: 'btn primary', type: 'submit' }, icon('plus', 18), 'Add'));

  function edit(t) {
    const title = input(t.title, { maxlength: 200, autofocus: true }), text = textarea(t.text, { rows: 7, maxlength: 20000, placeholder: 'What happens now, what should happen, and where' });
    const f = field('Task', title);
    const d = dialog({ title: 'Edit task', body: [f, field('Details', text)], actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: async () => { if (!title.value.trim()) return f.error('Say what has to be done.'); await save(t, { title: title.value, text: text.value }); d.close(); } }, 'Save')] });
  }
  async function remove(t) {
    try { const r = await post('tasks/delete', { id: t.id }); await pull(); toast('Task deleted', { action: 'Undo', run: async () => { try { await post('tasks/back', { tasks: [r.task] }); await pull(); } catch (e) { bad(e); } } }); } catch (e) { bad(e); }
  }
  async function sweep() {
    try { const r = await post('tasks/sweep', { game }); await pull(); toast(count(r.tasks.length, 'task') + ' cleared', { action: 'Undo', run: async () => { try { await post('tasks/back', { tasks: r.tasks }); await pull(); } catch (e) { bad(e); } } }); } catch (e) { bad(e); }
  }
  function give(t) {
    if (!hasAi()) return toast('Connect an AI first, so a team can do this.', { action: 'Connect', run: () => go('connect') });
    const can = S.agents.filter((a) => !a.paused && (a.scope === 'global' || a.scope === game)).sort((a, b) => (b.team?.length || 0) - (a.team?.length || 0) || a.name.localeCompare(b.name));
    if (!can.length) return toast('There is no agent for this game yet.', { action: 'Make one', run: () => go('agents') });
    let who = can[0].id;
    const words = textarea(t.title + (t.text ? '\n\n' + t.text : ''), { rows: 8 });
    const start = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      if (!words.value.trim()) return words.focus();
      start.disabled = true;
      try {
        const { id } = await post('chat/new', { agent: who, project: game === 'global' ? '' : game });
        await post('chat/send', { id, text: words.value }); // only a job that really started moves the task
        await post('tasks/save', { id: t.id, state: 'doing', chat: id });
        d.close(); go('work/' + encodeURIComponent(id));
      } catch (e) { start.disabled = false; bad(e); }
    } }, icon('send', 18), 'Start');
    const d = dialog({ title: 'Give this to a team', body: [
      field('Who', select(who, can.map((a) => [a.id, nice(a.name) + (a.team?.length ? `, leads ${count(a.team.length, 'agent')}` : '')]), (v) => { who = v; })),
      field('What they are told', words), h('p', { class: 'muted small-text' }, 'This uses your AI. The team asks before it changes anything.')],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), start] });
  }

  const team = (t) => {
    if (!t.chat || t.state === 'todo' || !ended[t.chat]) return null; // no link to a chat that was deleted
    const on = S.chat?.running?.includes(t.chat), asks = S.chat?.waiting?.includes(t.chat);
    return h('a', { class: 'task-team' + (asks ? ' asks' : ''), href: link('work', t.chat) }, on && !asks && h('i', { class: 'pulse' }), news(asks ? 'ask' : t.unread), asks ? 'Needs your OK' : on ? 'A team is on it' : t.state === 'done' ? 'See the chat' : ended[t.chat] === 'stopped' ? 'Stopped. See how far they got' : ended[t.chat] === 'error' ? 'Something went wrong. See the chat' : 'The team is finished. See what they did');
  };
  const card = (t) => {
    const el = h('article', { class: 'task', draggable: 'true', dataset: { id: t.id }, ondragstart: (e) => { dragged = t.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.title); el.classList.add('held'); }, ondragend: () => { dragged = ''; el.classList.remove('held'); } },
      h('div', { class: 'task-top' },
        h('button', { class: 'task-check', type: 'button', role: 'checkbox', 'aria-checked': String(t.state === 'done'), 'aria-label': 'Done: ' + t.title, onclick: () => save(t, { state: t.state === 'done' ? 'todo' : 'done' }) }, icon('check', 15)),
        h('h3', {}, t.title),
        h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'More for ' + t.title, title: 'More', onclick: (e) => menu(e.currentTarget, [
          { icon: 'edit', label: 'Edit', run: () => edit(t) }, ...COLS.filter(([s]) => s !== t.state).map(([s, l]) => ({ icon: 'forward', label: 'Move to ' + l, run: () => save(t, { state: s }) })), null, { icon: 'trash', label: 'Delete', danger: true, run: () => remove(t) }]) }, icon('more', 18))),
      t.text && h('p', { class: 'task-text' }, t.text), team(t),
      t.state === 'todo' && h('button', { class: 'btn small', type: 'button', onclick: () => give(t) }, icon('agents', 16), 'Give to a team'));
    return el;
  };
  function paint() {
    const now = JSON.stringify([list, S.chat, ended, hasAi()]);
    if (now === seen) return;
    seen = now;
    // The board is drawn again, so the keyboard goes back to the same control of the same task, wherever that is now.
    const f = document.activeElement, was = board.contains(f) && f.closest('.task') && { id: f.closest('.task').dataset.id, nth: [...f.closest('.task').querySelectorAll('button, a')].indexOf(f) };
    fill(board, COLS.map(([s, name]) => {
      const mine = list.filter((t) => t.state === s).sort((a, b) => (s === 'done' ? b.done - a.done : a.made - b.made));
      const col = h('section', { class: 'col', 'aria-label': name,
        ondragover: (e) => { if (dragged) { e.preventDefault(); col.classList.add('over'); } }, ondragleave: (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); },
        ondrop: (e) => { col.classList.remove('over'); const t = list.find((x) => x.id === dragged); if (!t) return; e.preventDefault(); if (t.state !== s) save(t, { state: s }); } },
      h('div', { class: 'col-head' }, h('h2', {}, name), h('span', { class: 'num muted' }, mine.length || ''), s === 'done' && mine.length ? h('button', { class: 'btn small ghost', type: 'button', onclick: sweep }, 'Clear') : null),
      mine.length ? mine.map(card) : h('p', { class: 'muted small-text' }, s === 'todo' ? 'Nothing to do.' : s === 'doing' ? 'Nobody is on anything.' : 'Nothing done yet.'));
      return col;
    }));
    if (was) {
      const t = [...board.querySelectorAll('.task')].find((x) => x.dataset.id === was.id), all = t ? [...t.querySelectorAll('button, a')] : [];
      (all[was.nth] || all[0] || box).focus({ preventScroll: !!t });
    }
  }
  paint();
  ctx.onState(() => pull().catch(() => {}));
  return h('div', { class: 'page' }, pageHead(nameOf(game), statsLink(game), { crumbs: [['Games', '#/projects']] }), tabs(game, 'tasks'), add, board);
}

/* ---------- script changes ---------- */
const short = (p) => p.split('.').at(-1);
const where = (p) => p.replace(/^game\./, '').split('.').slice(0, -1).join(' / ');
const sizes = (c) => (c.unsure ? h('span', { class: 'tag' }, 'Not certain') : c.created ? h('span', { class: 'tag' }, 'New script') : !c.kept ? h('span', { class: 'tag' }, 'No old version') : h('span', { class: 'plusminus num' }, h('b', {}, '+' + c.plus), h('b', {}, '-' + c.minus)));

async function changesPage(ctx, game) {
  let all = await get('changes', { game }), seen = '';
  const host = h('div', { class: 'list' });
  const paint = () => {
    const now = JSON.stringify(all);
    if (now === seen) return;
    seen = now;
    fill(host, all.length ? all.map((c) => h('a', { class: 'list-item change', href: link('projects', 'change', c.id) }, icon(c.undo ? 'undo' : 'code', 22),
      h('div', {}, h('b', {}, short(c.path)), h('p', {}, [where(c.path), c.undo ? 'you put an old version back' : c.agent && 'by ' + nice(c.agent), !game && (c.game ? nameOf(c.game) : c.place.name), ago(c.at)].filter(Boolean).join(', ')), c.why && h('p', { class: 'change-why' }, c.why)), sizes(c)))
      : empty('code', 'No script changes yet', 'When an agent changes a script, Hive keeps the old version here, so you can put it back.'));
  };
  paint();
  ctx.onState(() => get('changes', { game }).then((r) => { all = r; paint(); }).catch(() => {}));
  const clear = async () => { if (await ask({ title: 'Forget these changes?', text: 'Hive deletes the old versions it kept. Your game stays as it is, but you can no longer undo these changes from here.', yes: 'Forget them', danger: true })) act('changes/clear', { game }, 'Forgotten'); };
  return h('div', { class: 'page' }, pageHead(game ? nameOf(game) : 'Script changes', all.length ? [h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'More', title: 'More', onclick: (e) => menu(e.currentTarget, [{ icon: 'trash', label: 'Forget these changes', danger: true, run: clear }]) }, icon('more'))] : null, { crumbs: [['Games', '#/projects']] }),
    game && tabs(game, 'changes'), host,
    h('p', { class: 'muted small-text change-note' }, `This covers scripts. For parts, models and settings, use Undo in Studio (${sys().key}+Z) or File, Version History.`));
}

async function changePage(ctx, id) {
  const c = await get('changes/one', { id });
  const back = c.game && (c.game === 'global' || scopeOf(c.game)) ? link('projects', 'changes', c.game) : '#/projects/changes';
  const put = async (force) => {
    button.disabled = true;
    try {
      const r = await post('changes/restore', { id, force });
      toast(r.already ? 'The script is like this already' : 'The old version is back in Studio');
    } catch (e) {
      if (e.data.newer && !force) { if (await ask({ title: 'Put it back anyway?', text: e.message, yes: 'Put it back', danger: true })) return put(true); } else bad(e);
    } finally { button.disabled = false; }
  };
  const button = h('button', { class: 'btn primary', type: 'button', onclick: async () => { if (await ask({ title: `Put back the old ${short(c.path)}?`, text: `The script in ${c.place.name || 'Studio'} goes back to how it was before this change. Hive keeps the version of now as well.`, yes: 'Put it back' })) put(false); } }, icon('undo', 18), 'Put the old version back');
  const line = ([k, text, a, b]) => (k === '.' ? h('div', { class: 'd-gap' }, count(text, 'line') + ' without changes')
    : h('div', { class: k === '+' ? 'd-new' : k === '-' ? 'd-old' : '' }, h('span', { class: 'd-n' }, a || ''), h('span', { class: 'd-n' }, b || ''), h('span', { class: 'd-k', 'aria-label': k === '+' ? 'Added' : k === '-' ? 'Removed' : null }, k === ' ' ? '' : k), h('code', {}, reveal(text))));
  return h('div', { class: 'page' },
    pageHead(short(c.path), [c.before !== null && h('button', { class: 'btn', type: 'button', onclick: () => copyText(c.before, 'Old version copied') }, icon('copy', 18), 'Copy old version'), c.before !== null && button], { crumbs: [['Games', '#/projects'], ['Script changes', back]], sub: [where(c.path), c.place.name].filter(Boolean).join(', in ') }),
    h('p', { class: 'muted' }, [c.undo ? 'You put an old version back' : c.agent ? `Changed by ${nice(c.agent)}` : 'Changed', ' ' + ago(c.at), c.chat && !c.undo ? [', in ', h('a', { href: link('work', c.chat) }, c.title || 'a chat')] : '', '.']),
    c.why && h('p', {}, 'The agent said: ', c.why),
    c.unsure && h('div', { class: 'note-box bad' }, icon('warn', 18), h('div', {}, 'The connection dropped during this change, so Hive does not know whether it happened. Look at the script in Studio.')),
    c.later > 0 && h('div', { class: 'note-box' }, icon('eye', 18), h('div', {}, `This script was changed ${count(c.later, 'more time', 'more times')} after this.`)),
    c.created && h('div', { class: 'note-box' }, icon('plus', 18), h('div', {}, 'The agent made this script. If you don\'t want it, delete it in Studio.')),
    c.rows ? h('div', { class: 'diff', tabindex: '0', 'aria-label': 'What changed' }, c.rows.map(line)) : h('p', { class: 'muted' }, c.before === null ? 'Hive could not read this script before the change, so there is no old version to show.' : 'Hive could not read the script after the change. The old version is kept.'));
}

export function render(ctx) {
  const [part, id] = ctx.parts;
  if (part === 'change') return changePage(ctx, id);
  if (part === 'changes') return changesPage(ctx, id || '');
  return tasksPage(ctx, id || 'global');
}
