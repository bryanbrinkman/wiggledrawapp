// ---------- stroke looks: the brush's style, the inspector, the style library ----------
// A look is how a stroke is painted and how it moves (lib/style.js). One panel edits it. With the Select tool and
// something selected it edits those strokes; otherwise it edits the brush, which is the look new strokes get.
// Nothing here touches a stroke's points, and every change to the drawing is one undo step.
const LOOK = {};                                   // the brush's look
let lookStore = { fav: [], presets: [] }, lookClip = null, lookLive = null, lookOpen = false, lookWarned = 0;
const brushProbe = () => ({ pts: [[0, 0], [1, 1]], size: S.size, color: S.color, closed: false, sharp: false, j: 5, ...LOOK });
try { Object.assign(LOOK, cleanLook(JSON.parse(localStorage.getItem('chainpainter:look') || '{}') || {}, brushProbe())); } catch { /* defaults */ }
try {
  const v = JSON.parse(localStorage.getItem('chainpainter:looks') || 'null');
  if (v && typeof v === 'object'){
    if (Array.isArray(v.fav)) lookStore.fav = v.fav.filter(id => STYLES[id]).slice(0, STYLE_IDS.length);
    if (Array.isArray(v.presets)) lookStore.presets = v.presets.filter(p => p && typeof p.name === 'string' && p.look && typeof p.look === 'object').slice(0, 24)
      .map(p => ({ name: p.name.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 24), look: cleanLook(p.look, brushProbe()) }));
  }
  lookOpen = localStorage.getItem('chainpainter:lookOpen') === '1';
} catch { /* defaults */ }
const saveLook = () => { try { localStorage.setItem('chainpainter:look', JSON.stringify(LOOK)); } catch { /* private mode */ } if (typeof autosave === 'function') autosave(); };
const saveLookStore = () => { try { localStorage.setItem('chainpainter:looks', JSON.stringify(lookStore)); } catch { /* private mode */ } };
// The look a stroke drawn now with this tool starts with. Erasers and fills stay plain.
function lookForNew(st){ return (st.erase || st.fill) ? {} : cleanLook(LOOK, st); }

// What the panel is editing.
const lookTargets = () => (S.tool === 'select' && !viewing) ? [...selNow()] : [];
const layerOfStroke = st => S.layers.find(L => L.strokes.includes(st)) || layer();
const LOOK_READ = {
  color: st => st.color, size: st => st.size, o: st => st.o === undefined ? 1 : st.o, sty: st => st.sty || 'solid',
  sa: st => styleParam(st, 'a'), sb: st => styleParam(st, 'b'), ta: st => taperOf(st, 'ta'), tb: st => taperOf(st, 'tb'),
  cap: st => st.cap || 'round', join: st => st.join || 'round', sm: st => smoothOf(st),
  wa: st => typeof st.wa === 'number' ? st.wa : null, wf: st => st.wf || 1,
  mo: st => st.mo || '', mi: st => st.mi === undefined ? MI_DEFAULT : st.mi, ms: st => st.ms === undefined ? 1 : st.ms, mf: st => waveLength(st), mp: st => st.mp || 0,
};
// Does a field do anything for this stroke?
const LOOK_FITS = {
  color: () => true, size: st => !st.fill, o: st => !st.erase, sty: st => !st.fill && !st.erase,
  sa: st => !!(STYLES[st.sty || 'solid'].a) && !st.fill && !st.erase, sb: st => !!(STYLES[st.sty || 'solid'].b) && !st.fill && !st.erase,
  ta: st => lookKind(st) === 'outline', tb: st => lookKind(st) === 'outline',
  cap: st => (lookKind(st) === 'line' && !STYLES[st.sty || 'solid'].round) || !!st.erase, join: st => (lookKind(st) === 'line' && !STYLES[st.sty || 'solid'].round) || !!st.erase,
  sm: st => !st.fill, wa: () => true, wf: () => true, mo: st => !st.erase,
  mi: st => !!st.mo && MOTIONS[st.mo].uses.includes('mi') && !(st.mo === 'wave' && (st.sty === 'wavy' || st.sty === 'zigzag')),
  ms: st => !!st.mo, mp: st => !!st.mo,
  mf: st => st.mo === 'wave' && st.sty !== 'wavy' && st.sty !== 'zigzag',
};
// The value of a field over everything being edited: { v, mixed, on } (on: it applies to at least one of them).
function lookRead(key, list){
  const fit = list.filter(LOOK_FITS[key]); if (!fit.length) return { on: false };
  const vals = fit.map(LOOK_READ[key]), v = vals[0];
  return { on: true, v, mixed: vals.some(x => x !== v) };
}

