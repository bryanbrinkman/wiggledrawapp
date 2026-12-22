// ---------- canvas preview ----------
// Each layer renders to its own bitmap so the eraser only cuts that layer and so opacity and glitch treat the layer
// as one image, exactly like the exported SVG. Bitmaps are kept per layer and frame while memory allows, so
// playback and live drawing mostly copy pixels instead of re-stroking every path.
const cv = $('c'), ctx = cv.getContext('2d');
let frame = 0, lastTick = 0, live = null, dpr = 1, dirty = true;
let allFrames = false, onionOn = true;
// The frame loop runs only while there is something to do: the animation is playing, or a repaint is pending.
// An idle editor, a paused drawing and a background tab schedule no frames at all.
let looping = false;
const wake = () => { if (!looping && !document.hidden){ looping = true; requestAnimationFrame(loop); } };
const touch = () => { dirty = true; wake(); };   // something visible changed: repaint on the next display frame
const requestDraw = touch;
// The frame on screen: the frame being edited when paused in frame-by-frame mode, else the playhead.
const dispFrame = () => (S.anim && !S.playing) ? S.cur : frame % S.frames;

// Path data and Path2D objects per stroke and frame. A stroke object never changes, so its entry stays valid until
// a setting that shapes the wobble (amount, frame count, seed) does.
const pathCache = new WeakMap();
function pathsOf(st, L){
  const amp = layerAmp(L, S), sig = amp + '|' + S.frames + '|' + S.seed;
  let e = pathCache.get(st);
  if (!e || e.sig !== sig){ e = { sig, d: framePaths(st, st.j, amp, S.seed, S.frames), p: [] }; pathCache.set(st, e); }
  return e;
}
const dOf = (st, L) => pathsOf(st, L).d;
const cachedPath = (st, L, f) => { const e = pathsOf(st, L); return e.p[f] || (e.p[f] = new Path2D(e.d[f])); };
// Strokes still being drawn or dragged change on every pointer move, so they are computed fresh and never cached.
const freshPath = (st, L, f) => new Path2D(framePath(st, st.j, layerAmp(L, S), S.seed, f));

function paintStroke(c, st, path){
  c.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over';
  const kind = kindOf(st);
  if (kind){ // filled region, plus a thin same-colour stroke so no anti-aliased seam shows under an outline
    c.fillStyle = st.color; if (kind === 'F') c.fill(path, 'evenodd'); else c.fill(path);
    c.strokeStyle = st.color; c.lineWidth = 2; c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke(path); return;
  }
  c.strokeStyle = st.erase ? '#000' : st.color;
  c.lineWidth = st.size; c.lineCap = 'round'; c.lineJoin = 'round';
  c.stroke(path);
}
// Paints strokes in drawing order on frame f: erasers cut what came before them, symmetry copies are placed with
// the same matrices the export writes into <use transform>. pathFor(stroke) → Path2D.
function paintList(c, list, f, pathFor){
  for (const b of layerBlocks(list, f)) for (const [run, mats] of symRuns(b.items)) for (const m of symPlan(mats).order){
    if (m !== M_ID){ c.save(); c.transform(...m); }
    for (const st of run) paintStroke(c, st, pathFor(st));
    if (m !== M_ID) c.restore();
  }
  c.globalCompositeOperation = 'source-over';
}
function paintLayerInto(c, L, f, onion){
  if (onion){
    for (const [pf, a] of [[f - 1, 0.28], [f + 1, 0.14]]){
      if (pf < 0 || pf >= S.frames) continue;
      c.globalAlpha = a; paintList(c, L.strokes.filter(st => st.f === pf && !st.erase), pf, st => cachedPath(st, L, pf)); c.globalAlpha = 1;
    }
  }
  paintList(c, L.strokes, f, st => cachedPath(st, L, f));
}

