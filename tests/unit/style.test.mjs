// Stroke looks (src/lib/style.js): style, motion and per-stroke settings are stored beside the points a stroke was
// drawn with, never in place of them, and everything painted from them is deterministic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STYLES, STYLE_IDS, MOTIONS, MOTION_IDS, LOOK_KEYS, cleanLook, withLook, lookOf, hasLook, scaleLook, lookKind, motionFits, motionPhase, strokeParts, strokeFrames, hueShift, styleParam } from '../../src/lib/style.js';
import { framePath, kindOf } from '../../src/lib/path.js';
import { cleanProject, serializeDoc, strokeAmp } from '../../src/lib/doc.js';
import { restyleSelection, lookPatch, resetPatch } from '../../src/lib/select.js';
import { transformStroke, mScale } from '../../src/lib/geom.js';

const CURVE = [[60, 60], [140, 110], [220, 70], [300, 160], [380, 120]];
const SHAPES = {
  curve: { pts: CURVE, closed: false, sharp: false }, line: { pts: [[40, 40], [300, 90]], closed: false, sharp: false },
  rect: { pts: [[50, 50], [250, 50], [250, 200], [50, 200]], closed: true, sharp: true }, dot: { pts: [[90, 90]], closed: false, sharp: false },
};
const mkStroke = (shape, look = {}) => ({ color: '#d63a1a', size: 6, j: 77, ...SHAPES[shape], ...look });
const PATH_OK = /^[MmLlQqTtCcZzHhVv0-9.\- ]*$/;

test('a stroke with no look is drawn by the original renderer, byte for byte', () => {
  for (const shape of Object.keys(SHAPES)) for (const amp of [0, 2]) for (let f = 0; f < 3; f++){
    const st = mkStroke(shape), parts = strokeParts(st, amp, 9, f, 3);
    assert.equal(parts.length, 1);
    assert.deepEqual(parts[0], { d: framePath(st, st.j, amp, 9, f), k: kindOf(st), w: 6, c: '#d63a1a' });
  }
});

test('there are 16 styles in two groups and 6 motions, each with a name and a hint', () => {
  assert.equal(STYLE_IDS.length, 16);
  assert.deepEqual(STYLE_IDS.filter(id => STYLES[id].group === 'basic'), ['solid', 'dash', 'dot', 'taper', 'callig', 'sketch', 'double', 'outline']);
  assert.deepEqual(STYLE_IDS.filter(id => STYLES[id].group === 'exp'), ['wavy', 'zigzag', 'scallop', 'bead', 'ribbon', 'scribble', 'echo', 'glitch']);
  assert.deepEqual(MOTION_IDS, ['pulse', 'flow', 'wave', 'hue', 'draw', 'breathe']);
  for (const id of STYLE_IDS){ assert.ok(STYLES[id].name && STYLES[id].hint, id); assert.ok(['line', 'outline', 'dots'].includes(STYLES[id].kind), id); }
  for (const id of MOTION_IDS) assert.ok(MOTIONS[id].name && MOTIONS[id].hint, id);
});

