// Accessibility and discoverability: names, contrast, focus, the searchable shortcut reference, page metadata.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { browser, closeBrowser } from '../helpers.mjs';
import { startServer } from '../../scripts/dev-server.mjs';
import { memoryStore } from '../../api/_lib/store.js';

let site;
before(async () => { site = await startServer({ deps: { store: memoryStore(), env: {}, now: () => Date.now() } }); });
after(async () => { await closeBrowser(); await site.close(); });
async function open(path, { viewport = { width: 1440, height: 1000 }, ...context } = {}){
  const b = await browser(), ctx = await b.newContext({ viewport, ...context });
  await ctx.route(u => u.origin !== site.url, r => r.abort());
  const page = await ctx.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(String(e.message || e)));
  await page.addInitScript(() => { try { localStorage.setItem('chainpainter:intro', '1'); } catch { /* not this origin */ } });
  await page.goto(site.url + path); if (path === '/' || path.startsWith('/#')) await page.waitForFunction(() => window.__cpReady === true);
  page.closeAll = () => ctx.close(); return page;
}
// Runs in the page: controls without an accessible name, pictures without alt text, and text below WCAG AA contrast.
const audit = () => {
  const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const byId = id => (document.getElementById(id) || {}).textContent || '';
  const nameOf = e => (e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') ? byId(e.getAttribute('aria-labelledby')) : '') || (e.labels && e.labels[0] && e.labels[0].textContent) || e.textContent || e.getAttribute('title') || e.getAttribute('alt') || e.getAttribute('placeholder') || '').trim();
  const out = { unnamed: [], noAlt: [], lowContrast: [] };
  for (const e of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button]')) if (vis(e) && e.id !== 'secret' && !nameOf(e)) out.unnamed.push(e.id || e.className || e.tagName);
  for (const i of document.querySelectorAll('img')) if (!i.hasAttribute('alt')) out.noAlt.push(i.id || i.src.slice(0, 40));
  const lum = c => { const v = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const parse = s => { const m = /rgba?\(([^)]+)\)/.exec(s); if (!m) return null; const p = m[1].split(',').map(Number); return { c: p.slice(0, 3), a: p[3] === undefined ? 1 : p[3] }; };
  const page = parse(getComputedStyle(document.body).backgroundColor) || { c: [90, 93, 98] };
  const bgOf = e => { const layers = []; for (let n = e; n && n.nodeType === 1; n = n.parentElement){ const p = parse(getComputedStyle(n).backgroundColor); if (p && p.a > 0){ layers.push(p); if (p.a === 1) break; } } let c = page.c; for (const l of layers.reverse()) c = c.map((v, i) => v * (1 - l.a) + l.c[i] * l.a); return c; };
  const seen = new Set(), walker = document.createTreeWalker(document.body, window.NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()){
    const t = n.textContent.trim(), e = n.parentElement; if (!t || !e || !vis(e) || e.closest('#secret, .eye, button:disabled, select:disabled, input:disabled, [aria-disabled=true]')) continue;   // .eye is an icon, held to 3:1 elsewhere
    const s = getComputedStyle(e), fg = parse(s.color); if (!fg) continue;
    let op = 1; for (let p = e; p; p = p.parentElement) op *= Number(getComputedStyle(p).opacity); if (op === 0) continue;
    const bg = bgOf(e), f = fg.c.map((v, i) => (v * fg.a + bg[i] * (1 - fg.a)) * op + bg[i] * (1 - op)), L1 = lum(f), L2 = lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(s.fontSize), need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    if (ratio < need){ const k = (e.id || e.className || e.tagName) + ' "' + t.slice(0, 20) + '" ' + ratio.toFixed(2); if (!seen.has(k)){ seen.add(k); out.lowContrast.push(k); } }
  }
  return out;
};
const CLEAN = { unnamed: [], noAlt: [], lowContrast: [] };

test('every control has a name and all text meets AA contrast: editor on desktop, every phone panel, and the gallery', async () => {
  const desk = await open('/');
  try {
    await desk.evaluate(() => document.querySelectorAll('.sec.collapsed .sec-t').forEach(b => b.click()));
    assert.deepEqual(await desk.evaluate(audit), CLEAN, 'desktop, all sections open');
    assert.equal(await desk.getAttribute('#c', 'aria-label') !== null || await desk.getAttribute('#c', 'role') !== null, true, 'the canvas is described');
    assert.equal(await desk.getAttribute('.tools', 'role'), 'toolbar'); assert.equal(await desk.getAttribute('html', 'lang'), 'en');
    for (const id of ['tipVeil', 'sheet', 'veil']){ assert.equal(await desk.getAttribute('#' + id, 'role'), 'dialog'); assert.equal(await desk.getAttribute('#' + id, 'aria-modal'), 'true'); }
  } finally { await desk.closeAll(); }
  const phone = await open('/', { viewport: { width: 390, height: 800 }, hasTouch: true });
  try {
    assert.deepEqual(await phone.evaluate(audit), CLEAN, 'phone');
    for (const id of ['color', 'layers', 'wiggle', 'canvas', 'project', 'export', 'mint']){ await phone.click(`.mtab[data-panel=${id}]`); assert.deepEqual(await phone.evaluate(audit), CLEAN, 'phone panel ' + id); }
  } finally { await phone.closeAll(); }
  const g = await open('/gallery');
  try { await g.waitForFunction(() => document.getElementById('grid').dataset.loaded); assert.deepEqual(await g.evaluate(audit), CLEAN, 'gallery'); } finally { await g.closeAll(); }
});

test('keyboard: every tab stop shows a focus ring, and pressed buttons say so', async () => {
  const page = await open('/');
  try {
    const seen = [], bare = [];
    for (let i = 0; i < 90; i++){
      await page.keyboard.press('Tab');
      const r = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e); return { id: e.id || e.className || e.tagName, ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 }; });
      if (r){ seen.push(r.id); if (!r.ring) bare.push(r.id); }
    }
    assert.ok(new Set(seen).size > 25, 'the tab key reaches the controls: ' + new Set(seen).size); assert.deepEqual([...new Set(bare)], []);
    for (const id of ['galleryLink', 'tipBtn', 'symBtn', 'help']) assert.ok(seen.includes(id), id + ' is reachable by keyboard');
    // tools are toggle buttons with a pressed state a screen reader can read
    await page.keyboard.press('Escape'); await page.evaluate(() => document.activeElement && document.activeElement.blur()); await page.keyboard.press('e');
    assert.equal(await page.getAttribute('.tool[data-tool=eraser]', 'aria-pressed'), 'true'); assert.equal(await page.getAttribute('.tool[data-tool=pen]', 'aria-pressed'), 'false');
  } finally { await page.closeAll(); }
});

