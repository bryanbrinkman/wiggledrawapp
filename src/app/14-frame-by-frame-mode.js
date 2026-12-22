// ---------- frame-by-frame mode ----------
const frameHasInk = f => S.layers.some(L => L.strokes.some(st => st.f === f));
function renderFrames(){
  const box = $('frlist'); box.innerHTML = '';
  for (let f = 0; f < S.frames; f++){
    const b = document.createElement('button'); b.className = 'fr'; b.textContent = f + 1;
    b.setAttribute('aria-pressed', String(f === S.cur)); b.title = 'Frame ' + (f + 1);
    if (frameHasInk(f)){ const d = document.createElement('span'); d.className = 'dot'; b.appendChild(d); }
    b.addEventListener('click', () => selectFrame(f));
    box.appendChild(b);
  }
  $('frDel').disabled = S.frames <= 2; $('frAdd').disabled = S.frames >= 12; $('frDup').disabled = S.frames >= 12;
  $('fplay').textContent = S.playing ? 'Pause' : 'Play'; $('fplay').setAttribute('aria-pressed', String(S.playing));
  $('allFrames').setAttribute('aria-pressed', String(allFrames)); $('onion').setAttribute('aria-pressed', String(onionOn));
}
function selectFrame(f){
  S.cur = Math.max(0, Math.min(S.frames - 1, f));
  if (S.playing) $('play').click(); // selecting a frame pauses on it
  frame = S.cur; renderFrames(); draw(); autosave();
}
function setFrameCount(n){ S.frames = n; $('frames').value = n; $('framesOut').value = n; S.cur = Math.min(S.cur, n - 1); }
function shiftFrames(from, by){ S.layers.forEach(L => { L.strokes = L.strokes.map(st => (st.f !== undefined && st.f >= from) ? { ...st, f: st.f + by } : st); }); }
function addFrame(dup){
  if (S.frames >= 12){ toast('12 frames is the most this export format handles well'); return; }
  const src = S.cur, dst = S.cur + 1;
  shiftFrames(dst, 1);
  // A duplicated stroke and its source share a link id, so the Select tool can change "the same element" on every frame at once.
  if (dup){ let k = maxId(S.layers, 'k'); S.layers.forEach(L => { const out = []; for (const st of L.strokes){ if (st.f !== src){ out.push(st); continue; } const a = st.k ? st : { ...st, k: ++k }; out.push(a, { ...a, f: dst }); } L.strokes = out; }); }
  setFrameCount(S.frames + 1); S.cur = dst; frame = S.cur; renderFrames(); invalidate(); draw();
  toast(dup ? 'Frame duplicated' : 'Frame added');
}
async function deleteFrame(){
  if (S.frames <= 2){ toast('Keep at least 2 frames'); return; }
  const f = S.cur, n = S.layers.reduce((k, L) => k + L.strokes.filter(st => st.f === f).length, 0);
  if (n && !(await ask('Delete frame ' + (f + 1) + ' and its ' + n + ' stroke' + (n === 1 ? '' : 's') + '?'))) return;
  S.layers.forEach(L => { L.strokes = L.strokes.filter(st => st.f !== f); });
  shiftFrames(f + 1, -1); setFrameCount(S.frames - 1); S.cur = Math.min(f, S.frames - 1); frame = S.cur; renderFrames(); invalidate(); draw();
}
$('animMode').addEventListener('click', () => {
  S.anim = !S.anim; document.body.classList.toggle('anim', S.anim); $('animMode').setAttribute('aria-pressed', String(S.anim));
  if (S.anim){ S.cur = Math.min(frame % S.frames, S.frames - 1); if (S.playing) $('play').click(); frame = S.cur; toast('Frame-by-frame: draw on frame ' + (S.cur + 1) + '. Use All frames for backgrounds.'); }
  renderFrames(); fitCanvas(); invalidate();
});
$('frPrev').addEventListener('click', () => selectFrame(S.cur - 1));
$('frNext').addEventListener('click', () => selectFrame(S.cur + 1));
$('frAdd').addEventListener('click', () => addFrame(false));
$('frDup').addEventListener('click', () => addFrame(true));
$('frDel').addEventListener('click', deleteFrame);
$('allFrames').addEventListener('click', () => { allFrames = !allFrames; renderFrames(); toast(allFrames ? 'New strokes show on every frame' : 'New strokes belong to the current frame'); });
$('onion').addEventListener('click', () => { onionOn = !onionOn; renderFrames(); draw(); });
// Changing the canvas size keeps the drawing: it is scaled to fit the new canvas and centred. One undo step.
$('dims').addEventListener('change', async e => {
  const [w, h] = e.target.value.split(',').map(Number);
  if (!(w >= 16 && h >= 16) || (w === S.w && h === S.h)){ syncDims(); return; }
  if (totalStrokes()){
    if (!(await ask('Resize the canvas to ' + w + ' × ' + h + '? The drawing is scaled to fit. Undo brings it back.'))){ syncDims(); return; }
    const k = Math.min(w / S.w, h / S.h), T = mMul(mTranslate((w - S.w * k) / 2, (h - S.h * k) / 2), mScale(k, k, 0, 0));
    const before = S.layers.map(L => L.strokes), ow = S.w, oh = S.h;
    S.layers.forEach(L => { L.strokes = L.strokes.map(st => transformStroke(st, T)); }); S.w = w; S.h = h; touch();
    if (budgetBytes() > LIMIT()){ S.layers.forEach((L, i) => { L.strokes = before[i]; }); S.w = ow; S.h = oh; touch(); syncDims(); flashCanvas(); toast('At that size the drawing would go over 96 KB. ' + FULL_HINT); return; }
  } else { S.w = w; S.h = h; }
  SYM.cx = SYM.cy = null; SEL.set = new Set();
  syncDims(); invalidate(); fitCanvas(); renderSel();
});
$('undo').addEventListener('click', undoDoc);
$('redo').addEventListener('click', redoDoc);
$('clear').addEventListener('click', async () => {
  if (layer().locked){ toast('This layer is locked'); return; } const L = layer(); if (!L.strokes.length || await ask('Clear layer "' + L.name + '"?')) { L.strokes = []; invalidate(); draw(); } });
