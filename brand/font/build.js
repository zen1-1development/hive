'use strict';
// node build.js  ->  HiveDisplay.ttf, .woff2 and specimen.html. Uses only Windows and Node.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { G, kern, AIR, CON, CAP, X, ASC, DESC } = require('./glyphs');
const HERE = __dirname, UPM = 1000, TOP = 940, LOW = -240;

/* ---------- outlines ---------- */
const net = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-font-'));
const exe = path.join(work, 'shape.exe'), a = path.join(work, 'in.txt'), b = path.join(work, 'out.txt');
execFileSync(path.join(net, 'csc.exe'), ['/nologo', '/optimize+', `/out:${exe}`, ...['PresentationCore', 'WindowsBase', 'PresentationFramework'].map((d) => `/reference:${path.join(net, 'WPF', d + '.dll')}`), `/reference:${path.join(net, 'System.Xaml.dll')}`, path.join(HERE, 'Shape.cs')], { stdio: 'inherit' });
const names = Object.keys(G);
fs.writeFileSync(a, names.map((n) => `${n.codePointAt(0)}\t${G[n].ops.join(';')}`).join('\n'));
execFileSync(exe, [a, b, String(CON), '15'], { stdio: 'inherit' });

const turned = (c, t) => c.map((p) => ({ ...p, x: t[0] - p.x, y: t[1] - p.y }));
function contours(d) {
  const t = d.trim().split(/\s+/); const out = []; let cur, i = 0;
  const num = () => Number(t[i++]);
  while (i < t.length) {
    const k = t[i++];
    if (k === 'M') cur = [{ x: num(), y: num(), on: 1 }];
    else if (k === 'L') cur.push({ x: num(), y: num(), on: 1 });
    else if (k === 'C') {
      const p0 = cur[cur.length - 1], c = [num(), num(), num(), num(), num(), num()], n = Math.max(3, Math.ceil(Math.hypot(c[4] - p0.x, c[5] - p0.y) / 5));
      for (let s = 1; s <= n; s++) { const u = s / n, m = 1 - u, f = (a0, a1, a2, a3) => m * m * m * a0 + 3 * m * m * u * a1 + 3 * m * u * u * a2 + u * u * u * a3; cur.push({ x: f(p0.x, c[0], c[2], c[4]), y: f(p0.y, c[1], c[3], c[5]), on: 1 }); }
    } else if (k === 'Z') out.push(smooth(cur));
  }
  return out;
}
// The geometry engine answers with many tiny lines. Find the real straight edges and corners,
// then draw everything between them with a few true curves.
function smooth(raw) {
  let p = raw.filter((a, i) => { const n = raw[(i + 1) % raw.length]; return Math.hypot(a.x - n.x, a.y - n.y) > 0.08; });
  const N = p.length; if (N < 3) return p;
  const ang = p.map((a, i) => { const n = p[(i + 1) % N]; return Math.atan2(n.y - a.y, n.x - a.x); });
  const len = p.map((a, i) => { const n = p[(i + 1) % N]; return Math.hypot(n.x - a.x, n.y - a.y); });
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const turn = p.map((_, i) => wrap(ang[i] - ang[(i + N - 1) % N]));
  const LONG = 13;
  const hard = p.map((_, i) => Math.abs(turn[i]) > 0.42 || (len[i] > LONG) !== (len[(i + N - 1) % N] > LONG) || (len[i] > LONG && Math.abs(turn[i]) > 0.02));
  let s0 = hard.indexOf(true); if (s0 < 0) s0 = 0;
  const out = [];
  for (let a = 0; a < N;) {
    let e = a + 1; while (e < N && !hard[(s0 + e) % N]) e++;
    const at = (i) => (s0 + i) % N;
    out.push({ ...p[at(a)], on: 1 });
    if (len[at(a)] <= LONG && e - a > 1) {
      // Direction at both ends of this curve: carry on from a straight neighbour, else look half a step past the first line.
      const corner0 = Math.abs(turn[at(a)]) > 0.42, corner1 = Math.abs(turn[at(e)]) > 0.42;
      const d0 = !corner0 && len[at(a + N - 1)] > LONG ? ang[at(a + N - 1)] : ang[at(a)] - turn[at(a + 1)] / 2;
      const d1 = !corner1 && len[at(e)] > LONG ? ang[at(e)] : ang[at(e - 1)] + turn[at(e - 1)] / 2;
      const dir = [d0]; for (let i = a + 1; i < e; i++) dir.push(ang[at(i - 1)] + wrap(ang[at(i)] - ang[at(i - 1)]) / 2); dir.push(d1);
      let from = a, spent = 0; const cuts = [];
      for (let i = a + 1; i < e; i++) { spent += Math.abs(turn[at(i)]); if (spent > 0.42) { cuts.push(i); spent = 0; } }
      cuts.push(e);
      if (cuts.length > 1 && cuts[cuts.length - 1] - cuts[cuts.length - 2] < 2) cuts.splice(cuts.length - 2, 1);
      for (const c of cuts) {
        const A = p[at(from)], B = p[at(c)], da = dir[from - a], db = dir[c - a], ux = Math.cos(da), uy = Math.sin(da), vx = Math.cos(db), vy = Math.sin(db), det = ux * vy - uy * vx;
        const chord = Math.hypot(B.x - A.x, B.y - A.y);
        if (Math.abs(det) > 0.03) {
          const k = ((B.x - A.x) * vy - (B.y - A.y) * vx) / det, m = ((B.x - A.x) * uy - (B.y - A.y) * ux) / det;
          if (k > 0 && m < 0 && k < chord && -m < chord) out.push({ x: A.x + ux * k, y: A.y + uy * k, on: 0 });
          else { const mid = p[at((from + c) >> 1)]; out.push({ x: 2 * mid.x - (A.x + B.x) / 2, y: 2 * mid.y - (A.y + B.y) / 2, on: 0 }); }
        }
        if (c !== e) out.push({ ...B, on: 1 });
        from = c;
      }
    }
    a = e;
  }
  return out;
}
const area = (c) => c.reduce((s, p, i) => { const q = c[(i + 1) % c.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2;
const inside = (pt, c) => { let r = false; for (let i = 0, j = c.length - 1; i < c.length; j = i++) if ((c[i].y > pt.y) !== (c[j].y > pt.y) && pt.x < ((c[j].x - c[i].x) * (pt.y - c[i].y)) / (c[j].y - c[i].y) + c[i].x) r = !r; return r; };
function tidy(list) {
  let c = list.map((k) => {
    let p = k.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y), on: q.on }));
    p = p.filter((q, i) => { const n = p[(i + 1) % p.length]; return !(q.x === n.x && q.y === n.y); });
    return p;
  }).filter((k) => k.length > 2 && Math.abs(area(k)) > 60);
  c = c.map((k) => { const depth = c.filter((o) => o !== k && inside(k[0], o)).length; return (area(k) > 0) === (depth % 2 === 0) ? [...k].reverse() : k; });
  return c;
}
const drawn = Object.fromEntries(fs.readFileSync(b, 'utf8').split('\n').filter(Boolean).map((l) => { const [n, d] = l.split('\t'); return [String.fromCodePoint(Number(n)), d]; }));
fs.rmSync(work, { recursive: true, force: true });