test('shortcut reference: opens from the button and the ? key, filters as you type, and typing never triggers a shortcut', async () => {
  const page = await open('/');
  try {
    await page.keyboard.press('?'); await page.waitForSelector('#sheet.open #keySearch');
    assert.equal(await page.textContent('#sheetTitle'), 'Shortcuts'); await page.waitForFunction(() => document.activeElement.id === 'keySearch', null, { timeout: 2000 });   // the search box takes focus
    const all = await page.$$eval('#keyList kbd', k => k.length); assert.ok(all >= 40, 'lists every shortcut and gesture: ' + all); assert.match(await page.textContent('#keyCount'), new RegExp('^' + all + ' shortcuts and gestures$'));
    const shown = () => page.$$eval('#keyList kbd', ks => ks.filter(k => !k.hidden).map(k => k.textContent + ' = ' + k.nextElementSibling.textContent));
    const tool = () => page.getAttribute('.tool[data-tool=pen]', 'aria-pressed');
    await page.keyboard.type('undo');
    assert.deepEqual(await shown(), ['Ctrl/⌘ Z = Undo', 'Two-finger tap = Undo']); assert.match(await page.textContent('#keyCount'), /^2 of \d+ match$/);
    assert.deepEqual(await page.$$eval('#keyList .h', hs => hs.filter(h => !h.hidden).map(h => h.textContent)), ['Drawing', 'Touch and stylus'], 'empty groups are hidden');
    await page.fill('#keySearch', 'erase'); assert.deepEqual(await shown(), ['E = Eraser']); assert.equal(await tool(), 'true', 'typing "e" in the box did not switch to the eraser');
    await page.fill('#keySearch', 'select all'); assert.deepEqual(await shown(), ['Ctrl/⌘ A = Select all on the layer']);
    await page.fill('#keySearch', 'zzzz'); assert.deepEqual(await shown(), []); assert.match(await page.textContent('#keyCount'), /^Nothing matches “zzzz”/);
    await page.fill('#keySearch', ''); assert.equal((await shown()).length, all);
    await page.keyboard.press('Escape'); assert.equal(await page.isVisible('#sheet'), false);
    // from the toolbar button, and focus returns to it afterwards
    await page.click('#help'); await page.waitForSelector('#sheet.open #keySearch'); assert.equal(await page.getAttribute('#help', 'aria-label'), 'Shortcuts and gestures');
    await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => document.activeElement.id), 'help');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
  // on a phone it fits the screen and the search box is a full-size target
  const phone = await open('/', { viewport: { width: 390, height: 800 }, hasTouch: true });
  try {
    await phone.click('#help'); await phone.waitForSelector('#sheet.open #keySearch');
    const box = await phone.$eval('#sheet .dlg', d => { const r = d.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }); assert.ok(box[0] >= 0 && box[1] >= 0 && box[2] <= 390 && box[3] <= 800);
    assert.ok((await phone.$eval('#keySearch', i => i.getBoundingClientRect().height)) >= 44);
    await phone.fill('#keySearch', 'pinch'); assert.equal(await phone.$$eval('#keyList kbd', ks => ks.filter(k => !k.hidden).length) >= 1, true);
  } finally { await phone.closeAll(); }
});

