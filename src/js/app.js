import {
  esc, formatBytes, initDeviceInfo, isVipActive, saveAuth,
  state, syncLibraryFromServer, toast, userApi,
} from './api.js';
import { openLiveMultiView, setupPlayerControls } from './player.js';
import { closeDetailPage, openMediaDetail, renderHomeTab, renderWatchlistTab } from './home.js';
import { renderTvCatalogTab, renderTvSearchTab } from './tvViews.js';
import { getLivePool, renderLiveTvTab, stopLiveScan } from './livetv.js';
import { renderHotAndReelsTab } from './seriesReels.js';
import { renderDownloadsTab, updateDownloadsBadge } from './downloads.js';
import { renderActorsTab, renderStudiosOttTab } from './hubs.js';
import {
  openAuthModal, openNoticesModal, openRequestModal,
  renderAdminTab, renderProfileTab,
} from './accountAdmin.js';
import { openCommandPalette } from './commandPalette.js';
import { openSyncAndPartyModal } from './partyQr.js';
import { initTvSpatialNavigation } from './tvNav.js';

let currentTab = 'home';
let bannerHideTimer = null;

function updateClock() {
  const el = document.getElementById('tvClock');
  if (!el) return;
  const now = new Date();
  el.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function refreshHeaderUser() {
  const nameEl = document.getElementById('headerUserName');
  const coinsEl = document.getElementById('headerCoinsVal');
  const adminBtn = document.getElementById('navAdminBtn');
  if (nameEl) {
    nameEl.textContent = state.user
      ? (isVipActive() ? `${state.user.name} (VIP)` : state.user.name)
      : 'Sign In';
  }
  if (coinsEl) coinsEl.textContent = String(state.user?.coins ?? 0);
  if (adminBtn) {
    const isAdmin = state.user?.role === 'admin' || !!state.user?.isAdmin;
    adminBtn.classList.toggle('hidden', !isAdmin);
  }
}

export function switchTab(tab) {
  currentTab = tab || 'home';
  document.querySelectorAll('#sidebarNav .nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === currentTab);
  });
  closeDetailPage();
  if (currentTab !== 'livetv') stopLiveScan();
  const vp = document.getElementById('mainViewport');
  if (vp) vp.scrollTop = 0;

  const host = document.getElementById('tabContent');
  if (!host) return;
  switch (currentTab) {
    case 'search': return renderTvSearchTab(host);
    case 'movies': return renderTvCatalogTab(host, 'movie');
    case 'series': return renderTvCatalogTab(host, 'tv');
    case 'livetv': return renderLiveTvTab(host);
    case 'studios': return renderStudiosOttTab(host);
    case 'actors': return renderActorsTab(host);
    case 'hotreels': return renderHotAndReelsTab(host);
    case 'watchlist': return renderWatchlistTab(host);
    case 'downloads': return renderDownloadsTab(host);
    case 'profile': return renderProfileTab(host);
    case 'admin': return renderAdminTab(host);
    case 'home':
    default: return renderHomeTab(host);
  }
}

function handleBackAction() {
  const cmdModal = document.getElementById('cmdPaletteModal');
  if (cmdModal && !cmdModal.classList.contains('hidden')) {
    cmdModal.classList.add('hidden');
    return true;
  }
  const genModal = document.getElementById('genericModal');
  if (genModal && !genModal.classList.contains('hidden')) {
    genModal.classList.add('hidden');
    return true;
  }
  const mvModal = document.getElementById('multiViewModal');
  if (mvModal && !mvModal.classList.contains('hidden')) {
    document.getElementById('multiViewCloseBtn')?.click();
    return true;
  }
  const detail = document.getElementById('detailPage');
  if (detail && !detail.classList.contains('hidden')) {
    closeDetailPage();
    return true;
  }
  if (currentTab !== 'home') {
    switchTab('home');
    return true;
  }
  return false;
}

