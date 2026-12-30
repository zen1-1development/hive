'use strict';
// Thumbnails, against a pretend picture service on this PC. No real service is ever asked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-thumbs-'));
const USER = path.join(ROOT, 'user'), HOME = path.join(ROOT, 'Hive'), DIR = path.join(HOME, 'thumbnails');
const KEY = 'sk-pretend-0123456789-abcdef';
Object.assign(process.env, { HIVE_USER: USER, HIVE_HOME: HOME, HIVE_DRY: '1' });
if (process.platform !== 'win32') Object.assign(process.env, require('./fake-system').env); // a pretend page that cuts pictures
const T = require('../lib/thumbs');
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/* ---------- a picture whose colour says where each point came from: red goes down, green goes right ---------- */
const crc = (b) => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const n = Buffer.alloc(4), e = Buffer.alloc(4), t = Buffer.concat([Buffer.from(type), data]); n.writeUInt32BE(data.length); e.writeUInt32BE(crc(t)); return Buffer.concat([n, t, e]); };
function png(w, h) {
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0, i = 0; y < h; y++) { i++; for (let x = 0; x < w; x++) { rows[i++] = Math.round(y / (h - 1) * 255); rows[i++] = Math.round(x / (w - 1) * 255); rows[i++] = 128; } }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
function readPng(b) {
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), ch = b[25] === 6 ? 4 : 3, parts = [];
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i); if (b.toString('latin1', i + 4, i + 8) === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n; }
  const raw = zlib.inflateSync(Buffer.concat(parts)), line = w * ch, px = Buffer.alloc(line * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (line + 1)];
    for (let x = 0; x < line; x++) {
      const a = x >= ch ? px[y * line + x - ch] : 0, u = y ? px[(y - 1) * line + x] : 0, c = x >= ch && y ? px[(y - 1) * line + x - ch] : 0;
      const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c);
      px[y * line + x] = raw[y * (line + 1) + 1 + x] + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
    }
  }
  return { w, h, at: (x, y) => [...px.subarray(y * line + x * ch, y * line + x * ch + 3)] };
}
const near = (got, want, by = 3) => assert.ok(got.every((v, i) => want[i] === null || Math.abs(v - want[i]) <= by), `${got} is not ${want}`);

/* ---------- the pretend service ---------- */
const got = []; // every request
let how = {}; // what it does next
let base;
const service = http.createServer((req, res) => {
  const parts = [];
  req.on('data', (d) => parts.push(d));
  req.on('end', async () => {
    const raw = Buffer.concat(parts), type = req.headers['content-type'] || '';
    let body; try { body = JSON.parse(raw.toString('utf8')); } catch { body = null; }
    const r = { method: req.method, url: req.url, headers: req.headers, raw, text: raw.toString('latin1'), body, type };
    got.push(r);
    const json = (status, v) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (req.method === 'GET') {
      if (req.url === '/file.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(png(1344, 768)); }
      if (req.url === '/moved.png') { res.writeHead(302, { location: 'again.png?sig=1' }); return res.end(); }
      if (req.url === '/again.png?sig=1') { res.writeHead(307, { location: base + '/file.png' }); return res.end(); }
      if (req.url === '/inside.png') { res.writeHead(302, { location: how.to }); return res.end(); }
      if (req.url === '/round.png') { res.writeHead(302, { location: '/round.png' }); return res.end(); }
      if (req.url === '/slow.png' && got.filter((x) => x.url === '/slow.png').length > 1) { res.writeHead(200); return res.end(png(1344, 768)); }
      if (/\/images\/models$/.test(req.url)) return json(200, { data: [{ id: 'maker/seed', name: 'Seed', supported_parameters: { resolution: { type: 'enum', values: ['1K', '2K'] }, aspect_ratio: { type: 'enum', values: ['1:1', '16:9'] }, input_references: { type: 'range', min: 0, max: 2 } } }, { id: 'maker/blind', supported_parameters: {} }, { id: 'maker/vector-svg', supported_parameters: {} }] });
      if (/seed\/endpoints$/.test(req.url)) return json(200, { endpoints: [{ pricing: [{ billable: 'output_image', unit: 'image', cost_usd: 0.05 }, { billable: 'output_image', unit: 'image', variant: '2k', cost_usd: 0.06 }] }] });
      if (/blind\/endpoints$/.test(req.url)) return json(200, { endpoints: [{ pricing: [{ billable: 'output_image', unit: 'megapixel', cost_usd: 0.03 }] }] });
      if (/\/models$/.test(req.url)) return json(200, { data: [{ id: 'thumb-maker-1' }, { id: 'gpt-image-9' }, { id: 'gpt-6.3-astra' }, { id: 'grok-4.7' }, { id: 'gemini-3-pro' }] });
      return json(404, {});
    }
    if (how.wait) await wait(how.wait);
    if (how.drop) return req.socket.destroy();
    if (how.move) { res.writeHead(302, { location: how.move }); return res.end(); }
    if (how.status) return json(how.status, how.answer || {});
    if (how.answer) return json(200, how.answer);
    if (how.bytes) { res.writeHead(200, { 'content-type': how.type || 'application/octet-stream' }); return res.end(how.bytes); }
    if (req.url.endsWith('/interactions')) return json(200, { steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: 'Here' }, { type: 'image', mime_type: 'image/jpeg', data: png(1376, 768).toString('base64') }] }] });
    const n = body?.n || Number(/name="n"\r\n\r\n(\d)/.exec(r.text)?.[1]) || 1, size = /^(\d+)x(\d+)$/.exec(body?.size || /name="size"\r\n\r\n(\S+)/.exec(r.text)?.[1] || '');
    const one = how.pic || png(...(size ? [Number(size[1]), Number(size[2])] : [1536, 1024]));
    const usage = req.url.startsWith('/grok') ? { cost_in_usd_ticks: 700000000 } : req.url.startsWith('/router') ? { cost: 0.045 } : { input_tokens_details: { text_tokens: 200, image_tokens: how.looked || 0 }, output_tokens: 1136 * n };
    return json(200, { data: Array.from({ length: how.links ? how.links.length : how.fewer ? n - 1 : n }, (_, _i) => (how.links ? { url: how.links[_i] } : how.link ? { url: how.link } : { b64_json: one.toString('base64') })), usage });
  });
});

// A Studio whose game is running, so only the player's view can be taken.
const STUDIO = `const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + String.fromCharCode(10));
const pic = require('fs').readFileSync(process.env.THUMBS_SHOT).toString('base64');
const tools = ['list_roblox_studios', 'screen_capture'].map((name) => ({ name, description: name, inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l), say = (result) => send({ id: m.id, result }), words = (text, isError) => say({ isError, content: [{ type: 'text', text }] });
  if (m.method === 'initialize') return say({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'f', version: '1' } });
  if (m.method === 'tools/list') return say({ tools });
  if (m.method !== 'tools/call') return undefined;
  if (m.params.name === 'list_roblox_studios') return words(JSON.stringify({ studios: [{ id: 's1', name: 'Pet Game', placeId: 7 }] }), false);
  if (m.params.arguments.datamodel_type === 'Edit') return words('the game is running', true);
  return say({ content: [{ type: 'image', mimeType: 'image/png', data: pic }] });
}).on('close', () => process.exit(0));`;

let child, port;
const ENV = { ...process.env, PORT: '48811', HIVE_STUDIO_FAKE: path.join(ROOT, 'studio.js'), THUMBS_SHOT: path.join(ROOT, 'shot.png') };
function call(method, url, body, plain) {
  return new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: method === 'POST' ? { 'x-hive': '1', 'content-type': 'application/json' } : {} }, (res) => {
      const p = []; res.on('data', (d) => p.push(d)); res.on('end', () => { const b = Buffer.concat(p); ok({ status: res.statusCode, headers: res.headers, data: plain ? b : JSON.parse(b.toString('utf8')) }); });
    });
    req.on('error', no);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const get = async (u) => good(await call('GET', u));
