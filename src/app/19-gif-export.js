// ---------- GIF export ----------
// Renders every wiggle frame at 2× (longest side capped at 1024 px), quantises to a 256-colour palette
// with median cut, LZW-encodes each frame and loops forever at the piece's speed. No dependencies.
function renderFrameTo(f, k){
  const W = Math.round(S.w * k), H = Math.round(S.h * k);
  const out = document.createElement('canvas'); out.width = W; out.height = H; const oc = out.getContext('2d');
  oc.fillStyle = S.bg; oc.fillRect(0, 0, W, H);
  const lay = document.createElement('canvas'); lay.width = W; lay.height = H; const lc = lay.getContext('2d');
  S.layers.forEach((L, li) => {
    if (!L.visible || !L.strokes.length) return;
    lc.setTransform(1, 0, 0, 1, 0, 0); lc.globalCompositeOperation = 'source-over'; lc.clearRect(0, 0, W, H); lc.scale(k, k);
    paintList(lc, L.strokes, f, st => cachedParts(st, L, f));
    if (L.glitch) drawGlitch(oc, lay, li, f, k, layerAlpha(L)); else { oc.globalAlpha = layerAlpha(L); oc.drawImage(lay, 0, 0); oc.globalAlpha = 1; }
  });
  return oc.getImageData(0, 0, W, H);
}
async function downloadGIF(){
  if (!totalStrokes()){ toast('Draw something first'); return; }
  toast('Rendering GIF…'); await new Promise(r => setTimeout(r, 30));
  try {
    // The GIF moves exactly when the SVG does (wobble, glitch or drawn frames).
    // It also keeps the SVG's timing: the same order, each frame up for as long as it is held, once or forever.
    const seq = isAnimated(S) ? playSeq(S) : [{ f: 0, n: 1 }], F = seq.length;
    const k = Math.min(2, 1024 / Math.max(S.w, S.h));
    const made = new Map(), frames = [];   // a frame shown twice (ping-pong) is rendered once
    for (const s of seq){ if (!made.has(s.f)){ made.set(s.f, renderFrameTo(s.f, k)); await new Promise(r => setTimeout(r, 0)); } frames.push(made.get(s.f)); }
    const W = frames[0].width, H = frames[0].height;
    const bytes = encodeGIF(frames, S.fps, { ticks: seq.map(s => s.n), once: S.loop === 'once' });
    window.__cpLastGif = { bytes: bytes.length, sum: bytes.reduce((a, b) => (a * 31 + b) >>> 0, 7), frames: F, ticks: seq.map(s => s.n), order: seq.map(s => s.f), once: S.loop === 'once' };   // read by the tests
    const blob = new Blob([bytes], { type: 'image/gif' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (S.name || 'chainpainter') + '.gif'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('GIF saved (' + fmtKB(blob.size) + ', ' + W + '×' + H + ', ' + F + ' frame' + (F === 1 ? '' : 's') + ')');
  } catch (err) { toast('Could not build the GIF'); console.error(err); }
}
$('abxChain').addEventListener('change', () => { S.abxChain = $('abxChain').value; autosave(); });
$('tokName').addEventListener('input', () => { S.name = tokenName().replace(/[^\w\- ]+/g, '').slice(0, 40) || 'untitled'; updateStat(); autosave(); });
$('tokDesc').addEventListener('input', () => { S.desc = $('tokDesc').value; updateStat(); autosave(); });
