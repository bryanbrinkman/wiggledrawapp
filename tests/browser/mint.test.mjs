// Minting end to end with a pretend wallet and a pretend chain: what is shown before signing, what is sent, and how
// the minted piece reaches the public gallery. No real network, no real transactions.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { browser, closeBrowser, stroke, strokeCount, svgOf } from '../helpers.mjs';
import { startServer } from '../../scripts/dev-server.mjs';
import { memoryStore } from '../../api/_lib/store.js';
import { handle } from '../../api/gallery.js';
import { word } from '../../api/_lib/chain.js';
import { mockChain, sha256, addr } from '../gallery-mock.mjs';

const ALICE = '0x00000000000000000000000000000000000A11cE', FACTORY = '0x83222f791ca243feb0c1fef93a8732ece3001b4b', NEW_CONTRACT = addr(0xabc123);
let site, chain, store, deps, clock = 1_800_000_000_000, blocks;
before(async () => {
  chain = mockChain(); store = memoryStore();
  deps = { store, env: { CRON_SECRET: 'cron-secret-0123' }, now: () => clock, rpc: chain.rpc, ens: async () => null };
  site = await startServer({ deps });
  blocks = setInterval(() => { chain.head++; }, 150);   // the chain keeps producing blocks
});
after(async () => { clearInterval(blocks); await closeBrowser(); await site.close(); });
const listed = async () => { clock += 6000; return JSON.parse((await handle({ method: 'GET', query: { op: 'list', sort: 'oldest' }, headers: {}, ip: 't' + clock }, deps)).body); };

// One browser with a wallet. w collects everything the page asked the wallet for.
async function openEditor({ walletChain = '0xaa36a7', reject = false, blockRegister = false } = {}){
  const b = await browser(), ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route(u => u.origin !== site.url, r => r.abort());
  const w = { methods: [], sent: [], code: new Set([FACTORY]), expect: null, chainId: walletChain, reject, minted: 0 };
  if (chain.tokens.size) w.code.add(NEW_CONTRACT);
  const page = await ctx.newPage(); page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e.message || e)));
  await page.exposeFunction('__walletRpc', async (method, params = []) => {
    w.methods.push(method);
    const p0 = params[0];
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [ALICE];
    if (method === 'eth_chainId') return w.chainId;
    if (method === 'eth_getCode') return w.code.has(String(p0).toLowerCase()) ? '0x6080' : '0x';
    if (method === 'eth_estimateGas') return '0x493e0';
    if (method === 'eth_gasPrice') return '0x3b9aca00';
    if (method === 'eth_getBalance') return '0xde0b6b3a7640000';
    if (method === 'eth_getTransactionReceipt') return chain.receipts.get(p0) || null;
    if (method === 'eth_call'){
      const sel = p0.data.slice(0, 10);
      if (sel === '0x5414dff0') return '0x' + word(BigInt(NEW_CONTRACT));
      if (sel === '0x8da5cb5b') return '0x' + word(BigInt(ALICE));
      if (sel === '0x75794a3c') return '0x' + word([...chain.tokens.keys()].filter(k => k.startsWith(NEW_CONTRACT)).length);
      if (sel === '0x6cbdef61') return '0x' + word(10000);
      return chain.rpc()('eth_call', params);
    }
    if (method === 'eth_sendTransaction'){
      if (w.reject){ const e = new Error('User rejected the request.'); e.code = 4001; throw e; }
      w.sent.push(p0);
      if (p0.to.toLowerCase() === FACTORY){ w.code.add(NEW_CONTRACT); const h = '0x' + sha256('deploy' + w.sent.length + clock); chain.receipts.set(h, { status: '0x1', to: p0.to, from: ALICE, blockNumber: '0x' + (++chain.head).toString(16), logs: [] }); return h; }
      assert.equal(p0.to.toLowerCase(), NEW_CONTRACT, 'the mint goes to the artist’s own contract');
      assert.ok(p0.data.includes(Buffer.from(w.expect.svg).toString('hex')), 'the transaction carries exactly the exported SVG');
      const tokenId = String([...chain.tokens.keys()].filter(k => k.startsWith(NEW_CONTRACT)).length);
      return chain.mint({ contract: NEW_CONTRACT, wallet: ALICE.toLowerCase(), tokenId, svg: w.expect.svg, name: w.expect.name, description: 'Drawn with ChainPainter' });
    }
    throw new Error('wallet: unexpected ' + method);
  });
  await page.addInitScript(() => { window.__cpMintPoll = 200; window.ethereum = { request: ({ method, params }) => window.__walletRpc(method, params), on(){} }; });
  if (blockRegister) await page.route('**/api/gallery/register', r => r.abort());
  await page.goto(site.url + '/');
  await page.evaluate(() => new Promise(res => { localStorage.clear(); localStorage.setItem('chainpainter:intro', '1'); const rq = indexedDB.deleteDatabase('chainpainter'); rq.onsuccess = rq.onerror = rq.onblocked = () => res(); }));
  await page.reload(); await page.waitForFunction(() => window.__cpReady === true);
  await page.click('[data-sec=mint] .sec-t'); await page.click('#mintbox [data-net=sepolia]');
  page.wallet = w; page.closeAll = () => ctx.close();
  return page;
}
async function connectAndContract(page){
  await page.click('#mintbox button:has-text("Connect wallet")'); await page.waitForSelector('#disconnect');
  if (await page.$('#collPick')) return;
  await page.fill('#collName', 'Test Studies'); await page.click('#createBtn'); await page.waitForSelector('#confirmBtn');
  const review = await page.textContent('#review');
  assert.match(review, /Sends to0x83222f791cA243FEb0c1Fef93a8732eCe3001b4b · the ABX series factory/, 'destination contract shown in full: ' + review.slice(0, 200));
  await page.click('#confirmBtn'); await page.waitForFunction(() => /Contract created/.test(document.getElementById('result').textContent), null, { timeout: 15000 });
}
async function mintPiece(page, name, { pts = [[100, 100], [300, 220], [200, 380]] } = {}){
  await stroke(page, pts); await page.fill('#artName', name);
  page.wallet.expect = { svg: await svgOf(page), name };
  await page.click('#mintBtn'); await page.waitForSelector('#confirmBtn');
}

