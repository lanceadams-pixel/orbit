// Orbit: a console-style home screen for the TV. One program that
//  - shows the shelf full screen on the main display (the TV),
//  - reads the PlayStation controller itself (PS button, menus, TV apps, mGBA helpers),
//  - launches games and apps, and brings the hub back when they close,
//  - starts MSI Afterburner (FPS overlay) and itself at sign-in.
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, shell, desktopCapturer, clipboard, dialog, net } = require('electron');
// Started a second time by Orbit itself, only to show couch YouTube in a window of its own (see lib/tvwindow.js)
if (process.argv.some(a => a.startsWith('--orbit-tv='))) { require('./lib/tvwindow'); return; }
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { DualSense, B, otherPads } = require('./controller');
const w32 = require('./win32');
const server = require('./server');
const { TvNav, keyboard, setKeyboard } = require('./lib/tvnav');
const cdp = require('./lib/cdp');
const { Remote } = require('./lib/remote');
const { writeJson, readJson } = require('./lib/safe');
const quiet = require('./lib/quiet');

if (!app.requestSingleInstanceLock()) { app.quit(); return; }

// ---------- Settings ----------
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');
const DEFAULTS = { home: null, startup: 'open', afterburner: true, afterburnerTaskAsked: false, migrated: false,
  phoneRemote: false, dailyLimit: 0, limitPin: '', theme: 'dark', sounds: 'soft', intro: true, screensaver: 5, saverShows: true, saverSteam: true, saverMature: true, setupDone: false };
let settings = { ...DEFAULTS };
settings = { ...DEFAULTS, ...readJson(SETTINGS_FILE, {}) };
const saveSettings = () => { try { fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true }); writeJson(SETTINGS_FILE, settings, 1); } catch {} };

// Library folder: config.json + data\
const HOME = settings.home || path.join(app.getPath('userData'), 'Library');
fs.mkdirSync(path.join(HOME, 'data'), { recursive: true });
if (!fs.existsSync(path.join(HOME, 'config.json'))) {
  fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ port: 7777, romFolders: [], emulators: {}, hideGames: [] }, null, 2));
}
const LOG = path.join(HOME, 'data', 'app.log');
const log = m => fs.appendFile(LOG, `${new Date().toISOString()} ${m}\n`, () => {});
// One failed helper program or lost connection must never take the whole of Orbit down with an error window
process.on('uncaughtException', e => log('unexpected error: ' + (e && e.stack || e)));
process.on('unhandledRejection', e => log('unexpected error (promise): ' + (e && e.stack || e)));
// Starts a Windows program and forgets about it
const run = (exe, args, opts = {}) => { const p = spawn(exe, args, { windowsHide: true, stdio: 'ignore', ...opts }); p.on('error', e => log(`${exe}: ${e.message}`)); if (opts.detached) p.unref(); return p; };

const RES = __dirname;
const LIB_DIR = path.join(RES, 'lib').replace('app.asar', 'app.asar.unpacked');   // PowerShell helpers must be real files

let win = null, tray = null, quitting = false, hwnd = null, hwndNum = '0';
let pad = null, srv = null;

// ---------- Window ----------
function createWindow() {
  const d = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    fullscreen: true, frame: false, show: false, backgroundColor: '#05070c', title: 'Orbit',
    icon: path.join(RES, 'public', 'icon.png'),
    webPreferences: { preload: path.join(RES, 'preload.js'), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' }
  });
  win.setMenu(null);
  const buf = win.getNativeWindowHandle();
  hwnd = w32.hwndFromBuffer(buf); hwndNum = buf.readBigUInt64LE(0).toString();
  win.on('page-title-updated', e => e.preventDefault());
  // Alt+F4 asks "Exit to desktop?" on screen first (desktop = Orbit hides; the PS button brings it back)
  win.on('close', e => {
    if (quitting) return;
    e.preventDefault();
    if (win.isVisible() && !win.isMinimized() && !win.webContents.isLoading()) win.webContents.send('input', 'exitask'); else win.hide();
  });
  win.on('focus', () => { setRest(false); win.webContents.send('status'); });
  // Nobody can see Orbit while it's hidden, minimised or behind a game: animations and the controller loop rest
  // (it keeps running timers at full speed for music and game mode, so Chromium's own throttling is off)
  const awake = () => { try { win.webContents.send('awake', win.isVisible() && !win.isMinimized() && win.isFocused()); } catch {} };
  for (const e of ['show', 'hide', 'focus', 'blur', 'minimize', 'restore']) win.on(e, awake);
  win.webContents.on('did-finish-load', awake);
  win.loadURL(srv.url);
  win.webContents.on('did-finish-load', () => {
    sendPad();
    // Development check: save a picture of the screen (GAMEHUB_SNAP=<file.png>)
    if (process.env.GAMEHUB_SNAP) setTimeout(async () => { try { fs.writeFileSync(process.env.GAMEHUB_SNAP, (await win.webContents.capturePage()).toPNG()); } catch (e) { log('snap ' + e.message); } }, 5000);
  });
  win.webContents.on('render-process-gone', () => setTimeout(() => win && win.loadURL(srv.url), 1000));
  // Links that open new windows go to the normal browser instead
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

