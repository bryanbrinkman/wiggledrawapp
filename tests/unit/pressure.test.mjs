// Pen pressure: curves, smoothing, storage form and the outline it becomes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pressureWidth, smoothPressure, tidyPressure, outlineOf, kindOf, simplifyIdx } from '../../src/lib/path.js';
import { cleanStroke } from '../../src/lib/doc.js';

test('pressure curves are monotonic, bounded, and ordered soft > linear > firm in the middle', () => {
  for (const c of ['soft', 'linear', 'firm']){
    let prev = 0; for (let p = 0; p <= 1.0001; p += 0.05){ const w = pressureWidth(p, c); assert.ok(w >= prev && w >= 0.3 && w <= 1.7, `${c} ${p} ${w}`); prev = w; }
    assert.equal(pressureWidth(0, c), 0.3); assert.equal(pressureWidth(1, c), 1.7); assert.equal(pressureWidth(5, c), 1.7); assert.equal(pressureWidth(-1, c), 0.3);
  }
  assert.ok(pressureWidth(0.4, 'soft') > pressureWidth(0.4, 'linear') && pressureWidth(0.4, 'linear') > pressureWidth(0.4, 'firm'));
});
test('smoothing keeps length and range and removes single-sample spikes', () => {
  const raw = [0.5, 0.5, 0.5, 1, 0.5, 0.5, 0.5], sm = smoothPressure(raw);
  assert.equal(sm.length, raw.length); assert.ok(Math.max(...sm) < 0.75); assert.ok(sm.every(v => v >= 0.5 && v <= 1));
  assert.deepEqual(smoothPressure([0.3]), [0.3]); assert.deepEqual(smoothPressure([]), []);
});
test('storage: 0.05 steps within 0.1 to 2; an even stroke collapses to a plain line of matching size', () => {
  const t = tidyPressure([0.31, 0.777, 1.52, 9, -3], 10);
  assert.deepEqual(t.pw, [0.3, 0.8, 1.5, 2, 0.1]);
  assert.deepEqual(tidyPressure([1.21, 1.2, 1.26, 1.3], 10), { size: 12.5 });
  assert.ok(tidyPressure([0.3, 0.3], 1).size >= 1);
});
test('a pressure stroke survives validation, is drawn as an outline, and the outline follows the widths', () => {
  const pts = [[10, 50], [60, 50], [110, 50], [160, 50]], pw = [0.3, 1.7, 1.7, 0.3];
  const st = cleanStroke({ color: '#161616', size: 10, pts, pw, j: 1 });
  assert.deepEqual(st.pw, pw); assert.equal(kindOf(st), 'P');
  const o = outlineOf(pts, pw, 10), half = x => { const ys = o.filter(p => Math.abs(p[0] - x) < 1).map(p => p[1]); return (Math.max(...ys) - Math.min(...ys)) / 2; };
  // the outline is drawn with a 2 px round stroke on top, so it sits 1 px inside the final edge (10 × 1.7 / 2 = 8.5)
  assert.ok(Math.abs(half(60) - 7.5) < 0.6, 'half width at a heavy point: ' + half(60));
  assert.ok(o.every(p => p[1] >= 50 - 8 && p[1] <= 50 + 8), "points are whole numbers, so within 8");
  // mismatched or hostile pw is dropped rather than trusted
  assert.equal(cleanStroke({ color: '#161616', size: 10, pts, pw: [1, 2], j: 1 }).pw, undefined);
  assert.equal(cleanStroke({ color: '#161616', size: 10, pts, pw: ['a', {}, null, 1], j: 1 }).pw, undefined);
  assert.equal(cleanStroke({ color: '#161616', size: 10, pts, pw, erase: true, j: 1 }).pw, undefined, 'erasers have no pressure');
});
test('simplifyIdx returns ascending indices that keep both ends, so widths stay aligned with points', () => {
  const raw = Array.from({ length: 200 }, (_, i) => [i, 40 * Math.sin(i / 15)]), keep = simplifyIdx(raw, 1.2);
  assert.equal(keep[0], 0); assert.equal(keep.at(-1), 199); assert.ok(keep.length < 60);
  for (let i = 1; i < keep.length; i++) assert.ok(keep[i] > keep[i - 1]);
});
