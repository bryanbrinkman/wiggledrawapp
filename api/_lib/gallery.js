// The gallery's rules. An artwork is listed only after the server itself has read the chain and found:
//   1. a successful, confirmed transaction sent by the artist's wallet to the stated contract,
//   2. a mint (Transfer from the zero address) of the token to that wallet in that transaction's logs,
//   3. metadata and image stored fully on-chain (both data URIs),
//   4. an image in exactly the format ChainPainter exports (see sanitize.js), and
//   5. that image's SHA-256 equal to the one the ChainPainter mint flow declared before the transaction was sent.
// Nothing the browser says is trusted beyond pointing at where to look. What cannot be proven: that the bytes were
// produced by this website rather than by someone reproducing its file format and its API calls by hand.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { sanitizeSVG } from './sanitize.js';
import { cleanProject, layerAmp } from '../../src/lib/doc.js';
import { buildSVG } from '../../src/lib/svg.js';
import { framePaths } from '../../src/lib/path.js';
import { PAST_MINTS } from './seed.js';
import { CHAINS, isAddress, isHash, readTokenURI, parseOnchainToken, mintsIn, TRANSFER_TOPIC, ZERO_TOPIC, topicOfAddress, readNextTokenId, readOwner, checksum } from './chain.js';

export class ApiError extends Error { constructor(status, code, message){ super(message || code); this.status = status; this.code = code; } }
const K = { arts: 'cp:arts', pending: 'cp:pending', meta: 'cp:meta', seeded: 'cp:seeded', svg: id => 'cp:svg:' + id, thumb: id => 'cp:thumb:' + id, src: id => 'cp:src:' + id, sess: sid => 'cp:sess:' + sid };
const PAST_RETRY_MS = 3600000, SESSION_TTL = 4 * 86400, DONE_TTL = 3600, SCAN_SPAN = 2000, SOURCE_MAX = 700000, THUMB_MAX = 400000;
export const ID_RE = /^(\d{1,10})-(0x[0-9a-f]{40})-(\d{1,30})$/, SID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
const hexNum = h => Number(BigInt(h));
const confirmations = env => { const n = Number(env.GALLERY_CONFIRMATIONS); return Number.isInteger(n) && n >= 0 && n <= 64 ? n : 2; };
// Free text from token metadata: control characters, direction overrides and invisible characters removed, whitespace
// collapsed, length capped. It is stored as plain text and only ever placed in pages as text.
export function cleanText(v, max){
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff9-\ufffb]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

export async function rateLimit(ctx, bucket, who, max, windowSec){
  const n = await ctx.store.incr(`cp:rl:${bucket}:${who}:${Math.floor(ctx.now() / 1000 / windowSec)}`, windowSec + 5);
  if (n > max) throw new ApiError(429, 'rate_limited', 'Too many requests. Try again in a little while.');
}

// ---------- reading and checking one token ----------
export async function verifyToken(ctx, chainId, contract, tokenId){
  let token;
  try { token = parseOnchainToken(await readTokenURI(ctx.rpc(chainId), contract, tokenId)); }
  catch (e){ if (/^(metadata|image) /.test(e.message)) throw new ApiError(422, 'not_onchain', e.message); throw e; }
  const s = sanitizeSVG(token.svg);
  if (!s.ok) throw new ApiError(422, 'not_chainpainter_format', 'The on-chain image is not in the ChainPainter format (' + s.reason + ').');
  return { title: cleanText(token.name, 80) || 'Untitled', desc: cleanText(token.description, 1000), svg: s.svg, hash: sha256(token.svg), bytes: Buffer.byteLength(token.svg), w: s.w, h: s.h, animated: s.animated };
}
// Does this project file export to exactly this SVG? If so it really is the artwork's source, and can be offered for remixing.
export function sourceMatches(source, svg){
  try {
    if (typeof source !== 'string' || source.length > SOURCE_MAX) return null;
    const doc = cleanProject(JSON.parse(source));
    return buildSVG(doc, (st, L) => framePaths(st, st.j, layerAmp(L, doc), doc.seed, doc.frames)) === svg ? doc : null;
  } catch { return null; }
}

