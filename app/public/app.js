'use strict';
// While a game is in front Orbit rests (main.js): every repeating job on these pages waits until Orbit is back
let resting = false;
{ const every = window.setInterval.bind(window); window.setInterval = (f, ms, ...a) => every((...x) => { if (!resting) f(...x); }, ms, ...a); }
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PLATFORM_ORDER = ['pc', 'ps4', 'switch', 'ps2', 'ps1', 'psp', 'gc', 'wii', 'n64', 'snes', 'nes', '3ds', 'nds', 'gba', 'gbc', 'gb'];

let lib = { games: [], platforms: {} };
let gm = { on: false };   // game mode (see orbit.js): games only, background apps closed
let tabs = [{ id: 'all', label: 'All' }];
let filters = [{ id: 'all', label: 'All games' }], filterIdx = 0;   // Library filters
let tabIdx = 0;
let list = [];          // games in the current tab
let sel = 0;            // selected index in list
let mode = 'shelf';     // shelf | open | menu
let actionIdx = 0;      // focused button when a case is open
let menuIdx = 0;
let slots = [];

// ---------- Sounds (synthesised, no files) ----------
let ac = null;
function tone(freq, dur = .06, type = 'sine', vol = .045, slideTo = null) {
  const pack = (settings && settings.sounds) || 'soft';
  if (pack === 'off') return;
  if (pack === 'retro') { type = 'square'; vol *= .55; freq = Math.round(freq / 1.5); if (slideTo) slideTo = Math.round(slideTo / 1.5); }
  if (pack === 'glass') { type = 'sine'; freq *= 1.6; if (slideTo) slideTo *= 1.6; dur *= 1.6; vol *= .8; }
  try {
    ac = ac || new AudioContext();
    if (ac.state === 'suspended') ac.resume();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + .02);
  } catch {}
}
const sfx = {
  move:   () => tone(1250, .035, 'triangle', .03),
  tab:    () => tone(700, .06, 'triangle', .04, 900),
  open:   () => { tone(520, .12, 'sine', .05, 780); setTimeout(() => tone(1040, .14, 'sine', .035), 90); },
  close:  () => tone(620, .12, 'sine', .045, 380),
  launch: () => { tone(660, .1, 'sine', .05); setTimeout(() => tone(880, .1, 'sine', .05), 90); setTimeout(() => tone(1320, .22, 'sine', .045), 180); },
  error:  () => tone(220, .2, 'square', .03, 160),
};

// ---------- Data ----------
async function load(keepId) {
  try {
    const r = await fetch('/api/library', { cache: 'no-store' });
    lib = await r.json();
  } catch { setTimeout(() => load(keepId), 1500); return; }
  const order = id => { const i = PLATFORM_ORDER.indexOf(id); return id === 'media' ? 999 : i < 0 ? 500 : i; };
  const present = Object.keys(lib.platforms).sort((a, b) => order(a) - order(b));
  // "All" is games only; TV & video apps have their own shelf at the end
  // Three tabs: Home, Library (with filters for each console and collection) and Apps
  tabs = gm.on ? [{ id: 'library', label: 'Game mode' }]    // game mode: just the games
    : [{ id: 'home', label: 'Home' }, { id: 'library', label: 'Library' }, ...(present.includes('media') ? [{ id: 'media', label: 'Apps' }] : [])];
  const keepFilter = filters[filterIdx] && filters[filterIdx].id;
  // All games: All / Favourites / Recently played / Not played yet, then each console and collection
  filters = [{ id: 'all', label: 'All' }, { id: 'fav', label: '★ Favourites' }, { id: 'recent', label: 'Recently played' }, { id: 'new', label: 'Not played yet' },
    ...present.filter(id => id !== 'media').map(id => ({ id, label: lib.platforms[id].label })), ...collectionTabs()];
  filterIdx = Math.max(0, filters.findIndex(x => x.id === keepFilter));
  if (tabIdx >= tabs.length) tabIdx = 0;
  rebuild(keepId);
  if (lib.scanning) setTimeout(() => load(currentId()), 1500);
}

const currentId = () => list[sel] && list[sel].id;

function sortGames(games) {
  return games.slice().sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || a.title.localeCompare(b.title));
}

function rebuild(keepId) {
  const tab = tabs[tabIdx].id === 'library' ? (filters[filterIdx] || filters[0]).id : tabs[tabIdx].id;
  document.body.classList.toggle('home', tab === 'home');
  document.body.classList.toggle('library', tabs[tabIdx].id === 'library');
  document.body.classList.toggle('media-tab', tab === 'media');
  const lzt = document.getElementById('lz-title'); if (lzt) lzt.textContent = tab === 'media' ? 'All apps' : 'All games';
  renderFilters();
  if (tab === 'home') { list = []; slots = []; $('#shelf').innerHTML = ''; renderTabs(); $('#empty').hidden = true; renderHome(); return; }
  list = tab === 'media'
    ? lib.games.filter(g => g.platform === 'media')   // apps keep their fixed order
    : tab === 'fav' ? sortGames(lib.games.filter(g => g.fav && g.platform !== 'media'))
    : tab === 'recent' ? sortGames(lib.games.filter(g => g.lastPlayed && g.platform !== 'media'))
    : tab === 'new' ? lib.games.filter(g => !g.lastPlayed && g.platform !== 'media').sort((a, b) => a.title.localeCompare(b.title))
    : tab.startsWith('col:') ? sortGames(lib.games.filter(g => g.platform !== 'media' && inCollection(g, tab.slice(4))))
    : sortGames(lib.games.filter(g => (tab === 'all' && g.platform !== 'media') || g.platform === tab));
  const idx = keepId ? list.findIndex(g => g.id === keepId) : -1;
  sel = idx >= 0 ? idx : Math.min(sel, Math.max(0, list.length - 1));
  renderTabs();
  renderShelf();
  $('#empty').hidden = list.length > 0;
  update();
}

// ---------- Rendering ----------
function renderFilters() {
  const el = $('#filters'); if (!el) return;
  el.innerHTML = filters.map((x, i) => `<span class="filter ${i === filterIdx ? 'on' : ''}" data-i="${i}">${esc(x.label)}</span>`).join('');
  const on = el.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function switchFilter(d) {
  if (filters.length < 2) return;
  const keep = currentId();
  filterIdx = (filterIdx + d + filters.length) % filters.length;
  sfx.tab(); sel = 0; rebuild(keep);
}
function renderTabs() {
  $('#tabs').innerHTML = tabs.map((t, i) => `<div class="tab ${i === tabIdx ? 'on' : ''}" data-i="${i}">${esc(t.label)}</div>`).join('');
}

// An app is shown as its bare logo (public/logos, drawn from Simple Icons, CC0). Apps without one use their icon with
// its plain background taken off, or their name. A picture the user picked always wins.
const APP_LOGOS = new Set(['media-youtube', 'media-youtube-music', 'media-netflix', 'media-apple-music', 'media-crunchyroll', 'media-brave', 'media-spotify', 'music-room']);
function appFaceHtml(g, cls = '') {
  const icon = g.media && g.media.icon, own = icon && /custom-/.test(icon);
  const src = !own && APP_LOGOS.has(g.id) ? `logos/${g.id}.svg` : icon || '';
  const pic = !src ? `<div class="app-word">${esc(g.title)}</div>`
    : `<img class="app-logo" src="${src}" alt="${esc(g.title)}"${src === icon && !own ? ' onload="bareLogo(this)"' : ''}>`;
  return `<div class="app-face logo-only ${cls}">${pic}<div class="app-tag">${esc(g.title)}</div></div>`;
}
// Takes a plain square background off an icon: everything that touches the edge and has the corner's colour becomes see-through
const bareDone = new Map();
function bareLogo(img) {
  img.onload = null;
  const key = img.src; if (bareDone.has(key)) { const v = bareDone.get(key); if (v) img.src = v; return; }
  bareDone.set(key, '');
  try {
    const w = img.naturalWidth, h = img.naturalHeight; if (!w || !h || w * h > 4e6) return;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
    const im = x.getImageData(0, 0, w, h), p = im.data, at = (X, Y) => (Y * w + X) * 4;
    const corners = [at(1, 1), at(w - 2, 1), at(1, h - 2), at(w - 2, h - 2)], b = [p[corners[0]], p[corners[0] + 1], p[corners[0] + 2]];
    const far = i => Math.max(Math.abs(p[i] - b[0]), Math.abs(p[i + 1] - b[1]), Math.abs(p[i + 2] - b[2]));
    if (corners.some(i => p[i + 3] < 250 || far(i) > 12)) return;   // already see-through, or a picture rather than a plain background
    const seen = new Uint8Array(w * h), todo = [];
    const add = (X, Y) => { if (X < 0 || Y < 0 || X >= w || Y >= h) return; const n = Y * w + X; if (!seen[n]) { seen[n] = 1; todo.push(n); } };
    for (let X = 0; X < w; X++) { add(X, 0); add(X, h - 1); } for (let Y = 0; Y < h; Y++) { add(0, Y); add(w - 1, Y); }
    while (todo.length) {
      const n = todo.pop(), i = n * 4, f = far(i);
      if (f > 90) continue;                       // the logo itself
      if (f <= 14) { p[i + 3] = 0; const X = n % w, Y = (n - X) / w; add(X - 1, Y); add(X + 1, Y); add(X, Y - 1); add(X, Y + 1); continue; }
      const a = Math.min(1, f / 90);              // the soft edge: take the background colour back out of it
      for (let k = 0; k < 3; k++) p[i + k] = Math.max(0, Math.min(255, (p[i + k] - b[k] * (1 - a)) / a));
      p[i + 3] = Math.round(a * 255);
    }
    x.putImageData(im, 0, 0);
    let l = w, t = h, r = 0, d = 0;               // and the empty space round the logo goes too
    for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++) if (p[at(X, Y) + 3] > 20) { if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > d) d = Y; }
    if (r <= l || d <= t) return;
    const o = document.createElement('canvas'); o.width = r - l + 1; o.height = d - t + 1; o.getContext('2d').drawImage(c, -l, -t);
    const url = o.toDataURL('image/png'); bareDone.set(key, url); img.src = url;
  } catch {}
}
function appTileHtml(g) {
  return `<div class="case apptile">${appFaceHtml(g)}</div><div class="shadow"></div>`;
}

