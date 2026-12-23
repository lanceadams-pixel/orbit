// Automatic save backups. After a game closes its save is copied into <Orbit home>\saves, keeping the last few.
// PC games go through Ludusavi (github.com/mtkennerly/ludusavi, MIT), which knows where each one keeps its saves.
// Emulator games are copied straight from the emulator's own save folders.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');

const KEEP = 5, KEEP_UNDO = 2, MAX_FILES = 5000, MAX_BYTES = 600 * 1024 * 1024;
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').slice(0, 19);

module.exports = function saves({ HOME, resDir, getCfg, log }) {
  const ROOT = path.join(HOME, 'saves');
  const PREFS = path.join(ROOT, 'settings.json');
  const LUDUSAVI = path.join(resDir || path.join(HOME, 'bundle'), 'ludusavi', 'ludusavi.exe');
  const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const on = () => readJson(PREFS, {}).on !== false;
  function setOn(v) { fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(PREFS, JSON.stringify({ on: !!v })); return { ok: true, on: !!v }; }

  // ---------- Emulator games: which files hold the save ----------
  function emuPlan(game) {
    const sys = game.platform, rom = (game.launch && game.launch.path) || '';
    const exe = ((getCfg().emulators || {})[sys] || {}).exe || '';
    const dir = exe ? path.dirname(exe) : '';
    const portableOr = (flags, portable, other) => flags.some(f => exists(path.join(dir, f))) ? portable : other;
    const beside = re => {
      const base = path.basename(rom, path.extname(rom)).toLowerCase(), where = path.dirname(rom);
      let names = []; try { names = fs.readdirSync(where); } catch {}
      return names.filter(n => n.toLowerCase().startsWith(base + '.') && re.test(n.slice(base.length))).map(n => path.join(where, n));
    };
    const own = files => ({ key: game.id, shared: '', files });
    const shared = (key, label, folders) => ({ key, shared: label, files: folders.flatMap(walk) });
    if (['gba', 'gb', 'gbc', 'nes', 'snes', 'n64'].includes(sys)) return rom ? own(beside(/^\.(sav|srm|sps|rtc|ss\d)$/i)) : null;
    if (sys === 'nds') return rom ? own(beside(/^\.(sav|dsv|ml\d)$/i)) : null;
    if (!dir) return null;
    if (sys === 'ps2') return shared('shared-ps2', 'PlayStation 2 memory cards (all PS2 games)',
      [path.join(portableOr(['portable.ini', 'portable.txt', 'inis'], dir, path.join(os.homedir(), 'Documents', 'PCSX2')), 'memcards')]);
    if (sys === 'ps1') return shared('shared-ps1', 'PlayStation memory cards (all PS1 games)',
      [path.join(portableOr(['portable.txt'], dir, path.join(os.homedir(), 'Documents', 'DuckStation')), 'memcards')]);
    if (sys === 'switch') { const b = portableOr(['portable'], path.join(dir, 'portable'), path.join(APPDATA, 'Ryujinx'));
      return shared('shared-switch', 'Switch saves (all Switch games)', [path.join(b, 'bis', 'user', 'save'), path.join(b, 'bis', 'user', 'saveMeta')]); }
    if (sys === 'ps4') return shared('shared-ps4', 'PS4 saves (all PS4 games)', [path.join(portableOr(['user'], path.join(dir, 'user'), path.join(APPDATA, 'shadPS4')), 'savedata')]);
    if (sys === 'psp') return shared('shared-psp', 'PSP saves (all PSP games)', [path.join(dir, 'memstick', 'PSP', 'SAVEDATA')]);
    if (sys === 'gc' || sys === 'wii') return shared('shared-dolphin', 'GameCube and Wii saves (all of them)', [path.join(dir, 'User', 'GC'), path.join(dir, 'User', 'Wii', 'title')]);
    if (sys === '3ds') return shared('shared-3ds', '3DS saves (all 3DS games)', [path.join(portableOr(['user'], path.join(dir, 'user'), path.join(APPDATA, 'Azahar')), 'sdmc')]);
    return null;
  }
  function walk(folder, depth = 8) {
    let out = [], ents = []; try { ents = fs.readdirSync(folder, { withFileTypes: true }); } catch { return out; }
    for (const e of ents) {
      const p = path.join(folder, e.name);
      if (e.isFile()) out.push(p); else if (e.isDirectory() && depth > 0) out = out.concat(walk(p, depth - 1));
      if (out.length > MAX_FILES) break;
    }
    return out;
  }
  const emuDir = key => path.join(ROOT, 'emu', key.replace(/[^\w-]/g, '_'));
  function emuList(key) {
    let names = []; try { names = fs.readdirSync(emuDir(key)); } catch {}
    return names.map(n => ({ n, m: readJson(path.join(emuDir(key), n, 'backup.json'), null) })).filter(x => x.m)
      .sort((a, b) => b.n.localeCompare(a.n)).map(x => ({ id: x.n, at: x.m.at, undo: !!x.m.undo, files: x.m.files.length, sig: x.m.sig }));
  }
  async function emuBackup(plan, undo) {
    let total = 0;
    const files = plan.files.map(f => { try { const s = fs.statSync(f); total += s.size; return { from: f, size: s.size, t: Math.round(s.mtimeMs) }; } catch { return null; } }).filter(Boolean);
    if (!files.length) return { ok: false, error: 'No save yet for this one.' };
    if (files.length > MAX_FILES || total > MAX_BYTES) return { ok: false, error: 'That save folder is too big to back up.' };
    const sig = crypto.createHash('sha1').update(files.map(f => `${f.from}|${f.size}|${f.t}`).sort().join('\n')).digest('hex');
    const have = emuList(plan.key);
    if (!undo && have.find(b => !b.undo && b.sig === sig)) return { ok: true, same: true };
    const id = stamp() + (undo ? '-undo' : ''), to = path.join(emuDir(plan.key), id);
    fs.mkdirSync(to, { recursive: true });
    for (const [i, f] of files.entries()) { f.as = `${i}-${path.basename(f.from)}`; await fs.promises.copyFile(f.from, path.join(to, f.as)); }      // one by one, so Orbit's screen never freezes
    fs.writeFileSync(path.join(to, 'backup.json'), JSON.stringify({ at: Date.now(), undo: !!undo, sig, files }));
    // keep only the newest few (only folders this file made)
    for (const [list, keep] of [[emuList(plan.key).filter(b => !b.undo), KEEP], [emuList(plan.key).filter(b => b.undo), KEEP_UNDO]])
      for (const old of list.slice(keep)) fs.rmSync(path.join(emuDir(plan.key), old.id), { recursive: true, force: true });
    return { ok: true, files: files.length };
  }
  async function emuRestore(plan, id) {
    if (!emuList(plan.key).some(b => b.id === id)) return { ok: false, error: 'That backup is gone.' };
    const from = path.join(emuDir(plan.key), id), m = readJson(path.join(from, 'backup.json'), null);
    const undo = await emuBackup(plan, true);          // what is there now is kept, so a restore can be undone
    if (!undo.ok && plan.files.length) return undo;
    for (const f of m.files) {
      fs.mkdirSync(path.dirname(f.from), { recursive: true });
      await fs.promises.copyFile(path.join(from, f.as), f.from);
      try { fs.utimesSync(f.from, new Date(f.t), new Date(f.t)); } catch {}
    }
    return { ok: true, files: m.files.length };
  }

  // ---------- PC games: Ludusavi ----------
  function ludusavi(args) {
    return new Promise(resolve => {
      execFile(LUDUSAVI, ['--config', path.join(ROOT, 'ludusavi'), args[0] === 'backups' ? '--no-manifest-update' : '--try-manifest-update', ...args], { windowsHide: true, timeout: 180000, maxBuffer: 20e6 }, (err, out) => {
        let j = null; try { j = JSON.parse(out); } catch {}
        if (err && !j) log('saves: ludusavi', err.message.split('\n')[0]);
        resolve(j);
      });
    });
  }
  // Which game is which in Ludusavi's list, remembered between starts: looking it up takes a few seconds
  const NAMES = path.join(ROOT, 'names.json'), names = new Map(Object.entries(readJson(NAMES, {})));
  async function pcName(game) {
    if (names.has(game.id)) return names.get(game.id);
    const steam = (String(game.id).match(/^steam-(\d+)$/) || [])[1];
    const j = await ludusavi(['find', '--api', '--normalized', ...(steam ? ['--steam-id', steam] : []), game.origTitle || game.title]);      // the game's own name, not the one you gave it in Orbit
    const n = j && j.games ? Object.keys(j.games)[0] || '' : '';
    if (j) names.set(game.id, n);
    if (n) try { fs.writeFileSync(NAMES, JSON.stringify(Object.fromEntries([...names].filter(([, v]) => v)))); } catch {}
    return n;
  }
  const pcDir = undo => path.join(ROOT, undo ? 'pc-before-restore' : 'pc');
  async function pcList(name) {
    const out = [];
    const any = undo => { try { return fs.readdirSync(pcDir(undo)).length > 0; } catch { return false; } };       // nothing backed up yet: nothing to ask
    const both = await Promise.all([false, true].map(undo => any(undo) ? ludusavi(['backups', '--api', '--path', pcDir(undo), name]) : null));
    for (const undo of [false, true]) {
      const j = both[+undo];
      const g = j && j.games && j.games[name];
      for (const b of (g && g.backups) || []) out.push({ id: (undo ? 'undo:' : '') + b.name, at: Date.parse(b.when), undo });
    }
    return out.sort((a, b) => b.at - a.at);
  }
  async function pcBackup(name, undo) {
    const j = await ludusavi(['backup', '--api', '--force', '--no-cloud-sync', '--path', pcDir(undo), '--full-limit', String(undo ? KEEP_UNDO : KEEP), '--differential-limit', '0', name]);
    const g = j && j.games && j.games[name];
    if (!g) return { ok: false, error: 'No save found for this game yet.' };
    return { ok: true, files: Object.keys(g.files || {}).length, same: g.change === 'Same' };
  }

  // ---------- What the rest of Orbit calls ----------
  let queue = Promise.resolve();                 // one copy at a time
  const inLine = fn => (queue = queue.then(fn, fn).catch(e => { log('saves: ' + e.message); return { ok: false, error: 'The backup did not work: ' + e.message }; }));
  async function backupNow(game) {
    if (!game || game.platform === 'media') return { ok: false, error: 'Not a game.' };
    if (game.platform === 'pc') {
      if (!exists(LUDUSAVI)) return { ok: false, error: 'The backup tool is missing.' };
      const n = await pcName(game);
      return n ? pcBackup(n) : { ok: false, error: "Orbit doesn't know where this game keeps its saves." };
    }
    const plan = emuPlan(game);
    return plan ? emuBackup(plan) : { ok: false, error: 'Save backups are not set up for this kind of game.' };
  }
  const backup = game => inLine(() => backupNow(game));
  // After a game: wait for it to finish writing, then copy
  function after(game) {
    if (!game || game.platform === 'media' || !on()) return;
    setTimeout(() => backup(game).then(r => log('saves', game.id, r.ok ? (r.same ? 'unchanged' : 'backed up') : r.error)), 8000);
  }
  async function info(game) {
    if (!game || game.platform === 'media') return { ok: false, error: 'Not a game.' };
    if (game.platform === 'pc') {
      const n = exists(LUDUSAVI) ? await pcName(game) : '';
      return { ok: true, on: on(), supported: !!n, shared: '', list: n ? await pcList(n) : [] };
    }
    const plan = emuPlan(game);
    return { ok: true, on: on(), supported: !!plan, shared: plan ? plan.shared : '', list: plan ? emuList(plan.key).map(({ sig, ...b }) => b) : [] };
  }
  const restore = (game, id) => inLine(async () => {
    if (game.platform === 'pc') {
      const n = await pcName(game); if (!n) return { ok: false, error: 'No backups for this game.' };
      const undo = String(id).startsWith('undo:'), name = String(id).replace(/^undo:/, '');
      if (!(await pcList(n)).some(b => b.id === id)) return { ok: false, error: 'That backup is gone.' };
      if (!undo) await pcBackup(n, true);
      const j = await ludusavi(['restore', '--api', '--force', '--no-cloud-sync', '--path', pcDir(undo), '--backup', name, n]);
      return j && j.games && j.games[n] ? { ok: true } : { ok: false, error: 'The save could not be restored.' };
    }
    const plan = emuPlan(game);
    return plan ? emuRestore(plan, String(id)) : { ok: false, error: 'No backups for this game.' };
  });

  return { after, backup, info, restore, on, setOn };
};