test('every style on every shape with every motion that fits gives valid path data on every frame', () => {
  let n = 0;
  for (const sty of STYLE_IDS) for (const shape of Object.keys(SHAPES)) for (const mo of ['', ...MOTION_IDS]){
    const st = mkStroke(shape, { ...(sty === 'solid' ? {} : { sty }), ...(mo ? { mo } : {}) });
    if (mo && !motionFits(mo, st)) continue;
    for (let f = 0; f < 4; f++) for (const p of strokeParts(st, 2, 5, f, 4)){
      assert.match(p.d, PATH_OK, sty + ' ' + shape + ' ' + mo); assert.ok(!/NaN|Infinity|undefined/.test(p.d + p.c + p.w));
      assert.ok(p.w > 0 && Number.isFinite(p.w)); assert.match(p.c, /^#[0-9a-f]{3,8}$/i);
      if (p.dash) assert.match(p.dash, /^\d+(\.\d+)?( \d+(\.\d+)?)*$/);
      if (p.o !== undefined) assert.ok(p.o > 0 && p.o <= 1);
      n++;
    }
  }
  assert.ok(n > 1000);
});

test('the same stroke always paints the same: any random-looking detail comes from its stored seed', () => {
  for (const sty of STYLE_IDS){
    const st = mkStroke('curve', sty === 'solid' ? {} : { sty });
    assert.deepEqual(strokeFrames(st, 2, 5, 4), strokeFrames({ ...st }, 2, 5, 4), sty);
  }
  for (const sty of ['sketch', 'scribble', 'glitch', 'bead']){
    const a = strokeParts(mkStroke('curve', { sty }), 0, 5, 0, 4), b = strokeParts({ ...mkStroke('curve', { sty }), j: 78 }, 0, 5, 0, 4);
    assert.notDeepEqual(a, b, sty + ' follows the stroke seed');
  }
});

test('motion loops seamlessly: the frame after the last is the first again, at any speed and start', () => {
  for (const ms of [1, 2, 3, -1, -2]) for (const mp of [0, 0.25, 0.6]) for (const F of [3, 8, 12]){
    const st = { ms, mp };
    assert.ok(Math.abs(motionPhase(st, F, F) - motionPhase(st, 0, F)) < 1e-9);
    const seen = new Set(); for (let f = 0; f < F; f++) seen.add(motionPhase(st, f, F).toFixed(6));
    if (ms % F) assert.ok(seen.size > 1, 'the phase moves');   // a speed equal to the frame count lands on the same phase every frame
  }
  // and what is painted really differs between frames, without any wiggle
  for (const mo of MOTION_IDS){
    const st = mkStroke('curve', { mo, ...(mo === 'flow' ? { sty: 'dash' } : {}) });
    const frames = strokeFrames(st, 0, 5, 6).map(p => JSON.stringify(p));
    assert.ok(new Set(frames).size > 1, mo + ' changes over the loop');
  }
});

test('a look never touches the points, the pressure or the seed a stroke was drawn with', () => {
  const st = Object.freeze({ ...mkStroke('curve'), pw: Object.freeze([0.4, 1, 1.4, 1, 0.5]) });
  let cur = st;
  for (const patch of [{ sty: 'ribbon' }, { o: 0.5 }, { mo: 'pulse', mi: 0.8 }, { sm: 3 }, { wa: 4, wf: 2 }, { color: '#1f6bff', size: 12 }, { sty: 'dash', sa: 20, sb: 9 }]){
    const next = withLook(cur, patch);
    assert.notEqual(next, cur); assert.equal(next.pts, st.pts); assert.equal(next.pw, st.pw); assert.equal(next.j, st.j);
    cur = next;
  }
  assert.equal(cur.color, '#1f6bff'); assert.equal(cur.size, 12); assert.equal(cur.sty, 'dash'); assert.equal(cur.sa, 20);
  const back = withLook(cur, { ...resetPatch(), color: st.color, size: st.size });
  assert.deepEqual(back, { ...st }); assert.equal(hasLook(back), false);
});

test('changing the style clears the previous style\'s settings, which mean something else', () => {
  const a = withLook(mkStroke('curve'), { sty: 'dash', sa: 30, sb: 12 }), b = withLook(a, { sty: 'wavy' });
  assert.equal(b.sa, undefined); assert.equal(b.sb, undefined); assert.equal(b.sty, 'wavy');
  assert.ok(styleParam(b, 'a') > 0, 'falls back to the automatic value');
  assert.equal(withLook(a, { o: 0.5 }).sa, 30, 'other changes keep them');
});

test('settings read from a file are validated: defaults and things that do not apply are dropped', () => {
  const st = mkStroke('curve');
  assert.deepEqual(cleanLook({ o: 1, sty: 'solid', sm: 1, cap: 'round', join: 'round', mo: 'nope', wf: 1 }, st), {});
  assert.deepEqual(cleanLook({ sty: 'nope', o: 7, sm: 99, wa: 50, wf: 9, mp: 3, ms: 99, cap: 'x<script>', join: 3 }, st), { wa: 8 });
  assert.deepEqual(cleanLook({ o: 0.52, sty: 'dash', sa: 20.2, cap: 'butt', join: 'miter', sm: 3, wa: 3.3, wf: 2, mo: 'flow', mi: 0.83, ms: -2, mp: 0.26 }, st),
    { o: 0.5, sty: 'dash', sa: 20, cap: 'butt', join: 'miter', sm: 3, wa: 3.5, wf: 2, mo: 'flow', ms: -2, mp: 0.25 });
  assert.equal(cleanLook({ mo: 'flow' }, st).mo, 'flow', 'flowing dashes turn a plain line into a dashed one');
  assert.equal(cleanLook({ mo: 'flow', sty: 'ribbon' }, st).mo, undefined, 'but a filled shape has no dashes to move');
  assert.deepEqual(cleanLook({ sty: 'dash', mo: 'draw', cap: 'butt' }, { ...st, erase: true }), { cap: 'butt' }, 'an eraser stays an eraser');
  assert.deepEqual(cleanLook({ sty: 'dash', sm: 3, o: 0.5, ta: 0.2 }, { ...st, fill: true, closed: true }), { o: 0.5 }, 'a fill has no line style');
  for (const k of Object.keys(cleanLook({ o: 0.5, sty: 'taper', ta: 0.5, tb: 0.2, mo: 'pulse', mi: 0.9, ms: 2, mp: 0.5, sm: 2, wa: 1, wf: 3 }, st))) assert.ok(LOOK_KEYS.includes(k));
});

test('a project keeps every look through save and load, and an old project gains none', () => {
  const look = { o: 0.5, sty: 'ribbon', sa: 4, ta: 0.3, tb: 0.6, sm: 2, wa: 3, wf: 2, mo: 'hue', mi: 0.8, ms: 2, mp: 0.25 };
  const doc = { app: 'chainpainter', v: 4, name: 't', desc: '', w: 512, h: 512, bg: '#fbfaf3', amp: 2, fps: 8, frames: 4, seed: 7, anim: false, cur: 0,
    layers: [{ name: 'a', visible: true, strokes: [{ color: '#d63a1a', size: 6, pts: CURVE, j: 1, ...look }, { color: '#161616', size: 4, pts: CURVE, j: 2 }] }] };
  const a = cleanProject(doc), b = cleanProject(JSON.parse(JSON.stringify(serializeDoc(a))));
  assert.deepEqual(lookOf(a.layers[0].strokes[0]), cleanLook(look, a.layers[0].strokes[0])); assert.equal(Object.keys(lookOf(a.layers[0].strokes[0])).length, Object.keys(look).length);
  assert.deepEqual(b.layers, a.layers); assert.equal(hasLook(b.layers[0].strokes[1]), false);
  assert.equal(strokeAmp(a.layers[0].strokes[0], a.layers[0], a), 3); assert.equal(strokeAmp(a.layers[0].strokes[1], a.layers[0], a), 2);
  const old = cleanProject({ ...doc, v: 3, layers: [{ name: 'a', visible: true, strokes: [{ color: '#161616', size: 4, pts: CURVE, j: 2 }] }] });
  assert.equal(old.v, 4); assert.equal(hasLook(old.layers[0].strokes[0]), false); assert.equal(old.hold, undefined); assert.equal(old.loop, undefined);
});

test('restyling a selection: only the selected strokes change, mixed kinds each take what applies', () => {
  const a = mkStroke('curve'), b = { ...mkStroke('rect'), fill: true }, c = { ...mkStroke('line'), erase: true }, d = mkStroke('line');
  const layers = [{ strokes: [a, b, c, d] }, { strokes: [mkStroke('dot')], locked: true }];
  const res = restyleSelection(layers, new Set([a, b, c]), { sty: 'dash', o: 0.5, color: '#00aa55', size: 10 });
  const [na, nb, nc, nd] = res.layers[0];
  assert.equal(na.sty, 'dash'); assert.equal(na.o, 0.5); assert.equal(na.size, 10); assert.equal(na.color, '#00aa55');
  assert.equal(nb.sty, undefined); assert.equal(nb.o, 0.5); assert.equal(nb.size, b.size, 'a fill has no width');
  assert.equal(nc.sty, undefined); assert.equal(nc.o, undefined);
  assert.equal(nd, d); assert.equal(res.layers[1], layers[1].strokes); assert.deepEqual([...res.sel], [na, nb, nc]);
  assert.equal(na.pts, a.pts);
  // copy a look from one stroke, paste on another, reset
  const pasted = restyleSelection([{ strokes: [na, d] }], new Set([d]), lookPatch(na)).layers[0][1];
  assert.equal(pasted.sty, 'dash'); assert.equal(pasted.color, '#00aa55'); assert.equal(pasted.pts, d.pts);
  const reset = restyleSelection([{ strokes: [pasted] }], new Set([pasted]), resetPatch()).layers[0][0];
  assert.equal(hasLook(reset), false); assert.equal(reset.color, '#00aa55', 'reset keeps colour and width');
});

test('the same element on other frames is restyled only when asked', () => {
  const f0 = { ...mkStroke('curve'), f: 0, k: 3 }, f1 = { ...mkStroke('curve'), f: 1, k: 3 }, other = { ...mkStroke('line'), f: 1, k: 4 };
  const layers = [{ strokes: [f0, f1, other] }];
  const one = restyleSelection(layers, new Set([f0]), { sty: 'echo' });
  assert.equal(one.layers[0][1], f1);
  const all = restyleSelection(layers, new Set([f0]), { sty: 'echo' }, { linked: true });
  assert.equal(all.layers[0][0].sty, 'echo'); assert.equal(all.layers[0][1].sty, 'echo'); assert.equal(all.layers[0][2], other);
});

test('scaling a stroke scales the lengths in its look with it', () => {
  const st = withLook(mkStroke('curve'), { sty: 'dash', sa: 20, sb: 10, mo: 'wave', mf: 60 });
  const big = transformStroke(st, mScale(2, 2, 0, 0));
  assert.equal(big.sa, 40); assert.equal(big.sb, 20); assert.equal(big.mf, 120); assert.equal(big.size, 12);
  assert.deepEqual(lookOf(scaleLook(st, 1)), lookOf(st));
  assert.equal(lookKind(withLook(st, { sty: 'ribbon' })), 'outline');
});

test('colour cycling turns the hue all the way round and leaves greys alone', () => {
  assert.equal(hueShift('#808080', 120), '#808080'); assert.equal(hueShift('#161616', 200), '#161616');
  assert.equal(hueShift('#ff0000', 0), '#f00'); assert.equal(hueShift('#ff0000', 360), '#f00');   // written in the shortest form
  assert.equal(hueShift('#ff0000', 120), '#0f0'); assert.equal(hueShift('#f00', 240), '#00f'); assert.equal(hueShift('#d63a1a', 90).length, 7);
});
