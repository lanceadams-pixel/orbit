// Helper programs Orbit can use. Nothing is downloaded until you press "Set up" in Settings › Game extras and
// say yes to the file name, source and size shown. Each goes in its own new folder: <Orbit home>\tools\<tool>\<version>.
// All are open source, from their official GitHub release pages.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile, spawn } = require('child_process');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { writeJson, readJson } = require('./safe');

const TOOLS = {
  presentmon: { name: 'PresentMon', repo: 'GameTechDev/PresentMon', asset: /^PresentMon-[\d.]+-x64\.exe$/, licence: 'MIT', what: 'Reads the real frame rate of the game you are playing' },
  antimicrox: { name: 'AntiMicroX', repo: 'AntiMicroX/antimicrox', asset: /PortableWindows-AMD64\.zip$/, unzip: true, exe: /^antimicrox\.exe$/i, licence: 'GPL-3.0', what: 'Lets the controller act as keyboard and mouse in games without controller support' },
  sunshine: { name: 'Sunshine', repo: 'LizardByte/Sunshine', asset: /^Sunshine-Windows-AMD64-installer\.msi$/, installer: true, licence: 'GPL-3.0', what: 'Stream your games to a phone, tablet or TV with the free Moonlight app',
    installed: () => ['C:\\Program Files\\Sunshine\\sunshine.exe'].find(f => fs.existsSync(f)) },
  legendary: { name: 'Legendary', repo: 'derrod/legendary', asset: /^legendary_windows_x64\.exe$/, licence: 'GPL-3.0', what: 'Installs and updates Epic games (the tool the Heroic launcher uses)' },
  gogdl: { name: 'gogdl', repo: 'Heroic-Games-Launcher/heroic-gogdl', asset: /^gogdl_windows_x86_64\.exe$/, licence: 'GPL-3.0', what: 'Installs and updates GOG games (from the Heroic launcher)' },
  nile: { name: 'Nile', repo: 'imLinguin/nile', asset: /^nile_windows_x86_64\.exe$/, licence: 'GPL-3.0', what: 'Installs and updates Amazon Prime games (from the Heroic launcher)' }
};

module.exports = function tools({ HOME, log }) {
  const DIR = path.join(HOME, 'tools');
  const STATE = path.join(DIR, 'tools.json');
  const read = () => readJson(STATE, {});
  const save = s => { fs.mkdirSync(DIR, { recursive: true }); writeJson(STATE, s, 2); };
  const busy = {};   // name → { got, total, step }

  function exeOf(name) {
    const t = TOOLS[name], s = read()[name];
    if (t && t.installed) return t.installed() || null;      // installed by its own installer: only there when that finished
    return s && s.exe && fs.existsSync(s.exe) ? s.exe : null;
  }
  const has = name => !!exeOf(name);

  async function release(name) {
    const t = TOOLS[name]; if (!t) throw new Error('Unknown tool.');
    const r = await fetch(`https://api.github.com/repos/${t.repo}/releases/latest`, { headers: { 'User-Agent': 'Orbit', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
    const j = await r.json(), a = (j.assets || []).find(x => t.asset.test(x.name));
    if (!a) throw new Error('The download was not found on the release page.');
    return { file: a.name, url: a.browser_download_url, size: a.size, sizeText: (a.size / 1048576).toFixed(1) + ' MB', version: String(j.tag_name || '').replace(/^v/, ''), source: `github.com/${t.repo}/releases` };
  }

  function list() {
    const s = read();
    return Object.entries(TOOLS).map(([id, t]) => ({ id, name: t.name, what: t.what, licence: t.licence, installed: has(id), version: (s[id] || {}).version || '', busy: busy[id] || null, installer: !!t.installer }));
  }

  function findExe(dir, re, depth = 3) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isFile() && re.test(e.name)) return f;
      if (e.isDirectory() && depth > 0) { const x = findExe(f, re, depth - 1); if (x) return x; }
    }
    return null;
  }

  // Only called after you said yes to the details from release()
  async function setup(name, expectUrl) {
    const t = TOOLS[name]; if (!t) return { ok: false, error: 'Unknown tool.' };
    if (busy[name] && !busy[name].error) return { ok: false, error: 'Already setting it up.' };
    busy[name] = { got: 0, total: 0, step: 'Starting' };      // (set first, so pressing Set up twice can't download it twice)
    let rel, dest;
    try {
      rel = await release(name);
      if (expectUrl && expectUrl !== rel.url) { delete busy[name]; return { ok: false, error: 'The download changed since you said yes. Try again.' }; }
      dest = path.join(DIR, name, rel.version || 'latest');
      if (fs.existsSync(dest) && fs.readdirSync(dest).length) dest += '-' + Date.now();   // always a new, empty folder
      await fsp.mkdir(dest, { recursive: true });
    } catch (e) { delete busy[name]; throw e; }
    busy[name] = { got: 0, total: rel.size, step: 'Downloading' };
    (async () => {
      try {
        const file = path.join(dest, rel.file);
        const r = await fetch(rel.url, { headers: { 'User-Agent': 'Orbit' } });
        if (!r.ok || !r.body) throw new Error('Download failed (' + r.status + ').');
        const count = new Transform({ transform(chunk, enc, cb) { busy[name].got += chunk.length; cb(null, chunk); } });
        await pipeline(Readable.fromWeb(r.body), count, fs.createWriteStream(file));      // a full disk or lost connection ends up in the catch below
        if (fs.statSync(file).size !== rel.size) throw new Error('The download was incomplete.');
        let exe = file;
        if (t.unzip) {
          busy[name].step = 'Unpacking';
          const into = path.join(dest, 'files');
          await new Promise((res, rej) => execFile('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${file.replace(/'/g, "''")}' -DestinationPath '${into.replace(/'/g, "''")}' -Force`], { windowsHide: true, timeout: 300000 }, e => e ? rej(e) : res()));
          exe = findExe(into, t.exe);
          if (!exe) throw new Error('The program was not found in the download.');
        }
        if (t.installer) {
          busy[name].step = 'Installer open';
          spawn('msiexec.exe', ['/i', file], { detached: true, stdio: 'ignore' }).on('error', e => log('installer', e.message)).unref();   // its own window; you answer the Windows prompts
        }
        const s = read(); s[name] = { version: rel.version, dir: dest, exe, file: rel.file, at: Date.now() }; save(s);
        log('tool ready', name, rel.version, dest);
        delete busy[name];
      } catch (e) { log('tool setup failed', name, e.message); busy[name] = { error: e.message }; setTimeout(() => { if (busy[name] && busy[name].error) delete busy[name]; }, 60000); }
    })();
    return { ok: true };
  }

  return { TOOLS, list, release, setup, has, exeOf };
};
