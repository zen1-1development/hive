// Library: files, text and web pages that agents can look things up in. Own libraries and linked folders together.
import {
  S, h, fill, icon, get, post, act, load, go, link, setGuard, hexBadge, toast, undoToast, dialog, ask, pickFolder,
  field, input, textarea, select, chips, ago, count, copyText, empty, pageHead, sys, cmd,
  setTitle,
} from './core.js';
import { md } from './md.js';
import { live, followLoading, marked, tagRow, findBox, more, libRow, libraryStatus, article, setDraft, day } from './memory.js';

export async function render(ctx) {
  const [lib, id] = ctx.parts;
  if (!lib) return homePage(ctx);
  if (!libOf(lib)) await load().catch(() => {}); // made a moment ago
  const own = libOf(lib)?.own;
  if (id) return !own ? linkedNote(ctx, lib, id) : ctx.query.edit ? editor(ctx, lib, id) : thingPage(ctx, lib, id);
  return own ? ownPage(ctx, lib) : linkedPage(ctx, lib);
}

/* ---------- shared bits ---------- */
const libLink = (lib, id, edit) => (id ? link('library', lib, id) + (edit ? '?edit=1' : '') : link('library', lib));
const libOf = (id) => S.libraries.find((l) => l.id === id);
const facts = (id) => S.knowledge?.libraries?.find((l) => l.id === id) || { count: 0, chars: 0, agents: [] };
const ownLibs = () => S.libraries.filter((l) => l.own && l.status !== 'missing');
const nice = (n) => n.replace(/[-_]+/g, ' ');
const chars = (n) => count(n, 'character');
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const KIND = { link: ['link', 'Web page'], text: ['edit', 'Text'], file: ['book', 'File'] };
const kindIcon = (n) => (n.kind === 'file' && /\.(lua|luau|json|xml|ya?ml|toml|js|ts|py|css|sql|csv)$/i.test(n.source) ? 'code' : (KIND[n.kind] || KIND.file)[0]);
const from = (n) => (n.kind === 'link' ? host(n.source) : n.kind === 'file' && n.source ? n.source : (KIND[n.kind] || KIND.file)[1]);

/* ---------- which agents use it ----------
   Every tick is saved by itself. Ticks made quickly after each other are saved together. */
function whoPicker(lib) {
  const box = h('div', { class: 'lib-who', role: 'group', 'aria-label': 'Agents that use it' });
  const now = () => new Set(facts(lib).agents);
  const usable = () => S.agents.filter((a) => !a.problems.length || facts(lib).agents.includes(a.id));
  let want = now(), timer = null, saving = false, shape = '';
  const same = () => { const n = now(); return n.size === want.size && [...want].every((x) => n.has(x)); };
  async function save() {
    if (saving) return;
    saving = true;
    try {
      while (!same()) {
        const sent = [...want];
        const r = await post('knowledge/use', { library: lib, agents: sent });
        await load();
        if (r.skipped.length) { toast(`${nice(r.skipped[0].name)}: ${r.skipped[0].why}`, { bad: true }); want = now(); break; }
        if (sent.length === want.size && sent.every((x) => want.has(x))) { want = now(); break; }
      }
    } catch (e) { toast(e.message, { bad: true }); want = now(); }
    saving = false;
    mark();
  }
  const pick = (next) => { want = next; mark(); clearTimeout(timer); timer = setTimeout(() => { timer = null; save(); }, 260); };
  const flip = (id) => { const n = new Set(want); if (!n.delete(id)) n.add(id); pick(n); };
  const all = h('button', { class: 'btn ghost small', type: 'button', onclick: () => pick(new Set(usable().every((a) => want.has(a.id)) ? [] : usable().map((a) => a.id))) });
  function mark() {
    for (const b of box.querySelectorAll('[data-id]')) b.setAttribute('aria-pressed', String(want.has(b.dataset.id)));
    all.textContent = usable().every((a) => want.has(a.id)) ? 'None' : 'All agents';
  }
  function paint() {
    const list = usable(), next = JSON.stringify(list.map((a) => [a.id, a.name, a.color, a.icon, a.scopeName]));
    if (next !== shape) {
      shape = next;
      const twice = (a) => a.scope !== 'global' || list.some((b) => b !== a && b.name === a.name);
      fill(box, list.length ? [list.map((a) => h('button', { class: 'lib-agent', type: 'button', dataset: { id: a.id }, title: a.description, onclick: () => flip(a.id) }, hexBadge(a.color, a.icon || 'agents', 28), h('span', {}, nice(a.name), twice(a) && h('small', {}, a.scopeName)), h('i', { class: 'lib-tick' }, icon('check', 14)))), list.length > 1 && all]
        : h('p', { class: 'muted' }, 'You have no agents yet. ', h('a', { href: '#/agents/new' }, 'Make one'), ', then tick it here.'));
    }
    if (!saving && !timer) want = now();
    mark();
  }
  paint();
  box.refresh = paint;
  return box;
}

