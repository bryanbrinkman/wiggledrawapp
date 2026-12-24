// Stroke looks in the real editor: the inspector, the style library, motion, and what reaches the export.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, closeBrowser, stroke, svgOf, parity, frameParity, pause, canvasBox, setInput, saved, FREEZE } from '../helpers.mjs';

after(closeBrowser);
const STYLES = ['solid', 'dash', 'dot', 'taper', 'callig', 'sketch', 'double', 'outline', 'wavy', 'zigzag', 'scallop', 'bead', 'ribbon', 'scribble', 'echo', 'glitch'];
const strokes = (page, li = 0) => page.evaluate(li => window.__cp.S.layers[li].strokes.map(st => ({ ...st, pts: JSON.stringify(st.pts) })), li);
const histI = page => page.evaluate(() => window.__cp.hist.i);
const toastText = page => page.textContent('#toast');
const clickAt = async (page, p, mods = []) => { const bb = await canvasBox(page); for (const m of mods) await page.keyboard.down(m); await page.mouse.click(bb.x + p[0] * bb.k, bb.y + p[1] * bb.k); for (const m of mods) await page.keyboard.up(m); await page.waitForTimeout(60); };
const A = [[60, 60], [200, 120], [320, 60], [440, 200]], B = [[80, 300], [220, 380], [400, 320]];
async function scene(page){ await pause(page); await stroke(page, A); await stroke(page, B); }
const openMore = async page => { if (await page.$eval('#lookBody', b => b.hidden)) await page.click('#lookMore'); };
const pickStyle = async (page, name) => { if (await page.$eval('#stylePop', p => p.hidden)) await page.click('#styleBtn'); await page.locator('#stylePop .tile .pick', { hasText: name }).first().click(); await page.waitForTimeout(60); };

