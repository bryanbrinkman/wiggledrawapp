// ---------- timeline (frame-by-frame mode) ----------
// The strip of frames under the canvas: a thumbnail per frame, the playhead above them, and everything that edits
// the list of frames (add, duplicate, delete, copy, paste, reorder, hold longer). Edits go through reframe() in
// lib/timeline.js and are one undo step each. Thumbnails and the playhead are editor chrome: no export reads them.
const TL = { sel: new Set([0]), anchor: 0, multi: false, clip: null, folded: false, drag: null, thumbs: [], thumbT: 0 };
try { TL.folded = localStorage.getItem('chainpainter:tlFold') === '1'; } catch { /* default */ }
const LOOP_NAMES = { loop: 'Loop', pingpong: 'Ping-pong', reverse: 'Reverse', once: 'Play once' };
for (const id of ['tlLoop', 'loopMode']) for (const m of ['loop', ...LOOP_MODES.filter(x => x !== 'loop')]) $(id).append(mk('option', { value: m, text: LOOP_NAMES[m] }));
const frameHasInk = f => S.layers.some(L => L.strokes.some(st => st.f === f));
const tlSel = () => { const out = [...TL.sel].filter(f => f >= 0 && f < S.frames).sort((a, b) => a - b); return out.length ? out : [S.cur]; };
const tlFocused = () => !!(document.activeElement && $('tlBody').contains(document.activeElement));
const fmtSecs = t => (t >= 10 ? t.toFixed(1) : t.toFixed(2)).replace(/\.?0+$/, '') + ' s';
const frameRange = fs => fs.length === 1 ? 'frame ' + (fs[0] + 1) : (fs[fs.length - 1] - fs[0] === fs.length - 1 ? 'frames ' + (fs[0] + 1) + ' to ' + (fs[fs.length - 1] + 1) : fs.length + ' frames');

// ----- thumbnails -----
// A frame's thumbnail is repainted only when something it shows has changed: the strokes on it (compared by
// identity, as strokes are never edited in place) or a setting that shapes them. One frame per turn of the event
// loop, so a big drawing never stalls the editor.
function thumbSig(f){
  const refs = []; let cfg = [S.w, S.h, S.bg, S.seed, S.frames, S.amp].join('|');
  S.layers.forEach((L, li) => { if (!L.visible) return; cfg += '|' + li + ':' + layerAmp(L, S) + ':' + layerAlpha(L) + ':' + (L.glitch ? 1 : 0); for (const st of L.strokes) if (inFrame(st, f)) refs.push(st); });
  return { cfg, refs };
}
function paintThumbs(){
  TL.thumbT = 0; if (!S.anim || TL.folded || viewing) return;
  const box = $('frlist');
  for (let f = 0; f < S.frames; f++){
    const cvs = box.children[f] && box.children[f].querySelector('canvas'); if (!cvs) continue;
    const sig = thumbSig(f), old = TL.thumbs[f];
    if (old && old.cvs === cvs && old.cfg === sig.cfg && old.refs.length === sig.refs.length && old.refs.every((st, i) => st === sig.refs[i])) continue;
    const H = 40 * Math.min(window.devicePixelRatio || 1, 2), k = H / S.h, img = renderFrameTo(f, k);
    cvs.width = img.width; cvs.height = img.height; cvs.getContext('2d').putImageData(img, 0, 0);
    TL.thumbs[f] = { cvs, cfg: sig.cfg, refs: sig.refs };
    TL.thumbT = setTimeout(paintThumbs, 0); return;
  }
}
function queueThumbs(){ if (!TL.thumbT && S.anim) TL.thumbT = setTimeout(paintThumbs, 120); }

