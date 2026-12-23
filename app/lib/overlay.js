// Two small windows that float over whatever is open without taking the focus away from it:
// Orbit's controller keyboard, and the "Mouse mode" notice.
const path = require('path');
const { BrowserWindow, screen, ipcMain } = require('electron');

module.exports = function overlay({ getUrl, w32, clipboard, log }) {
  let kb = null, badge = null, kbOpen = false;
  const make = (w, h, x, y, extra) => {
    const win = new BrowserWindow({
      width: w, height: h, x, y, frame: false, transparent: true, resizable: false, movable: false, focusable: false, show: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, ...extra,
      webPreferences: { preload: path.join(__dirname, 'overlay-preload.js'), backgroundThrottling: false }
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    return win;
  };
  const area = () => screen.getPrimaryDisplay().bounds;

  function showKeyboard() {
    kbOpen = true;
    if (kb && !kb.isDestroyed()) { kb.showInactive(); kb.moveTop(); return; }
    const a = area(), w = Math.round(Math.min(a.width * 0.66, 1200)), h = Math.round(w * 0.36);
    kb = make(w, h, a.x + Math.round((a.width - w) / 2), a.y + a.height - h - 24);
    kb.loadURL(getUrl() + 'keyboard.html');
    kb.once('ready-to-show', () => { if (kbOpen) kb.showInactive(); });
  }
  function hideKeyboard() { kbOpen = false; if (kb && !kb.isDestroyed()) kb.hide(); }
  // open: true / false, or nothing to switch
  function keyboard(open) { if (open === undefined) open = !kbOpen; if (open) showKeyboard(); else hideKeyboard(); }
  // A controller press while the keyboard is up
  function press(action) { if (kb && !kb.isDestroyed()) kb.webContents.send('overlay', action); }

  ipcMain.on('overlay:key', (e, k) => {
    if (!kb || kb.isDestroyed() || e.sender !== kb.webContents || !k) return;
    if (k.close) return hideKeyboard();
    if (typeof k.key === 'string' && ['backspace', 'enter', 'tab', 'space'].includes(k.key)) return w32.tap(k.key);
    if (typeof k.ch === 'string' && k.ch.length === 1 && !w32.typeChar(k.ch)) { clipboard.writeText(k.ch); w32.tap('ctrl', 'v'); }
  });

  function mouseBadge(on) {
    if (badge && !badge.isDestroyed()) badge.destroy(); badge = null;
    if (!on) return;
    const a = area(), w = 460, h = 52;
    badge = make(w, h, a.x + Math.round((a.width - w) / 2), a.y + 10);
    badge.setIgnoreMouseEvents(true);
    badge.loadURL(getUrl() + 'keyboard.html?badge=1');
    badge.once('ready-to-show', () => { if (badge && !badge.isDestroyed()) badge.showInactive(); });
    log('mouse mode on');
  }

  // The controller map for desktop YouTube (PC mode): floats over the video for a few seconds, clicks go through it
  let card = null, cardTimer = null;
  function controlsCard(on) {
    clearTimeout(cardTimer);
    if (!on) { if (card && !card.isDestroyed()) card.destroy(); card = null; return; }
    if (card && !card.isDestroyed()) card.destroy();
    const a = area(), w = 560, h = 340;
    card = make(w, h, a.x + Math.round((a.width - w) / 2), a.y + Math.round((a.height - h) / 2));
    card.setIgnoreMouseEvents(true);
    card.loadURL(getUrl() + 'ytpc.html');
    card.once('ready-to-show', () => { if (card && !card.isDestroyed()) card.showInactive(); });
    cardTimer = setTimeout(() => controlsCard(false), 15000);
  }

  return { keyboard, press, mouseBadge, controlsCard, cardOpen: () => !!(card && !card.isDestroyed()), isOpen: () => kbOpen };
};
