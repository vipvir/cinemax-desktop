'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFile, execSync } = require('child_process');
const { DEFAULT_UA } = require('../extractors/common.cjs');

let customUserDataDir = '';
function setDecoderUserDataDir(dir) {
  customUserDataDir = dir || '';
}

function findFfmpegBinary() {
  const candidates = [
    customUserDataDir ? path.join(customUserDataDir, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg') : '',
    path.join(process.resourcesPath || '', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
    'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
    path.join(process.env.USERPROFILE || '', 'scoop', 'shims', 'ffmpeg.exe'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  try {
    const cmd = process.platform === 'win32' ? 'where ffmpeg.exe' : 'which ffmpeg';
    const found = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(/\r?\n/)[0];
    if (found && fs.existsSync(found)) return found;
  } catch { /* Not installed */ }
  return null;
}

class DecoderSettingsStore {
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'decoder-settings.json');
    this.data = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (['swhw', 'hw', 'sw'].includes(parsed?.mode)) return parsed;
      }
    } catch { /* Ignore */ }
    return { mode: 'swhw' };
  }

  getMode() {
    return this.data.mode || 'swhw';
  }

  setMode(mode) {
    if (!['swhw', 'hw', 'sw'].includes(mode)) return this.getMode();
    this.data.mode = mode;
    try { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); } catch { /* Ignore */ }
    return mode;
  }
}

class DecoderStreamBridge {
  constructor() {
    this.ffmpegPath = findFfmpegBinary();
    this.tokens = new Map();
    this.activeProcs = new Set();
    this.port = 0;
    this.server = null;
  }

  async ensureStarted() {
    if (this.server && this.port) return this.port;
    this.server = http.createServer((req, res) => this._handleReq(req, res));
    await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.port = this.server.address().port;
    return this.port;
  }

  getInfo(mode) {
    if (!this.ffmpegPath) this.ffmpegPath = findFfmpegBinary();
    return {
      mode,
      ffmpegAvailable: !!this.ffmpegPath,
      ffmpegPath: this.ffmpegPath || '',
    };
  }

  async createProxyUrl({ url, headers = {}, mode = 'audio-fix' }) {
    if (!this.ffmpegPath) this.ffmpegPath = findFfmpegBinary();
    if (!this.ffmpegPath) {
      return { ok: false, error: 'FFmpeg not found — click "Install Audio Engine" or open in VLC / MPV' };
    }
    if (!url || !/^https?:\/\//i.test(url)) return { ok: false, error: 'Invalid stream URL' };
    const port = await this.ensureStarted();
    const token = crypto.randomBytes(12).toString('hex');
    this.tokens.set(token, { url, headers, mode, createdAt: Date.now() });
    if (this.tokens.size > 20) {
      const oldest = this.tokens.keys().next().value;
      if (oldest) this.tokens.delete(oldest);
    }
    return { ok: true, proxyUrl: `http://127.0.0.1:${port}/transcode/${token}.mp4` };
  }

  async installFfmpegCodec(userDataDir) {
    if (process.platform !== 'win32') return { ok: false, error: 'Auto-install supports Windows x64' };
    if (this.ffmpegPath && fs.existsSync(this.ffmpegPath)) return { ok: true, ffmpegPath: this.ffmpegPath };
    const binDir = path.join(userDataDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const zipPath = path.join(binDir, 'ffmpeg-win64.zip');
    const url = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
    try {
      const r = await fetch(url, { headers: { 'User-Agent': DEFAULT_UA }, redirect: 'follow' });
      if (!r.ok || !r.body) return { ok: false, error: `Download failed (${r.status})` };
      const ws = fs.createWriteStream(zipPath);
      const reader = r.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        ws.write(Buffer.from(value));
      }
      await new Promise((res) => ws.end(res));
      // Built-in Windows 10/11 bsdtar extracts zip reliably with flat strip or locate ffmpeg.exe
      await new Promise((res, rej) => {
        execFile('tar', ['-xf', zipPath, '-C', binDir], { windowsHide: true }, (err) => (err ? rej(err) : res()));
      });
      try { fs.unlinkSync(zipPath); } catch { /* Ignore */ }
      const walkFind = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            const sub = walkFind(full);
            if (sub) return sub;
          } else if (ent.name.toLowerCase() === 'ffmpeg.exe') return full;
        }
        return null;
      };
      const foundExe = walkFind(binDir);
      if (foundExe) {
        const finalExe = path.join(binDir, 'ffmpeg.exe');
        if (foundExe !== finalExe) fs.copyFileSync(foundExe, finalExe);
        this.ffmpegPath = finalExe;
        return { ok: true, ffmpegPath: finalExe };
      }
      return { ok: false, error: 'Could not locate ffmpeg.exe after extraction' };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }

  stopAll() {
    for (const proc of this.activeProcs) {
      try { proc.kill('SIGKILL'); } catch { /* Ignore */ }
    }
    this.activeProcs.clear();
  }

  _handleReq(req, res) {
    const match = /^\/transcode\/([a-f0-9]+)\.mp4$/i.exec((req.url || '').split('?')[0]);
    const entry = match ? this.tokens.get(match[1]) : null;
    if (!entry || !this.ffmpegPath) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ua = entry.headers?.['User-Agent'] || entry.headers?.['user-agent'] || DEFAULT_UA;
    const hdrPairs = [];
    for (const [k, v] of Object.entries(entry.headers || {})) {
      if (k && v && k.toLowerCase() !== 'user-agent') hdrPairs.push(`${k}: ${v}\r\n`);
    }

    const args = ['-hide_banner', '-loglevel', 'error', '-user_agent', ua];
    if (hdrPairs.length) args.push('-headers', hdrPairs.join(''));
    args.push('-i', entry.url);

    if (entry.mode === 'full-sw') {
      args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '22', '-pix_fmt', 'yuv420p');
    } else {
      args.push('-c:v', 'copy');
    }
    args.push(
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-f', 'mp4', 'pipe:1'
    );

    const proc = spawn(this.ffmpegPath, args, { windowsHide: true });
    this.activeProcs.add(proc);

    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });

    proc.stdout.pipe(res);
    const cleanup = () => {
      this.activeProcs.delete(proc);
      try { if (!proc.killed) proc.kill('SIGKILL'); } catch { /* Ignore */ }
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    proc.on('exit', () => this.activeProcs.delete(proc));
    proc.on('error', () => {
      cleanup();
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  }
}

module.exports = { DecoderSettingsStore, DecoderStreamBridge, setDecoderUserDataDir };
