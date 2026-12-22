// ChainPainter gallery: the list at /gallery and the page of one artwork. No wallet, no dependencies.
// Everything from the API is placed in the page as text or as an <img> source; nothing is ever inserted as markup.
(() => {
'use strict';
const $ = id => document.getElementById(id);
function mk(tag, attrs, ...kids){
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})){ if (v == null || v === false) continue; if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v); }
  for (const kid of kids) if (kid != null) n.append(kid);
  return n;
}
const short = a => a.slice(0, 6) + '…' + a.slice(-4);
const dateOf = t => t ? new Date(t * 1000).toISOString().slice(0, 10) : 'date unknown';
const safeHttp = u => typeof u === 'string' && /^https:\/\//.test(u) ? u : null;
const localImage = u => typeof u === 'string' && /^\/api\/gallery\/image\?id=[0-9a-z-]+&v=\d+$/.test(u) ? u : null;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let prefs = {}; try { prefs = JSON.parse(localStorage.getItem('chainpainter:gallery') || '{}') || {}; } catch { /* defaults */ }
const savePrefs = () => { try { localStorage.setItem('chainpainter:gallery', JSON.stringify(prefs)); } catch { /* private mode */ } };
const paused = () => prefs.still === undefined ? reduced.matches : !!prefs.still;
async function api(op, params, init){
  const res = await fetch('/api/gallery/' + op + (params ? '?' + new URLSearchParams(params) : ''), init);
  let body = null; try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok){ const e = new Error((body && body.message) || 'The gallery could not be reached.'); e.status = res.status; e.code = body && body.error; throw e; }
  return body;
}

// ----- full-screen viewer -----
function lightbox(src, alt){
  const opener = document.activeElement;
  const close = () => { box.remove(); document.removeEventListener('keydown', key, true); if (opener && opener.focus) opener.focus(); };
  const key = e => { if (e.key === 'Escape'){ e.preventDefault(); close(); } else if (e.key === 'Tab'){ e.preventDefault(); x.focus(); } };
  const x = mk('button', { type: 'button', text: 'Close', onclick: close });
  const box = mk('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': alt, onclick: e => { if (e.target === box) close(); } }, mk('img', { src, alt }), x);
  document.body.append(box); document.addEventListener('keydown', key, true); x.focus();
  if (box.requestFullscreen) box.requestFullscreen().catch(() => {});   // the overlay already fills the window if this is refused
  box.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && box.isConnected) close(); });
}
async function shareLink(url, title, say){
  try { if (navigator.share){ await navigator.share({ title, url }); return; } } catch (e){ if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); say('Link copied'); } catch { say(url); }
}

// ----- one artwork -----
function artPage(){
  const img = $('art'), still = $('still'), say = t => { $('msg').textContent = t; };
  if (!img) return;
  const base = img.getAttribute('src'), apply = () => { const want = still.checked ? base + '&still=1' : base; if (img.getAttribute('src') !== want) img.setAttribute('src', want); };
  still.checked = paused(); apply();
  still.addEventListener('change', () => { prefs.still = still.checked; savePrefs(); apply(); });
  img.addEventListener('error', () => { say('The image could not be loaded. It is still on-chain: use the token link.'); }, { once: true });
  $('full').addEventListener('click', () => lightbox(img.getAttribute('src'), img.alt));
  const share = $('share'); share.addEventListener('click', () => shareLink(share.dataset.url, share.dataset.title, say));
}

