'use strict';
// Orbit "Lounge" Home (loaded last): no tabs. The favourites circle (with All games at its end), a Modes row
// (Learn, Music, Game mode, Entertainment mode, Stats, Files) and a Watch row
// (each watch app, then All apps). Plus the All apps and Stats screens.
(() => {
  const ICON = { learn: '🎓', music: '♫', stats: '📊', game: '🎮', watch: '🍿', files: '📁' };
  const MUSIC_APPS = ['media-youtube-music', 'media-apple-music'], TOOL_APPS = ['media-brave'];
  const groupOf = g => MUSIC_APPS.includes(g.id) ? 'music' : TOOL_APPS.includes(g.id) ? 'tools' : 'watch';
  let live = { next: '', now: null, stats: '' };

  // ---------- Live lines for the Modes cards ----------
  async function loadLive() {
    const r = await fetch('/api/lounge/live', { cache: 'no-store' }).then(x => x.json()).catch(() => null);
    if (!r) return;
    const changed = JSON.stringify(r) !== JSON.stringify(live);
    live = r;
    if (changed && isHome() && mode === 'shelf' && !document.querySelector('#ov:not([hidden]), #lz:not([hidden])')) repaintCards();
  }
  loadLive();   // (kept up to date by next.js)
  // Only the words on the cards change, so focus and scrolling stay put
  function repaintCards() {
    document.querySelectorAll('#home-rows .hslot').forEach(s => {
      const it = homeRows[+s.dataset.r] && homeRows[+s.dataset.r].items[+s.dataset.c];
      if (it && (it.type === 'lmode' || it.type === 'mode' || it.type === 'lwatch')) s.innerHTML = orbitCard(it);
    });
    if (isHome()) updateHome();
  }

  function modeText(m) {
    if (m === 'learn') return ['Learn', live.next ? `Next: ${live.next}` : 'Trading, engineering, science'];
    if (m === 'music') return ['Music', live.now ? `${live.now.playing ? 'Playing' : 'Paused'}: ${live.now.title}` : 'Your playlists and top songs'];
    if (m === 'stats') return ['Stats', live.stats || 'Nothing yet this week'];
    if (m === 'files') return ['Files', 'Downloads · Videos · Pictures · USB'];
    if (m === 'game') return gm.on ? ['Exit game mode', 'Bring your apps back'] : ['Game mode', 'Games only · frees up the PC'];
    if (m === 'watch') return window.watchMode ? ['Exit entertainment', 'Back to everything'] : ['Entertainment mode', 'TV & video only'];
    return [m, ''];
  }
  function watchLine(g) {
    const key = { 'media-netflix': 'netflix', 'media-crunchyroll': 'crunchyroll' }[g.id];
    if (key) {
      const f = feeds[key], it = feedItems(key)[0];
      if (it) return `Carry on: ${cleanTitle(it.title)}`;
      if (f && f.status === 'pick-profile') return 'Pick your profile once';
      if (f && f.status === 'signed-out') return 'Sign in to see your shows';
    }
    if (g.id === 'media-youtube') { const n = feedItems('youtube-subs').length; if (n) return `${n} new from your subscriptions`; }
    return g.source || 'Open';
  }

  // ---------- Home rows ----------
  const _rows = orbitRows;
  orbitRows = function (rows) {
    rows = _rows(rows);
    const ring = rows.find(r => r.key === 'games');
    const media = lib.games.filter(g => g.platform === 'media');
    const watch = { key: 'apps', label: 'Watch', items: [...media.filter(g => groupOf(g) === 'watch').map(g => ({ type: 'lwatch', g })), { type: 'lallapps' },
      ...(window.watchMode ? [{ type: 'lmode', m: 'watch' }] : [])] };   // in Entertainment mode the way out sits beside All apps
    const modes = { key: 'modes', label: 'Modes', items: window.watchMode ? [{ type: 'lmode', m: 'watch' }]
      : ['learn', 'music', 'game', 'watch', 'stats', 'files'].map(m => ({ type: 'lmode', m })) };
    const drop = new Set(['games', 'modes', 'apps', 'recent', 'stats', 'favs']);
    const rest = rows.filter(r => !drop.has(r.key));
    return window.watchMode ? [watch, ...rest] : [...(ring ? [ring] : []), modes, watch, ...rest];
  };
  const _card = orbitCard;
  orbitCard = function (it) {
    if (it.type === 'lmode') { const [t, s] = modeText(it.m); return `<div class="hcard lcard lm-${it.m}"><i class="lc-ic">${ICON[it.m] || ''}</i><b>${esc(t)}</b><small>${esc(s)}</small></div>`; }
    if (it.type === 'lwatch') return `<div class="hcard lcard lwatch" style="--c:${esc(it.g.color || '#333')}">${appFaceHtml(it.g, 'small')}<small class="lw-line">${esc(watchLine(it.g))}</small></div>`;
    if (it.type === 'lallapps') return `<div class="hcard lcard lall"><b>All apps</b><small>Watch · Music · Tools</small></div>`;
    return _card(it);
  };
  const _hero = orbitHero;
  orbitHero = function (it, kicker, title, meta, cta) {
    const C = t => `<span class="cta"><span class="g cross"></span>${t}</span>`;
    if (it.type === 'lmode') {
      const [t, s] = modeText(it.m); setBackground(''); kicker.textContent = 'Modes'; title.textContent = t;
      meta.innerHTML = `<span>${esc(s)}</span>`; cta.innerHTML = C(it.m === 'stats' ? 'See stats' : it.m === 'files' ? 'Open' : (it.m === 'game' && gm.on) || (it.m === 'watch' && window.watchMode) ? 'Exit' : 'Start'); return true;
    }
    if (it.type === 'lwatch') { setBackground(''); kicker.textContent = 'Watch'; title.textContent = it.g.title; meta.innerHTML = `<span>${esc(watchLine(it.g))}</span>`; cta.innerHTML = C('Open'); return true; }
    if (it.type === 'lallapps') { setBackground(''); kicker.textContent = 'Watch'; title.textContent = 'All apps'; meta.innerHTML = '<span>Watch · Music · Tools</span>'; cta.innerHTML = C('Open'); return true; }
    if (it.type === 'library') { setBackground(''); kicker.textContent = 'Your games'; title.textContent = 'All games'; meta.innerHTML = `<span>${it.count} games on every system</span>`; cta.innerHTML = C('Open'); return true; }
    return _hero(it, kicker, title, meta, cta);
  };
  const _open = orbitOpen;
  orbitOpen = function (it, a) {
    if (it.type === 'lmode') {
      const m = it.m;
      if (m === 'learn') openLearn();
      else if (m === 'music') { if (live.now) openMusicRoom(); else if (window.musicMode) musicMode(); else openMusicRoom(); }
      else if (m === 'stats') openMyStats();
      else if (m === 'files' && window.openFiles) openFiles();
      else if (m === 'game') { if (gm.on) exitGameMode(); else enterGameMode(); }
      else if (m === 'watch' && window.setWatch) setWatch(!window.watchMode);
      return true;
    }
    if (it.type === 'lwatch') { play(it.g); return true; }
    if (it.type === 'lallapps') { openAllApps(); return true; }
    return _open(it, a);
  };

  // ---------- Full-screen screens: All apps and Stats ----------
  const lz = document.createElement('div'); lz.id = 'lz'; lz.hidden = true; document.body.appendChild(lz);
  const S = { kind: '', items: [], idx: 0, range: 'week', data: null };
  const hintsHtml = list => `<div class="lz-hints">${list.map(([g, t]) => g.startsWith('txt:') ? `<span><span class="g txt">${g.slice(4)}</span>${t}</span>` : `<span><span class="g ${g}"></span>${t}</span>`).join('')}</div>`;
  function closeLz() { S.kind = ''; lz.hidden = true; lz.innerHTML = ''; document.body.classList.remove('lz-on'); sfx.close(); if (isHome()) updateHome(); }
  function showLz(kind) { S.kind = kind; lz.hidden = false; document.body.classList.add('lz-on'); }

  function openAllApps() {
    const media = lib.games.filter(g => g.platform === 'media');
    const groups = [['Watch', media.filter(g => groupOf(g) === 'watch')], ['Music', [...media.filter(g => groupOf(g) === 'music'), { room: true, title: 'Music room' }]], ['Tools', media.filter(g => groupOf(g) === 'tools')]].filter(([, l]) => l.length);
    S.items = []; S.rows = [];
    const html = groups.map(([name, l]) => {
      const row = l.map(g => { S.items.push(g); return S.items.length - 1; }); S.rows.push(row);
      return `<div class="lz-group"><div class="lz-label">${name}</div><div class="lz-apps">${row.map(i => {
        const g = S.items[i];
        return `<div class="lz-app" data-i="${i}">${appFaceHtml(g.room ? { id: 'music-room', title: 'Music room' } : g, 'small')}</div>`;
      }).join('')}</div></div>`;
    }).join('');
    S.idx = 0; showLz('apps'); sfx.open();
    lz.innerHTML = `<div class="lz-head"><h1>All apps</h1></div><div class="lz-body">${html}</div>${hintsHtml([['cross', 'Open'], ['circle', 'Home']])}`;
    paintApps();
  }
  function paintApps() { lz.querySelectorAll('.lz-app').forEach(e => e.classList.toggle('focus', +e.dataset.i === S.idx)); const f = lz.querySelector('.lz-app.focus'); if (f) f.scrollIntoView({ block: 'nearest' }); }
  function appsMove(a) {
    const r = S.rows.findIndex(row => row.includes(S.idx)), c = S.rows[r].indexOf(S.idx);
    if (a === 'left' && c > 0) S.idx = S.rows[r][c - 1];
    else if (a === 'right' && c < S.rows[r].length - 1) S.idx = S.rows[r][c + 1];
    else if (a === 'up' && r > 0) S.idx = S.rows[r - 1][Math.min(c, S.rows[r - 1].length - 1)];
    else if (a === 'down' && r < S.rows.length - 1) S.idx = S.rows[r + 1][Math.min(c, S.rows[r + 1].length - 1)];
    else return;
    sfx.move(); paintApps();
  }
  function appsOpen(i = S.idx) { const g = S.items[i]; if (!g) return; closeLz(); if (g.room) openMusicRoom(); else play(g); }
  let lzX = -1, lzY = -1;   // pointing at an app gives it the focus (real mouse movement only)
  lz.addEventListener('mousemove', e => {
    if (e.screenX === lzX && e.screenY === lzY) return; lzX = e.screenX; lzY = e.screenY;
    const a = e.target.closest('.lz-app'); if (a && S.kind === 'apps' && +a.dataset.i !== S.idx) { S.idx = +a.dataset.i; paintApps(); }
  });
  lz.addEventListener('contextmenu', e => {   // right-click an app: its options
    const a = e.target.closest('.lz-app'); if (!a || S.kind !== 'apps' || !window.openGameOpts) return;
    e.preventDefault(); e.stopPropagation(); S.idx = +a.dataset.i; paintApps();
    const g = S.items[S.idx]; if (g && !g.room) openGameOpts(g);
  });
  lz.addEventListener('click', e => {
    const a = e.target.closest('.lz-app'); if (a) return appsOpen(+a.dataset.i);
    const r = e.target.closest('[data-range]'); if (r) { S.range = r.dataset.range; sfx.tab(); loadStats(); }
  });

  const RANGES = [['week', 'This week'], ['month', 'This month'], ['all', 'All time']];
  async function openMyStats() { S.range = 'week'; showLz('stats'); sfx.open(); await loadStats(); }
  async function loadStats() {
    const range = S.range;
    const [d, lag] = await Promise.all([fetch('/api/mystats?range=' + S.range, { cache: 'no-store' }).then(x => x.json()).catch(() => null),
      fetch('/api/lag-report', { cache: 'no-store' }).then(x => x.json()).catch(() => null)]);
    if (S.kind !== 'stats' || range !== S.range) return;   // closed, or another range was picked meanwhile
    S.data = { games: [], apps: [], songs: [], artists: [], ...(d || {}) };
    const h = m => m >= 60 ? `${(m / 60).toFixed(1).replace(/\.0$/, '')} h` : `${Math.round(m)} min`;
    const bars = (l, cls) => { const max = Math.max(1, ...l.map(x => x.n)); return l.length ? l.map(x => `<div class="lz-bar"><span>${esc(x.title)}</span><i class="${cls}" style="width:${Math.max(4, x.n / max * 100)}%"></i><em>${h(x.n)}</em></div>`).join('') : '<p class="lz-empty">Nothing yet</p>'; };
    const plays = l => l.length ? l.map(x => `<div class="lz-li"><span>${esc(x.title)}${x.artist ? ` <small>${esc(x.artist)}</small>` : ''}</span><em>${x.n} play${x.n === 1 ? '' : 's'}</em></div>`).join('') : '<p class="lz-empty">Nothing yet</p>';
    const who = `${S.data.who}'s stats`;
    lz.innerHTML = `<div class="lz-head"><h1>${esc(S.data.who ? who : 'Your stats')}</h1>
      <div class="lz-pills">${RANGES.map(([k, t]) => `<span class="pill ${k === S.range ? 'on' : ''}" data-range="${k}">${t}</span>`).join('')}</div></div>
      <div class="lz-panels">
        <div class="lz-panel"><h3>Most played games</h3>${bars(S.data.games, '')}</div>
        <div class="lz-panel"><h3>Most watched apps</h3>${bars(S.data.apps, 'teal')}</div>
        <div class="lz-panel"><h3>Top songs</h3>${plays(S.data.songs)}</div>
        <div class="lz-panel"><h3>Top artists</h3>${plays(S.data.artists)}</div>
        ${lagPanel(lag && lag.last)}
      </div>
      <p class="lz-note">Stats are kept on this PC for each profile, from the day this version was installed.</p>
      ${hintsHtml([['txt:◀ ▶', 'Time range'], ['triangle', 'Trophies & totals'], ['circle', 'Home']])}`;
  }

  // "Last game": how smoothly the last game ran (lib/lagreport.js, written when a game closes)
  function lagPanel(r) {
    if (!r) return `<div class="lz-panel lz-lag"><h3>Last game</h3><p class="lz-empty">After your next game, this shows how smoothly it ran and what slowed it down.</p></div>`;
    const when = new Date(r.end).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const item = (k, v) => v == null || v === '' ? '' : `<div class="lz-li"><span>${esc(k)}</span><em>${esc(String(v))}</em></div>`;
    const g = r.gpu || {}, c = r.cpu || {};
    return `<div class="lz-panel lz-lag"><h3>Last game · ${esc(r.title)} <small>${esc(when)} · ${r.minutes} min</small></h3>
      <p class="lz-verdict">${esc(r.verdict)}</p>
      <div class="lz-lag-cols"><div>
        ${item('Frame rate', r.fps ? `${r.fps.avg} FPS · slowest ${r.fps.low1}` : 'Not measured')}
        ${item('Stutters', r.spikes == null ? null : r.spikes)}
        ${item('Graphics card', g.tempMax != null ? `${g.tempMax}°C max · ${g.clockAvg || '?'} MHz` : null)}
        ${item('Processor', c.tempMax != null ? `${c.tempMax}°C max · ${c.useAvg}% busy` : null)}
        ${item('Battery brake', r.brakeSec == null ? 'Unknown' : r.brakeSec ? `${r.brakeSec} s` : 'None')}
      </div><div>
        ${r.battery ? item('Power', `${r.battery.start === r.battery.end ? r.battery.start : `${r.battery.start} → ${r.battery.end}`}${r.plan ? ' · ' + r.plan : ''}`) : ''}
        ${item('Window', r.window ? `${r.window.w}×${r.window.h} on the ${r.window.screen}` : null)}
        ${(r.others || []).length ? `<div class="lz-li"><span>Busy in the background</span><em>${esc(r.others.map(o => o.name).join(', '))}</em></div>` : ''}
      </div></div></div>`;
  }

  // Buttons go to these screens first while one is open
  const _orbitAct = window.orbitAct;
  window.orbitAct = function (a) {
    if (S.kind === 'apps') {
      if (a === 'menu' && window.openGameOpts && S.items[S.idx] && !S.items[S.idx].room) openGameOpts(S.items[S.idx]);   // options for this app
      else if (a === 'back' || a === 'menu') closeLz(); else if (a === 'ok') appsOpen(); else appsMove(a);
      return true;
    }
    if (S.kind === 'stats') {
      if (a === 'back' || a === 'menu') closeLz();
      else if (a === 'left' || a === 'right' || a === 'tabPrev' || a === 'tabNext') {
        const i = RANGES.findIndex(r => r[0] === S.range), d = a === 'left' || a === 'tabPrev' ? -1 : 1;
        const n = Math.max(0, Math.min(RANGES.length - 1, i + d)); if (n !== i) { S.range = RANGES[n][0]; sfx.tab(); loadStats(); }
      } else if (a === 'quick') { closeLz(); if (window.openStats) openStats(); }
      return true;
    }
    return _orbitAct ? _orbitAct(a) : false;
  };
  window.openAllApps = openAllApps; window.openMyStats = openMyStats;
  // ---------- Leaving Entertainment mode: Circle on Home, the hint, and a pill in the top bar ----------
  const leaveWatch = () => { if (window.watchMode && window.setWatch) setWatch(false); };
  const _homeAct2 = homeAct;
  homeAct = function (a) {
    if (a === 'back' && window.watchMode && mode !== 'menu') { leaveWatch(); return; }
    return _homeAct2(a);
  };
  const _hints = renderHints;
  renderHints = function () {
    _hints();
    if (window.watchMode && mode !== 'menu' && isHome()) {
      const h = document.getElementById('hints');
      if (h && !h.querySelector('[data-act="back"]')) h.insertAdjacentHTML('beforeend', '<span class="h" data-act="back"><span class="g circle"></span>Exit entertainment</span>');
    }
  };
  const wpill = document.createElement('button'); wpill.id = 'watch-pill'; wpill.hidden = true;
  wpill.innerHTML = '<span>Entertainment mode</span><b>✕</b>'; wpill.title = 'Back to everything';
  wpill.addEventListener('click', leaveWatch);
  const st = document.querySelector('header .status'); if (st) st.insertBefore(wpill, st.firstChild);
  new MutationObserver(() => { wpill.hidden = !document.body.classList.contains('watch-mode'); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // Everything is drawn once these are in place
  if (typeof renderHome === 'function' && isHome()) renderHome();
})();
