// The page for one artwork, at /gallery/<id>. Rendered on the server so that link previews (Open Graph, X cards)
// carry the artwork's own title, artist and picture. Every value is escaped; the page runs no inline script.
import { makeContext, requestOf, send } from './gallery.js';
import { ApiError, getItem, ID_RE, sitemapItems } from './_lib/gallery.js';

export const esc = v => String(v == null ? '' : v).replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
export const PAGE_CSP = "default-src 'none'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const short = a => a.slice(0, 6) + '…' + a.slice(-4);
const kb = n => (n / 1024).toFixed(1) + ' KB';
const dateOf = t => t ? new Date(t * 1000).toISOString().slice(0, 10) : 'Date unknown';
function siteOrigin(env, host){
  if (/^https:\/\/[a-z0-9.-]+$/i.test(env.SITE_URL || '')) return env.SITE_URL;
  return /^[a-z0-9.-]+(?::\d+)?$/i.test(host || '') ? (/^(localhost|127\.)/.test(host) ? 'http://' : 'https://') + host : 'https://www.chainpainter.app';
}
const shell = ({ title, desc, url, image, card, body, robots }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta name="theme-color" content="#5a5d62">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${robots ? `<meta name="robots" content="${robots}">\n` : ''}<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="ChainPainter">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
${image ? `<meta property="og:image" content="${esc(image)}">\n` : ''}<meta name="twitter:card" content="${card}">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
${image ? `<meta name="twitter:image" content="${esc(image)}">\n` : ''}<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Pixelify+Sans:wght@400;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/gallery/style.css">
<script src="/gallery/app.js" defer></script>
</head>
${body}
</html>`;
const header = `<header class="top"><a class="brand" href="/">ChainPainter</a><nav aria-label="Site"><a href="/gallery">Gallery</a><a class="cta" href="/">Create your own</a></nav></header>`;

export function artPage(item, origin){
  const who = item.ens || short(item.artist), url = origin + item.page, title = `${item.title} by ${who} · ChainPainter gallery`;
  const desc = (item.desc || `An ${item.animated ? 'animated ' : ''}SVG drawn with ChainPainter and stored fully on-chain.`).slice(0, 200) + ` Minted on ${item.chain} with ABX.`;
  const row = (k, v) => `<dt>${esc(k)}</dt><dd>${v}</dd>`, link = (href, text) => `<a href="${esc(href)}" rel="noopener noreferrer" target="_blank">${esc(text)} ↗</a>`;
  const body = `<body data-page="art" data-id="${esc(item.id)}">
${header}
<main class="art">
<figure class="piece"><button class="zoom" id="full" type="button" aria-label="View full screen"><img id="art" src="${esc(item.image)}" width="${item.w}" height="${item.h}" alt="${esc(item.title)}, ${item.animated ? 'an animated' : 'a'} drawing by ${esc(who)}"></button></figure>
<section class="about" aria-labelledby="t">
<h1 id="t">${esc(item.title)}</h1>
<p class="by">by <span class="artist" title="${esc(item.artist)}">${esc(who)}</span>${item.testnet ? ' <span class="badge">testnet</span>' : ''}</p>
${item.desc ? `<p class="desc">${esc(item.desc)}</p>` : ''}
<dl class="facts">
${row('Platform', 'ABX (Art Blocks)')}
${row('Network', esc(item.chain))}
${row('Minted', esc(dateOf(item.mintedAt)))}
${row('Storage', `Fully on-chain · ${esc(kb(item.bytes))} SVG${item.animated ? ' · animated' : ''}`)}
${row('Contract', `<span class="mono">${esc(item.contract)}</span>`)}
${row('Token ID', esc(item.tokenId))}
${row('Verified', item.via === 'session' ? 'Mint transaction and on-chain image checked against a ChainPainter mint session' : 'On-chain image matches the ChainPainter format (listed after the fact, without a mint session)')}
</dl>
<p class="links">${[item.tokenUrl && link(item.tokenUrl, 'View token'), item.txUrl && link(item.txUrl, 'Mint transaction'), item.marketUrl && link(item.marketUrl, 'OpenSea')].filter(Boolean).join(' ')}</p>
<p class="acts"><button type="button" id="share" data-url="${esc(url)}" data-title="${esc(item.title)}">Share</button>${item.remix ? ` <a class="btn" id="remix" href="/?remix=${esc(item.id)}">Remix this drawing</a>` : ''} <a class="btn primary" href="/">Create your own</a></p>
<p class="note" id="msg" role="status" aria-live="polite"></p>
</section>
</main>
<footer class="foot"><a href="/gallery">← All artworks</a> · <label class="motion"><input type="checkbox" id="still"> Pause animation</label></footer>
</body>`;
  return shell({ title, desc, url, image: item.thumb ? origin + '/api/gallery/thumb?id=' + item.id : null, card: item.thumb ? 'summary_large_image' : 'summary', body });
}
export function missingPage(origin, status){
  const text = status === 503 ? 'The gallery is not switched on yet.' : 'That artwork is not in the gallery.';
  return shell({ title: 'ChainPainter gallery', desc: 'Artworks drawn with ChainPainter and minted fully on-chain.', url: origin + '/gallery', image: null, card: 'summary', robots: 'noindex',
    body: `<body data-page="missing">\n${header}\n<main class="art"><section class="about"><h1>Not found</h1><p>${esc(text)}</p><p class="acts"><a class="btn" href="/gallery">Browse the gallery</a> <a class="btn primary" href="/">Create your own</a></p></section></main>\n</body>` });
}
export async function handlePage(req, deps = {}){
  const ctx = makeContext(deps), origin = siteOrigin(ctx.env, req.headers.host), id = String((req.query && req.query.id) || '').toLowerCase();
  const headers = { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'content-security-policy': PAGE_CSP, 'x-frame-options': 'DENY' };
  if (!ctx.store) return { status: 503, headers: { ...headers, 'cache-control': 'no-store' }, body: missingPage(origin, 503) };
  try {
    if (!ID_RE.test(id)) throw new ApiError(404, 'not_found');
    return { status: 200, headers: { ...headers, 'cache-control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300' }, body: artPage(await getItem(ctx, id), origin) };
  } catch (e){
    const status = e instanceof ApiError && e.status === 404 ? 404 : 502;
    return { status, headers: { ...headers, 'cache-control': 'no-store' }, body: missingPage(origin, status) };
  }
}
// /sitemap.xml: the two fixed pages and every listed mainnet artwork (testnet rehearsals are left out).
export async function handleSitemap(req, deps = {}){
  const ctx = makeContext(deps), origin = siteOrigin(ctx.env, req.headers.host), urls = [[origin + '/', null], [origin + '/gallery', null]];
  if (ctx.store) try { for (const it of await sitemapItems(ctx)) urls.push([origin + '/gallery/' + it.id, it.mintedAt || it.addedAt]); } catch { /* the fixed pages are still worth serving */ }
  const body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map(([u, t]) => '<url><loc>' + esc(u) + '</loc>' + (t ? '<lastmod>' + new Date(t).toISOString().slice(0, 10) + '</lastmod>' : '') + '</url>').join('\n') + '\n</urlset>\n';
  return { status: 200, headers: { 'content-type': 'application/xml; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300, s-maxage=3600' }, body };
}
export default async function handler(req, res){ const r = requestOf(req); send(res, await (r.query && r.query.sitemap ? handleSitemap(r) : handlePage(r)), req.method === 'HEAD'); }
