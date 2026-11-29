import { countryToFlag, esc, LivePrefs, state, toast, userApi } from './api.js';
import { openLiveChannelWatch, openLiveMultiView } from './player.js';
import { closeDetailPage, showGridPopup } from './home.js';

let cachedHub = null;
let selectedCountry = 'All';
let liveSearchQuery = '';
let isScanning = false;
let stopRequested = false;
let heroTimer = null;

function categoryEmoji(cat) {
  switch (String(cat || '').toLowerCase()) {
    case 'sports': return '⚽';
    case 'news': return '📰';
    case 'movies': return '🎬';
    case 'kids': return '🧸';
    case 'music': return '🎵';
    case 'documentary': return '🌍';
    case 'religious': return '🕌';
    default: return '📺';
  }
}

export function stopLiveScan() {
  stopRequested = true;
  isScanning = false;
  clearInterval(heroTimer);
}

function getHealthState() {
  const saved = LivePrefs.loadHealth();
  return { map: saved.map || {}, lastScanMs: saved.lastScanMs || 0 };
}

function visiblePool() {
  if (!cachedHub) return [];
  const all = cachedHub.channels || [];
  const flags = LivePrefs.getFlags();
  const { map } = getHealthState();
  if (!flags.workingOnly || !Object.keys(map).length) return all;
  const okCount = Object.values(map).filter(Boolean).length;
  const filtered = all.filter((c) => map[c.id] !== false);
  return (!filtered.length && all.length && okCount === 0) ? all : filtered;
}

function liveCardHtml(ch) {
  const art = ch.bannerUrl || ch.logoUrl || '';
  return `
    <div class="media-card live" data-lcid="${ch.id}">
      <img class="media-poster" loading="lazy" src="${esc(art)}" onerror="this.style.opacity=0.18" />
      <span class="card-badge ${ch.isVip ? 'vip' : ''}">${ch.locked ? '👑 VIP' : ch.isVip ? 'VIP' : '🔴 LIVE'}</span>
      <span class="card-rating">${countryToFlag(ch.country)}</span>
      <div class="card-body">
        <div class="card-title">${esc(ch.title)}</div>
        <div class="card-sub">${esc(ch.category)} • ${esc(ch.nowPlayingTitle || '24/7 LIVE')}</div>
      </div>
    </div>
  `;
}

export function getLivePool() {
  return visiblePool();
}

export async function renderLiveTvTab(host, forceReload = false) {
  closeDetailPage();
  if (!host.querySelector('#liveSectionsHost')) {
    host.innerHTML = `
      <div id="liveHero" class="hero-banner" style="min-height:260px"></div>

      <div class="live-toolbar">
        <div class="live-search-row">
          <div class="live-search-input-wrap">
            <span style="color:var(--gold)">🔍</span>
            <input id="liveSearchInput" type="text" placeholder="Search Live TV channels, sports, news, country..." value="${esc(liveSearchQuery)}" />
            <span id="liveMatchPill" class="kbd-hint hidden"></span>
            <button id="liveSearchClear" class="icon-mini ${liveSearchQuery ? '' : 'hidden'}">✕</button>
          </div>
          <button id="liveMultiViewBtn" class="pill-btn blue" title="Watch 4 Live TV Channels Simultaneously">⊞ 2×2 Multi-View</button>
          <button id="liveRefreshBtn" class="pill-btn green" title="Refresh & Scan Channels">
            <span id="liveRefreshIcon">↻</span> Refresh
          </button>
        </div>

        <div class="live-scan-row">
          <span id="liveScanStatus" class="scan-status-text">⏳ Loading channels...</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button id="liveAutoBtn" class="pill-btn sm green">⚡ Auto</button>
            <button id="liveWorkingBtn" class="pill-btn sm blue hidden">🟢 Working</button>
            <button id="liveScanActionBtn" class="pill-btn sm gold">↻ Scan</button>
          </div>
        </div>
      </div>

      <div class="chips-row" id="liveCountryChips"></div>
      <div id="liveSectionsHost"><div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div></div>
    `;
    bindToolbarControls(host);
  }

  if (!cachedHub || forceReload) {
    try {
      cachedHub = await userApi('live/channels', 'GET');
      state.cachedLiveChannels = cachedHub?.channels || [];
    } catch (err) {
      host.querySelector('#liveSectionsHost').innerHTML = `<div class="panel-box">⚠ Failed loading Live TV: ${esc(err.message)}</div>`;
      return;
    }
  }

  paintLiveUi(host, true);
  maybeStartAutoScan(host);
}

