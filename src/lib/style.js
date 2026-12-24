// Stroke looks: how a stroke is painted (its style) and how it moves (its motion), kept apart from its geometry.
//
// A stroke stores the points the artist drew plus a few optional fields. Nothing here ever changes the points:
// the look is applied each time the stroke is rendered, so any of it can be changed or removed later.
//   o            opacity, 0.05 to 1 (absent: opaque)
//   sty, sa, sb  style id and its two settings (absent: solid, and the style's own defaults for that width)
//   ta, tb       thickness at the start and end, 0 to 1, for the variable-width styles
//   cap, join    line ends and corners (absent: round)
//   sm           smoothing, 0 corners to 4 very smooth (absent: 1, or 0 for shapes with corners)
//   wa, wf       wiggle amount for this stroke alone, and how many frames each wiggle is held
//   mo           motion id, with mi intensity, ms cycles per loop (negative runs backwards), mf length, mp phase
//
// strokeParts() turns a stroke into what to paint on one frame: a short list of parts, each a path with a paint
// kind, colour, width and a few attributes. The canvas, the GIF and the SVG export all paint from that same list,
// which is what keeps them identical. Motion is a function of the frame number only, so it is deterministic, loops
// exactly, and reaches the export as ordinary frames: no animation technique beyond the frame switch is used.
import { rand } from './rand.js';
import { pathFrom, outlineOf, kindOf, rings, framePath } from './path.js';

