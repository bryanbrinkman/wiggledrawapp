// The Select tool in the real editor: picking, marquee and lasso, handles, keyboard, clipboard, layers, frames.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, closeBrowser, stroke, svgOf, strokeCount, parity, pause, canvasBox, setInput, FREEZE } from '../helpers.mjs';

after(closeBrowser);
const strokes = (page, li = 0) => page.evaluate(li => window.__cp.S.layers[li].strokes.map(st => ({ pts: st.pts, size: st.size, g: st.g, f: st.f, k: st.k, color: st.color })), li);
const selected = page => page.evaluate(() => window.__cp.sel().length);
const histI = page => page.evaluate(() => window.__cp.hist.i);
const open = async (page, sec) => { if (await page.$eval(`[data-sec=${sec}]`, h => h.classList.contains('collapsed'))) await page.click(`[data-sec=${sec}] .sec-t`); };
async function drag(page, from, to, { mods = [], steps = 6 } = {}){
  const bb = await canvasBox(page), at = p => [bb.x + p[0] * bb.k, bb.y + p[1] * bb.k];
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.move(...at(from)); await page.mouse.down(); await page.mouse.move(...at(to), { steps }); await page.mouse.up();
  for (const m of mods) await page.keyboard.up(m);
  await page.waitForTimeout(60);
}
const click = (page, p, o) => drag(page, p, p, { ...o, steps: 1 });
// three separate strokes: a horizontal line, a vertical line and a rectangle
async function scene(page){
  await pause(page); await setInput(page, '#amp', '0');
  await stroke(page, [[100, 100], [200, 100]]);
  await stroke(page, [[300, 80], [300, 180]]);
  await page.click('.tool[data-tool=rect]'); await stroke(page, [[100, 300], [200, 380]]);
  await page.keyboard.press('v');
  assert.equal(await page.$eval('.tool[data-tool=select]', b => b.getAttribute('aria-pressed')), 'true', 'V picks the Select tool');
}

