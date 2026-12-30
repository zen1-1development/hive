// Turns note text (Markdown, Obsidian flavour) into page elements.
// Only DOM nodes are built, so nothing in a note can run as code.
import { h, icon, link, copyText } from './core.js';

/* md(text, { lib, wiki, title })
   lib    id of the linked library, used for pictures and [[links]]
   wiki   (name) -> address or null, overrides where [[links]] go
   title  a first heading with this text is left out, because the page already shows it */
export function md(text, opts = {}) {
  const o = { ...opts };
  if (!o.wiki) o.wiki = o.lib ? (name) => link('memory', 'library', o.lib, name) : () => null;
  const lines = hideComments(String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n'));
  if (o.title) {
    const i = lines.findIndex((l) => l.trim());
    const m = i >= 0 && /^#\s+(.*?)\s*#*$/.exec(lines[i]);
    if (m && plain(m[1]) === plain(o.title)) lines[i] = '';
  }
  const out = document.createDocumentFragment();
  // A text that cannot be laid out is still shown, as it is. It must never lock a chat or a note.
  try { out.append(...blocks(lines, o)); } catch (e) { console.error(e); out.replaceChildren(h('p', { style: { whiteSpace: 'pre-wrap' } }, String(text))); }
  return out;
}
const plain = (s) => s.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/* ---------- hidden text ---------- */
const FENCE = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})(.*)$/;
function hideComments(lines) {
  const out = [];
  let fence = null, until = null;
  for (let line of lines) {
    if (fence) {
      const m = FENCE.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
      out.push(line);
      continue;
    }
    const had = line.trim() !== '';
    if (until) {
      const end = line.indexOf(until);
      if (end < 0) continue;
      line = line.slice(end + until.length);
      until = null;
    }
    const m = FENCE.exec(line);
    if (m && !(m[1][0] === '`' && m[2].includes('`'))) { fence = m[1]; out.push(line); continue; }
    for (let from = 0; ;) {
      const a = line.indexOf('<!--', from), b = line.indexOf('%%', from);
      const at = a < 0 ? b : b < 0 ? a : Math.min(a, b);
      if (at < 0) break;
      if ((line.slice(0, at).split('`').length - 1) % 2) { from = at + 2; continue; } // inside `code`
      const close = at === a ? '-->' : '%%';
      const end = line.indexOf(close, at + (at === a ? 4 : 2));
      if (end >= 0) { line = line.slice(0, at) + line.slice(end + close.length); from = at; continue; }
      if (close === '%%' && line.slice(0, at).trim()) { from = at + 2; continue; } // "100%%" in a sentence
      line = line.slice(0, at);
      until = close;
      break;
    }
    if (had && !line.trim()) continue;
    out.push(line);
  }
  return out;
}

/* ---------- blocks ---------- */
const HEAD = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$|^(\s*)([-*+]|\d{1,9}[.)])\s*$/;
const SPLIT = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const OPEN = /^\s*(`{3,}|~{3,})\s*([\w+#-]*)[^`]*$/;
const width = (s) => { let n = 0; for (const c of s) { if (c === ' ') n++; else if (c === '\t') n += 4; else break; } return n; };
function dedent(line, n) {
  let i = 0;
  while (n > 0 && i < line.length) { if (line[i] === ' ') n--; else if (line[i] === '\t') n -= 4; else break; i++; }
  return line.slice(i);
}
const isTable = (lines, i) => i + 1 < lines.length && lines[i].includes('|') && lines[i + 1].includes('-') && lines[i + 1].includes('|') && SPLIT.test(lines[i + 1]);
const starts = (lines, i) => HEAD.test(lines[i]) || RULE.test(lines[i]) || OPEN.test(lines[i]) || /^\s{0,3}>/.test(lines[i]) || isTable(lines, i);