const post = async (u, b) => good(await call('POST', u, b));
const refused = async (u, b, status) => { const r = await call('POST', u, b); assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const thumbs = async () => (await get('/api/state')).thumbs;
const paid = () => got.filter((r) => r.method === 'POST');
const ids = {};
async function order(b) {
  got.length = 0;
  const { job } = await post('/api/thumbs/make', { scene: 'A pet jumps out of an egg', ...b });
  for (;;) { const s = await thumbs(), j = s.jobs.find((x) => x.id === job); if (j.state !== 'live') return { ...j, items: j.items.map((id) => s.items.find((x) => x.id === id)) }; await wait(60); }
}
const file = (m) => fs.readFileSync(path.join(DIR, m.file));
const spent = async () => (await get('/api/usage')).total;

test.before(async () => {
  await new Promise((ok) => service.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${service.address().port}`;
  fs.mkdirSync(USER, { recursive: true });
  fs.writeFileSync(ENV.HIVE_STUDIO_FAKE, STUDIO);
  fs.writeFileSync(ENV.THUMBS_SHOT, png(800, 600));
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--stay'], { env: ENV, stdio: ['ignore', 'pipe', 'inherit'] });
  port = await new Promise((ok, no) => { let s = ''; child.stdout.on('data', (d) => { s += d; const m = /127\.0\.0\.1:(\d+)/.exec(s); if (m) ok(Number(m[1])); }); child.on('exit', () => no(new Error('server stopped'))); });
});
test.after(async () => { child.kill(); service.closeAllConnections(); service.close(); await wait(100); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('only real pictures of a sensible size are pictures', () => {
  const facts = (b) => { const { mime, w, h } = T._.sniff(b); return [mime, w, h]; };
  assert.deepEqual(facts(png(300, 200)), ['image/png', 300, 200]);
  const webp = Buffer.alloc(60); webp.write('RIFF', 0); webp.write('WEBPVP8X', 8); webp.writeUIntLE(639, 24, 3); webp.writeUIntLE(359, 27, 3);
  assert.deepEqual(facts(webp), ['image/webp', 640, 360]);
  const huge = png(20, 20); huge.writeUInt32BE(50000, 16);
  for (const b of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><script>1</script></svg>'), Buffer.from('<html>' + 'x'.repeat(200)), png(4, 4), huge, Buffer.alloc(100), Buffer.from([0xff, 0xd8, 0xff]), null]) assert.equal(T._.sniff(b), null);
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '172.20.0.1', '100.64.1.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.equal(T._.privateAddress(a), true, a);
  for (const a of ['1.1.1.1', '172.32.0.1', '2606:4700::1111']) assert.equal(T._.privateAddress(a), false, a);
});

test('cutting fits the shape without stretching', () => {
  assert.deepEqual(T._.rectOf(1536, 1024, 'thumbnail', { x: 0.5, y: 0.5, zoom: 1 }), { x: 0, y: 80, cw: 1536, ch: 864 });
  assert.deepEqual(T._.rectOf(1536, 1024, 'icon', { x: 1, y: 0, zoom: 2 }), { x: 1024, y: 0, cw: 512, ch: 512 });
  assert.deepEqual(T._.cropOf({ x: 7, y: 'a', zoom: 0 }), { x: 1, y: 0.5, zoom: 1 });
});

test('without an AI for pictures nothing is ordered, and the own plan is the way', async () => {
  const s = await thumbs();
  assert.deepEqual([s.ais, s.pick.conn, s.items, s.jobs], [[], '', [], []]);
  assert.match((await refused('/api/thumbs/make', { scene: 'x' }, 400)).error, /Connect an AI/);
  assert.equal(s.way, 'plan');
  assert.equal(T.tool().name, 'make_thumbnail');
  assert.match(T.tool().description, /does not make the picture/);
  assert.ok(!T.tool().input_schema.properties.count);
  const q = T.quote({ scene: 'x' });
  assert.deepEqual([q.label, q.cost, q.own], ['Gets 1 thumbnail ready', 0, true]);
  assert.match(q.text, /yourself in ChatGPT, Gemini or Grok, with your own plan\. Nothing is sent and nothing is paid\.$/);
});

const HANDS = path.join(HOME, 'data', 'hand-over'), chatPics = (id) => path.join(HANDS, id, 'Pictures for the chat');
test('with the own plan: the text, a folder with numbered pictures, and the finished picture comes back', async () => {
  got.length = 0;
  const ref = async (w) => (await post('/api/thumbs/ref', { data: png(w, 200).toString('base64') })).id;
  const [a, b, c] = [await ref(300), await ref(301), await ref(302)];
  assert.equal((await refused('/api/thumbs/hand', { scene: ' ' }, 400)).field, 'scene');
  await refused('/api/thumbs/hand', { scene: 'x', refs: ['0123456789ab'] }, 400);
  const { id } = await post('/api/thumbs/hand', { scene: 'A dragon lands', title: 'Fly', refs: [{ id: a, role: 'game' }, { id: b, role: 'style', note: 'the evening light' }, { id: c, role: 'character', name: 'Dragon' }] });
  assert.deepEqual(fs.readdirSync(chatPics(id)), ['1 My game.png', '2 Style.png', '3 Character.png']);
  assert.ok(fs.readFileSync(path.join(chatPics(id), '2 Style.png')).equals(png(301, 200)));
  const { text } = await get('/api/thumbs/hand?id=' + id);
  assert.match(text, /^Use your image tool to make one new picture\. Start right away/);
  assert.match(text, /Shape: wide, 16:9\./);
  assert.match(text, /number at the start of its name/);
  assert.match(text, /Image 1, the real game:[\s\S]*Image 2, only an example of a style:.*the evening light\.[\s\S]*Image 3, a character/);
  assert.match(text, /"Fly"/);
  let s = await thumbs();
  assert.deepEqual(s.hands.map((x) => [x.id, x.scene, x.got, x.files.length, x.by, x.text]), [[id, 'A dragon lands', 0, 3, '', undefined]]);
  assert.equal((await call('GET', `/api/thumbs/picture?hand=${id}&n=1`, null, true)).headers['content-type'], 'image/png');
  for (const q of ['n=9', 'n=../order.json', 'n=-1']) assert.equal((await call('GET', `/api/thumbs/picture?hand=${id}&${q}`, null, true)).status, 404);
  await post('/api/thumbs/show', { hand: id });

  // Back with the shape a chat often gives, 3:2.
  const before = await spent();
  await refused('/api/thumbs/hand/back', { id, data: Buffer.from('<svg/>'.repeat(30)).toString('base64') }, 400);
  await refused('/api/thumbs/hand/back', { id: '0123456789ab', data: png(300, 200).toString('base64') }, 404);
  const r = await post('/api/thumbs/hand/back', { id, data: 'data:image/png;base64,' + png(1536, 1024).toString('base64'), site: 'chatgpt' });
  s = await thumbs();
  const m = s.items.find((x) => x.id === r.id), p = readPng(file(m));
  assert.deepEqual([r.problem, p.w, p.h, m.ai, m.own, m.cost, m.batch, s.hands[0].got], ['', 1920, 1080, 'ChatGPT', true, 0, id, 1]);
  assert.equal(p.at(960, 540)[1] > 120, true);
  assert.deepEqual(await spent(), before, 'nothing is counted as money');
  assert.deepEqual((await get('/api/thumbs/one?id=' + m.id)).used, [{ name: '', role: 'game' }, { name: '', role: 'style' }, { name: 'Dragon', role: 'character' }]);
  // Everything a thumbnail can do.
  assert.equal((await post('/api/thumbs/crop', { id: m.id, y: 0 })).rev, 2);
  assert.equal((await call('GET', `/api/thumbs/picture?id=${m.id}&size=small`, null, true)).headers['content-type'], 'image/jpeg');
  // Another version of the same order, from an AI that is not known.
  const again = await post('/api/thumbs/hand/back', { id, data: png(1344, 768).toString('base64'), site: '__proto__' });
  assert.deepEqual((await thumbs()).items.filter((x) => x.batch === id).map((x) => x.ai).sort(), ['ChatGPT', 'your own AI']);
  await post('/api/thumbs/delete', { id: again.id });

  // Changing it: the picture is image 1.
  const next = await post('/api/thumbs/hand', { scene: 'Make the sky pink', kind: 'icon', from: m.id, refs: [{ id: b, role: 'style' }] });
  assert.deepEqual(fs.readdirSync(chatPics(next.id)), ['1 Picture to change.png', '2 Style.png']);
  assert.ok(fs.readFileSync(path.join(chatPics(next.id), '1 Picture to change.png')).equals(file((await thumbs()).items.find((x) => x.id === m.id))));
  assert.match((await get('/api/thumbs/hand?id=' + next.id)).text, /^Use your image tool to change one of the attached pictures[\s\S]*Change image 1\. It is a wide 16:9[\s\S]*Image 2, only an example/);
  const changed = await post('/api/thumbs/hand/back', { id: next.id, data: png(1344, 768).toString('base64'), site: 'grok' });
  assert.deepEqual((await thumbs()).items.filter((x) => x.id === changed.id).map((x) => [x.from, x.kind, x.ai]), [[m.id, 'thumbnail', 'Grok']]);
  // A square one without pictures needs no folder.
  const plain = await post('/api/thumbs/hand', { scene: 'A coin', kind: 'icon' });
  assert.ok(!fs.existsSync(chatPics(plain.id)));
  assert.match((await get('/api/thumbs/hand?id=' + plain.id)).text, /Shape: square, 1:1\.\n\nA square icon/);
  await refused('/api/thumbs/show', { hand: plain.id }, 404);
  for (const x of [plain.id, next.id]) await post('/api/thumbs/hand/drop', { id: x });
  assert.deepEqual(fs.readdirSync(HANDS), [id]);
  assert.equal(got.length, 0, 'nobody was asked anything');
});

test('old orders are cleaned up, and nothing else', async () => {
  const [{ id }] = (await thumbs()).hands, age = (x) => { const f = path.join(HANDS, x, 'order.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), since: Date.now() - 15 * 86400000 })); };
  const ref = (await post('/api/thumbs/ref', { data: png(300, 200).toString('base64') })).id;
  const kept = (await post('/api/thumbs/hand', { scene: 'Saved in here', refs: [ref, ref] })).id, young = (await post('/api/thumbs/hand', { scene: 'Young' })).id;
  // Somebody saves the finished picture in Hive's folder, and draws in one of the others.
  fs.writeFileSync(path.join(chatPics(kept), 'finished.png'), 'mine');
  fs.appendFileSync(path.join(chatPics(kept), '1 My game.png'), 'drawn on');
  fs.mkdirSync(path.join(HANDS, 'my folder')); fs.writeFileSync(path.join(HANDS, 'my folder', 'a.txt'), 'mine');
  fs.mkdirSync(path.join(HANDS, '0123456789ab')); fs.writeFileSync(path.join(HANDS, '0123456789ab', 'order.json'), JSON.stringify({ id: '0123456789ab', kind: 'icon', text: 'x', used: [], since: 1, files: [{ name: '..\\..\\..\\secret.png', size: 4 }] }));
  age(id); age(kept);
  T.reload();
  assert.deepEqual(T.state().hands.map((x) => x.id), [young]);
  assert.deepEqual(fs.readdirSync(HANDS).sort(), ['0123456789ab', kept, 'my folder', young].sort());
  assert.deepEqual(fs.readdirSync(chatPics(kept)).sort(), ['1 My game.png', 'finished.png']);
  assert.ok(fs.existsSync(path.join(HANDS, 'my folder', 'a.txt')));
  assert.ok((await thumbs()).items.some((x) => x.batch === id), 'the thumbnail that came from it stays');
  await post('/api/backup/make', {}).then(({ name }) => { const Z = require('../lib/zip').open(path.join(HOME, 'backups', name)); assert.ok(!Z.names.some((n) => /hand-over/.test(n))); Z.close(); });
  fs.rmSync(HANDS, { recursive: true, force: true });
  T.reload();
});

const small = () => png(300, 200).toString('base64');
test('a waiting order is never dropped for a newer one, finished ones go first, and an agent has to stop at 20', async () => {
  const P = T.routes.POST, make = () => P['/api/thumbs/hand']({ scene: 'x' }).id, has = (id) => T.state().hands.some((x) => x.id === id);
  const mine = make(), done = make();
  await P['/api/thumbs/hand/back']({ id: done, data: small() });
  await wait(5);
  for (let i = 0; i < 18; i++) make();
  assert.ok(has(mine) && has(done));
  make();
  assert.ok(has(mine) && !has(done), 'the finished one makes room');
  assert.match(T.quote({ scene: 'y' }).text, /20 pictures are waiting/);
  await assert.rejects(T.run({ scene: 'y' }, undefined, { name: 'artist' }), /20 pictures are waiting.*nothing was added/);
  make();
  assert.deepEqual([T.state().hands.length, has(mine)], [21, true], 'the person may always add one');
  for (const x of T.state().hands) P['/api/thumbs/hand/drop']({ id: x.id });
  assert.deepEqual(fs.readdirSync(HANDS), []);
});

test('an order whose picture is in use is not forgotten', () => {
  const P = T.routes.POST, ref = P['/api/thumbs/ref']({ data: small() }).id, id = P['/api/thumbs/hand']({ scene: 'x', refs: [ref] }).id;
  const order = path.join(HANDS, id, 'order.json'), pic = path.join(chatPics(id), '1 My game.png'), rm = fs.rmSync;
  fs.rmSync = (p, o) => { if (p === pic) throw Object.assign(new Error('in use'), { code: 'EBUSY' }); return rm(p, o); };
  try { P['/api/thumbs/hand/drop']({ id }); } finally { fs.rmSync = rm; }
  assert.ok(fs.existsSync(pic) && fs.existsSync(order));
  assert.ok(!T.state().hands.some((x) => x.id === id), 'for the person it is gone');
  T.reload(); T.state();
  assert.ok(!fs.existsSync(path.join(HANDS, id)), 'the next time it goes');
});

test('old orders go while Hive stays open', (t) => {
  const P = T.routes.POST, ref = P['/api/thumbs/ref']({ data: small() }).id, old = P['/api/thumbs/hand']({ scene: 'x', refs: [ref] }).id, file = require.resolve('../lib/thumbs'), was = require.cache[file];
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
  delete require.cache[file];
  try {
    assert.ok(require('../lib/thumbs').state().hands.some((x) => x.id === old));
    t.mock.timers.tick(13 * 86400000);
    assert.ok(fs.existsSync(path.join(HANDS, old)));
    t.mock.timers.tick(2 * 86400000);
    assert.ok(!fs.existsSync(path.join(HANDS, old)), 'nobody opened the page, and still it is gone');
  } finally { t.mock.timers.reset(); require.cache[file] = was; T.reload(); }
});

test('deleting takes everything along to the bin, and undo brings everything back', async () => {
  const back = path.join(DIR, '.hive'), BIN = path.join(HOME, 'data', 'trash'), of = (id) => fs.readdirSync(back, { recursive: true }).filter((n) => n.includes(id)).sort();
  const { id: hand } = await post('/api/thumbs/hand', { scene: 'private words here' });
  const { id } = await post('/api/thumbs/hand/back', { id: hand, data: small() }), had = of(id), kept = await get('/api/thumbs/one?id=' + id);
  const ref = (await post('/api/thumbs/ref', { data: small() })).id;
  await post('/api/thumbs/ref/save', { id: ref, name: 'Mia', note: 'private note', role: 'character' });
  assert.equal(had.length, 3);
  const a = await post('/api/thumbs/delete', { id }), b = await post('/api/thumbs/ref/delete', { id: ref });
  assert.deepEqual([of(id), of(ref)], [[], []]);
  const { name } = await post('/api/backup/make', {}), z = require('../lib/zip').open(path.join(HOME, 'backups', name));
  assert.ok(!z.names.some((n) => n.includes(id) || n.includes(ref))); z.close();
  await post('/api/restore', { id: a.trash }); await post('/api/restore', { id: b.trash });
  const s = await thumbs();
  assert.deepEqual([of(id), await get('/api/thumbs/one?id=' + id)], [had, kept]);
  assert.deepEqual(s.refs.filter((x) => x.id === ref).map((x) => [x.name, x.note, x.role]), [['Mia', 'private note', 'character']]);
  assert.equal((await post('/api/thumbs/crop', { id, x: 0 })).id, id, 'the full picture is back too');
  // One that was deleted by an older Hive: the rest is still in the folder.
  const S = require('../lib/store'), m = (await thumbs()).items.find((x) => x.id === id);
  S.trash(path.join(DIR, m.file), { kind: 'thumbnail', title: m.name, from: 'Thumbnails' });
  T.reload(); T.state();
  assert.deepEqual(of(id), []);
  // Emptying the bin takes the rest as well.
  for (const n of fs.readdirSync(BIN)) if (/\.(md|json)$/.test(n)) fs.rmSync(path.join(BIN, n));
  T.state();
  assert.deepEqual(fs.readdirSync(path.join(BIN, 'pictures')), []);
  await post('/api/thumbs/ref/delete', { id: ref });
  await post('/api/thumbs/hand/drop', { id: hand });
});

test('what was typed for one picture stays when another order comes back', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'thumbs.js'), 'utf8'), code = /^function changeDone\(.*$/m.exec(page)?.[0];
  assert.ok(code);
  const changeDone = new Function(code + '; return changeDone;')(), after = (from) => { const d = { from: 'aaa', words: 'typed' }; changeDone(d, from); return [d.from, d.words]; };
  assert.deepEqual([after('bbb'), after(''), after(undefined), after('aaa')], [['aaa', 'typed'], ['aaa', 'typed'], ['aaa', 'typed'], ['', '']]);
  assert.match(page, /const from = handed\(id\)\?\.from;[\s\S]*changeDone\(draft, from\)/);
  assert.match(page, /changeDone\(draft, mine\.from\)/);
});

const agent = (code) => new Promise((ok, no) => {
  let s = '';
  const p = spawn(process.execPath, ['-e', `const T = require('./lib/thumbs'); (async () => { const out = {}; ${code}; process.stdout.write('@@' + JSON.stringify(out), () => process.exit(0)); })()`], { cwd: path.join(__dirname, '..'), env: ENV });
  p.stdout.on('data', (d) => { s += d; }); p.stderr.on('data', (d) => { s += d; });
  p.on('exit', () => (s.includes('@@') ? ok(JSON.parse(s.split('@@')[1])) : no(new Error(s.slice(0, 3000)))));
});
test('an agent without a picture AI gets it ready, says so and does not wait', async () => {
  got.length = 0;
  const out = await agent(`
    const who = { agent: 'a1', name: 'artist', chat: 'c1' }, input = { scene: 'A dragon lands', from_studio: true };
    out.q = T.quote(input);
    out.r = await T.run(input, undefined, who);
    out.hands = T.state().hands; out.text = T.routes.GET['/api/thumbs/hand']({ id: out.r.hand }).text;
    try { await T.run({ scene: '' }, undefined, who); } catch (e) { out.bad = e.message; }
    try { await T.run({ scene: 'x', change: out.r.hand }, undefined, who); } catch (e) { out.early = e.message; }
    await T.routes.POST['/api/thumbs/hand/back']({ id: out.r.hand, data: require('fs').readFileSync(process.env.THUMBS_SHOT).toString('base64'), site: 'gemini' });
    out.label = T.quote({ scene: 'Bigger', change: out.r.hand }).label;
    out.next = await T.run({ scene: 'Bigger', change: out.r.hand }, undefined, who);
    out.items = T.state().items.filter((m) => m.batch === out.r.hand).map((m) => [m.by, m.ai, m.own]);
    const stop = new AbortController(); stop.abort(); try { await T.run({ scene: 'y' }, stop.signal, who); } catch (e) { out.off = e.name; }`);
  assert.match(out.q.text, /nothing is paid\. Goes along: a picture of the open Studio place\.$/);
  assert.match(out.r.text, /^Ready, but not made\. The user makes this picture themselves.*the picture to drag along are waiting in Hive on the Thumbnails page\.\n.*Do not wait for it/);
  assert.deepEqual([out.r.images, out.r.error], [[], undefined]);
  assert.deepEqual(out.hands.map((x) => [x.by, x.scene, x.files]), [['artist', 'A dragon lands', ['1 My game.png']]]);
  assert.match(out.text, /What happens: A dragon lands/);
  assert.match(out.bad, /Say what happens/);
  assert.match(out.early, /not there any more/);
  assert.equal(out.label, 'Gets a change of a thumbnail ready');
  assert.ok(out.next.hand && out.next.hand !== out.r.hand);
  assert.deepEqual(out.items, [['artist', 'Gemini', true]]);
  assert.equal(out.off, 'AbortError');
  assert.equal(got.length, 0);
});

test('connect the pretend services', async () => {
  for (const [kind, where] of [['openai', '/openai/v1'], ['gemini', '/google/v1beta/openai'], ['grok', '/grok/v1'], ['openrouter', '/router/v1'], ['custom', '/own/v1']]) ids[kind] = (await post('/api/connection/save', { kind, key: KEY, baseUrl: base + where, ...(kind === 'custom' ? { name: 'My thumbs', model: 'thumb-maker-1' } : {}) })).id;
  const s = await thumbs();
  assert.deepEqual(s.ais.map((a) => a.kind), ['openai', 'gemini', 'grok', 'openrouter', 'custom']);
  assert.deepEqual([s.pick.conn, s.pick.model, s.pick.quality], [ids.openai, 'gpt-image-2.6-flare', 'medium']);
  await post('/api/connection/save', { id: ids.grok, use: 'text' });
  assert.ok(!(await thumbs()).ais.some((a) => a.kind === 'grok'), 'an AI that is only for text stays out');
  await post('/api/connection/save', { id: ids.grok, use: 'both' });
  const m = await get('/api/thumbs/models?conn=' + ids.openai);
  assert.ok(m.models[0].id === 'gpt-image-2.6-flare' && m.models.some((x) => x.id === 'gpt-image-9') && !m.models.some((x) => /astra/.test(x.id)));
  assert.deepEqual((await get('/api/thumbs/models?conn=' + ids.openrouter)).models.map((x) => x.id), ['maker/seed', 'maker/blind']);
  assert.ok((await get('/api/thumbs/models?conn=' + ids.custom)).models.some((x) => x.id === 'thumb-maker-1'));
});

test('ChatGPT: the price first, then one request, then exactly 1920 x 1080', async () => {
  const q = await get('/api/thumbs/quote?count=2');
  assert.deepEqual([q.cost.toFixed(5), q.text], ['0.06816', '2 thumbnails, about $0.07']);
  assert.equal(paid().length, 0);
  assert.equal((await thumbs()).way, 'plan', 'a key that was added never starts to cost money by itself');
  assert.match((await agent("out.q = T.quote({ scene: 'x' });")).q.text, /nothing is paid/);
  await post('/api/thumbs/pick', { way: 'key' });
  assert.equal((await thumbs()).way, 'key');
  await refused('/api/thumbs/make', { scene: '', count: 1 }, 400);
  assert.ok((await refused('/api/thumbs/make', { scene: 'x', count: 2, cost: 0.01 }, 409)).price, 'another price than the button showed');
  assert.equal(paid().length, 0);
  const j = await order({ count: 2, cost: q.cost, title: 'Hatch "it"\n', look: 'bright', quality: 'medium' });
  assert.deepEqual([j.state, j.items.length, paid().length], ['done', 2, 1], j.text);
  const r = paid()[0];
  assert.deepEqual([r.url, r.headers.authorization, r.body.model, r.body.n, r.body.size, r.body.quality], ['/openai/v1/images/generations', 'Bearer ' + KEY, 'gpt-image-2.6-flare', 2, '1920x1088', 'medium']);
  assert.match(r.body.prompt, /A pet jumps out of an egg[\s\S]*Bright[\s\S]*"Hatch 'it'"/);
  const [a] = j.items, p = readPng(file(a));
  assert.deepEqual([p.w, p.h, a.w, a.h, a.kind], [1920, 1080, 1920, 1088, 'thumbnail']);
  near(p.at(960, 540), [128, 128, 128]);
  assert.match(a.file, /^Hatch 'it' \d{4}-\d\d-\d\d [0-9a-f]{4}\.png$/);
  const u = await spent();
  assert.equal(u.pictures, 2);
  assert.ok(Math.abs(u.cost - (200 * 5 + 2272 * 30) / 1e6) < 1e-6, 'what the service counted, not the guess');
});

test('a picture is handed out as a picture only', async () => {
  const [m] = (await thumbs()).items;
  for (const [size, type] of [['full', 'image/png'], ['small', 'image/jpeg'], ['ai', 'image/png']]) {
    const r = await call('GET', `/api/thumbs/picture?id=${m.id}&size=${size}`, null, true);
    assert.deepEqual([r.status, r.headers['content-type'], r.headers['x-content-type-options']], [200, type, 'nosniff']);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
  }
  assert.match((await call('GET', `/api/thumbs/picture?id=${m.id}&save=1`, null, true)).headers['content-disposition'], /^attachment/);
  for (const id of ['nope', '../../data/settings', '']) assert.equal((await call('GET', '/api/thumbs/picture?id=' + encodeURIComponent(id), null, true)).status, 404);
  // A file that was swapped for something else is not served.
  const small = path.join(DIR, '.hive', m.id + '.small.jpg'), was = fs.readFileSync(small);
  fs.writeFileSync(small, '<script>alert(1)</script>'.repeat(9));
  assert.equal((await call('GET', `/api/thumbs/picture?id=${m.id}&size=small`, null, true)).status, 404);
  fs.writeFileSync(small, was);
});

test('moving the cut, keeping, deleting and getting it back', async () => {
  how = { pic: png(1536, 1024) };
  const j = await order({ kind: 'icon' });
  how = {};
  let [m] = j.items, p = readPng(file(m));
  assert.deepEqual([p.w, p.h, paid()[0].body.size], [512, 512, '1024x1024']);
  near(p.at(256, 256), [128, 128, 128]); near(p.at(2, 256), [128, 43, null]); near(p.at(509, 256), [128, 212, null]);
  m = await post('/api/thumbs/crop', { id: m.id, x: 0, y: 1, zoom: 2 });
  p = readPng(file(m));
  assert.deepEqual([p.w, p.h, m.rev, m.crop], [512, 512, 2, { x: 0, y: 1, zoom: 2 }]);
  near(p.at(1, 510), [255, 0, 128]); near(p.at(510, 1), [128, 85, 128]);
  await post('/api/thumbs/keep', { id: m.id, on: true });
  assert.equal((await thumbs()).items.find((x) => x.id === m.id).kept, true);
  const { trash } = await post('/api/thumbs/delete', { id: m.id });
  assert.ok(!(await thumbs()).items.some((x) => x.id === m.id));
  assert.equal((await get('/api/state')).trash[0].title, m.name);
  await post('/api/restore', { id: trash });
  assert.ok((await thumbs()).items.some((x) => x.id === m.id));
  assert.equal(readPng(file(m)).w, 512);
});

test('pictures to send along, and changing one with words', async () => {
  await refused('/api/thumbs/ref', { data: Buffer.from('<svg/>'.repeat(20)).toString('base64') }, 400);
  const ref = await post('/api/thumbs/ref', { data: 'data:image/svg+xml;base64,' + png(400, 300).toString('base64') });
  assert.deepEqual([ref.w, ref.h], [400, 300]);
  assert.equal((await call('GET', '/api/thumbs/picture?ref=' + ref.id, null, true)).headers['content-type'], 'image/png');
  await order({ refs: [ref.id] });
  let r = paid()[0];
  assert.equal(r.url, '/openai/v1/images/edits');
  assert.match(r.type, /^multipart\/form-data; boundary=/);
  assert.match(r.text, /name="image\[\]"; filename="image-1\.png"\r\nContent-Type: image\/png/);
  assert.match(r.text, /One image is attached:\nImage 1, the real game: /);
  assert.ok(r.raw.includes(png(400, 300)), 'the picture arrives whole');
  const [m] = (await thumbs()).items;
  const j = await order({ from: m.id, scene: 'Make the sky pink', kind: 'icon' });
  r = paid()[0];
  assert.deepEqual([j.items[0].from, j.items[0].kind], [m.id, m.kind], 'a change keeps the shape');
  assert.match(r.text, /What to change: Make the sky pink/);
  assert.ok(r.raw.includes(file(m)));
  await refused('/api/thumbs/make', { scene: 'x', refs: ['gone'] }, 400);
  const s = await post('/api/thumbs/studio', {});
  assert.deepEqual([s.w, s.h, s.place], [800, 600, 'Pet Game'], 'a running game shows the view of the player');
  assert.ok(!fs.readdirSync(path.join(DIR, '.hive')).some((n) => n.startsWith(ref.id)), 'they are never on disk');
});

test('what each reference is for stands in the order, by number', () => {
  const base = { kind: 'thumbnail', scene: 'A race', title: '', look: '', from: null }, say = (refs, more) => T._.promptOf({ ...base, ...more, refs });
  const game = { role: 'game', note: '' }, who = { role: 'character', note: 'use this pose' }, style = { role: 'style', note: '' };
  let p = say([game, who, style], { look: 'dark' });
  assert.match(p, /\nImage 1, the real game: .*must look the way they do here.*Leave out its buttons, menus and text\.\nImage 2, a character: .*has to be in the picture.*Note for this image: use this pose\. Where the note and the rest.*follow the note\. Take nothing else.*\nImage 3, only an example of a style: .*Do not copy what it shows: none of its characters, objects, places, logos or text\.\n/);
  assert.match(p, /comes only from "What happens" and images 1 and 2\..*light, the mood and the layout come from image 3\./);
  assert.match(p, /Dark and tense.*follow image 3\./);
  assert.ok(!/People are blocky/.test(p));
  p = say([style]);
  assert.match(p, /comes only from "What happens"\. How it looks comes from image 1\./);
  assert.match(p, /People are blocky/);
  assert.ok(!/Do not invent/.test(p));
  assert.match(say([who]), /Everyone else is a blocky/);
  assert.ok(!/Image \d|attached/.test(say([])));
  p = say([{ role: 'game', note: '' }, style], { from: {} });
  assert.match(p, /^Change image 1\. .*\n\nWhat to change: A race[\s\S]*\nImage 2, only an example of a style/);
  assert.ok(!/Image 1,/.test(p), 'the one to change is not a reference');
  assert.match(say([game], { from: {} }), /^Change the image\./);
});

test('references: up to eight, each with its own job, and saved ones are there next time', async () => {
  const add = async (w) => (await post('/api/thumbs/ref', { data: png(w, 200).toString('base64') })).id;
  const nine = []; for (let i = 0; i < 9; i++) nine.push(await add(200 + i));
  await order({ refs: nine.slice(0, 8).map((id, i) => ({ id, role: ['game', 'character', 'style'][i % 3], note: i ? '' : 'the big\negg' })) });
  let r = paid()[0];
  assert.deepEqual(r.text.match(/filename="image-\d\.png"/g).length, 8);
  assert.match(r.text, /Image 1, the real game: .*Note for this image: the big egg\./);
  assert.match(r.text, /Image 8, a character/);
  got.length = 0;
  assert.match((await refused('/api/thumbs/make', { scene: 'x', refs: nine }, 400)).error, /Hive sends at most 8 pictures along\. These are 9, so take 1 out/);
  // Fewer when the service takes fewer, and the one that is changed counts too.
  const [m] = (await thumbs()).items;
  await post('/api/thumbs/pick', { conn: ids.grok });
  assert.equal((await get('/api/thumbs/quote')).takes, 5);
  assert.match((await refused('/api/thumbs/make', { scene: 'x', refs: nine.slice(0, 5), from: m.id }, 400)).error, /Grok takes at most 5 pictures along, with the one you change\. These are 6/);
  await post('/api/thumbs/pick', { conn: ids.openai });
  assert.equal(paid().length, 0, 'nothing was sent');

  // Saving
  await refused('/api/thumbs/ref/save', { id: nine[0], name: '  ' }, 400);
  const a = await post('/api/thumbs/ref/save', { id: nine[0], name: 'My "dragon"', role: 'character', note: 'keep his hat' });
  assert.deepEqual([a.id, a.name, a.role, a.note], [nine[0], "My 'dragon'", 'character', 'keep his hat']);
  assert.match((await refused('/api/thumbs/ref/save', { id: nine[1], name: "my 'DRAGON'" }, 400)).error, /has this name already/);
  await post('/api/thumbs/ref/save', { id: nine[1], name: '../../Night: look?', role: 'nonsense' });
  await post('/api/thumbs/ref/save', { id: nine[1], role: 'style' });
  const list = (await thumbs()).refs;
  assert.deepEqual(list.map((x) => [x.name, x.role, x.note]).sort(), [['../../Night: look?', 'style', ''], ["My 'dragon'", 'character', 'keep his hat']]);
  assert.ok(!JSON.stringify(list).includes('.png'), 'the page does not hear about files');
  const files = fs.readdirSync(path.join(DIR, 'references'));
  assert.equal(files.length, 2);
  assert.ok(files.every((n) => /^[^\\/:?]+\.png$/.test(n)), files.join());
  assert.equal((await call('GET', '/api/thumbs/picture?ref=' + a.id, null, true)).headers['content-type'], 'image/png');
  await refused('/api/thumbs/ref/save', { id: 'nope', name: 'x' }, 404);
  // Another start of Hive: only the folder is left.
  T.reload();
  assert.deepEqual(T.state().refs, list);

  // Deleting goes to the bin, and an order that has it on the page still works.
  const { trash } = await post('/api/thumbs/ref/delete', { id: a.id });
  assert.deepEqual((await thumbs()).refs.map((x) => x.id), [nine[1]]);
  assert.equal((await order({ refs: [{ id: a.id, role: 'game' }] })).state, 'done');
  // A new one with the old name, then the old one comes back.
  await post('/api/thumbs/ref/save', { id: nine[2], name: "My 'dragon'" });
  await post('/api/restore', { id: trash });
  assert.deepEqual((await thumbs()).refs.map((x) => x.name).sort(), ['../../Night: look?', "My 'dragon'", "My 'dragon' 2"]);
  assert.deepEqual((await get('/api/thumbs/one?id=' + (await order({ refs: [{ id: nine[1], role: 'style' }] })).items[0].id)).used, [{ name: '../../Night: look?', role: 'style' }]);
  await post('/api/thumbs/ref/delete', { id: nine[2] });
  // A file that was swapped for something else goes nowhere.
  const file2 = path.join(DIR, 'references', fs.readdirSync(path.join(DIR, 'references')).find((n) => n.includes(nine[1].slice(0, 4))));
  const was = fs.readFileSync(file2);
  fs.writeFileSync(file2, '<svg onload="x">'.repeat(20));
  T.reload();
  assert.equal(T._.picOf(nine[1]), null);
  fs.writeFileSync(file2, was);
  assert.ok(T._.picOf(nine[1]));
  await refused('/api/thumbs/make', { scene: 'x', refs: ['0123456789ab'] }, 400);
});

test('ChatGPT does not say what a reference costs, so the first order tells the next one', async () => {
  const q = await get('/api/thumbs/quote?refs=2');
  assert.deepEqual([q.more, q.learns, q.cost.toFixed(4)], ['apart', true, '0.0341']);
  const one = (await post('/api/thumbs/ref', { data: png(300, 200).toString('base64') })).id, two = (await post('/api/thumbs/ref', { data: png(301, 200).toString('base64') })).id;
  how = { looked: 6000 };
  await order({ refs: [one, two] });
  how = {};
  const now = await get('/api/thumbs/quote?refs=2');
  assert.deepEqual([now.more, now.cost.toFixed(4)], ['', (0.03408 + 6000 * 8 / 1e6).toFixed(4)]);
  assert.equal((await get('/api/thumbs/quote')).cost.toFixed(4), '0.0341');
  // Back to unknown for the tests after this one.
  const f = path.join(HOME, 'data', 'thumbs.json');
  assert.ok(JSON.parse(fs.readFileSync(f, 'utf8')).seen['gpt-image-2.6-flare'] > 0);
  const { name } = await post('/api/backup/make', {});
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), seen: {} }));
  await post('/api/backup/restore', { name });
  assert.equal((await get('/api/thumbs/quote?refs=2')).more, 'apart');
});

test('the public pictures of a game: no key, no sign in, and only from where Roblox keeps them', async () => {
  const { gameOf, roblox, fromGame, takeRef } = T._, ok = roblox.cdn, was = { ...roblox };
  for (const [link, want] of [['920587237', { place: '920587237', name: '' }], ['https://www.roblox.com/games/920587237/Adopt-Me', { place: '920587237', name: 'Adopt Me' }], ['roblox.com/nl/games/12/?x=1', { place: '12', name: '' }], ['https://www.roblox.com/games/start?placeId=77', { place: '77', name: '' }], ['https://create.roblox.com/dashboard/creations/experiences/383310974/overview', { universe: '383310974', name: '' }], ['https://www.roblox.com/games/5/%E0%A4%A', { place: '5', name: '' }]]) assert.deepEqual(gameOf(link), want, link);
  for (const link of ['', 'x', 'https://evil.com/games/12', 'https://roblox.com.evil.com/games/12', 'https://evilroblox.com/games/1', 'https://www.roblox.com/users/12', 'https://www.roblox.com/games/1e5x', 'file:///games/12', null]) assert.throws(() => gameOf(link), /address of a game page/, String(link));
  assert.throws(() => gameOf('https://www.roblox.com/share?code=abc&type=ExperienceDetails'), /share link/);
  for (const [u, yes] of [['https://tr.rbxcdn.com/a/768/432/Image/Png', true], ['https://rbxcdn.com/a', true], ['http://tr.rbxcdn.com/a', false], ['https://tr.rbxcdn.com.evil.com/a', false], ['https://evilrbxcdn.com/a', false], ['https://tr.rbxcdn.com:8443/a', false], ['https://a@tr.rbxcdn.com/a', false], ['https://127.0.0.1/a', false]]) assert.equal(ok(new URL(u)), yes, u);

  const asked = [];
  let state = 'fine';
  const fake = http.createServer((req, res) => {
    asked.push([req.url, req.headers.authorization, req.headers.cookie]);
    const json = (v, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); }, me = 'http://127.0.0.1:' + fake.address().port, pic = (n, s = 'Completed') => ({ state: s, imageUrl: me + n });
    if (state === 'busy') return json({}, 429);
    if (req.url === '/universes/v1/places/12/universe') return json({ universeId: 99 });
    if (/\/universe$/.test(req.url)) return json({ universeId: null });
    if (req.url.startsWith('/v1/games/multiget/thumbnails?universeIds=99&')) return state === 'half' ? json({}, 500) : json({ data: [{ thumbnails: [pic('/p/1'), pic('/p/1', 'Blocked'), pic('/p/svg'), pic('/p/moved'), { state: 'Completed', imageUrl: 'https://169.254.169.254/x' }, pic('/p/1')] }] });
    if (req.url.startsWith('/v1/games/icons?universeIds=99&')) return json({ data: [pic('/p/2')] });
    if (req.url === '/p/svg') return res.end('<svg xmlns="x">'.repeat(20));
    if (req.url === '/p/moved') { res.writeHead(302, { location: '/p/1' }); return res.end(); }
    if (req.url === '/p/1' || req.url === '/p/2') return res.end(png(req.url === '/p/1' ? 768 : 512, 432));
    return json({}, 404);
  });
  await new Promise((yes) => fake.listen(0, '127.0.0.1', yes));
  const me = 'http://127.0.0.1:' + fake.address().port;
  Object.assign(roblox, { apis: me, thumbs: me, cdn: (u) => u.origin === me });
  try {
    const r = await fromGame({ link: 'https://www.roblox.com/games/12/Pet-Game' });
    assert.deepEqual([r.name, r.pics.map((p) => [p.kind, p.w])], ['Pet Game', [['thumbnail', 768], ['icon', 512]]], 'blocked, not a picture, moved and elsewhere are left out');
    assert.ok(asked.every((a) => !a[1] && !a[2]));
    takeRef({ take: r.pics[0].id });
    state = 'half';
    assert.equal((await fromGame({ link: '12' })).pics.length, 1, 'one part that fails does not stop the other');
    assert.throws(() => takeRef({ take: r.pics[1].id }), /gone/, 'what was only looked at is thrown away');
    assert.ok(T._.saveRef({ id: r.pics[0].id, name: 'From a game', role: 'style' }), 'what was taken stays');
    T.routes.POST['/api/thumbs/ref/delete']({ id: r.pics[0].id });
    await assert.rejects(fromGame({ link: '13' }), /does not know this game/);
    state = 'busy';
    await assert.rejects(fromGame({ link: '12' }), /Wait a minute/);
  } finally { Object.assign(roblox, was); fake.closeAllConnections(); fake.close(); }
});

test('Gemini: its own address and key header, one request for each picture, nothing stored there', async () => {
  await post('/api/thumbs/pick', { conn: ids.gemini });
  assert.equal((await get('/api/thumbs/quote?count=2')).text, '2 thumbnails, about $0.10');
  const j = await order({ count: 2 });
  assert.deepEqual([j.items.length, paid().length], [2, 2], j.text);
  const r = paid()[0];
  assert.deepEqual([r.url, r.headers['x-goog-api-key'], r.headers.authorization, r.body.store, r.body.response_format], ['/google/v1beta/interactions', KEY, undefined, false, { type: 'image', aspect_ratio: '16:9', image_size: '2K' }]);
  assert.equal(readPng(file(j.items[0])).w, 1920);
  how = { answer: { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'I cannot draw that' }] }] } };
  const none = await order({});
  how = {};
  assert.equal(none.state, 'failed');
  assert.match(none.text, /without a picture.*I cannot draw that.*may charge/);
});

test('Grok: quality, size and what it says it cost', async () => {
  await post('/api/thumbs/pick', { conn: ids.grok, quality: 'high' });
  const { items: [m] } = await thumbs();
  assert.equal((await get('/api/thumbs/quote?refs=1')).cost.toFixed(2), '0.09');
  const j = await order({ from: m.id, scene: 'Bigger pet' });
  const r = paid()[0];
  assert.deepEqual([r.url, r.body.resolution, r.body.quality, r.body.aspect_ratio, r.body.response_format, Object.keys(r.body.image)], ['/grok/v1/images/edits', '2k', 'medium', '16:9', 'b64_json', ['url']]);
  assert.equal(j.items[0].cost.toFixed(2), '0.07');
  await post('/api/thumbs/pick', { quality: 'medium' });
});

test('OpenRouter: its own prices, and only settings the model knows', async () => {
  await post('/api/thumbs/pick', { conn: ids.openrouter, model: 'maker/seed' });
  assert.equal((await get('/api/thumbs/quote?count=2')).cost.toFixed(2), '0.12');
  const j = await order({ count: 2 });
  assert.deepEqual([paid().length, paid()[0].url, Object.keys(paid()[0].body).sort()], [2, '/router/v1/images', ['aspect_ratio', 'model', 'prompt', 'resolution']]);
  assert.equal(j.items[0].cost.toFixed(3), '0.045');
  await post('/api/thumbs/pick', { model: 'maker/blind' });
  const q = await get('/api/thumbs/quote');
  assert.deepEqual([q.cost, q.text, q.takes], [null, "1 thumbnail, price not known, ask your AI's page", 0]);
  const { items: [m] } = await thumbs();
  got.length = 0;
  assert.match((await refused('/api/thumbs/make', { scene: 'x', from: m.id }, 400)).error, /cannot look at pictures/);
  assert.equal(paid().length, 0);
});

test('Another AI: its own size and price, a link on its own address, and no way into this PC or elsewhere', async () => {
  await post('/api/thumbs/pick', { conn: ids.custom, model: 'thumb-maker-1', size: '1344x768', price: '0,02' });
  assert.equal((await get('/api/thumbs/quote?count=2')).cost.toFixed(2), '0.04');
  how = { link: base + '/file.png' };
  let j = await order({ count: 2 });
  assert.deepEqual([j.items.length, paid().length, paid()[0].url, paid()[0].body.n, paid()[0].body.size], [2, 2, '/own/v1/images/generations', 1, '1344x768'], j.text);
  assert.ok(got.filter((r) => r.url === '/file.png').every((r) => !r.headers.authorization), 'a link never gets the key');
  for (const link of ['http://127.0.0.1:1/x.png', 'https://127.0.0.1/x.png', 'https://[::1]/x.png', 'file:///C:/Windows/win.ini', 'https://localhost/x.png']) {
    how = { link }; j = await order({});
    assert.deepEqual([j.state, j.charged, paid().length], ['failed', 'yes', 1], link);
    assert.match(j.text, /^file:/.test(link) ? /gave no way to get it/ : /could not get it from the link/);
    assert.deepEqual(j.links, /^file:/.test(link) ? [] : [{ url: link, open: false }], 'an address inside this PC is shown, but is not a button');
  }
  how = { move: base + '/elsewhere' };
  j = await order({});
  assert.deepEqual([j.state, paid().length], ['failed', 1]);
  how = {};
  await post('/api/thumbs/pick', { conn: ids.openai });
});

test('a paid picture behind a link that moves is fetched, never with the key, and else the link is shown', async () => {
  await post('/api/thumbs/pick', { conn: ids.custom });
  const fetched = () => got.filter((r) => r.method === 'GET' && r.url.includes('.png'));
  for (const [link, steps] of [[base + '/moved.png', 3], ['/moved.png', 3], ['/file.png', 1], ['../../file.png', 1], ['/slow.png', 2]]) {
    how = { link };
    const j = await order({});
    assert.deepEqual([j.state, j.items.length, j.links, j.text, paid().length, fetched().length], ['done', 1, [], '', 1, steps], link + ' ' + j.text);
    assert.ok(fetched().every((r) => !r.headers.authorization && !r.raw.length), 'no step gets the key');
  }
  // Every step is checked, so a redirect is no way into this PC.
  const other = http.createServer((req, res) => { hits++; res.end(png(1344, 768)); });
  let hits = 0;
  await new Promise((ok) => other.listen(0, '127.0.0.1', ok));
  for (const to of [`http://127.0.0.1:${other.address().port}/x.png`, 'https://169.254.169.254/x.png', 'https://localhost/x.png', 'file:///C:/Windows/win.ini']) {
    how = { link: '/inside.png', to };
    const j = await order({});
    assert.deepEqual([j.state, j.charged, paid().length, j.links], ['failed', 'yes', 1, [{ url: base + '/inside.png', open: true }]], to);
    assert.match(j.text, /made a picture, but Hive could not get it from the link.*open it soon/);
  }
  other.close();
  assert.equal(hits, 0);
  how = { link: '/round.png' };
  assert.equal((await order({})).links.length, 1);
  assert.equal(fetched().length, 18, 'it does not go round for ever');
  // One link that fails does not cost the others, and more than were asked for are kept too.
  how = { links: ['/file.png', '/gone.png', '/moved.png'] };
  const j = await order({});
  assert.deepEqual([j.state, j.items.length, j.links], ['done', 2, [{ url: base + '/gone.png', open: true }]]);
  how = {};
});

test('what was paid for and arrived is kept, also when Hive cannot open it', async () => {
  const aside = () => fs.readdirSync(DIR).filter((n) => n.startsWith('not opened'));
  for (const n of aside()) fs.rmSync(path.join(DIR, n));
  const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(300, 7)]);
  for (const does of [{ pic: gif }, { bytes: gif, type: 'image/gif' }]) {
    how = does;
    const j = await order({}), [name] = aside();
    assert.deepEqual([j.state, j.charged, aside().length], ['failed', 'yes', 1]);
    assert.ok(name.endsWith('.gif') && j.text.includes(name), j.text);
    assert.ok(fs.readFileSync(path.join(DIR, name)).equals(gif));
    fs.rmSync(path.join(DIR, name));
  }
  how = { bytes: png(1344, 768), type: 'image/png' };
  assert.equal((await order({})).items.length, 1, 'a service that answers with the picture itself');
  how = {};
  await post('/api/thumbs/pick', { conn: ids.openai });
});

