// ---------- layers ----------
function renderLayers(){
  const box = $('layers'); box.innerHTML = '';
  // Show top layer first, like a layers panel.
  for (let i = S.layers.length - 1; i >= 0; i--){
    const L = S.layers[i];
    const b = document.createElement('button'); b.className = 'layer';
    b.setAttribute('aria-pressed', i === S.active ? 'true' : 'false');
    b.dataset.hidden = L.visible ? '0' : '1';
    b.innerHTML = `<span class="eye">${L.visible ? '●' : '○'}</span><span></span>`;
    b.lastChild.textContent = L.name;
    if (layerAlpha(L) < 1){ const w = document.createElement('span'); w.className = 'wig'; w.textContent = Math.round(layerAlpha(L) * 100) + '%'; w.title = 'This layer is ' + w.textContent + ' opaque'; b.appendChild(w); }
    if (L.locked){ const w = document.createElement('span'); w.className = 'wig'; w.textContent = 'locked'; w.title = 'This layer is locked: it cannot be drawn on, selected or changed'; b.appendChild(w); }
    if (L.glitch){ const w = document.createElement('span'); w.className = 'wig'; w.textContent = 'glitch'; w.title = 'This layer is glitched'; b.appendChild(w); }
    if (typeof L.amp === 'number'){ const w = document.createElement('span'); w.className = 'wig'; w.textContent = '~' + L.amp; w.title = 'This layer wiggles ' + L.amp + ' (others ' + S.amp + ')'; b.appendChild(w); }
    b.addEventListener('click', () => { S.active = i; renderLayers(); syncAmpSlider(); });
    b.firstChild.title = L.visible ? 'Hide layer' : 'Show layer';
    b.firstChild.addEventListener('click', e => { e.stopPropagation(); L.visible = !L.visible; if (i === S.active) $('toggleLayer').textContent = L.visible ? 'Hide' : 'Show'; renderLayers(); invalidate(); draw(); });
    box.appendChild(b);
  }
  $('toggleLayer').textContent = layer().visible ? 'Hide' : 'Show'; $('glitchLayer').setAttribute('aria-pressed', String(!!layer().glitch));
  { const op = Math.round(layerAlpha(layer()) * 100); $('layerOpacity').value = op; $('layerOpacityOut').value = op + '%'; }
  $('lockLayer').setAttribute('aria-pressed', String(!!layer().locked)); $('lockLayer').textContent = layer().locked ? 'Unlock' : 'Lock';
  $('delLayer').disabled = S.layers.length < 2 || !!layer().locked; $('clear').disabled = !!layer().locked;
  renderSel();
  $('layerUp').disabled = S.active >= S.layers.length - 1;
  $('layerDown').disabled = S.active <= 0;
}
$('addLayer').addEventListener('click', () => {
  S.layers.splice(S.active + 1, 0, newLayer('Layer ' + (S.layers.length + 1))); S.active++; renderLayers(); invalidate(); draw();
});
$('toggleLayer').addEventListener('click', () => { layer().visible = !layer().visible; renderLayers(); invalidate(); draw(); });
$('lockLayer').addEventListener('click', () => { const L = layer(); if (L.locked) delete L.locked; else L.locked = true; renderLayers(); invalidate(); draw(); toast(L.locked ? 'Layer locked' : 'Layer unlocked'); });
// Opacity: live while dragging, committed (saved, size re-checked) on release.
$('layerOpacity').addEventListener('input', e => { const v = +e.target.value, L = layer(); if (v >= 100) delete L.opacity; else L.opacity = v / 100; $('layerOpacityOut').value = v + '%'; touch(); draw(); });
$('layerOpacity').addEventListener('change', () => {
  const L = layer();
  if (L.opacity != null && budgetBytes() > LIMIT()){ delete L.opacity; flashCanvas(); toast('That would go over 96 KB. ' + FULL_HINT); }
  renderLayers(); invalidate(); draw();
});
$('glitchLayer').addEventListener('click', () => {
  const L = layer(); L.glitch = !L.glitch;
  if (L.glitch && budgetBytes() > LIMIT()){ L.glitch = false; flashCanvas(); toast('Glitch would go over 96 KB. ' + FULL_HINT); }
  renderLayers(); invalidate(); draw();
});
$('layerUp').addEventListener('click', () => { const i = S.active; if (i < S.layers.length - 1){ [S.layers[i], S.layers[i + 1]] = [S.layers[i + 1], S.layers[i]]; S.active++; renderLayers(); invalidate(); draw(); } });
$('layerDown').addEventListener('click', () => { const i = S.active; if (i > 0){ [S.layers[i], S.layers[i - 1]] = [S.layers[i - 1], S.layers[i]]; S.active--; renderLayers(); invalidate(); draw(); } });
$('renameLayer').addEventListener('click', async () => { const n = await askText('Layer name', layer().name); if (n && n.trim()){ layer().name = n.trim().slice(0, 24); renderLayers(); invalidate(); } });
$('delLayer').addEventListener('click', async () => {
  if (S.layers.length < 2) return;
  const L = layer();
  if (L.strokes.length && !(await ask('Delete layer "' + L.name + '" and its ' + L.strokes.length + ' strokes?'))) return;
  S.layers.splice(S.active, 1); S.active = Math.max(0, S.active - 1); renderLayers(); invalidate(); draw();
});
