// Animation determinism: the same drawing and seed always produce the same frames, byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanProject } from '../../src/lib/doc.js';
import { projectDoc, exportOf } from '../gallery-mock.mjs';

const paths = svg => [...svg.matchAll(/<path d="([^"]+)"/g)].map(m => m[1]);
const frames = svg => svg.split('<animate ').length - 1;

test('the same project exports the same animation every time, on any run', () => {
  const doc = projectDoc(3), a = exportOf(doc);
  assert.equal(exportOf(doc), a); assert.equal(exportOf(cleanProject(JSON.parse(JSON.stringify(doc)))), a, 'a save and reload changes nothing');
  assert.equal(frames(a), 3); const p = paths(a); assert.equal(p.length, 6, 'two strokes in each of three frames');
  assert.ok(p[0] !== p[2] && p[2] !== p[4] && p[0] !== p[4], 'each frame wobbles differently');
  assert.match(a, /dur="0\.375s"/, '3 frames at 8 per second');
  // known answer: a change to the wobble maths would move these numbers, and every minted piece with them
  assert.equal(p[0], 'M102 100q96 81 148 60t91 59l39 79');
});

test('the seed, and only the seed, decides the wobble', () => {
  const a = exportOf(projectDoc(3)), b = exportOf(cleanProject({ ...projectDoc(3), seed: 99 }));
  assert.notEqual(a, b); assert.equal(paths(a).length, paths(b).length);
  // each stroke carries its own wobble: reordering strokes or adding one leaves the others exactly as they were
  const base = projectDoc(3), swapped = cleanProject({ ...base, layers: [{ ...base.layers[0], strokes: [...base.layers[0].strokes].reverse() }] });
  assert.deepEqual(paths(exportOf(swapped)).sort(), paths(a).sort());
  const more = cleanProject({ ...base, layers: [{ ...base.layers[0], strokes: [...base.layers[0].strokes, { color: '#1f6bff', size: 5, j: 777, pts: [[10, 10], [90, 60], [30, 120]] }] }] });
  const kept = new Set(paths(exportOf(more))); for (const d of paths(a)) assert.ok(kept.has(d), 'an existing stroke moved when another was added');
});

test('frame count, speed and a still drawing behave as set', () => {
  const still = exportOf(cleanProject({ ...projectDoc(3), amp: 0 })); assert.equal(frames(still), 0, 'no wobble: one frame and no animation'); assert.equal(paths(still).length, 2);
  const five = exportOf(cleanProject({ ...projectDoc(3), frames: 5, fps: 10 })); assert.equal(frames(five), 5); assert.match(five, /dur="0\.500s"/);
  assert.match(five, /values="inline;none;none;none;none"/); assert.match(five, /values="none;none;none;none;inline"/);
  assert.deepEqual(paths(five).slice(0, 6), paths(exportOf(cleanProject({ ...projectDoc(3), frames: 5, fps: 2 }))).slice(0, 6), 'speed changes timing, never the shapes');
});
