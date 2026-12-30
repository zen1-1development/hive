'use strict';
/* A stand-in for Claude Code. It is steered by a script file, FAKE_PLAN: a module that exports { status, init, limits, on(q) }.
   on(q) is asked again and again, q = { prompt, system, model, effort, step, results }, and says what "the AI" does next: { say, calls: [{ name, input }], error, raw, die, wait }.
   Everything it was started with goes to FAKE_PLAN + '.log'. */
const fs = require('fs');
const http = require('http');
const plan = () => { delete require.cache[require.resolve(process.env.FAKE_PLAN)]; return require(process.env.FAKE_PLAN); };
const log = (v) => fs.appendFileSync(process.env.FAKE_PLAN + '.log', JSON.stringify({ app: 'claude', pid: process.pid, ...v }) + '\n');
const out = (v) => process.stdout.write((typeof v === 'string' ? v : JSON.stringify(v)) + '\n');
const args = process.argv.slice(2), opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const p = plan();
log({ args, env: Object.keys(process.env), cwd: process.cwd(), dir: fs.readdirSync('.') });

if (args[0] === 'auth') {
  const s = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'somebody@example.com', orgName: 'Private Org', subscriptionType: 'max', ...p.status };
  out(JSON.stringify(s, null, 2));
  process.exit(s.loggedIn ? 0 : 1);
}

let id = 0;
function rpc(server, method, params, headers) {
  return new Promise((ok, no) => {
    const body = JSON.stringify({ jsonrpc: '2.0', ...(method.startsWith('notifications/') ? {} : { id: ++id }), method, params });
    const req = http.request(server.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...server.headers, ...headers } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (d) => { t += d; });
      res.on('end', () => { if (res.statusCode === 202) return ok(null); if (res.statusCode !== 200) return no(new Error('status ' + res.statusCode)); const line = /json/.test(res.headers['content-type']) ? t : t.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).filter((l) => l.includes('"result"') || l.includes('"error"')).at(-1); const m = JSON.parse(line); return m.error ? no(new Error(m.error.message)) : ok(m.result); });
    });
    req.on('error', no); req.end(body);
  });
}
(async () => {
  let prompt = '';
  for await (const d of process.stdin.setEncoding('utf8')) prompt += d;
  const config = JSON.parse(fs.readFileSync(opt('--mcp-config'), 'utf8')), server = config.mcpServers.hive, system = fs.readFileSync(opt('--system-prompt-file'), 'utf8');
  let tools = [];
  try { await rpc(server, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fake', version: '1' } }); await rpc(server, 'notifications/initialized'); tools = (await rpc(server, 'tools/list')).tools; } catch (e) { log({ mcp: e.message }); }
  log({ prompt, system, server, tools: tools.map((t) => ({ name: t.name, together: t.annotations.readOnlyHint })) });
  out('a hint that is not JSON'); out('{"half": ');
  out({ type: 'system', subtype: 'init', apiKeySource: 'none', tools: tools.map((t) => 'mcp__hive__' + t.name), mcp_servers: [{ name: 'hive', status: tools.length ? 'connected' : 'failed' }], model: opt('--model'), ...p.init });
  out({ type: 'something_new', x: 1 });
  let results = [], last = '';
  for (let step = 0; ; step++) {
    const a = plan().on({ prompt, system, model: opt('--model'), effort: opt('--effort'), step, results }) || {};
    if (a.wait) await new Promise((ok) => setTimeout(ok, a.wait));
    for (const r of a.raw || []) out(r);
    if (a.die) { process.stderr.write(a.die === true ? '' : a.die); process.exit(1); }
    if (a.error) { out({ type: 'assistant', error: a.error, message: { content: [{ type: 'text', text: a.text || 'it broke' }] } }); out({ type: 'result', subtype: 'success', is_error: true, result: a.text || 'it broke', usage: {} }); process.exit(1); }
    if (p.limits) out({ type: 'rate_limit_event', rate_limit_info: p.limits });
    out({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, output_tokens: 1 } } } });
    out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } });
    for (const w of (a.say || '').match(/.{1,5}/gsu) || []) out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } } });
    if (a.hang) await new Promise(() => setInterval(() => {}, 1000));
    out({ type: 'stream_event', event: { type: 'message_delta', delta: {}, usage: { output_tokens: 30 } } });
    out({ type: 'stream_event', event: { type: 'message_stop' } });
    out({ type: 'assistant', message: { content: [{ type: 'text', text: a.say || '' }] } });
    last = a.say || last;
    if (!a.calls?.length) break;
    const one = async (c) => { const r = await rpc(server, 'tools/call', { name: c.name, arguments: c.input || {}, _meta: { progressToken: 7 } }).catch((e) => ({ content: [{ type: 'text', text: e.message }], isError: true })); return { name: c.name, text: r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n'), images: r.content.filter((x) => x.type === 'image'), error: r.isError }; };
    const together = a.calls.every((c) => tools.find((t) => t.name === c.name)?.annotations.readOnlyHint);
    if (together) results = await Promise.all(a.calls.map(one)); else { results = []; for (const c of a.calls) results.push(await one(c)); }
    log({ results });
  }
  out({ type: 'result', subtype: 'success', is_error: false, result: last, total_cost_usd: 1.23, usage: { input_tokens: 10, output_tokens: 30 } });
  // Like the real one: it leaves by itself.
})();
