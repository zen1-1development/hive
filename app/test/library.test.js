'use strict';
// The library: adding files, text and web pages, and everything that must not get in.
// Runs in this process against a made-up user folder. The only "website" is a small server on 127.0.0.1.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = fs.mkdtempSync(path.join(process.env.HIVE_TEST_ROOT || os.tmpdir(), 'hive-library-'));
Object.assign(process.env, { HIVE_USER: path.join(ROOT, 'user'), HIVE_HOME: path.join(ROOT, 'Hive'), HIVE_DRY: '1', HIVE_STAY: '1' });
const HOME = process.env.HIVE_HOME;
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const text = (f) => fs.readFileSync(f, 'utf8');
const VAULT = path.join(ROOT, 'vault');
put(path.join(VAULT, 'Beams.md'), '---\ntags: [vfx]\n---\n# Another heading\n\nA zigzag beam.\n');
put(path.join(HOME, 'memory', 'VFX', 'Layers.md'), '---\ntitle: Layers\n---\n\nEight.\n');
// Settings as Hive 2.0.2 wrote them: one linked folder, no "own", no Library page.
put(path.join(HOME, 'data', 'settings.json'), JSON.stringify({ look: { theme: 'hive', nav: ['home', 'agents', 'memory'] }, projects: [], libraries: [{ id: 'aaaaaaaaaa', name: 'Vault', path: VAULT }], icons: {}, crew: {} }));

const K = require('../lib/knowledge');
const S = require('../lib/store');
const settings = require('../lib/settings');
const memory = require('../lib/memory');
const agents = require('../lib/agents');
const post = async (name, b) => K.routes.POST['/api/knowledge/' + name](b);
const look = async (library, id) => K.routes.GET['/api/knowledge/look']({ library, id });
const refused = async (p, re, status = 400) => { let e; try { await (typeof p === 'function' ? p() : p); } catch (x) { e = x; } assert.ok(e instanceof S.Fail, `should be refused, got ${e && e.stack}`); assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return e; };
const file = (name, bytes, more) => post('add/file', { name, data: Buffer.from(bytes).toString('base64'), ...more });
const libs = () => settings.get().libraries;
const stateOf = (id) => K.state().libraries.find((l) => l.id === id);
const until = async (ok) => { for (let i = 0; i < 100; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 30)); } assert.fail('it never happened'); };

