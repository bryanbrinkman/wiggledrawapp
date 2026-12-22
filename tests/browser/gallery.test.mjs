// The public gallery in a real browser, served the way the deployment serves it, on top of a pretend chain.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { browser, closeBrowser } from '../helpers.mjs';
import { startServer } from '../../scripts/dev-server.mjs';
import { memoryStore } from '../../api/_lib/store.js';
import { handle } from '../../api/gallery.js';
import { mockChain, projectDoc, exportOf, sha256, addr } from '../gallery-mock.mjs';

const TOKEN = 'admin-token-0123456789abcdef', ALICE = addr(0xa11ce), BOB = addr(0xb0b), CONTRACT = addr(0xc0ffee);
let site, chain, store, deps, clock = 1_800_000_000_000;
before(async () => {
  chain = mockChain(); store = memoryStore();
  deps = { store, env: { GALLERY_ADMIN_TOKEN: TOKEN }, now: () => clock, rpc: chain.rpc, ens: async a => a === BOB ? 'bob.eth' : null };
  site = await startServer({ deps });
});
after(async () => { await closeBrowser(); await site.close(); });
async function mint({ seed, tokenId, wallet = ALICE, chainId = 1, name, description = '', extra = {}, docExtra = {} }){
  const doc = projectDoc(seed, docExtra), svg = exportOf(doc), post = (op, body) => handle({ method: 'POST', query: { op }, body, ip: 'seed' + seed, headers: { host: 'x', origin: 'https://www.chainpainter.app', 'content-type': 'application/json' } }, deps);
  const sid = JSON.parse((await post('session', { chainId, contract: CONTRACT, wallet, svgHash: sha256(svg), tokenId, ...(extra.allowRemix ? { allowRemix: true, source: JSON.stringify(doc) } : {}) })).body).sid;
  const tx = chain.mint({ contract: CONTRACT, wallet, tokenId, svg, name, description }); chain.head += 3;
  const out = JSON.parse((await post('register', { sid, txHash: tx })).body); assert.equal(out.status, 'registered'); clock += 6000; return out.item;
}
async function open(path, { viewport = { width: 1280, height: 900 }, context = {} } = {}){
  const b = await browser(), ctx = await b.newContext({ viewport, ...context });
  clock += 61000;   // each visit starts in a fresh rate-limit window
  await ctx.route(u => u.origin !== site.url, r => r.abort());   // nothing leaves the machine (fonts included)
  const page = await ctx.newPage(); page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e.message || e)));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|fonts\.g|Failed to load resource|net::ERR/.test(m.text())) page.errors.push(m.text()); });
  await page.addInitScript(() => { document.addEventListener('securitypolicyviolation', e => { if (!/fonts\.g/.test(e.blockedURI)) (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI); }); });
  await page.goto(site.url + path); page.closeAll = () => ctx.close();
  return page;
}
const settled = page => page.waitForFunction(() => { const g = document.getElementById('grid'); return g && g.dataset.loaded && !g.hasAttribute('aria-busy') && !document.querySelector('.skel'); });

test('an empty gallery says so: no placeholder art, no invented numbers', async () => {
  const page = await open('/gallery');
  try {
    await settled(page);
    assert.equal(await page.$$eval('#grid .card', c => c.length), 0);
    assert.match(await page.textContent('#state'), /No artworks yet/); assert.match(await page.textContent('#stats'), /^0 artworks by 0 artists\.$/);
    assert.equal(await page.getAttribute('#state a', 'href'), '/');
    assert.deepEqual(page.errors, []); assert.equal(await page.evaluate(() => window.__csp), undefined);
  } finally { await page.closeAll(); }
});