// ---------- mint sessions ----------
export async function createSession(ctx, body){
  const b = body && typeof body === 'object' ? body : {}, chainId = Number(b.chainId), chain = CHAINS[chainId];
  if (!chain) throw new ApiError(400, 'bad_chain', 'Unsupported network.');
  if (chain.testnet && ctx.env.GALLERY_TESTNETS === '0') throw new ApiError(400, 'testnets_off', 'Testnet mints are not listed in the gallery.');
  if (!isAddress(b.contract) || !isAddress(b.wallet)) throw new ApiError(400, 'bad_address', 'Contract and wallet must be addresses.');
  if (typeof b.svgHash !== 'string' || !/^[0-9a-f]{64}$/.test(b.svgHash)) throw new ApiError(400, 'bad_hash', 'svgHash must be a SHA-256 in hex.');
  if (b.tokenId !== undefined && !/^\d{1,30}$/.test(String(b.tokenId))) throw new ApiError(400, 'bad_token', 'tokenId must be a number.');
  const allowRemix = b.allowRemix === true && typeof b.source === 'string' && b.source.length <= SOURCE_MAX;
  let fromBlock = null; try { fromBlock = hexNum(await ctx.rpc(chainId)('eth_blockNumber')); } catch { /* the transaction hash will do */ }
  const sid = randomUUID(), t = ctx.now();
  const session = { sid, chainId, contract: b.contract.toLowerCase(), wallet: b.wallet.toLowerCase(), svgHash: b.svgHash, tokenId: b.tokenId === undefined ? null : String(b.tokenId), allowRemix, source: allowRemix ? b.source : null, fromBlock, created: t };
  await ctx.store.set(K.sess(sid), JSON.stringify(session), { ex: SESSION_TTL });
  await ctx.store.hset(K.pending, sid, String(t));
  return { sid, expires: t + SESSION_TTL * 1000 };
}
async function loadSession(ctx, sid){
  if (typeof sid !== 'string' || !SID_RE.test(sid)) throw new ApiError(400, 'bad_session', 'Unknown mint session.');
  const s = parse(await ctx.store.get(K.sess(sid)));
  if (!s) throw new ApiError(404, 'unknown_session', 'This mint session has expired or never existed.');
  return s;
}
const saveSession = (ctx, s, ex = SESSION_TTL) => ctx.store.set(K.sess(s.sid), JSON.stringify(s), { ex });

// ---------- records ----------
export function publicItem(rec){
  const chain = CHAINS[rec.chainId] || {}, addr = checksum(rec.contract);
  return { id: rec.id, title: rec.title, desc: rec.desc, artist: checksum(rec.artist), ens: rec.ens || null, platform: 'ABX', chainId: rec.chainId, chain: chain.name || String(rec.chainId), testnet: !!chain.testnet,
    contract: addr, tokenId: rec.tokenId, mintedAt: rec.mintedAt || null, bytes: rec.bytes, w: rec.w, h: rec.h, animated: !!rec.animated, storage: 'onchain', via: rec.via, remix: !!rec.remix, thumb: !!rec.thumb,
    featured: !!rec.featured, hidden: !!rec.hidden, image: '/api/gallery/image?id=' + rec.id + '&v=' + (rec.addedAt || 0), page: '/gallery/' + rec.id,
    tokenUrl: chain.explorer ? chain.explorer + '/nft/' + addr + '/' + rec.tokenId : null, txUrl: chain.explorer && rec.tx ? chain.explorer + '/tx/' + rec.tx : null,
    marketUrl: chain.opensea ? 'https://opensea.io/assets/' + chain.opensea + '/' + rec.contract + '/' + rec.tokenId : null };
}
const cache = new WeakMap();   // store → { at, rows }: the list is read often and changes rarely
async function allRecords(ctx, fresh){
  const c = cache.get(ctx.store);
  if (!fresh && c && ctx.now() - c.at < 5000) return c.rows;
  const rows = Object.values(await ctx.store.hgetall(K.arts)).map(parse).filter(r => r && ID_RE.test(r.id));
  cache.set(ctx.store, { at: ctx.now(), rows }); return rows;
}
const getRecord = async (ctx, id) => ID_RE.test(String(id)) ? parse(await ctx.store.hget(K.arts, id)) : null;
const putRecord = async (ctx, rec) => { await ctx.store.hset(K.arts, rec.id, JSON.stringify(rec)); cache.delete(ctx.store); };

