// Yatzy zu zweit: QR codes for playing on two phones without internet. Draws a code and finds
// one in a camera picture. Safari on the iPhone can't read QR codes by itself, and the app must
// work offline, so it brings its own.
//
// Only what the app needs: text as bytes, error correction level M, versions 1 to 15.
// tests/qr.test.mjs checks it with `node --test`.

const MAX_VERSION = 15;
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24];   // check bytes per block, level M
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];
const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
  (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0
];

// ---------- arithmetic in GF(256) ----------
const EXP = new Uint8Array(510), LOG = new Uint8Array(256);
for (let i = 0, v = 1; i < 255; i++){ EXP[i] = EXP[i + 255] = v; LOG[v] = i; v = v << 1 ^ (v & 128 ? 0x11d : 0); }
const mul = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
const inv = a => EXP[255 - LOG[a]];

function checkBytes(data, n){
  let gen = [1];
  for (let i = 0; i < n; i++){
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rem = new Array(n).fill(0);
  for (const b of data){
    const f = b ^ rem.shift();
    rem.push(0);
    for (let j = 0; j < n; j++) rem[j] ^= mul(gen[j + 1], f);
  }
  return rem;
}
// Repairs up to n/2 wrong bytes in place; false when there are more.
function repair(block, n){
  const at = (poly, x) => poly.reduceRight((acc, c) => mul(acc, x) ^ c, 0);   // poly[0] is the constant term
  const syn = Array.from({length: n}, (_, i) => block.reduce((acc, b) => mul(acc, EXP[i]) ^ b, 0));
  if (syn.every(x => !x)) return true;
  let loc = [1], old = [1], L = 0, m = 1, b = 1;   // Berlekamp–Massey: where are the errors?
  for (let i = 0; i < n; i++){
    let d = syn[i];
    for (let j = 1; j <= L; j++) d ^= mul(loc[j] || 0, syn[i - j]);
    if (!d){ m++; continue; }
    const f = mul(d, inv(b)), next = loc.slice();
    old.forEach((c, j) => { next[j + m] = (next[j + m] || 0) ^ mul(f, c); });
    if (2 * L <= i){ old = loc; b = d; L = i + 1 - L; m = 1; } else m++;
    loc = Array.from(next, c => c || 0);
  }
  if (2 * L > n) return false;
  const omega = Array.from({length: n}, (_, i) => loc.slice(0, i + 1).reduce((acc, c, j) => acc ^ mul(c, syn[i - j]), 0));
  let found = 0;
  for (let i = 0; i < block.length; i++){
    const x = EXP[(block.length - 1 - i) % 255], xi = inv(x);
    if (at(loc, xi)) continue;
    let slope = 0;
    for (let j = 1; j < loc.length; j += 2) slope ^= mul(loc[j], j === 1 ? 1 : EXP[LOG[xi] * (j - 1) % 255]);
    if (!slope) return false;
    block[i] ^= mul(x, mul(at(omega, xi), inv(slope)));
    found++;
  }
  return found === L && syn.every((_, i) => !block.reduce((acc, c) => mul(acc, EXP[i]) ^ c, 0));
}

// ---------- the fixed parts of a code ----------
function alignments(v){
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, size = v * 4 + 17;
  return [6, ...Array.from({length: n - 1}, (_, i) => size - 7 - step * (n - 2 - i))];
}
const rawBytes = v => {
  let bits = (16 * v + 128) * v + 64;
  if (v >= 2){ const n = Math.floor(v / 7) + 2; bits -= (25 * n - 10) * n - 55; if (v >= 7) bits -= 36; }
  return bits >> 3;
};
const layouts = [];
// dark: the module is dark; fixed: it belongs to a pattern, not to the data
function layout(v){
  if (layouts[v]) return layouts[v];
  const size = v * 4 + 17, dark = new Uint8Array(size * size), fixed = new Uint8Array(size * size);
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < size && y < size){ dark[y * size + x] = on ? 1 : 0; fixed[y * size + x] = 1; } };
  for (let i = 0; i < size; i++){ set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++){ const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  const al = alignments(v), last = al.length - 1;
  al.forEach((cx, i) => al.forEach((cy, j) => {
    if ((!i && !j) || (!i && j === last) || (i === last && !j)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  for (const copy of formatSpots(size)) for (const [x, y] of copy) set(x, y, false);
  set(8, size - 8, true);
  if (v >= 7){
    let rem = v;
    for (let i = 0; i < 12; i++) rem = rem << 1 ^ (rem >>> 11) * 0x1f25;
    const bits = v << 12 | rem;
    for (let i = 0; i < 18; i++){ const a = size - 11 + i % 3, b = Math.floor(i / 3); set(a, b, bits >>> i & 1); set(b, a, bits >>> i & 1); }
  }
  return layouts[v] = {size, dark, fixed};
}
// Where the 15 format bits (which mask) stand, twice.
function formatSpots(size){
  const a = [], b = [];
  for (let i = 0; i < 15; i++){
    a.push(i < 6 ? [8, i] : i < 8 ? [8, i + 1] : i === 8 ? [7, 8] : [14 - i, 8]);
    b.push(i < 8 ? [size - 1 - i, 8] : [8, size - 15 + i]);
  }
  return [a, b];
}
function formatBits(mask){   // level M is 00
  let rem = mask;
  for (let i = 0; i < 10; i++) rem = rem << 1 ^ (rem >>> 9) * 0x537;
  return (mask << 10 | rem) ^ 0x5412;
}
// The data modules in their zigzag order, from the bottom right.
function dataSpots({size, fixed}){
  const out = [];
  for (let right = size - 1; right >= 1; right -= 2){
    if (right === 6) right = 5;
    const up = (right + 1 & 2) === 0;
    for (let k = 0; k < size; k++) for (let j = 0; j < 2; j++){
      const x = right - j, y = up ? size - 1 - k : k;
      if (!fixed[y * size + x]) out.push(y * size + x);
    }
  }
  return out;
}
// How the bytes are split into blocks: the first ones are one data byte shorter.
function blocksOf(v){
  const raw = rawBytes(v), n = BLOCKS[v], short = Math.floor(raw / n), longFrom = n - raw % n;
  return Array.from({length: n}, (_, i) => short - ECC[v] + (i >= longFrom ? 1 : 0));
}

// ---------- drawing ----------
// Returns {size, dark}: dark[y * size + x] is 1 for a dark module.
export function encode(text){
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1;
  while (v <= MAX_VERSION && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > (rawBytes(v) - ECC[v] * BLOCKS[v]) * 8) v++;
  if (v > MAX_VERSION) throw new Error('too long for a QR code');
  const room = rawBytes(v) - ECC[v] * BLOCKS[v], bits = [];
  const put = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push(value >>> i & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);

  let at = 0;
  const parts = blocksOf(v).map(n => data.slice(at, at += n)), checks = parts.map(p => checkBytes(p, ECC[v]));
  const all = [];
  for (let i = 0; i < parts[parts.length - 1].length; i++) for (const p of parts) if (i < p.length) all.push(p[i]);
  for (let i = 0; i < ECC[v]; i++) for (const c of checks) all.push(c[i]);

  const base = layout(v), {size} = base, spots = dataSpots(base);
  let best = null;
  MASKS.forEach((mask, m) => {
    const dark = base.dark.slice();
    spots.forEach((p, i) => { dark[p] = (i < all.length * 8 ? all[i >> 3] >>> 7 - (i & 7) & 1 : 0) ^ (mask(p % size, Math.floor(p / size)) ? 1 : 0); });
    const f = formatBits(m);
    for (const copy of formatSpots(size)) copy.forEach(([x, y], i) => { dark[y * size + x] = f >>> i & 1; });
    const cost = penalty(dark, size);
    if (!best || cost < best.cost) best = {size, dark, cost};
  });
  return {size: best.size, dark: best.dark};
}
// The standard's rules for a code that is easy to read: no long runs, blocks or false corners.
function penalty(dark, size){
  let cost = 0, total = 0;
  const lines = [];
  for (let i = 0; i < size; i++){
    let row = '', col = '';
    for (let j = 0; j < size; j++){ row += dark[i * size + j]; col += dark[j * size + i]; total += dark[i * size + j]; }
    lines.push(row, col);
  }
  for (const l of lines){
    for (const run of l.match(/0{5,}|1{5,}/g) || []) cost += run.length - 2;
    for (let i = 0; i + 11 <= size; i++){ const s = l.substr(i, 11); if (s === '10111010000' || s === '00001011101') cost += 40; }
  }
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++){
    const s = dark[y * size + x] + dark[y * size + x - 1] + dark[(y - 1) * size + x] + dark[(y - 1) * size + x - 1];
    if (s === 0 || s === 4) cost += 3;
  }
  return cost + Math.floor(Math.abs(total * 20 / (size * size) - 10)) * 10;
}

// ---------- reading ----------
// A picture as RGBA bytes (canvas getImageData). Returns the text, or null.
export function decode(rgba, w, h){
  const grey = new Uint8Array(w * h);
  for (let i = 0; i < grey.length; i++) grey[i] = rgba[i * 4] * 77 + rgba[i * 4 + 1] * 151 + rgba[i * 4 + 2] * 28 >> 8;
  // Light and shadow differ across a picture, so each pixel is compared with its surroundings.
  // Two sizes of surroundings: large for a code that fills the picture, small for uneven light.
  const sums = integral(grey, w, h);
  for (const part of [4, 9]){
    const text = search(threshold(grey, sums, w, h, Math.max(12, Math.round(Math.min(w, h) / part / 2))), w, h);
    if (text !== null) return text;
  }
  return null;
}
function integral(grey, w, h){
  const sums = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++){
    row += grey[y * w + x];
    sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
  }
  return sums;
}
function threshold(grey, sums, w, h, r){
  const dark = new Uint8Array(w * h), W = w + 1;
  for (let y = 0; y < h; y++){
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++){
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = sums[y1 * W + x1] - sums[y0 * W + x1] - sums[y1 * W + x0] + sums[y0 * W + x0];
      if (grey[y * w + x] * (x1 - x0) * (y1 - y0) < sum * 0.92) dark[y * w + x] = 1;
    }
  }
  return dark;
}
function search(dark, w, h){
  const img = {dark, w, h, at: (x, y) => x >= 0 && y >= 0 && x < w && y < h ? dark[(y | 0) * w + (x | 0)] : 0};
  for (const corners of triples(finders(img))){
    const text = readAt(img, corners);
    if (text !== null) return text;
  }
  return null;
}
// The three big corner squares: along any line through the middle dark and light alternate 1:1:3:1:1.
const looksRight = (c, loose = 0.5) => {
  const m = (c[0] + c[1] + c[2] + c[3] + c[4]) / 7;
  return m >= 1 && Math.abs(c[2] - 3 * m) < 3 * m * loose && [0, 1, 3, 4].every(i => Math.abs(c[i] - m) < m * loose + 0.6);
};
// Walks from a point both ways along (dx, dy); returns the five runs and how far the middle is off.
function cross(img, x, y, dx, dy){
  const limit = Math.max(img.w, img.h), runs = [0, 0, 0, 0, 0], inside = (px, py) => px >= 0 && py >= 0 && px < img.w && py < img.h;
  if (!img.at(x, y)) return null;
  const go = (sign, order) => {
    let px = x + (sign > 0 ? dx : 0), py = y + (sign > 0 ? dy : 0), want = 1;
    for (const i of order){
      while (inside(px, py) && img.at(px, py) === want && runs[i] < limit){ runs[i]++; px += sign * dx; py += sign * dy; }
      want ^= 1;
    }
  };
  go(-1, [2, 1, 0]);
  const before = runs[2];
  go(1, [2, 3, 4]);
  return {runs, total: runs[0] + runs[1] + runs[2] + runs[3] + runs[4], off: (runs[2] - before - before) / 2 + 0.5};
}
function finders(img){
  const {dark, w, h} = img, found = [];
  for (let y = 1; y < h; y += 2){
    const edges = [];   // where the colour changes; the first run is light
    for (let x = 0, last = 0; x < w; x++) if (dark[y * w + x] !== last){ edges.push(x); last ^= 1; }
    edges.push(w);
    for (let i = 0; i + 5 < edges.length; i += 2){
      const c = [0, 1, 2, 3, 4].map(k => edges[i + k + 1] - edges[i + k]);
      if (!looksRight(c)) continue;
      let cx = edges[i + 2] + c[2] / 2, cy = y + 0.5;
      const v = cross(img, cx, cy, 0, 1);
      if (!v || !looksRight(v.runs, 0.6)) continue;
      cy = y + v.off;
      const z = cross(img, cx, cy, 1, 0);
      if (!z || !looksRight(z.runs, 0.6)) continue;
      cx = Math.floor(cx) + z.off;
      const size = (v.total + z.total) / 14;
      const same = found.find(f => Math.hypot(f.x - cx, f.y - cy) < size * 2.5 && f.size / size < 1.6 && size / f.size < 1.6);
      if (same){ const n = same.n++; same.x = (same.x * n + cx) / same.n; same.y = (same.y * n + cy) / same.n; same.size = (same.size * n + size) / same.n; }
      else found.push({x: cx, y: cy, size, n: 1});
    }
  }
  return found.sort((a, b) => b.n - a.n).slice(0, 12);
}
// Three squares that form a right angle with two sides about as long: [top left, top right, bottom left].
function triples(f){
  const out = [];
  for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) for (let k = j + 1; k < f.length; k++){
    const p = [f[i], f[j], f[k]], sizes = p.map(q => q.size);
    if (Math.max(...sizes) > Math.min(...sizes) * 1.8) continue;
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const far = [d(p[1], p[2]), d(p[0], p[2]), d(p[0], p[1])], c = Math.max(...far), o = far.indexOf(c);
    const tl = p[o];
    let [tr, bl] = p.filter((_, x) => x !== o);
    const a = d(tl, tr), b = d(tl, bl);
    const bend = Math.abs(c * c / (a * a + b * b) - 1), skew = Math.max(a, b) / Math.min(a, b) - 1;
    if (bend > 0.45 || skew > 0.8 || Math.min(a, b) < 10 * Math.min(...sizes)) continue;
    if ((tr.x - tl.x) * (bl.y - tl.y) - (tr.y - tl.y) * (bl.x - tl.x) < 0) [tr, bl] = [bl, tr];
    out.push({p: [tl, tr, bl], cost: bend + skew + Math.max(...sizes) / Math.min(...sizes) - 1 - p.reduce((x, q) => x + Math.min(q.n, 10), 0) / 60});
  }
  return out.sort((a, b) => a.cost - b.cost).slice(0, 6).map(t => t.p);
}
function readAt(img, [tl, tr, bl]){
  // module size along an edge, measured on both its corner squares
  const along = (a, b) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y), dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
    const m = [a, b].map(q => cross(img, q.x, q.y, dx, dy)).filter(Boolean).map(r => r.total / 7);
    return m.length ? len / (m.reduce((x, y) => x + y, 0) / m.length) : 0;
  };
  const guess = (along(tl, tr) + along(tl, bl)) / 2 + 7, near = Math.round((guess - 17) / 4);
  for (const v of [near, near + (guess > near * 4 + 17 ? 1 : -1), near + (guess > near * 4 + 17 ? -1 : 1), near + 2, near - 2]){
    if (v < 1 || v > MAX_VERSION) continue;
    const size = v * 4 + 17, n = size - 7;
    const u = {x: (tr.x - tl.x) / n, y: (tr.y - tl.y) / n}, t = {x: (bl.x - tl.x) / n, y: (bl.y - tl.y) / n};
    const flat = {x: tr.x + bl.x - tl.x, y: tr.y + bl.y - tl.y};
    const fourth = v === 1 ? [] : anchors(img, {x: flat.x - 3 * (u.x + t.x), y: flat.y - 3 * (u.y + t.y)}, u, t).map(a => ({...a, m: size - 6.5}));
    for (const q of [...fourth, {...flat, m: size - 3.5}]){
      const map = project([[3.5, 3.5], [size - 3.5, 3.5], [3.5, size - 3.5], [q.m, q.m]], [tl, tr, bl, q]);
      const text = map && read(img, v, map);
      if (text !== null && text !== undefined && text !== false) return text;
    }
  }
  return null;
}
// The small square near the fourth corner: the best few places around where it should be.
function anchors(img, from, u, t){
  const hits = [];
  for (const s of [1, 0.85, 1.18]) for (let a = -7; a <= 7; a += 0.5) for (let b = -7; b <= 7; b += 0.5){
    const x = from.x + a * u.x + b * t.x, y = from.y + a * u.y + b * t.y;
    if (!img.at(x, y)) continue;
    let ok = 0;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++)
      if (img.at(x + s * (i * u.x + j * t.x), y + s * (i * u.y + j * t.y)) === (Math.max(Math.abs(i), Math.abs(j)) !== 1 ? 1 : 0)) ok++;
    if (ok >= 21) hits.push({x, y, ok: ok - Math.hypot(a, b) / 8});
  }
  hits.sort((p, q) => q.ok - p.ok);
  const out = [], apart = Math.hypot(u.x, u.y) * 1.5;
  for (const p of hits){
    if (out.some(q => Math.hypot(p.x - q.x, p.y - q.y) < apart)) continue;
    // centre it on its middle module
    let {x, y} = p;
    for (const d of [u, t, u, t]){
      const step = v => { let k = 0; while (k < 30 && img.at(x + v * k * d.x / 10, y + v * k * d.y / 10)) k++; return k; };
      const shift = (step(1) - step(-1)) / 20;
      if (Math.abs(shift) < 1){ x += shift * d.x; y += shift * d.y; }
    }
    out.push({x, y});
    if (out.length === 4) break;
  }
  return out;
}
// The perspective map that takes four points of the code to four points of the picture.
function project(from, to){
  const A = [];
  from.forEach(([x, y], i) => {
    const X = to[i].x, Y = to[i].y;
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X, X], [0, 0, 0, x, y, 1, -x * Y, -y * Y, Y]);
  });
  for (let c = 0; c < 8; c++){
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-9) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) if (r !== c){ const f = A[r][c] / A[c][c]; if (f) for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k]; }
  }
  const m = A.map((row, i) => row[8] / row[i]);
  return (x, y) => { const d = m[6] * x + m[7] * y + 1; return [(m[0] * x + m[1] * y + m[2]) / d, (m[3] * x + m[4] * y + m[5]) / d]; };
}
function read(img, v, map){
  const base = layout(v), {size} = base, bits = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++){
    let n = 0;
    for (const [dx, dy] of [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.5, 0.3], [0.5, 0.7]]) n += img.at(...map(x + dx, y + dy));
    bits[y * size + x] = n >= 3 ? 1 : 0;
  }
  let mask = -1, least = 4;
  for (const copy of formatSpots(size)){
    const f = copy.reduce((acc, [x, y], i) => acc | bits[y * size + x] << i, 0);
    for (let m = 0; m < 8; m++){
      let d = f ^ formatBits(m), n = 0;
      while (d){ n += d & 1; d >>>= 1; }
      if (n < least){ least = n; mask = m; }
    }
  }
  if (mask < 0) return null;
  const all = new Uint8Array(rawBytes(v));
  dataSpots(base).forEach((p, i) => {
    if (i < all.length * 8 && bits[p] ^ (MASKS[mask](p % size, Math.floor(p / size)) ? 1 : 0)) all[i >> 3] |= 128 >> (i & 7);
  });
  const lens = blocksOf(v), parts = lens.map(() => []);
  let at = 0;
  for (let i = 0; i < lens[lens.length - 1]; i++) parts.forEach((p, b) => { if (i < lens[b]) p.push(all[at++]); });
  for (let i = 0; i < ECC[v]; i++) for (const p of parts) p.push(all[at++]);
  const data = [];
  for (const [b, p] of parts.entries()){
    if (!repair(p, ECC[v])) return null;
    data.push(...p.slice(0, lens[b]));
  }
  let pos = 0;
  const take = n => { let x = 0; while (n--){ x = x << 1 | (data[pos >> 3] >>> 7 - (pos & 7) & 1); pos++; } return x; };
  if (take(4) !== 4) return null;   // only text as bytes, as encode() writes it
  const len = take(v < 10 ? 8 : 16);
  if (pos + len * 8 > data.length * 8) return null;
  return new TextDecoder().decode(Uint8Array.from({length: len}, () => take(8)));
}
