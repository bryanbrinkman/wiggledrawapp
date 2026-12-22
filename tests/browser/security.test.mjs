// Hostile content arriving through a share link, a remix link or a wallet: nothing runs, everything shows as text.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { browser, closeBrowser } from '../helpers.mjs';
import { startServer } from '../../scripts/dev-server.mjs';
import { memoryStore } from '../../api/_lib/store.js';

let site;
before(async () => { site = await startServer({ deps: { store: memoryStore(), env: {}, now: () => Date.now() } }); });
after(async () => { await closeBrowser(); await site.close(); });
const b64u = s => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const EVIL = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';

test('a share link full of markup opens as a drawing: text is shown as text and no script runs', async () => {
  const doc = { app: 'chainpainter', v: 3, name: EVIL, desc: EVIL, w: 512, h: 512, bg: '#fbfaf3" onload="window.__pwned=1', amp: 2, fps: 8, frames: 3, seed: 4,
    layers: [{ name: EVIL, visible: true, strokes: [{ color: '#161616"><script>window.__pwned=1</script>', size: 6, j: 1, pts: [[100, 100], [300, 300]] }, { color: '#ff2a2a', size: 6, j: 2, pts: [[100, 300], [300, 100]] }] }] };
  const bw = await browser(), ctx = await bw.newContext({ viewport: { width: 1280, height: 900 } }); await ctx.route(u => u.origin !== site.url, r => r.abort());
  try {
    const page = await ctx.newPage(), errors = [], dialogs = []; page.on('pageerror', e => errors.push(String(e.message || e))); page.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
    await page.addInitScript(() => localStorage.setItem('chainpainter:intro', '1'));
    await page.goto(site.url + '/#v=0.' + b64u(JSON.stringify(doc))); await page.waitForFunction(() => window.__cpReady === true);
    assert.equal(await page.evaluate(() => document.body.classList.contains('view')), true, 'opened as a shared drawing');
    assert.equal(await page.evaluate(() => window.__pwned), undefined); assert.deepEqual(dialogs, []); assert.deepEqual(errors, []);
    assert.equal(await page.$('#vtitle img, #vtitle script, .layer img, .layer script'), null, 'no element was created from the text');
    assert.doesNotMatch(await page.textContent('#vtitle'), /[<>]/, 'the title is reduced to plain words');
    assert.equal(await page.evaluate(() => window.ChainPainter.strokes()), 2); assert.ok((await page.evaluate(() => window.__cp.S.layers[0].strokes.map(s => s.color))).every(c => /^#[0-9a-f]{6}$/.test(c)), 'a broken colour is replaced by a real one');
    // remix it: the layer list and fields show the text literally
    await page.click('#remix'); await page.waitForFunction(() => !document.body.classList.contains('view'));
    assert.equal(await page.$eval('.layer span:last-of-type', s => s.textContent).then(t => t.startsWith('<img src=x')), true, 'the layer name is shown as typed');
    assert.equal(await page.$('.layer img, .layer script'), null); assert.equal(await page.evaluate(() => window.__pwned), undefined);
    const svg = await page.evaluate(() => window.ChainPainter.svg()); assert.doesNotMatch(svg, /script|onerror|onload|__pwned|<img/i, 'and none of it reaches the exported SVG');
    // garbage after #v= is refused politely
    for (const hash of ['#v=0.' + b64u('{"app":"chainpainter","layers":'), '#v=1.AAAA', '#v=0.' + b64u('<script>window.__pwned=1</script>'), '#v=9.zzz']){
      const p2 = await ctx.newPage(); const errs = []; p2.on('pageerror', e => errs.push(String(e.message || e)));
      await p2.goto(site.url + '/' + hash); await p2.waitForFunction(() => window.__cpReady === true);
      assert.equal(await p2.evaluate(() => window.__pwned), undefined, hash); assert.deepEqual(errs, [], hash); assert.equal(await p2.evaluate(() => document.body.classList.contains('view')), false, hash); await p2.close();
    }
  } finally { await ctx.close(); }
});

test('a wallet that announces itself with markup in its name, and a contract with markup in its name, show as text', async () => {
  const bw = await browser(), ctx = await bw.newContext({ viewport: { width: 1440, height: 1000 } }); await ctx.route(u => u.origin !== site.url, r => r.abort());
  try {
    const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e.message || e)));
    await page.addInitScript(evil => {
      localStorage.setItem('chainpainter:intro', '1');
      localStorage.setItem('chainpainter:collections', JSON.stringify([{ chain: 'ethereum', address: '0x0000000000000000000000000000000000abc123', name: evil, symbol: evil, minted: 1 }]));
      const mk = (uuid, name) => ({ info: { uuid, name, icon: 'javascript:window.__pwned=1', rdns: 'evil.' + uuid }, provider: { request: async ({ method }) => method === 'eth_chainId' ? '0x1' : method === 'eth_requestAccounts' || method === 'eth_accounts' ? ['0x00000000000000000000000000000000000a11ce'] : method === 'eth_getCode' ? '0x60' : null, on(){} } });
      const announce = () => { for (const d of [mk('a', evil), mk('b', 'Second ' + evil)]) window.dispatchEvent(new window.CustomEvent('eip6963:announceProvider', { detail: d })); };
      window.addEventListener('eip6963:requestProvider', announce); window.addEventListener('DOMContentLoaded', announce);
    }, EVIL);
    await page.goto(site.url + '/'); await page.waitForFunction(() => window.__cpReady === true);
    await page.click('[data-sec=mint] .sec-t'); await page.waitForSelector('#mintbox .wallet button');
    const names = await page.$$eval('#mintbox .wallet button', bs => bs.map(x => x.textContent)); assert.ok(names.some(n => n.startsWith('<img src=x')), 'wallet names are shown literally: ' + names.join(' | '));
    assert.equal(await page.$('#mintbox img[src="x"], #mintbox script'), null); assert.equal(await page.evaluate(() => window.__pwned), undefined);
    await page.click('#mintbox .wallet button'); await page.waitForSelector('#disconnect');
    assert.ok((await page.$eval('#collPick', s => s.options[0].textContent)).startsWith('<img src=x'), 'the contract name is shown literally');
    assert.equal(await page.$('#mintbox img[src="x"], #mintbox script'), null); assert.equal(await page.evaluate(() => window.__pwned), undefined); assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('responses carry the security headers, and the API refuses what it should', async () => {
  const home = await fetch(site.url + '/'), h = k => home.headers.get(k);
  assert.equal(h('x-content-type-options'), 'nosniff'); assert.equal(h('x-frame-options'), 'SAMEORIGIN'); assert.match(h('content-security-policy'), /frame-ancestors 'self'/); assert.match(h('permissions-policy'), /camera=\(\)/);
  const gal = await fetch(site.url + '/gallery'); assert.match(gal.headers.get('content-security-policy'), /default-src 'none'/); assert.equal(gal.headers.get('x-frame-options'), 'DENY');
  const post = (op, body, headers = {}) => fetch(site.url + '/api/gallery/' + op, { method: 'POST', headers: { 'content-type': 'application/json', origin: site.url, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  assert.equal((await post('session', {}, { origin: 'https://evil.example' })).status, 403, 'another site cannot post');
  assert.equal((await post('session', 'a=1', { 'content-type': 'application/x-www-form-urlencoded' })).status, 415, 'only JSON is accepted');
  assert.equal((await post('session', '{"chainId":')).status, 400, 'broken JSON is refused');
  assert.equal((await post('session', { chainId: 1, contract: 'x', wallet: 'y', svgHash: 'z' })).status, 400, 'bad fields are refused');
  assert.equal((await post('admin', { action: 'list' })).status, 401, 'moderation needs the token'); assert.equal((await post('admin', { action: 'list' }, { authorization: 'Bearer guess-guess-guess-guess' })).status, 401);
  assert.equal((await post('register', { sid: '../../etc/passwd', txHash: '0x' + '0'.repeat(64) })).status, 400);
  assert.equal((await post('session', { chainId: 1, contract: '0x' + '1'.repeat(40), wallet: '0x' + '2'.repeat(40), svgHash: 'a'.repeat(64), source: 'x'.repeat(1600000), allowRemix: true })).status, 413, 'oversized bodies are refused');
  for (const p of ['/api/gallery/image?id=../../x', '/api/gallery/item?id=%3Cscript%3E', '/gallery/%3Cscript%3Ealert(1)%3C%2Fscript%3E']){
    const r = await fetch(site.url + p), text = await r.text(); assert.ok([400, 404].includes(r.status), p + ' ' + r.status); assert.doesNotMatch(text, /<script>alert/, 'the request is not echoed back as markup');
  }
  for (const p of ['/package.json', '/vercel.json', '/api/_lib/store.js', '/.git/config', '/tests/helpers.mjs', '/src/mint/mint.js', '/..%2f..%2fetc/passwd']) assert.equal((await fetch(site.url + p)).status, 404, p);
});
