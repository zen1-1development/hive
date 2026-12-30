// The one box you write in, the same on Home and in every chat, with the quiet choices under it. Also the line about Studio and picking agents.
import { S, h, fill, icon, hexShape, hexBadge, get, post, load, go, act, toast, menu, dialog, ask, link, hasAi, planLine, count, syncNow } from './core.js';

export const nice = (name) => String(name || '').replace(/[-_]+/g, ' ');
const low = (t) => String(t || '').toLowerCase();
const bad = (e) => toast(e.message, { bad: true });
const mates = (a) => (a.team || []).length;
/* Agents that can answer: awake and in order. Those with a team come first. */
export const awake = () => S.agents.filter((a) => !a.paused && !a.problems?.length).sort((a, b) => mates(b) - mates(a) || a.name.localeCompare(b.name));
export const MOST = 6; // agents in one group

/* Agents side by side that would look the same get letters of their name in the hexagon. The agents themselves stay as they are.
   marks(list) -> { id: 'SM' }, only for those that need it. */
export function marks(list) {
  const out = {}, same = Object.groupBy(list, (a) => `${a.color || 'yellow'} ${a.icon || 'agents'}`);
  for (const twins of Object.values(same)) if (twins.length > 1) {
    const used = new Set();
    for (const a of twins) {
      const words = nice(a.name).replace(/[()]/g, '').split(' ').filter(Boolean), all = words.join(''), first = all[0] || '?';
      const tries = [words.length > 1 && first + words[1][0], ...[...all.slice(1)].map((c) => first + c), ...[...'23456789'].map((n) => first + n)].filter(Boolean).map((t) => t[0].toUpperCase() + t[1].toLowerCase());
      if (words.length > 1) tries[0] = tries[0].toUpperCase();
      const mark = tries.find((t) => !used.has(low(t))) || first;
      used.add(low(mark)); out[a.id] = mark;
    }
  }
  return out;
}
export function agentBadge(a, size, mark) {
  const el = hexBadge(a.color || 'yellow', a.icon || 'agents', size);
  if (mark) el.lastChild.replaceWith(h('b', { class: 'hex-mark', 'aria-hidden': 'true' }, mark));
  return el;
}
const games = () => S.scopes.filter((s) => s.path && !s.missing);
export const gameName = (id) => S.scopes.find((s) => s.id === id)?.name || '';

/* ---------- effort ---------- */
const LEVELS = [['low', 'Quick', 'Short thinking, fast answers', ['low']], ['medium', 'Normal', 'Right for most things', ['medium']], ['high', 'Thorough', 'Thinks longer and checks more', ['high']], ['max', 'Best', 'Thinks as long as it can', ['max', 'xhigh']]];
const levelOf = (e) => LEVELS.find(([, , , takes]) => takes.includes(e)) || LEVELS[1];
// What this AI calls it, or '' when it has no such setting.
const effortFor = (level, takes) => (!takes ? level : LEVELS.find(([l]) => l === level)?.[3].find((x) => takes.includes(x)) || '');
function effortMenu(at, now, takes, set) {
  menu(at, [...LEVELS.filter(([l]) => effortFor(l, takes)).map(([l, name, line]) => ({ label: name, hint: line, on: levelOf(now)[0] === l, run: () => set(effortFor(l, takes)) })), { note: 'More effort takes longer and uses more of your plan.' }]);
}