test.after(() => fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/* ---------- making files ---------- */
function zip(files, { lie, twice, flag } = {}) {
  const parts = [], dir = [];
  let at = 0;
  const list = Object.entries(files).flatMap((x) => (twice === x[0] ? [x, x] : [x]));
  for (const [name, content] of list) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content), n = Buffer.from(name), data = zlib.deflateRawSync(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(flag || 0, 8); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(zlib.crc32(raw), 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(lie ?? raw.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, n, data); dir.push(entry, n);
    at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length, 8); end.writeUInt16LE(list.length, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const word = (body, more) => zip({ 'word/document.xml': `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`, ...more });
const p = (t, pr = '', r = '') => `<w:p><w:pPr>${pr}</w:pPr><w:r><w:rPr>${r}</w:rPr><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;

// A small PDF: objects are strings, or [dictionary, stream] pairs.
function pdf(objs, trailer = '/Root 1 0 R') {
  const parts = ['%PDF-1.7\n'];
  objs.forEach((o, i) => {
    if (typeof o === 'string') parts.push(`${i + 1} 0 obj\n${o}\nendobj\n`);
    else { const data = Buffer.isBuffer(o[1]) ? o[1] : Buffer.from(o[1], 'latin1'); parts.push(`${i + 1} 0 obj\n<<${o[0]} /Length ${data.length}>>\nstream\n`, data, '\nendstream\nendobj\n'); }
  });
  parts.push(`trailer\n<<${trailer}>>\n%%EOF`);
  return Buffer.concat(parts.map((x) => (Buffer.isBuffer(x) ? x : Buffer.from(x, 'latin1'))));
}
const onePage = (content, font, more = []) => pdf(['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', Array.isArray(content) ? content : ['', content], font, ...more]);
const HELV = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>';
const WORDS = 'BT /F1 20 Tf 72 720 Td (Egg timings) Tj /F1 11 Tf 0 -40 Td (The first shake takes 0.4 seconds and is small, so) Tj 0 -14 Td (nobody expects what comes after it. Caf\\351 \\(ok\\).) Tj 0 -30 Td [(Sec)-20(ond)-400(part)] TJ ET';

/* ---------- old data ---------- */
test('a linked folder from 2.0.2 works as before, and is only read', async () => {
  memory.loadLibraries();
  await until(() => memory.libraryState()[0].status === 'ready');
  const l = memory.libraryState()[0];
  assert.deepEqual([l.id, l.name, l.count, l.own], ['aaaaaaaaaa', 'Vault', 1, undefined]);
  const [n] = memory.libraryNotes({ lib: l.id });
  assert.equal(n.title, 'Beams', 'the file name, not the heading');
  assert.equal(memory.libraryNote(l.id, 'beams').title, 'Beams');
  const before = text(path.join(VAULT, 'Beams.md'));
  for (const [name, b] of [['save', { id: n.id, title: 'x', text: 'x' }], ['delete', { id: n.id }], ['again', { id: n.id }], ['rename', { name: 'x' }], ['remove', {}], ['add/text', { text: 'x' }], ['add/file', { name: 'a.txt', data: 'eA==' }], ['add/link', { address: 'https://example.com' }]]) await refused(post(name, { library: l.id, ...b }), /only reads/);
  assert.equal(text(path.join(VAULT, 'Beams.md')), before);
  assert.deepEqual(fs.readdirSync(VAULT), ['Beams.md']);
  assert.ok(!fs.existsSync(path.join(HOME, 'library')), 'nothing is made before something is added');
  assert.deepEqual(stateOf(l.id), { id: l.id, count: 1, chars: memory.libraryNote(l.id, n.id).body.length, agents: [] });
  assert.equal(memory.list().length, 1);
});

/* ---------- adding ---------- */
let mine;
test('the first thing somebody adds makes a library', async () => {
  const r = await post('add/text', { text: '# Shop rules\n\nNo timers that lie. Zirconium.\n' });
  mine = r.library;
  assert.equal(r.made, true);
  assert.deepEqual([r.title, r.kind, r.chars], ['Shop rules', 'text', 44]);
  const lib = libs().find((l) => l.id === mine);
  assert.deepEqual([lib.name, lib.own, lib.path], ['My library', true, path.join(HOME, 'library', 'My library')]);
  const saved = text(path.join(lib.path, 'Shop rules.md'));
  assert.match(saved, /^---\ntitle: Shop rules\nkind: text\nadded: "?\d{4}-\d\d-\d\d"?\nupdated: "?\d{4}-\d\d-\d\d"?\n---\n\n# Shop rules/);
  assert.equal(memory.search('zirconium')[0].title, 'Shop rules', 'agents find it');
  assert.match(memory.libraryNote(mine, r.id).body, /Zirconium/);
  assert.equal((await post('add/text', { text: '# Shop rules\n\nNo timers that lie. Zirconium.' })).same, true, 'not twice');
  await refused(post('add/text', { text: ' \n\u200b' }), /no text/);
  const s = stateOf(mine);
  assert.deepEqual([s.count, s.chars], [1, 44]);
});

test('files: text, code, Markdown, tables of data and web pages', async () => {
  const lua = 'local a = 1 * 2 * 3\n-- ``` in a comment\nreturn a';
  let r = await file('PetService.luau', lua);
  assert.equal(r.library, mine);
  assert.equal((await look(mine, r.id)).text, '````luau\n' + lua + '\n````', 'a script can not end its own code block');
  assert.equal(r.title, 'PetService.luau');
  assert.equal(text(path.join(HOME, 'library', 'My library', '.files', 'PetService.luau.luau')), lua);
  r = await file('notes.md', '---\ntitle: Real title\ntags: [a, "#b"]\nhooks: x\n---\n\n# Hi\n\nBody');
  assert.deepEqual([r.title, r.tags, (await look(mine, r.id)).text], ['Real title', ['a', 'b'], '# Hi\n\nBody']);
  assert.ok(!text((await look(mine, r.id)).file).includes('hooks'));
  r = await file('data.json', '{"a":1}');
  assert.equal((await look(mine, r.id)).text, '```json\n{"a":1}\n```');
  r = await file('odds.csv', 'pet;chance\r\ncat;70\r\n');
  assert.equal((await look(mine, r.id)).text, '```csv\npet;chance\ncat;70\n```');
  r = await file('old.txt', Buffer.from([0x43, 0x61, 0x66, 0xe9])); // windows-1252
  assert.equal((await look(mine, r.id)).text, 'Caf\u00e9');
  r = await file('wide.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Łódź', 'utf16le')]));
  assert.equal((await look(mine, r.id)).text, 'Łódź');
  r = await file('odd.stuff', 'plain words');
  assert.match((await look(mine, r.id)).text, /^```stuff\nplain words/);
  assert.equal(memory.libraryNotes({ lib: mine }).find((n) => n.title === 'Real title').kind, 'file');
  await refused(file('empty.txt', ''), /empty/);
  await refused(file('x.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0])), /picture/);
  await refused(file('x.txt', Buffer.from([1, 0, 2, 0, 0, 0, 9, 200, 0, 0])), /not a text file/);
  await refused(file('cyr.txt', Buffer.from('cff0e8e2e5f220eceef020f2e5eaf1f2', 'hex')), /alphabet/);
  await refused(file('x.xlsx', 'PK'), /\.csv/);
  await refused(file('x.rbxl', '<roblox!'), /\.lua/);
  await refused(post('add/file', { name: 'x.txt' }), /did not arrive/);
  await refused(post('add/file', { name: 'x.txt', data: Buffer.alloc(20 * 1024 * 1024 + 1, 97).toString('base64') }), /20 MB/);
});

test('signs that hide or turn text are taken out', () => {
  const r = K.readFile(Buffer.from('a\u202eb\u{e0041}c\u200bd\u0007 \u00e9\r\nx'), 'a.txt');
  assert.equal(r.text, 'abcd \u00e9\nx');
});

test('very long text is cut, and says so', async () => {
  const r = await file('long.txt', 'word word\n'.repeat(130000));
  assert.equal(r.total, 1299999);
  assert.ok(r.chars <= 1e6 && r.chars > 9e5);
  assert.match(r.notes.join(), /1,299,999 characters. The first/);
  await post('delete', { library: mine, id: r.id });
});

test('file names stay inside the library folder', async () => {
  const lib = libs().find((l) => l.id === mine);
  const names = ['..\\..\\evil.txt', '../../evil.txt', 'C:\\Windows\\evil.txt', '\\\\server\\x\\evil.txt', 'a:stream.txt', 'con.txt', 'aux', '..', '.', '...', '.files', 'nul.txt', 'x'.repeat(400) + '.txt', 'trail. .txt', '%2e%2e%2fevil.txt', 'a\0b.txt', '<b>.txt'];
  for (const [i, name] of names.entries()) {
    const r = await file(name, 'thing number ' + i);
    const t = await look(mine, r.id);
    assert.equal(path.dirname(t.file), lib.path, name);
    assert.ok(t.original, name);
  }
  const outside = fs.readdirSync(ROOT).sort();
  assert.deepEqual(outside, ['Hive', 'vault']);
  assert.deepEqual(fs.readdirSync(path.join(HOME, 'library')), ['My library']);
  assert.ok(fs.readdirSync(lib.path).every((n) => n === '.files' || n.endsWith('.md')));
  for (const name of ['../x', '..', 'a/b', 'C:\\x', '.hidden', ' . ']) { try { await post('new', { name }); } catch (e) { assert.ok(e instanceof S.Fail); } }
  assert.ok(libs().filter((l) => l.own).every((l) => path.dirname(l.path) === path.join(HOME, 'library')));
  // A text file whose own settings point somewhere else.
  put(path.join(lib.path, 'Planted.md'), '---\ntitle: Planted\nkind: file\nfile: ../../data/settings.json\n---\n\nx\n');
  await until(() => memory.libraryNotes({ lib: mine }).some((n) => n.title === 'Planted') || (memory.libraryState(), false));
  const n = memory.libraryNotes({ lib: mine }).find((x) => x.title === 'Planted');
  assert.equal((await look(mine, n.id)).original, false);
  await refused(post('again', { library: mine, id: n.id }), /nothing to read again/);
  await post('delete', { library: mine, id: n.id });
  assert.ok(fs.existsSync(path.join(HOME, 'data', 'settings.json')));
  await refused(post('add/text', { library: '../x', text: 'x' }), null, 404);
});

/* ---------- web pages as text ---------- */
test('HTML becomes plain Markdown, without menus, code or hidden words', () => {
  const r = K.html(`<!doctype html><title>Beams | Docs</title><script>x("</p>")</script><body class="has-sidebar"><header><nav>Top</nav></header><nav>Menu</nav><div class=sidebar>Side</div>
<main><h1>Beams <a href="#b">#</a></h1><p>A <b>beam</b> joins &amp; <i>links</i> two <code>Attachment</code>s. 10<sup>6</sup> <a href="javascript:alert(1)">click</a><p>&lt;script&gt;alert(1)&lt;/script&gt; * star
<div hidden>secret one</div><p style="display: none">secret two</p><span aria-hidden="true">secret three</span><!-- secret four -->
<h2>Steps</h2><ol><li>First<ul><li>inner a<li>inner b</ul><li><p>Second</p><pre><code class="language-lua">local b = 1
b.x = 2</code></pre></ol><table><tr><th>Name<th>Value<tr><td rowspan=2>Width<td>1 | 2<tr><td>3</table>
<blockquote><p>Mind the gap</p></blockquote><img src=x onerror=alert(1)><iframe src=x>frame</iframe><svg><text>pic</text></svg></main><footer>Foot</footer>`, 'x');
  assert.equal(r.title, 'Beams');
  assert.equal(r.text, ['# Beams', 'A **beam** joins & *links* two `Attachment`s. 10^6 click', '<script>alert(1)</script> \\* star', '## Steps', '1. First\n   - inner a\n   - inner b\n2. Second\n\n   ```luau\n   local b = 1\n   b.x = 2\n   ```', '| Name | Value |\n| --- | --- |\n| Width | 1 \\| 2 |\n| Width | 3 |', '> Mind the gap'].join('\n\n'));
  assert.throws(() => K.html('<title>App</title><div id="root"></div><script src=a.js></script><noscript>Enable JavaScript</noscript>', 'x'), /put together by scripts/);
  assert.throws(() => K.html('<p> </p>', 'x'), /no readable text/);
  assert.equal(K.html('<p>Short page</p>', 'x').text, 'Short page');
});
test('broken and hostile HTML ends quickly', () => {
  const t = Date.now();
  assert.match(K.html('<div>'.repeat(200000) + 'deep words', 'x').text, /deep words/);
  assert.match(K.html('<b><p>'.repeat(50000) + 'x < y <', 'x').text, /x < y/);
  K.html('<p>a</p>' + '<a b="'.repeat(20000), 'x');
  K.html('<p>words here</p><table>' + '<tr><td rowspan=999999 colspan=999999>x'.repeat(200) + '</table>', 'x');
  assert.ok(Date.now() - t < 15000, `${Date.now() - t} ms`);
});

/* ---------- Word ---------- */
test('Word documents: headings, lists, tables, and only the text people see', async () => {
  const b = word(p('Pet plan', '<w:pStyle w:val="berschrift1"/>') + p('Bold', '', '<w:b/>') + `<w:p><w:r><w:t>a &lt;b&gt; &#233; 2*3</w:t></w:r><w:r><w:br/><w:t>next</w:t></w:r></w:p>`
    + p('one', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="7"/></w:numPr>') + p('two', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="7"/></w:numPr>') + p('dot', '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="8"/></w:numPr>')
    + p('hidden words', '', '<w:vanish/>') + '<w:p><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:r><w:instrText>FIELD</w:instrText></w:r></w:p>'
    + `<w:tbl><w:tr><w:tc>${p('Pet')}</w:tc><w:tc>${p('Odds')}</w:tc></w:tr><w:tr><w:tc>${p('Cat')}</w:tc><w:tc>${p('7|0')}${p('%')}</w:tc></w:tr></w:tbl>`, {
    'word/styles.xml': `<w:styles ${W}><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/></w:style></w:styles>`,
    'word/numbering.xml': `<w:numbering ${W}><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="8"><w:abstractNumId w:val="2"/></w:num></w:numbering>`,
    '../../../evil.txt': 'out', 'word/../../evil2.xml': 'out', 'C:\\evil3.xml': 'out' });
  const r = await file('Pet_plan.docx', b);
  assert.equal(r.title, 'Pet plan');
  assert.equal((await look(mine, r.id)).text, ['# Pet plan', '**Bold**', 'a <b> \u00e9 2\\*3\nnext', '1. one\n2. two\n   - dot', '| Pet | Odds |\n| --- | --- |\n| Cat | 7\\|0<br>% |'].join('\n\n'));
  assert.match(r.notes.join(), /struck out/);
  assert.ok(!fs.existsSync(path.join(ROOT, 'evil.txt')) && !JSON.stringify(fs.readdirSync(HOME, { recursive: true })).includes('evil2'));
  // Word on the web calls the part document2.xml.
  assert.equal(K.docx(zip({ '_rels/.rels': '<Relationships><Relationship Target="word/document2.xml"/></Relationships>', 'word/document2.xml': `<w:document ${W}><w:body>${p('Second name')}</w:body></w:document>` })).text, 'Second name');
});
test('a zip that is a bomb, locked, damaged or strange is refused', async () => {
  const t = Date.now();
  await refused(file('bomb.docx', zip({ 'word/document.xml': Buffer.alloc(200e6, 32) }, { lie: 10 })), /unpacks into far more/);
  await refused(file('honest-bomb.docx', zip({ 'word/document.xml': Buffer.alloc(90e6, 32) })), /unpacks into far more/);
  assert.ok(Date.now() - t < 20000);
  assert.throws(() => K.docx(zip(Object.fromEntries(Array.from({ length: 4500 }, (_, i) => ['f' + i, ''])))), /unpacks into far more/);
  assert.throws(() => K.docx(zip({ 'word/document.xml': 'x' }, { twice: 'word/document.xml' })), /damaged/);
  assert.throws(() => K.docx(zip({ 'word/document.xml': 'x' }, { flag: 1 })), /password/);
  assert.throws(() => K.docx(Buffer.from('PK nothing here')), /damaged/);
  assert.throws(() => K.docx(zip({ 'other.xml': 'x' })), /not a Word document/);
  const good = word(p('fine words')), hurt = Buffer.from(good);
  hurt[80] ^= 0xff;
  assert.throws(() => K.docx(hurt), /damaged/);
  assert.throws(() => K.docx(good.subarray(0, good.length - 60)), /damaged/);
  assert.throws(() => K.docx(word('<!DOCTYPE x [<!ENTITY a "b">]>' + p('&a;'))), /never writes/);
  assert.throws(() => K.docx(word(p(''))), /no readable text/);
  await refused(file('old.docx', Buffer.from('d0cf11e0a1b11ae100000000', 'hex')), /password/);
  await refused(file('old.doc', Buffer.from('d0cf11e0a1b11ae100000000', 'hex')), /\.docx/);
});

