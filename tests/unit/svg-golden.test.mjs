// The pure exporter (src/lib) must reproduce the golden SVGs from v2 projects after migration to v3.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../helpers.mjs';
import { projects } from '../fixtures/projects.mjs';
import { cleanProject, layerAmp } from '../../src/lib/doc.js';
import { framePaths } from '../../src/lib/path.js';
import { buildSVG } from '../../src/lib/svg.js';

export const exportDoc = doc => buildSVG(doc, (st, L) => framePaths(st, st.j, layerAmp(L, doc), doc.seed, doc.frames));
for (const [name, proj] of Object.entries(projects())){
  test('lib export of "' + name + '" equals the golden SVG', () => {
    assert.equal(exportDoc(cleanProject(proj)), fixture('golden-' + name + '.svg'));
  });
}
test('migration keeps the old position-based wobble seed', () => {
  const doc = cleanProject(projects().basic);
  assert.equal(doc.v, 3);
  assert.equal(doc.layers[0].strokes[3].j, 3);
  assert.equal(doc.layers[1].strokes[2].j, 100002);
});
