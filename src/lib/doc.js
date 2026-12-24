// The document model: what a project is, how it is validated when it comes from outside (a file, a share link,
// browser storage) and how older formats are brought forward.
//
// Format versions
//   1  "wiggle-paint" projects (the app's first name). Same shape as v2.
//   2  { app:'chainpainter', v:2, w, h, bg, amp, fps, frames, seed, anim, cur, layers:[{ name, visible, strokes, amp?, glitch?, opacity? }] }
//      A stroke's wobble was seeded by its position (layer index, stroke index).
//   3  Adds per-stroke fields: j (stable wobble seed), sym (symmetry copies), pw (pen pressure), g (group),
//      k (same element across frames); per-layer locked; and brush (tool settings saved with the project).
//      Migration from v2 sets j to the value the position formula gave, so old drawings wobble exactly as before.
//   4  Adds a look to each stroke (opacity, style, motion and the rest: see lib/style.js), and to the document
//      hold (how many ticks each frame stays up) and loop (how the frames play). Every new field is optional and
//      its absence means exactly what v3 drew, so older projects open and export unchanged.
import { cleanLook } from './style.js';
export const DOC_VERSION = 4;
export const LOOP_MODES = ['loop', 'pingpong', 'reverse', 'once'];
export const MAX_HOLD = 12;
export const MAX_FRAMES = 12, MIN_FRAMES = 2;
export const CHAINS_ALLOWED = ['ethereum', 'base', 'arbitrum', 'base-sepolia', 'sepolia'];

export const inFrame = (st, f) => st.f === undefined || st.f === f;
// Effective wiggle amount for a layer: its own override, else the document's Amount.
export const layerAmp = (L, doc) => (L && typeof L.amp === 'number') ? L.amp : doc.amp;
// Layer opacity: undefined means fully opaque. The layer is composited as a whole, so overlapping strokes do not darken each other.
// A stroke's wiggle: its own amount when it has one, else its layer's.
export const strokeAmp = (st, L, doc) => typeof st.wa === 'number' ? st.wa : layerAmp(L, doc);
export const layerAlpha = L => (L && typeof L.opacity === 'number') ? Math.max(0.05, Math.min(1, L.opacity)) : 1;
export const alphaAttr = a => String(+a.toFixed(2)).replace(/^0\./, '.');
export const newLayer = name => ({ name, visible: true, strokes: [] });
export const newSeed = () => (Math.random() * 0x7fffffff) | 0;
export const legacyKey = (li, i) => li * 100000 + i;

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export const safeColor = (c, fallback) => (typeof c === 'string' && COLOR.test(c)) ? c.toLowerCase() : fallback;
const num = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v)) ? Math.max(lo, Math.min(hi, v)) : fallback;
const int = (v, lo, hi, fallback) => Math.round(num(v, lo, hi, fallback));
const text = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : '';
const LIM = { strokes: 20000, points: 5000, coord: 20000, layers: 64, holes: 64, sym: 64 };

