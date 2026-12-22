// Reading the chain for the gallery: JSON-RPC over fetch with fallbacks, and the few ABI encodings needed.
// Every value that comes back is untrusted input and is checked for shape and size before use.
import { keccakHex, keccak256, hexOfBytes, namehash } from './keccak.js';

export const CHAINS = {
  1:        { key: 'ethereum',     name: 'Ethereum',     explorer: 'https://etherscan.io',         rpc: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://eth.llamarpc.com'], opensea: 'ethereum' },
  8453:     { key: 'base',         name: 'Base',         explorer: 'https://basescan.org',         rpc: ['https://mainnet.base.org', 'https://base.drpc.org', 'https://base-rpc.publicnode.com'], opensea: 'base' },
  42161:    { key: 'arbitrum',     name: 'Arbitrum One', explorer: 'https://arbiscan.io',          rpc: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'], opensea: 'arbitrum' },
  11155111: { key: 'sepolia',      name: 'Sepolia',      explorer: 'https://sepolia.etherscan.io', rpc: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.drpc.org', 'https://rpc.sepolia.org'], testnet: true },
  84532:    { key: 'base-sepolia', name: 'Base Sepolia', explorer: 'https://sepolia.basescan.org', rpc: ['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com'], testnet: true },
};
export const TRANSFER_TOPIC = keccakHex('Transfer(address,address,uint256)');
export const ZERO_TOPIC = '0x' + '0'.repeat(64);
const SEL = { tokenURI: '0xc87b56dd', nextTokenId: '0x75794a3c', owner: '0x8da5cb5b', ownerOf: '0x6352211e', resolver: '0x0178b8bf', name: '0x691f3431', addr: '0x3b3b57de' };
const ENS_REGISTRY = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e';

export const isAddress = a => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);
export const isHash = h => typeof h === 'string' && /^0x[0-9a-fA-F]{64}$/.test(h);
export const word = n => BigInt(n).toString(16).padStart(64, '0');
export const topicOfAddress = a => '0x' + a.toLowerCase().slice(2).padStart(64, '0');
export function checksum(addr){
  const low = addr.toLowerCase().replace(/^0x/, ''), h = hexOfBytes(keccak256(new TextEncoder().encode(low)));
  return '0x' + Array.from(low, (c, i) => parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c).join('');
}

// rpc(method, params) for one chain. Endpoints come from RPC_URL_<chainId> (comma separated) or the public defaults;
// each is tried in turn with a timeout. A JSON-RPC error is a real answer and is not retried elsewhere.
export function rpcClient(chainId, env = {}, fetchImpl = fetch){
  const chain = CHAINS[chainId]; if (!chain) throw new Error('unsupported chain');
  const urls = (env['RPC_URL_' + chainId] || '').split(',').map(s => s.trim()).filter(u => /^https:\/\//.test(u));
  const list = urls.length ? urls : chain.rpc;
  // `deep`: for looking up a transaction or block that may be old. Many public endpoints prune history and answer
  // "not found" (null) for a transaction that exists, so a null is only believed once every endpoint has said it.
  return async (method, params = [], { deep = false } = {}) => {
    let last = new Error('no endpoint'), sawNull = false;
    for (const url of list){
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 9000);
      try {
        const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: ctl.signal });
        if (!res.ok){ last = new Error('rpc http ' + res.status); continue; }
        const j = await res.json();
        if (j && j.error){ const e = new Error('rpc: ' + String(j.error.message || 'error').slice(0, 120)); e.rpc = true; throw e; }
        const result = j ? j.result : null;
        if (deep && result == null){ sawNull = true; continue; }
        return result;
      } catch (e){ if (e.rpc) throw e; last = e; } finally { clearTimeout(timer); }
    }
    if (sawNull) return null;
    throw last;
  };
}