const DEEP = 40; // quotes and lists inside each other. More than that is no text a person wrote.
function blocks(lines, o) {
  const out = [];
  if ((o.deep || 0) > DEEP) return [h('p', {}, lines.join('\n'))];
  o = { ...o, deep: (o.deep || 0) + 1 };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = OPEN.exec(line))) {
      const pad = width(line), body = [];
      for (i++; i < lines.length; i++) {
        const t = lines[i].trim();
        if (t.length >= m[1].length && t === m[1][0].repeat(t.length)) { i++; break; }
        body.push(dedent(lines[i], pad));
      }
      out.push(code(body.join('\n'), m[2].toLowerCase()));
    } else if ((m = HEAD.exec(line))) {
      out.push(h('h' + Math.min(6, m[1].length + 1), { class: 'md-h' + m[1].length }, inline(m[2], o)));
      i++;
    } else if (RULE.test(line)) {
      out.push(h('hr'));
      i++;
    } else if (/^\s{0,3}>/.test(line)) {
      const inner = [];
      for (; i < lines.length && /^\s{0,3}>/.test(lines[i]); i++) inner.push(lines[i].replace(/^\s{0,3}> ?/, ''));
      out.push(quote(inner, o));
    } else if (isTable(lines, i)) {
      const rows = [cells(line)], align = cells(lines[i + 1]).map((c) => (/^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : ''));
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|') && !/^\s{0,3}>/.test(lines[i]); i++) rows.push(cells(lines[i]));
      out.push(table(rows, align, o));
    } else if (ITEM.test(line)) {
      const [el, next] = list(lines, i, o);
      out.push(el);
      i = next;
    } else {
      const para = [line.trim()];
      for (i++; i < lines.length && lines[i].trim() && !starts(lines, i) && !ITEM.test(lines[i]); i++) para.push(lines[i].trim());
      const kids = inline(para.join('\n'), o);
      const pictures = kids.length && kids.every((k) => k.classList?.contains('md-pic') || (k.nodeType === 3 && !k.data.trim()) || k.nodeName === 'BR');
      out.push(pictures ? h('div', { class: 'md-pics' }, kids.filter((k) => k.nodeName !== 'BR')) : h('p', {}, kids));
    }
  }
  return out;
}

function list(lines, i, o) {
  const first = ITEM.exec(lines[i]);
  const base = width(first[1] ?? first[5]);
  const ordered = /\d/.test(first[2] ?? first[6]);
  const el = h(ordered ? 'ol' : 'ul');
  if (ordered) { const n = parseInt(first[2] ?? first[6], 10); if (n !== 1) el.start = n; }
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || width(lines[i]) > base + 1 || width(lines[i]) < base || /\d/.test(m[2] ?? m[6]) !== ordered || RULE.test(lines[i])) break;
    const inner = width(lines[i]) + (m[2] ?? m[6]).length + (m[3] ? Math.min(4, m[3].length) : 1);
    const body = [m[4] ?? ''];
    let loose = false;
    for (i++; i < lines.length; i++) {
      const l = lines[i];
      if (!l.trim()) {
        let j = i + 1;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j >= lines.length || width(lines[j]) <= base) break;
        body.push('');
        if (!ITEM.test(lines[j])) loose = true;
        continue;
      }
      if (width(l) > base + 1) { body.push(dedent(l, Math.min(inner, width(l)))); continue; }
      if (ITEM.test(l) || starts(lines, i)) break;
      body.push(l.trim());
    }
    const li = h('li');
    const task = /^\[([ xX])\]\s+/.exec(body[0]);
    if (task) {
      body[0] = body[0].slice(task[0].length);
      li.className = 'md-task' + (task[1] === ' ' ? '' : ' done');
      li.append(h('span', { class: 'md-box', role: 'img', 'aria-label': task[1] === ' ' ? 'Not done' : 'Done' }, task[1] !== ' ' && icon('check', 14)));
    }
    let kids = blocks(body, o);
    if (!loose && kids[0]?.nodeName === 'P') kids = [...kids[0].childNodes, ...kids.slice(1)];
    li.append(...(task ? [h('div', {}, kids)] : kids));
    el.append(li);
    // One empty line between items keeps the list together.
    let j = i;
    while (j < lines.length && !lines[j].trim()) j++;
    if (j < lines.length && j > i && ITEM.test(lines[j]) && width(lines[j]) >= base && width(lines[j]) <= base + 1) i = j;
  }
  return [el, i];
}

const CALLOUTS = {
  note: ['edit', 'blue'], info: ['eye', 'blue'], abstract: ['book', 'cyan'], summary: ['book', 'cyan'], tldr: ['book', 'cyan'], todo: ['check', 'blue'],
  tip: ['star', 'cyan'], hint: ['star', 'cyan'], important: ['flag', 'orange'], success: ['check', 'green'], check: ['check', 'green'], done: ['check', 'green'],
  question: ['search', 'yellow'], help: ['search', 'yellow'], faq: ['search', 'yellow'], warning: ['warn', 'orange'], caution: ['warn', 'orange'], attention: ['warn', 'orange'],
  failure: ['close', 'red'], fail: ['close', 'red'], missing: ['close', 'red'], danger: ['close', 'red'], error: ['close', 'red'], bug: ['bug', 'red'], example: ['list', 'purple'], quote: ['book', 'yellow'], cite: ['book', 'yellow'],
};
function quote(lines, o) {
  const m = /^\s*\[!([\w-]+)[^\]]*\]([+-]?)\s*(.*)$/.exec(lines[0]);
  if (!m) return h('blockquote', {}, blocks(lines, o));
  const type = m[1].toLowerCase();
  const [ic, color] = CALLOUTS[type] || CALLOUTS.note;
  const title = m[3].trim() ? inline(m[3], o) : type[0].toUpperCase() + type.slice(1);
  const body = blocks(lines.slice(1), o);
  if (m[2]) return h('details', { class: 'callout', dataset: { c: color }, open: m[2] === '+' }, h('summary', { class: 'callout-title' }, icon(ic, 18), h('span', {}, title)), h('div', { class: 'callout-body' }, body));
  return h('div', { class: 'callout', dataset: { c: color } }, h('p', { class: 'callout-title' }, icon(ic, 18), h('span', {}, title)), body.length > 0 && h('div', { class: 'callout-body' }, body));
}

