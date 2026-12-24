// ---------- state ----------
// The document (what is saved, shared and exported) lives in S, next to a little editor state (tool, colour, playhead).
const S = {
  w: 512, h: 512, bg: '#fbfaf3', color: '#161616', size: 6, tool: 'pen',
  amp: 2, fps: 8, frames: 3, playing: true, seed: newSeed(),
  layers: [], active: 0, name: 'untitled', desc: '',
  abxChain: 'ethereum',
  anim: false, cur: 0, // frame-by-frame mode and the frame being edited
  hold: undefined,     // ticks each frame stays up: [1, 2, …], or undefined when every frame lasts one tick
  loop: 'loop',        // how the frames play: loop, pingpong, reverse or once
};
const PALETTE = ['#161616','#ffffff','#7a7a7a','#c3c3c3','#ff2a2a','#ff8a00','#ffe600','#2fd12f','#00b7a5','#1f6bff','#7a2bff','#ff3fb3','#7a3b00'];
// Brinkman pastels: hidden until you press B or tap the secret spot beside the credit link.
const PASTELS = ['#ffc9a3','#e0708c','#60c2d8','#78d8a4','#e8bd4a','#f2efe2'];
const $ = id => document.getElementById(id);
const TAGLINE = 'Draw Animated SVGs - Mint On-Chain';
let viewing = false; // true while showing a shared link (read-only)
const layer = () => S.layers[S.active];
const moveFrame = () => S.anim ? S.cur : null;
function totalStrokes(){ return countStrokes(S); }

// Strokes are never edited once they are in a layer: a change makes a new stroke object. History, the path cache
// and selection all rely on that. Tests set window.__cpFreeze so that breaking the rule throws instead of quietly
// corrupting undo.
const FREEZE = !!window.__cpFreeze;
function freezeDoc(){
  for (const L of S.layers) for (const st of L.strokes) if (!Object.isFrozen(st)){
    Object.freeze(st.pts); if (st.holes) Object.freeze(st.holes); if (st.sym) Object.freeze(st.sym); if (st.pw) Object.freeze(st.pw); Object.freeze(st);
  }
}

// ---------- history ----------
// One list of document states for the whole project (see lib/history.js). Every finished change calls
// invalidate(), which records a state; a drag or a slider counts once, when it ends.
const hist = new History(200);
let lastMerge = null;
// What the Select tool has selected (the tool itself is further down). Each history state remembers the selection
// that went with it, so undoing a move leaves the moved strokes selected where they were.
const SEL = { set: new Set(), lasso: false, across: false, snap: true, scope: 'frame' };
const selAt = new WeakMap();
const rememberSel = () => { const top = hist.stack[hist.i]; if (top) selAt.set(top, new Set(SEL.set)); };
function commit(merge){
  if (FREEZE) freezeDoc();
  const now = Date.now();
  // A run of small steps of the same kind (arrow-key nudges) within a moment of each other is one undo step.
  if (merge && lastMerge && lastMerge.tag === merge && now - lastMerge.at < 800) hist.amend(S); else hist.commit(S);
  lastMerge = merge ? { tag: merge, at: now } : null;
  rememberSel(); syncHistoryButtons();
}
function resetHistory(){ if (FREEZE) freezeDoc(); SEL.set = new Set(); hist.reset(S); lastMerge = null; syncHistoryButtons(); }
function syncHistoryButtons(){ $('undo').disabled = !hist.canUndo; $('redo').disabled = !hist.canRedo; }
// A finished, undoable change to the document.
function invalidate(merge){ touch(); commit(merge); updateStat(); autosave(); }
// The document was replaced wholesale (undo, redo): redraw and save, but add nothing to history.
function refresh(){ touch(); updateStat(); autosave(); }
function stepHistory(snap){
  if (!snap) return;
  const resized = snap.w !== S.w || snap.h !== S.h;
  restoreState(S, snap); lastMerge = null;
  SEL.set = new Set(selAt.get(snap) || []);
  syncControls(resized); refresh(); syncHistoryButtons(); draw();
}
const undoDoc = () => stepHistory(hist.undo());
const redoDoc = () => stepHistory(hist.redo());

// Move everything on a layer. f == null moves the whole layer; a frame index moves only what shows on that frame.
function translateLayer(L, dx, dy, f){
  if (!dx && !dy) return;
  const T = mTranslate(dx, dy);
  L.strokes = L.strokes.map(st => (f != null && !inFrame(st, f)) ? st : transformStroke(st, T));
  touch();
}
function moveLayer(dx, dy){
  const L = layer();
  if (!L.visible){ toast('This layer is hidden'); return; }
  if (L.locked){ toast('This layer is locked'); return; }
  if (!L.strokes.length){ toast('Nothing on this layer to move'); return; }
  translateLayer(L, dx, dy, moveFrame()); invalidate('nudge'); draw();
}
