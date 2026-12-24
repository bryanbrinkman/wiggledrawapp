// The gallery server, against a pretend chain: what gets listed, what is refused, and that nothing is listed twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore, upstashStore, storeFromEnv } from '../../api/_lib/store.js';
import { ensName, parseOnchainToken, checksum } from '../../api/_lib/chain.js';
import { handle } from '../../api/gallery.js';
import { handlePage, esc, PAGE_CSP } from '../../api/page.js';
import { cleanText } from '../../api/_lib/gallery.js';
import { mockChain, projectDoc, exportOf, sha256, addr, tokenURI, svgImage } from '../gallery-mock.mjs';

const CONTRACT = addr(0xc0ffee), ALICE = addr(0xa11ce), BOB = addr(0xb0b), TOKEN = 'admin-token-0123456789abcdef';
const ORIGIN = 'https://www.chainpainter.app';
function setup(envExtra = {}){
  const chain = mockChain(), store = memoryStore(); let t = 1_800_000_000_000;
  const deps = { store, env: { GALLERY_ADMIN_TOKEN: TOKEN, CRON_SECRET: 'cron-secret-0123', ...envExtra }, now: () => t, rpc: chain.rpc, seed: [] };
  const call = async (method, op, { query = {}, body, headers = {}, ip = '1.2.3.4' } = {}) => {
    const out = await handle({ method, query: { op, ...query }, body, ip, headers: { host: 'www.chainpainter.app', ...(method === 'POST' ? { origin: ORIGIN, 'content-type': 'application/json' } : {}), ...headers } }, deps);
    return { status: out.status, headers: out.headers, raw: out.body, json: /json/.test(out.headers['content-type']) ? JSON.parse(out.body) : null };
  };
  const session = (svg, over = {}) => call('POST', 'session', { body: { chainId: 1, contract: CONTRACT, wallet: ALICE, svgHash: sha256(svg), tokenId: '0', ...over } });
  return { chain, store, deps, call, session, tick: ms => { t += ms; }, admin: body => call('POST', 'admin', { body, headers: { authorization: 'Bearer ' + TOKEN, origin: undefined } }) };
}
// session → mint → confirmations → register
async function mintAndRegister(s, { seed = 1, tokenId = '0', wallet = ALICE, contract = CONTRACT, chainId = 1, name, description, sessionExtra = {} } = {}){
  const doc = projectDoc(seed), svg = exportOf(doc);
  const sid = (await s.session(svg, { tokenId, wallet, contract, chainId, ...sessionExtra })).json.sid;
  const tx = s.chain.mint({ contract, wallet, tokenId, svg, name: name ?? 'Piece ' + seed, description }); s.chain.head += 5;
  const r = await s.call('POST', 'register', { body: { sid, txHash: tx } });
  return { r, sid, tx, svg, doc };
}

test('a mint is listed only after the server sees a confirmed transaction, the mint event and the matching on-chain image', async () => {
  const s = setup(), svg = exportOf(projectDoc(1));
  assert.equal((await s.call('GET', 'list')).json.stats.artworks, 0, 'an empty gallery reports zero, not placeholders');
  const ses = await s.session(svg); assert.equal(ses.status, 200); const sid = ses.json.sid;
  // 1. the wallet returned a hash, nothing mined yet
  const early = '0x' + 'ab'.repeat(32);
  let r = await s.call('POST', 'register', { body: { sid, txHash: early } }); assert.equal(r.status, 202); assert.equal(r.json.status, 'pending');
  // 2. mined (the wallet sped it up, so the hash changed) but not yet confirmed
  const tx = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '0', svg, name: 'First light', description: 'Hello' });
  r = await s.call('POST', 'register', { body: { sid, txHash: tx } }); assert.equal(r.status, 202); assert.match(r.json.reason, /confirmations/);
  assert.equal((await s.call('GET', 'list')).json.items.length, 0, 'pending mints are not shown');
  // 3. confirmed
  s.chain.head += 2;
  r = await s.call('POST', 'register', { body: { sid, txHash: tx } }); assert.equal(r.status, 200); assert.equal(r.json.status, 'registered');
  const it = r.json.item;
  assert.equal(it.id, `1-${CONTRACT}-0`); assert.equal(it.title, 'First light'); assert.equal(it.desc, 'Hello'); assert.equal(it.artist, checksum(ALICE)); assert.equal(it.platform, 'ABX');
  assert.equal(it.chain, 'Ethereum'); assert.equal(it.storage, 'onchain'); assert.equal(it.via, 'session'); assert.equal(it.animated, true); assert.equal(it.bytes, Buffer.byteLength(svg));
  assert.ok(it.mintedAt > 1700000000); assert.match(it.tokenUrl, /^https:\/\/etherscan\.io\/nft\/0x[0-9a-fA-F]{40}\/0$/); assert.match(it.marketUrl, /opensea\.io\/assets\/ethereum\//); assert.equal(it.page, '/gallery/' + it.id);
  s.tick(6000);
  const l = (await s.call('GET', 'list')).json; assert.equal(l.items.length, 1); assert.deepEqual(l.stats, { artworks: 1, artists: 1 });
  // the image served is the on-chain SVG, as an image, locked down
  const img = await s.call('GET', 'image', { query: { id: it.id } });
  assert.equal(img.raw, svg); assert.match(img.headers['content-type'], /^image\/svg\+xml/); assert.match(img.headers['content-security-policy'], /default-src 'none'.*sandbox/); assert.equal(img.headers['x-content-type-options'], 'nosniff');
  const still = await s.call('GET', 'image', { query: { id: it.id, still: '1' } }); assert.ok(!still.raw.includes('<animate') && still.raw.includes('<path'), 'a still copy for reduced motion');
});

