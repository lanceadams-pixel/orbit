// Orbit extras: play stats, favourites, game news, screenshots, Steam friends, daily play limits, quick resume (PS2).
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Orbit/3.0' };
const day = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

module.exports = function extras({ HOME, DATA, state, saveState, cfg, log, games }) {
  state.sessions = state.sessions || [];   // { id, day, mins, at }
  state.favs = state.favs || {};
  state.resumeFile = state.resumeFile || {};
  const SHOTS = path.join(DATA, 'screenshots');

  // ---------- Stats ----------
  const isApp = id => String(id).startsWith('media-');      // TV and video apps are not games
  const gamesOnly = o => Object.entries(o || {}).filter(([id]) => !isApp(id)).reduce((a, [, n]) => a + n, 0);
  function addSession(id, mins, since) {
    state.sessions.push({ id, day: day(since), mins: Math.round(mins * 10) / 10, at: since });
    if (state.sessions.length > 3000) state.sessions = state.sessions.slice(-3000);
  }
  function minutesToday() {
    const t = day();
    return state.sessions.filter(s => s.day === t && !isApp(s.id)).reduce((a, s) => a + s.mins, 0);   // games only: films don't use up the play limit
  }
  function stats() {
    const list = games();
    const title = id => (list.find(g => g.id === id) || {}).title || id;
    const listed = id => !id.startsWith('media-') && list.some(g => g.id === id);   // games only, and only ones we can name
    const total = gamesOnly(state.playtime);
    const most = Object.entries(state.playtime || {}).filter(([id]) => listed(id)).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, m]) => ({ id, title: title(id), mins: Math.round(m) }));
    const weekAgo = Date.now() - 7 * 864e5;
    const week = {}; let weekMins = 0; const days = new Set();
    for (const s of state.sessions) if (s.at >= weekAgo && !s.id.startsWith('media-')) { week[s.id] = (week[s.id] || 0) + s.mins; weekMins += s.mins; days.add(s.day); }
    const weekTop = Object.entries(week).filter(([id]) => listed(id)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, m]) => ({ id, title: title(id), mins: Math.round(m) }));
    // play streak: days in a row (ending today or yesterday) with a session
    const played = new Set(state.sessions.filter(s => !isApp(s.id)).map(s => s.day)); let streak = 0;
    for (let t = Date.now(); ; t -= 864e5) { if (played.has(day(t))) streak++; else if (streak || day(t) !== day()) break; }
    const plays = gamesOnly(state.plays);
    // trophies: milestones reached
    const trophies = [];
    const tr = (ok, name, desc) => trophies.push({ name, desc, got: !!ok });
    tr(plays >= 1, 'First launch', 'Start a game from Orbit');
    tr(total >= 600, 'Ten hours', 'Play for 10 hours in total');
    tr(total >= 3000, 'Fifty hours', 'Play for 50 hours in total');
    tr(Object.keys(state.playtime || {}).filter(id => !id.startsWith('media-')).length >= 10, 'Explorer', 'Play 10 different games');
    tr(streak >= 7, 'Week streak', 'Play 7 days in a row');
    tr(Object.keys(state.favs).length >= 5, 'Collector', 'Add 5 favourites');
    tr(fs.existsSync(SHOTS) && fs.readdirSync(SHOTS).length >= 10, 'Photographer', 'Take 10 screenshots');
    tr(most[0] && most[0].mins >= 1200, 'Devoted', 'Play one game for 20 hours');
    return { totalMins: Math.round(total), plays, most, weekMins: Math.round(weekMins), weekDays: days.size, weekTop, streak, todayMins: Math.round(minutesToday()), trophies, limit: (cfg().limits || {}).dailyMinutes || 0 };
  }

  // ---------- Favourites ----------
  function toggleFav(id) { if (state.favs[id]) delete state.favs[id]; else state.favs[id] = Date.now(); saveState(); return !!state.favs[id]; }

  // ---------- News (Steam games: patch notes and announcements, no key needed) ----------
  let news = { at: 0, items: [] };
  async function getNews() {
    if (Date.now() - news.at < 2 * 3600e3 && news.items.length) return news.items;
    const steam = games().filter(g => /^steam-\d+$/.test(g.id)).sort((a, b) => (state.lastPlayed[b.id] || 0) - (state.lastPlayed[a.id] || 0)).slice(0, 8);
    const items = [];
    await Promise.all(steam.map(async g => {
      try {
        const id = g.id.slice(6);
        const r = await fetch(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${id}&count=6&maxlength=300&format=json`, { headers: UA, signal: AbortSignal.timeout(12000) });
        const j = await r.json();
        for (const n of (j.appnews && j.appnews.newsitems) || []) {
          if (/[^\u0000-\u024F\u2000-\u206F\u2100-\u214F\u00AE\u2122]/.test(n.title)) continue;   // other languages' fan sites
          items.push({ id: g.id, game: g.title, title: n.title, url: n.url, date: n.date * 1000, text: String(n.contents || '').replace(/\[[^\]]+\]|<[^>]+>|\{STEAM_CLAN_IMAGE\}\S*/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 260), image: (g.gallery && g.gallery.shots && g.gallery.shots[0]) || (g.media && (g.media.hero || g.media.front)) || '' });
        }
      } catch {}
    }));
    items.sort((a, b) => b.date - a.date);
    if (items.length) news = { at: Date.now(), items: items.slice(0, 12) };
    return news.items;
  }

  // ---------- Screenshots ----------
  async function saveShot(png, id) {
    await fsp.mkdir(SHOTS, { recursive: true });
    const name = `${(id || 'orbit').replace(/[^\w-]/g, '')}_${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    await fsp.writeFile(path.join(SHOTS, name), png);
    log('screenshot', name);
    return name;
  }
  function shots() {
    try {
      return fs.readdirSync(SHOTS).filter(n => /\.png$/i.test(n)).map(n => ({ n, t: fs.statSync(path.join(SHOTS, n)).mtimeMs }))
        .sort((a, b) => b.t - a.t).slice(0, 40).map(({ n, t }) => ({ url: `/shots/${encodeURIComponent(n)}`, game: n.split('_')[0], at: t }));
    } catch { return []; }
  }

  // ---------- Steam friends (optional: config.json "steamApiKey" and "steamId") ----------
  let friends = { at: 0, list: [] };
  async function getFriends() {
    const { steamApiKey: key, steamId: sid } = cfg();
    if (!key || !sid) return { setup: false, list: [] };
    if (Date.now() - friends.at < 120e3) return { setup: true, list: friends.list };
    try {
      const fl = await (await fetch(`https://api.steampowered.com/ISteamUser/GetFriendList/v1/?key=${key}&steamid=${sid}&relationship=friend`, { headers: UA, signal: AbortSignal.timeout(12000) })).json();
      const ids = ((fl.friendslist || {}).friends || []).map(f => f.steamid).slice(0, 100);
      const ps = ids.length ? await (await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${key}&steamids=${ids.join(',')}`, { headers: UA, signal: AbortSignal.timeout(12000) })).json() : { response: { players: [] } };
      const STATES = ['Offline', 'Online', 'Busy', 'Away', 'Snooze', 'Looking to trade', 'Looking to play'];
      const list = ps.response.players.map(p => ({ name: p.personaname, avatar: p.avatarfull, game: p.gameextrainfo || '', status: p.gameextrainfo ? 'Playing' : STATES[p.personastate] || 'Offline', online: p.personastate > 0 }))
        .sort((a, b) => (!!b.game - !!a.game) || (b.online - a.online));
      friends = { at: Date.now(), list };
    } catch (e) { log('friends', e.message); }
    return { setup: true, list: friends.list };
  }

  // ---------- Quick resume for PS2 (PCSX2 saves a resume state when the game is closed) ----------
  function pcsx2Ini(exe) {
    const dir = path.dirname(exe);
    if (fs.existsSync(path.join(dir, 'portable.ini')) || fs.existsSync(path.join(dir, 'portable.txt'))) return path.join(dir, 'inis', 'PCSX2.ini');
    return path.join(process.env.USERPROFILE || '', 'Documents', 'PCSX2', 'inis', 'PCSX2.ini');
  }
  function enableResume(exe) {
    const ini = pcsx2Ini(exe);
    try {
      let t = fs.readFileSync(ini, 'utf8');
      if (/SaveStateOnShutdown\s*=\s*true/i.test(t)) return;
      if (/SaveStateOnShutdown\s*=/i.test(t)) t = t.replace(/SaveStateOnShutdown\s*=.*/i, 'SaveStateOnShutdown = true');
      else if (/^\[EmuCore\]\s*$/m.test(t)) t = t.replace(/^\[EmuCore\]\s*$/m, '[EmuCore]\r\nSaveStateOnShutdown = true');
      else t = t.trimEnd() + '\r\n\r\n[EmuCore]\r\nSaveStateOnShutdown = true\r\n';
      fs.writeFileSync(ini, t);
    } catch {}
  }
  function resumeArgs(game, emu) {
    if (game.platform !== 'ps2' || !/pcsx2/i.test(emu.exe) || cfg().quickResume === false) return null;
    enableResume(emu.exe);
    const f = state.resumeFile[game.id];
    return f && fs.existsSync(f) ? ['-resume'] : null;
  }
  function noteResume(game, emuExe, since) {
    if (game.platform !== 'ps2' || !/pcsx2/i.test(emuExe || '')) return;
    const dir = path.join(path.dirname(pcsx2Ini(emuExe)), '..', 'sstates');
    setTimeout(() => {
      try {
        const f = fs.readdirSync(dir).filter(n => /\.resume\.p2s$/i.test(n)).map(n => path.join(dir, n)).filter(p => fs.statSync(p).mtimeMs >= since).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
        if (f) { state.resumeFile[game.id] = f; saveState(); }
      } catch {}
    }, 4000);
  }

  return { addSession, minutesToday, stats, toggleFav, getNews, saveShot, shots, SHOTS, getFriends, resumeArgs, noteResume };
};
