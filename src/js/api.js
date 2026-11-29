export const USER_API = 'https://moviesbuzz.top/user_api/api/';
export const TMDB_API = 'https://moviesbuzz.top/user_api/api/tmdb/';
export const SERIES_API = 'https://moviesbuzz.top/series/api/';
export const STREAM_API = 'https://apk.moviesbuzz.top/api/stream/';
export const REELS_API = 'https://www.chartdrama.com/api/';
export const IMG_W500 = 'https://image.tmdb.org/t/p/w500';
export const IMG_ORIG = 'https://image.tmdb.org/t/p/original';

const STORAGE_KEYS = {
  TOKEN: 'cinemax_pc_token',
  USER: 'cinemax_pc_user',
  WATCHLIST: 'cinemax_pc_watchlist',
  HISTORY: 'cinemax_pc_history',
  CONTINUE: 'cinemax_pc_continue',
  LIVE_HEALTH: 'cinemax_pc_live_health',
  LIVE_PREFS: 'cinemax_pc_live_prefs',
  SIDEBAR_COLLAPSED: 'cinemax_pc_sidebar_collapsed',
};

export const state = {
  token: localStorage.getItem(STORAGE_KEYS.TOKEN) || '',
  user: JSON.parse(localStorage.getItem(STORAGE_KEYS.USER) || 'null'),
  deviceInfo: { deviceId: 'pc_web_fallback', deviceName: 'CinemaX PC', platform: 'win32', version: '2.0.0' },
  watchlist: JSON.parse(localStorage.getItem(STORAGE_KEYS.WATCHLIST) || '[]'),
  history: JSON.parse(localStorage.getItem(STORAGE_KEYS.HISTORY) || '[]'),
  continueWatch: JSON.parse(localStorage.getItem(STORAGE_KEYS.CONTINUE) || '[]'),
  cachedHomeSections: null,
  cachedLiveChannels: [],
  notices: [],
  packages: [],
  config: {},
  onAuthChange: null,
  onOpenDetail: null,
};

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function toast(msg, duration = 3000) {
  const host = document.getElementById('toastHost');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast-msg';
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

export function imgUrl(path, orig = false) {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  return (orig ? IMG_ORIG : IMG_W500) + path;
}

export function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  return `${(b / (1024 ** i)).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

export function countryToFlag(country) {
  switch (String(country || '').toLowerCase()) {
    case 'bangladesh': return '🇧🇩';
    case 'india': return '🇮🇳';
    case 'pakistan': return '🇵🇰';
    case 'usa': return '🇺🇸';
    case 'uk': return '🇬🇧';
    case 'uae': return '🇦🇪';
    case 'saudi arabia': return '🇸🇦';
    case 'canada': return '🇨🇦';
    case 'australia': return '🇦🇺';
    case 'turkey': return '🇹🇷';
    case 'malaysia': return '🇲🇾';
    case 'singapore': return '🇸🇬';
    case 'japan': return '🇯🇵';
    case 'south korea': return '🇰🇷';
    default: return '🌍';
  }
}

export function setAmbientAccent(seedStr = '') {
  const el = document.getElementById('bgAmbilight');
  if (!el) return;
  if (!seedStr) {
    el.style.background =
      'radial-gradient(circle at 18% 8%, rgba(229, 9, 20, 0.14), transparent 44%), radial-gradient(circle at 84% 12%, rgba(0, 229, 255, 0.11), transparent 42%)';
    return;
  }
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) hash = ((hash << 5) - hash + seedStr.charCodeAt(i)) | 0;
  const hue1 = Math.abs(hash) % 360;
  const hue2 = (hue1 + 145) % 360;
  el.style.background = `radial-gradient(circle at 22% 10%, hsla(${hue1}, 82%, 52%, 0.20), transparent 48%), radial-gradient(circle at 82% 18%, hsla(${hue2}, 85%, 54%, 0.14), transparent 45%)`;
}

export function isVipActive() {
  if (!state.user) return false;
  if (state.user.role === 'admin' || state.user.isAdmin) return true;
  if (!state.user.isPremium) return false;
  const exp = Number(state.user.premiumExpiresAt || 0);
  return exp === 0 || exp > Date.now();
}

export function saveAuth(token, user) {
  state.token = token || '';
  state.user = user || null;
  if (state.token) localStorage.setItem(STORAGE_KEYS.TOKEN, state.token);
  else localStorage.removeItem(STORAGE_KEYS.TOKEN);
  if (state.user) localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(state.user));
  else localStorage.removeItem(STORAGE_KEYS.USER);
  if (typeof state.onAuthChange === 'function') state.onAuthChange();
}

export async function initDeviceInfo() {
  if (window.cinemaxNative?.getDeviceInfo) {
    state.deviceInfo = await window.cinemaxNative.getDeviceInfo();
  }
}

export async function userApi(route, method = 'GET', body = null, query = {}) {
  const qs = new URLSearchParams(query).toString();
  const url = `${USER_API}${route.replace(/^\/+/, '')}${qs ? (route.includes('?') ? '&' : '?') + qs : ''}`;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  const res = await fetch(url, {
    method,
    headers,
    body: body && method !== 'GET' ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.code = data.code || '';
    err.payload = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function tmdbGet(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const url = `${TMDB_API}${path.replace(/^\/+/, '')}${qs ? '?' + qs : ''}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`TMDB error (${res.status})`);
  return res.json();
}

