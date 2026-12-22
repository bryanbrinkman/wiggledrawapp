// A pretend chain for the gallery tests: blocks, receipts, logs and token contracts that answer the same JSON-RPC
// calls the server makes. Nothing here touches a network.
import { createHash } from 'node:crypto';
import { TRANSFER_TOPIC, ZERO_TOPIC, topicOfAddress, word } from '../api/_lib/chain.js';
import { namehash } from '../api/_lib/keccak.js';
import { buildSVG } from '../src/lib/svg.js';
import { framePaths } from '../src/lib/path.js';
import { cleanProject, layerAmp } from '../src/lib/doc.js';

export const sha256 = s => createHash('sha256').update(s, 'utf8').digest('hex');
export const hex = n => '0x' + BigInt(n).toString(16);
export const addr = n => '0x' + n.toString(16).padStart(40, '0');
const abiString = s => { const b = Buffer.from(s, 'utf8'); return '0x' + word(32) + word(b.length) + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0'); };
export const tokenURI = (meta) => 'data:application/json;base64,' + Buffer.from(JSON.stringify(meta)).toString('base64');
export const svgImage = svg => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
export function projectDoc(seed = 1, extra = {}){
  return cleanProject({ app: 'chainpainter', v: 3, name: 'p' + seed, desc: '', w: 512, h: 512, bg: '#fbfaf3', amp: 2, fps: 8, frames: 3, seed, layers: [{ name: 'Layer 1', visible: true,
    strokes: [{ color: '#161616', size: 6, j: seed * 10 + 1, pts: [[100 + seed, 100], [200, 180 + seed], [300, 140], [380, 300]] }, { color: '#ff2a2a', size: 4, j: seed * 10 + 2, pts: [[60, 400], [250, 380 + seed], [440, 420]] }] }], ...extra });
}
export const exportOf = doc => buildSVG(doc, (st, L) => framePaths(st, st.j, layerAmp(L, doc), doc.seed, doc.frames));

export function mockChain(){
  const c = { head: 1000, receipts: new Map(), tokens: new Map(), logs: [], owners: new Map(), ens: new Map(), calls: [], down: false, noLogs: false, nonce: 0 };
  const key = (contract, tokenId) => contract.toLowerCase() + ':' + tokenId;
  // Mint a token: a transaction from `wallet` to `contract` with a Transfer from zero, and a tokenURI behind it.
  c.mint = ({ contract, wallet, tokenId, svg, name = 'A drawing', description = '', uri, status = '0x1', to, from, logTo, noLog = false, block }) => {
    const tx = '0x' + sha256('tx' + (++c.nonce)), blockNumber = block ?? ++c.head;
    c.head = Math.max(c.head, blockNumber);
    const log = { address: contract, topics: [TRANSFER_TOPIC, ZERO_TOPIC, topicOfAddress(logTo || wallet), '0x' + word(tokenId)], transactionHash: tx, blockNumber: hex(blockNumber) };
    const logs = status === '0x1' && !noLog ? [log] : [];
    c.receipts.set(tx, { status, to: to || contract, from: from || wallet, blockNumber: hex(blockNumber), logs });
    if (logs.length){ c.logs.push(log); c.tokens.set(key(contract, tokenId), uri !== undefined ? uri : tokenURI({ name, description, image: svgImage(svg) })); }
    return tx;
  };
  c.rpc = () => async (method, params = []) => {
    c.calls.push(method);
    if (c.down) throw new Error('network down');
    if (method === 'eth_blockNumber') return hex(c.head);
    if (method === 'eth_getTransactionReceipt') return c.receipts.get(params[0]) || null;
    if (method === 'eth_getBlockByNumber') return { timestamp: hex(1700000000 + Number(BigInt(params[0])) * 12) };
    if (method === 'eth_getLogs'){
      if (c.noLogs){ const e = new Error('rpc: range too large'); e.rpc = true; throw e; }
      const f = params[0], lo = f.fromBlock === 'earliest' ? 0 : Number(BigInt(f.fromBlock)), hi = f.toBlock === 'latest' ? Infinity : Number(BigInt(f.toBlock));
      return c.logs.filter(l => l.address.toLowerCase() === f.address.toLowerCase() && Number(BigInt(l.blockNumber)) >= lo && Number(BigInt(l.blockNumber)) <= hi && f.topics.every((t, i) => t == null || l.topics[i] === t));
    }
    if (method === 'eth_call'){
      const { to, data } = params[0], sel = data.slice(0, 10), arg = data.slice(10);
      if (sel === '0xc87b56dd'){ const uri = c.tokens.get(key(to, BigInt('0x' + arg).toString())); if (uri === undefined){ const e = new Error('rpc: execution reverted'); e.rpc = true; throw e; } return abiString(uri); }
      if (sel === '0x75794a3c') return '0x' + word([...c.tokens.keys()].filter(k => k.startsWith(to.toLowerCase() + ':')).length);
      if (sel === '0x8da5cb5b') return '0x' + word(BigInt(c.owners.get(to.toLowerCase()) || addr(0)));
      // ENS: one resolver (0x…e5) answers name() for reverse nodes and addr() for forward nodes
      if (sel === '0x0178b8bf') return '0x' + word(c.ens.has('0x' + arg) ? 0xe5 : 0);
      if (sel === '0x691f3431') return abiString(c.ens.get('0x' + arg) || '');
      if (sel === '0x3b3b57de') return '0x' + word(BigInt(c.ens.get('0x' + arg) || addr(0)));
    }
    throw new Error('unexpected rpc ' + method);
  };
  // reverse record says `name`; forward record says `forward` (defaults to the same wallet)
  c.setEns = (wallet, name, forward = wallet) => { c.ens.set(namehash(wallet.toLowerCase().slice(2) + '.addr.reverse'), name); c.ens.set(namehash(name), forward); };
  return c;
}
