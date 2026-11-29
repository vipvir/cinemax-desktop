import { countryToFlag, esc, LivePrefs, state, toast, userApi } from './api.js';
import { closeDetailPage } from './home.js';
import { openLiveChannelWatch, openLiveMultiView } from './player.js';
import { setLivingWallpaper } from './tvNav.js';

let cachedHub = null;
let selectedCountry = 'All';
let selectedCategory = 'All';
let searchQuery = '';
let heroChannel = null;
let isScanning = false;
let scanToken = 0;

export function stopLiveScan() {
  scanToken += 1;
  isScanning = false;
}

function getHealthMap() {
  const saved = LivePrefs.loadHealth();
  return saved?.map && typeof saved.map === 'object' ? saved.map : {};
}

function isScanStale() {
  const saved = LivePrefs.loadHealth();
  const last = Number(saved?.lastScanMs || 0);
  return !last || (Date.now() - last) > 6 * 3600 * 1000;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatSlotRange(startDate, mins = 30) {
  const end = new Date(startDate.getTime() + mins * 60000);
  return `${pad2(startDate.getHours())}:${pad2(startDate.getMinutes())} – ${pad2(end.getHours())}:${pad2(end.getMinutes())}`;
}

function buildEpgSlots(ch) {
  const d = new Date();
  const m = d.getMinutes() < 30 ? 0 : 30;
  const slot0 = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), m, 0);
  const slot1 = new Date(slot0.getTime() + 30 * 60000);
  const slot2 = new Date(slot0.getTime() + 60 * 60000);
  const pct = Math.max(8, Math.min(94, Math.round(((d.getMinutes() % 30) / 30) * 100)));
  const cat = ch.category || 'Broadcast';
  return {
    pct,
    nowTitle: ch.nowPlayingTitle || `Live ${cat} Stream`,
    nowTime: formatSlotRange(slot0),
    nextTitle: ch.nextPlayingTitle || `${cat} Showcase`,
    nextTime: formatSlotRange(slot1),
    laterTitle: `${ch.title} Prime Feed`,
    laterTime: formatSlotRange(slot2),
  };
}

export function getLivePool() {
  if (!cachedHub) return [];
  const all = cachedHub.channels || [];
  const map = getHealthMap();
  const workingOnly = LivePrefs.getFlags().workingOnly && Object.keys(map).length > 0;
  return workingOnly ? all.filter((c) => map[c.id] !== false) : all;
}

function visiblePool() {
  if (!cachedHub) return [];
  const all = cachedHub.channels || [];
  const map = getHealthMap();
  const workingOnly = LivePrefs.getFlags().workingOnly && Object.keys(map).length > 0;
  const topIds = new Set((cachedHub.topChannels || []).map((c) => c.id));

  let list = all.filter((c) => {
    if (workingOnly && map[c.id] === false) return false;
    if (selectedCountry !== 'All' && (c.country || 'Intl') !== selectedCountry) return false;
    if (selectedCategory === 'Top Channels' && !topIds.has(c.id)) return false;
    if (selectedCategory !== 'All' && selectedCategory !== 'Top Channels' && (c.category || 'Entertainment') !== selectedCategory) return false;
    return true;
  });

  if (searchQuery.trim()) {
    const tokens = searchQuery.toLowerCase().trim().split(/\s+/);
    list = list.filter((c) => tokens.every((tk) => `${c.title} ${c.category} ${c.country} ${c.nowPlayingTitle || ''}`.toLowerCase().includes(tk)));
  }

  return list.sort((a, b) => {
    const at = topIds.has(a.id) ? 1 : 0;
    const bt = topIds.has(b.id) ? 1 : 0;
    if (at !== bt) return bt - at;
    return String(a.title || '').localeCompare(String(b.title || ''));
  });
}

