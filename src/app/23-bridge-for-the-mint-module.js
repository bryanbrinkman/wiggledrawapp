// ---------- bridge for the mint module (the last script block) ----------
const changeHooks = [];
window.ChainPainter = {
  svg: () => toSVG(), name: () => tokenName(), desc: () => abxDesc(), chain: () => S.abxChain,
  strokes: () => totalStrokes(), bytes: () => budgetBytes(), onChange: fn => { changeHooks.push(fn); },
  limits: { inline: TIER_SINGLE, single: BUDGET, hard: HARD_LIMIT, chunk: CHUNK_BYTES },
  gasPrice: null,   // set by the mint module: async () => ({ wei, sym, testnet }) or null
  refreshBudget: () => updateBudget(),
};
