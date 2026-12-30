// Memory: topics and notes. Libraries have their own page (library.js), which uses some of the pieces here.
import {
  S, h, fill, icon, get, post, act, load, go, link, setGuard, topicOf, hexBadge, toast, undoToast, menu, dialog, ask,
  field, input, textarea, select, toggle, chips, pickColor, pickIcon, count, copyText, empty, pageHead, sys, cmd,
} from './core.js';
import { md } from './md.js';

export function render(ctx) {
  const [kind, a, b] = ctx.parts;
  if (kind === 'topic' && a) return topicPage(ctx, a);
  if (kind === 'note' && a) return ctx.query.edit ? editor(ctx, a) : notePage(ctx, a);
  if (kind === 'new') return editor(ctx, null);
  if (kind === 'library') { location.replace(a ? libLink(a, b) : '#/library'); return new Promise(() => {}); } // an address from before the Library page
  return homePage(ctx);
}

/* ---------- shared bits ---------- */
const noteLink = (id, edit) => link('memory', 'note', id) + (edit ? '?edit=1' : '');
const topicLink = (name) => link('memory', 'topic', name);
const newLink = (topic) => '#/memory/new' + (topic ? '?' + new URLSearchParams({ topic }) : '');
const libLink = (lib, id) => (id ? link('library', lib, id) : link('library', lib));
export const day = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s); return m ? new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : s; };

