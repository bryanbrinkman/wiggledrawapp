// ---------- tool controls ----------
function setTool(t){
  const b = document.querySelector('.tool[data-tool="' + t + '"]'); if (!b) return;
  document.querySelectorAll('.tool[data-tool]').forEach(x => x.setAttribute('aria-pressed', 'false'));
  b.setAttribute('aria-pressed', 'true'); S.tool = t; cv.dataset.tool = t; cv.style.cursor = ''; renderSel(); requestDraw();
}
document.querySelectorAll('.tool[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
const pal = $('palette');
// Colours the user added with the + swatch; kept in this browser.
let CUSTOM = []; try { CUSTOM = JSON.parse(localStorage.getItem('chainpainter:swatches') || '[]').filter(c => /^#[0-9a-f]{6}$/i.test(c)); } catch {}
const saveCustom = () => { try { localStorage.setItem('chainpainter:swatches', JSON.stringify(CUSTOM)); } catch {} };
function renderPalette(){
  pal.innerHTML = '';
  const mk = (c, cls) => {
    const b = document.createElement('button'); b.className = 'swatch' + cls; b.style.background = c; b.dataset.color = c; b.title = c;
    b.setAttribute('aria-pressed', c === S.color ? 'true' : 'false');
    b.addEventListener('click', () => { if (!b.dataset.held) pickColor(c); delete b.dataset.held; });
    pal.appendChild(b); return b;
  };
  PALETTE.forEach(c => mk(c, ''));
  PASTELS.forEach(c => mk(c, ' pastel'));
  CUSTOM.forEach(c => {
    const b = mk(c, ' custom'); b.title = c + ' · hold, right-click or press Delete to remove';
    let t = null;
    const remove = () => { CUSTOM = CUSTOM.filter(x => x !== c); saveCustom(); renderPalette(); toast('Removed ' + c); };
    b.addEventListener('pointerdown', () => { t = setTimeout(() => { b.dataset.held = '1'; remove(); }, 600); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => clearTimeout(t)));
    b.addEventListener('contextmenu', e => { e.preventDefault(); clearTimeout(t); remove(); });
    b.addEventListener('keydown', e => { if (e.key === 'Delete' || e.key === 'Backspace'){ e.preventDefault(); remove(); } });   // the keyboard way to remove it
  });
  const add = document.createElement('button'); add.className = 'swatch add'; add.textContent = '+'; add.title = 'Add a colour to the palette'; add.setAttribute('aria-label', 'Add a colour to the palette');
  add.addEventListener('click', () => $('addColor').click());
  pal.appendChild(add);
  const inp = document.createElement('input'); inp.type = 'color'; inp.id = 'addColor'; inp.value = S.color; inp.tabIndex = -1; inp.className = 'hiddenpick'; inp.setAttribute('aria-label', 'New palette colour');
  inp.addEventListener('change', e => addSwatch(e.target.value));
  pal.appendChild(inp);
}
function addSwatch(c){
  c = c.toLowerCase();
  if (![...PALETTE, ...PASTELS, ...CUSTOM].includes(c)){ CUSTOM.push(c); saveCustom(); renderPalette(); toast('Added ' + c + ' to the palette'); }
  else if (PASTELS.includes(c) && !document.body.classList.contains('pastels')) setPastels(true);
  setColor(c);
}
renderPalette();
