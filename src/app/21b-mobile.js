// ---------- phone and tablet shell ----------
// On small screens the sidebar sections become sheets opened from a row of tabs, above a bottom toolbar (see the
// "phones and small tablets" block in styles.css). The same markup serves both layouts.
// The wide layout (canvas left, sidebar right) needs a landscape window at least 960 px wide. Everything else, phones
// in either orientation, tablets held upright, a narrow desktop window, gets the shell.
const mqWide = matchMedia('(min-width:960px) and (min-aspect-ratio:1/1)'), mqShort = matchMedia('(pointer:coarse) and (max-height:540px)');
document.querySelectorAll('.sec[data-sec]').forEach(h => {   // tag every section's content with its tab
  for (let n = h.nextElementSibling; n && !n.matches('.sec'); n = n.nextElementSibling){ n.classList.add('mpanel'); n.dataset.panel = h.dataset.sec; }
});
const symHome = $('symPop').parentNode;
let panelOpen = null;
function setPanel(id){
  panelOpen = id && panelOpen !== id ? id : null;
  document.querySelectorAll('.mpanel').forEach(p => p.classList.toggle('open', p.dataset.panel === panelOpen));
  document.querySelectorAll('.mtab').forEach(t => t.setAttribute('aria-pressed', String(t.dataset.panel === panelOpen)));
  if (panelOpen) openSymPop(false);
}
document.querySelectorAll('.mtab').forEach(t => t.addEventListener('click', () => setPanel(t.dataset.panel)));
// Touching the canvas area puts the open sheet away; the touch still draws.
cv.parentElement.addEventListener('pointerdown', () => { if (panelOpen) setPanel(null); }, true);
function syncShell(){
  const on = !mqWide.matches || mqShort.matches, land = on && window.innerWidth > window.innerHeight && window.innerHeight <= 540, b = document.body.classList;
  if (on === b.contains('mobile') && land === b.contains('land')) return false;
  b.toggle('mobile', on); b.toggle('land', land);
  // WebKit, which every browser on iPhone and iPad uses, clips a fixed-position element to a scrolling ancestor, and
  // the shell's toolbar scrolls. So in the shell the symmetry panel sits directly in <body>, where nothing can clip it.
  // On the wide layout it goes back under the toolbar.
  const pop = $('symPop'), home = on ? document.body : symHome; if (pop.parentNode !== home) home.appendChild(pop);
  if (!on) setPanel(null);
  return true;
}
syncShell();
const reshell = () => { if (syncShell()) fitCanvas(); };
window.addEventListener('resize', reshell);
if (mqWide.addEventListener){ mqWide.addEventListener('change', reshell); mqShort.addEventListener('change', reshell); }
if (window.visualViewport) window.visualViewport.addEventListener('resize', () => fitCanvas());   // browser bars sliding in and out
const isMobileShell = () => document.body.classList.contains('mobile');
