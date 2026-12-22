// One-off: records what the app exports for each sample project. Do not re-run to "fix" a failing test; a change
// in exported bytes needs a reason. Usage: node tests/fixtures/make-golden.mjs
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, openApp, svgOf, closeBrowser } from '../helpers.mjs';
import { projects } from './projects.mjs';
for (const [name, proj] of Object.entries(projects())){
  const page = await openApp({ storage: { 'chainpainter:project': JSON.stringify(proj) } });
  const svg = await svgOf(page);
  writeFileSync(join(ROOT, 'tests/fixtures', 'golden-' + name + '.svg'), svg);
  console.log(name, svg.length, 'bytes', page.errors.length ? page.errors : '');
  await page.closeAll();
}
await closeBrowser();