test('pages describe themselves to search engines and link previews', async () => {
  const page = await open('/');
  try {
    const meta = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('meta[name], meta[property]')].map(m => [m.getAttribute('name') || m.getAttribute('property'), m.content])));
    assert.match(await page.title(), /^ChainPainter · /); assert.ok(meta.description.length > 60 && meta.description.length < 170);
    assert.equal(meta['og:image'], 'https://www.chainpainter.app/og.png'); assert.equal(meta['twitter:card'], 'summary_large_image'); assert.equal(meta['og:url'], 'https://www.chainpainter.app/');
    assert.equal(await page.getAttribute('link[rel=canonical]', 'href'), 'https://www.chainpainter.app/'); assert.equal(await page.getAttribute('link[rel=icon]', 'href'), '/favicon.svg');
  } finally { await page.closeAll(); }
  const png = Buffer.from(await (await fetch(site.url + '/og.png')).arrayBuffer());
  assert.equal(png.readUInt32BE(16), 1200); assert.equal(png.readUInt32BE(20), 630); assert.ok(png.length < 300000, 'the card is small enough for every scraper');
  const robots = await (await fetch(site.url + '/robots.txt')).text(); assert.match(robots, /^User-agent: \*\nAllow: \/\n\nSitemap: https:\/\/www\.chainpainter\.app\/sitemap\.xml\n$/);
  const map = await fetch(site.url + '/sitemap.xml'); assert.match(map.headers.get('content-type'), /^application\/xml/);
  const xml = await map.text(); assert.ok(xml.includes('<loc>' + site.url + '/</loc>') && xml.includes('<loc>' + site.url + '/gallery</loc>'));
  assert.match(await (await fetch(site.url + '/favicon.svg')).text(), /^<svg /);
});