const P = (label, min, max, step, auto, unit = 'px') => ({ label, min, max, step, auto, unit });
// kind: 'line' a stroked path, 'outline' a filled shape of varying width, 'dots' separate round marks.
export const STYLES = {
  solid:    { name: 'Solid', group: 'basic', kind: 'line', hint: 'A clean, even line' },
  dash:     { name: 'Dashed', group: 'basic', kind: 'line', hint: 'Dashes with a gap between them',
              a: P('Dash', 1, 120, 1, w => Math.max(4, w * 3)), b: P('Gap', 1, 120, 1, w => Math.max(3, w * 2)) },
  dot:      { name: 'Dotted', group: 'basic', kind: 'line', hint: 'Evenly spaced round dots', round: true,
              a: P('Spacing', 1, 120, 1, w => Math.max(2, w)) },
  taper:    { name: 'Tapered', group: 'basic', kind: 'outline', hint: 'Thins towards the ends', ta: 0, tb: 0,
              a: P('Taper length', 5, 50, 5, () => 35, '%') },
  callig:   { name: 'Calligraphy', group: 'basic', kind: 'outline', hint: 'A flat nib: thick one way, thin the other',
              a: P('Nib angle', 0, 175, 5, () => 45, '°'), b: P('Thin strokes', 5, 80, 5, () => 20, '%') },
  sketch:   { name: 'Sketch', group: 'basic', kind: 'line', hint: 'A slightly irregular, hand-drawn line',
              a: P('Roughness', 0.5, 16, 0.5, w => Math.max(1, w * 0.35)), b: P('Detail', 4, 80, 1, w => Math.max(8, w * 2.5)) },
  double:   { name: 'Double line', group: 'basic', kind: 'line', hint: 'Two parallel lines',
              a: P('Gap', 1, 80, 1, w => Math.max(2, w)), b: P('Line', 0.5, 20, 0.5, w => Math.max(1, w / 3)) },
  outline:  { name: 'Outline', group: 'basic', kind: 'line', hint: 'The hollow outline of the stroke',
              a: P('Line', 0.5, 20, 0.5, w => Math.max(1, w / 4)) },
  wavy:     { name: 'Wavy', group: 'exp', kind: 'line', hint: 'A wave along the stroke',
              a: P('Height', 1, 80, 1, w => Math.max(4, w * 1.5)), b: P('Length', 6, 240, 2, w => Math.max(16, w * 6)) },
  zigzag:   { name: 'Zigzag', group: 'exp', kind: 'line', hint: 'Sharp teeth along the stroke',
              a: P('Height', 1, 80, 1, w => Math.max(4, w * 1.5)), b: P('Length', 6, 240, 2, w => Math.max(14, w * 5)) },
  scallop:  { name: 'Scalloped', group: 'exp', kind: 'line', hint: 'A row of rounded bumps',
              a: P('Height', 1, 60, 1, w => Math.max(4, w * 1.5)), b: P('Width', 6, 160, 2, w => Math.max(12, w * 4)) },
  bead:     { name: 'Beaded', group: 'exp', kind: 'dots', hint: 'Round beads of different sizes', round: true,
              a: P('Spacing', 2, 160, 1, w => w + 4), b: P('Variation', 0, 90, 10, () => 60, '%') },
  ribbon:   { name: 'Ribbon', group: 'exp', kind: 'outline', hint: 'A band that twists thin and wide',
              a: P('Twist', 20, 100, 5, () => 85, '%'), b: P('Twist length', 12, 400, 4, w => Math.max(40, w * 8)) },
  scribble: { name: 'Scribble', group: 'exp', kind: 'line', hint: 'Several loose lines over each other',
              a: P('Looseness', 1, 30, 0.5, w => Math.max(2, w * 0.7)), b: P('Lines', 2, 5, 1, () => 3, '') },
  echo:     { name: 'Echo', group: 'exp', kind: 'line', hint: 'Fading copies trailing behind',
              a: P('Distance', 2, 80, 1, w => Math.max(5, w * 1.5)), b: P('Copies', 1, 5, 1, () => 3, '') },
  glitch:   { name: 'Glitch', group: 'exp', kind: 'line', hint: 'Slices knocked sideways',
              a: P('Shift', 1, 80, 1, w => Math.max(5, w * 1.5)), b: P('Slice', 6, 160, 2, w => Math.max(18, w * 4)) },
};
export const STYLE_IDS = Object.keys(STYLES);
// on: the stroke types a motion works with ('line', 'outline', 'dots' as above, plus 'fill' for filled regions).
export const MOTIONS = {
  pulse:   { name: 'Pulse', hint: 'Swells and thins', on: ['line', 'outline', 'dots'], uses: ['mi', 'ms', 'mp'] },
  flow:    { name: 'Flowing dashes', hint: 'Dashes travel along the stroke', on: ['line'], uses: ['ms', 'mp'] },
  wave:    { name: 'Travelling wave', hint: 'A ripple runs along the stroke', on: ['line', 'outline', 'dots'], uses: ['mi', 'mf', 'ms', 'mp'] },
  hue:     { name: 'Colour cycle', hint: 'The colour turns through the rainbow', on: ['line', 'outline', 'dots', 'fill'], uses: ['mi', 'ms', 'mp'] },
  draw:    { name: 'Draw on', hint: 'The stroke draws itself', on: ['line', 'outline', 'dots'], uses: ['ms', 'mp'] },
  breathe: { name: 'Breathe', hint: 'Fades out and back', on: ['line', 'outline', 'dots', 'fill'], uses: ['mi', 'ms', 'mp'] },
};
export const MOTION_IDS = Object.keys(MOTIONS);
export const LOOK_KEYS = ['o', 'sty', 'sa', 'sb', 'ta', 'tb', 'cap', 'join', 'sm', 'wa', 'wf', 'mo', 'mi', 'ms', 'mf', 'mp'];
export const MI_DEFAULT = 0.5;

const styleOf = st => STYLES[st.sty] || STYLES.solid;
const stepTo = (v, p) => { const r = Math.round(v / p.step) * p.step; return Math.max(p.min, Math.min(p.max, Math.round(r * 100) / 100)); };
// A style setting as it applies to a stroke: its own value, else the style's default for that width.
export const styleParam = (st, key) => { const p = styleOf(st)[key]; if (!p) return undefined; const v = st['s' + key]; return typeof v === 'number' ? v : stepTo(p.auto(st.size || 6), p); };
// How the stroke is drawn: 'fill', 'erase', or the kind of its style. A solid line drawn with pen pressure is an outline.
export function lookKind(st){
  if (st.fill) return 'fill'; if (st.erase) return 'erase';
  const k = styleOf(st).kind; return (k === 'line' && !st.sty && kindOf(st) === 'P') ? 'outline' : k;
}
export const smoothOf = st => st.sm !== undefined ? st.sm : (st.sharp ? 0 : 1);
export const taperOf = (st, key) => { const v = st[key]; if (typeof v === 'number') return v; const d = styleOf(st)[key]; return typeof d === 'number' ? d : 1; };
export const motionFits = (id, st) => !!MOTIONS[id] && !st.erase && MOTIONS[id].on.includes(lookKind(st));
export const waveLength = st => typeof st.mf === 'number' ? st.mf : Math.max(24, Math.round((st.size || 6) * 8));

