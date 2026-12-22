// Projects kept in the browser. The storage itself is a small async backend (IndexedDB in the app, a Map in tests);
// this layer adds record versioning, summaries for the project list, and validation on the way out, so a damaged
// or foreign record can never reach the editor.
import { cleanProject, countStrokes, DOC_VERSION } from './doc.js';

export const STORE_VERSION = 1;
// kind: 'quota' (storage full) | 'unavailable' (no storage, e.g. some private modes) | 'missing' | 'corrupt' | 'newer'
export class StoreError extends Error { constructor(kind, message){ super(message); this.name = 'StoreError'; this.kind = kind; } }
const asStoreError = e => e instanceof StoreError ? e
  : new StoreError(e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || '')) ? 'quota' : 'unavailable', (e && e.message) || 'Browser storage failed');

export function idbBackend(name = 'chainpainter'){
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    let rq; try { rq = indexedDB.open(name, 1); } catch (e) { dbp = null; rej(new StoreError('unavailable', 'Browser storage is not available')); return; }
    rq.onupgradeneeded = () => { const db = rq.result; if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' }); };
    rq.onsuccess = () => { const db = rq.result; db.onversionchange = () => { db.close(); dbp = null; }; db.onclose = () => { dbp = null; }; res(db); };
    rq.onerror = () => { dbp = null; rej(new StoreError('unavailable', 'Browser storage is not available')); };
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      let t, rq, out;
      try { t = db.transaction('projects', mode); rq = fn(t.objectStore('projects')); } catch (e) { dbp = null; rej(asStoreError(e)); return; }
      rq.onsuccess = () => { out = rq.result; };
      t.oncomplete = () => res(out);
      t.onabort = t.onerror = () => rej(asStoreError(t.error || rq.error));
    });
  };
  return { all: () => tx('readonly', s => s.getAll()), get: id => tx('readonly', s => s.get(id)), put: rec => tx('readwrite', s => s.put(rec)), del: id => tx('readwrite', s => s.delete(id)) };
}
// For tests: behaves like the real thing, including copying on the way in and out, and an optional size limit.
export function memoryBackend({ map = new Map(), limit = Infinity } = {}){
  const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const used = () => { let n = 0; for (const v of map.values()) n += JSON.stringify(v).length; return n; };
  return {
    map,
    all: async () => [...map.values()].map(copy),
    get: async id => copy(map.get(id)),
    put: async rec => { const old = map.get(rec.id); map.set(rec.id, copy(rec)); if (used() > limit){ if (old) map.set(rec.id, old); else map.delete(rec.id); const e = new Error('The quota has been exceeded'); e.name = 'QuotaExceededError'; throw asStoreError(e); } },
    del: async id => { map.delete(id); },
  };
}

// Records written by an older version of this file are brought forward here, one step per version.
function upgradeRecord(rec){
  if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || !rec.doc || typeof rec.doc !== 'object') throw new StoreError('corrupt', 'This saved project is damaged and cannot be read');
  const v = Number.isInteger(rec.v) ? rec.v : 1;
  if (v > STORE_VERSION || (Number.isInteger(rec.doc.v) && rec.doc.v > DOC_VERSION)) throw new StoreError('newer', 'This project was saved by a newer ChainPainter. Reload the page to update, then open it again.');
  return rec;   // v1 is current; future versions add their steps above this line
}
const summary = rec => {
  try { upgradeRecord(rec); } catch (e) { return { id: String(rec && rec.id), name: (rec && typeof rec.name === 'string' && rec.name) || 'unreadable project', updated: (rec && +rec.updated) || 0, broken: e.kind }; }
  return { id: rec.id, name: typeof rec.name === 'string' && rec.name ? rec.name : 'untitled', created: +rec.created || 0, updated: +rec.updated || 0, strokes: +rec.strokes || 0, bytes: +rec.bytes || 0, w: +rec.w || 0, h: +rec.h || 0 };
};

export class Projects {
  constructor(backend, { now = () => Date.now(), newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) } = {}){
    this.backend = backend; this.now = now; this.newId = newId; this.created = new Map();
  }
  // Writes the project. Everything up to the write is synchronous, so the saved state is exactly the one passed in.
  save(id, doc, t = this.now()){
    if (!this.created.has(id)) this.created.set(id, t);
    const rec = { id, v: STORE_VERSION, name: doc.name || 'untitled', created: this.created.get(id), updated: t, strokes: countStrokes(doc), bytes: JSON.stringify(doc).length, w: doc.w, h: doc.h, doc };
    return this.backend.put(rec).then(() => rec, e => { throw asStoreError(e); });
  }
  async list(){
    let recs; try { recs = await this.backend.all(); } catch (e) { throw asStoreError(e); }
    for (const r of recs) if (r && r.id && +r.created) this.created.set(r.id, +r.created);
    return recs.filter(r => r && typeof r === 'object').map(summary).sort((a, b) => b.updated - a.updated);
  }
  // Returns { doc, updated, name }: doc is a validated, current-format project that shares nothing with storage.
  async load(id){
    let rec; try { rec = await this.backend.get(id); } catch (e) { throw asStoreError(e); }
    if (!rec) throw new StoreError('missing', 'That project is no longer in this browser');
    upgradeRecord(rec);
    let doc; try { doc = cleanProject(rec.doc); } catch { throw new StoreError('corrupt', 'This saved project is damaged and cannot be read'); }
    if (+rec.created) this.created.set(id, +rec.created);
    return { doc, updated: +rec.updated || 0, name: doc.name };
  }
  // The stored document exactly as it is, for downloading a project that cannot be opened.
  async raw(id){ try { const rec = await this.backend.get(id); return rec ? rec.doc : null; } catch (e) { throw asStoreError(e); } }
  async duplicate(id, name){
    const { doc } = await this.load(id), nid = this.newId();
    doc.name = (name || (doc.name === 'untitled' ? 'untitled' : doc.name) + ' copy').slice(0, 40);
    await this.save(nid, doc); return nid;
  }
  async rename(id, name){ const { doc, updated } = await this.load(id); doc.name = name; await this.save(id, doc, updated); }
  async remove(id){ try { await this.backend.del(id); this.created.delete(id); } catch (e) { throw asStoreError(e); } }
}

// "5 min ago" for the project list.
export function ago(t, now = Date.now()){
  const s = Math.max(0, (now - t) / 1000);
  if (s < 45) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 2) return 'yesterday'; if (s < 86400 * 14) return Math.round(s / 86400) + ' days ago';
  return new Date(t).toISOString().slice(0, 10);
}
// Which of two copies of a project to open: the browser's main storage or the crash-safe draft.
// The draft wins only when it is genuinely newer (it is written first, so it survives a tab that died mid-save).
export function pickNewest(stored, draft){
  if (draft && draft.doc && (!stored || +draft.t > stored.updated + 5)) return { from: 'draft', doc: draft.doc, recovered: !!stored };
  return stored ? { from: 'store', doc: stored.doc, recovered: false } : null;
}
