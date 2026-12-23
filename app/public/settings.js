// ---------- Settings ----------
// One full-screen page for every setting, in the Lounge look: sections on the left, their settings on the right.
// Controller: ↑↓ move · ←→ change a setting (or go back to the sections) · ✕ choose · ○ back / close.
// Values are saved by Orbit's main process (window.hub.setSetting), the music engine (/api/music/pref)
// and game mode (/api/game-mode/auto); the screens it opens (PIN pad, profiles, wizards) sit on top of it.
(() => {
  const S = { on: false, cat: 0, row: 0, side: true, music: null, busy: false, find: '' };
  const el = document.createElement('div'); el.id = 'settings'; el.hidden = true; document.body.appendChild(el);
  const ON_OFF = [[true, 'On'], [false, 'Off']];
  const hubOk = () => !!window.hub;
  const prefs = () => (S.music && S.music.prefs) || {};

  async function save(k, v, pin) {
    if (!hubOk()) { toast('Settings can be changed in the Orbit app.', true); return false; }
    const r = await window.hub.setSetting(k, v, pin);
    if (r && r.error) { sfx.error(); toast('Wrong PIN', true); return false; }
    settings = { ...settings, ...(await window.hub.getSettings()) };
    if (k === 'intro') localStorage.orbitIntro = v ? '1' : '0';
    applyLook(); return true;
  }
  async function musicPref(k, v) {
    const p = await postJ('/api/music/pref', { k, v });
    if (p) S.music = { ...(S.music || {}), prefs: p };
  }

  // ---------- What's in each section ----------
  // choice: { label, hint, opts: [[value, text]], cur, set(value) }  ·  action: { label, hint, value, run() }
  let quiet = false;
  const sectionList = () => { quiet = true; try { return sections(); } finally { quiet = false; } };   // for the search: without starting to read the PC
  function sections() {
    const s = settings || {}, remote = s.remote || {}, me = typeof currentPerson === 'function' ? currentPerson() : null;
    return [
      { id: 'general', title: 'General', icon: '⚙', rows: [
        { label: 'When Windows starts', opts: Object.entries(STARTUP), cur: s.startup || 'open', set: v => save('startup', v) },
        { label: 'Startup animation', opts: ON_OFF, cur: s.intro !== false, set: v => save('intro', v) },
        { label: 'Theme', opts: Object.entries(THEMES), cur: s.theme || 'dark', set: v => save('theme', v) },
        { label: 'Menu sounds', opts: Object.entries(SOUNDS), cur: s.sounds || 'soft', set: v => save('sounds', v) },
        { label: 'Phone remote', hint: s.phoneRemote && remote.urls ? `${remote.urls[0] || ''}  ·  PIN ${remote.pin}` : 'Chat, music and controls from your phone (same Wi-Fi)', opts: ON_OFF, cur: !!s.phoneRemote, set: v => save('phoneRemote', v) },
        ...(window.nxLearnMe && nxLearnMe() ? [{ label: 'Daily learning goal', hint: 'How much you want to learn each day', opts: [[30, 'Casual, 30 XP'], [50, 'Regular, 50 XP'], [100, 'Serious, 100 XP']], cur: nxLearnMe().goal, set: v => nxLearnGoal(v) }] : []),
        { label: 'Sleep timer', hint: 'The PC goes to sleep after this time', opts: [[0, 'Off'], [30, '30 minutes'], [60, '1 hour'], [90, '1 hour 30 minutes'], [120, '2 hours']], cur: S.sleep || 0,
          set: async v => { if (!hubOk()) return toast('This can be changed in the Orbit app.', true); S.sleep = v; settings.sleepAt = await window.hub.sleepTimer(v); } },
        { label: 'HDR', hint: 'Switches HDR for the screen Orbit is on', run: () => { if (!hubOk()) return toast('This can be changed in the Orbit app.', true); hubQuick('hdr'); toast('HDR switched'); } }
      ] },
      { id: 'pc', title: 'This PC', icon: '🖥', rows: pcRows() },
      { id: 'controls', title: 'Controls', icon: '⌨', rows: [
        { label: 'Hide the mouse pointer', hint: 'It comes back as soon as the mouse moves', opts: [[3, 'After 3 seconds'], [10, 'After 10 seconds'], [0, 'Never']],
          cur: localStorage.orbitPointer == null ? 3 : +localStorage.orbitPointer, set: v => { localStorage.orbitPointer = v; } },
        { label: 'Just type', hint: 'On any screen: finds a game, an app, a lesson or a setting', value: 'Search' },
        { label: 'Click, Enter or ✕', value: 'Open or play' },
        { label: 'Esc, right-click or ○', value: 'One step back' },
        { label: 'Tab or Options', value: 'Quick menu' },
        { label: 'Space, right-click on a game or △', value: 'Options' },
        { label: 'Arrows, wheel or stick', value: 'Move' },
        { label: 'Home key', value: 'Go to Home' },
        { label: 'F11', value: 'Full screen on or off' },
        { label: 'L1 and R1', hint: 'In Game mode they change the list of games', value: 'Move along the dock' },
        { label: 'Controllers', hint: 'PlayStation and Xbox controllers both work; the button pictures follow the one you use', value: '' }
      ] },
      { id: 'saver', title: 'Screensaver', icon: '☾', rows: [
        { label: 'Start after', opts: SAVER_STEPS.map(m => [m, m ? `${m} min` : 'Off']), cur: s.screensaver || 0, set: v => save('screensaver', v) },
        { label: 'Netflix & Crunchyroll pictures', opts: [[true, 'Shown'], [false, 'Hidden']], cur: s.saverShows !== false, set: v => save('saverShows', v) },
        { label: 'Game pictures', opts: [[true, 'My games + Steam'], [false, 'My games']], cur: s.saverSteam !== false, set: v => save('saverSteam', v) },
        ...(s.saverSteam === false ? [] : [{ label: 'Mature Steam games', opts: [[true, 'Shown'], [false, 'Hidden']], cur: !!s.saverMature, set: v => save('saverMature', v) }])
      ] },
      { id: 'music', title: 'Music', icon: '♫', rows: [
        { label: 'Preferred app', hint: 'What Music mode uses first', opts: [['apple', 'Apple Music'], ['ytmusic', 'YouTube Music'], ['spotify', 'Spotify']], cur: prefs().default || 'apple', set: v => musicPref('default', v) },
        { label: 'Charts from', hint: 'Top songs in the music room', opts: [['us', 'United States'], ['gb', 'UK'], ['zz', 'Global'], ['th', 'Thailand']], cur: prefs().charts || 'us', set: v => musicPref('charts', v) },
        { label: 'Open the music room', run: () => { close(); if (window.openMusicRoom) openMusicRoom('home'); } }
      ] },
      { id: 'games', title: 'Games', icon: '🎮', rows: [
        { label: 'Game mode when a game starts', hint: 'Other programs and Orbit itself stay out of the game\'s way, then go back to normal', opts: ON_OFF, cur: gm.auto !== false, set: async v => { gm = { ...gm, ...(await postJ('/api/game-mode/auto', { on: v })) }; } },
        { label: 'Apps game mode closes', run: () => openGmApps() },
        helperRow(),
        s.afterburnerInstalled
          ? { label: 'Performance overlay', hint: 'MSI Afterburner: FPS and temperatures in games', opts: ON_OFF, cur: !!s.afterburner, set: v => save('afterburner', v) }
          : { label: 'Install MSI Afterburner', hint: 'FPS and temperature overlay in games', run: () => openWizard('afterburner', true) },
        { label: 'Look for new games', hint: 'Checks your game folders and stores again', run: () => { toast('Looking for games…'); fetch('/api/rescan', { method: 'POST' }).then(() => setTimeout(() => load(currentId()), 1500)); } },
        { label: 'Refresh shows and videos', hint: 'Netflix, Crunchyroll and YouTube. Takes about a minute', run: async () => {
          toast('Checking what you were watching…'); const r = await postJ('/api/feeds/sync'); if (!r || r.error) toast((r && r.error) || 'Could not check your apps.', true); else { feeds = r.sources || feeds; toast('Your shows are up to date'); } } },
        { label: 'Scan this PC for games', hint: 'Emulators, game folders and launchers', run: async () => { close(); await fetch('/api/setup', { method: 'POST' }); watchSetup(); } },
        { label: 'Add a game', hint: "Pick a game's .exe or shortcut", run: () => addGame() },
        { label: 'Emulators', hint: 'Download them from their makers, or open their websites', run: () => openWizard('emus', true) },
        { label: 'Console files', hint: 'Your own BIOS, firmware and keys', run: () => openWizard('bios', true) },
        { label: 'Update emulators', hint: 'Gets newer versions of the ones Orbit downloaded (uses data)', run: () => { close(); updateEmulators(); } }
      ] },
      ...(window.orbitExtraSections ? window.orbitExtraSections() : []),   // Your games, Game extras (extras2.js)
      { id: 'people', title: 'Profiles & family', icon: '☺', rows: [
        { label: "Who's using Orbit", value: me ? `${me.avatar} ${me.name}` : 'Nobody yet', run: () => openWho() },
        ...(me ? [{ label: 'Edit my profile', hint: 'Name, picture, likes, sign-ins', run: () => openPerson(me) }] : []),
        { label: 'Add a person', run: () => openPerson(null) },
        { label: 'Daily play limit', hint: s.limitPin ? 'Needs the parental PIN' : 'Games close when the time is up', opts: LIMIT_STEPS.map(m => [m, m ? fmtMins(m) : 'Off']), cur: s.dailyLimit || 0,
          set: async v => { let pin; if (s.limitPin) { pin = await askPin('Parental PIN'); if (pin == null) return; } await save('dailyLimit', v, pin); } },
        { label: 'Parental PIN', value: s.limitPin ? 'Set' : 'Not set', hint: s.limitPin ? 'Change or remove (0000 removes it)' : 'Locks the play limit', run: async () => {
          let old; if (s.limitPin) { old = await askPin('Current PIN'); if (old == null) return; }
          const pin = await askPin('New PIN'); if (pin == null) return;
          if (await save('limitPin', pin === '0000' ? '' : pin, old)) toast(pin === '0000' ? 'PIN removed' : 'PIN saved');
        } }
      ] },
      { id: 'about', title: 'About', icon: 'ⓘ', rows: [
        { label: 'Orbit version', value: s.version || '—' },
        { label: 'Orbit folder', value: s.home || '—' },
        { label: 'Check this PC', hint: 'What is ready for games, and what still needs a hand', run: () => openWizard('done', true) },
        { label: 'Run first-time setup again', hint: 'Games, console files, game mode and starting with Windows', run: () => openWizard('welcome') }
      ] }
    ];
  }

  // ---------- This PC: Wi-Fi, Bluetooth, sound, screen, battery, space (lib/system.js) ----------
  const SCREENS = [['external', 'TV only'], ['internal', 'Laptop only'], ['clone', 'Both, same picture'], ['extend', 'Both, side by side']];
  const pcScreen = p => S.pcScreen || (p.screens > 1 ? 'extend' : 'external');
  async function loadPc() { S.pc = await J('/api/system'); S.pcAt = Date.now(); if (S.on) draw(); }
  async function pcDo(b, msg) {
    if (!hubOk()) { toast('This can be changed in the Orbit app.', true); return; }
    const r = await postJ('/api/system', b);
    if (r && r.ok) { if (msg) toast(msg); } else toast((r && r.error) || "That didn't work.", true);
    setTimeout(loadPc, b.do === 'radio' || b.do === 'wifi' ? 4000 : 600);
  }
  function pcRows() {
    const p = S.pc;
    if (!p) { if (!S.pcLoading && !quiet) { S.pcLoading = true; loadPc().finally(() => { S.pcLoading = false; }); } return [{ label: 'Checking this PC…', value: '' }]; }
    if (Date.now() - (S.pcAt || 0) > 30000 && !S.pcLoading && !quiet) { S.pcLoading = true; loadPc().finally(() => { S.pcLoading = false; }); }
    const nets = [...new Set([p.ssid, ...(p.nearby || []).filter(n => (p.known || []).includes(n))].filter(Boolean))];
    const audio = p.audio || [], defOut = (audio.find(a => a.on) || {}).id;
    const short = n => n.replace(/\s*\((.+?)\)\s*$/, (m, x) => /realtek|intel|amd|nvidia|asus/i.test(x) ? '' : m) || n;
    const b = p.battery;
    return [
      { label: 'Wi-Fi', hint: p.wifiOn === false ? 'Off' : 'Turning it off stops the internet (music, downloads)', opts: ON_OFF, cur: p.wifiOn !== false,
        set: async v => { if (!v && !(await askYes('Turn Wi-Fi off?', 'The internet stops: music, downloads, game updates and the phone remote.', 'Turn off', 'Keep on'))) return; p.wifiOn = v; pcDo({ do: 'radio', kind: 'WiFi', on: v }, v ? 'Wi-Fi on' : 'Wi-Fi off'); } },
      ...(p.wifiOn === false ? [] : [nets.length > 1
        ? { label: 'Network', hint: `${p.ssid ? `Signal ${p.signal}%` : 'Not connected'} · networks this PC already knows`, opts: nets.map(n => [n, n]), cur: p.ssid || nets[0],
            set: v => { if (v !== p.ssid) pcDo({ do: 'wifi', name: v }, `Joining ${v}…`); } }
        : { label: 'Network', value: p.ssid ? `${p.ssid} · ${p.signal}%` : 'Not connected', hint: 'Other networks: opens Windows (it asks for the password)', run: () => pcDo({ do: 'open', page: 'ms-settings:network-wifi' }) }]),
      { label: 'Bluetooth', opts: ON_OFF, cur: p.btOn !== false, hint: p.btOn === false ? 'Off: Bluetooth headphones and controllers stop' : 'Turning it off disconnects Bluetooth controllers and headphones',
        set: async v => { if (!v && !(await askYes('Turn Bluetooth off?', 'Bluetooth controllers, headphones and speakers disconnect.', 'Turn off', 'Keep on'))) return; p.btOn = v; pcDo({ do: 'radio', kind: 'Bluetooth', on: v }, v ? 'Bluetooth on' : 'Bluetooth off'); } },
      { label: 'Bluetooth devices', value: (p.bt || []).length ? `${p.bt.length} paired` : 'None', hint: (p.bt || []).join(' · ') || 'Pair a new one in Windows', run: () => pcDo({ do: 'open', page: 'ms-settings:bluetooth' }) },
      ...(audio.length ? [{ label: 'Sound comes out of', opts: audio.map(a => [a.id, short(a.name)]), cur: defOut, set: v => { audio.forEach(a => { a.on = a.id === v; }); pcDo({ do: 'audio', id: v }, 'Sound output changed'); } }] : []),
      ...(p.volume != null ? [{ label: 'Volume', opts: Array.from({ length: 11 }, (_, i) => [i * 10, i ? `${i * 10}%` : 'Mute']), cur: Math.round(p.volume / 10) * 10,
        set: v => { p.volume = v; pcDo({ do: 'volume', level: v }); } }] : []),
      { label: 'Screen', value: SCREENS.find(s => s[0] === pcScreen(p))[1], hint: 'TV, laptop or both',
        run: async () => {
          const v = await pickOne('Which screen?', SCREENS, pcScreen(p), 'The picture goes black for a few seconds while Windows switches. If nothing shows, press Windows key + P on a keyboard.');
          if (v && v !== pcScreen(p)) { S.pcScreen = v; pcDo({ do: 'display', mode: v }); }
        } },
      { label: 'Battery', value: b ? `${b.level}% · ${b.plugged ? 'plugged in' : b.minsLeft ? `${b.minsLeft} min left` : 'on battery'}` : 'No battery', hint: b && !b.plugged ? 'Plug in for full speed in games' : '' },
      { label: 'Power plan', value: p.plan || '—', hint: 'Game mode uses this PC\'s fastest setting, then puts yours back' },
      ...(p.drives || []).map(d => ({ label: `Free space on ${d.letter}:`, value: `${d.freeGB} GB of ${d.totalGB} GB`, hint: d.freeGB < 30 ? 'Getting full: games need room for updates' : '' })),
      { label: 'More Windows settings', run: () => pcDo({ do: 'open', page: 'ms-settings:system' }) }
    ];
  }

  // The optional game helper (lib/helper.js): set up or removed only after the owner says yes here,
  // and Windows asks for permission too
  function helperRow() {
    const h = (gm && gm.helper) || {}, on = !!h.installed;
    return { label: 'Pause Windows jobs while playing', value: h.busy || (on ? 'On' : 'Not set up'),
      hint: on ? 'Windows Update, search indexing, SysMain and OneDrive pause during games' : 'Optional · pauses Windows Update, search indexing, SysMain and OneDrive during games',
      run: async () => {
        if (!hubOk()) { toast('This can be set up in the Orbit app.', true); return; }
        const yes = on
          ? await askYes('Remove the game helper?', 'Windows Update, search indexing, SysMain and OneDrive will no longer pause during games. Windows will ask for permission.', 'Remove it', 'Keep it')
          : await askYes('Set up the game helper?', 'While a game runs, Windows Update, search indexing and SysMain pause, and Orbit pauses OneDrive. They all start again when you stop playing, even after a crash. Windows asks for permission once. You can remove it here at any time.', 'Set up', 'Not now');
        if (!yes) return;
        toast(on ? 'Removing… say Yes in the Windows box' : 'Setting up… say Yes in the Windows box');
        const r = await postJ('/api/game-mode/helper', on ? { remove: true } : {});
        gm = { ...gm, ...(await J('/api/game-mode')) };
        if (r && r.ok) toast(on ? 'Game helper removed' : 'Game helper is set up'); else toast((r && r.error) || "That didn't work.", true);
        if (S.on) draw();
      } };
  }


  // ---------- Drawing ----------
  const ICONS = { general: 'gear-six', pc: 'desktop', controls: 'keyboard', saver: 'moon', music: 'music-notes', games: 'game-controller', yourgames: 'squares-four', extras: 'wrench', gamestores: 'storefront', people: 'user', about: 'star' };
  const icon = id => `<span class="n-ic" style="--i:url(icons/${ICONS[id] || 'list'}.svg)"></span>`;
  const plain = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ');
  // The rows on the right: the chosen section's, or everything that matches what you typed
  function rowsNow(secs = sections()) {
    if (!S.find) return (secs[S.cat] || secs[0]).rows;
    const w = plain(S.find).split(' ').filter(Boolean);
    return secs.flatMap(c => c.rows.filter(r => { const t = plain(`${r.label} ${r.hint || ''} ${c.title}`); return w.every(x => t.includes(x)); }));
  }
  const isSwitch = r => r.opts && r.opts.length === 2 && r.opts[0][1] === 'On' && r.opts[1][1] === 'Off';
  const optText = r => { const o = r.opts.find(([v]) => v === r.cur); return o ? o[1] : String(r.cur); };
  function draw() {
    const main = el.querySelector('.st-main'), at = main && S.drawn === S.cat ? main.scrollTop : 0;   // the list stays where it was scrolled to
    const secs = sections(), sec = secs[S.cat] || secs[0], rows = rowsNow(secs);
    S.drawn = S.cat;
    if (S.want) { const i = rows.findIndex(r => r.label === S.want); if (i >= 0) { S.row = i; S.want = ''; } }   // the setting picked in the search (some lists take a moment to load)
    S.row = Math.max(0, Math.min(S.row, rows.length - 1));
    el.innerHTML = `<h1 class="st-title">Settings</h1>
      <div class="st-find ${S.find ? 'on' : ''}"><span class="n-ic" style="--i:url(icons/magnifying-glass.svg)"></span>${S.find ? `<b>${esc(S.find)}</b>` : 'Type to find a setting'}</div>
      <aside class="st-side">
        ${secs.map((c, i) => `<div class="st-cat ${i === S.cat && !S.find ? 'on' : ''} ${S.side && i === S.cat ? 'focus' : ''}" data-cat="${i}">${icon(c.id)}${esc(c.title)}</div>`).join('')}</aside>
      <main class="st-main">${rows.length ? '' : '<p class="st-note">No setting by that name. Try fewer letters.</p>'}
        ${rows.map((r, i) => `<div class="st-row ${!S.side && i === S.row ? 'focus' : ''} ${r.opts ? 'st-choice' : r.run ? 'st-action' : 'st-info'}" data-row="${i}">
          <div class="st-l"><b>${esc(r.label)}</b>${r.hint ? `<small>${esc(r.hint)}</small>` : ''}</div>
          <div class="st-v">${isSwitch(r) ? `<span class="st-sw ${r.cur ? 'on' : ''}"></span>` : r.opts ? `<span class="st-arr" data-d="-1">‹</span><span class="st-val">${esc(optText(r))}</span><span class="st-arr" data-d="1">›</span>`
            : r.run ? `${r.value ? `<span class="st-plain">${esc(r.value)}</span>` : ''}<span class="n-ic st-more" style="--i:url(icons/caret-right.svg)"></span>` : `<span class="st-plain">${esc(r.value || '')}</span>`}</div></div>`).join('')}
        ${hubOk() ? '' : '<div class="st-note">Open Orbit itself to change these.</div>'}</main>`;
    el.querySelector('.st-main').scrollTop = at;
    const f = el.querySelector('.st-row.focus'); if (f && !S.hover) f.scrollIntoView({ block: 'nearest' });
  }

  // ---------- Opening ----------
  async function open(section) {
    if (typeof mode !== 'undefined' && mode === 'menu') closeMenu();
    if (hubOk()) settings = { ...(settings || {}), ...(await window.hub.getSettings()) };
    const [id, row] = String(section || '').split('/');
    S.on = true; S.find = ''; el.hidden = false; document.body.classList.add('settings-on'); sfx.open();
    const i = sections().findIndex(c => c.id === id);
    if (i >= 0) { S.cat = i; S.side = false; S.row = 0; S.want = row || ''; } else { S.side = true; S.want = ''; }
    draw();
    S.music = await J('/api/music'); if (S.on) draw();
  }
  function close() { if (!S.on) return; S.on = false; el.hidden = true; document.body.classList.remove('settings-on'); sfx.close(); if (typeof renderHints === 'function') renderHints(); }
  window.openSettings = open; window.closeSettings = close;
  window.settingsRedraw = () => { if (S.on) draw(); };
  // Everything you can change, for Orbit's search
  const PC_ROWS = ['Wi-Fi', 'Network', 'Bluetooth', 'Bluetooth devices', 'Sound comes out of', 'Volume', 'Screen', 'More Windows settings'];   // this PC's own list takes a few seconds to read
  window.settingsList = () => sectionList().flatMap(c => c.id === 'pc' ? PC_ROWS.map(label => ({ label, section: c.title, cat: 'pc', row: label }))
    : c.rows.filter(r => r.opts || r.run).map(r => ({ label: r.label, hint: r.hint, section: c.title, cat: c.id, row: r.label })));
  // Typing in Settings finds a setting
  window.settingsKey = e => {
    if (!S.on || overlayUp()) return false;
    if (e.key === 'Backspace' && S.find) S.find = e.ctrlKey ? '' : S.find.slice(0, -1);
    else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key !== ' ' || S.find)) { if (S.find.length < 30) S.find += e.key; }
    else if (e.key === ' ') { if (!e.repeat) settingsAct('ok'); return true; }
    else return false;
    S.side = !S.find; S.row = 0; draw(); return true;
  };

  async function change(d) {
    const r = rowsNow()[S.row]; if (!r || !r.opts || S.busy) return;
    const i = r.opts.findIndex(([v]) => v === r.cur), next = r.opts[(i + d + r.opts.length) % r.opts.length][0];
    S.busy = true; sfx.move();
    try { await r.set(next); } finally { S.busy = false; }
    if (S.on) draw();
  }
  function choose() {
    const r = rowsNow()[S.row]; if (!r) return;
    if (r.opts) return change(1);
    if (r.run) { sfx.open(); Promise.resolve(r.run()).then(() => S.on && draw()); }
  }

  // Controller (called from act() before the music room and Orbit's own screens)
  const overlayUp = () => (typeof pinState !== 'undefined' && pinState) || (typeof ov !== 'undefined' && ov.kind) || (typeof wz !== 'undefined' && wz && wz.on) || (typeof setupOn !== 'undefined' && setupOn);
  window.settingsAct = function (a) {
    if (!S.on) return false;
    if (overlayUp()) { orbitAct(a); if (!overlayUp() && S.on) draw(); return true; }   // the PIN pad or a picker opened from here
    if (a === 'menu') { close(); return false; }
    const n = rowsNow().length || 1, cats = sections().length;
    if (S.find && a === 'back') { S.find = ''; S.side = true; S.row = 0; sfx.close(); draw(); return true; }
    if (S.find && (a === 'left' || a === 'right') && !(rowsNow()[S.row] || {}).opts) return true;
    if (S.find && /^tab/.test(a)) { S.find = ''; S.row = 0; }
    if (S.side) {
      if (a === 'up' || a === 'down') { S.cat = (S.cat + (a === 'up' ? cats - 1 : 1)) % cats; S.row = 0; sfx.move(); }
      else if (a === 'right' || a === 'ok') { S.side = false; S.row = 0; sfx.move(); }
      else if (a === 'back') return close(), true;
      else if (a === 'tabPrev' || a === 'tabNext') { S.cat = (S.cat + (a === 'tabPrev' ? cats - 1 : 1)) % cats; sfx.tab(); }
    } else {
      const r = rowsNow()[S.row];
      if (a === 'up' || a === 'down') { S.row = (S.row + (a === 'up' ? n - 1 : 1)) % n; sfx.move(); }
      else if ((a === 'left' || a === 'right') && r && r.opts) return change(a === 'left' ? -1 : 1), true;
      else if (a === 'left' || a === 'back') { S.side = true; sfx.move(); }
      else if (a === 'ok') return choose(), true;
      else if (a === 'tabPrev' || a === 'tabNext') { S.cat = (S.cat + (a === 'tabPrev' ? cats - 1 : 1)) % cats; S.row = 0; sfx.tab(); }
    }
    draw(); return true;
  };

  // Mouse
  el.addEventListener('click', e => {
    const c = e.target.closest('.st-cat');
    if (c) { S.find = ''; S.cat = +c.dataset.cat; S.side = false; S.row = 0; sfx.move(); return draw(); }
    const r = e.target.closest('.st-row'); if (!r) return;
    S.side = false; S.row = +r.dataset.row;
    const arr = e.target.closest('.st-arr');
    if (arr) return change(+arr.dataset.d);
    choose(); draw();
  });
  el.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); act('back'); });
  // Pointing gives the focus: a section shows its settings, a setting gets the outline (real mouse movement only)
  let mx = -1, my = -1;
  el.addEventListener('mousemove', e => {
    if (e.screenX === mx && e.screenY === my) return; mx = e.screenX; my = e.screenY;
    if (overlayUp()) return;
    const c = e.target.closest('.st-cat'), r = e.target.closest('.st-row');
    S.hover = true;
    if (c && !S.find && (+c.dataset.cat !== S.cat || !S.side)) { S.cat = +c.dataset.cat; S.side = true; S.row = 0; draw(); }
    else if (r && (S.side || +r.dataset.row !== S.row)) { S.side = false; S.row = +r.dataset.row; draw(); }
    S.hover = false;
  });
  // Back on screen after a profile or setup screen closes: show what changed
  setInterval(() => { if (S.on && !overlayUp() && hubOk()) window.hub.getSettings().then(s => { const was = JSON.stringify(settings); settings = { ...settings, ...s }; if (S.on && JSON.stringify(settings) !== was) draw(); }); }, 4000);

  // The menu gets one "Settings" entry; the separate setting switches now live here
  const _build = buildMenu;
  buildMenu = function () {
    const m = _build();
    const i = m.findIndex(x => x.label === 'Quick settings');
    m.splice(i >= 0 ? i : 1, 0, { label: 'Settings', hint: 'Startup, theme, screensaver, music, games, profiles, play limit', run: () => open() });
    return m;
  };
})();
