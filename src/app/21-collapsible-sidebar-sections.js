// ---------- collapsible sidebar sections ----------
// Defaults: on phones only Color starts open (it sits right under the canvas); on wide screens Project, Export and Mint start collapsed.
// Each section's state is then remembered per browser.
const secSet = {};
{
  const KEY = 'chainpainter:sections:2', phone = matchMedia('(max-width:719px)').matches;
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch {}
  document.querySelectorAll('.sec[data-sec]').forEach(h => {
    const b = h.querySelector('.sec-t'), id = h.dataset.sec;
    const set = secSet[id] = (closed, store) => {
      h.classList.toggle('collapsed', closed); b.setAttribute('aria-expanded', String(!closed));
      if (store){ saved[id] = closed; try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {} fitCanvas(); }
    };
    set(typeof saved[id] === 'boolean' ? saved[id] : phone ? id !== 'color' : (id === 'project' || id === 'export' || id === 'mint'), false);
    b.addEventListener('click', () => set(!h.classList.contains('collapsed'), true));
    b.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); }); // keep Space from toggling playback
  });
}
function openSection(id){
  const h = document.querySelector('.sec[data-sec="' + id + '"]'); if (!h) return;
  if (isMobileShell()){ if (panelOpen !== id) setPanel(id); return; }
  secSet[id](false, true);
  h.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  h.classList.add('flash'); setTimeout(() => h.classList.remove('flash'), 1200);
}
