# Pauses or resumes a game process (like a console's home menu freezing the game).
# Usage: proc.ps1 -Action suspend|resume -ProcessId <pid>
param([string]$Action, [int]$ProcessId)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @'
using System; using System.Runtime.InteropServices;
public class GameProc {
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("ntdll.dll")] static extern int NtSuspendProcess(IntPtr h);
  [DllImport("ntdll.dll")] static extern int NtResumeProcess(IntPtr h);
  public static int Run(string action, int pid) {
    IntPtr h = OpenProcess(0x0800, false, pid);   // PROCESS_SUSPEND_RESUME
    if (h == IntPtr.Zero) return -1;
    try { return action == "suspend" ? NtSuspendProcess(h) : NtResumeProcess(h); } finally { CloseHandle(h); }
  }
}
'@
[GameProc]::Run($Action, $ProcessId)
