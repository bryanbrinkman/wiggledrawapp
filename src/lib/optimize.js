// Size optimisation: redraw freehand strokes and fills with fewer points (and, for wobble-only pieces, fewer
// frames) until the export fits a target size. A stroke keeps its style, motion and every other look setting: only
// its points are thinned, so nothing an artist chose is ever removed to save space. Never changes the document it is given: it returns a new one that
// shares every stroke it did not need to touch, so the original stays available for comparison and for undo.
import { simplifyIdx, simplifyClosed } from './path.js';

function thin(st, eps){
  if (st.fill){
    const pts = simplifyClosed(st.pts, eps); if (pts.length < 3) return st;
    const out = { ...st, pts };
    if (st.holes){ const hs = st.holes.map(h => simplifyClosed(h, eps)).filter(h => h.length >= 3); if (hs.length) out.holes = hs; else delete out.holes; }
    return pts.length === st.pts.length && !st.holes ? st : out;
  }
  if (st.closed || st.pts.length < 3) return st;               // rectangles, ellipses and dots stay exact
  const keep = simplifyIdx(st.pts, eps); if (keep.length === st.pts.length) return st;
  const out = { ...st, pts: keep.map(i => st.pts[i]) };
  if (st.pw) out.pw = keep.map(i => st.pw[i]);
  return out;
}
// One fixed level of simplification, for previewing: every freehand stroke and fill thinned by eps.
export function thinDoc(doc, eps){
  return { ...doc, layers: doc.layers.map(L => ({ ...L, strokes: L.strokes.map(st => thin(st, eps)) })) };
}
// Tolerances tried in order; 'frame' drops one wobble frame. Frame-by-frame drawings never lose frames.
export const OPTIMIZE_STEPS = [2, 3, 4, 6, 'frame', 'frame', 'frame', 8, 12];
// sizeOf(doc) → exported bytes. Returns { doc, bytes, before, eps, frames } for the first step that fits, else the smallest reached.
export function optimizeDoc(doc, target, sizeOf){
  // Frames are only ever dropped from a piece whose frames are all alike. Drawn frames, frame holds, a loop mode and
  // stroke motion all depend on the number of frames, so with any of those the timing is left exactly as it is.
  const before = sizeOf(doc), drawn = !!doc.hold || (!!doc.loop && doc.loop !== 'loop') || doc.layers.some(L => L.strokes.some(st => st.f !== undefined || st.mo || st.wf));
  let best = { doc, bytes: before, before, eps: 0, frames: doc.frames };
  if (before <= target) return best;
  let frames = doc.frames, eps = 0;
  for (const step of OPTIMIZE_STEPS){
    if (step === 'frame'){ if (drawn || frames <= 2) continue; frames--; } else eps = step;
    const next = { ...doc, frames, cur: Math.min(doc.cur | 0, frames - 1), layers: doc.layers.map(L => ({ ...L, strokes: L.strokes.map(st => eps ? thin(st, eps) : st) })) };
    const bytes = sizeOf(next);
    if (bytes < best.bytes) best = { doc: next, bytes, before, eps, frames };
    if (bytes <= target) break;
  }
  return best;
}
