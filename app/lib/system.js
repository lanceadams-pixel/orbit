// "This PC" in Settings (Orbit 3.12): Wi-Fi, Bluetooth, sound output and volume, TV / laptop screen, battery
// and free space, without leaving Orbit. Nothing is downloaded: Windows' own tools (netsh, DisplaySwitch) and
// its own audio and radio APIs are used.
//  - Wi-Fi: joins only networks this PC already knows (saved password). A new network, or one that needs a
//    password, opens Windows' Wi-Fi page: Orbit never types passwords.
//  - Bluetooth: on / off and the paired devices; pairing a new device opens Windows' Bluetooth page.
//  - The power plan is only shown, never changed here (the battery workaround lives in the Turbo plan).
const fs = require('fs');
const { execFile, spawn } = require('child_process');

// Windows' audio API: the list of speakers / headphones / TV outputs, which one is the default, and the volume
const AUDIO = String.raw`
using System; using System.Text; using System.Runtime.InteropServices;
namespace OrbitAudio {
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection devs);
    int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev);
    int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice dev);
    int RegisterEndpointNotificationCallback(IntPtr c); int UnregisterEndpointNotificationCallback(IntPtr c); }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection { int GetCount(out int n); int Item(int i, out IMMDevice dev); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    int OpenPropertyStore(int access, out IPropertyStore store);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetState(out int st); }
  [StructLayout(LayoutKind.Sequential)] struct PKEY { public Guid f; public int p; }
  [StructLayout(LayoutKind.Explicit)] struct PV { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr p; [FieldOffset(16)] public IntPtr p2; }
  [ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore { int GetCount(out int n); int GetAt(int i, out PKEY k); int GetValue(ref PKEY k, out PV v); int SetValue(ref PKEY k, ref PV v); int Commit(); }
  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr n); int UnregisterControlChangeNotify(IntPtr n); int GetChannelCount(out uint n);
    int SetMasterVolumeLevel(float db, ref Guid ctx); int SetMasterVolumeLevelScalar(float v, ref Guid ctx);
    int GetMasterVolumeLevel(out float db); int GetMasterVolumeLevelScalar(out float v);
    int SetChannelVolumeLevel(uint c, float db, ref Guid ctx); int SetChannelVolumeLevelScalar(uint c, float v, ref Guid ctx);
    int GetChannelVolumeLevel(uint c, out float db); int GetChannelVolumeLevelScalar(uint c, out float v);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid ctx); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m); }
  [ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPolicyConfig {
    int GetMixFormat([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr f); int GetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string id, int d, IntPtr f);
    int ResetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string id); int SetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr a, IntPtr b);
    int GetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string id, int d, IntPtr a, IntPtr b); int SetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr a);
    int GetShareMode([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr m); int SetShareMode([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr m);
    int GetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr k, IntPtr v); int SetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string id, IntPtr k, IntPtr v);
    int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role); int SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string id, int v); }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }
  [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] class PolicyConfigClient { }
  public static class A {
    static IMMDeviceEnumerator E() { return (IMMDeviceEnumerator)new MMDeviceEnumerator(); }
    static string Name(IMMDevice d) {
      IPropertyStore s; d.OpenPropertyStore(0, out s);
      PKEY k = new PKEY(); k.f = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"); k.p = 14; PV v;
      s.GetValue(ref k, out v); return v.vt == 31 ? Marshal.PtrToStringUni(v.p) : "";
    }
    static IAudioEndpointVolume Vol() {
      IMMDevice d; E().GetDefaultAudioEndpoint(0, 1, out d); Guid g = typeof(IAudioEndpointVolume).GUID; object o;
      d.Activate(ref g, 23, IntPtr.Zero, out o); return (IAudioEndpointVolume)o;
    }
    // One line per output: id <tab> name <tab> 1 if it is the default
    public static string List() {
      IMMDeviceEnumerator e = E(); IMMDeviceCollection c; e.EnumAudioEndpoints(0, 1, out c);
      IMMDevice def; string defId = ""; if (e.GetDefaultAudioEndpoint(0, 1, out def) == 0) def.GetId(out defId);
      int n; c.GetCount(out n); StringBuilder sb = new StringBuilder();
      for (int i = 0; i < n; i++) { IMMDevice d; c.Item(i, out d); string id; d.GetId(out id); sb.Append(id + "\t" + Name(d) + "\t" + (id == defId ? "1" : "0") + "\n"); }
      return sb.ToString();
    }
    public static void SetDefault(string id) { IPolicyConfig p = (IPolicyConfig)new PolicyConfigClient(); for (int r = 0; r < 3; r++) p.SetDefaultEndpoint(id, r); }
    public static int GetVolume() { float v; Vol().GetMasterVolumeLevelScalar(out v); return (int)Math.Round(v * 100); }
    public static bool GetMute() { bool m; Vol().GetMute(out m); return m; }
    public static void SetVolume(int pct) { Guid g = Guid.Empty; IAudioEndpointVolume v = Vol(); v.SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, pct)) / 100f, ref g); if (pct > 0) v.SetMute(false, ref g); }
  }
}`;