function showHub() {
  if (!win) return;
  setRest(false);
  if (!win.isVisible()) win.show();
  if (win.isMinimized()) win.restore();
  if (!win.isFullScreen()) win.setFullScreen(true);
  try { w32.forceFront(hwnd); } catch {}
  win.focus();
  win.webContents.send('status');
}
// Keep the taskbar behind Orbit. Windows shows the taskbar over a full-screen window as soon as another window
// is active (e.g. a click on the laptop screen). So while Orbit is open, it stays above the taskbar whenever the
// active window is Orbit itself or is on another screen. Anything that opens on Orbit's own screen (a game,
// a TV app, an installer) still comes in front, because Orbit then steps down.
// While a game is in front Orbit rests, so the processor is the game's: its page stops all its timers and drawing,
// its window, picture and sound processes drop to the lowest priority in Efficiency mode, and the controller is only
// looked at 20 times a second (for the PS button). Everything wakes the moment Orbit is wanted again.
let resting = false, restWas = null, restSince = 0;
function setRest(on) {
  if (on === resting) return; resting = on;
  try { win.webContents.send('rest', on); } catch {}
  try {
    if (on) restWas = quiet.restOwn(app.getAppMetrics().filter(m => m.type !== 'Browser').map(m => m.pid), process.pid);
    else { quiet.undo(restWas); restWas = null; restSince = 0; }
  } catch (e) { log('rest ' + e.message); }
  log(on ? 'resting: a game is in front' : 'awake again');
}
setInterval(() => {
  try {
    if (!win || win.isDestroyed() || !srv) return;
    if (!srv.playing() || hubInFront() || over.isOpen()) { restSince = 0; setRest(false); return; }
    if (!restSince) restSince = Date.now(); else if (Date.now() - restSince >= 3000) setRest(true);
  } catch {}
}, 1000);

let onTop = false;
function setOnTop(v) { if (v !== onTop) { onTop = v; win.setAlwaysOnTop(v, 'screen-saver'); } if (v) win.moveTop(); }
setInterval(() => {
  if (resting) return;
  try {
    if (!win || !win.isVisible() || win.isMinimized()) { if (win && onTop) setOnTop(false); return; }
    if (w32.foregroundPid() === process.pid) return setOnTop(true);
    const c = w32.foregroundCenter();
    if (!c) return setOnTop(true);
    const fgDisplay = screen.getDisplayNearestPoint(screen.screenToDipPoint(c));
    const hubDisplay = screen.getDisplayMatching(win.getBounds());
    setOnTop(fgDisplay.id !== hubDisplay.id);
  } catch {}
}, 400);

const hubInFront = () => win && win.isVisible() && !win.isMinimized() && w32.foregroundPid() === process.pid;

// ---------- Controller ----------
const DIRS = { [B.UP]: 'up', [B.DOWN]: 'down', [B.LEFT]: 'left', [B.RIGHT]: 'right' };
const HUB_ACTIONS = [[B.UP, 'up'], [B.DOWN, 'down'], [B.LEFT, 'left'], [B.RIGHT, 'right'], [B.CROSS, 'ok'], [B.CIRCLE, 'back'],
  [B.TRIANGLE, 'quick'], [B.SQUARE, 'fav'], [B.L1, 'tabPrev'], [B.R1, 'tabNext'], [B.OPTIONS, 'menu'], [B.CREATE, 'menu'],
  [B.L2, 'l2'], [B.R2, 'r2'], [B.R3, 'r3']];   // used by the music room
let prev = 0, prevDpad = 0;
const repeatAt = {};
// Directions repeat while held (first after 380 ms, then every 105 ms); other buttons fire once
function fired(bits, pressed, bit, now) {
  if (!(bits & bit)) return false;
  if (pressed & bit) { repeatAt[bit] = now + 380; return true; }
  if (DIRS[bit] && now >= (repeatAt[bit] || 0)) { repeatAt[bit] = now + 105; return true; }
  return false;
}

// mGBA: D-pad as arrow keys (it ignores the DualSense D-pad), R2 = fast forward, L2 = normal speed
let arrowsHeld = 0, ffOn = false, ffPid = 0;
function syncArrows(want) {
  for (const [bit, key] of [[B.UP, 'up'], [B.DOWN, 'down'], [B.LEFT, 'left'], [B.RIGHT, 'right']]) {
    const w = (want & bit) !== 0, h = (arrowsHeld & bit) !== 0;
    if (w && !h) { w32.keyDown(key); arrowsHeld |= bit; } else if (h && !w) { w32.keyUp(key); arrowsHeld &= ~bit; }
  }
}

function onPs() {   // (the keyboard and mouse mode are closed by the caller)
  log('PS pressed');
  letGo();
  if (srv.music && srv.music.shown()) { srv.music.show('').catch(() => {}); return; }   // music video / sign-in window: back to the room
  const st = srv.status().running;
  if (st && st.askClose) { srv.resume(); win.webContents.send('status'); return; }   // PS again while the quick menu is up: back to the game
  if (st) { srv.askClose('ps'); showHub(); return; }       // the menu this opens has no "Close game" (see public/play.js)
  if (hubInFront()) { win.webContents.send('input', 'menu'); return; }   // PS on the home screen: quick menu
  showHub();
}

// ---------- Orbit's own keyboard, and mouse mode (hold the touchpad button) ----------
const over = require('./lib/overlay')({ getUrl: () => srv.url.replace(/\/?$/, '/'), w32, clipboard, log: m => log(m) });
setKeyboard(open => over.keyboard(open));
let mouseMode = false, touchSince = 0, touchDone = false, dragging = false;
// The left mouse button Orbit is holding down for the controller is let go (controller lost, PS pressed)
function letGo() { if (dragging || padHeld) { try { w32.mouseButton(false); } catch {} } dragging = false; padHeld = false; }
function setMouseMode(on) {
  mouseMode = on;
  if (!on) { if (dragging) { w32.mouseButton(false); dragging = false; } over.keyboard(false); }
  over.mouseBadge(on);
}
function mousePad(s, b, pressed, now) {
  const dz = v => { const x = (v - 128) / 128; return Math.abs(x) < 0.16 ? 0 : Math.sign(x) * ((Math.abs(x) - 0.16) / 0.84); };
  const mx = dz(s.lx), my = dz(s.ly), curve = v => Math.sign(v) * Math.pow(Math.abs(v), 1.8) * 26;
  if (mx || my) w32.moveMouse(curve(mx), curve(my));
  const sy = dz(s.ry); if (sy) w32.wheel(-sy * 60);
  if (pressed & B.CROSS) { w32.mouseButton(true); dragging = true; }
  if (dragging && !(b & B.CROSS)) { w32.mouseButton(false); dragging = false; }
  if (pressed & B.CIRCLE) w32.click(true);
  if (pressed & B.SQUARE) over.keyboard();
  if (pressed & B.TRIANGLE) w32.tap('escape');
  if (pressed & B.OPTIONS) w32.tap('enter');
  for (const bit of [B.UP, B.DOWN, B.LEFT, B.RIGHT]) if (fired(s.dpad, s.dpad & ~prevDpad, bit, now)) w32.tap(DIRS[bit]);
  prevDpad = s.dpad;
}

