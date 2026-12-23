// Controller navigation inside TV & video apps (Netflix, Crunchyroll, Apple Music, YouTube Music, WeTV...).
// A small script is put into the app's pages: the D-pad moves a highlight between the things you can select,
// Cross selects, Circle goes back. While a video plays full size, the D-pad seeks / changes volume instead.
const { exec } = require('child_process');
const cdp = require('./cdp');

const SRC = String.raw`(() => {
  if (window.__gh) return;
  const SEL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[role=switch],[role=slider],[tabindex]:not([tabindex="-1"]),[onclick]';
  let cur = null, shown = false, ring = null, raf = 0;

  function makeRing() {
    if (ring && document.documentElement.contains(ring)) return ring;
    ring = document.createElement('div');
    ring.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border-radius:10px;box-shadow:0 0 0 3px #fff,0 0 0 6px rgba(80,140,255,.85),0 0 28px 8px rgba(80,140,255,.45);transition:left .12s,top .12s,width .12s,height .12s;display:none';
    document.documentElement.appendChild(ring);
    return ring;
  }
  function draw() {
    cancelAnimationFrame(raf);
    const r = makeRing();
    if (!shown || !cur || !cur.isConnected) { r.style.display = 'none'; return; }
    const b = cur.getBoundingClientRect();
    Object.assign(r.style, { display: 'block', left: (b.left - 2) + 'px', top: (b.top - 2) + 'px', width: (b.width + 4) + 'px', height: (b.height + 4) + 'px' });
    raf = requestAnimationFrame(draw);
  }

  const vw = () => innerWidth, vh = () => innerHeight;
  function usable(el) {
    if (el === ring || el.disabled || el.getAttribute('aria-hidden') === 'true') return null;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return null;
    if (r.right < 0 || r.left > vw() || r.bottom < -vh() * 2 || r.top > vh() * 3) return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity < 0.05) return null;
    return r;
  }
  function candidates() {
    const out = [];
    for (const el of document.querySelectorAll(SEL)) {
      // a button/link inside another link or button: keep only the outer one
      const outer = el.parentElement && el.parentElement.closest('a[href],button,[role=button],[role=link]');
      if (outer) continue;
      const r = usable(el); if (r) out.push({ el, r });
    }
    return out;
  }
  // Is the element really on top at its centre (not hidden under something, not clipped away)?
  function reachable(c) {
    const x = c.r.left + c.r.width / 2, y = c.r.top + c.r.height / 2;
    if (y < 0 || y > vh() || x < 0 || x > vw()) return true;   // off screen: will be scrolled to
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === c.el || c.el.contains(hit) || hit.contains(c.el));
  }

  function start() {
    const cs = candidates().filter(c => c.r.top >= 0 && c.r.bottom <= vh() && c.r.left >= 0);
    let best = null, bd = 1e9;
    const tx = vw() * 0.3, ty = vh() * 0.4;
    for (const c of cs) {
      if (c.r.top < 70 && cs.some(o => o.r.top >= 70)) continue;   // skip the top menu bar when there is content
      const d = Math.hypot(c.r.left + c.r.width / 2 - tx, c.r.top + c.r.height / 2 - ty);
      if (d < bd && reachable(c)) { bd = d; best = c; }
    }
    return best && best.el;
  }

  function pick(dir) {
    const f = cur.getBoundingClientRect();
    const fx = f.left + f.width / 2, fy = f.top + f.height / 2;
    const scored = [];
    for (const c of candidates()) {
      if (c.el === cur || cur.contains(c.el) || c.el.contains(cur)) continue;
      const r = c.r, cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      let main, cross, overlap;
      if (dir === 'left' || dir === 'right') {
        main = dir === 'right' ? cx - fx : fx - cx;
        if (main <= 4 || (dir === 'right' ? r.left < f.left + 4 : r.right > f.right - 4)) continue;
        if (r.left < -4 || r.right > vw() + 4) continue;   // clipped parts of carousels can't be clicked
        overlap = Math.min(r.bottom, f.bottom) - Math.max(r.top, f.top) > 0;
        cross = Math.abs(cy - fy);
        main = Math.max(0, dir === 'right' ? r.left - f.right : f.left - r.right);
        scored.push({ c, s: main + cross * (overlap ? 0.6 : 4) });
      } else {
        main = dir === 'down' ? cy - fy : fy - cy;
        if (main <= 4 || (dir === 'down' ? r.top < f.top + 4 : r.bottom > f.bottom - 4)) continue;
        overlap = Math.min(r.right, f.right) - Math.max(r.left, f.left) > 0;
        cross = Math.abs(cx - fx);
        main = Math.max(0, dir === 'down' ? r.top - f.bottom : f.top - r.bottom);
        scored.push({ c, s: main + cross * (overlap ? 0.4 : 1.6) });
      }
    }
    scored.sort((a, b) => a.s - b.s);
    for (const { c } of scored.slice(0, 8)) if (reachable(c)) return c.el;
    return null;
  }

  // Carousels (Netflix rows etc.): press their own "next"/"previous" arrow when the row runs off screen
  function pageCarousel(dir) {
    const f = cur.getBoundingClientRect(), fy = f.top + f.height / 2;
    const re = dir === 'right' ? /next|more|forward|right|scroll right/i : /prev|back|left|scroll left/i;
    for (const el of document.querySelectorAll('button,[role=button],[aria-label],[class*=handle],[class*=arrow],[class*=Arrow]')) {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || fy < r.top - 20 || fy > r.bottom + 20) continue;
      const lab = (el.getAttribute('aria-label') || '') + ' ' + (el.className && el.className.baseVal === undefined ? el.className : '');
      if (!re.test(lab)) continue;
      if (dir === 'right' ? r.left < f.left : r.right > f.right) continue;
      el.click();
      return true;
    }
    return false;
  }

  function bigVideo() {
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      if (r.width > vw() * 0.6 && r.height > vh() * 0.5 && v.readyState > 0) return v;
    }
    for (const f of document.querySelectorAll('iframe')) {   // players inside a frame (Crunchyroll)
      const r = f.getBoundingClientRect();
      if (r.width > vw() * 0.6 && r.height > vh() * 0.5 && /player|vilos|video|embed/i.test(f.src + ' ' + f.id + ' ' + f.className)) return f;
    }
    return null;
  }
  const isText = el => el && (el.tagName === 'TEXTAREA' || el.isContentEditable || (el.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|range|reset|image|file|color)$/i.test(el.type)));

  function show(el) {
    cur = el; shown = true;
    const r = el.getBoundingClientRect();
    if (r.top < 70 || r.bottom > vh() - 30 || r.left < 0 || r.right > vw())
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    try { el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); } catch {}
    draw();
  }

  function act(a) {
    const video = bigVideo();
    if (a === 'hide') { shown = false; draw(); return 'ok'; }
    if (video && (a === 'up' || a === 'down' || a === 'left' || a === 'right' || a === 'ok' || a === 'play')) {
      shown = false; draw();
      if (video.tagName === 'IFRAME') video.focus();
      if (a === 'ok' || a === 'play') return 'key: ';
      return 'key:Arrow' + a[0].toUpperCase() + a.slice(1);
    }
    if (a === 'play') {
      const m = [...document.querySelectorAll('video,audio')].find(m => m.currentSrc || m.src);
      if (m) { m.paused ? m.play() : m.pause(); return 'ok'; }
      return 'key: ';
    }
    if (a === 'full') return 'key:f';
    if (a === 'back') {
      const dlg = [...document.querySelectorAll('[role=dialog],[aria-modal=true],dialog[open]')].find(d => d.getBoundingClientRect().width > 50);
      if (dlg) return 'key:Escape';
      if (document.fullscreenElement) { document.exitFullscreen(); return 'ok'; }
      history.back(); shown = false; draw(); return 'ok';
    }
    if (a === 'ok') {
      if (!shown || !cur || !cur.isConnected) return 'key:Enter';
      const r = cur.getBoundingClientRect();
      const x = Math.round(Math.min(Math.max(r.left + r.width / 2, 1), vw() - 1)), y = Math.round(Math.min(Math.max(r.top + r.height / 2, 1), vh() - 1));
      return 'click:' + x + ',' + y + (isText(cur) ? ',kbd' : '');
    }
    // directions
    if (!shown || !cur || !cur.isConnected || !usable(cur)) { const s = start(); if (s) { show(s); return 'ok'; } return 'key:Arrow' + a[0].toUpperCase() + a.slice(1); }
    const n = pick(a);
    if (n) { show(n); return 'ok'; }
    if ((a === 'left' || a === 'right') && pageCarousel(a)) {
      setTimeout(() => { const m = pick(a); if (m) show(m); }, 700);
      return 'ok';
    }
    if (a === 'up' || a === 'down') { scrollBy({ top: (a === 'down' ? 1 : -1) * vh() * 0.6, behavior: 'smooth' }); setTimeout(() => { const m = pick(a); if (m) show(m); }, 450); }
    return 'ok';
  }

  // First visit: a short reminder of the buttons
  function tip() {
    if (window.top !== window || sessionStorage.getItem('gh-tip')) return;
    sessionStorage.setItem('gh-tip', '1');
    const t = document.createElement('div');
    t.textContent = 'Controller:  D-pad move  ·  ✕ select  ·  ○ back  ·  □ keyboard  ·  △ full screen  ·  Options play/pause  ·  left stick = pointer';
    t.style.cssText = 'position:fixed;left:50%;bottom:36px;transform:translateX(-50%);z-index:2147483647;padding:12px 22px;border-radius:12px;background:rgba(16,18,24,.92);color:#fff;font:600 16px "Segoe UI",sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.5);pointer-events:none;transition:opacity .6s';
    document.documentElement.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 700); }, 7000);
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', tip); else tip();
  addEventListener('mousemove', e => { if (shown && Math.abs(e.movementX) + Math.abs(e.movementY) > 2) { shown = false; draw(); } }, true);

  window.__gh = { act };
})();`;