// Windows' radio switches (Wi-Fi, Bluetooth): the same switches as the Action Center
const RADIOS = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' })[0]
function Await($t, $type) { $x = $asTask.MakeGenericMethod($type).Invoke($null, @($t)); [void]$x.Wait(-1); $x.Result }
[void][Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime]
[void](Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus]))
$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
`;

module.exports = function system({ log }) {
  function ps(script, timeout = 30000) {
    return new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
      Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64')],
      { windowsHide: true, timeout, maxBuffer: 8 << 20 }, (e, out) => res(String(out || '').trim())));
  }
  // PowerShell also treats curly quotes (’ ‘) as quote marks, so they are doubled too (Wi-Fi names like "Nat’s iPhone")
  const q = s => `'${String(s).replace(/['‘’‚‛]/g, m => m + m)}'`;
  const audioType = `if (-not ('OrbitAudio.A' -as [type])) { Add-Type -TypeDefinition @'\n${AUDIO}\n'@ }`;
  const drive = l => { try { const s = fs.statfsSync(l + ':\\'); return { letter: l, freeGB: Math.round(s.bavail * s.bsize / 1e9), totalGB: Math.round(s.blocks * s.bsize / 1e9) }; } catch { return null; } };

  async function info() {
    const o = await ps(`
      $out = @{}
      try { ${audioType}
        $out.audio = @([OrbitAudio.A]::List() -split "\`n" | ? { $_ } | % { $f = $_ -split "\`t"; [pscustomobject]@{ id = $f[0]; name = $f[1]; on = $f[2] -eq '1' } })
        $out.volume = [OrbitAudio.A]::GetVolume(); $out.mute = [OrbitAudio.A]::GetMute() } catch { $out.audioError = $_.Exception.Message }
      try { ${RADIOS}
        foreach ($r in $radios) { if ($r.Kind -eq 'WiFi') { $out.wifiOn = "$($r.State)" -eq 'On' } elseif ($r.Kind -eq 'Bluetooth') { $out.btOn = "$($r.State)" -eq 'On' } } } catch {}
      $i = netsh wlan show interfaces | Out-String
      $out.ssid = if ($i -match '(?m)^\\s*SSID\\s*:\\s*(.+)$') { $matches[1].Trim() } else { '' }
      $out.signal = if ($i -match '(?m)^\\s*Signal\\s*:\\s*(\\d+)%') { [int]$matches[1] } else { 0 }
      $out.known = @(netsh wlan show profiles | % { if ($_ -match 'All User Profile\\s*:\\s*(.+)$') { $matches[1].Trim() } })
      $out.nearby = @(netsh wlan show networks | % { if ($_ -match '^SSID \\d+ : (.+)$') { $matches[1].Trim() } } | ? { $_ } | Select-Object -Unique)
      $out.bt = @(Get-PnpDevice -Class Bluetooth -PresentOnly -ErrorAction SilentlyContinue | ? { $_.InstanceId -like 'BTHENUM\\DEV_*' -or $_.InstanceId -like 'BTHLE\\DEV_*' } | % { $_.FriendlyName } | Select-Object -Unique)
      $b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($b) { $out.battery = [pscustomobject]@{ level = [int]$b.EstimatedChargeRemaining; plugged = $b.BatteryStatus -ne 1; minsLeft = $(if ($b.BatteryStatus -eq 1 -and $b.EstimatedRunTime -lt 10000) { [int]$b.EstimatedRunTime } else { $null }) } }
      $out.plan = ((powercfg /getactivescheme) -replace '.*\\((.+)\\).*', '$1').Trim()
      Add-Type -AssemblyName System.Windows.Forms
      $out.screens = [System.Windows.Forms.Screen]::AllScreens.Count
      $out | ConvertTo-Json -Compress -Depth 4`, 45000);
    let r = {}; try { r = JSON.parse(o); } catch { log('system info', o.slice(0, 300)); }
    r.drives = ['C', 'D'].map(drive).filter(Boolean);
    return r;
  }

  // Just the volume, for the quick menu (the whole list above takes a few seconds)
  async function volume() { const o = await ps(`${audioType}; [OrbitAudio.A]::GetVolume()`); return { volume: /^\d/.test(o) ? parseFloat(o) : null }; }

  async function act(b) {
    const a = b.do;
    if (a === 'audio' && b.id) { const o = await ps(`${audioType}; [OrbitAudio.A]::SetDefault(${q(b.id)}); 'ok'`); log('system: sound output', o); return { ok: o === 'ok' }; }
    if (a === 'volume') { const o = await ps(`${audioType}; [OrbitAudio.A]::SetVolume(${Math.round(+b.level || 0)}); 'ok'`); return { ok: o === 'ok' }; }
    if (a === 'radio' && /^(WiFi|Bluetooth)$/.test(b.kind)) {
      const o = await ps(`${RADIOS}; $r = $radios | ? { "$($_.Kind)" -eq ${q(b.kind)} } | Select-Object -First 1
        if (-not $r) { 'none' } else { "$(Await ($r.SetStateAsync(${q(b.on ? 'On' : 'Off')})) ([Windows.Devices.Radios.RadioAccessStatus]))" }`);
      log('system: radio', b.kind, b.on, o); return { ok: o === 'Allowed', error: o === 'none' ? `No ${b.kind === 'WiFi' ? 'Wi-Fi' : 'Bluetooth'} found.` : undefined };
    }
    if (a === 'wifi' && b.name) {
      const o = await ps(`$k = @(netsh wlan show profiles | % { if ($_ -match 'All User Profile\\s*:\\s*(.+)$') { $matches[1].Trim() } })
        if ($k -notcontains ${q(b.name)}) { 'unknown' } else { netsh wlan connect name=${q(b.name)} | Out-String }`);
      log('system: wifi connect', b.name, o.slice(0, 80));
      if (o === 'unknown') { open('ms-settings:network-wifi'); return { ok: false, error: 'This network is new to the PC: Windows will ask for its password.' }; }
      if (/success/i.test(o)) return { ok: true };
      // netsh can't handle some names (curly apostrophes, e.g. phone hotspots): Windows' own page can
      open('ms-settings:network-wifi'); return { ok: false, error: "Couldn't join from Orbit: pick it on Windows' Wi-Fi page." };
    }
    if (a === 'display' && /^(internal|external|clone|extend)$/.test(b.mode)) {
      spawn('C:\\Windows\\System32\\DisplaySwitch.exe', ['/' + b.mode], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      log('system: display', b.mode); return { ok: true };
    }
    if (a === 'open' && /^ms-settings:[a-z-]+$/.test(b.page || '')) { open(b.page); return { ok: true }; }
    return { ok: false, error: 'Unknown setting' };
  }
  const open = page => spawn('cmd.exe', ['/d', '/c', 'start', '', page], { detached: true, stdio: 'ignore', windowsHide: true }).unref();

  return { info, volume, act };
};
