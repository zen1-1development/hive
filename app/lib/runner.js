'use strict';
/* Runs one agent for one message in Claude Code or in Grok, on the plan the person signed in with there. The program thinks, Hive gives it the tools (lib/bridge.js).
     run({ kind, model, effort, system, tools, call, prompt, signal, onText, onSaid, onUse, onLimits, onModels }) -> { text }
   onText(piece): words as they come. onSaid(text): one whole answer of the AI, before it uses tools or stops. onUse({ in, cached, wrote, out }): what one request read and wrote.
   Money: the program gets no key (plans.env), nothing starts without a plan (plans.ready), and a run ends at once when the program says it uses a key or anything past the plan. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./store');
const P = require('./providers');
const plans = require('./plans');
const bridge = require('./bridge');
const E = require('./effort');

const { Trouble } = P;
const RUNS = path.join(S.DATA, 'plan-runs');
const tune = { silent: 10 * 60000, leave: 5000, calm: 400, line: 80e6 };
// What a run that was cut off left behind. Its token is worth nothing any more.
try { fs.rmSync(RUNS, { recursive: true, force: true }); } catch { /* still in use */ }

/* Both programs know signs that do something in a message: an at-sign with a path puts that file into it, and a slash at the start is a command. Text of a game script or of
   another agent must never do that, and the words of a person mean what they say. So the at-sign goes along as its wide twin, which no program knows, also when a switch for it is missing. */
const AT = '\uFF20';
const tame = (text) => { const t = String(text).replace(/@/g, AT); return /^\s*[/!#]/.test(t) ? `The message:\n\n${t}` : t; };
const TWIN = `The sign ${AT} in this text and in messages stands for the ordinary at-sign. When you write one yourself, also in code, write the ordinary one.`;
const DAY = String(24 * 3600e3);

// One JSON message a line. Lines that are something else are skipped: a program may print a hint.
function lines(stream, take, broke) {
  let left = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    left += d;
    if (left.length > tune.line) { left = ''; broke(); return; }
    for (let at; (at = left.indexOf('\n')) >= 0;) {
      const l = left.slice(0, at).trim(); left = left.slice(at + 1);
      if (l[0] !== '{') continue;
      let m; try { m = JSON.parse(l); } catch { continue; }
      try { take(m); } catch (e) { console.error('plan program', e); broke(); return; }
    }
  });
}

// What both have in common: a folder for this run, the bridge, one child, an end that comes exactly once, and nothing left over.
async function run(o) {
  // Asking the program who is signed in can take long. A stop does not wait for it.
  const app = await new Promise((ok, no) => {
    const off = () => no(P.stopped());
    if (o.signal.aborted) { off(); return; }
    o.signal.addEventListener('abort', off, { once: true });
    plans.ready(o.kind).then(ok, no).finally(() => o.signal.removeEventListener('abort', off));
  });
  const name = plans.APPS[o.kind].name, dir = path.join(RUNS, crypto.randomBytes(6).toString('hex'));
  S.mkdir(dir);
  let quiet = null, busy = 0, child = null, done, failed, err = '', live = true;
  // After the end nothing is told any more, though the program may need a moment to be gone. What goes wrong in here ends this run, never the whole of Hive.
  const on = (fn) => (...a) => { if (live) try { fn?.(...a); } catch (e) { live = false; failed(e); } };
  const result = new Promise((ok, no) => { done = ok; failed = no; });
  result.catch(() => {});
  const wake = () => { clearTimeout(quiet); if (!busy) quiet = setTimeout(() => failed(new Trouble('down', `${name} stopped answering. Try again in a minute.`)), tune.silent); };
  const halt = () => failed(P.stopped());
  const link = await bridge.open({ tools: o.tools, call: async (tool, input) => { busy++; clearTimeout(quiet); try { return await o.call(tool, input); } finally { busy--; wake(); } } });
  try {
    o.signal.addEventListener('abort', halt, { once: true });
    if (o.signal.aborted) throw P.stopped();
    wake();
    const begin = (args, env) => {
      child = plans.start(app, args, env);
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      child.on('error', () => failed(new Trouble('down', `${name} did not start. Open it once yourself, then try again.`, { fix: 'connect' })));
      return child;
    };
    // Not waited for: a stop must not have to wait for an answer of the program.
    Promise.resolve((o.kind === 'claude-plan' ? claude : grok)({ ...o, effort: E.fit({ kind: o.kind }, o.model, o.effort), prompt: tame(o.prompt), system: `${o.system.replace(/@/g, AT)}\n\n${TWIN}`, onText: on(o.onText), onSaid: on(o.onSaid), onUse: on(o.onUse), onLimits: on(o.onLimits), onModels: on(o.onModels), dir, link, done, failed, wake, begin, errors: () => err })).catch(failed);
    return await result;
  } finally {
    live = false;
    o.signal.removeEventListener('abort', halt);
    link.close(); // from here on no tool can be used, whatever the program still does
    busy = Infinity;
    clearTimeout(quiet);
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      let t;
      const gone = new Promise((ok) => { child.once('exit', ok); t = setTimeout(ok, tune.leave); });
      plans.kill(child);
      await gone;
      clearTimeout(t);
    }
    fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
  }
}

