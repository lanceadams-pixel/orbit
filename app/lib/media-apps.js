// TV & video apps shown on the "TV & Video" shelf and the Home screen. Each opens full screen in its own Edge window.
// noDebug: open without the debugging link (sites with bot checks)
// input: 'keys'  = the site has a TV-style interface that works with arrow keys/Enter/Escape (D-pad, Cross, Circle)
//        'mouse' = left stick moves the pointer, Cross clicks, right stick scrolls, D-pad = arrow keys
// skin: how the tile looks (background, wordmark colour and font). icon: picture shown on the tile (saved locally).
// To change the list, copy it into config.json as "mediaApps".
// A current (2024) Samsung TV: YouTube warns older TVs that they are no longer supported
const TV_UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 8.0) AppleWebKit/537.36 (KHTML, like Gecko) 120.0.6099.5/8.0 TV Safari/537.36';
const fav = d => `https://www.google.com/s2/favicons?domain=${d}&sz=256`;

module.exports = [
  { id: 'youtube', title: 'YouTube', subtitle: 'Video', url: 'https://www.youtube.com/tv', input: 'keys', userAgent: TV_UA, profile: 'streaming',
    icon: fav('youtube.com'), color: '#ff0033',
    skin: { bg: 'linear-gradient(145deg, #2a2a2a 0%, #0f0f0f 60%)', fg: '#ffffff', accent: '#ff0033', font: '"Segoe UI Variable Display", "Segoe UI", sans-serif', weight: 800, spacing: '-.03em' } },
  // noDebug: Google refuses to sign in while the debugging link is attached ("This browser or app may not be secure")
  { id: 'youtube-music', title: 'YouTube Music', subtitle: 'Music', url: 'https://music.youtube.com', input: 'mouse', profile: 'streaming', noDebug: true,
    icon: 'https://music.youtube.com/img/favicon_144.png', color: '#ff0000',
    skin: { bg: 'radial-gradient(120% 120% at 80% 0%, #3b0a0a 0%, #120404 55%, #030303 100%)', fg: '#ffffff', accent: '#ff2b2b', font: '"Segoe UI Variable Display", "Segoe UI", sans-serif', weight: 700, spacing: '-.02em' } },
  { id: 'netflix', title: 'Netflix', subtitle: 'Movies & TV', url: 'https://www.netflix.com/browse', input: 'mouse', profile: 'streaming',
    color: '#e50914',
    skin: { bg: 'radial-gradient(130% 100% at 50% 120%, #5a0208 0%, #160203 55%, #000 100%)', fg: '#e50914', accent: '#e50914', font: '"Bebas Neue", Impact, "Arial Narrow", sans-serif', weight: 400, spacing: '.06em', upper: true, big: true } },
  { id: 'apple-music', title: 'Apple Music', subtitle: 'Music', url: 'https://music.apple.com', input: 'mouse', profile: 'streaming',
    icon: fav('music.apple.com'), color: '#fa2d48',
    skin: { bg: 'linear-gradient(150deg, #fb5c74 0%, #fa233b 45%, #9b0d2a 100%)', fg: '#ffffff', accent: '#ffffff', font: '"Segoe UI Variable Display", "Segoe UI", sans-serif', weight: 700, spacing: '-.02em' } },
  // noDebug: Crunchyroll's Cloudflare check never passes while Orbit's debugging link is attached, so it opens without it
  // (the controller still works: stick = pointer, Cross = click, D-pad = arrow keys, Circle = back)
  { id: 'crunchyroll', title: 'Crunchyroll', subtitle: 'Anime', url: 'https://www.crunchyroll.com', input: 'mouse', profile: 'streaming', noDebug: true,
    icon: 'https://www.crunchyroll.com/build/assets/img/favicons/apple-touch-icon-v2-180x180.png', color: '#f47521',
    skin: { bg: 'linear-gradient(150deg, #ff8a3d 0%, #f47521 40%, #a8400c 100%)', fg: '#ffffff', accent: '#ffffff', font: '"Segoe UI Variable Display", "Segoe UI", sans-serif', weight: 800, spacing: '-.02em' } },
  { id: 'wetv', title: 'WeTV', subtitle: 'Asian dramas', url: 'https://wetv.vip/en', input: 'mouse', profile: 'streaming',
    icon: fav('wetv.vip'), color: '#ff6a00',
    skin: { bg: 'linear-gradient(150deg, #1d2b64 0%, #0c1230 55%, #05070f 100%)', fg: '#ffffff', accent: '#ff7a1a', font: '"Segoe UI Variable Display", "Segoe UI", sans-serif', weight: 800, spacing: '-.01em' } },
  // browser: 'brave' = opens the Brave browser itself (full screen, own Orbit profile). If Brave isn't installed,
  // pressing the tile downloads Brave's official installer and opens it.
  { id: 'brave', title: 'Brave', subtitle: 'Web browser', url: 'https://search.brave.com', input: 'mouse', browser: 'brave',
    icon: fav('brave.com'), color: '#fb542b',
    skin: { bg: 'linear-gradient(150deg, #ff7a45 0%, #fb542b 40%, #8a1c06 100%)', fg: '#ffffff', accent: '#ffffff', font: '"Segoe UI Variable Display", "Segoe UI", sans-serif', weight: 800, spacing: '-.02em' } }
];
