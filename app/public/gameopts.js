'use strict';
// Game options (loaded after files.js): right-click a game or app, or press Options on it.
// Play, favourite, a new cover, rename, start options, frame cap, controller settings, controls picture,
// achievements, fixes & tips, saves, open the folder, hide / remove, and the Orbit menu.
// Layout and wording follow Playnite's game menu (open source, MIT); no code is shared.
(() => {
  const el = document.createElement('div'); el.id = 'gopt'; el.hidden = true; document.body.appendChild(el);
  const O = { on: false, g: null, info: null, extra: null, idx: 0, view: 'main', covers: null, cidx: 0, text: null, page: null, scroll: 0 };
  const H = (g, t) => g.startsWith('txt:') ? `<span><span class="g txt">${g.slice(4)}</span>${t}</span>` : `<span><span class="g ${g}"></span>${t}</span>`;
  const hrs = m => m >= 60 ? `${(m / 60).toFixed(1).replace(/\.0$/, '')} h` : m > 0 ? `${m} min` : '';
  const isApp = g => g && g.platform === 'media';
  const isPc = g => g && g.platform === 'pc';
  const OVERLAYS = ['#lz', '#ov', '#settings', '#mroom', '#files', '#guide', '#people', '#osearch', '#lcover', '#rename-box'];
  const overlayOpen = () => mode === 'menu' || OVERLAYS.some(s => { const e = document.querySelector(s); return e && !e.hidden && getComputedStyle(e).display !== 'none'; });

  function focused() {
    try {
      if (isHome()) { const it = homeItem(); return it && it.g && (it.type === 'game' || it.type === 'app' || it.type === 'lwatch') ? it.g : null; }
      const g = list[sel]; return g && g.launch ? g : null;
    } catch { return null; }
  }

  async function open(g) {
    if (!g) return;
    Object.assign(O, { on: true, g, info: null, extra: null, idx: 0, view: 'main', covers: null, text: null, page: null });
    el.hidden = false; document.body.classList.add('gopt-on'); sfx.open(); paint();
    await refresh();
    if (g.id === 'media-youtube') fetch('/api/youtube/mode', { cache: 'no-store' }).then(r => r.json()).then(y => { if (O.on && O.g.id === g.id) { O.yt = y; repaint(); } }).catch(() => {});
    if (!isApp(g)) fetch('/api/game/extra?id=' + encodeURIComponent(g.id), { cache: 'no-store' }).then(r => r.json()).then(x => { if (O.on && O.g.id === g.id) { O.extra = x; repaint(); } }).catch(() => {});
  }
  async function refresh() {
    const r = await fetch('/api/game/opts?id=' + encodeURIComponent(O.g.id), { cache: 'no-store' }).then(x => x.json()).catch(() => null);
    if (!O.on) return;
    if (r && r.ok) { O.info = r; O.g = { ...O.g, ...r.game }; }
    repaint();
  }
  function close(quiet) { if (!O.on) return; O.on = false; el.hidden = true; el.innerHTML = ''; document.body.classList.remove('gopt-on'); if (!quiet) sfx.close(); }
  const reloadLib = () => load(O.g && O.g.id);
  const repaint = () => { if (O.view === 'main') paint(); };   // late answers never redraw over a name being typed

  // ---------- The list ----------
  function items() {
    const g = O.g, i = O.info || {}, x = O.extra || {}, pd = g.pad || {};
    const L = [];
    L.push({ label: isApp(g) ? 'Open' : 'Play', run: () => { close(true); play(g); } });
    // YouTube: ask "PC or couch?" each time, or always open one way
    if (g.id === 'media-youtube') {
      const YT = { ask: 'Ask', couch: 'Couch', pc: 'PC' }, NEXT = { ask: 'couch', couch: 'pc', pc: 'ask' };
      const cur = (O.yt && O.yt.always) || 'ask';
      L.push({ label: 'Opens as', value: YT[cur], hint: { ask: 'Asks PC or couch each time', couch: 'Always the TV app', pc: 'Always desktop YouTube' }[cur], run: async () => {
        O.yt = await postJson('/api/youtube/mode', { always: NEXT[cur] }); sfx.tab(); paint(); } });
    }
    if (!isApp(g)) L.push({ label: g.fav ? 'Remove from favourites' : 'Add to favourites', run: async () => { const r = await postJson('/api/fav', { id: g.id }); O.g.fav = !!r.fav; toast(r.fav ? 'Added to favourites' : 'Removed from favourites'); sfx.tab(); reloadLib(); paint(); } });
    if (!isApp(g)) L.push({ label: 'Find a new cover', hint: i.coverKey ? 'Steam and SteamGridDB' : 'Steam · add a free SteamGridDB key in Settings for many more', run: openCovers });
    else L.push({ label: 'Use a picture from this PC', hint: 'For this tile', run: coverFromPc });
    if (g.media && /custom-front/.test((isApp(g) ? g.media.icon : g.media.front) || '')) L.push({ label: isApp(g) ? 'Use the original picture' : 'Use the original cover', run: resetCover });
    L.push({ label: 'Rename', hint: g.origTitle ? `Original name: ${g.origTitle}` : g.title, run: () => editText('title', 'Rename', g.title, 'The name Orbit shows. Leave it empty for the original name.') });
    if (isPc(g) && g.launch && g.launch.type === 'exe') L.push({ label: 'Start options', hint: g.extraArgs ? g.extraArgs : 'Extra words added when the game starts, e.g. -windowed', run: () => editText('args', 'Start options', g.extraArgs || '', 'Added after the game\'s own start options. Leave it empty for none.') });
    if (isPc(g)) L.push({ label: 'Frame rate cap', value: g.fpsCap ? `${g.fpsCap} FPS` : 'Off', hint: 'Through RivaTuner · steadier and cooler, saves battery', run: pickCap });
    if (isPc(g)) {
      L.push({ label: 'PS5 controller as Xbox', value: pd.ds4 ? 'On' : 'Off', hint: 'DS4Windows runs while it plays', run: async () => { await setPad(g, { ds4: !pd.ds4 }); await refresh(); } });
      L.push({ label: 'Hide the real PS5 controller', value: pd.hide ? 'On' : 'Off', hint: 'Stops double input (HidHide)', run: async () => { await setPad(g, { hide: !pd.hide }); await refresh(); } });
      L.push({ label: 'Controller as keyboard and mouse', value: g.kbm ? 'On' : 'Off', hint: 'For games without controller support (AntiMicroX)', run: toggleKbm });
    }
    if (!isApp(g)) L.push({ label: 'Controls picture', hint: x.controls ? 'Shown in the PS-button menu while you play' : 'Pick a picture of the controls · shown in the PS-button menu', value: x.controls ? 'Set' : '', run: controlsMenu });
    if (!isApp(g) && x.ach) L.push({ label: 'Achievements', value: x.ach.total ? `${x.ach.done}/${x.ach.total}` : '', hint: x.ach.from, run: () => showPage('ach') });
    if (!isApp(g)) L.push({ label: 'Fixes & tips', hint: 'From PCGamingWiki', run: () => showPage('pcgw') });
    if (!isApp(g)) L.push({ label: 'How long to beat', hint: 'Opens HowLongToBeat in the browser', run: () => {
      const b = lib.games.find(z => z.id === 'media-brave');
      if (!b) return toast('The browser app is not set up in Orbit.', true);
      close(true); play(b, 'https://howlongtobeat.com/?q=' + encodeURIComponent(g.origTitle || g.title)); } });
    if (!isApp(g)) L.push({ label: 'Save backups', run: () => { close(true); showSaves(g); } });
    if (i.folder) L.push({ label: "Open the game's folder", hint: i.folder, run: async () => { const r = await postJson('/api/game/folder', { id: g.id }); if (!r.ok) toast(r.error, true); else if (window.hub) window.hub.quick('desktop'); } });
    if (i.custom) L.push({ label: 'Remove from Orbit', hint: 'Only takes it off the list · nothing is deleted', run: async () => {
      if (!(await askYes(`Remove ${g.title} from Orbit?`, 'It stays on your PC. You can add it again with Add a game.', 'Yes, remove it', 'No'))) return;
      close(true); removeCustom(g); } });
    else L.push({ label: 'Hide from Orbit', hint: 'Bring it back in Settings › Your games', run: async () => {
      if (!(await askYes(`Hide ${g.title}?`, 'Nothing is deleted. Bring it back any time in Settings › Your games.', 'Yes, hide it', 'No'))) return;
      const r = await postJson('/api/game/hide', { id: g.id }); close(true); if (r.ok) { toast(`${g.title} hidden`); load(); } else toast(r.error || 'Could not hide it.', true); } });

    return L;
  }

  // ---------- Drawing ----------
  function header() {
    const g = O.g, x = O.extra || {}, pic = isApp(g) ? (g.media && g.media.icon) : (g.media && (g.media.front || g.media.icon));
    const meta = [g.source || '', hrs(g.playtime || 0) && `${hrs(g.playtime)} played`, g.lastPlayed ? `Last played ${new Date(g.lastPlayed).toLocaleDateString([], { day: 'numeric', month: 'short' })}` : ''].filter(Boolean);
    const hl = x.hltb ? `<div class="go-hltb">${[['Story', x.hltb.main], ['Story + extras', x.hltb.extra], ['100%', x.hltb.complete]].filter(([, v]) => v).map(([k, v]) => `<span><b>${v} h</b>${k}</span>`).join('')}<small>How Long To Beat</small></div>` : '';
    const face = isApp(g) && typeof appFaceHtml === 'function' ? appFaceHtml(g, 'small') : '';   // apps: the same tile as on Home
    return `<div class="go-side"><div class="go-cover ${isApp(g) ? 'app' : ''}">${face || (pic ? `<img src="${esc(pic)}" alt="">` : `<span>${esc((g.title || '?').slice(0, 1))}</span>`)}</div>
      <h1>${esc(g.title)}</h1><p class="go-meta">${meta.map(esc).join(' · ')}</p>${hl}
      ${x.ach && x.ach.total ? `<div class="go-ach"><i style="width:${Math.round(x.ach.done / x.ach.total * 100)}%"></i></div><p class="go-meta">🏆 ${x.ach.done} of ${x.ach.total} achievements</p>` : ''}</div>`;
  }
  function paint() {
    if (!O.on) return;
    if (O.view === 'covers') return paintCovers();
    if (O.view === 'text') return paintText();
    if (O.view === 'page') return paintPage();
    const L = items(); O.idx = Math.max(0, Math.min(O.idx, L.length - 1));
    const was = el.querySelector('.go-list'), at = was ? was.scrollTop : 0;
    el.innerHTML = `<div class="go-box">${header()}<div class="go-main"><div class="go-list">${L.map((it, k) => `<div class="gq-it ${k === O.idx ? 'focus' : ''}" data-i="${k}"><div><b>${esc(it.label)}</b>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</div>${it.value ? `<em>${esc(it.value)}</em>` : ''}</div>`).join('')}</div>
      <div class="gq-hints">${H('cross', 'Choose')}${H('circle', 'Close')}</div></div></div>`;
    el.querySelector('.go-list').scrollTop = at;
    const f = el.querySelector('.go-list .focus'); if (f) f.scrollIntoView({ block: 'nearest' });
  }

  // ---------- Covers ----------
  async function openCovers() {
    O.view = 'covers'; O.covers = null; O.cidx = 0; paint();
    const r = await fetch('/api/covers?id=' + encodeURIComponent(O.g.id), { cache: 'no-store' }).then(x => x.json()).catch(() => null);
    if (!O.on || O.view !== 'covers') return;
    O.covers = [...((r && r.choices) || []), { pc: true }];
    paint();
  }
  function paintCovers() {
    const C = O.covers;
    el.innerHTML = `<div class="go-box wide"><div class="go-main"><h2>A new cover for ${esc(O.g.title)}</h2>
      ${C ? `<div class="go-covers">${C.map((c, k) => `<div class="go-cv ${k === O.cidx ? 'focus' : ''}" data-c="${k}">${c.pc ? '<div class="go-pc">🖼<b>A picture from this PC</b></div>' : `<img src="${esc(c.thumb)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('bad')"><small>${esc(c.from)}</small>`}</div>`).join('')}</div>
        ${C.length === 1 ? '<p class="go-note">No covers found online. Pick a picture from this PC, or add a free SteamGridDB key in Settings › Game extras.</p>' : ''}` : '<p class="go-note">Looking for covers…</p>'}
      <div class="gq-hints">${H('cross', 'Use this one')}${H('circle', 'Back')}</div></div></div>`;
    const f = el.querySelector('.go-cv.focus'); if (f) f.scrollIntoView({ block: 'nearest' });
  }
  async function pickCover(k) {
    const c = O.covers && O.covers[k]; if (!c) return;
    if (c.pc) return coverFromPc();
    toast('Saving the cover…');
    const r = await postJson('/api/covers/set', { id: O.g.id, url: c.url });
    if (!r.ok) { sfx.error(); toast(r.error || 'Could not use that picture.', true); return; }
    toast('Cover changed'); sfx.tab(); O.view = 'main'; await refresh(); reloadLib();
  }
  async function coverFromPc() {
    if (!window.hub) return toast('Only works inside the Orbit app.', true);
    const r = await postJson('/api/covers/set', { id: O.g.id, fromPc: true });
    if (r.canceled) return;
    if (!r.ok) { sfx.error(); toast(r.error || 'Could not use that picture.', true); return; }
    toast('Picture changed'); O.view = 'main'; await refresh(); reloadLib();
  }
  async function resetCover() {
    await postJson('/api/covers/set', { id: O.g.id, reset: true }); toast('Back to the original'); await refresh(); reloadLib();
  }

  // ---------- Typing a name / start options / keys ----------
  function editText(field, title, value, note) { O.text = { field, title, value, note }; O.view = 'text'; paint(); }
  function paintText() {
    const t = O.text;
    el.innerHTML = `<div class="go-box"><div class="go-main"><h2>${esc(t.title)}</h2><input id="go-input" maxlength="300" value="${esc(t.value)}" spellcheck="false"><p class="go-note">${esc(t.note)}</p>
      <div class="gq-hints">${H('txt:Enter', 'Save')}${H('circle', 'Cancel')}</div></div></div>`;
    const inp = el.querySelector('#go-input');
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); saveText(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); O.view = 'main'; paint(); } });
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  }
  async function saveText() {
    const t = O.text, v = (el.querySelector('#go-input') || {}).value || '';
    O.view = 'main';
    if (t.save) { await t.save(v); return paint(); }
    const r = await postJson('/api/game/set', { id: O.g.id, [t.field]: v });
    if (!r.ok) { sfx.error(); toast(r.error || 'Could not save it.', true); return paint(); }
    toast('Saved'); sfx.tab(); await refresh(); reloadLib();
  }

  // ---------- Frame cap, keyboard & mouse, controls ----------
  async function pickCap() {
    const v = await pickOne('Frame rate cap', [[0, 'Off'], [30, '30 FPS'], [40, '40 FPS'], [45, '45 FPS'], [60, '60 FPS'], [90, '90 FPS'], [120, '120 FPS']], O.g.fpsCap || 0, 'Applies the next time the game starts. On battery, 40 FPS keeps the laptop cooler.');
    if (v == null) return;
    const r = await postJson('/api/game/set', { id: O.g.id, fpsCap: v });
    if (!r.ok) toast(r.error || 'Could not set it.', true); else if (r.note) toast(r.note, /could not|not installed/i.test(r.note)); else toast(v ? `${O.g.title}: capped at ${v} FPS` : `${O.g.title}: no cap`);
    await refresh();
  }
  async function toggleKbm() {
    const on = !O.g.kbm;
    const r = await postJson('/api/game/set', { id: O.g.id, kbm: on ? 1 : 0 });
    if (!r.ok) { sfx.error(); toast(r.error || 'Could not change it.', true); return; }
    if (r.note) toast(r.note, /not installed|missing/.test(r.note)); else toast(on ? 'The controller works as keyboard and mouse in this game' : 'Normal controller');
    await refresh();
  }
  async function controlsMenu() {
    const has = O.extra && O.extra.controls;
    const v = has ? await pickOne('Controls picture', [['show', 'Show it'], ['pc', 'Pick a new picture'], ['clear', 'Remove it']], '', '') : 'pc';
    if (v === 'show') return showPage('controls');
    if (v === 'clear') { await postJson('/api/game/controls', { id: O.g.id, clear: true }); O.extra.controls = null; toast('Removed'); return paint(); }
    if (v === 'pc') {
      if (!window.hub) return toast('Only works inside the Orbit app.', true);
      const r = await postJson('/api/game/controls', { id: O.g.id, fromPc: true });
      if (r.ok) { O.extra = { ...(O.extra || {}), controls: r.pic }; toast('Controls picture saved'); paint(); } else if (!r.canceled) toast(r.error || 'Could not use it.', true);
    }
  }

  // ---------- Pages: achievements, fixes & tips, controls ----------
  async function showPage(kind) {
    O.view = 'page'; O.page = { kind, html: '<p class="go-note">Loading…</p>' }; O.scroll = 0; paint();
    let html = '';
    if (kind === 'controls') html = `<img class="go-controls" src="${esc(O.extra.controls)}" alt="">`;
    else if (kind === 'ach') {
      const a = O.extra.ach;
      html = (a.list || []).length ? a.list.map(x => `<div class="go-a ${x.done ? 'done' : ''}">${x.icon ? `<img src="${esc(x.icon)}" alt="" loading="lazy">` : '<i>🏆</i>'}<div><b>${esc(x.name)}</b><small>${esc(x.desc || '')}</small></div><em>${x.done ? '✓' : x.pct != null ? `${x.pct}% of players` : ''}</em></div>`).join('') : `<p class="go-note">${esc(a.note || 'No achievement list for this game.')}</p>`;
    } else if (kind === 'pcgw') {
      const r = await fetch('/api/game/pcgw?id=' + encodeURIComponent(O.g.id), { cache: 'no-store' }).then(x => x.json()).catch(() => null);
      if (!r || !r.ok) html = `<p class="go-note">${esc((r && r.error) || 'PCGamingWiki has no page for this game.')}</p>`;
      else html = `${r.facts.map(([k, v]) => `<div class="go-a"><div><b>${esc(k)}</b><small>${esc(v)}</small></div></div>`).join('')}
        ${r.issues.length ? `<h3>Known problems and fixes</h3>${r.issues.map(t => `<div class="go-a"><div><b>${esc(t)}</b></div></div>`).join('')}` : ''}
        <p class="go-note">Full page: ${esc(r.url)}</p>`;
    }
    if (O.view === 'page' && O.page && O.page.kind === kind) { O.page.html = html; paint(); }
  }
  function paintPage() {
    const t = { ach: 'Achievements', pcgw: 'Fixes & tips', controls: 'Controls' }[O.page.kind];
    el.innerHTML = `<div class="go-box wide"><div class="go-main"><h2>${esc(t)} · ${esc(O.g.title)}</h2><div class="go-page">${O.page.html}</div>
      <div class="gq-hints">${H('txt:▲ ▼', 'Scroll')}${H('circle', 'Back')}</div></div></div>`;
    const pg = el.querySelector('.go-page'); if (pg) pg.scrollTop = O.scroll;
  }

  // ---------- Buttons ----------
  function goAct(a) {
    if (O.view === 'text') { if (a === 'back') { O.view = 'main'; paint(); } else if (a === 'ok') saveText(); return true; }
    if (O.view === 'page') {
      const pg = el.querySelector('.go-page');
      if (a === 'up' || a === 'down') { if (pg) { pg.scrollTop += a === 'down' ? 160 : -160; O.scroll = pg.scrollTop; } }
      else if (a === 'back' || a === 'ok') { O.view = 'main'; paint(); }
      return true;
    }
    if (O.view === 'covers') {
      const n = (O.covers || []).length, per = 5;
      if (a === 'back' || a === 'menu') { O.view = 'main'; paint(); }
      else if (a === 'ok') pickCover(O.cidx);
      else if (n) {
        const d = { left: -1, right: 1, up: -per, down: per }[a];
        if (d) { O.cidx = Math.max(0, Math.min(n - 1, O.cidx + d)); sfx.move(); paint(); }
      }
      return true;
    }
    const L = items();
    if (a === 'up' || a === 'down') { O.idx = (O.idx + (a === 'down' ? 1 : L.length - 1)) % L.length; sfx.move(); paint(); }
    else if (a === 'ok' && L[O.idx]) L[O.idx].run();
    else if (a === 'back' || a === 'menu') close();
    return true;
  }
  el.addEventListener('click', e => {
    const it = e.target.closest('.gq-it[data-i]'); if (it) { O.idx = +it.dataset.i; const x = items()[O.idx]; if (x) x.run(); return; }
    const cv = e.target.closest('.go-cv[data-c]'); if (cv) { O.cidx = +cv.dataset.c; return pickCover(O.cidx); }
    if (e.target === el) goAct('back');
  });
  let mx = -1, my = -1;
  el.addEventListener('mousemove', e => {
    if (e.screenX === mx && e.screenY === my) return; mx = e.screenX; my = e.screenY;
    const mark = x => { el.querySelectorAll('.gq-it.focus, .go-cv.focus').forEach(y => y.classList.remove('focus')); x.classList.add('focus'); };   // no redraw: the list doesn't jump under the pointer
    const it = e.target.closest('.gq-it[data-i]'); if (it && +it.dataset.i !== O.idx) { O.idx = +it.dataset.i; mark(it); }
    const cv = e.target.closest('.go-cv[data-c]'); if (cv && +cv.dataset.c !== O.cidx) { O.cidx = +cv.dataset.c; mark(cv); }
  });
  el.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); goAct('back'); });
  el.addEventListener('wheel', e => { if (O.view === 'main') { e.stopPropagation(); goAct(e.deltaY > 0 ? 'down' : 'up'); } else e.stopPropagation(); }, { passive: true });

  // Options / right-click on a game or app opens this panel; elsewhere the Orbit menu opens as before
  const _orbitAct = window.orbitAct;
  window.orbitAct = function (a) {
    if (O.on && !document.body.classList.contains('guide-on')) return goAct(a);
    if (a === 'menu' && !O.on && !nowPlaying && !overlayOpen()) { const g = focused(); if (g) { open(g); return true; } }
    return _orbitAct ? _orbitAct(a) : false;
  };
  window.openGameOpts = open;
})();
