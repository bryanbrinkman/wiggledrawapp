// ---------- input ----------
function pos(e){
  const r = cv.getBoundingClientRect();
  return [ (e.clientX - r.left) * S.w / r.width, (e.clientY - r.top) * S.h / r.height ];
}
// ---------- zoom & pan: two-finger pinch on touch, Ctrl/⌘ + wheel (or a trackpad pinch) on desktop ----------
// The canvas is zoomed with a CSS transform. pos() reads the transformed box, so drawing stays accurate at any zoom.
const view = { z: 1, x: 0, y: 0 }, ZOOM_MAX = 8;
function applyView(){
  const W = cv.offsetWidth, H = cv.offsetHeight;
  view.z = Math.max(1, Math.min(ZOOM_MAX, view.z));
  view.x = Math.min(0, Math.max(W * (1 - view.z), view.x)); view.y = Math.min(0, Math.max(H * (1 - view.z), view.y));   // the canvas always covers its own frame
  cv.style.transform = view.z === 1 ? '' : 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.z + ')';
  const chip = $('zoomReset'); chip.hidden = view.z === 1; chip.textContent = Math.round(view.z * 100) + '% ×';
}
function zoomAt(cx, cy, z){   // zoom while keeping the canvas point under client (cx, cy) where it is
  const r = cv.getBoundingClientRect(), ox = r.left - view.x, oy = r.top - view.y, ux = (cx - r.left) / view.z, uy = (cy - r.top) / view.z;
  view.z = Math.max(1, Math.min(ZOOM_MAX, z)); view.x = cx - ox - ux * view.z; view.y = cy - oy - uy * view.z; applyView();
}
let sharpT = 0;
const sharpen = () => { clearTimeout(sharpT); sharpT = setTimeout(fitCanvas, 160); };   // once the gesture settles, re-render at the new zoom
$('zoomReset').addEventListener('click', () => { view.z = 1; view.x = view.y = 0; fitCanvas(); });
const touches = new Map(); let pinch = null;
function abortStroke(){   // a second finger landed: whatever the first finger began was not a stroke
  if (act){ const a = act; act = null; if (a.cancel) a.cancel(); }
  live = null; draw();
}
// Registered before the drawing handlers so a pinch can swallow its own events.
cv.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch') return;
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (touches.size < 2) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (touches.size > 2) return;
  abortStroke();
  const [a, b] = [...touches.values()], r = cv.getBoundingClientRect(), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: view.z, ox: r.left - view.x, oy: r.top - view.y, ux: (mx - r.left) / view.z, uy: (my - r.top) / view.z };
});
cv.addEventListener('pointermove', e => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (!pinch) return;
  e.stopImmediatePropagation();
  const [a, b] = [...touches.values()]; if (!b) return;
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  view.z = Math.max(1, Math.min(ZOOM_MAX, pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d));
  view.x = mx - pinch.ox - pinch.ux * view.z; view.y = my - pinch.oy - pinch.uy * view.z; applyView();
});
const endTouch = e => {
  if (!touches.delete(e.pointerId) || !pinch) return;
  e.stopImmediatePropagation();
  if (touches.size < 2){ pinch = null; sharpen(); }
};
cv.addEventListener('pointerup', endTouch); cv.addEventListener('pointercancel', endTouch);
cv.parentElement.addEventListener('wheel', e => {
  if (e.ctrlKey || e.metaKey){ e.preventDefault(); const dy = Math.max(-25, Math.min(25, e.deltaY * (e.deltaMode === 1 ? 16 : 1))); zoomAt(e.clientX, e.clientY, view.z * Math.exp(-dy * 0.01)); sharpen(); }
  else if (view.z > 1){ e.preventDefault(); view.x -= e.deltaX; view.y -= e.deltaY; applyView(); }   // zoomed in: the wheel pans
}, { passive: false });

// One pointer drives one action at a time. pointerdown picks the action for the tool in hand; the action object
// says what moving, lifting and cancelling mean. A second finger cancels it (see abortStroke above).
let act = null;
function pickAct(e, p){
  const knob = symKnobAct(e, p); if (knob) return knob;
  if (S.tool === 'select') return selectAct(e, p);
  const L = layer();
  if (!L.visible){ toast('This layer is hidden'); return null; }
  if (L.locked){ toast('This layer is locked'); return null; }
  if (S.tool === 'move'){
    if (!L.strokes.length){ toast('Nothing on this layer to move'); return null; }
    return moveLayerAct(p);
  }
  if (budgetBytes() > LIMIT()){ flashCanvas(); toast(FULL_MSG); return null; }
  if (S.tool === 'fill') return e.pointerType === 'touch' ? { up: () => bucketAt(p) } : (bucketAt(p), null);   // on touch, wait for the lift so a pinch never fills
  return drawAct(p);
}
function moveLayerAct(start){
  const before = L => L.strokes, L = layer(), orig = before(L); let dx = 0, dy = 0;
  const to = p => { const nx = Math.round(p[0] - start[0]), ny = Math.round(p[1] - start[1]); if (nx === dx && ny === dy) return; L.strokes = orig; translateLayer(L, nx, ny, moveFrame()); dx = nx; dy = ny; requestDraw(); };
  return { move: (e, p) => to(p), up: (e, p) => { to(p); if (dx || dy) invalidate(); draw(); }, cancel: () => { L.strokes = orig; draw(); } };
}
function drawAct(start){
  const tool = S.tool, raw = [start];
  const st = live = { color: S.color, size: S.size, pts: [start], closed: false, sharp: false, j: newSeed() };
  if (tool === 'eraser') st.erase = true;
  if (S.anim && !allFrames) st.f = S.cur;
  const mats = currentSym(); if (mats.length) st.sym = mats;   // mirrored copies show while drawing and are stored as one stroke
  const apply = p => {
    if (tool === 'pen' || tool === 'eraser'){ raw.push(p); st.pts = simplify(raw, SIMPLIFY_EPS); }
    else { const s = shapePts(tool, start, p); st.pts = s.pts; st.closed = s.closed; st.sharp = !!s.sharp; }
  };
  requestDraw();
  return {
    move: (e, p) => { apply(p); requestDraw(); },   // repainted on the next display frame, not once per event
    up: (e, p) => {
      apply(p); st.pts = st.pts.map(([x, y]) => [Math.round(x), Math.round(y)]);
      const L = layer(); L.strokes.push(st); live = null;
      if (budgetBytes() > LIMIT()){ L.strokes.pop(); flashCanvas(); toast('That stroke would go over 96 KB. ' + FULL_HINT); return; }
      invalidate(); draw();
    },
    cancel: () => { live = null; draw(); },
  };
}
cv.addEventListener('pointerdown', e => {
  if (viewing || act) return;
  const a = pickAct(e, pos(e)); if (!a) return;
  e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic pointers cannot be captured */ }
  a.id = e.pointerId; act = a;
});
cv.addEventListener('pointermove', e => { if (act && act.id === e.pointerId && act.move) act.move(e, pos(e)); });
cv.addEventListener('pointerup', e => { if (!act || act.id !== e.pointerId) return; const a = act; act = null; if (a.up) a.up(e, pos(e)); });
cv.addEventListener('pointercancel', e => { if (!act || act.id !== e.pointerId) return; const a = act; act = null; if (a.cancel) a.cancel(); });