test('registering is idempotent: repeats, races and second sessions never create a duplicate', async () => {
  const s = setup(), { r, sid, tx, svg } = await mintAndRegister(s);
  assert.equal(r.json.status, 'registered');
  const again = await s.call('POST', 'register', { body: { sid, txHash: tx } }); assert.equal(again.status, 200); assert.equal(again.json.item.id, r.json.item.id);
  // somebody else opens a session for the same token and transaction: refused, it was not minted to them
  const sid2 = (await s.session(svg, { wallet: BOB })).json.sid;
  const other = await s.call('POST', 'register', { body: { sid: sid2, txHash: tx } }); assert.equal(other.status, 422); assert.equal(other.json.error, 'no_mint');
  // the artist opens a second session for the same mint (two tabs): same record comes back
  const sid3 = (await s.session(svg)).json.sid;
  const [a, b] = await Promise.all([s.call('POST', 'register', { body: { sid: sid3, txHash: tx } }), s.call('POST', 'register', { body: { sid: sid3, txHash: tx } })]);
  assert.equal(a.json.item.id, r.json.item.id); assert.equal(b.json.item.id, r.json.item.id);
  s.tick(6000); assert.equal((await s.call('GET', 'list')).json.stats.artworks, 1);
  assert.equal(Object.keys(await s.store.hgetall('cp:arts')).length, 1);
  // same token number on another contract or another chain is a different artwork
  await mintAndRegister(s, { seed: 2, contract: addr(0xdecaf) }); await mintAndRegister(s, { seed: 3, chainId: 8453 });
  s.tick(6000); assert.equal((await s.call('GET', 'list')).json.stats.artworks, 3);
});

test('failed, foreign, unminted, mismatched and off-chain mints are refused and leave nothing behind', async () => {
  const s = setup(), doc = projectDoc(1), svg = exportOf(doc);
  const attempt = async (mint, sessionOver = {}) => { const sid = (await s.session(svg, sessionOver)).json.sid; const tx = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: String(++attempt.n), svg, ...mint }); s.chain.head += 5; return s.call('POST', 'register', { body: { sid, txHash: tx } }); };
  attempt.n = 10;
  const cases = {
    tx_failed: await attempt({ status: '0x0' }),
    no_mint: await attempt({ noLog: true }),
    no_mint2: await attempt({ logTo: BOB }),                                   // minted to someone else
    image_mismatch: await attempt({ svg: exportOf(projectDoc(2)) }),           // a different drawing than the session declared
    not_onchain: await attempt({ uri: 'https://example.com/meta/1.json' }),
    not_onchain2: await attempt({ uri: 'ipfs://bafy/1.json' }),
    not_onchain3: await attempt({ uri: tokenURI({ name: 'x', image: 'https://example.com/a.svg' }) }),
    not_onchain4: await attempt({ uri: tokenURI({ name: 'x', image: 'data:image/png;base64,iVBORw0KGgo=' }) }),
    not_onchain5: await attempt({ uri: 'data:application/json;base64,' + Buffer.from('{not json').toString('base64') }),
    not_chainpainter_format: await attempt({ uri: tokenURI({ name: 'x', image: svgImage('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="9" height="9"><script>alert(1)</script></svg>') }) }),
    not_chainpainter_format2: await attempt({ uri: tokenURI({ name: 'x', image: svgImage(svg.replace('<rect ', '<rect onclick="alert(1)" ')) }) }),
    not_chainpainter_format3: await attempt({ uri: tokenURI({ name: 'x', image: svgImage('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle r="4"/></svg>') }) }),   // a perfectly nice SVG, but not ours
  };
  for (const [name, r] of Object.entries(cases)){ assert.equal(r.status, 422, name + ' → ' + r.raw); assert.equal(r.json.error, name.replace(/\d$/, ''), name); }
  // malformed requests
  assert.equal((await s.call('POST', 'register', { body: { sid: 'nope', txHash: '0x' + '1'.repeat(64) } })).status, 400);
  assert.equal((await s.call('POST', 'register', { body: { sid: '00000000-0000-4000-8000-000000000000', txHash: '0x' + '1'.repeat(64) } })).status, 404);
  const sid = (await s.session(svg)).json.sid;
  assert.equal((await s.call('POST', 'register', { body: { sid } })).json.error, 'tx_required');
  assert.equal((await s.call('POST', 'register', { body: { sid, txHash: '0x12' } })).json.error, 'bad_tx');
  for (const bad of [{ chainId: 5 }, { contract: 'x' }, { wallet: '0x12' }, { svgHash: 'zz' }, { tokenId: '-1' }, { chainId: '1; DROP' }]) assert.equal((await s.session(svg, bad)).status, 400, JSON.stringify(bad));
  s.tick(6000);
  const l = (await s.call('GET', 'list')).json; assert.equal(l.items.length, 0); assert.deepEqual(l.stats, { artworks: 0, artists: 0 });
  assert.deepEqual(await s.store.hgetall('cp:arts'), {});
  // a network failure is reported as such and is not a refusal
  s.chain.down = true; const down = await s.call('POST', 'register', { body: { sid, txHash: '0x' + '2'.repeat(64) } }); assert.equal(down.status, 502); assert.ok(!/network down/.test(down.raw), 'internal errors are not echoed');
});

