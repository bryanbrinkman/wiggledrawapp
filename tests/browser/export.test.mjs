// Downloads (SVG, PNG, GIF, project file), share links, the read-only viewer and Remix.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openApp, closeBrowser, stroke, svgOf, strokeCount, browser, offline, APP_URL } from '../helpers.mjs';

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
    assert.equal(doc.app, 'chainpainter'); assert.equal(doc.v, 3); assert.equal(doc.layers[0].strokes.length, 2);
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
