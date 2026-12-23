// Finds installed games (Steam, Epic, ROM folders) and saves their artwork locally.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const PLATFORMS = require('./platforms');

const steam = require('./steam');   // where Steam is, on any drive
const EPIC_MANIFESTS = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests';
const EPIC_CATCACHE = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Catalog\\catcache.bin';
const STEAM_TOOL_NAME = /steamworks|redistributable|proton|steam linux runtime|steamvr|dedicated server|soundtrack|\bsdk\b/i;

const exists = p => fs.existsSync(p);
const readText = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };

// ---------- Steam ----------
function vdfValues(text, key) {
  const out = [];
  const re = new RegExp(`"${key}"\\s+"([^"]*)"`, 'gi');
  let m; while ((m = re.exec(text))) out.push(m[1].replace(/\\\\/g, '\\'));
  return out;
}

function scanSteam(cfg) {
  const games = [];
  const exclude = new Set((cfg.steamExcludeAppIds || []).map(String));
  for (const dir of steam.libraries()) {
    let files = []; try { files = fs.readdirSync(dir).filter(f => /^appmanifest_\d+\.acf$/.test(f)); } catch { continue; }
    for (const f of files) {
      const t = readText(path.join(dir, f)); if (!t) continue;
      const appid = vdfValues(t, 'appid')[0], name = vdfValues(t, 'name')[0], installdir = vdfValues(t, 'installdir')[0];
      const flags = parseInt(vdfValues(t, 'StateFlags')[0] || '0', 10);
      if (!appid || !name || exclude.has(appid) || STEAM_TOOL_NAME.test(name)) continue;
      if (!(flags & 4)) continue; // not fully installed
      games.push({
        id: `steam-${appid}`, title: name, platform: 'pc', source: 'Steam',
        launch: { type: 'url', url: `steam://rungameid/${appid}` },
        installDir: installdir ? path.join(dir, 'common', installdir) : undefined,
        art: { steamAppId: appid }
      });
    }
  }
  return games;
}

// ---------- Epic ----------
function epicCatalog() {
  const raw = readText(EPIC_CATCACHE); if (!raw) return {};
  try {
    const items = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    const map = {}; for (const it of items) map[it.id] = it; return map;
  } catch { return {}; }
}

function scanEpic() {
  const games = [];
  let files = []; try { files = fs.readdirSync(EPIC_MANIFESTS).filter(f => f.endsWith('.item')); } catch { return games; }
  const cat = epicCatalog();
  for (const f of files) {
    let j; try { j = JSON.parse(readText(path.join(EPIC_MANIFESTS, f))); } catch { continue; }
    if (!j.bIsApplication || (j.MainGameAppName && j.MainGameAppName !== j.AppName)) continue;
    if (j.bIsIncompleteInstall) continue;
    const ns = j.CatalogNamespace, item = j.CatalogItemId;
    const imgs = {}; for (const k of (cat[item] && cat[item].keyImages) || []) imgs[k.type] = k.url;
    games.push({
      id: `epic-${j.AppName}`, title: j.DisplayName, platform: 'pc', source: 'Epic Games',
      launch: { type: 'url', url: `com.epicgames.launcher://apps/${ns}%3A${item}%3A${j.AppName}?action=launch&silent=true` },
      installDir: j.InstallLocation || undefined,
      art: { front: imgs.DieselGameBoxTall || imgs.OfferImageTall || imgs.Thumbnail, hero: imgs.DieselGameBox || imgs.OfferImageWide, logo: imgs.DieselGameBoxLogo }
    });
  }
  return games;
}