/* ---------- Claude Code ---------- */
const OURS = `mcp__${bridge.NAME}__`;
// Its own words about what went wrong are never shown: they talk about its own commands. The kind of error is.
function claudeTrouble(kind, code, text) {
  const t = String(text || '');
  if (/hit your (opus|sonnet|fable|haiku) limit/i.test(t)) return new Trouble('credit', 'Your Claude Code plan has reached its limit for this model. Pick another model for this agent, or wait.', { fix: 'connect' });
  if (code === 'billing_error' || code === 'account_on_hold' || /usage credits|credit balance|spend limit/i.test(t)) { plans.reached(kind, true); return plans.used(kind, { over: true }); }
  if (code === 'rate_limit' || /hit your .{0,40}limit|usage limit reached/i.test(t)) { plans.reached(kind); return plans.used(kind); }
  if (/^(authentication_failed|oauth_org_not_allowed|cloud_credential_error)$/.test(code) || /not logged in|\/login|oauth|sign in again/i.test(t)) { plans.lost(kind); return new Trouble('key', 'Your sign-in to Claude Code has ended. Sign in again on the AIs page.', { fix: 'connect' }); }
  if (code === 'model_not_found') return new Trouble('model', 'Your Claude plan does not have this model. Pick another one for this agent.', { fix: 'connect' });
  if (code === 'overloaded' || code === 'server_error') return new Trouble('down', 'Claude is busy or has a problem right now. Try again in a minute.');
  if (/prompt is too long/i.test(t)) return new Trouble('long', 'This chat is too long for Claude Code. Start a new chat and say where you left off.', { fix: 'new' });
  return new Trouble('bad', 'Claude Code could not finish the answer. Try again. If it stays this way, update it with "claude update".');
}
function claude(o) {
  const system = path.join(o.dir, 'system.txt'), mcp = path.join(o.dir, 'mcp.json');
  // In files, not on the command line: every program on this PC can read command lines, and Windows cuts long ones off.
  S.write(system, `${o.system}\n\nHere the names of your tools begin with ${OURS}, so script_read is ${OURS}script_read.`);
  S.write(mcp, JSON.stringify({ mcpServers: { [bridge.NAME]: { type: 'http', url: o.link.url, headers: { Authorization: `Bearer ${o.link.token}` }, timeout: Number(DAY), alwaysLoad: true } } }));
  const child = o.begin([
    '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence',
    '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', mcp, '--allowedTools', OURS.slice(0, -2), '--permission-mode', 'dontAsk',
    '--disable-slash-commands', '--no-chrome', '--system-prompt-file', system, '--model', o.model, ...(o.effort ? ['--effort', o.effort] : []),
  ], {
    ...plans.QUIET[o.kind], MCP_TIMEOUT: '30000', MCP_TOOL_TIMEOUT: DAY, CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '0', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', ENABLE_TOOL_SEARCH: 'false', MAX_MCP_OUTPUT_TOKENS: '100000',
    // Both can cost extra on top of a plan.
    CLAUDE_CODE_DISABLE_1M_CONTEXT: '1', CLAUDE_CODE_DISABLE_FAST_MODE: '1',
  });
  let begun = false, over = false, text = '', last = '', use = null, code = '';
  // One request of the AI is over: its words and what it used.
  const close = () => {
    if (use) o.onUse(use);
    if (text.trim()) { last = text; o.onSaid(text); }
    use = null; text = '';
  };
  const stop = (e) => { if (over) return; close(); over = true; plans.kill(child); o.failed(e); };
  const heard = (e) => {
    if (e.type === 'message_start') {
      close();
      const u = e.message?.usage || {}, cached = u.cache_read_input_tokens || 0, wrote = u.cache_creation_input_tokens || 0;
      use = { in: (u.input_tokens || 0) + cached + wrote, cached, wrote, out: u.output_tokens || 0 };
    } else if (e.type === 'content_block_start' && text && e.content_block?.type === 'text') { text += '\n\n'; o.onText('\n\n'); }
    else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && typeof e.delta.text === 'string') { text += e.delta.text; o.onText(e.delta.text); }
    else if (e.type === 'message_delta' && use && Number.isFinite(e.usage?.output_tokens)) use.out = e.usage.output_tokens;
    else if (e.type === 'message_stop') close();
  };
  const take = (m) => {
    if (over) return;
    o.wake();
    if (m.type === 'system' && m.subtype === 'init') {
      // The guard for money: with a plan there is no key of any kind.
      if (m.apiKeySource !== 'none') { plans.lost(o.kind); stop(new Trouble('key', 'Claude Code wanted to use an API key, which costs money, instead of your plan. So Hive stopped it. Sign in to Claude Code with your plan on the AIs page.', { fix: 'connect' })); return; }
      if (!Array.isArray(m.tools) || m.tools.some((t) => !String(t).startsWith(OURS))) { stop(new Trouble('bad', 'This version of Claude Code brings tools of its own that Hive could not turn off. So Hive stopped it. Update Hive, then try again.')); return; }
      if (o.tools.length && !m.tools.length) { stop(new Trouble('bad', 'Claude Code could not reach the tools of Hive. Try again. If it stays this way, an antivirus or firewall may block it on this PC.')); return; }
      begun = true;
    } else if (m.type === 'rate_limit_event' && m.rate_limit_info && typeof m.rate_limit_info === 'object') {
      const r = plans.heard(o.kind, m.rate_limit_info);
      o.onLimits?.(r.limits);
      // Past the plan already, or used up while this account would go on and pay: the next request could cost money.
      if (r.over || (r.full && r.spend)) stop(plans.used(o.kind, { over: true }));
      else if (r.extra) stop(new Trouble('credit', 'This model is not part of your Claude plan and would cost extra, so Hive stopped. Pick another model for this agent.', { fix: 'connect' }));
    } else if (m.type === 'system' && m.subtype === 'api_retry') {
      if (/^(billing_error|authentication_failed|oauth_org_not_allowed)$/.test(m.error)) stop(claudeTrouble(o.kind, m.error, ''));
    } else if (m.type === 'assistant' && typeof m.error === 'string') code = m.error;
    else if (m.type === 'result') {
      close();
      over = true;
      const said = typeof m.result === 'string' ? m.result : '';
      if (m.is_error || (m.subtype && m.subtype !== 'success') || !begun) { o.failed(claudeTrouble(o.kind, code, said || (Array.isArray(m.errors) ? m.errors.join(' ') : ''))); return; }
      if (!last && said.trim()) { o.onText(said); o.onSaid(said); }
      o.done({ text: said || last });
    } else if (m.type === 'stream_event' && !m.parent_tool_use_id) {
      // Words before it said how it is signed in: Hive cannot know who pays for them.
      if (!begun) stop(new Trouble('bad', 'Claude Code answered in a way Hive does not know, so Hive stopped it. Update both, then try again.'));
      else heard(m.event || {});
    }
  };
  lines(child.stdout, take, () => stop(new Trouble('bad', 'Claude Code sent something Hive could not read. Try again, or ask for a smaller part.')));
  child.on('close', () => {
    if (over) return;
    close();
    over = true;
    const err = o.errors();
    o.failed(/unknown option|unknown argument/i.test(err) ? new Trouble('bad', 'Your Claude Code is too old for Hive. Update it with "claude update", then try again.') : claudeTrouble(o.kind, code, err));
  });
  child.stdin.end(o.prompt);
}

