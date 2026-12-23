// Orbit's trading lessons.
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LC = LightweightCharts;
let MARKETS = {}, COURSE = null, PROG = null;

function toast(t, err) { const e = $('#toast'); e.textContent = t; e.className = 'toast show' + (err ? ' err' : ''); clearTimeout(e.t); e.t = setTimeout(() => e.className = 'toast', 4000); }
// Whose page this is: Orbit opens it with ?who=<profile>; it's remembered for this browser
const WHO = (() => { const w = new URLSearchParams(location.search).get('who'); if (w) localStorage.learnWho = w; return w || localStorage.learnWho || ''; })();
{ const l = document.getElementById('learn-link'); if (l && WHO) l.href = '/learn?tv=1&who=' + encodeURIComponent(WHO) + '#trading'; }
async function api(path, body) {
  const url = '/api/lx/' + path + (WHO ? (path.includes('?') ? '&' : '?') + 'who=' + encodeURIComponent(WHO) : '');
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let j; try { j = await r.json(); } catch { j = { error: 'Orbit is not reachable.' }; }
  if (!r.ok || (j && j.ok === false)) throw new Error((j && j.error) || 'Something went wrong.');
  if (j && j.events && window.Gamify) Gamify.show(j.events);    // XP, combos, level up, badges (gamify.js)
  return j;
}
const money = (v, sign) => (sign && v > 0 ? '+' : v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dec = p => !p ? 2 : p >= 50 ? 2 : p >= 10 ? 3 : 5;
const fmt = p => p == null ? '–' : Number(p).toLocaleString(undefined, { minimumFractionDigits: dec(p), maximumFractionDigits: dec(p) });
const when = t => new Date(t * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---------------------------------------------------------------- charts
function makeChart(el) {
  el.innerHTML = '';
  return LC.createChart(el, {
    autoSize: true,
    layout: { background: { type: 'solid', color: '#160d33' }, textColor: '#8b91a5', attributionLogo: false },
    grid: { vertLines: { color: '#2a1c5c' }, horzLines: { color: '#2a1c5c' } },
    timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#4a3a86', minBarSpacing: 0.02 },
    rightPriceScale: { borderColor: '#4a3a86' },
    crosshair: { mode: 0 },
  });
}
function candles(chart, data) {
  const p = data.length ? data[data.length - 1].close : 1, d = dec(p);
  const s = chart.addSeries(LC.CandlestickSeries, { upColor: '#2ecc71', downColor: '#ff5c5c', borderVisible: false, wickUpColor: '#2ecc71', wickDownColor: '#ff5c5c',
    priceFormat: { type: 'price', precision: d, minMove: Math.pow(10, -d) } });
  s.setData(data);
  chart.timeScale().fitContent();
  return s;
}
const priceLine = (s, price, color, title, style = 2) => s.createPriceLine({ price: Number(price), color, lineWidth: 2, lineStyle: style, axisLabelVisible: true, title });

// ---------------------------------------------------------------- tabs
function showTab(name) {
  $$('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === name));
  $$('.page').forEach(p => p.classList.toggle('on', p.id === 'page-' + name));
  if (name === 'learn') Learn.open();
}
function route() {
  const h = location.hash.replace('#', '') || 'learn';
  const [tab, arg] = h.split('/');
  showTab('learn');
  if (tab === 'learn' && arg) Learn.go(arg);
}
window.addEventListener('hashchange', route);

// ================================================================= LEARN
const Learn = {
  cur: null, step: 'learn',
  lessons() { return COURSE.tracks.flatMap(t => t.lessons.map(l => ({ ...l, track: t }))); },
  find(id) { return this.lessons().find(l => l.id === id); },
  async load() {
    [COURSE, PROG] = await Promise.all([api('course'), api('progress')]);
  },
  async open() {
    if (!COURSE) { try { await this.load(); } catch (e) { $('#lessonBox').innerHTML = `<p class="down">${esc(e.message)}</p>`; return; } }
    this.drawSide(); this.drawStats();
    if (!this.cur) this.go(location.hash.split('/')[1] || 'continue', true);
  },
  nextUp() { return this.lessons().find(l => !PROG.done[l.id]) || this.lessons()[0]; },
  dueCards() {
    const out = [], now = Date.now() / 1000;
    for (const l of this.lessons()) {
      const started = PROG.done[l.id] || PROG.quiz[l.id];
      (l.cards || []).forEach((c, i) => {
        const st = PROG.cards[l.id + '|' + i];
        if (st ? st.due <= now : started) out.push({ lesson: l, i, card: c });
      });
    }
    return out;
  },
  drawStats() {
    const all = this.lessons(), done = all.filter(l => PROG.done[l.id]).length, due = this.dueCards().length;
    $('#learnStats').innerHTML = `
      <div class="stat"><b>${done} / ${all.length}</b><span>lessons done</span></div>
      <div class="stat"><b>🔥 ${PROG.streak.days || 0}</b><span>day streak</span></div>
      <div class="stat"><b>${PROG.xp || 0}</b><span>XP</span></div>
      <div class="stat" style="cursor:pointer" id="reviewStat"><b>${due}</b><span>flashcards due · ${due ? 'review now' : 'all caught up'}</span></div>
`;
    $('#reviewStat').onclick = () => due && this.review();
  },
  drawSide() {
    $('#tracks').innerHTML = COURSE.tracks.map(t => {
      const d = t.lessons.filter(l => PROG.done[l.id]).length;
      return `<div class="track"><h3>${t.icon} ${esc(t.title)} <span class="pill">${d}/${t.lessons.length}</span></h3>
        <div class="bar"><i style="width:${t.lessons.length ? d / t.lessons.length * 100 : 0}%"></i></div>
        ${t.lessons.map((l, i) => `<div class="lesson-link ${PROG.done[l.id] ? 'done' : ''} ${this.cur && this.cur.id === l.id ? 'on' : ''}" data-id="${l.id}"><span class="ck">${PROG.done[l.id] ? '✓' : i + 1}</span><span>${esc(l.title)}</span></div>`).join('')}</div>`;
    }).join('');
    $$('.lesson-link').forEach(e => e.onclick = () => { location.hash = 'learn/' + e.dataset.id; });
  },
  go(id, quiet) {
    if (!COURSE) return;
    const l = id === 'continue' ? this.nextUp() : this.find(id);
    if (!l) return;
    this.cur = l; this.step = 'learn'; this.okSteps = new Set();
    if (!quiet || id === 'continue') history.replaceState(null, '', '#learn/' + l.id);
    this.drawSide(); this.draw();
  },
  draw() {
    // the step-by-step player (steps.js): one idea per screen, real charts to call, a replay trade; video optional at the end
    if (window.Steps) {
      const l = this.cur;
      $('#lessonBox').innerHTML = `<div class="hint">${l.track.icon} ${esc(l.track.title)} · about ${l.minutes || 8} minutes ${l.track.id === 'mine' ? `· <a href="#" id="delLesson">delete this lesson</a>` : ''}</div>
        <h2 style="margin:4px 0">${esc(l.title)}</h2><div id="stepBody"></div>`;
      if ($('#delLesson')) $('#delLesson').onclick = async e => { e.preventDefault(); await api('learn/delete', { id: l.id }); await this.load(); this.cur = null; this.drawSide(); this.go('continue'); };
      const all = this.lessons(), nx = all[all.findIndex(x => x.id === l.id) + 1];
      Steps.run($('#stepBody'), l, {
        api,
        record: (kind, item, right) => api('progress', { kind, lesson: l.id, item, right }).then(p => { PROG = p; this.drawStats(); }).catch(e => toast(e.message, true)),
        sim: () => ({ solved: () => true, hint: () => '' }),
        video: async x => x.yt && x.yt.id ? x.yt : api('video?q=' + encodeURIComponent(x.video)),
        done: async () => { if (!PROG.done[l.id]) PROG = await api('progress', { kind: 'done', lesson: l.id }); this.drawSide(); this.drawStats(); },
        next: nx ? { title: nx.title, go: () => { location.hash = 'learn/' + nx.id; } } : null,
        back: window.parent !== window ? { label: 'Back to the map', go: () => parent.postMessage({ orbitPage: 'exit' }, '*') } : { label: 'Review flashcards', go: () => this.review() }
      });
      return;
    }
    const l = this.cur, steps = [['learn', '1 · Learn'], ...(l.exercise ? [['try', '2 · Try it on a chart']] : []), ['quiz', (l.exercise ? '3' : '2') + ' · Quiz'], ['cards', (l.exercise ? '4' : '3') + ' · Flashcards']];
    $('#lessonBox').innerHTML = `
      <div class="hint">${l.track.icon} ${esc(l.track.title)} · about ${l.minutes || 8} minutes ${l.track.id === 'mine' ? `· <a href="#" id="delLesson">delete this lesson</a>` : ''}</div>
      <h2 style="margin:4px 0">${esc(l.title)}</h2>
      <div class="steps">${steps.map(([k, t]) => `<button data-s="${k}" class="${k === this.step ? 'on' : ''} ${this.okSteps.has(k) ? 'ok' : ''}">${t}</button>`).join('')}</div>
      <div id="stepBody"></div>
`;
    $$('.steps button').forEach(b => b.onclick = () => { this.step = b.dataset.s; this.draw(); });
    if ($('#delLesson')) $('#delLesson').onclick = async e => { e.preventDefault(); await api('learn/delete', { id: l.id }); await this.load(); this.cur = null; this.drawSide(); this.go('continue'); };
    ({ learn: () => this.stepLearn(), try: () => this.stepTry(), quiz: () => this.stepQuiz(), cards: () => this.stepCards() })[this.step]();
  },
  nextStep() {
    this.okSteps.add(this.step);
    const order = ['learn', ...(this.cur.exercise ? ['try'] : []), 'quiz', 'cards'];
    const i = order.indexOf(this.step);
    if (i < order.length - 1) { this.step = order[i + 1]; this.draw(); $('#lessonBox').scrollIntoView({ behavior: 'smooth' }); }
  },
  // ----- step 1: explanation + video
  stepLearn() {
    const l = this.cur;
    $('#stepBody').innerHTML = `<div class="explain">${(l.explain || []).map(p => `<p>${esc(p)}</p>`).join('')}</div>
      ${l.video || l.yt ? `<div id="vid"><p class="hint">Finding a short video on this…</p></div>` : ''}
      ${l.read ? `<p class="hint">Want more detail? Read <a href="${esc(l.read)}" target="_blank" rel="noopener">${esc(new URL(l.read).hostname.replace('www.', ''))}'s page on this</a>.</p>` : ''}
      <p><button class="primary" id="nx">I've got it, next</button></p>`;
    $('#nx').onclick = () => this.nextStep();
    if (l.video || l.yt) (l.yt && l.yt.id ? Promise.resolve(l.yt) : api('video?q=' + encodeURIComponent(l.video))).then(v => {
      $('#vid') && ($('#vid').innerHTML = v && v.id ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${v.id}?rel=0" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>
        <p class="hint">${esc(v.title)}${v.channel ? ' · ' + esc(v.channel) : ''} · <a href="https://www.youtube.com/watch?v=${v.id}" target="_blank" rel="noopener">open on YouTube</a></p>` :
        `<p class="hint"><a href="https://www.youtube.com/results?search_query=${encodeURIComponent(l.video)}" target="_blank" rel="noopener">Watch videos on this on YouTube</a></p>`);
    }).catch(() => { $('#vid') && ($('#vid').innerHTML = `<p class="hint"><a href="https://www.youtube.com/results?search_query=${encodeURIComponent(l.video)}" target="_blank" rel="noopener">Watch videos on this on YouTube</a></p>`); });
  },
  // ----- step 2: chart / number exercise
  async stepTry() {
    const kind = this.cur.exercise;
    $('#stepBody').innerHTML = '<p class="muted">Loading a real chart…</p>';
    let ex;
    try { ex = await api('exercise?kind=' + kind); } catch (e) { $('#stepBody').innerHTML = `<p class="down">${esc(e.message)}</p><button id="again">Try again</button>`; $('#again').onclick = () => this.stepTry(); return; }
    const done = () => `<p style="margin-top:12px"><button id="more">Another one</button> <button class="primary" id="nx">Next: quiz</button></p>`;
    const wire = () => { $('#more').onclick = () => this.stepTry(); $('#nx').onclick = () => this.nextStep(); };
    if (kind.startsWith('calc')) {
      $('#stepBody').innerHTML = `<h3>Work it out</h3><p style="font-size:17px">${esc(ex.question)}</p>
        <div style="display:flex;gap:8px;max-width:420px"><input id="ans" type="text" inputmode="decimal" style="flex:1" placeholder="your answer"><button class="primary" id="chk">Check</button></div>
        <div class="feedback" id="fb"></div>${done()}`;
      wire();
      const check = async () => {
        const r = await api('exercise/grade', { token: ex.token, answer: $('#ans').value });
        this.feedback(r.right, (r.right ? '✅ Right! ' : `❌ Not quite: the answer is ${r.answer}. `) + r.why);
        api('progress', { kind: 'exercise', lesson: this.cur.id, right: r.right }).then(p => { PROG = p; this.drawStats(); });
      };
      $('#chk').onclick = check; $('#ans').onkeydown = e => e.key === 'Enter' && check(); $('#ans').focus();
      return;
    }
    const prompts = {
      trend: 'Look at this chart. Is it trending <b>up</b>, <b>down</b>, or going <b>sideways</b>?',
      support: 'Click on the chart where you see <b>support</b>: a price below now where it turned up before.',
      resistance: 'Click on the chart where you see <b>resistance</b>: a price above now where it turned down before.',
      stop: 'You just <b>bought</b> at the last candle (dotted line). Click where you would put your <b>stop-loss</b>.',
    };
    $('#stepBody').innerHTML = `<h3 style="margin-bottom:4px">${esc(ex.name)} · ${ex.interval} candles</h3><p>${prompts[kind]}</p>
      <div class="chart" id="exChart"></div>
      ${kind === 'trend' ? `<div class="choices" style="grid-template-columns:repeat(3,1fr)"><button data-a="up">📈 Up</button><button data-a="sideways">↔️ Sideways</button><button data-a="down">📉 Down</button></div>`
        : `<p><button class="primary" id="chk" disabled>Check my answer</button> <span class="hint" id="picked">Click the chart first.</span></p>`}
      <div class="feedback" id="fb"></div>${done()}`;
    wire();
    const chart = makeChart($('#exChart')), s = candles(chart, ex.candles);
    if (kind === 'stop') { priceLine(s, ex.last, '#5b8cff', 'you bought', 1); LC.createSeriesMarkers(s, [{ time: ex.candles[ex.candles.length - 1].time, position: 'aboveBar', color: '#5b8cff', shape: 'arrowDown', text: 'BUY' }]); }
    let pick = null, line = null, answered = false;
    const reveal = r => {
      answered = true;
      if (r.line) { const t = chart.addSeries(LC.LineSeries, { color: '#f5b041', lineWidth: 2, priceLineVisible: false, lastValueVisible: false }); t.setData(r.line); }
      if (r.levels) LC.createSeriesMarkers(s, r.levels.map(p => ({ time: p.time, position: kind === 'resistance' ? 'aboveBar' : 'belowBar', color: '#f5b041', shape: 'circle', text: '' })));
      api('progress', { kind: 'exercise', lesson: this.cur.id, right: r.right }).then(p => { PROG = p; this.drawStats(); });
    };
    if (kind === 'trend') {
      $$('.choices button').forEach(b => b.onclick = async () => {
        if (answered) return;
        const r = await api('exercise/grade', { token: ex.token, answer: b.dataset.a });
        $$('.choices button').forEach(x => { if (x.dataset.a === r.answer) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
        this.feedback(r.right, (r.right ? '✅ Yes! ' : '❌ Not this time. ') + r.why); reveal(r);
      });
    } else {
      chart.subscribeClick(p => {
        if (answered || !p.point) return;
        const price = s.coordinateToPrice(p.point.y); if (price == null) return;
        pick = price; if (line) s.removePriceLine(line);
        line = priceLine(s, price, kind === 'stop' ? '#ff5c5c' : '#c9a5ff', kind === 'stop' ? 'your stop' : 'your pick', 0);
        $('#picked').textContent = 'You picked ' + fmt(price) + '. Click again to move it.'; $('#chk').disabled = false;
      });
      $('#chk').onclick = async () => {
        if (pick == null || answered) return;
        const r = await api('exercise/grade', { token: ex.token, answer: pick });
        this.feedback(r.right, (r.right ? '✅ Nice. ' : '❌ Not quite. ') + r.why + ' The orange dots mark the turning points.'); reveal(r);
      };
    }
  },
  feedback(right, text) { const f = $('#fb'); f.className = 'feedback show ' + (right ? 'good' : 'bad'); f.textContent = text; },
  // ----- step 3: quiz (missed questions come back at the end)
  stepQuiz() {
    const l = this.cur, queue = (l.quiz || []).map((q, i) => ({ ...q, i }));
    let score = 0, firstTry = new Set(), seen = new Set();
    const total = queue.length;
    const ask = () => {
      if (!queue.length) {
        $('#stepBody').innerHTML = `<h3>Quiz done! ${score} of ${total} right first time.</h3>
          <p>${score === total ? 'Perfect. 🎉' : 'The ones you missed came back until you got them, which is how they stick.'}</p>
          <p><button class="primary" id="nx">Next: flashcards</button></p>`;
        $('#nx').onclick = () => this.nextStep();
        return;
      }
      const q = queue.shift(), again = seen.has(q.i); seen.add(q.i);
      $('#stepBody').innerHTML = `<p class="hint">Question ${total - queue.length} of ${total}${again ? ' · this one came back' : ''}</p>
        <h3>${esc(q.q)}</h3><div class="choices">${q.options.map((o, k) => `<button data-k="${k}">${esc(o)}</button>`).join('')}</div>
        <div class="feedback" id="fb"></div><p><button class="primary" id="nq" style="display:none">Next</button></p>`;
      $$('.choices button').forEach(b => b.onclick = () => {
        if ($('#nq').style.display !== 'none') return;
        const right = +b.dataset.k === q.answer;
        $$('.choices button').forEach(x => { if (+x.dataset.k === q.answer) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
        this.feedback(right, (right ? '✅ ' : '❌ ') + (q.why || ''));
        if (right && !again) { score++; firstTry.add(q.i); }
        if (!right) queue.push(q);
        api('progress', { kind: 'quiz', lesson: l.id, item: q.i, right }).then(p => { PROG = p; this.drawStats(); });
        $('#nq').style.display = ''; $('#nq').focus();
      });
      $('#nq').onclick = ask;
    };
    ask();
  },
  // ----- step 4: flashcards for this lesson
  stepCards() {
    const l = this.cur;
    this.cardRun((l.cards || []).map((c, i) => ({ lesson: l, i, card: c })), async () => {
      if (!PROG.done[l.id]) { PROG = await api('progress', { kind: 'done', lesson: l.id }); toast('Lesson complete! +50 XP'); }
      this.okSteps.add('cards'); this.drawSide(); this.drawStats();
      const nx = this.lessons()[this.lessons().findIndex(x => x.id === l.id) + 1];
      $('#stepBody').innerHTML = `<h3>🎉 Lesson complete</h3><p>These cards will come back in 1, 3, 7 days and longer, each time you remember them.</p>
        ${nx ? `<p><button class="primary" id="nl">Next lesson: ${esc(nx.title)}</button></p>` : ''}<p><a href="#practice">Try it out in the Practice account →</a></p>`;
      if (nx) $('#nl').onclick = () => { location.hash = 'learn/' + nx.id; };
    });
  },
  review() {
    this.cur = null;
    $('#lessonBox').innerHTML = `<h2 style="margin-top:0">Flashcard review</h2><p class="hint">Cards come back sooner when you forget them and later when you know them.</p><div id="stepBody"></div>`;
    this.cardRun(this.dueCards(), () => { $('#stepBody').innerHTML = '<h3>All caught up 🎉</h3><p>Come back tomorrow for the next ones.</p>'; this.drawStats(); this.drawSide(); });
  },
  cardRun(cards, finish) {
    const q = cards.slice(); let n = 0;
    const show = () => {
      if (!q.length) return finish();
      const c = q.shift(); n++;
      $('#stepBody').innerHTML = `<p class="hint">Card ${n} · ${q.length} left · from "${esc(c.lesson.title)}"</p>
        <div class="flash" id="fc"><div class="in"><div class="face">${esc(c.card.front)}</div><div class="face back">${esc(c.card.back)}</div></div></div>
        <p class="hint" id="fh">Say the answer in your head, then click the card to flip it.</p>
        <p id="fbtn" style="display:none"><button class="bad" id="no">I didn't know it</button> <button class="good" id="yes">I knew it</button></p>`;
      $('#fc').onclick = () => { $('#fc').classList.add('flip'); $('#fbtn').style.display = ''; $('#fh').style.display = 'none'; };
      let rated = false;
      const rate = async right => {
        if (rated) return; rated = true;
        try { PROG = await api('progress', { kind: 'card', lesson: c.lesson.id, item: c.i, right }); } catch (e) { toast(e.message, true); }
        if (!right) q.push(c); show();
      };
      $('#no').onclick = () => rate(false); $('#yes').onclick = () => rate(true);
    };
    show();
  },
};

// ---------------------------------------------------------------- start
(async () => {
  try {
    MARKETS = await api('markets');
  } catch (e) { toast(e.message, true); }
  route();
})();
