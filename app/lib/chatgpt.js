'use strict';
/* Sign in with ChatGPT, so agents use the plan a person already pays for. No key, and never a fall back to one.
   Made after https://developers.openai.com/siwc/token-sharing-open-source (sign-in, accounts and sessions, errors, preview limits).

   What is kept, in connections.json next to the keys (so it stays out of backups and goes when Hive is removed):
     { host, active, accounts: [{ client, sub, label, secret, on, allowed, expires, renew, leaving }], problem }
   secret is the refresh, access and id token in one piece, locked with Windows. host and client are names, not secrets.
   Only one account has working tokens at a time. The others are remembered, so signing in again uses the same registration. */
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const S = require('./store');
const system = require('./system');
const keys = require('./keys');
const door = require('./door');
const bus = require('./bus');
const P = require('./providers');

const { Trouble } = P;
const NAME = 'Hive'; // the same for everyone, as OpenAI asks
const FIRST = 'dynamic_agent_client'; // only to register. Never saved, never used to get tokens
const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const DIRECT = 'chatgpt.tokens.use.direct';
const SCOPE = `openid profile email offline_access resource.invoke ${DIRECT}`;
const CALLBACK = '/auth/callback';
const USAGE = 'https://chatgpt.com/settings/usage';
// A pretend OpenAI for tests. It counts only together with HIVE_DRY, and only on this PC.
const fake = () => { const u = process.env.HIVE_DRY ? process.env.HIVE_OPENAI_FAKE || '' : ''; return /^http:\/\/127\.0\.0\.1:\d+$/.test(u) ? u : ''; };
const auth = () => fake() || ISSUER;
const tune = { wait: 600000, early: 600000, skew: 30, tries: 3, back: 1000, pause: 30000, relock: 5000, net: 20000 };

const random = (n = 32) => crypto.randomBytes(n).toString('base64url');
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };

/* ---------- what is kept ---------- */
const shelf = () => require('./connections').chatgpt; // late, because connections may use this module
const kept = () => { const k = shelf().get(); return { host: '', active: '', accounts: [], problem: '', ...k }; };
function keep(change) { const k = { ...kept(), ...change }; shelf().set(k); bus.changed(); return k; }
const account = (client) => kept().accounts.find((a) => a.client === client);
const active = () => { const k = kept(); return k.accounts.find((a) => a.client === k.active); };
function change(client, values) {
  const k = kept(), was = k.accounts.find((a) => a.client === client);
  const next = { ...was, client, ...values };
  if (was?.secret && next.secret !== was.secret) keys.forget(was.secret);
  keep({ accounts: was ? k.accounts.map((a) => (a === was ? next : a)) : [...k.accounts, next] });
  return next;
}
const pack = (t) => keys.lock([t.refresh, t.access, t.id].join('\n'));
// Tokens that Windows could not lock yet. A refresh token works once, so throwing the new one away would end the sign-in.
const loose = new Map(); // client -> { t, tries, timer }
async function hold(client, t) {
  clearTimeout(loose.get(client)?.timer);
  const mine = { t, tries: 0 };
  loose.set(client, mine);
  const save = async () => {
    try {
      const secret = await pack(t);
      if (loose.get(client) !== mine) { keys.forget(secret); return; }
      change(client, { secret });
      loose.delete(client);
    } catch (e) {
      if (loose.get(client) !== mine) return;
      if (!mine.tries++) console.error(`ChatGPT sign-in: ${system.NAME} could not lock the new tokens yet. Hive keeps them in memory and tries again.`);
      mine.timer = setTimeout(save, Math.min(60000, tune.relock * 2 ** Math.min(mine.tries - 1, 6)));
      mine.timer.unref();
    }
  };
  await save();
}
const drop = (client) => { clearTimeout(loose.get(client)?.timer); loose.delete(client); };
const unpack = async (a) => { if (loose.has(a?.client)) return loose.get(a.client).t; const [refresh = '', access = '', id = ''] = a?.secret ? (await keys.unlock(a.secret)).split('\n') : []; return { refresh, access, id }; };
// An id for the page. The registration's own id is no secret, but the page has no need for it.
const short = (client) => S.hash(client);
// Enough of the address to know which account it is, and no more.
function labelOf(email, client) {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(String(email || ''));
  const base = m ? `${[...m[1]].slice(0, 2).join('')}…@${m[2].slice(0, 60)}` : 'ChatGPT account';
  const taken = new Set(kept().accounts.filter((a) => a.client !== client).map((a) => a.label));
  let label = base;
  for (let i = 2; taken.has(label); i++) label = `${base} (${i})`;
  return label;
}

