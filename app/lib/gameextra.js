// Extra things shown in a game's options: achievements (Steam, RetroAchievements), fixes & tips (PCGamingWiki),
// and the controls picture you pick. Keys are free and added by you in Settings › Game extras; nothing is sent
// without one. HowLongToBeat has a bot check in front of its site, so Orbit only opens its page for you.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFileSync } = require('child_process');

const RA_CONSOLE = { gb: 4, gbc: 6, gba: 5, nes: 7, snes: 3, n64: 2, nds: 18, gc: 16, wii: 19, ps1: 12, ps2: 21, psp: 41 };
const UA = { 'User-Agent': 'Orbit/3.13 (game launcher on a home PC)' };

module.exports = function gameextra({ MEDIA, cfg, log }) {
  const cache = new Map();   // key → { at, v }
  const remember = async (key, ms, fn) => {
    const c = cache.get(key); if (c && Date.now() - c.at < ms) return c.v;
    const v = await fn(); cache.set(key, { at: Date.now(), v }); return v;
  };
  const getJson = async u => { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  const norm = s => String(s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/^the\s+|,\s*the$/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

  // ---------- Steam: the signed-in Steam user is read from Steam's own files on this PC ----------
  function steamId() {
    if (cfg().steamId) return cfg().steamId;
    try {
      const txt = fs.readFileSync(path.join(require('./steam').steamDir(), 'config', 'loginusers.vdf'), 'utf8');
      const users = [...txt.matchAll(/"(\d{17})"\s*\{([^}]*)\}/g)];
      const recent = users.find(u => /"MostRecent"\s*"1"/.test(u[2])) || users[0];
      return recent ? recent[1] : null;
    } catch { return null; }
  }
  async function steamAch(appid) {
    const key = cfg().steamApiKey;
    if (!key) return { from: 'Steam', note: 'Add your free Steam Web API key in Settings › Game extras to see achievements.' };
    const sid = steamId();
    const base = 'https://api.steampowered.com';
    const [schema, mine, glob] = await Promise.all([
      getJson(`${base}/ISteamUserStats/GetSchemaForGame/v2/?key=${key}&appid=${appid}&l=english`).catch(() => null),
      sid ? getJson(`${base}/ISteamUserStats/GetPlayerAchievements/v1/?key=${key}&steamid=${sid}&appid=${appid}`).catch(() => null) : null,
      getJson(`${base}/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid=${appid}`).catch(() => null)]);
    const defs = (((schema || {}).game || {}).availableGameStats || {}).achievements || [];
    if (!defs.length) return null;
    const got = new Set((((mine || {}).playerstats || {}).achievements || []).filter(a => a.achieved).map(a => a.apiname));
    const pct = {}; for (const a of (((glob || {}).achievementpercentages || {}).achievements || [])) pct[a.name] = Math.round(+a.percent * 10) / 10;
    const list = defs.map(d => ({ name: d.displayName, desc: d.description || '', icon: got.has(d.name) ? d.icon : d.icongray, done: got.has(d.name), pct: pct[d.name] }))
      .sort((a, b) => (b.done - a.done) || ((b.pct || 0) - (a.pct || 0)));
    return { from: 'Steam', done: got.size, total: defs.length, list, note: sid ? '' : 'Sign in to Steam on this PC to see which ones you have.' };
  }

  // ---------- RetroAchievements: matched by name in the console's list ----------
  async function raAch(g) {
    const c = cfg(), con = RA_CONSOLE[g.platform];
    if (!con) return null;
    if (!c.raUser || !c.raKey) return { from: 'RetroAchievements', note: 'Add your free RetroAchievements name and Web API key in Settings › Game extras.' };
    const auth = `z=${encodeURIComponent(c.raUser)}&y=${encodeURIComponent(c.raKey)}`;
    const games = await remember('ra-list-' + con, 24 * 3600e3, () => getJson(`https://retroachievements.org/API/API_GetGameList.php?${auth}&i=${con}&f=1`));      // (a failed try isn't remembered: the list is asked for again next time)
    const want = norm(g.origTitle || g.title);
    const hit = (games || []).find(x => norm(x.Title) === want) || (want.length >= 3 && (games || []).find(x => { const t = norm(x.Title); return t.length >= 3 && (t.startsWith(want) || want.startsWith(t + ' ')); }));
    if (!hit) return { from: 'RetroAchievements', note: 'RetroAchievements has no set for this game (or it has another name there).' };
    const d = await getJson(`https://retroachievements.org/API/API_GetGameInfoAndUserProgress.php?${auth}&u=${encodeURIComponent(c.raUser)}&g=${hit.ID}`);
    const list = Object.values(d.Achievements || {}).map(a => ({ name: a.Title, desc: a.Description, icon: `https://media.retroachievements.org/Badge/${a.BadgeName}${a.DateEarned || a.DateEarnedHardcore ? '' : '_lock'}.png`, done: !!(a.DateEarned || a.DateEarnedHardcore),
      pct: d.NumDistinctPlayers ? Math.round((a.NumAwarded || 0) / d.NumDistinctPlayers * 1000) / 10 : null })).sort((a, b) => (b.done - a.done) || ((b.pct || 0) - (a.pct || 0)));
    return { from: 'RetroAchievements', done: d.NumAwardedToUser || 0, total: d.NumAchievements || list.length, list, note: 'Turn on RetroAchievements in the emulator (RetroArch, PCSX2, etc.) with the same account to earn them.' };
  }

  async function achievements(g) {
    try {
      const sm = String(g.id).match(/^steam-(\d+)$/);
      if (sm) return await remember('ach-' + g.id, 10 * 60e3, () => steamAch(sm[1]));
      if (RA_CONSOLE[g.platform]) return await remember('ach-' + g.id, 10 * 60e3, () => raAch(g));
    } catch (e) { log('achievements', g.id, e.message); }
    return null;
  }

  // ---------- Controls picture ----------
  function controlsPic(id) {
    for (const n of ['controls.jpg', 'controls.png', 'controls.webp']) {
      const f = path.join(MEDIA, id, n);
      try { const st = fs.statSync(f); return `/media/${id}/${n}?v=${Math.round(st.mtimeMs)}`; } catch {}
    }
    return null;
  }
  async function setControls(g, { fromPc, clear }) {
    for (const n of ['controls.jpg', 'controls.png', 'controls.webp']) if (fromPc || clear) await fsp.unlink(path.join(MEDIA, g.id, n)).catch(() => {});
    if (clear) return { ok: true };
    let electron; try { electron = require('electron'); } catch { return { ok: false, error: 'Only works inside the Orbit app.' }; }
    const { dialog, BrowserWindow } = electron;
    const shots = path.join(path.dirname(MEDIA), 'screenshots');
    const pick = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0], { title: `Controls picture for ${g.title}`, defaultPath: fs.existsSync(shots) ? shots : undefined,
      filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp'] }], properties: ['openFile'] });
    if (pick.canceled || !pick.filePaths[0]) return { ok: false, canceled: true };
    const ext = path.extname(pick.filePaths[0]).slice(1).toLowerCase().replace('jpeg', 'jpg');
    await fsp.mkdir(path.join(MEDIA, g.id), { recursive: true });
    await fsp.copyFile(pick.filePaths[0], path.join(MEDIA, g.id, 'controls.' + ext));
    return { ok: true, pic: controlsPic(g.id) };
  }

  // ---------- PCGamingWiki: settings facts and known problems ----------
  const PCGW = 'https://www.pcgamingwiki.com/w/api.php';
  async function pcgwPage(g) {
    // The wiki's search is picky: the full name first, then the part before " — ", ":" or " - "
    const full = String(g.origTitle || g.title).replace(/[™®©]/g, '').trim();
    for (const term of [...new Set([full, full.split(/\s+[—–-]\s+|:\s*/)[0].trim()])]) {
      const q = await getJson(`${PCGW}?action=query&list=search&srsearch=${encodeURIComponent(term)}&srnamespace=0&srlimit=5&format=json`);
      const hits = ((q.query || {}).search || []);
      const want = norm(term);
      const hit = hits.find(h => norm(h.title) === want) || (want.length >= 3 && hits.find(h => norm(h.title).startsWith(want)));
      if (hit) return hit.title;
    }
    return null;
  }
  const clean = s => String(s || '').replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[https?:\/\/\S+\s([^\]]+)\]/g, '$1').replace(/\{\{[^}]*\}\}/g, '').replace(/'''?/g, '').replace(/<[^>]+>/g, '').trim();
  function field(txt, tpl, key) {
    const m = txt.match(new RegExp(`\\{\\{${tpl}[\\s\\S]*?\\n\\}\\}`));
    if (!m) return null;
    const f = m[0].match(new RegExp(`\\|\\s*${key}\\s*=\\s*([^\\n|]*)`));
    return f ? f[1].trim() : null;
  }
  function sectionTitles(txt, name) {
    const i = txt.search(new RegExp(`^==\\s*${name}\\s*==\\s*$`, 'm')); if (i < 0) return [];
    const rest = txt.slice(i).split('\n').slice(1).join('\n');
    const end = rest.search(/^==[^=]/m); const part = end < 0 ? rest : rest.slice(0, end);
    return [...part.matchAll(/^===\s*(.+?)\s*===\s*$/gm)].map(m => clean(m[1])).filter(Boolean);
  }
  async function pcgw(g) {
    return remember('pcgw-' + g.id, 12 * 3600e3, async () => {
      const page = await pcgwPage(g);
      if (!page) return { ok: false, error: 'PCGamingWiki has no page for this game.' };
      const w = await getJson(`${PCGW}?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json&redirects=1`);
      const txt = ((w.parse || {}).wikitext || {})['*'] || '';
      const yes = v => v === 'true' ? 'Yes' : v === 'false' ? 'No' : v === 'hackable' ? 'With a fix (see the page)' : v === 'limited' ? 'Limited' : v === 'n/a' ? 'Not needed' : v === 'always on' ? 'Always on' : v || null;
      const facts = [
        ['Frame rate above 60', yes(field(txt, 'Video', '120 fps'))],
        ['Unlimited frame rate', yes(field(txt, 'Video', 'high frame rate'))],
        ['Ultra-wide screens', yes(field(txt, 'Video', 'ultrawidescreen'))],
        ['HDR', yes(field(txt, 'Video', 'hdr'))],
        ['Controller support', yes(field(txt, 'Input', 'controller support'))],
        ['PlayStation buttons shown', yes(field(txt, 'Input', 'playstation prompts'))],
        ['Cloud saves (Steam)', yes(field(txt, 'Save game cloud syncing', 'steam cloud'))]
      ].filter(([, v]) => v);
      const improve = sectionTitles(txt, 'Essential improvements');
      const issues = [...sectionTitles(txt, 'Issues unresolved').map(t => `Unresolved: ${t}`), ...sectionTitles(txt, 'Issues fixed')];
      return { ok: true, page, url: 'pcgamingwiki.com/wiki/' + page.replace(/ /g, '_'), facts: [...facts, ...improve.map(t => ['Recommended', t])], issues: issues.slice(0, 20) };
    }).catch(e => { log('pcgw', g.id, e.message); return { ok: false, error: "Couldn't reach PCGamingWiki." }; });
  }

  async function extra(g) {
    const ach = await achievements(g);
    return { ach, controls: controlsPic(g.id), hltbUrl: 'https://howlongtobeat.com/?q=' + encodeURIComponent(g.origTitle || g.title) };
  }
  return { extra, pcgw, setControls, controlsPic, steamId };
};
