const { app, BrowserWindow, ipcMain, session, shell, dialog } = require('electron');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/** Dynamic per-host/prefix header rules so protected HLS/MP4/ChartDrama/Embed URLs play smoothly. */
const streamHeaderRules = new Map();
streamHeaderRules.set('chartdrama.com', {
  Referer: 'https://www.chartdrama.com/',
  'User-Agent': DEFAULT_UA,
});
streamHeaderRules.set('dramabox', {
  Referer: 'https://dramabox.dramafren.org/',
  'User-Agent': DEFAULT_UA,
});

let mainWindow = null;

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
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 840,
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
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeHttpUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function installNetworkHeaderHooks() {
  const ses = session.defaultSession;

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
    // Allow cross-origin HLS segments / thumbnails from registered media CDNs inside Desktop Electron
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
    const reqHeaders = {
      'User-Agent': DEFAULT_UA,
      ...(useRange ? { Range: 'bytes=0-2047' } : {}),
    };
    if (headersObj && typeof headersObj === 'object') {
      for (const [k, v] of Object.entries(headersObj)) {
        if (k && v) reqHeaders[k] = String(v);
      }
    }

    const res = await fetch(rawUrl, {
      method: 'GET',
      headers: reqHeaders,
      redirect: 'follow',
      signal: ctrl.signal,
    });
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
    try {
      await reader.cancel();
    } catch {
      // Ignore abort on partial close
    }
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
  installNetworkHeaderHooks();
  createWindow();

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
  ipcMain.handle('win:close', () => mainWindow?.close());
  ipcMain.handle('win:fullscreen', (_e, flag) => {
    if (!mainWindow) return false;
    const target = typeof flag === 'boolean' ? flag : !mainWindow.isFullScreen();
    mainWindow.setFullScreen(target);
    return mainWindow.isFullScreen();
  });

  ipcMain.handle('app:open-external', async (_e, url) => {
    if (!isSafeHttpUrl(url)) return false;
    await shell.openExternal(url);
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
        headers: {
          'User-Agent': DEFAULT_UA,
          ...(options.headers || {}),
        },
        body: options.body || undefined,
        signal: ctrl.signal,
      });
      const text = await resp.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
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
    await Promise.all(
      targets.slice(0, 30).map(async (t) => {
        let hdrs = t.headers || {};
        if (typeof t.headersJson === 'string' && t.headersJson.trim()) {
          try {
            hdrs = JSON.parse(t.headersJson);
          } catch {
            hdrs = {};
          }
        }
        out[t.id] = await executeStreamProbe(t.url, hdrs, true);
      })
    );
    return out;
  });

  ipcMain.handle('app:download', async (_e, { url, filename }) => {
    if (!isSafeHttpUrl(url) || !mainWindow) return { ok: false, error: 'Invalid URL' };
    const cleanName = String(filename || 'CinemaX-Video.mp4').replace(/[\\/:*?"<>|]+/g, '_');
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: path.join(app.getPath('downloads'), cleanName),
    });
    if (canceled || !filePath) return { ok: false, canceled: true };

    const ses = mainWindow.webContents.session;
    const listener = (_evt, item) => {
      if (item.getURL() !== url) return;
      ses.removeListener('will-download', listener);
      item.setSavePath(filePath);
      item.on('updated', () => {
        mainWindow?.webContents.send('app:download-progress', {
          filename: cleanName,
          received: item.getReceivedBytes(),
          total: item.getTotalBytes(),
          state: item.getState(),
        });
      });
      item.once('done', (_e2, state) => {
        mainWindow?.webContents.send('app:download-progress', {
          filename: cleanName,
          received: item.getReceivedBytes(),
          total: item.getTotalBytes(),
          state,
          filePath,
        });
      });
    };
    ses.on('will-download', listener);
    mainWindow.webContents.downloadURL(url);
    return { ok: true, filePath };
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
