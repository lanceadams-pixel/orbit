// ---------- Music ----------
// One room: the walls take the colour of the song's cover, the cover stands on the control bar, and the bar (play, skip,
// time, volume) stays put on every page. Four places at the top (Playing, For you, Charts, Your music) and a search box.
// YouTube Music plays in Pear Desktop, hidden (lib/music.js); Apple Music and Spotify in their own hidden windows
// (lib/music-edge.js). Leaving the room keeps the music playing.
// Mouse: click plays, the small button on a row adds to the queue or shuffles, wheel over the bar is volume.
// Keyboard: arrows move, Enter chooses, Esc one step back, Space play/pause, typing searches, Ctrl+Enter adds to the queue,
// Ctrl+left/right previous/next song, Tab next page.
// Controller: D-pad moves, cross chooses, circle one step back, square queue/shuffle, triangle search, L1/R1 page, L2/R2 song, R3 video.
(() => {
  const TABS = [['np', 'Playing'], ['home', 'For you'], ['top', 'Charts'], ['lists', 'Your music']];
  const PAGES = TABS.map(x => x[0]), VIEWS = [...PAGES, 'search', 'artist'];
  const KB = 'QWERTYUIOPASDFGHJKL⌫ZXCVBNM␣.✓'.split('');
  const post = (u, b) => J(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
  const fmt = s => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const big = u => String(u || '').replace(/=w\d+-h\d+[^&?#]*/, '=w800-h800-l90-rj').replace(/\/(\d+)x(\d+)bb\./, '/800x800bb.');
  const cssUrl = u => u ? `url('${String(u).replace(/'/g, '%27')}')` : '';
  const bg = u => u ? `style="background-image:${cssUrl(u)}"` : '';

  const R = { on: false, view: 'home', back: '', sBack: 'home', side: 'lyrics', now: null, nowAt: 0, key: '', lyr: null, st: null, src: null, miss: 0,
    lib: null, libLoading: false, chart: null, chartLoading: false, fy: null, fyLoading: false,
    art: null, artKey: '', aStats: null, q: '', done: '', res: [], searching: false, corrected: '', kbOpen: false,
    focus: {}, noteUntil: 0, pollT: null, up: [], mm: false };
  window.mroomOn = false;
  const ITEMS = {};
  const reg = (v, it) => { const b = ITEMS[v] || (ITEMS[v] = []); b.push(it); return `it:${v}:${b.length - 1}`; };
  const itemOf = d => { const [, v, i] = String(d || '').split(':'); return (ITEMS[v] || [])[+i]; };
  const pad = () => !document.body.classList.contains('kbm');   // a controller is being used
  const ic = n => '<i class="mi" style="--i:url(icons/' + n + '.svg)"></i>';

  const el = document.createElement('div'); el.id = 'mroom'; el.hidden = true; el.className = 'mx';
  el.innerHTML = `<header class="mx-top"><button class="mx-home f" tabindex="-1" data-f="top:leave" data-do="leave" title="Back to Orbit (the music keeps playing)">${ic('house')}</button><nav class="mx-tabs"></nav>
      <button class="mx-find f" tabindex="-1" data-f="top:find" data-do="find">${ic('magnifying-glass')}<span class="mx-q"></span><b class="mx-caret"></b></button></header>
    <main>
      <section class="mx-v mx-np" data-v="np"><div class="np-cover"></div>
        <div class="np-side"><h1 class="np-title"></h1><button class="np-artist f" tabindex="-1" data-f="np:artist" data-do="artist"></button>
          <div class="np-ly"><div class="np-in"></div></div><div class="np-msg"></div><div class="np-queue"></div>
          <div class="np-tools"></div></div></section>
      ${VIEWS.slice(1).map(k => `<section class="mx-v" data-v="${k}"></section>`).join('')}
    </main>
    <footer class="mx-bar"><div class="mx-seek f" data-f="bar:seek" title="Click to jump in the song"><i></i></div>
      <button class="mx-song f" tabindex="-1" data-f="bar:song" data-do="np"><span class="sa"></span><span class="st"><b></b><small></small></span></button>
      <div class="mx-keys"><button class="mx-k f" tabindex="-1" data-f="bar:prev" data-do="prev" title="Previous song">${ic('skip-back')}</button><button class="mx-k big f" tabindex="-1" data-f="bar:play" data-do="toggle" title="Play or pause (Space)">${ic('play')}</button><button class="mx-k f" tabindex="-1" data-f="bar:next" data-do="next" title="Next song">${ic('skip-forward')}</button></div>
      <div class="mx-time"></div><div class="mx-vol f" data-f="bar:vol" title="Volume">${ic('speaker-high')}<u><i></i></u></div>
      <div class="mx-hints"></div></footer>
    <div class="mx-note" hidden></div>`;
  document.body.appendChild(el);
  const $m = s => el.querySelector(s), $$m = s => el.querySelectorAll(s);
  const page = v => $m('.mx-v[data-v="' + v + '"]');

  // ---------- Which service ----------
  const prefs = () => (R.st && R.st.prefs) || {};
  const NAME = { apple: 'Apple Music', yt: 'YouTube Music', spotify: 'Spotify' };
  const def = () => prefs().default === 'ytmusic' ? 'yt' : prefs().default === 'spotify' ? 'spotify' : 'apple';
  const src = () => R.src || (def() === 'yt' || !prefs()[def()] ? 'yt' : def());
  async function switchSource(s) {
    R.src = s; R.res = []; R.done = ''; R.corrected = ''; R.art = null; R.artKey = '';
    paintSide(); note('Music now comes from ' + NAME[s], 2500);
    if (R.view === 'search' && R.q.trim().length >= 2) doSearch();
    if (R.view === 'lists') paintLists();
    const r = await post('/api/music/source', { source: s });
    if (s !== 'yt' && r && r.ok && !r.signedIn && R.src === s) doAct(s);   // only then does its sign-in window open
  }

  // ---------- Opening and leaving ----------
  async function openRoom(view, source) {
    if (view === 'liked') view = 'lists';
    if (R.on) { if (view) setView(view); if (source) switchSource(source); return; }
    R.src = source || null; R.now = null; R.key = ''; R.miss = 0; R.volAt = 0;
    R.on = true; window.mroomOn = true; el.hidden = false; document.body.classList.add('mroom-on');
    R.view = view || 'home'; R.back = ''; R.sBack = 'home';
    render(); poll(); clearInterval(R.pollT); R.pollT = setInterval(poll, 1000);
    tick();
    note('Starting the music player…', 60000);
    const c = await post('/api/music/open');
    if (!c || !c.ok) { note(c && c.state === 'signin' ? 'Finish signing in, then close that window.' : `The music player didn't start${c && c.error ? ': ' + c.error : ''}.`, 9000); return; }
    R.st = Object.assign(R.st || {}, { check: c });
    if (!c.signedIn && src() === 'yt') note('Not signed in to YouTube Music, so ads may play and your mixes are missing. Sign in from Your music.', 9000);
    else note('', 0);
    R.lib = null; R.chart = null; R.fy = null;     // fresh mixes, playlists and charts each visit
    render(); poll();
    if (source) switchSource(source);
  }
  function closeRoom() {
    R.on = false; window.mroomOn = false; el.hidden = true; document.body.classList.remove('mroom-on'); R.mm = false; el.classList.remove('ambient');
    clearInterval(R.pollT); R.pollT = null; lastInput = Date.now(); pill();
  }
  window.openMusicRoom = (v, s) => openRoom(typeof v === 'number' ? ['home', 'np', 'search', 'top', 'artist'][v] : v, s);
  window.musicMode = (...a) => musicMode(...a);

  function note(t, ms) { R.noteUntil = t ? Date.now() + ms : 0; const n = $m('.mx-note'); n.textContent = t; n.hidden = !t; }

  // ---------- Status from the engine ----------
  async function poll() {
    const s = await J('/api/music'); if (!s) return;
    const before = src() + def(); R.st = s; const n = s.now;
    if (before !== src() + def()) { paintSide(); if (R.view === 'lists') paintLists(); }
    if (s.progress) note(s.progress, 3000);
    if (n) { R.now = n; R.nowAt = performance.now(); R.miss = 0; }
    else if (s.stopped || s.state !== 'ready' || ++R.miss >= 3) R.now = null;   // a short gap between songs is not "nothing"
    const key = !R.now ? '' : n && !n.ad ? `${n.title}|${n.artist}` : R.key;
    if (key !== R.key) { R.key = key; onTrack(); }
    if (R.noteUntil && Date.now() > R.noteUntil) note('', 0);
    paint();
  }
  const pos = () => !R.now ? 0 : Math.min(R.now.duration || 1e9, R.now.position + (R.now.playing && !R.now.ad ? (performance.now() - R.nowAt) / 1000 : 0));

  async function onTrack() {
    const n = R.now; R.lyr = null; R.up = []; paintNp(); if (R.view === 'np' && !curEl()) restoreFocus();
    if (!n || n.ad) return;
    const k = R.key;
    const [l, u] = await Promise.all([
      J(`/api/music/lyrics?${new URLSearchParams({ title: n.title, artist: n.artist, album: n.album || '', duration: Math.round(n.duration || 0) })}`),
      post('/api/music/upnext')]);
    if (k !== R.key) return;
    R.lyr = l || { found: false }; R.up = (u && u.items) || []; paintNp();
  }

  // ---------- Loading ----------
  async function loadLib() {
    if (R.libLoading) return; R.libLoading = true; if (R.view === 'lists') paintLists();
    R.lib = await post('/api/music/library') || { yt: [], apple: [] };
    R.libLoading = false; if (R.view === 'lists') paintLists(); if (R.view === 'home') paintHome();
  }
  async function loadTop(country) {
    if (R.chartLoading) { if (country) R.chartNext = country; return; }   // picked while one is loading: that one comes next
    R.chartLoading = true; if (R.view === 'top') paintTop();
    R.chart = await post('/api/music/top', { country }) || { yt: [], apple: [] };
    if (R.chartNext && R.chartNext !== country) { const c = R.chartNext; R.chartNext = null; R.chartLoading = false; R.chart = null; return loadTop(c); }
    R.chartNext = null;
    R.chartLoading = false; if (R.view === 'top') paintTop(); if (R.view === 'home') paintHome();
  }
  async function loadFy() {
    if (R.fyLoading) return; R.fyLoading = true; if (R.view === 'home') paintHome();
    R.fy = await post('/api/music/foryou') || { shelves: [] };
    R.fyLoading = false; if (R.view === 'home') paintHome(); if (R.view === 'lists') paintLists();
  }
  async function loadArtist(name) {
    const a = name || (R.now && R.now.artist) || ''; if (!a) return paintArtist();
    if (R.artKey === a && R.art) return paintArtist();
    R.artKey = a; R.art = { loading: true, name: a }; R.aStats = null; paintArtist();
    const [d, s] = await Promise.all([J(`/api/music/artist?name=${encodeURIComponent(a)}&source=${src()}`), post('/api/music/artiststats', { name: a })]);
    if (R.artKey !== a) return;
    R.art = d || { found: false, name: a }; R.aStats = s; paintArtist();
  }

  // ---------- Drawing: frame ----------
  function render() {
    el.dataset.view = R.view;
    $$m('.mx-v').forEach(v => v.classList.toggle('show', v.dataset.v === R.view));
    paintSide(); paintNp();
    if (R.view === 'home') { if (!R.fy) loadFy(); if (!R.chart) loadTop(); paintHome(); }
    if (R.view === 'top') { if (!R.chart) loadTop(); paintTop(); }
    if (R.view === 'search') paintSearch();
    if (R.view === 'lists') { if (!R.lib) loadLib(); if (!R.fy) loadFy(); paintLists(); }
    if (R.view === 'artist') loadArtist(R.artKey || '');
    paint(); restoreFocus();
  }
  // The places at the top and the search box
  function paintSide() {
    const f = (curEl() || {}).dataset;
    $m('.mx-tabs').innerHTML = TABS.map(([k, t]) => `<button class="mx-tab f ${k === R.view ? 'on' : ''}" tabindex="-1" data-f="top:${k}" data-do="view:${k}">${t}</button>`).join('');
    const typing = R.view === 'search' && R.q;
    $m('.mx-find').classList.toggle('on', R.view === 'search'); $m('.mx-q').textContent = typing ? R.q : pad() ? 'Search' : 'Type to search';
    $m('.mx-q').classList.toggle('typed', !!typing);
    if (f && /^top:/.test(f.f)) { const e = $m('.mx-top .f[data-f="' + f.f + '"]'); if (e) e.classList.add('focus'); }
  }
  const srcHtml = v => ['yt', 'apple', 'spotify'].map(k => `<button class="mx-src f ${k === src() ? 'on' : ''}" tabindex="-1" data-f="${v}:src:${k}" data-do="src:${k}"><img src="logos/media-${({ yt: 'youtube-music', apple: 'apple-music', spotify: 'spotify' })[k]}.svg" alt="">${NAME[k]}</button>`).join('')
    + (src() !== def() ? `<button class="mx-src f" tabindex="-1" data-f="${v}:src:default" data-do="default">${ic('star')}Always use ${NAME[src()]}</button>` : '');

  // Song, time and buttons (every second, and smoothly while it plays)
  function paint() {
    const n = R.now, p = pos(), real = n && !n.ad;
    const title = n ? (n.ad ? 'Ad' : n.title) : (R.st && (R.st.state === 'starting' || R.st.state === 'installing') ? 'Starting…' : 'Nothing playing');
    const artist = n ? (n.ad ? 'The song starts after it' : n.artist) : 'Pick something, or press play';
    const set = (e, t) => { if (e.textContent !== t) e.textContent = t; };
    const next = R.view === 'np' && R.up[0];       // on Playing the cover is already big, so the bar shows what comes next
    set($m('.np-title'), title); set($m('.np-artist'), artist || '');
    set($m('.st b'), next ? next.title : title); set($m('.st small'), next ? 'Up next' : artist || '');
    $m('.mx-song').classList.toggle('idle', R.view === 'np' && !next);
    const art = real && n.art ? cssUrl(big(n.art)) : '', small = next ? cssUrl(next.art) : art;
    for (const [e, u] of [[$m('.np-cover'), art], [$m('.sa'), small]]) if (e.dataset.u !== u) { e.dataset.u = u; e.style.backgroundImage = u; e.classList.toggle('none', !u); }
    coverColours(real && n.art ? big(n.art) : '');
    const pct = n && n.duration ? Math.min(100, p / n.duration * 100) : 0;
    $m('.mx-seek i').style.width = pct + '%';
    set($m('.mx-time'), n && n.duration ? fmt(p) + ' / ' + fmt(n.duration) : '');
    const on = !!(real && n.playing), vol = !n ? null : Date.now() - (R.volAt || 0) < 2500 ? R.volT : n.volume;
    $m('.mx-vol u i').style.width = (vol == null ? 50 : vol) + '%';
    if (el.classList.contains('playing') !== on || !el.dataset.pi) { el.dataset.pi = 1; el.classList.toggle('playing', on); $m('[data-f="bar:play"]').innerHTML = ic(on ? 'pause' : 'play'); }
    if (R.lyr && R.lyr.synced) syncLyrics(); else if (R.lyr && R.lyr.found) scrollPlain(pct);
  }

  // ---------- Playing: the cover, the words, what's next ----------
  function paintNp() {
    const l = R.lyr, n = R.now, inn = $m('.np-in'), words = n && !n.ad && l && l.found && !l.instrumental;
    const queue = R.side === 'queue' || (n && l && !words && R.up.length > 0);
    el.dataset.side = queue ? 'queue' : words ? (l.synced ? 'lines' : 'plain') : 'none';
    if (inn.dataset.k !== (words ? R.key : '')) {
      inn.dataset.k = words ? R.key : ''; inn.style.transform = ''; R.lineAt = -2;
      inn.innerHTML = !words ? '' : l.synced ? l.lines.map((x, i) => `<p data-t="${x.t}" data-i="${i}"><span>${esc(x.l || '♪')}</span></p>`).join('') : `<div>${esc(l.plain).replace(/\n/g, '<br>')}</div>`;
    }
    $m('.np-msg').textContent = !n ? 'Press play and Orbit picks something you like.' : n.ad ? '' : !l ? 'Finding the words…' : l.instrumental ? 'Instrumental, no words in this one' : words ? '' : 'No lyrics found for this song';
    ITEMS.np = [];
    const f = (curEl() || {}).dataset, keep = f && /^np:/.test(f.f) && f.f;
    $m('.np-queue').innerHTML = R.up.length ? R.up.map((u, i) => rowHtml('np', 'np:q' + i, u)).join('') : '<p class="mx-empty">' + (R.st && R.st.active && R.st.active !== 'yt' ? NAME[R.st.active] + ' keeps its own queue.' : 'Nothing in the queue yet.') + '</p>';
    const T = (k, icon, t, on) => `<button class="mx-chip f ${on ? 'on' : ''}" tabindex="-1" data-f="np:${k}" data-do="${k}">${ic(icon)}${t}</button>`;
    $m('.np-tools').innerHTML = !n ? T('mymix', 'sparkle', 'Play something I like', true) : T('lyrics', 'microphone-stage', 'Lyrics', !queue) + T('queue', 'queue', 'Up next', queue) + T('video', 'monitor-play', 'Video') + T('stop', 'stop', 'Stop music');
    if (keep) { const e = $m('.mx-np .f[data-f="' + keep + '"]'); if (e) e.classList.add('focus'); }
    if (R.view === 'np' && !curEl()) restoreFocus();
  }
  function syncLyrics() {
    const L = R.lyr.lines || [], p = pos() + 0.25, inn = $m('.np-in'); let i = -1;
    for (let k = 0; k < L.length && L[k].t <= p; k++) i = k;
    const at = inn.children[Math.max(0, i)]; if (!at) return;
    if (i !== R.lineAt) {
      R.lineAt = i;
      [...inn.children].forEach((e, k) => { e.classList.toggle('now', k === i); e.classList.toggle('near', Math.abs(k - i) === 1); });
      inn.style.transform = `translateY(${Math.round($m('.np-ly').clientHeight * 0.4 - at.offsetTop - at.offsetHeight / 2)}px)`;
    }
    // the line fills as it's sung, from when it starts to when the next one does
    if (i >= 0) { const t0 = L[i].t, t1 = L[i + 1] ? L[i + 1].t : t0 + 4; at.style.setProperty('--p', Math.max(0, Math.min(1, (p - t0) / Math.max(0.5, Math.min(t1 - t0, 8)))) * 100 + '%'); }
  }
  function scrollPlain(pct) {
    const inn = $m('.np-in'), room = inn.offsetHeight - $m('.np-ly').clientHeight;
    inn.style.transform = room > 0 ? `translateY(${-Math.round(room * pct / 100)}px)` : '';
  }
  addEventListener('resize', () => { R.lineAt = -2; });

  // ---------- The room takes the cover's colour ----------
  let colourFor = null;
  function coverColours(url) {
    if (url === colourFor) return; colourFor = url;
    const set = (h, s) => { const C = (l, k = 1) => `hsl(${h} ${Math.round(s * k * 100)}% ${l}%)`;
      for (const [k, v] of [['--room', C(28)], ['--deep', C(17)], ['--lift', C(39, .85)], ['--tint', C(80, 1.1)]]) el.style.setProperty(k, v); };
    if (!url) return set(281, .22);
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (url !== colourFor) return;
      try {
        const c = document.createElement('canvas'); c.width = c.height = 32;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, 32, 32);
        const d = g.getImageData(0, 0, 32, 32).data, bins = Array.from({ length: 24 }, () => ({ w: 0, s: 0, x: 0, y: 0 })); let all = 0;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255, hi = Math.max(r, gg, b), lo = Math.min(r, gg, b), df = hi - lo; if (df < .06) continue;
          const h = 60 * (hi === r ? ((gg - b) / df + 6) % 6 : hi === gg ? (b - r) / df + 2 : (r - gg) / df + 4), x = i / 4 % 32, y = i / 128 | 0, w = df * hi * (x < 3 || y < 3 || x > 28 || y > 28 ? 5 : 1), q = bins[Math.floor(h / 15) % 24];
          q.w += w; q.s += df / hi * w; q.x += Math.cos(h * Math.PI / 180) * w; q.y += Math.sin(h * Math.PI / 180) * w; all += w;
        }
        const top = bins.reduce((a, b) => b.w > a.w ? b : a);
        if (all / 2400 < .035) return set(281, .07);                      // a black-and-white cover: a quiet grey room
        set(Math.round((Math.atan2(top.y, top.x) * 180 / Math.PI + 360) % 360), Math.max(.24, Math.min(.62, top.s / top.w * .95)));
      } catch { set(281, .22); }
    };
    img.onerror = () => { if (url === colourFor) set(281, .22); };
    img.src = url;
  }

  // ---------- Pieces: a cover, a song row, a shelf ----------
  const isSong = r => !!(r.videoId || r.lookup || (r.source !== 'yt' && r.kind === 'song')) && r.kind !== 'playlist' && r.kind !== 'mix';
  const extra = p => p.action || p.kind === 'artist' || p.kind === 'album' ? '' : `<span class="mx-x" data-q title="${isSong(p) ? 'Add to the queue (Ctrl+Enter)' : 'Shuffle (Ctrl+Enter)'}">${ic(isSong(p) ? 'plus' : 'shuffle')}</span>`;
  const cardHtml = (v, f, p) => `<div class="mx-card f" data-f="${f}" data-do="${p.action ? 'act:' + p.action : reg(v, p)}"><div class="mx-art ${p.kind === 'artist' ? 'round' : ''}" ${bg(p.art)}>${p.art ? '' : ic(p.action ? 'user' : 'music-notes')}${extra(p)}</div><b>${esc(p.title)}</b><small>${esc(p.sub || '')}</small></div>`;
  const rowHtml = (v, f, p, n) => `<div class="mx-li f" data-f="${f}" data-do="${reg(v, p)}">${n ? '<em>' + n + '</em>' : ''}<div class="mx-art" ${bg(p.art)}>${p.art ? '' : ic('music-notes')}</div><div class="tx"><b>${esc(p.title)}</b><small>${esc(p.sub || '')}</small></div>${extra(p)}</div>`;
  const shelf = (v, name, list, tag) => list.length ? `<div class="mx-shelf"><h2>${esc(name)}</h2>${list.length > 7 ? '<button class="mx-arr" tabindex="-1" data-roll="-1" title="Back">' + ic('caret-left') + '</button><button class="mx-arr" tabindex="-1" data-roll="1" title="More">' + ic('caret-right') + '</button>' : ''}<div class="mx-row">${list.map((p, i) => cardHtml(v, v + ':' + tag + ':' + i, p)).join('')}</div></div>` : '';
  const btn = (f, d, icon, t, main) => `<button class="mx-btn f ${main ? 'main' : ''}" tabindex="-1" data-f="${f}" data-do="${d}">${ic(icon)}${t}</button>`;

  // ---------- For you ----------
  const recentKey = () => 'mrRecent:' + ((typeof currentPerson === 'function' && (currentPerson() || {}).id) || '');
  const recent = () => { try { return JSON.parse(localStorage[recentKey()] || '[]'); } catch { return []; } };
  function remember(r) {
    if (!r || r.action || r.kind === 'artist' || !(r.videoId || r.playlistId || r.id || r.lookup)) return;
    const same = x => x.title === r.title && x.source === r.source, { shuffle, top, via, ...keep } = r;
    try { localStorage[recentKey()] = JSON.stringify([keep, ...recent().filter(x => !same(x))].slice(0, 12)); } catch {}
  }
  const chartName = () => { const C = R.chart || {}; return ({ us: 'US', gb: 'UK', zz: 'Global', th: 'Thailand' })[C.country || prefs().charts || 'us'] || 'US'; };
  // The one big button on For you: your own mix, else a playlist made for you, else the charts
  function myMix() {
    const all = ((R.fy && R.fy.shelves) || []).flatMap(s => s.items.map(x => ({ ...x, shelf: s.title })));
    const m = all.find(x => x.kind === 'mix' || (x.kind === 'playlist' && (/mix/i.test(x.title) || /mix/i.test(x.shelf)))) || all.find(x => x.kind === 'playlist');
    if (m) return m;
    const c = chartList()[0];
    return { action: 'chartshuffle', title: 'Top songs, shuffled', sub: R.fyLoading ? 'Looking for your own mixes…' : 'Sign in to YouTube Music for mixes made for you', art: c && c.art };
  }
  function paintHome() {
    const v = 'home', box = page(v), at = box.scrollTop; ITEMS[v] = [];
    const m = myMix(), rec = recent(), quick = (rec.length ? rec : chartList()).slice(0, 6), S = (R.fy && R.fy.shelves) || [], because = R.fy && R.fy.because;
    box.innerHTML = `<div class="mx-first"><div class="mx-hero f" data-f="home:mix" data-do="${m.action ? 'act:' + m.action : reg(v, m)}"><div class="mx-art" ${bg(big(m.art))}>${m.art ? '' : ic('sparkle')}</div>
        <div class="tx"><h1>${esc(m.title)}</h1><p>${esc(m.sub || '')}</p><span class="mx-btn main">${ic('play')}Play</span></div></div>
      <div class="mx-quick"><h2>${rec.length ? 'Play again' : 'Top songs right now'}</h2><div class="gd">${quick.length ? quick.map((p, i) => rowHtml(v, 'home:r' + i, p)).join('') : '<p class="mx-empty">Loading…</p>'}</div></div></div>
      ${S.slice(0, 6).map((s, i) => shelf(v, s.title || 'More for you', s.items.slice(0, 14), 's' + i)).join('')}
      ${because ? shelf(v, 'Because you play ' + because.artist, because.items, 'b') : ''}
      ${R.fyLoading && !R.fy ? '<p class="mx-empty">Loading your music…</p>' : ''}`;
    box.scrollTop = at; if (R.view === v) restoreFocus();
  }

  // ---------- Charts: the whole list, one click a song ----------
  const PLACES = { us: 'United States', gb: 'UK', zz: 'Global', th: 'Thailand' };
  const chartList = () => { const C = R.chart || {}; return (C.yt && C.yt.length ? C.yt : C.apple) || []; };
  function paintTop() {
    const v = 'top', box = page(v), at = box.scrollTop, L = chartList(), cc = (R.chart || {}).country || prefs().charts || 'us'; ITEMS[v] = [];
    box.innerHTML = `<div class="mx-head"><h1>Top songs</h1>${btn('top:play', 'chartplay', 'play', 'Play', true)}${btn('top:shuffle', 'chartshuffle', 'shuffle', 'Shuffle')}<span class="sp"></span>
        ${Object.entries(PLACES).map(([k, t]) => `<button class="mx-chip f ${k === cc ? 'on' : ''}" tabindex="-1" data-f="top:c:${k}" data-do="country:${k}">${t}</button>`).join('')}</div>
      ${L.length ? '<div class="mx-three">' + L.map((s, i) => rowHtml(v, 'top:s' + i, s, i + 1)).join('') + '</div>' : '<p class="mx-empty">' + (R.chartLoading ? 'Loading the charts…' : 'The charts didn’t load. Pick a country to try again.') + '</p>'}`;
    box.scrollTop = at; if (R.view === v) restoreFocus();
  }
  async function setCountry(cc) {
    const p = await post('/api/music/pref', { k: 'charts', v: cc });
    if (p && R.st) R.st.prefs = p;
    R.chart = null; R.fy = null; note('Charts from ' + ({ us: 'the United States', gb: 'the UK', zz: 'around the world', th: 'Thailand' })[cc], 2500);
    loadTop(cc);
  }
  function chartPlay(shuffle) {
    const L = chartList(), C = R.chart || {};
    if (!L.length) { loadTop(); return note('Loading the charts…', 3000); }
    const s = L[0], pid = (C.yt && C.yt[0] && C.yt[0].playlistId) || '';
    if (shuffle && pid) return go({ source: 'yt', kind: 'playlist', playlistId: pid, title: `Top 50 · ${chartName()}`, shuffle: true });
    go(shuffle ? L[Math.floor(Math.random() * L.length)] : s);
  }

  // ---------- Search ----------
  function paintSearch() {
    const v = 'search', box = page(v); ITEMS[v] = []; paintSide();
    const r = R.res, top = r.find(x => x.top), songs = r.filter(x => x.kind === 'song' && !x.top).slice(0, 6);
    const albums = r.filter(x => x.kind === 'album' && !x.top), more = r.filter(x => !x.top && !songs.includes(x) && x.kind !== 'album' && x.kind !== 'song');
    let res = '';
    if (R.searching) res = `<p class="mx-empty big">Searching ${NAME[src()]}…</p>`;
    else if (!r.length) res = `<p class="mx-empty big">${R.q && R.done === R.q ? 'Nothing found for “' + esc(R.q) + '”. Try fewer words.' : R.q ? '' : 'Song, artist or album'}</p>`;
    else {
      const kind = top && ({ song: 'Song', video: 'Video', artist: 'Artist', album: 'Album', playlist: 'Playlist' })[top.kind];
      res = (R.corrected ? '<p class="mx-empty">Showing results for “' + esc(R.corrected) + '”</p>' : '') + '<div class="mx-first">'
        + (top ? `<div class="mx-hero f" data-f="search:top" data-do="${reg(v, top)}"><div class="mx-art ${top.kind === 'artist' ? 'round' : ''}" ${bg(big(top.art))}></div><div class="tx"><h1>${esc(top.title)}</h1><p>${esc([kind, top.sub].filter(Boolean).join(', '))}</p><span class="mx-btn main">${ic(top.kind === 'artist' ? 'user' : 'play')}${top.kind === 'artist' ? 'Open artist' : 'Play'}</span></div></div>` : '')
        + (songs.length ? '<div class="mx-quick"><h2>Songs</h2><div class="gd">' + songs.map((s, i) => rowHtml(v, 'search:s' + i, s)).join('') + '</div></div>' : '') + '</div>'
        + shelf(v, 'Albums', albums, 'al') + shelf(v, 'Artists, videos and playlists', more, 'mo');
    }
    box.innerHTML = `<div class="mx-head src"><span>Search in</span>${srcHtml(v)}</div>
      <div class="mx-kb ${R.kbOpen ? '' : 'closed'}">${KB.map((k, i) => `<span class="f" data-f="kb:${i}" data-do="key:${i}">${k}</span>`).join('')}</div>${res}`;
    if (R.view === v) restoreFocus();
  }
  async function doSearch() {
    if (!R.q.trim()) return;
    clearTimeout(typeT); R.searching = true; R.done = R.q; R.res = []; R.corrected = ''; paintSearch();
    const from = src(), q = R.q, r = await post('/api/music/search', { q, source: from });
    if (from !== src() || q !== R.q) {   // switched service or kept typing: this answer is old
      if (R.q.trim().length < 2) { R.searching = false; if (R.view === 'search') paintSearch(); }
      return;
    }
    R.searching = false;
    if (!r || r.error || !r.songs) { R.res = []; paintSearch(); note(r && r.error || 'Search did not work right now.', 5000); return; }
    R.corrected = r.corrected && r.corrected.toLowerCase() !== R.q.trim().toLowerCase() ? r.corrected : '';
    const top = r.top && (r.top.videoId || r.top.playlistId || r.top.browseId) ? [{ ...r.top, top: true }] : [];
    R.res = [...top, ...r.songs.slice(0, 6), ...r.albums.slice(0, 8), ...r.artists.slice(0, 3), ...r.videos.slice(0, 4), ...r.playlists.slice(0, 3)];
    if (!R.kbOpen) R.focus.search = top.length ? 'search:top' : 'search:s0';
    paintSearch();
  }
  let typeT = null;
  function openSearch() { if (R.view !== 'search') { R.sBack = R.view === 'artist' ? R.artBack || 'home' : R.view; } R.kbOpen = pad(); if (R.kbOpen) R.focus.search = 'kb:0'; setView('search'); }
  function typed() {
    if (R.view !== 'search') { R.sBack = R.view === 'artist' ? R.artBack || 'home' : R.view; R.view = 'search'; R.kbOpen = false; R.res = []; R.done = ''; render(); } else paintSearch();
    clearTimeout(typeT); typeT = setTimeout(() => { if (R.q.trim().length >= 2) doSearch(); }, 600);
  }
  function key(k) {
    if (k === '⌫') R.q = R.q.slice(0, -1);
    else if (k === '␣') R.q += ' ';
    else if (k === '✓') { R.kbOpen = false; R.focus.search = 'search:top'; doSearch(); return; }
    else R.q += k.toLowerCase();
    typed();
  }

  // ---------- Your music: liked, playlists, most played, and where the music comes from ----------
  const mix = (a, b) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter(Boolean);
  function myPlaylists() {
    const L = R.lib || {}, st = R.st || {}, signed = L.signedIn || (st.check && st.check.signedIn), appleOn = L.appleOn || (st.prefs && st.prefs.apple);
    const apple = (appleOn && L.apple) || [], sp = L.spotify || [];
    const lists = { apple, yt: L.yt || [], spotify: sp }, order = [src(), ...['apple', 'yt', 'spotify'].filter(k => k !== src())];
    const list = order.map(k => lists[k]).reduce(mix);
    if (!R.libLoading && src() === 'spotify' && !sp.length) list.push({ action: 'spotify', source: 'spotify', title: L.spotifySignedIn === false ? 'Sign in to Spotify' : 'Add Spotify', sub: 'Sign in once' });
    if (!R.libLoading && !signed) list.push({ action: 'signin', source: 'yt', title: 'Sign in to YouTube Music', sub: 'Your playlists and mixes', icon: '▶' });
    if (!R.libLoading && !appleOn) list.push({ action: 'apple', source: 'apple', title: 'Add Apple Music', sub: 'Sign in once to see your library', icon: '♫' });
    else if (!R.libLoading && !(L.apple || []).length) list.push({ action: 'apple', source: 'apple', title: L.appleSignedIn === false ? 'Sign in to Apple Music' : 'No Apple playlists found', sub: L.appleError || 'Sign in again', icon: '♫' });
    return list;
  }
  function paintLists() {
    const v = 'lists', box = page(v), at = box.scrollTop, pl = myPlaylists(); ITEMS[v] = [];
    const mine = ((R.fy && R.fy.mySongs) || []).map(s => ({ source: 'chart', kind: 'song', title: s.title, sub: `${s.artist || ''}${s.n ? `, played ${s.n} time${s.n === 1 ? '' : 's'}` : ''}`, lookup: `${s.title} ${s.artist || ''}` }));
    box.innerHTML = `<div class="mx-head src"><span>Music comes from</span>${srcHtml(v)}</div>
      <div class="mx-liked">${ic('heart')}<div><h1>Liked songs</h1><p>${src() === 'yt' ? 'Everything you liked on YouTube Music' : 'Your ' + NAME[src()] + ' library'}</p></div>${btn('lists:play', 'act:liked', 'play', 'Play', true)}${btn('lists:shuffle', 'act:likedshuffle', 'shuffle', 'Shuffle')}</div>
      <h2>Playlists</h2>${pl.length ? '<div class="mx-grid">' + pl.map((p, i) => cardHtml(v, 'lists:p:' + i, p)).join('') + '</div>' : '<p class="mx-empty">' + (R.libLoading ? 'Loading your playlists…' : 'No playlists yet.') + '</p>'}
      <h2>Songs you play most</h2>${mine.length ? '<div class="mx-three">' + mine.map((s, i) => rowHtml(v, 'lists:s' + i, s)).join('') + '</div>' : '<p class="mx-empty">' + (R.fyLoading ? 'Loading…' : 'Songs you listen to for 30 seconds or more show up here.') + '</p>'}`;
    box.scrollTop = at; if (R.view === v) restoreFocus();
  }

  // ---------- Artist ----------
  function paintArtist() {
    const v = 'artist', box = page(v); ITEMS[v] = [];
    const a = R.art || {}, s = R.aStats || {}, low = x => String(x || '').toLowerCase();
    const name = a.title ? a.title.replace(/\s*\((band|singer|musician|rapper|group|duo)\)$/i, '') : a.name || (R.now && R.now.artist) || 'Artist';
    const photo = a.photo || a.image || '', songs = a.songs || [], albums = a.albums || [];
    const favs = (s.songs || []).map(f => { const m = songs.find(x => low(x.title) === low(f.title)), n = `You played it ${f.n} time${f.n === 1 ? '' : 's'}`; return m ? { ...m, sub: n } : { source: 'chart', kind: 'song', title: f.title, sub: n, lookup: `${f.title} ${name}` }; });
    const list = [...favs, ...songs.filter(x => !favs.some(f => low(f.title) === low(x.title)))].slice(0, 6);
    const about = s.plays ? `You played this artist ${s.plays} time${s.plays === 1 ? '' : 's'}${s.rank ? ', number ' + s.rank + ' in your list' : ''}.` : a.description || (a.bio ? String(a.bio).split('. ')[0] + '.' : '');
    box.innerHTML = a.loading ? `<p class="mx-empty big">Looking up ${esc(name)}…</p>` : `<div class="mx-who"><div class="mx-art round" ${bg(big(photo))}>${photo ? '' : ic('user')}</div><div><h1>${esc(name)}</h1><p>${esc(about)}</p>
        <div class="b">${btn('artist:play', 'a:play', 'play', 'Play', true)}${btn('artist:shuffle', 'a:shuffle', 'shuffle', 'Shuffle')}${btn('artist:radio', 'a:radio', 'radio', 'Artist radio')}</div></div></div>
      <h2>Songs</h2>${list.length ? '<div class="mx-three two">' + list.map((x, i) => rowHtml(v, 'artist:s' + i, x)).join('') + '</div>' : '<p class="mx-empty">No songs found.</p>'}
      ${shelf(v, 'Albums', albums, 'al')}`;
    if (R.view === v) restoreFocus();
  }
  function openArtist(name) { if (R.view !== 'artist') R.artBack = R.view; R.artKey = name || ''; R.art = null; setView('artist'); }
  function artistAct(which) {
    const a = R.art || {}, s = (a.songs || [])[0];
    if (!s) return note('No songs found for this artist.', 3000);
    if (which === 'radio' && s.videoId) return go({ ...s, playlistId: 'RDAMVM' + s.videoId, title: `${a.title || R.artKey} radio` });
    if (which === 'shuffle') { const songs = a.songs || []; return go(songs[Math.floor(Math.random() * songs.length)]); }
    go(s);
  }

  // ---------- Playing ----------
  async function playItem(r, queue) {
    if (!r) return;
    if (r.source === 'chart') r = { ...r, via: src() };
    if (r.kind === 'artist' && !queue) return openArtist(r.title);
    if (queue) {
      if (!r.videoId && !r.lookup && !(r.source !== 'yt' && r.kind === 'song')) { note('Only songs and videos can be added to the queue.', 3000); return; }
      const q = await post('/api/music/play', { item: r, queue: true }); note(q && q.queued ? `Added to the queue: ${r.title}` : `Couldn't add ${r.title} to the queue.`, 3500); return;
    }
    note(`${r.shuffle ? 'Shuffling' : 'Playing'} ${r.title}…`, 3000);
    const ok = await post('/api/music/play', { item: r });
    if (ok && ok.ok) remember(r);
    if (!ok || !ok.ok) note(`Couldn't play ${r.title} right now.`, 4000);
    setTimeout(poll, 2000);
  }
  // Click plays and stays on the page: the bar shows the song, and one click on it opens Playing
  function go(r, alt) {
    if (!r) return;
    if (r.kind === 'artist') return openArtist(r.title);
    if (alt && isSong(r)) return playItem(r, true);          // add it to the queue
    playItem(alt ? { ...r, shuffle: true } : r);
  }
  async function liked(shuffle) {
    if (src() !== 'yt') {
      note(`Shuffling your ${NAME[src()]} songs…`, 4000);
      const m = await post('/api/music/mymix', { source: src() });
      if (m && m.ok) { setTimeout(poll, 2000); return; }
    }
    go({ source: 'yt', kind: 'playlist', playlistId: 'LM', title: 'your Liked songs', shuffle: !!shuffle });
  }

  // ---------- Focus: arrows move to the nearest thing; the top, the page and the bar are three floors ----------
  const floor = e => e.closest('.mx-top') ? 0 : e.closest('.mx-bar') ? 2 : 1;
  const scope = () => [...$$m('.mx-top .f, .mx-v[data-v="' + R.view + '"] .f, .mx-bar .f')].filter(e => e.offsetParent !== null);
  const curEl = () => $m('.f.focus');
  // The place to come back to on a page (never the page names or the song in the bar, which lead somewhere else)
  const keep = e => { if (floor(e) === 1 || (R.view === 'np' && floor(e) === 2 && e.dataset.f !== 'bar:song')) R.focus[R.view] = e.dataset.f; };
  function setFocus(e, stand) {
    $$m('.f.focus').forEach(x => x.classList.remove('focus'));
    if (!e) return hints();
    e.classList.add('focus'); if (!stand) keep(e);
    if (floor(e) === 1) e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    hints();
  }
  // Back to where you were on this page; while that isn't drawn yet (still loading), stand in without forgetting it
  function restoreFocus() {
    const id = R.focus[R.view], all = scope(), was = id && all.find(e => e.dataset.f === id);
    const first = R.view === 'np' ? all.find(e => e.dataset.f === (R.now ? 'bar:play' : 'np:mymix')) : all.find(e => floor(e) === 1 && !/:src:/.test(e.dataset.f)) || all.find(e => floor(e) === 1);
    setFocus(was || first || all.find(e => e.classList.contains('on')) || all[0], !was);
  }
  function moveFocus(dir) {
    const c = curEl(); if (!c) return restoreFocus();
    const a = c.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2, f0 = floor(c), upDown = dir === 'up' || dir === 'down', all = scope();
    const seen = e => { if (floor(e) !== 1) return true; const b = e.getBoundingClientRect(), p = e.closest('.mx-v').getBoundingClientRect(); return b.bottom > p.top + 8 && b.top < p.bottom - 8; };
    const near = list => { let best = null, bs = Infinity;
      for (const e of list) {
        if (e === c) continue;
        const b = e.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2, vOver = b.top < a.bottom - 4 && b.bottom > a.top + 4, hOver = b.left < a.right - 4 && b.right > a.left + 4;
        let main, cross;
        if (dir === 'right') { if (b.left < a.right - 4 || bx <= ax) continue; main = b.left - a.right; cross = vOver ? 0 : Math.abs(by - ay); }
        else if (dir === 'left') { if (b.right > a.left + 4 || bx >= ax) continue; main = a.left - b.right; cross = vOver ? 0 : Math.abs(by - ay); }
        else if (dir === 'down') { if (b.top < a.bottom - 4 || by <= ay) continue; main = b.top - a.bottom; cross = hOver ? 0 : Math.abs(bx - ax); }
        else { if (b.bottom > a.top + 4 || by >= ay) continue; main = a.top - b.bottom; cross = hOver ? 0 : Math.abs(bx - ax); }
        const sc = Math.max(0, main) + cross * 2.2 + (cross === 0 ? 0 : 40); if (sc < bs) { bs = sc; best = e; }
      } return best; };
    let best = near(all.filter(e => floor(e) === f0));
    if (!best && upDown) for (let f = f0 + (dir === 'down' ? 1 : -1); f >= 0 && f <= 2 && !best; f += dir === 'down' ? 1 : -1) {
      if (f === 2) best = all.find(e => e.dataset.f === 'bar:play');
      else if (f === 0) best = all.find(e => e.dataset.f === 'top:' + R.view) || all.find(e => e.classList.contains('mx-find'));
      else best = near(all.filter(e => floor(e) === 1 && seen(e)));
    }
    if (best) { sfx.move(); setFocus(best); }
  }

  // ---------- Choosing ----------
  function choose(e, alt) {
    if (!e) return;
    const d = e.dataset.do || '';
    if (d.startsWith('it:')) return go(itemOf(d), alt);
    if (alt) return d === 'act:liked' ? liked(true) : d === 'chartplay' ? chartPlay(true) : undefined;
    if (d.startsWith('view:')) return setView(d.slice(5));
    if (d.startsWith('src:')) return switchSource(d.slice(4));
    if (d.startsWith('key:')) return key(KB[+d.slice(4)]);
    if (d.startsWith('country:')) return setCountry(d.slice(8));
    if (d.startsWith('a:')) return artistAct(d.slice(2));
    if (d.startsWith('act:')) return doAct(d.slice(4));
    return doAct(d);
  }
  async function doAct(s) {
    if (s === 'leave') return closeRoom();
    if (s === 'find') return openSearch();
    if (s === 'np') { if (R.view === 'np') { R.side = 'queue'; return paintNp(); } return setView('np'); }
    if (s === 'toggle') return R.now ? cmd('toggle') : musicMode(true);
    if (s === 'prev' || s === 'next') return skip(s);
    if (s === 'lyrics' || s === 'queue') { R.side = s; R.lineAt = -2; paintNp(); return paint(); }
    if (s === 'video') return video();
    if (s === 'mymix') return musicMode(true);
    if (s === 'artist') { if (R.now && R.now.artist && !R.now.ad) openArtist(String(R.now.artist).split(/,| & | feat\.? /i)[0].trim()); return; }
    if (s === 'chartplay') return chartPlay(false);
    if (s === 'chartshuffle') return chartPlay(true);
    if (s === 'liked') return liked(false);
    if (s === 'likedshuffle') return liked(true);
    if (s === 'default') {
      const to = src(), p = await post('/api/music/pref', { k: 'default', v: to === 'yt' ? 'ytmusic' : to });
      if (p && R.st) { R.st.prefs = p; R.src = to; render(); note(`Orbit will always use ${NAME[to]}.`, 3500); }
      return;
    }
    if (s === 'signin' || s === 'yt') { note('YouTube Music opens: sign in there, then close its window. Orbit comes back by itself.', 10000); post('/api/music/signin', { which: 'yt' }); return; }
    if (s === 'spotify') { note('Spotify opens: sign in there, then close its window. Your playlists show up here after.', 10000); R.lib = null; post('/api/music/signin', { which: 'spotify' }); return; }
    if (s === 'apple') { note('Apple Music opens: sign in there, then close its window. Your playlists show up here after.', 10000); R.lib = null; post('/api/music/signin', { which: 'apple' }); return; }
    if (s === 'stop') { const r = await post('/api/music/stop'); if (!r || !r.ok) return note(`Couldn't stop the music.`, 3500); R.now = null; R.key = ''; note('Music stopped.', 3000); paint(); paintNp(); restoreFocus(); }
  }

  // ---------- Hints: only with a controller (mouse and keyboard have buttons for everything) ----------
  function hints() {
    const box = $m('.mx-hints'); el.classList.toggle('mxpad', pad()); if (!pad()) return;
    const H = (g, t) => `<span><span class="g ${g}"></span>${t}</span>`, T = (k, t) => `<span><span class="g txt">${k}</span>${t}</span>`;
    const c = curEl(), f = (c || {}).dataset || {}, it = itemOf(f.do), kb = /^kb:/.test(f.f || '');
    const h = [H('cross', kb ? 'Type' : it ? (it.kind === 'artist' ? 'Open' : 'Play') : 'Choose'), H('circle', 'Back')];
    if (kb) h.push(H('square', 'Delete')); else if (it && it.kind !== 'artist') h.push(H('square', isSong(it) ? 'Add to queue' : 'Shuffle'));
    if (f.f === 'bar:vol') h.push(T('← →', 'Louder or quieter')); if (f.f === 'bar:seek') h.push(T('← →', '10 seconds'));
    h.push(H('triangle', R.view === 'search' ? 'Keyboard' : 'Search'), T('L1 R1', 'Page'), T('L2 R2', 'Song'), T('R3', 'Video'));
    box.innerHTML = h.join('');
  }

  addEventListener('orbit-inputmode', () => { if (R.on) { hints(); if (R.view !== 'search') $m('.mx-q').textContent = pad() ? 'Search' : 'Type to search'; } });

  // ---------- Actions ----------
  const cmd = (action, arg) => post('/api/music/cmd', { action, arg }).then(r => { if (r && r.now) { R.now = r.now; R.nowAt = performance.now(); paint(); } if (r && !r.ok) note(`That didn't work right now.`, 3500); });
  // Volume steps from the level just set (not the last reading), so quick presses add up
  function volStep(d) {
    if (!R.now) return note('Nothing playing.', 2000);
    const base = Date.now() - (R.volAt || 0) < 2500 ? R.volT : (R.now.volume == null ? 50 : R.now.volume);
    R.volT = Math.max(0, Math.min(100, Math.round(base + d))); R.volAt = Date.now();
    paint(); note(`Volume ${R.volT}%`, 1200);
    clearTimeout(R.volTimer); R.volTimer = setTimeout(() => cmd('volume', R.volT), 120);
  }
  // Previous / next once per press (holding the D-pad must not skip through the whole list)
  function skip(which) {
    if (Date.now() - (R.skipAt || 0) < 700) return;
    R.skipAt = Date.now(); note(which === 'next' ? 'Next song' : 'Previous song', 1500); cmd(which);
  }
  function setView(v) {
    if (v === R.view) return render();
    if (v === 'np') R.back = R.view; else R.back = '';
    if (R.view === 'search' && v !== 'artist') { R.q = ''; R.res = []; R.done = ''; }
    R.view = v; sfx.tab(); el.classList.remove('ambient'); render();
  }
  function pageStep(d) { const i = PAGES.indexOf(R.view); setView(PAGES[i < 0 ? 1 : (i + d + PAGES.length) % PAGES.length]); }
  // One step back: an artist or a search to the page it came from, Playing to the page it was opened from, else out of Music
  function back() {
    if (R.view === 'search' && R.kbOpen && R.res.length) { R.kbOpen = false; R.focus.search = 'search:top'; return paintSearch(); }
    if (R.view === 'search') return setView(R.sBack || 'home');
    if (R.view === 'artist') return setView(R.artBack || 'home');
    if (R.view === 'np' && R.back && R.back !== 'np') return setView(R.back);
    closeRoom();
  }
  function video() {
    if (!R.now || R.now.ad) return;
    if (R.st && R.st.active && R.st.active !== 'yt') { note('Music videos come from YouTube Music.', 3000); return; }
    note('Opening the music video… press Esc or ○ to come back', 4000);
    post('/api/music/show', { what: 'video' });
  }

  // Controller / keyboard actions while the room is open (called before Orbit's own handling)
  window.musicAct = function (a) {
    if (!R.on) return false;
    lastInput = Date.now();
    if (el.classList.contains('ambient')) { el.classList.remove('ambient'); R.lineAt = -2; return true; }
    if (a === 'menu') return false;   // Orbit's menu still opens
    const c = curEl(), f = c ? c.dataset.f : '';
    if (a === 'r3') video();
    else if (a === 'l2') skip('prev');
    else if (a === 'r2') skip('next');
    else if (a === 'tabPrev' || a === 'tabNext') pageStep(a === 'tabPrev' ? -1 : 1);
    else if (a === 'back') back();
    else if (a === 'quick') { if (R.view !== 'search') openSearch(); else { R.kbOpen = !R.kbOpen; R.focus.search = R.kbOpen ? 'kb:0' : 'search:top'; paintSearch(); } }
    else if (f === 'bar:vol' && (a === 'left' || a === 'right')) volStep(a === 'left' ? -5 : 5);
    else if (f === 'bar:seek' && (a === 'left' || a === 'right')) cmd('seekBy', a === 'left' ? -10 : 10);
    else if (['up', 'down', 'left', 'right'].includes(a)) moveFocus(a);
    else if (a === 'ok') choose(c);
    else if (a === 'fav') { if (/^kb:/.test(f)) key('⌫'); else if (R.view === 'np' && !/^np:q\d/.test(f)) doAct(R.side === 'queue' ? 'lyrics' : 'queue'); else choose(c, true); }
    return true;
  };

  // Keyboard: typing anywhere searches; the rest is the same as the controller
  addEventListener('keydown', e => {
    if (!R.on || !$('#menu').hidden || document.body.classList.contains('guide-on') || e.altKey || e.metaKey) return;
    const v = R.view, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.ctrlKey) {
      if (e.key === 'Enter') { stop(); act('fav'); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { stop(); skip(e.key === 'ArrowLeft' ? 'prev' : 'next'); }
      return;
    }
    if (el.classList.contains('ambient')) return;
    if (e.key === ' ' && !(v === 'search' && R.q)) { stop(); if (!e.repeat) { lastInput = Date.now(); doAct('toggle'); } return; }
    if (e.key === ' ' || e.key.length === 1 && /[\p{L}\p{N}.'&-]/u.test(e.key)) {
      if (v !== 'search') R.q = '';
      R.q += e.key; lastInput = Date.now(); typed(); stop(); return;
    }
    if (v === 'search' && e.key === 'Backspace') { R.q = R.q.slice(0, -1); typed(); stop(); return; }
    if (v === 'search' && e.key === 'Enter' && R.q.trim() && R.done !== R.q) { R.kbOpen = false; doSearch(); stop(); return; }
    const a = { Tab: e.shiftKey ? 'tabPrev' : 'tabNext', Escape: 'back' }[e.key]; if (!a) return;
    stop(); act(a);
  }, true);

  // Mouse
  el.addEventListener('click', e => {
    const part = (q) => { const r = $m(q).getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    if (e.target.closest('.mx-seek')) { if (R.now && R.now.duration) cmd('seek', part('.mx-seek') * R.now.duration); return; }
    if (e.target.closest('.mx-vol')) { if (R.now) { R.volAt = Date.now(); R.volT = Math.round(part('.mx-vol u') * 100); volStep(0); } return; }
    const line = e.target.closest('.np-in p[data-t]'); if (line) return cmd('seek', +line.dataset.t);
    const roll = e.target.closest('[data-roll]'); if (roll) { const row = roll.parentNode.querySelector('.mx-row'); row.scrollBy({ left: roll.dataset.roll * row.clientWidth * .85, behavior: 'smooth' }); return; }
    const f = e.target.closest('.f'); if (f) { setFocus(f); choose(f, !!e.target.closest('[data-q]')); }
  });
  el.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); act('back'); });   // one step back, not two
  // Pointing gives the focus, without scrolling the page under the pointer (real mouse movement only)
  let hx = -1, hy = -1;
  el.addEventListener('mousemove', e => {
    if (e.screenX === hx && e.screenY === hy) return; hx = e.screenX; hy = e.screenY; lastInput = Date.now();
    if (el.classList.contains('ambient')) { el.classList.remove('ambient'); R.lineAt = -2; }
    const f = e.target.closest('.f'); if (!f || f.classList.contains('focus')) return;
    $$m('.f.focus').forEach(x => x.classList.remove('focus'));
    f.classList.add('focus'); keep(f); hints();
  });
  el.addEventListener('wheel', e => { if (e.target.closest('.mx-bar') || R.view === 'np' && !e.target.closest('.np-queue')) volStep(e.deltaY < 0 ? 5 : -5); }, { passive: true });

  // Smooth progress and lyrics between status updates; the queue now and then
  function tick() { if (!R.on) return; if (R.now && R.now.playing) paint(); requestAnimationFrame(() => setTimeout(tick, 120)); }
  setInterval(async () => { if (R.on && R.view === 'np' && R.now && !R.now.ad) { const u = await post('/api/music/upnext'); R.up = (u && u.items) || []; paintNp(); } }, 30000);

  // ---------- Outside the room: now-playing pill, voice ----------
  const pillEl = document.createElement('button'); pillEl.className = 'mr-pill'; pillEl.hidden = true;
  pillEl.addEventListener('click', () => openRoom('np'));
  const status = document.querySelector('header .status'); if (status) status.insertBefore(pillEl, status.firstChild);
  async function pill() {
    if (R.on) { pillEl.hidden = true; return; }
    const s = await J('/api/music'); const n = s && s.now;
    pillEl.hidden = !n || !n.title || n.ad;
    if (n && !n.ad) pillEl.innerHTML = `<i class="${n.playing ? 'on' : ''}"></i><span>${esc(n.title)}</span><small>${esc(n.artist || '')}</small>`;
  }
  setInterval(pill, 6000);

  // ---------- Music mode: Playing, with music on, full screen when nobody touches anything ----------
  async function musicMode(here) {
    if (here !== true) {
      await openRoom('np');
      if (!R.on) return;
      if (R.view !== 'np') setView('np');
      R.back = ''; R.mm = true; lastInput = Date.now();
      await poll();
      if (R.now && R.now.playing) { note('Carrying on with what’s playing', 3000); return; }
    }
    if (src() !== 'yt') {
      note(`Shuffling your ${NAME[src()]} songs…`, 6000);
      const m = await post('/api/music/mymix', { source: src() });
      if (m && m.ok) { setTimeout(poll, 2000); return; }
    }
    // Your own mix from YouTube Music first, then Liked songs, then the charts (US unless changed)
    note('Finding something you like…', 6000);
    if (!R.fy) await loadFy();
    const t = myMix();
    if (!t.action) return playItem({ ...t, shuffle: t.kind === 'playlist' });
    const c = R.st && R.st.check;
    if (c && c.signedIn) return playItem({ source: 'yt', kind: 'playlist', playlistId: 'LM', title: 'your Liked music', shuffle: true });
    if (!R.chart) await loadTop();
    const L = chartList(); if (L.length) return playItem(L[0]);
    note('Pick something to play from For you or Charts.', 5000);
  }
  window.startMusicMode = musicMode;
  setInterval(() => {
    if (!R.on || !R.mm || el.classList.contains('ambient') || mode === 'menu') return;
    if (Date.now() - lastInput > 30000 && R.view !== 'search' && R.now && R.now.playing) {
      if (R.view !== 'np') { R.back = R.view; R.view = 'np'; render(); }
      R.lineAt = -2;
      el.classList.add('ambient');
    }
  }, 2000);
  ['keydown', 'mousedown', 'wheel'].forEach(e => addEventListener(e, () => { if (el.classList.contains('ambient')) setTimeout(() => { el.classList.remove('ambient'); R.lineAt = -2; }); }, true));

  // Home: Game mode and Music mode tiles
  const MODES = {
    game: () => gm.on ? ['Exit game mode', 'Bring your apps back'] : ['Game mode', 'Games only · frees up the PC'],
    music: () => ['Music mode', 'Plays something you like']
  };
  const _rows = orbitRows;
  orbitRows = function (rows) {
    const r = rows.find(x => x.key === 'apps');
    const tile = { type: 'musicroom' };
    if (r) r.items.unshift(tile); else rows.splice(1, 0, { key: 'apps', label: 'TV & Video', items: [tile] });
    rows.splice(1, 0, { key: 'modes', label: 'Modes', items: [{ type: 'mode', m: 'music' }, { type: 'mode', m: 'game' }] });
    return _rows(rows);
  };
  const _card = orbitCard;
  orbitCard = function (it) {
    if (it.type === 'mode') { const [t, s] = MODES[it.m](); return `<div class="hcard app mode-tile ${it.m}"><div class="mt-glow"></div><div class="mt-face"><span class="mt-note">${it.m === 'game' ? '🎮' : '♫'}</span><b>${esc(t)}</b><small>${esc(s)}</small></div></div>`; }
    if (it.type === 'musicroom') return `<div class="hcard app mroom-tile"><div class="mt-glow"></div><div class="mt-face"><span class="mt-note">♫</span><b>Music</b><small>Lyrics, playlists, videos</small></div></div>`;
    return _card(it);
  };
  const _open = orbitOpen;
  orbitOpen = function (it, a) {
    if (it.type === 'musicroom') { openRoom(); return true; }
    if (it.type === 'mode') { if (it.m === 'music') musicMode(); else if (gm.on) exitGameMode(); else enterGameMode(); return true; }
    return _open(it, a);
  };
  const _hero = orbitHero;
  orbitHero = function (it, kicker, title, meta, cta) {
    if (it.type === 'mode') {
      const [t] = MODES[it.m](); setBackground(''); kicker.textContent = 'Modes'; title.textContent = t;
      meta.innerHTML = it.m === 'music' ? '<span>Opens the music room and plays your mix (or your Liked music, or the top songs). After 30 seconds it goes full screen; any button brings the controls back.</span>'
        : gm.on ? '<span>Leaves game mode and reopens the apps it closed.</span>' : '<span>Games only: closes the apps you picked so games get the whole PC. Starts by itself when you launch a game.</span>';
      cta.innerHTML = `<span class="cta"><span class="g cross"></span>${gm.on && it.m === 'game' ? 'Exit' : 'Start'}</span>`; return true;
    }
    if (it.type === 'musicroom') {
      setBackground(''); kicker.textContent = 'TV & Video'; title.textContent = 'Music room';
      meta.innerHTML = `<span>Mixes for you, the top songs, your playlists and big timed lyrics</span>`;
      cta.innerHTML = `<span class="cta"><span class="g cross"></span>Open</span>`; return true;
    }
    return _hero(it, kicker, title, meta, cta);
  };
  const _play = play;
  play = function (game, url, mode) {
    const g = game && game.id ? game : list[sel];
    if (g && g.id === 'media-apple-music' && !url) { openRoom('home', 'apple'); return Promise.resolve(); }
    return _play(game, url, mode);
  };
  if (window.hub && window.hub.onMusicRoom) window.hub.onMusicRoom(on => on ? openRoom() : closeRoom());
  if (window.hub && window.hub.onStatus) window.hub.onStatus(() => { if (R.on) poll(); });
  pill();
})();
