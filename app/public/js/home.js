// Home: write what you want, see the team, carry on where you left off.
import { S, hasAi, h, fill, icon, get, go, link, comb, hexBadge, ago, count, news, syncNow } from './core.js';
import { newBox, nice, awake, useOpenPlace } from './say.js';

const drafts = { get: () => { try { return sessionStorage.getItem('hive:start') || ''; } catch { return ''; } }, set: (v) => { try { sessionStorage.setItem('hive:start', v); } catch { /* private window */ } } };

/* ---------- the team ---------- */
function agentsPart(arrive) {
  const asleep = S.agents.filter((a) => a.paused).length;
  if (!S.agents.length) {
    const crews = S.crews || [];
    return h('section', { 'aria-label': 'Agents' }, h('div', { class: 'home-h' }, h('h2', {}, 'Pick a team to start with'), h('a', { href: '#/agents/new' }, 'All starters')),
      comb([...crews.map((c) => ({ href: '#/agents/new?crew=' + encodeURIComponent(c.id), color: c.color, icon: c.icon, title: c.name, sub: count(c.members.length + 1, 'agent'), label: `${c.name}: ${c.tagline}` })),
        ...(crews.length ? [] : S.templates.filter((t) => !t.lead).map((t) => ({ href: '#/agents/new?template=' + encodeURIComponent(t.id), color: t.color, icon: t.icon, title: nice(t.name), label: t.name }))),
        { href: '#/agents/new', icon: 'plus', title: 'Your own', add: true }], { arrive }));
  }
  return h('section', { 'aria-label': 'Agents' },
    h('div', { class: 'home-h' }, h('h2', {}, 'Chat with your agents'), h('a', { href: '#/agents' }, asleep ? `All agents, ${asleep} paused` : 'All agents')),
    comb([...awake().map((a) => (a.problems?.length ? { href: link('agents', 'edit', a.id), color: 'red', icon: 'warn', title: nice(a.name), sub: 'Needs a fix', label: `${a.name}: ${a.problems[0]}` }
      : { href: '#/work?agent=' + encodeURIComponent(a.id), color: a.color, icon: a.icon || 'agents', title: nice(a.name), sub: h('span', { class: 'chat-pill' }, icon('chat', 14), 'Chat'), label: `Chat with ${nice(a.name)}${a.team?.length ? `, leads ${a.team.length}` : ''}${a.scope === 'global' ? '' : `, ${a.scopeName}`}` })),
      { href: '#/agents/new', icon: 'plus', title: 'New agent', add: true }], { arrive }));
}

/* ---------- the first three steps ---------- */
function firstSteps(used) {
  const ai = hasAi(), st = S.studio, open = st?.on ? st.places : [], studio = open.length > 0 && S.scopes.some((s) => s.path && !s.missing);
  const step = (n, ok, now, title, text, button) => h('li', { class: 'first' + (ok ? ' ok' : now ? ' next' : '') }, h('span', { class: 'first-n', 'aria-hidden': 'true' }, ok ? icon('check', 18) : n), h('div', {}, h('b', {}, title, ok && h('span', { class: 'hidden-text' }, ', done')), h('p', { class: 'muted' }, text)), !ok && button);
  return h('ol', { class: 'firsts', 'aria-label': 'Three steps to start' },
    step(1, ai, true, 'Use your plan', ai ? 'Linked' : 'Claude, ChatGPT or Grok. No paid key needed.', h('a', { class: 'btn' + (ai ? '' : ' primary'), href: '#/connect' }, 'Link a plan')),
    step(2, studio, ai, 'Open Studio', studio ? 'Connected to ' + open[0].name : open.length ? 'Which game do your agents work on?' : 'Open your game in Roblox Studio.', open.length ? h('button', { class: 'btn' + (ai ? ' primary' : ''), type: 'button', onclick: () => useOpenPlace((id) => used(id)) }, open.length === 1 ? 'Use ' + open[0].name : 'Pick your game') : h('button', { class: 'btn' + (ai ? ' primary' : ''), type: 'button', onclick: async () => { await syncNow(true); if (!S.studio?.on) go('connect?part=studio'); } }, 'Connect')),
    step(3, false, ai && studio, 'Say what to build', 'Write it above and press Enter.'));
}

/* ---------- carry on ---------- */
const groupName = (c) => c.agents.map((a) => nice(a.name)).join(', ');
function recentPart(chats) {
  const state = (c) => (S.chat?.waiting?.includes(c.id) ? 'ask' : c.running ? 'busy' : c.unread || '');
  const list = [...chats].sort((a, b) => !!state(b) - !!state(a) || b.when - a.when).slice(0, 5);
  if (!list.length) return null;
  const who = (c) => (c.group && c.agents ? groupName(c) : nice(S.agents.find((a) => a.id === c.agent)?.name || ''));
  return h('section', {}, h('div', { class: 'home-h' }, h('h2', {}, 'Carry on'), h('a', { href: '#/work' }, 'All chats')),
    h('div', { class: 'list' }, list.map((c) => { const s = state(c); return h('a', { class: 'list-item', href: link('work', c.id) }, hexBadge(c.color, c.group ? 'agents' : c.icon || 'chat', 34), h('div', {}, h('b', {}, c.title || 'New chat'), h('p', {}, s === 'ask' ? 'Needs your OK' : s === 'busy' ? 'Working now' : who(c))), s === 'busy' ? h('i', { class: 'pulse' }) : news(s) || h('span', { class: 'muted small-text nowrap' }, ago(c.when))); })));
}

export async function render({ onState }) {
  const box = newBox({ draft: drafts });
  const first = h('div'), agents = h('div'), lower = h('div');
  let chats = await get('chats').catch(() => []);
  let seen = '';
  const paint = () => {
    box.paint();
    // Live updates arrive often. Only redraw when something on this page is different.
    const now = JSON.stringify([S.agents.map((a) => [a.id, a.name, a.color, a.icon, a.scopeName, a.team, a.paused]), S.studio?.on, S.studio?.places, S.scopes.length, hasAi(), chats, S.chat?.waiting]);
    if (now === seen) return;
    const start = !seen;
    seen = now;
    const at = document.activeElement?.closest?.('.home a')?.getAttribute('href');
    const steps = !chats.length && !(hasAi() && S.studio?.on && S.studio.places.length && S.scopes.some((s) => s.path && !s.missing));
    first.closest('.home-start')?.classList.toggle('no-ai', steps && !hasAi()); // the first step says it already
    fill(first, steps && firstSteps(box.game));
    fill(agents, agentsPart(start));
    fill(lower, recentPart(chats));
    if (at) [...document.querySelectorAll('.home a')].find((a) => a.getAttribute('href') === at)?.focus();
  };
  onState(async () => { chats = await get('chats').catch(() => chats); paint(); });
  const el = h('div', { class: 'home' }, h('div', { class: 'page' },
    h('div', {}, h('img', { class: 'home-banner', src: '/img/banner.png', width: 1800, height: 600, alt: 'Hive', draggable: 'false' }), h('section', { class: 'home-start', 'aria-label': 'Start something' }, h('h1', { tabindex: '-1' }, 'What are we building?'), h('div', {}, box.door, box.el), first)), agents, lower));
  paint();
  el.placeCursor = box.end;
  return el;
}
