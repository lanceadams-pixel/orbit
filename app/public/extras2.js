'use strict';
// Loaded last. Settings › "Your games" and "Game extras" (keys, tools, backup, switches), the "Free this week" row
// on Home (Epic), game deals (CheapShark), live FPS / temperatures in the PS-button menu, and the controls picture.
(() => {
  const X = { flags: null, keys: null, tools: null, hidden: null, at: 0, free: [], live: null };
  const getJ = u => fetch(u, { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json()).catch(() => ({ ok: false, error: 'Orbit did not answer.' }));
  const redraw = () => window.settingsRedraw && settingsRedraw();
  async function loadAll() {
    X.at = Date.now();
    const [f, k, t, h] = await Promise.all([getJ('/api/settings/flags'), getJ('/api/settings/keys'), getJ('/api/tools'), getJ('/api/game/hidden')]);
    X.flags = f; X.keys = k; X.tools = t && t.tools; X.hidden = h; redraw();
  }
  const browse = url => { const b = lib.games.find(z => z.id === 'media-brave'); if (!b) return toast('The browser app is not set up in Orbit.', true); if (window.closeSettings) closeSettings(); play(b, url); };

  // ---------- Typing (keys) ----------
  const tx = document.createElement('div'); tx.id = 'x2text'; tx.hidden = true; document.body.appendChild(tx);
  let txDone = null;
  window.askText = (title, value, note, secret) => new Promise(res => {
    if (txDone) txDone(null);
    txDone = res; tx.hidden = false; document.body.classList.add('x2text-on'); sfx.open();
    tx.innerHTML = `<div class="go-box"><div class="go-main"><h2>${esc(title)}</h2><input id="x2-input" type="${secret ? 'password' : 'text'}" maxlength="120" value="${esc(value || '')}" spellcheck="false" autocomplete="off">
      <p class="go-note">${esc(note || '')}</p><div class="gq-hints"><span><span class="g txt">Enter</span>Save</span><span><span class="g circle"></span>Cancel</span></div></div></div>`;
    const i = tx.querySelector('input');
    i.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endText(e.key === 'Enter' ? i.value : null); } });
    setTimeout(() => i.focus(), 30);
  });
  function endText(v) { if (!txDone) return; const r = txDone; txDone = null; tx.hidden = true; tx.innerHTML = ''; document.body.classList.remove('x2text-on'); sfx.close(); r(v); }
  tx.addEventListener('click', e => { if (e.target === tx) endText(null); });

  // ---------- A picture shown full screen (controls) ----------
  const pv = document.createElement('div'); pv.id = 'x2pic'; pv.hidden = true; document.body.appendChild(pv);
  const showPic = (src, cap) => { pv.innerHTML = `<img src="${esc(src)}" alt=""><p>${esc(cap || '')} · <span class="g circle"></span> Close</p>`; pv.hidden = false; sfx.open(); };
  const hidePic = () => { if (pv.hidden) return false; pv.hidden = true; pv.innerHTML = ''; sfx.close(); if (nowPlaying && window.openGuide) openGuide('game'); return true; };
  pv.addEventListener('click', hidePic);

  // ---------- Settings sections ----------
  const keyRow = (name, label, hint, link, secret) => ({ label, value: X.keys ? (X.keys[name] ? (typeof X.keys[name] === 'string' ? X.keys[name] : 'Added') : 'Not added') : '…', hint,
    run: async () => {
      const v = await askText(label, typeof (X.keys || {})[name] === 'string' ? X.keys[name] : '', `${hint} Get it free at ${link}. Leave it empty to remove it.`, secret);
      if (v == null) return;
      await post('/api/settings/key', { name, value: v }); toast(v ? 'Saved' : 'Removed'); loadAll();
    } });
  const flag = (name, label, hint) => ({ label, hint, opts: [[true, 'On'], [false, 'Off']], cur: X.flags ? X.flags[name] !== false : true,
    set: async v => { X.flags = { ...(X.flags || {}), [name]: v }; await post('/api/settings/flag', { name, value: v }); if (name === 'freeGamesRow') { loadFree(); if (window.nxFree) nxFree(); } } });

  async function setupTool(t) {
    if (t.installed) return toast(`${t.name} is already set up.`);
    const i = await getJ('/api/tools/info?name=' + t.id);
    if (!i || !i.ok) return toast((i && i.error) || "Couldn't reach GitHub.", true);
    const yes = await askYes(`Download ${t.name}?`, `${i.file} · ${i.sizeText} · from ${i.source} (${t.licence} licence). ${t.what}. It goes in its own new folder in Orbit's tools.${t.installer ? ' Its installer then opens: Windows will ask you to allow it.' : ''}`, 'Download', 'Not now');
    if (!yes) return;
    const r = await post('/api/tools/setup', { name: t.id, url: i.url });
    if (!r.ok) return toast(r.error || 'Could not start the download.', true);
    toast(`Downloading ${t.name}…`);
    const w = setInterval(async () => {
      const l = await getJ('/api/tools'); const x = l && l.tools.find(z => z.id === t.id); if (!x) return;
      X.tools = l.tools; redraw();
      if (x.busy && x.busy.error) { clearInterval(w); toast(`${t.name}: ${x.busy.error}`, true); }
      else if (!x.busy) { clearInterval(w); toast(`${t.name} is ready`); }
    }, 1500);
    setTimeout(() => clearInterval(w), 20 * 60000);
  }
  const toolValue = t => t.busy ? (t.busy.error ? 'Failed' : t.busy.total ? `${t.busy.step} ${Math.round(t.busy.got / t.busy.total * 100)}%` : t.busy.step) : t.installed ? `Ready${t.version ? ' · ' + t.version : ''}` : 'Set up';

  window.orbitExtraSections = () => {
    if (Date.now() - X.at > 20000) loadAll();
    const h = X.hidden || { hidden: [], added: [] };
    return [
      { id: 'yourgames', title: 'Your games', icon: '🗂', rows: [
        { label: 'Add a game', hint: "Pick a game's .exe or shortcut", run: () => { if (window.closeSettings) closeSettings(); addGame(); } },
        { label: 'Hidden games', value: h.hidden.length ? `${h.hidden.length} hidden` : 'None', hint: 'Games and apps you hid · bring them back here', run: async () => {
          if (!h.hidden.length) return toast('Nothing is hidden.');
          const id = await pickOne('Bring back which one?', h.hidden.map(x => [x.id, x.title, x.source])); if (!id) return;
          await post('/api/game/unhide', { id }); toast('It is back in Orbit'); load(); loadAll();
        } },
        { label: 'Games you added', value: `${h.added.length}`, hint: h.added.map(a => a.title).join(' · ') || 'None yet', run: async () => {
          if (!h.added.length) return toast('You have not added any games yet.');
          const id = await pickOne('Options for which game?', h.added.map(a => [a.id, a.title, a.exe])); if (!id) return;
          const g = lib.games.find(z => z.id === id); if (!g) return toast('That game is missing: was it moved?', true);
          if (window.closeSettings) closeSettings(); openGameOpts(g);
        } },
        { label: 'Options for a game', hint: 'Or right-click a game, or press Options on it', run: async () => {
          const games = lib.games.filter(z => z.platform !== 'media').sort((a, b) => a.title.localeCompare(b.title));
          const id = await pickOne('Which game?', games.map(z => [z.id, z.title, z.source || ''])); if (!id) return;
          if (window.closeSettings) closeSettings(); openGameOpts(lib.games.find(z => z.id === id));
        } },
        flag('moreStores', 'Find Xbox, EA, Battle.net, Amazon and itch games', 'Looks at what is installed on this PC'),
        { label: 'Scan again now', run: async () => { await post('/api/rescan'); toast('Looking for games…'); setTimeout(() => load(), 8000); } }
      ] },
      { id: 'extras', title: 'Game extras', icon: '✦', rows: [
        flag('freeGamesRow', 'Free this week on Home', "Epic Games Store's free games"),
        { label: 'Game deals', hint: 'Best deals right now (CheapShark) · opens in the browser', run: openDeals },
        flag('discordStatus', 'Discord "Playing" status', X.keys && X.keys.discordAppId ? 'Shows the game you play on your Discord profile' : 'Needs a Discord app id below'),
        keyRow('steamGridKey', 'SteamGridDB key', 'For many more covers.', 'steamgriddb.com › Preferences › API', true),
        keyRow('steamApiKey', 'Steam Web API key', 'For Steam achievements.', 'steamcommunity.com/dev/apikey', true),
        keyRow('raUser', 'RetroAchievements name', 'Your RetroAchievements user name.', 'retroachievements.org'),
        keyRow('raKey', 'RetroAchievements Web API key', 'For emulator achievements.', 'retroachievements.org › Settings', true),
        keyRow('discordAppId', 'Discord app id', 'Name the app "Orbit" so friends see "Playing Orbit".', 'discord.com/developers/applications'),
        ...((X.tools || []).map(t => ({ label: t.name, value: toolValue(t), hint: t.what, run: () => setupTool(t) }))),
        ...((X.tools || []).some(t => t.id === 'presentmon' && t.installed) ? [{ label: 'Allow frame-rate reading', hint: 'Adds you to Windows "Performance Log Users" (one Windows prompt) · then sign out and in', run: async () => {
          if (!(await askYes('Allow PresentMon to read frame rates?', 'Windows will ask you to allow a change: your account joins the "Performance Log Users" group. Sign out and in afterwards.', 'Continue', 'Not now'))) return;
          await post('/api/perf/allow-fps'); toast('Answer the Windows prompt');
        } }] : []),
        { label: 'Stream games to a phone or TV', hint: 'Sunshine (above) on this PC + the free Moonlight app on the other device', value: '' },
        { label: 'Special K', hint: 'Advanced HDR and frame pacing for many games · opens its website', run: () => browse('https://www.special-k.info/') },
        { label: 'Back up Orbit settings', hint: 'Settings, play times, favourites, your covers · saved in Orbit\'s backups folder', run: async () => {
          const r = await post('/api/backup'); r.ok ? toast(`Backed up (${r.name})`) : toast(r.error || 'Backup failed.', true);
        } },
        { label: 'Restore Orbit settings', hint: 'Your current settings are backed up first', run: async () => {
          const b = await getJ('/api/backup'); const list = (b && b.backups) || [];
          if (!list.length) return toast('No backups yet.');
          const name = await pickOne('Restore which backup?', list.map(x => [x.name, x.when]));
          if (!name || !(await askYes('Restore this backup?', 'Orbit\'s settings go back to how they were then. Orbit restarts afterwards.', 'Restore', 'Cancel'))) return;
          const r = await post('/api/backup/restore', { name });
          if (!r.ok) return toast(r.error || 'Restore failed.', true);
          toast('Restored · restarting'); setTimeout(() => location.reload(), 1200);
        } }
      ] }
    ];
  };

  async function openDeals() {
    toast('Looking for deals…');
    const r = await getJ('/api/deals'); const d = (r && r.deals) || [];
    if (!d.length) return toast("Couldn't load deals.", true);
    const i = await pickOne('Game deals right now', d.map((x, k) => [k, `${x.title} · ${x.price}`, `${x.off} off (was ${x.was})${x.rating ? ` · ${x.rating}% on Steam` : ''}`]), -1, 'From CheapShark · opens the shop in the browser');
    if (i != null && d[i]) browse(d[i].url);
  }

  // ---------- Home: Free this week (Epic) ----------
  async function loadFree() {
    const f = X.flags || await getJ('/api/settings/flags');
    if (f && f.freeGamesRow === false) X.free = [];
    else { const r = await getJ('/api/free-games'); X.free = (r && r.games) || []; }
    if (isHome() && mode === 'shelf' && !ov.kind) renderHome();
  }
  const when = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const _rows = orbitRows;
  orbitRows = function (rows) {
    rows = _rows(rows);
    if (X.free.length) rows.push({ key: 'epicfree', label: 'Free this week · Epic Games Store', items: X.free.map(f => ({ type: 'epicfree', f })) });
    return rows;
  };
  const _card = orbitCard;
  orbitCard = function (it) {
    if (it.type !== 'epicfree') return _card(it);
    return `<div class="hcard video x2free ${it.f.now ? 'now' : 'soon'}"><div class="hc-art" style="background-image:url('${esc(it.f.img)}')"></div><span class="hc-app">${it.f.now ? 'FREE NOW' : 'From ' + when(it.f.start)}</span><div class="hc-cap"><b>${esc(it.f.title)}</b><span>${it.f.now ? 'Until ' + when(it.f.end) : 'Coming soon'}</span></div></div>`;
  };
  const _hero = orbitHero;
  orbitHero = function (it, kicker, title, meta, cta) {
    if (it.type !== 'epicfree') return _hero(it, kicker, title, meta, cta);
    setBackground(it.f.img); kicker.textContent = 'Free on the Epic Games Store'; title.textContent = it.f.title;
    meta.innerHTML = `<span>${it.f.now ? `Free until ${when(it.f.end)}` : `Free from ${when(it.f.start)} to ${when(it.f.end)}`}</span>`;
    cta.innerHTML = `<span class="cta"><span class="g cross"></span>${it.f.now ? 'Get it in the browser' : 'See it in the browser'}</span>`; return true;
  };
  const _open = orbitOpen;
  orbitOpen = function (it) { if (it.type !== 'epicfree') return _open(it); browse(it.f.url); return true; };
  setTimeout(loadFree, 4000); setInterval(loadFree, 3 * 3600e3);

  // ---------- While a game runs: FPS and temperatures in the PS-button menu, and the controls picture ----------
  async function poll() {
    if (!nowPlaying || nowPlaying.kind === 'media' || (X.flags && X.flags.perfOverlay === false)) { X.live = null; return; }
    X.live = await getJ('/api/perf/live');
  }
  setInterval(poll, 2000);
  window.orbitPerfLine = () => {
    const l = X.live; if (!l) return '';
    const p = [];
    if (l.fps) p.push(`${l.fps} FPS${l.fpsLow ? ` (low ${l.fpsLow})` : ''}`);
    if (l.gpuTemp != null) p.push(`GPU ${l.gpuTemp}°C${l.gpuUse != null ? ` · ${l.gpuUse}%` : ''}`);
    if (l.cpuTemp != null) p.push(`CPU ${l.cpuTemp}°C${l.cpuUse != null ? ` · ${l.cpuUse}%` : ''}`);
    return p.join('  ·  ');
  };
  const controlsOf = {};
  window.orbitGuideItems = (np, closeG) => {
    const id = np.id; if (!(id in controlsOf)) { controlsOf[id] = null; getJ('/api/game/controls?id=' + encodeURIComponent(id)).then(r => { controlsOf[id] = r && r.pic; }); }
    return controlsOf[id] ? [{ id: 'controls', label: 'Controls', hint: 'The controls picture you picked', run: () => { closeG(); showPic(controlsOf[id], np.title); } }] : [];
  };

  // ---------- Buttons ----------
  const _orbitAct = window.orbitAct;
  window.orbitAct = function (a) {
    if (txDone) { if (a === 'back') endText(null); else if (a === 'ok') endText(tx.querySelector('input').value); return true; }
    if (!pv.hidden) { if (a === 'back' || a === 'ok' || a === 'menu') hidePic(); return true; }
    return _orbitAct ? _orbitAct(a) : false;
  };
})();