function bindToolbarControls(host) {
  const sInp = host.querySelector('#liveSearchInput');
  const sClr = host.querySelector('#liveSearchClear');
  let deb = null;
  sInp.addEventListener('input', () => {
    const val = sInp.value.trim();
    sClr.classList.toggle('hidden', !val);
    clearTimeout(deb);
    deb = setTimeout(() => {
      liveSearchQuery = val;
      paintLiveUi(host, false);
    }, 130);
  });
  sClr.onclick = () => {
    sInp.value = '';
    liveSearchQuery = '';
    sClr.classList.add('hidden');
    paintLiveUi(host, false);
  };

  const triggerManualScan = async () => {
    stopRequested = true;
    isScanning = false;
    LivePrefs.clearHealth();
    await renderLiveTvTab(host, true);
    runClientScan(host, true);
  };

  host.querySelector('#liveMultiViewBtn').onclick = () => openLiveMultiView(visiblePool());
  host.querySelector('#liveRefreshBtn').onclick = triggerManualScan;
  host.querySelector('#liveScanActionBtn').onclick = () => {
    if (isScanning) {
      stopRequested = true;
      isScanning = false;
      updateScanBarState(host);
    } else {
      triggerManualScan();
    }
  };

  host.querySelector('#liveAutoBtn').onclick = () => {
    const flags = LivePrefs.getFlags();
    const next = !flags.autoScan;
    LivePrefs.setFlag('autoScan', next);
    updateScanBarState(host);
    toast(next ? '⚡ Auto scan enabled' : '✋ Manual mode — click ↻ Refresh when needed');
    if (next) maybeStartAutoScan(host);
  };

  host.querySelector('#liveWorkingBtn').onclick = () => {
    const flags = LivePrefs.getFlags();
    LivePrefs.setFlag('workingOnly', !flags.workingOnly);
    paintLiveUi(host, true);
  };
}

function updateScanBarState(host, progressMsg = '') {
  const flags = LivePrefs.getFlags();
  const { map } = getHealthState();
  const entries = Object.values(map);
  const okCount = entries.filter(Boolean).length;
  const deadCount = entries.filter((v) => !v).length;

  const autoBtn = host.querySelector('#liveAutoBtn');
  autoBtn.textContent = flags.autoScan ? '⚡ Auto' : '✋ Manual';
  autoBtn.className = `pill-btn sm ${flags.autoScan ? 'green' : ''}`;

  const scanBtn = host.querySelector('#liveScanActionBtn');
  scanBtn.textContent = isScanning ? '■ Stop' : '↻ Scan';
  scanBtn.className = `pill-btn sm ${isScanning ? 'danger' : 'gold'}`;

  const refIcon = host.querySelector('#liveRefreshIcon');
  if (refIcon) refIcon.classList.toggle('spin', isScanning);

  const workBtn = host.querySelector('#liveWorkingBtn');
  if (deadCount > 0) {
    workBtn.classList.remove('hidden');
    workBtn.textContent = flags.workingOnly ? '🟢 Working' : '🌐 All';
    workBtn.className = `pill-btn sm ${flags.workingOnly ? 'blue' : ''}`;
  } else {
    workBtn.classList.add('hidden');
  }

  const stEl = host.querySelector('#liveScanStatus');
  if (progressMsg) {
    stEl.textContent = progressMsg;
  } else if (!entries.length) {
    stEl.textContent = `Total ${(cachedHub?.channels || []).length} channels • Click ↻ Refresh to verify working feeds`;
  } else {
    stEl.textContent = `🟢 ${okCount} working • ${deadCount} offline hidden`;
  }
}

function maybeStartAutoScan(host) {
  const flags = LivePrefs.getFlags();
  if (!flags.autoScan || isScanning || !cachedHub?.channels?.length) return;
  const { map, lastScanMs } = getHealthState();
  const stale = !lastScanMs || (Date.now() - lastScanMs) >= (2 * 60 * 60 * 1000);
  const hasUnchecked = cachedHub.channels.some((c) => map[c.id] === undefined);
  if (stale || hasUnchecked) {
    runClientScan(host, stale);
  }
}

