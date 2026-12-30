'use strict';
/* "Always allow": the person lets the agents work in one game without a question before every change.
   Only the page can switch it on, with POST /api/allow for a game or POST /api/chat/options for one chat. No text of an agent, a script or a note is ever asked.
   What this file does not know gets a question, as before. chat.js looks here again right before each change is sent. */
const S = require('./store');
const settings = require('./settings');
const projects = require('./projects');

const games = () => new Set(settings.get().projects.map((p) => S.hash(p.path)));
// The switch belongs to the place that was linked when it was turned on. Another place, or none, and it is off, also when the first one is linked again later (projects.js counts the changes).
const linkOf = (game) => { const p = game && settings.get().projects.find((x) => S.hash(x.path) === game); return p?.place ? `${p.linked || 0} ${p.place.placeId || `name ${p.place.name}`}` : ''; };
const of = (game) => { const v = !!game && games().has(game) && settings.get().allow?.[game]; return v && v.on === true && v.place === linkOf(game) ? { on: true, code: v.code === true } : null; };
const on = (game) => !!of(game);
const code = (game) => !!of(game)?.code; // code may run without a question too. A switch of its own, and off until the person turns it on
let told = () => {};
function set({ game, on: want, code: also }) {
  if (typeof game !== 'string' || !games().has(game)) throw new S.Fail(404, 'That game is not in Hive any more.');
  if (typeof want !== 'boolean' || (also !== undefined && typeof also !== 'boolean')) throw new S.Fail(400, 'Choose on or off.');
  const had = code(game), next = Object.fromEntries([...games()].filter((g) => on(g) && g !== game).map((g) => [g, settings.get().allow[g]]));
  if (want) next[game] = { on: true, code: also ?? had, place: linkOf(game) };
  settings.get().allow = next;
  settings.save();
  told();
  return { allow: state() };
}
const state = () => Object.fromEntries([...games()].filter(on).map((g) => [g, of(g)]));

/* The changes that may happen without a question, by their exact names. Not here, so always asked: what opens, closes, saves or publishes a place, brings in or uploads an asset
   (an asset can have scripts in it, and generate_avatar uploads one), makes code by itself and runs it (generate_scene, generate_procedural_model), opens a plugin, and every tool that Studio gets later. */
const KNOWN = new Set(['multi_edit', 'execute_luau', 'start_stop_play', 'character_navigation', 'user_keyboard_input', 'user_mouse_input', 'video_capture', 'generate_mesh', 'generate_texture', 'generate_material', 'segment_mesh']);
/* Code can do everything Studio can. So it has its own switch, and also with that one on it only runs without a question when every service in it is one of these and none of the words below is in it.
   This reads the text and nothing more: code that hides on purpose what it does can get past it, though the usual ways of hiding are looked for. That is why the switch is off at first. */
const SERVICES = new Set(['Workspace', 'ReplicatedStorage', 'ReplicatedFirst', 'ServerScriptService', 'ServerStorage', 'StarterGui', 'StarterPlayer', 'StarterPack', 'Lighting', 'SoundService', 'Players', 'Teams', 'RunService', 'TweenService',
  'CollectionService', 'Debris', 'TextService', 'TextChatService', 'Chat', 'PhysicsService', 'PathfindingService', 'MaterialService', 'LocalizationService', 'ProximityPromptService', 'UserInputService', 'ContextActionService', 'GuiService',
  'Selection', 'ChangeHistoryService', 'LogService', 'Stats', 'HttpService']);
