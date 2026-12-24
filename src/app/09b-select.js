// ---------- select & transform ----------
// The Select tool picks strokes (click, marquee, lasso, Shift to add or remove) and moves, rotates, scales, flips,
// duplicates, groups, restacks or deletes them. The geometry is in lib/select.js; this is the tool around it.
// A change is baked into the stroke's own points, so the export carries no transform attributes for it.
let selDrag = null;        // the gesture in progress: { T, box, lines, region, preview }
const selFrame = () => S.anim ? S.cur : null;
// Layers the tool may touch, topmost first: visible and unlocked; only the active one unless "All layers" is on.
const selOrder = () => { const out = []; for (let i = S.layers.length - 1; i >= 0; i--){ const L = S.layers[i]; if (L.visible && !L.locked && (SEL.across || i === S.active)) out.push(i); } return out; };
// The selected strokes that still exist where they can be edited (things get deleted, layers hidden, frames changed).
function selNow(){
  if (!SEL.set.size) return SEL.set;
  const f = selFrame(), ok = new Set();
  for (const L of S.layers) if (L.visible && !L.locked) for (const st of L.strokes) if (SEL.set.has(st) && (f == null || inFrame(st, f))) ok.add(st);
  if (ok.size !== SEL.set.size) SEL.set = ok;
  return SEL.set;
}
function setSelection(set){ SEL.set = set instanceof Set ? set : new Set(set); renderSel(); requestDraw(); }
const selLayers = () => S.layers.map(L => ({ strokes: L.strokes, locked: L.locked }));

// Applies a result from lib/select.js as one undoable change. Refuses a change that would push the export over the limit.
function applySel(res, { merge, quiet } = {}){
  if (res.layers.every((a, i) => a === S.layers[i].strokes)){ setSelection(res.sel); return true; }
  const before = S.layers.map(L => L.strokes), was = budgetBytes();
  rememberSel();   // so that Undo brings back this selection along with the strokes
  S.layers.forEach((L, i) => { L.strokes = res.layers[i]; }); touch();
  if (budgetBytes() > Math.max(LIMIT(), was)){
    S.layers.forEach((L, i) => { L.strokes = before[i]; }); touch(); flashCanvas(); if (!quiet) toast('That would go over 96 KB. ' + FULL_HINT); renderSel(); return false;
  }
  SEL.set = res.sel; invalidate(merge); renderSel(); draw(); return true;
}
const selScope = () => ({ scope: S.anim ? SEL.scope : 'frame', f: selFrame() });
const selTransform = (T, opts) => applySel(transformSelection(selLayers(), selNow(), T, selScope()), opts);

