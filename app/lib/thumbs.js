'use strict';
/* Thumbnails and icons for Roblox. Two ways: Hive orders them from the picture AI the person connected with a key,
   or it gets everything ready and the person makes the picture in ChatGPT, Gemini or Grok with the plan they have.
   For the engine: tool() describes make_thumbnail, quote(input) says what it costs, run(input, signal, who) makes it.
   Every picture costs the person money, so a paid request is sent once and never repeated by itself. */
const fs = require('fs');
const path = require('path');
const net = require('net');
const dns = require('dns');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const S = require('./store');
const bus = require('./bus');
const keys = require('./keys');
const connections = require('./connections');
const P = require('./providers');
const studio = require('./studio');
const system = require('./system');

const DIR = path.join(S.HOME, 'thumbnails');
const BACK = path.join(DIR, '.hive'); // what Hive needs to remember: the picture as the AI sent it, a small copy and a few facts
const KEPT = path.join(DIR, 'references'), FACTS = path.join(BACK, 'references'); // pictures the person saved to send along again, and what each is for
const HAND = path.join(S.DATA, 'hand-over'); // orders the person takes to their own AI: the text, and the pictures to drag along
const FILE = path.join(S.DATA, 'thumbs.json');
const SIZE = { thumbnail: [1920, 1080], icon: [512, 512] };
const LOOKS = {
  bright: ['Bright', 'Bright, playful and colourful, with clean daylight.'],
  action: ['Big action', 'High energy: strong movement, dramatic light, sparks and debris that point at the main thing.'],
  dark: ['Dark', 'Dark and tense: deep shadows, fog and one strong light. Scary at most, never gory.'],
  cosy: ['Cosy', 'Calm and warm: soft evening light and gentle colours.'],
  epic: ['Epic', 'Grand: a wide world, a huge sky and a hero in front of something enormous.'],
};
const MOST = { count: 4, refs: 8, bytes: 40e6, side: 12000, area: 60e6, words: 2000, title: 60, note: 160, name: 60 };
const ROLES = { game: 'my game', character: 'character', style: 'style' }; // what a picture that is sent along is for
const tune = { idle: 10 * 60000, connect: 20000, fetch: 60000, again: 700, page: 60000 }; // pictures can take minutes, and nothing arrives before they are done

/* ---------- which AIs make pictures, and what they cost ----------
   Read in the services' own docs on 29 December 2026. Dollars for one picture. No price here means "price not known".
   ChatGPT  https://developers.openai.com/api/docs/guides/image-generation   tokens from its calculator, $30 per million
   Gemini   https://aistudio.google.com/docs/pricing and /docs/image-generation
   Grok     https://docs.grok.com/developers/pricing
   OpenRouter gives its own prices: GET /images/models/<model>/endpoints */
const READ = '2026-12-29';
const tokens = (low, medium, high) => ({ low, medium, high });
const GPT26 = { thumbnail: tokens(622, 1136, 1325), icon: tokens(824, 1449, 1756) };
const GPT25 = { thumbnail: tokens(148, 344, 1325), icon: tokens(196, 439, 1756) };
const flat = (one, two, refs) => ({ thumbnail: { low: one, medium: two, high: two }, icon: { low: one, medium: one, high: two }, refs });
const KNOWN = {
  openai: [
    { id: 'gpt-image-2.6-flare', name: 'GPT Image 2.6 Flare', about: 'Fast and good', tokens: GPT26 },
    { id: 'gpt-image-2.6-sunburst', name: 'GPT Image 2.6 Sunburst', about: 'Best at changing a picture', tokens: GPT26 },
    { id: 'gpt-image-2.5-flare', name: 'GPT Image 2.5 Flare', about: 'Cheapest for quick tries', tokens: GPT25 },
    { id: 'gpt-image-2.5-sunburst', name: 'GPT Image 2.5 Sunburst', about: 'Older', tokens: GPT25 },
  ],
  gemini: [
    { id: 'gemini-nano-banana-3', name: 'Nano Banana 3', about: 'Newest', price: flat(0.0336, 0.0504) },
    { id: 'gemini-3-pro-image', name: 'Nano Banana Pro', about: 'For difficult pictures', price: flat(0.134, 0.134, 0.0011) },
    { id: 'gemini-nano-banana-2.1', name: 'Nano Banana 2.1', about: 'Older', price: flat(0.0336, 0.0504) },
    { id: 'gemini-3.1-flash-lite-image', name: 'Nano Banana 2 Lite', about: 'Fast, smaller pictures', price: flat(0.0336, 0.0336), small: true },
  ],
  grok: [
    { id: 'grok-imagine-image-2.0', name: 'Grok Imagine 2.0', about: 'Newest', price: { thumbnail: { low: 0.04, medium: 0.06, high: 0.08 }, icon: { low: 0.04, medium: 0.06, high: 0.08 }, refs: 0.01 } },
    { id: 'grok-imagine-image', name: 'Grok Imagine', about: 'Cheaper', price: flat(0.02, 0.02, 0.002), plain: true },
  ],
};
const LIKE = { openai: /^gpt-image/, gemini: /^gemini-.*(image|banana)/, grok: /imagine-image/ };
const REFS = { openai: 16, gemini: 10, grok: 5, openrouter: 16, custom: 4 }; // most pictures a service takes along
const MAKES = ['openai', 'gemini', 'grok', 'openrouter', 'custom'];
const SIZES = ['1344x768', '1536x864', '1920x1088', '1536x1024', '1024x1024', '']; // for "Another AI": '' lets it choose
const square = { '1344x768': '1024x1024', '1536x864': '1024x1024', '1920x1088': '1024x1024', '1536x1024': '1024x1024', '1024x1024': '1024x1024', '': '' };

/* ---------- what the person picked last time ---------- */
let chosen = null;
function pref() {
  if (chosen) return chosen;
  const v = S.readJson(FILE, null) || {};
  chosen = { conn: '', quality: 'medium', size: SIZES[0], models: {}, prices: {}, seen: {}, ...v };
  for (const k of ['models', 'prices', 'seen']) if (!chosen[k] || typeof chosen[k] !== 'object') chosen[k] = {};
  return chosen;
}
// A plan of a service does not make pictures in other apps, so only a key counts here.
const makers = () => connections.state().list.filter((c) => MAKES.includes(c.kind) && c.use !== 'text' && !c.plan);
function pickConn(id) {
  const all = makers(), p = pref();
  if (id) return all.find((c) => c.id === id) || null;
  // Somebody's own service may not make pictures at all, so it is only taken when the person said so.
  return all.find((c) => c.id === p.conn) || all.find((c) => c.use === 'pictures') || all.find((c) => c.kind !== 'custom') || null;
}
const modelOf = (c) => pref().models[c.id] || KNOWN[c.kind]?.[0].id || (c.kind === 'openrouter' ? 'openai/gpt-image-2.6-flare' : c.use === 'pictures' ? c.model : '') || '';
const cardOf = (c, id) => KNOWN[c.kind]?.find((m) => m.id === id);

// 'plan': the person makes it in their own AI. 'key': Hive orders it, which costs money. Only the person switches to that, never a key that was added.
const wayOf = () => (pref().way === 'key' ? 'key' : 'plan');
function setPick(b) {
  const p = pref();
  if (/^(plan|key)$/.test(b.way)) {
    p.way = b.way;
    if (Object.keys(b).length === 1) { S.writeJson(FILE, p); return { way: p.way }; }
  }
  const c = b.conn === undefined ? pickConn() : makers().find((x) => x.id === b.conn);
  if (!c) throw new S.Fail(400, 'Pick one of your connected AIs.');
  p.conn = c.id;
  if (b.model !== undefined) {
    const m = String(b.model).trim();
    if (m.length > 200 || /[\x00-\x1f]/.test(m)) throw new S.Fail(400, 'This is not a model name.', { field: 'model' });
    if (m) p.models[c.id] = m; else delete p.models[c.id];
  }
  if (/^(low|medium|high)$/.test(b.quality)) p.quality = b.quality;
  if (SIZES.includes(b.size)) p.size = b.size;
  if (b.price !== undefined) {
    const key = `${c.id} ${modelOf(c)}`, n = Number(String(b.price ?? '').replace(',', '.').replace(/^\s*\$/, ''));
    if (String(b.price ?? '').trim() === '') delete p.prices[key];
    else if (n >= 0 && n <= 100) p.prices[key] = n;
    else throw new S.Fail(400, 'Fill in a price in dollars, such as 0.04.', { field: 'price' });
  }
  S.writeJson(FILE, p);
  return { conn: c.id, model: modelOf(c) };
}

/* ---------- OpenRouter's own list: models, what they can do and what they cost. Reading it is free. ---------- */
const shelf = new Map(); // address -> { at, models, ends }
async function free(c, where) {
  const r = await send(c, await connections.keyOf(connections.pick(c.id)), where, { timeout: 20000 });
  if (r.status !== 200) throw explain(c, r.status, r.data.toString('utf8'));
  try { return JSON.parse(r.data.toString('utf8')); } catch { throw new S.Fail(502, `${c.name} did not answer like a picture service. Check its address.`); }
}
async function catalogue(c) {
  let s = shelf.get(c.baseUrl);
  if (!s || Date.now() - s.at > 3600000) {
    const list = (await free(c, '/images/models')).data;
    s = { at: Date.now(), ends: new Map(), models: (Array.isArray(list) ? list : []).filter((m) => typeof m?.id === 'string' && !/vector|svg/i.test(m.id)) };
    shelf.set(c.baseUrl, s);
  }
  return s;
}
async function warm(c, id) {
  if (c.kind !== 'openrouter') return;
  const s = await catalogue(c);
  if (id && !s.ends.has(id)) s.ends.set(id, (await free(c, `/images/models/${id.split('/').map(encodeURIComponent).join('/')}/endpoints`)).endpoints || []);
}
const can = (c, id) => shelf.get(c.baseUrl)?.models.find((m) => m.id === id)?.supported_parameters || null;
const RES = { thumbnail: { low: '1K', medium: '2K', high: '2K' }, icon: { low: '1K', medium: '1K', high: '2K' } };
function tier(sp, kind, quality) { const v = sp?.resolution?.values || []; const w = RES[kind][quality]; return v.includes(w) ? w : v.includes('1K') ? '1K' : v[0]; }
function routed(c, id, kind, quality) {
  const ends = shelf.get(c.baseUrl)?.ends.get(id);
  if (!ends?.length) return {};
  const want = String(tier(can(c, id), kind, quality) || '').toLowerCase();
  const line = (e, re) => { const all = (e.pricing || []).filter((p) => re.test(p.billable) && p.unit === 'image' && Number(p.cost_usd) >= 0); return all.find((p) => String(p.variant || '').toLowerCase() === want) || all.find((p) => !p.variant); };
  const out = ends.map((e) => line(e, /^output_image$/));
  if (out.some((x) => !x)) return {}; // paid by size or by token: only known afterwards
  return { each: Math.max(...out.map((x) => Number(x.cost_usd))), refs: Math.max(0, ...ends.map((e) => Number(line(e, /^input_(image|reference)$/)?.cost_usd) || 0)) || undefined };
}