window.addEventListener('keydown', e => {
  if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range')){ e.preventDefault(); toggleFullscreen(); return; }
  if (viewing) return;
  if (e.target && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range' || e.target.isContentEditable)) return;   // typing: every key belongs to the field
  if (document.querySelector('.veil.open')) return;
  if (selectKey(e)){ e.preventDefault(); return; }
  if (e.key === 'Escape' && panelOpen){ setPanel(null); return; }
  if (S.tool === 'move' && /^Arrow(Up|Down|Left|Right)$/.test(e.key)){
    e.preventDefault(); const n = e.shiftKey ? 10 : 1;
    moveLayer(e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0, e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0);
    return;
  }
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
  const HOT = { p: 'pen', l: 'line', r: 'rect', o: 'ellipse', e: 'eraser', g: 'fill', v: 'select', m: 'move' };
  if (plain && HOT[e.key.toLowerCase()]){ e.preventDefault(); setTool(HOT[e.key.toLowerCase()]); return; }
  if (plain && e.key.toLowerCase() === 'y'){ e.preventDefault(); toggleSym(); return; }
  if (plain && (e.key === '[' || e.key === ']')){ e.preventDefault(); S.size = Math.max(1, Math.min(40, S.size + (e.key === ']' ? 1 : -1))); $('size').value = S.size; $('sizeOut').value = S.size; return; }
  if (plain && e.key === ' ' && e.target.tagName !== 'BUTTON'){ e.preventDefault(); $('play').click(); return; }
  if (plain && e.key === '?'){ e.preventDefault(); showHelp(); return; }
  if (plain && S.anim && (e.key === ',' || e.key === '.')){ e.preventDefault(); selectFrame(S.cur + (e.key === '.' ? 1 : -1)); return; }
  if (plain && e.key.toLowerCase() === 'b'){ e.preventDefault(); setPastels(!document.body.classList.contains('pastels')); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z'){ e.preventDefault(); (e.shiftKey ? $('redo') : $('undo')).click(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's'){ e.preventDefault(); $('saveProj').click(); }
});
if (matchMedia('(prefers-reduced-motion: reduce)').matches){ S.playing = false; $('play').textContent = 'Play'; $('play').setAttribute('aria-pressed', 'false'); }