export async function seriesGet(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const url = `${SERIES_API}${path.replace(/^\/+/, '')}${qs ? '?' + qs : ''}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Series API error (${res.status})`);
  return res.json();
}

export async function reelsGet(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const url = `${REELS_API}${path.replace(/^\/+/, '')}${qs ? '?' + qs : ''}`;
  if (window.cinemaxNative?.netFetch) {
    const r = await window.cinemaxNative.netFetch(url, {
      headers: { Referer: 'https://www.chartdrama.com/', Accept: 'application/json' },
    });
    if (!r.ok || !r.data) throw new Error(r.error || `Reels API error (${r.status})`);
    return r.data;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Reels API error (${res.status})`);
  return res.json();
}

/**
 * Full parallel extraction via Electron Native IPC (11 direct providers + HTTP unpackers + Headless Sniffer).
 * Falls back cleanly to direct HTTP call if running outside Electron.
 */
export async function resolveMediaStreams({
  tmdbId,
  isSeries = false,
  season = 1,
  episode = 1,
  mediaTitle = '',
  hotMediaId = null,
  forceSniff = false,
  onProgress = null,
}) {
  if (window.cinemaxNative?.extractStreams) {
    const requestId = `ext_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    let unsub = null;
    if (typeof onProgress === 'function' && window.cinemaxNative.onStreamProgress) {
      unsub = window.cinemaxNative.onStreamProgress((ev) => {
        if (ev.requestId === requestId) {
          onProgress({
            direct: ev.directStreams || [],
            embeds: ev.embedServers || [],
            stageLabel: ev.stageLabel || '',
            done: !!ev.done,
          });
        }
      });
    }
    try {
      const res = await window.cinemaxNative.extractStreams({
        requestId,
        tmdbId: Number(tmdbId || 0),
        isSeries: !!isSeries,
        season: Number(season || 1),
        episode: Number(episode || 1),
        mediaTitle: String(mediaTitle || ''),
        hotMediaId: hotMediaId || null,
        forceSniff: !!forceSniff,
      });
      return {
        direct: res?.directStreams || [],
        embeds: res?.embedServers || [],
        externalWatchUrl: '',
      };
    } finally {
      if (unsub) unsub();
    }
  }

  // Fallback for plain browser mode
  const ep = isSeries ? `tv/${tmdbId}?season=${season}&episode=${episode}` : `movie/${tmdbId}`;
  const r = await fetch(`${STREAM_API}${ep}`, { headers: { Accept: 'application/json' } });
  const root = await r.json().catch(() => ({}));
  const direct = (root.streams || []).map((item) => ({
    serverName: item.name || item.provider || 'Direct Stream',
    quality: String(item.quality || '1080P').toUpperCase(),
    url: String(item.url || item.directUrl || '').trim(),
    downloadUrl: String(item.url || item.directUrl || '').trim(),
    isEmbed: false,
    isHls: item.format === 'm3u8' || String(item.url || '').includes('.m3u8'),
    headers: item.headers || {},
    notes: 'Direct Stream',
  })).filter((x) => x.url);
  const embeds = (root.embedServers || []).map((e) => ({
    serverName: e.name || 'Embed Server',
    quality: 'HD',
    url: e.embedUrl || e.url || '',
    isEmbed: true,
    isHls: false,
    headers: {},
    notes: 'Web Embed Fallback',
  })).filter((x) => x.url);
  return { direct, embeds, externalWatchUrl: '' };
}