/* ---------- adding ----------
   One box for everything: paste text or an address into it, drop files on the page, or choose them. */
const NOT_SITE = /\.(txt|md|lua|luau|json|csv|html?|docx?|pdf|js|py|xml|png|jpe?g)$/i;
const isAddress = (s) => /^https?:\/\/\S+$/i.test(s) || (/^[a-z\d-]+(\.[a-z\d-]+)*\.[a-z]{2,}([/?#]\S*)?$/i.test(s) && (/[/?#]/.test(s) || !NOT_SITE.test(s)));
const MOST = 20 * 1024 * 1024;
const base64 = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error(`${sys().name} would not let Hive read this file.`)); r.readAsDataURL(file); });
const PICK = '.txt,.md,.markdown,.lua,.luau,.json,.csv,.tsv,.html,.htm,.docx,.pdf,.xml,.yml,.yaml,.toml,.ini,.log,.js,.ts,.py,.css,.sql,.rbxlx,.rbxmx';

function adder(ctx, fixed) {
  let to = fixed || '';
  const text = h('textarea', { id: 'lib-text', rows: 2, 'aria-label': 'Text or a web address to add', placeholder: 'Paste text or a web address, or drop files here' });
  const pick = h('input', { type: 'file', multiple: true, accept: PICK, hidden: true, 'aria-hidden': 'true', tabindex: '-1', onchange: () => { addFiles([...pick.files]); pick.value = ''; } });
  const files = h('button', { class: 'btn', type: 'button', onclick: () => pick.click() }, icon('folder', 18), 'Choose files');
  const where = h('div', { class: 'lib-where' });
  const send = h('button', { class: 'btn', type: 'button', onclick: submit });
  const row = h('div', { class: 'row' }, files, where, h('span', { class: 'grow' }), send);
  const box = h('div', { class: 'askbox', onclick: (e) => { if (e.target === e.currentTarget || e.target === row) text.focus(); } }, text, row);
  const done = h('div', { class: 'lib-done', role: 'status' });
  const who = h('div');
  const el = h('section', { class: 'lib-add', 'aria-label': 'Add something' }, box, pick, h('p', { class: 'muted small-text' }, 'Text, Markdown, Luau, JSON, CSV, HTML, Word and PDF files, up to 20 MB each.'), done, who);

  const paint = () => {
    const s = text.value.trim();
    fill(send, isAddress(s) ? 'Get the page' : 'Add text');
    send.disabled = !s;
    send.classList.toggle('primary', !!s);
    files.classList.toggle('primary', !s);
  };
  function paintWhere() {
    if (fixed) return;
    const libs = ownLibs();
    let last = ''; try { last = localStorage.getItem('hive:library') || ''; } catch { /* private window */ }
    if (!libs.some((l) => l.id === to)) to = libs.some((l) => l.id === last) ? last : libs[0]?.id || '';
    fill(where, libs.length > 1 && select(to, libs.map((l) => [l.id, l.name]), (v) => { to = v; try { localStorage.setItem('hive:library', v); } catch { /* private window */ } }, { id: 'lib-where', 'aria-label': 'Add it to', title: 'Add it to' }));
  }

  // One thing after another, each with its own line that says what came of it.
  let line = Promise.resolve();
  function add(name, path, body) {
    const el = h('div', { class: 'lib-line busy' }, h('i', { class: 'lib-dot' }), h('div', {}, h('b', {}, name), h('p', { class: 'muted small-text' }, path === 'link' ? 'Getting the page' : 'Reading')));
    done.prepend(el); // the newest right under the box
    line = line.then(async () => {
      const before = facts(to).agents.length;
      try {
        const r = await post('knowledge/add/' + path, { ...(await body()), library: to || undefined });
        to ||= r.library;
        await load().catch(() => {});
        el.className = 'lib-line';
        const size = [r.pages && count(r.pages, 'page'), chars(r.total || r.chars) + ' found'].filter(Boolean).join(', ');
        fill(el, icon('check', 20), h('div', {}, h('a', { href: libLink(r.library, r.id) }, r.title), h('p', { class: 'muted small-text' }, r.same ? (path === 'link' && r.changed ? `Was in ${libOf(r.library)?.name} already, and is up to date again.` : `Is in ${libOf(r.library)?.name} already.`) : `${size}. Added to ${libOf(r.library)?.name}.`),
          r.notes.map((n) => h('p', { class: 'small-text lib-warn' }, n)), !r.same && h('p', { class: 'lib-preview' }, plain(r.preview, r.title))), close(el));
        if (!fixed && !before) askWho(r.library);
        return true;
      } catch (e) {
        el.className = 'lib-line bad';
        fill(el, icon('warn', 20), h('div', {}, h('b', {}, name), h('p', { class: 'small-text' }, e.message)), close(el));
        return false;
      }
    });
    return line;
  }
  const close = (el) => h('button', { class: 'btn icon ghost small', type: 'button', 'aria-label': 'Clear this line', title: 'Clear this line', onclick: () => { const next = el.nextElementSibling || el.previousElementSibling; el.remove(); (next?.querySelector('button') || text).focus(); } }, icon('close', 16));
  // The second half of adding: something nobody may look in is of no use.
  let asked = '';
  function askWho(lib) {
    if (asked === lib) return;
    asked = lib;
    const picker = whoPicker(lib);
    fill(who, h('section', { class: 'panel lib-ask rise' }, h('h2', {}, `Who can look things up in ${libOf(lib)?.name}?`), picker));
    who.picker = picker;
  }
  function addFiles(list) {
    for (const f of list) {
      if (f.size > MOST) { add(f.name, 'file', () => { throw new Error('This file is larger than 20 MB.'); }); continue; }
      add(f.name, 'file', async () => ({ name: f.name, data: await base64(f) }));
    }
  }
  async function submit() {
    const s = text.value.trim();
    if (!s) return text.focus();
    if (s.length > 1.5e6 && !isAddress(s)) return toast('That is a lot of text. Save it as a file and add that.', { bad: true });
    const web = isAddress(s);
    text.value = ''; paint();
    const ok = await add(web ? s.replace(/^https?:\/\//i, '').slice(0, 90) : s.replace(/\s+/g, ' ').slice(0, 60), web ? 'link' : 'text', async () => (web ? { address: s } : { text: s }));
    if (!ok && !text.value) { text.value = s; paint(); }
  }
  text.addEventListener('input', paint);
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && !e.shiftKey && (cmd(e) || isAddress(text.value.trim()))) { e.preventDefault(); submit(); } });
  text.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); addFiles(f); } });

  // Files can be dropped anywhere on the page.
  const away = new AbortController(), on = (name, fn) => addEventListener(name, (e) => { if (seen && !el.isConnected) return away.abort(); seen ||= el.isConnected; if (el.isConnected && !document.querySelector('dialog[open]') && [...(e.dataTransfer?.types || [])].includes('Files')) fn(e); }, { signal: away.signal });
  let seen = false, inside = 0;
  const hover = (v) => { inside = v; box.classList.toggle('over', v > 0); };
  on('dragenter', (e) => { e.preventDefault(); hover(inside + 1); });
  on('dragleave', () => hover(Math.max(0, inside - 1)));
  on('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  on('drop', (e) => {
    e.preventDefault(); hover(0);
    const folders = [...e.dataTransfer.items].filter((i) => i.webkitGetAsEntry?.()?.isDirectory).map((i) => i.webkitGetAsEntry().name);
    if (folders.length) toast('That is a folder. Use "Link a folder" for a whole folder of notes.', { bad: true });
    addFiles([...e.dataTransfer.files].filter((f) => !folders.includes(f.name)));
  });
  paint(); paintWhere();
  el.refresh = () => { paintWhere(); who.picker?.refresh(); if (asked && !libOf(asked)) { fill(who); asked = ''; } };
  return el;
}
// A look at the start of the text, without the signs of Markdown.
const plain = (s, title) => (s.replace(/^# /, '').startsWith(title + '\n') ? s.replace(/^# /, '').slice(title.length) : s).replace(/^\s*(`{3,}|~{3,}).*$/gm, '').replace(/^#{1,6}\s+|^[>|-]\s?|\*\*/gm, '').replace(/\\([*`#>\\])/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 320);

/* ---------- making, renaming, deleting ---------- */
function nameDialog(lib) {
  const name = input(lib?.name, { id: 'library-name', maxlength: '60', autofocus: true });
  const f = field('Name', name);
  const save = async () => {
    f.error('');
    try {
      const r = await post(lib ? 'knowledge/rename' : 'knowledge/new', { library: lib?.id, name: name.value });
      d.close();
      await load();
      if (lib) toast('Renamed'); else go('library/' + encodeURIComponent(r.id));
    } catch (e) { if (e.data?.field === 'name') f.error(e.message); else toast(e.message, { bad: true }); }
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  const d = dialog({ title: lib ? 'Rename library' : 'New library', body: f, actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: save }, lib ? 'Rename' : 'Make it')] });
}
async function linkFolder() {
  const path = await pickFolder('Choose a folder with notes');
  if (path) act('library/add', { path }, 'Folder linked');
}
const menuOf = (l, after) => (l.own ? [
  { icon: 'edit', label: 'Rename', run: () => nameDialog(l) },
  { icon: 'folder', label: 'Show in folder', disabled: l.status === 'missing', run: () => act('knowledge/open', { library: l.id }) },
  { icon: 'refresh', label: 'Read it again', disabled: l.status === 'loading', run: () => act('library/reload', { id: l.id }, 'Up to date') }, null,
  { icon: 'trash', label: 'Delete', danger: true, run: async () => {
    const n = facts(l.id).count;
    if (!await ask({ title: `Delete ${l.name}?`, text: n ? `${count(n, 'thing')} ${n === 1 ? 'goes' : 'go'} to the bin with it, and agents can\u2019t look in it any more.` : 'There is nothing in it.', yes: 'Delete', danger: true })) return;
    const r = await act('knowledge/remove', { library: l.id });
    if (!r) return;
    after?.();
    if (r.trash) undoToast('Library deleted', r.trash); else toast('Library deleted');
  } },
] : [
  { icon: 'refresh', label: 'Read it again', disabled: l.status === 'loading', run: () => act('library/reload', { id: l.id }) },
  { icon: 'copy', label: 'Copy folder path', run: () => copyText(l.path, 'Path copied') }, null,
  { icon: 'close', label: 'Unlink', danger: true, run: async () => { if (await ask({ title: `Unlink ${l.name}?`, text: 'The notes stay where they are. Hive just stops showing them, and agents that use this library keep the old path until you save them again.', yes: 'Unlink' }) && await act('library/remove', { id: l.id }, 'Unlinked')) after?.(); } },
]);