/* ---------- PDF ---------- */
test('a PDF with real text is read in order, with headings and joined lines', async () => {
  const r = await file('Egg.pdf', onePage(['/Filter/FlateDecode', zlib.deflateSync(Buffer.from(WORDS))], HELV));
  assert.equal(r.pages, 1);
  assert.equal((await look(mine, r.id)).text, '# Egg timings\n\nThe first shake takes 0.4 seconds and is small, so nobody expects what comes after it. Caf\u00e9 (ok).\n\nSecond part');
});
test('PDF letters are found through ToUnicode, names, ObjStm, ASCII85 and forms', () => {
  // Two bytes a letter, shifted by three, with the true letters in ToUnicode.
  const hex = (s) => [...s].map((c) => (c.charCodeAt(0) + 3).toString(16).padStart(4, '0')).join('');
  const map = '/CIDInit begincmap 1 begincodespacerange <0000> <ffff> endcodespacerange 2 beginbfrange <0023> <0040> <0020> <0041> <0100> <003e> endbfrange 1 beginbfchar <0200> <00660069> endbfchar endcmap';
  const cid = onePage(`BT /F1 12 Tf 50 700 Td <${hex('Hidden behind numbers: ')}> Tj <0200> Tj <${hex('ne words.')}> Tj ET`, '<</Type/Font/Subtype/Type0/BaseFont/AB+Font/Encoding/Identity-H/ToUnicode 6 0 R/DescendantFonts[7 0 R]>>', [['', map], '<</Type/Font/Subtype/CIDFontType2/DW 500>>']);
  assert.equal(K.pdf(cid).text, 'Hidden behind numbers: fine words.');
  // Letters by name, the way TeX writes them.
  const names = onePage('BT /F1 12 Tf 50 700 Td (\\001\\002\\003 a letter by its name, \\004\\005) Tj ET', '<</Type/Font/Subtype/Type1/BaseFont/CMR10/Encoding<</Differences[1/ffi/Scaron/uni0416/quotedblleft/bullet 32/space 44/comma 97/a/b/c/d/e 105/i 108/l/m/n 114/r/s/t 121/y]>>>>');
  assert.equal(K.pdf(names).text, 'ffi\u0160\u0416 a letter by its name, \u201c\u2022');
  // Objects packed in a stream, the page text as ASCII85, and a form inside the page.
  const inner = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>/XObject<</X 7 0 R>>>>>>'];
  const head = inner.map((o, i) => `${i + 1} ${inner.slice(0, i).join(' ').length + (i ? 1 : 0)}`).join(' ') + ' ';
  const a85 = (s) => { let out = ''; const b = Buffer.from(s); for (let i = 0; i < b.length; i += 4) { const n = Math.min(4, b.length - i); let v = 0; for (let k = 0; k < 4; k++) v = v * 256 + (b[i + k] || 0); let t = ''; for (let k = 0; k < 5; k++) { t = String.fromCharCode(33 + (v % 85)) + t; v = Math.floor(v / 85); } out += n < 4 ? t.slice(0, n + 1) : v === 0 && t === '!!!!!' ? 'z' : t; } return out + '~>'; };
  const packed = pdf(['null', 'null', 'null', ['/Filter/ASCII85Decode', a85('BT /F1 12 Tf 50 700 Td (Words on the page itself.) Tj ET /X Do /Artifact BMC BT /F1 12 Tf 50 20 Td (page 1 of 1) Tj ET EMC')], HELV, ['/Type/ObjStm/N 3/First ' + head.length + '/Filter/FlateDecode', zlib.deflateSync(Buffer.from(head + inner.join(' ')))], ['/Type/XObject/Subtype/Form/Matrix[1 0 0 1 0 -60]', 'BT /F1 12 Tf 50 700 Td (Words in a form.) Tj ET /X Do']]);
  assert.equal(K.pdf(packed).text, 'Words on the page itself.\n\nWords in a form.');
});
test('a PDF without readable text says so, and nothing garbled is saved', async () => {
  const before = stateOf(mine).count;
  await refused(file('scan.pdf', onePage('q 600 0 0 800 0 0 cm /Im1 Do Q', HELV)), /No readable text.*scan/);
  // Numbers without a meaning: no ToUnicode, and signs from the font's own list.
  const secret = onePage(`BT /F1 12 Tf 50 700 Td <${'0024002500260027'.repeat(20)}> Tj ET`, '<</Type/Font/Subtype/Type0/BaseFont/AB+Font/Encoding/Identity-H/DescendantFonts[6 0 R]>>', ['<</Type/Font/Subtype/CIDFontType2>>']);
  await refused(file('coded.pdf', secret), /which letters/);
  const own = onePage(`BT /F1 12 Tf 50 700 Td (${'ABCDEFGH'.repeat(20)}) Tj ET`, '<</Type/Font/Subtype/TrueType/BaseFont/AB+Font/FontDescriptor 6 0 R>>', ['<</Type/FontDescriptor/Flags 4/FontFile2 7 0 R>>', ['', 'x']]);
  await refused(file('own.pdf', own), /which letters/);
  // Letters swapped on purpose.
  const swapped = 'Wkh iluvw vkdnh wdnhv irxu whqwkv ri d vhfrqg dqg wkh vhfrqg rqh odvwv orqjhu '.repeat(8).replace(/[aeiouy]/g, 'x');
  await refused(file('swapped.pdf', onePage(`BT /F1 12 Tf 50 700 Td (${swapped}) Tj ET`, HELV)), /which letters/);
  await refused(file('locked.pdf', pdf(['<</Type/Catalog>>'], '/Root 1 0 R/Encrypt 2 0 R')), /locked/);
  await refused(file('cut.pdf', '%PDF-1.4\n1 0 obj <</Type'), /damaged/);
  await refused(file('fake.pdf', 'not a pdf at all'), /not a PDF/);
  await refused(file('bomb.pdf', onePage(['/Filter/FlateDecode', zlib.deflateSync(Buffer.alloc(120e6, 32))], HELV)), /unpacks into far more/);
  assert.equal(stateOf(mine).count, before);
  // One good page and one scan: the good one is kept, and the other is counted.
  const two = pdf(['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R 6 0 R 3 0 R 2 0 R]/Count 2>>', '<</Type/Page/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', ['', 'BT /F1 12 Tf 50 700 Td (This page has words that count.) Tj ET'], HELV, '<</Type/Page/Contents 7 0 R>>', ['', 'q Q']]);
  assert.deepEqual([K.pdf(two).text, K.pdf(two).notes], ['This page has words that count.', ['1 of 2 pages had no readable text, for example because they are pictures.']]);
});

