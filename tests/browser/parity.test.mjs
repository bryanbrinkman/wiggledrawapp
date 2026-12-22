// What you see is what you export: the editor canvas must match the exported SVG, pixel for pixel within
// anti-aliasing noise, for every sample project (wobble, erasers, fills, frames, glitch, opacity).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, closeBrowser, parity, pause } from '../helpers.mjs';
import { projects } from '../fixtures/projects.mjs';

after(closeBrowser);
for (const [name, proj] of Object.entries(projects())){
  test('canvas matches the exported SVG for "' + name + '"', async () => {
    const page = await openApp({ storage: { 'chainpainter:project': JSON.stringify(proj) } });
    try {
      await pause(page);
      const d = await parity(page);
      assert.ok(d < 0.5, 'differing pixels: ' + d + '%');
      assert.deepEqual(page.errors, []);
    } finally { await page.closeAll(); }
  });
}
