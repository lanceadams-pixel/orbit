// Small Windows API helpers (via koffi): foreground window, keyboard/mouse input, process names.
const koffi = require('koffi');
const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');

const POINT = koffi.struct('POINT', { x: 'long', y: 'long' });

const GetForegroundWindow = user32.func('void* __stdcall GetForegroundWindow()');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(void* h, _Out_ uint32* pid)');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(void* h)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(void* h, int cmd)');
const IsIconic = user32.func('bool __stdcall IsIconic(void* h)');
const keybd_event = user32.func('void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr extra)');
const mouse_event = user32.func('void __stdcall mouse_event(uint32 flags, int32 dx, int32 dy, int32 data, uintptr extra)');
const VkKeyScanW = user32.func('int16 __stdcall VkKeyScanW(uint16 ch)');
const MapVirtualKeyW = user32.func('uint32 __stdcall MapVirtualKeyW(uint32 code, uint32 type)');
const GetKeyState = user32.func('int16 __stdcall GetKeyState(int vk)');
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT* p)');
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
const OpenProcess = kernel32.func('void* __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void* h)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(void* h, uint32 flags, _Out_ uint16* buf, _Inout_ uint32* size)');

function foregroundPid() {
  const h = GetForegroundWindow(); if (!h) return 0;
  const out = [0]; GetWindowThreadProcessId(h, out); return out[0];
}

// Every running program: { pid, ppid, name } (lower case, no .exe). A few milliseconds, no helper program needed.
const PROCESSENTRY = koffi.struct('PROCESSENTRY32W', { dwSize: 'uint32', usage: 'uint32', pid: 'uint32', heap: 'uintptr', module: 'uint32', threads: 'uint32', ppid: 'uint32', base: 'int32', flags: 'uint32', exe: koffi.array('char16', 260, 'String') });
const CreateToolhelp32Snapshot = kernel32.func('void* __stdcall CreateToolhelp32Snapshot(uint32 flags, uint32 pid)');
const Process32FirstW = kernel32.func('bool __stdcall Process32FirstW(void* h, _Inout_ PROCESSENTRY32W* e)');
const Process32NextW = kernel32.func('bool __stdcall Process32NextW(void* h, _Inout_ PROCESSENTRY32W* e)');
function processes() {
  const out = [], h = CreateToolhelp32Snapshot(2, 0); if (!h) return out;
  try {
    const e = { dwSize: koffi.sizeof(PROCESSENTRY), usage: 0, pid: 0, heap: 0, module: 0, threads: 0, ppid: 0, base: 0, flags: 0, exe: '' };
    for (let ok = Process32FirstW(h, e); ok; ok = Process32NextW(h, e)) out.push({ pid: e.pid, ppid: e.ppid, name: String(e.exe).replace(/\.exe$/i, '').toLowerCase() });
  } finally { CloseHandle(h); }
  return out;
}
// The program file a process runs ('' if Windows won't say)
function processPath(pid) {
  const h = pid && OpenProcess(0x1000, false, pid); if (!h) return '';
  try { const buf = new Uint16Array(1024), size = [1024]; return QueryFullProcessImageNameW(h, 0, buf, size) ? String.fromCharCode(...buf.subarray(0, size[0])) : ''; } finally { CloseHandle(h); }
}

const nameCache = new Map();
// Program file name (lower case, no .exe) of a process, cached for 10 s (Windows gives old process numbers to new programs)
function processName(pid) {
  if (!pid) return '';
  const c = nameCache.get(pid); if (c && Date.now() - c.at < 10000) return c.name;
  let name = '';
  const h = OpenProcess(0x1000, false, pid);   // PROCESS_QUERY_LIMITED_INFORMATION
  if (h) {
    const buf = new Uint16Array(1024), size = [1024];
    if (QueryFullProcessImageNameW(h, 0, buf, size)) name = String.fromCharCode(...buf.subarray(0, size[0])).split('\\').pop().replace(/\.exe$/i, '').toLowerCase();
    CloseHandle(h);
  }
  if (nameCache.size > 500) nameCache.clear();
  nameCache.set(pid, { name, at: Date.now() });
  return name;
}

// Keys: virtual-key codes with scan codes, "extended" set for arrows
const KEYS = {
  up: [0x26, 0x48, 1], down: [0x28, 0x50, 1], left: [0x25, 0x4B, 1], right: [0x27, 0x4D, 1],
  enter: [0x0D, 0x1C, 0], escape: [0x1B, 0x01, 0], space: [0x20, 0x39, 0], tab: [0x09, 0x0F, 0],
  shift: [0x10, 0x2A, 0], alt: [0x12, 0x38, 0], backspace: [0x08, 0x0E, 0], f: [0x46, 0x21, 0],
  ctrl: [0x11, 0x1D, 0], v: [0x56, 0x2F, 0], b: [0x42, 0x30, 0], win: [0x5B, 0x5B, 1],
  volup: [0xAF, 0, 1], voldown: [0xAE, 0, 1], mute: [0xAD, 0, 1],
  // desktop YouTube shortcuts (PC mode): k play/pause, j/l 10 s back/forward, c captions, / search
  k: [0x4B, 0x25, 0], j: [0x4A, 0x24, 0], l: [0x4C, 0x26, 0], c: [0x43, 0x2E, 0], slash: [0xBF, 0x35, 0]
};
function keyDown(k) { const [vk, sc, ext] = KEYS[k]; keybd_event(vk, sc, ext ? 1 : 0, 0); }
function keyUp(k) { const [vk, sc, ext] = KEYS[k]; keybd_event(vk, sc, (ext ? 1 : 0) | 2, 0); }
function tap(...keys) { keys.forEach(keyDown); keys.slice().reverse().forEach(keyUp); }

