// Share: give someone your team as one file, or add a team someone sent you.
import { S, h, fill, icon, post, toast, seg, toggle, field, input, select, hexBadge, pageHead, empty, link, load, count, sys } from './core.js';

const STUDIO = { off: 'No Studio', look: 'Only looks in Studio', work: 'Works in Studio' };
const aiName = (kind) => S.connections?.kinds?.find((k) => k.kind === kind)?.name || ({ claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', openrouter: 'OpenRouter', ollama: 'Ollama' })[kind] || 'another AI';
const low = (s) => String(s).toLowerCase();
const mate = (a, name) => S.agents.find((x) => x.scope === a.scope && low(x.name) === low(name)) || S.agents.find((x) => x.scope === 'global' && low(x.name) === low(name));
const box = (kind, ic, ...kids) => h('div', { class: 'note-box' + (kind ? ' ' + kind : '') }, icon(ic, 18), h('div', {}, kids));

/* ---------- what is in a file ---------- */
function agentRow(a, removed = [], as) {
  const facts = [
    a.team.length && ['Team', a.team.join(', ')], ['Studio', STUDIO[a.studio]], a.ai && ['AI', [aiName(a.ai.kind), a.ai.model].filter(Boolean).join(', ')],
    (a.tools.length || a.noTools) && ['Tools in Claude Code', a.tools.join(', ') || 'None'], a.topics.length && ['Reads', a.topics.join(', ')],
  ].filter(Boolean);
  return h('details', { class: 'sh-item' },
    h('summary', {}, hexBadge(a.color, a.icon, 34), h('div', {}, h('b', {}, a.name), h('p', {}, a.description)), as && h('span', { class: 'tag' }, 'Becomes ' + as), removed.length ? h('span', { class: 'tag sh-warn' }, count(removed.length, 'part') + ' removed') : null, icon('down', 18)),
    h('div', { class: 'sh-open' },
      removed.length ? box('bad', 'shield', h('b', {}, 'Removed for safety'), h('ul', {}, removed.map((r) => h('li', {}, h('code', {}, r.field), ' ' + r.why)))) : null,
      h('dl', { class: 'facts' }, facts.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      h('pre', { class: 'sh-text', tabindex: '0', 'aria-label': 'Instructions of ' + a.name }, a.instructions || 'No instructions.')));
}
function noteRows(pack) {
  return pack.topics.map((t) => h('details', { class: 'sh-item' },
    h('summary', {}, h('span', { class: 'sh-topic', dataset: { c: t.color } }, icon(t.icon, 20)), h('div', {}, h('b', {}, t.name), h('p', {}, count(t.notes, 'note'))), icon('down', 18)),
    h('div', { class: 'sh-open' }, pack.notes.filter((n) => low(n.topic) === low(t.name)).map((n) => h('div', {}, h('h4', {}, n.title), h('pre', { class: 'sh-text', tabindex: '0', 'aria-label': n.title }, n.text))))));
}
const inside = (pack, as = () => '') => h('div', { class: 'sh-list' }, pack.agents.map((a) => agentRow(a, pack.removed.filter((r) => r.agent === a.name), as(a.name))), noteRows(pack));

/* ---------- give ---------- */
const chosen = new Set(), topics = new Set(); // kept while you look at another page
let packName = '', keep = false;

function give(ctx) {
  if (!S.agents.length && !S.notes.length) return h('div', {}, empty('agents', 'Nothing to share yet', 'Make an agent or a team first. Then you can send it to someone as one file.', h('a', { class: 'btn primary', href: '#/agents' }, icon('agents', 18), 'Go to Agents')));
  const picks = h('div', { class: 'stack' }), out = h('div', { class: 'sh-side' });
  let made = null, turn = 0, timer = null, seen = '';

  // A lead brings its team along, so those boxes are on and can't be switched off.
  const along = () => {
    const all = new Set();
    const take = (a) => { for (const n of a?.team || []) { const m = mate(a, n); if (m && !all.has(m.id)) { all.add(m.id); take(m); } } };
    for (const id of chosen) take(S.agents.find((a) => a.id === id));
    return all;
  };
  const row = (a, team) => {
    const extra = team.has(a.id) && !chosen.has(a.id);
    return h('label', { class: 'sh-pick' + (extra ? ' along' : '') },
      h('input', { type: 'checkbox', checked: chosen.has(a.id) || extra, disabled: extra, dataset: { id: a.id }, onchange: (e) => { if (e.target.checked) chosen.add(a.id); else chosen.delete(a.id); paintPicks(a.id); build(); } }),
      hexBadge(a.color, a.icon, 34), h('span', { class: 'grow' }, a.name),
      extra ? h('span', { class: 'muted small-text' }, 'Comes with its lead') : a.team?.length ? h('span', { class: 'muted small-text' }, 'Leads ' + count(a.team.length, 'agent')) : null);
  };
  function paintPicks(focus) {
    const team = along();
    const withNotes = S.topics.map((t) => [t, S.notes.filter((n) => n.topic === t.name).length]).filter(([, n]) => n);
    fill(picks,
      h('section', { class: 'panel stack' }, h('h2', {}, 'Agents'),
        S.agents.length ? S.scopes.filter((s) => S.agents.some((a) => a.scope === s.id)).map((s) => h('div', { class: 'sh-group', role: 'group', 'aria-label': s.name }, S.scopes.length > 1 && h('h3', { class: 'muted' }, s.name), S.agents.filter((a) => a.scope === s.id).map((a) => row(a, team)))) : h('p', { class: 'muted' }, 'You have no agents yet.')),
      withNotes.length ? h('section', { class: 'panel stack' }, h('h2', {}, 'Memory'), h('p', { class: 'muted' }, 'Leave this empty to share only the agents.'),
        h('div', { class: 'sh-topics' }, withNotes.map(([t, n]) => h('button', { type: 'button', class: 'tag', dataset: { id: 'topic ' + t.name }, 'aria-pressed': String(topics.has(t.name)), onclick: () => { if (topics.has(t.name)) topics.delete(t.name); else topics.add(t.name); paintPicks('topic ' + t.name); build(); } }, icon(t.icon, 16), t.name, h('span', { class: 'num' }, n))))) : null);
    if (focus) [...picks.querySelectorAll('[data-id]')].find((x) => x.dataset.id === focus)?.focus({ preventScroll: true });
  }

  const nameBox = input(packName, { placeholder: 'My team', maxlength: 60, oninput: (e) => { packName = e.target.value; build(400); } });
  const found = () => {
    const all = made.contains.personal, out = all.filter((p) => p.out), gone = all.filter((p) => !p.stays && !p.out), stays = all.filter((p) => p.stays);
    const line = (p) => {
      const src = p.in === 'agent' ? S.agents.find((a) => a.name === p.name) : p.in === 'note' && S.notes.find((n) => n.title === p.name);
      const where = p.in === 'topic' ? `The topic ${p.name}` : `${p.name}, line ${p.line}`;
      return h('li', {}, src ? h('a', { href: p.in === 'agent' ? link('agents', 'edit', src.id) : link('memory', 'note', src.id) }, where) : where, ` has ${p.what}: `, h('code', {}, p.text));
    };
    const few = (l) => [l.slice(0, 6).map(line), l.length > 6 && h('li', {}, `and ${l.length - 6} more`)];
    return [
      out.length ? box('bad', 'shield', h('b', {}, 'Keys and passwords taken out of the file'), h('ul', {}, few(out))) : null,
      gone.length ? box('bad', 'eye', h('b', {}, keep ? 'This stays in the file' : 'Taken out of the file'), h('ul', {}, few(gone)), toggle(keep, 'Leave these in', (on) => { keep = on; build(); })) : null,
      stays.length ? box('', 'eye', h('b', {}, 'Your game is named'), h('ul', {}, few(stays)), h('p', { class: 'muted' }, 'This stays in the file. Edit the text if you want it out.')) : null,
    ];
  };
  function paintOut() {
    const none = !chosen.size && !topics.size;
    fill(out, h('section', { class: 'panel stack' }, h('h2', {}, 'In the file'),
      none || !made ? h('p', { class: 'muted' }, none ? 'Pick an agent. A lead brings its whole team.' : 'Putting it together')
        : [field('Name', nameBox), found(),
          h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: save }, icon('share', 18), 'Save file')),
          inside(made.contains), h('p', { class: 'muted small-text' }, 'Never in the file: your keys, chats, game folders and libraries.')]));
  }
  function build(wait = 0) {
    clearTimeout(timer);
    const mine = ++turn;
    if (!chosen.size && !topics.size) { made = null; paintOut(); return; }
    timer = setTimeout(async () => {
      try {
        const r = await post('share/export', { name: packName, agents: [...chosen], topics: [...topics], keep });
        if (mine !== turn) return;
        const typing = document.activeElement === nameBox, opened = [...out.querySelectorAll('details[open] b')].map((b) => b.textContent);
        made = r;
        nameBox.placeholder = r.file.replace(/\.hive$/, '');
        paintOut();
        for (const d of out.querySelectorAll('details')) d.open = opened.includes(d.querySelector('b').textContent);
        if (typing) nameBox.focus({ preventScroll: true });
      } catch (e) { if (mine === turn) toast(e.message, { bad: true }); }
    }, wait);
  }
  async function save() {
    // The name may have changed a moment ago.
    try { made = await post('share/export', { name: packName, agents: [...chosen], topics: [...topics], keep }); } catch (e) { toast(e.message, { bad: true }); return; }
    const url = URL.createObjectURL(new Blob([made.text], { type: 'application/json' }));
    const a = h('a', { href: url, download: made.file });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast(`Saved ${made.file} to your Downloads`);
  }

  const paint = () => {
    const now = JSON.stringify([S.agents.map((a) => [a.id, a.mtime, a.team, a.color, a.icon]), S.notes.map((n) => [n.id, n.mtime, n.topic]), S.topics.map((t) => t.name)]);
    if (now === seen) return;
    seen = now;
    for (const id of [...chosen]) if (!S.agents.some((a) => a.id === id)) chosen.delete(id);
    for (const t of [...topics]) if (!S.topics.some((x) => x.name === t)) topics.delete(t);
    paintPicks(picks.contains(document.activeElement) ? document.activeElement.dataset.id : '');
    build();
  };
  paint(); paintOut();
  ctx.onState(paint);
  return h('div', { class: 'sh-cols' }, picks, out);
}