// ----- the strip -----
function renderFrames(){
  const box = $('frlist'), sel = new Set(tlSel()); sel.add(S.cur); TL.sel = sel;
  if (!sel.has(TL.anchor)) TL.anchor = S.cur;
  while (box.children.length > S.frames) box.lastChild.remove();
  while (box.children.length < S.frames) box.append(mk('button', { class: 'fr', role: 'option' }, mk('canvas', { 'aria-hidden': 'true' }), mk('span', { class: 'n' }), mk('span', { class: 'hold' }), mk('span', { class: 'dot' })));
  const wide = Math.max(28, Math.min(72, Math.round(40 * S.w / S.h))), now = S.playing ? dispFrame() : S.cur;
  for (let f = 0; f < S.frames; f++){
    const b = box.children[f], h = holdOf(S, f), on = sel.has(f);
    b.dataset.f = f; b.tabIndex = f === S.cur ? 0 : -1;
    b.setAttribute('aria-selected', String(on)); b.setAttribute('aria-pressed', String(f === S.cur)); b.classList.toggle('now', f === now);
    b.setAttribute('aria-label', 'Frame ' + (f + 1) + (h > 1 ? ', held for ' + h + ' frame times' : '') + (frameHasInk(f) ? '' : ', empty'));
    b.title = 'Frame ' + (f + 1) + (h > 1 ? ' · held ×' + h : '');
    b.children[0].style.width = wide + 'px'; b.children[1].textContent = f + 1;
    b.children[2].textContent = h > 1 ? '×' + h : ''; b.children[3].hidden = !frameHasInk(f);
  }
  const n = sel.size;
  $('frDel').disabled = S.frames - n < 2; $('frAdd').disabled = S.frames >= 12; $('frDup').disabled = S.frames + n > 12;
  $('fplay').textContent = S.playing ? 'Pause' : 'Play'; $('fplay').setAttribute('aria-pressed', String(S.playing));
  $('allFrames').setAttribute('aria-pressed', String(allFrames)); $('onion').setAttribute('aria-pressed', String(ONION.on));
  $('tlLoop').value = $('loopMode').value = S.loop || 'loop';
  $('tlFold').setAttribute('aria-expanded', String(!TL.folded)); $('tlFold').textContent = TL.folded ? '▸' : '▾'; $('tlBody').hidden = TL.folded;
  // the track above the strip: one block per frame, as wide as the time it stays up
  const track = $('tlTrack');   // its first child is the playhead; the blocks follow
  while (track.children.length - 1 > S.frames) track.lastChild.remove();
  while (track.children.length - 1 < S.frames) track.append(mk('b'));
  for (let f = 0; f < S.frames; f++){ const seg = track.children[f + 1]; seg.style.flexGrow = holdOf(S, f); seg.classList.toggle('in', !!playRange && f >= playRange[0] && f <= playRange[1]); seg.classList.toggle('sel', sel.has(f) && n > 1); }
  track.setAttribute('aria-valuemax', S.frames);
  tlTick(true); queueThumbs();
}
// Follows the playhead: called on every tick while playing, and after anything else that moves it.
let tlShown = -1;
function tlTick(force){
  if (!S.anim) return;
  const f = dispFrame(); if (!force && f === tlShown) return; tlShown = f;
  let before = 0, total = 0; for (let i = 0; i < S.frames; i++){ const h = holdOf(S, i); if (i < f) before += h; total += h; }
  $('tlHead').style.left = ((before + holdOf(S, f) / 2) / total * 100) + '%';
  const track = $('tlTrack'); track.setAttribute('aria-valuenow', f + 1); track.setAttribute('aria-valuetext', 'Frame ' + (f + 1) + ' of ' + S.frames);
  const box = $('frlist'); for (const b of box.children) b.classList.toggle('now', +b.dataset.f === f);
  $('tlInfo').textContent = 'Frame ' + (f + 1) + ' of ' + S.frames + ' · ' + fmtSecs(seqTicks(playSeq(S)) / S.fps) + (playRange ? ' · playing ' + (playRange[0] + 1) + ' to ' + (playRange[1] + 1) : '');
  const b = box.children[f]; if (b && !TL.drag){ const l = b.offsetLeft - box.offsetLeft, r = l + b.offsetWidth; if (l < box.scrollLeft) box.scrollLeft = l - 4; else if (r > box.scrollLeft + box.clientWidth) box.scrollLeft = r - box.clientWidth + 4; }
}
// Picks the frame to edit. mode: 'one' (the default), 'range' (Shift: everything from the anchor) or 'toggle'
// (Ctrl/⌘, or the touch "Select several" mode).
function selectFrame(f, mode){
  f = Math.max(0, Math.min(S.frames - 1, f));
  if (S.playing) setPlaying(false);   // choosing a frame pauses on it
  if (mode === 'range'){ const a = Math.min(TL.anchor, f), z = Math.max(TL.anchor, f); TL.sel = new Set(); for (let i = a; i <= z; i++) TL.sel.add(i); }
  else if (mode === 'toggle'){
    if (TL.sel.has(f) && TL.sel.size > 1){ TL.sel.delete(f); if (f === S.cur) f = tlSel()[0]; } else TL.sel.add(f);
    TL.anchor = f;
  } else { TL.sel = new Set([f]); TL.anchor = f; if (playRange && (f < playRange[0] || f > playRange[1])) playRange = null; }
  const moved = f !== S.cur; S.cur = f; seekFrame(f);
  renderFrames(); if (moved) renderSel(); draw(); autosave();
}
function setFrameCount(n){
  S.frames = n; $('frames').value = n; $('framesOut').value = n; S.cur = Math.min(S.cur, n - 1);
  if (S.hold){ const h = Array.from({ length: n }, (_, i) => S.hold[i] || 1); S.hold = h.some(x => x > 1) ? h : undefined; }
  if (playRange && playRange[1] >= n) playRange = null;
}

