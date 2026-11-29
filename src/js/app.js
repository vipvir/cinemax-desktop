import {
  esc, initDeviceInfo, saveAuth, state, syncLibraryFromServer,
  tmdbGet, toast, userApi,
} from './api.js';
import { setupPlayerControls } from './player.js';
import {
  bindCardClicks, mediaCardHtml, renderExploreTab,
  renderHomeTab, renderWatchlistTab,
} from './home.js';
import { renderLiveTvTab, stopLiveScan } from './livetv.js';
import { renderHotSeriesTab, renderReelsTab } from './seriesReels.js';
import {
  openAuthModal, openNoticesModal, openRequestModal,
  renderAdminTab, renderProfileTab,
} from './accountAdmin.js';

let currentTab = 'home';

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
  if (tab !== 'livetv') stopLiveScan();

  document.querySelectorAll('#sidebarNav .nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  const host = document.getElementById('tabContent');

  switch (tab) {
    case 'home': return renderHomeTab(host);
    case 'livetv': return renderLiveTvTab(host);
    case 'reels': return renderReelsTab(host);
    case 'hot': return renderHotSeriesTab(host);
    case 'explore': return renderExploreTab(host);
    case 'watchlist': return renderWatchlistTab(host);
    case 'profile': return renderProfileTab(host);
    case 'admin': return renderAdminTab(host);
    default: return renderHomeTab(host);
  }
}

async function runGlobalSearch(q) {
  const clean = q.trim();
  if (!clean) return;
  const host = document.getElementById('tabContent');
  stopLiveScan();
  document.querySelectorAll('#sidebarNav .nav-btn').forEach((b) => b.classList.remove('active'));
  host.innerHTML = `<div class="panel-box">⏳ Searching "${esc(clean)}" across CinemaX...</div>`;
  try {
    const r = await tmdbGet('search/multi', { query: clean, page: 1, include_adult: false });
    const items = (r.results || []).filter((x) => x.media_type === 'movie' || x.media_type === 'tv');
    const map = new Map(items.map((i) => [String(i.id), i]));
    host.innerHTML = `
      <div class="section-header">
        <h2>🔍 Search Results for "${esc(clean)}" (${items.length})</h2>
        <button class="pill-btn sm" id="searchBackHome">← Back to Home</button>
      </div>
      ${items.length ? `<div class="media-grid">${items.map(mediaCardHtml).join('')}</div>` : `<div class="panel-box" style="color:var(--muted)">No Movies or TV Series found for "${esc(clean)}".</div>`}
    `;
    bindCardClicks(host, map);
    host.querySelector('#searchBackHome').onclick = () => switchTab('home');
  } catch (err) {
    host.innerHTML = `<div class="panel-box">Search failed: ${esc(err.message)}</div>`;
  }
}

function bindShellEvents() {
  document.getElementById('winMin')?.addEventListener('click', () => window.cinemaxNative?.minimize());
  document.getElementById('winMax')?.addEventListener('click', () => window.cinemaxNative?.toggleMaximize());
  document.getElementById('winClose')?.addEventListener('click', () => window.cinemaxNative?.close());

  document.getElementById('btnBrandHome')?.addEventListener('click', () => switchTab('home'));
  document.querySelectorAll('#sidebarNav .nav-btn').forEach((btn) => {
    btn.onclick = () => switchTab(btn.dataset.tab);
  });

  document.getElementById('btnNoticeBell')?.addEventListener('click', openNoticesModal);
  document.getElementById('btnRequestContent')?.addEventListener('click', openRequestModal);
  document.getElementById('btnHeaderCoins')?.addEventListener('click', () => switchTab('profile'));
  document.getElementById('btnHeaderUser')?.addEventListener('click', () => {
    if (state.token) switchTab('profile');
    else openAuthModal(() => switchTab(currentTab));
  });

  document.getElementById('detailClose')?.addEventListener('click', () => {
    document.getElementById('detailModal').classList.add('hidden');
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

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      sInp?.focus();
    }
  });

  if (window.cinemaxNative?.onDownloadProgress) {
    const dlBanner = document.getElementById('downloadBanner');
    window.cinemaxNative.onDownloadProgress((p) => {
      dlBanner.classList.remove('hidden');
      if (p.state === 'completed') {
        dlBanner.textContent = `✅ Downloaded ${p.filename}`;
        setTimeout(() => dlBanner.classList.add('hidden'), 5000);
      } else if (p.state === 'interrupted' || p.state === 'cancelled') {
        dlBanner.textContent = `⚠ Download ${p.state}: ${p.filename}`;
        setTimeout(() => dlBanner.classList.add('hidden'), 4000);
      } else {
        const pct = p.total ? Math.round((p.received / p.total) * 100) : 0;
        dlBanner.textContent = `⬇ ${p.filename} • ${pct}%`;
      }
    });
  }
}

async function boot() {
  state.onAuthChange = refreshHeaderUser;
  await initDeviceInfo();
  refreshHeaderUser();
  bindShellEvents();
  setupPlayerControls();

  const srvEl = document.getElementById('serverStatusBadge');
  try {
    const h = await userApi('health', 'GET');
    srvEl.textContent = `🟢 Online • v${h.version || '1.5.0'}`;
  } catch {
    srvEl.textContent = `🔴 Offline Check`;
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

  switchTab('home');
}

boot();