const fin = v => typeof v === 'number' && Number.isFinite(v);
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// The look fields of `src` that are valid for a stroke shaped like `st` (its type, width and corners), with defaults
// left out. Used when loading files and when the inspector changes a stroke, so a stroke never carries a field that
// does nothing or a value out of range.
export function cleanLook(src, st){
  const out = {}, erase = !!st.erase, fill = !!st.fill;
  if (!erase && fin(src.o) && src.o < 0.975) out.o = Math.round(clampN(src.o, 0.05, 0.95) * 20) / 20;
  if (!erase && !fill && typeof src.sty === 'string' && STYLES[src.sty] && src.sty !== 'solid') out.sty = src.sty;
  const probe = { ...st, sty: out.sty }, sty = styleOf(probe), kind = lookKind(probe);
  for (const k of ['a', 'b']){ const p = sty[k], v = src['s' + k]; if (p && fin(v) && stepTo(v, p) !== stepTo(p.auto(st.size || 6), p)) out['s' + k] = stepTo(v, p); }
  if (kind === 'outline') for (const k of ['ta', 'tb']){ const v = src[k], d = typeof sty[k] === 'number' ? sty[k] : 1; if (fin(v) && Math.abs(clampN(v, 0, 1) - d) > 0.024) out[k] = Math.round(clampN(v, 0, 1) * 20) / 20; }
  if ((kind === 'line' || erase) && !sty.round){
    if (src.cap === 'butt' || src.cap === 'square') out.cap = src.cap;
    if (src.join === 'miter' || src.join === 'bevel') out.join = src.join;
  }
  if (!fill && Number.isInteger(src.sm) && src.sm >= 0 && src.sm <= 4 && src.sm !== (st.sharp ? 0 : 1)) out.sm = src.sm;
  if (fin(src.wa)) out.wa = Math.round(clampN(src.wa, 0, 8) * 2) / 2;
  if (Number.isInteger(src.wf) && src.wf >= 2 && src.wf <= 4) out.wf = src.wf;
  if (typeof src.mo === 'string' && motionFits(src.mo, probe)){
    out.mo = src.mo; const uses = MOTIONS[src.mo].uses;
    if (uses.includes('mi') && fin(src.mi) && Math.abs(src.mi - MI_DEFAULT) > 0.024) out.mi = Math.round(clampN(src.mi, 0.1, 1) * 20) / 20;
    if (Number.isInteger(src.ms) && src.ms >= -4 && src.ms <= 4 && src.ms !== 0 && src.ms !== 1) out.ms = src.ms;
    if (uses.includes('mf') && fin(src.mf)) out.mf = Math.round(clampN(src.mf, 6, 400));
    if (fin(src.mp) && src.mp > 0.024 && src.mp < 0.976) out.mp = Math.round(src.mp * 20) / 20;
  }
  return out;
}
// The stroke with its look changed. patch: { field: value } where undefined removes the field.
// Changing the style clears the style's settings, which mean something different for each style.
export function withLook(st, patch){
  const next = { ...st };
  if ('color' in patch && typeof patch.color === 'string') next.color = patch.color;
  if ('size' in patch && fin(patch.size) && !st.fill) next.size = Math.round(clampN(patch.size, 0.5, 400) * 2) / 2;
  const look = {}; for (const k of LOOK_KEYS) if (st[k] !== undefined) look[k] = st[k];
  if ('sty' in patch && (patch.sty || 'solid') !== (st.sty || 'solid')){ delete look.sa; delete look.sb; delete look.ta; delete look.tb; }
  for (const k of LOOK_KEYS) if (k in patch){ if (patch[k] === undefined) delete look[k]; else look[k] = patch[k]; }
  for (const k of LOOK_KEYS) delete next[k];
  return Object.assign(next, cleanLook(look, next));
}
// Just the look of a stroke (for copying it onto another, and for saved presets).
export function lookOf(st){ const out = {}; for (const k of LOOK_KEYS) if (st[k] !== undefined) out[k] = st[k]; return out; }
export const hasLook = st => LOOK_KEYS.some(k => st[k] !== undefined);
// Lengths in a look follow the stroke when it is scaled, so a stroke scaled to twice the size looks the same, twice as big.
export function scaleLook(st, k){
  if (Math.abs(k - 1) < 1e-9 || !(st.sty || st.mf)) return st;
  const sty = styleOf(st), out = { ...st };
  for (const key of ['a', 'b']){ const p = sty[key], v = st['s' + key]; if (p && p.unit === 'px' && fin(v)) out['s' + key] = stepTo(v * k, p); }
  if (fin(st.mf)) out.mf = Math.round(clampN(st.mf * k, 6, 400));
  return out;
}
// How far beyond its drawn line a stroke's look can reach, in canvas px (for picking it with the pointer).
export function lookReach(st){
  if (st.fill || st.erase) return 0;
  const a = styleParam(st, 'a') || 0, b = styleParam(st, 'b') || 0; let r = 0;
  switch (st.sty){
    case 'wavy': case 'zigzag': case 'scallop': case 'glitch': case 'sketch': case 'scribble': r = a; break;
    case 'double': r = (a + b) / 2 + b / 2 - st.size / 2; break;
    case 'echo': r = a * b; break;
  }
  if (st.mo === 'wave' && st.sty !== 'wavy' && st.sty !== 'zigzag') r += waveAmp(st);
  return Math.max(0, r);
}
const waveAmp = st => Math.max(3, st.size || 6) * 2 * (st.mi !== undefined ? st.mi : MI_DEFAULT);

