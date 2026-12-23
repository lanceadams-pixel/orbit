// Small extras: Epic's free games this week, game deals (CheapShark), Discord "Playing" status,
// and backing up / restoring Orbit's own settings. No accounts needed except Discord's free app id for the status.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const net = require('net');

module.exports = function extras2({ HOME, MEDIA, cfg, writeCfg, log }) {
  const UA = { 'User-Agent': 'Orbit/3.13 (game launcher)' };
  const cache = {};
  const remember = async (k, ms, fn) => { const c = cache[k]; if (c && Date.now() - c.at < ms) return c.v; const v = await fn(); cache[k] = { at: Date.now(), v }; return v; };

  // ---------- Epic: free games this week and next ----------
  async function freeGames() {
    return remember('free', 3 * 3600e3, async () => {
      const r = await fetch('https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US', { headers: UA, signal: AbortSignal.timeout(15000) });
      const j = await r.json();
      const els = (((j.data || {}).Catalog || {}).searchStore || {}).elements || [];
      const now = Date.now(), out = [];
      for (const e of els) {
        const p = e.promotions || {};
        const cur = ((p.promotionalOffers || [])[0] || {}).promotionalOffers || [], up = ((p.upcomingPromotionalOffers || [])[0] || {}).promotionalOffers || [];
        const free = o => o && o.discountSetting && o.discountSetting.discountPercentage === 0;
        const offer = cur.find(free) || up.find(free); if (!offer) continue;
        const start = Date.parse(offer.startDate), end = Date.parse(offer.endDate);
        const img = (e.keyImages || []).find(k => k.type === 'OfferImageTall') || (e.keyImages || []).find(k => /Thumbnail|DieselStoreFrontTall/.test(k.type)) || (e.keyImages || [])[0] || {};
        const slug = e.productSlug || (((e.catalogNs || {}).mappings || [])[0] || {}).pageSlug || (e.offerMappings || [])[0] && e.offerMappings[0].pageSlug;
        out.push({ title: e.title, now: start <= now && now < end, start, end, img: img.url || '', url: slug ? `https://store.epicgames.com/p/${slug}` : 'https://store.epicgames.com/free-games' });
      }
      return out.sort((a, b) => (b.now - a.now) || (a.start - b.start));
    }).catch(e => { log('free games', e.message); return []; });
  }

  // ---------- CheapShark: deals for a game, and the best deals now ----------
  async function deals(title) {
    return remember('deals-' + (title || ''), 3600e3, async () => {
      if (title) {
        const g = await fetch(`https://www.cheapshark.com/api/1.0/games?title=${encodeURIComponent(title)}&limit=5`, { headers: UA, signal: AbortSignal.timeout(15000) }).then(r => r.json());
        return (g || []).map(x => ({ title: x.external, price: '$' + x.cheapest, img: x.thumb, url: `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(x.cheapestDealID)}` }));
      }
      const d = await fetch('https://www.cheapshark.com/api/1.0/deals?sortBy=Deal%20Rating&pageSize=40&onSale=1&AAA=1', { headers: UA, signal: AbortSignal.timeout(15000) }).then(r => r.json());
      const seen = new Set();   // the same game in several shops: keep the first (best-rated) one
      return (d || []).filter(x => !seen.has(x.gameID) && seen.add(x.gameID)).slice(0, 20).map(x => ({ title: x.title, price: '$' + x.salePrice, was: '$' + x.normalPrice, off: Math.round(+x.savings) + '%', img: x.thumb, rating: x.steamRatingPercent, url: `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(x.dealID)}` }));
    }).catch(e => { log('deals', e.message); return []; });
  }

  // ---------- Discord "Playing" status (Discord's local connection; needs your free Discord app id in Settings) ----------
  let sock = null, ready = false, pending = null;
  function frame(op, obj) { const b = Buffer.from(JSON.stringify(obj)); const h = Buffer.alloc(8); h.writeInt32LE(op, 0); h.writeInt32LE(b.length, 4); return Buffer.concat([h, b]); }
  function connect(id) {
    return new Promise(res => {
      let n = 0;
      const tryPipe = () => {
        if (n > 9) return res(false);
        const s = net.createConnection(`\\\\?\\pipe\\discord-ipc-${n++}`);
        s.once('error', tryPipe);
        s.once('connect', () => {
          s.off('error', tryPipe);      // a link that breaks later must not start the search again
          sock = s; s.write(frame(0, { v: 1, client_id: id }));
          s.on('data', d => { if (!ready && d.length > 8) { ready = true; if (pending) { s.write(pending); pending = null; } res(true); } });
          s.on('close', () => { sock = null; ready = false; });
          s.on('error', () => {});
          setTimeout(() => res(ready), 3000);
        });
      };
      tryPipe();
    });
  }
  async function playing(g) {
    const id = cfg().discordAppId; if (!id || cfg().discordStatus === false) return;
    const msg = frame(1, { cmd: 'SET_ACTIVITY', nonce: String(Date.now()), args: { pid: process.pid, activity: g ? { details: g.title, state: g.platform === 'pc' ? 'Playing on PC' : `Playing (${g.platform.toUpperCase()})`, timestamps: { start: Math.floor(Date.now() / 1000) }, instance: false } : null } });
    if (sock && ready) sock.write(msg);
    else { pending = msg; if (!sock) await connect(id).catch(() => false); }
  }

  // ---------- Backup and restore Orbit's settings ----------
  const BK = path.join(HOME, 'backups');
  const FILES = ['config.json', 'data/state.json', 'data/feeds.json', 'data/gamemode.json', 'data/music.json', 'data/people-usage.json'];
  async function backup() {
    const d = new Date(), z = n => String(n).padStart(2, '0');   // this PC's own time
    const stamp = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`;      // seconds too: two backups in one minute used to share a folder
    const dir = path.join(BK, 'orbit-settings-' + stamp);
    await fsp.mkdir(dir, { recursive: true });
    const done = [];
    for (const f of FILES) { const src = path.join(HOME, f); if (fs.existsSync(src)) { await fsp.mkdir(path.dirname(path.join(dir, f)), { recursive: true }); await fsp.copyFile(src, path.join(dir, f)); done.push(f); } }
    // your own covers, controls pictures and app pictures
    const media = path.join(dir, 'media');
    for (const id of await fsp.readdir(MEDIA).catch(() => [])) {
      for (const n of await fsp.readdir(path.join(MEDIA, id)).catch(() => [])) {
        if (/^(custom-front|controls)\.|\.amgp$/.test(n)) { await fsp.mkdir(path.join(media, id), { recursive: true }); await fsp.copyFile(path.join(MEDIA, id, n), path.join(media, id, n)); }
      }
    }
    log('settings backup', dir);
    return { ok: true, name: path.basename(dir), files: done.length };
  }
  async function backups() {
    const list = await fsp.readdir(BK).catch(() => []);
    return list.filter(n => /^orbit-settings-/.test(n)).sort().reverse().map(n => ({ name: n, when: n.replace('orbit-settings-', '') }));
  }
  async function restore(name) {
    if (!/^orbit-settings-[\d-]+$/.test(String(name))) return { ok: false, error: 'Unknown backup.' };
    const dir = path.join(BK, name); if (!fs.existsSync(dir)) return { ok: false, error: 'Backup not found.' };
    await backup();   // a backup of how things are now, first, so a restore can be undone
    for (const f of FILES) { const src = path.join(dir, f); if (fs.existsSync(src)) await fsp.copyFile(src, path.join(HOME, f)); }
    const media = path.join(dir, 'media');
    for (const id of await fsp.readdir(media).catch(() => [])) for (const n of await fsp.readdir(path.join(media, id))) { await fsp.mkdir(path.join(MEDIA, id), { recursive: true }); await fsp.copyFile(path.join(media, id, n), path.join(MEDIA, id, n)); }
    log('settings restored', name);
    return { ok: true, restart: true };
  }

  return { freeGames, deals, playing, backup, backups, restore };
};
