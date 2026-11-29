'use strict';

const net = require('net');
const os = require('os');

const DISCORD_CLIENT_ID = '1211920132419358750';

class DiscordRpcClient {
  constructor() {
    this.enabled = true;
    this.socket = null;
    this.ready = false;
  }

  setEnabled(flag) {
    this.enabled = !!flag;
    if (!this.enabled) this.clear();
  }

  _encodeFrame(op, payload) {
    const data = Buffer.from(JSON.stringify(payload), 'utf8');
    const hdr = Buffer.alloc(8);
    hdr.writeInt32LE(op, 0);
    hdr.writeInt32LE(data.length, 4);
    return Buffer.concat([hdr, data]);
  }

  _getPipePath(i = 0) {
    if (process.platform === 'win32') return `\\\\?\\pipe\\discord-ipc-${i}`;
    const runtime = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || os.tmpdir();
    return `${runtime.replace(/\/$/, '')}/discord-ipc-${i}`;
  }

  async _ensureConnected() {
    if (!this.enabled) return false;
    if (this.socket && this.ready && !this.socket.destroyed) return true;

    for (let i = 0; i < 3; i++) {
      const ok = await new Promise((resolve) => {
        const sock = net.createConnection(this._getPipePath(i));
        const t = setTimeout(() => { sock.destroy(); resolve(false); }, 1000);
        sock.once('error', () => { clearTimeout(t); resolve(false); });
        sock.once('connect', () => {
          clearTimeout(t);
          this.socket = sock;
          sock.on('close', () => { this.ready = false; this.socket = null; });
          sock.write(this._encodeFrame(0, { v: 1, client_id: DISCORD_CLIENT_ID }));
          this.ready = true;
          resolve(true);
        });
      });
      if (ok) return true;
    }
    return false;
  }

  async setActivity({ details = 'Browsing CinemaX', state = 'Movies, Series & Live TV' } = {}) {
    if (!this.enabled) return false;
    try {
      const ok = await this._ensureConnected();
      if (!ok || !this.socket) return false;
      const payload = {
        cmd: 'SET_ACTIVITY',
        args: {
          pid: process.pid,
          activity: {
            details: String(details).slice(0, 120),
            state: String(state).slice(0, 120),
            timestamps: { start: Math.floor(Date.now() / 1000) },
          },
        },
        nonce: `cx_${Date.now()}`,
      };
      this.socket.write(this._encodeFrame(1, payload));
      return true;
    } catch {
      return false;
    }
  }

  clear() {
    try {
      if (this.socket && !this.socket.destroyed) {
        this.socket.write(this._encodeFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid }, nonce: `cx_clr_${Date.now()}` }));
      }
    } catch { /* Ignore */ }
  }
}

module.exports = { DiscordRpcClient };
