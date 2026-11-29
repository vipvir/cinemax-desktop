import {
  esc, getSidebarCollapsed, initDeviceInfo, saveAuth, setSidebarCollapsed,
  state, syncLibraryFromServer, tmdbGet, toast, userApi,
} from './api.js';
import { openLiveMultiView, setupPlayerControls } from './player.js';
import {
  bindCardClicks, closeDetailPage, mediaCardHtml, openMediaDetail,
  renderExploreTab, renderHomeTab, renderWatchlistTab,
} from './home.js';
import { getLivePool, renderLiveTvTab, stopLiveScan } from './livetv.js';
import { renderHotSeriesTab, renderReelsTab } from './seriesReels.js';
import { renderDownloadsTab, updateDownloadsBadge } from './downloads.js';
import { actorCardHtml, bindBrandAndActorClicks, renderActorsTab, renderStudiosOttTab } from './hubs.js';
import {
  openAuthModal, openNoticesModal, openRequestModal,
  renderAdminTab, renderProfileTab,
} from './accountAdmin.js';
import { openCommandPalette } from './commandPalette.js';
import { openSyncAndPartyModal } from './partyQr.js';

let currentTab = 'home';
let pendingUpdateInfo = null;

function refreshHeaderUser() {
  const nameEl = document.getElementById('headerUserName');
  const coinsEl = document.getElementById('headerCoinsVal');
  const adminBtn = document.getElementById('navAdminBtn');
  if (state.user) {
    nameEl.textContent = state.user.name || 'Account';
    coinsEl.textContent = String(state.user.coins || 0);
    const isAdmin = state.user.role === 'admin' || !!state.user.isAdmin;
    adminBtn?.classList.toggle('hidden', !isAdmin);
  } else {
    nameEl.textContent = 'Sign In';
    coinsEl.textContent = '0';
    adminBtn?.classList.add('hidden');
  }
}

