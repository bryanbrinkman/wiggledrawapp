// ---------- export preview ----------
// Shows the file that would be downloaded or minted, as the browser renders it from the SVG itself (not the editor's
// canvas), with its size against the on-chain limits, what minting it would take, and an optional optimised version
// to compare side by side. Nothing changes in the drawing unless "Use the optimised version" is pressed, and that
// is one undo step.
const NET_NAME = { ethereum: 'Ethereum', base: 'Base', arbitrum: 'Arbitrum One', sepolia: 'Sepolia (testnet)', 'base-sepolia': 'Base Sepolia (testnet)' };
const XP_LEVELS = [['none', 'None: keep every point'], ['2', 'Light'], ['4', 'Medium'], ['8', 'Strong'], ['fit48', 'Fit to 48 KB (two transactions)'], ['fit4', 'Fit to 4 KB (one transaction)']];
function mk(tag, attrs, ...kids){
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})){ if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids) if (kid != null) n.append(kid);
  return n;
}
const svgOfDoc = d => buildSVG(d, (st, L) => framePaths(st, st.j, layerAmp(L, d), d.seed, d.frames));
// A candidate at the chosen level. Returns { doc, svg, bytes }; doc === S when nothing would change.
function exportCandidate(level){
  let doc = S;
  if (level === 'fit48' || level === 'fit4') doc = optimizeDoc(S, level === 'fit4' ? TIER_SINGLE : BUDGET, sizeOfDoc).doc;
  else if (level !== 'none') doc = thinDoc(S, Number(level));
  const svg = doc === S ? toSVG() : svgOfDoc(doc), bytes = utf8(svg).length;
  return bytes >= budgetBytes() && doc !== S ? { doc: S, svg: toSVG(), bytes: budgetBytes() } : { doc, svg, bytes };
}
function exportFacts(bytes, quote){
  const plan = mintPlan(bytes), tier = tierOf(bytes), over = bytes > HARD_LIMIT;
  return {
    tier, over, plan,
    size: bytes.toLocaleString() + ' bytes (' + fmtKB(bytes) + ')',
    how: over ? 'Too large to mint' : ['One transaction: the image goes inline in the mint', 'Two transactions: store the image, then mint', plan.tx + ' transactions: ' + (plan.tx - 1) + ' to store the image, then mint'][tier],
    cost: over ? 'n/a' : priceText(plan.gas, quote) + (quote ? ' · about ' + (plan.gas / 1e6).toFixed(1) + 'M gas' : ''),
  };
}
function exportWarnings(bytes){
  const out = [], hidden = S.layers.filter(L => !L.visible && L.strokes.length).length, n = totalStrokes();
  if (!n) out.push(['bad', 'Nothing is drawn yet. The export would be an empty canvas.']);
  if (bytes > HARD_LIMIT) out.push(['bad', 'Over 96 KB. This cannot be minted; some providers could not read the token back. Optimise below or remove strokes.']);
  else if (bytes > BUDGET) out.push(['bad', 'Over 48 KB. Minting needs several storage transactions and costs the most. Optimising to 48 KB brings it back to two.']);
  else if (bytes > TIER_SINGLE) out.push(['warn', 'Between 4 and 48 KB. Mints in two transactions through the ABX chunk store, at about a third of the gas per byte of inline storage.']);
  else if (n) out.push(['ok', 'Under 4 KB. Mints in a single transaction.']);
  if (hidden) out.push(['warn', hidden + (hidden === 1 ? ' hidden layer is' : ' hidden layers are') + ' left out of the export. Show ' + (hidden === 1 ? 'it' : 'them') + ' to include ' + (hidden === 1 ? 'it' : 'them') + '.']);
  if (isAnimated(S) && !S.anim && S.frames > 4) out.push(['warn', S.frames + ' wobble frames: every wobbling stroke is stored ' + S.frames + ' times. Fewer frames (Wiggle panel) is the cheapest way to save space.']);
  if (!isAnimated(S) && n) out.push(['ok', 'This piece is still: no wobble, glitch or drawn frames, so the SVG has no animation.']);
  out.push(['ok', 'The wobble is fixed by the project seed (' + S.seed + '), so every export of this drawing is identical, byte for byte.']);
  return out;
}
function showExportCheck(){
  openSheet('Export preview', body => {
    const base = { svg: toSVG(), bytes: budgetBytes() };
    let cand = { doc: S, svg: base.svg, bytes: base.bytes }, quote = freshQuote();
    const imgA = mk('img', { alt: 'The export as it will be rendered', id: 'xpImgA' }), imgB = mk('img', { alt: 'The optimised export', id: 'xpImgB' });
    const capA = mk('figcaption'), capB = mk('figcaption');
    const figB = mk('figure', { id: 'xpFigB' }, mk('div', { class: 'frame' }, imgB), capB);
    const view = mk('div', { class: 'xp single', id: 'xp' }, mk('figure', {}, mk('div', { class: 'frame' }, imgA), capA), figB);
    const meter = mk('div', { class: 'xmeter', id: 'xpMeter', role: 'img' }, mk('i'), mk('s', { style: 'left:' + (TIER_SINGLE / HARD_LIMIT * 100) + '%' }), mk('s', { style: 'left:50%' }));
    const facts = mk('dl', { class: 'xfacts', id: 'xpFacts' }), warns = mk('ul', { class: 'xwarn', id: 'xpWarn' });
    const level = mk('select', { id: 'xpLevel', 'aria-label': 'Optimisation level' }, ...XP_LEVELS.map(([v, t]) => mk('option', { value: v, text: t })));
    const note = mk('span', { class: 'dim', id: 'xpNote' });
    const apply = mk('button', { id: 'xpApply', class: 'primary', text: 'Use the optimised version', onclick: () => {
      if (cand.doc === S) return;
      S.layers = cand.doc.layers; S.frames = cand.doc.frames; S.cur = Math.min(S.cur, S.frames - 1);
      syncControls(false); invalidate(); draw(); toast('Optimised: ' + fmtKB(base.bytes) + ' → ' + fmtKB(cand.bytes) + '. Undo brings the original back');
      showExportCheck();
    } });
    const src = svg => 'data:image/svg+xml;base64,' + b64(svg);
    const paint = () => {
      const optimised = cand.doc !== S, f = exportFacts(cand.bytes, quote), saved = base.bytes - cand.bytes;
      view.classList.toggle('single', !optimised); figB.hidden = !optimised; apply.hidden = !optimised;
      capA.replaceChildren(mk('b', { text: optimised ? 'Original' : 'Exported SVG' }), mk('span', { text: fmtKB(base.bytes) + ' · ' + S.w + '×' + S.h + (isAnimated(S) ? ' · animated' : ' · still') }));
      if (optimised){ imgB.src = src(cand.svg); capB.replaceChildren(mk('b', { text: 'Optimised' }), mk('span', { text: fmtKB(cand.bytes) + ' · ' + Math.round(saved / base.bytes * 100) + '% smaller' })); }
      meter.dataset.tier = String(f.tier); meter.firstChild.style.width = Math.min(100, cand.bytes / HARD_LIMIT * 100) + '%';
      meter.setAttribute('aria-label', fmtKB(cand.bytes) + ' of the 96 KB maximum. Marks at 4 KB and 48 KB');
      const rows = [['Size', f.size + (optimised ? ' after optimising, from ' + fmtKB(base.bytes) : '')], ['Limits', '4 KB one transaction · 48 KB two transactions · 96 KB maximum'], ['Minting', f.how],
        ['Estimated cost', f.cost + ' on ' + (NET_NAME[S.abxChain] || S.abxChain) + (quote ? '' : ' · connect a wallet in Mint to see a price')], ['Format', 'SVG ' + (isAnimated(S) ? 'with ' + (S.anim ? S.frames + ' drawn frames' : S.frames + ' wobble frames') + ' at ' + S.fps + ' fps' : 'without animation') + ' · no scripts, no external files']];
      facts.replaceChildren(...rows.flatMap(([k, v]) => [mk('dt', { text: k }), mk('dd', { text: v })]));
      warns.replaceChildren(...exportWarnings(cand.bytes).map(([cls, t]) => mk('li', { class: 'x-' + cls, text: t })));
      note.textContent = level.value === 'none' ? 'Simplifies freehand lines and fills. Shapes stay exact.' : optimised ? (cand.doc.frames !== S.frames ? 'Also drops to ' + cand.doc.frames + ' wobble frames. ' : '') + 'Compare the two before using it.' : 'Nothing to gain at this level: the drawing is already this simple.';
    };
    level.addEventListener('change', () => { cand = exportCandidate(level.value); paint(); });
    imgA.src = src(base.svg);
    body.append(view, meter, facts, warns,
      mk('div', { class: 'xopt' }, mk('label', { for: 'xpLevel', text: 'Optimise' }), level, note),
      mk('div', { class: 'xacts' }, apply,
        mk('button', { id: 'xpDownload', text: 'Download SVG', onclick: () => { if (!totalStrokes()){ toast('Draw something first'); return; } saveFile((S.name || 'chainpainter') + '.svg', base.svg, 'SVG saved'); } }),
        mk('button', { id: 'xpMint', text: 'Go to Mint', onclick: () => { if (sheetClose) sheetClose(); openSection('mint'); } })));
    paint();
    refreshGasQuote().then(q => { if (q && body.isConnected){ quote = q; paint(); } });
  }, { wide: true });
}
$('exportCheck').addEventListener('click', showExportCheck);
