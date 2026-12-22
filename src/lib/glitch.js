// Glitch (per layer): two colour-split ghosts behind the layer and two displaced slices on top, re-rolled every
// frame. Pure numbers, shared by the canvas preview, the GIF and the exported SVG.
import { rand } from './rand.js';
import { strokeBBox } from './geom.js';

export const GLITCH_R = '#f00', GLITCH_C = '#0ff', GLITCH_BANDS = 3;
// Three bands spread over the layer's own height, so slices always cut through the drawing.
export function glitchBands(doc, li){
  const r = rand(doc.seed + li * 7919 + 17); let lo = Infinity, hi = -Infinity;
  for (const st of doc.layers[li].strokes){ if (st.erase) continue; const b = strokeBBox(st); if (b[1] < lo) lo = b[1]; if (b[3] > hi) hi = b[3]; }
  if (!(hi > lo)){ lo = 0; hi = doc.h; }
  lo = Math.max(0, Math.floor(lo)); hi = Math.min(doc.h, Math.ceil(hi)); const span = Math.max(24, hi - lo);
  return Array.from({ length: GLITCH_BANDS }, (_, i) => {
    const h = Math.max(6, Math.round(span * (0.07 + r() * 0.09)));
    return { y: Math.max(0, Math.min(doc.h - h, Math.round(lo + span * (i + 0.15 + r() * 0.7) / GLITCH_BANDS - h / 2))), h };
  });
}
export function glitchFrame(doc, li, f){
  const r = rand(doc.seed + li * 7919 + (f + 1) * 104729);
  const a = 2 + Math.round(r() * Math.max(2, doc.w / 128));   // ghost offset, canvas px
  const first = Math.floor(r() * GLITCH_BANDS), shift = () => (r() < 0.5 ? -1 : 1) * Math.round(doc.w * (0.02 + r() * 0.06));
  return { a, slices: [{ b: first, dx: shift() }, { b: (first + 1) % GLITCH_BANDS, dx: shift() }] };
}
