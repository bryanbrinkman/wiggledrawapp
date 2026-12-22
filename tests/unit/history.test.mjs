// Randomised check of the undo history: thousands of mixed operations, then walk back and forth through them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, restoreState } from '../../src/lib/history.js';
import { transformSelection, deleteSelection, duplicateSelection, groupSelection, reorderSelection, moveSelectionToLayer, pasteClip, clipOf } from '../../src/lib/select.js';
import { mTranslate, mRotate, mScale } from '../../src/lib/geom.js';
import { symMatrices } from '../../src/lib/symmetry.js';
import { rand } from '../../src/lib/rand.js';

const freezeAll = S => { for (const L of S.layers) for (const st of L.strokes) if (!Object.isFrozen(st)){ Object.freeze(st.pts); Object.freeze(st); } };
const view = S => JSON.stringify({ w: S.w, h: S.h, bg: S.bg, amp: S.amp, fps: S.fps, frames: S.frames, anim: S.anim, layers: S.layers.map(L => ({ name: L.name, visible: L.visible, locked: L.locked, amp: L.amp, glitch: L.glitch, opacity: L.opacity, strokes: L.strokes })) });
function check(S, where){
  assert.ok(S.layers.length >= 1, where + ': at least one layer');
  assert.ok(Number.isInteger(S.active) && S.active >= 0 && S.active < S.layers.length, where + ': active layer ' + S.active + ' of ' + S.layers.length);
  assert.ok(S.cur >= 0 && S.cur < S.frames, where + ': current frame ' + S.cur + ' of ' + S.frames);
  for (const L of S.layers){ assert.ok(Array.isArray(L.strokes)); for (const st of L.strokes) assert.ok(st.f === undefined || (st.f >= 0 && st.f < S.frames), where + ': stroke on frame ' + st.f + ' of ' + S.frames); }
}

