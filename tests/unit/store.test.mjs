import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Projects, memoryBackend, StoreError, STORE_VERSION, ago, pickNewest } from '../../src/lib/store.js';
import { cleanProject, serializeDoc, DOC_VERSION } from '../../src/lib/doc.js';
import { projects } from '../fixtures/projects.mjs';

const fx = projects();
const mk = (opts = {}) => { let t = 1000, n = 0; const backend = memoryBackend(opts); return { backend, store: new Projects(backend, { now: () => (t += 1000), newId: () => 'p' + (++n) }) }; };
const v3 = name => { const d = cleanProject(fx.basic); d.name = name; return d; };

test('save, list, load round trip; list is newest first and carries no drawing data', async () => {
  const { store } = mk();
  await store.save('a', v3('first')); await store.save('b', v3('second')); await store.save('a', v3('first again'));
  const list = await store.list();
  assert.deepEqual(list.map(p => [p.id, p.name]), [['a', 'first again'], ['b', 'second']]);
  assert.equal(list[0].created, 2000); assert.equal(list[0].updated, 4000, 'created is kept across saves');
  assert.ok(list[0].strokes > 0 && list[0].bytes > 100 && list[0].w === 512); assert.equal(list[0].doc, undefined);
  const { doc } = await store.load('a');
  assert.deepEqual(doc, v3('first again')); assert.equal(doc.v, DOC_VERSION);
});
test('what is stored is the state at the moment of the call', async () => {
  const { store } = mk(), d = v3('x'); const p = store.save('a', d); d.name = 'changed later'; d.layers = []; await p;
  assert.equal((await store.load('a')).doc.name, 'x');
});
test('older documents are migrated when opened: v2 gets stable wobble seeds, v1 loses nothing', async () => {
  const { store, backend } = mk();
  backend.map.set('old', { id: 'old', v: 1, name: 'old', updated: 5, created: 5, doc: JSON.parse(JSON.stringify(fx.erase_fill)) });
  const { doc } = await store.load('old');
  assert.equal(doc.v, 4); assert.equal(doc.layers.length, fx.erase_fill.layers.length);
  doc.layers.forEach((L, li) => L.strokes.forEach((st, i) => assert.equal(st.j, li * 100000 + i)));
  const v1 = { app: 'wiggle-paint', w: 400, h: 300, layers: [{ name: 'a', visible: true, strokes: [{ color: '#000000', size: 4, pts: [[1, 2], [30, 40]] }] }] };
  backend.map.set('v1', { id: 'v1', name: 'v1', updated: 1, doc: v1 });
  const r = await store.load('v1'); assert.equal(r.doc.app, 'chainpainter'); assert.equal(r.doc.w, 400); assert.deepEqual(r.doc.layers[0].strokes[0].pts, [[1, 2], [30, 40]]);
});
test('damaged and too-new records are reported, listed as broken, and never returned as projects', async () => {
  const { store, backend } = mk();
  await store.save('ok', v3('fine'));
  backend.map.set('bad1', { id: 'bad1', name: 'half written', updated: 9000, doc: null });
  backend.map.set('bad2', { id: 'bad2', updated: 8000, doc: { app: 'something else', layers: 3 } });
  backend.map.set('new', { id: 'new', v: STORE_VERSION, updated: 7000, name: 'from the future', doc: { ...serializeDoc(v3('f')), v: DOC_VERSION + 1 } });
  backend.map.set('newer-store', { id: 'newer-store', v: STORE_VERSION + 1, updated: 6000, doc: serializeDoc(v3('g')) });
  const list = await store.list();
  assert.deepEqual(list.map(p => [p.id, p.broken]), [['bad1', 'corrupt'], ['bad2', undefined], ['new', 'newer'], ['newer-store', 'newer'], ['ok', undefined]]);
  await assert.rejects(store.load('bad1'), e => e instanceof StoreError && e.kind === 'corrupt');
  await assert.rejects(store.load('bad2'), e => e.kind === 'corrupt');
  await assert.rejects(store.load('new'), e => e.kind === 'newer' && /newer ChainPainter/.test(e.message));
  await assert.rejects(store.load('newer-store'), e => e.kind === 'newer');
  await assert.rejects(store.load('nope'), e => e.kind === 'missing');
  assert.deepEqual(await store.raw('bad2'), { app: 'something else', layers: 3 }, 'the raw data can still be downloaded');
  assert.equal(backend.map.size, 5, 'nothing was deleted or overwritten by looking');
});
test('duplicate, rename, remove', async () => {
  const { store } = mk();
  await store.save('a', v3('cat'));
  const copy = await store.duplicate('a'); assert.equal(copy, 'p1');
  const named = await store.duplicate('a', 'cat v2');
  await store.rename('a', 'tiger');
  let list = await store.list();
  assert.deepEqual(list.map(p => p.name).sort(), ['cat copy', 'cat v2', 'tiger']);
  assert.equal(list.find(p => p.id === 'a').updated, 2000, 'renaming does not make it look freshly edited');
  assert.deepEqual((await store.load(copy)).doc.layers, (await store.load('a')).doc.layers);
  await store.remove(named); await store.remove('missing-is-fine');
  assert.equal((await store.list()).length, 2);
});
test('a full disk is a quota error and leaves the previous save intact', async () => {
  const one = JSON.stringify(v3('x')).length, { store } = mk({ limit: one * 2.5 });
  await store.save('a', v3('one')); await store.save('b', v3('two'));
  await assert.rejects(store.save('c', v3('three')), e => e instanceof StoreError && e.kind === 'quota');
  const big = v3('one'); big.layers[0].strokes = Array.from({ length: 40 }, () => big.layers[0].strokes).flat();
  await assert.rejects(store.save('a', big), e => e.kind === 'quota');
  assert.equal((await store.load('a')).doc.layers[0].strokes.length, v3('x').layers[0].strokes.length, 'the old version is still there');
  assert.equal((await store.list()).length, 2);
});
test('a backend that fails is reported as unavailable, not thrown raw', async () => {
  const boom = async () => { throw new Error('The operation is insecure'); };
  const store = new Projects({ all: boom, get: boom, put: boom, del: boom });
  for (const p of [store.list(), store.load('a'), store.save('a', v3('x')), store.remove('a')]) await assert.rejects(p, e => e instanceof StoreError && e.kind === 'unavailable');
});
test('recovery: the draft wins only when it is newer than what was stored', () => {
  const stored = { doc: { n: 'stored' }, updated: 5000 };
  assert.deepEqual(pickNewest(stored, { t: 9000, doc: { n: 'draft' } }), { from: 'draft', doc: { n: 'draft' }, recovered: true });
  assert.equal(pickNewest(stored, { t: 5000, doc: { n: 'draft' } }).from, 'store');
  assert.equal(pickNewest(stored, { t: 4000, doc: { n: 'draft' } }).from, 'store');
  assert.deepEqual(pickNewest(null, { t: 1, doc: { n: 'draft' } }), { from: 'draft', doc: { n: 'draft' }, recovered: false });
  assert.equal(pickNewest(stored, null).from, 'store'); assert.equal(pickNewest(null, null), null); assert.equal(pickNewest(null, { t: 5 }), null);
});
test('relative times', () => {
  const now = Date.UTC(2026, 11, 22, 12), m = 60e3;
  assert.equal(ago(now - 5e3, now), 'just now'); assert.equal(ago(now - 5 * m, now), '5 min ago'); assert.equal(ago(now - 3 * 60 * m, now), '3 h ago');
  assert.equal(ago(now - 30 * 60 * m, now), 'yesterday'); assert.equal(ago(now - 5 * 24 * 60 * m, now), '5 days ago'); assert.equal(ago(now - 40 * 24 * 60 * m, now), '2026-11-12');
});
