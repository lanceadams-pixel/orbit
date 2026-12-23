// Short game descriptions, looked up online once per game and kept in data\info.json.
// Steam games: the Steam store's own short description. Everything else: the opening of the game's Wikipedia article.
// Your own text always wins: config.json  "gameInfo": { "<game id>": { "description": "..." } }
const fs = require('fs');
const path = require('path');

const UA = { 'User-Agent': 'Orbit (game launcher)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const words = s => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w && !['the', 'a', 'of', 'and', 'edition', 'version'].includes(w));

// "Need for Speed - Most Wanted - Black Edition (USA) [v1.07]" -> "Need for Speed Most Wanted"
function cleanTitle(t) {
  return String(t).replace(/\bT\+\w+.*$/i, ' ').replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\bv\d+(\.\d+)*\b/ig, ' ').replace(/\b(black|gold|complete|definitive|goty|game of the year|remastered|deluxe|ultimate) edition\b/ig, ' ')
    .replace(/[-_:]+/g, ' ').replace(/\s+/g, ' ').trim();
}
// First sentence or two, at most about 260 characters
function shorten(text) {
  const s = String(text || '').replace(/\s+/g, ' ').replace(/\s*\([^)]*\)/, '').trim();
  const parts = s.match(/[^.!?]+[.!?]+(\s|$)/g) || [s];
  let out = '';
  for (const p of parts) { if ((out + p).length > 260 && out) break; out += p; }
  return out.trim().slice(0, 300);
}

async function getJson(url, tries = 3) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (r.status === 429 && tries > 1) { await sleep(20000); return getJson(url, tries - 1); }   // asked to slow down
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// Fan-made games that Wikipedia doesn't cover
const BUILT_IN = [
  [/run\s*&\s*bun/i, 'A fan-made challenge version of Pokémon Emerald, built for Nuzlocke runs: tougher trainers with planned teams, Pokémon from many generations and modern battle mechanics.'],
  [/emerald\s*kaizo/i, 'A very hard fan-made take on Pokémon Emerald: stronger trainers, smarter opponents and team setups that punish every mistake.'],
  [/pok[eé]mon\s*unbound/i, 'A fan-made Pokémon adventure set in the new Borrius region, with its own story, Pokémon from later generations and optional difficulty modes.']
];
const PLATFORM_NAMES = { ps2: 'PlayStation 2', ps4: 'PlayStation 4', gba: 'Game Boy Advance', gb: 'Game Boy', gbc: 'Game Boy Color', switch: 'Nintendo Switch', pc: 'Windows' };

async function fromSteam(appId) {
  const j = await getJson(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic&l=english`);
  const d = j[appId] && j[appId].success && j[appId].data;
  if (!d || !d.short_description) return null;
  const txt = d.short_description.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
  return { description: shorten(txt), source: 'Steam' };
}

async function fromWikipedia(title, platform) {
  const name = cleanTitle(title);
  const want = words(name);
  if (!want.length) return null;
  const plat = PLATFORM_NAMES[platform] || '';
  const q = encodeURIComponent(`${name} ${plat} video game`);
  const s = await getJson(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=6&format=json&origin=*`);
  // The article's name must match the game's name closely (so a fan-made hack doesn't return a different game,
  // and "Vice City" doesn't land on the first Grand Theft Auto). Then prefer the article that mentions the system.
  const cands = [];
  for (const hit of (s.query && s.query.search) || []) {
    const hw = words(hit.title.replace(/\(.*?\)/g, ' '));
    const have = new Set(hw);
    const covered = want.filter(w => have.has(w)).length / want.length;
    const extra = hw.filter(w => !want.includes(w)).length;
    if (covered < 0.75 || extra > 1) continue;
    cands.push({ hit, score: covered - extra * 0.3 });
  }
  // no exact name match with the system in the search? try the plain name too
  if (!cands.some(x => x.score >= 1)) {
    await sleep(700);
    const s2 = await getJson(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(name + ' video game')}&srlimit=6&format=json&origin=*`);
    for (const hit of (s2.query && s2.query.search) || []) {
      if (cands.some(x => x.hit.title === hit.title)) continue;
      const hw = words(hit.title.replace(/\(.*?\)/g, ' '));
      const have = new Set(hw);
      const covered = want.filter(w => have.has(w)).length / want.length;
      const extra = hw.filter(w => !want.includes(w)).length;
      if (covered >= 0.75 && extra <= 1) cands.push({ hit, score: covered - extra * 0.3 });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  let best = null;
  for (const { hit, score } of cands.slice(0, 3)) {
    await sleep(700);
    const sum = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`);
    if (!/game/i.test(sum.description || '') && !/video game/i.test(sum.extract || '')) continue;
    const s2 = score + (plat && (sum.extract || '').includes(plat) ? 0.2 : 0);
    if (!best || s2 > best.s) best = { s: s2, sum };
  }
  if (!best) return null;
  const sum = best.sum;
  const year = ((sum.description || '').match(/\b(19|20)\d\d\b/) || [])[0];
  return { description: shorten(sum.extract), source: 'Wikipedia', year, url: sum.content_urls && sum.content_urls.desktop && sum.content_urls.desktop.page };
}

module.exports = function gameInfo({ DATA, log, cfg }) {
  const FILE = path.join(DATA, 'info.json');
  let info = {};
  try { info = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  let busy = false;
  const titles = {};
  const save = () => { try { require('./safe').writeJson(FILE, info, 1); } catch {} };

  function get(id) {
    const own = (cfg().gameInfo || {})[id];
    if (own && own.description) return { source: 'You', ...own };
    const i = info[id];
    if (!(i && i.description) && titles[id]) { const b = BUILT_IN.find(([re]) => re.test(titles[id])); if (b) return { description: b[1], source: 'Orbit' }; }
    return i && i.description ? i : null;
  }

  // Look up games that have no description yet (one at a time, gently; misses are retried after a week)
  async function fill(games) {
    if (busy) return; busy = true;
    let found = 0;
    try {
      for (const g of games) titles[g.id] = g.title;
      for (const g of games) {
        if (g.platform === 'media' || get(g.id)) continue;
        const prev = info[g.id];
        if (prev && prev.missedAt && Date.now() - prev.missedAt < 7 * 864e5) continue;
        try {
          const steamId = (String(g.id).match(/^steam-(\d+)$/) || [])[1];
          const r = (steamId && await fromSteam(steamId)) || await fromWikipedia(g.title, g.platform);
          info[g.id] = r ? { ...r, at: Date.now() } : { missedAt: Date.now() };
          if (r) found++;
          save();
        } catch (e) { log('info', g.id, e.message); }
        await sleep(1500);
      }
    } finally { busy = false; }
    if (found) log('info: found descriptions for', found, 'games');
  }

  return { get, fill };
};

module.exports.cleanTitle = cleanTitle;
