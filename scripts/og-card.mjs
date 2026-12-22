// Renders the social card og.png (1200×630): node scripts/og-card.mjs og.png The drawing is made by the app's own export code from the strokes below.
import { browser, closeBrowser } from '../tests/helpers.mjs';
import { exportOf } from '../tests/gallery-mock.mjs';
import { cleanProject } from '../src/lib/doc.js';
const P = (f, n, a = 0, b = Math.PI * 2) => Array.from({ length: n + 1 }, (_, i) => f(a + (b - a) * i / n).map(Math.round));
const star = (cx, cy, r1, r2) => Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? r2 : r1; return [Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a))]; });
const strokes = [
  { color: '#ffd9a8', size: 4, fill: true, closed: true, j: 1, pts: P(t => [256 + 150 * Math.cos(t), 250 + 150 * Math.sin(t)], 28) },
  { color: '#161616', size: 7, closed: true, j: 2, pts: P(t => [256 + 150 * Math.cos(t), 250 + 150 * Math.sin(t)], 28) },
  { color: '#161616', size: 9, j: 3, pts: [[200, 205], [203, 232]] }, { color: '#161616', size: 9, j: 4, pts: [[310, 205], [307, 232]] },
  { color: '#ff2a2a', size: 8, j: 5, pts: P(t => [256 + 80 * Math.cos(t), 268 + 70 * Math.sin(t)], 12, 0.25, Math.PI - 0.25) },
  { color: '#1f6bff', size: 6, j: 6, pts: P(t => [40 + t * 62, 455 + 22 * Math.sin(t * 2.4)], 30, 0, 7) },
  { color: '#22c43a', size: 6, j: 7, pts: P(t => [40 + t * 62, 482 + 14 * Math.sin(t * 3.1 + 1)], 30, 0, 7) },
  { color: '#ffd400', size: 5, fill: true, closed: true, sharp: true, j: 8, pts: star(86, 86, 46, 20) },
  { color: '#161616', size: 5, closed: true, sharp: true, j: 9, pts: star(86, 86, 46, 20) },
  { color: '#9b5cff', size: 5, j: 10, pts: P(t => [430 + t * 5 * Math.cos(t * 2.2), 92 + t * 5 * Math.sin(t * 2.2)], 40, 0, 9) },
];
const doc = cleanProject({ app: 'chainpainter', v: 3, name: 'card', desc: '', w: 512, h: 512, bg: '#fbfaf3', amp: 3, fps: 8, frames: 3, seed: 7, layers: [{ name: 'Layer 1', visible: true, strokes }] });
const svg = exportOf(doc).replace(/<animate [^>]*\/>/g, '');
const html = `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}body{width:1200px;height:630px;background:#5a5d62;background-image:radial-gradient(#484b50 1.5px,transparent 1.5px);background-size:12px 12px;font-family:ui-monospace,"DejaVu Sans Mono","Courier New",monospace;color:#fff;display:flex;align-items:center;gap:64px;padding:0 72px}
.paper{width:486px;height:486px;flex:none;border:4px solid #161616;box-shadow:0 10px 0 #35373a;background:#fbfaf3}.paper img{width:100%;height:100%;display:block}
h1{font-size:68px;letter-spacing:1px;line-height:1}p{font-size:31px;line-height:1.35;color:#e3e5e8;margin-top:26px}
.chips{display:flex;gap:12px;margin-top:34px;flex-wrap:wrap}.chips span{font-size:22px;font-weight:700;padding:8px 14px;border:3px solid #161616;background:#e6e2d4;color:#161616;box-shadow:0 4px 0 #9c9684}.chips span.a{background:#d63a1a;color:#fff;border-color:#8a2812;box-shadow:0 4px 0 #8a2812}
.url{font-size:26px;color:#ffd9d0;margin-top:40px}
</style><div class="paper"><img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}"></div><div><h1>ChainPainter</h1><p>Draw animated SVGs.<br>Mint them on-chain.</p><div class="chips"><span>Wiggle</span><span>Layers</span><span>Frames</span><span class="a">Mint</span></div><div class="url">chainpainter.app</div></div>`;
const b = await browser(), ctx = await b.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 }), page = await ctx.newPage();
await page.setContent(html); await page.waitForTimeout(300); await page.screenshot({ path: process.argv[2] || 'og.png', type: 'png' });
await closeBrowser();
