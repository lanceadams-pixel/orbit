// Live numbers while you play, and per-game frame caps.
//  - Temperatures, clocks, usage: the last line of MSI Afterburner's log (already running on this PC, data\gameplay-log.hml).
//    If that log is not being written, the NVIDIA driver's own nvidia-smi gives the graphics card's numbers.
//  - Frame rate: PresentMon (Intel, MIT licence), only once set up in Settings › Game extras.
//  - Frame cap: RivaTuner's per-game profile (Limit=). Its folder is in Program Files, so Windows asks you to allow it.
//  - Controller as keyboard and mouse: AntiMicroX starts with the game and closes after it (when set up).
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');

const RTSS = 'C:\\Program Files (x86)\\RivaTuner Statistics Server\\Profiles';

module.exports = function perf({ HOME, tools, cfg, log }) {
  const AB_LOG = path.join(HOME, 'data', 'gameplay-log.hml');
  let cols = null, colsAt = 0;

  // ---------- Afterburner's log ----------
  function header() {
    try {
      const st = fs.statSync(AB_LOG);
      if (cols && colsAt === st.birthtimeMs) return cols;
      const fd = fs.openSync(AB_LOG, 'r'), buf = Buffer.alloc(16384);
      const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd);
      const line = buf.slice(0, n).toString('latin1').split(/\r?\n/).find(l => /^02,/.test(l));
      if (!line) return null;
      cols = line.split(',').map(s => s.trim()); colsAt = st.birthtimeMs;
      return cols;
    } catch { return null; }
  }
  function lastLine() {
    try {
      const st = fs.statSync(AB_LOG);
      if (Date.now() - st.mtimeMs > 15000) return null;   // not logging right now
      const len = Math.min(8192, st.size), fd = fs.openSync(AB_LOG, 'r'), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd);
      const lines = buf.toString('latin1').split(/\r?\n/).filter(l => /^80,/.test(l));
      return lines.length ? lines[lines.length - 1].split(',').map(s => s.trim()) : null;
    } catch { return null; }
  }
  function fromAfterburner() {
    const h = header(), v = lastLine(); if (!h || !v) return null;
    const get = re => { const i = h.findIndex(x => re.test(x)); const n = i >= 0 ? parseFloat(v[i]) : NaN; return isFinite(n) ? Math.round(n) : null; };
    return { from: 'Afterburner', gpuTemp: get(/^GPU1? ?temperature$/i), gpuUse: get(/^GPU1? ?usage$/i), gpuClock: get(/^GPU1? ?core clock$/i), gpuPower: get(/^GPU1? ?power$/i),
      cpuTemp: get(/^CPU temperature$/i), cpuUse: get(/^CPU usage$/i), cpuClock: get(/^CPU clock$/i), ram: get(/^RAM usage$/i), fps: get(/^Framerate$/i) || null };
  }
  const fromNvidia = () => new Promise(res => execFile('nvidia-smi', ['--query-gpu=temperature.gpu,utilization.gpu,clocks.gr,power.draw', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (e, out) => {
    if (e) return res(null);
    const [t, u, c, p] = String(out).split(',').map(x => Math.round(parseFloat(x)));
    res({ from: 'NVIDIA', gpuTemp: t, gpuUse: u, gpuClock: c, gpuPower: isFinite(p) ? p : null, cpuUse: null, cpuTemp: null });
  }));

  // ---------- PresentMon: frame rate of the running game ----------
  let pm = null;   // { child, exe, times: [] }
  function startFps(exeName) {
    stopFps();
    const exe = tools.exeOf('presentmon'); if (!exe || !exeName) return;
    const child = spawn(exe, ['--process_name', exeName, '--output_stdout', '--stop_existing_session', '--session_name', 'OrbitFPS', '--terminate_on_proc_exit', '--no_console_stats'], { windowsHide: true });
    const s = { child, exe: exeName, times: [], col: -1, buf: '', err: '' };
    child.stdout.on('data', d => {
      s.buf += d; const lines = s.buf.split(/\r?\n/); s.buf = lines.pop();
      for (const l of lines) {
        const c = l.split(',');
        if (s.col < 0) { s.col = c.findIndex(x => /^(MsBetweenPresents|FrameTime|MsBetweenAppStart)$/.test(x.trim())); continue; }
        const ms = parseFloat(c[s.col]); if (ms > 0) { s.times.push([Date.now(), ms]); if (s.times.length > 600) s.times.splice(0, 300); }
      }
    });
    child.stderr.on('data', d => { s.err += d; });
    child.on('error', e => { log('fps reading failed', e.message); if (pm === s) s.child = null; });
    child.on('exit', code => { if (pm === s) { if (code && /access|privilege|Performance Log Users/i.test(s.err)) s.denied = true; s.child = null; } });
    pm = s; log('fps reading started for', exeName);
  }
  function stopFps() { if (pm && pm.child) { try { pm.child.kill(); } catch {} } pm = null; }
  function fps() {
    if (!pm) return null;
    if (pm.denied) return { denied: true };
    const now = Date.now(), recent = pm.times.filter(([t]) => now - t < 1500);
    if (!recent.length) return null;
    const avg = recent.reduce((a, [, ms]) => a + ms, 0) / recent.length;
    return { fps: Math.round(1000 / avg), low: Math.round(1000 / Math.max(...recent.map(([, ms]) => ms))) };
  }
  // PresentMon needs the "Performance Log Users" group (one Windows prompt; takes effect after signing out and in)
  function allowFps() {
    const user = os.userInfo().username.replace(/"/g, '');
    spawn('powershell.exe', ['-NoProfile', '-Command', `Start-Process -Verb RunAs -FilePath net.exe -ArgumentList 'localgroup','"Performance Log Users"','"${user}"','/add'`], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', e => log('fps permission', e.message)).unref();
    return { ok: true };
  }

  async function live() {
    const a = fromAfterburner() || await fromNvidia();
    const f = fps();
    return { ...(a || {}), fps: (f && f.fps) || (a && a.fps) || null, fpsLow: f && f.low, fpsDenied: !!(f && f.denied), presentmon: tools.has('presentmon') };
  }

  // ---------- The game's main program (for frame caps and FPS) ----------
  function mainExe(g) {
    const l = g.launch || {};
    if (l.path && /\.exe$/i.test(l.path)) return path.basename(l.path);
    const dir = g.installDir; if (!dir || !fs.existsSync(dir)) return null;
    const skip = /unins|crash[-_ ]?(report|handler|pad|dump|sender|util|monitor)|^crash$|redist|setup|launcher|helper|report|vc_?redist|dxsetup|ue4prereq|easyanticheat|cefprocess|update/i;
    let best = null;
    (function walk(d, depth) {
      let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        const f = path.join(d, e.name);
        if (e.isDirectory() && depth < 3 && !/^(_commonredist|redist|directx|support)$/i.test(e.name)) walk(f, depth + 1);
        else if (e.isFile() && /\.exe$/i.test(e.name) && !skip.test(e.name)) { let s = 0; try { s = fs.statSync(f).size; } catch { continue; } if (!best || s > best.s) best = { f, s }; }
      }
    })(dir, 0);
    return best ? path.basename(best.f) : null;
  }

  // ---------- RivaTuner frame cap ----------
  async function applyCap(g, limit) {
    const exe = mainExe(g); if (!exe) throw new Error("Couldn't find the game's program.");
    if (!fs.existsSync(RTSS)) throw new Error('RivaTuner is not installed.');
    const dest = path.join(RTSS, exe.toLowerCase() + '.cfg');
    let txt = '';
    try { txt = fs.readFileSync(dest, 'latin1'); } catch { try { txt = fs.readFileSync(path.join(RTSS, 'Global'), 'latin1'); } catch {} }
    if (!txt && !limit) return { ok: true };
    if (!/^\[Framerate\]/m.test(txt)) txt += `\r\n[Framerate]\r\nLimit=0\r\n`;
    const cur = (txt.match(/^\[Framerate\][\s\S]*?^Limit=(\d+)/m) || [])[1];
    if (+cur === +limit) return { ok: true, same: true };
    txt = txt.replace(/(^\[Framerate\][\s\S]*?^Limit=)\d+/m, `$1${limit}`);
    const tmp = path.join(HOME, 'tools', 'rtss-' + exe.toLowerCase() + '.cfg');
    fs.mkdirSync(path.dirname(tmp), { recursive: true }); fs.writeFileSync(tmp, txt, 'latin1');
    // One Windows prompt to copy it into RivaTuner's folder (Program Files is protected)
    spawn('powershell.exe', ['-NoProfile', '-Command', `Start-Process -Verb RunAs -WindowStyle Hidden -FilePath cmd.exe -ArgumentList '/c','copy','/y','"${tmp}"','"${dest}"'`], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', e => log('fps cap', e.message)).unref();
    log('fps cap', g.id, exe, limit);
    return { ok: true, exe, note: `Windows asks once for permission: choose Yes. ${limit ? 'The limit' : 'The change'} works the next time RivaTuner starts.` };
  }

  // ---------- AntiMicroX for games that need keyboard and mouse ----------
  let amx = null;
  function startKbm(g) {
    const exe = tools.exeOf('antimicrox'); if (!exe) return;
    const prof = path.join(HOME, 'data', 'media', g.id, 'antimicrox.amgp');
    const args = ['--tray', '--hidden'];
    if (fs.existsSync(prof)) args.push('--profile', prof);
    amx = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true }); amx.on('error', e => log('antimicrox', e.message)); amx.unref();
    log('antimicrox started for', g.id);
  }
  function stopKbm() { if (amx && amx.pid) { try { process.kill(amx.pid); } catch {} log('antimicrox closed'); } amx = null; }

  function onStart(g) {
    if (!g || g.platform !== 'pc') return;
    if (tools.has('presentmon')) startFps(mainExe(g));
    if (g.kbm) startKbm(g);
  }
  function onEnd() { stopFps(); stopKbm(); }

  return { live, applyCap, mainExe, allowFps, onStart, onEnd };
};
