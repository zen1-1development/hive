'use strict';
// The library: files, text and web pages that people add to what their agents know. Each one becomes a Markdown file.
// Everything that comes in here is untrusted. It is only ever read as text, in a worker with limits on time and memory.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const zlib = require('zlib');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const S = require('./store');
const F = require('./frontmatter');
const system = require('./system');

const MAX = { file: 20 * 1024 * 1024, text: 1e6, page: 5e6, hops: 5, ms: 20000, unpacked: 60e6, zipFiles: 4000, readMs: 45000 };
const bad = (text, extra) => new S.Fail(400, text, extra);
const number = (n) => n.toLocaleString('en-US');
const BOMB = 'This file unpacks into far more than it should, so Hive didn\u2019t open it.';
const HEAVY = 'This is too much to read at once. Try a smaller part of it.';
// One list, map or text that needs a huge piece of memory at once ends all of Hive, not only the worker that asked for it.
// So bytes go into buffers, and everything a file can make longer is counted.
const counter = (most, text = HEAVY) => (n = 1) => { if ((most -= n) < 0) throw bad(text); };
// Replaces in pieces of a million letters, because one replace keeps a list of all it found. A piece ends before the sign that
// starts something to replace, so nothing is cut in two.
function swap(s, re, to, sign) {
  if (s.length <= 1e6) return s.replace(re, to);
  let out = '';
  for (let i = 0; i < s.length;) {
    let piece = s.slice(i, i + 1e6);
    const cut = sign && i + 1e6 < s.length ? piece.lastIndexOf(sign) : 0;
    if (cut > 0) piece = piece.slice(0, cut);
    out += piece.replace(re, to);
    i += piece.length;
  }
  return out;
}
const longest = (s, re) => { let n = 0; for (const m of s.matchAll(re)) n = Math.max(n, m[0].length); return n; };
const countOf = (s, re) => { let n = 0; for (re.lastIndex = 0; re.test(s);) n++; return n; };
class Bytes {
  constructor(most) { this.most = most; this.n = 0; this.b = Buffer.allocUnsafe(Math.min(most, 65536)); }
  room(k) {
    const n = this.n + k;
    if (n > this.most) throw bad(BOMB);
    if (n > this.b.length) { const b = Buffer.allocUnsafe(Math.min(this.most, Math.max(n, this.b.length * 2))); this.b.copy(b, 0, 0, this.n); this.b = b; }
  }
  done() { return this.b.subarray(0, this.n); }
}

/* ================================================================== text */

// Signs nobody can see, some of which turn text around or hide words in it. Line ends become \n.
const UNSEEN = /[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f\u00ad\u200b\u202a-\u202e\u2060-\u2069\ufeff]|[\u{e0000}-\u{e007f}]/gu;
const clean = (s) => swap(String(s).toWellFormed(), /\r\n?|[\u2028\u2029\f\u0085]/g, '\n', '\r').replace(UNSEEN, '');

function decodeText(b, charset) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  if (charset && !/^(utf-?8|us-ascii)$/i.test(charset)) { try { return new TextDecoder(charset).decode(b); } catch { /* a name nobody knows */ } }
  const head = b.subarray(0, 4000);
  let even = 0, odd = 0;
  for (let i = 0; i < head.length; i++) if (!head[i]) { if (i % 2) odd++; else even++; }
  if (Math.max(even, odd) > head.length * 0.3 && Math.min(even, odd) < head.length * 0.05) return new TextDecoder(odd > even ? 'utf-16le' : 'utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* an older file */ }
  // Old Western text has a few letters above 127. Mostly such letters means another alphabet, and guessing one gives nonsense.
  let high = 0, letters = 0;
  for (const c of b) { if (c > 127) high++; else if ((c | 32) >= 97 && (c | 32) <= 122) letters++; }
  if (high > letters * 0.4 && !b.includes(0)) throw bad(`Hive can\u2019t tell which alphabet this file uses. Open it in ${system.EDITOR}, choose Save as, pick UTF-8, then add it again.`);
  return new TextDecoder('windows-1252').decode(b);
}

