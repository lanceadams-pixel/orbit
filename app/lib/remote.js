// Phone remote: a small page on the home Wi-Fi. Open it on a phone, enter the 4-digit PIN shown on the TV,
// then chat commands ("play starboy", "open netflix"), see what's playing, use it as a controller
// (D-pad, select, back, PS) and type into search boxes.
// Off until it is turned on in the menu. Only answers phones that know the PIN.
const http = require('http');
const os = require('os');
const crypto = require('crypto');

const PAGE = () => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="theme-color" content="#07080f"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<title>Orbit</title><style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;font-family:system-ui,Segoe UI,sans-serif}
html,body{height:100%}
body{margin:0;background:#07080f;color:#eef;display:flex;flex-direction:column;overscroll-behavior:none}
header{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 8px}
h1{font-size:17px;margin:0;letter-spacing:.3em;font-weight:600;opacity:.85}
.tabs{display:flex;gap:6px}.tabs button{height:34px;padding:0 14px;font-size:14px;border-radius:17px;background:#141729}
.tabs button.on{background:#2a36c9}
button{border:0;border-radius:18px;background:#171a2e;color:#fff;font-size:22px;touch-action:manipulation;cursor:pointer}
button:active{background:#3b4bff}
input{font-size:17px;padding:12px 14px;border-radius:22px;border:1px solid #2a2f4a;background:#121424;color:#fff;width:100%;outline:none}
#np{display:flex;align-items:center;gap:12px;margin:4px 12px 8px;padding:10px;border-radius:16px;background:#10122080;border:1px solid #1d2140}
#np img{width:52px;height:52px;border-radius:10px;object-fit:cover;background:#1a1d33;flex:none}
#np .tx{flex:1;min-width:0}#np b,#np span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#np b{font-size:15px}#np span{font-size:13px;opacity:.6;margin-top:2px}
#np .c{display:flex;gap:6px}#np .c button{width:40px;height:40px;font-size:16px;border-radius:20px}
#vol{width:calc(100% - 24px);margin:0 12px 6px;accent-color:#4b5bff}
#chat{flex:1;display:flex;flex-direction:column;min-height:0}
#log{flex:1;overflow-y:auto;padding:8px 12px;display:flex;flex-direction:column;gap:8px}
.m{max-width:82%;padding:9px 13px;border-radius:18px;font-size:15px;line-height:1.35;white-space:pre-wrap;word-wrap:break-word}
.me{align-self:flex-end;background:#2a36c9;border-bottom-right-radius:6px}
.or{align-self:flex-start;background:#171a2e;border-bottom-left-radius:6px}
.or.wait{opacity:.5}
#chips{display:flex;gap:6px;overflow-x:auto;padding:4px 12px;scrollbar-width:none}
#chips button{flex:none;height:34px;padding:0 13px;font-size:13px;border-radius:17px;white-space:nowrap}
#bar{display:flex;gap:8px;padding:8px 12px calc(10px + env(safe-area-inset-bottom))}
#bar button{width:58px;font-size:15px;border-radius:22px;background:#2a36c9}
#pad{flex:1;display:none;flex-direction:column;align-items:center;gap:18px;padding:14px 16px;overflow-y:auto}
#grid{display:grid;grid-template-columns:repeat(3,84px);grid-template-rows:repeat(3,84px);gap:10px}
.ok{background:#2a36c9;font-size:18px;font-weight:600}
.row{display:flex;gap:10px;width:100%;max-width:300px}.row button{flex:1;height:56px;font-size:16px}
#typebox{display:flex;gap:8px;width:100%;max-width:300px}#typebox button{width:80px;font-size:15px}
#pin{display:flex;gap:12px;flex-direction:column;align-items:center;padding:30px 24px}
#msg{opacity:.6;font-size:13px;text-align:center;min-height:16px}
</style></head><body>
<header><h1>ORBIT</h1><div class="tabs" id="tabs" style="display:none"><button id="tc" class="on" onclick="tab('chat')">Chat</button><button id="tp" onclick="tab('pad')">Remote</button></div></header>
<div id="pin"><div>Enter the PIN shown on the TV</div><input id="p" inputmode="numeric" maxlength="4" style="text-align:center;letter-spacing:.4em"><button class="ok" style="width:100%;height:52px" onclick="save()">Connect</button></div>
<div id="ui" style="display:none;flex:1;flex-direction:column;min-height:0">
 <div id="np"><img id="art" alt=""><div class="tx"><b id="nt">Nothing playing</b><span id="ns">Type a song to play it</span></div>
  <div class="c"><button onclick="say('previous',1)">⏮</button><button id="pp" onclick="say(playing?'pause':'resume',1)">▶</button><button onclick="say('next',1)">⏭</button></div></div>
 <input type="range" id="vol" min="0" max="100" value="50">
 <div id="chat">
  <div id="log"></div>
  <div id="chips">
   <button onclick="say('play my liked songs')">❤ Liked songs</button><button onclick="say('music mode')">Music mode</button>
   <button onclick="say('open youtube')">YouTube</button><button onclick="say('open netflix')">Netflix</button>
   <button onclick="say('what\\'s playing')">What's playing</button><button onclick="say('game mode')">Game mode</button>
   <button onclick="say('exit game mode')">Exit game mode</button><button onclick="say('close')">Close app</button><button onclick="say('help')">Help</button>
  </div>
  <div id="bar"><input id="q" placeholder="play starboy · open netflix · youtube …" enterkeyhint="send" autocomplete="off"><button onclick="ask()">Send</button></div>
 </div>
 <div id="pad">
  <div id="grid">
   <span></span><button onclick="b('up')">▲</button><span></span>
   <button onclick="b('left')">◀</button><button class="ok" onclick="b('ok')">OK</button><button onclick="b('right')">▶</button>
   <span></span><button onclick="b('down')">▼</button><span></span></div>
  <div class="row"><button onclick="b('back')">Back</button><button onclick="b('ps')">PS</button><button onclick="b('menu')">Menu</button></div>
  <div class="row"><button onclick="b('play')">⏯ Play</button><button onclick="b('tabPrev')">L1</button><button onclick="b('tabNext')">R1</button></div>
  <div id="typebox"><input id="t" placeholder="Type into the TV" enterkeyhint="send"><button onclick="send()">Send</button></div>
 </div>
</div>
<div id="msg"></div>
<script>
let pin=localStorage.orbitPin||'',playing=false,volBusy=0;
const $=id=>document.getElementById(id);
function show(on){$('pin').style.display=on?'none':'flex';$('ui').style.display=on?'flex':'none';$('tabs').style.display=on?'flex':'none';if(on){refresh();if(!$('log').children.length)add('or','Hi! Type what you want, like "play starboy" or "open netflix". Type help for more.')}}
show(!!pin);
function save(){pin=$('p').value.trim();localStorage.orbitPin=pin;post('/btn',{b:'ping'}).then(r=>{if(r)show(true)})}
async function post(u,o){try{const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...o,pin})});
 if(r.status===403){localStorage.orbitPin='';pin='';msg('Wrong PIN');show(false);return null}
 if(!r.ok){msg('Orbit said no ('+r.status+')');return null}
 msg('');return await r.json()}catch{msg('Not connected — same Wi-Fi as the laptop?');return null}}
function msg(m){$('msg').textContent=m}
function tab(x){$('chat').style.display=x==='chat'?'flex':'none';$('pad').style.display=x==='pad'?'flex':'none';$('tc').classList.toggle('on',x==='chat');$('tp').classList.toggle('on',x==='pad')}
function add(cls,text){const d=document.createElement('div');d.className='m '+cls;d.textContent=text;$('log').appendChild(d);$('log').scrollTop=1e9;return d}
async function say(text,quiet){navigator.vibrate&&navigator.vibrate(12);if(!quiet)add('me',text);const w=quiet?null:add('or wait','…');
 const r=await post('/chat',{text});if(w){if(r){w.textContent=r.reply;w.classList.remove('wait')}else w.remove()}
 setTimeout(refresh,700);setTimeout(refresh,2500)}
function ask(){const q=$('q');const v=q.value.trim();if(!v)return;q.value='';say(v)}
$('q').addEventListener('keydown',e=>{if(e.key==='Enter')ask()});
function b(x){navigator.vibrate&&navigator.vibrate(15);post('/btn',{b:x})}
function send(){const t=$('t');if(!t.value)return;post('/text',{text:t.value,enter:true});t.value=''}
$('t').addEventListener('keydown',e=>{if(e.key==='Enter')send()});
$('vol').addEventListener('input',e=>{volBusy=Date.now();clearTimeout(window.vt);window.vt=setTimeout(()=>post('/chat',{text:'volume '+e.target.value}),250)});
async function refresh(){if(!pin||document.hidden)return;const r=await post('/now',{});if(!r)return;const t=r.track;
 playing=!!(t&&t.playing!==false&&t.title);$('pp').textContent=playing?'⏸':'▶';
 if(t&&t.title){$('nt').textContent=t.title;$('ns').textContent=[t.artist,r.app&&r.app!=='YouTube Music'?r.app+' open':''].filter(Boolean).join(' · ');if(t.art&&$('art').src!==t.art)$('art').src=t.art}
 else{$('nt').textContent=r.app?r.app+' is open':'Nothing playing';$('ns').textContent=r.app?'':'Type a song to play it';$('art').removeAttribute('src')}
 if(t&&typeof t.volume==='number'&&Date.now()-volBusy>3000)$('vol').value=t.volume}
setInterval(refresh,5000);document.addEventListener('visibilitychange',refresh);
</script></body></html>`;

const BUTTONS = new Set(['up', 'down', 'left', 'right', 'ok', 'back', 'ps', 'menu', 'play', 'tabPrev', 'tabNext', 'ping']);

function addresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal && !/^169\.254/.test(a.address)) out.push(a.address);
  return out;
}

class Remote {
  constructor({ port = 7788, log = () => {}, onButton, onText, onChat, onNow }) {
    Object.assign(this, { port, log, onButton, onText, onChat, onNow });
    this.pin = String(crypto.randomInt(1000, 10000));
    this.server = null; this.tries = new Map();
  }
  info() { return { on: !!this.server, pin: this.pin, urls: addresses().map(a => `http://${a}:${this.port}/`) }; }
  start() {
    if (this.server) return this.info();
    this.server = http.createServer((req, res) => {
      const ip = req.socket.remoteAddress || '';
      if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(PAGE()); }
      let b = '';
      req.on('data', c => { b += c; if (b.length > 4000) req.destroy(); });
      req.on('end', async () => {
        let j = {}; try { j = JSON.parse(b); } catch {}
        const t = this.tries.get(ip) || 0;
        if (t > 20) { res.writeHead(429); return res.end(); }                 // too many wrong PINs from this phone
        if (String(j.pin) !== this.pin) { this.tries.set(ip, t + 1); res.writeHead(403); return res.end(); }
        if (t) this.tries.delete(ip);      // the right PIN: old typing mistakes don't count any more
        let out = { ok: true };
        try {
          if (req.url === '/btn' && BUTTONS.has(j.b)) { if (j.b !== 'ping') this.onButton(j.b); }
          else if (req.url === '/text' && typeof j.text === 'string') this.onText(j.text.slice(0, 300), !!j.enter);
          else if (req.url === '/chat' && typeof j.text === 'string' && this.onChat) out = { ok: true, reply: await this.onChat(j.text.slice(0, 200)) };
          else if (req.url === '/now' && this.onNow) out = await this.onNow();
        } catch (e) { this.log('remote ' + e.message); out = { ok: false, reply: 'Something went wrong.' }; }
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
      });
    });
    this.server.on('error', e => { this.log('remote ' + e.message); this.server = null; });
    this.server.listen(this.port, '0.0.0.0');
    this.log('phone remote on ' + this.port);
    return this.info();
  }
  stop() { if (this.server) { this.server.close(); this.server = null; } return this.info(); }
}
module.exports = { Remote };
