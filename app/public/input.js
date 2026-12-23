'use strict';
// Orbit 3.12 input (loaded last): one focus for the mouse, the keyboard and every controller.
//  - Pointing at something gives it the focus (only on real mouse movement, so nothing changes under a still pointer).
//    On Home that works along the row you're on; other rows highlight, and a click opens them.
//  - Mouse wheel: scrolls lists that have their own scroll bar; everywhere else it steps like the arrows.
//    Over the row you're on (or the circle) it goes sideways; Shift + wheel is always sideways.
//  - Click and drag (and a touchpad swipe) scrolls rows and lists. Right-click = the Options menu for what's under it.
//  - Keys: Home key = Home · Ctrl+F or / = search · F11 or Alt+Enter = full screen · M = music · Ctrl+Q = menu.
//  - The pointer hides after 3 s without movement (Settings > Controls) and whenever a key or controller is used.
//  - Button pictures follow the controller in use: PlayStation shapes or Xbox letters.
//  - A text box that gets the focus from the controller opens Orbit's own keyboard.
(() => {
  const body = document.body;
  const shown = sel => !!document.querySelector(sel + ':not([hidden])');
  const overlay = () => shown('#lz') || shown('#ov') || shown('#people') || shown('#wiz') || shown('#saver') || shown('#mroom') || shown('#settings') || shown('#osearch') || shown('#files') || shown('#gopt') || shown('#x2pic');
  let lastInput = 'mouse';
  const using = how => { lastInput = how; const pad = how === 'pad'; if (!!window.padInUse !== pad) { window.padInUse = pad; applyInputMode(); } };

  // ---------- Pointer ----------
  let px = -1, py = -1, hideT = null;
  const hideAfter = () => (localStorage.orbitPointer == null ? 3 : +localStorage.orbitPointer) * 1000;
  function pointerBack() {
    body.classList.remove('hide-cursor'); clearTimeout(hideT);
    const ms = hideAfter(); if (ms) hideT = setTimeout(hideCursor, ms);
  }
  const realMove = e => { if (e.screenX === px && e.screenY === py) return false; px = e.screenX; py = e.screenY; return true; };

  // ---------- Pointing gives the focus ----------
  function hoverAt(t, force) {
    if (!t || !t.closest || nowPlaying) return;
    if (mode === 'menu') {
      const m = t.closest('.menu-item'); if (m && +m.dataset.i !== menuIdx) { menuIdx = +m.dataset.i; confirmIdx = -1; renderMenu(); }
      return;
    }
    if (overlay()) return;
    const slot = t.closest('#home-rows .hslot');
    if (slot && isHome() && mode === 'shelf') {
      const r = +slot.dataset.r, c = +slot.dataset.c;
      if (r !== homeRow && !force) return;                    // another row: it only lights up (a click or the wheel goes there)
      if (r === homeRow && c === homeCols[r]) return;
      homeRow = r; homeCols[r] = c; window.homeMouse = true;
      try { updateHome(); } finally { window.homeMouse = false; }
      return;
    }
    const orb = t.closest('#home-ring .orb');
    if (orb && force && isHome()) {                            // the circle turns, so only a right-click picks a game there
      const ri = homeRows.findIndex(r => r.key === 'games'); if (ri < 0) return;
      homeRow = ri; homeCols[ri] = +orb.dataset.i; updateHome(); return;
    }
    const cell = t.closest('#grid .g-cell'); if (cell && window.gridHover) gridHover(+cell.dataset.i);
  }

  addEventListener('mousemove', e => {
    if (!realMove(e)) return;
    using('mouse'); pointerBack();
    if (!drag) hoverAt(e.target);
  }, true);

  // ---------- The mouse wheel ----------
  // A list with its own scroll bar scrolls the normal way; everything else steps like the arrow keys.
  function scroller(t, d, axis) {
    for (let n = t; n && n !== body && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n), o = axis === 'x' ? cs.overflowX : cs.overflowY;
      if (!/(auto|scroll)/.test(o)) continue;
      if (axis === 'x' ? n.scrollWidth <= n.clientWidth + 2 : n.scrollHeight <= n.clientHeight + 2) continue;
      if (d === 0) return n;
      const pos = axis === 'x' ? n.scrollLeft : n.scrollTop, max = axis === 'x' ? n.scrollWidth - n.clientWidth : n.scrollHeight - n.clientHeight;
      if (d > 0 ? pos < max - 1 : pos > 0) return n;
    }
    return null;
  }
  // Over the row you're on (or the circle), up/down on the wheel goes sideways
  function sideways(t) {
    if (window.nxSide && nxSide(t)) return true;
    if (!isHome() || mode !== 'shelf' || overlay()) return false;
    if (t.closest('#home-ring')) return true;
    const row = t.closest('#home-rows .hrow');
    return !!row && +row.dataset.r === homeRow;
  }
  let wAcc = 0, wLast = 0, wAxis = '';
  addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    const t = e.target;
    if (!t.closest || t.closest('#mroom, .pin, input, textarea, select')) return;   // the music room and the PIN pad have their own
    const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    let d = horiz ? e.deltaX : e.deltaY;
    if (e.deltaMode === 1) d *= 40; else if (e.deltaMode === 2) d *= 400;
    if (scroller(t, d, horiz ? 'x' : 'y')) return;         // the browser scrolls that list itself
    const now = performance.now(), axis = horiz || e.shiftKey ? 'x' : 'y';
    if (now - wLast > 220 || axis !== wAxis) wAcc = 0;
    wLast = now; wAxis = axis; wAcc += d;
    if (Math.abs(wAcc) < 50) return;                        // a touchpad sends many small steps; one notch is about 100
    const dir = wAcc > 0 ? 1 : -1; wAcc = 0;
    using('mouse');
    act(axis === 'x' || sideways(t) ? (dir > 0 ? 'right' : 'left') : (dir > 0 ? 'down' : 'up'));
  }, { passive: true });

  // ---------- Click and drag ----------
  const STEP = 120;   // pixels of dragging per step
  let drag = null, eatClick = false;
  addEventListener('mousedown', e => {
    if (e.button !== 0 || !e.target.closest || e.target.closest('input, textarea, select, #mroom, .st-arr, .pin, #osearch')) return;
    drag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, on: false, t: e.target, box: null };
  }, true);
  addEventListener('mousemove', e => {
    if (!drag) return;
    if (!(e.buttons & 1)) { drag = null; return; }
    if (!drag.on) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 12) return;
      drag.on = true; drag.axis = Math.abs(e.clientX - drag.x) > Math.abs(e.clientY - drag.y) ? 'x' : 'y';
      drag.box = scroller(drag.t, 0, drag.axis);
    }
    if (drag.box) {                                          // a list with a scroll bar follows the pointer
      if (drag.axis === 'x') drag.box.scrollLeft -= e.clientX - drag.lx; else drag.box.scrollTop -= e.clientY - drag.ly;
      drag.lx = e.clientX; drag.ly = e.clientY; return;
    }
    const v = drag.axis === 'x' ? e.clientX - drag.lx : e.clientY - drag.ly;
    if (Math.abs(v) < STEP) return;
    const dir = v < 0 ? 1 : -1;                              // pulling left brings the next card in
    if (drag.axis === 'x') drag.lx += -dir * STEP; else drag.ly += -dir * STEP;
    act(drag.axis === 'x' ? (dir > 0 ? 'right' : 'left') : (dir > 0 ? 'down' : 'up'));
  }, true);
  addEventListener('mouseup', e => {
    if (drag && drag.on && e.button === 0) { eatClick = true; setTimeout(() => { eatClick = false; }, 60); }
    drag = null;
  }, true);
  addEventListener('click', e => { if (eatClick) { eatClick = false; e.stopPropagation(); e.preventDefault(); } }, true);   // a drag isn't a click

  // ---------- Right-click: the Options menu for what's under the pointer ----------
  // (The music room and Settings use right-click for Back, as before.)
  addEventListener('contextmenu', e => {
    e.preventDefault();
    if (nowPlaying) return;
    if (mode === 'menu') { act('menu'); return; }
    if (overlay()) { act('back'); return; }
    hoverAt(e.target, true);
    act('menu');
  });

  // ---------- Keys ----------
  const typing = t => t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  function toHome() {
    if (nowPlaying) return;
    if (window.nxHome) {
      if (window.closePage) closePage();
      for (let i = 0; i < 8 && (mode === 'menu' || shown('#lz') || shown('#ov') || shown('#mroom') || shown('#settings') || shown('#people') || shown('#gopt') || shown('#files')); i++) act('back');
      return nxHome();
    }
    for (let i = 0; i < 8 && (mode === 'menu' || shown('#lz') || shown('#ov') || shown('#mroom') || shown('#settings') || shown('#osearch') || shown('#people')); i++) act('back');
    if (mode === 'open') closeCase();
    if (!isHome()) goHome();
    else { homeRow = 0; updateHome(); }
  }
  addEventListener('keydown', e => {
    using('key');
    const k = e.key, t = e.target, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (searchOn()) { if (searchKey(e)) stop(); return; }
    if (window.nxKey && !typing(t) && nxKey(e)) { hideCursor(); stop(); return; }
    if (k === 'F11' || (k === 'Enter' && e.altKey)) { stop(); if (window.hub) window.hub.quick('fullscreen'); return; }
    if (e.ctrlKey && (k === 'q' || k === 'Q')) { stop(); act('menu'); return; }
    if (typing(t)) return;
    if ((e.ctrlKey && (k === 'f' || k === 'F')) || (k === '/' && !e.ctrlKey)) { stop(); if (!nowPlaying && !overlay()) window.openSearch(); return; }
    if (k === 'Home' && !e.ctrlKey) { stop(); toHome(); return; }
    if ((k === 'm' || k === 'M') && !e.ctrlKey && !e.altKey && !overlay() && mode !== 'menu' && !nowPlaying) { stop(); if (window.openMusicRoom) openMusicRoom('np'); return; }
    if (/^Arrow|^(Enter|Tab|Escape|Backspace)$/.test(k)) hideCursor();
  }, true);

  // ---------- Controller kind: PlayStation shapes or Xbox letters ----------
  // A DualSense calls itself "Wireless Controller"; an Xbox pad says "Xbox" (Microsoft's maker number is 045e)
  const sony = id => { const s = String(id || ''); return /054c|sony|dualsense|dualshock/i.test(s) || (/wireless controller/i.test(s) && !/xbox|045e|xinput/i.test(s)); };
  let usedKind = '';
  window.padUsed = id => {
    using('pad'); clearTimeout(hideT);
    usedKind = sony(id) ? 'ps' : 'xbox';
    body.classList.toggle('pad-xbox', usedKind === 'xbox');
  };
  setInterval(() => {   // before any button is pressed: guess from what's plugged in
    if (usedKind) return;
    const pads = padList();
    const ps = (window.__padInfo && window.__padInfo.connected) || pads.some(p => sony(p.id));
    body.classList.toggle('pad-xbox', !ps && pads.length > 0);
  }, 2000);

  // ---------- A text box chosen with the controller opens Orbit's keyboard ----------
  addEventListener('focusin', e => {
    if (lastInput === 'pad' && typing(e.target)) orbitKeyboard();
  });
  // ...and it closes with the box (or the search) it was opened for
  let kbT = null;
  window.orbitKeyboard = (how = 'keyboard-open') => {
    if (!window.hub) return;
    window.hub.quick(how); clearInterval(kbT);
    kbT = setInterval(() => {
      const t = document.activeElement;
      if ((typing(t) && t.getClientRects().length) || (window.nxFinding && nxFinding())) return;
      clearInterval(kbT); window.hub.quick('keyboard-close');
    }, 300);
  };

  // ---------- Search: games and apps ----------
  const box = document.createElement('div'); box.id = 'osearch'; box.hidden = true;
  box.innerHTML = `<div class="os-box"><input id="os-q" placeholder="Search games and apps" autocomplete="off" spellcheck="false">
    <div class="os-list"></div><div class="os-hint"><span><span class="g txt">↑ ↓</span>Choose</span><span><span class="g cross"></span>Open</span><span><span class="g triangle"></span>Keyboard</span><span><span class="g circle"></span>Close</span></div></div>`;
  body.appendChild(box);
  const q = box.querySelector('#os-q'), out = box.querySelector('.os-list');
  const SR = { on: false, idx: 0, hits: [] };
  const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ');
  function find(text) {
    const words = norm(text).split(/\s+/).filter(Boolean);
    if (!words.length) return [...lib.games].filter(g => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 8);
    return lib.games.map(g => {
      const name = norm(g.title), band = norm((lib.platforms[g.platform] || {}).band);
      if (!words.every(w => name.includes(w) || band.includes(w))) return null;
      return { g, s: (name.startsWith(words[0]) ? 0 : name.split(' ').some(x => x.startsWith(words[0])) ? 1 : 2) };
    }).filter(Boolean).sort((a, b) => a.s - b.s || (b.g.lastPlayed || 0) - (a.g.lastPlayed || 0)).slice(0, 12).map(x => x.g);
  }
  function paintSearch() {
    SR.hits = find(q.value); SR.idx = Math.min(SR.idx, Math.max(0, SR.hits.length - 1));
    out.innerHTML = SR.hits.length ? SR.hits.map((g, i) => {
      const p = lib.platforms[g.platform] || {}, art = g.media.icon || g.media.front || '';
      return `<div class="os-hit ${i === SR.idx ? 'focus' : ''}" data-i="${i}"><i style="${art ? `background-image:url('${art}')` : ''}"></i><b>${esc(g.title)}</b><small>${esc(g.platform === 'media' ? 'App' : p.band || '')}</small></div>`;
    }).join('') : `<p class="os-none">Nothing called "${esc(q.value)}"</p>`;
    const f = out.querySelector('.focus'); if (f) f.scrollIntoView({ block: 'nearest' });
    if (!q.value) out.insertAdjacentHTML('afterbegin', '<p class="os-label">Recently played</p>');
  }
  function openSearch() {
    if (mode === 'menu') closeMenu();
    SR.on = true; SR.idx = 0; q.value = ''; box.hidden = false; body.classList.add('search-on'); sfx.open();
    paintSearch(); q.focus();
  }
  function closeSearch() { SR.on = false; box.hidden = true; body.classList.remove('search-on'); q.blur(); sfx.close(); if (isHome()) updateHome(); }
  function pick(i = SR.idx) { const g = SR.hits[i]; if (!g) return; closeSearch(); play(g); }
  function searchMove(d) { if (!SR.hits.length) return; SR.idx = (SR.idx + d + SR.hits.length) % SR.hits.length; sfx.move(); paintSearch(); }
  const searchOn = () => SR.on;
  function searchKey(e) {
    if (e.key === 'Escape') { closeSearch(); return true; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { searchMove(e.key === 'ArrowDown' ? 1 : -1); return true; }
    if (e.key === 'Enter') { pick(); return true; }
    if (e.key === 'F11' || e.key === 'Home') return true;
    return false;
  }
  q.addEventListener('input', () => { SR.idx = 0; paintSearch(); });
  out.addEventListener('click', e => { const h = e.target.closest('.os-hit'); if (h) pick(+h.dataset.i); });
  out.addEventListener('mousemove', e => { const h = e.target.closest('.os-hit'); if (h && +h.dataset.i !== SR.idx) { SR.idx = +h.dataset.i; out.querySelectorAll('.os-hit').forEach(x => x.classList.toggle('focus', x === h)); } });
  box.addEventListener('click', e => { if (e.target === box) closeSearch(); });
  // Controller buttons while search is open
  const _orbitAct = window.orbitAct;
  window.orbitAct = function (a) {
    if (SR.on) {
      if (a === 'up' || a === 'down') searchMove(a === 'down' ? 1 : -1);
      else if (a === 'ok') pick();
      else if (a === 'back' || a === 'menu') closeSearch();
      else if (a === 'quick' || a === 'fav') { q.focus(); if (window.hub) window.hub.quick('keyboard'); }
      return true;
    }
    return _orbitAct ? _orbitAct(a) : false;
  };
  window.openSearch = openSearch;
  // The menu gets "Search", so a controller can get there too
  const _build = buildMenu;
  buildMenu = function () {
    const m = _build();
    const i = m.findIndex(x => x.label === 'Resume');
    m.splice(i >= 0 ? i + 1 : 0, 0, { label: 'Search', hint: 'Find a game or app by name', run: () => { closeMenu(); setTimeout(openSearch, 50); } });
    return m;
  };
})();