function caseHtml(g) {
  if (g.platform === 'media') return appTileHtml(g);
  const p = lib.platforms[g.platform];
  const front = g.media.front, hero = g.media.hero || g.media.front;
  const icon = g.media.icon;
  const art = front
    ? `<div class="art" style="background-image:url('${front}')"></div>`
    : icon
      ? `<div class="art composed"><div class="comp-bg" ${hero ? `style="background-image:url('${hero}')"` : ''}></div><img class="comp-icon" src="${icon}" alt=""><div class="comp-title">${esc(g.title)}</div></div>`
      : `<div class="art gen">${esc(g.title)}</div>`;
  const itemArt = icon || hero || front;
  let item;
  if (p.item === 'disc') item = `<div class="item disc"><div class="disc-spin"></div></div>`;
  else item = `<div class="item ${p.item}"><div class="label"></div></div>`;
  return `
    <div class="case ${p.item === 'disc' ? '' : 'no-disc'}">
      <div class="face back" ${hero ? `style="background-image:url('${hero}')"` : ''}></div>
      <div class="face spine"><div class="sp-band">${esc(p.band)}</div><div class="sp-title">${esc(g.title)}</div></div>
      <div class="face edge"></div>
      <div class="face top"></div>
      <div class="face bottom"></div>
      <div class="face tray"></div>
      ${item.replace('class="item', `style="--art:${itemArt ? `url('${itemArt}')` : 'none'}" class="item`)}
      <div class="lid">
        <div class="lid-front"><div class="band">${esc(p.band)}</div>${art}<div class="gloss"></div></div>
        <div class="lid-in"></div>
      </div>
    </div>
    <div class="shadow"></div>`;
}

function renderShelf() {
  const shelf = $('#shelf');
  shelf.innerHTML = '';
  // Cases are only built near the selection, so a library of thousands of ROMs stays quick
  slots = list.map((g, i) => {
    const p = lib.platforms[g.platform];
    const el = document.createElement('div');
    el.className = 'slot far';
    el.style.cssText = `--w:${p.case[0]}px;--h:${p.case[1]}px;--d:${p.case[2]}px;--shell:${p.shell};--bandBg:${p.bandBg};--bandFg:${p.bandFg}`;
    shelf.appendChild(el);
    return el;
  });
}
const NEAR = 10;
function fillSlot(i) {
  const el = slots[i];
  if (el.dataset.filled) return;
  el.innerHTML = caseHtml(list[i]);
  el.querySelector('.case').addEventListener('click', () => onCaseClick(i));
  el.dataset.filled = '1';
}

function layout() {
  const vw = innerWidth, vh = innerHeight;
  const k = Math.min(vh / 1000, vw / 1500);
  $('#shelf').style.transform = `translateY(${-vh * .02}px) scale(${k})`;
  const gap = 330, step = 120;
  slots.forEach((el, i) => {
    const o = i - sel, a = Math.abs(o), s = Math.sign(o);
    if (a > NEAR) {
      if (!el.classList.contains('far')) el.classList.add('far');
      if (a > NEAR * 4 && el.dataset.filled) { el.innerHTML = ''; delete el.dataset.filled; } // free memory far away
      return;
    }
    fillSlot(i);
    let x, z, ry, op = 1;
    if (mode === 'open') {
      if (o === 0) { x = -vw * .12 / k; z = 30; ry = 0; }
      else { x = s * (gap + (a - 1) * step) * 1.6; z = -400; ry = s * -70; op = 0; }
    } else if (o === 0) { x = 0; z = 140; ry = 0; }
    else { x = s * (gap + (a - 1) * step); z = -60 - a * 40; ry = s * -62; }
    el.style.transform = `translate3d(${x}px, 0, ${z}px) rotateY(${ry}deg)`;
    el.style.opacity = a > 7 ? 0 : op;
    el.classList.toggle('far', a > 9);
    el.classList.toggle('near-edge', a > 7);
    el.classList.toggle('sel', o === 0);
    el.classList.toggle('dim', o !== 0);
    el.classList.toggle('open', o === 0 && mode === 'open');
  });
}

let bgFlip = 0, lastBg = '';
function setBackground(url) {
  if (url === lastBg) return; lastBg = url;
  document.body.classList.toggle('bg-px', isPixel(url));
  const layers = document.querySelectorAll('#bg .layer');
  bgFlip ^= 1;
  layers[bgFlip].style.backgroundImage = url ? `url('${url}')` : 'none';
  layers[bgFlip].classList.add('on');
  layers[bgFlip ^ 1].classList.remove('on');
}

function timeAgo(ts) {
  if (!ts) return 'Never played';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 2) return 'Played just now';
  if (m < 60) return `Played ${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `Played ${h} h ago`;
  const d = Math.round(h / 24); return d === 1 ? 'Played yesterday' : `Played ${d} days ago`;
}

function playTime(min) {
  if (!min) return '';
  if (min < 60) return `${Math.max(1, Math.round(min))} min played`;
  const h = min / 60; return `${h < 10 ? h.toFixed(1) : Math.round(h)} h played`;
}

function update() {
  if (isHome()) { updateHome(); return; }
  layout();
  const g = list[sel];
  document.body.classList.toggle('is-open', mode === 'open');
  if (!g) { $('#cap-title').textContent = ''; $('#cap-sub').innerHTML = ''; setBackground(''); renderHints(); return; }
  const p = lib.platforms[g.platform];
  setBackground(g.media.hero || g.media.front || '');
  const chip = `<span class="chip" style="--bandBg:${p.bandBg};--bandFg:${p.bandFg}">${esc(p.band)}</span>`;
  $('#cap-title').textContent = g.title;
  $('#cap-sub').innerHTML = `${chip}<span>${esc(g.publisher || g.source)}</span><span>·</span><span>${timeAgo(g.lastPlayed)}</span>`;
  $('#info-logo').innerHTML = g.media.logo ? `<img src="${g.media.logo}" alt="${esc(g.title)}">` : `<h1>${esc(g.title)}</h1>`;
  $('#info-meta').innerHTML = `${chip}<span>${esc(g.publisher || g.source)}</span>${g.year ? `<span>${esc(g.year)}</span>` : ''}<span>${timeAgo(g.lastPlayed)}</span>${g.playtime ? `<span>${playTime(g.playtime)}</span>` : g.plays ? `<span>${g.plays} launch${g.plays > 1 ? 'es' : ''}</span>` : ''}`;
  $('#info-desc').textContent = (g.info && g.info.description) || '';
  $('#btn-play').lastChild.textContent = g.platform === 'media' ? 'Open' : 'Play';
  $('#btn-play').classList.toggle('focus', actionIdx === 0);
  $('#btn-close').classList.toggle('focus', actionIdx === 1);
  $('#btn-fav').classList.toggle('focus', actionIdx === 2);
  $('#btn-fav').lastChild.textContent = g.fav ? 'Unfavourite' : 'Favourite';
  renderHints();
}

function renderHints() {
  const H = (g, t, a) => `<span class="h" data-act="${a}"><span class="g ${g}"></span>${t}</span>`;   // click = same as the button
  const count = `<span class="count">${list.length} game${list.length === 1 ? '' : 's'}</span>`;
  if (mode !== 'menu' && isHome()) {
    const it = homeItem();
    $('#hints').innerHTML = `<span class="count"></span>` + H('cross', it && (it.type === 'video' || it.type === 'watch') ? 'Watch' : it && (it.type === 'app' || it.type === 'library') ? 'Open' : 'Play', 'ok') + (it && it.type === 'game' ? H('triangle', it.g.fav ? 'Unfavourite' : 'Favourite', 'quick') : '') + H('options', 'Menu', 'menu');
    return;
  }
  if (gm.on && mode !== 'menu') {   // game mode: Triangle plays straight away, Cross shows the game, Square favourites
    const fav = list[sel] && list[sel].fav ? 'Unfavourite' : 'Favourite';
    $('#hints').innerHTML = gmStrip() + (mode === 'open'
      ? H('cross', 'Select', 'ok') + H('triangle', 'Play now', 'quick') + H('square', fav, 'fav') + H('circle', 'Back', 'back')
      : H('triangle', 'Play now', 'quick') + H('cross', 'Details', 'ok') + H('square', fav, 'fav') + H('options', 'Exit game mode', 'menu'));
    return;
  }
  if (mode === 'open') $('#hints').innerHTML = count + H('cross', 'Select', 'ok') + H('circle', 'Back', 'back');
  else if (mode === 'menu') $('#hints').innerHTML = count + H('cross', 'Select', 'ok') + H('circle', 'Close', 'back');
  else if (list[sel] && list[sel].platform === 'media') $('#hints').innerHTML = H('cross', 'Open', 'ok') + H('circle', 'Home', 'back') + H('options', 'Menu', 'menu');
  else $('#hints').innerHTML = count + H('cross', 'Play', 'ok') + H('square', list[sel] && list[sel].fav ? 'Remove star' : 'Star', 'fav') + `<span class="h" data-act="tabNext"><span class="g txt">L1 R1</span>Filter</span>` + H('circle', 'Home', 'back') + H('options', 'Menu', 'menu');
}

// What game mode has done, bottom left: Claude slowed down, apps closed, graphics memory freed
function gmStrip() {
  const s = [];
  if (gm.claude && gm.claude.slowed) s.push('Claude slowed down');
  if (gm.quiet) s.push(`${gm.quiet} other programs kept quiet`);
  const n = (gm.closed || []).filter(r => r.closed).length; if (n) s.push(`${n} app${n > 1 ? 's' : ''} closed`);
  if (gm.freedMB >= 100) s.push(`${(gm.freedMB / 1024).toFixed(1)} GB graphics memory free`);
  if (gm.busy) s.push(esc(gm.busy));
  return `<span class="count gm-strip">${s.map(x => `<span>${x}</span>`).join('')}</span>`;
}

// ---------- Actions ----------
function move(d) {
  if (!list.length) return;
  const n = Math.max(0, Math.min(list.length - 1, sel + d));
  if (n !== sel) { sel = n; sfx.move(); update(); }
}

// Up/Down on the shelf: jump to the next/previous starting letter (handy with big ROM collections)
const firstLetter = g => { const c = (g.title || '').trim().charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
function jumpLetter(d) {
  if (!list.length) return;
  const cur = firstLetter(list[sel]);
  let i = sel;
  if (d > 0) { while (i < list.length - 1 && firstLetter(list[i]) === cur) i++; }
  else {
    while (i > 0 && firstLetter(list[i - 1]) === cur) i--;          // start of this letter
    if (i === sel && i > 0) { i--; const prev = firstLetter(list[i]); while (i > 0 && firstLetter(list[i - 1]) === prev) i--; }
  }
  if (i !== sel) { sel = i; sfx.move(); update(); toast(firstLetter(list[sel])); }
}

function switchTab(d) {
  if (tabs.length < 2) return;
  const keep = currentId();
  tabIdx = (tabIdx + d + tabs.length) % tabs.length;
  sfx.tab();
  rebuild(keep);
}

// Back to Home from All games / All apps (Home has no tab bar)
function goHome() {
  const i = tabs.findIndex(t => t.id === 'home'); if (i < 0) return;
  mode = 'shelf'; document.body.classList.remove('on-filters'); tabIdx = i; sfx.tab(); rebuild();
}
function openCase() { if (!list[sel]) return; mode = 'open'; actionIdx = 0; $('#info-note').textContent = ''; sfx.open(); update(); }
function closeCase() { mode = 'shelf'; sfx.close(); update(); }

// ---------- Playing: one game at a time; the hub steps aside while it runs ----------
let launching = false;
let nowPlaying = null;   // { id, title } while a game is running
let statusTimer = null;

// The playing screen has two faces: "Now playing" (Cross = back to game, Circle = close) and the
// "Close this game?" question shown after the PS button (Cross = yes close, Circle = no, back to game)
let confirmClose = false;
function renderPlaying() {
  $('#playing').classList.toggle('confirm', confirmClose);
  const isApp = nowPlaying && nowPlaying.kind === 'media';
  $('#playing-label').textContent = confirmClose ? (isApp ? 'Close this app?' : 'Close this game?') : (isApp ? 'Now watching' : 'Now playing');
  $('#pl-ok-text').textContent = confirmClose ? 'Yes, close it' : (isApp ? 'Return to app' : 'Return to game');
  $('#pl-back-text').textContent = confirmClose ? (isApp ? 'No, keep watching' : 'No, keep playing') : (isApp ? 'Close app' : 'Close game');
  $('#btn-pl-ok').classList.add('focus');
}
function askClose() { confirmClose = true; sfx.open(); renderPlaying(); }
function closeGame() {
  confirmClose = false; renderPlaying();
  sfx.close(); toast(`Closing ${nowPlaying ? nowPlaying.title : 'game'}…`);
  postJson('/api/close').then(r => { if (r && r.note) toast(r.note); else if (r && !r.ok && r.error) toast(r.error, true); });
}
function keepPlaying() { confirmClose = false; renderPlaying(); resumeGame(); }

function showPlaying(r) {
  nowPlaying = r;
  if (r.askClose && !confirmClose) askClose();
  $('#playing-title').textContent = r.title;
  renderPlaying();
  $('#playing').hidden = false;
  if (mode === 'open') mode = 'shelf';
  clearInterval(statusTimer);
  statusTimer = setInterval(checkStatus, 2000);
}
function hidePlaying() {
  nowPlaying = null; confirmClose = false;
  $('#playing').hidden = true;
  clearInterval(statusTimer); statusTimer = null;
  load(currentId());
}
async function checkStatus() {
  try {
    const j = await (await fetch('/api/status', { cache: 'no-store' })).json();
    if (j.running) {
      if (!nowPlaying || nowPlaying.id !== j.running.id || (j.running.askClose && !confirmClose)) showPlaying(j.running);
      else if (confirmClose && !j.running.askClose) { confirmClose = false; renderPlaying(); }   // answered on the controller
      if (nowPlaying && nowPlaying.id === j.running.id) { nowPlaying.askClose = j.running.askClose; nowPlaying.resize = j.running.resize; nowPlaying.mini = j.running.mini; nowPlaying.input = j.running.input; }   // small video window (PS menu)
    }
    else if (nowPlaying) hidePlaying();
  } catch {}
}
async function resumeGame() {
  sfx.open();
  try { await fetch('/api/resume', { method: 'POST' }); } catch {}
}

async function play(game, openUrl, mode) {
  const g = game && game.id ? game : list[sel]; if (!g || launching || nowPlaying) return;
  // YouTube: "PC or couch?" first (ytmode.js), unless YouTube's options say always one of them
  if (g.id === 'media-youtube' && !mode && window.askYtMode) { mode = await window.askYtMode(); if (!mode) return; }
  launching = true;
  sfx.launch();
  toast(`${g.platform === 'media' ? 'Opening' : 'Starting'} ${g.title}…`);
  try {
    const r = await fetch('/api/launch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: g.id, url: openUrl, mode }) });
    const j = await r.json();
    if (j.busy && j.running) { sfx.error(); toast(j.error, true); showPlaying(j.running); }
    else if (!j.ok) { sfx.error(); toast(j.error || 'Could not start the game.', true); $('#info-note').textContent = j.error || ''; }
    else { g.lastPlayed = Date.now(); g.plays = (g.plays || 0) + 1; showPlaying({ id: g.id, title: g.title, kind: g.platform === 'media' ? 'media' : 'game' }); update(); }
  } catch { sfx.error(); toast('The Orbit server is not responding.', true); }
  setTimeout(() => (launching = false), 2500);
}

// ---------- Menu (Options, or PS on the home screen): settings and power, like a console's control centre ----------
let settings = null;
const STARTUP = { open: 'Open Orbit', background: 'Wait in the background', off: 'Off' };
const STARTUP_NEXT = { open: 'background', background: 'off', off: 'open' };
let confirmIdx = -1;   // power items need a second press
const power = (a, label) => ({ label, hint: 'Press again to confirm', power: a, run: () => {
  if (confirmIdx !== menuIdx) { confirmIdx = menuIdx; sfx.move(); renderMenu(); return; }
  closeMenu(); toast(`${label}…`); window.hub && window.hub.power(a);
} });
function buildMenu() {
  const m = [
    // In game mode the first (highlighted) choice is leaving it
    ...(gm.on ? [{ label: 'Exit game mode', hint: 'Brings back your apps', run: () => { closeMenu(); exitGameMode(); } }] : []),
    { label: 'Resume', run: () => closeMenu() },
    { label: 'Refresh library', hint: 'Find new games', run: async () => { closeMenu(); toast('Looking for games…'); await fetch('/api/rescan', { method: 'POST' }); setTimeout(() => load(currentId()), 1500); } },
    ...(gm.on ? [] : [{ label: 'Refresh shows & videos', hint: 'Netflix, Crunchyroll, YouTube', run: async () => {
      closeMenu(); toast('Checking what you were watching… (about a minute)');
      const r = await fetch('/api/feeds/sync', { method: 'POST' }).then(r => r.json()).catch(() => ({}));
      if (r.error) toast(r.error, true); else { feeds = r.sources || feeds; toast('Home updated'); if (isHome()) renderHome(); }
    } }])
  ];
  {
    const sg = selectedGame();
    if (sg && sg.platform !== 'media') m.splice(m.findIndex(x => x.label === 'Resume') + 1, 0,
      { label: 'Save backups', hint: sg.title, run: () => showSaves(sg) });
  }
  if (window.hub) {
    // The PC game that's selected: its PS5-controller switches (and rename / remove for games added by hand)
    const g = selectedGame();
    if (g && g.platform === 'pc') {
      const pd = g.pad || {}, mine = String(g.id).startsWith('custom-');
      m.splice(m.findIndex(x => x.label === 'Resume') + 1, 0,
        { label: `PS5 controller as Xbox: ${pd.ds4 ? 'On' : 'Off'}`, hint: `${g.title} · DS4Windows runs while it plays`, run: () => setPad(g, { ds4: !pd.ds4 }) },
        { label: `Hide real PS5 controller: ${pd.hide ? 'On' : 'Off'}`, hint: `${g.title} · stops double input and a spinning camera (HidHide)`, run: () => setPad(g, { hide: !pd.hide }) },
        ...(mine ? [
          { label: 'Rename this game', hint: g.title, run: () => { closeMenu(); openRename(g); } },
          { label: 'Remove from Orbit', hint: 'Only takes it off the list; nothing is deleted', power: 'remove', run: () => {
            if (confirmIdx !== menuIdx) { confirmIdx = menuIdx; sfx.move(); renderMenu(); return; }
            closeMenu(); removeCustom(g);
          } }] : []));
    }
    m.splice(m.findIndex(x => x.label === 'Refresh library') + 1, 0,
      { label: 'Add a game', hint: "Pick a game's .exe or shortcut on this PC", run: () => { closeMenu(); addGame(); } });
  }
  if (window.hub && settings) {
    if (typeof orbitMenu === 'function') orbitMenu(m);   // orbit.js may still be loading; the menu is built again when opened
    m.push(power('sleep', 'Sleep'), power('restart', 'Restart PC'), power('shutdown', 'Turn off PC'));
    m.push({ label: 'Hide Orbit', hint: 'PS button brings it back', run: () => { closeMenu(); window.hub.hide(); } });
  } else {
    m.push({ label: 'Exit Orbit', run: () => window.close() });
  }
  return m;
}
// The save backups of one game, as a page of the menu
const when = t => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
async function showSaves(g, keepAt = 0) {
  const show = items => { MENU = items; menuIdx = Math.min(keepAt, items.length - 1); confirmIdx = -1; renderMenu(); };
  show([{ label: 'Looking for backups…', hint: g.title, run: () => {} }]);
  const r = await fetch('/api/saves?id=' + encodeURIComponent(g.id), { cache: 'no-store' }).then(r => r.json()).catch(() => ({ ok: false }));
  if ($('#menu').hidden) return;                       // closed while looking
  const back = { label: 'Close', run: () => closeMenu() };
  if (!r.ok || !r.supported) return show([{ label: "No save backups for this game", hint: r.error || "Orbit doesn't know where it keeps its saves", run: () => {} }, back]);
  const restore = b => ({ label: `Restore ${when(b.at)}`, power: 'restore',
    hint: b.undo ? 'What you had before a restore' : r.shared || g.title, run: async () => {
      if (confirmIdx !== menuIdx) { confirmIdx = menuIdx; sfx.move(); renderMenu(); return; }
      closeMenu(); toast('Restoring the save…');
      const x = await postJson('/api/saves/restore', { id: g.id, backup: b.id });
      if (!x.ok) { sfx.error(); toast(x.error || 'Could not restore it.', true); } else toast(`Save restored from ${when(b.at)}.`);
    } });
  show([
    { label: 'Back up now', hint: r.shared || g.title, run: async () => {
      toast('Backing up…');
      const x = await postJson('/api/saves/backup', { id: g.id });
      if (!x.ok) { sfx.error(); toast(x.error || 'Could not back it up.', true); } else toast(x.same ? 'Already backed up: nothing has changed.' : 'Save backed up.');
      if (!$('#menu').hidden) showSaves(g);
    } },
    ...r.list.map(restore),
    ...(r.list.length ? [] : [{ label: 'No backups yet', hint: 'One is made each time you close the game', run: () => {} }]),
    { label: `Automatic backups: ${r.on ? 'On' : 'Off'}`, hint: 'All games', run: async () => { const at = menuIdx; await postJson('/api/saves/set', { on: !r.on }); showSaves(g, at); } },
    back
  ]);
}
function selectedGame() {
  try {   // (also runs while the page is still loading, before the home rows exist)
    if (isHome()) { const it = homeItem(); return it && it.type === 'game' ? it.g : null; }
    const g = list[sel]; return g && g.launch ? g : null;
  } catch { return null; }
}
const postJson = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json()).catch(() => ({ ok: false, error: 'The Orbit server is not responding.' }));
async function setPad(g, change) {
  const r = await postJson('/api/pad', { id: g.id, ...change });
  if (!r.ok) { sfx.error(); toast(r.error || 'Could not change it.', true); return; }
  g.pad = r.pad;
  for (const x of (lib && lib.games) || []) if (x.id === g.id) x.pad = r.pad;
  sfx.move(); MENU = buildMenu(); renderMenu();
  toast(r.note || (r.pad.hide ? `${g.title}: PS5 controller works as Xbox, real one hidden` : r.pad.ds4 ? `${g.title}: PS5 controller works as Xbox` : `${g.title}: normal controller`), !!r.note && /missing|not installed/.test(r.note));
}
async function addGame() {
  toast('Pick the game in the window that opens…');
  const r = await postJson('/api/custom/add');
  if (r.canceled) return;
  if (!r.ok) { sfx.error(); toast(r.error || 'Could not add it.', true); return; }
  toast(`Added ${r.title}. Options → Rename if the name is wrong.`);
  setTimeout(() => load(r.id), 800);
}
async function removeCustom(g) {
  const r = await postJson('/api/custom/remove', { id: g.id });
  if (!r.ok) { sfx.error(); toast(r.error || 'Could not remove it.', true); return; }
  toast(`${g.title} removed from Orbit`); load();
}
let renaming = null;
function openRename(g) {
  renaming = g;
  let box = document.getElementById('rename-box');
  if (!box) {
    box = document.createElement('div'); box.id = 'rename-box';
    box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:#170e37d9';
    box.innerHTML = '<div class="rename-card"><h2>Rename game</h2><input id="rename-input" maxlength="80">'
      + '<small>Type the name, then Enter to save · Esc or ◯ to cancel</small></div>';
    document.body.appendChild(box);
    box.querySelector('input').addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); saveRename(); }
      if (e.key === 'Escape') { e.preventDefault(); closeRename(); }
    });
  }
  box.hidden = false; box.style.display = 'flex';
  const inp = box.querySelector('input'); inp.value = g.title; setTimeout(() => { inp.focus(); inp.select(); }, 30);
}
function closeRename() { const b = document.getElementById('rename-box'); if (b) b.style.display = 'none'; renaming = null; }
async function saveRename() {
  const g = renaming, t = document.getElementById('rename-input').value.trim();
  closeRename();
  if (!g || !t || t === g.title) return;
  const r = await postJson('/api/custom/rename', { id: g.id, title: t });
  if (!r.ok) { sfx.error(); toast(r.error || 'Could not rename it.', true); return; }
  toast(`Renamed to ${r.title}`); load(g.id);
}
let MENU = buildMenu();
if (window.hub) window.hub.getSettings().then(s => { settings = s; MENU = buildMenu(); });
let modeBeforeMenu = 'shelf';
function openMenu() { modeBeforeMenu = mode === 'menu' ? modeBeforeMenu : mode; mode = 'menu'; menuIdx = 0; confirmIdx = -1; MENU = buildMenu(); renderMenu(); $('#menu').hidden = false; sfx.open(); renderHints(); }
function closeMenu() { $('#menu').hidden = true; mode = modeBeforeMenu; confirmIdx = -1; sfx.close(); update(); }
function renderMenu() {
  $('#menu-items').innerHTML = MENU.map((m, i) => {
    const confirming = m.power && confirmIdx === i;
    return `<div class="menu-item ${i === menuIdx ? 'focus' : ''} ${confirming ? 'confirm' : ''}" data-i="${i}">${confirming ? `${m.label}?` : m.label}${confirming ? `<small>Press ✕ again to confirm</small>` : m.hint && !m.power ? `<small>${m.hint}</small>` : ''}</div>`;
  }).join('');
}