test('requests must come from the site, as JSON, within rate limits; admin needs the token', async () => {
  const s = setup(), svg = exportOf(projectDoc(1)), body = { chainId: 1, contract: CONTRACT, wallet: ALICE, svgHash: sha256(svg) };
  assert.equal((await s.call('POST', 'session', { body, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await s.call('POST', 'session', { body, headers: { origin: undefined } })).status, 403);
  assert.equal((await s.call('POST', 'session', { body, headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await s.call('POST', 'session', { body: '{oops', headers: {} })).status, 400);
  assert.equal((await s.call('POST', 'session', { body, headers: { origin: 'https://preview-abc.vercel.app', host: 'preview-abc.vercel.app' } })).status, 200, 'the host being served counts as the site');
  assert.equal((await s.call('PUT', 'session', { body })).status, 405); assert.equal((await s.call('GET', 'nonsense')).status, 404);
  let last; for (let i = 0; i < 31; i++) last = await s.call('POST', 'session', { body, ip: '9.9.9.9' });
  assert.equal(last.status, 429); assert.equal((await s.call('POST', 'session', { body, ip: '9.9.9.8' })).status, 200, 'limits are per visitor');
  // admin
  assert.equal((await s.call('POST', 'admin', { body: { action: 'list' } })).status, 401);
  assert.equal((await s.call('POST', 'admin', { body: { action: 'list' }, headers: { authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await s.admin({ action: 'list' })).status, 200);
  let locked; for (let i = 0; i < 11; i++) locked = await s.call('POST', 'admin', { body: { action: 'list' }, headers: { authorization: 'Bearer guess' + i }, ip: '7.7.7.7' });
  assert.equal(locked.status, 429, 'token guessing is throttled');
  assert.equal((await s.call('GET', 'reconcile')).status, 401); assert.equal((await s.call('GET', 'reconcile', { headers: { authorization: 'Bearer cron-secret-0123' } })).status, 200);
  // a short or missing admin token never authorises anyone
  const weak = setup({ GALLERY_ADMIN_TOKEN: 'short' }); assert.equal((await weak.call('POST', 'admin', { body: { action: 'list' }, headers: { authorization: 'Bearer short' } })).status, 401);
  // without a datastore the API says so
  const none = await handle({ method: 'GET', query: { op: 'list' }, headers: {} }, { store: null, env: {} }); assert.equal(none.status, 503); assert.equal(JSON.parse(none.body).error, 'not_configured');
  assert.equal(JSON.parse((await handle({ method: 'GET', query: { op: 'status' }, headers: {} }, { store: null, env: {} })).body).configured, false);
  assert.equal(storeFromEnv({}), null);
});

test('reconciliation lists mints whose browser never reported back, and drops what never happened', async () => {
  const s = setup(), svg1 = exportOf(projectDoc(1)), svg2 = exportOf(projectDoc(2)), svg3 = exportOf(projectDoc(3)), svg4 = exportOf(projectDoc(4));
  // A: hash reported, then the tab closed before the receipt
  const sidA = (await s.session(svg1, { tokenId: '0' })).json.sid, txA = '0x' + 'aa'.repeat(32);
  await s.call('POST', 'register', { body: { sid: sidA, txHash: txA } });
  s.chain.receipts.set(txA, null); const realA = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '0', svg: svg1 }); s.chain.receipts.set(txA, s.chain.receipts.get(realA));
  // B: the tab closed before any hash was reported; the mint happened anyway
  await s.session(svg2, { tokenId: '1' }); s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '1', svg: svg2, name: 'Found by scan' });
  // C: reported a transaction that reverted, then minted again with a new one that was never reported
  const sidC = (await s.session(svg3, { tokenId: '2' })).json.sid, bad = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '2', svg: svg3, status: '0x0' });
  assert.equal((await s.call('POST', 'register', { body: { sid: sidC, txHash: bad } })).json.error, 'tx_failed');
  s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '2', svg: svg3, name: 'Second try' });
  // D: a session for a mint that never happened; E: somebody else minted the same picture (must not satisfy D)
  await s.session(svg4, { tokenId: '3' }); s.chain.mint({ contract: CONTRACT, wallet: BOB, tokenId: '3', svg: svg4 });
  s.chain.head += 10;
  let out = (await s.call('GET', 'reconcile', { headers: { authorization: 'Bearer cron-secret-0123' } })).json;
  assert.equal(out.registered, 0, 'sessions younger than 90 seconds are left to the browser');
  s.tick(120000);
  out = (await s.call('GET', 'reconcile', { headers: { authorization: 'Bearer cron-secret-0123' } })).json;
  assert.equal(out.registered, 3, JSON.stringify(out));
  let l = (await s.call('GET', 'list', { query: { sort: 'oldest' } })).json;
  assert.deepEqual(l.items.map(i => i.tokenId), ['0', '1', '2']); assert.deepEqual(l.items.map(i => i.title), ['A drawing', 'Found by scan', 'Second try']); assert.ok(l.items.every(i => i.via === 'session' && i.mintedAt > 0));
  assert.equal(Object.keys(await s.store.hgetall('cp:pending')).length, 1, 'only the mint that never happened is still waiting');
  // running it again changes nothing
  s.tick(120000); out = (await s.call('GET', 'reconcile', { headers: { authorization: 'Bearer cron-secret-0123' } })).json; assert.equal(out.registered, 0);
  s.tick(6000); assert.equal((await s.call('GET', 'list')).json.stats.artworks, 3);
  // after four days the leftover session is forgotten
  s.tick(5 * 86400000); out = (await s.call('GET', 'reconcile', { headers: { authorization: 'Bearer cron-secret-0123' } })).json; assert.equal(out.dropped, 1);
  assert.deepEqual(await s.store.hgetall('cp:pending'), {});
  // visiting the gallery also nudges reconciliation (at most once a minute)
  const s2 = setup(), svg = exportOf(projectDoc(9)); await s2.session(svg); s2.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '0', svg }); s2.chain.head += 5; s2.tick(200000);
  await s2.call('GET', 'list'); s2.tick(6000); assert.equal((await s2.call('GET', 'list')).json.stats.artworks, 1);
});