test('browsing: cards, lazy animated previews, search, sort, filters, paging, full screen, artwork page', async () => {
  const items = [];
  for (let i = 0; i < 30; i++) items.push(await mint({ seed: i + 1, tokenId: String(i), wallet: i % 4 === 0 ? BOB : ALICE, chainId: i === 3 ? 8453 : i === 4 ? 11155111 : 1, name: i === 7 ? 'Blue Cat' : 'Piece ' + i, description: i === 7 ? 'A cat, in blue.' : '',
    extra: { allowRemix: i === 7 }, docExtra: i === 5 ? { amp: 0, layers: [{ name: 'L', visible: true, amp: 0, strokes: [{ color: '#161616', size: 6, j: 1, pts: [[50, 50], [400, 400]] }] }] } : {} }));
  const page = await open('/gallery');
  try {
    await settled(page);
    assert.equal(await page.$$eval('#grid .card', c => c.length), 24, 'first page');
    assert.match(await page.textContent('#stats'), /^30 artworks by 2 artists\.$/);
    const first = await page.$eval('#grid .card', c => ({ title: c.querySelector('h2').textContent, who: c.querySelector('.who').textContent, line: c.querySelector('.line').textContent, href: c.querySelector('h2 a').getAttribute('href') }));
    assert.equal(first.title, 'Piece 29'); assert.match(first.who, /^by 0x0000…11ce$/i); assert.match(first.line, /ABX.*Ethereum.*\d{4}-\d\d-\d\d.*on-chain.*token/); assert.equal(first.href, '/gallery/' + items[29].id);
    // previews: loaded, animated only on screen
    await page.waitForFunction(() => { const i = document.querySelector('#grid img'); return i && i.complete && i.naturalWidth > 0; });
    const srcs = await page.$$eval('#grid img', imgs => imgs.map(i => ({ src: i.getAttribute('src'), top: i.getBoundingClientRect().top, lazy: i.loading })));
    assert.ok(srcs.every(s => s.lazy === 'lazy'));
    assert.ok(srcs.filter(s => s.top < 700).every(s => s.src && !s.src.includes('still=1')), 'cards on screen play');
    assert.ok(srcs.filter(s => s.top > 1600).every(s => !s.src || s.src.includes('still=1')), 'cards far off screen are stills');
    // pause switch
    await page.check('#still'); assert.ok((await page.$$eval('#grid img[src]', imgs => imgs.map(i => i.getAttribute('src')))).every(s => s.includes('still=1')), 'paused: every preview is a still');
    await page.uncheck('#still');
    // infinite scroll brings the rest, without repeats
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await page.waitForFunction(() => document.querySelectorAll('#grid .card').length === 30);
    const ids = await page.$$eval('#grid h2 a', a => a.map(x => x.getAttribute('href'))); assert.equal(new Set(ids).size, 30);
    await page.evaluate(() => window.scrollTo(0, 0));
    // search by title, by ENS name; filters; sort; all reflected in the address
    await page.fill('#q', 'blue cat'); await page.waitForFunction(() => document.querySelectorAll('#grid .card').length === 1);
    assert.equal(await page.textContent('#grid h2'), 'Blue Cat'); assert.match(await page.textContent('#count'), /1 artwork matches/); assert.match(page.url(), /\?q=blue\+cat$/);
    await page.fill('#q', 'bob.eth'); await page.waitForFunction(() => document.querySelectorAll('#grid .card').length === 8); assert.ok((await page.$$eval('#grid .who', w => w.map(x => x.textContent))).every(t => t === 'by bob.eth'));
    await page.fill('#q', 'zzzz'); await page.waitForFunction(() => !document.getElementById('state').hidden); assert.match(await page.textContent('#state'), /Nothing matches/);
    await page.click('#state button'); await page.waitForFunction(() => document.querySelectorAll('#grid .card').length === 24);
    assert.deepEqual(await page.$$eval('#chain option', o => o.map(x => x.textContent)), ['All networks', 'Ethereum', 'Base', 'Sepolia (testnet)', 'Mainnets only', 'Testnets only']);
    await page.selectOption('#chain', '8453'); await page.waitForFunction(() => document.querySelectorAll('#grid .card').length === 1); assert.match(await page.textContent('#grid .line'), /Base/); assert.match(page.url(), /chain=8453/);
    await page.selectOption('#chain', 'testnet'); await page.waitForFunction(() => document.querySelector('#grid .badge')); assert.equal(await page.textContent('#grid .badge'), 'testnet');
    await page.selectOption('#chain', ''); await page.selectOption('#sort', 'oldest'); await page.waitForFunction(() => { const h = document.querySelector('#grid h2'); return h && h.textContent === 'Piece 0'; });
    assert.equal(await page.isVisible('#shuffle'), false); await page.selectOption('#sort', 'random'); await page.waitForTimeout(150); await settled(page); assert.equal(await page.isVisible('#shuffle'), true);
    const order = () => page.$$eval('#grid h2', h => h.map(x => x.textContent).join('|')); const a = await order(); await page.click('#shuffle'); await page.waitForTimeout(150); await settled(page); assert.notEqual(await order(), a, 'shuffle gives another order');
    // a view can be opened from its address
    const page2 = await open('/gallery?q=blue+cat&sort=oldest'); await settled(page2); assert.equal(await page2.$$eval('#grid .card', c => c.length), 1); assert.equal(await page2.inputValue('#q'), 'blue cat'); await page2.closeAll();
    // full screen from a card, closed with Escape, focus returns
    await page.selectOption('#sort', 'recent'); await page.waitForFunction(() => { const h = document.querySelector('#grid h2'); return h && h.textContent === 'Piece 29'; });
    await page.click('#grid .card .tools button'); assert.equal(await page.$$eval('.lightbox img', i => i.length), 1); assert.match(await page.getAttribute('.lightbox', 'aria-label'), /^Piece 29 by /);
    await page.keyboard.press('Escape'); assert.equal(await page.$$eval('.lightbox', l => l.length), 0);
    // keyboard: the card's link is reachable and opens the artwork
    await page.focus('#grid .card h2 a'); await Promise.all([page.waitForURL('**/gallery/' + items[29].id), page.keyboard.press('Enter')]);
    assert.equal(await page.textContent('h1'), 'Piece 29'); assert.deepEqual(page.errors, []); assert.equal(await page.evaluate(() => window.__csp), undefined);
  } finally { await page.closeAll(); }

  // the artwork page
  const cat = items[7], art = await open('/gallery/' + cat.id, { context: { permissions: ['clipboard-read', 'clipboard-write'] } });
  try {
    assert.match(await art.title(), /^Blue Cat by 0x0000…11ce · ChainPainter gallery$/i);
    const meta = await art.evaluate(() => Object.fromEntries([...document.querySelectorAll('meta[property], meta[name]')].map(m => [m.getAttribute('property') || m.getAttribute('name'), m.content])));
    assert.match(meta['og:title'], /^Blue Cat by /); assert.match(meta['og:description'], /A cat, in blue\. Minted on Ethereum with ABX\./); assert.equal(meta['og:url'], site.url + '/gallery/' + cat.id); assert.equal(meta['twitter:card'], 'summary');
    await art.waitForFunction(() => { const i = document.getElementById('art'); return i.complete && i.naturalWidth > 0; });
    const facts = await art.textContent('.facts');
    for (const needle of ['ABX (Art Blocks)', 'Ethereum', 'Fully on-chain', 'animated', 'Contract' + cat.contract, 'Token ID7', 'checked against a ChainPainter mint session']) assert.ok(facts.includes(needle), needle);
    assert.match(await art.textContent('.desc'), /A cat, in blue\./);
    assert.deepEqual(await art.$$eval('.links a', a => a.map(x => x.textContent)), ['View token ↗', 'Mint transaction ↗', 'OpenSea ↗']);
    assert.ok((await art.$$eval('.links a', a => a.map(x => x.rel))).every(r => r === 'noopener noreferrer'));
    assert.equal(await art.getAttribute('#remix', 'href'), '/?remix=' + cat.id); assert.equal(await art.getAttribute('.acts .primary', 'href'), '/');
    await art.click('#share'); await art.waitForFunction(() => document.getElementById('msg').textContent === 'Link copied'); assert.match(await art.evaluate(() => navigator.clipboard.readText()), new RegExp('/gallery/' + cat.id + '$'));
    await art.check('#still'); assert.match(await art.getAttribute('#art', 'src'), /still=1$/);
    await art.click('#full'); assert.equal(await art.$$eval('.lightbox img', i => i.length), 1); await art.keyboard.press('Escape');
    assert.deepEqual(art.errors, []); assert.equal(await art.evaluate(() => window.__csp), undefined);
  } finally { await art.closeAll(); }
  const plain = await open('/gallery/' + items[6].id);
  try { assert.equal(await plain.$$eval('#remix', r => r.length), 0, 'no remix button without the artist’s permission'); assert.equal(await plain.$$eval('.desc', d => d.length), 0); } finally { await plain.closeAll(); }
  const gone = await open('/gallery/1-' + CONTRACT + '-999');
  try { assert.match(await gone.textContent('main'), /not in the gallery/); assert.equal(await gone.getAttribute('meta[name=robots]', 'content'), 'noindex'); } finally { await gone.closeAll(); }
});

