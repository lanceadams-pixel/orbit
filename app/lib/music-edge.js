// Apple Music engine for the music room: music.apple.com runs in its own Edge
// window, minimised, with its own sign-in folder (data\apps\music). Orbit drives it through Edge's local debugging
// link: what's playing, play/pause, skip, seek, volume, search, and the song's music video.
//  - Google refuses to sign in while the debugging link is attached, so signing in opens the same folder in a
//    normal Edge window once; after that the room uses the debugging link.
//  - Every action has several ways to work (music-recipes.json). Each time the room opens it checks them and
//    remembers the first that works; if one stops working later, the next one is tried by itself.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const cdp = require('./cdp');

const SERVICES = {
  ytmusic: { name: 'YouTube Music', url: 'https://music.youtube.com/', host: 'music.youtube.com', search: true },
  apple: { name: 'Apple Music', url: 'https://music.apple.com/', host: 'music.apple.com', search: false },
  spotify: { name: 'Spotify', url: 'https://open.spotify.com/', host: 'open.spotify.com', search: false }
};
const ACTIONS = ['play', 'pause', 'next', 'prev', 'seek', 'volume'];

// Remembers the site's own "media controls" handlers (the ones keyboard media keys use), so Orbit can press them.
// Not on YouTube: its player has its own controls, and its bot check notices changed built-in functions.
const HOOK = `(() => { if (window.__orbitHooked) return; window.__orbitHooked = true; window.__orbitMS = {}; if (/youtube\\.com$/.test(location.hostname)) return;
  try { const ms = navigator.mediaSession, set = ms.setActionHandler.bind(ms);
    ms.setActionHandler = (a, h) => { if (h) window.__orbitMS[a] = h; else delete window.__orbitMS[a]; return set(a, h); }; } catch (e) {} })()`;
// Music video: the video fills the whole window, nothing else of the page shows
const VIDEO_CSS = `html.orbit-video, html.orbit-video body { overflow: hidden !important; background: #000 !important; }
  html.orbit-video video { position: fixed !important; left: 0 !important; top: 0 !important; width: 100vw !important; height: 100vh !important;
    object-fit: contain !important; z-index: 2147483647 !important; background: #000 !important; transform: none !important; }
  html.orbit-video ytmusic-player, html.orbit-video #player, html.orbit-video #song-video, html.orbit-video .html5-video-container,
  html.orbit-video .html5-video-player { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
    z-index: 2147483646 !important; background: #000 !important; transform: none !important; max-width: none !important; max-height: none !important; }
  html.orbit-video .ytp-chrome-top, html.orbit-video .ytp-chrome-bottom, html.orbit-video .ytp-gradient-top, html.orbit-video .ytp-gradient-bottom,
  html.orbit-video .ytp-ce-element, html.orbit-video .ytp-paid-content-overlay,
  html.orbit-video ytmusic-nav-bar, html.orbit-video ytmusic-player-bar, html.orbit-video #guide-wrapper, html.orbit-video tp-yt-app-drawer,
  html.orbit-video ytmusic-guide-renderer, html.orbit-video #nav-bar-background, html.orbit-video #mini-guide { display: none !important; }`;

