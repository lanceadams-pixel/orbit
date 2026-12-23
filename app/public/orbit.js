'use strict';
// Orbit features on top of the home screen (app.js):
// first-start setup screen, intro, screensaver, themes, favourites and collections, stats and trophies,
// screenshots, game news, Steam friends, quick settings, phone remote, sleep timer and parental play limit.

const orbit = { stats: null, news: [], shots: [], friends: { setup: false, list: [] } };
let lastInput = Date.now();
const J = async (u, o) => { try { return await (await fetch(u, { cache: 'no-store', ...o })).json(); } catch { return null; } };
const fmtMins = m => { m = Math.round(m || 0); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const ago = t => { const d = Math.round((Date.now() - t) / 864e5); return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`; };

// ---------- Favourites and collections ----------
async function toggleFav(g) {
  if (!g || g.platform === 'media') return;
  const r = await J('/api/fav', { method: 'POST', body: JSON.stringify({ id: g.id }) });
  if (!r) return;
  for (const x of lib.games) if (x.id === g.id) x.fav = r.fav;
  sfx.tab(); toast(r.fav ? `★ ${g.title} added to Favourites` : `Removed from Favourites`);
  const keep = currentId(), wasHome = isHome();
  const t = tabs[tabIdx] && tabs[tabIdx].id;
  load(keep).then(() => { if (!wasHome && t) { const i = tabs.findIndex(x => x.id === t); if (i >= 0 && i !== tabIdx) { tabIdx = i; rebuild(keep); } } });
}
const COLLECTIONS = [
  ['rpg', 'RPG', /role-playing|\brpg\b|jrpg/i],
  ['racing', 'Racing', /racing|\bkart\b|street race/i],
  ['action', 'Action', /action-adventure|hack and slash|action game|open[- ]world/i],
  ['shooter', 'Shooters', /shooter|first-person|call of duty/i],
  ['platform', 'Platformers', /platform(er| game)|side-scroll/i],
  ['strategy', 'Strategy', /strategy|tactic/i],
  ['cards', 'Card games', /card game|trading card|duel monsters|yu-gi-oh/i],
  ['pokemon', 'Pokémon', /pok[eé]mon/i]
];
function inCollection(g, key) {
  const c = COLLECTIONS.find(x => x[0] === key); if (!c) return false;
  return c[2].test(`${g.title} ${(g.info && g.info.description) || ''}`);
}
function collectionTabs() {
  const games = lib.games.filter(g => g.platform !== 'media');
  return COLLECTIONS.filter(([k]) => games.filter(g => inCollection(g, k)).length >= 3).map(([k, label]) => ({ id: 'col:' + k, label }));
}

// ---------- Extra Home rows ----------
function orbitRows(rows) {
  // Favourites are the Home circle now (app.js buildHomeRows), so they have no row of their own
  const s = orbit.stats;
  if (s && s.plays) {
    const got = s.trophies.filter(t => t.got).length;
    rows.push({ key: 'stats', label: 'Your week', items: [
      { type: 'stat', big: fmtMins(s.weekMins), label: 'Played this week', sub: `${s.weekDays} day${s.weekDays === 1 ? '' : 's'} · ${s.weekTop[0] ? 'mostly ' + s.weekTop[0].title : 'nothing yet'}` },
      { type: 'stat', big: `${s.streak}`, label: s.streak === 1 ? 'Day streak' : 'Days in a row', sub: s.todayMins ? `${fmtMins(s.todayMins)} today` : 'Play today to keep it going' },
      { type: 'stat', big: fmtMins(s.totalMins), label: 'Total play time', sub: s.most[0] ? `Top: ${s.most[0].title}` : '' },
      { type: 'stat', big: `${got}/${s.trophies.length}`, label: 'Trophies', sub: (s.trophies.find(t => !t.got) || {}).desc || 'All unlocked!' }
    ] });
  }
  if (orbit.shots.length) rows.push({ key: 'shots', label: 'Screenshots', items: orbit.shots.slice(0, 20).map((x, i) => ({ type: 'shot', x, i })) });
  if (orbit.friends.list.length) rows.push({ key: 'friends', label: 'Friends', items: orbit.friends.list.slice(0, 20).map(f => ({ type: 'friend', f })) });
  return rows;
}
function orbitCard(it) {
  if (it.type === 'stat') return `<div class="hcard ostat"><b>${esc(it.big)}</b><span>${esc(it.label)}</span><small>${esc(it.sub || '')}</small></div>`;
  if (it.type === 'shot') return `<div class="hcard video"><div class="hc-art" style="background-image:url('${it.x.url}')"></div><div class="hc-cap"><b>${esc(gameTitle(it.x.game))}</b><span>${ago(it.x.at)}</span></div></div>`;
  if (it.type === 'news') return `<div class="hcard video onews"><div class="hc-art" style="background-image:url('${esc(it.n.image)}')"></div><span class="hc-app">${esc(it.n.game)}</span><div class="hc-cap"><b>${esc(it.n.title)}</b><span>${ago(it.n.date)}</span></div></div>`;
  if (it.type === 'friend') return `<div class="hcard ofriend ${it.f.game ? 'ingame' : it.f.online ? 'online' : ''}"><img src="${esc(it.f.avatar)}" alt=""><b>${esc(it.f.name)}</b><span>${esc(it.f.game ? 'Playing ' + it.f.game : it.f.status)}</span></div>`;
  return '';
}
const gameTitle = id => (lib.games.find(g => g.id === id) || {}).title || 'Orbit';
function orbitHero(it, kicker, title, meta, cta) {
  const row = homeRows[homeRow].label;
  const C = t => `<span class="cta"><span class="g cross"></span>${t}</span>`;
  if (it.type === 'stat') { setBackground(''); kicker.textContent = row; title.textContent = `${it.big} · ${it.label}`; meta.innerHTML = `<span>${esc(it.sub || '')}</span>`; cta.innerHTML = C('Stats & trophies'); return true; }
  if (it.type === 'shot') { setBackground(it.x.url); kicker.textContent = row; title.textContent = gameTitle(it.x.game); meta.innerHTML = `<span>${ago(it.x.at)}</span>`; cta.innerHTML = C('View'); return true; }
  if (it.type === 'news') { setBackground(it.n.image); kicker.textContent = it.n.game; title.textContent = it.n.title; meta.innerHTML = `<span>${ago(it.n.date)}</span>`; cta.innerHTML = C('Read'); return true; }
  if (it.type === 'friend') { setBackground(''); kicker.textContent = 'Steam friends'; title.textContent = it.f.name; meta.innerHTML = `<span>${esc(it.f.game ? 'Playing ' + it.f.game : it.f.status)}</span>`; cta.innerHTML = ''; return true; }
  return false;
}
function orbitOpen(it) {
  if (it.type === 'stat') { openStats(); return true; }
  if (it.type === 'shot') { openViewer(it.i); return true; }
  if (it.type === 'news') { openNews(it.n); return true; }
  if (it.type === 'friend') return true;
  return false;
}
async function loadExtras() {
  const [s, sh, f] = await Promise.all([J('/api/stats'), J('/api/screenshots'), J('/api/friends')]);
  if (s) orbit.stats = s; if (sh) orbit.shots = sh.items || []; if (f) orbit.friends = f;
  if (isHome() && mode === 'shelf' && !ov.kind) renderHome();
}
setInterval(loadExtras, 10 * 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadExtras(); });

// ---------- Overlays (stats, quick settings, viewers, PIN) ----------
const ov = { kind: null, idx: 0, data: null };
const ovEl = document.createElement('div'); ovEl.id = 'ov'; ovEl.hidden = true; document.body.appendChild(ovEl);
function closeOv() { ov.kind = null; ovEl.hidden = true; ovEl.className = ''; sfx.close(); renderHints(); }
function showOv(kind, html) { ov.kind = kind; ovEl.className = 'ov-' + kind; ovEl.innerHTML = html; ovEl.hidden = false; }

async function openStats() {
  if (mode === 'menu') closeMenu();
  const s = (await J('/api/stats')) || orbit.stats; if (!s) return;
  orbit.stats = s; sfx.open();
  showOv('stats', `<div class="ov-box wide"><div class="ov-title">Stats & trophies</div>
    <div class="st-top">
      <div><b>${fmtMins(s.totalMins)}</b><span>Total play time</span></div>
      <div><b>${s.plays}</b><span>Games started</span></div>
      <div><b>${fmtMins(s.weekMins)}</b><span>This week</span></div>
      <div><b>${s.streak}</b><span>Day streak</span></div>
    </div>
    <div class="st-cols">
      <div><h4>Most played</h4>${s.most.map((m, i) => `<div class="st-row"><i>${i + 1}</i><span>${esc(m.title)}</span><em>${fmtMins(m.mins)}</em></div>`).join('') || '<p>Play something!</p>'}
        <h4>This week</h4>${s.weekTop.map(m => `<div class="st-row"><span>${esc(m.title)}</span><em>${fmtMins(m.mins)}</em></div>`).join('') || '<p>Nothing yet this week</p>'}</div>
      <div><h4>Trophies</h4><div class="tro">${s.trophies.map(t => `<div class="${t.got ? 'got' : ''}"><b>${t.got ? '🏆' : '🔒'} ${esc(t.name)}</b><span>${esc(t.desc)}</span></div>`).join('')}</div></div>
    </div><div class="ov-hint"><span class="g circle"></span>Close</div></div>`);
}

function openViewer(i) {
  ov.idx = i; sfx.open();
  const draw = () => { ov.idx = Math.min(ov.idx, orbit.shots.length - 1); const x = orbit.shots[ov.idx]; if (!x) return closeOv(); showOv('viewer', `<img src="${x.url}"><div class="vw-cap">${esc(gameTitle(x.game))} · ${new Date(x.at).toLocaleString()} <small>${ov.idx + 1} / ${orbit.shots.length} · ◀ ▶ to browse</small></div>`); };
  ov.draw = draw; draw();
}
function openNews(n) {
  sfx.open();
  showOv('news', `<div class="ov-box"><div class="nw-img" style="background-image:url('${esc(n.image)}')"></div><div class="ov-kicker">${esc(n.game)} · ${ago(n.date)}</div>
    <div class="ov-title">${esc(n.title)}</div><p>${esc(n.text)}…</p><div class="ov-hint"><span class="g circle"></span>Close</div></div>`);
}

// Quick settings (like a console's control centre)
let brightness = 70, battery = null, wifi = null;
const SLEEP_STEPS = [0, 30, 60, 90, 120];
function quickTiles() {
  const pad = window.__padInfo || {};
  const sleepLeft = settings && settings.sleepAt ? Math.max(0, Math.round((settings.sleepAt - Date.now()) / 60000)) : 0;
  return [
    { icon: '🔉', label: 'Volume −', run: () => hubQuick('voldown') },
    { icon: '🔊', label: 'Volume +', run: () => hubQuick('volup') },
    { icon: '🔇', label: 'Mute', run: () => hubQuick('mute') },
    { icon: '✨', label: 'HDR on / off', run: () => { hubQuick('hdr'); toast('HDR switched (Win + Alt + B)'); } },
    { icon: '🔅', label: `Brightness − (${brightness}%)`, run: () => { brightness = Math.max(0, brightness - 10); hubQuick('bright:' + brightness); } },
    { icon: '🔆', label: `Brightness + (${brightness}%)`, run: () => { brightness = Math.min(100, brightness + 10); hubQuick('bright:' + brightness); } },
    { icon: '📶', label: wifi && wifi.ssid ? `Wi-Fi: ${wifi.ssid} (${wifi.signal}%)` : 'Wi-Fi', run: () => hubQuick('wifi') },
    { icon: 'ᛒ', label: 'Bluetooth', run: () => hubQuick('bluetooth') },
    { icon: '🌙', label: `Sleep timer: ${sleepLeft ? sleepLeft + ' min left' : 'Off'}`, run: async () => {
      const cur = SLEEP_STEPS.findIndex(m => m >= sleepLeft && m > 0); const next = SLEEP_STEPS[(sleepLeft ? cur + 1 : 1) % SLEEP_STEPS.length];
      settings.sleepAt = window.hub ? await window.hub.sleepTimer(next) : 0; toast(next ? `PC sleeps in ${next} min` : 'Sleep timer off'); } },
    { icon: '🔋', label: battery ? `PC battery ${battery.level}%${battery.charging ? ' ⚡' : ''}` : 'Plugged in', run: () => {} },
    { icon: '🎮', label: pad.connected ? `Controller ${pad.battery ? pad.battery.level + '%' : 'on'}` : 'No controller', run: () => {} },
    { icon: '🖼', label: 'Screenshots folder', run: () => hubQuick('screenshots') }
  ];
}
const hubQuick = a => window.hub ? window.hub.quick(a) : toast('Only in the Orbit app');
async function openQuick() {
  if (mode === 'menu') closeMenu();
  ov.idx = 0; sfx.open();
  try { const b = await navigator.getBattery(); battery = b.charging && b.level === 1 ? null : { level: Math.round(b.level * 100), charging: b.charging }; } catch {}
  drawQuick();                                           // straight away; Wi-Fi and brightness follow a moment later
  if (!window.hub) return;
  const [w, b] = await Promise.all([window.hub.wifi().catch(() => null), window.hub.brightness ? window.hub.brightness().catch(() => null) : null]);
  wifi = w; if (typeof b === 'number') brightness = b;   // the real level, so − and + start from there
  if (ov.kind === 'quick') drawQuick();
}
function drawQuick() {
  ov.data = quickTiles();
  showOv('quick', `<div class="ov-box wide"><div class="ov-title">Quick settings</div><div class="qs">${ov.data.map((t, i) => `<div class="qs-t ${i === ov.idx ? 'focus' : ''}"><i>${t.icon}</i><span>${esc(t.label)}</span></div>`).join('')}</div>
    <div class="ov-hint"><span class="g cross"></span>Select <span class="g circle"></span>Close</div></div>`);
}

// PIN pad for the parental play limit
let pinState = null;
function askPin(title) {
  return new Promise(res => {
    pinState = { d: [0, 0, 0, 0], i: 0, res, title }; sfx.open(); drawPin();
  });
}
function drawPin() {
  const p = pinState;
  showOv('pin', `<div class="ov-box"><div class="ov-title">${esc(p.title)}</div><div class="pin">${p.d.map((n, i) => `<b class="${i === p.i ? 'focus' : ''}">${n}</b>`).join('')}</div>
    <div class="ov-hint">▲▼ change · ◀▶ move · <span class="g cross"></span>OK · <span class="g circle"></span>Cancel</div></div>`);
}
// Typing the PIN on the keyboard: digits fill the boxes, Backspace goes back one
addEventListener('keydown', e => {
  if (!pinState || e.ctrlKey || e.altKey) return;
  if (/^[0-9]$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); pinState.d[pinState.i] = +e.key; if (pinState.i < 3) pinState.i++; sfx.move(); drawPin(); }
  else if (e.key === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); if (pinState.i > 0) pinState.i--; drawPin(); }
}, true);
function pinKey(a) {
  const p = pinState;
  if (a === 'up' || a === 'down') { p.d[p.i] = (p.d[p.i] + (a === 'up' ? 1 : 9)) % 10; sfx.move(); }
  else if (a === 'left') p.i = Math.max(0, p.i - 1);
  else if (a === 'right') p.i = Math.min(3, p.i + 1);
  else if (a === 'ok') { if (p.i < 3) p.i++; else { pinState = null; closeOv(); p.res(p.d.join('')); return; } }
  else if (a === 'back') { pinState = null; closeOv(); p.res(null); return; }
  drawPin();
}

function ovKey(a) {
  if (ov.kind === 'gmapps') { if (ov.data && ov.data.rows) gmAppsKey(a); else if (a === 'back') closeOv(); return; }
  if (ov.kind === 'viewer') {
    if (a === 'left' || a === 'right') { ov.idx = (ov.idx + (a === 'right' ? 1 : orbit.shots.length - 1)) % orbit.shots.length; sfx.move(); ov.draw(); }
    else if (a === 'back' || a === 'ok' || a === 'menu') closeOv();
    return;
  }
  if (ov.kind === 'quick') {
    const n = ov.data.length, cols = 4;
    if (a === 'left') ov.idx = (ov.idx + n - 1) % n; else if (a === 'right') ov.idx = (ov.idx + 1) % n;
    else if (a === 'up') ov.idx = (ov.idx + n - cols) % n; else if (a === 'down') ov.idx = (ov.idx + cols) % n;
    else if (a === 'ok') { Promise.resolve(ov.data[ov.idx].run()).then(() => setTimeout(() => ov.kind === 'quick' && drawQuick(), 150)); sfx.open(); return; }
    else if (a === 'back' || a === 'menu') return closeOv();
    sfx.move(); drawQuick(); return;
  }
  if (a === 'back' || a === 'ok' || a === 'menu') closeOv();
}

// ---------- Menu additions ----------
const THEMES = { dark: 'Dark', oled: 'OLED black', game: 'Colours from the game' }, THEME_NEXT = { dark: 'oled', oled: 'game', game: 'dark' };
const SOUNDS = { soft: 'Soft', glass: 'Glass', retro: 'Retro', off: 'Off' }, SOUND_NEXT = { soft: 'glass', glass: 'retro', retro: 'off', off: 'soft' };
const SAVER_STEPS = [0, 2, 5, 10, 20], LIMIT_STEPS = [0, 60, 120, 180, 240];
async function setS(k, v, pin) {
  const r = await window.hub.setSetting(k, v, pin);
  if (r && r.error) { sfx.error(); toast('Wrong PIN', true); return false; }
  settings = { ...settings, ...(await window.hub.getSettings()) };
  applyLook(); MENU = buildMenu(); renderMenu(); sfx.move(); return true;
}
function orbitMenu(m) {
  m.splice(1, 0,
    { label: 'Quick settings', hint: 'Volume, brightness, Wi-Fi, HDR, sleep timer', run: openQuick },
    { label: 'Stats & trophies', hint: 'Play time and milestones', run: openStats });
  m.splice(1, 0, { label: 'Music mode', hint: 'Music room with your music playing; full screen when idle', run: () => { closeMenu(); if (window.startMusicMode) startMusicMode(); } });
  if (!gm.on) m.splice(1, 0, { label: 'Game mode', hint: 'Games only; closes apps that slow games down', run: () => { closeMenu(); enterGameMode(); } });
  // Startup, theme, screensaver, game mode, emulators, play limit and the rest are on the Settings page (settings.js)
}
// long menus scroll to keep the highlighted item in view
const _renderMenu = renderMenu;
renderMenu = function () { _renderMenu(); const f = document.querySelector('#menu-items .focus'); if (f) f.scrollIntoView({ block: 'nearest' }); };

// ---------- Look: theme, colours from the selected game ----------
function applyLook() {
  const th = (settings && settings.theme) || localStorage.orbitTheme || 'dark';
  localStorage.orbitTheme = th;
  document.body.classList.toggle('theme-oled', th === 'oled');
  document.body.classList.toggle('theme-game', th === 'game');
  if (th !== 'game') document.body.style.removeProperty('--game-tint');
}
const tintCache = {};
function tintFrom(url) {
  if (!url) return;
  if (tintCache[url]) return document.body.style.setProperty('--game-tint', tintCache[url]);
  const img = new Image();
  img.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 24;
      const x = c.getContext('2d'); x.drawImage(img, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data; let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); const w = (mx - mn) + 8; r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w; }
      const col = `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})`;
      tintCache[url] = col; document.body.style.setProperty('--game-tint', col);
    } catch {}
  };
  img.src = url;
}
const _updateHome = updateHome;
updateHome = function () {
  _updateHome();
  if (!document.body.classList.contains('theme-game')) return;
  const it = homeItem();
  tintFrom(it && it.g ? (it.g.media.front || it.g.media.icon) : it && it.n ? it.n.image : '');
};
applyLook();

// ---------- Intro ----------
(function intro() {
  if (localStorage.orbitIntro === '0') return;
  const el = document.createElement('div'); el.id = 'intro';
  el.innerHTML = `<div class="in-orbit"><img src="icon.png" alt=""><i></i></div><div class="in-word">ORBIT</div>`;
  document.body.appendChild(el);
  setTimeout(() => { try { tone(392, .5, 'sine', .035, 784); setTimeout(() => tone(988, .7, 'sine', .025), 260); } catch {} }, 300);
  setTimeout(() => el.classList.add('out'), 2100);
  setTimeout(() => el.remove(), 2800);
})();

// ---------- Screensaver ----------
let ssOn = false, ssTimer = null;
const ssEl = document.createElement('div'); ssEl.id = 'saver'; ssEl.hidden = true;
ssEl.innerHTML = `<div class="ss-l"></div><div class="ss-l"></div><div class="ss-info"><div class="ss-clock"></div><div class="ss-date"></div><div class="ss-game"></div></div>
  <div class="ss-music" hidden><div class="ss-art"></div><div class="ss-track"><div class="ss-np">Now playing</div><div class="ss-title"></div><div class="ss-artist"></div></div></div>`;
document.body.appendChild(ssEl);
// Steam store pictures (popular and new games), fetched by Orbit once a day
let steamPics = [], showPics = [];
async function loadSteamPics() { try { const j = await (await fetch('/api/wall', { cache: 'no-store' })).json(); steamPics = j.pics || []; showPics = j.shows || []; } catch {} }
loadSteamPics(); setInterval(loadSteamPics, 3600e3);
function ssPics() {
  const own = ssOwnPics();
  // Mix: two Steam pictures, one Netflix / Crunchyroll picture and one of the user's own, never the same title twice in a row
  const st = settings && settings.saverSteam === false ? [] : steamPics.filter(p => !p.mature || (settings && settings.saverMature)).sort(() => Math.random() - .5);
  const sh = settings && settings.saverShows === false ? [] : [...showPics].sort(() => Math.random() - .5), out = [];
  if (!st.length && !sh.length) return own;
  let i = 0, j = 0, k = 0;
  while (i < own.length || j < st.length || k < sh.length) {
    if (j < st.length) out.push(st[j++]);
    if (j < st.length) out.push(st[j++]);
    if (k < sh.length) out.push(sh[k++]);
    if (i < own.length) out.push(own[i++]);
  }
  for (let k = 1; k < out.length; k++) if (out[k].t === out[k - 1].t) { const m = out.findIndex((x, n) => n > k && x.t !== out[k].t); if (m > 0) [out[k], out[m]] = [out[m], out[k]]; }
  return out;
}
function ssOwnPics() {
  const out = [];
  for (const g of lib.games) {
    if (g.platform === 'media' || !g.gallery) continue;
    for (const u of [g.gallery.wide, ...(g.gallery.shots || [])]) if (u && !/\/px-/.test(u)) out.push({ u, t: g.title });
    if (g.media.hero && !g.gallery.shots.length) out.push({ u: g.media.hero, t: g.title });
  }
  return out.sort(() => Math.random() - .5);
}
// Music mode (asked for by voice or the API): the same screensaver, plus what's playing, while the music app plays
// behind Orbit. Any button ends it and goes back to the app.
let ssMusic = false, npTimer = null;
async function showTrack() {
  try {
    const j = await (await fetch('/api/nowplaying', { cache: 'no-store' })).json();
    const t = j.track, box = ssEl.querySelector('.ss-music');
    box.hidden = !t;
    if (!t) return;
    ssEl.querySelector('.ss-title').textContent = t.title;
    ssEl.querySelector('.ss-artist').textContent = [t.artist, t.album].filter(Boolean).join(' · ');
    ssEl.querySelector('.ss-np').textContent = (t.playing === false ? 'Paused' : 'Now playing') + (j.app ? ` · ${j.app}` : '');
    const art = ssEl.querySelector('.ss-art');
    art.style.backgroundImage = t.art ? `url('${t.art.replace(/'/g, '%27')}')` : ''; art.classList.toggle('none', !t.art);
  } catch {}
}
function startSaver(music = false) {
  const pics = ssPics(); if (!pics.length && !music) return;
  if (ssOn) stopSaver(true);
  ssOn = true; ssSince = Date.now(); ssMusic = music; ssEl.hidden = false; ssEl.classList.toggle('music', music); let i = 0, flip = 0;
  ssEl.querySelector('.ss-music').hidden = true;
  if (music) { showTrack(); npTimer = setInterval(showTrack, 5000); }
  const step = () => {
    const d = new Date();
    ssEl.querySelector('.ss-clock').textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    ssEl.querySelector('.ss-date').textContent = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    if (!pics.length) return;
    const p = pics[i++ % pics.length], L = ssEl.querySelectorAll('.ss-l');
    const img = new Image(); img.onload = () => {
      const on = L[flip], off = L[1 - flip]; flip = 1 - flip;
      on.style.backgroundImage = `url('${p.u}')`; on.classList.remove('in'); void on.offsetWidth; on.classList.add('in'); off.classList.remove('in');
      ssEl.querySelector('.ss-game').textContent = music ? '' : (p.steam ? `${p.t} · on Steam` : p.on ? (p.t ? `${p.t} · on ${p.on}` : p.on) : p.t);
    }; img.src = p.u;
  };
  step(); ssTimer = setInterval(step, 9000);
}
function stopSaver(quiet) {
  const wasMusic = ssMusic;
  ssOn = false; ssMusic = false; ssEl.hidden = true; clearInterval(ssTimer); clearInterval(npTimer); lastInput = Date.now();
  // Leaving music mode by a button press: back to the music app
  if (wasMusic && !quiet) fetch('/api/music-mode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"on":false}' }).catch(() => {});
}
// Music mode now opens the music room (music.js); the screensaver version stays as the fallback
if (window.hub && window.hub.onMusicMode) window.hub.onMusicMode(on => { if (window.startMusicMode) { if (on) startMusicMode(); return; } if (on) startSaver(true); else if (ssMusic) stopSaver(true); });
setInterval(() => {
  const mins = settings ? settings.screensaver : 5;
  if (ssOn || !mins || nowPlaying || setupOn || (wz && wz.on) || !document.getElementById('people').hidden || document.hidden || window.mroomOn || window.pageOn) return;
  if (Date.now() - lastInput > mins * 60000) startSaver();
}, 5000);
// Bringing Orbit to the front taps Alt (a Windows rule), so modifier keys and the first moment after the
// screensaver starts don't count as "someone pressed a button".
let ssSince = 0;
// The click or key that wakes Orbit only wakes it: that press (and its release / click that follow) never reach the
// game tile or Home under the screensaver. Moving the mouse alone does not wake it.
let ssSwallowUntil = 0;
const swallow = ev => { ev.preventDefault(); ev.stopImmediatePropagation(); };
['mousemove', 'mousedown', 'pointerdown', 'keydown', 'wheel'].forEach(e => addEventListener(e, ev => {
  if (e === 'keydown' && /^(Alt|Shift|Control|Meta)$/.test(ev.key)) return;
  lastInput = Date.now();
  if (e === 'mousemove') return;
  if (ssOn) {
    swallow(ev);
    if (e !== 'keydown' || Date.now() - ssSince > 1500) { stopSaver(); ssSwallowUntil = Date.now() + 600; }
  } else if (Date.now() < ssSwallowUntil) swallow(ev);   // a held key repeating, or a second fast click
}, true));
['mouseup', 'pointerup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'keyup', 'keypress'].forEach(e => addEventListener(e, ev => {
  if (ssOn || Date.now() < ssSwallowUntil) { swallow(ev); if (/up$/.test(e)) ssSwallowUntil = Math.min(ssSwallowUntil, Date.now() + 150); }
}, true));

