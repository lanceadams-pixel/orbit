// Where Steam and the Epic launcher are on this PC, on whichever drive they were installed (Orbit 3.18).
// Windows' registry knows; the usual folders are only the fallback. Looked up once, and again when nothing was found
// (someone may install Steam while Orbit is running) or when the folder has gone.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function reg(key, name) {
  try {
    const out = execFileSync('reg', ['query', key, '/v', name], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = out.match(/\sREG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}

// ask / isDir / isFile can be swapped by the tests
function finder({ ask = reg, isFile = f => fs.existsSync(f), read = f => fs.readFileSync(f, 'utf8'), every = 60000 } = {}) {
  let dir = '', at = -Infinity, epic = '', epicAt = -Infinity;
  const PF = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', PF64 = process.env.ProgramFiles || 'C:\\Program Files';
  function steamDir() {
    if (dir && isFile(path.join(dir, 'steam.exe'))) return dir;
    if (Date.now() - at < every) return '';
    at = Date.now(); dir = '';
    const tries = [() => ask('HKCU\\Software\\Valve\\Steam', 'SteamPath'), () => ask('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'),
      () => path.join(PF, 'Steam'), () => path.join(PF64, 'Steam')];
    for (const t of tries) { const d = t(); if (d && isFile(path.join(d, 'steam.exe'))) { dir = path.normalize(d); break; } }
    return dir;
  }
  // Every "steamapps" folder: Steam's own and the ones added on other drives
  function libraries() {
    const d = steamDir(); if (!d) return [];
    const out = [d];
    try { for (const m of read(path.join(d, 'steamapps', 'libraryfolders.vdf')).matchAll(/"path"\s+"([^"]+)"/gi)) out.push(path.normalize(m[1].replace(/\\\\/g, '\\'))); } catch {}
    const seen = new Set();
    return out.filter(p => { const k = p.toLowerCase().replace(/[\\/]+$/, ''); if (seen.has(k)) return false; seen.add(k); return true; }).map(p => path.join(p, 'steamapps'));
  }
  const steamExe = () => { const d = steamDir(); return d ? path.join(d, 'steam.exe') : ''; };
  // The new Epic launcher lives in the user's folder, the old one in Program Files on any drive. Windows knows which
  // program opens Epic's own links: that is the launcher.
  function epicExe() {
    if (epic && isFile(epic)) return epic;
    if (Date.now() - epicAt < every) return '';
    epicAt = Date.now(); epic = '';
    const link = root => { const m = /"?([^"]+?EpicGamesLauncher\.exe)/i.exec(ask(root + '\\com.epicgames.launcher\\shell\\open\\command', '') || ''); return m ? m[1] : ''; };
    const tries = [() => path.join(process.env.LOCALAPPDATA || '', 'Epic Games', 'Launcher', 'EpicGamesLauncher.exe'), () => link('HKCU\\Software\\Classes'), () => link('HKLM\\SOFTWARE\\Classes'),
      ...[PF, PF64].map(p => () => path.join(p, 'Epic Games', 'Launcher', 'Portal', 'Binaries', 'Win64', 'EpicGamesLauncher.exe'))];
    for (const t of tries) { const f = t(); if (f && isFile(f)) { epic = f; break; } }
    return epic;
  }
  return { steamDir, steamExe, libraries, epicExe };
}

module.exports = { ...finder(), finder };
