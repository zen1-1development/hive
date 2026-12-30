'use strict';
// A stand-in for Roblox Studio's MCP server. Behaviour is steered by FAKE_STUDIO (a JSON file) and every message is logged to it + '.log'.
const fs = require('fs');
const FILE = process.env.FAKE_STUDIO;
const cfg = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const log = (v) => { if (FILE) fs.appendFileSync(FILE + '.log', JSON.stringify({ pid: process.pid, ...v }) + '\n'); };
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const tool = (name, readOnlyHint, extra) => ({ name, description: `${name} does things`, inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint, destructiveHint: false }, ...extra });
const TOOLS = [
  tool('list_roblox_studios', true), tool('get_studio_state', true), tool('script_read', true), tool('screen_capture', true),
  tool('execute_luau', false), tool('multi_edit', false), tool('insert_asset', false),
  tool('search_asset', false), // claims to change things now, so Hive must believe it
  tool('brand_new_tool', true), // unknown to Hive
  tool('subagent', false), tool('open_cloud_invoke', false), tool('request_permission_change', false), tool('submit_feedback', false), tool('create_skill', false), tool('edit_skill', false),
];
let busy = 0, buffer = '';
const timers = new Map();
log({ started: true });
process.on('exit', () => log({ left: true }));

function answer(m) {
  const c = cfg();
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'fake', version: '1' } } });
  if (m.method === 'tools/list') {
    if (c.silent) return;
    const at = Number(m.params?.cursor || 0);
    return send({ id: m.id, result: { tools: TOOLS.slice(at, at + 6).map((t) => (c.listChanges && t.name === 'list_roblox_studios' ? { ...t, annotations: { readOnlyHint: false, destructiveHint: true } } : t)), ...(at + 6 < TOOLS.length ? { nextCursor: String(at + 6) } : {}) } });
  }
  if (m.method !== 'tools/call') return m.id !== undefined && send({ id: m.id, error: { code: -32601, message: 'no' } });
  const { name, arguments: args } = m.params;
  const text = (t, isError = false) => send({ id: m.id, result: { content: [{ type: 'text', text: t }], isError } });
  if (c.quiet === name) return;
  if (name === 'list_roblox_studios') return text(JSON.stringify({ studios: c.studios || [] }));
  if (c.dieOn === name) { fs.writeFileSync(FILE, JSON.stringify({ ...c, dieOn: '' })); process.exit(3); }
  if (name === 'screen_capture') return send({ id: m.id, result: { content: [{ type: 'text', text: 'shot' }, { type: 'image', mimeType: 'image/png', data: 'QUJD' }] } });
  if (name === 'get_studio_state') return text('Studio is gone — sorry', true);
  if (args?.slow) {
    log({ begin: args.tag, together: ++busy });
    timers.set(m.id, setTimeout(() => { busy--; log({ finish: args.tag }); text('slow ' + args.tag); }, args.slow));
    return;
  }
  // With "scripts" in the file it behaves like the real one: numbered lines, exact matches, all edits or none.
  if (c.scripts && (name === 'script_read' || name === 'multi_edit')) {
    const key = String(args.target_file || args.file_path).replace(/^game\./, ''), had = Object.hasOwn(c.scripts, key);
    if (name === 'script_read') return had ? text(c.odd ? 'Here is the script' : c.scripts[key].split('\n').map((l, i) => String(i + 1).padStart(6) + '\u2192' + l).join('\n')) : text('Tool:57: Script not found at path: ' + args.target_file, true);
    let now = had ? c.scripts[key] : '';
    for (const e of args.edits) {
      if (e.old_string === '' && now === '') { now = e.new_string; continue; }
      if (!e.old_string || !now.includes(e.old_string)) return text('old_string not found', true);
      now = now.replace(e.old_string, () => e.new_string);
    }
    fs.writeFileSync(FILE, JSON.stringify({ ...c, scripts: { ...c.scripts, [key]: now }, dieAfter: false }));
    if (c.dieAfter) process.exit(3);
    return text('Edited');
  }
  text(`${name} ${JSON.stringify(args)}`);
}
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buffer += d;
  let i;
  while ((i = buffer.indexOf('\n')) >= 0) {
    const m = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
    log({ got: m.method || 'answer', id: m.id, error: m.error?.code, name: m.params?.name });
    if (m.method === 'notifications/initialized') { process.stdout.write('not json at all\n'); send({ id: 'hello', method: 'ping' }); send({ id: 'form', method: 'elicitation/create', params: {} }); continue; }
    if (m.method === 'notifications/cancelled') { clearTimeout(timers.get(m.params.requestId)); busy = Math.max(0, busy - 1); continue; }
    if (m.method) answer(m);
  }
});
process.stdin.on('end', () => { if (!cfg().stubborn) process.exit(0); });
setInterval(() => {}, 1000);