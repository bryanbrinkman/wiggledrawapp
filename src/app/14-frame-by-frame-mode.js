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
function resetHistory(){ S.layers.forEach(L => { L.ops = L.strokes.map(() => ({ t: 'stroke' })); L.redo = []; }); }
function shiftFrames(from, by){ S.layers.forEach(L => L.strokes.forEach(st => { if (st.f !== undefined && st.f >= from) st.f += by; })); }
function addFrame(dup){
  if (S.frames >= 12){ toast('12 frames is the most this export format handles well'); return; }
  const src = S.cur, dst = S.cur + 1;
  shiftFrames(dst, 1);
  if (dup) S.layers.forEach(L => { const out = []; for (const st of L.strokes){ out.push(st); if (st.f === src) out.push({ ...JSON.parse(JSON.stringify(st)), f: dst }); } L.strokes = out; });
  setFrameCount(S.frames + 1); S.cur = dst; resetHistory(); frame = S.cur; renderFrames(); invalidate(); draw();
  toast(dup ? 'Frame duplicated' : 'Frame added');
}
async function deleteFrame(){
  if (S.frames <= 2){ toast('Keep at least 2 frames'); return; }
  const f = S.cur, n = S.layers.reduce((k, L) => k + L.strokes.filter(st => st.f === f).length, 0);
  if (n && !(await ask('Delete frame ' + (f + 1) + ' and its ' + n + ' stroke' + (n === 1 ? '' : 's') + '?'))) return;
  S.layers.forEach(L => { L.strokes = L.strokes.filter(st => st.f !== f); });
  shiftFrames(f + 1, -1); setFrameCount(S.frames - 1); S.cur = Math.min(f, S.frames - 1); resetHistory(); frame = S.cur; renderFrames(); invalidate(); draw();
}
$('animMode').addEventListener('click', () => {
  S.anim = !S.anim; document.body.classList.toggle('anim', S.anim); $('animMode').setAttribute('aria-pressed', String(S.anim));
  if (S.anim){ S.cur = Math.min(frame % S.frames, S.frames - 1); if (S.playing) $('play').click(); frame = S.cur; toast('Frame-by-frame: draw on frame ' + (S.cur + 1) + '. Use All frames for backgrounds.'); }
  renderFrames(); fitCanvas(); autosave();
});
$('frPrev').addEventListener('click', () => selectFrame(S.cur - 1));
$('frNext').addEventListener('click', () => selectFrame(S.cur + 1));
$('frAdd').addEventListener('click', () => addFrame(false));
$('frDup').addEventListener('click', () => addFrame(true));
$('frDel').addEventListener('click', deleteFrame);
$('allFrames').addEventListener('click', () => { allFrames = !allFrames; renderFrames(); toast(allFrames ? 'New strokes show on every frame' : 'New strokes belong to the current frame'); });
$('onion').addEventListener('click', () => { onionOn = !onionOn; renderFrames(); draw(); });
$('dims').addEventListener('change', async e => {
  const [w, h] = e.target.value.split(',').map(Number);
  if (totalStrokes() && !(await ask('Changing size clears all layers. Continue?'))) { e.target.value = S.w + ',' + S.h; return; }
  S.w = w; S.h = h; S.layers.forEach(L => { L.strokes = []; L.ops = []; L.redo = []; }); invalidate(); fitCanvas();
});
$('undo').addEventListener('click', () => { undo(layer()); invalidate(); draw(); });
$('redo').addEventListener('click', () => { redo(layer()); invalidate(); draw(); });
$('clear').addEventListener('click', async () => { const L = layer(); if (!L.strokes.length || await ask('Clear layer "' + L.name + '"?')) { L.strokes = []; L.ops = []; L.redo = []; invalidate(); draw(); } });
window.addEventListener('keydown', e => {
  if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range')){ e.preventDefault(); toggleFullscreen(); return; }
  if (viewing) return;
  if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range') return;
  if (S.tool === 'move' && /^Arrow(Up|Down|Left|Right)$/.test(e.key)){
    e.preventDefault(); const n = e.shiftKey ? 10 : 1;
    moveLayer(e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0, e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0);
    return;
  }
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
  const HOT = { p: 'pen', l: 'line', r: 'rect', o: 'ellipse', e: 'eraser', g: 'fill', v: 'move' };
  if (plain && HOT[e.key.toLowerCase()]){ e.preventDefault(); document.querySelector(`.tool[data-tool="${HOT[e.key.toLowerCase()]}"]`).click(); return; }
  if (plain && (e.key === '[' || e.key === ']')){ e.preventDefault(); S.size = Math.max(1, Math.min(40, S.size + (e.key === ']' ? 1 : -1))); $('size').value = S.size; $('sizeOut').value = S.size; return; }
  if (plain && e.key === ' ' && e.target.tagName !== 'BUTTON'){ e.preventDefault(); $('play').click(); return; }
  if (plain && e.key === '?'){ e.preventDefault(); showHelp(); return; }
  if (plain && S.anim && (e.key === ',' || e.key === '.')){ e.preventDefault(); selectFrame(S.cur + (e.key === '.' ? 1 : -1)); return; }
  if (plain && e.key.toLowerCase() === 'b'){ e.preventDefault(); setPastels(!document.body.classList.contains('pastels')); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z'){ e.preventDefault(); (e.shiftKey ? $('redo') : $('undo')).click(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's'){ e.preventDefault(); $('saveProj').click(); }
});
if (matchMedia('(prefers-reduced-motion: reduce)').matches){ S.playing = false; $('play').textContent = 'Play'; $('play').setAttribute('aria-pressed', 'false'); }

function syncHistoryButtons(){ const L = layer(); if (!L) return; $('undo').disabled = !L.ops.length; $('redo').disabled = !L.redo.length; }