async function handleUpdateCheck(silent = false) {
  if (!window.cinemaxNative?.checkUpdate) {
    if (!silent) toast('Desktop auto-updater is available inside the installed Windows app.');
    return;
  }
  if (!silent) toast('↻ Checking GitHub Releases for updates...');
  const info = await window.cinemaxNative.checkUpdate().catch(() => null);
  if (!info || !info.ok) {
    if (!silent) toast(`Update check failed: ${info?.error || 'Network unavailable'}`);
    return;
  }

  const topBtn = document.getElementById('btnCheckUpdate');
  if (topBtn) {
    topBtn.classList.toggle('hidden', !info.hasUpdate);
    if (info.hasUpdate) topBtn.textContent = `⬆ v${info.latestVersion}`;
  }

  if (!info.hasUpdate) {
    if (!silent) toast(`✅ CinemaX Smart TV Beta is up to date (v${info.currentVersion})`);
    return;
  }

  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');
  if (!modal || !body) return;
  modal.classList.remove('hidden');
  body.innerHTML = `
    <h2 style="margin:0 0 8px">⬆ New Release Available: v${esc(info.latestVersion)}</h2>
    <div style="color:var(--muted);font-size:13px;margin-bottom:14px">
      Installed: <b>v${esc(info.currentVersion)}</b> • Package: <b>${esc(info.assetName || 'CinemaX Installer')}</b>
    </div>
    <div id="updProgText" style="font-size:12.5px;color:var(--cyan);margin-bottom:12px">Ready to download update package.</div>
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      <button class="pill-btn crimson tv-focusable" id="updDlBtn">⬇ Download Installer</button>
      <button class="pill-btn tv-focusable" id="updOpenRelBtn">🌐 Open GitHub Release</button>
    </div>
  `;

  body.querySelector('#updOpenRelBtn').onclick = () => window.cinemaxNative.openExternal(info.releaseUrl);
  body.querySelector('#updDlBtn').onclick = async () => {
    const st = body.querySelector('#updProgText');
    const unsub = window.cinemaxNative.onUpdateProgress?.((p) => {
      if (st) st.textContent = `⬇ Downloading: ${p.pct}% (${formatBytes(p.received)} / ${formatBytes(p.total)})`;
    });
    const res = await window.cinemaxNative.downloadUpdate(info);
    unsub?.();
    if (res?.ok) {
      if (st) st.textContent = `✅ Downloaded cleanly: ${res.filePath}`;
      toast('✅ Installer saved & revealed in Downloads!');
    } else if (st) {
      st.textContent = `⚠ Download failed: ${res?.error || 'Error'}`;
    }
  };
}

function launchCommandPalette() {
  openCommandPalette({
    onCommand: async (key) => {
      if (['search', 'movies', 'series', 'livetv', 'studios', 'actors', 'hotreels', 'watchlist', 'downloads', 'profile', 'admin'].includes(key)) {
        switchTab(key);
      } else if (key === 'multiview') {
        const pool = state.cachedLiveChannels.length ? state.cachedLiveChannels : getLivePool();
        openLiveMultiView(pool);
      } else if (key === 'sync') {
        openSyncAndPartyModal();
      } else if (key === 'fullscreen') {
        const isFs = await window.cinemaxNative?.toggleFullscreen?.();
        const btn = document.getElementById('btnTvFullscreen');
        if (btn && typeof isFs === 'boolean') btn.textContent = isFs ? '⛶ Exit TV Mode' : '⛶ TV Fullscreen';
      } else if (key === 'update') {
        handleUpdateCheck(false);
      }
    },
  });
}

