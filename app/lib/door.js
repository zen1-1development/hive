'use strict';
/* Who is who between launch.js, the engine and the window. The key in data/door.txt never leaves this computer's own files:
     proof    launch.js sends a random number with the ping. Only the engine that can read the key can answer it, for its own port and process.
     ticket   opens the door once, within a minute (server.js). The window gets it, and never the key.
     page     on macOS and Linux every account can read the command line of a running browser. So there the browser gets the address of a small
              file that only this account can read, and that file goes on to the real address. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const LIFE = 60000, TICKET = 'ticket.json', PAGES = { open: 'open.html', signin: 'sign-in.html' };
const key = (data) => { try { return fs.readFileSync(path.join(data, 'door.txt'), 'utf8').trim(); } catch { return ''; } };
const mac = (k, ...words) => crypto.createHmac('sha256', k).update(words.join(':')).digest('hex');
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };
const random = () => crypto.randomBytes(32).toString('hex');
const prove = (k, ask, port, pid, version) => mac(k, 'engine', ask, port, pid, version);

// Only this account may read it, also when there was a file with other rights.
function secret(file, text) { fs.rmSync(file, { force: true }); fs.writeFileSync(file, text, { mode: 0o600, flag: 'wx' }); }
const drop = (data, name) => { try { fs.rmSync(path.join(data, name), { force: true }); } catch { /* next time */ } };

function make(data) {
  const t = random();
  secret(path.join(data, TICKET), JSON.stringify({ t, until: Date.now() + LIFE }));
  return t;
}
// Is there a ticket that nobody used yet? Then another window is just opening.
const waiting = (data, young = 10000) => { try { return Date.now() - fs.statSync(path.join(data, TICKET)).mtimeMs < young; } catch { return false; } };
// True once for the ticket that was made last.
function take(data, given) {
  let v;
  try { v = JSON.parse(fs.readFileSync(path.join(data, TICKET), 'utf8')); } catch { return false; }
  if (!/^[0-9a-f]{64}$/.test(v?.t) || !same(given, v.t)) return false;
  drop(data, TICKET); drop(data, PAGES.open);
  return Date.now() < v.until;
}
// The address of a small file that goes on to url.
function page(data, which, url) {
  const file = path.join(data, PAGES[which]), to = JSON.stringify(url).replace(/</g, '\\u003c');
  secret(file, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Hive</title><style>html{background:#0b0a09}</style><script>location.replace(${to})</script>\n`);
  return pathToFileURL(file).href;
}
const forget = (data, which) => drop(data, PAGES[which]);
// The engine looks now and then: what was not used within a minute goes.
function sweep(data, now = Date.now()) { for (const n of [TICKET, ...Object.values(PAGES)]) try { if (now - fs.statSync(path.join(data, n)).mtimeMs > LIFE) drop(data, n); } catch { /* not there */ } }
module.exports = { key, mac, same, random, prove, make, waiting, take, page, forget, sweep };
