// ---------- geometry helpers ----------
// Douglas-Peucker: keep only the points that change the curve's shape by more than eps pixels.
// A slow, straight-ish stroke collapses to a handful of points instead of one per pointer sample.
const SIMPLIFY_EPS = 1.5;
function simplify(pts, eps){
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
function shapePts(tool, a, b){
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