test('a disk that takes nothing: the picture stays in memory until it does', async () => {
  const back = path.join(DIR, '.hive'), away = path.join(DIR, 'hive-away');
  fs.renameSync(back, away); fs.writeFileSync(back, 'in the way'); // nothing can be written there now
  let j;
  try {
    j = await order({ count: 2 });
    assert.deepEqual([j.state, j.items.map((m) => [m.unsaved, m.file])], ['done', [[true, ''], [true, '']]], j.text);
    assert.match(j.text, /only in memory now.*Save again/);
    const r = await call('GET', '/api/thumbs/picture?id=' + j.items[0].id, null, true);
    assert.deepEqual([r.status, r.data.readUInt32BE(16)], [200, 1920], 'it can be looked at and saved from the page');
    await post('/api/thumbs/keep', { id: j.items[0].id, on: true });
    assert.match((await refused('/api/thumbs/crop', { id: j.items[0].id }, 500)).error, /Make room/);
  } finally { fs.rmSync(back); fs.renameSync(away, back); }
  const [a, b] = j.items, m = await post('/api/thumbs/crop', { id: a.id });
  assert.deepEqual([m.unsaved, m.kept, readPng(file(m)).w, fs.existsSync(path.join(back, a.id + '.ai.png'))], [undefined, true, 1920, true]);
  await post('/api/thumbs/delete', { id: b.id });
  assert.ok(!(await thumbs()).items.some((x) => x.id === b.id));
  assert.equal((await thumbs()).jobs.find((x) => x.id === j.id).text, '', 'the note goes when it is solved');
});

