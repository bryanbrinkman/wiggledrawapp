// Security guards that do not need a browser: hostile project data, what the mint module may ask a wallet for,
// the pinned contract addresses and networks, deploy headers, and nothing secret in the repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT } from '../helpers.mjs';
import { cleanProject } from '../../src/lib/doc.js';
import { sanitizeSVG } from '../../api/_lib/sanitize.js';
import { exportOf } from '../gallery-mock.mjs';

const read = f => readFileSync(join(ROOT, f), 'utf8');

test('a hostile project file or share link is rebuilt into plain drawing data', () => {
  const evil = '"><script>alert(1)</script><img src=x onerror=alert(1)>';
  const doc = cleanProject(JSON.parse(JSON.stringify({
    app: 'chainpainter', v: 3, name: evil, desc: evil.repeat(100), w: '512" onload="alert(1)', h: 1e9, bg: 'url(javascript:alert(1))', amp: 'x', fps: -5, frames: 1e6, seed: {},
    layers: [{ name: evil, visible: 'yes', opacity: 'expression(alert(1))', strokes: [
      { color: 'red" onmouseover="alert(1)', size: '9;</style>', pts: [[10, 10], ['20" /><script>', 30], [NaN, Infinity], [40, 50]], j: evil, fill: evil, closed: evil },
      { color: '#00ff00', size: 5, pts: [[1, 2], [300, 400]], extra: evil, __proto__: { polluted: true } },
      'not a stroke', null, { pts: 'javascript:alert(1)' },
    ] }, null, 'x'],
    constructor: { prototype: { polluted: true } },
  })));
  assert.equal({}.polluted, undefined, 'no prototype pollution');
  // Free text (title, description, layer names) stays text, cut to length, and is only ever shown as text. Everything else is rebuilt from numbers.
  assert.equal(doc.desc, (evil.repeat(100)).slice(0, 500)); assert.doesNotMatch(doc.name, /[<>"=/]/); assert.ok(doc.layers.every(L => typeof L.name === 'string' && L.name.length <= 24));
  const shape = JSON.stringify({ ...doc, name: '', desc: '', layers: doc.layers.map(L => ({ ...L, name: '' })) });
  assert.doesNotMatch(shape, /<|>|onerror|onload|onmouseover|javascript:|expression\(|url\(/i, 'nothing but numbers, colours and flags survives');
  assert.equal(doc.layers[0].strokes.length, 1, 'strokes with unusable colours or points are dropped, not repaired into something else');
  assert.ok(doc.w <= 4096 && doc.h <= 4096 && doc.frames <= 12 && doc.fps >= 1, 'numbers are clamped: ' + [doc.w, doc.h, doc.frames, doc.fps]);
  assert.match(doc.bg, /^#[0-9a-f]{6}$/i); assert.ok(doc.name.length <= 40 && doc.desc.length <= 500);
  for (const L of doc.layers) for (const s of L.strokes){ assert.match(s.color, /^#[0-9a-f]{6}$/i); assert.ok(Number.isFinite(s.size)); assert.ok(s.pts.every(p => p.every(Number.isFinite))); }
  // and what it exports is a drawing the strict reader accepts: only shapes, no script, no outside references
  const svg = exportOf(doc), checked = sanitizeSVG(svg);
  assert.equal(checked.ok, true, checked.reason); assert.equal(checked.svg, svg); assert.doesNotMatch(svg, /script|onload|onerror|href="(?!#)|javascript:|<foreignObject|<image|<style|<!|&/i);
  // rubbish is refused with a plain message, or becomes an empty but valid drawing
  for (const junk of [null, 42, 'x', [], {}, { app: 'other' }, { app: 'chainpainter', layers: 'x' }]){
    let out = null; try { out = cleanProject(junk); } catch (e){ assert.equal(e.message, 'Not a ChainPainter project'); continue; }
    assert.ok(Array.isArray(out.layers) && out.layers.length >= 1, 'anything accepted is a complete, usable document');
  }
});

test('the mint module asks a wallet only for what minting needs: no signatures, approvals or payments', () => {
  const src = read('src/mint/mint.js');
  const methods = [...new Set([...src.matchAll(/(?:rpc\(|method: )'((?:eth|wallet|personal|net|web3)_[A-Za-z0-9]+)'/g)].map(m => m[1]))].sort();
  assert.deepEqual(methods, ['eth_accounts', 'eth_call', 'eth_chainId', 'eth_estimateGas', 'eth_gasPrice', 'eth_getBalance', 'eth_getCode', 'eth_getTransactionReceipt', 'eth_requestAccounts', 'eth_sendTransaction',
    'wallet_addEthereumChain', 'wallet_revokePermissions', 'wallet_switchEthereumChain']);
  assert.doesNotMatch(src, /eth_sign|personal_sign|signTypedData|wallet_requestPermissions|wallet_watchAsset|eth_decrypt|getEncryptionPublicKey/, 'no signature or permission requests');
  assert.doesNotMatch(src, /095ea7b3|a22cb465|d505accf|39509351/i, 'no approve, setApprovalForAll, permit or increaseAllowance calls');
  const sends = [...src.matchAll(/rpc\('eth_sendTransaction',[^\n]*/g)].map(m => m[0]);
  assert.equal(sends.length, 1, 'one place sends transactions'); assert.match(sends[0], /value: '0x0'/, 'and it never attaches a payment'); assert.match(sends[0], /from: account, to, data/);
  assert.doesNotMatch(src, /private[_ ]?key|mnemonic|seed phrase/i, 'never handles keys');
});

test('contract addresses and networks are pinned; the server and the editor agree', async () => {
  const src = read('src/mint/mint.js');
  const pin = { FACTORY: '0x2ff8828a9150401225bB217CAA8b9b5e666a1c97', SERIES_FACTORY: '0x83222f791cA243FEb0c1Fef93a8732eCe3001b4b', CHUNK_STORE: '0x1Ca63a4ADEeF5e722ADA25b892BA40E3b2bcB905', RENDERER: '0xBfa4181cd005b2CA64f8F124456c9fb6111a3A27' };
  for (const [name, addr] of Object.entries(pin)) assert.ok(src.includes(`const ${name} = '${addr}'`), name + ' changed: confirm against the ABX documentation before updating this test');
  const { CHAINS, checksum } = await import('../../api/_lib/chain.js');
  for (const addr of Object.values(pin)) assert.equal(checksum(addr), addr, 'a valid EIP-55 checksum, so a mistyped character is caught');
  assert.equal(checksum('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'), '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', 'the checksum routine matches the reference vector from the EIP');
  const editor = Object.fromEntries([...src.matchAll(/id: (\d+),\s+name: '([^']+)',\s+explorer: '(https:\/\/[^']+)'[^\n]*?(testnet: true)?\s*\},?\n/g)].map(m => [m[1], { name: m[2], explorer: m[3], testnet: !!m[4] }]));
  assert.deepEqual(Object.keys(editor).sort((a, b) => a - b), ['1', '8453', '42161', '84532', '11155111']);
  assert.deepEqual(Object.keys(CHAINS).sort((a, b) => a - b), Object.keys(editor).sort((a, b) => a - b), 'the gallery accepts exactly the networks the editor mints on');
  for (const [id, c] of Object.entries(editor)){ assert.equal(CHAINS[id].name, c.name); assert.equal(!!CHAINS[id].testnet, c.testnet); assert.equal(CHAINS[id].explorer, c.explorer); }
});

test('deploy configuration: security headers, nothing private published, no secrets in the repository', () => {
  const v = JSON.parse(read('vercel.json')), find = source => Object.fromEntries((v.headers.find(h => h.source === source) || { headers: [] }).headers.map(h => [h.key, h.value]));
  const all = find('/(.*)'), editor = find('/'), gallery = find('/gallery');
  assert.equal(all['X-Content-Type-Options'], 'nosniff'); assert.equal(all['X-Frame-Options'], 'SAMEORIGIN'); assert.equal(all['Referrer-Policy'], 'strict-origin-when-cross-origin'); assert.match(all['Permissions-Policy'], /camera=\(\), microphone=\(\), geolocation=\(\)/);
  for (const d of ["object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'"]) assert.ok(editor['Content-Security-Policy'].includes(d), 'editor: ' + d);
  for (const d of ["default-src 'none'", "script-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'none'"]) assert.ok(gallery['Content-Security-Policy'].includes(d), 'gallery: ' + d);
  assert.doesNotMatch(gallery['Content-Security-Policy'], /unsafe-inline|unsafe-eval|\*/, 'the gallery runs no inline or outside script');
  assert.deepEqual(read('.vercelignore').trim().split('\n').sort(), ['.build', 'scripts', 'tests']);
  // no dependencies to audit: nothing is installed at build time or loaded at run time from a package
  const pkg = JSON.parse(read('package.json')); assert.equal(pkg.dependencies, undefined); assert.equal(pkg.devDependencies, undefined);
  // the only outside resources the pages load: the font stylesheet. Scripts are all first-party.
  for (const f of ['index.html', 'gallery/index.html']){
    const html = read(f), outside = [...html.matchAll(/<(?:script|link|img|iframe)[^>]+(?:src|href)="(https?:\/\/[^"]+)"/g)].map(m => new URL(m[1]).host).filter(h => h !== 'www.chainpainter.app');
    assert.deepEqual([...new Set(outside)], ['fonts.googleapis.com'], f); assert.doesNotMatch(html, /<script[^>]+src="https?:/);
  }
  // nothing that looks like a credential is committed
  const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').filter(f => !/\.(png|svg)$/.test(f) && f !== 'tests/unit/security.test.mjs');
  const secret = /-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}|xox[abp]-[A-Za-z0-9-]{20,}|(?:KV_REST_API_TOKEN|UPSTASH_REDIS_REST_TOKEN|GALLERY_ADMIN_TOKEN|CRON_SECRET)\s*[=:]\s*['"]?[A-Za-z0-9_\-]{20,}/;
  for (const f of files) assert.doesNotMatch(read(f), secret, f);
  assert.ok(!files.some(f => /(^|\/)\.env/.test(f)), 'no .env file is tracked');
});
