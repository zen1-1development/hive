// The privacy policy. Its text is privacy.md, which comes with the app, so it opens without the internet. The website shows the same text.
import { h, pageHead, sys } from './core.js';
import { md } from './md.js';

export async function render() {
  const res = await fetch('/privacy.md');
  if (!res.ok) throw new Error(sys().os === 'windows' ? 'The text is missing. Open Hive Setup again to repair Hive.' : 'The text is missing. Install Hive again to repair it.');
  return h('div', { class: 'page privacy' }, pageHead('Privacy policy', null, { crumbs: [['Customize', '#/customize']] }), h('div', { class: 'md' }, md(await res.text())));
}
