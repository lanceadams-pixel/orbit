// Controller support while this page is shown inside Orbit (the launcher sends the button presses here).
// The highlight code is the one Orbit uses in its TV apps (lib/tvnav.js).
if (window.parent !== window) {
sessionStorage.setItem('gh-tip', '1');
(() => {
  if (window.__gh) return;
  const SEL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[role=switch],[role=slider],[tabindex]:not([tabindex="-1"]),[onclick]';
  let cur = null, shown = false, ring = null, raf = 0;

  function makeRing() {
    if (ring && document.documentElement.contains(ring)) return ring;
    ring = document.createElement('div');
    ring.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border-radius:10px;box-shadow:0 0 0 3px #150f1c,0 0 0 7px #fff4ea;transition:left .12s,top .12s,width .12s,height .12s;display:none';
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

  window.__gh = { act, show };
})();;
(() => {
  const up = m => parent.postMessage({ orbitPage: m }, '*');
  // Our own "back" list: history.back() inside a frame could step Orbit itself back
  const KEY = 'orbit-stack';
  const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || []; } catch { return []; } };
  const note = () => { const s = read(); if (s[s.length - 1] !== location.href) s.push(location.href); sessionStorage.setItem(KEY, JSON.stringify(s.slice(-30))); };
  if (window.name !== 'orbit') { window.name = 'orbit'; sessionStorage.removeItem(KEY); }   // a fresh visit from Orbit
  addEventListener('hashchange', note); note();
  const calcUp = () => !!(window.orbitCalc && orbitCalc.isOpen());
  function back() {
    if (calcUp()) return orbitCalc.hide();
    const dlg = [...document.querySelectorAll('[role=dialog],[aria-modal=true],dialog[open]')].find(d => d.getBoundingClientRect().width > 50);
    if (dlg) { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); if (dlg.close) dlg.close(); return; }
    if (window.parent !== window && location.pathname.startsWith('/learn')) return up('exit');   // a lesson is one step from Orbit's map, whichever way you got to it
    const s = read(); s.pop(); const prev = s[s.length - 1];
    if (!prev) return up('exit');
    sessionStorage.setItem(KEY, JSON.stringify(s)); location.assign(prev);
  }
  const isText = el => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|range)$/i.test(el.type)));
  function press(a) {
    if (a === 'back') return back();
    if (a === 'fav') return up('keyboard');
    if (!['up', 'down', 'left', 'right', 'ok'].includes(a)) return;
    const r = window.__gh.act(a);
    if (r.startsWith('click:')) {
      const [x, y, kbd] = r.slice(6).split(','), el = document.elementFromPoint(+x, +y);
      if (!el) return;
      if (kbd) { el.focus(); up('keyboard'); } else el.click();
    } else if (r === 'key:Enter') { const el = document.activeElement; if (el && el !== document.body) el.click(); }
    else if (r === 'key:ArrowUp' || r === 'key:ArrowDown') scrollBy({ top: (a === 'down' ? 1 : -1) * innerHeight * 0.5, behavior: 'smooth' });
  }
  addEventListener('message', e => { if (e.source === parent && e.data && typeof e.data.orbit === 'string') press(e.data.orbit); });
  addEventListener('keydown', e => {
    if (!e.isTrusted || e.ctrlKey || e.altKey || e.metaKey) return;
    if (calcUp() && !isText(e.target) && !/^(Escape|Home|Tab|Arrow.*)$/.test(e.key)) return;   // the calculator takes the rest
    if (e.key === 'Escape') { if (calcUp()) e.stopImmediatePropagation(); if (isText(e.target)) e.target.blur(); else back(); }      // typing: first Esc leaves the box
    else if (e.key === 'Home' && inOrbit && !isText(e.target)) { e.preventDefault(); up('exit'); }   // straight back to Orbit
    else if (!inOrbit || !location.pathname.startsWith('/learn')) return;
    // The same keys as everywhere in Orbit: Tab is the quick menu, arrows move, Enter chooses
    else if (e.key === 'Tab') { e.preventDefault(); if (!e.repeat) up('menu'); }
    else if (/^Arrow/.test(e.key) && !isText(e.target) && !/^(range|number)$/.test(e.target.type || '') && e.target.tagName !== 'SELECT') {
      const at = document.activeElement;
      e.preventDefault(); if (!arrows && at && at.matches('button, a')) window.__gh.show(at);   // carry on from where the page itself put you
      arrows = true; if (at && at !== document.body) at.blur(); press(e.key.slice(5).toLowerCase());
    } else if (e.key === 'Enter' && arrows && !isText(e.target) && (e.target === document.body || !e.target.matches('button, a'))) { e.preventDefault(); e.stopPropagation(); press('ok'); }
  }, true);
  let arrows = false;
  addEventListener('focusin', () => { arrows = false; if (inOrbit) window.__gh.act('hide'); });   // the page moved on by itself: one highlight, not two
  addEventListener('mousemove', e => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) arrows = false; });
  // A "Back to Orbit" button that never fades, for mouse and keyboard (only when shown inside Orbit)
  const inOrbit = window.parent !== window;
  function exitButton() {
    if (!inOrbit || document.getElementById('orbit-exit')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'orbit-exit'; b.textContent = location.pathname.startsWith('/learn') ? 'Back to the map' : 'Back to Orbit'; b.title = 'Esc';
    b.style.cssText = 'margin-left:12px;padding:7px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);color:inherit;font:inherit;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap';
    b.onmouseenter = () => { b.style.background = 'rgba(255,255,255,.18)'; }; b.onmouseleave = () => { b.style.background = 'rgba(255,255,255,.08)'; };
    b.onclick = () => up('exit');
    // Learn pages also get a calculator and the Orbit menu (☰), just left of "Back to Orbit"
    const tools = [];
    if (location.pathname.startsWith('/learn')) {
      const mk = (id, html, title, fn) => {
        const t = document.createElement('button'); t.type = 'button'; t.id = id; t.innerHTML = html; t.title = title;
        t.style.cssText = b.style.cssText + ';padding:7px 11px;display:inline-flex;align-items:center;justify-content:center;line-height:1';
        t.onmouseenter = b.onmouseenter; t.onmouseleave = b.onmouseleave; t.onclick = fn; tools.push(t);
      };
      mk('orbit-calc-btn', '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="2.5" width="14" height="19" rx="2.5"/><path d="M8.5 7h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01M8.5 19h.01M12 19h.01M15.5 19h.01"/></svg>', 'Calculator', () => {
        if (window.orbitCalc) return orbitCalc.toggle();
        const s = document.createElement('script'); s.src = '/learn/calc.js'; s.onload = () => window.orbitCalc && orbitCalc.toggle(); document.head.appendChild(s);
      });
      mk('orbit-menu-btn', '☰', 'Orbit menu (Options)', () => up('menu'));
    }
    const nav = document.querySelector('header nav') || document.querySelector('nav');
    if (nav) { tools.forEach(t => nav.appendChild(t)); nav.appendChild(b); }
    else {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;top:12px;right:14px;z-index:9999;display:flex;gap:0';
      b.style.cssText += ';background:rgba(10,12,20,.85)';
      tools.forEach(t => { t.style.background = 'rgba(10,12,20,.85)'; wrap.appendChild(t); });
      wrap.appendChild(b); document.body.appendChild(wrap);
    }
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', exitButton); else exitButton();
  up('ready');
})();
}
