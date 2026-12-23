// "Continue watching" for the Home screen, read from the apps you signed in to.
// When nothing is running, Orbit opens the TV & video profile in a hidden Edge window for a minute,
// visits Netflix / Crunchyroll / YouTube with your sign-in, and reads what you were watching.
// Nothing is sent anywhere: the lists are kept in data\feeds.json on this PC.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const cdp = require('./cdp');
const folder = require('./browserfolder');
const { sleep } = cdp;

const prelude = passive => `
  const PASSIVE = ${passive ? 'true' : 'false'};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const abs = u => { try { return new URL(u, location.href).href; } catch { return ''; } };
  const imgOf = el => {
    const i = el && el.querySelector('img'); if (!i) return '';
    const s = i.currentSrc || i.src || (i.getAttribute('srcset') || '').split(' ')[0];
    return s && !s.startsWith('data:') ? abs(s) : '';
  };
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(400); } return fn(); };
`;

const YT_LIST = `
  await until(() => document.querySelector('a[href^="/watch?v="]') || document.querySelector('a[href*="ServiceLogin"]'), 12000);
  await sleep(1200);
  const map = new Map();
  for (const a of document.querySelectorAll('a[href^="/watch?v="]')) {
    const id = (a.getAttribute('href').match(/[?&]v=([\\w-]{11})/) || [])[1]; if (!id) continue;
    const it = map.get(id) || { id, title: '', channel: '' };
    const t = (a.getAttribute('title') || '').trim();
    const txt = (a.textContent || '').trim().replace(/\\s+/g, ' ');
    if (t) it.title = t; else if (!it.title && txt.length > 3 && txt.length < 160 && !/^\\d+:\\d+/.test(txt)) it.title = txt;
    if (!it.channel) {
      const box = a.closest('ytd-rich-item-renderer,ytd-video-renderer,yt-lockup-view-model,ytd-grid-video-renderer');
      const ch = box && box.querySelector('ytd-channel-name a, a[href^="/@"]');
      if (ch && ch.textContent.trim()) it.channel = ch.textContent.trim();
    }
    map.set(id, it);
  }
  const items = [...map.values()].filter(v => v.title).slice(0, 15).map(v => ({ ...v, thumb: 'https://i.ytimg.com/vi/' + v.id + '/hqdefault.jpg' }));
  if (!items.length) return { status: document.querySelector('a[href*="ServiceLogin"]') ? 'signed-out' : 'ok', items: [] };
  return { status: 'ok', items };
`;

const SOURCES = [
  { id: 'netflix', url: 'https://www.netflix.com/browse', run: `
    await until(() => document.querySelector('.lolomoRow, .list-profiles, .profile-gate-label, [data-uia*="profile"]') || !location.pathname.startsWith('/browse'), 15000);
    if (!location.pathname.startsWith('/browse')) return { status: 'signed-out', items: [] };
    if (!document.querySelector('.lolomoRow')) return { status: 'pick-profile', items: [] };
    let row = null;
    for (let i = 0; i < 10 && !row; i++) {
      row = document.querySelector('.lolomoRow[data-list-context="continueWatching"]');
      if (!row) { if (PASSIVE) break; scrollBy(0, innerHeight * 0.8); await sleep(900); }
    }
    let kind = 'continue';
    if (!row) { row = document.querySelector('.lolomoRow[data-list-context="queue"]'); kind = 'mylist'; }
    if (!row) return { status: 'ok', items: [] };
    if (!PASSIVE) { row.scrollIntoView({ block: 'center' }); await sleep(1500); }
    const seen = new Set(), items = [];
    for (const a of row.querySelectorAll('a[href*="/watch/"]')) {
      const id = (a.getAttribute('href').match(/\\/watch\\/(\\d+)/) || [])[1]; if (!id || seen.has(id)) continue; seen.add(id);
      const card = a.closest('.title-card-container, .slider-item, .title-card') || a;
      const img = card.querySelector('img');
      const title = (a.getAttribute('aria-label') || (card.querySelector('.fallback-text') || {}).textContent || (img && img.alt) || '').trim();
      const bar = card.querySelector('.progress-completed, [class*="progress"] span');
      items.push({ id, title, image: imgOf(card), url: 'https://www.netflix.com/watch/' + id, progress: bar ? parseFloat(bar.style.width) || null : null });
    }
    return { status: 'ok', kind, items: items.filter(i => i.title || i.image).slice(0, 15) };
  ` },
  { id: 'crunchyroll', appOnly: true, url: 'https://www.crunchyroll.com/', run: `
    await until(() => document.querySelector('a[href*="/watch/"], a[href*="/series/"]') || /just a moment/i.test(document.title), 18000);
    if (/just a moment/i.test(document.title)) return { status: 'blocked', items: [] };
    let sec = null;
    for (let i = 0; i < 10 && !sec; i++) {
      const h = [...document.querySelectorAll('h1,h2,h3,h4,span,div,p')].find(e => e.children.length === 0 && /^continue watching$/i.test(e.textContent.trim()));
      if (h) { let p = h; while (p && p !== document.body && !p.querySelector('a[href*="/watch/"]')) p = p.parentElement; if (p && p !== document.body) sec = p; }
      if (!sec) { if (PASSIVE) break; scrollBy(0, innerHeight * 0.8); await sleep(900); }
    }
    if (!sec) return { status: document.querySelector('a[href*="login"], a[href*="sso.crunchyroll.com"]') ? 'signed-out' : 'ok', items: [] };
    if (!PASSIVE) { sec.scrollIntoView({ block: 'center' }); await sleep(1500); }
    const seen = new Set(), items = [];
    for (const a of sec.querySelectorAll('a[href*="/watch/"]')) {
      const id = (a.getAttribute('href').match(/\\/watch\\/([A-Z0-9]+)/i) || [])[1]; if (!id || seen.has(id)) continue; seen.add(id);
      let card = a; for (let k = 0; k < 4 && card.parentElement && !card.querySelector('img'); k++) card = card.parentElement;
      const head = card.querySelector('h4,h3,[class*="title"]');
      const title = (a.getAttribute('title') || a.getAttribute('aria-label') || (head && head.textContent) || '').trim();
      items.push({ id, title, image: imgOf(card), url: abs(a.getAttribute('href')) });
    }
    return { status: 'ok', items: items.filter(i => i.title || i.image).slice(0, 15) };
  ` },
  { id: 'youtube-subs', url: 'https://www.youtube.com/feed/subscriptions', run: YT_LIST },
  { id: 'youtube-history', url: 'https://www.youtube.com/feed/history', run: YT_LIST }
];

