// The pages of 2.3: what they need from each other, without a window.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const app = path.dirname(__dirname), js = path.join(app, 'public', 'js'), css = path.join(app, 'public', 'css');
const text = (f) => fs.readFileSync(path.join(js, f), 'utf8');
const files = fs.readdirSync(js).filter((x) => x.endsWith('.js'));

test('every name a page takes from another page is really there', () => {
  const exported = (f) => new Set([...text(f).matchAll(/^export (?:async )?(?:const|let|function\*?|class) (\w+)/gm)].map((m) => m[1]).concat([...text(f).matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(' as ').at(-1)))));
  let n = 0;
  for (const f of files) for (const [, names, from] of text(f).matchAll(/^import \{([^}]*)\} from '\.\/([\w-]+\.js)';/gm)) {
    const has = exported(from);
    for (const name of names.split(',').map((x) => x.trim().split(' as ')[0]).filter(Boolean)) { n++; assert.ok(has.has(name), `${f} takes ${name} from ${from}`); }
  }
  assert.ok(n > 100);
});

test('no page uses a shared function it did not take', () => {
  const shared = [...new Set(['core.js', 'say.js'].flatMap((f) => [...text(f).matchAll(/^export (?:async )?(?:const|function) (\w+)/gm)].map((m) => m[1])))];
  for (const f of files) {
    const src = text(f), known = new Set([...src.matchAll(/^import \{([^}]*)\}/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(' as ').at(-1))));
    for (const name of shared) if (!known.has(name) && new RegExp(`(?:\\.\\.\\.|[(,=?:&|!;{}] ?|^ *)${name}\\(`, 'm').test(src)) assert.ok(new RegExp(`(?:const|let|function|,) (?:\\[[^\\]]*|\\{[^}]*)?${name}\\b|\\(${name}\\b[^(]*=>|\\([^()]*\\b${name}\\b[^()]*\\) (?:=>|\\{)`).test(src), `${f} uses ${name}`);
  }
});

test('no page of the sidebar is lost: each stands in the list or under More', () => {
  const src = text('app.js'), more = /export const MORE = \[([^\]]*)\]/.exec(src)[1].match(/\w+/g);
  const nav = /export const NAV = \{([^}]*)\};/.exec(src)[1], ids = [...nav.matchAll(/(\w+): \[/g)].map((m) => m[1]);
  const all = /nav: \[([^\]]*)\]/.exec(fs.readFileSync(path.join(app, 'lib', 'settings.js'), 'utf8'))[1].match(/\w+/g);
  for (const id of [...more, ...all]) assert.ok(ids.includes(id), id);
  assert.ok(all.filter((id) => !more.includes(id)).length <= 6, 'the list stays short');
});

test('always allow is switched on in one place only', () => {
  assert.deepEqual(files.filter((f) => /post\('allow'/.test(text(f))), ['say.js']);
});

test('agents that look the same get different letters, others keep their picture', () => {
  const src = text('say.js'), at = src.indexOf('export function marks(list)');
  const marks = new Function('nice', 'low', src.slice(at, src.indexOf('\n}\n', at) + 2).replace('export ', '') + '\nreturn marks;')((n) => String(n).replace(/[-_]+/g, ' '), (t) => String(t).toLowerCase());
  const a = (id, name, color = 'blue', icon = 'code') => ({ id, name, color, icon });
  assert.deepEqual(marks([a(1, 'scripter'), a(2, 'sound-maker'), a(3, 'ui-artist'), a(4, 'builder', 'orange')]), { 1: 'Sc', 2: 'SM', 3: 'UA' });
  const same = Object.values(marks([a(1, 'shop'), a(2, 'shop'), a(3, 'shop'), a(4, 's'), a(5, 'S')]));
  assert.equal(new Set(same.map((x) => x.toLowerCase())).size, 5);
});

test('the dots only fade and grow, so nothing is painted again and again', () => {
  const base = fs.readFileSync(path.join(css, 'base.css'), 'utf8');
  for (const name of ['news-in', 'turn']) {
    const body = new RegExp(`@keyframes ${name} \\{((?:[^{}]*\\{[^{}]*\\})*)`).exec(base)[1];
    for (const [, prop] of body.matchAll(/([\w-]+)\s*:/g)) assert.match(prop, /^(opacity|transform)$/);
  }
});
