// Scripts Orbit puts into the TV app's page (couch YouTube). Used by Orbit's own window (tvwindow.js) and by the Edge way.

// Orbit's own Back (controller Circle, phone remote) marks its Escape first, so it still goes back; any other Escape
// during a video, or while the window is small, only changes the window size.
const ESC_SRC = `(() => { if (window.__orbitEsc) return; window.__orbitEsc = 1; let eat = false;
    addEventListener('keydown', e => {
      if (e.key !== 'Escape' || Date.now() - (window.__orbitBackAt || 0) < 800) return;
      if (document.activeElement && document.activeElement.id === '__orbitQ') return;   // Orbit's search box closes itself
      if (!window.__orbitMini && !/\\/watch/.test(location.href)) return;
      e.preventDefault(); e.stopImmediatePropagation(); eat = true;
      if (!e.repeat && window.__orbitWin) window.__orbitWin('toggle');
    }, true);
    addEventListener('keyup', e => { if (e.key === 'Escape' && eat) { eat = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  })();`;

// Orbit's own search box inside the TV app: YouTube's TV search screen is made for a remote (Backspace = Back, fast
// typing drops letters). "/" or typing on the search screen opens a real text box; Enter opens the TV app's results
// (#/search?q=…, checked 2026-12-18); Esc closes it. Keys typed in the box never reach the TV app.
const SEARCH_SRC = `(() => { if (window.__orbitSearch) return; window.__orbitSearch = 1;
    let box = null, inp = null, closing = false, eatUp = null;
    const make = () => {
      box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:50%;top:8%;transform:translateX(-50%);z-index:2147483647;width:56vw;background:#111d;backdrop-filter:blur(8px);border:2px solid #ff3355;border-radius:1.5vw;padding:1.6vw 1.9vw;box-shadow:0 20px 60px #000c;font-family:Segoe UI,Roboto,sans-serif';
      // built with DOM calls: YouTube enforces Trusted Types, so innerHTML would throw
      const el = (tag, css, text) => { const e = document.createElement(tag); e.style.cssText = css; if (text) e.textContent = text; box.appendChild(e); return e; };
      el('div', 'color:#bbb;font-size:1.4vw;margin-bottom:.7vw', 'Search YouTube');
      inp = el('input', 'width:100%;box-sizing:border-box;font-size:2.4vw;padding:.8vw 1.1vw;border-radius:.9vw;border:0;background:#fff;color:#111;outline:none');
      inp.id = '__orbitQ'; inp.autocomplete = 'off'; inp.spellcheck = false;
      el('div', 'color:#999;font-size:1.2vw;margin-top:.7vw', 'Enter to search · Esc to close');
      inp.addEventListener('blur', () => { if (!closing && box.isConnected) setTimeout(() => box.isConnected && inp.focus(), 0); });
    };
    const open = first => { if (!box) make(); if (!box.isConnected) { document.documentElement.appendChild(box); inp.value = ''; } if (first) inp.value += first; inp.focus(); };
    const close = () => { closing = true; if (box) box.remove(); closing = false; };
    const mine = e => inp && e.target === inp;
    addEventListener('keydown', e => {
      if (mine(e)) {
        e.stopImmediatePropagation();
        if (e.key === 'Enter') { e.preventDefault(); eatUp = 'Enter'; const q = inp.value.trim(); close(); if (q) location.hash = '#/search?q=' + encodeURIComponent(q); }
        else if (e.key === 'Escape') { e.preventDefault(); eatUp = 'Escape'; close(); }
        return;
      }
      if (eatUp === e.key) { e.preventDefault(); e.stopImmediatePropagation(); return; }   // key still held after closing
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const onSearch = /^#\\/search/.test(location.hash);
      if (e.key === '/' || (onSearch && e.key.length === 1 && e.key !== ' ')) {
        e.preventDefault(); e.stopImmediatePropagation(); open(e.key === '/' ? '' : e.key);
      }
    }, true);
    for (const t of ['keyup', 'keypress', 'input']) addEventListener(t, e => {
      if (mine(e)) e.stopImmediatePropagation();
      else if (eatUp && e.key === eatUp) { e.preventDefault(); e.stopImmediatePropagation(); if (t === 'keyup') eatUp = null; }   // the TV app acts on key-up
    }, true);
  })();`;

// YouTube's TV player asks "can you play this size, this speed, this HDR?" by adding them to the video type, and expects
// a no for silly values. A desktop engine ignores the extras and says yes to everything, so the player trusts none of
// it and stays at 720p, 30 pictures a second. Answered properly here. (Found by VacuumTube, MIT licence, shy1132.)
const PLAYER_SRC = `(() => { if (window.__orbitPlayer || !window.MediaSource) return; window.__orbitPlayer = 1;
    const real = MediaSource.isTypeSupported.bind(MediaSource), hdr = () => matchMedia('(dynamic-range: high)').matches;
    const upTo = max => v => Number(v) > 0 && Number(v) <= max;
    const ask = { width: upTo(7680), height: upTo(4320), framerate: upTo(120), bitrate: upTo(2e8), channels: upTo(8),
      eotf: v => v === 'bt709' || ((v === 'smpte2084' || v === 'arib-std-b67') && hdr()), cryptoblockformat: v => v === 'subsample', 'decode-to-texture': v => v === 'true' || v === 'false' };
    const hdrCodec = c => { const p = c.trim().split('.'), t = p[0] === 'vp09' ? p[6] : p[0] === 'av01' ? p[7] : ''; return t === '16' || t === '18'; };
    MediaSource.isTypeSupported = type => {
      const [mime, ...rest] = String(type).split(';').map(x => x.trim()), keep = [mime];
      for (const x of rest) {
        const i = x.indexOf('='), k = x.slice(0, i).trim().toLowerCase(), v = x.slice(i + 1).trim().replace(/^"|"$/g, '');
        if (k === 'codecs') { if (!hdr() && v.split(',').some(hdrCodec)) return false; keep.push(x); }
        else if (Object.hasOwn(ask, k)) { if (!ask[k](v)) return false; }
        else keep.push(x);
      }
      return real(keep.join('; '));
    };
  })();`;

module.exports = { ESC_SRC, SEARCH_SRC, PLAYER_SRC };
