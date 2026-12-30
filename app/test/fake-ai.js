'use strict';
/* Pretend AIs on this PC, for trying Hive without a real key or any cost.

   node test/fake-ai.js            three servers (Claude, Responses, Chat Completions) with a scripted demo team run
   node test/fake-ai.js --hive     the same, plus a whole Hive in a temp folder: demo team, connections and a pretend Studio
   node test/fake-ai.js --measure  one pretend job, and what was sent for it: bytes, tokens and about what it would cost
   options: --port 48100  --slow 30 (ms between pieces of text)  --hive-port 48200  --app <another app folder>  --tools <a list of Studio's tools as JSON>

   Any key works. A key with "bad" in it is refused, one with "poor" in it has no credit.
   The servers are strict: like the real ones they refuse unanswered tool calls and a changed history. */
const http = require('http');
const crypto = require('crypto');

const sha = (v) => crypto.createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('base64');
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const rid = (p) => p + crypto.randomBytes(6).toString('hex');

/* ---------- what each AI was asked, in one shape for all three ---------- */
// { wire, model, key, body, system, tools: [{ name, schema }], user, results: [{ name, text, error, images }], steps }
function read(wire, body) {
  const out = { wire, model: body.model, body, user: '', results: [], steps: 0 };
  const names = {};
  const said = (t) => { out.user = t; out.results = []; out.steps = 0; };
  const text = (c) => (typeof c === 'string' ? c : (c || []).filter((p) => p.text).map((p) => p.text).join('\n'));
  if (wire === 'messages') {
    out.system = text(body.system);
    out.tools = (body.tools || []).map((t) => ({ name: t.name, schema: t.input_schema }));
    for (const m of body.messages) {
      if (m.role === 'assistant') { out.steps++; for (const b of m.content) if (b.type === 'tool_use') names[b.id] = b.name; continue; }
      if (typeof m.content === 'string') { said(m.content); continue; }
      for (const b of m.content) {
        if (b.type === 'text') said(b.text);
        if (b.type === 'tool_result') out.results.push({ name: names[b.tool_use_id], text: text(b.content), error: !!b.is_error, images: Array.isArray(b.content) ? b.content.filter((p) => p.type === 'image').length : 0 });
      }
    }
  } else if (wire === 'responses') {
    out.system = body.instructions;
    out.tools = (body.tools || []).map((t) => ({ name: t.name, schema: t.parameters }));
    let was = '';
    for (const it of body.input) {
      if (it.type === 'function_call') names[it.call_id] = it.name;
      if (it.type === 'function_call_output') out.results.push({ name: names[it.call_id], text: text(it.output), images: Array.isArray(it.output) ? it.output.filter((p) => p.type === 'input_image').length : 0 });
      else if (it.role === 'user') { if (Array.isArray(it.content) && it.content.some((p) => p.type === 'input_image')) out.results.at(-1).images++; else said(text(it.content)); }
      else if (was !== 'ai') out.steps++;
      was = it.type === 'function_call_output' || it.role === 'user' ? 'me' : 'ai';
    }
  } else {
    out.tools = (body.tools || []).map((t) => ({ name: t.function.name, schema: t.function.parameters }));
    for (const m of body.messages) {
      if (m.role === 'system') out.system = text(m.content);
      if (m.role === 'assistant') { out.steps++; for (const c of m.tool_calls || []) names[c.id] = c.function.name; }
      if (m.role === 'tool') out.results.push({ name: names[m.tool_call_id], text: text(m.content), images: 0 });
      if (m.role === 'user') { if (Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url')) out.results.at(-1).images++; else said(text(m.content)); }
    }
  }
  if (body.tool_choice === 'none' || body.tool_choice?.type === 'none') { out.mute = out.tools.length > 0; out.tools = []; }
  return out;
}

/* ---------- the rules the real services enforce ---------- */
const emitted = new Map(); // id -> what was sent, so a changed copy is noticed
const bare = (v) => JSON.stringify(v, (k, x) => (k === 'cache_control' ? undefined : x));
// After a summary only what comes from there on counts.
const summed = (body, n = Infinity) => body.messages.findLastIndex((m, i) => i < n && Array.isArray(m.content) && m.content.some((b) => b.type === 'compaction' && b.content));
const seal = (body, n) => sha(bare([body.system, [...(body.tools || [])].sort((a, b) => (a.name < b.name ? -1 : 1)), body.messages.slice(Math.max(0, summed(body, n)), n)]));
function check(wire, body, req, old, simple) {
  // An older or simpler service: it knows none of the settings that save money.
  if (simple) for (const k of ['context_management', 'cache_control', 'prompt_cache_key', 'session_id']) if (k in body && !(wire === 'messages' && k === 'cache_control' && !body.cache_control.ttl)) return `${k}: Extra inputs are not permitted`;
  if (!body.model) return 'model: Field required';
  if (body.stream !== true) return 'the fake only streams';
  for (const k of ['temperature', 'top_p', 'top_k']) if (k in body) return `${k}: not supported`;
  if (wire === 'messages') {
    if (req.headers['anthropic-version'] !== '2026-10-21') return 'anthropic-version: wrong';
    if (!(body.max_tokens > 0)) return 'max_tokens: Field required';
    const notes = /^claude-(fable-5-2|opus-5-6|sonnet-5-6)$/.test(body.model);
    if (/thinking-display-updates-2026-08-18/.test(req.headers['anthropic-beta'] || '') !== !!body.thinking) return 'the display beta and field belong together';
    if (body.thinking && (!notes || JSON.stringify(body.thinking) !== '{"type":"adaptive","display":"updates"}')) return 'thinking.display: wrong for this model';
    if (body.thinking && old) return "thinking.adaptive.display: Input should be 'omitted' or 'summarized'";
    if (body.fallbacks && !/server-side-fallback-2026-07-01/.test(req.headers['anthropic-beta'] || '')) return 'fallbacks: Extra inputs are not permitted';
    if (body.messages[0]?.role !== 'user') return 'messages: first message must use the "user" role';
    if (body.messages.at(-1).role !== 'user' && !emitted.has('pause')) return 'messages: assistant prefill is not supported';
    const edit = body.context_management?.edits?.[0], beta = /compact-2026-01-12/.test(req.headers['anthropic-beta'] || '');
    if (!!edit !== beta) return 'context_management: the compact beta and field belong together';
    if (edit && (edit.type !== 'compact_20260112' || edit.trigger?.type !== 'input_tokens' || edit.trigger.value < 50000 || /(haiku|opus|sonnet)-4-5/.test(body.model))) return 'context_management: wrong';
    if (!edit && summed(body) >= 0) return 'messages: a compaction block needs context_management';
    const marks = [...(Array.isArray(body.system) ? body.system : []).map((b) => b.cache_control), body.cache_control].filter(Boolean);
    if (marks.some((c, i) => c.type !== 'ephemeral' || (c.ttl && c.ttl !== '1h') || (i && c.ttl && !marks[i - 1].ttl))) return 'cache_control.ttl: a longer one must come before a shorter one';
    let open = [];
    for (const [i, m] of body.messages.entries()) {
      if (typeof m.content !== 'string') for (const [j, b] of m.content.entries()) {
        if (b.type === 'text' && !b.text) return `messages.${i}: text content blocks must be non-empty`;
        if (b.type === 'thinking' && i > summed(body) && b.signature !== seal(body, i)) return `messages.${i}.content.${j}: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation.`;
      }
      if (typeof m.content !== 'string' && !m.content.length) return `messages.${i}: content must not be empty`;
      const got = m.role === 'user' && Array.isArray(m.content) ? m.content.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id) : [];
      if (String([...open].sort()) !== String([...got].sort())) return `messages.${i}: \`tool_use\` ids were found without \`tool_result\` blocks immediately after`;
      open = m.role === 'assistant' ? m.content.filter((b) => b.type === 'tool_use').map((b) => b.id) : [];
    }
    if (open.length) return 'unanswered tool_use';
  } else if (wire === 'responses') {
    if (body.store !== false) return 'store: the fake wants false';
    if (body.context_management && (body.model.startsWith('grok') || body.context_management[0].type !== 'compaction' || !(body.context_management[0].compact_threshold > 0))) return "Unknown parameter: 'context_management'";
    if ('prompt_cache_key' in body && !/^[\w-]{1,64}$/.test(body.prompt_cache_key)) return "Invalid 'prompt_cache_key'";
    const calls = new Set(), done = new Set();
    for (const it of body.input) {
      if (it.id && emitted.has(it.id) && emitted.get(it.id) !== bare(it)) return `Item ${it.id} was changed`;
      if (it.type === 'reasoning' && !it.encrypted_content) return `Item with id '${it.id}' not found. Items are not persisted when store is false.`;
      if (it.type === 'function_call') calls.add(it.call_id);
      if (it.type === 'function_call_output') { if (!calls.has(it.call_id)) return `No tool call found for function call output with call_id ${it.call_id}.`; done.add(it.call_id); }
    }
    for (const c of calls) if (!done.has(c)) return `No tool output found for function call ${c}.`;
  } else {
    const routed = /^(anthropic|openai)\//.test(body.model);
    for (const k of ['session_id', 'cache_control', 'prompt_cache_key', 'context_management']) if (k in body && (!routed || /prompt|context/.test(k))) return `Unknown field ${k}`;
    if (body.cache_control && !body.model.startsWith('anthropic/')) return 'Unknown field cache_control';
    let open = new Set();
    for (const m of body.messages) {
      if (m.role === 'tool') { if (!open.delete(m.tool_call_id)) return 'tool message without a call'; continue; }
      if (open.size) return "An assistant message with 'tool_calls' must be followed by tool messages";
      for (const c of m.tool_calls || []) { if (emitted.has(c.id) && emitted.get(c.id) !== bare(c) && !c.function.arguments.includes('INVALID_JSON')) return `Tool call ${c.id} was changed (missing thought_signature)`; open.add(c.id); }
      if (m.reasoning_details && !emitted.has(sha(bare(m.reasoning_details)))) return 'reasoning_details were changed';
    }
    if (open.size) return "An assistant message with 'tool_calls' must be followed by tool messages";
  }
  return '';
}

/* ---------- answering ----------
   A script turns what was asked into a reply:
   { say, compact (a summary), update, calls: [{ name, input, raw }], stop, think, wait, cut, midError, status, error, headers, usage, fallback } */
const bits = (s, n) => { const out = []; const all = [...String(s)]; for (let i = 0; i < all.length; i += n) out.push(all.slice(i, i + n).join('')); return out; };
function* frames(wire, r, ask) {
  const calls = (r.calls || []).map((c) => ({ id: rid(wire === 'messages' ? 'toolu_' : 'call_'), ...c, json: c.raw ?? JSON.stringify(c.input || {}) }));
  const usage = { in: 1200, wrote: 0, hour: 0, out: 40 + String(r.say || '').length, ...r.usage };
  const cached = usage.cached ?? (wire === 'messages' ? usage.in - 200 - usage.wrote : 0);
  const ev = (type, v) => `event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`;
  const data = (v) => `data: ${JSON.stringify(v)}\n\n`;
  if (wire === 'messages') {
    yield ev('message_start', { message: { id: rid('msg_'), type: 'message', role: 'assistant', model: r.fallback || ask.model, content: [], stop_reason: null, usage: { input_tokens: usage.in - cached - usage.wrote, cache_read_input_tokens: cached, cache_creation_input_tokens: usage.wrote, cache_creation: { ephemeral_5m_input_tokens: usage.wrote - usage.hour, ephemeral_1h_input_tokens: usage.hour }, output_tokens: 1 } } });
    yield ev('ping', {});
    let i = 0;
    if (r.compact !== undefined) {
      yield ev('content_block_start', { index: i, content_block: { type: 'compaction', content: null } });
      yield ev('content_block_delta', { index: i, delta: { type: 'compaction_delta', content: r.compact } });
      yield ev('content_block_stop', { index: i++ });
    }
    if (r.think !== false) {
      yield ev('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
      yield ev('content_block_delta', { index: i, delta: { type: 'thinking_delta', thinking: '' } });
      yield ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: seal(ask.body, ask.body.messages.length) } });
      yield ev('content_block_stop', { index: i++ });
    }
    if (r.say) {
      yield ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
      for (const b of bits(r.say, 5)) yield { text: b, out: ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: b } }) };
      yield ev('content_block_stop', { index: i++ });
    }
    if (r.update !== undefined) { // a progress note is its own thinking block, empty unless asked for
      const text = ask.body.thinking?.display === 'updates' ? r.update : '';
      yield ev('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
      for (const b of text ? bits(text, 8) : ['']) yield ev('content_block_delta', { index: i, delta: { type: 'thinking_delta', thinking: b } });
      yield ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: seal(ask.body, ask.body.messages.length) } });
      yield ev('content_block_stop', { index: i++ });
    }
    if (r.midError) { yield ev('error', { error: { type: 'overloaded_error', message: 'Overloaded' } }); return; }
    for (const c of calls) {
      yield ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: c.id, name: c.name, input: {} } });
      for (const b of bits(c.json, 9)) yield ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: b } });
      yield ev('content_block_stop', { index: i++ });
    }
    if (r.stop === 'pause_turn') emitted.set('pause', 1);
    yield ev('message_delta', { delta: { stop_reason: r.stop || (calls.length ? 'tool_use' : 'end_turn') }, usage: { output_tokens: usage.out, ...(r.iterations ? { iterations: r.iterations } : {}) } });
    yield ev('message_stop', {});
  } else if (wire === 'responses') {
    const output = [];
    const item = (it) => { emitted.set(it.id, bare(it)); output.push(it); return ev('response.output_item.done', { output_index: output.length - 1, item: it }); };
    yield ev('response.created', { response: { id: rid('resp_'), status: 'in_progress' } });
    if (r.compact !== undefined) yield item({ id: rid('cmp_'), type: 'compaction', encrypted_content: sha(r.compact) });
    if (r.think !== false) yield item({ id: rid('rs_'), type: 'reasoning', summary: [], encrypted_content: sha(String(Math.random())) });
    if (r.say) {
      for (const b of bits(r.say, 5)) yield { text: b, out: ev('response.output_text.delta', { output_index: output.length, delta: b }) };
      yield item({ id: rid('msg_'), type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: r.say, annotations: [] }] });
    }
    if (r.midError) { yield ev('error', { code: 'server_error', message: 'The server had an error' }); return; }
    for (const c of calls) {
      for (const b of ask.model.startsWith('grok') ? [] : bits(c.json, 9)) yield ev('response.function_call_arguments.delta', { output_index: output.length, delta: b });
      yield item({ id: rid('fc_'), type: 'function_call', status: 'completed', call_id: c.id, name: c.name, arguments: c.json });
    }
    const end = r.stop === 'max_tokens' ? 'incomplete' : 'completed';
    yield ev(`response.${end}`, { response: { status: end, output, incomplete_details: end === 'incomplete' ? { reason: 'max_output_tokens' } : null, usage: { input_tokens: usage.in, input_tokens_details: { cached_tokens: cached, cache_write_tokens: usage.wrote }, output_tokens: usage.out } } });
    if (ask.model.startsWith('grok')) yield 'data: [DONE]\n\n';
  } else {
    const chunk = (delta, finish = null, more = {}) => data({ id: 'gen-1', object: 'chat.completion.chunk', model: ask.model, choices: [{ index: 0, delta, finish_reason: finish }], ...more });
    yield ': OPENROUTER PROCESSING\n\n';
    yield chunk({ role: 'assistant', content: '' });
    if (r.think !== false) {
      const sig = rid('sig');
      emitted.set(sha(bare([{ type: 'reasoning.text', text: 'Thinking it over', index: 0, format: 'x', signature: sig }])), 1);
      yield chunk({ reasoning_details: [{ type: 'reasoning.text', text: 'Thinking ', index: 0, format: 'x' }] });
      yield chunk({ reasoning_details: [{ type: 'reasoning.text', text: 'it over', index: 0, format: 'x' }] });
      yield chunk({ reasoning_details: [{ type: 'reasoning.text', index: 0, format: 'x', signature: sig }] });
    }
    for (const b of bits(r.say || '', 5)) yield { text: b, out: chunk({ content: b }) };
    if (r.midError) { yield data({ id: 'gen-1', error: { code: 502, message: 'Provider returned error' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] }); return; }
    for (const [n, c] of calls.entries()) {
      const extra = { google: { thought_signature: rid('ts') } };
      emitted.set(c.id, bare({ id: c.id, type: 'function', function: { name: c.name, arguments: c.json }, extra_content: extra }));
      yield chunk({ tool_calls: [{ index: n, id: c.id, type: 'function', function: { name: c.name, arguments: '' }, extra_content: extra }] });
      for (const b of bits(c.json, 9)) yield chunk({ tool_calls: [{ index: n, function: { arguments: b } }] });
    }
    yield chunk({}, r.stop === 'max_tokens' ? 'length' : r.stop === 'refusal' ? 'content_filter' : calls.length ? 'tool_calls' : 'stop');
    yield data({ id: 'gen-1', choices: [], usage: { prompt_tokens: usage.in, completion_tokens: usage.out, ...(cached || usage.wrote ? { prompt_tokens_details: { cached_tokens: cached, cache_write_tokens: usage.wrote } } : {}), ...(usage.cost !== undefined ? { cost: usage.cost } : {}) } });
    yield 'data: [DONE]\n\n';
  }
}

