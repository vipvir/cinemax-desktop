const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cinemaxNative', {
  isDesktop: true,
  getDeviceInfo: () => ipcRenderer.invoke('app:device-info'),
  minimize: () => ipcRenderer.invoke('win:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('win:toggle-maximize'),
  close: () => ipcRenderer.invoke('win:close'),
  toggleFullscreen: (flag) => ipcRenderer.invoke('win:fullscreen', flag),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  registerStreamHeaders: (urlPattern, headers) => ipcRenderer.invoke('net:register-headers', { urlPattern, headers }),
  netFetch: (url, options) => ipcRenderer.invoke('net:fetch', { url, options }),
  probeChannelsBatch: (targets) => ipcRenderer.invoke('live:probe-batch', targets),
  downloadMedia: (url, filename) => ipcRenderer.invoke('app:download', { url, filename }),
  onDownloadProgress: (cb) => {
    const handler = (_evt, payload) => cb(payload);
    ipcRenderer.on('app:download-progress', handler);
    return () => ipcRenderer.removeListener('app:download-progress', handler);
  },
});
