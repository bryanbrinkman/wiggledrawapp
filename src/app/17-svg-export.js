// ---------- SVG export ----------
// The exporter is lib/svg.js; here it is fed the cached path data, so writing the SVG is mostly string joining.
function toSVG(){ return buildSVG(S, partsOf); }
function updateStat(){
  const svg = toSVG();
  const bytes = new TextEncoder().encode(svg).length, n = totalStrokes();
  $('stat').textContent = `${n} stroke${n === 1 ? '' : 's'} · ${S.layers.length} layer${S.layers.length === 1 ? '' : 's'}${S.anim ? ' · ' + S.frames + ' frames' : ''} · SVG ${bytes >= 1024 ? (bytes / 1024).toFixed(1) + ' KB' : bytes + ' bytes'}`;
  if (S.anim) renderFrames();
  if ($('code').classList.contains('open')) $('code').value = svg;
  updateBudget(svg);
  changeHooks.forEach(fn => { try { fn(); } catch {} });
}
function toast(msg){ const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2200); }

$('show').addEventListener('click', e => {
  const c = $('code'); c.classList.toggle('open'); c.value = toSVG();
  e.target.textContent = c.classList.contains('open') ? 'Hide code' : 'Show code';
});
$('copy').addEventListener('click', () => copyText(toSVG(), () => 'SVG copied', 'SVG source'));

function saveFile(filename, data, okMsg){
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: filename.endsWith('.svg') ? 'image/svg+xml' : 'application/json' }));
    a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast(okMsg);
  } catch { toast('Could not save — try Copy SVG or Show code'); }
}
$('download').addEventListener('click', () => {
  if (!totalStrokes()) { toast('Draw something first'); return; }
  saveFile((S.name || 'chainpainter') + '.svg', toSVG(), 'SVG saved');
});
