// Orbit Learn: the step-by-step lesson player, used by both Learn pages.
// One idea per screen, and straight away you do something with it: guess, pick, work out a number, match, put in order,
// call what a real chart does next, or run a replay trade. Instant feedback says why. The video is an optional extra at the end.
// A lesson can list its own "steps"; otherwise they are made from its text, questions, practice problems and cards (fromLesson).
// Works with the controller (D-pad + Cross), a mouse and the keyboard (1–4 pick an answer, Enter continues).
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const tv = () => document.body.classList.contains('tv');
  const snd = k => { try { window.Gamify && Gamify.sound[k](); } catch {} };
  const dec = p => !p ? 2 : p >= 50 ? 2 : p >= 10 ? 3 : 5;
  const price = p => p == null ? '–' : Number(p).toLocaleString(undefined, { minimumFractionDigits: dec(p), maximumFractionDigits: dec(p) });
  const num = (x, like) => { const d = Math.min(4, (String(like).split('.')[1] || '').length); return +Number(x).toFixed(d); };

  // ---------------------------------------------------------------- old lessons -> steps
  function fromLesson(l) {
    const qs = (l.quiz || []).map((q, i) => ({ type: 'choice', q: q.q, options: q.options, answer: q.answer, why: q.why, rec: ['quiz', i] }));
    const pr = (l.practice || []).map((p, i) => ({ type: 'calc', q: p.q, answer: p.answer, tol: p.tol, unit: p.unit, why: p.why, rec: ['exercise', i] }));
    const pool = [];
    for (let i = 0; i < Math.max(qs.length, pr.length); i++) { if (qs[i]) pool.push(qs[i]); if (pr[i]) pool.push(pr[i]); }
    const out = [];
    // a guess before any explaining (it makes the explanation stick); the same question comes back at the end
    if (pool.length >= 3 && pool[0].type === 'choice') { const g = pool.shift(); out.push({ ...g, type: 'guess' }); pool.push(g); }
    const ex = l.explain || [];
    let handsOn = false;
    ex.forEach((t, i) => {
      out.push({ type: 'concept', text: t });
      if (i === 1 && l.sim) { out.push({ type: 'sim', sim: l.sim }); handsOn = true; }
      if (i === 1 && l.exercise) { out.push({ type: 'chart', kind: l.exercise }); handsOn = true; }
      if (pool.length && i < ex.length - 1) out.push(pool.shift());
    });
    if (!handsOn && l.sim) out.push({ type: 'sim', sim: l.sim });
    if (!handsOn && l.exercise) out.push({ type: 'chart', kind: l.exercise });
    out.push(...pool);
    if ((l.cards || []).length >= 3) out.push({ type: 'match', prompt: 'Match each term to what it means.', pairs: l.cards.slice(0, 4).map(c => [c.front, c.back]) });
    return out;
  }

  // ---------------------------------------------------------------- the player
  // ctx: { api(path, body), record(kind, item, right), sim(host, def) -> {solved(), hint()}, done() -> Promise,
  //        next: {title, go} | null, back: {label, go}, video(lesson) -> Promise<{id,title,channel}|null> }
  function run(host, l, ctx) {
    const steps = l.steps && l.steps.length ? l.steps : fromLesson(l);
    let at = 0, right = 0, asked = 0;
    host.innerHTML = `<div class="sp"><div class="sp-top"><div class="sp-bar">${steps.map(() => '<i></i>').join('')}</div><span class="sp-count"></span></div><div class="sp-body"></div></div>`;
    const bar = [...host.querySelectorAll('.sp-bar i')], body = host.querySelector('.sp-body'), count = host.querySelector('.sp-count');
    const go = () => {
      stopAnim(); dropCharts();
      bar.forEach((b, i) => { b.className = i < at ? 'done' : i === at ? 'on' : ''; });
      count.textContent = at < steps.length ? `${at + 1} / ${steps.length}` : '';
      if (at >= steps.length) return finish();
      const s = steps[at];
      body.className = 'sp-body t-' + s.type; body.innerHTML = '';
      const api = {
        next: () => { at++; go(); },
        // first try at a question counts (later tries are for learning); returns nothing
        score: ok => { asked++; if (ok) right++; const r = s.rec || (s.type === 'sim' ? ['sim', 0] : [['choice', 'guess', 'match', 'order'].includes(s.type) ? 'quiz' : 'exercise', 100 + at]); if (s.type !== 'guess') ctx.record(r[0], r[1], ok); },
        ctx, lesson: l
      };
      try { (TYPES[s.type] || TYPES.concept)(body, s, api); } catch (e) { body.innerHTML = `<p class="down">${esc(e.message)}</p>`; cont(body, api.next); }
      body.scrollIntoView({ block: 'nearest' });
    };
    async function finish() {
      body.className = 'sp-body t-done';
      body.innerHTML = `<div class="sp-donebox"><div class="big">🎉</div><h2>Lesson complete</h2>
        <p class="muted">${asked ? `${right} of ${asked} right first time. ${right === asked ? 'Perfect!' : 'The ones you missed are the ones worth a second look.'}` : ''}</p>
        <p class="muted small">Its flashcards come back for a quick review in a day, then 3 days, then a week.</p>
        <div class="sp-row" id="spDone"></div><div id="spVid"></div></div>`;
      window.Gamify && Gamify.confetti({ particleCount: 90 });
      try { await ctx.done(); } catch {}
      const row = body.querySelector('#spDone');
      const add = (label, fn, cls) => { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = fn; row.appendChild(b); return b; };
      const first = ctx.next ? add(`Next: ${ctx.next.title}`, ctx.next.go, 'primary') : null;
      if (l.yt || l.video) add('▶ Watch the explainer (optional)', async e => {
        e.target.disabled = true;
        const v = await ctx.video(l).catch(() => null), box = body.querySelector('#spVid');
        box.innerHTML = v && v.id ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?rel=0&autoplay=1" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>
          <p class="muted small">${esc(v.title || '')}${v.channel ? ' · ' + esc(v.channel) : ''}</p>` : '<p class="muted">No video found for this one.</p>';
      });
      if (l.read) { const a = document.createElement('a'); a.className = 'btnlink'; a.href = l.read; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Read more ↗'; row.appendChild(a); }
      add('Do it again', () => { at = 0; right = 0; asked = 0; go(); });
      const b = add(ctx.back.label, ctx.back.go);
      (first || b).focus();
    }
    go();
  }

  // ---------------------------------------------------------------- shared bits
  function cont(body, fn, label = 'Continue') {
    const row = document.createElement('div'); row.className = 'sp-row sp-cont';
    const b = document.createElement('button'); b.className = 'primary'; b.textContent = label; b.onclick = fn;
    row.appendChild(b); body.appendChild(row); setTimeout(() => b.focus(), 30);
    return b;
  }
  function fb(body, ok, html) {
    let f = body.querySelector('.sp-fb'); if (!f) { f = document.createElement('div'); body.appendChild(f); }
    f.className = 'sp-fb ' + (ok === true ? 'good' : ok === false ? 'bad' : 'info'); f.innerHTML = html;
    return f;
  }
  // number keys pick an answer
  let keyFn = null;
  addEventListener('keydown', e => { if (keyFn && /^[1-9]$/.test(e.key) && !/input|textarea/i.test(e.target.tagName)) keyFn(+e.key - 1); });
  function options(body, list, onPick) {
    const box = document.createElement('div'); box.className = 'sp-opts' + (list.length === 3 ? ' three' : '');
    box.innerHTML = list.map((o, k) => `<button data-k="${k}"><span class="sp-key">${k + 1}</span>${esc(o)}</button>`).join('');
    body.appendChild(box);
    const btns = [...box.querySelectorAll('button')];
    btns.forEach(b => b.onclick = () => onPick(+b.dataset.k, b, btns));
    keyFn = k => btns[k] && !btns[k].disabled && btns[k].click();
    setTimeout(() => btns[0] && btns[0].focus(), 30);
    return btns;
  }
  let anim = null;
  let charts = [];
  const dropCharts = () => { charts.forEach(c => { try { c.remove(); } catch {} }); charts = []; };   // finished charts don't stay in memory
  const stopAnim = () => { if (anim) clearInterval(anim); anim = null; keyFn = null; };

  // ---------------------------------------------------------------- step types
  const TYPES = {
    concept(body, s, a) {
      body.innerHTML = `${s.title ? `<h3>${esc(s.title)}</h3>` : ''}<div class="sp-idea">${s.emoji ? `<span class="sp-emoji">${esc(s.emoji)}</span>` : ''}<p>${esc(s.text)}</p></div>
        ${s.example ? `<div class="sp-example">${esc(s.example)}</div>` : ''}`;
      cont(body, a.next, 'Got it');
    },
    guess(body, s, a) { TYPES.choice(body, s, a, true); },
    choice(body, s, a, guess) {
      body.innerHTML = `${guess ? '<p class="sp-tag">🤔 Take a guess first: no wrong answers yet</p>' : ''}<h3>${esc(s.q)}</h3>`;
      let first = true;
      options(body, s.options, (k, b, btns) => {
        const ok = k === s.answer;
        if (guess) {
          btns.forEach(x => { x.disabled = true; if (+x.dataset.k === s.answer) x.classList.add('right'); });
          if (!ok) b.classList.add('wrong');
          fb(body, null, (ok ? 'Good instinct! ' : 'Most people guess that. ') + esc(s.why || '') + ' Let\'s see why.');
          return cont(body, a.next);
        }
        if (first) { a.score(ok); first = false; }
        if (ok) {
          snd('right'); btns.forEach(x => x.disabled = true); b.classList.add('right');
          fb(body, true, '✓ ' + esc(s.why || 'Right.')); cont(body, a.next);
        } else {
          snd('wrong'); b.classList.add('wrong'); b.disabled = true;
          fb(body, false, '✗ Not that one. ' + (s.hint ? esc(s.hint) : 'Have another go.'));
          const left = btns.find(x => !x.disabled); left && left.focus();
        }
      });
    },
    calc(body, s, a) {
      body.innerHTML = `<p class="sp-tag">✏️ Work it out</p><h3>${esc(s.q)}</h3>`;
      let tries = 0, done = false;
      const check = v => {
        if (done) return;
        if (isNaN(v)) return fb(body, false, 'Type a number.');
        const ok = Math.abs(v - s.answer) <= (s.tol ?? (Math.abs(s.answer) * 0.02 || 0.01));
        tries++; if (tries === 1) a.score(ok);
        if (ok) { done = true; snd('right'); fb(body, true, '✓ Right. ' + esc(s.why || '')); cont(body, a.next); return true; }
        snd('wrong');
        if (tries === 1) { fb(body, false, '✗ Not quite. ' + (s.hint ? 'Hint: ' + esc(s.hint) : 'Check your working and have another go.')); return false; }
        done = true; fb(body, false, `✗ It's ${esc(s.answer)} ${esc(s.unit || '')}. ${esc(s.why || '')}`); cont(body, a.next); return false;
      };
      if (tv() || s.options) {      // on the TV: pick from four (typing with the controller is slow)
        const opts = s.options || shuffle([s.answer, ...distractors(s.answer)]);
        options(body, opts.map(o => `${o} ${s.unit || ''}`), (k, b, btns) => {
          const r = check(+opts[k]);
          if (r) { btns.forEach(x => x.disabled = true); b.classList.add('right'); }
          else { b.classList.add('wrong'); b.disabled = true; if (done) btns.forEach(x => { x.disabled = true; if (+opts[+x.dataset.k] === s.answer) x.classList.add('right'); }); }
        });
      } else {
        const row = document.createElement('div'); row.className = 'sp-row';
        row.innerHTML = `<input class="sp-in" inputmode="decimal" placeholder="Your answer" autocomplete="off"> <span class="muted">${esc(s.unit || '')}</span> <button class="primary">Check</button>`;
        body.appendChild(row);
        const inp = row.querySelector('input'), b = row.querySelector('button');
        const go = () => { if (check(parseFloat(String(inp.value).replace(/[, $]/g, '')))) b.disabled = true; else if (done) b.disabled = true; };
        b.onclick = go; inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
        setTimeout(() => inp.focus(), 30);
      }
    },
    match(body, s, a) {
      body.innerHTML = `<p class="sp-tag">🧩 Put it together</p><h3>${esc(s.prompt || 'Match the pairs.')}</h3><div class="sp-match"><div class="col l"></div><div class="col r"></div></div>`;
      const L = body.querySelector('.col.l'), R = body.querySelector('.col.r');
      const left = shuffle(s.pairs.map((p, i) => ({ t: p[0], i }))), right = shuffle(s.pairs.map((p, i) => ({ t: p[1], i })));
      L.innerHTML = left.map(x => `<button data-i="${x.i}">${esc(x.t)}</button>`).join('');
      R.innerHTML = right.map(x => `<button data-i="${x.i}">${esc(x.t)}</button>`).join('');
      let pick = null, misses = 0, done = 0;
      const all = [...body.querySelectorAll('.sp-match button')];
      all.forEach(b => b.onclick = () => {
        const side = b.parentElement.classList.contains('l') ? 'l' : 'r';
        if (!pick || pick.side === side) { all.forEach(x => x.classList.remove('sel')); b.classList.add('sel'); pick = { b, side }; fb(body, null, 'Now pick its partner on the other side.'); return; }
        if (pick.b.dataset.i === b.dataset.i) {
          snd('right'); [pick.b, b].forEach(x => { x.classList.remove('sel'); x.classList.add('right'); x.disabled = true; }); done++;
          fb(body, true, '✓ A pair!');
        } else { snd('wrong'); misses++; b.classList.add('shake'); setTimeout(() => b.classList.remove('shake'), 400); pick.b.classList.remove('sel'); fb(body, false, '✗ Those two don\'t go together. Try again.'); }
        pick = null;
        if (done === s.pairs.length) { a.score(misses === 0); fb(body, true, misses ? `All matched (${misses} miss${misses > 1 ? 'es' : ''} on the way).` : 'All matched, no misses!'); cont(body, a.next); }
        else { const n = all.find(x => !x.disabled && x.parentElement === L) || all.find(x => !x.disabled); n && n.focus(); }
      });
      setTimeout(() => L.querySelector('button').focus(), 30);
    },
    order(body, s, a) {
      body.innerHTML = `<p class="sp-tag">🔢 Put them in order</p><h3>${esc(s.prompt)}</h3><ol class="sp-order"></ol><p class="muted small">Move a line with its ▲ ▼ buttons, then check.</p>`;
      const ol = body.querySelector('.sp-order');
      let list = shuffle(s.items.map((t, i) => ({ t, i })));
      if (list.every((x, k) => x.i === k)) list.reverse();
      let first = true, focusAt = null;
      const draw = () => {
        ol.innerHTML = list.map((x, k) => `<li data-k="${k}"><span>${esc(x.t)}</span><button data-up="${k}" aria-label="Move up" ${k ? '' : 'disabled'}>▲</button><button data-dn="${k}" aria-label="Move down" ${k < list.length - 1 ? '' : 'disabled'}>▼</button></li>`).join('');
        ol.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const k = +b.dataset.up; [list[k - 1], list[k]] = [list[k], list[k - 1]]; focusAt = `[data-up="${k - 1}"]`; draw(); });
        ol.querySelectorAll('[data-dn]').forEach(b => b.onclick = () => { const k = +b.dataset.dn; [list[k + 1], list[k]] = [list[k], list[k + 1]]; focusAt = `[data-dn="${k + 1}"]`; draw(); });
        const f = focusAt && ol.querySelector(focusAt); if (f && !f.disabled) f.focus(); else if (focusAt) (ol.querySelector(`li:not(.x) button:not([disabled])`) || {}).focus?.();
      };
      draw();
      const chk = cont(body, () => {
        const ok = list.every((x, k) => x.i === k);
        if (first) { a.score(ok); first = false; }
        ol.querySelectorAll('li').forEach((li, k) => li.className = list[k].i === k ? 'right' : 'wrong');
        if (ok) { snd('right'); fb(body, true, '✓ That\'s the order. ' + esc(s.why || '')); chk.textContent = 'Continue'; chk.onclick = a.next; ol.querySelectorAll('button').forEach(b => b.disabled = true); }
        else { snd('wrong'); fb(body, false, '✗ The red ones are in the wrong place. Move them and check again.'); }
      }, 'Check');
    },
    sim(body, s, a) {
      body.innerHTML = `<p class="sp-tag">🔧 Try it</p><h3>${esc(s.sim.task)}</h3><div class="sp-sim"></div>`;
      const sim = a.ctx.sim(body.querySelector('.sp-sim'), s.sim);
      let tries = 0;
      const chk = cont(body, () => {
        const ok = sim.solved(); tries++;
        if (tries === 1) a.score(ok);
        if (ok) { snd('right'); fb(body, true, '✓ Spot on! ' + esc(s.why || '')); chk.textContent = 'Continue'; chk.onclick = a.next; }
        else { snd('wrong'); fb(body, false, esc(sim.hint())); if (tries >= 3) { const sk = document.createElement('button'); sk.textContent = 'Skip for now'; sk.onclick = a.next; chk.parentElement.appendChild(sk); tries = -99; } }
      }, 'Check');
    },
    // the chart exercises the server makes: trend / support / resistance / stop, and the calc-* number puzzles
    async chart(body, s, a) {
      body.innerHTML = '<p class="muted">Loading a real chart…</p>';
      let ex; try { ex = await a.ctx.api(`exercise?kind=${encodeURIComponent(s.kind)}${s.sym ? '&sym=' + encodeURIComponent(s.sym) : ''}`); }
      catch (e) { body.innerHTML = `<p class="down">${esc(e.message)}</p>`; cont(body, a.next, 'Skip'); return; }
      const grade = ans => a.ctx.api('exercise/grade', { token: ex.token, answer: ans }).catch(e => ({ right: false, why: e.message, failed: true }));
      if (s.kind.startsWith('calc')) {
        body.innerHTML = `<p class="sp-tag">✏️ Work it out</p><h3>${esc(ex.question)}</h3><div class="sp-row"><input class="sp-in" inputmode="decimal" placeholder="Your answer" autocomplete="off"><button class="primary">Check</button></div>`;
        const inp = body.querySelector('input'), b = body.querySelector('.sp-row button');
        const go = async () => { b.disabled = true; const r = await grade(inp.value);
          if (r.failed) { b.disabled = false; return fb(body, null, esc(r.why) + ' Try again.'); }
          a.score(r.right); r.right ? snd('right') : snd('wrong');
          fb(body, r.right, (r.right ? '✓ Right! ' : `✗ The answer is ${esc(r.answer)}. `) + esc(r.why)); cont(body, a.next); };
        b.onclick = go; inp.onkeydown = e => { if (e.key === 'Enter' && !b.disabled) { e.preventDefault(); go(); } }; setTimeout(() => inp.focus(), 30);
        return;
      }
      const ask = { trend: 'Is this chart trending up, down, or going sideways?', support: 'Click where you see support: a price below now where it turned up before.',
        resistance: 'Click where you see resistance: a price above now where it turned down before.', stop: 'You just bought at the last candle. Click where your stop-loss goes.' }[s.kind];
      body.innerHTML = `<p class="sp-tag">📈 Try it on a real chart</p><h3>${esc(ask)}</h3><p class="muted small">${esc(ex.name)} · ${esc(ex.interval)} candles</p><div class="chart sp-chart"></div>`;
      const ch = chart(body.querySelector('.sp-chart')), ser = candles(ch, ex.candles);
      const reveal = r => {
        if (r.failed) { fb(body, null, esc(r.why)); cont(body, a.next, 'Skip'); return; }
        if (r.line) ch.addSeries(LC().LineSeries, { color: '#f5b041', lineWidth: 2, priceLineVisible: false, lastValueVisible: false }).setData(r.line);
        if (r.levels) LC().createSeriesMarkers(ser, r.levels.map(p => ({ time: p.time, position: s.kind === 'resistance' ? 'aboveBar' : 'belowBar', color: '#f5b041', shape: 'circle', text: '' })));
        a.score(r.right); r.right ? snd('right') : snd('wrong');
        fb(body, r.right, (r.right ? '✓ ' : '✗ ') + esc(r.why) + (r.levels ? ' The orange dots mark the turning points.' : ''));
        cont(body, a.next);
      };
      if (s.kind === 'trend') { options(body, ['📈 Up', '↔️ Sideways', '📉 Down'], async (k, b, btns) => { btns.forEach(x => x.disabled = true); const r = await grade(['up', 'sideways', 'down'][k]); b.classList.add(r.right ? 'right' : 'wrong'); reveal(r); }); return; }
      if (s.kind === 'stop') { line(ser, ex.last, '#5b8cff', 'you bought', 1); }
      let pick = null, pl = null, answered = false;
      const row = document.createElement('div'); row.className = 'sp-row';
      row.innerHTML = '<button class="primary" disabled>Check my answer</button> <span class="muted small">Click the chart first (left stick moves the pointer).</span>';
      body.appendChild(row);
      const b = row.querySelector('button');
      ch.subscribeClick(p => {
        if (answered || !p.point) return; const v = ser.coordinateToPrice(p.point.y); if (v == null) return;
        pick = v; if (pl) ser.removePriceLine(pl); pl = line(ser, v, s.kind === 'stop' ? '#ff5c5c' : '#c9a5ff', s.kind === 'stop' ? 'your stop' : 'your pick', 0);
        row.querySelector('span').textContent = `You picked ${price(v)}. Click again to move it.`; b.disabled = false; b.focus();
      });
      b.onclick = async () => { if (pick == null || answered) return; answered = true; b.disabled = true; reveal(await grade(pick)); };
    },
    // "What happens next?": a real past chart stops; you call it; then the hidden candles play out
    async predict(body, s, a) {
      body.innerHTML = '<p class="muted">Loading a real chart…</p>';
      let ex; try { ex = await a.ctx.api(`exercise?kind=predict${s.sym ? '&sym=' + encodeURIComponent(s.sym) : ''}${s.tf ? '&tf=' + s.tf : ''}`); }
      catch (e) { body.innerHTML = `<p class="down">${esc(e.message)}</p>`; cont(body, a.next, 'Skip'); return; }
      body.innerHTML = `<p class="sp-tag">🔮 What happens next?</p><h3>${esc(s.q || 'The chart stops here. Where does price go over the next 20 candles?')}</h3>
        <p class="muted small">${esc(ex.name)} · ${esc(ex.interval)} candles · a real moment from the past</p><div class="chart sp-chart"></div>`;
      const ch = chart(body.querySelector('.sp-chart')), ser = candles(ch, ex.candles);
      line(ser, ex.last, '#8b91a5', 'now', 1);
      options(body, ['📈 Up', '↔️ Sideways', '📉 Down'], async (k, b, btns) => {
        btns.forEach(x => x.disabled = true);
        let r; try { r = await a.ctx.api('exercise/grade', { token: ex.token, answer: ['up', 'sideways', 'down'][k] }); }
        catch (e) { fb(body, null, esc(e.message)); cont(body, a.next, 'Skip'); return; }
        const want = { up: 0, sideways: 1, down: 2 }[r.answer];
        fb(body, null, 'Playing it forward…');
        play(ch, ser, r.future, r.future.length - 1, () => {
          b.classList.add(r.right ? 'right' : 'wrong'); btns[want].classList.add('right');
          a.score(r.right); r.right ? snd('right') : snd('wrong');
          fb(body, r.right, (r.right ? '✓ Good call. ' : '✗ Not this time. ') + esc(r.why));
          const nb = cont(body, a.next);
          const again = document.createElement('button'); again.textContent = 'Another chart'; again.onclick = () => TYPES.predict(body, s, { ...a, score() {} });   // only the first chart counts nb.parentElement.appendChild(again);
        });
      });
    },
    // Replay mission: plan a trade on a real past chart (direction, stop, target), then watch it play out.
    // Scored on following the rules, not on luck. Practice money only.
    async replay(body, s, a) {
      body.innerHTML = '<p class="muted">Loading a real chart…</p>';
      let ex; try { ex = await a.ctx.api(`exercise?kind=replay${s.sym ? '&sym=' + encodeURIComponent(s.sym) : ''}${s.tf ? '&tf=' + s.tf : ''}`); }
      catch (e) { body.innerHTML = `<p class="down">${esc(e.message)}</p>`; cont(body, a.next, 'Skip'); return; }
      const acct = 10000, riskPct = 1, perR = acct * riskPct / 100;
      body.innerHTML = `<p class="sp-tag">🎬 Replay mission · practice money</p><h3 class="sp-q">${esc(s.q || 'Plan a trade on this chart. Then we play it forward.')}</h3>
        <p class="muted small">${esc(ex.name)} · ${esc(ex.interval)} candles · $${acct.toLocaleString()} practice account, risking ${riskPct}% ($${perR}) per trade</p><div class="chart sp-chart"></div><div class="sp-plan"></div>`;
      const ch = chart(body.querySelector('.sp-chart')), ser = candles(ch, ex.candles), q = body.querySelector('.sp-q'), plan = body.querySelector('.sp-plan');
      line(ser, ex.last, '#8b91a5', 'now', 1);
      let side = null, stop = null, rr = null, preview = [];
      const clear = () => { preview.forEach(p => ser.removePriceLine(p)); preview = []; };
      const show = (st, t) => { clear(); fit(ser, [st, t]); if (st != null) preview.push(line(ser, st, '#ff5c5c', 'stop', 0)); if (t != null) preview.push(line(ser, t, '#2ecc71', 'target', 0)); };
      const hover = (btns, fn) => btns.forEach((b, k) => { b.onfocus = b.onmouseenter = () => fn(k); });
      const stepSide = () => {
        q.textContent = 'Step 1 of 3 · Your call: buy, sell, or stay out?'; plan.innerHTML = '';
        options(plan, ['📈 Buy (price goes up)', '📉 Sell (price goes down)', '✋ Stay out'], k => { side = ['buy', 'sell', 'out'][k]; side === 'out' ? playIt() : stepStop(); });
      };
      const stepStop = () => {
        q.textContent = `Step 2 of 3 · Where does your stop go? (you ${side} at ${price(ex.last)})`; plan.innerHTML = '';
        const st = ex.stops[side], labels = ['Tight', 'Past the swing', 'Far away'];
        const btns = options(plan, st.map((p, k) => `${labels[k]} · ${price(p)}`), k => { stop = k; stepTarget(); });
        hover(btns, k => show(st[k]));
        show(st[0]);
      };
      const stepTarget = () => {
        const st = ex.stops[side][stop], risk = Math.abs(ex.last - st), dir = side === 'buy' ? 1 : -1;
        q.textContent = 'Step 3 of 3 · Where do you take profit?'; plan.innerHTML = '';
        const t = [1, 2, 3].map(r => ex.last + dir * risk * r);
        const btns = options(plan, t.map((p, k) => `${k + 1}× risk · ${price(p)} · +$${perR * (k + 1)}`), k => { rr = k + 1; playIt(); });
        hover(btns, k => show(st, t[k]));
        show(st, t[0]);
      };
      const playIt = async () => {
        plan.innerHTML = ''; q.textContent = side === 'out' ? 'You stayed out. Let\'s see what happened…' : 'Playing it forward…';
        let r; try { r = await a.ctx.api('exercise/grade', { token: ex.token, answer: { side, stop, rr } }); } catch (e) { fb(body, false, esc(e.message)); cont(body, a.next); return; }
        if (side !== 'out') { clear(); fit(ser, [r.stop, r.target]); line(ser, r.entry, '#5b8cff', 'entry', 1); line(ser, r.stop, '#ff5c5c', 'stop', 0); line(ser, r.target, '#2ecc71', 'target', 0); }
        play(ch, ser, r.future, side === 'out' ? r.future.length - 1 : Math.min(r.future.length - 1, r.at + 4), () => {
          a.score(r.right); r.right ? snd('right') : snd('wrong');
          const money = Math.round(r.R * perR);
          const res = side === 'out' ? '✋ No trade' : r.outcome === 'target' ? `🎯 Target hit: +${r.R}R = +$${money}` : r.outcome === 'stop' ? `🛑 Stopped out: −1R = −$${perR}` : `⏸ Still open: ${r.R >= 0 ? '+' : ''}${r.R}R = ${money >= 0 ? '+' : '−'}$${Math.abs(money)}`;
          q.textContent = res;
          fb(body, r.right, `<b>${r.right ? 'You followed every rule.' : 'Rule check:'}</b><ul class="sp-rules">${r.rules.map(x => `<li class="${x.ok ? 'ok' : 'no'}">${x.ok ? '✓' : '✗'} ${esc(x.text)}</li>`).join('')}</ul>
            <p class="small">${r.outcome === 'stop' && r.right ? 'A good trade can still lose. Following the rules is what makes you money over many trades.' : r.outcome === 'target' && !r.right ? 'It won this time, but breaking the rules catches up with you over many trades.' : ''}</p>`);
          const nb = cont(body, a.next);
          const again = document.createElement('button'); again.textContent = 'Another chart'; again.onclick = () => TYPES.replay(body, s, { ...a, score() {} }); nb.parentElement.appendChild(again);
        });
      };
      stepSide();
    }
  };
  // simple numeric distractors (common slips: ×10, ÷10, ×2, ÷2, ±1)
  function distractors(x) {
    const c = [x * 10, x / 10, x * 2, x / 2, x + 1, x - 1, x * 3].map(v => num(v, x)).filter(v => v !== x && v > 0 || (x <= 0 && v !== x));
    return shuffle([...new Set(c)]).slice(0, 3);
  }

  // ---------------------------------------------------------------- charts (TradingView Lightweight Charts, Apache-2.0)
  const LC = () => window.LightweightCharts;
  function chart(el) {
    const c = LC().createChart(el, { autoSize: true, layout: { background: { type: 'solid', color: '#160d33' }, textColor: '#8b91a5', attributionLogo: false },
      grid: { vertLines: { color: '#2a1c5c' }, horzLines: { color: '#2a1c5c' } }, timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#4a3a86', rightOffset: 8 },
      rightPriceScale: { borderColor: '#4a3a86' }, crosshair: { mode: 0 } });
    charts.push(c); return c;
  }
  function candles(ch, data) {
    const d = dec(data.length ? data[data.length - 1].close : 1);
    const s = ch.addSeries(LC().CandlestickSeries, { upColor: '#2ecc71', downColor: '#ff5c5c', borderVisible: false, wickUpColor: '#2ecc71', wickDownColor: '#ff5c5c', priceFormat: { type: 'price', precision: d, minMove: Math.pow(10, -d) } });
    s.setData(data); ch.timeScale().fitContent(); return s;
  }
  // keep these prices (stop, target) inside the visible price range
  const fit = (s, prices) => {
    const ps = prices.filter(p => p != null).map(Number);
    s.applyOptions({ autoscaleInfoProvider: orig => { const r = orig(); if (r && r.priceRange && ps.length) { r.priceRange.minValue = Math.min(r.priceRange.minValue, ...ps); r.priceRange.maxValue = Math.max(r.priceRange.maxValue, ...ps); } return r; } });
  };
  const line = (s, p, color, title, style = 2) => s.createPriceLine({ price: Number(p), color, lineWidth: 2, lineStyle: style, axisLabelVisible: true, title });
  function play(ch, ser, fut, upTo, done) {
    let i = 0; stopAnim();
    anim = setInterval(() => {
      if (i > upTo) { clearInterval(anim); anim = null; ch.timeScale().fitContent(); done(); return; }
      ser.update(fut[i++]); ch.timeScale().scrollToRealTime();
    }, 90);
  }

  window.Steps = { run, fromLesson };
})();
