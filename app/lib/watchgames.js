// New games show up by themselves (Orbit 3.18). Once a minute Orbit looks at the stores' own lists of installed games;
// every five minutes also at Windows' list of installed programs and the console game folders. Only when something
// changed does it scan again. Nothing runs while a game is being played: it catches up afterwards.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');

const REG = ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', 'HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs'];

module.exports = function watchgames({ cfg, busy, rescan, log, steam = require('./steam'), regKeys = REG, epicDir = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests',
  epicLog = path.join(process.env.LOCALAPPDATA || '', 'com.epicgames.eglv2', 'installations.jsonl'), itchDir = path.join(process.env.APPDATA || '', 'itch', 'apps') }) {
  const seen = new Map();   // Steam's file for a game → { m: when it changed, v: "id:ready" }, so unchanged files aren't read again
  const list = async d => { try { return await fsp.readdir(d); } catch { return []; } };
  const stamp = async f => { try { const s = await fsp.stat(f); return s.size + ':' + Math.round(s.mtimeMs); } catch { return ''; } };

  async function quick() {
    const out = [];
    for (const dir of steam.libraries()) for (const f of await list(dir)) {
      if (!/^appmanifest_\d+\.acf$/.test(f)) continue;
      const p = path.join(dir, f), m = await stamp(p); let e = seen.get(p);
      if (!e || e.m !== m) {
        let t = ''; try { t = await fsp.readFile(p, 'utf8'); } catch {}
        e = { m, v: f + ':' + (+((t.match(/"StateFlags"\s+"(\d+)"/i) || [])[1] || 0) & 4) };   // 4 = fully installed
        seen.set(p, e);
      }
      out.push(e.v);
    }
    for (const f of await list(epicDir)) if (f.endsWith('.item')) out.push(f + ':' + await stamp(path.join(epicDir, f)));
    out.push('epic:' + await stamp(epicLog), 'itch:' + (await list(itchDir)).join('|'));
    return out.sort().join('\n');
  }

  // Only the names of the entries, so it stays quick
  const keyNames = k => new Promise(r => execFile('reg', ['query', k], { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1048576 }, (e, o) => r(e ? '' : String(o).trim())));
  async function romNames(dir, depth, out) {
    if (depth > 4 || out.length > 20000) return;
    let ents = []; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    if (ents.some(e => e.isDirectory() && e.name.toLowerCase() === 'sce_sys')) { out.push(dir); return; }   // one PS4 game
    for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory()) await romNames(p, depth + 1, out); else out.push(p); }
  }
  async function slow() {
    const out = [];
    for (const k of regKeys) out.push(await keyNames(k));
    for (const d of cfg().romFolders || []) { const files = []; await romNames(d, 0, files); out.push(files.sort().join('|')); }
    return out.join('\n');
  }

  let was = null, wasSlow = null, n = 0, running = false;
  // How things are right before a scan (server.js calls this at the start of each one), so a game that arrives during
  // or just after that scan still counts as new at the next look
  async function learn() { try { const q = await quick(), s = await slow(); was = q; wasSlow = s; } catch (e) { log('watch games', e.message); } }
  // Returns true when it scanned again
  async function check(full = false) {
    if (running || busy()) return false;
    running = true;
    try {
      const q = await quick(), s = full || wasSlow === null || n % 5 === 0 ? await slow() : wasSlow;
      n++;
      const changed = was !== null && (q !== was || s !== wasSlow);
      was = q; wasSlow = s;
      if (!changed) return false;
      log('games changed, scanning again');
      await rescan();
      return true;
    } catch (e) { log('watch games', e.message); return false; }
    finally { running = false; }
  }
  let timer = null;
  const start = (every = 60000) => { if (!timer) timer = setInterval(() => check(), every); };
  return { check, learn, start };
};
