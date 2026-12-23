// Emulators Orbit can download and set up, and the person's own BIOS / firmware / keys for them.
//  - No emulator comes inside Orbit. Each one is downloaded from its maker, and only when the person asks for it (setup
//    screen or Settings). It goes to <Orbit home>\emulators in portable mode, so its settings and saves stay in that
//    folder, set up full screen with the controller. Systems that already have a working emulator keep it.
//  - BIOS, firmware and keys are never downloaded: the setup screen asks for the person's own files, checks them and
//    copies them to where each emulator looks.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

// site: the maker's own website. from: where the newest version is published.
const EMUS = [
  { id: 'duckstation', name: 'DuckStation', label: 'PlayStation', dir: 'DuckStation', exe: 'duckstation-qt-x64-ReleaseLTCG.exe', systems: ['ps1'], args: ['-batch', '-fullscreen', '--', '{rom}'],
    site: 'https://www.duckstation.org', from: { github: 'stenzek/duckstation', asset: /^duckstation-windows-x64-release\.zip$/ } },
  { id: 'pcsx2', name: 'PCSX2', label: 'PlayStation 2', dir: 'PCSX2', exe: 'pcsx2-qt.exe', systems: ['ps2'], args: ['-batch', '-nogui', '-fullscreen', '--', '{rom}'],
    site: 'https://pcsx2.net', from: { github: 'PCSX2/pcsx2', asset: /windows-x64-Qt\.7z$/ } },
  { id: 'shadps4', name: 'shadPS4', label: 'PlayStation 4', dir: 'shadPS4', exe: 'shadPS4.exe', systems: ['ps4'], args: ['-f', 'true', '-g', '{rom}'],
    site: 'https://shadps4.net', from: { github: 'shadps4-emu/shadPS4', asset: /win64-sdl.*\.zip$/ } },
  { id: 'ppsspp', name: 'PPSSPP', label: 'PSP', dir: 'PPSSPP', exe: 'PPSSPPWindows64.exe', systems: ['psp'], args: ['--fullscreen', '{rom}'],
    site: 'https://www.ppsspp.org', from: { github: 'hrydgard/ppsspp', asset: /Windows-x64\.zip$/ } },
  { id: 'dolphin', name: 'Dolphin', label: 'GameCube and Wii', dir: 'Dolphin', exe: 'Dolphin.exe', systems: ['gc', 'wii'], args: ['-b', '-e', '{rom}'],
    site: 'https://dolphin-emu.org', from: { dolphin: 'https://dolphin-emu.org/update/latest/beta/' } },
  { id: 'mgba', name: 'mGBA', label: 'Game Boy, Color and Advance', dir: 'mGBA', exe: 'mGBA.exe', systems: ['gba', 'gbc', 'gb'], args: ['-f', '{rom}'],
    site: 'https://mgba.io', from: { github: 'mgba-emu/mgba', asset: /win64\.7z$/ } },
  { id: 'melonds', name: 'melonDS', label: 'Nintendo DS', dir: 'melonDS', exe: 'melonDS.exe', systems: ['nds'], args: ['-f', '{rom}'],
    site: 'https://melonds.kuribo64.net', from: { github: 'melonDS-emu/melonDS', asset: /windows-x86_64\.zip$/ } },
  { id: 'azahar', name: 'Azahar', label: 'Nintendo 3DS', dir: 'Azahar', exe: 'azahar.exe', systems: ['3ds'], args: ['-f', '{rom}'],
    site: 'https://azahar-emu.org', from: { github: 'azahar-emu/azahar', asset: /^azahar-windows-msvc-[\d.]+\.zip$/ } },
  { id: 'ryujinx', name: 'Ryujinx', label: 'Nintendo Switch', dir: 'Ryujinx', exe: 'Ryujinx.exe', systems: ['switch'], args: ['--fullscreen', '{rom}'],
    site: 'https://ryujinx.app', from: { forgejo: 'https://git.ryujinx.app/api/v1/repos/projects/Ryubing', asset: /win_x64\.zip$/ } }
];

