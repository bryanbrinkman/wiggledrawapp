// ---------- swatch setups: named sets of the colours added with +, kept in this browser ----------
const LS_SETUPS = 'chainpainter:swatch-setups';
function loadSetups(){
  try {
    const v = JSON.parse(localStorage.getItem(LS_SETUPS) || '[]');
    return (Array.isArray(v) ? v : []).filter(x => x && typeof x.name === 'string' && Array.isArray(x.colors))
      .map(x => ({ name: x.name.slice(0, 40), colors: x.colors.filter(c => /^#[0-9a-f]{6}$/i.test(c)).slice(0, 64), pastels: !!x.pastels }));
  } catch { return []; }
}
const storeSetups = list => { try { localStorage.setItem(LS_SETUPS, JSON.stringify(list.slice(0, 30))); } catch {} };
function applySetup(x){
  CUSTOM = [...x.colors]; saveCustom(); setPastels(!!x.pastels, true); renderPalette();
  toast(x.name ? 'Loaded swatch setup "' + x.name + '"' : 'Back to the default swatches');
}
$('palSave').addEventListener('click', async () => {
  const pastels = document.body.classList.contains('pastels');
  if (!CUSTOM.length && !pastels){ toast('Add colours with + first, then save the setup'); return; }
  const name = await askText('Name this swatch setup', 'My palette'); if (name === null) return;
  const n = name.trim().slice(0, 40) || 'My palette';
  storeSetups([{ name: n, colors: [...CUSTOM], pastels }, ...loadSetups().filter(x => x.name !== n)]);
  toast('Saved swatch setup "' + n + '"');
});
$('palLoad').addEventListener('click', () => {
  const v = $('veil'), msg = $('dlgMsg');
  $('dlgIn').style.display = 'none'; $('dlgNo').style.display = 'none';
  const done = () => { v.classList.remove('open'); $('dlgNo').style.display = ''; msg.innerHTML = ''; $('dlgOk').onclick = null; v.onclick = null; window.removeEventListener('keydown', esc, true); };
  const esc = e => { if (e.key === 'Escape'){ e.stopPropagation(); done(); } };
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const row = (x, removable) => {
    const r = mk('div', 'srow'), b = mk('button', 'setup'), chips = mk('span', 'chips');
    b.append(mk('span', '', x.name || 'Default swatches'), chips);
    (x.name ? x.colors : PALETTE).forEach(c => { const i = mk('i'); i.style.background = c; i.title = c; chips.append(i); });
    b.addEventListener('click', () => { applySetup(x); done(); });
    r.append(b);
    if (removable){ const del = mk('button', 'small', '×'); del.title = 'Delete this setup'; del.setAttribute('aria-label', 'Delete ' + x.name);
      del.addEventListener('click', () => { storeSetups(loadSetups().filter(y => y.name !== x.name)); render(); }); r.append(del); }
    return r;
  };
  const render = () => {
    msg.innerHTML = ''; msg.append(mk('strong', '', 'Swatch setups'));
    const wrap = mk('div', 'setups'), list = loadSetups();
    if (!list.length) wrap.append(mk('div', 'note', 'Nothing saved yet. Add colours with +, then press the save icon.'));
    list.forEach(x => wrap.append(row(x, true)));
    wrap.append(row({ name: '', colors: [], pastels: false }, false), mk('div', 'note', 'Loading a setup replaces the colours you added with +. Setups are kept in this browser.'));
    msg.append(wrap);
  };
  render(); v.classList.add('open');
  $('dlgOk').onclick = done; v.onclick = e => { if (e.target === v) done(); }; window.addEventListener('keydown', esc, true);
  setTimeout(() => $('dlgOk').focus(), 0);
});
function setColor(c){
  S.color = c; $('custom').value = c;
  pal.querySelectorAll('.swatch').forEach(s => s.setAttribute('aria-pressed', s.dataset.color === c ? 'true' : 'false'));
}
// A colour chosen by hand: the brush takes it, and so do the strokes selected with the Select tool.
function pickColor(c){ setColor(c); if (lookTargets().length) lookChange({ color: c }); }
// Safari's colour picker fires only "change" (Chrome fires "input" live), so listen to both.
$('custom').addEventListener('input', e => { setColor(e.target.value); if (lookTargets().length) lookInput({ color: e.target.value }); });
$('custom').addEventListener('change', e => pickColor(e.target.value));
function setPastels(on, quiet){
  document.body.classList.toggle('pastels', on);
  try { localStorage.setItem('chainpainter:pastels', on ? '1' : '0'); } catch {}
  if (!quiet) toast(on ? 'Brinkman pastels unlocked' : 'Pastels hidden');
}
$('secret').addEventListener('click', () => setPastels(!document.body.classList.contains('pastels')));
try { if (localStorage.getItem('chainpainter:pastels') === '1') setPastels(true, true); } catch {}
function bindRange(id, key, out, after){
  $(id).addEventListener('input', e => { S[key] = +e.target.value; $(out).value = e.target.value; if (after) after(); });
}
bindRange('size', 'size', 'sizeOut');
let wigScope = 'all'; // 'all' edits the global Amount (and clears per-layer overrides); 'layer' edits only the selected layer
function syncAmpSlider(){
  const v = wigScope === 'layer' ? layerAmp(layer(), S) : S.amp;
  $('amp').value = v; $('ampOut').value = v;
  $('wigScope').textContent = wigScope === 'layer' ? 'This layer' : 'All layers';
  $('wigScope').setAttribute('aria-pressed', String(wigScope === 'layer'));
}
// Sliders that change the document update the picture while they move and count as one undo step when released.
$('amp').addEventListener('input', e => {
  const v = +e.target.value; $('ampOut').value = v;
  if (wigScope === 'layer') layer().amp = v;
  else { S.amp = v; S.layers.forEach(L => { delete L.amp; }); }
  touch(); draw();
});
$('amp').addEventListener('change', () => { renderLayers(); invalidate(); draw(); });
$('wigScope').addEventListener('click', () => { wigScope = wigScope === 'all' ? 'layer' : 'all'; syncAmpSlider(); });
bindRange('fps', 'fps', 'fpsOut');
$('fps').addEventListener('change', () => invalidate());
bindRange('frames', 'frames', 'framesOut', () => { setFrameCount(S.frames); renderFrames(); touch(); draw(); });
$('frames').addEventListener('change', () => { invalidate(); draw(); });
// Safari's colour picker fires only "change"; Chrome fires "input" while the picker is open and "change" when it closes.
$('bg').addEventListener('input', e => { S.bg = e.target.value; touch(); draw(); });
$('bg').addEventListener('change', e => { S.bg = e.target.value; invalidate(); draw(); });
function setPlaying(on){
  if (on === S.playing) return;
  S.playing = on; const b = $('play'); b.textContent = on ? 'Pause' : 'Play'; b.setAttribute('aria-pressed', String(on));
  if (on){
    // Start from the frame in hand; a piece that plays once starts over when it had reached its end.
    if (S.anim) seekFrame(playRange && (S.cur < playRange[0] || S.cur > playRange[1]) ? playRange[0] : S.cur);
    if (S.loop === 'once' && frame >= seqTicks(playOrder()) - 1) frame = 0;
  } else if (S.anim) seekFrame(S.cur);   // back to the frame being edited
  wake(); $('fplay').textContent = b.textContent; $('fplay').setAttribute('aria-pressed', String(on));
  renderFrames(); draw();
}
function stopAtEnd(){ setPlaying(false); }
$('play').addEventListener('click', () => setPlaying(!S.playing));
$('fplay').addEventListener('click', () => $('play').click());