/* ---------- always allow ---------- */
const STILL = 'It still asks before running code, adding assets or clicking in a play test, and when it sees something that could publish or spend.', STILL_CODE = 'It still asks when it sees something that could publish or spend. But it only reads the code, so it can miss something.';
/* Whether code runs without a question too. Off unless the person turned it on. */
const codeOn = (game, options) => (gameOn(game) ? !!S.allow[game].code : options?.allow === 'auto' && !!options.code);
export const stillAsks = (game, options) => (codeOn(game, options) ? STILL_CODE : STILL);
const gameOn = (game) => { const a = S.allow?.[game]; return a === true || !!a?.on; };
const ALLOWS = { ask: 'Ask me', chat: 'Always allow in this chat', game: 'Always allow in ' };
export const allowed = (game, options) => (gameOn(game) ? 'game' : options?.allow === 'auto' ? 'chat' : 'ask');
/* A game from the place that is open in Studio, in one press. done(id) gets the game. */
async function useGame(studio, done) {
  try {
    const r = await post('games/from-place', studio ? { studio } : {});
    if (r.places) { const p = await pickPlace(r.places, 'Which one is your game?'); return p && useGame(p.id, done); }
    await load();
    if (await done(r.game) !== 'said') toast(`${r.name} is ready`);
  } catch (e) { if (e.data?.fix === 'studio') toast(e.message, { bad: true, action: 'Open help', run: () => go('connect?part=studio') }); else bad(e); }
}
export const useOpenPlace = (done) => useGame('', done);
// Open places that no game is linked to yet, and the way to add a game by hand.
const placeItems = (done) => [...(S.studio?.places || []).filter((p) => !games().some((g) => samePlace(S.projects?.[g.path]?.place, p))).map((p) => ({ icon: 'studio', label: `Use ${p.name}`, hint: 'Open in Studio now', run: () => useGame(p.id, done) })), { icon: 'plus', label: 'Add a game', hint: 'From a folder on this computer', run: () => go('projects') }];
const placeHint = (p) => (p.placeId ? 'Place ' + p.placeId : 'Not published yet');
// One press on the right place. Answers with the place, or nothing.
const pickPlace = (places, title, text) => new Promise((done) => {
  const d = dialog({ title, onclose: done, body: [text && h('p', { class: 'muted' }, text), h('div', { class: 'list' }, places.map((p) => h('button', { class: 'list-item', type: 'button', onclick: () => d.close(p) }, icon('studio', 22), h('div', {}, h('b', {}, p.name), h('p', {}, placeHint(p))), h('span', { class: 'btn small' }, 'Use this one'))))], actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel')] });
});
function allowMenu(at, game, now, code, set, add) {
  // Without a game Hive cannot know which place may change, so it would ask all the same.
  if (!game || game === 'global') return menu(at, [{ label: ALLOWS.ask, hint: 'You say yes before anything changes', on: true, run: () => set('ask') }, { note: 'Always allow needs a game, so Hive knows which place may change.' + (games().length || S.studio?.places?.length ? '' : ' Open yours in Studio, or add it here.') }, ...games().map((g) => ({ icon: 'gamepad', label: `Use ${g.name}`, hint: 'Your game', run: () => add(g.id) })), ...placeItems(add)]);
  menu(at, [{ label: ALLOWS.ask, hint: 'You say yes before anything changes', on: now === 'ask', run: () => set('ask') }, { label: ALLOWS.chat, hint: 'Agents carry on by themselves', on: now === 'chat', run: () => set('chat') },
    { label: ALLOWS.game + gameName(game), hint: 'In every chat about this game', on: now === 'game', run: () => set('game') }, ...(now === 'ask' ? [] : [null, { icon: 'code', label: 'Also run code without asking', hint: 'Code can do anything Studio can, and Hive can\'t check it for certain', on: code, run: () => set(now, !code) }]), { note: code ? STILL_CODE : STILL }]);
}

/* ---------- picking agents by their hexagons ---------- */
export function hexes(picked, changed, { most = MOST, only } = {}) {
  const box = h('div', { class: 'hex-grid', role: 'group', 'aria-label': 'Agents' });
  for (const a of awake().filter((x) => !only || only(x))) {
    const b = h('button', { class: 'cell hex-pick', type: 'button', dataset: { c: a.color || 'yellow' }, title: a.description, 'aria-pressed': String(picked.has(a.id)), 'aria-label': nice(a.name), onclick: () => {
      const other = a.scope !== 'global' && awake().find((x) => picked.has(x.id) && x.scope !== 'global' && x.scope !== a.scope);
      if (picked.has(a.id)) picked.delete(a.id); else if (other) return toast(`${nice(a.name)} and ${nice(other.name)} belong to two different games, so they can't share a chat.`); else if (picked.size >= most) return toast(`A group has up to ${most} agents.`); else picked.add(a.id);
      b.setAttribute('aria-pressed', String(picked.has(a.id))); changed?.();
    } }, hexShape(), h('span', { class: 'cell-in' }, icon(a.icon || 'agents', 24), h('b', {}, nice(a.name))), h('span', { class: 'hex-tick' }, icon('check', 14)));
    box.append(b);
  }
  return box;
}
// Answers with a list of ids, or nothing when it was closed.
export const pickAgents = ({ title, text, now = [], yes = 'Done', least = 1, most, only }) => new Promise((done) => {
  const picked = new Set(now), ok = h('button', { class: 'btn primary', type: 'button', onclick: () => d.close([...picked]) }, yes), paint = () => { ok.disabled = picked.size < least; };
  const d = dialog({ title, wide: true, onclose: done, body: [text && h('p', { class: 'muted' }, text), hexes(picked, paint, { most, only })], actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), ok] });
  paint();
  d.el.querySelector('.hex-pick')?.focus();
});

