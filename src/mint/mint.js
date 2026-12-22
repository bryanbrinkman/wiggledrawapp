/* ChainPainter — mint from the page with ABX (Art Blocks) and a browser wallet.
 *
 * No dependencies; mirrors what the `abx` command-line tool sends.
 *  - Create contract: one transaction to the canonical SeriesImageFactory, `deployDeterministic(params, salt)`,
 *    deploys an empty Series contract (one contract, many artworks) owned by the wallet.
 *  - Mint artwork: one `multicall([setTokenField image/name/description, mint(owner)])` on that contract
 *    stores the SVG inline on-chain and mints the next id to the wallet (owner only). The canonical renderer
 *    answers tokenURI. Addresses are the ABX canonical CREATE2 set (same on every chain). Contracts are
 *    remembered in localStorage, per network. (The 1/1 factory encoder is kept for tests.)
 * Talks to the app only through window.ChainPainter (see the bridge above).
 *
 * Wallets: any injected EIP-1193 provider (MetaMask, Rabby, Coinbase Wallet, Brave, in-app browsers),
 * discovered with EIP-6963. The JSON-RPC reads go through the wallet's own provider.
 */
(() => {
'use strict';

// ───────────────────────── constants (from @artblocks/abx-sdk deployments.ts) ─────────────────────────
const FACTORY = '0x2ff8828a9150401225bB217CAA8b9b5e666a1c97';   // OneOfOneImageFactory (single 1/1)
const SERIES_FACTORY = '0x83222f791cA243FEb0c1Fef93a8732eCe3001b4b'; // SeriesImageFactory (collections)
const CHUNK_STORE = '0x1Ca63a4ADEeF5e722ADA25b892BA40E3b2bcB905';    // AbxChunkStore: ownerless SSTORE2 store + reader (same address on every chain)
const INLINE_MAX = 4096;        // bytes. A larger SVG is staged in the chunk store first (about a third of the gas), then minted with a `reader` field
const SINGLE_STORE_MAX = 48 * 1024;   // up to here the whole image fits one store transaction; beyond it is written in batches of two chunks
const CHUNK_SIZE = 22000;       // one SSTORE2 data contract holds under 24576 bytes; same chunk size as the ABX SDK
const TX_GAS_CAP = 16777216n;   // per-transaction gas ceiling (2^24). Inline storage costs roughly 700 gas per byte, so a big SVG cannot go in one transaction
const RENDERER = '0xBfa4181cd005b2CA64f8F124456c9fb6111a3A27';  // AbxMetadataRenderer (spec v12)
const ZERO = '0x0000000000000000000000000000000000000000';
const CHAINS = {
  ethereum:      { id: 1,        name: 'Ethereum',     explorer: 'https://etherscan.io',          rpc: ['https://ethereum-rpc.publicnode.com', 'https://eth.llamarpc.com'], sym: 'ETH', opensea: 'ethereum' },
  base:          { id: 8453,     name: 'Base',         explorer: 'https://basescan.org',          rpc: ['https://mainnet.base.org'],  sym: 'ETH', opensea: 'base' },
  arbitrum:      { id: 42161,    name: 'Arbitrum One', explorer: 'https://arbiscan.io',           rpc: ['https://arb1.arbitrum.io/rpc'], sym: 'ETH', opensea: 'arbitrum' },
  sepolia:       { id: 11155111, name: 'Sepolia',      explorer: 'https://sepolia.etherscan.io',  rpc: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://rpc.sepolia.org'],   sym: 'ETH', testnet: true },
  'base-sepolia':{ id: 84532,    name: 'Base Sepolia', explorer: 'https://sepolia.basescan.org',  rpc: ['https://sepolia.base.org'],  sym: 'ETH', testnet: true },
};
const ROYALTY_BPS = 500, MAX_ROYALTY_BPS = 1000; // ABX CLI defaults: 5% royalty, 10% cap

// ───────────────────────── hex / bytes ─────────────────────────
const utf8 = s => new TextEncoder().encode(s);
const hexOf = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const bytesOf = hex => { hex = hex.replace(/^0x/, ''); const out = new Uint8Array(hex.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16); return out; };
const padRight = (hex, words = Math.ceil(hex.length / 64)) => hex.padEnd(words * 64, '0');
const word = n => BigInt(n).toString(16).padStart(64, '0');
const isAddress = a => /^0x[0-9a-fA-F]{40}$/.test(a || '');

// ───────────────────────── keccak-256 (FIPS-202 permutation, pad 0x01) ─────────────────────────
const RC = ['0x1', '0x8082', '0x800000000000808a', '0x8000000080008000', '0x808b', '0x80000001', '0x8000000080008081', '0x8000000000008009', '0x8a', '0x88', '0x80008009', '0x8000000a', '0x8000808b', '0x800000000000008b', '0x8000000000008089', '0x8000000000008003', '0x8000000000008002', '0x8000000000000080', '0x800a', '0x800000008000000a', '0x8000000080008081', '0x8000000000008080', '0x80000001', '0x8000000080008008'].map(BigInt);
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const M64 = (1n << 64n) - 1n;
const rotl = (x, n) => n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M64;
function keccakF(s){
  for (let r = 0; r < 24; r++){
    const C = [0, 1, 2, 3, 4].map(x => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
    for (let x = 0; x < 5; x++){ const d = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) s[x + y] ^= d; }
    const B = new Array(25);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x + 5 * y]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) s[x + 5 * y] = B[x + 5 * y] ^ ((~B[(x + 1) % 5 + 5 * y]) & M64 & B[(x + 2) % 5 + 5 * y]);
    s[0] ^= RC[r];
  }
}
function keccak256(bytes){
  const rate = 136, s = new Array(25).fill(0n);
  const padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
  padded.set(bytes); padded[bytes.length] ^= 0x01; padded[padded.length - 1] ^= 0x80;
  for (let off = 0; off < padded.length; off += rate){
    for (let i = 0; i < rate / 8; i++){ let v = 0n; for (let b = 7; b >= 0; b--) v = (v << 8n) | BigInt(padded[off + i * 8 + b]); s[i] ^= v; }
    keccakF(s);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++){ let v = s[i]; for (let b = 0; b < 8; b++){ out[i * 8 + b] = Number(v & 0xffn); v >>= 8n; } }
  return out;
}
const keccakHex = bytes => '0x' + hexOf(keccak256(bytes));
function checksum(addr){
  const low = addr.toLowerCase().replace(/^0x/, ''), h = hexOf(keccak256(utf8(low)));
  return '0x' + Array.from(low, (c, i) => parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c).join('');
}

// ───────────────────────── ABI encoder (address, uintN, bool, bytes32, string, bytes, tuple, T[]) ─────────────────────────
const isDyn = t => t.type === 'string' || t.type === 'bytes' || t.type.endsWith('[]') || (t.type === 'tuple' && t.components.some(isDyn));
const staticSize = t => t.type === 'tuple' ? t.components.reduce((n, c) => n + staticSize(c), 0) : 32;
function encSeq(types, values){
  let headLen = types.reduce((n, t) => n + (isDyn(t) ? 32 : staticSize(t)), 0), heads = '', tails = '';
  types.forEach((t, i) => {
    if (isDyn(t)){ heads += word(headLen + tails.length / 2); tails += enc(t, values[i]); }
    else heads += enc(t, values[i]);
  });
  return heads + tails;
}
function enc(t, v){
  if (t.type.endsWith('[]')){ const inner = { ...t, type: t.type.slice(0, -2) }; return word(v.length) + encSeq(v.map(() => inner), v); }
  if (t.type === 'tuple') return encSeq(t.components, t.components.map(c => v[c.name]));
  if (t.type === 'string'){ const b = utf8(v); return word(b.length) + (b.length ? padRight(hexOf(b)) : ''); }
  if (t.type === 'bytes'){ const h = v.replace(/^0x/, ''); return word(h.length / 2) + (h.length ? padRight(h) : ''); }
  if (t.type === 'bytes32') return v.replace(/^0x/, '').padEnd(64, '0');
  if (t.type === 'address') return v.replace(/^0x/, '').toLowerCase().padStart(64, '0');
  if (t.type === 'bool') return word(v ? 1 : 0);
  if (/^uint\d*$/.test(t.type)) return word(v);
  throw new Error('unsupported ABI type ' + t.type);
}
const canon = t => t.type === 'tuple' ? '(' + t.components.map(canon).join(',') + ')' : t.type.endsWith('[]') ? canon({ ...t, type: t.type.slice(0, -2) }) + '[]' : t.type;
function selector(name, types){ return keccakHex(utf8(name + '(' + types.map(canon).join(',') + ')')).slice(0, 10); }
function encodeCall(name, types, values){ return selector(name, types) + encSeq(types, values); }

// ───────────────────────── ABX calls ─────────────────────────
const FIELD_T = { type: 'tuple', components: [{ name: 'field', type: 'bytes32' }, { name: 'representation', type: 'bytes32' }, { name: 'value', type: 'bytes' }] };
const TOKEN_FIELD_T = { type: 'tuple', components: [{ name: 'tokenId', type: 'uint256' }, ...FIELD_T.components] };
const BASE_T = [ // shared head of OneOfOneImage.InitParams and SeriesImage.InitParams (after owner / mintTo)
  { name: 'name', type: 'string' }, { name: 'symbol', type: 'string' },
  { name: 'tokenURIBase', type: 'string' }, { name: 'tokenURIRenderer', type: 'address' }, { name: 'contractURIBase', type: 'string' }, { name: 'contractURIRenderer', type: 'address' },
  { name: 'royaltyReceiver', type: 'address' }, { name: 'royaltyBps', type: 'uint16' }, { name: 'maxRoyaltyBps', type: 'uint16' }, { name: 'burnable', type: 'bool' }, { name: 'transferValidator', type: 'address' },
];
// OneOfOneImage.InitParams
const PARAMS_T = { type: 'tuple', components: [
  { name: 'owner', type: 'address' }, { name: 'mintTo', type: 'address' }, ...BASE_T,
  { name: 'tokenFields', type: 'tuple[]', components: FIELD_T.components }, { name: 'contractFields', type: 'tuple[]', components: FIELD_T.components },
] };
// SeriesImage.InitParams (contracts/src/tokens/SeriesImage.sol)
const SERIES_PARAMS_T = { type: 'tuple', components: [
  { name: 'owner', type: 'address' }, ...BASE_T,
  { name: 'maxInvocations', type: 'uint256' }, { name: 'primaryPayee', type: 'address' }, { name: 'minter', type: 'address' }, { name: 'paused', type: 'bool' },
  { name: 'mintTo', type: 'address' }, { name: 'mintCount', type: 'uint256' },
  { name: 'tokenFields', type: 'tuple[]', components: TOKEN_FIELD_T.components }, { name: 'contractFields', type: 'tuple[]', components: FIELD_T.components },
] };
const tag = s => '0x' + padRight(hexOf(utf8(s)), 1);                       // encodeTag: utf8, right-padded to 32 bytes
const inlineField = (field, text) => ({ field: tag(field), representation: tag('inline'), value: '0x' + hexOf(utf8(text)) });
function baseParams(owner, name, symbol){
  return { name, symbol, tokenURIBase: '', tokenURIRenderer: RENDERER, contractURIBase: '', contractURIRenderer: RENDERER,
    royaltyReceiver: owner, royaltyBps: ROYALTY_BPS, maxRoyaltyBps: MAX_ROYALTY_BPS, burnable: false, transferValidator: ZERO };
}
// 1/1: the drawing is the whole contract.
function buildParams({ owner, name, symbol, description, svg }){
  return { owner, mintTo: owner, ...baseParams(owner, name, symbol),
    tokenFields: [inlineField('image', svg), ...(description ? [inlineField('description', description)] : [])],
    contractFields: description ? [inlineField('description', description)] : [] };
}
// Per-token fields for one piece of a collection. The renderer falls back to "{collection} #{id}" when no name is set.
const pieceFields = (tokenId, { name, description, svg, attributes, externalUrl, imageReader }) => [
  imageReader ? { tokenId, field: tag('image'), representation: tag('reader'), value: imageReader } : { tokenId, ...inlineField('image', svg) },
  ...(name ? [{ tokenId, ...inlineField('name', name) }] : []),
  ...(description ? [{ tokenId, ...inlineField('description', description) }] : []),
  ...(attributes ? [{ tokenId, ...inlineField('attributes', attributes) }] : []),   // JSON array, embedded verbatim by the renderer
  ...(externalUrl ? [{ tokenId, ...inlineField('external_url', externalUrl) }] : []),
];
// Traits → OpenSea-style attributes JSON. Plain numbers become numeric values; blank rows are dropped.
function attributesJSON(traits){
  const rows = (traits || []).map(t => ({ k: (t.k || '').trim(), v: (t.v || '').trim() })).filter(t => t.k && t.v);
  if (!rows.length) return '';
  return JSON.stringify(rows.map(t => ({ trait_type: t.k, value: /^-?\d+(\.\d+)?$/.test(t.v) ? Number(t.v) : t.v })));
}
// Collection (Series): deploy once; optionally mint the current drawing as token #0 in the same transaction (piece=null → empty).
function buildSeriesParams({ owner, name, symbol, about, size, piece }){
  return { owner, ...baseParams(owner, name, symbol), maxInvocations: size, primaryPayee: owner, minter: ZERO, paused: false, mintTo: piece ? owner : ZERO, mintCount: piece ? 1 : 0,
    tokenFields: piece ? pieceFields(0, piece) : [], contractFields: about ? [inlineField('description', about)] : [] };
}
const encodeDeploy = (params, salt) => encodeCall('deployDeterministic', [PARAMS_T, { type: 'bytes32' }], [params, salt]);
const encodeSeriesDeploy = (params, salt) => encodeCall('deployDeterministic', [SERIES_PARAMS_T, { type: 'bytes32' }], [params, salt]);
const encodePredict = salt => encodeCall('predictDeterministicAddress', [{ type: 'bytes32' }], [salt]);
// Add one piece to an existing collection: set its fields and mint it, atomically, in one multicall (owner only).
const SET_FIELD_T = [{ type: 'uint256' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes' }];
function encodeMintPiece(tokenId, piece, to){
  const calls = pieceFields(tokenId, piece).map(f => encodeCall('setTokenField', SET_FIELD_T, [tokenId, f.field, f.representation, f.value]));
  calls.push(encodeCall('mint', [{ type: 'address' }], [to]));
  return encodeCall('multicall', [{ type: 'bytes[]' }], [calls]);
}
// Chunk store (large images): writeContent stores the bytes as SSTORE2 data contracts plus a manifest; a `reader` field then
// holds abi.encode(chunkStore, manifest) and the renderer reads the bytes back through chunkStore.read(manifest).
function encodeWriteContent(bytes){
  const chunks = []; for (let i = 0; i < bytes.length; i += CHUNK_SIZE) chunks.push('0x' + hexOf(bytes.subarray(i, i + CHUNK_SIZE)));
  return encodeCall('writeContent', [{ type: 'bytes[]' }, { type: 'bool[]' }], [chunks, chunks.map(() => false)]);
}
const chunkList = bytes => { const out = []; for (let i = 0; i < bytes.length; i += CHUNK_SIZE) out.push(bytes.subarray(i, i + CHUNK_SIZE)); return out; };
// Images too big for one store transaction: write the chunks in batches (the store is Multicallable), then one manifest that lists them.
const encodeWriteChunks = parts => encodeCall('multicall', [{ type: 'bytes[]' }], [parts.map(part => encodeCall('writeChunk', [{ type: 'bytes' }], ['0x' + hexOf(part)]))]);
const CHUNK_T = { type: 'tuple[]', components: [{ name: 'pointer', type: 'address' }, { name: 'compressed', type: 'bool' }] };
const encodeWriteManifest = pointers => encodeCall('writeManifest', [CHUNK_T], [pointers.map(pointer => ({ pointer, compressed: false }))]);
const CHUNK_TOPIC = keccakHex(utf8('ChunkWritten(address,uint256)'));
const chunkPointersFrom = receipt => (receipt.logs || []).filter(x => x.address && x.address.toLowerCase() === CHUNK_STORE.toLowerCase() && x.topics && x.topics[0] === CHUNK_TOPIC && x.topics[1]).map(x => decodeAddress(x.topics[1]));
const encodeRead = pointer => encodeCall('read', [{ type: 'address' }], [pointer]);
const readerValue = manifest => '0x' + enc({ type: 'address' }, CHUNK_STORE) + enc({ type: 'address' }, manifest);
const MANIFEST_TOPIC = keccakHex(utf8('ManifestWritten(address,uint256)'));
function manifestFrom(receipt){
  const l = (receipt.logs || []).find(x => x.address && x.address.toLowerCase() === CHUNK_STORE.toLowerCase() && x.topics && x.topics[0] === MANIFEST_TOPIC && x.topics[1]);
  return l ? decodeAddress(l.topics[1]) : null;
}
function decodeBytes(hex){ const h = hex.replace(/^0x/, ''); const off = Number(BigInt('0x' + h.slice(0, 64))) * 2, len = Number(BigInt('0x' + h.slice(off, off + 64))) * 2; return bytesOf(h.slice(off + 64, off + 64 + len)); }
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const view = name => encodeCall(name, [], []);
const decodeUint = hex => BigInt('0x' + (hex.replace(/^0x/, '') || '0'));
const decodeAddress = hex => checksum('0x' + hex.replace(/^0x/, '').padStart(64, '0').slice(-40));
function decodeString(hex){ const h = hex.replace(/^0x/, ''); const off = Number(BigInt('0x' + h.slice(0, 64))) * 2, len = Number(BigInt('0x' + h.slice(off, off + 64))) * 2; return new TextDecoder().decode(bytesOf(h.slice(off + 64, off + 64 + len))); }
const TRANSFER_TOPIC = keccakHex(utf8('Transfer(address,address,uint256)'));
function mintedIds(receipt, contract){ return (receipt.logs || []).filter(l => l.address && l.address.toLowerCase() === contract.toLowerCase() && l.topics && l.topics[0] === TRANSFER_TOPIC && /^0x0{64}$/.test(l.topics[1] || '') && l.topics[3]).map(l => decodeUint(l.topics[3])); }
function saltFor(owner){ const e = new Uint8Array(12); crypto.getRandomValues(e); return owner.toLowerCase() + hexOf(e); } // 20-byte deployer guard + 12 bytes entropy

// ───────────────────────── remembered collections (this browser) ─────────────────────────
const LS_COLL = 'chainpainter:collections';
function loadColls(){ try { const v = JSON.parse(localStorage.getItem(LS_COLL) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
function saveColls(list){ try { localStorage.setItem(LS_COLL, JSON.stringify(list)); } catch {} }
function remember(c){ const list = loadColls().filter(x => !(x.chain === c.chain && x.address.toLowerCase() === c.address.toLowerCase())); list.unshift(c); saveColls(list.slice(0, 50)); }
function forget(c){ saveColls(loadColls().filter(x => !(x.chain === c.chain && x.address.toLowerCase() === c.address.toLowerCase()))); }
const collsHere = () => loadColls().filter(c => c.chain === CP().chain());

// ───────────────────────── wallet (EIP-1193 + EIP-6963) ─────────────────────────
const providers = [];
window.addEventListener('eip6963:announceProvider', e => { if (!providers.some(p => p.info.uuid === e.detail.info.uuid)) providers.push(e.detail); render(); reconnect(); });
// Wallets are asked to announce themselves from mount(), once the panel exists: many answer on the spot.
let eth = null, account = null, chainId = null, busy = false, txState = null;
const rpc = (method, params = []) => eth.request({ method, params });
const call = (to, data) => rpc('eth_call', [{ to, data }, 'latest']);
async function readChain(){ try { chainId = parseInt(await rpc('eth_chainId'), 16); } catch { chainId = null; } }
const LS_WALLET = 'chainpainter:wallet';  // remembers that a wallet was connected (and which one), never any key
const hooked = new WeakSet();
async function attach(p, accs){
  eth = p; account = accs[0] ? checksum(accs[0]) : null; await readChain();
  if (p.on && !hooked.has(p)){
    hooked.add(p);
    p.on('accountsChanged', a => { if (eth !== p) return; account = a[0] ? checksum(a[0]) : null; txState = null; gallery.key = ''; render(); });
    p.on('chainChanged', async () => { if (eth !== p) return; await readChain(); txState = null; gallery.key = ''; render(); refreshMeter(); });
  }
}
const rdnsOf = p => (providers.find(x => x.provider === p) || { info: {} }).info.rdns || '';
async function connect(p){
  p = p || (providers[0] && providers[0].provider) || window.ethereum;
  if (!p){ setStatus('No wallet found. Install MetaMask, Rabby or Coinbase Wallet, or open this page inside your wallet app.', 'err'); return; }
  try {
    const accs = await p.request({ method: 'eth_requestAccounts', params: [] });
    await attach(p, accs);
    try { localStorage.setItem(LS_WALLET, JSON.stringify({ rdns: rdnsOf(p) })); } catch {}
    render(); refreshMeter();
  } catch (e){ setStatus(friendly(e), 'err'); }
}
// Returning visitors: eth_accounts never opens a prompt, it only answers if this site is still approved in the wallet.
let reconnecting = false;
async function reconnect(){
  if (account || reconnecting) return;
  let saved = null; try { saved = JSON.parse(localStorage.getItem(LS_WALLET) || 'null'); } catch {}
  if (!saved) return;
  const match = providers.find(x => x.info.rdns === saved.rdns);
  const p = match ? match.provider : (saved.rdns ? null : window.ethereum);   // a named wallet that has not announced itself yet: retried on announce
  if (!p) return;
  reconnecting = true;
  try { const accs = await p.request({ method: 'eth_accounts', params: [] }); if (accs && accs[0]){ await attach(p, accs); render(); refreshMeter(); } } catch {}
  reconnecting = false;
}
function disconnect(){
  try { localStorage.removeItem(LS_WALLET); } catch {}
  try { const r = eth && eth.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }); r && r.catch && r.catch(() => {}); } catch {}
  account = null; txState = null; gallery.key = ''; render();
}
async function switchChain(key){
  const c = CHAINS[key]; const hex = '0x' + c.id.toString(16);
  try { await rpc('wallet_switchEthereumChain', [{ chainId: hex }]); }
  catch (e){
    if (e && (e.code === 4902 || /unrecognized|not added|4902/i.test(e.message || ''))){
      try { await rpc('wallet_addEthereumChain', [{ chainId: hex, chainName: c.name, rpcUrls: c.rpc, nativeCurrency: { name: c.sym, symbol: c.sym, decimals: 18 }, blockExplorerUrls: [c.explorer] }]); }
      catch (e2){ setStatus('Could not add ' + c.name + ' to the wallet: ' + (e2.message || e2), 'err'); }
    } else setStatus('Switch your wallet to ' + c.name + ' to continue.', 'err');
  }
  await readChain(); render();
}

// ───────────────────────── mint flow ─────────────────────────
const CP = () => window.ChainPainter; // bridge exposed by the app
const $ = id => document.getElementById(id);
function wanted(){ return CHAINS[CP().chain()] || CHAINS.ethereum; }
const DEFAULT_SIZE = 10000;              // room for 10,000 artworks per contract; can be lowered later with the abx tool, never raised
let pick = '';                           // selected contract address, or 'existing' while adding one by address
const LS_META = 'chainpainter:v2:meta';
const form = { collName: '', existing: '', open: false, traits: [], link: '' };
try { const m = JSON.parse(localStorage.getItem(LS_META) || '{}'); if (Array.isArray(m.traits)) form.traits = m.traits.filter(t => t && typeof t.k === 'string').slice(0, 20); if (typeof m.link === 'string') form.link = m.link; } catch {}
const saveMeta = () => { try { localStorage.setItem(LS_META, JSON.stringify({ traits: form.traits, link: form.link })); } catch {} };
const validLink = u => !u || /^https?:\/\/\S+$/i.test(u);
const symbolFor = name => { const s = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); return s || 'ART'; };
const selected = () => collsHere().find(c => c.address === pick) || null;
async function requireCode(addr, what){ const code = await rpc('eth_getCode', [addr, 'latest']); if (!code || code === '0x') throw new Error(what); }
async function estimate(to, data){
  const gas = BigInt(await rpc('eth_estimateGas', [{ from: account, to, data }]));
  if (gas > TX_GAS_CAP) throw new Error('This needs ' + gas.toLocaleString() + ' gas, more than one transaction may use (' + TX_GAS_CAP.toLocaleString() + ').');
  let feeWei = null; try { feeWei = gas * BigInt(await rpc('eth_gasPrice')); } catch {}
  return { gas, feeWei };
}
// Send one transaction and wait for it. The limit is the estimate plus a quarter, never above the per-transaction ceiling.
async function sendTx(to, data, gas, label, onHash){
  const limit = (gas * 125n) / 100n;
  const hash = await rpc('eth_sendTransaction', [{ from: account, to, data, value: '0x0', gas: '0x' + (limit > TX_GAS_CAP ? TX_GAS_CAP : limit).toString(16) }]);
  if (onHash) try { onHash(hash); } catch { /* reporting must never get in the way of the mint */ }
  txState = { ...txState, stage: 'pending', hash, label }; render();
  let receipt = null; const wait = window.__cpMintPoll || 3000;
  for (let i = 0; i < 400 && !receipt; i++){ await new Promise(r => setTimeout(r, wait)); receipt = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null); }
  if (!receipt) throw new Error('Still pending after 20 minutes. Check the explorer link.');
  if (receipt.status !== '0x1') throw new Error('The transaction reverted. Nothing changed; gas was spent.');
  return { hash, receipt };
}
// Images staged in the chunk store are remembered by content hash, so a retry after a cancelled mint does not pay to store them again.
const LS_STAGED = 'chainpainter:staged';
const stagedKey = (chainId, bytes) => chainId + ':' + keccakHex(bytes);
function stagedGet(key){ try { return (JSON.parse(localStorage.getItem(LS_STAGED) || '{}') || {})[key] || null; } catch { return null; } }
function stagedPut(key, manifest){
  try { const m = JSON.parse(localStorage.getItem(LS_STAGED) || '{}') || {}; m[key] = manifest; const ks = Object.keys(m); while (ks.length > 20) delete m[ks.shift()]; localStorage.setItem(LS_STAGED, JSON.stringify(m)); } catch {}
}
// An SSTORE2 data contract's code is a STOP byte followed by the data.
async function chunkMatches(pointer, part){ try { const code = await rpc('eth_getCode', [pointer, 'latest']); return !!code && code.toLowerCase() === '0x00' + hexOf(part); } catch { return false; } }
async function storedMatches(manifest, bytes){ try { return sameBytes(decodeBytes(await call(CHUNK_STORE, encodeRead(manifest))), bytes); } catch { return false; } }
// Step 1 of either action: check everything and estimate the fee, then show a review. Nothing is sent yet.
async function reviewContract(){
  const c = wanted(); const name = form.collName.trim();
  if (!name){ setStatus('Give the contract a name first.', 'err'); return; }
  busy = true; txState = { stage: 'estimating', kind: 'contract', chain: c }; render();
  try {
    await requireCode(SERIES_FACTORY, 'ABX is not deployed on ' + c.name + ' yet.');
    const params = buildSeriesParams({ owner: account, name, symbol: symbolFor(name), about: '', size: DEFAULT_SIZE, piece: null });
    const salt = saltFor(account);
    const predicted = decodeAddress(await call(SERIES_FACTORY, encodePredict(salt)));
    const data = encodeSeriesDeploy(params, salt);
    const coll = { chain: CP().chain(), address: predicted, name, symbol: params.symbol, size: DEFAULT_SIZE, minted: 0 };
    txState = { stage: 'review', kind: 'contract', chain: c, to: SERIES_FACTORY, data, predicted, coll, ...(await estimate(SERIES_FACTORY, data)) };
  } catch (e){ txState = { stage: 'error', kind: 'contract', chain: c, msg: friendly(e) }; }
  busy = false; render();
}
async function reviewArtwork(){
  const c = wanted(); const coll = selected();
  if (!coll){ setStatus('Create a contract first, or pick one.', 'err'); return; }
  if (!CP().strokes()){ setStatus('Draw something first.', 'err'); return; }
  busy = true; txState = { stage: 'estimating', kind: 'artwork', chain: c }; render();
  try {
    await requireCode(coll.address, 'No contract at ' + coll.address + ' on ' + c.name + '.');
    const owner = decodeAddress(await call(coll.address, view('owner')));
    if (owner.toLowerCase() !== account.toLowerCase()) throw new Error('This wallet (' + short(account) + ') does not own ' + coll.name + '; its owner is ' + short(owner) + '.');
    const next = decodeUint(await call(coll.address, view('nextTokenId'))), max = decodeUint(await call(coll.address, view('maxInvocations')));
    if (next >= max) throw new Error(coll.name + ' is full: all ' + max + ' artworks are minted. Create a new contract.');
    const link = form.link.trim(); if (!validLink(link)) throw new Error('The external link must start with http:// or https://.');
    const svg = CP().svg(), raw = utf8(svg); const piece = { name: CP().name(), description: CP().desc(), svg, attributes: attributesJSON(form.traits), externalUrl: link };
    // Small drawings go inline in one transaction. Larger ones are stored in the ABX chunk store first, then minted pointing at them.
    let chunked = false;
    if (raw.length > INLINE_MAX){ const code = await rpc('eth_getCode', [CHUNK_STORE, 'latest']).catch(() => '0x'); chunked = !!code && code !== '0x'; }
    const steps = []; let plan = { chunked };
    if (!chunked){
      const data = encodeMintPiece(next, piece, account);
      steps.push({ kind: 'mint', data, ...(await estimate(coll.address, data)) });
    } else {
      const key = stagedKey(c.id, raw); let manifest = stagedGet(key), parts = null, pointers = null;
      if (manifest && !(await storedMatches(manifest, raw))) manifest = null;
      if (!manifest && raw.length <= SINGLE_STORE_MAX){
        const data = encodeWriteContent(raw); steps.push({ kind: 'content', data, ...(await estimate(CHUNK_STORE, data)) });
      } else if (!manifest){
        parts = chunkList(raw); pointers = [];
        for (const part of parts){ const ptr = stagedGet(stagedKey(c.id, part)); pointers.push(ptr && (await chunkMatches(ptr, part)) ? ptr : null); }   // parts stored by an earlier attempt
        const todo = parts.map((_, i) => i).filter(i => !pointers[i]);
        for (let i = 0; i < todo.length; i += 2){ const idxs = todo.slice(i, i + 2), data = encodeWriteChunks(idxs.map(j => parts[j])); steps.push({ kind: 'chunks', idxs, data, ...(await estimate(CHUNK_STORE, data)) }); }
        steps.push({ kind: 'manifest', ...(await estimate(CHUNK_STORE, encodeWriteManifest(parts.map(() => CHUNK_STORE)))) });   // cost does not depend on the addresses listed
      }
      // Likewise the mint's gas does not depend on which address the reader field holds, so it can be estimated before the image is stored.
      steps.push({ kind: 'mint', ...(await estimate(coll.address, encodeMintPiece(next, { ...piece, imageReader: readerValue(manifest || CHUNK_STORE) }, account))) });
      plan = { chunked, stagedKey: key, manifest, parts, pointers, resumed: !!pointers && pointers.some(Boolean) };
    }
    plan.steps = steps; plan.gas = steps.reduce((g, x) => g + x.gas, 0n); plan.feeWei = steps.some(x => x.feeWei == null) ? null : steps.reduce((g, x) => g + x.feeWei, 0n);
    let balance = null; try { balance = BigInt(await rpc('eth_getBalance', [account, 'latest'])); } catch {}
    txState = { stage: 'review', kind: 'artwork', chain: c, to: coll.address, coll, tokenId: next, piece, bytes: raw.length, raw, balance, ...plan };
  } catch (e){ txState = { stage: 'error', kind: 'artwork', chain: c, msg: friendly(e) }; }
  busy = false; render();
}
// Step 2: send exactly what was reviewed. An artwork is one or more transactions: store the image (if it is large), then mint.
const STEP_NAME = { content: 'storing the image on-chain', chunks: 'storing part of the image on-chain', manifest: 'linking the stored parts', mint: 'minting' };
async function confirmTx(){
  const t = txState; if (!t || t.stage !== 'review') return;
  const steps = t.kind === 'contract' ? null : t.steps, N = steps ? steps.length : 1, pre = i => N > 1 ? 'Step ' + (i + 1) + ' of ' + N + ': ' : '';
  busy = true; txState = { ...t, stage: 'signing', label: steps ? pre(0) + 'confirm ' + STEP_NAME[steps[0].kind] + ' in your wallet…' : 'Confirm in your wallet…' }; render();
  let stepsDone = 0;
  try {
    if (t.kind === 'contract'){
      const { hash, receipt } = await sendTx(t.to, t.data, t.gas, 'Creating the contract…');
      const code = await rpc('eth_getCode', [t.predicted, 'latest']).catch(() => '0x');
      if (!code || code === '0x') throw new Error('Confirmed, but no contract found at ' + t.predicted + '. Check the transaction.');
      remember(t.coll); pick = t.predicted; form.collName = '';
      txState = { ...t, stage: 'done', hash, receipt, contract: t.predicted };
    } else {
      let manifest = t.manifest; const pointers = t.pointers ? [...t.pointers] : null; let last = null;
      const sid = await galleryBegin(t);
      const settle = async m => {   // a manifest exists: check what it serves is exactly the drawing, then remember it
        if (!m) throw new Error('The image was stored, but its address could not be read from the receipt. Check the transaction.');
        if (!(await storedMatches(m, t.raw))) throw new Error('The stored image does not match the drawing, so nothing was minted.');
        stagedPut(t.stagedKey, m); return m;
      };
      for (let i = 0; i < N; i++){
        const st = steps[i], cap = s0 => s0.charAt(0).toUpperCase() + s0.slice(1);
        if (i > 0){ txState = { ...txState, stage: 'signing', label: pre(i) + 'confirm ' + STEP_NAME[st.kind] + ' in your wallet…' }; render(); }
        const going = pre(i) + STEP_NAME[st.kind] + '…';
        if (st.kind === 'content') manifest = await settle(manifestFrom((await sendTx(CHUNK_STORE, st.data, st.gas, going)).receipt));
        else if (st.kind === 'chunks'){
          const ptrs = chunkPointersFrom((await sendTx(CHUNK_STORE, st.data, st.gas, going)).receipt);
          if (ptrs.length !== st.idxs.length) throw new Error('Expected ' + st.idxs.length + ' stored parts in the receipt, found ' + ptrs.length + '. Check the transaction.');
          st.idxs.forEach((j, k) => { pointers[j] = ptrs[k]; stagedPut(stagedKey(t.chain.id, t.parts[j]), ptrs[k]); });
        } else if (st.kind === 'manifest'){
          const data = encodeWriteManifest(pointers);
          manifest = await settle(manifestFrom((await sendTx(CHUNK_STORE, data, (await estimate(CHUNK_STORE, data)).gas, going)).receipt));
        } else {
          const data = t.chunked ? encodeMintPiece(t.tokenId, { ...t.piece, imageReader: readerValue(manifest) }, account) : st.data;
          last = await sendTx(t.to, data, t.chunked ? (await estimate(t.to, data)).gas : st.gas, cap(going), h => galleryReport(sid, h));
        }
        stepsDone = i + 1;
      }
      const ids = mintedIds(last.receipt, t.coll.address); const tokenId = ids.length ? ids[0] : t.tokenId;
      remember({ ...t.coll, minted: Number(tokenId) + 1 }); gallery.key = '';   // reload the gallery with the new piece
      txState = { ...t, stage: 'done', hash: last.hash, receipt: last.receipt, contract: t.coll.address, tokenId, manifest, gallery: sid ? { state: 'waiting' } : null };
      if (sid){ const mine = last.hash; galleryFinish(sid, mine, t.piece.svg, g => { if (txState && txState.stage === 'done' && txState.hash === mine){ txState = { ...txState, gallery: g }; renderResult(); } }); }
    }
  } catch (e){
    txState = { ...t, stage: 'error', hash: txState.hash, msg: friendly(e) + (stepsDone > 0 ? ' What is already stored on-chain is kept: press Mint artwork again to carry on from there. You will not pay for it twice.' : '') };
  }
  busy = false; render();
}
// Current gas price for the selected network: the connected wallet's view if it is on that network, else a public endpoint.
async function gasQuoteNow(){
  const c = wanted(); let wei = null;
  if (eth && account && chainId === c.id){ try { wei = BigInt(await rpc('eth_gasPrice')); } catch {} }
  for (const url of wei == null ? c.rpc : []){
    try {
      const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 4000);
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }), signal: ctl.signal });
      clearTimeout(tm); const j = await res.json(); if (j && typeof j.result === 'string'){ wei = BigInt(j.result); break; }
    } catch {}
  }
  return wei == null ? null : { wei, sym: c.sym, testnet: !!c.testnet };
}
const refreshMeter = () => { try { CP().refreshBudget && CP().refreshBudget(); } catch {} };
// A review shows exactly what will be sent; any change to the drawing or its details makes it stale.
function invalidateReview(){ if (txState && txState.stage === 'review'){ txState = null; renderResult(); } }