function updatePreviewBanner(host, ch) {
  const banner = host.querySelector('#epgPreviewBanner');
  if (!banner || !ch) return;
  heroChannel = ch;
  const art = ch.bannerUrl || ch.logoUrl || '';
  if (art) setLivingWallpaper(art);
  const epg = buildEpgSlots(ch);
  const health = getHealthMap()[ch.id];
  const statusPill = ch.locked
    ? '<span class="card-badge vip">👑 VIP CHANNEL</span>'
    : health === false
      ? '<span class="card-badge" style="color:#FCA5A5;border-color:#EF4444">⚠ OFFLINE</span>'
      : '<span class="card-badge" style="color:#4ADE80;border-color:#22C55E">● LIVE HD</span>';

  banner.innerHTML = `
    <div style="display:flex;align-items:center;gap:18px;flex:1;min-width:260px">
      ${ch.logoUrl ? `<img src="${esc(ch.logoUrl)}" style="width:92px;height:62px;object-fit:contain;border-radius:14px;background:rgba(255,255,255,0.08);padding:6px;flex-shrink:0" onerror="this.style.display='none'" />` : ''}
      <div style="min-width:0">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
          <span class="hero-tag" style="margin:0"><span class="live-dot"></span> ${countryToFlag(ch.country)} ${esc(ch.country || 'Global')} • ${esc(ch.category || 'Live TV')}</span>
          ${statusPill}
        </div>
        <h2 style="margin:0 0 4px;font-size:26px">${esc(ch.title)}</h2>
        <div style="font-size:13.5px;color:#E2E8F0"><b>Now:</b> ${esc(epg.nowTitle)} <span style="color:var(--muted)">(${esc(epg.nowTime)})</span> • <b>Next:</b> ${esc(epg.nextTitle)}</div>
      </div>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <button class="pill-btn crimson tv-focusable" id="epgWatchNowBtn">▶ Watch Live</button>
    </div>
  `;
  const watchBtn = banner.querySelector('#epgWatchNowBtn');
  if (watchBtn) watchBtn.onclick = () => openLive(ch);
}

function epgRowHtml(ch, idx, healthMap) {
  const epg = buildEpgSlots(ch);
  const art = ch.bannerUrl || ch.logoUrl || '';
  const chNum = 101 + idx;
  const h = healthMap[ch.id];
  const hTag = ch.locked
    ? '<span style="color:var(--gold);font-weight:800">👑 VIP</span>'
    : h === true
      ? '<span style="color:#4ADE80;font-weight:700">● OK</span>'
      : h === false
        ? '<span style="color:#FCA5A5;font-weight:700">● Down</span>'
        : '<span style="color:var(--muted)">● Live</span>';

  return `
    <div class="epg-guide-row tv-focusable" tabindex="0" data-lcid="${esc(ch.id)}" data-bg="${esc(art)}">
      <div class="epg-ch-cell">
        <span style="width:32px;font-size:12px;font-weight:800;color:var(--muted);flex-shrink:0">${chNum}</span>
        ${ch.logoUrl ? `<img class="epg-ch-logo" loading="lazy" src="${esc(ch.logoUrl)}" onerror="this.style.opacity=0.2" />` : '<div class="epg-ch-logo" style="display:flex;align-items:center;justify-content:center">📺</div>'}
        <div style="min-width:0;flex:1">
          <div style="font-weight:700;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ch.title)}</div>
          <div style="font-size:11.5px;color:var(--muted);display:flex;gap:6px;align-items:center;margin-top:2px">
            <span>${countryToFlag(ch.country)} ${esc(ch.category || 'TV')}</span>
            <span>•</span>
            ${hTag}
          </div>
        </div>
      </div>
      <div class="epg-slot live-now">
        <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(epg.nowTitle)}</div>
        <div style="font-size:11px;color:#FCA5A5;margin-top:2px">${esc(epg.nowTime)}</div>
        <div class="epg-progress"><div style="width:${epg.pct}%"></div></div>
      </div>
      <div class="epg-slot">
        <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(epg.nextTitle)}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(epg.nextTime)}</div>
      </div>
      <div class="epg-slot">
        <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(epg.laterTitle)}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(epg.laterTime)}</div>
      </div>
    </div>
  `;
}

