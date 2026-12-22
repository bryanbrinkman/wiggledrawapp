// The exported SVG for each sample project must stay byte-identical to the recorded golden file.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, svgOf, closeBrowser, fixture } from '../helpers.mjs';
import { projects } from '../fixtures/projects.mjs';

after(closeBrowser);
for (const [name, proj] of Object.entries(projects())){
  test('export of "' + name + '" matches its golden SVG', async () => {
    const page = await openApp({ storage: { 'chainpainter:project': JSON.stringify(proj) } });
    try {
      const svg = await svgOf(page);
      assert.equal(svg, fixture('golden-' + name + '.svg'));
      assert.deepEqual(page.errors, []);
    } finally { await page.closeAll(); }
  });
}