// Bitmap cache: "layer:frame" → canvas, least recently used first. The budget is a pixel count, so a big canvas keeps
// fewer frames; with too little room for every frame, playback simply repaints the ones that fell out.
// A bitmap is still good when the layer holds the very same stroke objects in the same order (strokes are never
// edited in place) and the settings that shape them are unchanged, so nothing has to remember to invalidate it:
// drawing a stroke repaints one layer, and undo repaints only the layers that actually differ.
const bitmaps = new Map(), spare = [];
const coarse = matchMedia('(pointer:coarse)').matches;
function bitmapBudget(){ return Math.max(S.layers.length + 1, Math.floor((coarse ? 24e6 : 72e6) / Math.max(1, cv.width * cv.height))); }
function dropBitmaps(){ for (const e of bitmaps.values()) spare.push(e.cv); bitmaps.clear(); spare.length = Math.min(spare.length, 4); }
function layerBitmap(li, f, onion){
  const L = S.layers[li], key = li + ':' + f, stamp = layerAmp(L, S) + '|' + S.frames + '|' + S.seed + '|' + cv.width + 'x' + cv.height + (onion ? '|o' : '');
  let e = bitmaps.get(key);
  if (e){ bitmaps.delete(key); const r = e.refs, n = L.strokes; if (e.stamp === stamp && r.length === n.length && r.every((st, i) => st === n[i])){ bitmaps.set(key, e); return e.cv; } }
  else {
    const room = bitmapBudget();
    while (bitmaps.size >= room){ const old = bitmaps.keys().next().value; spare.push(bitmaps.get(old).cv); bitmaps.delete(old); }
    e = { cv: spare.pop() || document.createElement('canvas') };
  }
  const o = e.cv; if (o.width !== cv.width || o.height !== cv.height){ o.width = cv.width; o.height = cv.height; }
  const oc = o.getContext('2d');
  oc.setTransform(1, 0, 0, 1, 0, 0); oc.globalCompositeOperation = 'source-over'; oc.globalAlpha = 1; oc.clearRect(0, 0, o.width, o.height);
  oc.scale(dpr, dpr); paintLayerInto(oc, L, f, onion);
  e.stamp = stamp; e.refs = L.strokes.slice(); bitmaps.set(key, e); return o;
}
let scratchC = null;
function scratchFrom(src){   // a throwaway copy of a layer bitmap to draw in-progress strokes onto
  if (!scratchC) scratchC = document.createElement('canvas');
  if (scratchC.width !== cv.width || scratchC.height !== cv.height){ scratchC.width = cv.width; scratchC.height = cv.height; }
  const c = scratchC.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'copy';
  if (src) c.drawImage(src, 0, 0); else c.clearRect(0, 0, scratchC.width, scratchC.height);
  c.globalCompositeOperation = 'source-over'; c.scale(dpr, dpr); return c;
}
// Hooks other parts of the editor fill in:
//   liveStrokes(li)  → strokes in progress to paint on top of layer li (the pen stroke under the pointer)
//   previewLayer(li) → { list, fresh } : a whole replacement stroke list for layer li while something on it is being
//                      dragged; fresh is the Set of strokes in it that are new this instant (not cached)
//   overlays         → functions that draw guides and handles last, in canvas units. They exist only on screen:
//                      no export ever reads this canvas (SVG and PNG come from the document, GIF from its own render).
const liveStrokes = li => (live && li === S.active) ? (Array.isArray(live) ? live : [live]) : null;
let previewLayer = () => null;
const overlays = [];
// Canvas units per CSS pixel on screen, so guides and handles keep a constant size at any zoom.
const unitPx = () => S.w / Math.max(1, cv.offsetWidth * view.z);

