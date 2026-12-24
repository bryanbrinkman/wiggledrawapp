// The exported SVG. Self-contained SMIL animation: the drawing is written once per frame as a frame group and one
// <animate> per group toggles which is displayed. Frame 0 is the static fallback.
//
// Inside a frame, consecutive strokes with the same colour and width share a <g>. Strokes drawn with symmetry are
// written once and placed again with <use transform>, nested stage by stage (see symPlan), so a mirrored or
// kaleidoscope stroke costs its path data once plus a handful of references shared by the whole run of strokes.
// Eraser strokes cut only what was drawn before them on their layer: each run of eraser strokes becomes a <mask>
// around everything the layer held up to that point, which is exactly what the canvas does.
//
// Stroke styles and motion add nothing to that scheme. A style is geometry plus a few plain attributes on the
// path (opacity, dashes, line ends), and motion is the same stroke drawn differently on each frame, so the frame
// switch stays the only animation in the file. Frame holds and the loop modes only change that switch's timing.
import { inFrame, layerAlpha, alphaAttr, strokeAmp } from './doc.js';
import { kindOf } from './path.js';
import { symKey, svgTransform } from './geom.js';
import { glitchBands, glitchFrame } from './glitch.js';
import { symPlan } from './symmetry.js';
import { strokeFrames } from './style.js';
import { playSeq, seqTicks } from './timeline.js';

// Does the piece move? Only layers that are visible and have something painted count.
export function isAnimated(doc){
  if (doc.frames < 2) return false;
  return doc.layers.some(L => L.visible && L.strokes.some(st => !st.erase) && (L.glitch || L.strokes.some(st => st.f !== undefined || !!st.mo || strokeAmp(st, L, doc) > 0)));
}
// What to paint for a stroke on every frame, computed from the document (the editor passes a cached version instead).
export const partsFor = doc => (st, L) => strokeFrames(st, strokeAmp(st, L, doc), doc.seed, doc.frames);
// A layer's strokes on frame f, split into alternating paint / erase blocks in drawing order.
export function layerBlocks(strokes, f){
  const blocks = [];
  for (const st of strokes){
    if (!inFrame(st, f)) continue;
    const erase = !!st.erase, last = blocks[blocks.length - 1];
    if (last && last.erase === erase) last.items.push(st); else blocks.push({ erase, items: [st] });
  }
  return blocks;
}
// Consecutive strokes that share the same symmetry copies. Yields [strokes, matrices].
export function symRuns(items){
  const out = [];
  for (let a = 0; a < items.length;){
    const key = symKey(items[a]); let b = a + 1;
    while (b < items.length && symKey(items[b]) === key) b++;
    out.push([items.slice(a, b), key ? items[a].sym : []]); a = b;
  }
  return out;
}
const partAttrs = p => (p.o !== undefined && p.o < 1 ? ` opacity="${alphaAttr(p.o)}"` : '') + (p.dash ? ` stroke-dasharray="${p.dash}"` : '')
  + (p.off ? ` stroke-dashoffset="${p.off}"` : '') + (p.cap ? ` stroke-linecap="${p.cap}"` : '') + (p.join ? ` stroke-linejoin="${p.join}"` : '');
