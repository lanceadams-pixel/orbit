'use strict';
// Orbit's screens since 3.17 (loaded last): Home, Game mode, Apps and the Learn map on one stage, a dock to get around,
// typing to find anything, and a small quick menu.
//  Moving is the same everywhere: point or use the arrows, click or Enter opens, Esc goes one step back, Tab is the quick menu.
//  Controller: ✕ opens, ○ back, △ options, □ favourite, L1/R1 the dock (or the systems in Game mode), Options the quick menu.
// The older layers still do the work underneath (library, launching, feeds, music room, settings, options, questions).
(() => {
  const body = document.body;
  body.classList.add('nx');
  const mk = (id, html) => { const e = document.createElement('div'); e.id = id; e.innerHTML = html; return e; };
  const nx = mk('nx', '<div class="n-back"><i></i><i></i></div><div class="n-page"></div><div id="n-rail"></div><div id="n-top"></div><div id="n-hints"></div>');
  const over = mk('nx-over', '<div id="n-start" hidden></div><div id="n-quick" hidden></div>');
  body.prepend(nx); body.appendChild(over);
  const q = s => nx.querySelector(s), page = q('.n-page'), startEl = over.querySelector('#n-start'), quickEl = over.querySelector('#n-quick');
  const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json()).catch(() => null);
  const get = u => fetch(u, { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  const url = u => `url('${String(u).replace(/'/g, '%27').replace(/"/g, '%22')}')`;
  const ic = n => `<span class="n-ic" style="--i:url(icons/${n}.svg)"></span>`;
  // One thing you can choose: id (to find it again after a redraw), looks, what's in it, what it does
  const f = (id, cls, inner, act, more = '') => `<button class="n-f ${cls}" tabindex="-1" data-f="${esc(id)}" data-a="${esc(act)}" ${more}>${inner}</button>`;

  const S = { v: 'home', hist: [], game: '', gm: '', cat: 'all', app: '', focus: {}, pad: false, live: {}, free: [], bat: null, seen: false };
  const Q = { on: false, vol: +(localStorage.orbitVol || 50), bri: null, sure: '' };
  const F = { on: false, q: '', hits: [] };
  window.nxState = S;

  // ---------- Size: 768 units high on every screen ----------
  function fit() {
    const k = Math.min(innerHeight / 768, innerWidth / 1340), w = innerWidth / k, h = innerHeight / k;
    for (const e of [nx, over]) { e.style.zoom = k; e.style.width = w + 'px'; e.style.height = h + 'px'; }
    body.style.setProperty('--nk', k); body.style.setProperty('--nw', w + 'px'); body.style.setProperty('--nh', h + 'px');
    nx.style.setProperty('--H', h + 'px'); nx.style.setProperty('--e', Math.max(0, (h - 768) * .4) + 'px'); S.w = w; S.h = h;
  }
  addEventListener('resize', () => { fit(); draw(); }); fit();

  // ---------- What there is ----------
  const games = () => lib.games.filter(g => g.platform !== 'media');
  const apps = () => [...lib.games.filter(g => g.platform === 'media'), { id: 'music-room', title: 'Music room', platform: 'media', room: true }];
  const byId = id => lib.games.find(g => g.id === id) || (id === 'music-room' ? apps().pop() : null);
  const recent = () => sortGames(games());
  const front = g => g.media.front || g.media.icon || g.media.hero || '';
  const hero = g => g.media.hero || (g.gallery && g.gallery.wide) || g.media.front || '';
  const px = u => u && isPixel(u) ? ' px' : '';
  const bg = u => u ? `style="background-image:${esc(url(u))}"` : '';
  const last = g => g.lastPlayed ? timeAgo(g.lastPlayed) : 'Not played yet';
  const system = g => (lib.platforms[g.platform] || {}).label || '';
  const logoOf = g => {
    const own = g.media && g.media.icon && /custom-/.test(g.media.icon), src = !own && APP_LOGOS.has(g.id) ? `logos/${g.id}.svg` : (g.media && g.media.icon) || '';
    return src ? `<img src="${esc(src)}" alt="${esc(g.title)}" draggable="false"${/^logos\//.test(src) || own ? '' : ' onload="bareLogo(this)"'}>` : `<span class="w">${esc(g.title)}</span>`;
  };
  const cats = () => filters.filter(x => x.id !== 'recent' && x.id !== 'new' && (x.id !== 'fav' || lib.games.some(g => g.fav)));
  function gmGames() {
    const c = S.cat, all = games();
    return sortGames(c === 'all' ? all : c === 'fav' ? all.filter(g => g.fav) : c.startsWith('col:') ? all.filter(g => inCollection(g, c.slice(4))) : all.filter(g => g.platform === c));
  }
  // What an app has to show right now
  function shows(g) {
    const yt = v => ({ t: v.title, img: v.thumb, s: v.channel, a: 'yt:' + v.id });
    const feed = k => feedItems(k).map((w, i) => ({ t: cleanTitle(w.title), img: w.image, a: `watch:${k}:${i}` }));
    if (g.id === 'media-youtube') { const s = feedItems('youtube-subs'); return (s.length ? s : videos).slice(0, 4).map(yt); }
    if (g.id === 'media-netflix') return feed('netflix').slice(0, 4);
    if (g.id === 'media-crunchyroll') return feed('crunchyroll').slice(0, 4);
    return [];
  }
  function appLine(g) {
    if (g.room) return S.live.now ? `${S.live.now.playing ? 'Playing' : 'Paused'}: ${S.live.now.title}` : 'Everything you play, with lyrics';
    const k = { 'media-netflix': 'netflix', 'media-crunchyroll': 'crunchyroll' }[g.id], st = k && feeds[k] && feeds[k].status;
    if (k && feedItems(k).length) return `Carry on: ${cleanTitle(feedItems(k)[0].title)}`;
    if (st === 'pick-profile') return 'Pick your profile once and your shows appear here';
    if (st === 'signed-out') return 'Sign in once and your shows appear here';
    if (g.id === 'media-youtube') { const n = feedItems('youtube-subs').length; if (n) return `${n} new from your subscriptions`; }
    return { 'media-brave': 'Web browser', 'media-youtube-music': 'Your mixes and liked songs', 'media-apple-music': 'Your playlists', 'media-spotify': 'Your playlists' }[g.id] || g.source || '';
  }

  // ---------- The screens ----------
  const clock = short => { const t = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); return short ? t.replace(/\s*[AP]M$/i, '') : t; };
  let layer = 0, pic = '';
  function setBack(src) {
    if (src === pic) return; pic = src;
    const L = nx.querySelectorAll('.n-back i'); layer ^= 1;
    L[layer].style.backgroundImage = src ? url(src) : 'none'; L[layer].className = 'on' + px(src); L[layer ^ 1].className = '';
  }
  const homeGames = () => recent().slice(0, 4);
  const homeGame = () => { const L = homeGames(); return L.find(g => g.id === S.game) || L[0]; };
  function heroIn(g) {
    const logo = g.media.logo;
    return `${logo ? `<img class="lo" src="${esc(logo)}" alt="${esc(g.title)}" draggable="false">` : `<h1>${esc(g.title)}</h1>`}<p>${esc(last(g))}</p>`;
  }
  const playing = () => S.live.now && S.live.now.title ? S.live.now : null;
  function mixIn() {
    const n = playing();
    return `<b>${esc(n ? n.title : 'Play your music')}</b><small>${esc(n ? n.artist || (n.playing ? 'Playing now' : 'Paused') : 'In the music room')}</small><span class="disc"></span><span class="ply">${n && n.playing ? '<span class="n-pz"></span>' : ic('play')}</span>`;
  }
  const CANDLES = `<svg viewBox="0 0 290 172" aria-hidden="true">${[[20, 96, 40, 1], [52, 78, 44, 1], [84, 88, 34, 0], [116, 62, 50, 1], [148, 70, 30, 0], [180, 40, 52, 1], [212, 22, 42, 1]].map(([x, y, h, u]) => `<path d="M${x + 10} ${y - 14}V${y + h + 12}" stroke="#2b1608" stroke-width="3"/><rect x="${x}" y="${y}" width="20" height="${h}" rx="5" fill="${u ? '#2b1608' : '#fff4ea'}"/>`).join('')}<circle cx="254" cy="30" r="13" fill="#fff4ea"/></svg>`;
  const V = {
    home() {
      setBack('wall.svg');
      const g = homeGame(), free = S.free.find(x => x.now), date = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
      return `<div class="n-at n-clk"><b data-clock="1">${clock(true)}</b><span>${esc(date)}</span></div>
        <div class="n-at n-wds">
          <section class="n-wd n-wg${g ? px(hero(g)) : ''}" ${g ? bg(hero(g)) : ''}><div class="hi" style="position:static">${g ? heroIn(g) : '<h1>No games yet</h1><p>Orbit looks for Steam, Epic, GOG and your game folders.</p>'}</div>
            <div class="acts">${g ? f('play', 'n-go main', ic('play') + 'Play', 'play', `data-g="${esc(g.id)}"`) + f('opt', 'n-go', 'Options', 'opt', `data-g="${esc(g.id)}"`) : f('play', 'n-go main', 'Look for games', 'cmd:scan')}</div>
            <div class="covers">${homeGames().map(x => f('g:' + x.id, `n-cv${px(front(x))} ${g && x.id === g.id ? 'keep' : ''}`, front(x) ? '' : `<span>${esc(x.title)}</span>`, 'play', `${bg(front(x))} data-g="${esc(x.id)}" aria-label="${esc(x.title)}"`)).join('')}</div></section>
          ${f('learn', 'n-wd n-wl', `<small>${S.live.next ? 'Next lesson' : 'Learn'}</small><b>${esc(S.live.next || 'Trading, engineering and science')}</b>${CANDLES}`, 'go:learn')}
          <div class="n-side">${f('mix', 'n-wd n-wm', mixIn(), 'mix')}
            ${free ? f('free', 'n-wd n-wf', ic('storefront') + `<span><b>${esc(free.title)} is free</b><small>Get it from Epic</small></span>`, 'free')
              : f('free', 'n-wd n-wf', ic('chart-bar') + `<span><b>${esc(S.live.stats || 'Your week')}</b><small>See your stats</small></span>`, 'cmd:stats')}</div></div>
        <div class="n-at n-logos">${apps().map(a => f('a:' + a.id, 'n-lg', logoOf(a), 'app', `data-g="${esc(a.id)}" title="${esc(a.title)}"`)).join('')}</div>`;
    },
    game() {
      const L = gmGames(); let i = L.findIndex(g => g.id === S.gm); if (i < 0) { i = 0; S.gm = L[0] ? L[0].id : ''; }
      const g = L[i]; setBack(g ? hero(g) : ''); S.gi = i;
      return `<div class="n-at n-gmbar" data-clock="2">${clock()}</div>${f('find', 'n-at n-gmfind', ic('magnifying-glass') + 'Type to find a game', 'find')}
        <div class="n-at n-gmcat">${cats().map(c => f('c:' + c.id, c.id === S.cat ? 'on' : '', esc(c.id === 'fav' ? 'Favourites' : c.label), 'cat:' + c.id)).join('')}</div>
        ${L.length ? `<div class="n-at n-gmrow"><div class="n-track now" style="transform:translateX(${184 - i * 160}px)">${L.map((x, n) => f('q:' + x.id, `n-sq${px(front(x))} ${n === i ? 'keep' : ''}`, front(x) ? '' : `<span>${esc(x.title)}</span>`, 'play', `${Math.abs(n - i) < 14 ? bg(front(x)) : ''} data-g="${esc(x.id)}" data-i="${n}" aria-label="${esc(x.title)}"`)).join('')}</div></div>
        <div class="n-at n-gmname">${nameIn(g)}</div>` : lib.games.some(x => x.platform !== 'media') ? '<p class="n-at n-none">Nothing in this list yet. Choose another one above.</p>'
          : `<div class="n-at n-none"><p>No games found yet. Install one from Steam, Epic or another store, or add a folder in Settings, then look again.</p>${f('scan', 'n-go main', 'Look for games', 'cmd:scan')}</div>`}`;
    },
    apps() {
      const A = apps(); if (!A.some(a => a.id === S.app)) S.app = A[0].id;
      return `<div class="n-at" style="left:64px;top:34px"><h1>Apps</h1></div>
        <div class="n-at n-big">${A.map(a => f('a:' + a.id, 'n-lg ' + (a.id === S.app ? 'keep' : ''), logoOf(a), 'app', `data-g="${esc(a.id)}"`)).join('')}</div>
        <div class="n-at n-live">${liveIn(byId(S.app))}</div>`;
    },
    settings: () => ''
  };
  const nameIn = g => `<b>${esc(g.title)}</b><span>${esc(system(g))}</span><span>${esc(g.playtime ? playTime(g.playtime) : last(g))}</span>${g.fav ? '<span class="fv">Favourite</span>' : ''}`;
  function liveIn(a) {
    const T = shows(a), l = appLine(a);
    return `<h1 style="font-size:32px">${esc(a.title)}</h1><p class="n-sub" style="font-size:19px;margin-top:4px">${esc(l)}</p>
      ${T.length ? `<div class="n-thumbs">${T.map((t, i) => f('t:' + i, 'n-th', `<span>${esc(t.t)}</span>`, t.a, bg(t.img))).join('')}</div>` : `<div style="margin-top:26px">${f('open', 'n-go main', 'Open', 'app', `data-g="${esc(a.id)}"`)}</div>`}`;
  }

  // ---------- Drawing ----------
  const DOCK = [['home', 'house', 'Home'], ['game', 'game-controller', 'Game mode'], ['apps', 'squares-four', 'Apps'], ['music', 'music-notes', 'Music'], ['learn', 'graduation-cap', 'Learn'], ['settings', 'gear-six', 'Settings']];
  const was = {};
  const put = (el, key, html) => { if (was[key] === html) return false; was[key] = html; el.innerHTML = html; return true; };   // nothing is redrawn that hasn't changed
  function draw(fresh) {
    if (nowPlaying && !fresh && !S.dirtyOk) { S.dirty = true; return; }
    S.dirty = false;
    nx.className = { home: 'hm', game: 'gm bare' }[S.v] || (V[S.v].cls ? V[S.v].cls : 'plain');
    if (!/^(hm|gm)/.test(nx.className)) pic = '';
    const drawn = put(page, 'page', V[S.v]());
    if (fresh) { page.classList.remove('in'); void page.offsetWidth; page.classList.add('in'); }
    if (V[S.v].after) V[S.v].after(drawn);
    put(q('#n-rail'), 'rail', f('n:find', 'srch', ic('magnifying-glass') + 'Find anything', 'find') + DOCK.map(([v, i, n]) => f('n:' + v, v === S.v ? 'on' : '', ic(i) + n, 'go:' + v)).join('') + f('n:quick', '', ic('list') + 'Quick', 'quick'));
    drawTop(); hints(); focusOn(S.focus[S.v] || FIRST[S.v], true);
  }
  function drawTop() {
    const me = typeof currentPerson === 'function' ? currentPerson() : null, b = S.bat, p = window.__padInfo || {}, pb = p.connected && p.battery;
    put(q('#n-top'), 'top', (gm.on && S.v !== 'game' ? f('gmoff', 'n-on', 'Game mode is still on: turn off', 'gmoff') : '')
      + (pb ? `<span class="b">${ic('game-controller')}${pb.level}%</span>` : '')
      + (b ? `<span class="b">${ic(b.charging ? 'lightning' : 'battery-high')}${b.level}%</span>` : '')
      + (me ? f('me', 'n-face', esc(me.avatar), 'cmd:who', `style="--c:${esc(me.color)}" title="${esc(me.name)}: switch person"`) : '')
      + (S.v === 'home' || S.v === 'game' ? '' : `<span class="t" data-clock="2">${clock()}</span>`));
  }
  const xbox = () => body.classList.contains('pad-xbox');
  const K = () => S.pad ? (xbox() ? { ok: 'A', back: 'B', opt: 'Y', quick: 'Menu' } : { ok: '✕', back: '○', opt: '△', quick: 'Options' }) : { ok: 'Enter', back: 'Esc', opt: 'Space', quick: 'Tab' };
  const keyBtn = (k, t, a, cls = '') => `<button tabindex="-1" class="${cls}" data-h="${a}"><span class="n-key">${k}</span>${t}</button>`;
  function hints() {
    const k = K(), own = V[S.v].hints;
    put(q('#n-hints'), 'hints', S.v === 'game'
      ? `<span class="st">${gm.on ? gmStrip().replace(/^<span[^>]*>|<\/span>$/g, '') : ''}</span>` + keyBtn(k.quick, 'Quick menu', 'menu') + (S.gm ? keyBtn(k.ok, 'Play', 'ok') + keyBtn(k.opt, 'Options', 'quick') : keyBtn(k.ok, 'Open', 'ok')) + keyBtn(k.back, 'Leave Game mode', 'back')
      : keyBtn(k.quick, 'Quick menu', 'menu', 'l') + (own ? own(k) : keyBtn(k.ok, 'Open', 'ok')) + (S.v === 'home' ? '' : keyBtn(k.back, 'Back', 'back')));
  }
  let due = 0;
  function changed() { if (!due) due = setTimeout(() => { due = 0; if (!document.hidden && !resting) draw(); else S.dirty = true; }, 30); }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { changed(); readLive(); } });

  // ---------- Focus ----------
  const FIRST = { home: 'play', game: '', apps: '', learn: 'start', settings: '' };
  const all = () => [...(F.on ? startEl : Q.on ? quickEl : nx).querySelectorAll('.n-f')].filter(e => !(e.closest('#n-rail') && nx.classList.contains('bare')));
  const where = () => F.on ? 'start' : Q.on ? 'quick' : S.v;
  let cur = null;
  function focusOn(id, quiet) {
    if (S.v === 'game' && !id && !F.on && !Q.on) id = S.gm ? 'q:' + S.gm : 'scan';
    if (S.v === 'apps' && !id && !F.on && !Q.on) id = 'a:' + S.app;
    if (S.v === 'settings' && !F.on && !Q.on && !(id && typeof id === 'object')) { nx.querySelectorAll('.n-f.focus').forEach(x => x.classList.remove('focus')); cur = null; return; }   // Settings keeps its own focus
    const A = all(); let e = typeof id === 'string' ? A.find(x => x.dataset.f === id) : id;
    if (!e) e = A.find(x => x.dataset.f === FIRST[where()]) || A.find(x => !x.closest('#n-rail, #n-top')) || A[0];
    (F.on || Q.on ? over : nx).querySelectorAll('.n-f.focus').forEach(x => x !== e && x.classList.remove('focus'));
    cur = e || null; if (!e) return;
    e.classList.add('focus');
    const d = e.dataset.f;
    if (!e.closest('#n-rail, #n-top')) S.focus[where()] = d;
    if (F.on) { F.idx = +d.slice(2) || 0; return; }
    if (Q.on) return;
    // Looking at something shows it straight away (only that part is drawn again)
    if (S.v === 'home' && d.startsWith('g:') && e.dataset.g !== (homeGame() || {}).id) pickHome(e.dataset.g);
    if (S.v === 'game' && d.startsWith('q:') && e.dataset.g !== S.gm) pickGm(+e.dataset.i);
    if (S.v === 'game' && d.startsWith('c:')) e.scrollIntoView({ block: 'nearest', inline: 'center' });
    if (S.v === 'apps' && d.startsWith('a:') && e.dataset.g !== S.app) { S.app = e.dataset.g; was.page = ''; page.querySelectorAll('.n-big .n-lg').forEach(x => x.classList.toggle('keep', x === e)); q('.n-live').innerHTML = liveIn(byId(S.app)); }
    if (V[S.v].look) V[S.v].look(e, d, quiet);
    // The layers underneath work on "the game that's selected"
    const g = e.dataset.g && byId(e.dataset.g); list = g && g.launch ? [g] : []; sel = 0;
  }
  function pickHome(id) {
    S.game = id; was.page = '';
    const g = homeGame(), w = q('.n-wg');
    w.style.backgroundImage = hero(g) ? url(hero(g)) : 'none'; w.classList.toggle('px', !!px(hero(g)));
    w.querySelector('.hi').innerHTML = heroIn(g);
    w.querySelectorAll('.n-cv').forEach(c => c.classList.toggle('keep', c.dataset.g === id));
    w.querySelectorAll('.acts .n-f').forEach(b => { b.dataset.g = id; });
  }
  function pickGm(i) {
    const L = gmGames(), g = L[i]; if (!g) return;
    S.gm = g.id; S.gi = i; was.page = '';
    const t = q('.n-track'); t.classList.remove('now'); t.style.transform = `translateX(${184 - i * 160}px)`;
    [...t.children].forEach((x, n) => { x.classList.toggle('keep', n === i); if (Math.abs(n - i) < 14 && !x.style.backgroundImage && front(L[n])) x.style.backgroundImage = url(front(L[n])); });
    setBack(hero(g)); q('.n-gmname').innerHTML = nameIn(g);
  }
  function move(a) {
    if (!cur || !cur.isConnected) return focusOn('');
    const dx = a === 'left' ? -1 : a === 'right' ? 1 : 0, d = cur.dataset.f;
    if (dx && Q.on && (d === 'vol' || d === 'bri')) return level(d, dx * 5);
    if (V[S.v].move && !F.on && !Q.on) { const id = V[S.v].move(a, cur); if (id) { if (id !== d) { sfx.move(); focusOn(id); } return; } }
    const strip = cur.closest('.n-track, .n-gmcat');
    if (dx && strip) { const n = strip.children[[...strip.children].indexOf(cur) + dx]; if (n) { sfx.move(); focusOn(n); } return; }
    if (S.v === 'game' && !F.on && !Q.on && !dx) {   // up: the systems, then the search; down: back to the games
      const to = a === 'down' ? (d === 'find' ? 'c:' + S.cat : S.gm ? 'q:' + S.gm : 'scan') : d.startsWith('q:') || d === 'scan' ? 'c:' + S.cat : 'find';
      if (to !== d && all().some(x => x.dataset.f === to)) { sfx.move(); focusOn(to); } return;
    }
    const A = cur.getBoundingClientRect(), ax = A.left + A.width / 2, ay = A.top + A.height / 2; let best = null, bs = 1e9;
    for (const e of all()) {
      if (e === cur) continue;
      const b = e.getBoundingClientRect(), x = b.left + b.width / 2 - ax, y = b.top + b.height / 2 - ay;
      const m = a === 'left' ? -x : a === 'right' ? x : a === 'up' ? -y : y; if (m < 4) continue;
      const line = dx ? b.top < A.bottom && b.bottom > A.top : b.left < A.right && b.right > A.left;
      if (dx && !line && (cur.closest('.n-logos, .n-big, .covers, #n-rail') || e.closest('#n-rail'))) continue;
      const s = m + (line ? 0 : Math.abs(dx ? y : x) * 2.4 + 60); if (s < bs) { bs = s; best = e; }
    }
    if (best) { sfx.move(); focusOn(best); }
  }

  // ---------- Going places, and one step back ----------
  function open(v) {
    closeStart(true); closeQuick(true);
    if (v === 'music') { if (window.openMusicRoom) openMusicRoom(); return; }
    if (v === S.v) { if (v === 'settings') openSettings(); return; }
    if (v === 'home') S.hist = []; else { S.hist.push(S.v); const i = S.hist.indexOf(v); if (i >= 0) S.hist.length = i; }   // no going round in circles on the way back
    show(v);
  }
  function show(v) {
    const from = S.v; S.v = v; delete S.focus[v]; sfx.tab();
    if (from === 'game' && v !== 'game') leaveGm();
    if (from === 'settings') { S.closing = true; if (window.closeSettings) closeSettings(); S.closing = false; }
    if (v === 'game') { S.cat = 'all'; const g = homeGame(); S.gm = from === 'home' && g ? g.id : (recent()[0] || {}).id || ''; if (!gm.on && localStorage.orbitGmFree !== '0' && games().length) enterGameMode(); }
    draw(true);
    if (v === 'settings') openSettings(S.toSet); S.toSet = undefined;
  }
  function leaveGm() { if (gm.on && !nowPlaying) exitGameMode(); }
  function back() {
    if (F.on) return closeStart();
    if (Q.on) return closeQuick();
    if (S.v === 'game' && S.cat !== 'all') { S.cat = 'all'; delete S.focus.game; sfx.close(); return draw(); }
    if (V[S.v].back && V[S.v].back()) return;
    if (S.v === 'home') { if (cur && cur.dataset.f !== 'play') { sfx.close(); focusOn('play'); } return; }
    show(S.hist.pop() || 'home');
  }
  window.nxHome = () => { closeStart(true); closeQuick(true); if (S.v !== 'home') open('home'); else focusOn('play'); };
  window.nxOpen = open;

  // ---------- Doing things ----------
  const away = () => { closeStart(true); closeQuick(true); };
  const CMD = {
    scan: () => { away(); toast('Looking for games…'); fetch('/api/rescan', { method: 'POST' }).then(() => setTimeout(() => load(currentId()), 1500)); },
    stats: () => { away(); openMyStats(); },
    trophies: () => { away(); openStats(); },
    files: () => { away(); if (window.openFiles) openFiles(); },
    who: () => { away(); const me = currentPerson(); if (me) openWho(); else openPerson(null); },
    add: () => { away(); addGame(); },
    feeds: async () => {
      away(); toast('Checking what you were watching. This takes about a minute.');
      const r = await post('/api/feeds/sync'); if (!r || r.error) toast((r && r.error) || 'Could not check your apps.', true); else { feeds = r.sources || feeds; toast('Your shows are up to date'); changed(); }
    },
    music: () => { away(); if (window.startMusicMode) startMusicMode(); else openMusicRoom(); },
    desktop: () => { away(); if (window.hub) window.hub.quick('desktop'); else toast('Only in the Orbit app'); },
    shots: () => { away(); if (orbit.shots.length) openViewer(0); else toast('No screenshots yet. Take one from the quick menu while a game runs.'); },
    restart: async () => { away(); if (await askYes('Restart the PC?', 'Everything that is open closes.', 'Restart', 'No')) window.hub && window.hub.power('restart'); },
    timer: async () => {
      away(); const v = await pickOne('Turn the PC off to sleep after', [[0, 'Off'], [30, '30 minutes'], [60, '1 hour'], [90, '1 hour 30 minutes'], [120, '2 hours']], 0);
      if (v == null) return; if (window.hub) settings.sleepAt = await window.hub.sleepTimer(v); toast(v ? `The PC sleeps in ${v} minutes` : 'Sleep timer off');
    }
  };
  function run(e) {
    if (!e) return;
    const [a, ...r] = (e.dataset.a || '').split(':'), x = r.join(':'), g = e.dataset.g && byId(e.dataset.g);
    if (window.pageOn && (a === 'go' || a === 'set' || (a === 'cmd' && x !== 'desktop'))) closePage();   // chosen from the quick menu over a lesson
    if (a === 'go') return open(x);
    if (a === 'find') return openStart();
    if (a === 'quick') return openQuickMenu();
    if (a === 'play' && g) { if (F.on) away(); return play(g); }
    if (a === 'app' && g) { away(); return g.room ? openMusicRoom() : play(g); }
    if (a === 'opt' && g) return openGameOpts(g);
    if (a === 'cat') { S.cat = x; S.gm = ''; S.focus.game = 'c:' + x; sfx.tab(); return draw(); }
    if (a === 'cmd') return CMD[x] && CMD[x]();
    if (a === 'mix') return mix();
    if (a === 'free') { const y = S.free.find(z => z.now); return y && orbitOpen({ type: 'epicfree', f: y }); }
    if (a === 'yt') { const yt = byId('media-youtube'); return yt && play(yt, YT_TV(x)); }
    if (a === 'watch') { const w = feedItems(r[0])[+r[1]], ap = appGame(r[0]); return w && ap && play(ap, w.url); }
    if (a === 'gmoff') return exitGameMode();
    if (a === 'set') { away(); S.toSet = x; if (S.v === 'settings') { openSettings(x); S.toSet = undefined; return; } return open('settings'); }
    if (V[S.v].run && V[S.v].run(a, r, e)) return;
    if (window.nxLesson && a === 'lesson') { away(); return nxLesson(r); }
    if (Q.on) quickRun(a, x);
  }
  async function mix() {
    const n = playing(); if (!n) return window.musicMode ? musicMode() : openMusicRoom();
    n.playing = !n.playing; was.page = ''; const w = q('[data-f="mix"]'); if (w) w.innerHTML = mixIn();
    await post('/api/music/cmd', { action: 'toggle' }); setTimeout(readLive, 1200);
  }

  // ---------- Quick menu: only what you need right now ----------
  function openQuickMenu() {
    if (nowPlaying && !body.classList.contains('page-on')) return;
    closeStart(true); Q.on = true; Q.sure = ''; quickEl.hidden = false; quickEl.className = 'in'; delete S.focus.quick; sfx.open();
    if (body.classList.contains('page-on')) window.focus();
    drawQuickMenu(); readLevels();
  }
  function closeQuick(quiet) {
    if (!Q.on) return; Q.on = false; Q.sure = ''; quickEl.hidden = true; quickEl.innerHTML = ''; if (!quiet) sfx.close();
    const fr = document.querySelector('#opage iframe'); if (fr) fr.focus(); else focusOn(S.focus[S.v], true);
  }
  function drawQuickMenu() {
    const me = typeof currentPerson === 'function' ? currentPerson() : null, onPage = body.classList.contains('page-on'), k = K();
    const slide = (id, icon, v, name) => v == null ? '' : f(id, 'n-sl', ic(icon) + `<u><i style="width:${v}%"></i></u><em>${v}</em>`, id, `aria-label="${name}"`);
    const pow = (id, icon, t) => f('w:' + id, Q.sure === id ? 'sure' : '', ic(icon) + (Q.sure === id ? 'Press again' : t), 'pow:' + id);
    quickEl.innerHTML = `<div class="pane">${onPage ? f('leave', 'n-go main', ic('arrow-left') + 'Back to the map', 'leave') : ''}
      ${gm.on && !onPage ? f('gmq', 'n-qm', ic('game-controller') + 'Leave Game mode', 'gmq') : ''}
      ${slide('vol', 'speaker-high', Q.vol, 'Volume')}${slide('bri', 'sun', Q.bri, 'Brightness')}
      ${me ? f('qp', 'n-qm', ic('user') + esc(me.name) + '<em>Switch person</em>', 'cmd:who') : ''}
      ${f('qd', 'n-qm', ic('desktop') + 'Show Windows desktop', 'cmd:desktop')}
      ${f('qs', 'n-qm', ic('gear-six') + 'Settings', 'set:')}
      <hr><div class="n-pow">${pow('sleep', 'moon', 'Sleep')}${pow('shutdown', 'power', 'Turn off')}${pow('exit', 'x', 'Exit Orbit')}</div>
      <div class="n-foot">${keyBtn(k.back, 'Close', 'back')}</div></div>`;
    focusOn(S.focus.quick || (onPage ? 'leave' : 'vol'), true);
  }
  async function readLevels() {
    const at = moved;   // a slider moved while this was being read keeps its new place
    if (window.hub && window.hub.brightness) window.hub.brightness().then(b => { if (typeof b === 'number' && at === moved && b !== Q.bri) { Q.bri = localStorage.orbitBri = b; if (Q.on) drawQuickMenu(); } }).catch(() => {});
    const s = await get('/api/system?only=volume'); if (!s || s.volume == null || at !== moved) return;
    Q.vol = localStorage.orbitVol = Math.round(s.volume); if (Q.on) drawQuickMenu();
  }
  let lt = {}, moved = 0;
  function level(id, by, to) {
    const v = Math.max(0, Math.min(100, to != null ? Math.round(to) : (Q[id] || 0) + by)); Q[id] = v; moved++; if (id === 'vol') localStorage.orbitVol = v;
    const e = quickEl.querySelector(`[data-f="${id}"]`); if (e) { e.querySelector('u i').style.width = v + '%'; e.querySelector('em').textContent = v; }
    clearTimeout(lt[id]); lt[id] = setTimeout(() => {   // sent once the slider rests, not for every step
      if (!window.hub) return toast('This changes in the Orbit app');
      if (id === 'vol') post('/api/system', { do: 'volume', level: v }); else window.hub.quick('bright:' + v);
    }, 140);
  }
  function quickRun(a, x) {
    if (a === 'leave') { closeQuick(); if (window.closePage) closePage(); return; }
    if (a === 'gmq') { closeQuick(true); return S.v === 'game' ? show('home') : exitGameMode(); }
    if (a === 'vol' || a === 'bri') return;
    if (a !== 'pow') return;
    if (Q.sure !== x) { Q.sure = x; sfx.move(); return drawQuickMenu(); }
    closeQuick(true); if (!window.hub) return toast('Only in the Orbit app');
    if (x === 'exit') return window.hub.quit();
    toast(x === 'sleep' ? 'Going to sleep…' : 'Turning off…'); window.hub.power(x);
  }

  // ---------- Search: just type, on any screen ----------
  const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/ +/g, ' ').trim();
  const PLACES = [['Game mode', 'go:game', 'game-controller', 'games play'], ['Apps', 'go:apps', 'squares-four', 'watch tv'], ['Music room', 'go:music', 'music-notes', 'songs lyrics'], ['Learn', 'go:learn', 'graduation-cap', 'lessons'], ['Settings', 'go:settings', 'gear-six', 'options'],
    ['Files', 'cmd:files', 'folder', 'downloads videos pictures usb'], ['Your stats', 'cmd:stats', 'chart-bar', 'play time last game fps'], ['Trophies', 'cmd:trophies', 'star', 'totals'], ['Screenshots', 'cmd:shots', 'desktop', 'pictures'],
    ['Look for new games', 'cmd:scan', 'magnifying-glass', 'refresh library scan'], ['Add a game', 'cmd:add', 'game-controller', 'exe shortcut'], ['Refresh shows and videos', 'cmd:feeds', 'monitor-play', 'netflix crunchyroll youtube'], ['Switch person', 'cmd:who', 'user', 'profile'],
    ['Show Windows desktop', 'cmd:desktop', 'desktop', 'minimise hide'], ['Sleep timer', 'cmd:timer', 'moon', ''], ['Restart the PC', 'cmd:restart', 'power', 'reboot']];
  function find() {
    const words = norm(F.q).split(' ').filter(Boolean), out = [];
    const add = (name, kind, act, face, extra = '', more = '', w = 0) => {
      if (words.length) { const n = norm(name), h = n + ' ' + norm(extra + ' ' + kind); if (!words.every(z => h.includes(z))) return; w += n.startsWith(words[0]) ? 0 : n.split(' ').some(z => z.startsWith(words[0])) ? 1 : n.includes(words[0]) ? 2 : 3; }
      out.push({ name, kind, act, face, more, w });
    };
    for (const g of recent()) add(g.title, system(g), 'play', `<i class="${px(front(g)).trim()}" ${bg(front(g))}></i>`, '', `data-g="${esc(g.id)}"`);
    if (S.v !== 'game') {
      for (const a of apps()) add(a.title, 'App', 'app', logoOf(a), '', `data-g="${esc(a.id)}"`);
      if (words.length) {
        for (const [n, a, i, x] of PLACES) add(n, 'Orbit', a, ic(i), x);
        if (window.nxLessons) for (const l of nxLessons()) add(l.title, l.track, 'lesson:' + l.key, ic('graduation-cap'), 'lesson learn', '', .5);
        if (window.settingsList) for (const s of settingsList()) add(s.label, 'Setting', `set:${s.cat}/${s.row}`, ic('gear-six'), s.section + ' ' + (s.hint || ''), '', .4);
      }
    }
    if (words.length) out.sort((a, b) => a.w - b.w);
    else if (S.v !== 'game') { const g = out.filter(h => h.act === 'play').slice(0, 3), a = out.filter(h => h.act === 'app').slice(0, 2); return [...g, ...a]; }
    return out.slice(0, 5);
  }
  function drawStart() {
    F.hits = find();
    startEl.innerHTML = `<div class="box"><div class="q">${ic('magnifying-glass')}${F.q ? `<span>${esc(F.q)}</span><i></i>` : `<u>${S.v === 'game' ? 'Type the name of a game' : 'A game, an app, a lesson or a setting'}</u>`}</div>${F.hits.map((h, i) => f('h:' + i, 'n-hit', h.face + `<span>${esc(h.name)}</span><em>${esc(h.kind)}</em>`, h.act, h.more)).join('') || '<p class="n-sub" style="padding:6px 12px 14px;font-size:19px">Nothing by that name. Try fewer letters.</p>'}</div>`;
    focusOn('h:' + (F.idx || 0), true);
  }
  function openStart(k = '') {
    if (nowPlaying) return;
    closeQuick(true); F.on = true; F.q = k; F.idx = 0; startEl.hidden = false; startEl.className = 'in'; if (!k) sfx.open(); drawStart();
    if (!k && S.pad && window.orbitKeyboard) orbitKeyboard();      // with a controller Orbit's own keyboard comes up
  }
  function closeStart(quiet) { if (!F.on) return; F.on = false; startEl.hidden = true; if (!quiet) sfx.close(); focusOn(S.focus[S.v], true); }
  window.openSearch = () => openStart();

  // ---------- Keys, controller, mouse ----------
  const LAYERS = ['#lz', '#ov', '#settings', '#mroom', '#files', '#guide', '#people', '#lcover', '#rename-box', '#gopt', '#x2pic', '#x2text', '#menu', '#wiz', '#saver', '#setup', '#ytmode', '#playing', '#opage'];
  const covered = skip => LAYERS.some(s => { if (s === skip) return false; const e = document.querySelector(s); return e && !e.hidden && getComputedStyle(e).display !== 'none'; });
  window.nxUp = () => Q.on || F.on;
  window.nxFinding = () => F.on;
  function own(a) {
    if (a === 'left' || a === 'right' || a === 'up' || a === 'down') return move(a);
    if (a === 'ok') return run(cur);
    if (a === 'back') return back();
    if (a === 'menu') return Q.on ? closeQuick() : openQuickMenu();
    if (F.on) { if (a === 'quick' && window.orbitKeyboard) orbitKeyboard('keyboard'); return; }
    if (Q.on) return;
    const g = cur && cur.dataset.g && byId(cur.dataset.g);
    if (a === 'quick') { if (g && !g.room) openGameOpts(g); return; }
    if (a === 'fav') { if (g && g.platform !== 'media') toggleFav(g); return; }
    if (a === 'tabPrev' || a === 'tabNext') {
      const d = a === 'tabNext' ? 1 : -1;
      if (S.v === 'game') { const C = cats(), i = C.findIndex(c => c.id === S.cat), n = C[(i + d + C.length) % C.length]; S.cat = n.id; S.gm = ''; delete S.focus.game; sfx.tab(); return draw(); }
      if (V[S.v].tab && V[S.v].tab(d)) return;
      const R = [...q('#n-rail').children], i = cur && cur.closest('#n-rail') ? R.indexOf(cur) : R.findIndex(x => x.classList.contains('on'));
      sfx.move(); focusOn(R[(i + d + R.length) % R.length]);
    }
  }
  const _orbitAct = window.orbitAct;
  window.orbitAct = function (a) {
    if (a === 'exitask' || a === 'forceclose' || nowPlaying || covered()) return _orbitAct(a);
    lastInput = Date.now(); own(a); return true;
  };
  const _act = act;
  act = function (a) {   // the quick menu and the search lie over every other screen
    if (a === 'menu' && !Q.on && !nowPlaying && S.v === 'settings' && !covered('#settings')) return openQuickMenu();
    if ((Q.on || F.on) && !document.querySelector('#saver:not([hidden]), #guide:not([hidden])') && a !== 'exitask' && a !== 'forceclose') { lastInput = Date.now(); return own(a); }
    return _act(a);
  };
  // Called first by input.js for every key: true means it's been dealt with
  window.nxKey = e => {
    const k = e.key, plain = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (/^(Shift|Control|Alt|Meta)$/.test(k)) return false;
    padUse(false);
    const free = !nowPlaying && (Q.on || F.on || !covered());
    if (!Q.on && !F.on && !nowPlaying && S.v === 'settings' && !covered('#settings')) {
      if (k === 'Tab' && plain) { if (!e.repeat) openQuickMenu(); return true; }
      return !!(window.settingsKey && settingsKey(e));
    }
    if (F.on) {
      if (k === 'Backspace') { if (F.q) { F.q = e.ctrlKey ? '' : F.q.slice(0, -1); F.idx = 0; drawStart(); } else closeStart(); return true; }
      if (k.length === 1 && plain) { if (F.q.length < 40) { F.q += k; F.idx = 0; drawStart(); } return true; }
      if (k === 'Tab') { if (!e.repeat) openQuickMenu(); return true; }
      return false;
    }
    if (!free) return false;
    if (k === 'Tab' && plain) { if (!e.repeat) act('menu'); return true; }
    if (k === ' ' && !Q.on) { const g = cur && cur.dataset.g; if (!e.repeat) own(g ? 'quick' : 'ok'); return true; }
    if (!Q.on && k.length === 1 && plain && k !== ' ' && !(V[S.v].key && V[S.v].key(k))) { openStart(/[\/]/.test(k) ? '' : k); return true; }
    return false;
  };
  // The wheel goes sideways along the games; everywhere else it steps up and down
  window.nxSide = t => !!(t.closest && S.v === 'game' && !Q.on && !F.on && t.closest('#nx'));
  quickEl.addEventListener('wheel', e => { e.stopPropagation(); const s = e.target.closest('.n-sl'); if (s) { focusOn(s); level(s.dataset.f, e.deltaY < 0 ? 5 : -5); } }, { passive: true });

  function padUse(on) { if (S.pad === on) return; S.pad = on; hints(); if (Q.on) drawQuickMenu(); }
  const _padUsed = window.padUsed; window.padUsed = id => { _padUsed(id); padUse(true); };
  let mx = -1, my = -1, slide = null;
  const setBy = (s, e) => { const u = s.querySelector('u').getBoundingClientRect(); level(s.dataset.f, 0, (e.clientX - u.left) / u.width * 100); };
  addEventListener('mousemove', e => {
    if (e.screenX === mx && e.screenY === my) return; mx = e.screenX; my = e.screenY; padUse(false);
    if (slide) { if (e.buttons & 1) setBy(slide, e); else slide = null; return; }
    const t = e.target.closest && e.target.closest('#nx .n-f, #nx-over .n-f'); if (!t || t === cur || (t.closest('#nx') && (Q.on || F.on))) return;
    if (t.matches('.n-sq, .n-pl')) return;                          // these change what's next to them, so there a click chooses
    focusOn(t);
  });
  over.addEventListener('mousedown', e => { const s = e.button === 0 && e.target.closest('.n-sl'); if (s) { e.stopPropagation(); slide = s; focusOn(s); setBy(s, e); } });
  function clicked(e) {
    const h = e.target.closest('[data-h]'); if (h) return act(h.dataset.h);
    const t = e.target.closest('.n-f');
    if (!t) { if (e.target === startEl) closeStart(); else if (e.target === quickEl) closeQuick(); return; }
    if (t.matches('.n-sq, .n-pl') && !t.classList.contains('keep')) { sfx.move(); return focusOn(t); }   // first click chooses, second plays
    if (t.classList.contains('n-sl')) return;
    focusOn(t); run(t);
  }
  nx.addEventListener('click', clicked); over.addEventListener('click', clicked);
  // Right-click: a game's or app's options, and one step back anywhere else
  const ctx = e => {
    e.preventDefault(); e.stopPropagation(); if (nowPlaying) return;
    const t = !Q.on && !F.on && e.target.closest('.n-f[data-g]'), wg = !t && !Q.on && !F.on && e.target.closest('.n-wg') ? homeGame() : null, g = wg || (t && byId(t.dataset.g));
    if (g && !g.room) { if (t) focusOn(t); openGameOpts(g); } else act('back');
  };
  nx.addEventListener('contextmenu', ctx); over.addEventListener('contextmenu', ctx);

  // ---------- Live parts ----------
  function ticks() { for (const e of nx.querySelectorAll('[data-clock]')) { const t = clock(e.dataset.clock === '1'); if (e.textContent !== t) e.textContent = t; } }
  setInterval(() => { if (!document.hidden) ticks(); }, 5000);
  // The quick menu is complete the first time it opens: its pictures and the brightness are fetched beforehand
  if (localStorage.orbitBri) Q.bri = +localStorage.orbitBri;
  setTimeout(() => {
    if (Q.bri == null && !Q.on) readLevels();
    const box = document.createElement('div'); box.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden';
    box.innerHTML = ['speaker-high', 'sun', 'user', 'desktop', 'moon', 'power', 'x', 'arrow-left', 'game-controller'].map(ic).join(''); body.appendChild(box);
  }, 2500);
  async function readLive() { const r = await get('/api/lounge/live'); if (r && JSON.stringify(r) !== JSON.stringify(S.live)) { S.live = r; changed(); } }
  setInterval(() => { if (!document.hidden) { readLive(); drawTop(); } }, 45000); readLive();
  const readFree = async () => { const r = await get('/api/free-games'); if (r && r.games) { S.free = r.games; changed(); } };
  window.nxFree = readFree;                                          // Settings: the switch was changed
  setInterval(readFree, 6 * 3600e3); setTimeout(readFree, 1500);
  if (navigator.getBattery) navigator.getBattery().then(b => {
    const read = () => { S.bat = { level: Math.round(b.level * 100), charging: b.charging }; if (!resting) drawTop(); };
    b.addEventListener('levelchange', read); b.addEventListener('chargingchange', read); read();
  }).catch(() => {});

  // ---------- The layers underneath draw here now ----------
  renderHome = updateHome = update = renderShelf = renderTabs = renderFilters = layout = changed;
  renderHints = () => { if (gm.on !== S.gmWas) { S.gmWas = gm.on; changed(); } else if (S.v === 'game' && !document.hidden) hints(); };
  rebuild = changed;
  goHome = () => window.nxHome();
  homeItem = () => { const g = cur && cur.dataset.g && byId(cur.dataset.g); return g && !g.room ? { type: g.platform === 'media' ? 'app' : 'game', g } : null; };
  selectedGame = () => { const i = homeItem(); return i && i.type === 'game' ? i.g : null; };
  openAllApps = window.openAllApps = () => open('apps');
  const listMenu = openMenu; let forSaves = false;
  openMenu = () => { if (forSaves) return listMenu(); openQuickMenu(); };
  const _saves = showSaves;                                         // a game's save backups keep their own list
  showSaves = (g, at) => { if ($('#menu').hidden) { forSaves = true; openMenu(); forSaves = false; } return _saves(g, at); };
  const _showPlaying = showPlaying; showPlaying = r => { away(); _showPlaying(r); };
  const _hidePlaying = hidePlaying; hidePlaying = () => { _hidePlaying(); S.dirty = true; changed(); };
  // Settings closes by itself (Esc in it): that is one step back here too
  const setEl = document.querySelector('#settings');
  new MutationObserver(() => {
    if (setEl.hidden) { if (S.v === 'settings' && !S.closing) { S.v = 'home'; const to = S.hist.pop() || 'home'; S.v = to; draw(true); } }
    else if (S.v !== 'settings') { if (S.v === 'game') leaveGm(); S.hist.push(S.v); S.v = 'settings'; draw(true); }
  }).observe(setEl, { attributes: true, attributeFilter: ['hidden'] });
  if (gm.on && !nowPlaying) { S.v = 'game'; S.hist = ['home']; }
  window.nxView = (name, v) => { V[name] = v; };
  window.nxTools = { S, f, ic, get, post, changed, draw, focusOn, page, open, show, put, was, esc, away, keyBtn };
  V.learn = V.learn || Object.assign(() => '', {});
  changed();
})();