let toastTimer;
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.classList.toggle('err', err); t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

function act(a) {
  if (renaming) { if (a === 'back') closeRename(); else if (a === 'ok') saveRename(); return; }   // typing a new name
  if (window.peopleAct && peopleAct(a)) return;   // profile screens (people.js)
  if (window.settingsAct && $('#menu').hidden && settingsAct(a)) return;   // the Settings page (settings.js)
  if (window.musicAct && $('#menu').hidden && musicAct(a)) return;   // the music room, while it's open
  if (window.orbitAct && orbitAct(a)) return;   // setup screen, screensaver, quick settings, stats, viewers
  // While a game runs the hub only offers "Return to game"; every other button is ignored
  if (nowPlaying) {
    if (confirmClose) { if (a === 'ok') closeGame(); else if (a === 'back') keepPlaying(); }
    else { if (a === 'ok') resumeGame(); else if (a === 'back') askClose(); }
    return;
  }
  if (mode === 'menu') {
    if (a === 'up') { menuIdx = (menuIdx + MENU.length - 1) % MENU.length; confirmIdx = -1; sfx.move(); renderMenu(); }
    else if (a === 'down') { menuIdx = (menuIdx + 1) % MENU.length; confirmIdx = -1; sfx.move(); renderMenu(); }
    else if (a === 'ok') MENU[menuIdx].run();
    else if (a === 'back' || a === 'menu') closeMenu();
    return;
  }
  if (a === 'menu') return openMenu();
  if (isHome()) {
    if (a !== 'tabPrev' && a !== 'tabNext') homeAct(a === 'fav' ? 'quick' : a);
    return;
  }
  if (mode === 'open') {
    if (a === 'left' || a === 'right' || a === 'up' || a === 'down') {
      const order = gm.on ? [0, 2, 1] : [0, 1];   // Play, (Favourite), Back
      const i = Math.max(0, order.indexOf(actionIdx)), d = a === 'left' || a === 'up' ? -1 : 1;
      actionIdx = order[(i + d + order.length) % order.length]; sfx.move(); update();
    }
    else if (a === 'ok') { actionIdx === 0 ? play() : actionIdx === 2 ? toggleFav(list[sel]) : closeCase(); }
    else if (a === 'back') closeCase();
    else if (a === 'quick') { if (gm.on) play(); else toggleFav(list[sel]); }
    else if (a === 'fav') toggleFav(list[sel]);
    return;
  }
  if (!gm.on && a === 'back' && !document.body.classList.contains('on-filters')) { goHome(); return; }
  if (!gm.on && (a === 'tabPrev' || a === 'tabNext')) { if (tabs[tabIdx].id === 'library') switchFilter(a === 'tabPrev' ? -1 : 1); return; }
  if (!gm.on && a === 'ok' && list[sel] && !document.body.classList.contains('on-filters')) { play(); return; }
  if (window.gridAct && gridAct(a)) return;   // the Library / Apps grid (ui.js)
  if (a === 'left') move(-1);
  else if (a === 'right') move(1);
  else if (a === 'up') { if (tabs[tabIdx].id === 'library') switchFilter(-1); else jumpLetter(-1); }
  else if (a === 'down') { if (tabs[tabIdx].id === 'library') switchFilter(1); else jumpLetter(1); }
  else if (a === 'tabPrev') switchTab(-1);
  else if (a === 'tabNext') switchTab(1);
  else if (a === 'ok') { if (list[sel] && list[sel].platform === 'media') play(); else openCase(); }
  else if (a === 'quick') { if (gm.on) play(); else toggleFav(list[sel]); }   // game mode: Triangle = play now
  else if (a === 'fav') toggleFav(list[sel]);
}

