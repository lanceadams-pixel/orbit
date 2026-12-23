// PS5 controller for PC games that only understand Xbox pads.
// For the games the user picks (config "padGames": { "<gameId>": { ds4, hide, exes: [...] } }):
//  - ds4:  DS4Windows (bundled with Orbit) runs while the game runs and turns the DualSense into a virtual Xbox 360 pad.
//          Orbit opens it (minimized, no pop-ups) when the game starts - from Orbit or from the desktop - and closes it
//          about 12 s after the game exits, but only if Orbit opened it.
//  - hide: HidHide hides the real DualSense from those games' .exe files only ("inverse" mode: the app list is a
//          block list), so the game sees one controller (no double input or spinning camera). Orbit itself, the
//          emulators, Steam and every other program still see the DualSense.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const w32 = require('../win32');

const HIDHIDE_CLI = 'C:\\Program Files\\Nefarius Software Solutions\\HidHide\\x64\\HidHideCLI.exe';
const DS4_DATA = path.join(process.env.APPDATA || '', 'DS4WindowsNexus');
const SKIP_EXE = /unins|crash[-_ ]?(report|handler|pad|dump|sender|util|monitor)|^crash\.|report|setup|redist|vc_?redist|dxsetup|prereq|install|helper|benchmark|cefprocess|easyanticheat_setup|^7z|compiler|d3dconfig/i;
const OLD_TASK = 'Elden Ring DS4Windows';   // the stand-alone watcher this replaces

