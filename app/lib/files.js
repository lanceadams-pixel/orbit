// Files (Orbit 3.12): Downloads, Videos, Pictures, Orbit's screenshots and USB drives, from the couch.
//  - Pictures and videos open inside Orbit; anything else opens in its Windows app.
//  - Delete always asks first (in the page) and goes to the Recycle Bin. USB drives have no Recycle Bin, so
//    the question says the file is deleted for good.
//  - Never deleted from Orbit: anything in an iCloud folder, and Witcher save backups (.zip with "witcher").
//  - Every path is checked to stay inside the folder it belongs to.
// Also watches Downloads and tells the page when a download has finished (pop-up).
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const KINDS = { picture: /\.(jpe?g|png|gif|webp|bmp|heic|avif)$/i, video: /\.(mp4|m4v|webm|mov|mkv|avi|wmv)$/i, music: /\.(mp3|m4a|flac|wav|ogg|aac)$/i,
  doc: /\.(pdf|docx?|xlsx?|pptx?|txt|rtf|csv)$/i, app: /\.(exe|msi|msix|appx)$/i, archive: /\.(zip|rar|7z|tar|gz)$/i };
const kindOf = n => Object.keys(KINDS).find(k => KINDS[k].test(n)) || 'other';
const INSIDE = /\.(jpe?g|png|gif|webp|bmp|avif|mp4|m4v|webm|mov)$/i;          // shown inside Orbit
const TEMP = /\.(crdownload|part|partial|tmp|download|opdownload)$|^~|^\./i;  // downloads still in progress
const PROTECTED = p => /icloud/i.test(p) || (/witcher/i.test(p) && /\.zip$/i.test(p));
// A folder is protected when anything inside it is (a very big folder counts as "has something" when it can't be checked fully)
function holdsProtected(dir) {
  const todo = [dir]; let n = 0;
  while (todo.length) {
    let ents = []; const d = todo.pop(); try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (PROTECTED(p) || ++n > 100000) return true;
      if (e.isDirectory() && !e.isSymbolicLink()) todo.push(p);
    }
  }
  return false;
}

