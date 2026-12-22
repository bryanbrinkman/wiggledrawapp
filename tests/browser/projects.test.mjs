// Autosave, recovery and the project list, against real IndexedDB and localStorage in the browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp, closeBrowser, stroke, svgOf, strokeCount, setInput, saved, pause } from '../helpers.mjs';
import { projects } from '../fixtures/projects.mjs';

after(closeBrowser);
const fx = projects();
const open = async (page, sec) => { if (await page.$eval(`[data-sec=${sec}]`, h => h.classList.contains('collapsed'))) await page.click(`[data-sec=${sec}] .sec-t`); };
const reload = async page => { await page.reload(); await page.waitForFunction(() => window.__cpReady === true); await page.waitForTimeout(200); };
const state = page => page.$eval('#saveState', e => e.dataset.state);
const stored = page => page.evaluate(() => new Promise((res, rej) => { const rq = indexedDB.open('chainpainter'); rq.onerror = () => rej(rq.error); rq.onsuccess = () => { const all = rq.result.transaction('projects').objectStore('projects').getAll(); all.onsuccess = () => { rq.result.close(); res(all.result.map(r => ({ id: r.id, name: r.name, strokes: r.strokes, v: r.v, docV: r.doc && r.doc.v, brush: r.doc && r.doc.brush }))); }; }; }));
const rows = page => page.$$eval('.pitem', els => els.map(e => ({ name: e.querySelector('b').textContent, meta: e.querySelector('.pmeta').textContent, cur: e.classList.contains('cur') })));
const ok = async page => { await page.click('#dlgOk'); await page.waitForTimeout(120); };

