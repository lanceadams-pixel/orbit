// Orbit's library and game launcher. Runs inside the app and serves the shelf UI on 127.0.0.1 only.
// The controller, PS button and window handling live in main.js and call the functions exported here.
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn, spawnSync, execFile } = require('child_process');
const PLATFORMS = require('./lib/platforms');
const { scanAll, customId, slug } = require('./lib/scan');
const MEDIA_APPS = require('./lib/media-apps');
const { writeJson, readJson } = require('./lib/safe');

function start(opts) {
  const HOME = opts.home;                       // config.json + data\ (library, artwork, logs)
  const LIB = opts.libDir;                      // the PowerShell helpers (unpacked from the app)
  const PUBLIC = opts.publicDir;
  const DATA = path.join(HOME, 'data');
  const MEDIA = path.join(DATA, 'media');
  const LIB_FILE = path.join(DATA, 'library.json');
  const STATE_FILE = path.join(DATA, 'state.json');
  fs.mkdirSync(MEDIA, { recursive: true });

  const loadJson = readJson;                    // falls back to the last good copy when a file is broken (lib/safe.js)
  const cfg = () => loadJson(path.join(HOME, 'config.json'), {});
  let PORT = opts.port || cfg().port || 7777;   // the next free one when another program already uses it (see "ready")

  let library = loadJson(LIB_FILE, []);
  const freshState = () => Object.assign({ lastPlayed: {}, plays: {}, playtime: {}, sessions: [], favs: {}, resumeFile: {} }, loadJson(STATE_FILE, {}));
  const state = freshState();                   // one object for as long as Orbit runs: lib/extras.js holds on to it too
  let scanning = false, scanP = null, scanAgain = false;
  let gamestores = null;   // lib/gamestores.js, set up below
  const gameInfo = require('./lib/info')({ DATA, log: (...a) => log(...a), cfg: () => cfg() });
  const steamwall = require('./lib/steamwall')({ DATA, log: (...a) => log(...a) });
  const helper = require('./lib/helper')({ DATA, log: (...a) => log(...a) });
  const system = require('./lib/system')({ log: (...a) => log(...a) });
  // Pop-ups for the page (download finished, game update ready…): kept here until the page has shown them
  const notes = []; let noteId = 0;
  const notify = (kind, title, text, data) => { notes.push({ id: ++noteId, at: Date.now(), kind, title, text, data }); if (notes.length > 50) notes.shift(); };
  const files = require('./lib/files')({ DATA, log: (...a) => log(...a), notify });
  if (!opts.devPreview) require('./lib/updates')({ log: (...a) => log(...a), notify });
  const lagReport = require('./lib/lagreport')({ DATA, log: (...a) => log(...a) });
  const gamemode = require('./lib/gamemode')({ DATA, log: (...a) => log(...a), closeRunning: () => close(), currentGame: () => currentGame(),
    assistant: () => cfg().assistant, helper, keep: () => keepRunning() });
  // Orbit started after a crash or restart: put back anything a game or app had changed
  if (!opts.devPreview) setTimeout(() => gamemode.recover(currentGame()).catch(e => log('game mode recover', e.message)), 20000);
  const gallery = require('./lib/trailers')({ DATA, MEDIA: path.join(DATA, 'media'), log: (...a) => log(...a), cfg: () => cfg() });
  const saveState = () => { try { writeJson(STATE_FILE, state); } catch (e) { log('state save failed', e.message); } };
  const extras = require('./lib/extras')({ HOME, DATA, state, saveState, cfg: () => cfg(), log: (...a) => log(...a), games: () => library.map(g => ({ ...g, gallery: gallery.get(g.id) })) });
  const writeCfg = c => writeJson(path.join(HOME, 'config.json'), c, 2);
  const pad = require('./lib/padmap')({ resDir: opts.resDir || '', readCfg: () => cfg(), writeCfg, games: () => library, log: (...a) => log(...a), playing: () => !!playing() });
  if (!opts.devPreview) pad.startWatching();
  const setup = require('./lib/setup');
  const emus = require('./lib/emulators');
  // emulators are downloaded from their makers when the person asks for them; new consoles can mean new games
  const emuGet = emus.downloader(HOME, { log: (...a) => log(...a), done: () => rescan().catch(e => log('rescan failed', e.message)) });
  let setupState = { running: false, done: false, phase: '', detail: '', result: null };
  async function runSetup() {
    if (setupState.running) return;
    log('setup started');
    setupState = { running: true, done: false, phase: 'Starting', detail: '', result: null };
    try { setupState.result = await setup.scanPc(HOME, p => Object.assign(setupState, p)); }
    catch (e) { log('setup scan failed', e.stack || e); setupState.result = { emulators: [], folders: [] }; }
    setupState.phase = 'Finding covers, pictures and descriptions'; setupState.detail = '';
    try { await rescan(); } catch (e) { log('setup rescan failed', e.stack || e); }
    finally { setupState.running = false; setupState.done = true; }
  }

  const log = (...a) => fs.appendFile(path.join(DATA, 'server.log'), `${new Date().toISOString()} ${a.join(' ')}\n`, () => {});

  const mediaApps = () => cfg().mediaApps || MEDIA_APPS;
  const appIcon = a => path.join(MEDIA, `media-${a.id}`, 'icon.png');
  function mediaGames() {
    return mediaApps().map(a => ({
      id: `media-${a.id}`, title: a.title, platform: 'media', source: a.subtitle || 'App', color: a.color, skin: a.skin || null,
      launch: { type: 'media', app: a }, media: fs.existsSync(appIcon(a)) ? { icon: `/media/media-${a.id}/icon.png` } : {}
    }));
  }
  // App tile pictures are saved once
  async function fetchAppIcons() {
    for (const a of mediaApps()) {
      if (!a.icon || fs.existsSync(appIcon(a))) continue;
      try {
        const r = await fetch(a.icon, { headers: { 'User-Agent': 'Mozilla/5.0 Orbit' }, signal: AbortSignal.timeout(20000) });
        if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length < 500) continue;
        await fsp.mkdir(path.dirname(appIcon(a)), { recursive: true });
        await fsp.writeFile(appIcon(a), buf);
      } catch {}
    }
  }

  // ---------- "Latest on YouTube" for the Home screen (public channel feeds, no sign-in) ----------
  const DEFAULT_CHANNELS = ['UC-2Y8dQb0S6DtpxNgAKoJKA', 'UCKy1dAqELo0zrOtPkf0eTMw', 'UCbu2SsF-Or3Rsn3NxqODImw'];   // PlayStation, IGN, GameSpot
  let ytCache = { at: 0, videos: [] };
  const unxml = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  async function youtubeFeed() {
    if (Date.now() - ytCache.at < 30 * 60000 && ytCache.videos.length) return ytCache.videos;
    const ids = cfg().youtubeChannels || DEFAULT_CHANNELS;
    const videos = [];
    await Promise.all(ids.map(async id => {
      try {
        const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`, { headers: { 'User-Agent': 'Mozilla/5.0 Orbit' }, signal: AbortSignal.timeout(12000) });
        if (!r.ok) return;
        const x = await r.text();
        const channel = unxml((x.match(/<author>\s*<name>([^<]*)<\/name>/) || [])[1] || '');
        for (const e of x.split('<entry>').slice(1, 9)) {
          const vid = (e.match(/<yt:videoId>([^<]+)</) || [])[1];
          const title = unxml((e.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
          const published = Date.parse((e.match(/<published>([^<]+)</) || [])[1] || '') || 0;
          if (vid && !/#shorts/i.test(title)) videos.push({ id: vid, title, channel, published, thumb: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` });
        }
      } catch {}
    }));
    videos.sort((a, b) => b.published - a.published);
    if (videos.length) ytCache = { at: Date.now(), videos: videos.slice(0, 18) };
    return ytCache.videos;
  }

  // Asked again while a scan is busy: it runs once more afterwards, so a game added or renamed meanwhile isn't missed
  function rescan() {
    if (scanP) { scanAgain = true; return scanP; }
    scanning = true;
    scanP = (async () => {
      do {
        scanAgain = false;
        try {
          const before = new Set(library.map(g => g.id)), first = !library.length;
          await watcher.learn();
          library = await scanAll(cfg(), MEDIA, gamestores ? gamestores.games() : []);
          writeJson(LIB_FILE, library, 1);
          libTold(before, first);
          log('scan ok', library.length, 'games');
        } catch (e) { log('scan failed', e.stack || e); }
      } while (scanAgain);
      scanning = false; scanP = null;
      // descriptions and picture galleries, looked up online in the background
      gameInfo.fill(library).then(() => gallery.fill(library)).catch(e => log('details failed', e.message));
    })();
    return scanP;
  }
  // After a scan: the page reloads its shelves when games came or went, and new ones get a small pop-up
  let libVersion = 1;
  function libTold(before, first) {
    const hide = new Set(cfg().hideGames || []), fresh = library.filter(g => !before.has(g.id) && !hide.has(g.id));
    if (!fresh.length && library.length === before.size) return;
    libVersion++;
    if (first || !fresh.length) return;      // the very first list isn't news
    const names = fresh.map(g => glib.apply(g).title);
    notify('game', fresh.length === 1 ? 'New game' : `${fresh.length} new games`, names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : ''));
    log('new games', names.join(', '));
  }
  // New games are noticed by themselves (lib/watchgames.js), but never while one is being played
  const watcher = require('./lib/watchgames')({ cfg: () => cfg(), rescan: () => rescan(), log: (...a) => log(...a), busy: () => !!(playing() || running || scanning || setupState.running) });
  // "Add a game": the user picks a game's .exe (or a desktop shortcut to it) in a Windows file picker
  async function addCustomGame() {
    let electron; try { electron = require('electron'); } catch { return { ok: false, error: 'Only works inside the Orbit app.' }; }
    const { dialog, shell, BrowserWindow } = electron;
    const parent = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const pick = await dialog.showOpenDialog(parent, {
      title: 'Add a game to Orbit: pick the game (its .exe, or a shortcut to it)',
      defaultPath: [path.join(path.parse(HOME).root, 'Games'), 'D:\\Games', 'C:\\Games'].find(d => fs.existsSync(d)),
      filters: [{ name: 'Games and shortcuts', extensions: ['exe', 'lnk'] }], properties: ['openFile']
    });
    if (pick.canceled || !pick.filePaths[0]) return { ok: false, canceled: true };
    let exe = pick.filePaths[0], args = [], cwd;
    if (/\.lnk$/i.test(exe)) {
      try { const l = shell.readShortcutLink(exe); exe = l.target; args = (l.args || '').match(/"[^"]*"|\S+/g) || []; args = args.map(a => a.replace(/^"|"$/g, '')); cwd = l.cwd || undefined; }
      catch { return { ok: false, error: "That shortcut couldn't be read." }; }
      if (!/\.exe$/i.test(exe || '')) return { ok: false, error: "That shortcut doesn't point to a program (.exe)." };
    }
    if (!fs.existsSync(exe)) return { ok: false, error: 'That file was not found.' };
    const c = cfg();
    c.customGames = c.customGames || [];
    const dup = c.customGames.find(x => String(x.exe).toLowerCase() === exe.toLowerCase());
    if (dup) return { ok: false, error: `${dup.title} is already in Orbit.` };
    const title = guessTitle(exe);
    let id = slug(title), n = 2;
    const taken = new Set([...library.map(g => g.id), ...c.customGames.map(x => customId(x))]);
    while (taken.has('custom-' + id)) id = slug(title) + '-' + n++;
    c.customGames.push({ id, title, exe, ...(args.length ? { args } : {}), ...(cwd ? { cwd } : {}) });
    writeCfg(c);
    log('custom game added', title, exe);
    await rescan();
    return { ok: true, id: 'custom-' + id, title };
  }
  // The game's name: the product name inside the .exe, else the folder it's in (skipping folders like "Game", "bin", "x64")
  function guessTitle(exe) {
    const clean = s => String(s || '').replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
    let product = '';
    try {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo.ProductName`], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
      product = clean(r.stdout);
    } catch {}
    if (product && product.length <= 60 && !/engine|launcher|microsoft|windows|unity|unreal|bootstrap|^game$/i.test(product)) return product;
    let dir = path.dirname(exe);
    while (/^(game|games|bin|binaries|win64|win32|x64|x86|x64_dx12|retail|shipping|release|app)$/i.test(path.basename(dir)) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    return clean(path.basename(dir)) || clean(path.basename(exe, '.exe'));
  }
  const allEntries = () => {
    const hide = new Set(cfg().hideGames || []);
    return [...library, ...mediaGames()].filter(g => !hide.has(g.id)).map(g => glib.apply(g));
  };
  // Per-game options: your own name, start options, hide, cover (lib/gamelib.js)
  const glib = require('./lib/gamelib')({ MEDIA, cfg: () => cfg(), writeCfg: c => writeCfg(c), log: (...a) => log(...a) });
  const gextra = require('./lib/gameextra')({ MEDIA, cfg: () => cfg(), log: (...a) => log(...a) });
  // Helper programs downloaded only when you press Set up (lib/tools.js), and frame caps / sensors / FPS (lib/perf.js)
  const tools = require('./lib/tools')({ HOME, log: (...a) => log(...a) });
  // Epic / GOG / Amazon games installed and started without their launchers (Settings › Game stores)
  gamestores = require('./lib/gamestores')({ HOME, DATA, tools, log: (...a) => log(...a), openLogin: opts.openLogin, rescan: () => rescan() });
  const perf = require('./lib/perf')({ HOME, tools, cfg: () => cfg(), log: (...a) => log(...a) });
  // Free games this week, deals, Discord status, settings backup (lib/extras2.js)
  const x2 = require('./lib/extras2')({ HOME, MEDIA, cfg: () => cfg(), writeCfg: c => writeCfg(c), log: (...a) => log(...a) });
  const findEntry = id => [...library, ...mediaGames()].map(g => glib.apply(g)).find(g => g.id === id);

  function platformsInUse(entries) {
    const out = {};
    for (const g of entries) if (!out[g.platform]) {
      const p = PLATFORMS[g.platform];
      out[g.platform] = { label: p.label, band: p.band, bandBg: p.bandBg, bandFg: p.bandFg, shell: p.shell, item: p.item, case: p.case };
    }
    return out;
  }

  // ---------- The game (or app) running now: one at a time, like a console ----------
  let running = null; // { id, title, gamePid, helperPid, since, kind }
  // EPERM = it is there, but it runs as administrator or its anti-cheat protects it. That's still a running game.
  const probe = pid => { if (!pid) return ''; try { process.kill(pid, 0); return 'yes'; } catch (e) { return e.code === 'EPERM' ? 'locked' : ''; } };
  const alive = pid => !!probe(pid);
  const saves = require('./lib/saves')({ HOME, resDir: opts.resDir, getCfg: cfg, log });
  function endRun(r) {
    if (!r || r.counted) return;
    r.counted = true;
    const mins = (Date.now() - r.since) / 60000;
    if (mins > 0.5) {
      state.playtime[r.id] = (state.playtime[r.id] || 0) + mins; extras.addSession(r.id, mins, r.since); saveState();
      const who = people.current();   // Stats: time per profile (games, and time in each watch app)
      if (who) activity.add({ t: r.kind === 'media' ? 'app' : 'game', w: who.id, id: r.id, title: r.title, mins: Math.round(mins * 10) / 10, at: r.since });
    }
    if (r.kind !== 'media') saves.after(allEntries().find(g => g.id === r.id));   // copy the save once the game has closed
    if (r.game && r.emuExe) extras.noteResume(r.game, r.emuExe, r.since);
    // Game mode switches off by itself (if the game switched it on) and the lag report is written
    if (r.kind !== 'media') {
      perf.onEnd(); x2.playing(null).catch(() => {});
      const g = findEntry(r.id);
      if (gamemode.isFor([r.id, r.title, ...(g ? programsOf(g).names : [])])) gamemode.exit({ auto: true }).catch(e => log('game mode', e.message));
      lagReport.stop().catch(e => log('lag report', e.message));
    } else gamemode.watch(false).catch(() => {});
  }
  function currentGame() {
    if (!running) return null;
    // follow: the session helper keeps looking when the first program hands over to another one (a launcher, a restart)
    const on = running.gamePid ? alive(running.gamePid) || running.moving || (running.follow && alive(running.helperPid)) : alive(running.helperPid) || Date.now() < (running.startingUntil || 0);
    if (!on) { endRun(running); running = null; }
    if (running && running.closed) return null;
    return running;
  }

  // ---------- Which programs are which game ----------
  const w32 = require('./win32'), launchwatch = require('./lib/launchwatch');
  const HELPER_EXE = /launcher|crash|report|easyanticheat|^eac_|start_protected_game|battleye|beservice|unins|setup|redist|helper|updater/i;
  const exeCache = new Map();
  function programsOf(game) {
    const c = exeCache.get(game.id); if (c && Date.now() - c.at < 10 * 60000) return c;
    const l = game.launch || {}, emu = l.type === 'rom' && ((cfg().emulators || {})[game.platform] || {}).exe;
    const files = [...(game.platform === 'pc' ? pad.exesOf(game) : []), l.watchExe, emu].filter(Boolean);
    const v = { at: Date.now(), names: new Set(files.map(f => path.basename(f).replace(/\.exe$/i, '').toLowerCase())), dir: l.type === 'rom' || l.type === 'media' ? '' : followDir(game) };
    exeCache.set(game.id, v); return v;
  }
  // What game mode must leave alone: the game that is running or starting, whoever started it
  function keepRunning() {
    const c = currentGame() || outside, g = c && findEntry(c.id), p = g && programsOf(g);
    return { pids: c ? [c.windowPid, c.gamePid].filter(Boolean) : [], dirs: p && p.dir ? [p.dir] : [], names: p ? p.names : new Set() };
  }
  function gameOf(pid) {
    const file = w32.processPath(pid).toLowerCase(), name = w32.processName(pid);
    if (!name && !file || HELPER_EXE.test(name)) return null;
    return allEntries().find(g => { if (g.platform !== 'pc') return false; const p = programsOf(g); return file ? p.dir && file.startsWith(p.dir.toLowerCase().replace(/\\+$/, '') + '\\') : p.names.has(name); }) || null;
  }
  // Is this the id, title or program name of a game in Orbit (hidden ones too)?
  function knownGame(name) {
    const n = String(name || '').trim().toLowerCase().replace(/\.exe$/, ''); if (!n) return false;
    return library.map(g => glib.apply(g)).some(g => g.id.toLowerCase() === n || String(g.title || '').toLowerCase() === n || programsOf(g).names.has(n));
  }
  // ---------- Games started without Orbit (desktop, Steam) ----------
  // Every 4 seconds the program in front is compared with the games in Orbit: game mode, play time and the lag report
  // then work the same as for a game started here. Also a safety net: game mode that switched itself on never stays on
  // without a game.
  let outside = null, seen = { pid: 0, game: null, hits: 0 }, idleSince = 0;
  function outsideTick(fg = w32.foregroundPid()) {
    const cur = currentGame();
    if (launching || (cur && cur.kind !== 'media')) { outside = null; idleSince = 0; return; }
    if (outside) {
      if (alive(outside.gamePid)) { outside.missing = 0; return; }
      const next = w32.processes().find(p => outside.names.has(p.name) && !HELPER_EXE.test(p.name));
      if (next) { outside.gamePid = outside.windowPid = next.pid; return; }
      if (++outside.missing < 2) return;
      const r = outside; outside = null; log('game started outside Orbit closed', r.id); endRun(r); return;
    }
    if (fg !== seen.pid) seen = { pid: fg, game: gameOf(fg), hits: 0 };
    if (seen.game && ++seen.hits === 2) {
      const g = seen.game, r = outside = { id: g.id, title: g.title, gamePid: fg, windowPid: fg, since: Date.now(), kind: 'game', outside: true, missing: 0, names: programsOf(g).names };
      log('game started outside Orbit', g.id, fg);
      state.lastPlayed[g.id] = Date.now(); state.plays[g.id] = (state.plays[g.id] || 0) + 1; saveState();
      gameStarted(g).then(() => { if (outside === r) { gamemode.gameFound(fg).catch(() => {}); lagReport.windowFound(fg).catch(() => {}); } });
      return;
    }
    if (!gamemode.autoFor() || w32.processes().some(p => gamemode.isFor([p.name]))) { idleSince = 0; return; }
    if (!idleSince) idleSince = Date.now();
    else if (Date.now() - idleSince > 30000) { idleSince = 0; log('game mode was on without a game, switching it off'); gamemode.exit({ auto: true }).catch(e => log('game mode', e.message)); }
  }
  if (!opts.devPreview) setInterval(() => { try { outsideTick(); } catch (e) { log('outside game', e.message); } }, 4000).unref();
  // The game on screen now (its window is up), whoever started it: Orbit rests meanwhile (main.js)
  function playing() {
    const c = currentGame();
    if (c && c.kind !== 'media') return c.windowPid ? c : null;
    return outside;
  }
  // ---------- "Starting…": what it waits for, and why it didn't start ----------
  let starting = null, failed = null;     // { game, step, phase, at }  { id, title, text, at }
  function startPhase() {
    if (!starting) return null;
    if (Date.now() - (starting.at || 0) > 900) { starting.at = Date.now(); try { starting.phase = launchwatch.phase(starting.game, programsOf(starting.game).names); if (starting.phase.step !== 'start') starting.step = starting.phase.step; } catch {} }
    return starting.phase || null;
  }

  const inputClients = new Set();   // pages listening for controller buttons (used when the page runs outside the app)

  // ---------- Pausing a game while "Close this game?" is up ----------
  // Online games with anti-cheat are never frozen (it could get the player kicked or flagged). Apps aren't either.
  const NO_PAUSE = ['epic-Fortnite', 'steam-1938090'];
  const canPause = c => c.kind !== 'media' && !c.admin && !(cfg().noPause || NO_PAUSE).includes(c.id) && probe(c.windowPid || c.gamePid) === 'yes';
  const psArgs = (script, extra) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(LIB, script), ...extra];
  function pauseGame(pid, action) {
    const args = psArgs('proc.ps1', ['-Action', action, '-ProcessId', String(pid)]);
    if (action === 'resume') spawnSync('powershell.exe', args, { stdio: 'ignore', windowsHide: true, timeout: 10000 });
    else bg('powershell.exe', args, { stdio: 'ignore', windowsHide: true });
  }
  // Starts a program without waiting for it. A missing program is written to the log instead of stopping Orbit.
  function bg(exe, args, o) {
    const c = spawn(exe, args, o || { stdio: 'ignore', windowsHide: true });
    c.on('error', e => log('could not start', path.basename(exe), e.message));
    c.unref();
    return c;
  }
  function unpause(c) { if (c && c.paused) { pauseGame(c.paused, 'resume'); log('resumed', c.id); c.paused = 0; } }

  function startSession(mode, gamePid, id, url, dir) {
    const args = psArgs('game-session.ps1', ['-Mode', mode, '-Port', String(PORT), '-Id', id, '-HubHwnd', String(opts.hubHwnd() || 0), '-LogFile', path.join(DATA, 'session.log')]);
    if (gamePid) args.push('-GamePid', String(gamePid));
    if (url) args.push('-Url', url);
    if (dir) args.push('-Dir', dir);      // the install folder from the game list (the new Epic launcher has no old-style manifests)
    // Not "detached": PowerShell started without a console quits at once
    const h = spawn('powershell.exe', args, { stdio: 'ignore', windowsHide: true });
    h.on('error', e => log('session helper failed', e.message));
    h.on('exit', c => log('session helper exit', mode, c));
    h.unref();
    return h.pid;
  }

  // The folder whose programs count as "this game" when its first program hands over to another. Not for a game that
  // lies loose on a drive or on the desktop, where the folder holds other things too.
  function followDir(game) {
    const l = game.launch, dir = game.installDir || (l.watchExe ? path.dirname(l.watchExe) : l.path ? path.dirname(l.path) : '');
    const plain = path.normalize(dir || '.').replace(/\\+$/, '');
    if (!dir || path.dirname(plain) === plain || /\\(desktop|downloads|documents|games|program files|program files \(x86\))$/i.test(plain) || /^[a-z]:$/i.test(plain)) return '';
    return dir;
  }

  const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));

  // "Continue watching" lists read from the signed-in apps (see lib/feeds.js)
  // People (profiles): whose sign-ins each app uses. See lib/people.js
  const people = require('./lib/people')({ DATA, readCfg: () => cfg(), writeCfg, log: (...a) => log(...a) });
  // The owner's lists, plus the lists of apps the current person signed into themselves
  const busyFeeds = () => !!currentGame();
  const ownerFeeds = require('./lib/feeds')({ EDGE, DATA, log, busy: busyFeeds });
  let myFeeds = null, myFeedsKey = '';
  const feedService = id => people.SERVICES.find(s => (s.feeds || []).includes(id));
  function personFeeds() {
    const p = people.current();
    const only = p && !p.owner ? people.SERVICES.filter(s => s.feeds && people.accountOf(p, s.id) === 'own').flatMap(s => s.feeds) : [];
    const key = only.length ? p.id + ':' + only.join(',') : '';
    if (key !== myFeedsKey) {
      if (myFeeds) myFeeds.stop();
      myFeeds = key ? require('./lib/feeds')({ EDGE, DATA: people.personRoot(p), log, busy: busyFeeds, only }) : null;
      myFeedsKey = key;
    }
    return myFeeds;
  }
  const ownFeed = id => { const s = feedService(id), p = people.current(); return s && p && people.accountOf(p, s.id) === 'own'; };
  // Netflix / Crunchyroll pictures for the screensaver: whoever's sign-in this person uses
  const saverArt = () => ['netflix', 'crunchyroll'].flatMap(id => {
    const mine = personFeeds(), from = ownFeed(id) ? mine : ownerFeeds;
    return ((from && from.art()[id]) || []).map(p => ({ u: p.u, t: p.t, on: id === 'netflix' ? 'Netflix' : 'Crunchyroll' }));
  });
  const feeds = {
      putArt(id, list) { const to = ownFeed(id) ? personFeeds() : ownerFeeds; if (to) to.putArt(id, list); },
    get() {
      const mine = personFeeds(), o = ownerFeeds.get(), m = mine ? mine.get() : { sources: {} };
      const sources = {};
      for (const [id, v] of Object.entries(o.sources || {})) if (!ownFeed(id)) sources[id] = v;
      if (mine) for (const [id, v] of Object.entries(m.sources || {})) if (ownFeed(id)) sources[id] = v;
      return { at: Math.max(o.at || 0, m.at || 0), sources };
    },
    async sync() {
      const p = people.current(), mine = personFeeds();
      // someone with only their own accounts never needs the owner's lists read
      if (!p || p.owner || people.SERVICES.some(s => s.feeds && people.accountOf(p, s.id) === 'owner')) await ownerFeeds.sync();
      if (mine) await mine.sync();
      return feeds.get();
    },
    stop() { const a = ownerFeeds.stop(); const b = myFeeds ? myFeeds.stop() : false; return a || b; },
    put(id, r) { (ownFeed(id) && personFeeds() ? personFeeds() : ownerFeeds).put(id, r); },
    active: () => ownerFeeds.active() || !!(myFeeds && myFeeds.active())
  };
  const cdpLib = require('./lib/cdp');
  const folder = require('./lib/browserfolder');
  const { ESC_SRC, SEARCH_SRC } = require('./lib/tvpage');
  // Music room: YouTube Music (or the service the owner picks) in its own minimised Edge window, driven by Orbit.
  // Each person's music uses their own sign-in if they chose their own account; the player is rebuilt when that changes.
  const musicInfo = require('./lib/music-info');
  const musicRoots = () => { const p = people.current(); return { ytRoot: p ? people.rootFor(p, 'youtube-music') : DATA, appleRoot: p ? people.rootFor(p, 'apple-music') : DATA, spotifyRoot: p ? people.rootFor(p, 'spotify') : DATA }; };
  const makeMusic = r => require('./lib/music')({ DATA, EDGE, LIB, log, onShow: s => opts.onMusicShow && opts.onMusicShow(s), ...r });
  let musicKey = JSON.stringify(musicRoots());
  let music = makeMusic(musicRoots());
  // Stats: what each profile plays, watches and listens to (lib/activity.js)
  const activity = require('./lib/activity')({ DATA, log });
  setInterval(async () => {
    try { const p = people.current(); activity.noteSong(p && p.id, music.running() ? await music.info(true) : null); } catch {}
  }, 5000).unref();
  // Learn mode lives in Orbit (lessons, XP, streaks, badges, chart exercises): lib/learnhub.js, pages in public/learn.
  const learnhub = require('./lib/learnhub')({ DATA, PUBLIC, log: (...a) => log(...a), notify, people });
  // Live lines for Home's Modes cards: the next lesson, what's playing, the stats headline
  async function loungeLive() {
    const p = people.current() || {}, who = p.voice || p.name || '';
    const now = music.running() ? await music.info(true).catch(() => null) : null;
    const { next } = learnhub.homeLine(who);
    return { learn: true, next, now: now && now.title ? { title: now.title, artist: now.artist || '', playing: !!now.playing } : null, stats: activity.headline(p.id) };
  }
  async function switchPerson(p, why) {
    if (!people.setActive(p)) return { ok: true, person: people.current(), changed: false };
    const k = JSON.stringify(musicRoots());
    if (k !== musicKey) { try { await music.stop(); } catch {} music = makeMusic(musicRoots()); musicKey = k; }
    personFeeds();
    if (opts.onPerson) opts.onPerson(p);
    log('person', p.id, why || '');
    syncSoon(5000);
    return { ok: true, person: p, changed: true };
  }
  // Opens an app's sign-in page in this person's own sign-in folder (they type their password there themselves)
  async function signIn(personId, serviceId) {
    const p = people.get(personId), s = people.SERVICES.find(x => x.id === serviceId);
    if (!p || !s) return { ok: false, error: 'Unknown profile or app.' };
    if (currentGame()) return { ok: false, error: 'Close the game or app first.' };
    if (launching) return { ok: false, error: `${launching} is starting.` };
    if (s.music) {
      if (people.current().id !== p.id) await switchPerson(p, 'sign-in');
      return music.startSignIn(s.music);
    }
    const app = allEntries().find(g => g.id === 'media-' + s.apps[0]);
    if (!app) return { ok: false, error: `${s.title} isn't in Orbit.` };
    if (people.current().id !== p.id) await switchPerson(p, 'sign-in');
    launching = app.title;
    let r; try { r = await launch(app, s.signin, s.id === 'youtube' ? 'couch' : undefined); } finally { launching = ''; }
    if (r.ok) { state.lastPlayed[app.id] = Date.now(); saveState(); }
    return r;
  }
  let launching = '';       // the title being started right now: a second press of Play must not start it twice
  let feedTimer = null;
  const syncFeeds = () => feeds.sync().catch(e => log('lists sync', e.message));
  const syncSoon = ms => { clearTimeout(feedTimer); feedTimer = setTimeout(syncFeeds, ms); };

  // Makes the page believe it runs on a TV (YouTube then shows its TV app and the yt.be/activate phone sign-in).
  // The identity only lasts while this link is open, so it stays connected until the window closes.
  async function tvIdentity(profile, ua, url, run) {
    let port = 0;
    for (let i = 0; i < 60 && !port; i++) { await cdpLib.sleep(250); port = cdpLib.readPort(profile); }
    if (!port) throw new Error('no debugging port');
    let t = null;
    for (let i = 0; i < 40 && !t; i++) { try { t = await cdpLib.pageTarget(port); } catch {} if (!t) await cdpLib.sleep(250); }
    if (!t) throw new Error('no page');
    const c = await cdpLib.connect(t.webSocketDebuggerUrl);
    await c.send('Network.enable');
    await c.send('Network.setUserAgentOverride', { userAgent: ua });
    // Escape on the keyboard during a video makes the window small (and back) instead of leaving the video
    try {
      await c.send('Page.enable'); await c.send('Runtime.enable');
      await c.send('Runtime.addBinding', { name: '__orbitWin' });
      c.on('Runtime.bindingCalled', p => { if (p.name === '__orbitWin') mediaWindow('toggle', run).catch(e => log('small window', e.message)); });
      await c.send('Page.addScriptToEvaluateOnNewDocument', { source: ESC_SRC });
      if (/youtube\.com/.test(url)) await c.send('Page.addScriptToEvaluateOnNewDocument', { source: SEARCH_SRC });
      run.tv = { c, targetId: t.id };
    } catch (e) { log('small window setup', e.message); }
    await c.send('Page.navigate', { url });
    // keep it full screen like a console app, even if Edge dropped out of full screen while switching pages
    try {
      const { windowId } = await c.send('Browser.getWindowForTarget', { targetId: t.id });
      await c.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
    } catch (e) { log('tv full screen', e.message); }
    const keep = setInterval(() => { if (c.closed || running !== run) { clearInterval(keep); c.close(); } }, 5000);
  }
  // Small window in the bottom-right corner that stays on top (keeps playing), or back to full screen
  async function mediaWindow(cmd, run = running) {
    if (run && run.own) {                        // Orbit's own YouTube window does it itself
      const want = cmd === 'small' || (cmd === 'toggle' && !run.mini) ? 'small' : 'full';
      if (!run.own.connected) return { ok: false, error: 'This app can\'t change size.' };
      run.own.send({ size: want }, () => {});
      run.mini = want === 'small';
      if (run.mini && opts.onMini) opts.onMini(true);
      return { ok: true, mini: run.mini };
    }
    const tv = run && run.tv;
    if (!tv || tv.c.closed) return { ok: false, error: 'This app can\'t change size.' };
    const small = cmd === 'small' || (cmd === 'toggle' && !run.mini);
    const { windowId } = await tv.c.send('Browser.getWindowForTarget', { targetId: tv.targetId });
    if (small) {
      const [L, T, W, H] = await cdpLib.evaluate(tv.c, '[screen.availLeft || 0, screen.availTop || 0, screen.availWidth, screen.availHeight]');
      await tv.c.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      await cdpLib.sleep(250);
      const width = Math.round(W * 0.36), height = Math.round(width * 9 / 16) + 32;
      await tv.c.send('Browser.setWindowBounds', { windowId, bounds: { left: L + W - width - 24, top: T + H - height - 24, width, height } });
      if (opts.topmost) opts.topmost(run.gamePid, true);
      if (opts.onMini) opts.onMini(true);      // Orbit steps aside too, so the desktop shows behind the small video
    } else {
      if (opts.topmost) opts.topmost(run.gamePid, false);
      await tv.c.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
    }
    run.mini = small;
    await cdpLib.evaluate(tv.c, `window.__orbitMini = ${small}`).catch(() => {});
    return { ok: true, mini: small };
  }
  // Orbit's own Back in a TV app: marked so the page lets it go back (see ESC_SRC). False when the page can't be reached.
  async function mediaBack() {
    const tv = running && running.tv;
    if (!tv || tv.c.closed) return false;
    try { await cdpLib.evaluate(tv.c, 'window.__orbitBackAt = Date.now()'); await cdpLib.key(tv.c, 'Escape'); return true; } catch { return false; }
  }

  // ---------- Brave browser tile ----------
  const braveExe = () => [path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'].find(p => fs.existsSync(p));
  let braveInstalling = false;
  async function launchBrave(game, a) {
    const exe = braveExe();
    if (!exe) {
      if (braveInstalling) return { ok: false, error: 'Brave\'s installer is already open. Finish it, then open Brave again.' };
      braveInstalling = true;
      try {
        // Brave's official installer (about 1 MB; it downloads the rest itself)
        const res = await fetch('https://laptop-updates.brave.com/latest/winx64', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, signal: AbortSignal.timeout(60000) });
        if (!res.ok) throw new Error('download failed (' + res.status + ')');
        const dir = path.join(require('os').tmpdir(), 'orbit-brave'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, 'BraveBrowserSetup.exe');
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        log('brave: starting installer');
        const inst = spawn(file, [], { detached: true, stdio: 'ignore' });
        inst.on('exit', () => { braveInstalling = false; }); inst.on('error', () => { braveInstalling = false; });
        inst.unref();
        return { ok: false, error: 'Brave isn\'t installed yet. Its installer is opening: finish it, then open Brave again.' };
      } catch (e) { braveInstalling = false; log('brave install failed', e.message); return { ok: false, error: 'Could not get Brave: ' + e.message }; }
    }
    const profile = path.join(DATA, 'apps', 'brave');   // its own profile, so it is always its own window Orbit can track
    await folder.free(profile, log);
    const child = spawn(exe, ['--start-fullscreen', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', a.url], { stdio: 'ignore', detached: true });
    child.on('error', e => log('brave failed', e.message));
    child.unref();
    const r = { id: game.id, title: game.title, gamePid: child.pid, since: Date.now(), kind: 'media', input: 'mouse', profileDir: profile };
    running = r;
    followApp(r, child, game);
    return { ok: true };
  }
  // Follows an app's window until it closes. A browser that has just been updated starts itself again as a new program
  // and quits the first one: then the new one is the app.
  // again: opens it once more, when it vanished at once without a new program taking over (its folder was still being let go)
  function followApp(r, child, game, after = () => {}, again = null) {
    const t0 = Date.now(), end = () => { if (running === r) { endRun(r); running = null; } log('app closed', game.id); after(); };
    r.moving = true;                                   // until it is clear that this program stays
    const stays = setTimeout(() => { if (r.moving && child.exitCode === null) { r.moving = false; r.helperPid = startSession('pid', child.pid, game.id); } }, 700);
    child.on('exit', async () => {
      if (Date.now() - t0 > 6000 || r.closing) { r.moving = false; return end(); }
      const gone = Date.now() - t0;
      clearTimeout(stays); r.moving = true;
      let now = null;
      for (let i = 0; i < 6 && !now && running === r; i++) { if (folder.inUse(r.profileDir)) now = (await folder.owners(r.profileDir)).find(o => !o.hidden); if (!now) await cdpLib.sleep(400); }
      if (!now && again && running === r && !r.closing && gone < 2000) {
        log('app closed at once, opening it again', game.id);
        const next = again(); r.gamePid = next.pid; r.since = Date.now();
        return followApp(r, next, game, after);
      }
      r.moving = false;
      if (!now || running !== r) return end();
      log('app moved to a new program', game.id, child.pid, '->', now.pid);
      r.gamePid = now.pid; r.windowPid = null; r.closed = false;
      r.helperPid = startSession('pid', now.pid, game.id);      // tells Orbit when that one closes
    });
  }
  // Couch YouTube in Orbit's own window: Orbit's own program, started a second time (see lib/tvwindow.js)
  function launchOwnTv(game, a, url, openUrl) {
    const p = people.current(), profile = path.join(p ? people.rootFor(p, 'youtube') : DATA, 'apps', 'youtube-tv');
    fs.mkdirSync(profile, { recursive: true });
    cdpLib.clearPort(profile);
    const child = spawn(opts.tvExe.exe, [...opts.tvExe.args, `--orbit-tv=${url}`, `--orbit-ua=${a.userAgent}`, `--user-data-dir=${profile}`, '--remote-debugging-port=0'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const r = { id: game.id, title: game.title, gamePid: child.pid, since: Date.now(), kind: 'media', input: a.input || 'keys', profileDir: profile, own: child };
    running = r;
    let ready = false, over = false;
    child.on('message', m => {
      if (m.ready) { ready = true; log('youtube: own window ready', Date.now() - r.since + ' ms'); ownTvLink(profile, r).catch(e => log('youtube: page link', e.message)); }
      if (m.toggle) mediaWindow('toggle', r).catch(e => log('small window', e.message));
      if (typeof m.small === 'boolean') r.mini = m.small;
      if (m.error || m.note) log('youtube window', m.error || m.note);
    });
    const bye = why => {
      if (over) return; over = true;
      const mine = running === r;
      if (mine) { endRun(r); running = null; }
      if (r.tv) r.tv.c.close();
      log('app closed', game.id, why || '');
      // It could not even open its window: YouTube still opens, in Edge
      if (mine && !ready && !r.closing) { log('youtube: own window failed, opening it in Edge'); launch(game, openUrl, 'couch', true).catch(e => log('youtube in Edge', e.message)); return; }
      syncSoon(8000);
    };
    child.on('exit', c => bye(c ? 'code ' + c : '')); child.on('error', e => bye(e.message));
    if (child.pid) r.helperPid = startSession('pid', child.pid, game.id);
    return { ok: true };
  }
  // The link used for Back, what's playing and the phone remote
  async function ownTvLink(profile, run) {
    let t = null;
    for (let i = 0; i < 60 && !t && running === run; i++) { const port = cdpLib.readPort(profile); if (port) t = await cdpLib.pageTarget(port).catch(() => null); if (!t) await cdpLib.sleep(250); }
    if (running !== run) return;
    if (!t) throw new Error('no page');
    run.tv = { c: await cdpLib.connect(t.webSocketDebuggerUrl), targetId: t.id };
  }

  // Starts a program with administrator rights through Windows (it shows its Allow prompt). The game's process id, or 0
  // when the prompt was answered No or it didn't start.
  function runAsAdmin(exe, args, cwd) {
    const q = s => "'" + String(s).replace(/'/g, "''") + "'";
    const spaced = a => /\s/.test(a) && !/^"/.test(a) ? `"${a}"` : a;      // Start-Process joins them with spaces, unquoted
    const cmd = `try { (Start-Process -FilePath ${q(exe)} -WorkingDirectory ${q(cwd)}${args.length ? ' -ArgumentList ' + args.map(a => q(spaced(String(a)))).join(',') : ''} -Verb RunAs -PassThru -ErrorAction Stop).Id } catch { 0 }`;
    return new Promise(done => require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 180000 },
      (e, out) => { const n = parseInt(String(out || '').trim(), 10); if (!(n > 0)) log('administrator start declined or failed', e ? e.message : ''); done(n > 0 ? n : 0); }));
  }

  // YouTube opens two ways: 'couch' = the TV app full screen, 'pc' = normal desktop youtube.com in a maximized window.
  // The chooser on screen sends the pick; anything else (the phone remote) uses "always" or the last pick.
  const ytPick = mode => ['pc', 'couch'].includes(mode) ? mode : ['pc', 'couch'].includes(state.ytAlways) ? state.ytAlways : (state.ytLast || 'couch');
  // A specific page of the same site (e.g. a video from the Home screen), or the app's own start page
  const sameSite = (home, u) => { try { return u && new URL(u).host === new URL(home).host ? u : home; } catch { return home; } };
  async function launch(game, openUrl, mode, noOwn) {
    if (game.launch.type === 'media') {
      clearTimeout(feedTimer);
      let a = game.launch.app;
      const pc = a.id === 'youtube' && ytPick(mode) === 'pc';
      // Couch YouTube runs in Orbit's own window (Edge only when that isn't possible)
      if (a.id === 'youtube' && !pc && a.userAgent && opts.tvExe && !noOwn) {
        state.ytLast = 'couch'; saveState(); feeds.stop();
        return launchOwnTv(game, a, sameSite(a.url, openUrl), openUrl);
      }
      // the hidden reader uses the same sign-in folder: it has to be closed first
      if (feeds.active()) { feeds.stop(); await new Promise(r => setTimeout(r, 1500)); }
      // TV & video apps open full screen in their own Edge window (Edge plays Netflix and others that need DRM).
      // Each app has its own profile folder so sign-ins are kept and the window can be tracked like a game.
      if (a.browser === 'brave') return launchBrave(game, a);
      if (a.id === 'youtube') { state.ytLast = pc ? 'pc' : 'couch'; saveState(); }
      // PC mode: plain desktop YouTube (no TV identity), the controller's touchpad as the mouse (see main.js pcInput)
      // (no debugging link: Google refuses to sign in while one is attached)
      if (pc) a = { ...a, url: 'https://www.youtube.com/', userAgent: null, input: 'pc', noDebug: true };
      // It opens in Brave (the same sign-in folder as the Brave tile); in Edge on a PC without Brave
      const brave = pc ? braveExe() : null, exe = brave || EDGE;
      if (!exe) return { ok: false, error: 'Microsoft Edge was not found.' };
      // the owner's sign-ins, or this person's own (see lib/people.js)
      const profile = people.appDir(brave ? { id: a.id, profile: 'brave' } : a);
      fs.mkdirSync(profile, { recursive: true });
      let url = sameSite(a.url, openUrl);
      // Home's videos carry the TV app's address: desktop YouTube has its own
      const vid = pc && (url.match(/\/tv#\/watch\?v=([\w-]+)/) || [])[1];
      if (vid) url = 'https://www.youtube.com/watch?v=' + vid;
      await folder.free(profile, log);           // a hidden reader left over from before would swallow the new window
      // Edge ignores --user-agent now, so TV-style apps (YouTube on TV) open on a black page first and get their
      // TV identity through the debugging link before the real page loads (see tvIdentity below).
      const first = a.userAgent ? 'data:text/html,<body style="background:%23000">' : url;
      const args = [`--app=${first}`, pc ? '--start-maximized' : '--start-fullscreen', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
        '--autoplay-policy=no-user-gesture-required', '--disable-features=Translate,msEdgeSidebarV2,msUndersideButton,UserAgentClientHint', '--disable-pinch'];
      // local debugging port: lets Orbit drive the page with the controller (D-pad highlight, select, back)
      if (!a.noDebug || a.userAgent) args.push('--remote-debugging-port=0');
      cdpLib.clearPort(profile);
      const start = () => bg(exe, args, { stdio: 'ignore', detached: true }), child = start();
      const r = { id: game.id, title: game.title, gamePid: child.pid, since: Date.now(), kind: 'media', input: a.input || 'mouse', profileDir: profile };
      running = r;
      followApp(r, child, game, () => syncSoon(8000), start);
      if (a.userAgent) tvIdentity(profile, a.userAgent, url, r).catch(e => log('tv identity failed', e.message));
      return { ok: true };
    }
    if (game.launch.type === 'url') {
      // Steam: "-silent -applaunch" goes straight into the game without showing the Steam library
      const steamId = (game.launch.url.match(/^steam:\/\/rungameid\/(\d+)$/) || [])[1];
      const where = require('./lib/steam');
      const steamExe = cfg().steamExe || where.steamExe();
      // Epic: the link goes straight to the launcher exe (url.dll did nothing when Epic wasn't running yet)
      // (the new launcher from December 2026 lives in the user's folder; the old one in Program Files)
      const epicExe = cfg().epicExe || where.epicExe();
      if (steamId && fs.existsSync(steamExe)) {
        bg(steamExe, ['-silent', '-applaunch', steamId], { detached: true, stdio: 'ignore', cwd: path.dirname(steamExe) });
      } else if (game.launch.url.startsWith('com.epicgames.launcher:') && fs.existsSync(epicExe)) {
        bg(epicExe, [game.launch.url], { detached: true, stdio: 'ignore', cwd: path.dirname(epicExe) });
      } else if (game.launch.url.startsWith('shell:AppsFolder\\')) {   // Xbox / Game Pass games (Microsoft Store apps)
        bg('explorer.exe', [game.launch.url], { detached: true, stdio: 'ignore' });
      } else {
        bg('rundll32.exe', ['url.dll,FileProtocolHandler', game.launch.url], { detached: true, stdio: 'ignore' });
      }
      const mode = game.launch.url.startsWith('steam:') ? 'steam' : 'epic';
      hideLaunchers();
      running = { id: game.id, title: game.title, gamePid: 0, since: Date.now(), kind: 'game' };
      running.helperPid = startSession(mode, 0, game.id, game.launch.url, game.installDir);
      return { ok: true };
    }
    // Epic / Amazon games from Orbit's Stores screen: their tool signs the game in and starts it, then Orbit follows
    // the game's own program (watchExe) so play time, game mode and the PS menu work as for any game
    if (game.launch.type === 'exe' && game.launch.watchExe) {
      if (!fs.existsSync(game.launch.path)) return { ok: false, error: 'The store tool is missing. Set it up again in Settings › Game extras.' };
      const child = spawn(game.launch.path, game.launch.args || [], { stdio: 'ignore', cwd: game.launch.cwd, detached: true, windowsHide: true });
      const want = game.launch.watchExe.toLowerCase(), until = Date.now() + 120000;
      // startingUntil: counts as running while its store tool signs in and starts it (there is no game to see yet)
      const r = { id: game.id, title: game.title, gamePid: 0, since: Date.now(), kind: 'game', startingUntil: until + 20000 };
      running = r;
      child.on('error', e => { r.startingUntil = 0; log('store launch failed', e.message); });
      child.on('exit', code => { if (code && !r.gamePid) { r.startingUntil = 0; log('store launch failed, code', code, game.title); notify('game', game.title, 'The store tool could not start this game. Check your sign-in in Settings › Game stores.'); } });
      child.unref();
      const look = () => execFile('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.ToLower() -eq '${want.replace(/'/g, "''")}' } | Select-Object -First 1).ProcessId`],
        { windowsHide: true, timeout: 15000 }, (e, out) => {
          if (running !== r || !r.startingUntil) return;
          const pid = parseInt(String(out || '').trim(), 10);
          if (pid > 0) { r.gamePid = pid; r.follow = true; r.helperPid = startSession('pid', pid, game.id, '', followDir(game)); return; }
          if (Date.now() < until) return setTimeout(look, 2000);
          log('store game never appeared', game.title); r.gamePid = child.pid; r.helperPid = startSession('pid', child.pid, game.id);
        });
      setTimeout(look, 1500);
      return { ok: true };
    }
    if (game.launch.type === 'exe') {   // GOG games: started directly
      if (!fs.existsSync(game.launch.path)) return { ok: false, error: 'The game was not found. Was it uninstalled?' };
      const args = game.launch.args || [], cwd = game.launch.cwd || path.dirname(game.launch.path);
      // Wait to hear whether it really started (before, a failed start still counted as playing and switched game mode on)
      let admin = false;
      let pid = await new Promise(done => {
        const child = spawn(game.launch.path, args, { stdio: 'ignore', cwd, detached: true });
        child.once('spawn', () => { child.unref(); done(child.pid); });
        child.once('error', e => { log('game failed', e.message); done(e.code === 'EACCES' ? -1 : 0); });
      });
      // Set to "Run as administrator" in Windows: start it the way the desktop does, so Windows shows its Allow prompt
      if (pid === -1) {
        log('game needs administrator, asking Windows', game.title);
        pid = await runAsAdmin(game.launch.path, args, cwd); admin = true;
        if (!pid) return { ok: false, error: `${game.title} needs administrator rights and Windows didn't start it. Choose Yes on the Windows prompt, or turn off "Run as administrator" in the game's Properties.` };
      }
      if (!pid) return { ok: false, error: `${game.title} couldn't start. Try starting it from the desktop once to see why.` };
      running = { id: game.id, title: game.title, gamePid: pid, since: Date.now(), kind: 'game', admin, follow: !!followDir(game) };
      running.helperPid = startSession('pid', pid, game.id, '', followDir(game));
      return { ok: true };
    }
    if (game.launch.type === 'rom') {
      const emu = (cfg().emulators || {})[game.platform];
      const label = PLATFORMS[game.platform].label;
      if (!emu || !emu.exe) return { ok: false, error: `No emulator is set up for ${label} yet.` };
      if (!fs.existsSync(emu.exe)) return { ok: false, error: `${emu.name || 'The emulator'} for ${label} was not found.` };
      if (!fs.existsSync(game.launch.path)) return { ok: false, error: 'The game file is missing.' };
      let args = (emu.args || ['{rom}']).map(a => a.replace('{rom}', game.launch.path));
      // Quick resume: PS2 games carry on where they were closed
      const resume = extras.resumeArgs(game, emu);
      if (resume) { const i = args.indexOf('--'); args = i >= 0 ? [...args.slice(0, i), ...resume, ...args.slice(i)] : [...resume, ...args]; }
      // SDL's own DualSense driver (HIDAPI) works over USB and both Bluetooth modes; mGBA's bindings assume it
      const env = { ...process.env, SDL_JOYSTICK_HIDAPI: '1', SDL_JOYSTICK_HIDAPI_PS5: '1' };
      const child = spawn(emu.exe, args, { stdio: 'ignore', cwd: path.dirname(emu.exe), env, windowsHide: false });
      child.on('error', e => log('emulator failed', e.message));
      child.unref();
      const r = { id: game.id, title: game.title, gamePid: child.pid, since: Date.now(), kind: 'game', game, emuExe: emu.exe };
      running = r;
      child.on('exit', () => { if (running === r) { endRun(r); running = null; } log('game closed', game.id); });
      r.helperPid = startSession('pid', child.pid, game.id);
      return { ok: true };
    }
    return { ok: false, error: 'Unknown game type.' };
  }

  // ---------- Actions used by the controller (main.js) and the page ----------
  function status() {
    const c = currentGame();
    if (!c || c.kind !== 'media') musicMode = false;
    return { running: c && { id: c.id, title: c.title, since: c.since, askClose: c.askClose || false, phase: c.windowPid || c.kind === 'media' ? null : startPhase(), kind: c.kind || 'game', input: c.input, window: !!c.windowPid, resize: !!(c.own ? c.own.connected : c.tv && !c.tv.c.closed), mini: !!c.mini }, failed: failed && Date.now() - failed.at < 60000 ? failed : null, padHelper: !!opts.padConnected(), musicMode, person: (people.current() || {}).id || null };
  }

  // ---------- Music mode: the screensaver over a TV app that keeps playing (e.g. Apple Music) ----------
  let musicMode = false;
  function setMusicMode(on) {
    const c = currentGame();
    if (on && (!c || c.kind !== 'media')) return { ok: false, error: 'No music app is open.' };
    musicMode = !!on;
    if (opts.onMusicMode) opts.onMusicMode(musicMode);
    if (!musicMode && c) resume();                       // back to the app
    log('music mode', musicMode ? 'on' : 'off');
    return { ok: true, musicMode };
  }
  // What's playing in the open app: the page's own media info (Apple Music, YouTube, Spotify all set it).
  let npCache = { at: 0, v: null };
  async function nowPlayingInfo() {
    const c = currentGame();
    if (!c || c.kind !== 'media' || !c.profileDir) return null;
    if (Date.now() - npCache.at < 3000) return npCache.v;
    let conn = null, v = null;
    try {
      const port = cdpLib.readPort(c.profileDir);
      const t = port && await cdpLib.pageTarget(port);
      if (t) {
        conn = await cdpLib.connect(t.webSocketDebuggerUrl);
        v = await Promise.race([cdpLib.evaluate(conn, `(() => {
          const m = navigator.mediaSession && navigator.mediaSession.metadata;
          let art = m && m.artwork && m.artwork.length ? m.artwork[m.artwork.length - 1].src : '';
          let title = m && m.title, artist = m && m.artist, album = m && m.album;
          try { const mk = window.MusicKit && MusicKit.getInstance(); const it = mk && mk.nowPlayingItem;
            if (it) { title = title || it.title; artist = artist || it.artistName; album = album || it.albumName;
              if (!art && it.artwork && it.artwork.url) art = it.artwork.url.replace('{w}', '600').replace('{h}', '600'); } } catch (e) {}
          const v = document.querySelector('video, audio');
          return title ? { title, artist: artist || '', album: album || '', art,
                           playing: navigator.mediaSession.playbackState !== 'paused' && !(v && v.paused) } : null;
        })()`), new Promise(r => setTimeout(() => r(null), 3000))]);
      }
    } catch (e) { v = null; }
    if (conn) conn.close();
    npCache = { at: Date.now(), v };
    return v;
  }
  // why: 'ps' = the PS button (that menu never offers to close a game), 'limit' = today's play time is up, 'menu' = asked by voice
  function askClose(why = 'menu') {
    const c = currentGame();
    if (c && !c.askClose) {
      c.askClose = why;
      // Pause the game while the question is up, so buttons don't reach it (like a console's home menu).
      const pid = c.windowPid || c.gamePid;
      if (pid && canPause(c)) setTimeout(() => { if (running === c && c.askClose && !c.paused) { pauseGame(pid, 'suspend'); c.paused = pid; log('paused', c.id); } }, 700);
    }
    return !!c;
  }
  // Runs a closing script. A game started as administrator can only be closed by an administrator, so Windows asks once.
  // When the game is still there afterwards (No on the prompt, a "save first?" box), closing can be tried again.
  const ADMIN_NOTE = 'This game runs as administrator, so Windows asks for permission to close it: choose Yes. Or quit from the game\'s own menu.';
  function endScript(c, ps, pids) {
    const enc = s => Buffer.from(s, 'utf16le').toString('base64');
    const run = c.admin ? `try { Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${enc(ps)}' } catch {}` : ps;
    const h = bg('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc(run)]);
    const again = () => { if (running === c) { c.closing = false; if (pids.some(alive)) log('still running after close', c.id); } };
    h.on('exit', () => setTimeout(again, 1500)); h.on('error', again);
  }
  function close() {
    const c = currentGame();
    if (!c) return { ok: false, error: 'No game is running.' };
    if (c.closing) return { ok: true };
    const pid = c.windowPid || c.gamePid;
    if (!pid) return { ok: false, error: 'The game window was not found yet.' };
    c.closing = true; c.askClose = false; starting = null;
    unpause(c);
    // Ask the game to close (as if its window's X was pressed); force it after 5 seconds. Apps close at once.
    const wait = c.kind === 'media' ? 1500 : 5000;
    const ps = `$p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if ($p) { try { $null = $p.CloseMainWindow() } catch {}; if (-not $p.WaitForExit(${wait})) { try { $p.Kill() } catch {} } }`;
    endScript(c, ps, [pid]);
    log('close requested', c.id, pid, c.admin ? '(administrator)' : '');
    return { ok: true, title: c.title, ...(c.admin ? { note: ADMIN_NOTE } : {}) };
  }
  // A frozen game: ended at once, with everything it started (the owner said yes to "Force close" first)
  function forceClose() {
    const c = currentGame();
    if (!c) return { ok: false, error: 'No game is running.' };
    const pids = [...new Set([c.windowPid, c.gamePid].filter(Boolean))].map(Number);
    if (!pids.length) return { ok: false, error: "The game's window was not found, so Orbit can't tell which program to end." };
    c.closing = true; c.askClose = false; starting = null;
    unpause(c);
    endScript(c, pids.map(pid => `taskkill.exe /PID ${pid} /T /F`).join('; '), pids);
    log('force close', c.id, pids.join(','), c.admin ? '(administrator)' : '');
    return { ok: true, title: c.title, ...(c.admin ? { note: ADMIN_NOTE } : {}) };
  }
  // While a game starts through a launcher (Steam, Epic, EA, Ubisoft, Battle.net, GOG), each launcher window that
  // pops up is minimised once, so the TV keeps showing Orbit's "Starting…" screen. Sign-in boxes and other
  // dialogs that belong to a launcher window stay where they are. Stops after a minute.
  function hideLaunchers() {
    const ps = `Add-Type @"
using System; using System.Runtime.InteropServices;
public static class OrbitL { public delegate bool EP(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int c); }
"@
$names = 'EpicGamesLauncher','steam','steamwebhelper','EADesktop','upc','UbisoftConnect','Battle.net','GalaxyClient'
$seen = @{}; $end = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $end) {
  $ids = @{}; Get-Process -Name $names -ErrorAction SilentlyContinue | % { $ids[[uint32]$_.Id] = 1 }
  if ($ids.Count) {
    $cb = [OrbitL+EP]{ param($h, $l)
      if ([OrbitL]::IsWindowVisible($h) -and -not [OrbitL]::IsIconic($h) -and [OrbitL]::GetWindow($h, 4) -eq [IntPtr]::Zero -and [OrbitL]::GetWindowTextLength($h) -gt 0) {
        $p = [uint32]0; [void][OrbitL]::GetWindowThreadProcessId($h, [ref]$p)
        if ($ids.ContainsKey($p) -and -not $seen.ContainsKey([int64]$h)) { $seen[[int64]$h] = 1; [void][OrbitL]::ShowWindowAsync($h, 6) } }
      $true }
    [void][OrbitL]::EnumWindows($cb, [IntPtr]::Zero)
  }
  Start-Sleep -Milliseconds 700
}`;
    const h = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { stdio: 'ignore', windowsHide: true });
    h.on('error', e => log('launcher hide failed', e.message));
  }
  function resume() {
    const c = currentGame();
    if (c) { c.askClose = false; unpause(c); }
    const pid = c && (c.windowPid || c.gamePid);
    if (pid) startSession('focus', pid, c.id);
    if (c && c.mini && opts.onMini) opts.onMini(true);      // back to a small video: Orbit steps aside again so the desktop shows
    return !!c;
  }
  function broadcast(a) { for (const c of inputClients) c.write(`data: ${a}\n\n`); }
  const runningRaw = () => currentGame();
  // An app closed and opened again within seconds: what the helper of the first one still has to say is not about this one
  const lateNews = pid => running.kind === 'media' && !!pid && Number(pid) !== running.gamePid;

  // ---------- HTTP ----------
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
  function sendFile(res, base, rel) {
    const file = path.normalize(path.join(base, rel));
    if (!file.startsWith(path.normalize(base).replace(/[\\/]+$/, '') + path.sep)) { res.writeHead(403); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    });
  }
  const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  // What was sent, always as an object (up to 5 MB)
  const body = req => new Promise(r => {
    const parts = []; let size = 0;
    req.on('data', c => { size += c.length; if (size <= 5e6) parts.push(c); });
    req.on('error', () => r({}));
    req.on('end', () => { try { const v = JSON.parse(size > 5e6 ? '{}' : Buffer.concat(parts).toString('utf8') || '{}'); r(v && typeof v === 'object' ? v : {}); } catch { r({}); } });
  });
  // Only Orbit's own pages may use this server. A website open in a browser on this PC could otherwise press
  // buttons here (start or close games, change settings) without anyone noticing. Programs on the PC send no Origin.
  const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
  function allowed(req) {
    if (!LOCAL.test(req.headers.host || '')) return false;
    if (req.method === 'GET' || req.method === 'HEAD') return true;
    const from = req.headers.origin || req.headers.referer;
    if (!from) return true;
    try { const u = new URL(from); return LOCAL.test(u.hostname) && u.port === String(PORT); } catch { return false; }
  }

  // A game has started (or came back after restarting itself): game mode, lag report, frame counter, Discord
  async function gameStarted(game) {
    lagReport.start(game, Date.now(), programsOf(game).names).catch(e => log('lag report', e.message));
    try { perf.onStart(game); } catch (e) { log('perf', e.message); }
    x2.playing(game).catch(e => log('discord', e.message));
    await gamemode.enter({ auto: true, game: game.title, id: game.id }).catch(e => log('game mode', e.message));
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (!allowed(req)) return json(res, 403, { ok: false, error: 'Not allowed.' });
      await handle(req, res);
    } catch (e) {
      const bad = e instanceof URIError || e.code === 'ERR_INVALID_URL';
      if (!bad) log('request failed', req.method, String(req.url).split('?')[0], e.stack || e);
      if (res.headersSent) res.destroy(); else json(res, bad ? 400 : 500, { ok: false, error: bad ? 'Bad address.' : e.message || 'Something went wrong.' });
    }
  });
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = decodeURIComponent(url.pathname);

    if (p === '/api/ping') return json(res, 200, { ok: true });
    // Learn mode's pages and their API (lib/learnhub.js)
    if (p.startsWith('/api/lx/') && await learnhub.handle(p, url, req, res, body, json)) return;
    if (p === '/learn' || p === '/learn/') return sendFile(res, PUBLIC, 'learn/learn.html');
    if (p === '/learn/trading') return sendFile(res, PUBLIC, 'learn/trading.html');
    if (p === '/api/library') {
      const entries = allEntries();
      return json(res, 200, { games: entries.map(g => ({ ...g, info: gameInfo.get(g.id), gallery: g.platform === 'media' ? null : gallery.get(g.id), lastPlayed: state.lastPlayed[g.id] || 0, plays: state.plays[g.id] || 0, fav: !!state.favs[g.id], playtime: Math.round(state.playtime[g.id] || 0), pad: g.platform === 'pc' ? pad.get(g.id) || { ds4: false, hide: false } : undefined })), platforms: platformsInUse(entries), scanning });
    }
    if (p === '/api/rescan' && req.method === 'POST') { rescan(); return json(res, 200, { ok: true }); }
    // PS5 controller as Xbox (DS4Windows) and hiding the real one (HidHide), per PC game: see lib/padmap.js
    if (p === '/api/pad' && req.method === 'POST') { const b = await body(req); return json(res, 200, await pad.set(b.id, b)); }
    // Games the user adds by hand (config "customGames")
    if (p === '/api/custom/add' && req.method === 'POST') return json(res, 200, await addCustomGame());
    if (p === '/api/custom/remove' && req.method === 'POST') {
      const { id } = await body(req), c = cfg();
      const before = (c.customGames || []).length;
      c.customGames = (c.customGames || []).filter(x => customId(x) !== id);
      if (c.customGames.length === before) return json(res, 404, { ok: false, error: 'Not a game you added.' });
      writeCfg(c); pad.forget(id); await rescan();
      return json(res, 200, { ok: true });
    }
    if (p === '/api/custom/rename' && req.method === 'POST') {
      const { id, title } = await body(req), c = cfg();
      const t = String(title || '').trim().slice(0, 80);
      const entry = (c.customGames || []).find(x => customId(x) === id);
      if (!entry || !t) return json(res, 400, { ok: false, error: 'Could not rename it.' });
      entry.id = id.replace(/^custom-/, ''); entry.title = t;    // the id stays, so play time and settings are kept
      writeCfg(c); await rescan();
      return json(res, 200, { ok: true, title: t });
    }
    // ---------- Game options panel ----------
    if (p === '/api/game/opts') {
      const g = findEntry(url.searchParams.get('id') || '');
      if (!g) return json(res, 404, { ok: false, error: 'Not found.' });
      return json(res, 200, { ok: true, game: { ...g, playtime: Math.round(state.playtime[g.id] || 0), lastPlayed: state.lastPlayed[g.id] || 0, plays: state.plays[g.id] || 0, fav: !!(state.favs || {})[g.id], pad: g.platform === 'pc' ? pad.get(g.id) || { ds4: false, hide: false } : undefined },
        folder: glib.folderOf(g), custom: String(g.id).startsWith('custom-'), coverKey: !!cfg().steamGridKey });
    }
    if (p === '/api/game/set' && req.method === 'POST') {
      const b = await body(req), g = findEntry(b.id);
      if (!g) return json(res, 404, { ok: false, error: 'Not found.' });
      const change = {};
      if ('title' in b) { const t = String(b.title || '').trim().slice(0, 80); change.title = t && t !== (g.origTitle || g.title) ? t : ''; }
      if ('args' in b) change.args = String(b.args || '').trim().slice(0, 300);
      if ('fpsCap' in b) change.fpsCap = [0, 30, 40, 45, 60, 90, 120].includes(+b.fpsCap) ? +b.fpsCap : 0;
      if ('kbm' in b) change.kbm = b.kbm ? 1 : 0;
      const o = glib.setOverride(g.id, change);
      if ('kbm' in b && b.kbm && tools && !tools.has('antimicrox')) return json(res, 200, { ok: true, game: findEntry(g.id), note: 'Saved. AntiMicroX is not installed yet: set it up in Settings › Game extras.' });
      let note;
      if ('fpsCap' in b && perf) await perf.applyCap(g, o.fpsCap || 0).then(r => { note = r && r.note; }, e => { log('fps cap', e.message); note = 'Saved, but the frame limit could not be set: ' + e.message; });
      return json(res, 200, { ok: true, game: findEntry(g.id), ...(note ? { note } : {}) });
    }
    if (p === '/api/game/extra') {
      const g = findEntry(url.searchParams.get('id') || '');
      return json(res, 200, g ? await gextra.extra(g) : {});
    }
    if (p === '/api/game/pcgw') {
      const g = findEntry(url.searchParams.get('id') || '');
      return json(res, 200, g ? await gextra.pcgw(g) : { ok: false, error: 'Not found.' });
    }
    if (p === '/api/game/controls') {
      if (req.method !== 'POST') { const pic = gextra.controlsPic(url.searchParams.get('id') || ''); return json(res, 200, { pic }); }
      const b = await body(req), g = findEntry(b.id);
      return json(res, 200, g ? await gextra.setControls(g, b) : { ok: false, error: 'Not found.' });
    }
    if (p === '/api/game/hide' && req.method === 'POST') {
      const g = findEntry((await body(req)).id);
      if (!g) return json(res, 404, { ok: false, error: 'Not found.' });
      glib.hide({ ...g, title: g.origTitle || g.title }); return json(res, 200, { ok: true });
    }
    if (p === '/api/game/unhide' && req.method === 'POST') { const { id } = await body(req); glib.unhide(String(id || '')); await rescan(); return json(res, 200, { ok: true }); }
    if (p === '/api/game/hidden') return json(res, 200, { hidden: glib.hiddenList(), added: (cfg().customGames || []).map(c => ({ id: customId(c), title: c.title, exe: c.exe })) });
    if (p === '/api/game/folder' && req.method === 'POST') {
      const g = findEntry((await body(req)).id);
      return json(res, 200, g && glib.openFolder(g) ? { ok: true } : { ok: false, error: "Couldn't find this game's folder." });
    }
    if (p === '/api/covers') {
      const g = findEntry(url.searchParams.get('id') || '');
      if (!g) return json(res, 404, { ok: false, error: 'Not found.' });
      return json(res, 200, { ok: true, choices: await glib.coverChoices(g), key: !!cfg().steamGridKey });
    }
    if (p === '/api/covers/set' && req.method === 'POST') {
      const b = await body(req), g = findEntry(b.id);
      if (!g) return json(res, 404, { ok: false, error: 'Not found.' });
      try {
        if (b.reset) { await glib.clearCover(g.id); return json(res, 200, { ok: true }); }
        if (b.fromPc) { const pic = await glib.coverFromPc(g); return json(res, 200, pic ? { ok: true, pic } : { ok: false, canceled: true }); }
        if (!/^https:\/\/(cdn\.cloudflare\.steamstatic\.com|cdn2\.steamgriddb\.com|cdn\.steamgriddb\.com|steamcdn-a\.akamaihd\.net|shared\.[a-z.]*steamstatic\.com)\//.test(String(b.url || ''))) return json(res, 400, { ok: false, error: 'Unknown picture source.' });
        return json(res, 200, { ok: true, pic: await glib.setCover(g, b.url) });
      } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    if (p === '/api/settings/key' && req.method === 'POST') {   // free keys the user pastes in (SteamGridDB, Steam, RetroAchievements)
      const b = await body(req), c = cfg(), names = ['steamGridKey', 'steamApiKey', 'steamId', 'raUser', 'raKey', 'discordAppId'];
      if (!names.includes(b.name)) return json(res, 400, { ok: false });
      const v = String(b.value || '').trim().slice(0, 120);
      if (v) c[b.name] = v; else delete c[b.name];
      writeCfg(c); return json(res, 200, { ok: true });
    }
    if (p === '/api/settings/keys') { const c = cfg(); return json(res, 200, { steamGridKey: !!c.steamGridKey, steamApiKey: !!c.steamApiKey, steamId: c.steamId || gextra.steamId() || '', raUser: c.raUser || '', raKey: !!c.raKey, discordAppId: !!c.discordAppId }); }
    // ---------- Helper programs (downloaded only when you say yes), live numbers, extras ----------
    if (p.startsWith('/api/gs/') && await gamestores.handle(p, url, req, res, body, json)) return;
    if (p === '/api/tools') return json(res, 200, { tools: tools.list() });
    if (p === '/api/tools/info') { try { return json(res, 200, { ok: true, ...(await tools.release(url.searchParams.get('name') || '')) }); } catch (e) { return json(res, 200, { ok: false, error: e.message }); } }
    if (p === '/api/tools/setup' && req.method === 'POST') { const b = await body(req); try { return json(res, 200, await tools.setup(b.name, b.url)); } catch (e) { return json(res, 200, { ok: false, error: e.message }); } }
    if (p === '/api/perf/live') return json(res, 200, await perf.live());
    if (p === '/api/perf/allow-fps' && req.method === 'POST') return json(res, 200, perf.allowFps());
    if (p === '/api/free-games') return json(res, 200, { games: cfg().freeGamesRow === false ? [] : await x2.freeGames() });
    if (p === '/api/deals') return json(res, 200, { deals: await x2.deals(url.searchParams.get('title') || '') });
    if (p === '/api/backup') {
      if (req.method === 'POST') { try { return json(res, 200, await x2.backup()); } catch (e) { return json(res, 200, { ok: false, error: e.message }); } }
      return json(res, 200, { backups: await x2.backups() });
    }
    if (p === '/api/backup/restore' && req.method === 'POST') { const b = await body(req); const r = await x2.restore(b.name).catch(e => ({ ok: false, error: e.message })); if (r.ok) { const s = freshState(); for (const k of Object.keys(state)) delete state[k]; Object.assign(state, s); library = loadJson(LIB_FILE, library); rescan(); } return json(res, 200, r); }
    if (p === '/api/settings/flag' && req.method === 'POST') {   // simple on/off settings for the new features
      const b = await body(req), c = cfg();
      if (!['moreStores', 'discordStatus', 'freeGamesRow', 'perfOverlay'].includes(b.name)) return json(res, 400, { ok: false });
      c[b.name] = !!b.value; writeCfg(c); if (b.name === 'moreStores') rescan(); return json(res, 200, { ok: true });
    }
    if (p === '/api/settings/flags') { const c = cfg(); return json(res, 200, { moreStores: c.moreStores !== false, discordStatus: c.discordStatus !== false, freeGamesRow: c.freeGamesRow !== false, perfOverlay: c.perfOverlay !== false }); }
    if (p === '/api/youtube/card' && req.method === 'POST') { if (opts.onYtCard) opts.onYtCard(); return json(res, 200, { ok: true }); }
    // YouTube PC / couch: { always: 'ask'|'pc'|'couch', last } (YouTube's options change "always")
    if (p === '/api/youtube/mode') {
      if (req.method === 'POST') { const b = await body(req); if (['ask', 'pc', 'couch'].includes(b.always)) { state.ytAlways = b.always; saveState(); } }
      return json(res, 200, { always: state.ytAlways || 'ask', last: state.ytLast || 'couch' });
    }
    if (p === '/api/launch' && req.method === 'POST') {
      const { id, url: openUrl, mode } = await body(req);
      const game = allEntries().find(g => g.id === id);
      if (!game) return json(res, 404, { ok: false, error: 'Game not found.' });
      if (id === 'media-apple-music' && !openUrl && opts.onMusicRoom) { opts.onMusicRoom(true); return json(res, 200, { ok: true, room: true }); }
      const cur = currentGame();
      if (cur) return json(res, 409, { ok: false, busy: true, running: status().running, error: `${cur.title} is still running. Close it first.` });
      if (launching) return json(res, 409, { ok: false, busy: true, starting: true, error: `${launching} is starting.` });
      if (game.launch.type === 'media' && gamemode.isOn()) return json(res, 409, { ok: false, error: 'Exit game mode to use apps.' });
      if (outside) { const o = outside; outside = null; endRun(o); }
      launching = game.title; failed = null; starting = game.launch.type === 'media' ? null : { game };
      let r;
      try {
        if (game.platform === 'pc') await pad.beforeLaunch(game.id).catch(e => log('padmap', e.message));
        r = await launch(game, openUrl, mode);
      } finally { launching = ''; }
      // Starting a game switches game mode on by itself (unless turned off in the menu)
      if (r.ok && game.launch.type !== 'media') { gamemode.clearOptOut(); gameStarted(game); }
      if (r.ok && game.launch.type === 'media' && (game.launch.app && game.launch.app.subtitle) !== 'Music') gamemode.watch(true).catch(e => log('watch mode', e.message));
      log('launch', id, JSON.stringify(r));
      if (r.ok && game.launch.type === 'media' && music.running()) music.cmd('pause').catch(() => {});
      if (r.ok) { state.lastPlayed[id] = Date.now(); state.plays[id] = (state.plays[id] || 0) + 1; saveState(); people.noteUse(game.launch.type === 'media' ? game.launch.app.id : 'games'); }
      return json(res, r.ok ? 200 : 409, r);
    }
    // Learn mode (Orbit's own lessons), full screen like a TV app
    if ((p === '/api/learn/open' || p === '/api/page/open') && req.method === 'POST') {
      const b = await body(req);
      const subj = String(b.subject || '').replace(/[^a-z0-9-]/gi, '');
      const page = b.page === 'trading' ? 'trading' : 'learn';
      const hash = String(b.hash || '').replace(/[^a-z0-9/-]/gi, '') || subj || (page === 'trading' ? 'learn/continue' : 'home');
      // Not pages of Orbit
      if (b.page === 'chat' || (page === 'trading' && /^(practice|lab)\b/.test(hash))) return json(res, 200, { ok: false, error: "That page isn't in Orbit." });
      const cur = currentGame();
      if (cur) return json(res, 409, { ok: false, error: `${cur.title} is still running. Close it first.` });
      if (gamemode.isOn()) return json(res, 409, { ok: false, error: 'Exit game mode to use Learn mode.' });
      const who = people.current();
      const q = new URLSearchParams({ tv: '1', who: who ? (who.voice || who.name) : '' }).toString();
      const url = `/learn${page === 'trading' ? '/trading' : ''}?${q}#${hash}`;      // Orbit's own pages: same address as Orbit
      if (!b.ui && opts.onView) opts.onView('page:' + url);      // asked for from outside (by voice): show it in Orbit's window
      people.noteUse('learn');
      return json(res, 200, { ok: true, url });
    }
    // A mode asked for from outside (by voice)
    if (p === '/api/view' && req.method === 'POST') { const b = await body(req); if (opts.onView) opts.onView(String(b.view || '')); return json(res, 200, { ok: true }); }
    // People (profiles): list, add/edit, remove, switch (by id or by voice name), sign in to an app
    if (p === '/api/people') return json(res, 200, people.view());
    if (p.startsWith('/api/people/') && req.method === 'POST') {
      const b = await body(req), what = p.slice(12);
      if (what === 'save') {
        const r = people.save(b);
        if (r.ok && people.current() && people.current().id === r.person.id) { const k = JSON.stringify(musicRoots()); if (k !== musicKey) { try { await music.stop(); } catch {} music = makeMusic(musicRoots()); musicKey = k; } }
        return json(res, r.ok ? 200 : 400, r);
      }
      if (what === 'remove') {
        if (people.current() && people.current().id === b.id) await switchPerson(people.owner(), 'removed');
        return json(res, 200, people.remove(b.id));
      }
      if (what === 'switch') {
        const who = people.find(b);
        if (!who) return json(res, 404, { ok: false, error: 'No profile for that person.' });
        return json(res, 200, await switchPerson(who, b.voice ? 'voice' : 'menu'));
      }
      if (what === 'signin') return json(res, 200, await signIn(b.person, b.service));
      if (what === 'use') { people.noteUse(String(b.kind || '').slice(0, 30)); return json(res, 200, { ok: true }); }
      return json(res, 404, { error: 'unknown' });
    }
    if (p === '/api/status') return json(res, 200, status());
    // Save backups (lib/saves.js): list, back up now, restore, on/off
    if (p === '/api/saves' || p.startsWith('/api/saves/')) {
      const what = p.slice(11), b = req.method === 'POST' ? await body(req) : {};
      if (what === 'set') return json(res, 200, saves.setOn(b.on !== false));
      const id = b.id || new URL(req.url, 'http://x').searchParams.get('id');
      const game = allEntries().find(g => g.id === id);
      if (!game) return json(res, 404, { ok: false, error: 'Game not found.' });
      if (!what) return json(res, 200, await saves.info(game));
      if (req.method !== 'POST') return json(res, 405, { ok: false });
      const cur = currentGame();
      if (cur && cur.kind !== 'media') return json(res, 200, { ok: false, error: `Close ${cur.title} first.` });
      return json(res, 200, what === 'restore' ? await saves.restore(game, b.backup) : await saves.backup(game));
    }
    if (p === '/api/wall') return json(res, 200, { pics: steamwall.pics(), shows: saverArt() });
    // Game mode (see lib/gamemode.js)
    if (p === '/api/game-mode') {
      if (req.method === 'POST') {
        const b = await body(req);
        if (b.on === false) return json(res, 200, await gamemode.exit());
        // "A game started" from another program: only believed for a game Orbit knows. Unreal Editor, for one,
        // sits in the Epic Games folder and is work, not a game.
        if (b.auto && !knownGame(b.game)) return json(res, 200, { ok: false, reason: 'not-a-game' });
        if (b.auto) gamemode.noteAutoGame(b.game);
        return json(res, 200, await gamemode.enter({ auto: !!b.auto, from: b.from || '', game: b.game || '' }));
      }
      return json(res, 200, gamemode.status());
    }
    if (p === '/api/game-mode/apps') {
      if (req.method === 'POST') { const b = await body(req); return json(res, 200, await gamemode.setApps(b.apps)); }
      return json(res, 200, { apps: await gamemode.candidates() });
    }
    if (p === '/api/game-mode/auto' && req.method === 'POST') { const b = await body(req); return json(res, 200, gamemode.setAuto(b.on !== false)); }
    // The optional game helper (lib/helper.js): set up / removed only from Settings, after the owner said yes
    if (p === '/api/game-mode/helper') {
      if (req.method === 'POST') { const b = await body(req); return json(res, 200, b.remove ? await helper.remove() : await helper.install({ afterburner: b.afterburner === true })); }
      return json(res, 200, helper.status());
    }
    // Files (lib/files.js) and pop-ups
    if (p === '/api/notes') { const after = +(url.searchParams.get('after') || 0); return json(res, 200, { last: noteId, lib: libVersion, notes: notes.filter(n => n.id > after) }); }
    if (p === '/api/files') {
      if (req.method === 'POST') { const b = await body(req); return json(res, 200, b.do === 'delete' ? await files.remove(b.root, b.rel) : await files.open(b.root, b.rel)); }
      const root = url.searchParams.get('root');
      return json(res, 200, root ? await files.list(root, url.searchParams.get('rel') || '') : { roots: await files.roots() });
    }
    if (p === '/api/files/raw') return files.raw(url.searchParams.get('root'), url.searchParams.get('rel') || '', req, res);
    // "This PC" in Settings (lib/system.js)
    if (p === '/api/system' && req.method === 'GET' && /\bonly=volume\b/.test(req.url)) return json(res, 200, await system.volume());
    if (p === '/api/system') return json(res, 200, req.method === 'POST' ? await system.act(await body(req)) : await system.info());
    if (p === '/api/lag-report') return json(res, 200, { last: lagReport.last(), running: lagReport.running() });
    if (p === '/api/music') return json(res, 200, { ...music.status(), now: music.running() ? await music.info(true) : null });
    if (p.startsWith('/api/music/') && req.method === 'POST') {
      const b = await body(req), what = p.slice(11);
      if (what === 'apple') return json(res, 200, b.step === 'use' ? await music.useApple() : await music.prepareApple());
      if (what === 'open') return json(res, 200, await music.check());
      if (what === 'cmd') return json(res, 200, { ok: await music.cmd(b.action, b.arg), now: await music.info(true) });
      if (what === 'search') return json(res, 200, await music.search(b.q, b.source));
      if (what === 'play') return json(res, 200, b.queue ? { ok: true, queued: await music.enqueue(b.item) } : { ok: await music.play(b.item || {}) });
      if (what === 'show') return json(res, 200, { ok: await music.show(b.what || '') });
      if (what === 'signin') return json(res, 200, await music.startSignIn(b.which || 'yt'));
      if (what === 'library') return json(res, 200, await music.library());
      if (what === 'top') return json(res, 200, await music.top(b.country));
      if (what === 'upnext') return json(res, 200, await music.upNext());
      if (what === 'foryou') {
        // YouTube Music's own home for you, plus artists like the one this person plays most
        const who = people.current() || {}, s = activity.summary(who.id, 'all'), fav = s.artists[0];
        const [home, like] = await Promise.all([music.forYou(b.country), fav ? music.related(fav.title).catch(() => null) : null]);
        return json(res, 200, { ...home, who: who.name || '', because: like && like.items.length ? like : null, mySongs: s.songs });
      }
      if (what === 'artiststats') { const who = people.current() || {}; return json(res, 200, activity.artistStats(who.id, b.name || '')); }
      if (what === 'request') return json(res, 200, await music.request(b.q || ''));   // "play heartless by kanye west" (a voice assistant)
      if (what === 'service') return json(res, 200, await music.setService(b.service));
      if (what === 'pref') return json(res, 200, music.setPref(b.k, b.v));
      if (what === 'stop') return json(res, 200, await music.stop());
      if (what === 'source') return json(res, 200, await music.useSource(b.source));
      if (what === 'mymix') return json(res, 200, await music.myMix(b.source));
      return json(res, 404, { error: 'unknown' });
    }
    if (p === '/api/music/lyrics') return json(res, 200, await musicInfo.lyrics({ title: url.searchParams.get('title'), artist: url.searchParams.get('artist'), album: url.searchParams.get('album'), duration: +url.searchParams.get('duration') || 0 }));
    if (p === '/api/music/artist') {
      const name = url.searchParams.get('name') || '';
      const [wiki, found] = await Promise.all([musicInfo.artist(name), music.search(musicInfo.clean('', name).artist || name, url.searchParams.get('source')).catch(() => null)]);
      const low = s => String(s || '').toLowerCase();
      const n = low(musicInfo.clean('', name).artist || name);
      const songs = ((found && found.songs) || []).filter(s => low(s.sub).includes(n)).slice(0, 6);
      const albums = ((found && found.albums) || []).filter(s => low(s.sub).includes(n) || !s.sub).slice(0, 6);
      const art = ((found && found.artists) || []).find(a => low(a.title) === n);
      return json(res, 200, { ...wiki, songs, albums, photo: (art && art.art) || '' });
    }
    if (p === '/api/music-room' && req.method === 'POST') { const b = await body(req); if (opts.onMusicRoom) opts.onMusicRoom(b.on !== false); return json(res, 200, { ok: true }); }
    if (p === '/api/music-mode' &&req.method === 'POST') { const { on } = await body(req); return json(res, 200, setMusicMode(on !== false)); }
    if (p === '/api/nowplaying') return json(res, 200, { app: (currentGame() || {}).title || null, track: await nowPlayingInfo() });
    if (p === '/api/ready') return json(res, 200, await readyCheck());
    if (p === '/api/setup') { if (req.method === 'POST') runSetup(); return json(res, 200, { ...setupState, fresh: setup.isFresh(HOME) }); }
    if (p === '/api/emus') return json(res, 200, { consoles: emus.status(HOME) });
    if (p === '/api/emus/import' && req.method === 'POST') {
      const b = await body(req);
      try { const added = await emus.importFiles(HOME, b.sys, b.kind, b.path); log('bios import', b.sys, b.kind, added.join('; ')); return json(res, 200, { ok: true, added, consoles: emus.status(HOME) }); }
      catch (e) { return json(res, 200, { ok: false, error: e.message, consoles: emus.status(HOME) }); }
    }
    // The emulators themselves: which are here, and download or update them ({ ids: 'missing' | 'installed' | ['pcsx2', ...] })
    if (p === '/api/emus/list') return json(res, 200, { emus: emus.list(HOME), get: emuGet.state() });
    if (p === '/api/emus/get' && req.method === 'POST') {
      const b = await body(req);
      if (currentGame()) return json(res, 409, { ok: false, error: 'Close the game first.' });
      return json(res, 200, { ok: true, get: emuGet.get(b.ids || 'missing') });
    }
    if (p === '/api/stats') return json(res, 200, extras.stats());
    if (p === '/api/mystats') { const who = people.current() || {}; return json(res, 200, { who: who.name || '', ...activity.summary(who.id, url.searchParams.get('range') || 'week') }); }
    if (p === '/api/lounge/live') return json(res, 200, await loungeLive());
    if (p === '/api/fav' && req.method === 'POST') { const { id } = await body(req); if (!findEntry(id)) return json(res, 404, { ok: false, error: 'Not found.' }); return json(res, 200, { fav: extras.toggleFav(id) }); }
    if (p === '/api/screenshots') return json(res, 200, { items: extras.shots() });
    if (p === '/api/friends') return json(res, 200, await extras.getFriends());
    if (p.startsWith('/shots/')) return sendFile(res, extras.SHOTS, p.slice(7));
    if (p === '/api/youtube') return json(res, 200, { videos: await youtubeFeed() });
    if (p === '/api/feeds') return json(res, 200, feeds.get());
    if (p === '/api/feeds/sync' && req.method === 'POST') { if (currentGame()) return json(res, 409, { ok: false, error: 'Close the game or app first.' }); return json(res, 200, await feeds.sync()); }
    if (p === '/api/input-stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(`data: hello\n\n`);
      inputClients.add(res); req.on('close', () => inputClients.delete(res));
      return;
    }
    if (p === '/api/ask-close' && req.method === 'POST') return json(res, 200, { ok: askClose() });
    if (p === '/api/force-close' && req.method === 'POST') return json(res, 200, forceClose());
    if (p === '/api/ended' && req.method === 'POST') {
      const { id, why, pid } = await body(req);
      if (running && running.id === id && (running.moving || lateNews(pid))) return json(res, 200, { ok: true });      // the app is only changing programs (see followApp)
      if (running && running.id === id) { running.closed = true; endRun(running); }
      // It never showed a window: say why on the "Starting…" screen (nothing when you cancelled it yourself)
      if (starting && starting.game.id === id) { if (why) failed = { id, title: starting.game.title, text: launchwatch.failure(starting.game, why, starting.step), at: Date.now() }; starting = null; }
      log('session ended', id, why || '');
      if (String(id).startsWith('media-')) syncSoon(8000);
      // (a late message about the last game must not pull Orbit over the one that just started)
      if (opts.onGameEnded && (!currentGame() || running.id === id)) opts.onGameEnded();
      return json(res, 200, { ok: true });
    }
    if (p === '/api/active' && req.method === 'POST') {   // the helper found the game window (or it came back after a restart)
      const { id, pid } = await body(req);
      if (running && running.id === id && lateNews(pid)) return json(res, 200, { ok: true });
      if (starting && starting.game.id === id) starting = null;
      if (running && running.id === id) {
        const r = running, back = r.counted;
        r.closed = false;
        const found = () => { if (r.kind !== 'media') { gamemode.gameFound(pid).catch(() => {}); lagReport.windowFound(pid).catch(() => {}); } };
        const fresh = pid && (r.windowPid !== pid || back);
        if (pid) r.windowPid = pid;
        if (back) {      // it had ended and came back (the game restarted itself): a new stretch of play time starts now
          r.counted = false; r.closing = false; r.since = Date.now();
          const g = r.kind !== 'media' && findEntry(id);
          if (g) gameStarted(g).then(() => { if (fresh && running === r && !r.counted) found(); });
        } else if (fresh) found();
      }
      log('session active', id, pid || '');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/media/window' && req.method === 'POST') {
      const b = await body(req);
      return json(res, 200, await mediaWindow(['small', 'full'].includes(b.cmd) ? b.cmd : 'toggle').catch(e => ({ ok: false, error: e.message })));
    }
    if (p === '/api/close' && req.method === 'POST') { const b = await body(req).catch(() => null); if (b && b.from) log('close asked from', b.from); if (opts.onView) opts.onView('close-page'); return json(res, 200, close()); }
    if (p === '/api/resume' && req.method === 'POST') return json(res, 200, { ok: resume() });
    if (p.startsWith('/media/')) return sendFile(res, MEDIA, p.slice(7));
    return sendFile(res, PUBLIC, p === '/' ? 'index.html' : p.slice(1));
  }

  // The check at the end of setup (and Settings › Check this PC): what works, and what still needs a hand
  async function readyCheck() {
    const steam = require('./lib/steam'), pc = library.filter(g => g.platform === 'pc'), by = {};
    for (const g of pc) by[g.source] = (by[g.source] || 0) + 1;
    const cons = emus.status(HOME).filter(c => c.emulator), ok = cons.filter(c => c.items.every(i => i.ok || !i.required));
    return { games: library.length, pc: pc.length, console: library.length - pc.length, stores: by, steam: !!steam.steamDir(), epic: !!steam.epicExe(), scanning: scanning || setupState.running,
      consoles: { ready: ok.map(c => c.label), missing: cons.filter(c => !ok.includes(c)).map(c => c.label) }, helper: helper.status(), power: await gamemode.powerInfo() };
  }

  const ready = new Promise((resolve, reject) => {
    let tries = 0;
    server.on('error', e => {
      log('server error', e.code, PORT);
      if (e.code !== 'EADDRINUSE' || tries >= 20) return reject(e);
      if (tries++) PORT++;                         // the same one once more first: the Orbit that was just closed may still be letting go
      setTimeout(() => server.listen(PORT, '127.0.0.1'), tries === 1 ? 900 : 0);
    });
    server.once('listening', () => { log('listening', PORT); resolve(); if (setup.isFresh(HOME)) runSetup(); else rescan(); if (!opts.devPreview || opts.watchGames) watcher.start(opts.watchGames); fetchAppIcons(); syncSoon(40000); setInterval(syncFeeds, 45 * 60000); });
    server.listen(PORT, '127.0.0.1');
  });

  return { ready, get url() { return `http://127.0.0.1:${PORT}/`; }, get port() { return PORT; }, status, askClose, close, resume, broadcast, mediaWindow, mediaBack, setMusicMode, rescan, running: runningRaw, playing, outsideTick, log, cfg, home: HOME, feeds, extras, currentGame, get music() { return music; }, people, switchPerson, stop: () => { feeds.stop(); server.close(); } };
}

module.exports = { start };