// ----- changing it -----
function lookSetBrush(patch){
  const next = lookOf(withLook(brushProbe(), patch));
  for (const k of LOOK_KEYS) delete LOOK[k];
  Object.assign(LOOK, next); saveLook(); renderLook();
}
// A slider on the move: show the change, record nothing yet. Always worked out from the strokes as they were when
// the drag began, so nothing builds up.
function lookInput(patch){
  if (!lookTargets().length){ lookSetBrush(patch); return; }
  if (!lookLive) lookLive = { before: S.layers.map(L => L.strokes), sel: new Set(selNow()) };
  const res = restyleSelection(lookLive.before.map((a, i) => ({ strokes: a, locked: S.layers[i].locked })), lookLive.sel, patch);
  S.layers.forEach((L, i) => { L.strokes = res.layers[i]; }); SEL.set = res.sel; touch(); draw(); renderLook(true);
}
function lookEndLive(){ const live = lookLive; lookLive = null; if (live){ S.layers.forEach((L, i) => { L.strokes = live.before[i]; }); SEL.set = live.sel; touch(); } }
// A finished change: one undo step for strokes, or the new brush setting.
function lookChange(patch, note){
  lookEndLive();
  if (!lookTargets().length){ lookSetBrush(patch); return true; }
  const was = budgetBytes(), ok = applySel(restyleSelection(selLayers(), selNow(), patch));
  if (ok) lookSizeNote(was, note);
  return ok;
}
// Styles that draw a lot of geometry can add real weight. Say so when one does, with the numbers.
function lookSizeNote(was, what){
  const now = budgetBytes(), added = now - was;
  if (added < Math.max(2048, was * 0.15) || Date.now() - lookWarned < 6000) return;   // only when it is a real share of the file
  lookWarned = Date.now();
  toast((what || 'That look') + ' adds ' + fmtKB(added) + ': the file is now ' + fmtKB(now) + (now > BUDGET ? ', over 48 KB' : ' of 48 KB') + '. Undo, or pick a lighter style');
}

// ----- preview drawings -----
// A small sample stroke painted by the real renderer, so a tile shows exactly what the style does.
const SAMPLE = [[9, 27], [22, 9], [37, 29], [52, 11], [63, 24]];
function drawLookPreview(canvas, look, f, opts = {}){
  const W = canvas.clientWidth || 72, H = canvas.clientHeight || 36, k = Math.min(window.devicePixelRatio || 1, 3);
  if (canvas.width !== Math.round(W * k) || canvas.height !== Math.round(H * k)){ canvas.width = Math.round(W * k); canvas.height = Math.round(H * k); }
  const c = canvas.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
  c.setTransform(k * W / 72, 0, 0, k * H / 36, 0, 0);
  const st = withLook({ pts: SAMPLE, size: opts.size || 3, color: opts.color || getComputedStyle(canvas).color || '#161616', closed: false, sharp: false, j: 5 }, { ...look, wa: undefined, wf: undefined, o: look.o });
  paintStroke(c, st, strokeParts(st, opts.still ? 0 : 0.9, 11, f, 8));
  c.globalCompositeOperation = 'source-over';
}
const stillMotion = matchMedia('(prefers-reduced-motion: reduce)');
let lookTick = 0, lookTimer = null;
function lookAnimate(on){
  clearInterval(lookTimer); lookTimer = null;
  if (!on || stillMotion.matches) return;
  lookTimer = setInterval(() => {
    lookTick++;
    document.querySelectorAll('#stylePop .tile.live canvas, #styleBtn.live canvas').forEach(cv2 => drawLookPreview(cv2, cv2._look || {}, lookTick % 8));
  }, 125);
}

