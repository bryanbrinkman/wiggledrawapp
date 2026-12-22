// ---------- boot ----------
(async () => {
  let shared = null;
  if (location.hash.startsWith('#v=')){
    try { shared = await projectFromHash(); } catch {}
    if (!shared) toast('Could not open that link');
  }
  if (shared) enterView(shared); else if (!(await restore())) await freshProject();
  window.__cpReady = true;
  requestAnimationFrame(loop);
})();