module.exports = function musicEdge({ DATA, EDGE, LIB, log, onShow, service = 'apple', folder = 'music' }) {
  const PROFILE = path.join(DATA, 'apps', folder);
  const PREFS = path.join(DATA, 'music.json');
  const OVERRIDE = path.join(DATA, 'music-recipes.json');
  const load = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
  let prefs = { service };   // fixed: this engine now only runs Apple Music (YouTube Music runs in Pear Desktop)
  const savePrefs = () => {};

  let child = null, signIn = null, conn = null, browser = null, targetId = '', winId = 0;
  let state = 'off';          // off | starting | ready | signin | error
  let error = '', shown = '';  // shown: '' | 'video' | 'site'
  let chosen = {}, lastCheck = null, queue = [], advancing = false, starting = null, lastInfo = null;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const svc = () => SERVICES[prefs.service] || SERVICES.ytmusic;

  // Built-in recipes, with single actions replaced by data\music-recipes.json (fixes without a new Orbit)
  function recipes() {
    const base = load(path.join(LIB, 'music-recipes.json'), load(path.join(__dirname, 'music-recipes.json'), {}));
    const over = load(OVERRIDE, {});
    return { ...(base[prefs.service] || {}), ...(over[prefs.service] || {}) };
  }

  // ---------- Edge ----------
  const ps = cmd => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 20000 }, () => r()));
  const killProfile = () => ps(`Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -and $_.CommandLine.IndexOf('${PROFILE.replace(/'/g, "''")}', [StringComparison]::OrdinalIgnoreCase) -ge 0 } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`);
  const alive = c => c && c.exitCode === null && !c.killed;

  async function attach() {
    const port = cdp.readPort(PROFILE); if (!port) return false;
    let list; try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) })).json(); } catch { return false; }
    const hosts = Object.values(SERVICES).map(s => s.host);
    const t = list.find(x => x.type === 'page' && hosts.some(h => x.url.includes(h))) || list.find(x => x.type === 'page' && /^https?:/.test(x.url));
    if (!t) return false;
    conn = await cdp.connect(t.webSocketDebuggerUrl); targetId = t.id;
    try { const v = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(4000) })).json(); browser = await cdp.connect(v.webSocketDebuggerUrl); winId = (await browser.send('Browser.getWindowForTarget', { targetId })).windowId; } catch (e) { log('music: window link', e.message); }
    await conn.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
    const hooked = await ev('!!window.__orbitHooked').catch(() => false);
    if (!hooked) { await conn.send('Page.reload', {}); await sleep(2500); }
    return true;
  }
  // The hidden player has no taskbar button; it gets one back only while it is shown
  let w32 = null; try { w32 = require('../win32'); } catch {}
  async function taskbar(on) {
    if (!w32 || !browser) return;
    try {
      const r = await browser.send('SystemInfo.getProcessInfo');
      const b = ((r && r.processInfo) || []).find(p => p.type === 'browser');
      if (b) w32.taskbarButton(b.id, on);
    } catch (e) { log('music: taskbar', e.message); }
  }
  async function bounds(b) { if (browser && winId) { try { await browser.send('Browser.setWindowBounds', { windowId: winId, bounds: b }); } catch (e) { log('music: window', e.message); } } }

  // Starts the engine (or reconnects to the one still running after Orbit restarted)
  async function start() {
    if (conn && !conn.closed) return true;
    if (alive(signIn)) { state = 'signin'; return false; }
    if (starting) return starting;
    starting = (async () => {
      state = 'starting'; error = ''; conn = null; browser = null;      // the old, closed link must not count as "started" below
      try {
        if (await attach().catch(() => false)) { state = 'ready'; if (!shown) await taskbar(false); return true; }
        if (!EDGE) throw new Error('Microsoft Edge was not found.');
        await killProfile(); cdp.clearPort(PROFILE);
        const args = [`--app=${svc().url}`, `--user-data-dir=${PROFILE}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
          '--autoplay-policy=no-user-gesture-required', '--window-position=-32000,-32000', '--window-size=1280,720',
          '--disable-features=Translate,msEdgeSidebarV2,msUndersideButton,CalculateNativeWinOcclusion', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
          // With the debugging link Edge tells pages "an automated browser" is running them; YouTube then stops songs after ~40 s
          '--disable-blink-features=AutomationControlled'];
        child = spawn(EDGE, args, { stdio: 'ignore', detached: true }); child.unref();
        child.on('exit', () => { child = null; }); child.on('error', e => { child = null; log('music: Edge', e.message); });
        for (let i = 0; i < 60 && !cdp.readPort(PROFILE); i++) await sleep(250);
        for (let i = 0; i < 20; i++) { if (await attach().catch(() => false)) break; await sleep(500); }
        if (!conn) throw new Error('The music player did not start.');
        await bounds({ windowState: 'minimized' }); await taskbar(false);
        if (onShow) onShow('');
        state = 'ready'; log('music: engine started', prefs.service);
        return true;
      } catch (e) { state = 'error'; error = e.message; log('music: start failed', e.message); return false; }
      finally { starting = null; }
    })();
    return starting;
  }

  async function ev(expr, ms = 8000) {
    if (!conn || conn.closed) throw new Error('not connected');
    return Promise.race([cdp.evaluate(conn, expr), sleep(ms).then(() => { throw new Error('timeout'); })]);
  }

  // ---------- Self-check ----------
  async function check() {
    if (!(await start())) return { ok: false, state, error };
    const r = recipes(), res = {};
    let signedIn = false; try { signedIn = !!(await ev(r.signedIn || 'true')); } catch {}
    const now = await info(true);
    for (const a of ACTIONS) {
      const list = r[a] || [];
      res[a] = { ok: false, way: '' };
      for (let i = 0; i < list.length; i++) {
        let ok = false; try { ok = !!(await ev(list[i].check, 3000)); } catch {}
        if (ok) { chosen[a] = i; res[a] = { ok: true, way: list[i].name }; break; }
      }
    }
    // Before anything has played, a site has no controls yet: that isn't broken
    const broken = now ? ACTIONS.filter(a => !res[a].ok && (r[a] || []).length) : [];
    if (broken.length) log('music: check', prefs.service, 'not working:', broken.join(', '));
    lastCheck = { at: Date.now(), service: prefs.service, signedIn, actions: res, broken, playing: !!now };
    return { ok: true, ...lastCheck };
  }

  async function run(action, arg) {
    if (!(await start())) return false;
    const list = recipes()[action] || [];
    const order = [...new Set([chosen[action], ...list.keys()].filter(i => i != null && list[i]))];
    for (const i of order) {
      const s = list[i];
      try {
        if (s.check && !(await ev(s.check, 3000))) continue;
        const r = await ev(s.run.replace(/\bARG\b/g, JSON.stringify(arg == null ? 0 : arg)));
        if (r) { if (chosen[action] !== i) { chosen[action] = i; log('music:', action, 'now works by', s.name); } return true; }
      } catch (e) { /* next way */ }
    }
    log('music:', action, 'did not work on', prefs.service);
    return false;
  }

  async function info(quick = false) {
    if (!conn || conn.closed) { if (quick) return null; if (!(await start())) return null; }
    const list = recipes().info || [];
    const order = [...new Set([chosen.info, ...list.keys()].filter(i => i != null && list[i]))];
    for (const i of order) {
      try { const v = await ev(list[i].run, 4000); if (v && v.title) { chosen.info = i; lastInfo = v; maybeAdvance(v); return v; } } catch {}
    }
    return null;
  }
  // The room's own queue: the next song starts when the current one is about to end
  function maybeAdvance(v) {
    if (!queue.length || advancing || !v.duration || v.position < v.duration - 1.5) return;
    advancing = true; const it = queue.shift();
    play(it).finally(() => setTimeout(() => { advancing = false; }, 4000));
  }

  async function cmd(action, arg) {
    if ((!conn || conn.closed) && !['play', 'toggle', 'next', 'prev'].includes(action)) return false;      // nothing is playing: don't start the player just to pause it
    if (action === 'toggle') { const v = await info(); return run(v && v.playing ? 'pause' : 'play'); }
    if (action === 'seekBy') { const v = await info(); if (!v) return false; return run('seek', Math.max(0, Math.min(v.duration || 1e9, v.position + (+arg || 0)))); }
    if (action === 'volumeBy') { const v = await info(); return run('volume', Math.max(0, Math.min(100, (v ? v.volume : 50) + (+arg || 0)))); }
    if (ACTIONS.includes(action)) return run(action, arg);
    return false;
  }

  // ---------- Search (YouTube Music's own search, asked from inside its page) ----------
  const txt = o => !o ? '' : o.simpleText || (o.runs || []).map(r => r.text).join('');
  const thumb = o => { const t = (o && o.musicThumbnailRenderer && o.musicThumbnailRenderer.thumbnail && o.musicThumbnailRenderer.thumbnail.thumbnails) || (o && o.thumbnails) || []; return t.length ? t[t.length - 1].url : ''; };
  function find(o, key, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 12) return null;
    if (o[key]) return o[key];
    for (const k in o) { const r = find(o[k], key, depth + 1); if (r) return r; }
    return null;
  }
  const KIND = [[/^songs?$/i, 'song'], [/^videos?$/i, 'video'], [/^artists?$/i, 'artist'], [/^(albums?|singles?|eps?)$/i, 'album'], [/playlists?$/i, 'playlist'], [/^(episodes?|podcasts?|profiles?)$/i, 'other']];
  const kindOf = s => { for (const [re, k] of KIND) if (re.test(String(s || '').trim())) return k; return ''; };
  const secs = s => { const m = String(s || '').match(/(?:^|\s)(\d+):(\d{2})(?::(\d{2}))?\s*$/); return m ? (m[3] ? (+m[1] * 3600 + +m[2] * 60 + +m[3]) : (+m[1] * 60 + +m[2])) : 0; };
  function item(r, kind) {
    const flex = (r.flexColumns || []).map(f => txt(f.musicResponsiveListItemFlexColumnRenderer && f.musicResponsiveListItemFlexColumnRenderer.text));
    const title = flex[0] || txt(r.title);
    let parts = (flex.length > 1 ? flex.slice(1).join(' • ') : txt(r.subtitle)).split(' • ').map(s => s.trim()).filter(Boolean);
    const k0 = kindOf(parts[0]); if (k0) { kind = kind || k0; parts = parts.slice(1); }
    const we = find(r, 'watchEndpoint') || {}, wpe = find(r, 'watchPlaylistEndpoint') || {};
    const nav = r.navigationEndpoint || (r.title && r.title.runs && r.title.runs[0] && r.title.runs[0].navigationEndpoint) || {};
    const it = { kind: kind || (we.videoId ? 'song' : 'other'), title, sub: parts.filter(p => !/^\d+:\d{2}/.test(p) && !/views?$|plays?$|audience$|subscribers?$/i.test(p)).join(' · '),
      art: thumb(r.thumbnail || (r.thumbnailRenderer)), videoId: (r.playlistItemData && r.playlistItemData.videoId) || we.videoId || '',
      playlistId: wpe.playlistId || we.playlistId || '', browseId: (nav.browseEndpoint && nav.browseEndpoint.browseId) || '', duration: secs(parts[parts.length - 1]) };
    if (it.kind === 'artist' || it.kind === 'album' || it.kind === 'playlist') it.videoId = it.kind === 'album' || it.kind === 'playlist' ? '' : it.videoId;
    return it;
  }
  function parseSearch(j) {
    const out = { top: null, songs: [], videos: [], artists: [], albums: [], playlists: [] };
    const walk = o => {
      if (!o || typeof o !== 'object') return;
      if (o.musicCardShelfRenderer) { const c = o.musicCardShelfRenderer; out.top = item(c, ''); }
      // Results come either grouped under titled shelves, or (2026) as a flat list where each says its own type
      const group = o.musicShelfRenderer || o.itemSectionRenderer;
      if (group) {
        const k = kindOf(txt(group.title));
        for (const c of group.contents || []) if (c.musicResponsiveListItemRenderer) {
          const it = item(c.musicResponsiveListItemRenderer, k);
          const key = { song: 'songs', video: 'videos', artist: 'artists', album: 'albums', playlist: 'playlists' }[it.kind];
          if (key) out[key].push(it);
        }
        return;
      }
      for (const k in o) walk(o[k]);
    };
    walk(j);
    return out;
  }
  async function search(q) {
    if (!svc().search) return { unsupported: true, service: svc().name };
    if (!(await start())) return { error: error || 'The music player is not running.' };
    const j = await ev(`(async () => {
      const key = ytcfg.get('INNERTUBE_API_KEY'), ctx = ytcfg.get('INNERTUBE_CONTEXT');
      const r = await fetch('/youtubei/v1/search?prettyPrint=false' + (key ? '&key=' + key : ''), { method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Youtube-Client-Name': '67', 'X-Youtube-Client-Version': ctx.client.clientVersion },
        body: JSON.stringify({ context: ctx, query: ${JSON.stringify(String(q || ''))} }) });
      return r.ok ? await r.json() : { error: r.status };
    })()`, 15000).catch(e => ({ error: e.message }));
    if (!j || j.error) { log('music: search failed', j && j.error); return { error: 'Search did not work right now.' }; }
    return parseSearch(j);
  }

  // ---------- Playing something ----------
  async function play(it) {
    if (!(await start())) return false;
    let url = '';
    if (prefs.service === 'ytmusic') {
      if (it.videoId) url = `https://music.youtube.com/watch?v=${encodeURIComponent(it.videoId)}${it.playlistId ? '&list=' + encodeURIComponent(it.playlistId) : ''}`;
      else if (it.playlistId) url = `https://music.youtube.com/watch?list=${encodeURIComponent(it.playlistId)}`;
      else if (it.browseId) url = `https://music.youtube.com/browse/${encodeURIComponent(it.browseId)}`;
    } else if (it.url) url = it.url;
    if (!url) return false;
    try { await conn.send('Page.navigate', { url }); } catch (e) { log('music: play', e.message); return false; }
    // An album or playlist page: press its play button once it shows
    if (!it.videoId && !it.playlistId && it.browseId) {
      for (let i = 0; i < 20; i++) { await sleep(500); if (await ev(`(() => { const b = document.querySelector('ytmusic-detail-header-renderer ytmusic-play-button-renderer, ytmusic-responsive-header-renderer ytmusic-play-button-renderer, #play-button'); if (b) { b.click(); return true; } return false; })()`).catch(() => false)) break; }
    }
    log('music: play', it.kind || '', it.title || url);
    return true;
  }
  function enqueue(it) { queue.push(it); return queue.length; }

  // ---------- Showing the window (music video, or the service itself) ----------
  async function show(what) {
    if (!(await start())) return false;
    if (what === 'video') {
      let v = await info();
      if (v && prefs.service === 'ytmusic' && !v.videoOn) {
        if (v.hasVideo) await run('videoMode');
        else {   // no video for this song in YouTube Music: find its music video
          const r = await search(`${v.title} ${v.artist} official video`);
          // The official video by the same artist, not a cover or fan remake
          const low = s => String(s || '').toLowerCase(), main = low(v.title).replace(/\s*[\(\[].*$/, '').trim(), who = low(v.artist).split(/,|&| feat| x /)[0].trim();
          const score = x => (low(x.sub).includes(who) || low(x.title).includes(who) ? 4 : 0) + (low(x.title).includes(main) ? 2 : 0)
            + (/official (music )?video|\(official\)|\bmv\b/i.test(x.title) ? 3 : 0) - (/remake|cover|live|lyrics?|reaction|karaoke|slowed|remix|\bsub\b|sub\.|subtitulad|legendad|letra|tradu|traduç|mmv|amv|fan ?made/i.test(x.title) ? 4 : 0);
          const cands = [...(r && r.top && r.top.kind === 'video' && r.top.videoId ? [r.top] : []), ...((r && r.videos) || [])];
          const vid = cands.map(x => [score(x), x]).sort((a, b) => b[0] - a[0]).map(x => x[1])[0];
          if (vid) { await play(vid); await sleep(2500); }
        }
      }
      await ev(`(() => { let s = document.getElementById('orbit-video-css'); if (!s) { s = document.createElement('style'); s.id = 'orbit-video-css'; document.documentElement.appendChild(s); } s.textContent = ${JSON.stringify(VIDEO_CSS)}; document.documentElement.classList.add('orbit-video'); return true; })()`).catch(() => {});
    } else await ev(`document.documentElement.classList.remove('orbit-video')`).catch(() => {});
    if (what) {
      await taskbar(true);
      await bounds({ windowState: 'normal' });
      await bounds({ left: 0, top: 0, width: 1280, height: 720 });
      await bounds({ windowState: what === 'video' ? 'fullscreen' : 'maximized' });
      try { await conn.send('Page.bringToFront', {}); } catch {}
    } else {
      await bounds({ windowState: 'normal' });
      await bounds({ windowState: 'minimized' }); await taskbar(false);
    }
    shown = what || '';
    if (onShow) onShow(shown);
    return true;
  }

  // ---------- Sign-in, service, stop ----------
  async function startSignIn() {
    if (conn) { try { conn.close(); } catch {} conn = null; } if (browser) { try { browser.close(); } catch {} browser = null; }
    await killProfile(); cdp.clearPort(PROFILE);
    if (!EDGE) return { ok: false, error: 'Microsoft Edge was not found.' };
    signIn = spawn(EDGE, [`--app=${svc().url}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', '--start-maximized'], { stdio: 'ignore', detached: true }); signIn.on('error', e => { signIn = null; log('music: Edge', e.message); });
    signIn.unref(); state = 'signin'; shown = 'signin';
    if (onShow) onShow('signin');
    signIn.on('exit', () => { signIn = null; shown = ''; state = 'off'; log('music: sign-in window closed'); if (onShow) onShow(''); start().then(() => check()).catch(() => {}); });
    log('music: sign-in opened', prefs.service);
    return { ok: true };
  }
  async function setService(s) {
    if (!SERVICES[s] || s === prefs.service) return { ok: !!SERVICES[s], service: prefs.service };
    prefs.service = s; savePrefs(); chosen = {}; lastCheck = null; queue = [];
    if (conn && !conn.closed) { try { await conn.send('Page.navigate', { url: svc().url }); } catch {} }
    log('music: service', s);
    return { ok: true, service: s };
  }
  async function stop() {
    queue = []; if (shown) await show('').catch(() => {});
    if (conn) { try { conn.close(); } catch {} conn = null; } if (browser) { try { browser.close(); } catch {} browser = null; }
    await killProfile(); state = 'off'; log('music: stopped');
    return { ok: true };
  }
  function setPref(k, v) { if (k === 'viz' && typeof v === 'string') { prefs.viz = v; savePrefs(); } return prefs; }

  function status() {
    return { state: conn && !conn.closed ? 'ready' : alive(signIn) ? 'signin' : state, error, service: prefs.service, services: Object.entries(SERVICES).map(([id, s]) => ({ id, name: s.name, search: s.search })),
      prefs, shown, queue: queue.map(q => ({ title: q.title, sub: q.sub, art: q.art })), check: lastCheck };
  }

  // ---------- Apple Music library (MusicKit inside the signed-in music.apple.com page) ----------
  async function library() {
    if (!(await start())) return { signedIn: false, items: [], error: error || 'Apple Music did not start.' };
    for (let i = 0; i < 20 && !(await ev(`!!(window.MusicKit && MusicKit.getInstance && MusicKit.getInstance())`).catch(() => false)); i++) await sleep(500);
    return ev(`(async () => {
      const m = MusicKit.getInstance(); if (!m.isAuthorized) return { signedIn: false, items: [] };
      const items = []; let next = '/v1/me/library/playlists?limit=100';
      for (let n = 0; next && n < 5; n++) {
        const r = await m.api.music(next); const d = r.data || r;
        for (const p of d.data || []) { const a = p.attributes || {}; items.push({ source: 'apple', kind: 'playlist', id: p.id, title: a.name || 'Playlist',
          sub: 'Apple Music', art: a.artwork && a.artwork.url ? a.artwork.url.replace('{w}', '400').replace('{h}', '400') : '' }); }
        next = d.next || '';
      }
      return { signedIn: true, items };
    })()`, 20000);
  }
  async function musicKit() {
    for (let i = 0; i < 20; i++) { if (await ev(`!!(window.MusicKit && MusicKit.getInstance && MusicKit.getInstance())`).catch(() => false)) return true; await sleep(500); }
    return false;
  }
  async function signedIn() { return !!((await start()) && (await musicKit()) && await ev(`!!MusicKit.getInstance().isAuthorized`).catch(() => false)); }
  async function appleSearch(q) {
    if (!(await start()) || !(await musicKit())) return { error: error || 'Apple Music did not start.' };
    return ev(`(async () => {
      const m = MusicKit.getInstance(), sf = m.storefrontId || m.storefrontCountryCode || 'us';
      const r = await m.api.music('/v1/catalog/' + sf + '/search', { term: ${JSON.stringify(String(q || ''))}, types: 'songs,artists,albums,playlists', limit: 10 });
      const res = (r.data || r).results || {};
      const list = (k, kind) => ((res[k] || {}).data || []).map(x => { const a = x.attributes || {}; return { source: 'apple', kind, id: x.id, title: a.name || '',
        sub: kind === 'artist' ? '' : a.artistName || a.curatorName || '', art: a.artwork && a.artwork.url ? a.artwork.url.replace('{w}', '400').replace('{h}', '400') : '',
        duration: Math.round((a.durationInMillis || 0) / 1000) }; });
      return { top: null, songs: list('songs', 'song'), videos: [], artists: list('artists', 'artist'), albums: list('albums', 'album'), playlists: list('playlists', 'playlist') };
    })()`, 15000).catch(e => { log('music: apple search', e.message); return { error: 'Apple Music search did not work right now.' }; });
  }
  // Add to what's queued; with nothing loaded, just start it
  async function playLater(it) {
    if (!(await start()) || !(await musicKit())) return 0;
    const q = JSON.stringify({ [['song', 'album', 'playlist'].includes(it.kind) ? it.kind : 'song']: it.id });
    return ev(`(async () => { const m = MusicKit.getInstance();
      if (!m.nowPlayingItem) { await m.setQueue(Object.assign({ startPlaying: true }, ${q})); await m.play(); return 1; }
      await m.playLater(${q}); return (m.queue && m.queue.items && m.queue.items.length) || 1; })()`, 15000).catch(e => { log('music: apple queue', e.message); return 0; });
  }
  // Music mode: songs from your own library, shuffled
  async function playMyMix() {
    if (!(await signedIn())) return false;
    return ev(`(async () => { const m = MusicKit.getInstance();
      const get = async q => { const r = await m.api.music('/v1/me/library/songs', q); return r.data || r; };
      const total = ((await get({ limit: 1 })).meta || {}).total || 0;
      const d = await get({ limit: 100, offset: total > 100 ? Math.floor(Math.random() * (total - 100)) : 0 });
      const ids = (d.data || []).map(x => x.id); if (!ids.length) return false;
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
      await m.setQueue({ songs: ids, startPlaying: true }); await m.play(); return true; })()`, 20000).catch(async e => {
        const v = await info(true); if (v && v.playing) return true;      // slow to answer, but it is playing
        log('music: apple mix', e.message); return false;
      });
  }
  async function playPlaylist(it) {   // a playlist, album or song
    if (!(await start()) || !(await musicKit())) return false;
    const kind = it.kind === 'song' || it.kind === 'album' ? it.kind : 'playlist';
    const ok = await ev(`(async () => { const m = MusicKit.getInstance(); m.shuffleMode = ${it.shuffle ? 1 : 0}; try { m.autoplayEnabled = true; } catch (e) {} await m.setQueue({ ${kind}: ${JSON.stringify(it.id)}, startPlaying: true }); await m.play(); return true; })()`, 15000).catch(() => false);
    if (ok) { log('music: apple', kind, it.title); return true; }
    if (kind !== 'playlist' || !String(it.id).startsWith('p.')) return false;
    // Fallback: open the playlist's page and press play
    try { await conn.send('Page.navigate', { url: `https://music.apple.com/library/playlist/${encodeURIComponent(it.id)}` }); } catch { return false; }
    for (let i = 0; i < 20; i++) { await sleep(500); if (await ev(`(() => { const b = document.querySelector('[data-testid="play-button"], button.play-button, .action-buttons button'); if (b) { b.click(); return true; } return false; })()`).catch(() => false)) return true; }
    return false;
  }

  // ---------- Spotify: its web player is used directly (pages are opened in place, so the music keeps playing) ----------
  const js = v => JSON.stringify(v);
  const goto = p => ev(`(() => { if (location.pathname !== ${js(p)}) { history.pushState({}, '', ${js(p)}); dispatchEvent(new PopStateEvent('popstate')); } return true; })()`);
  async function waitFor(expr, tries = 24) {
    for (let i = 0; i < tries; i++) { const v = await ev(expr).catch(() => null); if (v && (!Array.isArray(v) || v.length)) return v; await sleep(500); }
    return null;
  }
  async function spSignedIn() {
    if (!(await start())) return false;
    return (await waitFor(`document.querySelector('[data-testid="login-button"]') ? 'no' : document.querySelector('[data-testid="user-widget-link"]') ? 'yes' : ''`)) === 'yes';
  }
  const SP_ROWS = `[...document.querySelectorAll('main [data-testid="tracklist-row"]')].slice(0, 10).map(r => {
    const play = [...r.querySelectorAll('button')].map(b => b.getAttribute('aria-label') || '').find(l => /^(Play|Pause) /.test(l));
    const t = r.querySelector('a[href*="/track/"]') || r.querySelector('div[dir="auto"]'), i = r.querySelector('img');
    return { source: 'spotify', kind: 'song', id: play ? location.pathname + '#' + play.replace(/^Pause /, 'Play ') : '', title: t ? t.textContent : '',
      sub: [...r.querySelectorAll('a[href*="/artist/"]')].map(a => a.textContent).join(', '), art: i ? i.src.replace('00004851', '0000b273') : '' }; }).filter(x => x.id && x.title)`;
  // A song is "<results page>#<its Play button's label>"; anything else is a page with its own big Play button
  const spRow = label => `[...document.querySelectorAll('main [data-testid="tracklist-row"]')].find(r => [...r.querySelectorAll('button')].some(b => (b.getAttribute('aria-label') || '').replace(/^Pause /, 'Play ') === ${js(label)}))`;
  const spSplit = id => { const k = id.indexOf('#'); return k < 0 ? [id, ''] : [id.slice(0, k), id.slice(k + 1)]; };
  const SP_CARDS = `(() => { const seen = new Set(), out = [];
    for (const a of document.querySelectorAll('main a[href^="/artist/"], main a[href^="/album/"], main a[href^="/playlist/"]')) {
      const id = a.getAttribute('href'), title = (a.textContent || '').trim(), card = a.closest('[data-encore-id="card"], [data-testid*="card"]'), i = card && card.querySelector('img');
      if (!title || !card || seen.has(id)) continue; seen.add(id);
      const under = card.querySelector('[id^="card-subtitle"]');
      out.push({ source: 'spotify', kind: id.split('/')[1], id, title, sub: under ? under.textContent : '', art: i ? i.src : '' });
    } return out; })()`;
  async function spSearch(q) {
    if (!(await start())) return { error: error || 'Spotify did not start.' };
    const at = '/search/' + encodeURIComponent(String(q || ''));
    try {
      await goto(at); await sleep(700);
      const cards = (await waitFor(SP_CARDS, 14)) || [];
      await goto(at + '/tracks'); await sleep(700);
      const songs = (await waitFor(SP_ROWS, 20)) || [];
      const of = k => cards.filter(c => c.kind === k).slice(0, 6);
      return { top: null, songs, videos: [], artists: of('artist'), albums: of('album'), playlists: of('playlist') };
    } catch (e) { log('music: spotify search', e.message); return { error: 'Spotify search did not work right now.' }; }
  }
  const SP_PLAYING = `(() => { const b = document.querySelector('[data-testid="control-button-playpause"]'); return !!b && /pause/i.test(b.getAttribute('aria-label') || ''); })()`;
  async function spPlay(it) {
    if (!(await start()) || !String(it.id || '').startsWith('/')) return false;
    const [page, label] = spSplit(it.id);
    try {
      await goto(page); await sleep(900);
      const pressed = await waitFor(label
        ? `(() => { const r = ${spRow(label)}; if (!r) return false; const b = [...r.querySelectorAll('button')].find(b => /^(Play|Pause) /.test(b.getAttribute('aria-label') || '')); if (/^Play /.test(b.getAttribute('aria-label'))) b.click(); return true; })()`
        : `(() => { const b = document.querySelector('main [data-testid="action-bar-row"] [data-testid="play-button"]'); if (!b) return false; if (!/pause/i.test(b.getAttribute('aria-label') || '')) b.click(); return true; })()`);
      if (!pressed) return false;
      if (it.shuffle) await ev(`(() => { const b = document.querySelector('[data-testid="control-button-shuffle"]'); if (b && b.getAttribute('aria-checked') !== 'true') b.click(); return true; })()`).catch(() => {});
      const ok = !!(await waitFor(SP_PLAYING, 16));
      log('music: spotify', ok ? 'playing' : 'did not start', it.title || page);
      return ok;
    } catch (e) { log('music: spotify play', e.message); return false; }
  }
  async function spLater(it) {
    if (!(await start()) || !String(it.id || '').startsWith('/')) return 0;
    if (!(await ev(SP_PLAYING).catch(() => false))) return (await spPlay(it)) ? 1 : 0;
    const [page, label] = spSplit(it.id);
    try {
      await goto(page); await sleep(900);
      const more = label ? `(${spRow(label)} || document.createElement('i')).querySelector('[data-testid="more-button"]')` : `document.querySelector('main [data-testid="action-bar-row"] [data-testid="more-button"]')`;
      if (!(await waitFor(`(() => { const b = ${more}; if (!b) return false; b.click(); return true; })()`))) return 0;
      return (await waitFor(`(() => { const m = [...document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] button')].find(e => /add to queue/i.test(e.textContent)); if (!m) return false; m.click(); return true; })()`, 8)) ? 1 : 0;
    } catch (e) { log('music: spotify queue', e.message); return 0; }
  }
  async function spLibrary() {
    if (!(await spSignedIn())) return { signedIn: false, items: [] };
    const liked = { source: 'spotify', kind: 'playlist', id: '/collection/tracks', title: 'Liked Songs', sub: 'Spotify', art: '' };
    const rows = (await waitFor(`[...document.querySelectorAll('[id^="listrow-title-spotify:playlist:"]')].map(t => {
      let box = t; for (let k = 0; k < 5 && box.parentElement && !box.querySelector('img'); k++) box = box.parentElement;
      const i = box.querySelector('img');
      return { source: 'spotify', kind: 'playlist', id: '/playlist/' + t.id.split(':').pop(), title: t.textContent.trim(), sub: 'Spotify', art: i ? i.src : '' }; })`, 10)) || [];
    return { signedIn: true, items: [liked, ...rows] };
  }
  const spMix = () => spPlay({ id: '/collection/tracks', title: 'Liked Songs', shuffle: true });

  const api = { start, check, info, cmd, search, play, enqueue, show, startSignIn, setService, stop, setPref, status, library, playPlaylist, signedIn, appleSearch, playLater, playMyMix, running: () => !!(conn && !conn.closed), shown: () => shown };
  // Spotify answers to the same names, so the room treats both the same way
  return service === 'spotify' ? { ...api, signedIn: spSignedIn, appleSearch: spSearch, playPlaylist: spPlay, playLater: spLater, playMyMix: spMix, library: spLibrary } : api;
};