/* ---------- all libraries ---------- */
function whoRow(ids) {
  const list = ids.map((id) => S.agents.find((a) => a.id === id)).filter(Boolean);
  if (!list.length) return null;
  const names = list.map((a) => nice(a.name)).join(', ');
  return h('span', { class: 'lib-faces', role: 'img', 'aria-label': 'Used by ' + names, title: 'Used by ' + names }, list.slice(0, 5).map((a) => hexBadge(a.color, a.icon || 'agents', 26)), list.length > 5 && h('span', { class: 'muted small-text' }, '+' + (list.length - 5)));
}
function libItem(l) {
  const f = facts(l.id);
  const text = l.status !== 'ready' ? libraryStatus(l) : l.own ? (f.count ? `${count(f.count, 'thing')}, ${chars(f.chars)}` : 'Nothing in it yet') : `${count(f.count, 'note')}, linked folder`;
  const idle = l.status === 'ready' && f.count && !f.agents.length ? '. No agent uses it yet' : '';
  return h('div', { class: 'mem-lib' }, h('a', { class: 'list-item', href: libLink(l.id) }, icon(l.status === 'missing' ? 'warn' : l.own ? 'shelf' : 'folder', 22),
    h('div', {}, h('b', {}, l.name), h('p', { class: l.status === 'missing' ? 'mem-bad' : '', title: l.own ? null : l.path }, text + idle), l.status === 'loading' && l.total > 0 && h('progress', { value: l.done, max: l.total, 'aria-label': 'Reading notes' })),
    l.status !== 'missing' && whoRow(f.agents)), more(() => menuOf(l), 'Actions for ' + l.name));
}
const HOW = 'Agents look something up here only when a job needs it, so a big library doesn\u2019t make each message cost more.';
function homePage(ctx) {
  const add = adder(ctx), rest = h('div', { class: 'stack' });
  const paint = () => {
    const at = rest.contains(document.activeElement) && document.activeElement.getAttribute('href');
    fill(rest, S.libraries.length ? [h('section', { class: 'panel' }, h('h2', {}, 'Your libraries'), h('div', { class: 'list' }, S.libraries.map(libItem))), h('p', { class: 'muted small-text' }, HOW)]
      : h('div', { class: 'lib-ideas' }, h('h2', {}, 'Good things to add'), h('ul', {}, [['book', 'The design document of your game'], ['link', 'A page from the Roblox docs you keep going back to'], ['code', 'Scripts you use in every game']].map(([ic, t]) => h('li', {}, icon(ic), t))), h('p', { class: 'muted' }, HOW)));
    if (at) [...rest.querySelectorAll('a')].find((a) => a.getAttribute('href') === at)?.focus();
    followLoading(rest);
  };
  paint();
  live(ctx, () => [S.libraries, S.knowledge, S.agents.map((a) => [a.id, a.name, a.color, a.icon])], () => { add.refresh(); paint(); });
  return h('div', { class: 'page' }, pageHead('Library', [h('button', { class: 'btn', type: 'button', onclick: linkFolder }, icon('link'), 'Link a folder'), h('button', { class: 'btn', type: 'button', onclick: () => nameDialog() }, icon('plus'), 'New library')], { sub: 'What you add here, your agents can look up while they work.' }), add, rest);
}