async function finalize(ctx, { chainId, contract, tokenId, wallet, tx, block, token, via, session }){
  const id = `${chainId}-${contract}-${tokenId}`, existing = await getRecord(ctx, id);
  if (existing){   // one record per token, whoever asks and however often
    if (via === 'session' && existing.via !== 'session'){ existing.via = 'session'; await putRecord(ctx, existing); }
    return existing;
  }
  let mintedAt = 0;
  if (block){ try { const b = await ctx.rpc(chainId)('eth_getBlockByNumber', [block, false], { deep: true }); if (b && b.timestamp) mintedAt = hexNum(b.timestamp); } catch { /* shown as unknown */ } }
  let ens = null; try { ens = await ctx.ens(wallet); } catch { /* address shown instead */ }
  const remixDoc = session && session.allowRemix ? sourceMatches(session.source, token.svg) : null;
  const rec = { id, chainId, contract, tokenId: String(tokenId), title: token.title, desc: token.desc, artist: wallet, ens, mintedAt, block: block ? hexNum(block) : null, tx: tx || null,
    bytes: token.bytes, w: token.w, h: token.h, animated: token.animated, via, remix: !!remixDoc, thumb: false, featured: false, hidden: false, addedAt: ctx.now() };
  await ctx.store.set(K.svg(id), token.svg);
  if (remixDoc) await ctx.store.set(K.src(id), JSON.stringify(remixDoc));
  if (!(await ctx.store.hsetnx(K.arts, id, JSON.stringify(rec)))) return (await getRecord(ctx, id)) || rec;   // lost a race to an identical registration
  cache.delete(ctx.store);
  return rec;
}
async function closeSession(ctx, session, id){
  await ctx.store.hdel(K.pending, session.sid);
  await saveSession(ctx, { sid: session.sid, chainId: session.chainId, contract: session.contract, wallet: session.wallet, id, created: session.created }, DONE_TTL);
}

