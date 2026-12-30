'use strict';
/* A stand-in for `grok agent stdio`, made after the guides in github.com/xai-org/grok-build. Steered by FAKE_PLAN like fake-claude.js:
   { grok: { signedOut, usage, meta }, on(q) }. */
const fs = require('fs');
const http = require('http');
const plan = () => { delete require.cache[require.resolve(process.env.FAKE_PLAN)]; return require(process.env.FAKE_PLAN); };
const log = (v) => fs.appendFileSync(process.env.FAKE_PLAN + '.log', JSON.stringify({ app: 'grok', pid: process.pid, ...v }) + '\n');
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const args = process.argv.slice(2), G = plan().grok || {};
const profile = args.includes('--agent-profile') ? fs.readFileSync(args[args.indexOf('--agent-profile') + 1], 'utf8') : '';
log({ args, env: Object.keys(process.env), profile });
let server, system = '', id = 0, asked = 0;
const waiting = new Map();
const rpc = (method, params) => new Promise((ok, no) => {
  const req = http.request(server.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...Object.fromEntries(server.headers.map((h) => [h.name, h.value])) } }, (res) => {
    let t = ''; res.setEncoding('utf8'); res.on('data', (d) => { t += d; });
    res.on('end', () => { if (res.statusCode !== 200) return no(new Error('status ' + res.statusCode)); const line = /json/.test(res.headers['content-type']) ? t : t.split('\n').filter((l) => l.startsWith('data: ')).at(-1).slice(6); return ok(JSON.parse(line).result); });
  });
  req.on('error', no); req.end(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }));
});
const update = (u) => send({ method: 'session/update', params: { sessionId: 's1', update: u } });
async function talk(m) {
  const prompt = m.params.prompt[0].text;
  let results = [];
  for (let step = 0; ; step++) {
    const a = plan().on({ prompt, system, step, results, grok: true }) || {};
    if (a.fail) return send({ id: m.id, error: { code: -32000, message: a.fail } });
    if (a.kind) { update({ sessionUpdate: 'tool_call', toolCallId: 'own', title: 'run_terminal_cmd', kind: a.kind, status: 'in_progress', rawInput: { command: 'dir' } }); await new Promise((ok) => setTimeout(ok, 1500)); }
    if (a.own) { update({ sessionUpdate: 'tool_call', toolCallId: 'own', status: 'in_progress', ...a.own }); await new Promise((ok) => setTimeout(ok, 300)); }
    if (a.ask) { const yes = await new Promise((ok) => { waiting.set('own', ok); send({ id: 'own', method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 'own', ...a.ask }, options: [{ optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] } }); }); log({ permission: yes.outcome }); }
    const words = (a.say || '').match(/.{1,6}/gsu) || [], late = a.calls?.length ? '' : words.pop();
    for (const w of words) update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: w } });
    if (!a.calls?.length) { // the last words come after the end, as its guide warns
      send({ id: m.id, result: { stopReason: 'end_turn', _meta: { usage: { inputTokens: 130, outputTokens: 30 }, ...G.meta } } });
      if (late) setTimeout(() => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: late } }), 100);
      return undefined;
    }
    results = [];
    for (const c of a.calls) {
      const call = { toolCallId: 'c' + ++asked, title: 'use_tool', kind: 'other', rawInput: { tool_name: 'hive__' + c.name, tool_input: c.input || {} } };
      update({ sessionUpdate: 'tool_call', status: 'pending', ...call });
      const yes = await new Promise((ok) => { waiting.set('p' + asked, ok); send({ id: 'p' + asked, method: 'session/request_permission', params: { sessionId: 's1', toolCall: call, options: [{ optionId: 'always', kind: 'allow_always' }, { optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] } }); });
      log({ permission: yes.outcome });
      const r = await rpc('tools/call', { name: c.name, arguments: c.input || {} });
      results.push({ name: c.name, text: r.content.map((x) => x.text || '').join(''), error: r.isError });
    }
    log({ results });
  }
}
async function take(m) {
  if (!m.method) { waiting.get(m.id)?.(m.result); return; }
  log({ got: m.method, params: m.params });
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } }, authMethods: G.signedOut ? [{ id: 'grok.com' }, { id: 'xai.api_key' }] : [{ id: 'cached_token' }, { id: 'xai.api_key' }] } });
  else if (m.method === 'authenticate') send({ id: m.id, result: {} });
  else if (m.method === 'session/new') { server = m.params.mcpServers[0]; system = m.params._meta.systemPromptOverride; await rpc('initialize', { protocolVersion: '2025-06-18' }); send({ id: m.id, result: { sessionId: 's1', configOptions: [{ id: 'model', options: [{ value: 'grok-4.7' }, { value: 'grok-4.6' }] }] } }); }
  else if (m.method === 'session/set_config_option') send({ id: m.id, result: {} });
  else if (m.method === 'session/prompt') await talk(m);
  else if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: 'no' } });
}
let left = '';
process.stdin.setEncoding('utf8').on('data', (d) => { left += d; for (let i; (i = left.indexOf('\n')) >= 0;) { const l = left.slice(0, i); left = left.slice(i + 1); if (l.trim()) take(JSON.parse(l)).catch((e) => log({ broke: e.message })); } });