// The new Epic launcher (December 2026) keeps its list in the user's folder instead: installations.jsonl is a running log,
// one line per change, so the last line for each installation wins. Same ids as before (epic-<AppName>), so play time stays.
const EPIC2 = path.join(process.env.LOCALAPPDATA || '', 'com.epicgames.eglv2');
function scanEpic2() {
  const games = [], last = {};
  const raw = readText(path.join(EPIC2, 'installations.jsonl')); if (!raw) return games;
  for (const line of raw.split(/\r?\n/)) {
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j && j.installationId) last[j.installationId] = j;
  }
  let cat = {}; try { cat = JSON.parse(readText(path.join(EPIC2, 'cache', 'prod', 'catalog-cache.json'))).items || {}; } catch {}
  for (const j of Object.values(last)) {
    if (!j.complete || j.removed || j.deleted || j.uninstalled || !j.launchExecutable || j.namespace === 'ue' || !j.artifactId) continue;
    if (!j.dir || !exists(path.join(j.dir, j.launchExecutable))) continue;
    const it = (cat[j.itemId] && cat[j.itemId].item) || {};
    const imgs = {}; for (const k of it.keyImages || []) imgs[k.type] = k.url;
    games.push({
      id: `epic-${j.artifactId}`, title: it.title || j.artifactId, platform: 'pc', source: 'Epic Games',
      launch: { type: 'url', url: `com.epicgames.launcher://apps/${j.namespace}%3A${j.itemId}%3A${j.artifactId}?action=launch&silent=true` },
      installDir: j.dir,
      art: { front: imgs.DieselGameBoxTall || imgs.OfferImageTall || imgs.Thumbnail, hero: imgs.DieselGameBox || imgs.OfferImageWide, logo: imgs.DieselGameBoxLogo }
    });
  }
  return games;
}
const scanEpicAll = () => { const old = scanEpic(), ids = new Set(old.map(g => g.id)); return [...old, ...scanEpic2().filter(g => !ids.has(g.id))]; };

