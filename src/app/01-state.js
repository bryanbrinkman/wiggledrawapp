// ---------- state ----------
const S = {
  w: 512, h: 512, bg: '#fbfaf3', color: '#161616', size: 6, tool: 'pen',
  amp: 2, fps: 8, frames: 3, playing: true, seed: (Math.random() * 1e9) | 0,
  layers: [], active: 0, name: 'untitled', desc: '',
  abxChain: 'ethereum',
  anim: false, cur: 0, // frame-by-frame mode and the frame being edited
};
const PALETTE = ['#161616','#ffffff','#7a7a7a','#c3c3c3','#ff2a2a','#ff8a00','#ffe600','#2fd12f','#00b7a5','#1f6bff','#7a2bff','#ff3fb3','#7a3b00'];
// Brinkman pastels: hidden until you press B or tap the secret spot beside the credit link.
const PASTELS = ['#ffc9a3','#e0708c','#60c2d8','#78d8a4','#e8bd4a','#f2efe2'];
const $ = id => document.getElementById(id);
const TAGLINE = 'Draw Animated SVGs - Mint On-Chain';
let viewing = false; // true while showing a shared link (read-only)
function newLayer(name){ return { name, visible: true, strokes: [], ops: [], redo: [] }; }
// Undo history per layer: an op is either a stroke (always the last one in L.strokes) or a move of the whole layer.
// f == null moves the whole layer; a frame index moves only what is visible on that frame.
function translateLayer(L, dx, dy, f){
  if (!dx && !dy) return;
  const mv = pts => pts.map(([x, y]) => [x + dx, y + dy]);
  L.strokes.forEach(st => { if (f != null && !inFrame(st, f)) return; st.pts = mv(st.pts); if (st.holes) st.holes = st.holes.map(mv); });
}
const moveFrame = () => S.anim ? S.cur : null;
function undo(L){
  const op = L.ops.pop(); if (!op) return;
  if (op.t === 'stroke'){ const st = L.strokes.pop(); if (st) op.st = st; }
  else if (op.t === 'insert') op.st = L.strokes.splice(op.idx, 1)[0];
  else if (op.t === 'recolor') L.strokes[op.idx].color = op.from;
  else translateLayer(L, -op.dx, -op.dy, op.f);
  L.redo.push(op);
}
function redo(L){
  const op = L.redo.pop(); if (!op) return;
  if (op.t === 'stroke'){ if (op.st) L.strokes.push(op.st); }
  else if (op.t === 'insert'){ if (op.st) L.strokes.splice(op.idx, 0, op.st); }
  else if (op.t === 'recolor') L.strokes[op.idx].color = op.to;
  else translateLayer(L, op.dx, op.dy, op.f);
  L.ops.push(op);
}
// Consecutive nudges within a short window merge into one undo step.
function recordMove(L, dx, dy){
  const last = L.ops[L.ops.length - 1], now = Date.now();
  const f = moveFrame();
  if (last && last.t === 'move' && last.f === f && now - last.at < 800){ last.dx += dx; last.dy += dy; last.at = now; }
  else L.ops.push({ t: 'move', dx, dy, f, at: now });
  L.redo = [];
}
function moveLayer(dx, dy){
  const L = layer();
  if (!L.visible){ toast('This layer is hidden'); return; }
  if (!L.strokes.length){ toast('Nothing on this layer to move'); return; }
  translateLayer(L, dx, dy, moveFrame()); recordMove(L, dx, dy); invalidate(); draw();
}
function layer(){ return S.layers[S.active]; }