// ---------- Home screen: Continue playing · TV & Video · Latest on YouTube ----------
const isHome = () => tabs[tabIdx] && tabs[tabIdx].id === 'home' && !nowPlaying;
let homeRows = [], homeRow = 0, homeCols = [], videos = [], feeds = {};
const FEED_APP = { netflix: 'netflix', crunchyroll: 'crunchyroll', 'youtube-subs': 'youtube', 'youtube-history': 'youtube' };
const cleanTitle = t => String(t || '').replace(/^(continue|start|resume)\s+watching\s+/i, '').replace(/^up next:?\s+/i, '');
const appGame = id => lib.games.find(g => g.id === 'media-' + id);
const feedItems = k => (feeds[k] && feeds[k].status === 'ok' && feeds[k].items) || [];
async function loadFeeds() {
  try { feeds = (await (await fetch('/api/feeds', { cache: 'no-store' })).json()).sources || {}; } catch {}
  if (isHome() && mode === 'shelf') renderHome();
}
setInterval(loadFeeds, 2 * 60000);
const YT_TV = id => `https://www.youtube.com/tv#/watch?v=${encodeURIComponent(id)}`;

async function loadVideos() {
  try { videos = (await (await fetch('/api/youtube', { cache: 'no-store' })).json()).videos || []; } catch { videos = []; }
  if (isHome()) renderHome();
}
setInterval(loadVideos, 30 * 60000);

