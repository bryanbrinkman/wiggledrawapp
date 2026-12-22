// ---------- on-chain size tiers ----------
// The SVG's byte size decides how it is minted (see the mint module):
//   green  up to 4 KB   one transaction, the SVG goes inline in the mint
//   yellow up to 48 KB  two transactions: store the SVG in the ABX chunk store, then mint
//   red    up to 96 KB  several store transactions, then mint; costs the most, so the price is shown
// Drawing is blocked at 96 KB: past that, some providers can no longer read the token back.
const TIER_SINGLE = 4096, BUDGET = 48 * 1024, HARD_LIMIT = 96 * 1024, CHUNK_BYTES = 22000;
const utf8 = str => new TextEncoder().encode(str);
function b64(str){ let bin = ''; utf8(str).forEach(b => bin += String.fromCharCode(b)); return btoa(bin); }
function tokenName(){ return ($('tokName').value.trim() || S.name || 'untitled').slice(0, 80); }
function fmtKB(n){ return (n / 1024).toFixed(1) + ' KB'; }
const budgetBytes = svg => utf8(svg || toSVG()).length;
const LIMIT = () => HARD_LIMIT;
const tierOf = n => n <= TIER_SINGLE ? 0 : n <= BUDGET ? 1 : 2;
// Transactions and a rough gas figure for minting n bytes (inline ≈ 720 gas/byte; chunk store ≈ 240 gas/byte plus fixed costs).
function mintPlan(n){
  if (n <= TIER_SINGLE) return { tx: 1, gas: 150000 + n * 720 };
  const chunks = Math.ceil(n / CHUNK_BYTES);
  if (n <= BUDGET) return { tx: 2, gas: 21000 + chunks * 40000 + n * 240 + 60000 + 330000 };
  const batches = Math.ceil(chunks / 2);
  return { tx: batches + 2, gas: batches * 21000 + chunks * 40000 + n * 240 + 120000 + 330000 };
}
// Current gas price for the selected network, asked through the mint module (wallet if connected, else a public endpoint). Cached for a minute.
let gasQuote = null;
async function refreshGasQuote(){
  const ask = window.ChainPainter && window.ChainPainter.gasPrice; if (!ask) return null;
  if (gasQuote && gasQuote.chain === S.abxChain && Date.now() - gasQuote.at < 60000) return gasQuote;
  try { const q = await ask(); if (q && q.wei != null){ gasQuote = { ...q, at: Date.now(), chain: S.abxChain }; return gasQuote; } } catch {}
  return null;
}
const freshQuote = () => gasQuote && gasQuote.chain === S.abxChain && Date.now() - gasQuote.at < 300000 ? gasQuote : null;
function priceText(gas, q){   // "≈ 0.012 ETH at 0.8 gwei" or, with no price available, the gas figure
  if (!q) return 'about ' + (gas / 1e6).toFixed(1) + 'M gas';
  const eth = Number(BigInt(Math.round(gas)) * q.wei) / 1e18, gwei = Number(q.wei) / 1e9;
  return '≈ ' + eth.toLocaleString(undefined, { maximumSignificantDigits: 2 }) + ' ' + q.sym + (q.testnet ? ' (testnet, free)' : '') + ' at ' + gwei.toLocaleString(undefined, { maximumSignificantDigits: 2 }) + ' gwei';
}
let lastTier = 0, budgetSeq = 0;
function updateBudget(svg){
  const n = budgetBytes(svg), tier = tierOf(n), plan = mintPlan(n), el = $('budget'), seq = ++budgetSeq;
  el.dataset.tier = String(tier); el.dataset.over = tier === 2 ? '1' : '0'; $('status').dataset.over = el.dataset.over; cv.classList.toggle('over', n > LIMIT());
  el.querySelector('b').style.setProperty('--p', Math.min(100, n / BUDGET * 100) + '%');
  const paint = () => { $('budgetOut').textContent = fmtKB(n) + (tier === 2 ? ' · over 48 KB · ' + plan.tx + ' txns to mint · ' + priceText(plan.gas, freshQuote()) : ' / 48 KB · ' + plan.tx + (plan.tx === 1 ? ' txn' : ' txns') + ' to mint'); };
  paint();
  el.title = ['Green: up to 4 KB mints in one transaction.', 'Yellow: 4 to 48 KB mints in two transactions (store the image, then mint).', 'Red: over 48 KB needs several store transactions and costs the most. Drawing stops at 96 KB.'][tier];
  const entered = tier === 2 && lastTier !== 2; lastTier = tier;
  if (tier === 2) refreshGasQuote().then(q => {
    if (seq === budgetSeq) paint();
    if (entered) toast('Over 48 KB: minting this takes ' + plan.tx + ' transactions, ' + priceText(plan.gas, q) + (q ? '' : '. Connect a wallet to see the price') + '. Fit to 48 KB brings it back to two.');
  });
}
function renderFitBtn(){ $('fit').textContent = fitBackup ? 'Undo fit' : 'Fit to 48 KB'; $('fit').style.display = fitBackup ? 'inline-block' : ''; }
function snapshot(){ return JSON.stringify({ frames: S.frames, layers: S.layers.map(L => L.strokes) }); }
function restoreSnapshot(json){
  const o = JSON.parse(json); S.frames = o.frames; S.layers.forEach((L, i) => { L.strokes = o.layers[i] || L.strokes; });
  $('frames').value = S.frames; $('framesOut').value = S.frames;
}
// Re-simplify freehand strokes with a growing tolerance, then drop to 2 frames, until the token URI fits.
async function fitToBudget(){
  if (fitBackup){ fitting = true; restoreSnapshot(fitBackup); fitBackup = null; fitting = false; invalidate(); draw(); toast('Fit undone'); return; }
  const before = budgetBytes();
  if (before <= BUDGET){ toast('Already under 48 KB'); return; }
  if (!(await ask('Simplify strokes until the SVG is under 48 KB? You can undo this until you draw again.'))) return;
  const backup = snapshot();
  const strokes = S.layers.flatMap(L => L.strokes.filter(st => !st.closed || st.fill));
  // Gentle simplification first, then one frame at a time, then heavier simplification as a last resort.
  const steps = [2, 3, 4, 6, 'frame', 'frame', 'frame', 8, 12];
  let n = before;
  for (const step of steps){
    if (step === 'frame'){ if (S.frames <= 2) continue; S.frames--; $('frames').value = S.frames; $('framesOut').value = S.frames; }
    else strokes.forEach(st => {
      if (st.fill){ st.pts = simplifyClosed(st.pts, step); if (st.holes) st.holes = st.holes.map(h => simplifyClosed(h, step)).filter(h => h.length >= 3); }
      else st.pts = simplify(st.pts, step);
    });
    n = budgetBytes(); if (n <= BUDGET) break;
  }
  fitting = true; fitBackup = backup; invalidate(); fitting = false; renderFitBtn(); draw();
  toast(n <= BUDGET ? 'Fits: ' + fmtKB(before) + ' → ' + fmtKB(n) : 'Still ' + fmtKB(n) + ' after simplifying — remove some strokes or layers');
}
$('fit').addEventListener('click', fitToBudget);
const abxDesc = () => $('tokDesc').value.trim() || 'Drawn with ChainPainter';
// Rasterise frame 0 of the exported SVG at 2× for a still image (posts, previews).
async function downloadPNG(){
  if (!totalStrokes()){ toast('Draw something first'); return; }
  const svg = toSVG(), img = new Image();
  img.src = 'data:image/svg+xml;base64,' + b64(svg);
  try { await img.decode(); } catch { toast('Could not render a PNG in this browser'); return; }
  const c = document.createElement('canvas'), k = Math.max(1, Math.min(4, Math.round(2048 / Math.max(S.w, S.h))));
  c.width = S.w * k; c.height = S.h * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  c.toBlob(blob => {
    if (!blob){ toast('Could not render a PNG in this browser'); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (S.name || 'chainpainter') + '.png'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast('PNG saved (' + c.width + '×' + c.height + ')');
  }, 'image/png');
}
$('dlPng').addEventListener('click', downloadPNG);
$('dlGif').addEventListener('click', downloadGIF);