// PS button state (see tick): when it went down, whether a hold / combo already used it
let psSince = 0, psUsed = false;
// Held PS in a game: the game's window is minimised (it keeps running, not paused) and Orbit shows
function minimiseGame() {
  const c = srv.running(); if (!c) return;
  const pid = c.windowPid || c.gamePid;
  log('PS held: minimise', c.id, pid || '');
  if (pid) { try { w32.minimize(pid); } catch (e) { log('minimise failed', e.message); } }
  showHub(); win.webContents.send('status');
}
// The PS button never closes a game (or offers to). An app (Netflix, YouTube…) has no menu of its own for that, so there it still can.
const inApp = () => (srv.running() || {}).kind === 'media';
// Holding View + Menu on an Xbox controller for 2 seconds in an app offers "Force close"
let guideSince = 0, guideLong = false;
function guideHeld(down, now) {
  if (!down) { guideSince = 0; guideLong = false; return; }
  if (!guideSince) guideSince = now;
  else if (!guideLong && now - guideSince > 2000 && inApp()) { guideLong = true; showHub(); win.webContents.send('input', 'forceclose'); }
}
// Xbox and other XInput controllers in a game: View + Menu together opens Orbit's quick menu, like the PS button.
// (The Xbox button itself belongs to Windows' Game Bar.) When Orbit is in front, the page reads these pads itself.
let xLast = 0, xCombo = false;
function xboxTick(now) {
  if (now - xLast < 100) return; xLast = now;
  if (!xCombo && (!srv.running() || hubInFront())) return;
  const bits = w32.xinputButtons(), combo = (bits & 0x30) === 0x30;   // 0x10 Menu (Start), 0x20 View (Back)
  if (combo && !xCombo) onPs();
  xCombo = combo; guideHeld(combo, now);
}

function tick() {
  if (!win || win.isDestroyed()) return;   // Orbit is closing
  try { xboxTick(Date.now()); } catch {}
  if (pad && pad.connected) pad.read();
  if (!pad || !pad.connected) { if (arrowsHeld) syncArrows(0); letGo(); prev = 0; psSince = 0; return; }
  const s = pad.state, now = Date.now();
  const b = s.buttons, pressed = b & ~prev; prev = b;
  // PS button: tap = quick menu (on letting go), hold 1 s in a game = minimise it, PS + Circle in an app = "Force close?"
  if (pressed & B.PS) { if (mouseMode) setMouseMode(false); over.keyboard(false); psSince = now; psUsed = false; }
  if (psSince) {
    if (b & B.PS) {
      if (!psUsed && (pressed & B.CIRCLE) && inApp()) { psUsed = true; log('PS + Circle: force close?'); showHub(); win.webContents.send('input', 'forceclose'); }
      else if (!psUsed && now - psSince >= 1000 && srv.running()) { psUsed = true; minimiseGame(); }
      return;   // nothing else reaches Orbit while PS is held
    }
    const used = psUsed; psSince = 0; psUsed = false;
    if (!used) onPs();
    return;
  }
  const run0 = srv.running();
  const pcTube = run0 && run0.input === 'pc' && !hubInFront();      // desktop YouTube: the touchpad is the mouse there
  if (pcTube && pressed && over.cardOpen && over.cardOpen()) over.controlsCard(false);   // any button hides the controls card
  if (b & B.TOUCH && !pcTube) {
    if (!touchSince) touchSince = now;
    else if (!touchDone && now - touchSince > 700) { touchDone = true; setMouseMode(!mouseMode); return; }
  } else { touchSince = 0; touchDone = false; }
  // The keyboard takes the buttons while it is up
  if (over.isOpen()) {
    if (dragging) { w32.mouseButton(false); dragging = false; }
    for (const [bit, a] of HUB_ACTIONS) if (fired(b, pressed, bit, now)) over.press(a);
    return;
  }
  if (mouseMode) { mousePad(s, b, pressed, now); return; }

  const cur = srv.running();
  // The quick menu over a game is up: every button goes to it (the game is paused, the hub may not have focus yet)
  if (cur && cur.askClose) {
    for (const [bit, a] of HUB_ACTIONS) if (fired(b, pressed, bit, now)) win.webContents.send('input', a);
    return;
  }

  // The music room's window is showing (music video, or Apple Music / Spotify to pick music)
  const mShown = srv.music && srv.music.shown();
  if ((mShown === 'video' || mShown === 'site') && !(cur && cur.kind === 'game')) { musicPad(mShown, s, b, pressed, now); return; }

  if (hubInFront()) {
    if (arrowsHeld) syncArrows(0);
    for (const [bit, a] of HUB_ACTIONS) if (fired(b, pressed, bit, now)) win.webContents.send('input', a);
    return;
  }

  if ((pressed & B.CREATE) && cur) { screenshot(cur); return; }   // Create in a game or app: screenshot

  const fg = w32.foregroundPid(), name = w32.processName(fg);
  // mGBA helpers
  if (name === 'mgba') {
    syncArrows(s.dpad);
    if (fg !== ffPid) { ffPid = fg; ffOn = false; }   // a new mGBA starts at normal speed
    if ((pressed & B.R2) && !ffOn) { w32.tap('shift', 'tab'); ffOn = true; }
    else if ((pressed & B.L2) && ffOn) { w32.tap('shift', 'tab'); ffOn = false; }
    return;
  }
  if (arrowsHeld) syncArrows(0);

  // TV & video apps started by Orbit (Edge, Brave, or Orbit's own YouTube window)
  const appFront = cur && cur.kind === 'media' && (name === 'msedge' || name === 'brave' || fg === (cur.windowPid || cur.gamePid));
  if (appFront && cur.input === 'pc') pcInput(cur, s, b, pressed, now);
  else if (appFront) mediaInput(cur, s, b, pressed, now);
  else if (tv.c && !(cur && cur.kind === 'media')) tv.drop();
}

