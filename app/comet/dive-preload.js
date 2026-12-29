// All that Dive's pill (src/dive/) can do: be told what to show, and send back a typed request, Stop, voice or a speed
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dive', {
  on: (cb) => ipcRenderer.on('dive:page', (_e, m) => cb(m)),
  ready: () => ipcRenderer.send('dive:ready'),
  typed: (text) => ipcRenderer.send('dive:typed', String(text)),
  stop: () => ipcRenderer.send('dive:stop'),
  voice: () => ipcRenderer.send('dive:voice'),
  type: () => ipcRenderer.send('dive:type'),
  speed: (v) => ipcRenderer.send('dive:speed', String(v)),
});