async function runClientScan(host, forceAll) {
  if (!window.cinemaxNative?.probeChannelsBatch || isScanning || !cachedHub?.channels?.length) return;
  const { map } = getHealthState();
  const topIds = new Set((cachedHub.topChannels || []).map((c) => c.id));

  const prioritized = [...cachedHub.channels].sort((a, b) => {
    const ta = topIds.has(a.id) || a.isTop || a.isFeatured ? 1 : 0;
    const tb = topIds.has(b.id) || b.isTop || b.isFeatured ? 1 : 0;
    if (ta !== tb) return tb - ta;
    const ca = selectedCountry !== 'All' && a.country === selectedCountry ? 1 : 0;
    const cb = selectedCountry !== 'All' && b.country === selectedCountry ? 1 : 0;
    if (ca !== cb) return cb - ca;
    return (b.popularScore || 0) - (a.popularScore || 0);
  });

  const pool = forceAll ? prioritized : prioritized.filter((c) => map[c.id] === undefined);
  if (!pool.length) { updateScanBarState(host); return; }

  isScanning = true;
  stopRequested = false;
  let checked = 0;
  let consecutiveZero = 0;
  let aborted = false;

  updateScanBarState(host, `⏳ Scanning 0 / ${pool.length}...`);

  for (let i = 0; i < pool.length; i += 20) {
    if (stopRequested || !document.body.contains(host)) break;
    const chunk = pool.slice(i, i + 20);
    const resMap = await window.cinemaxNative.probeChannelsBatch(
      chunk.map((c) => ({ id: c.id, url: c.streamUrl, headers: c.headers || {} }))
    );
    const batchOk = Object.values(resMap).filter(Boolean).length;
    const curTotalOk = Object.values(getHealthState().map).filter(Boolean).length;

    if (batchOk === 0 && chunk.length >= 15 && curTotalOk === 0) {
      consecutiveZero++;
      if (consecutiveZero >= 2) { aborted = true; break; }
    } else {
      consecutiveZero = 0;
    }

    LivePrefs.saveHealthBatch(resMap, false);
    checked += chunk.length;
    const okSoFar = Object.values(getHealthState().map).filter(Boolean).length;
    updateScanBarState(host, `⏳ Scanning ${checked}/${pool.length} • 🟢 ${okSoFar} working`);

    if (i === 0 || (i / 20) % 3 === 0) {
      paintLiveUi(host, false);
    }
  }

  isScanning = false;
  if (aborted) {
    toast('⚠ Network unreachable — kept previous channel list');
  } else if (!stopRequested) {
    LivePrefs.saveHealthBatch({}, true);
  }
  if (document.body.contains(host)) {
    paintLiveUi(host, true);
  }
}