// ---------- GOG and Ubisoft Connect (from the registry; artwork matched on Steam by name) ----------
async function regTree(key) {
  try {
    const { stdout: out } = await require('util').promisify(require('child_process').execFile)('reg', ['query', key, '/s'], { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    const tree = {}; let cur = null;
    for (const line of out.split(/\r?\n/)) {
      if (/^HKEY_/.test(line)) { cur = tree[line.trim()] = {}; continue; }
      const m = line.match(/^\s{4}(.+?)\s{4}REG_\w+\s{4}(.*)$/);
      if (m && cur) cur[m[1].toLowerCase()] = m[2];
    }
    return tree;
  } catch { return {}; }
}
async function scanOther() {
  const games = [];
  for (const [key, v] of Object.entries(await regTree('HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games'))) {
    const exe = v.exe || (v.path && v.exefile ? path.join(v.path, v.exefile) : '');
    if (!v.gamename || !exe || !fs.existsSync(exe) || v.dependson) continue;      // (names are read in lower case) add-ons aren't games
    games.push({ id: 'gog-' + (v.gameid || path.basename(key)), title: v.gamename, platform: 'pc', source: 'GOG',
      launch: { type: 'exe', path: exe, args: v.launchparam ? v.launchparam.split(' ').filter(Boolean) : [], cwd: v.workingdir || v.path || path.dirname(exe) }, art: { byName: v.gamename } });
  }
  for (const [key, v] of Object.entries(await regTree('HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs'))) {
    const id = path.basename(key), dir = v.installdir;
    if (!/^\d+$/.test(id) || !dir || !fs.existsSync(dir)) continue;
    const title = path.basename(dir.replace(/[\\/]+$/, ''));
    games.push({ id: 'ubi-' + id, title, platform: 'pc', source: 'Ubisoft Connect', installDir: dir, launch: { type: 'url', url: 'uplay://launch/' + id + '/0' }, art: { byName: title } });
  }
  return games;
}
// ---------- Games added by hand (config "customGames") ----------
// [{ "title": "ELDEN RING", "exe": "D:\\Games\\ELDEN RING\\Game\\eldenring.exe", "args": [], "steamAppId": 1245620 }]
// steamAppId is only for the cover art; without it the art is looked up on Steam by title.
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game';
const customId = c => 'custom-' + (c.id || slug(c.title));
function scanCustom(cfg) {
  const games = [];
  for (const c of cfg.customGames || []) {
    if (!c || !c.title || !c.exe || !fs.existsSync(c.exe)) continue;
    const id = customId(c);
    games.push({ id, title: c.title, platform: 'pc', source: c.source || 'PC',
      launch: { type: 'exe', path: c.exe, args: Array.isArray(c.args) ? c.args : [], cwd: c.cwd || path.dirname(c.exe) },
      art: c.steamAppId ? { steamAppId: String(c.steamAppId) } : { byName: c.title } });
  }
  return games;
}

// Steam's store search: the Steam id of a game with this exact name (for its artwork).
// null = Steam doesn't have it; undefined = couldn't ask (no internet), so it is asked again at the next scan.
async function steamIdByName(name) {
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ''), want = norm(name);
  if (!want) return null;
  try {
    const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(name)}&cc=us&l=english`, { headers: { 'User-Agent': 'Mozilla/5.0 Orbit' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return undefined;
    const items = (await r.json()).items || [];
    const hit = items.find(i => norm(i.name) === want) || (want.length >= 4 && items.find(i => norm(i.name).startsWith(want)));
    return hit ? String(hit.id) : null;
  } catch { return undefined; }
}

// ---------- ROMs ----------
const EXT_TO_PLATFORM = {};
for (const [id, p] of Object.entries(PLATFORMS)) if (p && p.exts) for (const e of p.exts) EXT_TO_PLATFORM[e] = id;

function platformFromFolder(filePath) {
  const lower = path.dirname(filePath).toLowerCase().split(/[\\/]/); // folder names only, not the file name
  for (const [id, p] of Object.entries(PLATFORMS)) {
    if (!p || !p.hints) continue;
    if (lower.some(part => p.hints.some(h => part === h || part.includes(h)))) return id;
  }
  return null;
}

function cleanTitle(name) {
  return name.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function walk(dir, depth = 0, out = []) {
  if (depth > 4) return out;
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  if (ents.some(e => e.isDirectory() && e.name.toLowerCase() === 'sce_sys')) return out;   // a PS4 game folder (scanPs4 handles it)
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, depth + 1, out); else out.push(p);
  }
  return out;
}

// ---------- PS4 (shadPS4): game folders with eboot.bin and sce_sys\param.sfo ----------
function readSfo(file) {
  const out = {};
  try {
    const b = fs.readFileSync(file);
    if (b.readUInt32LE(0) !== 0x46535000) return out;   // "\0PSF"
    const keys = b.readUInt32LE(8), data = b.readUInt32LE(12), n = b.readUInt32LE(16);
    for (let i = 0; i < n; i++) {
      const e = 20 + i * 16;
      const kOff = b.readUInt16LE(e), fmt = b.readUInt16LE(e + 2), len = b.readUInt32LE(e + 4), dOff = b.readUInt32LE(e + 12);
      const kStart = keys + kOff; const key = b.toString('ascii', kStart, b.indexOf(0, kStart));
      const at = data + dOff;
      out[key] = fmt === 0x0404 ? b.readUInt32LE(at) : b.toString('utf8', at, at + len).replace(/\0+$/, '');
    }
  } catch {}
  return out;
}

function findPs4Games(dir, depth = 0, out = []) {
  if (depth > 3) return out;
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  const names = new Set(ents.map(e => e.name.toLowerCase()));
  if (/-(update|patch)$/i.test(dir) || /[\\/]addcont$/i.test(dir)) return out;   // a game's update / DLC, not a game
  if (names.has('eboot.bin') && names.has('sce_sys')) { out.push(dir); return out; }
  for (const e of ents) if (e.isDirectory()) findPs4Games(path.join(dir, e.name), depth + 1, out);
  return out;
}

function scanPs4(cfg) {
  const games = [];
  for (const folder of cfg.romFolders || []) {
    for (const dir of findPs4Games(folder)) {
      const sfo = readSfo(path.join(dir, 'sce_sys', 'param.sfo'));
      const cat = String(sfo.CATEGORY || 'gd');
      if (!cat.startsWith('gd')) continue;   // patches and add-ons are not games
      const sys = path.join(dir, 'sce_sys');
      const id = 'ps4-' + (sfo.TITLE_ID || crypto.createHash('sha1').update(dir.toLowerCase()).digest('hex').slice(0, 12));
      games.push({
        id, title: (sfo.TITLE || path.basename(dir)).replace(/[™®©]/g, '').trim(), platform: 'ps4', source: 'PS4', titleId: null,
        launch: { type: 'rom', path: path.join(dir, 'eboot.bin') },
        art: { localFront: path.join(sys, 'icon0.png'), localHero: path.join(sys, 'pic1.png') }
      });
    }
  }
  return games;
}

// Switch title ID: from the file name ([0100...]) or, for .nsp, from the ticket name inside it (PFS0 table).
function switchTitleId(file) {
  const m = path.basename(file).match(/\[(0100[0-9a-f]{12})\]/i);
  if (m) return m[1].toUpperCase();
  if (!/\.nsp$/i.test(file)) return null;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0);
    if (head.toString('ascii', 0, 4) !== 'PFS0') return null;
    const count = head.readUInt32LE(4), strSize = head.readUInt32LE(8);
    if (count > 1000 || strSize > 1e6) return null;
    const table = Buffer.alloc(count * 24 + strSize); fs.readSync(fd, table, 0, table.length, 16);
    const names = table.toString('ascii', count * 24).split('\0');
    const tik = names.find(n => /^[0-9a-f]{32}\.tik$/i.test(n));
    return tik ? tik.slice(0, 16).toUpperCase() : null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// Box art from the libretro-thumbnails repos on GitHub. Names follow No-Intro/Redump ("Title (USA)"),
// so several spellings are tried in order.
function libretroArt(system, name) {
  const repo = system.replace(/ /g, '_');
  const base = `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master`;
  const clean = name.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').trim();
  const names = [...new Set([name, `${name} (USA)`, `${clean} (USA)`, `${clean} (USA, Europe)`, `${clean} (Europe)`, clean])];
  const urls = kind => names.map(n => `${base}/${kind}/${encodeURIComponent(n).replace(/%20/g, '%20')}.png`);
  return { front: urls('Named_Boxarts'), hero: urls('Named_Snaps'), title: urls('Named_Titles') };
}

function scanRoms(cfg) {
  const games = [];
  for (const folder of cfg.romFolders || []) {
    for (const file of walk(folder)) {
      if (/[\\/](bios|firmware|keys|dlc|updates)[\\/]/i.test(file)) continue; // support files, not games
      const ext = path.extname(file).slice(1).toLowerCase();
      let platform = EXT_TO_PLATFORM[ext];
      if (!platform && PLATFORMS.AMBIGUOUS_EXTS.includes(ext)) platform = platformFromFolder(file);
      if (!platform) continue;
      if (ext === 'bin' && exists(file.replace(/\.bin$/i, '.cue'))) continue; // the .cue is the game
      const base = path.basename(file, path.extname(file));
      const id = 'rom-' + crypto.createHash('sha1').update(file.toLowerCase()).digest('hex').slice(0, 12);
      const lr = PLATFORMS[platform].libretro;
      const lrName = base.replace(/[&*\/:`<>?\\|"]/g, '_');
      let titleId = null;
      if (platform === 'switch') {
        titleId = switchTitleId(file);
        if (titleId && !/000$/.test(titleId)) continue; // updates (…800) and DLC are not games
      }
      games.push({
        id, title: cleanTitle(base.replace(/^\[[^\]]*\]\s*/, '')), platform, source: 'ROM', titleId,
        launch: { type: 'rom', path: file },
        art: titleId ? {
          icon: `https://api.nlib.cc/nx/${titleId}/icon`,
          hero: `https://api.nlib.cc/nx/${titleId}/banner`
        } : lr ? libretroArt(lr, lrName) : {}
      });
    }
  }
  return games;
}

