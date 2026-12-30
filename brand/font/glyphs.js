'use strict';
// Hive Display: every letter as pen strokes on a 1000-unit grid.
// The idea: round letters are soft, point-up honeycomb cells, dots are small hexagons, stems are as solid as the H in the logo.
const W = 142, CON = 0.82;          // stem width, and how much thinner horizontals are
const h = W / 2, v = (W * CON) / 2; // half a stem, half a bar
const CAP = 700, X = 520, ASC = 740, DESC = -188, OV = 10;
const R = 172;
const CELL = Number(process.env.HIVE_CELL || 0.62); // how soft the honeycomb corners are: 0.5 is a clear cell, 1.1 is nearly round
const SLOPE = 0.56;                 // close to the 30 degrees of a real cell

const n2 = (x) => Math.round(x * 100) / 100;
const pt = (p) => p.map(n2).join(',');
const stroke = (pts, w = W, closed = 0) => `s ${w} ${closed} ${pts.map(([x, y, r]) => pt(r ? [x, y, r * CELL] : [x, y])).join(' ')}`;
const fill = (...pts) => `f ${pts.map(pt).join(' ')}`;
const cut = (...pts) => `c ${pts.map(pt).join(' ')}`;
const keep = (a, b) => `k ${a} ${b}`;
const rect = (x0, y0, x1, y1) => fill([x0, y0], [x1, y0], [x1, y1], [x0, y1]);
const off = (x0, x1) => cut([x0, -900], [x1, -900], [x1, 1200], [x0, 1200]);
const stem = (x, y0, y1, w = W) => rect(x - w / 2, y0, x + w / 2, y1);
const bar = (x0, x1, y, t = 2 * v) => rect(x0, y - t / 2, x1, y + t / 2);
const cellDot = (cx, cy, w = 168) => { const a = w / 2, b = a * 1.13; return fill([cx, cy + b], [cx + a, cy + b / 2], [cx + a, cy - b / 2], [cx, cy - b], [cx - a, cy - b / 2], [cx - a, cy + b / 2]); };

// The centre line of a honeycomb bowl that fills this box.
function cell(x0, x1, y0, y1, r = R, w = W, ov = OV) {
  const hw = w / 2, hv = (w * CON) / 2, L = x0 + hw, Rr = x1 - hw, half = (Rr - L) / 2;
  const drop = Math.min(r, (half / Math.cos(Math.atan(SLOPE))) * 0.9) * 0.135 * CELL;
  const T = y1 + ov - hv + drop, B = y0 - ov + hv - drop, k = half * SLOPE;
  return { L, R: Rr, T, B, cx: (L + Rr) / 2, tk: T - k, bk: B + k, r, w };
}
const ring = (c) => stroke([[c.cx, c.T, c.r], [c.R, c.tk, c.r], [c.R, c.bk, c.r], [c.cx, c.B, c.r], [c.L, c.bk, c.r], [c.L, c.tk, c.r]], c.w, 1);
// A point part of the way along a line.
const on = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const ray = (a, b, y) => { const t = (y - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, y]; };

const G = {}; // name -> { w: advance, ops }
const AIR = 16; // added to every letter, half on each side
const def = (ch, w, ...ops) => { G[ch] = { w, ops: ops.flat() }; };
const SB = 64, RB = 42; // space beside stems and beside bowls

