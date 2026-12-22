// ---------- fill bucket ----------
// Flood-fills the tapped region on a 1:1 raster of everything visible, traces the region's outline (and holes)
// into polygons, simplifies them, and stores the result as a filled path beneath the strokes on the active layer.
const FILL_EPS = 1;
function boundaryMask(){
  const W = S.w, H = S.h;
  const m = document.createElement('canvas'); m.width = W; m.height = H; const mc = m.getContext('2d');
  const t = document.createElement('canvas'); t.width = W; t.height = H; const tc = t.getContext('2d');
  S.layers.forEach(L => {
    if (!L.visible || !L.strokes.length) return;
    tc.globalCompositeOperation = 'source-over'; tc.clearRect(0, 0, W, H);
    for (const st of L.strokes) if (!st.fill && inFrame(st, dispFrame())) paintStroke(tc, st.erase ? st : { ...st, color: '#000' }, new Path2D(basePath(st)));
    mc.globalCompositeOperation = 'source-over'; mc.drawImage(t, 0, 0);
  });
  const d = mc.getImageData(0, 0, W, H).data, mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3] >= 128 ? 1 : 0;
  return mask;
}
function floodFill(mask, sx, sy){
  const W = S.w, H = S.h, reg = new Uint8Array(W * H), stack = [sy * W + sx]; reg[stack[0]] = 1; let count = 1;
  const push = j => { if (!reg[j] && !mask[j]){ reg[j] = 1; count++; stack.push(j); } };
  while (stack.length){
    const i = stack.pop(), x = i % W, y = (i - x) / W;
    if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (y > 0) push(i - W); if (y < H - 1) push(i + W);
  }
  reg.count = count; return reg;
}
// Boundary edges of the region, walked clockwise (region on the right), linked into closed loops.
function traceRegion(reg){
  const W = S.w, H = S.h, VW = W + 1, edges = new Map();
  const add = (x0, y0, x1, y1) => { const k = y0 * VW + x0, e = y1 * VW + x1, a = edges.get(k); if (a) a.push(e); else edges.set(k, [e]); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++){
    if (!reg[y * W + x]) continue;
    if (y === 0 || !reg[(y - 1) * W + x]) add(x, y, x + 1, y);
    if (x === W - 1 || !reg[y * W + x + 1]) add(x + 1, y, x + 1, y + 1);
    if (y === H - 1 || !reg[(y + 1) * W + x]) add(x + 1, y + 1, x, y + 1);
    if (x === 0 || !reg[y * W + x - 1]) add(x, y + 1, x, y);
  }
  const loops = [];
  for (const [k0, ends0] of edges){
    while (ends0.length){
      const loop = []; let k = k0, dx = 0, dy = 0;
      for (;;){
        const ends = edges.get(k); if (!ends || !ends.length) break;
        const x = k % VW, y = (k - x) / VW;
        let pick = 0;
        if (ends.length > 1 && (dx || dy)){ // at a pinch, prefer the tightest (right) turn
          let best = -Infinity;
          ends.forEach((e, i) => { const ex = e % VW, ey = (e - ex) / VW, c = dx * (ey - y) - dy * (ex - x); if (c > best){ best = c; pick = i; } });
        }
        const e = ends.splice(pick, 1)[0], ex = e % VW, ey = (e - ex) / VW;
        loop.push([x, y]); dx = ex - x; dy = ey - y; k = e;
        if (k === k0) break;
      }
      if (loop.length >= 3) loops.push(loop);
    }
  }
  return loops;
}
function simplifyClosed(pts, eps){
  if (pts.length < 4) return pts;
  let far = 0, fd = -1;
  for (let i = 1; i < pts.length; i++){ const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd){ fd = d; far = i; } }
  const a = simplify(pts.slice(0, far + 1), eps), b = simplify(pts.slice(far).concat([pts[0]]), eps);
  return a.slice(0, -1).concat(b.slice(0, -1));
}
const ringArea = p => { let a = 0; for (let i = 0, n = p.length; i < n; i++){ const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % n]; a += x0 * y1 - x1 * y0; } return a / 2; };
const ringLength = p => { let l = 0; for (let i = 0, n = p.length; i < n; i++){ const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % n]; l += Math.hypot(x1 - x0, y1 - y0); } return l; };
const hitCtx = document.createElement('canvas').getContext('2d');
const hitFill = (st, p) => hitCtx.isPointInPath(new Path2D(basePath(st)), p[0], p[1], 'evenodd');
function bucketAt(p){
  const L = layer(), x = Math.floor(p[0]), y = Math.floor(p[1]);
  if (x < 0 || y < 0 || x >= S.w || y >= S.h) return;
  const mask = boundaryMask();
  if (mask[y * S.w + x]){ toast('Tap inside an empty area to fill it'); return; }
  const reg = floodFill(mask, x, y);
  // Tapping an existing fill whose region is (still) this whole area recolours it instead of stacking a new fill.
  // If new strokes have since carved a smaller region out of it, a new fill is made for just that region.
  for (let i = L.strokes.length - 1; i >= 0; i--){
    const st = L.strokes[i];
    if (!st.fill || !inFrame(st, dispFrame()) || !hitFill(st, p)) continue;
    // Raster vs polygon differ by about half a pixel along the perimeter; anything carved out beyond that is real.
    const all = rings(st), fillArea = Math.abs(ringArea(st.pts)) - all.slice(1).reduce((a, h) => a + Math.abs(ringArea(h)), 0);
    const tol = 0.6 * all.reduce((a, r) => a + ringLength(r), 0) + 32;
    if (fillArea - reg.count > tol) break;
    if (st.color === S.color){ toast('Already that colour'); return; }
    L.ops.push({ t: 'recolor', idx: i, from: st.color, to: S.color }); L.redo = []; st.color = S.color; invalidate(); draw(); return;
  }
  const loops = traceRegion(reg).map(l => simplifyClosed(l, FILL_EPS)).filter(l => l.length >= 3 && Math.abs(ringArea(l)) >= 4);
  if (!loops.length) return;
  loops.sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
  const st = { color: S.color, size: 2, fill: true, pts: loops[0], closed: true, sharp: true };
  if (S.anim && !allFrames) st.f = S.cur;
  if (loops.length > 1) st.holes = loops.slice(1);
  // Fills sit beneath this layer's strokes, above its earlier fills.
  const first = L.strokes.findIndex(s => !s.fill), at = first < 0 ? L.strokes.length : first;
  L.strokes.splice(at, 0, st);
  if (budgetBytes() > LIMIT()){ L.strokes.splice(at, 1); flashCanvas(); toast('That fill would go over 96 KB. ' + FULL_HINT); return; }
  L.ops.push({ t: 'insert', idx: at }); L.redo = []; invalidate(); draw();
}