/* Watchlist, History & Continue Watching Sync */
export function isInWatchlist(id) {
  return state.watchlist.some((x) => Number(x.id) === Number(id));
}

export async function toggleWatchlist(item) {
  const id = Number(item.id);
  const exists = isInWatchlist(id);
  if (exists) {
    state.watchlist = state.watchlist.filter((x) => Number(x.id) !== id);
    toast('Removed from Watchlist');
  } else {
    state.watchlist.unshift(item);
    toast('Added to Watchlist');
  }
  localStorage.setItem(STORAGE_KEYS.WATCHLIST, JSON.stringify(state.watchlist.slice(0, 80)));
  if (state.token) {
    try {
      await userApi('library/upsert', 'POST', {
        listType: 'watchlist',
        action: exists ? 'remove' : 'upsert',
        itemId: id,
        payload: item,
      });
    } catch { /* Non-fatal */ }
  }
}

export async function recordWatchProgress(item, progressSec = 0, durationSec = 0) {
  const id = Number(item?.id || 0);
  if (!id) return;
  const entry = { ...item, progressSec: Math.round(progressSec), durationSec: Math.round(durationSec), updatedAt: Date.now() };
  state.history = [entry, ...state.history.filter((x) => Number(x.id) !== id)].slice(0, 60);
  state.continueWatch = [entry, ...state.continueWatch.filter((x) => Number(x.id) !== id)].slice(0, 24);
  localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(state.history));
  localStorage.setItem(STORAGE_KEYS.CONTINUE, JSON.stringify(state.continueWatch));
  if (state.token) {
    try {
      await userApi('library/upsert', 'POST', {
        listType: 'continue',
        action: 'upsert',
        itemId: id,
        payload: entry,
      });
    } catch { /* Non-fatal */ }
  }
}

export async function syncLibraryFromServer() {
  if (!state.token) return;
  try {
    const r = await userApi('library/sync', 'GET');
    if (Array.isArray(r.watchlist) && r.watchlist.length) {
      state.watchlist = r.watchlist;
      localStorage.setItem(STORAGE_KEYS.WATCHLIST, JSON.stringify(r.watchlist));
    }
    if (Array.isArray(r.continueWatch) && r.continueWatch.length) {
      state.continueWatch = r.continueWatch;
      localStorage.setItem(STORAGE_KEYS.CONTINUE, JSON.stringify(r.continueWatch));
    }
    if (Array.isArray(r.history) && r.history.length) {
      state.history = r.history;
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(r.history));
    }
  } catch { /* Non-fatal */ }
}

export const LivePrefs = {
  loadHealth: () => JSON.parse(localStorage.getItem(STORAGE_KEYS.LIVE_HEALTH) || '{}'),
  saveHealthBatch: (batch, markDone = false) => {
    const cur = LivePrefs.loadHealth();
    cur.map = { ...(cur.map || {}), ...batch };
    if (markDone) cur.lastScanMs = Date.now();
    localStorage.setItem(STORAGE_KEYS.LIVE_HEALTH, JSON.stringify(cur));
  },
  clearHealth: () => localStorage.removeItem(STORAGE_KEYS.LIVE_HEALTH),
  getFlags: () => ({ autoScan: true, workingOnly: true, ...JSON.parse(localStorage.getItem(STORAGE_KEYS.LIVE_PREFS) || '{}') }),
  setFlag: (k, v) => {
    const f = LivePrefs.getFlags();
    f[k] = v;
    localStorage.setItem(STORAGE_KEYS.LIVE_PREFS, JSON.stringify(f));
  },
};

export function getSidebarCollapsed() {
  return localStorage.getItem(STORAGE_KEYS.SIDEBAR_COLLAPSED) === '1';
}
export function setSidebarCollapsed(flag) {
  localStorage.setItem(STORAGE_KEYS.SIDEBAR_COLLAPSED, flag ? '1' : '0');
}