// ───────────────────────── gallery: what is already in the selected contract, read from the chain ─────────────────────────
const GALLERY_MAX = 12;
const gallery = { key: '', items: [], total: 0, loading: false, err: '' };
function parseTokenURI(uri){
  const i = uri.indexOf(','); if (!/^data:application\/json/i.test(uri) || i < 0) throw new Error('unexpected tokenURI');
  const body = uri.slice(i + 1);
  const text = /;base64$/i.test(uri.slice(0, i)) ? new TextDecoder().decode(Uint8Array.from(atob(body), ch => ch.charCodeAt(0))) : decodeURIComponent(body);
  return JSON.parse(text);
}
const safeImage = u => typeof u === 'string' && /^(data:image\/|https:\/\/)/i.test(u) ? u : '';   // only ever used as an <img> source
async function loadGallery(){
  const c = wanted(), coll = selected();
  if (!coll || !account || chainId !== c.id) return;
  const key = c.id + ':' + coll.address.toLowerCase();
  if (gallery.key === key) return;
  Object.assign(gallery, { key, items: [], total: 0, loading: true, err: '' }); renderGallery();
  try {
    const next = Number(decodeUint(await call(coll.address, view('nextTokenId'))));
    if (gallery.key !== key) return;
    gallery.total = next;
    if ((coll.minted || 0) !== next) remember({ ...coll, minted: next });
    for (let id = next - 1; id >= 0 && id >= next - GALLERY_MAX; id--){
      try {
        const meta = parseTokenURI(decodeString(await call(coll.address, encodeCall('tokenURI', [{ type: 'uint256' }], [id]))));
        if (gallery.key !== key) return;
        gallery.items.push({ id, name: typeof meta.name === 'string' ? meta.name : '#' + id, image: safeImage(meta.image) }); renderGallery();
      } catch {}
    }
  } catch (e){ if (gallery.key === key) gallery.err = friendly(e); }
  if (gallery.key === key){ gallery.loading = false; renderGallery(); }
}
function renderGallery(){
  const g = galleryEl; if (!g) return; g.innerHTML = '';
  const c = wanted(), coll = selected();
  if (!coll || !account || chainId !== c.id || gallery.key !== c.id + ':' + coll.address.toLowerCase()) return;
  if (gallery.err){ g.append(el('div', { class: 'hint' }, 'Could not read the contract: ' + gallery.err)); return; }
  if (!gallery.total && !gallery.loading){ g.append(el('div', { class: 'hint' }, 'Nothing minted in this contract yet.')); return; }
  g.append(el('div', { class: 'lbl' }, 'In this contract ', el('span', { class: 'hint' }, gallery.loading ? 'reading from the chain…' : gallery.total + ' artwork' + (gallery.total === 1 ? '' : 's') + ', newest first')));
  const strip = el('div', { class: 'strip' }); g.append(strip);
  gallery.items.forEach(it => {
    const a = el('a', { class: 'piece', href: c.explorer + '/nft/' + coll.address + '/' + it.id, target: '_blank', rel: 'noopener', title: '#' + it.id + ' · ' + it.name });
    a.append(it.image ? el('img', { src: it.image, alt: it.name, loading: 'lazy' }) : el('span', { class: 'noimg' }, '?'), el('span', { class: 'cap' }, '#' + it.id));
    strip.append(a);
  });
  if (!gallery.loading && gallery.total > gallery.items.length) strip.append(link(c.explorer + '/token/' + coll.address, '+' + (gallery.total - gallery.items.length) + ' more ↗'));
}
// Remember a contract deployed elsewhere (abx CLI, another browser) after checking it on-chain.
async function addExisting(){
  const addr = form.existing.trim();
  if (!isAddress(addr)) { setStatus('Paste the contract address (0x…, 40 hex characters).', 'err'); return; }
  busy = true; render();
  try {
    await requireCode(addr, 'No contract at that address on ' + wanted().name + '.');
    const [owner, name, symbol, max, next] = await Promise.all([call(addr, view('owner')).then(decodeAddress), call(addr, view('name')).then(decodeString), call(addr, view('symbol')).then(decodeString), call(addr, view('maxInvocations')).then(decodeUint), call(addr, view('nextTokenId')).then(decodeUint)]);
    if (owner.toLowerCase() !== account.toLowerCase()) throw new Error('That contract is owned by ' + short(owner) + ', not this wallet.');
    const coll = { chain: CP().chain(), address: checksum(addr), name, symbol, size: Number(max), minted: Number(next) };
    remember(coll); pick = coll.address; form.existing = ''; txState = null;
  } catch (e){ txState = { stage: 'error', kind: 'add', chain: wanted(), msg: friendly(e) }; }
  busy = false; render();
}
function friendly(e){
  const parts = []; const add = x => { if (typeof x === 'string' && x && !parts.includes(x)) parts.push(x); };
  for (let cur = e, i = 0; cur && typeof cur === 'object' && i < 4; cur = cur.cause || cur.error || (cur.data && typeof cur.data === 'object' ? cur.data : null), i++){ add(cur.details); add(cur.shortMessage); add(cur.message); }
  if (!parts.length) add(String(e));
  let m = parts.join(' | ');
  // Wallets built on viem put the real reason after a dump of the whole request ("Request body: {…} Details: …"). Keep the reason, drop the dump.
  const det = /Details:\s*([\s\S]*?)(?:\s+Version:|\s+\|\s|$)/.exec(m), reason = det ? det[1].trim() : '';
  m = m.replace(/Request body:\s*[\s\S]*?(?=\s+Details:|\s+Version:|\s+\|\s|$)/g, '').replace(/Details:\s*[\s\S]*?(?=\s+Version:|\s+\|\s|$)/g, '').replace(/Version:\s*\S+/g, '').replace(/\s+/g, ' ').trim();
  const all = reason + ' ' + m;
  if (/user rejected|user denied|rejected the request|\b4001\b/i.test(all)) return 'You cancelled in the wallet.';
  if (/insufficient funds|insufficient balance/i.test(all)) return 'Not enough ' + wanted().sym + ' in this wallet for gas.';
  if (/SaltSenderMismatch/i.test(all)) return 'Salt/sender mismatch: reconnect the wallet and try again.';
  if (/Unauthorized/i.test(all)) return 'The contract refused: this wallet is not its owner.';
  if (/exceeds allowance|more than one transaction may use|exceeds (the )?(block|transaction|tx) gas|gas limit (is )?too high|max(imum)? (transaction |tx )?gas|out of gas/i.test(all))
    return 'This needs more gas than a single transaction may use' + (reason ? ' (' + reason.slice(0, 100) + ')' : '') + '. Try a smaller drawing: fewer strokes, fills or frames.';
  if (/\b413\b|too large|payload|body (size )?limit/i.test(all)) return "The wallet's network provider refused a request this big. Switch the wallet to another RPC, or try a smaller drawing.";
  let out = reason ? reason + (m ? ' · ' + m.slice(0, 110) : '') : m;
  if (/RPC Request failed|HTTP request failed|Failed to fetch|network error/i.test(out) && !reason) out += " The wallet's network provider (RPC) gave no reason. Try again, or switch the wallet to a different RPC.";
  return out.length > 300 ? out.slice(0, 300) + '…' : out;
}
const short = a => a ? a.slice(0, 6) + '…' + a.slice(-4) : '';