/* ---------- Grok, over the Agent Client Protocol (`grok agent stdio`) ----------
   Made after the guides in https://github.com/xai-org/grok-build and https://docs.grok.com, read on 30 December 2026. Not yet tried with the real program. */
function acp(child, { onUpdate, onAsk } = {}) {
  let id = 0; const waiting = new Map();
  const write = (m) => { if (child.stdin.writable) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'); };
  const end = () => { for (const w of waiting.values()) w.no(new Error('gone')); waiting.clear(); };
  child.on('error', end);
  child.on('close', end);
  lines(child.stdout, (m) => {
    if (m.method === 'session/update') { onUpdate?.(m.params?.update || {}); return; }
    if (m.method) { if (m.id !== undefined) write(m.method === 'session/request_permission' && onAsk ? { id: m.id, result: { outcome: onAsk(m.params || {}) } } : { id: m.id, error: { code: -32601, message: 'Not supported' } }); return; }
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.no(Object.assign(new Error('refused'), { said: `${m.error.message || ''} ${JSON.stringify(m.error.data ?? '').slice(0, 500)}` })); else w.ok(m.result || {});
  }, end);
  return { tell: (method, params) => write({ method, params }), ask: (method, params) => new Promise((ok, no) => { waiting.set(++id, { ok, no }); write({ id, method, params }); }) };
}
const HELLO = { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'hive', version: '1' } };
const saved = (hello) => Array.isArray(hello.authMethods) && hello.authMethods.some((a) => a?.id === 'cached_token'); // somebody signed in with "grok login"
// Whether somebody is signed in. No message is sent to an AI for this.
async function grokWho(app) {
  const child = plans.start(app, ['--no-auto-update', 'agent', '--no-leader', 'stdio'], plans.QUIET['grok-plan']);
  child.stderr.resume();
  let t;
  try {
    const hello = await Promise.race([acp(child).ask('initialize', HELLO), new Promise((_ok, no) => { t = setTimeout(() => no(new Error('late')), plans.tune.wait); })]);
    return { state: saved(hello) ? 'ready' : 'signedout', plan: '', problem: '' };
  } catch { return { state: 'signedout', plan: '', problem: 'Grok did not say whether you are signed in. Update it, then try again.' }; }
  finally { clearTimeout(t); plans.kill(child); }
}
function grokTrouble(kind, e) {
  const t = String(e?.said || '');
  if (/limit|quota|credit|\b429\b|\b402\b|subscription/i.test(t)) { plans.reached(kind); return plans.used(kind); }
  if (/auth|log.?in|sign.?in|\b401\b|\b403\b/i.test(t)) { plans.lost(kind); return new Trouble('key', 'Your sign-in to Grok has ended. Sign in again on the AIs page.', { fix: 'connect' }); }
  if (/model/i.test(t)) return new Trouble('model', 'Your Grok plan does not have this model. Pick another one for this agent.', { fix: 'connect' });
  return new Trouble('bad', 'Grok could not finish the answer. Try again. If it stays this way, update it.');
}
const HERE = `${bridge.NAME}__`;
const NATIVE = /^(execute|edit|delete|move|read|fetch)$/; // what Grok's own tools do with the PC or the web
// Ours is only what goes to a tool of Hive by its name. The title is no proof: Grok can write any words there, such as a command.
const mine = (c) => !NATIVE.test(c?.kind) && typeof c?.rawInput?.tool_name === 'string' && /^hive__\w+$/.test(c.rawInput.tool_name);
const finds = (c) => !NATIVE.test(c?.kind) && c?.rawInput?.tool_name === undefined && c?.title === 'search_tool'; // looks up what tools there are, and does nothing
async function grok(o) {
  // A profile with only the two tools that reach Hive's. So no shell, no files, no web.
  const profile = path.join(o.dir, 'hive.md');
  S.write(profile, '---\nname: hive\ndescription: An agent of Hive\ntools: search_tool, use_tool\n---\n\nYou work for Hive.\n');
  const child = o.begin(['--no-auto-update', 'agent', '--no-leader', '--agent-profile', profile, ...(o.model && o.model !== 'default' ? ['--model', o.model] : []), 'stdio'], plans.QUIET[o.kind]);
  let text = '', last = '', over = false, at = 0;
  const close = () => { if (text.trim()) { last = text; o.onSaid(text); } text = ''; };
  const stop = (e) => { if (over) return; close(); over = true; plans.kill(child); o.failed(e); };
  const link = acp(child, {
    onUpdate: (u) => {
      if (over) return;
      o.wake(); at = Date.now();
      if (u.sessionUpdate === 'agent_message_chunk' && typeof u.content?.text === 'string') { text += u.content.text; o.onText(u.content.text); }
      else if (/^tool_call/.test(u.sessionUpdate)) {
        const first = u.sessionUpdate === 'tool_call';
        if (first) close();
        // A later word about a call may leave out what was said before, but it must not turn into something else.
        if (first ? !mine(u) && !finds(u) : NATIVE.test(u.kind) || (u.rawInput?.tool_name !== undefined && !mine(u))) stop(new Trouble('bad', 'Grok wanted to use a tool of its own on this PC, which Hive does not allow. So Hive stopped it.'));
      }
    },
    // Hive asks the person itself, inside each tool. Everything that is not Hive's gets a no.
    onAsk: ({ toolCall, options }) => { const want = mine(toolCall) ? 'allow_once' : 'reject_once', pick = Array.isArray(options) && options.find((x) => x?.kind === want); return pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' }; },
  });
  try {
    const hello = await link.ask('initialize', HELLO);
    if (!saved(hello)) { plans.lost(o.kind); stop(new Trouble('key', 'Sign in to Grok with your plan first, on the AIs page.', { fix: 'connect' })); return; }
    if (hello.agentCapabilities?.mcpCapabilities?.http === false) { stop(new Trouble('bad', 'This version of Grok cannot use the tools of Hive. Update it, then try again.')); return; }
    await link.ask('authenticate', { methodId: 'cached_token', _meta: { headless: true } }); // never xai.api_key, which would cost money
    const s = await link.ask('session/new', { cwd: plans.room(), mcpServers: [{ type: 'http', name: bridge.NAME, url: o.link.url, headers: [{ name: 'Authorization', value: `Bearer ${o.link.token}` }] }],
      _meta: { systemPromptOverride: `${o.system}\n\nYour tools are on the server "${bridge.NAME}". Find them with search_tool and use them with use_tool. Their names begin with ${HERE} there, so script_read is ${HERE}script_read.` } });
    const names = (Array.isArray(s.configOptions) && s.configOptions.find((c) => (c?.id || c?.configId) === 'model')?.options) || s.models?.availableModels || [];
    const can = Array.isArray(s.configOptions) && s.configOptions.find((c) => (c?.id || c?.configId) === 'reasoning_effort')?.options;
    if (Array.isArray(names) && names.length) o.onModels?.(names.map((x) => x?.value || x?.modelId || '').filter((x) => typeof x === 'string' && /^[\w./:-]{1,80}$/.test(x)), Array.isArray(can) ? E.LEVELS.filter((l) => can.some((x) => x?.value === l)) : undefined);
    if (o.effort) await link.ask('session/set_config_option', { sessionId: s.sessionId, configId: 'reasoning_effort', value: { value: o.effort === 'max' ? 'xhigh' : o.effort } }).catch(() => {}); // not every model has it
    if (over) return;
    at = Date.now();
    const r = await link.ask('session/prompt', { sessionId: s.sessionId, prompt: [{ type: 'text', text: o.prompt }] });
    while (!over && Date.now() - at < tune.calm) await new Promise((ok) => setTimeout(ok, 50)); // the last words can come a moment after the end
    if (over) return;
    close();
    over = true;
    const u = r._meta?.usage || r.usage || {}, n = (...k) => Number(k.map((x) => u[x]).find((x) => Number.isFinite(x))) || 0;
    o.onUse({ in: n('inputTokens', 'input_tokens'), cached: n('cacheReadInputTokens', 'cachedReadTokens', 'cache_read_input_tokens'), wrote: 0, out: n('outputTokens', 'output_tokens') });
    // Its guide says that a price comes only with requests that were paid with a key.
    if ([r._meta, u].some((x) => ['total_cost_usd', 'costUsdTicks', 'total_cost_usd_ticks'].some((k) => Number(x?.[k]) > 0))) { plans.lost(o.kind); o.failed(new Trouble('key', 'Grok used a key that costs money instead of your plan, so Hive stopped. Look for "api_key" or "env_key" in Grok\'s own config.toml and take it out.', { fix: 'connect' })); return; }
    if (r.stopReason === 'refusal') { o.failed(new Trouble('refused', 'Grok did not want to answer this. Say it in another way.')); return; }
    o.done({ text: last });
  } catch (e) { stop(grokTrouble(o.kind, e)); }
}

module.exports = { run, grokWho, tune };
