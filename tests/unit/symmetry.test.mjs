import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symMatrices, symGuides, symPlan, SYM_MODES } from '../../src/lib/symmetry.js';
import { mApply, mMul, mInv, mIsIsometry, mIsIdentity, mEqual, mDet, mRotate, mReflect, mTranslate, mScale, mConj, svgTransform, transformStroke, expandSym, copiesOf, strokeBBox, hitStroke, strokeTouchesPoly, mRound, M_ID } from '../../src/lib/geom.js';
import { buildSVG, symRuns } from '../../src/lib/svg.js';
import { framePaths } from '../../src/lib/path.js';
import { cleanProject, layerAmp } from '../../src/lib/doc.js';

const near = (a, b, eps = 1e-6) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= eps), `${a} ≈ ${b}`);
const C = { cx: 256, cy: 256 };
const images = (cfg, p) => [p, ...symMatrices(cfg).map(m => mApply(m, p))];
const exportDoc = doc => buildSVG(doc, (st, L) => framePaths(st, st.j, layerAmp(L, doc), doc.seed, doc.frames));
// parse a transform string back into a matrix, to check svgTransform() round-trips
function parseTransform(s){
  const m = /^(\w+)\(([^)]*)\)$/.exec(s), v = m[2].trim().split(/[ ,]+/).map(Number);
  if (m[1] === 'matrix') return v;
  if (m[1] === 'translate') return mTranslate(v[0], v[1] || 0);
  if (m[1] === 'rotate') return mRotate(v[0] * Math.PI / 180, v[1] || 0, v[2] || 0);
  throw new Error('unexpected transform ' + s);
}

