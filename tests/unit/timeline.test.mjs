// Frames and time (src/lib/timeline.js): playing order, frame holds, edits to the list of frames, and how the
// export, the optimiser, history and the gallery's gate treat them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playSeq, seqTicks, frameAtTick, tickOfFrame, holdOf, reframe, copyFrames } from '../../src/lib/timeline.js';
import { cleanProject, serializeDoc, MAX_HOLD } from '../../src/lib/doc.js';
import { buildSVG, isAnimated } from '../../src/lib/svg.js';
import { optimizeDoc, thinDoc } from '../../src/lib/optimize.js';
import { restoreState, History } from '../../src/lib/history.js';
import { encodeGIF } from '../../src/lib/gif.js';
import { STYLE_IDS, MOTION_IDS, motionFits, lookOf } from '../../src/lib/style.js';
import { sanitizeSVG } from '../../api/_lib/sanitize.js';

const CURVE = [[60, 60], [140, 110], [220, 70], [300, 160], [380, 120]];
const st = (f, extra = {}) => ({ color: '#161616', size: 6, pts: CURVE.map(([x, y]) => [x, y + (f || 0) * 20]), j: 10 + (f || 0), ...(f == null ? {} : { f }), ...extra });
const docOf = (extra = {}, strokes) => cleanProject({ app: 'chainpainter', v: 4, name: 't', desc: '', w: 512, h: 512, bg: '#fbfaf3', amp: 2, fps: 8, frames: 4, seed: 7, anim: true, cur: 0,
  layers: [{ name: 'a', visible: true, strokes: strokes || [st(0), st(1), st(2), st(3), st(null, { color: '#d63a1a' })] }], ...extra });
const groups = svg => svg.match(/<g(?: display="none")?><animate [^>]*\/>/g) || [];
const attr = (tag, name) => (tag.match(new RegExp(' ' + name + '="([^"]*)"')) || [])[1];

test('playing order: loop, ping-pong, reverse and once, with frames held longer', () => {
  const d = { frames: 4 };
  assert.deepEqual(playSeq(d).map(s => s.f), [0, 1, 2, 3]);
  assert.deepEqual(playSeq({ ...d, loop: 'reverse' }).map(s => s.f), [3, 2, 1, 0]);
  assert.deepEqual(playSeq({ ...d, loop: 'pingpong' }).map(s => s.f), [0, 1, 2, 3, 2, 1]);
  assert.deepEqual(playSeq({ ...d, loop: 'once' }).map(s => s.f), [0, 1, 2, 3]);
  assert.deepEqual(playSeq({ frames: 2, loop: 'pingpong' }).map(s => s.f), [0, 1], 'two frames already go back and forth');
  const held = { frames: 4, hold: [1, 3, 1, 2] }, seq = playSeq(held);
  assert.deepEqual(seq.map(s => s.n), [1, 3, 1, 2]); assert.equal(seqTicks(seq), 7); assert.equal(holdOf(held, 1), 3); assert.equal(holdOf({}, 1), 1);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map(t => frameAtTick(seq, t)), [0, 1, 1, 1, 2, 3, 3, 0, 1]);
  assert.deepEqual([6, 7, 99].map(t => frameAtTick(seq, t, true)), [3, 3, 3], 'play once rests on the last frame');
  assert.deepEqual([0, 1, 2, 3].map(f => tickOfFrame(seq, f)), [0, 1, 4, 5]);
  assert.deepEqual(playSeq(held, 4, [1, 2]).map(s => [s.f, s.n]), [[1, 3], [2, 1]], 'a range plays part of it');
  assert.deepEqual(playSeq({ ...held, loop: 'pingpong' }, 4, [0, 2]).map(s => s.f), [0, 1, 2, 1]);
});