test('when the finished file cannot be written, the order still counts and the original is safe', async () => {
  const j = await order({}), [m] = j.items, was = file(m), end = path.join(DIR, m.file);
  fs.rmSync(end); fs.mkdirSync(end); // a folder is in the way
  await refused('/api/thumbs/crop', { id: m.id, x: 0 }, 500);
  fs.rmdirSync(end); fs.writeFileSync(end, was);
  assert.ok(!fs.readdirSync(DIR).some((n) => n.endsWith('.hive-tmp')));
  assert.equal((await post('/api/thumbs/crop', { id: m.id, x: 0 })).rev, m.rev + 1);
});

test('after a backup was put back, the pictures are read again', async () => {
  const j = await order({}), [m] = j.items, back = path.join(DIR, '.hive');
  const names = [path.join(DIR, m.file), ...fs.readdirSync(back).filter((n) => n.startsWith(m.id)).map((n) => path.join(back, n))];
  const { name } = await post('/api/backup/make', {});
  await post('/api/thumbs/keep', { id: m.id, on: true });
  for (const n of names) fs.rmSync(n);
  assert.ok(!(await thumbs()).items.some((x) => x.id === m.id));
  await post('/api/backup/restore', { name });
  const now = (await thumbs()).items.find((x) => x.id === m.id);
  assert.ok(now && now.kept === false && now.rev > m.rev, 'the facts of the backup, and a new address so the page does not show an old picture');
  // The same without a server: the index is forgotten, and old facts do not win.
  fs.mkdirSync(T._.BACK, { recursive: true });
  const facts = path.join(T._.BACK, m.id + '.json'), text = fs.readFileSync(facts, 'utf8');
  T.reload();
  assert.equal(T.state().items.find((x) => x.id === m.id).name, m.name);
  fs.writeFileSync(facts, JSON.stringify({ ...JSON.parse(text), name: 'Restored' }));
  assert.equal(T.state().items.find((x) => x.id === m.id).name, m.name);
  T.reload();
  assert.equal(T.state().items.find((x) => x.id === m.id).name, 'Restored');
  fs.writeFileSync(facts, text);
});

