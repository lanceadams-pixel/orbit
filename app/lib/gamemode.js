// Game mode: everything that competes with games for the graphics card, memory and processor is closed,
// Orbit shows games only, and on exit everything comes back.
//  - A local assistant program named in config.json ("assistant": { "url": "http://127.0.0.1:port" }) is told that a game is on.
//  - Claude is never closed: it drops to the lowest priority with Efficiency mode and is minimised, then back to normal.
//  - The apps the owner picked once ("apps to close") are closed politely: their windows get a normal close, so
//    anything with unsaved work asks "save?" and stays open. Background-only (tray) apps are ended.
//  - Every other program keeps running at the lowest priority until the game closes (lib/quiet.js): nothing to choose.
//  - The fastest power plan is switched on (if it isn't already) and the previous one is restored on exit.
// The state is kept in data\gamemode.json, so a crash or restart never loses what has to be reopened.
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { writeJson, readJson } = require('./safe');
const quiet = require('./quiet');

// Never offered and never closed: Windows itself, Orbit, game launchers, emulators, drivers, input helpers.
const PROTECTED = /^(system|idle|registry|smss|csrss|wininit|winlogon|services|lsass|svchost|dwm|explorer|fontdrvhost|sihost|ctfmon|conhost|runtimebroker|searchhost|searchapp|startmenuexperiencehost|shellexperiencehost|textinputhost|applicationframehost|systemsettings|lockapp|securityhealthsystray|securityhealthservice|smartscreen|taskmgr|audiodg|nvcontainer|nvidia.*|nvdisplay.*|nvsphelper64|igfx.*|amd.*|radeon.*|orbit|game hub|electron|steam|steamwebhelper|steamservice|epicgameslauncher|epicwebhelper|eosoverlayrenderer.*|upc|ubisoftconnect|eadesktop|eabackgroundservice|battle\.net|galaxyclient|riotclient.*|pcsx2.*|ryujinx|yuzu|suyu|citron|sudachi|rpcs3|duckstation.*|retroarch|shadps4|cemu|dolphin|ppsspp.*|xemu|xenia.*|vita3k|mgba|melonds|ibox.*|ps-button.*|ds4windows|dsx|powershell|pwsh|cmd|windowsterminal|openconsole|msedgewebview2|widgets|widgetservice|phoneexperiencehost|crossdeviceservice|gamebar.*|gamingservices.*|xboxpcapp.*|pythonw?|ollama|llama-server|claude|asus.*|armoury.*|rogcc.*)$/i;

// "ELDEN RING", "eldenring" and "eldenring.exe" are the same game
const norm = s => String(s || '').toLowerCase().replace(/\.exe$/, '').replace(/[^a-z0-9]+/g, '');

// Windows' fastest setting for a PC. list: its power plans { g: id, n: name }, act: the one that is on.
// → { plan, name } to use a plan, { mode: true } to use Windows 11's "Best performance" power mode, {} to leave it alone
const HIGH = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c', ULTIMATE = 'e9a42b02-d5df-448d-aa00-03f14749eb61', BEST_MODE = 'ded574b5-45a0-4f42-8737-46345c09c238';
function pickPlan(list, act, turboOnly) {
  const turbo = list.find(p => /^Turbo$/i.test(p.n)); if (turbo) return { plan: turbo.g, name: turbo.n };
  if (turboOnly) return {};
  const now = list.find(p => p.g === act);
  if (now && (now.g === HIGH || now.g === ULTIMATE || /performance|ultimate|extreme|gaming/i.test(now.n) && !/quiet|silent|balanced/i.test(now.n))) return { plan: now.g, name: now.n };   // already on a fast one (their own choice)
  const fast = list.find(p => p.g === HIGH) || list.find(p => p.g === ULTIMATE || /ultimate performance/i.test(p.n));
  return fast ? { plan: fast.g, name: fast.n } : { mode: true };
}

