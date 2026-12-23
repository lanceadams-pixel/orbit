// Epic, GOG and Amazon Prime games without their launchers, the way the open-source Heroic launcher does it:
// with its command-line tools Legendary (Epic), gogdl (GOG) and Nile (Amazon), set up in Settings › Game extras.
// You sign in yourself, on the store's own page in a small window; Orbit never sees your password.
// Games go in D:\Games\<store>. Installed games show up in All games (lib/scan.js reads data\stores\installed.json).
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const STORES = {
  epic: { name: 'Epic Games', tool: 'legendary', folder: 'Epic' },
  gog: { name: 'GOG', tool: 'gogdl', folder: 'GOG' },
  amazon: { name: 'Amazon Prime Gaming', tool: 'nile', folder: 'Amazon' }
};
const EPIC_LOGIN = 'https://www.epicgames.com/id/login?redirectUrl=' + encodeURIComponent('https://www.epicgames.com/id/api/redirect?clientId=34a02cf8f4414e29b15921876da36f9a&responseType=code');
const GOG_CLIENT = '46899977096215655';
const GOG_LOGIN = `https://auth.gog.com/auth?client_id=${GOG_CLIENT}&redirect_uri=${encodeURIComponent('https://embed.gog.com/on_login_success?origin=client')}&response_type=code&layout=galaxy`;

