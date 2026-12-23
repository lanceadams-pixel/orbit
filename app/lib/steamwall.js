// Screensaver pictures from the Steam store: screenshots of Steam's top sellers, new releases and deals,
// so the screensaver isn't only the user's own games on repeat. Only picture links are stored (the
// pictures load straight from Steam's image servers). Refreshed once a day; mature games are marked so the
// screensaver can leave them out (Orbit setting "Mature Steam games").
const fs = require('fs');
const path = require('path');

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MAX_GAMES = 40, SHOTS_EACH = 3, DAY = 864e5;

module.exports = function steamwall({ DATA, log }) {
  const FILE = path.join(DATA, 'steamwall.json');
  let wall = { at: 0, pics: [] };
  try { wall = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  let busy = false;

  async function json(url) {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      // Well-known games only: Steam's most played right now, then its top sellers and featured deals
      const ids = [];
      try {
        const m = await json('https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/');
        for (const r of (m.response && m.response.ranks) || []) if (r.appid && !ids.includes(r.appid)) ids.push(r.appid);
      } catch {}
      try {
        const f = await json('https://store.steampowered.com/api/featuredcategories?cc=us&l=english');
        for (const key of ['top_sellers', 'specials']) {
          for (const it of (f[key] && f[key].items) || []) if (it.id && it.type === 0 && !ids.includes(it.id)) ids.push(it.id);
        }
      } catch {}
      // Mix the order so each day shows a different spread, not always the same top few
      const pool = ids.slice(0, 120).sort(() => Math.random() - .5);
      const pics = [];
      let games = 0;
      for (const id of pool) {
        if (games >= MAX_GAMES) break;
        try {
          const j = await json(`https://store.steampowered.com/api/appdetails?appids=${id}&cc=us&l=english`);
          const d = j[id] && j[id].success && j[id].data;
          if (!d || d.type !== 'game') continue;
          const cd = (d.content_descriptors && d.content_descriptors.ids) || [];
          // Mark mature games (18+, nudity or sexual content); the screensaver shows them only if the owner allows it
          const mature = +d.required_age >= 18 || cd.some(c => [1, 3, 4].includes(c)) || /sexual|nudity|hentai|adult/i.test((d.content_descriptors && d.content_descriptors.notes) || '');
          const shots = (d.screenshots || []).slice(0, SHOTS_EACH);
          if (shots.length) games++;
          for (const s of shots) pics.push({ u: s.path_full, t: d.name, steam: true, mature });
        } catch {}
        await sleep(1500);                                                           // gentle on Steam
      }
      if (pics.length) {
        wall = { at: Date.now(), pics };
        fs.writeFileSync(FILE, JSON.stringify(wall));
        log('steam wall', pics.length, 'pictures');
      }
    } catch (e) { log('steam wall failed', e.message); }
    busy = false;
  }

  setTimeout(() => { if (Date.now() - wall.at > DAY) refresh(); }, 30000);
  setInterval(() => { if (Date.now() - wall.at > DAY) refresh(); }, 3600e3);
  return { pics: () => wall.pics, refresh };
};