// ----- commands -----
function selNeed(){ if (selNow().size) return true; toast('Nothing selected. Click a stroke or drag around some'); return false; }
function selFlip(vertical){ if (!selNeed()) return; const b = selectionBox(selNow()), c = boxCenter(b); selTransform(mReflect(vertical ? 0 : Math.PI / 2, c[0], c[1])); }
function selRotate(deg){ if (!selNeed()) return; const c = boxCenter(selectionBox(selNow())); selTransform(mRotate(deg * Math.PI / 180, c[0], c[1])); }
function selNudge(dx, dy){ if (selNow().size) selTransform(mTranslate(dx, dy), { merge: 'selnudge' }); }
function selDelete(){ if (!selNeed()) return; const n = selNow().size; if (applySel(deleteSelection(selLayers(), selNow()))) toast(n + (n === 1 ? ' stroke' : ' strokes') + ' deleted'); }
function selDuplicate(){ if (selNeed()) applySel(duplicateSelection(selLayers(), selNow(), { seed: newSeed })); }
function selGroup(on){
  if (!selNeed()) return;
  if (on && selNow().size < 2){ toast('Select two or more strokes to group'); return; }
  if (applySel(groupSelection(selLayers(), selNow(), on))) toast(on ? 'Grouped' : 'Ungrouped');
}
function selReorder(dir){ if (selNeed()) applySel(reorderSelection(selLayers(), selNow(), dir, selFrame())); }
function selToLayer(target){
  const L = S.layers[target]; if (!L || !selNeed()) return;
  if (L.locked){ toast('That layer is locked'); return; }
  if (applySel(moveSelectionToLayer(selLayers(), selNow(), target))){ S.active = target; renderLayers(); syncAmpSlider(); renderSel(); toast('Moved to ' + L.name); }
}
function selectAll(){
  const f = selFrame(), all = []; for (const li of selOrder()) for (const st of S.layers[li].strokes) if (f == null || inFrame(st, f)) all.push(st);
  if (!all.length){ toast(layer().locked ? 'This layer is locked' : 'Nothing here to select'); return; }
  setSelection(all);
}
// Clipboard: kept in memory, and offered to the system clipboard as text so it can cross tabs and windows.
let clipMem = null, pasteCount = 0;
function selCopy(ev){
  if (!selNow().size) return false;
  clipMem = JSON.parse(JSON.stringify(clipOf(S.layers, selNow()))); pasteCount = 0;
  const text = JSON.stringify(clipMem);
  if (ev && ev.clipboardData){ ev.clipboardData.setData('text/plain', text); ev.preventDefault(); }
  else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(() => {});
  toast(selNow().size + (selNow().size === 1 ? ' stroke copied' : ' strokes copied'));
  return true;
}
function selPaste(text){
  let clip = null;
  if (typeof text === 'string' && text.length < 4e6 && text.includes(CLIP_TAG)){ try { clip = JSON.parse(text); } catch { /* not ours */ } }
  if (!clip || clip[CLIP_TAG] !== 1) clip = clipMem;
  if (!clip) return false;
  const L = layer();
  if (!L.visible || L.locked){ toast(L.locked ? 'This layer is locked' : 'This layer is hidden'); return true; }
  const off = 12 * (++pasteCount);
  const res = pasteClip(selLayers(), S.active, clip, { seed: newSeed, f: (S.anim && !allFrames) ? S.cur : null, frames: S.frames, dx: off, dy: off });
  if (!res.sel.size) return false;
  if (S.tool !== 'select') setTool('select');
  if (applySel(res)) toast(res.sel.size + (res.sel.size === 1 ? ' stroke pasted' : ' strokes pasted'));
  return true;
}
const typingIn = t => t && (t.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'range' && t.type !== 'color' && t.type !== 'checkbox'));
const pageTextSelected = () => { const s = window.getSelection && window.getSelection(); return !!(s && String(s)); };
// The browser's own copy / cut / paste events: nothing is intercepted while typing or while page text is selected.
document.addEventListener('copy', e => { if (viewing || S.tool !== 'select' || typingIn(e.target) || pageTextSelected() || tlFocused()) return; selCopy(e); });
document.addEventListener('cut', e => { if (viewing || S.tool !== 'select' || typingIn(e.target) || pageTextSelected() || tlFocused()) return; if (selCopy(e)) applySel(deleteSelection(selLayers(), selNow())); });
document.addEventListener('paste', e => {
  if (viewing || typingIn(e.target) || document.querySelector('#veil.open') || tlFocused()) return;
  const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
  if (selPaste(text)) e.preventDefault();
});

// ----- handles -----
// The box around the selection, in canvas units, with a little air; handle sizes are constant on screen.
// A thin or tiny selection (a straight line, a dot) still gets a box big enough that its handles sit clear of the art.
function selBox(){
  const b = selectionBox(selNow()); if (!b) return null;
  const u = unitPx(), px = Math.max(6 * u, (30 * u - (b[2] - b[0])) / 2), py = Math.max(6 * u, (30 * u - (b[3] - b[1])) / 2);
  return [b[0] - px, b[1] - py, b[2] + px, b[3] + py];
}
function selHandles(b){
  const u = unitPx(), mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2, hs = { nw: [b[0], b[1]], ne: [b[2], b[1]], se: [b[2], b[3]], sw: [b[0], b[3]], rot: [mx, b[1] - 26 * u] };
  if (b[2] - b[0] > 34 * u){ hs.n = [mx, b[1]]; hs.s = [mx, b[3]]; }
  if (b[3] - b[1] > 34 * u){ hs.w = [b[0], my]; hs.e = [b[2], my]; }
  return hs;
}
function selZone(p, touchy){
  const b = selBox(); if (!b) return null;
  const reach = (touchy ? 22 : 9) * unitPx(), hs = selHandles(b);
  let best = null, bd = reach;
  for (const k in hs){ const d = Math.hypot(p[0] - hs[k][0], p[1] - hs[k][1]); if (d <= bd){ bd = d; best = k; } }
  if (best) return best;
  return (p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]) ? 'in' : null;
}
const SEL_CURSOR = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', rot: 'grab', in: 'move' };
cv.addEventListener('pointermove', e => {
  if (act || viewing || S.tool !== 'select' || e.pointerType === 'touch') return;
  const p = pos(e), z = selZone(p, false);
  cv.style.cursor = z ? SEL_CURSOR[z] : (pickStroke(S.layers, selOrder(), p, selFrame(), 4 * unitPx()) ? 'pointer' : '');
});

