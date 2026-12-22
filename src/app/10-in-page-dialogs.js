// ---------- in-page dialogs (styled to match the app; also work where native confirm/prompt are blocked) ----------
function dialog(msg, withInput, def){
  return new Promise(res => {
    const v = $('veil'), inp = $('dlgIn');
    $('dlgMsg').textContent = msg; inp.style.display = withInput ? 'block' : 'none'; inp.value = def || '';
    v.classList.add('open');
    const done = ok => { v.classList.remove('open'); $('dlgOk').onclick = $('dlgNo').onclick = null; inp.onkeydown = null; res(ok ? (withInput ? inp.value : true) : (withInput ? null : false)); };
    $('dlgOk').onclick = () => done(true); $('dlgNo').onclick = () => done(false);
    v.onclick = e => { if (e.target === v) done(false); };
    inp.onkeydown = e => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
    setTimeout(() => (withInput ? inp : $('dlgOk')).focus(), 0);
  });
}
const ask = msg => dialog(msg, false);
// A larger panel for lists and previews (projects, export preview, shortcuts). build(body, close) fills it.
// Escape or a click outside closes it, and focus goes back to whatever opened it.
let sheetClose = null;
function openSheet(title, build, { wide = false } = {}){
  if (sheetClose) sheetClose();
  const v = $('sheet'), body = $('sheetBody'), opener = document.activeElement;
  $('sheetTitle').textContent = title; body.textContent = ''; v.firstElementChild.classList.toggle('xwide', wide); v.classList.add('open');
  const close = () => { if (sheetClose !== close) return; sheetClose = null; v.classList.remove('open'); body.textContent = ''; window.removeEventListener('keydown', key, true); if (opener && opener.focus) opener.focus({ preventScroll: true }); };
  const key = e => {
    if ($('veil').classList.contains('open')) return;   // a question on top of the sheet gets the keys first
    if (e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab'){   // keep focus inside the panel
      const f = [...v.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent !== null);
      if (!f.length) return; const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    }
  };
  sheetClose = close; window.addEventListener('keydown', key, true);
  $('sheetClose').onclick = close; v.onclick = e => { if (e.target === v) close(); };
  setTimeout(() => (body.querySelector('[data-focus]') || $('sheetClose')).focus({ preventScroll: true }), 0);   // a sheet may name the field to start in
  Promise.resolve(build(body, close)).catch(err => { body.textContent = (err && err.message) || 'Something went wrong'; });
  return close;
}
// Clipboard writes must happen inside the user's tap on WebKit (Safari, and every browser on iPad/iPhone).
// Order of attempts: a string is written synchronously; a pending value goes through ClipboardItem with a
// promise, which WebKit accepts; otherwise await it and try writeText; if all fail, show a dialog whose
// Copy button writes inside its own click.
// Old-style copy through a selected textarea. Synchronous, and the one path that works on iOS
// WebViews (Chrome and Safari on iPad/iPhone) where the async clipboard API can silently fail.
// iOS gotchas handled here: a read-only field cannot be selected by script (the copy then "succeeds"
// with nothing in it), the selection must be made with a Range, and we also hand the text to the copy
// event directly so the right bytes go out whatever the selection ended up being.
function legacyCopy(text){
  let ta = null, onCopy = null;
  try {
    ta = document.createElement('textarea');
    ta.value = text; ta.contentEditable = 'true'; ta.spellcheck = false; ta.setAttribute('aria-hidden', 'true');
    ta.style.cssText = 'position:fixed;top:0;left:0;width:2px;height:2px;opacity:0;font-size:16px;border:0;padding:0;';
    document.body.appendChild(ta);
    let handled = false;
    onCopy = e => { try { e.clipboardData.setData('text/plain', text); e.preventDefault(); handled = true; } catch {} };
    document.addEventListener('copy', onCopy, true);
    ta.focus({ preventScroll: true });
    const range = document.createRange(); range.selectNodeContents(ta);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    ta.setSelectionRange(0, text.length);
    const ok = !!(document.execCommand && document.execCommand('copy'));
    sel.removeAllRanges();
    return ok || handled;
  } catch { return false; }
  finally { if (onCopy) document.removeEventListener('copy', onCopy, true); if (ta) ta.remove(); }
}
const IOS_LIKE = /iP(ad|hone|od)/.test(navigator.platform) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
async function copyText(value, okMsg, label){
  const write = async () => {
    if (typeof value === 'string'){
      // On iOS the legacy path is the reliable one, so try it first there; elsewhere prefer the async API.
      if (IOS_LIKE && legacyCopy(value)) return value;
      if (navigator.clipboard && navigator.clipboard.writeText){ try { await navigator.clipboard.writeText(value); return value; } catch {} }
      if (legacyCopy(value)) return value;
      throw new Error('copy failed');
    }
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write){
      try {
        const item = new ClipboardItem({ 'text/plain': value.then(t => new Blob([t], { type: 'text/plain' })) });
        await navigator.clipboard.write([item]); return value;
      } catch {}
    }
    const text = await value;
    if (navigator.clipboard && navigator.clipboard.writeText){ try { await navigator.clipboard.writeText(text); return text; } catch {} }
    if (legacyCopy(text)) return text;
    throw new Error('copy failed');
  };
  try { const t = await write(); toast(okMsg(t)); return true; }
  catch { copyDialog(await value, label); return false; }
}
function copyDialog(text, label){
  const v = $('veil'), inp = $('dlgIn');
  $('dlgMsg').textContent = label; inp.style.display = 'block'; inp.value = text; inp.readOnly = false; inp.oninput = () => { inp.value = text; };
  $('dlgOk').textContent = 'Copy'; v.classList.add('open');
  const done = () => { v.classList.remove('open'); $('dlgOk').textContent = 'OK'; inp.oninput = null; $('dlgOk').onclick = $('dlgNo').onclick = null; v.onclick = null; inp.onkeydown = null; };
  $('dlgOk').onclick = () => {
    // Runs inside the button's own tap: the selection-based copy first (reliable on iOS), then the async API.
    if (legacyCopy(text)){ toast('Copied'); done(); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => { toast('Copied'); done(); }, () => toast('Long-press the text, Select All, then Copy'));
    else toast('Long-press the text, Select All, then Copy');
  };
  $('dlgNo').onclick = done; v.onclick = e => { if (e.target === v) done(); }; inp.onkeydown = e => { if (e.key === 'Escape') done(); };
  setTimeout(() => { inp.focus(); try { inp.setSelectionRange(0, text.length); } catch {} }, 0);
}
const SHORTCUTS = [
    ['Tools', [['P', 'Pencil'], ['L', 'Line'], ['R', 'Rectangle'], ['O', 'Ellipse'], ['E', 'Eraser'], ['G', 'Fill bucket'], ['V', 'Select'], ['M', 'Move layer']]],
    ['Select tool', [['Click', 'Select a stroke (or its group)'], ['Drag', 'Marquee or lasso around strokes'], ['Shift click', 'Add to or remove from the selection'], ['Ctrl/⌘ A', 'Select all on the layer'], ['Arrows', 'Nudge 1 px (Shift: 10 px)'], ['Delete', 'Delete the selection'], ['Ctrl/⌘ D', 'Duplicate'], ['Ctrl/⌘ C / X / V', 'Copy, cut, paste'], ['Ctrl/⌘ G', 'Group (Shift: ungroup)'], ['Ctrl/⌘ ] / [', 'Bring forward / send backward'], ['Shift while dragging', 'Move straight, scale freely, rotate in 15° steps'], ['Alt while scaling', 'Scale about the centre'], ['Esc', 'Cancel, or let go of the selection']]],
    ['Drawing', [['[  ]', 'Brush size'], ['Y', 'Symmetry on / off'], ['Pinch / Ctrl+scroll', 'Zoom the canvas'], ['Ctrl/⌘ Z', 'Undo'], ['Shift Ctrl/⌘ Z', 'Redo'], ['Arrows', 'Nudge layer (Move tool)'], ['Shift Arrows', 'Nudge 10 px']]],
    ['Frames', [[', .', 'Previous / next frame (frame-by-frame)']]],
    ['App', [['Space', 'Play / pause'], ['Ctrl/⌘ S', 'Save project'], ['F', 'Full screen'], ['?', 'This list (it has a search box)']]],
    ['Touch and stylus', [['Two-finger tap', 'Undo'], ['Three-finger tap', 'Redo'], ['Pinch', 'Zoom the canvas'], ['Two-finger drag', 'Pan the canvas'], ['Finger drag in pen-only mode', 'Pan, so only the stylus draws'], ['Long press a colour you added', 'Remove it from the palette (keyboard: Delete)'], ['Tab strip', 'Open a panel; tap it again or press Esc to close']]],
  ];
