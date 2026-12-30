'use strict';
/* A pretend OpenAI on this PC, for "Sign in with ChatGPT": sign-in, tokens, models and answers. Nothing real is ever asked.
   It is as strict as the pages at developers.openai.com/siwc/token-sharing-open-source say the real one is.

   node test/fake-openai.js 48460     prints its address, for HIVE_OPENAI_FAKE (counts only together with HIVE_DRY)

   start() -> { url, asked, tokens, secrets, set({ ... }), use(script), browse(start), close() }
   set: how the next sign-in goes. decline, state, client, nonce, scope, aud, iss, alg, exp, sub, email, life, code, noToken, hang, refresh, revoke */
const http = require('http');
const crypto = require('crypto');

const ISSUER = 'https://auth.openai.com', RESOURCE = 'https://api.openai.com/v1', CALLBACK = /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/;
const SCOPES = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct'];
const NOT = ['background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent', 'prompt', 'prompt_cache_retention', 'safety_identifier', 'temperature', 'top_logprobs', 'top_p', 'truncation', 'user', 'previous_response_id'];
const rid = (p, n = 24) => p + crypto.randomBytes(n).toString('hex');
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

async function start({ port = 0 } = {}) {
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }), other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const codes = new Map(), refreshes = new Map(), clients = new Map(), access = new Map();
  let how = {}, script = () => ({ say: 'Hello from your plan.' });
  const me = { asked: [], tokens: [], secrets: [], revoked: [], signins: [], set: (o) => { how = { ...o }; }, use: (s) => { script = s; } };
  const secret = (p) => { const s = rid(p); me.secrets.push(s); return s; };
  const jwt = (claims) => {
    const part = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const body = `${part({ alg: how.alg || 'RS256', kid: how.kid || 'k1', typ: 'JWT' })}.${part(claims)}`;
    const t = `${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), how.forged ? other.privateKey : pair.privateKey).toString('base64url')}`;
    me.secrets.push(t);
    return t;
  };
  const issue = (client, scope, life = how.life ?? 3600) => {
    const a = secret('acc_'), r = secret('ref_');
    access.set(a, { client, scope, ends: Date.now() + life * 1000 }); refreshes.set(r, { client, scope });
    return { access_token: a, refresh_token: r, token_type: 'Bearer', expires_in: life, scope, earliest_refresh_at: Math.floor(Date.now() / 1000) };
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), parts = [];
    for await (const c of req) parts.push(c);
    const text = Buffer.concat(parts).toString('utf8');
    const json = (status, v) => { res.writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'req_test123' }); res.end(v === undefined ? '' : JSON.stringify(v)); };
    const bad = (m) => { me.wrong = m; json(400, { error: 'invalid_request', error_description: m }); };
    const base = `http://${req.headers.host}`;

    if (url.pathname === '/.well-known/openid-configuration') return json(200, { issuer: how.issuer || ISSUER, jwks_uri: how.jwks || base + '/jwks', revocation_endpoint: base + '/revoke', authorization_endpoint: base + '/api/accounts/authorize' });
    if (url.pathname === '/jwks') return json(200, { keys: [{ ...pair.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] });

    if (url.pathname === '/api/accounts/authorize') {
      const q = Object.fromEntries(url.searchParams), first = q.client_id === 'dynamic_agent_client';
      me.signins.push(q);
      if (!first && !clients.has(q.client_id)) return bad('unknown client');
      if (first !== ('agent_name_hint' in q)) return bad('agent_name_hint only belongs to a first registration');
      if (!/^urn:uuid:[0-9a-f-]{36}$/.test(q.ext_agent_host_id || '')) return bad('ext_agent_host_id');
      if (q.response_type !== 'code' || !CALLBACK.test(q.redirect_uri) || q.resource !== RESOURCE || q.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(q.code_challenge) || !q.state || !q.nonce) return bad('authorize');
      if (SCOPES.some((s) => !q.scope.split(' ').includes(s))) return bad('scope');
      if (q.state === q.nonce) return bad('state and nonce must differ');
      const to = new URL(q.redirect_uri), go = (v) => { for (const [k, x] of Object.entries(v)) if (x !== undefined) to.searchParams.set(k, x); res.writeHead(302, { location: to.href }); res.end(); };
      if (how.wait) await nap(how.wait);
      if (how.decline) return go({ error: 'access_denied', state: q.state });
      const client = first ? rid('oaiapp_', 8) : q.client_id;
      if (first) clients.set(client, { sub: how.sub || 'user-1' });
      const code = rid('code_');
      codes.set(code, { client, redirect: q.redirect_uri, challenge: q.code_challenge, nonce: q.nonce });
      return go({ code, scope: (how.scope || SCOPES).join(' '), state: how.state ?? q.state, client_id: 'client' in how ? how.client : first ? client : undefined });
    }

    if (url.pathname === '/api/accounts/oauth/token') {
      if (req.method !== 'POST' || !/^application\/x-www-form-urlencoded/.test(req.headers['content-type'] || '')) return bad('form');
      const b = Object.fromEntries(new URLSearchParams(text));
      me.tokens.push(b);
      if (b.client_id === 'dynamic_agent_client' || !clients.has(b.client_id)) return json(400, { error: 'invalid_client' });
      if (b.resource !== RESOURCE || 'client_secret' in b) return bad('resource');
      if (how.hang) { await nap(how.hang); if (res.destroyed) return undefined; }
      if (b.grant_type === 'refresh_token') {
        if (how.refresh === 'break') return res.destroy();
        if (typeof how.refresh === 'number') return json(how.refresh, { error: { code: 'server_error', message: 'Trouble' } });
        if (how.refresh) return json(400, { error: { code: how.refresh, message: `Token ${b.refresh_token} is no good` } });
        if ('scope' in b) return bad('omit scope');
        const was = refreshes.get(b.refresh_token);
        if (!was || was.client !== b.client_id) return json(400, { error: was ? 'invalid_grant' : 'refresh_token_reused' });
        refreshes.delete(b.refresh_token);
        return json(200, issue(was.client, was.scope));
      }
      const c = codes.get(b.code);
      codes.delete(b.code);
      if (how.code || !c || c.client !== b.client_id || c.redirect !== b.redirect_uri || crypto.createHash('sha256').update(b.code_verifier || '').digest('base64url') !== c.challenge) return json(how.code || 400, { error: 'invalid_grant' });
      const now = Math.floor(Date.now() / 1000), scope = (how.scope || SCOPES).join(' ');
      const t = issue(c.client, scope);
      if (how.noRefresh) delete t.refresh_token;
      return json(200, { ...t, id_token: jwt({ iss: how.iss || ISSUER, aud: how.aud || c.client, ...(how.azp ? { azp: how.azp } : {}), sub: how.sub || clients.get(c.client).sub, email: how.email || 'robin.builder@example.com', nonce: how.nonce || c.nonce, iat: now, exp: now + (how.exp ?? 3600) }) });
    }
    if (url.pathname === '/revoke') {
      const b = Object.fromEntries(new URLSearchParams(text));
      if (how.revoke) return json(how.revoke, {});
      if (b.token_type_hint !== 'refresh_token' || !clients.has(b.client_id)) return bad('revoke');
      refreshes.delete(b.token); me.revoked.push(b.token);
      return json(200);
    }

    const who = access.get((req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!who || who.ends < Date.now() || !who.scope.includes('chatgpt.tokens.use.direct')) return json(401, { detail: 'Not signed in' });
    if (url.pathname === '/v1/models') {
      return json(200, { models: [{ slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' }, { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3 Astra', visibility: 'list' }, { slug: 'inside-only', display_name: 'Inside', visibility: 'hide' }] });
    }
    if (url.pathname !== '/v1/responses' || req.method !== 'POST') return json(403, { error: { code: 'subscription_sharing_route_not_supported', message: 'No' } });
    const b = JSON.parse(text);
    const cannot = (param, message) => { me.wrong = `${param}: ${message}`; json(400, { error: { code: 'subscription_sharing_unsupported_capability', message, param } }); };
    if (b.store !== false) return cannot('store', 'Store must be set to false');
    if (b.stream !== true) return cannot('stream', 'Stream must be set to true');
    for (const k of NOT) if (k in b) return cannot(k, `Unsupported parameter: ${k}`);
    if (how.reject && how.reject in b) return cannot(how.reject, `Unsupported parameter: ${how.reject}`);
    if (!Array.isArray(b.input)) return cannot('input', 'Input must be a list');
    if (b.input.some((x) => x.role === 'system')) return cannot('input', 'System messages are not allowed');
    if ((b.tools || []).some((t) => t.type !== 'namespace' || !/^[\w-]{1,64}$/.test(t.name) || !t.description || !t.tools?.length || t.tools.some((f) => f.type !== 'function' || !f.name || !f.parameters))) return cannot('tools', 'Functions must be in a namespace');
    const calls = new Map(b.input.filter((x) => x.type === 'function_call').map((x) => [x.call_id, x])), done = new Set(b.input.filter((x) => x.type === 'function_call_output').map((x) => x.call_id));
    if ([...calls.keys()].some((id) => !done.has(id)) || [...done].some((id) => !calls.has(id))) return cannot('input', 'A call and its output belong together');
    if ([...calls.values()].some((c) => c.namespace !== b.tools?.[0]?.name)) return cannot('input', 'The namespace of a call was lost');
    const ask = { body: b, model: b.model, input: b.input, system: b.instructions, tools: (b.tools || []).flatMap((t) => t.tools.map((f) => f.name)), space: b.tools?.[0]?.name, results: b.input.filter((x) => x.type === 'function_call_output'), steps: b.input.filter((x) => x.type === 'function_call').length };
    me.asked.push(ask);
    const r = await script(ask);
    if (r.wait) await nap(r.wait);
    if (r.status) return json(r.status, r.detail ? { detail: r.detail } : { error: { code: r.code, message: r.message || 'Trouble', param: r.param } });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req_test456' });
    const send = (type, v) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`), output = [];
    const item = (it) => { output.push(it); send('response.output_item.done', { output_index: output.length - 1, item: it }); };
    send('response.created', { response: { status: 'in_progress' } });
    item({ id: rid('rs_', 6), type: 'reasoning', summary: [], encrypted_content: rid('', 20) });
    for (const x of (r.say || '').match(/.{1,6}/gs) || []) { send('response.output_text.delta', { output_index: output.length, delta: x }); if (r.slow) await nap(r.slow); }
    if (r.cut) { await nap(20); return res.destroy(); }
    if (r.fail) { send('response.failed', { response: { status: 'failed', error: { code: r.fail, message: 'Failed' } } }); return res.end(); }
    if (r.say) item({ id: rid('msg_', 6), type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: r.say, annotations: [] }] });
    for (const c of r.calls || []) item({ id: rid('fc_', 6), type: 'function_call', status: 'completed', call_id: rid('call_', 6), name: c.name, namespace: ask.space, arguments: JSON.stringify(c.input || {}) });
    if (r.quiet) return res.end(); // ends without saying that it is complete
    send('response.completed', { response: { status: 'completed', output, usage: { input_tokens: 1200, input_tokens_details: { cached_tokens: 200 }, output_tokens: 60 } } });
    return res.end();
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  me.url = `http://127.0.0.1:${server.address().port}`;
  // What a browser does: it follows the short address to the sign-in page and back to Hive.
  me.browse = async (first, each) => {
    let at = first;
    for (let i = 0; i < 6; i++) {
      const r = await fetch(at, { redirect: 'manual' }), to = r.headers.get('location');
      if (!to) return { status: r.status, text: await r.text(), at };
      at = each?.(to) || to;
    }
    throw new Error('went round in circles');
  };
  me.expire = () => { for (const a of access.values()) a.ends = 0; };
  me.close = () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
  return me;
}
module.exports = { start, SCOPES };
if (require.main === module) start({ port: Number(process.argv[2]) || 48460 }).then((f) => console.log(`HIVE_OPENAI_FAKE=${f.url}`));