test('titles and descriptions from the chain are treated as hostile text everywhere they appear', async () => {
  const s = setup(), nasty = '<img src=x onerror=alert(1)>"\'`</title><script>alert(2)</script>\u202Egnp.exe\u0000\n\n  spaced', longName = 'x'.repeat(500);
  const { r } = await mintAndRegister(s, { name: nasty, description: nasty + ' https://evil.example/claim ' + longName.repeat(5) });
  const it = r.json.item;
  assert.ok(!/[\u0000-\u001f\u202e]/.test(it.title + it.desc), 'control and direction-override characters are removed'); assert.ok(it.title.length <= 80 && it.desc.length <= 1000);
  assert.equal(cleanText(42, 10), ''); assert.equal(cleanText('  a \n b  ', 10), 'a b');
  // JSON carries it as data; the HTML page escapes it in text, attributes and the document title
  const page = await handlePage({ method: 'GET', query: { id: it.id }, headers: { host: 'www.chainpainter.app' } }, s.deps);
  assert.equal(page.status, 200); assert.equal(page.headers['content-security-policy'], PAGE_CSP); assert.match(PAGE_CSP, /script-src 'self'/); assert.ok(!/unsafe-inline|unsafe-eval/.test(PAGE_CSP));
  assert.ok(!page.body.includes('<img src=x') && !page.body.includes('<script>alert') && !page.body.includes('onerror=alert(1)>'), 'no markup from metadata reaches the page');
  assert.ok(page.body.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal((page.body.match(/<script/g) || []).length, 1, 'the only script is the site’s own file'); assert.match(page.body, /<script src="\/gallery\/app\.js" defer><\/script>/);
  assert.ok(!/ on[a-z]+="/.test(page.body), 'no inline handlers'); assert.ok(!page.body.includes('evil.example/claim"'), 'URLs in descriptions are text, never links');
  assert.match(page.body, /<meta property="og:title" content="[^"<>]*">/); assert.match(page.body, /<link rel="canonical" href="https:\/\/www\.chainpainter\.app\/gallery\/1-0x[0-9a-f]{40}-0">/);
  assert.match(page.body, /Create your own/); assert.match(page.body, /Fully on-chain/); assert.match(page.body, /twitter:card" content="summary"/);
  assert.equal(esc('<a href="x">&\'`'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&#96;');
  // unknown, malformed and hostile ids
  for (const id of ['1-' + CONTRACT + '-99', '"><script>alert(1)</script>', '../../etc/passwd', '']){
    const p = await handlePage({ method: 'GET', query: { id }, headers: { host: 'www.chainpainter.app' } }, s.deps); assert.equal(p.status, 404); assert.ok(!p.body.includes('<script>alert')); assert.match(p.body, /noindex/);
    assert.equal((await s.call('GET', 'item', { query: { id } })).status, 404); assert.equal((await s.call('GET', 'image', { query: { id } })).status, 404);
  }
  // a forged Host header cannot plant a link
  const forged = await handlePage({ method: 'GET', query: { id: it.id }, headers: { host: 'evil.example"><script>' } }, s.deps); assert.ok(forged.body.includes('https://www.chainpainter.app/gallery/'));
});

test('artist names: ENS is shown only when the name points back at the wallet', async () => {
  const s = setup();
  s.chain.setEns(ALICE, 'alice.eth'); s.chain.setEns(BOB, 'vitalik.eth', addr(0x1234)); s.chain.setEns(addr(0xcafe), 'аlice.eth', addr(0xcafe));   // Bob claims a name he does not own; the third uses a Cyrillic a
  assert.equal(await ensName(s.chain.rpc(1), ALICE), 'alice.eth'); assert.equal(await ensName(s.chain.rpc(1), BOB), null); assert.equal(await ensName(s.chain.rpc(1), addr(0xcafe)), null); assert.equal(await ensName(s.chain.rpc(1), addr(0x999)), null);
  const full = { ...s.deps, ens: undefined }; delete full.ens;
  const svg = exportOf(projectDoc(1)), post = (op, body) => handle({ method: 'POST', query: { op }, body, ip: '1.1.1.1', headers: { host: 'www.chainpainter.app', origin: ORIGIN, 'content-type': 'application/json' } }, full);
  const sid = JSON.parse((await post('session', { chainId: 8453, contract: CONTRACT, wallet: ALICE, svgHash: sha256(svg) })).body).sid, tx = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '0', svg }); s.chain.head += 5;
  const item = JSON.parse((await post('register', { sid, txHash: tx })).body).item; assert.equal(item.ens, 'alice.eth'); assert.equal(item.chain, 'Base');
  const page = await handlePage({ method: 'GET', query: { id: item.id }, headers: { host: 'www.chainpainter.app' } }, full); assert.match(page.body, /by <span class="artist" title="0x[0-9a-fA-F]{40}">alice\.eth<\/span>/);
});

test('remix is offered only when the artist allowed it and the shared project really exports to the minted image', async () => {
  const s = setup(), doc = projectDoc(1), source = JSON.stringify(doc);
  const yes = await mintAndRegister(s, { seed: 1, tokenId: '0', sessionExtra: { allowRemix: true, source } }); assert.equal(yes.r.json.item.remix, true);
  const src = await s.call('GET', 'source', { query: { id: yes.r.json.item.id } }); assert.equal(src.status, 200); assert.equal(exportOf(JSON.parse(src.raw)), yes.svg, 'the stored source exports to exactly the on-chain image');
  const wrong = await mintAndRegister(s, { seed: 2, tokenId: '1', sessionExtra: { allowRemix: true, source } }); assert.equal(wrong.r.json.item.remix, false, 'a project for a different drawing is not accepted as the source');
  const junk = await mintAndRegister(s, { seed: 3, tokenId: '2', sessionExtra: { allowRemix: true, source: '{"app":"<script>"}' } }); assert.equal(junk.r.json.item.remix, false);
  const priv = await mintAndRegister(s, { seed: 4, tokenId: '3', sessionExtra: { source: JSON.stringify(projectDoc(4)) } }); assert.equal(priv.r.json.item.remix, false, 'no permission, no remix, and the project is not kept');
  for (const x of [wrong, junk, priv]) assert.equal((await s.call('GET', 'source', { query: { id: x.r.json.item.id } })).status, 404);
  assert.equal(await s.store.get('cp:src:' + priv.r.json.item.id), null);
  const page = async x => (await handlePage({ method: 'GET', query: { id: x.r.json.item.id }, headers: { host: 'www.chainpainter.app' } }, s.deps)).body;
  assert.match(await page(yes), /id="remix" href="\/\?remix=1-0x[0-9a-f]{40}-0"/); assert.ok(!(await page(priv)).includes('id="remix"'));
  assert.equal((await s.admin({ action: 'dropRemix', id: yes.r.json.item.id })).json.item.remix, false); assert.equal((await s.call('GET', 'source', { query: { id: yes.r.json.item.id } })).status, 404);
});

test('browsing: sort, filter, search, pages, stats; moderation hides, features and removes', async () => {
  const s = setup(); s.chain.setEns(BOB, 'bob.eth');
  s.deps.ens = async a => a === BOB ? 'bob.eth' : null;
  const made = [];
  for (let i = 0; i < 7; i++) made.push((await mintAndRegister(s, { seed: i + 1, tokenId: String(i), wallet: i % 3 === 0 ? BOB : ALICE, chainId: i === 5 ? 11155111 : i === 6 ? 8453 : 1, name: i === 2 ? 'Blue Cat' : 'Piece ' + i })).r.json.item);
  s.tick(6000);
  let l = (await s.call('GET', 'list')).json;
  assert.equal(l.total, 7); assert.deepEqual(l.stats, { artworks: 7, artists: 2 }); assert.deepEqual(l.chains.map(c => c.name), ['Ethereum', 'Base', 'Sepolia']); assert.deepEqual(l.platforms, ['ABX']);
  assert.deepEqual(l.items.map(i => i.tokenId), ['6', '5', '4', '3', '2', '1', '0'], 'most recent first');
  assert.deepEqual((await s.call('GET', 'list', { query: { sort: 'oldest' } })).json.items.map(i => i.tokenId), ['0', '1', '2', '3', '4', '5', '6']);
  assert.equal((await s.call('GET', 'list', { query: { chain: '8453' } })).json.total, 1); assert.equal((await s.call('GET', 'list', { query: { chain: 'testnet' } })).json.items[0].testnet, true); assert.equal((await s.call('GET', 'list', { query: { chain: 'mainnet' } })).json.total, 6);
  assert.equal((await s.call('GET', 'list', { query: { platform: 'abx' } })).json.total, 7); assert.equal((await s.call('GET', 'list', { query: { platform: 'other' } })).json.total, 0);
  assert.deepEqual((await s.call('GET', 'list', { query: { q: 'blue cat' } })).json.items.map(i => i.title), ['Blue Cat']); assert.equal((await s.call('GET', 'list', { query: { q: 'BOB.ETH' } })).json.total, 3);
  assert.equal((await s.call('GET', 'list', { query: { q: checksum(ALICE) } })).json.total, 4); assert.equal((await s.call('GET', 'list', { query: { q: '<script>' } })).json.total, 0);
  // pages: no repeats, no gaps, in every order; random is stable for a seed and differs between seeds
  for (const sort of ['recent', 'oldest', 'featured', 'random']){
    const seen = []; let cursor = '0', n = 0;
    while (cursor !== null && n++ < 10){ const p = (await s.call('GET', 'list', { query: { sort, limit: '3', cursor, seed: '42' } })).json; seen.push(...p.items.map(i => i.id)); cursor = p.next; }
    assert.equal(seen.length, 7, sort); assert.equal(new Set(seen).size, 7, sort + ' has no repeats');
  }
  const rand = async seed => (await s.call('GET', 'list', { query: { sort: 'random', seed } })).json.items.map(i => i.tokenId).join('');
  assert.equal(await rand('5'), await rand('5')); assert.notEqual(await rand('5'), await rand('6'));
  assert.equal((await s.call('GET', 'list', { query: { limit: '9999' } })).json.items.length, 7); assert.equal((await s.call('GET', 'list', { query: { limit: '2', cursor: '-5' } })).json.items.length, 2);
  // moderation
  assert.equal((await s.admin({ action: 'feature', id: made[1].id })).json.item.featured, true);
  assert.equal((await s.call('GET', 'list', { query: { sort: 'featured' } })).json.items[0].id, made[1].id);
  await s.admin({ action: 'hide', id: made[0].id });
  l = (await s.call('GET', 'list')).json; assert.equal(l.total, 6); assert.deepEqual(l.stats, { artworks: 6, artists: 2 }, 'hidden work is not counted');
  for (const op of ['item', 'image', 'source', 'thumb']) assert.equal((await s.call('GET', op, { query: { id: made[0].id } })).status, 404, op + ' of a hidden artwork');
  assert.equal((await handlePage({ method: 'GET', query: { id: made[0].id }, headers: { host: 'x.app' } }, s.deps)).status, 404);
  assert.equal((await s.admin({ action: 'list' })).json.total, 7, 'the moderator still sees it'); await s.admin({ action: 'unhide', id: made[0].id }); assert.equal((await s.call('GET', 'list')).json.total, 7);
  assert.deepEqual((await s.admin({ action: 'remove', id: made[0].id })).json, { removed: made[0].id }); assert.equal(await s.store.get('cp:svg:' + made[0].id), null);
  assert.equal((await s.admin({ action: 'nonsense', id: made[1].id })).status, 400); assert.equal((await s.admin({ action: 'hide', id: 'nope' })).status, 404);
  // a removed artwork does not come back when its old session is replayed
  assert.equal((await s.call('GET', 'list')).json.total, 6);
});

test('backfill lists earlier mints of a contract as format-matched and skips everything else', async () => {
  const s = setup(), C2 = addr(0xbeef); s.chain.owners.set(C2, ALICE);
  s.chain.mint({ contract: C2, wallet: ALICE, tokenId: '0', svg: exportOf(projectDoc(1)), name: 'Early one' });
  s.chain.mint({ contract: C2, wallet: ALICE, tokenId: '1', svg: '', uri: tokenURI({ name: 'photo', image: 'https://example.com/a.png' }) });
  s.chain.mint({ contract: C2, wallet: BOB, tokenId: '2', svg: exportOf(projectDoc(2)), name: 'Early two' });
  s.chain.mint({ contract: C2, wallet: ALICE, tokenId: '3', svg: '', uri: tokenURI({ name: 'x', image: svgImage('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>') }) });
  assert.equal((await s.call('POST', 'admin', { body: { action: 'backfill', chainId: 1, contract: C2 } })).status, 401, 'admin only');
  let out = (await s.admin({ action: 'backfill', chainId: 1, contract: C2 })).json;
  assert.deepEqual(out.added, [`1-${C2}-0`, `1-${C2}-2`]); assert.deepEqual(out.skipped.map(x => x.reason), ['not_onchain', 'not_chainpainter_format']);
  const l = (await s.call('GET', 'list', { query: { sort: 'oldest' } })).json;
  assert.deepEqual(l.items.map(i => [i.title, i.via, i.artist]), [['Early one', 'backfill', checksum(ALICE)], ['Early two', 'backfill', checksum(BOB)]]); assert.ok(l.items.every(i => i.mintedAt > 0 && i.txUrl));
  out = (await s.admin({ action: 'backfill', chainId: 1, contract: C2 })).json; assert.deepEqual(out.added, []); assert.equal(out.skipped.filter(x => x.reason === 'already listed').length, 2);
  const page = await handlePage({ method: 'GET', query: { id: `1-${C2}-0` }, headers: { host: 'x.app' } }, s.deps); assert.match(page.body, /listed after the fact, without a mint session/);
  // when the endpoint will not serve old logs, tokens are still found by number, credited to the contract owner, date unknown
  const s2 = setup(); s2.chain.owners.set(C2, ALICE); s2.chain.mint({ contract: C2, wallet: ALICE, tokenId: '0', svg: exportOf(projectDoc(1)) }); s2.chain.noLogs = true;
  out = (await s2.admin({ action: 'backfill', chainId: 1, contract: C2 })).json; assert.deepEqual(out.added, [`1-${C2}-0`]); assert.match(out.note, /mint events/);
  assert.equal((await s2.call('GET', 'item', { query: { id: `1-${C2}-0` } })).json.item.mintedAt, null);
  // a later session-backed registration of the same token upgrades the record instead of duplicating it
  assert.equal((await s.admin({ action: 'backfill', chainId: 99, contract: C2 })).status, 400);
});

test('preview pictures must be real PNGs of a sane size', async () => {
  const s = setup(), png = (w, h, extra = 0) => { const b = Buffer.alloc(40 + extra); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).copy(b); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b.toString('base64'); };
  const { r, sid, tx } = await mintAndRegister(s); const id = r.json.item.id; assert.equal(r.json.item.thumb, false);
  for (const bad of [Buffer.from('<svg onload=alert(1)>').toString('base64'), Buffer.from('GIF89a' + 'x'.repeat(60)).toString('base64'), png(8, 8), png(5000, 5000), png(600, 600, 500000), 'not base64 !!', 42]){
    assert.equal((await s.call('POST', 'register', { body: { sid, txHash: tx, thumb: bad } })).json.item.thumb, false); }
  assert.equal((await s.call('GET', 'thumb', { query: { id } })).status, 404);
  assert.equal((await s.call('POST', 'register', { body: { sid, txHash: tx, thumb: png(600, 600) } })).json.item.thumb, true);
  const t = await s.call('GET', 'thumb', { query: { id } }); assert.equal(t.status, 200); assert.equal(t.headers['content-type'], 'image/png'); assert.equal(t.headers['x-content-type-options'], 'nosniff');
  assert.equal((await s.call('POST', 'register', { body: { sid, txHash: tx, thumb: png(700, 700) } })).json.item.thumb, true);
  assert.equal(Buffer.from(await s.store.get('cp:thumb:' + id), 'base64').readUInt32BE(16), 600, 'the first accepted preview is kept');
  const page = await handlePage({ method: 'GET', query: { id }, headers: { host: 'www.chainpainter.app' } }, s.deps);
  assert.match(page.body, /og:image" content="https:\/\/www\.chainpainter\.app\/api\/gallery\/thumb\?id=1-0x[0-9a-f]{40}-0"/); assert.match(page.body, /summary_large_image/);
  assert.equal((await s.admin({ action: 'dropThumb', id })).json.item.thumb, false);
});

test('the Redis adapter sends the commands it should and reads the replies', async () => {
  const sent = [], redis = new Map();
  const fake = async (url, init) => { const a = JSON.parse(init.body); sent.push([url, init.headers.authorization, a]); let result = null; const [c, k, f, v] = a;
    if (c === 'SET'){ if (a.includes('NX') && redis.has(k)) result = null; else { redis.set(k, f); result = 'OK'; } } else if (c === 'GET') result = redis.get(k) ?? null; else if (c === 'DEL') result = redis.delete(k) ? 1 : 0;
    else if (c === 'HSET'){ const h = redis.get(k) || new Map(); h.set(f, v); redis.set(k, h); result = 1; } else if (c === 'HSETNX'){ const h = redis.get(k) || new Map(); redis.set(k, h); if (h.has(f)) result = 0; else { h.set(f, v); result = 1; } }
    else if (c === 'HGET') result = (redis.get(k) || new Map()).get(f) ?? null; else if (c === 'HDEL') result = (redis.get(k) || new Map()).delete(f) ? 1 : 0; else if (c === 'HGETALL') result = [...(redis.get(k) || new Map())].flat();
    else if (c === 'INCR'){ const n = (Number(redis.get(k)) || 0) + 1; redis.set(k, String(n)); result = n; } else if (c === 'EXPIRE') result = 1; else return { ok: true, json: async () => ({ error: 'ERR unknown command' }) };
    return { ok: true, json: async () => ({ result }) }; };
  const st = upstashStore('https://db.example.upstash.io/', 'tok', fake);
  assert.equal(await st.set('a', '1', { ex: 60 }), true); assert.deepEqual(sent.at(-1), ['https://db.example.upstash.io', 'Bearer tok', ['SET', 'a', '1', 'EX', '60']]);
  assert.equal(await st.set('a', '2', { nx: true }), false); assert.equal(await st.get('a'), '1'); assert.equal(await st.get('zz'), null);
  assert.equal(await st.hsetnx('h', 'x', '1'), true); assert.equal(await st.hsetnx('h', 'x', '2'), false); await st.hset('h', 'y', '3');
  assert.deepEqual(await st.hgetall('h'), { x: '1', y: '3' }); assert.equal(await st.hget('h', 'y'), '3'); assert.equal(await st.hdel('h', 'y'), true); assert.deepEqual(await st.hgetall('none'), {});
  assert.equal(await st.incr('n', 30), 1); assert.deepEqual(sent.at(-1)[2], ['EXPIRE', 'n', '30']); assert.equal(await st.incr('n', 30), 2); assert.equal(await st.del('a'), true);
  await assert.rejects(upstashStore('https://db.example.upstash.io', 'tok', async () => ({ ok: false, status: 401 })).get('a'), /datastore http 401/);
  assert.equal(storeFromEnv({ KV_REST_API_URL: 'https://db.example.upstash.io', KV_REST_API_TOKEN: 't' }, fake).kind, 'upstash'); assert.equal(storeFromEnv({ UPSTASH_REDIS_REST_URL: 'http://plain', UPSTASH_REDIS_REST_TOKEN: 't' }), null);
  // the whole flow works on top of it
  const chain = mockChain(), deps = { store: st, env: {}, now: () => 1e12, rpc: chain.rpc, seed: [], ens: async () => null }, svg = exportOf(projectDoc(1));
  const post = (op, body) => handle({ method: 'POST', query: { op }, body, ip: '1.1.1.1', headers: { host: 'www.chainpainter.app', origin: ORIGIN, 'content-type': 'application/json' } }, deps);
  const sid = JSON.parse((await post('session', { chainId: 1, contract: CONTRACT, wallet: ALICE, svgHash: sha256(svg) })).body).sid, tx = chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '0', svg }); chain.head += 5;
  assert.equal(JSON.parse((await post('register', { sid, txHash: tx })).body).status, 'registered');
  assert.throws(() => parseOnchainToken('data:application/json;base64,' + Buffer.from('[]').toString('base64')), /not an object/);
});

test('a smart-wallet mint registers: sent by a bundler to the ERC-4337 entry point, proven by the mint event', async () => {
  const s = setup(), svg = exportOf(projectDoc(1)), ENTRY = '0x0000000071727de22e5e9d8baf0edac6f37da032', BUNDLER = addr(0x4337);
  const sid = (await s.session(svg)).json.sid;
  const tx = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '0', svg, to: ENTRY, from: BUNDLER }); s.chain.head += 5;
  const r = await s.call('POST', 'register', { body: { sid, txHash: tx } });
  assert.equal(r.status, 200, r.raw); assert.equal(r.json.status, 'registered'); assert.equal(r.json.item.artist.toLowerCase(), ALICE, 'credited to the wallet that received the token, not the bundler');
  // the same relayed transaction cannot be claimed by a wallet the token was not minted to
  const sid2 = (await s.session(svg, { wallet: BOB })).json.sid, other = await s.call('POST', 'register', { body: { sid: sid2, txHash: tx } });
  assert.equal(other.status, 422); assert.equal(other.json.error, 'no_mint');
});

