// Performance probe. Works against any build of the app because it measures from the outside: it times the
// handlers the page registers (pointer events on the canvas, animation frames) and a few public calls.
// Usage: node tests/perf/measure.mjs [path/to/index.html] [label]   → prints JSON
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { ROOT, playwright } from '../helpers.mjs';

const file = process.argv[2] || join(ROOT, 'index.html'), label = process.argv[3] || 'current';
function lcg(seed){ let a = seed >>> 0; return () => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return a / 4294967296; }; }
function project(strokes, frames, seed, npts = 12){
  const r = lcg(seed), layers = [0, 1, 2].map(i => ({ name: 'Layer ' + (i + 1), visible: true, strokes: [] }));
  for (let i = 0; i < strokes; i++){ const pts = []; let x = 40 + r() * 430, y = 40 + r() * 430; for (let k = 0; k < npts; k++){ x = Math.max(5, Math.min(507, x + (r() - 0.5) * 70)); y = Math.max(5, Math.min(507, y + (r() - 0.5) * 70)); pts.push([Math.round(x), Math.round(y)]); }
    layers[i % 3].strokes.push({ color: ['#161616', '#ff2a2a', '#1f6bff'][i % 3], size: 4, pts, closed: false, sharp: false }); }
  return JSON.stringify({ app: 'chainpainter', v: 2, name: 'perf', desc: '', w: 512, h: 512, bg: '#fbfaf3', amp: 2, fps: 8, frames, seed: 99, layers });
}
const instrument = () => {
  const T = window.__perf = { ev: {}, raf: [] };
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function(type, fn, opts){
    if (/^pointer(down|move|up)$/.test(type) && typeof fn === 'function' && this instanceof HTMLCanvasElement){
      const wrapped = function(e){ const t = performance.now(); try { return fn.call(this, e); } finally { (T.ev[type] = T.ev[type] || []).push(performance.now() - t); } };
      return add.call(this, type, wrapped, opts);
    }
    return add.call(this, type, fn, opts);
  };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = cb => raf(t => { const s = performance.now(); cb(t); T.raf.push(performance.now() - s); });
};
const stats = a => { if (!a || !a.length) return null; const s = [...a].sort((x, y) => x - y); const q = p => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); return { n: s.length, median: q(0.5), p95: q(0.95), max: +s[s.length - 1].toFixed(2), total: +s.reduce((x, y) => x + y, 0).toFixed(1) }; };

const browser = await playwright().chromium.launch();
const out = { label, when: new Date().toISOString().slice(0, 10), cases: {} };
// The first two are about as much as fits under the 96 KB drawing limit; the third is far past it (drawing is blocked there, so only loading, playback and export are meaningful).
for (const [name, strokes, frames, npts] of [['300 strokes of 12 points, 3 frames', 300, 3, 12], ['1000 strokes of 4 points, 2 frames', 1000, 2, 4], ['2500 strokes of 12 points, 3 frames (over the limit)', 2500, 3, 12]]){
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); await ctx.addInitScript(instrument);
  const page = await ctx.newPage(); await page.goto(pathToFileURL(file).href);
  await page.evaluate(p => { localStorage.clear(); localStorage.setItem('chainpainter:intro', '1'); localStorage.setItem('chainpainter:project', p); }, project(strokes, frames, strokes + frames, npts));
  const t0 = Date.now(); await page.reload(); await page.waitForFunction(() => window.ChainPainter && window.ChainPainter.strokes() > 0, null, { timeout: 60000 });
  const loadMs = Date.now() - t0;
  await page.waitForTimeout(1500);   // let the animation run
  // playbackFrameMs below: the ten slowest animation frames, i.e. the ones on which the playhead advanced and the picture was redrawn
  const playRaf = await page.evaluate(() => { const r = window.__perf.raf.slice(5); window.__perf.raf = []; return r; });
  const svgMs = await page.evaluate(() => { const ts = []; for (let i = 0; i < 5; i++){ const t = performance.now(); window.ChainPainter.svg(); ts.push(performance.now() - t); } return ts; });
  const bb = await page.locator('#c').boundingBox();
  await page.evaluate(() => { window.__perf.ev = {}; });
  for (let s = 0; s < 3; s++){ await page.mouse.move(bb.x + 100 + s * 40, bb.y + 100); await page.mouse.down(); for (let i = 1; i <= 30; i++) await page.mouse.move(bb.x + 100 + s * 40 + i * 6, bb.y + 100 + Math.sin(i / 3) * 40 + i * 4); await page.mouse.up(); await page.waitForTimeout(150); }
  const ev = await page.evaluate(() => window.__perf.ev);
  const mem = await page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null);
  out.cases[name] = { svgBytes: await page.evaluate(() => window.ChainPainter.bytes()), loadMs, playbackFrameMs: stats([...playRaf].sort((a, b) => b - a).slice(0, 10)), exportMs: stats(svgMs), pointerdownMs: stats(ev.pointerdown), pointermoveMs: stats(ev.pointermove), pointerupMs: stats(ev.pointerup), heapMB: mem };
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(out, null, 1));
