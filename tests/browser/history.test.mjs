// Undo / redo across every kind of change, with committed strokes frozen so an in-place edit would throw.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, closeBrowser, stroke, svgOf, strokeCount, setInput, FREEZE } from '../helpers.mjs';

after(closeBrowser);
const state = page => page.evaluate(() => ({ svg: window.ChainPainter.svg(), layers: window.__cp.S.layers.map(L => L.name + ':' + L.strokes.length), frames: window.__cp.S.frames, w: window.__cp.S.w, bg: window.__cp.S.bg, i: window.__cp.hist.i, n: window.__cp.hist.stack.length }));
const undo = async page => { await page.click('#undo'); await page.waitForTimeout(40); };
const redo = async page => { await page.click('#redo'); await page.waitForTimeout(40); };
const ok = async page => { await page.click('#dlgOk'); await page.waitForTimeout(80); };

test('every kind of change is one undo step and redo replays it exactly', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    for (const s of ['layers', 'wiggle', 'canvas']) if (await page.$eval(`[data-sec=${s}]`, h => h.classList.contains('collapsed'))) await page.click(`[data-sec=${s}] .sec-t`);
    const steps = [];   // [label, action]
    const add = (label, fn) => steps.push([label, fn]);
    add('pen stroke', () => stroke(page, [[100, 100], [200, 180], [300, 120]]));
    add('rectangle', async () => { await page.click('.tool[data-tool=rect]'); await stroke(page, [[80, 220], [240, 360]]); });
    add('second stroke that crosses it', async () => { await page.click('.tool[data-tool=pen]'); await stroke(page, [[160, 200], [160, 400]]); });
    add('fill bucket', async () => { await page.click('.tool[data-tool=fill]'); await page.click('#palette .swatch[data-color="#ff2a2a"]'); await stroke(page, [[110, 300], [110, 300]]); });
    add('recolour that fill', async () => { await page.click('#palette .swatch[data-color="#1f6bff"]'); await stroke(page, [[110, 300], [110, 300]]); });
    add('eraser', async () => { await page.click('.tool[data-tool=eraser]'); await stroke(page, [[90, 110], [320, 130]]); });
    add('move layer by drag', async () => { await page.click('.tool[data-tool=move]'); await stroke(page, [[200, 200], [240, 230]]); });
    add('nudge with arrow keys (three presses, one step)', async () => { for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight'); await page.waitForTimeout(900); });
    add('add layer', () => page.click('#addLayer'));
    add('stroke on the new layer', async () => { await page.click('.tool[data-tool=pen]'); await stroke(page, [[300, 300], [420, 420]]); });
    add('layer opacity', () => setInput(page, '#layerOpacity', '40'));
    add('glitch on', () => page.click('#glitchLayer'));
    add('reorder layers', () => page.click('#layerDown'));
    add('wiggle amount', () => setInput(page, '#amp', '5'));
    add('speed', () => setInput(page, '#fps', '12'));
    add('frame count', () => setInput(page, '#frames', '5'));
    add('paper colour', () => setInput(page, '#bg', '#ffe600'));
    add('frame-by-frame on', () => page.click('#animMode'));
    add('stroke on frame 1 only', () => stroke(page, [[60, 60], [120, 60]]));
    add('duplicate frame', () => page.click('#frDup'));
    add('add frame', () => page.click('#frAdd'));
    add('delete frame', () => page.click('#frDel'));
    add('clear layer', async () => { await page.click('#clear'); await ok(page); });
    add('delete layer', async () => { await page.click('#delLayer'); if (await page.$eval('#veil', v => v.classList.contains('open'))) await ok(page); });
    add('canvas size (scales the drawing, with confirmation)', async () => { await page.selectOption('#dims', '640,480'); await ok(page); });

    const seen = [await state(page)];
    for (const [label, fn] of steps){
      await fn(); await page.waitForTimeout(60);
      const s = await state(page);
      assert.equal(s.i, seen.length, label + ': should add exactly one history step (index ' + s.i + ')');
      seen.push(s);
    }
    assert.deepEqual(page.errors, []);
    // walk all the way back, checking each state on the way
    for (let k = seen.length - 2; k >= 0; k--){
      await undo(page); const s = await state(page);
      assert.equal(s.svg, seen[k].svg, 'undo of "' + steps[k][0] + '" restores the export');
      assert.deepEqual(s.layers, seen[k].layers, 'undo of "' + steps[k][0] + '" restores the layers');
    }
    assert.equal(await page.$eval('#undo', b => b.disabled), true);
    // and forward again
    for (let k = 1; k < seen.length; k++){
      await redo(page); const s = await state(page);
      assert.equal(s.svg, seen[k].svg, 'redo of "' + steps[k - 1][0] + '" replays the export');
    }
    assert.equal(await page.$eval('#redo', b => b.disabled), true);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('a new change after undo drops the redo branch; keyboard shortcuts work', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await stroke(page, [[50, 50], [150, 150]]); await stroke(page, [[50, 150], [150, 50]]); await stroke(page, [[200, 50], [200, 150]]);
    assert.equal(await strokeCount(page), 3);
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); assert.equal(await strokeCount(page), 1);
    await page.keyboard.press('Control+Shift+z'); assert.equal(await strokeCount(page), 2);
    await stroke(page, [[300, 300], [350, 350]]);
    assert.equal(await strokeCount(page), 3); assert.equal(await page.$eval('#redo', b => b.disabled), true);
    const before = await svgOf(page);
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+Shift+z');
    assert.equal(await svgOf(page), before);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('history shares strokes between states instead of copying the drawing', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    for (let i = 0; i < 12; i++) await stroke(page, [[40 + i * 30, 60], [60 + i * 30, 400]], { steps: 2, wait: 40 });
    const info = await page.evaluate(() => { const h = window.__cp.hist; const objs = new Set(); for (const s of h.stack) for (const L of s.layers) for (const st of L.strokes) objs.add(st); return { states: h.stack.length, strokeObjects: objs.size, slots: h.slots }; });
    assert.equal(info.states, 13);
    assert.equal(info.strokeObjects, 12, 'each stroke exists once however many states hold it');
    assert.equal(info.slots, 78, '0+1+…+12 references, nothing else');
  } finally { await page.closeAll(); }
});

test('the frame loop sleeps when nothing moves: paused or idle schedules no animation frames', async () => {
  const { openApp, stroke, strokeCount } = await import('../helpers.mjs');
  const page = await openApp({ init: { fn: () => { const r = window.requestAnimationFrame.bind(window); window.__raf = 0; window.requestAnimationFrame = f => { window.__raf++; return r(f); }; } } });
  try {
    const count = async ms => { await page.evaluate(() => { window.__raf = 0; }); await page.waitForTimeout(ms); return page.evaluate(() => window.__raf); };
    assert.ok(await count(500) > 10, 'playing: frames are scheduled');
    await page.click('#play'); await page.waitForTimeout(100);
    assert.equal(await count(600), 0, 'paused: none');
    await stroke(page, [[100, 100], [300, 300]]); await page.waitForTimeout(100);
    assert.equal(await strokeCount(page), 1); assert.equal(await count(600), 0, 'idle after drawing: none');
    const ink = await page.evaluate(() => { const c = document.getElementById('c'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i] < 80) n++; return n; });
    assert.ok(ink > 50, 'the stroke was still painted');
    await page.click('#play'); const a = await page.evaluate(() => window.__cp.frame); await page.waitForTimeout(260);
    assert.notEqual(await page.evaluate(() => window.__cp.frame), a, 'playing again advances the frame'); assert.ok(await count(400) > 10);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});
