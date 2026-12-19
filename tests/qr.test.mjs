// Run with: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode } from '../qr.js';

// A picture of the code: `k` pixels per module, turned by `turn` degrees and leaning (perspective).
function picture(text, {k = 6, turn = 0, lean = 0, light = () => 1} = {}){
  const {size, dark} = encode(text), W = Math.ceil((size + 8) * k * 1.5), px = new Uint8ClampedArray(W * W * 4);
  const a = turn * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++){
    const X = (x + 0.5 - W / 2) / k, Y = (y + 0.5 - W / 2) / k, d = 1 + lean * X / size;
    const u = Math.floor((X * cos + Y * sin) / d + size / 2), v = Math.floor((Y * cos - X * sin) / d + size / 2);
    const g = (u >= 0 && v >= 0 && u < size && v < size && dark[v * size + u] ? 30 : 235) * light(x / W, y / W);
    px.set([g, g, g, 255], (y * W + x) * 4);
  }
  return [px, W, W];
}
const TEXT = 'YATZY1|raum-k3x9q2mf7a1b|tpa3f2|0|1|21|Zoë 🥦|Brokkoli|05|389G-IC-F---N--';

test('a code reads back, in every size the app draws', () => {
  for (let n = 1; n <= 340; n += 18) assert.equal(decode(...picture(TEXT.repeat(6).slice(0, n), {k: 3})), TEXT.repeat(6).slice(0, n), `${n} characters`);
  assert.throws(() => encode('x'.repeat(500)), /too long/);
});
test('a code reads back turned, leaning and in uneven light', () => {
  for (const turn of [0, 12, 45, 90, 133, 180, 271]) assert.equal(decode(...picture(TEXT, {turn})), TEXT, `turned ${turn}°`);
  for (const lean of [-0.3, 0.3]) assert.equal(decode(...picture(TEXT, {lean, turn: 8})), TEXT, `leaning ${lean}`);
  assert.equal(decode(...picture(TEXT, {light: x => 1 - 0.75 * x})), TEXT, 'dark on one side');
});
test('damage is repaired, and a picture without a code gives nothing', () => {
  const [px, W, H] = picture(TEXT, {k: 6});
  const mid = W / 2 | 0;
  for (let y = mid; y < mid + 24; y++) for (let x = mid; x < mid + 24; x++) px.fill(128, (y * W + x) * 4, (y * W + x) * 4 + 3);   // a spot of 4 × 4 modules
  assert.equal(decode(px, W, H), TEXT);
  let seed = 3;
  const noise = new Uint8ClampedArray(300 * 300 * 4).map(() => (seed = seed * 1103515245 + 12345 & 0x7fffffff) >> 16 & 255);
  assert.equal(decode(noise, 300, 300), null);
  assert.equal(decode(new Uint8ClampedArray(64 * 64 * 4).fill(255), 64, 64), null);
});