// ───────────────────────── public gallery ─────────────────────────
// A minted artwork is offered to the gallery at /gallery. The server does the checking: this code only tells it where
// to look. A session is opened before the first transaction (with the SHA-256 of the SVG about to be minted), the
// transaction hash is reported the moment the wallet returns it, and again once it has confirmed. If this tab closes
// in between, the server finds the mint on its own; unfinished reports are also retried the next time the app opens.
// Nothing here can block or fail a mint.
const GALLERY_API = '/api/gallery/', PENDING_KEY = 'chainpainter:gallery-pending';
const galleryOpt = { list: true, remix: false };
try { const o = JSON.parse(localStorage.getItem('chainpainter:gallery-opt') || 'null'); if (o){ galleryOpt.list = o.list !== false; galleryOpt.remix = o.remix === true; } } catch { /* defaults */ }
const saveGalleryOpt = () => { try { localStorage.setItem('chainpainter:gallery-opt', JSON.stringify(galleryOpt)); } catch { /* private mode */ } };
let galleryInfo = null;   // { configured, testnets } once the server has answered; null while unknown or unreachable
async function galleryCall(op, body, { keepalive = false, timeout = 8000 } = {}){
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(GALLERY_API + op, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), keepalive, signal: ctl.signal } : { signal: ctl.signal });
    let json = null; try { json = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, json };
  } finally { clearTimeout(timer); }
}
async function galleryStatus(){
  if (galleryInfo || !/^https?:$/.test(location.protocol)) return galleryInfo;
  try { const r = await galleryCall('status'); if (r.status === 200 && r.json){ galleryInfo = { configured: !!r.json.configured, testnets: r.json.testnets !== false }; render(); } } catch { /* no gallery: minting is unaffected */ }
  return galleryInfo;
}
const galleryOffered = chain => !!(galleryInfo && galleryInfo.configured && (galleryInfo.testnets || !chain.testnet));
async function sha256Hex(bytes){ return hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))); }
const pendingList = () => { try { const a = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); return Array.isArray(a) ? a.filter(x => x && typeof x.sid === 'string') : []; } catch { return []; } };
const pendingSave = list => { try { localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-20))); } catch { /* fine */ } };
const pendingPut = entry => pendingSave([...pendingList().filter(x => x.sid !== entry.sid), entry]);
const pendingDrop = sid => pendingSave(pendingList().filter(x => x.sid !== sid));
// Before the first transaction: open a session for exactly these bytes. Returns the session id, or null if the gallery cannot be reached.
async function galleryBegin(t){
  if (!galleryOpt.list || !galleryOffered(t.chain)) return null;
  try {
    const body = { chainId: t.chain.id, contract: t.coll.address, wallet: account, svgHash: await sha256Hex(t.raw), tokenId: t.tokenId.toString() };
    if (galleryOpt.remix && CP().project){ body.allowRemix = true; body.source = CP().project(); }
    const r = await galleryCall('session', body, { timeout: 6000 });
    if (r.status === 200 && r.json && r.json.sid){ pendingPut({ sid: r.json.sid, t: Date.now() }); return r.json.sid; }
  } catch { /* carry on without it */ }
  return null;
}
// The wallet has returned a hash: tell the server now, in a request that survives the tab closing.
function galleryReport(sid, hash){ if (!sid) return; pendingPut({ sid, tx: hash, t: Date.now() }); galleryCall('register', { sid, txHash: hash }, { keepalive: true }).catch(() => {}); }
// A PNG of the first frame for link previews (the grid itself always shows the verified on-chain image).
async function galleryThumb(svg){
  try {
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/<animate [^>]*\/>/g, '')); await img.decode();
    for (const side of [1000, 700, 480]){
      const k = side / Math.max(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas'); c.width = Math.max(64, Math.round(img.naturalWidth * k)); c.height = Math.max(64, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); const b64 = c.toDataURL('image/png').split(',')[1];
      if (b64 && b64.length < 500000) return b64;
    }
  } catch { /* no preview picture */ }
  return undefined;
}
// After the receipt: ask the server to check and list it, waiting through the confirmations it requires.
async function galleryFinish(sid, hash, svg, onUpdate){
  const thumb = await galleryThumb(svg);
  for (let i = 0; i < 12; i++){
    let r = null; try { r = await galleryCall('register', { sid, txHash: hash, thumb }, { timeout: 15000 }); } catch { /* try again */ }
    if (r && r.status === 200 && r.json && r.json.item){ pendingDrop(sid); onUpdate({ state: 'listed', item: r.json.item }); return; }
    if (r && r.status >= 400 && r.status < 500 && r.status !== 429){ pendingDrop(sid); onUpdate({ state: 'refused', msg: (r.json && r.json.message) || 'The gallery could not verify this mint.' }); return; }
    onUpdate({ state: 'waiting' }); await new Promise(res => setTimeout(res, window.__cpMintPoll || 7000));
  }
  onUpdate({ state: 'later' });   // the server keeps checking on its own
}
// On opening the app: finish reporting mints from an earlier visit.
async function galleryResume(){
  const list = pendingList().filter(x => Date.now() - x.t < 4 * 86400000); pendingSave(list);
  if (!list.length || !(await galleryStatus()) || !galleryInfo.configured) return;
  for (const x of list){
    if (!x.tx) continue;   // without a hash only the server's own scan can find it
    try { const r = await galleryCall('register', { sid: x.sid, txHash: x.tx }); if (r.status === 200 || (r.status >= 400 && r.status < 500 && r.status !== 429)) pendingDrop(x.sid); } catch { /* next visit */ }
  }
}
const galleryLink = item => location.origin + '/gallery/' + item.id;