test('each mode makes the right number of images, all rigid motions', () => {
  const want = { off: 1, h: 2, v: 2, quad: 4, diag: 2 };
  for (const mode of SYM_MODES.filter(m => m in want)){ const ms = symMatrices({ mode, n: 6, ...C }); assert.equal(ms.length + 1, want[mode], mode); ms.forEach(m => assert.ok(mIsIsometry(m), mode)); }
  for (let n = 2; n <= 16; n++){
    assert.equal(symMatrices({ mode: 'radial', n, ...C }).length + 1, n);
    assert.equal(symMatrices({ mode: 'kaleido', n, ...C }).length + 1, 2 * n);
    symMatrices({ mode: 'kaleido', n, ...C }).forEach(m => assert.ok(mIsIsometry(m)));
  }
  assert.equal(symMatrices({ mode: 'radial', n: 99, ...C }).length + 1, 16, 'segments are clamped to 16');
  assert.equal(symMatrices({ mode: 'radial', n: 0, ...C }).length + 1, 2, 'and to at least 2');
});
test('mirror modes put the image where a mirror would', () => {
  near(images({ mode: 'h', ...C }, [100, 80])[1], [412, 80]);
  near(images({ mode: 'v', ...C }, [100, 80])[1], [100, 432]);
  near(images({ mode: 'diag', ...C }, [300, 200])[1], [200, 300]);
  const q = images({ mode: 'quad', ...C }, [100, 80]).map(p => p.map(Math.round).join(','));
  assert.deepEqual(new Set(q), new Set(['100,80', '412,80', '100,432', '412,432']));
  // an off-centre axis
  near(images({ mode: 'h', cx: 100, cy: 50 }, [130, 20])[1], [70, 20]);
});
test('radial and kaleidoscope images are distinct, equidistant from the centre and closed as a group', () => {
  for (const mode of ['radial', 'kaleido']) for (const n of [2, 3, 5, 6, 8, 12, 16]){
    const pts = images({ mode, n, ...C }, [300, 140]);
    const key = p => Math.round(p[0] * 100) + ':' + Math.round(p[1] * 100);
    assert.equal(new Set(pts.map(key)).size, pts.length, `${mode} ${n}: all images distinct`);
    pts.forEach(p => assert.ok(Math.abs(Math.hypot(p[0] - 256, p[1] - 256) - Math.hypot(44, 116)) < 1e-3));
    // applying any symmetry to any image lands on another image
    const ms = symMatrices({ mode, n, ...C });
    for (const p of pts) for (const m of ms){ const q = mApply(m, p); assert.ok(pts.some(r => Math.hypot(r[0] - q[0], r[1] - q[1]) < 1e-3), `${mode} ${n} is closed`); }
  }
});
test('guides: one line per mirror axis, rays for radial', () => {
  assert.equal(symGuides({ mode: 'off' }).length, 0);
  assert.equal(symGuides({ mode: 'quad' }).length, 2);
  assert.equal(symGuides({ mode: 'radial', n: 7 }).length, 7); assert.ok(symGuides({ mode: 'radial', n: 7 }).every(g => g.ray));
  assert.equal(symGuides({ mode: 'kaleido', n: 5 }).length, 5);
  // every kaleidoscope guide really is a mirror axis: a point on it is fixed by one of the reflections
  for (const g of symGuides({ mode: 'kaleido', n: 5 })){ const p = [256 + Math.cos(g.a) * 90, 256 + Math.sin(g.a) * 90];
    assert.ok(symMatrices({ mode: 'kaleido', n: 5, ...C }).some(m => mDet(m) < 0 && Math.hypot(mApply(m, p)[0] - p[0], mApply(m, p)[1] - p[1]) < 1e-3)); }
});
test('matrix helpers', () => {
  const R = mRotate(0.7, 30, 40), F = mReflect(0.3, 10, 20);
  assert.ok(mIsIdentity(mRound(mMul(R, mInv(R))))); assert.ok(mIsIdentity(mRound(mMul(F, F))), 'a reflection undoes itself');
  near(mApply(R, [30, 40]), [30, 40]); assert.ok(Math.abs(mDet(F) + 1) < 1e-9);
  assert.ok(mIsIdentity(mRound(mMul(mScale(2, 2, 5, 5), mScale(0.5, 0.5, 5, 5)))));
});
test('svgTransform writes the shortest exact form', () => {
  for (const m of [...symMatrices({ mode: 'kaleido', n: 7, ...C }), ...symMatrices({ mode: 'radial', n: 16, cx: 100.5, cy: 33 }), mTranslate(12, -7), M_ID.slice()]){
    const s = svgTransform(m), back = parseTransform(s);
    assert.ok(back.every((v, i) => Math.abs(v - m[i]) < (i < 4 ? 1e-4 : 0.06)), s + ' reproduces the matrix');
    assert.ok(s.length <= ('matrix(' + m.join(' ') + ')').length);
  }
  assert.equal(svgTransform(mRotate(Math.PI, 256, 256)), 'rotate(180 256 256)');
  assert.equal(svgTransform(mRotate(Math.PI / 2, 256, 256)), 'rotate(90 256 256)');
  assert.equal(svgTransform(mReflect(Math.PI / 2, 256, 256)), 'matrix(-1 0 0 1 512 0)');
  assert.equal(svgTransform(mTranslate(5, 0)), 'translate(5 0)');
});
const sample = extra => ({ color: '#161616', size: 6, pts: [[300, 140], [330, 180], [310, 230]], closed: false, sharp: false, j: 7, ...extra });
test('moving a symmetric stroke moves the whole figure: transform then expand equals expand then transform', () => {
  const st = sample({ sym: symMatrices({ mode: 'kaleido', n: 5, ...C }) });
  for (const T of [mTranslate(40, -25), mRotate(0.6, 200, 300), mScale(1.5, 1.5, 256, 256), mReflect(1.1, 50, 60), mMul(mRotate(1, 0, 0), mScale(0.5, 0.5, 9, 9))]){
    const a = expandSym(transformStroke(st, T)).map(s => s.pts), b = expandSym(st).map(s => transformStroke(s, T).pts);
    assert.equal(a.length, 10);
    a.forEach((pts, i) => pts.forEach((p, k) => assert.ok(Math.hypot(p[0] - b[i][k][0], p[1] - b[i][k][1]) <= 1.5, 'copy ' + i + ' point ' + k)));
    transformStroke(st, T).sym.forEach(m => assert.ok(mIsIsometry(m, 1e-5), 'copies stay rigid'));
  }
  assert.equal(transformStroke(st, mScale(2, 2, 0, 0)).size, 12, 'pen width scales with the drawing');
  assert.equal(transformStroke(sample({ fill: true, closed: true }), mScale(2, 2, 0, 0)).size, 6, 'a fill has no pen width to scale');
  assert.deepEqual(st.pts, [[300, 140], [330, 180], [310, 230]], 'the original stroke is untouched');
});
test('expandSym keeps distinct wobble seeds and drops the symmetry', () => {
  const out = expandSym(sample({ sym: symMatrices({ mode: 'quad', ...C }) }));
  assert.equal(out.length, 4); assert.ok(out.every(s => !s.sym)); assert.equal(new Set(out.map(s => s.j)).size, 4);
  near(out[1].pts[0], [212, 140]);
});
test('bounds and hit testing include the copies', () => {
  const st = sample({ sym: symMatrices({ mode: 'h', ...C }) });
  assert.deepEqual(strokeBBox(st), [182, 140, 330, 230]);
  assert.ok(hitStroke(st, [300, 141])); assert.ok(hitStroke(st, [212, 141]), 'the mirror image is hit too');
  assert.ok(!hitStroke(st, [256, 100])); assert.ok(hitStroke(st, [256, 100], 80), 'tolerance widens the reach');
  assert.ok(strokeTouchesPoly(st, [[180, 130], [220, 130], [220, 150], [180, 150]]), 'marquee over the mirror image');
  assert.ok(!strokeTouchesPoly(st, [[240, 300], [270, 300], [270, 330], [240, 330]]));
  assert.equal(copiesOf(st).length, 2);
});
test('export: a symmetric stroke is written once and placed with <use>; consecutive strokes share one group', () => {
  const sym = symMatrices({ mode: 'kaleido', n: 6, ...C });
  const mk = strokes => cleanProject({ app: 'chainpainter', v: 3, w: 512, h: 512, bg: '#ffffff', amp: 2, fps: 8, frames: 3, seed: 5, layers: [{ name: 'L', visible: true, strokes }] });
  const a = sample({ sym }), b = sample({ sym, j: 8, color: '#ff2a2a', pts: [[280, 120], [290, 160]] }), c = sample({ j: 9, pts: [[20, 20], [40, 40]] });
  const svg = exportDoc(mk([a, b, c]));
  assert.equal((svg.match(/<use /g) || []).length, 4 * 3, '12 images from 4 nested references per frame, shared by the run of two strokes');
  assert.equal((svg.match(/<path /g) || []).length, 3 * 3, 'path data is written once per stroke per frame');
  const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map(m => m[1]); assert.equal(ids.length, new Set(ids).size, 'ids are unique');
  [...svg.matchAll(/href="#([^"]+)"/g)].forEach(m => assert.ok(ids.includes(m[1]), 'every reference resolves'));
  // the same picture drawn as 24 independent strokes is far bigger
  const flat = exportDoc(mk([...expandSym(a), ...expandSym(b), c]));
  assert.ok(svg.length < flat.length * 0.7, `even for tiny strokes: symmetric ${svg.length} B vs expanded ${flat.length} B`);
  // a realistic freehand stroke costs well under half of what twelve separate strokes would
  const long = sample({ sym, pts: Array.from({ length: 14 }, (_, i) => [270 + i * 9, 120 + Math.round(Math.sin(i) * 30) + i * 4]) });
  const s1 = exportDoc(mk([long])).length, s12 = exportDoc(mk(expandSym(long))).length, s0 = exportDoc(mk([])).length;
  assert.ok((s1 - s0) < (s12 - s0) * 0.45, `one 14-point kaleidoscope stroke: ${s1 - s0} B as symmetry vs ${s12 - s0} B as 12 strokes`);
  assert.match(exportDoc(mk([long])), /transform="rotate\(60 256 256\)"/, 'rotations print in their short form');
  assert.deepEqual(symRuns([a, b, c]).map(([run, mats]) => [run.length, mats.length]), [[2, 11], [1, 0]]);
  assert.equal(exportDoc(mk([a, b, c])), svg, 'export is deterministic');
});
test('symPlan: nested stages reproduce exactly the requested placements, with far fewer references', () => {
  const uses = (mode, n) => symPlan(symMatrices({ mode, n, ...C })).levels.reduce((k, lv) => k + lv.length, 0);
  assert.equal(uses('h'), 1); assert.equal(uses('quad'), 2); assert.equal(uses('kaleido', 6), 4); assert.equal(uses('radial', 16), 4);
  assert.equal(uses('radial', 7), 6); assert.equal(uses('kaleido', 16), 5); assert.equal(uses('radial', 12), 4);
  for (const mode of ['h', 'v', 'quad', 'diag', 'radial', 'kaleido']) for (let n = 2; n <= 16; n++){
    for (const centre of [C, { cx: 100.5, cy: 37 }]){
      const mats = symMatrices({ mode, n, ...centre }), { order } = symPlan(mats);
      assert.equal(order.length, mats.length + 1);
      const want = [[300, 140], ...mats.map(m => mApply(m, [300, 140]))], got = order.map(m => mApply(m, [300, 140]));
      for (const w of want) assert.ok(got.some(g => Math.hypot(g[0] - w[0], g[1] - w[1]) < 0.05), `${mode} ${n}: every image is produced`);
    }
  }
  // after the drawing is moved, rotated or scaled the copies are still recognised
  const moved = symMatrices({ mode: 'kaleido', n: 6, ...C }).map(m => mRound(mConj(mMul(mRotate(0.4, 30, 30), mScale(1.3, 1.3, 0, 0)), m)));
  assert.equal(symPlan(moved).levels.reduce((k, lv) => k + lv.length, 0), 4);
  // anything that is not such a group is written out flat, unchanged
  const odd = [mTranslate(10, 0), mTranslate(20, 0)];
  assert.deepEqual(symPlan(odd).levels, [odd]); assert.equal(symPlan([]).order.length, 1);
});
test('export: an eraser with symmetry erases through mirrored copies inside the mask', () => {
  const sym = symMatrices({ mode: 'h', ...C });
  const doc = cleanProject({ app: 'chainpainter', v: 3, w: 512, h: 512, amp: 0, frames: 2, seed: 1, layers: [{ name: 'L', visible: true, strokes: [sample({}), sample({ erase: true, sym, j: 3 })] }] });
  const svg = exportDoc(doc);
  assert.match(svg, /<mask id="m1f0"><rect[^>]*\/><g stroke="#000"><g id="s1" stroke-width="6"><path [^>]*\/><\/g><use href="#s1" transform="matrix\(-1 0 0 1 512 0\)"\/><\/g><\/mask>/);
});
test('untrusted projects: malformed symmetry data is dropped, sane data kept', () => {
  const doc = cleanProject({ app: 'chainpainter', v: 3, layers: [{ strokes: [
    sample({ sym: [[1, 0, 0, 1, 5, 5], [1, 2, 3], 'x', [NaN, 0, 0, 1, 0, 0], [1, 0, 0, 1, 1e9, 0]] }),
    sample({ color: '"><script>alert(1)</script>', sym: 'nope' }) ] }] });
  assert.deepEqual(doc.layers[0].strokes[0].sym, [[1, 0, 0, 1, 5, 5]]);
  assert.equal(doc.layers[0].strokes[1].sym, undefined); assert.equal(doc.layers[0].strokes[1].color, '#161616');
  assert.ok(!exportDoc(doc).includes('script'));
});