module.exports = function ({ resDir, readCfg, writeCfg, games, log, playing = () => false }) {
  const ds4Exe = () => {
    const c = readCfg().ds4windowsExe;
    if (c && fs.existsSync(c)) return c;
    const own = path.join(resDir, 'ds4windows', 'DS4Windows.exe');
    return fs.existsSync(own) ? own : null;
  };
  const hidhideInstaller = () => { const p = path.join(resDir, 'redist', 'HidHide_x64.exe'); return fs.existsSync(p) ? p : null; };
  const hasHidHide = () => fs.existsSync(HIDHIDE_CLI);
  const entries = () => readCfg().padGames || {};
  // (stdin is closed straight away: HidHideCLI otherwise waits for more commands until it is killed)
  const run = (exe, args, timeout = 15000) => new Promise(r => {
    const ch = execFile(exe, args, { windowsHide: true, timeout }, (e, out) => r(e ? '' : String(out)));
    if (ch.stdin) ch.stdin.end();
  });

  // ---------- which .exe files belong to a game ----------
  function exeFiles(dir, depth, out = []) {
    let items = []; try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const it of items) {
      const p = path.join(dir, it.name);
      if (it.isFile() && /\.exe$/i.test(it.name) && !SKIP_EXE.test(it.name)) out.push(p);
      else if (it.isDirectory() && depth > 0 && !/^(_|\.)|redist|directx|support|commonredist|__installer|engine$/i.test(it.name)) exeFiles(p, depth - 1, out);
      if (out.length >= 30) break;
    }
    return out;
  }
  function exesOf(game) {
    if (!game || game.platform !== 'pc') return [];
    if (game.launch && game.launch.type === 'exe' && game.launch.path) {
      const list = exeFiles(path.dirname(game.launch.path), 0);   // e.g. Elden Ring: eldenring.exe and start_protected_game.exe
      return list.some(p => p.toLowerCase() === game.launch.path.toLowerCase()) ? list : [game.launch.path, ...list];
    }
    if (game.installDir) return exeFiles(game.installDir, 3);
    return [];
  }

  // ---------- HidHide ----------
  // What Orbit itself put there is remembered (config "hidhide"), so entries and settings made by the user or by
  // another program are never touched.
  let hideBusy = false, told = false;
  async function syncHide() {
    if (hideBusy || !hasHidHide()) return;
    hideBusy = true;
    try {
      const want = [...new Set(Object.values(entries()).filter(e => e && e.hide).flatMap(e => e.exes || []))];
      const was = readCfg().hidhide, lower = s => s.toLowerCase(), has = (l, a) => l.some(x => lower(x) === lower(a));
      if (!want.length && !was) return;
      const listed = (await run(HIDHIDE_CLI, ['--app-list'])).split(/\r?\n/).map(l => (l.match(/--app-reg "(.+)"/) || [])[1]).filter(Boolean);
      const inv = /--inv-on/.test(await run(HIDHIDE_CLI, ['--inv-state'])), cloak = /--cloak-on/.test(await run(HIDHIDE_CLI, ['--cloak-state']));
      // set up by an Orbit from before it kept notes: what is on now came from Orbit
      const mine = was ? { apps: [...(was.apps || [])], devs: [...(was.devs || [])], inv: !!was.inv, cloak: !!was.cloak }
        : { apps: listed.filter(a => has(want, a)), devs: [], inv: inv && listed.some(a => has(want, a)), cloak: cloak && listed.some(a => has(want, a)) };
      const args = [];
      if (want.length && !inv && listed.some(a => !has(mine.apps, a) && !has(want, a))) {
        // someone uses HidHide the other way round (a list of programs that may see the controller): leave it alone
        if (!told) { told = true; log('hidhide is already used by another program: left as it is'); }
        return;
      }
      for (const a of [...mine.apps]) if (!has(want, a)) { if (has(listed, a)) args.push('--app-unreg', a); mine.apps = mine.apps.filter(x => x !== a); }
      for (const a of want) if (!has(listed, a)) { args.push('--app-reg', a); if (!has(mine.apps, a)) mine.apps.push(a); }
      if (want.length) {
        // every Sony (054C) controller that is plugged in or paired right now: USB and Bluetooth show up as different devices
        let devs = []; try { devs = JSON.parse(await run(HIDHIDE_CLI, ['--dev-gaming']) || '[]'); } catch {}
        const hidden = (await run(HIDHIDE_CLI, ['--dev-list'])).toLowerCase();
        for (const d of devs) for (const x of d.devices || [])
          if (/054c/i.test(x.deviceInstancePath) && !hidden.includes(x.deviceInstancePath.toLowerCase())) { args.push('--dev-hide', x.deviceInstancePath); if (!has(mine.devs, x.deviceInstancePath)) mine.devs.push(x.deviceInstancePath); }
        // only what isn't on already: this runs every 30 seconds and used to write a log line each time
        if (!inv) { args.push('--inv-on'); mine.inv = true; }
        if (!cloak) { args.push('--cloak-on'); mine.cloak = true; }
      } else {
        for (const d of mine.devs) args.push('--dev-unhide', d);
        if (mine.cloak && cloak) args.push('--cloak-off');
        if (mine.inv && inv) args.push('--inv-off');
      }
      if (args.length) { await run(HIDHIDE_CLI, args); log('hidhide', args.join(' ')); }
      const now = want.length ? mine : null;
      if (JSON.stringify(now) !== JSON.stringify(was || null)) { const c = readCfg(); if (now) c.hidhide = now; else delete c.hidhide; writeCfg(c); }
    } catch (e) { log('hidhide failed', e.message); }
    finally { hideBusy = false; }
  }
  function installHidHide() {
    const inst = hidhideInstaller();
    if (!inst) return false;
    // Windows asks once for permission (it installs a driver); progress only, no questions
    spawn(inst, ['/passive', '/norestart'], { detached: true, stdio: 'ignore' }).on('error', e => log('hidhide installer', e.message)).unref();
    log('hidhide installer started');
    return true;
  }

  // ---------- DS4Windows ----------
  function tidyDs4Settings() {
    // starts in the tray with no pop-ups (so it never jumps in front of the game) and outputs an Xbox 360 pad
    const edit = (file, pairs) => {
      try {
        let x = fs.readFileSync(file, 'utf8'), y = x;
        for (const [tag, val] of pairs) y = y.replace(new RegExp(`<${tag}>[^<]*</${tag}>`), `<${tag}>${val}</${tag}>`);
        if (y !== x) fs.writeFileSync(file, y);
      } catch {}
    };
    edit(path.join(DS4_DATA, 'Profiles.xml'), [['startMinimized', 'True'], ['minimizeToTaskbar', 'False'], ['Notifications', '0']]);
    edit(path.join(DS4_DATA, 'Profiles', 'Default.xml'), [['OutputContDevice', 'ViiperX360']]);
  }
  let ours = false, quiet = 0, forTitle = '';
  // (asked from Windows directly: starting "tasklist" every 3 seconds took half a second each time, also during games)
  const processNames = async () => new Set(w32.processes().map(p => p.name + '.exe'));
  function startDs4(title) {
    const exe = ds4Exe();
    if (!exe) { log('ds4windows missing'); return; }
    tidyDs4Settings();
    spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) }).on('error', e => log('ds4windows', e.message)).unref();
    ours = true; quiet = 0; forTitle = title;
    log('ds4windows started for', title);
  }
  async function stopDs4() {
    const exe = ds4Exe();
    if (exe) spawn(exe, ['-command', 'Shutdown'], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) }).on('error', e => log('ds4windows', e.message)).unref();
    await new Promise(r => setTimeout(r, 6000));
    await run('taskkill', ['/f', '/im', 'DS4Windows.exe']);
    await run('taskkill', ['/f', '/im', 'viiper.exe']);
    log('ds4windows closed after', forTitle);
    ours = false; quiet = 0; forTitle = '';
  }

  // ---------- watching for the games (from Orbit or the desktop) ----------
  let ticks = 0, stopping = false;
  async function tick() {
    const all = entries(), ids = Object.keys(all).filter(id => all[id] && (all[id].ds4 || all[id].hide));
    if (!ids.length && !ours) return;
    if (ticks++ % (playing() ? 100 : 10) === 0) syncHide();       // every 30 s (5 minutes in a game): a controller newly paired over Bluetooth gets hidden too
    const names = await processNames();
    const live = ids.find(id => all[id].ds4 && (all[id].exes || []).some(e => names.has(path.basename(e).toLowerCase())));
    if (live) {
      quiet = 0;
      if (!names.has('ds4windows.exe')) startDs4((games().find(g => g.id === live) || {}).title || live);
    } else if (ours && !stopping) {
      quiet += 3;
      if (quiet >= 12) { stopping = true; try { await stopDs4(); } finally { stopping = false; } }
    }
  }
  function startWatching() {
    setInterval(() => tick().catch(e => log('padmap', e.message)), 3000);
    setTimeout(syncHide, 5000);
    // the stand-alone watcher made before this was built into Orbit: Orbit does its job now
    execFile('schtasks', ['/query', '/tn', OLD_TASK], { windowsHide: true }, e => {
      if (e) return;
      execFile('schtasks', ['/end', '/tn', OLD_TASK], { windowsHide: true }, () =>
        execFile('schtasks', ['/delete', '/tn', OLD_TASK, '/f'], { windowsHide: true }, err => log('old ds4 watcher removed', err ? err.message : 'ok')));
    });
  }

  // Orbit is about to start this game: set up straight away instead of waiting for the next check
  async function beforeLaunch(id) {
    const e = entries()[id];
    if (!e) return;
    if (e.hide) await syncHide();
    if (e.ds4 && !(await processNames()).has('ds4windows.exe')) startDs4((games().find(g => g.id === id) || {}).title || id);
  }

  // The menu's two switches. Turning "hide" on also turns DS4Windows on (the game would have no controller otherwise);
  // turning DS4Windows off also stops hiding.
  async function set(id, change) {
    const game = games().find(g => g.id === id);
    if (!game || game.platform !== 'pc') return { ok: false, error: 'Only PC games need this.' };
    const c = readCfg();
    const all = c.padGames || {};
    const cur = Object.assign({ ds4: false, hide: false }, all[id]);
    if ('ds4' in change) { cur.ds4 = !!change.ds4; if (!cur.ds4) cur.hide = false; }
    if ('hide' in change) { cur.hide = !!change.hide; if (cur.hide) cur.ds4 = true; }
    cur.exes = exesOf(game);
    if ((cur.ds4 || cur.hide) && !cur.exes.length) return { ok: false, error: `Couldn't find ${game.title}'s program files.` };
    if (cur.ds4 || cur.hide) all[id] = cur; else delete all[id];
    c.padGames = all;
    writeCfg(c);
    let note = '';
    if (cur.ds4 && !ds4Exe()) note = 'DS4Windows is missing from this Orbit install.';
    if (cur.hide && !hasHidHide()) note = installHidHide() ? 'Installing HidHide: allow the Windows prompt. It turns on by itself when done.' : 'HidHide is not installed.';
    syncHide();
    return { ok: true, pad: { ds4: cur.ds4, hide: cur.hide }, note };
  }
  // A game removed from Orbit: forget its settings
  function forget(id) { const c = readCfg(); if (c.padGames && c.padGames[id]) { delete c.padGames[id]; writeCfg(c); syncHide(); } }
  const get = id => { const e = entries()[id]; return e ? { ds4: !!e.ds4, hide: !!e.hide } : null; };

  return { startWatching, beforeLaunch, set, get, forget, exesOf, syncHide, tick };
};
