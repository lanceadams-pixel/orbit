// Couch YouTube in Orbit's own window. Orbit starts itself a second time with --orbit-tv=<address>: a separate small
// program with its own sign-in folder, so it can be closed, followed and shown by the phone remote like any other app,
// and nothing Edge does can stop it from opening. (The idea of being YouTube's TV app in a window like this comes from
// VacuumTube, github.com/shy1132/VacuumTube.)
// Orbit → window:  { size: 'small' | 'full' }        window → Orbit:  { ready }, { toggle }, { small: true | false }
const { app, BrowserWindow, screen } = require('electron');
const path = require('path');
const { ESC_SRC, SEARCH_SRC, PLAYER_SRC } = require('./tvpage');

const arg = n => { const a = process.argv.find(x => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : ''; };
const url = arg('orbit-tv'), ua = arg('orbit-ua'), test = process.argv.includes('--orbit-test');
const say = m => { try { if (process.send && process.connected) process.send(m, () => {}); } catch {} };
// Only YouTube and Google's own pages (sign-in, consent) belong in this window
const allowed = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)(youtube\.com|youtu\.be|google\.[a-z.]{2,6})$/i.test(x.hostname); } catch { return false; } };

app.setName('YouTube');
app.setAppUserModelId('local.gamehub.youtube');
if (ua) app.userAgentFallback = ua;               // before anything is opened: YouTube looks at the very first request
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-pinch');
// The TV app fits itself to any size. Without Windows' text scaling it sees the real screen, and picks the sharper picture.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
process.on('uncaughtException', e => say({ error: String(e && e.message || e) }));
process.on('unhandledRejection', e => say({ error: String(e && e.message || e) }));

if (!allowed(url) || !app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start);
app.on('window-all-closed', () => app.quit());
process.on('disconnect', () => app.quit());      // Orbit was closed: its window goes too

let win = null, small = false, retry = null;
async function start() {
  const d = screen.getPrimaryDisplay();
  win = new BrowserWindow({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, fullscreen: !test, show: false, backgroundColor: '#000000', title: 'YouTube',
    icon: path.join(__dirname, '..', 'public', 'icon.png'), webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false } });
  win.setMenu(null);
  win.on('page-title-updated', e => e.preventDefault());
  const wc = win.webContents, ses = wc.session;
  if (ua) {
    ses.setUserAgent(ua); wc.setUserAgent(ua);
    // a TV sends no "I am this desktop browser" notes along
    ses.webRequest.onBeforeSendHeaders((q, cb) => { for (const k of Object.keys(q.requestHeaders)) if (/^sec-ch-ua/i.test(k)) delete q.requestHeaders[k]; cb({ requestHeaders: q.requestHeaders }); });
  }
  const may = p => ['fullscreen', 'screen-wake-lock'].includes(p);
  ses.setPermissionRequestHandler((_w, p, cb) => cb(may(p)));
  ses.setPermissionCheckHandler((_w, p) => may(p));
  wc.setWindowOpenHandler(({ url: u }) => { if (allowed(u)) wc.loadURL(u).catch(() => {}); return { action: 'deny' }; });
  wc.on('will-navigate', (e, u) => { if (!allowed(u)) e.preventDefault(); });
  wc.on('render-process-gone', (_e, d) => { say({ error: 'page stopped: ' + (d && d.reason) }); setTimeout(() => { if (win) wc.loadURL(url).catch(() => {}); }, 1000); });
  // No internet: say so, and keep trying
  wc.on('did-fail-load', (_e, code, _t, _u, main) => {
    if (!main || code === -3 || !win) return;
    const page = '<body style="margin:0;height:100vh;display:grid;place-content:center;text-align:center;background:#0b0b0d;color:#f4f4f6;font-family:Segoe UI"><h1 style="font-size:3vw;margin:0 0 1vw">YouTube can\'t be reached</h1><p style="font-size:1.4vw;color:#a9a9b3;margin:0">Check the internet connection. Orbit keeps trying.</p>';
    wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page)).catch(() => {});
    clearTimeout(retry); retry = setTimeout(() => { if (win) wc.loadURL(url).catch(() => {}); }, 6000);
  });
  win.on('close', () => say({ note: `closing (${win.isFocused() ? 'in front' : 'not in front'})` }));
  win.on('closed', () => { win = null; clearTimeout(retry); });
  if (test) { win.setBounds({ x: d.workArea.x + 40, y: d.workArea.y + 40, width: 1280, height: 752 }); win.showInactive(); wc.setAudioMuted(true); } else { win.show(); win.focus(); }
  // Orbit's scripts go in before the page's own (Escape = small window, "/" = search box). They need a page to talk to:
  // without the blank one first, the commands below would wait for ever.
  try {
    await wc.loadURL('about:blank');
    const dbg = wc.debugger; dbg.attach('1.3');
    dbg.on('message', (_e, m, p) => { if (m === 'Runtime.bindingCalled' && p.name === '__orbitWin') say({ toggle: true }); });
    await dbg.sendCommand('Page.enable'); await dbg.sendCommand('Runtime.enable');
    await dbg.sendCommand('Runtime.addBinding', { name: '__orbitWin' });
    for (const source of [ESC_SRC, SEARCH_SRC, PLAYER_SRC]) await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source });
  } catch (e) { say({ error: 'page scripts: ' + e.message }); }
  if (!win) return;
  wc.loadURL(url).catch(() => {});
  say({ ready: true });
}

// Small window in the bottom-right corner that stays on top and keeps playing, or back to full screen
async function size(want) {
  if (!win) return;
  if (want === 'small') {
    if (win.isFullScreen()) {
      await new Promise(r => { const t = setTimeout(r, 1500); win.once('leave-full-screen', () => { clearTimeout(t); r(); }); win.setFullScreen(false); });
      if (!win) return;
    }
    const w = screen.getDisplayMatching(win.getBounds()).workArea, width = Math.round(w.width * 0.36), height = Math.round(width * 9 / 16) + 32;
    win.setAlwaysOnTop(true);
    win.setBounds({ x: w.x + w.width - width - 24, y: w.y + w.height - height - 24, width, height });
  } else { win.setAlwaysOnTop(false); win.setFullScreen(true); win.focus(); }
  small = want === 'small';
  win.webContents.executeJavaScript(`window.__orbitMini = ${small}`).catch(() => {});
  say({ small });
}
process.on('message', m => { if (m && m.size) size(m.size).catch(e => say({ error: e.message })); });