test('something goes wrong: asked once, and honest about the money', async () => {
  const before = await spent();
  for (const [does, says, charged] of [
    [{ status: 500 }, /may charge for it anyway/, 'maybe'], [{ drop: true }, /broke before.*may charge/, 'maybe'],
    [{ status: 401 }, /did not accept the key/, 'no'], [{ status: 429 }, /Nothing was made/, 'no'],
    [{ status: 400, answer: { error: { code: 'billing_hard_limit_reached', message: 'x' } } }, /no credit left/, 'no'],
    [{ status: 400, answer: { error: { code: 'moderation_blocked', message: `no ${KEY}` } } }, /did not want to make/, 'maybe'],
    [{ status: 400, answer: { error: { message: 'bad size' } } }, /It said: "bad size"/, 'no'],
    [{ pic: Buffer.from('<svg xmlns="x">'.repeat(20)) }, /not a PNG/, 'yes'],
  ]) {
    how = does;
    const j = await order({});
    assert.deepEqual([j.state, j.charged, paid().length], ['failed', charged, 1], JSON.stringify(does) + j.text);
    assert.match(j.text, says);
    assert.equal(/may charge/.test(j.text), charged === 'maybe');
    assert.ok(!j.text.includes(KEY));
  }
  assert.ok((await spent()).cost > before.cost, 'money that may be gone counts for the limit');
  how = { fewer: true };
  const some = await order({ count: 3 });
  assert.deepEqual([some.state, some.items.length], ['done', 2]);
  assert.match(some.text, /made 2 of 3/);
  how = {};
});

