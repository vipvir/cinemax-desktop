import { esc, reelsGet, seriesGet, toast } from './api.js';
import { closeDetailPage, mediaCardHtml, openMediaDetail } from './home.js';
import { openVodPlayer } from './player.js';

const REELS_TAGS = ['All', 'Romance', 'Billionaire', 'Revenge', 'CEO', 'Werewolf', 'Suspense', 'Action', 'Comedy', 'Fantasy'];
let activeReelsTag = 'All';
let activeStudio = 'all';

export async function renderHotSeriesTab(host) {
  closeDetailPage();
  host.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h2 style="margin:0">🔥 Hot Series &amp; Exclusive Originals</h2>
    </div>
    <div class="chips-row" id="hotStudiosRow"></div>
    <div id="hotSectionsHost"><div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div></div>
  `;

  try {
    const [sec, stRes] = await Promise.all([
      seriesGet('sections'),
      seriesGet('studios').catch(() => ({ studios: [] })),
    ]);

    const studios = [{ key: 'all', name: 'All Studios' }, ...(stRes.studios || [])];
    const stRow = host.querySelector('#hotStudiosRow');
    stRow.innerHTML = studios.map((s) => `
      <button class="pill-btn ${activeStudio === s.key ? 'crimson' : ''}" data-sk="${esc(s.key)}">
        ${esc(s.name)}${s.count ? ` (${s.count})` : ''}
      </button>
    `).join('');
    stRow.querySelectorAll('button').forEach((b) => {
      b.onclick = () => { activeStudio = b.dataset.sk; renderHotStudios(host, b.dataset.sk, sec); };
    });

    renderHotStudios(host, activeStudio, sec);
  } catch (err) {
    host.querySelector('#hotSectionsHost').innerHTML = `<div class="panel-box">Failed loading Hot Series: ${esc(err.message)}</div>`;
  }
}

async function renderHotStudios(host, studioKey, secData) {
  const target = host.querySelector('#hotSectionsHost');
  host.querySelectorAll('#hotStudiosRow button').forEach((b) => b.classList.toggle('crimson', b.dataset.sk === studioKey));

  const mapHot = (arr) => (arr || []).map((x) => ({
    ...x,
    hotMediaId: x.id,
    poster_path: x.poster || x.poster_path,
    backdrop_path: x.backdrop || x.backdrop_path,
    media_type: 'tv',
  }));

  if (studioKey !== 'all') {
    target.innerHTML = `<div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div>`;
    try {
      const cat = await seriesGet('catalog', { studio: studioKey, limit: 48 });
      const list = mapHot(cat.items);
      const map = new Map(list.map((i) => [String(i.id), i]));
      target.innerHTML = `<div class="media-grid">${list.map(mediaCardHtml).join('')}</div>`;
      target.querySelectorAll('.media-card').forEach((c) => {
        c.onclick = () => { const it = map.get(c.dataset.mid); if (it) openMediaDetail(it); };
      });
    } catch (err) {
      target.innerHTML = `<div class="panel-box">${esc(err.message)}</div>`;
    }
    return;
  }

  const shelves = [];
  if (secData.trending?.items?.length) shelves.push({ title: secData.trending.title || '🔥 Trending Hot Series', items: mapHot(secData.trending.items) });
  if (secData.newReleases?.items?.length) shelves.push({ title: secData.newReleases.title || '🆕 New Releases', items: mapHot(secData.newReleases.items) });
  for (const ps of (secData.providerSections || [])) {
    if (ps.items?.length) shelves.push({ title: ps.title, items: mapHot(ps.items) });
  }
  const map = new Map();
  shelves.forEach((s) => s.items.forEach((i) => map.set(String(i.id), i)));

  target.innerHTML = shelves.map((s) => `
    <div class="section-header"><h2>${esc(s.title)}</h2></div>
    <div class="media-row">${s.items.map(mediaCardHtml).join('')}</div>
  `).join('');

  target.querySelectorAll('.media-card').forEach((c) => {
    c.onclick = () => { const it = map.get(c.dataset.mid); if (it) openMediaDetail(it); };
  });
}

export async function renderReelsTab(host) {
  closeDetailPage();
  host.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h2 style="margin:0">🎬 Reels Drama (Short Series)</h2>
      <div class="live-search-input-wrap" style="max-width:280px;height:36px">
        <span>🔍</span>
        <input id="reelsSearchInput" type="text" placeholder="Search short dramas..." />
      </div>
    </div>
    <div class="chips-row" id="reelsTagsRow"></div>
    <div id="reelsGridHost"><div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div></div>
  `;

  let query = '';
  const loadReels = async () => {
    const tagsHost = host.querySelector('#reelsTagsRow');
    tagsHost.innerHTML = REELS_TAGS.map((t) => `
      <button class="pill-btn ${activeReelsTag === t ? 'crimson' : ''}" data-rt="${t}">${esc(t)}</button>
    `).join('');
    tagsHost.querySelectorAll('button').forEach((b) => {
      b.onclick = () => { activeReelsTag = b.dataset.rt; loadReels(); };
    });

    const gHost = host.querySelector('#reelsGridHost');
    gHost.innerHTML = `<div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div>`;
    try {
      const p = { page: 1, limit: 30, sort: 'play_count' };
      if (activeReelsTag !== 'All') p.tag = activeReelsTag;
      if (query) p.q = query;
      const r = await reelsGet('series', p);
      const items = r.items || [];
      gHost.innerHTML = `
        <div class="media-grid">
          ${items.map((d, idx) => `
            <div class="media-card" data-ridx="${idx}">
              <img class="media-poster" loading="lazy" src="${esc(d.cover || d.poster || '')}" onerror="this.style.opacity=0.2" />
              <span class="card-badge">${esc(d.latestEpisodeLabel || 'REELS')}</span>
              <div class="card-body">
                <div class="card-title">${esc(d.title)}</div>
                <div class="card-sub">▶ ${esc(String(d.playCount || d.play_count || 'HOT'))}</div>
              </div>
            </div>
          `).join('')}
        </div>
      `;
      gHost.querySelectorAll('.media-card').forEach((c) => {
        c.onclick = () => playReelsDrama(items[Number(c.dataset.ridx)]);
      });
    } catch (err) {
      gHost.innerHTML = `<div class="panel-box">⚠ Could not load Reels Drama: ${esc(err.message)}</div>`;
    }
  };

  let timer = null;
  host.querySelector('#reelsSearchInput').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { query = e.target.value.trim(); loadReels(); }, 250);
  });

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
