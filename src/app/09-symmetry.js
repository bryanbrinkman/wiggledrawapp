// ---------- symmetry ----------
// With a symmetry mode on, each stroke is stored once together with the placements of its copies (stroke.sym).
// The copies appear while you draw, wobble as mirror images of the original, undo as one step, and are written to
// the export as <use> references rather than repeated path data. The guides exist only on screen.
const SYM = { mode: 'off', last: 'h', n: 6, cx: null, cy: null, guides: true };
try {
  const v = JSON.parse(localStorage.getItem('chainpainter:sym') || 'null');
  if (v && typeof v === 'object'){ if (SYM_MODES.includes(v.mode)) SYM.mode = v.mode; if (SYM_MODES.includes(v.last) && v.last !== 'off') SYM.last = v.last; SYM.n = symSegments(v.n); SYM.guides = v.guides !== false;
    if (typeof v.cx === 'number' && typeof v.cy === 'number'){ SYM.cx = v.cx; SYM.cy = v.cy; } }
} catch { /* keep defaults */ }
const saveSym = () => { try { localStorage.setItem('chainpainter:sym', JSON.stringify(SYM)); } catch { /* private mode */ } if (typeof autosave === 'function') autosave(); };
const SYM_TOOLS = new Set(['pen', 'line', 'rect', 'ellipse', 'eraser', 'fill']);
const symCenter = () => [SYM.cx == null ? S.w / 2 : Math.max(0, Math.min(S.w, SYM.cx)), SYM.cy == null ? S.h / 2 : Math.max(0, Math.min(S.h, SYM.cy))];
// Placements for a stroke drawn now with the tool in hand ([] when symmetry is off).
function currentSym(){
  if (SYM.mode === 'off' || !SYM_TOOLS.has(S.tool)) return [];
  const [cx, cy] = symCenter(); return symMatrices({ mode: SYM.mode, n: SYM.n, cx, cy });
}
const symImages = () => SYM.mode === 'off' ? 1 : symMatrices({ mode: SYM.mode, n: SYM.n, cx: 0, cy: 0 }).length + 1;

// Small diagram for a mode: its axes, and one mark with every copy the mode makes of it.
function symDiagram(mode){
  const cfg = { mode, n: 6, cx: 17, cy: 17 }, mark = 'M21 6q5 2 4 7';
  const ax = symGuides(cfg).map(g => { const dx = Math.cos(g.a) * 15, dy = Math.sin(g.a) * 15; return `<path class="ax" d="M${g.ray ? 17 : 17 - dx} ${g.ray ? 17 : 17 - dy}L${17 + dx} ${17 + dy}"/>`; }).join('');
  const marks = [null, ...symMatrices(cfg)].map(m => `<path class="mk" d="${mark}"${m ? ` transform="${svgTransform(m)}"` : ''}/>`).join('');
  return `<svg viewBox="0 0 34 34" aria-hidden="true">${mode === 'off' ? '<path class="ax" d="M6 6l22 22"/><circle class="ax" cx="17" cy="17" r="11"/>' : ax + marks}</svg>`;
}
const SYM_SHORT = { off: 'Off', h: 'Mirror ↔', v: 'Mirror ↕', quad: 'Four-way', diag: 'Diagonal', radial: 'Radial', kaleido: 'Kaleido' };
function renderSym(){
  const box = $('symModes');
  if (!box.children.length){
    for (const m of SYM_MODES){
      const b = document.createElement('button'); b.className = 'symmode'; b.dataset.mode = m; b.setAttribute('role', 'radio'); b.title = SYM_LABEL[m];
      b.innerHTML = symDiagram(m) + '<span></span>'; b.lastChild.textContent = SYM_SHORT[m];
      b.addEventListener('click', () => setSym(m));
      box.appendChild(b);
    }
  }
  box.querySelectorAll('.symmode').forEach(b => b.setAttribute('aria-checked', String(b.dataset.mode === SYM.mode)));
  const seg = SYM.mode === 'radial' || SYM.mode === 'kaleido';
  $('symNRow').style.display = seg ? '' : 'none'; $('symN').value = SYM.n; $('symNOut').value = SYM.n;
  $('symGuides').setAttribute('aria-pressed', String(SYM.guides));
  $('symBtn').setAttribute('aria-pressed', String(SYM.mode !== 'off'));
  const [cx, cy] = symCenter(), centred = SYM.cx == null;
  $('symReset').disabled = centred;
  $('symHint').textContent = SYM.mode === 'off' ? 'Pick a mode. Strokes then draw as ' + 'mirrored or rotated copies, stored once.'
    : SYM_LABEL[SYM.mode] + ': ' + symImages() + ' images per stroke. Centre ' + (centred ? 'in the middle' : 'at ' + Math.round(cx) + ', ' + Math.round(cy)) + '. Drag the round handle on the canvas to move it.';
}
function setSym(mode){
  SYM.mode = SYM_MODES.includes(mode) ? mode : 'off'; if (SYM.mode !== 'off') SYM.last = SYM.mode;
  saveSym(); renderSym(); requestDraw();
}
function openSymPop(open){
  const pop = $('symPop'); pop.hidden = !open; $('symBtn').setAttribute('aria-expanded', String(open));
  if (open){ renderSym(); const cur = pop.querySelector('.symmode[aria-checked="true"]'); if (cur) cur.focus({ preventScroll: true }); }
}
$('symBtn').addEventListener('click', () => openSymPop($('symPop').hidden));
$('symClose').addEventListener('click', () => { openSymPop(false); $('symBtn').focus(); });
$('symN').addEventListener('input', e => { SYM.n = symSegments(+e.target.value); saveSym(); renderSym(); requestDraw(); });
$('symGuides').addEventListener('click', () => { SYM.guides = !SYM.guides; saveSym(); renderSym(); requestDraw(); });
$('symReset').addEventListener('click', () => { SYM.cx = SYM.cy = null; saveSym(); renderSym(); requestDraw(); });
// Click or tap outside closes the popover without swallowing the click (so the first stroke still draws).
document.addEventListener('pointerdown', e => { const pop = $('symPop'); if (!pop.hidden && !pop.contains(e.target) && !$('symBtn').contains(e.target)) openSymPop(false); }, true);
$('symPop').addEventListener('keydown', e => {
  if (e.key === 'Escape'){ e.stopPropagation(); openSymPop(false); $('symBtn').focus(); return; }
  const btns = [...$('symModes').children], i = btns.indexOf(document.activeElement);
  if (i >= 0 && /^Arrow(Left|Right|Up|Down)$/.test(e.key)){ e.preventDefault(); e.stopPropagation(); const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -4 : 4; const n = btns[(i + d + btns.length) % btns.length]; n.focus(); setSym(n.dataset.mode); }
});
const toggleSym = () => { setSym(SYM.mode === 'off' ? SYM.last : 'off'); toast(SYM.mode === 'off' ? 'Symmetry off' : 'Symmetry: ' + SYM_LABEL[SYM.mode]); };

