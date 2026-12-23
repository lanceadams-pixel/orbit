// Per-game options (the Options panel): your own name, extra start options, hide / bring back, a new cover, open the folder.
// Everything is stored in config.json ("gameOverrides", "hideGames", "hiddenInfo") and data\media\<id>\custom-*.
// Nothing here deletes anything from the PC.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn } = require('child_process');

module.exports = function gamelib({ MEDIA, cfg, writeCfg, log, library, saveLibrary }) {
  const UA = { 'User-Agent': 'Mozilla/5.0 Orbit/3.13' };
  const ov = id => (cfg().gameOverrides || {})[id] || {};

  // Applied to every list Orbit hands out: the name you chose, start options, the cover you picked
  function apply(g) {
    const o = ov(g.id);
    let out = g;
    if (o.title) out = { ...out, origTitle: g.title, title: o.title };
    if (o.args && out.launch && out.launch.type === 'exe') out = { ...out, launch: { ...out.launch, args: [...(out.launch.args || []), ...splitArgs(o.args)] }, extraArgs: o.args };
    else if (o.args) out = { ...out, extraArgs: o.args };
    if (o.fpsCap) out = { ...out, fpsCap: o.fpsCap };
    if (o.kbm) out = { ...out, kbm: 1 };
    const pic = customPic(g.id);
    if (pic) out = { ...out, media: { ...(out.media || {}), [g.platform === 'media' ? 'icon' : 'front']: pic } };
    return out;
  }
  const splitArgs = s => (String(s).match(/"[^"]*"|\S+/g) || []).map(a => a.replace(/^"|"$/g, ''));
  function customPic(id) {
    const dir = path.join(MEDIA, id);
    for (const n of ['custom-front.jpg', 'custom-front.png', 'custom-front.webp']) {
      const f = path.join(dir, n);
      try { const st = fs.statSync(f); return `/media/${id}/${n}?v=${Math.round(st.mtimeMs)}`; } catch {}
    }
    return null;
  }
  function setOverride(id, change) {
    const c = cfg(); c.gameOverrides = c.gameOverrides || {};
    const o = { ...(c.gameOverrides[id] || {}), ...change };
    for (const k of Object.keys(o)) if (o[k] === '' || o[k] == null || o[k] === 0) delete o[k];
    if (Object.keys(o).length) c.gameOverrides[id] = o; else delete c.gameOverrides[id];
    writeCfg(c);
    return o;
  }

  // ---------- Hide / bring back ----------
  function hide(g) {
    const c = cfg();
    c.hideGames = [...new Set([...(c.hideGames || []), g.id])];
    c.hiddenInfo = { ...(c.hiddenInfo || {}), [g.id]: { title: g.title, source: g.source || '', at: Date.now() } };
    writeCfg(c); log('hidden', g.id);
  }
  function unhide(id) {
    const c = cfg();
    c.hideGames = (c.hideGames || []).filter(x => x !== id);
    const t = (c.hiddenInfo || {})[id]; if (c.hiddenInfo) delete c.hiddenInfo[id];
    if (t) c.hideGames = c.hideGames.filter(x => x !== t.title);
    writeCfg(c); log('shown again', id);
  }
  function hiddenList() {
    const c = cfg(), info = c.hiddenInfo || {};
    return (c.hideGames || []).map(x => ({ id: x, title: (info[x] && info[x].title) || x, source: (info[x] && info[x].source) || '' }));
  }

  // ---------- Covers ----------
  // Steam's store search (free, no account) and, if you add a free key, SteamGridDB (thousands of fan-made covers)
  async function coverChoices(g) {
    const term = (g.origTitle || g.title || '').replace(/[™®©]/g, ' ').replace(/\s+/g, ' ').trim();
    const out = [];
    const add = (url, from, thumb) => { if (url && !out.some(x => x.url === url)) out.push({ url, from, thumb: thumb || url }); };
    if (g.platform === 'media') return out;
    const own = (String(g.id).match(/^steam-(\d+)$/) || [])[1];
    if (own) add(`https://cdn.cloudflare.steamstatic.com/steam/apps/${own}/library_600x900_2x.jpg`, 'Steam · the original');
    // Steam's search is picky: try the full name, then the name before " — ", ":" or " - "
    const terms = [...new Set([term, term.split(/\s+[—–-]\s+|:\s*/)[0].trim()])].filter(t => t.length > 1);
    for (const t of terms) {
      try {
        const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(t)}&l=english&cc=US`, { headers: UA, signal: AbortSignal.timeout(12000) });
        const j = r.ok ? await r.json() : { items: [] };
        for (const it of (j.items || []).slice(0, 6)) add(`https://cdn.cloudflare.steamstatic.com/steam/apps/${it.id}/library_600x900_2x.jpg`, `Steam · ${it.name}`);
      } catch (e) { log('cover search steam', e.message); }
      if (out.length > 2) break;
    }
    const key = cfg().steamGridKey;
    if (key) {
      try {
        const H = { ...UA, Authorization: 'Bearer ' + key }, late = () => AbortSignal.timeout(12000);
        const s = await fetch(`https://www.steamgriddb.com/api/v2/search/autocomplete/${encodeURIComponent(term)}`, { headers: H, signal: late() }).then(r => r.json());
        for (const game of ((s && s.data) || []).slice(0, 2)) {
          const gr = await fetch(`https://www.steamgriddb.com/api/v2/grids/game/${game.id}?dimensions=600x900&types=static`, { headers: H, signal: late() }).then(r => r.json());
          for (const x of ((gr && gr.data) || []).slice(0, 12)) add(x.url, `SteamGridDB · ${game.name}`, x.thumb);
        }
      } catch (e) { log('cover search sgdb', e.message); }
    }
    // Drop Steam entries with no cover (soundtracks, tools)
    const ok = await Promise.all(out.map(c => !/steamstatic/.test(c.url) ? true : fetch(c.url, { method: 'HEAD', headers: UA, signal: AbortSignal.timeout(8000) }).then(r => r.ok).catch(() => false)));
    return out.filter((c, i) => ok[i]);
  }
  async function setCover(g, url) {
    const dir = path.join(MEDIA, g.id); await fsp.mkdir(dir, { recursive: true });
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('That picture could not be downloaded.');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 2000) throw new Error('That picture is empty.');
    await clearCover(g.id);
    const ext = /\.png(\?|$)/i.test(url) ? 'png' : /\.webp(\?|$)/i.test(url) ? 'webp' : 'jpg';
    await fsp.writeFile(path.join(dir, 'custom-front.' + ext), buf);
    log('cover set', g.id, url);
    return customPic(g.id);
  }
  async function coverFromPc(g) {
    let electron; try { electron = require('electron'); } catch { throw new Error('Only works inside the Orbit app.'); }
    const { dialog, BrowserWindow } = electron;
    const parent = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const pick = await dialog.showOpenDialog(parent, { title: `A picture for ${g.title}`, filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp'] }], properties: ['openFile'] });
    if (pick.canceled || !pick.filePaths[0]) return null;
    const src = pick.filePaths[0], ext = path.extname(src).slice(1).toLowerCase().replace('jpeg', 'jpg');
    const dir = path.join(MEDIA, g.id); await fsp.mkdir(dir, { recursive: true });
    await clearCover(g.id);
    await fsp.copyFile(src, path.join(dir, 'custom-front.' + ext));
    log('cover from pc', g.id);
    return customPic(g.id);
  }
  async function clearCover(id) {
    for (const n of ['custom-front.jpg', 'custom-front.png', 'custom-front.webp']) await fsp.unlink(path.join(MEDIA, id, n)).catch(() => {});
  }

  // ---------- The game's folder ----------
  function folderOf(g) {
    const l = g.launch || {};
    const cand = [g.installDir, l.cwd, l.path && path.dirname(l.path)].filter(Boolean);
    return cand.find(d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }) || null;
  }
  function openFolder(g) {
    const d = folderOf(g);
    if (!d) return false;
    spawn('explorer.exe', [d], { detached: true, stdio: 'ignore' }).on('error', e => log('open folder', e.message)).unref();
    return true;
  }

  return { apply, setOverride, hide, unhide, hiddenList, coverChoices, setCover, coverFromPc, clearCover, folderOf, openFolder };
};
