// Reads the PlayStation 5 controller (DualSense / DualSense Edge) straight from its HID device, over USB or
// Bluetooth (basic and enhanced report modes). Reconnects by itself when the controller turns off or switches
// between cable and Bluetooth. The controller reports 250 to 1,000 times a second; Orbit looks when it needs to know
// (read(), called from main.js) and only works out the newest report, so it costs a game next to nothing.
const HID = require('node-hid');
const { EventEmitter } = require('events');

// Button bits (same as the old helper): directions come from the D-pad or the left stick
const B = {
  UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, CROSS: 16, CIRCLE: 32, SQUARE: 64, TRIANGLE: 128,
  L1: 256, R1: 512, OPTIONS: 1024, CREATE: 2048, L2: 4096, R2: 8192, PS: 16384, L3: 32768, R3: 65536, TOUCH: 131072, DPAD_ONLY: 0
};

function dpadBits(face) {
  const d = face & 0x0F; let v = 0;
  if (d === 7 || d === 0 || d === 1) v |= B.UP; if (d === 3 || d === 4 || d === 5) v |= B.DOWN;
  if (d === 5 || d === 6 || d === 7) v |= B.LEFT; if (d === 1 || d === 2 || d === 3) v |= B.RIGHT;
  return v;
}

// face: D-pad (low nibble) + face buttons; misc: L1 R1 L2 R2 Create Options; sys: PS
function pack(face, misc, sys) {
  let v = 0;
  if (face & 0x20) v |= B.CROSS; if (face & 0x40) v |= B.CIRCLE; if (face & 0x10) v |= B.SQUARE; if (face & 0x80) v |= B.TRIANGLE;
  if (misc & 0x01) v |= B.L1; if (misc & 0x02) v |= B.R1; if (misc & 0x04) v |= B.L2; if (misc & 0x08) v |= B.R2;
  if (misc & 0x10) v |= B.CREATE; if (misc & 0x20) v |= B.OPTIONS; if (sys & 0x01) v |= B.PS; if (sys & 0x02) v |= B.TOUCH;
  if (misc & 0x40) v |= B.L3; if (misc & 0x80) v |= B.R3;   // stick presses
  return v;
}

function parse(b, bluetooth) {
  const n = b.length;
  let o, mode, bat = -1;
  if (!bluetooth && b[0] === 0x01 && n >= 11) { o = 1; mode = 'usb'; if (n > 53) bat = b[53]; }
  else if (bluetooth && b[0] === 0x31 && n >= 12) { o = 2; mode = 'bt-enhanced'; if (n > 54) bat = b[54]; }
  else if (bluetooth && b[0] === 0x01 && n >= 8) { mode = 'bt-basic'; }
  else return null;
  let lx, ly, rx, ry, face, misc, sys;
  if (mode === 'bt-basic') { lx = b[1]; ly = b[2]; rx = b[3]; ry = b[4]; face = b[5]; misc = b[6]; sys = b[7]; }
  else { lx = b[o]; ly = b[o + 1]; rx = b[o + 2]; ry = b[o + 3]; face = b[o + 7]; misc = b[o + 8]; sys = b[o + 9]; }
  const dpad = dpadBits(face);
  let dirs = dpad;
  if (ly < 40) dirs |= B.UP; if (ly > 215) dirs |= B.DOWN; if (lx < 40) dirs |= B.LEFT; if (lx > 215) dirs |= B.RIGHT;
  const battery = bat >= 0 ? { level: Math.min(100, (bat & 0x0F) * 10 + 5), charging: ((bat >> 4) & 0x0F) === 1, full: ((bat >> 4) & 0x0F) === 2 } : null;
  // Touchpad fingers (USB and Bluetooth enhanced only): byte 33 (USB) / 34 (BT) = finger 1, 4 bytes on = finger 2.
  // Each: bit 7 of the first byte set = no finger; then 12-bit X (0–1919) and 12-bit Y (0–1079). Same layout as
  // Linux's hid-playstation driver.
  const touch = [];
  if (mode !== 'bt-basic' && n >= o + 40) for (const t of [o + 32, o + 36]) {
    if (!(b[t] & 0x80)) touch.push({ id: b[t] & 0x7F, x: b[t + 1] | ((b[t + 2] & 0x0F) << 8), y: (b[t + 2] >> 4) | (b[t + 3] << 4) });
  }
  return { mode, buttons: pack(face, misc, sys) | dirs, dpad, lx, ly, rx, ry, battery, touch };
}

