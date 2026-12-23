// What a starting game is waiting for, in plain words, for the "Starting…" screen. Asked about once a second while
// that screen is up; reads the list of running programs and Steam's own notes about the game, nothing else.
const fs = require('fs');
const path = require('path');
const w32 = require('../win32');

const HELPERS = /launcher|crash|report|easyanticheat|^eac_|start_protected_game|battleye|beservice|unins|setup|redist|helper|updater/i;

// Steam's note for one game: is it being updated, and how far along
function steamState(game) {
  const id = ((game.launch && game.launch.url || '').match(/^steam:\/\/rungameid\/(\d+)$/) || [])[1];
  if (!id || !game.installDir) return null;
  try {
    const t = fs.readFileSync(path.join(path.dirname(path.dirname(game.installDir.replace(/[\\/]+$/, ''))), `appmanifest_${id}.acf`), 'utf8');
    const num = k => +((t.match(new RegExp(`"${k}"\\s+"(\\d+)"`, 'i')) || [])[1] || 0);
    const flags = num('StateFlags'), want = num('BytesToDownload'), got = num('BytesDownloaded');
    // (4 = installed, 64 = running; anything else is an update in some stage)
    return { updating: !!(flags & ~(4 | 64)) || (want > 0 && got < want), pct: want > 0 ? Math.min(99, Math.floor(got / want * 100)) : null };
  } catch { return null; }
}

// names: the game's program names (lower case, no .exe). procs: for tests.
function phase(game, names, procs = w32.processes()) {
  const on = new Set(procs.map(p => p.name.toLowerCase())), url = (game.launch && game.launch.url) || '';
  if (on.has('consent')) return { step: 'permission', text: 'Windows is asking for permission. Choose Yes on that window.' };
  if ([...names].some(n => on.has(n) && !HELPERS.test(n))) return { step: 'loading', text: 'The game is running and loading.' };
  if ([...names].some(n => on.has(n))) return { step: 'anticheat', text: 'Its anti-cheat is checking the game.' };
  if (url.startsWith('steam:')) {
    if (!on.has('steam')) return { step: 'store', text: 'Opening Steam.' };
    const s = steamState(game);
    if (s && s.updating) return { step: 'update', text: `Steam is updating the game first${s.pct != null ? `: ${s.pct}% done` : ''}.` };
    return { step: 'store', text: 'Steam is getting the game ready.' };
  }
  if (url.startsWith('com.epicgames')) return { step: 'store', text: on.has('epicgameslauncher') ? 'Epic Games is getting the game ready.' : 'Opening Epic Games.' };
  return { step: 'start', text: '' };
}

// Why it never appeared, and what helps
function failure(game, why, last) {
  const url = (game.launch && game.launch.url) || '', store = url.startsWith('steam:') ? 'Steam' : url.startsWith('com.epicgames') ? 'Epic Games' : '';
  if (why === 'exited') return 'It closed again before its window appeared. Try once more. If it keeps happening, start it from the desktop to see its own message.';
  if (why === 'no-folder') return `Orbit couldn't find where it is installed, so it can't follow it. Check that it is still installed${store ? ` in ${store}` : ''}.`;
  if (last === 'update') return `${store || 'The store'} was still updating it. Let the update finish, then start it again.`;
  if (last === 'permission') return 'Windows was waiting for a Yes on its permission window.';
  if (last === 'loading') return 'It is running, but no window ever appeared. It may have frozen while loading.';
  if (store) return `${store} opened but didn't start the game. It may be asking something: open ${store} from the taskbar and look.`;
  return 'No window appeared. Try once more, or start it from the desktop to see its own message.';
}
module.exports = { phase, failure, steamState };