/* ---------- which AI, when there is none ---------- */
const COSTS = { ollama: 'Free, runs on this PC', gemini: 'Free within Google\'s daily limits, unless you turned on billing', custom: 'An AI you added. It may cost money' };
// After a plan was removed, the person says which AI comes next. Also on the AIs page. Null when there is nothing to choose.
export function chooseAi(done) {
  const open = S.connections?.choose, list = (S.connections?.list || []).filter((c) => c.use !== 'pictures');
  if (!open || !list.length) return null;
  const el = h('div', { class: 'choose-ai', role: 'group', 'aria-label': 'Which AI comes next?' }, h('p', {}, h('b', {}, `${open.was} is not linked any more. Which AI should your agents use now?`)),
    list.map((c) => h('div', { class: 'choose-row' }, h('div', {}, h('b', {}, c.name), h('p', { class: 'muted small-text' }, c.plan ? 'Uses your plan' : COSTS[c.kind] || 'Your key. It costs money for each message')),
      h('button', { class: 'btn small', type: 'button', 'aria-label': `Use ${c.name}`, onclick: async () => {
        el.inert = true;
        try { await post('connection/choose', { id: c.id }); await load(); toast(`Your agents use ${c.name} now`); done?.(); } catch (e) { el.inert = false; bad(e); }
      } }, 'Use this one'))), h('a', { class: 'small-text', href: '#/connect' }, 'Or link a plan again'));
  return el;
}
// Right above the box, while nobody can answer. shut(agents) is true while nothing can be sent.
export function gate(done) {
  const el = h('div', { class: 'gate', hidden: true });
  let seen = '';
  return { el,
    shut(who) {
      const why = !hasAi() ? 'none' : S.connections.choose && who.some((a) => !a.ai) ? 'choose' : '', now = why && JSON.stringify([why, S.connections?.choose, S.connections?.list?.map((c) => [c.id, c.name, c.use])]);
      if (now !== seen) {
        seen = now;
        fill(el, why === 'none' ? h('div', { class: 'need-ai', role: 'status' }, icon('plug', 18), h('span', {}, 'To chat, link the Claude, ChatGPT or Grok plan you already pay for.'), h('a', { class: 'btn small primary', href: '#/connect' }, 'Link a plan')) : why ? chooseAi(done) : null);
      }
      el.hidden = !why;
      return !!why;
    },
    show: () => el.querySelector('a, button')?.focus() };
}

/* ---------- the box ----------
   o: { text, saved(text), place, choices() -> [{ key, face, label, title, on, open(button) }], people() -> agents for the at-sign, onpeople(agent), send(text), stop(), shut() } */