// ----- colour -----
const hex2 = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
// The colour turned by `deg` degrees round the colour wheel. Black, white and greys have no hue and stay as they are.
export function hueShift(color, deg){
  let h = color.slice(1); if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d < 1e-6 || !Number.isFinite(deg)) return color;
  const s = d / (1 - Math.abs(2 * l - 1));
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = ((hue * 60 + deg) % 360 + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((hue / 60) % 2 - 1)), m = l - c / 2;
  const [r1, g1, b1] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const out = hex2((r1 + m) * 255) + hex2((g1 + m) * 255) + hex2((b1 + m) * 255);
  return '#' + (out[0] === out[1] && out[2] === out[3] && out[4] === out[5] ? out[0] + out[2] + out[4] : out);
}

// ----- geometry -----
// The curve a stroke draws, as a dense polyline: the chain of curves pathFrom() writes, or the points themselves
// when the stroke has corners. A closed stroke comes back with its first point repeated at the end.
export function flattenPts(pts, closed, smooth){
  const n = pts.length;
  if (!smooth || n < 3) return closed && n > 2 ? [...pts, pts[0]] : pts.slice();
  const out = [], mid = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
  const seg = (a, c, b) => {
    const k = Math.max(2, Math.min(10, Math.ceil((Math.hypot(c[0] - a[0], c[1] - a[1]) + Math.hypot(b[0] - c[0], b[1] - c[1])) / 6)));
    for (let i = 1; i <= k; i++){ const t = i / k, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); }
  };
  if (closed){ let a = mid(pts[n - 1], pts[0]); out.push(a); for (let i = 0; i < n; i++){ const b = mid(pts[i], pts[(i + 1) % n]); seg(a, pts[i], b); a = b; } }
  else { let a = pts[0]; out.push(a); for (let i = 1; i < n - 1; i++){ const b = mid(pts[i], pts[i + 1]); seg(a, pts[i], b); a = b; } out.push(pts[n - 1]); }
  return out;
}
// Distances along a polyline. at(s) → [x, y, tx, ty]: the point s px from the start and the direction there.
function measureLine(line){
  const cum = [0]; for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const len = cum[cum.length - 1]; let i = 1;
  const at = s => {
    if (line.length < 2) return [line[0][0], line[0][1], 1, 0];
    s = Math.max(0, Math.min(len, s)); if (cum[i - 1] > s) i = 1;
    while (i < line.length - 1 && cum[i] < s) i++;
    const a = line[i - 1], b = line[i], l = cum[i] - cum[i - 1], t = l ? (s - cum[i - 1]) / l : 0;
    let tx = b[0] - a[0], ty = b[1] - a[1]; const m = Math.hypot(tx, ty);
    if (m){ tx /= m; ty /= m; } else { tx = 1; ty = 0; }
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, tx, ty];
  };
  return { len, at, cum };
}
// A polyline moved sideways by d (to the left of its direction for d > 0), with corners kept square.
function offsetLine(pts, closed, d){
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++){
    const p = pts[i], a = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    let ax = p[0] - a[0], ay = p[1] - a[1], bx = b[0] - p[0], by = b[1] - p[1]; const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la){ ax /= la; ay /= la; } if (lb){ bx /= lb; by /= lb; }
    if (!la){ ax = bx; ay = by; } if (!lb){ bx = ax; by = ay; }
    let tx = ax + bx, ty = ay + by; const l = Math.hypot(tx, ty);
    if (l < 1e-6){ tx = ax; ty = ay; } else { tx /= l; ty /= l; }
    const k = d / Math.max(0.5, tx * ax + ty * ay);
    out.push([p[0] + ty * k, p[1] - tx * k]);
  }
  return out;
}
// Smoothing beyond the default: each pass pulls every point towards its neighbours. The ends of an open stroke stay put.
function relaxPts(pts, closed, passes){
  let p = pts; const n = p.length; if (n < 3) return p;
  for (let k = 0; k < passes; k++) p = p.map((q, i) => {
    if (!closed && (i === 0 || i === n - 1)) return q;
    const a = p[(i - 1 + n) % n], b = p[(i + 1) % n]; return [(a[0] + 2 * q[0] + b[0]) / 4, (a[1] + 2 * q[1] + b[1]) / 4];
  });
  return p;
}
// The first `frac` of a stroke's own points (by length along them), with per-point widths following. Always open.
function cutPts(pts, closed, frac, pw){
  const line = closed ? [...pts, pts[0]] : pts, w = pw ? (closed ? [...pw, pw[0]] : pw) : null, m = measureLine(line), stop = m.len * frac;
  const out = [line[0]], ow = w ? [w[0]] : null;
  for (let i = 1; i < line.length; i++){
    if (m.cum[i] <= stop){ out.push(line[i]); if (ow) ow.push(w[i]); continue; }
    const l = m.cum[i] - m.cum[i - 1], t = l ? (stop - m.cum[i - 1]) / l : 0;
    if (t > 1e-6){ out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]); if (ow) ow.push(w[i - 1] + (w[i] - w[i - 1]) * t); }
    break;
  }
  return { pts: out, pw: ow };
}
// A wave laid along a curve. Returns the points of the wavy line: for a smooth wave these are the control points
// pathFrom() curves between, so each half wave costs one point. ph moves the wave along by that many wavelengths.
function wavePts(flat, closed, amp, lam, ph, sharp){
  const m = measureLine(flat), L = m.len; if (L < 2) return flat.slice(0, 1);
  const h = sharp ? amp : amp * 2, out = [];
  const put = (s, sign) => { const q = m.at(s); out.push([q[0] + q[3] * h * sign, q[1] - q[2] * h * sign]); };
  if (closed){
    const pairs = Math.max(2, Math.round(L / lam)), half = L / (pairs * 2), x = ((ph * 2) % 2 + 2) % 2;
    for (let k = 0; k < pairs * 2; k++) put(((k + 0.5 + x) * half) % L, k % 2 ? -1 : 1);
    return out;
  }
  const half = lam / 2, x = ((ph * 2) % 2 + 2) % 2;
  out.push([flat[0][0], flat[0][1]]);
  for (let k = Math.floor(-0.5 - x) + 1; ; k++){ const s = (k + 0.5 + x) * half; if (s <= 0) continue; if (s >= L) break; put(s, ((k % 2) + 2) % 2 ? -1 : 1); }
  out.push([flat[flat.length - 1][0], flat[flat.length - 1][1]]);
  return out;
}
// Path data for a row of bumps: pts alternates node, control, node, control … node.
function bumpPath(pts, closed){
  const num = v => (v < 0 ? '' : ' ') + v; let cx = pts[0][0], cy = pts[0][1], d = 'M' + cx + ' ' + cy + 'q';
  for (let i = 1; i + 1 < pts.length; i += 2){ const c = pts[i], e = pts[i + 1]; d += num(c[0] - cx) + num(c[1] - cy) + num(e[0] - cx) + num(e[1] - cy); cx = e[0]; cy = e[1]; }
  return (d + (closed ? 'z' : '')).replace('q ', 'q');
}
// Path data for separate round marks: one zero-length line each, which a round line end turns into a dot.
function dotPath(pts){
  let d = '', cx = 0, cy = 0; const num = v => (v < 0 ? '' : ' ') + v;
  pts.forEach((p, i) => { d += i ? 'm' + (p[0] - cx) + num(p[1] - cy) + 'l0 0' : 'M' + p[0] + ' ' + p[1] + 'l0 0'; cx = p[0]; cy = p[1]; });
  return d.replace(/m /g, 'm');
}
const half5 = v => Math.max(0.5, Math.round(v * 2) / 2);
const r2 = v => Math.round(v * 100) / 100;

