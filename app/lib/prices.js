'use strict';
/* Public prices, in US dollars for a million tokens, copied by hand from the pages below on the day in READ.
   A model that is not here has no price, and Hive then shows tokens only. It never guesses. */
const READ = '2026-12-29';
const SOURCES = {
  claude: 'https://platform.claude.com/docs/en/about-claude/pricing',
  openai: 'https://developers.openai.com/api/docs/pricing',
  gemini: 'https://aistudio.google.com/docs/pricing',
  grok: 'https://docs.grok.com/docs/models',
  openrouter: 'https://openrouter.ai/docs/use-cases/usage-accounting', // tells the cost of every answer itself
};

// [input, read from cache, written to cache, output]. over: from more input than this in one request, all of it costs `long`.
const claude = (i, hit, o, more) => ({ rates: [i, hit, i * 1.25, o], hour: i * 2, ...more }); // hour: writing to the cache that lasts an hour
const gpt = (i, hit, o) => ({ rates: [i, hit, i * 1.25, o], over: 272000, long: [i * 2, hit * 2, i * 2.5, o * 1.5] });
const old = (i, hit, o, long) => ({ rates: [i, hit, i, o], ...(long ? { over: 272000, long: [i * 2, hit * 2, i * 2, o * 1.5] } : {}) });
const flat = (i, hit, o) => ({ rates: [i, hit, i, o] });
const grok = (i, hit, o) => ({ rates: [i, hit, i, o], over: 199999, long: [i * 2, hit * 2, i * 2, o * 2] });

const TABLE = {
  claude: {
    'claude-fable-5-2': claude(8, 0.2, 40), 'claude-mythos-5-2': claude(8, 0.2, 40), 'claude-fable-5-1': claude(10, 0.25, 50), 'claude-mythos-5-1': claude(10, 0.25, 50), 'claude-fable-5': claude(10, 1, 50), 'claude-mythos-5': claude(10, 1, 50),
    'claude-opus-5-6': claude(4, 0.2, 20), 'claude-opus-5-5': claude(4, 0.2, 20), 'claude-opus-5': claude(5, 0.5, 25), 'claude-opus-4-8': claude(5, 0.5, 25), 'claude-opus-4-7': claude(5, 0.5, 25), 'claude-opus-4-6': claude(5, 0.5, 25), 'claude-opus-4-5': claude(5, 0.5, 25),
    'claude-sonnet-5-6': claude(2, 0.1, 10), 'claude-sonnet-5-5': claude(2, 0.1, 10), 'claude-sonnet-5': claude(2, 0.2, 10), 'claude-sonnet-4-6': claude(3, 0.3, 15),
    'claude-haiku-5-5': claude(0.1, 0.01, 0.5, { over: 100000, long: [0.5, 0.05, 0.625, 2.5], longHour: 1 }), 'claude-haiku-4-5': claude(1, 0.1, 5),
  },
  openai: {
    'gpt-6.3-astra': gpt(8, 0.4, 40), 'gpt-6.2-astra': gpt(8, 0.4, 40), 'gpt-6-astra': gpt(10, 1, 50), 'gpt-6.2-sol': gpt(2, 0.1, 10), 'gpt-6.1-sol': gpt(2, 0.1, 10), 'gpt-6-sol': gpt(2, 0.2, 10), 'gpt-6.1-terra': gpt(1, 0.05, 5), 'gpt-6-luna': gpt(0.1, 0.01, 0.5),
    'gpt-5.6-sol': gpt(5, 0.5, 30), 'gpt-5.6-terra': gpt(2, 0.2, 12), 'gpt-5.6-luna': gpt(0.2, 0.02, 1.2), 'gpt-5.5': old(5, 0.5, 30, true), 'gpt-5.4': old(2.5, 0.25, 15, true),
    'gpt-5.4-mini': old(0.75, 0.075, 4.5), 'gpt-5.4-nano': old(0.2, 0.02, 1.25), 'gpt-5.3-codex': old(1.75, 0.175, 14), 'gpt-5.2': old(1.75, 0.175, 14), 'gpt-5.1': old(1.25, 0.125, 10),
    'gpt-4.1': old(2, 0.5, 8), 'gpt-4.1-mini': old(0.4, 0.1, 1.6), 'gpt-4o': old(2.5, 1.25, 10), 'gpt-4o-mini': old(0.15, 0.075, 0.6),
  },
  gemini: {
    'gemini-4-carbon': flat(4, 0.2, 20), 'gemini-4-neon': flat(3, 0.15, 15), 'gemini-helium': flat(1.5, 0.075, 7.5), 'gemini-4-hydrogen': flat(1.5, 0.075, 7.5),
    // Half price until the end of 2026, says Google's page.
    'gemini-3.8-flash': { ...flat(0.75, 0.075, 3.75), from: '2027-01-01', then: flat(1.5, 0.15, 7.5) }, 'gemini-3.6-flash': { ...flat(0.75, 0.075, 3.75), from: '2027-01-01', then: flat(1.5, 0.15, 7.5) },
    'gemini-3.5-flash-lite': flat(0.3, 0.03, 2.5), 'gemini-3.1-pro-preview': { ...flat(2, 0.2, 12), over: 200000, long: [4, 0.4, 4, 18] }, 'gemini-3.1-flash-lite': flat(0.25, 0.025, 1.5), 'gemini-3-flash-preview': flat(0.5, 0.05, 3), 'gemini-2.5-flash-lite': flat(0.1, 0.01, 0.4),
  },
  grok: { 'grok-4.7': grok(2, 0.5, 6), 'grok-4.6': grok(2, 0.5, 6), 'grok-4.5': grok(2, 0.3, 6), 'grok-4.3': grok(1.25, 0.2, 2.5) },
};

