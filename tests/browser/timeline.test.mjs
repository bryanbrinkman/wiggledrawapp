// The timeline in the real editor: thumbnails, selection, reordering, frame holds, playback modes, onion skin,
// keyboard, and what all of it does (and does not do) to the exports.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, closeBrowser, stroke, svgOf, frameParity, pause, canvasBox, setInput, FREEZE } from '../helpers.mjs';

after(closeBrowser);
const PHONE = { viewport: { width: 390, height: 780 }, context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } };
const TABLET = { viewport: { width: 820, height: 1180 }, context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } };
const st = page => page.evaluate(() => { const { S, TL } = window.__cp; return { frames: S.frames, cur: S.cur, hold: S.hold || null, loop: S.loop, playing: S.playing, sel: [...TL.sel].sort((a, b) => a - b), ink: S.layers[0].strokes.map(s => [s.j, s.f]) }; });
const histI = page => page.evaluate(() => window.__cp.hist.i);
const fr = (page, n) => page.locator('#frlist .fr').nth(n - 1);
const toastText = page => page.textContent('#toast');
const dl = async (page, fn) => { const [d] = await Promise.all([page.waitForEvent('download'), fn()]); return d; };
// Frame-by-frame mode with one distinct stroke on each of the first n frames (stroke seeds 1..n).
async function film(page, n = 3){
  await pause(page);
  await page.evaluate(n => {
    const { S } = window.__cp; S.anim = true; S.frames = Math.max(3, n); S.cur = 0; S.amp = 0;   // no wobble, so the tests know exactly where the ink is
    S.layers[0].strokes = Array.from({ length: n }, (_, f) => ({ color: '#161616', size: 8, pts: [[60 + f * 30, 80 + f * 70], [200, 60 + f * 70], [440 - f * 30, 110 + f * 70]], closed: false, sharp: false, j: f + 1, f }));
    document.body.classList.add('anim'); document.getElementById('animMode').setAttribute('aria-pressed', 'true');
    window.__cp.change(); window.__cp.seek(0); window.dispatchEvent(new Event('resize'));
  }, n);
  await fr(page, 1).click(); await page.waitForTimeout(350);
}
const inkOrder = async page => (await st(page)).ink.slice().sort((a, b) => a[1] - b[1]).map(x => x[0]);