function paintEpgRows(host) {
  const rowsHost = host.querySelector('#epgRowsHost');
  const countEl = host.querySelector('#epgCountBadge');
  if (!rowsHost) return;

  const list = visiblePool();
  const hMap = getHealthMap();
  if (countEl) countEl.textContent = `${list.length} channels`;

  if (!heroChannel || !list.some((x) => x.id === heroChannel.id)) {
    heroChannel = list[0] || (cachedHub?.channels || [])[0] || null;
  }
  if (heroChannel) updatePreviewBanner(host, heroChannel);

  rowsHost.innerHTML = list.length
    ? list.slice(0, 160).map((ch, idx) => epgRowHtml(ch, idx, hMap)).join('')
    : `<div class="panel-box" style="color:var(--muted)">No live channels match "${esc(searchQuery || selectedCategory)}". Try toggling Working Only or selecting All.</div>`;

  const byId = new Map(list.map((c) => [String(c.id), c]));
  rowsHost.querySelectorAll('.epg-guide-row[data-lcid]').forEach((row) => {
    const ch = byId.get(row.dataset.lcid);
    if (!ch) return;
    const preview = () => updatePreviewBanner(host, ch);
    row.addEventListener('mouseenter', preview);
    row.addEventListener('focus', preview);
    row.onclick = () => openLive(ch);
  });
}

function updateScanStatusBar(host) {
  const stEl = host.querySelector('#liveScanStatus');
  const btn = host.querySelector('#liveScanActionBtn');
  if (!stEl || !btn) return;
  const total = (cachedHub?.channels || []).length;
  const hMap = getHealthMap();
  const checked = Object.keys(hMap).length;
  const okCount = Object.values(hMap).filter(Boolean).length;

  if (isScanning) {
    stEl.innerHTML = `<span class="spin">↻</span> Scanning live streams: ${checked}/${total} tested (${okCount} working)...`;
    btn.textContent = '⏹ Stop Scan';
  } else if (checked > 0) {
    stEl.textContent = `Verified ${okCount} working of ${checked} checked streams (${total} total channels)`;
    btn.textContent = '🔍 Rescan All';
  } else {
    stEl.textContent = `${total} live channels ready • Run stream probe to filter dead feeds`;
    btn.textContent = '🔍 Scan Streams';
  }
}

async function runClientScan(host) {
  if (!window.cinemaxNative?.probeChannelsBatch || isScanning || !cachedHub?.channels?.length) return;
  isScanning = true;
  const myToken = ++scanToken;
  updateScanStatusBar(host);

  const topIds = new Set((cachedHub.topChannels || []).map((c) => c.id));
  const prioritized = [...cachedHub.channels].sort((a, b) => (topIds.has(b.id) ? 1 : 0) - (topIds.has(a.id) ? 1 : 0));

  for (let i = 0; i < prioritized.length; i += 24) {
    if (!isScanning || myToken !== scanToken) break;
    const chunk = prioritized.slice(i, i + 24);
    try {
      const resMap = await window.cinemaxNative.probeChannelsBatch(
        chunk.map((c) => ({ id: c.id, url: c.streamUrl, headers: c.headers || {} }))
      );
      if (myToken !== scanToken) break;
      LivePrefs.saveHealthBatch(resMap || {}, false);
      updateScanStatusBar(host);
      paintEpgRows(host);
    } catch { /* Continue next batch */ }
  }

  if (myToken === scanToken) {
    LivePrefs.saveHealthBatch({}, true);
    isScanning = false;
    updateScanStatusBar(host);
    paintEpgRows(host);
  }
}

