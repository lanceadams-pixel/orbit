'use strict';
// Learn, as a solar system (loaded after next.js): each course is an orbit, each lesson a planet on it, the test its last planet.
// You start on the outermost orbit and work your way in to the sun. Lessons themselves open full screen (public/learn).
(() => {
  const { S, f, ic, get, changed, focusOn, page, open, was } = nxTools;
  const SUB = { trading: ['Trading', '#f0a35e'], engineering: ['Engineering', '#5cc0b4'], science: ['Science', '#ab8cf5'] };
  const L = { me: null, subj: {}, at: SUB[localStorage.orbitLearnSub] ? localStorage.orbitLearnSub : 'trading', u: 0, i: 0, picked: false, ready: false };
  const CX = 86, CY = 800;
  const who = () => { const p = typeof currentPerson === 'function' ? currentPerson() : null; return p ? 'who=' + encodeURIComponent(p.voice || p.name) : ''; };

  async function read() {
    const w = who(), [me, ...s] = await Promise.all([get('/api/lx/learn/me' + (w ? '?' + w : '')), ...Object.keys(SUB).map(id => get(`/api/lx/subject?id=${id}${w ? '&' + w : ''}`))]);
    if (me && me.level) L.me = me;
    Object.keys(SUB).forEach((id, i) => { if (s[i] && s[i].units) L.subj[id] = s[i]; });
    L.ready = true; if (!L.picked) toNext(); changed();
  }
  const done = l => l.boss ? !!(L.me && L.me.bosses && L.me.bosses[`${L.at}:${l.unit}`]) : !!(L.me && L.me.done && L.me.done[l.id]);
  // The orbits of a subject: its courses, each with its lessons and (not for your own lessons) the test
  const orbits = (sid = L.at) => ((L.subj[sid] || {}).units || []).filter(u => u.lessons.length)
    .map(u => ({ ...u, all: [...u.lessons, ...(u.id === 'mine' ? [] : [{ boss: true, unit: u.id, title: `${u.title} test` }])] }));
  const locked = (u, i) => { const l = u.all[i]; return !done(l) && (l.boss ? !u.lessons.every(done) : i > 0 && !done(u.all[i - 1])); };
  function toNext() {
    const O = orbits(); L.u = L.i = 0;
    for (let u = 0; u < O.length; u++) { const i = O[u].all.findIndex(l => !done(l)); if (i >= 0) { L.u = u; L.i = i; return; } }
  }
  const isNext = (O, u, i) => { const n = O.findIndex(o => o.all.some(l => !done(l))); return u === n && i === O[u].all.findIndex(l => !done(l)); };

  function panel(O) {
    const u = O[L.u], l = u.all[L.i], d = done(l), no = locked(u, L.i), me = L.me || {}, days = (me.streak || {}).days || 0;
    const what = no ? (l.boss ? `Finish every ${u.title} lesson to open this test.` : `Finish "${u.all[L.i - 1].title}" first.`)
      : d ? 'Finished. Play it again any time; it still counts for your streak.'
      : l.boss ? 'Six questions, and you can get two wrong.'
      : { trading: 'Real charts, your own calls and practice money only.', engineering: 'Move the parts yourself and see what happens.', science: 'Try it yourself first, then see why it works.' }[L.at];
    return `<span class="n-sub">${esc(u.title)}${l.boss ? '' : `, lesson ${L.i + 1} of ${u.lessons.length}`}</span><h1>${esc(l.title)}</h1><p>${esc(what)}</p>
      <div class="nums"><div><b>${l.boss ? '3 min' : `${l.minutes || 8} min`}</b>to finish</div><div><b>50 XP</b>${d ? 'earned' : 'to earn'}</div><div><b>${days} day${days === 1 ? '' : 's'}</b>streak</div></div>
      ${no ? f('start', 'n-go main', 'Go to your next lesson', 'lnext') : f('start', 'n-go main', ic('play') + (d ? 'Play again' : 'Start'), 'lstart')}`;
  }
  const learn = () => {
    if (!L.ready) return `<div class="n-at" style="left:64px;top:34px"><h1>Learn</h1></div><p class="n-at n-sub" style="left:64px;top:120px;font-size:19px">Getting your lessons…</p>`;
    const O = orbits(), c = SUB[L.at][1], me = L.me || {};
    const top = `<div class="n-at" style="left:64px;top:34px"><h1>Learn</h1></div>
      <div class="n-at n-subj" style="--s:${c}">${Object.keys(SUB).map(k => f('s:' + k, k === L.at ? 'on' : '', SUB[k][0], 'lsub:' + k)).join('')}</div>`;
    if (!O.length) return top + '<p class="n-at n-sub" style="left:64px;top:130px;font-size:19px">These lessons could not be loaded. Close Learn and open it again.</p>';
    if (!O[L.u] || !O[L.u].all[L.i]) toNext();
    let rings = '', pl = '';
    O.forEach((u, t) => {
      const r = O.length > 1 ? 688 - t * (420 / (O.length - 1)) : 560, n = u.all.length, a1 = Math.asin(Math.min(.9, 178 / r)) * 180 / Math.PI, on = t === L.u;
      rings += `<circle class="ring ${on ? 'on' : ''}" cx="${CX}" cy="${CY}" r="${r}"/><text class="${on ? 'on' : ''}" x="64" y="${CY - r + 28}">${esc(u.title)}</text>`;
      u.all.forEach((l, i) => {
        // The course name sits at the start of its orbit, so the first planet stands clear of it
        const a0 = 90 - (64 + u.title.length * 9.5) / r * 57.3 * .92, a = -(a0 + (a1 - a0) * (n > 1 ? i / (n - 1) : .5)) * Math.PI / 180, d = done(l), nx = isNext(O, t, i), no = locked(u, i);
        const size = Math.min(nx ? 46 : 36, (a0 - a1) / 57.3 * r / Math.max(1, n - 1) - 6);
        pl += f(`l:${t}:${i}`, `n-pl ${d ? 'done' : nx ? 'next' : no ? 'no' : ''} ${on && i === L.i ? 'keep' : ''}`, d ? ic('check') : nx ? ic('play') : l.boss ? ic('target') : '', 'lstart',
          `style="left:${(CX + r * Math.cos(a)).toFixed(1)}px;top:${(CY + r * Math.sin(a)).toFixed(1)}px;width:${size.toFixed(0)}px;height:${size.toFixed(0)}px" title="${esc(l.title)}" aria-label="${esc(l.title)}"`);
      });
    });
    const lv = me.level ? `<b>Level ${me.level}</b><u><i style="width:${Math.round((me.xp - me.level_from) / Math.max(1, me.level_to - me.level_from) * 100)}%"></i></u><span>${me.today || 0} of ${me.goal} XP today</span>` : '';
    return `<svg class="n-at n-sky" viewBox="0 0 870 768" style="--s:${c}"><defs><radialGradient id="n-sun"><stop offset="0" stop-color="#fff4ea"/><stop offset=".45" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>
        <g fill="#fff4ea">${Array.from({ length: 60 }, (_, i) => `<circle cx="${(i * 311) % 870}" cy="${(i * 197) % 700}" r="${1 + i % 3 * .5}" opacity="${.15 + i % 4 * .1}"/>`).join('')}</g>${rings}<circle cx="${CX}" cy="${CY}" r="210" fill="url(#n-sun)" opacity=".9"/></svg>
      <div style="--s:${c}">${pl}</div>${top}<div class="n-at n-lv">${lv}</div><div class="n-at n-lpan">${panel(O)}</div>
      <div class="n-at n-lmore">${L.at === 'trading' ? f('chal', 'n-go', 'Daily chart challenge', 'lpage:challenge') : ''}${me.due ? f('rev', 'n-go', `Review ${me.due} card${me.due === 1 ? '' : 's'}`, 'lpage:review') : ''}${f('badges', 'n-go', 'Badges', 'lpage:badges')}</div>`;
  };
  async function openLessons(o) {   // the lesson itself, full screen; Orbit checks first that nothing is running
    const r = await nxTools.post('/api/learn/open', { ui: true, ...o });
    if (r && r.ok && r.url) openPage(r.url); else { sfx.error(); toast((r && r.error) || "The lesson couldn't open.", true); }
  }
  function start() {
    const u = orbits()[L.u], l = u && u.all[L.i]; if (!l) return;
    if (locked(u, L.i)) { sfx.error(); return toast(l.boss ? `Finish every ${u.title} lesson first` : `Finish "${u.all[L.i - 1].title}" first`); }
    if (l.boss) return openLessons({ hash: `boss/${L.at}/${u.id}` });
    openLessons(L.at === 'trading' ? { page: 'trading', hash: 'learn/' + l.id } : { hash: `lesson/${L.at}/${l.id}` });
  }
  const setSub = k => { if (!SUB[k]) return; L.at = localStorage.orbitLearnSub = k; toNext(); S.focus.learn = 's:' + k; sfx.tab(); changed(); };
  Object.assign(learn, {
    cls: 'plain lrn',
    hints: k => nxTools.keyBtn(k.ok, 'Start', 'ok'),
    look(e, d) {   // choosing a planet only changes the panel and the marked orbit
      if (!d.startsWith('l:')) return;
      const [, u, i] = d.split(':').map(Number); L.picked = true; if (u === L.u && i === L.i) return;
      L.u = u; L.i = i; was.page = '';
      page.querySelectorAll('.n-pl').forEach(x => x.classList.toggle('keep', x === e));
      page.querySelectorAll('.n-sky .ring').forEach((x, n) => x.classList.toggle('on', n === u)); page.querySelectorAll('.n-sky text').forEach((x, n) => x.classList.toggle('on', n === u));
      page.querySelector('.n-lpan').innerHTML = panel(orbits());
    },
    move(a, cur) {   // left and right follow the orbit, up and down change orbit
      const d = cur.dataset.f, O = orbits(); if (!O.length) return '';
      if (d === 'start' && a === 'left') return `l:${L.u}:${L.i}`;
      if (!d.startsWith('l:')) return '';
      const [, u, i] = d.split(':').map(Number), n = O[u].all.length;
      if (a === 'left') return i ? `l:${u}:${i - 1}` : 'l:' + u + ':0';
      if (a === 'right') return i < n - 1 ? `l:${u}:${i + 1}` : 'start';
      const t = u + (a === 'up' ? -1 : 1); if (t < 0) return 's:' + L.at; if (t >= O.length) return 'n:learn';
      return `l:${t}:${Math.round(i / Math.max(1, n - 1) * (O[t].all.length - 1))}`;
    },
    tab(d) { const k = Object.keys(SUB); setSub(k[(k.indexOf(L.at) + d + k.length) % k.length]); return true; },
    run(a, r) {
      if (a === 'lsub') { setSub(r[0]); return true; }
      if (a === 'lstart') { start(); return true; }
      if (a === 'lnext') { toNext(); S.focus.learn = 'start'; changed(); return true; }
      if (a === 'lpage') { openLessons({ hash: r[0] }); return true; }
    }
  });
  nxView('learn', learn);

  // Search and the voice / phone shortcuts land on the map with the lesson chosen
  window.nxLessons = () => Object.keys(SUB).flatMap(sid => orbits(sid).flatMap((u, t) => u.lessons.map((l, i) => ({ title: l.title, track: 'Lesson', key: `${sid}:${t}:${i}` }))));
  window.nxLesson = ([sid, u, i]) => { L.at = localStorage.orbitLearnSub = sid; L.u = +u; L.i = +i; L.picked = true; if (S.v !== 'learn') open('learn'); S.focus.learn = 'start'; changed(); };
  window.openLearn = k => { if (SUB[k]) { L.at = k; toNext(); } if (S.v !== 'learn') open('learn'); else changed(); };
  // A link to Learn's old start page or a subject page means the map
  window.nxLearnUrl = u => { if (u.pathname.replace(/\/$/, '') !== '/learn') return false; const h = u.hash.slice(1); if (h && h !== 'home' && !SUB[h]) return false; openLearn(h); return true; };
  window.nxLearnMe = () => L.me;
  window.nxLearnGoal = async v => { const w = who(); await nxTools.post('/api/lx/progress' + (w ? '?' + w : ''), { kind: 'goal', subject: 'trading', lesson: '', item: null, right: null, extra: v }); if (L.me) L.me.goal = v; changed(); };
  addEventListener('orbit-page', () => { L.picked = false; if (S.v === 'learn') S.focus.learn = 'start'; read(); });   // back from a lesson: on to the next one
  if (window.hub && window.hub.onPerson) window.hub.onPerson(() => { L.picked = false; setTimeout(read, 600); });
  setTimeout(read, 1200);
})();
