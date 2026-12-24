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
// ----- touch and stylus -----
// One finger draws; two fingers pan and pinch-zoom; a two-finger tap undoes and a three-finger tap redoes.
// A stylus draws with pressure. While a stylus is in use, touches are taken for the resting hand and ignored,
// and in "Pen only" mode a finger never draws at all: it pans instead.
const INPUT = { penOnly: false, pressure: 'linear', lastPen: -1e9, penDown: false };
try { const v = JSON.parse(localStorage.getItem('chainpainter:input') || 'null'); if (v){ INPUT.penOnly = !!v.penOnly; if (PRESSURE_CURVES[v.pressure] !== undefined || v.pressure === 'off') INPUT.pressure = v.pressure; } } catch { /* defaults */ }
const saveInput = () => { try { localStorage.setItem('chainpainter:input', JSON.stringify({ penOnly: INPUT.penOnly, pressure: INPUT.pressure })); } catch { /* private mode */ } };
function renderPen(){
  const seen = (() => { try { return localStorage.getItem('chainpainter:pen') === '1'; } catch { return false; } })();
  $('penRow').hidden = !(seen || matchMedia('(pointer:coarse)').matches || INPUT.penOnly);
  $('penPressure').value = INPUT.pressure; $('penOnly').setAttribute('aria-pressed', String(INPUT.penOnly));
}
function notePen(){ if ($('penRow').hidden){ try { localStorage.setItem('chainpainter:pen', '1'); } catch { /* fine */ } renderPen(); } }
$('penPressure').addEventListener('change', e => { INPUT.pressure = e.target.value; saveInput(); });
$('penOnly').addEventListener('click', () => { INPUT.penOnly = !INPUT.penOnly; saveInput(); renderPen(); toast(INPUT.penOnly ? 'Pen only: fingers pan and zoom, the stylus draws' : 'Fingers draw again'); });
renderPen();