/* ---------- add ---------- */
let waiting = null; // { text, pack }: a file that was dropped while another part was open
async function openFile(file) {
  if (!file) return null;
  if (file.size > 2.2e6) { toast('That file is too large to be a Hive pack.', { bad: true }); return null; }
  try { const text = await file.text(); return { text, pack: await post('share/look', { text }) }; } catch (e) { toast(e.message, { bad: true }); return null; }
}

function receive() {
  const view = h('div', { class: 'sh-add' });
  let scope = 'global', notes = false;
  const start = () => {
    const file = h('input', { type: 'file', id: 'pack-file', accept: '.hive,application/json', class: 'hidden-text', onchange: async (e) => show(await openFile(e.target.files[0])) });
    fill(view, h('div', { class: 'sh-drop rise' }, icon('down', 34), h('h2', {}, 'Drop a .hive file here'), h('p', { class: 'muted' }, 'You see everything in it before anything is added.'), file, h('label', { class: 'btn primary', for: 'pack-file' }, 'Choose a file')));
  };
  function show(got) {
    if (!got) return start();
    const { text, pack } = got;
    const place = select(scope, S.scopes.filter((s) => !s.missing).map((s) => [s.id, s.name]), (v) => { scope = v; const opened = [...view.querySelectorAll('details')].map((d) => d.open); show(got); view.querySelectorAll('details').forEach((d, i) => { d.open = opened[i]; }); view.querySelector('select')?.focus({ preventScroll: true }); });
    const becomes = new Map(pack.becomes[scope]); // a name that is taken gets a number
    const run = async () => {
      go.disabled = true;
      try { done(await post('share/import', { text, scope, notes }), pack); await load(); } catch (e) { go.disabled = false; toast(e.message, { bad: true }); }
    };
    const label = () => (pack.agents.length ? 'Add ' + count(pack.agents.length, 'agent') : 'Add ' + count(pack.notes.length, 'note'));
    const go = h('button', { class: 'btn primary', type: 'button', onclick: run }, icon('plus', 18), label());
    if (!pack.agents.length) notes = true;
    fill(view, h('div', { class: 'sh-cols rise' },
      h('section', { class: 'panel stack' }, h('div', {}, h('h2', { tabindex: '-1' }, pack.name), h('p', { class: 'muted' }, [pack.agents.length && count(pack.agents.length, 'agent'), pack.notes.length && count(pack.notes.length, 'note'), pack.made && 'made ' + pack.made].filter(Boolean).join(', '))),
        pack.removed.length ? box('bad', 'shield', h('b', {}, 'Some parts were removed for safety'), h('p', {}, 'They could run something on your PC, or do not belong in a pack. Open the agent to see which.')) : null,
        pack.warnings.length ? box('', 'warn', h('ul', {}, pack.warnings.map((w) => h('li', {}, w)))) : null,
        inside(pack, (n) => becomes.get(n))),
      h('div', { class: 'sh-side' }, h('section', { class: 'panel stack' }, h('h2', {}, 'Add it'),
        pack.agents.length ? field('Where', place) : null,
        pack.agents.length && pack.notes.length ? toggle(notes, `Add ${count(pack.notes.length, 'note')} to your memory`, (on) => { notes = on; }) : null,
        box('', 'eye', h('p', {}, 'Agents do what their text says. Open each one and read it before you add a team from someone you don\'t know.')),
        h('div', { class: 'row' }, go, h('button', { class: 'btn', type: 'button', onclick: start }, 'Cancel'))))));
  }
  function done(r, pack) {
    const lead = r.made[pack.agents.findIndex((a) => a.team.length)] || r.made[0];
    const what = [r.made.length && count(r.made.length, 'agent'), r.notes && count(r.notes, 'note')].filter(Boolean).join(' and ');
    fill(view, h('section', { class: 'panel stack sh-done rise' }, h('h2', { tabindex: '-1' }, what ? `Added ${what}` : 'You already had all of this'),
      r.renamed.length ? h('p', { class: 'muted' }, 'You already used some names, so ' + r.renamed.map((x) => `${x.from} is now ${x.to}`).join(', ') + '.') : null,
      h('div', { class: 'row' }, lead ? h('a', { class: 'btn primary', href: link('agents', 'edit', lead.id) }, icon('agents', 18), 'Open ' + lead.name) : h('a', { class: 'btn primary', href: '#/memory' }, icon('book', 18), 'Open Memory'), h('button', { class: 'btn', type: 'button', onclick: start }, 'Add another file'))));
    view.querySelector('h2').focus();
  }
  view.show = show;
  show(waiting);
  waiting = null;
  return view;
}