/* ---------- the price, before anything is sent ---------- */
function priceOf({ conn, model, kind, quality, count, refs }) {
  const own = pref().prices[`${conn.id} ${model}`];
  if (own !== undefined) return { cost: own * count, own: true };
  const card = cardOf(conn, model);
  let each, ref;
  if (card?.tokens) { each = card.tokens[kind][quality] * 30 / 1e6; ref = pref().seen[model] > 0 ? pref().seen[model] : undefined; }
  else if (card) { each = card.price[kind][quality]; ref = card.price.refs; }
  else if (conn.kind === 'openrouter') ({ each, refs: ref } = routed(conn, model, kind, quality));
  if (each === undefined) return { cost: null };
  // Gemini and Grok on their own requests take the pictures along each time.
  const times = conn.kind === 'gemini' ? count : 1;
  return { cost: each * count + (ref || 0) * refs * times, more: !(refs > 0 && ref === undefined) ? '' : conn.kind === 'gemini' ? 'little' : 'apart' };
}
const money = (n) => (n < 0.005 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const things = (n, kind) => (kind === 'icon' ? `${n} ${n === 1 ? 'icon' : 'icons'}` : `${n} ${n === 1 ? 'thumbnail' : 'thumbnails'}`);
const sum = (q) => (q.cost === null ? "price not known, ask your AI's page" : `about ${money(q.cost)}${q.more === 'little' ? ' and a little for the pictures sent along' : q.more ? ', plus the pictures sent along, which are counted apart and can cost more than the result' : ''}`);
// ChatGPT looks at every picture closely and its docs give no number for that, only each answer does. So the first order tells what the next one costs.
function learn(plan, tokensIn) {
  if (!(tokensIn > 0) || !plan.refs.length) return;
  const p = pref(), each = tokensIn * 8 / 1e6 / plan.refs.length;
  if (!(each > (p.seen[plan.model] || 0))) return;
  p.seen[plan.model] = each;
  try { S.writeJson(FILE, p); } catch (e) { console.error('thumbs', e.code || e.message); }
}

let counter = null;
// lib/usage.js counts what everything costs. Hive works without it too.
function usage() {
  if (counter === null) { try { counter = S.exists(path.join(__dirname, 'usage.js')) ? require('./usage') : false; } catch { counter = false; } }
  return counter || {};
}
function fits(cost) {
  if (!(cost > 0) || !usage().room) return true;
  try { const r = usage().room(cost); return r && typeof r === 'object' ? (r.ok ?? r.fits) !== false : r !== false; } catch { return true; }
}
function note(plan, cost, pictures, who) {
  try { usage().add?.({ kind: 'picture', conn: { id: plan.conn.id, name: plan.conn.name }, model: plan.model, agent: who?.agent || '', name: who?.name || '', chat: who?.chat || '', cost: cost ?? null, pictures }); } catch (e) { console.error('usage', keys.scrub(e.message)); }
}

/* ---------- the plan: everything checked before a request goes out ---------- */
const CLEAR = (s, most) => String(s ?? '').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, most);
const wishOf = (b) => ({ kind: b.kind === 'icon' ? 'icon' : 'thumbnail', scene: CLEAR(b.scene, MOST.words), title: CLEAR(b.title, MOST.title).replace(/["\n]/g, "'"), look: Object.hasOwn(LOOKS, b.look) ? b.look : '', refs: [], from: null });
function planOf(b) {
  const conn = pickConn(b.conn);
  if (!conn) throw new S.Fail(400, b.conn ? 'That AI is not connected any more.' : 'Connect an AI that makes pictures first, on the AIs page.', { fix: 'connect' });
  const model = b.conn && b.model ? CLEAR(b.model, 200) : modelOf(conn);
  const n = Math.floor(Number(b.count));
  const quality = /^(low|medium|high)$/.test(b.quality) ? b.quality : pref().quality;
  return { ...wishOf(b), conn, model, quality: /^(low|medium|high)$/.test(quality) ? quality : 'medium', count: n >= 1 ? Math.min(MOST.count, n) : 1 };
}
function wants(plan) { if (!plan.scene) throw new S.Fail(400, plan.from ? 'Say what should change.' : 'Say what happens in the picture.', { field: 'scene' }); }
function check(plan) {
  if (!plan.model) throw new S.Fail(400, `Say which model of ${plan.conn.name} makes the pictures.`, { field: 'model' });
  wants(plan);
  fitsIn(plan, plan.refs.length);
}
// n: all pictures that go along, with the one that is changed.
function fitsIn({ conn, model, from }, n) {
  const able = conn ? takes(conn, model) : Infinity, most = Math.min(MOST.refs + (from ? 1 : 0), able);
  if (n <= most) return;
  if (!able) throw new S.Fail(400, 'This model cannot look at pictures. Take them out, or pick another model.', { field: 'refs' });
  throw new S.Fail(400, `${able < MOST.refs + (from ? 1 : 0) ? `${conn.name} takes` : 'Hive sends'} at most ${most} pictures along${from ? ', with the one you change' : ''}. These are ${n}, so take ${n - most} out.`, { field: 'refs' });
}
function takes(c, model) {
  if (c.kind !== 'openrouter') return REFS[c.kind];
  const sp = can(c, model);
  return !sp ? REFS.openrouter : sp.input_references ? Number(sp.input_references.max) || 1 : 0;
}

/* The order in words. Every picture is named by its number, in the order it is attached, with what to take from it and what not.
   "May be different" instead of "do not copy", so a note such as "use this pose" never fights with it. */
const listed = (l) => `${l.length > 1 ? 'images' : 'image'} ${l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]}`;
function aboutOf({ role, note }, n) {
  const also = note ? ` Note for this image: ${note}${/[.!?]$/.test(note) ? '' : '.'}${role === 'style' ? '' : ' Where the note and the rest of this line differ, follow the note.'}` : '';
  if (role === 'character') return `Image ${n}, a character: this character has to be in the picture. Draw the same one, with the same face, hair, body shape, clothes, colours and accessories. Its pose may be different.${also} Take nothing else from this image: no background, no other characters, no text.`;
  if (role === 'style') return `Image ${n}, only an example of a style: use its light, colours, contrast, layout and way of drawing.${also} Do not copy what it shows: none of its characters, objects, places, logos or text.`;
  return `Image ${n}, the real game: characters, objects, buildings and colours must look the way they do here. The camera angle and the moment may be different.${also} Leave out its buttons, menus and text.`;
}
function promptOf({ kind, scene, title, look, refs, from }) {
  const safe = 'It is for all ages: no blood, no gambling, no gun pointed at anyone or at the viewer, no real people, no brands, no Robux amounts and no sales claims.';
  const letters = title ? `Put this title in the picture in big, bold, easy letters, spelled exactly like this: "${title}". No other text anywhere.` : 'No text, letters, numbers, logos or watermarks anywhere.';
  const along = refs.map((r, i) => ({ ...r, n: i + 1 })).slice(from ? 1 : 0);
  const of = (...roles) => along.filter((r) => roles.includes(r.role)).map((r) => r.n);
  const lines = along.map((r) => aboutOf(r, r.n)).join('\n');
  if (from) return [`Change ${along.length ? 'image 1' : 'the image'}. It is a ${kind === 'icon' ? 'square icon' : 'wide 16:9 thumbnail'} for a Roblox game.`, `What to change: ${scene}`, title ? letters : 'Leave text that is there as it is, unless the change asks for something else.', 'Keep everything else as it is: the characters, the place, the colours and where things are.',
    along.length ? `Use the other images only for the parts that change. They are numbered in the order they are attached:\n${lines}` : '', safe].filter(Boolean).join('\n\n');
  const real = of('game'), who = of('character'), like = of('style');
  return [
    kind === 'icon' ? 'A square icon for a Roblox game.' : 'A wide 16:9 thumbnail for a Roblox game.',
    `What happens: ${scene}`,
    look ? `Look: ${LOOKS[look][1]}${like.length ? ` Where this and ${listed(like)} differ, follow ${listed(like)}.` : ''}` : '',
    along.length ? [`${along.length > 1 ? 'Images are' : 'One image is'} attached${along.length > 1 ? ', numbered in this order' : ''}:`, lines,
      like.length ? `What is in the picture comes only from "What happens"${real.length || who.length ? ` and ${listed([...real, ...who].sort((a, b) => a - b))}` : ''}. ${real.length || who.length ? `Those things keep their own shapes and colours. The light, the mood and the layout come from ${listed(like)}.` : `How it looks comes from ${listed(like)}.`}` : '',
      real.length ? `Do not invent things that are neither in "What happens" nor in ${listed([...real, ...who].sort((a, b) => a - b))}, apart from a simple background.` : ''].filter(Boolean).join('\n') : '',
    real.length ? '' : `${who.length ? 'Everyone else is a blocky Roblox-style character' : 'People are blocky Roblox-style characters'}, as in a real Roblox game.`,
    kind === 'icon'
      ? 'One subject only, very large, seen from close by, with a clear expression and a plain background in a contrasting colour. It must still be clear at 50 pixels. Keep faces inside the middle 80%.'
      : 'One clear moment. The main character or object is large, with an easy to read face and an outline that stands out from a simpler background. Strong light and colour contrast. It must still be clear at the size of a phone tile. Keep important things away from the edges, above all the bottom edge, where Roblox may draw over it.',
    letters, safe,
  ].filter(Boolean).join('\n\n');
}

/* ---------- requests ---------- */
// charged: 'no' | 'maybe'. The person always hears it when money may be gone.
const MAYBE = 'Your AI may charge for it anyway. Hive did not try again.';
const fail = (message, charged = 'no', extra) => new S.Fail(502, charged === 'maybe' ? `${message} ${MAYBE}` : message, { charged, ...extra });
const halted = (sent) => Object.assign(fail(sent ? 'Stopped.' : 'Stopped before anything was sent.', sent ? 'maybe' : 'no'), { name: 'AbortError' });

// One request, once. No redirects, so a key goes to the address it was given for and nowhere else.
function send(c, key, where, { body, type = 'application/json', headers, signal, timeout = tune.idle, most = 240e6, lookup } = {}) {
  return new Promise((ok, no) => {
    if (signal?.aborted) return no(halted(false));
    const url = new URL(/^https?:/.test(where) ? where : c.baseUrl + where);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && P.isLocal(url.hostname))) return no(fail('The address must start with https://'));
    const data = body && (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8'));
    const h = { accept: 'application/json', 'user-agent': 'Hive', ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers, ...(data ? { 'content-type': type, 'content-length': data.length } : {}) };
    let there = false, over = false;
    const end = (fn, v) => { if (over) return; over = true; clearTimeout(slow); signal?.removeEventListener('abort', halt); fn(v); };
    const req = (url.protocol === 'http:' ? http : https).request(url, { method: data ? 'POST' : 'GET', headers: h, agent: false, lookup });
    const paid = () => (there && data ? 'maybe' : 'no');
    const halt = () => { end(no, halted(paid() === 'maybe')); req.destroy(); };
    const slow = setTimeout(() => { end(no, fail(`Hive could not reach ${c.name}. Check the internet connection, then try again.`)); req.destroy(); }, tune.connect);
    signal?.addEventListener('abort', halt, { once: true });
    req.on('socket', (s) => s.once(url.protocol === 'http:' ? 'connect' : 'secureConnect', () => { there = true; clearTimeout(slow); }));
    req.setTimeout(timeout, () => { end(no, fail(`${c.name} took too long.`, paid())); req.destroy(); });
    req.on('error', (e) => end(no, /CERT|SSL|TLS/.test(e.code || '') ? fail(`${c.name} could not prove who it is, so nothing was sent.`)
      : there ? fail(`The connection to ${c.name} broke before the picture was here.`, paid()) : fail(P.isLocal(url.hostname) ? `${c.name} is not running at ${c.baseUrl}. Start it, then try again.` : `Hive could not reach ${c.name}. Check the internet connection, then try again.`)));
    req.on('response', (res) => {
      const parts = []; let size = 0;
      res.on('data', (d) => { size += d.length; if (size > most) { end(no, fail(`${c.name} sent far too much.`, paid())); req.destroy(); } else parts.push(d); });
      res.on('error', () => end(no, fail(`The connection to ${c.name} broke before the picture was here.`, paid())));
      res.on('close', () => { if (!res.complete) end(no, fail(`The connection to ${c.name} broke before the picture was here.`, paid())); });
      res.on('end', () => end(ok, { status: res.statusCode, headers: res.headers, data: Buffer.concat(parts) }));
    });
    req.end(data || undefined);
  });
}
const says = (s) => { const t = keys.scrub(String(s || '')).replace(/\s+/g, ' ').trim().slice(0, 240); return t ? ` It said: "${t}"${/[.!?]$/.test(t) ? '' : '.'}` : ''; };
function explain(c, status, text) {
  let d = {};
  try { d = JSON.parse(text); } catch { /* not JSON */ }
  if (Array.isArray(d)) d = d[0] || {};
  const e = d?.error && typeof d.error === 'object' ? d.error : { message: typeof d?.error === 'string' ? d.error : d?.message };
  const code = [e.code, e.type, e.status].filter((x) => typeof x === 'string').join(' '), said = String(e.message || '');
  const name = c.name, all = `${code} ${said}`;
  if (status >= 300 && status < 400) return fail(`${name} tried to send Hive to another address. Hive did not follow, to keep your key safe. Check the address.`, 'no', { fix: 'connect' });
  if (/moderation|safety|policy|content_filter|violat/i.test(all) && status < 500) return fail(`${name} did not want to make this picture. Say it in another way.${says(said)}`, e.moderation_details?.moderation_stage === 'input' ? 'no' : 'maybe');
  if (status === 401 || (/api.?key/i.test(all) && /invalid|incorrect|not valid|expired|missing/i.test(all) && status < 429)) return fail(`${name} did not accept the key. Paste a new one on the AIs page.`, 'no', { fix: 'connect' });
  if (status === 402 || (status < 500 && /insufficient_quota|billing|credit balance|insufficient (credits|balance|funds)|spend.?limit/i.test(all))) return fail(`Your ${name} account has no credit left, or it reached its spending limit. Nothing was made.`, 'no', { fix: 'connect' });
  if (status === 404 || /model_not_found|model.{0,80}(not found|does not exist)|(unknown|invalid) model/i.test(all)) return fail(`${name} does not have this model, or your account cannot use it for pictures. Pick another one.${says(said)}`, 'no', { fix: 'model' });
  if (status === 403) return fail(`${name} does not allow this for your account.${says(said)}`, 'no', { fix: 'connect' });
  if (status === 429) return fail(`${name} says this account is asking too much right now. Nothing was made. Wait a minute, then press the button again.`);
  if (status >= 500 || status === 408) return fail(`${name} has a problem right now, and there is no picture.${says(said)}`, c.kind === 'openrouter' && status === 502 ? 'no' : 'maybe');
  return fail(`${name} did not accept the request.${says(said)}`);
}

// Files and fields the way a web form sends them. Names and types are Hive's own, never somebody's file name.
function form(fields, files) {
  const mark = 'hive' + crypto.randomBytes(18).toString('hex'), parts = [];
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== '') parts.push(Buffer.from(`--${mark}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  files.forEach(({ name, pic }, i) => parts.push(Buffer.from(`--${mark}\r\nContent-Disposition: form-data; name="${name}"; filename="image-${i + 1}.${pic.ext}"\r\nContent-Type: ${pic.mime}\r\n\r\n`), pic.data, Buffer.from('\r\n')));
  parts.push(Buffer.from(`--${mark}--\r\n`));
  return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${mark}` };
}
const dataUrl = (pic) => `data:${pic.mime};base64,${pic.data.toString('base64')}`;

// The request of each service. ask(n) -> { where, opts } for n pictures; most = pictures in one request; line = one after another.
const WIRES = {
  openai: { most: 10, ask: (p, n) => {
    const fields = { model: p.model, prompt: p.prompt, n, size: p.kind === 'icon' ? '1024x1024' : '1920x1088', quality: p.quality, output_format: 'png' };
    return p.refs.length ? { where: '/images/edits', ...form(fields, p.refs.map((pic) => ({ name: 'image[]', pic }))) } : { where: '/images/generations', body: fields };
  } },
  custom: { most: 1, line: true, ask: (p, n) => {
    const fields = { model: p.model, prompt: p.prompt, n, size: (p.kind === 'icon' ? square[p.size] : p.size) || undefined };
    return p.refs.length ? { where: '/images/edits', ...form(fields, p.refs.map((pic) => ({ name: p.refs.length > 1 ? 'image[]' : 'image', pic }))) } : { where: '/images/generations', body: fields };
  } },
  grok: { most: 10, ask: (p, n) => {
    const plain = cardOf(p.conn, p.model)?.plain, small = p.quality === 'low' || (p.kind === 'icon' && p.quality === 'medium');
    const body = { model: p.model, prompt: p.prompt, n, aspect_ratio: p.kind === 'icon' ? '1:1' : '16:9', resolution: small && !plain ? '1k' : '2k', response_format: 'b64_json', ...(plain ? {} : { quality: p.quality === 'high' || (p.kind === 'icon' && p.quality === 'medium') ? 'medium' : 'low' }) };
    const pics = p.refs.map((pic) => ({ url: dataUrl(pic) }));
    return p.refs.length ? { where: '/images/edits', body: { ...body, ...(pics.length > 1 ? { images: pics } : { image: pics[0] }) } } : { where: '/images/generations', body };
  } },
  openrouter: { most: 10, ask: (p, n) => {
    const sp = can(p.conn, p.model) || {}, ratio = p.kind === 'icon' ? '1:1' : '16:9', res = tier(sp, p.kind, p.quality);
    const has = (k, v) => sp[k] && (!sp[k].values || sp[k].values.includes(v));
    return { where: '/images', body: { model: p.model, prompt: p.prompt, ...(sp.n && n > 1 ? { n } : {}), ...(res ? { resolution: res } : {}), ...(has('aspect_ratio', ratio) ? { aspect_ratio: ratio } : {}), ...(has('quality', p.quality) ? { quality: p.quality } : {}), ...(has('output_format', 'png') ? { output_format: 'png' } : {}),
      ...(p.refs.length ? { input_references: p.refs.map((pic) => ({ type: 'image_url', image_url: { url: dataUrl(pic) } })) } : {}) } };
  } },
  // Google's own way, not its copy of the OpenAI format: that one cannot take pictures along. store: false keeps nothing there for later.
  gemini: { most: 1, ask: (p) => ({
    where: p.conn.baseUrl.replace(/\/openai$/, '') + '/interactions', own: true, headers: { 'api-revision': '2026-05-20' },
    body: { model: p.model, store: false, input: [{ type: 'text', text: p.prompt }, ...p.refs.flatMap((pic, i) => [{ type: 'text', text: `Image ${i + 1}:` }, { type: 'image', mime_type: pic.mime, data: pic.data.toString('base64') }])],
      response_format: { type: 'image', aspect_ratio: p.kind === 'icon' ? '1:1' : '16:9', ...(cardOf(p.conn, p.model)?.small ? {} : { image_size: RES[p.kind][p.quality] }) } },
  }) },
};
// The pictures in an answer, and what the service says they cost.
function found(p, d) {
  if (p.conn.kind === 'gemini') {
    const blocks = (Array.isArray(d.steps) ? d.steps : []).filter((s) => s?.type === 'model_output').flatMap((s) => (Array.isArray(s.content) ? s.content : []));
    return { pics: blocks.filter((b) => b?.type === 'image').slice(0, 10).map((b) => ({ b64: b.data })), words: blocks.filter((b) => b?.type === 'text').map((b) => b.text).join(' ') };
  }
  const u = d.usage || {}, list = (Array.isArray(d.data) ? d.data : []).filter((x) => x && (x.b64_json || x.url)).slice(0, 10);
  let cost, looked = 0;
  if (p.conn.kind === 'grok' && u.cost_in_usd_ticks > 0) cost = u.cost_in_usd_ticks / 1e10;
  else if (p.conn.kind === 'openrouter' && u.cost >= 0) cost = Number(u.cost);
  else if (p.conn.kind === 'openai' && cardOf(p.conn, p.model) && u.output_tokens > 0) { const i = u.input_tokens_details || {}; looked = i.image_tokens; cost = ((i.text_tokens || 0) * 5 + (i.image_tokens || 0) * 8 + u.output_tokens * 30) / 1e6; }
  return { pics: list.map((x) => ({ b64: x.b64_json, url: x.url })), cost, looked };
}

// A picture that arrives as a link. Another host has to be a public one, and never gets the key.
const inside = { 4: new net.BlockList(), 6: new net.BlockList() }; // two lists, because one would match each kind against the other
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) inside[4].addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 96], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) inside[6].addSubnet(a, n, 'ipv6');
const privateAddress = (a) => { const v = net.isIP(a); return !v || inside[v].check(a, v === 6 ? 'ipv6' : 'ipv4'); };
const guarded = (host, o, done) => dns.lookup(host, { ...o, all: true }, (e, list) => {
  if (e) return done(e);
  if (!list.length || list.some((x) => privateAddress(x.address))) return done(Object.assign(new Error('private address'), { code: 'EPRIVATE' }));
  return o.all ? done(null, list) : done(null, list[0].address, list[0].family);
});
const bare = (u) => u.hostname.replace(/^\[|\]$/g, '');
const home = (c, u) => u.origin === new URL(c.baseUrl).origin;
const allowed = (c, u) => home(c, u) || (u.protocol === 'https:' && !u.username && !P.isLocal(bare(u)) && !(net.isIP(bare(u)) && privateAddress(bare(u))));
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Gives { data }, or { link } when the picture did not come: it is paid for, so the person can still open that link.
// Stop does not break it off either, it only ends the trying again: the money is gone by now, and the picture is a moment away.
async function collect(c, { b64, url }, signal) {
  if (!b64 && /^data:/i.test(url || '')) b64 = url.slice(url.indexOf(',') + 1);
  if (b64) return { data: Buffer.from(String(b64).replace(/^data:[^,]*,/, ''), 'base64') };
  let first;
  try { first = new URL(String(url), c.baseUrl + '/'); } catch { return {}; }
  if (!/^https?:$/.test(first.protocol)) return {};
  const link = { url: keys.scrub(first.href).slice(0, 4000), open: allowed(c, first) };
  // Getting a picture that is already paid is free, so this may be tried again.
  for (let n = 0; n < 3; n++) {
    if (n && signal?.aborted) break;
    if (n) await nap(tune.again * n);
    try {
      for (let u = first, hops = 0; hops < 6; hops++) {
        if (!allowed(c, u)) return { link }; // the same check on every step
        const r = await send(c, '', u.href, { timeout: tune.fetch, most: MOST.bytes, headers: { accept: 'image/*' }, lookup: home(c, u) ? undefined : guarded });
        if (r.status === 200) return { data: r.data, link };
        if (![301, 302, 303, 307, 308].includes(r.status) || !r.headers.location) break;
        u = new URL(r.headers.location, u);
      }
    } catch { /* once more */ }
  }
  return { link };
}
// Something was paid for and arrived, but Hive cannot open it. It is kept as it came, under a name that nothing runs, and never shown.
function setAside(data) {
  if (!data?.length) return '';
  const h = data.toString('latin1', 0, 12);
  const ext = h.startsWith('\x89PNG') ? 'png' : h.startsWith('\xff\xd8\xff') ? 'jpg' : h.startsWith('RIFF') && h.endsWith('WEBP') ? 'webp' : h.startsWith('GIF8') ? 'gif' : h.slice(4, 8) === 'ftyp' ? 'avif' : 'bin';
  const file = path.join(DIR, `not opened ${crypto.randomBytes(4).toString('hex')}.${ext}`);
  try { S.mkdir(DIR); fs.writeFileSync(file, data); return file; } catch { try { fs.rmSync(file, { force: true }); } catch { /* nothing to clean */ } return ''; }
}

