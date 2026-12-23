// Celebrations shared by Learn mode and Trading mode: XP pop-ups, combos, level up (confetti + sound),
// new rank, badges, daily goal, streak, boss beaten. Confetti: canvas-confetti (ISC, vendor/confetti.browser.js).
(function () {
  const css = `
  .gm-pop{position:fixed;left:50%;top:38%;transform:translate(-50%,0);font:800 34px system-ui,sans-serif;color:#ffd84d;text-shadow:0 4px 20px #000a;pointer-events:none;z-index:9999;animation:gmUp 1.3s ease-out forwards}
  .gm-pop small{display:block;font-size:18px;color:#ff8a3d;text-align:center}
  @keyframes gmUp{0%{opacity:0;transform:translate(-50%,20px) scale(.8)}15%{opacity:1;transform:translate(-50%,0) scale(1.1)}100%{opacity:0;transform:translate(-50%,-70px) scale(1)}}
  .gm-card{position:fixed;right:24px;bottom:24px;display:flex;gap:14px;align-items:center;padding:14px 20px;border-radius:16px;background:#1b2033;box-shadow:0 18px 50px #000b,inset 0 0 0 1px #ffffff18;color:#fff;font:600 16px system-ui,sans-serif;z-index:9998;animation:gmIn .4s ease-out}
  .gm-card i{font-style:normal;font-size:34px}.gm-card small{display:block;color:#9aa3b8;font-weight:500;font-size:13px}
  @keyframes gmIn{from{opacity:0;transform:translateY(30px)}to{opacity:1;transform:none}}
  .gm-big{position:fixed;inset:0;display:grid;place-items:center;background:radial-gradient(circle,#1d2450ee,#05060bf2);z-index:9997;animation:gmIn .3s}
  .gm-big>div{text-align:center;color:#fff;font-family:system-ui,sans-serif}
  .gm-big .lv{font:900 120px system-ui;background:linear-gradient(#fff3a0,#ffb21e);-webkit-background-clip:text;color:transparent;line-height:1;filter:drop-shadow(0 8px 30px #ffb21e66);animation:gmPulse 1.2s ease-in-out infinite}
  .gm-big h2{font-size:38px;margin:10px 0 6px}.gm-big p{color:#b8c0d4;font-size:18px;margin:0 0 22px}
  .gm-big button{font:700 18px system-ui;padding:12px 34px;border-radius:999px;border:0;background:#fff;color:#0b0d14;cursor:pointer}
  @keyframes gmPulse{50%{transform:scale(1.06)}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  // ---- sounds (made on the fly, nothing to download) ----
  let ac = null;
  function tone(freqs, dur = 0.12, type = 'triangle', gap = 0.09, vol = 0.12) {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      freqs.forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * gap;
        o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
      });
    } catch {}
  }
  const SND = { right: () => tone([660, 880]), wrong: () => tone([220, 180], 0.2, 'sawtooth', 0.12, 0.05), combo: () => tone([660, 880, 1100]),
    level: () => tone([523, 659, 784, 1046, 1318], 0.3, 'triangle', 0.12, 0.14), badge: () => tone([784, 988, 1175], 0.25), goal: () => tone([523, 784, 1046], 0.3) };

  const confetti = (opts) => { try { window.confetti && window.confetti(Object.assign({ particleCount: 140, spread: 90, origin: { y: 0.6 }, disableForReducedMotion: true }, opts)); } catch {} };

  function pop(text, sub) {
    const e = document.createElement('div'); e.className = 'gm-pop'; e.innerHTML = text + (sub ? `<small>${sub}</small>` : '');
    document.body.appendChild(e); setTimeout(() => e.remove(), 1400);
  }
  let cardY = 0;
  function card(icon, title, sub, ms = 4500) {
    const e = document.createElement('div'); e.className = 'gm-card'; e.style.bottom = (24 + cardY) + 'px'; cardY += 84;
    e.innerHTML = `<i>${icon}</i><div>${title}<small>${sub || ''}</small></div>`;
    document.body.appendChild(e); setTimeout(() => { e.remove(); cardY = Math.max(0, cardY - 84); }, ms);
  }
  function big(top, title, sub) {
    const e = document.createElement('div'); e.className = 'gm-big';
    e.innerHTML = `<div><div class="lv">${top}</div><h2>${title}</h2><p>${sub || ''}</p><button>Keep going</button></div>`;
    document.body.appendChild(e);
    const close = () => e.remove();
    e.querySelector('button').onclick = close; e.onclick = ev => { if (ev.target === e) close(); };
    setTimeout(close, 6000);
    confetti(); setTimeout(() => confetti({ angle: 60, origin: { x: 0, y: 0.7 } }), 250); setTimeout(() => confetti({ angle: 120, origin: { x: 1, y: 0.7 } }), 400);
  }

  // events come from the server (learn.py Progress.record): show each one
  function show(events) {
    if (!events || !events.length) return;
    let delay = 0;
    for (const e of events) {
      setTimeout(() => {
        if (e.type === 'xp') { pop(`+${e.amount} XP`, e.mult > 1 ? `×${e.mult} combo · ${e.combo} in a row` : ''); (e.mult > 1 ? SND.combo : SND.right)(); }
        else if (e.type === 'level') { SND.level(); big(e.level, `Level ${e.level}!`, 'Nice work!'); }
        else if (e.type === 'rank') { SND.badge(); card('🎖️', `New rank: ${e.rank}`, e.subject ? e.subject[0].toUpperCase() + e.subject.slice(1) : ''); }
        else if (e.type === 'badge') { SND.badge(); card(e.icon, `Badge: ${e.title}`, e.desc); confetti({ particleCount: 60, spread: 60 }); }
        else if (e.type === 'goal') { SND.goal(); card('🎯', 'Daily goal reached!', `${e.goal} XP today`); confetti({ particleCount: 80 }); }
        else if (e.type === 'streak') card('🔥', `${e.days}-day streak`, 'Come back tomorrow to keep it');
        else if (e.type === 'boss') { SND.level(); big('🐉', 'Boss beaten!', '+100 XP'); }
        else if (e.type === 'boss-failed') { SND.wrong(); card('💔', 'Not this time', 'Review the lessons and try the boss again'); }
        else if (e.type === 'perfect') card('💯', 'Perfect lesson', 'Every question right first time: +20 XP');
        else if (e.type === 'best') { SND.goal(); card('🏆', `New personal best: ${e.score}`, `Old best ${e.old}`); confetti({ particleCount: 90 }); }
      }, delay);
      delay += e.type === 'xp' ? 350 : 700;
    }
  }
  window.Gamify = { show, sound: SND, confetti, pop, card };
})();
