// Strict reader for SVGs in the shape ChainPainter exports. Used by the gallery before any minted artwork is shown.
//
// It does two jobs with one pass. It decides whether an SVG read from a token has the structure ChainPainter writes
// (only these elements, only these attributes, values of exactly these forms), and it produces the copy the gallery
// serves: rebuilt from the parsed pieces, never passed through. Anything outside the list is a refusal, not a strip:
// no scripts, no event handlers, no styles, no text, no foreign objects, no links, no external references, no entities.
// A genuine export comes back byte for byte.
const NUM = /^-?(?:\d{1,7}(?:\.\d{0,6})?|\.\d{1,6})$/, COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const ID = /^[a-z][a-z0-9]{0,15}$/, REF = /^url\(#([a-z][a-z0-9]{0,15})\)$/, HREF = /^#([a-z][a-z0-9]{0,15})$/;
const PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]*$/, NUMS = /^-?[\d.]+(?:[\s,]+-?[\d.]+)*$/;
const DASH = /^\d{1,4}(?:\.\d{1,3})?(?: \d{1,4}(?:\.\d{1,3})?){0,7}$/;
const TRANSFORM = /^(?:(?:matrix|translate|rotate|scale)\(-?[\d.]+(?:[\s,]+-?[\d.]+){0,5}\)\s?){1,4}$/;
const num = v => NUM.test(v), paint = v => v === 'none' || COLOR.test(v), oneOf = (...xs) => v => xs.includes(v);
const unit = v => NUM.test(v) && Number(v) >= 0 && Number(v) <= 1, ref = v => REF.test(v);
const PAINT = { fill: paint, stroke: paint, 'stroke-width': v => NUM.test(v) && Number(v) >= 0 && Number(v) <= 400, opacity: unit, 'fill-rule': oneOf('evenodd', 'nonzero'),
  'stroke-linecap': oneOf('round', 'butt', 'square'), 'stroke-linejoin': oneOf('round', 'miter', 'bevel') };