// Repaints only when the part of the state this page shows has really changed.
export function live(ctx, pick, paint) {
  let last = JSON.stringify(pick());
  ctx.onState(() => { const now = JSON.stringify(pick()); if (now !== last) { last = now; paint(); } });
}
// While a library is being read, ask how far it is.
export function followLoading(el) {
  setTimeout(function tick() {
    if (!el.isConnected) return;
    if (S.libraries.some((l) => l.status === 'loading')) load().catch(() => {}).then(() => setTimeout(tick, 700));
  }, 500);
}
// Text of a Hive note: [[links]] go to a note here first, then to the first library.
function noteBody(text, title) {
  const lib = S.libraries[0]?.id;
  return md(text, { title, lib, wiki: (name) => {
    const n = S.notes.find((x) => x.title.toLowerCase() === name.toLowerCase());
    return n ? noteLink(n.id) : lib ? libLink(lib, name) : null;
  } });
}
export function marked(text, words) {
  if (!words.length || !text) return text;
  const re = new RegExp('(' + words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig');
  return text.split(re).map((p, i) => (i % 2 ? h('mark', {}, p) : p));
}
export const tagRow = (tags, max = 4) => tags.length > 0 && h('span', { class: 'mem-tags' }, tags.slice(0, max).map((t) => h('span', { class: 'tag' }, t)), tags.length > max && h('span', { class: 'muted small-text' }, '+' + (tags.length - max)));
export const findBox = (props) => h('div', { class: 'mem-find' }, icon('search'), input(props.value, { type: 'search', spellcheck: 'false', ...props }));
export const more = (items, label = 'More actions') => h('button', { class: 'btn icon', type: 'button', 'aria-label': label, title: label, onclick: (e) => menu(e.currentTarget, items()) }, icon('more'));

function noteRow(n, showTopic) {
  const t = topicOf(n.topic);
  return h('a', { class: 'list-item mem-row', href: noteLink(n.id) }, showTopic && hexBadge(t?.color, t?.icon, 36),
    h('div', {}, h('b', {}, n.title, !showTopic && n.pinned && h('span', { class: 'mem-pin', title: 'Pinned' }, icon('pin', 15))), h('p', {}, showTopic ? n.topic : n.excerpt)),
    !showTopic && tagRow(n.tags, 3));
}
export const libRow = (n, words = []) => h('a', { class: 'list-item mem-row', href: libLink(n.lib, n.id) }, h('div', {}, h('b', {}, marked(n.title, words)), h('p', {}, n.excerpt || n.folder)), tagRow(n.tags, 3));

/* ---------- memory home ---------- */
let homeQuery = '';
function homePage(ctx) {
  const rest = h('div', { class: 'stack mem-home' });
  const results = h('div', { class: 'panel mem-results', hidden: true });
  let seq = 0, timer;
  const find = findBox({ id: 'memory-find', value: homeQuery, placeholder: 'Search every note', 'aria-label': 'Search every note',
    oninput: (e) => { homeQuery = e.target.value; clearTimeout(timer); timer = setTimeout(search, 140); },
    onkeydown: (e) => {
      if (e.key === 'Enter') { const first = results.querySelector('a'); if (!results.hidden && first) location.hash = first.getAttribute('href'); }
      if (e.key === 'Escape' && homeQuery) { e.preventDefault(); e.target.value = homeQuery = ''; search(); }
      if (e.key === 'ArrowDown' && !results.hidden) { e.preventDefault(); results.querySelector('a')?.focus(); }
    } });
  results.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...results.querySelectorAll('a')], i = all.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const to = all[i + (e.key === 'ArrowDown' ? 1 : -1)];
    if (to) to.focus(); else if (e.key === 'ArrowUp') find.querySelector('input').focus();
  });
  async function search() {
    const q = homeQuery.trim(), mine = ++seq;
    if (q.length < 2) { results.hidden = true; rest.hidden = false; return; }
    let hits;
    try { hits = await get('search', { q }); } catch (e) { toast(e.message, { bad: true }); return; }
    if (mine !== seq) return;
    const words = q.toLowerCase().split(/\s+/);
    rest.hidden = true;
    results.hidden = false;
    fill(results, h('p', { class: 'muted small-text', role: 'status' }, hits.length ? (hits.length === 40 ? 'The 40 best matches' : count(hits.length, 'match', 'matches')) : 'Nothing found. Try fewer or shorter words.'),
      h('div', { class: 'list' }, hits.map((x) => {
        const t = x.kind === 'note' && topicOf(x.where);
        return h('a', { class: 'list-item mem-row', href: x.kind === 'note' ? noteLink(x.id) : libLink(x.lib, x.id) }, hexBadge(t ? t.color : 'blue', t ? t.icon : 'book', 36),
          h('div', {}, h('b', {}, marked(x.title, words)), h('p', {}, marked(x.text, words))), h('span', { class: 'muted small-text mem-where' }, x.where));
      })));
  }

  const paint = () => {
    const n = (name) => S.notes.filter((x) => x.topic === name).length;
    const lead = S.topics.slice(0, 4), others = S.topics.slice(4), pinned = S.notes.filter((x) => x.pinned);
    fill(rest,
      S.topics.length ? h('section', { class: 'mem-topics', 'aria-label': 'Topics' },
        h('div', { class: 'mem-lead' }, lead.map((t) => h('a', { class: 'mem-big', dataset: { c: t.color }, href: topicLink(t.name) }, hexBadge(t.color, t.icon, 84), h('div', {}, h('h2', {}, t.name), h('p', {}, t.about), h('span', { class: 'mem-n' }, count(n(t.name), 'note')))))),
        others.length > 0 && h('div', { class: 'mem-more' }, others.map((t) => h('a', { class: 'list-item', href: topicLink(t.name) }, hexBadge(t.color, t.icon, 44), h('div', {}, h('b', {}, t.name), h('p', { title: t.about }, t.about)), h('span', { class: 'mem-n', title: count(n(t.name), 'note') }, n(t.name))))))
        : empty('book', 'No topics yet', 'A topic is a folder of notes, like VFX or UI. Add one to start.', h('button', { class: 'btn primary', type: 'button', onclick: () => topicDialog() }, icon('plus'), 'New topic')),
      skillBox(),
      h('div', { class: 'mem-two' },
        h('section', { class: 'panel' }, h('h2', {}, 'Pinned'), pinned.length ? h('div', { class: 'list' }, pinned.map((x) => noteRow(x, true))) : h('p', { class: 'muted' }, 'Pin a note and it shows up here.')),
        h('section', { class: 'panel' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Library'), h('a', { class: 'btn small', href: '#/library' }, S.libraries.length ? 'Open the library' : 'Add something')),
          h('p', { class: 'muted small-text' }, 'Files, web pages and folders of notes that agents look things up in.'),
          S.libraries.length > 0 && h('div', { class: 'list' }, S.libraries.slice(0, 5).map((l) => h('a', { class: 'list-item', href: libLink(l.id) }, icon(l.status === 'missing' ? 'warn' : 'shelf'), h('div', {}, h('b', {}, l.name)), h('span', { class: 'mem-n' }, libraryStatus(l))))))));
    followLoading(rest);
  };
  paint();
  live(ctx, () => [S.topics, S.notes, S.libraries, S.skill], paint);
  const page = h('div', { class: 'page' },
    pageHead('Memory', [h('button', { class: 'btn', type: 'button', onclick: () => topicDialog() }, icon('plus'), 'New topic'), h('a', { class: 'btn primary', href: newLink() }, icon('plus'), 'New note')], { sub: 'What your agents know about your games.' }),
    find, results, rest);
  if (homeQuery) search();
  return page;
}

