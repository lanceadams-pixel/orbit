// Bridge between the Orbit page and the app (controller input, settings, power).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hub', {
  isApp: true,
  onInput: cb => ipcRenderer.on('input', (_e, a) => cb(a)),
  onPad: cb => ipcRenderer.on('pad', (_e, p) => cb(p)),
  onStatus: cb => ipcRenderer.on('status', () => cb()),
  onRest: cb => ipcRenderer.on('rest', (_e, on) => cb(on)),
  onAwake: cb => ipcRenderer.on('awake', (_e, on) => cb(on)),
  onMusicMode: cb => ipcRenderer.on('musicmode', (_e, on) => cb(on)),
  onMusicRoom: cb => ipcRenderer.on('musicroom', (_e, on) => cb(on)),
  onView: cb => ipcRenderer.on('view', (_e, v) => cb(v)),
  onPerson: cb => ipcRenderer.on('person', (_e, id) => cb(id)),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (k, v, pin) => ipcRenderer.invoke('settings:set', k, v, pin),
  onNotice: cb => ipcRenderer.on('notice', (_e, m) => cb(m)),
  sleepTimer: mins => ipcRenderer.invoke('sleep-timer', mins),
  quick: a => ipcRenderer.invoke('quick', a),
  wifi: () => ipcRenderer.invoke('wifi'),
  brightness: () => ipcRenderer.invoke('brightness'),
  power: a => ipcRenderer.invoke('power', a),
  hide: () => ipcRenderer.invoke('hide'),
  pick: what => ipcRenderer.invoke('pick', what),
  installAfterburner: () => ipcRenderer.invoke('afterburner:install'),
  quit: () => ipcRenderer.invoke('quit')
});
