// Backup: one file with everything you made, and the way back. Shown on the Customize page.
import { S, h, fill, icon, count, dialog, get, post, load, toast, ago, toggle, act, sys } from './core.js';

const size = (n) => (n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toFixed(n < 1e8 ? 1 : 0) + ' MB');
const bad = (e) => toast(e.message, { bad: true });
const holds = (n) => [n.agents && count(n.agents, 'agent'), n.memory && count(n.memory, 'note'), n.library && count(n.library, 'library', 'libraries'), n.thumbnails && count(n.thumbnails, 'thumbnail'), n.tasks && count(n.tasks, 'task')].filter(Boolean).join(', ') || 'Settings only';

function confirmRestore(b, after) {
  const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    go.disabled = true; go.textContent = 'Restoring';
    try {
      const r = await post('backup/restore', { name: b.name });
      d.close(); await load(); after?.();
      toast(r.failed.length ? `Restored, except ${count(r.failed.length, 'file')} that ${sys().name} did not let Hive write.` : r.written ? `Restored ${count(r.written, 'file')}` : 'Everything was the same already', { bad: !!r.failed.length });
    } catch (e) { go.disabled = false; go.textContent = 'Restore'; bad(e); }
  } }, 'Restore');
  const d = dialog({ title: 'Restore this backup?', body: [
    h('p', {}, `Made ${ago(b.made)}. In it: ${holds(b.n)}.`),
    h('p', { class: 'muted' }, 'Files that are different go back to how they are in the backup. Things you made since then stay. Hive makes a backup of now first, so you can go back.'),
    b.runs.length ? h('div', { class: 'note-box bad' }, icon('shield', 18), h('div', {}, h('b', {}, 'Some agents can run programs on this PC'), h('p', {}, `${b.runs.slice(0, 6).join(', ')}${b.runs.length > 6 ? ` and ${b.runs.length - 6} more` : ''}. Only restore a backup you made yourself.`))) : null,
    b.lost.length ? h('div', { class: 'note-box' }, icon('folder', 18), h('div', {}, h('b', {}, 'Some games are not on this PC'), h('p', {}, `Agents of ${b.lost.map((l) => l.name).join(', ')} are left out. Add the folder in Games, with the same name, then restore again.`))) : null,
    h('p', { class: 'muted small-text' }, 'You connect your AIs again yourself. Keys are never in a backup.')],
  actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, 'Cancel'), go] });
}

async function pick(after) {
  const list = await get('backups').catch((e) => { bad(e); return null; });
  if (!list) return;
  const file = h('input', { type: 'file', id: 'backup-file', accept: '.zip', class: 'hidden-text', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    fill(state, 'Reading the file');
    try {
      const r = await fetch('/api/backup/upload', { method: 'POST', headers: { 'x-hive': '1', 'content-type': 'application/octet-stream' }, body: f });
      const v = await r.json();
      if (!r.ok) throw new Error(v.error);
      d.close(); confirmRestore(v, after);
    } catch (err) { fill(state); e.target.value = ''; bad(err); }
  } });
  const state = h('p', { class: 'muted', role: 'status' });
  const d = dialog({ title: 'Restore a backup', body: [
    list.length ? h('div', { class: 'list' }, list.slice(0, 30).map((b) => h('button', { class: 'list-item', type: 'button', onclick: async () => { try { const v = await get('backup/look', { name: b.name }); d.close(); confirmRestore(v, after); } catch (e) { bad(e); } } }, icon('save', 22), h('div', {}, h('b', {}, b.safety ? 'Before a restore' : new Date(b.when).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })), h('p', {}, `${ago(b.when)}, ${size(b.size)}`)))))
      : h('p', { class: 'muted' }, 'There are no backups on this PC yet.'), file, state],
  actions: [h('label', { class: 'btn', for: 'backup-file' }, icon('folder', 18), 'Choose a file')] });
}

export function backupPanel() {
  const last = h('p', { class: 'muted' });
  const paint = () => get('backups').then((l) => { const b = l.find((x) => !x.safety); fill(last, b ? `Last backup ${ago(b.when)}, ${size(b.size)}.` : 'No backup yet.'); }).catch(() => {});
  const make = h('button', { class: 'btn', type: 'button', onclick: async () => {
    make.disabled = true;
    try {
      const r = await post('backup/make');
      toast(r.missed.length ? `Backup made, without ${count(r.missed.length, 'file')} that could not be read` : 'Backup made: ' + holds(r.n), { action: 'Show file', run: () => post('backup/show').catch(bad), bad: !!r.missed.length });
      paint();
    } catch (e) { bad(e); }
    make.disabled = false;
  } }, icon('save', 18), 'Make a backup');
  paint();
  return h('section', { class: 'panel stack' }, h('h2', {}, 'Backup'),
    h('p', { class: 'muted' }, 'One file with your agents, notes, library, thumbnails, tasks and settings. Your keys and chats are not in it. Keep a copy somewhere else, such as a USB stick.'),
    last, h('div', { class: 'row' }, make, h('button', { class: 'btn ghost', type: 'button', onclick: () => pick(paint) }, icon('undo', 18), 'Restore a backup'), h('button', { class: 'btn ghost', type: 'button', onclick: () => post('backup/show').catch(bad) }, icon('folder', 18), 'Show folder')));
}

export function notifyPanel() {
  const can = 'Notification' in window;
  const says = h('p', { class: 'muted' });
  const paint = () => fill(says, !can ? 'This window cannot show notifications.' : S.look.notify && Notification.permission === 'denied' ? `${sys().os === 'windows' ? 'Windows or Edge' : sys().name + ' or your browser'} blocks notifications for Hive. Allow them in the window's site settings, then turn this on again.` : `Shows a ${sys().os === 'linux' ? '' : sys().name + ' '}notification when a team finishes or needs your OK while you are doing something else. Hive's window has to stay open. It can be minimised.`);
  const box = toggle(S.look.notify && can && Notification.permission !== 'denied', 'Tell me when a team is done', async (on) => {
    if (on && can && Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') { box.querySelector('input').checked = false; await act('look', { notify: false }); fill(says, 'Hive did not get permission to show notifications.'); return; }
    await act('look', { notify: on && can });
    if (on && can) new Notification('Notifications are on', { body: 'Hive tells you here when a team is done.', icon: '/img/mark.png' });
    paint();
  });
  if (!can) box.querySelector('input').disabled = true;
  paint();
  return h('section', { class: 'panel stack' }, h('h2', {}, 'Notifications'), box, says);
}