export const toEnd = (box) => { box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length); };
export function sayBox(o) {
  const text = h('textarea', { class: 'say-text', rows: 1, id: 'say', 'aria-label': 'Message', autofocus: true, value: o.text || '', 'aria-controls': 'say-people', 'aria-autocomplete': 'list',
    oninput: () => { o.saved(text.value); note.textContent = ''; ready(); people(); }, onclick: () => people(), onblur: () => setTimeout(() => shutPeople(), 120), onkeydown: keys });
  const note = h('span', { class: 'say-note', role: 'status' });
  const doSend = h('button', { class: 'btn primary icon say-go', type: 'button', 'aria-label': 'Send', title: 'Send (Enter). Shift+Enter makes a new line.', onclick: () => send() }, icon('send', 20));
  const doStop = h('button', { class: 'btn icon say-go say-stop', type: 'button', hidden: true, 'aria-label': 'Stop', title: 'Stop', onclick: async () => { doStop.disabled = true; try { await o.stop(); } catch (e) { bad(e); } doStop.disabled = false; text.focus({ preventScroll: true }); } }, icon('stop', 20));
  const row = h('div', { class: 'say-choices' }), uses = h('div', { class: 'uses' });
  const list = h('div', { class: 'say-people', id: 'say-people', role: 'listbox', 'aria-label': 'Agents', hidden: true });
  const el = h('div', { class: 'sayer' }, list, h('div', { class: 'say-box', onclick: (e) => { if (e.target === e.currentTarget) text.focus(); } }, text, doStop, doSend), h('div', { class: 'say-under' }, row, note, uses));
  let sending = false, running = false, seen = '', hits = [], at = 0, from = -1;

  function ready() { const shut = o.shut(); doSend.disabled = sending || shut || !text.value.trim(); doSend.hidden = running; doStop.hidden = !running; }
  async function send() {
    const words = text.value.trim(), sent = text.value;
    if (!words || sending) return;
    if (running) { note.textContent = 'Still working. Send this when it is done, or press Stop.'; return; }
    if (o.shut()) { if (!hasAi()) note.textContent = 'Link a plan first.'; o.show?.(); return; }
    sending = true; ready();
    try { await o.send(words); text.value = text.value.startsWith(sent) ? text.value.slice(sent.length).trimStart() : text.value; o.saved(text.value); } catch (e) { bad(e); } // what was typed meanwhile stays
    sending = false; ready();
  }

  /* an at-sign offers the agents */
  function people() {
    const before = text.value.slice(0, text.selectionStart), m = /(^|\s)@([\w-]*)$/.exec(before);
    if (!m) return shutPeople();
    from = before.length - m[2].length - 1;
    hits = o.people().filter((a) => low(a.name).includes(low(m[2])) || low(nice(a.name)).startsWith(low(m[2]))).slice(0, 7);
    if (!hits.length) return shutPeople();
    at = 0; paintPeople();
  }
  function paintPeople() {
    fill(list, hits.map((a, i) => h('div', { class: 'say-person', id: 'say-p' + i, role: 'option', 'aria-selected': String(i === at), onpointerdown: (e) => { e.preventDefault(); choose(a); } }, hexBadge(a.color, a.icon || 'agents', 28), h('b', {}, nice(a.name) + (o.people().some((x) => x.id !== a.id && low(x.name) === low(a.name)) ? ` (${a.scopeName})` : '')), h('span', { class: 'muted' }, a.description))));
    list.hidden = false;
    text.setAttribute('aria-activedescendant', 'say-p' + at);
  }
  function shutPeople() { hits = []; list.hidden = true; text.removeAttribute('aria-activedescendant'); }
  function choose(a) {
    const end = text.selectionStart, name = `@${a.name} `;
    text.setRangeText(name, from, end, 'end');
    shutPeople(); o.saved(text.value); ready(); o.onpeople?.(a); text.focus();
  }
  function keys(e) {
    if (hits.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; return paintPeople(); }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); return choose(hits[at]); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return shutPeople(); }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  }

  function paint(line) {
    if (o.place) { const p = o.place(); if (text.placeholder !== p) text.placeholder = p; }
    const all = o.choices().filter(Boolean), now = JSON.stringify(all.map((c) => [c.key, c.label, c.on, c.sig]));
    if (now !== seen) {
      seen = now;
      const was = row.contains(document.activeElement) && document.activeElement.dataset.key;
      fill(row, all.map((c) => h('button', { class: 'say-choice' + (c.on ? ' on' : ''), type: 'button', dataset: { key: c.key }, title: c.title, 'aria-label': `${c.title}: ${c.label}`, 'aria-haspopup': 'true', disabled: c.fixed, onclick: (e) => c.open(e.currentTarget) }, c.face, h('span', {}, c.label), !c.fixed && icon('down', 13))));
      if (was) row.querySelector(`[data-key="${was}"]`)?.focus();
    }
    if (line !== undefined) fill(uses, line);
    ready();
  }
  return { el, text, note, paint, ready, focus: () => text.focus({ preventScroll: true }), end: () => toEnd(text), set(t) { text.value = t; o.saved(t); ready(); toEnd(text); }, working(on) { if (running !== on) { running = on; if (!on) note.textContent = ''; } ready(); } };
}
const faces = (list, all = list) => { const m = marks(all); return h('span', { class: 'say-faces' }, list.slice(0, 3).map((a) => agentBadge(a, 22, m[a.id]))); };

