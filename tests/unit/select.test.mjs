import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickStroke, strokesInPoly, withGroups, selectionBox, transformSelection, deleteSelection, duplicateSelection, reorderSelection, moveSelectionToLayer, groupSelection, clipOf, pasteClip, snapMove, snapAngle, maxId, CLIP_TAG } from '../../src/lib/select.js';
import { mTranslate, mRotate, mScale, mReflect, expandSym, strokeBBox } from '../../src/lib/geom.js';
import { symMatrices } from '../../src/lib/symmetry.js';

const line = (x0, y0, x1, y1, extra) => ({ color: '#161616', size: 6, pts: [[x0, y0], [x1, y1]], closed: false, sharp: false, j: x0 * 1000 + y0, ...extra });
const freeze = L => { for (const st of L.strokes){ Object.freeze(st.pts); Object.freeze(st); } Object.freeze(L.strokes); return L; };
const doc = () => {
  const a = line(10, 10, 100, 10), b = line(10, 50, 100, 50), c = line(10, 90, 100, 90), d = line(200, 200, 300, 300);
  const fill = { color: '#ff2a2a', size: 1, pts: [[150, 10], [250, 10], [250, 110], [150, 110]], closed: true, sharp: true, fill: true, j: 5 };
  return { a, b, c, d, fill, layers: [freeze({ name: 'L1', strokes: [a, b, c, fill] }), freeze({ name: 'L2', strokes: [d] })] };
};
let seedN = 100; const seed = () => ++seedN;

