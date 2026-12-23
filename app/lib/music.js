// The music room's engine. YouTube Music plays in Pear Desktop (open source, MIT: github.com/pear-devs/pear-desktop),
// kept hidden in the tray with its own sign-in folder (data\apps\pear-profile). Orbit drives it two ways:
//  - Pear's own control server (127.0.0.1 only, Orbit pre-approved): play/pause, skip, seek, volume, queue, fullscreen.
//  - The YouTube Music page inside it (local debugging link): what's playing, search, your playlists, the charts.
// Apple Music (your library playlists) still runs in its own hidden Edge window: see music-edge.js.
// Pear is downloaded once from its official GitHub release the first time the room needs it.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const cdp = require('./cdp');

const PEAR = { version: '3.12.1', asset: 'youtube-music-3.12.1-x64.nsis.7z' };
const API = 26538, DBG = 26539, CLIENT = 'orbit';

// ytRoot / appleRoot: whose sign-ins to use (a person's own folder, or DATA for the owner's). The player itself is shared.
const { writeJson, readJson } = require('./safe');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

module.exports = function music({ DATA, EDGE, LIB, log, onShow, ytRoot, appleRoot, spotifyRoot }) {
  const DIR = path.join(DATA, 'apps', 'pear'), EXE = path.join(DIR, 'YouTube Music.exe');
  const PROFILE = path.join(ytRoot || DATA, 'apps', 'pear-profile'), CFG = path.join(PROFILE, 'config.json');
  const PREFS = path.join(ytRoot || DATA, 'music.json');
  const load = readJson;
  const prefs = { apple: false, default: 'apple', ...load(PREFS, {}) }; delete prefs.service; delete prefs.viz;
  const savePrefs = () => { try { writeJson(PREFS, prefs, 1); } catch {} };
  const windowShown = s => { if (s === 'signin') shown = 'signin'; else if (!s && shown === 'signin') shown = ''; if (onShow) onShow(s); };
  const apple = require('./music-edge')({ DATA: appleRoot || DATA, EDGE, LIB, log, service: 'apple', onShow: windowShown });
  const spotify = require('./music-edge')({ DATA: spotifyRoot || DATA, EDGE, LIB, log, service: 'spotify', folder: 'spotify-room', onShow: windowShown });
  const others = { apple, spotify };                       // the services that play in their own hidden window
  const otherNow = () => others[active] && others[active].running() ? others[active] : null;
  // Only one service plays at a time
  async function quiet(except) {
    if (except !== 'yt' && conn && !conn.closed) await api('POST', 'pause').catch(() => {});
    for (const [id, e] of Object.entries(others)) if (id !== except && e.running()) await e.cmd('pause').catch(() => {});
  }

  let conn = null, token = '', signIn = null, starting = null, state = 'off', error = '', shown = '', active = 'yt', lastCheck = null, progress = '', stoppedAt = 0;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const recipes = () => { const over = load(path.join(DATA, 'music-recipes.json'), {}); return { ...(load(path.join(__dirname, 'music-recipes.json'), {}).ytmusic || {}), ...(over.ytmusic || {}) }; };
  const ps = cmd => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 20000 }, (e, out) => r(String(out || ''))));
  const killPear = () => ps(`Get-CimInstance Win32_Process | ? { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${DIR.replace(/'/g, "''")}', [StringComparison]::OrdinalIgnoreCase) } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`);
  const up = async (port, p) => { try { const r = await fetch(`http://127.0.0.1:${port}${p}`, { signal: AbortSignal.timeout(1500) }); return r.status < 500; } catch { return false; } };

  // ---------- Getting Pear (once) ----------
  async function install() {
    if (fs.existsSync(EXE)) return true;
    state = 'installing'; progress = 'Downloading the music player (about 130 MB)…'; log('music: downloading Pear Desktop', PEAR.version);
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = path.join(DATA, 'apps', 'pear-download.7z');
    const r = await fetch(`https://github.com/pear-devs/pear-desktop/releases/download/v${PEAR.version}/${PEAR.asset}`, { headers: { 'User-Agent': 'Orbit-Setup' } });
    if (!r.ok) throw new Error(`Download failed (${r.status}).`);
    const total = +r.headers.get('content-length') || 0; let got = 0;
    const count = new Transform({ transform(chunk, enc, cb) { got += chunk.length; if (total) progress = `Downloading the music player… ${Math.round(got / total * 100)}%`; cb(null, chunk); } });
    await pipeline(Readable.fromWeb(r.body), count, fs.createWriteStream(tmp));      // a lost connection or full disk is reported, not ignored
    if (total && got !== total) throw new Error('The download stopped half-way. Try again.');
    progress = 'Unpacking the music player…';
    await new Promise((ok, bad) => execFile('tar', ['-xf', tmp, '-C', DIR], { windowsHide: true, timeout: 300000 }, e => e ? bad(new Error('Unpacking failed.')) : ok()));
    try { fs.unlinkSync(tmp); } catch {}
    if (!fs.existsSync(EXE)) throw new Error('The music player did not unpack.');
    progress = ''; log('music: Pear Desktop installed');
    return true;
  }

  // Pear's settings: hidden in the tray, no self-updates, control server on this PC only with Orbit allowed
  function seed(forSignIn = false) {
    fs.mkdirSync(PROFILE, { recursive: true });
    const c = load(CFG, {});
    c.options = { ...(c.options || {}), tray: !forSignIn, appVisible: forSignIn, autoUpdates: false, resumeOnStart: false, removeUpgradeButton: true };
    c.plugins = c.plugins || {};
    const a = c.plugins['api-server'] || {};
    c.plugins['api-server'] = { ...a, enabled: true, hostname: '127.0.0.1', port: API, authStrategy: 'AUTH_AT_FIRST',
      secret: a.secret || require('crypto').randomBytes(16).toString('hex'), authorizedClients: [...new Set([...(a.authorizedClients || []), CLIENT])], useHttps: false };
    fs.writeFileSync(CFG, JSON.stringify(c, null, 2));
  }
  const launch = args => { const p = spawn(EXE, [`--user-data-dir=${PROFILE}`, ...args], { stdio: 'ignore', detached: true }); p.on('error', e => log('music: could not start', e.message)); p.unref(); return p; };

  // ---------- Starting / reconnecting ----------
  async function connectPage() {
    const list = await (await fetch(`http://127.0.0.1:${DBG}/json/list`, { signal: AbortSignal.timeout(4000) })).json();
    const t = list.find(x => x.type === 'page' && x.url.includes('music.youtube.com')); if (!t) return false;
    conn = await cdp.connect(t.webSocketDebuggerUrl);
    return true;
  }
  async function start() {
    if (conn && !conn.closed) return true;
    if (signIn && signIn.exitCode === null) { state = 'signin'; return false; }
    if (starting) return starting;
    starting = (async () => {
      error = ''; conn = null;      // the old, closed link must not count as "started" below
      try {
        await install();
        state = 'starting';
        if (!(await up(DBG, '/json/version'))) {
          await killPear();            // a Pear started some other way (no debugging link): restart it our way
          seed();
          launch([`--remote-debugging-port=${DBG}`, '--autoplay-policy=no-user-gesture-required']);
        }
        for (let i = 0; i < 80 && !(await up(DBG, '/json/version') && await up(API, '/auth/x')); i++) await sleep(250);
        for (let i = 0; i < 40; i++) { if (await connectPage().catch(() => false)) break; await sleep(500); }
        if (!conn) throw new Error('The music player did not start.');
        for (let i = 0; i < 30 && !(await ev(`!!document.querySelector('#movie_player') && !!window.ytcfg`).catch(() => false)); i++) await sleep(500);
        state = 'ready'; log('music: Pear ready');
        return true;
      } catch (e) { state = 'error'; error = e.message; progress = ''; log('music: start failed', e.message); return false; }
      finally { starting = null; }
    })();
    return starting;
  }
  async function ev(expr, ms = 8000) {
    if (!conn || conn.closed) throw new Error('not connected');
    return Promise.race([cdp.evaluate(conn, expr), sleep(ms).then(() => { throw new Error('timeout'); })]);
  }

  // Pear's control server
  async function api(method, p, body, retry = true) {
    if (!token) { const r = await fetch(`http://127.0.0.1:${API}/auth/${CLIENT}`, { method: 'POST', signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error('control server refused'); token = (await r.json()).accessToken; }
    const r = await fetch(`http://127.0.0.1:${API}/api/v1/${p}`, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    if ((r.status === 401 || r.status === 403) && retry) { token = ''; return api(method, p, body, false); }
    if (!r.ok) throw new Error(`${p}: ${r.status}`);
    const t = await r.text(); try { return t ? JSON.parse(t) : true; } catch { return true; }
  }

  // ---------- What's playing ----------
  async function info(quick = false) {
    const v = await current(quick);
    if (!stoppedAt) return v;
    if (v && v.playing && Date.now() - stoppedAt > 4000) { stoppedAt = 0; return v; }   // started again some other way
    return null;
  }
  async function current(quick = false) {
    if (otherNow()) return otherNow().info(quick);
    if (!conn || conn.closed) { if (quick) return null; if (!(await start())) return null; }
    for (const s of recipes().info || []) { try { const v = await ev(s.run, 4000); if (v && v.title) return v; } catch {} }
    return null;
  }

  async function cmd(action, arg) {
    if (['play', 'toggle', 'next', 'prev'].includes(action)) stoppedAt = 0;
    if (otherNow()) return otherNow().cmd(action, arg);
    if ((!conn || conn.closed) && !['play', 'toggle', 'next', 'prev'].includes(action)) return false;      // nothing is playing: don't start the player just to pause it
    if (!(await start())) return false;
    let v = (action === 'seekBy' || action === 'volumeBy') ? await current() : null;
    const calls = {
      toggle: () => api('POST', 'toggle-play'), play: () => api('POST', 'play'), pause: () => api('POST', 'pause'),
      next: () => api('POST', 'next'), prev: () => api('POST', 'previous'),
      seek: () => api('POST', 'seek-to', { seconds: Math.max(0, +arg || 0) }),
      seekBy: () => v && api('POST', 'seek-to', { seconds: Math.max(0, Math.min(v.duration || 1e9, v.position + (+arg || 0))) }),
      volume: () => api('POST', 'volume', { volume: Math.max(0, Math.min(100, +arg || 0)) }),
      volumeBy: () => api('POST', 'volume', { volume: Math.max(0, Math.min(100, (v ? v.volume : 50) + (+arg || 0))) })
    };
    if (!calls[action]) return false;
    if (action === 'volume' || action === 'volumeBy') {   // Pear 3.12's volume call answers but changes nothing: set it in the player
      const val = action === 'volume' ? +arg || 0 : (v ? v.volume : 50) + (+arg || 0), clamp = Math.max(0, Math.min(100, Math.round(val)));
      for (const s of recipes().volume || []) { try { if (await ev(s.run.replace(/\bARG\b/g, String(clamp)))) return true; } catch {} }
    }
    try { await calls[action](); return true; } catch (e) {
      // Pear's server didn't take it: press it in the page instead (the self-repairing recipes)
      log('music:', action, 'by control server failed:', e.message);
      if (action === 'toggle') v = await current(true);
      const r = recipes(), name = { toggle: v && v.playing ? 'pause' : 'play', seekBy: 'seek', volumeBy: 'volume', prev: 'prev' }[action] || action;
      for (const s of r[name] || []) { try { if (await ev(s.run.replace(/\bARG\b/g, JSON.stringify(+arg || 0)))) return true; } catch {} }
      return false;
    }
  }

  // ---------- YouTube Music's own data, asked from inside the page ----------
  // gl: the country to ask as (YouTube Music otherwise answers for wherever the PC is, e.g. Thailand); English text
  const yt = (endpoint, body, gl) => ev(`(async () => {
      const key = ytcfg.get('INNERTUBE_API_KEY'), ctx = JSON.parse(JSON.stringify(ytcfg.get('INNERTUBE_CONTEXT')));
      ${gl ? `ctx.client.gl = ${JSON.stringify(gl.toUpperCase())}; ctx.client.hl = 'en';` : ''}
      const r = await fetch('/youtubei/v1/${endpoint}?prettyPrint=false' + (key ? '&key=' + key : ''), { method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Youtube-Client-Name': '67', 'X-Youtube-Client-Version': ctx.client.clientVersion },
        body: JSON.stringify(Object.assign({ context: ctx }, ${JSON.stringify(body)})) });
      return r.ok ? await r.json() : { error: r.status };
    })()`, 15000).catch(e => ({ error: e.message }));
  const txt = o => !o ? '' : o.simpleText || (o.runs || []).map(r => r.text).join('');
  const thumb = o => { const t = (o && o.musicThumbnailRenderer && o.musicThumbnailRenderer.thumbnail && o.musicThumbnailRenderer.thumbnail.thumbnails) || (o && o.thumbnails) || []; return t.length ? t[t.length - 1].url : ''; };
  function find(o, key, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 14) return null;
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
      art: thumb(r.thumbnail || r.thumbnailRenderer), videoId: (r.playlistItemData && r.playlistItemData.videoId) || we.videoId || '',
      playlistId: wpe.playlistId || we.playlistId || '', browseId: (nav.browseEndpoint && nav.browseEndpoint.browseId) || '', duration: secs(parts[parts.length - 1]) };
    if (it.kind === 'album' || it.kind === 'playlist') it.videoId = '';
    return it;
  }
  function parseSearch(j) {
    const out = { top: null, songs: [], videos: [], artists: [], albums: [], playlists: [] };
    const walk = o => {
      if (!o || typeof o !== 'object') return;
      if (o.musicCardShelfRenderer) out.top = item(o.musicCardShelfRenderer, '');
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
  async function search(q, source) {
    if (others[source]) return others[source].appleSearch(q);
    if (!(await start())) return { error: error || 'The music player is not running.' };
    const j = await yt('search', { query: String(q || '') });
    if (!j || j.error) { log('music: search failed', j && j.error); return { error: 'Search did not work right now.' }; }
    const r = parseSearch(j);
    // YouTube Music fixes spelling ("kaneye west" → "Kanye West"); pass on what it actually searched
    const fixed = find(j, 'showingResultsForRenderer') || find(j, 'didYouMeanRenderer');
    if (fixed) r.corrected = txt(fixed.correctedQuery || fixed.correctedQueryEndpoint && fixed.correctedQuery) || '';
    return r;
  }

  // A spoken request ("play heartless by kanye west"): the result that best matches the words, real songs before
  // fan uploads. YouTube Music's own spelling fix is used for the matching.
  async function request(q) {
    // "X by Y" searches badly on YouTube Music; "X Y" well. A spelling fix is only suggested, so search it again.
    const plain = s => String(s || '').replace(/\s+by\s+/gi, ' ').replace(/\s+/g, ' ').trim();
    let r = await search(plain(q));
    if (!r || r.error) return { ok: false, error: (r && r.error) || 'Search failed.' };
    if (r.corrected && plain(r.corrected).toLowerCase() !== plain(q).toLowerCase()) {
      const r2 = await search(plain(r.corrected));
      if (r2 && !r2.error) r = { ...r2, corrected: r.corrected };
    }
    const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N} ]/gu, ' ');
    const STOP = ['by', 'the', 'a', 'song', 'feat', 'ft', 'and', 'of'];
    const want = [...new Set(norm(r.corrected || q).split(/\s+/).filter(w => w && !STOP.includes(w)))];
    // Words a letter or two apart count as the same ("weekend" / "weeknd", "shiran" / "sheeran")
    const lev = (a, b) => { const d = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };
    const near = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && lev(a, b) <= (Math.min(a.length, b.length) > 6 ? 2 : 1));
    const has = (list, w) => list.some(x => near(x, w));
    const JUNK = /lyrics?|cover|karaoke|slowed|reverb|sped ?up|\b8d\b|remix|reaction|\blive\b|instrumental|extended|bass ?boost|nightcore|pitched|1 ?hour|loop|tiktok|edit audio/i;
    let cands = [...(r.top && r.top.videoId ? [r.top] : []), ...r.songs.slice(0, 8), ...r.videos.slice(0, 5)];
    // The song's name in the title, the artist in the artist field (not just in a fan upload's title), real songs
    // first, YouTube Music's own top pick a little ahead, and a cost for extra words ("Extended HQ", "Glee cast")
    const score = c => {
      const tw = norm(c.title).split(/\s+/).filter(Boolean), ww = norm(String(c.sub || '').split(' · ')[0]).split(/\s+/).filter(Boolean);
      const artistWords = want.filter(w => w.length > 2 && has(ww, w));
      const need = want.filter(w => !artistWords.includes(w) && !has(ww, w));
      const cover = need.length ? need.filter(w => has(tw, w)).length / need.length : 0;
      const extra = tw.filter(w => !has(want, w) && !has(ww, w) && !STOP.includes(w) && !['official', 'video', 'audio', 'music', 'hd', 'mv', 'explicit'].includes(w)).length;
      // A cover: the asked-for artist is in the title in brackets, someone else sings it
      const coverOf = !artistWords.length && /\(([^)]+)\)|\[([^\]]+)\]/.test(c.title) && want.some(w => w.length > 3 && has(norm((c.title.match(/[\(\[]([^\)\]]+)[\)\]]/) || [])[1]).split(/\s+/), w));
      return cover * 10 + (artistWords.length ? 6 : 0) - (coverOf ? 5 : 0) + (c.kind === 'song' ? 3 : 0) + (c === r.top ? 1.5 : 0) + (/official/i.test(c.title) ? 1 : 0)
        - Math.min(extra, 6) * 0.6 - (cover < 0.5 ? 12 : 0) - (JUNK.test(c.title) && !JUNK.test(q) ? 8 : 0);
    };
    let ranked = cands.map(c => [score(c), c]).sort((a, b) => b[0] - a[0]);
    // No real song by the real artist yet: look the artist up by how YouTube Music spells it, then search again
    if (!ranked.length || ranked[0][0] < 15) {
      const names = [...new Set([...r.artists.map(a => a.title), ...cands.map(c => String(c.sub || '').split(' · ')[0])])];
      const artistName = names.find(n => { const nw = norm(n).split(/\s+/).filter(x => x.length > 2 && !STOP.includes(x)); return nw.length && nw.every(x => has(want, x)); });
      if (artistName) {
        const nw = norm(artistName).split(/\s+/), song = want.filter(w => !has(nw, w)).join(' ');
        const r3 = song && await search(song + ' ' + artistName);
        log('music: request retry', JSON.stringify(song + ' ' + artistName), r3 && r3.songs ? r3.songs.slice(0, 3).map(x => x.title + ' | ' + x.sub).join(' ;; ') : '');
        if (r3 && !r3.error) { cands = [...cands, ...(r3.top && r3.top.videoId ? [r3.top] : []), ...r3.songs.slice(0, 8), ...r3.videos.slice(0, 5)]; ranked = cands.map(c => [score(c), c]).sort((a, b) => b[0] - a[0]); }
      }
    }
    log('music: request', JSON.stringify(q), '->', ranked.slice(0, 3).map(([s, c]) => `${s.toFixed(1)} ${c.title} | ${c.sub}`).join(' ;; '));
    const pick = (ranked[0] && ranked[0][1]) || (r.top && r.top.playlistId && r.top);    if (!pick) return { ok: false, error: 'Nothing found.' };

    // Did the best result really have the song's name in it? "I Like It by Kanye West" has no such song, and
    // YouTube Music then offers his top hit (Good Life). Don't play that: suggest the closest real title instead.
    const artistOf = c => norm(String(c.sub || '').split(' · ')[0]).split(/\s+/).filter(Boolean);
    const nameWords = names => { const all = names.flatMap(n => norm(n).split(/\s+/)); return want.filter(w => w.length > 2 && has(all, w)); };
    const artistNames = [...new Set([...r.artists.map(a => a.title), ...(r.top && r.top.kind === 'artist' ? [r.top.title] : []), ...cands.map(c => String(c.sub || '').split(' · ')[0])])]
      .filter(n => { const nw = norm(n).split(/\s+/).filter(x => x.length > 2 && !STOP.includes(x)); return nw.length && nw.every(x => has(want, x)); });
    const songWords = want.filter(w => !nameWords(artistNames).includes(w));
    const titleCover = c => { const tw = norm(c.title).split(/\s+/).filter(Boolean); return songWords.length ? songWords.filter(w => has(tw, w)).length / songWords.length : 1; };
    if (songWords.length && pick.videoId && titleCover(pick) < 0.5 && !(artistOf(pick).length && songWords.every(w => has(artistOf(pick), w)))) {
      const suggest = await closest(songWords.join(' '), artistNames[0] || '', r).catch(e => { log('music: suggest failed', e.message); return null; });
      log('music: no song called', JSON.stringify(songWords.join(' ')), artistNames[0] ? 'by ' + artistNames[0] : '', '-> suggest', suggest ? `${suggest.title} | ${suggest.sub}` : 'nothing');
      return { ok: false, notFound: true, error: `Couldn't find ${q}.`, song: songWords.join(' '), artist: artistNames[0] || '',
        suggest: suggest ? { title: suggest.title, artist: String(suggest.sub || '').split(' · ')[0], item: suggest } : null };
    }
    return { ok: await play(pick), title: pick.title, artist: pick.sub, kind: pick.kind, corrected: r.corrected || '' };
  }

  // The real song nearest to a title that doesn't exist: first among the artist's own songs ("I Like It" by Kanye
  // → "I Love It"), then any song with that exact name ("I Like It" → Cardi B).
  async function closest(song, artist, r) {
    const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
    const bare = t => norm(String(t || '').replace(/[\(\[].*?[\)\]]/g, ' ').replace(/\b(feat|ft)\b.*$/i, ' '));
    const lev = (a, b) => { const d = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };
    const sim = (a, b) => { a = norm(a); b = bare(b); return a && b ? 1 - lev(a, b) / Math.max(a.length, b.length) : 0; };
    const best = (list, min) => list.filter(c => c.videoId).map(c => [sim(song, c.title), c]).filter(([s]) => s >= min).sort((a, b) => b[0] - a[0])[0];
    if (artist) {
      // The artist's page → "Top songs" → See all (their whole catalogue, about 100 songs)
      let a = [...r.artists, ...(r.top && r.top.kind === 'artist' ? [r.top] : [])].find(x => norm(x.title) === norm(artist) && x.browseId);
      if (!a) { const s = await search(artist); a = s && !s.error && [...(s.top && s.top.kind === 'artist' ? [s.top] : []), ...s.artists].find(x => norm(x.title) === norm(artist) && x.browseId); }
      if (a) {
        const page = await yt('browse', { browseId: a.browseId });
        const shelves = [], rows = [];
        const walk = (o, d = 0) => { if (!o || typeof o !== 'object' || d > 22) return; if (o.musicShelfRenderer) shelves.push(o.musicShelfRenderer); if (o.musicResponsiveListItemRenderer) rows.push(o.musicResponsiveListItemRenderer); for (const k in o) walk(o[k], d + 1); };
        walk(page);
        const sh = shelves[0], more = sh && (find(sh.bottomEndpoint, 'browseId') || find(sh.title, 'browseId'));
        let songs = rows.map(x => item(x, 'song'));
        if (more) { const all = await yt('browse', { browseId: more }); rows.length = 0; walk(all); songs = rows.map(x => item(x, 'song')).concat(songs); }
        songs.forEach(s => { if (!s.sub) s.sub = artist; });
        const hit = best(songs, 0.6);
        if (hit) return hit[1];
      }
    }
    const s = await search(song);
    const hit = s && !s.error && best([...(s.top && s.top.videoId ? [s.top] : []), ...s.songs.slice(0, 6)], 0.85);
    return hit ? hit[1] : null;
  }

  // Your playlists: YouTube Music library + Apple Music library
  async function library() {
    const out = { yt: [], apple: [], signedIn: false, appleOn: prefs.apple };
    if (await start()) {
      out.signedIn = !!(await ev(recipes().signedIn || 'false').catch(() => false));
      if (out.signedIn) {
        const j = await yt('browse', { browseId: 'FEmusic_liked_playlists' });
        const seen = new Set();
        const walk = o => {
          if (!o || typeof o !== 'object') return;
          const r = o.musicTwoRowItemRenderer || o.musicResponsiveListItemRenderer;
          if (r) {
            const nav = (r.navigationEndpoint && r.navigationEndpoint.browseEndpoint) || (find(r.title, 'browseEndpoint') || {});
            const bid = nav.browseId || '', wpe = find(r, 'watchPlaylistEndpoint') || {};
            const pid = wpe.playlistId || (bid.startsWith('VL') ? bid.slice(2) : '');
            const title = txt(r.title) || (r.flexColumns ? item(r).title : '');
            if (pid && !seen.has(pid) && !/^new playlist$/i.test(title)) { seen.add(pid); out.yt.push({ source: 'yt', kind: 'playlist', title, sub: txt(r.subtitle) || (r.flexColumns ? item(r).sub : ''), art: thumb(r.thumbnailRenderer || r.thumbnail), playlistId: pid }); }
            return;
          }
          for (const k in o) walk(o[k]);
        };
        if (j && !j.error) walk(j);
        if (!seen.has('LM')) out.yt.unshift({ source: 'yt', kind: 'playlist', title: 'Liked music', sub: 'Auto playlist', art: '', playlistId: 'LM' });
      }
    }
    for (const [id, e] of Object.entries(others)) {
      if (!prefs[id]) continue;
      const a = await e.library().catch(err => ({ error: err.message }));
      out[id] = (a && a.items) || []; out[id + 'SignedIn'] = !!(a && a.signedIn); out[id + 'On'] = true;
      if (a && a.error) out[id + 'Error'] = a.error;
    }
    return out;
  }

  // Charts come from the country picked in "Charts from" (US unless changed): us, gb, zz (= Global), th
  const CHARTS = { us: 'United States', gb: 'UK', zz: 'Global', th: 'Thailand' };
  const chartCC = c => CHARTS[String(c || '').toLowerCase()] ? String(c).toLowerCase() : (CHARTS[prefs.charts] ? prefs.charts : 'us');

  // Top songs: YouTube Music charts, and Apple Music's public most-played chart (played through YouTube Music)
  async function top(country) {
    const cc = chartCC(country);
    const out = { yt: [], apple: [], country: cc, countryName: CHARTS[cc], countries: CHARTS };
    if (await start()) {
      // The charts page lists chart playlists ("Top songs", "Top music videos"…); the songs come from the first one
      const j = await yt('browse', { browseId: 'FEmusic_charts', formData: { selectedValues: [cc.toUpperCase()] } }, cc === 'zz' ? 'us' : cc);
      const charts = [];
      const walk = o => {
        if (!o || typeof o !== 'object') return;
        if (o.musicTwoRowItemRenderer) {
          const r = o.musicTwoRowItemRenderer, bid = (find(r.navigationEndpoint, 'browseEndpoint') || {}).browseId || '';
          const pid = (find(r, 'watchPlaylistEndpoint') || {}).playlistId || (bid.startsWith('VL') ? bid.slice(2) : '');
          if (pid) charts.push({ source: 'yt', kind: 'playlist', title: txt(r.title), sub: txt(r.subtitle), art: thumb(r.thumbnailRenderer), playlistId: pid });
          return;
        }
        for (const k in o) walk(o[k]);
      };
      if (j && !j.error) walk(j);
      out.charts = charts;
      // The closest to "top songs": a songs chart if there is one, else the top 100 music videos (not live shows)
      const first = [/top.*songs/i, /top 100 music videos/i, /daily top music videos/i, /top.*music videos/i, /trending/i].map(re => charts.find(c => re.test(c.title))).find(Boolean) || charts[0];
      if (first) {
        const p = await yt('browse', { browseId: 'VL' + first.playlistId }, cc === 'zz' ? 'us' : cc);
        const w2 = o => {
          if (!o || typeof o !== 'object' || out.yt.length >= 50) return;
          if (o.musicResponsiveListItemRenderer) { const it = item(o.musicResponsiveListItemRenderer, 'song'); if (it.videoId && !out.yt.some(x => x.videoId === it.videoId)) out.yt.push({ ...it, source: 'yt', playlistId: first.playlistId }); return; }
          for (const k in o) w2(o[k]);
        };
        if (p && !p.error) w2(p);
        out.ytChart = first.title;
      }
    }
    for (const ac of [...new Set([cc === 'zz' ? 'us' : cc, 'us'])]) {   // Apple has no global chart: the US one stands in
      try {
        const r = await fetch(`https://rss.marketingtools.apple.com/api/v2/${ac}/music/most-played/50/songs.json`, { headers: { 'User-Agent': 'Orbit-MusicRoom/1.0' }, signal: AbortSignal.timeout(8000) });
        if (!r.ok) continue;
        const d = await r.json();
        out.apple = (d.feed && d.feed.results || []).map(s => ({ id: s.id, source: 'chart', kind: 'song', title: s.name, sub: s.artistName, art: String(s.artworkUrl100 || '').replace('100x100', '400x400'), lookup: `${s.name} ${s.artistName}` }));
        out.appleCountry = ac; break;
      } catch {}
    }
    return out;
  }

  // One YouTube Music item from a carousel card (mix, playlist, album, artist or song)
  function card(r) {
    if (r.flexColumns) { const it = { ...item(r), source: 'yt' }; if (it.videoId && /^RD/.test(it.playlistId)) it.kind = 'mix'; return it; }
    const we = find(r, 'watchEndpoint') || {}, wpe = find(r, 'watchPlaylistEndpoint') || {};
    const bid = (find(r.navigationEndpoint, 'browseEndpoint') || {}).browseId || '';
    const it = { source: 'yt', title: txt(r.title), sub: txt(r.subtitle).replace(/\s*•\s*/g, ' · '), art: thumb(r.thumbnailRenderer),
      videoId: we.videoId || '', playlistId: wpe.playlistId || we.playlistId || (bid.startsWith('VL') ? bid.slice(2) : ''), browseId: bid };
    // a "song mix" is a radio that starts with that song: keep both, so it plays the song and carries on
    it.kind = bid.startsWith('UC') ? 'artist' : bid.startsWith('MPRE') ? 'album' : it.videoId && /^RD/.test(we.playlistId || '') ? 'mix' : it.videoId && !wpe.playlistId ? 'song' : 'playlist';
    if (it.kind !== 'song' && it.kind !== 'mix') it.videoId = '';
    return it;
  }
  // The carousels on a YouTube Music page: [{ title, items }]
  function shelves(j) {
    const out = [];
    const walk = (o, d = 0) => {
      if (!o || typeof o !== 'object' || d > 24) return;
      const s = o.musicCarouselShelfRenderer || o.musicImmersiveCarouselShelfRenderer;
      if (s) {
        const h = s.header && (s.header.musicCarouselShelfBasicHeaderRenderer || s.header.musicImmersiveCarouselShelfBasicHeaderRenderer) || {};
        const items = (s.contents || []).map(c => c.musicTwoRowItemRenderer || c.musicResponsiveListItemRenderer).filter(Boolean).map(card).filter(x => x.title);
        if (items.length) out.push({ title: txt(h.title), items });
        return;
      }
      for (const k in o) walk(o[k], d + 1);
    };
    walk(j);
    return out;
  }
  // For you: YouTube Music's own home page (your mixes and quick picks when signed in), asked as the charts country
  async function forYou(country) {
    if (!(await start())) return { shelves: [], error: error || 'The music player is not running.' };
    const cc = chartCC(country), j = await yt('browse', { browseId: 'FEmusic_home' }, cc === 'zz' ? 'us' : cc);
    if (!j || j.error) return { shelves: [], error: 'For you did not load.' };
    return { shelves: shelves(j).slice(0, 8), signedIn: !!(await ev(recipes().signedIn || 'false').catch(() => false)) };
  }
  // Artists like this one ("Fans might also like" on their YouTube Music page)
  async function related(name) {
    if (!name || !(await start())) return { artist: name, items: [] };
    const low = s => String(s || '').toLowerCase().trim();
    const s = await search(name);
    const a = s && !s.error && [...(s.top && s.top.kind === 'artist' ? [s.top] : []), ...(s.artists || [])].find(x => x.browseId && low(x.title) === low(name))
      || (s && s.artists && s.artists[0]);
    if (!a || !a.browseId) return { artist: name, items: [] };
    const page = await yt('browse', { browseId: a.browseId }, chartCC() === 'zz' ? 'us' : chartCC());
    const sh = shelves(page).find(x => /fans might also like|similar|related/i.test(x.title));
    return { artist: a.title || name, photo: a.art || '', items: sh ? sh.items.filter(x => x.kind === 'artist').slice(0, 12) : [] };
  }
  // The next few songs in YouTube Music's queue (empty when Apple Music or Spotify is playing)
  async function upNext() {
    if (otherNow() || !conn || conn.closed) return { items: [] };
    const q = await api('GET', 'queue').catch(() => null);
    const rows = [];
    const walk = (o, d = 0) => { if (!o || typeof o !== 'object' || d > 12) return; if (o.playlistPanelVideoRenderer) { rows.push(o.playlistPanelVideoRenderer); return; } for (const k in o) walk(o[k], d + 1); };
    walk(q);
    const at = rows.findIndex(r => r.selected);
    return { items: rows.slice(at + 1, at + 21).map(r => { const w = find(r.navigationEndpoint, 'watchEndpoint') || {};
      return { source: 'yt', kind: 'song', title: txt(r.title), sub: txt(r.shortBylineText), art: thumb(r.thumbnail), videoId: r.videoId || w.videoId || '', playlistId: w.playlistId || '' }; }) };
  }

  // ---------- Playing something ----------
  async function play(it) {
    if (!it) return false;
    if (process.env.ORBIT_MUSIC_DRY) { log('music: (dry run) would play', it.title, '|', it.sub); return true; }   // tests only
    stoppedAt = 0;
    const onOther = async (id, x) => {
      await quiet(id);
      const ok = await others[id].playPlaylist(x); if (ok) active = id; return ok;
    };
    if (others[it.source]) return onOther(it.source, it);           // Apple songs play through useApple() below
    if (it.lookup && it.via === 'apple' && it.id && await onOther('apple', { ...it, source: 'apple', kind: 'song' })) return true;
    if (it.lookup && it.via === 'spotify') { const r = await spotify.appleSearch(it.lookup); const s = r && r.songs && r.songs[0]; if (s && await onOther('spotify', s)) return true; }
    if (it.lookup && !it.videoId) {   // a chart song: find it on YouTube Music
      const r = await search(it.lookup); const s = r && r.songs && (r.songs[0] || (r.top && r.top.videoId && r.top) || r.videos[0]);
      if (!s) return false; it = { ...s };
    }
    if (!(await start())) return false;
    if (active !== 'yt') { await quiet('yt'); active = 'yt'; }
    let ep = null;
    if (it.videoId) ep = { watchEndpoint: { videoId: it.videoId, ...(it.playlistId ? { playlistId: it.playlistId } : {}) } };
    else if (it.playlistId) ep = { watchPlaylistEndpoint: { playlistId: it.playlistId, ...(it.shuffle ? { params: 'wAEB8gECGAE%3D' } : {}) } };
    else if (it.browseId) ep = { browseEndpoint: { browseId: it.browseId } };
    if (!ep) return false;
    const before = await ev(`(document.querySelector('#movie_player').getVideoData() || {}).video_id || ''`).catch(() => '');
    // In-app navigation (no page reload), like clicking it in YouTube Music
    await ev(`(() => { document.querySelector('ytmusic-app').dispatchEvent(new CustomEvent('yt-navigate', { bubbles: true, composed: true, detail: { endpoint: ${JSON.stringify(ep)} } })); return true; })()`).catch(() => {});
    if (ep.browseEndpoint) {   // album page: press its play button
      for (let i = 0; i < 20; i++) { await sleep(500); if (await ev(`(() => { const b = document.querySelector('ytmusic-responsive-header-renderer ytmusic-play-button-renderer, ytmusic-detail-header-renderer ytmusic-play-button-renderer, #play-button'); if (b) { b.click(); return true; } return false; })()`).catch(() => false)) break; }
    } else if (it.videoId) {
      let ok = false; for (let i = 0; i < 12 && !ok; i++) { await sleep(500); ok = (await ev(`(document.querySelector('#movie_player').getVideoData() || {}).video_id || ''`).catch(() => '')) === it.videoId; }
      if (!ok && before !== it.videoId) {   // fallback: load the page for it
        await conn.send('Page.navigate', { url: `https://music.youtube.com/watch?v=${encodeURIComponent(it.videoId)}${it.playlistId ? '&list=' + encodeURIComponent(it.playlistId) : ''}` }).catch(() => {});
      }
    }
    log('music: play', it.kind || '', it.title || '');
    return true;
  }
  // Add to the queue of whichever player is in use; 0 means it wasn't added
  async function enqueue(it) {
    if (!it) return 0;
    const words = `${it.title} ${String(it.sub || '').split(' · ')[0]}`;
    if (otherNow()) {
      const e = otherNow();
      let a = it.source === active ? it : active === 'apple' && it.source === 'chart' && it.id ? { ...it, kind: 'song' } : null;
      if (!a) { const r = await e.appleSearch(words); a = r && r.songs && r.songs[0]; }
      if (!a || !a.id) return 0;
      stoppedAt = 0;
      return e.playLater(a);
    }
    if (others[it.source] || (it.lookup && !it.videoId)) {   // find it on YouTube Music first
      const r = await search(it.lookup || words); it = r && r.songs && (r.songs[0] || r.videos[0]);
    }
    if (!it || !it.videoId) return 0;
    if (!(await start())) return 0;
    if (!(await api('POST', 'queue', { videoId: it.videoId, insertPosition: 'INSERT_AT_END' }).then(() => true).catch(e => { log('music: queue', e.message); return false; }))) return 0;
    const q = await api('GET', 'queue').catch(() => null);
    return (q && q.items && q.items.length) || 1;
  }

  // ---------- Showing Pear's window (music video, or YouTube Music itself) ----------
  async function show(what) {
    if (!what) {
      if (others[shown]) await others[shown].show('').catch(() => {});
      else if (conn && !conn.closed) { await api('POST', 'fullscreen', { state: false }).catch(() => {}); await ev(`window.close(), true`).catch(() => {}); }
      shown = ''; if (onShow) onShow(''); return true;
    }
    if (otherNow()) { await otherNow().show('site'); shown = active; return true; }
    if (!(await start())) return false;
    if (what === 'video') {
      const v = await info();
      if (v && !v.videoOn) {
        if (v.hasVideo) { for (const s of recipes().videoMode || []) { try { if (await ev(s.run)) break; } catch {} } }
        else {   // this song has no video in YouTube Music: find its official music video
          const r = await search(`${v.title} ${v.artist} official video`);
          const low = s => String(s || '').toLowerCase(), main = low(v.title).replace(/\s*[\(\[].*$/, '').trim(), who = low(v.artist).split(/,|&| feat| x /)[0].trim();
          const score = x => (low(x.sub).includes(who) || low(x.title).includes(who) ? 4 : 0) + (low(x.title).includes(main) ? 2 : 0)
            + (/official (music )?video|\(official\)|\bmv\b/i.test(x.title) ? 3 : 0) - (/remake|cover|live|lyrics?|reaction|karaoke|slowed|remix|\bsub\b|sub\.|subtitulad|legendad|letra|tradu|mmv|amv|fan ?made/i.test(x.title) ? 4 : 0);
          const cands = [...(r && r.top && r.top.kind === 'video' && r.top.videoId ? [r.top] : []), ...((r && r.videos) || [])];
          const vid = cands.map(x => [score(x), x]).sort((a, b) => b[0] - a[0]).map(x => x[1])[0];
          if (vid) { await play(vid); await sleep(2000); }
        }
      }
    }
    launch([]);                     // a second start just brings Pear's window to the front
    await sleep(1200);
    if (what === 'video') await api('POST', 'fullscreen', { state: true }).catch(() => {});
    shown = what; if (onShow) onShow(shown);
    return true;
  }

  // ---------- Sign-in, stop ----------
  // Google won't sign in while the debugging link is on, so Pear opens normally (visible) once; close it when done.
  async function startSignIn(which = 'yt') {
    if (others[which]) { prefs[which] = true; savePrefs(); return others[which].startSignIn(); }
    try { await install(); } catch (e) { return { ok: false, error: e.message }; }
    if (conn) { try { conn.close(); } catch {} conn = null; }
    await killPear(); seed(true);
    signIn = launch(['--start-maximized']); state = 'signin'; shown = 'signin';
    if (onShow) onShow('signin');
    signIn.on('exit', async () => {
      signIn = null; shown = ''; state = 'off'; log('music: sign-in window closed');
      await killPear(); seed(false);
      if (onShow) onShow('');
      start().then(() => check()).catch(() => {});
    });
    log('music: sign-in opened (YouTube Music)');
    return { ok: true };
  }
  async function check() {
    if (!(await start())) return { ok: false, state, error, progress };
    const signedIn = !!(await ev(recipes().signedIn || 'false').catch(() => false));
    lastCheck = { at: Date.now(), signedIn, appleOn: prefs.apple, broken: [] };
    return { ok: true, service: 'ytmusic', ...lastCheck };
  }
  async function stop() {
    stoppedAt = Date.now();
    if (shown) await show('').catch(() => {});
    if (conn && !conn.closed) await api('POST', 'pause').catch(() => {});
    for (const e of Object.values(others)) if (e.running()) await e.cmd('pause').catch(() => {});
    log('music: stopped'); return { ok: true };
  }
  // Songs asked for by voice: plays Apple Music in the room's own engine (never the separate Apple Music app): get it ready,
  // then mark it as the player in use so the room shows it and pause/next control it.
  async function prepareApple() {
    if (!(await apple.start())) return { ok: false, error: apple.status().error || 'Apple Music did not start.' };
    const profile = path.join(appleRoot || DATA, 'apps', 'music');
    return { ok: true, profile };
  }
  async function useApple() {
    if (conn && !conn.closed) await api('POST', 'pause').catch(() => {});
    active = 'apple'; stoppedAt = 0; if (!prefs.apple) { prefs.apple = true; savePrefs(); }
    return { ok: true };
  }
  async function setService() { return { ok: true, service: 'ytmusic' }; }
  function setPref(k, v) {
    if (others[k]) prefs[k] = !!v; else if (k === 'default' && ['apple', 'ytmusic', 'spotify'].includes(v)) prefs.default = v;
    else if (k === 'charts' && CHARTS[v]) prefs.charts = v; else return prefs;
    savePrefs(); return prefs;
  }
  // Switching the room to Apple Music or Spotify: say whether it needs a sign-in (only then does its window open)
  async function useSource(source) {
    if (!others[source]) return { ok: true, signedIn: true };
    if (!prefs[source]) { prefs[source] = true; savePrefs(); }
    if (process.env.ORBIT_MUSIC_DRY) return { ok: true, signedIn: true };
    return { ok: true, signedIn: await others[source].signedIn() };
  }
  async function myMix(source) {
    const id = others[source] ? source : 'apple';
    if (process.env.ORBIT_MUSIC_DRY) return { ok: true };
    await quiet(id);
    const ok = await others[id].playMyMix(); if (ok) { active = id; stoppedAt = 0; } return { ok };
  }
  function status() {
    return { state: conn && !conn.closed ? 'ready' : signIn ? 'signin' : state, error, progress, service: 'ytmusic', active, prefs, shown, stopped: !!stoppedAt, check: lastCheck,
      services: [{ id: 'ytmusic', name: 'YouTube Music', search: true }] };
  }
  const running = () => others[active] ? others[active].running() : !!(conn && !conn.closed);
  return { start, check, info, cmd, search, request, library, top, forYou, related, upNext, play, enqueue, show, startSignIn, setService, stop, setPref, status, running, prepareApple, useApple, useSource, myMix, shown: () => shown };
};