// ----- editing the list of frames -----
// res: { layers, hold, frames } from reframe(). Refuses a change that would take the export over the limit.
function commitFrames(res, cur, sel, merge){
  const before = { layers: S.layers.map(L => L.strokes), hold: S.hold, frames: S.frames, cur: S.cur }, was = budgetBytes();
  S.layers.forEach((L, i) => { L.strokes = res.layers[i]; }); S.frames = res.frames; S.hold = res.hold; touch();
  if (budgetBytes() > Math.max(LIMIT(), was)){
    S.layers.forEach((L, i) => { L.strokes = before.layers[i]; }); S.frames = before.frames; S.hold = before.hold; touch();
    flashCanvas(); toast('That would go over 96 KB. ' + FULL_HINT); return false;
  }
  playRange = null; setFrameCount(res.frames); S.cur = Math.max(0, Math.min(res.frames - 1, cur)); seekFrame(S.cur);
  TL.sel = new Set(sel || [S.cur]); TL.anchor = S.cur; TL.thumbs = [];
  renderFrames(); invalidate(merge); renderSel(); draw(); return true;
}
const allOrder = () => Array.from({ length: S.frames }, (_, i) => i);
const tooMany = n => { if (S.frames + n <= 12) return false; toast('12 frames is the most this export format handles well'); return true; };
// A new empty frame at position at.
function insertFrame(at){
  if (tooMany(1)) return false;
  const order = allOrder(); order.splice(at, 0, null);
  if (!commitFrames(reframe(S.layers, S.hold, order), at)) return false;
  toast('Frame added'); return true;
}
function addFrame(dup){ return dup ? duplicateFrames() : insertFrame(S.cur + 1); }
// Copies of the selected frames, placed right after them. The copies stay linked to their originals, so the
// Select tool can change the same element on every frame at once.
function duplicateFrames(){
  const fs = tlSel(); if (tooMany(fs.length)) return false;
  const order = allOrder(), at = fs[fs.length - 1] + 1; order.splice(at, 0, ...fs);
  if (!commitFrames(reframe(S.layers, S.hold, order), at + fs.indexOf(S.cur), fs.map((_, i) => at + i))) return false;
  toast(fs.length === 1 ? 'Frame duplicated' : fs.length + ' frames duplicated'); return true;
}
async function deleteFrames(){
  const fs = tlSel();
  if (S.frames - fs.length < 2){ toast('Keep at least 2 frames'); return false; }
  const gone = new Set(fs), n = S.layers.reduce((k, L) => k + L.strokes.filter(st => gone.has(st.f)).length, 0);
  if (n && !(await ask('Delete ' + frameRange(fs) + ' and ' + (fs.length === 1 ? 'its ' : 'their ') + n + ' stroke' + (n === 1 ? '' : 's') + '?'))) return false;
  const order = allOrder().filter(f => !gone.has(f));
  return commitFrames(reframe(S.layers, S.hold, order), Math.min(fs[0], order.length - 1));
}
function deleteFrame(){ return deleteFrames(); }
// Moves frames to sit before position at (counted in the list as it is now).
function moveFrames(fs, at){
  const set = new Set(fs), rest = allOrder().filter(f => !set.has(f)), k = allOrder().slice(0, at).filter(f => !set.has(f)).length;
  const order = [...rest.slice(0, k), ...fs, ...rest.slice(k)];
  if (order.every((f, i) => f === i)) return false;
  return commitFrames(reframe(S.layers, S.hold, order), k + Math.max(0, fs.indexOf(S.cur)), fs.map((_, i) => k + i));
}
function nudgeFrames(dir){
  const fs = tlSel();
  if (dir < 0 ? fs[0] === 0 : fs[fs.length - 1] === S.frames - 1) return false;
  return moveFrames(fs, dir < 0 ? fs[0] - 1 : fs[fs.length - 1] + 2);
}
function copyFrameSel(){ const fs = tlSel(); TL.clip = copyFrames(S.layers, S.hold, fs); toast((fs.length === 1 ? 'Frame' : fs.length + ' frames') + ' copied'); }
// Pastes the copied frames after the current one, as new frames.
function pasteFrames(){
  const clip = TL.clip; if (!clip || !clip.length){ toast('Copy a frame first'); return false; }
  if (tooMany(clip.length)) return false;
  const at = S.cur + 1, order = allOrder(); order.splice(at, 0, ...clip.map(() => null));
  const res = reframe(S.layers, S.hold, order), layers = res.layers.map(a => a), top = S.layers.length - 1;
  clip.forEach((fr, i) => { for (const [li, st] of fr.items){ const to = Math.min(li, top); if (layers[to] === res.layers[to]) layers[to] = layers[to].slice(); layers[to].push({ ...st, f: at + i }); } });
  // fills sit beneath a layer's lines, so a pasted fill goes back under them
  layers.forEach((a, i) => { if (a !== res.layers[i]) layers[i] = [...a.filter(st => st.fill), ...a.filter(st => !st.fill)]; });
  const hold = order.map((old, i) => old == null ? clip[i - at].hold : holdOf(S, old));
  if (!commitFrames({ layers, hold: hold.some(h => h > 1) ? hold : undefined, frames: order.length }, at, clip.map((_, i) => at + i))) return false;
  toast((clip.length === 1 ? 'Frame' : clip.length + ' frames') + ' pasted'); return true;
}
// How long the selected frames stay up, in frame times. The drawing is stored once however long it is held.
function setHold(delta){
  const fs = tlSel(), hold = Array.from({ length: S.frames }, (_, i) => holdOf(S, i)); let changed = false;
  for (const f of fs){ const v = Math.max(1, Math.min(MAX_HOLD, hold[f] + delta)); if (v !== hold[f]){ hold[f] = v; changed = true; } }
  if (!changed){ toast(delta > 0 ? 'A frame can be held for ' + MAX_HOLD + ' frame times at most' : 'One frame time is the shortest'); return; }
  S.hold = hold.some(h => h > 1) ? hold : undefined; seekFrame(S.cur); renderFrames(); invalidate('hold'); draw();
}
function setLoopMode(m){
  if (!LOOP_MODES.includes(m) || m === (S.loop || 'loop')) return;
  S.loop = m; if (S.playing) frame = 0; else seekFrame(S.cur);
  renderFrames(); invalidate(); draw();
  toast(m === 'once' ? 'Plays once and rests on the last frame, in exports too' : LOOP_NAMES[m] + ' playback, in exports too');
}
for (const id of ['tlLoop', 'loopMode']) $(id).addEventListener('change', e => setLoopMode(e.target.value));
function playSelection(){
  const fs = tlSel();
  if (fs.length < 2){ playRange = null; renderFrames(); toast('Playing every frame'); return; }
  setPlaying(false); playRange = [fs[0], fs[fs.length - 1]]; setPlaying(true); renderFrames();
  toast('Playing frames ' + (playRange[0] + 1) + ' to ' + (playRange[1] + 1) + '. A preview only: exports play every frame');
}

