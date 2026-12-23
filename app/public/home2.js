'use strict';
// Orbit Home, TV style (like the PS5 and Google TV home screens). Loaded last, on top of everything else.
//  - The focused item's picture fills the screen; its logo (or name), play time and big Play / Options buttons sit top left.
//  - Rows: Continue playing (newest first, then All games) · Watch & listen (every app, then All apps)
//    · For you (free games, learn, game mode…) · then the rest (shows, videos, screenshots…).
//  - Top bar tabs: Home, Games, Apps, Music. Up from the first row (or L1 / R1) reaches them; the mouse can click them.
(() => {
  const $1 = s => document.querySelector(s);
  document.body.classList.add('h2');
  const OVERLAYS = ['#lz', '#ov', '#settings', '#mroom', '#files', '#guide', '#people', '#osearch', '#lcover', '#rename-box', '#gopt', '#x2pic', '#x2text', '#menu'];
  const overlayOpen = () => OVERLAYS.some(s => { const e = $1(s); return e && !e.hidden && getComputedStyle(e).display !== 'none'; });
  const FOR_YOU = ['learn', 'game', 'watch', 'stats', 'files'];

  // ---------- The rows ----------
  const _rows = orbitRows;
  orbitRows = function (rows) {
    rows = _rows(rows);
    if (window.watchMode) return rows;   // Entertainment mode keeps its own short Home
    const games = lib.games.filter(g => g.platform !== 'media');
    const played = games.filter(g => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed);
    let pick = [...played.slice(0, 14), ...games.filter(g => g.fav && !g.lastPlayed)].slice(0, 16);
    if (!pick.length) pick = sortGames(games).slice(0, 12);
    const out = [];
    if (games.length) out.push({ key: 'continue', label: played.length ? 'Continue playing' : 'Your games',
      items: [...pick.map(g => ({ type: 'game', g })), { type: 'library', count: games.length, sample: sortGames(games).slice(0, 4) }] });
    const media = lib.games.filter(g => g.platform === 'media');
    if (media.length) out.push({ key: 'apps', label: 'Watch & listen', items: [...media.map(g => ({ type: 'lwatch', g })), { type: 'lallapps' }] });
    const free = (rows.find(r => r.key === 'epicfree') || { items: [] }).items;
    out.push({ key: 'foryou', label: 'For you', items: [...free, ...FOR_YOU.map(m => ({ type: 'lmode', m }))] });
    const drop = new Set(['games', 'recent', 'favs', 'modes', 'apps', 'epicfree', 'stats', 'continue', 'foryou', 'shots']);   // (screenshots: Quick settings › Screenshots folder)
    return [...out, ...rows.filter(r => !drop.has(r.key))];
  };

  // ---------- Game tiles: wide pictures with the name underneath ----------
  const _cardHtml = homeCardHtml;
  homeCardHtml = function (it) {
    if (it.type === 'game') {
      const g = it.g, p = lib.platforms[g.platform] || {};
      const wide = (g.gallery && g.gallery.wide) || g.media.hero || g.media.front || g.media.icon || '';
      return `<div class="hcard h2g">${wide ? `<div class="h2-art${isPixel(wide) ? ' px' : ''}" style="background-image:url('${wide}')"></div>` : `<div class="h2-gen">${esc(g.title)}</div>`}
        ${p.band ? `<span class="h2-badge">${esc(p.band)}</span>` : ''}${g.fav ? '<span class="h2-fav">★</span>' : ''}<div class="h2-name">${esc(g.title)}</div></div>`;
    }
    if (it.type === 'library') return `<div class="hcard h2g h2all"><b>All games</b><small>${it.count} games</small></div>`;
    return _cardHtml(it);
  };

  // ---------- The top part: logo or name, play time, Play + Options ----------
  const _update = updateHome;
  updateHome = function () {
    _update();
    if (!isHome()) return;
    document.body.classList.remove('ring', 'home-big');
    paintTabs();
    const it = homeItem(); if (!it) return;
    const title = $1('#home-title'), cta = $1('#home-cta');
    if (it.type === 'game' && it.g.media.logo) {
      const g = it.g;
      title.innerHTML = `<img class="h2-logo" src="${g.media.logo}" alt="${esc(g.title)}">`;
      title.querySelector('img').onerror = () => { title.textContent = g.title; };
    }
    if (it.g && (it.type === 'game' || it.type === 'app' || it.type === 'lwatch') && cta && !cta.querySelector('.h2-opt'))
      cta.insertAdjacentHTML('beforeend', '<span class="cta h2-opt"><span class="g options"></span>Options</span>');
  };
  $1('#home-cta').addEventListener('click', e => {
    const b = e.target.closest('.cta'); if (!b || !isHome() || mode !== 'shelf' || tabAt >= 0) return;
    if (b.classList.contains('h2-opt')) act('menu'); else homeAct('ok');
  });

  // ---------- Tabs in the top bar ----------
  const TABS = [['home', 'Home'], ['games', 'Games'], ['apps', 'Apps'], ['music', 'Music']];
  const nav = document.createElement('nav'); nav.id = 'h2-tabs';
  $1('header .brand').after(nav);
  let tabAt = -1;   // -1: the focus is on the rows, not the tabs
  function paintTabs() {
    nav.innerHTML = TABS.map(([, t], i) => `<span data-i="${i}" class="${i === 0 ? 'on' : ''} ${i === tabAt ? 'focus' : ''}">${t}</span>`).join('');
    document.body.classList.toggle('h2-ontabs', tabAt >= 0);
  }
  function leaveTabs() { if (tabAt < 0) return; tabAt = -1; paintTabs(); renderHints(); }
  function openTab(i) {
    const k = TABS[i][0];
    leaveTabs();
    if (k === 'home') { if (!isHome()) goHome(); return; }
    if (k === 'games') { const j = tabs.findIndex(t => t.id === 'library'); if (j >= 0) { mode = 'shelf'; tabIdx = j; filterIdx = 0; sfx.tab(); rebuild(); } }
    else if (k === 'apps') window.openAllApps && openAllApps();
    else if (k === 'music') window.openMusicRoom && openMusicRoom();
  }
  nav.addEventListener('click', e => { const s = e.target.closest('span[data-i]'); if (s) openTab(+s.dataset.i); });

  const _orbitAct = window.orbitAct;
  window.orbitAct = function (a) {
    const free = isHome() && mode === 'shelf' && !nowPlaying && !overlayOpen();
    if (tabAt >= 0 && !free) leaveTabs();
    if (tabAt >= 0) {
      if (a === 'left' || a === 'tabPrev') { if (tabAt > 0) { tabAt--; sfx.move(); paintTabs(); } }
      else if (a === 'right' || a === 'tabNext') { if (tabAt < TABS.length - 1) { tabAt++; sfx.move(); paintTabs(); } }
      else if (a === 'ok') openTab(tabAt);
      else if (a === 'down' || a === 'back') { leaveTabs(); sfx.move(); updateHome(); }
      else if (a === 'menu') { leaveTabs(); return false; }   // Options opens the Orbit menu as usual
      return true;
    }
    if (_orbitAct && _orbitAct(a)) return true;
    if (free && !window.watchMode && ((a === 'up' && homeRow === 0) || a === 'tabPrev' || a === 'tabNext')) {
      tabAt = a === 'tabNext' ? 1 : a === 'tabPrev' ? TABS.length - 1 : 0;
      sfx.move(); paintTabs(); renderHints(); return true;
    }
    return false;
  };

  // ---------- Button help at the bottom ----------
  const _hints = renderHints;
  renderHints = function () {
    if (mode === 'menu' || !isHome() || window.watchMode) return _hints();
    const H = (g, t, a) => `<span class="h" data-act="${a}"><span class="g ${g}"></span>${t}</span>`;
    const el = $1('#hints');
    if (tabAt >= 0) { el.innerHTML = '<span class="count"></span>' + H('cross', 'Open', 'ok') + H('circle', 'Back', 'back'); return; }
    const it = homeItem();
    const verb = !it ? 'Open' : it.type === 'game' ? 'Play' : it.type === 'video' || it.type === 'watch' ? 'Watch' : it.type === 'lmode' && it.m !== 'stats' && it.m !== 'files' ? 'Start' : 'Open';
    const opts = it && it.g && (it.type === 'game' || it.type === 'app' || it.type === 'lwatch');
    el.innerHTML = '<span class="count"></span>' + H('cross', verb, 'ok')
      + (it && it.type === 'game' ? H('triangle', it.g.fav ? 'Unfavourite' : 'Favourite', 'quick') : '')
      + H('options', opts ? 'Options' : 'Menu', 'menu');
  };

  paintTabs();
  if (isHome()) renderHome();
})();