const BOX = { x: num, y: num, width: num, height: num };
const ELEMENTS = {
  svg: { attrs: { xmlns: v => v === 'http://www.w3.org/2000/svg', viewBox: v => /^0 0 \d{1,4} \d{1,4}$/.test(v), width: v => /^\d{1,4}$/.test(v), height: v => /^\d{1,4}$/.test(v), ...PAINT }, kids: ['defs', 'rect', 'g', 'path', 'use'] },
  defs: { attrs: {}, kids: ['mask', 'filter', 'clipPath', 'g', 'path'] },
  g: { attrs: { id: v => ID.test(v), ...PAINT, mask: ref, 'clip-path': ref, filter: ref, display: oneOf('none', 'inline'), transform: v => TRANSFORM.test(v) }, kids: ['g', 'path', 'use', 'rect', 'animate'] },
  path: { attrs: { d: v => PATH.test(v), ...PAINT, 'stroke-dasharray': v => DASH.test(v), 'stroke-dashoffset': num }, kids: [] },
  rect: { attrs: { ...BOX, fill: paint }, kids: [] },
  use: { attrs: { href: v => HREF.test(v), x: num, y: num, opacity: unit, transform: v => TRANSFORM.test(v), filter: ref, 'clip-path': ref, mask: ref }, kids: [] },
  mask: { attrs: { id: v => ID.test(v) }, kids: ['rect', 'g', 'path', 'use'] },
  clipPath: { attrs: { id: v => ID.test(v) }, kids: ['rect', 'path'] },
  filter: { attrs: { id: v => ID.test(v), filterUnits: oneOf('userSpaceOnUse'), ...BOX }, kids: ['feColorMatrix'] },
  feColorMatrix: { attrs: { values: v => NUMS.test(v) && v.length < 200 }, kids: [] },
  animate: { attrs: { attributeName: oneOf('display'), values: v => /^(?:inline|none)(?:;(?:inline|none)){0,63}$/.test(v), dur: v => /^\d{1,3}(?:\.\d{1,3})?s$/.test(v), calcMode: oneOf('discrete'), repeatCount: oneOf('indefinite', '1'),
    // frames held for different lengths of time: when each step starts, as a share of the loop; and resting on the last frame of a piece that plays once
    keyTimes: v => /^0(?:;0?\.\d{1,4}){0,63}$/.test(v), fill: oneOf('freeze') }, kids: [] },
};
export const SVG_MAX_BYTES = 131072, SVG_MAX_ELEMENTS = 60000, SVG_MAX_DEPTH = 48, SVG_MAX_EXPANDED = 600000;
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9]*)((?:\s[A-Za-z][A-Za-z0-9:-]*="[^"<>&\\]*")*)\s?(\/?)>/y, ATTR = /\s([A-Za-z][A-Za-z0-9:-]*)="([^"]*)"/g;
const no = reason => ({ ok: false, reason });

// → { ok: true, svg, w, h, animated, elements } or { ok: false, reason }
export function sanitizeSVG(input){
  if (typeof input !== 'string') return no('not text');
  if (input.length > SVG_MAX_BYTES) return no('too large');
  if (!input.startsWith('<svg ')) return no('does not start with an svg element');
  let pos = 0, count = 0, out = '', root = null, animated = false;
  const stack = [], ids = new Map(), refs = [];   // ids: id → node; refs: [fromNode, id]
  while (pos < input.length){
    TAG.lastIndex = pos; const m = TAG.exec(input);
    if (!m) return no('unexpected content at ' + pos);   // text, comments, entities, CDATA, processing instructions, odd quoting
    pos = TAG.lastIndex;
    const [, closing, tag, rawAttrs, selfClose] = m, spec = ELEMENTS[tag];
    if (!spec) return no('element not allowed: ' + tag.slice(0, 20));
    if (closing){
      if (rawAttrs || selfClose) return no('malformed closing tag');
      const top = stack.pop(); if (!top || top.tag !== tag) return no('mismatched closing tag');
      out += '</' + tag + '>';
      if (!stack.length){ if (pos !== input.length) return no('content after the end'); break; }
      continue;
    }
    if (root && !stack.length) return no('content after the end');
    const parent = stack[stack.length - 1];
    if (parent ? !ELEMENTS[parent.tag].kids.includes(tag) : tag !== 'svg') return no(tag + ' not allowed inside ' + (parent ? parent.tag : 'the document'));
    if (++count > SVG_MAX_ELEMENTS) return no('too many elements');
    const node = { tag, kids: [], target: null }, seen = new Set(); let text = '<' + tag;
    ATTR.lastIndex = 0;
    for (let a; (a = ATTR.exec(rawAttrs));){
      const [, name, value] = a, check = spec.attrs[name];
      if (!check || seen.has(name)) return no('attribute not allowed: ' + tag + ' ' + name.slice(0, 20));
      if (!check(value)) return no('bad value for ' + tag + ' ' + name);
      seen.add(name); text += ' ' + name + '="' + value + '"';
      if (name === 'id'){ if (ids.has(value)) return no('duplicate id'); ids.set(value, node); }
      else if (name === 'href') refs.push([node, HREF.exec(value)[1], true]);
      else if (REF.test(value)) refs.push([node, REF.exec(value)[1], false]);
    }
    if (tag === 'svg' && !(seen.has('xmlns') && seen.has('viewBox') && seen.has('width') && seen.has('height'))) return no('svg element is missing its size');
    if (tag === 'path' && !seen.has('d')) return no('path without data');
    if (tag === 'use' && !seen.has('href')) return no('use without a target');
    if ((tag === 'mask' || tag === 'clipPath' || tag === 'filter') && !seen.has('id')) return no(tag + ' without an id');
    if (tag === 'animate'){
      if (!['attributeName', 'values', 'dur', 'calcMode', 'repeatCount'].every(k => seen.has(k))) return no('incomplete animate');
      const steps = rawAttrs.match(/ values="([^"]*)"/)[1].split(';').length, times = rawAttrs.match(/ keyTimes="([^"]*)"/);
      if (times){ const t = times[1].split(';').map(Number); if (t.length !== steps || t.some((x, i) => i && !(x > t[i - 1]))) return no('bad value for animate keyTimes'); }
      if (seen.has('fill') !== / repeatCount="1"/.test(rawAttrs)) return no('bad value for animate fill');   // freeze belongs to a piece that plays once, and only to it
      animated = true;
    }
    if (parent) parent.kids.push(node); else root = node;
    if (selfClose) out += text + '/>';
    else { if (stack.length >= SVG_MAX_DEPTH) return no('nested too deeply'); stack.push(node); out += text + '>'; }
  }
  if (!root || stack.length) return no('unclosed element');
  // Every reference must point at something defined in this file, of the right kind, and the picture must stay small
  // once the <use> copies are counted (a file can nest copies of copies to make a browser draw millions of shapes).
  for (const [node, id, isHref] of refs){
    const t = ids.get(id); if (!t) return no('reference to a missing id');
    if (isHref){ if (t.tag !== 'g') return no('use must point at a group'); node.target = t; }
  }
  const cost = new Map(), visiting = new Set();
  const weigh = n => {
    if (cost.has(n)) return cost.get(n);
    if (visiting.has(n)) return Infinity;   // a copy that contains itself
    visiting.add(n); let c = 1; for (const k of n.kids) c += weigh(k); if (n.target) c += weigh(n.target); visiting.delete(n);
    cost.set(n, c); return c;
  };
  const expanded = weigh(root);
  if (!(expanded <= SVG_MAX_EXPANDED)) return no(expanded === Infinity ? 'a copy refers to itself' : 'too many copies');
  const [, w, h] = /^<svg [^>]*viewBox="0 0 (\d+) (\d+)"/.exec(out) || [];
  if (!(w > 0 && h > 0)) return no('empty canvas');
  return { ok: true, svg: out, w: Number(w), h: Number(h), animated, elements: count };
}
