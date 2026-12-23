// Gives a game the processor to itself without closing anything.
//  - Every other program of yours drops to the lowest priority with Windows' Efficiency mode, so it only runs in
//    moments the game leaves free. Programs that make sound, carry a call or trade drop one step only (no stutter).
//  - Never touched: Windows itself, drivers, launchers (a program started by a slowed launcher starts slowed too),
//    anti-cheat, controllers and the FPS overlay, the game itself and whatever is in front.
//  - What each program had before is handed back to the caller, who keeps it on disk: it is put back exactly, also
//    after a crash. A process number that belongs to another program by then is left alone.
// All of it goes straight to Windows (koffi): no PowerShell, a few milliseconds.
const koffi = require('koffi');
const w32 = require('../win32');
const k32 = koffi.load('kernel32.dll');

const FT = koffi.struct('OQ_FILETIME', { lo: 'uint32', hi: 'uint32' });
const PPT = koffi.struct('OQ_THROTTLE', { version: 'uint32', control: 'uint32', state: 'uint32' });
const OpenProcess = k32.func('void* __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const CloseHandle = k32.func('bool __stdcall CloseHandle(void* h)');
const GetPriorityClass = k32.func('uint32 __stdcall GetPriorityClass(void* h)');
const SetPriorityClass = k32.func('bool __stdcall SetPriorityClass(void* h, uint32 cls)');
const GetProcessTimes = k32.func('bool __stdcall GetProcessTimes(void* h, _Out_ OQ_FILETIME* c, _Out_ OQ_FILETIME* e, _Out_ OQ_FILETIME* k, _Out_ OQ_FILETIME* u)');
const GetProcessInformation = k32.func('bool __stdcall GetProcessInformation(void* h, int cls, _Inout_ OQ_THROTTLE* p, uint32 size)');
const SetProcessInformation = k32.func('bool __stdcall SetProcessInformation(void* h, int cls, OQ_THROTTLE* p, uint32 size)');

const IDLE = 0x40, BELOW = 0x4000, NORMAL = 0x20;
const ACCESS = 0x1000 | 0x0200;      // ask about it, and change its settings

const KEEP = /^(system|idle|registry|memory compression|secure system|smss|csrss|wininit|winlogon|services|lsass|lsaiso|svchost|dwm|explorer|fontdrvhost|sihost|ctfmon|conhost|consent|taskhostw|runtimebroker|startmenuexperiencehost|shellexperiencehost|shellhost|textinputhost|applicationframehost|lockapp|securityhealth.*|smartscreen|msmpeng|taskmgr|audiodg|nvcontainer|nvidia.*|nvdisplay.*|nvsphelper64|igfx.*|intel.*|amd.*|radeon.*|rtk.*|realtek.*|nahimic.*|dts.*|dolby.*|asus.*|aac.*|armoury.*|rogcc.*|lghub.*|razer.*|synapse.*|icue.*|corsair.*|steelseries.*|orbit|game hub|electron|claude|steam.*|gameoverlayui.*|epic.*|eosoverlay.*|upc|ubisoft.*|eadesktop|eabackgroundservice|ealauncher.*|battle\.net.*|agent|galaxyclient.*|riotclient.*|vgc|vgtray|easyanticheat.*|eac_.*|start_protected_game|beservice.*|battleye.*|gamebar.*|gamingservices.*|xboxpcapp.*|pcsx2.*|ryujinx|yuzu|suyu|citron|sudachi|rpcs3|duckstation.*|retroarch|shadps4|cemu|dolphin.*|ppsspp.*|xemu|xenia.*|vita3k|mgba|melonds|ibox.*|ps-button.*|ds4windows|dsx|viiper|hidhide.*|antimicrox|msiafterburner|rtss.*|encoderserver.*|presentmon.*|obs(32|64)?|powershell|pwsh|cmd|windowsterminal|openconsole|node)$/i;
// Sound, calls, music and trading: one step down, no Efficiency mode
const SOFT = /^(msedge|chrome|firefox|brave|opera|vivaldi|discord.*|spotify|whatsapp.*|telegram|zoom|ms-?teams|teams|skype|ts3client.*|teamspeak|apple ?music|vlc|terminal(64)?|metatrader.*|msedgewebview2|ollama.*|llama-server|youtube music.*|.*music|pythonw?)$/i;

function withProc(pid, f) {
  const h = OpenProcess(ACCESS, false, pid); if (!h) return null;       // Windows' own, another user's, or protected by anti-cheat
  try { return f(h); } finally { CloseHandle(h); }
}
const born = h => { const c = {}, x = {}; return GetProcessTimes(h, c, x, {}, {}) ? `${c.hi}:${c.lo}` : ''; };
function throttleOf(h) { const p = { version: 1, control: 0, state: 0 }; return GetProcessInformation(h, 4, p, 12) ? [p.control, p.state] : [0, 0]; }
const setThrottle = (h, control, state) => SetProcessInformation(h, 4, { version: 1, control, state }, 12);

// One program: null if it can't be changed, else what it was before
function lower(pid, level, eco) {
  return withProc(pid, h => {
    const p = GetPriorityClass(h); if (!p) return null;
    const [c, s] = throttleOf(h), t = born(h);
    // (a program that already asked for less than this keeps its own choice)
    const change = p !== IDLE && p !== level;
    if (change && !SetPriorityClass(h, level)) return null;
    if (eco) setThrottle(h, 1, 1);
    return { p, c, s, t };
  });
}
function putBack(pid, was) {
  return withProc(pid, h => {
    if (was.t && born(h) !== was.t) return false;      // another program has this number now
    if (was.p) SetPriorityClass(h, was.p);
    setThrottle(h, was.c || 0, was.s || 0);
    return true;
  });
}

// keep: { pids: [..], dirs: ['D:\\Games\\X'], names: Set of program names }, soft: folders that only drop one step.
// before: what an earlier call returned (programs already in it are skipped). Returns the new, complete list.
function quiet({ keep = {}, soft = [], before = {} } = {}) {
  const out = { ...before }, pids = new Set((keep.pids || []).map(Number)), names = keep.names || new Set();
  const inDir = (p, dirs) => (dirs || []).some(d => d && p.startsWith(d.toLowerCase().replace(/\\+$/, '') + '\\'));
  const fg = w32.foregroundPid(), front = w32.processName(fg);
  for (const { pid, ppid, name } of w32.processes()) {
    if (pid <= 4 || pid === process.pid || pids.has(pid) || pids.has(ppid) || out[pid]) continue;
    if (KEEP.test(name) || names.has(name) || pid === fg || (front && name === front)) continue;
    const p = w32.processPath(pid).toLowerCase(); if (!p) continue;
    if (inDir(p, keep.dirs) || p.startsWith((process.env.windir || 'c:\\windows').toLowerCase() + '\\')) continue;
    const gentle = SOFT.test(name) || inDir(p, soft);
    const was = lower(pid, gentle ? BELOW : IDLE, !gentle);
    if (was) out[pid] = { n: name, ...was };
  }
  return out;
}
// Everything back as it was. Programs started meanwhile by a slowed one began slowed: they go back to normal.
function restore(before) {
  let n = 0; const list = before || {};
  if (Object.keys(list).length) for (const { pid, ppid } of w32.processes()) {
    if (list[pid] || !list[ppid]) continue;
    withProc(pid, h => { const p = GetPriorityClass(h); if (p === IDLE || p === BELOW) { const w = list[ppid]; if (w.p !== IDLE && w.p !== BELOW) SetPriorityClass(h, NORMAL); } });
  }
  for (const pid in list) if (putBack(+pid, list[pid])) n++;
  return n;
}

// Orbit's own window, picture and sound processes while a game is in front (its main process keeps normal priority:
// what it starts would inherit a lower one). Returns the way back.
function restOwn(pids, mainPid) {
  const was = {};
  for (const pid of pids) { const w = lower(pid, IDLE, true); if (w) was[pid] = w; }
  if (mainPid) { const w = withProc(mainPid, h => { const [c, s] = throttleOf(h), t = born(h), p = GetPriorityClass(h); setThrottle(h, 1, 1); return { p, c, s, t }; }); if (w) was[mainPid] = w; }
  return was;
}
const undo = list => { for (const pid in list || {}) putBack(+pid, list[pid]); };
const info = pid => withProc(pid, h => { const [c, s] = throttleOf(h); return { priority: GetPriorityClass(h), eco: !!(c & 1 && s & 1) }; });

module.exports = { quiet, restore, restOwn, undo, info, KEEP, SOFT };