test('click selects, drag moves, undo restores; marquee, shift-click, select all, escape', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await scene(page);
    await click(page, [150, 101]); assert.equal(await selected(page), 1);
    assert.match(await page.textContent('#selCount'), /1 stroke selected/);
    const h = await histI(page);
    await drag(page, [150, 101], [190, 131]);
    assert.deepEqual((await strokes(page))[0].pts, [[140, 130], [240, 130]], 'moved by exactly the drag');
    assert.equal(await histI(page), h + 1, 'one undo step'); assert.equal(await selected(page), 1, 'still selected after the move');
    await page.keyboard.press('Control+z');
    assert.deepEqual((await strokes(page))[0].pts, [[100, 100], [200, 100]]);
    await click(page, [450, 450]); assert.equal(await selected(page), 0, 'clicking empty canvas lets go');
    await drag(page, [60, 60], [340, 200]); assert.equal(await selected(page), 2, 'marquee takes what it touches');
    await click(page, [150, 300], { mods: ['Shift'] }); assert.equal(await selected(page), 3, 'shift-click adds');
    await click(page, [300, 130], { mods: ['Shift'] }); assert.equal(await selected(page), 2, 'shift-click removes');
    await page.keyboard.press('Escape'); assert.equal(await selected(page), 0);
    await page.keyboard.press('Control+a'); assert.equal(await selected(page), 3);
    await drag(page, [400, 400], [480, 480], { mods: ['Shift'] }); assert.equal(await selected(page), 3, 'shift-marquee over nothing keeps the selection');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('handles: proportional and free scaling, one-axis scaling, rotation with snapping', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await scene(page);
    await click(page, [100, 340]);   // the rectangle: its geometry is 100,300 → 200,380
    const H = () => page.evaluate(() => window.__cp.handles()), by = (p, dx, dy) => [p[0] + dx, p[1] + dy];
    const box = await page.evaluate(() => window.__cp.selBox());
    assert.ok(box[0] < 100 && box[1] < 300 && box[2] > 200 && box[3] > 380, 'the box sits a little outside the art');
    const size = r => { const xs = r.pts.map(p => p[0]), ys = r.pts.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]; };
    // drag the bottom-right corner outward: proportional, the top-left corner stays put
    let h = await H(); await drag(page, h.se, by(h.se, 100, 80));
    let r = (await strokes(page))[2];
    assert.deepEqual(size(r), [100, 300, 200, 160], 'twice the size, proportions kept, opposite corner fixed');
    assert.equal(r.size, 12, 'line width scaled with it');
    await page.keyboard.press('Control+z');
    // Shift: free scaling
    h = await H(); await drag(page, h.se, by(h.se, 100, 0), { mods: ['Shift'] });
    r = (await strokes(page))[2]; assert.deepEqual(size(r), [100, 300, 200, 80], 'only the width changed');
    await page.keyboard.press('Control+z');
    // Alt: about the centre
    h = await H(); await drag(page, h.se, by(h.se, 50, 40), { mods: ['Alt'] });
    r = (await strokes(page))[2]; assert.deepEqual(size(r), [50, 260, 200, 160], 'grew evenly around its centre');
    await page.keyboard.press('Control+z');
    // right edge handle: one axis
    h = await H(); await drag(page, h.e, by(h.e, -50, 0));
    r = (await strokes(page))[2]; assert.deepEqual(size(r), [100, 300, 50, 80]);
    await page.keyboard.press('Control+z');
    // rotation handle sits above the top edge; Shift holds it to 15° steps, so a rough quarter turn is exact
    h = await H(); await drag(page, h.rot, [238, 345], { mods: ['Shift'], steps: 12 });
    r = (await strokes(page))[2]; assert.deepEqual(size(r), [110, 290, 80, 100], 'a quarter turn about its centre');
    assert.ok(await parity(page) < 0.4, 'canvas still matches the export');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('keyboard: nudge, duplicate, group, restack, delete; typing in a field is left alone', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await scene(page);
    await click(page, [150, 101]);
    const h = await histI(page);
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowDown');
    assert.deepEqual((await strokes(page))[0].pts, [[102, 110], [202, 110]]);
    assert.equal(await histI(page), h + 1, 'a run of nudges is one undo step');
    await page.waitForTimeout(900);
    await page.keyboard.press('Control+d');
    assert.equal(await strokeCount(page), 4); assert.equal(await selected(page), 1);
    assert.deepEqual((await strokes(page))[1].pts, [[114, 122], [214, 122]], 'the copy sits just above the original, offset');
    await page.keyboard.press('Control+z'); assert.equal(await strokeCount(page), 3);
    // group the two lines, then one click selects both
    await drag(page, [60, 60], [340, 200]); await page.keyboard.press('Control+g');
    await page.keyboard.press('Escape'); await click(page, [300, 150]); assert.equal(await selected(page), 2, 'a group selects together');
    await page.keyboard.press('Control+Shift+g'); await page.keyboard.press('Escape'); await click(page, [300, 150]); assert.equal(await selected(page), 1, 'ungrouped');
    // restack: the vertical line (index 1) goes to the front
    await page.keyboard.press('Control+]');
    assert.deepEqual((await strokes(page))[2].pts, [[300, 80], [300, 180]]);
    await page.keyboard.press('Control+Shift+[');
    assert.deepEqual((await strokes(page))[0].pts, [[300, 80], [300, 180]]);
    // typing in the title field: shortcuts stay out of the way
    await open(page, 'project'); await page.click('#tokName'); await page.keyboard.type('pvg'); await page.keyboard.press('Backspace'); await page.keyboard.press('Control+a');
    assert.equal(await page.inputValue('#tokName'), 'pv'); assert.equal(await strokeCount(page), 3); assert.equal(await selected(page), 1);
    assert.equal(await page.$eval('.tool[data-tool=select]', b => b.getAttribute('aria-pressed')), 'true', 'no tool change while typing');
    await page.locator('#c').focus().catch(() => {}); await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Delete'); assert.equal(await strokeCount(page), 2); assert.equal(await selected(page), 0);
    await page.keyboard.press('Control+z'); assert.equal(await strokeCount(page), 3);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('copy, cut and paste with the keyboard; buttons flip and rotate', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await scene(page);
    await click(page, [150, 101]);
    await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
    assert.equal(await strokeCount(page), 4); assert.deepEqual((await strokes(page))[3].pts, [[112, 112], [212, 112]]);
    await page.keyboard.press('Control+v'); assert.deepEqual((await strokes(page))[4].pts, [[124, 124], [224, 124]], 'each paste steps further');
    await page.keyboard.press('Control+x'); assert.equal(await strokeCount(page), 4, 'cut removes the selection');
    await page.keyboard.press('Control+v'); assert.equal(await strokeCount(page), 5);
    // buttons
    await page.keyboard.press('Escape'); await click(page, [300, 130]);
    await page.click('#selRotR'); assert.deepEqual((await strokes(page))[1].pts, [[350, 130], [250, 130]], 'quarter turn clockwise about its centre');
    await page.click('#selFlipH'); assert.deepEqual((await strokes(page))[1].pts, [[250, 130], [350, 130]]);
    await page.click('#selRotL'); await page.click('#selFlipV'); assert.deepEqual((await strokes(page))[1].pts, [[300, 80], [300, 180]]);
    await page.click('#selDup'); await page.click('#selDel'); assert.equal(await strokeCount(page), 5);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('layers: lock, all-layers selection, move to another layer', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await scene(page); await open(page, 'layers');
    await page.click('#addLayer'); await page.click('.tool[data-tool=pen]'); await stroke(page, [[400, 400], [460, 460]]);
    await page.keyboard.press('v');
    await page.keyboard.press('Control+a'); assert.equal(await selected(page), 1, 'only the current layer');
    await page.click('#selAcross'); await page.keyboard.press('Control+a'); assert.equal(await selected(page), 4, 'every unlocked layer');
    // lock the top layer: it drops out of the selection and cannot be drawn on
    await page.click('#lockLayer'); assert.equal(await selected(page), 3);
    await click(page, [430, 430]); assert.equal(await selected(page), 0, 'a locked stroke cannot be picked');
    await page.click('.tool[data-tool=pen]'); await stroke(page, [[20, 20], [60, 60]]); assert.equal(await strokeCount(page), 4, 'a locked layer cannot be drawn on');
    await page.click('#lockLayer'); await page.keyboard.press('v');
    // move a stroke from layer 1 to layer 2
    await click(page, [150, 101]); await page.selectOption('#selTo', '1');
    assert.equal((await strokes(page, 0)).length, 2); assert.equal((await strokes(page, 1)).length, 2);
    assert.equal(await page.evaluate(() => window.__cp.S.active), 1); assert.equal(await selected(page), 1);
    await page.keyboard.press('Control+z'); assert.equal((await strokes(page, 0)).length, 3);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('lasso, snapping, and frame scopes', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await scene(page);
    await page.click('#selLasso'); assert.equal(await page.textContent('#selLasso'), 'Lasso');
    // a loop around the vertical line only
    const bb = await canvasBox(page), at = p => [bb.x + p[0] * bb.k, bb.y + p[1] * bb.k];
    await page.mouse.move(...at([270, 60])); await page.mouse.down();
    for (const p of [[340, 60], [340, 200], [270, 200], [270, 62]]) await page.mouse.move(...at(p), { steps: 4 });
    await page.mouse.up(); await page.waitForTimeout(60);
    assert.equal(await selected(page), 1); await page.click('#selLasso');
    // snapping: its centre (300,130) dragged near the canvas centre lands exactly on it
    await drag(page, [300, 130], [253, 259]);
    assert.deepEqual((await strokes(page))[1].pts, [[256, 206], [256, 306]], 'snapped to the centre lines');
    await page.keyboard.press('Control+z');
    await page.click('#selSnap'); await click(page, [300, 130]); await drag(page, [300, 130], [253, 259]);
    assert.deepEqual((await strokes(page))[1].pts, [[253, 209], [253, 309]], 'no snapping when it is off');
    // frames: draw on frame 1, duplicate the frame, then move "the same element on every frame"
    await open(page, 'layers'); await page.click('#animMode');
    await page.click('.tool[data-tool=pen]'); await stroke(page, [[40, 440], [120, 440]]);
    await page.click('#frDup'); await page.keyboard.press('v');
    const linked = (await strokes(page)).filter(s => s.k);
    assert.equal(linked.length, 2); assert.equal(linked[0].k, linked[1].k); assert.deepEqual(linked.map(s => s.f), [0, 1]);
    assert.equal(await page.$eval('#selScopeRow', r => r.hidden), false, 'the scope choice appears in frame-by-frame mode');
    await click(page, [80, 440]); await page.selectOption('#selScope', 'linked'); await page.keyboard.press('Shift+ArrowUp');
    assert.deepEqual((await strokes(page)).filter(s => s.k).map(s => s.pts[0]), [[40, 430], [40, 430]], 'both frames moved');
    await page.waitForTimeout(900); await page.selectOption('#selScope', 'frame'); await page.keyboard.press('Shift+ArrowUp');
    assert.deepEqual((await strokes(page)).filter(s => s.k).map(s => s.pts[0]), [[40, 430], [40, 420]], 'only the current frame moved');
    assert.ok(await parity(page) < 0.5);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('symmetric strokes stay compact when moved, and the overlay never reaches an export', async () => {
  const page = await openApp({ init: FREEZE });
  try {
    await pause(page); await setInput(page, '#amp', '0');
    await page.click('#symBtn'); await page.click('.symmode[data-mode=quad]'); await page.click('#symClose');
    await stroke(page, [[300, 100], [340, 150]]);
    await page.keyboard.press('v'); await click(page, [192, 412 - 25]);   // click one of the mirrored copies
    assert.equal(await selected(page), 1);
    await drag(page, [192, 387], [212, 367]);
    const st = await page.evaluate(() => window.__cp.S.layers[0].strokes[0]);
    assert.equal(st.sym.length, 3, 'still one stroke with three copies'); assert.deepEqual(st.pts, [[320, 80], [360, 130]]);
    const svg = await svgOf(page);
    assert.equal((svg.match(/<use /g) || []).length, 2); assert.ok(!/ff5c3a|1f6bff/.test(svg), 'no handle or guide colours in the export');
    assert.ok(await parity(page) > 0.05, 'the box and handles are on screen');
    await page.keyboard.press('Escape'); assert.ok(await parity(page) < 0.4, 'and gone once nothing is selected');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});