// Each of these once ended the whole engine, so a process of its own reads them. It must still be there to answer.
test('files that grow without end are refused, and Hive goes on', async () => {
  const row = (t, n = 59e6) => Buffer.alloc(n, t), flate = (d) => ['/Filter/FlateDecode', zlib.deflateSync(d)], twice = (d, f) => [`/Filter[/FlateDecode/${f}]`, zlib.deflateSync(d)];
  const heavy = {
    'z.pdf': onePage(twice(row('z'), 'ASCII85Decode'), HELV), 'small.pdf': onePage(twice(row('z', 30e6), 'ASCII85Decode'), HELV), 'raw.pdf': onePage(['/Filter/ASCII85Decode', row('z', 19e6)], HELV),
    'run.pdf': onePage(twice(row(Buffer.from([129, 97])), 'RunLengthDecode'), HELV), 'lzw.pdf': onePage(twice(row(0), 'LZWDecode'), HELV), 'hex.pdf': onePage(twice(row('61'), 'ASCIIHexDecode'), HELV),
    'letters.pdf': onePage(flate(Buffer.concat([Buffer.from('BT /F1 1 Tf ('), row('a'), Buffer.from(') Tj ET')])), HELV), 'list.pdf': onePage(flate(Buffer.concat([Buffer.from('['), row('1 ')])), HELV),
    'marks.pdf': onePage(flate(row('/A BMC ')), HELV), 'same.pdf': pdf(['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', `<</Type/Page/Contents[${'4 0 R '.repeat(5000)}]>>`, ['', row('q ', 9e6)]]),
    'stars.html': row('*', 19e6), 'smaller.html': row('< ', 19e6), 'quotes.html': '<blockquote>'.repeat(190) + 'a<br>'.repeat(5e5), 'rows.html': `<table><tr><td rowspan=500>${'a'.repeat(9e5)}<td>b${'<tr><td>c<td>d'.repeat(5000)}`,
    'stars.docx': word(p('*'.repeat(58e6))), 'cells.docx': word('<w:tbl><w:tr>' + '<w:tc><w:gridSpan w:val="40"/></w:tc>'.repeat(1.5e6)), 'tabs.docx': word('<w:p><w:r><w:t>a</w:t>' + '<w:tab/>'.repeat(7e6) + '</w:r></w:p>'),
    'prefix.docx': zip({ 'word/document.xml': `<a:document ${W.replace('xmlns:w', 'xmlns:a')}>${'<a:p>'.repeat(11e6)}` }),
  };
  const dir = path.join(ROOT, 'vault', '.heavy');
  for (const [name, b] of Object.entries(heavy)) put(path.join(dir, name), b);
  const read = `const fs=require('fs'),K=require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'knowledge.js'))});(async()=>{for(const name of process.argv.slice(1))await K.routes.POST['/api/knowledge/add/file']({name,data:fs.readFileSync(require('path').join(${JSON.stringify(dir)},name)).toString('base64')}).then((r)=>console.log(name,'added',r.chars),(e)=>console.log(name,e.status,e.message));console.log('still here')})()`;
  const names = Object.keys(heavy), half = Math.ceil(names.length / 2);
  try {
    const said = await Promise.all([names.slice(0, half), names.slice(half)].map((list, i) => new Promise((ok) => {
      const c = spawn(process.execPath, ['-e', read, ...list], { env: { ...process.env, HIVE_HOME: path.join(ROOT, 'Hive', 'heavy' + i) }, stdio: ['ignore', 'pipe', 'ignore'] });
      let o = ''; c.stdout.on('data', (d) => { o += d; }); c.on('exit', (code) => ok({ code, o }));
    })));
    for (const { code, o } of said) assert.ok(code === 0 && o.includes('still here'), `exit ${code} after:\n${o}`);
    const all = said.map((x) => x.o).join('');
    for (const name of ['z.pdf', 'small.pdf', 'raw.pdf', 'run.pdf', 'same.pdf']) assert.match(all, new RegExp(`${name} 400 This file unpacks into far more`));
    assert.ok(!/ 500 | undefined /.test(all), all);
  } finally { for (const x of [dir, path.join(HOME, 'heavy0'), path.join(HOME, 'heavy1')]) fs.rmSync(x, { recursive: true, force: true }); }
});
test('PDF streams packed as LZW and run lengths are still read right', () => {
  const words = 'BT /F1 12 Tf 50 700 Td (Tick tock tick tock, aaaaaaaaaaaaaaaaaaaaaaaa, tick tock.) Tj ET ' + 'q Q '.repeat(3000);
  const lzw = (s) => { // the plain way to write it, with a table of texts
    const bits = []; let table, next, width, cur = '';
    const say = (c) => { for (let i = width - 1; i >= 0; i--) bits.push((c >> i) & 1); }, reset = () => { table = new Map(Array.from({ length: 256 }, (_, i) => [String.fromCharCode(i), i])); next = 258; };
    width = 9; reset(); say(256);
    for (const c of s) {
      if (table.has(cur + c)) { cur += c; continue; }
      say(table.get(cur)); table.set(cur + c, next++); cur = c;
      width = next >= 2048 ? 12 : next >= 1024 ? 11 : next >= 512 ? 10 : 9;
      if (next === 4095) { say(table.get(cur)); cur = ''; say(256); reset(); width = 9; }
    }
    if (cur) say(table.get(cur));
    say(257);
    return Buffer.from(bits.join('').match(/.{1,8}/g).map((x) => parseInt(x.padEnd(8, '0'), 2)));
  };
  const want = 'Tick tock tick tock, aaaaaaaaaaaaaaaaaaaaaaaa, tick tock.';
  assert.equal(K.pdf(onePage(['/Filter/LZWDecode', lzw(words)], HELV)).text, want);
  const runs = Buffer.concat([...words.match(/[^]{1,100}/g).flatMap((x) => [Buffer.from([x.length - 1]), Buffer.from(x)]), Buffer.from([250, 32, 128, 9, 9])]);
  assert.equal(K.pdf(onePage(['/Filter/RunLengthDecode', runs], HELV)).text, want);
  assert.equal(K.pdf(onePage(['/Filter/ASCIIHexDecode', Buffer.from(words).toString('hex') + '>'], HELV)).text, want);
  assert.equal(K.pdf(onePage('BT /F1 12 Tf 50 700 Td (A \\(nested (and \\\\ closed\\)) one\\054 split \\\nover lines) Tj ET', HELV)).text, 'A (nested (and \\ closed)) one, split over lines');
});

