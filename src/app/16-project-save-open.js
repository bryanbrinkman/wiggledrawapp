// ---------- projects: autosave, recovery, the project list, files ----------
// Every drawing is a project kept in this browser (IndexedDB, see lib/store.js). Changes are saved a moment after
// they happen. A second, synchronous copy of the open project goes to localStorage first, so a tab that dies
// mid-save still comes back. Opening a link, a file or a remix always starts a new project: nothing that was
// saved is ever replaced by something opened from outside.
const store = new Projects(idbBackend());
const LS_DRAFT = 'chainpainter:draft', LS_CURRENT = 'chainpainter:current', LS_LEGACY = ['chainpainter:project', 'wiggle-paint:project'];
let projectId = null, autoT = null, saveSeq = 0, saveInfo = { state: 'saved', t: 0 }, warnedSave = false;
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const lsDel = k => { try { localStorage.removeItem(k); } catch { /* nothing to remove */ } };

// The project as shared in links (the drawing only) and as stored or downloaded (plus the brush in hand).
function projectJSON(){ return JSON.stringify(serializeDoc(S)); }
const brushState = () => ({ tool: S.tool, color: S.color, size: S.size, look: { ...LOOK }, sym: { mode: SYM.mode, n: SYM.n, cx: SYM.cx, cy: SYM.cy, guides: SYM.guides } });
const projectDoc = () => serializeDoc(S, brushState());
// Everything that comes from outside (a file, a share link, browser storage) is validated and brought up to the
// current format by cleanProject() before it touches the editor.
function loadProject(obj){
  const doc = cleanProject(obj);
  for (const k of ['w', 'h', 'bg', 'name', 'desc', 'abxChain', 'amp', 'fps', 'frames', 'seed', 'anim', 'cur', 'layers', 'active']) S[k] = doc[k];
  S.hold = doc.hold; S.loop = doc.loop || 'loop'; playRange = null;
  if (doc.brush && !viewing) applyBrush(doc.brush);
  syncControls(true); resetHistory();
}
function applyBrush(b){
  if (b.color) setColor(b.color);
  if (b.size){ S.size = b.size; $('size').value = b.size; $('sizeOut').value = b.size; }
  if (b.look){ for (const k of LOOK_KEYS) delete LOOK[k]; Object.assign(LOOK, cleanLook(b.look, brushProbe())); }
  if (b.sym){ SYM.mode = SYM_MODES.includes(b.sym.mode) ? b.sym.mode : 'off'; if (SYM.mode !== 'off') SYM.last = SYM.mode; SYM.n = symSegments(b.sym.n); SYM.cx = b.sym.cx; SYM.cy = b.sym.cy; if (SYM.cx == null || SYM.cy == null) SYM.cx = SYM.cy = null; SYM.guides = b.sym.guides !== false; renderSym(); }
  if (b.tool && document.querySelector('.tool[data-tool="' + b.tool + '"]')) setTool(b.tool);
}
function syncControls(resized = true){
  syncAmpSlider(); $('fps').value = S.fps; $('fpsOut').value = S.fps;
  $('frames').value = S.frames; $('framesOut').value = S.frames; $('bg').value = S.bg;
  if (playRange && playRange[1] >= S.frames) playRange = null;
  TL.sel = new Set([S.cur]); TL.anchor = S.cur;   // the document was replaced (opened, undone, redone): one frame in hand
  document.body.classList.toggle('anim', S.anim); $('animMode').setAttribute('aria-pressed', String(S.anim)); seekFrame(S.cur); renderFrames(); renderSel();
  if (S.anim && S.playing && !viewing){ S.playing = false; $('play').textContent = 'Play'; $('play').setAttribute('aria-pressed', 'false'); }
  $('tokName').value = S.name === 'untitled' ? '' : S.name; $('tokDesc').value = S.desc;
  $('abxChain').value = S.abxChain;
  syncDims();
  renderLayers(); touch(); if (resized) fitCanvas(); updateStat();
}
function syncDims(){
  const sel = $('dims'), d = S.w + ',' + S.h; let o = [...sel.options].find(x => x.value === d);
  if (!o){ o = [...sel.options].find(x => x.dataset.custom) || sel.appendChild(Object.assign(document.createElement('option'), {})); o.dataset.custom = '1'; o.value = d; o.textContent = S.w + ' × ' + S.h; }
  sel.value = d;
}

