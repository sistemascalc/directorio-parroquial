'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const listen = (channel, callback) => { const handler=(_event,data)=>callback(data); ipcRenderer.on(channel,handler); return ()=>ipcRenderer.removeListener(channel,handler); };
contextBridge.exposeInMainWorld('directoryLocal', {
  request: (action,input) => { const result=ipcRenderer.sendSync('directory:local',action,input); if(result.error)throw Error(result.error); return result.data; }
});
contextBridge.exposeInMainWorld('parishCloud', {
  connect: input => ipcRenderer.invoke('cloud:connect', input),
  sync: data => ipcRenderer.invoke('cloud:sync', data),
  status: () => ipcRenderer.invoke('cloud:status'),
  disconnect: () => ipcRenderer.invoke('cloud:disconnect'),
  backup: () => ipcRenderer.invoke('cloud:backup'),
  conflicts: () => ipcRenderer.invoke('cloud:conflicts'),
  resolveConflict: input => ipcRenderer.invoke('cloud:resolveConflict', input),
  onChange: callback => listen('cloud:changed',callback)
});
contextBridge.exposeInMainWorld('parishUpdates', {
  status: () => ipcRenderer.invoke('updates:status'),
  check: () => ipcRenderer.invoke('updates:check'),
  wake: () => ipcRenderer.invoke('updates:wake'),
  install: () => ipcRenderer.invoke('updates:install'),
  onChange: callback => listen('updates:changed',callback)
});
contextBridge.exposeInMainWorld('parishPrinter', {
  version: () => ipcRenderer.invoke('app:version'),
  list: () => ipcRenderer.invoke('printers:list'),
  save: value => ipcRenderer.invoke('printers:save', value),
  print: payload => ipcRenderer.invoke('printers:print', payload)
});