/* ---------- Hive itself ---------- */
const hiveItself = () => h('section', { class: 'sh-hive' }, h('img', { src: '/img/mark.png', alt: '', width: 48, height: 48 }),
  h('div', { class: 'grow' }, h('h2', {}, 'Give someone Hive'), h('p', { class: 'muted' }, sys().os !== 'windows' ? 'Send them to hivedev.app. They can get Hive there for Windows, macOS and Linux.' : S.share?.setup ? 'Send them Hive Setup.exe. It has everything Hive needs, and nothing of yours.' : 'The setup file is not on this PC. Install Hive with Hive Setup.exe once and a copy is kept here.')),
  S.share?.setup && h('button', { class: 'btn', type: 'button', onclick: () => post('share/setup').catch((e) => toast(e.message, { bad: true })) }, icon('folder', 18), 'Show the file'));

export function render(ctx) {
  let part = ctx.parts[0] === 'add' ? 'add' : 'give';
  const body = h('div', {}), foot = h('div', {});
  let view;
  const paint = () => { view = part === 'add' ? receive() : give(ctx); fill(body, view); };
  // The address follows without opening the page again, so nothing you picked is lost.
  const swap = (p) => { part = p; paint(); };
  const tabs = h('div', {});
  const paintTabs = () => fill(tabs, seg(part, [['give', 'Give your team', 'share'], ['add', 'Add a team', 'plus']], swap, 'What do you want to do'));
  paintTabs(); paint();
  let has = null;
  const paintFoot = () => { if (has !== !!S.share?.setup) { has = !!S.share?.setup; fill(foot, hiveItself()); } };
  paintFoot(); ctx.onState(paintFoot);

  const page = h('div', { class: 'page sh-page' }, pageHead('Share'), tabs, body, foot);
  // A file can be dropped anywhere on the page.
  let depth = 0;
  const files = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const off = () => { depth = 0; page.classList.remove('sh-over'); };
  page.addEventListener('dragenter', (e) => { if (files(e)) { e.preventDefault(); depth++; page.classList.add('sh-over'); } });
  page.addEventListener('dragleave', (e) => { if (files(e) && --depth <= 0) off(); });
  page.addEventListener('dragover', (e) => { if (files(e)) e.preventDefault(); });
  page.addEventListener('drop', async (e) => {
    if (!files(e)) return;
    e.preventDefault(); off();
    const got = await openFile(e.dataTransfer.files[0]);
    if (!got) return;
    if (part === 'add') view.show(got); else { waiting = got; part = 'add'; paintTabs(); paint(); }
  });
  return page;
}
