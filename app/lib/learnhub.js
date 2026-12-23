// Orbit's Learn mode.
// Lessons for Trading / Engineering / Science, XP, levels, ranks, combos, a daily goal, a streak with a weekly freeze,
// badges, flashcards that come back (spaced review), chart exercises, the Daily Chart Challenge and a family leaderboard.
// It rewards learning and discipline, never profit.
// Prices for the chart exercises come from Yahoo Finance's public chart data (as the open-source yfinance library uses).
// Files: data\learn\<person>\progress.json, data\learn\my-lessons.json, data\learn\videos.json
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function ({ DATA, PUBLIC, log, notify, people }) {
  const LDIR = path.join(DATA, 'learn');
  const CONTENT = path.join(PUBLIC, 'learn', 'content');
  fs.mkdirSync(LDIR, { recursive: true });
  const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' };
  const now = () => Date.now() / 1000;

  class UserError extends Error {}
  const fail = m => { throw new UserError(m); };

  // ---------------------------------------------------------------- files
  const loadJson = (file, dflt) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return dflt; } };
  function saveJson(file, data, pretty) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, pretty ? 1 : 0));
    fs.renameSync(file + '.tmp', file);
  }
  const lfile = n => path.join(LDIR, n);


  // ---------------------------------------------------------------- learn: levels, ranks, days
  const SUBJECTS = { trading: 'Trading', engineering: 'Engineering', science: 'Science' };
  const RANKS = {
    trading: ['Rookie', 'Pip Hunter', 'Chart Reader', 'Risk Manager', 'Strategist', 'Market Wizard'],
    engineering: ['Rookie', 'Tinkerer', 'Builder', 'Designer', 'Engineer', 'Chief Engineer'],
    science: ['Rookie', 'Curious Mind', 'Lab Assistant', 'Researcher', 'Scientist', 'Professor'],
  };
  const RANK_XP = [0, 150, 400, 900, 1800, 3500];
  const GOALS = [30, 50, 100];
  const BOXES = [1, 3, 7, 14, 30];   // days until a flashcard comes back, by how many times in a row you knew it

  function levelOf(xp) { let lv = 1; while (xp >= 50 * (lv + 1) * lv) lv++; return lv; }    // 0, 100, 300, 600, 1000…
  const levelSpan = lv => [50 * lv * (lv - 1), 50 * (lv + 1) * lv];
  function rankOf(subject, xp) {
    const names = RANKS[subject] || RANKS.science;
    let i = 0; RANK_XP.forEach((need, k) => { if (xp >= need) i = k; });
    return names[i];
  }
  const slug = who => String(who || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'guest';
  const pad2 = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const day = t => ymd(new Date(((t || now()) - 4 * 3600) * 1000));     // a learning day ends at 4 am
  const dateOf = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const secsOf = s => dateOf(s).getTime() / 1000;
  function weekOf(s) {         // like Python's %Y-%W: weeks start on Monday
    const d = dateOf(s), jan1 = new Date(d.getFullYear(), 0, 1);
    const yday = Math.round((d - jan1) / 86400000), wd = (d.getDay() + 6) % 7;
    return `${d.getFullYear()}-${pad2(Math.floor((yday + 7 - wd) / 7))}`;
  }
  const title = s => String(s).replace(/(^|[-\s])([a-z])/g, (m, a, b) => a + b.toUpperCase());

  // These can't be earned any more; people who have one keep it
  const RETIRED = new Set(['own-lesson', 'disciplined', 'mission-1']);
  // id, title, description, icon, test(progress, stats)
  const BADGES = [
    ['first-step', 'First step', 'Finish your first lesson', '👣', (p, s) => s.lessons >= 1],
    ['five-lessons', 'Getting going', 'Finish 5 lessons', '📘', (p, s) => s.lessons >= 5],
    ['ten-lessons', 'Bookworm', 'Finish 10 lessons', '📚', (p, s) => s.lessons >= 10],
    ['twentyfive-lessons', 'Scholar', 'Finish 25 lessons', '🎓', (p, s) => s.lessons >= 25],
    ['fifty-lessons', 'Professor', 'Finish 50 lessons', '🧠', (p, s) => s.lessons >= 50],
    ['combo-3', 'On a roll', '3 right answers in a row', '🔥', p => p.best_combo >= 3],
    ['combo-5', 'Hot streak', '5 right answers in a row', '⚡', p => p.best_combo >= 5],
    ['combo-10', 'Unstoppable', '10 right answers in a row', '🌟', p => p.best_combo >= 10],
    ['perfect-quiz', 'Perfect', 'Every quiz question right in a lesson', '💯', (p, s) => s.perfect >= 1],
    ['perfect-5', 'Sharpshooter', '5 perfect lessons', '🎯', (p, s) => s.perfect >= 5],
    ['streak-3', 'Habit forming', '3-day learning streak', '📅', p => p.streak.best >= 3],
    ['streak-7', 'One week', '7-day learning streak', '🗓️', p => p.streak.best >= 7],
    ['streak-30', 'Dedicated', '30-day learning streak', '🏅', p => p.streak.best >= 30],
    ['goal-1', 'Goal!', 'Hit your daily goal', '✅', (p, s) => s.goals >= 1],
    ['goal-10', 'Consistent', 'Hit your daily goal on 10 days', '📈', (p, s) => s.goals >= 10],
    ['level-5', 'Level 5', 'Reach level 5', '⭐', p => levelOf(p.xp) >= 5],
    ['level-10', 'Level 10', 'Reach level 10', '🌠', p => levelOf(p.xp) >= 10],
    ['boss-1', 'Boss beaten', 'Pass a unit boss test', '🐉', (p, s) => s.bosses >= 1],
    ['boss-5', 'Boss slayer', 'Pass 5 boss tests', '⚔️', (p, s) => s.bosses >= 5],
    ['cards-50', 'Memory', 'Review 50 flashcards', '🃏', (p, s) => s.cards >= 50],
    ['sim-5', 'Hands on', 'Solve 5 simulations', '🔧', (p, s) => s.sims >= 5],
    ['chart-1', 'Chart challenger', 'Play the Daily Chart Challenge', '📊', (p, s) => s.challenges >= 1],
    ['chart-perfect', 'Chart master', '5 of 5 in a Daily Chart Challenge', '🏆', p => (p.challenge.best_right || 0) >= 5],
    ['chart-7', 'Chart regular', 'Play the Daily Chart Challenge on 7 days', '🗞️', (p, s) => s.challenges >= 7],
    ['trader', 'Trading student', 'Reach Chart Reader in Trading', '💹', p => (p.subj_xp.trading || 0) >= RANK_XP[2]],
    ['engineer', 'Engineering student', 'Reach Builder in Engineering', '⚙️', p => (p.subj_xp.engineering || 0) >= RANK_XP[2]],
    ['scientist', 'Science student', 'Reach Lab Assistant in Science', '🔬', p => (p.subj_xp.science || 0) >= RANK_XP[2]],
    ['all-rounder', 'All-rounder', 'Earn XP in all three subjects', '🌍', p => Object.keys(SUBJECTS).every(k => (p.subj_xp[k] || 0) > 0)],
    ['disciplined', 'Disciplined', 'Practice account discipline score of 80+', '🛡️', p => (p.discipline_best || 0) >= 80],
    ['mission-1', 'Mission done', 'Finish a weekly practice mission', '🎖️', (p, s) => s.missions >= 1],
    ['own-lesson', 'Curious', 'Had a lesson made for you', '✨', (p, s) => s.made >= 1],
    ['night-owl', 'Night owl', 'Learn something after 10 pm', '🦉', (p, s) => (s.night || 0) >= 1],
    ['early-bird', 'Early bird', 'Learn something before 8 am', '🐦', (p, s) => (s.early || 0) >= 1],
  ];

  class Progress {
    constructor(who) {
      this.who = who;
      this.file = path.join(LDIR, slug(who), 'progress.json');
      const p = loadJson(this.file, {}) || {};
      const base = { done: {}, quiz: {}, cards: {}, exercises: {}, xp: 0, subj_xp: {}, days: {}, goal: 50,
        streak: { days: 0, last: '', best: 0 }, freeze: { left: 1, week: '', used: [] }, combo: 0, best_combo: 0, badges: {},
        challenge: { best: 0, best_right: 0, days: {} }, stats: {}, bosses: {}, sims: {}, missions: {}, reminded: '' };
      for (const [k, v] of Object.entries(base)) if (p[k] === undefined) p[k] = JSON.parse(JSON.stringify(v));
      if (p.streak && p.streak.best === undefined) p.streak.best = p.streak.days || 0;
      if (p.xp && !Object.keys(p.subj_xp).length) p.subj_xp = { trading: p.xp };
      this.p = p;
    }
    save() { saveJson(this.file, this.p); }
    // brings the streak up to today: a single missed day uses this week's streak freeze
    roll() {
      const p = this.p, s = p.streak, today = day(), wk = weekOf(today);
      if (p.freeze.week !== wk) { p.freeze.week = wk; p.freeze.left = 1; }
      if (s.last && s.last !== today) {
        const gap = Math.round((secsOf(today) - secsOf(s.last)) / 86400);
        if (gap === 2 && p.freeze.left > 0) {
          const missed = day(now() - 86400);
          p.freeze.left -= 1; p.freeze.used.push(missed); s.last = missed;
        } else if (gap > 1) s.days = 0;
      }
    }
    touch(ev) {
      this.roll();
      const s = this.p.streak, today = day();
      if (s.last !== today) {
        s.days = s.last === day(now() - 86400) ? s.days + 1 : 1;
        s.last = today; s.best = Math.max(s.best, s.days);
        if (s.days > 1) ev.push({ type: 'streak', days: s.days });
      }
    }
    stat(k, n = 1) { this.p.stats[k] = (this.p.stats[k] || 0) + n; }
    addXp(n, subject, ev, combo) {
      const p = this.p;
      let mult = 1;
      if (combo) mult = p.combo >= 5 ? 3 : p.combo >= 3 ? 2 : 1;
      n = Math.trunc(n * mult);
      const beforeLv = levelOf(p.xp), beforeRank = rankOf(subject, p.subj_xp[subject] || 0), today = day(), beforeDay = p.days[today] || 0;
      p.xp += n; p.subj_xp[subject] = (p.subj_xp[subject] || 0) + n; p.days[today] = beforeDay + n;
      ev.push({ type: 'xp', amount: n, mult, combo: combo ? p.combo : 0 });
      const lv = levelOf(p.xp);
      if (lv > beforeLv) ev.push({ type: 'level', level: lv });
      const rk = rankOf(subject, p.subj_xp[subject]);
      if (rk !== beforeRank) ev.push({ type: 'rank', subject, rank: rk });
      if (beforeDay < p.goal && p.goal <= p.days[today]) { this.stat('goals'); ev.push({ type: 'goal', goal: p.goal }); }
      const h = new Date().getHours();
      if (h >= 22) p.stats.night = 1;
      if (h < 8) p.stats.early = 1;
    }
    badges(ev) {
      const p = this.p;
      const st = { lessons: Object.keys(p.done).length, perfect: p.stats.perfect || 0, goals: p.stats.goals || 0, bosses: Object.keys(p.bosses).length,
        cards: p.stats.cards || 0, sims: Object.keys(p.sims).length, challenges: Object.keys(p.challenge.days).length, missions: Object.keys(p.missions).length,
        made: p.stats.made || 0, night: p.stats.night || 0, early: p.stats.early || 0 };
      for (const [id, t, desc, icon, test] of BADGES) {
        if (p.badges[id]) continue;
        let ok = false; try { ok = test(p, st); } catch {}
        if (ok) { p.badges[id] = now(); ev.push({ type: 'badge', id, title: t, desc, icon }); }
      }
    }
    // kind: done / quiz / exercise / card / sim / boss / goal
    record(kind, lesson, item, right, subject, extra) {
      subject = SUBJECTS[subject] ? subject : 'trading';
      const ev = [], p = this.p;
      this.touch(ev);
      if (kind === 'goal') p.goal = GOALS.includes(parseInt(extra, 10)) ? parseInt(extra, 10) : 50;
      else if (kind === 'done') {
        const first = !p.done[lesson];
        p.done[lesson] = now();
        if (first) {
          this.addXp(50, subject, ev);
          const qs = p.quiz[lesson] || {};
          if (Object.keys(qs).length && Object.values(qs).every(v => v.first !== undefined ? v.first : v.right)) {
            this.stat('perfect'); this.addXp(20, subject, ev); ev.push({ type: 'perfect' });
          }
        }
      } else if (kind === 'quiz' || kind === 'exercise' || kind === 'sim') {
        p.combo = right ? p.combo + 1 : 0;
        p.best_combo = Math.max(p.best_combo, p.combo);
        if (kind === 'quiz') {
          const q = p.quiz[lesson] = p.quiz[lesson] || {}, prev = q[String(item)];
          q[String(item)] = { right: !!right, at: now(), first: prev ? prev.first : !!right };
          this.addXp(right ? 10 : 2, subject, ev, !!right);
        } else if (kind === 'exercise') {
          const e = p.exercises[lesson] = p.exercises[lesson] || { tries: 0, right: 0 };
          e.tries += 1; e.right += right ? 1 : 0;
          this.addXp(right ? 15 : 3, subject, ev, !!right);
        } else {
          if (right) p.sims[`${lesson}|${item}`] = now();
          this.addXp(right ? 15 : 2, subject, ev, !!right);
        }
      } else if (kind === 'card') {
        const key = `${lesson}|${item}`, c = p.cards[key] || { box: 0 };
        c.box = right ? Math.min(c.box + 1, BOXES.length - 1) : 0;
        c.due = right ? now() + BOXES[c.box] * 86400 : now() + 600;
        c.seen = now(); c.subject = subject;
        p.cards[key] = c;
        this.stat('cards'); this.addXp(right ? 5 : 1, subject, ev);
      } else if (kind === 'boss') {
        if (right && !p.bosses[lesson]) { p.bosses[lesson] = now(); this.addXp(100, subject, ev); ev.push({ type: 'boss', unit: lesson }); }
        else if (!right) ev.push({ type: 'boss-failed', unit: lesson });
      } else fail('Unknown kind of progress.');
      this.badges(ev);
      this.save();
      return { ...this.view(), events: ev };
    }
    challengeDone(score, right) {
      const ev = [], p = this.p, c = p.challenge, today = day();
      this.touch(ev);
      const firstToday = !(today in c.days);
      if (score > c.best) { if (c.best) ev.push({ type: 'best', score, old: c.best }); c.best = score; }
      c.best_right = Math.max(c.best_right || 0, right);
      c.days[today] = Math.max(c.days[today] || 0, score);
      if (firstToday) this.addXp(10 * right + (right === 5 ? 20 : 0), 'trading', ev);
      this.badges(ev);
      this.save();
      return { ...this.view(), events: ev };
    }
    view() {
      this.roll();
      const p = this.p, lv = levelOf(p.xp), [lo, hi] = levelSpan(lv), today = day(), t = now();
      const week = Object.entries(p.days).reduce((a, [d, v]) => a + (t - secsOf(d) < 7 * 86400 ? v : 0), 0);
      const due = Object.values(p.cards).filter(c => (c.due || 0) <= t).length;
      const ranks = {};
      for (const k of Object.keys(SUBJECTS)) {
        const xp = p.subj_xp[k] || 0;
        ranks[k] = { name: rankOf(k, xp), xp, next: RANK_XP.find(n => n > xp) ?? null, ladder: RANKS[k] };
      }
      return { ...p, who: this.who, now: t, level: lv, level_from: lo, level_to: hi, today: p.days[today] || 0, week, due, ranks,
        badge_list: BADGES.filter(b => !RETIRED.has(b[0]) || p.badges[b[0]]).map(b => ({ id: b[0], title: b[1], desc: b[2], icon: b[3], got: p.badges[b[0]] || null })) };
    }
  }

  const all = {};
  const ownerName = () => { const c = people.current && people.current(); return (c && (c.voice || c.name)) || 'Guest'; };
  function person(who) {
    who = (String(who || '').trim() || ownerName()).slice(0, 30);
    if (['unknown', 'guest'].includes(who.toLowerCase())) who = 'Guest';
    const key = slug(who);
    if (!all[key]) all[key] = new Progress(who);
    return all[key];
  }
  function names() {
    try { return fs.readdirSync(LDIR).filter(d => fs.existsSync(path.join(LDIR, d, 'progress.json'))).sort(); } catch { return []; }
  }
  function leaderboard() {
    const rows = [];
    for (const key of names()) {
      if (key === 'guest' || key.startsWith('test-')) continue;
      const v = person(all[key] ? all[key].who : title(key)).view();
      rows.push({ who: v.who, week: v.week, xp: v.xp, level: v.level, streak: v.streak.days, badges: Object.keys(v.badges).length, challenge: v.challenge.days[day()] || 0 });
    }
    return rows.sort((a, b) => b.week - a.week || b.xp - a.xp);
  }


  // ---------------------------------------------------------------- markets and prices
  const MARKETS = {
    'EURUSD=X': { name: 'EUR/USD', kind: 'forex', lev: 30, pip: 0.0001 },
    'GBPUSD=X': { name: 'GBP/USD', kind: 'forex', lev: 30, pip: 0.0001 },
    'AUDUSD=X': { name: 'AUD/USD', kind: 'forex', lev: 30, pip: 0.0001 },
    'USDJPY=X': { name: 'USD/JPY', kind: 'forex', lev: 30, pip: 0.01, quote: 'JPY' },
    'GC=F': { name: 'Gold (per oz)', kind: 'metal', lev: 20, pip: 0.1 },
    'SI=F': { name: 'Silver (per oz)', kind: 'metal', lev: 10, pip: 0.01 },
    'BTC-USD': { name: 'Bitcoin', kind: 'crypto', lev: 2 },
    'ETH-USD': { name: 'Ethereum', kind: 'crypto', lev: 2 },
    'SOL-USD': { name: 'Solana', kind: 'crypto', lev: 2 },
    'SPY': { name: 'S&P 500 ETF', kind: 'stock', lev: 1 },
    'AAPL': { name: 'Apple', kind: 'stock', lev: 1 },
    'NVDA': { name: 'Nvidia', kind: 'stock', lev: 1 },
    'TSLA': { name: 'Tesla', kind: 'stock', lev: 1 },
    'MSFT': { name: 'Microsoft', kind: 'stock', lev: 1 },
  };
  const ALIASES = { bitcoin: 'BTC-USD', btc: 'BTC-USD', ethereum: 'ETH-USD', eth: 'ETH-USD', ether: 'ETH-USD', solana: 'SOL-USD', sol: 'SOL-USD',
    gold: 'GC=F', xau: 'GC=F', xauusd: 'GC=F', 'xau usd': 'GC=F', silver: 'SI=F', xag: 'SI=F', euro: 'EURUSD=X', 'eur usd': 'EURUSD=X', eurusd: 'EURUSD=X', 'euro dollar': 'EURUSD=X',
    pound: 'GBPUSD=X', cable: 'GBPUSD=X', 'gbp usd': 'GBPUSD=X', gbpusd: 'GBPUSD=X', aussie: 'AUDUSD=X', 'aud usd': 'AUDUSD=X', audusd: 'AUDUSD=X',
    yen: 'USDJPY=X', 'dollar yen': 'USDJPY=X', 'usd jpy': 'USDJPY=X', usdjpy: 'USDJPY=X', 's and p': 'SPY', 's&p': 'SPY', 's&p 500': 'SPY', 'sp500': 'SPY', spy: 'SPY',
    apple: 'AAPL', aapl: 'AAPL', nvidia: 'NVDA', nvda: 'NVDA', tesla: 'TSLA', tsla: 'TSLA', microsoft: 'MSFT', msft: 'MSFT' };
  const INTERVALS = { '5m': '5d', '15m': '30d', '1h': '180d', '4h': '730d', '1d': '5y', '1wk': '10y' };
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function findSymbol(text, loose) {
    let t = String(text).toLowerCase().replace(/[^a-z0-9&= -]/g, ' ').replace(/\s+/g, ' ').trim();
    if (MARKETS[t.toUpperCase()]) return t.toUpperCase();
    for (const k of Object.keys(ALIASES).sort((a, b) => b.length - a.length))
      if (new RegExp('(^|\\s)' + reEsc(k) + '($|\\s)').test(t)) return ALIASES[k];
    return !loose && /^[a-z]{1,5}$/.test(t) ? t.toUpperCase() : null;       // a stock ticker
  }

  const cache = new Map();
  async function yget(url, ttl) {
    const hit = cache.get(url);
    if (hit && now() - hit[0] < ttl) return hit[1];
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
    if (!r.ok) fail(`The price service answered ${r.status}. Try again in a moment.`);
    const data = await r.json();
    cache.set(url, [now(), data]);
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return data;
  }
  function merge(rows, secs) {
    const out = [];
    for (const r of rows) {
      const b = r.time - r.time % secs, o = out[out.length - 1];
      if (o && o.time === b) { o.high = Math.max(o.high, r.high); o.low = Math.min(o.low, r.low); o.close = r.close; }
      else out.push({ ...r, time: b });
    }
    return out;
  }
  // [{time, open, high, low, close}] oldest first. 4h candles are built from 1h ones. Prices run about 10 minutes late.
  async function candles(sym, interval = '1h', rng) {
    const base = interval === '4h' ? '1h' : interval;
    rng = rng || INTERVALS[interval] || '180d';
    if (base === '1h' && (rng === '730d' || rng === '5y')) rng = '730d';
    const d = await yget(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${base}&range=${rng}&includePrePost=false`, ['5m', '15m', '1h'].includes(base) ? 60 : 900);
    const res = (d.chart && d.chart.result) || [];
    if (!res.length || !res[0].timestamp) fail(`No price data for ${sym}.`);
    const q = res[0].indicators.quote[0], out = [];
    res[0].timestamp.forEach((t, i) => {
      const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
      if ([o, h, l, c].some(x => x == null)) return;
      out.push({ time: Math.trunc(t), open: o, high: h, low: l, close: c });
    });
    return interval === '4h' ? merge(out, 4 * 3600) : out;
  }
  async function quote(sym) {
    const d = await yget(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`, 20);
    const res = (d.chart && d.chart.result) || [];
    if (!res.length) fail(`No price for ${sym}.`);
    const m = res[0].meta, price = m.regularMarketPrice, prev = m.chartPreviousClose || m.previousClose, info = MARKETS[sym] || {};
    return { symbol: sym, name: info.name || m.shortName || sym, kind: info.kind || 'stock', price, prev, change: price && prev ? (price - prev) / prev * 100 : 0,
      currency: m.currency || 'USD', time: m.regularMarketTime };
  }
  const quotes = syms => Promise.all(syms.map(s => quote(s).catch(e => ({ symbol: s, name: (MARKETS[s] || {}).name || s, error: e.message }))));

  // ---------------------------------------------------------------- indicators
  function ema(v, n) { const out = Array(v.length).fill(null), k = 2 / (n + 1); let e = null; v.forEach((x, i) => { e = e === null ? x : x * k + e * (1 - k); if (i >= n - 1) out[i] = e; }); return out; }
  function atr(c, n = 14) {
    const tr = c.map((x, i) => i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close)));
    return ema(tr, n);
  }
  function pivots(c, k) {
    const highs = [], lows = [];
    for (let i = k; i < c.length - k; i++) {
      const w = c.slice(i - k, i + k + 1);
      if (c[i].high === Math.max(...w.map(x => x.high))) highs.push({ time: c[i].time, value: c[i].high });
      if (c[i].low === Math.min(...w.map(x => x.low))) lows.push({ time: c[i].time, value: c[i].low });
    }
    return { highs, lows };
  }
  const fmt = x => { if (x == null) return '-'; x = +x; const a = Math.abs(x); return a >= 100 ? x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : a >= 1 ? x.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : x.toFixed(5); };

  // ---------------------------------------------------------------- lessons, videos, chart exercises
  function course() {
    const c = loadJson(path.join(CONTENT, 'trading-course.json'), null);
    if (!c) fail('The trading course is missing.');
    const mine = (loadJson(lfile('my-lessons.json'), []) || []).filter(x => (x.subject || 'trading') === 'trading');
    if (mine.length) c.tracks.push({ id: 'mine', title: 'My lessons', icon: '✨', blurb: 'Lessons made for you earlier.', lessons: mine });
    return c;
  }
  function subject(sid) {
    if (sid === 'trading') { const c = course(); return { id: 'trading', title: 'Trading', units: c.tracks.map(t => ({ id: t.id, title: t.title, icon: t.icon || '', blurb: t.blurb || '', lessons: t.lessons })) }; }
    if (!SUBJECTS[sid]) fail('No such subject.');
    const c = loadJson(path.join(CONTENT, sid + '.json'), null);
    if (!c) fail('That subject is missing.');
    const mine = (loadJson(lfile('my-lessons.json'), []) || []).filter(x => x.subject === sid);
    if (mine.length) c.units.push({ id: 'mine', title: 'My lessons', icon: '✨', blurb: 'Lessons made for you earlier.', lessons: mine });
    return c;
  }
  function deleteLesson(id) { saveJson(lfile('my-lessons.json'), (loadJson(lfile('my-lessons.json'), []) || []).filter(x => x.id !== id), true); return { ok: true }; }
  // the first YouTube result for a lesson's video search (cached)
  async function findVideo(q) {
    const vids = loadJson(lfile('videos.json'), {}) || {};
    if (vids[q]) return vids[q];
    const r = await fetch('https://www.youtube.com/results?search_query=' + encodeURIComponent(q), { headers: { ...UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(15000) });
    const html = await r.text();
    const m = /"videoRenderer":\{"videoId":"([\w-]{11})"[\s\S]{0,1500}?"title":\{"runs":\[\{"text":"(.*?)"\}/.exec(html);
    if (!m) return null;
    const found = { id: m[1], title: JSON.parse('"' + m[2] + '"') };
    const ch = /"ownerText":\{"runs":\[\{"text":"(.*?)"/.exec(html.slice(m.index + m[0].length, m.index + m[0].length + 4000));
    if (ch) found.channel = JSON.parse('"' + ch[1] + '"');
    vids[q] = found; saveJson(lfile('videos.json'), vids, true);
    return found;
  }

  function rng(seed) {        // small seeded random numbers (mulberry32), so the Daily Chart Challenge is the same for everyone
    let a = (Number(seed) % 4294967296) >>> 0 || 0x9e3779b9;
    const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return { random: next, uniform: (x, y) => x + (y - x) * next(), randint: (x, y) => x + Math.floor(next() * (y - x + 1)), choice: arr => arr[Math.floor(next() * arr.length)] };
  }
  const round = (x, n = 0) => { const f = 10 ** n; return Math.round(x * f) / f; };
  const comma = x => Number(x).toLocaleString('en-US', { maximumFractionDigits: 10 });
  const signed = x => (x > 0 ? '+' : '') + x;

  // "What happens next?" and the replay mission: a real past chart, with the candles that came after it kept here
  // until the answer is in (so they can't be peeked at), then played forward on the page.
  async function makeReplay(kind, sym, interval, r) {
    sym = sym || r.choice(['GC=F', 'GC=F', 'EURUSD=X', 'GBPUSD=X', 'BTC-USD', 'USDJPY=X']);
    const c = await candles(sym, interval), n = 90, ahead = kind === 'predict' ? 20 : 40;
    if (c.length < n + ahead + 20) fail('Not enough price history for this exercise.');
    const end = r.randint(n + 15, c.length - ahead), w = c.slice(end - n, end), fut = c.slice(end, end + ahead);
    const a = atr(w, 14).filter(x => x != null), recent = a.slice(-20), vol = recent.reduce((s, x) => s + x, 0) / recent.length;
    const last = w[w.length - 1].close;
    const closes = w.map(x => x.close), len = closes.length, mx = (len - 1) / 2, my = closes.reduce((s, x) => s + x, 0) / len;
    let num = 0, den = 0; closes.forEach((y, x) => { num += (x - mx) * (y - my); den += (x - mx) ** 2; });
    const before = num / den * len / vol, trend = before > 4 ? 'up' : before < -4 ? 'down' : 'sideways';
    const ex = { kind, symbol: sym, name: (MARKETS[sym] || {}).name || sym, interval, candles: w, atr: vol, last, future: fut, trend };
    if (kind === 'predict') {
      const move = (fut[fut.length - 1].close - last) / vol;
      ex.answer = move > 2 ? 'up' : move < -2 ? 'down' : 'sideways';
      ex.why = `Over the next ${fut.length} candles price moved about ${Math.abs(move).toFixed(1)} times its normal candle size ${move >= 0 ? 'up' : 'down'}` +
        (ex.answer === 'sideways' ? ', which is going nowhere much.' : '.') +
        ` Before that the chart was ${trend === 'sideways' ? 'going sideways' : trend === 'up' ? 'in an uptrend' : 'in a downtrend'}. ` +
        (trend !== 'sideways' && trend === ex.answer ? 'The trend carried on, which is what trends usually do.' :
          trend !== 'sideways' && ex.answer !== 'sideways' ? 'This time the trend turned: no setup wins every time, which is why every trade needs a stop.' :
          'Nobody can call every chart: the skill is having a plan for both ways.');
      return ex;
    }
    // replay mission: three stops on each side to choose from (too tight, just past the swing, much too far)
    const piv = pivots(w, 3), since = w[Math.max(0, len - 40)].time;
    const lows = piv.lows.filter(p => p.value < last - 0.3 * vol && p.time >= since), highs = piv.highs.filter(p => p.value > last + 0.3 * vol && p.time >= since);
    const swingLow = lows.length ? Math.max(...lows.map(p => p.value)) : last - 1.5 * vol;
    const swingHigh = highs.length ? Math.min(...highs.map(p => p.value)) : last + 1.5 * vol;
    const bs = swingLow - 0.3 * vol, ss = swingHigh + 0.3 * vol;
    ex.swing = { buy: swingLow, sell: swingHigh };
    ex.stops = { buy: [last - 0.35 * vol, bs, bs - 3 * vol], sell: [last + 0.35 * vol, ss, ss + 3 * vol] };
    return ex;
  }
  function gradeReplay(ex, answer) {
    const fut = ex.future;
    if (ex.kind === 'predict') return { right: answer === ex.answer, answer: ex.answer, why: ex.why, future: fut };
    const a = answer || {}, side = a.side, trend = ex.trend;
    if (side === 'out') {
      const right = trend === 'sideways';
      return { right, outcome: 'out', R: 0, at: fut.length - 1, future: fut, trend,
        rules: [{ ok: right, text: right ? 'Staying out of a choppy, sideways chart is a fine call: no clear trend, no trade.' : `The chart was in a clear ${trend}trend, so a ${trend === 'up' ? 'buy' : 'sell'} with the trend was the setup to look for.` }] };
    }
    if (side !== 'buy' && side !== 'sell') fail('Pick Buy, Sell or Stay out.');
    const k = [0, 1, 2].includes(+a.stop) ? +a.stop : 1, rr = [1, 2, 3].includes(+a.rr) ? +a.rr : 2, dir = side === 'buy' ? 1 : -1;
    const entry = ex.last, stop = ex.stops[side][k], risk = Math.abs(entry - stop), target = entry + dir * risk * rr;
    let outcome = 'open', at = fut.length - 1, R = 0;
    for (let i = 0; i < fut.length; i++) {
      const x = fut[i], hitStop = dir > 0 ? x.low <= stop : x.high >= stop, hitTarget = dir > 0 ? x.high >= target : x.low <= target;
      if (hitStop) { outcome = 'stop'; at = i; R = -1; break; }          // both in one candle: count the stop (the careful way)
      if (hitTarget) { outcome = 'target'; at = i; R = rr; break; }
    }
    if (outcome === 'open') R = round((fut[at].close - entry) * dir / risk, 2);
    const withTrend = trend === 'sideways' || (trend === 'up') === (side === 'buy');
    const rules = [
      { ok: withTrend, text: withTrend ? (trend === 'sideways' ? 'No clear trend either way, so the direction was your call.' : `You traded with the ${trend}trend.`) : `You traded against the ${trend}trend. Beginners do best trading with it.` },
      { ok: k === 1, text: k === 1 ? `Stop just past the recent swing ${side === 'buy' ? 'low' : 'high'} (${fmt(ex.swing[side])}): only broken if the idea is wrong.` :
        k === 0 ? 'Stop too tight: inside normal wiggles, so it gets hit even when the idea is right.' : 'Stop much too far: a big loss when wrong, and it forces a tiny size.' },
      { ok: rr >= 2, text: rr >= 2 ? `Target ${rr}× your risk: one win pays for ${rr} losses.` : 'Target only 1× the risk: you need to win more than half your trades just to break even.' }
    ];
    return { right: rules.every(x => x.ok), outcome, R, at, future: fut, entry, stop, target, trend, rules };
  }

  async function makeExercise(kind, sym, interval = '1h', seed = null) {
    const r = rng(seed == null ? crypto.randomInt(1e9) : seed);
    if (kind.startsWith('calc')) return calcExercise(kind, r);
    if (kind === 'predict' || kind === 'replay') return makeReplay(kind, sym, interval, r);
    if (!['trend', 'support', 'resistance', 'stop'].includes(kind)) fail('Unknown exercise.');
    sym = sym || r.choice(['EURUSD=X', 'GBPUSD=X', 'GC=F', 'BTC-USD', 'AAPL', 'USDJPY=X']);
    const c = await candles(sym, interval), n = kind !== 'trend' ? 120 : 70;
    if (c.length < n + 20) fail('Not enough price history for this exercise.');
    const end = r.randint(n + 15, c.length), w = c.slice(end - n, end);       // a random stretch of the past: a real chart, not just today's
    const a = atr(w, 14).filter(x => x != null), last20 = a.slice(-20), vol = last20.reduce((s, x) => s + x, 0) / last20.length;
    const ex = { kind, symbol: sym, name: (MARKETS[sym] || {}).name || sym, interval, candles: w, atr: vol };
    if (kind === 'trend') {
      const closes = w.map(x => x.close), len = closes.length, mx = (len - 1) / 2, my = closes.reduce((s, x) => s + x, 0) / len;
      let num = 0, den = 0; closes.forEach((y, x) => { num += (x - mx) * (y - my); den += (x - mx) ** 2; });
      const slope = num / den, move = slope * len / vol;
      ex.answer = move > 4 ? 'up' : move < -4 ? 'down' : 'sideways';
      ex.line = [{ time: w[0].time, value: my - slope * mx }, { time: w[len - 1].time, value: my + slope * (len - 1 - mx) }];
      ex.why = `Over these ${len} candles price moved about ${Math.abs(move).toFixed(1)} times its normal candle size ${move > 0 ? 'up' : 'down'} overall. ` +
        { up: 'Higher highs and higher lows: an uptrend.', down: 'Lower highs and lower lows: a downtrend.', sideways: 'No clear direction: it is ranging sideways between a ceiling and a floor.' }[ex.answer];
    } else {
      const piv = pivots(w, 4), last = w[w.length - 1].close;
      let levels;
      if (kind === 'support') levels = piv.lows.filter(p => p.value < last);
      else if (kind === 'resistance') levels = piv.highs.filter(p => p.value > last);
      else levels = piv.lows.filter(p => p.value < last - 0.3 * vol && last - p.value <= 3 * vol && p.time >= w[w.length - 50].time);   // a stop for a buy at the last close
      if (!levels.length) {
        if ((seed || 0) % 1000 > 990) fail("Couldn't find a good chart for this one. Try again.");
        return makeExercise(kind, null, interval, (seed || crypto.randomInt(1e9)) + 1);
      }
      ex.levels = levels; ex.last = last;
    }
    return ex;
  }
  function grade(ex, answer) {
    const k = ex.kind, vol = ex.atr || 0;
    if (k === 'predict' || k === 'replay') return gradeReplay(ex, answer);
    if (k === 'trend') return { right: answer === ex.answer, answer: ex.answer, why: ex.why, line: ex.line };
    if (k.startsWith('calc')) {
      const v = parseFloat(String(answer).replace(/[,$]/g, ''));
      if (isNaN(v)) return { right: false, answer: ex.answer, why: 'Type a number. ' + ex.why };
      return { right: Math.abs(v - ex.answer) <= Math.max(Math.abs(ex.answer) * (ex.tol || 0.02), ex.abs || 0, 1e-9), answer: ex.answer, why: ex.why };
    }
    const price = parseFloat(answer);
    if (isNaN(price)) fail('Click on the chart to answer.');
    const lv = ex.levels, near = lv.reduce((b, p) => Math.abs(p.value - price) < Math.abs(b.value - price) ? p : b, lv[0]);
    if (k === 'support' || k === 'resistance') {
      const right = Math.abs(near.value - price) <= 0.8 * vol && (k === 'support' ? price < ex.last : price > ex.last);
      return { right, levels: lv, why: `${k === 'support' ? 'Support' : 'Resistance'} is where price turned ${k === 'support' ? 'up' : 'down'} before. The marked swing ${k === 'support' ? 'lows' : 'highs'} show those turning points; the closest one to your click is at ${fmt(near.value)}.` };
    }
    // stop-loss for a buy at the last close: just below the nearest swing low under it, not miles away
    const recent = Math.max(...lv.map(p => p.value)), dist = vol ? (ex.last - price) / vol : 0;
    const right = recent - 1.5 * vol <= price && price < recent;
    let why;
    if (price >= ex.last) why = 'A stop-loss for a buy has to be below the price you bought at.';
    else if (price >= recent) why = `Too tight: it's above the nearest swing low (${fmt(recent)}), so normal wiggles could knock you out. Put it just below that low.`;
    else if (!right) why = `Too far: that risks ${dist.toFixed(1)} times the normal candle size. Just below the nearest swing low (${fmt(recent)}) is enough, and lets you trade a bigger size for the same risk.`;
    else why = `Good: just below the nearest swing low (${fmt(recent)}), about ${dist.toFixed(1)} candle-sizes from your entry. If price breaks that low, the reason for the trade is gone.`;
    return { right, levels: lv, why, swing: recent };
  }
  const money = n => (n < 0 ? '-$' : '$') + (Number.isInteger(n) ? comma(Math.abs(n)) : Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));      // -$12.50, not $-12.5
  function calcExercise(kind, r) {
    if (kind === 'calc-pips') {
      const pair = r.choice([['EUR/USD', 0.0001, 4], ['GBP/USD', 0.0001, 4], ['USD/JPY', 0.01, 2]]);
      const a = round(pair[1] < 0.01 ? r.uniform(1.05, 1.35) : r.uniform(140, 160), pair[2] + 1), pips = r.randint(12, 140);
      const b = round(a + pips * pair[1] * r.choice([1, -1]), pair[2] + 1), ans = round(Math.abs(b - a) / pair[1], 1);
      return { kind, question: `${pair[0]} moved from ${a} to ${b}. How many pips is that?`, answer: ans, tol: 0.03, why: `Pips = price difference ÷ pip size = ${Math.abs(b - a).toFixed(5)} ÷ ${pair[1]} = ${ans}.` };
    }
    if (kind === 'calc-pipvalue') {
      const lots = r.choice([0.1, 0.5, 1, 2, 0.01, 0.25]), ans = round(lots * 10, 2);
      return { kind, question: `On EUR/USD, what is one pip worth in dollars for ${lots} lots? (1 standard lot = 100,000 units)`, answer: ans, tol: 0.01, why: `For USD-quoted pairs one pip is $10 per standard lot, so ${lots} × $10 = $${ans}.` };
    }
    if (kind === 'calc-size') {
      const bal = r.choice([2000, 5000, 10000, 25000]), risk = r.choice([0.5, 1, 2]), stop = r.randint(15, 60), ans = round(bal * risk / 100 / (stop * 10), 2);
      return { kind, question: `Your account is $${comma(bal)}. You risk ${risk}% on an EUR/USD trade with a ${stop}-pip stop-loss. How many standard lots should you trade?`, answer: ans, tol: 0.06, abs: 0.0101,      // lots go in steps of 0.01: rounding down is right too
        why: `Risk $${comma(round(bal * risk / 100))} ÷ (${stop} pips × $10 per pip per lot) = ${ans} lots.` };
    }
    if (kind === 'calc-rr') {
      const entry = round(r.uniform(1900, 3900), 1), stop = round(entry - r.uniform(5, 30), 1), rr = r.choice([1.5, 2, 2.5, 3]), target = round(entry + (entry - stop) * rr, 1);
      return { kind, question: `Gold buy at ${entry}, stop-loss ${stop}, take-profit ${target}. What is the reward-to-risk ratio? (e.g. 2 for 2:1)`, answer: rr, tol: 0.05, why: `Reward ${(target - entry).toFixed(1)} ÷ risk ${(entry - stop).toFixed(1)} = ${rr}.` };
    }
    if (kind === 'calc-leverage') {
      const bal = r.choice([1000, 2000, 5000]), lev = r.choice([10, 20, 30, 50]), ans = bal * lev;
      return { kind, question: `With $${comma(bal)} and ${lev}:1 leverage, what is the biggest position size you can open (in dollars)?`, answer: ans, tol: 0.01, why: `$${comma(bal)} × ${lev} = $${comma(ans)}. Big leverage means small moves cause big gains AND losses.` };
    }
    if (kind === 'calc-crypto') {
      const price = r.choice([42000, 58000, 64000, 91000]), usd = r.choice([250, 500, 1000]), up = r.choice([5, 10, 20, -10, -15]), ans = round(usd * up / 100, 2);
      return { kind, question: `You put $${usd} into Bitcoin at $${comma(price)}. Bitcoin moves ${signed(up)}%. What is your profit or loss in dollars? (negative for a loss)`, answer: ans, tol: 0.02, why: `$${usd} × ${up}% = ${money(ans)}. Without leverage your gain or loss is the same percentage as the coin.` };
    }
    if (kind === 'calc-shares') {
      const price = round(r.uniform(80, 400), 2), shares = r.randint(5, 60), up = round(r.uniform(-12, 18), 2), ans = round(shares * up, 2);
      return { kind, question: `You own ${shares} shares bought at $${price}. The price changes by $${signed(up)}. What is your profit or loss in dollars?`, answer: ans, tol: 0.01, why: `${shares} shares × ${money(up)} = ${money(ans)}.` };
    }
    fail('Unknown exercise.');
  }
  const HIDE = ['answer', 'why', 'levels', 'line', 'tol', 'abs', 'future', 'trend'];
  const pub = ex => Object.fromEntries(Object.entries(ex).filter(([k]) => !HIDE.includes(k)));
  const exercises = new Map();      // token -> exercise (answers stay here, so they can't be peeked at)

  // Daily Chart Challenge: the same 5 chart puzzles for everyone today
  let daily = { day: null, items: null, making: null };
  async function challenge() {
    const today = day();
    if (daily.day === today && daily.items) return daily;
    if (daily.day === today && daily.making) return daily.making;
    daily = { day: today, items: null };
    daily.making = (async () => {
      const seed = parseInt(today.replace(/-/g, ''), 10), syms = ['EURUSD=X', 'GC=F', 'BTC-USD', 'GBPUSD=X', 'SPY', 'AAPL', 'ETH-USD', 'USDJPY=X'], kinds = ['trend', 'support', 'resistance', 'trend', 'stop'];
      const items = [];
      for (let i = 0; i < kinds.length; i++) items.push(await makeExercise(kinds[i], syms[(seed + i) % syms.length], i % 2 ? '1h' : '4h', seed * 10 + i));
      daily.items = items; daily.making = null; return daily;
    })().catch(e => { daily = { day: null, items: null }; throw e; });
    return daily.making;
  }

  // 8 pm: a learning streak that hasn't had any learning today is at risk (the day ends at 4 am). Once a day.
  function remind() {
    const h = new Date().getHours();
    if (h < 20 || h >= 23) return;
    const today = day();
    for (const key of names()) {
      if (key === 'guest' || key.startsWith('test-')) continue;
      const pr = person(all[key] ? all[key].who : title(key)), v = pr.view();
      if (v.streak.days >= 2 && v.streak.last !== today && pr.p.reminded !== today) {
        pr.p.reminded = today; pr.save();
        notify('learn', 'Learning streak', `${pr.who}, your ${v.streak.days}-day learning streak is at risk. A quick lesson in Learn keeps it going.`);
      }
    }
  }
  let timer = null;
  function startBackground() {
    if (timer) return;
    timer = setInterval(() => { try { remind(); } catch (e) { log('streak reminder failed', e.message); } }, 5 * 60000);
    timer.unref && timer.unref();
  }


  // ---------------------------------------------------------------- the web pages' API: /api/lx/...
  const cleanWho = w => String(w || '').replace(/[^A-Za-z0-9 '-]/g, '').trim().slice(0, 30);
  const learnMe = who => ({ ...person(who).view(), leaderboard: leaderboard() });
  async function route(sub, q, b, method) {
    const who = cleanWho(q.get('who'));
    const post = method === 'POST';
    switch (sub) {
      case 'markets': return MARKETS;
      case 'quotes': return quotes((q.get('syms') || '').split(',').filter(Boolean).slice(0, 30));
      case 'candles': return candles(q.get('sym') || 'EURUSD=X', q.get('tf') || '1h');
      case 'course': return course();
      case 'subject': return subject(q.get('id') || '');
      case 'progress':
        if (!post) return person(who).view();
        return person(who).record(b.kind, String(b.lesson ?? ''), b.item, b.right, b.subject || 'trading', b.extra);
      case 'learn/me': return learnMe(who);
      case 'learn/delete': return deleteLesson(String(b.id || ''));
      case 'challenge': {
        const d = await challenge(), pr = person(who);
        return { day: d.day, items: d.items.map(pub), played: pr.p.challenge.days[d.day] ?? null, best: pr.p.challenge.best };
      }
      case 'challenge/answer': {
        const d = await challenge(), i = parseInt(b.i, 10);
        if (!(i >= 0 && i < d.items.length)) fail('No such puzzle.');
        return grade(d.items[i], b.answer);
      }
      case 'challenge/done': return person(who).challengeDone(Math.max(0, Math.min(1000, parseInt(b.score, 10) || 0)), Math.max(0, Math.min(5, parseInt(b.right, 10) || 0)));
      case 'video': return findVideo(String(q.get('q') || '').slice(0, 200));
      case 'exercise': {
        const ex = await makeExercise(q.get('kind') || 'trend', q.get('sym') || null, q.get('tf') || '1h');
        const token = crypto.randomBytes(8).toString('hex');
        exercises.set(token, ex);
        if (exercises.size > 200) exercises.delete(exercises.keys().next().value);
        return { token, ...pub(ex) };
      }
      case 'exercise/grade': {
        const ex = exercises.get(b.token);
        if (!ex) fail('That exercise expired. Try a new one.');
        return grade(ex, b.answer);
      }
    }
    return undefined;
  }
  // req/res handler for paths starting with /api/lx/ (returns true when handled)
  async function handle(p, url, req, res, body, json) {
    if (!p.startsWith('/api/lx/')) return false;
    const sub = p.slice(8);
    try {
      const b = req.method === 'POST' ? await body(req) : {};
      const out = await route(sub, url.searchParams, b, req.method);
      if (out === undefined) json(res, 404, { ok: false, error: 'Not found.' });
      else json(res, 200, out);
    } catch (e) {
      if (e instanceof UserError) json(res, 400, { ok: false, error: e.message });
      else { log('learn page error', sub, e.message); json(res, 500, { ok: false, error: /fetch|network|ENOTFOUND|timeout|aborted/i.test(e.message) ? "Couldn't reach the price service. Check the internet connection." : e.message }); }
    }
    return true;
  }

  // For Home: the next trading lesson
  function homeLine(who) {
    try {
      const done = person(who).p.done || {};
      for (const t of course().tracks) { const l = (t.lessons || []).find(x => !done[x.id]); if (l) return { next: l.title }; }
      return { next: '' };
    } catch { return { next: '' }; }
  }

  startBackground();
  return { handle, homeLine, person, _test: { weekOf, day, levelOf, findSymbol, makeExercise, grade, candles, quote, calcExercise, rng } };
};