function cleanPts(a){
  if (!Array.isArray(a)) return null;
  const out = [];
  for (const p of a.slice(0, LIM.points)){ if (!Array.isArray(p)) return null; const x = num(p[0], -LIM.coord, LIM.coord, NaN), y = num(p[1], -LIM.coord, LIM.coord, NaN); if (Number.isNaN(x) || Number.isNaN(y)) return null; out.push([x, y]); }
  return out.length ? out : null;
}
// Returns a clean stroke, or null if it cannot be drawn. Nothing from outside reaches the SVG except through here:
// colours are checked against a strict pattern because they are written into the export as attribute values.
export function cleanStroke(s, frames, key){
  if (!s || typeof s !== 'object') return null;
  const pts = cleanPts(s.pts); if (!pts) return null;
  const st = { color: safeColor(s.color, '#161616'), size: Math.round(num(s.size, 0.5, 400, 6) * 2) / 2, pts, closed: !!s.closed, sharp: !!s.sharp };
  if (s.erase) st.erase = true;
  if (s.fill){ st.fill = true; if (pts.length < 3) return null; if (Array.isArray(s.holes)){ const hs = s.holes.slice(0, LIM.holes).map(cleanPts).filter(h => h && h.length >= 3); if (hs.length) st.holes = hs; } }
  if (Number.isInteger(s.f) && s.f >= 0 && s.f < frames) st.f = s.f;
  st.j = Number.isInteger(s.j) ? s.j : key;
  if (!s.fill && !s.erase && Array.isArray(s.pw) && s.pw.length === pts.length && s.pw.every(v => typeof v === 'number' && Number.isFinite(v))) st.pw = s.pw.map(v => Math.round(Math.max(0.1, Math.min(2, v)) * 100) / 100);
  if (Array.isArray(s.sym)){ const ms = s.sym.slice(0, LIM.sym).filter(m => Array.isArray(m) && m.length === 6 && m.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6)).map(m => m.map(v => Math.round(v * 1e6) / 1e6)); if (ms.length) st.sym = ms; }
  if (Number.isInteger(s.g) && s.g > 0) st.g = s.g;
  if (Number.isInteger(s.k) && s.k > 0) st.k = s.k;
  return Object.assign(st, cleanLook(s, st));
}
// Validates and migrates anything that claims to be a project. Throws for things that are not projects at all;
// repairs or drops individual bad parts otherwise. The result is a fresh v3 document that shares nothing with the input.
export function cleanProject(obj){
  if (!obj || typeof obj !== 'object' || !['chainpainter', 'wiggle-paint'].includes(obj.app) || !Array.isArray(obj.layers)) throw new Error('Not a ChainPainter project');
  const v = Number.isInteger(obj.v) ? obj.v : 1;
  if (v > DOC_VERSION) throw new Error('This project was saved by a newer ChainPainter. Reload the page to update, then open it again.');
  const frames = int(obj.frames, MIN_FRAMES, MAX_FRAMES, 3);
  const doc = {
    app: 'chainpainter', v: DOC_VERSION,
    name: text(obj.name, 80).replace(/[^\w\- ]+/g, '').slice(0, 40).trim() || 'untitled', desc: text(obj.desc, 500),
    w: int(obj.w, 16, 4096, 512), h: int(obj.h, 16, 4096, 512), bg: safeColor(obj.bg, '#fbfaf3'),
    amp: num(obj.amp, 0, 8, 2), fps: int(obj.fps, 2, 16, 8), frames, seed: Number.isInteger(obj.seed) ? obj.seed : newSeed(),
    anim: !!obj.anim, cur: int(obj.cur, 0, frames - 1, 0),
    abxChain: CHAINS_ALLOWED.includes(obj.abxChain) ? obj.abxChain : 'ethereum',
  };
  const hold = cleanHold(obj.hold, frames); if (hold) doc.hold = hold;
  if (LOOP_MODES.includes(obj.loop) && obj.loop !== 'loop') doc.loop = obj.loop;
  let total = 0;
  doc.layers = obj.layers.slice(0, LIM.layers).map((L, li) => {
    L = L && typeof L === 'object' ? L : {};
    const out = { name: text(L.name, 24).trim() || 'Layer ' + (li + 1), visible: L.visible !== false, strokes: [] };
    if (L.locked) out.locked = true;
    if (typeof L.amp === 'number' && Number.isFinite(L.amp)) out.amp = num(L.amp, 0, 8, 2);
    if (L.glitch) out.glitch = true;
    if (typeof L.opacity === 'number' && L.opacity > 0 && L.opacity < 1) out.opacity = Math.max(0.05, L.opacity);
    (Array.isArray(L.strokes) ? L.strokes : []).forEach((s, i) => { if (total >= LIM.strokes) return; const st = cleanStroke(s, frames, legacyKey(li, i)); if (st){ out.strokes.push(st); total++; } });
    return out;
  });
  if (!doc.layers.length) doc.layers = [newLayer('Layer 1')];
  doc.active = int(obj.active, 0, doc.layers.length - 1, doc.layers.length - 1);
  if (obj.brush && typeof obj.brush === 'object') doc.brush = cleanBrush(obj.brush);
  return doc;
}
// Frame holds: one whole number of ticks per frame. Returns undefined when every frame lasts one tick.
export function cleanHold(h, frames){
  if (!Array.isArray(h)) return undefined;
  const out = Array.from({ length: frames }, (_, i) => Number.isInteger(h[i]) ? Math.max(1, Math.min(MAX_HOLD, h[i])) : 1);
  return out.some(n => n > 1) ? out : undefined;
}
export function cleanBrush(b){
  const out = {};
  if (typeof b.tool === 'string' && /^[a-z]{2,10}$/.test(b.tool)) out.tool = b.tool;
  const c = safeColor(b.color, null); if (c) out.color = c;
  if (typeof b.size === 'number') out.size = int(b.size, 1, 40, 6);
  if (b.look && typeof b.look === 'object'){ const look = cleanLook(b.look, { pts: [[0, 0], [1, 1]], size: out.size || 6 }); if (Object.keys(look).length) out.look = look; }
  if (b.sym && typeof b.sym === 'object') out.sym = { mode: typeof b.sym.mode === 'string' ? b.sym.mode.slice(0, 10) : 'off', n: int(b.sym.n, 2, 16, 6), cx: num(b.sym.cx, -LIM.coord, LIM.coord, null), cy: num(b.sym.cy, -LIM.coord, LIM.coord, null), guides: b.sym.guides !== false };
  return out;
}
// What gets written to a file, a share link or storage. `brush` is optional editor state that travels with the project.
export function serializeDoc(S, brush){
  return {
    app: 'chainpainter', v: DOC_VERSION, name: S.name, desc: S.desc, abxChain: S.abxChain, anim: S.anim, cur: S.cur, w: S.w, h: S.h, bg: S.bg,
    amp: S.amp, fps: S.fps, frames: S.frames, seed: S.seed, active: S.active,
    ...(cleanHold(S.hold, S.frames) ? { hold: cleanHold(S.hold, S.frames) } : {}), ...(S.loop && S.loop !== 'loop' ? { loop: S.loop } : {}),
    layers: S.layers.map(L => ({ name: L.name, visible: L.visible, ...(L.locked ? { locked: true } : {}), strokes: L.strokes,
      ...(typeof L.amp === 'number' ? { amp: L.amp } : {}), ...(L.glitch ? { glitch: true } : {}), ...(layerAlpha(L) < 1 ? { opacity: layerAlpha(L) } : {}) })),
    ...(brush ? { brush } : {}),
  };
}
export const countStrokes = doc => doc.layers.reduce((n, L) => n + L.strokes.length, 0);