// ----- the list -----
function listPage(){
  const grid = $('grid'), state = $('state'), more = $('more'), form = $('filters'), count = $('count');
  const url = new URL(location.href), adminMode = url.searchParams.has('admin');
  const view = { q: url.searchParams.get('q') || '', sort: url.searchParams.get('sort') || 'recent', chain: url.searchParams.get('chain') || '', platform: url.searchParams.get('platform') || '', seed: String(Math.floor(Math.random() * 1e9)) };
  let next = null, loading = false, run = 0, token = null;
  try { token = adminMode ? sessionStorage.getItem('chainpainter:admin') : null; } catch { /* no storage */ }
  $('q').value = view.q; $('sort').value = view.sort; if ($('sort').value !== view.sort) view.sort = $('sort').value = 'recent'; $('platform').value = view.platform; $('still').checked = paused();

  // Cards animate only while on screen: a card off screen (or with animations paused) shows a still first frame.
  const watch = 'IntersectionObserver' in window ? new IntersectionObserver(entries => { for (const e of entries){ e.target.dataset.on = e.isIntersecting ? '1' : ''; setSrc(e.target); } }, { rootMargin: '150px' }) : null;
  function setSrc(img){
    const base = img.dataset.src; if (!base) return;
    const want = img.dataset.anim && img.dataset.on && !paused() ? base : base + '&still=1';
    if (img.getAttribute('src') !== want) img.setAttribute('src', want);
  }
  function card(it){
    const who = it.ens || short(it.artist), src = localImage(it.image), href = '/gallery/' + encodeURIComponent(it.id);
    const img = mk('img', { alt: '', loading: 'lazy', decoding: 'async', width: it.w, height: it.h, 'data-src': src, 'data-anim': it.animated ? '1' : null });
    const pic = mk('div', { class: 'pic', style: 'aspect-ratio:' + (Number(it.w) || 1) + '/' + (Number(it.h) || 1) }, img);
    img.addEventListener('error', () => { pic.classList.add('broken'); img.remove(); }, { once: true });
    if (src){ if (watch) watch.observe(img); else { img.dataset.on = '1'; setSrc(img); } } else pic.classList.add('broken');
    const line = mk('p', { class: 'line' }, mk('span', { text: it.platform }), mk('span', { text: it.chain }), mk('span', { text: dateOf(it.mintedAt) }), mk('span', { text: 'on-chain', title: 'Image and metadata are stored fully on-chain (' + (it.bytes / 1024).toFixed(1) + ' KB)' }));
    if (it.testnet) line.append(mk('span', { class: 'badge', text: 'testnet' }));
    if (it.featured) line.append(mk('span', { class: 'badge feat', text: 'featured' }));
    if (it.hidden) line.append(mk('span', { class: 'badge hid', text: 'hidden' }));
    const tokenLink = safeHttp(it.marketUrl) || safeHttp(it.tokenUrl);
    if (tokenLink) line.append(mk('a', { href: tokenLink, target: '_blank', rel: 'noopener noreferrer', text: 'token ↗', 'aria-label': 'Token page for ' + it.title }));
    const li = mk('li', { class: 'card' }, pic,
      mk('div', { class: 'tools' }, mk('button', { type: 'button', text: '⛶', title: 'View full screen', 'aria-label': 'View ' + it.title + ' full screen', onclick: () => src && lightbox(paused() ? src + '&still=1' : src, it.title + ' by ' + who) })),
      mk('div', { class: 'meta' }, mk('h2', {}, mk('a', { href, text: it.title })), mk('p', { class: 'who', text: 'by ' + who, title: it.artist }), line));
    if (adminMode && tokenOK()) li.append(modRow(it));
    return li;
  }
  const skeleton = () => mk('li', { class: 'card skel', 'aria-hidden': 'true' }, mk('div', { class: 'pic' }), mk('div', { class: 'meta' }, mk('div', { class: 'bar' }), mk('div', { class: 'bar s' })));
  function show(kind, title, text, action){
    state.hidden = false; state.replaceChildren(mk('h2', { text: title }), mk('p', { text }), action || mk('a', { class: 'btn primary', href: '/', text: 'Create your own' })); state.dataset.kind = kind;
  }
  function syncURL(){
    const p = new URLSearchParams(); for (const k of ['q', 'sort', 'chain', 'platform']) if (view[k] && !(k === 'sort' && view[k] === 'recent')) p.set(k, view[k]); if (adminMode) p.set('admin', '');
    history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p.toString().replace(/admin=$/, 'admin') : ''));
  }
  const tokenOK = () => !!token;
  async function load(reset){
    if (loading && !reset) return;
    const mine = ++run; loading = true; more.hidden = true;
    if (reset){ next = null; state.hidden = true; grid.replaceChildren(...Array.from({ length: 8 }, skeleton)); grid.setAttribute('aria-busy', 'true'); count.textContent = 'Loading…'; }
    try {
      const query = { ...view, limit: '24', cursor: reset ? '0' : next };
      const data = adminMode && tokenOK() ? await api('admin', null, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ action: 'list', query }) }) : await api('list', query);
      if (mine !== run) return;
      if (reset) grid.replaceChildren();
      grid.append(...data.items.map(card)); next = data.next; more.hidden = !next;
      const s = data.stats; $('stats').replaceChildren(mk('b', { text: s.artworks.toLocaleString() }), ' ' + (s.artworks === 1 ? 'artwork' : 'artworks') + ' by ', mk('b', { text: s.artists.toLocaleString() }), ' ' + (s.artists === 1 ? 'artist' : 'artists') + '.');
      const sel = $('chain'); if (sel.options.length === 1){ for (const c of data.chains) sel.append(mk('option', { value: String(c.id), text: c.name + (c.testnet ? ' (testnet)' : '') })); if (data.chains.some(c => c.testnet) && data.chains.some(c => !c.testnet)) sel.append(mk('option', { value: 'mainnet', text: 'Mainnets only' }), mk('option', { value: 'testnet', text: 'Testnets only' })); sel.value = view.chain; if (sel.value !== view.chain) view.chain = ''; }
      const filtered = view.q || view.chain || view.platform;
      count.textContent = data.total ? (filtered ? data.total.toLocaleString() + (data.total === 1 ? ' artwork matches' : ' artworks match') : '') : '';
      if (!data.total){
        if (filtered) show('none', 'Nothing matches', 'No artwork fits that search or filter.', mk('button', { type: 'button', text: 'Clear filters', onclick: () => { view.q = view.chain = view.platform = ''; $('q').value = ''; $('chain').value = ''; $('platform').value = ''; syncURL(); load(true); } }));
        else show('empty', 'No artworks yet', 'Nothing has been minted into the gallery so far. Draw something, mint it, and it will be the first one here.');
      }
    } catch (e){
      if (mine !== run) return;
      if (reset){
        grid.replaceChildren(); count.textContent = '';
        if (e.status === 503) show('off', 'The gallery is not open yet', 'It has not been connected to its datastore. The editor and minting work as usual.');
        else if (e.status === 401){ token = null; try { sessionStorage.removeItem('chainpainter:admin'); } catch { /* fine */ } show('error', 'Not signed in', 'That moderation token was not accepted.', mk('button', { type: 'button', text: 'Try again', onclick: () => location.reload() })); }
        else show('error', 'The gallery could not be loaded', e.message, mk('button', { type: 'button', text: 'Try again', onclick: () => load(true) }));
      } else { more.hidden = false; count.textContent = 'Could not load more. ' + e.message; }
    } finally { if (mine === run){ loading = false; grid.removeAttribute('aria-busy'); grid.dataset.loaded = String(mine); } }
  }
  let typing = 0;
  const changed = () => { view.q = $('q').value.trim(); view.sort = $('sort').value; view.chain = $('chain').value; view.platform = $('platform').value; $('shuffle').hidden = view.sort !== 'random'; syncURL(); load(true); };
  $('q').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(changed, 300); });
  for (const id of ['sort', 'chain', 'platform']) $(id).addEventListener('change', changed);
  form.addEventListener('submit', e => { e.preventDefault(); clearTimeout(typing); changed(); });
  $('shuffle').addEventListener('click', () => { view.seed = String(Math.floor(Math.random() * 1e9)); load(true); });
  $('shuffle').hidden = view.sort !== 'random';
  $('still').addEventListener('change', () => { prefs.still = $('still').checked; savePrefs(); grid.querySelectorAll('img[data-src]').forEach(setSrc); });
  more.addEventListener('click', () => load(false));
  if ('IntersectionObserver' in window) new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && next && !loading) load(false); }, { rootMargin: '600px' }).observe($('sentinel'));

  // ----- moderation (only with ?admin and the token; the server checks it on every call) -----
  const act = (body) => api('admin', null, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  function modRow(it){
    const b = (label, action, sure) => mk('button', { type: 'button', text: label, onclick: async () => { if (sure && !window.confirm(sure)) return; try { await act({ action, id: it.id }); load(true); } catch (e){ window.alert(e.message); } } });
    return mk('div', { class: 'mod' }, it.hidden ? b('Unhide', 'unhide') : b('Hide', 'hide'), it.featured ? b('Unfeature', 'unfeature') : b('Feature', 'feature'), it.thumb ? b('Drop preview', 'dropThumb') : null, it.remix ? b('Drop remix', 'dropRemix') : null,
      b('Remove', 'remove', 'Remove this artwork from the gallery? The token itself is not affected.'));
  }
  function adminPanel(){
    const panel = $('admin'); panel.hidden = false;
    if (!tokenOK()){
      const input = mk('input', { type: 'password', id: 'adminToken', autocomplete: 'off', 'aria-label': 'Moderation token' });
      panel.replaceChildren(mk('h2', { text: 'Moderation' }), mk('div', { class: 'row' }, mk('label', { class: 'f grow' }, mk('span', { text: 'Token' }), input),
        mk('button', { type: 'button', text: 'Sign in', onclick: () => { token = input.value.trim(); try { sessionStorage.setItem('chainpainter:admin', token); } catch { /* this tab only */ } adminPanel(); load(true); } })));
      return;
    }
    const out = mk('pre', { id: 'adminOut', text: 'Hidden artworks are shown here with a badge. Hiding never touches the token or its ownership.' });
    const chain = mk('input', { type: 'text', inputmode: 'numeric', placeholder: '1', 'aria-label': 'Chain id' }), contract = mk('input', { type: 'text', placeholder: '0x…', 'aria-label': 'Contract address' });
    const run2 = async body => { out.textContent = 'Working…'; try { out.textContent = JSON.stringify(await act(body), null, 1); load(true); } catch (e){ out.textContent = e.message; } };
    panel.replaceChildren(mk('h2', { text: 'Moderation' }),
      mk('div', { class: 'row' }, mk('label', { class: 'f' }, mk('span', { text: 'Chain id' }), chain), mk('label', { class: 'f grow' }, mk('span', { text: 'Contract to backfill' }), contract),
        mk('button', { type: 'button', text: 'Backfill', onclick: () => run2({ action: 'backfill', chainId: Number(chain.value), contract: contract.value.trim() }) }),
        mk('button', { type: 'button', text: 'Reconcile now', onclick: () => run2({ action: 'reconcile' }) }),
        mk('button', { type: 'button', text: 'Sign out', onclick: () => { token = null; try { sessionStorage.removeItem('chainpainter:admin'); } catch { /* fine */ } location.search = ''; } })), out);
  }
  if (adminMode) adminPanel();
  load(true);
}
if (document.body.dataset.page === 'list') listPage(); else if (document.body.dataset.page === 'art') artPage();
})();