/* ---------- the web ---------- */
test('addresses on this PC and in private networks are refused in every form', async () => {
  for (const ip of ['127.0.0.1', '127.9.9.9', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '192.0.0.8', '192.0.2.1', '198.18.0.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '::ffff:7f00:1', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b:1::1', '100::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%5', 'fec0::1', 'ff02::1', '2001::1', '2001:db8::1', '2002:7f00:1::', '3fff::1', 'nonsense', '']) assert.equal(K.isPublic(ip), false, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001::1']) assert.equal(K.isPublic(ip), true, ip);
  for (const x of Object.values(os.networkInterfaces()).flat()) assert.equal(K.isPublic(x.address), false, 'this PC itself');

  let asked = 0;
  const was = K.wire.lookup;
  K.wire.lookup = async () => { asked++; return [{ address: '8.8.8.8' }]; };
  try {
    for (const a of ['http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[fd00::1]/', 'http://localhost/', 'http://LOCALHOST./', 'http://a.localhost/', 'http://router/', 'http://nas.local/', 'http://x.internal/', 'http://192.168.0.1:8080/', 'https://169.254.169.254/latest', 'http://\u0661\u0662\u0667.0.0.1/']) await refused(post('add/link', { address: a }), /own network|not a web address/);
    assert.equal(asked, 0);
    for (const a of ['ftp://example.com/x', 'file:///C:/Windows/win.ini', 'javascript:alert(1)', 'data:text/html,x', 'C:\\x', '', 'two words', 'https://user:pass@example.com/']) await refused(post('add/link', { address: a }));
    // A public name that leads home, alone or next to a public address.
    K.wire.lookup = async () => [{ address: '192.168.1.1' }];
    await refused(post('add/link', { address: 'https://rebind.example/' }), /own network/);
    K.wire.lookup = async () => [{ address: '8.8.8.8' }, { address: '::1' }];
    await refused(post('add/link', { address: 'https://rebind.example/' }), /own network/);
    K.wire.lookup = async () => [];
    await refused(post('add/link', { address: 'https://rebind.example/' }), /own network/);
    K.wire.lookup = async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); };
    await refused(post('add/link', { address: 'nothing.example' }), /no website called nothing\.example/);
  } finally { K.wire.lookup = was; }
});