function videoAgo(ts) {
  if (!ts) return '';
  const h = Math.round((Date.now() - ts) / 3600000);
  if (h < 1) return 'Just now'; if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24); return d === 1 ? 'Yesterday' : `${d} days ago`;
}

function buildHomeRows() {
  const games = lib.games.filter(g => g.platform !== 'media');
  const recent = games.filter(g => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 12);
  const rows = [];
  // The Home circle shows your favourites (newest played first); with none it shows recent games
  const favs = games.filter(g => g.fav).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
  const lib4 = { type: 'library', count: games.length, sample: sortGames(games).slice(0, 4) };
  if (favs.length) {
    rows.push({ key: 'games', label: '★ Favourites', items: [...favs.map(g => ({ type: 'game', g })), lib4] });
    if (recent.length) rows.push({ key: 'recent', label: 'Recent games', items: recent.map(g => ({ type: 'game', g })) });
  } else rows.push({ key: 'games', label: recent.length ? 'Recent games' : 'Your games', items: [...(recent.length ? recent : sortGames(games).slice(0, 12)).map(g => ({ type: 'game', g })), lib4] });
  const apps = lib.games.filter(g => g.platform === 'media');
  if (apps.length) rows.push({ key: 'apps', label: 'TV & Video', items: apps.map(g => ({ type: 'app', g })) });
  // From the apps you signed in to
  const nf = feedItems('netflix');
  if (nf.length && appGame('netflix')) rows.push({ key: 'netflix', label: feeds.netflix.kind === 'mylist' ? 'My List on Netflix' : 'Continue watching on Netflix', items: nf.map(w => ({ type: 'watch', app: 'netflix', w })) });
  const cr = feedItems('crunchyroll');
  if (cr.length && appGame('crunchyroll')) rows.push({ key: 'crunchyroll', label: 'Continue watching on Crunchyroll', items: cr.map(w => ({ type: 'watch', app: 'crunchyroll', w })) });
  const yh = feedItems('youtube-history'), ys = feedItems('youtube-subs');
  if (yh.length) rows.push({ key: 'yt-history', label: 'Watch again on YouTube', items: yh.map(v => ({ type: 'video', v })) });
  if (ys.length) rows.push({ key: 'yt-subs', label: 'New from your subscriptions', items: ys.map(v => ({ type: 'video', v })) });
  if (videos.length) rows.push({ key: 'videos', label: ys.length ? 'Gaming on YouTube' : 'Latest on YouTube', items: videos.map(v => ({ type: 'video', v })) });
  return orbitRows(rows).filter(r => r.items.length);
}