// The transform for dragging handle `h` from `from` to `p`.
function handleMatrix(h, b, from, p, e){
  const c = boxCenter(b);
  if (h === 'rot'){
    const a = Math.atan2(p[1] - c[1], p[0] - c[0]) - Math.atan2(from[1] - c[1], from[0] - c[0]);
    return mRotate(snapAngle(a, { force: e.shiftKey, reach: SEL.snap ? Math.PI / 60 : 0 }), c[0], c[1]);
  }
  const west = h.includes('w'), east = h.includes('e'), north = h.includes('n'), south = h.includes('s');
  // The opposite side stays put (Alt: scale about the centre).
  const ax = e.altKey ? c[0] : (west ? b[2] : east ? b[0] : c[0]), ay = e.altKey ? c[1] : (north ? b[3] : south ? b[1] : c[1]);
  const hx = west ? b[0] : b[2], hy = north ? b[1] : b[3];
  const ratio = (v, a, h0) => Math.abs(h0 - a) < 1e-6 ? 1 : Math.max(0.02, Math.min(50, (v - a) / (h0 - a)));
  let sx = (west || east) ? ratio(p[0], ax, hx) : 1, sy = (north || south) ? ratio(p[1], ay, hy) : 1;
  if (h.length === 2 && !e.shiftKey){   // corner: proportional unless Shift is held
    const vx = hx - ax, vy = hy - ay, l2 = vx * vx + vy * vy;
    sx = sy = l2 < 1e-6 ? 1 : Math.max(0.02, Math.min(50, ((p[0] - ax) * vx + (p[1] - ay) * vy) / l2));
  }
  return mScale(sx, sy, ax, ay);
}
function selPreview(){
  const d = selDrag; if (!d || !d.T || mIsIdentity(d.T)) return null;
  if (d.preview && d.preview.T === d.T) return d.preview;
  const res = transformSelection(selLayers(), selNow(), d.T, selScope()), fresh = new Set();
  res.layers.forEach((a, i) => { if (a !== S.layers[i].strokes){ const old = new Set(S.layers[i].strokes); for (const st of a) if (!old.has(st)) fresh.add(st); } });
  return (d.preview = { T: d.T, res, fresh });
}
previewLayer = li => { const pv = selPreview(); return (pv && pv.res.layers[li] !== S.layers[li].strokes) ? { list: pv.res.layers[li], fresh: pv.fresh } : null; };

