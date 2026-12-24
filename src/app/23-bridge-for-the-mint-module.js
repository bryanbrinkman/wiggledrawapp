// ---------- bridge for the mint module (the last script block) ----------
const changeHooks = [];
window.ChainPainter = {
  svg: () => toSVG(), name: () => tokenName(), desc: () => abxDesc(), chain: () => S.abxChain,
  strokes: () => totalStrokes(), bytes: () => budgetBytes(), onChange: fn => { changeHooks.push(fn); },
  size: () => ({ w: S.w, h: S.h }), project: () => projectJSON(),
  limits: { inline: TIER_SINGLE, single: BUDGET, hard: HARD_LIMIT, chunk: CHUNK_BYTES },
  gasPrice: null,   // set by the mint module: async () => ({ wei, sym, testnet }) or null
  refreshBudget: () => updateBudget(),
};
// Internals for the automated tests and for debugging in the console. Nothing in the app reads this.
window.__cp = { S, hist, get frame(){ return dispFrame(); }, draw, toSVG, undo: () => undoDoc(), redo: () => redoDoc(), change: () => { invalidate(); draw(); }, bitmaps, shareURL: () => shareURL(), sel: () => [...selNow()], selBox: () => selBox(), handles: () => selHandles(selBox()),
  seek: f => { if (S.anim && !S.playing) S.cur = Math.max(0, Math.min(S.frames - 1, f)); seekFrame(f); draw(); }, tick: t => { frame = t; draw(); }, LOOK, TL, ONION, setPlaying, restyle: patch => lookChange(patch), setSel: list => setSelection(list) };