/* ---------- what a new chat starts with. Home and a new chat share it ---------- */
const store = (k, v) => { try { if (v === undefined) return JSON.parse(sessionStorage.getItem(k) || 'null'); sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } return null; };
export const fresh = Object.assign({ who: [], touched: false, game: null, effort: '', allow: 'ask', code: false, crew: '' }, store('hive:new'));
const keep = (patch) => { Object.assign(fresh, patch); store('hive:new', fresh); };
export const newWith = (ids) => keep({ who: ids, touched: true });
const lastLead = () => { try { return localStorage.getItem('hive:lead') || ''; } catch { return ''; } };
export function whoNow() {
  const all = awake(), who = fresh.who.map((id) => all.find((a) => a.id === id)).filter(Boolean);
  return who.length ? who : [all.find((a) => a.id === lastLead()) || all[0]].filter(Boolean);
}
const crewNow = () => (S.crews || []).find((c) => c.id === fresh.crew) || S.crews?.[0];
// The game: of the agents, else the one that was picked, else the only one, or the one that is open in Studio.
export function gameNow() {
  const own = whoNow().find((a) => a.scope !== 'global')?.scope;
  if (own) return own;
  const all = games();
  if (fresh.game !== null) return all.some((g) => g.id === fresh.game) ? fresh.game : '';
  const open = S.studio?.places?.length === 1 && all.find((g) => samePlace(S.projects?.[g.path]?.place, S.studio.places[0]));
  return open ? open.id : all.length === 1 ? all[0].id : '';
}
// o: { draft: { get, set }, changed(), group } - group: at least two agents have to be picked.
//  The box for something new.
export function newBox(o) {
  const door = gate(() => box.focus());
  const pick = async () => { const ids = await pickAgents({ title: 'Who should be in the chat?', text: `Press up to ${MOST} agents.`, now: whoNow().map((a) => a.id) }); if (ids) { keep({ who: ids, touched: true }); changed(); } box.focus(); };
  const few = () => o.group && fresh.who.length < 2;
  const who = () => {
    if (few()) return { key: 'who', label: 'Pick agents', title: 'Who', face: icon('agents', 16), open: pick };
    if (!awake().length) { const c = crewNow(); return c && { key: 'who', label: c.name, title: 'Your first team', face: hexBadge(c.color, c.icon, 22), open: (b) => menu(b, S.crews.map((x) => ({ badge: x, label: x.name, hint: x.tagline, on: x === c, run: () => { keep({ crew: x.id }); changed(); } }))) }; }
    const w = whoNow(), all = awake();
    return { key: 'who', label: w.length === 1 ? nice(w[0].name) : w.length === all.length ? 'Everyone' : count(w.length, 'agent'), title: 'Who', sig: w.map((a) => [a.id, a.color, a.icon]), face: faces(w), open: (b) => menu(b, [
      ...all.slice(0, 7).map((a) => ({ badge: a, label: nice(a.name), hint: mates(a) ? `Leads ${count(mates(a), 'teammate')}` : '', on: w.length === 1 && w[0].id === a.id, run: () => { keep({ who: [a.id], touched: true }); try { localStorage.setItem('hive:lead', a.id); } catch { /* private window */ } changed(); box.focus(); } })),
      all.length > 1 && null, all.length > 1 && all.length <= MOST && new Set(all.map((a) => a.scope).filter((x) => x !== 'global')).size < 2 && { icon: 'agents', label: 'Everyone', on: w.length === all.length && all.length > 1, run: () => { keep({ who: all.map((a) => a.id), touched: true }); changed(); box.focus(); } },
      all.length > 1 && { icon: 'comb', label: all.length > 7 ? 'Another one, or several' : 'Several agents', run: pick }].filter((x) => x !== false)) };
  };
  const choices = () => {
    const g = gameNow(), own = whoNow().some((a) => a.scope !== 'global'), all = games(), allow = gameOn(g) ? 'game' : g ? fresh.allow : 'ask', effort = fresh.effort || whoNow()[0]?.effort; // nothing picked: as set for the agent
    return [who(),
      (all.length > 0 || S.studio?.places?.length > 0) && { key: 'game', label: g ? gameName(g) : 'No game', title: 'Game', face: icon('gamepad', 16), fixed: own, open: (b) => menu(b, [...all.map((x) => ({ icon: 'gamepad', label: x.name, on: x.id === g, run: () => { keep({ game: x.id }); changed(); } })), { icon: 'minus', label: 'No game', on: !g, run: () => { keep({ game: '' }); changed(); } }, null, ...placeItems((id) => { keep({ game: id }); changed(); })]) },
      { key: 'effort', label: levelOf(effort)[1], title: 'Effort', face: icon('gauge', 16), open: (b) => effortMenu(b, effort, null, (e) => { keep({ effort: e }); changed(); }) },
      { key: 'allow', label: allow === 'ask' ? 'Ask me' : 'Always allow', title: 'Changes', on: allow !== 'ask', face: icon('shield', 16), open: (b) => allowMenu(b, g, allow, codeOn(g, { allow: allow === 'ask' ? 'ask' : 'auto', code: fresh.code }), async (v, code = false) => { if (!await setAllow(g, v, allow, '', code)) return; keep({ allow: v === 'chat' ? 'chat' : 'ask', code: v === 'chat' && code }); changed(); }, (id) => { keep({ game: id }); changed(); }) }];
  };
  const picked = {};
  async function begin(words) {
    if (few()) throw new Error('Pick two or more agents for the group first.');
    let all = awake();
    if (!all.length) { // the first time: the team is made on the way
      const c = crewNow();
      if (!c) return go('agents/new');
      const r = await post('crew/create', { crew: c.id, scope: 'global', ai: '' });
      await load(); all = awake(); keep({ who: [r.lead], touched: false });
    }
    const said = all.filter((a) => new RegExp(`(^|\\s)@${a.name.replace(/[^\w-]/g, '\\$&')}(?![\\w-])`, 'i').test(words)).filter((a, i, l) => { const twins = l.filter((x) => low(x.name) === low(a.name)), who = whoNow().map((x) => x.id); return a === (twins.find((x) => x.id === picked[low(a.name)]) || twins.find((x) => who.includes(x.id)) || twins[0]); }).map((a) => a.id); // two with one name: the one that was picked in the list
    const ids = [...new Set(said.length && !fresh.touched ? said : [...whoNow().map((a) => a.id), ...said])].slice(0, MOST), game = gameNow();
    await linkOpen(game, fresh.allow === 'chat');
    const { id } = await post('chat/new', ids.length > 1 ? { agents: ids, project: game } : { agent: ids[0], project: game });
    const set = {};
    if (fresh.effort) { const e = effortFor(levelOf(fresh.effort)[0], (await get('chat', { id })).options?.efforts); if (e) set.effort = e; }
    if (game && fresh.allow === 'chat') Object.assign(set, { allow: 'auto', code: !!fresh.code });
    if (Object.keys(set).length) await post('chat/options', { id, ...set });
    try { await post('chat/send', { id, text: words, ...(ids.length > 1 && !said.length ? { to: 'all' } : {}) }); } catch (e) { sessionStorage.setItem('hive-draft:' + id, words); bad(e); }
    keep({ who: ids.length > 1 ? [] : ids, touched: false, allow: 'ask', code: false }); // one chat only
    go('work/' + encodeURIComponent(id));
  }
  const box = sayBox({ text: o.draft.get(), saved: o.draft.set, place: () => { const w = whoNow(); return o.place || (w.length > 1 || o.group ? 'Message the group' : w[0] ? `Message ${nice(w[0].name)}` : 'What do you want to build?'); }, choices, people: awake, onpeople: (a) => { picked[low(a.name)] = a.id; }, send: begin, shut: () => door.shut(whoNow()), show: door.show });
  const paint = () => box.paint(whoNow()[0] ? planLine(whoNow()[0]) : null);
  function changed() { paint(); o.changed?.(); }
  paint();
  return { ...box, door: door.el, paint, game: (id) => { keep({ game: id }); changed(); } };
}
// Turns always allow on or off. before: how it was. Answers whether it was done.
export async function setAllow(game, v, before, chat, code = false) {
  try {
    if (v !== 'ask' && !await surePlace(game)) return false;
    if (v === 'game') { await post('allow', { game, on: true, code }); await load(); if (before !== 'game' && !document.querySelector('.top-line .allow-sign')) toast(`Agents carry on by themselves in ${gameName(game)}`); }
    else if (before === 'game') { await post('allow', { game, on: false, code: false }); await load(); }
    if (chat) await post('chat/options', { id: chat, allow: v === 'chat' ? 'auto' : 'ask', code: v === 'chat' && code });
    return true;
  } catch (e) { bad(e); return false; }
}

