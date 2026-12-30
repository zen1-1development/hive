'use strict';
// Ordinary .zip files, written and read piece by piece, so a large backup never has to fit in memory.
const fs = require('fs');
const zlib = require('zlib');
const S = require('./store');

const MOST = 3.5e9; // plain zip files end at 4 GB
const FILE = 200e6; // one file in a zip
const PACKED = /\.(png|jpe?g|webp|gif|zip|docx|pdf|mp3|ogg)$/i; // already small

function stamp(ms) {
  const d = new Date(ms), y = Math.max(1980, d.getFullYear());
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}
// const z = create(file); z.add('notes/a.md', buffer, mtime); z.end();
function create(file) {
  const fd = fs.openSync(file, 'wx');
  const names = new Set(), list = [];
  let at = 0, open = true;
  const put = (b) => { for (let o = 0; o < b.length;) o += fs.writeSync(fd, b, o, b.length - o); at += b.length; };
  return {
    add(name, data, when = Date.now()) {
      if (names.has(name.toLowerCase())) return;
      names.add(name.toLowerCase());
      if (list.length >= 65000) throw new S.Fail(400, 'There are too many files for one backup.');
      const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'), n = Buffer.from(name, 'utf8');
      let body = raw, how = 0;
      if (raw.length > 100 && !PACKED.test(name)) { const small = zlib.deflateRawSync(raw); if (small.length < raw.length) { body = small; how = 8; } }
      if (at + body.length > MOST) throw new S.Fail(400, 'This is too much for one backup file. Copy the Hive folder by hand instead.');
      const [time, date] = stamp(when), h = Buffer.alloc(30), crc = zlib.crc32(raw);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(how, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
      h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
      list.push({ n, how, time, date, crc, small: body.length, size: raw.length, at });
      put(h); put(n); put(body);
    },
    end() {
      const from = at;
      for (const e of list) {
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(e.how, 10); c.writeUInt16LE(e.time, 12); c.writeUInt16LE(e.date, 14);
        c.writeUInt32LE(e.crc, 16); c.writeUInt32LE(e.small, 20); c.writeUInt32LE(e.size, 24); c.writeUInt16LE(e.n.length, 28); c.writeUInt32LE(e.at, 42);
        put(c); put(e.n);
      }
      const z = Buffer.alloc(22);
      z.writeUInt32LE(0x06054b50, 0); z.writeUInt16LE(list.length, 8); z.writeUInt16LE(list.length, 10); z.writeUInt32LE(at - from, 12); z.writeUInt32LE(from, 16);
      put(z);
      fs.closeSync(fd); open = false;
    },
    drop() { if (open) { fs.closeSync(fd); open = false; } fs.rmSync(file, { force: true }); },
  };
}

const bad = () => new S.Fail(400, 'This backup file is damaged or not complete.');
// const z = open(file); z.names; z.read('notes/a.md', most); z.close();
function open(file) {
  const fd = fs.openSync(file, 'r');
  const take = (from, n) => { const b = Buffer.alloc(n); let got = 0; while (got < n) { const r = fs.readSync(fd, b, got, n - got, from + got); if (!r) throw bad(); got += r; } return b; };
  try {
    const total = fs.fstatSync(fd).size;
    if (total < 22) throw bad();
    const tail = take(Math.max(0, total - 65557), Math.min(total, 65557));
    const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (e < 0 || e + 22 > tail.length) throw bad();
    const n = tail.readUInt16LE(e + 10), size = tail.readUInt32LE(e + 12), from = tail.readUInt32LE(e + 16);
    if (size > 60e6 || from + size > total) throw bad();
    const dir = take(from, size), map = new Map();
    for (let i = 0, p = 0; i < n; i++) {
      if (p + 46 > dir.length || dir.readUInt32LE(p) !== 0x02014b50) throw bad();
      const len = dir.readUInt16LE(p + 28), name = dir.toString('utf8', p + 46, p + 46 + len);
      map.set(name, { how: dir.readUInt16LE(p + 10), crc: dir.readUInt32LE(p + 16), small: dir.readUInt32LE(p + 20), size: dir.readUInt32LE(p + 24), at: dir.readUInt32LE(p + 42) });
      p += 46 + len + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    }
    return {
      names: [...map.keys()], size: (name) => map.get(name)?.size || 0,
      read(name, most = FILE) {
        const x = map.get(name);
        if (!x) return null;
        if (x.size > most || x.small > most || x.at + 30 > total) throw bad();
        const h = take(x.at, 30);
        if (h.readUInt32LE(0) !== 0x04034b50) throw bad();
        const body = take(x.at + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), x.small);
        let out;
        // Never unpacks to more than the list of files says.
        try { out = x.how === 0 ? body : x.how === 8 ? zlib.inflateRawSync(body, { maxOutputLength: Math.max(1, x.size) }) : null; } catch { throw bad(); }
        if (!out || out.length !== x.size || zlib.crc32(out) !== x.crc) throw bad();
        return out;
      },
      close: () => fs.closeSync(fd),
    };
  } catch (e) { fs.closeSync(fd); throw e instanceof S.Fail ? e : bad(); }
}

module.exports = { create, open, FILE };