module.exports = function files({ DATA, log, notify }) {
  let known = [], usbAt = 0, usb = [];
  function ps(script, timeout = 30000) {
    return new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand',
      Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64')],
      { windowsHide: true, timeout }, (e, out) => res(String(out || '').trim())));
  }
  const q = s => `'${String(s).replace(/['‘’‚‛]/g, m => m + m)}'`;

  const ready = (async () => {
    const o = await ps(`[pscustomobject]@{ downloads = (New-Object -ComObject Shell.Application).Namespace('shell:Downloads').Self.Path;
      videos = [Environment]::GetFolderPath('MyVideos'); pictures = [Environment]::GetFolderPath('MyPictures') } | ConvertTo-Json -Compress`);
    let f = {}; try { f = JSON.parse(o); } catch {}
    const home = process.env.USERPROFILE || '';
    known = [
      { id: 'downloads', name: 'Downloads', icon: '⬇', path: f.downloads || path.join(home, 'Downloads') },
      { id: 'videos', name: 'Videos', icon: '🎬', path: f.videos || path.join(home, 'Videos') },
      { id: 'pictures', name: 'Pictures', icon: '🖼', path: f.pictures || path.join(home, 'Pictures') },
      { id: 'shots', name: 'Screenshots', icon: '📸', path: path.join(DATA, 'screenshots') },
      { id: 'clips', name: 'Game clips', icon: '🎞', path: path.join(f.videos || path.join(home, 'Videos'), 'Captures') }   // Xbox Game Bar (Win+Alt+G) recordings
    ].filter(r => fs.existsSync(r.path));
    watchDownloads();
  })();

  async function roots() {
    await ready;
    if (Date.now() - usbAt > 5000) {
      usbAt = Date.now();
      const o = await ps(`@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2' | % { [pscustomobject]@{ d = $_.DeviceID; n = $_.VolumeName; free = $_.FreeSpace; size = $_.Size } }) | ConvertTo-Json -Compress`);
      let l = []; try { l = JSON.parse(o || '[]'); if (!Array.isArray(l)) l = [l]; } catch {}
      usb = l.filter(x => x && x.d && x.size).map(x => ({ id: 'usb-' + x.d[0].toLowerCase(), name: `${x.n || 'USB drive'} (${x.d})`, icon: '💾', path: x.d + '\\', usb: true }));
    }
    return [...known, ...usb];
  }
  // The real path for a folder + a relative path inside it, or null if it would leave the folder
  async function resolve(rootId, rel = '') {
    const r = (await roots()).find(x => x.id === rootId); if (!r) return null;
    const base = path.resolve(r.path), full = path.resolve(base, String(rel || ''));
    if (full !== base && !full.toLowerCase().startsWith(base.toLowerCase().replace(/\\?$/, '\\'))) return null;
    return { root: r, full };
  }

  async function list(rootId, rel) {
    const x = await resolve(rootId, rel); if (!x) return { ok: false, error: 'Folder not found' };
    let ents = []; try { ents = fs.readdirSync(x.full, { withFileTypes: true }); } catch (e) { return { ok: false, error: "Can't open this folder." }; }
    const items = [];
    for (const e of ents) {
      if (/^(desktop\.ini|thumbs\.db|\$recycle\.bin|system volume information)$/i.test(e.name) || e.name.startsWith('.')) continue;
      let st; try { st = fs.statSync(path.join(x.full, e.name)); } catch { continue; }
      const dir = st.isDirectory();
      items.push({ name: e.name, dir, size: dir ? 0 : st.size, at: st.mtimeMs, kind: dir ? 'folder' : kindOf(e.name), inside: !dir && INSIDE.test(e.name),
        locked: PROTECTED(path.join(x.full, e.name)), busy: !dir && TEMP.test(e.name) });
    }
    items.sort((a, b) => (b.dir - a.dir) || b.at - a.at);
    return { ok: true, root: x.root, rel: path.relative(path.resolve(x.root.path), x.full), items: items.slice(0, 600), more: Math.max(0, items.length - 600) };
  }

  // Pictures and videos for Orbit's viewer (videos support seeking)
  async function raw(rootId, rel, req, res) {
    const x = await resolve(rootId, rel);
    if (!x || !INSIDE.test(x.full) || !fs.existsSync(x.full)) { res.writeHead(404); return res.end(); }
    const size = fs.statSync(x.full).size, ext = path.extname(x.full).slice(1).toLowerCase();
    const type = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif',
      mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }[ext] || 'application/octet-stream';
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    const send = o => { const s = fs.createReadStream(x.full, o); s.on('error', () => res.destroy()); res.on('close', () => s.destroy()); s.pipe(res); };
    if (m && (m[1] || m[2])) {
      // "bytes=100-" from there on, "bytes=-500" the last 500 bytes
      const start = m[1] ? +m[1] : Math.max(0, size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
      if (start >= size || end < start) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      return send({ start, end });
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' });
    send();
  }

  async function open(rootId, rel) {
    const x = await resolve(rootId, rel); if (!x || !fs.existsSync(x.full)) return { ok: false, error: 'Not found' };
    if (fs.statSync(x.full).isDirectory()) return { ok: false, error: 'Folders open inside Orbit' };
    if (KINDS.app.test(x.full)) return { ok: false, error: 'Programs are not started from Files. Open it from the desktop if you trust it.' };
    spawn('explorer.exe', [x.full], { detached: true, stdio: 'ignore' }).on('error', e => log('files: open failed', e.message)).unref();   // its Windows app (no shell parsing of the name)
    log('files: open', x.full);
    return { ok: true };
  }

  async function remove(rootId, rel) {
    const x = await resolve(rootId, rel); if (!x || !rel || !fs.existsSync(x.full)) return { ok: false, error: 'Not found' };
    if (PROTECTED(x.full)) return { ok: false, error: "This one is protected: Orbit doesn't delete it." };
    const dir = fs.statSync(x.full).isDirectory();
    if (dir && holdsProtected(x.full)) return { ok: false, error: "This folder has protected files in it (iCloud or Witcher saves): Orbit doesn't delete it." };
    const o = await ps(`Add-Type -AssemblyName Microsoft.VisualBasic
      try { [Microsoft.VisualBasic.FileIO.FileSystem]::${dir ? 'DeleteDirectory' : 'DeleteFile'}(${q(x.full)}, 'OnlyErrorDialogs', 'SendToRecycleBin'); 'ok' } catch { $_.Exception.Message }`, 120000);
    log('files: delete', x.full, x.root.usb ? '(USB, permanent)' : '(Recycle Bin)', o);
    return o === 'ok' ? { ok: true, permanent: !!x.root.usb } : { ok: false, error: o || "It couldn't be deleted." };
  }

  // ---------- "Download finished" pop-ups ----------
  function watchDownloads() {
    const d = known.find(r => r.id === 'downloads'); if (!d) return;
    const seen = new Map(), told = new Set();
    try {
      fs.watch(d.path, (ev, name) => {
        if (!name || TEMP.test(name)) return;
        const full = path.join(d.path, name);
        clearTimeout(seen.get(name));
        seen.set(name, setTimeout(() => {   // finished = it exists, is new, and stopped growing
          try {
            const a = fs.statSync(full); if (a.isDirectory() || Date.now() - a.birthtimeMs > 10 * 60000) return;
            setTimeout(() => { try { const b = fs.statSync(full); if (b.size === a.size && b.size > 0 && !told.has(name + b.size)) told.add(name + b.size) && notify('download', 'Download finished', name, { root: 'downloads', rel: name }); } catch {} }, 3000);
          } catch {}
        }, 1500));
      }).on('error', e => log('files: downloads watch', e.message));
    } catch (e) { log('files: downloads watch', e.message); }
  }

  return { roots, list, raw, open, remove };
};