/* ---------- the choices of a chat that goes on ----------
   o: { chat() -> { id, project, options, running }, who() -> agents, to() , set(to), members() } */
export function chatChoices(o) {
  const c = o.chat(), w = o.who(), group = w.length > 1, to = o.to(), one = w.find((a) => a.id === to), allow = allowed(c.project, c.options), takes = c.options?.efforts;
  const setTo = (v) => o.set(v);
  const effort = c.options?.effort || (group ? '' : w[0]?.effort);
  return [
    { key: 'who', label: !group ? nice(w[0]?.name) : one ? nice(one.name) : to === 'all' ? 'Everyone' : 'Who fits', title: group ? 'Who answers' : 'Who', sig: w.map((a) => [a.id, a.color, a.icon]), face: faces(one ? [one] : w, w), open: (b) => menu(b, group
      ? [{ icon: 'agents', label: 'Everyone', hint: 'Each answers once, in turn', on: to === 'all', run: () => setTo('all') }, { icon: 'chat', label: 'Who fits', hint: 'The one you name with @, or who spoke last', on: to === 'auto', run: () => setTo('auto') }, null, ...w.map((a) => ({ badge: a, label: nice(a.name), on: to === a.id, run: () => setTo(a.id) })), null, { icon: 'plus', label: 'Change the group', run: o.members }]
      : [{ badge: w[0], label: nice(w[0]?.name), on: true, run: () => {} }, { icon: 'plus', label: 'Add another agent', run: o.members }]) },
    c.project && { key: 'game', label: gameName(c.project) || 'A game', title: 'Game', face: icon('gamepad', 16), fixed: true },
    c.options && takes?.length > 0 && { key: 'effort', label: levelOf(effort)[1], title: 'Effort', face: icon('gauge', 16), open: (b) => effortMenu(b, effort, takes, (effort) => post('chat/options', { id: c.id, effort }).catch(bad)) },
    c.options && { key: 'allow', label: allow === 'ask' ? 'Ask me' : 'Always allow', title: 'Changes', on: allow !== 'ask', face: icon('shield', 16), open: (b) => allowMenu(b, c.project, allow, codeOn(c.project, c.options), (v, code) => setAllow(c.project, v, allow, c.id, code), (id) => { keep({ game: id, who: w.filter((a) => !a.gone).map((a) => a.id), touched: true }); toast(`This is a new chat about ${gameName(id)}. The old one stays without a game.`); go('work'); return 'said'; }) },
  ];
}

