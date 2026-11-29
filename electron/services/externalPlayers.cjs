'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { DEFAULT_UA } = require('../extractors/common.cjs');

const CANDIDATE_PLAYERS = [
  {
    id: 'vlc',
    name: 'VLC Media Player',
    exe: 'vlc.exe',
    paths: [
      'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
      'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe',
    ],
  },
  {
    id: 'potplayer',
    name: 'PotPlayer',
    exe: 'PotPlayerMini64.exe',
    paths: [
      'C:\\Program Files\\DAUM\\PotPlayer\\PotPlayerMini64.exe',
      'C:\\Program Files (x86)\\DAUM\\PotPlayer\\PotPlayerMini.exe',
    ],
  },
  {
    id: 'mpv',
    name: 'mpv Player',
    exe: 'mpv.exe',
    paths: [
      'C:\\Program Files\\mpv\\mpv.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'mpv', 'mpv.exe'),
    ],
  },
  {
    id: 'mpchc',
    name: 'MPC-HC',
    exe: 'mpc-hc64.exe',
    paths: [
      'C:\\Program Files\\MPC-HC\\mpc-hc64.exe',
      'C:\\Program Files (x86)\\MPC-HC\\mpc-hc.exe',
    ],
  },
];

function findOnPath(exe) {
  try {
    const cmd = process.platform === 'win32' ? `where ${exe}` : `which ${exe}`;
    const res = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(/\r?\n/)[0];
    if (res && fs.existsSync(res)) return res;
  } catch { /* Not on PATH */ }
  return null;
}

function detectExternalPlayers() {
  const found = [];
  for (const p of CANDIDATE_PLAYERS) {
    let exePath = p.paths.find((cand) => cand && fs.existsSync(cand)) || findOnPath(p.exe);
    if (!exePath && process.platform === 'linux') {
      exePath = findOnPath(p.id === 'mpchc' ? 'celluloid' : p.id);
    }
    if (exePath) {
      found.push({ id: p.id, name: p.name, exePath });
    }
  }
  return found;
}

function launchExternalPlayer({ playerId = '', url, title = 'CinemaX', headers = {} }) {
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, error: 'Invalid stream URL' };
  const installed = detectExternalPlayers();
  const target = (playerId ? installed.find((x) => x.id === playerId) : installed[0]) || null;
  if (!target) {
    return { ok: false, error: 'No VLC, MPV, or PotPlayer found on this PC' };
  }

  const ref = headers.Referer || headers.referer || '';
  const ua = headers['User-Agent'] || headers['user-agent'] || DEFAULT_UA;
  let args = [url];

  if (target.id === 'vlc') {
    args = [url, `--meta-title=${title}`, `--http-user-agent=${ua}`];
    if (ref) args.push(`--http-referrer=${ref}`);
  } else if (target.id === 'mpv') {
    args = [url, `--force-media-title=${title}`, `--user-agent=${ua}`];
    if (ref) args.push(`--referrer=${ref}`);
  }

  const child = spawn(target.exePath, args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  return { ok: true, playerName: target.name };
}

module.exports = { detectExternalPlayers, launchExternalPlayer };