// The transaction named by a session → { status: 'registered', rec } | { status: 'pending', reason }; throws ApiError(422) when it can never qualify.
async function settle(ctx, session){
  const rpc = ctx.rpc(session.chainId), receipt = await rpc('eth_getTransactionReceipt', [session.tx], { deep: true });
  if (!receipt || !receipt.blockNumber) return { status: 'pending', reason: 'waiting for the transaction to be mined' };
  if (receipt.status !== '0x1') throw new ApiError(422, 'tx_failed', 'That transaction failed, so nothing was minted.');
  // The proof is the event, not the envelope: this contract minted a token to this wallet in this transaction. A smart
  // wallet's mint arrives from a bundler and is addressed to the ERC-4337 entry point, so `from` and `to` say nothing.
  const mints = mintsIn(receipt.logs, session.contract, session.wallet);
  if (!mints.length) throw new ApiError(422, 'no_mint', 'That transaction did not mint a token to this wallet.');
  const head = hexNum(await rpc('eth_blockNumber'));
  if (head - hexNum(receipt.blockNumber) < confirmations(ctx.env)) return { status: 'pending', reason: 'waiting for confirmations' };
  mints.sort((a, b) => (b.tokenId === session.tokenId) - (a.tokenId === session.tokenId));
  let refusal = null;
  for (const m of mints.slice(0, 8)){
    let token; try { token = await verifyToken(ctx, session.chainId, session.contract, m.tokenId); } catch (e){ if (e instanceof ApiError){ refusal = e; continue; } throw e; }
    if (token.hash !== session.svgHash){ refusal = new ApiError(422, 'image_mismatch', 'The on-chain image is not the drawing this mint session was opened for.'); continue; }
    const rec = await finalize(ctx, { chainId: session.chainId, contract: session.contract, tokenId: m.tokenId, wallet: session.wallet, tx: session.tx, block: receipt.blockNumber, token, via: 'session', session });
    await closeSession(ctx, session, rec.id);
    return { status: 'registered', rec };
  }
  throw refusal;
}
const pngSize = buf => buf.length > 33 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && buf.subarray(12, 16).toString('latin1') === 'IHDR' ? { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) } : null;
async function saveThumb(ctx, rec, thumb){   // a preview picture for link cards, supplied by the artist's browser: see the note in README
  if (rec.thumb || typeof thumb !== 'string' || thumb.length > THUMB_MAX * 1.4 || !/^[A-Za-z0-9+/]+=*$/.test(thumb)) return rec;
  const buf = Buffer.from(thumb, 'base64'), size = pngSize(buf);
  if (buf.length > THUMB_MAX || !size || size.w < 64 || size.h < 64 || size.w > 1600 || size.h > 1600) return rec;
  await ctx.store.set(K.thumb(rec.id), buf.toString('base64'));
  rec.thumb = true; await putRecord(ctx, rec); return rec;
}
// Called by the mint flow: once as soon as the wallet returns a transaction hash, and again after the receipt.
export async function register(ctx, body){
  const b = body && typeof body === 'object' ? body : {}, session = await loadSession(ctx, b.sid);
  if (session.id){ const rec = await getRecord(ctx, session.id); if (!rec) throw new ApiError(404, 'removed', 'This artwork is no longer listed.'); return { status: 'registered', item: publicItem(await saveThumb(ctx, rec, b.thumb)) }; }
  if (b.txHash !== undefined){
    if (!isHash(b.txHash)) throw new ApiError(400, 'bad_tx', 'txHash must be a transaction hash.');
    if (session.tx !== b.txHash.toLowerCase()){ session.tx = b.txHash.toLowerCase(); await saveSession(ctx, session); }   // a sped-up transaction has a new hash
  }
  if (!session.tx) throw new ApiError(400, 'tx_required', 'Send the transaction hash first.');
  const out = await settle(ctx, session);
  if (out.status !== 'registered') return out;
  return { status: 'registered', item: publicItem(await saveThumb(ctx, out.rec, b.thumb)) };
}

// ---------- reconciliation: mints whose browser went away before reporting back ----------
async function scanForMint(ctx, session){
  if (session.fromBlock == null) return null;
  const rpc = ctx.rpc(session.chainId), head = hexNum(await rpc('eth_blockNumber')) - confirmations(ctx.env), from = session.scanFrom ?? session.fromBlock;
  if (head < from) return null;
  const to = Math.min(head, from + SCAN_SPAN);
  const logs = await rpc('eth_getLogs', [{ address: session.contract, topics: [TRANSFER_TOPIC, ZERO_TOPIC, topicOfAddress(session.wallet)], fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16) }]);
  for (const m of mintsIn(logs, session.contract, session.wallet)){
    let token; try { token = await verifyToken(ctx, session.chainId, session.contract, m.tokenId); } catch (e){ if (e instanceof ApiError) continue; throw e; }
    if (token.hash !== session.svgHash) continue;
    const rec = await finalize(ctx, { chainId: session.chainId, contract: session.contract, tokenId: m.tokenId, wallet: session.wallet, tx: isHash(m.tx) ? m.tx.toLowerCase() : null, block: m.block, token, via: 'session', session });
    await closeSession(ctx, session, rec.id); return rec;
  }
  session.scanFrom = to + 1; await saveSession(ctx, session); return null;
}
export async function reconcile(ctx, { max = 5 } = {}){
  const pending = Object.entries(await ctx.store.hgetall(K.pending)).map(([sid, t]) => [sid, Number(t)]).sort((a, b) => a[1] - b[1]);
  const out = { pending: pending.length, checked: 0, registered: 0, dropped: 0, errors: 0 };
  for (const [sid, t] of pending){
    if (out.checked >= max) break;
    const session = SID_RE.test(sid) ? parse(await ctx.store.get(K.sess(sid))) : null;
    if (!session || session.id || ctx.now() - t > SESSION_TTL * 1000){ await ctx.store.hdel(K.pending, sid); out.dropped++; continue; }
    if (ctx.now() - t < 90000) continue;   // the browser is probably still on it
    out.checked++;
    try {
      if (session.tx){
        try { if ((await settle(ctx, session)).status === 'registered'){ out.registered++; continue; } else continue; }
        catch (e){ if (!(e instanceof ApiError)) throw e; session.tx = null; await saveSession(ctx, session); }   // that transaction will never qualify; a retry may have
      }
      if (await scanForMint(ctx, session)) out.registered++;
    } catch { out.errors++; }
  }
  try { out.imported = (await importPast(ctx, { max: 3 })).added.length; } catch { out.errors++; }
  await ctx.store.hset(K.meta, 'lastReconcile', String(ctx.now()));
  return out;
}