test('picking: topmost stroke under the point, with tolerance, respecting layer order and frames', () => {
  const { a, d, fill, layers } = doc();
  assert.equal(pickStroke(layers, [1, 0], [50, 11], null, 0), a);
  assert.equal(pickStroke(layers, [1, 0], [50, 16], null, 0), null); assert.equal(pickStroke(layers, [1, 0], [50, 16], null, 4), a, 'tolerance');
  assert.equal(pickStroke(layers, [1, 0], [200, 60], null), fill, 'inside a fill');
  assert.equal(pickStroke(layers, [0], [250, 250], null), null, 'a layer that is not in the order is not searched');
  assert.equal(pickStroke(layers, [1, 0], [250, 250], null, 2), d);
  const over = line(40, 0, 40, 30), l2 = [{ strokes: [layers[0].strokes[0], over] }];
  assert.equal(pickStroke(l2, [0], [40, 10], null, 1), over, 'the later stroke is on top');
  const tagged = [{ strokes: [line(0, 0, 50, 0, { f: 0 }), line(0, 0, 50, 0, { f: 1 })] }];
  assert.equal(pickStroke(tagged, [0], [25, 0], 0, 1), tagged[0].strokes[0], 'only strokes on the current frame');
  assert.equal(pickStroke(tagged, [0], [25, 0], 1, 1), tagged[0].strokes[1]);
});
test('picking: a mirrored copy can be clicked too', () => {
  const st = line(300, 100, 340, 140, { sym: symMatrices({ mode: 'h', cx: 256, cy: 256 }) });
  assert.equal(pickStroke([{ strokes: [st] }], [0], [192, 120], null, 2), st);
});
test('marquee and lasso: strokes that touch the region', () => {
  const { a, b, c, fill, layers } = doc();
  const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  assert.deepEqual(strokesInPoly(layers, [0], rect(0, 0, 120, 60), null), [a, b]);
  assert.deepEqual(strokesInPoly(layers, [0], rect(40, 80, 60, 100), null), [c], 'crossing counts, the ends need not be inside');
  assert.deepEqual(strokesInPoly(layers, [0], rect(190, 50, 210, 70), null), [fill], 'a region wholly inside a fill');
  assert.deepEqual(strokesInPoly(layers, [0], rect(110, 120, 140, 140), null), []);
  assert.deepEqual(strokesInPoly(layers, [0], [[0, 40], [120, 40], [60, 100]], null), [b, c], 'a triangular lasso');
});
test('groups travel together', () => {
  const { a, b, layers } = doc();
  const g = groupSelection(layers, new Set([a, b]), true);
  assert.equal(g.sel.size, 2); assert.ok([...g.sel].every(st => st.g === 1));
  const L = [{ strokes: g.layers[0] }, { strokes: g.layers[1] }], [ga] = [...g.sel];
  assert.equal(withGroups(L, [0, 1], [ga], null).size, 2, 'picking one member selects the group');
  const u = groupSelection(L, g.sel, false);
  assert.ok([...u.sel].every(st => st.g === undefined)); assert.equal(withGroups([{ strokes: u.layers[0] }], [0], [[...u.sel][0]], null).size, 1);
  assert.equal(a.g, undefined, 'the originals are untouched');
});
test('selectionBox covers every selected stroke and its copies', () => {
  const { a, c } = doc();
  assert.deepEqual(selectionBox([a, c]), [10, 10, 100, 90]); assert.equal(selectionBox([]), null);
  assert.deepEqual(selectionBox([line(300, 100, 340, 140, { sym: symMatrices({ mode: 'quad', cx: 256, cy: 256 }) })]), [172, 100, 340, 412]);
});
test('transform: move, rotate, scale and flip are exact; other strokes and layers keep their identity', () => {
  const { a, b, c, d, layers } = doc(), sel = new Set([a, c]);
  const moved = transformSelection(layers, sel, mTranslate(5, -3));
  assert.deepEqual([...moved.sel].map(st => st.pts), [[[15, 7], [105, 7]], [[15, 87], [105, 87]]]);
  assert.equal(moved.layers[0][1], b, 'unselected strokes are the same objects'); assert.equal(moved.layers[1], layers[1].strokes, 'untouched layers are the same arrays');
  assert.deepEqual(a.pts, [[10, 10], [100, 10]]);
  const rot = transformSelection(layers, new Set([a]), mRotate(Math.PI / 2, 10, 10));
  assert.deepEqual([...rot.sel][0].pts, [[10, 10], [10, 100]], 'a quarter turn about its own start');
  const big = transformSelection(layers, new Set([d]), mScale(2, 2, 200, 200));
  assert.deepEqual([...big.sel][0].pts, [[200, 200], [400, 400]]); assert.equal([...big.sel][0].size, 12, 'pen width scales too');
  const flip = transformSelection(layers, new Set([d]), mReflect(Math.PI / 2, 250, 0));
  assert.deepEqual([...flip.sel][0].pts, [[300, 200], [200, 300]]); assert.equal([...flip.sel][0].size, 6);
  assert.equal(transformSelection(layers, sel, mTranslate(0, 0)).layers[0], layers[0].strokes, 'a no-op changes nothing');
});
test('transform accuracy: a full turn in 8 steps, and scale up then down, return to within three pixels', () => {
  let layers = [{ strokes: [line(40, 60, 380, 300), line(100, 400, 420, 90)] }], sel = new Set(layers[0].strokes);
  const start = [...sel].map(st => st.pts);
  for (let i = 0; i < 8; i++){ const r = transformSelection(layers, sel, mRotate(Math.PI / 4, 256, 256)); layers = [{ strokes: r.layers[0] }]; sel = r.sel; }
  for (const k of [1.7, 1 / 1.7]){ const r = transformSelection(layers, sel, mScale(k, k, 256, 256)); layers = [{ strokes: r.layers[0] }]; sel = r.sel; }
  [...sel].forEach((st, i) => st.pts.forEach((p, k) => assert.ok(Math.hypot(p[0] - start[i][k][0], p[1] - start[i][k][1]) <= 3, `stroke ${i} point ${k} drifted to ${p}`)));
  assert.ok([...sel].every(st => st.pts.every(p => Number.isInteger(p[0]) && Number.isInteger(p[1]))), 'coordinates stay whole numbers: no bloat');
  assert.ok([...sel].every(st => st.size === 6));
});
test('transform: a stretch turns a symmetric stroke into a group of plain strokes in the right places', () => {
  const st = line(300, 100, 340, 140, { sym: symMatrices({ mode: 'quad', cx: 256, cy: 256 }) }), layers = [{ strokes: [st] }];
  const T = mScale(2, 1, 0, 0), r = transformSelection(layers, new Set([st]), T);
  assert.equal(r.sel.size, 4); assert.ok([...r.sel].every(s => !s.sym && s.g === 1));
  const want = expandSym(st).map(s => s.pts.map(p => [p[0] * 2, p[1]]));
  assert.deepEqual([...r.sel].map(s => s.pts), want);
  // a plain move keeps it one compact symmetric stroke
  const m = transformSelection(layers, new Set([st]), mTranslate(10, 0));
  assert.equal(m.sel.size, 1); assert.equal([...m.sel][0].sym.length, 3);
  assert.deepEqual(strokeBBox([...m.sel][0]), [182, 100, 350, 412]);
});
test('transform scopes across frames', () => {
  const s0 = line(10, 10, 50, 10, { f: 0, k: 7 }), s1 = line(10, 10, 50, 10, { f: 1, k: 7 }), other1 = line(80, 80, 90, 90, { f: 1 }), bg = line(0, 200, 200, 200), s0b = line(0, 0, 5, 5, { f: 0 });
  const layers = [{ strokes: [bg, s0, s0b, s1, other1] }], T = mTranslate(10, 0), sel = new Set([s0]);
  const moved = r => r.layers[0].map((st, i) => st !== layers[0].strokes[i]);
  assert.deepEqual(moved(transformSelection(layers, sel, T, { scope: 'frame', f: 0 })), [false, true, false, false, false]);
  assert.deepEqual(moved(transformSelection(layers, sel, T, { scope: 'linked', f: 0 })), [false, true, false, true, false], 'the same element on the other frame follows');
  assert.deepEqual(moved(transformSelection(layers, sel, T, { scope: 'all', f: 0 })), [false, true, false, true, true], 'everything on the other frames of that layer follows');
  assert.equal(transformSelection(layers, sel, T, { scope: 'linked', f: 0 }).sel.size, 1, 'the selection itself stays what was selected');
  const locked = [{ locked: true, strokes: [s1] }, { strokes: [s0] }];
  assert.equal(transformSelection(locked, sel, T, { scope: 'linked', f: 0 }).layers[0], locked[0].strokes, 'locked layers never change');
});
test('delete, duplicate, reorder, move to layer', () => {
  const { a, b, c, d, fill, layers } = doc();
  assert.deepEqual(deleteSelection(layers, new Set([a, c])).layers[0], [b, fill]);
  const dup = duplicateSelection(layers, new Set([a, b]), { seed });
  assert.equal(dup.layers[0].length, 6); assert.deepEqual(dup.layers[0].slice(0, 2), [a, b]); assert.deepEqual(dup.layers[0].slice(4), [c, fill], 'copies sit just above the originals');
  assert.deepEqual([...dup.sel].map(s => s.pts[0]), [[22, 22], [22, 62]]); assert.ok([...dup.sel].every(s => s.j > 100), 'fresh wobble seeds');
  const g = groupSelection(layers, new Set([a, b]), true), gl = [{ strokes: g.layers[0] }, layers[1]];
  const gd = duplicateSelection(gl, g.sel, { seed });
  assert.ok([...gd.sel].every(s => s.g === 2), 'a duplicated group is its own group'); assert.equal(maxId([{ strokes: gd.layers[0] }], 'g'), 2);
  const order = r => r.layers[0].map(st => [a, b, c, fill].indexOf(st));
  assert.deepEqual(order(reorderSelection(layers, new Set([a]), 1)), [1, 0, 2, 3]);
  assert.deepEqual(order(reorderSelection(layers, new Set([a, b]), 1)), [2, 0, 1, 3], 'a block moves as one');
  assert.deepEqual(order(reorderSelection(layers, new Set([fill]), -1)), [0, 1, 3, 2]);
  assert.deepEqual(order(reorderSelection(layers, new Set([a]), Infinity)), [1, 2, 3, 0]);
  assert.deepEqual(order(reorderSelection(layers, new Set([c, fill]), -Infinity)), [2, 3, 0, 1]);
  assert.equal(reorderSelection(layers, new Set([fill]), 1).layers[0], layers[0].strokes, 'already on top: nothing changes');
  const hidden = [{ strokes: [a, line(0, 0, 1, 1, { f: 3 }), b] }];
  assert.deepEqual(reorderSelection(hidden, new Set([a]), 1, 0).layers[0].map(s => s === a), [false, false, true], 'a step goes past strokes that are on other frames');
  const mv = moveSelectionToLayer(layers, new Set([a, fill]), 1);
  assert.deepEqual(mv.layers[0], [b, c]); assert.deepEqual(mv.layers[1], [d, a, fill]);
});
test('clipboard: round trip, fresh seeds, frame retargeting, and hostile clipboard text', () => {
  const { a, b, layers } = doc();
  const clip = JSON.parse(JSON.stringify(clipOf(layers, new Set([a, b]))));
  const p = pasteClip(layers, 1, clip, { seed, dx: 12, dy: 12 });
  assert.equal(p.layers[1].length, 3); assert.deepEqual([...p.sel].map(s => s.pts[0]), [[22, 22], [22, 62]]); assert.equal(p.layers[0], layers[0].strokes);
  const framed = { [CLIP_TAG]: 1, strokes: [line(0, 0, 9, 9, { f: 0 }), line(0, 0, 9, 9)] };
  assert.deepEqual([...pasteClip(layers, 0, framed, { seed, f: 2 }).sel].map(s => s.f), [2, undefined], 'frame strokes land on the current frame, background strokes stay on every frame');
  const evil = { [CLIP_TAG]: 1, strokes: [{ color: '"/><script>x</script>', size: 1e9, pts: [[1, 2], [3, 4]] }, { pts: 'nope' }, null, { color: '#fff', pts: [[NaN, 1]] }] };
  const e = pasteClip(layers, 0, evil, { seed });
  assert.equal(e.sel.size, 1); assert.equal([...e.sel][0].color, '#161616'); assert.equal([...e.sel][0].size, 400);
  assert.equal(pasteClip(layers, 0, { strokes: [a] }, { seed }).sel.size, 0, 'text that is not a ChainPainter clip is ignored');
  assert.equal(pasteClip(layers, 0, null, { seed }).sel.size, 0);
});
test('snapping', () => {
  const box = [100, 100, 200, 160];
  assert.deepEqual(snapMove(box, 103, 0, 512, 512, 6), { dx: 106, dy: 0, lines: [{ x: 256 }] }, 'centre to the canvas centre line');
  assert.deepEqual(snapMove(box, -97, -98, 512, 512, 6), { dx: -100, dy: -100, lines: [{ x: 0 }, { y: 0 }] }, 'edges to the canvas edges');
  assert.deepEqual(snapMove(box, 310, 349, 512, 512, 6), { dx: 312, dy: 352, lines: [{ x: 512 }, { y: 512 }] });
  assert.deepEqual(snapMove(box, 40, 40, 512, 512, 6).lines, [], 'nothing near: no snap');
  const deg = d => d * Math.PI / 180, close = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(close(snapAngle(deg(44)), deg(45))); assert.ok(close(snapAngle(deg(40)), deg(40))); assert.ok(close(snapAngle(deg(-91.5)), deg(-90)));
  assert.ok(close(snapAngle(deg(40), { force: true }), deg(45))); assert.ok(close(snapAngle(deg(22), { force: true }), deg(15)));
});