// Files written once when an emulator is first set up (never overwritten later)
const PAD_PCSX2 = `[Pad1]
Type = DualShock2
Up = SDL-0/DPadUp
Right = SDL-0/DPadRight
Down = SDL-0/DPadDown
Left = SDL-0/DPadLeft
Select = SDL-0/Back
Start = SDL-0/Start
L1 = SDL-0/LeftShoulder
L2 = SDL-0/+LeftTrigger
R1 = SDL-0/RightShoulder
R2 = SDL-0/+RightTrigger
L3 = SDL-0/LeftStick
R3 = SDL-0/RightStick
LUp = SDL-0/-LeftY
LRight = SDL-0/+LeftX
LDown = SDL-0/+LeftY
LLeft = SDL-0/-LeftX
RUp = SDL-0/-RightY
RRight = SDL-0/+RightX
RDown = SDL-0/+RightY
RLeft = SDL-0/-RightX
Analog = SDL-0/Touchpad
LargeMotor = SDL-0/LargeMotor
SmallMotor = SDL-0/SmallMotor
Triangle = SDL-0/FaceNorth
Circle = SDL-0/FaceEast
Cross = SDL-0/FaceSouth
Square = SDL-0/FaceWest

[Hotkeys]
OpenPauseMenu = Keyboard/Escape
ToggleFullscreen = Keyboard/Alt & Keyboard/Return

[UI]
ConfirmShutdown = false
StartFullscreen = true
SetupWizardIncomplete = false

[InputSources]
SDL = true
SDLControllerEnhancedMode = true
`;
const PAD_DUCK = `[Main]
ConfirmPowerOff = false
StartFullscreen = true
SetupWizardIncomplete = false

[Pad1]
Type = AnalogController
Up = SDL-0/DPadUp
Right = SDL-0/DPadRight
Down = SDL-0/DPadDown
Left = SDL-0/DPadLeft
Triangle = SDL-0/Y
Circle = SDL-0/B
Cross = SDL-0/A
Square = SDL-0/X
Select = SDL-0/Back
Start = SDL-0/Start
L1 = SDL-0/LeftShoulder
R1 = SDL-0/RightShoulder
L2 = SDL-0/+LeftTrigger
R2 = SDL-0/+RightTrigger
L3 = SDL-0/LeftStick
R3 = SDL-0/RightStick
LLeft = SDL-0/-LeftX
LRight = SDL-0/+LeftX
LDown = SDL-0/+LeftY
LUp = SDL-0/-LeftY
RLeft = SDL-0/-RightX
RRight = SDL-0/+RightX
RDown = SDL-0/+RightY
RUp = SDL-0/-RightY
Analog = SDL-0/Guide
SmallMotor = SDL-0/SmallMotor
LargeMotor = SDL-0/LargeMotor

[InputSources]
SDL = true
`;
const SETUP_FILES = {
  pcsx2: { 'portable.ini': '', 'inis/PCSX2.ini': PAD_PCSX2 },
  duckstation: { 'portable.txt': '', 'settings.ini': PAD_DUCK },
  dolphin: { 'portable.txt': '', 'User/Config/Dolphin.ini': '[Display]\nFullscreen = True\n[Interface]\nConfirmStop = False\nUsePanicHandlers = False\n' },
  mgba: { 'portable.ini': '' },
  ryujinx: { 'portable/': null },
  shadps4: { 'user/': null },
  azahar: { 'user/': null }
};

const exists = p => { try { fs.accessSync(p); return true; } catch { return false; } };
const loadCfg = home => require('./safe').readJson(path.join(home, 'config.json'), {}) || {};
const saveCfg = (home, c) => require('./safe').writeJson(path.join(home, 'config.json'), c, 2);
const emuHome = home => path.join(home, 'emulators');