// Big wide pictures on a Netflix or Crunchyroll page, for the screensaver. Netflix: the banner and preview pictures.
// Crunchyroll: its banner art, asked for at screen size (its picture links carry the width and blur in them).
const ART = {
  netflix: String.raw`(() => [...document.querySelectorAll('img')].filter(i => i.naturalWidth >= 1000 && i.naturalWidth > i.naturalHeight * 1.4 && /nflx/.test(i.currentSrc || i.src)).map(i => {
    const box = i.closest('.billboard, .billboard-row, .previewModal--player_container, .previewModal--container') || i.parentElement;
    const logo = box && box.querySelector('img.title-logo, img[class*="titleTreatment-logo"], img[class*="title-logo"]');
    return { u: i.currentSrc || i.src, t: ((logo && (logo.alt || logo.title)) || i.alt || '').trim() };
  }))()`,
  crunchyroll: String.raw`(() => [...document.querySelectorAll('img')].map(i => {
    const u = i.currentSrc || i.src || '';
    if (!/^https:\/\/imgsrv\.crunchyroll\.com\/.*width/.test(u) || !(i.naturalWidth > i.naturalHeight * 1.4)) return null;
    if (!/CurationAssets|keyart|hero|backdrop/i.test(u) && i.getBoundingClientRect().width < innerWidth * 0.5) return null;
    const big = u.replace(/(,|%2C)blur(=|%3D)\d+/gi, '').replace(/width(=|%3D)\d+/i, 'width$11920');
    const named = decodeURIComponent((u.split('CurationAssets/')[1] || '').split('/')[0] || '');
    return { u: big, t: (i.alt || named || '').trim() };
  }).filter(Boolean))()`
};

// Page code that reads one site's list. passive = read only what is on screen (used while you are using the app yourself)
function extractor(id, passive) {
  const s = SOURCES.find(x => x.id === id);
  return `(async () => { ${prelude(passive)} ${s.run} })()`;
}
// Keep the last good list when a visit finds nothing because the page didn't load properly (or was blocked)
function merge(old, r) {
  const hadItems = old && old.items && old.items.length && Date.now() - (old.at || 0) < 3 * 864e5;
  if (r.status === 'blocked' || (r.status === 'ok' && !r.items.length && hadItems)) return old || { status: r.status, items: [], at: Date.now() };
  return { ...r, at: Date.now() };
}

