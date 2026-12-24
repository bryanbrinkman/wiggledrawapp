# ChainPainter

A browser paint app that draws **SVG that wobbles**, and mints it fully on-chain. Every stroke is jittered across a few frames and exported as a self-contained, SMIL-animated SVG with no JavaScript in it. Minted pieces appear in a public [gallery](https://www.chainpainter.app/gallery).

Live at <https://www.chainpainter.app/>.

## Features

**Drawing**
- Pencil, line, rectangle, ellipse, eraser and fill bucket. Fills become wobbling vector polygons under the strokes.
- **Symmetry brush**: mirror (vertical, horizontal), four-way, diagonal, radial (2 to 16 arms) and kaleidoscope, with a movable centre and on-canvas guides. Works with every drawing tool.
- **Select tool**: click, marquee or lasso; move, scale, rotate, flip; group and ungroup; bring forward and send backward; copy, cut, paste and duplicate; move to another layer; snapping.
- Layers with hide, lock, reorder, rename, per-layer opacity, per-layer wiggle amount and a glitch effect.
- **Stroke styles**: 16 ways to draw a line (solid, dashed, dotted, tapered, calligraphy, sketch, double line, outline, wavy, zigzag, scalloped, beaded, ribbon, scribble, echo, glitch) in a small library with moving previews, favourites and your own presets. The chosen style goes on new strokes.
- **Motion** per stroke on top of the wiggle: pulse, flowing dashes, travelling wave, colour cycle, draw-on and breathe, each with strength, speed and a starting point. Every motion loops exactly.
- **Stroke inspector**: select strokes and change their colour, width, opacity, style, smoothing, ends and corners, wiggle and motion. The points you drew are never changed, so every setting can be changed back. Copy a look from one stroke to another, reset it, or apply it to the same element on every frame.
- **Frame-by-frame** mode with a **timeline**: a thumbnail for each frame, drag to reorder, select several with Shift or Ctrl/⌘, duplicate, copy, paste, insert and delete, a draggable playhead, and a menu on right-click or long press. A frame can be **held** for up to 12 frame times without storing its artwork again. Playback loops, goes back and forth (ping-pong), runs in reverse or plays once.
- **Onion skin** for the frames before and after, each with its own colour, count (1 to 3) and a shared opacity. It is only ever drawn in the editor.
- Palette with your own colours (the **+** swatch) and saved swatch setups.
- Stylus pressure with three curves, palm rejection and a pen-only mode.

**Working**
- One undo history for everything, with redo. Two-finger tap undoes, three-finger tap redoes.
- Autosave to the browser (IndexedDB), a project list, recovery after a crash or a closed tab, and JSON project files.
- A phone and tablet layout: the canvas fills the screen, tools sit in a bottom bar, and panels open from a tab strip.
- A searchable list of every shortcut and gesture: press `?` or the **?** button.

**Output**
- **Preview & check** shows exactly what will be exported: size against the 4, 48 and 96 KB tiers, transactions and estimated cost to mint, warnings, and optional size optimisation with a side-by-side compare.
- Download SVG, PNG (2048 px) or GIF. Copy the SVG. **Copy link** packs the whole project into a URL.
- **Mint onchain** with [ABX by Art Blocks](https://docs.abx.io/) from a browser wallet.
- **Gallery**: minted pieces are listed at `/gallery` after the server has checked the mint on-chain.

## Layout of the repository

| Path | What it is |
|---|---|
| `index.html` | The editor. One generated file, committed, served as is. Do not edit it by hand. |
| `src/index.html`, `src/styles.css` | The editor's markup and styles. |
| `src/lib/*.js` | Pure modules with no DOM: document model, paths, stroke styles and motion (`style.js`), frame timing (`timeline.js`), symmetry, selection geometry, history, storage, optimisation. Shared by the editor, the tests and the gallery server. |
| `src/app/NN-*.js` | Editor fragments, joined in file-name order into one scope. |
| `src/mint/mint.js` | The mint panel: wallet connection, ABX calls, gallery reporting. Ships its own keccak-256 and ABI encoder. |
| `scripts/build.mjs` | Builds `index.html` from `src/`. |
| `gallery/` | The gallery list page: `index.html`, `style.css`, `app.js`. |
| `api/gallery.js`, `api/page.js` | The two Vercel functions: the gallery API, and the artwork pages plus sitemap. |
| `api/_lib/` | Chain reading, the strict SVG reader, the datastore adapter and the gallery rules. |
| `scripts/dev-server.mjs` | A local server that routes like Vercel does. |
| `tests/` | Unit tests (Node) and browser tests (Playwright). |

There are no runtime or build dependencies. Node 20 or newer is enough to build. The tests also need Playwright with Chromium, and lint needs ESLint.

## Build, run, test

```sh
node scripts/build.mjs          # rebuild index.html after any change in src/
node scripts/build.mjs --check  # fail if index.html is stale
node scripts/dev-server.mjs     # editor at http://127.0.0.1:4173, gallery at /gallery, in-memory datastore
npm test                        # build check, then every test
npm run test:unit               # the tests that need no browser
npm run lint
```

Opening `index.html` straight from disk also works for drawing and exporting. The gallery and remix links need the server.

## Gallery

The gallery lists artworks that were minted through this site, and nothing else. It is not a place to submit work.

**How a piece gets in**

1. In the mint review the artist sees that the piece will be listed, and can untick it. A second box, off by default, allows remixing and publishes the editable project.
2. Before the first transaction the editor opens a session with the server: chain, contract, wallet and the SHA-256 of the SVG about to be minted.
3. The moment the wallet returns a transaction hash, the editor reports it in a request that survives the tab closing.
4. The server then reads the chain itself. It lists the piece only if all of this holds:
   - the transaction succeeded and has the required confirmations (2 by default);
   - its receipt holds the mint event: the session's contract minting a token to the session's wallet. The sender and recipient of the transaction are not compared, because a smart wallet's mint arrives from a bundler and is addressed to the ERC-4337 entry point;
   - `tokenURI` and the image inside it are data URIs, so the piece is fully on-chain;
   - the image is in exactly the ChainPainter export format (a strict allowlist reader rebuilds it);
   - its SHA-256 equals the hash given when the session opened.
5. The record key is chain id, contract and token id, so a token can be listed once.

Pending, failed or reverted transactions are never listed. Neither are tokens on other contracts, off-chain images, or anything a wallet submits without a session.

**If the browser goes away.** Sessions wait on the server for four days. A daily cron job and, at most once a minute, ordinary gallery visits settle them: by transaction hash when one was reported, otherwise by scanning the contract's mint events from the block where the session opened. The editor also retries unfinished reports on the next visit.

**Remix.** The artwork page shows **Remix** only if the artist allowed it and the server could re-export the shared project to the exact minted bytes. It opens as a new project and never replaces the visitor's work.

**What "verified" means, and does not.** The checks prove that the wallet minted that exact image on that contract, that it is fully on-chain, and that it matches a session opened from this site before the mint. They cannot prove cryptographically that the drawing was made here: someone could reproduce the export format and the API calls. The page wording says what was checked and no more.

**Earlier mints.** Artworks minted before the gallery existed never opened a session. They are brought in from a short list in `api/_lib/seed.js`, which names each one's chain, contract, token number and mint transaction. The list is not trusted. Before an entry is listed the server reads that transaction and requires it to have succeeded and to hold the mint event for that token, then reads the token's on-chain image and applies the same format check as a new mint. The artist is the wallet the token was minted to, and the date is the block's. Their page says the on-chain image matches the ChainPainter format, instead of naming a mint session, and they are never remixable, since nobody was asked. Each entry is settled once, listed or refused, so an artwork a moderator removes stays removed. The import runs with the daily reconcile and on the first visit after the datastore is connected.

The list was made by reading every contract the two ABX factories created and running every token through the gallery's own verifier. As of 22 December 2026 that covered Ethereum, Arbitrum One, Sepolia and Base Sepolia in full: 197 contracts, 2 ChainPainter artworks. Base mainnet is not covered, because no free endpoint would serve its event history. To add an artwork there, or anywhere, add its line to the list, or post `{ "action": "importPast", "entries": [{ "chainId", "contract", "tokenId", "tx" }] }` to `/api/gallery/admin`. An admin can also backfill one whole contract with `{ "action": "backfill", "chainId", "contract" }`.

Old transactions need an endpoint that keeps history. Many public ones prune it and answer "not found" for a transaction that exists, so a lookup asks each configured endpoint before believing that.

**Moderation.** Open `/gallery?admin` and paste the admin token. Hide, feature, remove, drop a preview picture or drop remix permission. None of it touches the token or its ownership.

**Rendering safety.** Titles and descriptions from token metadata are only ever placed as text. The image served is the rebuilt copy from the strict reader, sent as `image/svg+xml` with a sandboxing Content-Security-Policy and shown through `<img>`, where SVG cannot run script. Gallery pages allow no inline script and no outside script.

### Datastore and environment

The gallery needs a Redis database reachable over HTTPS: Upstash Redis, which is also what Vercel's Marketplace "Upstash for Redis" integration creates. The minting flow and the artworks themselves do not depend on it.

| Variable | Needed | Meaning |
|---|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | yes | Redis REST endpoint and token. `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are accepted too. The Vercel integration sets these. |
| `GALLERY_ADMIN_TOKEN` | for moderation | At least 16 characters. Sent as a Bearer token by the admin panel. |
| `CRON_SECRET` | recommended | At least 16 characters; a shorter one is never accepted. Vercel sends it with the daily reconcile call, so nobody else can trigger it. |
| `RPC_URL_1`, `RPC_URL_8453`, `RPC_URL_42161`, `RPC_URL_11155111`, `RPC_URL_84532` | recommended | Comma-separated HTTPS RPC URLs per chain id. Without them public endpoints are used, which are rate limited. |
| `GALLERY_TESTNETS` | optional | `0` keeps Sepolia and Base Sepolia mints out of the gallery. Default: listed, marked as testnet. |
| `GALLERY_CONFIRMATIONS` | optional | Confirmations required before listing. Default 2. |
| `GALLERY_ORIGINS` | optional | Extra origins allowed to post, comma-separated. The site's own origin always is. |
| `SITE_URL` | optional | Canonical origin for links and previews, for example `https://www.chainpainter.app`. |
| `GALLERY_DEV_MEMORY` | local only | `1` uses an in-memory store. The dev server sets it. |

Until the datastore variables exist, `/gallery` says the gallery is not open yet and minting works exactly as before, without the gallery lines in the review.

## Deploy to Vercel

The site is static files plus two functions. `vercel.json` holds the routes, the daily cron job and the security headers. There is no build step on Vercel: `index.html` is committed.

1. Import the repository at <https://vercel.com/new>. Leave **Framework Preset** as *Other* and the build command and output directory empty.
2. To open the gallery: in the project's **Storage** tab add **Upstash for Redis** and connect it to the project. Then add `GALLERY_ADMIN_TOKEN` and `CRON_SECRET` (and ideally the `RPC_URL_*` variables) under **Settings → Environment Variables**, and redeploy.
3. Every push to the production branch deploys.

`.vercelignore` keeps `tests/` and `scripts/` out of the deployment.

## Security notes

- **Wallet.** The mint panel asks a wallet for accounts, the chain, gas estimates, receipts and `eth_sendTransaction`. It never asks for a signature, a token approval or a permission beyond accounts, and every transaction carries value 0. A test pins this list.
- **Before signing.** The review shows the network and chain id, the full destination address with an explorer link, what the transaction does, the estimated fee and that there are no other costs.
- **Contracts.** The ABX factory, chunk store and renderer addresses are constants in `src/mint/mint.js`. A test pins them and checks each against its EIP-55 checksum. No contract of this project's own is deployed.
- **Untrusted input.** Project files, share links, remix sources and the clipboard all pass through one validator that rebuilds the document from numbers, colours and length-limited text. Text is only ever placed as text.
- **Headers.** `nosniff`, a referrer policy and a permissions policy everywhere. The editor forbids plugins, base tags, form posts and outside framing. The gallery pages run under a strict Content-Security-Policy. The editor's own scripts are inline and are not restricted, so that wallets can inject their provider.
- **API.** JSON only, same-origin posts, a 1.4 MB body cap, rate limits keyed on a hash of the caller's address, and an admin token compared in constant time.
- **Dependencies.** None are installed or bundled. The pages load one outside resource, the Google Fonts stylesheet.

## Analytics

The page loads Vercel Web Analytics (`/_vercel/insights/script.js`) on the deployed site only. Turn it on under the project's **Analytics** tab in the Vercel dashboard.

## Sharing

**Copy link** packs the entire project (layers, strokes, wiggle settings) into the URL fragment using deflate + base64url. Opening the link shows a clean viewer with the animation, **Download SVG**, **Copy link** and **Remix in ChainPainter**, which loads the drawing into the editor. Because the data lives after the `#`, it never reaches the server; the link is also a complete backup of the piece. A 24 KB drawing makes a link of roughly 3–8 KB.

## Minting onchain

The **Mint onchain** section mints straight from the page with ABX (Art Blocks) and a browser wallet (MetaMask, Rabby, Coinbase Wallet, Brave, or a wallet's in‑app browser; any injected EIP‑1193 provider, discovered via EIP‑6963). Pick **Mainnet** or **Sepolia test** at the top (Ethereum by default; the hidden network setting also knows Base and Arbitrum, and Base pairs with Base Sepolia), connect, then:

1. **Contract name → Create contract.** One transaction to ABX's canonical `SeriesImageFactory.deployDeterministic(params, salt)` deploys an empty Series contract (one contract, many artworks, room for 10,000; the cap can be lowered later with the `abx` tool, never raised). Defaults match the CLI: 5 % royalty with a 10 % cap, not burnable, plain ERC‑721, owner = payee = royalty receiver = your wallet; the symbol is derived from the name. Contracts you create are remembered in the browser per network and appear in a **Contract** dropdown; **Add a contract I deployed elsewhere** checks an address on‑chain (owner, name, symbol, size, minted count) and remembers it too.
2. **Artwork name → Mint artwork.** A review appears first with a thumbnail, what will be stored, the full address each transaction goes to, the network and chain id, an estimated fee and a line stating that no payment, approval or signature is requested (`eth_estimateGas` × `eth_gasPrice`); nothing is sent until **Confirm**. Changing the drawing or its details clears a pending review. Create contract has the same review step. Then one `multicall([setTokenField(id, image), setTokenField(id, name), …, mint(you)])` on the selected contract stores the SVG and metadata inline on‑chain and mints the next id to you, atomically. Only the contract owner can mint. The page reads the id back from the `Transfer` log and links the explorer and OpenSea. The artwork name is the project Title. **More options** holds the description, traits (stored as an OpenSea‑style `attributes` JSON array; plain numbers become numeric values) and an external link, each written as its own on‑chain field (`description`, `attributes`, `external_url`). Traits and link are remembered for the next mint.

**Size tiers.** Storing bytes directly in the contract costs roughly 700 gas per byte, and a single transaction may use at most 16,777,216 gas, so a large SVG cannot be stored inline in one transaction. The mint picks a path by the SVG's size, and the meter under the canvas shows the same three tiers:

| Meter | SVG size | Transactions to mint | How |
|---|---|---|---|
| green | up to 4 KB | 1 | the SVG goes inline in the mint |
| yellow | 4 to 48 KB | 2 | `AbxChunkStore.writeContent(bytes[], bool[])` stores the SVG as SSTORE2 data contracts (about 240 gas per byte, roughly a third of the inline cost), then the mint sets the image field with the `reader` representation, `abi.encode(chunkStore, manifest)` |
| red | 48 to 96 KB | 4 or 5 | the chunks are written in batches of two with `multicall([writeChunk…])`, one `writeManifest((address,bool)[])` links them, then the mint |

Drawing stops at 96 KB; past that some providers can no longer read the token back in one call. In the red tier the meter and a notification show the transaction count and an estimated price at the current gas price (from the connected wallet, or a public endpoint when no wallet is connected). **Fit to 48 KB** re‑simplifies strokes until the piece is back in the yellow tier.

After storing, the page reads the image back through the chunk store and compares it to the drawing before minting, so `tokenURI` is still fully on-chain and exact. Stored images and stored chunks are remembered by content hash: if a step is cancelled or fails, pressing Mint artwork again carries on from what is already on-chain. The review lists the transactions to expect, the combined fee estimate and the wallet's balance. Gas limits are the estimate plus a quarter, capped at the per-transaction ceiling.

**Wallet and minted pieces.** A connected wallet is remembered (only the fact and the wallet's id, in localStorage) and reconnects silently on the next visit with `eth_accounts`, which never prompts; **disconnect** forgets it. Under the Contract dropdown the page shows what is already in the selected contract, newest first, read from the chain with `tokenURI` (up to 12, each linking to the explorer).

The canonical ABX metadata renderer answers `tokenURI`, so marketplaces read everything from the chain. ABX is prerelease: rehearse on Sepolia first. Not included: WalletConnect QR pairing (needs Reown's hosted SDK and a project id).

**Download PNG** in Export & share saves a 2048 px still of the first frame, and **Download GIF** saves a looping GIF of the wiggle at 2× (up to 1024 px) for posts and previews. Both are built in the browser.

In the red tier, **Fit to 48 KB** re‑simplifies strokes (and drops frames if it must) until the piece is back under 48 KB. Fit can be undone until you draw again.

## How the export works

Each stroke's points are offset by a seeded random amount per frame (the same seed drives the on‑screen preview and the export, so what you see is what you get). The drawing is written once per frame as a group, and one `<animate attributeName="display">` per group flips between them at the chosen speed with `calcMode="discrete"`; the first group doubles as the static fallback. Strokes are stored as compact relative paths (`q` then `t` shorthand curves), consecutive strokes of the same colour and width share a group, and eraser strokes become a per‑layer, per‑frame `<mask>` rather than being baked into the paths.

### Stroke styles, motion and timing in the file

A stroke stores the points it was drawn with, plus a few optional settings beside them (style, style settings, opacity, ends, smoothing, its own wiggle, one motion). A stroke with none of them is written exactly as before, so drawings made before these features existed export byte for byte the same. The project format is version 4; versions 1 to 3 open unchanged.

Nothing here adds a new animation technique to the file. A style is turned into ordinary path data and a few presentation attributes (`stroke-dasharray`, `stroke-dashoffset`, `opacity`, `stroke-linecap`, `stroke-linejoin`), and a motion is the same stroke drawn slightly differently on each frame, switched by the one `<animate attributeName="display">` per frame the export already used. Echo copies are `<use>` references to a single path. There are no fonts, images, filters beyond the existing glitch effect, scripts or external references, and nothing is rasterised.

- **Deterministic.** Anything that looks random (sketch, scribble, glitch, beads) comes from the stroke's stored seed. The same project always exports the same bytes.
- **Seamless.** A motion's phase is `speed × frame / frames + start`, so the frame after the last is the first again.
- **Frame holds** add a `keyTimes` list to each frame's switch. The artwork of a held frame is still written once. Ping-pong and reverse only change the order in the switches; play-once uses `repeatCount="1" fill="freeze"`.
- **Size.** Styles that draw more geometry cost more bytes: a ribbon or scribble is several times a plain line, dashes and dots cost almost nothing. The size meter updates with every change, the inspector shows what the selected strokes' looks add, and a toast says so when a change adds a real share of the file. **Fit to 48 KB** thins points only. It never removes a style, a motion, a held frame or the loop mode, and it says so when styles are what keeps a file large.
- **The same picture everywhere.** The editor canvas, the GIF and the SVG are all painted from the same list of parts per stroke per frame (`strokeParts` in `src/lib/style.js`). The tests compare the canvas with the exported file frame by frame for every style with every motion, and play the exported file in the browser's own animation engine to check order and timing.
- **Gallery.** The strict reader in `api/_lib/sanitize.js` accepts exactly these additions and nothing looser.

