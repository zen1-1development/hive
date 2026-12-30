'use strict';
// Small frontmatter reader/writer. Keys Hive does not know (hooks, mcpServers, ...)
// are kept exactly as they were written, so saving never loses anything.

function split(text) {
  text = text.replace(/^\uFEFF/, '');
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  const eol = /\r\n/.test(m ? m[0] : text) ? '\r\n' : '\n';
  if (!m) return { entries: [], body: text, has: false, eol };
  const entries = [];
  for (const line of m[1].split(/\r?\n/)) {
    const k = /^([A-Za-z_][\w-]*)[ \t]*:(?=[ \t]|$)/.exec(line);
    if (k) entries.push({ key: k[1], lines: [line] });
    else if (entries.length) entries[entries.length - 1].lines.push(line);
    else entries.push({ key: null, lines: [line] });
  }
  // Comments between two settings stand alone, so changing one setting never takes them along.
  const apart = [];
  for (const e of entries) {
    let cut = e.lines.length;
    while (e.key && cut > 1 && /^(#|\s*$)/.test(e.lines[cut - 1])) cut--;
    const tail = e.lines.splice(cut);
    apart.push(e);
    if (tail.length) apart.push({ key: null, lines: tail });
  }
  const body = text.slice(m[0].length);
  return { entries: apart, body, asRead: body, has: true, eol };
}

function scalar(s) {
  s = s.trim();
  if (s.startsWith('"')) {
    const end = /^"((?:[^"\\]|\\.)*)"/.exec(s);
    if (end) { try { return JSON.parse(end[0]); } catch { return end[1]; } }
  }
  if (s.startsWith("'")) {
    const end = /^'((?:[^']|'')*)'/.exec(s);
    if (end) return end[1].replace(/''/g, "'");
  }
  return s.replace(/\s#.*$/, '').trimEnd();
}

function splitList(s) {
  // Commas inside brackets or quotes do not separate items: Agent(a, b), Read
  const out = [];
  let cur = '', depth = 0, quote = '';
  for (const c of s) {
    if (quote) { if (c === quote) quote = ''; cur += c; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ',' && depth <= 0) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map(scalar).filter(Boolean);
}

function valueOf(entry) {
  const first = entry.lines[0].replace(/^[^:]*:[ \t]*/, '');
  const rest = entry.lines.slice(1);
  if (/^[|>][+-]?\d*\s*(#.*)?$/.test(first.trim())) {
    const pad = Math.min(...rest.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)[0].length));
    const lines = rest.map((l) => l.slice(Number.isFinite(pad) ? pad : 0));
    return first.trim()[0] === '|' ? lines.join('\n').trimEnd() : lines.join(' ').replace(/\s+/g, ' ').trim();
  }
  if (!first.trim() && rest.some((l) => /^\s*-\s+/.test(l))) {
    return rest.filter((l) => /^\s*-\s+/.test(l)).map((l) => scalar(l.replace(/^\s*-\s+/, '')));
  }
  if (/^\[.*\]\s*$/.test(first)) return splitList(first.trim().slice(1, -1));
  const folded = rest.filter((l) => l.trim());
  return scalar(folded.length && !/^\s*[\w-]+:/.test(folded[0]) ? [first, ...folded.map((l) => l.trim())].join(' ') : first);
}

function get(doc, key) {
  const e = doc.entries.find((x) => x.key === key);
  return e ? valueOf(e) : undefined;
}

function list(v) {
  if (v === undefined || v === null || v === '') return [];
  return Array.isArray(v) ? v : splitList(String(v));
}

function quote(v) {
  const s = String(v);
  const plain = /^[A-Za-z0-9(/.]/.test(s) && !/:(\s|$)|\s#|[\r\n\t]|["\\]|\s$/.test(s) && !/^(true|false|null|yes|no|on|off|~)$/i.test(s) && !/^[\d.]+$/.test(s);
  return plain ? s : JSON.stringify(s);
}

// value: undefined/''/[] removes the key. Arrays are written as "a, b" or "[a, b]".
function set(doc, key, value, style) {
  const at = doc.entries.findIndex((x) => x.key === key);
  const empty = value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);
  if (empty) { if (at >= 0) doc.entries.splice(at, 1); return doc; }
  if (at >= 0) {
    const old = valueOf(doc.entries[at]);
    const same = Array.isArray(value) ? JSON.stringify(list(old)) === JSON.stringify(value) : String(old) === String(value);
    if (same) return doc;
  }
  let text;
  if (Array.isArray(value)) text = style === 'flow' ? '[' + value.map(quote).join(', ') + ']' : value.join(', ');
  else if (typeof value === 'number' || typeof value === 'boolean') text = String(value);
  else text = quote(value);
  const entry = { key, lines: [`${key}: ${text}`] };
  if (at >= 0) doc.entries[at] = entry; else doc.entries.push(entry);
  return doc;
}

// A body nobody touched goes back exactly as it was read.
function join(doc) {
  const nl = doc.eol === '\r\n' ? '\r\n' : '\n';
  const head = doc.entries.flatMap((e) => e.lines).join('\n');
  if (doc.has && doc.asRead !== undefined && doc.body === doc.asRead) return `---${nl}${head.replace(/\n/g, nl)}${nl}---${nl}${doc.body}`;
  const body = doc.body.replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd();
  const text = `---\n${head}\n---\n\n${body}\n`;
  return doc.eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
}

/* ---------- the team inside a tools list: Agent(a, b) ----------
   "Agent" alone means any agent. "Task" is its older name and works the same. */
const TEAM = /^(Agent|Task)(?:\((.*)\))?$/s;
const isTeam = (tool) => TEAM.test(tool);
// { word, any, names } of the first Agent entry, or null.
function teamIn(tools) {
  const hits = tools.map((t) => TEAM.exec(t)).filter(Boolean);
  if (!hits.length) return null;
  return { word: hits[0][1], any: hits.some((m) => m[2] === undefined), names: [...new Set(hits.flatMap((m) => splitList(m[2] || '')))] };
}
// Puts a team in a tools list. Names Hive did not put there stay, and so does every other tool, in its place.
function withTeam(tools, before, now) {
  const has = teamIn(tools);
  if (has?.any) return [...tools];
  const names = [...new Set([...(has ? has.names.filter((n) => !before.includes(n)) : []), ...now])];
  const entry = names.length ? [`${has?.word || 'Agent'}(${names.join(', ')})`] : [];
  const at = tools.findIndex(isTeam);
  const rest = tools.filter((t) => !isTeam(t));
  return at < 0 ? [...rest, ...entry] : [...tools.slice(0, at).filter((t) => !isTeam(t)), ...entry, ...tools.slice(at + 1).filter((t) => !isTeam(t))];
}
// "tools: []" means no tools at all, while no tools line means every tool. Never slide from one into the other.
function setNone(doc, key) {
  const entry = { key, lines: [`${key}: []`] };
  const at = doc.entries.findIndex((x) => x.key === key);
  if (at >= 0) doc.entries[at] = entry; else doc.entries.push(entry);
}

module.exports = { split, get, set, list, join, isTeam, teamIn, withTeam, setNone };
