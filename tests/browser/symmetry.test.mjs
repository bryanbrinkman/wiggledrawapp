// Symmetry brush in the editor: live copies, one undo step, guides that never export, a draggable centre.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, closeBrowser, stroke, svgOf, strokeCount, parity, pause, canvasBox, setInput, FREEZE } from '../helpers.mjs';

after(closeBrowser);
const uses = svg => (svg.match(/<use /g) || []).length;
const pickMode = async (page, mode) => { if (await page.$eval('#symPop', p => p.hidden)) await page.click('#symBtn'); await page.click(`.symmode[data-mode=${mode}]`); };
const closePop = async page => { if (!(await page.$eval('#symPop', p => p.hidden))) await page.click('#symClose'); };
const px = (page, x, y) => page.evaluate(([x, y]) => { const c = document.getElementById('c'), k = c.width / window.ChainPainter.size().w; const d = c.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data; return [d[0], d[1], d[2]]; }, [x, y]);
const dark = c => c[0] + c[1] + c[2] < 200;

test('every mode draws its copies, exports them as references, and undoes as one step', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await pause(page); await setInput(page, '#amp', '0');
    const images = { h: 2, v: 2, quad: 4, diag: 2, radial: 6, kaleido: 12 }, refs = { h: 1, v: 1, quad: 2, diag: 1, radial: 3, kaleido: 4 };
    for (const mode of Object.keys(images)){
      await pickMode(page, mode); await closePop(page);
      await page.evaluate(() => { const c = window.__cp; c.S.layers.forEach(L => { L.strokes = []; }); c.hist.reset(c.S); });   // a clean slate for each mode
      const before = await page.evaluate(() => window.__cp.hist.i);
      await stroke(page, [[300, 120], [340, 160], [320, 215]]);
      assert.equal(await strokeCount(page), 1, mode + ': one stroke object');
      assert.equal(await page.evaluate(() => window.__cp.hist.i), before + 1, mode + ': one history step');
      const info = await page.evaluate(() => { const st = window.__cp.S.layers[0].strokes[0]; return { copies: (st.sym || []).length + 1, frozen: Object.isFrozen(st) }; });
      assert.equal(info.copies, images[mode], mode + ': image count');
      const svg = await svgOf(page);
      assert.equal(uses(svg), refs[mode], mode + ': references in the export');
      assert.equal((svg.match(/<path /g) || []).length, 1, mode + ': path data written once');
      await page.evaluate(() => { window.__cpGuides = document.getElementById('symGuides').getAttribute('aria-pressed'); });
      if (await page.evaluate(() => window.__cpGuides === 'true')){ await page.click('#symBtn'); await page.click('#symGuides'); await closePop(page); }
      assert.ok(await parity(page) < 0.4, mode + ': canvas matches export');
      await page.click('#symBtn'); await page.click('#symGuides'); await closePop(page);   // guides back on
      await page.click('#undo'); await page.waitForTimeout(40);
      assert.equal(await strokeCount(page), 0, mode + ': undo removes every copy');
      await page.click('#redo'); await page.waitForTimeout(40);
      assert.equal(await strokeCount(page), 1);
    }
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('copies show while the stroke is still being drawn', async () => {
  const page = await openApp();
  try {
    await pause(page); await setInput(page, '#amp', '0'); await setInput(page, '#size', '12');
    await pickMode(page, 'h'); await page.click('#symGuides'); await closePop(page);
    const bb = await canvasBox(page);
    await page.mouse.move(bb.x + 100 * bb.k, bb.y + 100 * bb.k); await page.mouse.down(); await page.mouse.move(bb.x + 100 * bb.k, bb.y + 300 * bb.k, { steps: 6 });
    await page.waitForTimeout(120);   // pointer still down
    assert.ok(dark(await px(page, 100, 200)), 'the stroke itself'); assert.ok(dark(await px(page, 412, 200)), 'its mirror image, before the pointer is lifted');
    assert.equal(await strokeCount(page), 0, 'nothing is committed yet');
    await page.mouse.up(); await page.waitForTimeout(80);
    assert.equal(await strokeCount(page), 1);
  } finally { await page.closeAll(); }
});

test('guides are on screen only; the centre handle drags, snaps and resets', async () => {
  const page = await openApp();
  try {
    await pause(page);
    await pickMode(page, 'quad'); await closePop(page);
    const orange = c => c[0] > 200 && c[1] < 140 && c[2] < 110;
    await page.evaluate(() => window.__cp.draw());
    assert.ok(orange(await px(page, 256, 256)) || (await px(page, 256, 256)).every(v => v > 240), 'the handle sits on the centre');
    // somewhere along the vertical guide there are orange dashes
    let seen = false; for (let y = 40; y < 200 && !seen; y += 1) for (const x of [255, 255.5, 256, 256.5]) seen = seen || orange(await px(page, x, y));
    assert.ok(seen, 'guide line is drawn on the canvas');
    assert.ok(!(await svgOf(page)).includes('ff5c3a'), 'and is absent from the export');
    // drag the handle
    const bb = await canvasBox(page);
    await page.mouse.move(bb.x + 256 * bb.k, bb.y + 256 * bb.k); await page.mouse.down(); await page.mouse.move(bb.x + 150 * bb.k, bb.y + 120 * bb.k, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(60);
    assert.equal(await strokeCount(page), 0, 'dragging the handle does not draw');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('chainpainter:sym'))).then(s => [s.cx, s.cy]), [150, 120]);
    await stroke(page, [[170, 100], [200, 110]]);
    const st = await page.evaluate(() => window.__cp.S.layers[0].strokes[0]);
    assert.deepEqual(st.sym[0], [-1, 0, 0, 1, 300, 0], 'new strokes mirror about the moved centre');
    // dragging back near the middle snaps to it
    await page.mouse.move(bb.x + 150 * bb.k, bb.y + 120 * bb.k); await page.mouse.down(); await page.mouse.move(bb.x + 258 * bb.k, bb.y + 254 * bb.k, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(60);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('chainpainter:sym'))).then(s => [s.cx, s.cy]), [null, null]);
    // reset button
    await page.mouse.move(bb.x + 256 * bb.k, bb.y + 256 * bb.k); await page.mouse.down(); await page.mouse.move(bb.x + 400 * bb.k, bb.y + 400 * bb.k, { steps: 3 }); await page.mouse.up();
    await page.click('#symBtn'); assert.equal(await page.$eval('#symReset', b => b.disabled), false);
    await page.click('#symReset'); assert.equal(await page.$eval('#symReset', b => b.disabled), true);
    // hide guides: nothing orange left on the canvas
    await page.click('#symGuides'); await closePop(page); await page.evaluate(() => window.__cp.draw());
    let any = false; for (let y = 20; y < 500 && !any; y += 3) for (const x of [255, 255.5, 256, 256.5]) any = any || orange(await px(page, x, y));
    assert.ok(!any, 'guides hidden');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('symmetry works with shapes, eraser, fill, frames, glitch and opacity, and the popover is keyboard friendly', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await pause(page); await setInput(page, '#amp', '0');
    await page.keyboard.press('y'); assert.equal(await page.$eval('#symBtn', b => b.getAttribute('aria-pressed')), 'true', 'Y turns symmetry on');
    await pickMode(page, 'kaleido'); await setInput(page, '#symN', '4'); await page.click('#symGuides');
    assert.match(await page.textContent('#symHint'), /8 images/);
    await page.keyboard.press('Escape'); assert.equal(await page.$eval('#symPop', p => p.hidden), true, 'Escape closes the popover');
    await page.click('.tool[data-tool=rect]'); await stroke(page, [[290, 60], [350, 120]]);
    await page.click('.tool[data-tool=ellipse]'); await stroke(page, [[300, 150], [340, 200]]);
    await page.click('.tool[data-tool=fill]'); await page.click('#palette .swatch[data-color="#ffe600"]'); await stroke(page, [[320, 90], [320, 90]]);
    await page.click('.tool[data-tool=eraser]'); await stroke(page, [[280, 90], [360, 92]]);
    assert.equal(await strokeCount(page), 4);
    assert.ok(await page.evaluate(() => window.__cp.S.layers[0].strokes.every(st => st.sym && st.sym.length === 7)), 'shapes, the fill and the eraser all carry the symmetry');
    assert.ok(await parity(page) < 0.5, 'canvas matches export');
    for (const s of ['layers']) if (await page.$eval(`[data-sec=${s}]`, h => h.classList.contains('collapsed'))) await page.click(`[data-sec=${s}] .sec-t`);
    await page.click('#glitchLayer'); await setInput(page, '#layerOpacity', '60');
    assert.ok(await parity(page) < 0.6, 'with glitch and opacity too');
    await page.click('#animMode'); await page.click('.tool[data-tool=pen]'); await stroke(page, [[300, 300], [330, 340]]);
    const tagged = await page.evaluate(() => window.__cp.S.layers[0].strokes.at(-1));
    assert.equal(tagged.f, await page.evaluate(() => window.__cp.S.cur)); assert.equal(tagged.sym.length, 7, 'a frame-specific stroke keeps its copies');
    assert.ok(await parity(page) < 0.6, 'frame-by-frame');
    await page.keyboard.press('y'); assert.equal(await page.$eval('#symBtn', b => b.getAttribute('aria-pressed')), 'false', 'Y turns it off again');
    await stroke(page, [[60, 400], [90, 430]]);
    assert.equal(await page.evaluate(() => window.__cp.S.layers[0].strokes.at(-1).sym), undefined, 'strokes drawn with symmetry off are plain');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});
