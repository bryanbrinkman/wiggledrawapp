// Phone and tablet behaviour: the fixed shell, touch gestures and stylus input.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, closeBrowser, svgOf, strokeCount, parity, pause, setInput } from '../helpers.mjs';

after(closeBrowser);
const PHONE = { viewport: { width: 390, height: 780 }, context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } };
const LAND = { viewport: { width: 780, height: 390 }, context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } };
const TABLET = { viewport: { width: 820, height: 1180 }, context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } };
// Synthetic pointer events in canvas units. o: { id, type: 'touch' | 'pen', x, y, pressure, width }
const fire = (page, type, o) => page.evaluate(([type, o]) => {
  const c = document.getElementById('c'), r = c.getBoundingClientRect(), k = r.width / window.ChainPainter.size().w;
  c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: o.id ?? 1, pointerType: o.type ?? 'touch', isPrimary: (o.id ?? 1) === 1, clientX: r.left + o.x * k, clientY: r.top + o.y * k,
    pressure: type === 'pointerup' ? 0 : (o.pressure ?? 0.5), width: o.width ?? 22, height: o.width ?? 22, buttons: type === 'pointerup' ? 0 : 1 }));
}, [type, o]);
async function swipe(page, pts, o = {}){
  await fire(page, 'pointerdown', { ...o, x: pts[0][0], y: pts[0][1], pressure: o.pressures?.[0] ?? o.pressure });
  for (let i = 1; i < pts.length; i++) await fire(page, 'pointermove', { ...o, x: pts[i][0], y: pts[i][1], pressure: o.pressures?.[i] ?? o.pressure });
  await fire(page, 'pointerup', { ...o, x: pts.at(-1)[0], y: pts.at(-1)[1] }); await page.waitForTimeout(50);
}
const metrics = page => page.evaluate(() => {
  const vis = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const cv = document.getElementById('c').getBoundingClientRect(), tools = document.querySelector('.bar.tools').getBoundingClientRect(), tabs = document.getElementById('mtabs').getBoundingClientRect();
  const small = [...document.querySelectorAll('button, select, input[type=range], input[type=color], input[type=text], .swatch')].filter(vis)
    .filter(el => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth && (r.height < 43.5 || (r.width < 43.5 && !el.matches('input[type=range]'))); })
    .map(el => (el.id || el.className || el.tagName) + ' ' + Math.round(el.getBoundingClientRect().width) + '×' + Math.round(el.getBoundingClientRect().height));
  return { mobile: document.body.classList.contains('mobile'), land: document.body.classList.contains('land'), vw: window.innerWidth, vh: window.innerHeight, docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight,
    bodyScroll: getComputedStyle(document.body).overflow, cv: [cv.left, cv.top, cv.width, cv.height].map(Math.round), tools: [tools.left, tools.top, tools.right, tools.bottom].map(Math.round), tabs: [tabs.left, tabs.top, tabs.right, tabs.bottom].map(Math.round), small };
});