// How long until the next look at the controller: 60 times a second where Orbit uses it, 20 in a game
function tickGap() {
  try {
    if (!pad || !pad.connected) return 100;
    if (psSince || mouseMode || arrowsHeld || over.isOpen() || hubInFront()) return 16;
    const c = srv.running();
    if (c && (c.kind === 'media' || c.askClose)) return 16;
    if (srv.music && srv.music.shown()) return 16;
    return w32.processName(w32.foregroundPid()) === 'mgba' ? 16 : 50;
  } catch { return 16; }
}

// Apps: the D-pad moves a highlight around the page (like a TV app), Cross selects, Circle goes back,
// Square opens the on-screen keyboard, Triangle = full screen, Options = play/pause.
// The left stick still moves a mouse pointer for anything the highlight can't reach; right stick scrolls.
// If the page can't be reached, the buttons fall back to plain keys and mouse clicks.
const tv = new TvNav(log);
// While an app is open on its home page, read its "Continue watching" row for Orbit's Home (only what is on screen)
const { extractor, ART } = require('./lib/feeds');
const READ_IN_APP = { 'www.crunchyroll.com': 'crunchyroll', 'www.netflix.com': 'netflix' };
setInterval(async () => {
  const cur = srv && srv.running();
  if (!cur || cur.kind !== 'media' || !cur.profileDir || cur.input === 'keys' || cur.input === 'pc') return;
  try {
    if (!(await tv.ensure(cur.profileDir))) return;
    const where = await cdp.evaluate(tv.c, 'location.hostname + "|" + location.pathname');
    const [host, p] = where.split('|');
    const id = READ_IN_APP[host];
    if (!id || p.includes('/watch')) return;
    srv.feeds.putArt(id, await cdp.evaluate(tv.c, ART[id]));      // screensaver pictures
    if (!(p === '/' || p.startsWith('/browse') || p === '/discover')) return;
    srv.feeds.put(id, await cdp.evaluate(tv.c, extractor(id, true)));
  } catch {}
}, 30000);
let pointerMode = false;
function mediaInput(cur, s, b, pressed, now) {
  const dir = cur.profileDir;
  const dpadB = s.dpad, dpadPressed = dpadB & ~prevDpad; prevDpad = dpadB;
  const dz = v => { const x = (v - 128) / 128; return Math.abs(x) < 0.16 ? 0 : Math.sign(x) * ((Math.abs(x) - 0.16) / 0.84); };
  const mx = dz(s.lx), my = dz(s.ly);
  if (cur.input === 'keys') {   // TV-style sites (YouTube TV) understand arrow keys themselves; the sticks still work as a mouse
    if (mx || my) { pointerMode = true; w32.moveMouse(Math.sign(mx) * Math.pow(Math.abs(mx), 1.8) * 26, Math.sign(my) * Math.pow(Math.abs(my), 1.8) * 26); }
    const sy = dz(s.ry); if (sy) w32.wheel(-sy * 60);
    for (const bit of [B.UP, B.DOWN, B.LEFT, B.RIGHT]) if (fired(dpadB, dpadPressed, bit, now)) { pointerMode = false; w32.tap(DIRS[bit]); }
    if (pressed & B.CROSS) { if (pointerMode) w32.click(); else w32.tap('enter'); }
    if (pressed & B.CIRCLE) srv.mediaBack().then(ok => { if (!ok) w32.tap('escape'); });   // marked as Back (plain Escape only shrinks a video)
    if (pressed & B.OPTIONS) w32.tap('space');
    if (pressed & B.SQUARE) keyboard();
    return;
  }
  if (mx || my) {
    if (!pointerMode) { pointerMode = true; tv.act(dir, 'hide'); }
    w32.moveMouse(Math.sign(mx) * Math.pow(Math.abs(mx), 1.8) * 26, Math.sign(my) * Math.pow(Math.abs(my), 1.8) * 26);
  }
  const sy = dz(s.ry); if (sy) w32.wheel(-sy * 60);
  for (const bit of [B.UP, B.DOWN, B.LEFT, B.RIGHT]) if (fired(dpadB, dpadPressed, bit, now)) {
    pointerMode = false;
    tv.act(dir, DIRS[bit]).then(ok => { if (!ok) w32.tap(DIRS[bit]); });
  }
  if (pressed & B.CROSS) {
    if (pointerMode) w32.click();
    else tv.act(dir, 'ok').then(ok => { if (!ok) w32.click(); });
  }
  if (pressed & B.CIRCLE) tv.act(dir, 'back').then(ok => { if (!ok) w32.tap('alt', 'left'); });
  if (pressed & B.SQUARE) keyboard();
  if (pressed & B.TRIANGLE) tv.act(dir, 'full').then(ok => { if (!ok) w32.tap('f'); });
  if (pressed & B.OPTIONS) tv.act(dir, 'play').then(ok => { if (!ok) w32.tap('space'); });
  if (pressed & B.R1) w32.tap('f');
}

