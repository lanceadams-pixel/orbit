// More stores, found automatically: Xbox app / Game Pass, EA app, Battle.net, Amazon Games and itch.io.
// Read-only: looks at Windows' list of installed programs and the stores' own folders. Covers come from Steam by name.
const fs = require('fs');
const path = require('path');
const ask = require('util').promisify(require('child_process').execFile);

async function regTree(key) {
  try {
    const { stdout: out } = await ask('reg', ['query', key, '/s'], { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    const tree = {}; let cur = null;
    for (const line of out.split(/\r?\n/)) {
      if (/^HKEY_/.test(line)) { cur = tree[line.trim()] = {}; continue; }
      const m = line.match(/^\s{4}(.+?)\s{4}REG_\w+\s{4}(.*)$/);
      if (m && cur) cur[m[1].toLowerCase()] = m[2];
    }
    return tree;
  } catch { return {}; }
}
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const clean = s => String(s || '').replace(/\s*\(.*?\)\s*$/, '').replace(/[™®]/g, '').trim();

// The biggest .exe in a folder (the game itself, not its helpers)
function mainExe(dir) {
  const skip = /unins|crash[-_ ]?(report|handler|pad|dump|sender|util|monitor)|redist|setup|helper|report|vc_?redist|dxsetup|prereq|easyanticheat|cef|update|touchup|cleanup|activation|\beac\b|^eac_|battleye/i;
  let best = null;
  (function walk(d, depth) {
    let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const f = path.join(d, e.name);
      if (e.isDirectory() && depth < 3 && !/^(_commonredist|redist|__installer|support|directx|installers?)$/i.test(e.name)) walk(f, depth + 1);
      else if (e.isFile() && /\.exe$/i.test(e.name) && !skip.test(e.name)) { let s = 0; try { s = fs.statSync(f).size; } catch {} if (!best || s > best.s) best = { f, s }; }
    }
  })(dir, 0);
  return best && best.f;
}

// Windows' "Installed apps" list (both 64- and 32-bit, machine and user)
async function uninstallEntries() {
  const keys = ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'];
  const out = [];
  for (const tree of await Promise.all(keys.map(regTree))) for (const [key, v] of Object.entries(tree)) if (v.displayname) out.push({ key, ...v });
  return out;
}

// Battle.net: the uninstall line names the game ("--uid=fenris"); the launcher starts it with its product code
const BNET = { wow: 'WoW', wow_classic: 'WoWC', fenris: 'Fen', osi: 'OSI', diablo3: 'D3', hs_beta: 'WTCG', hearthstone: 'WTCG', prometheus: 'Pro', overwatch: 'Pro', s2: 'S2', s1: 'S1', heroes: 'Hero',
  w3: 'W3', viper: 'VIPR', odin: 'ODIN', lazarus: 'LAZR', zeus: 'ZEUS', fore: 'FORE', auks: 'AUKS', anbs: 'ANBS', rtro: 'RTRO', gryphon: 'GRY', aqua: 'AQUA', wlby: 'WLBY', spot: 'SPOT' };

async function scanUninstall() {
  const games = [], seen = new Set();
  const bnetExe = ['C:\\Program Files (x86)\\Battle.net\\Battle.net.exe', 'C:\\Program Files\\Battle.net\\Battle.net.exe'].find(f => fs.existsSync(f));
  for (const v of await uninstallEntries()) {
    const un = v.uninstallstring || '', dir = (v.installlocation || '').replace(/"/g, '').replace(/[\\/]+$/, ''), title = clean(v.displayname);
    if (!title || /redistributable|runtime|launcher|battle\.net$|^ea app$|amazon games$|^itch$|anticheat|directx|visual c\+\+/i.test(title)) continue;
    let g = null;
    if (/Amazon Game Remover/i.test(un)) {   // Amazon Games: "Amazon Game Remover.exe -m Game -p <id>"
      const id = (un.match(/-p\s+([\w-]+)/) || [])[1]; if (!id) continue;
      g = { id: 'amazon-' + id, source: 'Amazon Games', launch: { type: 'url', url: 'amazon-games://play/' + id } };
    } else if (/Battle\.net/i.test(un) && /--uid=/i.test(un)) {
      const uid = (un.match(/--uid=([\w_-]+)/i) || [])[1] || '', code = BNET[uid.toLowerCase()] || BNET[uid.toLowerCase().replace(/_.*$/, '')];
      if (code && bnetExe) g = { id: 'bnet-' + slug(uid), source: 'Battle.net', launch: { type: 'exe', path: bnetExe, args: ['--exec=launch ' + code], cwd: path.dirname(bnetExe) } };
      else if (dir) { const exe = mainExe(dir); if (exe) g = { id: 'bnet-' + slug(uid || title), source: 'Battle.net', launch: { type: 'exe', path: exe, args: [], cwd: path.dirname(exe) } }; }
    } else if (/EA Desktop|EAInstaller|__Installer\\(Cleanup|Touchup)|Origin/i.test(un) && /Electronic Arts|EA /i.test((v.publisher || '') + ' ' + un) && dir && fs.existsSync(dir)) {
      const exe = mainExe(dir); if (exe) g = { id: 'ea-' + slug(title), source: 'EA app', launch: { type: 'exe', path: exe, args: [], cwd: path.dirname(exe) } };
    }
    if (!g || seen.has(g.id)) continue;
    seen.add(g.id);
    games.push({ ...g, title, platform: 'pc', installDir: dir || undefined, art: { byName: title } });
  }
  return games;
}

// itch.io app: every game it installs gets its own folder under %APPDATA%\itch\apps
function scanItch() {
  const root = path.join(process.env.APPDATA || '', 'itch', 'apps'), games = [];
  let dirs = []; try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { return games; }
  for (const d of dirs) {
    const dir = path.join(root, d.name), exe = mainExe(dir); if (!exe) continue;
    games.push({ id: 'itch-' + slug(d.name), title: d.name, platform: 'pc', source: 'itch.io', installDir: dir, launch: { type: 'exe', path: exe, args: [], cwd: path.dirname(exe) }, art: { byName: d.name } });
  }
  return games;
}

// Xbox app / Game Pass: Store apps that carry a MicrosoftGame.config (only games have one)
async function scanXbox() {
  const ps = `$ErrorActionPreference='SilentlyContinue'; Get-AppxPackage | Where-Object { -not $_.IsFramework -and $_.InstallLocation -and (Test-Path (Join-Path $_.InstallLocation 'MicrosoftGame.config')) } | ForEach-Object {
    [xml]$x = Get-Content -LiteralPath (Join-Path $_.InstallLocation 'MicrosoftGame.config') -Raw
    $m = Get-AppxPackageManifest $_
    $app = @($m.Package.Applications.Application)[0].Id
    [pscustomobject]@{ pfn = $_.PackageFamilyName; dir = $_.InstallLocation; app = $app; name = $x.Game.ShellVisuals.DefaultDisplayName; title = $m.Package.Properties.DisplayName }
  } | ConvertTo-Json -Compress`;
  try {
    const out = (await ask('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();
    if (!out) return [];
    const list = [].concat(JSON.parse(out));
    return list.filter(p => p.pfn && p.app).map(p => {
      const title = clean(/^ms-resource:/i.test(p.name || '') ? (/^ms-resource:/i.test(p.title || '') ? p.pfn.split('_')[0].replace(/^[^.]+\./, '') : p.title) : (p.name || p.title));
      return { id: 'xbox-' + slug(p.pfn.split('_')[0]), title, platform: 'pc', source: 'Xbox', installDir: p.dir, launch: { type: 'url', url: `shell:AppsFolder\\${p.pfn}!${p.app}` }, art: { byName: title } };
    });
  } catch { return []; }
}

async function scanStores(cfg) {
  if (cfg && cfg.moreStores === false) return [];
  const [xbox, listed] = await Promise.all([scanXbox(), scanUninstall()]), all = [...xbox, ...listed, ...scanItch()];
  const ids = new Set(); return all.filter(g => !ids.has(g.id) && ids.add(g.id));
}

module.exports = { scanStores, scanXbox, scanUninstall, scanItch, mainExe };
