// Stroke geometry → SVG path data. Pure: the same strings feed the canvas preview, the GIF and the export.
import { rand } from './rand.js';

// Midpoint quadratic smoothing: each vertex becomes a control point, so the wobble bends instead of kinks.
// Emitted as one explicit "q" followed by "t" shorthand segments: "t" infers its control point by reflecting
// the previous one through the current point, which for a midpoint chain lands on the next vertex. Each
// segment after the first therefore costs one coordinate pair. Midpoints are chosen from the *actual*
// (reflected) control so rounding never accumulates: every control stays within 1 px of its vertex.
// Relative coordinates + implicit repeated commands. The same string feeds the canvas preview and the export.
export function pathFrom(p, closed, smooth){
  const n = p.length;
  let cx = 0, cy = 0;
  const num = v => (v < 0 ? '' : ' ') + v;
  const M = u => { cx = u[0]; cy = u[1]; return 'M' + u[0] + ' ' + u[1]; };
  const to = u => { const t = num(u[0] - cx) + num(u[1] - cy); cx = u[0]; cy = u[1]; return t; };
  const mid = (u, v) => [Math.round((u[0] + v[0]) / 2), Math.round((u[1] + v[1]) / 2)];
  let d;
  if (n === 1) d = M(p[0]) + 'l0 0';
  else if (!smooth || n < 3){
    d = M(p[0]) + 'l';
    for (let i = 1; i < n; i++) d += to(p[i]);
    if (closed) d += 'z';
  } else {
    // Segment k has control c and ends at the midpoint of c and the next vertex.
    const verts = closed ? p.map((_, i) => p[(i + 1) % n]) : p.slice(2);   // "next vertex" for each segment
    let c = closed ? p[0] : p[1];
    d = M(closed ? mid(p[n - 1], p[0]) : p[0]);
    verts.forEach((v, k) => {
      const e = mid(c, v);
      if (k === 0) d += 'q' + num(c[0] - cx) + num(c[1] - cy) + num(e[0] - cx) + num(e[1] - cy);
      else d += (k === 1 ? 't' : '') + num(e[0] - cx) + num(e[1] - cy);
      c = [2 * e[0] - c[0], 2 * e[1] - c[1]]; cx = e[0]; cy = e[1];
    });
    d += closed ? 'z' : 'l' + to(p[n - 1]);
  }
  return d.replace(/([lqt]) /g, '$1');
}

// Douglas-Peucker: keep only the points that change the curve's shape by more than eps pixels.
// A slow, straight-ish stroke collapses to a handful of points instead of one per pointer sample.
export const SIMPLIFY_EPS = 1.5;
export function simplify(pts, eps){
  if (pts.length < 3) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  let maxD = -1, idx = 0;
  for (let i = 1; i < pts.length - 1; i++){
    const p = pts[i];
    const d = len ? Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len : Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (d > maxD){ maxD = d; idx = i; }
  }
  if (maxD <= eps) return [a, b];
  return simplify(pts.slice(0, idx + 1), eps).slice(0, -1).concat(simplify(pts.slice(idx), eps));
}
// Same reduction, returning which input indices were kept (so per-point data such as pen pressure can follow).
export function simplifyIdx(pts, eps){
  const keep = [0];
  const walk = (lo, hi) => {
    if (hi - lo < 2) return;
    const a = pts[lo], b = pts[hi], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    let maxD = -1, idx = lo;
    for (let i = lo + 1; i < hi; i++){
      const p = pts[i];
      const d = len ? Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len : Math.hypot(p[0] - a[0], p[1] - a[1]);
      if (d > maxD){ maxD = d; idx = i; }
    }
    if (maxD > eps){ walk(lo, idx); keep.push(idx); walk(idx, hi); }
  };
  if (pts.length > 1){ walk(0, pts.length - 1); keep.push(pts.length - 1); }
  return keep;
}
export function shapePts(tool, a, b){
  const [x0, y0] = a, [x1, y1] = b;
  if (tool === 'line'){
    const n = Math.max(2, Math.min(24, Math.round(Math.hypot(x1 - x0, y1 - y0) / 24)));
    const pts = []; for (let i = 0; i <= n; i++){ const t = i / n; pts.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]); }
    return { pts, closed: false, sharp: false };
  }
  if (tool === 'rect') return { pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true, sharp: true };
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
  const n = Math.max(12, Math.min(48, Math.round((rx + ry) / 6)));
  const pts = [];
  for (let i = 0; i < n; i++){ const t = i / n * Math.PI * 2; pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]); }
  return { pts, closed: true, sharp: false };
}
export function simplifyClosed(pts, eps){
  if (pts.length < 4) return pts;
  let far = 0, fd = -1;
  for (let i = 1; i < pts.length; i++){ const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd){ fd = d; far = i; } }
  const a = simplify(pts.slice(0, far + 1), eps), b = simplify(pts.slice(far).concat([pts[0]]), eps);
  return a.slice(0, -1).concat(b.slice(0, -1));
}
export const ringArea = p => { let a = 0; for (let i = 0, n = p.length; i < n; i++){ const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % n]; a += x0 * y1 - x1 * y0; } return a / 2; };
export const ringLength = p => { let l = 0; for (let i = 0, n = p.length; i < n; i++){ const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % n]; l += Math.hypot(x1 - x0, y1 - y0); } return l; };

