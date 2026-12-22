// ---------- full screen ----------
const fsRoot = document.documentElement;
const fsSupported = !!(fsRoot.requestFullscreen || fsRoot.webkitRequestFullscreen);
function toggleFullscreen(){
  const active = document.fullscreenElement || document.webkitFullscreenElement;
  if (active) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else Promise.resolve().then(() => (fsRoot.requestFullscreen || fsRoot.webkitRequestFullscreen).call(fsRoot)).catch(() => toast('Full screen is not available here'));
}
if (!fsSupported) document.querySelectorAll('.fs').forEach(b => { b.style.display = 'none'; });
document.querySelectorAll('.fs').forEach(b => b.addEventListener('click', toggleFullscreen));
function syncFsButtons(){ const on = !!(document.fullscreenElement || document.webkitFullscreenElement); document.querySelectorAll('.fs').forEach(b => { b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Exit full screen (F)' : 'Full screen (F)'; }); requestAnimationFrame(fitCanvas); }
document.addEventListener('fullscreenchange', syncFsButtons); document.addEventListener('webkitfullscreenchange', syncFsButtons);
window.addEventListener('resize', fitCanvas);
