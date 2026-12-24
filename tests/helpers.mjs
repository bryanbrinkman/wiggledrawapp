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
  await offline(ctx);
  if (opts.init) await ctx.addInitScript(opts.init.fn, opts.init.arg);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e.message || e)));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_|fonts\.g|Failed to load resource|net::/.test(m.text())) page.errors.push(m.text()); });
  await page.goto(APP_URL + (opts.hash || ''));
  await page.evaluate(storage => { localStorage.clear(); localStorage.setItem('chainpainter:intro', '1'); for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); }, opts.storage || {});
  await page.evaluate(() => new Promise(res => { try { const rq = indexedDB.deleteDatabase('chainpainter'); rq.onsuccess = rq.onerror = rq.onblocked = () => res(); } catch { res(); } }));
  if (opts.seed) await page.evaluate(opts.seed.fn, opts.seed.arg);   // e.g. put records into storage before the app starts
  await page.reload(); await page.waitForFunction(() => window.__cpReady === true, null, { timeout: 15000 }); await page.waitForTimeout(opts.settle ?? 250);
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

// Pixel comparison of the editor canvas against the exported SVG, frame by frame. Returns the smallest share of
// pixels (in percent) that differ by more than a visible amount: the frame on screen should match one export frame.
export const parity = page => page.evaluate(async () => {
  const cv = document.getElementById('c'), { w, h } = window.ChainPainter.size();
  window.__cp.draw();
  const grab = src => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(src, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; };
  const a = grab(cv), doc = new DOMParser().parseFromString(window.ChainPainter.svg(), 'image/svg+xml');
  const groups = [...doc.documentElement.children].filter(e => e.tagName === 'g' && e.querySelector(':scope > animate'));
  const render = async () => { const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('export did not load as an image')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(doc)); }); return grab(img); };
  const diff = d => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - d[i]) + Math.abs(a[i + 1] - d[i + 1]) + Math.abs(a[i + 2] - d[i + 2]) > 120) n++; return n / (w * h) * 100; };
  if (!groups.length) return +diff(await render()).toFixed(3);
  let best = 100;
  for (let f = 0; f < groups.length; f++){
    groups.forEach((g, i) => { g.querySelector(':scope > animate')?.remove(); if (i === f) g.removeAttribute('display'); else g.setAttribute('display', 'none'); });
    best = Math.min(best, diff(await render()));
  }
  return +best.toFixed(3);
});
// The same comparison for one exact frame: the editor showing frame f against frame f of the export. This is the
// check for motion, where every frame is drawn differently and each must match its own counterpart. Both are
// compared at the editor canvas's own resolution, so no resampling blurs the comparison.
export const frameParity = (page, f) => page.evaluate(async f => {
  const cv = document.getElementById('c'), W = cv.width, H = cv.height;
  window.__cp.seek(f);
  const grab = src => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(src, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; };
  const a = grab(cv), doc = new DOMParser().parseFromString(window.ChainPainter.svg(), 'image/svg+xml');
  const groups = [...doc.documentElement.children].filter(e => e.tagName === 'g' && e.querySelector(':scope > animate'));
  groups.forEach((g, i) => { g.querySelector(':scope > animate').remove(); if (i === f) g.removeAttribute('display'); else g.setAttribute('display', 'none'); });
  doc.documentElement.setAttribute('width', W); doc.documentElement.setAttribute('height', H);
  const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('export did not load as an image')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(doc)); });
  const d = grab(img); let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - d[i]) + Math.abs(a[i + 1] - d[i + 1]) + Math.abs(a[i + 2] - d[i + 2]) > 120) n++;
  return +(n / (W * H) * 100).toFixed(3);
}, f);
export const pause = async page => { await page.evaluate(() => { if (window.__cp.S.playing) document.getElementById('play').click(); }); await page.waitForTimeout(60); };
export const strokeCount = page => page.evaluate(() => window.ChainPainter.strokes());
// Sets a range or colour input the way a person would: live "input" events, then "change" on release.
export const setInput = (page, sel, value) => page.evaluate(([sel, value]) => { const i = document.querySelector(sel); i.value = value; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, value]);
export const FREEZE = { fn: () => { window.__cpFreeze = true; } };

// Waits until the editor reports that the drawing is stored.
export const saved = page => page.waitForFunction(() => document.getElementById('saveState').dataset.state === 'saved', null, { timeout: 5000 });

// Tests never need the network. Web fonts and RPC endpoints are refused at once, so a page load cannot hang on them.
export const offline = ctx => ctx.route(u => !/^(file|data|blob|about):/.test(u.protocol), r => r.abort());