const MODELS = {
  messages: ['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
  responses: ['gpt-6.3-astra', 'gpt-6.1-sol', 'grok-4.7', 'text-embedding-4', 'gpt-image-2', 'tts-2', 'whisper-2', 'omni-moderation-latest'],
  chat: ['models/gemini-4-pro', 'models/gemini-embedding-2', 'qwen4:14b', 'anthropic/claude-opus-5.6'],
};
function modelList(wire, url) {
  if (wire !== 'messages') return { object: 'list', data: MODELS[wire].map((id, i) => ({ id, object: 'model', created: 1790000000 - i, ...(id.includes('/claude') ? { supported_parameters: ['tools'], architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, pricing: { prompt: '0.000004', completion: '0.00002', input_cache_read: '0.0000002', input_cache_write: '0.000005' } } : {}) })) };
  // Two pages, like a long list
  const after = MODELS.messages.indexOf(url.searchParams.get('after_id'));
  const data = MODELS.messages.slice(after + 1, after + 3).map((id) => ({
    id, type: 'model', display_name: id, max_input_tokens: 1000000, max_tokens: id.includes('haiku') ? 32000 : 128000, allowed_fallback_models: id.includes('haiku') ? [] : ['claude-opus-5'],
    capabilities: { image_input: { supported: true }, effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, max: { supported: !id.includes('haiku') } } },
  }));
  return { data, has_more: after + 3 < MODELS.messages.length, last_id: data.at(-1)?.id };
}