// ----- the frame menu (right-click, long press, or the ⋯ button) -----
const frMenu = $('frMenu');
const frMenuCtl = floatPop(frMenu, $('frMore'), { onOpen: () => { renderFrMenu(); const first = frMenu.querySelector('button:not(:disabled)'); if (first) first.focus({ preventScroll: true }); } });
function renderFrMenu(){
  const fs = tlSel(), n = fs.length, many = n > 1, what = many ? n + ' frames' : 'frame', hs = fs.map(f => holdOf(S, f)), h = hs.every(x => x === hs[0]) ? '×' + hs[0] : 'mixed';
  frMenu.textContent = '';
  const item = (text, fn, opts = {}) => mk('button', { class: 'small', role: opts.role || 'menuitem', disabled: !!opts.off, 'aria-checked': opts.checked == null ? null : String(opts.checked), title: opts.title || null, text,
    onclick: async e => {
      if (!opts.stay){ frMenuCtl.close(true); await fn(); return; }
      const at = [...frMenu.querySelectorAll('button')].indexOf(e.currentTarget);   // a stepper keeps the menu open, and the focus where it was
      await fn(); if (frMenu.hidden) return;
      renderFrMenu(); const again = frMenu.querySelectorAll('button')[at]; (again && !again.disabled ? again : frMenu.querySelector('button:not(:disabled)')).focus({ preventScroll: true });
    } });
  const holdRow = mk('div', { class: 'row hold-row', role: 'group', 'aria-label': 'Hold' },
    mk('span', { class: 'lbl', text: 'Hold', title: 'How long ' + (many ? 'these frames stay' : 'this frame stays') + ' up, in frame times. Nothing is drawn twice' }),
    item('−', () => setHold(-1), { stay: true, off: hs.every(x => x <= 1), title: 'Shorter' }), mk('output', { text: h, 'aria-live': 'polite' }), item('+', () => setHold(1), { stay: true, off: hs.every(x => x >= MAX_HOLD), title: 'Longer' }));
  holdRow.children[1].setAttribute('aria-label', 'Hold shorter'); holdRow.children[3].setAttribute('aria-label', 'Hold longer');
  frMenu.append(
    mk('div', { class: 'menu-h', text: many ? n + ' frames selected' : 'Frame ' + (fs[0] + 1) }), holdRow,
    item('Duplicate ' + what, duplicateFrames, { off: S.frames + n > 12 }),
    item('Copy ' + what, copyFrameSel),
    item(TL.clip && TL.clip.length > 1 ? 'Paste ' + TL.clip.length + ' frames after' : 'Paste frame after', pasteFrames, { off: !TL.clip || S.frames + TL.clip.length > 12 }),
    item('Insert empty frame before', () => insertFrame(fs[0]), { off: S.frames >= 12 }),
    item('Insert empty frame after', () => insertFrame(fs[n - 1] + 1), { off: S.frames >= 12 }),
    item('Move left', () => nudgeFrames(-1), { stay: true, off: fs[0] === 0 }),
    item('Move right', () => nudgeFrames(1), { stay: true, off: fs[n - 1] === S.frames - 1 }),
    item(playRange ? 'Play every frame' : 'Play only the selected frames', () => { if (playRange){ playRange = null; renderFrames(); toast('Playing every frame'); } else playSelection(); }, { off: !playRange && !many, title: 'A preview of part of the animation. Exports always play every frame' }),
    item('Select several', () => { TL.multi = !TL.multi; toast(TL.multi ? 'Tap frames to add or remove them' : 'A tap picks one frame again'); }, { role: 'menuitemcheckbox', checked: TL.multi, title: 'For touch screens: each tap adds or removes a frame, as Ctrl/⌘ click does' }),
    item('Select all frames', () => { TL.sel = new Set(allOrder()); renderFrames(); }, { off: n === S.frames }),
    item('Delete ' + what, deleteFrames, { off: S.frames - n < 2 }));
}
frMenu.addEventListener('keydown', e => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const items = [...frMenu.querySelectorAll('button:not(:disabled)')], i = items.indexOf(document.activeElement); if (!items.length) return;
  e.preventDefault(); e.stopPropagation(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
});