async function switchTab(tab) {
  currentTab = tab;
  closeDetailPage();
  if (tab !== 'livetv') stopLiveScan();

  document.querySelectorAll('#sidebarNav .nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  const host = document.getElementById('tabContent');

  switch (tab) {
    case 'home': return renderHomeTab(host);
    case 'studios': return renderStudiosOttTab(host);
    case 'actors': return renderActorsTab(host);
    case 'livetv': return renderLiveTvTab(host);
    case 'reels': return renderReelsTab(host);
    case 'hot': return renderHotSeriesTab(host);
    case 'explore': return renderExploreTab(host);
    case 'downloads': return renderDownloadsTab(host);
    case 'watchlist': return renderWatchlistTab(host);
    case 'profile': return renderProfileTab(host);
    case 'admin': return renderAdminTab(host);
    default: return renderHomeTab(host);
  }
}

async function runGlobalSearch(q) {
  const clean = q.trim();
  if (!clean) return;
  if (clean.startsWith('>')) return triggerPalette();
  closeDetailPage();
  const host = document.getElementById('tabContent');
  stopLiveScan();
  document.querySelectorAll('#sidebarNav .nav-btn').forEach((b) => b.classList.remove('active'));
  host.innerHTML = `<div class="panel-box">⏳ Searching "${esc(clean)}" across CinemaX...</div>`;
  try {
    const r = await tmdbGet('search/multi', { query: clean, page: 1, include_adult: false });
    const all = r.results || [];
    const items = all.filter((x) => x.media_type === 'movie' || x.media_type === 'tv');
    const people = all.filter((x) => x.media_type === 'person' && x.profile_path);
    const map = new Map(items.map((i) => [String(i.id), i]));
    host.innerHTML = `
      <div class="section-header">
        <h2>🔍 Search Results for "${esc(clean)}" (${items.length + people.length})</h2>
        <button class="pill-btn sm" id="searchBackHome">← Back to Home</button>
      </div>
      ${people.length ? `<div class="section-header"><h3>🎭 Actors &amp; Stars</h3></div><div class="media-row">${people.map(actorCardHtml).join('')}</div>` : ''}
      ${items.length ? `<div class="media-grid">${items.map(mediaCardHtml).join('')}</div>` : (!people.length ? `<div class="panel-box" style="color:var(--muted)">No Movies, TV Series, or Actors found for "${esc(clean)}".</div>` : '')}
    `;
    bindCardClicks(host, map);
    bindBrandAndActorClicks(host);
    host.querySelector('#searchBackHome').onclick = () => switchTab('home');
  } catch (err) {
    host.innerHTML = `<div class="panel-box">Search failed: ${esc(err.message)}</div>`;
  }
}

function toggleSidebar() {
  const sb = document.getElementById('appSidebar');
  if (!sb) return;
  const collapsed = !sb.classList.contains('collapsed');
  sb.classList.toggle('collapsed', collapsed);
  setSidebarCollapsed(collapsed);
}

async function handleUpdateCheck(silent = false) {
  if (!window.cinemaxNative?.checkUpdate) return;
  if (!silent) toast('↻ Checking GitHub Releases for updates...');
  const info = await window.cinemaxNative.checkUpdate().catch(() => null);
  if (!info?.ok) {
    if (!silent) toast('Could not check updates right now');
    return;
  }
  if (!info.hasUpdate) {
    if (!silent) toast(`✅ CinemaX Desktop v${info.currentVersion} is up to date!`);
    return;
  }

  pendingUpdateInfo = info;
  const topBtn = document.getElementById('btnCheckUpdate');
  if (topBtn) {
    topBtn.textContent = `⬆ v${info.latestVersion}`;
    topBtn.classList.remove('hidden');
  }
  if (silent) return;

  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');
  body.innerHTML = `
    <h2 style="margin:0 0 10px">🚀 CinemaX Update Available: v${esc(info.latestVersion)}</h2>
    <p style="color:var(--muted);font-size:13px">Current: v${esc(info.currentVersion)} → Latest: <b>v${esc(info.latestVersion)}</b> (${esc(info.assetName)})</p>
    <div id="updProgText" style="margin:10px 0;color:var(--cyan);font-size:12.5px"></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      <button class="primary-btn" id="updDlBtn">⬇ Download ${esc(info.assetName)}</button>
      <button class="secondary-btn" id="updOpenRelBtn">🌐 Open Release Page</button>
    </div>
  `;
  body.querySelector('#updOpenRelBtn').onclick = () => window.cinemaxNative.openExternal(info.releaseUrl);
  body.querySelector('#updDlBtn').onclick = async () => {
    const progEl = body.querySelector('#updProgText');
    progEl.textContent = '⏳ Downloading update to Downloads folder...';
    const unsub = window.cinemaxNative.onUpdateProgress?.((p) => {
      progEl.textContent = `⬇ Downloading update... ${p.pct || 0}%`;
    });
    const res = await window.cinemaxNative.downloadUpdate(info);
    unsub?.();
    if (res?.ok) progEl.textContent = `✅ Saved to: ${res.filePath} (Opened in Explorer)`;
    else progEl.textContent = `⚠ Download error: ${res?.error || 'Failed'}`;
  };
  modal.classList.remove('hidden');
}

function triggerPalette() {
  openCommandPalette({
    onCommand: (key) => {
      if (key === 'studios') switchTab('studios');
      else if (key === 'actors') switchTab('actors');
      else if (key === 'livetv') switchTab('livetv');
      else if (key === 'downloads') switchTab('downloads');
      else if (key === 'multiview') {
        const pool = state.cachedLiveChannels.length ? state.cachedLiveChannels : getLivePool();
        openLiveMultiView(pool);
      } else if (key === 'sync') openSyncAndPartyModal();
      else if (key === 'sidebar') toggleSidebar();
      else if (key === 'update') handleUpdateCheck(false);
    },
  });
}

function bindShellEvents() {
  if (getSidebarCollapsed()) document.getElementById('appSidebar')?.classList.add('collapsed');

  document.getElementById('sidebarToggleBtn')?.addEventListener('click', toggleSidebar);
  document.getElementById('winMin')?.addEventListener('click', () => window.cinemaxNative?.minimize());
  document.getElementById('winMax')?.addEventListener('click', () => window.cinemaxNative?.toggleMaximize());
  document.getElementById('winClose')?.addEventListener('click', () => window.cinemaxNative?.close());

  document.getElementById('btnBrandHome')?.addEventListener('click', () => switchTab('home'));
  document.querySelectorAll('#sidebarNav .nav-btn').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  document.getElementById('btnMobileSync')?.addEventListener('click', () => openSyncAndPartyModal());
  document.getElementById('btnCheckUpdate')?.addEventListener('click', () => handleUpdateCheck(false));
  document.getElementById('btnSidebarUpdate')?.addEventListener('click', () => handleUpdateCheck(false));
  document.getElementById('btnNoticeBell')?.addEventListener('click', openNoticesModal);
  document.getElementById('btnRequestContent')?.addEventListener('click', openRequestModal);
  document.getElementById('btnHeaderCoins')?.addEventListener('click', () => switchTab('profile'));
  document.getElementById('btnHeaderUser')?.addEventListener('click', () => {
    if (state.token) switchTab('profile');
    else openAuthModal(() => switchTab(currentTab));
  });

  document.getElementById('genericClose')?.addEventListener('click', () => {
    document.getElementById('genericModal').classList.add('hidden');
  });

  const sInp = document.getElementById('globalSearchInput');
  const sClr = document.getElementById('globalSearchClear');
  sInp?.addEventListener('input', () => sClr.classList.toggle('hidden', !sInp.value.trim()));
  sInp?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runGlobalSearch(sInp.value);
  });
  sClr?.addEventListener('click', () => {
    sInp.value = '';
    sClr.classList.add('hidden');
    if (currentTab === 'home') switchTab('home');
  });

  document.querySelector('#globalSearchWrap .kbd-hint')?.addEventListener('click', triggerPalette);

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      triggerPalette();
    } else if (e.key === 'Escape') {
      if (!document.getElementById('cmdPaletteModal')?.classList.contains('hidden')) {
        document.getElementById('cmdPaletteModal').classList.add('hidden');
      } else if (!document.getElementById('detailPage')?.classList.contains('hidden')) {
        closeDetailPage();
      }
    }
  });

  window.cinemaxNative?.onNavigate?.((tab) => switchTab(tab));

  if (window.cinemaxNative?.onDownloadUpdate) {
    const dlBanner = document.getElementById('downloadBanner');
    window.cinemaxNative.onDownloadUpdate((payload) => {
      updateDownloadsBadge(payload?.items || []);
      const p = payload?.progressItem;
      if (!p || !dlBanner) return;
      dlBanner.classList.remove('hidden');
      if (p.state === 'completed' || p.status === 'completed') {
        dlBanner.textContent = `✅ Downloaded ${p.filename}`;
        setTimeout(() => dlBanner.classList.add('hidden'), 4500);
      } else if (p.status === 'error' || p.status === 'cancelled') {
        dlBanner.textContent = `⚠ Download ${p.status}: ${p.filename}`;
        setTimeout(() => dlBanner.classList.add('hidden'), 3500);
      } else if (p.status === 'muxing') {
        dlBanner.textContent = `⚙️ Muxing HLS segments -> ${p.filename}...`;
      } else {
        dlBanner.textContent = `⬇ ${p.title} • ${p.pct || 0}%`;
      }
    });
  }
}