// ----- saving -----
function setSaveState(state, t, err){
  saveInfo = { state, t: t || saveInfo.t, err };
  const el = $('saveState'); if (!el) return;
  el.dataset.state = state;
  el.textContent = state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'draft' ? 'Saved (backup only)' : 'Not saved';
  el.title = state === 'saved' ? 'Saved in this browser' + (saveInfo.t ? ' at ' + new Date(saveInfo.t).toLocaleTimeString() : '') + '. Projects are kept on this device only: download a project file for a copy you control.'
    : state === 'saving' ? 'Saving to this browser…'
    : state === 'draft' ? 'The project list could not be written (' + ((err && err.message) || 'storage problem') + '), so only a backup of this drawing is kept. Download a project file to be safe.'
    : 'This browser refused to store the drawing (' + ((err && err.message) || 'storage problem') + '). Download a project file now so nothing is lost.';
  if ((state === 'draft' || state === 'error') && !warnedSave){
    warnedSave = true;
    toast(err && err.kind === 'quota' ? 'Browser storage is full. Download the project file, or delete old projects' : state === 'error' ? 'This browser is not saving the drawing. Download the project file to keep it' : 'Only a backup copy is being saved. Download the project file to be safe');
  }
  if (state === 'saved') warnedSave = false;
}
function autosave(){
  refreshShareCache(); if (viewing || !projectId) return;
  setSaveState('saving'); clearTimeout(autoT); autoT = setTimeout(saveNow, 500);   // debounced: one write after a burst of changes
}
async function saveNow(){
  clearTimeout(autoT); autoT = null; if (viewing || !projectId) return;
  const doc = projectDoc(), t = Date.now(), mine = ++saveSeq, id = projectId;
  let draft = lsSet(LS_DRAFT, JSON.stringify({ id, t, doc })); if (!draft) lsDel(LS_DRAFT);
  lsSet(LS_CURRENT, id);
  try { await store.save(id, doc, t); if (mine === saveSeq) setSaveState('saved', t); }
  catch (err) { if (mine === saveSeq) setSaveState(draft ? 'draft' : 'error', t, err); }
}
// Leaving the page or hiding the tab: write whatever is pending right away.
const flushSave = () => { if (autoT) saveNow(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
window.addEventListener('pagehide', flushSave);

// ----- opening -----
const newProjectId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const isBlank = () => !totalStrokes() && S.name === 'untitled';
// Before another project takes over the editor: save this one, or drop it if nothing was ever drawn in it.
async function leaveProject(){
  const id = projectId; if (!id || viewing) return;
  if (isBlank()){ clearTimeout(autoT); autoT = null; saveSeq++; try { await store.remove(id); } catch { /* it was never stored */ } }
  else await saveNow();
}
// Makes `obj` the open project under a new id. The previous project stays in the list.
function openAsNew(obj){ loadProject(obj); projectId = newProjectId(); autosave(); }
async function freshProject(){
  await leaveProject();
  S.layers = [newLayer('Layer 1')]; S.active = 0; S.name = 'untitled'; S.desc = ''; S.anim = false; S.cur = 0; S.seed = newSeed();
  projectId = newProjectId(); lsSet(LS_CURRENT, projectId); lsDel(LS_DRAFT);
  syncControls(); resetHistory(); refreshShareCache(); setSaveState('saved', Date.now());
}
async function openStored(id){
  try {
    const got = await store.load(id);
    await leaveProject();
    loadProject(got.doc); projectId = id; lsSet(LS_CURRENT, id); lsDel(LS_DRAFT); refreshShareCache(); setSaveState('saved', got.updated);
    toast('Opened ' + S.name); return true;
  } catch (err) { toast(err.message || 'Could not open that project'); return false; }
}
// At start: reopen the project that was open, preferring the crash-safe draft when it is newer than what was stored.
async function restore(){
  let draft = null; try { draft = JSON.parse(lsGet(LS_DRAFT) || 'null'); } catch { /* damaged draft: ignore it */ }
  if (draft && (typeof draft !== 'object' || typeof draft.id !== 'string')) draft = null;
  const id = (draft && draft.id) || lsGet(LS_CURRENT);
  let stored = null, listed = null;
  if (id){ try { stored = await store.load(id); } catch { /* missing or damaged: fall through to the draft or the list */ } }
  const pick = pickNewest(stored, draft && draft.id === id ? draft : null);
  if (pick){
    try {
      loadProject(pick.doc); projectId = id; lsSet(LS_CURRENT, id);
      if (pick.from === 'draft'){ autosave(); if (pick.recovered) toast('Recovered your latest changes'); } else setSaveState('saved', stored.updated);
      return true;
    } catch { /* the newest copy is unreadable: try the others */ }
  }
  // Drawings saved by earlier versions of the app (one drawing in localStorage) become the first project.
  for (const key of LS_LEGACY){
    const raw = lsGet(key); if (!raw) continue;
    try { openAsNew(JSON.parse(raw)); await saveNow(); if (saveInfo.state === 'saved') LS_LEGACY.forEach(lsDel); return true; } catch { /* not a project */ }
  }
  try { listed = (await store.list()).filter(p => !p.broken); } catch { listed = []; }
  for (const p of listed){ try { const got = await store.load(p.id); loadProject(got.doc); projectId = p.id; lsSet(LS_CURRENT, p.id); setSaveState('saved', got.updated); return true; } catch { /* try the next one */ } }
  return false;
}

// ----- project buttons -----
$('newProj').addEventListener('click', async () => { const had = !isBlank(); await freshProject(); toast(had ? 'New project. The previous one is in Projects' : 'New project'); });
const fileName = n => ((n || 'untitled').replace(/[^\w\- ]+/g, '').trim().slice(0, 40) || 'untitled') + '.chainpainter.json';
$('saveProj').addEventListener('click', async () => {
  let name = await askText('Download this project as a file. Name:', S.name); if (name === null) return;
  S.name = (name.trim() || 'untitled').replace(/[^\w\- ]+/g, '').slice(0, 40) || 'untitled';
  $('tokName').value = S.name === 'untitled' ? '' : S.name; autosave();
  await saveFile(fileName(S.name), JSON.stringify(projectDoc()), 'Project file saved');
});
$('openProj').addEventListener('click', () => $('fileIn').click());
$('fileIn').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  if (f.size > 20e6){ toast('That file is too large to be a ChainPainter project'); e.target.value = ''; return; }
  const rd = new FileReader();
  rd.onload = async () => {
    let obj; try { obj = JSON.parse(rd.result); cleanProject(obj); } catch (err) { toast(err && /ChainPainter/.test(err.message) ? err.message : 'That file is not a ChainPainter project'); return; }
    const had = !isBlank(); await leaveProject(); openAsNew(obj);
    toast('Imported ' + S.name + ' as a new project' + (had ? '. Your previous one is in Projects' : ''));
  };
  rd.onerror = () => toast('Could not read that file');
  rd.readAsText(f); e.target.value = '';
});
$('copyProj').addEventListener('click', async () => {
  const name = await askText('Save a copy of this drawing as it is now. Name:', (S.name === 'untitled' ? 'untitled' : S.name) + ' copy'); if (name === null) return;
  const doc = projectDoc(); doc.name = (name.trim() || 'untitled').replace(/[^\w\- ]+/g, '').slice(0, 40) || 'untitled';
  try { await store.save(newProjectId(), doc); toast('Saved a copy as "' + doc.name + '". Find it in Projects'); } catch (err) { toast(err.kind === 'quota' ? 'Browser storage is full. Delete old projects or download a file instead' : 'Could not save a copy in this browser'); }
});