// ----- the panel -----
const MS_OPTIONS = [[1, 'Once a loop'], [2, 'Twice a loop'], [3, '3 times a loop'], [4, '4 times a loop'], [-1, 'Backwards'], [-2, 'Backwards, twice'], [-3, 'Backwards, 3 times']];
const lookUnit = (v, unit) => unit === '%' ? v + '%' : unit === '°' ? v + '°' : String(v);
function setRange(id, r, fmt){
  const row = $(id + 'Row'), inp = $(id), out = $(id + 'Out');
  row.hidden = !r.on; if (!r.on) return;
  if (document.activeElement !== inp || !lookLive) inp.value = r.v;
  out.value = r.mixed ? 'mixed' : fmt(r.v);
}
// quiet: a slider is being dragged, so only the read-outs change.
function renderLook(quiet){
  const box = $('look'); if (!box) return;
  const sel = lookTargets(), list = sel.length ? sel : [brushProbe()], editing = sel.length > 0, R = key => lookRead(key, list);
  $('lookFor').textContent = editing ? (sel.length === 1 ? '1 selected stroke' : sel.length + ' selected strokes') : 'New strokes';
  box.dataset.editing = editing ? '1' : '0';
  const sty = R('sty'), styName = !sty.on ? 'No style' : sty.mixed ? 'Mixed styles' : STYLES[sty.v].name;
  $('styleName').textContent = styName; $('styleBtn').disabled = !sty.on;
  const first = list.find(LOOK_FITS.sty) || list[0], pc = $('stylePrev'); pc._look = lookOf(first);
  if (!quiet) drawLookPreview(pc, pc._look, 0, { still: true });
  $('lookMore').setAttribute('aria-expanded', String(lookOpen)); $('lookBody').hidden = !lookOpen;
  if (!lookOpen) return;
  // colour and width belong to the brush controls above when it is the brush being edited
  const col = R('color'), size = R('size');
  $('lkColorRow').hidden = !editing; if (editing && document.activeElement !== $('lkColor')){ $('lkColor').value = col.v.length === 4 ? '#' + col.v[1] + col.v[1] + col.v[2] + col.v[2] + col.v[3] + col.v[3] : col.v; } $('lkColorOut').value = editing && col.mixed ? 'mixed' : '';
  setRange('lkSize', editing ? size : { on: false }, v => v);
  setRange('lkO', R('o'), v => Math.round(v * 100) + '%'); if (R('o').on && !(document.activeElement === $('lkO') && lookLive)) $('lkO').value = Math.round(R('o').v * 100);
  for (const k of ['a', 'b']){
    const r = R('s' + k), id = 'lkS' + k, p = r.on && !sty.mixed ? STYLES[sty.v][k] : null;
    $(id + 'Row').hidden = !p; if (!p) continue;
    const inp = $(id); inp.min = p.min; inp.max = p.max; inp.step = p.step; $(id + 'Label').textContent = p.label;
    if (!(document.activeElement === inp && lookLive)) inp.value = r.v;
    $(id + 'Out').value = r.mixed ? 'mixed' : lookUnit(r.v, p.unit);
  }
  for (const k of ['ta', 'tb']){ const r = R(k), id = k === 'ta' ? 'lkTa' : 'lkTb'; $(id + 'Row').hidden = !r.on; if (r.on){ if (!(document.activeElement === $(id) && lookLive)) $(id).value = Math.round(r.v * 100); $(id + 'Out').value = r.mixed ? 'mixed' : Math.round(r.v * 100) + '%'; } }
  setRange('lkSm', R('sm'), v => ['Corners', 'Normal', 'Smooth', 'Smoother', 'Smoothest'][v]);
  const cap = R('cap'), join = R('join'); $('lkEndsRow').hidden = !cap.on;
  if (cap.on){ $('lkCap').value = cap.mixed ? '' : cap.v; $('lkJoin').value = join.mixed ? '' : join.v; }
  // wiggle: a stroke follows its layer unless it has an amount of its own
  const wa = R('wa'), own = wa.on && (wa.mixed || wa.v !== null), amount = wa.mixed ? null : (wa.v !== null ? wa.v : (editing ? strokeAmp(list[0], layerOfStroke(list[0]), S) : layerAmp(layer(), S)));
  if (!(document.activeElement === $('lkWa') && lookLive)) $('lkWa').value = amount === null ? 0 : amount;
  $('lkWaOut').value = wa.mixed ? 'mixed' : own ? String(amount) : amount + ' (layer)'; $('lkWaAuto').disabled = !own;
  const wf = R('wf'); $('lkWf').value = wf.mixed ? '' : wf.v;
  const mo = R('mo'); $('lkMoRow').hidden = !mo.on;
  if (mo.on){
    const selMo = $('lkMo'); selMo.textContent = '';
    selMo.append(mk('option', { value: '', text: 'None' }));
    for (const id of MOTION_IDS) if (list.some(st => motionFits(id, st))) selMo.append(mk('option', { value: id, text: MOTIONS[id].name }));
    if (mo.mixed) selMo.append(mk('option', { value: '?', text: 'Mixed', disabled: true }));
    selMo.value = mo.mixed ? '?' : mo.v;
    $('lkMoHint').textContent = mo.mixed || !mo.v ? '' : MOTIONS[mo.v].hint + (mo.v === 'hue' ? '. Black, white and grey have no hue to turn' : '') + (mo.v === 'draw' ? '. Set Play to Once to finish on the whole drawing' : '');
  }
  setRange('lkMi', R('mi'), v => Math.round(v * 100) + '%'); if (R('mi').on && !(document.activeElement === $('lkMi') && lookLive)) $('lkMi').value = Math.round(R('mi').v * 100);
  const ms = R('ms'); $('lkMsRow').hidden = !ms.on;
  if (ms.on){
    // A speed that is a whole multiple of the frame count lands on the same point every frame: nothing would move.
    for (const o of $('lkMs').options) if (o.value) o.disabled = +o.value % S.frames === 0 && +o.value !== ms.v;
    $('lkMs').value = ms.mixed ? '' : ms.v;
  }
  setRange('lkMf', R('mf'), v => v + ' px');
  setRange('lkMp', R('mp'), v => Math.round(v * 100) + '%'); if (R('mp').on && !(document.activeElement === $('lkMp') && lookLive)) $('lkMp').value = Math.round(R('mp').v * 100);
  $('lkPaste').disabled = !lookClip; $('lkReset').disabled = editing ? !sel.some(hasLook) : !Object.keys(LOOK).length;
  $('lkLinked').hidden = !(editing && S.anim && sel.some(st => st.k));
  if (!quiet) lookCost(sel);
}
// What the selected strokes' looks add to the export, worked out a moment after the selection settles.
let lookCostT = null;
function lookCost(sel){
  const el = $('lkCost'); clearTimeout(lookCostT); el.textContent = '';
  if (!sel.length || !sel.some(st => st.sty || st.mo)) return;
  lookCostT = setTimeout(() => {
    const now = selNow(); if (!now.size) return;
    const plain = restyleSelection(selLayers(), now, { sty: undefined, mo: undefined }), doc = { ...S, layers: S.layers.map((L, i) => ({ ...L, strokes: plain.layers[i] })) };
    const added = budgetBytes() - sizeOfDoc(doc);
    el.textContent = added > 0 ? 'Style and motion on ' + (now.size === 1 ? 'this stroke' : 'these strokes') + ' add ' + (added >= 1024 ? fmtKB(added) : added + ' bytes') + ' to the file.' : 'Style and motion here add nothing to the file size.';
  }, 350);
}
$('lookMore').addEventListener('click', () => { lookOpen = !lookOpen; try { localStorage.setItem('chainpainter:lookOpen', lookOpen ? '1' : '0'); } catch { /* private mode */ } renderLook(); fitCanvas(); });
// Each slider: live while it moves, one undo step when it is let go.
function bindLook(id, key, read, name){
  $(id).addEventListener('input', e => lookInput({ [key]: read(e.target.value) }));
  $(id).addEventListener('change', e => lookChange({ [key]: read(e.target.value) }, name));
}
bindLook('lkSize', 'size', Number); bindLook('lkO', 'o', v => v >= 100 ? undefined : v / 100);
bindLook('lkSa', 'sa', Number, 'That setting'); bindLook('lkSb', 'sb', Number, 'That setting');
bindLook('lkTa', 'ta', v => v / 100); bindLook('lkTb', 'tb', v => v / 100);
bindLook('lkSm', 'sm', Number); bindLook('lkWa', 'wa', Number);
bindLook('lkMi', 'mi', v => v / 100); bindLook('lkMf', 'mf', Number, 'That wave'); bindLook('lkMp', 'mp', v => v / 100);
['input', 'change'].forEach(ev => $('lkColor').addEventListener(ev, e => (ev === 'input' ? lookInput : lookChange)({ color: e.target.value })));
$('lkCap').addEventListener('change', e => lookChange({ cap: e.target.value === 'round' ? undefined : e.target.value }));
$('lkJoin').addEventListener('change', e => lookChange({ join: e.target.value === 'round' ? undefined : e.target.value }));
$('lkWf').addEventListener('change', e => lookChange({ wf: +e.target.value > 1 ? +e.target.value : undefined }));
$('lkWaAuto').addEventListener('click', () => lookChange({ wa: undefined }));
$('lkMo').addEventListener('change', e => { const id = e.target.value; lookChange({ mo: id || undefined, mi: undefined, ms: undefined, mf: undefined, mp: undefined }, id ? MOTIONS[id].name : ''); });
$('lkMs').addEventListener('change', e => lookChange({ ms: +e.target.value === 1 ? undefined : +e.target.value }));
for (const [v, label] of MS_OPTIONS) $('lkMs').append(mk('option', { value: v, text: label }));
$('lkReset').addEventListener('click', () => { if (lookChange(resetPatch())) toast(lookTargets().length ? 'Look reset. Colour and width kept' : 'Brush back to a plain line'); });
$('lkCopy').addEventListener('click', () => {
  const sel = lookTargets(); lookClip = lookPatch(sel.length ? sel[0] : brushProbe()); renderLook();
  toast(sel.length > 1 ? 'Look of the first selected stroke copied' : 'Look copied');
});
$('lkPaste').addEventListener('click', () => {
  if (!lookClip) return;
  if (lookTargets().length){ if (lookChange(lookClip, 'That look')) toast('Look pasted'); return; }
  setColor(lookClip.color); S.size = Math.max(1, Math.min(40, Math.round(lookClip.size))); $('size').value = S.size; $('sizeOut').value = S.size;
  lookSetBrush(lookClip); toast('Brush now paints with that look');
});
// The same element on every frame takes the look of the selected one. Only ever on request.
$('lkLinked').addEventListener('click', () => {
  lookEndLive();
  let layers = selLayers(), n = 0; const sel = selNow();
  for (const st of sel){ if (!st.k) continue; const res = restyleSelection(layers, new Set([st]), lookPatch(st), { linked: true }); res.layers.forEach((a, i) => { if (a !== layers[i].strokes){ n++; layers[i] = { ...layers[i], strokes: a }; } }); }
  if (!n){ toast('The other frames already look like this'); return; }
  if (applySel({ layers: layers.map(L => L.strokes), sel: new Set(sel) })) toast('Applied to the same element on every frame');
});

