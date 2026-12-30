'use strict';
/* Tries the real keychain of macOS or the real Secret Service of Linux with a made-up key, and removes its item again. The other tests use a pretend one.
     node build/test-keychain.js            fails when there is no keychain, or when a key does not come back */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (process.platform === 'win32') { console.log('Windows keeps keys with DPAPI, and test/chat.test.js tries that.'); process.exit(); }
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-keychain-')), KEY = 'sk-made-up-' + 'x9'.repeat(12);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^HIVE_/.test(k)));
Object.assign(env, { HIVE_USER: home, HIVE_HOME: home });
const run = (code) => spawnSync(process.execPath, ['-e', `const keys = require('./lib/keys'); (async () => { ${code} })().catch((e) => { console.log(e.message); process.exit(1); })`], { cwd: path.join(__dirname, '..', 'app'), env, encoding: 'utf8', timeout: 60000 }).stdout.trim();
let ok = false;
try {
  const locked = run(`console.log(await keys.lock('${KEY}'))`), back = run(`console.log(await keys.unlock(${JSON.stringify(locked)}))`);
  ok = locked.startsWith('v1:') && back === KEY;
  console.log(ok ? 'ok    a key was locked by one engine and opened by the next' : `FAIL  ${locked.slice(0, 8)} ${back === KEY ? 'came back' : back.replaceAll(KEY, '[key]')}`);
} finally {
  const file = path.join(home, 'data', 'keychain.txt'), id = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  if (id) { const [f, ...a] = process.platform === 'darwin' ? ['/usr/bin/security', 'delete-generic-password', '-s', 'Hive', '-a', id] : ['secret-tool', 'clear', 'app', 'hive', 'item', id]; spawnSync(f, a, { stdio: 'ignore' }); }
  fs.rmSync(home, { recursive: true, force: true });
}
process.exitCode = ok ? 0 : 1;
