// Orbit's Learn mode: subjects as a path of lessons with boss tests, hands-on simulations, a daily goal and streak,
// XP / levels / ranks, badges, the Daily Chart Challenge and a family leaderboard.
// Progress is kept per person (Orbit's lib/learnhub.js); celebrations come from gamify.js.
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const Q = new URLSearchParams(location.search);
const IN_ORBIT = window.parent !== window;
const WHO = (() => { const w = Q.get('who'); if (w) localStorage.learnWho = w; return w || localStorage.learnWho || ''; })();
if (Q.get('tv') === '1') document.body.classList.add('tv');
const whoQ = WHO ? 'who=' + encodeURIComponent(WHO) : '';
$('#nav-trading').href = '/learn/trading?tv=1' + (whoQ ? '&' + whoQ : '');

function toast(t, err) { const e = $('#toast'); e.textContent = t; e.className = 'toast show' + (err ? ' err' : ''); clearTimeout(e.t); e.t = setTimeout(() => e.className = 'toast', 4000); }
async function api(path, body) {
  const url = '/api/lx/' + path + (whoQ ? (path.includes('?') ? '&' : '?') + whoQ : '');
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let j; try { j = await r.json(); } catch { j = { error: 'Orbit is not reachable.' }; }
  if (!r.ok || (j && j.ok === false)) throw new Error((j && j.error) || 'Something went wrong.');
  if (j && j.events && window.Gamify) Gamify.show(j.events);
  return j;
}
const record = (kind, subject, lesson, item, right, extra) => api('progress', { kind, subject, lesson, item, right, extra }).then(p => { mergeMe(p); return p; }).catch(e => toast(e.message, true));

const META = {
  trading: { title: 'Trading', icon: '📈', color: '#2ecc71', blurb: 'Forex, stocks, crypto and gold, with real charts. Practice money only.' },
  engineering: { title: 'Engineering', icon: '⚙️', color: '#f5b041', blurb: 'Electricity and machines: move the sliders and see.' },
  science: { title: 'Science', icon: '🔬', color: '#5b8cff', blurb: 'Physics, chemistry and biology you can play with.' }
};
let ME = null;
const SUBJ = {};

function mergeMe(p) { if (!p || !p.level) return; ME = { ...(ME || {}), ...p }; drawMe(); }
async function loadMe() { ME = await api('learn/me'); drawMe(); return ME; }
async function loadSubjects() { await Promise.all(Object.keys(META).map(async id => { try { SUBJ[id] = await api('subject?id=' + id); } catch (e) { SUBJ[id] = { units: [] }; } })); }
const allLessons = sid => (SUBJ[sid] ? SUBJ[sid].units.flatMap(u => u.lessons.map(l => ({ ...l, unit: u.id }))) : []);
const findLesson = id => { for (const sid of Object.keys(SUBJ)) { const l = allLessons(sid).find(x => x.id === id); if (l) return { sid, l }; } return null; };
const isDone = id => !!(ME && ME.done && ME.done[id]);

// ---------------------------------------------------------------- header: level, streak, goal
function ring(pct, size, stroke, color, inner) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct));
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="#ffffff14" stroke-width="${stroke}" fill="none"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${color}" stroke-width="${stroke}" fill="none" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    ${inner ? `<text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle">${inner}</text>` : ''}</svg>`;
}
function drawMe() {
  if (!ME) return;
  const lvPct = (ME.xp - ME.level_from) / (ME.level_to - ME.level_from);
  const flame = ME.streak.days ? `<span class="flame" style="--s:${Math.min(1.6, 0.9 + ME.streak.days / 30)}">🔥</span>${ME.streak.days}` : '<span class="flame off">🔥</span>0';
  $('#me').innerHTML = `<span class="who">${esc(ME.who)}</span><span class="lvl">Lv ${ME.level}<i><b style="width:${lvPct * 100}%"></b></i></span>
    <span class="streak" title="Learning streak">${flame}</span>${ring(ME.today / ME.goal, 30, 4, '#ffd84d')}<span class="muted small">${ME.today}/${ME.goal} XP</span>`;
}

// ---------------------------------------------------------------- pages
function route() {
  const [page, a, b] = (location.hash.slice(1) || 'home').split('/');
  // Inside Orbit the start and subject pages are Orbit's own map
  if (IN_ORBIT && (page === 'home' || META[page])) { stopTimers(); return parent.postMessage({ orbitPage: 'exit' }, '*'); }
  window.scrollTo(0, 0);
  stopTimers();
  $$('.top nav a').forEach(x => x.classList.toggle('on', x.id === 'nav-home' && page === 'home'));
  backdrop(META[page] ? page : META[a] ? a : SUB);
  if (META[page]) return subjectPage(page);
  if (page === 'lesson') return lessonPage(a, b);
  if (page === 'boss') return bossPage(a, b);
  if (page === 'challenge') return challengePage();
  if (page === 'badges') return badgesPage();
  if (page === 'review') return reviewPage();
  return homePage();
}
window.addEventListener('hashchange', route);

// ---------------------------------------------------------------- the big screen: one lesson large, chapters along the bottom
const SUBKEY = 'learnSub' + WHO;
let SUB = META[localStorage[SUBKEY]] ? localStorage[SUBKEY] : 'trading';
let UNIT = '';   // chapter picked on the strip; empty = the one you're up to
const nextIn = u => u.lessons.find(l => !isDone(l.id));
const bossDue = (sid, u) => u.id !== 'mine' && u.lessons.length && !nextIn(u) && !(ME.bosses || {})[`${sid}:${u.id}`];

// each subject has its own backdrop, drawn here so nothing is downloaded
function art(sid) {
  let s = '';
  if (sid === 'trading') {
    let y = 620;
    for (let i = 0; i < 26; i++) {
      const h = 36 + ((i * 53) % 90), up = (i * 7) % 5 !== 0;
      y += up ? -22 : 30;
      const x = 620 + i * 38, c = up ? '#2ecc71' : '#ff6b6b';
      s += `<path d="M${x + 9} ${y - 26} V${y + h + 26}" stroke="${c}" stroke-width="3"/><rect x="${x}" y="${y}" width="18" height="${h}" rx="3" fill="${c}"/>`;
    }
  } else if (sid === 'engineering') {
    const gear = (cx, cy, r, n) => `<g transform="translate(${cx} ${cy})" fill="none" stroke="#f5b041" stroke-width="5"><circle r="${r}"/><circle r="${r * 0.34}"/>`
      + Array.from({ length: n }, (_, i) => `<rect x="-13" y="${-r - 26}" width="26" height="26" rx="5" transform="rotate(${i * 360 / n})"/>`).join('') + '</g>';
    s = gear(1180, 300, 190, 16) + gear(930, 560, 110, 10) + gear(1390, 620, 130, 12)
      + '<path d="M600 140 H860 L920 200 H1010 M640 760 H780 L840 700" fill="none" stroke="#f5b041" stroke-width="4"/>';
  } else {
    s = '<g fill="none" stroke="#8ab4ff" stroke-width="4">'
      + [0, 60, 120].map(a => `<ellipse cx="1150" cy="390" rx="360" ry="128" transform="rotate(${a} 1150 390)"/>`).join('')
      + '</g><circle cx="1150" cy="390" r="54" fill="#8ab4ff"/><circle cx="1510" cy="390" r="17" fill="#ffd166"/><circle cx="970" cy="78" r="17" fill="#ff7a59"/><circle cx="970" cy="702" r="17" fill="#7fd1ff"/>';
  }
  return `<svg viewBox="0 0 1600 900" preserveAspectRatio="xMaxYMid slice">${s}</svg>`;
}
function backdrop(sid) {
  let b = $('#bg');
  if (!b) { b = document.createElement('div'); b.id = 'bg'; document.body.prepend(b); }
  if (b.dataset.s !== sid) { b.dataset.s = sid; b.innerHTML = art(sid); }
  document.body.dataset.subject = sid;
}