function paintLiveUi(host) {
  const all = cachedHub?.channels || [];
  const countries = ['All', ...new Set(all.map((c) => c.country || 'Intl'))];
  const cats = ['All', ...((cachedHub?.topChannels || []).length ? ['Top Channels'] : []), ...new Set(all.map((c) => c.category || 'Entertainment'))];
  const flags = LivePrefs.getFlags();

  host.innerHTML = `
    <div id="epgPreviewBanner" class="epg-preview-banner"></div>

    <div class="live-toolbar">
      <div class="live-search-row">
        <div class="live-search-input-wrap">
          <span>🔍</span>
          <input id="liveSearchInput" type="text" placeholder="Search channel, sports, news, country..." value="${esc(searchQuery)}" />
        </div>
        <button class="pill-btn tv-focusable" id="liveRefreshBtn">↻ Refresh Guide</button>
        <button class="pill-btn tv-focusable" id="liveMultiViewBtn">⊞ 2×2 Quad TV</button>
        <button class="pill-btn tv-focusable ${flags.autoScan ? 'crimson' : ''}" id="liveAutoBtn">⚡ Auto-Scan: ${flags.autoScan ? 'ON' : 'OFF'}</button>
        <button class="pill-btn tv-focusable ${flags.workingOnly ? 'crimson' : ''}" id="liveWorkingBtn">✓ Working Only</button>
      </div>

      <div class="chips-row" id="liveCountryChips">
        ${countries.slice(0, 18).map((c) => `<button class="chip-btn tv-focusable ${selectedCountry === c ? 'active' : ''}" data-lc="${esc(c)}">${c === 'All' ? '🌍 All Regions' : `${countryToFlag(c)} ${esc(c)}`}</button>`).join('')}
      </div>

      <div class="chips-row" id="liveCategoryChips">
        ${cats.slice(0, 18).map((c) => `<button class="chip-btn tv-focusable ${selectedCategory === c ? 'active' : ''}" data-lcat="${esc(c)}">${esc(c)}</button>`).join('')}
      </div>

      <div class="live-scan-row">
        <div class="scan-status-text" id="liveScanStatus"></div>
        <div style="display:flex;gap:8px;align-items:center">
          <span style="font-size:12px;color:var(--muted)" id="epgCountBadge"></span>
          <button class="pill-btn tv-focusable" id="liveScanActionBtn">🔍 Scan Streams</button>
        </div>
      </div>
    </div>

    <div class="epg-matrix-head">
      <div>Channel</div>
      <div>🔴 Live Now</div>
      <div>⏭ Up Next</div>
      <div>🕒 Later</div>
    </div>
    <div id="epgRowsHost"></div>
  `;

  host.querySelector('#liveSearchInput').oninput = (e) => {
    searchQuery = e.target.value;
    paintEpgRows(host);
  };
  host.querySelector('#liveRefreshBtn').onclick = () => {
    LivePrefs.clearHealth();
    stopLiveScan();
    renderLiveTvTab(host, true);
  };
  host.querySelector('#liveMultiViewBtn').onclick = () => openLiveMultiView(visiblePool().length ? visiblePool() : getLivePool());
  host.querySelector('#liveAutoBtn').onclick = () => {
    const f = LivePrefs.getFlags();
    LivePrefs.setFlag('autoScan', !f.autoScan);
    paintLiveUi(host);
    if (!f.autoScan) runClientScan(host);
  };
  host.querySelector('#liveWorkingBtn').onclick = () => {
    const f = LivePrefs.getFlags();
    LivePrefs.setFlag('workingOnly', !f.workingOnly);
    paintLiveUi(host);
  };
  host.querySelector('#liveScanActionBtn').onclick = () => {
    if (isScanning) {
      stopLiveScan();
      updateScanStatusBar(host);
    } else {
      runClientScan(host);
    }
  };
  host.querySelectorAll('[data-lc]').forEach((b) => {
    b.onclick = () => { selectedCountry = b.dataset.lc; paintLiveUi(host); };
  });
  host.querySelectorAll('[data-lcat]').forEach((b) => {
    b.onclick = () => { selectedCategory = b.dataset.lcat; paintLiveUi(host); };
  });

  updateScanStatusBar(host);
  paintEpgRows(host);

  const hasUnchecked = all.some((c) => getHealthMap()[c.id] === undefined);
  if (flags.autoScan && (isScanStale() || hasUnchecked) && !isScanning) {
    runClientScan(host);
  }
}

export function openLive(ch) {
  if (!ch) return;
  if (ch.locked || !ch.streamUrl) {
    toast('This Live TV channel requires VIP Membership.');
    return;
  }
  openLiveChannelWatch(ch, (nextCh) => openLive(nextCh), visiblePool().length ? visiblePool() : getLivePool());
}

export async function renderLiveTvTab(host, forceReload = false) {
  closeDetailPage();
  host.innerHTML = `<div class="panel-box" style="padding:36px;text-align:center;color:var(--muted)">⏳ Loading Live TV Cable Guide &amp; Channels...</div>`;
  try {
    if (!cachedHub || forceReload) {
      cachedHub = await userApi('live/channels', 'GET');
      state.cachedLiveChannels = cachedHub?.channels || [];
    }
    paintLiveUi(host);
  } catch (err) {
    host.innerHTML = `<div class="panel-box"><h3>Live TV Guide Unavailable</h3><p style="color:var(--muted)">${esc(err.message)}</p></div>`;
  }
}
