// Downloads (SVG, PNG, GIF, project file), share links, the read-only viewer and Remix.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openApp, closeBrowser, stroke, svgOf, strokeCount, browser, offline, APP_URL, FREEZE, saved, setInput } from '../helpers.mjs';

after(closeBrowser);
const open = async (page, sec) => { if (await page.$eval(`[data-sec=${sec}]`, h => h.classList.contains('collapsed'))) await page.click(`[data-sec=${sec}] .sec-t`); };
const download = async (page, click) => { const [dl] = await Promise.all([page.waitForEvent('download'), click()]); return { name: dl.suggestedFilename(), bytes: readFileSync(await dl.path()) }; };

test('SVG, PNG, GIF and project downloads', async () => {
  const page = await openApp();
  try {
    await stroke(page, [[100, 100], [300, 200], [200, 380]]); await stroke(page, [[60, 400], [420, 440]]);
    await open(page, 'export'); await open(page, 'project');
    await page.fill('#tokName', 'My Cat');
    const svg = await download(page, () => page.click('#download'));
    assert.equal(svg.name, 'My Cat.svg'); assert.equal(svg.bytes.toString(), await svgOf(page));
    const png = await download(page, () => page.click('#dlPng'));
    assert.equal(png.name, 'My Cat.png'); assert.deepEqual([...png.bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const gif = await download(page, () => page.click('#dlGif'));
    assert.equal(gif.name, 'My Cat.gif'); assert.equal(gif.bytes.subarray(0, 6).toString(), 'GIF89a');
    assert.equal(gif.bytes.readUInt16LE(6), 1024); assert.ok(gif.bytes.includes(Buffer.from('NETSCAPE2.0')), 'animated GIF loops');
    const proj = await download(page, async () => { await page.click('#saveProj'); await page.click('#dlgOk'); });
    const doc = JSON.parse(proj.bytes.toString());
    assert.equal(doc.app, 'chainpainter'); assert.equal(doc.v, 4); assert.equal(doc.layers[0].strokes.length, 2);
    assert.ok(Number.isInteger(doc.layers[0].strokes[0].j), 'strokes carry a stable wobble seed');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('a share link opens read-only, plays the same drawing, and Remix makes it editable', async () => {
  const page = await openApp();
  try {
    await stroke(page, [[100, 100], [300, 300]]); await stroke(page, [[300, 100], [100, 300]]);
    const svg = await svgOf(page), url = await page.evaluate(() => window.__cp.shareURL());
    assert.match(url, /#v=1\.[A-Za-z0-9_-]+$/);
    const b = await browser(), ctx = await b.newContext({ viewport: { width: 1200, height: 900 } }); await offline(ctx); const view = await ctx.newPage();
    const errors = []; view.on('pageerror', e => errors.push(e.message));
    await view.goto(url); await view.waitForTimeout(500);
    assert.equal(await view.evaluate(() => document.body.classList.contains('view')), true, 'viewer mode');
    assert.equal(await svgOf(view), svg, 'the link reproduces the export exactly');
    const before = await strokeCount(view);
    const bb = await view.locator('#c').boundingBox(); await view.mouse.move(bb.x + 50, bb.y + 50); await view.mouse.down(); await view.mouse.move(bb.x + 150, bb.y + 150, { steps: 3 }); await view.mouse.up();
    assert.equal(await strokeCount(view), before, 'the viewer cannot draw');
    await view.click('#remix'); await view.waitForTimeout(300);
    assert.equal(await view.evaluate(() => document.body.classList.contains('view')), false);
    assert.equal(view.url(), APP_URL, 'the link data is dropped from the address');
    const b2 = await view.locator('#c').boundingBox();   // the layout changes when the editor chrome appears
    await view.mouse.move(b2.x + 50, b2.y + 50); await view.mouse.down(); await view.mouse.move(b2.x + 150, b2.y + 150, { steps: 3 }); await view.mouse.up(); await view.waitForTimeout(150);
    assert.equal(await strokeCount(view), before + 1, 'after Remix you can draw');
    assert.deepEqual(errors, []); await ctx.close();
  } finally { await page.closeAll(); }
});

test('the mint box and the size meter are present and quiet', async () => {
  const page = await openApp();
  try {
    assert.ok(await page.$('#mintbox'), 'mint module mounted');
    assert.match(await page.textContent('#budgetOut'), /KB \/ 48 KB · 1 txn to mint/);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('export preview: the real file, its size against the limits, and a non-destructive optimisation compare', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await setInput(page, '#amp', '0');   // a still picture, so the two renders can be compared pixel for pixel
    // long, densely sampled, gently curving lines give the optimiser something to remove
    await page.evaluate(() => { const S = window.__cp.S; S.layers[0].strokes = S.layers[0].strokes.concat(Array.from({ length: 30 }, (_, k) => ({ color: '#161616', size: 4, j: 9000 + k, pts: Array.from({ length: 160 }, (_, i) => [20 + i * 3, 40 + k * 14 + Math.round(24 * Math.sin(i / 40 + k / 5))]) }))); window.__cp.change(); });
    const before = await svgOf(page), bytes = Buffer.byteLength(before), layersBefore = await page.evaluate(() => window.__cp.S.layers.map(L => L.strokes.length));
    await open(page, 'export'); await page.click('#exportCheck');
    await page.waitForFunction(() => { const i = document.getElementById('xpImgA'); return i && i.complete && i.naturalWidth > 0; });
    // the preview is the export itself, rendered by the browser as an image
    const src = await page.$eval('#xpImgA', i => i.src); assert.equal(Buffer.from(src.split(',')[1], 'base64').toString(), before);
    const facts = await page.$eval('#xpFacts', d => d.textContent);
    assert.ok(facts.includes(bytes.toLocaleString('en-US') + ' bytes'), 'exact size shown: ' + facts.slice(0, 80));
    assert.match(facts, /4 KB one transaction · 48 KB two transactions · 96 KB maximum/); assert.match(facts, /Estimated cost.*gas.*on Ethereum/); assert.match(facts, /no scripts, no external files/);
    assert.equal(await page.$eval('#xp', x => x.classList.contains('single')), true); assert.equal(await page.$eval('#xpApply', b => b.hidden), true);
    assert.match(await page.$eval('#xpWarn', w => w.textContent), /identical, byte for byte/);
    // choose a level: an optimised copy appears next to the original, the drawing itself is untouched
    await page.selectOption('#xpLevel', '2');
    await page.waitForFunction(() => { const i = document.getElementById('xpImgB'); return i.complete && i.naturalWidth > 0; });
    const opt = Buffer.from((await page.$eval('#xpImgB', i => i.src)).split(',')[1], 'base64').toString();
    assert.ok(Buffer.byteLength(opt) < bytes * 0.7, `optimised is smaller: ${Buffer.byteLength(opt)} vs ${bytes}`);
    assert.match(await page.$eval('#xpFigB figcaption', c => c.textContent), /% smaller/);
    assert.equal(await svgOf(page), before, 'previewing changes nothing');
    // the optimised picture still looks like the original
    // (compared at 1/8 scale, so a line that moved by a canvas unit or two still counts as the same picture)
    const diff = await page.evaluate(() => { const px = id => { const i = document.getElementById(id), c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, 64, 64); return g.getImageData(0, 0, 64, 64).data; };
      const a = px('xpImgA'), b = px('xpImgB'); let n = 0, ink = 0; for (let i = 0; i < a.length; i += 4){ if (a[i] < 200) ink++; if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 150) n++; } return { pct: n / (a.length / 4) * 100, ink }; });
    assert.ok(diff.ink > 300, 'the preview shows the drawing'); assert.ok(diff.pct < 3, 'optimised render stays close to the original: ' + diff.pct.toFixed(1) + '% of cells differ');
    // back to None hides it again; then apply it: one undo step
    await page.selectOption('#xpLevel', 'none'); assert.equal(await page.$eval('#xpFigB', f => f.hidden), true);
    await page.selectOption('#xpLevel', '2'); const depth = await page.evaluate(() => window.__cp.hist.i);
    await page.click('#xpApply');
    assert.equal(await svgOf(page), opt, 'the applied drawing exports exactly what was previewed');
    assert.deepEqual(await page.evaluate(() => window.__cp.S.layers.map(L => L.strokes.length)), layersBefore, 'no strokes removed, only points');
    assert.equal(await page.evaluate(() => window.__cp.hist.i), depth + 1);
    await page.waitForFunction(() => document.getElementById('xpImgA').src.length > 0);
    assert.equal(Buffer.from((await page.$eval('#xpImgA', i => i.src)).split(',')[1], 'base64').toString(), opt, 'the sheet now shows the new export');
    await page.keyboard.press('Escape'); await page.keyboard.press('Control+z');
    assert.equal(await svgOf(page), before, 'undo restores the original, byte for byte');
    // exporting is deterministic across reloads
    await saved(page); await page.reload(); await page.waitForFunction(() => window.__cpReady);
    assert.equal(await svgOf(page), before, 'same bytes after a reload');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('export preview warnings: empty canvas, hidden layers, size tiers and fit targets', async () => {
  const page = await openApp();
  try {
    await open(page, 'export'); await page.click('#exportCheck');
    assert.match(await page.$eval('#xpWarn', w => w.textContent), /Nothing is drawn yet/);
    await page.keyboard.press('Escape');
    // about 60 KB of freehand lines on two layers, one hidden
    await page.evaluate(() => { const S = window.__cp.S, mk = (k, off) => ({ color: '#2244cc', size: 3, j: off + k, pts: Array.from({ length: 150 }, (_, i) => [10 + i * 3, 12 + k * 6 + Math.round(4 * Math.sin(i / 2 + k))]) });
      S.layers[0].strokes = Array.from({ length: 34 }, (_, k) => mk(k, 100)); S.layers.push({ name: 'Hidden', visible: false, strokes: [mk(1, 900)] }); window.__cp.change(); });
    const bytes = Buffer.byteLength(await svgOf(page)); assert.ok(bytes > 48 * 1024 && bytes < 96 * 1024, 'fixture is in the red tier: ' + bytes);
    await page.click('#exportCheck');
    const warn = await page.$eval('#xpWarn', w => w.textContent);
    assert.match(warn, /Over 48 KB/); assert.match(warn, /1 hidden layer is left out/);
    assert.equal(await page.$eval('#xpMeter', m => m.dataset.tier), '2'); assert.match(await page.$eval('#xpFacts', d => d.textContent), /\d+ transactions: \d+ to store the image, then mint/);
    await page.selectOption('#xpLevel', 'fit48');
    const cap = await page.$eval('#xpFigB figcaption', c => c.textContent), kb = parseFloat(cap.match(/([\d.]+) KB/)[1]);
    assert.ok(kb <= 48, 'fits 48 KB: ' + cap); assert.equal(await page.$eval('#xpMeter', m => m.dataset.tier), '1'); assert.match(await page.$eval('#xpFacts', d => d.textContent), /Two transactions/);
    assert.equal(Buffer.byteLength(await svgOf(page)), bytes, 'still only a preview');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});