// Desktop YouTube ("PC" pick): the touchpad works like a laptop's (slide = pointer, press = click / hold to drag,
// two-finger press = right-click, two-finger slide = scroll). Left stick also moves the pointer, right stick scrolls.
// ✕ = click if the pointer moved since the last ✕, otherwise play/pause (k), L1/R1 = 10 s back/forward,
// △ = full screen, □ = search, Options = captions, D-pad = arrow keys, ○ = back a page. PS is handled in tick().
let tPrev = [], scrollAcc = 0, lastPointer = 0, lastCross = 0, padHeld = false;
function pcInput(cur, s, b, pressed, now) {
  const dpadB = s.dpad, dpadPressed = dpadB & ~prevDpad; prevDpad = dpadB;
  const dz = v => { const x = (v - 128) / 128; return Math.abs(x) < 0.16 ? 0 : Math.sign(x) * ((Math.abs(x) - 0.16) / 0.84); };
  const mx = dz(s.lx), my = dz(s.ly);
  if (mx || my) { lastPointer = now; w32.moveMouse(Math.sign(mx) * Math.pow(Math.abs(mx), 1.8) * 26, Math.sign(my) * Math.pow(Math.abs(my), 1.8) * 26); }
  const sy = dz(s.ry); if (sy) w32.wheel(-sy * 60);
  // touchpad fingers (none in Bluetooth basic mode: then only the sticks move the pointer)
  const t = s.touch || [];
  if (t.length === 1 && tPrev.length === 1 && t[0].id === tPrev[0].id) {
    const dx = t[0].x - tPrev[0].x, dy = t[0].y - tPrev[0].y, sp = Math.hypot(dx, dy);
    if (sp > 0 && sp < 400) { const gain = 0.8 + Math.min(sp, 40) / 22; w32.moveMouse(dx * gain, dy * gain); lastPointer = now; }
  } else if (t.length === 2 && tPrev.length === 2 && !padHeld) {
    scrollAcc += ((t[0].y + t[1].y) - (tPrev[0].y + tPrev[1].y)) / 2;      // fingers down = page moves down (like Windows touchpads)
    if (Math.abs(scrollAcc) >= 6) { w32.wheel(Math.round(scrollAcc * 3)); scrollAcc = 0; }
  } else scrollAcc = 0;
  tPrev = t;
  // pressing the pad: left button held while pressed (drag the seek bar), two fingers = right-click
  if (pressed & B.TOUCH) { if (t.length >= 2) w32.click(true); else { w32.mouseButton(true); padHeld = true; } }
  if (padHeld && !(b & B.TOUCH)) { w32.mouseButton(false); padHeld = false; }
  for (const bit of [B.UP, B.DOWN, B.LEFT, B.RIGHT]) if (fired(dpadB, dpadPressed, bit, now)) w32.tap(DIRS[bit]);
  // (PC mode has no debugging link, because Google refuses sign-in with one, so Orbit can't see the page:
  // moved the pointer since the last ✕ = click there; otherwise ✕ = play/pause)
  if (pressed & B.CROSS) { if (lastPointer > lastCross) w32.click(); else w32.tap('k'); lastCross = now; }
  if (pressed & B.L1) w32.tap('j');
  if (pressed & B.R1) w32.tap('l');
  if (pressed & B.TRIANGLE) w32.tap('f');
  if (pressed & B.SQUARE) w32.tap('slash');
  if (pressed & B.OPTIONS) w32.tap('c');
  if (pressed & B.CIRCLE) w32.tap('alt', 'left');
}
// The controls card shows by itself the first time desktop YouTube opens
let cardRun = 0;
function pcCardOnce(cur) {
  if (!cur || cur.input !== 'pc' || cur.since === cardRun) return;
  cardRun = cur.since;
  const flag = path.join(HOME, 'data', 'ytpc-card-seen.json');
  if (fs.existsSync(flag)) return;
  try { fs.mkdirSync(path.dirname(flag), { recursive: true }); fs.writeFileSync(flag, JSON.stringify({ at: new Date().toISOString() })); } catch {}
  setTimeout(() => over.controlsCard(true), 2500);
}
// Couch YouTube made small: Orbit minimised itself so the desktop shows. It comes back when the app closes.
let steppedAside = false;
setInterval(() => {
  try { pcCardOnce(srv && srv.running()); } catch {}
  if (steppedAside && srv && !srv.running()) { steppedAside = false; showHub(); }
}, 1500);

// Music video: ✕ play/pause, L2/R2 previous/next, D-pad ←/→ seek, ○ back to the room.
// Apple Music / Spotify window: left stick = pointer, ✕ = click, right stick scrolls, D-pad = arrow keys, ○ back.
function musicPad(what, s, b, pressed, now) {
  const m = srv.music;
  if (pressed & B.CIRCLE) { m.show('').catch(() => {}); return; }
  if (what === 'video') {
    const cmd = (...a) => Promise.resolve(m.cmd(...a)).catch(e => log('music ' + e.message));
    if (pressed & B.CROSS) cmd('toggle');
    if (pressed & (B.L2)) cmd('prev');
    if (pressed & (B.R2)) cmd('next');
    if (fired(s.dpad, s.dpad & ~prevDpad, B.LEFT, now)) cmd('seekBy', -10);
    if (fired(s.dpad, s.dpad & ~prevDpad, B.RIGHT, now)) cmd('seekBy', 10);
    prevDpad = s.dpad;
    return;
  }
  const dz = v => { const x = (v - 128) / 128; return Math.abs(x) < 0.16 ? 0 : Math.sign(x) * ((Math.abs(x) - 0.16) / 0.84); };
  const mx = dz(s.lx), my = dz(s.ly);
  if (mx || my) w32.moveMouse(Math.sign(mx) * Math.pow(Math.abs(mx), 1.8) * 26, Math.sign(my) * Math.pow(Math.abs(my), 1.8) * 26);
  const sy = dz(s.ry); if (sy) w32.wheel(-sy * 60);
  for (const bit of [B.UP, B.DOWN, B.LEFT, B.RIGHT]) if (fired(s.dpad, s.dpad & ~prevDpad, bit, now)) w32.tap(DIRS[bit]);
  prevDpad = s.dpad;
  if (pressed & B.CROSS) w32.click();
  if (pressed & B.SQUARE) keyboard();
}