test('2000 random edits: every state can be reached again by undo and redo, and references never dangle', () => {
  const r = rand(20261222), pick = n => Math.floor(r() * n), coin = p => r() < p;
  let seed = 0; const nextSeed = () => ++seed;
  const S = { w: 512, h: 512, bg: '#ffffff', amp: 2, fps: 8, frames: 3, anim: false, cur: 0, active: 0, layers: [{ name: 'Layer 1', visible: true, strokes: [] }] };
  const hist = new History(200); hist.reset(S);
  const seen = [view(S)];   // the document after each recorded step
  const apply = res => { S.layers.forEach((L, i) => { L.strokes = res.layers[i]; }); };
  const some = () => { const all = S.layers[S.active].strokes.filter(st => st.f === undefined || st.f === S.cur); return new Set(all.filter(() => coin(0.5))); };
  const layersOf = () => S.layers.map(L => ({ strokes: L.strokes, locked: L.locked }));
  const ops = [
    () => { const st = { color: '#161616', size: 1 + pick(12), pts: [[pick(512), pick(512)], [pick(512), pick(512)], [pick(512), pick(512)]], closed: false, sharp: false, j: nextSeed() }; if (S.anim && coin(0.7)) st.f = S.cur; if (coin(0.2)) st.sym = symMatrices({ mode: ['h', 'quad', 'radial', 'kaleido'][pick(4)], n: 2 + pick(6), cx: 256, cy: 256 }); if (coin(0.15)) st.erase = true; S.layers[S.active].strokes.push(st); },
    () => apply(transformSelection(layersOf(), some(), [mTranslate(pick(40) - 20, pick(40) - 20), mRotate(r() * 6, 256, 256), mScale(0.5 + r(), 0.5 + r(), 256, 256)][pick(3)], { scope: ['frame', 'linked', 'all'][pick(3)], f: S.anim ? S.cur : null })),
    () => apply(deleteSelection(layersOf(), some())),
    () => apply(duplicateSelection(layersOf(), some(), { seed: nextSeed })),
    () => apply(groupSelection(layersOf(), some(), coin(0.6))),
    () => apply(reorderSelection(layersOf(), some(), [1, -1, Infinity, -Infinity][pick(4)], S.anim ? S.cur : null)),
    () => { if (S.layers.length > 1) apply(moveSelectionToLayer(layersOf(), some(), pick(S.layers.length))); },
    () => apply(pasteClip(layersOf(), S.active, JSON.parse(JSON.stringify(clipOf(S.layers, some()))), { seed: nextSeed, f: S.anim ? S.cur : null, frames: S.frames, dx: 12, dy: 12 })),
    () => { if (S.layers.length < 6){ S.layers.splice(S.active + 1, 0, { name: 'Layer ' + (S.layers.length + 1), visible: true, strokes: [] }); S.active++; } },
    () => { if (S.layers.length > 1){ S.layers.splice(S.active, 1); S.active = Math.max(0, S.active - 1); } },
    () => { const i = S.active; if (i < S.layers.length - 1){ [S.layers[i], S.layers[i + 1]] = [S.layers[i + 1], S.layers[i]]; S.active++; } },
    () => { S.active = pick(S.layers.length); },
    () => { const L = S.layers[S.active]; [() => { L.visible = !L.visible; }, () => { L.glitch = !L.glitch; }, () => { L.opacity = 0.2 + pick(8) / 10; }, () => { L.name = 'n' + pick(99); }, () => { if (L.locked) delete L.locked; else L.locked = true; }][pick(5)](); },
    () => { S.bg = '#' + pick(0xffffff).toString(16).padStart(6, '0'); },
    () => { S.amp = pick(9); S.fps = 2 + pick(14); },
    () => { S.anim = !S.anim; },
    () => { if (S.frames < 12){ const dst = S.cur + 1; S.layers.forEach(L => { L.strokes = L.strokes.map(st => (st.f !== undefined && st.f >= dst) ? { ...st, f: st.f + 1 } : st); }); S.frames++; S.cur = dst; } },   // add frame
    () => { if (S.frames > 2){ const f = S.cur; S.layers.forEach(L => { L.strokes = L.strokes.filter(st => st.f !== f).map(st => (st.f !== undefined && st.f > f) ? { ...st, f: st.f - 1 } : st); }); S.frames--; S.cur = Math.min(f, S.frames - 1); } },   // delete frame
    () => { S.cur = pick(S.frames); },
    () => { const k = 0.5 + r(); S.w = Math.round(S.w * k); S.h = Math.round(S.h * k); const T = mScale(k, k, 0, 0); S.layers.forEach(L => { L.strokes = L.strokes.map(st => ({ ...st, pts: st.pts.map(p => [Math.round(p[0] * k), Math.round(p[1] * k)]), ...(st.sym ? { sym: st.sym } : {}) })); }); void T; },   // resize
  ];
  let steps = 0;
  for (let n = 0; n < 2000; n++){
    // sometimes travel through history first, the way a person does, then keep editing from there
    if (coin(0.12)){
      const back = 1 + pick(6);
      for (let k = 0; k < back && hist.canUndo; k++){ restoreState(S, hist.undo()); check(S, 'undo'); assert.equal(view(S), seen[hist.i]); }
      if (coin(0.5)) for (let k = 0; k < back && hist.canRedo; k++){ restoreState(S, hist.redo()); check(S, 'redo'); assert.equal(view(S), seen[hist.i]); }
    }
    ops[pick(ops.length)](); freezeAll(S); check(S, 'after an edit');
    const at = hist.i;
    if (hist.commit(S)){ steps++; seen.length = at + 1; seen.push(view(S)); if (seen.length > hist.limit) seen.shift(); }   // a new edit drops the redo branch
    assert.equal(hist.stack.length, seen.length, 'history and the record of states stay in step');
    assert.ok(hist.stack.length <= 200, 'history is capped');
  }
  assert.ok(steps > 1000, 'most operations changed something: ' + steps);
  // all the way back, then all the way forward
  while (hist.canRedo) restoreState(S, hist.redo());
  let i = seen.length - 1;
  while (hist.canUndo){ restoreState(S, hist.undo()); i--; check(S, 'full undo'); assert.equal(view(S), seen[i]); }
  assert.equal(i, 0);
  while (hist.canRedo){ restoreState(S, hist.redo()); i++; check(S, 'full redo'); assert.equal(view(S), seen[i]); }
  assert.equal(i, seen.length - 1);
  // editing after a restore must not reach into the recorded states
  restoreState(S, hist.undo()); const frozen = view(S); S.layers[0].strokes.push({ color: '#000000', size: 1, pts: [[0, 0]], j: 1 }); S.layers.push({ name: 'x', visible: true, strokes: [] });
  restoreState(S, hist.redo()); restoreState(S, hist.undo()); assert.equal(view(S), frozen);
});

test('history shares instead of copying: 300 strokes drawn one by one cost 300 stroke objects', () => {
  const S = { w: 512, h: 512, bg: '#fff', amp: 2, fps: 8, frames: 3, anim: false, cur: 0, active: 0, layers: [{ name: 'a', visible: true, strokes: [] }, { name: 'b', visible: true, strokes: [] }] };
  const hist = new History(200); hist.reset(S);
  for (let i = 0; i < 300; i++){ S.layers[i % 2].strokes.push({ color: '#000000', size: 2, pts: [[i, i], [i + 5, i]], j: i }); hist.commit(S); }
  const objs = new Set(); for (const s of hist.stack) for (const L of s.layers) for (const st of L.strokes) objs.add(st);
  assert.equal(objs.size, 300); assert.equal(hist.stack.length, 200);
  // each step keeps one fresh array for the layer that changed and reuses the other layer's array from the step before
  for (let i = 1; i < hist.stack.length; i++){ const a = hist.stack[i - 1].layers, b = hist.stack[i].layers; assert.equal([0, 1].filter(k => a[k].strokes === b[k].strokes).length, 1); }
  assert.equal(hist.commit(S), false, 'committing an unchanged document adds nothing');
});