// ----- pointer: pick, drag to reorder, long press -----
// A mouse drags a frame straight away. A finger or a stylus scrolls the strip; holding still on a frame for a moment
// lifts it, after which it can be dragged, or let go to open the frame menu.
const frList = $('frlist'), tlDrop = mk('i', { class: 'tl-drop', hidden: true });
frList.addEventListener('pointerdown', e => {
  const b = e.target.closest('.fr'); if (!b || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const f = +b.dataset.f, touchy = e.pointerType !== 'mouse';
  const d = TL.drag = { id: e.pointerId, f, x: e.clientX, y: e.clientY, on: false, armed: !touchy, touchy, lifted: false, at: -1, keys: { shift: e.shiftKey, meta: e.metaKey || e.ctrlKey }, t: 0 };
  if (touchy) d.t = setTimeout(() => { if (TL.drag === d){ d.armed = d.lifted = true; b.classList.add('lift'); if (navigator.vibrate) try { navigator.vibrate(8); } catch { /* not allowed */ } } }, 420);
});
function tlDropAt(x){
  const kids = [...frList.querySelectorAll('.fr')]; let at = kids.length;
  for (let i = 0; i < kids.length; i++){ const r = kids[i].getBoundingClientRect(); if (x < r.left + r.width / 2){ at = i; break; } }
  return at;
}
window.addEventListener('pointermove', e => {
  const d = TL.drag; if (!d || e.pointerId !== d.id) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y;
  if (!d.on){
    if (Math.hypot(dx, dy) < 7) return;
    if (!d.armed){ clearTimeout(d.t); TL.drag = null; return; }   // a finger on the move before the hold: that is a scroll
    d.on = true; d.fs = TL.sel.has(d.f) && TL.sel.size > 1 ? tlSel() : [d.f];
    for (const b of frList.querySelectorAll('.fr')) b.classList.toggle('drag', d.fs.includes(+b.dataset.f));
    try { frList.setPointerCapture(d.id); } catch { /* the pointer is already gone */ }
  }
  const r = frList.getBoundingClientRect();
  if (e.clientX < r.left + 28) frList.scrollLeft -= 10; else if (e.clientX > r.right - 28) frList.scrollLeft += 10;
  d.at = tlDropAt(e.clientX);
  const kids = frList.querySelectorAll('.fr'), ref = kids[Math.min(d.at, kids.length - 1)], rr = ref.getBoundingClientRect();
  if (tlDrop.parentNode !== frList) frList.append(tlDrop);
  tlDrop.hidden = false; tlDrop.style.left = ((d.at >= kids.length ? rr.right : rr.left) - r.left + frList.scrollLeft - 2) + 'px';
});
function tlEndDrag(e, cancelled){
  const d = TL.drag; if (!d || e.pointerId !== d.id) return;
  clearTimeout(d.t); TL.drag = null; tlDrop.hidden = true;
  for (const b of frList.querySelectorAll('.fr')) b.classList.remove('drag', 'lift');
  if (cancelled) return;
  if (d.on){ if (d.at >= 0) moveFrames(d.fs, d.at); TL.skipClick = true; setTimeout(() => { TL.skipClick = false; }, 0); return; }
  if (d.lifted){   // a long press that went nowhere: the frame menu
    if (!TL.sel.has(d.f)) selectFrame(d.f);
    const r = frList.children[d.f].getBoundingClientRect(); frMenuCtl.open({ x: r.left, y: r.top });
    TL.skipClick = true; setTimeout(() => { TL.skipClick = false; }, 0);
  }
}
window.addEventListener('pointerup', e => tlEndDrag(e, false));
window.addEventListener('pointercancel', e => tlEndDrag(e, true));
// Once a frame is lifted, the finger moves the frame and not the strip.
frList.addEventListener('touchmove', e => { if (TL.drag && TL.drag.armed && TL.drag.touchy) e.preventDefault(); }, { passive: false });
frList.addEventListener('click', e => {
  const b = e.target.closest('.fr'); if (!b || TL.skipClick) return;
  selectFrame(+b.dataset.f, e.shiftKey ? 'range' : (e.metaKey || e.ctrlKey || TL.multi) ? 'toggle' : 'one');
  const nb = frList.children[S.cur]; if (nb) nb.focus({ preventScroll: true });
});
frList.addEventListener('contextmenu', e => {
  const b = e.target.closest('.fr'); if (!b) return;
  e.preventDefault();
  if (TL.drag && TL.drag.touchy) return;   // a finger's long press is handled above
  if (!TL.sel.has(+b.dataset.f)) selectFrame(+b.dataset.f);
  frMenuCtl.open({ x: e.clientX, y: e.clientY });
});
// Keys, while the strip has the focus. Each one handled here stops, so the canvas shortcuts never also fire.
$('tlBody').addEventListener('keydown', e => {
  const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase(); let done = true;
  const go = f => { f = Math.max(0, Math.min(S.frames - 1, f)); if (e.shiftKey){ const a = TL.anchor; selectFrame(f, 'range'); TL.anchor = a; } else selectFrame(f); const b = frList.children[S.cur]; if (b && e.currentTarget.contains(document.activeElement) && document.activeElement !== $('tlTrack')) b.focus({ preventScroll: true }); };
  if (e.key === 'ArrowLeft' && e.altKey) nudgeFrames(-1);
  else if (e.key === 'ArrowRight' && e.altKey) nudgeFrames(1);
  else if (e.key === 'ArrowLeft' && !mod) go(S.cur - 1);
  else if (e.key === 'ArrowRight' && !mod) go(S.cur + 1);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(S.frames - 1);
  else if (k === 'd' && e.shiftKey && !mod) duplicateFrames();
  else if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) deleteFrames();
  else if (mod && k === 'c') copyFrameSel();
  else if (mod && k === 'v') pasteFrames();
  else if (mod && k === 'a'){ TL.sel = new Set(allOrder()); renderFrames(); }
  else if (e.key === ' ' && !mod) setPlaying(!S.playing);
  else if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && frList.children[S.cur]){ const r = frList.children[S.cur].getBoundingClientRect(); frMenuCtl.open({ x: r.left, y: r.bottom }); }
  else done = false;
  if (done){ e.preventDefault(); e.stopPropagation(); }
});
// The track: drag anywhere on it to scrub.
const tlTrack = $('tlTrack');
function tlScrub(e){
  const r = tlTrack.getBoundingClientRect(), x = Math.max(0, Math.min(0.9999, (e.clientX - r.left) / Math.max(1, r.width)));
  let total = 0; for (let i = 0; i < S.frames; i++) total += holdOf(S, i);
  let t = x * total, f = 0; for (; f < S.frames - 1; f++){ const h = holdOf(S, f); if (t < h) break; t -= h; }
  if (f !== S.cur || S.playing){ if (S.playing) setPlaying(false); TL.sel = new Set([f]); TL.anchor = f; S.cur = f; seekFrame(f); renderFrames(); renderSel(); draw(); }
}
tlTrack.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button !== 0) return; e.preventDefault(); tlTrack.focus({ preventScroll: true }); try { tlTrack.setPointerCapture(e.pointerId); } catch { /* gone */ } tlTrack.dataset.drag = '1'; tlScrub(e); });
tlTrack.addEventListener('pointermove', e => { if (tlTrack.dataset.drag) tlScrub(e); });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) tlTrack.addEventListener(ev, () => { if (tlTrack.dataset.drag){ delete tlTrack.dataset.drag; autosave(); } });