// ---------- Where each emulator keeps BIOS / firmware ----------
function emuFor(home, sys) {
  const c = (loadCfg(home).emulators || {})[sys];
  return c && c.exe && exists(c.exe) ? { name: c.name || '', dir: path.dirname(c.exe) } : null;
}
function iniValue(file, section, key) {
  let t = ''; try { t = fs.readFileSync(file, 'utf8'); } catch { return null; }
  let inSec = false;
  for (const line of t.split(/\r?\n/)) {
    const s = line.match(/^\s*\[(.+)\]\s*$/); if (s) { inSec = s[1] === section; continue; }
    const m = inSec && line.match(/^\s*([^=]+?)\s*=\s*(.*)$/); if (m && m[1] === key) return m[2].trim();
  }
  return null;
}
const PLACES = {
  ps2(home) {
    const e = emuFor(home, 'ps2'); if (!e) return null;
    const portable = exists(path.join(e.dir, 'portable.ini')) || exists(path.join(e.dir, 'portable.txt')) || exists(path.join(e.dir, 'inis'));
    const base = portable ? e.dir : path.join(os.homedir(), 'Documents', 'PCSX2');
    const b = iniValue(path.join(base, 'inis', 'PCSX2.ini'), 'Folders', 'Bios');
    return { bios: b ? path.resolve(base, b) : path.join(base, 'bios'), emulator: e.name };
  },
  ps1(home) {
    const e = emuFor(home, 'ps1'); if (!e) return null;
    const base = exists(path.join(e.dir, 'portable.txt')) ? e.dir : path.join(os.homedir(), 'Documents', 'DuckStation');
    return { bios: path.join(base, 'bios'), emulator: e.name };
  },
  switch(home) {
    const e = emuFor(home, 'switch'); if (!e) return null;
    const base = exists(path.join(e.dir, 'portable')) ? path.join(e.dir, 'portable') : path.join(APPDATA, 'Ryujinx');
    return { keys: path.join(base, 'system'), firmware: path.join(base, 'bis', 'system', 'Contents', 'registered'), emulator: e.name };
  },
  ps4(home) {
    const e = emuFor(home, 'ps4'); if (!e) return null;
    const base = exists(path.join(e.dir, 'user')) ? path.join(e.dir, 'user') : path.join(APPDATA, 'shadPS4');
    return { modules: path.join(base, 'sys_modules'), emulator: e.name };
  }
};

const files = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(x => x.isFile()).map(x => path.join(d, x.name)); } catch { return []; } };
const size = p => { try { return fs.statSync(p).size; } catch { return 0; } };
const isPs2Bios = p => /\.(bin|rom0?)$/i.test(p) && size(p) === 4 * 1024 * 1024;
const isPs1Bios = p => /\.(bin|rom)$/i.test(p) && size(p) === 512 * 1024;
const isKeys = p => /prod\.keys$/i.test(p) && /header_key\s*=/.test((() => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } })());

// What every console needs and whether it is there. required: the console won't start games without it.
function status(home) {
  const out = [];
  const p2 = PLACES.ps2(home);
  if (p2) out.push({ sys: 'ps2', label: 'PlayStation 2', emulator: p2.emulator, items: [{ kind: 'bios', label: 'PS2 BIOS', required: true, ok: files(p2.bios).some(isPs2Bios), where: p2.bios, hint: 'A 4 MB .bin file from your own PS2 (e.g. SCPH-xxxxx.bin)' }] });
  const p1 = PLACES.ps1(home);
  if (p1) out.push({ sys: 'ps1', label: 'PlayStation', emulator: p1.emulator, items: [{ kind: 'bios', label: 'PS1 BIOS', required: true, ok: files(p1.bios).some(isPs1Bios), where: p1.bios, hint: 'A 512 KB .bin file from your own PS1 (e.g. scph5501.bin)' }] });
  const sw = PLACES.switch(home);
  if (sw) out.push({ sys: 'switch', label: 'Nintendo Switch', emulator: sw.emulator, items: [
    { kind: 'keys', label: 'Keys (prod.keys)', required: true, ok: isKeys(path.join(sw.keys, 'prod.keys')), where: sw.keys, hint: 'prod.keys dumped from your own Switch' },
    { kind: 'firmware', label: 'Firmware', required: true, ok: (() => { try { return fs.readdirSync(sw.firmware).length > 50; } catch { return false; } })(), where: sw.firmware, hint: 'The firmware .zip (or folder of .nca files) dumped from your own Switch' }] });
  const p4 = PLACES.ps4(home);
  if (p4) out.push({ sys: 'ps4', label: 'PlayStation 4', emulator: p4.emulator, items: [{ kind: 'modules', label: 'System modules', required: false, ok: files(p4.modules).some(f => /\.s?prx$/i.test(f)), where: p4.modules, hint: 'Optional. The sys_modules folder (.sprx files) from your own PS4; a few games need it' }] });
  const nothing = { gba: ['Game Boy Advance', 'mGBA'], nds: ['Nintendo DS', 'melonDS'], '3ds': ['Nintendo 3DS', 'Azahar'], psp: ['PSP', 'PPSSPP'], gc: ['GameCube & Wii', 'Dolphin'] };
  for (const [sys, [label, name]] of Object.entries(nothing)) if (emuFor(home, sys)) out.push({ sys, label, emulator: name, items: [{ kind: 'none', label: 'No BIOS needed', required: false, ok: true }] });
  return out;
}