/* ---------- talking to OpenAI's sign-in ---------- */
const offline = () => new Trouble('offline', 'Hive could not reach OpenAI to sign in. Check the internet connection, then try again.', { retry: true });
async function call(url, { form, signal } = {}) {
  let res, text;
  try {
    res = await fetch(url, { method: form ? 'POST' : 'GET', redirect: 'error', headers: { accept: 'application/json', 'user-agent': NAME }, body: form && new URLSearchParams(form), signal: AbortSignal.any([AbortSignal.timeout(tune.net), ...(signal ? [signal] : [])]) });
    text = await res.text();
  } catch { throw offline(); }
  let data = null;
  try { data = JSON.parse(text); } catch { /* an empty answer is fine for some */ }
  return { status: res.status, data: data && typeof data === 'object' ? data : {}, request: res.headers.get('x-request-id') || '' };
}
// The code of an error, never its text: that could repeat something private.
function codeOf(r) {
  const e = r.data.error, c = typeof e === 'string' ? e : e?.code || e?.type || '';
  return /^[\w.-]{1,60}$/.test(c) ? c : '';
}
const log = (what, r) => console.error(`ChatGPT sign-in: ${what}, status ${r.status}${codeOf(r) ? `, ${codeOf(r)}` : ''}${/^[\w-]{1,80}$/.test(r.request) ? `, request ${r.request}` : ''}`);