// ---------- earlier mints: made before the gallery existed, so no session was opened for them ----------
// Each entry of the list names a token and its mint transaction. It is listed only if that transaction succeeded and
// minted that token on that contract, and the token's on-chain image passes the same checks as any new mint. Each
// entry is settled once: listed, or refused for good. So an artwork a moderator removes stays removed.
export async function importPast(ctx, { max = 3, entries, force = false } = {}){
  const list = entries || ctx.seed || PAST_MINTS, done = await ctx.store.hgetall(K.seeded), out = { added: [], refused: [], waiting: [] };
  for (const e of list){
    if (out.added.length + out.refused.length + out.waiting.length >= max) break;
    const chainId = Number(e && e.chainId), contract = e && isAddress(e.contract) ? e.contract.toLowerCase() : null, tokenId = e && /^\d{1,30}$/.test(String(e.tokenId)) ? String(e.tokenId) : null, tx = e && isHash(e.tx) ? e.tx.toLowerCase() : null;
    if (!CHAINS[chainId] || !contract || tokenId === null || !tx) continue;
    const id = `${chainId}-${contract}-${tokenId}`, state = done[id] || '';
    if (state && !state.startsWith('wait:')) continue;                                       // settled
    if (!force && state && ctx.now() - Number(state.slice(5)) < PAST_RETRY_MS) continue;     // could not be read lately: not on every visit
    const mark = async state => { await ctx.store.hset(K.seeded, id, state); };
    if (await getRecord(ctx, id)){ await mark('listed'); continue; }
    try {
      const rpc = ctx.rpc(chainId), receipt = await rpc('eth_getTransactionReceipt', [tx], { deep: true });
      if (!receipt || !receipt.blockNumber){ await mark('wait:' + ctx.now()); out.waiting.push(id); continue; }
      if (receipt.status !== '0x1') throw new ApiError(422, 'tx_failed', 'That transaction failed.');
      const m = mintsIn(receipt.logs, contract, null).find(x => x.tokenId === tokenId);
      if (!m) throw new ApiError(422, 'no_mint', 'That transaction did not mint this token.');
      const token = await verifyToken(ctx, chainId, contract, tokenId);
      const rec = await finalize(ctx, { chainId, contract, tokenId, wallet: m.to, tx, block: receipt.blockNumber, token, via: 'backfill', session: null });
      await mark('listed'); out.added.push(rec.id);
    } catch (err){
      if (err instanceof ApiError && err.status === 422){ await mark('refused:' + err.code); out.refused.push({ id, reason: err.code }); }
      else { await mark('wait:' + ctx.now()); out.waiting.push(id); }   // the chain could not be read just now: try again later
    }
  }
  return out;
}

