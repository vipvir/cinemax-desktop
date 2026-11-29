'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { DEFAULT_UA } = require('../extractors/common.cjs');

function sanitizeFilename(raw) {
  return String(raw || 'CinemaX-Video.mp4').replace(/[\\/:*?"<>|]+/g, '_').trim();
}

function parseAttributes(line) {
  const attrs = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let m;
  while ((m = re.exec(line)) !== null) {
    attrs[m[1]] = m[3] !== undefined ? m[3] : m[2];
  }
  return attrs;
}

function resolveRel(baseUrl, rel) {
  try { return new URL(rel.trim(), baseUrl).toString(); } catch { return rel.trim(); }
}

function tryRemuxWithFfmpeg(tsPath, mp4Path) {
  return new Promise((resolve) => {
    execFile('ffmpeg', ['-y', '-i', tsPath, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', mp4Path], { windowsHide: true }, (err) => {
      if (!err && fs.existsSync(mp4Path) && fs.statSync(mp4Path).size > 1024) {
        try { fs.unlinkSync(tsPath); } catch { /* Ignore */ }
        resolve(mp4Path);
      } else {
        resolve(tsPath);
      }
    });
  });
}

class DownloadManager {
  constructor({ userDataDir, downloadsDir, onUpdate }) {
    this.metaFile = path.join(userDataDir, 'downloads.json');
    this.downloadsDir = path.join(downloadsDir, 'CinemaX Downloads');
    this.onUpdate = onUpdate;
    this.items = this._load();
    this.activeJobs = new Map();
    if (!fs.existsSync(this.downloadsDir)) {
      fs.mkdirSync(this.downloadsDir, { recursive: true });
    }
    // Recover interrupted states on cold restart
    for (const it of this.items) {
      if (it.status === 'downloading' || it.status === 'muxing') it.status = 'paused';
    }
    this._save();
  }

  _load() {
    try {
      if (fs.existsSync(this.metaFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.metaFile, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch { /* Ignore */ }
    return [];
  }

  _save() {
    try {
      fs.writeFileSync(this.metaFile, JSON.stringify(this.items.slice(0, 80), null, 2));
    } catch { /* Ignore */ }
  }

  _notify(progressItem = null) {
    this._save();
    if (typeof this.onUpdate === 'function') {
      this.onUpdate({ items: this.list(), progressItem });
    }
  }

  list() {
    return this.items.map((x) => ({
      ...x,
      exists: !!(x.filePath && fs.existsSync(x.filePath)),
    }));
  }

  start({ title, url, quality = 'HD', isHls = false, headers = {}, poster = '' }) {
    if (!url || !/^https?:\/\//i.test(url)) return { ok: false, error: 'Invalid download URL' };
    const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const hlsMode = !!isHls || /\.m3u8(\?|$)/i.test(url) || /\/hls\//i.test(url);
    const ext = hlsMode ? 'mp4' : (/\.mkv(\?|$)/i.test(url) ? 'mkv' : 'mp4');
    const cleanTitle = sanitizeFilename(`${title || 'CinemaX'}-${quality || 'HD'}`).replace(/\.(mp4|mkv|ts)$/i, '');
    const outPath = path.join(this.downloadsDir, `${cleanTitle}.${ext}`);

    const entry = {
      id,
      title: title || 'CinemaX Video',
      quality,
      url,
      isHls: hlsMode,
      headers: headers || {},
      poster: poster || '',
      filePath: outPath,
      filename: path.basename(outPath),
      status: 'downloading',
      received: 0,
      total: 0,
      pct: 0,
      speedBps: 0,
      error: '',
      createdAt: Date.now(),
    };
    this.items.unshift(entry);
    this._notify(entry);

    const ctrl = new AbortController();
    this.activeJobs.set(id, ctrl);

    const runner = hlsMode ? this._runHls(entry, ctrl.signal) : this._runDirect(entry, ctrl.signal);
    runner.catch((err) => {
      if (ctrl.signal.aborted) return;
      entry.status = 'error';
      entry.error = String(err?.message || err);
      entry.speedBps = 0;
      this.activeJobs.delete(id);
      this._notify(entry);
    });

    return { ok: true, id, item: entry };
  }

  cancel(id) {
    const ctrl = this.activeJobs.get(id);
    if (ctrl) ctrl.abort();
    this.activeJobs.delete(id);
    const item = this.items.find((x) => x.id === id);
    if (item && item.status === 'downloading') {
      item.status = 'cancelled';
      item.speedBps = 0;
      this._notify(item);
    }
    return true;
  }

  remove(id, deleteFile = false) {
    this.cancel(id);
    const idx = this.items.findIndex((x) => x.id === id);
    if (idx >= 0) {
      const [removed] = this.items.splice(idx, 1);
      if (deleteFile && removed.filePath && fs.existsSync(removed.filePath)) {
        try { fs.unlinkSync(removed.filePath); } catch { /* Ignore */ }
      }
      this._notify();
    }
    return true;
  }

  async _runDirect(entry, signal) {
    const reqHeaders = { 'User-Agent': DEFAULT_UA, ...(entry.headers || {}) };
    const resp = await fetch(entry.url, { headers: reqHeaders, redirect: 'follow', signal });
    if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}`);

    const total = Number(resp.headers.get('content-length') || 0);
    entry.total = total;
    const ws = fs.createWriteStream(entry.filePath);
    const reader = resp.body.getReader();

    let lastTick = Date.now();
    let bytesSinceTick = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal.aborted) {
          ws.close();
          return;
        }
        ws.write(Buffer.from(value));
        entry.received += value.length;
        bytesSinceTick += value.length;
        if (total > 0) entry.pct = Math.min(99, Math.round((entry.received / total) * 100));

        const now = Date.now();
        if (now - lastTick >= 500) {
          entry.speedBps = Math.round((bytesSinceTick / (now - lastTick)) * 1000);
          bytesSinceTick = 0;
          lastTick = now;
          this._notify(entry);
        }
      }
      await new Promise((res) => ws.end(res));
      entry.status = 'completed';
      entry.pct = 100;
      entry.total = entry.received;
      entry.speedBps = 0;
      this.activeJobs.delete(entry.id);
      this._notify(entry);
    } catch (err) {
      ws.close();
      throw err;
    }
  }

  async _fetchTextOrBin(url, headers, signal, binary = false) {
    const resp = await fetch(url, { headers: { 'User-Agent': DEFAULT_UA, ...(headers || {}) }, redirect: 'follow', signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} for segment`);
    return binary ? Buffer.from(await resp.arrayBuffer()) : resp.text();
  }

  async _runHls(entry, signal) {
    let mediaUrl = entry.url;
    let text = await this._fetchTextOrBin(mediaUrl, entry.headers, signal, false);

    // Master playlist -> choose highest bandwidth stream
    if (text.includes('#EXT-X-STREAM-INF')) {
      const lines = text.split(/\r?\n/);
      let bestBw = -1;
      let bestUri = '';
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
          const bw = Number(/BANDWIDTH=(\d+)/.exec(lines[i])?.[1] || 0);
          const next = (lines[i + 1] || '').trim();
          if (next && !next.startsWith('#') && bw >= bestBw) {
            bestBw = bw;
            bestUri = resolveRel(mediaUrl, next);
          }
        }
      }
      if (bestUri) {
        mediaUrl = bestUri;
        text = await this._fetchTextOrBin(mediaUrl, entry.headers, signal, false);
      }
    }

    const lines = text.split(/\r?\n/);
    const segments = [];
    let currentKey = null;
    let initMapUrl = null;
    let mediaSeq = 0;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        mediaSeq = parseInt(line.split(':')[1], 10) || 0;
      } else if (line.startsWith('#EXT-X-KEY:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-KEY:'.length));
        if (attrs.METHOD === 'AES-128' && attrs.URI) {
          currentKey = {
            uri: resolveRel(mediaUrl, attrs.URI),
            iv: attrs.IV || null,
          };
        } else if (attrs.METHOD === 'NONE') {
          currentKey = null;
        }
      } else if (line.startsWith('#EXT-X-MAP:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-MAP:'.length));
        if (attrs.URI) initMapUrl = resolveRel(mediaUrl, attrs.URI);
      } else if (!line.startsWith('#')) {
        segments.push({
          idx: segments.length,
          seq: mediaSeq + segments.length,
          url: resolveRel(mediaUrl, line),
          key: currentKey,
        });
      }
    }

    if (!segments.length) throw new Error('No playable segments inside M3U8 playlist');

    const keyCache = new Map();
    const buffers = new Array(segments.length);
    let initBuf = null;
    if (initMapUrl) {
      initBuf = await this._fetchTextOrBin(initMapUrl, entry.headers, signal, true);
    }

    entry.total = segments.length;
    let completed = 0;
    let lastTick = Date.now();
    let bytesSinceTick = 0;
    let cursor = 0;

    const worker = async () => {
      while (!signal.aborted) {
        const i = cursor++;
        if (i >= segments.length) break;
        const seg = segments[i];
        let buf = await this._fetchTextOrBin(seg.url, entry.headers, signal, true);

        if (seg.key) {
          let keyBuf = keyCache.get(seg.key.uri);
          if (!keyBuf) {
            keyBuf = await this._fetchTextOrBin(seg.key.uri, entry.headers, signal, true);
            keyCache.set(seg.key.uri, keyBuf);
          }
          let ivBuf;
          if (seg.key.iv) {
            const hex = seg.key.iv.replace(/^0x/i, '').padStart(32, '0');
            ivBuf = Buffer.from(hex, 'hex');
          } else {
            ivBuf = Buffer.alloc(16);
            ivBuf.writeUInt32BE(seg.seq, 12);
          }
          const dec = crypto.createDecipheriv('aes-128-cbc', keyBuf, ivBuf);
          buf = Buffer.concat([dec.update(buf), dec.final()]);
        }

        buffers[i] = buf;
        completed++;
        entry.received += buf.length;
        bytesSinceTick += buf.length;
        entry.pct = Math.min(96, Math.round((completed / segments.length) * 96));

        const now = Date.now();
        if (now - lastTick >= 450) {
          entry.speedBps = Math.round((bytesSinceTick / (now - lastTick)) * 1000);
          bytesSinceTick = 0;
          lastTick = now;
          this._notify(entry);
        }
      }
    };

    await Promise.all([worker(), worker(), worker(), worker()]);
    if (signal.aborted) return;

    entry.status = 'muxing';
    this._notify(entry);

    const tempTsPath = entry.filePath.replace(/\.mp4$/i, '.ts');
    const ws = fs.createWriteStream(initBuf ? entry.filePath : tempTsPath);
    if (initBuf) ws.write(initBuf);
    for (const b of buffers) {
      if (b) ws.write(b);
    }
    await new Promise((res) => ws.end(res));

    let finalPath = initBuf ? entry.filePath : tempTsPath;
    if (!initBuf) {
      finalPath = await tryRemuxWithFfmpeg(tempTsPath, entry.filePath);
    }

    entry.filePath = finalPath;
    entry.filename = path.basename(finalPath);
    entry.total = entry.received;
    entry.pct = 100;
    entry.speedBps = 0;
    entry.status = 'completed';
    this.activeJobs.delete(entry.id);
    this._notify(entry);
  }
}

module.exports = { DownloadManager };
