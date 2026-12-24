// Selection: picking strokes and changing the picked ones. Pure functions over { strokes: [...] } layers.
// Every change returns { layers: [strokes array per layer], sel: Set of the strokes that are selected afterwards }
// and never edits a stroke or an array in place, so undo and the render caches keep working. Layers that did not
// change come back as the very same array.
import { mTranslate, mIsSimilarity, mIsIdentity, strokeBBox, hitStroke, strokeTouchesPoly, transformStroke, expandSym } from './geom.js';
import { cleanStroke } from './doc.js';
import { withLook, lookOf, LOOK_KEYS } from './style.js';

// f == null means "whatever frame": every stroke counts. Otherwise only strokes that show on frame f.
const shown = (st, f) => f == null || st.f === undefined || st.f === f;
export const maxId = (layers, key) => { let m = 0; for (const L of layers) for (const st of L.strokes) if (st[key] > m) m = st[key]; return m; };
const rebuild = (layers, fn) => layers.map(L => {
  let changed = false; const out = [];
  for (const st of L.strokes){ const r = fn(st, L); if (r === st) out.push(st); else { changed = true; if (Array.isArray(r)) out.push(...r); else if (r) out.push(r); } }
  return changed ? out : L.strokes;
});
const same = layers => layers.map(L => L.strokes);

// ----- picking -----
// `order` lists the layer indices to look at, topmost first. The topmost stroke under the point wins.
export function pickStroke(layers, order, p, f, tol = 0){
  for (const li of order){ const a = layers[li].strokes; for (let i = a.length - 1; i >= 0; i--) if (shown(a[i], f) && hitStroke(a[i], p, tol)) return a[i]; }
  return null;
}
export function strokesInPoly(layers, order, poly, f){
  const out = []; for (const li of order) for (const st of layers[li].strokes) if (shown(st, f) && strokeTouchesPoly(st, poly)) out.push(st);
  return out;
}
// A grouped stroke brings its whole group with it.
export function withGroups(layers, order, strokes, f){
  const gs = new Set(), out = new Set(strokes); for (const st of strokes) if (st.g) gs.add(st.g);
  if (gs.size) for (const li of order) for (const st of layers[li].strokes) if (st.g && gs.has(st.g) && shown(st, f)) out.add(st);
  return out;
}
export function selectionBox(strokes){
  const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const st of strokes) strokeBBox(st, b);
  return b[0] === Infinity ? null : b;
}

// ----- changing -----
// scope: 'frame'  only the selected strokes
//        'linked' also the same elements on other frames (strokes that share a link id, made by Duplicate frame)
//        'all'    also everything on the other frames of the layers the selection is on (needs the current frame f)
export function transformSelection(layers, sel, T, { scope = 'frame', f = null } = {}){
  if (!sel.size || mIsIdentity(T)) return { layers: same(layers), sel: new Set(sel) };
  const targets = new Set(sel);
  if (scope === 'linked'){
    const ks = new Set(); for (const st of sel) if (st.k) ks.add(st.k);
    if (ks.size) for (const L of layers) if (!L.locked) for (const st of L.strokes) if (st.k && ks.has(st.k)) targets.add(st);
  } else if (scope === 'all' && f != null){
    for (const L of layers) if (!L.locked && L.strokes.some(st => sel.has(st))) for (const st of L.strokes) if (st.f !== undefined && st.f !== f) targets.add(st);
  }
  const sim = mIsSimilarity(T, 1e-6), next = new Set(); let g = maxId(layers, 'g');
  const out = rebuild(layers, st => {
    if (!targets.has(st)) return st;
    let r;
    // A stretch cannot keep mirrored copies as mirror images, so the copies become strokes of their own, kept together as a group.
    if (!sim && st.sym && st.sym.length){ const gid = st.g || ++g; r = expandSym(st).map(s => ({ ...transformStroke(s, T), g: gid })); }
    else r = [transformStroke(st, T)];
    if (sel.has(st)) for (const s of r) next.add(s);
    return r;
  });
  return { layers: out, sel: next };
}
export function deleteSelection(layers, sel){ return { layers: rebuild(layers, st => sel.has(st) ? null : st), sel: new Set() }; }
// Copies land just above the originals, shifted a little, with fresh wobble seeds and their own group ids.
export function duplicateSelection(layers, sel, { dx = 12, dy = 12, seed }){
  const T = mTranslate(dx, dy), next = new Set(), gmap = new Map(); let g = maxId(layers, 'g');
  const out = layers.map(L => {
    let last = -1; L.strokes.forEach((st, i) => { if (sel.has(st)) last = i; });
    if (last < 0) return L.strokes;
    const copies = L.strokes.filter(st => sel.has(st)).map(st => {
      const c = transformStroke(st, T); c.j = seed(); delete c.k;
      if (st.g){ if (!gmap.has(st.g)) gmap.set(st.g, ++g); c.g = gmap.get(st.g); }
      next.add(c); return c;
    });
    return [...L.strokes.slice(0, last + 1), ...copies, ...L.strokes.slice(last + 1)];
  });
  return { layers: out, sel: next };
}
// dir: 1 forward one step, -1 backward one step, Infinity to the front, -Infinity to the back (within each layer).
// One step means past the next stroke that is actually showing on frame f.
export function reorderSelection(layers, sel, dir, f = null){
  const out = layers.map(L => {
    if (!L.strokes.some(st => sel.has(st))) return L.strokes;
    let a = L.strokes.slice(); const n = a.length;
    if (dir === Infinity) a = [...a.filter(st => !sel.has(st)), ...a.filter(st => sel.has(st))];
    else if (dir === -Infinity) a = [...a.filter(st => sel.has(st)), ...a.filter(st => !sel.has(st))];
    else {
      const d = dir > 0 ? 1 : -1, idx = [...a.keys()]; if (d > 0) idx.reverse();
      for (const i0 of idx){
        if (!sel.has(a[i0])) continue;
        let i = i0;
        while (i + d >= 0 && i + d < n && !sel.has(a[i + d])){ const passed = a[i + d]; a[i + d] = a[i]; a[i] = passed; i += d; if (shown(passed, f)) break; }
      }
    }
    return a.every((st, i) => st === L.strokes[i]) ? L.strokes : a;
  });
  return { layers: out, sel: new Set(sel) };
}
export function moveSelectionToLayer(layers, sel, target){
  const moved = [];
  const out = layers.map((L, i) => {
    if (i === target || !L.strokes.some(st => sel.has(st))) return L.strokes;
    for (const st of L.strokes) if (sel.has(st)) moved.push(st);
    return L.strokes.filter(st => !sel.has(st));
  });
  if (moved.length) out[target] = [...layers[target].strokes, ...moved];
  return { layers: out, sel: new Set(sel) };
}
export function groupSelection(layers, sel, on){
  const g = on ? maxId(layers, 'g') + 1 : 0, next = new Set();
  const out = rebuild(layers, st => {
    if (!sel.has(st)) return st;
    if (!on && !st.g){ next.add(st); return st; }
    const c = { ...st }; if (on) c.g = g; else delete c.g;
    next.add(c); return [c];
  });
  return { layers: out, sel: next };
}

