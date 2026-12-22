// ---------- input ----------
let drawing = false, start = null, raw = [], moving = false, moved = [0, 0];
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
const touches = new Map(); let pinch = null, pendingFill = null;
function abortStroke(){   // a second finger landed: whatever the first finger began was not a stroke
  if (moving){ translateLayer(layer(), -moved[0], -moved[1], moveFrame()); moving = false; }
  drawing = false; live = null; pendingFill = null; draw();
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

cv.addEventListener('pointerdown', e => {
  if (viewing) return;
  if (!layer().visible){ toast('This layer is hidden'); return; }
  if (S.tool === 'move'){
    if (!layer().strokes.length){ toast('Nothing on this layer to move'); return; }
    e.preventDefault(); cv.setPointerCapture(e.pointerId); moving = true; start = pos(e); moved = [0, 0]; return;
  }
  if (budgetBytes() > LIMIT()){ e.preventDefault(); flashCanvas(); toast(FULL_MSG); return; }
  if (S.tool === 'fill'){ e.preventDefault(); if (e.pointerType === 'touch') pendingFill = { id: e.pointerId, p: pos(e) }; else bucketAt(pos(e)); return; }
  e.preventDefault(); cv.setPointerCapture(e.pointerId);
  drawing = true; start = pos(e); raw = [start];
  live = { color: S.color, size: S.size, pts: [start], closed: false, sharp: false, j: newSeed() };
  if (S.tool === 'eraser') live.erase = true;
  if (S.anim && !allFrames) live.f = S.cur;
  draw();
});
function applyMove(p){
  if (S.tool === 'pen' || S.tool === 'eraser'){ raw.push(p); live.pts = simplify(raw, SIMPLIFY_EPS); }
  else { const s = shapePts(S.tool, start, p); live.pts = s.pts; live.closed = s.closed; live.sharp = !!s.sharp; }
}
function dragMove(e){
  const p = pos(e), dx = Math.round(p[0] - start[0]) - moved[0], dy = Math.round(p[1] - start[1]) - moved[1];
  if (dx || dy){ translateLayer(layer(), dx, dy, moveFrame()); moved[0] += dx; moved[1] += dy; requestDraw(); }
}
cv.addEventListener('pointermove', e => {
  if (moving){ dragMove(e); return; }
  if (!drawing) return; applyMove(pos(e)); requestDraw();   // repainted on the next display frame, not once per event
});
cv.addEventListener('pointerup', e => {
  if (pendingFill && pendingFill.id === e.pointerId){ const f = pendingFill; pendingFill = null; bucketAt(f.p); return; }
  if (moving){ dragMove(e); moving = false; if (moved[0] || moved[1]) invalidate(); draw(); return; }
  if (!drawing) return; drawing = false;
  applyMove(pos(e));
  live.pts = live.pts.map(([x, y]) => [Math.round(x), Math.round(y)]);
  const L = layer(); L.strokes.push(live); live = null; touch();
  if (budgetBytes() > LIMIT()){ L.strokes.pop(); touch(); flashCanvas(); toast('That stroke would go over 96 KB. ' + FULL_HINT); return; }
  invalidate(); draw();
});
cv.addEventListener('pointercancel', () => {
  if (moving){ moving = false; if (moved[0] || moved[1]) invalidate(); }
  drawing = false; live = null; pendingFill = null; draw();
});