// The same model under the name with a date in it.
const plain = (id) => String(id || '').toLowerCase().replace(/^models\//, '').replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '');
function find(conn, model, day = new Date().toISOString().slice(0, 10)) {
  const own = conn?.info?.[model]?.price; // OpenRouter's list of models has them
  if (Array.isArray(own) && own.length === 4) return { rates: own };
  const p = Object.hasOwn(TABLE, conn?.kind) && Object.hasOwn(TABLE[conn.kind], plain(model)) ? TABLE[conn.kind][plain(model)] : null;
  return p?.from && day >= p.from ? p.then : p;
}

// What one request cost, or null when nobody knows. u: { in, cached, wrote, hour, out, cost }. in counts everything that was read, hour is the part of wrote that lasts an hour.
const inPlan = (conn) => /-plan$/.test(conn?.kind || ''); // the person's own plan: it uses up the plan, never money
function costOf(conn, model, u) {
  if (conn?.kind === 'ollama' || inPlan(conn)) return 0;
  if (Number.isFinite(u.cost)) return u.cost; // the service said it
  const p = find(conn, model);
  if (!p) return null;
  const long = p.over && u.in > p.over;
  const [i, hit, write, o] = long ? p.long : p.rates;
  const hour = Math.min(u.hour || 0, u.wrote || 0), cached = u.cached || 0, wrote = (u.wrote || 0) - hour;
  return (Math.max(0, u.in - cached - wrote - hour) * i + cached * hit + wrote * write + hour * ((long ? p.longHour : p.hour) || write) + u.out * o) / 1e6;
}

// A smaller model of the same service, for the saving mode. Only one that is on the list, and that costs less for certain.
const SMALLER = {
  claude: [[/^claude-(fable|mythos|opus)-/, /^claude-sonnet-\d+(-\d{1,2})?$/]],
  openai: [[/^gpt-[\d.]+-astra$/, /^gpt-[\d.]+-sol$/], [/^gpt-[\d.]+-sol$/, /^gpt-[\d.]+-terra$/]],
  gemini: [[/^gemini-[\d.]+-carbon$/, /^gemini-[\d.]+-neon$/], [/^gemini-[\d.]+-neon$/, /^gemini-[\d.]+-hydrogen$/], [/^gemini-[\d.]+-pro/, /^gemini-[\d.]+-flash$/]],
  openrouter: [[/^anthropic\/claude-(fable|mythos|opus)-/, /^anthropic\/claude-sonnet-[\d.]+$/], [/^openai\/gpt-[\d.]+-astra$/, /^openai\/gpt-[\d.]+-sol$/]],
};
function smaller(conn, model) {
  if (conn.kind === 'claude-plan') return /opus|fable|mythos/i.test(model) ? 'sonnet' : ''; // a plan lasts longer with it
  const cost = (m) => { const p = find(conn, m); return p ? p.rates[0] + p.rates[3] : null; };
  const now = cost(model);
  const [, to] = (SMALLER[conn.kind] || []).find(([from]) => from.test(plain(model))) || [];
  if (!to || now === null) return '';
  return (conn.models || []).filter((m) => to.test(plain(m)) && cost(m) !== null && cost(m) < now).sort((a, b) => plain(b).localeCompare(plain(a), 'en', { numeric: true }))[0] || '';
}

module.exports = { READ, SOURCES, TABLE, find, costOf, smaller, inPlan };