// The lines a line-kind style draws for a centre line. → { lines: [{ pts, closed, smooth, bumps? }], w, dash?, echo? }
function styleLines(st, pts, closed, smooth, seed, ph){
  const a = styleParam(st, 'a'), b = styleParam(st, 'b'), w = st.size, r = rand(seed);
  const flat = () => flattenPts(pts, closed, smooth);
  switch (st.sty){
    case 'dash': return { lines: [{ pts, closed, smooth }], w, dashOf: cap => cap === 'butt' ? [a, b] : [Math.max(0.1, r2(a - w)), b + w] };
    case 'dot': return { lines: [{ pts, closed, smooth }], w, dashOf: () => [0, a + w] };
    case 'wavy': case 'zigzag': { const sharp = st.sty === 'zigzag'; return { lines: [{ pts: wavePts(flat(), closed, a, b, ph, sharp), closed, smooth: !sharp }], w }; }
    case 'scallop': {
      const m = measureLine(flat()), n = Math.max(1, Math.round(m.len / b)), step = m.len / n, out = [];
      for (let k = 0; k <= n; k++){ const q = m.at(k * step); out.push([q[0], q[1]]); if (k < n){ const c = m.at((k + 0.5) * step); out.push([c[0] + c[3] * a * 2, c[1] - c[2] * a * 2]); } }
      return { lines: [{ pts: out, closed, bumps: true }], w };
    }
    case 'sketch': case 'scribble': {
      const scrib = st.sty === 'scribble', m = measureLine(flat()), gap = scrib ? Math.max(10, w * 3) : b, passes = scrib ? b : 1, lines = [];
      const n = Math.max(closed ? 3 : 1, Math.round(m.len / gap)), step = m.len / n;
      for (let pass = 0; pass < passes; pass++){
        const out = [];
        for (let k = 0; k <= n; k++){
          if (closed && k === n) break;
          const q = m.at(k * step), end = !closed && (k === 0 || k === n), amt = (end && !scrib) ? 0 : a * (end ? 0.5 : 1);
          const dn = (r() * 2 - 1) * amt, dt = (r() * 2 - 1) * amt * 0.4;
          out.push([q[0] + q[3] * dn + q[2] * dt, q[1] - q[2] * dn + q[3] * dt]);
        }
        lines.push({ pts: out, closed, smooth: true });
      }
      return { lines, w: scrib ? half5(w * 0.6) : w };
    }
    case 'double': { const off = (a + b) / 2; return { lines: [off, -off].map(d => ({ pts: offsetLine(pts, closed, d), closed, smooth })), w: half5(b) }; }
    case 'outline': {
      const h = w / 2;
      if (closed) return { lines: [h, -h].map(d => ({ pts: offsetLine(pts, true, d), closed: true, smooth })), w: half5(a) };
      const left = offsetLine(pts, false, h), right = offsetLine(pts, false, -h).reverse(), n = pts.length;
      const tip = (p, q) => { const l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1; return [p[0] + (p[0] - q[0]) / l * h, p[1] + (p[1] - q[1]) / l * h]; };
      return { lines: [{ pts: [...left, tip(pts[n - 1], pts[n - 2]), ...right, tip(pts[0], pts[1])], closed: true, smooth: true }], w: half5(a) };
    }
    case 'echo': {
      const n = Math.round(b), echo = [];
      for (let k = n; k >= 1; k--){ const d = Math.round(a * k * 0.7071); echo.push([d, d, r2(1 - k / (n + 1))]); }
      return { lines: [{ pts, closed, smooth }], w, echo };
    }
    case 'glitch': {
      const m = measureLine(flat()), step = Math.max(5, Math.min(14, b / 3)), lines = [];
      for (let s = 0; s < m.len - 0.5;){
        const e = Math.min(m.len, s + b * (0.5 + r())), dx = r() < 0.65 ? Math.round((r() * 2 - 1) * a) : 0, out = [];
        const k = Math.max(1, Math.round((e - s) / step));
        for (let i = 0; i <= k; i++){ const q = m.at(s + (e - s) * i / k); out.push([q[0] + dx, q[1]]); }
        lines.push({ pts: out, closed: false, smooth: out.length > 2 }); s = e;
      }
      return { lines, w };
    }
  }
  return { lines: [{ pts, closed, smooth }], w };
}
// Centre line and width along it for the variable-width styles. → { pts, prof } (prof: width multiplier per point)
function styleProfile(st, pts, closed, smooth, pw){
  const sty = st.sty, a = styleParam(st, 'a'), b = styleParam(st, 'b'), w = st.size;
  let centre = pts, base = pw || pts.map(() => 1);
  if (sty){   // resample so the width can change along the stroke however few points it was drawn with
    const flat = flattenPts(pts, closed, smooth), m = measureLine(flat);
    const step = sty === 'ribbon' ? Math.max(6, b / 8) : sty === 'callig' ? Math.max(10, w) : Math.max(8, m.len / 14);
    const n = Math.max(2, Math.min(90, Math.round(m.len / step)));
    const src = pw ? measureLine(closed ? [...pts, pts[0]] : pts) : null, srcW = pw ? (closed ? [...pw, pw[0]] : pw) : null;
    centre = []; base = [];
    for (let i = 0; i <= n; i++){
      const q = m.at(m.len * i / n); centre.push([q[0], q[1]]);
      if (!src) base.push(1);
      else { const s = src.len * i / n; let j = 1; while (j < src.cum.length - 1 && src.cum[j] < s) j++; const l = src.cum[j] - src.cum[j - 1], t = l ? (s - src.cum[j - 1]) / l : 0; base.push(srcW[j - 1] + (srcW[j] - srcW[j - 1]) * t); }
    }
  }
  const n = centre.length, m = measureLine(centre), ta = taperOf(st, 'ta'), tb = taperOf(st, 'tb'), lf = sty === 'taper' ? a / 100 : 0.3;
  const nib = sty === 'callig' ? a * Math.PI / 180 : 0, thin = sty === 'callig' ? b / 100 : 0, depth = sty === 'ribbon' ? a / 100 : 0;
  const prof = centre.map((p, i) => {
    const t = m.len ? m.cum[i] / m.len : 0; let v = base[i];
    v *= Math.min(1, ta + (1 - ta) * (t / lf), tb + (1 - tb) * ((1 - t) / lf));
    if (sty === 'callig'){ const q = centre[Math.min(n - 1, i + 1)], o = centre[Math.max(0, i - 1)]; v *= thin + (1 - thin) * Math.abs(Math.sin(Math.atan2(q[1] - o[1], q[0] - o[0]) - nib)); }
    if (sty === 'ribbon') v *= 1 - depth * (0.5 - 0.5 * Math.cos(2 * Math.PI * m.cum[i] / b));
    return v;
  });
  return { pts: centre, prof };
}

