'use strict';
/* How fast is Hive on this computer?   node build/speed.js [--app folder] [--seconds 20]
   It makes a Hive with a normal amount in it in a temporary folder (9 agents, 131 notes, 40 chats of which one is very long, 30 thumbnails,
   2 games with a year of stats), starts only the engine, measures, and removes everything. No window, no internet, nothing of yours.
   It fails only on generous limits, because the computers of GitHub are not equally fast. */
if (process.env.HIVE_SPEED_CHILD) {
  // Inside the engine, loaded before it: answers how much time and memory it took so far.
  process.on('message', () => { process.send({ cpu: process.cpuUsage(), rss: process.memoryUsage().rss }); });
  process.channel?.unref();
} else main().catch((e) => { console.error(e); process.exitCode = 1; });

async function main() {
  const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
  const app = path.resolve(arg('--app', path.join(__dirname, '..', 'app'))), seconds = Number(arg('--seconds', 20));
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-speed-')), user = path.join(ROOT, 'user'), home = path.join(ROOT, 'Hive');
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), now = () => performance.now();
  const middle = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
  const agent = new http.Agent({ keepAlive: true });
  const ask = (port, url) => new Promise((ok, no) => { http.get({ host: '127.0.0.1', port, path: url, agent, timeout: 30000 }, (r) => { const p = []; r.on('data', (d) => p.push(d)); r.on('end', () => ok({ status: r.statusCode, data: Buffer.concat(p) })); }).on('error', no); });
  let child;

  /* ---------- the data ---------- */
  const words = 'the bees move sparks around a bright hive while players jump over soft blocks and collect honey before night falls again '.split(' ');
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const text = (n) => { let s = ''; while (s.length < n) s += words[Math.floor(rnd() * words.length)] + ' '; return s.trim() + '.'; };
  const hex = (n) => Array.from({ length: n }, () => Math.floor(rnd() * 16).toString(16)).join('');
  const put = (f, v) => { const p = path.join(...[f].flat()); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
  function fill() {
    const day = 864e5, t = Date.now(), games = ['Tower Run', 'Pet Bay'].map((n) => path.join(ROOT, 'games', n));
    for (const g of games) { fs.mkdirSync(path.join(g, 'src'), { recursive: true }); put([g, 'default.project.json'], { name: path.basename(g) }); }
    for (let i = 0; i < 9; i++) put([i < 7 ? user : games[0], '.claude', 'agents', `helper-${i}.md`], `---\nname: helper-${i}\ndescription: ${text(120)}\ncolor: yellow\n---\n\n${text(3500)}\n`);
    const topics = ['My style', 'VFX', 'UI', 'SFX', 'Scripting', 'Game design'];
    put([home, 'memory', '_topics.json'], Object.fromEntries(topics.map((n) => [n, { about: text(40), icon: 'spark', color: 'orange', tags: [n.toLowerCase()] }])));
    for (let i = 0; i < 131; i++) put([home, 'memory', topics[i % topics.length], `Note ${i}.md`], `---\ntitle: Note ${i}\ntags: [one, two]\n---\n\n${text(2500)}\n`);
    const heads = [];
    for (let i = 0; i < 40; i++) {
      const id = hex(12), items = [];
      for (let k = 0; k < (i ? 12 : 3000); k++) items.push(k % 3 === 0 ? { id: hex(12), kind: 'user', text: text(80), at: t } : { id: hex(12), kind: 'text', text: text(900), state: 'done', at: t });
      const c = { id, title: `Chat ${i}`, agent: 'global:a:helper-0', agentName: 'helper-0', color: 'yellow', icon: 'code', project: '', projectName: '', when: t - i * day, running: false, ended: 'done', usage: {}, allow: [], items, lead: null };
      put([home, 'data', 'chats', id + '.json'], c);
      heads.push({ last: { by: 'agent', text: items.at(-1).text.slice(0, 120) }, id, title: c.title, agent: c.agent, color: c.color, icon: c.icon, when: c.when, running: false, ended: 'done' });
    }
    put([home, 'data', 'chats', 'index.json'], heads);
    const picture = Buffer.alloc(300000, 7);
    for (let i = 0; i < 30; i++) {
      const id = hex(12), name = `Bees ${i} 2026-12-01 ${id.slice(0, 4)}`;
      put([home, 'thumbnails', '.hive', id + '.json'], { id, kind: 'thumbnail', ext: 'png', w: 1920, h: 1088, made: t - i * day, batch: hex(12), scene: text(80), title: '', look: 'bright', refs: 0, used: [], from: '', ai: 'ChatGPT', model: 'gpt-image', cost: 0.04, by: '', prompt: text(900), crop: { x: 0.5, y: 0.5, zoom: 1 }, kept: false, rev: 1, name, file: name + '.png', bytes: picture.length });
      put([home, 'thumbnails', '.hive', id + '.ai.png'], picture); put([home, 'thumbnails', '.hive', id + '.small.jpg'], picture.subarray(0, 60000)); put([home, 'thumbnails', name + '.png'], picture);
    }
    // A point every quarter of an hour for 35 days, and every three hours before that, as lib/stats.js keeps them.
    const point = (at, i) => [at, 200 + Math.round(150 * Math.sin(i / 15)), 1000 + i * 9, 50 + i, 40 + i, 5, 0];
    put([home, 'data', 'stats.json'], { games: games.map((g, i) => ({ id: 1001 + i, place: 2001 + i, places: [2001 + i], name: path.basename(g), creator: 'Someone', added: t - 365 * day, last: null, badges: [], icon: '', gone: false })) });
    for (const id of [1001, 1002]) { const l = []; let i = 0; for (let at = t - 365 * day; at < t - 35 * day; at += 108e5) l.push(point(at, i++)); for (let at = t - 35 * day; at < t; at += 9e5) l.push(point(at, i++)); put([home, 'data', 'stats', id + '.json'], l); }
    put([home, 'data', 'settings.json'], { look: {}, projects: games.map((p) => ({ path: p, name: path.basename(p) })), libraries: [], icons: {}, crew: {} });
  }

  /* ---------- the engine ---------- */
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(HIVE_|PORT$|NODE_OPTIONS$)/.test(k)));
  Object.assign(env, { HIVE_USER: user, HIVE_HOME: home, HIVE_DRY: '1', HIVE_STAY: '1', HIVE_SPEED_CHILD: '1', PORT: String(48400 + Math.floor(Math.random() * 400)) });
  const start = async () => {
    const from = now();
    let port = 0, said = '';
    child = spawn(process.execPath, ['-r', __filename, path.join(app, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    child.stdout.on('data', (d) => { said += d; port ||= Number(/127\.0\.0\.1:(\d+)/.exec(said)?.[1]) || 0; });
    child.stderr.on('data', (d) => { said += d; });
    while (!port) { if (child.exitCode !== null || now() - from > 30000) throw new Error('The engine did not start.\n' + said); await wait(2); }
    await ask(port, '/api/ping');
    return { port, took: now() - from };
  };
  const stop = async () => { if (!child || child.exitCode !== null || child.signalCode) return; const gone = new Promise((ok) => child.once('exit', ok)); child.kill('SIGKILL'); await gone; };
  const facts = () => new Promise((ok) => { child.once('message', ok); child.send('facts'); });

  try {
    fill();
    const starts = [], firsts = [];
    let port;
    for (let i = 0; i < 5; i++) { await stop(); const s = await start(); starts.push(s.took); port = s.port; const from = now(); const r = await ask(port, '/api/state'); if (r.status !== 200) throw new Error(`/api/state answered ${r.status}: ${r.data.toString().slice(0, 300)}`); firsts.push(now() - from); }
    const state = await ask(port, '/api/state'), v = JSON.parse(state.data);
    const there = [v.agents.length, v.notes.length, v.thumbs?.items.length, v.scopes.length - 1, JSON.parse((await ask(port, '/api/chats')).data).length];
    if (there.join() !== '9,131,30,2,40') throw new Error(`The data did not arrive: ${there.join()} instead of 9,131,30,2,40 (agents, notes, thumbnails, games, chats)`);
    const again = []; for (let i = 0; i < 20; i++) { const from = now(); await ask(port, '/api/state'); again.push(now() - from); }
    // A window that is open and does nothing.
    const page = http.get({ host: '127.0.0.1', port, path: '/api/events' }, (r) => r.resume()); page.on('error', () => {});
    await wait(3000); // what it does right after the start is not idle
    const a = await facts(), from = now(); await wait(seconds * 1000); const b = await facts(), took = now() - from;
    page.destroy();
    const cpu = (b.cpu.user + b.cpu.system - a.cpu.user - a.cpu.system) / 10 / took;
    const rows = [
      ['Start to the first answer', middle(starts), 'ms', 5000], ['First /api/state', middle(firsts), 'ms', 3000], ['/api/state after that', middle(again), 'ms', 500],
      ['Size of /api/state', state.data.length / 1024, 'KB', 2000], [`CPU over ${seconds} idle seconds`, cpu, '% of one core', 5], ['Memory', b.rss / 1048576, 'MB', 400],
    ];
    const cell = (n) => (n < 10 ? n.toFixed(2) : n.toFixed(0)), bad = rows.filter(([, n, , most]) => !(n <= most));
    const table = [`### Hive ${v.version} on ${process.platform} ${process.arch}, Node ${process.versions.node}, ${os.cpus()[0]?.model.trim() || 'unknown processor'}`, '', '| What | Measured | Limit |', '| --- | ---: | ---: |', ...rows.map(([n, x, unit, most]) => `| ${n} | ${cell(x)} ${unit} | ${most} |`), ''].join('\n');
    console.log(table);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, table + '\n');
    if (bad.length) { console.error(`Too slow: ${bad.map(([n]) => n).join(', ')}`); process.exitCode = 1; }
  } finally { await stop(); agent.destroy(); fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