function transformAct(h, start, e0){
  const b0 = selBox(), raw = selectionBox(selNow()), u = unitPx(); let movedFar = false;
  // Where the handle was grabbed relative to the art's own corner or edge, so the drag starts without a jump.
  const off = h === 'in' || h === 'rot' ? [0, 0] : [h.includes('w') ? start[0] - raw[0] : h.includes('e') ? start[0] - raw[2] : 0, h.includes('n') ? start[1] - raw[1] : h.includes('s') ? start[1] - raw[3] : 0];
  selDrag = { T: null, box: b0, lines: [] };
  if (h === 'rot') cv.style.cursor = 'grabbing';
  const to = (e, p) => {
    if (!movedFar && Math.hypot(p[0] - start[0], p[1] - start[1]) < 3 * u) return;
    movedFar = true;
    if (h === 'in'){
      let dx = Math.round(p[0] - start[0]), dy = Math.round(p[1] - start[1]), lines = [];
      if (e.shiftKey){ if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }   // Shift: straight along one axis
      if (SEL.snap && !e.ctrlKey && !e.metaKey){ const s = snapMove(raw, dx, dy, S.w, S.h, 6 * u); dx = Math.round(s.dx); dy = Math.round(s.dy); lines = s.lines; }
      selDrag.T = mTranslate(dx, dy); selDrag.lines = lines;
    } else selDrag.T = handleMatrix(h, raw, start, [p[0] - off[0], p[1] - off[1]], e);
    requestDraw();
  };
  return {
    moved: () => movedFar,
    move: to,
    up: (e, p) => {
      to(e, p); const T = selDrag.T; selDrag = null; cv.style.cursor = '';
      if (T && !mIsIdentity(T)) selTransform(T); else draw();
    },
    cancel: () => { selDrag = null; cv.style.cursor = ''; draw(); },
  };
}
function regionAct(start, e0, base){
  const lasso = SEL.lasso !== e0.altKey, u = unitPx(), pts = [start]; let far = false;   // Alt swaps marquee and lasso for one drag
  selDrag = { region: null };
  const poly = p => lasso ? pts : [[start[0], start[1]], [p[0], start[1]], [p[0], p[1]], [start[0], p[1]]];
  return {
    move: (e, p) => { if (!far && Math.hypot(p[0] - start[0], p[1] - start[1]) < 3 * u) return; far = true; if (lasso) pts.push(p); selDrag.region = { poly: poly(p), lasso }; requestDraw(); },
    up: (e, p) => {
      selDrag = null;
      if (!far){ if (!e0.shiftKey) setSelection(new Set()); else requestDraw(); return; }
      if (lasso) pts.push(p);
      const region = poly(p), f = selFrame(), order = selOrder();
      const hit = (lasso && region.length < 3) ? new Set() : withGroups(S.layers, order, strokesInPoly(S.layers, order, region, f), f);
      setSelection(e0.shiftKey ? new Set([...base, ...hit]) : hit);
    },
    cancel: () => { selDrag = null; draw(); },
  };
}
// What a press with the Select tool starts.
function selectAct(e, p){
  const order = selOrder(), touchy = e.pointerType === 'touch'; let cur = selNow();
  if (!order.length){ toast(layer().locked ? 'This layer is locked. Unlock it, or turn on All layers' : 'This layer is hidden'); return null; }
  const zone = cur.size ? selZone(p, touchy) : null;
  if (zone && zone !== 'in') return transformAct(zone, p, e);
  // The animation can keep playing: a press picks from the frame on screen at that moment, and that frame becomes
  // the one being edited (it is where Pause lands).
  const rolling = S.anim && S.playing, f = rolling ? dispFrame() : selFrame();
  const hit = pickStroke(S.layers, order, p, f, (touchy ? 12 : 4) * unitPx());
  if (rolling && f !== S.cur && (hit ? !cur.has(hit) : zone !== 'in')){ S.cur = f; TL.sel = new Set([f]); TL.anchor = f; cur = selNow(); }
  if (hit){
    const grp = withGroups(S.layers, order, [hit], f);
    if (e.shiftKey){ const next = new Set(cur); if (cur.has(hit)) for (const st of grp) next.delete(st); else for (const st of grp) next.add(st); setSelection(next); return next.has(hit) ? transformAct('in', p, e) : null; }
    if (!cur.has(hit)) setSelection(grp);
    return transformAct('in', p, e);
  }
  if (zone === 'in' && !e.shiftKey){
    // Empty space inside the box: a drag moves the selection, a plain click lets go of it.
    const a = transformAct('in', p, e), up = a.up;
    a.up = (ev, q) => { if (a.moved()) up(ev, q); else { selDrag = null; setSelection(new Set()); } };
    return a;
  }
  return regionAct(p, e, cur);
}

