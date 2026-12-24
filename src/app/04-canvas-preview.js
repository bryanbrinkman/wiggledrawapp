// ---------- canvas preview ----------
// Each layer renders to its own bitmap so the eraser only cuts that layer and so opacity and glitch treat the layer
// as one image, exactly like the exported SVG. Bitmaps are kept per layer and frame while memory allows, so
// playback and live drawing mostly copy pixels instead of re-stroking every path.
const cv = $('c'), ctx = cv.getContext('2d');
let frame = 0, lastTick = 0, live = null, dpr = 1, dirty = true;   // frame: ticks played so far (one tick is 1/fps s)
let allFrames = false;
// Onion skin: faint, tinted copies of the frames around the one being edited. An editor aid only: it is painted
// into the preview bitmaps, which no export reads.
const ONION = { on: true, prev: 1, next: 1, showPrev: true, showNext: true, opacity: 0.3, cPrev: '#e0457b', cNext: '#1f9d6b' };
try {
  const v = JSON.parse(localStorage.getItem('chainpainter:onion') || 'null');
  if (v && typeof v === 'object'){
    ONION.on = v.on !== false; ONION.showPrev = v.showPrev !== false; ONION.showNext = v.showNext !== false;
    for (const k of ['prev', 'next']) if (Number.isInteger(v[k])) ONION[k] = Math.max(1, Math.min(3, v[k]));
    if (typeof v.opacity === 'number') ONION.opacity = Math.max(0.05, Math.min(0.8, v.opacity));
    for (const k of ['cPrev', 'cNext']) ONION[k] = safeColor(v[k], ONION[k]);
  }
} catch { /* defaults */ }
const onionKey = () => [ONION.showPrev ? ONION.prev : 0, ONION.showNext ? ONION.next : 0, ONION.opacity, ONION.cPrev, ONION.cNext].join(',');
// The frame loop runs only while there is something to do: the animation is playing, or a repaint is pending.
// An idle editor, a paused drawing and a background tab schedule no frames at all.
let looping = false;
const wake = () => { if (!looping && !document.hidden){ looping = true; requestAnimationFrame(loop); } };
const touch = () => { dirty = true; wake(); };   // something visible changed: repaint on the next display frame
const requestDraw = touch;
// Playback follows the document's own timing (frame holds and loop mode, see lib/timeline.js), the same order the
// export and the GIF use. playRange narrows it to some frames while "Play selection" is on: a preview, never exported.
let playRange = null;
const playOrder = () => playSeq(S, S.frames, playRange);
// The frame on screen: the frame being edited when paused in frame-by-frame mode, else the playhead.
const dispFrame = () => (S.anim && !S.playing) ? S.cur : frameAtTick(playOrder(), frame, S.loop === 'once');
const seekFrame = f => { frame = tickOfFrame(playOrder(), f); };

// What to paint for each stroke on each frame (see strokeParts in lib/style.js), with the Path2D objects made from
// it. A stroke object never changes, so its entry stays valid until a setting that shapes it (its wiggle amount,
// the frame count, the seed) does.
const pathCache = new WeakMap();
function partsOf(st, L){
  const amp = strokeAmp(st, L, S), sig = amp + '|' + S.frames + '|' + S.seed;
  let e = pathCache.get(st);
  if (!e || e.sig !== sig){ e = { sig, parts: strokeFrames(st, amp, S.seed, S.frames) }; pathCache.set(st, e); }
  return e.parts;
}
const cachedParts = (st, L, f) => partsOf(st, L)[f];
// Strokes still being drawn or dragged change on every pointer move, so they are computed fresh and never cached.
const freshParts = (st, L, f) => strokeParts(st, strokeAmp(st, L, S), S.seed, f, S.frames);
const pathOfPart = p => p.p || (p.p = new Path2D(p.d));

