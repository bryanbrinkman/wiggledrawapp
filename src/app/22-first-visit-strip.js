// ---------- first-visit strip: Draw → Export → Mint ----------
{
  const KEY = 'chainpainter:intro', intro = $('intro');
  let seen = false; try { seen = localStorage.getItem(KEY) === '1'; } catch {}
  intro.hidden = seen;
  $('introX').addEventListener('click', () => { intro.hidden = true; try { localStorage.setItem(KEY, '1'); } catch {} fitCanvas(); });
  intro.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => openSection(b.dataset.go)));
}
