// AIs: use a plan you already pay for, something free or a key, see what it costs, and link Roblox Studio.
import { S, syncNow, h, fill, icon, hexBadge, get, post, load, toast, ask, dialog, menu, field, input, select, count, pageHead, copyText, USAGE, locked } from './core.js';
import { costOf, money, short as tokens } from './work.js';
import { chooseAi } from './say.js';

const LINES = {
  claude: 'From Anthropic', openai: 'From OpenAI', gemini: 'With a free key, within Google\'s daily limits', grok: 'From SpaceXSI, formerly xAI', openrouter: 'One key for hundreds of models',
  ollama: 'Free. Runs on this PC, nothing leaves it', custom: 'Any AI that speaks the OpenAI way, with its address',
};
// The plans people already pay for. Hive never sends anything for these to a paid key.
const PLANS = {
  'claude-plan': { name: 'Claude, through Claude Code', of: 'Claude', get: 'Get Claude Code', what: 'For a Claude plan. Claude Code is a free program from Anthropic that does the thinking.' },
  'openai-plan': { name: 'ChatGPT', of: 'ChatGPT', get: '', what: 'For a ChatGPT plan. You sign in at OpenAI, in your browser.', sign: 'Continue with ChatGPT' },
  'grok-plan': { name: 'Grok', of: 'Grok', get: 'Get Grok', what: 'For a Grok plan. Grok\'s own free program does the thinking.' },
};
const isPlan = (c) => !!PLANS[c.kind];
const FREE = /^(gemini|ollama)$/;
const short = (k) => k.name.replace(/\s*\(.*\)$/, '');
const USES = [['both', 'Text and pictures'], ['text', 'Only text'], ['pictures', 'Only pictures']];
const DRAWS = /^(openai|gemini|grok|openrouter|custom)$/; // the kinds that can make pictures, as in lib/thumbs.js
const num = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
const useOf = (c) => (USES.some(([u]) => u === c.use) ? c.use : 'both');
const MODES = [
  ['best', 'Best', 'Every tool and every old result goes along with each request. Costs the most.'],
  ['balanced', 'Balanced', 'Made to work just as well for less. Rare tools are looked up when needed. In very long jobs, earlier work is summed up or old, long results are left out.'],
  ['saver', 'Saver', 'Teammates without a model of their own use a smaller one and think less, so they can miss more. The lead keeps its model.'],
];