// ----- on-canvas overlay -----
overlays.push(c => {
  if (S.tool !== 'select') return;
  const u = unitPx(), d = selDrag;
  c.save(); c.lineJoin = 'round';
  if (d && d.region){
    const r = d.region.poly;
    c.beginPath(); r.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath();
    c.fillStyle = 'rgba(255,92,58,.10)'; c.fill(); c.setLineDash([5 * u, 4 * u]); c.strokeStyle = '#ff5c3a'; c.lineWidth = 1.5 * u; c.stroke(); c.setLineDash([]);
  }
  const cur = selNow();
  if (cur.size){
    const pv = selPreview(), T = pv ? pv.T : null, shownSet = pv ? pv.res.sel : cur, f = dispFrame();
    // a hairline along every selected stroke, so it is clear what is selected (also for erasers, which are invisible)
    c.strokeStyle = '#ff5c3a'; c.lineWidth = 1.25 * u; c.globalAlpha = 0.9;
    S.layers.forEach((L, li) => {
      const list = pv ? pv.res.layers[li] : L.strokes;
      for (const st of list){ if (!shownSet.has(st) || !inFrame(st, f)) continue;
        const parts = (pv && pv.fresh.has(st)) ? freshParts(st, L, f) : cachedParts(st, L, f);
        for (const m of copiesOf(st)){ if (m !== M_ID){ c.save(); c.transform(...m); } for (const part of parts) c.stroke(pathOfPart(part)); if (m !== M_ID) c.restore(); } }
    });
    c.globalAlpha = 1;
    const b = (d && d.box) || selBox();
    if (b){
      const corner = q => T ? mApply(T, q) : q, quad = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(corner);
      c.beginPath(); quad.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath();
      c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 3 * u; c.stroke();
      c.setLineDash([5 * u, 4 * u]); c.strokeStyle = '#ff5c3a'; c.lineWidth = 1.5 * u; c.stroke(); c.setLineDash([]);
      const hs = selHandles(b), top = corner([(b[0] + b[2]) / 2, b[1]]), rot = corner(hs.rot);
      c.beginPath(); c.moveTo(top[0], top[1]); c.lineTo(rot[0], rot[1]); c.stroke();
      for (const k in hs){
        const p = corner(hs[k]), r = 4.5 * u;
        c.beginPath(); if (k === 'rot') c.arc(p[0], p[1], 5.5 * u, 0, Math.PI * 2); else c.rect(p[0] - r, p[1] - r, r * 2, r * 2);
        c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#ff5c3a'; c.lineWidth = 1.75 * u; c.stroke();
      }
    }
    if (d && d.lines) for (const l of d.lines){   // snap guides
      c.beginPath(); if (l.x != null){ c.moveTo(l.x, 0); c.lineTo(l.x, S.h); } else { c.moveTo(0, l.y); c.lineTo(S.w, l.y); }
      c.strokeStyle = '#1f6bff'; c.lineWidth = 1.25 * u; c.stroke();
    }
  }
  c.restore();
});