/* ---------- one own library ---------- */
const gone = (page, what = 'This library is gone') => fill(page, empty('shelf', what, 'It was deleted, or its folder was moved.', h('a', { class: 'btn primary', href: '#/library' }, 'Back to the library')));
const thingMenu = (lib, n, after) => [
  { icon: 'edit', label: 'Edit', run: () => { location.hash = libLink(lib, n.id, true); } },
  n.kind === 'link' && { icon: 'refresh', label: 'Get it again', run: () => again(lib, n) },
  n.kind === 'file' && { icon: 'refresh', label: 'Read the file again', run: () => again(lib, n) },
  { icon: 'folder', label: n.kind === 'file' ? 'Show the file' : 'Show in folder', run: () => act('knowledge/open', { library: lib, id: n.id }) }, null,
  { icon: 'trash', label: 'Delete', danger: true, run: async () => { after?.(true); const r = await act('knowledge/delete', { library: lib, id: n.id }); if (!r) { after?.(false); return; } if (after) go('library/' + encodeURIComponent(lib)); undoToast('Deleted', r.trash); } },
].filter((x) => x !== false);
async function again(lib, n) {
  toast(n.kind === 'link' ? 'Getting the page' : 'Reading the file');
  const r = await act('knowledge/again', { library: lib, id: n.id });
  if (r) toast([r.changed ? `Up to date, ${chars(r.chars)}.` : 'Nothing has changed.', ...r.notes].join(' '), { ms: r.notes.length ? 7000 : undefined });
}
function ownPage(ctx, lib) {
  const page = h('div', { class: 'page' }), head = h('div'), list = h('section', { class: 'panel', 'aria-label': 'What is in it' });
  const add = adder(ctx, lib), who = whoPicker(lib);
  let things = [], q = '', hits = new Map(), seq = 0, timer, shown = 100;
  const rows = h('div', { class: 'list' });
  const find = findBox({ id: 'library-find', value: '', placeholder: 'Find in this library', 'aria-label': 'Find in this library', oninput: (e) => {
    q = e.target.value.trim(); shown = 100; paintRows();
    clearTimeout(timer);
    const mine = ++seq;
    if (q.length > 1) timer = setTimeout(async () => { const r = await get('search', { q }).catch(() => []); if (mine !== seq) return; hits = new Map(r.filter((x) => x.lib === lib).map((x) => [x.id, x.text])); paintRows(); }, 160); else hits = new Map();
  } });
  function paintRows() {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const ok = things.filter((n) => !q || hits.has(n.id) || words.every((w) => (n.title + ' ' + n.tags.join(' ') + ' ' + n.source).toLowerCase().includes(w)));
    fill(rows, ok.slice(0, shown).map((n) => h('div', { class: 'mem-lib' }, h('a', { class: 'list-item mem-row', href: libLink(lib, n.id) }, icon(kindIcon(n)), h('div', {}, h('b', {}, marked(n.title, words)), h('p', {}, q && hits.get(n.id) ? marked(hits.get(n.id), words) : `${from(n)}, ${chars(n.chars)}`)), tagRow(n.tags, 3)), more(() => thingMenu(lib, n), 'Actions for ' + n.title))),
      !ok.length && h('p', { class: 'muted' }, 'Nothing here matches.'), ok.length > shown && h('button', { class: 'btn', type: 'button', onclick: () => { shown += 200; paintRows(); } }, 'Show more'));
  }
  async function start() {
    const l = libOf(lib);
    if (!l) return gone(page);
    const f = facts(lib);
    fill(head, pageHead(l.name, [more(() => menuOf(libOf(lib) || l, () => go('library')))], { crumbs: [['Library', '#/library']], sub: l.status === 'ready' ? (f.count ? `${count(f.count, 'thing')}, ${chars(f.chars)}` : 'Nothing in it yet') : libraryStatus(l) }));
    if (l.status === 'missing') { fill(page, head, empty('warn', 'Folder not found', 'Somebody moved or deleted it. Put it back, or delete this library.')); return; }
    things = (await get('library', { lib })).sort((a, b) => b.mtime - a.mtime);
    if (!list.firstChild || !!find.isConnected !== things.length > 6) fill(list, h('h2', {}, 'What is in it'), things.length > 6 && find, rows);
    list.hidden = !things.length;
    paintRows();
    if (!add.isConnected) fill(page, head, add, h('section', { class: 'panel' }, h('h2', {}, 'Who can look things up in it'), who), list);
    if (/^(\(\d+\) )?Home/.test(document.title)) setTitle(l.name + ' - Hive');
  }
  const watch = () => [libOf(lib), facts(lib).count, facts(lib).chars];
  live(ctx, watch, () => start().catch((e) => toast(e.message, { bad: true })));
  live(ctx, () => [S.agents.map((a) => [a.id, a.name, a.color, a.icon, a.problems.length]), facts(lib).agents], () => who.refresh());
  followLoading(page);
  return start().then(() => page);
}