test('review shows network, destination, purpose and costs; the mint lands in the gallery with a share link', async () => {
  const page = await openEditor();
  try {
    assert.equal(await page.getAttribute('#galleryLink', 'href'), '/gallery', 'Gallery is linked from the editor header');
    await connectAndContract(page);
    await mintPiece(page, 'First light');
    const review = await page.textContent('#review');
    assert.match(review, /MintFirst light as #0 of Test Studies/); assert.match(review, /Stored on-chain[\d.]+ KB SVG/);
    assert.ok(review.toLowerCase().includes('mint goes to' + NEW_CONTRACT), 'full destination address: ' + review); assert.match(review, /your contract Test Studies/);
    assert.match(review, /NetworkSepolia \(chain 11155111\) · testnet, free/); assert.match(review, /Estimated fee≈ [\d.]+ ETH · gas [\d,]+/); assert.match(review, /Other costsNone\. No payment is sent with this transaction \(value 0\) and no token approval or signature is requested/);
    // disclosure, on by default, with the remix option off
    assert.equal(await page.isChecked('#galList'), true); assert.equal(await page.isChecked('#galRemix'), false);
    assert.match(await page.textContent('#galOpt'), /title, description, your wallet address and the on-chain image appear at chainpainter\.app\/gallery/);
    assert.equal((await listed()).stats.artworks, 0, 'nothing is listed before the mint');
    await page.click('#confirmBtn');
    await page.waitForFunction(() => /✓ Minted/.test(document.getElementById('result').textContent), null, { timeout: 15000 });
    await page.waitForSelector('#galView', { timeout: 20000 });
    const id = `11155111-${NEW_CONTRACT}-0`;
    assert.equal(await page.getAttribute('#galView', 'href'), '/gallery/' + id);
    await page.click('#galShare'); await page.waitForFunction(() => /Link copied/.test(document.getElementById('galSaid').textContent)); assert.equal(await page.evaluate(() => navigator.clipboard.readText()), site.url + '/gallery/' + id);
    // what the server recorded
    const l = await listed(); assert.equal(l.stats.artworks, 1); const it = l.items[0];
    assert.equal(it.id, id); assert.equal(it.title, 'First light'); assert.equal(it.chain, 'Sepolia'); assert.equal(it.testnet, true); assert.equal(it.via, 'session'); assert.equal(it.remix, false); assert.equal(it.artist, ALICE);
    assert.equal(it.thumb, true, 'a preview picture was attached'); assert.equal((await fetch(site.url + '/api/gallery/thumb?id=' + id)).headers.get('content-type'), 'image/png');
    assert.equal(await (await fetch(site.url + '/api/gallery/image?id=' + id)).text(), page.wallet.expect.svg, 'the gallery serves the minted bytes');
    // wallet safety: two transactions (contract, mint), no value, no signatures, approvals or permission requests
    assert.equal(page.wallet.sent.length, 2); assert.ok(page.wallet.sent.every(t => t.value === '0x0' && t.from.toLowerCase() === ALICE.toLowerCase()));
    assert.deepEqual([...new Set(page.wallet.methods)].filter(m => /sign|approv|permit|permission|watchAsset|decrypt|encrypt/i.test(m)), []);
    assert.deepEqual([...new Set(page.wallet.methods)].sort(), ['eth_call', 'eth_chainId', 'eth_estimateGas', 'eth_gasPrice', 'eth_getBalance', 'eth_getCode', 'eth_getTransactionReceipt', 'eth_requestAccounts', 'eth_sendTransaction']);
    // and it is on the public page
    const g = await page.context().newPage(); await g.goto(site.url + '/gallery'); await g.waitForFunction(() => document.querySelector('#grid .card h2'));
    assert.equal(await g.textContent('#grid .card h2'), 'First light'); assert.match(await g.textContent('#stats'), /^1 artwork by 1 artist\.$/);
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('opting out keeps a mint out of the gallery; opting into remix shares a project that opens as a new project', async () => {
  const page = await openEditor();
  try {
    await connectAndContract(page);
    // opt out
    await mintPiece(page, 'Private one');
    await page.uncheck('#galList'); assert.equal(await page.$('#galRemix'), null); assert.match(await page.textContent('#galOpt'), /It will not be listed/);
    const before = (await listed()).stats.artworks, pendingBefore = Object.keys(await store.hgetall('cp:pending')).length;
    await page.click('#confirmBtn'); await page.waitForFunction(() => /✓ Minted/.test(document.getElementById('result').textContent), null, { timeout: 15000 });
    await page.waitForTimeout(800);
    assert.equal(await page.$('#galResult'), null); assert.equal((await listed()).stats.artworks, before); assert.equal(Object.keys(await store.hgetall('cp:pending')).length, pendingBefore, 'no session was opened');
    // opt back in, with remix
    await mintPiece(page, 'Open source', { pts: [[60, 420], [250, 300], [440, 430]] });
    assert.equal(await page.isChecked('#galList'), false, 'the choice is remembered'); await page.check('#galList'); await page.check('#galRemix');
    await page.click('#confirmBtn'); await page.waitForSelector('#galView', { timeout: 20000 });
    const href = await page.getAttribute('#galView', 'href'), id = href.split('/').pop(), strokes = await strokeCount(page);
    const item = (await listed()).items.find(i => i.id === id); assert.equal(item.remix, true); assert.equal(item.title, 'Open source');
    // a visitor remixes it: it opens as a new project and their own work is kept
    const b = await browser(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); await ctx.route(u => u.origin !== site.url, r => r.abort());
    try {
      const v = await ctx.newPage(); await v.goto(site.url + '/'); await v.waitForFunction(() => window.__cpReady === true);
      await stroke(v, [[50, 50], [90, 90]]); await v.waitForFunction(() => document.getElementById('saveState').dataset.state === 'saved');
      await v.goto(site.url + '/gallery/' + id); await Promise.all([v.waitForURL(u => u.pathname === '/'), v.click('#remix')]); await v.waitForFunction(() => window.__cpReady === true);
      assert.equal(await strokeCount(v), strokes, 'the remix has the artwork’s strokes'); assert.equal(await v.evaluate(() => window.__cp.S.name), 'Open source (remix)'); assert.equal(v.url(), site.url + '/');
      assert.equal(await svgOf(v), page.wallet.expect.svg, 'and exports to the same image');
      await v.waitForFunction(() => document.getElementById('saveState').dataset.state === 'saved');
      await v.click('[data-sec=project] .sec-t'); await v.click('#projList'); await v.waitForSelector('.pitem'); assert.equal(await v.$$eval('.pitem', p => p.length), 2, 'the visitor’s own drawing is still in Projects');
      // an artwork without permission cannot be pulled in by guessing the address
      await v.goto(site.url + '/?remix=11155111-' + NEW_CONTRACT + '-0'); await v.waitForFunction(() => window.__cpReady === true); await v.waitForFunction(() => /cannot be remixed/.test(document.getElementById('toast').textContent));
      await v.goto(site.url + '/?remix=%22%3E%3Cscript%3E'); await v.waitForFunction(() => window.__cpReady === true); await v.waitForFunction(() => /cannot be remixed/.test(document.getElementById('toast').textContent));
    } finally { await ctx.close(); }
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});

test('a rejected signature, the wrong network and a closed tab are all handled', async () => {
  // rejected in the wallet: a plain message, nothing sent, nothing listed
  const no = await openEditor();
  try {
    await connectAndContract(no); const sentBefore = no.wallet.sent.length; no.wallet.reject = true;
    await mintPiece(no, 'Never minted'); const n = (await listed()).stats.artworks;
    await no.click('#confirmBtn'); await no.waitForSelector('#result .err');
    assert.match(await no.textContent('#result .err'), /reject|cancel/i); assert.equal(no.wallet.sent.length, sentBefore, 'nothing was sent'); assert.equal((await listed()).stats.artworks, n);
    assert.equal(await no.isEnabled('#mintBtn'), true, 'and the artist can simply try again');
    assert.equal(await strokeCount(no), 1, 'the drawing is untouched'); assert.deepEqual(no.errors, []);
  } finally { await no.closeAll(); }
  // wallet on another network: minting is disabled until it is switched
  const wrong = await openEditor({ walletChain: '0x1' });
  try {
    await wrong.click('#mintbox button:has-text("Connect wallet")'); await wrong.waitForSelector('#disconnect');
    assert.equal(await wrong.isVisible('#mintbox button:has-text("Switch wallet to Sepolia")'), true); assert.equal(await wrong.isDisabled('#mintBtn'), true); assert.equal(await wrong.isDisabled('#createBtn'), true);
  } finally { await wrong.closeAll(); }
  // the tab goes away right after the wallet sends the mint: the server finds it on its own
  const gone = await openEditor({ blockRegister: true });
  try {
    await connectAndContract(gone); await mintPiece(gone, 'Closed tab', { pts: [[400, 60], [120, 250], [420, 440]] });
    const n = (await listed()).stats.artworks;
    await gone.click('#confirmBtn'); await gone.waitForFunction(() => /✓ Minted/.test(document.getElementById('result').textContent), null, { timeout: 15000 });
    assert.match(await gone.textContent('#galResult'), /waiting for the network to confirm|will list it on its own/);
    assert.equal((await listed()).stats.artworks, n, 'not listed yet: the server never heard the transaction hash');
    assert.equal(JSON.parse(await gone.evaluate(() => localStorage.getItem('chainpainter:gallery-pending'))).length >= 1, true, 'the browser remembers to report it next time');
  } finally { await gone.closeAll(); }
  const n = (await listed()).stats.artworks; clock += 3 * 60000;
  // too early: the mint is not yet buried under the confirmations the server asks for
  const early = chain.head; chain.head = Number(BigInt(chain.logs.at(-1).blockNumber)); clearInterval(blocks);
  const first = JSON.parse((await handle({ method: 'GET', query: { op: 'reconcile' }, headers: { authorization: 'Bearer cron-secret-0123' }, ip: 'cron' }, deps)).body);
  assert.equal(first.registered, 0, 'an unconfirmed mint is not listed'); assert.equal((await listed()).stats.artworks, n);
  chain.head = Math.max(early, chain.head) + 5; clock += 3 * 60000;
  const out = JSON.parse((await handle({ method: 'GET', query: { op: 'reconcile' }, headers: { authorization: 'Bearer cron-secret-0123' }, ip: 'cron' }, deps)).body);
  assert.ok(out.registered >= 1, JSON.stringify(out)); const l = await listed(); assert.equal(l.stats.artworks, n + 1); assert.ok(l.items.some(i => i.title === 'Closed tab' && i.via === 'session'));
});