// ----- the project list -----
const fmtWhen = t => t ? ago(t) : 'unknown date';
function projectThumb(id, img){
  store.load(id).then(({ doc }) => {
    const d = { ...doc, frames: Math.min(doc.frames, 3) };   // a light preview: at most three wobble frames
    if (d.cur >= d.frames) d.cur = 0;
    const svg = buildSVG(d);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }).catch(() => { img.replaceWith(Object.assign(document.createElement('span'), { className: 'pthumb broken', textContent: '?' })); });
}
async function showProjects(){
  await (autoT ? saveNow() : null);
  openSheet('Projects', async (body, close) => {
    const render = async () => {
      body.textContent = '';
      let list; try { list = await store.list(); } catch (err) {
        body.appendChild(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'This browser is not letting ChainPainter store projects (' + err.message + '). Private windows often do this. Your current drawing is still backed up while this tab is open: use Download to keep it.' }));
        return;
      }
      const note = document.createElement('p'); note.className = 'pop-hint';
      note.textContent = 'Projects live in this browser on this device. Clearing site data removes them, so download a file for anything you want to keep.';
      body.appendChild(note);
      if (!list.length){ body.appendChild(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'No saved projects yet. Draw something and it is saved here automatically.' })); return; }
      const ul = document.createElement('ul'); ul.className = 'plist';
      const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting){ io.unobserve(en.target); projectThumb(en.target.dataset.id, en.target); } }), { root: body }) : null;
      for (const p of list){
        const li = document.createElement('li'); li.className = 'pitem'; if (p.id === projectId) li.classList.add('cur');
        const btn = (label, title, fn, cls) => { const b = document.createElement('button'); b.className = 'small' + (cls ? ' ' + cls : ''); b.textContent = label; b.title = title; b.addEventListener('click', fn); return b; };
        const info = document.createElement('div'); info.className = 'pinfo';
        const nm = document.createElement('b'); nm.textContent = p.name; info.appendChild(nm);
        const meta = document.createElement('span'); meta.className = 'pmeta';
        meta.textContent = p.broken ? (p.broken === 'newer' ? 'Saved by a newer ChainPainter: reload the page to open it' : 'Damaged: cannot be opened') : fmtWhen(p.updated) + ' · ' + p.strokes + (p.strokes === 1 ? ' stroke' : ' strokes') + ' · ' + p.w + ' × ' + p.h + (p.id === projectId ? ' · open now' : '');
        info.appendChild(meta);
        const acts = document.createElement('div'); acts.className = 'pacts';
        if (!p.broken){
          const img = document.createElement('img'); img.className = 'pthumb'; img.alt = ''; img.dataset.id = p.id; img.decoding = 'async'; li.appendChild(img);
          if (io) io.observe(img); else projectThumb(p.id, img);
          if (p.id !== projectId) acts.appendChild(btn('Open', 'Open this project', async () => { if (await openStored(p.id)) close(); }, 'ok'));
          acts.appendChild(btn('Rename', 'Rename this project', async () => {
            const n = await askText('Project name', p.name); if (n === null) return;
            const name = (n.trim() || 'untitled').replace(/[^\w\- ]+/g, '').slice(0, 40) || 'untitled';
            if (p.id === projectId){ S.name = name; $('tokName').value = name === 'untitled' ? '' : name; updateStat(); await saveNow(); } else { try { await store.rename(p.id, name); } catch (err) { toast(err.message); } }
            render();
          }));
          acts.appendChild(btn('Duplicate', 'Make a copy of this project', async () => { try { if (p.id === projectId) await saveNow(); await store.duplicate(p.id); } catch (err) { toast(err.kind === 'quota' ? 'Browser storage is full' : err.message); } render(); }));
        } else li.appendChild(Object.assign(document.createElement('span'), { className: 'pthumb broken', textContent: '!' }));
        acts.appendChild(btn('Download', 'Download this project as a file', async () => {
          try { const raw = p.id === projectId ? projectDoc() : await store.raw(p.id); await saveFile(fileName(p.name), JSON.stringify(raw), 'Project file saved'); } catch (err) { toast(err.message || 'Could not read that project'); }
        }));
        acts.appendChild(btn('Delete', 'Delete this project from this browser', async () => {
          if (!(await ask('Delete "' + p.name + '" from this browser? This cannot be undone.'))) return;
          try { await store.remove(p.id); } catch (err) { toast(err.message); return; }
          if (p.id === projectId){ projectId = null; lsDel(LS_DRAFT); lsDel(LS_CURRENT); clearTimeout(autoT); autoT = null; saveSeq++; await freshProject(); }
          toast('Deleted ' + p.name); render();
        }, 'danger'));
        info.appendChild(acts); li.appendChild(info); ul.appendChild(li);
      }
      body.appendChild(ul);
      if (navigator.storage && navigator.storage.estimate){ try { const e = await navigator.storage.estimate(); if (e.quota){ const used = list.reduce((n, p) => n + (p.bytes || 0), 0); body.appendChild(Object.assign(document.createElement('p'), { className: 'pop-hint', textContent: list.length + (list.length === 1 ? ' project' : ' projects') + ', about ' + fmtKB(used) + '. This browser allows roughly ' + Math.round(e.quota / 1048576) + ' MB for this site.' })); } } catch { /* estimate is optional */ } }
    };
    await render();
  });
}
$('projList').addEventListener('click', showProjects);
