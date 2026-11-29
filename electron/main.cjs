'use strict';

const { app, BrowserWindow, ipcMain, session, shell, Tray, Menu, nativeImage, globalShortcut } = require('electron');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const { DEFAULT_UA } = require('./extractors/common.cjs');
const { extractAllStreams } = require('./extractors/providers.cjs');
const { sniffEmbedStream } = require('./extractors/sniffer.cjs');
const { DownloadManager } = require('./services/downloader.cjs');
const { checkForUpdate, downloadUpdateAsset } = require('./services/updater.cjs');
const { detectExternalPlayers, launchExternalPlayer } = require('./services/externalPlayers.cjs');
const { DiscordRpcClient } = require('./services/discordRpc.cjs');
const { DecoderSettingsStore, DecoderStreamBridge, setDecoderUserDataDir } = require('./services/decoderBridge.cjs');

let decoderStore = null;
let decoderBridge = null;
try {
  setDecoderUserDataDir(app.getPath('userData'));
  decoderStore = new DecoderSettingsStore(app.getPath('userData'));
  const bootMode = decoderStore.getMode();
  if (bootMode === 'sw') {
    app.commandLine.appendSwitch('disable-accelerated-video-decode');
  } else {
    app.commandLine.appendSwitch('ignore-gpu-blocklist');
    app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,CanvasOopRasterization');
  }
} catch { /* Ignore */ }

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

const AD_BLOCK_HOSTS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'popads.net', 'popcash.net', 'adsterra', 'juicyads', 'exoclick',
  'trafficjunky', 'propellerads', 'profitablegatecpm', 'highperformanceformat',
  'onclickalgo', 'topcreativeformat', 'waust.at', 'yandex.ru/metrika',
  'mc.yandex.ru', 'acscdn.com', 'betteradsystem', 'histats.com',
];

const streamHeaderRules = new Map();
streamHeaderRules.set('chartdrama.com', { Referer: 'https://www.chartdrama.com/', 'User-Agent': DEFAULT_UA });
streamHeaderRules.set('dramabox', { Referer: 'https://dramabox.dramafren.org/', 'User-Agent': DEFAULT_UA });

let mainWindow = null;
let tray = null;
let downloadManager = null;
let discordRpc = null;
let savedNormalBounds = null;
let isQuitting = false;

function isSafeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function getStablePcDeviceId() {
  const seed = `${os.hostname()}|${os.userInfo().username}|${os.platform()}|${os.arch()}`;
  return 'pc_' + crypto.createHash('sha256').update(seed).digest('hex').slice(0, 20);
}

function createWindow() {
  const winOpts = {
    width: 1380,
    height: 860,
    minWidth: 1080,
    minHeight: 680,
    frame: false,
    backgroundColor: '#0B0F19',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: false,
    },
  };
  if (process.platform === 'win32') {
    winOpts.backgroundMaterial = 'mica';
  }

  mainWindow = new BrowserWindow(winOpts);
  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeHttpUrl(url)) {
      const low = url.toLowerCase();
      if (!AD_BLOCK_HOSTS.some((h) => low.includes(h))) shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray() {
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png'));
    tray = new Tray(icon.isEmpty() ? undefined : icon.resize({ width: 16, height: 16 }));
    const menu = Menu.buildFromTemplate([
      { label: 'Show CinemaX Desktop', click: () => { mainWindow?.show(); mainWindow?.focus(); } },
      { label: 'Jump to Live TV', click: () => { mainWindow?.show(); mainWindow?.webContents.send('app:navigate', 'livetv'); } },
      { label: 'Offline Downloads', click: () => { mainWindow?.show(); mainWindow?.webContents.send('app:navigate', 'downloads'); } },
      { type: 'separator' },
      { label: 'Quit CinemaX', click: () => { isQuitting = true; app.quit(); } },
    ]);
    tray.setToolTip('CinemaX Desktop Pro');
    tray.setContextMenu(menu);
    tray.on('double-click', () => { mainWindow?.show(); mainWindow?.focus(); });
  } catch { /* Non-fatal if tray unsupported */ }
}