function paintLiveUi(host, updateHero) {
  updateScanBarState(host);
  const pool = visiblePool();
  if (selectedCountry !== 'All' && pool.length && !pool.some((c) => c.country === selectedCountry)) {
    selectedCountry = 'All';
  }

  // Country pills with truthful counts
  const counts = {};
  for (const c of pool) {
    const k = c.country || 'Global';
    counts[k] = (counts[k] || 0) + 1;
  }
  const chipsHost = host.querySelector('#liveCountryChips');
  const countryEntries = [
    { name: 'All', count: pool.length },
    ...Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
  ];
  chipsHost.innerHTML = countryEntries.map((c) => `
    <button class="pill-btn ${selectedCountry === c.name ? 'crimson' : ''}" data-cty="${esc(c.name)}">
      ${c.name === 'All' ? '🌍 All' : `${countryToFlag(c.name)} ${esc(c.name)}`} (${c.count})
    </button>
  `).join('');
  chipsHost.querySelectorAll('button').forEach((b) => {
    b.onclick = () => { selectedCountry = b.dataset.cty; paintLiveUi(host, true); };
  });

  const countryFiltered = selectedCountry === 'All' ? pool : pool.filter((c) => c.country === selectedCountry);

  // Featured Hero Spotlight
  if (updateHero) {
    const { map } = getHealthState();
    const workingOnly = LivePrefs.getFlags().workingOnly && Object.keys(map).length > 0;
    const featPool = selectedCountry === 'All'
      ? (cachedHub.featured || []).filter((c) => !workingOnly || map[c.id] !== false)
      : countryFiltered.filter((c) => c.isFeatured || c.isTop);
    const heroList = (featPool.length ? featPool : countryFiltered).slice(0, 8);
    paintLiveHero(host.querySelector('#liveHero'), heroList);
  }

  const secHost = host.querySelector('#liveSectionsHost');
  const tokens = liveSearchQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const matchPill = host.querySelector('#liveMatchPill');

  if (tokens.length) {
    const matched = countryFiltered
      .filter((c) => tokens.every((tk) => `${c.title} ${c.category} ${c.country} ${c.nowPlayingTitle}`.toLowerCase().includes(tk)))
      .sort((a, b) => (b.popularScore || 0) - (a.popularScore || 0));

    matchPill.textContent = String(matched.length);
    matchPill.classList.remove('hidden');

    if (!matched.length) {
      secHost.innerHTML = `<div class="panel-box" style="color:var(--muted)">No matching Live TV channels found.</div>`;
      return;
    }
    secHost.innerHTML = `
      <div class="section-header"><h2>🔍 Search Results (${matched.length})</h2></div>
      <div class="media-grid">${matched.slice(0, 60).map(liveCardHtml).join('')}</div>
    `;
    bindLiveClicks(secHost, matched);
    return;
  }

  matchPill.classList.add('hidden');
  if (!countryFiltered.length) {
    secHost.innerHTML = `<div class="panel-box" style="color:var(--muted)">No Live TV channels available for this filter.</div>`;
    return;
  }

  // Top Channels Section + Type Carousels
  const { map } = getHealthState();
  const workingOnly = LivePrefs.getFlags().workingOnly && Object.keys(map).length > 0;
  let topList = [];
  if (selectedCountry === 'All' && (cachedHub.topChannels || []).length) {
    topList = cachedHub.topChannels.filter((c) => !workingOnly || map[c.id] !== false);
  }
  if (topList.length < 6) {
    const seen = new Set();
    topList = [...countryFiltered]
      .sort((a, b) => (b.popularScore || 0) - (a.popularScore || 0))
      .filter((c) => {
        const k = c.title.trim().toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 24);
  }

  const order = ['Sports', 'News', 'Movies', 'Entertainment', 'Kids', 'Music', 'Documentary', 'Religious'];
  const grouped = {};
  for (const ch of countryFiltered) {
    const cat = ch.category || 'Entertainment';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(ch);
  }
  const typeNames = Object.keys(grouped).sort((a, b) => {
    const ia = order.indexOf(a); const ib = order.indexOf(b);
    return (ia >= 0 ? ia : 99) - (ib >= 0 ? ib : 99);
  });

  const sections = [
    ...(topList.length ? [{ title: `🏆 Top Channels (${topList.length})`, items: topList }] : []),
    ...typeNames.map((t) => ({
      title: `${categoryEmoji(t)} ${t} (${grouped[t].length})`,
      items: grouped[t].sort((a, b) => (b.popularScore || 0) - (a.popularScore || 0)),
    })),
  ];

  secHost.innerHTML = sections.map((s, idx) => `
    <div class="section-header">
      <h2>${esc(s.title)}</h2>
      ${s.items.length > 5 ? `<button class="pill-btn sm" data-lsee="${idx}">See All</button>` : ''}
    </div>
    <div class="media-row">${s.items.slice(0, 24).map(liveCardHtml).join('')}</div>
  `).join('');

  bindLiveClicks(secHost, countryFiltered);
  secHost.querySelectorAll('[data-lsee]').forEach((b) => {
    const sec = sections[Number(b.dataset.lsee)];
    b.onclick = () => showChannelGridModal(sec.title, sec.items);
  });
}

function showChannelGridModal(title, list) {
  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');
  body.innerHTML = `
    <h2 style="margin:0 0 14px">${esc(title)}</h2>
    <div class="media-grid">${list.map(liveCardHtml).join('')}</div>
  `;
  bindLiveClicks(body, list);
  modal.classList.remove('hidden');
}

function bindLiveClicks(container, list) {
  const byId = new Map(list.map((c) => [String(c.id), c]));
  container.querySelectorAll('[data-lcid]').forEach((card) => {
    card.onclick = () => {
      const ch = byId.get(card.dataset.lcid);
      if (ch) openLive(ch);
    };
  });
}

function openLive(ch) {
  if (ch.locked || !ch.streamUrl) {
    toast('👑 VIP channel — upgrade in Profile & VIP or redeem Watch Coins');
    return;
  }
  document.getElementById('genericModal').classList.add('hidden');
  openLiveChannelWatch(ch, (nextCh) => openLive(nextCh), visiblePool());
}

function paintLiveHero(host, heroList) {
  clearInterval(heroTimer);
  if (!heroList.length) { host.classList.add('hidden'); return; }
  host.classList.remove('hidden');
  let idx = 0;

  const draw = () => {
    const c = heroList[idx];
    const art = c.bannerUrl || c.logoUrl || '';
    host.innerHTML = `
      <img class="hero-bg" src="${esc(art)}" style="object-fit:contain;background:radial-gradient(circle,#1e293b,#0b0f19);padding:20px" onerror="this.style.opacity=0.15" />
      <div class="hero-gradient">
        <div class="hero-info">
          <span class="hero-tag">🔴 LIVE NOW • ${countryToFlag(c.country)} ${esc(c.country)} • ${esc(c.category)}</span>
          <h1>${esc(c.title)}</h1>
          <p>${esc(c.highlightText || c.nowPlayingTitle || 'Live 24/7 Television Stream')}</p>
          <button class="primary-btn" id="liveHeroWatchBtn">▶ Watch Live</button>
        </div>
        <div class="hero-nav-dots">
          ${heroList.map((_, i) => `<button class="hero-dot ${i === idx ? 'active' : ''}" data-lhi="${i}"></button>`).join('')}
        </div>
      </div>
    `;
    host.querySelector('#liveHeroWatchBtn').onclick = () => openLive(c);
    host.querySelectorAll('.hero-dot').forEach((d) => { d.onclick = () => { idx = Number(d.dataset.lhi); draw(); }; });
  };
  draw();
  heroTimer = setInterval(() => {
    if (!document.body.contains(host)) return clearInterval(heroTimer);
    idx = (idx + 1) % heroList.length;
    draw();
  }, 5000);
}
