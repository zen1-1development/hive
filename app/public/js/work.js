// Chat (#/work): talk to an agent, read along, and see its team light up beside it.
import { idle, HOLDS, S, h, fill, icon, hexShape, get, post, load, link, go, toast, menu, dialog, ask, count, empty, copyText, leave, planLine, USAGE, news, setTitle, placeOf, allowEnded } from './core.js';
import { sayBox, newBox, newWith, fresh, whoNow, gameNow, gameName, awake, hexes, pickAgents, linkOpen, marks, agentBadge, gate, topLine, chatChoices, setAllow, allowed, changed, MOST, stillAsks } from './say.js';
import { md, code, reveal } from './md.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const nice = (name) => String(name || '').replace(/[-_]+/g, ' ');
const key = (name) => String(name || '').toLowerCase();
// The first real paragraph, for one line on a card.
const gist = (t) => plain(String(t || '').split(/\n\s*\n/).find((p) => p.trim() && !/^\s*(#|\||```|~~~|[-*_]{3,}\s*$)/.test(p)) || t).slice(0, 240);
const brief = (t) => plain(t).replace(/^(goal|task)\s*:\s*(.)/i, (_m, _w, c) => c.toUpperCase()); // what was asked, for one line
const plain = (t) => String(t || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim();

/* ---------- what it costs ----------
   Always "about": the bill of the AI company is what counts. A price nobody knows is left out, never guessed. */
const num = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
export const short = (n) => (n < 1000 ? String(n) : n < 999500 ? (n / 1000).toFixed(n < 9950 ? 1 : 0) + 'k' : (n / 1e6).toFixed(1) + 'M').replace('.0', '');
export const money = (n) => (n > 0 && n < 0.01 ? 'under $0.01' : `about $${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
// { words: 'about $0.12', tokens: '41k tokens read, ...' }, or null while nothing was used. Old chats know only { in, out }.
export function costOf(u) {
  const read = num(u?.in), out = num(u?.out), cached = Math.min(read, num(u?.cached)), pics = num(u?.pictures), priced = Number.isFinite(u?.cost) && u.cost >= 0;
  if (!read && !out && !pics && !num(u?.cost)) return null;
  const drawn = pics > 0 && count(pics, 'picture'), all = [read + out > 0 && `${short(read + out)} tokens`, drawn].filter(Boolean).join(', ');
  // Some of it can be from an AI whose price is not known. Then the money is only a part, and says so.
  const part = priced && u.known === false;
  return { priced: priced && !(part && !u.cost), part: part && u.cost > 0, words: !priced || (part && !u.cost) ? all : u.cost === 0 ? (num(u.plan?.requests ?? u.plan) ? 'in your plan' : 'free') : money(u.cost) + (part ? ' and more' : ''), read, cached, out,
    tokens: [read + out > 0 && `${short(read)} tokens read${cached ? ` (${short(cached)} from cache)` : ''}, ${short(out)} written`, drawn].filter(Boolean).join(', ') };
}

/* Someone in a team: same project first, then All projects. */
function person(ref, scope) {
  const all = S.agents.filter((a) => a.id === ref || key(a.name) === key(ref));
  return all.find((a) => a.id === ref) || all.find((a) => a.scope === scope) || all.find((a) => a.scope === 'global') || all[0] || { name: String(ref || 'Agent'), color: 'yellow', icon: 'agents', team: [] };
}
const teamOf = (a) => (a?.team || []).map((n) => person(n, a.scope)).filter((x) => x.id && !x.paused);
const badge = agentBadge;

/* What you typed stays while you look at other pages, and after a reload. Home uses the same two for its own box. */
const slot = (k) => (k === 'new' ? 'hive:start' : 'hive-draft:' + k);
const drafts = {
  get(k) { try { return sessionStorage.getItem(slot(k)) || ''; } catch { return ''; } },
  set(k, v) { try { if (v) sessionStorage.setItem(slot(k), v); else sessionStorage.removeItem(slot(k)); } catch { /* private window */ } },
};
const remember = {
  project: '', comb: '',
  get lead() { try { return localStorage.getItem('hive:lead') || ''; } catch { return ''; } }, set lead(v) { try { localStorage.setItem('hive:lead', v); } catch { /* private window */ } },
};

let dispose = null; // ends the chat that was open before
export async function render(ctx) {
  dispose?.();
  dispose = null;
  return ctx.parts[0] ? chat(ctx, ctx.parts[0]) : ctx.query.agent && !ctx.query.new ? carryOn(ctx) : start(ctx);
}

/* ---------- the team as a honeycomb ----------
   One element per agent. Everything that moves is a transform, everything that lights up is an opacity. */
const RING = [[1, 0], [-1, 0], [0, -1], [1, -1], [-1, 1], [0, 1]];
const SPOTS = { 1: [0], 2: [1, 0], 3: [2, 0, 4], 4: [2, 3, 4, 5], 5: [2, 3, 0, 5, 1] };
const STEP = 114;
const at = ([q, r]) => [STEP * (q + r / 2), STEP * 0.866 * r + Math.max(0, r) * 15]; // room for the names below
const far = (c) => Math.hypot(...at(c));
const OUTER = [];
for (let q = -3; q <= 3; q++) for (let r = -3; r <= 3; r++) if (far([q, r]) > STEP * 1.1) OUTER.push([q, r]);
OUTER.sort((a, b) => far(a) - far(b) || Math.abs(a[1]) - Math.abs(b[1]));

const spring = () => getComputedStyle(document.documentElement).getPropertyValue('--spring') || 'ease-out';

function teamComb({ onpick } = {}) {
  const field = h('div', { class: 'hivecomb-in' });
  const box = h('div', { class: 'hivecomb', role: 'group', 'aria-label': 'Team' }, field);
  const bees = new Map(); // name -> { el, cell, from, wire, now }
  let head = '', strip = false, wide = 0;

  function bee(a, isLead) {
    const face = () => [hexShape(), icon(a.icon || 'agents', isLead ? 34 : 24)];
    const el = h('a', { class: 'bee' + (isLead ? ' lead' : ''), dataset: { c: a.color || 'yellow' }, href: a.id ? link('agents', 'edit', a.id) : '#/agents', onclick: (e) => { if (onpick?.(a)) e.preventDefault(); } },
      h('span', { class: 'bee-glow' }), h('span', { class: 'bee-off' }, face()), h('span', { class: 'bee-on' }, face()), h('span', { class: 'bee-mark' }, icon('check', 14)), h('span', { class: 'bee-name' }, nice(a.name)));
    el.setAttribute('aria-label', nice(a.name));
    return el;
  }
  const wire = () => h('span', { class: 'wire' }, h('i'), h('u'), h('b'));
  const taken = (c) => [...bees.values()].some((b) => b.cell[0] === c[0] && b.cell[1] === c[1]);

  function lay(first) {
    const list = [...bees.values()];
    if (!list.length || !wide) return;
    if (strip) {
      list.forEach((b, i) => { b.el.style.transform = `translate(${(i ? 48 + (i - 1) * 36 : 0) + 22}px, 0px) scale(${b.key === head ? 0.42 : 0.48})`; });
      return;
    }
    const xy = list.map((b) => at(b.cell));
    const x0 = Math.min(...xy.map((p) => p[0])), x1 = Math.max(...xy.map((p) => p[0])), y0 = Math.min(...xy.map((p) => p[1])), y1 = Math.max(...xy.map((p) => p[1]));
    const k = Math.min(1, (wide - 8) / (x1 - x0 + 96), 380 / (y1 - y0 + 96));
    const cx = (x0 + x1) / 2, was = box.offsetHeight, tall = Math.max(150, Math.round((y1 - y0 + 130) * k));
    const cy = (y0 + y1) / 2 - tall / 2 / k; // measured from the top, so a taller comb never makes it jump
    if (was !== tall) {
      box.style.height = tall + 'px';
      if (!first && !calm.matches && !box.classList.contains('still')) for (let el = box.nextElementSibling; el; el = el.nextElementSibling) el.animate([{ transform: `translateY(${was - tall}px)` }, { transform: 'none' }], { duration: 640, easing: spring() });
    }
    list.forEach((b, i) => {
      const x = (xy[i][0] - cx) * k, y = (xy[i][1] - cy) * k;
      b.x = x; b.y = y;
      b.el.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
      if (first) b.el.style.setProperty('--i', i);
    });
    for (const b of list) {
      const p = b.from && bees.get(b.from);
      if (!p || !b.wire) continue;
      const dx = b.x - p.x, dy = b.y - p.y, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      const r0 = (b.from === head ? 46 : 32) * k, r1 = 31 * k, len = Math.max(4, d - r0 - r1);
      b.wire.style.setProperty('--len', len + 'px');
      b.wire.style.transform = `translate(${p.x + Math.cos(a) * r0}px, ${p.y + Math.sin(a) * r0}px) rotate(${a}rad)`;
    }
  }
  function join(a, from, cell) {
    const k = key(a.name);
    const b = { key: k, el: bee(a, !from), cell, from: from || null, wire: from ? wire() : null };
    b.el.classList.toggle('up', cell[1] < 0); // names sit on the outside, away from the lines
    bees.set(k, b);
    const p = from && bees.get(from);
    b.el.style.transform = p?.x !== undefined ? `translate(${p.x}px, ${p.y}px) scale(.2)` : 'scale(.2)';
    b.el.classList.add('new');
    if (b.wire) { field.prepend(b.wire); b.wire.classList.add('new'); }
    field.append(b.el);
    return b;
  }
  const settle = (list, slow) => {
    void field.offsetWidth;
    lay(slow);
    for (const b of list) { b.el.classList.remove('new'); b.wire?.classList.remove('new'); }
  };
  const watch = new ResizeObserver(() => {
    const w = box.clientWidth, s = getComputedStyle(box).getPropertyValue('--strip').trim() === '1';
    if (w === wide && s === strip) return;
    const first = !wide;
    wide = w; strip = s;
    box.classList.toggle('strip', s);
    if (s) box.style.height = '';
    if (first) { box.classList.add('still'); lay(); void box.offsetWidth; box.classList.remove('still'); if (!box.dataset.quiet) requestAnimationFrame(open); else open(); } else lay();
  });
  let fresh = [];
  const open = () => { const list = fresh; fresh = []; settle(list, true); };
  watch.observe(box);

  return {
    el: box,
    // Shows this lead with its team. Runs again when the team changes.
    lead(a, quiet) {
      const names = teamOf(a);
      const sig = JSON.stringify([a.id, a.name, a.color, a.icon, names.map((n) => [n.name, n.color, n.icon])]);
      if (sig === box.dataset.sig) return;
      box.dataset.sig = sig;
      if (quiet) box.dataset.quiet = '1';
      box.setAttribute('aria-label', 'Team of ' + nice(a.name));
      bees.clear();
      field.replaceChildren();
      head = key(a.name);
      const made = [join(a, null, [0, 0])];
      const spots = SPOTS[names.length] || [0, 1, 2, 3, 4, 5];
      names.forEach((n, i) => { if (key(n.name) !== head) made.push(join(n, head, i < spots.length ? RING[spots[i]] : OUTER.find((c) => !taken(c)) || [9, i])); });
      if (quiet) box.classList.add('still');
      if (wide) settle(made, true); else fresh = made;
      if (quiet) requestAnimationFrame(() => requestAnimationFrame(() => box.classList.remove('still')));
    },
    // Someone from a teammate's own team turns up once they get a job.
    meet(a, from) {
      const k = key(a.name), f = bees.has(key(from)) ? key(from) : head;
      if (bees.has(k)) return;
      const [px, py] = bees.get(f).cell;
      const cell = RING.map(([q, r]) => [px + q, py + r]).filter((c) => !taken(c)).sort((x, y) => far(y) - far(x) || Math.abs(x[1]) - Math.abs(y[1]))[0] || OUTER.find((c) => !taken(c)) || [4, bees.size];
      const b = join(a, f, cell);
      if (wide) settle([b]); else fresh.push(b);
    },
    // state: { lit: Map(name -> 'work' | 'ask'), links: Map(to -> from), done: Set, bad: Set }
    show({ lit, links, done, bad }) {
      for (const [k, b] of bees) {
        const s = lit.get(k) || (bad.has(k) ? 'bad' : done.has(k) ? 'done' : 'idle');
        if (b.el.dataset.s !== s) {
          const was = b.el.dataset.s;
          b.el.dataset.s = s;
          b.el.querySelector('.bee-mark').replaceChildren(s === 'ask' ? '?' : icon(s === 'bad' ? 'close' : 'check', 14));
          b.el.setAttribute('aria-label', nice(b.el.querySelector('.bee-name').textContent) + { work: ', working', ask: ', needs your OK', done: ', done', bad: ', could not finish', idle: '' }[s]);
          if (s === 'done' && was === 'work' && b.wire && !calm.matches && !strip) b.wire.querySelector('b').animate([{ transform: 'translateX(var(--len))', opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { transform: 'none', opacity: 0 }], { duration: 620, easing: 'cubic-bezier(.16, 1, .3, 1)' });
        }
        if (!b.wire) continue;
        const from = links.get(k);
        if (from && from !== b.from && bees.has(from) && from !== k) { b.from = from; lay(); }
        b.wire.classList.toggle('on', !!from);
      }
    },
    hint(re) { box.classList.toggle('hinting', !!re); for (const [k, b] of bees) b.el.classList.toggle('glimpse', !!re && re.test(k.replace(/[-_]+/g, ' '))); },
    end: () => watch.disconnect(),
  };
}

/* ---------- start ---------- */
const KINDS = {
  vfx: /vfx|effect|particle/, ui: /\bui\b|interface|hud|menu/, perf: /speed|perf|optimi/, save: /sav(e|ing)|data/, script: /script|luau|code|engineer/, sfx: /sfx|sound|audio|music/,
  design: /design(?!er s)|loop|gameplay/, anim: /anim|rig/, world: /world|map|level|build/, model: /model|mesh|prop|pet/, money: /shop|offer|econom|monet|money/, test: /test|qa|review|secur/,
};
const JOBS = {
  vfx: [['Make a hit effect', 'Make a hit effect for my main weapon: a flash, a ring and a few sparks. It has to read on a phone and be over within half a second.'],
    ['Build a rare drop reveal', 'Build a reveal for a rare drop. It starts dark and quiet, bursts open, and the item stays easy to see the whole time.'],
    ['Fix an effect that washes out white', 'One of my effects turns into a white blob. Ask me which one, find out why, and fix it without losing its colour.'],
    ['Add an aura to a character', 'Make an aura for my best rarity. It should be clear from far away and must not hide the character.']],
  ui: [['Build a shop window', 'Build a shop window with a tab for coins, boosts and pets. Big buttons, clear prices, and everything fits on a phone.'],
    ['Tidy up the HUD', 'Look at my HUD on a phone and on a PC. Tell me what is too small, too much or in the way, then fix what I agree to.'],
    ['Make a settings window', 'Make a settings window with music, sound effects and low graphics. It remembers what a player picked.'],
    ['Make buttons feel good', 'Give every button in my game a small press and release, the same everywhere, with a short sound.']],
  perf: [['Find why the game lags on phones', 'My game lags on phones. Find the three things that cost the most, show me the numbers, and suggest a fix for each before you change anything.'],
    ['Look for memory that never frees', 'Memory climbs while my game runs. Find connections and objects that are never cleaned up, and show me the worst ones.'],
    ['Cut the number of parts', 'Find the models with the most parts and tell me what I can merge or remove without anyone noticing.'],
    ['Make joining faster', 'Joining my game takes long. Find out what players wait for and suggest what can load later.']],
  save: [['Add saving', 'Save coins, level and owned items when a player leaves and load them when they come back. Nothing may be lost when Roblox has a bad day.'],
    ['Check my saving for holes', 'Read how my game saves. Look for ways a player could lose data or get items twice, and explain each one in plain words.'],
    ['Add a daily reward', 'Add a daily reward with a seven day streak. The server decides the day, so changing the clock does nothing.'],
    ['Plan a data change', 'I want to change how items are saved. Ask me what changes, then plan it so old players keep everything.']],
  script: [['Fix what the console complains about', 'Read the console in Studio, find the cause of every red error, and fix them one at a time.'],
    ['Find ways players could cheat', 'Go through my remotes and find what a cheater could send to get coins or items for free. Worst ones first.'],
    ['Explain how my game is built', 'Read my scripts and explain how the game fits together: what starts first, what talks to what, and what looks risky.'],
    ['Add a party system', 'Add parties: invite a friend, see who is in, leave, and travel together. Show me the plan before you build.']],
  sfx: [['Give the game its first sounds', 'List every moment that should make a sound, then add the five that matter most.'], ['Balance the volume', 'Play my game and list sounds that are too loud, too quiet or play too often. Then even them out.'],
    ['Make coins sound satisfying', 'Make picking up coins sound good, also when twenty come in at once.'], ['Add music that follows the game', 'Add calm music for the lobby and faster music for a round, with a smooth change between them.']],
  design: [['Review the first minute', 'Join my game as a new player and tell me what happens in the first minute, second by second. Where would people leave?'], ['Work out how long things take', 'Work out how long a new player needs for the first five upgrades, and say where it drags.'],
    ['Give players a reason to come back', 'Suggest three reasons to come back tomorrow that fit my game. Small enough to build this week.'], ['Plan the next update', 'Look at what my game has now and plan one update I can finish in a week.']],
  anim: [['Make a swing with weight', 'Make a sword swing with a clear wind-up, a fast hit and a short stop when it lands.'], ['Liven up the pets', 'Give my pets an idle, a walk and a small happy move.'], ['Make a hatch show', 'Make an egg hatch that builds up, holds for a moment, and lands on the pet.'], ['Fix a stiff walk', 'My walk looks stiff. Look at it, tell me why, and fix it.']],
  world: [['Light the lobby', 'Give my lobby better light: one clear mood, easy to read, and fast on phones.'], ['Build a starting area', 'Build a small starting area that shows new players where to go without a single sign.'], ['Make the map easier to read', 'Walk through my map and tell me where players get lost, then suggest small fixes.'], ['Dress an empty corner', 'Ask me which spot feels empty, then dress it with what the game already has.']],
  model: [['Make a set of props', 'Make a set of five props that fit the style of my game.'], ['Make a pet with four versions', 'Make one pet in four rarities. Each must be easy to tell apart from far away.'], ['Clean up heavy models', 'Find my heaviest models and make them lighter without changing how they look.'], ['Make an icon for each item', 'Take a clean picture of every item for the inventory, all from the same angle.']],
  money: [['Check my prices', 'Look at everything I sell for Robux. Say what is unclear, too expensive or unfair, and what you would change first.'], ['Add a starter pack', 'Add one fair starter pack. It shows exactly what is inside and never nags.'], ['Show honest odds', 'Show the real chance for every random item before someone buys it.'], ['Plan a game pass', 'Suggest one game pass players would be glad to own, and what it should cost.']],
  test: [['Play it like a new player', 'Play my game as if you never saw it. Write down every moment that confused you, with pictures.'], ['Check it before I publish', 'Go through the last changes, try each one in Play, and tell me plainly what you did not check.'], ['Look for ways to break it', 'Try to break my game: leave in the middle, press things twice, die at a bad moment. Report what went wrong.'], ['Check it on a phone', 'Look at every screen at phone size and list what is cut off or too small to tap.']],
};
// One plain question for each kind of work, for somebody who only wants to know something.
const ASKS = {
  vfx: 'Which of my effects cost the most?', ui: 'What is hard to read on a phone?', perf: 'What slows my game down the most?', save: 'Can players lose their progress?', script: 'What does my biggest script do?', sfx: 'Which moments have no sound yet?',
  design: 'What does a new player do first?', anim: 'Which animations look stiff?', world: 'Where do players get lost on my map?', model: 'Which models are too heavy?', money: 'Is anything in my shop unclear?', test: 'What should I test before I publish?',
};
const fits = (t) => Object.keys(KINDS).filter((k) => KINDS[k].test(nice(t).toLowerCase()));
const kindOf = (a) => fits(a.name);
// Three things to say to this agent: a question first, then two jobs.
function ideasFor(a) {
  let kinds = kindOf(a);
  if (!kinds.length) kinds = fits(a.description).slice(0, 2);
  const mates = [...new Set(teamOf(a).flatMap((x) => kindOf(x).slice(0, 1)))].filter((k) => !kinds.includes(k));
  const first = kinds[0], all = [...kinds, ...mates];
  if (!all.length) all.push('script', 'ui');
  const q = first ? ASKS[first] : 'How does my game fit together?';
  const job = (k, i) => ({ kind: k, title: JOBS[k][i][0], text: JOBS[k][i][1] });
  return [{ kind: first, title: q, text: q }, job(all[0], 0), all[1] ? job(all[1], 0) : job(all[0], 1)];
}

const leads = awake;
/* ---------- who you can talk to ----------
   Every agent with its last message. The one that is open shows all its chats below. */
let chatList = null; // kept, so the list stands there at once on the next page
let talksTop = 0;
const newChat = (a) => '#/work?agent=' + encodeURIComponent(a) + '&new=1';
const chatWith = (a) => '#/work?agent=' + encodeURIComponent(a);
const clock = (ms) => { const d = new Date(ms); return Date.now() - ms < 60000 ? 'now' : d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
// last: { by: 'you' or the agent's name, text }. Without it the first message says what the chat is about.
const lastWords = (c) => (c.last?.text ? (c.last.by === 'you' ? 'You: ' : '') + plain(c.last.text) : c.title || 'New chat');

// How a chat stands: it waits for you, it works, or something in it is new.
const stateOf = (c) => (S.chat?.waiting?.includes(c.id) ? 'ask' : c.running ? 'busy' : c.unread || '');
const sign = (s) => (s === 'busy' ? h('i', { class: 'pulse', role: 'img', 'aria-label': 'Working' }) : news(s));
// A member as it is now, with its name in this chat: two with one name are "coder (Bee Farm)" here.
const inChat = (m) => { const a = S.agents.find((x) => x.id === m.id); return a ? { ...a, name: m.name || a.name } : { ...m, team: [], gone: true }; };
const faces = (c, size) => { const all = c.agents.map(inChat), m = marks(all); return h('span', { class: 'faces', style: { '--n': Math.min(3, all.length) } }, all.slice(0, 3).map((a) => badge(a, size, m[a.id]))); };
const groupName = (c) => c.agents.map((a) => nice(a.name)).join(', ');
const isGroup = (c) => !!c.group && c.agents?.length > 0;

function talks(here) {
  const list = h('div', { class: 'talk-list', onkeydown: (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...list.querySelectorAll('a')], i = all.indexOf(document.activeElement.closest('a'));
    if (i < 0) return;
    e.preventDefault();
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
  }, onscroll: () => { talksTop = list.scrollTop; } });
  let seen = '', more = false, words = [], timer = 0;
  const find = leads().length > 8 && h('input', { class: 'input talk-find', type: 'search', placeholder: 'Find an agent', 'aria-label': 'Find an agent', oninput: (e) => { words = e.target.value.toLowerCase().split(/\s+/).filter(Boolean); paint(); },
    onkeydown: (e) => { const a = list.querySelector('a'); if (e.key === 'Enter' && a) a.click(); else if (e.key === 'ArrowDown' && a) { e.preventDefault(); a.focus(); } } });
  const make = h('div', { class: 'talk-make' }, h('a', { class: 'btn small', href: here.agent ? newChat(here.agent) : '#/work' }, icon('plus', 16), 'New chat'), leads().length > 1 && h('a', { class: 'btn small', href: '#/work?group=1' }, icon('agents', 16), 'New group'));
  const el = h('nav', { class: 'talks', 'aria-label': 'Chats' }, make, find, list);

  async function load() {
    clearTimeout(timer);
    try { chatList = await get('chats'); } catch { chatList ||= []; }
    paint();
    if (chatList.some((c) => c.running)) timer = setTimeout(() => { if (el.isConnected) load(); }, 4000);
  }
  const dots = (c, go1) => h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'More for ' + (c.title || 'this chat'), onclick: (e) => menu(e.currentTarget, chatItems(c, load, () => { if (c.id === here.chat) location.replace(go1 || newChat(c.agent)); else load(); })) }, icon('more', 16));
  const chatRow = (c, pic) => h('div', { class: 'talk-chat' },
    h('a', { href: link('work', c.id), 'aria-current': c.id === here.chat ? 'page' : null, title: c.title || 'New chat' }, pic, h('span', { class: 'talk-title' }, c.title || 'New chat'), sign(stateOf(c)) || h('span', { class: 'talk-when' }, clock(c.when))), dots(c));
  const says = (c, s) => h('span', { class: 'talk-last' + (s === 'ask' || s === 'busy' ? ' live' : '') }, s === 'ask' ? 'Needs your OK' : s === 'busy' ? 'Working' : c ? lastWords(c) : 'No chat yet');
  const row = (name, s, c, pic, href, on) => h('a', { class: 'talk-top', href, 'aria-current': on ? 'true' : null }, pic, h('span', { class: 'talk-in' }, h('span', { class: 'talk-line' }, h('b', {}, name), sign(s) || (c && h('span', { class: 'talk-when' }, clock(c.when)))), says(c, s)));
  function paint() {
    const chats = chatList || [], fit = (t) => words.every((w) => t.toLowerCase().includes(w)), agents = leads().filter((a) => fit(`${nice(a.name)} ${a.name} ${a.description}`));
    const now = JSON.stringify([chats, S.chat, agents.map((a) => [a.id, a.name, a.color, a.icon]), here, more, words, new Date().toDateString()]);
    if (now === seen) return;
    seen = now;
    const mine = new Map(agents.map((a) => [a.id, []])), groups = [], others = [];
    for (const c of chats) { if (isGroup(c)) { if (fit(groupName(c) + ' ' + c.title)) groups.push(c); } else if (mine.has(c.agent)) mine.get(c.agent).push(c); else if (!words.length) others.push(c); }
    const order = [...agents.map((a) => ({ a, own: mine.get(a.id), when: mine.get(a.id)[0]?.when || 0 })), ...groups.map((g) => ({ g, when: g.when }))].sort((x, y) => y.when - x.when); // agents without a chat stay in the order of leads()
    const focus = list.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
    fill(list, order.map(({ a, own, g }) => {
      if (g) { const on = g.id === here.chat; return h('div', { class: 'talk talk-group' + (on ? ' open' : '') }, row(groupName(g), stateOf(g), g, faces(g, 28), link('work', g.id), on), dots(g, '#/work?group=1')); }
      const open = !here.group && a.id === here.agent, c = ['ask', 'busy', 'error', 'done'].map((k) => own.find((x) => stateOf(x) === k)).find(Boolean) || own[0], s = c ? stateOf(c) : '';
      const shown = more ? own : own.slice(0, 6);
      return h('div', { class: 'talk' + (open ? ' open' : ''), dataset: { c: a.color || 'yellow' } }, row(nice(a.name), s, c, badge(a, 38), s ? link('work', c.id) : chatWith(a.id), open),
        open && own.length > 1 && h('div', { class: 'talk-chats' }, shown.map((x) => chatRow(x)), own.length > shown.length && h('button', { class: 'plain-link', type: 'button', onclick: () => { more = true; paint(); } }, `Show all ${own.length}`)));
    }), !order.length && h('p', { class: 'muted small-text' }, 'Nobody by that name.'),
    others.length > 0 && h('div', { class: 'talk-others' }, h('h2', {}, 'Agents that are gone or paused'), others.slice(0, more ? 999 : 5).map((c) => chatRow(c, badge(c, 24))), others.length > 5 && !more && h('button', { class: 'plain-link', type: 'button', onclick: () => { more = true; paint(); } }, 'Show all')));
    if (focus) [...list.querySelectorAll('a')].find((x) => x.getAttribute('href') === focus)?.focus({ preventScroll: true });
  }
  paint();
  load();
  requestAnimationFrame(() => { list.scrollTop = talksTop; });
  return { el, load, end: () => clearTimeout(timer) };
}
// In a narrow window the same list opens over the chat.
function talksButton(here) {
  return h('button', { class: 'btn icon ghost talk-open', type: 'button', 'aria-label': 'Agents and chats', title: 'Agents and chats', 'aria-haspopup': 'dialog', onclick: () => {
    const t = talks(here);
    const d = dialog({ title: 'Chats', body: t.el, onclose: () => t.end() });
    d.el.classList.add('talk-dialog');
    t.el.addEventListener('click', (e) => { if (e.target.closest('a')) d.close(); });
  } }, icon('sidebar'));
}
// Who you are talking to, at the top.
const whoTop = (a, sub) => h(a.id ? 'a' : 'div', { class: 'chat-who', href: a.id ? link('agents', 'edit', a.id) : null, title: a.id ? 'Open ' + nice(a.name) : null }, badge(a, 38), h('span', {}, h('h1', { tabindex: '-1' }, nice(a.name)), sub));
// What an empty chat shows.
function intro(a, pick, hint) {
  return h('div', { class: 'intro', dataset: { c: a.color || 'yellow' } }, badge(a, 76), h('h2', {}, `Chat with ${nice(a.name)}`), a.description && h('p', { class: 'intro-about muted' }, a.description),
    h('div', { class: 'ideas', role: 'group', 'aria-label': 'Things to ask' }, ideasFor(a).map((j, i) => h('button', { class: 'idea rise', type: 'button', style: { '--i': i + 1 }, onclick: () => pick(j.text),
      onpointerenter: () => hint?.(KINDS[j.kind]), onpointerleave: () => hint?.(null), onfocus: () => hint?.(KINDS[j.kind]), onblur: () => hint?.(null) }, j.title))));
}
// The Chat button: the last chat with this agent that still opens, or a new one.
async function carryOn(ctx) {
  const a = person(ctx.query.agent), from = location.hash;
  chatList = await get('chats').catch(() => chatList || []);
  if (a.id) for (const c of chatList.filter((x) => x.agent === a.id && !isGroup(x)).slice(0, 4)) {
    try { await get('chat', { id: c.id }); } catch { continue; }
    if (location.hash === from) location.replace(link('work', c.id));
    return new Promise(() => {}); // the page of that chat comes instead
  }
  return start(ctx);
}

function start(ctx) {
  if (!leads().length) { // the first chat makes the team
    const box = newBox({ draft: { get: () => drafts.get('new'), set: (v) => drafts.set('new', v) } });
    ctx.onState(() => { if (leads().length) location.replace(newChat(leads()[0].id)); else box.paint(); });
    const page = h('div', { class: 'work work-chat work-new solo bare' }, h('div', { class: 'work-in' }, h('div', { class: 'work-main' }, h('span'), h('div', { class: 'scroller' }, h('div', { class: 'column' }, h('div', { class: 'intro' }, h('h1', { tabindex: '-1' }, 'What do you want to build?'), h('p', { class: 'muted' }, 'Write it down. A ready-made team starts right away.')))), h('div', { class: 'foot' }, box.door, box.el))));
    page.placeCursor = box.end;
    return page;
  }
  const named = ctx.query.agent && person(ctx.query.agent);
  if (named?.id && !named.paused) newWith([named.id]);
  const picking = !!ctx.query.group;
  if (picking) newWith([]);
  if (ctx.query.project) fresh.game = ctx.query.project;
  const here = { agent: whoNow()[0].id, chat: '', group: picking };
  const comb = teamComb(), list = talks(here), top = h('div', { class: 'chat-top' }), hello = h('div', { class: 'column' });
  const box1 = newBox({ draft: { get: () => drafts.get('new'), set: (v) => drafts.set('new', v) }, changed: () => paint(), group: picking });
  const line = topLine({ game: gameNow });
  const box = h('div', { class: 'work work-chat work-new' }, h('div', { class: 'work-in' }, list.el,
    h('div', { class: 'work-main' }, h('div', { class: 'chat-heads' }, h('header', { class: 'chat-head' }, talksButton(here), top), line.el), h('div', { class: 'scroller', tabindex: '-1' }, hello), h('div', { class: 'foot' }, box1.door, box1.el)),
    h('aside', { class: 'work-side' }, comb.el, h('p', { class: 'side-hint muted' }, h('a', { href: '#/agents' }, 'Change a team on the Agents page')))));
  let seen = '';
  function paint() {
    const who = whoNow(), lead = who[0], group = picking || who.length > 1;
    if (!lead) return;
    here.agent = lead.id; here.group = group;
    line.paint();
    const now = JSON.stringify([picking, who.map((a) => [a.id, a.name, a.description, a.color, a.icon]), leads().length, teamOf(lead).map((a) => [a.name, a.color, a.icon])]);
    if (now === seen) return;
    const first = !seen, n = teamOf(lead).length;
    seen = now;
    if (!group) { remember.lead = lead.id; comb.lead(lead, first && remember.comb === lead.id); remember.comb = lead.id; }
    box.classList.toggle('solo', group || !n);
    fill(top, group ? h('div', { class: 'chat-who' }, faces({ agents: fresh.who.length ? who : [] }, 32), h('span', {}, h('h1', { tabindex: '-1' }, 'New group'), h('small', {}, fresh.who.length > 1 ? who.map((a) => nice(a.name)).join(', ') : 'Pick two or more'))) : whoTop(lead, h('small', {}, n ? `New chat, with ${count(n, 'teammate')}` : 'New chat')));
    if (group) { if (first || !hello.querySelector('.hex-grid')) { const picked = new Set(fresh.who); fill(hello, h('div', { class: 'intro' }, h('h2', {}, 'Who is in the group?'), h('p', { class: 'muted' }, `Press the agents you want, up to ${MOST}. Then write.`), hexes(picked, () => { newWith([...picked]); box1.paint(); paint(); }))); } } else fill(hello, intro(lead, box1.set, comb.hint));
  }
  paint();
  ctx.onState(() => { box1.paint(); paint(); list.load(); });
  box.placeCursor = () => { if (picking) hello.querySelector('button')?.focus(); else box1.end(); setTitle('Chat - Hive'); };
  dispose = () => { list.end(); comb.end(); };
  return box;
}

/* Rename and delete, used by the list and by the chat itself. */
function chatItems(c, renamed, gone) {
  return [
    { icon: 'edit', label: 'Rename', run: () => {
      const box = h('input', { class: 'input', value: c.title || '', maxlength: 120, 'aria-label': 'Name of this chat', autofocus: true, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } } });
      const save = async () => { const title = box.value.trim(); if (!title) return; try { await post('chat/rename', { id: c.id, title }); c.title = title; d.close(); renamed(title); } catch (e) { toast(e.message, { bad: true }); } };
      const d = dialog({ title: 'Rename', body: box, actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Rename')] });
      box.select();
    } },
    { icon: 'trash', label: 'Delete', danger: true, run: async () => {
      if (!(await ask({ title: 'Delete this chat?', text: 'The words are gone for good. What the team built in Studio stays.', yes: 'Delete', danger: true }))) return;
      try { await post('chat/delete', { id: c.id }); drafts.set(c.id, ''); gone(); } catch (e) { toast(e.message, { bad: true }); }
    } },
  ];
}

/* ---------- words that arrive bit by bit ----------
   Finished paragraphs are left alone. Only the last one is rendered again, and it is changed in place, so a selection stays. */
const alike = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.nodeType !== 1 || a.classList[0] === b.classList[0]);
function morph(a, b) {
  if (a.nodeType === 3) { if (a.data !== b.data) { if (b.data.startsWith(a.data)) a.appendData(b.data.slice(a.data.length)); else a.data = b.data; } return; }
  for (const n of b.getAttributeNames()) if (a.getAttribute(n) !== b.getAttribute(n)) a.setAttribute(n, b.getAttribute(n));
  morphKids(a, 0, [...b.childNodes]);
}
function morphKids(el, from, list) {
  list.forEach((b, i) => { const a = el.childNodes[from + i]; if (!a) el.append(b); else if (alike(a, b)) morph(a, b); else a.replaceWith(b); });
  while (el.childNodes.length > from + list.length) el.lastChild.remove();
}
const HALF = /^(\s*(#{1,6}\s*|[-*+]\s*|\d{1,9}[.)]?\s*|>\s*|[-*_]{1,3}|[`~]{1,2})|\s*\|.*)$/; // a line that does not say yet what it will be
const FENCED = /^\s*(`{3,}|~{3,})/;
// Where the text can be cut: after an empty line, outside code, where something new clearly begins.
function cut(text) {
  let fence = null, last = 0, pos = 0, blank = false;
  for (const line of text.split('\n')) {
    const m = FENCED.exec(line);
    if (fence) { if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.trim().slice(m[1].length).trim()) fence = null; } else {
      if (blank && pos && line && !/^(\s|[-*+](\s|$)|\d{1,9}([.)]|$)|\||>)/.test(line)) last = pos;
      if (m) fence = m[1];
    }
    blank = !fence && !line.trim();
    pos += line.length + 1;
  }
  return { last, fence };
}
// Closes what is still open, so half a **bold** or half a [link](... never shows its signs.
function tidy(text, fence) {
  const lines = text.split('\n');
  const end = lines[lines.length - 1];
  if (fence) { if ((FENCED.test(end) && lines.filter((l) => FENCED.test(l)).length === 1) || /^\s*[`~]{1,2}$/.test(end)) lines.pop(); return lines.join('\n'); }
  if (HALF.test(end)) lines.pop();
  while (lines.length && /^\s*\|/.test(lines[lines.length - 1]) && !lines.some((l) => /^\s*\|?\s*:?-+/.test(l) && l.includes('|'))) lines.pop();
  let i = lines.length - 1;
  while (i > 0 && lines[i].trim() && lines[i - 1].trim() && !/^\s*([-*+]|\d{1,9}[.)]|>|#|\|)/.test(lines[i])) i--;
  let t = lines.slice(Math.max(0, i)).join('\n').replace(/!?\[([^[\]\n]*)\]\([^)\n]*$/, '$1').replace(/!?\[([^[\]\n]*)$/, '$1');
  let tail = '';
  const code = t.replace(/(`+)[^`]*\1/g, '');
  if (code.includes('`')) { if (/`+$/.test(t)) t = t.replace(/`+$/, ''); else tail = '`'; }
  const bare = code.replace(/`.*$/s, '').replace(/^\s*[-*+]\s/, '');
  if ((bare.split('**').length - 1) % 2) { if (/\*\*$/.test(t)) t = t.slice(0, -2); else if (/\*$/.test(t)) t = t.slice(0, -1) + tail + '**', tail = ''; else tail += '**'; } else if (/(^|[^*\w])\*$/.test(t)) t = t.slice(0, -1); else if (/(^|[^*\w])\*[^\s*][^*]*$/.test(bare)) tail += '*';
  t = t.replace(/\s+$/, '') + tail;
  return [...lines.slice(0, Math.max(0, i)), t].join('\n');
}
// What moves a part of the way in each frame of a 60 Hz screen, for a frame that took ms. After a pause it starts with one frame.
const share = (part, ms) => 1 - (1 - part) ** (ms > 100 ? 1 : ms / 16.7);
function words(el, wake) {
  let rest0 = 0; // a text that takes long to lay out is drawn less often, so the window stays quick
  let full = '', shown = 0, head = 0, fixed = 0, live = false, whole = false, drawn = 0;
  const draw = () => {
    const text = full.slice(0, shown);
    let { last, fence } = cut(text.slice(head));
    if (last) { morphKids(el, fixed, [...md(text.slice(head, head + last)).childNodes]); fixed = el.childNodes.length; head += last; }
    morphKids(el, fixed, [...md(tidy(text.slice(head), fence)).childNodes]);
  };
  return {
    set(text, isLive) {
      text = String(text || '');
      const grew = text.startsWith(full.slice(0, shown));
      full = text; live = isLive;
      if (!grew) { shown = head = fixed = 0; whole = false; if (el.childNodes.length && live) shown = full.length; }
      if (!live && !el.childNodes.length) { shown = full.length; whole = true; el.replaceChildren(md(full)); return; }
      if (shown < full.length || !live) { whole = false; wake(); }
    },
    add(text) { full += text; live = true; whole = false; wake(); },
    // Called once per frame. True while there is more to show.
    step() {
      if (whole) return false;
      const rest = full.length - shown;
      if (rest > 0) {
        const from = performance.now();
        if (from < rest0 || from - drawn < 12) return true; // as fast on a 144 Hz screen as on a 60 Hz one, and not drawn more often
        const part = share(live ? 0.11 : 0.24, from - drawn);
        drawn = from;
        shown = calm.matches || document.hidden ? full.length : Math.min(full.length, shown + Math.max(2, Math.ceil(rest * part)));
        const c = full.charCodeAt(shown - 1);
        if (c >= 0xd800 && c < 0xdc00 && shown < full.length) shown++;
        draw();
        const took = performance.now() - from;
        rest0 = took > 12 ? from + took * 8 : 0;
      }
      if (shown < full.length) return true;
      if (!live) { morphKids(el, 0, [...md(full).childNodes]); whole = true; }
      return false;
    },
    finish() { if (shown < full.length) { shown = full.length; draw(); } },
  };
}

/* ---------- small pieces of a chat ---------- */
// One line whose words change softly, but never more often than people can read.
function liner(cls) {
  const el = h('span', { class: cls });
  let now = '', next = null, since = 0, timer = 0;
  const swap = (t) => { now = t; since = Date.now(); el.replaceChildren(h('span', { class: 'swap' }, t)); };
  el.say = (t, quick) => {
    if (t === (next ?? now)) return;
    const wait = 320 - (Date.now() - since);
    if (quick || wait <= 0) { clearTimeout(timer); timer = 0; next = null; swap(t); return; }
    next = t;
    if (!timer) timer = setTimeout(() => { timer = 0; const n = next; next = null; if (n !== null) swap(n); }, wait);
  };
  return el;
}
const toolIcon = (it) => (it.tool === 'make_thumbnail' ? 'image' : /note/.test(it.tool) ? 'book' : /capture|video/.test(it.tool) ? 'window' : /play|input|navigation/.test(it.tool) ? 'gamepad' : /^(list|get|find|search|inspect|script_(read|grep|search)|http)/.test(it.tool) ? 'eye' : 'tool');
const src = (im) => (typeof im === 'string' ? im : im.url || im.src || `data:${im.mime || 'image/png'};base64,${im.data}`);
const seconds = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + ' s' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function codeBox(detail) {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2);
  const lua = /\b(local|function|end|then|game[.:]|Instance\.new)\b/.test(text);
  return h('div', { class: 'md detail' }, reveal(text) !== text && h('p', { class: 'unseen' }, icon('warn', 16), 'This holds signs you cannot see. They are shown as [U+...] and can make text look like something else.'), code(text, lua ? 'luau' : ''));
}

/* ---------- a chat ---------- */
async function chat(ctx, id) {
  let data;
  try { data = await get('chat', { id }); } catch (e) {
    if (e.status !== 404) throw e;
    return h('div', { class: 'page' }, empty('search', 'This chat is gone', 'It was deleted.', h('a', { class: 'btn primary', href: '#/work' }, 'Start a new chat')));
  }
  let gone = false, running = false, usage = null;
  const items = new Map(); // id -> item, in the order they came
  const views = new Map(); // id -> view on screen
  const moving = new Set(); // views with words still arriving
  const lead = () => { const a = person(data.agent); return a.id ? a : person(data.agentName, data.project); };
  // In a group the members come first, because another agent may have the same name.
  const who = (ref) => { const m = ref && data.group && data.agents?.find((a) => a.id === ref || key(a.name) === key(ref)); return m ? inChat(m) : !ref ? lead() : person(ref, lead().scope); };
  // Members that look the same have letters in this chat.
  const mark = (a) => (isGroup(data) ? marks(data.agents.map(inChat))[a.id] : '');
  if (!data.group) remember.lead = data.agent;
  const here = { agent: data.agent, chat: id, group: !!data.group }, list = talks(here);
  let hello = null; // what an empty chat shows

  /* one frame for everything */
  let asked = false, stale = false;
  function wake() {
    if (asked || gone) return;
    asked = true;
    let ran = false;
    const once = () => { if (ran) return; ran = true; clearTimeout(t); asked = false; frame(); };
    const t = setTimeout(once, 250); // a hidden window gets no frames
    requestAnimationFrame(once);
  }
  function frame() {
    if (gone) return;
    for (const v of [...moving]) if (!v.words.step()) moving.delete(v);
    if (stale) { stale = false; paintTeam(); }
    const gliding = glide();
    if (moving.size || gliding) wake();
  }

  /* scrolling: follow the newest words only for someone who is already there */
  const flow = h('div', { class: 'flow' });
  const tail = h('div', { class: 'thinking', 'aria-hidden': 'true' }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')), liner('thinking-word'));
  const scroller = h('div', { class: 'scroller', tabindex: '-1' }, h('div', { class: 'column' }, flow, tail));
  const newest = h('button', { class: 'btn newest', type: 'button', tabindex: '-1', onclick: () => { follow = true; getSelection().removeAllRanges(); const far = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop; if (far > 1200) scroller.scrollTop += far - 700; wake(); text.focus({ preventScroll: true }); } }, icon('down', 16), 'Newest');
  let follow = true, moved = -1e9, lastTop = 0, lastEnd = 0, shrunk = 0, down = false;
  const picking = () => { const s = getSelection(); return down || (s && !s.isCollapsed && flow.contains(s.anchorNode)); };
  let glided = 0;
  function glide() {
    const now = performance.now(), part = share(0.28, now - glided);
    glided = now;
    const end = scroller.scrollHeight - scroller.clientHeight;
    const gap = end - scroller.scrollTop;
    const behind = gap > 140 && (!follow || picking());
    newest.classList.toggle('on', behind);
    newest.tabIndex = behind ? 0 : -1;
    if (!follow || gap < 1 || picking()) return false;
    scroller.scrollTop = calm.matches || gap > 900 ? end : scroller.scrollTop + Math.max(1, Math.ceil(gap * part));
    lastTop = scroller.scrollTop;
    lastEnd = end;
    return gap > 1.5 && !calm.matches;
  }
  scroller.addEventListener('scroll', () => {
    const top = scroller.scrollTop, gap = scroller.scrollHeight - scroller.clientHeight - top;
    const end = top + gap;
    // The page also moves up by itself when it gets shorter. Only a person moving up stops the following.
    if (top !== lastTop && !follow) moved = performance.now();
    if (gap < 24) follow = true; else if (top < lastTop - 1 && end >= lastEnd - 1 && performance.now() - shrunk > 150) follow = false;
    lastTop = top; lastEnd = end;
    wake();
  }, { passive: true });
  scroller.addEventListener('wheel', (e) => { if (e.deltaY < 0 && scroller.scrollHeight > scroller.clientHeight) follow = false; }, { passive: true });
  flow.addEventListener('pointerdown', () => { down = true; });
  const up = () => { down = false; wake(); };
  addEventListener('pointerup', up);
  const sizes = new ResizeObserver(() => { const end = scroller.scrollHeight - scroller.clientHeight; if (end < lastEnd - 1) shrunk = performance.now(); lastEnd = end; wake(); });
  sizes.observe(scroller); sizes.observe(scroller.firstChild);
  // The words in a code block may have grown since its Copy button was made, so read them from the page.
  scroller.addEventListener('click', (e) => { const b = e.target.closest('.md-code-bar button'); if (b) { e.stopPropagation(); e.preventDefault(); copyText(b.closest('.md-code').querySelector('pre').textContent, 'Code copied'); } }, true);

  /* building the page from items */
  const root = { el: flow, turn: null, steps: null, opened: true };
  const turnOf = () => root.turn || newTurn();
  function newTurn() { root.turn = h('section', { class: 'turn' }); root.steps = null; root.by = null; flow.insertBefore(root.turn, root.before || null); return root.turn; }
  const hostOf = (it) => (it.parent && views.get(it.parent)?.inside) || (it.parent && items.has(it.parent) ? null : root);
  function drop(host, el, by) {
    if (!root.before) for (const v of moving) v.words.finish(); // words above must not grow once something stands below them
    if (host !== root) { host.el.append(el); return; }
    const t = turnOf();
    if (by !== undefined && host.by !== by) { host.by = by; const a = who(by); t.append(h('p', { class: 'byline', dataset: { c: a.color || 'yellow' } }, badge(a, 26, mark(a)), h('b', {}, nice(a.name)))); }
    t.append(el);
  }

  const MAKE = {
    user(it) {
      const words = h('p', { class: 'said' + (it.text.length > 180 || it.text.includes('\n') ? ' long' : '') }, it.text);
      const el = h('div', { class: 'you', role: 'group', 'aria-label': 'You' }, words);
      if (it.text.length > 700) { words.classList.add('clip'); el.append(h('button', { class: 'plain-link', type: 'button', onclick: (e) => { words.classList.remove('clip'); e.currentTarget.remove(); } }, 'Show all of it')); }
      return { el, put(host) { if (host === root) { newTurn(); root.turn.append(el); } else host.el.append(el); } };
    },
    text(it) {
      const el = h('div', { class: 'md say' });
      const v = { el, words: null };
      v.words = words(el, () => { moving.add(v); wake(); });
      v.words.set(it.text, it.state === 'live');
      v.update = (x) => v.words.set(x.text, x.state === 'live');
      v.put = (host) => { host.steps = null; drop(host, el, it.by || ''); };
      return v;
    },
    tool(it) {
      const v = { row: null };
      v.put = (host) => { if (!host.steps || host.stepsBy !== it.by) { host.steps = steps(host !== root); host.stepsBy = it.by; drop(host, host.steps.el, it.by || ''); } v.group = host.steps; v.group.add(it); };
      v.update = (x) => v.group.change(x);
      return v;
    },
    ask(it) {
      const el = h('p', { class: 'asked' });
      const v = { el, update(x) { const no = x.state === 'no', wait = x.state === 'waiting', none = x.state === 'stopped', auto = !!x.allowed; el.dataset.s = x.state; fill(el, icon(wait ? 'warn' : no ? 'close' : none ? 'minus' : 'check', 16), h('span', {}, wait ? 'Waiting for your OK: ' : no ? 'You said no: ' : none ? 'Stopped before you answered: ' : auto ? 'Allowed by you, always: ' : 'You allowed: ', x.label)); } };
      v.update(it);
      v.put = (host) => { host.steps = null; drop(host, el, it.by || ''); };
      return v;
    },
    error(it) {
      const fix = { 'chatgpt-usage': () => h('a', { class: 'btn small primary', href: USAGE, target: '_blank', rel: 'noopener noreferrer' }, 'Manage usage'), connect: () => h('a', { class: 'btn small', href: '#/connect' }, 'Open AIs'), studio: () => h('a', { class: 'btn small', href: '#/connect?part=studio' }, 'Link Studio'), new: () => h('a', { class: 'btn small', href: newChat(data.agent), onclick: () => { const last = [...items.values()].filter((x) => x.kind === 'user').pop(); if (last) drafts.set('new', last.text); } }, 'Start a new chat') }[it.fix];
      const again = () => h('button', { class: 'btn small', type: 'button', onclick: () => { const last = [...items.values()].filter((x) => x.kind === 'user').pop(); if (last && !text.value.trim()) { text.value = last.text; drafts.set(id, last.text); ready(); } text.focus(); } }, 'Try again');
      const el = h('div', { class: 'note-box bad oops', role: 'alert' }, icon('warn'), h('div', {}, it.text), fix ? fix() : again());
      return { el, put(host) { host.steps = null; drop(host, el); } };
    },
    task: job,
  };

  // Tools in a row: one quiet line with the newest one, and the whole list on demand.
  const did = (it) => it.label + (it.allowed ? ' (allowed by you, always)' : ''); // it went on without a question
  function steps(inJob) {
    const list = [], rows = new Map();
    const line = liner('step-now'), many = h('span', { class: 'step-n' }), sign = h('span', { class: 'step-sign' });
    const all = h('div', { class: 'step-list', hidden: true });
    const shots = h('div', { class: 'shots' });
    const top = h('button', { class: 'step-top', type: 'button', 'aria-expanded': 'false', onclick: () => { all.hidden = !all.hidden; top.setAttribute('aria-expanded', String(!all.hidden)); if (!all.hidden) list.forEach(row); } }, sign, line, many, icon('down', 14));
    const el = h('div', { class: 'steps' }, !inJob && top, all, shots);
    if (inJob) all.hidden = false;
    let face = '';
    const paintRow = (r, it) => { r.dataset.s = it.state || 'done'; const s = r.querySelector('.step-words'); if (s.textContent !== did(it)) s.textContent = did(it); };
    function row(it) {
      let r = rows.get(it.id);
      if (!r) {
        const inner = [icon(toolIcon(it), 15), h('span', { class: 'step-words' }, did(it))];
        r = it.detail ? h('details', { class: 'step' }, h('summary', {}, inner, icon('down', 13))) : h('p', { class: 'step' }, inner);
        if (it.detail) r.addEventListener('toggle', () => { if (r.open && r.children.length < 2) r.append(codeBox(items.get(it.id).detail)); });
        rows.set(it.id, r);
        all.append(r);
      }
      paintRow(r, it);
    }
    function paint() {
      const live = list.filter((x) => x.state === 'live'), it = live[live.length - 1] || list[list.length - 1];
      el.dataset.s = live.length ? 'live' : list.some((x) => x.state === 'failed') ? 'failed' : 'done';
      const ic = toolIcon(it);
      if (ic !== face) { face = ic; sign.replaceChildren(icon(ic, 16)); }
      line.say(did(it), list.length === 1);
      many.textContent = list.length > 1 ? `${list.length} steps` : '';
      top.disabled = list.length < 2 && !it.detail;
    }
    const pics = new Set();
    function pictures(it) {
      if (!it.images?.length || pics.has(it.id)) return;
      pics.add(it.id);
      shots.append(...it.images.map((im, i) => shot(it, i, 'shot')));
    }
    // A picture the person makes with their own plan: it waits on the Thumbnails page.
    function handed(it) {
      if (!it.hand || pics.has(it.id)) return;
      pics.add(it.id);
      el.append(h('p', { class: 'muted small-text' }, 'The picture is ready to make with your own plan. ', h('a', { href: '#/thumbs?hand=' + encodeURIComponent(it.hand) }, 'Show the steps')));
    }
    const see = (it) => { if (!all.hidden) row(it); pictures(it); handed(it); if (!inJob) paint(); };
    return { el, add(it) { list.push(it); see(it); }, change(it) { const i = list.findIndex((x) => x.id === it.id); if (i >= 0) list[i] = it; see(it); } };
  }

  /* pictures from Studio */
  const shot = (it, i, cls) => h('button', { class: cls, type: 'button', 'aria-label': 'Open the picture: ' + it.label, onclick: () => bigger(it.id, i) }, h('img', { src: src(it.images[i]), alt: '', decoding: 'async' }));
  function bigger(itemId, n) {
    const all = [...items.values()].flatMap((it) => (it.images || []).map((im, i) => ({ it, im, i })));
    let k = Math.max(0, all.findIndex((x) => x.it.id === itemId && x.i === n));
    const img = h('img', { alt: '' }), where = h('span', { class: 'muted small-text' }), words = h('p', {});
    const show = (d) => { k = (k + d + all.length) % all.length; const x = all[k]; img.src = src(x.im); img.alt = x.it.label; words.textContent = `${nice(who(x.it.by).name)}: ${x.it.label}`; where.textContent = all.length > 1 ? `${k + 1} of ${all.length}` : ''; };
    const d = dialog({ title: all[k]?.it.tool === 'make_thumbnail' ? 'Thumbnail' : 'Picture from Studio', wide: true, body: [img, h('div', { class: 'row' }, words, where, h('span', { class: 'grow' }), all.length > 1 && [h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Picture before', onclick: () => show(-1) }, icon('back')), h('button', { class: 'btn icon', type: 'button', 'aria-label': 'Next picture', onclick: () => show(1) }, icon('forward'))])] });
    d.el.classList.add('bigger');
    d.el.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') show(-1); else if (e.key === 'ArrowRight') show(1); });
    show(0);
  }

  /* work handed to a teammate: always two lines high, so nothing jumps while the team works */
  function job(it) {
    const a = who(it.to);
    const now = liner('job-now'), clock = h('span', { class: 'job-clock' }), sign = h('span', { class: 'job-sign' });
    const pic = h('span', { class: 'job-pic', hidden: true });
    const inside = { el: h('div', { class: 'job-steps' }), steps: null };
    const result = h('div', { class: 'md job-result' });
    const cost = h('p', { class: 'job-cost muted small-text', hidden: true });
    const body = h('div', { class: 'job-in', hidden: true });
    const top = h('button', { class: 'job-top', type: 'button', 'aria-expanded': 'false', onclick: () => open(body.hidden) }, badge(a, 40),
      h('span', { class: 'job-words' }, h('span', { class: 'job-head' }, h('b', {}, nice(a.name)), h('span', { class: 'job-ask' }, brief(it.text))), now), clock, sign);
    const el = h('article', { class: 'job rise', dataset: { c: a.color || 'yellow' }, 'aria-label': `${nice(a.name)}: ${brief(it.text)}` }, h('div', { class: 'job-face' }, top, pic), body);
    const v = { el, who: a, item: it, started: it.at || Date.now(), n: 0 };
    let built = false, shown = null;
    function open(yes) {
      if (yes && !built) {
        built = true;
        v.inside = inside;
        body.append(h('div', { class: 'job-asked' }, h('small', {}, 'Asked'), h('div', { class: 'md' }, md(it.text))), inside.el, result, cost);
        for (const x of items.values()) if (x.parent === it.id && !views.has(x.id)) place(x);
        answer();
      }
      if (yes) body.classList.add('fresh');
      body.hidden = !yes;
      top.setAttribute('aria-expanded', String(yes));
      wake();
    }
    const answer = () => { const x = v.item; if (built && x.result && shown !== x.result) { shown = x.result; result.replaceChildren(h('small', {}, x.state === 'failed' ? 'What went wrong' : 'Result'), md(x.result));
      // A teammate's last words are its report. Show them once.
      for (const y of items.values()) if (y.parent === it.id && y.kind === 'text' && y.text.trim() === x.result.trim()) { const el = views.get(y.id)?.el; if (el) el.hidden = true; } } };
    v.open = open;
    v.beat = () => { const s = v.item.state === 'live' ? seconds(Date.now() - v.started) : ''; const t = [v.n > 0 && v.item.state !== 'stopped' && count(v.n, 'step'), s].filter(Boolean).join(', '); if (clock.textContent !== t) clock.textContent = t; };
    // Something happened inside this job.
    v.hear = (x, words) => {
      if (x.images?.length && v.last !== x.id) { v.last = x.id; pic.hidden = false; pic.replaceChildren(shot(x, x.images.length - 1, 'job-shot')); }
      if (v.item.state === 'live' && words) now.say(words);
      v.beat();
    };
    v.update = (x) => {
      const was = v.item.state;
      v.item = x;
      el.dataset.s = x.state;
      if (x.state !== was || !sign.firstChild) sign.replaceChildren(x.state === 'live' ? h('i', { class: 'pulse' }) : icon(x.state === 'done' ? 'check' : x.state === 'failed' ? 'warn' : 'minus', 16));
      if (x.state === 'live') { if (!now.textContent) now.say('Starting', true); } else now.say(x.state === 'stopped' ? 'Stopped' : gist(x.result) || (x.state === 'failed' ? 'It did not work' : 'Done'), x.state !== was ? false : true);
      const c = costOf(x.usage);
      cost.hidden = !c;
      if (c) { cost.textContent = `${[c.priced && `${c.words[0].toUpperCase()}${c.words.slice(1)}`, c.tokens].filter(Boolean).join(', ')}${x.model ? `, with ${x.model}` : ''}${x.saver ? '. A smaller model than usual, because of your saving mode.' : ''}`; clock.title = c.words; }
      answer();
      v.beat();
    };
    v.update(it);
    v.put = (host) => { host.steps = null; if (host !== root) el.classList.remove('rise'); drop(host, el, it.by || ''); };
    return v;
  }
  const heard = (it) => (it.kind === 'tool' ? it.label : it.kind === 'text' ? (it.state === 'live' ? 'Writing' : gist(it.text)) : it.kind === 'ask' ? (it.state === 'waiting' ? 'Needs your OK' : '') : it.kind === 'task' ? (it.state === 'live' ? `Asks ${nice(who(it.to).name)}` : '') : '');
  function bubble(it, isNew) {
    let words = heard(it), from = it;
    for (let p = it.parent, first = true; p && items.has(p); p = items.get(p).parent, first = false) {
      const v = views.get(p);
      if (isNew && it.kind === 'tool') { counts.set(p, (counts.get(p) || 0) + 1); }
      if (v?.hear) { v.n = counts.get(p) || 0; v.hear(it, first || !words ? words : it.kind === 'ask' && it.state === 'waiting' ? words : `${nice(who(from.by).name)}: ${words}`); }
      from = it;
    }
  }
  const counts = new Map();

  function place(it) {
    if (!MAKE[it.kind]) return;
    const host = it.kind === 'error' ? root : hostOf(it); // trouble inside a job is never hidden in it
    if (!host) return; // inside a job nobody opened yet
    const v = MAKE[it.kind](it);
    views.set(it.id, v);
    v.put(host);
    if (it.kind === 'task' && kids.has(it.id)) for (const x of items.values()) if (inJob(x, it.id)) { v.n = counts.get(it.id) || 0; v.hear(x, it.state === 'live' ? heard(x) : ''); }
  }
  const inJob = (x, job) => { for (let p = x.parent; p; p = items.get(p)?.parent) if (p === job) return true; return false; };
  const kids = new Set(); // jobs in which something happened
  function take(it) {
    const isNew = !items.has(it.id);
    items.set(it.id, it);
    if (it.parent) kids.add(it.parent);
    if (hello) { hello.remove(); hello = null; }
    if (isNew) place(it); else views.get(it.id)?.update?.(it);
    if (it.parent) bubble(it, isNew);
    if (it.kind === 'ask') paintDock();
    stale = true;
    wake();
  }

  /* the team beside the chat */
  const comb = teamComb({ onpick(a) { while (older.length) turnBefore(older.pop()); const v = [...views.values()].filter((x) => x.item?.kind === 'task' && key(x.who.name) === key(a.name)).pop(); if (!v) return false; follow = false; for (let p = v.item.parent; p; p = items.get(p)?.parent) views.get(p)?.open?.(true); v.el.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' }); v.el.classList.remove('found'); void v.el.offsetWidth; v.el.classList.add('found'); return true; } });
  const nowBox = h('div', { class: 'now' });
  const spent = h('button', { class: 'spent', type: 'button', 'aria-haspopup': 'dialog', hidden: true, onclick: () => showCost() });
  const nowRows = new Map();
  function paintTeam() {
    const lit = new Map(), links = new Map(), done = new Set(), bad = new Set(), doing = new Map();
    const boss = key(lead().name);
    let from = 0; // only the newest request counts
    const all = [...items.values()];
    for (let i = all.length - 1; i >= 0; i--) if (all[i].kind === 'user') { from = i; break; }
    let topLive = false;
    for (const it of all.slice(from)) {
      const by = key(who(it.by).name);
      if (it.kind === 'task') {
        const a = who(it.to), k = key(a.name);
        comb.meet(a, by);
        if (it.state === 'live') { lit.set(k, 'work'); links.set(k, by); if (!doing.has(k)) doing.set(k, [a, 'Starting']); } else if (it.state === 'done') { done.add(k); bad.delete(k); } else if (it.state === 'failed') bad.add(k);
      }
      if (/^(tool|text)$/.test(it.kind) && it.state !== 'live' && doing.has(by)) doing.set(by, [who(it.by), heard(it)]);
      if (it.state === 'live' && it.kind !== 'task') doing.set(by, [who(it.by), it.kind === 'tool' ? it.label : 'Writing']);
      if (it.kind === 'ask' && it.state === 'waiting') { lit.set(by, 'ask'); doing.set(by, [who(it.by), 'Needs your OK']); }
      if (!it.parent && (it.state === 'live' || it.state === 'waiting')) topLive = true;
    }
    for (const [k, v] of doing) if (k !== boss && !lit.has(k)) v[1] = bad.has(k) ? 'Could not finish' : 'Done';
    if (running && lit.get(boss) !== 'ask') lit.set(boss, 'work');
    if (!running) { for (const [k, v] of lit) if (v === 'work') lit.delete(k); links.clear(); }
    comb.show({ lit, links, done, bad });
    if (doing.size > 1) box.classList.remove('solo');
    if (running && !doing.has(boss)) doing.set(boss, [lead(), links.size ? 'Waiting for the team' : 'Thinking']);
    const rows = running ? [...doing] : [];
    for (const [k, r] of nowRows) if (!rows.some(([x]) => x === k)) { leave(r.el); nowRows.delete(k); }
    for (const [k, [a, t]] of rows) {
      let r = nowRows.get(k);
      if (!r) { const line = liner('now-line'); r = { line, el: h('div', { class: 'now-row rise', dataset: { c: a.color || 'yellow' } }, h('b', {}, nice(a.name)), line) }; nowRows.set(k, r); nowBox.append(r.el); }
      r.line.say(t);
      r.el.classList.toggle('asks', t === 'Needs your OK');
    }
    nowBox.dataset.n = rows.length;
    tail.classList.toggle('on', running && !topLive);
    if (running && !topLive) { const now = data.group && data.working?.length ? who(data.working.at(-1)) : lead(); tail.lastChild.say(`${nice(now.name)} is typing`); }
    const c = costOf(usage);
    spent.hidden = !c;
    if (c && spent.dataset.sig !== c.words + c.tokens) { spent.dataset.sig = c.words + c.tokens; spent.textContent = c.words; spent.title = c.priced ? c.tokens : `${c.tokens}. The price of this AI is not known.`; spent.setAttribute('aria-label', `This chat so far: ${c.words}`); }
  }
  // Who used how much. Every job counts only its own work, so what is left of the whole is the lead's.
  function showCost() {
    const c = costOf(usage);
    if (!c) return;
    const mates = new Map();
    for (const it of items.values()) {
      if (it.kind !== 'task' || !costOf(it.usage)) continue;
      const a = who(it.to), m = mates.get(key(a.name)) || { a, in: 0, cached: 0, out: 0, cost: 0, plan: 0, known: true };
      for (const k of ['in', 'cached', 'out', 'plan']) m[k] += num(it.usage[k]);
      if (Number.isFinite(it.usage.cost)) m.cost += it.usage.cost; else m.known = false;
      if (it.usage.known === false) m.known = false;
      mates.set(key(a.name), m);
    }
    const all = [...mates.values()], rest = { a: lead(), known: usage.known !== false || all.some((m) => !m.known) };
    for (const k of ['in', 'cached', 'out', 'cost', 'plan']) rest[k] = Math.max(0, num(usage[k]) - all.reduce((n, m) => n + m[k], 0));
    // Jobs from before Hive counted them would look like the lead's work.
    if ([...items.values()].some((it) => it.kind === 'task' && !it.usage)) all.length = 0; else if (costOf(rest)) all.push(rest);
    const rows = all.length > 1 ? all.sort((x, y) => y.cost - x.cost || y.in - x.in) : [];
    const line = (name, n) => h('div', {}, h('dt', {}, name), h('dd', {}, short(n)));
    const d = dialog({ title: 'This chat so far', body: [
      h('p', { class: 'cost-big' }, c.words),
      c.part && h('p', { class: 'muted small-text' }, 'It used an AI whose price is not known, and that part is not counted.'),
      !c.priced && h('p', { class: 'muted small-text' }, 'The price of this AI is not known, so only the tokens are shown.'),
      h('dl', { class: 'cost-parts' }, line('Tokens read', c.read), c.cached > 0 && line('Of these from cache, which costs much less', c.cached), line('Tokens written', c.out)),
      rows.length > 0 && h('div', { class: 'cost-who' }, h('h3', {}, 'By agent'), rows.map((m) => { const x = costOf(m); return h('div', { class: 'who-row', title: x.tokens }, badge(m.a, 26, mark(m.a)), h('b', {}, nice(m.a.name)), h('span', {}, x.words)); })),
      h('p', { class: 'muted small-text' }, 'Worked out from public prices, in US dollars. The bill of your AI company is what counts. ', h('a', { href: '#/connect?part=cost', onclick: () => d.close() }, 'Limit and saving'))] });
  }

  /* an approval: always right above the box you type in */
  const dock = h('div', { class: 'dock', role: 'region', 'aria-label': 'Needs your OK', hidden: true });
  const heardAloud = h('p', { class: 'hidden-text', role: 'status', 'aria-live': 'assertive' });
  let docked = null, answering = false; // answering: the person's focus was on the question
  function paintDock() {
    const open = [...items.values()].filter((x) => x.kind === 'ask' && x.state === 'waiting');
    const it = open.find((x) => x.id === docked?.id) || open[0];
    if (!it) {
      if (docked) { const mine = answering || dock.contains(document.activeElement); docked = null; answering = false; dock.hidden = true; heardAloud.textContent = ''; if (mine) text.focus({ preventScroll: true }); titles(); }
      return;
    }
    if (docked?.id === it.id) { const n = dock.querySelector('.dock-n'); if (n) n.textContent = open.length > 1 ? `1 of ${open.length}` : ''; return; }
    const mine = answering || dock.contains(document.activeElement);
    answering = false;
    const a = who(it.by);
    const places = S.studio?.places || [];
    const limit = it.tool === 'go_on'; // not a change: the team has used a lot, and asks to carry on
    const month = limit && /limit/i.test(it.label || ''); // it would pass the limit the person set for a month
    // A picture costs money right away, so what the engine says about the price stands on a line of its own: "Makes 2 thumbnails: 2 thumbnails with ChatGPT, about $0.08."
    const costly = it.tool === 'paid_ai', paid = it.tool === 'make_thumbnail', [, what, price] = (paid && /^([^:]+): (.+)$/s.exec(it.label)) || (costly && /^(.+?\?) (.+)$/s.exec(it.label)) || [null, it.label, ''];
    const place = limit || paid || costly ? '' : it.place || places.find((p) => String(it.label || '').includes(p.name))?.name || (places.length === 1 ? places[0].name : '');
    const choose = async (allow) => { answering = true; buttons.forEach((b) => { b.disabled = true; }); try { await post('chat/answer', { id, item: it.id, allow }); } catch (e) { answering = false; toast(e.message, { bad: true }); buttons.forEach((b) => { b.disabled = false; }); } };
    const btn = (label, allow, cls = '') => h('button', { class: 'btn ' + cls, type: 'button', disabled: true, onclick: () => choose(allow) }, label);
    const inGame = !!data.project && data.project !== 'global' && !!gameName(data.project);
    const each = /^(user_mouse_input|user_keyboard_input|execute_luau|insert_asset|generate_avatar|generate_scene|generate_procedural_model)$/.test(it.tool); // always allow does not cover these
    const buttons = [btn(limit ? 'Go on' : 'Allow', 'once', 'primary'), !it.always && !limit && !each && (inGame ? allowed(data.project, data.options) === 'ask' && h('button', { class: 'btn', type: 'button', disabled: true, onclick: async () => { buttons.forEach((b) => { b.disabled = true; }); if (!await setAllow(data.project, 'game', 'ask')) { buttons.forEach((b) => { b.disabled = false; }); return; } if (items.get(it.id)?.state === 'waiting') choose('once'); } }, `Always allow in ${gameName(data.project)}`) : btn('Allow for this chat', 'chat')), btn(limit ? 'Finish here' : "Don't allow", 'no', 'ghost no'), each && !it.always && btn('Allow for this chat', 'chat', 'ghost')].filter(Boolean);
    const more = h('div', { class: 'dock-more', hidden: true });
    const lines = String(it.detail || '').split('\n').length;
    const open1 = it.tool === 'execute_luau' ? `Show the code, ${count(lines, 'line')}` : 'Show exactly what';
    const peek = it.detail && h('button', { class: 'plain-link', type: 'button', 'aria-expanded': 'false', onclick: () => { if (!more.firstChild) more.append(codeBox(it.detail)); more.hidden = !more.hidden; peek.setAttribute('aria-expanded', String(!more.hidden)); peek.lastChild.textContent = more.hidden ? open1 : 'Hide it'; wake(); } }, icon('code', 16), h('span', {}, open1));
    const rows = String(it.detail || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 60)), 0);
    if (peek && (rows <= 8 || reveal(String(it.detail)) !== String(it.detail))) peek.click(); // short enough to read before saying yes
    docked = it;
    dock.dataset.c = a.color || 'yellow';
    fill(dock, h('div', { class: 'dock-in' }, h('div', { class: 'dock-head' }, badge(a, 34, mark(a)), h('span', {}, h('b', {}, nice(a.name)), ' needs your OK'), h('span', { class: 'dock-n muted' }, open.length > 1 ? `1 of ${open.length}` : ''), place && h('span', { class: 'tag' }, icon('gamepad', 14), place)),
      h('p', { class: 'dock-what' }, what), price && h('p', { class: 'dock-price' }, icon('coin', 18), h('span', {}, price.split(/(about \$[\d.,]*\d|under \$[\d.,]*\d|(?:the )?price (?:is )?not known|costs money for each message)/i).map((x, i) => (i % 2 ? h('b', {}, x) : x)))),
      it.why && costly ? h('p', { class: 'dock-why' }, it.why) : it.why && h('p', { class: 'dock-why' }, 'The agent writes, not checked by Hive: ', h('bdi', {}, `"${it.why}"`)),
      month ? h('p', { class: 'muted small-text' }, 'You set this limit yourself. If you finish here, no new work starts. The lead only sums up what is done so far. ', h('a', { href: '#/connect?part=cost' }, 'Change the limit'))
        : limit ? h('p', { class: 'muted small-text' }, 'Every request is billed by your AI. If you finish here, the lead sums up what is done.') : h('p', { class: 'muted small-text' }, costly ? 'Allow counts for this whole chat. If you say no, the others go on without it.' : it.always ? it.note || 'Hive asks about this one every time.' : it.note && allowed(data.project, data.options) !== 'ask' ? it.note : each ? 'Allow for this chat: the same kind of step is not asked again here.' : inGame ? `With always allow it goes on by itself. ${stillAsks(data.project, data.options)}` : 'Allow for this chat: the same kind of change is not asked again here.'), more, h('div', { class: 'dock-do' }, buttons, h('span', { class: 'grow' }), peek)));
    dock.hidden = false;
    // A question that slides in under a moving mouse must not be answered by accident.
    setTimeout(() => { if (docked !== it) return; buttons.forEach((b) => { b.disabled = false; }); if (mine) buttons[0].focus({ preventScroll: true }); }, 380);
    heardAloud.textContent = `${nice(a.name)} needs your OK: ${it.label}.${it.why ? (costly ? ' ' : ' The agent writes: ') + it.why : ''}`;
    titles();
    wake();
  }
  const titles = () => { if (!gone) setTitle((docked ? 'Needs your OK: ' : '') + (data.title || 'New chat') + ' - Hive'); };

  /* who is in this chat, and who answers */
  const isIn = () => (isGroup(data) ? data.agents.map(inChat) : [lead()]);
  const toKey = 'hive-to:' + id;
  let to = sessionStorage.getItem(toKey) || 'all';
  const sendTo = () => (to === 'auto' || to === 'all' || isIn().some((a) => a.id === to) ? to : 'all');
  async function setMembers(ids) {
    const was = isIn().map((a) => a.id), add = ids.filter((x) => !was.includes(x)), remove = was.filter((x) => !ids.includes(x));
    if (!add.length && !remove.length) return;
    if (running) return toast('The team is still working. Change the group when it is done.');
    try { await post('chat/agents', { id, ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) }); await fresh1(); list.load(); } catch (e) { toast(e.message, { bad: true }); }
  }
  const pickMembers = async () => { if (running) return toast('The team is still working. Change the group when it is done.'); const ids = await pickAgents({ title: 'Who is in this chat?', text: `Press the agents you want, up to ${MOST}.`, now: isIn().map((a) => a.id) }); if (ids) await setMembers(ids); say.focus(); };
  /* writing */
  const door = gate(() => say.focus());
  const say = sayBox({ text: drafts.get(id), saved: (v) => drafts.set(id, v), place: () => (isGroup(data) ? 'Message the group' : `Message ${nice(lead().name)}`), people: () => { const inside = isIn(); return [...inside, ...leads().filter((a) => !inside.some((x) => x.id === a.id))]; },
    onpeople: (a) => { if (!isIn().some((x) => x.id === a.id)) setMembers([...isIn().map((x) => x.id), a.id]); },
    choices: () => chatChoices({ chat: () => ({ id, project: data.project, options: data.options }), who: isIn, to: sendTo, set: (v) => { to = v; sessionStorage.setItem(toKey, v); paintSay(); }, members: pickMembers }),
    stop: () => post('chat/stop', { id }), shut: () => { const shut = door.shut(isIn()); if (running) door.el.hidden = true; return shut; }, show: door.show,
    send: async (words) => { await linkOpen(data.project, data.options?.allow === 'auto'); const t = sendTo(), named = isIn().some((a) => words.toLowerCase().includes('@' + a.name.toLowerCase())); await post('chat/send', { id, text: words, ...(isGroup(data) && t !== 'auto' && !named ? { to: t === 'all' ? 'all' : [t] } : {}) }); follow = true; wake(); } });
  const text = say.text, ready = say.ready;
  let paying = '';
  const paintSay = () => { const sig = JSON.stringify([data.ai, data.plan]); say.paint(sig !== paying ? planLine(lead(), data) : undefined); paying = sig; };

  /* status and the live line to the engine */
  function status(s) {
    const was = running;
    running = !!s.running;
    if (s.usage) usage = s.usage;
    for (const k of ['ai', 'plan', 'options', 'agents', 'group', 'working']) if (k in s) data[k] = s[k];
    stillAuto();
    if (running) { fill(done); looked = ''; }
    say.working(running); paintTop();
    box.classList.toggle('running', running);
    if (was && !running) { fresh1(); list.load(); see(); }
    if (!running) paintChanged();
    stale = true; wake();
  }
  // Always allow for this chat ends when the game gets another place. The engine says it only when asked.
  let trusted = null;
  const stillAuto = () => {
    const now = placeOf(data.project);
    if (trusted !== null && now !== trusted) { trusted = null; if (allowed(data.project) !== 'game') allowEnded(data.project); fresh1(); } else trusted = data.options?.allow === 'auto' ? now : null;
  };
  const fresh1 = async () => { try { const d = await get('chat', { id }); if (!gone) { for (const k of ['title', 'agents', 'group', 'options', 'agent']) data[k] = d[k]; paintTop(); name.textContent = d.title || 'New chat'; titles(); } } catch { /* next time */ } };
  function apply(m) {
    if (m.t === 'item') { if (!known(items.get(m.item.id), m.item)) take(m.item); }
    else if (m.t === 'delta') { const it = items.get(m.id); if (!it) return; it.text = (it.text || '') + m.text; views.get(m.id)?.words?.add(m.text); } else if (m.t === 'status') status(m);
  }
  // On every (re)connect the engine first sends the whole chat again if anything happened since rev, so nothing is ever missed.
  let es, retry = 0;
  function connect() {
    if (gone || document.hidden) return; // an open line means that somebody looks at this chat
    es?.close();
    es = new EventSource('/api/chat/events?' + new URLSearchParams({ id, rev: data.rev || '' }));
    es.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } apply(m); };
    es.onerror = () => {
      if (!es || es.readyState !== 2 || gone) return;
      clearTimeout(retry);
      retry = setTimeout(async () => { try { await get('chat', { id }); } catch (e) { if (e.status === 404) { if (!gone) go('work'); return; } } connect(); }, 1500);
    };
  }
  const known = (a, b) => a && a.state === b.state && a.text === b.text && a.result === b.result && a.label === b.label && a.images?.length === b.images?.length && a.model === b.model && JSON.stringify(a.usage) === JSON.stringify(b.usage);
  /* A long chat opens with its newest turns. The older ones are built above them, newest first, a few milliseconds at a time. */
  const NEW = 6;
  let older = []; // turns that are not on the page yet, each a list of ids
  function all(d) {
    data.title = d.title;
    const list = d.items || [], starts = list.flatMap((it, i) => (it.kind === 'user' && !it.parent ? [i] : [])), from = starts.length > NEW ? starts[starts.length - NEW] : 0;
    for (let i = 0; i < from; i++) {
      const it = list[i];
      items.set(it.id, it);
      if (it.parent) { kids.add(it.parent); bubble(it, true); }
      if (!older.length || (it.kind === 'user' && !it.parent)) older.push([]);
      older.at(-1).push(it.id);
    }
    for (let i = from; i < list.length; i++) take(list[i]);
    status(d);
    if (older.length) setTimeout(build, 320); // after the page has arrived
  }
  function build() {
    if (gone || !older.length) return;
    if (lastTop > 4000 && performance.now() - moved < 200) { setTimeout(build, 200); return; } // somebody scrolls, and what comes next is there already
    if (lastTop < 1) scroller.scrollTop = 1; // at the very top the browser does not hold the place by itself
    const until = performance.now() + 9, was = HOLDS ? 0 : scroller.scrollHeight;
    do turnBefore(older.pop()); while (older.length && performance.now() < until);
    if (!HOLDS) scroller.scrollTop = lastTop = scroller.scrollTop + scroller.scrollHeight - was;
    if (older.length) idle(build, 200);
  }
  function turnBefore(ids) {
    const { turn, steps: was, by } = root;
    Object.assign(root, { before: flow.firstChild, turn: null, steps: null, by: null });
    try { for (const x of ids) place(items.get(x)); } finally { Object.assign(root, { before: null, turn, steps: was, by }); }
  }
  /* put together */
  const name = h('small', {}, data.title || 'New chat'), top = h('div', { class: 'chat-top' });
  const line = topLine({ game: () => data.project, allow: () => allowed(data.project, data.options), still: () => stillAsks(data.project, data.options), off: () => setAllow(data.project, 'ask', allowed(data.project, data.options), id) });
  const member = (a) => h('button', { class: 'member', type: 'button', title: nice(a.name), 'aria-label': nice(a.name) + ', in this group', onclick: (e) => menu(e.currentTarget, [!a.gone && { icon: 'agents', label: `Open ${nice(a.name)}`, run: () => { location.hash = link('agents', 'edit', a.id); } }, isIn().length > 1 && { icon: 'close', label: 'Take out of the group', run: () => setMembers(isIn().map((x) => x.id).filter((x) => x !== a.id)) }].filter(Boolean)) }, badge(a, 34, mark(a)));
  const paintTop = () => {
    const a = lead(), in1 = isIn(), sig = JSON.stringify([isGroup(data), in1.map((x) => [x.id, x.name, x.color, x.icon])]);
    if (top.dataset.sig !== sig) {
      top.dataset.sig = sig;
      fill(top, isGroup(data) ? h('div', { class: 'chat-group' }, h('div', { class: 'members', role: 'group', 'aria-label': 'Members' }, in1.map(member), in1.length < MOST && leads().length > in1.length && h('button', { class: 'member add', type: 'button', title: 'Add an agent', 'aria-label': 'Add an agent', onclick: pickMembers }, icon('plus', 18))), h('span', {}, h('h1', { tabindex: '-1' }, in1.map((x) => nice(x.name)).join(', ')), name)) : whoTop(a, name));
    }
    box.classList.toggle('solo', isGroup(data) || (!teamOf(a).length && ![...items.values()].some((it) => it.kind === 'task')));
    line.paint(); paintSay();
  };
  /* what changed in the game since the last thing you said */
  const done = h('div', { class: 'changed-box' });
  let looked = '';
  async function paintChanged() {
    if (running) return;
    const all = await get('changes').catch(() => []), last = [...items.values()].filter((x) => x.kind === 'user' && !x.parent).pop()?.at || 0, mine = all.filter((c) => c.chat === id && !c.undo && c.at >= last), now = JSON.stringify([mine.map((c) => c.id), all.filter((c) => c.undo).map((c) => c.undo)]);
    if (gone || running || now === looked) return;
    looked = now;
    fill(done, mine.length > 0 && changed(mine.reverse(), all, paintChanged)); wake();
  }
  /* it was seen: the dot goes */
  const see = () => { if (!gone && !document.hidden && document.hasFocus()) post('chat/seen', { id }).then(() => list.load()).catch(() => {}); };
  const box = h('div', { class: 'work work-chat' }, h('div', { class: 'work-in' }, list.el,
    h('div', { class: 'work-main' },
      h('div', { class: 'chat-heads' }, h('header', { class: 'chat-head' }, talksButton(here), top, spent,
        h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'More for this chat', onclick: (e) => menu(e.currentTarget, [{ icon: 'plus', label: 'New chat', run: () => { location.hash = isGroup(data) ? '#/work?group=1' : newChat(data.agent); } }, isGroup(data) ? { icon: 'agents', label: 'Change the group', run: pickMembers } : lead().id && { icon: 'agents', label: `Open ${nice(lead().name)}`, run: () => { location.hash = link('agents', 'edit', lead().id); } }, !isGroup(data) && leads().length > 1 && { icon: 'agents', label: 'Add another agent', run: pickMembers }, null, ...chatItems(data, (t) => { name.textContent = t; titles(); }, () => location.replace(isGroup(data) ? '#/work?group=1' : newChat(data.agent)))].filter((x) => x !== undefined && x !== false && x !== '')) }, icon('more'))), line.el),
      scroller, h('div', { class: 'foot' }, newest, dock, door.el, say.el, heardAloud)),
    h('aside', { class: 'work-side' }, comb.el, nowBox)));
  scroller.firstChild.insertBefore(done, tail);
  paintTop();
  comb.lead(lead(), remember.comb === data.agent);
  remember.comb = data.agent;
  box.classList.add('loading');
  all(data);
  if (!items.size) { hello = isGroup(data) ? h('div', { class: 'intro' }, faces(data, 56), h('h2', {}, 'Write to the group'), h('p', { class: 'muted' }, 'Everyone answers in turn. Type @ to ask one of them.')) : intro(lead(), say.set, comb.hint); flow.before(hello); }
  box.placeCursor = () => { text.focus({ preventScroll: true }); text.setSelectionRange(text.value.length, text.value.length); scroller.scrollTop = scroller.scrollHeight; lastTop = scroller.scrollTop; titles(); requestAnimationFrame(() => { scroller.scrollTop = scroller.scrollHeight; box.classList.remove('loading'); }); setTimeout(() => box.classList.remove('loading'), 300); };
  connect();
  const beat = setInterval(() => { if (running) for (const v of views.values()) if (v.item?.state === 'live') v.beat?.(); }, 1000);
  see();
  ctx.onState(() => { stillAuto(); comb.lead(lead()); paintTop(); list.load(); paintChanged(); stale = true; wake(); });
  const seen = () => { if (document.hidden) { clearTimeout(retry); es?.close(); es = null; } else { if (!es) connect(); wake(); see(); } };
  addEventListener('focus', see);
  document.addEventListener('visibilitychange', seen);
  const address = location.hash;
  const left = () => { if (location.hash !== address) end(); };
  function end() { if (gone) return; gone = true; es?.close(); clearTimeout(retry); clearInterval(beat); comb.end(); list.end(); sizes.disconnect(); removeEventListener('pointerup', up); removeEventListener('focus', see); removeEventListener('hashchange', left); document.removeEventListener('visibilitychange', seen); }
  addEventListener('hashchange', left);
  dispose = end;
  return box;
}