test('phone, portrait: fixed shell, canvas maximised, bottom toolbar, 44 px targets, no sideways scroll', async () => {
  const page = await openApp(PHONE);
  try {
    let m = await metrics(page);
    assert.ok(m.mobile && !m.land);
    assert.ok(m.docW <= m.vw, `no horizontal overflow: ${m.docW} vs ${m.vw}`); assert.ok(m.docH <= m.vh, `the page itself does not scroll: ${m.docH} vs ${m.vh}`);
    assert.ok(m.cv[2] >= m.vw * 0.94, 'canvas uses the full width: ' + m.cv[2]); assert.ok(m.cv[0] >= 0 && m.cv[0] + m.cv[2] <= m.vw);
    assert.ok(m.tabs[3] === m.vh && m.tools[3] === m.tabs[1], 'toolbar sits on the tabs at the bottom edge');
    assert.ok(m.cv[1] + m.cv[3] <= m.tools[1], 'canvas is not covered by the toolbar');
    assert.deepEqual(m.small, [], 'every visible control is at least 44 px');
    // every tool is reachable in the bar (it scrolls sideways if it has to), without wrapping onto a second row
    const row = await page.$$eval('.bar.tools > button', bs => [...new Set(bs.filter(b => b.offsetParent).map(b => Math.round(b.getBoundingClientRect().top)))]);
    assert.equal(row.length, 1, 'tools are on one row');
    // panels: one at a time, above the bars, scrolling inside themselves, closed by the tab or by touching the canvas
    for (const id of ['color', 'layers', 'wiggle', 'canvas', 'project', 'export', 'mint']){
      await page.click(`.mtab[data-panel=${id}]`);
      const p = await page.evaluate(id => { const open = [...document.querySelectorAll('.mpanel.open')]; const r = open[0].getBoundingClientRect(); return { n: new Set(open.map(o => o.dataset.panel)).size, id: open[0].dataset.panel, top: r.top, bottom: Math.max(...open.map(o => o.getBoundingClientRect().bottom)), right: r.right, sw: Math.max(...open.map(o => o.scrollWidth - o.clientWidth)) }; }, id);
      assert.equal(p.id, id); assert.equal(p.n, 1); assert.ok(p.top >= 40 && p.bottom <= m.tools[1] + 1 && p.right <= m.vw, id + ' panel sits inside the screen above the toolbar');
      assert.ok(p.sw <= 1, id + ' panel does not scroll sideways');
      m = await metrics(page); assert.deepEqual(m.small, [], id + ' panel: 44 px targets'); assert.ok(m.docW <= m.vw);
    }
    await page.click('.mtab[data-panel=mint]'); assert.equal(await page.$$eval('.mpanel.open', p => p.length), 0, 'tapping the tab again closes it');
    await page.click('.mtab[data-panel=layers]'); await swipe(page, [[100, 100], [200, 200]]);
    assert.equal(await page.$$eval('.mpanel.open', p => p.length), 0, 'touching the canvas closes the panel'); assert.equal(await strokeCount(page), 1, 'and still draws');
    // symmetry popover and a dialog fit too
    await page.click('#symBtn'); const pop = await page.$eval('#symPop', p => { const r = p.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
    assert.ok(pop[0] >= 0 && pop[2] <= 390 && pop[1] >= 0 && pop[3] <= m.tools[1] + 1); assert.deepEqual((await metrics(page)).small, []); await page.click('#symClose');
    await page.click('#help'); await page.waitForSelector('#sheet.open'); const dlg = await page.$eval('#sheet .dlg', d => { const r = d.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
    assert.ok(dlg[0] >= 0 && dlg[1] >= 0 && dlg[2] <= 390 && dlg[3] <= 780, 'the shortcuts sheet fits the screen'); await page.click('#sheetClose');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('phone, landscape and tablet: canvas still fills the room, nothing overflows; rotating re-lays out', async () => {
  const page = await openApp(LAND);
  try {
    let m = await metrics(page);
    assert.ok(m.mobile && m.land); assert.ok(m.docW <= m.vw && m.docH <= m.vh);
    assert.ok(m.cv[3] >= m.vh * 0.8, 'canvas uses most of the height: ' + m.cv[3]);
    assert.ok(m.tools[0] === 0 && m.tools[2] <= 60 && m.tabs[2] === m.vw, 'tools down the left edge, tabs down the right');
    assert.ok(m.cv[0] >= m.tools[2] && m.cv[0] + m.cv[2] <= m.tabs[0], 'canvas sits between them');
    assert.deepEqual(m.small, []);
    await page.click('.mtab[data-panel=color]');
    const p = await page.$eval('.mpanel.open', o => { const r = o.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
    assert.ok(p[0] >= 56 && p[2] <= m.tabs[0] + 1 && p[1] >= 0 && p[3] <= 390, 'the sheet opens beside the tabs');
    await page.setViewportSize({ width: 390, height: 780 }); await page.waitForTimeout(200);
    m = await metrics(page); assert.ok(m.mobile && !m.land && m.cv[2] >= 390 * 0.94 && m.docW <= 390, 'portrait again after rotating');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
  const tab = await openApp(TABLET);
  try {
    const m = await metrics(tab);
    assert.ok(m.docW <= m.vw, 'tablet: no sideways scroll'); assert.ok(m.cv[2] >= 600, 'tablet: a big canvas, ' + m.cv[2]);
    assert.deepEqual(tab.errors, []);
  } finally { await tab.closeAll(); }
});

test('gestures: one finger draws, two-finger tap undoes, three-finger tap redoes, pinch zooms without drawing', async () => {
  const page = await openApp(PHONE);
  try {
    await swipe(page, [[100, 100], [180, 160], [240, 120]]); await swipe(page, [[100, 300], [240, 320]]);
    assert.equal(await strokeCount(page), 2);
    const tap = async n => { for (let i = 1; i <= n; i++) await fire(page, 'pointerdown', { id: i, x: 150 + i * 40, y: 250 }); for (let i = n; i >= 1; i--) await fire(page, 'pointerup', { id: i, x: 150 + i * 40, y: 250 }); await page.waitForTimeout(60); };
    await tap(2); assert.equal(await strokeCount(page), 1, 'two-finger tap: undo');
    await tap(2); assert.equal(await strokeCount(page), 0);
    await tap(3); assert.equal(await strokeCount(page), 1, 'three-finger tap: redo');
    await tap(3); assert.equal(await strokeCount(page), 2);
    await tap(3); assert.equal(await strokeCount(page), 2, 'nothing left to redo');
    assert.equal(await page.$eval('#zoomReset', z => z.hidden), true, 'taps never zoom');
    // a slow two-finger press is not a tap
    await fire(page, 'pointerdown', { id: 1, x: 100, y: 200 }); await fire(page, 'pointerdown', { id: 2, x: 200, y: 200 }); await page.waitForTimeout(450);
    await fire(page, 'pointerup', { id: 2, x: 200, y: 200 }); await fire(page, 'pointerup', { id: 1, x: 100, y: 200 }); assert.equal(await strokeCount(page), 2);
    // pinch: the first finger had started a stroke; it must vanish, and the canvas zooms
    await fire(page, 'pointerdown', { id: 1, x: 200, y: 250 }); await fire(page, 'pointermove', { id: 1, x: 205, y: 252 });
    await fire(page, 'pointerdown', { id: 2, x: 300, y: 250 });
    for (let d = 10; d <= 120; d += 10){ await fire(page, 'pointermove', { id: 1, x: 200 - d, y: 250 }); await fire(page, 'pointermove', { id: 2, x: 300 + d, y: 250 }); }
    await fire(page, 'pointerup', { id: 2, x: 420, y: 250 }); await fire(page, 'pointermove', { id: 1, x: 60, y: 300 }); await fire(page, 'pointerup', { id: 1, x: 60, y: 300 });
    await page.waitForTimeout(250);
    assert.equal(await strokeCount(page), 2, 'no accidental stroke from a pinch');
    assert.equal(await page.$eval('#zoomReset', z => z.hidden), false, 'zoomed in');
    const z = await page.$eval('#zoomReset', z => parseInt(z.textContent)); assert.ok(z > 150, 'zoom ' + z + '%');
    // drawing still lands where the finger is while zoomed
    await swipe(page, [[250, 250], [260, 260]]);
    const last = await page.evaluate(() => window.__cp.S.layers[0].strokes.at(-1).pts[0]); assert.deepEqual(last, [250, 250]);
    // a cancelled touch leaves nothing behind
    await fire(page, 'pointerdown', { id: 1, x: 250, y: 200 }); await fire(page, 'pointermove', { id: 1, x: 255, y: 230 }); await fire(page, 'pointercancel', { id: 1, x: 255, y: 230 });
    assert.equal(await strokeCount(page), 3);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('stylus: pressure shapes the line, curves are adjustable, the resting hand is ignored, pen-only mode', async () => {
  const page = await openApp(TABLET);
  try {
    await pause(page); await setInput(page, '#amp', '0'); await setInput(page, '#size', '12');
    const line = Array.from({ length: 12 }, (_, i) => [60 + i * 35, 120 + (i % 2) * 14]), swell = line.map((_, i) => 0.08 + 0.9 * Math.sin(Math.PI * i / 11));
    await swipe(page, line, { type: 'pen', id: 9, pressures: swell });
    let st = await page.evaluate(() => window.__cp.S.layers[0].strokes[0]);
    assert.ok(Array.isArray(st.pw) && st.pw.length === st.pts.length, 'the stroke carries a width per point');
    assert.ok(Math.max(...st.pw) > 1.3 && Math.min(...st.pw) < 0.6, 'widths follow the pressure: ' + st.pw.join(' '));
    assert.ok(st.pw.every(v => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9), 'stored in steps of 0.05');
    const svg = await svgOf(page);
    assert.match(svg, /<g fill="#161616" stroke="#161616" stroke-width="2"><path d="M[^"]+z"\/>/, 'exported as a filled outline');
    assert.ok(await parity(page) < 0.5, 'canvas matches the export');
    assert.equal(await page.$eval('#penRow', r => r.hidden), false, 'the pressure controls are shown');
    // a firmer curve gives a thinner line for the same hand
    const setCurve = v => page.evaluate(v => { const el = document.getElementById('penPressure'); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
    const widthAt = async curve => { await setCurve(curve); await swipe(page, line.map(p => [p[0], p[1] + 150]), { type: 'pen', id: 9, pressures: line.map((_, i) => 0.3 + 0.03 * (i % 5)) }); const s = await page.evaluate(() => window.__cp.S.layers[0].strokes.at(-1)); await page.keyboard.press('Control+z'); return s.pw ? s.pw.reduce((a, b) => a + b, 0) / s.pw.length * s.size : s.size; };
    const soft = await widthAt('soft'), lin = await widthAt('linear'), firm = await widthAt('firm');
    assert.ok(soft > lin && lin > firm, `soft ${soft} > linear ${lin} > firm ${firm}`);
    // even pressure is stored as a plain line (much smaller), and Off ignores pressure altogether
    await setCurve('linear');
    await swipe(page, line.map(p => [p[0], p[1] + 300]), { type: 'pen', id: 9, pressure: 0.9 });
    st = await page.evaluate(() => window.__cp.S.layers[0].strokes.at(-1)); assert.equal(st.pw, undefined); assert.ok(st.size > 12, 'a steady heavy hand is a thicker plain line: ' + st.size);
    await setCurve('off'); await swipe(page, line.map(p => [p[0], p[1] + 400]), { type: 'pen', id: 9, pressures: swell });
    st = await page.evaluate(() => window.__cp.S.layers[0].strokes.at(-1)); assert.equal(st.pw, undefined); assert.equal(st.size, 12);
    await setCurve('linear');
    const n = await strokeCount(page);
    // palm: touches while the pen is down, or just after it lifts, do nothing: no marks, no zoom, no undo
    await fire(page, 'pointerdown', { type: 'pen', id: 9, x: 100, y: 600, pressure: 0.6 });
    await fire(page, 'pointerdown', { id: 1, x: 500, y: 700, width: 30 }); await fire(page, 'pointerdown', { id: 2, x: 560, y: 720, width: 30 });
    await fire(page, 'pointermove', { type: 'pen', id: 9, x: 200, y: 640, pressure: 0.2 }); await fire(page, 'pointermove', { id: 1, x: 520, y: 650 }); await fire(page, 'pointermove', { id: 2, x: 640, y: 780 });
    await fire(page, 'pointermove', { type: 'pen', id: 9, x: 300, y: 600, pressure: 0.9 });
    await fire(page, 'pointerup', { id: 2, x: 640, y: 780 }); await fire(page, 'pointerup', { id: 1, x: 520, y: 650 });
    await fire(page, 'pointerup', { type: 'pen', id: 9, x: 300, y: 600 });
    await swipe(page, [[500, 800], [600, 820]], { id: 3 });   // the hand brushes the glass right after the pen lifts
    assert.equal(await strokeCount(page), n + 1, 'only the pen stroke was drawn'); assert.equal(await page.$eval('#zoomReset', z => z.hidden), true);
    // a very large contact is a palm even with no pen around
    await page.waitForTimeout(800); await swipe(page, [[300, 900], [400, 950]], { id: 4, width: 140 }); assert.equal(await strokeCount(page), n + 1);
    await swipe(page, [[300, 900], [400, 950]], { id: 5 }); assert.equal(await strokeCount(page), n + 2, 'a fingertip still draws');
    // the hand lands first and starts a mark, then the pen arrives: the mark is dropped, the pen draws
    await fire(page, 'pointerdown', { id: 6, x: 600, y: 300 }); await fire(page, 'pointermove', { id: 6, x: 610, y: 320 });
    await swipe(page, [[100, 950], [200, 990]], { type: 'pen', id: 9, pressure: 0.5 }); await fire(page, 'pointerup', { id: 6, x: 610, y: 320 });
    assert.equal(await strokeCount(page), n + 3);
    assert.deepEqual(await page.evaluate(() => window.__cp.S.layers[0].strokes.at(-1).pts[0]), [100, 950]);
    // pen only: fingers never draw
    await page.waitForTimeout(800); await page.evaluate(() => document.getElementById('penOnly').click());
    await swipe(page, [[300, 300], [400, 400]], { id: 7 }); assert.equal(await strokeCount(page), n + 3, 'finger ignored in pen-only mode');
    await swipe(page, [[300, 300], [400, 400]], { type: 'pen', id: 9, pressure: 0.5 }); assert.equal(await strokeCount(page), n + 4);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('touch: selection handles are easy to grab with a finger', async () => {
  const page = await openApp(PHONE);
  try {
    await pause(page); await page.evaluate(() => document.querySelector('.tool[data-tool=rect]').click());
    await swipe(page, [[150, 150], [350, 300]]);
    await page.evaluate(() => document.querySelector('.tool[data-tool=select]').click());
    await swipe(page, [[150, 220], [150, 220]]);   // tap the edge to select
    assert.equal(await page.evaluate(() => window.__cp.sel().length), 1);
    const h = await page.evaluate(() => window.__cp.handles());
    // grab 14 canvas px away from the corner handle: within a fingertip
    await swipe(page, [[h.se[0] + 14, h.se[1] + 10], [h.se[0] + 64, h.se[1] + 47], [h.se[0] + 114, h.se[1] + 85]]);
    const pts = await page.evaluate(() => window.__cp.S.layers[0].strokes[0].pts), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    assert.deepEqual([Math.min(...xs), Math.min(...ys)], [150, 150]); assert.ok(Math.max(...xs) - 150 > 280, 'scaled by the corner: ' + (Math.max(...xs) - 150));
    assert.equal(await page.$eval('#selBar', b => b.scrollHeight <= 60), true, 'the selection bar is a single strip on phones');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

// WebKit, the engine of every browser on iPhone and iPad, clips a fixed-position element to a scrolling or clipping
// ancestor. Chromium does not, so a panel can look fine here and be invisible there. This checks the structure instead.
test('no fixed panel sits inside a scrolling container, in any layout; the symmetry panel opens and mirrors on each', async () => {
  const trapped = () => { const bad = [];
    for (const e of document.querySelectorAll('body *')){ if (getComputedStyle(e).position !== 'fixed') continue;
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement){ const s = getComputedStyle(p); if (s.display === 'contents') continue;
        if (s.overflowX !== 'visible' || s.overflowY !== 'visible' || s.transform !== 'none' || s.filter !== 'none' || s.contain !== 'none'){ bad.push((e.id || e.className) + ' inside ' + (p.id || p.className)); break; } } }
    return bad; };
  for (const [name, dev] of [['phone', PHONE], ['phone on its side', LAND], ['tablet', TABLET]]){
    const page = await openApp(dev);
    try {
      assert.deepEqual(await page.evaluate(trapped), [], name);
      assert.equal(await page.evaluate(() => document.getElementById('symPop').parentNode === document.body), true, name + ': the symmetry panel is a child of the page body');
      await page.click('#symBtn'); await page.waitForSelector('#symPop:not([hidden])');
      const box = await page.locator('#symPop').boundingBox(), vp = page.viewportSize();
      assert.ok(box.width > 200 && box.height > 150 && box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width + 1 && box.y + box.height <= vp.height + 1, name + ': panel on screen ' + JSON.stringify(box));
      assert.deepEqual(await page.evaluate(trapped), [], name + ', panel open');
      await page.click('.symmode[data-mode=h]'); assert.equal(await page.getAttribute('#symBtn', 'aria-pressed'), 'true');
      await swipe(page, [[100, 150], [130, 220], [160, 300]]);   // the first touch on the canvas closes the panel and still draws
      assert.equal(await page.evaluate(() => document.getElementById('symPop').hidden), true); assert.equal(await strokeCount(page), 1);
      assert.deepEqual(await page.evaluate(() => window.__cp.S.layers[0].strokes[0].sym), [[-1, 0, 0, 1, 512, 0]], name + ': the stroke carries its mirror image');
      assert.deepEqual(page.errors, []);
    } finally { await page.close(); }
  }
  // on the wide layout the panel goes back under the toolbar, and returns to the body when the window narrows
  const wide = await openApp({ viewport: { width: 1280, height: 800 } });
  try {
    assert.equal(await wide.evaluate(() => document.getElementById('symPop').parentNode.classList.contains('tools')), true); assert.deepEqual(await wide.evaluate(trapped), []);
    await wide.setViewportSize({ width: 600, height: 800 }); await wide.waitForFunction(() => document.body.classList.contains('mobile'));
    assert.equal(await wide.evaluate(() => document.getElementById('symPop').parentNode === document.body), true); assert.deepEqual(await wide.evaluate(trapped), []);
    await wide.setViewportSize({ width: 1280, height: 800 }); await wide.waitForFunction(() => !document.body.classList.contains('mobile'));
    assert.equal(await wide.evaluate(() => document.getElementById('symPop').parentNode.classList.contains('tools')), true);
    await wide.click('#symBtn'); await wide.waitForSelector('#symPop:not([hidden])'); const b = await wide.locator('#symPop').boundingBox(); assert.ok(b.width > 200 && b.y > 0 && b.y + b.height <= 800, 'and still opens under the toolbar');
  } finally { await wide.close(); }
});
