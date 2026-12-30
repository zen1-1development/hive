'use strict';
/* Pretend programs of macOS and Linux, for the tests. Only a dry run uses them (HIVE_KEYCHAIN_FAKE, HIVE_CUT_FAKE).
   As a program: security and secret-tool, with everything they were given in <HIVE_HOME>/fake-keychain.json { items, seen }. As a module: cuts pictures like the page of Hive does. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const crc = (b) => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const n = Buffer.alloc(4), e = Buffer.alloc(4), t = Buffer.concat([Buffer.from(type), data]); n.writeUInt32BE(data.length); e.writeUInt32BE(crc(t)); return Buffer.concat([n, t, e]); };
// Only the kind of PNG the tests make: 8 bit RGB without filters.
function cutPng(b, j) {
  const w = b.readUInt32BE(16), line = w * 3 + 1, parts = [];
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i); if (b.toString('latin1', i + 4, i + 8) === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n; }
  const raw = zlib.inflateSync(Buffer.concat(parts)), out = Buffer.alloc((j.w * 3 + 1) * j.h);
  for (let y = 0, i = 0; y < j.h; y++) { i++; const sy = Math.floor(j.y + (y + 0.5) * j.ch / j.h) * line; for (let x = 0; x < j.w; x++) { const at = sy + 1 + Math.floor(j.x + (x + 0.5) * j.cw / j.w) * 3; out[i++] = raw[at]; out[i++] = raw[at + 1]; out[i++] = raw[at + 2]; } }
  const head = Buffer.alloc(13); head.writeUInt32BE(j.w, 0); head.writeUInt32BE(j.h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([b.subarray(0, 8), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(out, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
// The start of a JPEG, enough to say its size.
const jpeg = (w, h) => { const b = Buffer.alloc(20000); Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8]).copy(b); b.writeUInt16BE(h, 7); b.writeUInt16BE(w, 9); return b; };
module.exports = async (j) => { try { fs.writeFileSync(j.to, cutPng(fs.readFileSync(j.from), j)); fs.writeFileSync(j.small, jpeg(j.sw, j.sh)); return true; } catch { return false; } };
// For a test file: what it takes to run on this system.
module.exports.env = { HIVE_KEYCHAIN_FAKE: __filename, HIVE_CUT_FAKE: __filename };

if (require.main === module) {
  const FILE = path.join(process.env.HIVE_HOME, 'fake-keychain.json');
  const store = (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { items: {}, seen: [] }; } })();
  const [tool, ...args] = process.argv.slice(2), after = (f) => args[args.indexOf(f) + 1];
  const input = args[0] === '-i' || args[0] === 'store' ? fs.readFileSync(0, 'utf8') : '';
  store.seen.push([tool, ...args]);
  const end = (code, out = '', err = '') => { fs.writeFileSync(FILE, JSON.stringify(store)); process.stdout.write(out); process.stderr.write(err); process.exitCode = code; };
  if (store.locked) end(tool === 'security' ? 36 : 1, '', tool === 'security' ? 'security: SecKeychainSearchCopyNext: User interaction is not allowed.\n' : 'secret-tool: Cannot autolaunch D-Bus without X11 $DISPLAY\n');
  else if (tool === 'security' && args[0] === 'find-generic-password') { const v = store.items[after('-a')]; if (v) end(0, v + '\n'); else end(44, '', 'security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\n'); }
  else if (tool === 'security' && args[0] === '-i') { const m = /^add-generic-password -U -s Hive -a ([0-9a-f]{16}) -w ([0-9a-f]{64})\n$/.exec(input); if (m) store.items[m[1]] = m[2]; end(m ? 0 : 2); }
  else if (tool === 'secret-tool' && args[0] === 'lookup') { const v = store.items[after('item')]; end(v ? 0 : 1, v || ''); }
  else if (tool === 'secret-tool' && args[0] === 'store') { store.items[after('item')] = input; end(0); }
  else end(2, '', 'unknown\n');
}