const glyphs = [{ w: 600, c: tidy([[[60, 0], [540, 0], [540, 700], [60, 700]], [[130, 70], [470, 70], [470, 630], [130, 630]]].map((k) => k.map(([x, y]) => ({ x, y, on: 1 })))) }];
const cmap = {};
for (const n of names.sort((p, q) => p.codePointAt(0) - q.codePointAt(0))) {
  let c = drawn[n] ? contours(drawn[n]) : [];
  if (G[n].turn) c = c.map((k) => turned(k, G[n].turn));
  c = c.map((k) => k.map((q) => ({ ...q, x: q.x + AIR / 2 })));
  cmap[n.codePointAt(0)] = glyphs.length;
  glyphs.push({ w: Math.round(G[n].w + AIR), c: tidy(c) });
}
cmap[0xa0] = cmap[32];

/* ---------- the font file ---------- */
const u16 = (...v) => { const o = Buffer.alloc(v.length * 2); v.forEach((x, i) => o.writeUInt16BE(x & 0xffff, i * 2)); return o; };
const u32 = (...v) => { const o = Buffer.alloc(v.length * 4); v.forEach((x, i) => o.writeUInt32BE(x >>> 0, i * 4)); return o; };
const T = {};
const box = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }; let most = 0, mostC = 0;
const loca = [0], parts = [];
for (const g of glyphs) {
  let o = Buffer.alloc(0); const all = g.c.flat();
  g.x0 = 0;
  if (all.length) {
    const xs = all.map((p) => p.x), ys = all.map((p) => p.y), x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
    Object.assign(g, { x0, x1 }); box.x0 = Math.min(box.x0, x0); box.y0 = Math.min(box.y0, y0); box.x1 = Math.max(box.x1, x1); box.y1 = Math.max(box.y1, y1); most = Math.max(most, all.length); mostC = Math.max(mostC, g.c.length);
    let n = -1; const ends = g.c.map((k) => (n += k.length)); let px = 0, py = 0; const dx = [], dy = [];
    for (const p of all) { dx.push(p.x - px); dy.push(p.y - py); px = p.x; py = p.y; }
    o = Buffer.concat([u16(g.c.length, x0, y0, x1, y1, ...ends, 0), Buffer.from(all.map((p) => p.on)), u16(...dx), u16(...dy)]);
    if (o.length % 4) o = Buffer.concat([o, Buffer.alloc(4 - (o.length % 4))]);
  }
  parts.push(o); loca.push(loca[loca.length - 1] + o.length);
}
T.glyf = Buffer.concat(parts); T.loca = u32(...loca);
T.hmtx = Buffer.concat(glyphs.map((g) => u16(g.w, g.x0)));
const wide = Math.max(...glyphs.map((g) => g.w)), now = Math.floor(Date.UTC(2026, 11, 29) / 1000) + 2082844800;
T.head = Buffer.concat([u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5), u16(0x000b, UPM), u32(0, now, 0, now), u16(box.x0, box.y0, box.x1, box.y1, 1, 8, 2, 1, 0)]);
T.hhea = Buffer.concat([u32(0x00010000), u16(TOP, LOW, 0, wide, 0, 0, box.x1, 1, 0, 0, 0, 0, 0, 0, 0, glyphs.length)]);
T.maxp = Buffer.concat([u32(0x00010000), u16(glyphs.length, most, mostC, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0)]);
const codes = Object.keys(cmap).map(Number).sort((p, q) => p - q);
const segs = [];
for (const c of codes) { const l = segs[segs.length - 1]; if (l && c === l.to + 1 && cmap[c] - c === l.d) l.to = c; else segs.push({ from: c, to: c, d: cmap[c] - c }); }
segs.push({ from: 0xffff, to: 0xffff, d: 1 });
const p2 = 2 ** Math.floor(Math.log2(segs.length));
const sub = Buffer.concat([u16(4, 16 + segs.length * 8, 0, segs.length * 2, p2 * 2, Math.log2(p2), (segs.length - p2) * 2), u16(...segs.map((s) => s.to)), u16(0), u16(...segs.map((s) => s.from)), u16(...segs.map((s) => s.d)), u16(...segs.map(() => 0))]);
T.cmap = Buffer.concat([u16(0, 1, 3, 1), u32(12), sub]);
const pairs = Object.entries(kern).filter(([k]) => cmap[k.codePointAt(0)] && cmap[k.codePointAt(1)]).map(([k, n]) => [cmap[k.codePointAt(0)], cmap[k.codePointAt(1)], n]).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
const kp = 2 ** Math.floor(Math.log2(pairs.length));
T.kern = Buffer.concat([u16(0, 1, 0, 14 + pairs.length * 6, 1, pairs.length, kp * 6, Math.log2(kp), (pairs.length - kp) * 6), ...pairs.map((p) => u16(...p))]);
const strings = { 0: 'Made for the Hive app, 2026', 1: 'Hive Display', 2: 'Regular', 3: 'HiveDisplay-1.0', 4: 'Hive Display', 5: 'Version 1.000', 6: 'HiveDisplay-Regular' };
let at = 0; const rec = [], text = [];
for (const [id, s] of Object.entries(strings)) { const e = Buffer.from(s, 'utf16le').swap16(); rec.push(u16(3, 1, 0x409, id, e.length, at)); at += e.length; text.push(e); }
T.name = Buffer.concat([u16(0, rec.length, 6 + rec.length * 12), ...rec, ...text]);
T.post = Buffer.concat([u32(0x00030000, 0), u16(-110, 90), u32(0, 0, 0, 0, 0)]);
T['OS/2'] = Buffer.concat([u16(4, Math.round(glyphs.reduce((s, g) => s + g.w, 0) / glyphs.length), 700, 5, 0, 600, 600, 0, 75, 600, 600, 0, 350, 90, 280, 0), Buffer.from([2, 0, 8, 0, 0, 0, 0, 0, 0, 0]), u32(0x00000003, 0, 0, 0), Buffer.from('HIVE'), u16(0x0040, codes[0], Math.min(0xffff, codes[codes.length - 1]), TOP, LOW, 0, TOP, -LOW), u32(1, 0), u16(X, CAP, 0, 32, 2)]);