// ---------- Artwork ----------
function findSteamCached(appid, fileNames) {
  const root = steam.steamDir(); if (!root) return null;
  const dir = path.join(root, 'appcache', 'librarycache', appid);
  if (!exists(dir)) return null;
  for (const name of fileNames) {
    for (const f of walk(dir)) if (path.basename(f).toLowerCase() === name) return f;
  }
  return null;
}

// true = saved, false = there is no such picture, null = couldn't get it now (no internet, server busy)
async function download(url, dest) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Orbit' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return r.status === 429 || r.status >= 500 ? null : false;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 1000) return false;
    await fsp.writeFile(dest, buf);
    return true;
  } catch { return null; }
}
const KINDS = ['front', 'hero', 'logo', 'icon', 'title'];
const HAVE = { front: ['front.jpg', 'front.png', 'custom-front.jpg', 'custom-front.png'], hero: ['hero.jpg', 'hero.png'], logo: ['logo.png'], icon: ['icon.jpg', 'icon.png'], title: ['title.png'] };
// "Looked for it, there is none": asked again after a month
const noneYet = flag => { try { return Date.now() - fs.statSync(flag).mtimeMs < 30 * 864e5; } catch { return false; } };
const artWanted = dir => ['front', 'hero', 'logo'].some(k => !HAVE[k].some(n => exists(path.join(dir, n))) && !noneYet(path.join(dir, `.${k}-missing`)));