test('reordering, duplicating, inserting and deleting frames never edits a stroke in place', () => {
  const a0 = Object.freeze(st(0)), a1 = Object.freeze(st(1)), a2 = Object.freeze(st(2)), bg = Object.freeze(st(null));
  const layers = [{ strokes: Object.freeze([a0, a1, a2, bg]) }, { strokes: Object.freeze([bg]) }];
  const same = reframe(layers, undefined, [0, 1, 2]);
  assert.equal(same.layers[0], layers[0].strokes); assert.equal(same.frames, 3); assert.equal(same.hold, undefined);
  const moved = reframe(layers, [2, 1, 1], [2, 0, 1]);   // the last frame comes first
  assert.deepEqual(moved.layers[0].map(s => [s.j, s.f]), [[10, 1], [11, 2], [12, 0], [10, undefined]]);
  assert.deepEqual(moved.hold, [1, 2, 1]); assert.equal(moved.layers[1], layers[1].strokes, 'an untouched layer is the very same array');
  assert.equal(moved.layers[0][0].pts, a0.pts); assert.equal(moved.layers[0][3], bg);
  const dup = reframe(layers, [1, 3, 1], [0, 1, 1, 2]);
  assert.deepEqual(dup.layers[0].map(s => s.f), [0, 1, 2, 3, undefined]); assert.equal(dup.frames, 4); assert.deepEqual(dup.hold, [1, 3, 3, 1]);
  const [, x, y] = dup.layers[0]; assert.ok(x.k > 0 && x.k === y.k, 'copies are linked'); assert.equal(x.pts, y.pts, 'and share their points: nothing is drawn twice in memory');
  const ins = reframe(layers, undefined, [0, null, 1, 2]);
  assert.deepEqual(ins.layers[0].map(s => s.f), [0, 2, 3, undefined]); assert.equal(ins.frames, 4);
  const del = reframe(layers, [1, 2, 3], [0, 2]);
  assert.deepEqual(del.layers[0].map(s => [s.j, s.f]), [[10, 0], [12, 1], [10, undefined]]); assert.deepEqual(del.hold, [1, 3]);
  const clip = copyFrames(layers, [1, 2, 3], [1, 2]);
  assert.deepEqual(clip.map(c => [c.hold, c.items.length, c.items[0][0], c.items[0][1].j]), [[2, 1, 0, 11], [3, 1, 0, 12]]);
});

test('holds and the loop mode are saved with the project and cleaned on the way in', () => {
  const d = docOf({ hold: [1, 3, 1, 2], loop: 'pingpong' });
  assert.deepEqual(d.hold, [1, 3, 1, 2]); assert.equal(d.loop, 'pingpong');
  const again = cleanProject(JSON.parse(JSON.stringify(serializeDoc(d))));
  assert.deepEqual(again.hold, [1, 3, 1, 2]); assert.equal(again.loop, 'pingpong');
  const plain = serializeDoc(docOf());
  assert.equal('hold' in plain, false); assert.equal('loop' in plain, false, 'defaults are not written, so older files stay the same');
  assert.equal(docOf({ hold: [1, 1, 1, 1], loop: 'loop' }).hold, undefined);
  assert.deepEqual(docOf({ hold: [99, -3, 'x', 2.6, 5, 5, 5], loop: 'sideways' }).hold, [MAX_HOLD, 1, 1, 1], 'whole numbers from 1 to ' + MAX_HOLD + ', one per frame');
  assert.equal(docOf({ loop: 'sideways' }).loop, undefined);
});

test('an even loop exports exactly as before; holds add key times and no geometry', () => {
  const plain = buildSVG(docOf()), held = buildSVG(docOf({ hold: [1, 3, 1, 2] }));
  assert.equal(groups(plain).length, 4); assert.ok(!plain.includes('keyTimes'));
  assert.equal(attr(groups(plain)[1], 'values'), 'none;inline;none;none'); assert.equal(attr(groups(plain)[0], 'dur'), '0.500s');
  assert.equal(groups(held).length, 4, 'a frame held for three ticks is still written once');
  assert.equal(attr(groups(held)[0], 'keyTimes'), '0;0.1429;0.5714;0.7143'); assert.equal(attr(groups(held)[0], 'dur'), '0.875s');
  const strip = s => s.replace(/<animate [^>]*\/>/g, '');
  assert.equal(strip(held), strip(plain), 'the drawing itself is byte for byte the same');
  assert.ok(held.length - plain.length < 4 * 40, 'holding frames costs a few bytes per frame, not a copy of the artwork');
});

test('ping-pong, reverse and play-once change only the switches, and every frame is still written once', () => {
  const plain = buildSVG(docOf()), strip = s => s.replace(/<animate [^>]*\/>/g, '').replace(/<g display="none">/g, '<g>');
  const pp = buildSVG(docOf({ loop: 'pingpong' })), rev = buildSVG(docOf({ loop: 'reverse' })), once = buildSVG(docOf({ loop: 'once' }));
  for (const svg of [pp, rev, once]){ assert.equal(groups(svg).length, 4); assert.equal(strip(svg), strip(plain)); }
  assert.equal(attr(groups(pp)[1], 'values'), 'none;inline;none;none;none;inline'); assert.equal(attr(groups(pp)[0], 'dur'), '0.750s');
  assert.equal(attr(groups(rev)[3], 'values'), 'inline;none;none;none'); assert.ok(groups(rev)[0].startsWith('<g display="none">'), 'the frame that plays first is the one showing before the animation starts');
  assert.ok(!groups(rev)[3].includes('display="none"'));
  assert.equal(attr(groups(once)[0], 'repeatCount'), '1'); assert.equal(attr(groups(once)[0], 'fill'), 'freeze');
  assert.equal(attr(groups(plain)[0], 'repeatCount'), 'indefinite'); assert.ok(!plain.includes('freeze'));
});

