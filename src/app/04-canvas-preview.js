// ---------- canvas preview ----------
// Each layer renders to its own offscreen canvas so the eraser only cuts that layer (matches the SVG mask export).
const cv = $('c'), ctx = cv.getContext('2d');
let frame = 0, lastTick = 0, cache = null, live = null, dpr = 1;
const offs = [];
let fitBackup = null, fitting = false;
function invalidate(){ cache = null; if (!fitting){ fitBackup = null; renderFitBtn(); } updateStat(); autosave(); }
function buildCache(){
  cache = S.layers.map((L, li) => L.strokes.map((st, i) => ({ st, paths: framePaths(st, li * 100000 + i, layerAmp(L)).map(d => new Path2D(d)) })));
}
function paintStroke(c, st, path){
  c.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over';
  if (st.fill){ // fill plus a thin same-colour stroke so no anti-aliased seam shows under the outline
    c.fillStyle = st.color; c.fill(path, 'evenodd');
    c.strokeStyle = st.color; c.lineWidth = 2; c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke(path); return;
  }
  c.strokeStyle = st.erase ? '#000' : st.color;
  c.lineWidth = st.size; c.lineCap = 'round'; c.lineJoin = 'round';
  c.stroke(path);
}
function offCanvas(i){
  if (!offs[i]) offs[i] = document.createElement('canvas');
  const o = offs[i];
  if (o.width !== cv.width || o.height !== cv.height){ o.width = cv.width; o.height = cv.height; }
  return o;
}
// A stroke with no frame tag shows on every frame; a tagged stroke shows only on its frame.
const inFrame = (st, f) => st.f === undefined || st.f === f;
// The frame on screen: the frame being edited when paused in frame-by-frame mode, else the playhead.
const dispFrame = () => (S.anim && !S.playing) ? S.cur : frame % S.frames;
let allFrames = false, onionOn = true;
