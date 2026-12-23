# Runs alongside a game started from Orbit, like a console would:
#  1. waits for the game's window
#  2. moves it to the screen Orbit is on (TV), puts it in front, minimizes Orbit
#  3. when the game closes, brings Orbit back and tells the server
# Modes: pid (emulators, -GamePid given), steam, epic (launcher games, found by watching the foreground window),
#        focus (just bring the running game back to the front).
param([string]$Mode = 'pid', [int]$GamePid = 0, [int]$Port = 7777, [string]$Id = '', [string]$Url = '', [long]$HubHwnd = 0, [string]$LogFile = "$env:TEMP\orbit-session.log", [string]$Dir = '')
$ErrorActionPreference = 'SilentlyContinue'

Add-Type @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public class GW {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, int f, int e);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  public static List<IntPtr> WindowsOf(uint pid) {
    var l = new List<IntPtr>();
    EnumWindows((h, x) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) l.Add(h); return true; }, IntPtr.Zero);
    return l;
  }
  public static RECT Mon(IntPtr h) { var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(mi); GetMonitorInfo(MonitorFromWindow(h, 2), ref mi); return mi.rcMonitor; }
  public static uint PidOf(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
}
'@
[GW]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null   # real pixels on every screen

$log = $LogFile
function Write-Log($m) { Add-Content -Path $log -Value "$(Get-Date -Format s) [$Mode $GamePid] $m" }

