// Picture galleries for the Home screen's big art (still images only, no video: light on data).
// For each game, up to 4 wide pictures are saved once in data\media\<id>\shots\ :
//  - Steam games: screenshots from the Steam store
//  - other games: still frames from the game's trailer on YouTube (just the pictures, the video is never downloaded)
// The selected game slowly fades through them. If the game has no good wide picture of its own, the best one is also saved as wide.jpg.
// To use a different trailer's pictures: config.json "trailers": { "<game id>": "<YouTube video id>" }, then delete that game's shots folder.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1' };
const PLATFORM_NAMES = { ps2: 'PS2', ps4: 'PS4', gba: 'GBA', gb: 'Game Boy', gbc: 'Game Boy Color', switch: 'Nintendo Switch', pc: 'PC' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const words = s => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w.length > 1 && !['the', 'of', 'and', 'version', 'edition'].includes(w));
const clean = t => String(t).replace(/\bT\+\w+.*$/i, ' ').replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\bv\d+(\.\d+)*\b/ig, ' ').replace(/[-_:]+/g, ' ').replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();

// Search YouTube and pick the best-matching trailer (title must contain most of the game's name)
async function findTrailer(title, platform) {
  const name = clean(title);
  const want = words(name);
  const q = `${name} ${PLATFORM_NAMES[platform] || ''} trailer`;
  const r = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en`, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const html = await r.text();
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) return null;
  const vids = [];
  JSON.stringify(JSON.parse(m[1]), (k, v) => {
    if (v && v.videoRenderer) { const x = v.videoRenderer; vids.push({ id: x.videoId, title: ((x.title && x.title.runs) || []).map(t => t.text).join(''), len: (x.lengthText && x.lengthText.simpleText) || '' }); }
    return v;
  });
  let best = null;
  for (const [i, v] of vids.slice(0, 12).entries()) {
    const have = new Set(words(v.title));
    const covered = want.filter(w => have.has(w)).length / Math.max(1, want.length);
    if (covered < 0.7) continue;
    const mins = v.len.split(':').length === 2 ? +v.len.split(':')[0] : 99;
    let score = covered * 2 - i * 0.08;
    if (/trailer/i.test(v.title)) score += 0.8;
    if (/official/i.test(v.title)) score += 0.3;
    if (/#shorts|\bshorts\b/i.test(v.title)) continue;   // vertical videos
    if (/review|reaction|vs\b|ranking|tier|speedrun|nuzlocke|part \d|episode|walkthrough|how to|tutorial|let'?s play/i.test(v.title)) score -= 1;
    if (/wii u|switch online|virtual console|commercial|\bad\b|unboxing|subscribe/i.test(v.title)) score -= 0.8;   // pictures of a console or TV ad, not the game
    if (mins > 6) score -= 0.6;
    if (!best || score > best.score) best = { ...v, score };
  }
  return best;
}

async function grab(url) {
  try {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length > 8000 ? b : null;   // YouTube's "no picture" placeholder is tiny
  } catch { return null; }
}

// Width of a JPEG/PNG file without decoding it
function imageWidth(file) {
  try {
    const b = fs.readFileSync(file);
    if (b[0] === 0x89 && b[1] === 0x50) return b.readUInt32BE(16);
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xFF) { i++; continue; }
      const mk = b[i + 1], len = b.readUInt16BE(i + 2);
      if (mk >= 0xC0 && mk <= 0xC3) return b.readUInt16BE(i + 7);
      i += 2 + len;
    }
  } catch {}
  return 0;
}

module.exports = function trailers({ DATA, MEDIA, log, cfg }) {
  const FILE = path.join(DATA, 'trailers.json');
  let db = {};
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  const save = () => { try { require('./safe').writeJson(FILE, db, 1); } catch {} };
  let busy = false;

  const wideFile = id => ['wide.jpg', 'wide.png'].map(n => path.join(MEDIA, id, n)).find(f => fs.existsSync(f));

  const shotsDir = id => path.join(MEDIA, id, 'shots');
  function shots(id) {
    try { return fs.readdirSync(shotsDir(id)).filter(n => /\.(jpe?g|png)$/i.test(n)).sort().map(n => `/media/${id}/shots/${n}`); } catch { return []; }
  }
  function get(id) {
    const w = wideFile(id);
    return { wide: w ? `/media/${id}/${path.basename(w)}` : null, shots: shots(id) };
  }

  async function steamShots(appId) {
    const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=screenshots`, { headers: UA, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return [];
    const j = await r.json();
    const d = j[appId] && j[appId].success && j[appId].data;
    return ((d && d.screenshots) || []).slice(0, 4).map(s => s.path_full);
  }

  // Does this game already have a good wide picture? (Steam / Epic / Switch banners are big; ROM screenshots are tiny)
  function goodHero(g) {
    const h = g.media && g.media.hero;
    if (!h) return false;
    const f = path.join(MEDIA, g.id, path.basename(h));
    return imageWidth(f) >= 900;
  }

  async function fill(games) {
    if (busy) return; busy = true;
    let n = 0;
    try {
      for (const g of games) {
        if (g.platform === 'media') continue;
        const d = db[g.id] || {};
        if (shots(g.id).length || (d.missedAt && Date.now() - d.missedAt < 7 * 864e5)) continue;
        try {
          let frames = [];
          const steamId = (String(g.id).match(/^steam-(\d+)$/) || [])[1];
          if (steamId) frames = (await Promise.all((await steamShots(steamId)).map(grab))).filter(Boolean);
          if (!frames.length) {
            let video = (cfg().trailers || {})[g.id] || d.video;
            if (!video) {
              const t = await findTrailer(g.title, g.platform);
              if (t) { video = t.id; db[g.id] = { video, title: t.title }; }
            }
            if (video) frames = (await Promise.all(['maxres1', 'maxres2', 'maxres3'].map(f => grab(`https://i.ytimg.com/vi/${video}/${f}.jpg`)))).filter(Boolean);
            // older videos only have smaller (640×480) frames; shown cropped to wide they lose the black bars exactly
            if (video && !frames.length) frames = (await Promise.all(['sd1', 'sd2', 'sd3'].map(f => grab(`https://i.ytimg.com/vi/${video}/${f}.jpg`)))).filter(Boolean);
          }
          if (!frames.length) {
            // no usable trailer pictures: use the game's own title screen and screenshot (small pixel art, shown with crisp pixels)
            const own = ['hero', 'title'].map(k => g.media && g.media[k] && path.join(MEDIA, g.id, path.basename(g.media[k]))).filter(p => p && fs.existsSync(p));
            if (own.length) {
              await fsp.mkdir(shotsDir(g.id), { recursive: true });
              for (const [i, p] of own.entries()) await fsp.copyFile(p, path.join(shotsDir(g.id), `px-${i + 1}${path.extname(p)}`));
              save(); continue;
            }
            db[g.id] = { ...(db[g.id] || {}), missedAt: Date.now() }; save(); await sleep(1500); continue;
          }
          await fsp.mkdir(shotsDir(g.id), { recursive: true });
          for (const [i, b] of frames.entries()) await fsp.writeFile(path.join(shotsDir(g.id), `${i + 1}.jpg`), b);
          n++;
          // the most detailed picture becomes the wide art when the game's own is missing or too small
          if (!goodHero(g) && !wideFile(g.id)) await fsp.writeFile(path.join(MEDIA, g.id, 'wide.jpg'), [...frames].sort((a, b) => b.length - a.length)[0]);
          save();
        } catch (e) { log('pictures', g.id, e.message); }
        await sleep(1500);
      }
    } finally { busy = false; }
    if (n) log('pictures saved for', n, 'games');
  }

  return { get, fill };
};
module.exports.findTrailer = findTrailer;
