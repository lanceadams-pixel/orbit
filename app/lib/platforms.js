// Platform definitions: how each one's case looks, which files belong to it,
// and where box art can be found for ROMs (libretro thumbnail system names).
// case: [width, height, depth] in px. item: what sits inside the case.
module.exports = {
  pc:     { label: 'PC',                band: 'PC',               bandBg: '#2f6bff', bandFg: '#fff', shell: '#15171c', item: 'disc', case: [300, 420, 22] },
  switch: { label: 'Nintendo Switch',   band: 'SWITCH',           bandBg: '#e60012', bandFg: '#fff', shell: '#c4000f', item: 'card', case: [262, 420, 15], exts: ['nsp', 'xci'] },
  gb:     { label: 'Game Boy',          band: 'GAME BOY',         bandBg: '#8b8f96', bandFg: '#1d1f24', shell: '#d9d6cf', item: 'cart', case: [340, 372, 26], exts: ['gb'],        libretro: 'Nintendo - Game Boy' },
  gbc:    { label: 'Game Boy Color',    band: 'GAME BOY COLOR',   bandBg: '#7b2fbf', bandFg: '#fff', shell: '#5a1f92', item: 'cart', case: [340, 372, 26], exts: ['gbc'],       libretro: 'Nintendo - Game Boy Color' },
  gba:    { label: 'Game Boy Advance',  band: 'GAME BOY ADVANCE', bandBg: '#3b3bb3', bandFg: '#fff', shell: '#2c2c8c', item: 'cart', case: [340, 372, 26], exts: ['gba'],       libretro: 'Nintendo - Game Boy Advance' },
  nes:    { label: 'NES',               band: 'NES',              bandBg: '#2b2b2b', bandFg: '#fff', shell: '#9a9a9a', item: 'cart', case: [300, 420, 26], exts: ['nes'],       libretro: 'Nintendo - Nintendo Entertainment System' },
  snes:   { label: 'Super Nintendo',    band: 'SUPER NES',        bandBg: '#5b4b9b', bandFg: '#fff', shell: '#b9b5c9', item: 'cart', case: [300, 420, 26], exts: ['sfc', 'smc'], libretro: 'Nintendo - Super Nintendo Entertainment System' },
  n64:    { label: 'Nintendo 64',       band: 'N64',              bandBg: '#1b9a4b', bandFg: '#fff', shell: '#2a2a2a', item: 'cart', case: [300, 420, 26], exts: ['z64', 'n64', 'v64'], libretro: 'Nintendo - Nintendo 64' },
  nds:    { label: 'Nintendo DS',       band: 'DS',               bandBg: '#cfd3da', bandFg: '#222', shell: '#e9ebef', item: 'card', case: [300, 340, 18], exts: ['nds'],       libretro: 'Nintendo - Nintendo DS' },
  '3ds':  { label: 'Nintendo 3DS',      band: '3DS',              bandBg: '#d6001c', bandFg: '#fff', shell: '#f1f1f1', item: 'card', case: [300, 340, 18], exts: ['3ds', 'cci'], libretro: 'Nintendo - Nintendo 3DS' },
  gc:     { label: 'GameCube',          band: 'GAMECUBE',         bandBg: '#4b3c8c', bandFg: '#fff', shell: '#1a1a1a', item: 'disc', case: [300, 420, 22], exts: ['rvz', 'gcm'], hints: ['gamecube', 'ngc', 'gc'], libretro: 'Nintendo - GameCube' },
  wii:    { label: 'Wii',               band: 'Wii',              bandBg: '#e9ecef', bandFg: '#1a8cd8', shell: '#f4f4f4', item: 'disc', case: [300, 420, 22], exts: ['wbfs'],      hints: ['wii'],     libretro: 'Nintendo - Wii' },
  ps1:    { label: 'PlayStation',       band: 'PLAYSTATION',      bandBg: '#111', bandFg: '#fff', shell: '#0d0d0d', item: 'disc', case: [300, 300, 20], exts: [],             hints: ['ps1', 'psx', 'playstation 1', 'playstation1'], libretro: 'Sony - PlayStation' },
  ps2:    { label: 'PlayStation 2',     band: 'PS2',              bandBg: '#0b2a6b', bandFg: '#fff', shell: '#0d0d0d', item: 'disc', case: [300, 420, 22], exts: [],             hints: ['ps2', 'playstation 2', 'playstation2'], libretro: 'Sony - PlayStation 2' },
  ps4:    { label: 'PlayStation 4',     band: 'PS4',              bandBg: '#00439c', bandFg: '#fff', shell: '#0d0d0d', item: 'disc', case: [300, 380, 20], exts: [] },
  media:  { label: 'TV & Video',        band: 'APP',              bandBg: '#222', bandFg: '#fff', shell: '#111', item: 'app', case: [420, 420, 10], exts: [] },
  psp:    { label: 'PSP',               band: 'PSP',              bandBg: '#222', bandFg: '#fff', shell: '#0d0d0d', item: 'disc', case: [262, 420, 16], exts: ['cso'],       hints: ['psp'],     libretro: 'Sony - PlayStation Portable' }
};

// Extensions shared by several disc platforms; the folder name decides which one.
module.exports.AMBIGUOUS_EXTS = ['iso', 'cue', 'chd', 'bin', 'pbp'];