// A fill is a closed polygon (st.pts) plus optional holes; every ring jitters like a stroke.
export const rings = st => st.fill ? [st.pts, ...(st.holes || [])] : [st.pts];
// How a stroke is painted: 'F' filled region (even-odd), 'P' pressure-sensitive pen (filled outline), '' plain line.
export const kindOf = st => st.fill ? 'F' : (st.pw && st.pw.length === st.pts.length && st.pts.length > 1 ? 'P' : '');

// Outline of a variable-width pen stroke: the centre line offset to both sides by half the local width, with
// pointed-round ends. st.pw holds a width multiplier per point. The outline is filled and given a 2 px stroke of
// the same colour (like fills), so each side is drawn 1 px inside to keep the visible width true.
export function outlineOf(pts, pw, size){
  const n = pts.length, left = [], right = [];
  const half = i => Math.max(0.5, size * pw[i] / 2 - 1);
  for (let i = 0; i < n; i++){
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const h = half(i), p = pts[i];
    left.push([p[0] - ty * h, p[1] + tx * h]); right.push([p[0] + ty * h, p[1] - tx * h]);
    if (i === 0) right.push([p[0] - tx * h, p[1] - ty * h]);          // start cap (added to the far end of the return side)
    if (i === n - 1) left.push([p[0] + tx * h, p[1] + ty * h]);       // end cap
  }
  // right was built start→end with the start cap after its first point; walk it back end→start, cap last
  const cap = right.splice(1, 1)[0];
  return left.concat(right.reverse(), [cap]).map(p => [Math.round(p[0]), Math.round(p[1])]);
}
function strokeD(st, jit){
  if (st.fill) return rings(st).map(rg => pathFrom(jit(rg), true, false)).join('');
  if (kindOf(st) === 'P') return pathFrom(outlineOf(jit(st.pts), st.pw, st.size), true, true);
  return pathFrom(jit(st.pts), st.closed, !st.sharp);
}
// The stroke exactly as drawn (no wobble).
export const basePath = st => strokeD(st, p => p);
// The stroke's path on one frame, jittered by up to `amp` px. key is the stroke's wobble seed (st.j).
export function framePath(st, key, amp, seed, f){
  const r = rand(seed + key * 7919 + f * 104729);
  return strokeD(st, pts => pts.map(([x, y]) => [Math.round(x + (amp ? (r() * 2 - 1) * amp : 0)), Math.round(y + (amp ? (r() * 2 - 1) * amp : 0))]));
}
// One path string per frame.
export function framePaths(st, key, amp, seed, frames){
  const out = [];
  for (let f = 0; f < frames; f++) out.push(framePath(st, key, amp, seed, f));
  return out;
}

// ----- pen pressure -----
// Pressure (0 to 1) becomes a width multiplier through a curve the artist picks: soft reacts early, firm needs a
// heavier hand. Light touches still leave a line (0.3×) and full pressure gives 1.7× the brush size.
export const PRESSURE_CURVES = { soft: 0.55, linear: 1, firm: 1.9 };
export const pressureWidth = (p, curve = 'linear') => Math.round((0.3 + 1.4 * Math.pow(Math.max(0, Math.min(1, p)), PRESSURE_CURVES[curve] || 1)) * 100) / 100;
// Raw pressure readings jitter; a short moving average keeps the line's edge even without lagging behind the hand.
export function smoothPressure(a){
  const n = a.length, out = new Array(n);
  for (let i = 0; i < n; i++){ let s = 0, w = 0; for (let k = -2; k <= 2; k++){ const j = i + k; if (j < 0 || j >= n) continue; const wt = 3 - Math.abs(k); s += a[j] * wt; w += wt; } out[i] = s / w; }
  return out;
}
// Final per-point widths for storage: steps of 0.05. A stroke whose pressure hardly varied is stored as a plain
// line at the matching size instead ({ size }), which is several times smaller in the export.
export function tidyPressure(pw, size){
  const q = pw.map(v => Math.round(Math.max(0.1, Math.min(2, v)) * 20) / 20), lo = Math.min(...q), hi = Math.max(...q);
  if (hi - lo <= 0.15){ const mean = q.reduce((a, b) => a + b, 0) / q.length; return { size: Math.max(1, Math.round(size * mean * 2) / 2) }; }
  return { pw: q };
}