test('the gallery accepts every style, motion and timing the editor can export, unchanged', () => {
  let n = 0;
  for (const sty of STYLE_IDS) for (const mo of ['', ...MOTION_IDS]){
    const look = { ...(sty === 'solid' ? {} : { sty }), ...(mo ? { mo } : {}), o: 0.6, cap: 'butt', join: 'miter' };
    if (mo && !motionFits(mo, { ...st(0), ...look })) continue;
    const d = docOf({ hold: n % 2 ? [1, 2, 1, 3] : undefined, loop: ['loop', 'pingpong', 'reverse', 'once'][n % 4] }, [st(0, look), st(1, look), st(null, look), { ...st(2), closed: true, pts: [[50, 300], [200, 300], [200, 420], [50, 420]], sharp: true, ...look }]);
    const svg = buildSVG(d), r = sanitizeSVG(svg);
    assert.equal(r.ok, true, sty + '+' + mo + ': ' + r.reason); assert.equal(r.svg, svg); assert.equal(r.animated, true); n++;
  }
  assert.ok(n > 80);
});

test('the gallery still refuses timing and dash attributes that are not in the form the editor writes', () => {
  const base = buildSVG(docOf({ hold: [1, 3, 1, 2], loop: 'once' }, [st(0, { sty: 'dash' }), st(1, { sty: 'echo' })]));
  assert.equal(sanitizeSVG(base).ok, true);
  const bad = [
    base.replace(/keyTimes="0;/, 'keyTimes="0;0.9;'), base.replace(/keyTimes="0;0\.1429/, 'keyTimes="0;0.9'), base.replace(/keyTimes="0;/, 'keyTimes="1;'),
    base.replace(' fill="freeze"', ''), base.replace('repeatCount="1"', 'repeatCount="indefinite"'), base.replace('repeatCount="1"', 'repeatCount="2"'), base.replace('fill="freeze"', 'fill="remove"'),
    base.replace(/stroke-dasharray="[^"]*"/, 'stroke-dasharray="url(#x)"'), base.replace(/stroke-dasharray="[^"]*"/, 'stroke-dasharray="1e9 1"'), base.replace(/stroke-dasharray="/, 'stroke-dashoffset="calc(1)" stroke-dasharray="'),
    base.replace(/<use href="#e1"/, '<use href="#e1" opacity="2"'), base.replace(/<use href="#e1"/, '<use href="#e1" onload="x"'), base.replace(/<animate /, '<animate begin="0s" '), base.replace(/attributeName="display"/, 'attributeName="d"'),
  ];
  bad.forEach((svg, i) => { assert.notEqual(svg, base, 'case ' + i + ' changes the file'); assert.equal(sanitizeSVG(svg).ok, false, 'case ' + i); });
});

test('optimising never removes a style, a motion or the timing: only points are thinned', () => {
  const wiggly = Array.from({ length: 160 }, (_, i) => [20 + i * 3, 200 + Math.round(Math.sin(i / 3) * 40 + Math.cos(i * 1.7) * 3)]);
  const look = { sty: 'ribbon', mo: 'pulse', o: 0.5, wa: 3 };
  const strokes = []; for (let f = 0; f < 4; f++) for (let i = 0; i < 6; i++) strokes.push({ color: '#161616', size: 6, pts: wiggly.map(([x, y]) => [x, y + i * 30 + f]), j: f * 10 + i, f, ...look });
  const d = docOf({ hold: [1, 2, 1, 4], loop: 'pingpong' }, strokes), sizeOf = x => buildSVG(x).length, before = sizeOf(d);
  const res = optimizeDoc(d, Math.round(before * 0.6), sizeOf);
  assert.ok(res.bytes < before, 'it got smaller'); assert.equal(res.frames, 4); assert.equal(res.doc.frames, 4);
  assert.deepEqual(res.doc.hold, [1, 2, 1, 4]); assert.equal(res.doc.loop, 'pingpong');
  for (const s of res.doc.layers[0].strokes) assert.deepEqual(lookOf(s), look);
  assert.equal(res.doc.layers[0].strokes.length, strokes.length);
  for (const s of thinDoc(d, 8).layers[0].strokes) assert.deepEqual(lookOf(s), look);
  assert.equal(d.layers[0].strokes[0].pts.length, 160, 'the document it was given is untouched');
  // a wobble-only piece may lose frames; one with stroke motion, held frames or a loop mode may not
  const wob = cleanProject({ ...serializeDoc(d), anim: false, hold: undefined, loop: undefined, frames: 6, layers: [{ name: 'a', visible: true, strokes: strokes.map(({ f, sty, mo, o, wa, ...s }) => s) }] });
  assert.ok(optimizeDoc(wob, 1, sizeOf).frames < 6);
  for (const extra of [{ hold: [2, 1, 1, 1, 1, 1] }, { loop: 'once' }]) assert.equal(optimizeDoc({ ...wob, ...extra }, 1, sizeOf).frames, 6);
  const moving = { ...wob, layers: [{ ...wob.layers[0], strokes: wob.layers[0].strokes.map((s, i) => i ? s : { ...s, mo: 'hue' }) }] };
  assert.equal(optimizeDoc(moving, 1, sizeOf).frames, 6);
});

test('a still drawing starts to move when a stroke is given a motion, and only then', () => {
  const still = docOf({ anim: false, amp: 0 }, [st(null)]);
  assert.equal(isAnimated(still), false); assert.ok(!buildSVG(still).includes('<animate'));
  const moving = docOf({ anim: false, amp: 0 }, [st(null, { mo: 'breathe' })]);
  assert.equal(isAnimated(moving), true); assert.equal(groups(buildSVG(moving)).length, 4);
  assert.equal(isAnimated(docOf({ anim: false, amp: 0 }, [st(null, { wa: 2 })])), true, 'a stroke can wiggle on a layer that does not');
  assert.equal(isAnimated(docOf({ anim: false, amp: 3 }, [st(null, { wa: 0 })])), false, 'or stay still on a layer that does');
});

test('undo and redo carry frame holds and the loop mode', () => {
  const S = { ...docOf(), active: 0, loop: 'loop' }, h = new History(); h.reset(S);
  S.hold = [1, 2, 1, 1]; assert.equal(h.commit(S), true, 'a hold is a change of its own');
  S.loop = 'reverse'; assert.equal(h.commit(S), true, 'and so is the loop mode');
  S.hold = undefined; S.loop = 'loop'; S.frames = 3; S.layers[0].strokes = S.layers[0].strokes.filter(x => x.f !== 3); h.commit(S);
  restoreState(S, h.undo()); assert.deepEqual(S.hold, [1, 2, 1, 1]); assert.equal(S.loop, 'reverse'); assert.equal(S.frames, 4); assert.equal(S.layers[0].strokes.length, 5);
  restoreState(S, h.undo()); assert.equal(S.loop, 'loop'); assert.deepEqual(S.hold, [1, 2, 1, 1]);
  restoreState(S, h.undo()); assert.equal(S.hold, undefined);
  restoreState(S, h.redo()); restoreState(S, h.redo()); restoreState(S, h.redo()); assert.equal(S.frames, 3); assert.equal(S.hold, undefined); assert.equal(S.loop, 'loop');
});

test('the GIF holds each frame for its own time and stops when the piece plays once', () => {
  const img = v => ({ width: 2, height: 2, data: new Uint8ClampedArray([v, 0, 0, 255, v, 0, 0, 255, 0, v, 0, 255, 0, 0, v, 255]) });
  const delays = bytes => { const out = []; for (let i = 0; i < bytes.length - 7; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xF9 && bytes[i + 2] === 4) out.push(bytes[i + 4] | (bytes[i + 5] << 8)); return out; };
  const loops = bytes => String.fromCharCode(...bytes).includes('NETSCAPE2.0');
  const even = encodeGIF([img(10), img(90), img(200)], 8), held = encodeGIF([img(10), img(90), img(200)], 8, { ticks: [1, 3, 2] }), once = encodeGIF([img(10), img(90)], 8, { ticks: [1, 1], once: true });
  assert.deepEqual(delays(even), [13, 13, 13]); assert.deepEqual(delays(held), [13, 38, 25]);
  assert.equal(loops(even), true); assert.equal(loops(held), true); assert.equal(loops(once), false);
});
