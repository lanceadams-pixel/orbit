'use strict';
// Orbit 3.12: Files and pop-ups.
//  Files: Downloads, Videos, Pictures, Orbit's screenshots and USB drives (lib/files.js). Pictures and videos
//  open in Orbit's viewer; other files open in their Windows app. Options on a controller, the Delete key or right-click → Delete,
//  which always asks first (Recycle Bin; USB drives: deleted for good).
//  Pop-ups (top right, a few seconds): download finished, game update ready, controller battery low,
//  game mode on / off.
(() => {
  const J = u => fetch(u, { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json()).catch(() => ({}));
  const hint = (g, t) => `<span><span class="g ${g}"></span>${t}</span>`;
  const ic = n => `<span class="n-ic" style="--i:url(icons/${n}.svg)"></span>`;
  const ICONS = { folder: 'folder', picture: 'image', video: 'monitor-play', music: 'music-notes', doc: 'file', app: 'gear-six', archive: 'archive', other: 'file' };
  const ROOTS = { downloads: 'download', videos: 'monitor-play', pictures: 'image', shots: 'desktop', clips: 'game-controller' };
  const size = n => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`;
  const when = t => { const d = new Date(t), today = new Date().toDateString() === d.toDateString(); return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };

  // ---------- Files ----------
  const el = document.createElement('div'); el.id = 'files'; el.hidden = true; document.body.appendChild(el);
  const F = { on: false, roots: [], r: 0, rel: '', list: null, idx: 0, side: true, view: null };
  const rawUrl = it => `/api/files/raw?root=${encodeURIComponent(F.roots[F.r].id)}&rel=${encodeURIComponent(join(it.name))}`;
  const join = n => F.rel ? `${F.rel}\\${n}` : n;

  async function openFiles(rootId) {
    F.on = true; el.hidden = false; document.body.classList.add('files-on'); sfx.open();
    el.innerHTML = '<div class="fl-wait">Looking at your folders…</div>';
    const r = await J('/api/files'); F.roots = (r && r.roots) || [];
    F.r = Math.max(0, F.roots.findIndex(x => x.id === rootId)); F.rel = ''; F.side = !rootId;
    await load();
  }
  function closeFiles() { F.on = false; F.view = null; el.hidden = true; el.innerHTML = ''; document.body.classList.remove('files-on'); sfx.close(); }
  async function load(keep) {
    const root = F.roots[F.r]; if (!root) { draw(); return; }
    const n = F.n = (F.n || 0) + 1;
    const r = await J(`/api/files?root=${encodeURIComponent(root.id)}&rel=${encodeURIComponent(F.rel)}`);
    if (n !== F.n || !F.on) return;   // another folder was opened meanwhile: this list isn't the one on screen
    F.list = r && r.ok ? r : { items: [], error: (r && r.error) || "Can't open this folder." };
    if (!keep) F.idx = 0;
    F.idx = Math.min(F.idx, Math.max(0, F.list.items.length - 1));
    draw();
  }
  function draw() {
    if (!F.on) return;
    if (F.view) return drawView();
    const was = el.querySelector('.fl-list'), at = was ? was.scrollTop : 0;
    const root = F.roots[F.r], items = (F.list && F.list.items) || [];
    const crumbs = [root ? root.name : 'Files', ...(F.rel ? F.rel.split('\\') : [])].join('  ›  ');
    el.innerHTML = `<div class="fl-bg"></div>
      <aside class="fl-side"><div class="fl-logo">Files</div>
        ${F.roots.map((x, i) => `<div class="fl-root ${i === F.r ? 'on' : ''} ${F.side && i === F.r ? 'focus' : ''}" data-r="${i}"><i>${ic(ROOTS[x.id] || 'drive')}</i>${esc(x.name)}</div>`).join('')}
        ${F.roots.some(x => x.usb) ? '' : '<p class="fl-note">Plug in a USB drive and it shows up here.</p>'}</aside>
      <main class="fl-main"><h1>${esc(crumbs)}</h1>
        ${F.list && F.list.error ? `<p class="fl-empty">${esc(F.list.error)}</p>` : !items.length ? '<p class="fl-empty">Nothing here yet</p>' : ''}
        <div class="fl-list">${items.map((it, i) => `<div class="fl-it ${!F.side && i === F.idx ? 'focus' : ''} ${it.busy ? 'busy' : ''}" data-i="${i}">
          <i>${it.kind === 'picture' && it.size < 25e6 ? `<img loading="lazy" src="${rawUrl(it)}" alt="">` : ic(ICONS[it.kind] || 'file')}</i>
          <b>${esc(it.name)}${it.locked ? ' ' + ic('lock-simple') : ''}</b><em>${it.dir ? '' : size(it.size) + ' · '}${when(it.at)}${it.busy ? ' · downloading' : ''}</em></div>`).join('')}
          ${F.list && F.list.more ? `<p class="fl-empty">…and ${F.list.more} more</p>` : ''}</div></main>
      <div class="fl-hints">${hint('cross', 'Open')}${hint('circle', F.rel ? 'Up a folder' : 'Close')}${!F.side && items[F.idx] && !items[F.idx].dir ? hint('options', 'Delete…') : ''}</div>`;
    el.querySelector('.fl-list').scrollTop = at;
    const f = el.querySelector('.fl-it.focus'); if (f) f.scrollIntoView({ block: 'nearest' });
  }

  // Pictures and videos inside Orbit: ◀ ▶ for the next one
  function drawView() {
    const it = F.view.item;
    el.innerHTML = `<div class="fl-view">${it.kind === 'video' ? `<video src="${rawUrl(it)}" controls autoplay></video>` : `<img src="${rawUrl(it)}" alt="">`}
      <div class="fl-cap">${esc(it.name)} <small>${when(it.at)} · ◀ ▶ next</small></div>
      <div class="fl-hints">${hint('circle', 'Back')}${hint('options', 'Delete…')}</div></div>`;
    const v = el.querySelector('video'); if (v) v.volume = 0.5;
  }
  function viewStep(d) {
    const items = F.list.items; let i = F.idx;
    for (let n = 0; n < items.length; n++) { i = (i + d + items.length) % items.length; if (items[i].inside) break; }
    if (items[i].inside && i !== F.idx) { F.idx = i; F.view = { item: items[i] }; sfx.move(); drawView(); }
  }

  async function openItem() {
    const it = F.list && F.list.items[F.idx]; if (!it) return;
    if (it.dir) { F.rel = join(it.name); sfx.open(); return load(); }
    if (it.inside) { F.view = { item: it }; sfx.open(); return drawView(); }
    if (!window.hub) return toast('Files open in the Orbit app.', true);
    const r = await post('/api/files', { do: 'open', root: F.roots[F.r].id, rel: join(it.name) });
    if (r.ok) toast(`Opening ${it.name}…`); else toast(r.error || "It couldn't be opened.", true);
  }
  async function deleteItem() {
    const it = F.list && F.list.items[F.idx]; if (!it) return;
    if (it.locked) return toast("This one is protected: Orbit doesn't delete it.", true);
    const usb = F.roots[F.r].usb;
    const yes = await askYes(`Delete ${it.name}?`, usb ? 'USB drives have no Recycle Bin: it is deleted for good.' : `It goes to the Recycle Bin${it.dir ? ', with everything inside it' : ''}. You can get it back from there on the desktop.`, usb ? 'Delete for good' : 'Delete', 'Keep it');
    if (!yes) return;
    if (!window.hub) return toast('Files can be deleted in the Orbit app.', true);
    const r = await post('/api/files', { do: 'delete', root: F.roots[F.r].id, rel: join(it.name) });
    if (r.ok) { toast(r.permanent ? 'Deleted' : 'Moved to the Recycle Bin'); F.view = null; load(true); } else toast(r.error || "It couldn't be deleted.", true);
  }

  function filesAct(a) {
    if (F.view) {
      if (a === 'left' || a === 'right') viewStep(a === 'right' ? 1 : -1);
      else if (a === 'back') { F.view = null; sfx.close(); draw(); }
      else if (a === 'menu') deleteItem();
      else if (a === 'ok') { const v = el.querySelector('video'); if (v) v.paused ? v.play() : v.pause(); }
      return true;
    }
    const n = (F.list && F.list.items.length) || 0;
    if (F.side) {
      if (a === 'up' || a === 'down') { const r = Math.max(0, Math.min(F.roots.length - 1, F.r + (a === 'down' ? 1 : -1))); if (r !== F.r) { F.r = r; F.rel = ''; sfx.move(); load(); } }
      else if ((a === 'right' || a === 'ok') && n) { F.side = false; sfx.move(); draw(); }
      else if (a === 'back') closeFiles();
      return true;
    }
    if (a === 'up' || a === 'down') { const i = Math.max(0, Math.min(n - 1, F.idx + (a === 'down' ? 1 : -1))); if (i !== F.idx) { F.idx = i; sfx.move(); draw(); } }
    else if (a === 'left') { F.side = true; sfx.move(); draw(); }
    else if (a === 'ok') openItem();
    else if (a === 'menu') deleteItem();
    else if (a === 'back') { if (F.rel) { const p = F.rel.split('\\'); const was = p.pop(); F.rel = p.join('\\'); sfx.close(); load().then(() => { const i = F.list.items.findIndex(x => x.name === was); if (i >= 0) { F.idx = i; draw(); } }); } else closeFiles(); }
    return true;
  }
  el.addEventListener('click', e => {
    const r = e.target.closest('[data-r]'); if (r) { F.r = +r.dataset.r; F.rel = ''; F.side = true; sfx.tab(); return load(); }
    const it = e.target.closest('.fl-it'); if (it) { F.idx = +it.dataset.i; F.side = false; return openItem(); }
    if (F.view && !e.target.closest('video')) filesAct('back');
  });
  el.addEventListener('contextmenu', e => {
    e.preventDefault(); e.stopPropagation();
    const it = e.target.closest('.fl-it'); if (it) { F.idx = +it.dataset.i; F.side = false; draw(); return deleteItem(); }
    filesAct('back');
  }, true);
  // The Delete key asks to delete; right-click and Options on a controller do the same
  addEventListener('keydown', e => { if (F.on && e.key === 'Delete' && !e.repeat && !document.querySelector('#gopt:not([hidden]), #ov:not([hidden])') && (F.view || !F.side)) { e.preventDefault(); e.stopImmediatePropagation(); deleteItem(); } }, true);
  let mx = -1, my = -1;
  el.addEventListener('mousemove', e => {
    if (e.screenX === mx && e.screenY === my) return; mx = e.screenX; my = e.screenY;
    const it = e.target.closest('.fl-it'); if (it && (+it.dataset.i !== F.idx || F.side)) { F.idx = +it.dataset.i; F.side = false; el.querySelectorAll('.fl-it.focus, .fl-root.focus').forEach(x => x.classList.remove('focus')); it.classList.add('focus'); }
  });
  el.addEventListener('wheel', e => e.stopPropagation(), { passive: true });   // the list scrolls by itself

  const _orbitAct = window.orbitAct;
  window.orbitAct = function (a) {
    if (F.on && !document.body.classList.contains('guide-on')) return filesAct(a);
    return _orbitAct ? _orbitAct(a) : false;
  };
  const _build = buildMenu;
  buildMenu = function () {
    const m = _build(), i = m.findIndex(x => x.label === 'Search');
    if (!nowPlaying) m.splice(i >= 0 ? i + 1 : 1, 0, { label: 'Files', hint: 'Downloads, videos, pictures, USB drives', run: () => { closeMenu(); openFiles(); } });
    return m;
  };
  window.openFiles = openFiles;

  // ---------- Pop-ups ----------
  const pops = document.createElement('div'); pops.id = 'pops'; document.body.appendChild(pops);
  const PICON = { download: 'download', update: 'download', pad: 'game-controller', gamemode: 'game-controller', game: 'game-controller', info: 'sparkle' };
  function pop(kind, title, text) {
    const p = document.createElement('div'); p.className = 'pop pop-' + kind;
    p.innerHTML = `<i>${ic(PICON[kind] || 'sparkle')}</i><div><b>${esc(title)}</b>${text ? `<small>${esc(text)}</small>` : ''}</div>`;
    pops.appendChild(p); while (pops.children.length > 3) pops.firstChild.remove();
    requestAnimationFrame(() => p.classList.add('in'));
    setTimeout(() => { p.classList.remove('in'); setTimeout(() => p.remove(), 400); }, 6000);
  }
  window.orbitPop = pop;
  // From the server (downloads, game updates): shown once Orbit is on screen
  let lastNote = -1, libSeen = 0;
  async function pollNotes() {
    if (document.hidden) return;
    const r = await J(`/api/notes?after=${Math.max(0, lastNote)}`); if (!r) return;
    if (lastNote >= 0) for (const n of r.notes) pop(n.kind, n.title, n.text);   // (the first poll only learns where the list is)
    lastNote = r.last;
    if (r.lib && libSeen && r.lib !== libSeen) window.load(currentId());       // games came or went: refresh the shelves (this file has its own "load")
    libSeen = r.lib || libSeen;
  }
  setInterval(pollNotes, 4000); pollNotes();
  // In the page: controller battery low, game mode on / off
  let w20 = false, w10 = false, gmWas = null;
  setInterval(() => {
    const p = window.__padInfo, lvl = p && p.connected && p.battery && p.battery.level, charging = p && p.battery && p.battery.charging;
    if (lvl && !charging) {
      if (lvl <= 10 && !w10) { w10 = w20 = true; pop('pad', 'Controller battery very low', `${lvl}% left · plug it in soon`); }
      else if (lvl <= 20 && !w20) { w20 = true; pop('pad', 'Controller battery low', `${lvl}% left`); }
    }
    if (charging || lvl > 30) w10 = w20 = false;
    if (typeof gm === 'object' && gmWas !== null && gm.on !== gmWas) pop('gamemode', gm.on ? 'Game mode on' : 'Game mode off', gm.on ? 'Everything else stays out of the game\'s way' : 'Everything is back to normal');
    if (typeof gm === 'object') gmWas = !!gm.on;
  }, 3000);
})();