const touches = new Map(), ignored = new Set(); let pinch = null, pan = null, tapG = null;
const TAP_MS = 350, TAP_SLOP = 12;
function abortStroke(){   // a second finger or the stylus arrived: whatever the first contact began was not a stroke
  if (act){ const a = act; act = null; if (a.cancel) a.cancel(); }
  live = null; draw();
}
// A touch that is really the side of the hand: the stylus is down or was a moment ago, or the contact is very large.
const isPalm = e => INPUT.penDown || performance.now() - INPUT.lastPen < 700 || Math.max(e.width || 0, e.height || 0) > 90;
// Registered before the drawing handlers so gestures can swallow their own events.
cv.addEventListener('pointerdown', e => {
  if (e.pointerType === 'pen'){
    INPUT.penDown = true; INPUT.lastPen = performance.now(); notePen();
    if (act && act.touch) abortStroke();   // the hand landed first and started a mark: the stylus takes over
    pinch = null; pan = null; tapG = null;
    for (const id of touches.keys()) ignored.add(id); touches.clear();
    return;
  }
  if (e.pointerType !== 'touch') return;
  if (isPalm(e)){ ignored.add(e.pointerId); e.preventDefault(); e.stopImmediatePropagation(); return; }
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (touches.size === 1) tapG = { t0: performance.now(), max: 1, moved: false, starts: new Map() };
  if (tapG){ tapG.starts.set(e.pointerId, [e.clientX, e.clientY]); tapG.max = Math.max(tapG.max, touches.size); }
  if (touches.size < 2){
    if (INPUT.penOnly && !viewing){ e.preventDefault(); e.stopImmediatePropagation(); pan = { id: e.pointerId, x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; }
    return;
  }
  e.preventDefault(); e.stopImmediatePropagation();
  if (touches.size > 2) return;
  abortStroke(); pan = null;
  const [a, b] = [...touches.values()], r = cv.getBoundingClientRect(), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: view.z, ox: r.left - view.x, oy: r.top - view.y, ux: (mx - r.left) / view.z, uy: (my - r.top) / view.z };
});
cv.addEventListener('pointermove', e => {
  if (ignored.has(e.pointerId)){ e.stopImmediatePropagation(); return; }
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  if (tapG && !tapG.moved){ const s0 = tapG.starts.get(e.pointerId); if (s0 && Math.hypot(e.clientX - s0[0], e.clientY - s0[1]) > TAP_SLOP) tapG.moved = true; }
  if (pan && pan.id === e.pointerId){ e.stopImmediatePropagation(); view.x = pan.vx + e.clientX - pan.x; view.y = pan.vy + e.clientY - pan.y; applyView(); return; }
  if (!pinch) return;
  e.stopImmediatePropagation();
  if (tapG && !tapG.moved) return;   // still a possible tap: fingers resting on the glass must not nudge the zoom
  const [a, b] = [...touches.values()]; if (!b) return;
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  view.z = Math.max(1, Math.min(ZOOM_MAX, pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d));
  view.x = mx - pinch.ox - pinch.ux * view.z; view.y = my - pinch.oy - pinch.uy * view.z; applyView();
});
const endTouch = e => {
  if (e.pointerType === 'pen'){ INPUT.penDown = false; INPUT.lastPen = performance.now(); return; }
  if (ignored.delete(e.pointerId)){ e.stopImmediatePropagation(); return; }
  if (!touches.delete(e.pointerId)) return;
  const wasPinch = !!pinch, wasPan = pan && pan.id === e.pointerId;
  if (wasPinch || wasPan) e.stopImmediatePropagation();
  if (wasPan) pan = null;
  if (pinch && touches.size < 2){ pinch = null; sharpen(); }
  if (touches.size === 0){
    const g = tapG; tapG = null;
    // All fingers up again quickly without having moved: a tap. Two fingers undo, three redo.
    if (g && e.type === 'pointerup' && !g.moved && !viewing && performance.now() - g.t0 < TAP_MS && (g.max === 2 || g.max === 3)){
      if (g.max === 2){ if (hist.canUndo){ undoDoc(); toast('Undo'); } else toast('Nothing to undo'); }
      else if (hist.canRedo){ redoDoc(); toast('Redo'); } else toast('Nothing to redo');
    }
  }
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
  return drawAct(p, e);
}
function moveLayerAct(start){
  const before = L => L.strokes, L = layer(), orig = before(L); let dx = 0, dy = 0;
  const to = p => { const nx = Math.round(p[0] - start[0]), ny = Math.round(p[1] - start[1]); if (nx === dx && ny === dy) return; L.strokes = orig; translateLayer(L, nx, ny, moveFrame()); dx = nx; dy = ny; requestDraw(); };
  return { move: (e, p) => to(p), up: (e, p) => { to(p); if (dx || dy) invalidate(); draw(); }, cancel: () => { L.strokes = orig; draw(); } };
}
// Width multiplier for a pen pressure reading (0 to 1), by the chosen curve.
const pressureOf = e => (e.pressure > 0 && e.pressure <= 1) ? e.pressure : 0.5;
function drawAct(start, e0){
  const tool = S.tool, raw = [start], freehand = tool === 'pen' || tool === 'eraser';
  // Pressure applies to the pencil, from a stylus (or anything that really reports pressure), when it is switched on.
  const sensitive = tool === 'pen' && INPUT.pressure !== 'off' && e0.pointerType === 'pen', praw = sensitive ? [pressureOf(e0)] : null;
  const st = live = { color: S.color, size: S.size, pts: [start], closed: false, sharp: false, j: newSeed() };
  if (tool === 'eraser') st.erase = true;
  Object.assign(st, lookForNew(st));   // the brush's style and motion; shows while drawing
  if (S.anim && !allFrames) st.f = S.cur;
  const mats = currentSym(); if (mats.length) st.sym = mats;   // mirrored copies show while drawing and are stored as one stroke
  const rebuild = () => {
    if (!sensitive){ st.pts = simplify(raw, SIMPLIFY_EPS); return; }
    const keep = simplifyIdx(raw, SIMPLIFY_EPS), sm = smoothPressure(praw);
    st.pts = keep.map(i => raw[i]); st.pw = keep.map(i => pressureWidth(sm[i], INPUT.pressure));
  };
  const add = (ev, p) => {
    if (!freehand){ const s = shapePts(tool, start, p); st.pts = s.pts; st.closed = s.closed; st.sharp = !!s.sharp; return; }
    // Browsers batch fast movement into one event; the points in between make the line follow the hand.
    const batch = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
    if (batch.length > 1) for (const c of batch){ raw.push(pos(c)); if (praw) praw.push(pressureOf(c)); }
    else { raw.push(p); if (praw) praw.push(pressureOf(ev)); }
    rebuild();
  };
  requestDraw();
  return {
    touch: e0.pointerType === 'touch',
    move: (ev, p) => { add(ev, p); requestDraw(); },   // repainted on the next display frame, not once per event
    up: (ev, p) => {
      if (freehand){ raw.push(p); if (praw) praw.push(praw[praw.length - 1]); rebuild(); } else add(ev, p);
      st.pts = st.pts.map(([x, y]) => [Math.round(x), Math.round(y)]);
      if (st.pw){ const tidy = tidyPressure(st.pw, st.size); if (tidy.pw) st.pw = tidy.pw; else { delete st.pw; st.size = tidy.size; } }
      { const look = lookForNew(st); for (const k of LOOK_KEYS) delete st[k]; Object.assign(st, look); }   // settled against the finished shape
      const L = layer(); L.strokes.push(st); live = null;
      if (budgetBytes() > LIMIT()){ L.strokes.pop(); flashCanvas(); toast('That stroke would go over 96 KB. ' + FULL_HINT); return; }
      invalidate(); draw();
    },
    cancel: () => { live = null; draw(); },
  };
}
cv.addEventListener('pointerdown', e => {
  // Working on the canvas takes the keyboard back from the timeline, so arrows and Delete act on the drawing again.
  if (document.activeElement && $('framesBar').contains(document.activeElement)) document.activeElement.blur();
  if (viewing || act) return;
  const a = pickAct(e, pos(e)); if (!a) return;
  e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic pointers cannot be captured */ }
  a.id = e.pointerId; act = a;
});
cv.addEventListener('pointermove', e => { if (act && act.id === e.pointerId && act.move) act.move(e, pos(e)); });
cv.addEventListener('pointerup', e => { if (!act || act.id !== e.pointerId) return; const a = act; act = null; if (a.up) a.up(e, pos(e)); });
cv.addEventListener('pointercancel', e => { if (!act || act.id !== e.pointerId) return; const a = act; act = null; if (a.cancel) a.cancel(); });
// If the window loses focus mid-gesture no up or cancel may ever arrive: drop whatever was in progress.
window.addEventListener('blur', () => { if (act){ const a = act; act = null; if (a.cancel) a.cancel(); } touches.clear(); ignored.clear(); pinch = null; pan = null; tapG = null; INPUT.penDown = false; });