// ----- appearance -----
// Changes how the selected strokes look without touching their points. patch: { field: value }, where undefined
// puts a field back to its default (see withLook). linked: also change the same elements on other frames.
// Each stroke keeps only what applies to its own kind, so one patch can be given to lines, fills and erasers alike.
export function restyleSelection(layers, sel, patch, { linked = false } = {}){
  const targets = new Set(sel);
  if (linked){
    const ks = new Set(); for (const st of sel) if (st.k) ks.add(st.k);
    if (ks.size) for (const L of layers) if (!L.locked) for (const st of L.strokes) if (st.k && ks.has(st.k)) targets.add(st);
  }
  const next = new Set(), same = (a, b) => a.color === b.color && a.size === b.size && LOOK_KEYS.every(k => a[k] === b[k]);
  const out = rebuild(layers, st => {
    if (!targets.has(st)) return st;
    const c = withLook(st, patch), r = same(c, st) ? st : c;
    if (sel.has(st)) next.add(r);
    return r === st ? st : [r];
  });
  return { layers: out, sel: next };
}
// The whole look of `from` (colour, width and every look setting), as a patch for restyleSelection.
export function lookPatch(from){
  const patch = { color: from.color, size: from.size }, look = lookOf(from);
  for (const k of LOOK_KEYS) patch[k] = look[k];
  return patch;
}
// A patch that puts every look setting back to its default. Colour and width stay.
export const resetPatch = () => Object.fromEntries(LOOK_KEYS.map(k => [k, undefined]));

// ----- clipboard -----
export const CLIP_TAG = 'chainpainter-clip';
export function clipOf(layers, sel){
  const strokes = []; for (const L of layers) for (const st of L.strokes) if (sel.has(st)) strokes.push(st);
  return { [CLIP_TAG]: 1, strokes };
}
// Clipboard contents are text that could come from anywhere, so every stroke is validated like a project file.
// Pasted strokes go on top of layer `target`. With a current frame f, strokes that belonged to one frame land on f.
export function pasteClip(layers, target, clip, { seed, f = null, frames = 12, dx = 0, dy = 0 }){
  const list = clip && clip[CLIP_TAG] === 1 && Array.isArray(clip.strokes) ? clip.strokes.slice(0, 5000) : [];
  const T = mTranslate(dx, dy), next = new Set(), add = [], gmap = new Map(); let g = maxId(layers, 'g');
  for (const raw of list){
    const clean = cleanStroke(raw, frames, 0); if (!clean) continue;
    const st = transformStroke(clean, T); st.j = seed(); delete st.k;
    if (st.f !== undefined && f != null) st.f = f;
    if (st.g){ if (!gmap.has(st.g)) gmap.set(st.g, ++g); st.g = gmap.get(st.g); }
    add.push(st); next.add(st);
  }
  const out = layers.map((L, i) => (i === target && add.length) ? [...L.strokes, ...add] : L.strokes);
  return { layers: out, sel: next };
}

// ----- snapping -----
// Offsets (dx, dy) that bring a moving box's left / centre / right (and top / middle / bottom) onto the canvas
// edges and centre lines when it is within `reach`. lines: the guide lines that matched, for drawing.
export function snapMove(box, dx, dy, w, h, reach){
  const fit = (lo, hi, d, size) => {
    let best = null;
    for (const from of [lo, (lo + hi) / 2, hi]) for (const to of [0, size / 2, size]){ const off = to - (from + d); if (Math.abs(off) <= reach && (!best || Math.abs(off) < Math.abs(best.off))) best = { off, to }; }
    return best;
  };
  const sx = fit(box[0], box[2], dx, w), sy = fit(box[1], box[3], dy, h), lines = [];
  if (sx){ dx += sx.off; lines.push({ x: sx.to }); } if (sy){ dy += sy.off; lines.push({ y: sy.to }); }
  return { dx, dy, lines };
}
// Rotation: free, or held to `step` when forced, or caught by multiples of 45° when within `reach` (all radians).
export function snapAngle(a, { force = false, step = Math.PI / 12, reach = Math.PI / 60 } = {}){
  if (force) return Math.round(a / step) * step;
  const q = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
  return Math.abs(a - q) <= reach ? q : a;
}
