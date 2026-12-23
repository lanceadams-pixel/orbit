const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('overlay', {
  onPad: cb => ipcRenderer.on('overlay', (_e, a) => cb(a)),
  send: k => ipcRenderer.send('overlay:key', k)
});