const { writeJson, readJson } = require('./safe');
module.exports = function gamestores({ HOME, DATA, tools, log, openLogin, rescan }) {
  const DIR = path.join(DATA, 'stores');
  fs.mkdirSync(DIR, { recursive: true });
  const GOG_AUTH = path.join(DIR, 'gog-auth.json');
  const INST = path.join(DIR, 'installed.json');
  const GAMES_DIR = s => path.join(path.parse(HOME).root, 'Games', STORES[s].folder);   // D:\Games\<store>
  const readJ = readJson;
  const installed = () => readJ(INST, {});
  const saveInstalled = o => writeJson(INST, o, 2);
  const jobs = {};          // key store:id → { pct, eta, step, error, child }
  const libCache = {};      // store → { at, games }
  const fail = m => { const e = new Error(m); e.user = true; throw e; };
  const exe = s => tools.exeOf(STORES[s].tool);
  const home = process.env.USERPROFILE || '';

  // Run a tool and collect what it prints
  function run(s, args, timeout = 120000) {
    const x = exe(s); if (!x) fail(`Set up ${tools.TOOLS[STORES[s].tool].name} first (Settings › Game extras).`);
    const a = s === 'gog' ? ['--auth-config-path', GOG_AUTH, ...args] : args;
    return new Promise((res, rej) => execFile(x, a, { windowsHide: true, timeout, maxBuffer: 64 * 1048576 }, (e, out, err) => {
      if (e && !String(out).trim()) return rej(new Error(String(err || e.message).trim().split('\n').pop() || e.message));
      res({ out: String(out), err: String(err) });
    }));
  }
  const jsonIn = t => { const i = Math.min(...['[', '{'].map(c => t.indexOf(c)).filter(n => n >= 0)); if (!isFinite(i)) return null; try { return JSON.parse(t.slice(i)); } catch { return null; } };
  // the first number found under any of these keys, anywhere in an object (tool output formats vary between versions)
  function deep(o, keys, d = 0) {
    if (!o || typeof o !== 'object' || d > 6) return null;
    for (const k of keys) if (typeof o[k] === 'number' && o[k] > 0) return o[k];
    for (const v of Object.values(o)) { const r = deep(v, keys, d + 1); if (r) return r; }
    return null;
  }
  const gb = n => n ? (n / 1073741824 >= 1 ? (n / 1073741824).toFixed(1) + ' GB' : Math.round(n / 1048576) + ' MB') : '';

  // ---------------------------------------------------------------- signed in?
  function signedIn(s) {
    if (s === 'epic') return fs.existsSync(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'legendary', 'user.json'));
    if (s === 'gog') return !!(readJ(GOG_AUTH, {})[GOG_CLIENT] || {}).refresh_token;
    if (s === 'amazon') { const u = readJ(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'nile', 'user.json'), null); return !!(u && (u.tokens || u.extensions)); }
    return false;
  }
  function status() {
    const inst = installed();
    return Object.entries(STORES).map(([id, s]) => ({ id, name: s.name, tool: s.tool, toolName: tools.TOOLS[s.tool].name, hasTool: !!exe(id), signedIn: !!exe(id) && signedIn(id),
      installed: Object.values(inst).filter(g => g.store === id).length, busy: Object.entries(jobs).filter(([k, j]) => k.startsWith(id + ':') && !j.error && !j.done).length }));
  }

  // ---------------------------------------------------------------- sign in / out (you type your login on the store's own page)
  async function login(s) {
    if (!exe(s)) fail(`Set up ${tools.TOOLS[STORES[s].tool].name} first (Settings › Game extras).`);
    if (!openLogin) fail('Signing in works in the Orbit app itself.');
    if (s === 'epic') {
      const r = await openLogin(EPIC_LOGIN, /epicgames\.com\/id\/api\/redirect/i, STORES[s].name);
      const code = r && (jsonIn(r.text || '') || {}).authorizationCode;
      if (!code) fail('Sign-in was not finished.');
      await run(s, ['auth', '--code', code]);
    } else if (s === 'gog') {
      const r = await openLogin(GOG_LOGIN, /embed\.gog\.com\/on_login_success.*[?&]code=/i, STORES[s].name);
      const code = r && new URL(r.url).searchParams.get('code');
      if (!code) fail('Sign-in was not finished.');
      await run(s, ['auth', '--code', code]);
    } else {
      const start = jsonIn((await run(s, ['auth', '--login', '--non-interactive'])).out) || {};
      const url = start.url || start.login_url;
      if (!url) fail("Nile didn't give a sign-in page.");
      const r = await openLogin(url, /openid\.oa2\.authorization_code=/i, STORES[s].name);
      const code = r && new URL(r.url).searchParams.get('openid.oa2.authorization_code');
      if (!code) fail('Sign-in was not finished.');
      await run(s, ['register', '--code', code, '--client-id', start.client_id, '--code-verifier', start.code_verifier, '--serial', start.serial]);
    }
    delete libCache[s];
    if (!signedIn(s)) fail(`${STORES[s].name} didn't accept the sign-in. Try again.`);
    log('store signed in', s);
    return { ok: true };
  }
  async function logout(s) {
    if (s === 'epic') await run(s, ['auth', '--delete']).catch(() => {});
    else if (s === 'gog') fs.rmSync(GOG_AUTH, { force: true });
    else await run(s, ['auth', '--logout']).catch(() => {});
    delete libCache[s];
    return { ok: true };
  }

  // ---------------------------------------------------------------- the games you own
  async function gogToken() {
    const j = jsonIn((await run('gog', ['auth'])).out) || {};
    if (!j.access_token) fail('GOG sign-in has run out. Sign in again.');
    return j;
  }
  async function library(s, force) {
    if (!signedIn(s)) fail(`Sign in to ${STORES[s].name} first.`);
    const c = libCache[s];
    if (c && !force && Date.now() - c.at < 10 * 60000) return c.games;
    let games = [];
    if (s === 'epic') {
      const l = jsonIn((await run(s, ['list', '--json'], 300000)).out) || [];
      games = l.map(g => ({ id: g.app_name, title: g.app_title || g.title || g.app_name, image: ((((g.metadata || {}).keyImages) || []).find(k => /Tall|DieselGameBox/.test(k.type)) || {}).url || '' }));
    } else if (s === 'gog') {
      const t = await gogToken(), auth = { headers: { Authorization: 'Bearer ' + t.access_token }, signal: AbortSignal.timeout(30000) };
      const owned = ((await (await fetch('https://embed.gog.com/user/data/games', auth)).json()).owned || []);
      for (let i = 0; i < owned.length; i += 50) {
        const r = await fetch('https://api.gog.com/products?ids=' + owned.slice(i, i + 50).join(','), { signal: AbortSignal.timeout(30000) });
        const arr = r.ok ? await r.json() : [];
        for (const p of arr) if (!p.game_type || p.game_type === 'game') games.push({ id: String(p.id), title: p.title, image: p.images && p.images.logo2x ? 'https:' + p.images.logo2x : '' });
      }
    } else {
      await run(s, ['library', 'sync'], 300000);
      const l = jsonIn((await run(s, ['library', 'list', '--json'])).out) || [];
      games = l.map(g => ({ id: g.id, title: (g.product && g.product.title) || g.title || g.id, image: ((g.product && g.product.productDetail && g.product.productDetail.details) || {}).logoUrl || '' }));
    }
    games = games.filter(g => g.id && g.title).sort((a, b) => a.title.localeCompare(b.title));
    libCache[s] = { at: Date.now(), games };
    return games;
  }
  async function libraryView(s, force) {
    const inst = installed();
    return (await library(s, force)).map(g => {
      const k = s + ':' + g.id, j = jobs[k];
      return { ...g, installed: !!inst[k], job: j && !j.done ? { pct: j.pct, eta: j.eta, step: j.step, error: j.error || null } : null };
    });
  }
  async function size(s, id) {
    try {
      if (s === 'epic') return gb(deep(jsonIn((await run(s, ['info', id, '--json'])).out), ['disk_size', 'install_size']));
      if (s === 'gog') return gb(deep(jsonIn((await run(s, ['info', id, '--platform', 'windows'])).out), ['disk_size', 'size']));
      return gb(deep(jsonIn((await run(s, ['install', id, '--info', '--json'])).out), ['disk_size', 'download_size']));
    } catch { return ''; }
  }

  // ---------------------------------------------------------------- install / update / uninstall
  function start(s, id, title, update) {
    const k = s + ':' + id;
    if (jobs[k] && !jobs[k].done && !jobs[k].error) fail('Already downloading.');
    if (!exe(s)) fail(`Set up ${tools.TOOLS[STORES[s].tool].name} first (Settings › Game extras).`);
    const base = GAMES_DIR(s); fs.mkdirSync(base, { recursive: true });
    const inst = installed()[k];
    let args;
    if (s === 'epic') args = ['-y', 'install', id, '--base-path', base, '--skip-sdl', ...(update ? ['--update-only'] : [])];
    else if (s === 'gog') args = ['--auth-config-path', GOG_AUTH, update ? 'update' : 'download', id, '--platform', 'windows', '--path', inst ? inst.dir : path.join(base, title.replace(/[<>:"/\\|?*™®]/g, '').replace(/[. ]+$/, '').trim() || id), '--lang', 'en-US', '--skip-dlcs'];
    else args = [update ? 'update' : 'install', id, '--base-path', base];
    const child = spawn(exe(s), args, { windowsHide: true });
    const j = jobs[k] = { pct: 0, eta: '', step: update ? 'Updating' : 'Downloading', child, title, at: Date.now() };
    const eat = d => {
      const t = String(d);
      const m = t.match(/Progress:\s*([\d.]+)\s*%/g); if (m) j.pct = parseFloat(m[m.length - 1].replace(/[^\d.]/g, '')) || j.pct;
      const e = t.match(/ETA:\s*([\d:]+)/g); if (e) j.eta = e[e.length - 1].replace(/ETA:\s*/, '');
      if (/verif/i.test(t)) j.step = 'Checking files';
      j.last = t.trim().split('\n').pop().slice(0, 200);
    };
    child.stdout.on('data', eat); child.stderr.on('data', eat);
    child.on('error', e => { j.error = e.message; });
    child.on('exit', async code => {
      if (j.cancelled) { j.error = 'Cancelled'; return; }
      if (code !== 0) { j.error = (j.last || `It stopped (code ${code}).`); log('store install failed', k, j.last); return; }
      try { await record(s, id, title, args); j.done = true; j.pct = 100; log('store game installed', k); rescan && rescan(); }
      catch (e) { j.error = e.message; }
    });
    return { ok: true };
  }
  // after an install: where the game is and which program starts it
  async function record(s, id, title, args) {
    let dir = '', main = '';
    if (s === 'epic') {
      const g = (jsonIn((await run(s, ['list-installed', '--json'])).out) || []).find(x => x.app_name === id) || {};
      dir = g.install_path || ''; main = g.executable ? path.join(dir, g.executable) : '';
    } else if (s === 'gog') {
      dir = args[args.indexOf('--path') + 1];
      const info = fs.existsSync(dir) ? fs.readdirSync(dir).find(f => /^goggame-\d+\.info$/i.test(f)) : null;
      const j = info ? readJ(path.join(dir, info), {}) : {};
      const task = (j.playTasks || []).find(t => t.isPrimary) || (j.playTasks || [])[0];
      if (task && task.path) main = path.join(dir, task.path);
    } else {
      const cfgDir = path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'nile');
      const g = (readJ(path.join(cfgDir, 'installed.json'), []) || []).find(x => x.id === id) || {};
      dir = g.path || '';
      const fuel = dir ? readJ(path.join(dir, 'fuel.json'), {}) : {};
      if (fuel.Main && fuel.Main.Command) main = path.join(dir, fuel.Main.Command);
    }
    if (!dir) fail('Installed, but Orbit could not find where.');
    const o = installed(); o[s + ':' + id] = { store: s, id, title, dir, exe: main, at: Date.now() }; saveInstalled(o);
  }
  function cancel(s, id) {
    const j = jobs[s + ':' + id]; if (!j || j.done || j.error) return { ok: true };
    j.cancelled = true; try { execFile('taskkill', ['/PID', String(j.child.pid), '/T', '/F'], { windowsHide: true }); } catch {}
    return { ok: true };
  }
  async function uninstall(s, id) {
    const k = s + ':' + id, g = installed()[k];
    if (!g) fail('That game is not installed by Orbit.');
    if (s === 'epic') await run(s, ['-y', 'uninstall', id], 600000);
    else if (s === 'amazon') await run(s, ['uninstall', id], 600000);
    else {   // gogdl has no uninstall: the game's own folder goes to the Recycle Bin
      const d = path.resolve(g.dir);
      if (!d.toLowerCase().startsWith(GAMES_DIR('gog').toLowerCase() + path.sep)) fail('That folder is outside Orbit\'s GOG folder, so Orbit left it alone.');
      await new Promise((res, rej) => execFile('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${d.replace(/'/g, "''")}', 'OnlyErrorDialogs', 'SendToRecycleBin')`], { windowsHide: true, timeout: 600000 }, e => e ? rej(e) : res()));
    }
    const o = installed(); delete o[k]; saveInstalled(o); delete jobs[k];
    rescan && rescan();
    return { ok: true };
  }

  // For lib/scan.js: how to start each installed game. Epic and Amazon go through their tool (it signs the game in);
  // Orbit then follows the game's own program (watchExe), so play time and game mode work as usual.
  function launchFor(g) {
    if (g.store === 'gog' || !exe(g.store)) return g.exe ? { type: 'exe', path: g.exe, args: [], cwd: path.dirname(g.exe) } : null;
    return { type: 'exe', path: exe(g.store), args: ['launch', g.id], cwd: g.dir, watchExe: g.exe || '' };
  }

  // Installed store games, for All games
  function games() {
    return Object.values(installed()).map(g => {
      const launch = launchFor(g);
      return launch && fs.existsSync(g.dir) ? { id: `${g.store}cli-${g.id}`.toLowerCase().replace(/[^a-z0-9-]/g, '-'), title: g.title, platform: 'pc', source: STORES[g.store].name, installDir: g.dir, launch, art: { byName: g.title } } : null;
    }).filter(Boolean);
  }

  // ---------------------------------------------------------------- /api/gs/...
  async function handle(p, url, req, res, body, json) {
    if (!p.startsWith('/api/gs/')) return false;
    const sub = p.slice(8), q = url.searchParams, b = req.method === 'POST' ? await body(req) : {};
    const s = String(b.store || q.get('store') || '');
    try {
      if (sub !== 'status' && !STORES[s]) fail('Unknown store.');
      let out;
      if (sub === 'status') out = { stores: status() };
      else if (sub === 'login') out = await login(s);
      else if (sub === 'logout') out = await logout(s);
      else if (sub === 'library') out = { games: await libraryView(s, q.get('force') === '1') };
      else if (sub === 'size') out = { size: await size(s, String(q.get('id') || '')), folder: GAMES_DIR(s) };
      else if (sub === 'install') out = start(s, String(b.id), String(b.title || b.id), false);
      else if (sub === 'update') out = start(s, String(b.id), String(b.title || b.id), true);
      else if (sub === 'cancel') out = cancel(s, String(b.id));
      else if (sub === 'uninstall') out = await uninstall(s, String(b.id));
      else return json(res, 404, { ok: false, error: 'Not found.' }), true;
      json(res, 200, { ok: true, ...out });
    } catch (e) {
      if (!e.user) log('store error', sub, s, e.message);
      json(res, 200, { ok: false, error: e.message });
    }
    return true;
  }
  return { handle, status, launchFor, installed, games };
};