// Where in its cycle a stroke's motion is on frame f of F: 0 to 1.
export function motionPhase(st, f, F){ const x = (st.ms === undefined ? 1 : st.ms) * f / Math.max(1, F) + (st.mp || 0); return ((x % 1) + 1) % 1; }
// What to paint for a stroke on frame f of F. amp is its wiggle amount, seed the document's seed.
// → [{ d, k, w, c, o?, dash?, off?, cap?, join?, echo? }]   k: 'F' filled region, 'P' filled outline, '' stroked line
export function strokeParts(st, amp, seed, f, F){
  const fj = st.wf > 1 ? Math.floor(f / st.wf) : f;
  if (!st.sty && !st.mo && st.sm === undefined){   // nothing that changes the geometry: the original renderer, byte for byte
    const part = { d: framePath(st, st.j, amp, seed, fj), k: kindOf(st), w: st.size, c: st.color };
    if (st.o !== undefined) part.o = st.o;
    if (!part.k){ if (st.cap) part.cap = st.cap; if (st.join) part.join = st.join; }
    return [part];
  }
  const r = rand(seed + st.j * 7919 + fj * 104729);
  const jit = pts => pts.map(([x, y]) => [Math.round(x + (amp ? (r() * 2 - 1) * amp : 0)), Math.round(y + (amp ? (r() * 2 - 1) * amp : 0))]);
  const mo = st.mo, ph = mo ? motionPhase(st, f, F) : 0, mi = st.mi !== undefined ? st.mi : MI_DEFAULT, turn = 2 * Math.PI * ph;
  let c = st.color, o = st.o !== undefined ? st.o : 1, grow = 1;
  if (mo === 'hue') c = hueShift(c, mi >= 0.975 ? 360 * ph : 180 * mi * Math.sin(turn));
  if (mo === 'breathe') o = Math.max(0.05, r2(o * (1 - mi * (0.5 - 0.5 * Math.cos(turn)))));
  if (mo === 'pulse') grow = 1 + 0.6 * mi * Math.sin(turn);
  const paint = extra => { const p = { c, ...extra }; if (o < 1) p.o = o; return p; };
  if (st.fill) return [paint({ k: 'F', w: st.size, d: rings(st).map(rg => pathFrom(jit(rg), true, false)).join('') })];

  let pts = st.pts, closed = !!st.closed, smooth = smoothOf(st) > 0, pw = kindOf(st) === 'P' ? st.pw : null;
  if (pts.length > 1){
    if (smoothOf(st) > 1) pts = relaxPts(pts, closed, (smoothOf(st) - 1) * 2);
    if (mo === 'draw'){ const frac = Math.min(1, ph + 1 / Math.max(1, F)); if (frac < 1 - 1e-9){ const cut = cutPts(pts, closed, frac, pw); pts = cut.pts; pw = cut.pw; closed = false; } }
    if (mo === 'wave' && st.sty !== 'wavy' && st.sty !== 'zigzag' && pts.length > 1){ pts = wavePts(flattenPts(pts, closed, smooth), closed, waveAmp(st), waveLength(st), ph, false); smooth = true; pw = null; }
  }
  const kind = pts.length < 2 ? 'line' : styleOf(st).kind === 'line' && !st.sty && pw ? 'outline' : styleOf(st).kind;
  if (pts.length < 2 || kind === 'line'){
    const g = pts.length < 2 ? { lines: [{ pts, closed: false, smooth: false }], w: st.size } : styleLines(st, pts, closed, smooth, st.j, mo === 'wave' ? ph : 0);
    const part = paint({ k: '', w: half5(g.w * grow), d: g.lines.map(l => l.bumps ? bumpPath(jit(l.pts), l.closed) : pathFrom(jit(l.pts), l.closed, l.smooth)).join('') });
    const round = styleOf(st).round, cap = round ? undefined : st.cap;
    let dash = g.dashOf ? g.dashOf(cap) : null;
    if (mo === 'flow'){ if (!dash){ const d = STYLES.dash; dash = [stepTo(d.a.auto(st.size), d.a), stepTo(d.b.auto(st.size), d.b)]; if (cap !== 'butt') dash = [Math.max(0.1, r2(dash[0] - st.size)), dash[1] + st.size]; } part.off = r2(-ph * (dash[0] + dash[1])); if (!part.off) delete part.off; }
    if (dash) part.dash = dash.map(r2).join(' ');
    if (cap) part.cap = cap; if (st.join && !round) part.join = st.join;
    if (g.echo) part.echo = g.echo;
    return [part];
  }
  if (kind === 'dots'){
    const m = measureLine(flattenPts(pts, closed, smooth)), gap = styleParam(st, 'a'), vary = styleParam(st, 'b') / 100, pick = rand(st.j + 31);
    const n = Math.max(1, Math.round(m.len / gap)), sizes = vary ? [1, 1 - vary / 2, 1 - vary] : [1], groups = sizes.map(() => []);
    for (let i = 0; i <= n; i++){ if (closed && i === n) break; const q = m.at(m.len * i / n); groups[Math.floor(pick() * sizes.length)].push([q[0], q[1]]); }
    return groups.map((g, i) => g.length ? paint({ k: '', w: half5(st.size * sizes[i] * grow), d: dotPath(jit(g)) }) : null).filter(Boolean);
  }
  const pr = styleProfile(st, pts, closed, smooth, pw);
  return [paint({ k: 'P', w: st.size, d: pathFrom(outlineOf(jit(pr.pts), pr.prof, st.size * grow), true, true) })];
}
// Every frame of a stroke.
export function strokeFrames(st, amp, seed, F){ const out = []; for (let f = 0; f < F; f++) out.push(strokeParts(st, amp, seed, f, F)); return out; }
