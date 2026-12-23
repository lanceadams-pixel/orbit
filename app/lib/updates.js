// "Game update ready" pop-ups (Orbit 3.12): every 15 minutes Steam's own install files (appmanifest_*.acf) are
// read; a game Steam marks as needing an update gets one pop-up (again only after it has been updated).
const fs = require('fs');
const path = require('path');

module.exports = function updates({ log, notify }) {
  const told = new Set();
  function libraries() {
    return require('./steam').libraries().filter(p => fs.existsSync(p));
  }
  function check() {
    const now = new Set();
    for (const lib of libraries()) {
      let files = []; try { files = fs.readdirSync(lib).filter(f => /^appmanifest_\d+\.acf$/.test(f)); } catch {}
      for (const f of files) {
        let t = ''; try { t = fs.readFileSync(path.join(lib, f), 'utf8'); } catch { continue; }
        const flags = +((t.match(/"StateFlags"\s+"(\d+)"/) || [])[1] || 0), name = (t.match(/"name"\s+"([^"]+)"/) || [])[1] || '';
        const id = (t.match(/"appid"\s+"(\d+)"/) || [])[1];
        if (!id || !name || /Steamworks|Redistributable|Proton/i.test(name)) continue;
        if (flags & 2) {                      // 2 = update required
          now.add(id);
          if (!told.has(id)) { told.add(id); notify('update', 'Game update ready', `${name}: Steam will download it`, { steam: id }); log('update ready', name); }
        }
      }
    }
    for (const id of [...told]) if (!now.has(id)) told.delete(id);   // updated: it may pop up again next time
  }
  setTimeout(() => { try { check(); } catch (e) { log('updates', e.message); } }, 60000);
  setInterval(() => { try { check(); } catch (e) { log('updates', e.message); } }, 15 * 60000);
  return { check };
};