let found = null; // OpenAI's own list of addresses
async function addresses() {
  if (found?.at === auth()) return found;
  const { status, data } = await call(auth() + '/.well-known/openid-configuration');
  const good = (u) => { try { const x = new URL(u); return fake() ? x.origin === fake() : x.protocol === 'https:' && /(^|\.)openai\.com$/.test(x.hostname); } catch { return false; } };
  if (status !== 200 || data.issuer !== ISSUER || !good(data.jwks_uri)) throw offline();
  return (found = { at: auth(), jwks: data.jwks_uri, revoke: good(data.revocation_endpoint) ? data.revocation_endpoint : '' });
}
let signing = [];
async function signer(kid) {
  const pick = () => signing.find((k) => k && k.kid === kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === 'RS256'));
  if (!pick()) { const { status, data } = await call((await addresses()).jwks); if (status !== 200) throw offline(); signing = Array.isArray(data.keys) ? data.keys : []; }
  const jwk = pick();
  if (!jwk) return null;
  const key = crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
  return key.asymmetricKeyDetails.modulusLength >= 2048 ? key : null;
}
// What the id token says, or an error when anything about it is not right.
async function verify(token, { client, nonce }) {
  const bad = (why) => { console.error(`ChatGPT sign-in: the id token was not accepted (${why})`); return new Trouble('bad', why === 'time' ? 'The clock of this PC looks wrong, so Hive could not check the sign-in. Set the clock, then try again.' : 'OpenAI\'s answer did not pass Hive\'s safety check, so nothing was saved. Try again.'); };
  const [head, body, sign, more] = String(token || '').split('.');
  if (!sign || more !== undefined) throw bad('shape');
  let h, c;
  try { h = JSON.parse(Buffer.from(head, 'base64url')); c = JSON.parse(Buffer.from(body, 'base64url')); } catch { throw bad('shape'); }
  if (h?.alg !== 'RS256' || !h.kid || typeof h.kid !== 'string') throw bad('algorithm');
  const key = await signer(h.kid);
  if (!key || !crypto.verify('RSA-SHA256', Buffer.from(`${head}.${body}`), key, Buffer.from(sign, 'base64url'))) throw bad('signature');
  const list = Array.isArray(c.aud) ? c.aud : [c.aud], now = Date.now() / 1000;
  if (c.iss !== ISSUER) throw bad('issuer');
  if (!list.includes(client) || ((list.length > 1 || c.azp !== undefined) && c.azp !== client)) throw bad('audience');
  if (!same(c.nonce, nonce)) throw bad('nonce');
  if (typeof c.sub !== 'string' || !c.sub.trim() || (c.sid !== undefined && (typeof c.sid !== 'string' || !c.sid.trim()))) throw bad('subject');
  if (!Number.isFinite(c.exp) || !Number.isFinite(c.iat) || c.exp < now - tune.skew || c.iat > now + tune.skew) throw bad('time');
  return c;
}
const scopesOf = (d) => String(d.scope || '').split(/\s+/).filter(Boolean);
// When a token ends, and when to ask for the next one: ten minutes early, but not before OpenAI allows it.
function times(d) {
  const life = (Number(d.expires_in) > 0 ? Number(d.expires_in) : 3600) * 1000, expires = Date.now() + life;
  const raw = d.earliest_refresh_at, n = Number(raw), first = !raw ? 0 : Number.isFinite(n) ? n * (n < 1e11 ? 1000 : 1) : Date.parse(raw) || 0;
  return { expires, renew: Math.min(expires - Math.min(30000, life / 10), Math.max(expires - Math.min(tune.early, life / 2), first)) };
}

/* ---------- signing in ---------- */
let attempt = null; // the one that is going on: { state, nonce, verifier, redirect, client, acc, server, stop }
const page = (res, status, title, line) => {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", connection: 'close' });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>:root{color-scheme:light dark}body{font:17px/1.5 "Segoe UI",sans-serif;display:grid;place-content:center;min-height:90vh;margin:0 24px;max-width:34rem;margin-inline:auto}h1{font-size:1.5rem;margin:0 0 8px}p{margin:0}</style><h1>${title}</h1><p>${line}</p></html>`);
};
function openBrowser(url) {
  if (process.env.HIVE_DRY) return;
  system.go({ ...system.page(url), options: { env: S.cleanEnv() } }, () => end(attempt, 'Hive could not open your browser. Try again.'));
}
function end(a, problem) {
  if (!a || a.over) return;
  a.over = true;
  clearTimeout(a.timer);
  a.abort.abort();
  a.server.close();
  door.forget(S.DATA, 'signin');
  setTimeout(() => a.server.closeAllConnections(), 500).unref(); // the page in the browser is on its way
  if (attempt === a) { attempt = null; if (problem !== undefined) keep({ problem }); else bus.changed(); }
  a.done();
}

