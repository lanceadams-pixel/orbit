'use strict';
// Settings › Game stores: install, update, play and uninstall Epic, GOG and Amazon Prime games without their launchers
// (lib/gamestores.js, with Legendary / gogdl / Nile set up in Settings › Game extras). Loaded after extras2.js.
(() => {
  const S = { stores: null, at: 0 };
  const getJ = u => fetch(u, { cache: 'no-store' }).then(r => r.json()).catch(() => ({ ok: false, error: 'Orbit did not answer.' }));
  const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json()).catch(() => ({ ok: false, error: 'Orbit did not answer.' }));
  const FOLDER = { epic: 'Epic', gog: 'GOG', amazon: 'Amazon' };
  const gameId = (s, id) => `${s}cli-${id}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  async function loadStatus() { S.at = Date.now(); const r = await getJ('/api/gs/status'); if (r && r.stores) { S.stores = r.stores; window.settingsRedraw && settingsRedraw(); } }

  const value = st => !st.hasTool ? `Set up ${st.toolName} first` : !st.signedIn ? 'Sign in' : `${st.installed} installed${st.busy ? ' · downloading' : ''}`;
  async function openStore(st) {
    if (!st.hasTool) return toast(`First set up ${st.toolName} in Settings › Game extras.`);
    if (!st.signedIn) return signIn(st);
    const what = await pickOne(st.name, [['games', 'Your games', 'Install, update and play'], ['refresh', 'Refresh the list', 'After buying or claiming a game'], ['logout', 'Sign out', 'Installed games stay']]);
    if (what === 'games') games(st);
    else if (what === 'refresh') games(st, true);
    else if (what === 'logout' && await askYes(`Sign out of ${st.name}?`, 'Installed games stay on the PC.', 'Sign out', 'Cancel')) { await post('/api/gs/logout', { store: st.id }); toast('Signed out'); loadStatus(); }
  }
  async function signIn(st) {
    if (!(await askYes(`Sign in to ${st.name}?`, `A small window opens with ${st.name}'s own sign-in page. Type your login there: Orbit never sees your password.`, 'Sign in', 'Not now'))) return;
    toast('Sign in in the window that opened');
    const r = await post('/api/gs/login', { store: st.id });
    if (r.ok) toast(`Signed in to ${st.name}`); else toast(r.error || 'Sign-in failed.', true);
    loadStatus();
  }
  const line = g => g.job ? (g.job.error ? 'Stopped: ' + g.job.error : `${g.job.step} ${Math.round(g.job.pct || 0)}%${g.job.eta ? ' · ' + g.job.eta + ' left' : ''}`) : g.installed ? 'Installed' : 'Not installed';
  async function games(st, force, keep) {
    toast('Loading your games…');
    const r = await getJ(`/api/gs/library?store=${st.id}${force ? '&force=1' : ''}`);
    if (!r.ok) return toast(r.error || "Couldn't load your games.", true);
    if (!r.games.length) return toast(`No games found on your ${st.name} account.`);
    const id = await pickOne(`${st.name} · ${r.games.length} games`, r.games.map(g => [g.id, g.title, line(g)]), keep, 'Installed games are also in All games');
    const g = id != null && r.games.find(x => x.id === id);
    if (g) gameMenu(st, g);
  }
  async function gameMenu(st, g) {
    const back = () => games(st, false, g.id);
    if (g.job && !g.job.error) {
      const a = await pickOne(g.title, [['cancel', 'Stop the download', line(g)], ['back', 'Back']]);
      if (a === 'cancel') { await post('/api/gs/cancel', { store: st.id, id: g.id }); toast('Stopped'); }
      return a === 'back' ? back() : null;
    }
    if (g.installed) {
      const a = await pickOne(g.title, [['play', 'Play'], ['update', 'Check for an update', 'Downloads it if there is one'], ['remove', 'Uninstall'], ['back', 'Back']]);
      if (a === 'play') {
        const x = lib.games.find(z => z.id === gameId(st.id, g.id));
        if (!x) return toast('Orbit is still adding it to All games. Try again in a moment.');
        if (window.closeSettings) closeSettings(); return play(x);
      }
      if (a === 'update') { const r = await post('/api/gs/update', { store: st.id, id: g.id, title: g.title }); r.ok ? (toast('Checking for an update…'), watch(st, g)) : toast(r.error, true); }
      if (a === 'remove' && await askYes(`Uninstall ${g.title}?`, st.id === 'gog' ? 'Its folder goes to the Recycle Bin.' : 'The game files are removed. Cloud saves stay with the store.', 'Uninstall', 'Keep it')) {
        toast('Uninstalling…'); const r = await post('/api/gs/uninstall', { store: st.id, id: g.id });
        r.ok ? (toast(`${g.title} is uninstalled`), setTimeout(() => window.load && load(), 6000)) : toast(r.error, true); loadStatus();
      }
      return a === 'back' ? back() : null;
    }
    toast('Checking the size…');
    const z = await getJ(`/api/gs/size?store=${st.id}&id=${encodeURIComponent(g.id)}`);
    const a = await pickOne(g.title, [['install', 'Install', z.size ? z.size + ' on the disk' : 'Size not known yet'], ['back', 'Back']]);
    if (a === 'install' && await askYes(`Install ${g.title}?`, `${z.size ? z.size + ' · ' : ''}it goes in ${z.folder || 'your Games folder'}. You can keep using Orbit while it downloads.`, 'Install', 'Not now')) {
      const r = await post('/api/gs/install', { store: st.id, id: g.id, title: g.title });
      r.ok ? (toast(`Downloading ${g.title}…`), watch(st, g)) : toast(r.error, true);
      loadStatus();
    } else if (a === 'back') back();
  }
  // Tells you when a download finishes or stops
  function watch(st, g) {
    const t = setInterval(async () => {
      const r = await getJ(`/api/gs/library?store=${st.id}`); if (!r.ok) return;
      const x = r.games.find(y => y.id === g.id); if (!x) return;
      if (x.job && x.job.error) { clearInterval(t); toast(`${g.title}: ${x.job.error}`, true); loadStatus(); }
      else if (!x.job && x.installed) { clearInterval(t); toast(`${g.title} is ready to play · it's in All games`); loadStatus(); setTimeout(() => window.load && load(), 8000); }
    }, 4000);
    setTimeout(() => clearInterval(t), 12 * 3600000);
  }

  const prev = window.orbitExtraSections;
  window.orbitExtraSections = () => {
    if (Date.now() - S.at > 15000) loadStatus();
    const rows = (S.stores || []).map(st => ({ label: st.name, value: value(st), hint: `Without the ${st.name} launcher · uses ${st.toolName}`, run: () => openStore(st) }));
    return [...(prev ? prev() : []), { id: 'gamestores', title: 'Game stores', icon: '🛒', rows: rows.length ? rows : [{ label: 'Loading…', value: '' }] }];
  };
})();
