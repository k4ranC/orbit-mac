// All that Comet's own pages (src/comet/) can do: be told what to show, say where the reply's bubble is, and hand over
// a typed question
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('comet', {
  on: (cb) => ipcRenderer.on('comet:page', (_e, m) => cb(m)),
  ready: () => ipcRenderer.send('comet:page-ready'),
  bubble: (rect) => ipcRenderer.send('comet:bubble', rect),
  ask: (text) => ipcRenderer.send('comet:asked', String(text)),
  close: () => ipcRenderer.send('comet:asked', ''),
});