// ---------- Screenshots (Create button) ----------
let shotBusy = false;
async function screenshot(cur) {
  if (shotBusy) return; shotBusy = true;
  try {
    const d = screen.getPrimaryDisplay();
    const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
    const all = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = all.find(x => String(x.display_id) === String(d.id)) || all[0];      // the screen the game is on, not just the first one
    if (src) await srv.extras.saveShot(src.thumbnail.toPNG(), cur.id);
  } catch (e) { log('screenshot ' + e.message); }
  setTimeout(() => { shotBusy = false; }, 800);
}

// ---------- Phone remote ----------
const REMOTE_TO_PAD = { up: 'up', down: 'down', left: 'left', right: 'right' };
const chat = require('./lib/remote-chat')({
  port: () => srv.port, log,
  home: () => showHub(),
  // YouTube is already open: jump straight to the video in its window
  navigate: async url => {
    const cur = srv && srv.running();
    try { if (cur && cur.profileDir && (await tv.ensure(cur.profileDir))) { await tv.c.send('Page.navigate', { url }); return true; } } catch {}
    return false;
  }
});
const remote = new Remote({
  log,
  onChat: text => chat.handle(text),
  onNow: () => chat.now(),
  onButton: a => {
    if (a === 'ps') return onPs(false);
    const cur = srv.running();
    if (hubInFront() || !cur) { if (!hubInFront()) showHub(); if (a !== 'play') win.webContents.send('input', a); return; }
    if (cur.kind === 'media' && cur.profileDir && cur.input !== 'keys') {
      const act = { ok: 'ok', back: 'back', play: 'play', menu: 'full' }[a] || REMOTE_TO_PAD[a];
      if (act) tv.act(cur.profileDir, act).then(ok => { if (!ok && REMOTE_TO_PAD[a]) w32.tap(REMOTE_TO_PAD[a]); });
      return;
    }
    if (a === 'back' && cur.kind === 'media') { srv.mediaBack().then(ok => { if (!ok) w32.tap('escape'); }); return; }
    const key = { ok: 'enter', back: 'escape', play: 'space' }[a] || REMOTE_TO_PAD[a];
    if (key) w32.tap(key);
  },
  onText: async (text, enter) => {
    const cur = srv.running();
    try {
      if (cur && cur.kind === 'media' && cur.profileDir && (await tv.ensure(cur.profileDir))) {
        await tv.c.send('Input.insertText', { text });
        if (enter) cdp.key(tv.c, 'Enter');
        return;
      }
    } catch {}
    clipboard.writeText(text); w32.tap('ctrl', 'v'); if (enter) setTimeout(() => w32.tap('enter'), 80);
  }
});

// ---------- Sleep timer and daily play limit ----------
let sleepAt = 0, limitWarned = '';
setInterval(() => {
  if (!srv || !win || win.isDestroyed()) return;
  const cur = srv.currentGame && srv.currentGame();
  if (sleepAt && Date.now() >= sleepAt) {
    sleepAt = 0; log('sleep timer');
    if (cur) srv.close();
    setTimeout(() => run('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { detached: true }), 4000);
  }
  if (settings.dailyLimit && cur && cur.kind === 'game') {
    const used = srv.extras.minutesToday() + (Date.now() - cur.since) / 60000;
    const today = new Date().toDateString();
    if (used >= settings.dailyLimit && limitWarned !== today + 'end') {
      limitWarned = today + 'end'; log('daily limit reached');
      srv.askClose('limit'); showHub(); win.webContents.send('notice', "Today's play time is up");
    } else if (used >= settings.dailyLimit - 5 && !limitWarned.startsWith(today)) {
      limitWarned = today + 'warn';
      win.webContents.send('notice', '5 minutes of play time left today');
    }
  }
}, 20000);

// The page only reads controllers itself when one is there that Orbit doesn't (Xbox, DualShock 4…): the browser's own
// controller reading costs a tenth of a processor core for as long as it is on. DS4Windows' stand-in Xbox pad doesn't count.
let others = false, othersAt = 0;
function sendPad() {
  if (!win || win.isDestroyed() || resting) return;
  if (!others && Date.now() - othersAt > 20000 && (hubInFront() || !othersAt)) {
    othersAt = Date.now();
    try { others = otherPads() && !w32.processes().some(p => p.name === 'ds4windows' || p.name === 'viiper'); } catch {}
  }
  win.webContents.send('pad', { connected: !!(pad && pad.connected), battery: pad && pad.battery, others });
}

// ---------- MSI Afterburner (FPS / temperature overlay in games) ----------
const AB_EXE = 'C:\\Program Files (x86)\\MSI Afterburner\\MSIAfterburner.exe';
const AB_TASK = 'Orbit Afterburner';
function isRunning(image) {
  return new Promise(r => execFile('tasklist', ['/fi', `imagename eq ${image}`, '/fo', 'csv', '/nh'], { windowsHide: true }, (e, out) => r(!e && out.toLowerCase().includes(image.toLowerCase()))));
}
const runTask = name => new Promise(r => execFile('schtasks', ['/run', '/tn', name], { windowsHide: true }, e => r(!e)));
async function ensureAfterburner() {
  if (!settings.setupDone || !settings.afterburner || !fs.existsSync(AB_EXE) || await isRunning('MSIAfterburner.exe')) return;   // (during first setup the setup screens ask, once for everything)
  // Afterburner needs admin rights. A scheduled task set to "highest privileges" starts it without a prompt;
  // creating that task needs one Yes on a Windows prompt, the first time only.
  if (await runTask(AB_TASK)) { log('afterburner started (task)'); return; }
  if (!settings.afterburnerTaskAsked) {
    settings.afterburnerTaskAsked = true; saveSettings();
    const cmd = path.join(HOME, 'data', 'afterburner-task.cmd');
    fs.writeFileSync(cmd, `@echo off\r\nschtasks /create /f /tn "${AB_TASK}" /tr "\\"${AB_EXE}\\"" /sc onlogon /rl highest\r\nschtasks /run /tn "${AB_TASK}"\r\n`);
    run('powershell.exe', ['-NoProfile', '-Command', `Start-Process -FilePath '${cmd.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden`]);
    log('afterburner: asked to create the startup task');
    return;
  }
  shell.openPath(AB_EXE);   // task was declined: open it normally (Windows asks each time)
}

// ---------- Start with Windows ----------
function applyStartup() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: settings.startup !== 'off', args: settings.startup === 'background' ? ['--background'] : [] });
}