// Real PNG, JPEG or WebP bytes of a sensible size, whatever the sender calls them. Anything else is not a picture to Hive.
function sniff(b) {
  if (!Buffer.isBuffer(b) || b.length < 40 || b.length > MOST.bytes) return null;
  let mime, w = 0, h = 0;
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString('latin1', 12, 16) === 'IHDR') { mime = 'image/png'; w = b.readUInt32BE(16); h = b.readUInt32BE(20); }
  else if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    mime = 'image/jpeg';
    for (let i = 2; i + 9 < b.length && !w;) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; }
      if (m === 0xda || m === 0xd9) return null;
      i += 2 + (m === 0x01 || (m >= 0xd0 && m <= 0xd8) ? 0 : b.readUInt16BE(i + 2));
    }
  } else if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    mime = 'image/webp';
    const t = b.toString('latin1', 12, 16);
    if (t === 'VP8X') { w = b.readUIntLE(24, 3) + 1; h = b.readUIntLE(27, 3) + 1; }
    else if (t === 'VP8 ') { w = b.readUInt16LE(26) & 0x3fff; h = b.readUInt16LE(28) & 0x3fff; }
    else if (t === 'VP8L' && b[20] === 0x2f) { const n = b.readUInt32LE(21); w = (n & 0x3fff) + 1; h = ((n >>> 14) & 0x3fff) + 1; }
  }
  if (!mime || w < 16 || h < 16 || w > MOST.side || h > MOST.side || w * h > MOST.area) return null;
  return { data: b, mime, ext: { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[mime], w, h };
}

