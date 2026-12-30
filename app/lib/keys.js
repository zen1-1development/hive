'use strict';
/* Keys are locked by the system for the signed-in user. Only this module sees them in the clear, and only in memory.
     Windows        DPAPI. What is saved is what Windows gave back.
     macOS, Linux   v1:<base64 of 12 bytes nonce, 16 bytes tag, the locked text>, with AES-256-GCM and the master key of lib/keychain.js.
   Where the system has no place for a master key nothing is written in the clear: the key stays in memory, connections.json gets only
   session:<a number>, and the person hears that the key is gone when Hive closes. */
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const S = require('./store');
const system = require('./system');
const keychain = require('./keychain');

const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
// The text to lock or open comes in through stdin, so it is never part of a command line.
const SCRIPT = (verb) => `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $salt=[Text.Encoding]::UTF8.GetBytes('Hive key'); [Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${verb}($in,$salt,'CurrentUser')))`;

// Another PowerShell version may have left its own module folders in the environment. Windows PowerShell trips over those.
const env = () => Object.fromEntries(Object.entries(S.cleanEnv()).filter(([k]) => !/^PSModulePath$/i.test(k)));

function dpapi(verb, base64) {
  return new Promise((ok, no) => {
    const child = spawn(POWERSHELL, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', SCRIPT(verb)], { windowsHide: true, env: env(), stdio: ['pipe', 'pipe', 'ignore'], timeout: 30000 });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => no(new S.Fail(500, 'Windows could not lock the key. PowerShell did not start.')));
    child.on('close', (code) => {
      if (code === 0 && /^[A-Za-z0-9+/=]+$/.test(out.trim())) ok(out.trim());
      else no(new S.Fail(500, verb === 'Protect' ? 'Windows could not lock the key, so it was not saved.' : 'Windows could not open the saved key. Paste the key again.'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(base64);
  });
}

const AAD = Buffer.from('Hive key');
async function seal(key) {
  const master = await keychain.master(true);
  if (!master) { session = true; return 'session:' + crypto.randomBytes(12).toString('hex'); }
  const nonce = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', master, nonce).setAAD(AAD);
  const text = Buffer.concat([c.update(key, 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([nonce, c.getAuthTag(), text]).toString('base64');
}
async function unseal(secret) {
  if (secret.startsWith('session:')) throw new S.Fail(500, `Hive could keep this key only until it closed, because it cannot use ${keychain.name()}. Paste the key again.`);
  const b = Buffer.from(secret.replace(/^v1:/, ''), 'base64');
  if (!secret.startsWith('v1:') || b.length < 29) throw new S.Fail(500, 'This key was locked on another computer. Paste the key again.');
  const master = await keychain.master(false);
  if (!master) throw new S.Fail(500, `Hive could not open ${keychain.name()}, so it cannot read the saved key. Unlock it and try again, or paste the key again.`);
  try { const d = crypto.createDecipheriv('aes-256-gcm', master, b.subarray(0, 12), { authTagLength: 16 }).setAAD(AAD).setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
  catch { throw new S.Fail(500, `${system.NAME} could not open the saved key. Paste the key again.`); }
}
let session = false; // a key of this session could not be kept
// What the page has to say about it, or ''.
const note = () => (session ? `Hive cannot use ${keychain.name()}, so it does not save your keys. They work until Hive closes.${system.kind() === 'linux' ? ' Install secret-tool (package libsecret-tools or libsecret) and a keyring such as GNOME Keyring to keep them.' : ' Unlock it, then paste the key again to keep it.'}` : '');
const WINDOWS = system.kind() === 'windows';

const open = new Map(); // locked text -> key, for as long as the engine runs
const seen = new Set();
const PIECE = 8; // so many characters of a key in a row are hidden too
const pieces = new Set();
const know = (key) => {
  if (key.length < PIECE || seen.has(key)) return;
  seen.add(key);
  for (let i = 0; i + PIECE <= key.length; i++) pieces.add(key.slice(i, i + PIECE));
};

async function lock(key) {
  know(key);
  const secret = WINDOWS ? await dpapi('Protect', Buffer.from(key, 'utf8').toString('base64')) : await seal(key);
  open.set(secret, key);
  return secret;
}
async function unlock(secret) {
  if (!secret) return '';
  if (!open.has(secret)) {
    const key = WINDOWS ? Buffer.from(await dpapi('Unprotect', secret), 'base64').toString('utf8') : await unseal(secret);
    know(key);
    open.set(secret, key);
  }
  return open.get(secret);
}
const forget = (secret) => { open.delete(secret); };

// Takes every key Hive knows out of a text, whoever wrote it, and also a part of a key that was cut.
function scrub(text) {
  const s = String(text ?? '');
  if (!pieces.size) return s;
  let out = '', from = 0;
  for (let i = 0; i + PIECE <= s.length; i++) {
    if (!pieces.has(s.slice(i, i + PIECE))) continue;
    let end = i + PIECE;
    while (end < s.length && pieces.has(s.slice(end - PIECE + 1, end + 1))) end++;
    out += s.slice(from, i) + '[key hidden]';
    from = end;
    i = end - 1;
  }
  return from ? out + s.slice(from) : s;
}
const tail = (key) => (key.length >= 12 ? key.slice(-4) : '');

module.exports = { lock, unlock, forget, know, scrub, tail, note };