// ---------- First run: retire the old pieces (PS-button helper, node server, Edge window) ----------
// ---------- Tray ----------
function createTray() {
  const img = nativeImage.createFromPath(path.join(RES, 'public', 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Orbit');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Orbit', click: showHub },
    { label: 'Refresh library', click: () => srv.rescan() },
    { type: 'separator' },
    { label: 'Quit Orbit', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('click', showHub);
}

// ---------- Page requests ----------
const shownSettings = () => ({ ...settings, limitPin: !!settings.limitPin });      // the PIN itself never goes to the page
ipcMain.handle('settings:get', () => ({ ...settings, limitPin: !!settings.limitPin, home: HOME, afterburnerInstalled: fs.existsSync(AB_EXE), packaged: app.isPackaged, version: app.getVersion(), sleepAt, remote: remote.info() }));
ipcMain.handle('settings:set', (_e, k, v, pin) => {
  if (!['startup', 'afterburner', 'phoneRemote', 'dailyLimit', 'limitPin', 'theme', 'sounds', 'intro', 'screensaver', 'saverShows', 'saverSteam', 'saverMature', 'setupDone'].includes(k)) return shownSettings();
  // the play limit and its PIN can only be changed with the PIN (once one is set)
  if ((k === 'dailyLimit' || k === 'limitPin') && settings.limitPin && String(pin) !== settings.limitPin) return { ...settings, limitPin: true, error: 'wrong-pin' };
  settings[k] = v; saveSettings();
  if (k === 'setupDone' && v) setTimeout(ensureAfterburner, 1500);
  if (k === 'startup') applyStartup();
  if (k === 'phoneRemote') v ? remote.start() : remote.stop();
  if (k === 'afterburner' && v) ensureAfterburner();
  return shownSettings();
});
ipcMain.handle('power', (_e, a) => {
  log('power ' + a);
  if (a === 'sleep') run('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { detached: true });
  if (a === 'restart') run('shutdown.exe', ['/r', '/t', '0'], { detached: true });
  if (a === 'shutdown') run('shutdown.exe', ['/s', '/t', '0'], { detached: true });
  return true;
});
ipcMain.handle('hide', () => { win.hide(); return true; });
ipcMain.handle('sleep-timer', (_e, mins) => { sleepAt = mins ? Date.now() + mins * 60000 : 0; return sleepAt; });
ipcMain.handle('quick', (_e, a) => {
  if (a === 'volup') w32.tap('volup'); else if (a === 'voldown') w32.tap('voldown'); else if (a === 'mute') w32.tap('mute');
  else if (a === 'hdr') w32.tap('win', 'alt', 'b');
  else if (a === 'keyboard') keyboard();
  else if (a === 'keyboard-open') keyboard(true);                 // a text box in Orbit got the focus with the controller
  else if (a === 'keyboard-close') keyboard(false);               // that box is gone again
  else if (a === 'fullscreen') win.setFullScreen(!win.isFullScreen());   // F11 / Alt+Enter
  else if (a === 'screenshot') { const cur = srv.running(); if (cur) setTimeout(() => screenshot(cur), 900); }   // after the game is back on screen
  else if (a === 'desktop') { setOnTop(false); win.hide(); }
  else if (a === 'wifi') shell.openExternal('ms-settings:network-wifi');
  else if (a === 'bluetooth') shell.openExternal('ms-settings:bluetooth');
  else if (a === 'display') shell.openExternal('ms-settings:display');
  else if (/^bright:\d+$/.test(a)) run('powershell.exe', ['-NoProfile', '-Command', `(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, ${a.split(':')[1]})`]);
  else if (a === 'screenshots') shell.openPath(path.join(HOME, 'data', 'screenshots'));
  return true;
});
ipcMain.handle('wifi', () => new Promise(r => execFile('netsh', ['wlan', 'show', 'interfaces'], { windowsHide: true }, (e, out) => {
  const ssid = (String(out || '').match(/^\s*SSID\s*:\s*(.+)$/m) || [])[1];
  const sig = (String(out || '').match(/^\s*Signal\s*:\s*(\d+)%/m) || [])[1];
  r({ ssid: ssid ? ssid.trim() : '', signal: sig ? +sig : 0 });
})));
ipcMain.handle('brightness', () => new Promise(r => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness).CurrentBrightness'], { windowsHide: true, timeout: 8000 }, (e, out) => {
  const n = parseInt(String(out || ''), 10); r(isNaN(n) ? null : n);
})));
ipcMain.handle('quit', () => { quitting = true; app.quit(); return true; });
// First-time setup: choose a BIOS / keys / firmware file or folder
ipcMain.handle('pick', async (_e, what) => {
  const folder = what === 'folder';
  const r = await dialog.showOpenDialog(win, { title: folder ? 'Choose a folder or drive' : 'Choose a file', properties: [folder ? 'openDirectory' : 'openFile'] });
  return r.canceled ? null : r.filePaths[0];
});
// Afterburner can't be packed inside Orbit (MSI doesn't allow it), so this fetches MSI's own installer and starts it.
// MSI's download links expire, so the current one is read from MSI's Afterburner page.
ipcMain.handle('afterburner:install', async () => {
  let w = null;
  try {
    w = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
    await w.loadURL('https://www.msi.com/Landing/afterburner/graphics-cards');
    let href = '';
    for (let i = 0; i < 20 && !href; i++) {
      href = await w.webContents.executeJavaScript(`(document.querySelector('[href*="MSIAfterburnerSetup.zip"]') || {}).href || ''`);
      if (!href) await new Promise(r => setTimeout(r, 500));
    }
    w.destroy();
    if (!/^https:\/\/download\.msi\.com\//.test(href)) return { ok: false, error: 'Could not find the download on MSI\'s website.' };
    const res = await net.fetch(href);
    if (!res.ok) return { ok: false, error: 'Download failed (' + res.status + ')' };
    const dir = path.join(app.getPath('temp'), 'orbit-afterburner'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(dir, 'MSIAfterburnerSetup.zip');
    fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    await new Promise((ok, bad) => execFile('tar', ['-xf', zip, '-C', dir], { windowsHide: true }, e => e ? bad(e) : ok()));
    const exe = fs.readdirSync(dir).find(n => /\.exe$/i.test(n));
    if (!exe) return { ok: false, error: 'The download had no installer in it.' };
    log('afterburner: starting installer ' + exe);
    shell.openPath(path.join(dir, exe));   // MSI's installer opens; Windows asks for permission
    return { ok: true };
  } catch (e) { if (w && !w.isDestroyed()) w.destroy(); log('afterburner install failed: ' + e.message); return { ok: false, error: e.message }; }
});

// ---------- Start ----------
app.on('second-instance', showHub);
app.on('window-all-closed', e => e.preventDefault());
app.on('before-quit', () => { quitting = true; });

app.whenReady().then(async () => {
  log(`starting ${app.getVersion()} home=${HOME}`);
  srv = server.start({ home: HOME, libDir: LIB_DIR, resDir: app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'bundle'), publicDir: path.join(RES, 'public'), hubHwnd: () => hwndNum, padConnected: () => pad && pad.connected,
    // Music mode: Orbit comes to the front with the screensaver while the music app keeps playing behind it
    onMusicMode: on => { if (!win) return; if (on) showHub(); win.webContents.send('musicmode', on); },
    // Music room: open/close it (voice), and step aside while its window shows a music video or a sign-in
    onMusicRoom: on => { if (!win) return; if (on) showHub(); win.webContents.send('musicroom', on); },
    // Someone else is using Orbit now (profile menu, or asked for by voice): the page redraws for them
    onPerson: p => { if (win) win.webContents.send('person', p && p.id); },
    // Entertainment mode / Learn mode asked for by voice
    onView: v => { if (!win) return; showHub(); win.webContents.send('view', v); },
    onMusicShow: what => { if (!win) return; if (what) { setOnTop(false); win.minimize(); } else showHub(); },
    // Settings › Game stores: the store's own sign-in page in a small window. You type your login there; Orbit only
    // takes the one-time code the store hands back at the end (as the Heroic launcher does).
    onMini: on => { if (!win || !on) return; steppedAside = true; setOnTop(false); win.minimize(); },
    onYtCard: () => over.controlsCard(true),
    // How Orbit starts itself a second time for couch YouTube
    tvExe: { exe: process.execPath, args: app.isPackaged ? [] : [__dirname] },
    topmost: (pid, on) => { try { return w32.topmost(pid, on); } catch (e) { log('topmost ' + e.message); return 0; } },
    openLogin: (url, re, title) => new Promise(resolve => {
      const w = new BrowserWindow({ width: 560, height: 780, title: 'Sign in to ' + title, autoHideMenuBar: true, show: false,
        webPreferences: { partition: 'persist:stores', contextIsolation: true, nodeIntegration: false, sandbox: true } });
      let done = false;
      const finish = v => { if (done) return; done = true; clearTimeout(t); resolve(v); if (!w.isDestroyed()) w.close(); };
      const t = setTimeout(() => finish(null), 15 * 60000);
      const inUrl = u => re.test(u) && /[?&](code|openid\.oa2\.authorization_code)=/.test(u);
      w.webContents.on('will-redirect', (_e, u) => { if (inUrl(u)) finish({ url: u, text: '' }); });
      w.webContents.on('did-navigate', (_e, u) => { if (inUrl(u)) finish({ url: u, text: '' }); });
      w.webContents.on('did-finish-load', async () => {
        const u = w.webContents.getURL(); if (!re.test(u)) return;
        let text = ''; try { text = await w.webContents.executeJavaScript('document.body ? document.body.innerText : ""'); } catch {}
        finish({ url: u, text });
      });
      w.on('closed', () => finish(null));
      w.once('ready-to-show', () => { w.setAlwaysOnTop(true, 'screen-saver'); w.show(); w.focus(); });
      w.loadURL(url);
    }) });
  try { await srv.ready; } catch (e) {
    log('server could not start: ' + e.message);
    dialog.showErrorBox('Orbit could not start', 'Something on this PC is blocking it. Restart the PC and open Orbit again. (' + (e.code || e.message) + ')');
    quitting = true; return app.quit();
  }
  createWindow();
  createTray();
  if (settings.setupDone) applyStartup();      // not before the person has been asked
  pad = new DualSense(m => log(m));
  pad.on('connect', sendPad); pad.on('disconnect', sendPad);
  const loop = () => { try { tick(); } catch (e) { log('tick error ' + e.message); } setTimeout(loop, tickGap()); };
  loop();
  setInterval(sendPad, 5000);
  if (!process.argv.includes('--background')) win.once('ready-to-show', () => showHub());
  setTimeout(ensureAfterburner, 3000);
  if (settings.phoneRemote) remote.start();
});
