import { scaleLook, lookReach } from './style.js';
// 2D affine helpers. A matrix is [a, b, c, d, e, f] in SVG order: x' = a·x + c·y + e, y' = b·x + d·y + f.
export const M_ID = [1, 0, 0, 1, 0, 0];
export const mMul = (m, n) => [   // m ∘ n: apply n first, then m
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const mDet = m => m[0] * m[3] - m[1] * m[2];
export function mInv(m){
  const d = mDet(m); if (!d) return M_ID.slice();
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}
export const mApply = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
export const mTranslate = (dx, dy) => [1, 0, 0, 1, dx, dy];
export function mRotate(theta, cx = 0, cy = 0){   // radians, counter-clockwise in a y-down space means clockwise on screen
  const c = Math.cos(theta), s = Math.sin(theta);
  return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
}
export const mScale = (sx, sy, cx = 0, cy = 0) => [sx, 0, 0, sy, cx - sx * cx, cy - sy * cy];
export function mReflect(angle, cx = 0, cy = 0){   // mirror across the line through (cx, cy) at `angle` radians
  const c = Math.cos(2 * angle), s = Math.sin(2 * angle);
  return [c, s, s, -c, cx - c * cx - s * cy, cy - s * cx + c * cy];
}
const tidy = v => { const r = Math.round(v * 1e6) / 1e6; return Object.is(r, -0) ? 0 : r; };
export const mRound = m => m.map(tidy);
export const mIsIdentity = m => m.every((v, i) => Math.abs(v - M_ID[i]) < 1e-9);
export const mEqual = (m, n, eps = 1e-6) => m.every((v, i) => Math.abs(v - n[i]) <= eps);
// Uniform scale + rotation/reflection + translation: stroke widths survive it unchanged in shape.
export const mIsSimilarity = (m, eps = 1e-6) => Math.abs(m[0] * m[2] + m[1] * m[3]) < eps && Math.abs(m[0] * m[0] + m[1] * m[1] - m[2] * m[2] - m[3] * m[3]) < eps;
export const mIsIsometry = (m, eps = 1e-6) => mIsSimilarity(m, eps) && Math.abs(Math.abs(mDet(m)) - 1) < eps;
export const mScaleFactor = m => Math.sqrt(Math.abs(mDet(m)));
// T ∘ m ∘ T⁻¹: the same symmetry expressed after the drawing has been transformed by T.
export const mConj = (T, m) => mMul(mMul(T, m), mInv(T));

// Shortest SVG transform string for a matrix. Rotations print as rotate(deg cx cy) when that is exact and shorter.
const fmt = v => { let s = String(Math.round(v * 1e4) / 1e4); if (s === '-0') s = '0'; return s.replace(/^(-?)0\./, '$1.'); };
export function svgTransform(m){
  const full = 'matrix(' + m.map(fmt).join(' ') + ')';
  const [a, b, c, d, e, f] = m, tol = 2e-6;   // stored matrices are rounded to 6 decimals
  if (Math.abs(a - d) < tol && Math.abs(b + c) < tol && Math.abs(a * a + b * b - 1) < 1e-5){
    if (Math.abs(b) < tol && a > 0) return 'translate(' + fmt(e) + ' ' + fmt(f) + ')';
    const snap = (v, q) => { const r = Math.round(v * q) / q; return Math.abs(v - r) < 2e-3 ? r : v; };
    const deg = snap(Math.atan2(b, a) * 180 / Math.PI, 100);
    // centre of rotation: solve (I - R)·c = t
    const k = (1 - a) * (1 - a) + b * b, cx = snap(((1 - a) * e - b * f) / k, 100), cy = snap((b * e + (1 - a) * f) / k, 100);
    const short = 'rotate(' + fmt(deg) + (Math.abs(cx) < 5e-5 && Math.abs(cy) < 5e-5 ? '' : ' ' + fmt(cx) + ' ' + fmt(cy)) + ')';
    // only use it if the printed form reproduces the matrix closely enough (0.05 px anywhere on the canvas)
    const back = mRotate(Number(fmt(deg)) * Math.PI / 180, Number(fmt(cx)), Number(fmt(cy)));
    if (short.length < full.length && back.every((v, i) => Math.abs(v - m[i]) < (i < 4 ? 1e-5 : 0.05))) return short;
  }
  return full;
}

export const mapPts = (pts, m) => pts.map(p => mApply(m, p));
export const roundPts = pts => pts.map(p => [Math.round(p[0]), Math.round(p[1])]);
// Every placement of a stroke: the identity plus one matrix per symmetry copy.
export const copiesOf = st => st.sym && st.sym.length ? [M_ID, ...st.sym] : [M_ID];
export const symKey = st => st.sym && st.sym.length ? st.sym.map(m => m.join(',')).join(';') : '';

// ----- bounds -----
export function ptsBBox(pts, box){
  box = box || [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of pts){ if (p[0] < box[0]) box[0] = p[0]; if (p[1] < box[1]) box[1] = p[1]; if (p[0] > box[2]) box[2] = p[0]; if (p[1] > box[3]) box[3] = p[1]; }
  return box;
}
// Geometric bounds of a stroke including its symmetry copies (the pen's width is not added).
export function strokeBBox(st, box){
  box = box || [Infinity, Infinity, -Infinity, -Infinity];
  for (const m of copiesOf(st)){
    const id = m === M_ID;
    ptsBBox(id ? st.pts : mapPts(st.pts, m), box);
    if (st.holes) for (const h of st.holes) ptsBBox(id ? h : mapPts(h, m), box);
  }
  return box;
}
export const boxValid = b => b[2] >= b[0] && b[3] >= b[1];
export const boxCenter = b => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

// ----- hit testing -----
export function distToSegment(p, a, b){
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
export function pointInRing(p, ring){
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++){
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function hitSource(st, p, tol){
  if (st.fill){ let n = pointInRing(p, st.pts) ? 1 : 0; if (st.holes) for (const h of st.holes) if (pointInRing(p, h)) n++; if (n % 2 === 1) return true; }
  const reach = (st.fill ? 1 : st.size / 2 + lookReach(st)) + tol, pts = st.pts, n = pts.length;
  if (n === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) <= reach;
  for (let i = 0; i + 1 < n; i++) if (distToSegment(p, pts[i], pts[i + 1]) <= reach) return true;
  return !!(st.closed || st.fill) && distToSegment(p, pts[n - 1], pts[0]) <= reach;
}
// Does point p touch the stroke (or any of its symmetry copies)? tol is extra slack in canvas px.
export function hitStroke(st, p, tol = 0){
  for (const m of copiesOf(st)) if (hitSource(st, m === M_ID ? p : mApply(mInv(m), p), tol)) return true;
  return false;
}
function segsCross(a, b, c, d){
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
// Does the stroke (any copy) reach into the closed region `poly`? Used for both the marquee (a 4-point poly) and the lasso.
export function strokeTouchesPoly(st, poly){
  const pb = ptsBBox(poly);
  for (const m of copiesOf(st)){
    const pts = m === M_ID ? st.pts : mapPts(st.pts, m), sb = ptsBBox(pts);
    if (sb[0] > pb[2] || sb[2] < pb[0] || sb[1] > pb[3] || sb[3] < pb[1]) continue;
    if (pts.some(p => pointInRing(p, poly))) return true;
    const n = pts.length, last = (st.closed || st.fill) ? n : n - 1;
    for (let i = 0; i < last; i++){ const a = pts[i], b = pts[(i + 1) % n]; for (let j = 0; j < poly.length; j++) if (segsCross(a, b, poly[j], poly[(j + 1) % poly.length])) return true; }
    if (st.fill && pointInRing(poly[0], pts)) return true;   // the region sits wholly inside a fill
  }
  return false;
}

// ----- transforming strokes -----
// Returns a new stroke moved by T. Symmetry copies are re-expressed (T∘m∘T⁻¹) so the whole figure moves together.
// Pen width scales with the transform. A non-uniform T cannot keep symmetry copies as isometries, so callers
// should expandSym() first when !mIsSimilarity(T) and the stroke has copies.
export function transformStroke(st, T){
  const out = { ...st, pts: roundPts(mapPts(st.pts, T)) };
  if (st.holes) out.holes = st.holes.map(h => roundPts(mapPts(h, T)));
  if (st.sym && st.sym.length) out.sym = st.sym.map(m => mRound(mConj(T, m)));
  const k = mScaleFactor(T);
  if (!st.fill && Math.abs(k - 1) > 1e-9) out.size = Math.max(1, Math.round(st.size * k * 2) / 2);
  return scaleLook(out, k);
}
// Turns one symmetric stroke into independent strokes, one per copy. Each keeps a distinct wobble seed.
export function expandSym(st){
  if (!st.sym || !st.sym.length) return [st];
  const { sym, ...rest } = st;
  return [rest, ...sym.map((m, i) => { const c = { ...rest, pts: roundPts(mapPts(st.pts, m)), j: ((st.j | 0) + (i + 1) * 7919) | 0 }; if (st.holes) c.holes = st.holes.map(h => roundPts(mapPts(h, m))); return c; })];
}
