// Frames and time: the order the frames play in, how long each one stays up, and edits to the list of frames.
// Pure functions shared by the editor's playback, the GIF and the exported SVG, so all three keep the same timing.
import { maxId } from './select.js';

// How many ticks (one tick is 1/fps seconds) frame f stays up.
export const holdOf = (doc, f) => (doc.hold && doc.hold[f] > 1) ? doc.hold[f] : 1;
// The frames in the order they play, each with its ticks. range [first, last] limits it to part of the animation
// (the editor's "play selection"); the export always plays every frame.
export function playSeq(doc, F = doc.frames, range){
  let idx = Array.from({ length: F }, (_, i) => i);
  if (range) idx = idx.filter(i => i >= range[0] && i <= range[1]);
  if (doc.loop === 'reverse') idx.reverse();
  else if (doc.loop === 'pingpong' && idx.length > 2) idx = idx.concat(idx.slice(1, -1).reverse());
  return idx.map(f => ({ f, n: holdOf(doc, f) }));
}
export const seqTicks = seq => seq.reduce((a, s) => a + s.n, 0);
// The frame showing at a tick. once: the animation stops on its last frame instead of starting again.
export function frameAtTick(seq, tick, once){
  const total = seqTicks(seq); let t = once ? Math.max(0, Math.min(tick, total - 1)) : ((tick % total) + total) % total;
  for (const s of seq){ if (t < s.n) return s.f; t -= s.n; }
  return seq[seq.length - 1].f;
}
// The first tick at which frame f shows (0 if it never does).
export function tickOfFrame(seq, f){ let t = 0; for (const s of seq){ if (s.f === f) return t; t += s.n; } return 0; }

// Rebuilds the list of frames. order[i] names the old frame that becomes frame i, or is null for a new empty frame.
// An old frame named twice is duplicated: the copies share a link id, so the Select tool can change the same
// element on every frame at once. An old frame that is not named is deleted along with its strokes. Strokes that
// show on every frame are left alone. Returns { layers: [strokes array per layer], hold, frames } and never edits
// a stroke or an array in place; a layer that did not change comes back as the very same array.
export function reframe(layers, hold, order){
  const where = new Map(); order.forEach((old, i) => { if (old != null){ if (!where.has(old)) where.set(old, []); where.get(old).push(i); } });
  let k = maxId(layers, 'k');
  const out = layers.map(L => {
    let changed = false; const res = [];
    for (const st of L.strokes){
      if (st.f === undefined){ res.push(st); continue; }
      const to = where.get(st.f);
      if (!to){ changed = true; continue; }
      if (to.length === 1){ if (to[0] === st.f) res.push(st); else { changed = true; res.push({ ...st, f: to[0] }); } continue; }
      changed = true; const src = st.k ? st : { ...st, k: ++k };
      for (const i of to) res.push(i === st.f && src === st ? st : { ...src, f: i });
    }
    return changed ? res : L.strokes;
  });
  const h = order.map(old => old == null ? 1 : holdOf({ hold }, old));
  return { layers: out, hold: h.some(n => n > 1) ? h : undefined, frames: order.length };
}
// What is on the given frames, for the frame clipboard: [{ hold, items: [[layer index, stroke], …] }]
export function copyFrames(layers, hold, frames){
  return frames.map(f => ({ hold: holdOf({ hold }, f), items: layers.flatMap((L, li) => L.strokes.filter(st => st.f === f).map(st => [li, st])) }));
}