# The Orbit app passes its window handle
function Get-Hub {
  if ($HubHwnd -and [GW]::IsWindow([IntPtr]$HubHwnd)) { return [IntPtr]$HubHwnd }
  (Get-Process msedge | Where-Object { $_.MainWindowTitle -eq 'Orbit' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1).MainWindowHandle
}

function Set-Front($h) {
  if ([GW]::IsIconic($h)) { [GW]::ShowWindow($h, 9) | Out-Null }
  [GW]::keybd_event(0x12, 0, 0, 0); [GW]::keybd_event(0x12, 0, 2, 0)   # Alt tap lets a background app take focus
  [GW]::SetForegroundWindow($h) | Out-Null
}

# Biggest visible top-level window of a process (skips splash-size windows)
function Get-GameWindow([int]$procId) {
  $best = [IntPtr]::Zero; $area = 0
  foreach ($h in [GW]::WindowsOf([uint32]$procId)) {
    $r = New-Object GW+RECT; [GW]::GetWindowRect($h, [ref]$r) | Out-Null
    $a = ($r.R - $r.L) * ($r.B - $r.T)
    if (($r.R - $r.L) -ge 320 -and ($r.B - $r.T) -ge 240 -and $a -gt $area) { $best = $h; $area = $a }
  }
  $best
}

# Put the game window on the hub's screen. Full-screen windows are resized to fill it; windowed ones are centred.
function Move-ToHubScreen($g, $hub) {
  if (-not $hub) { return }
  $t = [GW]::Mon($hub); $m = [GW]::Mon($g)
  if ($t.L -eq $m.L -and $t.T -eq $m.T) { return }
  $r = New-Object GW+RECT; [GW]::GetWindowRect($g, [ref]$r) | Out-Null
  $full = $r.L -le $m.L -and $r.T -le $m.T -and $r.R -ge $m.R -and $r.B -ge $m.B
  if ($full) {
    [GW]::SetWindowPos($g, [IntPtr]::Zero, $t.L, $t.T, $t.R - $t.L, $t.B - $t.T, 0x0014) | Out-Null
  } else {
    $w = [Math]::Min($r.R - $r.L, $t.R - $t.L); $hh = [Math]::Min($r.B - $r.T, $t.B - $t.T)
    [GW]::SetWindowPos($g, [IntPtr]::Zero, $t.L + [int](($t.R - $t.L - $w) / 2), $t.T + [int](($t.B - $t.T - $hh) / 2), $w, $hh, 0x0014) | Out-Null
  }
  Write-Log "moved window from screen at $($m.L),$($m.T) to $($t.L),$($t.T) (fullscreen=$full)"
}

# $why: only when the game never showed a window ("exited", "no-folder", "no-window"), so Orbit can say what went wrong
function Send-Ended($why = '') {
  try { Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$Port/api/ended" -ContentType 'application/json' -Body (@{ id = $Id; why = $why; pid = $GamePid } | ConvertTo-Json) -TimeoutSec 3 | Out-Null } catch {}
}

function Restore-Hub {
  $hub = Get-Hub
  if ($hub) { Set-Front $hub; Write-Log 'game closed, hub restored' }
}

# ---------- focus: return to a game that is already running ----------
if ($Mode -eq 'focus') {
  $g = Get-GameWindow $GamePid
  if ($g -ne [IntPtr]::Zero) { $hub = Get-Hub; if ($hub) { [GW]::ShowWindow($hub, 6) | Out-Null }; Set-Front $g }
  exit
}

$hub = Get-Hub

# ---------- Steam / Epic: work out the game's install folder ----------
# Launcher games often start a small launcher first, or restart themselves, so the game is followed by
# "any program running from its install folder" rather than by one process.
$gameDir = $null; $appId = 0
if ($Mode -eq 'steam' -and $Url -match 'rungameid/(\d+)') {
  $appId = [int]$Matches[1]
  $steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam').SteamPath -replace '/', '\'
  $libs = @($steam) + (Select-String (Join-Path $steam 'steamapps\libraryfolders.vdf') -Pattern '"path"' | ForEach-Object { ($_.Line -split '"')[3] -replace '\\\\', '\' })
  foreach ($l in $libs | Select-Object -Unique) {
    $acf = Join-Path $l "steamapps\appmanifest_$appId.acf"
    if (Test-Path $acf) {
      $inst = (Select-String $acf -Pattern '"installdir"' | Select-Object -First 1).Line -split '"' | Select-Object -Index 3
      $gameDir = Join-Path $l "steamapps\common\$inst"; break
    }
  }
}
if ($Mode -eq 'epic') {
  $appName = ([Uri]::UnescapeDataString($Url) -split '[:?]')[3]   # ...apps/<namespace>:<catalog>:<AppName>?action=launch
  Get-ChildItem 'C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item' | ForEach-Object {
    $m = Get-Content $_.FullName -Raw | ConvertFrom-Json
    if ($m.AppName -eq $appName) { $gameDir = $m.InstallLocation }
  }
}
# Orbit's game list knows the folder too (the only source for games from the new Epic launcher)
if (-not $gameDir -and $Dir -and (Test-Path -LiteralPath $Dir)) { $gameDir = $Dir }
if ($gameDir) { $gameDir = $gameDir.TrimEnd('\') + '\' }
Write-Log "url=$Url dir=$gameDir"

$t0 = (Get-Date).AddSeconds(-20)
$skip = 'launcher|prelauncher|crash[-_ ]?(report|handler|pad|dump|sender|util|monitor)|report|easyanticheat|\beac\b|^eac_|start_protected_game|battleye|beservice|unins|setup|redist|helper|updater'
# Program names in the game folder: anti-cheat protected games (Fortnite, CoD) hide their path, so match by name too
$gameExes = @{}
if ($gameDir) { Get-ChildItem -LiteralPath $gameDir -Recurse -Filter *.exe -ErrorAction SilentlyContinue | ForEach-Object { $gameExes[$_.BaseName] = 1 } }
function Get-GameProcs {
  if (-not $gameDir) { return @() }
  $all = Get-Process | Where-Object { if ($_.Path) { $_.Path.StartsWith($gameDir, [StringComparison]::OrdinalIgnoreCase) } else { $gameExes.ContainsKey($_.ProcessName) } }
  # A game started directly (not by a launcher): only programs that came after it, never something that was open before
  if ($direct) { $all = $all | Where-Object { -not $_.StartTime -or $_.StartTime -ge $t0 } }
  $all
}
$direct = $Mode -eq 'pid'; $idle = 0
# The game window: the biggest window of a program in the game folder that isn't a launcher/anti-cheat helper
function Find-LauncherGame {
  $best = $null; $area = 0
  foreach ($p in Get-GameProcs) {
    if ($p.ProcessName -match $skip) { continue }
    $h = Get-GameWindow $p.Id
    if ($h -ne [IntPtr]::Zero) {
      $r = New-Object GW+RECT; [GW]::GetWindowRect($h, [ref]$r) | Out-Null
      $a = ($r.R - $r.L) * ($r.B - $r.T)
      if (($r.R - $r.L) -ge 640 -and ($r.B - $r.T) -ge 360 -and $a -gt $area) { $best = @{ h = $h; pid = $p.Id; name = $p.ProcessName }; $area = $a }
    }
  }
  $best
}
function Test-LauncherGameRunning {
  if (@(Get-GameProcs).Count -gt 0) { return $true }
  if ($appId -and (Get-ItemProperty 'HKCU:\Software\Valve\Steam').RunningAppID -eq $appId) { return $true }
  $false
}

# ---------- find the game ----------
$deadline = (Get-Date).AddSeconds($(if ($Mode -eq 'pid') { 90 } else { 300 })); $searchFrom = Get-Date
$g = [IntPtr]::Zero
while ((Get-Date) -lt $deadline) {
  if ($Mode -eq 'pid') {
    if (-not (Get-Process -Id $GamePid)) {
      # Some games start a second program and close the first one: follow whatever now runs from the game's folder
      if ($gameDir) { Write-Log 'first program closed, looking in the game folder'; $Mode = 'folder'; $deadline = (Get-Date).AddSeconds(90); continue }
      Write-Log 'game exited before showing a window'; Restore-Hub; Send-Ended 'exited'; exit
    }
    $g = Get-GameWindow $GamePid
  } else {
    if ($Mode -eq 'folder') {
      if (@(Get-GameProcs).Count) { $idle = 0 } else { $idle++ }
      if ($idle -gt 12) { Write-Log 'game exited before showing a window'; Restore-Hub; Send-Ended 'exited'; exit }
    }
    if (-not $gameDir) { Write-Log 'install folder unknown, not tracking'; Send-Ended 'no-folder'; exit }
    # Steam is updating the game first: keep waiting, the 5 minutes count from the end of the update
    if ($appId -and (Get-ItemProperty "HKCU:\Software\Valve\Steam\Apps\$appId").Updating -eq 1) { $deadline = (Get-Date).AddSeconds(300) }
    $f = Find-LauncherGame
    if ($f) { $g = $f.h; $GamePid = $f.pid; Write-Log "found $($f.name)" }
  }
  if ($g -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds $(if (((Get-Date) - $searchFrom).TotalSeconds -lt 40) { 400 } else { 1200 })   # a slow start gets the processor
}
# Nothing showed up: leave the hub where it is (never pull it over a game we couldn't see)
if ($g -eq [IntPtr]::Zero) { Write-Log 'no game window found'; Send-Ended 'no-window'; exit }

# Let the game finish going full screen, then place it (twice, in case it repositions itself while starting)
Start-Sleep -Milliseconds 1500
$g2 = Get-GameWindow $GamePid; if ($g2 -ne [IntPtr]::Zero) { $g = $g2 }
Move-ToHubScreen $g $hub
if ($hub) { [GW]::ShowWindow($hub, 6) | Out-Null }   # minimize Orbit
Set-Front $g
Start-Sleep -Seconds 3
$g2 = Get-GameWindow $GamePid; if ($g2 -ne [IntPtr]::Zero) { $g = $g2; Move-ToHubScreen $g $hub; if ([GW]::IsIconic($g)) { Set-Front $g } }
Write-Log 'game in front'
function Send-Active { try { Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$Port/api/active" -ContentType 'application/json' -Body (@{ id = $Id; pid = $GamePid } | ConvertTo-Json) -TimeoutSec 3 | Out-Null } catch {} }
Send-Active   # tells the server which program to close when the PS button is pressed

# ---------- wait for the game to close ----------
# The hub comes back as soon as the game's window closes, without waiting for the game's background
# programs (anti-cheat, crash reporter...) to finish. We keep watching a little longer in case the game
# was only restarting itself; if a game window comes back, it is put in front again.
function Find-AnyGameWindow {
  if ($Mode -eq 'pid') { if (Get-Process -Id $GamePid) { $h = Get-GameWindow $GamePid; if ($h -ne [IntPtr]::Zero) { return @{ h = $h; pid = $GamePid; name = 'game' } } }; if (-not $gameDir) { return $null } }
  Find-LauncherGame
}
function Test-StillRunning { if ($Mode -eq 'pid' -and (Get-Process -Id $GamePid)) { $true } else { Test-LauncherGameRunning } }

$hubBack = $false; $missing = 0; $gone = 0
while ($true) {
  if (-not $hubBack) {
    # Cheap check, twice a second: is the game's window still there?
    if ([GW]::IsWindow($g) -and [GW]::IsWindowVisible($g)) { $missing = 0; Start-Sleep -Milliseconds 500; continue }
    # Window gone: quick look for another window of the same program (fast), otherwise straight back to the hub.
    # A game that restarts as a new program is caught by the slower check below and put in front again.
    $h2 = Get-GameWindow $GamePid
    if ($h2 -ne [IntPtr]::Zero) { $g = $h2; continue }
    Send-Ended; Restore-Hub; $hubBack = $true; Write-Log 'game window closed, hub back'
  } else {
    # Hub is back. Watch for a few more seconds in case the game was only restarting.
    Start-Sleep -Seconds 1
    $f = Find-AnyGameWindow
    if ($f) {
      $g = $f.h; $GamePid = $f.pid; $hubBack = $false; $gone = 0
      Send-Active; $hub = Get-Hub; Move-ToHubScreen $g $hub; if ($hub) { [GW]::ShowWindow($hub, 6) | Out-Null }; Set-Front $g
      Write-Log "game came back ($($f.name)), in front again"; continue
    }
    if (Test-StillRunning) { $gone = 0 } else { $gone++ }
    if ($gone -ge 3) { break }
  }
}
Write-Log 'game fully closed'