async function getArt(game, mediaDir) {
  const dir = path.join(mediaDir, game.id);
  await fsp.mkdir(dir, { recursive: true });
  const media = {};

  for (const kind of KINDS) {
    // Already saved (or replaced by hand)?
    const have = HAVE[kind].find(n => exists(path.join(dir, n)));
    if (have) { media[kind] = `/media/${game.id}/${have}`; continue; }
    const triedFlag = path.join(dir, `.${kind}-missing`);
    if (noneYet(triedFlag)) continue;

    const ext = kind === 'logo' ? 'png' : (game.source === 'ROM' && !game.titleId ? 'png' : 'jpg');
    const dest = path.join(dir, `${kind}.${ext}`);
    let ok = game.art.retry ? null : false;

    if (game.art.steamAppId && (kind === 'icon' || kind === 'title')) {
      ok = false; // Steam games use their box art instead
    } else if (game.art.steamAppId) {
      const id = game.art.steamAppId;
      const local = findSteamCached(id, {
        front: ['library_600x900_2x.jpg', 'library_600x900.jpg'],
        hero: ['library_hero.jpg'],
        logo: ['logo.png']
      }[kind]);
      if (local) { await fsp.copyFile(local, dest); ok = true; }
      else {
        const cdn = `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/`;
        const file = { front: 'library_600x900_2x.jpg', hero: 'library_hero.jpg', logo: 'logo.png' }[kind];
        ok = await download(cdn + file, dest);
      }
    } else if (kind === 'front' && game.art.localFront && exists(game.art.localFront)) {
      await fsp.copyFile(game.art.localFront, dest); ok = true;
    } else if (kind === 'hero' && game.art.localHero && exists(game.art.localHero)) {
      await fsp.copyFile(game.art.localHero, dest); ok = true;
    } else if (game.art[kind]) {
      let later = false;
      for (const url of [].concat(game.art[kind])) { if ((ok = await download(url, dest))) break; if (ok === null) later = true; }
      if (!ok) ok = later ? null : false;
    }

    if (ok) media[kind] = `/media/${game.id}/${path.basename(dest)}`;
    else if (ok === false) await fsp.writeFile(triedFlag, '');      // null: couldn't ask now, so try again at the next scan
  }
  return media;
}

// Proper name and details for a Switch game (cached in data/media/<id>/info.json)
async function switchInfo(game, mediaDir) {
  const file = path.join(mediaDir, game.id, 'info.json');
  let info = null;
  try { info = JSON.parse(await fsp.readFile(file, 'utf8')); } catch {}
  if (!info) {
    try {
      const r = await fetch(`https://api.nlib.cc/nx/${game.titleId}`, { headers: { 'User-Agent': 'Orbit' }, signal: AbortSignal.timeout(15000) });
      if (r.ok) {
        const j = await r.json();
        info = { name: j.name, publisher: j.publisher, releaseDate: j.releaseDate, players: j.numberOfPlayers, intro: j.intro };
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file, JSON.stringify(info));
      }
    } catch {}
  }
  if (info && info.name) {
    game.title = info.name.replace(/[™®©]/g, '').replace(/\s{2,}/g, ' ').trim();
    game.publisher = info.publisher; game.year = (info.releaseDate || '').slice(0, 4);
  }
}

async function scanAll(cfg, mediaDir, extra = []) {   // extra: games installed from Orbit's Stores screen (lib/gamestores.js)
  const hide = new Set(cfg.hideGames || []);
  const [other, stores] = await Promise.all([scanOther(), require('./stores').scanStores(cfg)]);
  const all = [...scanSteam(cfg), ...scanEpicAll(), ...other, ...stores, ...extra, ...scanCustom(cfg), ...scanRoms(cfg), ...scanPs4(cfg)].filter(g => !hide.has(g.id) && !hide.has(g.title));
  // Artwork for several games at a time (big ROM sets would take ages one by one)
  let next = 0;
  const worker = async () => {
    while (next < all.length) {
      const g = all[next++];
      try {
        if (g.titleId) await switchInfo(g, mediaDir);
        if (g.art && g.art.byName) {
          const sid = artWanted(path.join(mediaDir, g.id)) ? await steamIdByName(g.art.byName) : null;   // nothing missing: no need to ask
          g.art = sid ? { steamAppId: sid } : sid === undefined ? { retry: true } : {};
        }
        g.media = await getArt({ ...g, art: g.art || {} }, mediaDir);
      } catch { g.media = g.media || {}; }      // one game's artwork must not stop the whole scan
      delete g.art;
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  return all;
}

module.exports = { scanAll, customId, slug };