async function boot() {
  updateClock();
  setInterval(updateClock, 15000);

  await initDeviceInfo();
  setupPlayerControls();
  state.onAuthChange = refreshHeaderUser;
  state.onOpenDetail = openMediaDetail;
  refreshHeaderUser();

  document.getElementById('winMin')?.addEventListener('click', () => window.cinemaxNative?.minimize());
  document.getElementById('winMax')?.addEventListener('click', () => window.cinemaxNative?.toggleMaximize());
  document.getElementById('winClose')?.addEventListener('click', () => window.cinemaxNative?.close());

  document.getElementById('btnBrandHome')?.addEventListener('click', () => switchTab('home'));
  document.getElementById('btnTvPalette')?.addEventListener('click', launchCommandPalette);
  document.getElementById('btnMobileSync')?.addEventListener('click', () => openSyncAndPartyModal());
  document.getElementById('btnCheckUpdate')?.addEventListener('click', () => handleUpdateCheck(false));
  document.getElementById('btnSidebarUpdate')?.addEventListener('click', () => handleUpdateCheck(false));
  document.getElementById('btnNoticeBell')?.addEventListener('click', openNoticesModal);
  document.getElementById('btnRequestContent')?.addEventListener('click', openRequestModal);
  document.getElementById('btnHeaderCoins')?.addEventListener('click', () => switchTab('profile'));
  document.getElementById('btnHeaderUser')?.addEventListener('click', () => {
    if (state.user) switchTab('profile');
    else openAuthModal();
  });

  document.getElementById('btnTvFullscreen')?.addEventListener('click', async () => {
    const isFs = await window.cinemaxNative?.toggleFullscreen?.();
    const btn = document.getElementById('btnTvFullscreen');
    if (btn && typeof isFs === 'boolean') btn.textContent = isFs ? '⛶ Exit TV Mode' : '⛶ TV Fullscreen';
  });

  const genericModal = document.getElementById('genericModal');
  document.getElementById('genericClose')?.addEventListener('click', () => genericModal?.classList.add('hidden'));
  genericModal?.addEventListener('click', (e) => {
    if (e.target === genericModal) genericModal.classList.add('hidden');
  });

  document.querySelectorAll('#sidebarNav .nav-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      launchCommandPalette();
    }
  });

  initTvSpatialNavigation({ onBack: handleBackAction });
  window.cinemaxNative?.onNavigate?.((tab) => switchTab(tab));

  if (window.cinemaxNative?.onDownloadUpdate) {
    const dlBanner = document.getElementById('downloadBanner');
    window.cinemaxNative.onDownloadUpdate((payload) => {
      updateDownloadsBadge(payload?.items || []);
      const p = payload?.progressItem;
      if (dlBanner && p) {
        dlBanner.classList.remove('hidden');
        dlBanner.innerHTML = p.status === 'completed'
          ? `✅ Offline ready: <b>${esc(p.title)}</b>`
          : `⬇ Downloading <b>${esc(p.title)}</b> (${p.pct || 0}%)`;
        clearTimeout(bannerHideTimer);
        if (p.status === 'completed' || p.status === 'failed' || p.status === 'cancelled') {
          bannerHideTimer = setTimeout(() => dlBanner.classList.add('hidden'), 4200);
        }
      }
    });
  }

  if (window.cinemaxNative?.listDownloads) {
    const existing = await window.cinemaxNative.listDownloads().catch(() => []);
    updateDownloadsBadge(existing);
  }

  switchTab('home');

  // Non-blocking background sync: server status, account refresh, notices, live cache & auto-updater
  userApi('health', 'GET').then(() => {
    const sb = document.getElementById('serverStatusBadge');
    if (sb) { sb.textContent = '● Live'; sb.style.color = '#4ADE80'; }
  }).catch(() => {
    const sb = document.getElementById('serverStatusBadge');
    if (sb) { sb.textContent = '● Off'; sb.style.color = '#F87171'; }
  });

  if (state.token) {
    userApi('user/me', 'GET').then((me) => {
      if (me?.user) {
        saveAuth(state.token, me.user);
        syncLibraryFromServer();
      }
    }).catch((err) => {
      if (/401|unauthor/i.test(String(err?.message || ''))) saveAuth('', null);
    });
  }

  userApi('notices', 'GET').then((n) => {
    if (Array.isArray(n?.notices) && n.notices.length) {
      state.notices = n.notices;
      document.getElementById('noticeBadge')?.classList.remove('hidden');
    }
  }).catch(() => {});

  userApi('live/channels', 'GET').then((r) => {
    if (Array.isArray(r?.channels)) state.cachedLiveChannels = r.channels;
  }).catch(() => {});

  setTimeout(() => handleUpdateCheck(true), 4000);
}

boot();