const OUT = 'purchase|robux|publish|upload|savePlace|createPlace|createAsset|assetService|insertService|loadAsset|loadLocalAsset|getObjects|openCloud|requestAsync|requestInternal|postAsync|httpGet|httpPost|httpEnabled|banAsync|loadstring|getfenv|setfenv|avatarEditor|removeAsync|removeVersion|deleteDataStore';
const WORDS = new RegExp(`${OUT}|marketplace|dataStore|memoryStore|messagingService|teleportService|teleportAsync|teleportToPlace|teleportParty|badgeService|awardBadge|groupService|getAsync|saveTo|saveSelected|pluginGuiService|pluginManager|createPlugin|coreGui|studioService|serializationService`, 'i');
// A script of a game may use far more: it keeps what players saved and sends them to other places. What it may not bring in unasked is what costs, publishes, talks to the web, loads code by its id, or wipes what was saved.
const SCRIPT = new RegExp(`${OUT}|marketplace`, 'i');
const ROOM = 8000; // characters of one call that are read
/* What stands between the brackets of every call with that name, split at the commas that belong to it: tostring(a, b) inside is one piece. null when a call has no end in sight. */
function calls(t, name) {
  const out = [];
  let work = 0;
  for (const m of t.matchAll(new RegExp(`\\b${name}\\s{0,40}\\(`, 'gi'))) {
    const parts = [''], end = Math.min(t.length, m.index + m[0].length + ROOM);
    let deep = 0, i = m.index + m[0].length;
    for (; i < end; i++) {
      const ch = t[i], rem = ch === '-' && t[i + 1] === '-', long = rem || ch === '[' ? /^\[(=*)\[/.exec(t.slice(rem ? i + 2 : i, i + 60)) : null;
      if (rem || long) { // a remark, or a text in long brackets
        const close = long ? `]${long[1]}]` : '\n', to = t.indexOf(close, i + 2), from = i;
        i = to < 0 ? end : to + close.length - 1;
        if (!rem) parts[parts.length - 1] += t.slice(from, i + 1);
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { const from = i; for (i++; i < end && t[i] !== ch && (t[i] !== '\n' || ch === '`'); i++) if (t[i] === '\\') i++; parts[parts.length - 1] += t.slice(from, i + 1); continue; }
      if (/[([{]/.test(ch)) deep++;
      else if (/[)\]}]/.test(ch) && --deep < 0) break;
      if (ch === ',' && !deep) parts.push(''); else parts[parts.length - 1] += ch;
    }
    if (i >= end || (work += i - m.index) > 1e6) return null;
    out.push(parts.map((p) => p.trim()));
  }
  return out;
}
const NOTHING = /^\(*\s*(?:nil|\{\s*\})\s*\)*$/;
// Saved data that is written over with nothing. "return nil" next to a return of something only means: leave it as it is.
function wipes(t) {
  const set = calls(t, 'setAsync'), update = calls(t, 'updateAsync');
  if (!set || !update) return true;
  return set.some((a) => a.length < 2 || NOTHING.test(a[1])) || update.some((a) => {
    const f = a.slice(1).join(','), back = [...f.matchAll(/\breturn\b\s{0,40}([^\s;]{0,3}\s{0,40}\S?)/g)].map((m) => m[1]);
    return /\bfunction\b/.test(f) && (back.some((b) => /^\{\s*\}/.test(b)) || back.every((b) => !b || /^(?:nil\b|end\b|else|\)|;)/.test(b)));
  });
}
const HIDES = /string\s*\.\s*(?:char|reverse)|:\s*(?:reverse|char)\s*\(|utf8\s*\.\s*char|\[\s*(?:table\s*\.\s*concat|string\s*\.)|\bgame\s*\[|\brequire\s{0,40}\(?\s{0,40}(?:\d|tonumber)/i;
const SLY = /\bworkspace\s*\[|\(\s*game\s*\)|=\s*game\s*(?:$|[\n;,)])|\\(?:x[0-9a-f]|\d|u\{)/im; // the whole game under another name, or letters written as numbers
const LONG = 200000; // no script in Roblox is longer
// Without remarks. By hand, because one pattern for this can take minutes on a text that was made for it.
function bare(text) {
  let out = '', at = 0;
  for (let i; (i = text.indexOf('--', at)) >= 0;) {
    out += text.slice(at, i) + ' ';
    const open = /^\[(=*)\[/.exec(text.slice(i + 2, i + 60)), end = open ? `]${open[1]}]` : '\n', to = text.indexOf(end, i + 2);
    if (to < 0) return out;
    at = open ? to + end.length : to;
  }
  return out + text.slice(at);
}
// The text as it is, and the text with letters written as numbers turned back, pieces put together, and remarks taken out. Each is looked at, because each can hide something the other shows.
function faces(text) {
  const say = (n) => (n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ');
  const open = (s) => s.replace(/\\(?:x([0-9a-f]{2})|u\{([0-9a-f]{1,6})\}|(\d{1,3})|z\s*)/gi, (_m, x, u, d) => (x ? say(parseInt(x, 16)) : u ? say(parseInt(u, 16)) : d ? say(Number(d)) : '')).replace(/["']\s{0,40}\.\.\s{0,40}["']/g, '');
  return [text, open(text), open(bare(text))];
}
// Code of somebody else, loaded by its number: also when the number is kept first, in a variable or in a table, or goes from one name to the next.
function byId(t) {
  const loads = calls(t, 'require');
  if (!loads) return true;
  const sets = [...t.matchAll(/\b([a-z_]\w{0,60})(?:[ \t]{0,20}:[ \t]{0,20}[\w.]{1,60})?["'\]]{0,2}\s{0,20}=(?!=)[ \t]{0,20}(?=(\{[^}]{0,600}|[^\n;]{0,200}))/gi)].map((m) => [m[1], m[2]]), names = new Set(), number = /\b(?:\d[\d_]{4,}|0x[0-9a-f_]{4,}|\d+(?:\.\d+)?e\+?\d+)\b/i;
  for (const m of t.matchAll(/\bfor\s{1,20}([\w, \t]{1,80}?)\s{1,20}in\b([^\n]{0,200})/g)) for (const w of m[1].split(/[\s,]+/)) if (w) sets.push([w, m[2]]);
  const has = (s) => number.test(s) || (s.match(/[a-z_]\w*/gi) || []).some((w) => names.has(w));
  for (let more = true, n = 0; more && n < 6; n++) { more = false; for (const [name, v] of sets) if (!names.has(name) && has(v.replace(/\brequire\s{0,20}\(.*/i, ''))) { names.add(name); more = true; } }
  return loads.some((a) => has(a.join(',')) || (a.join(',').includes('[') && /\d{6}/.test(t)));
}
const services = (t) => [...t.matchAll(/(?:\bGetService|\bFindService|:\s{0,20}service)\b\s{0,40}(?:\(\s{0,40})?(?:(["'])(\w+)\1)?/gi)].map((m) => m[2]);
function codeRisk(text) {
  text = String(text ?? '');
  const bad = text.length > LONG || faces(text).some((t) => WORDS.test(t) || HIDES.test(t) || SLY.test(t) || /\brequire\b/i.test(t) || services(t).some((s) => !SERVICES.has(s)) || (t.match(/\[[^\][]*\]/g) || []).some((x) => x.includes('..')));
  return bad ? 'This code uses something that could publish, cost Robux, or reach outside this place, so Hive asks.' : '';
}
function textRisk(text) {
  const bad = text.length > LONG || faces(text).some((t) => SCRIPT.test(t) || HIDES.test(t) || byId(t) || wipes(t) || services(t).includes(undefined) || (/httpService/i.test(t) && /getAsync/i.test(t)));
  return bad ? 'This script has something that could cost Robux, publish, use the web, load code by its id, or delete what players saved, so Hive asks.' : '';
}
// The whole script as it will be. was: { text } as it is now, { missing } for a new one, or null when Hive could not read it.
function after(edits, was) {
  let t = was?.text ?? '';
  for (const e of Array.isArray(edits) ? edits : []) {
    const from = String(e?.old_string ?? ''), to = String(e?.new_string ?? '');
    if (from && t.includes(from)) t = e.replace_all === true ? t.split(from).join(to) : t.replace(from, () => to); else t += `\n${to}`; // Studio will turn this one down, but it is looked at
  }
  return t;
}
// What is in the text of a change, whatever was allowed before. '' when it is fine.
const danger = (name, input, was) => (name === 'execute_luau' ? codeRisk(input.code) : name === 'multi_edit' ? textRisk(after(input.edits, was)) : '');
/* A click can say yes to a purchase, and keys can open the console of the game and type code there. Purchases in a play test should cost nothing, but there were faults where they did
   (https://devforum.roblox.com/t/4749186 and /t/4676620, read on 30 December 2026). So clicks are asked for, and of the keys only those one plays with go through. */
const PLAY = /^([A-Z]|Zero|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Space|LeftShift|Up|Down|Left|Right)$/;
/* Questions that no yes "for this chat" takes away. A click in the play test is not one of them: a person may allow clicks for a chat. A click in a window of Studio is one, because that window can have a button for anything. */
function everyTime(name, input) {
  if (!KNOWN.has(name)) return true;
  if (/^user_(keyboard|mouse)_input$/.test(name) && (input.plugin_gui_id !== undefined || input.datamodel_type !== 'Client')) return true;
  return name === 'user_keyboard_input' && !!risk(name, input);
}
const steps = (input, fine) => Array.isArray(input.actions) && input.actions.every((a) => a && fine(a));
function risk(name, input, { code: may = false, was = null } = {}) {
  if (!KNOWN.has(name)) return 'Hive asks about this one every time, also with "always allow".';
  if (/^user_(keyboard|mouse)_input$/.test(name)) {
    if (input.plugin_gui_id !== undefined || input.datamodel_type !== 'Client') return 'This is not the play test but a window of Studio itself, so Hive asks every time.';
    if (name === 'user_mouse_input') return steps(input, (a) => /^(moveTo|scrollUp|scrollDown|wait)$/.test(a.action)) ? '' : 'A click can press a buy button, so Hive asks.';
    return steps(input, (a) => a.action === 'wait' || (/^key(Down|Up|Press)$/.test(a.action) && PLAY.test(a.key_code))) ? '' : 'These keys can do more than play, such as typing code in the console, so Hive asks.';
  }
  if (name === 'execute_luau' && !may) return 'Code can do everything Studio can, so Hive asks each time. "Always allow" has a switch of its own for code.';
  if (name === 'multi_edit' && !(Array.isArray(input.edits) && was && (was.missing || typeof was.text === 'string'))) return 'Hive could not read this script first, so it asks.';
  return danger(name, input, was);
}

module.exports = { on, code, state, risk, danger, everyTime, linkOf, listen: (fn) => { told = fn; }, routes: { POST: { '/api/allow': set } }, _: { KNOWN } };