// ---------- Importing the person's own files ----------
function walk(dir, depth, out = []) {
  if (depth < 0) return out;
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(\$recycle\.bin|system volume information|windows|program files.*)$/i.test(e.name)) walk(p, depth - 1, out); }
    else out.push(p);
  }
  return out;
}

// "Firmware 23.0.0.zip" -> 23000000, so the newest of several firmware zips is used
const ver = f => { const m = path.basename(f).match(/(\d+)\.(\d+)\.(\d+)/); return m ? (+m[1]) * 1e6 + (+m[2]) * 1e3 + (+m[3]) : 0; };

async function installFirmware(src, dst) {
  // From a .zip (extracted with Windows' own tar) or a folder of .nca files. Ryujinx keeps each NCA as <name>.nca\00
  let dir = src, tmp = null;
  if (/\.zip$/i.test(src)) {
    tmp = path.join(os.tmpdir(), 'orbit-fw-' + Date.now()); fs.mkdirSync(tmp, { recursive: true });
    await new Promise((res, rej) => execFile('tar', ['-xf', src, '-C', tmp], { windowsHide: true }, e => e ? rej(e) : res()));
    dir = tmp;
  }
  const ncas = walk(dir, 3).filter(f => /\.nca$/i.test(f));
  if (ncas.length < 50) { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('That does not look like Switch firmware (no .nca files).'); }
  fs.rmSync(dst, { recursive: true, force: true });
  for (const f of ncas) {
    const name = path.basename(f).replace(/\.cnmt\.nca$/i, '.nca');
    fs.mkdirSync(path.join(dst, name), { recursive: true });
    fs.copyFileSync(f, path.join(dst, name, '00'));
  }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  return ncas.length;
}

// Adds one picked file/folder (or everything found on a drive with kind 'search'). Returns what was added.
async function importFiles(home, sys, kind, src) {
  const added = [];
  const st = fs.statSync(src);
  const pool = st.isDirectory() ? walk(src, kind === 'search' ? 6 : 3) : [src];
  const copyTo = (f, dir) => { fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(f, path.join(dir, path.basename(f))); };
  const want = k => kind === 'search' || kind === k;

  const p2 = PLACES.ps2(home);
  if (p2 && (sys === 'ps2' || kind === 'search') && want('bios')) for (const f of pool.filter(isPs2Bios)) {
    copyTo(f, p2.bios);
    for (const extra of ['.mec', '.nvm']) { const x = f.replace(/\.[^.]+$/, extra); if (exists(x)) copyTo(x, p2.bios); }
    added.push('PS2 BIOS: ' + path.basename(f));
  }
  const p1 = PLACES.ps1(home);
  if (p1 && (sys === 'ps1' || kind === 'search') && want('bios')) for (const f of pool.filter(isPs1Bios)) { copyTo(f, p1.bios); added.push('PS1 BIOS: ' + path.basename(f)); }
  const sw = PLACES.switch(home);
  if (sw && (sys === 'switch' || kind === 'search')) {
    if (want('keys')) { const k = pool.find(isKeys); if (k) { copyTo(k, sw.keys); const t = path.join(path.dirname(k), 'title.keys'); if (exists(t)) copyTo(t, sw.keys); added.push('Switch keys'); } }
    if (want('firmware')) {
      let fw = st.isDirectory() && kind !== 'search' ? src : pool.filter(f => /firmware.*\.zip$/i.test(path.basename(f))).sort((a, b) => ver(a) - ver(b)).pop();
      if (!fw && kind === 'firmware' && /\.zip$/i.test(src)) fw = src;
      if (fw) added.push(`Switch firmware (${await installFirmware(fw, sw.firmware)} files)`);
    }
  }
  const p4 = PLACES.ps4(home);
  if (p4 && (sys === 'ps4' || kind === 'search') && want('modules')) {
    const mods = pool.filter(f => /\.s?prx$/i.test(f) && /sys_?modules?|system/i.test(path.dirname(f)));
    for (const f of mods) copyTo(f, p4.modules);
    if (mods.length) added.push(`PS4 system modules (${mods.length} files)`);
  }
  if (!added.length) throw new Error(kind === 'search' ? 'No BIOS, keys or firmware were found there.' : 'That file is not the right one for this console.');
  return added;
}

