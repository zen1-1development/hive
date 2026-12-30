// Updates: the part on the Customize page, and the window that asks, shows how far it is and says when something went wrong.
import { S, h, fill, icon, dialog, get, post, load, toast, ago, toggle, isDirty, sys } from './core.js';

const SITE = 'https://zen1-1development.github.io/hive/download.html';
const mb = (n) => Math.round(n / 1e6);
const bad = (e) => toast(e.message, { bad: true });
const site = () => h('a', { href: SITE, target: '_blank', rel: 'noopener noreferrer' }, 'Get it from the Hive website');

let open = null;
export function updateDialog() {
  if (open || !S.update?.found) return;
  const body = h('div', { class: 'stack' }), foot = h('div', { class: 'row' });
  let timer, seen = '', over = false, u = S.update;
  const { version, size, notes } = u.found;
  const start = async () => {
    if (isDirty()) return toast('Save your changes on this page first.', { bad: true });
    if (S.chat?.running?.length) return toast('A team is still working. Update when it is done.', { bad: true });
    try { u = await post('update/start'); paint(); watch(); } catch (e) { bad(e); }
  };
  const watch = () => { clearTimeout(timer); timer = setTimeout(async () => {
    // The engine is away for a moment while Setup swaps it, so no answer is fine here.
    try { u = await get('update'); } catch { /* it comes back */ }
    if (over) return;
    paint();
    if (u.step) watch();
  }, 400); };
  const bar = h('progress', { max: size, 'aria-label': 'Download' }), says = h('p', { role: 'status' });
  const paint = () => {
    if (u.step === 'download') { bar.value = u.got; const t = `Downloading, ${mb(u.got)} of ${mb(size)} MB`; if (says.textContent !== t) says.textContent = t; }
    const now = u.step + '|' + u.error;
    if (now === seen) return;
    seen = now;
    if (u.step === 'install') { bar.removeAttribute('value'); says.textContent = 'Installing. Hive closes for a few seconds and comes back by itself.'; }
    fill(body, u.step ? [says, bar] : [
      u.error && h('div', { class: 'note-box bad', role: 'alert' }, icon('warn', 18), h('div', {}, h('b', {}, 'The update did not work'), h('p', {}, u.error, ' ', site()))),
      notes.length ? h('ul', { class: 'whats-new' }, notes.map((n) => h('li', {}, n))) : null,
      h('p', { class: 'muted' }, `Hive downloads ${mb(size)} MB from GitHub, checks the file, and closes for a few seconds. Your agents, notes, library, chats and settings stay as they are.`)]);
    fill(foot, u.step === 'install' ? null : u.step ? h('button', { class: 'btn', type: 'button', onclick: () => post('update/cancel').catch(bad) }, 'Cancel') : [
      h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Not now'),
      h('button', { class: 'btn primary', type: 'button', onclick: start }, u.error ? 'Try again' : 'Update now')]);
    if (document.activeElement === document.body) foot.querySelector('.primary, .btn')?.focus();
  };
  const d = open = dialog({ title: 'Update to Hive ' + version, body, actions: foot, onclose: () => { over = true; open = null; clearTimeout(timer); if (u.error) post('update/seen').then(load).catch(() => {}); } });
  paint();
  foot.querySelector('.primary, .btn')?.focus(); // the window opened before its buttons were there
  if (u.step) watch();
}

// Once after an update, on whichever page is open.
export function updateNews() {
  if (S.update?.done) { toast(`Hive is now version ${S.update.done}`, { ms: 6000 }); S.update.done = ''; post('update/seen').catch(() => {}); }
}

export function updatePanel(onState) {
  const line = h('p', { role: 'status' }), foot = h('div', { class: 'row' });
  const again = h('button', { class: 'btn', type: 'button', onclick: async () => {
    again.disabled = true; fill(line, 'Asking GitHub');
    try { await post('update/check'); await load(); } catch (e) { bad(e); }
    again.disabled = false; paint();
  } }, icon('refresh', 18), 'Check now');
  const go = h('button', { class: 'btn primary', type: 'button', onclick: updateDialog });
  const paint = () => {
    const u = S.update; if (!u) return;
    fill(line, u.step ? `Updating to Hive ${u.found?.version || ''}.` : u.found ? `Hive ${u.found.version} is out. You have ${S.version}.` : `You have Hive ${S.version}. ${u.checked ? `No newer version, checked ${ago(u.checked)}.` : 'Not checked yet.'}`);
    go.textContent = u.step ? 'Show' : 'Update';
    if (!!u.found !== foot.contains(go)) fill(foot, u.found && go, again);
  };
  fill(foot, again);
  paint(); onState(paint);
  return h('section', { class: 'panel stack', id: 'updates' }, h('h2', {}, 'Updates'), line, foot,
    toggle(S.update?.on !== false, 'Look for a new version once a day', (on) => post('update/auto', { on }).catch(bad)),
    h('p', { class: 'muted' }, sys().os === 'windows' ? 'Hive asks GitHub, where its setup file is. It never updates before you say so.' : 'Hive asks GitHub, where its new versions are. It never updates before you say so.'));
}