test('hostile titles and descriptions show as text and run nothing', async () => {
  const nasty = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
  const it = await mint({ seed: 101, tokenId: '101', name: nasty, description: '"><svg onload="window.__xss=3">' });
  for (const path of ['/gallery?q=' + encodeURIComponent('onerror'), '/gallery/' + it.id]){
    const page = await open(path);
    try {
      if (path.startsWith('/gallery?')) await settled(page);
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => window.__xss), undefined, 'nothing from the metadata executed on ' + path);
      assert.ok((await page.textContent('main')).includes('<img src=x onerror='), 'shown literally');
      assert.equal(await page.$$eval('main img[src="x"], main script, main svg', n => n.length), 0); assert.deepEqual(page.errors, []);
    } finally { await page.closeAll(); }
  }
  // the image endpoint opened directly is inert: sandboxed, no script allowed
  const page = await open('/api/gallery/image?id=' + it.id);
  try { assert.equal(await page.evaluate(() => document.documentElement.localName), 'svg'); assert.equal(await page.evaluate(() => { try { return typeof window.localStorage; } catch { return 'blocked'; } }), 'blocked', 'opened in a sandbox with no access to the site’s storage'); } finally { await page.closeAll(); }
});

test('reduced motion starts paused; phones get two columns and no sideways scroll; failures are explained', async () => {
  const calm = await open('/gallery', { context: { reducedMotion: 'reduce' } });
  try { await settled(calm); assert.equal(await calm.isChecked('#still'), true); await calm.waitForFunction(() => document.querySelector('#grid img[src]')); assert.ok((await calm.$$eval('#grid img[src]', i => i.map(x => x.getAttribute('src')))).every(s => s.includes('still=1'))); } finally { await calm.closeAll(); }
  const phone = await open('/gallery', { viewport: { width: 390, height: 780 }, context: { hasTouch: true, isMobile: true } });
  try {
    await settled(phone);
    const m = await phone.evaluate(() => ({ docW: document.documentElement.scrollWidth, vw: window.innerWidth, cols: new Set([...document.querySelectorAll('#grid .card')].slice(0, 6).map(c => Math.round(c.getBoundingClientRect().left))).size,
      small: [...document.querySelectorAll('header a, .filters select, .filters input, .filters button, #more')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 40 && e.type !== 'checkbox').map(e => e.id || e.textContent) }));
    assert.ok(m.docW <= m.vw, `no sideways scroll: ${m.docW} vs ${m.vw}`); assert.equal(m.cols, 2); assert.deepEqual(m.small, []);
  } finally { await phone.closeAll(); }
  const art = await open('/gallery/' + `1-${CONTRACT}-7`, { viewport: { width: 390, height: 780 }, context: { hasTouch: true, isMobile: true } });
  try { const m = await art.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); assert.ok(m[0] <= m[1], 'artwork page fits a phone: ' + m); } finally { await art.closeAll(); }
  // no datastore: the page says the gallery is not open, rather than looking empty or broken
  const off = await startServer({ deps: { store: null, env: {} } });
  try {
    const b = await browser(), ctx = await b.newContext(); await ctx.route(u => u.origin !== off.url, r => r.abort()); const page = await ctx.newPage(); await page.goto(off.url + '/gallery');
    await page.waitForFunction(() => !document.getElementById('state').hidden); assert.match(await page.textContent('#state'), /not open yet/); assert.equal(await page.textContent('#stats'), '');
    assert.equal((await page.goto(off.url + '/gallery/1-' + CONTRACT + '-1')).status(), 503); await ctx.close();
  } finally { await off.close(); }
  // the chain or datastore failing mid-visit: an explanation and a retry that works
  const page = await open('/gallery');
  try {
    await settled(page); let fail = true;
    await page.route('**/api/gallery/list*', r => fail ? r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream","message":"The chain or the datastore could not be reached. Try again shortly."}' }) : r.continue());
    await page.selectOption('#sort', 'oldest'); await page.waitForFunction(() => !document.getElementById('state').hidden); assert.match(await page.textContent('#state'), /could not be loaded.*could not be reached/);
    fail = false; await page.click('#state button'); await page.waitForFunction(() => document.querySelectorAll('#grid .card').length === 24);
    // a preview that fails to load is replaced by a note, not a broken-image icon
  } finally { await page.closeAll(); }
  // a preview that fails to load is replaced by a note, not a broken-image icon
  const b = await browser(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await ctx.route(u => u.origin !== site.url || u.pathname === '/api/gallery/image', r => r.abort()); const broken = await ctx.newPage(); await broken.goto(site.url + '/gallery');
    await broken.waitForFunction(() => document.querySelector('#grid .pic.broken')); assert.equal(await broken.$$eval('#grid .pic.broken img', i => i.length), 0);
  } finally { await ctx.close(); }
});

