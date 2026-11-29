import { esc, reelsGet, seriesGet, toast } from './api.js';
import { bindCardClicks, closeDetailPage, mediaCardHtml } from './home.js';
import { openVodPlayer } from './player.js';
import { bindLivingWallpapers, setLivingWallpaper } from './tvNav.js';

const REELS_TAGS = ['All', 'Romance', 'Billionaire', 'Revenge', 'CEO', 'Werewolf', 'Suspense', 'Action', 'Comedy', 'Fantasy'];

let activeStudio = 'all';
let activeReelsTag = 'All';
let reelsQuery = '';
let hotReelsMode = 'hot';

export async function renderHotAndReelsTab(host) {
  closeDetailPage();
  host.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:18px">
      <div>
        <h2 style="margin:0;font-size:26px">🔥 Hot Originals &amp; 9:16 Short Reels</h2>
        <div style="font-size:13px;color:var(--muted)">Global Web Originals, Mini-Dramas &amp; Bingeable Vertical Shorts</div>
      </div>
      <div style="display:flex;gap:10px">
        <button class="pill-btn tv-focusable ${hotReelsMode === 'hot' ? 'crimson' : ''}" id="segHotBtn">🔥 Hot Series Originals</button>
        <button class="pill-btn tv-focusable ${hotReelsMode === 'reels' ? 'crimson' : ''}" id="segReelsBtn">📱 9:16 Short Reels</button>
      </div>
    </div>
    <div id="hotReelsBody"></div>
  `;

  const body = host.querySelector('#hotReelsBody');
  const drawBody = () => {
    host.querySelector('#segHotBtn').classList.toggle('crimson', hotReelsMode === 'hot');
    host.querySelector('#segReelsBtn').classList.toggle('crimson', hotReelsMode === 'reels');
    if (hotReelsMode === 'hot') renderHotSeriesTab(body, true);
    else renderReelsTab(body, true);
  };

  host.querySelector('#segHotBtn').onclick = () => {
    hotReelsMode = 'hot';
    drawBody();
  };
  host.querySelector('#segReelsBtn').onclick = () => {
    hotReelsMode = 'reels';
    drawBody();
  };
  drawBody();
}

export async function renderHotSeriesTab(host, nested = false) {
  if (!nested) closeDetailPage();
  host.innerHTML = `
    ${nested ? '' : `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <div>
          <h2 style="margin:0">🔥 Hot Series Hub</h2>
          <div style="font-size:12.5px;color:var(--muted)">Asian, Web &amp; Global Trending Originals • Direct Fast Streams</div>
        </div>
      </div>
    `}
    <div class="chips-row" id="hotStudiosRow"></div>
    <div id="hotSectionsHost"><div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div></div>
  `;

  try {
    const [secData, stRes] = await Promise.all([
      seriesGet('sections'),
      seriesGet('studios').catch(() => ({ studios: [] })),
    ]);

    const studios = [{ key: 'all', name: 'All Studios' }, ...(stRes.studios || [])];
    const stRow = host.querySelector('#hotStudiosRow');
    stRow.innerHTML = studios.map((s) => `
      <button class="pill-btn tv-focusable ${activeStudio === s.key ? 'crimson' : ''}" data-sk="${esc(s.key)}">
        ${esc(s.name)} ${s.count ? `(${s.count})` : ''}
      </button>
    `).join('');

    stRow.querySelectorAll('button[data-sk]').forEach((b) => {
      b.onclick = () => {
        activeStudio = b.dataset.sk;
        renderHotSections(host, secData, activeStudio);
      };
    });

    await renderHotSections(host, secData, activeStudio);
  } catch (err) {
    host.querySelector('#hotSectionsHost').innerHTML = `<div class="panel-box">Failed loading Hot Series: ${esc(err.message)}</div>`;
  }
}

async function renderHotSections(host, secData, studioKey) {
  const target = host.querySelector('#hotSectionsHost');
  host.querySelectorAll('#hotStudiosRow button').forEach((b) => b.classList.toggle('crimson', b.dataset.sk === studioKey));

  const mapHot = (arr) => (arr || []).map((x) => ({
    ...x,
    hotMediaId: x.id,
    poster_path: x.poster || x.poster_path,
    backdrop_path: x.backdrop || x.poster || x.backdrop_path,
    media_type: 'tv',
  }));

  if (studioKey !== 'all') {
    target.innerHTML = `<div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div>`;
    try {
      const cat = await seriesGet('catalog', { studio: studioKey, limit: 48 });
      const list = mapHot(cat.items);
      const map = new Map(list.map((i) => [String(i.id), i]));
      target.innerHTML = list.length
        ? `<div class="media-grid">${list.map(mediaCardHtml).join('')}</div>`
        : '<div class="panel-box" style="color:var(--muted)">No series in this studio yet.</div>';
      bindCardClicks(target, map);
      if (list[0]) setLivingWallpaper(list[0].backdrop_path || list[0].poster_path);
    } catch (err) {
      target.innerHTML = `<div class="panel-box">${esc(err.message)}</div>`;
    }
    return;
  }

  const shelves = [];
  if (secData.trending?.items?.length) shelves.push({ title: secData.trending.title || '🔥 Trending Hot Series', items: mapHot(secData.trending.items) });
  if (secData.newReleases?.items?.length) shelves.push({ title: secData.newReleases.title || '🆕 New Releases', items: mapHot(secData.newReleases.items) });
  for (const ps of (secData.sections || [])) {
    if (ps.items?.length) shelves.push({ title: ps.title, items: mapHot(ps.items) });
  }

  const map = new Map();
  shelves.forEach((s) => s.items.forEach((i) => map.set(String(i.id), i)));

  target.innerHTML = shelves.map((s) => `
    <div class="section-header"><h2>${esc(s.title)}</h2></div>
    <div class="tv-row-track">${s.items.map(mediaCardHtml).join('')}</div>
  `).join('');

  bindCardClicks(target, map);
  const firstItem = shelves[0]?.items?.[0];
  if (firstItem) setLivingWallpaper(firstItem.backdrop_path || firstItem.poster_path);
}

export async function renderReelsTab(host, nested = false) {
  if (!nested) closeDetailPage();
  host.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:12px;flex-wrap:wrap">
      ${nested ? '' : `
        <div>
          <h2 style="margin:0">📱 Reels Short Dramas</h2>
          <div style="font-size:12.5px;color:var(--muted)">Vertical Bingeable Mini-Series with Instant All-Episode Streaming</div>
        </div>
      `}
      <div class="live-search-input-wrap" style="max-width:320px;height:40px">
        <span>🔍</span>
        <input id="reelsSearchInput" class="tv-focusable" type="text" placeholder="Search drama..." value="${esc(reelsQuery)}" />
      </div>
    </div>
    <div class="chips-row" id="reelsTagsRow"></div>
    <div id="reelsGridHost"><div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div></div>
  `;

  const tagsHost = host.querySelector('#reelsTagsRow');
  const drawTags = () => {
    tagsHost.innerHTML = REELS_TAGS.map((t) => `
      <button class="pill-btn tv-focusable ${activeReelsTag === t ? 'crimson' : ''}" data-rt="${t}">${esc(t)}</button>
    `).join('');
    tagsHost.querySelectorAll('button[data-rt]').forEach((b) => {
      b.onclick = () => {
        activeReelsTag = b.dataset.rt;
        drawTags();
        loadReels();
      };
    });
  };

  const loadReels = async () => {
    const gHost = host.querySelector('#reelsGridHost');
    gHost.innerHTML = `<div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div>`;
    try {
      const p = { page: 1, limit: 30, sort: 'play_count' };
      if (activeReelsTag !== 'All') p.tag = activeReelsTag;
      if (reelsQuery.trim()) p.q = reelsQuery.trim();
      const r = await reelsGet('series', p);
      const items = r.items || [];
      gHost.innerHTML = items.length ? `
        <div class="media-grid" style="grid-template-columns:repeat(auto-fill,minmax(175px,1fr))">
          ${items.map((d, idx) => {
            const art = d.cover || d.poster || '';
            return `
              <div class="tv-card-tall tv-focusable" tabindex="0" data-ridx="${idx}" data-bg="${esc(art)}">
                <img loading="lazy" src="${esc(art)}" onerror="this.style.opacity=0.2" />
                <div class="tv-wide-top">
                  <span class="card-badge">${esc(d.latestEpisodeLabel || 'REELS')}</span>
                  <span class="card-rating">▶ ${esc(String(d.playCount || d.play_count || 'HOT'))}</span>
                </div>
                <div class="tv-wide-bottom" style="padding:12px 10px 9px">
                  <div class="card-title">${esc(d.title)}</div>
                  <div class="card-sub">9:16 Vertical Mini-Drama</div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : '<div class="panel-box" style="color:var(--muted)">No short dramas matched.</div>';

      bindLivingWallpapers(gHost);
      const leadArt = items[0]?.cover || items[0]?.poster;
      if (leadArt) setLivingWallpaper(leadArt);

      gHost.querySelectorAll('[data-ridx]').forEach((c) => {
        c.onclick = () => playReelsDrama(items[Number(c.dataset.ridx)]);
      });
    } catch (err) {
      gHost.innerHTML = `<div class="panel-box">Reels load failed: ${esc(err.message)}</div>`;
    }
  };

  let deb = null;
  host.querySelector('#reelsSearchInput').addEventListener('input', (e) => {
    reelsQuery = e.target.value;
    clearTimeout(deb);
    deb = setTimeout(loadReels, 280);
  });

  drawTags();
  loadReels();
}