/* ---------- capitals ---------- */
{
  const top = (xl, xr, apex, yApex, base = -120) => stroke([ray([apex, yApex], [xl, 0], base), [apex, yApex, 0], ray([apex, yApex], [xr, 0], base)]);
  def('A', 716, top(88, 628, 358, 640), keep(0, CAP), bar(190, 526, 196), keep(0, CAP));
  def('B', 654, stem(SB + h, 0, CAP),
    stroke([[SB + h, CAP - v], [370, CAP - v, 110], [508, CAP - v - 78, 96], [508, 440, 96], [390, 368, 90], [SB + h, 368]]),
    stroke([[SB + h, 368], [396, 368, 110], [545, 284, 104], [545, v + 84, 104], [396, v, 110], [SB + h, v]]));
  const c = cell(RB, 664, 0, CAP);
  def('C', 672, stroke([on([c.cx, c.T], [c.R, c.tk], 1.0), [c.cx, c.T, c.r], [c.L, c.tk, c.r], [c.L, c.bk, c.r], [c.cx, c.B, c.r], on([c.cx, c.B], [c.R, c.bk], 1.0)]));
  def('D', 706, stem(SB + h, 0, CAP), stroke([[SB + h, CAP - v], [360, CAP - v, 190], [593, CAP - v - 132, 170], [593, v + 132, 170], [360, v, 190], [SB + h, v]]));
  def('E', 590, stem(SB + h, 0, CAP), bar(SB, 546, CAP - v), bar(SB, 508, 352), bar(SB, 546, v));
  def('F', 566, stem(SB + h, 0, CAP), bar(SB, 536, CAP - v), bar(SB, 494, 336));
  const g = cell(RB, 694, 0, CAP);
  def('G', 742, stroke([on([g.cx, g.T], [g.R, g.tk], 0.98), [g.cx, g.T, g.r], [g.L, g.tk, g.r], [g.L, g.bk, g.r], [g.cx, g.B, g.r], [g.R, g.bk, g.r], [g.R, 392]]), bar(376, 694, 334));
  def('H', 706, stem(SB + h, 0, CAP), stem(706 - SB - h, 0, CAP), bar(SB, 706 - SB, 352));
  def('I', 270, stem(135, 0, CAP));
  const j = cell(24, 512, 0, CAP);
  def('J', 574, stroke([[j.R, CAP], [j.R, j.bk, j.r], [j.cx, j.B, j.r], on([j.cx, j.B], [j.L, j.bk], 1.04)]));
  def('K', 682, stem(SB + h, 0, CAP), keep(0, CAP), stroke([ray([190, 250], [560, 700], 150), ray([190, 250], [560, 700], 820)]), stroke([ray([330, 420], [588, 0], 440), ray([330, 420], [588, 0], -120)]), off(-900, SB), keep(0, CAP));
  def('L', 556, stem(SB + h, 0, CAP), bar(SB, 528, v));
  def('M', 838, stem(SB + h, 0, CAP), stem(838 - SB - h, 0, CAP), keep(0, CAP), stroke([ray([419, 236], [150, 700], 860), [419, 236, 0], ray([419, 236], [688, 700], 860)], 138), off(-900, SB), off(838 - SB, 1600), keep(0, CAP));
  def('N', 730, stem(SB + h, 0, CAP), stem(730 - SB - h, 0, CAP), keep(0, CAP), stroke([ray([138, 680], [592, 20], 860), ray([138, 680], [592, 20], -160)], 146), off(-900, SB), off(730 - SB, 1600), keep(0, CAP));
  const o = cell(RB, 726, 0, CAP);
  def('O', 768, ring(o));
  def('P', 640, stem(SB + h, 0, CAP), stroke([[SB + h, CAP - v], [364, CAP - v, 130], [537, CAP - v - 98, 116], [537, 372, 116], [364, 276, 130], [SB + h, 276]]));
  def('Q', 768, ring(o), stroke([[432, 236], [664, -46]], 134));
  def('R', 668, stem(SB + h, 0, CAP), stroke([[SB + h, CAP - v], [368, CAP - v, 130], [541, CAP - v - 98, 116], [541, 382, 116], [368, 288, 130], [SB + h, 288]]), keep(0, CAP), stroke([ray([352, 300], [566, 0], 330), ray([352, 300], [566, 0], -120)]), keep(0, CAP));
  const s = cell(36, 608, 0, CAP, 150, 138);
  def('S', 644, stroke([on([s.cx, s.T], [s.R, s.tk], 1.0), [s.cx, s.T, s.r], [s.L, s.tk, 130], [s.L, 432, 120], [s.R, 268, 120], [s.R, s.bk, 130], [s.cx, s.B, s.r], on([s.cx, s.B], [s.L, s.bk], 1.0)], 138));
  def('T', 612, stem(306, 0, CAP), bar(22, 590, CAP - v));
  const u = cell(SB - 4, 650, 0, CAP);
  def('U', 706, stroke([[u.L, CAP], [u.L, u.bk, u.r], [u.cx, u.B, u.r], [u.R, u.bk, u.r], [u.R, CAP]]));
  const vee = (xl, xr, low, yl, yt) => stroke([ray([low, yl], [xl, yt], yt + 120), [low, yl, 0], ray([low, yl], [xr, yt], yt + 120)]);
  def('V', 704, vee(84, 620, 352, 60, CAP), keep(0, CAP));
  def('W', 1016, vee(82, 508, 290, 60, CAP), vee(508, 934, 726, 60, CAP), keep(0, CAP));
  def('X', 696, stroke([ray([92, 0], [604, 700], -120), ray([92, 0], [604, 700], 820)]), stroke([ray([604, 0], [92, 700], -120), ray([604, 0], [92, 700], 820)]), keep(0, CAP));
  def('Y', 676, stroke([ray([338, 300], [84, 700], 820), [338, 300, 0], ray([338, 300], [592, 700], 820)]), keep(0, CAP), stem(338, 0, 330));
  def('Z', 624, bar(46, 578, CAP - v), bar(40, 584, v), keep(0, CAP), stroke([ray([128, 60], [490, 640], -120), ray([128, 60], [490, 640], 820)]), keep(40, CAP - 40));
}
/* ---------- small letters ---------- */
{
  const r = 150;
  const a = cell(RB - 2, 540, 0, X, r);
  def('a', 602, ring(a), stem(a.R, 0, X));
  def('d', 602, ring(a), stem(a.R, 0, ASC));
  def('q', 602, ring(a), stem(a.R, DESC, X));
  const b = cell(62, 562, 0, X, r);
  def('b', 602, ring(b), stem(b.L, 0, ASC));
  def('p', 602, ring(b), stem(b.L, DESC, X));
  const c = cell(RB - 2, 524, 0, X, r);
  def('c', 524, stroke([on([c.cx, c.T], [c.R, c.tk], 0.98), [c.cx, c.T, r], [c.L, c.tk, r], [c.L, c.bk, r], [c.cx, c.B, r], on([c.cx, c.B], [c.R, c.bk], 0.98)]));
  const e = cell(RB - 2, 546, 0, X, r, 136);
  def('e', 586, stroke([[e.L, 252], [e.R, 252, 0], [e.R, e.tk, r], [e.cx, e.T, r], [e.L, e.tk, r], [e.L, e.bk, r], [e.cx, e.B, r], on([e.cx, e.B], [e.R, e.bk], 1.02)], 136), cut([e.L, 252 - 56], [700, 252 - 56], [700, 252 - 57], [e.L, 252 - 57]));
  G.e.ops.pop();
  def('f', 378, stroke([[164, 0], [164, 612, 120], [262, ASC - v + 6, 110], [364, ASC - v + 6]]), bar(20, 352, X - v));
  const g = cell(RB - 2, 540, 0, X, r);
  def('g', 602, ring(g), stroke([[g.R, X], [g.R, -66, 130], [g.cx + 10, DESC - 10 + v - 8, 150], on([g.cx + 10, DESC - 10 + v - 8], [g.L, -66], 0.98)]));
  const n = cell(62, 536, 0, X, r);
  const arch = (q, down = 0) => stroke([[q.L, q.tk - 30], [q.L, q.tk, 60], [q.cx, q.T, r], [q.R, q.tk, r], [q.R, down]]);
  def('n', 596, stem(n.L, 0, X), arch(n));
  def('h', 596, stem(n.L, 0, ASC), arch(n));
  const m1 = cell(62, 500, 0, X, 136, 138), m2 = cell(362, 800, 0, X, 136, 138);
  def('m', 860, stem(m1.L, 0, X, 138), ...[m1, m2].map((q) => stroke([[q.L, q.tk - 30], [q.L, q.tk, 60], [q.cx, q.T, 136], [q.R, q.tk, 136], [q.R, 0]], 138)));
  def('i', 262, stem(131, 0, X), cellDot(131, 668, 172));
  def('j', 262, stroke([[131, X], [131, -52, 110], [10, DESC + v - 8, 120], [-50, DESC + v - 8]]), cellDot(131, 668, 172));
  def('k', 578, stem(62 + h, 0, ASC), keep(-400, ASC), stroke([ray([170, 160], [470, 520], 90), ray([170, 160], [470, 520], 640)]), stroke([ray([290, 300], [492, 0], 320), ray([290, 300], [492, 0], -120)]), off(-900, 62), keep(0, X));
  def('l', 262, stem(131, 0, ASC));
  const o = cell(RB - 2, 554, 0, X, r);
  def('o', 594, ring(o));
  def('r', 404, stem(62 + h, 0, X), stroke([[n.L, n.tk - 30], [n.L, n.tk, 60], [n.cx, n.T, r], on([n.cx, n.T], [n.R, n.tk], 0.62)]));
  const s = cell(32, 494, 0, X, 110, 124);
  def('s', 526, stroke([on([s.cx, s.T], [s.R, s.tk], 0.98), [s.cx, s.T, 110], [s.L, s.tk, 90], [s.L, 310, 80], [s.R, 210, 80], [s.R, s.bk, 90], [s.cx, s.B, 110], on([s.cx, s.B], [s.L, s.bk], 0.98)], 124));
  def('t', 402, stroke([[160, 672], [160, 128, 120], [262, v - 6, 110], [376, v - 6]]), bar(20, 370, X - v));
  const u = cell(60, 534, 0, X, r);
  def('u', 596, stem(u.R, 0, X), stroke([[u.L, X], [u.L, u.bk, r], [u.cx, u.B, r], [u.R, u.bk, 60], [u.R, u.bk + 30]]));
  const vee = (xl, xr, low, yl) => stroke([ray([low, yl], [xl, X], X + 120), [low, yl, 0], ray([low, yl], [xr, X], X + 120)]);
  def('v', 578, vee(82, 496, 289, 56), keep(0, X));
  def('w', 838, vee(80, 420, 247, 56), vee(418, 758, 591, 56), keep(0, X));
  def('x', 568, stroke([ray([90, 0], [478, X], -120), ray([90, 0], [478, X], 640)]), stroke([ray([478, 0], [90, X], -120), ray([478, 0], [90, X], 640)]), keep(0, X));
  def('y', 578, stroke([ray([289, 56], [82, X], X + 120), [289, 56, 0], ray([289, 56], [496, X], X + 120)]), keep(0, X), stroke([ray([289, 56], [496, X], X + 120), ray([289, 56], [496, X], DESC - 120)]), keep(DESC, X));
  def('z', 510, bar(40, 470, X - v), bar(36, 474, v), keep(0, X), stroke([ray([124, 56], [384, 464], -120), ray([124, 56], [384, 464], 640)]), keep(40, X - 40));
}
/* ---------- numbers: all the same width, so columns line up ---------- */
{
  const D = 612, o = cell(34, 578, 0, CAP, 165);
  def('0', D, ring(o));
  def('1', D, stem(338, 0, CAP), keep(0, CAP), stroke([[338, 640], [118, 500]], 138), keep(0, CAP));
  def('2', D, stroke([on([o.cx, o.T], [o.L, o.tk], 1.02), [o.cx, o.T, 165], [o.R - 8, o.tk, 150], [o.R - 8, 440, 130], ray([o.R - 8, 440], [120, 70], 40)]), off(-900, 48), keep(40, 760), bar(48, 566, v));
  const t = cell(36, 566, 0, CAP, 140, 136);
  def('3', D, stroke([on([t.cx, t.T], [t.L, t.tk], 1.0), [t.cx, t.T, 140], [t.R - 22, t.tk, 116], [t.R - 22, 442, 100], [t.cx + 26, 366, 84], [210, 366]], 136), stroke([[210, 366], [t.cx + 26, 366, 84], [t.R, 284, 110], [t.R, t.bk, 116], [t.cx, t.B, 140], on([t.cx, t.B], [t.L, t.bk], 1.0)], 136));
  def('4', D, stem(424, 0, CAP), keep(0, CAP), stroke([ray([112, 210], [400, 700], -100), ray([112, 210], [400, 700], 860)]), keep(150, CAP), bar(40, 580, 208));
  def('5', D, bar(92, 540, CAP - v), stem(92 + 68, 330, CAP, 136), stroke([[140, 402], [330, 402, 110], [t.R + 4, 312, 120], [t.R + 4, t.bk, 120], [t.cx, t.B, 140], on([t.cx, t.B], [t.L, t.bk], 1.0)], 136));
  const six = cell(36, 576, 0, 452, 150, 138);
  def('6', D, ring(six), stroke([[six.L, 240], [six.L, 420, 170], [430, CAP + 30]], 138), keep(-20, CAP));
  def('7', D, bar(40, 572, CAP - v), keep(0, CAP), stroke([ray([224, 0], [486, 640], -120), ray([224, 0], [486, 640], 820)]), keep(0, CAP - 30));
  const e1 = cell(64, 548, 336, CAP, 126, 130), e2 = cell(34, 578, 0, 412, 140, 134);
  def('8', D, ring(e1), ring(e2));
  G['9'] = { w: D, ops: G['6'].ops, turn: [D, CAP] };
}
/* ---------- marks ---------- */
{
  const q = 176, lo = q * 0.565;
  def(' ', 236);
  def('.', 244, cellDot(122, lo, q));
  def(',', 244, cellDot(122, lo, q), fill([60, 60], [206, 60], [206, 50], [118, -126], [28, -126]));
  def(':', 252, cellDot(126, lo, q), cellDot(126, 420, q));
  def(';', 252, cellDot(126, 420, q), cellDot(126, lo, q), fill([64, 60], [210, 60], [210, 50], [122, -126], [32, -126]));
  def('!', 272, cellDot(136, lo, q), fill([62, CAP], [210, CAP], [192, 262], [80, 262]));
  const c = cell(24, 520, 210, CAP, 150, 138);
  def('?', 540, cellDot(262, lo, q), stroke([on([c.cx, c.T], [c.L, c.tk], 1.0), [c.cx, c.T, 150], [c.R, c.tk, 130], [c.R, 486, 110], [262, 372, 80], [262, 250]], 138));
  def("'", 232, fill([44, CAP + 20], [188, CAP + 20], [168, 450], [64, 450]));
  def('"', 420, fill([44, CAP + 20], [188, CAP + 20], [168, 450], [64, 450]), fill([232, CAP + 20], [376, CAP + 20], [356, 450], [252, 450]));
  def('-', 400, bar(50, 350, 268));
  def('_', 540, bar(0, 540, -90, 100));
  def('+', 580, bar(50, 530, 330), stem(290, 330 - 240 * 0.92, 330 + 240 * 0.92, 130));
  def('=', 580, bar(50, 530, 430), bar(50, 530, 230));
  def('/', 470, stroke([ray([70, -60], [400, 760], -200), ray([70, -60], [400, 760], 900)], 128), keep(-60, 760));
  def('\\', 470, stroke([ray([400, -60], [70, 760], -200), ray([400, -60], [70, 760], 900)], 128), keep(-60, 760));
  def('|', 260, stem(130, -140, 800, 122));
  def('(', 360, stroke([[330, 800], [130, 640, 160], [130, 20, 160], [330, -140]], 128));
  def(')', 360, stroke([[30, 800], [230, 640, 160], [230, 20, 160], [30, -140]], 128));
  def('[', 366, stem(126, -130, 790, 128), bar(62, 330, 738, 104), bar(62, 330, -78, 104));
  def(']', 366, stem(240, -130, 790, 128), bar(36, 304, 738, 104), bar(36, 304, -78, 104));
  def('{', 400, stroke([[372, 738], [200, 738, 90], [200, 420, 80], [70, 330, 40], [200, 240, 80], [200, -78, 90], [372, -78]], 122));
  def('}', 400, stroke([[28, 738], [200, 738, 90], [200, 420, 80], [330, 330, 40], [200, 240, 80], [200, -78, 90], [28, -78]], 122));
  def('<', 560, stroke([[500, 560], [120, 330, 0], [500, 100]], 128));
  def('>', 560, stroke([[60, 560], [440, 330, 0], [60, 100]], 128));
  def('*', 460, ...[0, 60, 120].map((d) => { const a = ((d + 90) * Math.PI) / 180; return stroke([[230 - 190 * Math.cos(a), 540 - 190 * Math.sin(a)], [230 + 190 * Math.cos(a), 540 + 190 * Math.sin(a)]], 104); }));
  def('#', 690, ...[250, 470].map((x) => stroke([[x - 70, 0], [x + 50, CAP]], 108)), keep(0, CAP), bar(40, 650, 470, 104), bar(40, 650, 230, 104));
  def('%', 860, ring(cell(30, 400, 330, CAP, 90, 112)), ring(cell(460, 830, 0, 370, 90, 112)), keep(-20, 720), stroke([ray([230, 0], [630, 700], -100), ray([230, 0], [630, 700], 800)], 100), keep(0, CAP));
  G['$'] = { w: 644, ops: [...G.S.ops, stem(322, 660, 800, 112), stem(322, -100, 40, 112)] };
  def('&', 740, stroke([ray([690, 0], [200, 560], -80), [214, 520, 110], [214, 590, 90], [330, 660, 80], [446, 590, 90], [446, 500, 90], [116, 300, 120], [116, 140, 120], [310, 50, 130], [520, 120, 130], [640, 360]], 128), keep(0, 720));
  def('@', 900, stroke([[640, 40], [450, -30, 200], [90, 130, 200], [90, 500, 200], [450, 700, 200], [810, 500, 200], [810, 270, 90], [720, 200, 80], [640, 250, 70], [640, 480]], 96), stroke([[450, 494, 90], [588, 412, 90], [588, 268, 90], [450, 190, 90], [312, 268, 90], [312, 412, 90]], 96, 1));
  def('^', 500, stroke([[60, 440], [250, 680, 0], [440, 440]], 118));
  def('`', 340, fill([40, 760], [200, 760], [290, 600], [170, 600]));
  def('~', 560, stroke([[50, 270], [170, 380, 90], [390, 260, 90], [510, 370]], 118));
  def('\u2013', 560, bar(30, 530, 268));
  def('\u2014', 900, bar(30, 870, 268));
  const tick = (x, y, up) => (up ? [cellDot(x, y - 70, 150), fill([x - 75, y - 70], [x + 45, y - 70], [x + 84, y + 60], [x + 2, y + 60])] : [cellDot(x, y, 150), fill([x - 45, y], [x + 75, y], [x - 2, y - 130], [x - 84, y - 130])]);
  def('\u2019', 244, tick(130, 650)); def('\u2018', 244, tick(114, 650, 1)); def('\u201d', 430, tick(130, 650), tick(316, 650)); def('\u201c', 430, tick(114, 650, 1), tick(300, 650, 1));
  def('\u2026', 720, cellDot(122, lo, q), cellDot(360, lo, q), cellDot(598, lo, q));
  def('\u2022', 330, cellDot(165, 330, 230)); def('\u00b7', 244, cellDot(122, 330, q));
  def('\u00d7', 540, stroke([[90, 150], [450, 510]], 122), stroke([[450, 150], [90, 510]], 122));
  def('\u2192', 760, bar(50, 620, 330), stroke([[430, 570], [660, 330, 0], [430, 90]], 128)); def('\u2190', 760, bar(140, 710, 330), stroke([[330, 570], [100, 330, 0], [330, 90]], 128));
  def('\u2b22', 780, cellDot(390, 350, 640)); // the solid honeycomb cell itself
  def('\u00a3', 640, stroke([[560, 560], [420, 642, 130], [250, 560, 120], [250, 220, 120], [120, 60]], 134), bar(60, 470, 340, 104), bar(56, 584, v), keep(0, 720));
  const eu = cell(80, 660, 0, CAP);
  def('\u20ac', 680, stroke([on([eu.cx, eu.T], [eu.R, eu.tk], 0.95), [eu.cx, eu.T, 172], [eu.L, eu.tk, 172], [eu.L, eu.bk, 172], [eu.cx, eu.B, 172], on([eu.cx, eu.B], [eu.R, eu.bk], 0.95)], 132), bar(16, 500, 426, 92), bar(16, 470, 274, 92));
  def('\u00a9', 820, ring(cell(30, 790, 0, CAP, 200, 84)), stroke([[534, 440], [410, 506, 80], [292, 440, 80], [292, 260, 80], [410, 194, 80], [534, 260]], 88));
}
/* ---------- accents ---------- */
{
  const mark = {
    acute: (x, y) => [fill([x - 60, y], [x + 40, y], [x + 140, y + 150], [x - 14, y + 150])],
    grave: (x, y) => [fill([x + 60, y], [x - 40, y], [x - 140, y + 150], [x + 14, y + 150])],
    hat: (x, y) => [stroke([[x - 140, y + 8], [x, y + 128, 0], [x + 140, y + 8]], 92), keep(y - 200, y + 190)],
    dots: (x, y) => [cellDot(x - 96, y + 76, 134), cellDot(x + 96, y + 76, 134)],
    wave: (x, y) => [stroke([[x - 150, y + 28], [x - 66, y + 104, 60], [x + 66, y + 36, 60], [x + 150, y + 112]], 88)],
    ring: (x, y) => [ring(cell(x - 104, x + 104, y - 6, y + 178, 46, 62, 0))],
    tail: (x) => [stroke([[x + 6, 30], [x + 6, -56, 40], [x + 60, -96, 40], [x - 90, -170]], 84)],
    slash: () => [],
  };
  G['\u0131'] = { w: 262, ops: G.i.ops.slice(0, 1) };
  const list = { acute: '\u00e1\u00e9\u00ed\u00f3\u00fa\u00fd\u00c1\u00c9\u00cd\u00d3\u00da\u00dd', grave: '\u00e0\u00e8\u00ec\u00f2\u00f9\u00c0\u00c8\u00cc\u00d2\u00d9', hat: '\u00e2\u00ea\u00ee\u00f4\u00fb\u00c2\u00ca\u00ce\u00d4\u00db', dots: '\u00e4\u00eb\u00ef\u00f6\u00fc\u00ff\u00c4\u00cb\u00cf\u00d6\u00dc', wave: '\u00e3\u00f1\u00f5\u00c3\u00d1\u00d5', ring: '\u00e5\u00c5', tail: '\u00e7\u00c7' };
  for (const [m, chars] of Object.entries(list)) for (const ch of chars) {
    const base = ch.normalize('NFD')[0], g = G[base === 'i' ? '\u0131' : base], up = base === base.toUpperCase();
    G[ch] = { w: g.w, ops: [...g.ops, keep(-900, 1200), ...mark[m](g.w / 2 + (m === 'tail' ? 10 : 0), up ? 750 : 572)] };
  }
  G['\u00f8'] = { w: G.o.w, ops: [...G.o.ops, keep(-900, 1200), stroke([[60, -50], [534, 570]], 84)] };
  G['\u00d8'] = { w: G.O.w, ops: [...G.O.ops, keep(-900, 1200), stroke([[90, -50], [678, 750]], 92)] };
  const s = cell(40, 560, 0, X, 120, 130);
  G['\u00df'] = { w: 610, ops: [stroke([[62 + h, 0], [62 + h, 600, 130], [300, 690, 120], [450, 610, 110], [450, 500, 100], [340, 412, 60], [500, 290, 110], [s.R, 160, 110], [420, 56, 110], [280, 56]], 134)] };
}