class TvNav {
  constructor(log) { this.log = log || (() => {}); this.c = null; this.dir = null; this.connecting = null; this.queue = Promise.resolve(); this.pending = 0; }

  async ensure(profileDir) {
    if (this.c && !this.c.closed && this.dir === profileDir) return this.c;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      try {
        this.drop();
        const port = cdp.readPort(profileDir); if (!port) return null;
        const t = await cdp.pageTarget(port); if (!t) return null;
        const c = await cdp.connect(t.webSocketDebuggerUrl);
        await c.send('Page.enable');
        await c.send('Page.addScriptToEvaluateOnNewDocument', { source: SRC });
        await c.send('Runtime.evaluate', { expression: SRC });
        this.c = c; this.dir = profileDir;
        this.log('tv nav attached');
        return c;
      } catch (e) { return null; } finally { this.connecting = null; }
    })();
    return this.connecting;
  }

  drop() { if (this.c) this.c.close(); this.c = null; this.dir = null; }

  // Runs one controller action in the app. Resolves false when the page can't be reached (caller falls back to keys/mouse).
  act(profileDir, a) {
    if (this.pending > 3) return Promise.resolve(true);   // don't pile up presses
    this.pending++;
    const p = this.queue.then(() => this._act(profileDir, a)).catch(() => false).finally(() => { this.pending--; });
    this.queue = p;
    return p;
  }
  async _act(profileDir, a) {
    let c = await this.ensure(profileDir); if (!c) return false;
    let r;
    try { r = await cdp.evaluate(c, `window.__gh ? __gh.act(${JSON.stringify(a)}) : 'none'`); }
    catch { this.drop(); c = await this.ensure(profileDir); if (!c) return false; r = await cdp.evaluate(c, `window.__gh ? __gh.act(${JSON.stringify(a)}) : 'none'`).catch(() => 'none'); }
    if (r === 'none') { await c.send('Runtime.evaluate', { expression: SRC }).catch(() => {}); r = await cdp.evaluate(c, `window.__gh ? __gh.act(${JSON.stringify(a)}) : 'none'`).catch(() => 'none'); }
    if (typeof r !== 'string' || r === 'none') return false;
    if (r.startsWith('key:')) await cdp.key(c, r.slice(4));
    else if (r.startsWith('click:')) {
      const [x, y, kbd] = r.slice(6).split(',');
      await cdp.click(c, +x, +y);
      if (kbd) keyboard(true);
    }
    return true;
  }

  async key(profileDir, k) { const c = await this.ensure(profileDir); if (!c) return false; await cdp.key(c, k).catch(() => {}); return true; }
}

// Windows on-screen keyboard (for search boxes). Toggles.
let oskShown = false, own = null;
const setKeyboard = fn => { own = fn; };          // the app plugs in Orbit's own controller keyboard
function keyboard(open) {
  if (own) return own(open);
  if (open === undefined) open = !oskShown;
  oskShown = open;
  if (open) exec('start "" "%windir%\\System32\\osk.exe"', { windowsHide: true });
  else exec('taskkill /im osk.exe /f', { windowsHide: true });
}

module.exports = { TvNav, keyboard, setKeyboard, SRC };