/* ---------- the servers ---------- */
// start({ script, slow, chop, port }) -> { claude, responses, chat: { url, port }, asked: [], use(script), close() }
async function start({ script = demo, slow = 0, chop = 0, port = 0 } = {}) {
  const me = { asked: [], use: (s) => { script = s; }, set: (o) => { if ('slow' in o) slow = o.slow; if ('chop' in o) chop = o.chop; } };
  const servers = [];
  const PATHS = { messages: '/v1/messages', responses: '/v1/responses', chat: '/v1/chat/completions' };
  async function make(wire, at) {
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      const parts = [];
      for await (const c of req) parts.push(c);
      const key = wire === 'messages' ? req.headers['x-api-key'] || '' : (req.headers.authorization || '').replace(/^Bearer /, '');
      const no = (status, error, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(wire === 'messages' ? { type: 'error', error } : { error })); };
      if (/bad/.test(key)) return no(401, { type: 'authentication_error', code: 'invalid_api_key', message: `Incorrect API key provided: ${key}` });
      if (req.method === 'GET' && url.pathname === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(modelList(wire, url))); }
      if (req.method !== 'POST' || url.pathname !== PATHS[wire]) return no(404, { type: 'not_found_error', message: 'Not found' });
      if (/poor/.test(key)) return no(wire === 'responses' ? 429 : 402, { type: wire === 'responses' ? 'insufficient_quota' : 'billing_error', message: 'No credit' });
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      const wrong = check(wire, body, req, me.old, me.simple);
      if (wrong) { me.wrong = wrong; return no(400, { type: 'invalid_request_error', message: wrong }); }
      if (/missing/.test(body.model)) return no(404, { type: 'not_found_error', code: 'model_not_found', message: `model: ${body.model}` });
      const ask = { ...read(wire, body), key, headers: req.headers };
      me.asked.push(ask);
      let gone = false;
      res.on('close', () => { if (!res.writableFinished) { gone = true; ask.gone = true; } });
      const r = await script(ask, me);
      if (r.wait) await nap(r.wait);
      if (r.status) return no(r.status, r.error || { type: 'api_error', message: 'Trouble' }, r.headers);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (chop) { // everything in tiny slices of bytes: splits letters, lines and events
        const all = Buffer.from([...frames(wire, r, ask)].map((f) => f.out || f).join('').replace(/\n/g, chop % 2 ? '\n' : '\r\n'));
        for (let i = 0; i < all.length && !gone; i += chop) { res.write(all.subarray(i, i + chop)); if (i % (chop * 16) === 0) await new Promise(setImmediate); }
        return res.end();
      }
      let said = 0;
      for (const f of frames(wire, r, ask)) {
        if (gone) return;
        if (r.cut !== undefined && f.text && (said += f.text.length) > r.cut) { await nap(30); return res.destroy(); }
        res.write(f.out || f);
        if (f.text && (r.slow ?? slow)) await nap(r.slow ?? slow);
      }
      res.end();
    });
    await new Promise((ok, bad) => { server.on('error', bad); server.listen(at, '127.0.0.1', ok); });
    servers.push(server);
    const p = server.address().port;
    return { port: p, url: `http://127.0.0.1:${p}/v1` };
  }
  me.claude = await make('messages', port);
  me.responses = await make('responses', port && port + 1);
  me.chat = await make('chat', port && port + 2);
  me.close = () => Promise.all(servers.map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); })));
  return me;
}