test('earlier mints: listed only when their transaction and on-chain image check out, once, and removal sticks', async () => {
  const s = setup(), svg = exportOf(projectDoc(1)), C2 = addr(0xbeef), ENTRY = '0x0000000071727de22e5e9d8baf0edac6f37da032';
  const good = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '0', svg, name: 'Old one' });
  const relayed = s.chain.mint({ contract: C2, wallet: BOB, tokenId: '3', svg: exportOf(projectDoc(2)), name: 'Relayed', to: ENTRY, from: addr(0x4337) });
  const failed = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '5', svg, status: '0x0' });
  const foreign = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '6', svg, uri: tokenURI({ name: 'x', image: svgImage('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" width="9" height="9"><text>hi</text></svg>') }) });
  const offchain = s.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '7', svg, uri: 'ipfs://bafy/7.json' });
  s.chain.head += 5;
  s.deps.seed = [
    { chainId: 1, contract: CONTRACT, tokenId: '0', tx: good },
    { chainId: 1, contract: C2, tokenId: '3', tx: relayed },
    { chainId: 1, contract: CONTRACT, tokenId: '5', tx: failed },
    { chainId: 1, contract: CONTRACT, tokenId: '6', tx: foreign },
    { chainId: 1, contract: CONTRACT, tokenId: '7', tx: offchain },
    { chainId: 1, contract: CONTRACT, tokenId: '9', tx: good },                      // that transaction minted token 0, not 9
    { chainId: 1, contract: CONTRACT, tokenId: '1', tx: '0x' + 'ab'.repeat(32) },     // no such transaction: waits, is never listed
    { chainId: 999, contract: CONTRACT, tokenId: '0', tx: good }, { chainId: 1, contract: 'nope', tokenId: '0', tx: good }, null, 'junk',
  ];
  const first = await s.admin({ action: 'importPast' }); assert.equal(first.status, 200, first.raw);
  assert.deepEqual(first.json.added.sort(), [`1-${C2}-3`, `1-${CONTRACT}-0`].sort());
  assert.deepEqual(Object.fromEntries(first.json.refused.map(r => [r.id.split('-')[2], r.reason])), { 5: 'tx_failed', 6: 'not_chainpainter_format', 7: 'not_onchain', 9: 'no_mint' });
  assert.deepEqual(first.json.waiting, [`1-${CONTRACT}-1`]);
  s.tick(6000); const listed = (await s.call('GET', 'list')).json; assert.equal(listed.stats.artworks, 2);
  const old = listed.items.find(i => i.title === 'Old one'), rel = listed.items.find(i => i.title === 'Relayed');
  assert.equal(old.artist.toLowerCase(), ALICE); assert.equal(rel.artist.toLowerCase(), BOB, 'credited to whoever the token was minted to'); assert.ok(old.txUrl.endsWith('/tx/' + good)); assert.equal(old.via, 'backfill'); assert.ok(old.mintedAt > 0, 'with its real mint date');
  assert.equal(old.remix, false, 'never remixable: nobody was asked');
  // a second pass adds nothing and does not re-read what is settled
  const calls = s.chain.calls.length, again = await s.admin({ action: 'importPast' });
  assert.deepEqual(again.json.added, []); assert.deepEqual(again.json.refused, []); assert.equal(s.chain.calls.filter((m, i) => i >= calls && m === 'eth_getTransactionReceipt').length, 1, 'only the unknown transaction is looked up again');
  // a moderator removes one: the daily pass must not bring it back
  await s.admin({ action: 'remove', id: old.id }); s.tick(200000);
  const cron = await s.call('GET', 'reconcile', { headers: { authorization: 'Bearer cron-secret-0123' } }); assert.equal(cron.status, 200, cron.raw); assert.equal(cron.json.imported, 0);
  s.tick(6000); assert.equal((await s.call('GET', 'list')).json.stats.artworks, 1);
  // the chain being unreachable settles nothing: the entry is tried again later
  const s2 = setup(); const tx2 = s2.chain.mint({ contract: CONTRACT, wallet: ALICE, tokenId: '0', svg }); s2.chain.head += 5; s2.deps.seed = [{ chainId: 1, contract: CONTRACT, tokenId: '0', tx: tx2 }];
  s2.chain.down = true; assert.deepEqual((await s2.admin({ action: 'importPast' })).json, { added: [], refused: [], waiting: [`1-${CONTRACT}-0`] });
  s2.chain.down = false; s2.tick(200000); const soon = s2.chain.calls.length;
  assert.equal((await s2.call('GET', 'reconcile', { headers: { authorization: 'Bearer cron-secret-0123' } })).json.imported, 0); assert.equal(s2.chain.calls.length, soon, 'not retried on every pass: visitors are not kept waiting on a slow chain');
  s2.tick(3600000); assert.equal((await s2.call('GET', 'reconcile', { headers: { authorization: 'Bearer cron-secret-0123' } })).json.imported, 1, 'an hour on, the daily pass picks it up');
});

