'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('linkbridge', {
  isNative: true,

  env: () => invoke('lb:env', null),
  devices: () => invoke('lb:devices', null),
  refreshBins: () => invoke('lb:refresh-bins', null),

  remoteList: (payload) => invoke('lb:remote-list', payload),
  pull: (payload) => invoke('lb:pull', payload),
  push: (payload) => invoke('lb:push', payload),

  queue: () => invoke('lb:queue', null),
  queueAction: (payload) => invoke('lb:queue-action', payload),
  queueClear: () => invoke('lb:queue-clear', null),

  serverStart: (payload) => invoke('lb:server-start', payload),
  serverStop: () => invoke('lb:server-stop', null),
  serverRotate: () => invoke('lb:server-rotate', null),
  serverStatus: () => invoke('lb:server-status', null),

  bridgeStart: () => invoke('lb:bridge-start', null),
  bridgeStop: () => invoke('lb:bridge-stop', null),
  bridgeStatus: () => invoke('lb:bridge-status', null),
  diagnose: () => invoke('lb:diagnose', null),
  netSnapshot: (payload) => invoke('lb:net-snapshot', payload),

  patchSettings: (patch) => invoke('lb:settings', patch),
  pickDirectory: (payload) => invoke('lb:pick-dir', payload),
  pickFiles: () => invoke('lb:pick-files', null),

  reveal: (p) => invoke('lb:reveal', { path: p }),
  openPath: (p) => invoke('lb:open', { path: p }),
  openInbox: () => invoke('lb:inbox-open', null),
  openUrl: (url) => invoke('lb:open-url', { url }),

  installTools: () => invoke('lb:install-tools', null),
  qr: (text) => invoke('lb:qr', { text }),
  copy: (text) => invoke('lb:copy', { text }),

  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch (_) {
      return '';
    }
  },

  onEvent: (cb) => {
    const listener = (_e, msg) => cb(msg);
    ipcRenderer.on('lb:event', listener);
    return () => ipcRenderer.removeListener('lb:event', listener);
  },
});