// The shortcut reference: every shortcut and gesture in one list, with a search box that filters as you type.
function showHelp(){
  openSheet('Shortcuts', body => {
    const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const q = mk('input', 'keysearch'); q.type = 'search'; q.id = 'keySearch'; q.placeholder = 'Search, e.g. undo or zoom'; q.setAttribute('aria-label', 'Search shortcuts'); q.autocomplete = 'off'; q.spellcheck = false; q.setAttribute('enterkeyhint', 'search');
    const count = mk('div', 'hint'); count.id = 'keyCount'; count.setAttribute('aria-live', 'polite');
    const list = mk('div', 'keys'); list.id = 'keyList';
    const rows = [], heads = [];
    for (const [h, items] of SHORTCUTS){
      const head = mk('div', 'h', h); heads.push(head); list.append(head);
      for (const [k, t] of items){ const kb = mk('kbd', '', k), sp = mk('span', '', t); list.append(kb, sp); rows.push({ head, kb, sp, hay: (h + ' ' + k + ' ' + t).toLowerCase() }); }
    }
    const apply = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean), live = new Set(); let n = 0;
      for (const r of rows){ const ok = words.every(w => r.hay.includes(w)); r.kb.hidden = r.sp.hidden = !ok; if (ok){ n++; live.add(r.head); } }
      for (const h of heads) h.hidden = !live.has(h);
      count.textContent = !words.length ? rows.length + ' shortcuts and gestures' : n ? n + ' of ' + rows.length + ' match' : 'Nothing matches “' + q.value.trim() + '”. Try a tool name, or an action such as undo.';
    };
    q.dataset.focus = '1'; q.addEventListener('input', apply); body.append(q, count, list); apply();
  });
}
$('help').addEventListener('click', showHelp);
