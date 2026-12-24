// GIF89a encoder: median-cut palette (256 colours), LZW, loops forever. Pure: takes RGBA frames, returns bytes.
export function medianCut(samples, maxColors){
  // samples: flat [r,g,b,...]; returns array of [r,g,b]
  let boxes = [Array.from({ length: samples.length / 3 }, (_, i) => i)];
  const range = box => { let lo = [255, 255, 255], hi = [0, 0, 0]; for (const i of box) for (let c = 0; c < 3; c++){ const v = samples[i * 3 + c]; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]; };
  while (boxes.length < maxColors){
    let bi = -1, best = 0, bc = 0;
    boxes.forEach((box, i) => { if (box.length < 2) return; const r = range(box); const m = Math.max(...r); if (m > best){ best = m; bi = i; bc = r.indexOf(m); } });
    if (bi < 0 || best === 0) break;
    const box = boxes[bi]; box.sort((a, b) => samples[a * 3 + bc] - samples[b * 3 + bc]);
    const mid = box.length >> 1; boxes.splice(bi, 1, box.slice(0, mid), box.slice(mid));
  }
  return boxes.map(box => { let r = 0, g = 0, b = 0; for (const i of box){ r += samples[i * 3]; g += samples[i * 3 + 1]; b += samples[i * 3 + 2]; } const n = box.length || 1; return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]; });
}
export function lzwEncode(indices, minCodeSize, push){
  const clear = 1 << minCodeSize, eoi = clear + 1;
  let codeSize = minCodeSize + 1, next = eoi + 1, dict = new Map();
  let acc = 0, nbits = 0, chunk = [];
  const emit = code => { acc |= code << nbits; nbits += codeSize; while (nbits >= 8){ chunk.push(acc & 255); acc >>>= 8; nbits -= 8; if (chunk.length === 255){ push(255); for (const b of chunk) push(b); chunk = []; } } };
  emit(clear);
  let prev = indices[0];
  for (let i = 1; i < indices.length; i++){
    const px = indices[i], key = (prev << 8) | px, hit = dict.get(key);
    if (hit !== undefined){ prev = hit; continue; }
    emit(prev);
    if (next < 4096){ dict.set(key, next++); if (next - 1 === (1 << codeSize) && codeSize < 12) codeSize++; }
    else { emit(clear); dict = new Map(); next = eoi + 1; codeSize = minCodeSize + 1; }
    prev = px;
  }
  emit(prev); emit(eoi);
  if (nbits > 0) chunk.push(acc & 255);
  if (chunk.length){ push(chunk.length); for (const b of chunk) push(b); }
  push(0);
}
// frames: [{ data: Uint8ClampedArray (RGBA), width, height }], all the same size. fps sets the frame delay.
// ticks: how many 1/fps steps each frame stays up (default 1 each). once: play through a single time.
export function encodeGIF(frames, fps, { ticks = null, once = false } = {}){
  const F = frames.length, W = frames[0].width, H = frames[0].height;
  const samples = []; const step = Math.max(1, Math.floor((W * H * F) / 40000));
  for (const fr of frames) for (let i = 0; i < fr.data.length; i += 4 * step){ samples.push(fr.data[i], fr.data[i + 1], fr.data[i + 2]); }
  const pal = medianCut(samples, 256); while (pal.length < 256) pal.push([0, 0, 0]);
  const nearest = new Map();
  const idx = (r, g, b) => { const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2); let v = nearest.get(key); if (v !== undefined) return v; let best = 0, bd = Infinity; for (let i = 0; i < pal.length; i++){ const d = (pal[i][0] - r) ** 2 + (pal[i][1] - g) ** 2 + (pal[i][2] - b) ** 2; if (d < bd){ bd = d; best = i; } } nearest.set(key, best); return best; };
  const out = []; const push = b => out.push(b); const u16 = v => { push(v & 255); push((v >> 8) & 255); };
  for (const c of 'GIF89a') push(c.charCodeAt(0));
  u16(W); u16(H); push(0xF7); push(0); push(0);
  for (const c of pal){ push(c[0]); push(c[1]); push(c[2]); }
  if (F > 1 && !once){ push(0x21); push(0xFF); push(11); for (const c of 'NETSCAPE2.0') push(c.charCodeAt(0)); push(3); push(1); u16(0); push(0); }
  frames.forEach((fr, fi) => {
    const delay = Math.max(2, Math.round(100 * (ticks ? ticks[fi] : 1) / fps));
    const n = W * H, ind = new Uint8Array(n), d = fr.data;
    for (let i = 0; i < n; i++) ind[i] = idx(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    push(0x21); push(0xF9); push(4); push(0x04); u16(F > 1 ? delay : 0); push(0); push(0);
    push(0x2C); u16(0); u16(0); u16(W); u16(H); push(0);
    push(8); lzwEncode(ind, 8, push);
  });
  push(0x3B);
  return Uint8Array.from(out);
}