// ---------- reading ----------
const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const SORTS = {
  recent: (a, b) => (b.mintedAt || 0) - (a.mintedAt || 0) || b.addedAt - a.addedAt || (a.id < b.id ? -1 : 1),
  oldest: (a, b) => (a.mintedAt || Infinity) - (b.mintedAt || Infinity) || a.addedAt - b.addedAt || (a.id < b.id ? -1 : 1),
  featured: (a, b) => (b.featured === true) - (a.featured === true) || SORTS.recent(a, b),
};
// For the sitemap: listed mainnet artworks, newest first.
export async function sitemapItems(ctx, max = 5000){
  return (await allRecords(ctx, false)).filter(r => !r.hidden && CHAINS[r.chainId] && !CHAINS[r.chainId].testnet).sort(SORTS.recent).slice(0, max).map(r => ({ id: r.id, mintedAt: r.mintedAt, addedAt: r.addedAt }));
}
export async function list(ctx, q = {}, { admin = false } = {}){
  if (!admin){   // look after a couple of unfinished mints while we are here, at most once a minute
    const last = Number(await ctx.store.hget(K.meta, 'lastReconcile')) || 0;
    if (ctx.now() - last > 60000){ await ctx.store.hset(K.meta, 'lastReconcile', String(ctx.now())); try { await reconcile(ctx, { max: 2 }); } catch { /* next time */ } }
  }
  const all = await allRecords(ctx, admin), visible = all.filter(r => !r.hidden);
  let rows = admin ? all.slice() : visible.slice();
  const chain = String(q.chain || ''), text = cleanText(String(q.q || ''), 60).toLowerCase(), platform = String(q.platform || '').toLowerCase();
  if (chain === 'mainnet') rows = rows.filter(r => CHAINS[r.chainId] && !CHAINS[r.chainId].testnet);
  else if (chain === 'testnet') rows = rows.filter(r => CHAINS[r.chainId] && CHAINS[r.chainId].testnet);
  else if (/^\d{1,10}$/.test(chain)) rows = rows.filter(r => r.chainId === Number(chain));
  if (platform && platform !== 'abx') rows = [];
  if (text) rows = rows.filter(r => [r.title, r.ens || '', r.artist, r.contract, r.desc].some(v => String(v).toLowerCase().includes(text)));
  const sort = ['recent', 'oldest', 'featured', 'random'].includes(q.sort) ? q.sort : 'recent', seed = /^\d{1,10}$/.test(String(q.seed || '')) ? String(q.seed) : '1';
  if (sort === 'random') rows = rows.map(r => [fnv(seed + ':' + r.id), r]).sort((a, b) => a[0] - b[0] || (a[1].id < b[1].id ? -1 : 1)).map(x => x[1]);   // the same seed gives the same order, so pages do not repeat
  else rows.sort(SORTS[sort]);
  const limit = Math.max(1, Math.min(60, Number(q.limit) || 24)), start = Math.max(0, Math.min(rows.length, Number(q.cursor) || 0));
  const chains = [...new Set(visible.map(r => r.chainId))].filter(id => CHAINS[id]).sort((a, b) => a - b).map(id => ({ id, name: CHAINS[id].name, testnet: !!CHAINS[id].testnet }));
  return { items: rows.slice(start, start + limit).map(publicItem), total: rows.length, next: start + limit < rows.length ? String(start + limit) : null, sort, seed,
    stats: { artworks: visible.length, artists: new Set(visible.map(r => r.artist)).size }, chains, platforms: ['ABX'] };
}
export async function getItem(ctx, id, { admin = false } = {}){
  const rec = await getRecord(ctx, id);
  if (!rec || (rec.hidden && !admin)) throw new ApiError(404, 'not_found', 'No such artwork in the gallery.');
  return publicItem(rec);
}
export async function getImage(ctx, id){ await getItem(ctx, id); const svg = await ctx.store.get(K.svg(id)); if (!svg) throw new ApiError(404, 'not_found', 'No image.'); return svg; }
export async function getThumb(ctx, id){ const item = await getItem(ctx, id); const b64 = item.thumb ? await ctx.store.get(K.thumb(id)) : null; if (!b64) throw new ApiError(404, 'not_found', 'No preview.'); return Buffer.from(b64, 'base64'); }
export async function getSource(ctx, id){ const item = await getItem(ctx, id); const src = item.remix ? await ctx.store.get(K.src(id)) : null; if (!src) throw new ApiError(404, 'not_found', 'The artist has not shared a remixable source.'); return src; }

