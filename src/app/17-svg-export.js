// ---------- SVG export ----------
// Self-contained SMIL animation: each path cycles its jittered frames. Eraser strokes become a per-layer mask.
// The drawing is written once per frame as a frame group; one <animate> per group toggles which is displayed.
// Frame 0 is the static fallback. Inside a frame, consecutive strokes with the same colour and width share
// a <g> so the attributes aren't repeated per path. Eraser strokes become a per-layer, per-frame mask.
function toSVG(){
  const hasFrames = S.layers.some(L => L.visible && L.strokes.some(st => st.f !== undefined));
  const animated = S.frames > 1 && (hasFrames || S.layers.some(L => L.visible && (layerAmp(L) > 0 || L.glitch))), F = animated ? S.frames : 1;
  const dur = (F / S.fps).toFixed(3);
  const layers = S.layers.map((L, li) => ({ L, li, paths: L.strokes.map((st, i) => framePaths(st, li * 100000 + i, layerAmp(L))) }))
    .filter(x => x.L.visible && x.L.strokes.some(st => !st.erase));
  // Emit strokes as colour/width runs; a run may continue across layers when nothing separates them.
  function runs(items, colored){
    let out = '', cur = null;
    for (const { st, d } of items){
      const key = st.fill ? 'F' + st.color : (colored ? st.color : '') + '|' + st.size;
      if (key !== cur){
        if (cur !== null) out += '</g>';
        out += st.fill ? `<g fill="${st.color}" fill-rule="evenodd" stroke="${st.color}" stroke-width="2">` : `<g${colored ? ` stroke="${st.color}"` : ''} stroke-width="${st.size}">`;
        cur = key;
      }
      out += `<path d="${d}"/>`;
    }
    return cur === null ? '' : out + '</g>';
  }
  let defs = '', body = '';
  const usedBands = new Set();   // "layer:band" clip paths the glitch slices reference
  for (let f = 0; f < F; f++){
    let frame = '', pending = [];
    const flush = () => { frame += runs(pending, true); pending = []; };
    layers.forEach(({ L, li, paths }) => {
      const paints = [], erases = [];
      L.strokes.forEach((st, i) => { if (inFrame(st, f)) (st.erase ? erases : paints).push({ st, d: paths[i][f] }); });
      const glitch = L.glitch && paints.length, alpha = layerAlpha(L);
      if (!erases.length && !glitch && (alpha === 1 || !paints.length)){ pending.push(...paints); return; }
      flush();
      const id = `m${li + 1}f${f}`, gid = `g${li + 1}f${f}`;
      if (erases.length) defs += `<mask id="${id}"><rect width="${S.w}" height="${S.h}" fill="#fff"/><g stroke="#000">${runs(erases, false)}</g></mask>`;
      // Group opacity fades the layer as one image; the glitch copies reference this group, so they fade with it.
      const group = `<g${glitch ? ` id="${gid}"` : ''}${alpha < 1 ? ` opacity="${alphaAttr(alpha)}"` : ''}${erases.length ? ` mask="url(#${id})"` : ''}>${runs(paints, true)}</g>`;
      if (!glitch){ frame += group; return; }
      // Glitch: red and cyan ghosts behind the layer, the layer itself, then displaced slices of it on top.
      const g = glitchFrame(li, f);
      frame += `<use href="#${gid}" x="${-g.a}" filter="url(#gr)"/><use href="#${gid}" x="${g.a}" filter="url(#gc)"/>` + group
        + g.slices.map(sl => { usedBands.add(li + ':' + sl.b); return `<use href="#${gid}" x="${sl.dx}" clip-path="url(#c${li + 1}b${sl.b})"/>`; }).join('');
    });
    flush();
    if (animated){
      const vis = Array.from({ length: F }, (_, k) => k === f ? 'inline' : 'none').join(';');
      body += `<g${f ? ' display="none"' : ''}><animate attributeName="display" values="${vis}" dur="${dur}s" calcMode="discrete" repeatCount="indefinite"/>${frame}</g>`;
    } else body += frame;
  }
  if (usedBands.size){
    const region = `filterUnits="userSpaceOnUse" x="0" y="0" width="${S.w}" height="${S.h}"`;
    defs += `<filter id="gr" ${region}><feColorMatrix values="0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 .8 0"/></filter><filter id="gc" ${region}><feColorMatrix values="0 0 0 0 0 0 0 0 0 1 0 0 0 0 1 0 0 0 .8 0"/></filter>`;
    [...usedBands].sort().forEach(key => { const [li, b] = key.split(':').map(Number), band = glitchBands(li)[b];
      defs += `<clipPath id="c${li + 1}b${b}"><rect x="${-S.w}" y="${band.y}" width="${3 * S.w}" height="${band.h}"/></clipPath>`; });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S.w} ${S.h}" width="${S.w}" height="${S.h}" fill="none" stroke-linecap="round" stroke-linejoin="round">`
    + (defs ? `<defs>${defs}</defs>` : '')
    + `<rect width="${S.w}" height="${S.h}" fill="${S.bg}"/>${body}</svg>`;
}
function updateStat(){
  const svg = toSVG();
  const bytes = new TextEncoder().encode(svg).length, n = totalStrokes();
  $('stat').textContent = `${n} stroke${n === 1 ? '' : 's'} · ${S.layers.length} layer${S.layers.length === 1 ? '' : 's'}${S.anim ? ' · ' + S.frames + ' frames' : ''} · SVG ${bytes >= 1024 ? (bytes / 1024).toFixed(1) + ' KB' : bytes + ' bytes'}`;
  if (S.anim) renderFrames();
  syncHistoryButtons();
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
