// The gallery's datastore: a small key-value interface with two implementations.
//   upstashStore  Redis over HTTPS (Upstash, or Vercel's Redis/KV integration). No client library: one POST per command.
//   memoryStore   For tests and local development. Lost when the process ends.
// Interface (all async): get set del · hget hset hsetnx hdel hgetall · incr
export function memoryStore(){
  const kv = new Map(), exp = new Map(), now = () => Date.now();
  const live = k => { const t = exp.get(k); if (t !== undefined && t <= now()){ kv.delete(k); exp.delete(k); } return kv.get(k); };
  const hash = k => { let h = live(k); if (!(h instanceof Map)){ h = new Map(); kv.set(k, h); } return h; };
  return {
    kind: 'memory',
    async get(k){ const v = live(k); return typeof v === 'string' ? v : null; },
    async set(k, v, { ex, nx } = {}){ if (nx && live(k) !== undefined) return false; kv.set(k, String(v)); if (ex) exp.set(k, now() + ex * 1000); else exp.delete(k); return true; },
    async del(k){ exp.delete(k); return kv.delete(k); },
    async hget(k, f){ const v = hash(k).get(f); return v === undefined ? null : v; },
    async hset(k, f, v){ hash(k).set(f, String(v)); return true; },
    async hsetnx(k, f, v){ const h = hash(k); if (h.has(f)) return false; h.set(f, String(v)); return true; },
    async hdel(k, f){ return hash(k).delete(f); },
    async hgetall(k){ return Object.fromEntries(hash(k)); },
    async incr(k, ex){ const n = (Number(live(k)) || 0) + 1; kv.set(k, String(n)); if (n === 1 && ex) exp.set(k, now() + ex * 1000); return n; },
  };
}
export function upstashStore(url, token, fetchImpl = fetch){
  const base = url.replace(/\/+$/, '');
  const cmd = async (...args) => {
    const res = await fetchImpl(base, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(args) });
    if (!res.ok) throw new Error('datastore http ' + res.status);
    const j = await res.json(); if (j && j.error) throw new Error('datastore: ' + String(j.error).slice(0, 120));
    return j ? j.result : null;
  };
  return {
    kind: 'upstash',
    get: k => cmd('GET', k),
    async set(k, v, { ex, nx } = {}){ const a = ['SET', k, String(v)]; if (ex) a.push('EX', String(ex)); if (nx) a.push('NX'); return (await cmd(...a)) === 'OK'; },
    async del(k){ return (await cmd('DEL', k)) > 0; },
    hget: (k, f) => cmd('HGET', k, f),
    async hset(k, f, v){ await cmd('HSET', k, f, String(v)); return true; },
    async hsetnx(k, f, v){ return (await cmd('HSETNX', k, f, String(v))) === 1; },
    async hdel(k, f){ return (await cmd('HDEL', k, f)) > 0; },
    async hgetall(k){ const r = await cmd('HGETALL', k); if (!r) return {}; if (!Array.isArray(r)) return r; const o = {}; for (let i = 0; i + 1 < r.length; i += 2) o[r[i]] = r[i + 1]; return o; },
    async incr(k, ex){ const n = await cmd('INCR', k); if (n === 1 && ex) await cmd('EXPIRE', k, String(ex)); return n; },
  };
}
let devStore = null;
// Picks the datastore from the environment, or null when none is configured (the gallery then reports that honestly).
export function storeFromEnv(env = process.env, fetchImpl = fetch){
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL, token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token && /^https:\/\//.test(url)) return upstashStore(url, token, fetchImpl);
  if (env.GALLERY_DEV_MEMORY === '1') return (devStore = devStore || memoryStore());
  return null;
}