// ----- the options bar -----
function renderSel(){
  renderLook();   // the look panel follows the selection
  const bar = $('selBar'); if (!bar) return;
  const on = S.tool === 'select' && !viewing; bar.hidden = !on; if (!on) return;
  const cur = selNow(), n = cur.size, grouped = n > 0 && [...cur].some(st => st.g);
  $('selCount').textContent = n ? n + (n === 1 ? ' stroke selected' : ' strokes selected') : 'Click a stroke, or drag around several';
  $('selLasso').setAttribute('aria-pressed', String(SEL.lasso)); $('selLasso').textContent = SEL.lasso ? 'Lasso' : 'Marquee';
  $('selAcross').setAttribute('aria-pressed', String(SEL.across)); $('selSnap').setAttribute('aria-pressed', String(SEL.snap));
  $('selScopeRow').hidden = !S.anim; $('selScope').value = SEL.scope;
  for (const id of ['selFlipH', 'selFlipV', 'selRotL', 'selRotR', 'selDup', 'selDel', 'selFwd', 'selBack', 'selCopy', 'selLook']) $(id).disabled = !n;
  $('selGroup').disabled = n < 2; $('selUngroup').disabled = !grouped; $('selPaste').disabled = !clipMem && !(navigator.clipboard && navigator.clipboard.readText);
  const to = $('selTo'); to.innerHTML = '';
  const first = document.createElement('option'); first.value = ''; first.textContent = 'To layer…'; to.appendChild(first);
  for (let i = S.layers.length - 1; i >= 0; i--){ const o = document.createElement('option'); o.value = i; o.textContent = S.layers[i].name + (S.layers[i].locked ? ' (locked)' : ''); o.disabled = !!S.layers[i].locked; to.appendChild(o); }
  to.disabled = !n || S.layers.length < 2;
}
$('selLasso').addEventListener('click', () => { SEL.lasso = !SEL.lasso; renderSel(); });
$('selAcross').addEventListener('click', () => { SEL.across = !SEL.across; renderSel(); requestDraw(); toast(SEL.across ? 'Selecting on every unlocked layer' : 'Selecting on the current layer only'); });
$('selSnap').addEventListener('click', () => { SEL.snap = !SEL.snap; renderSel(); });
$('selScope').addEventListener('change', e => { SEL.scope = e.target.value; });
$('selAll').addEventListener('click', selectAll);
// Opens the look panel on the selection: in the sidebar on a wide screen, in the Brush sheet on a phone.
$('selLook').addEventListener('click', () => {
  if (!selNeed()) return;
  if (!lookOpen) $('lookMore').click();
  if (document.body.classList.contains('mobile')){ if (panelOpen !== 'color') setPanel('color'); }
  else { const sec = $('look').closest('.sec, .bar, section'); if (sec && sec.classList.contains('collapsed')){ const h = sec.querySelector('.sec-h, h2 button, [aria-expanded]'); if (h) h.click(); } }
  $('look').scrollIntoView({ block: 'nearest' }); $('styleBtn').focus({ preventScroll: true });
});
$('selFlipH').addEventListener('click', () => selFlip(false)); $('selFlipV').addEventListener('click', () => selFlip(true));
$('selRotL').addEventListener('click', () => selRotate(-90)); $('selRotR').addEventListener('click', () => selRotate(90));
$('selDup').addEventListener('click', selDuplicate); $('selDel').addEventListener('click', selDelete);
$('selGroup').addEventListener('click', () => selGroup(true)); $('selUngroup').addEventListener('click', () => selGroup(false));
$('selFwd').addEventListener('click', e => selReorder(e.shiftKey ? Infinity : 1)); $('selBack').addEventListener('click', e => selReorder(e.shiftKey ? -Infinity : -1));
$('selCopy').addEventListener('click', () => { selCopy(null); renderSel(); });
$('selPaste').addEventListener('click', async () => {
  let text = ''; if (!clipMem && navigator.clipboard && navigator.clipboard.readText){ try { text = await navigator.clipboard.readText(); } catch { /* permission refused: fall back to what was copied here */ } }
  if (!selPaste(text)) toast('Nothing to paste yet. Copy some strokes first');
});
$('selTo').addEventListener('change', e => { if (e.target.value !== '') selToLayer(+e.target.value); e.target.value = ''; });

// Keyboard for the Select tool. Returns true when the key was used.
function selectKey(e){
  if (S.tool !== 'select') return false;
  const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (e.key === 'Escape'){ if (act){ const a = act; act = null; if (a.cancel) a.cancel(); return true; } if (selNow().size){ setSelection(new Set()); return true; } return false; }
  if (!mod && (e.key === 'Delete' || e.key === 'Backspace')){ if (selNow().size) selDelete(); return true; }
  if (!mod && /^Arrow(Up|Down|Left|Right)$/.test(e.key)){
    if (!selNow().size) return false;
    const n = e.shiftKey ? 10 : 1; selNudge(e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0, e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0); return true;
  }
  if (mod && !e.altKey){
    if (k === 'a'){ selectAll(); return true; }
    if (k === 'd'){ if (selNow().size) selDuplicate(); return true; }
    if (k === 'g'){ selGroup(!e.shiftKey); return true; }
    if (e.key === ']' || e.key === '}'){ selReorder(e.shiftKey ? Infinity : 1); return true; }
    if (e.key === '[' || e.key === '{'){ selReorder(e.shiftKey ? -Infinity : -1); return true; }
  }
  return false;
}
