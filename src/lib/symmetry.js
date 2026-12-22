// Symmetry modes → the list of extra placements (matrices) a stroke gets. The identity is implied and not listed.
import { mRotate, mReflect, mRound } from './geom.js';

export const SYM_MODES = ['off', 'h', 'v', 'quad', 'diag', 'radial', 'kaleido'];
export const SYM_LABEL = { off: 'Off', h: 'Horizontal mirror', v: 'Vertical mirror', quad: 'Four-way', diag: 'Diagonal', radial: 'Radial', kaleido: 'Kaleidoscope' };
export const symSegments = n => Math.max(2, Math.min(16, Math.round(n) || 2));
// h: left and right mirror each other (across a vertical line).  v: top and bottom (across a horizontal line).
// quad: both.  diag: across the diagonal running top-left to bottom-right.
// radial: n rotated copies.  kaleido: n rotated copies, each also mirrored (2n images).
export function symMatrices({ mode, n, cx, cy }){
  const out = [], T = Math.PI * 2;
  if (mode === 'h') out.push(mReflect(Math.PI / 2, cx, cy));
  else if (mode === 'v') out.push(mReflect(0, cx, cy));
  else if (mode === 'quad') out.push(mReflect(Math.PI / 2, cx, cy), mReflect(0, cx, cy), mRotate(Math.PI, cx, cy));
  else if (mode === 'diag') out.push(mReflect(Math.PI / 4, cx, cy));
  else if (mode === 'radial'){ const k = symSegments(n); for (let i = 1; i < k; i++) out.push(mRotate(T * i / k, cx, cy)); }
  else if (mode === 'kaleido'){ const k = symSegments(n); for (let i = 1; i < k; i++) out.push(mRotate(T * i / k, cx, cy)); for (let i = 0; i < k; i++) out.push(mReflect(Math.PI * i / k + Math.PI / 2, cx, cy)); }
  return out.map(mRound);
}
// Guide lines to draw for a mode, as angles (radians) of lines through the centre. Solid = mirror axis.
export function symGuides({ mode, n }){
  const k = symSegments(n);
  if (mode === 'h') return [{ a: Math.PI / 2, mirror: true }];
  if (mode === 'v') return [{ a: 0, mirror: true }];
  if (mode === 'quad') return [{ a: 0, mirror: true }, { a: Math.PI / 2, mirror: true }];
  if (mode === 'diag') return [{ a: Math.PI / 4, mirror: true }];
  if (mode === 'radial') return Array.from({ length: k }, (_, i) => ({ a: Math.PI * 2 * i / k - Math.PI / 2, mirror: false, ray: true }));
  if (mode === 'kaleido') return Array.from({ length: k }, (_, i) => ({ a: Math.PI * i / k + Math.PI / 2, mirror: true }));
  return [];
}