/* ---------- one line about Studio, and whether it asks ---------- */
const samePlace = (a, b) => !!a && !!b && (a.placeId ? String(a.placeId) === String(b.placeId) : a.name === b.name);
const plainName = (t) => low(t).replace(/\W+/g, '');
const sameName = (place, s) => plainName(place.name) === plainName(s.name);
const guessed = { // games that Hive linked by the name of the place, so nobody has looked at it yet
  get all() { try { return JSON.parse(localStorage.getItem('hive:guessed') || '[]'); } catch { return []; } },
  set(path, on) { try { localStorage.setItem('hive:guessed', JSON.stringify([...this.all.filter((x) => x !== path), ...(on ? [path] : [])])); } catch { /* private window */ } },
};
const linkPlace = (s, p) => { guessed.set(s.path, false); return act('project/place', { path: s.path, place: { name: p.name, placeId: p.placeId } }, 'Linked to ' + p.name); };
// The one open place has the name of the game: on a normal message they are linked. Not while always allow is on, because a copy can have the same name.
export async function linkOpen(game, auto) {
  const s = S.scopes.find((x) => x.id === game), p = S.studio?.places?.length === 1 && S.studio.places[0];
  if (!s?.path || !p || auto || gameOn(game) || S.projects?.[s.path]?.place || !sameName(p, s)) return;
  try { await post('project/place', { path: s.path, place: { name: p.name, placeId: p.placeId } }); guessed.set(s.path, true); await load(); } catch { /* the line on top still offers it */ }
}
// Before always allow: the person has seen which place it is about, and pressed it. False when they did not.
async function surePlace(game) {
  const s = S.scopes.find((x) => x.id === game);
  if (!s?.path) return true;
  const mine = S.projects?.[s.path]?.place, places = S.studio?.places || [];
  if (mine && !guessed.all.includes(s.path)) return true;
  if (!mine && !places.length) { toast('Open this game in Studio first, so Hive knows which place may change.', { bad: true }); return false; }
  const p = await pickPlace(mine ? [mine] : places, `Which place is ${s.name}?`, 'Agents then change this place by themselves. A copy can have the same name, so look at the number.');
  if (!p) return false;
  if (!mine) await post('project/place', { path: s.path, place: { name: p.name, placeId: p.placeId } });
  guessed.set(s.path, false);
  await load();
  return true;
}
export function studioSays(game, auto) {
  const st = S.studio, s = S.scopes.find((x) => x.id === game), places = st?.places || [], mine = s?.path && S.projects?.[s.path]?.place;
  if (!st) return null;
  const help = () => go('connect?part=studio');
  if (!st.installed) return { text: 'Roblox Studio is not installed', label: 'Get Studio', href: 'https://create.roblox.com' };
  if (!st.on) return { text: 'Open your game in Roblox Studio', label: 'Connect', run: async () => { await syncNow(true); if (!S.studio?.on) help(); } };
  if (mine) return places.some((p) => samePlace(mine, p)) ? { on: true, text: 'Connected to ', place: mine.name } : { text: `Open ${mine.name} in Roblox Studio`, label: 'Look again', run: () => syncNow(true) };
  if (places.length === 1) return { on: true, text: 'Connected to ', place: places[0].name, ...(s?.path && (!sameName(places[0], s) || auto) ? { label: `Use it for ${s.name}`, run: () => linkPlace(s, places[0]) } : {}) };
  if (!places.length) return { text: 'Open your game in Roblox Studio', label: 'Look again', run: () => syncNow(true) };
  return { text: `${places.length} games are open in Studio`, label: s?.path ? `Which one is ${s.name}?` : '', pick: s?.path && places.map((p) => ({ icon: 'studio', label: p.name, hint: p.placeId ? 'Place ' + p.placeId : 'Not published yet', run: () => linkPlace(s, p) })) };
}
export function topLine({ game, allow, still, off }) {
  const el = h('div', { class: 'top-line' });
  let seen = '';
  return { el, paint() {
    const a = allow ? allow() : 'ask', s = studioSays(game(), a !== 'ask'), now = JSON.stringify([s, a, game()]);
    if (now === seen) return;
    seen = now;
    const mine = el.contains(document.activeElement);
    fill(el, s && h('span', { class: 'studio-says', role: 'status' }, h('i', { class: 'dot' + (s.on ? ' on' : ''), 'aria-hidden': 'true' }), h('span', {}, s.text, s.place && h('b', {}, s.place))),
      s?.label && (s.href ? h('a', { class: 'btn small', href: s.href, target: '_blank', rel: 'noopener noreferrer' }, s.label) : h('button', { class: 'btn small', type: 'button', onclick: async (e) => { const b = e.currentTarget; if (s.pick) return menu(b, s.pick); b.disabled = true; await s.run(); b.disabled = false; } }, s.label)),
      a !== 'ask' && h('button', { class: 'allow-sign', type: 'button', title: `${a === 'game' ? 'On for this game' : 'On for this chat'}. ${still()}`, 'aria-label': 'Always allow is on. Turn it off', onclick: off }, icon('shield', 15), 'Always allow', icon('close', 14)));
    if (mine) el.querySelector('button, a')?.focus();
  } };
}