function stage() {
  const m = META[SUB], units = (SUBJ[SUB] && SUBJ[SUB].units) || [], r = ME.ranks[SUB];
  const upTo = units.find(u => nextIn(u) || bossDue(SUB, u)) || units[units.length - 1];
  const u = units.find(x => x.id === UNIT) || upTo;
  let kicker = m.title, title = m.title, meta = m.blurb, go = '';
  if (u) {
    const l = nextIn(u), boss = bossDue(SUB, u);
    kicker = `${m.title} · ${u.title}`;
    if (l) {
      const n = u.lessons.findIndex(x => x.id === l.id) + 1;
      title = l.title; meta = `Lesson ${n} of ${u.lessons.length} · +50 XP · ${r.name}, ${r.xp} XP`;
      go = `<button class="go" data-go="lesson" data-l="${esc(l.id)}">${isDone(u.lessons[0].id) ? 'Continue' : 'Start lesson'}</button>`;
    } else if (boss) {
      title = `Boss: ${u.title}`; meta = 'Every lesson done. Six questions, three hearts.';
      go = `<button class="go" data-go="boss" data-u="${esc(u.id)}">Fight the boss</button>`;
    } else {
      title = `${u.title} complete`; meta = `All ${u.lessons.length} lessons done · ${r.name}, ${r.xp} XP`;
      go = `<button class="go" data-go="map">Look back over it</button>`;
    }
  }
  const cards = units.map(x => {
    const done = x.lessons.filter(l => isDone(l.id)).length;
    return `<button class="chap${u && x.id === u.id ? ' on' : ''}" data-unit="${esc(x.id)}"><i>${x.icon || m.icon}</i><b>${esc(x.title)}</b>
      <small>${done} of ${x.lessons.length}</small><span class="bar"><b style="width:${x.lessons.length ? done / x.lessons.length * 100 : 0}%"></b></span></button>`;
  }).join('');
  $('#stage').innerHTML = `
    <div class="subtabs">${Object.entries(META).map(([id, x]) => `<button data-sub="${id}" class="${id === SUB ? 'on' : ''}">${x.title}</button>`).join('')}</div>
    <div class="big-text"><p class="kicker">${esc(kicker)}</p><h1>${esc(title)}</h1><p class="meta">${esc(meta)}</p>
      <div class="row">${go}<button data-go="challenge">Daily challenge</button><button data-go="map">All lessons</button></div></div>
    <div class="strip">${cards}</div>`;
  $$('[data-sub]').forEach(b => b.onclick = () => { SUB = localStorage[SUBKEY] = b.dataset.sub; UNIT = ''; backdrop(SUB); stage(); $(`[data-sub="${SUB}"]`).focus(); });
  $$('[data-unit]').forEach(b => b.onclick = () => { UNIT = b.dataset.unit; stage(); $(`[data-unit="${CSS.escape(UNIT)}"]`).focus(); });
  $$('[data-go]').forEach(b => b.onclick = () => {
    const g = b.dataset.go;
    if (g === 'lesson') openLesson(SUB, b.dataset.l);
    else if (g === 'boss') location.hash = `boss/${SUB}/${b.dataset.u}`;
    else location.hash = g === 'map' ? SUB : 'challenge';
  });
  const on = $('.chap.on');
  if (on) on.parentNode.scrollLeft = on.offsetLeft - on.parentNode.offsetLeft - 8;
}