// A see-through filled shape is painted whole and then faded, the way the SVG's opacity attribute does it;
// painting its fill and its edge separately would show the edge twice as dark.
let fadeC = null;
function fadeIn(c, alpha, st, fn){
  const W = c.canvas.width, H = c.canvas.height, m = c.getTransform();
  if (!fadeC) fadeC = document.createElement('canvas');
  if (fadeC.width !== W || fadeC.height !== H){ fadeC.width = W; fadeC.height = H; }
  const bb = ptsBBox(st.pts), pad = (st.fill ? 4 : st.size * 2) + 16 + lookReach(st);
  const cs = [[bb[0] - pad, bb[1] - pad], [bb[2] + pad, bb[1] - pad], [bb[2] + pad, bb[3] + pad], [bb[0] - pad, bb[3] + pad]].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]);
  const x0 = Math.max(0, Math.floor(Math.min(...cs.map(q => q[0])))), y0 = Math.max(0, Math.floor(Math.min(...cs.map(q => q[1]))));
  const x1 = Math.min(W, Math.ceil(Math.max(...cs.map(q => q[0])))), y1 = Math.min(H, Math.ceil(Math.max(...cs.map(q => q[1]))));
  if (x1 <= x0 || y1 <= y0) return;
  const g = fadeC.getContext('2d');
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(x0, y0, x1 - x0, y1 - y0);
  g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip(); g.setTransform(m); fn(g); g.restore();
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = alpha; c.drawImage(fadeC, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0); c.restore();
}
function paintStroke(c, st, parts){
  c.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over';
  for (const p of parts){
    const path = pathOfPart(p), a = st.erase || p.o === undefined ? 1 : p.o;
    if (p.k){ // filled region, plus a thin same-colour stroke so no anti-aliased seam shows under an outline
      const fill = g => { g.fillStyle = p.c; if (p.k === 'F') g.fill(path, 'evenodd'); else g.fill(path); g.strokeStyle = p.c; g.lineWidth = 2; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(path); };
      if (a < 1) fadeIn(c, a, st, fill); else fill(c);
      continue;
    }
    c.strokeStyle = st.erase ? '#000' : p.c;
    c.lineWidth = p.w; c.lineCap = p.cap || 'round'; c.lineJoin = p.join || 'round'; c.miterLimit = 4;
    if (p.dash){ c.setLineDash(p.dash.split(' ').map(Number)); c.lineDashOffset = p.off || 0; }
    if (p.echo) for (const [dx, dy, o] of p.echo){ c.globalAlpha = a * o; c.translate(dx, dy); c.stroke(path); c.translate(-dx, -dy); }
    c.globalAlpha = a; c.stroke(path); c.globalAlpha = 1;
    if (p.dash){ c.setLineDash([]); c.lineDashOffset = 0; }
  }
}
// Paints strokes in drawing order on frame f: erasers cut what came before them, symmetry copies are placed with
// the same matrices the export writes into <use transform>. partsOfStroke(stroke) → the parts to paint.
function paintList(c, list, f, partsOfStroke){
  for (const b of layerBlocks(list, f)) for (const [run, mats] of symRuns(b.items)) for (const m of symPlan(mats).order){
    if (m !== M_ID){ c.save(); c.transform(...m); }
    for (const st of run) paintStroke(c, st, partsOfStroke(st));
    if (m !== M_ID) c.restore();
  }
  c.globalCompositeOperation = 'source-over';
}
let onionC = null;
function paintOnion(c, L, f){
  const W = c.canvas.width, H = c.canvas.height, m = c.getTransform();
  const ghost = (pf, color, alpha) => {
    if (pf < 0 || pf >= S.frames) return;
    const list = L.strokes.filter(st => st.f === pf && !st.erase); if (!list.length) return;
    if (!onionC) onionC = document.createElement('canvas');
    if (onionC.width !== W || onionC.height !== H){ onionC.width = W; onionC.height = H; }
    const g = onionC.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, W, H); g.setTransform(m);
    paintList(g, list, pf, st => cachedParts(st, L, pf));
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, W, H);
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = alpha; c.drawImage(onionC, 0, 0); c.restore();
  };
  // nearer frames are stronger; frames still to come are a little fainter than the ones already drawn
  if (ONION.showPrev) for (let d = ONION.prev; d >= 1; d--) ghost(f - d, ONION.cPrev, ONION.opacity / d);
  if (ONION.showNext) for (let d = ONION.next; d >= 1; d--) ghost(f + d, ONION.cNext, ONION.opacity * 0.7 / d);
}
function paintLayerInto(c, L, f, onion){
  if (onion) paintOnion(c, L, f);
  paintList(c, L.strokes, f, st => cachedParts(st, L, f));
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
  const L = S.layers[li], key = li + ':' + f, stamp = layerAmp(L, S) + '|' + S.frames + '|' + S.seed + '|' + cv.width + 'x' + cv.height + (onion ? '|o' + onionKey() : '');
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
  const onion = S.anim && !S.playing && ONION.on && !viewing;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.fillStyle = S.bg; ctx.fillRect(0, 0, cv.width, cv.height);
  S.layers.forEach((L, li) => {
    if (!L.visible) return;
    const swap = previewLayer(li), extra = liveStrokes(li);
    if (!L.strokes.length && !swap && !extra) return;
    let o;
    if (swap){ const c = scratchFrom(null); paintList(c, swap.list, f, st => swap.fresh.has(st) ? freshParts(st, L, f) : cachedParts(st, L, f)); o = scratchC; }
    else {
      o = layerBitmap(li, f, onion);
      if (extra){ const c = scratchFrom(o); paintList(c, extra, f, st => freshParts(st, L, f)); o = scratchC; }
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
  if (S.playing && t - lastTick >= 1000 / S.fps){
    lastTick = t; frame++; dirty = true; tlTick();
    if (S.loop === 'once' && frame >= seqTicks(playOrder())){ frame = seqTicks(playOrder()) - 1; draw(); looping = false; stopAtEnd(); return; }   // played through once: rest on the last frame
  }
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