export function render(ctx) {
  const own = h('section', { class: 'ai-plans', 'aria-label': 'Use your own plan' });
  const unsaved = h('div', { class: 'note-box bad', role: 'status', hidden: true }, icon('shield', 18), h('div', {})); // this computer cannot save keys
  const safe = h('span', {});
  const next = h('section', { class: 'ai-next' }); // which AI comes after a plan that was removed
  const mine = h('section', { class: 'ai-mine', 'aria-label': 'Connected' });
  const more = h('section', { class: 'ai-more', 'aria-label': 'Free' });
  const paid = h('section', { class: 'ai-more ai-paid', 'aria-label': 'Pay per use with a key' });
  const cost = h('section', { class: 'ai-cost', id: 'cost', 'aria-label': 'Cost' });
  const studio = h('section', { class: 'studio-part', id: 'studio', 'aria-label': 'Roblox Studio' });
  let open = ctx.query.add || ''; // the kind that is being added
  let changing = ''; // the connection that gets a new key
  let seen = {};
  const conns = () => S.connections || { kinds: [], list: [] };

  /* one connected AI */
  const first = (c) => c.id === conns().first && conns().list.length > 1 && h('span', { class: 'tag', title: 'Agents without an AI of their own use this one' }, 'Used first');
  function modelMenu(c) {
    const models = c.models || [];
    const pick = async (model) => {
      if (!model || model === c.model) return;
      try { await post('connection/save', { id: c.id, kind: c.kind, model }); c.model = model; toast(`${c.name} now uses ${named(model)}`); await load(); } catch (e) { toast(e.message, { bad: true }); await load().catch(() => {}); }
    };
    const named = (m) => c.names?.[m] || m;
    const list = c.model && !models.includes(c.model) ? [c.model, ...models] : models;
    // A short list is a menu. A very long one is easier to type in.
    return list.length > 40
      ? [h('input', { class: 'input', id: 'model-' + c.id, list: 'models-' + c.id, value: c.model || '', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Model for ' + c.name, onfocus: (e) => e.target.select(), onchange: (e) => (list.includes(e.target.value.trim()) ? pick(e.target.value.trim()) : (toast('Pick a model from the list.', { bad: true }), e.target.value = c.model || '')) }), h('datalist', { id: 'models-' + c.id }, list.map((m) => h('option', { value: m })))]
      : list.length ? select(c.model || '', [...(c.model ? [] : [['', 'Pick a model']]), ...list.map((m) => [m, named(m)])], pick, { 'aria-label': 'Model for ' + c.name, id: 'model-' + c.id }) : h('span', { class: 'muted small-text' }, 'No models yet');
  }
  function row(c) {
    const kind = conns().kinds.find((k) => k.kind === c.kind) || { name: c.name };
    const bad = c.ok === false, model = modelMenu(c), use = useOf(c);
    const uses = select(use, USES, async (v) => {
      try { await post('connection/save', { id: c.id, kind: c.kind, use: v }); await load(); toast(v === 'pictures' ? `${c.name} is only for pictures now` : v === 'text' ? `${c.name} is only for text now` : `${c.name} is for text and pictures now`); } catch (e) { toast(e.message, { bad: true }); seen.mine = ''; await load().catch(() => {}); }
    }, { 'aria-label': 'What ' + c.name + ' is for', title: 'What this AI is for', id: 'use-' + c.id });
    const again = h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': `Check ${c.name} again`, title: 'Check again', dataset: { act: 'check-' + c.id }, onclick: async () => {
      again.classList.add('turning'); again.disabled = true;
      try { const r = await post('connection/check', { id: c.id }); if (r?.ok !== false) toast(`${c.name} works`); await load(); } catch (e) { toast(e.message, { bad: true }); await load().catch(() => {}); }
      again.classList.remove('turning'); again.disabled = false;
    } }, icon('refresh', 18));
    const away = h('button', { class: 'btn icon ghost', type: 'button', 'aria-label': 'Remove ' + c.name, title: 'Remove', onclick: async () => {
      if (!(await ask({ title: `Remove ${c.name}?`, text: kind.needsKey ? 'Hive forgets the key. Agents you gave this AI stop working until you pick another one for them.' : 'Agents you gave this AI stop working until you pick another one for them.', yes: 'Remove', danger: true }))) return;
      try { await post('connection/remove', { id: c.id }); await load(); toast(`${c.name} removed`); mine.querySelector('button, select, input')?.focus(); } catch (e) { toast(e.message, { bad: true }); }
    } }, icon('trash', 18));
    const el = h('article', { class: 'ai' + (bad ? ' bad' : ''), 'aria-label': c.name },
      h('div', { class: 'ai-row' },
        h('div', { class: 'ai-name' }, h('h3', {}, c.name, first(c)),
          h('p', { class: 'muted small-text' }, c.tail ? ['Key ends in ', h('span', { class: 'mono' }, c.tail)] : c.kind === 'ollama' ? 'On this PC, no key' : c.baseUrl || 'Connected')),
        h('div', { class: 'ai-model' }, use === 'pictures' ? h('p', { class: 'muted small-text' }, 'Pick its model on the ', h('a', { href: '#/thumbs' }, 'Thumbnails page')) : model, (DRAWS.test(c.kind) || use !== 'both') && uses), h('div', { class: 'ai-do' }, c.kind !== 'ollama' && h('button', { class: 'btn small ghost', type: 'button', 'aria-expanded': String(changing === c.id), onclick: () => { changing = changing === c.id ? '' : c.id; seen.mine = ''; paint(); mine.querySelector('.ai-form input')?.focus(); } }, 'New key'), again, away),
        bad && h('p', { class: 'ai-problem' }, c.problem || 'It does not answer right now.')));
    if (changing === c.id) el.append(form(kind, c));
    return el;
  }

  /* the steps to connect one */
  function form(kind, c) {
    const f = {};
    const busy = (on) => { go.disabled = on; go.textContent = on ? 'Checking' : c ? 'Save the new key' : 'Connect'; };
    const box = (props) => input('', { spellcheck: 'false', ...props, oninput: () => { for (const x of Object.values(f)) if (x.classList.contains('bad')) x.error(''); } });
    const needKey = kind.needsKey || c;
    const keyBox = !(kind.needsKey || kind.needsUrl || c) ? null : box({ type: 'text', class: 'input secret', name: 'hive-' + kind.kind, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Paste it here' });
    const urlBox = !kind.needsUrl || c ? null : box({ type: 'url', placeholder: 'https://' });
    const nameBox = !kind.needsUrl || c ? null : box({ maxlength: 60, placeholder: 'My AI' });
    const go = h('button', { class: 'btn primary', type: 'button', onclick: () => submit() }, c ? 'Save the new key' : 'Connect');
    if (nameBox) f.name = field('Name', nameBox);
    if (urlBox) f.baseUrl = field('Address', urlBox, { hint: 'Starts with https, or http for something on this PC.' });
    if (keyBox) f.key = field(needKey ? 'Your key' : 'Key, if it needs one', keyBox);
    const modelBox = urlBox && box({ maxlength: 200, placeholder: 'Found by itself' });
    if (modelBox) f.model = field('Model', modelBox, { hint: 'Only needed if the AI does not list its models.' });
    const useBox = urlBox && select('both', USES);
    if (useBox) f.use = field('What it is for', useBox);
    const submit = async () => {
      if (go.disabled) return undefined;
      const key = keyBox ? keyBox.value.trim() : '';
      if (urlBox && !urlBox.value.trim()) return f.baseUrl.error('Paste the address of the AI.');
      if (needKey && !key) return f.key.error('Paste your key first.');
      busy(true);
      try {
        const r = await post('connection/save', { id: c?.id, kind: kind.kind, name: nameBox?.value.trim() || undefined, baseUrl: urlBox?.value.trim() || undefined, key: key || undefined, model: modelBox?.value.trim() || undefined, use: useBox?.value });
        if (keyBox) keyBox.value = '';
        open = ''; changing = ''; seen = {};
        await load();
        paint();
        if (r?.ok === false) toast(r.problem || `${r.name} does not answer yet`, { bad: true }); else toast(c ? `${c.name} has its new key` : `${r?.name || short(kind)} is connected`);
        (document.getElementById('model-' + r?.id) || document.getElementById('first-job'))?.focus();
      } catch (err) {
        busy(false);
        const at = f[err.data?.field] || f.key || f.baseUrl;
        if (at) at.error(err.message); else { say.textContent = err.message; say.hidden = false; }
      }
      return undefined;
    };
    // Not a <form>: headless Edge 159, used for testing, crashed more often with one. Real windows were fine both ways.
    const el = h('div', { class: 'ai-form', role: 'form', 'aria-label': c ? 'New key for ' + c.name : 'Connect ' + short(kind), onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.matches('input')) { e.preventDefault(); submit(); } } },
    kind.kind === 'gemini' && !c && h('p', { class: 'ai-note' }, 'Google does not let other apps use its paid plans, but it gives a free key. It is free within Google\'s daily limits. If you turned on billing at Google, Google may charge you.'),
    kind.kind === 'ollama' && h('p', { class: 'ai-note' }, 'Ollama runs an AI on your own PC, so it costs nothing. Install it, download a model that can use tools, leave it running, then press Connect.'),
    kind.keyPage && h('div', { class: 'ai-step' }, h('a', { class: 'btn', href: kind.keyPage, target: '_blank', rel: 'noopener noreferrer' }, kind.kind === 'gemini' ? 'Get a free key at AI Studio' : kind.needsKey ? `Get a key from ${short(kind)}` : `Get ${short(kind)}`, icon('external', 16)), kind.needsKey && h('span', { class: 'muted small-text' }, 'Opens in your browser. Make a key there and copy it.')),
    f.name, f.baseUrl, f.key, f.model, f.use);
    const say = h('p', { class: 'field-error', role: 'alert', hidden: true });
    el.append(say, h('div', { class: 'row' }, go, h('button', { class: 'btn ghost', type: 'button', onclick: () => { const was = open; open = ''; changing = ''; seen = {}; paint(); document.querySelector(`.ai-more [data-kind="${was}"]`)?.focus(); } }, 'Cancel')));
    return el;
  }

  /* ---------- the plans you already pay for ---------- */
  let plans = null, planTrouble = '', asking = false, showed = '';
  const busy = {}; // the kind whose button was pressed
  const expect = {}; // the kinds that are being set up somewhere else, and until when to keep looking
  // "at 14:30", "on Sunday at 14:30" or "on 3 February at 14:30"
  const again = (t) => {
    const d = new Date(t), days = (new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5;
    return (days < 1 ? '' : `on ${d.toLocaleDateString('en-GB', days < 6.5 ? { weekday: 'long' } : { day: 'numeric', month: 'long' })} `) + 'at ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  };
  async function loadPlans() {
    if (asking) return;
    asking = true;
    try {
      const was = plans; plans = await get('plans'); planTrouble = '';
      for (const p of plans) {
        const old = was?.find((x) => x.kind === p.kind);
        if (expect[p.kind] && old?.state === 'signedout' && /^(ready|linked)$/.test(p.state)) toast(`${PLANS[p.kind]?.of || p.name} is signed in`);
        if (old && old.state !== p.state) delete expect[p.kind];
      }
    } catch (e) { planTrouble = e.message; }
    asking = false;
    paintPlans();
  }
  const look2 = setInterval(() => {
    if (!own.isConnected) { if (plans || planTrouble) { clearInterval(look2); removeEventListener('focus', back); } return; }
    if (!document.hidden && (plans || []).some((p) => p.waiting || expect[p.kind] > Date.now())) loadPlans();
  }, 3000);
  const back = () => loadPlans(); // from the browser, where they signed in or installed something
  addEventListener('focus', back);
  // One step for a plan. The button waits, and what went wrong is said on the row itself.
  async function step(p, path, body, after) {
    if (busy[p.kind]) return;
    busy[p.kind] = true; paintPlans();
    let last = null; // what comes when the row is in place again
    try { const r = await post(path, { kind: p.kind, ...body }); await load(); last = after?.(r); } catch (e) { toast(e.message, { bad: true }); }
    delete busy[p.kind];
    await loadPlans(); showed = ''; paintPlans();
    own.querySelector(`[data-plan="${p.kind}"] :is(.btn.primary, select, .ai-do .btn)`)?.focus();
    if (typeof last === 'function') last();
  }
  function welcome() { // once, as OpenAI asks
    try { if (localStorage.getItem('hive:chatgpt-plan')) return; localStorage.setItem('hive:chatgpt-plan', '1'); } catch { return; }
    const d = dialog({ title: 'You\'re using your ChatGPT plan', onclose: () => own.querySelector('[data-plan=openai-plan] select')?.focus(), body: [h('p', {}, 'What your agents do with ChatGPT now counts for the plan you already pay for.'), h('p', {}, 'In the settings of ChatGPT you see how much Hive used, and you can give it a limit. There you also choose if apps may use credits after that. Leave credits off if you never want to pay extra.')],
      actions: [h('a', { class: 'btn', href: USAGE, target: '_blank', rel: 'noopener noreferrer' }, 'Manage usage', icon('external', 16)), h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => d.close() }, 'Got it')] });
  }
  const picked = {}; // which account was asked for, for "Open it again"
  const signIn = (p, account) => { picked[p.kind] = account; expect[p.kind] = Date.now() + 600000; return step(p, 'plans/signin', { account }); };
  function limits(p, c, other) {
    const list = [['this session', p.limits?.session], ['this week', p.limits?.week]].filter(([, l]) => l && Number.isFinite(l.used));
    const usage = p.kind === 'openai-plan' && h('a', { href: USAGE, target: '_blank', rel: 'noopener noreferrer' }, 'Manage usage');
    if (!list.length) return usage && c && h('div', { class: 'plan-usage small-text' }, usage, other);
    return h('div', { class: 'plan-limits' }, list.map(([name, l]) => {
      const n = Math.max(0, Math.min(100, Math.round(l.used * 100)));
      return h('div', { class: 'plan-limit' }, h('p', { class: 'small-text' }, h('b', {}, `${n}% used`), ` ${name}`, l.resets > Date.now() && h('span', { class: 'muted' }, `Starts again ${again(l.resets)}`)),
        h('div', { class: 'meter' + (n >= 100 ? ' over' : ''), role: 'meter', 'aria-label': `${PLANS[p.kind].of}, ${name}`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': n, 'aria-valuetext': `${n}% used` }, h('i', { style: { width: n + '%' } })));
    }), usage);
  }
  function planRow(p) {
    const T = PLANS[p.kind], c = conns().list.find((x) => x.kind === p.kind), on = p.state === 'linked' && c, press = !!busy[p.kind], out = p.state === 'signedout';
    const there = out && !p.waiting && p.kind !== 'openai-plan' && expect[p.kind] > Date.now(); // the program shows its own sign-in
    const plan = p.plan ? (/plan/i.test(p.plan) ? p.plan : `${p.plan} plan`) : '';
    const line = there ? 'Finish in the window that opened, then come back here.' : p.waiting ? 'Finish in your browser, then come back here.' : p.state === 'missing' ? T.what
      : out ? (c ? 'You are signed out, so your agents cannot use it.' : T.what) : [plan || (on && p.account ? '' : `Your ${T.of} plan`), p.account, !on && 'signed in'].filter(Boolean).join(', ');
    const main = (label, run, more) => h('button', { class: 'btn' + (out ? '' : ' primary'), type: 'button', disabled: press, onclick: run, ...more }, label);
    const others = (p.accounts || []).filter((a) => !a.on);
    const switcher = p.kind === 'openai-plan' && p.accounts?.length > 0 && !p.waiting && h('button', { class: 'btn small ghost', type: 'button', disabled: press, dataset: { act: 'switch' }, onclick: (e) => (others.length && !(out && others.length === 1) ? menu(e.currentTarget, [...others.map((a) => ({ icon: 'agents', label: a.name, run: () => signIn(p, a.id) })), null, { icon: 'plus', label: 'Another account', run: () => signIn(p, 'new') }]) : signIn(p, 'new')) }, 'Another account');
    const recheck = on && h('button', { class: 'btn icon ghost', type: 'button', disabled: press, 'aria-label': `Check ${T.of} again`, title: 'Check again', dataset: { act: 'check-' + p.kind }, onclick: () => step(p, 'connection/check', { id: c.id }, (r) => { if (r?.ok !== false) toast(`${T.of} works`); }) }, icon('refresh', 18));
    const away = c && h('button', { class: 'btn icon ghost', type: 'button', disabled: press, 'aria-label': 'Remove ' + T.name, title: 'Remove', dataset: { act: 'away-' + p.kind }, onclick: async () => {
      if (await ask({ title: `Stop using your ${T.of} plan?`, text: (p.kind === 'openai-plan' ? 'Hive signs out and forgets the sign-in. ' : '') + 'Agents that work with it stop until you pick another AI for them. So do agents without an AI of their own, if they used this one. Hive never moves them to a paid key by itself.', yes: 'Stop using it', danger: true })) step(p, 'connection/remove', { id: c.id }, () => toast(`${T.of} removed`));
    } }, icon('trash', 18));
    const leave = p.kind === 'openai-plan' && p.signedIn && !c && !p.waiting && h('button', { class: 'btn small ghost', type: 'button', disabled: press, dataset: { act: 'signout' }, onclick: () => step(p, 'chatgpt/signout', {}, (r) => { if (r?.told) toast('Signed out of ChatGPT'); }) }, 'Sign out');
    const go = p.waiting ? [h('button', { class: 'btn ghost', type: 'button', onclick: () => { delete expect[p.kind]; step(p, 'chatgpt/cancel'); } }, 'Cancel'), h('button', { class: 'btn', type: 'button', disabled: press, onclick: () => signIn(p, picked[p.kind]) }, 'Open it again')]
      : p.state === 'missing' ? p.install?.url && h('a', { class: 'btn', href: p.install.url, target: '_blank', rel: 'noopener noreferrer', onclick: () => { expect[p.kind] = Date.now() + 1800000; paintPlans(); } }, T.get, icon('external', 16))
        : out ? main(press ? 'Opening' : T.sign || 'Sign in', () => signIn(p), p.kind === 'openai-plan' ? { 'data-oai-siwc-button': '' } : {})
          : !on && main(press ? 'Checking' : 'Use it', () => step(p, 'plans/link', {}, (r) => { if (r?.ok === false) toast(r.problem || `${T.of} does not answer yet`, { bad: true }); else if (p.kind === 'openai-plan') return welcome; else toast(`Your agents can use your ${T.of} plan now`); return null; }));
    const problem = p.problem || (on && c.ok === false && c.problem);
    return h('article', { class: 'ai plan' + (problem ? ' bad' : '') + (on ? ' on' : ''), dataset: { plan: p.kind }, 'aria-label': T.name },
      h('div', { class: 'ai-row' }, h('div', { class: 'ai-name' }, h('h3', {}, T.name, c && first(c)), h('p', { class: 'muted small-text', role: 'status' }, line)),
        on && h('div', { class: 'ai-model' }, modelMenu(c)), h('div', { class: 'ai-do' }, !on && switcher, leave, go, recheck, away),
        p.state === 'missing' && expect[p.kind] > Date.now() && p.install?.text && h('div', { class: 'plan-install small-text' }, h('p', { class: 'muted' }, 'The quick way: open PowerShell from the Start menu, paste this line and press Enter. Then come back here.'), h('div', { class: 'plan-line-copy' }, h('code', { class: 'mono' }, p.install.text), h('button', { class: 'btn small', type: 'button', dataset: { act: 'copy' }, onclick: () => { expect[p.kind] = Date.now() + 1800000; copyText(p.install.text); } }, 'Copy'))),
        problem && h('p', { class: 'ai-problem', role: 'alert' }, problem), on && limits(p, c, switcher)));
  }
  function paintPlans() {
    const list = (plans || []).filter((p) => PLANS[p.kind]);
    const now = JSON.stringify([list, planTrouble, busy, conns().list, !plans, Object.keys(expect).filter((k) => expect[k] > Date.now())]);
    if (now === showed) return;
    const focus = own.contains(document.activeElement) ? [document.activeElement.closest('[data-plan]')?.dataset.plan, document.activeElement.dataset.act, document.activeElement.id] : null;
    showed = now;
    fill(own, h('div', { class: 'home-h' }, h('h2', {}, 'Use your own plan'), conns().list.some((c) => c.ok !== false) && h('a', { href: '#/work', id: 'first-job' }, 'Start a chat')), h('p', { class: 'muted' }, 'No key. It uses the plan you already pay for.'),
      list.length ? h('div', { class: 'ai-list' }, list.map(planRow)) : planTrouble ? h('p', { class: 'ai-problem' }, planTrouble) : h('p', { class: 'muted small-text' }, 'Looking for your plans'));
    if (focus?.[0]) { const r = own.querySelector(`[data-plan="${focus[0]}"]`); ((focus[2] && document.getElementById(focus[2])) || (focus[1] && r?.querySelector(`[data-act="${focus[1]}"]`)) || r?.querySelector('.btn.primary, .btn'))?.focus({ preventScroll: true }); }
  }

  function paintNext() {
    const now = JSON.stringify([conns().choose, conns().list.map((c) => [c.id, c.name, c.use])]);
    if (now === seen.next) return;
    seen.next = now;
    const mineFocus = next.contains(document.activeElement);
    fill(next, chooseAi());
    next.hidden = !next.firstChild;
    if (mineFocus) next.querySelector('button')?.focus();
  }
  function paintMine() {
    const list = conns().list.filter((c) => !isPlan(c));
    const now = JSON.stringify([list, changing, conns().choose, conns().first]);
    if (now === seen.mine || (seen.changing === changing && mine.querySelector('.ai-form input')?.value)) return; // never wipes a key that is being typed
    seen.changing = changing;
    const focus = mine.contains(document.activeElement) ? document.activeElement.id || document.activeElement.dataset.act : '';
    seen.mine = now;
    fill(mine, list.length > 0 && [h('h2', {}, 'Also connected'), h('div', { class: 'ai-list' }, list.map((c) => row(c)))]);
    if (focus) (document.getElementById(focus) || mine.querySelector(`[data-act="${focus}"]`))?.focus();
  }
  function paintMore() {
    const { kinds, list } = conns();
    const have = new Set(list.map((c) => c.kind));
    const show = kinds.filter((k) => !PLANS[k.kind] && (!have.has(k.kind) || k.kind === 'custom' || k.kind === open));
    const now = JSON.stringify([show.map((k) => k.kind), open]);
    if (now === seen.more) return;
    seen.more = now;
    const free = show.filter((k) => FREE.test(k.kind)), pay = show.filter((k) => !FREE.test(k.kind)), was = paid.querySelector('details')?.open;
    fill(more, free.length > 0 && [h('h2', {}, 'Free'), adders(free)]);
    fill(paid, pay.length > 0 && h('details', { open: was || pay.some((k) => k.kind === open) }, h('summary', {}, h('h2', {}, 'Pay per use with a key'), icon('down', 18)), h('p', { class: 'muted' }, 'These cost money each time your agents work. A plan you already pay for does not cover it.'), adders(pay)));
  }
  function adders(show) {
    return h('div', { class: 'ai-list' }, show.map((k) => {
      const on = open === k.kind;
      return h('article', { class: 'ai add' + (on ? ' open' : '') },
        h('button', { class: 'ai-top', type: 'button', dataset: { kind: k.kind }, 'aria-expanded': String(on), onclick: () => { open = on ? '' : k.kind; paint(); const b = page.querySelector(`.ai-more [data-kind="${k.kind}"]`); (on ? b : page.querySelector('.ai-more .ai-form :is(input, .btn)') || b)?.focus(); } }, h('b', {}, short(k)), h('span', { class: 'muted' }, LINES[k.kind] || ''), icon(on ? 'minus' : 'plus', 18)),
        on && form(k));
    }));
  }

  /* ---------- what it costs ---------- */
  let spent = null; // the answer of /api/usage
  let asked = ''; // the state it belongs to
  let limiting = false;
  const day = (d) => { const [y, m, n] = String(d).split('-').map(Number); return new Date(y, m - 1, n); };
  const date = (d, more) => day(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...more });
  const sum = h('div', { class: 'cost-now' }), limit = h('div', { class: 'cost-limit' }), days = h('div', { class: 'cost-days' }), most = h('div', { class: 'cost-most' }), source = h('p', { class: 'muted small-text' }), modes = h('fieldset', { class: 'modes' });
  async function loadCost() {
    const now = JSON.stringify(S.usage);
    if (!S.usage || now === asked) return;
    asked = now;
    try { spent = await get('usage', { days: 30 }); } catch { asked = ''; }
    paintCost();
  }
  function paintCost() {
    const u = S.usage;
    modes.hidden = !u || (!conns().list.length && !costOf(u.month));
    cost.hidden = modes.hidden || (!costOf(u.month) && !conns().list.some((c) => !isPlan(c) && c.kind !== 'ollama')); // nothing here can cost anything
    if (modes.hidden) return;
    paintModes(u);
    if (cost.hidden) return;
    if (!cost.firstChild) fill(cost, h('h2', {}, 'Cost'), sum, limit, days, most, source);
    source.textContent = `Hive works this out from public prices${/^\d{4}-\d\d-\d\d$/.test(spent?.prices?.read) ? ` of ${date(spent.prices.read, { year: 'numeric' })}` : ''}, in US dollars. The bill of your AI company is what counts.`;
    paintSum(u); paintLimit(u); paintDays(); paintMost();
  }
  function paintSum(u) {
    const c = costOf(u.month), max = Number(u.limit) || 0, used = Number(u.month?.cost) || 0;
    const now = JSON.stringify([u.month, max]);
    if (now === seen.sum) return;
    seen.sum = now;
    const name = new Date().toLocaleDateString('en-GB', { month: 'long' });
    fill(sum, h('p', { class: 'cost-sum', title: c?.priced ? c.tokens : null }, c?.words === 'in your plan' ? [h('b', {}, 'Nothing to pay'), ` in ${name}. Your agents used your plan.`] : c ? [h('b', {}, c.words), ` in ${name}`] : [`Nothing used in ${name} yet`]),
      max > 0 && h('div', { class: 'meter' + (used >= max ? ' over' : ''), role: 'meter', 'aria-label': 'Part of the monthly limit', 'aria-valuemin': 0, 'aria-valuemax': max, 'aria-valuenow': Math.min(used, max), 'aria-valuetext': `${money(used)} of $${max}` }, h('i', { style: { width: `${Math.min(100, used / max * 100)}%` } })),
      c && !c.priced && h('p', { class: 'muted small-text' }, 'The price of what you used is not known, so it is not counted in dollars.'),
      c?.part && h('p', { class: 'muted small-text' }, 'You also used an AI whose price is not known. That part is not counted.'));
  }
  const dollars = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  function paintLimit(u) {
    const max = num(u.limit), used = num(u.month?.cost);
    const now = limiting ? 'typing' : JSON.stringify([max, used >= max]); // never wipes an amount that is being typed
    if (now === seen.limit) return;
    seen.limit = now;
    const open1 = (on) => { limiting = on; paintLimit(S.usage); limit.querySelector(on ? 'input' : '.btn')?.focus(); };
    const set = async (v, said) => {
      const all = [...limit.querySelectorAll('.btn')];
      all.forEach((b) => { b.disabled = true; });
      try { await post('usage/set', { limit: v }); limiting = false; await load(); paintCost(); toast(said); limit.querySelector('.btn')?.focus(); } catch (e) { all.forEach((b) => { b.disabled = false; }); if (limiting) box.error(e.message); else toast(e.message, { bad: true }); }
    };
    if (!limiting) {
      fill(limit, h('p', {}, max ? [h('b', {}, `Limit: ${dollars(max)} a month.`), used >= max ? ' You are past it, so Hive asks you before it starts more.' : ' Before Hive goes past it, it asks you.'] : 'No monthly limit.'), h('button', { class: 'btn small', type: 'button', onclick: () => open1(true) }, max ? 'Change' : 'Set a limit'));
      return;
    }
    const amount = input(max || '', { inputmode: 'decimal', maxlength: 12, placeholder: '20', oninput: () => { if (box.classList.contains('bad')) box.error(''); } });
    const box = field('Limit for a month, in US dollars', h('span', { class: 'dollar' }, amount));
    const save = () => {
      const raw = amount.value.replace(/[$\s]/g, ''), n = Number(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw) ? raw.replace(/,/g, '') : raw.replace(',', '.'));
      if (!raw || !(n >= 0.01) || n > 100000) return box.error('Type an amount, such as 20.');
      return set(Math.round(n * 100) / 100, `The limit is ${dollars(Math.round(n * 100) / 100)} a month`);
    };
    fill(limit, h('div', { class: 'ai-form', role: 'form', 'aria-label': 'Monthly limit', onkeydown: (e) => { if (e.key === 'Enter' && e.target === amount) { e.preventDefault(); save(); } else if (e.key === 'Escape') open1(false); } }, box,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'button', onclick: save }, 'Save'), max > 0 && h('button', { class: 'btn', type: 'button', onclick: () => set(0, 'The limit is off') }, 'Turn it off'), h('button', { class: 'btn ghost', type: 'button', onclick: () => open1(false) }, 'Cancel'))));
  }

  /* the last 30 days: one bar a day, in dollars, or in tokens when no price is known */
  function paintDays() {
    const now = JSON.stringify(spent?.days);
    if (now === seen.days) return;
    seen.days = now;
    const had = new Map((spent?.days || []).map((d) => [d.day, d]));
    const all = Array.from({ length: 30 }, (_x, i) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - 29 + i); const k = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); return { day: k, ...had.get(k) }; });
    if (!all.some((d) => costOf(d))) { fill(days); return; }
    const priced = all.some((d) => d.cost > 0);
    const size = (d) => (priced ? num(d.cost) : num(d.in) + num(d.out));
    const top = Math.max(...all.map(size)) || 1, best = all.find((d) => size(d) === top) || all.find(costOf);
    const say = (d) => costOf(d)?.words || 'Nothing used';
    let at = -1;
    const tip = h('div', { class: 'day-tip', hidden: true });
    const bars = all.map((d) => h('span', { class: 'day' }, size(d) > 0 && h('i', { style: { height: `${Math.max(2, size(d) / top * 100)}%` } })));
    const show = (i) => {
      bars[at]?.classList.remove('on');
      at = i;
      tip.hidden = i < 0;
      if (i < 0) return;
      bars[i].classList.add('on');
      fill(tip, h('b', {}, say(all[i])), h('span', {}, i === 29 ? 'Today' : date(all[i].day)), costOf(all[i])?.priced && h('span', {}, costOf(all[i]).tokens));
      const w = plot.clientWidth, x = (i + 0.5) / 30 * w, half = tip.offsetWidth / 2;
      tip.style.transform = `translateX(${Math.max(0, Math.min(w - half * 2, x - half))}px)`;
    };
    const plot = h('div', { class: 'plot', tabindex: '0', role: 'img', 'aria-label': `The last 30 days. The most was ${say(best)} on ${date(best.day)}. The table below has every day.`,
      onpointermove: (e) => { const r = plot.getBoundingClientRect(); const i = Math.max(0, Math.min(29, Math.floor((e.clientX - r.left) / r.width * 30))); if (i !== at) show(i); }, onpointerleave: () => show(-1), onfocus: () => { if (plot.matches(':focus-visible')) show(29); }, onblur: () => show(-1),
      onkeydown: (e) => { const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: 29 }[e.key]; if (to === undefined) return; e.preventDefault(); show(Math.max(0, Math.min(29, to))); } }, bars, tip);
    fill(days, h('h3', {}, 'Last 30 days'), h('p', { class: 'plot-top muted small-text' }, priced ? dollars(top < 0.01 ? 0.01 : Math.round(top * 100) / 100) : `${tokens(top)} tokens`), plot,
      h('div', { class: 'plot-ends muted small-text' }, h('span', {}, date(all[0].day, { month: 'short' })), h('span', {}, 'Today')),
      h('details', { class: 'day-table' }, h('summary', {}, 'Show as a table'), h('table', {}, h('thead', {}, h('tr', {}, ['Day', 'Cost', 'Read', 'From cache', 'Written'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, all.filter(costOf).reverse().map((d) => { const c = costOf(d); return h('tr', {}, h('th', { scope: 'row' }, date(d.day, { month: 'short' })), h('td', {}, c.priced ? c.words : 'Not known'), h('td', {}, tokens(c.read)), h('td', {}, tokens(c.cached)), h('td', {}, tokens(c.out))); })))));
  }

  /* who used the most of it */
  let every = false;
  function paintMost() {
    const agents = (spent?.agents || []).filter(costOf), ais = (spent?.ais || []).filter(costOf);
    const now = JSON.stringify([agents, ais, every, S.agents.map((a) => [a.id, a.name, a.color, a.icon])]);
    if (now === seen.most) return;
    seen.most = now;
    const rank = (list) => [...list].sort((a, b) => num(b.cost) - num(a.cost) || num(b.in) + num(b.out) - num(a.in) - num(a.out));
    const block = (title, list, face) => {
      const all = rank(list), priced = all.some((x) => x.cost > 0), size = (x) => (priced ? num(x.cost) : num(x.in) + num(x.out)), top = size(all[0]) || 1;
      return [h('h3', {}, title), h('div', { class: 'who' }, (every ? all : all.slice(0, 5)).map((x) => { const c = costOf(x), [badge, name] = face(x); return h('div', { class: 'who-row', title: c.tokens }, badge, h('b', {}, name), h('i', { class: 'who-bar', 'aria-hidden': 'true' }, size(x) > 0 && h('u', { style: { width: `${size(x) / top * 100}%` } })), h('span', {}, c.words)); })),
        all.length > 5 && !every && h('button', { class: 'btn small ghost', type: 'button', onclick: () => { every = true; paintMost(); } }, `Show all ${all.length}`)];
    };
    fill(most, agents.length > 0 && block('Who used the most', agents, (x) => { const a = S.agents.find((y) => y.id === x.id); return [x.id ? hexBadge(a?.color || 'yellow', a?.icon || 'agents', 26) : h('span', { class: 'who-page' }, icon('image', 18)), String(a?.name || x.name || 'An agent that is gone').replace(/[-_]+/g, ' ')]; }),
      ais.length > 1 && block('By AI', ais, (x) => [null, [conns().list.find((c) => c.id === x.conn)?.name || x.name, x.model].filter(Boolean).join(', ')]));
  }
  function paintModes(u) {
    const mode = MODES.some(([m]) => m === u.mode) ? u.mode : 'balanced';
    if (mode === seen.mode) return;
    seen.mode = mode;
    if (modes.firstChild) { for (const r of modes.querySelectorAll('input')) r.checked = r.value === mode; return; }
    fill(modes, h('legend', {}, 'How your agents spend'), MODES.map(([id, name, line]) => h('label', { class: 'mode' }, h('input', { type: 'radio', name: 'mode', value: id, checked: id === mode, onchange: async () => { try { await post('usage/set', { mode: id }); await load(); toast(`Saving mode: ${name}`); } catch (e) { toast(e.message, { bad: true }); seen.mode = ''; paintModes(S.usage); } } }), h('span', {}, h('b', {}, name), h('small', {}, line)))));
  }

  let looking = false;
  async function look(quiet) {
    if (looking) return;
    looking = true; paintStudio();
    let ok = false;
    try { if (quiet) { await post('studio/refresh'); await load(); } else await syncNow(true); ok = true; } catch (e) { if (!quiet) toast(e.message, { bad: true }); }
    looking = false; paintStudio();
    if (ok && !quiet) toast(S.studio?.on ? 'Studio is linked' : 'Studio is still not linked', { bad: !S.studio?.on });
  }
  function paintStudio() {
    const st = S.studio;
    const now = JSON.stringify([st, looking]);
    if (now === seen.studio) return;
    const mineFocus = studio.contains(document.activeElement);
    seen.studio = now;
    const refresh = h('button', { class: 'btn' + (st?.on ? '' : ' primary'), type: 'button', disabled: looking, onclick: () => look() }, icon('refresh', 18), looking ? 'Looking' : 'Sync');
    const places = st?.places || [];
    const problem = st && !st.on ? String(st.problem || '') : '';
    const line = !st ? 'This part of Hive is not ready.' : st.on ? (places.length ? `Linked, with ${count(places.length, 'place')} open` : 'Linked, but no place is open. Open your game in Studio.') : 'Your team can plan and write, but it cannot see or change your game yet.';
    // The steps below say the same as a long problem text, so only its first part is shown.
    const why = /Assistant/.test(problem) ? problem.split('. ')[0] + '.' : problem;
    fill(studio, h('div', { class: 'studio-head' }, h('div', {}, h('h2', {}, 'Roblox Studio'), h('p', { class: 'muted' }, line)), st && !st.never && refresh),
      places.length > 0 && h('ul', { class: 'places' }, places.map((p) => h('li', {}, icon('studio', 20), h('b', {}, p.name), p.placeId ? h('span', { class: 'muted small-text' }, 'Place ' + p.placeId) : null))),
      why && h('p', { class: st.never ? '' : 'ai-problem' }, why), // never: there is no Studio for this system
      st && !st.on && st.installed !== false && h('ol', { class: 'steps-list' }, h('li', {}, 'Open your game in Roblox Studio.'), h('li', {}, 'Open ', h('b', {}, 'Assistant'), ' in Studio.'), h('li', {}, 'Press its ', h('b', {}, '...'), ' menu and choose ', h('b', {}, 'Manage MCP Servers'), '.'), h('li', {}, 'Turn on ', h('b', {}, 'Enable Studio as MCP server'), '.'), h('li', {}, 'Come back here and press Sync.')),
      st?.installed === false && !st.never && h('a', { class: 'btn', href: 'https://create.roblox.com', target: '_blank', rel: 'noopener noreferrer' }, 'Open create.roblox.com', icon('external', 16)));
    if (mineFocus) studio.querySelector('.btn')?.focus();
  }
  function paintSafe() {
    const now = conns().note || '';
    if (now === seen.safe) return;
    seen.safe = now;
    unsaved.hidden = !now; fill(unsaved.lastChild, now);
    fill(safe, `Keys and your ChatGPT sign-in are kept on this PC, ${locked()}, and go only to the AI they belong to. `, h('a', { href: '#/privacy' }, 'Privacy policy'));
  }
  function paint() { paintSafe(); paintNext(); paintPlans(); paintMine(); paintMore(); paintStudio(); paintCost(); loadCost(); }
  paint(); loadPlans();
  ctx.onState(() => { paint(); loadPlans(); });
  const page = h('div', { class: 'page ai-page' }, pageHead('AIs', null, { sub: 'Your agents need an AI to think with. Hive itself never charges you.' }), unsaved,
    h('div', { class: 'ai-cols' }, h('div', { class: 'stack' }, next, own, mine, more, paid, cost, h('p', { class: 'ai-safe muted' }, icon('shield', 18), safe)), h('div', { class: 'stack' }, studio, modes)));
  if (S.studio && S.studio.installed !== false && Date.now() - (S.studio.checked || 0) > 30000) look(true);
  if (ctx.query.part === 'studio') requestAnimationFrame(() => { studio.scrollIntoView({ block: 'center' }); studio.querySelector('.btn')?.focus({ preventScroll: true }); });
  if (ctx.query.part === 'cost') requestAnimationFrame(() => cost.scrollIntoView({ block: 'start' }));
  return page;
}