/* ---------- what changed in the game, with the way back ---------- */
const short = (p) => p.split('.').at(-1);
export async function undoChange(c, force) {
  try { const r = await post('changes/restore', { id: c.id, force }); toast(r.already ? 'It is like that already' : `${short(c.path)} is back to how it was`); return true; } catch (e) {
    if (e.data?.newer && !force) { if (await ask({ title: 'Undo it anyway?', text: e.message, yes: 'Undo', danger: true })) return undoChange(c, true); } else bad(e);
    return false;
  }
}
export function changed(list, all, done) {
  return h('section', { class: 'changed', 'aria-label': 'What changed' }, h('p', { class: 'changed-head' }, icon('check', 16), list.length === 1 ? '1 script changed' : `${list.length} scripts changed`), list.map((c) => {
    const undone = all.some((x) => x.undo === c.id);
    const b = c.kept && !undone && h('button', { class: 'btn small', type: 'button', 'aria-label': 'Undo ' + short(c.path), onclick: async () => { b.disabled = true; if (await undoChange(c)) done(); else b.disabled = false; } }, icon('undo', 15), 'Undo');
    return h('div', { class: 'changed-row' }, h('a', { href: link('projects', 'change', c.id), title: 'See what changed' }, h('b', {}, short(c.path)), h('span', { class: 'muted' }, c.why || (c.created ? 'New script' : ''))), undone ? h('span', { class: 'muted small-text' }, 'Undone') : c.created ? h('span', { class: 'tag' }, 'New') : null, b);
  }));
}
