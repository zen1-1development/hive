'use strict';
/* The tools of one agent for a program that runs it (Claude Code, Grok): a small MCP server over HTTP on Hive's own port.
   Every run has its own address and its own random token. Both are gone when the run ends. A tool does exactly what it does for every other AI in Hive:
   the call goes through lib/chat.js, with the same checks and the same questions to the person. */
const http = require('http');
const crypto = require('crypto');
const S = require('./store');

const NAME = 'hive', PATH = '/bridge/', MOST = 2e7;
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const doors = new Map(); // id -> { token, tools, call, done }
const tune = { beat: 15000 };
let port = 0, own = null;

const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
// server.js says where Hive listens. Without it (in tests) the bridge listens by itself.
const at = (p) => { port = p; };
async function address() {
  if (port) return port;
  own ||= new Promise((ok, no) => { const s = http.createServer((q, r) => { handle(q, r); }); s.on('error', no); s.listen(0, '127.0.0.1', () => { s.unref(); ok(s.address().port); }); });
  return (port = await own);
}

// tools: [{ name, description, input_schema, together }]. together: several of these may run at once.
// call(name, input) -> { text, error, images: [{ mime, data }] }
async function open({ tools, call }) {
  const p = await address(), id = crypto.randomBytes(9).toString('hex'), token = crypto.randomBytes(32).toString('base64url');
  doors.set(id, { token, call, done: new Map(), tools: tools.map((t) => ({
    name: t.name, description: t.description, inputSchema: t.input_schema,
    // Claude Code runs only calls with this hint side by side. What may really run together is decided in lib/chat.js.
    annotations: { readOnlyHint: !!t.together }, _meta: { 'anthropic/maxResultSizeChars': 200000 },
  })) });
  return { url: `http://127.0.0.1:${p}${PATH}${id}`, token, close: () => doors.delete(id) };
}

const plain = (res, status, text = '') => { res.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(text); };
const json = (res, v) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(v)); };
const body = (req) => new Promise((ok, no) => {
  let size = 0; const parts = [];
  req.on('data', (c) => { size += c.length; if (size > MOST) { no(new Error('large')); req.destroy(); } else parts.push(c); });
  req.on('end', () => ok(Buffer.concat(parts).toString('utf8')));
  req.on('error', no);
});

async function handle(req, res) {
  try {
    // Only a program on this PC that was given the address. A web page always sends one of these two, so it never gets in.
    if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) return plain(res, 403, 'Forbidden');
    const door = doors.get(String(req.url).slice(PATH.length));
    if (!same((req.headers.authorization || '').replace(/^Bearer /i, ''), door ? door.token : crypto.randomBytes(32).toString('base64url')) || !door) { req.resume(); return plain(res, 403, 'Forbidden'); }
    if (req.method === 'DELETE') return plain(res, 200);
    if (req.method !== 'POST') return plain(res, 405, 'Not allowed');
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return plain(res, 415, 'JSON only');
    let m;
    try { m = JSON.parse(await body(req)); } catch { return plain(res, 400, 'Bad request'); }
    if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.method !== 'string') return plain(res, m?.result !== undefined || m?.error !== undefined ? 202 : 400);
    if (m.id === undefined || m.id === null) return plain(res, 202);
    const say = (v) => json(res, { jsonrpc: '2.0', id: m.id, ...v });
    if (m.method === 'initialize') {
      door.done.clear();
      const v = m.params?.protocolVersion;
      return say({ result: { protocolVersion: VERSIONS.includes(v) ? v : VERSIONS[1], capabilities: { tools: {} }, serverInfo: { name: NAME, version: '1' } } });
    }
    if (m.method === 'ping') return say({ result: {} });
    if (m.method === 'tools/list') return say({ result: { tools: door.tools } });
    if (m.method !== 'tools/call') return say({ error: { code: -32601, message: 'Not supported' } });
    return await run(door, m, req, res);
  } catch (e) {
    if (e.message !== 'large') console.error('bridge', e);
    if (!res.headersSent) plain(res, e.message === 'large' ? 413 : 500); else res.end();
  }
}

// A person may take long to say yes, so the answer is a stream that stays awake until then.
async function run(door, m, req, res) {
  const { name, arguments: input, _meta } = m.params || {}, key = JSON.stringify(m.id);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  let n = 0;
  const beat = setInterval(() => { if (_meta?.progressToken !== undefined) res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: _meta.progressToken, progress: ++n } })}\n\n`); else res.write(': hi\n\n'); }, tune.beat);
  beat.unref();
  res.on('close', () => clearInterval(beat));
  // The same call sent twice, after a line that dropped, is still one call.
  if (!door.done.has(key)) door.done.set(key, Promise.resolve().then(() => door.call(String(name || ''), input && typeof input === 'object' && !Array.isArray(input) ? input : {})).catch((e) => { if (!(e instanceof S.Fail)) console.error('bridge', e); return { text: e.message || 'It did not work.', error: true }; }));
  const r = await door.done.get(key);
  clearInterval(beat);
  const pics = (r.images || []).filter((p) => /^image\/(png|jpeg|webp|gif)$/.test(p.mime)).map((p) => ({ type: 'image', data: p.data, mimeType: p.mime }));
  const content = [...(r.text || !pics.length ? [{ type: 'text', text: r.text || '(nothing)' }] : []), ...pics];
  res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content, isError: !!r.error } })}\n\n`);
}

module.exports = { NAME, PATH, at, open, handle, tune, count: () => doors.size };
