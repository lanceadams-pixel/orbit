// Saving and loading Orbit's own data files without ever leaving a half-written one.
// A power cut (or a crash) in the middle of a plain write leaves a cut-off file, and
// the next start would see broken JSON and begin with empty play times and settings.
const fs = require('fs');

const parse = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

// Write to a second file first, then swap it in. The last good copy is kept as .bak.
function writeJson(file, obj, indent) {
  const text = JSON.stringify(obj, null, indent);
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, text);
    try { parse(file); fs.copyFileSync(file, file + '.bak'); } catch {} // only a readable file becomes the backup
    fs.renameSync(tmp, file);
  } catch {
    // Another program (antivirus, a backup) can hold the file for a moment: write it directly then.
    fs.writeFileSync(file, text);
    try { fs.unlinkSync(tmp); } catch {}
  }
}

// The file, or its last good copy when the file is broken, or the fallback.
function readJson(file, fallback) {
  try { return parse(file); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    try { return parse(file + '.bak'); } catch { return fallback; }
  }
}

module.exports = { writeJson, readJson };
