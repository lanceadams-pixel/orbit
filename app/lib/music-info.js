// Lyrics and artist pages for the music room.
//  - Lyrics: LRCLIB (lrclib.net), a free public lyrics database. Timed lyrics when it has them, plain otherwise.
//  - Artist: Wikipedia's short summary and picture.
// Only the song title, artist, album and length are sent. Answers are kept for the session (and misses for an hour).
const UA = 'Orbit-MusicRoom/1.0';
const cache = new Map();
const remember = (k, v, ms = 6 * 3600e3) => { cache.set(k, { v, until: Date.now() + ms }); if (cache.size > 400) cache.delete(cache.keys().next().value); return v; };
const recall = k => { const c = cache.get(k); return c && c.until > Date.now() ? c.v : undefined; };

async function getJson(url) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 8000);
  try { const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: ac.signal }); return r.ok ? await r.json() : (r.status === 404 ? null : undefined); }
  catch { return undefined; } finally { clearTimeout(t); }
}

// YouTube titles: "Song (Official Video)", channels: "Artist - Topic", "ArtistVEVO"
function clean(title, artist) {
  let t = String(title || ''), a = String(artist || '');
  a = a.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/\s*(official|music)$/i, '').split(/\s*[,&]\s*|\s+(?:feat\.?|ft\.?|x)\s+/i)[0].trim();
  t = t.replace(/\s*[\(\[][^\)\]]*(official|video|audio|lyrics?|visuali[sz]er|m\/?v|hd|4k|remaster(ed)?|explicit|clean)[^\)\]]*[\)\]]/gi, '')
       .replace(/\s*[\(\[]?\s*(feat\.?|ft\.?)\s[^\)\]]*[\)\]]?/i, '').trim();
  const m = t.match(/^(.+?)\s+[-–]\s+(.+)$/), sq = x => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (m && (!a || sq(m[1]).includes(sq(a)) || sq(a).includes(sq(m[1])))) { a = m[1]; t = m[2]; }
  return { title: t.trim(), artist: a.trim() };
}

function parseSynced(s) {
  const out = [];
  for (const line of String(s || '').split(/\r?\n/)) {
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!tags.length) continue;
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of tags) out.push({ t: +m[1] * 60 + +m[2], l: text });
  }
  return out.sort((a, b) => a.t - b.t);
}

async function lyrics({ title, artist, album, duration }) {
  const c = clean(title, artist);
  if (!c.title) return { found: false };
  const key = `ly|${c.artist}|${c.title}`.toLowerCase();
  const hit = recall(key); if (hit !== undefined) return hit;
  const q = new URLSearchParams({ track_name: c.title, artist_name: c.artist });
  if (album) q.set('album_name', album); if (duration) q.set('duration', Math.round(duration));
  let r = await getJson('https://lrclib.net/api/get?' + q);
  if (r === undefined) return { found: false, error: 'Lyrics could not be fetched right now.' };   // network trouble: not remembered
  if (!r || (!r.syncedLyrics && !r.plainLyrics)) {
    const list = await getJson('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: c.title, artist_name: c.artist }));
    if (Array.isArray(list) && list.length) {
      const good = list.filter(x => x.syncedLyrics || x.plainLyrics);
      good.sort((a, b) => (!!b.syncedLyrics - !!a.syncedLyrics) || Math.abs((a.duration || 0) - (duration || 0)) - Math.abs((b.duration || 0) - (duration || 0)));
      r = good[0] || null;
    }
  }
  if (!r || r.instrumental) return remember(key, { found: !!(r && r.instrumental), instrumental: !!(r && r.instrumental), lines: [], plain: '' }, 3600e3);
  const lines = parseSynced(r.syncedLyrics);
  return remember(key, { found: true, synced: lines.length > 0, lines, plain: lines.length ? '' : String(r.plainLyrics || ''), source: 'LRCLIB' });
}

const MUSIC_WORDS = /\b(singer|rapper|band|musician|duo|trio|group|DJ|disc jockey|producer|songwriter|composer|vocalist|record|music|hip hop|pop|rock|rapper|girl group|boy band)\b/i;
async function artist(name) {
  const n = clean('', name).artist || String(name || '').trim();
  if (!n) return { found: false };
  const key = 'ar|' + n.toLowerCase();
  const hit = recall(key); if (hit !== undefined) return hit;
  const s = await getJson('https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ action: 'query', list: 'search', format: 'json', srlimit: '6', srsearch: `${n} music` }));
  if (s === undefined) return { found: false, error: 'Artist info could not be fetched right now.' };
  const norm = x => x.toLowerCase().replace(/\s*\(.*\)$/, '').replace(/[^a-z0-9]/g, '');
  // The artist's own page first ("Queen (band)" etc.), then search results; never list pages like "… discography"
  const own = [n, `${n} (band)`, `${n} (singer)`, `${n} (musician)`, `${n} (rapper)`, `${n} (group)`, `${n} (duo)`];
  const found = ((s && s.query && s.query.search) || []).map(x => x.title).filter(t => !/discography|videography|\bsongs\b|list of|albums|tours?\b|awards/i.test(t));
  found.sort((a, b) => (norm(b) === norm(n)) - (norm(a) === norm(n)));
  const titles = [...new Set([...found.filter(t => norm(t) === norm(n)), ...own, ...found])];
  for (const t of titles.slice(0, 9)) {
    const p = await getJson('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(t.replace(/ /g, '_')));
    if (!p || p.type !== 'standard') continue;
    if (!norm(p.title).includes(norm(n)) && !norm(n).includes(norm(p.title))) continue;
    if (!MUSIC_WORDS.test(`${p.description || ''} ${p.extract || ''}`)) continue;
    const bio = (String(p.extract || '').match(/[^.!?]+[.!?]+(\s|$)/g) || [p.extract || '']).slice(0, 3).join('').trim();
    return remember(key, { found: true, name: n, title: p.title, description: p.description || '', bio, image: (p.originalimage && p.originalimage.source) || (p.thumbnail && p.thumbnail.source) || '', source: 'Wikipedia' });
  }
  return remember(key, { found: false, name: n }, 3600e3);
}

module.exports = { lyrics, artist, clean, parseSynced };
