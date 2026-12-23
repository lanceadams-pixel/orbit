// First start on a new PC: look through the drives for emulators and game folders, and fill in config.json.
// Runs by itself on the very first start, and from the menu ("Scan this PC for games").
// It only adds things: folders and emulators already set up are kept as they are. Nothing is downloaded here.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFileSync } = require('child_process');
const PLATFORMS = require('./platforms');

// Emulators Orbit knows, the systems they run and how to start a game full screen
const EMULATORS = [
  { re: /^mgba\.exe$/i, name: 'mGBA', systems: ['gba', 'gbc', 'gb'], args: ['-f', '{rom}'] },
  { re: /^pcsx2(-qt)?(-avx2)?\.exe$/i, name: 'PCSX2', systems: ['ps2'], args: ['-batch', '-nogui', '-fullscreen', '--', '{rom}'] },
  { re: /^ryujinx\.exe$/i, name: 'Ryujinx', systems: ['switch'], args: ['--fullscreen', '{rom}'] },
  { re: /^shadps4\.exe$/i, name: 'shadPS4', systems: ['ps4'], args: ['-f', 'true', '-g', '{rom}'] },
  { re: /^dolphin\.exe$/i, name: 'Dolphin', systems: ['gc', 'wii'], args: ['-b', '-e', '{rom}'] },
  { re: /^duckstation.*\.exe$/i, name: 'DuckStation', systems: ['ps1'], args: ['-batch', '-fullscreen', '--', '{rom}'] },
  { re: /^ppsspp(windows)?(64)?\.exe$/i, name: 'PPSSPP', systems: ['psp'], args: ['--fullscreen', '{rom}'] },
  { re: /^melonds\.exe$/i, name: 'melonDS', systems: ['nds'], args: ['-f', '{rom}'] },
  { re: /^(azahar|citra-qt|lime3ds-gui)\.exe$/i, name: 'Azahar', systems: ['3ds'], args: ['-f', '{rom}'] },
  { re: /^project64\.exe$/i, name: 'Project64', systems: ['n64'], args: ['{rom}'] },
  { re: /^snes9x(-x64)?\.exe$/i, name: 'Snes9x', systems: ['snes'], args: ['-fullscreen', '{rom}'] },
  { re: /^mesen\.exe$/i, name: 'Mesen', systems: ['nes', 'snes'], args: ['{rom}', '--fullscreen'] }
];

const SKIP = /^(windows|\$recycle\.bin|system volume information|programdata|recovery|perflogs|msocache|config\.msi|node_modules|\.git|appdata|windowsapps|microsoft|common files|steamapps|epic games|xboxgames|drivers|intel|amd|nvidia|program files|program files \(x86\)|win-unpacked|dist|resources|shaders|steam|origin|ubisoft|gog galaxy|ea games|riot games|battle\.net|obs-studio)$/i;
const ROM_EXT = new Set(); for (const p of Object.values(PLATFORMS)) if (p && p.exts) for (const e of p.exts) ROM_EXT.add(e);
ROM_EXT.delete('cso');   // also a Windows shader file: only counted in a folder named like a game folder
const DISC_EXT = new Set([...PLATFORMS.AMBIGUOUS_EXTS, 'cso']);
const DISC_HINT = /(^|[\\\s_-])(ps1|psx|ps2|playstation ?\d?|psp|gamecube|gc|wii|roms?|isos?)([\\\s_-]|$)/i;   // folder names that hold disc images
const NOT_GAMES = /\b(dlc|updates?|patch(es)?|saves?|bios|firmware)\b[^\\]*$/i;

function drives() {
  const out = [];
  for (let c = 67; c <= 90; c++) { const d = String.fromCharCode(c) + ':\\'; try { fs.accessSync(d); out.push(d); } catch {} }
  return out;
}