test('changes are saved on their own and come back after a reload, with the brush', async () => {
  const page = await openApp();
  try {
    assert.equal(await state(page), 'saved');
    await page.click('#palette .swatch[data-color="#1f6bff"]'); await setInput(page, '#size', '14');
    await page.click('#symBtn'); await page.click('.symmode[data-mode=radial]'); await setInput(page, '#symN', '5'); await page.click('#symClose');
    await page.mouse.move(10, 10);
    const bb = await page.locator('#c').boundingBox();
    await page.mouse.move(bb.x + 300, bb.y + 200); await page.mouse.down(); await page.mouse.move(bb.x + 360, bb.y + 260, { steps: 4 }); await page.mouse.up();
    assert.equal(await state(page), 'saving', 'the indicator shows work in progress straight away');
    await saved(page);
    assert.match(await page.$eval('#saveState', e => e.title), /Saved in this browser at /);
    const svg = await svgOf(page), recs = await stored(page);
    assert.equal(recs.length, 1); assert.equal(recs[0].strokes, 1); assert.equal(recs[0].docV, 3); assert.equal(recs[0].v, 1);
    assert.deepEqual([recs[0].brush.color, recs[0].brush.size, recs[0].brush.sym.mode, recs[0].brush.sym.n], ['#1f6bff', 14, 'radial', 5]);
    await reload(page);
    assert.equal(await svgOf(page), svg, 'the same drawing');
    assert.deepEqual(await page.evaluate(() => [window.__cp.S.color, window.__cp.S.size]), ['#1f6bff', 14]);
    assert.equal(await page.$eval('#symBtn', b => b.getAttribute('aria-pressed')), 'true', 'symmetry setting restored');
    assert.equal(await page.$eval('#undo', b => b.disabled), true, 'a reopened project starts with a clean history');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('a drawing saved by an earlier version becomes the first project', async () => {
  const page = await openApp({ storage: { 'chainpainter:project': JSON.stringify(fx.erase_fill) } });
  try {
    await saved(page);
    const recs = await stored(page); assert.equal(recs.length, 1); assert.equal(recs[0].docV, 3);
    assert.equal(await page.evaluate(() => localStorage.getItem('chainpainter:project')), null, 'the old copy is retired once the new one is stored');
    assert.equal(await strokeCount(page), fx.erase_fill.layers.reduce((n, L) => n + L.strokes.length, 0));
    await reload(page); assert.equal((await stored(page)).length, 1, 'reloading does not import it twice');
  } finally { await page.closeAll(); }
});

test('recovery: a newer crash-safe draft wins; a damaged draft is ignored', async () => {
  const page = await openApp();
  try {
    await stroke(page, [[100, 100], [200, 200]]); await saved(page);
    // as if the tab died after writing the draft but before the database write: one more stroke, a later time
    await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('chainpainter:draft')); d.t += 60000; d.doc.layers[0].strokes.push({ color: '#ff2a2a', size: 6, pts: [[10, 10], [90, 90]], j: 77 }); localStorage.setItem('chainpainter:draft', JSON.stringify(d)); });
    await reload(page);
    assert.equal(await strokeCount(page), 2, 'the extra stroke was recovered');
    await saved(page); assert.equal((await stored(page))[0].strokes, 2, 'and is now stored properly');
    await page.evaluate(() => localStorage.setItem('chainpainter:draft', '{"id":"p1","t":99999999999999,"doc":{"app":"chainp'));
    await reload(page);
    assert.equal(await strokeCount(page), 2, 'a truncated draft does not break loading');
    await page.evaluate(() => localStorage.setItem('chainpainter:draft', JSON.stringify({ id: JSON.parse(localStorage.getItem('chainpainter:current') ? '"' + localStorage.getItem('chainpainter:current') + '"' : '""'), t: 99999999999999, doc: { app: 'nope' } })));
    await reload(page);
    assert.equal(await strokeCount(page), 2, 'a draft that is not a project falls back to the stored copy');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('project list: new keeps the old one; open, rename, duplicate, save a copy, delete', async () => {
  const page = await openApp();
  try {
    await open(page, 'project');
    await page.fill('#tokName', 'cat'); await stroke(page, [[100, 100], [200, 200]]); await stroke(page, [[200, 100], [100, 200]]); await saved(page);
    await page.click('#newProj'); await page.waitForTimeout(150);
    assert.equal(await strokeCount(page), 0);
    await page.click('#projList'); await page.waitForSelector('.pitem');
    assert.deepEqual((await rows(page)).map(r => r.name), ['cat'], 'the blank new project is not listed until something is drawn');
    await page.click('#sheetClose');
    await page.fill('#tokName', 'dog'); await stroke(page, [[50, 50], [80, 80]]); await saved(page);
    await page.click('#projList'); await page.waitForSelector('.pitem');
    let r = await rows(page);
    assert.deepEqual(r.map(x => [x.name, x.cur]), [['dog', true], ['cat', false]]); assert.match(r[1].meta, /2 strokes · 512 × 512/); assert.match(r[0].meta, /open now/);
    assert.ok(await page.$eval('.pitem:nth-child(2) .pthumb', i => i.tagName === 'IMG'));
    // open the older one
    await page.click('.pitem:nth-child(2) button:has-text("Open")'); await page.waitForTimeout(200);
    assert.equal(await page.$eval('#sheet', s => s.classList.contains('open')), false); assert.equal(await strokeCount(page), 2); assert.equal(await page.inputValue('#tokName'), 'cat');
    // rename (the open one), duplicate, save a copy
    await page.click('#projList'); await page.waitForSelector('.pitem');
    await page.click('.pitem.cur button:has-text("Rename")'); await page.fill('#dlgIn', 'tiger'); await ok(page);
    assert.equal(await page.inputValue('#tokName'), 'tiger');
    await page.click('.pitem.cur button:has-text("Duplicate")'); await page.waitForFunction(() => document.querySelectorAll('.pitem').length === 3);
    assert.deepEqual((await rows(page)).map(x => x.name).sort(), ['dog', 'tiger', 'tiger copy']);
    await page.click('#sheetClose');
    await page.click('#copyProj'); await page.fill('#dlgIn', 'tiger v2'); await ok(page);
    await page.click('#projList'); await page.waitForFunction(() => document.querySelectorAll('.pitem').length === 4);
    // delete needs a confirmation; cancelling keeps it
    const del = '.pitem:has(b:text-is("dog")) button:has-text("Delete")';
    await page.click(del); await page.click('#dlgNo'); await page.waitForTimeout(100); assert.equal((await rows(page)).length, 4);
    await page.click(del); await ok(page); await page.waitForFunction(() => document.querySelectorAll('.pitem').length === 3);
    assert.deepEqual((await stored(page)).map(x => x.name).sort(), ['tiger', 'tiger copy', 'tiger v2']);
    // deleting the open project leaves a fresh, working editor
    await page.click('.pitem.cur button:has-text("Delete")'); await ok(page); await page.waitForFunction(() => document.querySelectorAll('.pitem').length === 2);
    await page.keyboard.press('Escape'); assert.equal(await page.$eval('#sheet', s => s.classList.contains('open')), false, 'Escape closes the panel');
    assert.equal(await strokeCount(page), 0); await stroke(page, [[10, 10], [60, 60]]); await saved(page);
    assert.equal((await stored(page)).length, 3);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('opening a shared link or a file never replaces a saved drawing', async () => {
  const page = await openApp();
  try {
    await open(page, 'project'); await page.fill('#tokName', 'mine');
    await stroke(page, [[100, 100], [200, 200]]); await saved(page);
    const mine = await svgOf(page), base = page.url().split('#')[0];
    // someone else's drawing arrives as a link
    const other = await openApp({ storage: { 'chainpainter:project': JSON.stringify({ ...fx.basic, name: 'theirs' }) } });
    const link = await other.evaluate(() => window.__cp.shareURL()); await other.closeAll();
    // the app reloads itself when the address gains a share link
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.evaluate(l => { location.hash = l.slice(l.indexOf('#')); }, link)]);
    await page.waitForFunction(() => window.__cpReady === true && document.body.classList.contains('view'));
    assert.equal(await page.evaluate(() => document.body.classList.contains('view')), true);
    await page.waitForTimeout(700);
    assert.deepEqual((await stored(page)).map(r => r.name), ['mine'], 'just viewing stores nothing');
    await page.click('#remix'); await stroke(page, [[20, 20], [60, 20]]); await saved(page);
    assert.deepEqual((await stored(page)).map(r => r.name).sort(), ['mine', 'theirs'], 'the remix is a second project');
    assert.equal(await page.$eval('#veil', v => v.classList.contains('open')), false, 'no overwrite question is needed any more');
    await page.click('#projList'); await page.waitForSelector('.pitem'); await page.click('.pitem:has(b:text-is("mine")) button:has-text("Open")'); await page.waitForTimeout(200);
    assert.equal(await svgOf(page), mine, 'my drawing is exactly as I left it');
    // importing a file
    const dir = mkdtempSync(join(tmpdir(), 'cp-')), file = join(dir, 'frames.chainpainter.json'), junk = join(dir, 'junk.json');
    writeFileSync(file, JSON.stringify({ ...fx.frames, name: 'from a file' })); writeFileSync(junk, '{"hello":"world"}');
    await page.setInputFiles('#fileIn', junk); await page.waitForTimeout(200);
    assert.equal(await svgOf(page), mine, 'a file that is not a project changes nothing');
    await page.setInputFiles('#fileIn', file); await page.waitForTimeout(300); await saved(page);
    assert.equal(await page.inputValue('#tokName'), 'from a file');
    assert.deepEqual((await stored(page)).map(r => r.name).sort(), ['from a file', 'mine', 'theirs']);
    assert.equal(page.url().split('#')[0], base);
    // download: a v3 file with the brush that can be imported again
    const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await page.click('#saveProj'); await ok(page); })()]);
    const doc = JSON.parse(readFileSync(await dl.path(), 'utf8'));
    assert.equal(dl.suggestedFilename(), 'from a file.chainpainter.json'); assert.equal(doc.v, 3); assert.ok(doc.brush && doc.brush.color);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('storage trouble is shown, and the backup copy still brings the drawing back', async () => {
  // IndexedDB refuses to open (as in some private modes): only the localStorage backup works
  const page = await openApp({ init: { fn: () => { const real = indexedDB.open.bind(indexedDB); indexedDB.open = (...a) => { if (window.__idbDown !== false) throw new DOMException('The operation is insecure', 'SecurityError'); return real(...a); }; } } });
  try {
    await stroke(page, [[100, 100], [200, 200]]);
    await page.waitForFunction(() => document.getElementById('saveState').dataset.state === 'draft');
    assert.equal(await page.textContent('#saveState'), 'Saved (backup only)');
    assert.match(await page.$eval('#saveState', e => e.title), /Download a project file/);
    await open(page, 'project'); await page.click('#projList'); await page.waitForSelector('.sheet-body .empty');
    assert.match(await page.textContent('.sheet-body .empty'), /not letting ChainPainter store projects/); await page.click('#sheetClose');
    await reload(page);
    assert.equal(await strokeCount(page), 1, 'restored from the backup');
    // and when localStorage is full as well, the indicator says so plainly
    await page.evaluate(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){ if (k === 'chainpainter:draft') throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; });
    await stroke(page, [[300, 100], [400, 200]]);
    await page.waitForFunction(() => document.getElementById('saveState').dataset.state === 'error');
    assert.equal(await page.textContent('#saveState'), 'Not saved');
    assert.equal(await strokeCount(page), 2, 'the editor keeps working');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('a damaged stored project is listed as damaged, cannot be opened, and can be downloaded or deleted', async () => {
  const seed = { fn: () => new Promise(res => { const rq = indexedDB.open('chainpainter', 1); rq.onupgradeneeded = () => rq.result.createObjectStore('projects', { keyPath: 'id' }); rq.onsuccess = () => { const t = rq.result.transaction('projects', 'readwrite'); t.objectStore('projects').put({ id: 'bad', name: 'half written', updated: Date.now(), doc: null }); t.objectStore('projects').put({ id: 'future', v: 99, name: 'from the future', updated: Date.now() - 5000, doc: { app: 'chainpainter', v: 99, layers: [] } }); t.oncomplete = () => { rq.result.close(); res(); }; }; }) };
  const page = await openApp({ seed });
  try {
    assert.equal(await strokeCount(page), 0, 'the editor starts clean instead of failing');
    await open(page, 'project'); await page.click('#projList'); await page.waitForSelector('.pitem');
    const r = await rows(page);
    assert.match(r.find(x => x.name === 'half written').meta, /Damaged/); assert.match(r.find(x => x.name === 'from the future').meta, /newer ChainPainter/);
    assert.equal(await page.$$eval('.pitem button', bs => bs.filter(b => b.textContent === 'Open').length), 0);
    await page.click('.pitem:has(b:text-is("half written")) button:has-text("Delete")'); await ok(page);
    await page.waitForFunction(() => document.querySelectorAll('.pitem').length === 1);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('changing the canvas size keeps the drawing, scaled to fit, and undo restores it', async () => {
  const page = await openApp();
  try {
    await pause(page); await stroke(page, [[0, 0], [512, 512]]); await stroke(page, [[256, 100], [256, 400]]);
    await open(page, 'canvas');
    const options = await page.$$eval('#dims option', os => os.map(o => o.value));
    const target = options.find(v => { const [w, h] = v.split(',').map(Number); return w !== 512 && w !== h; }) || options.find(v => v !== '512,512');
    const [w, h] = target.split(',').map(Number), k = Math.min(w / 512, h / 512);
    await page.selectOption('#dims', target); await ok(page);
    const got = await page.evaluate(() => ({ w: window.__cp.S.w, h: window.__cp.S.h, pts: window.__cp.S.layers[0].strokes.map(s => s.pts), sizes: window.__cp.S.layers[0].strokes.map(s => s.size) }));
    assert.deepEqual([got.w, got.h], [w, h]);
    const ox = (w - 512 * k) / 2, oy = (h - 512 * k) / 2, want = [[[0, 0], [512, 512]], [[256, 100], [256, 400]]].map(s => s.map(p => [Math.round(p[0] * k + ox), Math.round(p[1] * k + oy)]));
    assert.deepEqual(got.pts, want, 'scaled uniformly and centred');
    assert.equal(await strokeCount(page), 2);
    await page.click('#undo'); await page.waitForTimeout(80);
    assert.deepEqual(await page.evaluate(() => [window.__cp.S.w, window.__cp.S.h, window.__cp.S.layers[0].strokes[0].pts]), [512, 512, [[0, 0], [512, 512]]]);
    assert.equal(await page.inputValue('#dims'), '512,512');
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});
