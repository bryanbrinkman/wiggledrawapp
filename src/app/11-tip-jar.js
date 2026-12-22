// ---------- tip jar ----------
{
  const v = $('tipVeil');
  const close = () => v.classList.remove('open');
  $('tipBtn').addEventListener('click', () => { v.classList.add('open'); setTimeout(() => $('tipClose').focus(), 0); });
  $('tipClose').addEventListener('click', close);
  v.addEventListener('click', e => { if (e.target === v) close(); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && v.classList.contains('open')){ e.stopPropagation(); close(); } }, true);
  v.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => copyText(b.dataset.copy, t => 'Copied ' + t, 'Copy this')));
}
const askText = (msg, def) => dialog(msg, true, def);