function skillBox() {
  if (S.skill) return h('div', { class: 'mem-skill' }, toggle(true, 'Every Claude session can use this memory', async (on) => { if (!on) await act('skill', { on: false }, 'Turned off'); }));
  return h('div', { class: 'note-box mem-skill-off' }, icon('eye'), h('div', {}, h('b', {}, 'Only agents with memory attached can read this'), h('p', { class: 'muted' }, 'Other Claude sessions don\u2019t know these notes exist.')),
    h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (await ask({ title: 'Let every Claude session use this memory?', text: 'Hive adds a small skill called hive-memory in your .claude\\skills folder. It tells Claude where these notes are and when to read or add to them. You can turn it off here at any time.', yes: 'Turn on' })) act('skill', { on: true }, 'Every Claude session can use this memory now');
    } }, 'Let every Claude session use it'));
}

export const libraryStatus = (l) => (l.status === 'loading' ? (l.total ? `Reading ${l.done} of ${l.total} notes` : 'Looking for notes') : l.status === 'missing' ? 'Folder not found' : l.own ? count(l.count, 'thing') : count(l.count, 'note'));

/* ---------- topics ---------- */
function topicDialog(topic) {
  let color = topic?.color || 'yellow', ic = topic?.icon || 'book';
  const name = input(topic?.name, { id: 'topic-name', maxlength: '40', autofocus: true });
  const about = input(topic?.about, { id: 'topic-about', maxlength: '160' });
  const tags = chips(topic?.tags || [], { placeholder: 'Add a tag', label: 'Library tags' });
  const nameField = field('Name', name);
  const save = async () => {
    nameField.error('');
    try {
      const r = await post('topic/save', { old: topic?.name, name: name.value, about: about.value, color, icon: ic, tags: tags.value() });
      d.close();
      if (topic && r.name !== topic.name) location.replace(topicLink(r.name)); else if (!topic) go('memory/topic/' + encodeURIComponent(r.name));
      await load();
      toast(topic ? 'Topic saved' : 'Topic added');
    } catch (e) { if (e.data?.field === 'name') nameField.error(e.message); else toast(e.message, { bad: true }); }
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  const d = dialog({ title: topic ? 'Edit topic' : 'New topic', wide: true,
    body: [nameField, field('What it covers', about), h('div', { class: 'field' }, h('b', {}, 'Colour'), pickColor(color, (v) => { color = v; })), h('div', { class: 'field' }, h('b', {}, 'Icon'), pickIcon(ic, (v) => { ic = v; })),
      field('Library tags', tags, { hint: 'Library notes with one of these tags also show up in this topic.' })],
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: save }, topic ? 'Save topic' : 'Add topic')] });
}