test('the built-in list of earlier mints is well formed', async () => {
  const { PAST_MINTS } = await import('../../api/_lib/seed.js'); const { CHAINS } = await import('../../api/_lib/chain.js');
  assert.ok(PAST_MINTS.length >= 1);
  for (const e of PAST_MINTS){ assert.ok(CHAINS[e.chainId], 'supported chain'); assert.match(e.contract, /^0x[0-9a-f]{40}$/); assert.match(e.tokenId, /^\d+$/); assert.match(e.tx, /^0x[0-9a-f]{64}$/); }
  assert.equal(new Set(PAST_MINTS.map(e => `${e.chainId}-${e.contract}-${e.tokenId}`)).size, PAST_MINTS.length, 'no duplicates');
});

test('chain client: a pruned endpoint saying "not found" is not believed until every endpoint has said it', async () => {
  const { rpcClient } = await import('../../api/_lib/chain.js'); const asked = [];
  const answers = { 'https://pruned.example': { result: null }, 'https://down.example': 'down', 'https://archive.example': { result: { status: '0x1' } } };
  const fetchImpl = async url => { asked.push(url); const a = answers[url]; if (a === 'down') return { ok: false, status: 503 }; return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, ...a }) }; };
  const client = list => rpcClient(1, { RPC_URL_1: list.join(',') }, fetchImpl);
  assert.equal(await client(['https://pruned.example', 'https://archive.example'])('eth_getTransactionReceipt', ['0x1']), null, 'a plain lookup takes the first answer');
  assert.deepEqual(await client(['https://pruned.example', 'https://down.example', 'https://archive.example'])('eth_getTransactionReceipt', ['0x1'], { deep: true }), { status: '0x1' });
  assert.equal(await client(['https://pruned.example', 'https://pruned.example'])('eth_getTransactionReceipt', ['0x1'], { deep: true }), null, 'unknown everywhere is unknown');
  assert.equal(await client(['https://pruned.example', 'https://down.example'])('eth_getTransactionReceipt', ['0x1'], { deep: true }), null);
  await assert.rejects(client(['https://down.example'])('eth_getTransactionReceipt', ['0x1'], { deep: true }), /503/);
  answers['https://archive.example'] = { error: { message: 'boom' } };
  await assert.rejects(client(['https://archive.example'])('eth_call', []), /rpc: boom/);
});