/* ---------- the demo ---------- */
// A lead splits the work, teammates use Studio, one step needs a yes, everybody reports.
const PARTS = [
  'Goal: a coin pickup that feels good. The place is "Pirate Bay". The coins are parts in Workspace/Coins.\n\nMake the pickup script in ServerScriptService/Coins and count on the server only.\n\nDone means: touching a coin adds 1, once, and the output stays clean. Report the names of everything you changed.',
  'Goal: a coin counter at the top of the screen. The place is "Pirate Bay".\n\nMake it in StarterGui/CoinCounter, readable on a phone. It listens to the leaderstats value Coins.\n\nDone means: it shows the number within a second of a pickup. Report the names of everything you changed.',
  'Goal: check the coin pickup for cheating. The place is "Pirate Bay". Only look, change nothing.\n\nReport anything a player could use to give themselves coins.',
];
async function demo(ask) {
  const has = (n) => ask.tools.find((t) => t.name === n);
  const team = has('ask_teammate');
  const names = team ? team.schema.properties.name.enum || [] : [];
  if (/^\s*(hi|hello|hey)\b/i.test(ask.user) && !ask.steps) return { wait: 400, say: 'Hello! Tell me what you want to build, and I will split it up for the team.\n\nFor example: **"Add a coin pickup with a counter on screen."**' };
  if (names.length) {
    if (!ask.steps) return { wait: 700, say: `This has ${Math.min(3, names.length)} parts that do not depend on each other, so I will hand them out at the same time and check the results myself.`, calls: names.slice(0, 3).map((name, i) => ({ name: 'ask_teammate', input: { name, task: PARTS[i] } })) };
    return { wait: 900, say: `The coin pickup is in place.\n\n- **Pickup:** \`ServerScriptService/Coins\` counts each coin once, on the server.\n- **Counter:** \`StarterGui/CoinCounter\` shows the number at the top, sized for phones.\n- **Checked:** ${ask.results.filter((r) => !r.error).length} of ${ask.results.length} reports came back complete, and the output was clean in a play test.\n\nNot checked: how it feels with many players at once. Try it with a friend before you publish.` };
  }
  // A teammate walks through the Studio tools it has, one per turn.
  const steps = [
    ['list_roblox_studios', {}, 'I will find the open place first.'],
    ['search_notes', { words: 'coin' }, ''],
    ['script_search', { studio_id: 'demo', query: 'Coins' }, 'Looking for scripts that already handle coins.'],
    ['script_read', { studio_id: 'demo', target_file: 'ServerScriptService/Coins' }, ''],
    ['execute_luau', { studio_id: 'demo', hive_purpose: 'Counts the coins in the place, to check that the spawner works.', code: "-- Demo only: this prints and changes nothing.\nlocal coins = workspace:FindFirstChild('Coins')\nprint('Coins folder:', coins and #coins:GetChildren() or 'none')" }, 'Now I will count the coins in the place.'],
    ['get_console_output', { studio_id: 'demo' }, 'Checking the output for errors.'],
  ].filter(([n]) => has(n));
  const next = steps[ask.steps];
  if (next) return { wait: 500, say: next[2], calls: [{ name: next[0], input: next[1] }] };
  return { wait: 600, say: '**Done.** I made `ServerScriptService/Coins` and connected it to the 24 parts in `Workspace/Coins`.\n\n- Each coin counts once, on the server.\n- The output had no errors after a pickup.\n\nLeft over: the pickup has no sound yet.' };
}

