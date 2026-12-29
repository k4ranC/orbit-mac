// The pill of hand controls over other apps (src/remote/) is only ever told what to show
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('remote', { on: (cb) => ipcRenderer.on('remote:show', (_e, s) => cb(s)) });