// Opens the person's own browser and comes back at once. state() says how it goes. account: an id of state().accounts, or 'new'.
async function signIn({ account: wanted } = {}) {
  end(attempt);
  const k = kept();
  const host = k.host || 'urn:uuid:' + crypto.randomUUID();
  const acc = wanted === 'new' ? k.accounts.find((a) => !a.sub) : wanted ? k.accounts.find((a) => short(a.client) === wanted) : active() || k.accounts.at(-1);
  if (wanted && wanted !== 'new' && !acc) throw new S.Fail(404, 'Hive does not know that account any more. Sign in again.');
  const a = attempt = { state: random(), nonce: random(), verifier: random(48), once: random(24), client: acc?.client || '', acc, abort: new AbortController(), over: false };
  a.finished = new Promise((ok) => { a.done = ok; });
  keep({ host, problem: '' }); // chosen and saved before the first sign-in
  a.server = http.createServer((req, res) => {
    answer(a, req, res).catch((e) => {
      const plain = e instanceof Trouble || e instanceof S.Fail ? e.message : 'Something went wrong while signing in. Try again.';
      if (!(e instanceof Trouble || e instanceof S.Fail)) console.error('ChatGPT sign-in:', e.name);
      if (!res.headersSent) page(res, 400, 'That did not work', 'Go back to Hive to see why.');
      end(a, plain);
    });
  });
  // The person may cancel, or press the button twice, while this is starting.
  const hint = acc?.secret ? (await unpack(acc).catch(() => ({}))).id : '';
  await new Promise((ok, no) => { a.server.on('error', () => no(new S.Fail(500, 'Hive could not get ready for the sign-in. Try again.'))); a.server.listen(0, '127.0.0.1', ok); });
  if (a.over) { a.server.close(); return { waiting: false }; }
  const port = a.server.address().port;
  a.redirect = `http://127.0.0.1:${port}${CALLBACK}`;
  a.where = `${auth()}/api/accounts/authorize?` + new URLSearchParams({
    client_id: a.client || FIRST, ...(a.client ? {} : { agent_name_hint: NAME }), ext_agent_host_id: host, ...(hint ? { id_token_hint: hint } : {}),
    response_type: 'code', redirect_uri: a.redirect, scope: SCOPE, resource: RESOURCE, state: a.state, nonce: a.nonce,
    code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(a.verifier).digest('base64url'),
    ...(acc?.sub && !acc.allowed ? { prompt: 'consent' } : {}), // they said no before and now press the button themselves
  });
  a.timer = setTimeout(() => end(a, 'Nothing came back from the browser, so Hive stopped waiting. Try again.'), tune.wait);
  a.timer.unref();
  // The full address can hold an id token, and every program can read a command line. So the browser first gets a short address that works once.
  // On macOS and Linux other accounts can read a command line too, and could use it first. There the address is in a file only this account can read.
  const start = `http://127.0.0.1:${port}/auth/go/${a.once}`, shown = system.kind() === 'windows' ? start : door.page(S.DATA, 'signin', start);
  if (shown !== start) setTimeout(() => door.forget(S.DATA, 'signin'), 60000).unref();
  openBrowser(shown);
  bus.changed();
  return { waiting: true, ...(process.env.HIVE_DRY ? { start, shown } : {}) };
}
function cancel() { end(attempt); return { waiting: false }; }

