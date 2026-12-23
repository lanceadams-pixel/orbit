// YouTube: "PC or couch?" when it opens. Two big tiles; the D-pad / arrow keys / mouse pick, ✕ / Enter / click opens,
// ○ / Esc cancels. The last pick is already highlighted. YouTube's options (Options on its tile) can set
// "Always open as: Ask / PC / Couch" (see the end of this file).
(() => {
  const TILES = [
    ['couch', '🛋️', 'Couch', 'The TV app, full screen.', 'Controller: D-pad and ✕, like a TV.'],
    ['pc', '🖥️', 'PC', 'Normal desktop YouTube.', 'Touchpad works as the mouse.']
  ];
  let box = null, idx = 0, done = null;
  const css = `
    #ytmode { position: fixed; inset: 0; z-index: 9000; display: flex; flex-direction: column; align-items: center; justify-content: center;
      background: rgba(6, 6, 10, .82); backdrop-filter: blur(14px); font-family: "Segoe UI Variable Display", "Segoe UI", sans-serif; color: #f4f4f6; }
    #ytmode h2 { margin: 0 0 6px; font-size: 2.6vw; font-weight: 800; letter-spacing: -.02em; }
    #ytmode .sub { margin: 0 0 3.2vw; color: #a9a9b3; font-size: 1.15vw; }
    #ytmode .row { display: flex; gap: 2.6vw; }
    #ytmode .tile { width: 24vw; padding: 2.6vw 2vw 2.2vw; border-radius: 1.8vw; text-align: center; cursor: pointer;
      background: linear-gradient(160deg, #26262c, #141418); border: .2vw solid rgba(255, 255, 255, .08); transition: transform .14s, border-color .14s, box-shadow .14s; }
    #ytmode .tile.on { transform: scale(1.06); border-color: #ff3355; box-shadow: 0 0 0 .35vw rgba(255, 51, 85, .25), 0 2vw 4vw rgba(0, 0, 0, .5); }
    #ytmode .ico { font-size: 5vw; line-height: 1.1; }
    #ytmode .name { margin-top: 1vw; font-size: 2.1vw; font-weight: 800; }
    #ytmode .what { margin-top: .5vw; font-size: 1.15vw; color: #d6d6dc; }
    #ytmode .how { margin-top: .4vw; font-size: 1vw; color: #8f8f99; }
    #ytmode .last { display: inline-block; margin-top: 1vw; padding: .2vw .8vw; border-radius: 1vw; font-size: .85vw; background: rgba(255, 51, 85, .18); color: #ff8899; visibility: hidden; }
    #ytmode .tile.was .last { visibility: visible; }
    #ytmode .foot { margin-top: 3vw; color: #8f8f99; font-size: 1vw; }`;
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function paint() { if (box) box.querySelectorAll('.tile').forEach((t, i) => t.classList.toggle('on', i === idx)); }
  function finish(v) {
    if (!box) return;
    box.remove(); box = null;
    const d = done; done = null;
    if (v) sfx.open();
    if (d) d(v);
  }
  function open(last) {
    if (!document.getElementById('ytmode-css')) { const s = el('style'); s.id = 'ytmode-css'; s.textContent = css; document.head.appendChild(s); }
    box = el('div'); box.id = 'ytmode';
    box.appendChild(el('h2', '', 'How are you watching?'));
    box.appendChild(el('p', 'sub', 'YouTube opens two ways.'));
    const row = el('div', 'row');
    TILES.forEach(([v, ico, name, what, how], i) => {
      const t = el('div', 'tile' + (v === last ? ' was' : ''));
      t.appendChild(el('div', 'ico', ico)); t.appendChild(el('div', 'name', name));
      t.appendChild(el('div', 'what', what)); t.appendChild(el('div', 'how', how));
      t.appendChild(el('div', 'last', 'Last time'));
      t.onmouseenter = () => { idx = i; paint(); };
      t.onclick = () => finish(v);
      row.appendChild(t);
    });
    box.appendChild(row);
    box.appendChild(el('div', 'foot', '✕ / Enter / click to open  ·  ○ / Esc to cancel  ·  Always the same? Options on the YouTube tile'));
    box.onclick = e => { if (e.target === box) finish(null); };
    document.body.appendChild(box);
    idx = Math.max(0, TILES.findIndex(t => t[0] === last)); paint();
  }
  // → 'pc' | 'couch' | null (cancelled)
  window.askYtMode = async () => {
    let m = { always: 'ask', last: 'couch' };
    try { m = await (await fetch('/api/youtube/mode', { cache: 'no-store' })).json(); } catch {}
    if (m.always === 'pc' || m.always === 'couch') return m.always;
    if (box) finish(null);
    return new Promise(res => { done = res; open(m.last); });
  };
  const _act = window.act;
  window.act = a => {
    if (!box) return _act(a);
    if (a === 'left' || a === 'up') { idx = 0; paint(); sfx.move(); }
    else if (a === 'right' || a === 'down') { idx = 1; paint(); sfx.move(); }
    else if (a === 'ok') finish(TILES[idx][0]);
    else if (a === 'back' || a === 'menu') finish(null);
  };
  // Esc on the keyboard while the chooser is up only closes it (Orbit's own Esc would also go Home)
  addEventListener('keydown', e => { if (box && e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); finish(null); } }, true);
})();