test('thumbnails show each frame, the current frame is marked, and the counter gives frame and duration', async () => {
  const page = await openApp(); await film(page, 3);
  assert.equal(await page.locator('#frlist .fr').count(), 3);
  const thumbs = await page.$$eval('#frlist .fr canvas', cs => cs.map(c => c.toDataURL()));
  assert.equal(new Set(thumbs).size, 3, 'each thumbnail shows its own frame');
  assert.deepEqual(await page.$$eval('#frlist .fr', bs => bs.map(b => [b.getAttribute('aria-pressed'), b.getAttribute('aria-selected')])), [['true', 'true'], ['false', 'false'], ['false', 'false']]);
  assert.equal(await page.textContent('#tlInfo'), 'Frame 1 of 3 · 0.38 s');
  await fr(page, 2).click(); assert.equal((await st(page)).cur, 1); assert.equal(await page.textContent('#tlInfo'), 'Frame 2 of 3 · 0.38 s');
  // drawing on a frame updates its thumbnail and no other
  await stroke(page, [[80, 400], [300, 460], [430, 400]]); await page.waitForTimeout(400);
  const now = await page.$$eval('#frlist .fr canvas', cs => cs.map(c => c.toDataURL()));
  assert.equal(now[0], thumbs[0]); assert.notEqual(now[1], thumbs[1]); assert.equal(now[2], thumbs[2]);
  await page.click('#frNext'); assert.equal((await st(page)).cur, 2); await page.click('#frPrev'); await page.click('#frPrev'); assert.equal((await st(page)).cur, 0);
  // collapse and expand; the choice is remembered
  const h1 = (await page.locator('#framesBar').boundingBox()).height;
  await page.click('#tlFold'); assert.equal(await page.$eval('#tlBody', b => b.hidden), true); assert.ok((await page.locator('#framesBar').boundingBox()).height < h1 - 30);
  assert.equal(await page.evaluate(() => localStorage.getItem('chainpainter:tlFold')), '1');
  await page.click('#tlFold'); assert.equal(await page.$eval('#tlBody', b => b.hidden), false);
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('frames are reordered by dragging and by Alt+arrows; add, duplicate and delete; all of it undoes', async () => {
  const page = await openApp({ init: FREEZE }); await film(page, 3);
  const h0 = await histI(page);
  const a = await fr(page, 1).boundingBox(), c = await fr(page, 3).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(c.x + c.width - 3, c.y + c.height / 2, { steps: 8 });
  assert.equal(await page.$eval('.tl-drop', d => d.hidden), false, 'a marker shows where the frame will land');
  await page.mouse.up(); await page.waitForTimeout(80);
  assert.deepEqual(await inkOrder(page), [2, 3, 1], 'the first frame is now the last'); assert.equal((await st(page)).cur, 2); assert.equal(await histI(page), h0 + 1);
  await fr(page, 3).focus(); await page.keyboard.press('Alt+ArrowLeft');
  assert.deepEqual(await inkOrder(page), [2, 1, 3]); assert.equal((await st(page)).cur, 1);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  assert.deepEqual(await inkOrder(page), [1, 2, 3], 'undo puts them back');
  await fr(page, 2).click(); await page.click('#frDup');
  let s = await st(page); assert.equal(s.frames, 4); assert.equal(s.cur, 2); assert.deepEqual(await inkOrder(page), [1, 2, 2, 3]);
  await page.click('#frAdd'); s = await st(page); assert.equal(s.frames, 5); assert.equal(s.cur, 3); assert.deepEqual(s.ink.map(x => x[1]).sort(), [0, 1, 2, 4]);
  await page.click('#frDel'); s = await st(page); assert.equal(s.frames, 4, 'an empty frame goes without a question');
  await page.click('#frDel'); assert.match(await page.textContent('#dlgMsg'), /Delete frame 4 and its 1 stroke\?/); await page.click('#dlgOk');
  s = await st(page); assert.equal(s.frames, 3); assert.deepEqual(await inkOrder(page), [1, 2, 2]);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
  assert.deepEqual(await inkOrder(page), [1, 2, 3]); assert.equal((await st(page)).frames, 3);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+Shift+z');
  assert.equal((await st(page)).frames, 3); assert.deepEqual(await inkOrder(page), [1, 2, 2], 'redo replays them');
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('several frames: Shift and Ctrl select, then duplicate, copy, paste and delete together', async () => {
  const page = await openApp({ init: FREEZE }); await film(page, 4);
  await fr(page, 2).click(); await fr(page, 3).click({ modifiers: ['Shift'] });
  assert.deepEqual((await st(page)).sel, [1, 2]);
  assert.deepEqual(await page.$$eval('#frlist .fr', bs => bs.map(b => b.getAttribute('aria-selected'))), ['false', 'true', 'true', 'false']);
  await fr(page, 1).click({ modifiers: ['Control'] }); assert.deepEqual((await st(page)).sel, [0, 1, 2]);
  await fr(page, 1).click({ modifiers: ['Control'] }); assert.deepEqual((await st(page)).sel, [1, 2]);
  await page.click('#frDup');
  let s = await st(page); assert.equal(s.frames, 6); assert.deepEqual(await inkOrder(page), [1, 2, 3, 2, 3, 4]); assert.deepEqual(s.sel, [3, 4], 'the copies are selected');
  await fr(page, 4).focus(); await page.keyboard.press('Control+c'); assert.match(await toastText(page), /2 frames copied/);
  await fr(page, 1).click(); await fr(page, 1).focus(); await page.keyboard.press('Control+v');
  s = await st(page); assert.equal(s.frames, 8); assert.deepEqual(await inkOrder(page), [1, 2, 3, 2, 3, 2, 3, 4]); assert.deepEqual(s.sel, [1, 2]);
  await page.click('#frDel'); assert.match(await page.textContent('#dlgMsg'), /Delete frames 2 to 3 and their 2 strokes\?/); await page.click('#dlgOk');
  s = await st(page); assert.equal(s.frames, 6); assert.deepEqual(await inkOrder(page), [1, 2, 3, 2, 3, 4]);
  // twelve frames is the limit, and it says so
  await fr(page, 1).click(); await fr(page, 6).click({ modifiers: ['Shift'] }); await page.click('#frDup'); assert.equal((await st(page)).frames, 12);
  assert.equal(await page.$eval('#frDup', b => b.disabled), true); assert.equal(await page.$eval('#frAdd', b => b.disabled), true);
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('keyboard in the timeline, without stepping on the canvas shortcuts', async () => {
  const page = await openApp({ init: FREEZE }); await film(page, 3);
  await fr(page, 1).focus();
  await page.keyboard.press('ArrowRight'); assert.equal((await st(page)).cur, 1);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.f), '1', 'focus follows the frame');
  await page.keyboard.press('End'); assert.equal((await st(page)).cur, 2); await page.keyboard.press('Home'); assert.equal((await st(page)).cur, 0);
  await page.keyboard.press('Shift+ArrowRight'); assert.deepEqual((await st(page)).sel, [0, 1]);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Shift+D');
  let s = await st(page); assert.equal(s.frames, 4); assert.deepEqual(await inkOrder(page), [1, 1, 2, 3]);
  await page.keyboard.press('Delete'); await page.click('#dlgOk'); s = await st(page); assert.equal(s.frames, 3); assert.deepEqual(await inkOrder(page), [1, 2, 3]);
  await fr(page, 1).focus(); await page.keyboard.press(' '); assert.equal((await st(page)).playing, true, 'Space plays');
  await page.keyboard.press(' '); assert.equal((await st(page)).playing, false);
  // With a stroke selected on the canvas and the focus there, the same keys belong to the Select tool.
  await fr(page, 1).click(); await page.keyboard.press('v'); const bb = await canvasBox(page);
  await page.mouse.click(bb.x + 212 * bb.k, bb.y + 69 * bb.k); await page.waitForTimeout(60);
  assert.equal(await page.evaluate(() => window.__cp.sel().length), 1);
  const x0 = await page.evaluate(() => window.__cp.sel()[0].pts[0][0]);
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => window.__cp.sel()[0].pts[0][0]), x0 + 1, 'an arrow nudges the stroke'); assert.equal((await st(page)).cur, 0, 'and does not change frame');
  await page.keyboard.press('Shift+D'); assert.equal((await st(page)).frames, 3, 'Shift+D on the canvas does not duplicate a frame');
  await page.keyboard.press('Delete'); s = await st(page); assert.equal(s.frames, 3); assert.equal(s.ink.length, 2, 'Delete removed the stroke, not the frame');
  await page.keyboard.press('Control+z');
  // and with the focus in the timeline, Delete takes the frame and leaves the canvas selection logic out of it
  await fr(page, 3).click(); await fr(page, 3).focus(); await page.keyboard.press('ArrowLeft');
  assert.equal((await st(page)).cur, 1); assert.equal((await st(page)).ink.length, 3);
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('frame menu: hold a frame longer without drawing it twice; insert, copy, paste; the export follows', async () => {
  const page = await openApp({ init: FREEZE }); await film(page, 3);
  const plain = await svgOf(page);
  await fr(page, 2).click({ button: 'right' });
  assert.equal(await page.$eval('#frMenu', m => m.hidden), false); assert.equal(await page.textContent('#frMenu .menu-h'), 'Frame 2');
  await page.click('#frMenu [aria-label="Hold longer"]'); await page.click('#frMenu [aria-label="Hold longer"]');
  assert.equal(await page.textContent('#frMenu output'), '×3'); assert.equal(await page.$eval('#frMenu', m => m.hidden), false, 'the menu stays open while stepping');
  let s = await st(page); assert.deepEqual(s.hold, [1, 3, 1]); assert.equal(await fr(page, 2).locator('.hold').textContent(), '×3');
  assert.equal(await page.textContent('#tlInfo'), 'Frame 2 of 3 · 0.63 s');
  await page.keyboard.press('Escape'); assert.equal(await page.$eval('#frMenu', m => m.hidden), true);
  const held = await svgOf(page), strip = x => x.replace(/<animate [^>]*\/>/g, '');
  assert.ok(held.includes('keyTimes="0;0.2;0.8"') && held.includes('dur="0.625s"')); assert.equal(strip(held), strip(plain), 'the artwork is stored once however long a frame is held');
  assert.ok(held.length - plain.length < 80);
  const widths = await page.$$eval('#tlTrack b', bs => bs.map(b => Math.round(b.getBoundingClientRect().width)));
  assert.ok(widths[1] > widths[0] * 2.5, 'the held frame is wider on the playhead track');
  await page.keyboard.press('Control+z'); assert.equal((await st(page)).hold, null, 'two presses of + were one undo step'); await page.keyboard.press('Control+Shift+z');
  // the ⋯ button opens the same menu
  await page.click('#frMore'); await page.locator('#frMenu button', { hasText: 'Insert empty frame before' }).click();
  s = await st(page); assert.equal(s.frames, 4); assert.deepEqual(s.hold, [1, 1, 3, 1]); assert.deepEqual(await inkOrder(page), [1, 2, 3]); assert.equal(s.cur, 1);
  await fr(page, 3).click({ button: 'right' }); await page.locator('#frMenu button', { hasText: 'Copy frame' }).click();
  await fr(page, 4).click({ button: 'right' }); await page.locator('#frMenu button', { hasText: 'Paste frame after' }).click();
  s = await st(page); assert.equal(s.frames, 5); assert.deepEqual(s.hold, [1, 1, 3, 1, 3], 'a pasted frame keeps its hold'); assert.deepEqual(await inkOrder(page), [1, 2, 3, 2]);
  await page.click('#onion');   // the onion skin is drawn on the editor canvas only, so it is switched off to compare
  for (const f of [0, 2, 4]) assert.ok(await frameParity(page, f) < 0.3);
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('playback: loop, ping-pong, reverse and once in the editor match the SVG and the GIF; a range is preview only', async () => {
  const page = await openApp(); await film(page, 4);
  const order = () => page.evaluate(() => { const out = []; for (let t = 0; t < 8; t++){ window.__cp.S.playing = true; window.__cp.tick(t); out.push(window.__cp.frame); } window.__cp.S.playing = false; return out; });
  assert.deepEqual(await order(), [0, 1, 2, 3, 0, 1, 2, 3]);
  await page.selectOption('#tlLoop', 'pingpong'); assert.equal((await st(page)).loop, 'pingpong'); assert.equal(await page.$eval('#loopMode', s => s.value), 'pingpong');
  assert.deepEqual(await order(), [0, 1, 2, 3, 2, 1, 0, 1]);
  let svg = await svgOf(page); assert.ok(svg.includes('values="inline;none;none;none;none;none"') && svg.includes('values="none;inline;none;none;none;inline"'));
  await page.evaluate(() => { window.__cp.S.hold = [2, 1, 1, 1]; window.__cp.change(); });
  let d = await dl(page, () => page.evaluate(() => document.getElementById('dlGif').click())); await d.path();
  let gif = await page.evaluate(() => window.__cpLastGif); assert.deepEqual(gif.order, [0, 1, 2, 3, 2, 1]); assert.deepEqual(gif.ticks, [2, 1, 1, 1, 1, 1]); assert.equal(gif.once, false);
  await page.selectOption('#tlLoop', 'reverse'); assert.deepEqual(await order(), [3, 2, 1, 0, 0, 3, 2, 1]);
  await page.selectOption('#tlLoop', 'once'); assert.deepEqual(await order(), [0, 0, 1, 2, 3, 3, 3, 3]);
  svg = await svgOf(page); assert.ok(svg.includes('repeatCount="1" fill="freeze"'));
  d = await dl(page, () => page.evaluate(() => document.getElementById('dlGif').click())); await d.path();
  gif = await page.evaluate(() => window.__cpLastGif); assert.equal(gif.once, true); assert.deepEqual(gif.order, [0, 1, 2, 3]);
  // played once in the editor, it stops by itself
  await setInput(page, '#fps', '24'); await page.click('#fplay'); await page.waitForFunction(() => window.__cp.S.playing === false, null, { timeout: 4000 });
  assert.equal(await page.textContent('#fplay'), 'Play');
  // a range of frames
  await page.selectOption('#tlLoop', 'loop'); await page.evaluate(() => { window.__cp.S.hold = undefined; window.__cp.change(); });
  const whole = await svgOf(page);
  await fr(page, 2).click(); await fr(page, 3).click({ modifiers: ['Shift'] }); await page.click('#frMore');
  await page.locator('#frMenu button', { hasText: 'Play only the selected frames' }).click();
  assert.equal((await st(page)).playing, true); assert.match(await toastText(page), /Playing frames 2 to 3/);
  const seen = new Set(); for (let i = 0; i < 12; i++){ seen.add(await page.evaluate(() => window.__cp.frame)); await page.waitForTimeout(40); }
  assert.deepEqual([...seen].sort(), [1, 2], 'only the chosen frames play'); assert.match(await page.textContent('#tlInfo'), /playing 2 to 3/);
  assert.equal(await svgOf(page), whole, 'the export still plays every frame');
  await page.click('#fplay'); await page.click('#frMore'); await page.locator('#frMenu button', { hasText: 'Play every frame' }).click();
  assert.deepEqual(await order(), [0, 1, 2, 3, 0, 1, 2, 3]);
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('the exported SVG, played by the browser\'s own animation engine, shows the same frames at the same times', async () => {
  const page = await openApp(); await film(page, 4);
  // What the browser shows at each tick of the exported file: loaded as a document of its own, clock set by hand.
  const played = async (ticks, fps = 8) => {
    const svg = await svgOf(page), view = await page.context().newPage();
    await view.setContent('<!doctype html><body style="margin:0">' + svg);
    const out = await view.evaluate(([ticks, fps]) => { const root = document.querySelector('svg'); root.pauseAnimations(); const frames = [...root.children].filter(e => e.tagName === 'g' && e.querySelector(':scope > animate'));
      const res = []; for (let t = 0; t < ticks; t++){ root.setCurrentTime((t + 0.5) / fps); const on = frames.map((g, i) => getComputedStyle(g).display !== 'none' ? i : -1).filter(i => i >= 0); res.push(on.length === 1 ? on[0] : on); } return res; }, [ticks, fps]);
    await view.close(); return out;
  };
  const editor = ticks => page.evaluate(ticks => { const out = []; window.__cp.S.playing = true; for (let t = 0; t < ticks; t++){ window.__cp.tick(t); out.push(window.__cp.frame); } window.__cp.S.playing = false; window.__cp.tick(0); return out; }, ticks);
  const cases = [[null, 'loop'], [[1, 3, 1, 2], 'loop'], [null, 'pingpong'], [[2, 1, 1, 3], 'pingpong'], [[1, 1, 4, 1], 'reverse'], [null, 'once'], [[1, 2, 1, 2], 'once']];
  for (const [hold, loop] of cases){
    await page.evaluate(([hold, loop]) => { window.__cp.S.hold = hold || undefined; window.__cp.S.loop = loop; window.__cp.change(); }, [hold, loop]);
    const want = await editor(20), got = await played(20);
    assert.deepEqual(got, want, loop + ' with holds ' + JSON.stringify(hold) + ': the file plays what the editor plays');
    if (loop === 'once') assert.equal(got[19], 3, 'a piece that plays once rests on its last frame');
  }
  // a still image of the file (how a marketplace thumbnail sees it) shows the frame that plays first
  await page.evaluate(() => { window.__cp.S.hold = undefined; window.__cp.S.loop = 'reverse'; window.__cp.change(); });
  assert.equal((await svgOf(page)).match(/<g( display="none")?><animate/g).map(m => m.includes('none') ? 0 : 1).join(''), '0001');
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('the playhead can be dragged, and a held frame takes more of the track', async () => {
  const page = await openApp(); await film(page, 4);
  const t = await page.locator('#tlTrack').boundingBox(), y = t.y + t.height / 2;
  await page.mouse.move(t.x + t.width * 0.9, y); await page.mouse.down(); assert.equal((await st(page)).cur, 3);
  await page.mouse.move(t.x + t.width * 0.4, y, { steps: 4 }); assert.equal((await st(page)).cur, 1);
  await page.mouse.move(t.x + 2, y, { steps: 4 }); await page.mouse.up(); assert.equal((await st(page)).cur, 0);
  assert.equal(await page.$eval('#tlTrack', e => e.getAttribute('aria-valuenow')), '1');
  await page.evaluate(() => { window.__cp.S.hold = [6, 1, 1, 1]; window.__cp.change(); document.getElementById('frNext').click(); document.getElementById('frPrev').click(); });
  await page.mouse.click(t.x + t.width * 0.6, y); assert.equal((await st(page)).cur, 0, 'most of the track is the long first frame');
  await page.mouse.click(t.x + t.width * 0.95, y); assert.equal((await st(page)).cur, 3);
  await page.locator('#tlTrack').focus(); await page.keyboard.press('ArrowLeft'); assert.equal((await st(page)).cur, 2);
  await page.closeAll();
});

test('onion skin: before and after in their own colours, adjustable, and never in an SVG, PNG or GIF', async () => {
  const page = await openApp(); await film(page, 4); await fr(page, 2).click();
  const px = (x, y) => page.evaluate(([x, y]) => { window.__cp.draw(); const c = document.getElementById('c'), k = c.width / 512; return [...c.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data].slice(0, 3); }, [x, y]);
  const paper = await px(500, 500), prevAt = [212, 69], nextAt = [212, 209], far = [212, 279];   // on the strokes of frames 1, 3 and 4
  const red = c => c[0] > c[1] + 25 && c[0] > c[2] + 10, green = c => c[1] > c[0] + 25, same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 6);
  { const c = await px(...prevAt); assert.ok(red(c), 'the frame before shows through in the "before" colour: ' + c + ' on frame ' + (await st(page)).cur); }
  assert.ok(green(await px(...nextAt)), 'the frame after in the "after" colour');
  assert.ok(same(await px(...far), paper), 'two frames away is not shown by default');
  const exports = async () => {
    const d = await dl(page, () => page.evaluate(() => document.getElementById('dlGif').click())); await d.path();
    const png = await dl(page, () => page.evaluate(() => document.getElementById('dlPng').click())); const { readFileSync } = await import('node:fs');
    return [await svgOf(page), (await page.evaluate(() => window.__cpLastGif)).sum, readFileSync(await png.path()).toString('base64').length, readFileSync(await png.path()).toString('base64').slice(0, 4000)];
  };
  const withOnion = await exports();
  assert.ok(!/e0457b|1f9d6b/i.test(withOnion[0]), 'no onion colour in the SVG');
  await page.click('#onionSet'); assert.equal(await page.$eval('#onionPop', p => p.hidden), false);
  await page.selectOption('#onionNextN', '2'); { const c = await px(...far); assert.ok(c[1] > c[0] + 6 && !same(c, paper), 'now two frames ahead show, fainter than the nearer one: ' + c); }
  await page.click('#onionPrev'); assert.ok(same(await px(...prevAt), paper), 'the frames before can be turned off on their own'); assert.ok(green(await px(...nextAt)));
  await page.click('#onionPrev'); await setInput(page, '#onionPrevC', '#0000ff');
  const blue = await px(...prevAt); assert.ok(blue[2] > blue[0] + 25, 'its colour can be changed');
  const strong = await px(...nextAt); await setInput(page, '#onionOp', '10'); const faint = await px(...nextAt);
  assert.ok(faint[1] - faint[0] < strong[1] - strong[0], 'opacity makes it fainter');
  await page.click('#onionOn'); assert.ok(same(await px(...prevAt), paper) && same(await px(...nextAt), paper), 'and all of it off');
  assert.equal(await page.$eval('#onion', b => b.getAttribute('aria-pressed')), 'false');
  assert.deepEqual(await exports(), withOnion, 'SVG, GIF and PNG are identical with the onion skin on or off');
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('chainpainter:onion')));
  assert.deepEqual([stored.on, stored.next, stored.cPrev, stored.opacity], [false, 2, '#0000ff', 0.1], 'the settings are remembered');
  await page.keyboard.press('Escape'); await page.click('#onion'); assert.ok(!same(await px(...nextAt), paper), 'the Onion button still switches it with one press');
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('phone and tablet: thumbnails are finger sized, the strip scrolls, a long press opens the menu or lifts a frame', async () => {
  for (const device of [PHONE, TABLET]){
    const page = await openApp(device); await film(page, 12);
    const boxes = await page.$$eval('#frlist .fr', bs => bs.map(b => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }));
    assert.ok(boxes.every(([w, h]) => w >= 44 && h >= 44), 'every frame is at least 44 px: ' + JSON.stringify(boxes[0]));
    const small = await page.$$eval('#framesBar button, #framesBar select', els => els.filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.height < 43.5 || r.width < 43.5); }).map(el => el.id || el.className));
    assert.deepEqual(small, [], 'timeline controls are touch sized');
    if (device === PHONE){
      const sc = await page.$eval('#frlist', l => [l.scrollWidth, l.clientWidth]); assert.ok(sc[0] > sc[1], 'twelve frames scroll sideways');
      await fr(page, 12).click(); assert.ok(await page.$eval('#frlist', l => l.scrollLeft > 0), 'and the chosen frame is scrolled into view');
      await fr(page, 1).click();
    }
    const cvBox = await page.locator('#c').boundingBox(), bar = await page.locator('#framesBar').boundingBox();
    assert.ok(cvBox.height > 150 && (bar.y >= cvBox.y + cvBox.height - 1 || bar.y + bar.height <= cvBox.y + 1), 'the timeline does not cover the canvas');
    const touch = (type, n, dx = 0, id = 5) => page.evaluate(([type, n, dx, id]) => {
      const b = document.querySelectorAll('#frlist .fr')[n], r = b.getBoundingClientRect();
      (type === 'pointerdown' ? b : window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: true, clientX: r.left + r.width / 2 + dx, clientY: r.top + r.height / 2, buttons: type === 'pointerup' ? 0 : 1 }));
    }, [type, n, dx, id]);
    const before = await inkOrder(page);
    // a quick sideways swipe is a scroll: nothing moves
    await touch('pointerdown', 1); await touch('pointermove', 1, 60); await touch('pointerup', 1, 60);
    assert.deepEqual(await inkOrder(page), before);
    // hold still: the frame menu
    await touch('pointerdown', 1); await page.waitForTimeout(520); await touch('pointerup', 1); await page.waitForTimeout(60);
    assert.equal(await page.$eval('#frMenu', m => m.hidden), false, 'a long press opens the frame menu'); assert.equal(await page.textContent('#frMenu .menu-h'), 'Frame 2');
    const tall = await page.$$eval('#frMenu > button', bs => bs.every(b => b.getBoundingClientRect().height >= 43.5)); assert.ok(tall, 'menu rows are finger sized');
    await page.locator('#frMenu button', { hasText: 'Select several' }).click();
    await fr(page, 3).click(); await fr(page, 4).click(); assert.deepEqual((await st(page)).sel, [1, 2, 3], 'taps add frames once "Select several" is on');
    await fr(page, 4).click(); assert.deepEqual((await st(page)).sel, [1, 2]);
    await page.click('#frMore'); await page.locator('#frMenu button', { hasText: 'Select several' }).click(); await fr(page, 1).click(); assert.deepEqual((await st(page)).sel, [0]);
    // hold, then drag: the frame moves
    await touch('pointerdown', 0); await page.waitForTimeout(520); await touch('pointermove', 0, 30); await touch('pointermove', 2, 30); await touch('pointerup', 2, 30); await page.waitForTimeout(80);
    assert.deepEqual((await inkOrder(page)).slice(0, 4), [2, 3, 1, 4], 'the lifted frame was dropped two places on');
    assert.equal(await page.$eval('#frMenu', m => m.hidden), true);
    assert.deepEqual(page.errors, []);
    await page.closeAll();
  }
});

test('phone: the look of a selected stroke is edited in the Brush sheet, and the style library is a bottom sheet', async () => {
  const page = await openApp(PHONE); await pause(page);
  await page.evaluate(() => { const { S } = window.__cp; S.layers[0].strokes = [{ color: '#161616', size: 8, pts: [[60, 80], [200, 60], [440, 110]], closed: false, sharp: false, j: 1 }]; window.__cp.change(); });
  await page.click('.tool[data-tool=select]'); await page.evaluate(() => window.__cp.setSel(window.__cp.S.layers[0].strokes));
  await page.locator('#selLook').scrollIntoViewIfNeeded(); await page.click('#selLook'); await page.waitForTimeout(150);
  assert.equal(await page.$eval('.mtab[data-panel=color]', t => t.getAttribute('aria-pressed')), 'true', 'Edit look opens the Brush sheet');
  assert.equal(await page.textContent('#lookFor'), '1 selected stroke'); assert.equal(await page.$eval('#lookBody', b => b.hidden), false);
  await page.click('#styleBtn'); await page.waitForTimeout(150);
  const pop = await page.locator('#stylePop').boundingBox(), tabs = await page.locator('#mtabs').boundingBox();
  assert.ok(pop.x <= 1 && pop.width >= 388 && Math.abs(pop.y + pop.height - (await page.locator('.bar.tools').boundingBox()).y) < 3, 'the library is a sheet above the toolbar'); assert.ok(tabs.y > pop.y);
  const tile = await page.locator('#stylePop .tile .pick').first().boundingBox(); assert.ok(tile.width >= 44 && tile.height >= 44);
  // hold a style to favourite it
  await page.evaluate(() => { const p = [...document.querySelectorAll('#stylePop .tile .pick')].find(b => b.textContent === 'Beaded'); p.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 3 })); });
  await page.waitForTimeout(600); await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', pointerId: 3 })));
  assert.equal(await page.$eval('#stylePop .look-h', h => h.textContent), 'Favourites');
  await page.locator('#stylePop .tile .pick', { hasText: 'Beaded' }).first().click();
  assert.equal(await page.evaluate(() => window.__cp.S.layers[0].strokes[0].sty), 'bead');
  await page.click('#stylePop .pop-x'); assert.equal(await page.$eval('#stylePop', p => p.hidden), true);
  await setInput(page, '#lkO', '60'); assert.equal(await page.evaluate(() => window.__cp.S.layers[0].strokes[0].o), 0.6);
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});