// Small pixel-art pictures (old consoles' own screenshots) are scaled up with crisp pixels
const isPixel = u => /\/px-|\/(hero|title)\.png/i.test(u || '');

// The selected game slowly fades through its pictures (still images only)
let slideTimer = null;
function stopSlides() {
  clearInterval(slideTimer); slideTimer = null;
  document.querySelectorAll('.hc-hero.slide').forEach(l => l.remove());
}
function startSlides(g) {
  stopSlides();
  const gal = g.gallery || {};
  const urls = [...new Set([gal.wide || g.media.hero, ...(gal.shots || [])].filter(Boolean))];
  if (urls.length < 2) return;
  let i = 0;
  slideTimer = setInterval(() => {
    if (document.body.classList.contains('asleep')) return;
    const card = document.querySelector('.hrow.big .hslot.focus .hcard.game');
    if (!card || !isHome()) return stopSlides();
    i = (i + 1) % urls.length;
    const u = urls[i];
    const img = new Image();
    img.onload = () => {
      if (!slideTimer) return;
      const layer = document.createElement('div');
      layer.className = 'hc-hero slide' + (isPixel(u) ? ' px' : '');
      layer.style.backgroundImage = `url('${u}')`;
      card.insertBefore(layer, card.querySelector('.hc-logo, .hc-chip'));
      requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add('in')));
      setTimeout(() => card.querySelectorAll('.hc-hero.slide').forEach(l => { if (l !== layer) l.remove(); }), 1700);
      setBackground(u);
    };
    img.src = u;
  }, 5500);
}

function homeCardHtml(it) {
  if (it.type === 'game') {
    const g = it.g, p = lib.platforms[g.platform] || {};
    const art = g.media.front || g.media.icon || g.media.hero;
    const wide = (g.gallery && g.gallery.wide) || g.media.hero || art;
    return `<div class="hcard game" style="--bandBg:${p.bandBg};--bandFg:${p.bandFg}">
      ${art ? `<div class="hc-art" style="background-image:url('${art}')"></div>` : `<div class="hc-art gen">${esc(g.title)}</div>`}
      ${wide ? `<div class="hc-hero ${isPixel(wide) ? 'px' : ''}" style="background-image:url('${wide}')"></div>` : `<div class="hc-hero gen"></div>`}
      ${g.media.logo ? `<div class="hc-logo"><img src="${g.media.logo}" alt=""></div>` : ''}
      <span class="hc-chip">${esc(p.band || '')}</span></div>`;
  }
  if (it.type === 'library') {
    return `<div class="hcard game library"><div class="lib-grid">${it.sample.map(g => `<i style="background-image:url('${g.media.front || g.media.icon || ''}')"></i>`).join('')}</div>
      <div class="lib-label"><b>Your library</b><span>${it.count} games</span></div></div>`;
  }
  if (it.type === 'app') return `<div class="hcard app">${appFaceHtml(it.g, 'small')}</div>`;
  if (!it.v) return orbitCard(it);
  if (it.type === 'watch') {
    const w = it.w, g = appGame(it.app) || {};
    return `<div class="hcard video watch" style="--c:${esc(g.color || '#333')}">
      ${w.image ? `<div class="hc-art" style="background-image:url('${esc(w.image)}')"></div>` : `<div class="hc-art gen" style="--bandBg:var(--c)"></div>`}
      <span class="hc-app">${esc(g.title || '')}</span>
      <div class="hc-cap"><b>${esc(cleanTitle(w.title))}</b></div>
      ${w.progress ? `<div class="hc-prog"><i style="width:${Math.min(100, w.progress)}%"></i></div>` : ''}</div>`;
  }
  const v = it.v;
  return `<div class="hcard video"><div class="hc-art" style="background-image:url('${v.thumb}')"></div><div class="hc-play"></div>
    <div class="hc-cap"><b>${esc(v.title)}</b><span>${[esc(v.channel || ''), videoAgo(v.published)].filter(Boolean).join(' · ')}</span></div></div>`;
}

function renderHome() {
  // Rows come and go (shows, news): keep the focus on the same row and place in it, not on the same number
  const was = homeRows.map((r, i) => [r.key, homeCols[i] || 0]), at = homeRows[homeRow] && homeRows[homeRow].key;
  homeRows = buildHomeRows();
  if (was.length) {
    const cols = new Map(was); homeCols = homeRows.map(r => cols.get(r.key) || 0);
    const i = homeRows.findIndex(r => r.key === at); if (i >= 0) homeRow = i;
  }
  homeRow = Math.min(homeRow, Math.max(0, homeRows.length - 1));
  $('#home-rows').innerHTML = homeRows.map((r, ri) => `
    <div class="hrow ${r.big ? 'big' : ''}" data-r="${ri}"><div class="hrow-label">${esc(r.label)}</div>
      <div class="htrack">${r.items.map((it, ci) => `<div class="hslot" data-r="${ri}" data-c="${ci}">${homeCardHtml(it)}</div>`).join('')}</div>
      ${r.big ? '<div class="big-info"><div class="bi-title"></div><div class="bi-desc"></div><div class="bi-meta"></div></div>' : ''}
    </div>`).join('');
  updateHome();
}

function homeItem() { const r = homeRows[homeRow]; return r && r.items[Math.min(homeCols[homeRow] || 0, r.items.length - 1)]; }