// Is the PS button down in this report? (A very quick tap can fall between two looks)
const psDown = (d, bluetooth) => !!((bluetooth ? (d[0] === 0x31 ? d[11] : d[7]) : d[10]) & 1);
const OURS = [0x0ce6, 0x0df2];
// Is any other controller plugged in (Xbox, DualShock 4, Switch…)? Those are read by the page itself.
function otherPads() {
  try { return HID.devices().some(d => d.usagePage === 1 && (d.usage === 5 || d.usage === 4) && !(d.vendorId === 0x054c && OURS.includes(d.productId))); } catch { return false; }
}

class DualSense extends EventEmitter {
  constructor(log) {
    super();
    this.log = log || (() => {});
    this.dev = null; this.path = null; this.bluetooth = false;
    this.state = { buttons: 0, dpad: 0, lx: 128, ly: 128, rx: 128, ry: 128, battery: null, mode: '' };
    this.lastReport = 0; this.battery = null;
    this.timer = setInterval(() => this.check(), 2000);
    this.check();
  }
  get connected() { return !!this.dev; }
  findPath() {
    try {
      // (asked for by maker and model: listing every device took 48 ms each time)
      for (const id of OURS) { const d = HID.devices(0x054c, id).find(x => x.usagePage === 1 && x.usage === 5); if (d) return d.path; }
      return null;
    } catch { return null; }
  }
  check() {
    if (this.dev) {
      // Silent for a while and gone from the device list: turned off / unplugged
      if (Date.now() - this.lastReport > 3000 && this.findPath() !== this.path) this.drop('gone');
      return;
    }
    const p = this.findPath(); if (!p) return;
    try {
      const dev = new HID.HID(p); dev.setNonBlocking(1);
      this.dev = dev; this.path = p; this.bluetooth = /00001124-0000-1000-8000-00805f9b34fb/i.test(p); this.lastReport = Date.now();
      this.log(`controller connected (${this.bluetooth ? 'Bluetooth' : 'USB'})`);
      this.emit('connect');
    } catch (e) { this.log('controller open failed: ' + e.message); }
  }
  // Everything that arrived since the last look; the newest report counts
  read() {
    const dev = this.dev; if (!dev) return this.state;
    let last = null, ps = false;
    try {
      for (let i = 0; i < 80; i++) {
        const d = dev.readSync(); if (!d || !d.length) break;
        if (d[0] !== 0x01 && d[0] !== 0x31) continue;
        last = d; ps = ps || psDown(d, this.bluetooth);
      }
    } catch (e) { this.drop(e && e.message); return this.state; }
    const s = last && parse(last, this.bluetooth); if (!s) return this.state;
    this.lastReport = Date.now();
    if (ps) s.buttons |= B.PS;
    if (s.battery) this.battery = s.battery;
    s.battery = this.battery;
    return (this.state = s);
  }
  drop(why) {
    const dev = this.dev; if (!dev) return;
    this.dev = null; this.path = null;
    this.state = { ...this.state, buttons: 0, dpad: 0, lx: 128, ly: 128, rx: 128, ry: 128, touch: [] };
    // Close outside the read callback; closing the handle a read is waiting on must not happen mid-read
    setTimeout(() => { try { dev.close(); } catch {} }, 50);
    this.log('controller disconnected' + (why ? ` (${why})` : ''));
    this.emit('disconnect');
  }
  close() { clearInterval(this.timer); this.drop('closing'); }
}

module.exports = { DualSense, B, parse, psDown, otherPads };
