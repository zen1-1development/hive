'use strict';
/* The master key of Hive on macOS and Linux: 32 random bytes that the system keeps (the login keychain, or the Secret Service through secret-tool).
   The keys of the person are locked with it (AES-256-GCM, lib/keys.js) and only the locked text is in connections.json.
   It is asked for once, when a key is first needed, and then stays in memory. It never goes on a command line, into a log or into a message.
     macOS  "security -i" reads its commands from stdin (man security), so the value is not part of the command line. ps shows only "security -i".
     Linux  "secret-tool store" reads the value from stdin (man secret-tool).
   data/keychain.txt holds the random name of the item, so every folder of Hive has its own. It is no secret. */
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const S = require('./store');
const system = require('./system');

const FILE = path.join(S.DATA, 'keychain.txt'), LABEL = 'Hive';
// A dry run never reaches the real keychain. The tests bring a pretend one.
const FAKE = process.env.HIVE_DRY ? process.env.HIVE_KEYCHAIN_FAKE || '' : '';
const AGAIN = 30000; // how long a no counts, so nobody gets the same question again and again
const EXPIRE = 120000; // the system may be asking the person for a password

function run(file, args, input = '') {
  if (process.env.HIVE_DRY && !FAKE) return Promise.resolve({ code: -1, out: '', said: true });
  return new Promise((ok) => {
    const [f, a] = FAKE ? [process.execPath, [FAKE, path.basename(file), ...args]] : [file, args];
    let child, out = '', err = '';
    const done = (code) => ok({ code, out, err, said: !!err.trim() });
    try { child = spawn(f, a, { env: { ...S.cleanEnv(), LC_ALL: 'C' }, stdio: ['pipe', 'pipe', 'pipe'], timeout: EXPIRE, windowsHide: true }); } catch { return done(-1); }
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    child.on('error', () => done(-1));
    child.on('close', (code) => done(code ?? -1));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// get: the value, '' when there is none yet, or null when the system says no or is not there. set: true when it was taken.
const WAYS = {
  mac: {
    name: 'the keychain of your Mac',
    async get(id) {
      const r = await run('/usr/bin/security', ['find-generic-password', '-s', LABEL, '-a', id, '-w']);
      return r.code === 0 ? r.out.trim() : r.code === 44 || /could not be found in the keychain/i.test(r.err || '') ? '' : null; // 44: errSecItemNotFound
    },
    // The value is hexadecimal and the name too, so nothing in the line can be read as another command.
    set: async (id, value) => (await run('/usr/bin/security', ['-i'], `add-generic-password -U -s ${LABEL} -a ${id} -w ${value}\n`)).code === 0,
  },
  linux: {
    name: 'the keyring of your computer',
    async get(id) {
      const tool = system.which('secret-tool') || (FAKE && 'secret-tool');
      if (!tool) return null;
      const r = await run(tool, ['lookup', 'app', 'hive', 'item', id]);
      return r.code === 0 && r.out.trim() ? r.out.trim() : r.code === 1 && !r.said ? '' : null; // no item: 1 and no word. No keyring: it says why
    },
    async set(id, value) { const tool = system.which('secret-tool') || (FAKE && 'secret-tool'); return !!tool && (await run(tool, ['store', `--label=${LABEL}`, 'app', 'hive', 'item', id], value)).code === 0; },
  },
};

let key = null, no = 0, line = Promise.resolve();
const nameOf = () => { const v = S.exists(FILE) ? S.read(FILE).trim() : ''; return /^[0-9a-f]{16}$/.test(v) ? v : ''; };
// The master key, or null when this computer has no place to keep one. make: a new one may be made. One question at a time.
const master = (make) => (key ? Promise.resolve(key) : (line = line.then(() => key || (Date.now() - no < AGAIN ? null : find(make))).catch(() => null)));
async function find(make) {
  const way = WAYS[system.kind()];
  if (!way) return null;
  let id = nameOf();
  const had = id ? await way.get(id) : '';
  if (had === null) { no = Date.now(); return null; }
  if (/^[0-9a-f]{64}$/.test(had)) return (key = Buffer.from(had, 'hex'));
  if (!make) return null;
  // Always under a new name, so a key that is there is never written over.
  id = crypto.randomBytes(8).toString('hex');
  const value = crypto.randomBytes(32).toString('hex');
  // Only used when it comes back as it went in.
  if (!(await way.set(id, value)) || (await way.get(id)) !== value) { no = Date.now(); return null; }
  S.write(FILE, id);
  return (key = Buffer.from(value, 'hex'));
}

module.exports = { master, name: () => WAYS[system.kind()]?.name || '', _: { FILE, WAYS, forget: () => { key = null; no = 0; } } };
