// Customize: how Hive looks, plus the bin, the memory switch and where files live.
import { S, h, fill, icon, act, ask, seg, toggle, field, hexShape, hexBadge, pageHead, post, toast, ago, applyLook, lookVars, THEMES, FONTS, sys } from './core.js';
import { NAV, MORE } from './app.js';
import { backupPanel, notifyPanel } from './backup.js';
import { updatePanel } from './update.js';

const ACCENTS = ['#ffb300', '#ff6a00', '#f0372b', '#f0459f', '#8a45f5', '#2f74ff', '#11b5d8', '#2fb84f'];
const save = (patch) => act('look', patch);
let own = false; // the control that was just used already shows its new value

function themeCard(t) {
  const on = S.look.theme === t.id;
  const { vars } = lookVars({ theme: t.id, accent: S.look.accent });
  return h('button', { type: 'button', class: 'theme', role: 'radio', 'aria-checked': String(on), 'aria-label': t.name, style: vars, dataset: { theme: t.id }, onclick: () => save({ theme: t.id }) },
    h('span', { class: 'theme-pic', 'aria-hidden': 'true' },
      h('span', { class: 'theme-rail' }, h('i'), h('i'), h('i')),
      h('span', { class: 'theme-main' }, h('span', { class: 'theme-line' }), h('span', { class: 'theme-hexes' }, hexShape(), hexShape(), hexShape()), h('span', { class: 'theme-btn' }))),
    h('span', { class: 'theme-name' }, t.name, on && icon('check', 18)));
}

function accentRow() {
  const cur = S.look.accent;
  const pick = h('input', { type: 'color', id: 'accent-own', value: cur || THEMES.find((t) => t.id === S.look.theme).v[7], 'aria-label': 'Your own colour',
    oninput: (e) => applyLook({ ...S.look, accent: e.target.value }, true), onchange: (e) => save({ accent: e.target.value }) });
  return h('div', { class: 'field' }, h('span', { class: 'label' }, 'Accent colour'),
    h('div', { class: 'row accents' },
      h('button', { type: 'button', class: 'btn small', dataset: { key: 'theme' }, 'aria-pressed': String(!cur), onclick: () => save({ accent: '' }) }, "Theme's own"),
      ACCENTS.map((c) => h('button', { type: 'button', class: 'swatch', style: { '--c1': c, '--c2': c }, dataset: { key: c }, 'aria-pressed': String(cur.toLowerCase() === c), 'aria-label': 'Accent ' + c, title: c, onclick: () => save({ accent: c }) }, hexShape())),
      h('label', { class: 'own-color' + (cur && !ACCENTS.includes(cur.toLowerCase()) ? ' on' : ''), for: 'accent-own' }, pick, 'Your own')));
}

const choice = (label, key, options) => h('div', { class: 'field', dataset: { key } }, h('span', { class: 'label' }, label), seg(S.look[key], options, (v) => { own = true; save({ [key]: v }); }, label));

function navRow(id, i, list) {
  const [name, ic] = NAV[id];
  const nav = S.look.nav, off = S.look.hidden.includes(id);
  const shift = (d) => { const n = [...nav], a = n.indexOf(id), b = n.indexOf(list[i + d]); [n[a], n[b]] = [n[b], n[a]]; save({ nav: n }); };
  return h('div', { class: 'nav-row' + (off ? ' off' : '') }, icon(ic), h('b', { class: 'grow' }, name),
    h('button', { type: 'button', class: 'btn icon ghost', dataset: { key: id + '-up' }, disabled: i === 0, 'aria-label': `Move ${name} up`, title: 'Move up', onclick: () => shift(-1) }, icon('up', 18)),
    h('button', { type: 'button', class: 'btn icon ghost', dataset: { key: id + '-down' }, disabled: i === list.length - 1, 'aria-label': `Move ${name} down`, title: 'Move down', onclick: () => shift(1) }, icon('down', 18)),
    h('button', { type: 'button', class: 'btn small nav-hide', dataset: { key: id + '-hide' }, disabled: id === 'customize', title: id === 'customize' ? 'This page always stays, so you can get back here' : null, 'aria-label': `${off ? 'Show' : 'Hide'} ${name}`, onclick: () => save({ hidden: off ? S.look.hidden.filter((x) => x !== id) : [...S.look.hidden, id] }) }, id === 'customize' ? 'Always on' : off ? 'Show' : 'Hide'));
}

function look() {
  const size = h('output', { for: 'text-size' }, S.look.textSize + ' px');
  return [
    h('section', { class: 'panel stack' }, h('h2', {}, 'Theme'),
      h('div', { class: 'themes', role: 'radiogroup', 'aria-label': 'Theme' }, THEMES.map(themeCard)), accentRow()),
    h('section', { class: 'panel stack' }, h('h2', {}, 'Text and shape'),
      choice('Headings', 'font', FONTS.map((f) => [f.id, f.name])),
      h('div', { class: 'field' }, h('label', { for: 'text-size' }, 'Text size'), h('div', { class: 'row' },
        h('input', { type: 'range', id: 'text-size', min: 14, max: 20, step: 1, value: S.look.textSize, dataset: { key: 'size' }, oninput: (e) => { size.textContent = e.target.value + ' px'; }, onchange: (e) => save({ textSize: +e.target.value }) }), size)),
      h('div', { class: 'pairs' },
        choice('Corners', 'corners', [['sharp', 'Sharp'], ['soft', 'Soft'], ['round', 'Round']]),
        choice('Spacing', 'density', [['compact', 'Tight'], ['comfortable', 'Normal'], ['roomy', 'Roomy']]),
        choice('Background', 'pattern', [['none', 'Plain'], ['hex', 'Honeycomb'], ['studs', 'Studs']]))),
    h('section', { class: 'panel stack' }, h('h2', {}, 'Sidebar'),
      h('div', { class: 'pairs' }, choice('Side', 'side', [['left', 'Left'], ['right', 'Right']]), choice('Colour', 'rail', [['plain', 'Plain'], ['color', 'Accent']]),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Width'), seg(S.look.compactRail ? 'n' : 'w', [['w', 'Wide'], ['n', 'Icons only']], (v) => { own = true; save({ compactRail: v === 'n' }); }, 'Width'))),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Pages'), h('div', { class: 'nav-rows' }, S.look.nav.filter((id) => !MORE.includes(id)).map(navRow)), h('span', { class: 'label' }, 'Under More'), h('div', { class: 'nav-rows' }, S.look.nav.filter((id) => MORE.includes(id)).map(navRow)))),
  ];
}