/* ---------- pairs that need to sit closer ---------- */
const kern = {};
const pull = (a, b, n) => { for (const x of a) for (const y of b) kern[x + y] = n; };
pull('AÀÁÂÄÃÅ', 'VWY', -56); pull('VWY', 'AÀÁÂÄÃÅ', -56); pull('AÀÁÂÄÃÅL', 'T', -62); pull('T', 'AÀÁÂÄÃÅ', -62); pull('L', 'VWY', -62);
pull('T', 'aceogqsdmnpruvwxyz', -58); pull('VY', 'aceogqsd', -44); pull('W', 'aceogqsd', -26); pull('Y', 'mnpru', -30); pull('F', 'aceoA', -30); pull('PF', '.,', -90); pull('TVWY', '.,', -90); pull('P', 'A', -46);
pull('r', '.,', -56); pull('vwy', '.,', -52); pull('AR', 'vwy', -16); pull('KX', 'OCGQoceaq', -26); pull('kx', 'oceadgq', -18); pull('r', 'aceodgq', -10); pull('oebp', 'vwxy', -10); pull('vwy', 'oceadgq', -12); pull('f', '.,', -40); pull('L', "'\u2019\"", -80); pull('DO', 'AVWXYT', -20); pull('AVWXY', 'OCGQ', -20);

module.exports = { G, kern, AIR, CON, CAP, X, ASC, DESC };