// ----- the style library -----
const stylePop = $('stylePop');
function styleTile(look, name, opts = {}){
  const cur = lookRead('sty', lookTargets().length ? lookTargets() : [brushProbe()]);
  const on = opts.id && cur.on && !cur.mixed && cur.v === opts.id;
  const tile = mk('div', { class: 'tile' + (on ? ' live on' : '') + (opts.id && lookStore.fav.includes(opts.id) ? ' faved' : '') });
  const cvs = mk('canvas', { 'aria-hidden': 'true' }); cvs._look = look;
  const pick = mk('button', { class: 'pick', role: 'radio', 'aria-checked': String(!!on), title: opts.hint || name, onclick: () => opts.pick() }, cvs, mk('span', { text: name }));
  const live = v => () => { tile.classList.toggle('live', v || tile.classList.contains('on')); if (!tile.classList.contains('live')) drawLookPreview(cvs, look, 0, { still: true }); };
  pick.addEventListener('pointerenter', live(true)); pick.addEventListener('pointerleave', live(false)); pick.addEventListener('focus', live(true)); pick.addEventListener('blur', live(false));
  tile.append(pick);
  // Touch: holding a tile does what its small corner button does (favourite a style, delete a preset).
  let held = 0, did = false;
  pick.addEventListener('pointerdown', e => { did = false; if (e.pointerType === 'mouse') return; held = setTimeout(() => { did = true; if (opts.id) toggleFav(opts.id); else if (opts.remove) opts.remove(); }, 520); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) pick.addEventListener(ev, () => clearTimeout(held));
  pick.addEventListener('click', e => { if (did){ e.stopImmediatePropagation(); e.preventDefault(); did = false; } }, true);
  pick.addEventListener('contextmenu', e => e.preventDefault());
  if (opts.id) tile.append(mk('button', { class: 'fav', 'aria-pressed': String(lookStore.fav.includes(opts.id)), title: lookStore.fav.includes(opts.id) ? 'Remove from favourites' : 'Add to favourites', 'aria-label': (lookStore.fav.includes(opts.id) ? 'Remove ' : 'Add ') + name + (lookStore.fav.includes(opts.id) ? ' from favourites' : ' to favourites'),
    onclick: () => toggleFav(opts.id), text: '★' }));
  if (opts.remove) tile.append(mk('button', { class: 'fav del', title: 'Delete this preset', 'aria-label': 'Delete preset ' + name, onclick: opts.remove, text: '×' }));
  return tile;
}
function toggleFav(id){
  const had = lookStore.fav.includes(id); lookStore.fav = had ? lookStore.fav.filter(x => x !== id) : [...lookStore.fav, id];
  saveLookStore(); renderStylePop(); toast(STYLES[id].name + (had ? ' removed from favourites' : ' added to favourites'));
}
function renderStylePop(){
  const body = $('styleBody'), keep = document.activeElement && body.contains(document.activeElement) ? document.activeElement.closest('.tile') : null, at = keep ? [...body.querySelectorAll('.tile')].indexOf(keep) : -1;
  body.textContent = '';
  // previews carry the motion in use, so a tile shows the combination you would get
  const cur = lookTargets().length ? lookTargets().find(LOOK_FITS.sty) || brushProbe() : brushProbe(), motion = { mo: cur.mo, mi: cur.mi, ms: cur.ms, mf: cur.mf, mp: cur.mp };
  const pickStyle = id => () => { lookChange({ sty: id === 'solid' ? undefined : id }, STYLES[id].name); renderStylePop(); };
  const group = (title, ids) => { if (!ids.length) return; const g = mk('div', { class: 'tiles', role: 'radiogroup', 'aria-label': title }); for (const id of ids) g.append(styleTile({ sty: id === 'solid' ? undefined : id, ...motion }, STYLES[id].name, { id, hint: STYLES[id].hint, pick: pickStyle(id) })); body.append(mk('h3', { class: 'look-h', text: title }), g); };
  group('Favourites', lookStore.fav);
  group('Basic', STYLE_IDS.filter(id => STYLES[id].group === 'basic'));
  group('Experimental', STYLE_IDS.filter(id => STYLES[id].group === 'exp'));
  if (lookStore.presets.length){
    const g = mk('div', { class: 'tiles' });
    lookStore.presets.forEach((p, i) => g.append(styleTile(p.look, p.name, { hint: 'Your preset: ' + p.name,
      pick: () => { lookChange({ ...resetPatch(), ...p.look }, p.name); renderStylePop(); toast((lookTargets().length ? 'Applied ' : 'Brush set to ') + p.name); },
      remove: async () => { if (!(await ask('Delete the preset "' + p.name + '"?'))) return; lookStore.presets.splice(lookStore.presets.indexOf(p), 1); saveLookStore(); renderStylePop(); } })));
    body.append(mk('h3', { class: 'look-h', text: 'Your presets' }), g);
  }
  body.querySelectorAll('.tile canvas').forEach(c => drawLookPreview(c, c._look, 0, { still: true }));
  if (at >= 0){ const t = body.querySelectorAll('.tile .pick')[at]; if (t) t.focus({ preventScroll: true }); }
}
const stylePopCtl = floatPop(stylePop, $('styleBtn'), { onOpen: () => { renderStylePop(); lookAnimate(true); const cur = stylePop.querySelector('.tile.on .pick') || stylePop.querySelector('.pick'); if (cur) cur.focus({ preventScroll: true }); }, onClose: () => lookAnimate(false) });
$('styleSave').addEventListener('click', async () => {
  const sel = lookTargets(), look = lookOf(sel.length ? sel[0] : brushProbe());
  if (!Object.keys(look).length){ toast('This is the plain line. Change something first, then save it'); return; }
  const name = await askText('Name this preset', STYLES[look.sty || 'solid'].name + (look.mo ? ' + ' + MOTIONS[look.mo].name : ''));
  if (!name || !name.trim()) return;
  if (lookStore.presets.length >= 24){ toast('24 presets is the limit. Delete one first'); return; }
  lookStore.presets.push({ name: name.trim().slice(0, 24), look }); saveLookStore(); renderStylePop(); toast('Preset saved');
});
$('styleReset').addEventListener('click', () => { lookChange(resetPatch()); renderStylePop(); toast(lookTargets().length ? 'Look reset. Colour and width kept' : 'Brush back to a plain line'); });
// Arrow keys move between tiles.
stylePop.addEventListener('keydown', e => {
  if (!/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
  const picks = [...stylePop.querySelectorAll('.pick')], i = picks.indexOf(document.activeElement); if (i < 0) return;
  e.preventDefault(); e.stopPropagation();
  const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -4 : 4; (picks[Math.max(0, Math.min(picks.length - 1, i + d))] || picks[i]).focus();
});
$('styleBtn').addEventListener('pointerenter', () => { $('styleBtn').classList.add('live'); if (!lookTimer) lookAnimate(true); });
$('styleBtn').addEventListener('pointerleave', () => { $('styleBtn').classList.remove('live'); if (stylePop.hidden) lookAnimate(false); drawLookPreview($('stylePrev'), $('stylePrev')._look || {}, 0, { still: true }); });
