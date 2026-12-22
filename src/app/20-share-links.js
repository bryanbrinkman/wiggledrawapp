// ---------- share links ----------
// The whole project is deflated and base64url-encoded into the URL fragment: #v=1.<data> (1 = deflate-raw,
// 0 = plain). Nothing leaves the browser; the link doubles as a backup and can be remixed by anyone.
const b64u = {
  enc: bytes => { let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  dec: str => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)),
};
async function pipe(bytes, stream){ const w = stream.writable.getWriter(); w.write(bytes).catch(() => {}); w.close().catch(() => {}); return new Uint8Array(await new Response(stream.readable).arrayBuffer()); }
async function shareURL(){
  const raw = utf8(projectJSON());
  let payload;
  try { payload = '1.' + b64u.enc(await pipe(raw, new CompressionStream('deflate-raw'))); }
  catch { payload = '0.' + b64u.enc(raw); }
  return location.href.split('#')[0] + '#v=' + payload;
}
async function projectFromHash(){
  const m = location.hash.match(/^#v=([01])\.([A-Za-z0-9_-]+)$/); if (!m) return null;
  let bytes = b64u.dec(m[2]);
  if (m[1] === '1') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(bytes));
}
// The link is rebuilt in the background after each change so a tap on Copy link can usually write it instantly.
let shareCache = { json: null, url: null }, shareT = null;
function refreshShareCache(){
  clearTimeout(shareT);
  shareT = setTimeout(() => { const json = projectJSON(); shareURL().then(url => { if (projectJSON() === json) shareCache = { json, url }; }).catch(() => {}); }, 500);
}
function copyLink(){
  if (!totalStrokes()){ toast('Draw something first'); return; }
  const fresh = shareCache.url && shareCache.json === projectJSON();
  copyText(fresh ? shareCache.url : shareURL(), u => 'Link copied (' + fmtKB(u.length) + ')', 'Share link');
}
$('share').addEventListener('click', copyLink);
$('vshare').addEventListener('click', copyLink);
// Native share sheet where the browser has one (iPad, iPhone, Android, some desktops). The sheet includes Copy.
async function shareNative(){
  if (!totalStrokes()){ toast('Draw something first'); return; }
  const fresh = shareCache.url && shareCache.json === projectJSON();
  const url = fresh ? shareCache.url : await shareURL();
  try { await navigator.share({ title: tokenName() + ' · ChainPainter', url }); }
  catch (err) { if (!err || err.name !== 'AbortError') copyText(url, u => 'Link copied (' + fmtKB(u.length) + ')', 'Share link'); }
}
if (navigator.share){ document.querySelectorAll('.native').forEach(b => { b.hidden = false; b.addEventListener('click', shareNative); }); }
$('vdownload').addEventListener('click', () => $('download').click());
$('vplay').addEventListener('click', () => { $('play').click(); $('vplay').textContent = $('play').textContent; });
$('remix').addEventListener('click', async () => {
  let saved = null; try { saved = JSON.parse(localStorage.getItem('chainpainter:project')); } catch {}
  const hasWork = saved && Array.isArray(saved.layers) && saved.layers.some(L => L.strokes && L.strokes.length);
  if (hasWork && !(await ask('Open this drawing in the editor? It replaces the drawing saved in this browser.'))) return;
  viewing = false; document.body.classList.remove('view');
  history.replaceState(null, '', location.href.split('#')[0]);
  document.title = 'ChainPainter'; $('tagline').textContent = TAGLINE;
  autosave(); fitCanvas(); toast('Remixing — this is your drawing now');
});
function enterView(obj){
  viewing = true; document.body.classList.add('view');
  loadProject(obj);
  const t = S.name && S.name !== 'untitled' ? S.name : 'Untitled';
  $('vtitle').textContent = t; document.title = t + ' · ChainPainter'; $('tagline').textContent = 'a shared drawing';
  $('vplay').textContent = $('play').textContent;
  shareCache = { json: projectJSON(), url: location.href };
  fitCanvas();
}
window.addEventListener('hashchange', () => { if (location.hash.startsWith('#v=')) location.reload(); });
