// Local server that behaves like the Vercel deployment: static files with clean URLs, plus the two functions under
// the same addresses the rewrites in vercel.json give them. Used by the tests and for working on the gallery.
//   node scripts/dev-server.mjs [port]      gallery data is kept in memory (GALLERY_DEV_MEMORY=1) unless a datastore is configured
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, send } from '../api/gallery.js';
import { handlePage, handleSitemap } from '../api/page.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const PUBLIC = /^\/(index\.html|tip-qr\.png|og\.png|favicon\.svg|robots\.txt|gallery\/(index\.html|app\.js|style\.css))$/;   // nothing else in the repository is served
export const SITE_HEADERS = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8')).headers;
function headersFor(path){
  const out = {};
  for (const rule of SITE_HEADERS){ if (new RegExp('^' + rule.source.replace(/\(\.\*\)/g, '.*') + '$').test(path)) for (const h of rule.headers) out[h.key.toLowerCase()] = h.value; }
  return out;
}
async function body(req){ const parts = []; let n = 0; for await (const c of req){ n += c.length; if (n > 2_000_000) throw new Error('too large'); parts.push(c); } return Buffer.concat(parts).toString('utf8'); }

export function startServer({ port = 0, deps = {} } = {}){
  deps = { seed: [], ...deps };   // the list of earlier mints is for the real site: a local or test server does not go looking on real chains
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local'), path = url.pathname, query = Object.fromEntries(url.searchParams);
      const request = { method: req.method, query, headers: req.headers, ip: req.socket.remoteAddress || 'local' };
      const api = /^\/api\/gallery\/([a-z]+)$/.exec(path);
      if (api){ if (req.method === 'POST') request.body = await body(req); request.query = { ...query, op: api[1] }; return send(res, await handle(request, deps), req.method === 'HEAD'); }
      if (path === '/sitemap.xml') return send(res, await handleSitemap(request, deps), req.method === 'HEAD');
      let file = path === '/' ? '/index.html' : path === '/gallery' || path === '/gallery/' ? '/gallery/index.html' : path;
      if (!PUBLIC.test(file)){
        const art = /^\/gallery\/([^/]+)$/.exec(path);
        if (art){ request.query = { id: decodeURIComponent(art[1]) }; return send(res, await handlePage(request, deps), req.method === 'HEAD'); }
        res.statusCode = 404; return res.end('Not found');
      }
      const full = join(ROOT, normalize(file)); await stat(full);
      for (const [k, v] of Object.entries(headersFor(file === '/index.html' ? '/' : file === '/gallery/index.html' ? '/gallery' : file))) res.setHeader(k, v);
      res.setHeader('content-type', TYPES[extname(full)] || 'application/octet-stream'); res.end(await readFile(full));
    } catch (e){ res.statusCode = e.code === 'ENOENT' ? 404 : 500; res.end(res.statusCode === 404 ? 'Not found' : 'Server error'); }
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({ server, url: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(r => server.close(r)) })));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  process.env.GALLERY_DEV_MEMORY = process.env.GALLERY_DEV_MEMORY || '1';
  const s = await startServer({ port: Number(process.argv[2]) || 4173 }); console.log('ChainPainter at ' + s.url + '  (gallery at ' + s.url + '/gallery)');
}
