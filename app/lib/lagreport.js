// Lag report after every game (Orbit 3.12). Saved in data\lag-reports.jsonl and shown on Stats as "Last game".
//  - From MSI Afterburner's log (data\gameplay-log.hml, one line a second): GPU/CPU temperature, clocks, usage,
//    graphics memory and RAM; frame rate too if Afterburner logs it ("Framerate" column).
//  - NVIDIA's "HW Power Braking" counter before and after (the worn battery's brake).
//  - Plugged in or on battery, the power plan, the game's window size and screen, and the 5 other programs
//    that used the most processor time while it ran.
//  - One plain-words line that says what most likely slowed the game down.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

module.exports = function lagReport({ DATA, log, hml }) {
  const FILE = path.join(DATA, 'lag-reports.jsonl');
  const HML = hml || path.join(DATA, 'gameplay-log.hml');
  let cur = null;

  function ps(script, timeout = 30000) {
    return new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
      Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64')],
      { windowsHide: true, timeout, maxBuffer: 16 << 20 }, (e, out) => { try { res(JSON.parse(String(out || '').trim() || 'null')); } catch { res(null); } }));
  }
  const brakeSeconds = () => new Promise(res => execFile('nvidia-smi', ['-q', '-d', 'PERFORMANCE'], { windowsHide: true, timeout: 10000 }, (e, out) => {
    const m = String(out || '').match(/HW Power Braking\s*:\s*(\d+)\s*us/i); res(m ? +m[1] / 1e6 : null);
  }));
  // Plugged in?, the power plan, and each program's processor time so far
  const snapshot = () => ps(`
    $b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
    $plan = ((powercfg /getactivescheme) -replace '.*\\((.+)\\).*', '$1').Trim()
    $cpu = @{}; Get-Process | ? { $_.Id -gt 4 } | % { try { $cpu[$_.Name] = [double]$cpu[$_.Name] + $_.TotalProcessorTime.TotalSeconds } catch {} }
    [pscustomobject]@{ ac = $(if ($b) { $b.BatteryStatus -ne 1 } else { $true }); charge = $(if ($b) { $b.EstimatedChargeRemaining } else { $null }); plan = $plan; cpu = $cpu } | ConvertTo-Json -Compress -Depth 3`);

  // names: the game's own programs, so it is never blamed for being "busy in the background"
  async function start(game, at = Date.now(), names = []) {
    // "cur" is set straight away (reading the numbers takes seconds): a window found, or a game closed, meanwhile still counts
    const c = cur = { id: game.id, title: game.title, at, brake0: null, snap0: null, window: null, own: new Set([...names].map(n => String(n).toLowerCase())) };
    [c.brake0, c.snap0] = await Promise.all([brakeSeconds(), snapshot()]);
    log('lag report: started', game.id);
  }
  // The game's window: its size and which screen it is on (called once the session helper found it)
  async function windowFound(pid) {
    const c = cur;
    if (!c || !pid || c.window) return;
    c.window = await ps(`
      Add-Type -AssemblyName System.Windows.Forms
      Add-Type @"
using System; using System.Runtime.InteropServices;
public static class OrbitW { [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); }
"@
      $p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if (-not $p -or $p.MainWindowHandle -eq 0) { return }
      $r = New-Object OrbitW+R; [void][OrbitW]::GetWindowRect($p.MainWindowHandle, [ref]$r)
      $s = [System.Windows.Forms.Screen]::FromHandle($p.MainWindowHandle)
      [pscustomobject]@{ w = $r.Rt - $r.L; h = $r.B - $r.T; screen = $(if ($s.Primary) { 'main screen' } else { 'second screen' }); screenW = $s.Bounds.Width; screenH = $s.Bounds.Height; exe = $p.ProcessName } | ConvertTo-Json -Compress`);
  }

  // Afterburner's lines for the time the game ran (read from the end of the file: it is big)
  function readLog(from, to) {
    try {
      const st = fs.statSync(HML), want = Math.min(st.size, Math.ceil((to - from) / 1000 + 180) * 1200);
      const fd = fs.openSync(HML, 'r'), buf = Buffer.alloc(want);
      fs.readSync(fd, buf, 0, want, st.size - want); fs.closeSync(fd);
      const hb = Buffer.alloc(Math.min(st.size, 16384)), hfd = fs.openSync(HML, 'r');   // (column names are near the top)
      fs.readSync(hfd, hb, 0, hb.length, 0); fs.closeSync(hfd);
      const head = hb.toString('latin1');
      const names = ((head.split(/\r?\n/).find(l => l.startsWith('02,')) || '').split(',')).map(s => s.trim());
      const col = re => names.findIndex(n => re.test(n));
      const C = { gt: col(/^GPU1 temperature$/), gu: col(/^GPU1 usage$/), gm: col(/^GPU1 memory usage$/), gc: col(/^GPU1 core clock$/), gp: col(/^GPU1 power$/),
        ct: col(/^CPU temperature$/), cu: col(/^CPU usage$/), cc: col(/^CPU clock$/), ram: col(/^RAM usage$/), fps: col(/^Framerate$/i), ft: col(/^Frametime$/i) };
      const rows = [];
      for (const line of buf.toString('latin1').split(/\r?\n/)) {
        if (!line.startsWith('80,')) continue;
        const f = line.split(','), m = /(\d\d)-(\d\d)-(\d{4}) (\d\d):(\d\d):(\d\d)/.exec(f[1] || ''); if (!m) continue;
        const t = new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]).getTime();
        if (t >= from && t <= to) rows.push(f.map(x => parseFloat(x)));
      }
      return { rows, C };
    } catch (e) { log('lag report log', e.message); return { rows: [], C: {} }; }
  }
  const stat = (rows, i) => {
    if (i == null || i < 0) return null;
    const v = rows.map(r => r[i]).filter(x => Number.isFinite(x)); if (!v.length) return null;
    const s = [...v].sort((a, b) => a - b);
    return { avg: v.reduce((a, b) => a + b, 0) / v.length, max: s[s.length - 1], min: s[0], low1: s[Math.floor(s.length * 0.01)] };
  };

  async function stop() {
    if (!cur) return null;
    const c = cur; cur = null;
    const end = Date.now(), mins = (end - c.at) / 60000;
    if (mins < 1) { log('lag report: under a minute, skipped', c.id); return null; }
    const [brake1, snap1] = [await brakeSeconds(), await snapshot()];
    const { rows, C } = readLog(c.at, end);
    const g = { temp: stat(rows, C.gt), use: stat(rows, C.gu), mem: stat(rows, C.gm), clock: stat(rows, C.gc), power: stat(rows, C.gp) };
    const cpu = { temp: stat(rows, C.ct), use: stat(rows, C.cu), clock: stat(rows, C.cc) }, ram = stat(rows, C.ram);
    const fps = stat(rows, C.fps), ft = stat(rows, C.ft);
    const spikes = ft ? rows.filter(r => r[C.ft] > ft.avg * 2.5).length : null;
    const brake = c.brake0 != null && brake1 != null ? Math.max(0, Math.round(brake1 - c.brake0)) : null;
    const s0 = c.snap0 || {}, s1 = snap1 || {};
    // The other programs that used the most processor time while the game ran
    const used = Object.entries((s1.cpu) || {}).map(([n, t]) => [n, t - (((s0.cpu) || {})[n] || 0)])
      .filter(([n, d]) => d > 1 && !/^(idle|system|registry|memory compression)$/i.test(n) && !c.own.has(n.toLowerCase()) && (!c.window || n !== c.window.exe))
      .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, d]) => ({ name: n, cpuMin: +(d / 60).toFixed(1) }));
    const r = { id: c.id, title: c.title, at: c.at, end, minutes: Math.round(mins), samples: rows.length,
      fps: fps && { avg: Math.round(fps.avg), low1: Math.round(fps.low1) }, spikes,
      gpu: g.temp && { tempMax: Math.round(g.temp.max), tempAvg: Math.round(g.temp.avg), clockAvg: g.clock && Math.round(g.clock.avg), clockMin: g.clock && Math.round(g.clock.min), useAvg: g.use && Math.round(g.use.avg), memMaxMB: g.mem && Math.round(g.mem.max), powerAvg: g.power && Math.round(g.power.avg) },
      cpu: cpu.temp && { tempMax: Math.round(cpu.temp.max), tempAvg: Math.round(cpu.temp.avg), clockAvg: cpu.clock && Math.round(cpu.clock.avg), useAvg: cpu.use && Math.round(cpu.use.avg) },
      ramMaxMB: ram && Math.round(ram.max), brakeSec: brake,
      battery: { start: s0.ac === false ? 'on battery' : 'plugged in', end: s1.ac === false ? 'on battery' : 'plugged in', charge: s1.charge },
      plan: s1.plan || s0.plan || '', window: c.window, others: used };
    r.verdict = verdict(r);
    try { fs.appendFileSync(FILE, JSON.stringify(r) + '\n'); } catch (e) { log('lag report save', e.message); }
    log('lag report:', c.id, r.verdict);
    return r;
  }

  // What most likely slowed it down, in plain words
  function verdict(r) {
    const out = [];
    if (r.brakeSec >= 10) out.push(`The worn battery made the graphics card brake for ${r.brakeSec} seconds`);
    if (r.battery.start === 'on battery' || r.battery.end === 'on battery') out.push('The laptop was on battery');
    if (r.gpu && r.gpu.tempMax >= 87) out.push(`The graphics card hit ${r.gpu.tempMax}°C and slowed down`);
    if (r.cpu && r.cpu.tempMax >= 95) out.push(`The processor hit ${r.cpu.tempMax}°C and slowed down`);
    if (r.others[0] && r.others[0].cpuMin >= r.minutes * 0.25) out.push(`${r.others[0].name} was busy in the background`);
    if (r.fps && r.fps.avg && r.fps.low1 < r.fps.avg * 0.5) out.push(`It stuttered: the slowest moments dropped to ${r.fps.low1} FPS`);
    if (out.length) return out.slice(0, 2).join('. ') + '.';
    if (!r.samples) return 'No measurements: MSI Afterburner was not logging.';
    return r.fps ? `No problems found: ${r.fps.avg} FPS on average.` : 'No problems found: temperatures and clocks stayed normal.';
  }

  function last() {
    try { const lines = fs.readFileSync(FILE, 'utf8').trim().split('\n'); return JSON.parse(lines[lines.length - 1]); } catch { return null; }
  }
  return { start, stop, windowFound, last, running: () => !!cur };
};