function cells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    // A | inside `code` or a [[link|name]] does not start a new cell.
    const whole = s[i] === '`' ? /^(`+)[^`]+\1(?!`)/.exec(s.slice(i)) : s.startsWith('[[', i) ? /^\[\[[^\]]*\]\]/.exec(s.slice(i)) : null;
    if (whole) { cur += whole[0].replace(/\\\|/g, '|'); i += whole[0].length - 1; continue; }
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; } else if (s[i] === '|') { out.push(cur.trim()); cur = ''; } else cur += s[i];
  }
  out.push(cur.trim());
  return out;
}
function table(rows, align, o) {
  const cols = rows[0].length;
  const row = (r, tag) => h('tr', {}, Array.from({ length: cols }, (_, c) => h(tag, { class: align[c] ? 'to-' + align[c] : null, scope: tag === 'th' ? 'col' : null }, inline(r[c] || '', o))));
  const blank = rows[0].every((c) => !c);
  return h('div', { class: 'md-table', tabindex: '0', role: 'region', 'aria-label': 'Table' }, h('table', {}, !blank && h('thead', {}, row(rows[0], 'th')), h('tbody', {}, rows.slice(1).map((r) => row(r, 'td')))));
}

/* ---------- code ---------- */
const LUAU = /(--\[(=*)\[[\s\S]*?(?:\]\2\]|$)|--[^\n]*)|("(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?|`(?:[^`\\]|\\[\s\S])*`?|\[(=*)\[[\s\S]*?(?:\]\4\]|$))|\b(0[xXbB][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|\b(and|break|continue|do|else|elseif|end|export|false|for|function|if|in|local|nil|not|or|repeat|return|self|then|true|type|until|while)\b|([A-Za-z_]\w*)(?=\s*[({"]|\s*:\s*\()/g;
function paint(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(LUAU)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(h('span', { class: m[1] ? 'k-note' : m[3] ? 'k-text' : m[5] ? 'k-num' : m[6] ? 'k-word' : 'k-call' }, m[0]));
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}
// Signs nobody can see can make code read differently from what it does. So they are shown by name.
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]|(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])\u200d/gu;
export const reveal = (s) => s.replace(UNSEEN, (c) => `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);
export function code(text, lang) {
  const lua = lang === 'lua' || lang === 'luau';
  return h('div', { class: 'md-code' },
    h('div', { class: 'md-code-bar' }, h('span', {}, lua ? 'Luau' : lang || 'Text'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => copyText(text, 'Code copied') }, icon('copy', 16), 'Copy')),
    h('pre', { tabindex: '0' }, h('code', {}, lua ? paint(reveal(text)) : reveal(text))));
}

/* ---------- inside a line ---------- */
const INLINE = new RegExp([
  '\\\\([!-/:-@\\[-`{-~])', // 1 escaped sign
  '(`+)((?:(?!\\2)[\\s\\S])+?)\\2(?!`)', // 2,3 code
  '!\\[\\[([^\\]\\n]+)\\]\\]', // 4 picture ![[x.png|300]]
  '\\[\\[([^\\]\\n]+)\\]\\]', // 5 [[note]]
  '!\\[([^\\]\\n]*)\\]\\(<?([^)\\n>]+?)>?(?:\\s+"[^"]*")?\\)', // 6,7 ![text](address)
  '\\[((?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]*\\])+)\\]\\(<?((?:[^()\\n<>]|\\([^()\\n]*\\))+?)>?(?:\\s+"[^"]*")?\\)', // 8,9 [text](address)
  '<(https?://[^>\\s]+)>', // 10
  '(https?://[^\\s<>\\])`|]+)', // 11
  '\\*\\*(?=\\S)((?:(?!\\*\\*)[\\s\\S])*?\\S\\*?)\\*\\*(?!\\*)', // 12 bold
  '(?<![\\w_])__(?=\\S)((?:(?!__)[\\s\\S])*?\\S)__(?![\\w_])', // 13 bold
  '\\*(?=[^\\s*])((?:\\*\\*[^*]+\\*\\*|[^*])*?[^\\s*]|(?:\\*\\*[^*]+\\*\\*|[^*])*?\\*\\*)\\*(?!\\*)', // 14 italic
  '(?<![\\w_])_(?=[^\\s_])([^_]*?[^\\s_])_(?![\\w_])', // 15 italic
  '~~(?=\\S)([^~]*?\\S)~~', // 16 strike
  '==(?=[^\\s=])([^=]*?[^\\s=])==(?!=)', // 17 highlight
  '(<br\\s*/?>|\\n)', // 18 new line
].join('|'), 'g');
const IMG = /\.(png|jpe?g|webp|gif|svg)$/i;
const safe = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

export function inline(text, o = {}) {
  const out = [];
  let at = 0;
  const put = (s) => { if (typeof s === 'string') { if (!s) return; const last = out[out.length - 1]; if (last?.nodeType === 3) last.data += s; else out.push(document.createTextNode(s)); } else out.push(s); };
  for (const m of text.matchAll(INLINE)) {
    put(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1]) put(m[1]);
    else if (m[2]) put(h('code', {}, m[3].replace(/\n/g, ' ').replace(/^ (.*\S.*) $/, '$1')));
    else if (m[4]) put(embed(m[4], o));
    else if (m[5]) put(wiki(m[5], o));
    else if (m[7]) put(picture(safe(m[7]), m[6], 0, o));
    else if (m[8]) put(anchor(m[9].trim(), inline(m[8], { ...o, nolink: true }), m[0], o));
    else if (m[10]) put(web(m[10], m[10], o));
    else if (m[11]) { const end = /[.,;:!?'"*_]+$/.exec(m[11])?.[0] || ''; const url = m[11].slice(0, m[11].length - end.length); put(web(url, url, o)); put(end); } else if (m[12] || m[13]) put(h('strong', {}, inline(m[12] || m[13], o)));
    else if (m[14] || m[15]) put(h('em', {}, inline(m[14] || m[15], o)));
    else if (m[16]) put(h('s', {}, inline(m[16], o)));
    else if (m[17]) put(h('mark', {}, inline(m[17], o)));
    else put(h('br'));
  }
  put(text.slice(at));
  return out;
}
const web = (url, label, o) => (o.nolink ? h('span', {}, label) : h('a', { href: url, title: url, target: '_blank', rel: 'noopener noreferrer' }, label));
function anchor(url, label, raw, o) {
  if (/^https?:\/\//i.test(url)) return web(url, label, o);
  if (/^[a-z][\w+.-]*:/i.test(url) || url.startsWith('#')) return h('span', {}, label); // other kinds of address never open
  const name = safe(url).split('#')[0].replace(/\\/g, '/').split('/').pop().replace(/\.md$/i, '');
  const href = /\.md(#|$)/i.test(safe(url)) && name && !o.nolink ? o.wiki(name) : null;
  return href ? h('a', { href }, label) : h('span', { title: safe(url) }, label);
}
function wiki(inner, o) {
  const cut = inner.search(/\\?\|/);
  const target = (cut < 0 ? inner : inner.slice(0, cut)).trim();
  const label = cut < 0 ? '' : inner.slice(cut).replace(/^\\?\|/, '').trim();
  const [file, ...part] = target.split('#');
  const name = file.trim().replace(/\.md$/i, '').split('/').pop();
  const shown = label || (name ? name + (part.length ? ', ' + part.pop().replace(/^\^/, '') : '') : part.pop() || target);
  const href = name && !o.nolink ? o.wiki(name) : null;
  return href ? h('a', { class: 'md-wiki', href }, shown) : h('span', { class: 'md-wiki off' }, shown);
}
function embed(inner, o) {
  const [file, size] = inner.split(/\\?\|/).map((x) => x.trim());
  if (!IMG.test(file)) return wiki(inner, o);
  return picture(file, '', parseInt(size, 10) || 0, o);
}
function picture(src, alt, size, o) {
  const name = src.replace(/\\/g, '/').split('/').pop();
  const label = alt || name.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ');
  if (/^https?:/i.test(src)) return web(src, alt || 'Picture on ' + (/^https?:\/\/([^/]+)/i.exec(src)?.[1] || 'the web'), o);
  const gone = () => h('span', { class: 'md-gone' }, icon('eye', 16), 'Picture not found: ' + name);
  if (!o.lib) return gone();
  const url = '/api/library/asset?' + new URLSearchParams({ lib: o.lib, name });
  const img = h('img', { src: url, alt: label, loading: 'lazy', style: size ? { width: Math.min(size, 1200) + 'px' } : null });
  const el = h('a', { class: 'md-pic', href: url, target: '_blank', rel: 'noopener', title: label }, img);
  img.addEventListener('error', () => el.replaceWith(gone()));
  return el;
}