function topicPage(ctx, name) {
  const page = h('div', { class: 'page' });
  let q = '', tag = '';
  const lists = h('div', { class: 'stack mem-lists' });
  const fromLibs = new Map(); // library id -> notes, or null while asking
  const all = new Set();
  const ok = (n) => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); const t = (n.title + ' ' + n.tags.join(' ') + ' ' + n.excerpt).toLowerCase(); return w.every((x) => t.includes(x)) && (!tag || n.tags.includes(tag)); };

  function askLibraries() {
    for (const l of S.libraries) {
      if (l.status !== 'ready' || fromLibs.has(l.id)) continue;
      fromLibs.set(l.id, null);
      get('library', { lib: l.id, topic: name }).then((r) => { fromLibs.set(l.id, r); paintLists(); }).catch(() => fromLibs.delete(l.id));
    }
  }
  function paintLists() {
    const mine = S.notes.filter((n) => n.topic === name);
    const shown = mine.filter(ok);
    fill(lists,
      h('section', { class: 'panel' }, h('h2', {}, 'Your notes'),
        shown.length ? h('div', { class: 'list' }, shown.map((n) => noteRow(n)))
          : mine.length ? h('p', { class: 'muted' }, 'No note here matches.')
            : h('div', { class: 'row' }, h('p', { class: 'muted grow' }, 'Nothing saved here yet. Agents add notes as they learn, and you can too.'), h('a', { class: 'btn', href: newLink(name) }, icon('plus'), 'New note'))),
      S.libraries.map((l) => {
        const notes = fromLibs.get(l.id);
        if (l.status === 'loading' && !notes) return h('p', { class: 'muted' }, `${l.name}: ${libraryStatus(l).toLowerCase()}`);
        if (!notes?.length) return null;
        const hits = notes.filter(ok), max = all.has(l.id) ? 1e9 : 12;
        return h('section', { class: 'panel' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'From ' + l.name), h('span', { class: 'muted small-text' }, count(hits.length, 'note'))),
          hits.length ? h('div', { class: 'list' }, hits.slice(0, max).map((n) => libRow(n))) : h('p', { class: 'muted' }, 'No note here matches.'),
          hits.length > max && h('button', { class: 'btn', type: 'button', onclick: () => { all.add(l.id); paintLists(); } }, `Show all ${hits.length}`));
      }));
  }
  function paint() {
    const t = topicOf(name);
    if (!t) { fill(page, empty('book', 'This topic is gone', 'It was renamed or deleted.', h('a', { class: 'btn primary', href: '#/memory' }, 'Back to Memory'))); return; }
    const mine = S.notes.filter((n) => n.topic === name);
    const tags = [...new Set(mine.flatMap((n) => n.tags))].sort();
    if (tag && !tags.includes(tag)) tag = '';
    const tagBar = h('div', { class: 'row mem-tagbar' });
    const paintTags = () => fill(tagBar, tags.map((x) => h('button', { class: 'tag', type: 'button', 'aria-pressed': String(x === tag), onclick: () => { tag = tag === x ? '' : x; paintTags(); paintLists(); tagBar.querySelector('[aria-pressed=true]')?.focus(); } }, x)));
    paintTags();
    fill(page, pageHead(name, [h('a', { class: 'btn primary', href: newLink(name) }, icon('plus'), 'New note'), more(() => [
      { icon: 'edit', label: 'Edit topic', run: () => topicDialog(topicOf(name)) },
      { icon: 'trash', label: mine.length ? 'Delete topic (empty it first)' : 'Delete topic', danger: true, disabled: mine.length > 0, run: async () => { if (await ask({ title: `Delete ${name}?`, text: 'The topic has no notes, so nothing else is lost.', yes: 'Delete', danger: true }) && await act('topic/delete', { name }, 'Topic deleted')) go('memory'); } },
    ])], { crumbs: [['Memory', '#/memory']], lead: hexBadge(t.color, t.icon, 72), sub: t.about }),
    findBox({ id: 'topic-find', value: q, placeholder: 'Filter these notes', 'aria-label': 'Filter these notes', oninput: (e) => { q = e.target.value; paintLists(); } }), tags.length > 1 && tagBar, lists);
    paintLists();
  }
  askLibraries();
  paint();
  live(ctx, () => [topicOf(name), S.notes.filter((n) => n.topic === name)], () => { fromLibs.clear(); askLibraries(); if (!document.querySelector('#topic-find:focus')) paint(); else paintLists(); });
  live(ctx, () => S.libraries, () => { askLibraries(); paintLists(); });
  followLoading(page);
  return page;
}

