// Artworks minted with ChainPainter before the gallery existed, so no mint session was ever opened for them.
// They were found by reading every contract the ABX factories created and running each token through the same
// verifier the gallery uses (see README, "Earlier mints"). Nothing here is trusted: before one is listed the server
// re-reads its transaction and its on-chain image and applies every check a new mint gets. This list only says where
// to look. To add one, give its chain, contract, token number and mint transaction.
export const PAST_MINTS = [
  { chainId: 1,        contract: '0xff75c6d3d76fea5fa19f9a14422a87ee88717b5f', tokenId: '0', tx: '0x3e10ea295d193aaaf21bc0c47151702a7f1838e247c9819c2f379f7d92cc2873' },
  { chainId: 11155111, contract: '0x947de9873a5e55c76bb94169057aa232c4d63d82', tokenId: '0', tx: '0xcbeb970dea827348d1bf67c2f5c1762da9a7a654403d96b551245f9534907341' },
];