// ---------- Download and update (only when asked: it uses data) ----------
const UA = { 'User-Agent': 'Orbit' };
const ownDir = (home, e) => path.join(emuHome(home), e.dir);
const version = dir => { try { return fs.readFileSync(path.join(dir, '.orbit-version'), 'utf8').trim(); } catch { return ''; } };
const json = async u => { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'the download page is busy, try again in an hour' : `the download page answered ${r.status}`); return r.json(); };

// The newest version its maker offers: { version, name, url, size, sha256 }
async function latest(e) {
  const f = e.from;
  if (f.dolphin) {
    const j = await json(f.dolphin), a = (j.artifacts || []).find(x => /^Windows x64$/i.test(x.system));
    if (!a) throw new Error('no Windows version was found');
    return { version: j.shortrev, name: path.posix.basename(new URL(a.url).pathname), url: a.url };
  }
  const rel = await json(f.github ? `https://api.github.com/repos/${f.github}/releases/latest` : f.forgejo + '/releases/latest');
  const a = (rel.assets || []).find(x => f.asset.test(x.name));
  if (!rel.tag_name || !a) throw new Error('no Windows version was found');
  // some makers always use the same tag ("latest"): then the date tells versions apart
  return { version: /\d/.test(rel.tag_name) ? rel.tag_name : `${rel.tag_name} ${String(rel.published_at).slice(0, 10)}`, name: a.name, url: a.browser_download_url, size: a.size,
    sha256: /^sha256:/.test(a.digest || '') ? a.digest.slice(7) : '' };
}

// Downloads to a file and checks it is complete (size, and the maker's checksum when there is one)
async function download(rel, file, onPart) {
  if (!/^https:\/\//.test(rel.url)) throw new Error('not a safe address');
  const stop = new AbortController(); let quiet = setTimeout(() => stop.abort(), 60000);
  try {
    const r = await fetch(rel.url, { headers: UA, signal: stop.signal });
    if (!r.ok || !/^https:/.test(r.url)) throw new Error(`the download answered ${r.status}`);
    const all = rel.size || +r.headers.get('content-length') || 0, sum = require('crypto').createHash('sha256'), out = await fsp.open(file, 'w');
    let got = 0;
    try { for await (const part of r.body) { clearTimeout(quiet); quiet = setTimeout(() => stop.abort(), 60000); await out.write(part); sum.update(part); got += part.length; onPart(got, all); } }
    finally { await out.close(); }
    if (all && got !== all) throw new Error('the download was incomplete');
    if (rel.sha256 && sum.digest('hex') !== rel.sha256.toLowerCase()) throw new Error("the download doesn't match its maker's checksum");
  } catch (err) { throw stop.signal.aborted ? new Error('the internet connection stopped answering') : err; }
  finally { clearTimeout(quiet); }
}

// The folder in the download that holds the program itself
function findProgram(dir, exe, depth = 3) {
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
  if (ents.some(x => x.isFile() && x.name.toLowerCase() === exe.toLowerCase())) return dir;
  if (depth) for (const x of ents) if (x.isDirectory()) { const f = findProgram(path.join(dir, x.name), exe, depth - 1); if (f) return f; }
  return null;
}

// Gets the newest version of one emulator and puts it in place. Settings and saves already there are kept.
async function install(home, e, progress = () => {}) {
  const dst = ownDir(home, e), work = path.join(emuHome(home), '.get-' + e.id), here = exists(path.join(dst, e.exe));
  progress({ phase: 'Checking', pct: 0 });
  const rel = await latest(e);
  if (here && version(dst) === rel.version) return { changed: false, version: rel.version };
  fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(path.join(work, 'x'), { recursive: true });
  try {
    const file = path.join(work, path.basename(rel.name));
    await download(rel, file, (got, all) => progress({ phase: 'Downloading', pct: all ? Math.floor(got / all * 100) : 0, mb: Math.round((all || got) / 1048576) }));
    progress({ phase: 'Installing', pct: 100 });
    await new Promise((res, rej) => execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', file, '-C', path.join(work, 'x')], { windowsHide: true, timeout: 5 * 60000 },
      err => err ? rej(new Error('Windows could not unpack it')) : res()));
    const from = findProgram(path.join(work, 'x'), e.exe);
    if (!from) throw new Error('the program was not in the download');
    if (here) await fsp.cp(from, dst, { recursive: true, force: true });     // program files only: settings and saves are not in the download
    else { fs.rmSync(dst, { recursive: true, force: true }); try { fs.renameSync(from, dst); } catch { await fsp.cp(from, dst, { recursive: true }); } }
    setUp(home, e);
    fs.writeFileSync(path.join(dst, '.orbit-version'), rel.version);
    return { changed: true, version: rel.version };
  } finally { try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} }
}