// DATA: whose sign-ins to read (a person's own folder, or Orbit's data folder for the owner's). only: just these lists.
const { writeJson, readJson } = require('./safe');
module.exports = exports = function feeds({ EDGE, DATA, log, busy, only }) {
  const FILE = path.join(DATA, 'feeds.json');
  const PROFILE = path.join(DATA, 'apps', 'streaming');
  let data = { at: 0, sources: {} };
  data = { ...data, ...readJson(FILE, {}) };
  let child = null, syncing = null, stopped = false;
  let moved = 0;           // Edge restarted itself (it does after an update): the program the hidden window lives in now
  const ARTFILE = path.join(DATA, 'saver-art.json');
  let art = {};
  art = readJson(ARTFILE, {});
  // newest first, no repeats, 40 per app
  function putArt(id, list) {
    const good = (Array.isArray(list) ? list : []).filter(p => p && /^https:\/\/[^'"()\s]+$/.test(p.u || ''));
    if (!good.length) return;
    const seen = new Set();
    const next = [...good.map(p => ({ u: p.u, t: String(p.t || '').slice(0, 90) })), ...(art[id] || [])].filter(p => !seen.has(p.u) && seen.add(p.u)).slice(0, 40);
    if (JSON.stringify(next) === JSON.stringify(art[id])) return;
    art = { ...art, [id]: next };
    try { writeJson(ARTFILE, art); } catch {}
    log('feeds', id, 'screensaver pictures', next.length);
  }

  // A normal Edge user agent (a hidden window otherwise says "HeadlessEdg", which some sites refuse)
  function userAgent() {
    let v = '143.0.0.0';
    try { const d = fs.readdirSync(path.dirname(EDGE)).filter(n => /^\d+\.\d+\.\d+\.\d+$/.test(n)).sort((a, b) => parseInt(b) - parseInt(a)); if (d[0]) v = d[0]; } catch {}
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v.split('.')[0]}.0.0.0 Safari/537.36 Edg/${v}`;
  }

  function stop() {
    stopped = true;
    const pid = moved || (child && child.pid);
    child = null; moved = 0;
    if (!pid) return false;
    try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }); } catch {}
    return true;
  }

  function sync() {
    if (syncing) return syncing;
    if (!EDGE || busy() || !fs.existsSync(PROFILE)) return Promise.resolve(data);
    stopped = false;
    syncing = (async () => {
      const started = Date.now();
      try {
        // One left over from before (Orbit lost sight of it) is closed; an open app on this folder means: not now
        const f = await folder.free(PROFILE, log);
        if (f.open || stopped) return data;
        cdp.clearPort(PROFILE);
        child = spawn(EDGE, ['--headless=new', `--user-data-dir=${PROFILE}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
          '--mute-audio', '--window-size=1600,1000', `--user-agent=${userAgent()}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
        const mine = child; let gone = false;
        const bye = () => { gone = true; if (child === mine) child = null; };
        mine.on('exit', bye); mine.on('error', bye);
        let port = 0;
        let idle = 0;
        for (let i = 0; i < 60 && !port && !stopped && idle < 20; i++) { await sleep(250); port = cdp.readPort(PROFILE); idle = gone && !folder.inUse(PROFILE) ? idle + 1 : 0; }
        // The first program is gone but the folder is in use: Edge started itself again. Follow the new one.
        if (gone && folder.inUse(PROFILE)) {
          const now = (await folder.owners(PROFILE)).find(o => o.hidden);
          if (now) { log('feeds: Edge restarted itself, now', now.pid); if (stopped) await folder.kill(now.pid); else { moved = now.pid; gone = false; } }
        }
        if (stopped) return data;                 // closed on purpose (an app was opened): nothing went wrong
        if (!port) throw new Error('hidden window did not start');
        let t = null;
        for (let i = 0; i < 20 && !t && !stopped && !gone; i++) { t = await cdp.pageTarget(port).catch(() => null); if (!t) await sleep(300); }
        if (stopped) return data;
        if (!t) throw new Error('no page');
        const c = await cdp.connect(t.webSocketDebuggerUrl);
        await c.send('Page.enable');
        const out = { ...data.sources };
        for (const s of SOURCES) {
          if (stopped || gone || c.closed || Date.now() - started > 150000) break;
          if (s.appOnly || (only && !only.includes(s.id))) continue;
          try {
            await c.send('Page.navigate', { url: s.url });
            await sleep(2500);
            const r = await cdp.evaluate(c, extractor(s.id, false));
            // keep the last good list if this visit found nothing because the page didn't load properly
            out[s.id] = merge(out[s.id], r);
            log('feeds', s.id, r.status, r.items.length);
            if (ART[s.id] && r.status === 'ok') {
              await sleep(1500);
              putArt(s.id, await cdp.evaluate(c, ART[s.id]));
              // a few titles' preview pictures, so there is more than the one banner
              if (s.id === 'netflix') for (const it of r.items.slice(0, 4)) {
                if (stopped || Date.now() - started > 150000) break;
                await c.send('Page.navigate', { url: 'https://www.netflix.com/browse?jbv=' + it.id });
                await sleep(3000);
                putArt(s.id, await cdp.evaluate(c, ART[s.id]));
              }
            }
          } catch (e) { if (!stopped) log('feeds', s.id, 'error', e.message); }
        }
        c.close();
        if (!stopped) { data = { at: Date.now(), sources: out }; writeJson(FILE, data); }
      } catch (e) { if (!stopped) log('feeds sync failed', e.message); }
      finally { stop(); syncing = null; if (folder.inUse(PROFILE)) { await sleep(700); await folder.free(PROFILE, log).catch(() => {}); } }
      return data;
    })();
    return syncing;
  }

  // A list read from an app window you have open (Crunchyroll blocks hidden windows)
  function put(id, r) {
    if (!r || r.status !== 'ok' || !r.items || !r.items.length) return;
    data.sources = { ...data.sources, [id]: { ...r, at: Date.now() } };
    try { writeJson(FILE, data); } catch {}
    log('feeds', id, 'from app window', r.items.length);
  }

  return { get: () => data, sync, stop, put, putArt, art: () => art, active: () => !!child || !!moved || !!syncing };
};

module.exports.extractor = extractor;
module.exports.ART = ART;
