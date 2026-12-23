// Optional "game helper" (Orbit 3.12). Set up once from Settings > Game mode, only when the owner says yes
// (Windows asks for permission once). While a game runs it pauses Windows Update, search indexing and SysMain
// (Windows services that only an administrator can pause), and Orbit itself pauses OneDrive. Afterwards
// everything that was running is started again, also after a crash or restart.
//  - A scheduled task "Orbit game helper" runs C:\Program Files\Orbit Helper\helper.ps1 as SYSTEM at startup.
//    The script sits in a folder only an administrator can change, so nothing else can swap it.
//  - Orbit tells it a game is running with an empty file, C:\ProgramData\Orbit Helper\gaming.flag. The helper only
//    checks that the file exists (and that Orbit is running, and the file is less than 12 hours old).
//  - To remove it: Settings > Game mode > Remove the helper, or delete "Orbit game helper" in Task Scheduler and
//    the folder C:\Program Files\Orbit Helper.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const TASK = 'Orbit game helper';
const BIN = 'C:\\Program Files\\Orbit Helper';
const FLAGDIR = 'C:\\ProgramData\\Orbit Helper';
const FLAG = path.join(FLAGDIR, 'gaming.flag');

// The helper itself (runs as SYSTEM). Its "before" list is kept next to it, so a restart puts the services back.
const HELPER = String.raw`$ErrorActionPreference = 'SilentlyContinue'
$flag = 'C:\ProgramData\Orbit Helper\gaming.flag'
$state = 'C:\Program Files\Orbit Helper\paused.json'
$names = 'wuauserv', 'WSearch', 'SysMain'
function Restore-All {
  if (Test-Path $state) {
    foreach ($n in (Get-Content $state -Raw | ConvertFrom-Json)) { Start-Service -Name $n }
    Remove-Item $state -Force
  }
}
function Gaming {
  if (-not (Test-Path $flag)) { return $false }
  if (((Get-Date) - (Get-Item $flag).LastWriteTime).TotalHours -gt 12) { return $false }
  return [bool](Get-Process -Name 'Orbit' -ErrorAction SilentlyContinue)
}
Restore-All
$paused = $false; $last = Get-Date 0
while ($true) {
  $g = Gaming
  if ($g -and (-not $paused -or ((Get-Date) - $last).TotalSeconds -gt 60)) {
    $was = @(); if (Test-Path $state) { $was = @(Get-Content $state -Raw | ConvertFrom-Json) }
    foreach ($n in $names) {
      $s = Get-Service -Name $n; if ($s -and $s.Status -eq 'Running') { if ($was -notcontains $n) { $was += $n }; Stop-Service -Name $n -Force }
    }
    ConvertTo-Json @($was) | Set-Content $state
    $paused = $true; $last = Get-Date
  } elseif (-not $g -and $paused) { Restore-All; $paused = $false }
  Start-Sleep -Seconds 5
}
`;

