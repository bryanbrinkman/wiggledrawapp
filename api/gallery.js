// Gallery API: one function, reached as /api/gallery/<op> (see the rewrite in vercel.json).
//   GET  list · item · image · thumb · source · status · reconcile (cron)
//   POST session · register · admin
// The request handling is in handle(), which takes and returns plain objects so the tests can call it directly.
import { createHash } from 'node:crypto';
import { storeFromEnv } from './_lib/store.js';
import { rpcClient, ensName } from './_lib/chain.js';
import { ApiError, rateLimit, createSession, register, reconcile, list, getItem, getImage, getThumb, getSource, admin, isAdmin } from './_lib/gallery.js';

const SITE_ORIGINS = ['https://www.chainpainter.app', 'https://chainpainter.app', 'https://chainpainter.vercel.app'];
const MAX_BODY = 1_400_000;   // a project source (700 KB) plus a preview picture (560 KB as base64) fits; nothing legitimate is bigger
const BASE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'" };
const json = (status, body, cache = 'no-store') => ({ status, headers: { ...BASE, 'content-type': 'application/json; charset=utf-8', 'cache-control': cache }, body: JSON.stringify(body) });
const READ_CACHE = 'public, max-age=10, s-maxage=20, stale-while-revalidate=120';

export function makeContext(deps = {}){
  const env = deps.env || process.env, store = deps.store !== undefined ? deps.store : storeFromEnv(env, deps.fetch), clients = new Map();
  const rpc = deps.rpc || (chainId => { if (!clients.has(chainId)) clients.set(chainId, rpcClient(chainId, env, deps.fetch)); return clients.get(chainId); });
  return { env, store, now: deps.now || Date.now, rpc, seed: deps.seed, ens: deps.ens || (address => ensName(rpc(1), address)) };
}
// A POST must come from one of the site's own pages: the listed origins, extra ones in GALLERY_ORIGINS, or the host being served.
function originAllowed(req, env){
  const origin = req.headers.origin; if (!origin) return false;
  const extra = String(env.GALLERY_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (SITE_ORIGINS.includes(origin) || extra.includes(origin)) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}
export async function handle(req, deps = {}){
  const ctx = makeContext(deps), op = String((req.query && req.query.op) || ''), q = req.query || {};
  try {
    if (op === 'status') return json(200, { configured: !!ctx.store, testnets: ctx.env.GALLERY_TESTNETS !== '0' }, 'public, max-age=60');
    if (!ctx.store) return json(503, { error: 'not_configured', message: 'The gallery is not connected to a datastore yet.' });
    const who = createHash('sha256').update(String(req.ip || 'unknown')).digest('hex').slice(0, 16);   // addresses are never stored as they are
    const authed = isAdmin(ctx.env, req.headers.authorization);
    if (req.method === 'GET' || req.method === 'HEAD'){
      if (op === 'reconcile'){
        const cron = ctx.env.CRON_SECRET && req.headers.authorization === 'Bearer ' + ctx.env.CRON_SECRET;
        if (!cron && !authed) throw new ApiError(401, 'unauthorized', 'Not allowed.');
        return json(200, await reconcile(ctx, { max: 25 }));
      }
      // Pictures are requested in bursts while scrolling (and are cached by the CDN); the data calls are far fewer.
      if (op === 'image' || op === 'thumb') await rateLimit(ctx, 'img', who, 1500, 60); else await rateLimit(ctx, 'read', who, 300, 60);
      if (op === 'list') return json(200, await list(ctx, q), READ_CACHE);
      if (op === 'item') return json(200, { item: await getItem(ctx, String(q.id || '')) }, READ_CACHE);
      if (op === 'source') return { status: 200, headers: { ...BASE, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' }, body: await getSource(ctx, String(q.id || '')) };
      if (op === 'thumb') return { status: 200, headers: { ...BASE, 'content-type': 'image/png', 'cache-control': 'public, max-age=300, s-maxage=600', 'cross-origin-resource-policy': 'cross-origin' }, body: await getThumb(ctx, String(q.id || '')) };
      if (op === 'image'){
        let svg = await getImage(ctx, String(q.id || ''));
        if (q.still === '1') svg = svg.replace(/<animate [^>]*\/>/g, '');   // first frame only, for reduced motion and off-screen cards
        // Served as an image, with scripting and loading switched off even if someone opens the address directly.
        return { status: 200, headers: { ...BASE, 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=300, s-maxage=600', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'cross-origin-resource-policy': 'cross-origin' }, body: svg };
      }
      throw new ApiError(404, 'unknown_op', 'Unknown request.');
    }
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'Method not allowed.');
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new ApiError(415, 'json_only', 'Send JSON.');
    const sent = Math.max(Number(req.headers['content-length']) || 0, typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body.length : 0);
    if (sent > MAX_BODY) throw new ApiError(413, 'too_large', 'That request is too large.');
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString('utf8') || '{}') : (req.body || {});
    if (op === 'admin'){
      if (!authed){ await rateLimit(ctx, 'admin', who, 10, 3600); throw new ApiError(401, 'unauthorized', 'Not allowed.'); }
      return json(200, await admin(ctx, body));
    }
    if (!originAllowed(req, ctx.env)) throw new ApiError(403, 'origin', 'This request must come from the ChainPainter site.');
    if (op === 'session'){ await rateLimit(ctx, 'session', who, 30, 3600); return json(200, await createSession(ctx, body)); }
    if (op === 'register'){ await rateLimit(ctx, 'register', who, 300, 3600); const out = await register(ctx, body); return json(out.status === 'registered' ? 200 : 202, out); }
    throw new ApiError(404, 'unknown_op', 'Unknown request.');
  } catch (e){
    if (e instanceof ApiError) return json(e.status, { error: e.code, message: e.message });
    if (e instanceof SyntaxError) return json(400, { error: 'bad_json', message: 'The request body is not valid JSON.' });
    console.error('gallery', op, e && e.message);   // details stay in the server log
    return json(502, { error: 'upstream', message: 'The chain or the datastore could not be reached. Try again shortly.' });
  }
}
export const requestOf = req => ({ method: req.method, query: req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams), headers: req.headers || {}, body: req.body,
  ip: (req.headers && (req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim())) || 'unknown' });
export function send(res, out, head){ res.statusCode = out.status; for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v); res.end(head ? undefined : out.body); }
export default async function handler(req, res){ send(res, await handle(requestOf(req)), req.method === 'HEAD'); }