// Full-screen Home: the selected game's pictures slowly take turns filling the screen
let bgSlideTimer = null;
function stopBgSlides() { clearInterval(bgSlideTimer); bgSlideTimer = null; }
function startBgSlides(g) {
  const gal = g.gallery || {};
  const urls = [...new Set([gal.wide || g.media.hero, ...(gal.shots || [])].filter(Boolean))];
  if (urls.length < 2) return;
  let i = 0;
  bgSlideTimer = setInterval(() => {
    if (document.body.classList.contains('asleep')) return;
    if (!isHome() || mode !== 'shelf') return stopBgSlides();
    i = (i + 1) % urls.length;
    const u = urls[i], img = new Image();
    img.onload = () => { if (bgSlideTimer) setBackground(u); };
    img.src = u;
  }, 7000);
}
function updateHome() {
  stopSlides(); stopBgSlides();
  if (!homeRows.length) { renderHints(); return; }
  homeRows.forEach((r, ri) => { homeCols[ri] = Math.min(homeCols[ri] || 0, r.items.length - 1); });
  const rowsEl = $('#home-rows');
  rowsEl.querySelectorAll('.hrow').forEach((el, ri) => {
    el.classList.toggle('on', ri === homeRow);
    el.classList.toggle('above', ri < homeRow);
    const track = el.querySelector('.htrack');
    const slotsEls = track.children, c = homeCols[ri] || 0;
    for (let i = 0; i < slotsEls.length; i++) slotsEls[i].classList.toggle('focus', ri === homeRow && i === c);
    // scroll the row once the focused card gets past the second card, keeping one card visible before it.
    // When the mouse moved the focus, the row stays put while the card is on screen (so it never slides away from the pointer).
    const fr = window.homeMouse && ri === homeRow && slotsEls[c] && slotsEls[c].getBoundingClientRect();
    if (fr && fr.left >= 0 && fr.right <= innerWidth) { /* keep */ }
    else if (homeRows[ri].big) {   // big art: cards change width as focus moves, so work the position out instead of measuring
      const w = innerHeight * 0.42 * 0.7 + 22;
      track.style.transform = `translateX(${-Math.max(0, c - 1) * w}px)`;
    } else {
      const first = slotsEls[0], target = slotsEls[Math.max(0, c - 1)];
      if (first && target) {   // scroll only as far as needed: a row that fits on the screen stays put
        const last = slotsEls[slotsEls.length - 1], left = track.parentElement.getBoundingClientRect().left;
        const spare = Math.max(0, last.offsetLeft + last.offsetWidth - first.offsetLeft + left * 2 - innerWidth);
        track.style.transform = `translateX(${-Math.min(spare, Math.max(0, target.offsetLeft - first.offsetLeft))}px)`;
      }
    }
  });
  // rows above the focused one slide up out of view
  const cur = rowsEl.children[homeRow];
  rowsEl.style.transform = cur ? `translateY(${-cur.offsetTop}px)` : '';

  const it = homeItem(); if (!it) return;
  const big = !!homeRows[homeRow].big;
  document.body.classList.toggle('home-big', big);
  if (big) {
    const info = rowsEl.querySelector('.hrow.big .big-info');
    if (it.type === 'library') {
      setBackground('');
      info.querySelector('.bi-title').textContent = 'Your library';
      info.querySelector('.bi-desc').textContent = '';
      info.querySelector('.bi-meta').innerHTML = `<span>${it.count} games on every system</span><span class="cta small"><span class="g cross"></span>Open library</span>`;
    } else {
      const g = it.g, p = lib.platforms[g.platform] || {};
      setBackground((g.gallery && g.gallery.wide) || g.media.hero || g.media.front || '');
      startSlides(g);
      info.querySelector('.bi-title').textContent = g.title;
      info.querySelector('.bi-desc').textContent = (g.info && g.info.description) || '';
      info.querySelector('.bi-meta').innerHTML = `<span class="chip" style="--bandBg:${p.bandBg};--bandFg:${p.bandFg}">${esc(p.band || '')}</span>`
        + (g.lastPlayed ? `<span>Played ${esc(timeAgo(g.lastPlayed).replace(/^played /i, ''))}</span>` : '')
        + (g.playtime ? `<span>${playTime(g.playtime)}</span>` : '')
        + `<span class="cta small"><span class="g cross"></span>Play</span>`;
    }
    document.body.style.setProperty('--home-accent', '');
    renderHints();
    return;
  }
  const kicker = $('#home-kicker'), title = $('#home-title'), meta = $('#home-meta'), cta = $('#home-cta');
  $('#home-desc').textContent = '';
  document.body.classList.toggle('home-app', it.type === 'app');
  if (orbitHero(it, kicker, title, meta, cta)) { document.body.style.setProperty('--home-accent', ''); renderHints(); return; }
  if (it.type === 'video') {
    const v = it.v;
    setBackground(`https://i.ytimg.com/vi/${v.id}/maxresdefault.jpg`);
    kicker.textContent = homeRows[homeRow].label;
    title.textContent = v.title;
    meta.innerHTML = [v.channel, videoAgo(v.published)].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
    cta.innerHTML = `<span class="cta"><span class="g cross"></span>Watch on YouTube</span>`;
  } else if (it.type === 'watch') {
    const w = it.w, g = appGame(it.app) || {};
    setBackground(w.image || '');
    kicker.textContent = homeRows[homeRow].label;
    title.textContent = cleanTitle(w.title) || g.title;
    meta.innerHTML = `<span>${esc(g.title || '')}</span>${w.progress ? `<span>${Math.round(w.progress)}% watched</span>` : ''}`;
    cta.innerHTML = `<span class="cta"><span class="g cross"></span>${w.progress ? 'Resume' : 'Watch'} on ${esc(g.title || '')}</span>`;
  } else {
    const g = it.g; if (!g) return;                 // nothing in the library yet
    const p = lib.platforms[g.platform] || {};
    setBackground(g.platform === 'media' ? '' : ((g.gallery && g.gallery.wide) || g.media.hero || g.media.front || ''));
    $('#home-desc').textContent = (g.info && g.info.description) || '';
    kicker.textContent = g.platform === 'media' ? 'TV & Video' : homeRows[homeRow].label;
    title.textContent = g.title;
    const chip = `<span class="chip" style="--bandBg:${p.bandBg};--bandFg:${p.bandFg}">${esc(p.band || '')}</span>`;
    meta.innerHTML = g.platform === 'media' ? `<span>${esc(g.source || '')}</span>${appFeedNote(g)}`
      : `${chip}<span>${timeAgo(g.lastPlayed)}</span>${g.playtime ? `<span>${playTime(g.playtime)}</span>` : ''}`;
    cta.innerHTML = `<span class="cta"><span class="g cross"></span>${g.platform === 'media' ? 'Open' : 'Play'}</span>`;
  }
  document.body.style.setProperty('--home-accent', it.type === 'app' ? (it.g.color || '#3b6cff') : '');
  renderHints();
}

// Under an app on Home: whether its shows can appear on Home yet
function appFeedNote(g) {
  const key = { 'media-netflix': 'netflix', 'media-crunchyroll': 'crunchyroll', 'media-youtube': 'youtube-subs', 'media-youtube-music': 'youtube-subs' }[g.id];
  if (!key) return '';
  const f = feeds[key];
  if (!f || f.status === 'signed-out') return `<span class="feed-note">Sign in inside the app to see your shows here</span>`;
  if (f.status === 'pick-profile') return `<span class="feed-note">Pick your profile in Netflix once to see your shows here</span>`;
  if (f.status === 'ok') return `<span class="feed-note ok">Connected</span>`;
  return '';
}

function homeAct(a) {
  if (!homeRows.length) return;
  const r = homeRows[homeRow];
  if (a === 'left' || a === 'right') {
    const n = Math.max(0, Math.min(r.items.length - 1, (homeCols[homeRow] || 0) + (a === 'right' ? 1 : -1)));
    if (n !== homeCols[homeRow]) { homeCols[homeRow] = n; sfx.move(); updateHome(); }
  } else if (a === 'up' || a === 'down') {
    const n = Math.max(0, Math.min(homeRows.length - 1, homeRow + (a === 'down' ? 1 : -1)));
    if (n !== homeRow) { homeRow = n; sfx.tab(); updateHome(); }
  } else if (a === 'quick' && homeItem() && homeItem().type === 'game') { toggleFav(homeItem().g);
  } else if (a === 'ok' || a === 'quick') {
    const it = homeItem(); if (!it) return;
    if (it.type === 'video') { const yt = lib.games.find(g => g.id === 'media-youtube'); if (yt) play(yt, YT_TV(it.v.id)); }
    else if (it.type === 'watch') { const g = appGame(it.app); if (g) play(g, it.w.url); }
    else if (orbitOpen(it, a)) { /* stats, news, screenshots, friends */ }
    else if (it.type === 'library') { const i = tabs.findIndex(t => t.id === 'library'); if (i >= 0) { tabIdx = i; filterIdx = 0; sfx.tab(); rebuild(); } }
    else play(it.g);
  } else if (a === 'back') { homeCols[homeRow] = 0; sfx.move(); updateHome(); }
}

$('#home-rows').addEventListener('click', e => {
  const s = e.target.closest('.hslot'); if (!s) return;
  const r = +s.dataset.r, c = +s.dataset.c;
  homeRow = r; homeCols[r] = c; updateHome(); homeAct('ok');   // one click starts it
});

// ---------- Input: keyboard, mouse ----------
addEventListener('keydown', e => {
  const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Enter: 'ok', ' ': 'ok', Escape: 'back', Backspace: 'back', q: 'tabPrev', e: 'tabNext', Q: 'tabPrev', E: 'tabNext', m: 'menu', M: 'menu', Tab: 'tabNext', p: 'quick', P: 'quick', f: 'fav', F: 'fav', s: 'fav', S: 'fav' };
  const a = map[e.key]; if (!a) return;
  if (e.ctrlKey || e.altKey || e.metaKey) return;      // Ctrl+S, Ctrl+P… are not Orbit's keys
  if (e.target && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable)) return;
  e.preventDefault();
  if (e.repeat && !/^Arrow/.test(e.key)) return;       // a key held down counts once (holding Enter used to confirm "Turn off PC?" by itself)
  if (padOn()) hideCursor(); act(a);
});
// The mouse wheel, dragging, hovering and right-click are in input.js
let clickTimer = null, clickIdx = -1;
function onCaseClick(i) {
  if (mode === 'menu') return;
  if (gm.on) {   // game mode: one click shows the game, a double click starts it straight away
    if (clickTimer && clickIdx === i) { clearTimeout(clickTimer); clickTimer = null; sel = i; play(); return; }
    clearTimeout(clickTimer); clickIdx = i;
    clickTimer = setTimeout(() => { clickTimer = null; if (mode === 'menu' || nowPlaying) return; if (sel !== i) { mode = 'shelf'; sel = i; } openCase(); }, 250);
    return;
  }
  if (mode !== 'shelf' && mode !== 'open') return;
  mode = 'shelf'; sel = i; play();   // one click starts it (All games / All apps)
}
$('#tabs').addEventListener('click', e => { const t = e.target.closest('.tab'); if (t) switchTab(+t.dataset.i - tabIdx); });
document.querySelectorAll('.tabs-wrap .btn-hint').forEach((h, i) => h.addEventListener('click', () => act(i ? 'tabNext' : 'tabPrev')));
$('#filters').addEventListener('click', e => { const x = e.target.closest('.filter'); if (x) switchFilter(+x.dataset.i - filterIdx); });
$('#btn-play').addEventListener('click', () => play());
$('#btn-close').addEventListener('click', closeCase);
$('#btn-fav').addEventListener('click', () => toggleFav(list[sel]));
$('#menu-items').addEventListener('click', e => { const m = e.target.closest('.menu-item'); if (m) MENU[+m.dataset.i].run(); });
$('#menu').addEventListener('click', e => { if (e.target.id === 'menu') closeMenu(); });
$('#hints').addEventListener('click', e => { const h = e.target.closest('.h[data-act]'); if (h) act(h.dataset.act); });
$('#btn-pl-ok').addEventListener('click', () => act('ok'));
$('#btn-pl-back').addEventListener('click', () => act('back'));
addEventListener('mouseup', e => { if (e.button === 3) act('back'); });            // mouse side button = back
addEventListener('resize', layout);