module.exports = function gamemode({ DATA, log, closeRunning, currentGame, assistant, helper, keep = () => ({}) }) {
  const FILE = path.join(DATA, 'gamemode.json');
  let st = { on: false, auto: true, apps: null, closed: [], planBefore: null, planNow: null, claude: null, assistant: false, optOut: null };
  st = { ...st, ...readJson(FILE, {}) };
  let busy = '';                          // what game mode is doing right now (shown in Orbit)
  const save = () => { try { writeJson(FILE, st, 1); } catch (e) { log('game mode save', e.message); } };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const A = (assistant && assistant()) || {};

  function ps(script, timeout = 60000) {
    return new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
      Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64')],
      { windowsHide: true, timeout, maxBuffer: 8 << 20 }, (e, out) => res(String(out || '').trim())));
  }
  const psJson = async (script, t) => { const o = await ps(script, t); try { const v = JSON.parse(o); return Array.isArray(v) ? v : v == null ? [] : [v]; } catch { return []; } };
  const q = s => `'${String(s).replace(/'/g, "''")}'`;
  // Start something the way Windows' Run box does (keeps the app's own arguments, e.g. "-silent")
  const start = cmd => { try { spawn('cmd.exe', ['/d', '/s', '/c', `start "" ${cmd}`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore', windowsHide: true }).on('error', e => log('game mode start', e.message)).unref(); } catch (e) { log('game mode start', e.message); } };

  // Orbit's own browsers (its hidden page-fetcher and the TV apps it opens) run with a profile folder inside
  // Orbit's data folder. They are never offered, never counted and never closed: closing them would break Orbit
  // and "reopening" them would open a normal browser window the owner never had.
  const OWN = `$own=@{}; $rx = '--user-data-dir="?' + [regex]::Escape(${q(path.resolve(DATA))})
      $procs = Get-CimInstance Win32_Process
      $procs | ? { $_.CommandLine -and $_.CommandLine -match $rx } | % { $own[[int]$_.ProcessId] = 1 }
      do { $more = 0; foreach ($p in $procs) { if (-not $own.ContainsKey([int]$p.ProcessId) -and $own.ContainsKey([int]$p.ParentProcessId)) { $own[[int]$p.ProcessId] = 1; $more++ } } } while ($more)   # its helpers`;

  // ---------- Apps the owner can choose to close ----------
  async function candidates() {
    const list = await psJson(`
      ${OWN}
      $gpu=@{}; try { (Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage' -ErrorAction Stop).CounterSamples | % { if ($_.InstanceName -match 'pid_(\\d+)_') { $gpu[[int]$matches[1]] += $_.CookedValue } } } catch {}
      Get-Process | ? { $_.Path -and -not $own.ContainsKey($_.Id) } | Group-Object Name | % {
        $g = $_.Group; $mb = 0; foreach ($p in $g) { if ($gpu.ContainsKey($p.Id)) { $mb += $gpu[$p.Id] } }
        $w = $g | ? { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object -First 1
        [pscustomobject]@{ name = $_.Name; gpuMB = [int]($mb / 1MB); window = [bool]$w; label = $(if ($g[0].Description) { $g[0].Description } else { $_.Name }) }
      } | ? { $_.gpuMB -ge 20 -or $_.window } | ConvertTo-Json -Compress`);
    const chosen = new Set((st.apps || []).map(s => s.toLowerCase()));
    const out = list.filter(p => !PROTECTED.test(p.name)).map(p => ({ ...p, on: st.apps ? chosen.has(p.name.toLowerCase()) : p.gpuMB >= 50 }));
    // Apps chosen before that aren't running right now stay in the list
    for (const n of st.apps || []) if (!out.some(p => p.name.toLowerCase() === n.toLowerCase())) out.push({ name: n, label: n, gpuMB: 0, window: false, on: true, notRunning: true });
    return out.sort((a, b) => b.gpuMB - a.gpuMB || a.label.localeCompare(b.label));
  }

  async function closeApps(names) {
    if (!names.length) return [];
    const res = await psJson(`
      $run=@(); foreach ($k in 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run') {
        $p = Get-ItemProperty $k -ErrorAction SilentlyContinue; if ($p) { $p.PSObject.Properties | ? { $_.Name -notmatch '^PS' } | % { $run += [string]$_.Value } } }
      ${OWN}
      function Mine($n) { Get-Process -Name $n -ErrorAction SilentlyContinue | ? { -not $own.ContainsKey($_.Id) } }
      $res = @()
      foreach ($n in @(${names.map(q).join(',')})) {
        $all = Mine $n; if (-not $all) { continue }                  # only Orbit's own copy is running: nothing to close
        $path = ($all | ? Path | Select-Object -First 1).Path
        $cmd = $run | ? { $_ -match [regex]::Escape('\\' + $n + '.exe') } | Select-Object -First 1
        if (-not $cmd -and $path) { $cmd = '"' + $path + '"' }
        foreach ($p in $all) { & taskkill.exe /PID $p.Id 2>$null | Out-Null }   # normal close, like clicking X
        $res += [pscustomobject]@{ name = $n; cmd = $cmd; closed = $false; left = '' }
      }
      Start-Sleep -Seconds 6
      foreach ($r in $res) {
        $left = Mine $r.name
        if (-not $left) { $r.closed = $true; continue }
        if (-not ($left | ? { $_.MainWindowHandle -ne 0 })) { $left | Stop-Process -Force -ErrorAction SilentlyContinue; $r.closed = $true }   # tray / background only
        else { $r.left = 'asked to save' }                                                                                                 # a window is still open (unsaved work?)
      }
      $res | ConvertTo-Json -Compress`, 90000);
    for (const r of res) log('game mode closed', r.name, r.closed ? 'ok' : r.left);
    return res;
  }

  // ---------- Local assistant (optional) ----------
  // Asks it to go quiet while a game runs. POST /api/sleep {on}. False when there is none or it doesn't answer.
  const ASSISTANT = /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(A.url || '') ? A.url : '';
  async function sleepAssistant(on) {
    if (!ASSISTANT) return false;
    try {
      const r = await fetch(ASSISTANT + '/api/sleep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }), signal: AbortSignal.timeout(on ? 20000 : 8000) });
      const j = r.ok ? await r.json().catch(() => ({})) : null;
      if (j && j.ok !== false) { log('game mode: assistant', on ? 'asleep' : 'awake', j.freedMB ? j.freedMB + ' MB' : ''); return true; }
    } catch {}
    return false;
  }
  // Game mode on. Returns 'asleep' or false (not running).
  async function quietAssistant() {
    if (!ASSISTANT) return false;
    if (await sleepAssistant(true)) return 'asleep';
    // Slow to answer isn't dead: if it still answers, leave it running and wake it when game mode goes off
    const alive = await fetch(ASSISTANT + '/api/status', { signal: AbortSignal.timeout(10000) }).then(r => r.ok).catch(() => false);
    if (alive) { log('game mode: assistant slow to answer, left running'); return 'asleep'; }
    return false;
  }
  const wakeAssistant = () => sleepAssistant(false);      // game mode off

  // ---------- Claude ----------
  // Never closed. In game mode every Claude process (the app and its Claude Code sessions) runs at the lowest
  // priority with Windows' Efficiency mode, and its window is minimised so it stops drawing. On exit: normal again.
  async function throttleClaude(on, before = {}, { minimise = true } = {}) {
    const o = await ps(`
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class OrbitEco {
  [StructLayout(LayoutKind.Sequential)] public struct PPT { public uint Version; public uint ControlMask; public uint StateMask; }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr h, int cls, ref PPT info, int size);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
  public static bool Eco(int pid, bool on) {
    IntPtr h = OpenProcess(0x0200, false, pid); if (h == IntPtr.Zero) return false;
    PPT p = new PPT(); p.Version = 1; p.ControlMask = 1; p.StateMask = on ? 1u : 0u;
    bool ok = SetProcessInformation(h, 4, ref p, Marshal.SizeOf(p)); CloseHandle(h); return ok;
  }
}
"@
      $on = ${on ? '$true' : '$false'}
      $before = ConvertFrom-Json ${q(JSON.stringify(before || {}))}
      $n = 0; $prios = @{}
      foreach ($p in @(Get-Process claude -ErrorAction SilentlyContinue)) {
        if ($on) { try { $prios[[string]$p.Id] = $p.PriorityClass.ToString() } catch {} }
        $back = $before.([string]$p.Id); if (-not $back -or $back -eq 'Idle') { $back = 'Normal' }   # each process gets its own priority back (never Idle: that is only ever Orbit's doing)
        try { $p.PriorityClass = $(if ($on) { 'Idle' } else { $back }) } catch {}
        if ([OrbitEco]::Eco($p.Id, $on)) { $n++ }
        if ($on -and ${minimise ? '$true' : '$false'} -and $p.MainWindowHandle -ne 0) { [void][OrbitEco]::ShowWindowAsync($p.MainWindowHandle, 6) }   # minimise
      }
      [pscustomobject]@{ n = $n; prios = $prios } | ConvertTo-Json -Compress`);
    let r = { n: 0, prios: {} }; try { r = JSON.parse(o); } catch {}
    log('game mode: claude', on ? 'slowed' : 'back to normal', r.n);
    return r;
  }

  // ---------- Everything else that runs ----------
  // Called when game mode starts and again once the game's window is up (for programs opened in between)
  function quietApps(gamePid = 0) {
    try {
      const k = keep() || {}, had = Object.keys(st.quiet || {}).length;
      st.quiet = quiet.quiet({ keep: { ...k, pids: [...(k.pids || []), gamePid].filter(Boolean) }, soft: [A.dir], before: st.quiet || {} });
      save();
      const n = Object.keys(st.quiet).length; if (n !== had) log('game mode: programs kept quiet', n);
    } catch (e) { log('game mode quiet', e.message); }
  }
  function unquietApps() {
    const q0 = st.quiet; st.quiet = null; if (!q0) return;
    try { log('game mode: programs back to normal', quiet.restore(q0)); } catch (e) { log('game mode unquiet', e.message); }
    save();
  }

  // Total dedicated graphics memory in use (MB), from Windows' per-process counters
  async function gpuUsedMB() {
    const o = await ps(`try { $s = (Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage' -ErrorAction Stop).CounterSamples | Measure-Object CookedValue -Sum; [int]($s.Sum / 1MB) } catch { 0 }`);
    return +o || 0;
  }

  // ---------- Power plan ----------
  // A PC with ASUS's "Turbo" plan always gets that one. Once Turbo has been used here, "High performance" and
  // "Ultimate" are never used on this PC, not even when Turbo has gone: Turbo may carry a battery workaround
  // (processor boost off), and the others would undo it.
  // Every other PC gets its own fastest setting (pickPlan below). Whatever was on before comes back afterwards.
  if (/^Turbo$/i.test(st.planName || '')) st.turboOnly = true;
  // Windows 11 laptops often have one plan only; there it is the "Power mode" slider (Best performance) that counts
  const OVERLAY = `Add-Type -Name P -Namespace OrbitPower -MemberDefinition '[DllImport("powrprof.dll")] public static extern uint PowerGetActualOverlayScheme(out Guid g); [DllImport("powrprof.dll")] public static extern uint PowerSetActiveOverlayScheme(Guid g);'
      function Get-Mode { $g = [Guid]::Empty; if ([OrbitPower.P]::PowerGetActualOverlayScheme([ref]$g) -eq 0) { $g.ToString() } }`;
  async function readPlans() {
    const o = await ps(`powercfg /getactivescheme; '==='; powercfg /l`), [a, l] = o.split('===');
    const rx = /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\s+\((.+)\)/i;      // the words around it depend on Windows' language
    const list = String(l || '').split(/\r?\n/).map(x => x.match(rx)).filter(Boolean).map(m => ({ g: m[1].toLowerCase(), n: m[2] }));
    const act = (String(a || '').match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i) || [''])[0].toLowerCase();
    return { list, act };
  }
  async function fastPlan() {
    const { list, act } = await readPlans(); if (!act) return null;
    const p = pickPlan(list, act, st.turboOnly);
    if (p.plan) {
      if (/^Turbo$/i.test(p.name)) st.turboOnly = true;
      if (p.plan !== act) await ps(`powercfg /setactive ${p.plan}`);
      return { before: act, now: p.plan, name: p.name };
    }
    if (!p.mode) return { before: act, now: act, name: '' };
    const o = await ps(`${OVERLAY}
      $b = Get-Mode; if ($b -and $b -ne '${BEST_MODE}') { [void][OrbitPower.P]::PowerSetActiveOverlayScheme([Guid]'${BEST_MODE}') }; "$b $(Get-Mode)"`);
    const [mb, mn] = o.split(/\s+/);
    return { before: act, now: act, name: mn === BEST_MODE ? 'Best performance' : '', mode: mb && mn && mb !== mn ? mb : null };
  }
  const setMode = g => ps(`${OVERLAY}\n[void][OrbitPower.P]::PowerSetActiveOverlayScheme([Guid]'${g}')`);
  // What game mode would use on this PC (nothing is changed)
  async function powerInfo() {
    try { const { list, act } = await readPlans(), p = pickPlan(list, act, st.turboOnly); return { name: p.plan ? p.name : p.mode ? 'Best performance' : '' }; } catch { return { name: '' }; }
  }

  // ---------- Windows' own game settings ----------
  // Windows Game Mode on, and Xbox Game Bar's background recording ("record what happened") off while playing.
  // The values from before are kept in data\gamemode.json and put back when game mode ends, even after a crash.
  const TWEAKS = [
    { key: 'HKCU:\\Software\\Microsoft\\GameBar', name: 'AutoGameModeEnabled', value: 1 },
    { key: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', name: 'HistoricalCaptureEnabled', value: 0 }
  ];
  async function applyTweaks() {
    const o = await ps('$r = @()' + TWEAKS.map(t => `
      $k = ${q(t.key)}; if (-not (Test-Path $k)) { New-Item $k -Force | Out-Null }
      $b = (Get-ItemProperty $k -Name ${q(t.name)} -ErrorAction SilentlyContinue).${t.name}
      Set-ItemProperty $k -Name ${q(t.name)} -Value ${t.value} -Type DWord
      $r += [pscustomobject]@{ key = $k; name = ${q(t.name)}; before = $b }`).join('\n') + '\nConvertTo-Json @($r) -Compress');
    try { const v = JSON.parse(o); return Array.isArray(v) ? v : [v]; } catch { return []; }
  }
  async function restoreTweaks(list) {
    if (!list || !list.length) return;
    await ps(list.map(t => t.before == null
      ? `Remove-ItemProperty ${q(t.key)} -Name ${q(t.name)} -ErrorAction SilentlyContinue`
      : `Set-ItemProperty ${q(t.key)} -Name ${q(t.name)} -Value ${+t.before} -Type DWord`).join('\n'));
  }

  // ---------- The game itself (once its window is up) ----------
  // High priority (never Realtime: that can freeze the mouse and sound); a game whose anti-cheat refuses is left as it is.
  // (Low counts too: a game started by a launcher that runs at low priority starts low itself.)
  // Its .exe is set to use the NVIDIA card in Windows' graphics settings, unless the owner already chose something there.
  async function gameFound(pid) {
    if (!st.on || !pid) return;
    quietApps(pid);
    const o = await ps(`
      $p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if (-not $p) { return }
      $prio = 'kept'; try { if ('Normal','BelowNormal','Idle' -contains [string]$p.PriorityClass) { $p.PriorityClass = 'High'; $prio = 'high' } } catch { $prio = 'refused' }
      $gpu = 'kept'; $exe = $p.Path
      if ($exe) { $k = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'; if (-not (Test-Path $k)) { New-Item $k -Force | Out-Null }
        if ($null -eq (Get-ItemProperty $k -Name $exe -ErrorAction SilentlyContinue)) { Set-ItemProperty $k -Name $exe -Value 'GpuPreference=2;'; $gpu = 'nvidia' } }
      "$prio $gpu $($p.ProcessName)"`);
    log('game mode: game window', pid, o);
  }

  // ---------- Watch mode (a TV app or video is open) ----------
  // Lighter than game mode: Claude only drops to low priority (not minimised), nothing is closed. Saved to disk too.
  async function watch(on) {
    if (on === !!st.watch || (on && st.on)) return;
    if (on) { const cl = await throttleClaude(true, {}, { minimise: false }); st.watch = { at: Date.now(), prios: cl.prios }; }
    else { const w = st.watch; st.watch = null; if (w) await throttleClaude(false, w.prios); }
    save(); log('watch mode', on ? 'on' : 'off');
  }

  // Orbit (re)started: anything left on by a game or app that is no longer running is put back
  async function recover(running) {
    if (st.on && st.autoFor && !running) { log('game mode: left on after a restart, putting everything back'); await exit({ auto: true }); return; }
    if (!st.on && st.quiet) unquietApps();
    if (st.watch && !running) await watch(false);
    if (!st.on && st.tweaks && st.tweaks.length) { await restoreTweaks(st.tweaks); st.tweaks = null; save(); }
    // Left over by an older Orbit whose game mode switched off half-way (Claude left slowed, assistant left quiet)
    if (!st.on && st.claude && st.claude.slowed) { await throttleClaude(false, st.claude.prios); st.claude = null; save(); }
    if (!st.on && st.assistant) { st.assistant = false; save(); await wakeAssistant(); }
  }

  // ---------- On / off ----------
  // Switching on and off each run in steps that take several seconds. They never overlap: switching off waits until
  // switching on has finished (a game that closes, or seems to close, right after it starts used to switch game mode
  // off half-way, and the on steps then slowed Claude with nothing left to undo them), and the
  // on steps stop early once game mode is already off again.
  let entering = null, leaving = null;
  async function enter({ auto = false, from = '', game = '', id = '' } = {}) {
    if (st.on) { if (auto && id && st.autoFor && st.autoFor !== id) { st.autoFor = id; save(); } return { ok: true, already: true }; }
    if (auto && !st.auto) return { ok: false, reason: 'auto-off' };
    if (auto && st.optOut && game && norm(st.optOut.game) === norm(game) && Date.now() - st.optOut.at < 6 * 3600e3) return { ok: false, reason: 'opted-out' };
    Object.assign(st, { on: true, since: Date.now(), autoFor: auto ? id || game : null });
    save();
    log('game mode on', auto ? `(auto: ${game || 'game'})` : '', from);
    const run = (async () => {
      // One game right after another: the last switch-off still needs its list of what to put back, so the list is
      // only cleared once it has finished.
      if (leaving) await leaving;
      Object.assign(st, { closed: [], planBefore: null, planNow: null, claude: null, assistant: false, freedMB: 0 }); save();
      if (st.watch) await watch(false);
      const off = () => { if (st.on) return false; log('game mode: switched off while switching on, stopping here'); return true; };
      try {
        busy = 'Closing apps…';
        const c = currentGame(); if (c && c.kind === 'media') closeRunning();
        if (from === 'assistant') await sleep(4000);                 // let it finish saying "game mode"
        if (off()) return;
        quietApps();
        const gpuBefore = await gpuUsedMB();
        st.assistant = await quietAssistant(); save();
        if (off()) return;
        const cl = await throttleClaude(true); st.claude = { slowed: cl.n, prios: cl.prios };
        save();
        if (off()) return;
        if (st.apps && st.apps.length) { st.closed = await closeApps(st.apps); save(); }
        if (off()) return;
        const pl = await fastPlan();
        if (pl) { st.planBefore = pl.before; st.planNow = pl.now; st.planName = pl.name; st.modeBefore = pl.mode || null; save(); }
        if (!st.tweaks) { st.tweaks = await applyTweaks(); save(); }
        if (off()) return;
        if (helper) helper.gaming(true);
        await sleep(3000);                                       // let the graphics card hand the memory back
        const gpuAfter = await gpuUsedMB();
        st.freedMB = gpuBefore && gpuAfter ? Math.max(0, gpuBefore - gpuAfter) : 0; save();
        log('game mode: graphics memory freed', st.freedMB, 'MB');
      } catch (e) { log('game mode enter', e.message); }
      finally { busy = ''; }
    })();
    entering = run; run.finally(() => { if (entering === run) entering = null; });
    return { ok: true };
  }

  // auto: the game closed (or Orbit restarted after one), so it may switch on again by itself next time
  async function exit({ auto = false } = {}) {
    if (!st.on) return { ok: true, already: true };
    const c = currentGame();
    st.on = false; st.autoFor = null;
    if (!auto) st.optOut = c && c.kind !== 'media' ? { game: c.title, at: Date.now() } : st.lastAutoGame ? { game: st.lastAutoGame, at: Date.now() } : null;
    save();
    log('game mode off', auto ? '(game closed)' : '');
    const run = (async () => {
      if (entering) { busy = 'Finishing game mode…'; await entering; }      // undo only once everything it did is known
      try {
        busy = 'Starting your apps again…';
        unquietApps();
        if (helper) helper.gaming(false);
        if (st.tweaks) { await restoreTweaks(st.tweaks); st.tweaks = null; save(); }
        if (st.planBefore && st.planNow && st.planBefore !== st.planNow) await ps(`powercfg /setactive ${st.planBefore}`);
        if (st.modeBefore) { await setMode(st.modeBefore); st.modeBefore = null; }
        for (const r of st.closed || []) if (r.closed && r.cmd) { start(r.cmd); await sleep(400); }
        if (st.claude && st.claude.slowed) await throttleClaude(false, st.claude.prios);
        if (st.assistant) await wakeAssistant();
        st.closed = []; st.claude = null; st.assistant = false; st.freedMB = 0; st.planBefore = st.planNow = null; save();
      } catch (e) { log('game mode exit', e.message); }
      finally { busy = ''; }
    })();
    leaving = run; run.finally(() => { if (leaving === run) leaving = null; });
    return { ok: true };
  }

  async function setApps(list) {
    st.apps = (list || []).map(String).filter(n => !PROTECTED.test(n));
    save();
    // Already in game mode (e.g. it switched on by itself before the list was chosen): close them now
    if (st.on) (async () => { const more = await closeApps(st.apps.filter(n => !(st.closed || []).some(r => r.name === n))); st.closed = [...(st.closed || []), ...more]; save(); })().catch(e => log('game mode apps', e.message));
    return { ok: true, apps: st.apps };
  }
  function setAuto(v) { st.auto = !!v; save(); return { ok: true, auto: st.auto }; }
  function noteAutoGame(game) { if (game) { st.lastAutoGame = game; save(); } }
  function clearOptOut() { if (st.optOut) { st.optOut = null; save(); } }

  function status() {
    return { on: st.on, since: st.since || 0, auto: st.auto, apps: st.apps, busy, watch: !!st.watch, helper: helper ? helper.status() : null,
      closed: (st.closed || []).map(r => ({ name: r.name, closed: r.closed, left: r.left })),
      quiet: st.on ? Object.keys(st.quiet || {}).length : 0, claude: st.claude, assistant: st.assistant, freedMB: st.on ? st.freedMB || 0 : 0, plan: st.on ? st.planName || '' : '' };
  }

  // Was game mode switched on by itself for this game? names: its id, title and program names (another program only knows the program)
  const isFor = names => !!(st.on && st.autoFor && [...names].some(n => norm(n) && norm(n) === norm(st.autoFor)));

  return { powerInfo, isFor, quietApps, enter, exit, status, candidates, setApps, setAuto, noteAutoGame, clearOptOut, isOn: () => st.on, autoFor: () => st.on && st.autoFor,
    gameFound, watch, recover, throttleClaude, closeApps };
};
