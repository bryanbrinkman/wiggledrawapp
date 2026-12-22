// Symmetry modes → the list of extra placements (matrices) a stroke gets. The identity is implied and not listed.
import { mRotate, mReflect, mRound, mMul, mDet, mIsIsometry, M_ID } from './geom.js';

export const SYM_MODES = ['off', 'h', 'v', 'quad', 'diag', 'radial', 'kaleido'];
export const SYM_LABEL = { off: 'Off', h: 'Horizontal mirror', v: 'Vertical mirror', quad: 'Four-way', diag: 'Diagonal', radial: 'Radial', kaleido: 'Kaleidoscope' };
export const symSegments = n => Math.max(2, Math.min(16, Math.round(n) || 2));
// h: left and right mirror each other (across a vertical line).  v: top and bottom (across a horizontal line).
// quad: both.  diag: across the diagonal running top-left to bottom-right.
// radial: n rotated copies.  kaleido: n rotated copies, each also mirrored (2n images).
export function symMatrices({ mode, n, cx, cy }){
  const out = [], T = Math.PI * 2;
  if (mode === 'h') out.push(mReflect(Math.PI / 2, cx, cy));
  else if (mode === 'v') out.push(mReflect(0, cx, cy));
  else if (mode === 'quad') out.push(mReflect(Math.PI / 2, cx, cy), mReflect(0, cx, cy), mRotate(Math.PI, cx, cy));
  else if (mode === 'diag') out.push(mReflect(Math.PI / 4, cx, cy));
  else if (mode === 'radial'){ const k = symSegments(n); for (let i = 1; i < k; i++) out.push(mRotate(T * i / k, cx, cy)); }
  else if (mode === 'kaleido'){ const k = symSegments(n); for (let i = 1; i < k; i++) out.push(mRotate(T * i / k, cx, cy)); for (let i = 0; i < k; i++) out.push(mReflect(Math.PI * i / k + Math.PI / 2, cx, cy)); }
  return out.map(mRound);
}
// Guide lines to draw for a mode, as angles (radians) of lines through the centre. Solid = mirror axis.
export function symGuides({ mode, n }){
  const k = symSegments(n);
  if (mode === 'h') return [{ a: Math.PI / 2, mirror: true }];
  if (mode === 'v') return [{ a: 0, mirror: true }];
  if (mode === 'quad') return [{ a: 0, mirror: true }, { a: Math.PI / 2, mirror: true }];
  if (mode === 'diag') return [{ a: Math.PI / 4, mirror: true }];
  if (mode === 'radial') return Array.from({ length: k }, (_, i) => ({ a: Math.PI * 2 * i / k - Math.PI / 2, mirror: false, ray: true }));
  if (mode === 'kaleido') return Array.from({ length: k }, (_, i) => ({ a: Math.PI * i / k + Math.PI / 2, mirror: true }));
  return [];
}

// ----- writing symmetry compactly -----
// The copies of a mirror / radial / kaleidoscope stroke form a group, so they can be built in stages instead of
// being listed one by one: mirror the stroke once, then rotate that pair; and a rotation by 1/16 turn is four
// doublings rather than fifteen separate placements. symPlan() recognises that structure in a list of matrices
// and returns
//   levels: [[T, …], …]  stage by stage: place the group built so far again with each T
//   order:  every placement (identity first) in the order those stages paint them
// The canvas paints in `order` and the SVG nests <use> elements by `levels`, so both show the same stacking.
// A 6-segment kaleidoscope is 4 references instead of 11; 16-fold radial is 4 instead of 15.
// Lists that are not such a group (hand-edited files) fall back to one flat stage.
const TAU = Math.PI * 2;
const primeFactors = n => { const out = []; for (let p = 2; n > 1; p++) while (n % p === 0){ out.push(p); n /= p; } return out; };
const rotCentre = m => { const a = m[0], b = m[1], e = m[4], f = m[5], k = (1 - a) * (1 - a) + b * b; return [((1 - a) * e - b * f) / k, (b * e + (1 - a) * f) / k]; };
const planCache = new Map();
export function symPlan(mats){
  if (!mats || !mats.length) return { levels: [], order: [M_ID] };
  const key = mats.map(m => m.join(',')).join(';');
  let plan = planCache.get(key);
  if (!plan){ plan = structured(mats) || { levels: [mats], order: [M_ID, ...mats] }; if (planCache.size > 200) planCache.clear(); planCache.set(key, plan); }
  return plan;
}
function structured(mats){
  if (mats.length < 2 || !mats.every(m => mIsIsometry(m, 1e-4))) return null;
  const rots = mats.filter(m => mDet(m) > 0), refl = mats.filter(m => mDet(m) < 0), k = rots.length + 1;
  if (refl.length && refl.length !== k) return null;
  let c = null;
  const angles = [];
  for (const m of rots){
    const a = Math.atan2(m[1], m[0]); if (Math.abs(a) < 1e-6) return null;   // a plain translation is not part of such a group
    const q = rotCentre(m); if (!c) c = q; else if (Math.hypot(c[0] - q[0], c[1] - q[1]) > 0.02) return null;
    angles.push(((a % TAU) + TAU) % TAU);
  }
  angles.sort((x, y) => x - y);
  if (!angles.every((a, i) => Math.abs(a - TAU * (i + 1) / k) < 1e-4)) return null;
  const levels = [];
  if (refl.length) levels.push([refl[0]]);
  let alpha = TAU;
  for (const p of primeFactors(k)){ const lv = []; for (let i = 1; i < p; i++) lv.push(mRound(mRotate(alpha * i / p, c[0], c[1]))); levels.push(lv); alpha /= p; }
  let order = [M_ID];
  for (const lv of levels) order = order.concat(...lv.map(T => order.map(m => m === M_ID ? T : mRound(mMul(T, m)))));
  // The stages must produce exactly the placements that were asked for.
  const close = (m, n) => m.every((v, i) => Math.abs(v - n[i]) < (i < 4 ? 1e-4 : 0.02));
  const rest = mats.slice();
  for (const m of order.slice(1)){ const i = rest.findIndex(n => close(m, n)); if (i < 0) return null; rest.splice(i, 1); }
  return rest.length ? null : { levels, order };
}