function hideCursor() { document.body.classList.add('hide-cursor'); }   // the pointer comes back on mouse movement (input.js)

// Controller is optional: Orbit shows keyboard keys in the hints and keeps the mouse pointer until a controller is used.
function padOn() {
  if (window.__padInfo && window.__padInfo.connected) return true;
  return padList().length > 0;
}
// Controllers the page reads itself: only when main.js says there is one it doesn't read (Xbox, DualShock 4…).
// Just asking the browser once keeps its controller reading going, which costs a tenth of a processor core.
let otherPads = !window.hub;
function padList() { try { return otherPads && navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []; } catch { return []; } }
function watchPads() { addEventListener('gamepadconnected', applyInputMode); addEventListener('gamepaddisconnected', applyInputMode); }
function applyInputMode() {
  const kbm = !padOn() || !window.padInUse;          // the controller's buttons show once it is the one being used (input.js)
  if (document.body.classList.contains('kbm') === kbm) return;
  document.body.classList.toggle('kbm', kbm);
  if (kbm) document.body.classList.remove('hide-cursor');
  dispatchEvent(new Event('orbit-inputmode'));
}
if (otherPads) watchPads();
setInterval(applyInputMode, 1500); applyInputMode();

// ---------- Input: controllers ----------
// Standard mapping (DualSense/DualShock/Xbox in Edge): 0 Cross/A, 1 Circle/B, 2 Square/X, 3 Triangle/Y,
// 4 L1, 5 R1, 8 Create/View, 9 Options/Menu, 12-15 D-pad.
// Fallback for raw DirectInput DualSense: 0 Square, 1 Cross, 2 Circle, 3 Triangle, 9 Options, hat on axis 9.
function readPad(p) {
  const b = i => !!(p.buttons[i] && p.buttons[i].pressed);
  const ax = p.axes, lx = ax[0] || 0, ly = ax[1] || 0;
  if (p.mapping === 'standard') {
    return { ok: b(0), back: b(1), fav: b(2), quick: b(3), tabPrev: b(4), tabNext: b(5), l2: b(6), r2: b(7), r3: b(11), menu: b(9) || b(8),
      left: b(14) || lx < -.55, right: b(15) || lx > .55, up: b(12) || ly < -.55, down: b(13) || ly > .55 };
  }
  const hat = ax.length > 9 ? ax[9] : 2;
  const hatDir = v => Math.abs(hat - v) < .1;
  return { ok: b(1), back: b(2), fav: b(0), quick: b(3), tabPrev: b(4), tabNext: b(5), menu: b(9) || b(8),
    up: hatDir(-1) || hatDir(-.714) || hatDir(1) || ly < -.55, right: hatDir(-.714) || hatDir(-.428) || hatDir(-.142) || lx > .55,
    down: hatDir(-.142) || hatDir(.142) || hatDir(.428) || ly > .55, left: hatDir(.428) || hatDir(.714) || hatDir(1) || lx < -.55 };
}

const held = {}, nextRepeat = {};
let padSeen = {};
// Troubleshooting: tell the server which button numbers this browser sees (data\pad.log)
function logPad(p) {
  const down = p.buttons.map((b, i) => (b.pressed ? i : -1)).filter(i => i >= 0).join(',');
  if (down && padSeen[p.index] !== down) fetch('/api/padlog', { method: 'POST', body: JSON.stringify({ id: p.id, mapping: p.mapping, down }) }).catch(() => {});
  padSeen[p.index] = down;
}

// PlayStation controller buttons come from the PS-button helper, which reads the controller directly and
// only sends them while Orbit is the window in front (the browser itself often doesn't get the DualSense).
// While the helper is running, the browser's own reading of Sony controllers is skipped so nothing fires twice.
let padHelper = false;
function showPad(p) {
  padHelper = !!p.connected;
  const el = $('#pad');
  el.classList.toggle('on', padHelper);
  const b = p.battery;
  el.dataset.level = b ? String(b.level) : '';
  el.classList.toggle('charging', !!(b && b.charging));
  el.classList.toggle('low', !!(b && b.level <= 15 && !b.charging));
  el.title = padHelper ? `Controller connected${b ? ` · battery ${b.level}%${b.charging ? ' (charging)' : ''}` : ''}` : 'No PlayStation controller';
}
if (window.hub) {
  // The app reads the PlayStation controller itself and sends the buttons here
  window.hub.onInput(a => { hideCursor(); if (window.padUsed && a !== 'exitask') padUsed('054c'); act(a); });   // (exitask also comes from Alt+F4)
  window.hub.onPad(p => { if (p.others && !otherPads) { otherPads = true; watchPads(); } showPad(p); });
  if (window.hub.onRest) window.hub.onRest(on => { resting = on; if (!on) checkStatus(); });
  window.hub.onStatus(() => { checkStatus(); setTimeout(checkStatus, 400); });
  if (window.hub.onAwake) window.hub.onAwake(on => { const was = asleep; asleep = !on; document.body.classList.toggle('asleep', asleep); restVideos(asleep); if (was && !asleep && !polling) { polling = true; requestAnimationFrame(poll); } });
} else {
  setInterval(async () => {
    try { padHelper = !!(await (await fetch('/api/status', { cache: 'no-store' })).json()).padHelper; } catch {}
  }, 3000);
  const es = new EventSource('/api/input-stream');
  es.onmessage = e => { if (e.data !== 'hello') { padHelper = true; hideCursor(); act(e.data); } };
}
// Moving pictures on Orbit's pages stop while nobody sees them, and carry on afterwards
function restVideos(on) {
  for (const v of document.querySelectorAll('video')) {
    if (on && !v.paused) { v.dataset.rest = '1'; v.pause(); }
    else if (!on && v.dataset.rest) { delete v.dataset.rest; v.play().catch(() => {}); }
  }
}
const REPEATS = new Set(['left', 'right', 'up', 'down']);
let polling = true, asleep = false;     // Orbit hidden or in the background: no 60-a-second controller loop
function poll(t) {
  // Only listen to the controller while the hub is the window in front, so button presses meant
  // for a game never reach the hub
  const pads = !document.hidden && document.hasFocus() ? padList() : [];
  let any = false;
  for (const p of pads) {
    if (!p || !p.connected) continue;
    if (padHelper && /054c/i.test(p.id)) continue;   // handled by the PS-button helper
    any = true;
    const s = readPad(p);
    for (const k in s) {
      const key = p.index + ':' + k;
      if (s[k] && !held[key]) { hideCursor(); if (window.padUsed) padUsed(p.id); act(k); nextRepeat[key] = t + 380; }
      else if (s[k] && REPEATS.has(k) && t > nextRepeat[key]) { act(k); nextRepeat[key] = t + 105; }
      held[key] = s[k];
    }
  }
  if (!window.hub) $('#pad').classList.toggle('on', any);
  else if (any) $('#pad').classList.add('on');
  if (asleep) polling = false; else setTimeout(() => poll(performance.now()), any ? 16 : 250);   // fast only while there is a controller to read
}
requestAnimationFrame(poll);

// ---------- Clock ----------
function tick() {
  const d = new Date();
  $('#clock').textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('#date').textContent = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}
tick(); setInterval(tick, 10000);

// Refresh "last played" text when coming back from a game
document.addEventListener('visibilitychange', () => { if (!document.hidden) { load(currentId()); checkStatus(); } });
addEventListener('focus', () => { for (const k in held) held[k] = true; checkStatus(); setTimeout(checkStatus, 400); }); // a held button doesn't fire on return

load();
loadVideos();
loadFeeds();
checkStatus();
addEventListener('resize', () => { if (isHome()) updateHome(); });


