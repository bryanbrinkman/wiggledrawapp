// ---------- project save / open ----------
function projectJSON(){
  return JSON.stringify({ app: 'chainpainter', v: 2, name: S.name, desc: S.desc, abxChain: S.abxChain, anim: S.anim, cur: S.cur, w: S.w, h: S.h, bg: S.bg, amp: S.amp, fps: S.fps, frames: S.frames, seed: S.seed,
    layers: S.layers.map(L => ({ name: L.name, visible: L.visible, strokes: L.strokes, ...(typeof L.amp === 'number' ? { amp: L.amp } : {}), ...(L.glitch ? { glitch: true } : {}), ...(layerAlpha(L) < 1 ? { opacity: layerAlpha(L) } : {}) })) });
}
function loadProject(obj){
  if (!obj || !['chainpainter', 'wiggle-paint'].includes(obj.app) || !Array.isArray(obj.layers)) throw new Error('Not a ChainPainter project');
  S.w = +obj.w || 512; S.h = +obj.h || 512; S.bg = obj.bg || '#fbfaf3'; S.name = obj.name || 'untitled'; S.desc = typeof obj.desc === 'string' ? obj.desc : '';
  S.abxChain = ['ethereum', 'base', 'arbitrum', 'base-sepolia', 'sepolia'].includes(obj.abxChain) ? obj.abxChain : 'ethereum';
  S.amp = obj.amp ?? 2; S.fps = obj.fps ?? 8; S.frames = Math.max(2, Math.min(12, obj.frames ?? 3)); S.seed = obj.seed ?? ((Math.random() * 1e9) | 0);
  S.anim = !!obj.anim; S.cur = Math.max(0, Math.min(S.frames - 1, obj.cur | 0));
  S.layers = obj.layers.map((L, i) => ({ name: L.name || 'Layer ' + (i + 1), visible: L.visible !== false, strokes: Array.isArray(L.strokes) ? L.strokes : [], redo: [], ops: (Array.isArray(L.strokes) ? L.strokes : []).map(() => ({ t: 'stroke' })), ...(typeof L.amp === 'number' ? { amp: L.amp } : {}), ...(L.glitch ? { glitch: true } : {}), ...(typeof L.opacity === 'number' && L.opacity > 0 && L.opacity < 1 ? { opacity: L.opacity } : {}) }));
  if (!S.layers.length) S.layers = [newLayer('Layer 1')];
  S.active = Math.min(S.layers.length - 1, obj.active ?? S.layers.length - 1);
  syncControls();
}
function syncControls(){
  syncAmpSlider(); $('fps').value = S.fps; $('fpsOut').value = S.fps;
  $('frames').value = S.frames; $('framesOut').value = S.frames; $('bg').value = S.bg;
  document.body.classList.toggle('anim', S.anim); $('animMode').setAttribute('aria-pressed', String(S.anim)); frame = S.cur; renderFrames();
  if (S.anim && S.playing && !viewing){ S.playing = false; $('play').textContent = 'Play'; $('play').setAttribute('aria-pressed', 'false'); }
  $('tokName').value = S.name === 'untitled' ? '' : S.name; $('tokDesc').value = S.desc;
  $('abxChain').value = S.abxChain;
  const d = S.w + ',' + S.h; if ([...$('dims').options].some(o => o.value === d)) $('dims').value = d;
  renderLayers(); cache = null; fitCanvas(); updateStat();
}
function freshProject(){
  S.layers = [newLayer('Layer 1')]; S.active = 0; S.name = 'untitled'; S.desc = ''; S.anim = false; S.cur = 0; S.seed = (Math.random() * 1e9) | 0;
  syncControls(); autosave();
}
// Autosave to this browser so a refresh doesn't lose work (per-viewer convenience only).
let autoT = null;
function autosave(){ refreshShareCache(); if (viewing) return; clearTimeout(autoT); autoT = setTimeout(() => { try { localStorage.setItem('chainpainter:project', projectJSON()); } catch {} }, 400); }
function restore(){
  try { const raw = localStorage.getItem('chainpainter:project') || localStorage.getItem('wiggle-paint:project'); if (raw){ loadProject(JSON.parse(raw)); autosave(); return true; } } catch {}
  return false;
}
$('newProj').addEventListener('click', async () => { if (!totalStrokes() || await ask('Start a new project? Unsaved work is lost.')) freshProject(); });
$('saveProj').addEventListener('click', async () => {
  let name = await askText('Project name', S.name); if (name === null) return;
  S.name = (name.trim() || 'untitled').replace(/[^\w\- ]+/g, '').slice(0, 40) || 'untitled';
  $('tokName').value = S.name === 'untitled' ? '' : S.name;
  await saveFile(S.name + '.chainpainter.json', projectJSON(), 'Project saved');
});
$('openProj').addEventListener('click', () => $('fileIn').click());
$('fileIn').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  const rd = new FileReader();
  rd.onload = () => { try { loadProject(JSON.parse(rd.result)); autosave(); toast('Opened ' + S.name); } catch (err) { toast(err.message || 'Could not open that file'); } };
  rd.readAsText(f); e.target.value = '';
});
