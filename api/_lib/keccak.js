// Keccak-256 (the Ethereum hash): FIPS-202 permutation with the original 0x01 padding. Used on the server for
// event topics, ENS name hashes and address checksums. Bytes in, bytes out.
const RC = [0x1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n, 0x8000000000008009n, 0x8an, 0x88n, 0x80008009n, 0x8000000an,
  0x8000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x80000001n, 0x8000000080008008n];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const M64 = (1n << 64n) - 1n, rotl = (x, n) => n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M64;
function permute(s){
  for (let r = 0; r < 24; r++){
    const C = [0, 1, 2, 3, 4].map(x => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
    for (let x = 0; x < 5; x++){ const d = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) s[x + y] ^= d; }
    const B = new Array(25);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x + 5 * y]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) s[x + 5 * y] = B[x + 5 * y] ^ ((~B[(x + 1) % 5 + 5 * y]) & M64 & B[(x + 2) % 5 + 5 * y]);
    s[0] ^= RC[r];
  }
}
export function keccak256(bytes){
  const rate = 136, s = new Array(25).fill(0n), padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
  padded.set(bytes); padded[bytes.length] ^= 0x01; padded[padded.length - 1] ^= 0x80;
  for (let off = 0; off < padded.length; off += rate){
    for (let i = 0; i < rate / 8; i++){ let v = 0n; for (let b = 7; b >= 0; b--) v = (v << 8n) | BigInt(padded[off + i * 8 + b]); s[i] ^= v; }
    permute(s);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++){ let v = s[i]; for (let b = 0; b < 8; b++){ out[i * 8 + b] = Number(v & 0xffn); v >>= 8n; } }
  return out;
}
export const hexOfBytes = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
export const keccakHex = input => '0x' + hexOfBytes(keccak256(typeof input === 'string' ? new TextEncoder().encode(input) : input));
// ENS name hash: names are hashed label by label from the right.
export function namehash(name){
  let node = new Uint8Array(32);
  if (name) for (const label of name.split('.').reverse()){ const both = new Uint8Array(64); both.set(node); both.set(keccak256(new TextEncoder().encode(label)), 32); node = keccak256(both); }
  return '0x' + hexOfBytes(node);
}
