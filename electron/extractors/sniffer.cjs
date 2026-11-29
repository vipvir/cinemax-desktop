'use strict';

const { BrowserWindow, session } = require('electron');
const { cleanMediaUrl, inferHostReferer, isEmbedUrl } = require('./common.cjs');

const SNIFFER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const AD_BLOCK_HOSTS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'popads.net', 'popcash.net', 'adsterra', 'juicyads', 'exoclick',
  'trafficjunky', 'propellerads', 'profitablegatecpm', 'highperformanceformat',
  'onclickalgo', 'topcreativeformat', 'waust.at', 'yandex.ru/metrika',
  'mc.yandex.ru', 'acscdn.com', 'betteradsystem', 'histats.com',
];

const INJECT_JS = `
(function() {
  try {
    function reportUrl(u) {
      if (!u || typeof u !== 'string') return;
      if (u.indexOf('.m3u8') !== -1 || u.indexOf('.mp4') !== -1 || u.indexOf('/hls/') !== -1 || u.indexOf('get_video') !== -1) {
        console.log('[CINEMAX_SNIFF]:' + u);
      }
    }
    const origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url) {
      reportUrl(url);
      return origOpen.apply(this, arguments);
    };
    const origFetch = window.fetch;
    window.fetch = function(url) {
      reportUrl(typeof url === 'string' ? url : (url && url.url ? url.url : ''));
      return origFetch.apply(this, arguments);
    };
    function scanDom() {
      document.querySelectorAll('video, source').forEach((v) => reportUrl(v.src || v.getAttribute('src')));
      if (window.jwplayer && typeof window.jwplayer === 'function') {
        try {
          const pl = window.jwplayer().getPlaylistItem();
          if (pl && pl.file) reportUrl(pl.file);
          if (pl && pl.sources) pl.sources.forEach((s) => reportUrl(s.file || s.src));
        } catch {}
      }
    }
    function tryAutoPlay() {
      scanDom();
      const sels = ['.vjs-big-play-button', '.jw-display-icon-display', '.plyr__control--overlaid', '[aria-label*="Play" i]', '.play-button', '#play', '.btn-play', 'video'];
      for (const s of sels) {
        const el = document.querySelector(s);
        if (el) { try { el.click(); } catch {} }
      }
    }
    const obs = new MutationObserver(scanDom);
    if (document.documentElement) obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    tryAutoPlay();
    setTimeout(tryAutoPlay, 500);
    setTimeout(tryAutoPlay, 1500);
  } catch {}
})();
`;

function isCapturableStreamUrl(rawUrl) {
  const clean = cleanMediaUrl(rawUrl);
  if (!clean.startsWith('http') || isEmbedUrl(clean)) return false;
  const low = clean.toLowerCase();
  const path = low.split('?')[0];
  if (AD_BLOCK_HOSTS.some((h) => low.includes(h))) return false;
  if (path.endsWith('.ts') || path.endsWith('.m4s') || path.endsWith('.aac') || path.endsWith('.key') || path.endsWith('.vtt') || path.endsWith('.srt')) return false;
  if (low.includes('blank.mp4') || low.includes('/sample.') || low.includes('_trailer') || path.endsWith('.jpg') || path.endsWith('.png') || path.endsWith('.webp')) return false;
  return path.endsWith('.m3u8') || path.endsWith('.mp4') || low.includes('.m3u8?') || low.includes('.mp4?') || low.includes('/hls/') || low.includes('/get_video');
}

function sniffEmbedStream(embedStream, timeoutMs = 11000) {
  const targetUrl = cleanMediaUrl(embedStream?.url || embedStream?.directUrl);
  if (!targetUrl.startsWith('http')) return Promise.resolve(null);

  return new Promise((resolve) => {
    const partition = `sniff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ses = session.fromPartition(partition);
    let win = null;
    let settled = false;
    let lastCapturedHeaders = {
      'User-Agent': SNIFFER_UA,
      Referer: embedStream?.headers?.Referer || inferHostReferer(targetUrl),
    };

    const cleanup = () => {
      try {
        if (win && !win.isDestroyed()) win.destroy();
      } catch { /* Ignore */ }
      try {
        ses.clearStorageData().catch(() => {});
      } catch { /* Ignore */ }
    };

    const finish = (streamObj) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(streamObj);
    };

    const captureUrl = (rawUrl, reqHeaders = null) => {
      if (settled || !isCapturableStreamUrl(rawUrl)) return;
      const clean = cleanMediaUrl(rawUrl);
      const isHls = /\.m3u8/i.test(clean) || /\/hls\//i.test(clean);
      const hdrs = { ...lastCapturedHeaders };
      if (reqHeaders) {
        if (reqHeaders.Referer || reqHeaders.referer) hdrs.Referer = reqHeaders.Referer || reqHeaders.referer;
        if (reqHeaders.Origin || reqHeaders.origin) hdrs.Origin = reqHeaders.Origin || reqHeaders.origin;
        if (reqHeaders.Cookie || reqHeaders.cookie) hdrs.Cookie = reqHeaders.Cookie || reqHeaders.cookie;
      }
      const srvLabel = embedStream?.serverName
        ? `⚡ ${String(embedStream.serverName).replace(/^🌐\s*/, '')} Direct`
        : '⚡ Extracted Direct Stream';

      finish({
        serverName: srvLabel,
        quality: embedStream?.quality || '1080P HD',
        url: clean,
        directUrl: clean,
        downloadUrl: clean,
        isEmbed: false,
        isDirectFile: !isHls,
        isHls,
        headers: hdrs,
        notes: 'In-App Headless Sniffer • Direct Extracted Stream',
      });
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    try {
      ses.setUserAgent(SNIFFER_UA);

      ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
        const u = details.url || '';
        const low = u.toLowerCase();
        if (AD_BLOCK_HOSTS.some((h) => low.includes(h))) {
          return callback({ cancel: true });
        }
        if (isCapturableStreamUrl(u)) {
          captureUrl(u);
        }
        callback({ cancel: false });
      });

      ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
        const headers = { ...details.requestHeaders, 'User-Agent': SNIFFER_UA };
        if (details.url === targetUrl && embedStream?.headers?.Referer) {
          headers.Referer = embedStream.headers.Referer;
        }
        if (isCapturableStreamUrl(details.url)) {
          captureUrl(details.url, headers);
        } else if (headers.Referer) {
          lastCapturedHeaders.Referer = headers.Referer;
        }
        callback({ requestHeaders: headers });
      });

      win = new BrowserWindow({
        show: false,
        width: 1280,
        height: 720,
        webPreferences: {
          session: ses,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: false,
        },
      });

      win.webContents.setAudioMuted(true);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

      win.webContents.on('did-finish-load', () => {
        if (!settled && win && !win.isDestroyed()) {
          win.webContents.executeJavaScript(INJECT_JS).catch(() => {});
        }
      });

      win.webContents.on('console-message', (_e, _lvl, msg) => {
        if (typeof msg === 'string' && msg.startsWith('[CINEMAX_SNIFF]:')) {
          const urlFound = msg.slice('[CINEMAX_SNIFF]:'.length).trim();
          captureUrl(urlFound);
        }
      });

      win.loadURL(targetUrl, {
        httpReferrer: lastCapturedHeaders.Referer,
        userAgent: SNIFFER_UA,
      }).catch(() => {});
    } catch {
      finish(null);
    }
  });
}

module.exports = { sniffEmbedStream };
