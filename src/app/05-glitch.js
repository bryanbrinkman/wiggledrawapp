// ---------- glitch (per layer) ----------
// A glitched layer gets two colour-split ghosts behind it and two displaced slices on top, re-rolled every frame.
// The same numbers drive the canvas preview, the GIF and the exported SVG. Pure red / cyan keep the SVG filter tiny and exact.
const GLITCH_R = '#f00', GLITCH_C = '#0ff', GLITCH_BANDS = 3;
function glitchBands(li){   // three bands spread over the layer's own height, so slices always cut through the drawing
  const r = rand(S.seed + li * 7919 + 17); let lo = Infinity, hi = -Infinity;
  for (const st of S.layers[li].strokes){ if (st.erase) continue; for (const pt of st.pts){ if (pt[1] < lo) lo = pt[1]; if (pt[1] > hi) hi = pt[1]; } }
  if (!(hi > lo)){ lo = 0; hi = S.h; }
  lo = Math.max(0, Math.floor(lo)); hi = Math.min(S.h, Math.ceil(hi)); const span = Math.max(24, hi - lo);
  return Array.from({ length: GLITCH_BANDS }, (_, i) => {
    const h = Math.max(6, Math.round(span * (0.07 + r() * 0.09)));
    return { y: Math.max(0, Math.min(S.h - h, Math.round(lo + span * (i + 0.15 + r() * 0.7) / GLITCH_BANDS - h / 2))), h };
  });
}
function glitchFrame(li, f){
  const r = rand(S.seed + li * 7919 + (f + 1) * 104729);
  const a = 2 + Math.round(r() * Math.max(2, S.w / 128));   // ghost offset, canvas px
  const first = Math.floor(r() * GLITCH_BANDS), shift = () => (r() < 0.5 ? -1 : 1) * Math.round(S.w * (0.02 + r() * 0.06));
  return { a, slices: [{ b: first, dx: shift() }, { b: (first + 1) % GLITCH_BANDS, dx: shift() }] };
}
// Layer opacity: undefined means fully opaque. The layer is composited as a whole, so overlapping strokes do not darken each other.
const layerAlpha = L => (L && typeof L.opacity === 'number') ? Math.max(0.05, Math.min(1, L.opacity)) : 1;
const alphaAttr = a => String(+a.toFixed(2)).replace(/^0\./, '.');
let tintC = null;
function drawGlitch(target, src, li, f, k, alpha = 1){   // src: the rendered layer; k: device px per canvas px; alpha: the layer's opacity
  const g = glitchFrame(li, f), bands = glitchBands(li), W = src.width, H = src.height;
  if (!tintC) tintC = document.createElement('canvas');
  if (tintC.width !== W || tintC.height !== H){ tintC.width = W; tintC.height = H; }
  const tc = tintC.getContext('2d');
  for (const [color, dx] of [[GLITCH_R, -g.a], [GLITCH_C, g.a]]){
    tc.globalCompositeOperation = 'source-over'; tc.clearRect(0, 0, W, H); tc.drawImage(src, 0, 0);
    tc.globalCompositeOperation = 'source-in'; tc.fillStyle = color; tc.fillRect(0, 0, W, H);
    target.globalAlpha = 0.8 * alpha; target.drawImage(tintC, Math.round(dx * k), 0);
  }
  target.globalAlpha = alpha; target.drawImage(src, 0, 0);
  for (const sl of g.slices){ const b = bands[sl.b], y = Math.round(b.y * k), h = Math.round(b.h * k); if (h > 0) target.drawImage(src, 0, y, W, h, Math.round(sl.dx * k), y, W, h); }
  target.globalAlpha = 1;
}
function draw(){
  if (!cache) buildCache();
  const f = dispFrame();
  const onion = S.anim && !S.playing && onionOn && !viewing;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = S.bg; ctx.fillRect(0, 0, cv.width, cv.height);
  S.layers.forEach((L, li) => {
    if (!L.visible) return;
    const o = offCanvas(li), oc = o.getContext('2d');
    oc.setTransform(1, 0, 0, 1, 0, 0); oc.globalCompositeOperation = 'source-over'; oc.clearRect(0, 0, o.width, o.height);
    oc.scale(dpr, dpr);
    if (onion){
      for (const [pf, a] of [[f - 1, 0.28], [f + 1, 0.14]]){
        if (pf < 0 || pf >= S.frames) continue;
        oc.globalAlpha = a;
        for (const e of cache[li]) if (e.st.f === pf && !e.st.erase) paintStroke(oc, e.st, e.paths[pf]);
        oc.globalAlpha = 1;
      }
    }
    for (const e of cache[li]) if (inFrame(e.st, f)) paintStroke(oc, e.st, e.paths[f]);
    if (live && li === S.active) paintStroke(oc, live, new Path2D(framePaths(live, li * 100000 + L.strokes.length, layerAmp(L))[f]));
    if (L.glitch) drawGlitch(ctx, o, li, f, dpr, layerAlpha(L)); else { ctx.globalAlpha = layerAlpha(L); ctx.drawImage(o, 0, 0); ctx.globalAlpha = 1; }
  });
  if (flashOn){ ctx.fillStyle = 'rgba(255,60,40,.55)'; ctx.fillRect(0, 0, cv.width, cv.height); }
  if (!viewing && !live && !totalStrokes()){
    ctx.save(); ctx.scale(dpr, dpr); ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = Math.round(S.w / 26) + 'px "Pixelify Sans", monospace';
    ctx.fillText('draw here', S.w / 2, S.h / 2 - S.w / 40); ctx.font = Math.round(S.w / 40) + 'px "Pixelify Sans", monospace';
    ctx.fillText('press ? for shortcuts', S.w / 2, S.h / 2 + S.w / 40); ctx.restore();
  }
}
let flashOn = false;
function flashCanvas(){
  let k = 0;
  const step = () => { flashOn = k % 2 === 0; draw(); if (++k < 6) setTimeout(step, 110); };
  step();
}
const FULL_HINT = 'Undo a stroke, use Fit to 48 KB, or lower Frames';
const FULL_MSG = 'Canvas is full — 96 KB reached. ' + FULL_HINT;
function loop(t){
  if (S.playing && t - lastTick >= 1000 / S.fps){ lastTick = t; frame++; draw(); }
  requestAnimationFrame(loop);
}
function fitCanvas(){
  const stage = cv.parentElement, mobile = window.innerWidth < 720;
  // On phones the canvas takes the full width and up to ~70% of the screen height; the page scrolls for the controls.
  // On wide screens the stage is the whole left column, so the canvas grows to fill it.
  const maxW = mobile ? window.innerWidth - 12 : stage.clientWidth - 16;
  const maxH = mobile ? window.innerHeight * 0.7 : stage.clientHeight - 16;
  const sc = Math.max(0.2, Math.min(maxW / S.w, maxH / S.h, 4));
  const cssW = Math.floor(S.w * sc), cssH = Math.floor(S.h * sc);
  cv.style.width = cssW + 'px'; cv.style.height = cssH + 'px';
  // Backing store follows the displayed size (capped) so strokes stay crisp however big the canvas gets.
  dpr = Math.min(window.devicePixelRatio || 1, 3) * sc;
  if (cssW * dpr / sc > 4096 || cssH * dpr / sc > 4096) dpr = 4096 / Math.max(S.w, S.h);
  // Zoomed in: render more pixels so lines stay sharp, within a size phones can afford.
  if (view.z > 1) dpr = Math.max(dpr, Math.min(dpr * view.z, 2560 / Math.max(S.w, S.h)));
  cv.width = Math.round(S.w * dpr); cv.height = Math.round(S.h * dpr);
  applyView(); draw();
}