// ---------- First start on a new PC: setup progress ----------
let setupOn = false, setupHidden = false;
const suEl = document.createElement('div'); suEl.id = 'setup'; suEl.hidden = true;
suEl.innerHTML = `<div class="su-box"><img src="icon.png" alt=""><h2>Setting up Orbit</h2><p class="su-phase"></p><p class="su-detail"></p><div class="su-bar"><i></i></div><p class="su-note">Looking for emulators and your own game files on this PC, then fetching covers, pictures and descriptions. Only artwork is downloaded. Press Back (Esc) to keep using Orbit while this finishes.</p></div>`;
document.body.appendChild(suEl);
async function watchSetup() {
  if (wz && wz.on) return;   // the first-time setup screens show their own progress
  const s = await J('/api/setup'); if (!s) return void (setupOn && setTimeout(watchSetup, 2000));   // no answer this once: ask again
  if (s.running) {
    if (!setupHidden) { setupOn = true; suEl.hidden = false; }
    suEl.querySelector('.su-phase').textContent = s.phase || '';
    suEl.querySelector('.su-detail').textContent = s.detail || '';
    setTimeout(watchSetup, 800);
  } else if (setupOn || setupHidden) {
    setupOn = false; setupHidden = false; suEl.hidden = true;
    const r = s.result || {};
    toast(`Found ${(r.emulators || []).length} emulator${(r.emulators || []).length === 1 ? '' : 's'} and ${(r.folders || []).length} new game folder${(r.folders || []).length === 1 ? '' : 's'}`);
    load();
  }
}

