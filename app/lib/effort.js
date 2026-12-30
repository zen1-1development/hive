'use strict';
/* How hard an AI may think, for each AI and model. Read on 30 December 2026:
     Claude       https://platform.claude.com/docs/en/build-with-claude/effort (its own list of models says it too, and that one counts)
     Claude Code  https://code.claude.com/docs/en/model-config
     ChatGPT      https://developers.openai.com/api/docs/models and .../guides/reasoning
     Grok         https://docs.grok.com/docs/guides/reasoning and the guide "Agent mode" of https://github.com/xai-org/grok-build
     Gemini       https://aistudio.google.com/docs/openai
     OpenRouter   https://openrouter.ai/docs/guides/best-practices/reasoning-tokens (each model in its list says it)
   sure: false means that nobody wrote it down for this model. Then only the levels that all such models have are offered. */
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const upTo = (l) => LEVELS.slice(0, LEVELS.indexOf(l) + 1);
const known = (list) => ({ list, sure: true });
const guess = (list) => ({ list, sure: false });

function claude(m) {
  if (/^(opus|sonnet|haiku|fable)$/.test(m)) return known(LEVELS);
  const [, name, a, b] = /^claude-(opus|sonnet|haiku|fable|mythos)-(\d)(?:-(\d{1,2}))?(?!\d)/.exec(m) || [], v = Number(a) + Number(b || 0) / 10;
  if (/fable|mythos/.test(name) || (name === 'opus' && v >= 4.7) || (name === 'sonnet' && v >= 5) || (name === 'haiku' && v >= 5.5)) return known(LEVELS);
  return known(/opus|sonnet/.test(name) && v === 4.6 ? ['low', 'medium', 'high', 'max'] : []);
}
function openai(m) {
  m = m.replace(/-\d{4}-\d\d-\d\d$/, '');
  if (/^gpt-(6\.3-astra|6\.2-sol|6\.1-(sol|terra)|6-luna)$/.test(m)) return known(LEVELS);
  if (m === 'gpt-5.5') return known(upTo('xhigh'));
  if (/^(gpt-[34]|chatgpt)|-chat\b/.test(m)) return known([]);
  return guess(/^(gpt-[56]|o\d)/.test(m) && !/-pro\b/.test(m) ? upTo('high') : []);
}
function grok(m) {
  if (/^grok-4\.[67](?![\d.])/.test(m)) return known(upTo('xhigh'));
  if (/^grok-4\.5(?![\d.])/.test(m)) return known(upTo('high'));
  if (/^grok-4\.3(?![\d.])/.test(m)) return known(upTo('medium'));
  return /multi-agent/.test(m) ? known([]) : guess([]); // there it is the number of agents, which costs a lot more
}
function gemini(m) {
  m = m.replace(/^models\//, '');
  if (/^gemini-(helium|4-(neon|hydrogen))\b/.test(m)) return known(upTo('xhigh'));
  return /^gemini-([234])/.test(m) ? known(upTo('high')) : guess([]);
}
function of(conn, model) {
  const m = String(model || ''), own = conn?.info?.[m]?.effort;
  if (Array.isArray(own)) return known(LEVELS.filter((l) => own.includes(l)));
  if (/^claude/.test(conn?.kind)) return claude(m);
  if (/^openai/.test(conn?.kind)) return openai(m);
  if (conn?.kind === 'grok') return grok(m);
  if (conn?.kind === 'grok-plan') return guess(upTo('high'));
  if (conn?.kind === 'gemini') return gemini(m);
  return conn?.kind === 'openrouter' ? guess([]) : known([]);
}
const levels = (conn, model) => of(conn, model).list;
// What is really sent: the level itself, or the highest one below it that this model has, or nothing.
function fit(conn, model, want) {
  if (!LEVELS.includes(want)) return '';
  const { list, sure } = of(conn, model);
  if (list.includes(want)) return want;
  if (!sure) return want === 'max' ? 'xhigh' : want; // a model that turns it down is asked again without it
  return upTo(want).findLast((l) => list.includes(l)) || list[0] || '';
}
module.exports = { LEVELS, levels, fit };
