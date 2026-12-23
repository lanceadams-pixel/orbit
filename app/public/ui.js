'use strict';
// Orbit 3.8 layout on top of app.js:
//  - Home is an orbit: the game you're on sits in the middle and the others circle it. Down leaves the ring
//    for the rows (modes, favourites, watching, news).
//  - Library and Apps are a grid, so many more games show at once. Opening one still opens its case.
(() => {
  const make = (tag, id) => { const e = document.createElement(tag); e.id = id; document.body.appendChild(e); return e; };

  // ---------- Home: the ring ----------
  const ring = document.createElement('div'); ring.id = 'home-ring';
  document.querySelector('#home').appendChild(ring);
  const nav = make('nav', 'home-nav');
  const isRing = r => !!r && r.key === 'games';
  // Where each neighbour sits, as a fraction of the ring's radius. Moving one step walks every item along this path.
  const SPOTS = { '-3': [0, -1], '-2': [-.866, -.5], '-1': [-.866, .5], 0: [0, 0], 1: [.866, -.5], 2: [.866, .5], 3: [0, 1] };

  function faceOf(it) {
    if (it.type === 'library') return { art: '', name: 'All games', grid: it.sample };
    const g = it.g;
    return { art: g.media.front || g.media.icon || g.media.hero || '', name: g.title };
  }
  function buildRing(items) {
    ring.innerHTML = items.map((it, i) => {
      const f = faceOf(it);
      const inner = f.grid ? `<span class="rg">${f.grid.map(g => `<i style="background-image:url('${g.media.front || g.media.icon || ''}')"></i>`).join('')}</span>`
        : f.art ? `<span class="ra" style="background-image:url('${f.art}')"></span>` : `<span class="rt">${esc(f.name)}</span>`;
      return `<div class="orb" data-i="${i}"><div class="orb-face">${inner}</div><div class="orb-name">${esc(f.name)}</div></div>`;
    }).join('');
  }
  function paintRing() {
    const ri = homeRows.findIndex(isRing), rows = document.querySelector('#home-rows');
    if (rows.children[ri]) rows.children[ri].dataset.ring = '1';
    if (ri < 0) { ring.innerHTML = ''; ring.dataset.sig = ''; return; }
    const items = homeRows[ri].items, n = items.length;
    const sig = items.map(it => it.g ? it.g.id + (it.g.media.front || it.g.media.icon || '') : it.type + it.count).join('|');
    if (ring.dataset.sig !== sig) { buildRing(items); ring.dataset.sig = sig; }
    const c = Math.min(homeCols[ri] || 0, n - 1);
    [...ring.children].forEach((el, i) => {
      let d = ((i - c) % n + n) % n; if (d > n / 2) d -= n;
      const spot = Math.abs(d) <= 3 ? SPOTS[d] : null;
      el.classList.toggle('gone', !spot);
      el.classList.toggle('mid', d === 0);
      el.classList.toggle('low', d === 3);
      el.classList.toggle('top', d === -3);
      const [x, y] = spot || [0, 1];
      el.style.setProperty('--x', x); el.style.setProperty('--y', y);
    });
  }
  ring.addEventListener('click', e => {
    const o = e.target.closest('.orb'); if (!o) return;
    const i = +o.dataset.i;
    const ri = homeRows.findIndex(isRing); if (ri < 0) return;
    homeRow = ri; homeCols[ri] = i; updateHome(); homeAct('ok');   // one click starts it
  });

  // Shortcuts under the ring. A controller gets to the same places with Down.
  const WATCH = ['apps', 'netflix', 'crunchyroll', 'yt-history', 'yt-subs', 'videos'];
  const PILLS = [['games', 'Games'], ['watch', 'Watch'], ['music', 'Music'], ['learn', 'Learn']];
  function paintNav() {
    const r = homeRows[homeRow], it = homeItem();
    const on = isRing(r) ? 'games' : it && (it.type === 'musicroom' || it.m === 'music') ? 'music' : it && it.m === 'learn' ? 'learn' : r && WATCH.includes(r.key) ? 'watch' : '';
    nav.innerHTML = PILLS.filter(([k]) => k !== 'games' || homeRows.some(isRing)).map(([k, t]) => `<span data-k="${k}" class="${k === on ? 'on' : ''}">${t}</span>`).join('');
  }
  nav.addEventListener('click', e => {
    const s = e.target.closest('span'); if (!s) return;
    const k = s.dataset.k;
    if (k === 'music') return window.openMusicRoom && openMusicRoom();
    if (k === 'learn') return window.openLearn && openLearn();
    const i = homeRows.findIndex(k === 'games' ? isRing : r => WATCH.includes(r.key));
    if (i >= 0) { homeRow = i; sfx.tab(); updateHome(); }
  });

  const _updateHome = updateHome;
  updateHome = function () {
    _updateHome();
    setFilters(false); document.body.classList.remove('grid');   // Home never draws the Library / Apps grid under itself
    document.body.classList.toggle('ring', isRing(homeRows[homeRow]));
    paintRing(); paintNav();
  };
  const _homeAct = homeAct;
  homeAct = function (a) {
    const r = homeRows[homeRow];
    if (isRing(r) && (a === 'left' || a === 'right') && r.items.length > 1) {   // the ring goes round
      const n = r.items.length;
      homeCols[homeRow] = ((homeCols[homeRow] || 0) + (a === 'right' ? 1 : n - 1)) % n;
      sfx.move(); updateHome(); return;
    }
    _homeAct(a);
  };

  // ---------- Library and Apps: the grid ----------
  const grid = make('div', 'grid');
  const track = document.createElement('div'); track.className = 'g-track'; grid.appendChild(track);
  let cells = new Map(), cellsFor = null, cols = 6, onFilters = false, mouseFocus = false, lastFirst = null;
  const useGrid = () => !(tabs[tabIdx] && tabs[tabIdx].id === 'home') && mode !== 'open' && !(mode === 'menu' && modeBeforeMenu === 'open');
  const hasFilters = () => tabs[tabIdx] && tabs[tabIdx].id === 'library';

  function cellHtml(g) {
    if (g.platform === 'media') return appFaceHtml(g, 'small');
    const p = lib.platforms[g.platform] || {};
    const art = g.media.front || g.media.icon || g.media.hero;
    return `${art ? `<div class="g-art" style="background-image:url('${art}')"></div>` : `<div class="g-art gen">${esc(g.title)}</div>`}
      <span class="g-chip" style="--bandBg:${p.bandBg};--bandFg:${p.bandFg}">${esc(p.band || '')}</span>${g.fav ? '<span class="g-fav">★</span>' : ''}`;
  }
  function paintGrid() {
    if (cellsFor !== slots) { cells = new Map(); track.innerHTML = ''; cellsFor = slots; }   // the list was rebuilt
    if (!list.length) return;
    const gap = Math.round(innerHeight * .026), apps = list[0].platform === 'media';
    const w = Math.round(innerHeight * (apps ? .26 : .2)), h = apps ? w : Math.round(innerHeight * .27);
    const room = innerWidth - 112;
    cols = Math.max(1, Math.floor((room + gap) / (w + gap)));
    const left = Math.round((innerWidth - (cols * (w + gap) - gap)) / 2);
    const row = Math.floor(sel / cols), shown = Math.max(1, Math.floor((grid.clientHeight + gap) / (h + gap)));
    const rows = Math.ceil(list.length / cols);
    let first = Math.max(0, Math.min(row - (shown > 1 ? 1 : 0), rows - shown));
    // The mouse picked a cover that's on screen: the grid stays where it is
    if (mouseFocus && lastFirst != null && row >= lastFirst && row < lastFirst + shown) first = Math.max(0, Math.min(lastFirst, rows - 1));
    lastFirst = first;
    const from = Math.max(0, (first - 1) * cols), to = Math.min(list.length, (first + shown + 2) * cols);
    for (const [i, el] of cells) if (i < from || i >= to) { el.remove(); cells.delete(i); }
    for (let i = from; i < to; i++) {
      let el = cells.get(i);
      const key = `${list[i].id}|${!!list[i].fav}`;
      if (!el) {
        el = document.createElement('div'); el.className = 'g-cell'; el.dataset.i = i; el.addEventListener('click', () => { setFilters(false); onCaseClick(i); });
        cells.set(i, el); track.appendChild(el);
      }
      if (el.dataset.key !== key) { el.innerHTML = cellHtml(list[i]); el.dataset.key = key; }
      el.style.cssText = `left:${left + (i % cols) * (w + gap)}px;top:${Math.floor(i / cols) * (h + gap)}px;width:${w}px;height:${h}px`;
      el.classList.toggle('sel', i === sel && !onFilters);
    }
    track.style.transform = `translateY(${-first * (h + gap)}px)`;
  }
  function setFilters(on) {
    onFilters = !!on && hasFilters();
    document.body.classList.toggle('on-filters', onFilters);
  }
  const _layout = layout;
  layout = function () {
    const g = useGrid();
    document.body.classList.toggle('grid', g);
    if (g) paintGrid(); else _layout();
  };
  addEventListener('resize', () => { if (!isHome()) layout(); });

  // Called by act() on the Library and Apps screens (not while a case is open)
  window.gridAct = function (a) {
    if (onFilters && !hasFilters()) setFilters(false);
    if (onFilters) {
      if (a === 'left') switchFilter(-1);
      else if (a === 'right') switchFilter(1);
      else if (a === 'down' || a === 'ok' || a === 'back') { setFilters(false); sfx.move(); update(); }
      else return a !== 'tabPrev' && a !== 'tabNext';
      return true;
    }
    if (a === 'left') move(-1);
    else if (a === 'right') move(1);
    else if (a === 'up') { if (sel >= cols) move(-cols); else if (hasFilters()) { setFilters(true); sfx.move(); update(); } }
    else if (a === 'down') { if (Math.floor(sel / cols) < Math.floor((list.length - 1) / cols)) move(cols); }
    else { if (a === 'tabPrev' || a === 'tabNext') setFilters(false); return false; }
    return true;
  };
  window.gridWheel = d => { setFilters(false); move(d * cols); };
  // The mouse pointer is over cover i (input.js): it gets the focus, without sliding the grid
  window.gridHover = i => {
    if (!list[i] || (i === sel && !onFilters) || mode !== 'shelf') return;
    setFilters(false); sel = i; mouseFocus = true;
    try { update(); } finally { mouseFocus = false; }
  };
})();