/* ---------- a pretend Studio, in the shape of lib/studio.js ---------- */
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
function studio({ delay = 0, answer, places = [{ id: 'demo', name: 'Pirate Bay', placeId: '' }] } = {}) {
  const sid = { type: 'string', description: 'The id of the open place' };
  const t = (name, description, safe, props = {}, required = Object.keys(props)) => ({ name, description, safe, input_schema: { type: 'object', properties: name === 'list_roblox_studios' ? {} : { studio_id: sid, ...props }, required: name === 'list_roblox_studios' ? [] : ['studio_id', ...required] } });
  const str = { type: 'string' };
  const all = [
    t('list_roblox_studios', 'Lists the open places.', true), t('script_search', 'Finds scripts by name.', true, { query: str }), t('script_read', 'Reads a script.', true, { target_file: str }),
    t('get_console_output', 'Reads the output.', true), t('screen_capture', 'Takes a picture of the view.', true), t('execute_luau', 'Runs Luau code.', false, { code: str }), t('insert_asset', 'Inserts an asset.', false, { asset_id: { type: 'number' } }),
    t('open_place', 'Opens a place.', false, { place_id: { type: 'integer' }, file_path: str }, []),
  ];
  const me = {
    places, calls: [], refresh: async () => me.state(), tools: async (mode) => all.filter((x) => mode === 'work' || (mode === 'look' && x.safe)), always: (n) => ['upload_image', 'save_place', 'close_place', 'open_place', 'insert_asset', 'store_image'].includes(n),
    state: () => ({ installed: true, on: true, places: me.places, problem: '' }),
    routes: { POST: { '/api/studio/refresh': () => me.state() } },
    async call(name, args, signal, check) {
      check?.(me.places, '');
      const row = { name, args }; me.calls.push(row);
      if (delay) await new Promise((r) => { const t = setTimeout(r, delay); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
      if (answer) { const a = await answer(name, args, signal); if (a) return a; }
      const text = { list_roblox_studios: '[{"id":"demo","name":"Pirate Bay","active":true}]', script_search: 'ServerScriptService/Coins (Script)', script_read: 'local Players = game:GetService("Players")\n-- 24 coins\n', get_console_output: 'Coins folder: 24', execute_luau: 'Coins folder: 24', screen_capture: 'Picture of the view.' }[name] || 'Done.';
      return { text, images: name === 'screen_capture' ? [{ mime: 'image/png', data: PIXEL }] : [], error: false };
    },
  };
  return me;
}

/* ---------- one pretend job, measured ----------
   A lead reads a long note, splits the work over two teammates, and gives one of them a second job. They look at scripts, change something and use one rare tool.
   Every answer is scripted, so two versions of Hive can be compared: only what is sent differs. */
// Studio's real tools by name, with about as much text as Hive sends for each one (December 2026).
const SIZES = { user_keyboard_input: 5185, search_asset: 3902, auto_setup_avatar: 3125, user_mouse_input: 2780, generate_mesh: 2776, multi_edit: 2550, generate_procedural_model: 2391, search_game_tree: 2315, generate_texture: 2293, generate_avatar: 2184, insert_asset: 2053, script_read: 1995, http_get: 1723, video_capture: 1704, inspect_instance: 1665, screen_capture: 1660, generate_scene: 1639, generate_animation: 1564, character_navigation: 1482, execute_luau: 1478, generate_animation_from_video: 1398, generate_material: 1390, list_place: 1365, save_place: 1349, get_best_practices: 1312, open_plugin: 1241, open_place: 1209, wait_job_finished: 1184, segment_mesh: 1157, list_roblox_skills: 1148, script_search: 1144, get_permissions: 1052, list_roblox_studios: 932, script_grep: 861, get_roblox_skill: 840, store_image: 840, close_place: 813, upload_image: 810, start_stop_play: 695, capture_plugin_gui: 533, list_plugin_actions: 496, get_studio_state: 440, list_plugin_guis: 407, get_console_output: 307 };
const LOOKS = /^(list_|get_|script_|search_|inspect_|screen_|capture_|wait_|http_)/;
const NEEDS = { script_read: 'target_file', multi_edit: 'file_path', execute_luau: 'code', script_search: 'query', search_asset: 'query' };
function studioTools() {
  const words = 'This is about as long as the text of the real tool, which is not copied here. ';
  return Object.entries(SIZES).map(([name, size]) => {
    const need = NEEDS[name], none = name === 'list_roblox_studios', many = Math.max(1, Math.round((size - 900) / 280));
    const properties = none ? {} : { studio_id: { type: 'string', description: 'The id of the open place.' }, ...(need ? { [need]: { type: 'string', description: 'What it is about.' } } : {}), ...(name === 'insert_asset' ? { asset_id: { type: 'number', description: 'The id in the store.' } } : {}) };
    if (size > 1100) for (let i = 1; i <= many; i++) properties[`option_${i}`] = { type: 'string', description: words.repeat(3).slice(0, 199) };
    return { name, description: `${name.replace(/_/g, ' ')}. ${words.repeat(20)}`.slice(0, Math.min(890, Math.max(60, size - 160))), input_schema: { type: 'object', properties, required: Object.keys(properties).filter((k) => !k.startsWith('option_') && k !== 'asset_id') }, safe: LOOKS.test(name) };
  });
}
// What a service would count, by the public rules for Claude's cache: written at the marks, found again from there up to 20 places back.
const bytesOf = (v) => Buffer.byteLength(JSON.stringify(v));
const weigh = (s) => Math.round(s.length / 3.5);
function cacheOf() {
  const known = new Set();
  return (wire, body) => {
    const parts = [bare(body.tools || []), ...(wire === 'messages' ? [bare(typeof body.system === 'string' ? [{ type: 'text', text: body.system }] : body.system)] : wire === 'responses' ? [body.instructions] : [])];
    const list = wire === 'responses' ? body.input : body.messages;
    for (const m of list) if (wire === 'messages' && Array.isArray(m.content)) { const run = m.content.every((b) => b.type === 'tool_result'); if (run) parts.push(bare(m)); else m.content.forEach((b) => parts.push(m.role + bare(b))); } else parts.push(bare(m));
    const routed = /^anthropic\//.test(body.model), claude = wire === 'messages' || routed;
    const last = parts.length, mark = claude ? [...((wire === 'messages' ? Array.isArray(body.system) && body.system[0].cache_control : Array.isArray(body.messages[0].content)) ? [2] : []), ...(body.cache_control ? [last] : [])] : [last];
    const at = (n) => sha(parts.slice(0, n).join('\u0000')), sum = (n) => parts.slice(0, n).reduce((x, p) => x + weigh(p), 0);
    let hit = 0;
    for (const m of mark.toReversed()) { for (let n = m; n > 0 && n > m - (claude ? 20 : 1e9); n--) if (known.has(at(n))) { hit = n; break; } if (hit) break; }
    for (const m of mark) known.add(at(m));
    const end = mark.at(-1) || 0;
    return { in: sum(last), cached: sum(hit), wrote: Math.max(0, sum(end) - sum(hit)), hour: body.cache_control?.ttl === '1h' ? Math.max(0, sum(end) - sum(hit)) : 0 };
  };
}
async function measure({ app, tools, kinds = ['claude', 'openai', 'openrouter', 'gemini'] } = {}) {
  const fs = require('fs'), path = require('path');
  const lib = (n) => require(path.join(app, 'lib', n));
  const S = lib('store'), chat = lib('chat'), connections = lib('connections'), prices = require('../lib/prices');
  const list = tools || studioTools(), out = {};
  const ai = await start();
  S.mkdir(path.join(S.MEMORY, 'Scripting'));
  const chapter = (n) => `## Chapter ${n}\n\n${`Rule ${n}: keep the server in charge, check every value and say what went wrong. `.repeat(60)}\n\n`;
  S.write(path.join(S.MEMORY, 'Scripting', 'Handbook.md'), `---\ntitle: Handbook\ntags: [remotes]\n---\n\n${Array.from({ length: 9 }, (_x, i) => chapter(i + 1)).join('')}`);
  const note = S.hash(path.join(S.MEMORY, 'Scripting', 'Handbook.md'));
  const code = (name) => `-- ${name}\n` + Array.from({ length: 220 }, (_x, i) => `local value${i} = store:Get("key${i}") or 0`).join('\n');
  const says = { list_roblox_studios: () => '{"studios":[{"id":"demo","name":"Pirate Bay"}]}', search_game_tree: () => 'Workspace/Part (Part)\n'.repeat(250), script_search: () => 'ServerScriptService/Coins (Script)\n'.repeat(6), script_read: (a) => code(a.target_file), get_console_output: () => 'ok\n'.repeat(60) };
  const made = studio();
  Object.assign(made, { tools: async (mode) => list.filter((x) => mode === 'work' || x.safe), call: async (name, a, signal, check) => { check?.(made.places, ''); return { text: says[name]?.(a) || 'Done.', images: [], error: false }; } });
  const id = { studio_id: 'demo' }, read = (n) => ['script_read', { ...id, target_file: n }];
  // What a tool needs besides, filled in by its schema.
  const any = (p) => p.enum?.[0] ?? (/object/.test(p.type) ? fill(p, {}) : /array/.test(p.type) ? [any(p.items || {})] : /number|integer/.test(p.type) ? 1 : /boolean/.test(p.type) ? false : 'x');
  const fill = (s, v) => { for (const k of s.required || []) v[k] ??= any(s.properties?.[k] || {}); return v; };
  const fit = (name, input) => fill(list.find((x) => x.name === name)?.input_schema || {}, { ...input });
  // A rare tool: used at once where it is in the list, looked up first where it is not.
  const rare = (q) => (q.tools.some((x) => x.name === 'insert_asset') ? [[['insert_asset', { ...id, asset_id: 5 }]]] : [[['find_studio_tools', { find: 'insert_asset' }]], [['use_studio_tool', { name: 'insert_asset', input: { ...id, asset_id: 5 } }]]]);
  const steps = (q) => {
    const task = (name, text) => ['ask_teammate', { name, task: `${text} ${'Say which place, scripts and values. '.repeat(20)}` }];
    if (/^You are lead/.test(q.system)) return [[['read_note', { id: note }], ['list_roblox_studios', {}]], [task('scripter', 'Make the pickup.'), task('checker', 'Look for ways to cheat.')], [task('scripter', 'Now put the coin model in.')]];
    if (/^Now put/.test(q.user)) return [[['list_roblox_studios', {}]], [read('ServerScriptService/Coins')], ...rare(q), [['get_console_output', id]]];
    if (/^Look/.test(q.user)) return [[['list_roblox_studios', {}]], [['script_search', { ...id, query: 'Coins' }]], [read('A'), read('B')], [read('C')], [read('D')], [['get_console_output', id]]];
    return [[['list_roblox_studios', {}]], [['search_game_tree', id]], [read('ServerScriptService/Coins'), read('Shared/Store')], [['execute_luau', { ...id, code: code('new'), hive_purpose: 'Adds the pickup.' }]], [read('ServerScriptService/Coins')], [['get_console_output', id]]];
  };
  const who = (name, more) => ({ id: 'global:a:' + name, name, scope: 'global', scopeName: 'All projects', project: null, color: 'yellow', icon: 'code', description: `The ${name}`, instructions: `You are the ${name}. ${'Work like a careful Roblox developer. '.repeat(40)}`, team: [], aiModel: '', topics: ['Scripting'], libraries: [], maxTurns: 0, effort: '', ...more });
  try {
    for (const kind of kinds) {
      const url = { claude: ai.claude, openai: ai.responses }[kind] || ai.chat;
      const conn = await connections.save({ kind, baseUrl: url.url, key: 'fake-key-' + kind, ...(kind === 'gemini' ? { model: 'gemini-4-neon' } : {}) });
      const crew = { lead: who('lead', { ai: conn.id, studio: 'look', team: ['global:a:scripter', 'global:a:checker'] }), scripter: who('scripter', { ai: conn.id, studio: 'work' }), checker: who('checker', { ai: conn.id, studio: 'look' }) };
      chat.use({ studio: made, brief: (x) => crew[x.split(':')[2]], thumbs: null });
      const cache = cacheOf(), rows = [];
      ai.wrong = '';
      ai.use((q) => {
        const u = { ...cache(q.wire, q.body), out: 400 }, cost = prices.costOf({ kind, info: { [q.model]: { price: kind === 'openrouter' ? [4, 0.2, 5, 20] : undefined } } }, q.model, u);
        rows.push({ who: /^You are (\w+)/.exec(q.system)[1], bytes: bytesOf(q.body), tools: bytesOf(q.body.tools || []), ...u, cost });
        const no = q.results.find((r) => /Nothing was done|refused|There is no/.test(r.text)); // then the numbers would say nothing
        if (no) ai.wrong ||= `${no.name}: ${no.text.slice(0, 200)}`;
        const now = steps(q)[q.steps];
        return { usage: u, ...(now ? { calls: now.map(([name, input]) => ({ name, input: name === 'use_studio_tool' ? { ...input, input: fit(input.name, input.input) } : fit(name, input) })) } : { say: 'Done. ' + 'Everything was checked in a play test. '.repeat(12) }) };
      });
      const c = chat.routes.POST['/api/chat/new']({ agent: 'global:a:lead' }).id, look = () => chat.routes.GET['/api/chat']({ id: c });
      await chat.routes.POST['/api/chat/send']({ id: c, text: 'Add a coin pickup.' });
      while (look().running) { const i = look().items.find((x) => x.state === 'waiting'); if (i) chat.routes.POST['/api/chat/answer']({ id: c, item: i.id, allow: 'once' }); await nap(3); }
      const bad = ai.wrong || look().items.find((x) => x.kind === 'error' || x.state === 'failed');
      if (bad) throw new Error(`${kind}: ${typeof bad === 'string' ? bad : JSON.stringify(bad)}`);
      const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
      out[kind] = { requests: rows.length, bytes: sum('bytes'), perRequest: Math.round(sum('bytes') / rows.length), first: rows[0].bytes, tools: rows.find((r) => r.who === 'scripter').tools, in: sum('in'), cached: sum('cached'), wrote: sum('wrote'), out: sum('out'), cost: sum('cost') };
    }
  } finally { await ai.close(); }
  return out;
}

/* ---------- a whole Hive to try things in ---------- */
async function hive(ai, port) {
  const fs = require('fs'), os = require('os'), path = require('path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-demo-'));
  Object.assign(process.env, { HIVE_USER: path.join(root, 'user'), HIVE_HOME: path.join(root, 'Hive'), HIVE_DRY: '1', HIVE_STAY: '1', HIVE_PORT: String(port) });
  delete process.env.PORT;
  const dir = path.join(process.env.HIVE_USER, '.claude', 'agents');
  fs.mkdirSync(dir, { recursive: true });
  const put = (name, color, description, body) => fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\ndescription: ${description}\ncolor: ${color}\n---\n\n${body}\n`);
  put('game-lead', 'yellow', 'Plans the work and hands it out', 'You lead a small Roblox team. Split the work, hand it out, check it.');
  put('scripter', 'blue', 'Writes Luau scripts', 'You write server and client scripts.');
  put('ui-maker', 'cyan', 'Makes windows and HUDs', 'You make UI that works on phones.');
  put('qa', 'red', 'Checks the work', 'You look for mistakes and ways to cheat.');
  const pretend = require.resolve('../lib/chat.js').replace(/chat\.js$/, 'studio.js');
  if (fs.existsSync(pretend)) require.cache[pretend] = { id: pretend, filename: pretend, loaded: true, exports: studio({ delay: 700 }), children: [], paths: [] };
  require('../lib/chat').use({ studio: studio({ delay: 700 }) });
  const settings = require('../lib/settings');
  const ids = Object.fromEntries(require('../lib/agents').list().map((a) => [a.name, a.id]));
  settings.get().crew['global/game-lead'] = { ai: '', aiModel: '', team: ['scripter', 'ui-maker', 'qa'], studio: 'work' };
  settings.get().crew['global/qa'] = { ai: '', aiModel: '', team: [], studio: 'look' };
  settings.save();
  const c = require('../lib/connections');
  await c.save({ kind: 'claude', baseUrl: ai.claude.url, key: 'fake-key-claude-0001' });
  await c.save({ kind: 'openai', baseUrl: ai.responses.url, key: 'fake-key-openai-0002' });
  await c.save({ kind: 'custom', name: 'My own server', baseUrl: ai.chat.url, key: 'fake-key-custom-0003' });
  require('../server.js');
  console.log(`Demo folder: ${root}\nLead agent: ${ids['game-lead']}`);
}

module.exports = { start, demo, studio, studioTools, measure, read, PIXEL };

if (require.main === module) {
  const opt = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : d; };
  if (process.argv.includes('--measure')) {
    const fs = require('fs'), os = require('os'), path = require('path'), root = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-measure-')), word = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : ''; };
    Object.assign(process.env, { HIVE_USER: path.join(root, 'user'), HIVE_HOME: path.join(root, 'Hive'), HIVE_DRY: '1' });
    measure({ app: path.resolve(word('--app') || path.join(__dirname, '..')), tools: word('--tools') ? JSON.parse(fs.readFileSync(word('--tools'), 'utf8')) : null })
      .then((r) => (process.argv.includes('--json') ? console.log(JSON.stringify(r)) : console.table(r)), (e) => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(root, { recursive: true, force: true }); process.exit(); });
  } else start({ port: opt('--port', 48100), slow: opt('--slow', 30) }).then(async (ai) => {
    console.log(`Claude (kind claude):             ${ai.claude.url}\nResponses (kind openai or grok):  ${ai.responses.url}\nChat (gemini, openrouter, ollama, custom): ${ai.chat.url}\nAny key works, such as fake-key-1234567890. "bad" in the key is refused, "poor" has no credit.\nGive the address as baseUrl to /api/connection/save.`);
    if (process.argv.includes('--hive')) await hive(ai, opt('--hive-port', 48200));
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