// ───────────────────────── UI ─────────────────────────
let root = null, statusEl = null, resultEl = null, galleryEl = null;
function setStatus(msg, kind){ if (statusEl){ statusEl.textContent = msg; statusEl.dataset.kind = kind || ''; } }
function el(tag, attrs = {}, ...kids){ const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)){ if (k === 'onclick') n.onclick = v; else if (k === 'oninput') n.oninput = v; else if (k === 'onchange') n.onchange = v; else if (k === 'html') n.innerHTML = v; else n.setAttribute(k, v); } for (const k of kids) n.append(k); return n; }
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
// Mainnet / Sepolia tabs drive the app's own Network select (#abxChain) so both stay in step.
let lastMain = 'ethereum';
function setNet(test){
  const key = CP().chain(); if (!CHAINS[key].testnet) lastMain = key;
  const target = test ? (/base/.test(key) ? 'base-sepolia' : 'sepolia') : (key === 'base-sepolia' ? 'base' : lastMain);
  const sel = $('abxChain'); if (sel && sel.value !== target){ sel.value = target; sel.dispatchEvent(new Event('change', { bubbles: true })); }
  txState = null; if (!selected()) pick = (collsHere()[0] || {}).address || ''; render();
}
const fmtEth = wei => wei == null ? 'shown in your wallet' : '≈ ' + (Number(wei) / 1e18).toLocaleString(undefined, { maximumSignificantDigits: 3 }) + ' ' + wanted().sym;
const extrasOf = piece => [piece.description ? 'description' : '', piece.attributes ? JSON.parse(piece.attributes).length + ' trait' + (JSON.parse(piece.attributes).length > 1 ? 's' : '') : '', piece.externalUrl ? 'link' : ''].filter(Boolean);
function renderResult(){
  const r = resultEl; if (!r) return; r.innerHTML = '';
  const c = wanted(), t = txState; if (!t) return;
  if (t.stage === 'estimating') r.append(el('div', { class: 'hint' }, 'Checking the contract and estimating the fee…'));
  else if (t.stage === 'review' || t.stage === 'signing'){
    const box = el('div', { class: 'review', id: 'review' }); r.append(box);
    const rows = t.kind === 'contract'
      ? [['Create contract', t.coll.name + ' (' + t.coll.symbol + ')'], ['Holds', 'up to ' + DEFAULT_SIZE.toLocaleString() + ' artworks · 5% royalty to you'], ['Address will be', short(t.predicted)]]
      : [['Mint', t.piece.name + ' as #' + t.tokenId + ' of ' + t.coll.name], ['Stored on-chain', [(t.bytes / 1024).toFixed(1) + ' KB SVG', 'name', ...extrasOf(t.piece)].join(' · ')]];
    if (t.kind === 'artwork' && t.chunked){ const n = t.steps.length, parts = t.steps.filter(x => x.kind === 'chunks').length;
      rows.push(['Transactions', n === 1 ? '1 · the image is already stored on-chain from an earlier try'
        : parts ? n + ' · store the image in ' + parts + (parts === 1 ? ' batch' : ' batches') + ', link the parts, then mint' + (t.resumed ? '. Some parts are already stored' : '')
        : n + ' · store the image, then mint. About a third of the gas of one big transaction']); }
    // Where each transaction goes, in full, so it can be compared with what the wallet shows.
    const dest = (addr, what) => { const d = el('span', {}); d.append(el('code', { class: 'addr' }, checksum(addr)), ' · ' + what + ' · ', link(t.chain.explorer + '/address/' + addr, 'explorer ↗')); return d; };
    if (t.kind === 'contract') rows.push(['Sends to', dest(SERIES_FACTORY, 'the ABX series factory')]);
    else {
      if (t.steps.some(x => x.kind !== 'mint')) rows.push(['Image goes to', dest(CHUNK_STORE, 'the ABX chunk store')]);
      rows.push(['Mint goes to', dest(t.coll.address, 'your contract ' + t.coll.name)]);
    }
    rows.push(['Network', t.chain.name + ' (chain ' + t.chain.id + ')' + (t.chain.testnet ? ' · testnet, free' : ' · real funds')], ['Estimated fee', fmtEth(t.feeWei) + ' · gas ' + t.gas.toLocaleString()],
      ['Other costs', 'None. No payment is sent with ' + (t.kind === 'artwork' && t.steps.length > 1 ? 'these transactions' : 'this transaction') + ' (value 0) and no token approval or signature is requested. You pay network gas only.']);
    if (t.balance != null && t.feeWei != null){ const low = t.balance < t.feeWei;
      rows.push(['Wallet balance', (Number(t.balance) / 1e18).toLocaleString(undefined, { maximumSignificantDigits: 3 }) + ' ' + t.chain.sym + (low ? ' · may not cover the fee' : '')]); }
    const tbl = el('table', { class: 'kv' }); rows.forEach(([k, v]) => tbl.append(el('tr', {}, el('td', {}, k), el('td', {}, v))));
    const top = el('div', { class: 'rv' }); box.append(top);
    if (t.kind === 'artwork') top.append(el('img', { class: 'thumb', alt: 'Artwork preview', src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(t.piece.svg) }));
    top.append(tbl);
    if (t.kind === 'artwork' && galleryOffered(t.chain)){
      // Disclosure, with a way out: minted work is listed publicly unless the artist unticks this.
      const live = t.stage === 'review', g = el('div', { class: 'gal', id: 'galOpt' });
      const cb = (id, on, label, set) => { const i = el('input', { type: 'checkbox', id }); i.checked = on; i.disabled = !live; i.onchange = () => { set(i.checked); saveGalleryOpt(); renderResult(); }; return el('label', { class: 'chk' }, i, ' ' + label); };
      g.append(cb('galList', galleryOpt.list, 'Show this artwork in the public ChainPainter gallery', v => { galleryOpt.list = v; }));
      if (galleryOpt.list) g.append(cb('galRemix', galleryOpt.remix, 'Let others remix it (also publishes the editable project)', v => { galleryOpt.remix = v; }));
      const note = el('div', { class: 'hint' }); note.append(galleryOpt.list ? 'Once the mint confirms, its title, description, your wallet address and the on-chain image appear at ' : 'It will not be listed. The token itself is public on-chain either way. ', galleryOpt.list ? link('/gallery', 'chainpainter.app/gallery ↗') : '', galleryOpt.list ? '. The server checks the transaction on-chain first. Nothing else about you is collected.' : '');
      g.append(note); box.append(g);
    }
    if (t.stage === 'review') box.append(el('div', { class: 'row' },
      el('button', { class: 'primary', id: 'confirmBtn', onclick: confirmTx }, (t.kind === 'contract' ? 'Confirm & create' : 'Confirm & mint') + ' on ' + t.chain.name),
      el('button', { class: 'small', id: 'cancelBtn', onclick: () => { txState = null; renderResult(); } }, 'Cancel'),
      el('span', { class: 'hint' }, t.kind === 'artwork' && t.steps.length > 1 ? 'Your wallet will ask ' + t.steps.length + ' times and shows the final fee each time.' : 'Your wallet shows the final fee.')));
    else box.append(el('div', { class: 'hint', id: 'stepLabel' }, t.label || 'Confirm in your wallet…'));
  }
  else if (t.stage === 'pending') r.append(el('div', { class: 'hint', id: 'stepLabel' }, (t.label || 'Sent.') + ' Waiting for confirmation… ', link(t.chain.explorer + '/tx/' + t.hash, 'view transaction ↗')));
  else if (t.stage === 'done'){
    if (t.kind === 'contract') r.append(el('b', { class: 'ok' }, '✓ Contract created. '), el('b', {}, t.coll.name), ' at ', link(t.chain.explorer + '/address/' + t.contract, short(t.contract) + ' ↗'), ' · ', link(t.chain.explorer + '/tx/' + t.hash, 'transaction ↗'), el('div', { class: 'hint' }, 'It is selected above. Now name the artwork and mint it.'));
    else {
      const id = t.tokenId.toString();
      r.append(el('b', { class: 'ok' }, '✓ Minted. '), el('b', {}, t.piece.name), ' is #' + id + ' of ' + t.coll.name + ' · ', link(t.chain.explorer + '/address/' + t.contract, 'contract ↗'), ' · ', link(t.chain.explorer + '/tx/' + t.hash, 'transaction ↗'));
      if (t.chain.opensea) r.append(' · ', link('https://opensea.io/assets/' + t.chain.opensea + '/' + t.contract.toLowerCase() + '/' + id, 'OpenSea ↗'));
      r.append(el('div', { class: 'hint' }, (t.bytes / 1024).toFixed(1) + ' KB of SVG stored on-chain' + (t.piece.attributes ? ', with ' + JSON.parse(t.piece.attributes).length + ' traits' : '') + '. Marketplaces may take a few minutes to index. Draw the next one and mint again.'));
      if (t.gallery){
        const g = el('div', { class: 'gal', id: 'galResult', role: 'status' });
        if (t.gallery.state === 'listed'){
          const url = galleryLink(t.gallery.item), a = el('a', { href: '/gallery/' + t.gallery.item.id, target: '_blank', rel: 'noopener', id: 'galView' }, 'View it in the gallery ↗');
          const say = el('span', { class: 'hint', id: 'galSaid' });
          g.append(el('b', { class: 'ok' }, '✓ In the gallery. '), a, ' ',
            el('button', { class: 'small', id: 'galShare', onclick: async () => { try { if (navigator.share){ await navigator.share({ title: t.piece.name, url }); return; } } catch (e){ if (e && e.name === 'AbortError') return; } try { await navigator.clipboard.writeText(url); say.textContent = ' Link copied'; } catch { say.textContent = ' ' + url; } } }, 'Share'), say);
        }
        else if (t.gallery.state === 'refused') g.append(el('span', { class: 'hint' }, 'Not added to the gallery: ' + t.gallery.msg));
        else if (t.gallery.state === 'later') g.append(el('span', { class: 'hint' }, 'The gallery is still waiting for confirmations and will list it on its own in a few minutes. You can close this page.'));
        else g.append(el('span', { class: 'hint' }, 'Adding it to the gallery: waiting for the network to confirm…'));
        r.append(g);
      }
    }
  }
  else if (t.stage === 'error') r.append(el('div', { class: 'err' }, t.msg), t.hash ? link(c.explorer + '/tx/' + t.hash, ' transaction ↗') : '');
}
function input(key, attrs){ return el('input', { type: 'text', value: form[key], oninput: e => { form[key] = e.target.value; if (key === 'collName' && txState && txState.kind === 'contract') invalidateReview(); }, ...attrs }); }
function render(){
  if (!root) return;
  const focused = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : null;
  root.innerHTML = '';
  const c = wanted(), t = txState, colls = collsHere();
  if (!selected() && pick !== 'existing') pick = (colls[0] || {}).address || '';
  root.append(el('div', { class: 'head' }, el('h3', {}, 'Mint with ABX ', el('span', { class: 'dim' }, 'by Art Blocks · beta')),
    el('div', { class: 'nets' },
      el('button', { class: 'small' + (!c.testnet ? ' on' : ''), 'data-net': 'mainnet', onclick: () => setNet(false) }, 'Mainnet'),
      el('button', { class: 'small' + (c.testnet ? ' on' : ''), 'data-net': 'sepolia', onclick: () => setNet(true) }, 'Sepolia test'))));
  root.append(el('div', { class: 'hint' }, c.testnet ? c.name + ' · free test ETH, nothing real.' : c.name + ' · real funds. Gas is paid by your wallet.'));
  // wallet
  const w = el('div', { class: 'row wallet' }); root.append(w);
  if (!account){
    w.append(el('span', {}, 'Wallet '));
    if (providers.length > 1) providers.forEach(p => w.append(el('button', { class: 'small', onclick: () => connect(p.provider) }, p.info.name)));
    else w.append(el('button', { class: 'primary', onclick: () => connect() }, 'Connect wallet'));
  } else {
    const onRight = chainId === c.id;
    w.append('Wallet ', el('code', {}, short(account)), onRight ? el('span', { class: 'ok' }, ' ✓ ' + c.name) : el('button', { class: 'primary', onclick: () => switchChain(CP().chain()) }, 'Switch wallet to ' + c.name),
      el('a', { href: '#', class: 'dis', id: 'disconnect', title: 'Forget this wallet on this page', onclick: e => { e.preventDefault(); disconnect(); } }, 'disconnect'));
  }
  const ready = account && chainId === c.id && !busy;
  // 1. contract
  const s1 = el('div', { class: 'block' }); root.append(s1);
  s1.append(el('div', { class: 'row' }, el('label', {}, 'Contract name ', input('collName', { id: 'collName', maxlength: '80', placeholder: 'e.g. Wobble Studies' })),
    el('button', { class: 'primary', id: 'createBtn', onclick: reviewContract, ...(ready ? {} : { disabled: '' }) }, 'Create contract')));
  if (colls.length || pick === 'existing'){
    const sel = el('select', { id: 'collPick', onchange: e => { pick = e.target.value; txState = null; render(); } });
    colls.forEach(x => sel.append(el('option', { value: x.address, ...(pick === x.address ? { selected: '' } : {}) }, x.name + ' · ' + (x.minted || 0) + ' minted · ' + short(x.address))));
    sel.append(el('option', { value: 'existing', ...(pick === 'existing' ? { selected: '' } : {}) }, 'Add a contract I deployed elsewhere…'));
    s1.append(el('div', { class: 'row' }, el('label', {}, 'Contract ', sel)));
  } else s1.append(el('div', { class: 'hint' }, 'No contracts on ' + c.name + ' yet. Create one above, or ', el('a', { href: '#', onclick: e => { e.preventDefault(); pick = 'existing'; render(); } }, 'add one you already deployed'), '.'));
  if (pick === 'existing'){
    s1.append(el('div', { class: 'row' }, el('label', {}, 'Address ', input('existing', { id: 'collAddr', size: '44', placeholder: '0x…', spellcheck: 'false' })),
      el('button', { class: 'small', onclick: addExisting, ...(account && !busy ? {} : { disabled: '' }) }, 'Check & add')));
  }
  galleryEl = el('div', { class: 'gallery', id: 'gallery' }); s1.append(galleryEl); renderGallery();
  // 2. artwork
  const s2 = el('div', { class: 'block' }); root.append(s2);
  const nameEl = el('input', { type: 'text', id: 'artName', maxlength: '80', placeholder: 'untitled', value: ($('tokName') || {}).value || '', oninput: e => { const tn = $('tokName'); if (tn){ tn.value = e.target.value; tn.dispatchEvent(new Event('input', { bubbles: true })); } } });
  s2.append(el('div', { class: 'row' }, el('label', {}, 'Artwork name ', nameEl),
    el('button', { class: 'primary', id: 'mintBtn', onclick: reviewArtwork, ...(ready && selected() ? {} : { disabled: '' }) }, 'Mint artwork')));
  const nTraits = (form.traits || []).filter(t => (t.k || '').trim() && (t.v || '').trim()).length;
  const desc = ($('tokDesc') || {}).value || '';
  const extras = [desc.trim() ? 'description' : '', nTraits ? nTraits + ' trait' + (nTraits > 1 ? 's' : '') : '', form.link.trim() ? 'link' : ''].filter(Boolean);
  s2.append(el('div', { class: 'row' }, el('button', { class: 'small', id: 'moreBtn', 'aria-expanded': String(form.open), onclick: () => { form.open = !form.open; render(); } }, (form.open ? '▴ ' : '▾ ') + 'More options'),
    el('span', { class: 'hint' }, extras.length ? 'Includes ' + extras.join(', ') + '.' : 'Description, traits, external link.')));
  if (form.open){
    const o = el('div', { class: 'opts', id: 'opts' }); s2.append(o);
    const descEl = el('textarea', { id: 'artDesc', rows: '2', maxlength: '500', placeholder: 'Drawn with ChainPainter', oninput: e => { const td = $('tokDesc'); if (td){ td.value = e.target.value; td.dispatchEvent(new Event('input', { bubbles: true })); } } }); descEl.value = desc;
    o.append(el('label', { class: 'col' }, 'Description', descEl));
    const tr = el('div', { class: 'traits' }); o.append(el('div', { class: 'lbl' }, 'Traits ', el('span', { class: 'hint' }, 'shown as properties on marketplaces')), tr);
    form.traits.forEach((t, i) => tr.append(el('div', { class: 'trait' },
      el('input', { type: 'text', class: 'tk', placeholder: 'Trait, e.g. Mood', maxlength: '40', value: t.k || '', oninput: e => { form.traits[i].k = e.target.value; saveMeta(); invalidateReview(); } }),
      el('input', { type: 'text', class: 'tv', placeholder: 'Value, e.g. Grumpy', maxlength: '80', value: t.v || '', oninput: e => { form.traits[i].v = e.target.value; saveMeta(); invalidateReview(); } }),
      el('button', { class: 'small x', title: 'Remove trait', onclick: () => { form.traits.splice(i, 1); saveMeta(); if (txState && txState.stage === 'review') txState = null; render(); } }, '×'))));
    if (form.traits.length < 20) tr.append(el('button', { class: 'small', id: 'addTrait', onclick: () => { form.traits.push({ k: '', v: '' }); saveMeta(); render(); setTimeout(() => { const ks = root.querySelectorAll('.trait .tk'); ks[ks.length - 1] && ks[ks.length - 1].focus(); }, 0); } }, '+ Add trait'));
    o.append(el('label', { class: 'col' }, 'External link', el('input', { type: 'url', id: 'artLink', placeholder: 'https://… (optional, e.g. your site or the share link)', value: form.link, oninput: e => { form.link = e.target.value; saveMeta(); invalidateReview(); } })));
    o.append(el('div', { class: 'hint' }, 'All of this is stored on-chain with the artwork as metadata fields; more text costs a little more gas. Traits and link are remembered for the next mint; clear them if the next piece differs.'));
  }
  if (selected()) s2.append(el('div', { class: 'hint' }, 'Mints this drawing as the next piece of ', el('b', {}, selected().name), '. You review the fee before anything is sent.'));
  resultEl = el('div', { class: 'result', id: 'result' }); root.append(resultEl); renderResult();
  statusEl = el('div', { class: 'status-line' }); root.append(statusEl);
  root.append(el('p', { class: 'hint foot' }, 'Each contract is an ABX Series (one contract, many artworks; up to ' + DEFAULT_SIZE.toLocaleString() + '). Image, name and description are stored on-chain; 5% royalty to you. Contracts you create are remembered in this browser, per network. ABX is prerelease; rehearse on Sepolia first.'));
  if (focused && $(focused)){ const f = $(focused); f.focus(); try { f.setSelectionRange(f.value.length, f.value.length); } catch {} }
  loadGallery();
}
function mount(){
  const host = document.querySelector('.export.mint'); if (!host || root) return;
  root = el('div', { class: 'mintbox', id: 'mintbox' });
  host.append(root);
  const css = document.createElement('style');
  css.textContent = '.mintbox{margin:6px 0 4px;padding:10px 10px 4px;background:rgba(0,0,0,.18);border:2px solid var(--chrome-edge)}.mintbox .head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px}.mintbox h3{font-size:14px;color:#fff;margin:0}.mintbox .dim{font-weight:400;opacity:.8;font-size:12px}.mintbox .ok{color:#9ff0c5}.mintbox .err{color:#ffb3a7;font-size:13px;margin-top:4px}.mintbox code{font:12px ui-monospace,Menlo,Consolas,monospace;background:rgba(0,0,0,.25);padding:1px 4px;color:#fff}.mintbox .status-line{font-size:12px;color:#ffd9d0;min-height:1em}.mintbox .status-line[data-kind=err]{color:#ffb3a7}.mintbox button{margin:2px 4px 2px 0}.mintbox .nets button.on{background:#fff;color:#222427;font-weight:700}.mintbox .block{margin:10px 0;padding-top:8px;border-top:1px solid rgba(255,255,255,.15)}.mintbox .row{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin:4px 0}.mintbox .row.wallet{margin-top:8px;font-size:13px;color:#eceef0}.mintbox .row label{display:flex;align-items:center;gap:6px;font-size:12px;color:#eceef0;flex:1 1 280px;min-width:0;max-width:100%;white-space:nowrap}.mintbox .row input,.mintbox .row select{font-size:13px;padding:4px 6px;min-width:140px;flex:1;max-width:100%}.mintbox .row select{text-overflow:ellipsis}.mintbox .result{margin:6px 0;font-size:13px;color:#eceef0}.mintbox a{color:#bfe9ff}.mintbox .hint{font-size:12px;opacity:.9}.mintbox .foot{margin:8px 0 4px}.mintbox .dis{margin-left:auto;font-size:12px}.mintbox .review{margin:4px 0;padding:8px;background:rgba(0,0,0,.2);border:1px solid rgba(255,255,255,.25)}.mintbox .rv{display:flex;gap:10px;align-items:flex-start}.mintbox .thumb{width:84px;height:84px;object-fit:contain;background:#fff;border:2px solid var(--chrome-edge);flex:none}.mintbox table.kv{font-size:12px;border-collapse:collapse;margin:0 0 6px}.mintbox table.kv td{padding:2px 8px 2px 0;color:#eceef0;vertical-align:top;overflow-wrap:anywhere}.mintbox table.kv td:first-child{color:#d6d8dc;white-space:nowrap}.mintbox .gallery{margin:6px 0 0}.mintbox .gallery .lbl{font-size:12px;color:#eceef0;margin:0 0 4px}.mintbox .strip{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.mintbox .piece{position:relative;display:block;width:56px;height:56px;background:#fff;border:2px solid var(--chrome-edge);text-decoration:none}.mintbox .piece img{width:100%;height:100%;object-fit:contain;display:block}.mintbox .piece .noimg{display:flex;width:100%;height:100%;align-items:center;justify-content:center;color:#888}.mintbox .piece .cap{position:absolute;left:0;bottom:0;font:10px ui-monospace,Menlo,Consolas,monospace;background:rgba(0,0,0,.65);color:#fff;padding:0 3px}.mintbox .piece:hover,.mintbox .piece:focus-visible{border-color:var(--accent);outline:none}.mintbox .opts{margin:6px 0 2px;padding:8px;background:rgba(0,0,0,.15);border:1px solid rgba(255,255,255,.15)}.mintbox .opts label.col{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#eceef0;margin:0 0 8px}.mintbox .opts textarea,.mintbox .opts input{display:block;font-family:inherit;font-size:13px;line-height:1.35;padding:4px 6px;width:100%;height:auto;box-sizing:border-box;background:var(--chrome);color:var(--ink);border:2px solid var(--chrome-edge)}.mintbox .opts textarea{resize:vertical;min-height:44px}.mintbox .opts .lbl{font-size:12px;color:#eceef0;margin:0 0 4px}.mintbox .trait{display:flex;gap:6px;align-items:center;margin:0 0 4px}.mintbox .trait .tk{flex:1 1 40%}.mintbox .trait .tv{flex:1 1 60%}.mintbox .trait .x{margin:0;padding:2px 8px}.mintbox .traits{margin:0 0 8px}';
  css.textContent += '.mintbox .gal{margin:8px 0 2px;padding:6px 8px;border:2px dashed var(--chrome-edge);display:flex;flex-direction:column;gap:4px;font-size:13px}.mintbox .gal .chk{display:flex;gap:6px;align-items:center;cursor:pointer;min-height:28px}.mintbox .gal .chk input{width:18px;height:18px;accent-color:var(--accent)}.mintbox code.addr{font-family:ui-monospace,"Courier New",monospace;font-size:12px;overflow-wrap:anywhere}body.mobile .mintbox .gal .chk{min-height:44px}';
  document.head.appendChild(css);
  render();
  CP().gasPrice = gasQuoteNow;
  galleryStatus().then(galleryResume).catch(() => {});
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  CP().onChange(() => { if (txState && txState.stage === 'review' && txState.kind === 'artwork') invalidateReview(); });   // the drawing or its name/description changed
  reconnect();
  const tn = $('tokName'); if (tn) tn.addEventListener('input', () => { const a = $('artName'); if (a && a.value !== tn.value) a.value = tn.value; });
  const td = $('tokDesc'); if (td) td.addEventListener('input', () => { const a = $('artDesc'); if (a && a.value !== td.value) a.value = td.value; });
  const sel = $('abxChain'); if (sel) sel.addEventListener('change', () => { if (!CHAINS[sel.value].testnet) lastMain = sel.value; txState = null; if (!selected()) pick = (collsHere()[0] || {}).address || ''; render(); refreshMeter(); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

// Test hooks (pure functions only; nothing here touches a wallet).
window.__abxMint = { encodeWriteChunks, encodeWriteManifest, CHUNK_TOPIC, SINGLE_STORE_MAX, friendly, encodeWriteContent, readerValue, decodeBytes, MANIFEST_TOPIC, CHUNK_STORE, INLINE_MAX, parseTokenURI, attributesJSON, keccakHex, utf8, encodeCall, encodeDeploy, encodeSeriesDeploy, encodePredict, encodeMintPiece, buildParams, buildSeriesParams, pieceFields, selector, PARAMS_T, SERIES_PARAMS_T, FACTORY, SERIES_FACTORY, RENDERER, checksum, tag, decodeString, mintedIds, TRANSFER_TOPIC };
})();