// ---------- Game mode ----------
// Games only; the chosen apps close and come back when you leave, Claude only slows down (lib/gamemode.js).
const postJ = (u, b) => J(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
let gmAsked = false;
async function gmPoll() {
  const s = await J('/api/game-mode'); if (!s) return;
  const was = gm.on;
  gm = s;
  document.body.classList.toggle('gamemode', !!s.on);
  const b = $('#gm-exit'); b.hidden = !s.on;
  b.querySelector('.gm-label').textContent = s.busy || 'Game mode';
  if (s.on && !nowPlaying && !isHome()) renderHints();   // keep the status strip (apps closed, memory freed…) current
  if (was !== !!s.on) {
    if (s.on) { tabIdx = 0; toast('Game mode on: closing apps so games get the whole PC'); }
    load(currentId());
  }
  // Switched on by a game before the apps were chosen: ask once, next time Orbit is on screen
  if (s.on && s.apps === null && !gmAsked && !document.hidden && !nowPlaying && !ov.kind && mode !== 'menu') { gmAsked = true; openGmApps(); }
}
setInterval(gmPoll, 2500); gmPoll();
async function enterGameMode() {
  if (gm.apps === null || gm.apps === undefined) return openGmApps(true);
  await postJ('/api/game-mode', { on: true }); gmPoll();
}
async function exitGameMode() {
  sfx.close(); toast('Leaving game mode: bringing back your apps…');
  await postJ('/api/game-mode', { on: false }); gmPoll();
}
$('#gm-exit').addEventListener('click', () => exitGameMode());

// The one-time list: which apps close in game mode (apps using the graphics card are ticked to start with)
async function openGmApps(thenEnter = false) {
  if (mode === 'menu') closeMenu();
  sfx.open();
  showOv('gmapps', `<div class="ov-box"><div class="ov-title">Apps to close in game mode</div><p>Checking what's running…</p></div>`);
  const r = await J('/api/game-mode/apps');
  ov.idx = 0; ov.data = { rows: (r && r.apps) || [], thenEnter };
  drawGmApps();
}
function drawGmApps() {
  const { rows } = ov.data, n = rows.length;
  showOv('gmapps', `<div class="ov-box"><div class="ov-title">Apps to close in game mode</div>
    <p class="gm-note">Everything else that is open slows right down by itself. Ticked apps close when game mode starts and open again when you leave it. Apps with unsaved work ask first.</p>
    <div class="gm-list">${rows.map((a, i) => `<div class="gm-row ${i === ov.idx ? 'focus' : ''}" data-i="${i}"><b class="gm-tick">${a.on ? '✓' : ''}</b>
      <span>${esc(a.label)}${a.label.toLowerCase() !== a.name.toLowerCase() ? ` <small>${esc(a.name)}</small>` : ''}</span>
      <em>${a.gpuMB >= 20 ? `uses ${a.gpuMB >= 1000 ? (a.gpuMB / 1024).toFixed(1) + ' GB' : a.gpuMB + ' MB'} of graphics memory` : a.notRunning ? 'not running now' : ''}</em></div>`).join('') || '<p>No other apps are open right now.</p>'}
    <div class="gm-row gm-save ${ov.idx === n ? 'focus' : ''}" data-i="${n}"><b>Save${ov.data.thenEnter ? ' and start game mode' : ''}</b></div></div>
    <div class="ov-hint"><span class="g cross"></span>Tick / untick <span class="g circle"></span>Cancel</div></div>`);
  const f = ovEl.querySelector('.gm-row.focus'); if (f) f.scrollIntoView({ block: 'nearest' });
}
async function gmAppsPick(i) {
  const { rows, thenEnter } = ov.data;
  if (i < rows.length) { rows[i].on = !rows[i].on; sfx.move(); ov.idx = i; return drawGmApps(); }
  await postJ('/api/game-mode/apps', { apps: rows.filter(a => a.on).map(a => a.name) });
  closeOv(); toast('Saved');
  gm.apps = rows.filter(a => a.on).map(a => a.name);
  if (thenEnter) enterGameMode();
}
function gmAppsKey(a) {
  const n = ov.data.rows.length;
  if (a === 'up') { ov.idx = (ov.idx + n) % (n + 1); sfx.move(); drawGmApps(); }
  else if (a === 'down') { ov.idx = (ov.idx + 1) % (n + 1); sfx.move(); drawGmApps(); }
  else if (a === 'ok') gmAppsPick(ov.idx);
  else if (a === 'back' || a === 'menu') closeOv();
}
ovEl.addEventListener('click', e => {
  const r = e.target.closest('.gm-row'); if (r && ov.kind === 'gmapps' && ov.data) gmAppsPick(+r.dataset.i);
});

// ---------- Orbit's input layer (runs before the normal controls) ----------
function orbitAct(a) {
  lastInput = Date.now();
  if (ssOn) { stopSaver(); return true; }
  if (wz && wz.on) { wizKey(a); return true; }
  if (setupOn) { if (a === 'back' || a === 'menu') { setupHidden = true; setupOn = false; suEl.hidden = true; toast('Setup keeps going in the background'); } return true; }
  if (pinState) { pinKey(a); return true; }
  if (ov.kind) { ovKey(a); return true; }
  return false;
}

if (window.hub) {
  window.hub.onNotice && window.hub.onNotice(m => toast(m));
  window.hub.onPad(p => { window.__padInfo = p; });
  window.hub.getSettings().then(s => { settings = { ...(settings || {}), ...s }; localStorage.orbitIntro = s.intro === false ? '0' : '1'; applyLook(); });
}
watchSetup();
loadExtras();

// ---------- Overlays work with the mouse too ----------
ovEl.addEventListener('click', e => {
  if (ov.kind === 'quick') { const t = e.target.closest('.qs-t'); if (t) { ov.idx = [...t.parentNode.children].indexOf(t); ovKey('ok'); } else if (e.target === ovEl || e.target.closest('.ov-hint')) closeOv(); return; }
  if (ov.kind === 'pin') { const b = e.target.closest('.pin b'); if (b) { pinState.i = [...b.parentNode.children].indexOf(b); pinKey('up'); } return; }
  if (ov.kind === 'gmapps') { if (e.target === ovEl || e.target.closest('.ov-hint')) closeOv(); return; }
  if (ov.kind === 'viewer') { if (e.target === ovEl || e.target.closest('.vw-cap')) return closeOv(); ovKey(e.clientX > innerWidth / 2 ? 'right' : 'left'); return; }
  if (e.target === ovEl || e.target.closest('.ov-hint')) closeOv();
});
ovEl.addEventListener('wheel', e => { if (ov.kind === 'pin') pinKey(e.deltaY < 0 ? 'up' : 'down'); }, { passive: true });

// ---------- First-time setup ----------
// Welcome -> who plays -> games -> console emulators -> console files -> FPS display -> game mode permission -> start with
// Windows -> ready check. Finding games runs by itself in the background, so nobody has to wait for it.
// Works with the mouse, the keyboard (arrows, Enter, Esc) or a controller.
const WZ_STEPS = ['welcome', 'install', 'emus', 'bios', 'afterburner', 'power', 'startup', 'done'];
const WZ_NAMES = { people: 'Who plays', install: 'Your games', emus: 'Consoles', bios: 'Console files', afterburner: 'FPS display', power: 'Game mode', startup: 'Starting Orbit', done: 'Ready check' };
var wz = { on: false, step: 'welcome', idx: 0, single: false, consoles: [], emus: [], get: null, msg: '', busy: false, inst: null, ret: null, check: null };
const wzEl = document.createElement('div'); wzEl.id = 'wiz'; wzEl.hidden = true; document.body.appendChild(wzEl);
const isApp = () => !!(window.hub && window.hub.pick);
let wzHtml = '';

async function openWizard(step = 'welcome', single = false) {
  Object.assign(wz, { on: true, step, idx: 0, single, msg: '', busy: false, ret: null, check: null });
  if (mode === 'menu') closeMenu();
  setupOn = false; suEl.hidden = true;             // the small "Setting up Orbit" box: these screens show it themselves
  wzEl.hidden = false; wzHtml = ''; sfx.open();
  await wizEnter();
}
function closeWizard() { wz.on = false; wzEl.hidden = true; sfx.close(); renderHints(); load(); }
async function wizGo(step) { wz.step = step; wz.idx = 0; wz.msg = ''; sfx.tab(); await wizEnter(); }
async function wizNext() {
  if (wz.ret) { const r = wz.ret; wz.ret = null; return wizGo(r); }      // came here from the ready check: back to it
  if (wz.single) return closeWizard();
  const i = WZ_STEPS.indexOf(wz.step); await wizGo(WZ_STEPS[Math.min(WZ_STEPS.length - 1, i + 1)]);
}
function wizBack() {
  if (wz.ret) return wizNext();
  if (wz.single) return closeWizard();
  const i = WZ_STEPS.indexOf(wz.step); if (i > 0) wizGo(WZ_STEPS[i - 1]);
}
async function wizEnter() {
  const step = wz.step;
  wizDraw();
  if (step === 'install') {
    const s = await J('/api/setup');
    if (s && !s.running && !s.done && !wz.inst) await fetch('/api/setup', { method: 'POST' });
    wizPoll();
  }
  if (step === 'people' && window.wizPeopleEnter) await wizPeopleEnter();
  if (step === 'bios') wizConsoles();
  if (step === 'emus') wizEmus();
  if (step === 'afterburner' && window.hub) settings = { ...settings, ...(await window.hub.getSettings()) };
  if (step === 'power') wz.helper = await J('/api/game-mode/helper');
  if (step === 'done') { if (window.hub) settings = { ...settings, ...(await window.hub.getSettings()) }; wizCheck(); }
  if (wz.on && wz.step === step) wizDraw();
}
async function wizPoll() {
  if (!wz.on || wz.step !== 'install') return;
  const s = await J('/api/setup');
  if (!s) return setTimeout(wizPoll, 1500);        // no answer this once: ask again
  wz.inst = s.running ? { phase: s.phase || '', detail: s.detail || '' } : { phase: 'done', detail: '', result: s.result || {} };
  if (wz.step === 'install') wizDraw();
  if (s.running) setTimeout(wizPoll, 700);
}
// Emulators: what is here, and how far a download is. Downloads go on when the page is left.
async function wizEmus() {
  clearTimeout(wizEmus.t);
  const r = await J('/api/emus/list');
  if (!wz.on || wz.step !== 'emus') return;
  if (r) { wz.emus = r.emus; wz.get = r.get; wizDraw(); }
  if (!r || (r.get && r.get.running)) wizEmus.t = setTimeout(wizEmus, 700);
}
const emuSt = e => { const g = wz.get || {}, now = g.now && g.now.id === e.id ? g.now : null;
  if (now) return { busy: true, st: 'spin', t: now.phase === 'Downloading' ? `Downloading ${now.pct}%${now.mb ? ` of ${now.mb} MB` : ''}` : now.phase + '…' };
  if ((g.queue || []).includes(e.id)) return { busy: true, st: 'info', t: 'Waiting for its turn' };
  if ((g.errors || {})[e.id]) return { st: 'need', t: `That didn't work: ${g.errors[e.id]}. Try again, or get it from its website.` };
  return e.state === 'own' ? { st: 'ok', t: `${e.name} is already on this PC` } : e.state === 'orbit' ? { st: 'ok', t: `${e.name} is ready` } : { st: 'info', t: e.name }; };
const emuMissing = () => wz.emus.filter(e => e.state === 'none' && !emuSt(e).busy);
// The consoles appear as their emulators are put in place
async function wizConsoles() {
  const [r, s] = await Promise.all([J('/api/emus'), J('/api/setup')]);
  if (!wz.on || wz.step !== 'bios') return;
  if (r && r.consoles) wz.consoles = r.consoles;
  wz.wait = !!(s && s.running && !/^Finding covers/.test(s.phase || ''));
  if (!wz.busy) wizDraw();
  if (wz.wait) setTimeout(wizConsoles, 2000);
}
async function wizCheck() {
  const r = await J('/api/ready');
  if (!wz.on || wz.step !== 'done') return;
  if (r) wz.check = r;
  wizDraw();
  if (!r || r.scanning) setTimeout(wizCheck, 2500);
}

// What the ready check says: ok = works, need = still needs a hand (with the step that fixes it), info = good to know
function wizRows() {
  const c = wz.check, s = settings || {}, rows = []; if (!c) return rows;
  const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const stores = Object.entries(c.stores).sort((a, b) => b[1] - a[1]).map(([n, k]) => `${k} from ${n === 'PC' ? 'this PC' : n}`);
  if (c.console) stores.push(`${c.console} for consoles`);
  rows.push(c.games ? { st: 'ok', t: `${c.games} game${c.games === 1 ? '' : 's'} found`, d: list(stores) + '. ' + (c.scanning ? 'Still looking for more.' : 'New ones show up by themselves.') }
    : { st: 'info', t: c.scanning ? 'Looking for games' : 'No games yet', d: c.scanning ? 'This finishes by itself.' : 'Install a game with Steam, Epic or another store and it shows up here by itself.' });
  if (!navigator.onLine) rows.push({ st: 'need', t: 'No internet', d: 'Covers, descriptions and TV apps need it. Connect and they fill in by themselves.' });
  rows.push(c.helper && c.helper.installed ? { st: 'ok', t: 'Game mode has the whole PC', d: 'Windows Update, search indexing and OneDrive pause while you play.' }
    : { st: 'need', t: 'Game mode can do more', d: 'Without your permission, Windows Update and search indexing keep running during games.', a: 'fix:power', b: 'Allow' });
  if (c.power && c.power.name) rows.push({ st: 'ok', t: 'Full power while playing', d: `Game mode uses "${c.power.name}" and puts your own setting back afterwards.` });
  const k = c.consoles || { ready: [], missing: [] };
  if (k.missing.length) rows.push({ st: 'need', t: `${k.missing.length} console${k.missing.length === 1 ? '' : 's'} can't start yet`, d: `${list(k.missing)} ${k.missing.length === 1 ? 'needs' : 'need'} files from your own console.${k.ready.length ? ` Ready now: ${list(k.ready)}.` : ''}`, a: 'fix:bios', b: 'Add files' });
  else if (k.ready.length) rows.push({ st: 'ok', t: 'Consoles are ready', d: list(k.ready) + '.' });
  const p = window.__padInfo;
  rows.push(p && p.connected ? { st: 'ok', t: 'Controller connected', d: 'It works everywhere in Orbit and in your games.' } : { st: 'info', t: 'No controller right now', d: 'Plug one in or pair it with Bluetooth any time. Mouse and keyboard work everywhere.' });
  rows.push(s.afterburnerInstalled ? { st: 'ok', t: 'FPS display is there', d: 'MSI Afterburner shows FPS and temperatures in games.' } : { st: 'info', t: 'No FPS display', d: 'Only needed if you want to see FPS and temperatures in games.', a: 'fix:afterburner', b: 'Add it' });
  return rows;
}

const B = (a, label, cls = '') => ({ a, label, cls });
const wizDoneLabel = () => wz.ret ? 'Back to the check' : wz.single ? 'Done' : 'Continue';
// Every button on the page, top to bottom; the ones from .foot on sit in the bar at the bottom
function wizButtons() {
  const s = settings || {}, foot = b => { b.foot = true; return b; }, next = (label = wizDoneLabel(), cls = 'primary') => foot(B('next', label, cls));
  const out = [];
  switch (wz.step) {
    case 'welcome': return [foot(B('next', 'Set up Orbit', 'primary'))];
    case 'people': out.push(...(window.wizPeopleButtons ? wizPeopleButtons().map(foot) : [next()])); break;
    case 'install': out.push(next()); break;
    case 'emus':
      if (emuMissing().length > 1) out.push(B('get:missing', emuMissing().length > 7 ? 'Download all (about 290 MB)' : 'Download the rest', 'wide'));
      for (const e of wz.emus) { if (e.state === 'none' && !emuSt(e).busy) out.push(B('get:' + e.id, 'Download', 'small')); out.push(B('site:' + e.id, 'Website', 'small')); }
      out.push(next()); break;
    case 'bios':
      if (wz.consoles.length) out.push(B('search', 'Look through a USB drive or folder', 'wide'));
      for (const c of wz.consoles) for (const it of c.items) if (it.kind !== 'none') {
        out.push(B(`file:${c.sys}:${it.kind}`, it.kind === 'modules' ? 'Choose folder' : 'Choose file', 'small'));
        if (it.kind === 'firmware') out.push(B(`folder:${c.sys}:${it.kind}`, 'Choose folder', 'small'));
      }
      out.push(next()); break;
    case 'afterburner': out.push(...(s.afterburnerInstalled ? [next()] : [foot(B('ab', 'Get Afterburner', 'primary')), next(wz.single ? 'Close' : 'Skip', '')])); break;
    case 'power': out.push(...(wz.helper && wz.helper.installed ? [next()] : [foot(B('allow', 'Allow', 'primary')), next('Not now', '')])); break;
    case 'startup': out.push(foot(B('start:open', 'Start with Windows', 'primary')), foot(B('start:off', 'Only when I open it'))); break;
    case 'done': for (const r of wizRows()) if (r.a) out.push(B(r.a, r.b, 'small')); out.push(foot(B(wz.single ? 'close' : 'finish', wz.single ? 'Close' : 'Start playing', 'primary'))); break;
  }
  if (!wz.single && !wz.ret) out.push(foot(B('back', 'Back', 'quiet')));
  return out;
}

// Orbit's planet: its moon goes once round the ring during setup
function wizPlanet(t) {
  const a = (-.25 + t * 1.5) * Math.PI, x = 86 * Math.cos(a), y = 25 * Math.sin(a), front = y > 0;
  const moon = `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="#f0a35e"/>`;
  return `<svg viewBox="-100 -70 200 140" aria-hidden="true"><defs><linearGradient id="wsp" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8fc0ff"/><stop offset="1" stop-color="#8a5fe8"/></linearGradient></defs>
    <g transform="rotate(-18)"><path d="M-86 0A86 25 0 0 1 86 0" fill="none" stroke="#fff4ea" stroke-opacity=".35" stroke-width="4"/>${front ? '' : moon}
    <circle r="46" fill="url(#wsp)"/><path d="M-86 0A86 25 0 0 0 86 0" fill="none" stroke="#fff4ea" stroke-width="4"/>${front ? moon : ''}</g></svg>`;
}

function wizDraw() {
  const btns = wizButtons(), s = settings || {};
  if (wz.last !== wz.step) { wz.last = wz.step; wz.idx = Math.max(0, btns.findIndex(b => /primary/.test(b.cls))); }   // a new page starts on its main button
  else { const i = btns.findIndex(b => b.a === wz.act); wz.idx = i >= 0 ? i : Math.min(wz.idx, Math.max(0, btns.length - 1)); }   // buttons that appear meanwhile don't move the highlight
  wz.act = (btns[wz.idx] || {}).a;
  let k = 0;
  const btn = () => { const b = btns[k]; return b ? `<button class="ws-b ${b.cls} ${k === wz.idx ? 'focus' : ''}" data-k="${k++}" data-a="${esc(b.a)}">${esc(b.label)}</button>` : ''; };
  const steps = WZ_STEPS.slice(1), at = steps.indexOf(wz.step), mark = st => `<em class="${st}">${st === 'ok' ? '✓' : st === 'need' ? '!' : ''}</em>`;
  let body = '';
  if (wz.step === 'welcome') body = `<h1>Welcome to Orbit</h1><p>Your games, consoles and TV apps in one place. Orbit finds what is already on this PC, and new games show up by themselves.</p>
    <p class="ws-dim">Setup takes a few minutes. You can change everything later in Settings.</p>`;
  else if (wz.step === 'people') body = window.wizPeopleBody ? wizPeopleBody() : '';
  else if (wz.step === 'install') {
    const i = wz.inst, r = i && i.result, now = !i ? 0 : r ? 2 : /^Finding covers/.test(i.phase) ? 1 : 0;
    const row = (n, t, d) => `<div class="ws-row ${n === now ? 'now' : ''}">${n < now ? mark('ok') : n === now ? '<em class="spin"></em>' : mark('info')}<div><b>${t}</b><small>${esc(n === now && i && i.detail ? i.detail : d)}</small></div></div>`;
    body = `<h1>${r ? 'Orbit has looked everywhere' : 'Finding your games'}</h1><p>${r ? 'New games show up by themselves from now on.' : 'This goes on by itself, so you can continue while it runs.'}</p>
      ${row(0, 'Looking through this PC', 'Steam, Epic, GOG, Xbox and other stores, emulators, and your own game files on every drive')}
      ${row(1, 'Getting covers and descriptions', 'Needs the internet')}`;
  } else if (wz.step === 'emus') {
    body = `<h1>Play console games too</h1><p>Orbit can download a free emulator for each console from the people who make it, and set it up for you. Skip this if you only play PC games.</p>`
      + (emuMissing().length > 1 ? btn() : '') + `<div class="ws-cons">${wz.emus.map(e => { const s = emuSt(e); return `<div class="ws-row">${s.st === 'spin' ? '<em class="spin"></em>' : mark(s.st)}<div><b>${esc(e.label)}</b><small>${esc(s.t)}</small></div><span>${e.state === 'none' && !s.busy ? btn() : ''}${btn()}</span></div>`; }).join('')}</div>
      <p class="ws-dim">Orbit doesn't include games, BIOS files, firmware or keys, and never downloads them. Use files from consoles and games you own.</p>`;
  } else if (wz.step === 'bios') {
    body = `<h1>Files from your own consoles</h1><p>Some consoles only start with files copied from a console you own. Orbit never downloads them. Skip this if you only play PC games.</p>`
      + (wz.consoles.length ? btn() + `<div class="ws-cons">${wz.consoles.map(c => `<div class="ws-con"><h3>${esc(c.label)}<span>${esc(c.emulator)}</span></h3>
        ${c.items.map(it => `<div class="ws-row">${mark(it.ok ? 'ok' : it.required ? 'need' : 'info')}<div><b>${esc(it.label)}</b><small>${esc(it.ok ? (it.kind === 'none' ? 'Ready to play' : 'Found') : (it.hint || ''))}</small></div>
          <span>${it.kind === 'none' ? '' : btn() + (it.kind === 'firmware' ? btn() : '')}</span></div>`).join('')}</div>`).join('')}</div>`
        : `<p class="ws-dim">${wz.wait === false ? 'No console emulators are set up on this PC yet. Go back one step to get them, or continue.' : 'The consoles appear here in a moment.'}</p>`);
  } else if (wz.step === 'afterburner') {
    body = `<h1>See FPS and temperatures in games</h1><p>MSI Afterburner is a free program that shows them in the corner of a game. ${s.afterburnerInstalled ? 'It is already on this PC.' : "Orbit gets it from MSI's website (about 50 MB) and opens MSI's own installer. Games run fine without it."}</p>`;
  } else if (wz.step === 'power') {
    const ok = wz.helper && wz.helper.installed;
    body = `<h1>${ok ? 'Games get the whole PC' : 'Give games the whole PC'}</h1><p>${ok ? 'Permission given. Game mode switches on when a game starts and puts everything back when you stop.' : 'When a game starts, game mode clears the way for it and puts everything back when you stop. Part of that needs your permission.'}</p>
      <div class="ws-row">${mark('ok')}<div><b>Always</b><small>Other programs slow down, the PC goes to full power, and Orbit itself rests</small></div></div>
      <div class="ws-row">${mark(ok ? 'ok' : 'info')}<div><b>${ok ? 'With your permission' : 'Only with your permission'}</b><small>Windows Update, search indexing and OneDrive pause until you stop playing</small></div></div>
      ${ok ? '' : '<p class="ws-dim">Windows shows its own question once. Choose Yes there. Your antivirus and firewall stay on, and you can take this back in Settings, under Games.</p>'}`;
  } else if (wz.step === 'startup') {
    body = `<h1>Open Orbit when the PC starts?</h1><p>Like a console: turn the PC on and your games are there. You can change this in Settings.</p>`;
  } else if (wz.step === 'done') {
    const rows = wizRows(), n = rows.filter(r => r.st === 'need').length;
    body = `<h1>${!wz.check ? 'Checking this PC' : n ? 'Ready to play' : 'Everything is ready'}</h1><p>${!wz.check ? 'One moment.' : n ? `${n === 1 ? 'One thing' : n + ' things'} below could still be better. You can do that now or later.` : 'Pick a game and press Play. Game mode does the rest.'}</p>
      ${rows.map(r => `<div class="ws-row">${mark(r.st)}<div><b>${esc(r.t)}</b><small>${esc(r.d)}</small></div><span>${r.a ? btn() : ''}</span></div>`).join('')}`;
  }
  const foot = btns.slice(k).map(btn).join('');
  const html = `<div class="ws ${wz.step === 'welcome' ? 'hello' : ''}">
    <aside>${wizPlanet(wz.step === 'welcome' ? 0 : (at + 1) / steps.length)}${wz.step === 'welcome' ? '' : `<ol>${wz.single ? `<li class="on">${WZ_NAMES[wz.step] || ''}</li>` : steps.map((x, i) => `<li class="${i === at ? 'on' : i < at ? 'done' : ''}">${WZ_NAMES[x]}</li>`).join('')}</ol>`}</aside>
    <main class="ws-${wz.step}"><div class="ws-body">${body}${wz.msg ? `<p class="ws-msg">${esc(wz.msg)}</p>` : ''}</div><div class="ws-foot">${foot}</div></main></div>`;
  if (html === wzHtml) return;                     // nothing new: leave the page alone, so a click in progress still counts
  const top = (wzEl.querySelector('.ws-body') || {}).scrollTop || 0, same = wzEl.dataset.step === wz.step;
  wzHtml = html; wzEl.dataset.step = wz.step; wzEl.innerHTML = html;
  if (same) wzEl.querySelector('.ws-body').scrollTop = top;
  const f = wzEl.querySelector('.ws-body .ws-b.focus'); if (f && !wz.mouse) f.scrollIntoView({ block: 'nearest' });
}
async function wizDo(a) {
  if (wz.busy) return;
  const [cmd, sys, kind] = a.split(':');
  if (cmd === 'next') return wizNext();
  if (cmd === 'back') return wizBack();
  if (cmd === 'close') return closeWizard();
  if (cmd === 'site') { const e = wz.emus.find(x => x.id === sys); if (e) window.open(e.site); return; }     // opens in the normal browser
  if (cmd === 'get') { const r = await J('/api/emus/get', { method: 'POST', body: JSON.stringify({ ids: sys === 'missing' ? 'missing' : [sys] }) }); wz.msg = r && r.ok ? '' : (r && r.error) || 'That did not work. Try again.'; if (wz.msg) wizDraw(); return wizEmus(); }
  if (cmd === 'fix') { wz.ret = 'done'; return wizGo(sys); }
  if (cmd === 'people') return window.wizPeopleDo && wizPeopleDo();
  if (cmd === 'finish') { if (window.hub) await window.hub.setSetting('setupDone', true); settings = { ...settings, setupDone: true }; return closeWizard(); }
  if (cmd === 'start') { if (window.hub) await window.hub.setSetting('startup', sys); settings = { ...settings, startup: sys }; return wizNext(); }
  if (cmd === 'allow') {
    wz.busy = true; wz.msg = 'Windows is asking for your permission. Choose Yes there.'; wizDraw();
    const r = await postJ('/api/game-mode/helper', { afterburner: true });
    wz.helper = await J('/api/game-mode/helper'); wz.busy = false;
    wz.msg = r && r.ok ? '' : (r && r.error) || 'That did not work. You can try again, or do it later in Settings, under Games.';
    r && r.ok ? sfx.open() : sfx.error();
    wz.last = ''; return wizDraw();
  }
  if (cmd === 'ab') {
    if (!window.hub || !window.hub.installAfterburner) { wz.msg = 'Only works in the Orbit app.'; return wizDraw(); }
    wz.busy = true; wz.msg = 'Downloading Afterburner from MSI…'; wizDraw();
    const r = await window.hub.installAfterburner(); wz.busy = false;
    wz.msg = r && r.ok ? "MSI's installer is open. Finish it there, then come back here and continue." : 'Could not get Afterburner: ' + ((r && r.error) || 'unknown error');
    if (r && r.ok) { const watch = setInterval(async () => { const s = await window.hub.getSettings(); if (s.afterburnerInstalled) { clearInterval(watch); settings = { ...settings, ...s }; if (wz.on && wz.step === 'afterburner') { wz.msg = 'Afterburner is installed.'; wz.last = ''; wizDraw(); } } }, 3000); setTimeout(() => clearInterval(watch), 15 * 60000); }
    return wizDraw();
  }
  if (cmd === 'search' || cmd === 'file' || cmd === 'folder') {
    const what = cmd === 'file' && kind !== 'modules' ? 'file' : 'folder';
    const p = isApp() ? await window.hub.pick(what) : prompt(what === 'file' ? 'Path of the file' : 'Path of the folder');
    if (!p) return;
    wz.busy = true; wz.msg = cmd === 'search' ? 'Looking for console files…' : 'Checking the file…'; wizDraw();
    const r = await J('/api/emus/import', { method: 'POST', body: JSON.stringify({ sys: sys || null, kind: cmd === 'search' ? 'search' : kind, path: p }) });
    wz.busy = false;
    if (r && r.consoles) wz.consoles = r.consoles;
    wz.msg = r && r.ok ? 'Added: ' + r.added.join(', ') : ((r && r.error) || 'Something went wrong');
    r && r.ok ? sfx.open() : sfx.error();
    return wizDraw();
  }
}
function wizKey(a) {
  const btns = wizButtons(), n = btns.length; wz.mouse = false;
  if (/^(up|down|left|right)$/.test(a)) { if (n) { wz.act = btns[(wz.idx + (/up|left/.test(a) ? n - 1 : 1)) % n].a; sfx.move(); wizDraw(); } }
  else if (a === 'ok') { const b = btns.find(x => x.a === wz.act); if (b) wizDo(b.a); }
  else if (a === 'back') wizBack();
}
wzEl.addEventListener('click', e => { const b = e.target.closest('.ws-b'); if (!b) return; wz.idx = +b.dataset.k; wz.act = b.dataset.a; wizDo(b.dataset.a); });
wzEl.addEventListener('mousemove', e => { const b = e.target.closest('.ws-b'); if (b && +b.dataset.k !== wz.idx) { wz.mouse = true; wz.idx = +b.dataset.k; wz.act = b.dataset.a; wzEl.querySelectorAll('.ws-b').forEach(x => x.classList.toggle('focus', +x.dataset.k === wz.idx)); wzHtml = ''; } });
wzEl.addEventListener('wheel', e => e.stopPropagation(), { passive: true });

// "Update emulators" from the menu
async function updateEmulators() {
  const r = await J('/api/emus/get', { method: 'POST', body: JSON.stringify({ ids: 'installed' }) });
  if (!r || r.error) return toast((r && r.error) || 'Could not look for updates.', true);
  toast('Checking for emulator updates…');
  const poll = async () => {
    const s = await J('/api/emus/list'); if (!s) return;
    const g = s.get, bad = Object.keys(g.errors);
    if (g.running) { if (g.now && g.now.phase === 'Downloading') toast(`${g.now.name}: ${g.now.pct}%`); return setTimeout(poll, 1500); }
    if (bad.length) return toast('Could not update ' + s.emus.filter(e => bad.includes(e.id)).map(e => e.name).join(', '), true);
    toast(g.changed.length ? 'Updated: ' + g.changed.join(', ') : 'Emulators are up to date');
  };
  setTimeout(poll, 1500);
}

// Show the setup screens on first start (and once for people updating from an Orbit without them)
(async () => {
  if (location.search.includes('wizard')) return openWizard('welcome');
  if (!window.hub) return;
  const s = await window.hub.getSettings();
  if (!s.setupDone) setTimeout(() => openWizard('welcome'), localStorage.orbitIntro === '0' ? 200 : 2900);
})();