// Guides: every axis through the centre, plus a round handle on the centre that can be dragged.
const symGuidesShown = () => SYM.mode !== 'off' && SYM.guides && SYM_TOOLS.has(S.tool) && !viewing;
overlays.push(c => {
  if (!symGuidesShown()) return;
  const [cx, cy] = symCenter(), u = unitPx(), R = Math.hypot(S.w, S.h);
  c.save(); c.lineCap = 'butt';
  for (const pass of [0, 1]){
    c.beginPath();
    for (const g of symGuides(SYM)){ const dx = Math.cos(g.a) * R, dy = Math.sin(g.a) * R; if (g.ray) c.moveTo(cx, cy); else c.moveTo(cx - dx, cy - dy); c.lineTo(cx + dx, cy + dy); }
    if (pass === 0){ c.setLineDash([]); c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 3 * u; }
    else { c.setLineDash([6 * u, 5 * u]); c.strokeStyle = '#ff5c3a'; c.lineWidth = 1.5 * u; }
    c.stroke();
  }
  c.setLineDash([]); c.beginPath(); c.arc(cx, cy, 6 * u, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#ff5c3a'; c.lineWidth = 2 * u; c.stroke();
  c.restore();
});
// Pressing on the centre handle drags the centre instead of drawing. It snaps back to the middle of the canvas.
function symKnobAct(e, p){
  if (!symGuidesShown()) return null;
  const [cx, cy] = symCenter(), u = unitPx(), reach = (e.pointerType === 'touch' ? 20 : 11) * u;
  if (Math.hypot(p[0] - cx, p[1] - cy) > reach) return null;
  const from = [SYM.cx, SYM.cy];
  const to = q => {
    let x = Math.round(Math.max(0, Math.min(S.w, q[0]))), y = Math.round(Math.max(0, Math.min(S.h, q[1])));
    if (Math.abs(x - S.w / 2) < 8 * u) x = S.w / 2; if (Math.abs(y - S.h / 2) < 8 * u) y = S.h / 2;
    if (x === S.w / 2 && y === S.h / 2){ SYM.cx = SYM.cy = null; } else { SYM.cx = x; SYM.cy = y; }
    requestDraw();
  };
  return { move: (ev, q) => to(q), up: (ev, q) => { to(q); saveSym(); if (!$('symPop').hidden) renderSym(); }, cancel: () => { [SYM.cx, SYM.cy] = from; requestDraw(); } };
}
renderSym();