/* ---------- reading ---------- */
export function article(content, extra) {
  const body = h('article', { class: 'md' }, content);
  const heads = [...body.querySelectorAll(':scope > .md-h1, :scope > .md-h2')];
  if (heads.length < 4) return h('div', { class: 'mem-read' }, body, extra);
  const toc = h('nav', { class: 'mem-toc', 'aria-label': 'On this page' }, h('b', {}, 'On this page'), heads.map((x) => h('button', { type: 'button', class: x.classList.contains('md-h1') ? 'top' : '', onclick: () => { x.tabIndex = -1; x.scrollIntoView({ block: 'start' }); x.focus({ preventScroll: true }); } }, x.textContent)));
  return h('div', { class: 'mem-read with-toc' }, h('div', { class: 'mem-col' }, body, extra), toc);
}

async function notePage(ctx, id) {
  const page = h('div', { class: 'page' });
  let note = null, leaving = false;
  const gone = () => fill(page, empty('book', 'This note is gone', 'It was moved, renamed or deleted.', h('a', { class: 'btn primary', href: '#/memory' }, 'Back to Memory')));
  const paint = () => {
    const n = note, t = topicOf(n.topic);
    fill(page, pageHead(n.title, [
      h('button', { class: 'btn', type: 'button', 'aria-pressed': String(n.pinned), onclick: () => act('note/pin', { id, on: !n.pinned }, n.pinned ? 'Unpinned' : 'Pinned') }, icon('pin'), n.pinned ? 'Unpin' : 'Pin'),
      h('a', { class: 'btn primary', href: noteLink(id, true) }, icon('edit'), 'Edit'),
      more(() => [
        { icon: 'move', label: 'Move to topic', run: moveTo }, { icon: 'copy', label: 'Copy text', run: () => copyText(n.body, 'Text copied') },
        { icon: 'folder', label: 'Show in folder', run: () => act('open', { note: id }) }, null,
        { icon: 'trash', label: 'Delete', danger: true, run: async () => { leaving = true; const r = await act('note/delete', { id }); if (!r) { leaving = false; return; } go('memory/topic/' + encodeURIComponent(n.topic)); undoToast('Note deleted', r.trash); } },
      ])], { crumbs: [['Memory', '#/memory'], [n.topic, topicLink(n.topic)]], lead: hexBadge(t?.color, t?.icon, 56) }),
    h('div', { class: 'mem-meta' }, n.tags.map((x) => h('span', { class: 'tag' }, x)), n.updated && h('span', { class: 'muted small-text' }, 'Updated ' + day(n.updated)), n.source && h('span', { class: 'muted small-text' }, 'Source: ' + n.source)),
    n.body ? article(noteBody(n.body, n.title)) : h('p', { class: 'muted' }, 'This note is empty.'));
  };
  async function moveTo() {
    const n = note;
    const d = dialog({ title: 'Move to topic', body: h('div', { class: 'list' }, S.topics.map((t) => h('button', { type: 'button', class: 'list-item', disabled: t.name === n.topic, onclick: async () => {
      d.close();
      leaving = true;
      const r = await act('note/save', { id, title: n.title, tags: n.tags, pinned: n.pinned, body: n.body, mtime: n.mtime, topic: t.name }, 'Moved to ' + t.name);
      if (r) location.replace(noteLink(r.id)); else leaving = false;
    } }, hexBadge(t.color, t.icon, 34), h('div', {}, h('b', {}, t.name)), t.name === n.topic && h('span', { class: 'muted small-text' }, 'It is here')))) });
  }
  const refresh = async () => { try { note = await get('note', { id }); paint(); } catch (e) { if (e.status === 404) gone(); else throw e; } };
  await refresh();
  ctx.onState(() => { if (leaving) return; const s = S.notes.find((n) => n.id === id); if (!s) gone(); else if (!note || s.mtime !== note.mtime) refresh().catch(() => {}); });
  return page;
}