// Full screen, controller and portable mode; and its consoles use it from now on (unless they already have a working one)
function setUp(home, e) {
  const dst = ownDir(home, e);
  for (const [rel, text] of Object.entries(SETUP_FILES[e.id] || {})) {
    const p = path.join(dst, rel);
    if (rel.endsWith('/')) { fs.mkdirSync(p, { recursive: true }); continue; }
    if (!exists(p)) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  }
  const cfg = loadCfg(home); cfg.emulators = cfg.emulators || {};
  for (const sys of e.systems) { const cur = cfg.emulators[sys]; if (!(cur && cur.exe && exists(cur.exe))) cfg.emulators[sys] = { name: e.name, exe: path.join(dst, e.exe), args: e.args }; }
  saveCfg(home, cfg);
}

// Every emulator Orbit knows. state: 'none' = not on this PC, 'orbit' = downloaded by Orbit, 'own' = the person's own
function list(home) {
  const cfg = loadCfg(home).emulators || {};
  return EMUS.map(e => {
    const cur = e.systems.map(s => cfg[s]).find(c => c && c.exe && exists(c.exe)), mine = exists(path.join(ownDir(home, e), e.exe));
    const own = cur && path.dirname(cur.exe).toLowerCase() !== ownDir(home, e).toLowerCase();
    return { id: e.id, name: own ? cur.name || e.name : e.name, label: e.label, site: e.site, state: own ? 'own' : mine && cur ? 'orbit' : 'none', version: mine && !own ? version(ownDir(home, e)) : '' };
  });
}

// One at a time. ids: which ones; 'missing' = all that aren't on this PC yet; 'installed' = look for updates of Orbit's own
function downloader(home, { log = () => {}, done = () => {} } = {}) {
  const st = { running: false, now: null, queue: [], errors: {}, changed: [] };
  async function run() {
    if (st.running) return; st.running = true;
    while (st.queue.length) {
      const id = st.queue.shift(), e = EMUS.find(x => x.id === id); st.now = { id: e.id, name: e.name, phase: 'Checking', pct: 0 };
      try { const r = await install(home, e, p => Object.assign(st.now, p)); log('emulator', e.name, r.version, r.changed ? 'installed' : 'is up to date'); if (r.changed) st.changed.push(`${e.name} ${r.version}`); }
      catch (err) { const m = err.cause && /ENOTFOUND|ECONN|ETIMEDOUT/.test(err.cause.code || '') ? 'no internet connection' : err.message; st.errors[e.id] = m; log('emulator', e.name, 'failed:', m); }
    }
    st.now = null; st.running = false; if (st.changed.length) done(st.changed);
  }
  return {
    state: () => st,
    get(ids) {
      const all = list(home), want = ids === 'missing' ? all.filter(e => e.state === 'none') : ids === 'installed' ? all.filter(e => e.state === 'orbit') : all.filter(e => [].concat(ids).includes(e.id) && e.state !== 'own');
      if (!st.running) st.changed = [];
      for (const e of want) if (!st.queue.includes(e.id) && !(st.now && st.now.id === e.id)) { delete st.errors[e.id]; st.queue.push(e.id); }
      run(); return st;
    }
  };
}

module.exports = { EMUS, latest, install, list, downloader, status, importFiles };