async function playReelsDrama(drama) {
  toast(`⚡ Loading episodes for ${drama.title}...`);
  try {
    let dramaId = drama.dramaId || drama.id;
    let embedUrl = '';
    if (drama.slug) {
      const w = await reelsGet(`watch/${drama.slug.split('/').map(encodeURIComponent).join('/')}`).catch(() => ({}));
      if (w.dramaId) dramaId = w.dramaId;
      if (w.embedUrl) embedUrl = w.embedUrl;
    }
    let episodes = [];
    if (dramaId) {
      const epRes = await reelsGet(`drama/${dramaId}/episodes`).catch(() => ({ items: [] }));
      episodes = (epRes.items || []).filter((e) => e.url && e.url.startsWith('http'));
    }
    if (!episodes.length && embedUrl) {
      const m = embedUrl.match(/^(https?:\/\/[^/]+\/(?:[^/]+\/)*)(\d+)\/video\.m3u8/i);
      if (m) {
        for (let i = 1; i <= 40; i++) episodes.push({ ep: i, url: `${m[1]}${i}/video.m3u8` });
      } else {
        episodes = [{ ep: 1, url: embedUrl }];
      }
    }
    if (!episodes.length) {
      toast('No episodes found for this Reels Drama');
      return;
    }

    const headers = { Referer: 'https://www.chartdrama.com/' };
    const normEps = episodes.map((e, i) => ({ ...e, ep: e.ep || i + 1, name: e.title || `Episode ${e.ep || i + 1}` }));
    const playEpIdx = (idx) => {
      const ep = normEps[idx] || normEps[0];
      openVodPlayer({
        title: drama.title,
        meta: `Reels Drama • Episode ${ep.ep} of ${normEps.length}`,
        streams: [{ serverName: 'ChartDrama CDN', quality: 'HD', url: ep.url, isHls: ep.url.includes('.m3u8'), headers }],
        episodes: normEps,
        seasons: [{ season_number: 1, episode_count: normEps.length }],
        currentSeason: 1,
        currentEpIndex: idx,
        onSelectEpisode: (nextIdx) => playEpIdx(nextIdx),
      });
    };
    playEpIdx(0);
  } catch (err) {
    toast(err.message);
  }
}