/* ---------- one thing ---------- */
// Remarks that Markdown would hide are shown: what an agent can read, a person must be able to see.
function open(text) {
  let fence = '';
  return text.split('\n').map((l) => {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(l);
    if (fence) { if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = ''; return l; }
    if (m && !(m[1][0] === '`' && m[2].includes('`'))) { fence = m[1]; return l; }
    return l.replace(/<!--/g, '<\\!--').replace(/%%/g, '%\\%');
  }).join('\n');
}
const FIRST = 60000;
async function thingPage(ctx, lib, id) {
  const page = h('div', { class: 'page' });
  let n = null, leaving = false, most = FIRST; // leaving: this page has nothing left to follow
  const paint = () => {
    const l = libOf(lib);
    const at = n.text.length > most ? n.text.lastIndexOf('\n', most) : -1;
    const part = n.text.length > most ? n.text.slice(0, at > most / 2 ? at : most) : n.text;
    const rest = part.length < n.text.length && h('div', { class: 'row lib-rest' }, h('button', { class: 'btn', type: 'button', onclick: () => { most = most * 3; const top = document.getElementById('main').scrollTop; paint(); document.getElementById('main').scrollTop = top; } }, 'Show more'), h('span', { class: 'muted small-text' }, `${chars(part.length)} of ${n.text.length.toLocaleString()}`));
    fill(page, pageHead(n.title, [
      n.kind === 'link' && h('button', { class: 'btn', type: 'button', onclick: () => again(lib, n) }, icon('refresh'), 'Get it again'),
      h('a', { class: 'btn primary', href: libLink(lib, id, true) }, icon('edit'), 'Edit'),
      more(() => [{ icon: 'copy', label: 'Copy text', run: () => copyText(n.text, 'Text copied') }, ...thingMenu(lib, n, (v) => { leaving = v; }).filter((x) => !x || (x.label !== 'Edit' && x.label !== 'Get it again' && (x.label !== 'Read the file again' || n.original)))]),
    ], { crumbs: [['Library', '#/library'], [l?.name || 'Library', libLink(lib)]] }),
    h('div', { class: 'mem-meta' }, n.tags.map((t) => h('span', { class: 'tag' }, t)), n.kind === 'link' ? h('a', { class: 'small-text', href: n.source, target: '_blank', rel: 'noopener noreferrer', title: n.source }, host(n.source)) : h('span', { class: 'muted small-text' }, from(n)),
      h('span', { class: 'muted small-text' }, chars(n.chars)), n.added && h('span', { class: 'muted small-text' }, 'Added ' + day(n.added)), n.updated && n.updated !== n.added && h('span', { class: 'muted small-text' }, 'Changed ' + day(n.updated))),
    n.text ? article(md(open(part), { title: n.title, wiki: () => null }), rest) : h('p', { class: 'muted' }, 'There is no text in it.'));
  };
  const refresh = async () => { try { n = await get('knowledge/look', { library: lib, id }); paint(); } catch (e) { if (e.status !== 404) throw e; leaving = true; gone(page, 'This is not in the library any more'); } };
  await refresh();
  ctx.onState(() => { if (!leaving) get('knowledge/look', { library: lib, id }).then((x) => { if (!n || x.mtime !== n.mtime) { n = x; paint(); } }).catch((e) => { if (e.status === 404 && !leaving) { leaving = true; gone(page, 'This is not in the library any more'); } }); });
  return page;
}