/* ---------- writing ---------- */
let draft = null; // filled by "Copy into memory" in a library
export const setDraft = (d) => { draft = d; };
let carry = null; // what is on screen, and the cursor, when a saved note gets a new address
async function editor(ctx, id) {
  let note;
  if (id) {
    try { note = await get('note', { id }); } catch (e) { if (e.status !== 404) throw e; return h('div', { class: 'page' }, empty('book', 'This note is gone', 'It was moved, renamed or deleted.', h('a', { class: 'btn primary', href: '#/memory' }, 'Back to Memory'))); }
  } else {
    note = { title: '', tags: [], pinned: false, body: '', ...(draft || {}), topic: draft?.topic || (topicOf(ctx.query.topic) ? ctx.query.topic : S.topics[0]?.name) };
  }
  const copied = !!draft;
  draft = null;
  if (!S.topics.length) return h('div', { class: 'page' }, empty('book', 'Make a topic first', 'Every note lives in a topic, like VFX or UI.', h('button', { class: 'btn primary', type: 'button', onclick: () => topicDialog() }, icon('plus'), 'New topic')));

  let topic = note.topic, pinned = note.pinned, mtime = note.mtime, saving = false;
  const title = input(note.title, { id: 'note-title', maxlength: '120' });
  const body = textarea(note.body, { id: 'note-body', class: 'input mem-text', spellcheck: 'true' });
  const topicSel = select(topic, S.topics.map((t) => [t.name, t.name]), (v) => { topic = v; paintLead(); }, { id: 'note-topic' });
  const tagHost = h('div'), pinHost = h('div');
  let tags;
  const setTags = (v) => { tags = chips(v, { placeholder: 'Add a tag', label: 'Tags' }); fill(tagHost, tags); };
  const setPin = (v) => { pinned = v; fill(pinHost, toggle(v, 'Pin to the top', (x) => { pinned = x; })); };
  setTags(note.tags); setPin(pinned);
  const titleField = field('Title', title);
  const preview = h('div', { class: 'md mem-preview', 'aria-label': 'Preview', role: 'region', tabindex: '0' });
  const lead = h('span');
  const paintLead = () => { const t = topicOf(topic); fill(lead, hexBadge(t?.color, t?.icon, 56)); };
  paintLead();
  let timer;
  const show = () => fill(preview, body.value.trim() ? noteBody(body.value, title.value) : h('p', { class: 'muted' }, 'The finished note shows here while you write.'));
  body.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(show, 120); });
  title.addEventListener('input', () => titleField.error(''));
  show();

  const now = () => JSON.stringify([title.value, topic, tags.value(), pinned, body.value]);
  let clean = copied ? '' : now();
  setGuard(() => now() !== clean);
  const from = id && carry?.id === id ? carry : null;
  carry = null;
  const spot = from && from.read();
  if (spot) { title.value = spot.title; body.value = spot.body; topic = spot.topic; topicSel.value = topic; setTags(spot.tags); setPin(spot.pinned); paintLead(); show(); clean = from.sent; }
  const refill = (n) => { note = n; mtime = n.mtime; title.value = n.title; body.value = n.body; topic = n.topic; topicSel.value = topic; setTags(n.tags); setPin(n.pinned); paintLead(); show(); clean = now(); };

  async function save(stay, force, fresh) {
    if (saving) return;
    saving = true;
    try {
      const sent = now();
      const r = await post('note/save', { id: (!fresh && id) || undefined, title: title.value, topic, tags: tags.value(), pinned, body: body.value, mtime: fresh ? undefined : mtime, force });
      mtime = r.mtime;
      clean = sent;
      setGuard(null);
      await load().catch(() => {});
      toast('Saved');
      if (stay && r.id === id) { setGuard(() => now() !== clean); return; }
      const more = now() !== sent; // you kept writing, so stay in the editor
      if (stay || more) carry = { id: r.id, sent, read: () => ({ title: title.value, body: body.value, topic, tags: tags.value(), pinned, at: [body.selectionStart, body.selectionEnd, body.scrollTop], on: document.activeElement?.id }) };
      if (more && r.id === id) { setGuard(() => now() !== clean); return; }
      location.replace(noteLink(r.id, stay || more));
    } catch (e) {
      if (e.data?.conflict) return conflict(stay);
      if (e.status === 404 && id && !fresh) return lost(stay);
      if (e.data?.field === 'title') titleField.error(e.message); else toast(e.message, { bad: true });
    } finally { saving = false; }
  }
  function lost(stay) {
    const d = dialog({ title: 'This note was deleted while you were writing', body: h('p', {}, 'Your text is still here. Save it as a new note to keep it.'),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Not now'), h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { d.close(); save(stay, false, true); } }, 'Save as a new note')] });
  }
  function conflict(stay) {
    const d = dialog({ title: 'This note changed while you were writing', body: h('p', {}, 'Claude or another program saved a newer version. Keep yours and the newer one goes to Hive\u2019s history folder, or load the newer one and lose what you wrote here.'),
      actions: [h('button', { class: 'btn', type: 'button', onclick: async () => { d.close(); try { refill(await get('note', { id })); toast('Loaded the newer version'); } catch (e) { toast(e.message, { bad: true }); } } }, 'Load the newer one'),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { d.close(); save(stay, true); } }, 'Keep mine')] });
  }
  const page = h('div', { class: 'page mem-edit' },
    pageHead(id ? 'Edit note' : 'New note', [h('a', { class: 'btn', href: id ? noteLink(id) : '#/memory' }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', title: sys().key + '+S saves and keeps you here', onclick: () => save(false) }, icon('save'), 'Save')],
      { crumbs: [['Memory', '#/memory'], [note.topic, topicLink(note.topic)]], lead }),
    h('div', { class: 'mem-form' }, titleField, field('Topic', topicSel), field('Tags', tagHost), pinHost),
    h('div', { class: 'mem-write' }, h('div', { class: 'mem-pane' }, h('label', { for: 'note-body' }, 'Text'), body), h('div', { class: 'mem-pane' }, h('span', { class: 'mem-label' }, 'Preview'), preview)));
  let seen = false;
  const keys = (e) => {
    if (!page.isConnected) { if (seen) removeEventListener('keydown', keys); return; }
    seen = true;
    if (cmd(e) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!document.querySelector('dialog[open]')) save(true); }
  };
  addEventListener('keydown', keys);
  if (id) ctx.onState(() => { const s = S.notes.find((n) => n.id === id); if (!saving && s && s.mtime !== mtime && now() === clean) get('note', { id }).then((n) => { if (now() === clean) refill(n); }).catch(() => {}); });
  if (spot) page.placeCursor = () => { const [a, b, top] = spot.at; body.setSelectionRange(a, b); body.scrollTop = top; const el = spot.on && document.getElementById(spot.on); if (el && page.contains(el)) el.focus({ preventScroll: true }); }; else if (!note.title) title.setAttribute('autofocus', '');
  return page;
}
