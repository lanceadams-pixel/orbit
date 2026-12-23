// Tiny Chrome DevTools Protocol client, used to talk to the windows that Orbit opens
// (controller navigation inside TV & video apps, and reading "continue watching" lists).
const fs = require('fs');
const path = require('path');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Edge writes the debugging port it picked (we start it with --remote-debugging-port=0) into the profile folder
function readPort(profileDir) {
  try { return +fs.readFileSync(path.join(profileDir, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0] || 0; } catch { return 0; }
}
function clearPort(profileDir) { try { fs.unlinkSync(path.join(profileDir, 'DevToolsActivePort')); } catch {} }

async function pageTarget(port) {
  const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) });
  const list = await r.json();
  return list.find(t => t.type === 'page' && !/^(devtools|edge|chrome-extension):/.test(t.url)) || null;
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0, opened = false;
    const pending = new Map(), listeners = new Map();
    const api = {
      closed: false,
      on(method, fn) { listeners.set(method, [...(listeners.get(method) || []), fn]); },   // events from the page
      send(method, params = {}) {
        return new Promise((res, rej) => {
          if (api.closed) return rej(new Error('closed'));
          const i = ++id;
          pending.set(i, { res, rej });
          try { ws.send(JSON.stringify({ id: i, method, params })); } catch (e) { pending.delete(i); return rej(e); }
          setTimeout(() => { if (pending.delete(i)) rej(new Error('timeout ' + method)); }, 60000);
        });
      },
      close() { try { ws.close(); } catch {} }
    };
    ws.onopen = () => { opened = true; resolve(api); };
    ws.onerror = () => { if (!opened) reject(new Error('could not connect')); };
    ws.onclose = () => { api.closed = true; if (!opened) reject(new Error('could not connect')); for (const p of pending.values()) p.rej(new Error('closed')); pending.clear(); };
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result);
      } else if (m.method && listeners.has(m.method)) for (const fn of listeners.get(m.method)) { try { fn(m.params || {}); } catch {} }
    };
  });
}

async function evaluate(c, expression) {
  const r = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
  return r.result.value;
}

// Real (trusted) key presses and clicks inside the page, whichever window has focus
const KEYS = {
  ArrowUp: [38, ''], ArrowDown: [40, ''], ArrowLeft: [37, ''], ArrowRight: [39, ''],
  Enter: [13, '\r'], Escape: [27, ''], ' ': [32, ' '], f: [70, 'f'], m: [77, 'm'], Backspace: [8, '']
};
async function key(c, k) {
  const [code, text] = KEYS[k] || [0, ''];
  const base = { key: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, code: k === ' ' ? 'Space' : k.length === 1 ? 'Key' + k.toUpperCase() : k };
  await c.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text: text || undefined, ...base });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
async function click(c, x, y) {
  await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

module.exports = { sleep, readPort, clearPort, pageTarget, connect, evaluate, key, click };
