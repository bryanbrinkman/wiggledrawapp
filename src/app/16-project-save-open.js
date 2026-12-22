// ---------- project save / open ----------
function projectJSON(){ return JSON.stringify(serializeDoc(S)); }
// Everything that comes from outside (a file, a share link, browser storage) is validated and brought up to the
// current format by cleanProject() before it touches the editor.
function loadProject(obj){
  const doc = cleanProject(obj);
  for (const k of ['w', 'h', 'bg', 'name', 'desc', 'abxChain', 'amp', 'fps', 'frames', 'seed', 'anim', 'cur', 'layers', 'active']) S[k] = doc[k];
  syncControls(true); resetHistory();
}
function syncControls(resized = true){
  syncAmpSlider(); $('fps').value = S.fps; $('fpsOut').value = S.fps;
  $('frames').value = S.frames; $('framesOut').value = S.frames; $('bg').value = S.bg;
  document.body.classList.toggle('anim', S.anim); $('animMode').setAttribute('aria-pressed', String(S.anim)); frame = S.cur; renderFrames();
  if (S.anim && S.playing && !viewing){ S.playing = false; $('play').textContent = 'Play'; $('play').setAttribute('aria-pressed', 'false'); }
  $('tokName').value = S.name === 'untitled' ? '' : S.name; $('tokDesc').value = S.desc;
  $('abxChain').value = S.abxChain;
  const d = S.w + ',' + S.h; if ([...$('dims').options].some(o => o.value === d)) $('dims').value = d;
  renderLayers(); touch(); if (resized) fitCanvas(); updateStat();
}
function freshProject(){
  S.layers = [newLayer('Layer 1')]; S.active = 0; S.name = 'untitled'; S.desc = ''; S.anim = false; S.cur = 0; S.seed = newSeed();
  syncControls(); resetHistory(); autosave();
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
