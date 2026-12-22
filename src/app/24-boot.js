// ---------- boot ----------
(async () => {
  let shared = null;
  if (location.hash.startsWith('#v=')){
    try { shared = await projectFromHash(); } catch {}
    if (!shared) toast('Could not open that link');
  }
  if (shared) enterView(shared); else if (!(await restore())) await freshProject();
  // Arriving from a gallery artwork whose artist allowed remixing: its project opens as a new project of yours.
  // Your current drawing was restored and saved first, and stays in Projects.
  const remixId = new URLSearchParams(location.search).get('remix');
  if (!shared && remixId){
    history.replaceState(null, '', location.pathname + location.hash);
    try {
      if (!/^\d{1,10}-0x[0-9a-f]{40}-\d{1,30}$/.test(remixId)) throw new Error('bad id');
      const res = await fetch('/api/gallery/source?id=' + remixId); if (!res.ok) throw new Error('no source');
      const obj = await res.json();   // checked and rebuilt by loadProject like any imported file
      await leaveProject(); openAsNew(obj);
      if (S.name && !/\(remix\)$/.test(S.name)){ S.name = (S.name + ' (remix)').slice(0, 80); $('tokName').value = S.name; autosave(); }
      resetHistory(); fitCanvas(); toast('Remixing as a new project. Your own drawings are in Projects');
    } catch { toast('That artwork cannot be remixed'); }
  }
  document.documentElement.classList.remove('booting');
  window.__cpReady = true;
  wake();
})();
