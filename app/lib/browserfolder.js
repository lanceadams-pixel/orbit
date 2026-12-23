// Who is using a browser sign-in folder? Edge and Brave allow one program per folder: a second one hands its page to
// the first and quits at once. So a hidden reader left running (Edge restarts itself after an update, and Orbit then
// loses track of it) stops every app that shares its folder from opening. This finds that program and closes it.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// The browser keeps this file locked for as long as it runs, and removes it when it closes: a quick, certain check
function inUse(profile) {
  try { fs.closeSync(fs.openSync(path.join(profile, 'lockfile'), 'r+')); return false; } catch (e) { return e.code !== 'ENOENT'; }
}

// The main program(s) running on exactly this folder (not its helper processes): [{ pid, hidden }]
function owners(profile) {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='brave.exe'" | ? { $_.CommandLine -and $_.CommandLine -notmatch '--type=' } | % { "$($_.ProcessId)|$($_.CommandLine)" }`;
  return new Promise(done => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + ps], { windowsHide: true, timeout: 15000, maxBuffer: 4e6 },
    (e, out) => done(parse(String(out || ''), profile))));
}
function parse(out, profile) {
  const want = path.resolve(profile).toLowerCase(), list = [];
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(\d+)\|(.*)$/); if (!m) continue;
    const d = m[2].match(/"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=(\S+)/); if (!d) continue;
    if (path.resolve(d[1] || d[2] || d[3]).toLowerCase() === want) list.push({ pid: +m[1], hidden: /--headless/.test(m[2]) });
  }
  return list;
}

const kill = pid => new Promise(done => execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }, () => done()));

// Closes a hidden reader that still holds this folder. Never a window someone can see. Costs nothing when the folder is free.
// → { closed: how many, open: the program id of a visible window on this folder, or 0 }
async function free(profile, log = () => {}) {
  if (!inUse(profile)) return { closed: 0, open: 0 };
  const list = await owners(profile), hidden = list.filter(o => o.hidden), seen = list.find(o => !o.hidden);
  for (const o of hidden) { log('closing a left-over hidden browser', o.pid); await kill(o.pid); }
  if (!seen) for (let i = 0; i < 50 && inUse(profile); i++) await sleep(150);
  return { closed: hidden.length, open: seen ? seen.pid : 0 };
}

module.exports = { inUse, owners, parse, free, kill };