// Sends what was agreed, once. Gives back every picture that came, and what went wrong with the rest.
async function order(plan, signal) {
  const wire = WIRES[plan.conn.kind], key = await connections.keyOf(connections.pick(plan.conn.id));
  const together = plan.conn.kind === 'openrouter' ? (can(plan.conn, plan.model)?.n ? Number(can(plan.conn, plan.model).n.max) || 10 : 1) : wire.most;
  const loads = [];
  for (let left = plan.count; left > 0; left -= together) loads.push(Math.min(left, together));
  const out = { pics: [], cost: 0, errors: [], links: [] };
  const each = priceOf({ ...plan, count: 1, refs: plan.refs.length }).cost;
  const one = async (n) => {
    try {
      const a = wire.ask(plan, n);
      const r = await send(plan.conn, a.own ? '' : key, a.where, { body: a.body, type: a.type, signal, headers: { ...a.headers, ...(a.own && key ? { 'x-goog-api-key': key } : {}) } });
      if (r.status < 200 || r.status > 299) throw explain(plan.conn, r.status, r.data.toString('utf8', 0, 20000));
      let d;
      const whole = r.data.length && (/^image\//i.test(r.headers['content-type'] || '') || sniff(r.data)); // some services answer with the picture itself
      if (whole) d = { data: [{ b64_json: r.data.toString('base64') }] };
      else try { d = JSON.parse(r.data.toString('utf8')); } catch { throw fail(`${plan.conn.name} did not answer like a picture service. Check its address.`, 'maybe'); }
      const f = found(plan, d && typeof d === 'object' ? d : {});
      learn(plan, f.looked);
      if (f.cost !== undefined) out.cost += f.cost; else { out.cost += each === null ? NaN : each * f.pics.length; }
      if (!f.pics.length) throw fail(`${plan.conn.name} answered without a picture.${says(f.words || d?.error?.message)}`, f.cost > 0 ? 'yes' : 'maybe');
      // More than were asked for are paid for too, so all of them are kept.
      for (const x of f.pics) {
        const { data, link } = await collect(plan.conn, x, signal);
        const pic = data && sniff(data);
        if (pic) { out.pics.push(pic); continue; }
        if (link) out.links.push(link);
        const kept = setAside(data);
        out.errors.push(fail(data
          ? `${plan.conn.name} sent something that is not a PNG, JPEG or WebP picture Hive can open. You probably paid for it.${kept ? ` It is kept as it came: ${path.basename(kept)} in the Thumbnails folder.` : ' Hive could not write it to the disk either, which may be full.'}`
          : link ? `${plan.conn.name} made a picture, but Hive could not get it from the link it gave. You probably paid for it. The link is on the Thumbnails page: open it soon and save the picture yourself, because such links run out.`
            : `${plan.conn.name} said there is a picture, but gave no way to get it. You probably paid for it.`, 'yes'));
      }
      if (f.pics.length < n) out.errors.push(fail(`${plan.conn.name} made ${f.pics.length} of ${n}.`));
    } catch (e) { out.errors.push(e instanceof S.Fail ? e : fail('Something went wrong while making the picture.', 'maybe')); if (!(e instanceof S.Fail)) console.error(keys.scrub(e.stack)); }
  };
  if (wire.line) { for (const n of loads) { if (signal?.aborted || out.errors.length) break; await one(n); } } else await Promise.all(loads.map(one));
  if (Number.isNaN(out.cost)) out.cost = null;
  return out;
}

/* ---------- cutting to exactly the right size ----------
   Windows does it, in a hidden PowerShell that gets file paths and numbers through stdin and never as part of a command.
   On macOS and Linux the open page of Hive does it with a canvas (public/js/cut.js), because those have no such program that is always there. */
const CUT = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore,WindowsBase,System.Drawing
$jobs=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()))|ConvertFrom-Json
function Save-Part($src,$j,$w,$h,$to,$jpg){
  $out=New-Object Drawing.Bitmap([int]$w,[int]$h,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $out.SetResolution(96,96)
  $g=[Drawing.Graphics]::FromImage($out)
  $g.Clear([Drawing.Color]::White)
  $g.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode=[Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality=[Drawing.Drawing2D.CompositingQuality]::HighQuality
  $a=New-Object Drawing.Imaging.ImageAttributes
  $a.SetWrapMode([Drawing.Drawing2D.WrapMode]::TileFlipXY)
  $g.DrawImage($src,(New-Object Drawing.Rectangle(0,0,[int]$w,[int]$h)),[single]$j.x,[single]$j.y,[single]$j.cw,[single]$j.ch,[Drawing.GraphicsUnit]::Pixel,$a)
  $g.Dispose()
  if($jpg){
    $c=[Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|Where-Object{$_.MimeType -eq 'image/jpeg'}
    $p=New-Object Drawing.Imaging.EncoderParameters(1)
    $p.Param[0]=New-Object Drawing.Imaging.EncoderParameter([Drawing.Imaging.Encoder]::Quality,[long]86)
    $out.Save($to,$c,$p)
  }else{ $out.Save($to,[Drawing.Imaging.ImageFormat]::Png) }
  $out.Dispose()
}
foreach($j in @($jobs)){
  try{
    $ms=New-Object IO.MemoryStream(,[IO.File]::ReadAllBytes($j.from))
    $d=[Windows.Media.Imaging.BitmapDecoder]::Create($ms,[Windows.Media.Imaging.BitmapCreateOptions]::IgnoreColorProfile,[Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
    $f=New-Object Windows.Media.Imaging.FormatConvertedBitmap($d.Frames[0],[Windows.Media.PixelFormats]::Bgra32,$null,0)
    $src=New-Object Drawing.Bitmap($f.PixelWidth,$f.PixelHeight,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $src.SetResolution(96,96)
    $l=$src.LockBits((New-Object Drawing.Rectangle(0,0,$src.Width,$src.Height)),[Drawing.Imaging.ImageLockMode]::WriteOnly,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $f.CopyPixels([Windows.Int32Rect]::Empty,$l.Scan0,$l.Stride*$src.Height,$l.Stride)
    $src.UnlockBits($l)
    Save-Part $src $j $j.w $j.h $j.to $false
    Save-Part $src $j $j.sw $j.sh $j.small $true
    $src.Dispose()
    [Console]::Out.WriteLine('ok')
  }catch{ [Console]::Out.WriteLine('bad') }
}`;
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const env = () => Object.fromEntries(Object.entries(S.cleanEnv()).filter(([k]) => !/^PSModulePath$/i.test(k)));
// One after another, so two moves of the same picture never write over each other.
let line = Promise.resolve();
const cut = (list) => (line = line.then(() => cutNow(list)).catch(() => list.map(() => false)));
function cutNow(jobs) {
  return new Promise((done) => {
    const none = () => done(jobs.map(() => false));
    if (system.kind() !== 'windows') return byPage(jobs).then(done, none);
    const child = spawn(POWERSHELL, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', CUT], { windowsHide: true, env: env(), stdio: ['pipe', 'pipe', 'ignore'], timeout: 90000 });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', none);
    child.on('close', () => { const said = out.trim().split(/\s+/); done(jobs.map((_, i) => said[i] === 'ok')); });
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(JSON.stringify(jobs), 'utf8').toString('base64'));
  });
}
// For the page: { id, picture (of the AI), w, h, sw, sh: the two sizes, x, y, cw, ch: the part of it, iw, ih: how large it has to be }.
// The first page that answers counts. When no page is open for a minute the picture stays uncut, and Try again does it later.
const cuts = new Map();
const CUTTER = process.env.HIVE_DRY ? process.env.HIVE_CUT_FAKE || '' : ''; // a pretend page for the tests
function byPage(jobs) {
  if (CUTTER) return Promise.all(jobs.map((j) => require(CUTTER)(j)));
  return Promise.all(jobs.map((job) => new Promise((ok) => {
    const id = crypto.randomBytes(6).toString('hex'), late = setTimeout(() => end(false), tune.page);
    const end = (v) => { clearTimeout(late); cuts.delete(id); ok(v); };
    cuts.set(id, { job, end });
    bus.changed();
  })));
}
const toCut = () => [...cuts].map(([id, { job: { from, to, small, ...sizes } }]) => { const picture = path.basename(from).slice(0, 12), m = all().get(picture); return { id, picture, iw: m?.w, ih: m?.h, ...sizes }; });
function cutDone(b) {
  const c = cuts.get(String(b.id));
  if (!c) return {}; // another window was first
  const { job } = c, read = (v) => sniff(Buffer.from(String(v || ''), 'base64')), full = read(b.png), less = read(b.jpg);
  if (full?.ext !== 'png' || full.w !== job.w || full.h !== job.h || less?.ext !== 'jpg' || less.w !== job.sw || less.h !== job.sh) { c.end(false); return {}; }
  try { fs.writeFileSync(job.to, full.data); fs.writeFileSync(job.small, less.data); c.end(true); } catch (e) { console.error('thumbs', e.code || e.message); c.end(false); }
  return {};
}
// The part that is kept: as large as fits, moved by x and y (0 to 1, 0.5 is the middle), closer by zoom.
const part = (v, low, high, none) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(high, Math.max(low, Number(v))) : none);
const cropOf = (c) => ({ x: part(c?.x, 0, 1, 0.5), y: part(c?.y, 0, 1, 0.5), zoom: part(c?.zoom, 1, 3, 1) });
function rectOf(w, h, kind, crop) {
  const [tw, th] = SIZE[kind], fit = Math.min(w / tw, h / th) / crop.zoom;
  const cw = tw * fit, ch = th * fit;
  return { x: (w - cw) * crop.x, y: (h - ch) * crop.y, cw, ch };
}

/* ---------- the pictures that are kept ---------- */
const ID = /^[0-9a-f]{12}$/;
let index = null; // id -> facts
let round = 0; // goes up when the files were changed behind Hive's back, so the page gets the pictures again
const loose = new Map(); // id -> { m, data }: paid for, but the disk did not take it. It stays in memory until it does.
// After a backup was put back: everything is read from the disk again.
function reload() { index = null; chosen = null; saved = null; hands = null; round += 1000; }
/* What belongs to a deleted picture waits in the bin with it, so nothing of it stays behind or goes into a backup.
   Hive's bin holds one file for each thing, so the rest is in a folder with the number of that thing. */
const BINNED = path.join(S.TRASH, 'pictures');
const placeOf = (kind) => ({ png: [DIR, BACK], ai: [BACK, BACK], ref: [KEPT, FACTS] })[kind]; // where the picture was, where the rest was
const restOf = (kind, id) => { try { return fs.readdirSync(placeOf(kind)[1]).filter((n) => n.startsWith(id + '.')); } catch { return []; } };
function binRest(trash, kind, id, file) {
  const to = path.join(BINNED, trash);
  try {
    S.writeJson(path.join(to, 'bin.json'), { kind, file });
    for (const n of restOf(kind, id)) fs.renameSync(path.join(placeOf(kind)[1], n), path.join(to, n));
  } catch (e) { console.error('thumbs', e.code || e.message); } // tried again at the next start
}
// The picture came back from the bin: the rest follows. The bin was emptied: the rest goes too.
function fetchBack() {
  let list, on;
  try { list = fs.readdirSync(BINNED); on = new Set(fs.readdirSync(S.TRASH)); } catch { return; }
  for (const n of list) {
    if (on.has(n + '.json')) continue;
    const dir = path.join(BINNED, n), b = S.readJson(path.join(dir, 'bin.json'), null);
    try {
      if (b && /^(png|ai|ref)$/.test(b.kind) && S.exists(path.join(placeOf(b.kind)[0], path.basename(String(b.file))))) {
        const home = placeOf(b.kind)[1];
        S.mkdir(home);
        for (const f of fs.readdirSync(dir)) if (f !== 'bin.json') fs.renameSync(path.join(dir, f), path.join(home, f));
        if (b.kind === 'ref') saved = null; else index = null;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) { console.error('thumbs', e.code || e.message); }
  }
}
// Pictures that were deleted before the rest went along with them, or while a file was in use.
function binLate(kind, map) {
  const gone = [...map.values()].filter((m) => m.file && !S.exists(path.join(placeOf(kind)[0], m.file)));
  if (!gone.length || !S.isDir(S.TRASH)) return;
  const by = new Map(fs.readdirSync(S.TRASH).filter((n) => n.endsWith('.json')).map((n) => S.readJson(path.join(S.TRASH, n), null)).filter((t) => typeof t?.file === 'string').map((t) => [t.file.toLowerCase(), t.id]));
  for (const m of gone) { const id = by.get(path.join(placeOf(kind)[0], m.file).toLowerCase()); if (id) { binRest(id, kind, m.id, m.file); map.delete(m.id); } }
}
function all() {
  fetchBack();
  if (index) return index;
  index = new Map();
  let names = [];
  try { names = fs.readdirSync(BACK).filter((n) => n.endsWith('.json')); } catch { /* nothing made yet */ }
  for (const n of names) {
    const m = S.readJson(path.join(BACK, n), null);
    // The folder is the person's own, so a file in it is not taken on trust.
    if (!m || !ID.test(m.id) || n !== `${m.id}.json` || !SIZE[m.kind] || !/^(png|jpg|webp)$/.test(m.ext) || (m.file && (path.basename(m.file) !== m.file || !m.file.endsWith('.png')))) continue;
    index.set(m.id, m);
  }
  binLate('png', index);
  for (const { m } of loose.values()) index.set(m.id, m);
  return index;
}
const back = (m, end) => path.join(BACK, `${m.id}.${end}`);
const pngOf = (m) => path.join(DIR, m.file);
const keep = (m) => { S.writeJson(back(m, 'json'), m); all().set(m.id, m); };
const there = (m) => loose.has(m.id) || S.exists(m.file ? pngOf(m) : back(m, 'ai.' + m.ext));
const alive = () => { let on; try { on = new Set(fs.readdirSync(DIR)); } catch { on = new Set(); } return [...all().values()].filter((m) => (m.file ? on.has(m.file) : there(m))); };
const findOne = (id) => { const m = all().get(String(id)); if (!m || !there(m)) throw new S.Fail(404, 'That picture is not there any more.'); return m; };

// Everything here is paid for, so the AI's own file goes to the disk before anything else is tried with it.
function put(m, data) {
  const file = back(m, 'ai.' + m.ext);
  loose.set(m.id, { m, data });
  try {
    S.mkdir(BACK);
    fs.writeFileSync(file, data);
    keep(m);
    loose.delete(m.id);
    return true;
  } catch (e) {
    console.error('thumbs', e.code || e.message);
    try { fs.rmSync(file, { force: true }); } catch { /* half a file, and Hive has the whole one in memory */ }
    all().set(m.id, m);
    return false;
  }
}
async function store(plan, pics, cost, batch, who) {
  const day = new Date(), stamp = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const made = pics.map((p) => {
    const id = crypto.randomBytes(6).toString('hex');
    const m = { id, kind: plan.kind, ext: p.ext, w: p.w, h: p.h, made: Date.now(), batch, scene: plan.scene, title: plan.title, look: plan.look, refs: plan.refs.length - (plan.from ? 1 : 0), used: plan.refs.slice(plan.from ? 1 : 0).map(({ name, role }) => ({ name: name || '', role })), from: plan.from?.id || '', ai: plan.conn.name, model: plan.model, cost: cost === null ? null : cost / pics.length, by: who?.name || '', prompt: plan.prompt, crop: cropOf(), kept: false, rev: 1, file: '', ...(plan.own ? { own: true } : {}) };
    m.name = `${S.cleanName((plan.from?.name && !plan.title ? plan.from.name.replace(/ \d{4}-\d\d-\d\d [0-9a-f]{4}$/, '') : plan.title || plan.scene).split(' ').slice(0, 6).join(' '), 48) || plan.kind} ${stamp} ${id.slice(0, 4)}`;
    put(m, p.data);
    return m;
  });
  await fit(made);
  return made;
}
async function fit(list) {
  const jobs = list.map((m) => { const [w, h] = SIZE[m.kind], half = m.kind === 'icon' ? 1 : 2; return { from: back(m, 'ai.' + m.ext), to: back(m, 'new'), small: back(m, 'new-small'), w, h, sw: w / half, sh: h / half, ...rectOf(m.w, m.h, m.kind, m.crop) }; });
  const ready = list.map((m) => !loose.has(m.id) || put(m, loose.get(m.id).data));
  const cuts = ready.some(Boolean) ? await cut(jobs.filter((_, i) => ready[i])) : [];
  return list.map((m, i) => {
    const { to, small } = jobs[i];
    let ok = ready[i] && cuts.shift(), half = '';
    if (!all().has(m.id)) ok = false; // deleted meanwhile
    if (ok) try {
      // The facts may have changed while Windows was busy, by Keep or by a backup that was put back.
      const now = all().get(m.id) || m, file = now.file || `${m.name}.png`, end = path.join(DIR, file);
      half = end + '.hive-tmp';
      fs.copyFileSync(to, half);
      fs.renameSync(half, end); // a full disk never leaves half a picture in place of a whole one
      fs.copyFileSync(small, back(m, 'small.jpg'));
      keep({ ...now, crop: m.crop, file, bytes: fs.statSync(end).size, rev: now.rev + (now.file ? 1 : 0) });
    } catch (e) { console.error('thumbs', e.code || e.message); ok = false; }
    for (const f of [to, small, half]) if (f) try { fs.rmSync(f, { force: true }); } catch { /* still in use */ }
    return ok;
  });
}

/* ---------- references: pictures to send along ----------
   They live in memory. Only the ones the person saves go to the disk, with a name, what they are for and a note. */
const refs = new Map(); // id -> picture
const offered = new Set(); // pictures of a game that were only looked at: the next look throws them away
function addRef(pic, from) {
  if (!pic) throw new S.Fail(400, 'This is not a PNG, JPEG or WebP picture, or it is too large.');
  const id = crypto.randomBytes(6).toString('hex');
  refs.set(id, pic);
  while (refs.size > 40) refs.delete(refs.keys().next().value);
  return { id, w: pic.w, h: pic.h, from };
}
function takeRef(b) {
  if (!b.take) return addRef(sniff(Buffer.from(String(b.data || '').replace(/^data:[^,]*,/, ''), 'base64')), 'file');
  const id = String(b.take), pic = refs.get(id);
  if (!pic) throw new S.Fail(404, 'That picture is gone. Look the game up again.');
  offered.delete(id);
  refs.delete(id); refs.set(id, pic); // the newest again
  return { id, w: pic.w, h: pic.h, from: 'game' };
}

let saved = null; // id -> { id, name, role, note, ext, w, h, made, file }
const roleOf = (v) => (Object.hasOwn(ROLES, v) ? v : 'game');
const noteOf = (v) => CLEAR(v, MOST.note).replace(/\s+/g, ' ');
const nameOf = (v) => CLEAR(v, MOST.name).replace(/\s+/g, ' ').replace(/"/g, "'");
function allSaved() {
  fetchBack();
  if (!saved) {
    saved = new Map();
    let names = [];
    try { names = fs.readdirSync(FACTS).filter((n) => n.endsWith('.json')); } catch { /* none yet */ }
    for (const n of names) {
      const m = S.readJson(path.join(FACTS, n), null);
      if (!m || !ID.test(m.id) || n !== `${m.id}.json` || !/^(png|jpg|webp)$/.test(m.ext) || typeof m.file !== 'string' || path.basename(m.file) !== m.file || !m.file.endsWith('.' + m.ext) || !nameOf(m.name)) continue;
      saved.set(m.id, { id: m.id, name: nameOf(m.name), role: roleOf(m.role), note: noteOf(m.note), ext: m.ext, w: Number(m.w) || 0, h: Number(m.h) || 0, made: Number(m.made) || 0, file: m.file });
    }
    binLate('ref', saved);
  }
  let on;
  try { on = new Set(fs.readdirSync(KEPT)); } catch { return []; }
  // Names tell them apart, so one that came back from the bin to a name in use gets a number.
  const used = new Set();
  return [...saved.values()].filter((m) => on.has(m.file)).sort((a, b) => a.made - b.made || a.id.localeCompare(b.id)).map((m) => {
    let name = m.name;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${m.name} ${i}`;
    used.add(name.toLowerCase());
    return { ...m, name };
  }).reverse();
}
function picOf(id) {
  if (refs.has(id)) return refs.get(id);
  const m = allSaved().find((x) => x.id === id);
  try { return m ? sniff(fs.readFileSync(path.join(KEPT, m.file))) : null; } catch { return null; }
}
function saveRef(b) {
  const id = String(b.id), list = allSaved(), was = list.find((x) => x.id === id), pic = was ? null : refs.get(id);
  if (!was && !pic) throw new S.Fail(404, 'That picture is gone. Add it again.');
  const name = nameOf(b.name ?? was?.name);
  if (!name) throw new S.Fail(400, 'Give it a name.', { field: 'name' });
  if (list.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw new S.Fail(400, 'Another reference has this name already.', { field: 'name' });
  const m = { ...(was || { id, ext: pic.ext, w: pic.w, h: pic.h, made: Date.now(), file: `${S.cleanName(name, 48) || 'Reference'} ${id.slice(0, 4)}.${pic.ext}` }), name, role: roleOf(b.role ?? was?.role), note: noteOf(b.note ?? was?.note) };
  const file = path.join(KEPT, m.file);
  try {
    if (pic) { S.mkdir(KEPT); fs.writeFileSync(file, pic.data); }
    S.writeJson(path.join(FACTS, `${id}.json`), m);
  } catch (e) {
    console.error('thumbs', e.code || e.message);
    if (pic) try { fs.rmSync(file, { force: true }); } catch { /* half a file without facts is never shown */ }
    throw new S.Fail(500, 'Hive could not save it. The disk may be full.');
  }
  offered.delete(id);
  saved.set(id, m);
  return m;
}
function dropRef(b) {
  const m = allSaved().find((x) => x.id === String(b.id));
  if (!m) throw new S.Fail(404, 'That reference is not there any more.');
  const pic = picOf(m.id);
  const trash = S.trash(path.join(KEPT, m.file), { kind: 'thumbnail', title: m.name, from: 'References' });
  binRest(trash, 'ref', m.id, m.file);
  saved.delete(m.id);
  if (pic) refs.set(m.id, pic); // an order that has it on the page still works
  return { trash };
}

/* The public pictures of a game, from its link. Roblox gives them to everybody, so nobody signs in and no key goes along. */
const roblox = { apis: 'https://apis.roblox.com', thumbs: 'https://thumbnails.roblox.com', cdn: (u) => u.protocol === 'https:' && !u.port && !u.username && /(^|\.)rbxcdn\.com$/.test(u.hostname) };
function gameOf(text) {
  const s = String(text ?? '').trim().slice(0, 2000), no = () => new S.Fail(400, 'Paste the address of a game page, such as https://www.roblox.com/games/920587237.', { field: 'link' });
  if (/^\d{1,19}$/.test(s)) return { place: s, name: '' };
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { throw no(); }
  if (!/(^|\.)roblox\.com$/.test(u.hostname)) throw no();
  if (/^\/share/.test(u.pathname)) throw new S.Fail(400, 'This is a share link, and those only work when you are signed in. Open it in your browser, then copy the address of the page you get.', { field: 'link' });
  const own = /\/experiences\/(\d{1,19})(?:\/|$)/.exec(u.pathname);
  if (own) return { universe: own[1], name: '' };
  const m = /\/games\/(\d{1,19})(?:\/([^/]*)|$)/.exec(u.pathname), id = m?.[1] || [...u.searchParams].find(([k, v]) => /^placeid$/i.test(k) && /^\d{1,19}$/.test(v))?.[1];
  if (!id) throw no();
  let name = '';
  try { name = nameOf(decodeURIComponent(m?.[2] || '').replace(/[-_]+/g, ' ')).slice(0, 40); } catch { /* only a name */ }
  return { place: id, name };
}
async function fromGame(b) {
  const g = gameOf(b.link), c = { name: 'Roblox', baseUrl: roblox.apis };
  const read = async (base, where) => {
    const r = await send({ ...c, baseUrl: base }, '', where, { timeout: 15000, most: 2e6 });
    if (r.status === 429) throw new S.Fail(502, 'Roblox wants fewer questions right now. Wait a minute, then try again.');
    if (r.status !== 200) throw new S.Fail(502, 'Roblox did not answer. Try again later.');
    try { return JSON.parse(r.data.toString('utf8')) || {}; } catch { throw new S.Fail(502, 'Roblox did not answer. Try again later.'); }
  };
  const id = String(g.universe || (await read(roblox.apis, `/universes/v1/places/${g.place}/universe`)).universeId || '');
  if (!/^\d{1,19}$/.test(id)) throw new S.Fail(404, 'Roblox does not know this game. Check the address.', { field: 'link' });
  const [wide, icon] = await Promise.allSettled([
    read(roblox.thumbs, `/v1/games/multiget/thumbnails?universeIds=${id}&countPerUniverse=5&defaults=true&size=768x432&format=Png`),
    read(roblox.thumbs, `/v1/games/icons?universeIds=${id}&size=512x512&format=Png`)]);
  if (!wide.value && !icon.value) throw wide.reason;
  const arr = (v) => (Array.isArray(v) ? v : []);
  const list = [...arr(arr(wide.value?.data)[0]?.thumbnails).slice(0, 5).map((x) => [x, 'thumbnail']), ...arr(icon.value?.data).slice(0, 1).map((x) => [x, 'icon'])];
  const pics = (await Promise.all(list.map(async ([x, kind]) => {
    try {
      const u = new URL(x?.state === 'Completed' ? x.imageUrl : '');
      if (!roblox.cdn(u)) return null;
      const r = await send(c, '', u.href, { timeout: 20000, most: 12e6, headers: { accept: 'image/*' }, lookup: guarded }); // a redirect is not followed
      const pic = r.status === 200 && sniff(r.data);
      return pic ? { pic, kind } : null;
    } catch { return null; }
  }))).filter(Boolean);
  if (!pics.length) throw new S.Fail(404, 'This game has no public pictures, or Roblox did not give them.', { field: 'link' });
  for (const old of offered) refs.delete(old);
  offered.clear();
  return { name: g.name, pics: pics.map(({ pic, kind }) => { const r = addRef(pic, 'game'); offered.add(r.id); return { id: r.id, w: r.w, h: r.h, kind }; }) };
}
async function shot(name, signal) {
  await studio.refresh();
  const { places, problem } = studio.state();
  if (!places.length) throw new S.Fail(400, problem || 'Open your game in Roblox Studio first.', { fix: 'studio' });
  const want = String(name || '').trim().toLowerCase();
  const place = want ? places.find((p) => p.id === name || p.name.toLowerCase() === want) : places.length === 1 && places[0];
  if (!place) throw new S.Fail(400, want ? 'That place is not open in Studio.' : `Several places are open: ${places.map((p) => p.name).join(', ')}. Say which one.`, { places: places.map(({ id, name: n }) => ({ id, name: n })) });
  // While the game runs, Studio shows the player's view, and only that one can be taken.
  let last;
  for (const datamodel_type of ['Edit', 'Client']) {
    last = await studio.call('screen_capture', { capture_id: 'Hive_thumbnail', datamodel_type, studio_id: place.id }, signal);
    if (!last.error && last.images.length) break;
  }
  const pic = last.images[0] && sniff(Buffer.from(last.images[0].data, 'base64'));
  if (!pic) throw new S.Fail(502, `Studio did not give a picture.${last.error ? says(last.text) : ' Keep the Studio window open and its 3D view in front, then try again.'}`, { fix: 'studio' });
  return { pic, place: place.name };
}
async function fromStudio(b) { const { pic, place } = await shot(b.place); return { ...addRef(pic, 'studio'), place }; }
// What the page asks for: [{ id, role, note }]. Everything has to be there before anything is sent.
const refsOf = (list) => (Array.isArray(list) ? list : []).slice(0, MOST.refs + 1).map((r) => {
  const id = String(r?.id ?? r), pic = picOf(id);
  if (!pic) throw new S.Fail(400, 'One of the references is gone. Take it out, or add it again.', { field: 'refs' });
  return { ...pic, role: roleOf(r?.role), note: noteOf(r?.note), name: nameOf(allSaved().find((x) => x.id === id)?.name ?? r?.name) };
});
// What an agent asks for: the names of saved references.
function namedRefs(names) {
  const list = allSaved(), out = [];
  for (const n of Array.isArray(names) ? names.slice(0, 20) : names ? [names] : []) {
    const m = list.find((x) => x.name.toLowerCase() === nameOf(n).toLowerCase());
    if (!m) throw new S.Fail(400, `There is no saved reference called "${nameOf(n)}". ${list.length ? `There are: ${list.slice(0, 40).map((x) => `"${x.name}"`).join(', ')}.` : 'None are saved yet.'}`);
    if (!out.includes(m)) out.push(m);
  }
  return out;
}

/* ---------- jobs ---------- */
const jobs = new Map(); // id -> { id, kind, count, scene, since, state: live | done | failed, text, charged, fix, items }
const asked = new Map(); // the page's own number of a press on the button -> job, so one press is one order
const live = () => [...jobs.values()].filter((j) => j.state === 'live');
// The bytes of a picture: the finished one, or the one the AI sent.
const original = (m, done) => (!done && loose.get(m.id)?.data) || fs.readFileSync(done ? pngOf(m) : back(m, 'ai.' + m.ext));
// An agent knows the number of what it prepared, not of the picture that came back for it.
const itemOf = (id) => findOne(all().has(String(id)) ? id : alive().filter((m) => m.batch === id && m.own).sort((a, b) => b.made - a.made)[0]?.id);
function change(plan, id) {
  const m = itemOf(id);
  const pic = sniff(original(m, !!m.file));
  if (!pic) throw new S.Fail(400, 'That picture cannot be opened any more.');
  return { ...plan, kind: m.kind, from: m, refs: [pic, ...plan.refs] };
}
const UNSAVED = 'Hive could not write the picture to the disk, which may be full. It is only in memory now. Make room, open the picture here and press Save again before you close Hive.';
const UNCUT = system.kind() === 'windows' ? 'Windows could not cut it to size. The picture is safe. Open it and press Try again.' : 'Hive could not cut it to size. The picture is safe. Open it and press Try again.';
// Once it did work, the note about it goes.
function settled() { for (const j of jobs.values()) if (j.state === 'done') { const m = j.items.map((id) => all().get(id)).filter(Boolean); if (!m.some((x) => loose.has(x.id))) j.text = j.text.replace(UNSAVED, ''); if (m.every((x) => x.file)) j.text = j.text.replace(UNCUT, ''); j.text = j.text.trim(); } }
async function work(plan, signal, batch, who) {
  plan.prompt = promptOf(plan);
  plan.size = pref().size;
  const free = usage().hold?.(priceOf({ ...plan, refs: plan.refs.length }).cost || 0); // on its way, so the next order knows about it
  let got;
  try { got = await order(plan, signal); } finally { free?.(); }
  const maybe = got.errors.some((e) => e.extra?.charged === 'maybe');
  const q = priceOf({ ...plan, refs: plan.refs.length });
  // A request that broke may be on the bill, so it counts for the limit too.
  if (got.pics.length || got.cost > 0) note(plan, got.cost, got.pics.length, who);
  if (maybe) note(plan, q.cost === null ? null : Math.max(0, q.cost - (got.cost || 0)), 0, who);
  const made = got.pics.length ? (await store(plan, got.pics, got.cost, batch, who)).map((m) => all().get(m.id)) : [];
  const words = [...new Set(got.errors.map((e) => e.message))].join(' ');
  if (!made.length) throw Object.assign(new S.Fail(502, words || 'No picture came back.', { ...got.errors[0]?.extra, charged: maybe ? 'maybe' : got.errors[0]?.extra?.charged || 'no', links: got.links }), { name: got.errors[0]?.name || 'Error' });
  return { made, cost: got.cost, links: got.links, words: [words, made.some((m) => loose.has(m.id)) ? UNSAVED : made.some((m) => !m.file) ? UNCUT : ''].filter(Boolean).join(' ') };
}
async function make(b) {
  if (b.once && asked.has(b.once)) return { job: asked.get(b.once) };
  let plan = planOf(b);
  plan.refs = refsOf(b.refs);
  if (b.from) plan = change(plan, b.from);
  await warm(plan.conn, plan.model).catch(() => {});
  check(plan);
  const q = priceOf({ ...plan, refs: plan.refs.length });
  // What the button said is what gets ordered.
  if (b.cost !== undefined && (b.cost === null ? null : Number(b.cost).toFixed(4)) !== (q.cost === null ? null : q.cost.toFixed(4))) throw new S.Fail(409, `The price is different now: ${sum(q)}. Nothing was sent. Press the button again if that is fine.`, { price: true });
  if (!b.over && !fits(q.cost)) throw new S.Fail(409, 'This would pass the monthly limit you set on the AIs page.', { limit: true });
  if (live().length >= 3) throw new S.Fail(429, 'Three orders are being made already. Wait for one of them.');
  if (b.once && asked.has(b.once)) return { job: asked.get(b.once) }; // pressed twice while the price was looked up
  const job = { id: crypto.randomBytes(6).toString('hex'), kind: plan.kind, count: plan.count, scene: plan.scene.slice(0, 120), from: plan.from?.id || '', since: Date.now(), state: 'live', text: '', items: [], stop: new AbortController() };
  jobs.set(job.id, job);
  if (b.once) asked.set(String(b.once).slice(0, 80), job.id);
  while (jobs.size > 12) { const over = [...jobs.values()].filter((j) => j.state !== 'live'), old = over.find((j) => !j.links?.length) || over[0]; if (!old) break; jobs.delete(old.id); }
  if (asked.size > 200) asked.delete(asked.keys().next().value);
  work(plan, job.stop.signal, job.id).then((r) => Object.assign(job, { state: 'done', text: r.words, links: r.links, items: r.made.map((m) => m.id) }), (e) => {
    if (!(e instanceof S.Fail)) console.error(keys.scrub(e.stack));
    Object.assign(job, { state: 'failed', text: e instanceof S.Fail ? e.message : 'Something went wrong while saving the picture. ' + MAYBE, charged: e.extra?.charged || 'maybe', fix: e.extra?.fix || '', links: e.extra?.links || [] });
  }).finally(() => bus.changed());
  return { job: job.id };
}
const stop = (b) => { jobs.get(b.job)?.stop.abort(); };
const forget = (b) => { const j = jobs.get(b.job); if (j && j.state !== 'live') jobs.delete(j.id); };

/* ---------- the hand-over: the person makes the picture in their own AI ----------
   Hive writes the text and puts the pictures in a folder. It sends nothing and opens nothing by itself. */
const SITES = { chatgpt: 'ChatGPT', gemini: 'Gemini', grok: 'Grok' };
const PICS = 'Pictures for the chat';
const CALLED = { game: 'My game', character: 'Character', style: 'Style' };
let hands = null; // id -> { id, kind, scene, title, look, from, used, text, files: [{ name, size }], since, by, got }
function chatText(plan) {
  const start = 'Start right away: ask nothing first, and do not only describe it.';
  return [
    plan.from ? `Use your image tool to change ${plan.refs.length > 1 ? 'one of the attached pictures' : 'the attached picture'}, and give me the whole new picture. ${start}` : `Use your image tool to make one new picture. ${start}`,
    plan.kind === 'icon' ? 'Shape: square, 1:1.' : 'Shape: wide, 16:9. If you cannot make 16:9, make it as wide as you can and keep everything important away from the top and the bottom, because those get cut off.',
    plan.refs.length > 1 ? 'Every attached file has a number at the start of its name. That is the image number in this text.' : '',
    promptOf(plan),
  ].filter(Boolean).join('\n\n');
}
function allHands() {
  if (hands) return hands;
  hands = new Map();
  let names = [];
  try { names = fs.readdirSync(HAND, { withFileTypes: true }).filter((d) => d.isDirectory() && ID.test(d.name)).map((d) => d.name); } catch { /* none yet */ }
  for (const n of names) {
    const m = S.readJson(path.join(HAND, n, 'order.json'), null);
    if (m?.id === n && SIZE[m.kind] && typeof m.text === 'string' && Array.isArray(m.files) && Array.isArray(m.used) && m.files.every((f) => typeof f?.name === 'string' && path.basename(f.name) === f.name && /^\d /.test(f.name))) hands.set(n, m);
  }
  tidy();
  return hands;
}
// Takes away only what Hive put there. A file somebody else saved or changed in that folder stays, and so does the folder.
// While another program holds one of the pictures, order.json stays too, because only that tells Hive what to take away later.
function clearHand(m) {
  const dir = path.join(HAND, m.id), pics = path.join(dir, PICS);
  let held = false;
  for (const f of m.files) try { if (fs.statSync(path.join(pics, f.name)).size === f.size) fs.rmSync(path.join(pics, f.name)); } catch (e) { if (e.code !== 'ENOENT') held = true; }
  if (held) {
    m.over = true;
    try { S.writeJson(path.join(dir, 'order.json'), m); } catch { /* what is there is still right */ }
    return;
  }
  try { fs.rmSync(path.join(dir, 'order.json'), { force: true }); } catch { /* it goes next time */ }
  for (const d of [pics, dir]) try { fs.rmdirSync(d); } catch { /* not empty */ }
  hands.delete(m.id);
}
const LINE = 20; // orders that are kept. One that waits for its picture is never dropped for a newer one, only after its 14 days.
const waiting = () => [...allHands().values()].filter((m) => !m.got && !m.over).length;
function tidy() {
  for (const m of [...hands.values()]) if (m.over || !(Date.now() - m.since < 14 * 86400000)) clearHand(m);
  const list = [...hands.values()].filter((m) => !m.over);
  for (const m of list.filter((x) => x.got).sort((a, b) => a.since - b.since).slice(0, Math.max(0, list.length - LINE))) clearHand(m);
}
// Hive may stay open for weeks.
setInterval(() => { try { if (hands) tidy(); else allHands(); } catch (e) { console.error('thumbs', e.code || e.message); } }, 6 * 3600000).unref();
function lineFull() { if (waiting() >= LINE) throw new S.Fail(409, `${LINE} pictures are waiting to be made already, so nothing was added. The user has to make some of them on the Thumbnails page first, or throw them away.`); }
const handOf = (id) => { const m = allHands().get(String(id)); if (!m || m.over) throw new S.Fail(404, 'This order is not there any more. Get it ready again.'); return m; };
function prepare(plan, who) {
  wants(plan);
  fitsIn(plan, plan.refs.length);
  allHands();
  const id = crypto.randomBytes(6).toString('hex'), dir = path.join(HAND, id), pics = path.join(dir, PICS);
  const files = plan.refs.map((r, i) => ({ name: `${i + 1} ${plan.from && !i ? 'Picture to change' : CALLED[r.role]}.${r.ext}`, size: r.data.length }));
  const m = { id, kind: plan.kind, scene: plan.scene, title: plan.title, look: plan.look, from: plan.from?.id || '', used: plan.refs.slice(plan.from ? 1 : 0).map(({ name, role }) => ({ name: name || '', role })), text: chatText(plan), files, since: Date.now(), by: who?.name || '', got: 0 };
  hands.set(id, m);
  try {
    S.mkdir(files.length ? pics : dir);
    files.forEach((f, i) => fs.writeFileSync(path.join(pics, f.name), plan.refs[i].data));
    S.writeJson(path.join(dir, 'order.json'), m);
  } catch (e) {
    console.error('thumbs', e.code || e.message);
    for (const f of files) try { fs.rmSync(path.join(pics, f.name), { force: true }); } catch { /* it stays */ }
    clearHand(m);
    throw new S.Fail(500, 'Hive could not get the pictures ready. The disk may be full.');
  }
  tidy();
  return m;
}
function hand(b) {
  let plan = wishOf(b);
  plan.refs = refsOf(b.refs);
  if (b.from) plan = change(plan, b.from);
  return { id: prepare(plan).id };
}
// The finished picture comes back and is a thumbnail like any other. Nothing was paid here, so nothing is counted.
async function comeBack(b) {
  const m = handOf(b.id), pic = sniff(Buffer.from(String(b.data || '').replace(/^data:[^,]*,/, ''), 'base64'));
  if (!pic) throw new S.Fail(400, 'This is not a PNG, JPEG or WebP picture, or it is too large.');
  const from = all().get(m.from) || null;
  const plan = { ...m, from, refs: [...(from ? [{}] : []), ...m.used], prompt: m.text, conn: { name: Object.hasOwn(SITES, b.site) ? SITES[b.site] : 'your own AI' }, model: '', own: true };
  const [made] = await store(plan, [pic], 0, m.id, { name: m.by });
  m.got++;
  try { if (hands?.has(m.id)) S.writeJson(path.join(HAND, m.id, 'order.json'), m); } catch (e) { console.error('thumbs', e.code || e.message); }
  const now = all().get(made.id);
  return { id: made.id, problem: loose.has(made.id) ? UNSAVED : now.file ? '' : UNCUT };
}

/* ---------- for agents ---------- */
// An agent never needs a key: without one, or when the person chose their own plan, it gets the order ready.
const byHand = () => wayOf() === 'plan' || !pickConn();
const tool = () => {
  ahead();
  const list = allSaved().slice(0, 40), own = byHand();
  if (!list.length && !own) return TOOL;
  const { change: last, count, ...first } = TOOL.input_schema.properties;
  return { ...TOOL, ...(own ? { description: PREPARES } : {}), input_schema: { ...TOOL.input_schema, properties: { ...first, ...(own ? {} : { count }), ...(!list.length ? {} : { references: { type: 'array', maxItems: MOST.refs, items: { type: 'string' }, description: `Pictures the user saved, sent along by their exact name. Use the ones that fit, usually one or two, ${own ? 'because the user drags each one into the chat by hand' : 'because each can cost a little more'}. "my game" keeps how the game really looks, "character" puts that one in the picture, "style" copies only light, colours and layout. Saved: ${list.map((r) => `"${r.name}" (${ROLES[r.role]}${r.note ? `, note: ${r.note}` : ''})`).join('; ')}.` } }), change: last } } };
};
// OpenRouter's prices have to be known before the question comes.
function ahead() { try { const c = pickConn(); if (c?.kind === 'openrouter') warm(c, modelOf(c)).catch(() => {}); } catch { /* no AI yet */ } }
const PREPARES = 'Gets a thumbnail (1920x1080) or an icon (512x512) for a Roblox game ready. It does not make the picture: the user makes it in ChatGPT, Gemini or Grok with the plan they already have, and brings it back to Hive. Hive writes the full text for that AI and puts the pictures that go along in a folder. It costs nothing here. Prepare one good idea rather than many, do not wait for the picture, and never say it is made.';
const TOOL = {
  name: 'make_thumbnail',
  description: 'Makes a thumbnail (1920x1080) or an icon (512x512) for a Roblox game with the picture AI the user connected. Every picture costs the user money, so the user is asked each time and sees the price. Make one good picture rather than many, and change an earlier one with "change" instead of starting over. The result is saved in Hive under Thumbnails. Nothing is uploaded to Roblox.',
  input_schema: {
    type: 'object',
    properties: {
      scene: { type: 'string', description: 'What happens in the picture, in plain words: who or what is in front and large, what it is doing, where, and which light and colours. Only things the game really has. When "change" is set: what should be different.' },
      kind: { type: 'string', enum: ['thumbnail', 'icon'], description: 'thumbnail is wide, icon is square. Usually thumbnail.' },
      title: { type: 'string', description: 'Words to draw in the picture, spelled exactly. Two or three words at most, or leave it out. No offers and no claims such as "free" or "best".' },
      look: { type: 'string', enum: Object.keys(LOOKS), description: 'The mood. Leave it out to follow the game.' },
      count: { type: 'integer', minimum: 1, maximum: MOST.count, description: 'How many versions. Each one is paid for. Usually 1.' },
      from_studio: { type: 'boolean', description: 'Send a picture of the open Studio place along, so the result looks like the real game. Set the camera to a good view first.' },
      place: { type: 'string', description: 'The name of the open place, when more than one is open.' },
      change: { type: 'string', description: 'The id of a picture made earlier, to change that one.' },
    },
    required: ['scene'],
  },
};
// What each question said, so the yes is for that AI, that model and that price, whatever is picked on the page meanwhile.
const agreed = new Map();
const same = (input) => JSON.stringify(input ?? {});
// The question the person sees. Never throws and never waits, so it can be asked at any moment.
function quote(input) {
  const b = input && typeof input === 'object' ? input : {};
  let kind = b.kind === 'icon' ? 'icon' : 'thumbnail';
  try {
    if (b.change) kind = itemOf(b.change).kind;
    if (byHand()) {
      lineFull();
      const along = namedRefs(b.references), sent = [...along.map((r) => `your reference "${r.name}" (${ROLES[r.role]})`), ...(b.from_studio ? ['a picture of the open Studio place'] : [])];
      fitsIn({ from: !!b.change }, sent.length + (b.change ? 1 : 0));
      agreed.set(same(input), { own: true, refs: along });
      return { label: b.change ? `Gets a change of ${kind === 'icon' ? 'an icon' : 'a thumbnail'} ready` : `Gets ${things(1, kind)} ready`, cost: 0, own: true, text: `you make it yourself in ChatGPT, Gemini or Grok, with your own plan. Nothing is sent and nothing is paid.${sent.length ? ` Goes along: ${sent.join(', ')}.` : ''}` };
    }
    const plan = planOf({ scene: b.scene, kind, count: b.count });
    const along = namedRefs(b.references), n = along.length + (b.from_studio ? 1 : 0) + (b.change ? 1 : 0);
    fitsIn({ ...plan, from: !!b.change }, n);
    const q = priceOf({ ...plan, refs: n });
    const sent = [...along.map((r) => `your reference "${r.name}" (${ROLES[r.role]})`), ...(b.from_studio ? ['a picture of the open Studio place'] : [])];
    agreed.set(same(input), { refs: along, conn: plan.conn.id, model: plan.model, quality: plan.quality, cost: q.cost });
    if (agreed.size > 100) agreed.delete(agreed.keys().next().value);
    const label = b.change ? `Changes ${kind === 'icon' ? 'an icon' : 'a thumbnail'}${plan.count > 1 ? `, ${plan.count} versions` : ''}` : `Makes ${things(plan.count, kind)}`;
    return { label, cost: q.cost, text: `${plan.conn.name} (${cardOf(plan.conn, plan.model)?.name || plan.model || 'no model picked'}), ${sum(q)}.${sent.length ? ` Sent along: ${sent.join(', ')}.` : ''}${fits(q.cost) ? '' : ' This passes the monthly limit you set.'}` };
  } catch (e) { return { label: `Makes ${things(1, kind)}`, cost: null, text: e instanceof S.Fail ? e.message : 'The price is not known.' }; }
}
async function ready(b, said, signal, who) {
  lineFull();
  let plan = wishOf(b);
  plan.refs = refsOf(said?.refs || namedRefs(b.references));
  if (b.change) plan = change(plan, String(b.change));
  wants(plan);
  if (b.from_studio) { const s = await shot(b.place, signal); plan.refs.push({ ...s.pic, role: 'game', note: '', name: s.place }); }
  if (signal?.aborted) throw halted(false);
  const m = prepare(plan, who), n = m.files.length;
  bus.changed();
  return { hand: m.id, images: [], text: `Ready, but not made. The user makes this picture themselves in ChatGPT, Gemini or Grok with their own plan. The text${n ? ` and ${n === 1 ? 'the picture' : `the ${n} pictures`} to drag along` : ''} are waiting in Hive on the Thumbnails page.\nTell the user in one or two sentences: open Thumbnails, press Show at the top, follow the steps and drop the finished picture there. Do not wait for it, do not call this again for the same picture, and do not say the picture exists.\nIts id is ${m.id}. Once the user says the picture is back, you can use that id with "change".` };
}
// who: { agent, name, chat }, for the count of what it cost. Called only after the person said yes.
async function run(input, signal, who) {
  const b = input && typeof input === 'object' ? input : {};
  const said = agreed.get(same(input));
  // The yes was for one way. Only a yes with a price may cost money.
  if (said ? said.own : byHand()) return ready(b, said, signal, who);
  let plan = planOf({ scene: b.scene, title: b.title, look: b.look, kind: b.kind, count: b.count, ...(said ? { conn: said.conn, model: said.model, quality: said.quality } : {}) });
  // The pictures of the question, also when a name points at another one by now.
  plan.refs = refsOf(said?.refs || namedRefs(b.references));
  if (b.change) plan = change(plan, String(b.change));
  check(plan); // before Studio is bothered
  if (b.from_studio) { const s = await shot(b.place, signal); plan.refs.push({ ...s.pic, role: 'game', note: '', name: s.place }); }
  await warm(plan.conn, plan.model).catch(() => {});
  check(plan);
  const now = priceOf({ ...plan, refs: plan.refs.length }).cost;
  if (said && said.cost !== null && (now === null || now > said.cost + 0.0001)) throw new S.Fail(409, 'The price is not the one you said yes to any more. Nothing was sent. Ask again.');
  const job = { id: crypto.randomBytes(6).toString('hex'), kind: plan.kind, count: plan.count, scene: plan.scene.slice(0, 120), from: plan.from?.id || '', since: Date.now(), state: 'live', text: '', items: [], by: who?.name || '', stop: new AbortController() };
  jobs.set(job.id, job);
  bus.changed();
  const both = signal ? AbortSignal.any([signal, job.stop.signal]) : job.stop.signal;
  try {
    const r = await work(plan, both, job.id, who);
    const list = r.made.map((m) => `- id ${m.id}${m.file ? `, saved as "${m.file}"` : ''}`).join('\n');
    const answer = {
      text: `Made ${things(r.made.length, plan.kind)}, ${r.cost === null ? 'price not known' : `about ${money(r.cost)}`}. ${r.made.length === 1 ? 'It is' : 'They are'} in Hive under Thumbnails:\n${list}${r.words ? '\n' + r.words : ''}\nLook at the result: check the letters, the hands and faces, and that it shows only what the game has. Nothing was uploaded.`,
      images: r.made.filter((m) => m.file && S.exists(back(m, 'small.jpg'))).map((m) => ({ mime: 'image/jpeg', data: fs.readFileSync(back(m, 'small.jpg')).toString('base64') })),
    };
    if (r.links.length || r.made.some((m) => loose.has(m.id))) Object.assign(job, { state: 'done', text: r.words, links: r.links, items: r.made.map((m) => m.id) });
    return answer;
  } catch (e) {
    // Whatever the person still has to do by hand stays on the Thumbnails page.
    if (e.extra?.links?.length) Object.assign(job, { state: 'failed', text: e.message, charged: e.extra.charged, links: e.extra.links });
    throw e;
  } finally { if (job.state === 'live') jobs.delete(job.id); bus.changed(); }
}

/* ---------- for the page ---------- */
const seen = ({ prompt, used, batch, ...m }) => ({ ...m, rev: m.rev + round, batch, ...(loose.has(m.id) ? { unsaved: true } : {}) });
const state = () => {
  const p = pref(), c = pickConn();
  return {
    ais: makers().map((x) => ({ id: x.id, name: x.name, kind: x.kind, tail: x.tail, use: x.use || 'both', problem: x.problem })),
    pick: { conn: c?.id || '', model: c ? modelOf(c) : '', modelName: c ? cardOf(c, modelOf(c))?.name || modelOf(c) : '', quality: p.quality, size: p.size, price: c ? p.prices[`${c.id} ${modelOf(c)}`] ?? null : null },
    way: wayOf(), hands: [...allHands().values()].filter((m) => !m.over).sort((a, b) => b.since - a.since).map(({ text, used, title, look, files, ...m }) => ({ ...m, files: files.map((f) => f.name) })),
    looks: Object.entries(LOOKS).map(([id, [name]]) => ({ id, name })), sizes: SIZES, folder: DIR, most: MOST.refs, refs: allSaved().map(({ file, ext, ...r }) => r),
    items: alive().sort((a, b) => b.made - a.made || a.id.localeCompare(b.id)).map(seen),
    jobs: [...jobs.values()].map(({ stop: _, ...j }) => j), ...(cuts.size ? { cuts: cuts.size } : {}), // cuts: pictures this page has to cut, not on Windows
  };
};
async function models(q) {
  const c = pickConn(q.conn);
  if (!c) throw new S.Fail(404, 'That AI is not connected any more.');
  const out = { conn: c.id, read: READ, models: [], levels: true, problem: '' };
  try {
    if (KNOWN[c.kind]) {
      // What the account has and Hive does not know yet, by its own name.
      const more = (c.pictures || []).map((id) => id.replace(/^models\//, '')).filter((id) => LIKE[c.kind].test(id) && !cardOf(c, id));
      out.models = [...KNOWN[c.kind].map(({ id, name, about }) => ({ id, name, about })), ...more.map((id) => ({ id, name: id, about: '' }))];
    }
    else if (c.kind === 'openrouter') out.models = (await catalogue(c)).models.map((m) => ({ id: m.id, name: String(m.name || m.id).slice(0, 120), about: '' }));
    else {
      out.levels = false;
      const d = await free(c, '/models');
      out.models = (Array.isArray(d) ? d : d.data || d.models || []).map((m) => String(m?.id || m?.name || '')).filter(Boolean).slice(0, 500).map((id) => ({ id, name: id, about: '' }));
    }
  } catch (e) { out.problem = e instanceof S.Fail ? e.message : 'The list of models did not come.'; }
  return out;
}
// Only numbers and names in the address, never what somebody wrote.
async function price(q) {
  const plan = planOf({ conn: q.conn, model: q.model, kind: q.kind, count: q.count, quality: q.quality });
  await warm(plan.conn, plan.model).catch(() => {});
  const n = Math.max(0, Math.min(MOST.refs + 1, Math.floor(Number(q.refs)) || 0));
  const p = priceOf({ ...plan, refs: n });
  // takes counts every picture of an order, also the one that is changed
  return { cost: p.cost, own: !!p.own, more: p.more || '', learns: plan.conn.kind === 'openai' && !!cardOf(plan.conn, plan.model), text: `${things(plan.count, plan.kind)}, ${sum(p)}`, room: fits(p.cost), takes: Math.min(MOST.refs + 1, takes(plan.conn, plan.model)) };
}
async function crop(b) {
  const m = { ...findOne(b.id), crop: cropOf(b) };
  if (!loose.has(m.id) && !S.exists(back(m, 'ai.' + m.ext))) throw new S.Fail(404, 'The full picture is gone, so it cannot be moved any more.');
  if (!(await fit([m]))[0]) throw new S.Fail(500, loose.has(m.id) ? 'The disk still does not take it. Make room, then try again. The picture is only in memory, so do not close Hive.' : system.kind() !== 'windows' ? 'Hive could not open this picture. Keep this window open and try again.' : `Windows could not open this ${m.ext === 'webp' ? 'WebP picture. Install "WebP Image Extensions" from the Microsoft Store, then try again.' : 'picture.'}`);
  settled();
  return seen(all().get(m.id));
}
function remove(b) {
  const m = findOne(b.id);
  if (loose.has(m.id)) { loose.delete(m.id); all().delete(m.id); settled(); return {}; }
  const file = m.file ? pngOf(m) : back(m, 'ai.' + m.ext), trash = S.trash(file, { kind: 'thumbnail', title: m.name, from: 'Thumbnails' });
  binRest(trash, m.file ? 'png' : 'ai', m.id, path.basename(file));
  all().delete(m.id);
  return { trash };
}
function reveal(b) {
  const file = b.hand ? path.join(HAND, handOf(b.hand).id, PICS) : b.id ? pngOf(findOne(b.id)) : DIR;
  if (b.hand && !S.isDir(file)) throw new S.Fail(404, 'The folder is gone. Get the picture ready again.');
  S.mkdir(DIR);
  system.reveal(file);
}
// Hands out a picture as a picture and nothing else. The type comes from its bytes, never from a name.
function picture(req, res, q) {
  const none = () => { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('No such picture'); };
  try {
    let pic, name = 'picture';
    if (q.ref) pic = picOf(String(q.ref));
    else if (q.hand) { const m = handOf(q.hand), f = m.files[Number(q.n)]; pic = f && sniff(fs.readFileSync(path.join(HAND, m.id, PICS, f.name))); }
    else {
      const m = findOne(q.id);
      name = m.name;
      const small = back(m, 'small.jpg');
      pic = sniff(q.size === 'ai' || !m.file ? original(m) : q.size === 'small' && S.exists(small) ? fs.readFileSync(small) : original(m, true));
    }
    if (!pic) return none();
    res.writeHead(200, {
      'Content-Type': pic.mime, 'Content-Length': pic.data.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Disposition': `${q.save ? 'attachment' : 'inline'}; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}.${pic.ext}"; filename*=UTF-8''${encodeURIComponent(name)}.${pic.ext}`,
    });
    return res.end(pic.data);
  } catch { return res.headersSent ? res.end() : none(); }
}

module.exports = {
  tool, quote, run, state, reload, busy: () => live().length > 0 || loose.size > 0, // a picture that is only in memory keeps the engine open
  routes: {
    GET: { '/api/thumbs/cuts': toCut, '/api/thumbs/models': models, '/api/thumbs/quote': price, '/api/thumbs/one': (q) => ({ ...findOne(q.id) }), '/api/thumbs/hand': (q) => ({ text: handOf(q.id).text }) },
    POST: { '/api/thumbs/cut': cutDone, '/api/thumbs/hand': hand, '/api/thumbs/hand/back': comeBack, '/api/thumbs/hand/drop': (b) => clearHand(handOf(b.id)), '/api/thumbs/make': make, '/api/thumbs/stop': stop, '/api/thumbs/forget': forget, '/api/thumbs/pick': setPick, '/api/thumbs/ref': takeRef, '/api/thumbs/studio': fromStudio, '/api/thumbs/game': fromGame, '/api/thumbs/ref/save': saveRef, '/api/thumbs/ref/delete': dropRef, '/api/thumbs/crop': crop,
      '/api/thumbs/keep': (b) => { const m = { ...findOne(b.id), kept: !!b.on }; if (loose.has(m.id)) { loose.get(m.id).m = m; all().set(m.id, m); } else keep(m); }, '/api/thumbs/delete': remove, '/api/thumbs/show': reveal },
  },
  stream: { '/api/thumbs/picture': picture },
  limits: { '/api/thumbs/cut': 40e6, '/api/thumbs/ref': 24e6, '/api/thumbs/hand/back': 56e6 },
  _: { sniff, rectOf, cropOf, promptOf, priceOf, privateAddress, tune, KNOWN, DIR, BACK, KEPT, HAND, PICS, chatText, roblox, gameOf, fromGame, takeRef, saveRef, allSaved, picOf },
};
