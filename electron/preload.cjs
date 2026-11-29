const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cinemaxNative', {
  isDesktop: true,
  getDeviceInfo: () => ipcRenderer.invoke('app:device-info'),
  minimize: () => ipcRenderer.invoke('win:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('win:toggle-maximize'),
  close: () => ipcRenderer.invoke('win:close'),
  toggleFullscreen: (flag) => ipcRenderer.invoke('win:fullscreen', flag),
  setMiniMode: (flag) => ipcRenderer.invoke('win:set-mini-mode', flag),

  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  revealFile: (filePath) => ipcRenderer.invoke('app:reveal-file', filePath),
  openDownloadsDir: () => ipcRenderer.invoke('app:open-downloads-dir'),

  registerStreamHeaders: (urlPattern, headers) => ipcRenderer.invoke('net:register-headers', { urlPattern, headers }),
  netFetch: (url, options) => ipcRenderer.invoke('net:fetch', { url, options }),
  probeChannelsBatch: (targets) => ipcRenderer.invoke('live:probe-batch', targets),

  extractStreams: (params) => ipcRenderer.invoke('stream:extract', params),
  sniffEmbed: (embedStream) => ipcRenderer.invoke('stream:sniff-embed', embedStream),
  onStreamProgress: (cb) => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on('stream:progress', fn);
    return () => ipcRenderer.removeListener('stream:progress', fn);
  },

  listDownloads: () => ipcRenderer.invoke('dl:list'),
  startDownload: (opts) => ipcRenderer.invoke('dl:start', opts),
  cancelDownload: (id) => ipcRenderer.invoke('dl:cancel', id),
  removeDownload: (id, deleteFile = false) => ipcRenderer.invoke('dl:remove', { id, deleteFile }),
  getLocalMediaUrl: (filePath) => ipcRenderer.invoke('dl:file-url', filePath),
  onDownloadUpdate: (cb) => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on('dl:update', fn);
    return () => ipcRenderer.removeListener('dl:update', fn);
  },

  listExternalPlayers: () => ipcRenderer.invoke('player:list-external'),
  launchExternalPlayer: (opts) => ipcRenderer.invoke('player:launch-external', opts),

  getDecoderInfo: () => ipcRenderer.invoke('decoder:get-info'),
  setDecoderMode: (mode) => ipcRenderer.invoke('decoder:set-mode', mode),
  proxyStreamDecoder: (opts) => ipcRenderer.invoke('decoder:proxy-url', opts),
  stopDecoderProxy: () => ipcRenderer.invoke('decoder:stop'),
  installFfmpegCodec: () => ipcRenderer.invoke('decoder:install-ffmpeg'),

  checkUpdate: () => ipcRenderer.invoke('app:check-update'),
  downloadUpdate: (opts) => ipcRenderer.invoke('app:download-update', opts),
  onUpdateProgress: (cb) => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on('app:update-progress', fn);
    return () => ipcRenderer.removeListener('app:update-progress', fn);
  },

  setDiscordActivity: (payload) => ipcRenderer.invoke('discord:set-activity', payload),
  setDiscordEnabled: (flag) => ipcRenderer.invoke('discord:set-enabled', flag),

  onNavigate: (cb) => {
    const fn = (_e, tab) => cb(tab);
    ipcRenderer.on('app:navigate', fn);
    return () => ipcRenderer.removeListener('app:navigate', fn);
  },
  onMediaKey: (cb) => {
    const fn = (_e, key) => cb(key);
    ipcRenderer.on('app:media-key', fn);
    return () => ipcRenderer.removeListener('app:media-key', fn);
  },
});