$('animMode').addEventListener('click', () => {
  const at = dispFrame();
  S.anim = !S.anim; document.body.classList.toggle('anim', S.anim); $('animMode').setAttribute('aria-pressed', String(S.anim));
  if (S.anim){ if (S.playing) setPlaying(false); S.cur = Math.min(at, S.frames - 1); seekFrame(S.cur); TL.sel = new Set([S.cur]); toast('Frame-by-frame: draw on frame ' + (S.cur + 1) + '. Use All frames for backgrounds.'); }
  else playRange = null;
  renderFrames(); fitCanvas(); invalidate(); renderSel();
});
$('frPrev').addEventListener('click', () => selectFrame(S.cur - 1));
$('frNext').addEventListener('click', () => selectFrame(S.cur + 1));
$('frAdd').addEventListener('click', () => addFrame(false));
$('frDup').addEventListener('click', () => addFrame(true));
$('frDel').addEventListener('click', deleteFrame);
$('allFrames').addEventListener('click', () => { allFrames = !allFrames; renderFrames(); toast(allFrames ? 'New strokes show on every frame' : 'New strokes belong to the current frame'); });
$('tlFold').addEventListener('click', () => { TL.folded = !TL.folded; try { localStorage.setItem('chainpainter:tlFold', TL.folded ? '1' : '0'); } catch { /* private mode */ } renderFrames(); fitCanvas(); });
// ----- onion skin -----
function setOnion(patch){
  Object.assign(ONION, patch);
  try { localStorage.setItem('chainpainter:onion', JSON.stringify(ONION)); } catch { /* private mode */ }
  syncOnion(); renderFrames(); touch(); draw();
}
function syncOnion(){
  $('onion').setAttribute('aria-pressed', String(ONION.on)); $('onionOn').setAttribute('aria-pressed', String(ONION.on)); $('onionOn').textContent = ONION.on ? 'On' : 'Off';
  $('onionPrev').setAttribute('aria-pressed', String(ONION.showPrev)); $('onionNext').setAttribute('aria-pressed', String(ONION.showNext));
  $('onionPrevN').value = ONION.prev; $('onionNextN').value = ONION.next; $('onionPrevC').value = ONION.cPrev; $('onionNextC').value = ONION.cNext;
  $('onionOp').value = Math.round(ONION.opacity * 100); $('onionOpOut').value = Math.round(ONION.opacity * 100) + '%';
}
$('onion').addEventListener('click', () => setOnion({ on: !ONION.on }));
floatPop($('onionPop'), $('onionSet'), { onOpen: syncOnion });
$('onionOn').addEventListener('click', () => setOnion({ on: !ONION.on }));
$('onionPrev').addEventListener('click', () => setOnion({ showPrev: !ONION.showPrev }));
$('onionNext').addEventListener('click', () => setOnion({ showNext: !ONION.showNext }));
$('onionPrevN').addEventListener('change', e => setOnion({ prev: +e.target.value })); $('onionNextN').addEventListener('change', e => setOnion({ next: +e.target.value }));
for (const ev of ['input', 'change']){
  $('onionPrevC').addEventListener(ev, e => setOnion({ cPrev: e.target.value })); $('onionNextC').addEventListener(ev, e => setOnion({ cNext: e.target.value }));
}
$('onionOp').addEventListener('input', e => setOnion({ opacity: +e.target.value / 100 }));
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
  if (plain && e.key === ' ' && e.target.tagName !== 'BUTTON' && !live){ e.preventDefault(); setPlaying(!S.playing); return; }   // not in the middle of a stroke
  if (plain && e.key === '?'){ e.preventDefault(); showHelp(); return; }
  if (plain && S.anim && (e.key === ',' || e.key === '.')){ e.preventDefault(); selectFrame(S.cur + (e.key === '.' ? 1 : -1)); return; }
  if (plain && e.key.toLowerCase() === 'b'){ e.preventDefault(); setPastels(!document.body.classList.contains('pastels')); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z'){ e.preventDefault(); (e.shiftKey ? $('redo') : $('undo')).click(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's'){ e.preventDefault(); $('saveProj').click(); }
});
if (matchMedia('(prefers-reduced-motion: reduce)').matches){ S.playing = false; $('play').textContent = 'Play'; $('play').setAttribute('aria-pressed', 'false'); }