test('web pages: added, redirected safely, got again, and never a second lookup', async () => {
  const seen = [];
  let page = '<title>Site</title><main><h1>Beam guide</h1><p>First version of the words about beams.</p></main>';
  const server = http.createServer((req, res) => {
    seen.push(req);
    const to = (l) => { res.writeHead(302, { location: l }); res.end(); };
    const u = req.url;
    if (u === '/guide') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'a=b' }); return res.end(page); }
    if (u === '/moved') return to('/guide');
    if (u === '/home') return to('http://inside.example/guide');
    if (u === '/number') return to('http://[::1]/');
    if (u === '/file') return to('file:///C:/Windows/win.ini');
    if (u.startsWith('/loop')) return to('/loop' + (+u.slice(5) + 1));
    if (u === '/four') return to('/three'); if (u === '/three') return to('/two'); if (u === '/two') return to('/moved');
    if (u === '/zip') { res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }); return res.end(zlib.gzipSync('<p>Packed words</p>')); }
    if (u === '/bomb') { res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }); return res.end(zlib.gzipSync(Buffer.alloc(50e6, 97))); }
    if (u === '/big') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(Buffer.alloc(6e6, 97)); }
    if (u === '/slow') { res.writeHead(200, { 'content-type': 'text/html' }); return res.write('<p>a'); }
    if (u === '/picture') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end('x'); }
    if (u === '/script') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<div id=root></div><script src=x></script>'); }
    if (u === '/raw/Pet.luau') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('return 1'); }
    if (u === '/doc.pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); return res.end(onePage(WORDS, HELV)); }
    if (u === '/latin') { res.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' }); return res.end(Buffer.from('<p>Caf\u00e9 words</p>', 'latin1')); }
    res.writeHead(u === '/no' ? 403 : 404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address(), at = `http://site.example:${port}`;
  const was = { ...K.wire };
  let lookups = [];
  // This pretend internet has one public place. The second time a name is asked for, it would lead somewhere else.
  K.wire.ok = (ip) => ip === '127.0.0.1';
  K.wire.lookup = async (host) => { lookups.push(host); return [{ address: host === 'inside.example' ? '10.0.0.5' : lookups.filter((x) => x === host).length > 1 ? '127.0.0.2' : '127.0.0.1' }]; };
  const again = () => { lookups = []; };
  try {
    const r = await post('add/link', { address: at + '/guide#part' });
    assert.deepEqual([r.title, r.kind, r.source], ['Beam guide', 'link', at + '/guide']);
    assert.deepEqual(lookups, ['site.example'], 'the name is asked for once, and the checked number is used');
    const h = seen[0].headers;
    assert.deepEqual([h.host, h['user-agent'], h.cookie, h.referer], [`site.example:${port}`, 'Hive', undefined, undefined]);
    const first = await look(mine, r.id);
    assert.equal(first.text, '# Beam guide\n\nFirst version of the words about beams.');

    again(); // the same page again, with a title and tags of one's own
    await post('save', { library: mine, id: r.id, title: 'My beams', tags: ['vfx'], mtime: first.mtime });
    page = page.replace('First', 'Second');
    const next = await post('again', { library: mine, id: r.id });
    assert.deepEqual([next.id, next.changed, next.title, next.tags], [r.id, true, 'My beams', ['vfx']]);
    assert.match((await look(mine, r.id)).text, /Second version/);
    page = '<div id=root></div><script></script>'; again();
    await refused(post('again', { library: mine, id: r.id }), /put together by scripts/);
    again(); K.wire.ok = () => false;
    await refused(post('again', { library: mine, id: r.id }), /own network/);
    K.wire.ok = (ip) => ip === '127.0.0.1';
    assert.match((await look(mine, r.id)).text, /Second version/, 'a failed update keeps the old text');
    page = '<main><h1>Beam guide</h1><p>Third version of the words.</p></main>'; again();
    assert.equal((await post('add/link', { address: at + '/guide' })).id, r.id, 'the same address is updated, not added twice');

    const get = (u) => { again(); let n = 0; const old = K.wire.lookup; K.wire.lookup = async (host) => { n++; return [{ address: host === 'inside.example' ? '10.0.0.5' : '127.0.0.1' }]; }; return K.getPage(at + u).finally(() => { K.wire.lookup = old; }).then((x) => ({ ...x, n })); };
    const four = await get('/four');
    assert.deepEqual([four.url, four.n], [at + '/guide', 5], 'every address on the way is checked');
    const count = seen.length;
    await refused(get('/home'), /own network/);
    assert.equal(seen.length, count + 1, 'nothing was asked behind the redirect');
    await refused(get('/number'), /own network/);
    await refused(get('/file'), /https/);
    await refused(get('/loop0'), /keeps sending/);
    assert.equal(seen.filter((x) => x.url.startsWith('/loop')).length, 6);
    assert.equal((await get('/zip')).data.toString(), '<p>Packed words</p>');
    await refused(get('/bomb'), /larger than 5 MB/);
    await refused(get('/big'), /larger than 5 MB/);
    await refused(get('/picture'), /another kind of file/);
    await refused(get('/no'), /doesn\u2019t let programs/);
    await refused(get('/gone'), /no page at that address/);
    K.wire.ms = 300;
    await refused(get('/slow'), /longer than 20 seconds/);
    K.wire.ms = was.ms;
    K.wire.lookup = async () => [{ address: '127.0.0.1' }];
    assert.equal((await look(mine, (await post('add/link', { address: at + '/raw/Pet.luau' })).id)).text, '```luau\nreturn 1\n```');
    assert.match((await look(mine, (await post('add/link', { address: at + '/doc.pdf' })).id)).text, /^# Egg timings/);
    assert.equal((await look(mine, (await post('add/link', { address: at + '/latin' })).id)).text, 'Caf\u00e9 words');
    server.closeAllConnections(); await new Promise((r2) => server.close(r2));
    await refused(K.getPage(at + '/guide'), /could not reach/);
  } finally { Object.assign(K.wire, was); server.closeAllConnections(); server.close(); }
});

/* ---------- changing, deleting, agents ---------- */
test('edit, delete and undo, with the added file', async () => {
  const r = await file('Undo me.txt', 'some original words');
  const t = await look(mine, r.id);
  const saved = await post('save', { library: mine, id: r.id, title: 'New name', tags: ['#x', 'x', 'y'], text: 'Changed <b>words</b>', mtime: t.mtime });
  assert.deepEqual([saved.id, saved.title, saved.tags, saved.text], [r.id, 'New name', ['x', 'y'], 'Changed <b>words</b>']);
  fs.utimesSync(t.file, new Date(), new Date(Date.now() + 9000));
  assert.equal((await refused(post('save', { library: mine, id: r.id, title: 'x', mtime: saved.mtime }), null, 409)).extra.conflict, true);
  await refused(post('save', { library: mine, id: r.id, title: ' ', force: true }), /title/);
  await refused(post('save', { library: mine, id: r.id, text: 'a'.repeat(1e6 + 1), force: true }), /1,000,000/);
  assert.equal((await post('again', { library: mine, id: r.id })).chars, 19, 'the file itself is still there to read');
  const kept = path.join(HOME, 'library', 'My library', '.files', 'Undo me.txt');
  const { trash } = await post('delete', { library: mine, id: r.id });
  assert.ok(!fs.existsSync(t.file) && !fs.existsSync(kept));
  await refused(look(mine, r.id), null, 404);
  assert.deepEqual([S.listTrash()[0].kind, S.listTrash()[0].title, S.listTrash()[0].from], ['thing', 'New name', 'My library']);
  agents.restore(trash);
  const back = await look(mine, r.id);
  assert.deepEqual([back.title, back.original, fs.existsSync(kept)], ['New name', true, true]);
  K.state(); // what an open window asks for
  assert.ok(memory.libraryNotes({ lib: mine }).some((n) => n.id === r.id));
});

test('files with the same name in the bin stay apart, and come back to their own text', async () => {
  const lib = (await post('new', { name: 'Bin' })).id, dir = path.join(HOME, 'library', 'Bin'), OLD = path.join(S.TRASH, 'files');
  const add = (t) => file('GDD.txt', t, { library: lib }), drop = async (r) => (await post('delete', { library: lib, id: r.id })).trash;
  const originalOf = (t) => text(path.join(dir, '.files', /^file: (.+)$/m.exec(text(t.file))[1]));
  const things = async () => { await memory.refreshLibrary(lib); return memory.libraryThings(lib); };
  const first = await drop(await add('FIRST design')), two = await add('SECOND design');
  agents.restore(first);
  await things(); K.state(); // an open window asks, and that is enough
  let list = await things();
  assert.equal(list.length, 2);
  for (const t of list) { assert.equal(originalOf(t), t.text); assert.ok(!/^bin:/m.test(text(t.file))); }
  const back = list.find((t) => t.text.startsWith('FIRST'));
  assert.equal((await post('again', { library: lib, id: back.id })).changed, false, 'its own file is read again, not the new one');
  // Three deletes, three files in the bin, and each comes back to its own text in any order.
  const gone = [await drop(back), await drop(two), await drop(await add('THIRD design'))];
  assert.deepEqual(fs.readdirSync(OLD).filter((f) => gone.some((id) => f.startsWith(id + ' '))).map((f) => text(path.join(OLD, f)).slice(0, 5)).sort(), ['FIRST', 'SECON', 'THIRD']);
  await add('FOURTH design');
  for (const id of gone.reverse()) agents.restore(id);
  list = await things();
  for (const t of list) { const l = await look(lib, t.id); assert.equal(l.original, true); assert.equal(originalOf(l), l.text); }
  assert.deepEqual(list.map((t) => t.text.split(' ')[0]).sort(), ['FIRST', 'FOURTH', 'SECOND', 'THIRD']);

  // What an earlier build of 2.1 put in the bin: the library in front of the name, and nothing in the text.
  const old = async (t) => { const id = await drop(await add(t)), md = path.join(S.TRASH, id + '.md'); fs.writeFileSync(md, text(md).replace(/^bin: .*\n/m, '')); const f = fs.readdirSync(OLD).find((x) => x.startsWith(id + ' ')); fs.renameSync(path.join(OLD, f), path.join(OLD, `${lib} ${f.slice(id.length + 1)}`)); return id; };
  for (const t of await things()) await drop(t);
  let id = await old('EARLY one');
  agents.restore(id);
  let l = await look(lib, (await things())[0].id);
  assert.deepEqual([l.original, originalOf(l)], [true, 'EARLY one']);
  await drop(l);
  id = await old('EARLY two'); await add('LATER one');
  agents.restore(id); await things(); K.state();
  for (const t of await things()) assert.equal(originalOf(t), t.text);
  await post('remove', { library: lib });
});

test('changes to one library at the same time all arrive', async () => {
  const lib = (await post('new', { name: 'Busy' })).id, dir = path.join(HOME, 'library', 'Busy');
  const window = setInterval(() => { memory.libraryState(); K.state(); }, 2);
  try {
    for (let i = 0; i < 300; i++) put(path.join(dir, `old ${i}.md`), `---\ntitle: old ${i}\n---\n\nold ${i}\n`);
    const got = await Promise.all(Array.from({ length: 25 }, (_, i) => (i % 2 ? file('same.txt', 'file number ' + i, { library: lib }) : post('add/text', { library: lib, title: 'same', text: 'text number ' + i }))));
    assert.equal(new Set(got.map((r) => r.id)).size, 25);
    for (const r of got) { const l = await look(lib, r.id); assert.equal(l.original, l.kind === 'file'); }
    assert.equal(fs.readdirSync(path.join(dir, '.files')).length, 12);
    const l = await look(lib, got[0].id);
    const both = await Promise.allSettled(['A', 'B'].map((t) => post('save', { library: lib, id: l.id, text: 'version ' + t, mtime: l.mtime - (t === 'B' ? 1 : 0) })));
    assert.deepEqual(both.map((x) => x.status), ['fulfilled', 'rejected']);
    assert.equal((await look(lib, l.id)).text, 'version A');
    // One that fails does not hold up the next.
    const mixed = await Promise.allSettled([post('delete', { library: lib, id: 'nope' }), post('delete', { library: lib, id: got[1].id }), post('add/text', { library: lib, text: 'after that' })]);
    assert.deepEqual(mixed.map((x) => x.status), ['rejected', 'fulfilled', 'fulfilled']);
    await Promise.all([memory.refreshLibrary(lib), memory.refreshLibrary(lib)]);
    assert.equal(memory.libraryThings(lib).length, 325);
  } finally { clearInterval(window); }
  await post('remove', { library: lib });
});

test('search answers at once in texts full of odd signs, and still shows the words around a hit', async () => {
  const lib = (await post('new', { name: 'Odd' })).id, n = 400000;
  const odd = { open: '[', pic: '![[', link: '[a](b ', image: '![a](', note: '<!--', wiki: '[[a|', tabs: '\t\n', blank: ' \n', dash: '- ', star: '* \n', pipes: '|-', fence: '``` ', quote: '>\n', hash: '#\n', spaces: ' ' };
  for (const [name, t] of Object.entries(odd)) put(path.join(HOME, 'library', 'Odd', name + '.md'), `---\ntitle: ${name}\n---\n\n${t.repeat(5000)}\nneedle ${t.repeat(n / t.length)}\nend`);
  let t = Date.now();
  await memory.refreshLibrary(lib);
  assert.equal(memory.libraryThings(lib).length, Object.keys(odd).length);
  assert.ok(Date.now() - t < 3000, `reading: ${Date.now() - t} ms`);
  t = Date.now();
  const hits = memory.search('needle');
  assert.equal(hits.length, Object.keys(odd).length);
  assert.ok(Date.now() - t < 1500, `searching: ${Date.now() - t} ms`);
  t = Date.now();
  await post('add/text', { library: lib, text: 'local a = 1\nlocal b = 2\nlocal c = 3' + ' '.repeat(5e5) + '4' });
  assert.ok(Date.now() - t < 1500, `adding: ${Date.now() - t} ms`);

  const shown = async (text, q) => { const r = await post('add/text', { library: lib, title: 'T' + q, text }); return memory.search(q).find((h) => h.id === r.id).text; };
  const far = 'Filler words here.\n'.repeat(3000);
  assert.match(await shown(far + '- A [zebra](https://x.y/z) and **more** ![[pic.png]] words.\n' + far, 'zebra'), /^…rds here\. Filler words here\. Filler words here\. A zebra and more words\. Filler [\w. ]{70,95}$/);
  assert.match(await shown('![[okapi.png]]\n' + far + '\nAn okapi walks.', 'okapi'), /An okapi walks\.$/, 'not the name of the picture');
  assert.match(await shown('```luau\n' + 'local x = 1\n'.repeat(300) + '```\nThe lemur is in the text.\n```luau\nlocal y = 2\n```\n', 'lemur'), /The lemur is in the text\./, 'also right behind a long block of code');
  await post('remove', { library: lib });
});

test('while a backup is put back, a half-written library is left alone', async () => {
  const dir = path.join(HOME, 'library', 'Half'), before = libs().length;
  K.pause(true);
  try {
    put(path.join(dir, 'One.md'), '---\ntitle: One\nkind: file\nfile: a.txt\nbin: abcdef123456\n---\n\nwords\n');
    put(path.join(HOME, 'library', '.back', 'abcdefgh.md'), '{}');
    K.state(); K.state();
    assert.equal(libs().length, before);
    assert.ok(fs.existsSync(path.join(HOME, 'library', '.back', 'abcdefgh.md')));
    // The backup says which library it is.
    settings.get().libraries.push({ id: 'cccccccccc', name: 'My own name', path: dir, own: true }); settings.save();
  } finally { K.pause(false); memory.loadLibraries(); }
  K.state();
  assert.deepEqual(libs().filter((l) => l.path === dir).map((l) => [l.id, l.name]), [['cccccccccc', 'My own name']]);
  put(path.join(HOME, 'library', 'Loose', 'Two.md'), 'words\n');
  K.state();
  assert.ok(libs().some((l) => l.name === 'Loose'), 'and after that all goes on as before');
  for (const l of libs().filter((x) => /My own|Loose/.test(x.name))) await post('remove', { library: l.id });
});

test('asking for something that is not there tells open windows nothing', async () => {
  let told = 0;
  memory.loadLibraries(() => { told++; });
  await refused(look(mine, 'nope'), null, 404);
  await refused(look(mine, 'nope'), null, 404);
  assert.equal(told, 0, 'or a page about it would ask forever');
  await post('add/text', { text: 'news' });
  assert.ok(told > 0);
  memory.loadLibraries(() => {});
});

test('agents are ticked and unticked without changing the rest of their files', async () => {
  const dir = path.join(process.env.HIVE_USER, '.claude', 'agents');
  put(path.join(dir, 'ui.md'), '---\nname: ui\ndescription: Makes UI\n# a remark\nhooks:\n  Stop:\n    - x\n---\n\nYou make UI.\n');
  put(path.join(dir, 'README.md'), 'not an agent\n');
  const id = (name) => agents.list().find((a) => a.name === name).id;
  let r = await post('use', { library: mine, agents: [id('ui'), id('README'), 'nobody'] });
  assert.deepEqual([r.agents, r.skipped.map((x) => x.name)], [[id('ui')], ['README']]);
  assert.deepEqual(stateOf(mine).agents, [id('ui')]);
  const now = text(path.join(dir, 'ui.md'));
  assert.ok(now.includes('# a remark\nhooks:\n  Stop:\n    - x\n') && now.includes('You make UI.') && now.includes(path.join(HOME, 'library', 'My library')));
  await post('use', { library: 'aaaaaaaaaa', agents: [id('ui')] });
  assert.deepEqual(agents.one(id('ui')).libraries.sort(), ['aaaaaaaaaa', mine].sort());
  await post('use', { library: 'aaaaaaaaaa', agents: [] });
  r = await post('use', { library: mine, agents: [id('ui')] });
  assert.deepEqual(r, { agents: [id('ui')], skipped: [] });
  assert.equal(text(path.join(dir, 'README.md')), 'not an agent\n');
});

test('libraries: new, rename, to the bin and back with everything in it', async () => {
  const pets = await post('new', { name: 'Pets' });
  await refused(post('new', { name: 'pets' }), /already/);
  await refused(post('new', { name: '///' }), /name/);
  const r = await post('add/text', { library: pets.id, text: 'Cats are common. Quokka.' });
  await file('list.txt', 'cat, dog', { library: pets.id });
  await post('rename', { library: pets.id, name: 'All pets' });
  await refused(post('rename', { library: pets.id, name: 'my LIBRARY' }), /already/);
  assert.equal(memory.search('quokka')[0].where, 'All pets');
  const ui = agents.list().find((a) => a.name === 'ui').id;
  await post('use', { library: pets.id, agents: [ui] });

  const { trash } = await post('remove', { library: pets.id });
  assert.ok(!libs().some((l) => l.id === pets.id) && !fs.existsSync(path.join(HOME, 'library', 'Pets')));
  assert.deepEqual(agents.one(ui).libraries, [mine]);
  assert.equal(memory.search('quokka').length, 0);
  assert.equal(S.listTrash()[0].title, 'All pets');
  K.state();
  assert.ok(!libs().some((l) => l.id === pets.id));

  agents.restore(trash);
  K.state();
  const back = libs().find((l) => l.id === pets.id);
  assert.deepEqual([back.name, back.own], ['All pets', true]);
  await until(() => memory.libraryState().find((l) => l.id === pets.id).status === 'ready');
  assert.equal((await look(pets.id, r.id)).text, 'Cats are common. Quokka.');
  assert.deepEqual(stateOf(pets.id).agents, [ui]);
  assert.equal(stateOf(pets.id).count, 2);

  // Undo of one thing after its library went to the bin: the thing comes back in a library of its own.
  const one = await post('delete', { library: pets.id, id: r.id });
  const all = await post('remove', { library: pets.id });
  agents.restore(one.trash); K.state();
  assert.ok(libs().some((l) => l.own && l.name === 'Pets'));
  agents.restore(all.trash); K.state();
  assert.deepEqual(libs().filter((l) => /pets|my lib/i.test(l.name)).map((l) => l.name).sort(), ['All pets', 'My library', 'Pets']);
  // A made-up note in the way back can not move other folders.
  put(path.join(HOME, 'library', '.back', 'x.md'), JSON.stringify({ key: '../../data', folder: '..', name: 'x' }));
  K.state();
  assert.ok(fs.existsSync(path.join(HOME, 'data', 'settings.json')));
});

test('over the real door: large files fit, and the web address check can not be switched off by a request', async () => {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--stay'], { env: { ...process.env, HIVE_HOME: path.join(ROOT, 'Hive2'), PORT: '48740' }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const port = await new Promise((ok, no) => { let s = ''; child.stdout.on('data', (d) => { s += d; const m = /127\.0\.0\.1:(\d+)/.exec(s); if (m) ok(m[1]); }); child.on('exit', () => no(new Error('server stopped'))); });
    const call = async (u, b) => { const r = await fetch(`http://127.0.0.1:${port}/api/${u}`, b && { method: 'POST', headers: { 'x-hive': '1', 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, data: await r.json() }; };
    let r = await call('knowledge/add/file', { name: 'big.txt', data: Buffer.from('words here\n'.repeat(900000)).toString('base64') });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const s = (await call('state')).data;
    assert.deepEqual(s.knowledge.libraries.map((l) => l.count), [1]);
    assert.deepEqual([s.libraries[0].name, s.libraries[0].own, s.libraries[0].status], ['My library', true, 'ready']);
    assert.equal((await call(`knowledge/look?library=${r.data.library}&id=${r.data.id}`)).data.title, 'big');
    for (const more of [{}, { ok: true, lookup: '127.0.0.1', wire: { ok: true } }]) { r = await call('knowledge/add/link', { address: `http://127.0.0.1:${port}/api/state`, ...more }); assert.equal(r.status, 400); assert.match(r.data.error, /own network/); }
  } finally { child.kill(); await new Promise((r) => child.once('exit', r)); }
});
