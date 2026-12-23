// Full-screen pages inside Orbit: its own Learn pages (/learn).
// ○ or Esc goes back, no window to close. Options (or ☰) opens the Orbit menu on top of the page.
(() => {
  let box = null, frame = null, ready = false;
  const okOrigin = o => o === location.origin;
  const menuUp = () => (typeof mode !== 'undefined' && mode === 'menu') || !!(window.nxUp && nxUp());
  const ovUp = () => { const o = document.getElementById('ov'); return !!o && !o.hidden; };
  function close() {
    if (!box) return false;
    box.remove(); box = frame = null; ready = false; window.pageOn = false; document.body.classList.remove('page-on'); window.focus();
    dispatchEvent(new Event('orbit-page'));
    return true;
  }
  function open(url) {
    let u; try { u = new URL(String(url), location.origin); } catch { return; }
    if (!okOrigin(u.origin)) return;
    if (window.nxLearnUrl && nxLearnUrl(u)) return;
    url = u.href;
    close();
    box = document.createElement('div'); box.id = 'opage';
    box.innerHTML = '<iframe allow="autoplay"></iframe><button type="button" class="op-back">Esc: back to Orbit</button>';
    frame = box.querySelector('iframe'); box.querySelector('button').onclick = close;
    frame.onload = () => frame && frame.focus();
    frame.src = url; document.body.appendChild(box); window.pageOn = true; document.body.classList.add('page-on');
  }
  // The Orbit menu over the page; closing it goes back to the same page
  function pageMenu() { window.focus(); openMenu(); }
  window.openPage = open; window.closePage = close;

  // While a page is open the menu starts with leaving it, the way game mode's starts with "Exit game mode".
  // Choices that open another full screen close the page first; the rest (quick settings, sleep…) keep it.
  const KEEP = new Set(['Resume', 'Quick settings', 'Hide Orbit']);
  const _build = buildMenu;
  buildMenu = function () {
    const m = _build();
    if (!box) return m;
    m.forEach(x => { if (!KEEP.has(x.label) && !x.power) { const r = x.run; x.run = (...a) => { close(); return r(...a); }; } });
    m.unshift({ label: 'Exit Learn mode', hint: 'Back to Orbit Home', run: () => { closeMenu(); close(); } });
    return m;
  };
  const _close = closeMenu;
  closeMenu = function () { _close(); if (box && frame) frame.focus(); };

  const _act = window.act;
  window.act = a => {
    if (!box || menuUp() || ovUp()) return _act(a);
    if (a === 'menu') return pageMenu();
    if (a === 'back' && !ready) return close();
    frame.contentWindow.postMessage({ orbit: a }, '*');      // only the button's name
  };
  addEventListener('message', e => {
    if (!frame || e.source !== frame.contentWindow || !okOrigin(e.origin)) return;
    const m = e.data && e.data.orbitPage;
    if (m === 'ready') ready = true;
    else if (m === 'exit') close();
    else if (m === 'menu') pageMenu();
    else if (m === 'keyboard' && window.hub) window.hub.quick('keyboard');
  });
  addEventListener('keydown', e => { if (box && e.key === 'Escape' && !menuUp() && !ovUp()) { e.stopImmediatePropagation(); close(); } }, true);
  if (window.hub && window.hub.onView) window.hub.onView(v => { if (v === 'close-page') close(); else if (v.startsWith('page:')) open(v.slice(5)); });
  if (window.hub && window.hub.onPerson) window.hub.onPerson(() => close());
  setInterval(() => { if (box && nowPlaying) close(); }, 2000);
})();
