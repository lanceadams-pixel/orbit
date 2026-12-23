'use strict';
// Orbit 3.12: starting and coming back from games without the desktop ever showing.
//  - "Starting Fortnite…" covers the screen (with its artwork) until the game's window is up. After 60 s:
//    "Still starting…", with Back to cancel. It says what it waits for (Steam updating, Windows asking…), and if the
//    game never appears, why, with "Try again". On battery it says so (games run slower).
//  - PS button in a game (or View + Menu on an Xbox pad): a quick menu over the game. Resume, volume, music,
//    screenshot; the time, the laptop's battery and the controller's battery at the top. It never offers to close the
//    game: quit in the game itself, or hold PS 1 s (minimises the game) and close it on Orbit's own screen.
//    In an app (Netflix, YouTube…) the menu does have "Close app", and PS + Circle offers "Force close".
//  - Alt+F4 asks "Exit to desktop?". The menu's "Desktop" hides Orbit; the PS button brings it back.
//  - When a game closes, the focus goes back to the game's own tile.
(() => {
  const body = document.body;
  const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json()).catch(() => ({}));
  const status = () => fetch('/api/status', { cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
  const hint = (g, t) => `<span><span class="g ${g}"></span>${t}</span>`;
  let battery = null;
  if (navigator.getBattery) navigator.getBattery().then(b => { battery = b; }).catch(() => {});
  const onBattery = () => !!(battery && !battery.charging && battery.level < 1);

  // ---------- The "Starting…" cover ----------
  const cv = document.createElement('div'); cv.id = 'lcover'; cv.hidden = true; body.appendChild(cv);
  const C = { on: false, g: null, at: 0, slow: false, failed: false, gone: 0, timer: null, poll: null };
  const tap = (a, g, t) => `<span data-a="${a}"><span class="g ${g}"></span>${t}</span>`;      // a hint you can click too
  cv.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) window.orbitAct(b.dataset.a); });
  function showCover(g) {
    const art = (g.gallery && g.gallery.wide) || g.media.hero || g.media.front || '';
    const app = g.platform === 'media';
    Object.assign(C, { on: true, g, at: Date.now(), slow: false, failed: false, gone: 0 }); cv.classList.remove('failed');
    cv.innerHTML = `<div class="lc-bg" style="${art ? `background-image:url('${art}')` : ''}"></div>
      <div class="lc-box">${g.media.logo ? `<img class="lc-logo" src="${g.media.logo}" alt="">` : ''}
        <h1>${app ? 'Opening' : 'Starting'} ${esc(g.title)}…</h1><div class="lc-spin"></div>
        <p class="lc-sub">${!app && onBattery() ? 'The laptop is on battery. Plug in for full speed.' : ''}</p>
        <div class="lc-hints">${tap('back', 'circle', 'Cancel')}</div></div>`;
    cv.hidden = false; body.classList.add('cover-on');
    clearTimeout(C.timer); C.timer = setTimeout(stillStarting, 60000);
    clearInterval(C.poll); C.poll = setInterval(watch, 800);
  }
  function stillStarting() {
    if (!C.on || C.failed) return; C.slow = true;
    cv.querySelector('h1').textContent = 'Still starting…';
    if (!C.said) cv.querySelector('.lc-sub').textContent = `${C.g.title} is taking a while. A launcher may be asking something: it's on the taskbar.`;
    cv.querySelector('.lc-hints').innerHTML = tap('ok', 'cross', 'Hide this and keep waiting') + tap('back', 'circle', 'Cancel');
  }
  // It never appeared: say why, and offer to try again
  function showFailed(f) {
    C.failed = true; if (nowPlaying) hidePlaying(); clearTimeout(C.timer); clearInterval(C.poll); cv.classList.add('failed'); sfx.error();
    cv.querySelector('h1').textContent = `${f.title} didn't start`;
    cv.querySelector('.lc-sub').textContent = f.text;
    cv.querySelector('.lc-hints').innerHTML = tap('ok', 'cross', 'Try again') + tap('back', 'circle', 'Back to Orbit');
  }
  function hideCover() { if (!C.on) return; C.on = false; cv.hidden = true; body.classList.remove('cover-on'); clearTimeout(C.timer); clearInterval(C.poll); }
  async function watch() {
    if (!C.on) return;
    const j = await status(), r = j.running; if (!('running' in j)) return;      // no answer this time: ask again
    if (!C.on || C.failed) return;
    if (r && r.window) return hideCover();                             // the game's window is up
    if (r) {
      C.gone = 0; const t = r.phase && r.phase.text;
      if (t) { C.said = t; cv.querySelector('.lc-sub').textContent = t; }
      return;
    }
    if (Date.now() - C.at < 1500) return;
    if (j.failed && j.failed.id === C.g.id && j.failed.at > C.at) return showFailed(j.failed);
    C.gone = C.gone || Date.now();                                     // it stopped: the reason follows within a moment
    if (Date.now() - C.gone > 4000) hideCover();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && C.on && !C.failed && Date.now() - C.at > 600) hideCover(); });   // Orbit stepped aside for the game
  async function cancelStart() {
    const g = C.g; hideCover(); sfx.close();
    const r = await post('/api/close', { from: 'Cancel on the Starting screen' });
    if (!r.ok && g) await post('/api/ended', { id: g.id });            // a launcher start with no window yet: stop waiting for it
    toast(`Cancelled ${g ? g.title : ''}`);
    if (typeof checkStatus === 'function') checkStatus();
  }

  const _play = play;
  play = async function (game, openUrl, mode) {
    const g = game && game.id ? game : list[sel];
    if (!g || launching || nowPlaying) return _play(game, openUrl, mode);
    // YouTube: "PC or couch?" before the launch cover (ytmode.js; YouTube's options can make it always one way)
    if (g.id === 'media-youtube' && !mode && window.askYtMode) { mode = await window.askYtMode(); if (!mode) return; }
    C.said = ''; showCover(g);
    await _play(g, openUrl, mode);
    if (!nowPlaying) hideCover();                                      // it didn't start: the error shows instead
  };

  // ---------- The quick menu over a game ----------
  const gq = document.createElement('div'); gq.id = 'guide'; gq.hidden = true; body.appendChild(gq);
  const G = { on: false, kind: 'game', idx: 0, ask: '', music: null, poll: null };
  function items() {
    if (G.kind === 'pick') return G.pick.opts.map(([v, label, hint]) => ({ label, hint, value: v === G.pick.cur ? 'Now' : '', run: () => { const r = G.pick.resolve; G.pick = null; closeGuide(true); sfx.tab(); r(v); } }));
    if (G.kind === 'exit') return [
      { id: 'desktop', label: 'Go to the desktop', hint: 'Orbit keeps running · the PS button brings it back', run: () => { closeGuide(); window.hub && window.hub.quick('desktop'); } },
      { id: 'quit', label: 'Quit Orbit', hint: 'Closes Orbit completely', run: () => { G.ask = 'quit'; paint(); } },
      { id: 'stay', label: 'Stay in Orbit', run: () => closeGuide() }];
    const app = nowPlaying && nowPlaying.kind === 'media', m = G.music;
    const ps = !app && nowPlaying && nowPlaying.askClose === 'ps';      // opened with the PS button in a game: nothing here ends it
    return [
      { id: 'resume', label: app ? 'Back to the app' : 'Resume game', hint: ps ? 'To quit, use the game\'s own menu' : '', run: resume },
      { id: 'close', label: app ? 'Close app' : 'Close game', run: () => { G.ask = 'close'; paint(); } },
      ...(app && nowPlaying.input === 'pc' ? [{ id: 'ytcard', label: 'Controller buttons', hint: 'What each button does in desktop YouTube',
        run: () => { post('/api/youtube/card', {}); resume(); } }] : []),
      ...(app && nowPlaying.resize ? [{ id: 'mini', label: nowPlaying.mini ? 'Full screen' : 'Small window', hint: nowPlaying.mini ? 'Back to full screen' : 'Keeps playing in a corner, on top · Esc on the keyboard does the same',
        run: async () => { const j = await post('/api/media/window', { cmd: nowPlaying.mini ? 'full' : 'small' }); if (j && j.ok) nowPlaying.mini = j.mini; resume(); } }] : []),
      { id: 'vol', label: 'Volume', value: '◀ quieter · louder ▶', run: () => window.hub && window.hub.quick('mute'), side: d => window.hub && window.hub.quick(d > 0 ? 'volup' : 'voldown') },
      ...(m ? [{ id: 'music', label: m.title ? `${m.playing ? '♫' : '❚❚'} ${m.title}` : 'Music', hint: m.artist || '', value: m.playing ? 'Pause' : 'Play',
        run: async () => { await post('/api/music/cmd', { action: 'toggle' }); loadMusic(); }, side: async d => { await post('/api/music/cmd', { action: d > 0 ? 'next' : 'prev' }); setTimeout(loadMusic, 900); } }] : []),
      ...(nowPlaying && !app && window.orbitGuideItems ? window.orbitGuideItems(nowPlaying, () => closeGuide(true)) : []),   // e.g. the controls picture
      ...(nowPlaying && !app ? [{ id: 'shot', label: 'Take a screenshot', hint: 'Saved in Orbit\'s screenshots', run: () => { resume(); window.hub && window.hub.quick('screenshot'); toast('Screenshot saved'); } }] : []),
      { id: 'force', label: app ? 'Force close app' : 'Force close game', hint: 'For a frozen game · unsaved progress is lost', run: () => { G.ask = 'force'; paint(); } }
    ].filter(x => !ps || (x.id !== 'close' && x.id !== 'force'));
  }
  const QUESTIONS = {
    close: () => [`Close ${nowPlaying ? nowPlaying.title : 'it'}?`, 'Save first if the game needs it.', 'Yes, close it', 'No'],
    force: () => [`Force close ${nowPlaying ? nowPlaying.title : 'it'}?`, 'Use this only if it has frozen: anything not saved is lost.', 'Yes, force close', 'No'],
    quit: () => ['Quit Orbit?', 'The PS button won\'t bring it back until Orbit is started again.', 'Yes, quit', 'No'],
    custom: () => { const c = G.custom || {}; return [c.q, c.sub || '', c.yes || 'Yes', c.no || 'No']; }
  };
  function topLine() {
    const t = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const bat = battery ? `Laptop ${Math.round(battery.level * 100)}%${battery.charging ? ' · plugged in' : ' · on battery'}` : '';
    const padEl = document.getElementById('pad'), pl = padEl && padEl.classList.contains('on') && padEl.dataset.level;
    const perfLine = G.kind === 'game' && window.orbitPerfLine ? window.orbitPerfLine() : '';   // FPS · temperatures (extras2.js)
    return [t, bat, pl ? `Controller ${pl}%` : '', perfLine].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('');
  }
  function paint() {
    if (!G.on) return;
    const list = items(); G.idx = Math.max(0, Math.min(G.idx, list.length - 1));
    const title = G.kind === 'pick' ? G.pick.title : G.kind === 'exit' ? 'Exit to desktop?' : nowPlaying ? nowPlaying.title : '';
    if (G.ask) {
      const [q, sub, yes, no] = QUESTIONS[G.ask]();
      gq.innerHTML = `<div class="gq-box ask"><div class="gq-top">${topLine()}</div><h1>${esc(q)}</h1><p>${esc(sub)}</p>
        <div class="gq-yn"><div class="gq-it ${G.yes ? 'focus' : ''}" data-yn="1"><b>${esc(yes)}</b></div><div class="gq-it ${G.yes ? '' : 'focus'}" data-yn="0"><b>${esc(no)}</b></div></div>
        <div class="gq-hints">${hint('cross', 'Choose')}${hint('circle', 'Back')}</div></div>`;
      return;
    }
    gq.innerHTML = `<div class="gq-box"><div class="gq-top">${topLine()}</div><h1>${esc(title)}</h1>
      <div class="gq-list">${list.map((it, i) => `<div class="gq-it ${i === G.idx ? 'focus' : ''}" data-i="${i}"><div><b>${esc(it.label)}</b>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</div>${it.value ? `<em>${esc(it.value)}</em>` : ''}</div>`).join('')}</div>
      ${G.kind === 'pick' && G.pick.sub ? `<p class="gq-sub">${esc(G.pick.sub)}</p>` : ''}
      <div class="gq-hints">${hint('cross', 'Choose')}${hint('circle', G.kind === 'exit' ? 'Stay' : G.kind === 'pick' ? 'Cancel' : 'Resume')}${G.kind === 'game' ? `<span><span class="g txt">◀ ▶</span>${G.music ? 'Volume · song' : 'Volume'}</span>` : ''}</div></div>`;
    const fx = gq.querySelector('.gq-list .focus'); if (fx) fx.scrollIntoView({ block: 'nearest' });   // long lists scroll
  }
  async function loadMusic() { const r = await fetch('/api/music', { cache: 'no-store' }).then(x => x.json()).catch(() => null); G.music = r && r.now && r.now.title ? r.now : null; paint(); }
  function openGuide(kind = 'game', ask = '') {
    Object.assign(G, { on: true, kind, idx: 0, ask, yes: false, padAsked: kind === 'game' && !!(nowPlaying && nowPlaying.askClose) });
    gq.hidden = false; body.classList.add('guide-on'); sfx.open(); paint();
    if (kind === 'game') {
      loadMusic();
      clearInterval(G.poll);
      G.poll = setInterval(async () => {                                   // answered elsewhere (PS again, or the game ended)
        // Opened with the mouse (after the Windows key) the PS flag was never set: only close when the game ends
        const j = await status(); if (!('running' in j) || !G.on || G.kind !== 'game') return;
        if (j.running && j.running.askClose) G.padAsked = true;
        if (!j.running || (G.padAsked && !j.running.askClose)) closeGuide(true); else paint();
      }, 1500);
    }
  }
  function closeGuide(quiet) { if (!G.on) return; G.on = false; G.ask = ''; gq.hidden = true; body.classList.remove('guide-on'); clearInterval(G.poll); if (!quiet) sfx.close();
    // a question that was still open is answered "no" (whoever asked would otherwise wait for ever)
    const p = G.pick, c = G.custom; G.pick = null; G.custom = null; if (p) p.resolve(null); if (c) c.resolve(false); }
  function resume() { closeGuide(); confirmClose = false; if (nowPlaying) nowPlaying.askClose = false; resumeGame(); }
  function answer(yes) {
    const a = G.ask; G.ask = '';
    if (a === 'custom') { const c = G.custom; G.custom = null; closeGuide(!yes); if (yes) sfx.tab(); if (c) c.resolve(!!yes); return; }
    if (!yes) { sfx.close(); paint(); return; }
    if (a === 'close') { closeGuide(); closeGame(); }
    else if (a === 'force') { closeGuide(); toast(`Force closing ${nowPlaying ? nowPlaying.title : ''}…`); post('/api/force-close').then(r => { if (!r.ok) toast(r.error || "That didn't work.", true); else if (r.note) toast(r.note); }); }
    else if (a === 'quit') { closeGuide(); window.hub ? window.hub.quit() : window.close(); }
  }
  function guideAct(a) {
    if (G.ask) {
      if (a === 'left' || a === 'right' || a === 'up' || a === 'down') { G.yes = !G.yes; sfx.move(); paint(); }
      else if (a === 'ok') answer(G.yes);
      else if (a === 'back') answer(false);
      return true;
    }
    const list = items(), it = list[G.idx];
    if (a === 'up' || a === 'down') { G.idx = (G.idx + (a === 'down' ? 1 : list.length - 1)) % list.length; sfx.move(); paint(); }
    else if ((a === 'left' || a === 'right') && it && it.side) { sfx.move(); it.side(a === 'right' ? 1 : -1); }
    else if (a === 'ok' && it) it.run();
    else if (a === 'back' || a === 'menu') {
      if (G.kind === 'pick') { const r = G.pick.resolve; G.pick = null; closeGuide(); r(null); }
      else if (G.kind === 'exit' || G.kind === 'ask') closeGuide(); else resume();
    }
    else if (a === 'forceclose' && G.kind === 'game') { G.ask = 'force'; G.yes = false; paint(); }
    return true;
  }
  gq.addEventListener('click', e => {
    const yn = e.target.closest('[data-yn]'); if (yn) return answer(yn.dataset.yn === '1');
    const it = e.target.closest('.gq-it[data-i]'); if (it) { G.idx = +it.dataset.i; const x = items()[G.idx]; if (x) x.run(); return; }
    if (e.target === gq) guideAct('back');
  });
  let gx = -1, gy = -1;
  gq.addEventListener('mousemove', e => {
    if (e.screenX === gx && e.screenY === gy) return; gx = e.screenX; gy = e.screenY;
    const it = e.target.closest('.gq-it[data-i]'); if (it && +it.dataset.i !== G.idx) { G.idx = +it.dataset.i; paint(); }
    const yn = e.target.closest('[data-yn]'); if (yn && (yn.dataset.yn === '1') !== !!G.yes) { G.yes = yn.dataset.yn === '1'; paint(); }
  });
  gq.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); guideAct('back'); });
  gq.addEventListener('wheel', e => { e.stopPropagation(); guideAct(e.deltaY > 0 ? 'down' : 'up'); }, { passive: true });

  // The PS button in a game used to ask "Close this game?" straight away; now it opens the quick menu
  askClose = function () { if (!G.on) openGuide('game'); };

  // Buttons go to the cover and the quick menu first
  const _orbitAct = window.orbitAct;
  window.orbitAct = function (a) {
    if (a === 'exitask') { if (!G.on) openGuide('exit'); return true; }
    if (a === 'forceclose') { if (nowPlaying || C.on) { if (!G.on) openGuide('game', 'force'); else guideAct(a); } return true; }
    if (G.on) return guideAct(a);
    if (C.on && C.failed) {
      if (a === 'ok') { const g = C.g; hideCover(); setTimeout(() => play(g), 50); } else if (a === 'back' || a === 'menu') { hideCover(); sfx.close(); }
      return true;
    }
    if (C.on) {
      // (not in the first 1.5 s: a stray Back right after pressing Play cancelled Call of Duty 4 before it even started)
      if (a === 'back') { if (Date.now() - C.at > 1500) cancelStart(); }
      else if (a === 'ok' && C.slow) hideCover();
      return true;
    }
    return _orbitAct ? _orbitAct(a) : false;
  };

  // ---------- Back from a game: the focus is on its tile ----------
  let lastAct = 0;
  const _act = act;
  act = function (a) {
    // The quick menu, the cover and these two questions come before any other screen (Settings, the music room…)
    if (G.on || C.on || a === 'exitask' || a === 'forceclose') return window.orbitAct(a);
    lastAct = Date.now(); return _act(a);
  };
  function focusTile(id, since) {
    if (lastAct > since || nowPlaying || !id) return;   // the owner already moved on
    if (isHome()) {
      const rows = homeRows.map((r, ri) => ({ ri, ci: r.items.findIndex(it => (it.g && it.g.id === id)) })).filter(x => x.ci >= 0);
      const hit = rows.find(x => x.ri === homeRow) || rows[0];
      if (hit && (hit.ri !== homeRow || homeCols[hit.ri] !== hit.ci)) { homeRow = hit.ri; homeCols[hit.ri] = hit.ci; updateHome(); }
    } else if (mode === 'shelf') {
      const i = list.findIndex(g => g.id === id); if (i >= 0 && i !== sel) { sel = i; update(); }
    }
  }
  // PS pressed again (back in the game): the menu goes at once, not a moment later behind the game
  const _checkStatus = checkStatus;
  checkStatus = async function () {
    await _checkStatus();
    if (G.on && G.kind === 'game' && G.padAsked && nowPlaying && !nowPlaying.askClose) closeGuide(true);
  };
  const _hidePlaying = hidePlaying;
  hidePlaying = function () {
    const id = nowPlaying && nowPlaying.id, since = Date.now();
    closeGuide(true); _hidePlaying();                                  // (the "Starting…" cover stays a moment, to say why a game didn't start)
    for (const ms of [400, 1200, 2500]) setTimeout(() => focusTile(id, since), ms);   // after the library has reloaded
  };

  // ---------- The menu: "Desktop" instead of "Hide Orbit" ----------
  const _build = buildMenu;
  buildMenu = function () {
    const m = _build();
    const h = m.find(x => x.label === 'Hide Orbit');
    if (h) { h.label = 'Desktop'; h.hint = 'Show Windows · the PS button brings Orbit back'; h.run = () => { closeMenu(); window.hub && window.hub.quick('desktop'); }; }
    return m;
  };
  window.openGuide = openGuide;
  // Pick one of a few choices: pickOne('Screen', [['external', 'TV only', 'hint'], …], current, 'note') → value or null
  window.pickOne = (title, opts, cur, sub) => new Promise(resolve => {
    if (G.on) closeGuide(true);
    G.pick = { title, opts, cur, sub, resolve }; openGuide('pick');
    G.idx = Math.max(0, opts.findIndex(([v]) => v === cur)); paint();
  });
  // A yes / no question anywhere in Orbit: askYes('Set up the helper?', 'What it does…', 'Set up', 'Not now') → true / false
  window.askYes = (q, sub, yes, no) => new Promise(resolve => {
    if (G.on) closeGuide(true);
    openGuide('ask');
    G.custom = { q, sub, yes, no, resolve }; G.ask = 'custom'; G.yes = false; paint();
  });
})();