async function answer(a, req, res) {
  const url = new URL(req.url, a.redirect);
  if (req.headers.host !== new URL(a.redirect).host || req.method !== 'GET' || a.over) return page(res, 404, 'Nothing here', 'Go back to Hive.');
  if (a.once && url.pathname === `/auth/go/${a.once}`) {
    a.once = '';
    door.forget(S.DATA, 'signin');
    res.writeHead(302, { location: a.where, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' });
    return res.end();
  }
  if (url.pathname !== CALLBACK) return page(res, 404, 'Nothing here', 'Go back to Hive.');
  const q = Object.fromEntries(url.searchParams);
  // Not from this sign-in: it changes nothing, and the real answer can still come.
  if (a.used || !same(q.state, a.state)) return page(res, 400, 'This is not the sign-in Hive is waiting for', 'Go back to Hive and start again from there.');
  a.used = true;
  if (q.error) {
    const no = q.error === 'access_denied', code = /^[\w.-]{1,60}$/.test(q.error) ? q.error : '';
    if (!no) console.error(`ChatGPT sign-in: refused${code ? `, ${code}` : ''}`);
    page(res, 200, no ? 'Nothing was linked' : 'That did not work', 'You can close this tab and go back to Hive.');
    return end(a, no ? (active()?.on ? 'You did not allow it in the browser, so nothing was changed.' : 'You did not allow it in the browser, so Hive does not use your ChatGPT plan. You can try again any time.') : 'OpenAI did not finish the sign-in. Try again later.');
  }
  const issued = q.client_id || '';
  if (a.client && issued && issued !== a.client) throw new Trouble('bad', 'OpenAI answered for another registration, so nothing was changed. Try again.');
  if (!a.client) {
    if (!/^[\w.:-]{3,200}$/.test(issued) || issued === FIRST) throw new Trouble('bad', 'OpenAI did not finish registering Hive for your account. Try again.');
    a.client = issued;
    a.fresh = !account(issued);
  }
  if (!q.code) throw new Trouble('bad', 'OpenAI did not finish the sign-in. Try again.');
  keys.know(q.code);
  const r = await call(`${auth()}/api/accounts/oauth/token`, { signal: a.abort.signal, form: { grant_type: 'authorization_code', client_id: a.client, code: q.code, code_verifier: a.verifier, redirect_uri: a.redirect, resource: RESOURCE } }).catch((e) => { if (a.fresh) change(a.client, blank(a.client)); throw e; });
  for (const t of [r.data.access_token, r.data.refresh_token, r.data.id_token]) if (typeof t === 'string') keys.know(t);
  if (r.status !== 200 || typeof r.data.access_token !== 'string' || !r.data.access_token) {
    log('no tokens', r);
    if (a.fresh) change(a.client, blank(a.client)); // the registration is good, so the next try uses it
    if (r.status >= 500) throw new Trouble('down', 'OpenAI has a problem right now. Try again in a few minutes.');
    throw new Trouble('bad', codeOf(r) === 'invalid_grant' ? 'That sign-in took too long, or was used already. Try again.' : 'OpenAI did not finish the sign-in. Try again.');
  }
  const got = { refresh: String(r.data.refresh_token || ''), access: r.data.access_token, id: String(r.data.id_token || '') };
  const who = await verify(got.id, { client: a.client, nonce: a.nonce });
  const old = account(a.client);
  if (old?.sub && old.sub !== who.sub) throw new Trouble('bad', 'That is another ChatGPT account than before, so nothing was changed. To use it, press "Another account".');
  const allowed = scopesOf(r.data).includes(DIRECT) && /^bearer$/i.test(r.data.token_type || 'bearer');
  const secret = await pack(got).catch((e) => { if (a.fresh) change(a.client, blank(a.client)); revoke(a.client, got.refresh).catch(() => {}); throw e; });
  if (a.over) { keys.forget(secret); revoke(a.client, got.refresh).catch(() => {}); return undefined; } // stopped by the person meanwhile
  const before = active();
  drop(a.client);
  change(a.client, { sub: who.sub, label: old?.label || labelOf(who.email, a.client), secret, on: allowed, allowed, leaving: false, ...times(r.data) });
  keep({ active: a.client });
  limitedAt = 0;
  if (before && before.client !== a.client && before.secret) leave(before.client).then((told) => { if (!told) keep({ problem: UNTOLD }); }, () => {});
  page(res, 200, allowed ? 'You are signed in' : 'Hive may not use your plan yet', 'You can close this tab and go back to Hive.');
  end(a, allowed ? '' : 'You signed in, but did not allow Hive to use your ChatGPT plan. Press the button again and allow it, or use another AI.');
  if (allowed) recheck();
  return undefined;
}
const blank = (client) => ({ client, sub: '', label: '', secret: '', on: false, allowed: true });
// An agent's connection that is there already belongs to the account that is active now.
function recheck() {
  const c = require('./connections');
  for (const x of c.state().list) if (x.kind === 'openai-plan') Promise.resolve(c.check({ id: x.id })).then(() => bus.changed(), () => {});
}

/* ---------- keeping the sign-in alive ---------- */
const DEAD = /^(invalid_grant|invalid_refresh_token|token_expired|refresh_token_expired|refresh_token_invalidated|refresh_token_reused)$/;
const again = () => new Trouble('key', 'Your ChatGPT sign-in has ended. Sign in again on the AIs page.', { fix: 'connect' });
const renewing = new Map(); // a refresh token works once, so there is only ever one refresh at a time
function renew(client) {
  if (!renewing.has(client)) renewing.set(client, refresh(client).finally(() => renewing.delete(client)));
  return renewing.get(client);
}
async function refresh(client) {
  const a = account(client), t = await unpack(a);
  // The sign-in is over. Only the id token stays, so that the next one skips a step.
  const over = async () => { const secret = t.id ? await pack({ refresh: '', access: '', id: t.id }).catch(() => '') : ''; drop(client); change(client, { on: false, secret }); keep({ problem: again().message }); throw again(); };
  if (!t.refresh) return over();
  const r = await call(`${auth()}/api/accounts/oauth/token`, { form: { grant_type: 'refresh_token', client_id: client, refresh_token: t.refresh, resource: RESOURCE } });
  for (const x of [r.data.access_token, r.data.refresh_token]) if (typeof x === 'string') keys.know(x);
  if (r.status === 200 && typeof r.data.access_token === 'string' && r.data.access_token) {
    const next = { refresh: String(r.data.refresh_token || t.refresh), access: r.data.access_token, id: t.id };
    const allowed = r.data.scope === undefined || scopesOf(r.data).includes(DIRECT);
    const when = times(r.data);
    await hold(client, next);
    change(client, { on: allowed, allowed, ...when });
    if (!allowed) { keep({ problem: denied().message }); throw denied(); }
    return next.access;
  }
  log('no new tokens', r);
  if (DEAD.test(codeOf(r))) return over();
  if (r.status >= 500 || r.status === 429 || r.status === 408) throw new Trouble('down', 'OpenAI could not renew the ChatGPT sign-in right now. Try again in a minute.', { retry: true });
  const odd = new Trouble('bad', 'OpenAI did not renew your ChatGPT sign-in. On the AIs page, press "Another account" to sign in from the start.', { fix: 'connect' });
  keep({ problem: odd.message });
  throw odd;
}
const denied = () => new Trouble('key', 'Hive may not use your ChatGPT plan. Sign in on the AIs page and allow it.', { fix: 'connect' });

let limitedAt = 0;
const LIMIT = 'Your ChatGPT plan has reached a limit. It can be the limit of your plan, or the one you gave Hive. Press "Manage usage" to see it, or use another AI for now.';
const limit = () => new Trouble('credit', LIMIT, { fix: 'chatgpt-usage' });
// lib/providers.js says so when an answer came, or when the limit stopped it.
function limited(on) { const was = limitedAt; limitedAt = on ? Date.now() : 0; if (!!was !== !!on) bus.changed(); }

// A token that works for the next request. Never anything else: without a plan there is an error, not another way to pay.
let calm = 0; // after a refresh that failed for now, the old token is used a little longer
async function token() {
  const a = active();
  if (!a || a.leaving || !a.secret) throw new Trouble('key', 'Sign in with ChatGPT on the AIs page first.', { fix: 'connect' });
  if (!a.allowed) throw denied();
  if (!a.on) throw again();
  if (limitedAt && Date.now() - limitedAt < tune.pause) throw limit(); // the whole team stops, not one after the other
  const said = kept().problem;
  if (said && said !== UNTOLD) keep({ problem: '' }); // about a try that is over: the sign-in works
  if (renewing.has(a.client)) return renew(a.client);
  const now = Date.now();
  if (now >= a.renew && now >= calm) {
    try { return await renew(a.client); }
    catch (e) { if (!e.retry || Date.now() >= a.expires - 15000) throw e; calm = Date.now() + 30000; }
  } else if (now >= a.expires) return renew(a.client);
  return (await unpack(a)).access;
}

// OpenAI turned a token down that should work, for example because the person disconnected Hive in ChatGPT. A refresh finds out for sure.
let doubted = 0;
function doubt() {
  const a = active();
  if (!a?.on || Date.now() - doubted < 30000) return;
  doubted = Date.now();
  renew(a.client).catch(() => {});
}

/* ---------- signing out ---------- */
const UNTOLD = 'You are signed out here, but Hive could not tell OpenAI. To be sure, disconnect Hive in the settings of ChatGPT.';
async function revoke(client, refreshToken) {
  if (!refreshToken) return true;
  for (let n = 1; ; n++) {
    try {
      const { revoke: to } = await addresses();
      if (!to) return false;
      const r = await call(to, { form: { token: refreshToken, token_type_hint: 'refresh_token', client_id: client } });
      if (r.status === 200) return true;
      log('not signed out', r);
      if (r.status < 500) return false;
    } catch (e) { if (!(e instanceof Trouble)) throw e; }
    if (n >= tune.tries) return false;
    await new Promise((ok) => setTimeout(ok, tune.back * 2 ** (n - 1)));
  }
}
// The account stops counting at once. Its tokens go after OpenAI was told, and the registration stays for a later sign-in.
const going = new Map();
function leave(client) {
  if (!going.has(client)) going.set(client, (async () => {
    change(client, { leaving: true, on: false });
    await renewing.get(client)?.catch(() => {});
    const t = await unpack(account(client)).catch(() => ({}));
    const told = await revoke(client, t.refresh);
    drop(client);
    if (account(client)?.leaving) change(client, { secret: '', leaving: false, on: false });
    return told;
  })().finally(() => going.delete(client)));
  return going.get(client);
}
async function forget() {
  end(attempt);
  limitedAt = 0;
  const a = active();
  if (!a?.secret) { keep({ problem: '' }); return { told: true }; }
  const told = await leave(a.client);
  keep({ problem: told ? '' : UNTOLD });
  return { told };
}

/* ---------- for the rest of Hive ---------- */
let resumed = false;
function state() {
  const k = kept(), a = active();
  if (!resumed) { resumed = true; for (const x of k.accounts) if (x.leaving) leave(x.client).catch(() => {}); } // Hive was closed while signing out
  const linked = require('./connections').state().list.some((c) => c.kind === 'openai-plan'), on = !!(a?.on && a.secret && !a.leaving);
  return {
    kind: 'openai-plan', name: 'ChatGPT', state: !on ? 'signedout' : linked ? 'linked' : 'ready', plan: '', limits: null, problem: limitedAt && on ? LIMIT : k.problem, waiting: !!attempt,
    signedIn: !!(a?.secret && !a.leaving && (a.on || !a.allowed)), // there is something to sign out of, also when the plan may not be used
    limited: !!limitedAt && on, usage: USAGE, account: on ? a.label : '',
    accounts: k.accounts.filter((x) => x.sub).map((x) => ({ id: short(x.client), name: x.label, on: on && x === a })),
  };
}
const models = async (entry) => P.models({ name: 'ChatGPT', baseUrl: RESOURCE, ...entry, kind: 'openai-plan' }, await token());
// Opens the locked tokens once, so that Hive knows them and can keep them out of every text.
const warm = () => Promise.allSettled(kept().accounts.filter((a) => a.secret).map((a) => keys.unlock(a.secret)));

module.exports = {
  state, signIn, cancel, token, forget, models, limited, doubt, limit, warm, tune, finished: () => attempt?.finished || Promise.resolve(),
  busy: () => !!attempt || renewing.size > 0 || going.size > 0 || [...loose.values()].some((x) => x.tries < 8),
  routes: { POST: { '/api/chatgpt/signin': (b) => signIn({ account: typeof b.account === 'string' ? b.account : undefined }).then(({ waiting }) => ({ waiting })), '/api/chatgpt/cancel': cancel, '/api/chatgpt/signout': forget } },
};