test('moderation: with the token an artwork can be hidden and featured; without it the controls do not exist', async () => {
  if (!Object.keys(await store.hgetall('cp:arts')).length) for (let i = 0; i < 4; i++) await mint({ seed: 200 + i, tokenId: String(200 + i), name: 'Mod ' + i });
  const total = Object.keys(await store.hgetall('cp:arts')).length;
  const anon = await open('/gallery?admin');
  try { await settled(anon); assert.equal(await anon.$$eval('.mod', m => m.length), 0); assert.equal(await anon.isVisible('#adminToken'), true); await anon.fill('#adminToken', 'wrong-token'); await anon.click('#admin button'); await anon.waitForFunction(() => /Not signed in/.test(document.getElementById('state').textContent)); } finally { await anon.closeAll(); }
  const page = await open('/gallery?admin');
  try {
    await settled(page); await page.fill('#adminToken', TOKEN); await page.click('#admin button'); await page.waitForFunction(() => document.querySelector('.mod'));
    const title = await page.textContent('#grid h2');
    await page.click('#grid .card .mod button:has-text("Hide")'); await page.waitForFunction(() => document.querySelector('#grid .badge.hid'));
    clock += 6000;
    const pub = await open('/gallery'); await settled(pub); assert.notEqual(await pub.textContent('#grid h2'), title, 'hidden from the public list'); assert.match(await pub.textContent('#stats'), new RegExp('^' + (total - 1) + ' artworks')); await pub.closeAll();
    await page.click('#grid .card .mod button:has-text("Unhide")'); await page.waitForFunction(() => !document.querySelector('#grid .badge.hid'));
    await page.click('#grid .card:nth-child(3) .mod button:has-text("Feature")'); await page.waitForFunction(() => document.querySelector('#grid .badge.feat'));
    clock += 6000;
    const feat = await open('/gallery?sort=featured'); await settled(feat); assert.equal(await feat.$eval('#grid .card', c => !!c.querySelector('.badge.feat')), true); await feat.closeAll();
    assert.deepEqual(page.errors, []);
  } finally { await page.closeAll(); }
});