function moveMouse(dx, dy) {
  const p = {}; if (!GetCursorPos(p)) return;
  SetCursorPos(Math.round(p.x + dx), Math.round(p.y + dy));
}
function click(right = false) { const d = right ? 0x0008 : 0x0002, u = right ? 0x0010 : 0x0004; mouse_event(d, 0, 0, 0, 0); mouse_event(u, 0, 0, 0, 0); }
// Hold or release the left mouse button (for dragging)
function mouseButton(down) { mouse_event(down ? 0x0002 : 0x0004, 0, 0, 0, 0); }
// Type one character into whatever has the focus, on the current keyboard layout. False if the layout can't.
function typeChar(ch) {
  const r = VkKeyScanW(ch.charCodeAt(0));
  if (r === -1 || (r >> 8) & 6) return false;                     // needs Ctrl / Alt: the caller pastes it instead
  const vk = r & 0xFF, caps = /[a-z]/i.test(ch) && (GetKeyState(0x14) & 1);
  const shift = !!((r >> 8) & 1) !== !!caps, scan = MapVirtualKeyW(vk, 0) & 0xFF;
  if (shift) keyDown('shift');
  keybd_event(vk, scan, 0, 0); keybd_event(vk, scan, 2, 0);
  if (shift) keyUp('shift');
  return true;
}
function wheel(amount) { mouse_event(0x0800, 0, 0, Math.round(amount), 0); }

// Bring one of our windows to the front even when another app is in front (the Alt tap is what Windows
// requires before it lets a background program take focus).
function forceFront(hwnd) {
  if (IsIconic(hwnd)) ShowWindow(hwnd, 9);
  keybd_event(0x12, 0, 0, 0); keybd_event(0x12, 0, 2, 0);
  SetForegroundWindow(hwnd);
}
const hwndFromBuffer = buf => koffi.decode(buf, 'void*');

// Centre of the window in front, in screen pixels (null if there is none)
const RECT = koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(void* h, _Out_ RECT* r)');
function foregroundCenter() {
  const h = GetForegroundWindow(); if (!h) return null;
  const r = {}; if (!GetWindowRect(h, r)) return null;
  return { x: Math.round((r.left + r.right) / 2), y: Math.round((r.top + r.bottom) / 2) };
}

// Show or hide a program's windows on the taskbar (they keep running and playing either way)
const EnumProc = koffi.proto('bool __stdcall EnumWindowsProc(void* h, intptr lp)');
const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc* cb, intptr lp)');
const GetWindow = user32.func('void* __stdcall GetWindow(void* h, uint32 cmd)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void* h)');
const GetWindowLongPtrW = user32.func('intptr __stdcall GetWindowLongPtrW(void* h, int i)');
const SetWindowLongPtrW = user32.func('intptr __stdcall SetWindowLongPtrW(void* h, int i, intptr v)');
function windowsOf(pid) {
  const out = [];
  const cb = koffi.register((h, lp) => { const p = [0]; GetWindowThreadProcessId(h, p); if (p[0] === pid && !GetWindow(h, 4) && IsWindowVisible(h)) out.push(h); return true; }, koffi.pointer(EnumProc));
  try { EnumWindows(cb, 0); } finally { koffi.unregister(cb); }
  return out;
}
function taskbarButton(pid, on) {
  let n = 0;
  for (const h of windowsOf(pid)) {
    const ex = Number(GetWindowLongPtrW(h, -20)), want = on ? (ex & ~0x80) | 0x40000 : (ex | 0x80) & ~0x40000;   // WS_EX_TOOLWINDOW / WS_EX_APPWINDOW
    if (want === ex) continue;
    const minimized = IsIconic(h);
    ShowWindow(h, 0); SetWindowLongPtrW(h, -20, want); ShowWindow(h, minimized ? 7 : 4); n++;
  }
  return n;
}
// Minimise a program's main windows (PS held in a game)
function minimize(pid) { let n = 0; for (const h of windowsOf(pid)) { ShowWindow(h, 6); n++; } return n; }
// Keep a program's windows above all others (the small video window), or let them go back to normal
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(void* h, intptr after, int x, int y, int cx, int cy, uint32 flags)');
function topmost(pid, on) {
  let n = 0;
  for (const h of windowsOf(pid)) { SetWindowPos(h, on ? -1 : -2, 0, 0, 0, 0, 0x0013); n++; }   // NOSIZE | NOMOVE | NOACTIVATE
  return n;
}
// Xbox / XInput controllers: the buttons held on any of the four pads (0 when none is plugged in).
// Slots with no pad are only asked again every 2 seconds (asking an empty slot is slow).
let xGet = null, xEmptyAt = [0, 0, 0, 0];
try {
  const XS = koffi.struct('XINPUT_STATE', { packet: 'uint32', buttons: 'uint16', lt: 'uint8', rt: 'uint8', lx: 'int16', ly: 'int16', rx: 'int16', ry: 'int16' });
  xGet = koffi.load('xinput1_4.dll').func('uint32 __stdcall XInputGetState(uint32 i, _Out_ XINPUT_STATE* s)');
} catch {}
function xinputButtons() {
  if (!xGet) return 0;
  let bits = 0; const now = Date.now();
  for (let i = 0; i < 4; i++) {
    if (xEmptyAt[i] && now - xEmptyAt[i] < 2000) continue;
    const s = {};
    if (xGet(i, s) === 0) { xEmptyAt[i] = 0; bits |= s.buttons; } else xEmptyAt[i] = now;
  }
  return bits;
}

module.exports = { processes, processPath, xinputButtons, taskbarButton, topmost, minimize, foregroundPid, foregroundCenter, processName, keyDown, keyUp, tap, moveMouse, click, mouseButton, typeChar, wheel, forceFront, hwndFromBuffer, GetForegroundWindow };
