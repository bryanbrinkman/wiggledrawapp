// ---------- deterministic jitter (same in preview and export) ----------
function rand(seed){ // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// A fill is a closed polygon (st.pts) plus optional holes; every ring jitters like a stroke.
const rings = st => st.fill ? [st.pts, ...(st.holes || [])] : [st.pts];
const basePath = st => st.fill ? rings(st).map(rg => pathFrom(rg, true, false)).join('') : pathFrom(st.pts, st.closed, !st.sharp);
// Effective wiggle amount for a layer: its own override, else the global Amount.
const layerAmp = L => (L && typeof L.amp === 'number') ? L.amp : S.amp;
function framePaths(st, key, amp){
  const out = [];
  const a = amp === undefined ? S.amp : amp;
  for (let f = 0; f < S.frames; f++){
    const r = rand(S.seed + key * 7919 + f * 104729);
    const jit = pts => pts.map(([x, y]) => [Math.round(x + (a ? (r() * 2 - 1) * a : 0)), Math.round(y + (a ? (r() * 2 - 1) * a : 0))]);
    out.push(st.fill ? rings(st).map(rg => pathFrom(jit(rg), true, false)).join('') : pathFrom(jit(st.pts), st.closed, !st.sharp));
  }
  return out;
}
// Midpoint quadratic smoothing: each vertex becomes a control point, so the wobble bends instead of kinks.
// Emitted as one explicit "q" followed by "t" shorthand segments: "t" infers its control point by reflecting
// the previous one through the current point, which for a midpoint chain lands on the next vertex. Each
// segment after the first therefore costs one coordinate pair. Midpoints are chosen from the *actual*
// (reflected) control so rounding never accumulates: every control stays within 1 px of its vertex.
// Relative coordinates + implicit repeated commands. The same string feeds the canvas preview and the export.
function pathFrom(p, closed, smooth){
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