test('every style, alone and with every motion, looks the same in the editor and in the exported SVG, frame by frame', async () => {
  const page = await openApp(); await scene(page);
  const res = await page.evaluate(async styles => {
    const { S } = window.__cp, base = S.layers[0].strokes.slice(), out = [];
    for (const sty of styles) for (const mo of ['', 'pulse', 'flow', 'wave', 'hue', 'draw', 'breathe']){
      S.layers[0].strokes = base.map(st => { const n = { ...st, color: '#d63a1a' }; if (sty !== 'solid') n.sty = sty; if (mo) n.mo = mo; if (sty === 'echo') n.o = 0.6; return n; });
      out.push([sty, mo, window.ChainPainter.svg().length]);
      window.__cpCombo = (window.__cpCombo || []).concat([S.layers[0].strokes]);
    }
    S.layers[0].strokes = base; return out;
  }, STYLES);
  assert.equal(res.length, 16 * 7);
  let worst = 0;
  for (let i = 0; i < res.length; i++){
    await page.evaluate(i => { window.__cp.S.layers[0].strokes = window.__cpCombo[i]; }, i);
    for (const f of [0, 2]){ const d = await frameParity(page, f); worst = Math.max(worst, d); assert.ok(d < 0.5, res[i][0] + '+' + res[i][1] + ' frame ' + f + ': ' + d + '% of pixels differ'); }
  }
  assert.ok(worst < 0.5); assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('inspector: colour, width, opacity, style and motion of a drawn stroke change without touching its points; each is one undo step', async () => {
  const page = await openApp({ init: FREEZE }); await scene(page);
  const before = await strokes(page), h0 = await histI(page);
  await page.keyboard.press('v'); await clickAt(page, [200, 120]);
  assert.equal(await page.textContent('#lookFor'), '1 selected stroke');
  await openMore(page);
  assert.equal(await page.$eval('#lkColorRow', r => r.hidden), false, 'colour and width rows appear for a selection');
  await setInput(page, '#lkColor', '#1f6bff'); await setInput(page, '#lkSize', '14'); await setInput(page, '#lkO', '50');
  await pickStyle(page, 'Dashed'); await page.keyboard.press('Escape');
  await setInput(page, '#lkSa', '30');
  await page.selectOption('#lkMo', 'flow'); await page.selectOption('#lkMs', '2'); await setInput(page, '#lkMp', '25');
  await setInput(page, '#lkWa', '4'); await page.selectOption('#lkWf', '2'); await setInput(page, '#lkSm', '3');
  await page.selectOption('#lkCap', 'butt'); await page.selectOption('#lkJoin', 'miter');
  const [a, b] = await strokes(page);
  assert.deepEqual({ color: a.color, size: a.size, o: a.o, sty: a.sty, sa: a.sa, mo: a.mo, ms: a.ms, mp: a.mp, wa: a.wa, wf: a.wf, sm: a.sm, cap: a.cap, join: a.join },
    { color: '#1f6bff', size: 14, o: 0.5, sty: 'dash', sa: 30, mo: 'flow', ms: 2, mp: 0.25, wa: 4, wf: 2, sm: 3, cap: 'butt', join: 'miter' });
  assert.equal(a.pts, before[0].pts, 'the points that were drawn are untouched'); assert.equal(a.j, before[0].j);
  assert.deepEqual(b, before[1], 'the stroke that was not selected is unchanged');
  assert.equal(await histI(page) - h0, 13, 'one undo step per change');
  const svg = await svgOf(page);
  assert.ok(svg.includes('stroke-dasharray="30 ') && svg.includes('stroke-dashoffset=') && svg.includes('opacity=".5"') && svg.includes('stroke-linecap="butt"') && svg.includes('stroke-linejoin="miter"'));
  await page.waitForTimeout(450); assert.match(await page.textContent('#lkCost'), /Style and motion on this stroke add [\d.]+ (bytes|KB) to the file/);
  await page.keyboard.press('Escape');   // let go of the selection: its outline and handles are drawn on the canvas, never in the export
  for (const f of [0, 1, 2]){ const d = await frameParity(page, f); assert.ok(d < 0.3, 'frame ' + f + ': ' + d); }
  for (let i = 0; i < 13; i++) await page.keyboard.press('Control+z');
  assert.deepEqual(await strokes(page), before, 'undo walks all the way back to the original strokes');
  for (let i = 0; i < 13; i++) await page.keyboard.press('Control+Shift+z');
  assert.deepEqual((await strokes(page))[0], a, 'and redo returns every setting');
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('inspector: several strokes at once, mixed values, only the settings that apply, and a swatch recolours the selection', async () => {
  const page = await openApp({ init: FREEZE }); await pause(page);
  await stroke(page, A); await setInput(page, '#size', '12'); await stroke(page, B);
  await page.click('.tool[data-tool=rect]'); await stroke(page, [[300, 380], [440, 470]]);
  await page.click('.tool[data-tool=fill]'); await clickAt(page, [370, 425]);
  await page.click('.tool[data-tool=eraser]'); await stroke(page, [[20, 480], [120, 490]]);
  await page.keyboard.press('v'); await openMore(page);
  await clickAt(page, [200, 120]); await clickAt(page, [220, 380], ['Shift']);
  assert.equal(await page.textContent('#lookFor'), '2 selected strokes');
  assert.equal(await page.$eval('#lkSizeOut', o => o.value), 'mixed'); assert.equal(await page.$eval('#lkOOut', o => o.value), '100%');
  await setInput(page, '#lkO', '40');
  let s = await strokes(page); assert.equal(s.find(x => x.size === 6 && !x.fill && !x.erase && !x.closed).o, 0.4); assert.equal(s.find(x => x.size === 12 && !x.closed).o, 0.4);
  await pickStyle(page, 'Dotted'); await page.keyboard.press('Escape');
  await page.keyboard.press('Escape'); await clickAt(page, [200, 120]);   // back to one stroke, then give it another style: the two now differ
  await pickStyle(page, 'Wavy'); await page.keyboard.press('Escape');
  await clickAt(page, [220, 380], ['Shift']);
  assert.equal(await page.textContent('#styleName'), 'Mixed styles');
  // a palette swatch recolours what is selected
  await page.click('.swatch[data-color="#ff2a2a"]').catch(async () => { await page.locator('#palette .swatch').nth(4).click(); });
  s = await strokes(page); const lines = s.filter(x => !x.fill && !x.erase && !x.closed);
  assert.equal(lines.length, 2); assert.equal(lines[0].color, lines[1].color); assert.notEqual(lines[0].color, '#161616');
  // a fill: no style, no width, but opacity and colour motion apply
  await page.keyboard.press('Escape'); await clickAt(page, [370, 425]);
  assert.equal(await page.textContent('#lookFor'), '1 selected stroke');
  assert.equal(await page.$eval('#styleBtn', b => b.disabled), true); assert.equal(await page.$eval('#lkSizeRow', r => r.hidden), true);
  assert.equal(await page.$eval('#lkSmRow', r => r.hidden), true); assert.equal(await page.$eval('#lkEndsRow', r => r.hidden), true);
  assert.deepEqual(await page.$$eval('#lkMo option', os => os.map(o => o.value)), ['', 'hue', 'breathe']);
  // an eraser: ends and smoothing, never a style, opacity or motion
  await page.keyboard.press('Escape'); await clickAt(page, [70, 485]);
  assert.equal(await page.$eval('#styleBtn', b => b.disabled), true); assert.equal(await page.$eval('#lkORow', r => r.hidden), true);
  assert.equal(await page.$eval('#lkMoRow', r => r.hidden), true); assert.equal(await page.$eval('#lkEndsRow', r => r.hidden), false);
  await page.keyboard.press('Escape'); assert.ok(await parity(page) < 0.3); assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('style library: the brush style goes on new strokes; favourites, presets and reset are kept in this browser', async () => {
  const page = await openApp(); await pause(page);
  await page.click('#styleBtn');
  assert.deepEqual(await page.$$eval('#stylePop .look-h', hs => hs.map(h => h.textContent)), ['Basic', 'Experimental']);
  assert.equal(await page.$$eval('#stylePop .tile', t => t.length), 16);
  assert.equal(await page.$eval('#stylePop .tile.on .pick span', s => s.textContent), 'Solid');
  // a hovered tile animates: its preview changes over time
  const shot = () => page.$eval('#stylePop .tile:nth-child(3) canvas', c => c.toDataURL());
  await page.hover('#stylePop .tiles .tile:nth-child(3) .pick'); const p1 = await shot(); await page.waitForTimeout(450); assert.notEqual(await shot(), p1, 'the preview moves while hovered');
  await pickStyle(page, 'Zigzag');
  assert.equal(await page.textContent('#styleName'), 'Zigzag'); assert.equal(await page.textContent('#lookFor'), 'New strokes');
  await page.keyboard.press('Escape'); await openMore(page);
  await page.selectOption('#lkMo', 'pulse'); await setInput(page, '#lkO', '70');
  await stroke(page, A);
  let s = await strokes(page); assert.deepEqual({ sty: s[0].sty, mo: s[0].mo, o: s[0].o }, { sty: 'zigzag', mo: 'pulse', o: 0.7 });
  await page.click('.tool[data-tool=eraser]'); await stroke(page, [[20, 480], [120, 490]]); await page.keyboard.press('p');
  s = await strokes(page); assert.equal(s[1].erase, true); assert.equal(s[1].sty, undefined, 'the eraser stays plain');
  // favourite, preset
  await page.click('#styleBtn'); await page.locator('#stylePop .tile', { hasText: 'Ribbon' }).locator('.fav').click();
  assert.deepEqual(await page.$$eval('#stylePop .look-h', hs => hs.map(h => h.textContent)), ['Favourites', 'Basic', 'Experimental']);
  await page.click('#styleSave'); await page.fill('#dlgIn', 'Jelly'); await page.click('#dlgOk'); await page.waitForTimeout(80);
  assert.equal(await page.$eval('#stylePop', p => p.hidden), false, 'naming a preset leaves the library open');
  assert.ok((await page.$$eval('#stylePop .look-h', hs => hs.map(h => h.textContent))).includes('Your presets'));
  await page.click('#styleReset');
  assert.equal(await page.textContent('#styleName'), 'Solid'); assert.deepEqual(await page.evaluate(() => window.__cp.LOOK), {});
  await page.keyboard.press('Escape'); await stroke(page, B);
  s = await strokes(page); assert.equal(s[2].sty, undefined); assert.equal(s[2].mo, undefined);
  await page.click('#styleBtn'); await page.locator('#stylePop .tile .pick', { hasText: 'Jelly' }).click();
  assert.deepEqual(await page.evaluate(() => window.__cp.LOOK), { o: 0.7, sty: 'zigzag', mo: 'pulse' });
  await page.keyboard.press('Escape');
  assert.equal(await page.$eval('#stylePop', p => p.hidden), true); assert.equal(await page.evaluate(() => document.activeElement.id), 'styleBtn', 'Escape returns focus to the button');
  await saved(page); await page.reload(); await page.waitForFunction(() => window.__cpReady === true); await page.waitForTimeout(250);
  assert.deepEqual(await page.evaluate(() => window.__cp.LOOK), { o: 0.7, sty: 'zigzag', mo: 'pulse' }, 'the brush look survives a reload');
  await page.click('#styleBtn');
  assert.deepEqual(await page.$$eval('#stylePop .look-h', hs => hs.map(h => h.textContent)), ['Favourites', 'Basic', 'Experimental', 'Your presets']);
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('copy and paste a look, reset it, and apply it to the same element on every frame only when asked', async () => {
  const page = await openApp({ init: FREEZE }); await pause(page);
  await page.evaluate(() => document.querySelector('[data-sec=layers]')?.classList.contains('collapsed') && document.querySelector('[data-sec=layers] .sec-t').click());
  await page.click('#animMode'); await stroke(page, A); await stroke(page, B); await page.click('#frDup'); await page.waitForTimeout(80);
  await page.keyboard.press('v'); await openMore(page); await clickAt(page, [200, 120]);
  await pickStyle(page, 'Echo'); await page.keyboard.press('Escape'); await page.selectOption('#lkMo', 'breathe');
  let s = await strokes(page);
  assert.equal(s.filter(x => x.sty === 'echo').length, 1, 'only the stroke on this frame changed');
  assert.equal(await page.$eval('#lkLinked', b => b.hidden), false);
  await page.click('#lkLinked'); s = await strokes(page);
  const both = s.filter(x => x.sty === 'echo');
  assert.equal(both.length, 2, 'now the same element on the other frame has it too'); assert.notEqual(both[0].f, both[1].f); assert.equal(both[0].k, both[1].k); assert.ok(both.every(x => x.mo === 'breathe'));
  assert.equal(s.filter(x => !x.sty).length, 2, 'other elements are left alone');
  await page.click('#lkCopy'); await clickAt(page, [220, 380]); await page.click('#lkPaste');
  s = await strokes(page); assert.equal(s.filter(x => x.sty === 'echo').length, 3);
  await page.click('#lkReset'); s = await strokes(page);
  assert.equal(s.filter(x => x.sty === 'echo').length, 2); assert.ok(s.filter(x => !x.sty).every(x => x.mo === undefined && x.o === undefined));
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  s = await strokes(page); assert.equal(s.filter(x => x.sty === 'echo').length, 1, 'each of those was one undo step');
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('strokes can be selected and restyled while the animation keeps playing', async () => {
  const page = await openApp();
  await stroke(page, A); await stroke(page, B);
  assert.equal(await page.evaluate(() => window.__cp.S.playing), true);
  await page.keyboard.press('v'); await clickAt(page, [200, 120]);
  assert.equal(await page.evaluate(() => window.__cp.sel().length), 1); assert.equal(await page.evaluate(() => window.__cp.S.playing), true, 'still playing');
  await pickStyle(page, 'Scalloped');
  assert.equal((await strokes(page))[0].sty, 'scallop'); assert.equal(await page.evaluate(() => window.__cp.S.playing), true);
  await page.keyboard.press('Escape');
  // frame-by-frame too: a press picks from the frame on screen and playback goes on
  await page.evaluate(() => document.querySelector('[data-sec=layers]')?.classList.contains('collapsed') && document.querySelector('[data-sec=layers] .sec-t').click());
  await page.click('#animMode'); await page.keyboard.press('Escape'); await page.click('#fplay');
  assert.equal(await page.evaluate(() => window.__cp.S.playing), true);
  await clickAt(page, [220, 380]);
  assert.equal(await page.evaluate(() => window.__cp.sel().length), 1); assert.equal(await page.evaluate(() => window.__cp.S.playing), true);
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});

test('looks, frame holds and the loop mode survive saving, closing and reopening, and travel in a share link', async () => {
  const page = await openApp(); await scene(page);
  await page.keyboard.press('v'); await clickAt(page, [200, 120]); await openMore(page);
  await pickStyle(page, 'Ribbon'); await page.keyboard.press('Escape'); await page.selectOption('#lkMo', 'hue'); await setInput(page, '#lkTa', '20');
  await page.selectOption('#loopMode', 'pingpong');
  await page.evaluate(() => { window.__cp.S.hold = [1, 3, 1]; window.__cp.change(); });
  const svg = await svgOf(page), look = (await strokes(page))[0];
  assert.deepEqual({ sty: look.sty, mo: look.mo, ta: look.ta }, { sty: 'ribbon', mo: 'hue', ta: 0.2 });
  const link = await page.evaluate(() => window.__cp.shareURL());
  await saved(page); await page.reload(); await page.waitForFunction(() => window.__cpReady === true); await page.waitForTimeout(250);
  assert.equal(await svgOf(page), svg, 'the reopened drawing exports byte for byte the same');
  assert.deepEqual(await page.evaluate(() => [window.__cp.S.hold, window.__cp.S.loop]), [[1, 3, 1], 'pingpong']);
  assert.deepEqual((await strokes(page))[0], look);
  await page.closeAll();
  const viewer = await openApp({ hash: new URL(link).hash });
  assert.equal(await svgOf(viewer), svg, 'a share link carries styles and timing');
  await viewer.closeAll();
});

test('a heavy style says what it costs, and Fit to 48 KB keeps every style, motion and the timing', async () => {
  const page = await openApp(); await pause(page);
  const fill = n => page.evaluate(n => {
    const { S } = window.__cp, pts = i => Array.from({ length: 70 }, (_, k) => [20 + k * 7, 30 + i * 22 + Math.round(Math.sin(k / 2 + i) * 9)]), old = S.layers[0].strokes[0] || {};
    S.frames = 6; S.layers[0].strokes = Array.from({ length: n }, (_, i) => ({ color: '#161616', size: 4, pts: pts(i), closed: false, sharp: false, j: i + 1, ...(old.sty ? { sty: old.sty, mo: old.mo } : {}) }));
    window.__cp.change();
  }, n);
  await fill(5);
  const plain = await page.evaluate(() => window.ChainPainter.bytes());
  await page.keyboard.press('v'); await page.keyboard.press('Control+a');
  await pickStyle(page, 'Scribble');
  const heavy = await page.evaluate(() => window.ChainPainter.bytes());
  assert.ok(heavy > plain * 1.5 && heavy < 48 * 1024); assert.match(await toastText(page), /Scribble adds [\d.]+ KB: the file is now [\d.]+ KB of 48 KB/);
  await page.keyboard.press('Escape'); await openMore(page); await page.selectOption('#lkMo', 'pulse');
  await fill(20);   // the same look on four times the strokes takes it over the target
  await page.evaluate(() => { window.__cp.S.hold = [1, 2, 1, 1, 1, 3]; window.__cp.S.loop = 'reverse'; window.__cp.change(); });
  const before = await page.evaluate(() => window.ChainPainter.bytes());
  assert.ok(before > 48 * 1024, 'the test drawing is over the target: ' + before);
  assert.match(await page.textContent('.status'), /over 48 KB/, 'the size meter follows along');
  await page.evaluate(() => document.getElementById('fit').click()); await page.click('#dlgOk'); await page.waitForTimeout(400);
  assert.match(await toastText(page), /^Fits: |Styles and motion are [\d.]+ KB of that and were all kept/, 'it says what happened, and never drops a style to get there');
  const after = await page.evaluate(() => window.ChainPainter.bytes()), s = await strokes(page);
  assert.ok(after < before, 'smaller: ' + before + ' → ' + after);
  assert.equal(s.length, 20); assert.ok(s.every(x => x.sty === 'scribble' && x.mo === 'pulse'), 'no style or motion was removed');
  assert.deepEqual(await page.evaluate(() => [window.__cp.S.frames, window.__cp.S.hold, window.__cp.S.loop]), [6, [1, 2, 1, 1, 1, 3], 'reverse'], 'the timing is exactly as it was');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); for (const f of [0, 3]) assert.ok(await frameParity(page, f) < 0.3);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => window.ChainPainter.bytes()), before, 'and it is one undo step');
  assert.deepEqual(page.errors, []);
  await page.closeAll();
});