function colourRuns(items, colored, echoId){   // items: [{ st, parts }]
  let out = '', cur = null;
  for (const { parts } of items) for (const p of parts){
    const key = p.k ? p.k + p.c : (colored ? p.c : '') + '|' + p.w;
    if (key !== cur){
      if (cur !== null) out += '</g>';
      out += p.k === 'F' ? `<g fill="${p.c}" fill-rule="evenodd" stroke="${p.c}" stroke-width="2">`
        : p.k === 'P' ? `<g fill="${p.c}" stroke="${p.c}" stroke-width="2">`
        : `<g${colored ? ` stroke="${p.c}"` : ''} stroke-width="${p.w}">`;
      cur = key;
    }
    const el = `<path d="${p.d}"${partAttrs(p)}/>`;
    if (!p.echo){ out += el; continue; }
    // Echo: the stroke once, and fading copies of it behind, each a reference rather than the path again.
    const id = echoId();
    out += p.echo.map(e => `<use href="#${id}" x="${e[0]}" y="${e[1]}" opacity="${alphaAttr(e[2])}"/>`).join('') + `<g id="${id}">${el}</g>`;
  }
  return cur === null ? '' : out + '</g>';
}
// partsOf(stroke, layer) → for each frame, the parts to paint (see strokeParts in lib/style.js). A plain path string
// per frame is also accepted and painted as the stroke's own colour and width.
export function buildSVG(doc, partsOf = partsFor(doc)){
  const animated = isAnimated(doc), F = animated ? doc.frames : 1;
  const seq = playSeq(doc, F), ticks = seqTicks(seq), once = doc.loop === 'once';
  const even = seq.every(s => s.n === 1), plain = even && !once && seq.every((s, i) => s.f === i);
  const dur = (ticks / doc.fps).toFixed(3);
  const layers = doc.layers.map((L, li) => ({ L, li })).filter(x => x.L.visible && x.L.strokes.some(st => !st.erase));
  let defs = '', body = '', ids = 0, echoes = 0;
  const usedBands = new Set();   // "layer:band" clip paths the glitch slices reference
  const echoId = () => 'e' + (++echoes);
  const partsAt = (st, L, f) => { const p = partsOf(st, L)[f]; return typeof p === 'string' ? [{ d: p, k: kindOf(st), w: st.size, c: st.color }] : p; };
  const emit = (items, colored) => {   // items: [{ st, parts }] in paint order
    let out = '';
    for (const [run, mats] of symRuns(items.map(x => x.st))){
      const part = colourRuns(items.splice(0, run.length), colored, echoId);
      if (!mats.length){ out += part; continue; }
      let id = 's' + (++ids), single = part.indexOf('<g', 1) < 0;   // one colour group: the id goes straight on it
      let cur = single ? `<g id="${id}"` + part.slice(2) : `<g id="${id}">${part}</g>`;
      const { levels } = symPlan(mats);
      levels.forEach((lv, i) => {
        const uses = lv.map(m => `<use href="#${id}" transform="${svgTransform(m)}"/>`).join('');
        if (i === levels.length - 1) cur += uses; else { id = 's' + (++ids); cur = `<g id="${id}">${cur}${uses}</g>`; }
      });
      out += cur;
    }
    return out;
  };
  for (let f = 0; f < F; f++){
    let frame = '', pending = [];
    const flush = () => { frame += emit(pending, true); pending = []; };
    layers.forEach(({ L, li }) => {
      const blocks = layerBlocks(L.strokes, f), withD = b => b.items.map(st => ({ st, parts: partsAt(st, L, f) }));
      const hasPaint = blocks.some(b => !b.erase), glitch = L.glitch && hasPaint, alpha = layerAlpha(L);
      const erasing = blocks.some((b, i) => b.erase && i > 0);   // an eraser with something before it to cut
      if (!hasPaint) return;
      if (!erasing && !glitch && alpha === 1){ blocks.forEach(b => { if (!b.erase) pending.push(...withD(b)); }); return; }
      flush();
      let acc = '', outer = '', k = 0;
      blocks.forEach((b, i) => {
        if (!b.erase){ acc += emit(withD(b), true); return; }
        if (!acc) return;
        const id = `m${li + 1}f${f}` + (k ? String.fromCharCode(96 + k) : ''); k++;
        defs += `<mask id="${id}"><rect width="${doc.w}" height="${doc.h}" fill="#fff"/><g stroke="#000">${emit(withD(b), false)}</g></mask>`;
        if (i === blocks.length - 1) outer = id; else acc = `<g mask="url(#${id})">${acc}</g>`;
      });
      const gid = `g${li + 1}f${f}`;
      // Group opacity fades the layer as one image; the glitch copies reference this group, so they fade with it.
      const group = `<g${glitch ? ` id="${gid}"` : ''}${alpha < 1 ? ` opacity="${alphaAttr(alpha)}"` : ''}${outer ? ` mask="url(#${outer})"` : ''}>${acc}</g>`;
      if (!glitch){ frame += group; return; }
      // Glitch: red and cyan ghosts behind the layer, the layer itself, then displaced slices of it on top.
      const g = glitchFrame(doc, li, f);
      frame += `<use href="#${gid}" x="${-g.a}" filter="url(#gr)"/><use href="#${gid}" x="${g.a}" filter="url(#gc)"/>` + group
        + g.slices.map(sl => { usedBands.add(li + ':' + sl.b); return `<use href="#${gid}" x="${sl.dx}" clip-path="url(#c${li + 1}b${sl.b})"/>`; }).join('');
    });
    flush();
    if (animated){
      // One switch per frame: which steps of the playing order show it. Steps of different lengths add keyTimes.
      const vis = (plain ? Array.from({ length: F }, (_, k) => k === f) : seq.map(s => s.f === f)).map(on => on ? 'inline' : 'none').join(';');
      let at = 0; const times = even ? '' : ` keyTimes="${seq.map(s => { const t = at / ticks; at += s.n; return String(+t.toFixed(4)); }).join(';')}"`;
      body += `<g${seq[0].f !== f ? ' display="none"' : ''}><animate attributeName="display" values="${vis}"${times} dur="${dur}s" calcMode="discrete" repeatCount="${once ? '1" fill="freeze' : 'indefinite'}"/>${frame}</g>`;
    } else body += frame;
  }
  if (usedBands.size){
    const region = `filterUnits="userSpaceOnUse" x="0" y="0" width="${doc.w}" height="${doc.h}"`;
    defs += `<filter id="gr" ${region}><feColorMatrix values="0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 .8 0"/></filter><filter id="gc" ${region}><feColorMatrix values="0 0 0 0 0 0 0 0 0 1 0 0 0 0 1 0 0 0 .8 0"/></filter>`;
    [...usedBands].sort().forEach(key => { const [li, b] = key.split(':').map(Number), band = glitchBands(doc, li)[b];
      defs += `<clipPath id="c${li + 1}b${b}"><rect x="${-doc.w}" y="${band.y}" width="${3 * doc.w}" height="${band.h}"/></clipPath>`; });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${doc.w} ${doc.h}" width="${doc.w}" height="${doc.h}" fill="none" stroke-linecap="round" stroke-linejoin="round">`
    + (defs ? `<defs>${defs}</defs>` : '')
    + `<rect width="${doc.w}" height="${doc.h}" fill="${doc.bg}"/>${body}</svg>`;
}