const KINDS = { agent: ['Agent', 'orange', 'agents'], note: ['Note', 'yellow', 'book'], library: ['Library', 'blue', 'shelf'], thing: ['Added', 'blue', 'shelf'], thumbnail: ['Thumbnail', 'pink', 'image'] };
function bin() {
  return h('section', { class: 'panel stack' }, h('h2', {}, 'Recently deleted'),
    S.trash.length
      ? h('div', { class: 'list' }, S.trash.map((t) => { const [what, color, ic] = KINDS[t.kind] || KINDS.note; return h('div', { class: 'list-item still' }, hexBadge(color, ic, 34),
        h('div', {}, h('b', {}, t.title), h('p', {}, `${what}${t.from === what || t.from === what + 's' ? '' : ` ${t.kind === 'thing' ? 'to' : 'from'} ${t.from}`}, ${ago(t.when)}`)),
        h('button', { class: 'btn small', type: 'button', 'aria-label': 'Restore ' + t.title, onclick: () => act('restore', { id: t.id }, t.title + ' is back') }, icon('undo', 16), 'Restore')); }))
      : h('p', { class: 'muted' }, 'What you delete waits here, so you can bring it back.'));
}

function memorySwitch() {
  return h('section', { class: 'panel stack' }, h('h2', {}, 'Claude and the memory'),
    toggle(S.skill, 'Let every Claude session use this memory', (on) => act('skill', { on }, on ? 'Every new session can use the memory' : 'Turned off')),
    h('p', { class: 'muted' }, 'Adds a skill called hive-memory to your Claude folder. When it is off, only agents with memory attached read and add to these notes.'));
}

function places() {
  const row = (label, path) => [h('dt', {}, label), h('dd', { class: 'mono' }, path)];
  return h('section', { class: 'panel stack' }, h('h2', {}, 'Files and shortcuts'),
    h('dl', { class: 'facts' }, row('Hive', S.home), row('Memory', S.memoryPath), row('Agents', S.scopes[0].agentsPath), h('dt', {}, 'Version'), h('dd', {}, S.version)),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => post('open', { memory: true }).catch((e) => toast(e.message, { bad: true })) }, icon('folder', 18), 'Open memory folder'), h('a', { class: 'btn', href: '#/privacy' }, icon('shield', 18), 'Privacy policy')),
    h('dl', { class: 'facts keys' }, [['K', 'Search everything'], ['S', 'Save the agent or note you are editing'], ['1 to 9', 'Jump to a page in the sidebar']].map(([k, t]) => [h('dt', {}, h('kbd', {}, `${sys().key} ${k}`)), h('dd', {}, t)])));
}

export function render({ onState }) {
  const left = h('div', { class: 'stack' });
  const right = h('div', { class: 'stack' });
  const updates = updatePanel(onState);
  let seenL = '', seenR = '';
  const paint = () => {
    const l = JSON.stringify(S.look), r = JSON.stringify([S.trash, S.skill, S.home]);
    if (l !== seenL && own) { own = false; seenL = l; }
    if (l !== seenL) {
      seenL = l;
      // Redrawing would drop the keyboard focus, so remember which control had it.
      const f = document.activeElement;
      const where = left.contains(f) && { key: f.dataset.key, theme: f.dataset.theme, group: f.closest('[role=radiogroup]')?.getAttribute('aria-label'), id: f.id };
      fill(left, look());
      if (where) {
        const el = where.theme ? left.querySelector(`[data-theme=${where.theme}]`) : where.key ? [...left.querySelectorAll('[data-key]')].find((x) => x.dataset.key === where.key) : where.group ? left.querySelector(`[aria-label="${where.group}"] [aria-checked=true]`) : where.id ? document.getElementById(where.id) : null;
        (el?.disabled ? el.parentElement.querySelector('button:not(:disabled)') : el)?.focus({ preventScroll: true });
      }
    }
    if (r !== seenR) { seenR = r; fill(right, updates, backupPanel(), notifyPanel(), bin(), memorySwitch(), places()); }
  };
  paint();
  onState(paint);
  const reset = async () => { if (await ask({ title: 'Reset the look?', text: 'Theme, text, sidebar and page order go back to how Hive started. Your agents and notes stay as they are.', yes: 'Reset look' })) act('look', { reset: true }, 'Look reset'); };
  return h('div', { class: 'page' }, pageHead('Customize', [h('button', { class: 'btn', type: 'button', onclick: reset }, icon('undo', 18), 'Reset look')]), h('div', { class: 'custom-cols' }, left, right));
}
