'use strict';
// What each profile played, watched and listened to, kept on this PC only (data/activity.jsonl).
// One line per event: { t: 'game' | 'app' | 'song', w: profile id, id, title, artist, mins, at }.
// Stats start empty and fill from the day this was added.
const fs = require('fs'), path = require('path');

module.exports = function activity({ DATA, log = () => {} }) {
  const FILE = path.join(DATA, 'activity.jsonl');
  let cache = { mtime: -1, rows: [] };

  function add(ev) {
    try { fs.appendFileSync(FILE, JSON.stringify({ ...ev, at: ev.at || Date.now() }) + '\n'); }
    catch (e) { log('activity: could not save', e.message); }
  }
  function rows() {
    let st; try { st = fs.statSync(FILE); } catch { return []; }
    if (st.mtimeMs !== cache.mtime) {
      const out = [];
      for (const line of fs.readFileSync(FILE, 'utf8').split('\n')) { if (!line) continue; try { out.push(JSON.parse(line)); } catch {} }
      cache = { mtime: st.mtimeMs, rows: out };
    }
    return cache.rows;
  }

  // A song counts once it has played for 30 seconds (checked every few seconds while music plays)
  let cur = null;
  function noteSong(who, now) {
    if (!now || !now.title || now.ad || !who) { cur = null; return; }
    const key = `${who}|${now.title}|${now.artist || ''}`;
    if (!cur || cur.key !== key) cur = { key, heard: 0, last: Date.now(), counted: false };
    const t = Date.now();
    if (now.playing) cur.heard += Math.min(30000, t - cur.last);
    cur.last = t;
    if (!cur.counted && cur.heard >= 30000) {
      cur.counted = true;
      add({ t: 'song', w: who, title: now.title, artist: String(now.artist || '').split(/,| & | feat\.? | x /i)[0].trim() });
    }
  }

  const DAY = 864e5;
  function since(range) {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    if (range === 'week') { const back = (d.getDay() + 6) % 7; return d.getTime() - back * DAY; }   // from Monday
    if (range === 'month') { d.setDate(1); return d.getTime(); }
    return 0;
  }
  function summary(who, range = 'week') {
    const from = since(range), sum = (map, k, title, n) => { const x = map.get(k) || { title, n: 0 }; x.n += n; map.set(k, x); };
    const games = new Map(), apps = new Map(), songs = new Map(), artists = new Map();
    for (const r of rows()) {
      if (r.w !== who || r.at < from) continue;
      if (r.t === 'game') sum(games, r.id, r.title, r.mins || 0);
      else if (r.t === 'app') sum(apps, r.id, r.title, r.mins || 0);
      else if (r.t === 'song') { sum(songs, `${r.title}|${r.artist}`, r.title, 1); if (r.artist) sum(artists, r.artist.toLowerCase(), r.artist, 1); songs.get(`${r.title}|${r.artist}`).artist = r.artist; }
    }
    const top = (m, n = 5) => [...m.values()].sort((a, b) => b.n - a.n).slice(0, n);
    return { range, games: top(games), apps: top(apps), songs: top(songs), artists: top(artists) };
  }
  function headline(who) {
    const s = summary(who, 'week'), g = s.games[0];
    if (g) return `Most played: ${g.title}, ${g.n >= 60 ? (g.n / 60).toFixed(1).replace(/\.0$/, '') + ' h' : Math.round(g.n) + ' min'} this week`;
    if (s.songs[0]) return `Top song: ${s.songs[0].title}`;
    return 'Nothing yet this week';
  }

  // One artist, for this person: plays ever, plays this month, their rank among everyone they play, and the songs
  // of theirs played most
  function artistStats(who, name) {
    const low = s => String(s || '').toLowerCase().trim(), want = low(name).split(/,| & | feat\.? | x /i)[0].trim();
    const month = since('month'), by = new Map(), songs = new Map();
    let plays = 0, monthPlays = 0;
    for (const r of rows()) {
      if (r.w !== who || r.t !== 'song' || !r.artist) continue;
      const a = low(r.artist); by.set(a, (by.get(a) || 0) + 1);
      if (a !== want) continue;
      plays++; if (r.at >= month) monthPlays++;
      const s = songs.get(r.title) || { title: r.title, artist: r.artist, n: 0 }; s.n++; songs.set(r.title, s);
    }
    const order = [...by.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]), rank = order.indexOf(want) + 1;
    return { plays, monthPlays, rank, artists: order.length, songs: [...songs.values()].sort((a, b) => b.n - a.n).slice(0, 6) };
  }

  return { add, noteSong, summary, headline, artistStats };
};
