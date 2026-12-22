// Deterministic sample projects in the v2 file format (the format shared links and saved files used before v3).
// They exist to pin the SVG export: tests/fixtures/golden-*.svg were produced from these by the app as it stood
// before the source was split into modules, so any change to exported bytes is deliberate and reviewed.
function lcg(seed){ let a = seed >>> 0; return () => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return a / 4294967296; }; }
function scribble(r, n){ const pts = []; let x = 60 + r() * 390, y = 60 + r() * 390; for (let i = 0; i < n; i++){ x = Math.max(8, Math.min(504, x + (r() - 0.5) * 120)); y = Math.max(8, Math.min(504, y + (r() - 0.5) * 120)); pts.push([Math.round(x), Math.round(y)]); } return pts; }
const COLORS = ['#161616', '#ff2a2a', '#1f6bff', '#2fd12f', '#ffe600'];
const base = (name, extra) => ({ app: 'chainpainter', v: 2, name, desc: '', abxChain: 'ethereum', anim: false, cur: 0, w: 512, h: 512, bg: '#fbfaf3', amp: 2, fps: 8, frames: 3, seed: 424242, ...extra });
const pen = (r, i, extra) => ({ color: COLORS[i % COLORS.length], size: [4, 6, 6, 10][i % 4], pts: scribble(r, 6 + Math.floor(r() * 14)), closed: false, sharp: false, ...extra });
const rect = (x0, y0, x1, y1, extra) => ({ color: '#161616', size: 6, pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true, sharp: true, ...extra });
const ellipse = (cx, cy, rx, ry, extra) => ({ color: '#7a2bff', size: 4, pts: Array.from({ length: 16 }, (_, i) => [Math.round(cx + Math.cos(i / 16 * Math.PI * 2) * rx), Math.round(cy + Math.sin(i / 16 * Math.PI * 2) * ry)]), closed: true, sharp: false, ...extra });
const fill = (pts, color, holes) => ({ color, size: 2, fill: true, pts, closed: true, sharp: true, ...(holes ? { holes } : {}) });

export function projects(){
  const out = {};
  { const r = lcg(1); out.basic = base('basic', { layers: [
      { name: 'Layer 1', visible: true, strokes: [...Array.from({ length: 9 }, (_, i) => pen(r, i)), rect(60, 60, 200, 160), ellipse(360, 380, 80, 50)] },
      { name: 'Layer 2', visible: true, strokes: Array.from({ length: 6 }, (_, i) => pen(r, i + 2)) },
      { name: 'Hidden', visible: false, strokes: [pen(r, 0)] } ] }); }
  { const r = lcg(2); out.erase_fill = base('erase-fill', { layers: [
      { name: 'Layer 1', visible: true, strokes: [fill([[100, 100], [400, 100], [400, 400], [100, 400]], '#ffc9a3', [[[200, 200], [300, 200], [300, 300], [200, 300]]]), fill([[30, 420], [120, 420], [75, 500]], '#60c2d8'),
        ...Array.from({ length: 7 }, (_, i) => pen(r, i)), { color: '#161616', size: 18, erase: true, pts: scribble(r, 8), closed: false, sharp: false }, { color: '#161616', size: 10, erase: true, pts: scribble(r, 5), closed: false, sharp: false }] },
      { name: 'Layer 2', visible: true, strokes: Array.from({ length: 4 }, (_, i) => pen(r, i + 1)) } ] }); }
  { const r = lcg(3); out.frames = base('frames', { anim: true, cur: 1, frames: 4, fps: 12, layers: [
      { name: 'Layer 1', visible: true, strokes: [pen(r, 0), ...[0, 1, 2, 3].flatMap(f => [pen(r, f + 1, { f }), pen(r, f + 2, { f })]), rect(40, 40, 472, 472)] },
      { name: 'Layer 2', visible: true, strokes: [0, 2].map(f => pen(r, f, { f })) } ] }); }
  { const r = lcg(4); out.effects = base('effects', { amp: 3, layers: [
      { name: 'Glitch', visible: true, glitch: true, strokes: Array.from({ length: 6 }, (_, i) => pen(r, i)) },
      { name: 'Soft', visible: true, opacity: 0.5, amp: 0, strokes: [...Array.from({ length: 4 }, (_, i) => pen(r, i + 1)), ellipse(256, 256, 120, 120)] },
      { name: 'Both', visible: true, glitch: true, opacity: 0.4, strokes: [pen(r, 3), { color: '#161616', size: 14, erase: true, pts: scribble(r, 6), closed: false, sharp: false }] } ] }); }
  { out.still = base('still', { amp: 0, layers: [{ name: 'Layer 1', visible: true, strokes: [rect(100, 100, 300, 300), ellipse(256, 256, 60, 90)] }] }); }
  return out;
}