const { writeJson, readJson } = require('./safe');
module.exports = function helper({ DATA, log }) {
  const FILE = path.join(DATA, 'helper.json');
  let st = { installed: null, checked: 0, onedrive: null };
  st = { ...st, ...readJson(FILE, {}) };
  const save = () => { try { writeJson(FILE, st, 1); } catch {} };
  let busy = '';

  function ps(script, timeout = 30000) {
    return new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
      Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64')],
      { windowsHide: true, timeout }, (e, out) => res(String(out || '').trim())));
  }
  async function check() {
    const o = await ps(`if (Get-ScheduledTask -TaskName '${TASK}' -ErrorAction SilentlyContinue) { 'yes' } else { 'no' }`);
    st.installed = o === 'yes'; st.checked = Date.now(); save();
    return st.installed;
  }
  check().catch(() => {});

  // Runs a script as administrator: Windows shows its permission box, and the owner says yes or no there.
  function elevated(script, what) {
    const file = path.join(os.tmpdir(), `orbit-helper-${what}-${Date.now()}.ps1`);
    fs.writeFileSync(file, '\ufeff' + script, 'utf8');
    return new Promise(res => {
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `try { $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${file}"'; exit $p.ExitCode } catch { exit 1223 }`],
        { windowsHide: true });
      p.on('exit', code => { try { fs.unlinkSync(file); } catch {} res(code); });
      p.on('error', () => res(-1));
    });
  }

  // afterburner: also lets MSI Afterburner start by itself, in the same go, so Windows doesn't ask a second time
  const AB = 'C:\\Program Files (x86)\\MSI Afterburner\\MSIAfterburner.exe';
  async function install({ afterburner = false } = {}) {
    if (busy) return { ok: false, error: 'Already working on it.' };
    busy = 'Setting up…';
    const script = `$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force '${BIN}' | Out-Null
New-Item -ItemType Directory -Force '${FLAGDIR}' | Out-Null
# Orbit (the signed-in user) may create and delete the flag file; only administrators may change the helper itself
& icacls.exe '${FLAGDIR}' /grant '*S-1-5-32-545:(OI)(CI)M' | Out-Null
Set-Content -Path '${BIN}\\helper.ps1' -Encoding UTF8 -Value @'
${HELPER}
'@
$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "${BIN}\\helper.ps1"'
$t = New-ScheduledTaskTrigger -AtStartup
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$u = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName '${TASK}' -Action $a -Trigger $t -Settings $s -Principal $u -Description 'Orbit: pauses Windows Update, search indexing and SysMain while a game runs. Remove from Orbit Settings > Game mode.' -Force | Out-Null
Start-ScheduledTask -TaskName '${TASK}'
${afterburner && fs.existsSync(AB) ? `try {
  $me = '${`${os.hostname()}\\${os.userInfo().username}`.replace(/'/g, "''")}'
  Register-ScheduledTask -TaskName 'Orbit Afterburner' -Force -Action (New-ScheduledTaskAction -Execute '${AB}') -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $me) -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)) -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Highest) | Out-Null
} catch {}` : ''}
exit 0`;
    const code = await elevated(script, 'install');
    busy = '';
    await check();
    log('helper install', code, st.installed);
    if (code === 1223) return { ok: false, error: 'Windows asked for permission and it was not given, so nothing was set up.' };
    return st.installed ? { ok: true } : { ok: false, error: 'Windows did not finish setting it up. Restart the PC and try again.' };
  }

  async function remove() {
    if (busy) return { ok: false, error: 'Already working on it.' };
    busy = 'Removing…';
    const script = `$ErrorActionPreference = 'SilentlyContinue'
Stop-ScheduledTask -TaskName '${TASK}'
Unregister-ScheduledTask -TaskName '${TASK}' -Confirm:$false
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | ? { $_.CommandLine -like '*Orbit Helper\\helper.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force }
$state = '${BIN}\\paused.json'
if (Test-Path $state) { foreach ($n in (Get-Content $state -Raw | ConvertFrom-Json)) { Start-Service -Name $n } }
Remove-Item '${BIN}' -Recurse -Force
Remove-Item '${FLAGDIR}' -Recurse -Force
exit 0`;
    const code = await elevated(script, 'remove');
    busy = '';
    await check();
    log('helper remove', code, st.installed);
    if (code === 1223) return { ok: false, error: 'Windows asked for permission and it was not given, so the helper is still there.' };
    return st.installed ? { ok: false, error: "It wasn't removed." } : { ok: true };
  }

  // A game started or ended
  async function gaming(on) {
    if (!st.installed) return;
    try {
      if (on) { fs.writeFileSync(FLAG, ''); } else if (fs.existsSync(FLAG)) fs.unlinkSync(FLAG);
    } catch (e) { log('helper flag', e.message); }
    // OneDrive belongs to the signed-in user, so Orbit pauses it itself (it finishes syncing when it starts again)
    if (on) {
      const o = await ps(`$p = Get-Process OneDrive -ErrorAction SilentlyContinue | Select-Object -First 1; if ($p -and $p.Path) { & $p.Path /shutdown; $p.Path }`);
      if (o) { st.onedrive = o.split(/\r?\n/).pop(); save(); log('helper: OneDrive paused'); }
    } else if (st.onedrive) {
      const exe = st.onedrive; st.onedrive = null; save();
      if (fs.existsSync(exe)) spawn(exe, ['/background'], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', e => log('helper: OneDrive', e.message)).unref();
      log('helper: OneDrive started again');
    }
  }

  return { install, remove, gaming, check, status: () => ({ installed: !!st.installed, busy }) };
};
