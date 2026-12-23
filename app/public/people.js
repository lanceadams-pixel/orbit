// People (profiles): "Who's using Orbit?", the add / edit-a-person screens (also part of first-time setup),
// each person's Home order, and the Entertainment and Learn modes.
// The server side (whose sign-ins each app uses) is lib/people.js.
(function () {
  const P = { on: false, page: '', idx: 0, d: null, msg: '', busy: false, onDone: null, view: null };
  let people = { people: [], active: null, services: [], likes: [], avatars: [], colors: [], usage: {}, accounts: {} };
  const el = document.createElement('div'); el.id = 'people'; el.hidden = true; document.body.appendChild(el);
  const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json()).catch(() => ({ ok: false, error: 'Orbit is not responding.' }));
  const me = () => people.people.find(p => p.id === people.active) || null;
  const owner = () => people.people.find(p => p.owner) || null;
  window.currentPerson = me;

  async function loadPeople() {
    const r = await J('/api/people'); if (r) people = r;
    paintChip();
    return people;
  }

  // ---------- the avatar in the top bar ----------
  const chip = document.createElement('span'); chip.id = 'who-chip'; chip.hidden = true;
  const status = document.querySelector('header .status'); if (status) status.prepend(chip);
  chip.addEventListener('click', () => openWho());
  function paintChip() {
    const p = me();
    chip.hidden = !p;
    if (p) { chip.innerHTML = `<i style="--c:${esc(p.color)}">${esc(p.avatar)}</i><span>${esc(p.name)}</span>`; }
  }

  // ---------- "Who's using Orbit?" ----------
  async function openWho() {
    await loadPeople();
    if (typeof mode !== 'undefined' && mode === 'menu') closeMenu();
    Object.assign(P, { on: true, page: 'pick', idx: Math.max(0, people.people.findIndex(p => p.id === people.active)), msg: '', d: null, onDone: null, confirm: false });
    el.hidden = false; sfx.open(); draw();
  }
  window.openWho = openWho;

  // ---------- adding / editing a person ----------
  // pages: name -> who (owner / family / someone else) -> likes -> accounts (family only) -> signin -> done
  function openPerson(p, onDone) {
    const first = !people.people.length;
    P.d = p ? JSON.parse(JSON.stringify(p)) : { name: '', avatar: people.avatars[people.people.length % people.avatars.length] || '🦊', color: people.colors[people.people.length % people.colors.length] || '#4a7dff',
      owner: first, family: first, likes: [], accounts: {}, voice: '' };
    P.d.editing = !!p; P.d.signed = {};
    Object.assign(P, { on: true, page: 'name', idx: 0, msg: '', busy: false, onDone: onDone || null });
    el.hidden = false; sfx.open(); draw();
    setTimeout(() => { const i = el.querySelector('#pp-name'); if (i && !P.d.name) i.focus(); }, 60);
  }
  window.openPerson = openPerson;
  function close() {
    P.on = false; el.hidden = true; sfx.close();
    const cb = P.onDone; P.onDone = null;
    loadPeople().then(() => { if (window.settingsRedraw) settingsRedraw(); if (cb) cb(); else if (typeof isHome === 'function' && isHome()) renderHome(); });
  }

  const ownerName = () => (owner() && (!P.d || owner().id !== P.d.id) ? owner().name : 'the owner');
  const isOwnerDraft = () => P.d.owner || !people.people.some(p => p.owner && p.id !== P.d.id);
  const account = s => P.d.owner ? 'owner' : !P.d.family ? 'own' : (P.d.accounts[s] || 'owner');
  // Which apps this person signs into here: the owner signs into all of them; family only the ones they keep separate
  const toSignIn = () => people.services.filter(s => P.d.owner || isOwnerDraft() || account(s.id) === 'own');

  function pages() {
    const out = ['name'];
    if (!isOwnerDraft()) out.push('who');
    out.push('likes');
    if (!isOwnerDraft() && P.d.family) out.push('accounts');
    out.push('signin', 'done');
    return out;
  }
  async function go(step) {
    const ps = pages(), i = ps.indexOf(P.page);
    const next = step === 'next' ? ps[Math.min(ps.length - 1, i + 1)] : step === 'back' ? ps[Math.max(0, i - 1)] : step;
    // the profile is saved before the sign-in page, so the sign-in windows open in this person's folder
    if (next === 'signin' && ps.indexOf(P.page) < ps.indexOf('signin')) { if (!(await save())) return; }
    P.page = next; P.idx = 0; P.msg = ''; sfx.tab(); draw();
  }
  async function save() {
    if (!P.d.name.trim()) { P.msg = 'Type a name first.'; P.page = 'name'; draw(); return false; }
    P.busy = true;
    const r = await post('/api/people/save', { id: P.d.id, name: P.d.name, avatar: P.d.avatar, color: P.d.color, owner: isOwnerDraft(), family: P.d.family, likes: P.d.likes, accounts: P.d.accounts, voice: P.d.voice || P.d.name });
    P.busy = false;
    if (!r.ok) { sfx.error(); P.msg = r.error || 'Could not save it.'; draw(); return false; }
    P.d.id = r.person.id; P.d.owner = r.person.owner; P.d.family = r.person.family;
    await loadPeople();
    return true;
  }

  // ---------- drawing ----------
  // Everything you can move to has class "pf" (in order); the highlighted one gets "focus"
  function draw() {
    if (!P.on) return;
    let body = '';
    if (P.page === 'pick') body = drawWho();
    else {
      const d = P.d, ps = pages(), n = ps.indexOf(P.page);
      const dots = `<div class="wz-steps">${ps.map((x, i) => `<i class="${i === n ? 'on' : i < n ? 'done' : ''}"></i>`).join('')}</div>`;
      body = dots + (({ name: drawName, who: drawKind, likes: drawLikes, accounts: drawAccounts, signin: drawSignin, done: drawDone })[P.page] || (() => ''))(d);
    }
    el.innerHTML = `<div class="wz-box pp-box pp-${P.page}">${body}${P.msg ? `<p class="wz-msg">${esc(P.msg)}</p>` : ''}</div>`;
    const fs = [...el.querySelectorAll('.pf')];
    P.idx = Math.min(P.idx, Math.max(0, fs.length - 1));
    fs.forEach((f, i) => { f.dataset.i = i; f.classList.toggle('focus', i === P.idx); });
    const f = fs[P.idx]; if (f) f.scrollIntoView({ block: 'nearest' });
  }
  const btn = (a, label, cls = '') => `<button class="wz-btn pf ${cls}" data-a="${esc(a)}">${esc(label)}</button>`;

  function drawWho() {
    const ps = people.people;
    return `<h1>Who's using Orbit?</h1><div class="pp-faces">${ps.map(p => `<button class="pp-face pf ${p.id === people.active ? 'cur' : ''}" data-a="switch:${esc(p.id)}" style="--c:${esc(p.color)}"><i>${esc(p.avatar)}</i><b>${esc(p.name)}</b><small>${p.owner ? 'Owner' : p.family ? 'Family' : 'Own accounts'}</small></button>`).join('')}
      <button class="pp-face pf add" data-a="add"><i>＋</i><b>Add person</b><small>New profile</small></button></div>
      ${me() ? `<div class="wz-foot">${btn('edit', `Edit ${me().name}`)}${me().owner ? '' : btn('remove', `Remove ${me().name}`, P.confirm ? 'danger' : '')}${btn('close', 'Close', 'primary')}</div>` : `<div class="wz-foot">${btn('close', 'Close', 'primary')}</div>`}`;
  }
  function drawName(d) {
    const first = !people.people.length || (d.editing && d.owner);
    return `<h1>${d.editing ? 'Edit profile' : first ? 'Create your profile' : 'Add a person'}</h1>
      <p>${first ? "You're the owner: your sign-ins are the main ones, and family can share them." : 'Each person gets their own Home, favourites, music and learning progress.'}</p>
      <input id="pp-name" class="pp-input pf" maxlength="30" placeholder="Name" value="${esc(d.name)}">
      <div class="pp-label">Picture</div><div class="pp-row">${people.avatars.map(a => `<button class="pp-av pf ${a === d.avatar ? 'on' : ''}" data-a="av:${a}">${a}</button>`).join('')}</div>
      <div class="pp-label">Colour</div><div class="pp-row">${people.colors.map(c => `<button class="pp-col pf ${c === d.color ? 'on' : ''}" data-a="col:${c}" style="--c:${c}"></button>`).join('')}</div>
      <div class="wz-foot">${btn('cancel', 'Cancel')}${btn('next', 'Next', 'primary')}</div>`;
  }
  function drawKind(d) {
    const o = ownerName();
    return `<h1>Who is ${esc(d.name)}?</h1>
      <div class="pp-opts">
        <button class="pp-opt pf ${d.family ? 'on' : ''}" data-a="kind:family"><b>Family</b><span>Can keep using ${esc(o)}'s Netflix, YouTube, Apple Music and other sign-ins. Next you pick which ones ${esc(d.name)} keeps and which they sign into themselves.</span></button>
        <button class="pp-opt pf ${!d.family ? 'on' : ''}" data-a="kind:other"><b>Someone else</b><span>Signs into their own accounts (or skips). ${esc(o)}'s accounts are never used on their profile.</span></button>
      </div>
      <div class="wz-foot">${btn('back', 'Back')}${btn('next', 'Next', 'primary')}</div>`;
  }
  function drawLikes(d) {
    return `${isOwnerDraft() ? '<h1>What do you like?</h1><p>These go first on your Home. It keeps learning from what you open.</p>' : `<h1>What does ${esc(d.name)} like?</h1><p>These go first on ${esc(d.name)}'s Home. It keeps learning from what they open.</p>`}
      <div class="pp-row pp-likes">${people.likes.map(l => `<button class="pp-like pf ${d.likes.includes(l.id) ? 'on' : ''}" data-a="like:${l.id}"><i>${l.icon}</i>${esc(l.title)}</button>`).join('')}</div>
      <div class="wz-foot">${btn('back', 'Back')}${btn('next', 'Next', 'primary')}</div>`;
  }
  function drawAccounts(d) {
    const o = ownerName();
    return `<h1>Which of ${esc(o)}'s accounts should ${esc(d.name)} keep?</h1>
      <p>Keep: ${esc(d.name)} uses ${esc(o)}'s sign-in. Own: ${esc(d.name)} signs into their own account instead. ${esc(o)} stays signed in either way: nothing is signed out.</p>
      <div class="pp-accts">${people.services.map(s => `<div class="pp-acct"><b>${esc(s.title)}</b><small></small>
        <button class="wz-btn small pf ${account(s.id) === 'owner' ? 'sel' : ''}" data-a="acct:${s.id}:owner">Keep ${esc(o)}'s</button>
        <button class="wz-btn small pf ${account(s.id) === 'own' ? 'sel' : ''}" data-a="acct:${s.id}:own">Sign in to my own</button></div>`).join('')}</div>
      <div class="wz-foot">${btn('back', 'Back')}${btn('next', 'Next', 'primary')}</div>`;
  }
  function drawSignin(d) {
    const list = toSignIn();
    if (!list.length) return `<h1>Nothing to sign into</h1><p>${esc(d.name)} uses ${esc(ownerName())}'s accounts for everything.</p><div class="wz-foot">${btn('next', 'Next', 'primary')}</div>`;
    return `<h1>Sign in, ${esc(d.name)}</h1>
      <p>Each app opens full screen: sign in there yourself, then close it to come back (Alt+F4, or the PS button). Skip any you don't use.</p>
      <div class="pp-accts">${list.map(s => { const st = d.signed[s.id]; return `<div class="pp-acct ${st || ''}"><b>${st === 'done' ? '✓ ' : st === 'skip' ? '– ' : ''}${esc(s.title)}</b>
        ${s.tip ? `<small>${esc(s.tip)}</small>` : '<small></small>'}
        <button class="wz-btn small pf ${st === 'done' ? 'sel' : ''}" data-a="sign:${s.id}">${st === 'done' ? 'Sign in again' : 'Sign in'}</button>
        <button class="wz-btn small pf ${st === 'skip' ? 'sel' : ''}" data-a="skip:${s.id}">Skip</button></div>`; }).join('')}</div>
      <div class="wz-foot">${btn('next', 'Next', 'primary')}</div>`;
  }
  function drawDone(d) {
    return `<div style="text-align:center"><div class="pp-big" style="--c:${esc(d.color)}">${esc(d.avatar)}</div><h1>${esc(d.name)} is ready</h1>
      <p>${d.owner ? 'This is the main profile.' : d.family ? 'Family profile.' : 'Uses their own accounts.'} To switch people, choose the picture at the top right.</p></div>
      <div class="wz-foot">${people.people.length < 8 && !d.editing ? btn('another', 'Add another person') : ''}${btn('finish', 'Done', 'primary')}</div>`;
  }

  // ---------- doing things ----------
  async function act(a) {
    if (P.busy) return;
    const [cmd, x, y] = a.split(':');
    if (cmd !== 'remove') P.confirm = false;   // "press again to remove" only counts for two presses in a row
    const d = P.d;
    if (cmd === 'close' || cmd === 'cancel') return close();
    if (cmd === 'switch') {
      const r = await post('/api/people/switch', { id: x });
      if (!r.ok) { sfx.error(); P.msg = r.error || 'Could not switch.'; return draw(); }
      await loadPeople(); toast(`Hi ${me() ? me().name : ''}`); return close();
    }
    if (cmd === 'add') return openPerson(null, P.onDone);
    if (cmd === 'edit') return openPerson(me(), P.onDone);
    if (cmd === 'remove') {
      if (!P.confirm) { P.confirm = true; P.msg = `Press again to remove ${me().name}. Their own sign-ins on this PC are removed with the profile; ${ownerName()}'s are never touched.`; return draw(); }
      P.confirm = false;
      const r = await post('/api/people/remove', { id: me().id });
      P.msg = r.ok ? 'Removed.' : r.error || 'Could not remove it.';
      await loadPeople(); P.idx = 0; return draw();
    }
    if (cmd === 'next') { if (P.page === 'name') { d.name = (el.querySelector('#pp-name') || {}).value || d.name; d.name = d.name.trim(); if (!d.name) { P.msg = 'Type a name first.'; return draw(); } } return go('next'); }
    if (cmd === 'back') return go('back');
    if (cmd === 'av') { d.name = el.querySelector('#pp-name').value; d.avatar = a.slice(3); sfx.move(); return draw(); }
    if (cmd === 'col') { d.name = el.querySelector('#pp-name').value; d.color = a.slice(4); sfx.move(); return draw(); }
    if (cmd === 'kind') { d.family = x === 'family'; if (!d.family) d.accounts = {}; sfx.move(); return draw(); }
    if (cmd === 'like') { d.likes = d.likes.includes(x) ? d.likes.filter(l => l !== x) : [...d.likes, x]; sfx.move(); return draw(); }
    if (cmd === 'acct') { d.accounts[x] = y; sfx.move(); return draw(); }
    if (cmd === 'skip') { d.signed[x] = 'skip'; sfx.move(); P.idx += 1; return draw(); }
    if (cmd === 'sign') {
      P.busy = true; P.msg = 'Opening…'; draw();
      const r = await post('/api/people/signin', { person: d.id, service: x });
      P.busy = false;
      if (r && r.ok !== false && !r.error) { d.signed[x] = 'done'; P.msg = 'Sign in there, then close the app to come back here.'; }
      else { sfx.error(); P.msg = (r && r.error) || 'Could not open it.'; }
      return draw();
    }
    if (cmd === 'another') { const cb = P.onDone; return openPerson(null, cb); }
    if (cmd === 'finish') {
      // the newest person becomes the one using Orbit, unless they were added during the owner's own setup
      if (!d.editing && !d.owner && !(window.wz && wz.on)) await post('/api/people/switch', { id: d.id });
      return close();
    }
  }

  // Controller / keyboard
  window.peopleAct = function (a) {
    if (!P.on) return false;
    const fs = [...el.querySelectorAll('.pf')], n = fs.length;
    const typing = document.activeElement && document.activeElement.id === 'pp-name';
    if (a === 'up' || a === 'left') { if (typing && a === 'left') return true; P.idx = (P.idx + n - 1) % n; sfx.move(); }
    else if (a === 'down' || a === 'right') { if (typing && a === 'right') return true; P.idx = (P.idx + 1) % n; sfx.move(); }
    else if (a === 'ok') { const f = fs[P.idx]; if (!f) return true; if (f.id === 'pp-name') { f.focus(); return true; } act(f.dataset.a); return true; }
    else if (a === 'back') { if (typing) { document.activeElement.blur(); return true; } if (P.page === 'pick' || P.page === 'name' || P.page === 'done') close(); else go('back'); return true; }
    else return true;
    if (document.activeElement && document.activeElement.id === 'pp-name') { P.d.name = document.activeElement.value; document.activeElement.blur(); }
    draw();
    const f = el.querySelectorAll('.pf')[P.idx]; if (f && f.id === 'pp-name') f.focus();
    return true;
  };
  el.addEventListener('click', e => { const f = e.target.closest('.pf'); if (!f) return; P.idx = +f.dataset.i; if (f.dataset.a) act(f.dataset.a); });
  el.addEventListener('keydown', e => { if (e.target.id === 'pp-name') { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); act('next'); } if (e.key === 'Escape') e.target.blur(); } }, true);
  el.addEventListener('input', e => { if (e.target.id !== 'pp-name') return; P.d.name = e.target.value; if (P.msg && P.d.name.trim()) { P.msg = ''; const m = el.querySelector('.wz-msg'); if (m) m.remove(); } });

  // ---------- first-time setup: a "people" step after Welcome ----------
  if (typeof WZ_STEPS !== 'undefined' && !WZ_STEPS.includes('people')) WZ_STEPS.splice(1, 0, 'people');
  window.wizPeopleButtons = () => people.people.length
    ? [B('people:add', 'Add another person'), B('next', 'Continue', 'primary')]
    : [B('people:add', 'Create your profile', 'primary'), B('next', 'Skip for now')];
  window.wizPeopleBody = () => `<h1>Who plays here?</h1>
    <p>Everyone gets their own profile, with their own apps first on Home and their own sign-ins. Family can share the owner's.</p>
    <div class="pp-faces small">${people.people.map(p => `<div class="pp-face" style="--c:${esc(p.color)}"><i>${esc(p.avatar)}</i><b>${esc(p.name)}</b><small>${p.owner ? 'Owner' : p.family ? 'Family' : 'Own accounts'}</small></div>`).join('') || '<p class="wz-small">Nobody yet. The first profile is the owner of this PC.</p>'}</div>`;
  window.wizPeopleDo = () => openPerson(null, () => { loadPeople().then(() => { if (window.wz && wz.on) wizDraw(); }); });
  window.wizPeopleEnter = loadPeople;

  // ---------- menu ----------
  const _menu = buildMenu;
  buildMenu = function () {
    const m = _menu();
    if (window.hub) {
      const p = me();
      const i = m.findIndex(x => x.label === 'Resume');
      m.splice(i + 1, 0, { label: p ? `Profiles: ${p.avatar} ${p.name}` : 'Profiles: create yours', hint: 'Switch person, add someone, edit', run: () => { closeMenu(); p ? openWho() : openPerson(null); } });
    }
    return m;
  };

  // ---------- Home in the order this person likes ----------
  const ROW_LIKE = { games: 'games', favs: 'games', stats: 'games', shots: 'games', friends: 'games', netflix: 'netflix', crunchyroll: 'crunchyroll', 'yt-history': 'youtube', 'yt-subs': 'youtube', videos: 'youtube' };
  const APP_LIKE = { netflix: 'netflix', youtube: 'youtube', 'youtube-music': 'music', 'apple-music': 'music', wetv: 'wetv', crunchyroll: 'crunchyroll' };
  const WATCH_ROWS = ['apps', 'netflix', 'crunchyroll', 'yt-history', 'yt-subs', 'videos'];
  function likeScore(like) {
    const p = me(); if (!p) return 0;
    const u = people.usage || {};
    const used = like === 'games' ? (u.games || 0) : Object.entries(APP_LIKE).filter(([, l]) => l === like).reduce((n, [id]) => n + (u[id] || 0), 0);
    return (p.likes.includes(like) ? 100 : 0) + Math.min(60, used * 3) + (like === 'music' && p.likes.includes('music') ? 0 : 0);
  }
  function rowScore(r) {
    if (r.key === 'apps') return Math.max(...['netflix', 'youtube', 'wetv', 'crunchyroll', 'music'].map(likeScore)) + 1;
    if (r.key === 'videos') return Math.max(likeScore('youtube'), likeScore('games')) - 5;   // the latest gaming videos
    const l = ROW_LIKE[r.key]; return l ? likeScore(l) : -1;
  }
  const _rows = orbitRows;
  orbitRows = function (rows) {
    rows = _rows(rows);
    const appsRow = rows.find(r => r.key === 'apps');
    if (appsRow) {
      // Entertainment and Learn tiles join Music and Game mode
      const modes = rows.find(r => r.key === 'modes');
      if (modes && !modes.items.some(i => i.m === 'watch')) modes.items.push({ type: 'mode', m: 'watch' }, { type: 'mode', m: 'learn' });
      appsRow.items.sort((a, b) => (b.g ? likeScore(APP_LIKE[b.g.launch && b.g.launch.app ? b.g.launch.app.id : ''] || '') : 0) - (a.g ? likeScore(APP_LIKE[a.g.launch && a.g.launch.app ? a.g.launch.app.id : ''] || '') : 0));
    }
    if (window.watchMode) {
      const keep = rows.filter(r => WATCH_ROWS.includes(r.key));
      keep.push({ key: 'modes', label: 'Entertainment mode', items: [{ type: 'mode', m: 'watch' }] });
      return keep;
    }
    if (!me()) return rows;
    const modes = rows.filter(r => r.key === 'modes');
    const rest = rows.filter(r => r.key !== 'modes').map((r, i) => ({ r, i, s: rowScore(r) }));
    rest.sort((a, b) => ((b.r.key === 'games') - (a.r.key === 'games')) || (b.s - a.s) || (a.i - b.i));
    const out = rest.map(x => x.r);
    out.splice(1, 0, ...modes);
    return out;
  };
  const MODES2 = {
    watch: () => window.watchMode ? ['Exit entertainment mode', 'Back to everything'] : ['Entertainment mode', 'Netflix, YouTube, WeTV & more'],
    learn: () => ['Learn mode', 'Trading, engineering, science']
  };
  const _card = orbitCard;
  orbitCard = function (it) {
    if (it.type === 'mode' && MODES2[it.m]) { const [t, s] = MODES2[it.m](); return `<div class="hcard app mode-tile ${it.m}"><div class="mt-glow"></div><div class="mt-face"><span class="mt-note">${it.m === 'watch' ? '🍿' : '🎓'}</span><b>${esc(t)}</b><small>${esc(s)}</small></div></div>`; }
    return _card(it);
  };
  const _hero = orbitHero;
  orbitHero = function (it, kicker, title, meta, cta) {
    if (it.type === 'mode' && MODES2[it.m]) {
      const [t] = MODES2[it.m](); setBackground(''); kicker.textContent = 'Modes'; title.textContent = t;
      meta.innerHTML = it.m === 'watch' ? (window.watchMode ? '<span>Shows your games, music and everything else again.</span>' : '<span>Home shows only TV & video: your apps and what you were watching, with your profile’s favourites first.</span>')
        : '<span>Interactive lessons: trading, engineering and science. Levels, streaks, badges and daily challenges.</span>';
      cta.innerHTML = `<span class="cta"><span class="g cross"></span>${window.watchMode && it.m === 'watch' ? 'Exit' : 'Start'}</span>`; return true;
    }
    return _hero(it, kicker, title, meta, cta);
  };
  const _open = orbitOpen;
  orbitOpen = function (it, a) {
    if (it.type === 'mode' && it.m === 'watch') { setWatch(!window.watchMode); return true; }
    if (it.type === 'mode' && it.m === 'learn') { openLearn(); return true; }
    return _open(it, a);
  };
  function setWatch(on) {
    window.watchMode = !!on; document.body.classList.toggle('watch-mode', !!on);
    sfx.open(); toast(on ? 'Entertainment mode' : 'Everything is back');
    if (typeof homeRow !== 'undefined') homeRow = 0;
    if (on && typeof isHome === 'function' && !isHome() && typeof goHome === 'function') goHome();
    if (typeof isHome === 'function' && isHome()) renderHome();
  }
  window.setWatch = setWatch;
  async function openLearn(subject) {
    const r = await post('/api/learn/open', { subject: subject || '', ui: true });
    if (!r.ok) { sfx.error(); toast(r.error || "Learn mode couldn't open.", true); }
    else if (r.url && window.openPage) openPage(r.url);
  }
  window.openLearn = openLearn;
  if (window.hub && window.hub.onView) window.hub.onView(v => { if (v === 'watch') setWatch(true); else if (v === 'all') setWatch(false); else if (v === 'learn') window.openLearn(); });

  // Someone else is using Orbit now: redraw Home for them
  async function personChanged() {
    await loadPeople();
    if (typeof loadFeeds === 'function') loadFeeds();
    if (window.settingsRedraw) settingsRedraw();
    if (typeof isHome === 'function' && isHome()) renderHome();
    const p = me(); if (p && !P.on) toast(`${p.avatar} ${p.name}`);
  }
  if (window.hub && window.hub.onPerson) window.hub.onPerson(personChanged);

  loadPeople().then(async () => {
    if (typeof isHome === 'function' && isHome()) renderHome();
    // Updating from an Orbit without profiles: ask once to set up the owner's (setup already ran, so it isn't shown again)
    if (window.hub && !people.people.length && !localStorage.orbitPeopleAsked) {
      const s = await window.hub.getSettings();
      if (s.setupDone) setTimeout(() => { if (!P.on && !(window.wz && wz.on)) { localStorage.orbitPeopleAsked = '1'; openPerson(null); } }, 4000);
    }
  });
})();