// a learning day ends at 4 am, in this PC's own time (the same as lib/learnhub.js)
const learnDay = () => { const d = new Date(Date.now() - 4 * 3600e3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const onHome = () => ['', '#', '#home'].includes(location.hash);
async function homePage() {
  try { await loadMe(); } catch (e) { toast(e.message, true); if (!ME) return; }
  if (!onHome()) return;   // a lesson was opened while this loaded
  const v = ME;
  const playedToday = v.challenge.days && v.challenge.days[learnDay()];
  const badges = [...v.badge_list].sort((a, b) => (b.got ? 1 : 0) - (a.got ? 1 : 0)).slice(0, 12);
  backdrop(SUB);
  $('#view').innerHTML = `
    <section id="stage"></section>
    <h2 class="sec">Your progress</h2>
    <section class="hero">
      <div class="card lvcard"><div class="biglv">${v.level}</div><div><h2>Hi ${esc(v.who)}</h2>
        <p class="muted">Level ${v.level} · ${v.xp} XP · ${v.level_to - v.xp} XP to level ${v.level + 1}</p>
        <div class="bar big"><b style="width:${(v.xp - v.level_from) / (v.level_to - v.level_from) * 100}%"></b></div>
        <p class="muted small">${v.streak.days ? `🔥 ${v.streak.days}-day streak (best ${v.streak.best})` : 'Learn something today to start a streak'} · ${v.freeze.left ? '🧊 streak freeze ready this week' : '🧊 freeze used this week'}</p></div></div>
      <div class="card goalcard">${ring(v.today / v.goal, 120, 12, v.today >= v.goal ? '#2ecc71' : '#ffd166', `${v.today}/${v.goal}`)}
        <div><h3>Daily goal</h3><p class="muted small">XP today. Your streak grows each day you learn.</p>
        <div class="goals">${[30, 50, 100].map(g => `<button class="${g === v.goal ? 'primary' : ''}" data-goal="${g}">${g === 30 ? 'Casual' : g === 50 ? 'Regular' : 'Serious'} · ${g}</button>`).join('')}</div></div></div>
    </section>
    <div class="grid2">
      <div class="card chal"><h3>📊 Daily Chart Challenge</h3><p class="muted">5 real charts, 30 seconds each. The same puzzles for everyone today.</p>
        <p>${playedToday ? `Today's score: <b>${playedToday}</b>` : 'Not played today'} · Personal best <b>${v.challenge.best || 0}</b></p>
        <button class="primary" onclick="location.hash='challenge'">${playedToday ? 'Play again' : 'Play today\'s challenge'}</button></div>
      <div class="card"><h3>🃏 Review</h3><p class="muted">${v.due ? `${v.due} flashcard${v.due === 1 ? '' : 's'} due. A minute of review keeps them in your head.` : 'Nothing due. Finish lessons to collect flashcards.'}</p>
        <button ${v.due ? 'class="primary"' : 'disabled'} onclick="location.hash='review'">Review cards</button></div>
    </div>
    <div class="grid2">
      <div class="card"><h3>🏅 Badges <span class="muted small">${Object.keys(v.badges).length} of ${v.badge_list.length}</span></h3>
        <div class="shelf">${badges.map(b => `<div class="badge ${b.got ? 'got' : ''}" title="${esc(b.desc)}"><i>${b.icon}</i><small>${esc(b.title)}</small></div>`).join('')}</div>
        <a href="#badges">See all badges →</a></div>
      <div class="card"><h3>👑 Family leaderboard <span class="muted small">this week</span></h3>
        ${(v.leaderboard || []).map((r, i) => `<div class="lb ${r.who === v.who ? 'me' : ''}"><span class="pos">${['🥇', '🥈', '🥉'][i] || i + 1}</span><b>${esc(r.who)}</b><span>${r.week} XP</span><span class="muted small">Lv ${r.level} · 🔥${r.streak} · ${r.badges} badges</span></div>`).join('') || '<p class="muted">Just you so far.</p>'}</div>
    </div>`;
  stage();
  $$('[data-goal]').forEach(b => b.onclick = async () => { await record('goal', 'trading', '', null, null, +b.dataset.goal); homePage(); });
}

// ---------------------------------------------------------------- a subject: the path map
const ZIG = [0, 70, 110, 70, 0, -70, -110, -70];
function subjectPage(sid) {
  const s = SUBJ[sid], m = META[sid];
  if (!s) return;
  let html = `<div class="subjhead" style="--c:${m.color}"><a href="#home">← Home</a><h1>${m.icon} ${m.title}</h1><p class="muted">${m.blurb}</p>
    <div class="rank"><b>${esc(ME.ranks[sid].name)}</b> · ${ME.ranks[sid].xp} XP · ladder: ${ME.ranks[sid].ladder.map(r => r === ME.ranks[sid].name ? `<b>${esc(r)}</b>` : esc(r)).join(' → ')}</div></div>`;
  for (const u of s.units) {
    const done = u.lessons.filter(l => isDone(l.id)).length, all = done === u.lessons.length;
    const bossBeaten = ME.bosses && ME.bosses[`${sid}:${u.id}`];
    html += `<section class="unit"><div class="unithead" style="--c:${m.color}"><span>${u.icon || m.icon}</span><div><h2>${esc(u.title)}</h2><small>${esc(u.blurb || '')} · ${done}/${u.lessons.length}</small></div></div><div class="path">`;
    let cur = false;
    u.lessons.forEach((l, i) => {
      const unlocked = i === 0 || isDone(u.lessons[i - 1].id) || isDone(l.id);
      const state = isDone(l.id) ? 'done' : unlocked ? (cur ? 'open' : 'cur') : 'locked';
      if (state === 'cur') cur = true;
      html += `<div class="node ${state}" style="--x:${ZIG[i % ZIG.length]}px;--c:${m.color}" data-l="${esc(l.id)}" data-s="${sid}" title="${esc(l.title)}">
        <button>${state === 'done' ? '✓' : state === 'locked' ? '🔒' : i + 1}</button><span>${esc(l.title)}</span>${state === 'cur' ? '<em>Start</em>' : ''}</div>`;
    });
    if (u.id !== 'mine') html += `<div class="node boss ${bossBeaten ? 'done' : all ? 'cur' : 'locked'}" style="--x:${ZIG[u.lessons.length % ZIG.length]}px" data-boss="${esc(u.id)}" data-s="${sid}">
      <button>${bossBeaten ? '👑' : '🐉'}</button><span>Boss: ${esc(u.title)} test</span>${all && !bossBeaten ? '<em>Fight</em>' : ''}</div>`;
    html += '</div></section>';
  }
  $('#view').innerHTML = html;
  $$('.node[data-l]').forEach(n => n.onclick = () => {
    if (n.classList.contains('locked')) return toast('Finish the lesson before it first.');
    openLesson(n.dataset.s, n.dataset.l);
  });
  $$('.node[data-boss]').forEach(n => n.onclick = () => {
    if (n.classList.contains('locked')) return toast('Finish every lesson in this unit to unlock the boss.');
    location.hash = `boss/${n.dataset.s}/${n.dataset.boss}`;
  });
}
function openLesson(sid, id) {
  // trading lessons use the Trading page's player (real charts, chart exercises); it reports to the same progress
  if (sid === 'trading') location.href = `/learn/trading?${whoQ}${Q.get('tv') ? '&tv=1' : ''}#learn/${encodeURIComponent(id)}`;
  else location.hash = `lesson/${sid}/${id}`;
}

// ---------------------------------------------------------------- a lesson
let timers = [];
const stopTimers = () => { timers.forEach(clearInterval); timers = []; if (window._chart) { try { window._chart.remove(); } catch {} window._chart = null; } };

function lessonPage(sid, lid) {
  const l = allLessons(sid).find(x => x.id === lid);
  if (!l) { location.hash = sid; return; }
  // the step-by-step player (steps.js): one idea per screen, then you do something with it
  if (window.Steps) {
    $('#view').innerHTML = `<div class="lesson"><div class="lhead"><a href="#${sid}">← ${META[sid].title}</a><h1>${esc(l.title)}</h1></div><div id="step" class="card step"></div></div>`;
    Steps.run($('#step'), l, {
      api, record: (kind, item, right) => record(kind, sid, l.id, item, right),
      sim: (host, def) => makeSim(host, def),
      video: async x => { const v = x.yt && x.yt.id ? x.yt : await api('video?q=' + encodeURIComponent(x.video)); return v && { id: v.id || v.video_id, title: v.title, channel: v.channel }; },
      done: async () => { if (!isDone(l.id)) await record('done', sid, l.id); },
      get next() {
        const ls = allLessons(sid), nx = ls[ls.findIndex(x => x.id === l.id) + 1], unit = SUBJ[sid].units.find(u => u.lessons.some(x => x.id === l.id));
        if (unit && unit.id !== 'mine' && unit.lessons.every(x => isDone(x.id)) && !(ME.bosses || {})[`${sid}:${unit.id}`]) return { title: '🐉 Fight the boss', go: () => { location.hash = `boss/${sid}/${unit.id}`; } };
        return nx ? { title: nx.title, go: () => openLesson(sid, nx.id) } : null;
      },
      back: { label: 'Back to the map', go: () => { location.hash = sid; } }
    });
    return;
  }
  const steps = ['learn', ...(l.sim ? ['sim'] : []), ...(l.practice && l.practice.length ? ['practice'] : []), ...(l.quiz && l.quiz.length ? ['quiz'] : []), ...(l.cards && l.cards.length ? ['cards'] : []), 'done'];
  const names = { learn: 'Learn', sim: 'Try it', practice: 'Practice', quiz: 'Quiz', cards: 'Cards', done: 'Done' };
  let at = 0;
  const show = () => {
    const st = steps[at];
    $('#view').innerHTML = `<div class="lesson"><div class="lhead"><a href="#${sid}">← ${META[sid].title}</a><h1>${esc(l.title)}</h1>
      <div class="steps">${steps.map((s, i) => `<span class="${i === at ? 'on' : i < at ? 'done' : ''}">${names[s]}</span>`).join('')}</div></div><div id="step" class="card step"></div></div>`;
    const next = () => { at = Math.min(steps.length - 1, at + 1); show(); };
    ({ learn: stepLearn, sim: stepSim, practice: stepPractice, quiz: stepQuiz, cards: stepCards, done: stepDone })[st]($('#step'), l, sid, next);
  };
  show();
}
function stepLearn(el, l, sid, next) {
  el.innerHTML = `${(l.explain || []).map(p => `<p class="ex">${esc(p)}</p>`).join('')}
    <div class="row">${l.video || l.yt ? '<button id="vid">▶ Watch a short video</button>' : ''}${l.read ? `<a class="btnlink" href="${esc(l.read)}" target="_blank" rel="noopener">Read more ↗</a>` : ''}<button class="primary" id="nx">Next</button></div><div id="vbox"></div>`;
  $('#nx').onclick = next;
  if ($('#vid')) $('#vid').onclick = async () => {
    $('#vid').disabled = true;
    try {
      const v = l.yt && l.yt.id ? l.yt : await api('video?q=' + encodeURIComponent(l.video));
      const id = v.id || v.video_id;
      $('#vbox').innerHTML = id ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1" allow="autoplay; encrypted-media" allowfullscreen></iframe></div>
        <a href="https://www.youtube.com/watch?v=${encodeURIComponent(id)}" target="_blank" rel="noopener">Open on YouTube ↗</a>` : '<p class="muted">No video found.</p>';
    } catch (e) { toast(e.message, true); }
  };
}
function stepSim(el, l, sid, next) {
  el.innerHTML = `<h3>🔧 ${esc(l.sim.task)}</h3><div id="sim"></div><div class="row"><button id="skip">Skip</button><button class="primary" id="chk">Check</button></div><p id="fb"></p>`;
  const sim = makeSim($('#sim'), l.sim);
  let tries = 0;
  $('#skip').onclick = next;
  $('#chk').onclick = async () => {
    const ok = sim.solved();
    tries++;
    $('#fb').className = ok ? 'up' : 'down';
    $('#fb').textContent = ok ? '✓ Spot on!' : sim.hint();
    if (!ok && window.Gamify) Gamify.sound.wrong();
    if (ok || tries === 1) await record('sim', sid, l.id, 0, ok);
    if (ok) { $('#chk').textContent = 'Next'; $('#chk').onclick = next; }
  };
}
function stepPractice(el, l, sid, next) {
  let i = 0;
  const one = () => {
    const p = l.practice[i];
    el.innerHTML = `<h3>✏️ Problem ${i + 1} of ${l.practice.length}</h3><p class="ex">${esc(p.q)}</p>
      <div class="row"><input id="ans" inputmode="decimal" placeholder="Your answer"> <span class="muted">${esc(p.unit || '')}</span><button class="primary" id="chk">Check</button></div><p id="fb"></p>`;
    $('#ans').focus();
    const check = async () => {
      const v = parseFloat(String($('#ans').value).replace(/[, $]/g, ''));
      if (isNaN(v)) return toast('Type a number.');
      const ok = Math.abs(v - p.answer) <= (p.tol || Math.abs(p.answer) * 0.02 || 0.01);
      $('#fb').className = ok ? 'up' : 'down';
      $('#fb').innerHTML = (ok ? '✓ Right. ' : `✗ The answer is ${p.answer} ${esc(p.unit || '')}. `) + esc(p.why || '');
      if (!ok && window.Gamify) Gamify.sound.wrong();
      await record('exercise', sid, l.id, i, ok);
      $('#chk').textContent = i + 1 < l.practice.length ? 'Next problem' : 'Next';
      $('#chk').onclick = () => { if (++i < l.practice.length) one(); else next(); };
    };
    $('#chk').onclick = check;
    $('#ans').onkeydown = e => { if (e.key === 'Enter' && $('#chk').textContent === 'Check') check(); };
  };
  one();
}
function stepQuiz(el, l, sid, next) {
  const queue = l.quiz.map((q, i) => ({ ...q, i }));
  let right = 0;
  const one = () => {
    if (!queue.length) return next();
    const q = queue[0];
    el.innerHTML = `<h3>❓ ${esc(q.q)}</h3><div class="opts">${q.options.map((o, k) => `<button data-k="${k}">${esc(o)}</button>`).join('')}</div><p id="fb"></p>`;
    $$('.opts button').forEach(b => b.onclick = async () => {
      const ok = +b.dataset.k === q.answer;
      $$('.opts button').forEach(x => { x.disabled = true; if (+x.dataset.k === q.answer) x.classList.add('good'); });
      if (!ok) { b.classList.add('bad'); window.Gamify && Gamify.sound.wrong(); }
      $('#fb').innerHTML = `${ok ? '✓ Right.' : '✗ Not quite.'} ${esc(q.why || '')}`;
      queue.shift(); if (!ok) queue.push(q); else right++;    // wrong ones come back at the end
      record('quiz', sid, l.id, q.i, ok);
      const nb = document.createElement('button'); nb.className = 'primary'; nb.textContent = queue.length ? 'Next question' : 'Next'; nb.onclick = one; el.appendChild(nb); nb.focus();
    });
  };
  one();
}
function stepCards(el, l, sid, next) {
  let i = 0;
  const one = () => {
    if (i >= l.cards.length) return next();
    const c = l.cards[i];
    el.innerHTML = `<h3>🃏 Card ${i + 1} of ${l.cards.length}</h3><div class="flip" id="fc"><div class="front">${esc(c.front)}</div><div class="back">${esc(c.back)}</div></div>
      <p class="muted small">Think of the answer, then turn the card.</p><div class="row" id="cb"><button class="primary" id="turn">Turn over</button></div>`;
    $('#turn').onclick = () => {
      $('#fc').classList.add('on');
      $('#cb').innerHTML = '<button class="bad" id="no">Not yet</button><button class="good" id="yes">I knew it</button>';
      $('#no').onclick = () => { record('card', sid, l.id, i, false); i++; one(); };
      $('#yes').onclick = () => { record('card', sid, l.id, i, true); i++; one(); };
    };
  };
  one();
}
async function stepDone(el, l, sid) {
  const first = !isDone(l.id);
  el.innerHTML = `<div class="donebox"><div class="big">🎉</div><h2>Lesson complete</h2><p class="muted">${first ? '+50 XP' : 'Done again: practice makes permanent.'}</p><div class="row" id="dn"></div></div>`;
  if (first) await record('done', sid, l.id);
  window.Gamify && Gamify.confetti({ particleCount: 90 });
  const ls = allLessons(sid), i = ls.findIndex(x => x.id === l.id), nx = ls[i + 1];
  const unit = SUBJ[sid].units.find(u => u.lessons.some(x => x.id === l.id));
  const unitDone = unit && unit.lessons.every(x => isDone(x.id));
  $('#dn').innerHTML = `<button onclick="location.hash='${sid}'">Back to the map</button>` +
    (unitDone && unit.id !== 'mine' && !(ME.bosses || {})[`${sid}:${unit.id}`] ? `<button class="primary" onclick="location.hash='boss/${sid}/${unit.id}'">🐉 Fight the boss</button>` :
      nx ? `<button class="primary" id="nl">Next: ${esc(nx.title)}</button>` : '');
  if ($('#nl')) $('#nl').onclick = () => openLesson(sid, nx.id);
}

// ---------------------------------------------------------------- simulations (sliders; check the target)
const SIMF = {
  ohm: v => v.V / v.R,
  series: v => v.par ? 1 / (1 / v.R1 + 1 / v.R2) : v.R1 + v.R2,
  power: v => v.V * v.I,
  fma: v => v.F / v.m,
  lever: (v, s) => v.E * v.de - s.fixed.L * v.dl,
  gears: (v, s) => s.fixed.rpm * v.a / v.b,
  projectile: v => v.v * v.v * Math.sin(2 * v.a * Math.PI / 180) / 9.8,
  gravity: (v, s) => v.m * s.inputs.find(i => i.id === 'p').choices[v.p][1],
  freefall: v => Math.sqrt(2 * 9.8 * v.h),
  ph: v => { const n = (v.base - v.acid) * 0.001; return n === 0 ? 7 : n < 0 ? Math.max(0, -Math.log10(-n + 1e-7)) : Math.min(14, 14 + Math.log10(n + 1e-7)); },
  density: (v, s) => s.fixed.mass / v.vol
};
const phColor = p => `hsl(${Math.round(p < 7 ? p / 7 * 120 : 120 + (p - 7) / 7 * 150)},75%,55%)`;
const SIMV = {
  ohm: (v, o) => `<svg viewBox="0 0 320 160"><rect x="20" y="60" width="40" height="60" rx="6" fill="#333a50"/><text x="40" y="95" text-anchor="middle" fill="#fff" font-size="14">${v.V}V</text>
    <path d="M60 90 H140 M200 90 H280 V140 H40 V120" stroke="#8b91a5" stroke-width="4" fill="none"/><rect x="140" y="78" width="60" height="24" fill="#f5b041"/><text x="170" y="95" text-anchor="middle" font-size="12">${v.R}Ω</text>
    <circle cx="280" cy="60" r="${22}" fill="#ffd84d" opacity="${Math.min(1, 0.12 + o * 1.4)}" filter="url(#g)"/><circle cx="280" cy="60" r="18" fill="none" stroke="#ccc" stroke-width="2"/><path d="M280 78 V90" stroke="#8b91a5" stroke-width="4"/>
    <defs><filter id="g"><feGaussianBlur stdDeviation="${2 + o * 8}"/></filter></defs></svg>`,
  series: v => v.par ? `<svg viewBox="0 0 320 140"><path d="M20 70 H80 M80 35 V105 M240 35 V105 M240 70 H300 M80 35 H130 M190 35 H240 M80 105 H130 M190 105 H240" stroke="#8b91a5" stroke-width="4" fill="none"/>
    <rect x="130" y="23" width="60" height="24" fill="#f5b041"/><text x="160" y="40" text-anchor="middle" font-size="12">${v.R1}Ω</text><rect x="130" y="93" width="60" height="24" fill="#5b8cff"/><text x="160" y="110" text-anchor="middle" font-size="12" fill="#fff">${v.R2}Ω</text></svg>`
    : `<svg viewBox="0 0 320 140"><path d="M20 70 H70 M130 70 H190 M250 70 H300" stroke="#8b91a5" stroke-width="4"/><rect x="70" y="58" width="60" height="24" fill="#f5b041"/><text x="100" y="75" text-anchor="middle" font-size="12">${v.R1}Ω</text>
    <rect x="190" y="58" width="60" height="24" fill="#5b8cff"/><text x="220" y="75" text-anchor="middle" font-size="12" fill="#fff">${v.R2}Ω</text></svg>`,
  power: (v, o) => `<svg viewBox="0 0 320 150"><rect x="110" y="30" width="100" height="100" rx="18" fill="#2a3045"/><rect x="120" y="${130 - Math.min(90, o / 3000 * 90)}" width="80" height="${Math.min(90, o / 3000 * 90)}" rx="10" fill="#ff7a45" opacity=".8"/>
    <text x="160" y="22" text-anchor="middle" fill="#ffd84d" font-size="16">${o > 1800 ? '♨ ♨ ♨' : o > 600 ? '♨' : ''}</text></svg>`,
  fma: (v, o) => `<svg viewBox="0 0 320 120"><rect x="40" y="50" width="${40 + v.m}" height="40" rx="6" fill="#5b8cff"/><circle cx="55" cy="95" r="8" fill="#aaa"/><circle cx="${65 + v.m}" cy="95" r="8" fill="#aaa"/>
    <path d="M${90 + v.m} 70 H${100 + v.m + Math.min(180, o * 25)}" stroke="#2ecc71" stroke-width="6" marker-end="url(#ar)"/><defs><marker id="ar" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6z" fill="#2ecc71"/></marker></defs></svg>`,
  lever: (v, o, s) => { const t = Math.max(-14, Math.min(14, -o / 20)); return `<svg viewBox="0 0 320 160"><polygon points="160,120 145,150 175,150" fill="#8b91a5"/>
    <g transform="rotate(${t} 160 120)"><rect x="10" y="114" width="300" height="10" rx="4" fill="#c9a36b"/>
    <rect x="${160 - v.dl * 100 - 22}" y="76" width="44" height="38" rx="10" fill="#6b6f80"/><text x="${160 - v.dl * 100}" y="100" text-anchor="middle" fill="#fff" font-size="11">${s.fixed.L}N</text>
    <text x="${Math.min(300, 160 + v.de * 50)}" y="100" text-anchor="middle" font-size="26">✋</text><text x="${Math.min(300, 160 + v.de * 50)}" y="70" text-anchor="middle" fill="#ffd84d" font-size="12">${v.E}N</text></g></svg>`; },
  gears: (v, o, s) => { const r1 = v.a * 1.3, r2 = v.b * 1.3; return `<svg viewBox="0 0 320 170"><g class="spin" style="animation-duration:${(60 / s.fixed.rpm).toFixed(2)}s;transform-origin:${100}px 85px"><circle cx="100" cy="85" r="${r1}" fill="#f5b041" stroke="#fff3" stroke-width="6" stroke-dasharray="4 4"/><path d="M100 85 V${85 - r1}" stroke="#333" stroke-width="3"/></g>
    <g class="spin rev" style="animation-duration:${(60 / Math.max(0.1, o)).toFixed(2)}s;transform-origin:${100 + r1 + r2}px 85px"><circle cx="${100 + r1 + r2}" cy="85" r="${r2}" fill="#5b8cff" stroke="#fff3" stroke-width="6" stroke-dasharray="4 4"/><path d="M${100 + r1 + r2} 85 V${85 - r2}" stroke="#fff" stroke-width="3"/></g></svg>`; },
  projectile: (v, o, s) => { const sc = 280 / 60, pts = []; const a = v.a * Math.PI / 180, T = 2 * v.v * Math.sin(a) / 9.8;
    for (let i = 0; i <= 40; i++) { const t = T * i / 40, x = v.v * Math.cos(a) * t, y = v.v * Math.sin(a) * t - 4.9 * t * t; pts.push(`${20 + x * sc},${150 - y * sc}`); }
    return `<svg viewBox="0 0 320 170"><path d="M10 150 H310" stroke="#3a4060" stroke-width="2"/><polyline points="${pts.join(' ')}" fill="none" stroke="#ffd84d" stroke-width="3" stroke-dasharray="5 4"/>
    <text x="${20 + s.target * sc}" y="148" text-anchor="middle" font-size="22">🎯</text><circle cx="${Math.min(310, 20 + o * sc)}" cy="148" r="5" fill="#ff5c5c"/>
    ${[10, 20, 30, 40, 50].map(m => `<text x="${20 + m * sc}" y="165" text-anchor="middle" fill="#8b91a5" font-size="10">${m}m</text>`).join('')}</svg>`; },
  gravity: (v, o, s) => { const p = s.inputs.find(i => i.id === 'p').choices[v.p]; const ico = { Earth: '🌍', Moon: '🌕', Mars: '🔴', Jupiter: '🟠', Venus: '🟡' }[p[0]];
    return `<svg viewBox="0 0 320 140"><text x="80" y="95" text-anchor="middle" font-size="64">${ico}</text><text x="80" y="128" text-anchor="middle" fill="#8b91a5" font-size="12">g = ${p[1]} N/kg</text>
    <rect x="180" y="${110 - Math.min(90, o / 40)}" width="70" height="${Math.min(90, o / 40)}" rx="8" fill="#5b8cff"/><text x="215" y="128" text-anchor="middle" fill="#8b91a5" font-size="12">weight</text></svg>`; },
  freefall: (v, o) => `<svg viewBox="0 0 320 170"><path d="M60 160 H260" stroke="#3a4060" stroke-width="2"/><path d="M160 ${160 - v.h * 5} V160" stroke="#ffffff22" stroke-dasharray="3 4"/>
    <circle cx="160" cy="${152 - v.h * 5}" r="9" fill="#ff7a45"/><text x="190" y="${158 - v.h * 2.5}" fill="#8b91a5" font-size="12">${v.h} m</text></svg>`,
  ph: (v, o) => `<svg viewBox="0 0 320 170"><path d="M110 30 V150 Q110 160 120 160 H200 Q210 160 210 150 V30" stroke="#ccc" stroke-width="3" fill="none"/>
    <rect x="113" y="70" width="94" height="88" rx="6" fill="${phColor(o)}" opacity=".85"/><text x="250" y="100" fill="${phColor(o)}" font-size="28" font-weight="700">${o.toFixed(1)}</text>
    <text x="250" y="122" fill="#8b91a5" font-size="11">${o < 6.8 ? 'acidic' : o > 7.2 ? 'alkaline' : 'neutral'}</text></svg>`,
  density: (v, o) => { const side = Math.cbrt(v.vol) * 4.5, sink = o > 1; const sub = Math.min(1, o);
    return `<svg viewBox="0 0 320 170"><rect x="40" y="60" width="240" height="100" fill="#2f6bff55"/><path d="M40 60 H280" stroke="#5b8cff" stroke-width="2"/>
    <rect x="${160 - side / 2}" y="${sink ? 160 - side : 60 - side * (1 - sub)}" width="${side}" height="${side}" rx="4" fill="#c9a36b"/><text x="160" y="30" text-anchor="middle" fill="${sink ? '#ff5c5c' : '#2ecc71'}" font-size="16">${sink ? 'Sinks' : 'Floats'}</text></svg>`; }
};
function makeSim(host, s) {
  if (s.kind === 'dna') return makeDna(host);
  const v = {};
  for (const i of s.inputs) v[i.id] = i.value;
  const out = () => SIMF[s.kind](v, s);
  const draw = () => {
    const o = out();
    host.querySelector('.simv').innerHTML = (SIMV[s.kind] || (() => ''))(v, o, s);
    host.querySelector('.simout').innerHTML = `${esc(s.out.label)}: <b>${isFinite(o) ? o.toFixed(s.out.digits ?? 2) : '–'}</b> ${esc(s.out.unit || '')}`;
  };
  host.innerHTML = `<div class="sim"><div class="simv"></div><div class="simctl">${s.inputs.map(i =>
    i.toggle ? `<label>${esc(i.label)}<div class="seg">${i.toggle.map((t, k) => `<button data-t="${i.id}" data-k="${k}" class="${k === i.value ? 'primary' : ''}">${esc(t)}</button>`).join('')}</div></label>`
    : i.choices ? `<label>${esc(i.label)}<div class="seg">${i.choices.map((c, k) => `<button data-t="${i.id}" data-k="${k}" class="${k === i.value ? 'primary' : ''}">${esc(c[0])}</button>`).join('')}</div></label>`
    : `<label>${esc(i.label)} <b data-v="${i.id}">${i.value}</b> ${esc(i.unit || '')}<input type="range" min="${i.min}" max="${i.max}" step="${i.step}" value="${i.value}" data-r="${i.id}"></label>`).join('')}
    <div class="simout"></div></div></div>`;
  host.querySelectorAll('[data-r]').forEach(r => r.oninput = () => { v[r.dataset.r] = +r.value; host.querySelector(`[data-v="${r.dataset.r}"]`).textContent = r.value; draw(); });
  host.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { v[b.dataset.t] = +b.dataset.k; host.querySelectorAll(`[data-t="${b.dataset.t}"]`).forEach(x => x.classList.toggle('primary', x === b)); draw(); });
  draw();
  return {
    solved: () => { const o = out(); if (s.goal === 'balance') return Math.abs(o) <= s.tol && v.E <= s.max_effort; return Math.abs(o - s.target) <= s.tol; },
    hint: () => { const o = out();
      if (s.goal === 'balance') return Math.abs(o) > s.tol ? (o > 0 ? 'Your side turns more: push less or move closer to the pivot.' : 'The rock wins: push harder or move further from the pivot.') : `Balanced, but you're pushing ${v.E} N. Get it to ${s.max_effort} N or less by moving further out.`;
      return `${o < s.target ? 'Too low' : 'Too high'}: you have ${o.toFixed(s.out.digits ?? 2)}, the target is ${s.target} ${s.out.unit || ''}.`; }
  };
}
function makeDna(host) {
  const PAIR = { A: 'T', T: 'A', C: 'G', G: 'C' };
  const top = Array.from({ length: 8 }, () => 'ATCG'[Math.floor(Math.random() * 4)]);
  const mine = top.map(() => '');
  const draw = () => {
    host.innerHTML = `<div class="dna"><div class="strand">${top.map(b => `<span class="b ${b}">${b}</span>`).join('')}</div>
      <div class="strand">${mine.map((b, i) => `<span class="b ${b || 'empty'}" data-i="${i}">${b || '?'}</span>`).join('')}</div>
      <p class="muted small">Tap each ? to cycle A → T → C → G until it pairs with the letter above.</p></div>`;
    host.querySelectorAll('[data-i]').forEach(e => e.onclick = () => { const i = +e.dataset.i; mine[i] = 'ATCG'['ATCG'.indexOf(mine[i]) + 1] || 'A'; draw(); });
  };
  draw();
  return { solved: () => top.every((b, i) => PAIR[b] === mine[i]), hint: () => `${top.filter((b, i) => PAIR[b] !== mine[i]).length} pairs aren't right yet. A pairs with T, C with G.` };
}

// ---------------------------------------------------------------- boss test: 6 questions from the unit, 3 hearts
function bossPage(sid, uid) {
  const unit = SUBJ[sid] && SUBJ[sid].units.find(u => u.id === uid);
  if (!unit) { location.hash = sid; return; }
  const pool = unit.lessons.flatMap(l => (l.quiz || []).map(q => ({ ...q, lesson: l.title })));
  const qs = pool.sort(() => Math.random() - 0.5).slice(0, Math.min(6, pool.length));
  let hearts = 3, i = 0;
  const draw = () => {
    if (hearts <= 0 || i >= qs.length) {
      const won = hearts > 0;
      record('boss', sid, `${sid}:${uid}`, null, won);
      $('#view').innerHTML = `<div class="lesson"><div class="card step donebox"><div class="big">${won ? '👑' : '💔'}</div><h2>${won ? 'Boss beaten!' : 'The boss won this time'}</h2>
        <p class="muted">${won ? `You cleared the ${esc(unit.title)} test with ${hearts} heart${hearts === 1 ? '' : 's'} left.` : 'Review the lessons in this unit and try again: no XP lost.'}</p>
        <div class="row"><button onclick="location.hash='${sid}'">Back to the map</button>${won ? '' : `<button class="primary" onclick="location.hash='';location.hash='boss/${sid}/${uid}'">Try again</button>`}</div></div></div>`;
      return;
    }
    const q = qs[i];
    $('#view').innerHTML = `<div class="lesson"><div class="lhead"><a href="#${sid}">← ${META[sid].title}</a><h1>🐉 Boss: ${esc(unit.title)}</h1>
      <div class="hearts">${'❤️'.repeat(hearts)}${'🖤'.repeat(3 - hearts)} <span class="muted">Question ${i + 1} of ${qs.length}</span></div></div>
      <div class="card step boss"><p class="muted small">From “${esc(q.lesson)}”</p><h3>${esc(q.q)}</h3><div class="opts">${q.options.map((o, k) => `<button data-k="${k}">${esc(o)}</button>`).join('')}</div><p id="fb"></p></div></div>`;
    $$('.opts button').forEach(b => b.onclick = () => {
      const ok = +b.dataset.k === q.answer;
      $$('.opts button').forEach(x => { x.disabled = true; if (+x.dataset.k === q.answer) x.classList.add('good'); });
      if (!ok) { b.classList.add('bad'); hearts--; window.Gamify && Gamify.sound.wrong(); } else window.Gamify && Gamify.sound.right();
      $('#fb').innerHTML = `${ok ? '✓' : '✗'} ${esc(q.why || '')}`;
      i++;
      const nb = document.createElement('button'); nb.className = 'primary'; nb.textContent = 'Next'; nb.onclick = draw; $('.step').appendChild(nb); nb.focus();
    });
  };
  draw();
}

// ---------------------------------------------------------------- Daily Chart Challenge
async function challengePage() {
  $('#view').innerHTML = '<div class="lesson"><div class="card step"><p class="muted">Loading today\'s charts…</p></div></div>';
  let ch;
  const here = () => location.hash === '#challenge';
  try { ch = await api('challenge'); await loadChartLib(); } catch (e) { if (here()) $('#view').innerHTML = `<div class="lesson"><div class="lhead"><a href="#home">← Home</a></div><div class="card step"><p class="down">${esc(e.message)}</p></div></div>`; return; }
  if (!here()) return;   // left the page while the charts loaded
  let i = 0, score = 0, right = 0;
  const ASK = { trend: 'Which way is this market trending?', support: 'Click the chart on the nearest support level below the price.', resistance: 'Click the chart on the nearest resistance level above the price.', stop: 'You buy at the last close. Click where your stop-loss should go.' };
  const one = () => {
    stopTimers();
    if (i >= ch.items.length) return finish();
    const ex = ch.items[i];
    let left = 30, pick = null, done = false;
    $('#view').innerHTML = `<div class="lesson"><div class="lhead"><a href="#home">← Home</a><h1>📊 Daily Chart Challenge</h1>
      <div class="chbar"><span>Chart ${i + 1} of ${ch.items.length}</span><span>Score <b>${score}</b></span><span class="timer" id="tm">30</span></div></div>
      <div class="card step"><h3>${ASK[ex.kind]}</h3><p class="muted small">${esc(ex.name)} · ${ex.interval}</p><div id="cc" class="chart"></div>
      <div class="row" id="ca">${ex.kind === 'trend' ? ['up', 'down', 'sideways'].map(a => `<button data-a="${a}">${a === 'up' ? '↗ Up' : a === 'down' ? '↘ Down' : '→ Sideways'}</button>`).join('') : '<span class="muted" id="pk">Click the chart to pick a price</span><button class="primary" id="lock" disabled>Lock in</button>'}</div><p id="fb"></p></div></div>`;
    const chart = window._chart = LightweightCharts.createChart($('#cc'), { autoSize: true, layout: { background: { type: 'solid', color: '#0b0d12' }, textColor: '#8b91a5', attributionLogo: false },
      grid: { vertLines: { color: '#161a24' }, horzLines: { color: '#161a24' } }, timeScale: { timeVisible: true, borderColor: '#262b3b' }, rightPriceScale: { borderColor: '#262b3b' } });
    const cs = chart.addSeries(LightweightCharts.CandlestickSeries, { upColor: '#2ecc71', downColor: '#ff5c5c', borderVisible: false, wickUpColor: '#2ecc71', wickDownColor: '#ff5c5c' });
    cs.setData(ex.candles); chart.timeScale().fitContent();
    let line = null;
    const answer = async a => {
      if (done) return; done = true; stopTimersOnly();
      let r = { right: false, why: "Time's up." };
      if (a != null) { try { r = await api('challenge/answer', { i, answer: a }); } catch (e) { toast(e.message, true); } }
      if (r.right) { right++; const pts = 100 + left * 5; score += pts; window.Gamify && (Gamify.sound.right(), Gamify.pop(`+${pts}`)); } else window.Gamify && Gamify.sound.wrong();
      (r.levels || []).forEach(l => cs.createPriceLine({ price: l.value, color: '#ffd84d', lineWidth: 1, lineStyle: 2, title: '' }));
      $('#fb').className = r.right ? 'up' : 'down'; $('#fb').textContent = (r.right ? '✓ ' : '✗ ') + (r.why || '');
      $$('#ca button').forEach(b => b.disabled = true);
      const nb = document.createElement('button'); nb.className = 'primary'; nb.textContent = i + 1 < ch.items.length ? 'Next chart' : 'See my score'; nb.onclick = () => { i++; one(); }; $('#ca').appendChild(nb);
    };
    $$('#ca [data-a]').forEach(b => b.onclick = () => answer(b.dataset.a));
    if (ex.kind !== 'trend') {
      chart.subscribeClick(p => { if (done || !p.point) return; const price = cs.coordinateToPrice(p.point.y); if (price == null) return; pick = price;
        if (line) cs.removePriceLine(line); line = cs.createPriceLine({ price, color: '#5b8cff', lineWidth: 2, title: 'you' }); $('#pk').textContent = 'Picked ' + price.toFixed(price > 50 ? 2 : 5); $('#lock').disabled = false; });
      $('#lock').onclick = () => answer(pick);
    }
    timers.push(setInterval(() => { left--; const t = $('#tm'); if (t) { t.textContent = left; t.classList.toggle('low', left <= 5); } if (left <= 0) answer(ex.kind === 'trend' || pick == null ? null : pick); }, 1000));
  };
  const finish = async () => {
    const r = await api('challenge/done', { score, right }).catch(e => (toast(e.message, true), null));
    if (r) mergeMe(r);
    const lb = (await api('learn/me').catch(() => ({ leaderboard: [] }))).leaderboard || [];
    $('#view').innerHTML = `<div class="lesson"><div class="card step donebox"><div class="big">${right === 5 ? '🏆' : right >= 3 ? '📊' : '📉'}</div><h2>${score} points</h2>
      <p class="muted">${right} of 5 right · personal best ${r ? r.challenge.best : '?'}</p>
      <h3>Today's family scores</h3>${lb.filter(x => x.challenge).sort((a, b) => b.challenge - a.challenge).map(x => `<div class="lb"><b>${esc(x.who)}</b><span>${x.challenge}</span></div>`).join('') || '<p class="muted">Nobody else has played yet today.</p>'}
      <div class="row"><button onclick="location.hash='home'">${IN_ORBIT ? 'Back to the map' : 'Home'}</button></div></div></div>`;
    if (right >= 4 && window.Gamify) Gamify.confetti();
  };
  one();
}
const stopTimersOnly = () => { timers.forEach(clearInterval); timers = []; };
function loadChartLib() {
  if (window.LightweightCharts) return Promise.resolve();
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/learn/vendor/lightweight-charts.standalone.production.js'; s.onload = ok; s.onerror = () => { s.remove(); no(new Error("The charts couldn't load. Try again.")); }; document.head.appendChild(s); });
}

// ---------------------------------------------------------------- review and badges
function reviewPage() {
  const due = Object.entries(ME.cards || {}).filter(([, c]) => (c.due || 0) <= Date.now() / 1000).map(([k, c]) => {
    const [lid, i] = k.split('|'); const f = findLesson(lid); const card = f && f.l.cards && f.l.cards[+i];
    return card ? { lid, i: +i, sid: c.subject || f.sid, card } : null;
  }).filter(Boolean);
  let n = 0;
  const one = () => {
    if (n >= due.length) { $('#view').innerHTML = `<div class="lesson"><div class="card step donebox"><div class="big">🧠</div><h2>All caught up</h2><div class="row"><button onclick="location.hash='home'">${IN_ORBIT ? 'Back to the map' : 'Home'}</button></div></div></div>`; return; }
    const d = due[n];
    $('#view').innerHTML = `<div class="lesson"><div class="lhead"><a href="#home">← Home</a><h1>🃏 Review</h1><p class="muted">${n + 1} of ${due.length}</p></div>
      <div class="card step"><div class="flip" id="fc"><div class="front">${esc(d.card.front)}</div><div class="back">${esc(d.card.back)}</div></div><div class="row" id="cb"><button class="primary" id="turn">Turn over</button></div></div></div>`;
    $('#turn').onclick = () => { $('#fc').classList.add('on'); $('#cb').innerHTML = '<button class="bad" id="no">Not yet</button><button class="good" id="yes">I knew it</button>';
      $('#no').onclick = () => { record('card', d.sid, d.lid, d.i, false); n++; one(); }; $('#yes').onclick = () => { record('card', d.sid, d.lid, d.i, true); n++; one(); }; };
  };
  one();
}
function badgesPage() {
  $('#view').innerHTML = `<div class="lesson"><div class="lhead"><a href="#home">← Home</a><h1>🏅 Badges</h1><p class="muted">${Object.keys(ME.badges).length} of ${ME.badge_list.length} unlocked</p></div>
    ${IN_ORBIT && (ME.leaderboard || []).length > 1 ? `<h3>Family scores this week</h3><div class="fam">${ME.leaderboard.map((r, i) => `<div class="lb ${r.who === ME.who ? 'me' : ''}"><span class="pos">${i + 1}</span><b>${esc(r.who)}</b><span>${r.week} XP</span><span class="muted small">Level ${r.level}</span></div>`).join('')}</div>` : ''}
    <div class="shelf all">${ME.badge_list.map(b => `<div class="badge ${b.got ? 'got' : ''}"><i>${b.icon}</i><b>${esc(b.title)}</b><small>${esc(b.desc)}</small>${b.got ? `<em>${new Date(b.got * 1000).toLocaleDateString()}</em>` : ''}</div>`).join('')}</div></div>`;
}

// ---------------------------------------------------------------- start
(async () => {
  try { await Promise.all([loadMe(), loadSubjects()]); }
  catch (e) { $('#view').innerHTML = `<div class="lesson"><div class="card step"><p class="down">${esc(e.message)}</p></div></div>`; return; }
  route();
})();