async function editor(ctx, lib, id) {
  let n;
  try { n = await get('knowledge/look', { library: lib, id }); } catch (e) { if (e.status !== 404) throw e; const page = h('div', { class: 'page' }); gone(page, 'This is not in the library any more'); return page; }
  const title = input(n.title, { id: 'thing-title', maxlength: '160' }), body = textarea(n.text, { id: 'thing-text', class: 'input mem-text', spellcheck: 'false' }), tags = chips(n.tags, { placeholder: 'Add a tag', label: 'Tags' });
  const titleField = field('Title', title), bodyField = field('Text', body);
  const now = () => JSON.stringify([title.value, tags.value(), body.value]);
  let clean = now(), saving = false;
  setGuard(() => now() !== clean);
  async function save(force) {
    if (saving) return;
    saving = true;
    titleField.error(''); bodyField.error('');
    try {
      await post('knowledge/save', { library: lib, id, title: title.value, tags: tags.value(), text: body.value, mtime: n.mtime, force });
      setGuard(null);
      await load().catch(() => {});
      toast('Saved');
      location.replace(libLink(lib, id));
    } catch (e) {
      if (e.data?.conflict) {
        const d = dialog({ title: 'This changed while you were writing', body: h('p', {}, 'Keep yours and the newer text goes to Hive\u2019s history folder, or load the newer text and lose what you wrote here.'), actions: [
          h('button', { class: 'btn', type: 'button', onclick: async () => { d.close(); n = await get('knowledge/look', { library: lib, id }); title.value = n.title; body.value = n.text; clean = now(); } }, 'Load the newer one'),
          h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { d.close(); save(true); } }, 'Keep mine')] });
      } else if (e.data?.field === 'title') titleField.error(e.message); else if (e.data?.field === 'text') bodyField.error(e.message); else toast(e.message, { bad: true });
    } finally { saving = false; }
  }
  const page = h('div', { class: 'page mem-edit', onkeydown: (e) => { if (cmd(e) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } } },
    pageHead('Edit', [h('a', { class: 'btn', href: libLink(lib, id) }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', onclick: () => save() }, icon('save'), 'Save')], { crumbs: [['Library', '#/library'], [libOf(lib)?.name || 'Library', libLink(lib)], [n.title, libLink(lib, id)]] }),
    n.kind === 'link' && h('p', { class: 'muted' }, '"Get it again" replaces the text with the page as it is then. The title and tags stay.'),
    h('div', { class: 'lib-form' }, titleField, field('Tags', tags)), bodyField);
  return page;
}

/* ---------- a linked folder ---------- */
const views = new Map(); // what you had open in each library, for going back
const PAGE = 80;
async function linkedPage(ctx, lib) {
  const page = h('div', { class: 'page' });
  const v = views.get(lib) || { q: '', tag: '', folder: '*', shown: PAGE, top: 0, tags: false };
  views.set(lib, v);
  let notes = [];
  const list = h('div', { class: 'panel mem-browse' }), tagBar = h('div', { class: 'row mem-tagbar' }), folderHost = h('div', { class: 'mem-folder' }), sub = h('span');
  const who = whoPicker(lib), whoBox = h('section', { class: 'panel' }, h('h2', {}, 'Who can look things up in it'), who);
  const end = h('div', { class: 'mem-end' });
  let hits = [];
  const near = () => { if (!end.hidden && v.shown < hits.length && end.getBoundingClientRect().top < innerHeight + 900) { v.shown += PAGE; grow(); } };
  const watch = new IntersectionObserver((x) => { if (x[0].isIntersecting) near(); }, { rootMargin: '600px' });
  const place = (f) => f || 'Main folder';
  let drawn = 0, group = null, box = null;
  function grow() {
    const words = v.q.toLowerCase().split(/\s+/).filter(Boolean);
    for (; drawn < Math.min(v.shown, hits.length); drawn++) {
      const n = hits[drawn];
      if (n.folder !== group || !box) {
        group = n.folder;
        box = h('div', { class: 'list' });
        list.insertBefore(h('h2', { class: 'mem-group' }, place(group).replace(/\\/g, ' / '), h('span', { class: 'muted small-text' }, hits.filter((x) => x.folder === group).length)), end);
        list.insertBefore(box, end);
      }
      box.append(libRow(n, words));
    }
    end.hidden = drawn >= hits.length;
    if (!end.hidden) { watch.unobserve(end); watch.observe(end); }
  }
  function paint(keep) {
    if (!keep) v.shown = PAGE;
    const words = v.q.toLowerCase().split(/\s+/).filter(Boolean);
    hits = notes.filter((n) => (v.folder === '*' || n.folder === v.folder) && (!v.tag || n.tags.includes(v.tag)) && words.every((w) => n.search.includes(w)));
    drawn = 0; group = null; box = null;
    fill(list, !hits.length && h('p', { class: 'muted' }, 'No note matches. Search on the Memory page also looks inside the text.'), end);
    grow();
    fill(sub, hits.length === notes.length ? count(notes.length, 'note') : `${hits.length} of ${notes.length} notes`);
  }
  function paintTags() {
    const n = new Map();
    for (const x of notes) for (const t of x.tags) n.set(t, (n.get(t) || 0) + 1);
    const top = [...n].sort((a, b) => b[1] - a[1]).slice(0, 30);
    if (v.tag && !top.some(([t]) => t === v.tag)) top.unshift([v.tag, n.get(v.tag) || 0]);
    const some = v.tags ? top : top.filter(([t], i) => i < 12 || t === v.tag);
    fill(tagBar, some.map(([t, c]) => h('button', { class: 'tag', type: 'button', dataset: { t }, 'aria-pressed': String(t === v.tag), onclick: () => { v.tag = v.tag === t ? '' : t; paintTags(); paint(); tagBar.querySelector(`[data-t="${CSS.escape(t)}"]`)?.focus(); } }, t, h('small', {}, c))),
      top.length > 12 && h('button', { class: 'btn ghost small', type: 'button', onclick: () => { v.tags = !v.tags; paintTags(); } }, v.tags ? 'Fewer tags' : 'More tags'));
  }
  async function start() {
    const l = libOf(lib);
    if (!l) { fill(page, empty('shelf', 'This library is not in Hive', 'If it was a linked folder, link it again on the Library page.', h('a', { class: 'btn primary', href: '#/library' }, 'Back to the library'))); return; }
    const head = pageHead(l.name, [more(() => menuOf(libOf(lib) || l, () => go('library')))], { crumbs: [['Library', '#/library']], sub: `Linked folder, Hive only reads it: ${l.path}` });
    if (l.status === 'missing') { fill(page, head, empty('warn', 'Folder not found', 'It was moved or renamed. Unlink it and link the new place.')); return; }
    notes = (await get('library', { lib })).map((n) => ({ ...n, search: (n.title + ' ' + n.tags.join(' ') + ' ' + n.folder).toLowerCase() })).sort((a, b) => a.folder.localeCompare(b.folder) || a.title.localeCompare(b.title));
    if (!notes.length) { fill(page, head, h('p', { class: 'muted' }, l.status === 'loading' ? libraryStatus(l) : 'There are no notes in this folder.')); return; }
    const folders = [...new Set(notes.map((n) => n.folder))];
    if (v.folder !== '*' && !folders.includes(v.folder)) v.folder = '*';
    fill(folderHost, folders.length > 1 && select(v.folder, [['*', 'All folders'], ...folders.map((f) => [f, place(f)])], (x) => { v.folder = x; paint(); }, { id: 'library-folder', 'aria-label': 'Folder' }));
    paintTags();
    fill(page, head, whoBox, h('div', { class: 'mem-bar' }, findBox({ id: 'library-find', value: v.q, placeholder: 'Filter by name or tag', 'aria-label': 'Filter by name or tag', oninput: (e) => { v.q = e.target.value; paint(); } }), folderHost, h('span', { class: 'muted small-text', role: 'status' }, sub)), tagBar, list);
    paint(true);
  }
  await start();
  live(ctx, () => { const l = libOf(lib); return [l?.status, l?.count, l?.name, l?.status === 'loading' && !notes.length && l.done]; }, () => start().catch((e) => toast(e.message, { bad: true })));
  live(ctx, () => [S.agents.map((a) => [a.id, a.name, a.color, a.icon, a.problems.length]), facts(lib).agents], () => who.refresh());
  followLoading(page);
  const top = v.top;
  setTimeout(() => { const m = document.getElementById('main'); if (!page.isConnected) return; if (top) m.scrollTop = top; const keep = () => { if (!page.isConnected) { m.removeEventListener('scroll', keep); return; } v.top = m.scrollTop; near(); }; m.addEventListener('scroll', keep, { passive: true }); }, 30);
  return page;
}

async function linkedNote(ctx, lib, key) {
  const page = h('div', { class: 'page' });
  let done = false;
  const wiki = (name) => libLink(lib, name);
  async function start() {
    const l = libOf(lib);
    let n;
    try { n = await get('library/note', { lib, id: key }); } catch (e) {
      if (e.status !== 404) throw e;
      const busy = l?.status === 'loading';
      fill(page, pageHead(busy ? 'Reading the library' : key, null, { crumbs: [['Library', '#/library'], ...(l ? [[l.name, libLink(lib)]] : [])] }),
        busy ? h('p', { class: 'muted' }, libraryStatus(l) + '. This note opens as soon as it is found.') : empty('book', 'No note with that name', l ? `${l.name} has no note called "${key}".` : 'This library is not in Hive any more.', h('a', { class: 'btn primary', href: l ? libLink(lib) : '#/library' }, l ? 'Browse the library' : 'Back to the library')));
      return;
    }
    done = true;
    const copy = () => {
      const best = S.topics.map((t) => [t.tags.filter((x) => n.tags.includes(x)).length, t.name]).sort((a, b) => b[0] - a[0])[0];
      setDraft({ title: n.title, tags: n.tags, body: `${n.body.trim()}\n\nCopied from ${l.name}: [[${n.title}]]`, topic: best?.[1] });
      go('memory/new');
    };
    fill(page, pageHead(n.title, [h('button', { class: 'btn primary', type: 'button', onclick: copy }, icon('copy'), 'Copy into memory'), more(() => [{ icon: 'copy', label: 'Copy text', run: () => copyText(n.body, 'Text copied') }, { icon: 'folder', label: 'Show in folder', run: () => act('open', { library: lib, id: n.id }) }])],
      { crumbs: [['Library', '#/library'], [l.name, libLink(lib)]] }),
    h('div', { class: 'mem-meta' }, n.tags.map((t) => h('a', { class: 'tag', href: libLink(lib), onclick: () => views.set(lib, { q: '', tag: t, folder: '*', shown: PAGE, top: 0, tags: false }) }, t)), n.folder && h('span', { class: 'muted small-text' }, n.folder.replace(/\\/g, ' / ')), h('span', { class: 'muted small-text' }, 'Changed ' + ago(n.mtime))),
    article(md(n.body, { lib, title: n.title, wiki })));
  }
  await start();
  live(ctx, () => { const l = libOf(lib); return [l?.status, l?.done]; }, () => { if (!done) start().catch(() => {}); });
  if (!done) followLoading(page);
  return page;
}