async function walkDirs(root, depth, onDir, state) {
  if (depth < 0 || state.dirs > 60000) return;
  let ents; try { ents = await fsp.readdir(root, { withFileTypes: true }); } catch { return; }
  state.dirs++;
  if (onDir(root, ents) === false) return;
  for (const e of ents) if (e.isDirectory() && !SKIP.test(e.name) && !e.name.startsWith('.')) await walkDirs(path.join(root, e.name), depth - 1, onDir, state);
}

const { writeJson, readJson } = require('./safe');
async function scanPc(home, progress = () => {}) {
  const file = path.join(home, 'config.json');
  const foundEmus = [], foundFolders = [];
  const userDirs = [path.join(process.env.USERPROFILE || 'C:\\Users', 'Downloads'), path.join(process.env.USERPROFILE || 'C:\\Users', 'Documents'), path.join(process.env.USERPROFILE || 'C:\\Users', 'Desktop'), path.join(process.env.LOCALAPPDATA || '', 'Programs')];
  const roots = [...drives().map(d => [d, 4]), ...userDirs.map(d => [d, 4])];
  const state = { dirs: 0 };
  // Orbit's own emulators are set up by lib/emulators.js, not found here
  const own = [path.join(home, 'emulators')].map(d => d.toLowerCase());
  const romDirs = new Map();   // folder -> count of game files

  for (const [root, depth] of roots) {
    progress({ phase: 'Looking for emulators and games', detail: root });
    await walkDirs(root, depth, (dir, ents) => {
      if (own.some(o => dir.toLowerCase().startsWith(o))) return false;
      if (ents.some(e => e.isDirectory() && e.name.toLowerCase() === 'sce_sys') && ents.some(e => e.name.toLowerCase() === 'eboot.bin')) {
        romDirs.set(path.dirname(dir), (romDirs.get(path.dirname(dir)) || 0) + 1); return false;   // a PS4 game folder
      }
      let n = 0;
      for (const e of ents) {
        if (!e.isFile()) continue;
        const emu = EMULATORS.find(x => x.re.test(e.name));
        if (emu) foundEmus.push({ ...emu, exe: path.join(dir, e.name) });
        const ext = path.extname(e.name).slice(1).toLowerCase();
        if (ROM_EXT.has(ext) || (DISC_EXT.has(ext) && DISC_HINT.test(path.basename(dir) + '\\' + path.basename(path.dirname(dir))))) n++;
      }
      if (n && !NOT_GAMES.test(dir)) romDirs.set(dir, n);
    }, state);
  }

  // (read only now: looking takes minutes, and settings changed meanwhile must not be put back to how they were)
  const cfg = readJson(file, {});
  cfg.romFolders = cfg.romFolders || [];
  cfg.emulators = cfg.emulators || {};
  // Emulators: fill in systems that have none yet
  for (const emu of foundEmus) for (const sys of emu.systems) {
    const cur = cfg.emulators[sys];
    if (cur && cur.exe && fs.existsSync(cur.exe)) continue;
    cfg.emulators[sys] = { name: emu.name, exe: emu.exe, args: emu.args };
  }
  // Game folders: the top-most folders that hold games (not every sub-folder), skipping emulator folders themselves
  const emuDirs = foundEmus.map(e => path.dirname(e.exe).toLowerCase());
  const dirs = [...romDirs.keys()].filter(d => !emuDirs.some(e => d.toLowerCase().startsWith(e))).sort((a, b) => a.length - b.length);
  for (const d of dirs) {
    const covered = cfg.romFolders.some(f => (d.toLowerCase() + '\\').startsWith(f.toLowerCase().replace(/\\?$/, '\\')));
    if (!covered) { cfg.romFolders.push(d); foundFolders.push(d); }
  }
  cfg.scanned = true;       // looked once: from now on only when asked
  writeJson(file, cfg, 2);
  return { emulators: [...new Set(foundEmus.map(e => e.name))], folders: foundFolders };
}

const isFresh = home => {
  try { const c = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8').replace(/^\uFEFF/, '')); return !c.scanned && !(c.romFolders || []).length && !Object.values(c.emulators || {}).some(e => e && e.exe); }
  catch { return true; }
};

module.exports = { scanPc, isFresh };