const strip = h => (typeof h === 'string' ? h : '').replace(/^0x/, '');
export function decodeString(hex, maxBytes = 400000){   // ABI: one dynamic string
  const h = strip(hex); if (h.length < 128) throw new Error('empty result');
  const off = Number(BigInt('0x' + h.slice(0, 64))) * 2, len = Number(BigInt('0x' + h.slice(off, off + 64)));
  if (!(len >= 0 && len <= maxBytes) || h.length < off + 64 + len * 2) throw new Error('bad string');
  return Buffer.from(h.slice(off + 64, off + 64 + len * 2), 'hex').toString('utf8');
}
export const decodeAddress = hex => { const h = strip(hex); if (h.length < 64) throw new Error('empty result'); return '0x' + h.slice(24, 64).toLowerCase(); };
export const decodeUint = hex => { const h = strip(hex); if (!h) throw new Error('empty result'); return BigInt('0x' + h.slice(0, 64)); };
const call = (rpc, to, data) => rpc('eth_call', [{ to, data }, 'latest']);

export const readTokenURI = async (rpc, contract, tokenId) => decodeString(await call(rpc, contract, SEL.tokenURI + word(tokenId)));
export const readNextTokenId = async (rpc, contract) => decodeUint(await call(rpc, contract, SEL.nextTokenId));
export const readOwner = async (rpc, contract) => decodeAddress(await call(rpc, contract, SEL.owner));
export const readOwnerOf = async (rpc, contract, tokenId) => decodeAddress(await call(rpc, contract, SEL.ownerOf + word(tokenId)));

// A token counts as fully on-chain only when its metadata and its image are both data URIs: nothing to fetch, nothing
// that can change or disappear. → { name, description, svg }
export function parseOnchainToken(uri){
  if (typeof uri !== 'string' || !/^data:application\/json;base64,/.test(uri)) throw new Error('metadata is not stored on-chain');
  let meta; try { meta = JSON.parse(Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('utf8')); } catch { throw new Error('metadata is not valid JSON'); }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error('metadata is not an object');
  const image = meta.image;
  if (typeof image !== 'string' || !/^data:image\/svg\+xml;base64,/.test(image)) throw new Error('image is not an on-chain SVG');
  return { name: meta.name, description: meta.description, svg: Buffer.from(image.slice(image.indexOf(',') + 1), 'base64').toString('utf8') };
}

// Token ids minted to `wallet` by `contract` in a list of logs.
export function mintsIn(logs, contract, wallet){
  const c = contract.toLowerCase(), to = wallet ? topicOfAddress(wallet) : null;
  return (Array.isArray(logs) ? logs : []).filter(l => l && typeof l.address === 'string' && l.address.toLowerCase() === c && Array.isArray(l.topics) && l.topics.length === 4
    && l.topics[0] === TRANSFER_TOPIC && l.topics[1] === ZERO_TOPIC && (!to || String(l.topics[2]).toLowerCase() === to))
    .map(l => ({ tokenId: BigInt(l.topics[3]).toString(), to: '0x' + String(l.topics[2]).slice(26).toLowerCase(), tx: l.transactionHash, block: l.blockNumber }));
}

// Primary ENS name for an address, accepted only if the name resolves back to the same address (anyone can claim any
// name in a reverse record) and is plain lowercase ASCII (so look-alike characters cannot imitate another name).
export async function ensName(rpc, address){
  try {
    const node = namehash(address.toLowerCase().slice(2) + '.addr.reverse').slice(2);
    const resolver = decodeAddress(await call(rpc, ENS_REGISTRY, SEL.resolver + node)); if (/^0x0{40}$/.test(resolver)) return null;
    const name = decodeString(await call(rpc, resolver, SEL.name + node), 255);
    if (!/^[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4}$/.test(name)) return null;
    const fnode = namehash(name).slice(2), fres = decodeAddress(await call(rpc, ENS_REGISTRY, SEL.resolver + fnode)); if (/^0x0{40}$/.test(fres)) return null;
    return decodeAddress(await call(rpc, fres, SEL.addr + fnode)) === address.toLowerCase() ? name : null;
  } catch { return null; }
}