test('one press is one order, and it can be stopped', async () => {
  how = { wait: 900 };
  got.length = 0;
  const b = { scene: 'Once', once: 'press-1' };
  const [x, y] = await Promise.all([post('/api/thumbs/make', b), post('/api/thumbs/make', b)]);
  assert.equal(x.job, y.job);
  for (let i = 0; i < 50 && !paid().length; i++) await wait(20);
  await post('/api/thumbs/stop', { job: x.job });
  for (let i = 0; i < 50 && (await thumbs()).jobs.find((j) => j.id === x.job).state === 'live'; i++) await wait(20);
  const j = (await thumbs()).jobs.find((q) => q.id === x.job);
  assert.deepEqual([j.state, paid().length], ['failed', 1]);
  assert.match(j.text, /^Stopped\. Your AI may charge/);
  await post('/api/thumbs/forget', { job: x.job });
  assert.ok(!(await thumbs()).jobs.some((q) => q.id === x.job));
  how = {};
});

test('the monthly limit holds an order back until the person says yes', async () => {
  await post('/api/usage/set', { limit: 0.01 });
  got.length = 0;
  assert.equal((await get('/api/thumbs/quote')).room, false);
  assert.ok((await refused('/api/thumbs/make', { scene: 'x' }, 409)).limit);
  assert.equal(paid().length, 0);
  assert.equal((await order({ over: true })).state, 'done');
  await post('/api/usage/set', { limit: 0 });
});

