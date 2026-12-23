// Phone remote chat: plain typed commands, no AI. "play starboy", "pause", "volume 30", "open netflix",
// "youtube witcher guide", "launch witcher", "music mode", "close". Talks to Orbit's own local API.
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1' };
const YT_TV = id => `https://www.youtube.com/tv#/watch?v=${encodeURIComponent(id)}`;
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const HELP = `Try:
• play starboy  /  play my liked songs
• pause · resume · next · previous
• volume 30 · louder · quieter
• what's playing
• youtube witcher guide
• open youtube / netflix / brave
• launch witcher
• music mode · game mode · exit game mode
• close · home`;

async function ytFirst(q) {
  const r = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en`, { headers: UA, signal: AbortSignal.timeout(10000) });
  if (!r.ok) return null;
  const m = (await r.text()).match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) return null;
  let found = null;
  JSON.stringify(JSON.parse(m[1]), (k, v) => {
    if (!found && v && v.videoRenderer && v.videoRenderer.videoId) {
      const x = v.videoRenderer, title = ((x.title && x.title.runs) || []).map(t => t.text).join('');
      if (!/#shorts/i.test(title)) found = { id: x.videoId, title };
    }
    return v;
  });
  return found;
}

module.exports = function remoteChat({ port, log = () => {}, navigate, home }) {
  const base = () => `http://127.0.0.1:${typeof port === 'function' ? port() : port}`;
  let pending = null;   // a "Did you mean …?" song waiting for yes/no
  const get = p => fetch(base() + p, { signal: AbortSignal.timeout(15000) }).then(r => r.json());
  const post = (p, b) => fetch(base() + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}), signal: AbortSignal.timeout(30000) })
    .then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));

  async function now() {
    try {
      const [m, s] = await Promise.all([get('/api/music').catch(() => ({})), get('/api/status').catch(() => ({}))]);
      return { track: m.now || null, app: (s.running && s.running.title) || null, musicMode: !!s.musicMode };
    } catch { return { track: null, app: null }; }
  }

  // Best library match for a spoken name ("witcher", "netflix", "mario kart")
  async function find(name) {
    const want = norm(name).split(' ').filter(w => w && !['the', 'app', 'game'].includes(w));
    if (!want.length) return null;
    const { games = [] } = await get('/api/library');
    let best = null;
    for (const g of games) {
      const t = norm(g.title), words = new Set(t.split(' '));
      const hit = want.filter(w => words.has(w) || (w.length > 3 && t.includes(w))).length;
      if (!hit) continue;
      const score = hit / want.length * 10 - (words.size - hit) * 0.2 + (t === want.join(' ') ? 5 : 0) + (g.platform === 'media' ? 0.5 : 0) + Math.min(g.plays || 0, 20) * 0.05;
      if (hit / want.length >= 0.6 && (!best || score > best.score)) best = { g, score };
    }
    return best && best.g;
  }

  async function launch(g, url) {
    const r = await post('/api/launch', url ? { id: g.id, url } : { id: g.id });
    if (r.ok) return `Opening ${g.title}`;
    return r.error || `Couldn't open ${g.title}.`;
  }

  async function music(action, arg) {
    const r = await post('/api/music/cmd', { action, arg });
    return r.ok;
  }

  async function handle(raw) {
    const text = String(raw || '').trim().slice(0, 200);
    const t = norm(text).replace(/^(please|can you|could you|hey orbit|orbit)\s+/, '').replace(/\s+please$/, '');
    let m;
    log('remote chat: ' + t);
    // Answer to "Did you mean …?"
    const offer = pending; pending = null;
    if (offer && /^(yes|yeah|yep|yup|sure|ok|okay|play it|do it|y)$/.test(t)) {
      const r = await post('/api/music/play', { item: offer.item });
      return r.ok ? `Playing ${offer.title}${offer.artist ? ' – ' + offer.artist : ''}` : `Sorry, ${offer.title} wouldn't play.`;
    }
    if (offer && /^(no|nope|nah|n)$/.test(t)) return 'Okay. Type the name again if I got it wrong.';
    if (!t || /^(help|commands|\?)$/.test(t)) return HELP;

    // music controls
    if (/^(pause|stop|stop music|pause music|be quiet|shh+)$/.test(t)) return (await music('pause')) ? 'Paused.' : 'Nothing is playing.';
    if (/^(resume|play|unpause|continue|play music)$/.test(t)) return (await music('play')) ? 'Playing.' : 'Music isn\'t open. Try "play my liked songs".';
    if (/^(next|skip|next song|skip song|skip this)$/.test(t)) return (await music('next')) ? 'Skipped.' : 'Nothing is playing.';
    if (/^(previous|prev|back song|last song|previous song|go back a song)$/.test(t)) return (await music('prev')) ? 'Going back.' : 'Nothing is playing.';
    if ((m = t.match(/^(?:set )?(?:the )?volume (?:to )?(\d{1,3})(?: percent)?$/)) || (m = t.match(/^(\d{1,3}) ?(?:percent )?volume$/))) return (await music('volume', Math.min(100, +m[1]))) ? `Volume ${Math.min(100, +m[1])}.` : 'Music isn\'t open.';
    if (/^(louder|volume up|turn it up|up)$/.test(t)) return (await music('volumeBy', 10)) ? 'Louder.' : 'Music isn\'t open.';
    if (/^(quieter|softer|volume down|turn it down|down)$/.test(t)) return (await music('volumeBy', -10)) ? 'Quieter.' : 'Music isn\'t open.';
    if (/^(mute)$/.test(t)) return (await music('volume', 0)) ? 'Muted.' : 'Music isn\'t open.';
    if (/^(what s playing|whats playing|what is playing|now playing|what song is this|song)$/.test(t)) {
      const n = await now();
      if (n.track && n.track.title) return `${n.track.playing === false ? 'Paused' : 'Playing'}: ${n.track.title}${n.track.artist ? ' – ' + n.track.artist : ''}`;
      return n.app ? `${n.app} is open. No music playing.` : 'Nothing is playing.';
    }

    // modes
    if (/^(music mode|start music mode|music mode on)$/.test(t)) { await post('/api/music-mode', { on: true }); return 'Music mode on.'; }
    if (/^(stop music mode|exit music mode|music mode off)$/.test(t)) { await post('/api/music-mode', { on: false }); return 'Music mode off.'; }
    if (/^(game mode|start game mode|game mode on|enter game mode)$/.test(t)) { const r = await post('/api/game-mode', { on: true, from: 'phone' }); return r.error || 'Game mode on.'; }
    if (/^(exit game mode|stop game mode|game mode off|leave game mode)$/.test(t)) { const r = await post('/api/game-mode', { on: false }); return r.error || 'Game mode off. Your apps are coming back.'; }

    // closing / home
    if (/^(close|close it|close app|close game|quit|exit|close the game|close the app)$/.test(t)) { const r = await post('/api/close'); return r.ok === false ? (r.error || 'Nothing to close.') : 'Closing.'; }
    if (/^(home|go home|orbit|show orbit)$/.test(t)) { home(); return 'Showing Orbit.'; }

    // music requests
    if (/^play (my )?(liked|likes|favorite|favourite)( songs| music)?$/.test(t)) {
      const r = await post('/api/music/play', { item: { source: 'yt', kind: 'playlist', playlistId: 'LM', title: 'your Liked music', shuffle: true } });
      return r.ok ? 'Shuffling your liked songs.' : 'Couldn\'t open your liked songs (are you signed in to YouTube Music?).';
    }

    // YouTube: "youtube X", "search youtube for X", "play X on youtube", "watch X"
    if ((m = t.match(/^(?:search )?youtube (?:for )?(.+)$/)) || (m = t.match(/^(?:play|watch|find) (.+) on youtube$/)) || (m = t.match(/^watch (.+)$/))) {
      const v = await ytFirst(m[1]).catch(() => null);
      if (!v) return `Couldn't find "${m[1]}" on YouTube.`;
      const s = await get('/api/status').catch(() => ({}));
      if (s.running && s.running.id === 'media-youtube' && navigate && (await navigate(YT_TV(v.id)))) return `Playing on YouTube: ${v.title}`;
      const r = await launch({ id: 'media-youtube', title: 'YouTube' }, YT_TV(v.id));
      return r.startsWith('Opening') ? `Playing on YouTube: ${v.title}` : r;
    }

    // open an app or game
    if ((m = t.match(/^(?:open|launch|start|run|play game|load) (.+)$/))) {
      const g = await find(m[1]);
      if (!g) return `I couldn't find "${m[1]}" in Orbit.`;
      return launch(g);
    }

    // "play X" → a song (or a game if it matches a game's name exactly enough)
    if ((m = t.match(/^(?:play|put on|listen to) (.+)$/))) {
      const r = await post('/api/music/request', { q: m[1] });
      if (r.ok) return `Playing ${r.title || m[1]}${r.artist ? ' – ' + r.artist : ''}`;
      if (r.notFound && r.suggest) {          // no song by that name: offer the closest real one
        pending = r.suggest;
        return `I couldn't find "${r.song || m[1]}"${r.artist ? ' by ' + r.artist : ''}. Did you mean ${r.suggest.title}${r.suggest.artist ? ' – ' + r.suggest.artist : ''}? Reply yes to play it.`;
      }
      return r.error || `Couldn't find "${m[1]}".`;
    }

    // a bare name: try the library
    const g = await find(t);
    if (g) return launch(g);
    return `Not sure what "${text}" means. Type "help" for commands.`;
  }

  return { handle: t => handle(t).catch(e => { log('remote chat error ' + e.message); return 'Something went wrong: ' + e.message; }), now };
};