const KINDS = [
  [/^(png|jpe?g|gif|webp|bmp|ico|tiff?|psd|svgz)$/, 'This is a picture. The library is for text.'],
  [/^(mp3|wav|ogg|flac|m4a|mp4|mov|avi|mkv|webm)$/, 'This is sound or video. The library is for text.'],
  [/^(rbxl|rbxm)$/, 'This is a Roblox file, not text. Save the scripts as .lua or .luau files and add those.'],
  [/^(doc|dot|rtf|odt|pages)$/, 'Hive can\u2019t read this kind of document. Save it as .docx or .pdf, then add that.'],
  [/^(xlsx?|xlsm|ods|numbers)$/, 'Hive can\u2019t read this kind of table. Save it as .csv, then add that.'],
  [/^(pptx?|odp|key)$/, 'Hive can\u2019t read slides. Save them as .pdf, then add that.'],
  [/^(zip|7z|rar|gz|tar)$/, 'This is a packed folder. Unpack it, then add the files inside.'],
  [/^(exe|dll|msi|bin|iso)$/, 'This is a program. The library is for text.'],
];
const CODE = { lua: 'luau', luau: 'luau', yml: 'yaml', cfg: 'ini', conf: 'ini', mjs: 'js', cjs: 'js', log: 'text', rbxlx: 'xml', rbxmx: 'xml', h: 'c', hpp: 'cpp' };
const extOf = (name) => (/\.([a-z0-9]{1,10})$/i.exec(name)?.[1] || '').toLowerCase();
const stemOf = (name) => name.replace(/\.[a-z0-9]{1,10}$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
// A code block whose fence is longer than any row of backticks in the text, so the text can never end it.
function fenced(lang, text) {
  const mark = '`'.repeat(Math.max(2, longest(text, /`{3,}/g)) + 1);
  return `${mark}${lang}\n${text.trimEnd()}\n${mark}`;
}
// The space before, the words, and the space after.
const parted = (s) => { const a = s.trimStart(), m = a.trimEnd(); return [s.slice(0, s.length - a.length), m, a.slice(m.length)]; };
const cutTo = (s, n) => { if (s.length <= n) return s; const at = s.lastIndexOf('\n', n); return s.slice(0, at > n * 0.9 ? at : n).toWellFormed(); };
const flat = (s, n = 160) => clean(String(s).trimStart().slice(0, n * 50)).replace(/\s+/g, ' ').trim().slice(0, n).trim();

// What a file holds: { title, text, total, tags?, notes: [things the person should know] }
function readFile(b, name) {
  const ext = extOf(name), title = stemOf(name) || 'Untitled';
  if (!b.length) throw bad('This file is empty.');
  if (b.subarray(0, 1024).includes('%PDF-')) return { title, ...pdf(b) };
  if (b.length > 3 && b.readUInt32BE(0) === 0xd0cf11e0) throw bad(ext === 'docx' ? 'This document has a password, so Hive can\u2019t read it.' : KINDS[3][1]);
  if (ext === 'docx' || ext === 'dotx') return { title, ...docx(b) };
  if (ext === 'pdf') throw bad('This is not a PDF, or it is damaged.');
  const no = KINDS.find(([re]) => re.test(ext));
  if (no) throw bad(no[1]);
  const isHtml = /^(html?|xhtml)$/.test(ext);
  const s = decodeText(b, isHtml ? metaCharset(b) : '');
  if (s.includes('\0') || countOf(s, /[\u0001-\u0008\u000e-\u001a\ufffd]/g) > Math.max(3, s.length / 200)) throw bad('This is not a text file, so Hive can\u2019t read it.');
  const all = clean(s);
  if (!all.trim()) throw bad('This file has no text in it.');
  if (isHtml) return html(all, title);
  const total = all.trim().length, text = cutTo(all, MAX.text);
  if (/^(md|markdown|mdx)$/.test(ext)) {
    const doc = F.split(text);
    const h1 = /^#\s+(.+)$/m.exec(doc.body);
    const own = F.get(doc, 'title');
    return { title: flat((typeof own === 'string' && own) || (h1 && h1[1].replace(/[*_`#]/g, '')) || title), tags: F.list(F.get(doc, 'tags')).map((t) => flat(t, 40).replace(/^#/, '')).filter(Boolean).slice(0, 12), text: doc.body.trim(), total, notes: [] };
  }
  if (!ext || ext === 'txt' || ext === 'text') return { title, text: text.trim(), total, notes: [] };
  return { title: path.basename(name).slice(0, 160), text: fenced(CODE[ext] || ext, text.replace(/^\n+/, '')), total, notes: [] };
}

// Marks that Markdown would read as something else.
const esc = (s) => swap(swap(s, /\\(?=[!-/:-@[-`{-~])/g, '\\\\', '\\'), /[*`]/g, '\\$&');
const startEsc = (s) => s.replace(/^(\s*)(#{1,6}\s|>)/, '$1\\$2');
const cell = (s) => s.trim().replace(/\n+/g, '<br>').replace(/\|/g, '\\|');
function grid(rows, head) {
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0);
  if (cols * rows.length > 3e6) throw bad(HEAVY);
  const line = (r) => '| ' + Array.from({ length: cols }, (_, i) => r[i] || '').join(' | ') + ' |';
  const [first, rest] = head ? [rows[0], rows.slice(1)] : [[], rows];
  return [line(first), '|' + ' --- |'.repeat(cols), ...rest.map(line)].join('\n');
}

/* ================================================================== web pages */

const NAMED = new Map();
const some = (from, names) => names.split(' ').forEach((n, i) => NAMED.set(n, String.fromCharCode(from + i)));
some(160, 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml');
some(913, 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho');
some(931, 'Sigma Tau Upsilon Phi Chi Psi Omega');
some(945, 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega');
for (const [n, c] of Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", OElig: '\u0152', oelig: '\u0153', Scaron: '\u0160', scaron: '\u0161', Yuml: '\u0178', fnof: '\u0192', circ: '\u02c6', tilde: '\u02dc', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '\u200c', zwj: '\u200d', ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', sbquo: '\u201a', ldquo: '\u201c', rdquo: '\u201d', bdquo: '\u201e', dagger: '\u2020', Dagger: '\u2021', bull: '\u2022', hellip: '\u2026', permil: '\u2030', prime: '\u2032', Prime: '\u2033', lsaquo: '\u2039', rsaquo: '\u203a', frasl: '\u2044', euro: '\u20ac', trade: '\u2122', larr: '\u2190', uarr: '\u2191', rarr: '\u2192', darr: '\u2193', harr: '\u2194', rArr: '\u21d2', hArr: '\u21d4', forall: '\u2200', part: '\u2202', exist: '\u2203', empty: '\u2205', isin: '\u2208', prod: '\u220f', sum: '\u2211', minus: '\u2212', radic: '\u221a', infin: '\u221e', cap: '\u2229', cup: '\u222a', int: '\u222b', asymp: '\u2248', ne: '\u2260', equiv: '\u2261', le: '\u2264', ge: '\u2265', sub: '\u2282', sup: '\u2283', check: '\u2713', cross: '\u2717', star: '\u2606', starf: '\u2605', lbrace: '{', rbrace: '}', lbrack: '[', rbrack: ']', lpar: '(', rpar: ')', num: '#', excl: '!', dollar: '$', percnt: '%', ast: '*', plus: '+', comma: ',', period: '.', sol: '/', colon: ':', semi: ';', equals: '=', quest: '?', commat: '@', bsol: '\\', Hat: '^', lowbar: '_', grave: '`', verbar: '|', vert: '|', NewLine: '\n', Tab: '\t' })) NAMED.set(n, c);
const WIN = new TextDecoder('windows-1252');
const letter = (n) => (n >= 128 && n < 160 ? WIN.decode(Uint8Array.of(n)) : !n || n > 0x10ffff || (n >= 0xd800 && n < 0xe000) ? '\ufffd' : String.fromCodePoint(n));
const entities = (s) => (s.includes('&') ? swap(s, /&(?:#[xX]([\da-fA-F]{1,8})|#(\d{1,8})|([A-Za-z][A-Za-z\d]{1,30}));|&(amp|lt|gt|quot|nbsp|copy|reg)(?![A-Za-z\d=])/g, (all, hex, dec, name, bare) => (hex ? letter(parseInt(hex, 16)) : dec ? letter(+dec) : NAMED.get(name || bare) ?? all), '&') : s);

const set = (s) => new Set(s.split(' '));
const VOID = set('area base br col embed hr img input link meta param source track wbr');
const RAW = set('script style title textarea xmp iframe noembed noframes noscript template');
const BLOCK = set('address article aside blockquote body center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html legend li main menu nav ol p pre search section summary table tbody td tfoot th thead tr ul caption');
const NEVER = set('script style template svg canvas iframe object embed audio video map noscript nav footer menu dialog select textarea input datalist title head link meta math progress meter');
const NOT_ROLE = set('navigation banner contentinfo search dialog alertdialog complementary menu menubar toolbar tablist');
const JUNK = /(^|[\s_-])(cookies?|consent|breadcrumbs?|skip-?(link|nav|to-content)|navbox|editsection|sr-only|visually-hidden|screen-reader-text|gutter|lineno|linenos|linenodiv|blob-num|sidebar|social-share|share-buttons|newsletter|advert|ads?)([\s_-]|$)/i;
const ATTR = /[\s/]*([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/y;
const KEEP = set('id class hidden aria-hidden role style data-lang data-language colspan rowspan start charset name property content');
const ENDS = { li: ['li', set('ul ol menu')], dt: ['dt dd', set('dl')], dd: ['dt dd', set('dl')], tr: ['tr td th', set('table')], td: ['td th', set('tr table')], th: ['td th', set('tr table')], tbody: ['tbody thead tfoot tr td th', set('table')], tfoot: ['tbody thead tfoot tr td th', set('table')], option: ['option', set('select')] };
const HOLDS = set('td th li div table section article main button blockquote body dd');
const DEEP = 200;

// A plain tree: { t: tag, a: attributes, k: children, block: has a block inside }. Broken HTML is fine, code in it is just text that gets left out.
function tree(s) {
  const root = { t: '#', a: {}, k: [], block: true };
  const open = [root];
  const top = () => open[open.length - 1];
  const more = counter(1.2e6, 'This page is too complicated to read. Copy the text and paste it here instead.');
  const say = (from, to) => { if (to > from) { const t = entities(s.slice(from, to)); if (t) { more(); top().k.push(t); } } };
  const closeTo = (names, wall) => {
    for (let i = open.length - 1; i > 0; i--) {
      if (names.includes(open[i].t)) { let k = i; while (k > 1 && names.includes(open[k - 1].t)) k--; open.length = k; return; }
      if (wall.has(open[i].t)) return;
    }
  };
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { say(i, s.length); break; }
    const c = s.charCodeAt(lt + 1);
    if (c === 33 || c === 63) { // <!-- -->, <!doctype>, <?xml>
      say(i, lt);
      const end = s.startsWith('<!--', lt) ? s.indexOf('-->', lt + 4) + 2 : s.indexOf('>', lt);
      if (end < lt) break;
      i = end + 1;
      continue;
    }
    if (c === 47) {
      say(i, lt);
      const end = s.indexOf('>', lt);
      if (end < 0) break;
      const tag = /^[a-z][^\s/>]*/i.exec(s.slice(lt + 2, Math.min(end, lt + 80)))?.[0].toLowerCase();
      for (let k = open.length - 1; tag && k > 0; k--) if (open[k].t === tag) { open.length = k; break; } else if (open[k].t === 'table' && tag !== 'table' && !BLOCK.has(tag)) break;
      i = end + 1;
      continue;
    }
    if (!((c | 32) >= 97 && (c | 32) <= 122)) { say(i, lt + 1); i = lt + 1; continue; } // a lone <
    say(i, lt);
    const tag = /^[a-z][^\s/>]*/i.exec(s.slice(lt + 1, lt + 80))[0].toLowerCase();
    const a = {};
    ATTR.lastIndex = lt + 1 + tag.length;
    let m, at = ATTR.lastIndex;
    while ((m = ATTR.exec(s))) { const k = m[1].toLowerCase(); if (KEEP.has(k) && !(k in a)) a[k] = entities(m[2] ?? m[3] ?? m[4] ?? ''); at = ATTR.lastIndex; }
    const end = s.indexOf('>', at);
    if (end < 0) break;
    const shut = s[end - 1] === '/';
    i = end + 1;
    more();
    if (ENDS[tag]) closeTo(ENDS[tag][0].split(' '), ENDS[tag][1]);
    if (BLOCK.has(tag)) for (let k = open.length - 1; k > 0 && !HOLDS.has(open[k].t); k--) if (open[k].t === 'p') { open.length = k; break; }
    const node = { t: tag, a, k: [], block: false };
    top().k.push(node);
    if (BLOCK.has(tag)) for (let k = open.length - 1; k >= 0 && !open[k].block; k--) open[k].block = true;
    if (VOID.has(tag)) continue;
    if (RAW.has(tag)) {
      const stop = new RegExp(`</${tag}(?=[\\s/>])`, 'gi');
      stop.lastIndex = i;
      const e = stop.exec(s);
      if (tag === 'title') node.k.push(entities(s.slice(i, e ? e.index : i)));
      if (!e) break;
      i = s.indexOf('>', e.index) + 1 || s.length;
      continue;
    }
    if (!(shut && (tag.includes('-') || tag === 'path')) && open.length < DEEP) open.push(node);
  }
  return root;
}

const each = (n, fn) => { for (const x of n.k) if (typeof x !== 'string' && fn(x) !== false) each(x, fn); };
const all = (n, test) => { const out = []; each(n, (x) => { if (test(x)) { out.push(x); return false; } }); return out; };
const words = (n) => { let s = ''; for (const x of n.k) s += typeof x === 'string' ? x : x.t === 'br' ? '\n' : words(x); return s; };
const HIDE = /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d])|font-size\s*:\s*0(?![.\d])/i;
const hidden = (n) => ('hidden' in n.a && n.a.hidden !== 'until-found') || n.a['aria-hidden'] === 'true' || HIDE.test(n.a.style || '');

function metaCharset(b) { return /<meta[^>]{0,200}?charset\s*=\s*["']?\s*([\w-]{2,40})/i.exec(b.subarray(0, 4096).toString('latin1'))?.[1] || ''; }

function html(source, fallback) {
  const root = tree(source);
  const page = all(root, (n) => n.t === 'body')[0] || root;
  let whole = 0, inMain = false;
  // Marks in front of every line, one more for each list or quote around it, and cells that reach over many rows.
  const fits = (t) => { if (t.length > source.length * 2 + 1e6) throw bad(HEAVY); return t; };
  const repeated = counter(4e6);
  const skip = (n, o) => NEVER.has(n.t) || hidden(n) || NOT_ROLE.has(n.a.role) || (n.t === 'button' && !o?.head)
    || (n.t === 'aside' && !inMain) || (n.t === 'header' && !inMain && !all(n, (x) => x.t === 'h1').length)
    || (JUNK.test((n.a.class || '') + ' ' + (n.a.id || '')) && n.t !== 'pre' && n.t !== 'code' && size(n) < whole * 0.3);
  const size = (n) => { let c = 0; for (const x of n.k) c += typeof x === 'string' ? x.trim().length : NEVER.has(x.t) || hidden(x) ? 0 : size(x); return c; };
  whole = size(page);
  // The part of the page that is about something, when the page says which part that is.
  const biggest = (list) => list.map((n) => [size(n), n]).sort((a, b) => b[0] - a[0])[0];
  let part = page;
  const main = biggest(all(page, (n) => (n.t === 'main' || n.a.role === 'main' || /^(mw-content-text|main-content)$/.test(n.a.id || '')) && !hidden(n)));
  if (main && (main[0] >= 200 || main[0] >= whole * 0.4)) { part = main[1]; inMain = true; }
  const articles = all(part, (n) => n.t === 'article' && !hidden(n));
  if (articles.length === 1 && size(articles[0]) >= size(part) * (inMain ? 0.6 : 0.4)) { part = articles[0]; inMain = true; }

  const tidy = (s) => swap(s, /[ \t\n\r\f\u00a0]+/g, ' ');
  const wrap = (s, mark) => { const [a, m, z] = parted(s); return m && !m.includes(mark) && !m.includes('\n') ? a + mark + m + mark + z : s; };
  const line = (n, o = {}) => {
    let out = '';
    for (const x of n.k) {
      if (typeof x === 'string') { out += esc(tidy(x)); continue; }
      if (x.t === 'br') { out += '\n'; continue; }
      if (skip(x, o)) continue;
      if (/^(code|kbd|samp|tt|var)$/.test(x.t) && !x.block) {
        const t = tidy(words(x)).trim();
        const mark = '`'.repeat(longest(t, /`+/g) + 1);
        if (t) out += mark.length > 1 ? `${mark} ${t} ${mark}` : mark + t + mark;
        continue;
      }
      const inner = line(x, o);
      if (x.t === 'sup') { const t = inner.trim(); out += /reference/.test(x.a.class || '') || !t ? '' : /^[\w+-]{1,6}$/.test(t) ? '^' + t : ` ${t}`; }
      else if ((x.t === 'strong' || x.t === 'b') && !o.head) out += wrap(inner, '**');
      else if ((x.t === 'em' || x.t === 'i') && !o.head) out += wrap(inner, '*');
      else if (x.t === 'a' && o.head && /^\W?$/.test(inner.trim())) continue; // the link sign beside a heading
      else out += BLOCK.has(x.t) ? ` ${inner} ` : inner;
    }
    return out;
  };
  const para = (s) => startEsc(s.split('\n').map((l) => l.replace(/ {2,}/g, ' ').trim()).filter(Boolean).join('\n'));
  const lang = (n) => {
    for (const x of [n, ...n.k.filter((k) => k.t === 'code')]) {
      const l = x.a['data-lang'] || x.a['data-language'] || /(?:^|\s)(?:language|lang|highlight-source|brush:)[-\s]?([\w+#-]+)/i.exec(x.a.class || '')?.[1];
      if (l && /^[\w+#-]{1,20}$/.test(l)) return l.toLowerCase() === 'lua' ? 'luau' : l.toLowerCase();
    }
    return '';
  };
  const preText = (n) => { let s = ''; for (const x of n.k) { if (typeof x === 'string') { s += x; continue; } if (x.t === 'br') { s += '\n'; continue; } if (NEVER.has(x.t) || x.t === 'button' || hidden(x) || (x !== n && JUNK.test(x.a.class || ''))) continue; const t = preText(x); s += BLOCK.has(x.t) && t && !t.endsWith('\n') ? t + '\n' : t; } return s; };
  const list = (n) => {
    let num = Math.max(0, parseInt(n.a.start, 10) || 1);
    return n.k.filter((x) => typeof x !== 'string' && !skip(x)).map((x) => {
      const inner = blocks(x.t === 'li' ? x : { ...x, k: [x] });
      if (!inner.length) return '';
      const mark = n.t === 'ol' ? `${num++}. ` : '- ', pad = ' '.repeat(mark.length);
      const text = inner.reduce((s, b, i) => s + (i ? (/^(- |\d+\. )/.test(b) ? '\n' : '\n\n') : '') + b, '');
      return mark + fits(text.split('\n').map((l, i) => (i && l ? pad + l : l)).join('\n'));
    }).filter(Boolean).join('\n');
  };
  const table = (n) => {
    const rows = [];
    const find = (x) => { for (const k of x.k) if (k.t === 'tr') rows.push(k); else if (/^(thead|tbody|tfoot)$/.test(k.t)) find(k); };
    find(n);
    const cells = rows.map((r) => r.k.filter((x) => (x.t === 'td' || x.t === 'th') && !(JUNK.test(x.a.class || '') && size(x) < 40)));
    const wide = cells.reduce((n, r) => Math.max(n, r.length), 0);
    const layout = wide < 2 || cells.flat().some((c) => all(c, (x) => /^(table|pre|h1|h2|h3)$/.test(x.t)).length);
    const cap = n.k.filter((x) => x.t === 'caption').map((x) => para(line(x))).filter(Boolean);
    if (layout) return [...cap, ...cells.flat().flatMap((c) => blocks(c))];
    const down = []; // cells that reach into the rows below
    const out = [];
    for (const r of cells) {
      const row = [];
      const fall = () => { while (down[row.length]?.left > 0) { const d = down[row.length]; d.left--; repeated(d.text.length + 1); row.push(d.text); } };
      for (const c of r) {
        fall();
        const text = cell(blocks(c).join('\n'));
        const span = Math.min(40, Math.max(1, parseInt(c.a.colspan, 10) || 1)), rowspan = Math.min(500, parseInt(c.a.rowspan, 10) || 1);
        repeated(span);
        for (let i = 0; i < span; i++) { if (rowspan > 1) down[row.length] = { left: rowspan - 1, text: i ? '' : text }; row.push(i ? '' : text); }
      }
      fall();
      if (row.some(Boolean)) out.push(row);
    }
    if (!out.length) return cap;
    return [...cap, grid(out, !!cells[0]?.length && cells[0].every((c) => c.t === 'th'))];
  };
  const linky = (n) => { const links = all(n, (x) => x.t === 'a'); return links.length >= 5 && links.reduce((s, x) => s + size(x), 0) > size(n) * 0.85; };
  const blocks = (n) => {
    const out = [];
    let run = [];
    const flush = () => { if (run.length) { const t = para(line({ k: run })); if (t) out.push(t); run = []; } };
    for (const x of n.k) {
      if (typeof x === 'string' || (!BLOCK.has(x.t) && !x.block)) { run.push(x); continue; }
      if (skip(x)) continue;
      flush();
      if (/^h[1-6]$/.test(x.t)) { const t = line(x, { head: true }).replace(/\s+/g, ' ').trim(); if (t) out.push('#'.repeat(+x.t[1]) + ' ' + t); }
      else if (x.t === 'pre') { const t = preText(x).replace(/^\n+/, '').trimEnd(); if (t) out.push(fenced(lang(x), t)); }
      else if (x.t === 'ul' || x.t === 'ol') { const t = !inMain && linky(x) ? '' : list(x); if (t) out.push(t); }
      else if (x.t === 'table') for (const t of table(x)) out.push(t);
      else if (x.t === 'blockquote') { const t = blocks(x).join('\n\n'); if (t) out.push(fits(t.split('\n').map((l) => ('> ' + l).trimEnd()).join('\n'))); }
      else if (x.t === 'hr') { if (out.length) out.push('---'); }
      else if (x.t === 'dt' || x.t === 'summary' || x.t === 'legend') { const t = para(line(x, { head: true })).replace(/\n/g, ' '); if (t) out.push(`**${t}**`); }
      else for (const t of blocks(x)) out.push(t);
    }
    flush();
    return out;
  };
  const h1 = all(part, (n) => n.t === 'h1')[0] || all(page, (n) => n.t === 'h1' && !hidden(n))[0];
  const meta = (k) => all(root, (n) => n.t === 'meta' && (n.a.property === k || n.a.name === k))[0]?.a.content;
  const title = flat(h1 ? line(h1, { head: true }).replace(/\\([*`\\])/g, '$1') : '') || flat(all(root, (n) => n.t === 'title').map((n) => n.k.join('')).join(' ')) || flat(meta('og:title') || '') || fallback;
  let text = blocks({ k: part === page || part === root ? part.k : [part] }).join('\n\n');
  while (/\n\n---$/.test(text)) text = text.slice(0, -5);
  text = clean(text).trim();
  const total = text.length;
  const scripts = /<script[\s>]/i.test(source);
  const shell = /<noscript|enable javascript|<div[^>]{0,200} id=["']?(root|app|__next|__nuxt)["']?[^>]{0,200}>\s*<\/div>/i.test(source);
  if (scripts && whole < 600 && total < (shell ? 250 : 40)) throw bad('This page is put together by scripts, so there is no text in it to read. Open it in your browser, copy the text and paste it here.');
  if (!total) throw bad('There is no readable text on this page.');
  return { title, text: cutTo(text, MAX.text), total, notes: [] };
}

/* ================================================================== Word (.docx) */

// The parts we ask for by name, out of a zip. Nothing is ever written to disk, so names in it can't point anywhere.
function unzip(b, wanted) {
  const broken = () => bad('This document is damaged, so Hive can\u2019t read it.');
  let end = -1;
  for (let i = b.length - 22; i >= 0 && i >= b.length - 65557; i--) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw broken();
  const n = b.readUInt16LE(end + 10);
  let p = b.readUInt32LE(end + 16), left = MAX.unpacked;
  if (n > MAX.zipFiles) throw bad(BOMB);
  const out = {};
  for (let i = 0; i < n; i++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw broken();
    const flags = b.readUInt16LE(p + 8), method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16), packed = b.readUInt32LE(p + 20), size = b.readUInt32LE(p + 24);
    const nameLen = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
    if (!wanted.test(name)) continue;
    if (Object.hasOwn(out, name) || at + 30 > b.length || b.readUInt32LE(at) !== 0x04034b50) throw broken();
    if (flags & 1) throw bad('This document has a password, so Hive can\u2019t read it.');
    const from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
    if (from + packed > b.length) throw broken();
    if (size > left) throw bad(BOMB);
    let data = b.subarray(from, from + packed);
    if (method === 8) {
      try { data = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, left) }); }
      catch (e) { throw e.code === 'ERR_BUFFER_TOO_LARGE' ? bad(BOMB) : broken(); }
    } else if (method !== 0) throw broken();
    if ((left -= data.length) < 0) throw bad(BOMB);
    if (zlib.crc32(data) !== crc) throw broken();
    out[name] = data;
  }
  return out;
}
// Walks through XML. Only the five plain entities and numbers are known, so nothing can grow or reach outside.
function xml(s, { open, close, text }) {
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw bad('This document has something in it that Word never writes, so Hive didn\u2019t open it.');
  for (let i = 0; i < s.length;) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) text?.(entities(s.slice(i, lt)));
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt); if (e < 0) break; i = e + 3; continue; }
    const gt = s.indexOf('>', lt);
    if (gt < 0) break;
    i = gt + 1;
    const c = s[lt + 1];
    if (c === '?' || c === '!') continue;
    if (c === '/') { close?.(s.slice(lt + 2, gt).trim()); continue; }
    const shut = s[gt - 1] === '/';
    const inner = s.slice(lt + 1, shut ? gt - 1 : gt);
    const cut = inner.search(/\s/);
    const name = cut < 0 ? inner : inner.slice(0, cut);
    open(name, cut < 0 ? '' : inner.slice(cut));
    if (shut) close?.(name);
  }
}
const attr = (raw, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(raw); return m ? entities(m[1] ?? m[2]) : undefined; };

function docx(b) {
  const files = unzip(b, /^(_rels\/\.rels|word\/(document|styles|numbering)\d*\.xml)$/);
  const first = (re) => Object.keys(files).filter((n) => re.test(n)).sort()[0];
  // Word on the web calls the text document2.xml. The document itself says which one it is.
  const said = /Target\s*=\s*["']\/?(word\/document\d*\.xml)["']/.exec(files['_rels/.rels'] || '')?.[1];
  const NEED = [Object.hasOwn(files, said || '') ? said : first(/document/), first(/styles/), first(/numbering/)];
  if (!NEED[0]) throw bad('This is not a Word document that Hive can read.');
  const text = (name) => {
    const s = new TextDecoder('utf-8').decode(files[name] || Buffer.alloc(0));
    const p = /xmlns:(\w+)\s*=\s*["']http:\/\/(?:schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main|purl\.oclc\.org\/ooxml\/wordprocessingml\/main)["']/.exec(s)?.[1];
    return p && p !== 'w' ? swap(s, new RegExp(`(</?|\\s)${p}:`, 'g'), '$1w:', '<') : s;
  };
  // Which styles are headings, by the name Word gives them in every language.
  const styles = new Map();
  const more = counter(2e6), letters = counter(MAX.file); // everything below that a document can add to
  let st = null;
  xml(text(NEED[1]), { open: (n, a) => {
    if (n === 'w:style') { more(20); styles.set(attr(a, 'w:styleId'), st = { level: 0, num: null }); }
    else if (!st) return;
    else if (n === 'w:name') { const m = /^heading ([1-6])$/i.exec(attr(a, 'w:val') || ''); if (m) st.level = +m[1]; else if (/^title$/i.test(attr(a, 'w:val') || '')) st.level = 1; }
    else if (n === 'w:numId') st.num = attr(a, 'w:val');
  }, close: (n) => { if (n === 'w:style') st = null; } });
  const abstract = new Map(), nums = new Map();
  let ab = null, num = '', lvl = 0;
  xml(text(NEED[2]), { open: (n, a) => {
    if (n === 'w:abstractNum' || n === 'w:num') more(20);
    if (n === 'w:abstractNum') abstract.set(attr(a, 'w:abstractNumId'), ab = {});
    else if (n === 'w:lvl') lvl = Math.min(8, Math.abs(parseInt(attr(a, 'w:ilvl'), 10)) || 0);
    else if (n === 'w:numFmt' && ab) ab[lvl] ??= attr(a, 'w:val');
    else if (n === 'w:num') { num = attr(a, 'w:numId'); ab = null; } else if (n === 'w:abstractNumId') nums.set(num, attr(a, 'w:val'));
  } });

  const out = [];
  const sinks = [out], paras = [], tables = [];
  const counts = new Map();
  let run = null, inText = false, skip = 0, changed = 0;
  const SKIP = set('mc:Fallback w:del w:moveFrom w:rPrChange w:pPrChange w:tblPrChange w:tcPrChange w:trPrChange w:sectPrChange');
  const on = (a) => !/^(0|false|off|none)$/.test(attr(a, 'w:val') ?? '1');
  const finish = (p) => {
    const level = p.level ?? styles.get(p.style)?.level ?? 0;
    let s = '';
    for (let i = 0; i < p.parts.length; i++) {
      const x = p.parts[i];
      while (p.parts[i + 1] && p.parts[i + 1].b === x.b && p.parts[i + 1].i === x.i) x.s += p.parts[++i].s;
      const [a, m, z] = parted(x.s);
      const mark = level || m.includes('\n') ? '' : (x.b ? '**' : '') + (x.i ? '*' : '');
      s += m ? a + mark + esc(m) + [...mark].reverse().join('') + z : x.s;
    }
    s = s.split('\n').map((l) => swap(l, /[ \t\u00a0]+/g, ' ').trim()).join('\n').trim();
    if (!s) return null;
    if (level) return { s: '#'.repeat(level) + ' ' + s.replace(/\n+/g, ' ') };
    const id = p.num ?? styles.get(p.style)?.num;
    if (id && id !== '0') {
      const deep = Math.min(8, p.deep || 0), fmt = abstract.get(nums.get(id))?.[deep] || 'bullet';
      const key = id + ':' + deep;
      for (const k of counts.keys()) if (k.startsWith(id + ':') && +k.split(':')[1] > deep) counts.delete(k);
      counts.set(key, (counts.get(key) || 0) + 1);
      return { s: '   '.repeat(deep) + (/^(bullet|none)$/.test(fmt) ? '- ' : `${counts.get(key)}. `) + s.replace(/\n+/g, ' '), item: true };
    }
    return { s: startEsc(s) };
  };
  xml(text(NEED[0]), {
    open: (n, a) => {
      if (skip || SKIP.has(n)) { skip++; if (n === 'w:del') changed++; return; }
      const p = paras[paras.length - 1], t = tables[tables.length - 1];
      if (/^w:(p|tbl|tr|tc|tab|br|noBreakHyphen)$/.test(n)) more();
      if (n === 'w:p') paras.push({ parts: [], style: '', num: null });
      else if (n === 'w:tbl') tables.push({ rows: [] });
      else if (n === 'w:tr' && t) t.rows.push([]);
      else if (n === 'w:tc' && t) { t.span = 1; sinks.push([]); }
      else if (n === 'w:gridSpan' && t) { t.span = Math.min(40, +attr(a, 'w:val') || 1); more(t.span); }
      else if (!p) return;
      else if (n === 'w:pStyle') p.style = attr(a, 'w:val');
      else if (n === 'w:outlineLvl') { const l = +attr(a, 'w:val'); if (l < 6) p.level = l + 1; }
      else if (n === 'w:numId') p.num = attr(a, 'w:val');
      else if (n === 'w:ilvl') p.deep = +attr(a, 'w:val') || 0;
      else if (n === 'w:r') run = { b: false, i: false, off: false };
      else if (!run) return;
      else if (n === 'w:b') run.b = on(a);
      else if (n === 'w:i') run.i = on(a);
      else if (n === 'w:vanish') run.off = on(a);
      else if (n === 'w:t') inText = true;
      else if (run.off) return;
      else if (n === 'w:tab') p.parts.push({ s: '\t', b: run.b, i: run.i });
      else if (n === 'w:br' && !/page|column/.test(attr(a, 'w:type') || '')) p.parts.push({ s: '\n', b: run.b, i: run.i });
      else if (n === 'w:noBreakHyphen') p.parts.push({ s: '-', b: run.b, i: run.i });
    },
    close: (n) => {
      if (skip) { skip--; return; }
      if (n === 'w:t') inText = false;
      else if (n === 'w:r') run = null;
      else if (n === 'w:p') { const p = paras.pop(), done = p && finish(p); if (done) sinks[sinks.length - 1].push(done); }
      else if (n === 'w:tc' && sinks.length > 1) {
        const inside = sinks.pop(), t = tables[tables.length - 1], row = t?.rows[t.rows.length - 1];
        if (row) { row.push(inside); for (let i = 1; i < t.span; i++) row.push([]); }
      } else if (n === 'w:tbl' && tables.length) {
        const rows = tables.pop().rows.filter((r) => r.some((c) => c.length)), sink = sinks[sinks.length - 1];
        if (!rows.length) return;
        if (rows.every((r) => r.length < 2)) for (const x of rows.flat(2)) sink.push(x); // a box around text
        else if (tables.length) for (const r of rows) sink.push({ s: r.map((c) => c.map((x) => x.s).join(' ')).join(', ') });
        else sink.push({ s: grid(rows.map((r) => r.map((c) => cell(c.map((x) => x.s).join('\n')))), true) });
      }
    },
    text: (s) => { const p = paras[paras.length - 1]; if (inText && !skip && p && run && !run.off) more(), letters(s.length), p.parts.push({ s, b: run.b, i: run.i }); },
  });
  const full = clean(out.reduce((s, x, i) => s + (i ? (x.item && out[i - 1].item ? '\n' : '\n\n') : '') + x.s, '')).trim();
  if (!full) throw bad('There is no readable text in this document.');
  return { text: cutTo(full, MAX.text), total: full.length, notes: changed ? ['Text that was struck out with Track changes is left out.'] : [] };
}

/* ================================================================== PDF
   Reads the text that a PDF carries, in the order it was written. Letters without a known meaning are counted, never guessed. */

class Ref { constructor(n) { this.n = n; } }
class Name { constructor(s) { this.s = s; } }
class Op { constructor(s) { this.s = s; } }
class Stream { constructor(dict, data) { this.dict = dict; this.data = data; } }
const SPACE = new Uint8Array(256), STOP = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = STOP[c] = 1;
for (const c of '()<>[]{}/%') STOP[c.charCodeAt(0)] = 1;
const LONG = 1000; // a name, number or command is never longer, and a list or dictionary never holds more than MANY
const MANY = 200000;
const HEXV = (c) => (c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1);

function hexed(b, i, end) {
  const out = Buffer.allocUnsafe(((end - i) >> 1) + 1);
  let n = 0, half = -1;
  for (; i < end; i++) { const v = HEXV(b[i]); if (v < 0) continue; if (half < 0) half = v; else { out[n++] = half * 16 + v; half = -1; } }
  if (half >= 0) out[n++] = half * 16;
  return out.subarray(0, n);
}
class Lex {
  constructor(b, at = 0, refs = true) { this.b = b; this.i = at; this.refs = refs; this.items = 0; }
  raw() { // one token, or null at the end
    const { b } = this;
    let { i } = this;
    for (;;) {
      while (i < b.length && SPACE[b[i]]) i++;
      if (b[i] !== 37) break;
      while (i < b.length && b[i] !== 10 && b[i] !== 13) i++;
    }
    if (i >= b.length) { this.i = i; return null; }
    const c = b[i];
    if (c === 47) {
      let j = ++i;
      while (j < b.length && !STOP[b[j]]) j++;
      this.i = j;
      const s = b.latin1Slice(i, Math.min(j, i + LONG));
      return new Name(s.includes('#') ? s.replace(/#([\da-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))) : s);
    }
    if (c === 40) return this.string(i + 1);
    if (c === 60 && b[i + 1] !== 60) {
      const at = b.indexOf(62, i + 1), end = at < 0 ? b.length : at;
      this.i = end + 1;
      return hexed(b, i + 1, end);
    }
    if ((c === 60 || c === 62) && b[i + 1] === c) { this.i = i + 2; return new Op(c === 60 ? '<<' : '>>'); }
    if (STOP[c]) { this.i = i + 1; return new Op(String.fromCharCode(c)); }
    let j = i + 1;
    while (j < b.length && !STOP[b[j]]) j++;
    this.i = j;
    const s = b.latin1Slice(i, Math.min(j, i + LONG));
    if ((c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46) { const v = Number(s); if (!Number.isNaN(v)) return v; const near = parseFloat(s.replace(/^-+/, '-')); return Number.isNaN(near) ? 0 : near; }
    return new Op(s);
  }
  string(i) {
    const { b } = this;
    let end = i, n = 0;
    for (let deep = 1; end < b.length; end++) { const c = b[end]; if (c === 92) end++; else if (c === 40) deep++; else if (c === 41 && !--deep) break; }
    end = Math.min(end, b.length);
    const out = Buffer.allocUnsafe(end - i); // what is written is never longer than how it is written
    for (; i < end; i++) {
      let c = b[i];
      if (c === 92) {
        c = b[++i];
        if (c >= 48 && c <= 55) { let v = c - 48; for (let k = 0; k < 2 && b[i + 1] >= 48 && b[i + 1] <= 55; k++) v = v * 8 + b[++i] - 48; out[n++] = v & 255; continue; }
        if (c === 13) { if (b[i + 1] === 10) i++; continue; }
        if (c === 10) continue;
        if (i < end) out[n++] = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[c] ?? c;
        continue;
      }
      out[n++] = c;
    }
    this.i = end + 1;
    return out.subarray(0, n);
  }
  value(t = this.raw(), deep = 0) {
    if (deep > 60) throw new Error('deep');
    if (typeof t === 'number' && this.refs && Number.isInteger(t) && t >= 0) {
      const at = this.i, g = this.b[at] === 32 ? this.raw() : null;
      if (typeof g === 'number' && this.raw()?.s === 'R') return new Ref(t);
      this.i = at;
      return t;
    }
    if (!(t instanceof Op)) return t;
    if (t.s === '[') { const out = []; for (;;) { const x = this.raw(); if (x === null || (x instanceof Op && x.s === ']')) return out; if (x instanceof Op && x.s === '>>') continue; if (++this.items > MANY * 5) throw bad(HEAVY); out.push(this.value(x, deep + 1)); } }
    if (t.s === '<<') {
      const d = Object.create(null);
      for (let n = 0; ; n++) {
        if (n > MANY || ++this.items > MANY * 5) throw bad(HEAVY);
        const k = this.raw();
        if (k === null || (k instanceof Op && k.s === '>>')) return d;
        if (!(k instanceof Name)) continue;
        const v = this.raw();
        if (v instanceof Op && v.s === '>>') return d;
        d[k.s] = this.value(v, deep + 1);
      }
    }
    return t.s === 'true' ? true : t.s === 'false' ? false : t.s === 'null' ? undefined : t;
  }
}

class Pdf {
  constructor(b) {
    this.b = b; this.objs = new Map(); this.left = 200e6; this.fonts = new Map();
    this.root = null; this.locked = false; this.more = counter(MANY * 2.5); this.held = counter(MANY * 20);
    const s = b.latin1Slice(0);
    const re = /(\d{1,10})[ \t\r\n\0\f]+\d{1,5}[ \t\r\n\0\f]+obj|\btrailer\b/g;
    const packs = [];
    for (let m; (m = re.exec(s));) {
      const lex = new Lex(b, re.lastIndex);
      let v;
      this.more();
      try { v = lex.value(); } catch (e) { if (e instanceof S.Fail) throw e; continue; }
      this.held(lex.items);
      if (!m[1]) { this.trailer(v); re.lastIndex = Math.max(re.lastIndex, lex.i); continue; }
      const at = lex.i;
      if (v && typeof v === 'object' && !Array.isArray(v) && lex.raw()?.s === 'stream') {
        let from = lex.i;
        if (b[from] === 13) from++;
        if (b[from] === 10) from++;
        const len = this.get(v.Length);
        let end = Number.isInteger(len) && len >= 0 && /^\s{0,4}endstream/.test(s.slice(from + len, from + len + 14)) ? from + len : s.indexOf('endstream', from);
        if (end < 0) end = b.length;
        v = new Stream(v, b.subarray(from, end));
        re.lastIndex = end;
        const type = this.name(v.dict.Type);
        if (type === 'ObjStm') packs.push([v, m.index]);
        if (type === 'XRef') this.trailer(v.dict);
      } else re.lastIndex = Math.max(re.lastIndex, at);
      this.objs.set(+m[1], { v, at: m.index }); // a later one replaces an older one
    }
    if (this.locked) return;
    for (const [st, at] of packs) {
      try {
        const d = this.data(st), lex = new Lex(d), n = Math.min(this.get(st.dict.N) || 0, 100000), first = this.get(st.dict.First) || 0, where = [];
        for (let i = 0; i < n; i++) where.push([lex.raw(), lex.raw()]);
        for (const [num, off] of where) {
          if (!Number.isInteger(num) || this.objs.get(num)?.at > at) continue;
          const one = new Lex(d, first + off), v = one.value();
          this.more(); this.held(one.items);
          this.objs.set(num, { v, at });
        }
      } catch (e) { if (e instanceof S.Fail) throw e; }
    }
  }
  trailer(d) { if (!d || typeof d !== 'object') return; if (d.Encrypt) this.locked = true; if (d.Root) this.root = d.Root; }
  get(v) { for (let i = 0; v instanceof Ref && i < 20; i++) v = this.objs.get(v.n)?.v; return v instanceof Ref ? undefined : v; }
  dict(v) { v = this.get(v); return v instanceof Stream ? v.dict : v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Name) && !(v instanceof Op) && !Buffer.isBuffer(v) ? v : null; }
  name(v) { v = this.get(v); return v instanceof Name ? v.s : ''; }
  nums(v) { v = this.get(v); return Array.isArray(v) ? v.map((x) => +this.get(x) || 0) : []; }
  data(st) { // the bytes of a stream, or null when it is a picture
    let d = st.data;
    const list = (v) => { v = this.get(v); return Array.isArray(v) ? v.map((x) => this.get(x)) : v === undefined ? [] : [v]; };
    const filters = list(st.dict.Filter ?? st.dict.F), parms = list(st.dict.DecodeParms ?? st.dict.DP);
    if (!filters.length && (this.left -= d.length) <= 0) throw bad(BOMB);
    for (const [i, f] of filters.entries()) {
      const p = this.dict(parms[i]) || {}, n = this.name(f);
      const most = Math.max(1, Math.min(this.left, 60e6));
      if (n === 'FlateDecode' || n === 'Fl') {
        try { d = zlib.inflateSync(d, { maxOutputLength: most, finishFlush: zlib.constants.Z_SYNC_FLUSH }); }
        catch (e) { if (e.code === 'ERR_BUFFER_TOO_LARGE') throw bad(BOMB); try { d = zlib.inflateRawSync(d.subarray(2), { maxOutputLength: most, finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return Buffer.alloc(0); } }
      } else if (n === 'LZWDecode' || n === 'LZW') d = lzw(d, this.get(p.EarlyChange) ?? 1, most);
      else if (n === 'ASCII85Decode' || n === 'A85') d = ascii85(d, most);
      else if (n === 'ASCIIHexDecode' || n === 'AHx') { const end = d.indexOf(62); d = hexed(d, 0, end < 0 ? d.length : end); }
      else if (n === 'RunLengthDecode' || n === 'RL') d = runLength(d, most);
      else return null;
      if ((this.left -= d.length) <= 0) throw bad(BOMB);
      if (this.get(p.Predictor) > 1) d = unpredict(d, this.get(p.Predictor), this.get(p.Colors) || 1, this.get(p.BitsPerComponent) || 8, this.get(p.Columns) || 1);
      if (d.length > 60e6) throw bad(BOMB);
    }
    return d;
  }
  pages() {
    const out = [], seen = new Set();
    let root = this.dict(this.root);
    if (!root?.Pages) root = [...this.objs.values()].map((o) => this.dict(o.v)).filter((d) => d && this.name(d.Type) === 'Catalog').pop();
    const go = (ref, res, deep) => {
      if (deep > 60 || out.length >= 10000 || (ref instanceof Ref && seen.has(ref.n))) return;
      if (ref instanceof Ref) seen.add(ref.n);
      const d = this.dict(ref);
      if (!d) return;
      const r = d.Resources ?? res, kids = this.get(d.Kids);
      if (Array.isArray(kids)) { for (const k of kids) go(k, r, deep + 1); } else out.push({ d, res: r });
    };
    if (root) go(root.Pages, null, 0);
    return out;
  }
}
function lzw(b, early, most) {
  const out = new Bytes(most), from = new Uint32Array(4097), long = new Uint32Array(4097); // each code is a piece of what was written before
  let bits = 0, have = 0, width = 9, next = 258, at = -1, last = 0;
  for (const c of b) {
    bits = ((bits << 8) | c) & 0xffffff; have += 8;
    if (have < width) continue;
    have -= width;
    const code = (bits >> have) & ((1 << width) - 1);
    if (code === 256) { next = 258; width = 9; at = -1; continue; }
    if (code === 257 || code > next || (code === next && at < 0)) break;
    const n = code < 256 ? 1 : code === next ? last + 1 : long[code], start = out.n;
    out.room(n);
    if (code < 256) out.b[out.n++] = code;
    else for (let k = 0, f = code === next ? at : from[code]; k < n; k++) out.b[out.n++] = out.b[f + k]; // byte by byte: a piece may reach into itself
    if (at >= 0 && next < 4096) { from[next] = at; long[next++] = last + 1; }
    at = start; last = n;
    width = next + early >= 2048 ? 12 : next + early >= 1024 ? 11 : next + early >= 512 ? 10 : 9;
  }
  return out.done();
}
function ascii85(b, most) {
  const out = new Bytes(most);
  let v = 0, n = 0;
  const put = (k) => { out.room(4); out.b.writeUInt32BE(v % 0x100000000, out.n); out.n += k; v = n = 0; };
  for (const c of b) {
    if (c === 126) break;
    if (c === 122 && !n) { put(4); continue; }
    if (c < 33 || c > 117) continue;
    v = v * 85 + c - 33;
    if (++n === 5) put(4);
  }
  if (n > 1) { const k = n - 1; for (; n < 5; n++) v = v * 85 + 84; put(k); }
  return out.done();
}
function runLength(b, most) {
  const out = new Bytes(most);
  for (let i = 0; i < b.length && b[i] !== 128;) {
    const n = b[i++];
    if (n < 128) { const part = b.subarray(i, i + n + 1); out.room(part.length); part.copy(out.b, out.n); out.n += part.length; i += n + 1; }
    else { out.room(257 - n); out.b.fill(b[i++] || 0, out.n, out.n += 257 - n); }
  }
  return out.done();
}
function unpredict(b, how, colors, depth, cols) {
  const step = Math.max(1, (colors * depth) >> 3), row = Math.ceil((colors * depth * cols) / 8);
  if (!(row > 0 && row < 1e6)) return b;
  if (how === 2) { const d = Buffer.from(b); if (depth === 8) for (let i = 0; i < d.length; i++) if (i % row >= step) d[i] = (d[i] + d[i - step]) & 255; return d; }
  const rows = Math.ceil(b.length / (row + 1)), out = Buffer.alloc(rows * row);
  for (let y = 0; y < rows; y++) {
    const kind = b[y * (row + 1)], from = y * (row + 1) + 1, to = y * row;
    for (let x = 0; x < row && from + x < b.length; x++) {
      const a = x >= step ? out[to + x - step] : 0, up = y ? out[to + x - row] : 0, c = x >= step && y ? out[to + x - row - step] : 0;
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      const add = kind === 1 ? a : kind === 2 ? up : kind === 3 ? (a + up) >> 1 : kind === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? up : c) : 0;
      out[to + x] = (b[from + x] + add) & 255;
    }
  }
  return out;
}

/* ---------- letters ---------- */
const GLYPH = new Map();
'space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at'.split(' ').forEach((n, i) => GLYPH.set(n, String.fromCharCode(32 + i)));
for (let c = 65; c < 91; c++) { GLYPH.set(String.fromCharCode(c), String.fromCharCode(c)); GLYPH.set(String.fromCharCode(c + 32), String.fromCharCode(c + 32)); }
for (const [n, c] of Object.entries({ bracketleft: '[', backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_', grave: '`', braceleft: '{', bar: '|', braceright: '}', asciitilde: '~', exclamdown: '\u00a1', cent: '\u00a2', sterling: '\u00a3', currency: '\u00a4', yen: '\u00a5', brokenbar: '\u00a6', section: '\u00a7', dieresis: '\u00a8', copyright: '\u00a9', ordfeminine: '\u00aa', guillemotleft: '\u00ab', guillemetleft: '\u00ab', logicalnot: '\u00ac', registered: '\u00ae', macron: '\u00af', degree: '\u00b0', plusminus: '\u00b1', twosuperior: '\u00b2', threesuperior: '\u00b3', onesuperior: '\u00b9', acute: '\u00b4', mu: '\u00b5', paragraph: '\u00b6', periodcentered: '\u00b7', middot: '\u00b7', cedilla: '\u00b8', ordmasculine: '\u00ba', guillemotright: '\u00bb', guillemetright: '\u00bb', onequarter: '\u00bc', onehalf: '\u00bd', threequarters: '\u00be', questiondown: '\u00bf', AE: '\u00c6', ae: '\u00e6', Oslash: '\u00d8', oslash: '\u00f8', OE: '\u0152', oe: '\u0153', Eth: '\u00d0', eth: '\u00f0', Thorn: '\u00de', thorn: '\u00fe', germandbls: '\u00df', multiply: '\u00d7', divide: '\u00f7', Lslash: '\u0141', lslash: '\u0142', Dcroat: '\u0110', dcroat: '\u0111', dotlessi: '\u0131', dotlessj: '\u0237', florin: '\u0192', circumflex: '\u02c6', caron: '\u02c7', breve: '\u02d8', dotaccent: '\u02d9', ring: '\u02da', ogonek: '\u02db', tilde: '\u02dc', hungarumlaut: '\u02dd', endash: '\u2013', emdash: '\u2014', quoteleft: '\u2018', quoteright: '\u2019', quotesinglbase: '\u201a', quotedblleft: '\u201c', quotedblright: '\u201d', quotedblbase: '\u201e', dagger: '\u2020', daggerdbl: '\u2021', bullet: '\u2022', ellipsis: '\u2026', perthousand: '\u2030', guilsinglleft: '\u2039', guilsinglright: '\u203a', fraction: '\u2044', Euro: '\u20ac', euro: '\u20ac', trademark: '\u2122', minus: '\u2212', ff: 'ff', fi: 'fi', fl: 'fl', ffi: 'ffi', ffl: 'ffl', st: 'st', nbspace: ' ', nonbreakingspace: ' ', sfthyphen: '\u00ad', hyphenminus: '-', arrowleft: '\u2190', arrowup: '\u2191', arrowright: '\u2192', arrowdown: '\u2193', arrowboth: '\u2194', arrowdblright: '\u21d2', asteriskmath: '*', lessequal: '\u2264', greaterequal: '\u2265', notequal: '\u2260', approxequal: '\u2248', infinity: '\u221e', summation: '\u2211', product: '\u220f', radical: '\u221a', partialdiff: '\u2202', integral: '\u222b', Omega: '\u03a9', Delta: '\u0394', element: '\u2208', similar: '\u223c', equivalence: '\u2261', bracketleftbig: '[', bracketrightbig: ']', parenleftbig: '(', parenrightbig: ')', epsilon1: '\u03b5', phi1: '\u03c6', theta1: '\u03d1', visiblespace: ' ', square: '\u25a1', filledbox: '\u25a0', H18533: '\u25a0', checkmark: '\u2713', openbullet: '\u25e6', prime: '\u2032', lozenge: '\u25ca', Zcaron: '\u017d', zcaron: '\u017e' })) GLYPH.set(n, c);
const ACCENT = { grave: '\u0300', acute: '\u0301', circumflex: '\u0302', tilde: '\u0303', macron: '\u0304', breve: '\u0306', dotaccent: '\u0307', dieresis: '\u0308', ring: '\u030a', hungarumlaut: '\u030b', caron: '\u030c', commaaccent: '\u0327', cedilla: '\u0327', ogonek: '\u0328' };
function glyph(name) {
  if (name.length > 200) return '';
  const had = GLYPH.get(name);
  if (had !== undefined) return had;
  const base = name.split('.')[0];
  if (!base) return '';
  let m, out = '';
  if (base !== name || base.includes('_')) { for (const p of base.split('_')) { const c = glyph(p); if (!c) return ''; out += c; } return out; }
  if ((m = /^uni((?:[\dA-F]{4})+)$/.exec(base))) return m[1].match(/.{4}/g).map((x) => String.fromCharCode(parseInt(x, 16))).join('').toWellFormed();
  if ((m = /^u([\dA-F]{4,6})$/.exec(base))) return letter(parseInt(m[1], 16));
  if ((m = /^([A-Za-z])([a-z]{4,12})$/.exec(base)) && ACCENT[m[2]]) { const c = (m[1] + ACCENT[m[2]]).normalize('NFC'); if (c.length === 1) return c; }
  return /^[A-Z]?[a-z]{2,9}$/.test(base) ? (/^[\u0370-\u03ff]$/.test(NAMED.get(base) || '') ? NAMED.get(base) : '') : '';
}
const eight = (name) => { const d = new TextDecoder(name); return Array.from({ length: 256 }, (_, i) => (i < 32 ? '' : d.decode(Uint8Array.of(i)))); };
const ENC = { WinAnsiEncoding: eight('windows-1252'), MacRomanEncoding: eight('macintosh'), StandardEncoding: Array.from({ length: 256 }, (_, i) => (i === 39 ? '\u2019' : i === 96 ? '\u2018' : i > 31 && i < 127 ? String.fromCharCode(i) : '')) };
{
  const put = (from, names) => names.split(' ').forEach((n, i) => { if (n !== '-') ENC.StandardEncoding[from + i] = GLYPH.get(n); });
  put(0xa1, 'exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft guilsinglright fi fl');
  put(0xb1, 'endash dagger daggerdbl periodcentered - paragraph bullet quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand - questiondown');
  put(0xc1, 'grave acute circumflex tilde macron breve dotaccent dieresis - ring cedilla - hungarumlaut ogonek caron emdash');
  put(0xe1, 'AE - ordfeminine - - - - Lslash Oslash OE ordmasculine - - - - - ae - - - dotlessi - - lslash oslash oe germandbls');
}
// Symbol, the font behind most bullets and signs such as <= and Omega, has letters of its own. So have the bullets of Wingdings.
const SYMBOL = Array(256).fill('');
[...' !\u2200#\u2203%&\u220b()\u2217+,\u2212./0123456789:;<=>?\u2245\u0391\u0392\u03a7\u0394\u0395\u03a6\u0393\u0397\u0399\u03d1\u039a\u039b\u039c\u039d\u039f\u03a0\u0398\u03a1\u03a3\u03a4\u03a5\u03c2\u03a9\u039e\u03a8\u0396[\u2234]\u22a5_\u203e\u03b1\u03b2\u03c7\u03b4\u03b5\u03c6\u03b3\u03b7\u03b9\u03d5\u03ba\u03bb\u03bc\u03bd\u03bf\u03c0\u03b8\u03c1\u03c3\u03c4\u03c5\u03d6\u03c9\u03be\u03c8\u03b6{|}\u223c'].forEach((c, i) => { SYMBOL[32 + i] = c; });
[...'\u20ac\u03d2\u2032\u2264\u2044\u221e\u0192\u2663\u2666\u2665\u2660\u2194\u2190\u2191\u2192\u2193\u00b0\u00b1\u2033\u2265\u00d7\u221d\u2202\u2022\u00f7\u2260\u2261\u2248\u2026|\u2014\u21b5\u2135\u2111\u211c\u2118\u2297\u2295\u2205\u2229\u222a\u2283\u2287\u2284\u2282\u2286\u2208\u2209\u2220\u2207\u00ae\u00a9\u2122\u220f\u221a\u22c5\u00ac\u2227\u2228\u21d4\u21d0\u21d1\u21d2\u21d3\u25ca'].forEach((c, i) => { SYMBOL[160 + i] = c; });
const DINGS = Array(256).fill('');
for (const c of [108, 110, 113, 118, 158, 159, 164, 167, 168, 216, 224, 252]) DINGS[c] = '\u2022';
DINGS[32] = ' ';
// Widths of Helvetica from space to ~, for files that count on the reader knowing them.
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const UTF16 = new TextDecoder('utf-16be');
const wide = (b) => UTF16.decode(b);
const codeOf = (b) => { let v = 0; for (const c of b) v = v * 256 + c; return v; };

// A CMap: which bytes make one letter, and which letter that is.
function cmap(b) {
  const map = new Map(), spaces = [], cids = [];
  const lex = new Lex(b, 0, false);
  let made = 0;
  const full = () => made >= 300000, put = (k, v) => { made++; map.set(k, v); };
  const sign = (x) => wide(x.subarray(0, 512)); // the most that one sign may stand for
  let args = [];
  for (let t; (t = lex.value()) !== null && !full();) {
    if (!(t instanceof Op)) { if (args.length < 60000) args.push(t); continue; }
    lex.items = 0;
    if (/^begin/.test(t.s)) args = [];
    else if (t.s === 'endcodespacerange') { for (let i = 0; i + 1 < args.length; i += 2) if (Buffer.isBuffer(args[i]) && spaces.length < 1000) spaces.push([args[i].length, codeOf(args[i]), codeOf(args[i + 1])]); }
    else if (t.s === 'endbfchar') { for (let i = 0; i + 1 < args.length; i += 2) if (Buffer.isBuffer(args[i])) put(args[i].length * 0x1000000 + codeOf(args[i]), Buffer.isBuffer(args[i + 1]) ? sign(args[i + 1]) : args[i + 1] instanceof Name ? glyph(args[i + 1].s) : ''); }
    else if (t.s === 'endbfrange') {
      for (let i = 0; i + 2 < args.length && !full(); i += 3) {
        const [from, to, what] = [args[i], args[i + 1], args[i + 2]];
        if (!Buffer.isBuffer(from) || !Buffer.isBuffer(to)) continue;
        const a = codeOf(from), n = Math.min(codeOf(to) - a, 65535), key = from.length * 0x1000000 + a;
        if (Array.isArray(what)) what.slice(0, n + 1).forEach((x, k) => { if (Buffer.isBuffer(x) && !full()) put(key + k, sign(x)); });
        else if (Buffer.isBuffer(what) && what.length) { const s = sign(what), head = s.slice(0, -1), last = s.charCodeAt(s.length - 1); for (let k = 0; k <= n && !full(); k++) put(key + k, head + String.fromCharCode(last + k)); }
      }
    } else if (cids.length > MANY) break;
    else if (t.s === 'endcidrange') { for (let i = 0; i + 2 < args.length; i += 3) if (Buffer.isBuffer(args[i])) cids.push([args[i].length, codeOf(args[i]), codeOf(args[i + 1]), args[i + 2]]); }
    else if (t.s === 'endcidchar') { for (let i = 0; i + 1 < args.length; i += 2) if (Buffer.isBuffer(args[i])) cids.push([args[i].length, codeOf(args[i]), codeOf(args[i]), args[i + 1]]); }
    args = [];
  }
  return { map, spaces, cids };
}

function font(pdf, ref) {
  const key = ref instanceof Ref ? ref.n : ref;
  if (pdf.fonts.has(key)) return pdf.fonts.get(key);
  const d = pdf.dict(ref) || {};
  const kind = pdf.name(d.Subtype), base = pdf.name(d.BaseFont);
  let uni = null;
  const tu = pdf.get(d.ToUnicode);
  if (tu instanceof Stream) { try { uni = cmap(pdf.data(tu) || Buffer.alloc(0)); } catch (e) { if (e instanceof S.Fail) throw e; } }
  const out = { mono: /mono|courier|consol|menlo|typewriter|cmtt|code/i.test(base), bold: /bold|black|heavy|semib|cmbx/i.test(base) };
  const signs = /symbol/i.test(base) ? SYMBOL : /wingding/i.test(base) ? DINGS : null;
  const good = (s) => (!s || /^[\0\ufffd]+$/.test(s) ? '' : signs && s.length === 1 && s >= '\uf000' && s <= '\uf0ff' ? signs[s.charCodeAt(0) & 255] : /[\ue000-\uf8ff]/.test(s) ? '' : s.replace(/\u00ad/g, '-')); // fonts often call the plain hyphen a soft one
  const known = (len, code) => good(uni?.map.get(len * 0x1000000 + code));
  if (kind === 'Type0') {
    const low = pdf.dict(pdf.get(d.DescendantFonts)?.[0]) || {}, enc = pdf.get(d.Encoding), encName = enc instanceof Name ? enc.s : '';
    let own = null;
    if (enc instanceof Stream) { try { own = cmap(pdf.data(enc) || Buffer.alloc(0)); } catch (e) { if (e instanceof S.Fail) throw e; } }
    const W = new Map(), full = () => W.size >= MANY, dw = pdf.get(low.DW) ?? 1000, w = pdf.get(low.W);
    if (Array.isArray(w)) for (let i = 0; i < w.length && !full();) {
      const a = pdf.get(w[i]), next = pdf.get(w[i + 1]);
      if (Array.isArray(next)) { for (let k = 0; k < next.length && !full(); k++) W.set(a + k, +pdf.get(next[k]) || 0); i += 2; } else { const v = +pdf.get(w[i + 2]) || 0; for (let c = a; c <= Math.min(next, a + 65535) && !full(); c++) W.set(c, v); i += 3; }
    }
    const utf = /UCS2|UTF16/.test(encName), spaces = own?.spaces.length ? own.spaces : /^Identity/.test(encName) || utf ? [] : uni?.spaces || [];
    out.read = (b) => {
      const got = [];
      for (let i = 0; i < b.length;) {
        let len = 2;
        for (let n = 1; n <= 4 && spaces.length; n++) { const c = codeOf(b.subarray(i, i + n)); if (spaces.some(([l, a, z]) => l === n && c >= a && c <= z)) { len = n; break; } }
        const code = codeOf(b.subarray(i, i + len));
        i += len;
        const cid = own?.cids.length ? (() => { const r = own.cids.find(([l, a, z]) => l === len && code >= a && code <= z); return r ? r[3] + code - r[1] : 0; })() : code;
        got.push([known(len, code) || (uni && known(len === 2 ? 1 : 2, code)) || (utf ? good(String.fromCharCode(code)) : ''), (W.get(cid) ?? dw) / 1000, len === 1 && code === 32]);
      }
      return got;
    };
  } else {
    const desc = pdf.dict(d.FontDescriptor), enc = pdf.get(d.Encoding), encDict = pdf.dict(d.Encoding);
    const baseName = enc instanceof Name ? enc.s : encDict ? pdf.name(encDict.BaseEncoding) : '';
    const embedded = desc && (desc.FontFile || desc.FontFile2 || desc.FontFile3);
    let letters = ENC[baseName];
    // Without a named encoding, an embedded font may use its own. Then only what the font itself says counts.
    if (!letters && signs && kind !== 'Type3') letters = signs;
    if (!letters && kind !== 'Type3' && !/dingbat|webding/i.test(base) && !(embedded && ((pdf.get(desc.Flags) || 0) & 4))) letters = ENC.StandardEncoding;
    letters = [...(letters || Array(256).fill(''))];
    if (!ENC[baseName] && desc?.FontFile) {
      const f = pdf.get(desc.FontFile);
      const head = f instanceof Stream ? (pdf.data(f) || Buffer.alloc(0)).latin1Slice(0, 20000) : '';
      for (const m of head.matchAll(/dup\s+(\d{1,3})\s*\/([\w.]+)\s+put/g)) if (+m[1] < 256) letters[+m[1]] = glyph(m[2]);
    }
    const diff = encDict && pdf.get(encDict.Differences);
    if (Array.isArray(diff)) { let c = 0; for (const x of diff.map((y) => pdf.get(y))) if (typeof x === 'number') c = x; else if (x instanceof Name) { if (c < 256) letters[c] = kind === 'Type3' && x.s.length < 4 && !/^[A-Za-z]$/.test(x.s) ? '' : glyph(x.s); c++; } }
    const first = pdf.get(d.FirstChar) || 0, W = pdf.nums(d.Widths), miss = +pdf.get(desc?.MissingWidth) || 0, unit = kind === 'Type3' ? Math.abs(pdf.nums(d.FontMatrix)[0]) || 0.001 : 0.001;
    const width = (c) => (W.length ? W[c - first] ?? miss : out.mono ? 600 : HELV[c - 32] || 556) * unit;
    out.read = (b) => Array.from(b, (c) => [known(1, c) || (uni && known(2, c)) || good(letters[c]), width(c), c === 32]);
  }
  pdf.fonts.set(key, out);
  return out;
}

/* ---------- one page ---------- */
const times = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
function pageRuns(pdf, page, budget) {
  const runs = [];
  const count = { good: 0, lost: 0 };
  const go = (b, res, ctm, deep, seen) => {
    const lex = new Lex(b, 0, false);
    const find = (kind, name) => { const d = pdf.dict(pdf.dict(res)?.[kind]); return d ? d[name] : undefined; };
    let st = { ctm, font: null, size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 };
    let tm = [1, 0, 0, 1, 0, 0], tlm = tm, args = [];
    const saved = [], marks = [];
    const nl = (x, y) => { tlm = times([1, 0, 0, 1, x, y], tlm); tm = tlm; };
    const show = (s) => {
      if (!Buffer.isBuffer(s) || !st.font || !s.length) return;
      if (s.length > 1e5) throw bad(HEAVY);
      const m = times(tm, st.ctm), at = times([1, 0, 0, 1, 0, st.rise], m);
      let text = '', x = 0;
      const art = marks.some((k) => k.art), actual = marks.find((k) => k.actual !== undefined);
      for (const [c, w, space] of st.font.read(s)) {
        if (c) { text += c; if (c.trim() && !art) count.good++; } else if (!space) { text += '\ufffd'; if (!art) count.lost++; } else text += ' ';
        x += (w * st.size + st.tc + (space ? st.tw : 0)) * st.th;
      }
      tm = times([1, 0, 0, 1, x, 0], tm);
      const end = times([1, 0, 0, 1, x, st.rise], m);
      const size = Math.abs(st.size) * Math.hypot(m[2], m[3]) || Math.abs(st.size) * Math.hypot(m[0], m[1]);
      if (actual) { if (actual.run) { actual.run.x1 = end[4]; actual.run.y1 = end[5]; return; } count.lost -= Math.min(count.lost, (text.match(/\ufffd/g) || []).length); text = actual.actual; }
      if (!text) return;
      if (--budget.runs < 0 || (budget.chars -= text.length) < 0) { budget.cut = true; return; }
      const r = { s: text, x0: at[4], y0: at[5], x1: end[4], y1: end[5], size, ang: x ? Math.atan2(end[5] - at[5], end[4] - at[4]) : Math.atan2(m[1], m[0]), mono: st.font.mono, bold: st.font.bold, art };
      if (actual) actual.run = r;
      // Some programs make bold letters by drawing them twice.
      for (const o of runs.slice(-3)) if (o.s === r.s && Math.abs(o.x0 - r.x0) < size * 0.1 && Math.abs(o.y0 - r.y0) < size * 0.1) return;
      runs.push(r);
    };
    for (let t; (t = lex.value()) !== null;) {
      if (budget.cut || --budget.ops < 0) { budget.cut = true; return; }
      if (!(t instanceof Op)) { if (args.length < 200) args.push(t); continue; }
      const a = args, n = (i) => +a[i] || 0;
      args = []; lex.items = 0;
      switch (t.s) {
        case 'q': if (saved.length < 1000) saved.push({ ...st }); break;
        case 'Q': if (saved.length) st = saved.pop(); break;
        case 'cm': if (a.length === 6) st.ctm = times(a.map(Number), st.ctm); break;
        case 'BT': tm = tlm = [1, 0, 0, 1, 0, 0]; break;
        case 'Tf': st.size = n(1); { const f = a[0] instanceof Name && find('Font', a[0].s); st.font = f ? font(pdf, f) : null; } break;
        case 'gs': { const g = a[0] instanceof Name && pdf.dict(find('ExtGState', a[0].s)), f = g && pdf.get(g.Font); if (Array.isArray(f)) { st.font = font(pdf, f[0]); st.size = +pdf.get(f[1]) || 0; } } break;
        case 'Tm': if (a.length === 6) tm = tlm = a.map(Number); break;
        case 'Td': nl(n(0), n(1)); break;
        case 'TD': st.tl = -n(1); nl(n(0), n(1)); break;
        case 'T*': nl(0, -st.tl); break;
        case 'Tc': st.tc = n(0); break;
        case 'Tw': st.tw = n(0); break;
        case 'Tz': st.th = n(0) / 100 || 1; break;
        case 'TL': st.tl = n(0); break;
        case 'Ts': st.rise = n(0); break;
        case 'Tj': show(a[0]); break;
        case "'": nl(0, -st.tl); show(a[0]); break;
        case '"': st.tw = n(0); st.tc = n(1); nl(0, -st.tl); show(a[2]); break;
        case 'TJ': if (Array.isArray(a[0])) for (const x of a[0]) { if (typeof x === 'number') tm = times([1, 0, 0, 1, (-x / 1000) * st.size * st.th, 0], tm); else show(x); } break;
        case 'BMC': case 'BDC': {
          let p = a[1];
          if (p instanceof Name) p = find('Properties', p.s);
          const said = pdf.dict(p)?.ActualText, v = said && pdf.get(said);
          if (marks.length > MANY) throw bad(HEAVY);
          marks.push({ art: a[0]?.s === 'Artifact', actual: Buffer.isBuffer(v) ? pdfString(v.subarray(0, 1e5)) : undefined });
          break;
        }
        case 'EMC': marks.pop(); break;
        case 'BI': { // a small picture in the middle of the text
          let k = lex.i;
          const s = b;
          for (k = s.indexOf('ID', k); k >= 0; k = s.indexOf('EI', k + 2)) if (s[k] === 69 && SPACE[s[k - 1]] && (k + 2 >= s.length || SPACE[s[k + 2]]) && !s.subarray(k + 2, k + 12).some((c) => c > 127 || (c < 32 && !SPACE[c]))) break;
          lex.i = k < 0 ? s.length : k + 2;
          break;
        }
        case 'Do': {
          const ref = a[0] instanceof Name && find('XObject', a[0].s), x = ref && pdf.get(ref);
          if (!(x instanceof Stream) || pdf.name(x.dict.Subtype) !== 'Form' || deep > 10 || seen.includes(x)) break;
          const d = pdf.data(x), m = pdf.nums(x.dict.Matrix);
          if (d) go(d, x.dict.Resources ?? res, m.length === 6 ? times(m, st.ctm) : st.ctm, deep + 1, [...seen, x]);
          if (budget.cut) return;
          break;
        }
        default:
      }
    }
  };
  const c = pdf.get(page.d.Contents);
  const parts = (Array.isArray(c) ? c.map((x) => pdf.get(x)) : [c]).filter((x) => x instanceof Stream).map((x) => pdf.data(x)).filter(Boolean);
  if (parts.length) go(Buffer.concat(parts.flatMap((p) => [p, Buffer.from('\n')])), page.res, [1, 0, 0, 1, 0, 0], 0, []);
  return { runs, ...count };
}
const pdfString = (b) => (b[0] === 0xfe && b[1] === 0xff ? wide(b.subarray(2)) : b[0] === 0xef && b[1] === 0xbb ? b.toString('utf8', 3) : Array.from(b, (c) => ENC.WinAnsiEncoding[c] || '').join(''));

// Puts pieces on one line together, with spaces where there is a gap.
function linesOf(runs) {
  const out = [];
  let cur = null;
  for (const r of runs) {
    const c = Math.cos(r.ang), s = Math.sin(r.ang);
    const u0 = r.x0 * c + r.y0 * s, v = -r.x0 * s + r.y0 * c, u1 = r.x1 * c + r.y1 * s, size = r.size || 1;
    const big = Math.max(size, cur?.size || 0), gap = cur ? u0 - cur.u1 : 0;
    if (cur && Math.abs(r.ang - cur.ang) < 0.02 && Math.abs(v - cur.v) < big * (size < cur.size * 0.8 && gap < size ? 0.75 : 0.42) && gap > -big * 0.6) {
      if (gap > big * 2) cur.s = cur.s.trimEnd() + '   ' + r.s.trimStart();
      else cur.s += (gap > (Math.abs(v - cur.v) < size * 0.05 ? Math.min(size, cur.size) * 0.17 : big * 0.25) && !/\s$/.test(cur.s) && !/^\s/.test(r.s) ? ' ' : '') + r.s;
      cur.u1 = Math.max(cur.u1, u1);
      if (r.s.trim().length > cur.most) { cur.most = r.s.trim().length; cur.size = size; cur.v = v; }
      cur.mono &&= r.mono || !r.s.trim(); cur.bold &&= r.bold || !r.s.trim();
    } else out.push(cur = { s: r.s, u0, u1, v, size, ang: r.ang, most: r.s.trim().length, mono: r.mono, bold: r.bold });
  }
  for (const l of out) { const lead = /^\s*/.exec(l.s)[0].length; l.lead = l.mono ? lead : 0; l.s = l.s.trim(); }
  return out.filter((l) => l.s);
}

const NOTHING = 'No readable text in this PDF. It may be a scan, or pictures of pages.';
const CODED = 'No readable text in this PDF: it doesn\u2019t say which letters its signs stand for. Open it, copy the text and paste it here instead. If that gives nonsense too, the file can\u2019t be read.';
function pdf(b) {
  let doc, pages;
  try { doc = new Pdf(b); if (doc.locked) throw bad('This PDF is locked. Open it, print it to a new PDF, then add that one.'); pages = doc.pages(); }
  catch (e) { if (e instanceof S.Fail) throw e; throw bad('This PDF is damaged, so Hive can\u2019t read it.'); }
  if (!pages.length) throw bad('This PDF is damaged, so Hive can\u2019t read it.');
  const budget = { ops: 30e6, runs: 2e6, chars: 6e6, lines: 5e5, cut: false };
  let good = 0, blank = 0, coded = 0;
  const kept = [];
  for (const p of pages) {
    if (budget.cut) break;
    let r;
    try { r = pageRuns(doc, p, budget); } catch (e) { if (e instanceof S.Fail) throw e; blank++; continue; }
    if (r.lost > (r.lost + r.good) * 0.1) { coded++; continue; }
    const own = r.runs.filter((x) => !x.art), use = own.length || r.runs.length < 3 ? own : [];
    const lines = linesOf(use);
    if (!lines.length) { blank++; continue; }
    good += r.good;
    if ((budget.lines -= lines.length) < 0) budget.cut = true;
    kept.push(lines);
  }
  if (good < 20) throw bad(coded ? CODED : NOTHING);

  // Lines that come back at the top or bottom of the pages, such as the name of the document and the page number.
  const key = (l) => l.s.replace(/\d+/g, '#').toLowerCase();
  const edge = (lines) => { const s = [...lines].filter((l) => Math.abs(l.ang) < 0.02).sort((a, z) => z.v - a.v); return [...new Set([...s.slice(0, 3), ...s.slice(-3)])]; };
  if (kept.length > 3) {
    const n = new Map();
    for (const lines of kept) for (const k of new Set(edge(lines).map(key))) n.set(k, (n.get(k) || 0) + 1);
    const often = (l) => l.s.length < 120 && n.get(key(l)) >= Math.max(3, kept.length * 0.35);
    kept.forEach((lines, i) => { const drop = new Set(edge(lines).filter(often)); if (drop.size) kept[i] = lines.filter((l) => !drop.has(l)); });
  }
  // The size most of the text has. Larger short lines are headings.
  const sizes = new Map();
  for (const l of kept.flat()) { const k = Math.round(l.size * 2) / 2; sizes.set(k, (sizes.get(k) || 0) + l.s.length); }
  const body = [...sizes].sort((a, z) => z[1] - a[1])[0][0];
  const level = (l) => { const r = l.size / body; return l.mono || l.s.length > 150 || r < 1.14 || !/[\p{L}\p{N}]/u.test(l.s) ? 0 : r >= 1.6 ? 1 : r >= 1.28 ? 2 : 3; };
  const text = clean(kept.map((lines) => pageText(lines, level)).filter(Boolean).join('\n\n').replace(/[\ufb00-\ufb06]/g, (c) => c.normalize('NFKC'))).trim();
  const done = hyphens(text);
  // Letters that were swapped around on purpose read as words without vowels.
  const latin = (done.match(/[a-z]/gi) || []).length, vowels = (done.match(/[aeiouy]/gi) || []).length;
  if (latin > 300 && latin > done.replace(/\s/g, '').length * 0.5 && vowels < latin * 0.2) throw bad(CODED);
  const notes = [];
  const lost = blank + coded;
  if (lost) notes.push(`${number(lost)} of ${number(pages.length)} pages had no readable text${coded ? '' : ', for example because they are pictures'}.`);
  if (budget.cut) notes.push('This PDF is very heavy, so only the first part was read.');
  return { text: cutTo(done, MAX.text), total: done.length, pages: pages.length, notes };
}
const JOIN = '\ue000'; // stands where a line ended in a hyphen, until all words are known
function pageText(lines, level) {
  const gaps = [];
  for (let i = 1; i < lines.length; i++) { const d = lines[i - 1].v - lines[i].v; if (d > 0 && Math.abs(lines[i].size - lines[i - 1].size) < 1 && d < lines[i].size * 3) gaps.push(d); }
  const usual = gaps.sort((a, b) => a - b)[Math.floor((gaps.length - 1) * 0.4)] || 0;
  // How far text reaches in the column that starts where this line does.
  const right = (l) => { let m = l.u1; if (lines.length < 2000) for (const x of lines) if (Math.abs(x.u0 - l.u0) < l.size * 3 && Math.abs(x.size - l.size) < 1) m = Math.max(m, x.u1); return m; };
  const out = [];
  let cur = null, prev = null;
  for (const l of lines) {
    const lvl = level(l), dot = /^[\u2022\u25cf\u25aa\u25e6\u2023\u25a0\u00b7\ufffd]\s*/.exec(l.s);
    const kind = lvl ? 'h' + lvl : l.mono ? 'code' : 'text';
    const down = prev ? prev.v - l.v : 0;
    const near = prev && down > -1 && down <= Math.max(usual * 1.32, l.size * 1.25) && Math.abs(prev.ang - l.ang) < 0.02;
    if (kind === 'code') { // a gap between two parts of a script stays a gap
      if (cur?.kind === 'code' && prev && down > -1 && down < l.size * 6) { if (!near) cur.rows.push(null); cur.rows.push(l); } else out.push(cur = { kind, rows: [l] });
    } else if (cur?.kind === kind && near && !dot) {
      const full = prev.u1 >= prev.u0 + (right(prev) - prev.u0) * 0.8 && !/(\s?\.){4,}\s*\w+$/.test(prev.s) && !/ {3}/.test(prev.s + l.s); // not a table or a line of a table of contents
      if (full) cur.s += /\p{Ll}-$/u.test(cur.s) && /^\p{Ll}/u.test(l.s) ? JOIN + l.s : ' ' + l.s;
      else if (kind === 'text') cur.s += '\n' + l.s;
      else out.push(cur = { kind, s: l.s });
    } else out.push(cur = { kind, s: dot ? '\u2022 ' + l.s.slice(dot[0].length) : l.s });
    prev = l;
  }
  return out.map((p, i) => {
    if (p.kind === 'code') {
      const rows = p.rows.filter(Boolean), left = Math.min(...rows.map((r) => r.u0)), w = Math.min(...rows.map((r) => (r.u1 - r.u0) / Math.max(1, r.s.length + r.lead)).filter((x) => x > 0), rows[0].size * 0.65) || 5;
      return fenced('', p.rows.map((r) => (r ? ' '.repeat(Math.min(60, Math.round((r.u0 - left) / w) + r.lead)) + r.s : '')).join('\n'));
    }
    const s = esc(p.s.replace(/\s?(\. ?){6,}/g, ' ... '));
    if (p.kind !== 'text' && s.length < 200) return '#'.repeat(+p.kind[1]) + ' ' + s.replace(/\s+/g, ' ');
    if (s.startsWith('\u2022 ')) return (out[i - 1]?.s?.startsWith('\u2022 ') ? JOIN + JOIN : '') + '- ' + s.slice(2).replace(/\n/g, ' ');
    return startEsc(s);
  }).join('\n\n').replaceAll('\n\n' + JOIN + JOIN, '\n');
}
// "exam-" and "ple" on two lines: one word when the rest of the text knows it, or when this text breaks many words.
function hyphens(s) {
  const breaks = s.split(JOIN).length - 1;
  if (!breaks) return s;
  const known = new Set(s.toLowerCase().match(/[\p{L}-]+/gu) || []);
  const many = breaks > s.split('\n').length * 0.05 && breaks > 3;
  return s.replace(new RegExp(`([\\p{L}]+)-${JOIN}([\\p{L}]+)`, 'gu'), (_, a, z) => { const one = (a + z).toLowerCase(), two = `${a}-${z}`.toLowerCase(); return known.has(one) || (many && !known.has(two)) ? a + z : `${a}-${z}`; }).replaceAll(JOIN, '');
}

/* ================================================================== the worker */

const READERS = { file: (b, name) => readFile(b, name), page: (b, name, charset) => html(clean(decodeText(b, charset || metaCharset(b))), name) };
if (!isMainThread && workerData?.hiveRead) {
  const { job, data, name, charset } = workerData.hiveRead;
  let answer;
  try { answer = READERS[job](Buffer.from(data.buffer, data.byteOffset, data.byteLength), name, charset); if (!answer.text.trim()) throw bad('There is no readable text in this file.'); }
  catch (e) { answer = { error: e instanceof S.Fail ? e.message : 'Hive could not read this file.', why: e instanceof S.Fail ? '' : String(e.stack) }; }
  parentPort.postMessage(answer);
}
function readApart(job, data, name, charset) {
  return new Promise((ok, no) => {
    const w = new Worker(__filename, { workerData: { hiveRead: { job, data, name, charset } }, resourceLimits: { maxOldGenerationSizeMb: 800 }, execArgv: [] });
    const end = (fn, v) => { clearTimeout(timer); w.removeAllListeners(); w.on('error', () => {}); w.terminate(); fn(v); };
    const timer = setTimeout(() => end(no, bad('This takes too long to read. Try a smaller part of it.')), MAX.readMs);
    w.on('message', (m) => { if (m.why) console.error(m.why); if (m.error) end(no, bad(m.error)); else end(ok, m); });
    w.on('error', (e) => { console.error(e); end(no, bad(HEAVY)); });
    w.on('exit', () => end(no, bad('Hive could not read this file.')));
  });
}

/* ================================================================== the web */

const NOT_PUBLIC = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) NOT_PUBLIC.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) NOT_PUBLIC.addSubnet(a, n, 'ipv6');
const REAL6 = new net.BlockList();
REAL6.addSubnet('2000::', 3, 'ipv6'); // the only IPv6 addresses in public use. Everything that wraps an IPv4 address, or stays at home, is outside.
// The networks this PC is in: with IPv6 even a PC at home has a public address.
function nearby() {
  const list = new net.BlockList();
  for (const x of Object.values(os.networkInterfaces()).flat()) {
    if (!x) continue;
    const kind = x.family === 'IPv6' || x.family === 6 ? 'ipv6' : 'ipv4', bits = Number(String(x.cidr || '').split('/')[1]);
    try { list.addAddress(x.address, kind); if (bits >= (kind === 'ipv6' ? 32 : 8)) list.addSubnet(x.address, bits, kind); } catch { /* an odd adapter */ }
  }
  return list;
}
function isPublic(ip) {
  const v = net.isIP(ip);
  if (!v || ip.includes('%')) return false;
  const kind = v === 6 ? 'ipv6' : 'ipv4';
  return !NOT_PUBLIC.check(ip, kind) && (v === 4 || REAL6.check(ip, 'ipv6')) && !nearby().check(ip, kind);
}
// Only tests change this, from inside the same program. No request can reach it.
const wire = { lookup: (host) => require('dns').promises.lookup(host, { all: true, verbatim: true }), ok: isPublic, ms: MAX.ms };

const HOME_ONLY = 'That address is on this PC or your own network. Hive only gets pages from the public web.';
function webAddress(s, base) {
  s = String(s || '').trim();
  if (!base && !/^[a-z][a-z\d+.-]*:/i.test(s) && /^[^\s/]+\.[^\s/.]{2,}([/?#]|$)/.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s, base); } catch { throw bad('That is not a web address.', { field: 'address' }); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw bad('Use an address that starts with https:// or http://.', { field: 'address' });
  if (u.username || u.password) throw bad('Leave the name and password out of the address.', { field: 'address' });
  if (u.href.length > 4000) throw bad('That address is too long.', { field: 'address' });
  u.hash = '';
  return u;
}
const TRY_NEXT = /^(ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNRESET|EADDRNOTAVAIL)$/;
const orStop = (p, signal) => new Promise((ok, no) => { const stop = () => no(signal.reason); if (signal.aborted) return stop(); signal.addEventListener('abort', stop, { once: true }); p.then(ok, no); });
async function connect(url, signal) {
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  let found;
  if (net.isIP(host)) found = [{ address: host }];
  else {
    if (!host.includes('.') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/.test(host)) throw bad(HOME_ONLY, { field: 'address' });
    try { found = await orStop(wire.lookup(host), signal); } catch (e) { if (signal.aborted) throw e; throw bad(`There is no website called ${host}. Check the address, and your internet connection.`, { field: 'address' }); }
  }
  // One address at home is enough to refuse them all.
  if (!found.length || found.some((a) => !wire.ok(a.address))) throw bad(HOME_ONLY, { field: 'address' });
  let last;
  for (const { address } of found.slice(0, 4)) {
    try { return await request(url, host, address, signal); } catch (e) { last = e; if (signal.aborted || !TRY_NEXT.test(e.code)) throw e; }
  }
  throw last;
}
// Goes to the number that was checked. The name is only sent along, so it is never looked up a second time.
function request(url, host, address, signal) {
  return new Promise((ok, no) => {
    const safe = url.protocol === 'https:';
    const req = require(safe ? 'https' : 'http').request({
      host: address, port: url.port || (safe ? 443 : 80), path: url.pathname + url.search, method: 'GET', agent: false, signal, ...(safe && !net.isIP(host) ? { servername: host } : {}),
      headers: { host: url.host, 'user-agent': 'Hive', accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,text/markdown;q=0.9,application/pdf;q=0.8,*/*;q=0.1', 'accept-encoding': 'gzip, deflate, br' },
    }, (res) => {
      const at = res.socket?.remoteAddress?.replace(/^::ffff:/i, '');
      if (at && at !== address && !net.isIPv6(address)) { req.destroy(); no(bad(HOME_ONLY)); } else ok(res);
    });
    req.on('error', no);
    req.end();
  });
}
function bodyOf(res) {
  return new Promise((ok, no) => {
    const how = String(res.headers['content-encoding'] || 'identity').toLowerCase();
    const open = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress }[how];
    if (!open && how !== 'identity') { res.destroy(); return no(bad('This site packs its pages in a way Hive can\u2019t open.')); }
    const parts = [];
    let size = 0;
    const from = open ? res.pipe(open()) : res;
    const stop = (e) => { no(e); res.destroy(); from.destroy(); };
    from.on('data', (c) => { if ((size += c.length) > MAX.page) stop(bad('This page is larger than 5 MB, so Hive didn\u2019t get it.')); else parts.push(c); });
    from.on('end', () => ok(Buffer.concat(parts)));
    from.on('error', stop);
    if (from !== res) res.on('error', stop);
    res.on('aborted', () => stop(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })));
  });
}
const SAID = { 401: 'This page needs you to sign in, so Hive can\u2019t read it. Copy the text and paste it here instead.', 403: 'This site doesn\u2019t let programs read it. Copy the text and paste it here instead.', 404: 'There is no page at that address.', 410: 'That page is gone.', 429: 'This site doesn\u2019t let programs read it right now. Try again in a few minutes, or copy the text and paste it here.' };
async function getPage(address) {
  let url = webAddress(address);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(bad('The site took longer than 20 seconds, so Hive stopped waiting.')), wire.ms);
  try {
    for (let hop = 0; ; hop++) {
      const res = await connect(url, stop.signal);
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.destroy();
        if (hop >= MAX.hops) throw bad('This address keeps sending Hive to other addresses.');
        url = webAddress(res.headers.location, url);
        continue;
      }
      if (res.statusCode !== 200) { res.destroy(); throw bad(SAID[res.statusCode] || (res.statusCode >= 500 ? 'The site has a problem of its own. Try again later.' : `The site answered with error ${res.statusCode}.`)); }
      const type = String(res.headers['content-type'] || '').toLowerCase();
      const kind = type.split(';')[0].trim(), charset = /charset\s*=\s*"?([\w-]{2,40})/.exec(type)?.[1] || '';
      if (kind && !/^(text\/|application\/(xhtml\+xml|pdf|json|xml|javascript|octet-stream|x-lua)|application\/[\w.-]+\+(json|xml))/.test(kind)) { res.destroy(); throw bad('There is no page at that address, but another kind of file. Download it, then add the file.'); }
      const data = await orStop(bodyOf(res), stop.signal);
      return { url: url.href, kind, charset, data };
    }
  } catch (e) {
    if (e instanceof S.Fail) throw e;
    if (stop.signal.aborted) throw stop.signal.reason;
    if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO|ALTNAME|EPROTO/.test(e.code || '')) throw bad('The site has no safe connection that can be trusted, so Hive didn\u2019t read it.');
    throw bad('Hive could not reach that site. Check the address, and your internet connection.');
  } finally { clearTimeout(timer); stop.abort(); }
}
async function readPage(address) {
  const got = await getPage(address);
  if (!got.data.length) throw bad('That page is empty.');
  const u = new URL(got.url);
  const last = flat(((s) => { try { return decodeURIComponent(s); } catch { return s; } })(u.pathname.split('/').filter(Boolean).pop() || ''), 120);
  if (got.data.subarray(0, 1024).includes('%PDF-')) return readApart('file', got.data, (last || u.hostname).replace(/\.pdf$/i, '') + '.pdf');
  if (/html/.test(got.kind) || (!/^text\/(plain|markdown|csv)|json|lua|javascript/.test(got.kind) && /^\s*(<!doctype html|<html|<head)/i.test(got.data.toString('latin1', 0, 1000)))) return readApart('page', got.data, last || u.hostname, got.charset);
  const ext = extOf(last), as = /^text\/markdown/.test(got.kind) ? 'md' : /json/.test(got.kind) ? 'json' : /csv/.test(got.kind) ? 'csv' : ext && !/^(html?|php|aspx?|docx|dotx|pdf)$/.test(ext) ? ext : 'txt';
  return readApart('file', got.data, `${ext === as ? stemOf(last) : last || u.hostname}.${as}`);
}

/* ================================================================== the libraries */

module.exports = { limits: { '/api/knowledge/add/file': 28.5e6, '/api/knowledge/add/text': 9e6, '/api/knowledge/save': 9e6 }, wire, isPublic, getPage, readFile, html, unzip, docx, pdf, clean, MAX };
if (!isMainThread) return; // a worker only reads

const settings = require('./settings');
const memory = require('./memory');
const agents = require('./agents');
const bus = require('./bus');

const ROOT = path.join(S.HOME, 'library');
const BACK = path.join(ROOT, '.back'); // a library that is asked back from the bin shows up here
const BIN = path.join(S.TRASH, 'libraries');
const OLD = path.join(S.TRASH, 'files'); // the original files of things in the bin
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const low = (s) => String(s).toLowerCase();
// A name Windows accepts as one plain file or folder in the place we chose. It never holds a path.
const fileName = (s, max) => { const n = S.cleanName(S.cleanName(clean(s), max), max); return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n) ? '_' + n : n; };
const inside = (dir, file) => low(path.dirname(path.resolve(file))) === low(path.resolve(dir));

const any = (id) => { const l = settings.get().libraries.find((x) => x.id === id); if (!l) throw new S.Fail(404, 'That library is not in Hive any more.'); return l; };
function own(id) {
  const l = any(id);
  if (!l.own || !inside(ROOT, l.path)) throw bad('This is a linked folder. Hive only reads it.');
  return l;
}
const usersOf = (id, list = agents.list()) => list.filter((a) => a.libraries.includes(id)).map((a) => a.id);
const freeName = (name) => { const taken = settings.get().libraries.map((l) => low(l.name)); let n = name; for (let i = 2; taken.includes(low(n)); i++) n = `${name} ${i}`; return n; };
const freeId = (dir) => { const ids = settings.get().libraries.map((l) => l.id); let id = S.hash(dir); for (let i = 2; ids.includes(id); i++) id = S.hash(dir + i); return id; };
function freeDir(name) { let dir = path.join(ROOT, name); for (let i = 2; S.exists(dir); i++) dir = path.join(ROOT, `${name} ${i}`); return dir; }
function register(dir, name, id = freeId(dir)) {
  const lib = { id, name, path: dir, own: true };
  settings.get().libraries.push(lib);
  settings.save();
  memory.loadLibraries();
  return lib;
}
function make(name) {
  name = flat(name, 60);
  const dir = fileName(name, 60);
  if (!dir) throw bad('Give the library a name.', { field: 'name' });
  if (settings.get().libraries.some((l) => low(l.name) === low(name))) throw bad('There is already a library with that name.', { field: 'name' });
  const to = freeDir(dir);
  S.mkdir(to);
  return register(to, name);
}
function rename({ library, name }) {
  const lib = own(library);
  name = flat(name, 60);
  if (!fileName(name, 60)) throw bad('Give the library a name.', { field: 'name' });
  if (settings.get().libraries.some((l) => l !== lib && low(l.name) === low(name))) throw bad('There is already a library with that name.', { field: 'name' });
  lib.name = name; // the folder keeps its name, so agents, links and the bin still find everything
  settings.save();
  return { id: lib.id, name };
}
// Ticks and unticks agents. Each agent is saved the normal way, so its own file keeps everything else.
function use({ library, agents: ids }) {
  const lib = any(library), want = new Set(Array.isArray(ids) ? ids.map(String) : []), skipped = [];
  for (const a of agents.list()) {
    const has = a.libraries.includes(lib.id);
    if (has === want.has(a.id)) continue;
    try { const one = agents.one(a.id); agents.save({ ...one, libraries: has ? one.libraries.filter((x) => x !== lib.id) : [...one.libraries, lib.id] }); }
    catch (e) { if (!(e instanceof S.Fail)) throw e; skipped.push({ id: a.id, name: a.name, why: e.message }); }
  }
  return { agents: usersOf(lib.id), skipped };
}

/* ---------- a whole library to the bin and back ----------
   The bin holds single files, so what goes in is a small note that says where the folder went. When the bin puts
   that note back, the library follows. */
async function remove({ library }) {
  own(library);
  await memory.refreshLibrary(library); // a folder that is being read can not be moved
  const lib = own(library);
  const users = agents.list().filter((a) => a.libraries.includes(lib.id)).map((a) => ({ scope: a.scope, name: a.name }));
  let trash;
  if (S.isDir(lib.path)) {
    const key = Date.now().toString(36) + S.hash(lib.path + Math.random()).slice(0, 4);
    S.mkdir(BIN);
    try { fs.renameSync(lib.path, path.join(BIN, key)); } catch { throw bad('A file in this library is open in another program. Close it, then try again.'); }
    const note = path.join(BACK, key + '.md');
    S.write(note, JSON.stringify({ key, id: lib.id, name: lib.name, folder: path.basename(lib.path), agents: users }, null, 2));
    trash = S.trash(note, { kind: 'library', title: lib.name, from: 'Library' });
    try { fs.rmdirSync(BACK); } catch { /* not empty */ }
  }
  use({ library: lib.id, agents: [] });
  settings.get().libraries = settings.get().libraries.filter((l) => l.id !== lib.id);
  settings.save();
  memory.loadLibraries();
  return { trash };
}
function comeBack() {
  if (!S.isDir(BACK)) return false;
  let some = false;
  for (const f of fs.readdirSync(BACK).filter((x) => x.endsWith('.md'))) {
    const n = S.readJson(path.join(BACK, f), {}), from = path.join(BIN, String(n.key));
    if (/^[a-z\d]{6,30}$/.test(String(n.key)) && S.isDir(from)) {
      const to = freeDir(fileName(n.folder, 60) || 'Library');
      try { fs.renameSync(from, to); } catch { continue; } // open in another program: next time
      const id = typeof n.id === 'string' && /^[0-9a-f]{10}$/.test(n.id) && !settings.get().libraries.some((l) => l.id === n.id) ? n.id : freeId(to);
      const lib = register(to, freeName(flat(n.name, 60) || path.basename(to)), id);
      const back = (Array.isArray(n.agents) ? n.agents : []).map((x) => agents.list().find((a) => a.scope === x?.scope && a.name === x?.name)?.id).filter(Boolean);
      if (back.length) use({ library: lib.id, agents: back });
      some = true;
    }
    fs.rmSync(path.join(BACK, f), { force: true });
  }
  try { fs.rmdirSync(BACK); } catch { /* not empty */ }
  return some;
}
// While a backup is put back, folders are only half there. Then nothing here is registered, moved or changed.
let paused = false;
const pause = (on) => { paused = !!on; };
// Folders and settings that no longer match: Hive's folder moved, or something came back into a library that was gone.
function settle() {
  if (paused) return false;
  let some = comeBack();
  if (!S.isDir(ROOT)) return some;
  const libs = settings.get().libraries;
  for (const l of libs) {
    if (!l.own || S.isDir(l.path)) continue;
    const here = path.join(ROOT, path.basename(l.path));
    if (S.isDir(here) && !libs.some((x) => low(x.path) === low(here))) { l.path = here; settings.save(); memory.refreshLibrary(l.id).catch(() => {}); some = true; }
  }
  for (const d of fs.readdirSync(ROOT, { withFileTypes: true })) {
    const dir = path.join(ROOT, d.name);
    if (!d.isDirectory() || d.name.startsWith('.') || libs.some((l) => low(l.path) === low(dir)) || !S.walk(dir, (n) => /\.md$/i.test(n), 1).length) continue;
    register(dir, freeName(d.name));
    some = true;
  }
  const older = S.isDir(OLD) ? fs.readdirSync(OLD) : [];
  for (const l of settings.get().libraries) if (l.own) for (const n of memory.libraryThings(l.id)) if ((n.bin || older.includes(`${l.id} ${n.from}`)) && home(l, n)) some = true;
  return some;
}

/* ---------- the things in it ---------- */
// Changes to one library wait for each other, so no two pick the same name or save over one another.
const rows = new Map();
function inTurn(id, fn) {
  const p = (rows.get(id) || Promise.resolve()).then(fn), done = p.catch(() => {}).then(() => { if (rows.get(id) === done) rows.delete(id); });
  rows.set(id, done);
  return p;
}
async function find(library, id) {
  const lib = any(library), get = () => memory.libraryThings(lib.id).find((x) => x.id === id);
  let n = get();
  if (lib.own && (!n || !S.exists(n.file))) { await memory.refreshLibrary(lib.id); n = get(); }
  if (n && home(lib, n)) { await memory.refreshLibrary(lib.id); n = get(); }
  if (!n) throw new S.Fail(404, 'That is not in the library any more.');
  return { lib, n };
}
// The file somebody added, kept beside the text.
function original(lib, n) {
  if (!lib.own || !n.from || n.bin || fileName(n.from, 120) !== n.from) return '';
  const file = path.join(lib.path, '.files', n.from);
  return S.exists(file) ? file : '';
}
const shared = (lib, n) => memory.libraryThings(lib.id).some((x) => x !== n && x.from === n.from);
// In the bin the file has the number of its text in front of its name, and the text says so in "bin". When the text is back,
// the file follows. Somebody may have added another file with that name since, and then it gets a free one.
// The first builds of 2.1 put the number of the library in front, and nothing in the text.
function home(lib, n) {
  if (paused || !lib.own || !n.from || !inside(lib.path, n.file) || fileName(n.from, 120) !== n.from) return false;
  const dir = path.join(lib.path, '.files'), stem = path.parse(n.file).name, ext = path.extname(n.from);
  const from = path.join(OLD, `${n.bin && /^[a-z\d]{6,30}$/.test(n.bin) ? n.bin : lib.id} ${n.from}`), there = S.exists(from);
  if (!n.bin && (!there || (S.exists(path.join(dir, n.from)) && (stem === path.parse(n.from).name || !shared(lib, n))))) return false;
  if (!S.exists(n.file) || !S.decode(n.file).plain) return false;
  const doc = F.split(S.read(n.file));
  if (String(F.get(doc, 'file') || '') !== n.from || String(F.get(doc, 'bin') || '') !== n.bin) return false; // done already
  let to = there ? n.from : '';
  for (let i = 1; to && S.exists(path.join(dir, to)); i++) to = (fileName(stem, 100) || 'File') + (i > 1 ? ' ' + i : '') + ext;
  if (to) { try { S.mkdir(dir); fs.renameSync(from, path.join(dir, to)); } catch { return false; } } // open in another program: next time
  if (!n.bin && to === n.from) return false; // the text is right as it is
  F.set(doc, 'file', to);
  F.set(doc, 'bin', '');
  try { S.write(n.file, F.join(doc)); } catch (e) { if (to) fs.renameSync(path.join(dir, to), from); throw e; }
  return true;
}
const answer = (lib, n, more) => ({ library: lib.id, id: n.id, title: n.title, kind: n.kind || '', source: n.source, tags: n.tags, added: n.added || '', updated: n.updated, chars: n.text.length, mtime: n.mtime, ...more });
async function look({ library, id }) {
  const { lib, n } = await find(library, id);
  return answer(lib, n, { own: !!lib.own, text: n.text, file: n.file, original: !!original(lib, n) });
}
const told = (r) => [...r.notes, ...(r.total > MAX.text ? [`It has ${number(r.total)} characters. The first ${number(r.text.length)} are kept.`] : [])];
const tagsOf = (v) => [...new Set((Array.isArray(v) ? v : []).map((t) => flat(t, 40).replace(/^#/, '')).filter(Boolean))].slice(0, 20);

// The library to add to. Without one, the first thing somebody adds makes one.
function target(id) {
  if (id) return { lib: own(id), made: false };
  const first = settings.get().libraries.find((l) => l.own && S.isDir(l.path));
  return first ? { lib: first, made: false } : { lib: make(freeName('My library')), made: true };
}
async function put(library, r, how) { const { lib, made } = target(library); return inTurn(lib.id, () => place(own(lib.id), made, r, how)); }
async function place(lib, made, r, { kind, source, bytes, title, tags }) {
  await memory.refreshLibrary(lib.id);
  const text = r.text.trim();
  const twin = memory.libraryThings(lib.id).find((x) => x.text === text && x.kind === kind);
  if (twin) return answer(lib, twin, { made, same: true, notes: [], total: r.total, preview: twin.text.slice(0, 600) });
  title = flat(title || r.title) || 'Untitled';
  const stem = fileName(title, 80) || 'Untitled', ext = bytes ? /\.[a-z\d]{1,10}$/i.exec(source)?.[0] || '' : '';
  S.mkdir(lib.path);
  let at = stem;
  for (let i = 2; S.exists(path.join(lib.path, at + '.md')) || (bytes && S.exists(path.join(lib.path, '.files', at + ext))); i++) at = `${stem} ${i}`;
  const file = path.join(lib.path, at + '.md');
  if (!inside(lib.path, file)) throw bad('That name can\u2019t be used.');
  if (bytes) { S.mkdir(path.join(lib.path, '.files')); fs.writeFileSync(path.join(lib.path, '.files', at + ext), bytes); }
  const doc = { entries: [], body: text, has: true };
  F.set(doc, 'title', title);
  F.set(doc, 'tags', tagsOf(tags?.length ? tags : r.tags), 'flow');
  F.set(doc, 'source', flat(source || '', 4000));
  F.set(doc, 'kind', kind);
  if (bytes) F.set(doc, 'file', at + ext);
  F.set(doc, 'added', today());
  F.set(doc, 'updated', today());
  S.write(file, F.join(doc));
  await memory.refreshLibrary(lib.id);
  const { n } = await find(lib.id, S.hash(file));
  return answer(lib, n, { made, total: r.total, pages: r.pages, notes: told(r), preview: n.text.slice(0, 600) });
}
function baseName(name) { return flat(String(name || '').split(/[\\/]/).pop(), 200) || 'file.txt'; }
async function addFile(b) {
  if (b.library) own(b.library);
  const name = baseName(b.name);
  if (typeof b.data !== 'string') throw bad('That file did not arrive. Try again.');
  const bytes = Buffer.from(b.data, 'base64');
  if (bytes.length > MAX.file) throw bad('This file is larger than 20 MB.');
  return put(b.library, await readApart('file', bytes, name), { kind: 'file', source: name, bytes, title: b.title, tags: b.tags });
}
// Pasted Luau is kept as code, so its signs stay as they are.
const isLuau = (s) => { const l = s.split('\n').filter((x) => x.trim()); return !/^```/m.test(s) && l.length > 2 && l.filter((x) => /^\s*(local |function |end\b|return\b|--|for .+ do$|if .+ then$|else|[\w.:]+\(.*\)\s*$|[\w.]+ = )/.test(x)).length > l.length * 0.6 && /\b(local|function|end)\b/.test(s); };
async function addText(b) {
  if (b.library) own(b.library);
  const all = clean(b.text ?? '').trim();
  if (!all) throw bad('There is no text to add.', { field: 'text' });
  const kept = cutTo(all, MAX.text), code = isLuau(kept);
  const first = flat((/^#\s+(.+)$/m.exec(kept)?.[1] || kept.split('\n').find((l) => /[\p{L}\p{N}]/u.test(l)) || '').replace(/^[#>\s*-]+|[*_`#]+/g, ''), 300);
  const short = first.length > 70 ? first.slice(0, 70).replace(/\s+\S*$/, '') : first;
  return put(b.library, { title: code ? 'Pasted script' : short || 'Pasted text', text: code ? fenced('luau', kept) : kept, total: all.length, notes: [] }, { kind: 'text', title: b.title, tags: b.tags });
}
async function addLink(b) {
  if (b.library) own(b.library);
  const { href } = webAddress(b.address);
  const lib = b.library ? own(b.library) : settings.get().libraries.find((l) => l.own);
  const had = lib && memory.libraryThings(lib.id).find((n) => n.kind === 'link' && n.source === href);
  if (had) return { ...(await again({ library: lib.id, id: had.id })), same: true, made: false };
  return put(b.library, await readPage(href), { kind: 'link', source: href, title: b.title, tags: b.tags });
}
function write(lib, n, change) {
  if (!lib.own || !inside(lib.path, n.file)) throw bad('This is a linked folder. Hive only reads it.');
  S.guardText(n.file);
  const doc = F.split(S.read(n.file));
  change(doc);
  F.set(doc, 'updated', today());
  S.keepHistory(n.file, n.title);
  S.write(n.file, F.join(doc));
  return memory.refreshLibrary(lib.id);
}
const save = (b) => inTurn(b.library, async () => {
  own(b.library);
  const { lib, n } = await find(b.library, b.id);
  S.guardMtime(n.file, b.mtime, b.force);
  const title = flat(b.title ?? n.title), text = b.text === undefined ? undefined : clean(b.text).trim();
  if (!title) throw bad('Give it a title.', { field: 'title' });
  if (text !== undefined && text.length > MAX.text) throw bad(`That is more than ${number(MAX.text)} characters. Split it into two.`, { field: 'text' });
  await write(lib, n, (doc) => {
    F.set(doc, 'title', title);
    if (b.tags) F.set(doc, 'tags', tagsOf(b.tags), 'flow');
    if (text !== undefined) doc.body = text;
  });
  return look(b);
});
const drop = (b) => inTurn(b.library, async () => {
  own(b.library);
  const { lib, n } = await find(b.library, b.id);
  if (!inside(lib.path, n.file)) throw bad('This is a linked folder. Hive only reads it.');
  const file = !shared(lib, n) && original(lib, n);
  const trash = S.trash(n.file, { kind: 'thing', title: n.title, from: lib.name });
  if (file) {
    const copy = path.join(S.TRASH, trash + '.md'), was = fs.readFileSync(copy);
    try {
      S.guardText(copy);
      const doc = F.split(S.read(copy));
      F.set(doc, 'bin', trash);
      S.write(copy, F.join(doc));
      S.mkdir(OLD);
      fs.renameSync(file, path.join(OLD, `${trash} ${n.from}`));
    } catch { fs.writeFileSync(copy, was); } // open somewhere: it stays beside the library
  }
  await memory.refreshLibrary(lib.id);
  return { trash };
});
// Gets a page again, or reads the kept file again. When that fails, the text that was there stays.
async function again(b) {
  own(b.library);
  const { lib, n } = await find(b.library, b.id);
  let r;
  if (n.kind === 'link') r = await readPage(n.source);
  else {
    const file = original(lib, n);
    if (!file) throw bad('There is nothing to read again: the file that was added is gone.');
    r = await readApart('file', fs.readFileSync(file), baseName(n.source || path.basename(file)));
  }
  return inTurn(lib.id, async () => {
    const now = (await find(lib.id, n.id)).n, text = r.text.trim();
    const changed = now.text !== text;
    await write(lib, now, (doc) => { doc.body = text; });
    return answer(lib, (await find(lib.id, n.id)).n, { changed, total: r.total, pages: r.pages, notes: told(r), preview: text.slice(0, 600) });
  });
}
// Shows the added file, or the folder of a library, in File Explorer. Nothing is started.
async function open({ library, id }) {
  const lib = any(library);
  let file = lib.path;
  if (id) { const { n } = await find(library, id); file = original(lib, n) || n.file; }
  if (!S.exists(file)) throw new S.Fail(404, 'That folder is not there any more.');
  require('./system').reveal(file);
  return { file };
}

function state() {
  try { if (settle()) bus.changed(); } catch (e) { console.error(e); }
  const list = agents.list();
  return { libraries: settings.get().libraries.map((l) => { const things = memory.libraryThings(l.id); return { id: l.id, count: things.length, chars: things.reduce((n, x) => n + (x.chars || 0), 0), agents: usersOf(l.id, list) }; }) };
}
let working = 0;
const slow = (fn) => async (b) => { working++; try { return await fn(b || {}); } finally { working--; } };

const P = '/api/knowledge/';
Object.assign(module.exports, {
  state, pause, busy: () => working > 0, ROOT,
  routes: {
    GET: { [P + 'look']: look },
    POST: {
      [P + 'new']: (b) => { const l = make(b.name); return { id: l.id, name: l.name }; }, [P + 'rename']: rename, [P + 'remove']: (b) => inTurn(b.library, () => remove(b)), [P + 'use']: use, [P + 'open']: open,
      [P + 'add/file']: slow(addFile), [P + 'add/text']: slow(addText), [P + 'add/link']: slow(addLink), [P + 'save']: slow(save), [P + 'delete']: slow(drop), [P + 'again']: slow(again),
    },
  },
});