function installNetworkHooks() {
  const ses = session.defaultSession;

  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const low = (details.url || '').toLowerCase();
    if (AD_BLOCK_HOSTS.some((h) => low.includes(h))) {
      return callback({ cancel: true });
    }
    callback({ cancel: false });
  });

  ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const reqHeaders = { ...details.requestHeaders };
    const lowUrl = (details.url || '').toLowerCase();
    for (const [pattern, custom] of streamHeaderRules.entries()) {
      if (pattern && lowUrl.includes(pattern.toLowerCase())) {
        for (const [k, v] of Object.entries(custom || {})) {
          if (k && v) reqHeaders[k] = String(v);
        }
      }
    }
    callback({ requestHeaders: reqHeaders });
  });

  ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const headers = { ...details.responseHeaders };
    const lowUrl = (details.url || '').toLowerCase();
    if (!lowUrl.includes('moviesbuzz.top/user_api/panel.php')) {
      delete headers['access-control-allow-origin'];
      delete headers['Access-Control-Allow-Origin'];
      headers['Access-Control-Allow-Origin'] = ['*'];
    }
    callback({ responseHeaders: headers });
  });
}

async function executeStreamProbe(rawUrl, headersObj = {}, useRange = true) {
  if (!isSafeHttpUrl(rawUrl)) return false;
  const lowPath = rawUrl.split('?')[0].toLowerCase();
  if (lowPath.endsWith('.m3u')) return false;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const reqHeaders = { 'User-Agent': DEFAULT_UA, ...(useRange ? { Range: 'bytes=0-2047' } : {}) };
    if (headersObj && typeof headersObj === 'object') {
      for (const [k, v] of Object.entries(headersObj)) {
        if (k && v) reqHeaders[k] = String(v);
      }
    }
    const res = await fetch(rawUrl, { method: 'GET', headers: reqHeaders, redirect: 'follow', signal: ctrl.signal });
    if (useRange && res.status === 416) {
      clearTimeout(timer);
      return executeStreamProbe(rawUrl, headersObj, false);
    }
    if (res.status < 200 || res.status >= 400) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const reader = res.body ? res.body.getReader() : null;
    if (!reader) return res.status === 200 || res.status === 206;

    let totalBytes = 0;
    const chunks = [];
    while (totalBytes < 2048) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      totalBytes += value.length;
    }
    try { await reader.cancel(); } catch { /* Ignore */ }
    if (totalBytes === 0) return false;

    const snip = Buffer.concat(chunks).toString('utf8', 0, Math.min(totalBytes, 2048));
    if (ct.includes('text/html') && !/\#ext/i.test(snip)) return false;
    if ((/<!doctype\s+html/i.test(snip) || /<html/i.test(snip)) && !/\#ext/i.test(snip)) return false;
    if (lowPath.endsWith('.m3u8') && !/\#ext/i.test(snip) && !ct.includes('mpegurl')) return false;
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

app.whenReady().then(() => {
  installNetworkHooks();
  createWindow();
  createTray();

  discordRpc = new DiscordRpcClient();
  if (!decoderStore) decoderStore = new DecoderSettingsStore(app.getPath('userData'));
  decoderBridge = new DecoderStreamBridge();
  downloadManager = new DownloadManager({
    userDataDir: app.getPath('userData'),
    downloadsDir: app.getPath('downloads'),
    onUpdate: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('dl:update', payload);
      }
    },
  });

  // Global media key bridge for Windows keyboards/headsets
  try {
    globalShortcut.register('MediaPlayPause', () => mainWindow?.webContents.send('app:media-key', 'playpause'));
    globalShortcut.register('MediaNextTrack', () => mainWindow?.webContents.send('app:media-key', 'next'));
  } catch { /* Ignore if shortcut claimed */ }

  ipcMain.handle('app:device-info', () => ({
    deviceId: getStablePcDeviceId(),
    deviceName: `CinemaX PC (${os.hostname()})`,
    platform: `${os.platform()} ${os.arch()}`,
    version: app.getVersion(),
  }));

  ipcMain.handle('win:minimize', () => mainWindow?.minimize());
  ipcMain.handle('win:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('win:close', () => {
    isQuitting = true;
    mainWindow?.close();
  });
  ipcMain.handle('win:fullscreen', (_e, flag) => {
    if (!mainWindow) return false;
    const target = typeof flag === 'boolean' ? flag : !mainWindow.isFullScreen();
    mainWindow.setFullScreen(target);
    return mainWindow.isFullScreen();
  });
  ipcMain.handle('win:set-mini-mode', () => false);

  ipcMain.handle('decoder:get-info', () => decoderBridge.getInfo(decoderStore.getMode()));
  ipcMain.handle('decoder:set-mode', (_e, mode) => {
    const saved = decoderStore.setMode(mode);
    return decoderBridge.getInfo(saved);
  });
  ipcMain.handle('decoder:proxy-url', (_e, opts) => decoderBridge.createProxyUrl(opts || {}));
  ipcMain.handle('decoder:stop', () => { decoderBridge.stopAll(); return true; });
  ipcMain.handle('decoder:install-ffmpeg', () => decoderBridge.installFfmpegCodec(app.getPath('userData')));

  ipcMain.handle('app:open-external', async (_e, url) => {
    if (!isSafeHttpUrl(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('app:reveal-file', (_e, filePath) => {
    if (filePath) shell.showItemInFolder(filePath);
    return true;
  });

  ipcMain.handle('app:open-downloads-dir', () => {
    if (downloadManager) shell.openPath(downloadManager.downloadsDir);
    return true;
  });

  ipcMain.handle('net:register-headers', (_e, { urlPattern, headers }) => {
    if (!urlPattern || typeof headers !== 'object') return false;
    try {
      const u = new URL(urlPattern);
      streamHeaderRules.set(u.host.toLowerCase(), headers);
    } catch {
      streamHeaderRules.set(String(urlPattern).toLowerCase(), headers);
    }
    return true;
  });

  ipcMain.handle('net:fetch', async (_e, { url, options = {} }) => {
    if (!isSafeHttpUrl(url)) return { ok: false, status: 400, error: 'Invalid URL', data: null };
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), options.timeoutMs || 18000);
    try {
      const resp = await fetch(url, {
        method: options.method || 'GET',
        headers: { 'User-Agent': DEFAULT_UA, ...(options.headers || {}) },
        body: options.body || undefined,
        signal: ctrl.signal,
      });
      const text = await resp.text();
      let data = text;
      if (!options.rawText) {
        try { data = JSON.parse(text); } catch { data = text; }
      }
      return { ok: resp.ok, status: resp.status, data };
    } catch (err) {
      return { ok: false, status: 0, error: String(err?.message || err), data: null };
    } finally {
      clearTimeout(t);
    }
  });

  ipcMain.handle('live:probe-batch', async (_e, targets) => {
    if (!Array.isArray(targets)) return {};
    const out = {};
    await Promise.all(targets.slice(0, 30).map(async (t) => {
      let hdrs = t.headers || {};
      if (typeof t.headersJson === 'string' && t.headersJson.trim()) {
        try { hdrs = JSON.parse(t.headersJson); } catch { hdrs = {}; }
      }
      out[t.id] = await executeStreamProbe(t.url, hdrs, true);
    }));
    return out;
  });

  // In-App Parallel Extraction + Headless Chromium Sniffer
  ipcMain.handle('stream:extract', async (_e, params) => {
    const requestId = params?.requestId || '';
    const onProgress = (prog) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('stream:progress', { requestId, ...prog });
      }
    };
    return extractAllStreams(params, onProgress, sniffEmbedStream);
  });

  ipcMain.handle('stream:sniff-embed', async (_e, embedStream) => {
    return sniffEmbedStream(embedStream, 12000);
  });

  // Persistent Direct + HLS Segment Download Manager
  ipcMain.handle('dl:list', () => downloadManager.list());
  ipcMain.handle('dl:start', (_e, opts) => downloadManager.start(opts || {}));
  ipcMain.handle('dl:cancel', (_e, id) => downloadManager.cancel(id));
  ipcMain.handle('dl:remove', (_e, { id, deleteFile }) => downloadManager.remove(id, !!deleteFile));
  ipcMain.handle('dl:file-url', (_e, filePath) => {
    try { return filePath ? pathToFileURL(filePath).toString() : ''; } catch { return ''; }
  });

  // External Windows Desktop Players (VLC / PotPlayer / MPV / MPC-HC)
  ipcMain.handle('player:list-external', () => detectExternalPlayers());
  ipcMain.handle('player:launch-external', (_e, opts) => launchExternalPlayer(opts || {}));

  // GitHub Auto-Updater
  ipcMain.handle('app:check-update', () => checkForUpdate(app.getVersion()));
  ipcMain.handle('app:download-update', async (_e, opts) => {
    const res = await downloadUpdateAsset({
      downloadUrl: opts.downloadUrl,
      assetName: opts.assetName,
      targetDir: app.getPath('downloads'),
      onProgress: (p) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:update-progress', p);
      },
    });
    if (res.ok && res.filePath) shell.showItemInFolder(res.filePath);
    return res;
  });

  // Discord Rich Presence
  ipcMain.handle('discord:set-activity', (_e, payload) => discordRpc.setActivity(payload));
  ipcMain.handle('discord:set-enabled', (_e, flag) => { discordRpc.setEnabled(flag); return true; });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
  discordRpc?.clear();
  decoderBridge?.stopAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