async function boot() {
  state.onAuthChange = refreshHeaderUser;
  state.onOpenDetail = openMediaDetail;
  await initDeviceInfo();
  refreshHeaderUser();
  bindShellEvents();
  setupPlayerControls();

  if (window.cinemaxNative?.listDownloads) {
    const list = await window.cinemaxNative.listDownloads().catch(() => []);
    updateDownloadsBadge(list);
  }

  const srvEl = document.getElementById('serverStatusBadge');
  try {
    const h = await userApi('health', 'GET');
    srvEl.textContent = `🟢 Online • App v${state.deviceInfo.version || '2.0.0'}`;
    if (h?.version) srvEl.title = `Server API v${h.version}`;
  } catch {
    srvEl.textContent = `🔴 Offline Mode`;
  }

  if (state.token) {
    try {
      const me = await userApi('user/me', 'GET');
      if (me.user) saveAuth(state.token, me.user);
      await syncLibraryFromServer();
    } catch (err) {
      if (err.status === 401) saveAuth('', null);
    }
  }

  try {
    const n = await userApi('notices', 'GET');
    if ((n.notices || []).length) {
      document.getElementById('noticeBadge')?.classList.remove('hidden');
    }
  } catch { /* Ignore */ }

  // Preload Live TV index silently for instant Ctrl+K channel lookup + check update silently
  userApi('live/channels', 'GET').then((r) => {
    if (Array.isArray(r?.channels)) state.cachedLiveChannels = r.channels;
  }).catch(() => {});
  handleUpdateCheck(true);

  switchTab('home');
}

boot();
