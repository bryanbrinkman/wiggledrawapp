// Shared helpers for the browser tests. Playwright is not a dependency of the app: the tests use whichever copy is
// installed (globally, or `npm i --no-save playwright` in a checkout).
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const APP_URL = pathToFileURL(join(ROOT, 'index.html')).href;
export const fixture = name => readFileSync(join(ROOT, 'tests/fixtures', name), 'utf8');

export function playwright(){
  for (const id of ['playwright', '/opt/node22/lib/node_modules/playwright']){ try { return require(id); } catch { /* try the next */ } }
  throw new Error('Playwright is not installed. Run: npm i --no-save playwright && npx playwright install chromium');
}
let browserP = null;
export const browser = () => (browserP = browserP || playwright().chromium.launch());
export async function closeBrowser(){ if (browserP){ (await browserP).close(); browserP = null; } }

// Opens the editor with a clean profile. opts.storage: localStorage entries to set before the app boots.
// Console errors and page errors are collected in page.errors (font/network noise from the sandbox is ignored).
export async function openApp(opts = {}){
  const b = await browser();
  const ctx = await b.newContext({ viewport: opts.viewport || { width: 1440, height: 1000 }, ...(opts.context || {}) });
  if (opts.init) await ctx.addInitScript(opts.init.fn, opts.init.arg);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e.message || e)));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_|fonts\.g|Failed to load resource|net::/.test(m.text())) page.errors.push(m.text()); });
  await page.goto(APP_URL + (opts.hash || ''));
  await page.evaluate(storage => { localStorage.clear(); localStorage.setItem('chainpainter:intro', '1'); for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); }, opts.storage || {});
  await page.reload(); await page.waitForTimeout(opts.settle ?? 350);
  page.closeAll = () => ctx.close();
  return page;
}
// Canvas helpers: coordinates are in canvas units (0..w), converted to screen pixels.
export async function canvasBox(page){ const bb = await page.locator('#c').boundingBox(); const w = await page.evaluate(() => window.ChainPainter.size ? window.ChainPainter.size().w : 512); return { ...bb, k: bb.width / w }; }
export async function stroke(page, pts, opts = {}){
  const bb = await canvasBox(page);
  await page.mouse.move(bb.x + pts[0][0] * bb.k, bb.y + pts[0][1] * bb.k); await page.mouse.down();
  for (const q of pts.slice(1)) await page.mouse.move(bb.x + q[0] * bb.k, bb.y + q[1] * bb.k, { steps: opts.steps ?? 4 });
  await page.mouse.up(); await page.waitForTimeout(opts.wait ?? 120);
}
export const svgOf = page => page.evaluate(() => window.ChainPainter.svg());