let tintC = null;
function drawGlitch(target, src, li, f, k, alpha = 1){   // src: the rendered layer; k: device px per canvas px; alpha: the layer's opacity
  const g = glitchFrame(S, li, f), bands = glitchBands(S, li), W = src.width, H = src.height;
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
  dirty = false; if (S.playing) wake();
  const f = dispFrame();
  const onion = S.anim && !S.playing && onionOn && !viewing;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.fillStyle = S.bg; ctx.fillRect(0, 0, cv.width, cv.height);
  S.layers.forEach((L, li) => {
    if (!L.visible) return;
    const swap = previewLayer(li), extra = liveStrokes(li);
    if (!L.strokes.length && !swap && !extra) return;
    let o;
    if (swap){ const c = scratchFrom(null); paintList(c, swap.list, f, st => swap.fresh.has(st) ? freshPath(st, L, f) : cachedPath(st, L, f)); o = scratchC; }
    else {
      o = layerBitmap(li, f, onion);
      if (extra){ const c = scratchFrom(o); paintList(c, extra, f, st => freshPath(st, L, f)); o = scratchC; }
    }
    if (L.glitch) drawGlitch(ctx, o, li, f, dpr, layerAlpha(L)); else { ctx.globalAlpha = layerAlpha(L); ctx.drawImage(o, 0, 0); ctx.globalAlpha = 1; }
  });
  if (flashOn){ ctx.fillStyle = 'rgba(255,60,40,.55)'; ctx.fillRect(0, 0, cv.width, cv.height); }
  if (!viewing && !live && !totalStrokes()){
    ctx.save(); ctx.scale(dpr, dpr); ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = Math.round(S.w / 26) + 'px "Pixelify Sans", monospace';
    ctx.fillText('draw here', S.w / 2, S.h / 2 - S.w / 40); ctx.font = Math.round(S.w / 40) + 'px "Pixelify Sans", monospace';
    ctx.fillText('press ? for shortcuts', S.w / 2, S.h / 2 + S.w / 40); ctx.restore();
  }
  if (overlays.length && !viewing){ ctx.save(); ctx.scale(dpr, dpr); for (const fn of overlays) fn(ctx); ctx.restore(); }
}
let flashOn = false;
function flashCanvas(){
  let k = 0;
  const step = () => { flashOn = k % 2 === 0; draw(); if (++k < 6) setTimeout(step, 110); };
  step();
}
const FULL_HINT = 'Undo a stroke, use Fit to 48 KB, or lower Frames';
const FULL_MSG = 'Canvas is full — 96 KB reached. ' + FULL_HINT;
// One animation-frame loop: advance the playhead at the piece's speed, and repaint at most once per display frame
// when something asked for it. Nothing is painted while the tab is hidden.
function loop(t){
  if (document.hidden){ looping = false; return; }
  if (S.playing && t - lastTick >= 1000 / S.fps){ lastTick = t; frame++; dirty = true; }
  if (dirty) draw();
  if (S.playing) requestAnimationFrame(loop); else looping = false;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden){ dirty = true; wake(); } });
function fitCanvas(){
  // The stage is a box of its own in both layouts (the left column on wide screens, everything above the toolbar
  // on phones and tablets), so the canvas grows to fill it.
  const stage = cv.parentElement, pad = document.body.classList.contains('mobile') ? 10 : 16;
  const maxW = stage.clientWidth - pad, maxH = stage.clientHeight - pad;
  const sc = Math.max(0.2, Math.min(maxW / S.w, maxH / S.h, 4));
  const cssW = Math.floor(S.w * sc), cssH = Math.floor(S.h * sc);
  cv.style.width = cssW + 'px'; cv.style.height = cssH + 'px';
  // Backing store follows the displayed size (capped) so strokes stay crisp however big the canvas gets.
  dpr = Math.min(window.devicePixelRatio || 1, 3) * sc;
  if (cssW * dpr / sc > 4096 || cssH * dpr / sc > 4096) dpr = 4096 / Math.max(S.w, S.h);
  // Zoomed in: render more pixels so lines stay sharp, within a size phones can afford.
  if (view.z > 1) dpr = Math.max(dpr, Math.min(dpr * view.z, 2560 / Math.max(S.w, S.h)));
  const w = Math.round(S.w * dpr), h = Math.round(S.h * dpr);
  if (cv.width !== w || cv.height !== h){ cv.width = w; cv.height = h; dropBitmaps(); }
  applyView(); draw();
}
