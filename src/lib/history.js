// Undo / redo as a list of document states that share everything they can.
//
// A state is { ...settings, layers: [{ ...layer settings, strokes: [stroke, …] }] }. Stroke objects are never
// changed once they are in a layer (an edit makes a new object), so two states that both contain a stroke hold the
// same object, and a layer that did not change between two states holds the same strokes array. One step therefore
// costs one array of references for each layer that changed, not a copy of the drawing.
const KEYS = ['w', 'h', 'bg', 'amp', 'fps', 'frames', 'anim', 'hold', 'loop'];   // hold is an array that is replaced, never edited
const LAYER_KEYS = ['name', 'visible', 'locked', 'amp', 'glitch', 'opacity'];
const sameRefs = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export function snapshotOf(state, prev){
  const snap = { active: state.active, cur: state.cur };
  for (const k of KEYS) snap[k] = state[k];
  snap.layers = state.layers.map((L, i) => {
    const out = {}; for (const k of LAYER_KEYS) if (L[k] !== undefined) out[k] = L[k];
    const before = prev && prev.layers[i];
    const reuse = before && sameRefs(before.strokes, L.strokes) ? before.strokes : (prev && prev.layers.find(p => sameRefs(p.strokes, L.strokes)));
    out.strokes = reuse ? (reuse.strokes || reuse) : L.strokes.slice();
    return out;
  });
  return snap;
}
export function sameState(a, b){
  if (!a || !b || a.layers.length !== b.layers.length) return false;
  for (const k of KEYS) if (a[k] !== b[k]) return false;
  return a.layers.every((L, i) => { const M = b.layers[i]; return L.strokes === M.strokes && LAYER_KEYS.every(k => L[k] === M[k]); });
}
export class History {
  constructor(limit = 200){ this.limit = limit; this.stack = []; this.i = -1; }
  // Start over from this state (new project, opened file).
  reset(state){ this.stack = [snapshotOf(state, null)]; this.i = 0; }
  // Record the state after a change. Returns false when nothing undoable changed.
  commit(state){
    const snap = snapshotOf(state, this.stack[this.i]);
    if (sameState(snap, this.stack[this.i])) { this.stack[this.i].active = snap.active; this.stack[this.i].cur = snap.cur; return false; }
    this.stack.length = this.i + 1; this.stack.push(snap);
    if (this.stack.length > this.limit) this.stack.shift();
    this.i = this.stack.length - 1; return true;
  }
  // Replace the newest state instead of adding one (used to fold a run of small nudges into a single step).
  amend(state){ if (this.i < 1) return this.commit(state); this.stack.length = this.i + 1; this.stack[this.i] = snapshotOf(state, this.stack[this.i - 1]); return true; }
  get canUndo(){ return this.i > 0; }
  get canRedo(){ return this.i < this.stack.length - 1; }
  undo(){ return this.canUndo ? this.stack[--this.i] : null; }
  redo(){ return this.canRedo ? this.stack[++this.i] : null; }
  // Rough memory held by the history, in array slots (references). For the performance report and tests.
  get slots(){ const seen = new Set(); let n = 0; for (const s of this.stack) for (const L of s.layers) if (!seen.has(L.strokes)){ seen.add(L.strokes); n += L.strokes.length; } return n; }
}
// Apply a recorded state to the live document. The live layers get their own arrays so later edits never reach into history.
export function restoreState(S, snap){
  for (const k of KEYS) S[k] = snap[k];
  S.layers = snap.layers.map(L => ({ ...L, strokes: L.strokes.slice() }));
  S.active = Math.max(0, Math.min(S.layers.length - 1, snap.active | 0));
  S.cur = Math.max(0, Math.min(S.frames - 1, snap.cur | 0));
}