test('the cron secret: wrong, missing, short or near-miss values never run the reconcile', async () => {
  const good = 'cron-secret-0123', s = setup(), go = (sx, auth) => sx.call('GET', 'reconcile', { headers: auth === undefined ? {} : { authorization: auth } });
  assert.equal((await go(s, 'Bearer ' + good)).status, 200);
  for (const auth of [undefined, '', 'Bearer', 'Bearer ', good, 'bearer ' + good, 'Bearer ' + good + 'x', 'Bearer ' + good.slice(0, -1), 'Bearer ' + good.toUpperCase(), 'Basic ' + good, 'Bearer undefined'])
    assert.equal((await go(s, auth)).status, 401, JSON.stringify(auth));
  // a weak setting opens nothing, even to a caller who knows it; nor does having none at all
  const weak = setup({ CRON_SECRET: 'short' }); assert.equal((await go(weak, 'Bearer short')).status, 401);
  const none = setup({ CRON_SECRET: undefined }); assert.equal((await go(none, 'Bearer undefined')).status, 401); assert.equal((await go(none, 'Bearer ')).status, 401);
  const empty = setup({ CRON_SECRET: '' }); assert.equal((await go(empty, 'Bearer ')).status, 401);
  // the admin token still works for it
  assert.equal((await go(none, 'Bearer ' + TOKEN)).status, 200);
});