const order = Object.keys(T).sort((p, q) => (p < q ? -1 : 1));
const sum = (buf) => { let s = 0; const q = Buffer.concat([buf, Buffer.alloc((4 - (buf.length % 4)) % 4)]); for (let i = 0; i < q.length; i += 4) s = (s + q.readUInt32BE(i)) >>> 0; return s; };
function sfnt() {
  const n = order.length, e = Math.floor(Math.log2(n)), dir = [u32(0x00010000), u16(n, 16 * 2 ** e, e, n * 16 - 16 * 2 ** e)], body = [];
  let off = 12 + n * 16;
  for (const k of order) { const pad = Buffer.alloc((4 - (T[k].length % 4)) % 4); dir.push(Buffer.from(k.padEnd(4)), u32(sum(T[k]), off, T[k].length)); body.push(T[k], pad); off += T[k].length + pad.length; }
  return Buffer.concat([...dir, ...body]);
}
T.head.writeUInt32BE((0xb1b0afba - sum(sfnt())) >>> 0, 8);
const ttf = sfnt();
fs.writeFileSync(path.join(HERE, 'HiveDisplay.ttf'), ttf);

// WOFF2 with untransformed tables, packed with Node's own Brotli.
const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern'];
const b128 = (n) => { const o = [n & 127]; while ((n >>>= 7)) o.unshift((n & 127) | 128); return Buffer.from(o); };
const dir = Buffer.concat(order.map((k) => Buffer.concat([Buffer.from([KNOWN.indexOf(k) | (k === 'glyf' || k === 'loca' ? 0xc0 : 0)]), b128(T[k].length)])));
const packed = zlib.brotliCompressSync(Buffer.concat(order.map((k) => T[k])), { params: { [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT, [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
const raw = 48 + dir.length + packed.length, len = raw + ((4 - (raw % 4)) % 4);
const w2 = Buffer.concat([Buffer.from('wOF2'), u32(0x00010000, len), u16(order.length, 0), u32(ttf.length, packed.length), u16(1, 0), u32(0, 0, 0, 0, 0), dir, packed, Buffer.alloc(len - raw)]);
fs.writeFileSync(path.join(HERE, 'HiveDisplay.woff2'), w2);
console.log(`${glyphs.length} glyphs, ${pairs.length} pairs, ttf ${ttf.length}, woff2 ${w2.length}, up to ${most} points`);