// ---------- moderation and backfill (admin only) ----------
// Does this Authorization header carry this secret? Compared in constant time, and a secret shorter than 16
// characters is never accepted, so a weak or empty setting cannot open anything.
export function bearerMatches(want, header){
  const got = /^Bearer (.+)$/.exec(header || '');
  if (typeof want !== 'string' || want.length < 16 || !got) return false;
  const a = createHash('sha256').update(want).digest(), b = createHash('sha256').update(got[1]).digest();
  return timingSafeEqual(a, b);
}
export const isAdmin = (env, header) => bearerMatches(env.GALLERY_ADMIN_TOKEN, header);
export const isCron = (env, header) => bearerMatches(env.CRON_SECRET, header);
// Lists tokens of a contract that already hold ChainPainter-format art but were minted without a gallery session
// (for example before the gallery existed). They are marked as format-matched, since nothing ties them to a session.
export async function backfill(ctx, body){
  const chainId = Number(body.chainId), contract = isAddress(body.contract) ? body.contract.toLowerCase() : null;
  if (!CHAINS[chainId] || !contract) throw new ApiError(400, 'bad_request', 'chainId and contract are required.');
  const rpc = ctx.rpc(chainId), out = { added: [], skipped: [], next: null, note: null };
  let mints = null;
  try { mints = mintsIn(await rpc('eth_getLogs', [{ address: contract, topics: [TRANSFER_TOPIC, ZERO_TOPIC], fromBlock: Number.isInteger(body.fromBlock) ? '0x' + body.fromBlock.toString(16) : 'earliest', toBlock: 'latest' }]), contract, null); }
  catch (e){ out.note = 'Could not read the mint events (' + e.message + '). Pass fromBlock, or mint dates will be unknown.'; }
  let owner = null; try { owner = await readOwner(rpc, contract); } catch { /* optional */ }
  let ids;
  if (mints && mints.length) ids = mints.map(m => m.tokenId);
  else { const n = Number(await readNextTokenId(rpc, contract)); if (!(n >= 0 && n <= 5000)) throw new ApiError(422, 'too_many', 'Could not count this contract’s tokens.'); ids = Array.from({ length: n + 1 }, (_, i) => String(i)); }
  const start = Math.max(0, Number(body.start) || 0), batch = ids.slice(start, start + 20);
  for (const tokenId of batch){
    const id = `${chainId}-${contract}-${tokenId}`;
    if (await getRecord(ctx, id)){ out.skipped.push({ tokenId, reason: 'already listed' }); continue; }
    try {
      const token = await verifyToken(ctx, chainId, contract, tokenId), m = mints && mints.find(x => x.tokenId === tokenId), wallet = (m && m.to) || owner;
      if (!wallet){ out.skipped.push({ tokenId, reason: 'minter unknown' }); continue; }
      const rec = await finalize(ctx, { chainId, contract, tokenId, wallet, tx: m && isHash(m.tx) ? m.tx.toLowerCase() : null, block: m ? m.block : null, token, via: 'backfill', session: null });
      out.added.push(rec.id);
    } catch (e){ out.skipped.push({ tokenId, reason: e instanceof ApiError ? e.code : 'read failed' }); }
  }
  if (start + batch.length < ids.length) out.next = start + batch.length;
  return out;
}
export async function admin(ctx, body){
  const b = body && typeof body === 'object' ? body : {}, action = String(b.action || '');
  if (action === 'list') return list(ctx, b.query || {}, { admin: true });
  if (action === 'reconcile') return reconcile(ctx, { max: 25 });
  if (action === 'backfill') return backfill(ctx, b);
  if (action === 'importPast') return importPast(ctx, { max: 20, force: true, entries: Array.isArray(b.entries) ? b.entries.slice(0, 50) : undefined });
  const rec = await getRecord(ctx, b.id); if (!rec) throw new ApiError(404, 'not_found', 'No such artwork.');
  if (action === 'remove'){ await ctx.store.hdel(K.arts, rec.id); for (const k of [K.svg, K.thumb, K.src]) await ctx.store.del(k(rec.id)); cache.delete(ctx.store); return { removed: rec.id }; }
  if (action === 'hide') rec.hidden = true; else if (action === 'unhide') rec.hidden = false; else if (action === 'feature') rec.featured = true; else if (action === 'unfeature') rec.featured = false;
  else if (action === 'dropThumb'){ rec.thumb = false; await ctx.store.del(K.thumb(rec.id)); }
  else if (action === 'dropRemix'){ rec.remix = false; await ctx.store.del(K.src(rec.id)); }
  else throw new ApiError(400, 'bad_action', 'Unknown action.');
  await putRecord(ctx, rec); return { item: publicItem(rec) };
}
