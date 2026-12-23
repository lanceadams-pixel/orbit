// A small floating calculator for Learn pages. Drag it by its top bar; type on the keyboard or click the keys.
(() => {
  if (window.orbitCalc) return;
  const KEY = 'orbit-calc';
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
  let box = null, expr = '', last = saved.last || '';

  // Work out "12 × (3 + 4) ÷ 2" without eval: numbers, + − × ÷, %, brackets, leading minus
  function calc(s) {
    const t = s.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').match(/\d*\.?\d+(?:e[+-]?\d+)?|[-+*/()%]/gi);
    if (!t || t.join('') !== s.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')) throw 0;
    let i = 0;
    const peek = () => t[i], next = () => t[i++];
    function prim() {
      let v, k = next();
      if (k === '-') return -prim();
      if (k === '+') return prim();
      if (k === '(') { v = sum(); if (next() !== ')') throw 0; }
      else { v = parseFloat(k); if (!isFinite(v)) throw 0; }
      while (peek() === '%') { next(); v /= 100; }
      return v;
    }
    function prod() { let v = prim(); while (peek() === '*' || peek() === '/') { const o = next(), r = prim(); v = o === '*' ? v * r : v / r; } return v; }
    function sum() { let v = prod(); while (peek() === '+' || peek() === '-') { const o = next(), r = prod(); v = o === '+' ? v + r : v - r; } return v; }
    const v = sum();
    if (i !== t.length || !isFinite(v)) throw 0;
    return +v.toPrecision(12);
  }
  const fmt = n => String(n).length > 14 ? n.toExponential(6) : String(n);

  function paint() {
    box.querySelector('.oc-expr').textContent = last && expr !== last ? `Last answer ${last}` : '';
    box.querySelector('.oc-out').textContent = expr || last || '0';
  }
  function press(k) {
    if (k === 'C') expr = '';
    else if (k === '⌫') expr = expr.slice(0, -1);
    else if (k === '=') {
      if (!expr) return;
      try { last = fmt(calc(expr)); expr = last; localStorage.setItem(KEY, JSON.stringify({ ...pos(), last })); }
      catch { box.querySelector('.oc-out').textContent = 'Error'; return; }
    } else {
      // start fresh after an answer when a number is typed; keep going when an operator is typed
      if (expr === last && last && /[\d.(]/.test(k)) expr = '';
      expr += k;
    }
    paint();
  }
  const pos = () => box ? { x: box.offsetLeft, y: box.offsetTop } : {};

  function build() {
    const st = document.createElement('style');
    st.textContent = `
      #orbit-calc{position:fixed;z-index:9990;width:260px;padding:10px;border-radius:16px;background:#141826f2;box-shadow:0 18px 50px #000b,inset 0 0 0 1px #ffffff1f;color:#fff;font:600 16px system-ui,sans-serif;user-select:none}
      #orbit-calc .oc-bar{display:flex;align-items:center;justify-content:space-between;cursor:move;padding:2px 4px 8px;font-size:13px;color:#aab3cc}
      #orbit-calc .oc-x{background:none;border:0;color:#aab3cc;font-size:18px;cursor:pointer;padding:0 4px}
      #orbit-calc .oc-scr{background:#0a0d16;border-radius:10px;padding:8px 10px;margin-bottom:8px;text-align:right;min-height:56px}
      #orbit-calc .oc-expr{font-size:12px;color:#7f89a6;min-height:15px}
      #orbit-calc .oc-out{font-size:24px;overflow-x:auto;white-space:nowrap;scrollbar-width:none}
      #orbit-calc .oc-keys{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
      #orbit-calc .oc-keys button{height:42px;border-radius:10px;border:0;background:#232a3d;color:#fff;font:inherit;font-size:17px;cursor:pointer}
      #orbit-calc .oc-keys button:hover{background:#2f3850}
      #orbit-calc .oc-keys .op{background:#2d3a63;color:#bcd0ff}
      #orbit-calc .oc-keys .eq{background:#4a7bff}`;
    document.head.appendChild(st);
    box = document.createElement('div'); box.id = 'orbit-calc';
    const keys = ['C', '(', ')', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '%', '0', '.', '=', '⌫'];
    box.innerHTML = `<div class="oc-bar"><span>Calculator</span><button type="button" class="oc-x" title="Close (Esc)">✕</button></div>
      <div class="oc-scr"><div class="oc-expr"></div><div class="oc-out">0</div></div>
      <div class="oc-keys">${keys.map(k => `<button type="button" data-k="${k}" class="${'÷×−+()%'.includes(k) ? 'op' : k === '=' ? 'eq' : ''}">${k}</button>`).join('')}</div>`;
    // ⌫ sits under the grid on its own row
    box.querySelector('[data-k="⌫"]').style.gridColumn = '4';
    box.querySelector('.oc-keys').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); });
    box.querySelector('.oc-x').onclick = hide;
    // drag by the top bar
    const bar = box.querySelector('.oc-bar');
    bar.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const dx = e.clientX - box.offsetLeft, dy = e.clientY - box.offsetTop;
      bar.setPointerCapture(e.pointerId);
      const mv = ev => place(ev.clientX - dx, ev.clientY - dy);
      const done = () => { bar.removeEventListener('pointermove', mv); localStorage.setItem(KEY, JSON.stringify({ ...pos(), last })); };
      bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', done, { once: true });
    });
    document.body.appendChild(box);
    place(saved.x != null ? saved.x : innerWidth - 300, saved.y != null ? saved.y : 70);
  }
  function place(x, y) {
    box.style.left = Math.max(0, Math.min(innerWidth - box.offsetWidth, x)) + 'px';
    box.style.top = Math.max(0, Math.min(innerHeight - box.offsetHeight, y)) + 'px';
  }
  function show() { if (!box) build(); box.hidden = false; paint(); }
  function hide() { if (box) box.hidden = true; }
  const isOpen = () => !!box && !box.hidden;

  // keyboard, while it's open (not while typing in the page's own boxes)
  addEventListener('keydown', e => {
    if (!isOpen() || e.ctrlKey || e.altKey || e.metaKey) return;
    const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const map = { '*': '×', '/': '÷', '-': '−', 'x': '×', Enter: '=', '=': '=', Backspace: '⌫', Delete: 'C', c: 'C' };
    const k = /^[\d.+()%]$/.test(e.key) ? e.key : map[e.key];
    if (e.key === 'Escape') { hide(); e.stopImmediatePropagation(); e.preventDefault(); return; }
    if (!k) return;
    e.preventDefault(); e.stopImmediatePropagation(); press(k);
  }, true);
  addEventListener('resize', () => isOpen() && place(box.offsetLeft, box.offsetTop));

  window.orbitCalc = { toggle: () => (isOpen() ? hide() : show()), isOpen, hide, _calc: calc };
})();