test('an agent: the question says the price, and the answer brings a small picture', async () => {
  const js = `const T = require('./lib/thumbs'); (async () => {
    const q = T.quote({ scene: 'x', count: 2, from_studio: true });
    const r = await T.run({ scene: 'A dragon lands', count: 1, from_studio: true }, undefined, { agent: 'a1', name: 'artist', chat: 'c1' });
    let bad = '', off = '', price = '';
    // The yes was for one AI. Picking another one meanwhile changes nothing.
    const pick = T.routes.POST['/api/thumbs/pick'];
    T.quote({ scene: 'agreed' }); pick({ conn: '${ids.gemini}' }); await T.run({ scene: 'agreed' }); pick({ conn: '${ids.openai}', price: 0.01 });
    T.quote({ scene: 'dearer' }); pick({ price: 0.05 }); try { await T.run({ scene: 'dearer' }); } catch (e) { price = e.message; } pick({ price: '' });
    try { await T.run({ scene: '' }); } catch (e) { bad = e.message; }
    const c = new AbortController(); c.abort();
    try { await T.run({ scene: 'x' }, c.signal); } catch (e) { off = e.name + ' ' + e.message; }
    process.stdout.write('@@' + JSON.stringify({ q, text: r.text, images: r.images.map((i) => [i.mime, i.data.length > 1000]), bad, off, price }), () => process.exit(0));
  })()`;
  got.length = 0;
  const out = await new Promise((ok, no) => { let s = ''; const p = spawn(process.execPath, ['-e', js], { cwd: path.join(__dirname, '..'), env: ENV }); p.stdout.on('data', (d) => { s += d; }); p.stderr.on('data', (d) => { s += d; }); p.on('exit', () => (s.includes('@@') ? ok(JSON.parse(s.split('@@')[1])) : no(new Error(s)))); });
  assert.deepEqual([out.q.label, out.q.cost.toFixed(3)], ['Makes 2 thumbnails', '0.068']);
  assert.match(out.q.text, /^ChatGPT \(GPT Image 2\.6 Flare\), about \$0\.07, plus the pictures sent along, which are counted apart and can cost more than the result\. Sent along: a picture of the open Studio place\.$/);
  assert.match(out.text, /^Made 1 thumbnail, about \$0\.04\. It is in Hive under Thumbnails:\n- id [0-9a-f]{12}, saved as "A dragon lands/);
  assert.deepEqual([out.images, paid().map((x) => x.url)], [[['image/jpeg', true]], ['/openai/v1/images/edits', '/openai/v1/images/generations']]);
  assert.match(out.price, /not the one you said yes to/);
  assert.ok(paid()[0].raw.includes(png(800, 600)));
  assert.match(out.bad, /Say what happens/);
  assert.match(out.off, /^AbortError Stopped before anything was sent/);
});

test('an agent uses saved references by name, and the question names them', async () => {
  const js = `const T = require('./lib/thumbs'); (async () => {
    const p = T.tool().input_schema.properties, say = (i) => T.quote(i).text, input = { scene: 'x', references: ["my 'DRAGON'", '../../Night: look?', "My 'dragon'"] };
    const text = say(input), none = say({ scene: 'x', references: ['Nobody'] }), many = say({ scene: 'x', from_studio: true });
    // Renamed after the question: the yes was for the picture that was shown.
    const d = T._.allSaved().find((r) => r.name === "My 'dragon'"); T._.saveRef({ id: d.id, name: 'Other' });
    const r = await T.run(input);
    let bad = ''; try { await T.run({ scene: 'x', references: ['Nobody'] }); } catch (e) { bad = e.message; }
    process.stdout.write('@@' + JSON.stringify({ about: p.references.description, last: Object.keys(p).pop(), text, none, bad, made: r.text }), () => process.exit(0));
  })()`;
  await post('/api/thumbs/pick', { conn: ids.openai });
  got.length = 0;
  const out = await new Promise((ok, no) => { let s = ''; const p = spawn(process.execPath, ['-e', js], { cwd: path.join(__dirname, '..'), env: ENV }); p.stdout.on('data', (d) => { s += d; }); p.stderr.on('data', (d) => { s += d; }); p.on('exit', () => (s.includes('@@') ? ok(JSON.parse(s.split('@@')[1])) : no(new Error(s)))); });
  assert.match(out.about, /"My 'dragon'" \(character, note: keep his hat\)/);
  assert.match(out.about, /"\.\.\/\.\.\/Night: look\?" \(style\)/);
  assert.match(out.text, /Sent along: your reference "My 'dragon'" \(character\), your reference "\.\.\/\.\.\/Night: look\?" \(style\)\.$/);
  assert.match(out.none, /^There is no saved reference called "Nobody"\. There are: /);
  assert.match(out.bad, /^There is no saved reference called "Nobody"/);
  assert.match(out.made, /^Made 1 thumbnail/);
  assert.equal(paid().length, 1);
  assert.match(paid()[0].text, /Image 1, a character: .*keep his hat[\s\S]*Image 2, only an example of a style/);
  assert.ok(paid()[0].text.includes('image-2.png') && !paid()[0].text.includes('image-3.png'), 'the same one twice goes once');
});

test('the person who picks the own plan never pays, also through an agent', async () => {
  got.length = 0;
  assert.equal((await post('/api/thumbs/pick', { way: 'plan' })).way, 'plan');
  assert.equal((await post('/api/thumbs/pick', { way: 'nonsense', quality: 'medium' })).way, undefined);
  assert.equal((await thumbs()).way, 'plan');
  const pick = "T.routes.POST['/api/thumbs/pick']";
  const out = await agent(`
    out.about = T.tool().description; out.a = await T.run({ scene: 'one' });
    // The yes was for the free way: turning the paid one on meanwhile does not make it cost money.
    T.quote({ scene: 'two' }); ${pick}({ way: 'key' }); out.b = await T.run({ scene: 'two' }); out.paid = T.tool().description;`);
  assert.match(out.about, /costs nothing here/);
  assert.match(out.paid, /Every picture costs the user money/);
  assert.ok(out.a.hand && out.b.hand);
  assert.equal(paid().length, 0);
  // And a yes to a price stays an order.
  const back = await agent(`T.quote({ scene: 'three' }); ${pick}({ way: 'plan' }); out.c = await T.run({ scene: 'three' }); ${pick}({ way: 'key' });`);
  assert.match(back.c.text, /^Made 1 thumbnail/);
  assert.equal(paid().length, 1);
  await post('/api/thumbs/pick', { way: 'key' });
});

test('the key is nowhere but in the request', async () => {
  assert.ok(!JSON.stringify(await get('/api/state')).includes(KEY));
  const look = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) look(p); else assert.ok(!fs.readFileSync(p).includes(KEY), p); } };
  look(HOME);
});
