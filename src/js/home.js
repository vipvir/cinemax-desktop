import {
  esc, imgUrl, isInWatchlist, resolveMediaStreams, seriesGet,
  state, tmdbGet, toast, toggleWatchlist, userApi,
} from './api.js';
import { openVodPlayer } from './player.js';

let cachedSections = null;
let heroTimer = null;
let activeChip = 'all';

const QUICK_CHIPS = [
  { key: 'all', label: '✨ All' },
  { key: 'asian', label: '🔥 Asian Hot' },
  { key: 'movies', label: '🎬 Movies' },
  { key: 'series', label: '📺 Series' },
  { key: 'korean', label: '🇰🇷 K-Drama' },
  { key: 'bollywood', label: '🇮🇳 Bollywood' },
  { key: 'anime', label: '🎌 Anime' },
];

export function mediaCardHtml(item) {
  const title = item.title || item.name || item.original_title || 'Untitled';
  const poster = imgUrl(item.poster_path || item.posterUrl || item.backdrop_path);
  const score = Number(item.vote_average || 0);
  const year = String(item.release_date || item.first_air_date || '').slice(0, 4);
  const type = (item.media_type === 'tv' || (!item.title && item.name) || item.hotMediaId) ? 'SERIES' : 'MOVIE';
  return `
    <div class="media-card" data-mid="${esc(item.id)}" data-mtype="${esc(item.media_type || (type === 'SERIES' ? 'tv' : 'movie'))}" data-hot="${esc(item.hotMediaId || '')}">
      <img class="media-poster" loading="lazy" src="${esc(poster)}" onerror="this.style.opacity=0.2" />
      <span class="card-badge">${item.hotMediaId ? '🔥 HOT' : type}</span>
      ${score > 0 ? `<span class="card-rating">★ ${score.toFixed(1)}</span>` : ''}
      <div class="card-body">
        <div class="card-title">${esc(title)}</div>
        <div class="card-sub">${esc(year || 'HD')} • ${item.hotMediaId ? esc(item.studioName || 'Exclusive') : 'Stream 4K'}</div>
      </div>
    </div>
  `;
}

export function bindCardClicks(container, itemsById) {
  container.querySelectorAll('.media-card').forEach((card) => {
    card.onclick = () => {
      const id = card.dataset.mid;
      const item = itemsById.get(String(id));
      if (item) openMediaDetail(item);
    };
  });
}

function renderHeroBanner(host, heroItems, onWatch, onInfo) {
  if (!host || !heroItems.length) return;
  let idx = 0;
  clearInterval(heroTimer);

  const paint = () => {
    const it = heroItems[idx];
    const title = it.title || it.name || 'Featured';
    const bg = imgUrl(it.backdrop_path || it.poster_path || it.posterUrl, true);
    host.innerHTML = `
      <img class="hero-bg" src="${esc(bg)}" alt="" />
      <div class="hero-gradient">
        <div class="hero-info">
          <span class="hero-tag">★ ${Number(it.vote_average || 8.0).toFixed(1)} • ${(it.media_type === 'tv' || !it.title) ? 'SERIES SPOTLIGHT' : 'FEATURED MOVIE'}</span>
          <h1>${esc(title)}</h1>
          <p>${esc(it.overview || 'Stream in crisp 4K / 1080p HDR with multi-server backup.')}</p>
          <div class="hero-actions">
            <button class="primary-btn" id="heroWatchAction">▶ Watch Now</button>
            <button class="secondary-btn" id="heroInfoAction">ℹ Details</button>
          </div>
        </div>
        <div class="hero-nav-dots">
          ${heroItems.map((_, i) => `<button class="hero-dot ${i === idx ? 'active' : ''}" data-hi="${i}"></button>`).join('')}
        </div>
      </div>
    `;
    host.querySelector('#heroWatchAction').onclick = () => onWatch(it);
    host.querySelector('#heroInfoAction').onclick = () => onInfo(it);
    host.querySelectorAll('.hero-dot').forEach((b) => {
      b.onclick = () => { idx = Number(b.dataset.hi); paint(); };
    });
  };
  paint();
  heroTimer = setInterval(() => {
    if (!document.body.contains(host)) return clearInterval(heroTimer);
    idx = (idx + 1) % heroItems.length;
    paint();
  }, 5500);
}

function skeletonHtml() {
  return `<div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(7)}</div>`;
}

export async function renderHomeTab(host) {
  host.innerHTML = `
    <div id="homeHero" class="hero-banner" style="min-height:310px"></div>
    <div class="chips-row" id="homeChips"></div>
    <div id="homeSections">${skeletonHtml()}${skeletonHtml()}</div>
  `;

  const renderChips = () => {
    const chHost = host.querySelector('#homeChips');
    chHost.innerHTML = QUICK_CHIPS.map((c) => `
      <button class="pill-btn ${activeChip === c.key ? 'active' : ''}" data-ck="${c.key}">${c.label}</button>
    `).join('');
    chHost.querySelectorAll('button').forEach((btn) => {
      btn.onclick = () => { activeChip = btn.dataset.ck; renderChips(); paintSections(); };
    });
  };
  renderChips();

  if (!cachedSections) {
    try {
      const [trend, nowPlay, popMov, topMov, popTv, kDrama, bolly, anime, asianHot] = await Promise.all([
        tmdbGet('trending/all/day', { page: 1 }),
        tmdbGet('movie/now_playing', { page: 1 }),
        tmdbGet('movie/popular', { page: 1 }),
        tmdbGet('movie/top_rated', { page: 1 }),
        tmdbGet('tv/popular', { page: 1 }),
        tmdbGet('discover/tv', { with_original_language: 'ko', sort_by: 'popularity.desc', page: 1 }),
        tmdbGet('discover/movie', { with_original_language: 'hi', sort_by: 'popularity.desc', page: 1 }),
        tmdbGet('discover/tv', { with_genres: '16', with_original_language: 'ja', sort_by: 'popularity.desc', page: 1 }),
        seriesGet('sections').catch(() => ({ featured: [] })),
      ]);
      const hotNorm = (asianHot.featured || []).map((x) => ({ ...x, hotMediaId: x.id, id: x.id, poster_path: x.poster, backdrop_path: x.backdrop, media_type: 'tv' }));
      cachedSections = {
        trending: trend.results || [],
        nowPlaying: nowPlay.results || [],
        popularMovies: popMov.results || [],
        topRated: topMov.results || [],
        popularTv: (popTv.results || []).map((x) => ({ ...x, media_type: 'tv' })),
        kDrama: (kDrama.results || []).map((x) => ({ ...x, media_type: 'tv' })),
        bollywood: bolly.results || [],
        anime: (anime.results || []).map((x) => ({ ...x, media_type: 'tv' })),
        asianHot: hotNorm,
      };
    } catch (err) {
      host.querySelector('#homeSections').innerHTML = `<div class="panel-box">⚠ Failed to load catalog: ${esc(err.message)} <button class="pill-btn sm" id="retryHomeBtn">↻ Retry</button></div>`;
      host.querySelector('#retryHomeBtn')?.addEventListener('click', () => { cachedSections = null; renderHomeTab(host); });
      return;
    }
  }

  function paintSections() {
    const secHost = host.querySelector('#homeSections');
    const itemsMap = new Map();
    const shelves = [];

    if (state.continueWatch.length && activeChip === 'all') {
      shelves.push({ title: '▶ Continue Watching', items: state.continueWatch });
    }
    if (activeChip === 'all' || activeChip === 'asian') {
      if (cachedSections.asianHot.length) shelves.push({ title: '🔥 Asian Hot Exclusives', items: cachedSections.asianHot });
    }
    if (activeChip === 'all' || activeChip === 'movies') {
      shelves.push({ title: '🔥 Trending Worldwide', items: cachedSections.trending });
      shelves.push({ title: '🎟 Now Playing in Theaters', items: cachedSections.nowPlaying });
      shelves.push({ title: '🎬 Popular Blockbuster Movies', items: cachedSections.popularMovies });
      shelves.push({ title: '🏆 Top Rated Cinema', items: cachedSections.topRated });
    }
    if (activeChip === 'all' || activeChip === 'series') {
      shelves.push({ title: '📺 Trending TV & Web Series', items: cachedSections.popularTv });
    }
    if (activeChip === 'all' || activeChip === 'korean') {
      shelves.push({ title: '🇰🇷 Top Korean Dramas', items: cachedSections.kDrama });
    }
    if (activeChip === 'all' || activeChip === 'bollywood') {
      shelves.push({ title: '🇮🇳 Bollywood Hits', items: cachedSections.bollywood });
    }
    if (activeChip === 'all' || activeChip === 'anime') {
      shelves.push({ title: '🎌 Popular Anime Series', items: cachedSections.anime });
    }

    shelves.forEach((s) => s.items.forEach((it) => itemsMap.set(String(it.id), it)));

    const heroPool = (activeChip === 'asian' && cachedSections.asianHot.length) ? cachedSections.asianHot.slice(0, 8) : cachedSections.trending.slice(0, 8);
    renderHeroBanner(host.querySelector('#homeHero'), heroPool, (it) => quickPlayItem(it), (it) => openMediaDetail(it));

    secHost.innerHTML = shelves.map((s, idx) => `
      <div class="section-header">
        <h2>${esc(s.title)}</h2>
        <button class="pill-btn sm" data-see="${idx}">See All (${s.items.length})</button>
      </div>
      <div class="media-row">${s.items.map(mediaCardHtml).join('')}</div>
    `).join('');

    bindCardClicks(secHost, itemsMap);
    secHost.querySelectorAll('[data-see]').forEach((btn) => {
      btn.onclick = () => showGridPopup(shelves[Number(btn.dataset.see)].title, shelves[Number(btn.dataset.see)].items);
    });
  }

  paintSections();
}

export async function renderExploreTab(host) {
  host.innerHTML = `
    <div class="panel-box">
      <h2 style="margin:0 0 12px">🧭 Explore CinemaX Catalog</h2>
      <div class="form-grid">
        <select id="expType" class="field-input">
          <option value="movie">Movies</option>
          <option value="tv">TV Shows &amp; Series</option>
        </select>
        <select id="expGenre" class="field-input">
          <option value="">All Genres</option>
          <option value="28">Action</option>
          <option value="35">Comedy</option>
          <option value="18">Drama</option>
          <option value="27">Horror</option>
          <option value="10749">Romance</option>
          <option value="878">Sci-Fi</option>
          <option value="53">Thriller</option>
          <option value="16">Animation</option>
        </select>
        <select id="expLang" class="field-input">
          <option value="">All Languages</option>
          <option value="en">English</option>
          <option value="hi">Hindi / Bollywood</option>
          <option value="bn">Bengali</option>
          <option value="ko">Korean</option>
          <option value="ja">Japanese / Anime</option>
          <option value="ta">Tamil / South Indian</option>
        </select>
        <button id="expRunBtn" class="primary-btn">Apply Filters</button>
      </div>
    </div>
    <div id="exploreGridHost">${skeletonHtml()}</div>
  `;

  let page = 1;
  const run = async () => {
    const type = host.querySelector('#expType').value;
    const genre = host.querySelector('#expGenre').value;
    const lang = host.querySelector('#expLang').value;
    const gridHost = host.querySelector('#exploreGridHost');
    gridHost.innerHTML = skeletonHtml();
    try {
      const q = { sort_by: 'popularity.desc', page };
      if (genre) q.with_genres = genre;
      if (lang) q.with_original_language = lang;
      const r = await tmdbGet(`discover/${type}`, q);
      const list = (r.results || []).map((x) => ({ ...x, media_type: type }));
      const map = new Map(list.map((i) => [String(i.id), i]));
      gridHost.innerHTML = `<div class="media-grid">${list.map(mediaCardHtml).join('')}</div>`;
      bindCardClicks(gridHost, map);
    } catch (err) {
      gridHost.innerHTML = `<div class="panel-box">Error: ${esc(err.message)}</div>`;
    }
  };
  host.querySelector('#expRunBtn').onclick = () => { page = 1; run(); };
  run();
}

export function renderWatchlistTab(host) {
  const list = state.watchlist;
  const hist = state.history;
  const map = new Map([...list, ...hist].map((i) => [String(i.id), i]));

  host.innerHTML = `
    <div class="section-header"><h2>🔖 My Watchlist (${list.length})</h2></div>
    ${list.length ? `<div class="media-grid" id="wlGrid">${list.map(mediaCardHtml).join('')}</div>` : `<div class="panel-box" style="color:var(--muted)">Your watchlist is empty. Open any Movie or Series and click "+ Watchlist".</div>`}
    <div class="section-header" style="margin-top:26px"><h2>🕒 Watch History (${hist.length})</h2></div>
    ${hist.length ? `<div class="media-grid" id="histGrid">${hist.map(mediaCardHtml).join('')}</div>` : `<div class="panel-box" style="color:var(--muted)">No watch history yet.</div>`}
  `;
  bindCardClicks(host, map);
}

export function showGridPopup(title, items) {
  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');
  const map = new Map(items.map((i) => [String(i.id), i]));
  body.innerHTML = `
    <h2 style="margin:0 0 14px">${esc(title)}</h2>
    <div class="media-grid">${items.map(mediaCardHtml).join('')}</div>
  `;
  bindCardClicks(body, map);
  modal.classList.remove('hidden');
}

export async function quickPlayItem(item) {
  toast('⚡ Resolving high-speed streams...');
  const isSeries = item.media_type === 'tv' || (!item.title && !!item.name);
  try {
    const res = await resolveMediaStreams({
      tmdbId: item.id,
      isSeries,
      season: 1,
      episode: 1,
      hotMediaId: item.hotMediaId || null,
    });
    if (!res.direct.length) {
      return openMediaDetail(item);
    }
    await openVodPlayer({
      title: item.title || item.name || 'CinemaX Stream',
      meta: isSeries ? 'Season 1 • Episode 1' : 'Feature Film',
      streams: res.direct,
      item,
    });
  } catch (err) {
    toast(err.message);
    openMediaDetail(item);
  }
}

export async function openMediaDetail(item) {
  const modal = document.getElementById('detailModal');
  const body = document.getElementById('detailBody');
  modal.classList.remove('hidden');

  if (item.hotMediaId || String(item.id).startsWith('hot_')) {
    return openHotDetail(item);
  }

  const isSeries = item.media_type === 'tv' || (!item.title && !!item.name);
  const title = item.title || item.name || 'Media Detail';
  body.innerHTML = `<div style="padding:30px;text-align:center;color:var(--muted)">⏳ Loading details &amp; cast for ${esc(title)}...</div>`;

  try {
    const [det, credits, recs] = await Promise.all([
      tmdbGet(`${isSeries ? 'tv' : 'movie'}/${item.id}`),
      tmdbGet(`${isSeries ? 'tv' : 'movie'}/${item.id}/credits`).catch(() => ({ cast: [] })),
      tmdbGet(`${isSeries ? 'tv' : 'movie'}/${item.id}/recommendations`, { page: 1 }).catch(() => ({ results: [] })),
    ]);
    const merged = { ...item, ...det, media_type: isSeries ? 'tv' : 'movie' };
    const genres = (det.genres || []).map((g) => g.name).join(' • ');
    const cast = (credits.cast || []).slice(0, 10);
    const seasons = (det.seasons || []).filter((s) => s.season_number > 0);
    const recList = recs.results || [];
    const saved = isInWatchlist(merged.id);

    body.innerHTML = `
      <div style="display:flex;gap:20px;flex-wrap:wrap">
        <img src="${esc(imgUrl(det.poster_path || item.poster_path))}" style="width:185px;height:270px;object-fit:cover;border-radius:12px;border:1px solid var(--border)" />
        <div style="flex:1;min-width:260px">
          <span class="hero-tag">${isSeries ? 'TV SERIES' : 'MOVIE'} • ★ ${Number(det.vote_average || 0).toFixed(1)}</span>
          <h2 style="margin:6px 0">${esc(det.title || det.name || title)}</h2>
          <div style="font-size:12.5px;color:var(--muted);margin-bottom:10px">${esc(genres)} ${det.runtime ? `• ${det.runtime}m` : ''}</div>
          <p style="font-size:13.5px;line-height:1.5;color:#CBD5E1">${esc(det.overview || '')}</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
            <button class="primary-btn" id="detPlayBtn">▶ Play Now</button>
            <button class="secondary-btn" id="detWlBtn">${saved ? '✓ In Watchlist' : '+ Watchlist'}</button>
          </div>
        </div>
      </div>

      ${isSeries && seasons.length ? `
        <div style="margin-top:20px">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
            <h4 style="margin:0">📺 Episodes</h4>
            <select id="detSeasonSelect" class="select-sm">${seasons.map((s) => `<option value="${s.season_number}">Season ${s.season_number}</option>`).join('')}</select>
          </div>
          <div id="detEpisodesHost" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px"></div>
        </div>
      ` : ''}

      ${cast.length ? `
        <div style="margin-top:20px">
          <h4 style="margin:0 0 8px">🎭 Top Cast</h4>
          <div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:6px">
            ${cast.map((c) => `
              <div style="width:92px;flex-shrink:0;text-align:center;font-size:11.5px">
                <img src="${esc(imgUrl(c.profile_path))}" style="width:74px;height:74px;object-fit:cover;border-radius:50%;border:1px solid var(--border);background:#1E293B" onerror="this.style.opacity=0.2" />
                <div style="font-weight:700;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.name)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div style="margin-top:20px" id="detCommentsSection"></div>

      ${recList.length ? `
        <div style="margin-top:20px">
          <h4 style="margin:0 0 10px">✨ Recommended</h4>
          <div class="media-row" id="detRecRow">${recList.slice(0, 12).map(mediaCardHtml).join('')}</div>
        </div>
      ` : ''}
    `;

    body.querySelector('#detPlayBtn').onclick = () => playSpecificEpisode(merged, 1, 1);
    const wlBtn = body.querySelector('#detWlBtn');
    wlBtn.onclick = async () => {
      await toggleWatchlist(merged);
      wlBtn.textContent = isInWatchlist(merged.id) ? '✓ In Watchlist' : '+ Watchlist';
    };

    if (isSeries && seasons.length) {
      const sSel = body.querySelector('#detSeasonSelect');
      const loadSeason = async (sNum) => {
        const epHost = body.querySelector('#detEpisodesHost');
        epHost.innerHTML = `<span style="color:var(--muted)">Loading episodes...</span>`;
        try {
          const sd = await tmdbGet(`tv/${merged.id}/season/${sNum}`);
          const eps = sd.episodes || [];
          epHost.innerHTML = eps.map((ep) => `
            <button class="pill-btn sm" style="justify-content:flex-start;border-radius:10px;padding:8px 10px" data-ep="${ep.episode_number}">
              ▶ E${ep.episode_number}: ${esc((ep.name || '').slice(0, 22))}
            </button>
          `).join('');
          epHost.querySelectorAll('button').forEach((b) => {
            b.onclick = () => playSpecificEpisode(merged, sNum, Number(b.dataset.ep), eps);
          });
        } catch {
          epHost.innerHTML = `<span style="color:var(--muted)">Could not load episode list</span>`;
        }
      };
      sSel.onchange = () => loadSeason(Number(sSel.value));
      loadSeason(Number(sSel.value));
    }

    if (recList.length) {
      bindCardClicks(body.querySelector('#detRecRow'), new Map(recList.map((r) => [String(r.id), { ...r, media_type: isSeries ? 'tv' : 'movie' }])));
    }
    loadCommentsBlock(body.querySelector('#detCommentsSection'), merged.id);
  } catch (err) {
    body.innerHTML = `<div class="panel-box">Failed loading detail: ${esc(err.message)}</div>`;
  }
}

async function playSpecificEpisode(item, season, episode, episodes = []) {
  toast(`⚡ Loading streams for S${season} E${episode}...`);
  const isSeries = item.media_type === 'tv' || !!item.hotMediaId || (!item.title && !!item.name);
  try {
    const res = await resolveMediaStreams({
      tmdbId: item.id,
      isSeries,
      season,
      episode,
      hotMediaId: item.hotMediaId || null,
    });
    if (!res.direct.length && res.externalWatchUrl && window.cinemaxNative?.openExternal) {
      window.cinemaxNative.openExternal(res.externalWatchUrl);
      return;
    }
    await openVodPlayer({
      title: `${item.title || item.name}`,
      meta: isSeries ? `Season ${season} • Episode ${episode}` : 'Feature Film',
      streams: res.direct,
      item,
      episodes,
      currentEpIndex: Math.max(0, episode - 1),
      onSelectEpisode: (idx) => playSpecificEpisode(item, season, (episodes[idx]?.episode_number || idx + 1), episodes),
    });
  } catch (err) {
    toast(err.message);
  }
}

async function openHotDetail(item) {
  const modal = document.getElementById('detailModal');
  const body = document.getElementById('detailBody');
  modal.classList.remove('hidden');
  body.innerHTML = `<div style="padding:30px;text-align:center;color:var(--muted)">⏳ Loading Hot Series...</div>`;
  try {
    const r = await seriesGet(`media/${encodeURIComponent(item.hotMediaId || item.id)}`);
    const m = r.media || item;
    const hotItem = { ...m, hotMediaId: m.id, media_type: 'tv' };
    const totalEps = Math.max(1, Number(m.totalEpisodes || m.episodesCount || 1));
    const eps = Array.from({ length: Math.min(totalEps, 60) }, (_, i) => ({ episode_number: i + 1, name: `Episode ${i + 1}` }));

    body.innerHTML = `
      <div style="display:flex;gap:20px;flex-wrap:wrap">
        <img src="${esc(imgUrl(m.poster || m.poster_path))}" style="width:185px;height:270px;object-fit:cover;border-radius:12px" />
        <div style="flex:1;min-width:250px">
          <span class="hero-tag">🔥 ${esc(m.studioName || 'HOT SERIES')}</span>
          <h2 style="margin:6px 0">${esc(m.title || 'Series')}</h2>
          <p style="font-size:13.5px;color:#CBD5E1">${esc(m.overview || 'Uncensored streaming series.')}</p>
          <button class="primary-btn" id="hotPlay1">▶ Play Episode 1</button>
        </div>
      </div>
      <div style="margin-top:18px;display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px" id="hotEpsGrid">
        ${eps.map((e) => `<button class="pill-btn sm" data-ep="${e.episode_number}">▶ EP ${e.episode_number}</button>`).join('')}
      </div>
    `;
    body.querySelector('#hotPlay1').onclick = () => playSpecificEpisode(hotItem, 1, 1, eps);
    body.querySelectorAll('[data-ep]').forEach((b) => {
      b.onclick = () => playSpecificEpisode(hotItem, 1, Number(b.dataset.ep), eps);
    });
  } catch (err) {
    body.innerHTML = `<div class="panel-box">Error: ${esc(err.message)}</div>`;
  }
}

async function loadCommentsBlock(host, mediaId) {
  if (!host) return;
  try {
    const r = await userApi('comments/list', 'GET', null, { mediaId: String(mediaId) });
    const comments = r.comments || [];
    host.innerHTML = `
      <h4 style="margin:0 0 8px">💬 Community Reviews (${comments.length})</h4>
      <div style="display:flex;gap:8px;margin-bottom:10px">
        <input id="cmtInput" class="field-input" placeholder="${state.token ? 'Write a review or comment...' : 'Login to post a comment...'}" ${state.token ? '' : 'disabled'} />
        <button id="cmtSubmitBtn" class="pill-btn crimson" ${state.token ? '' : 'disabled'}>Post</button>
      </div>
      <div>${comments.slice(0, 8).map((c) => `
        <div class="epg-card">
          <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--gold)">
            <b>${esc(c.userName || 'Viewer')}</b>
            <span style="color:var(--muted)">★ ${Number(c.rating || 5)}</span>
          </div>
          <div style="font-size:13px;margin-top:3px">${esc(c.text || c.comment || '')}</div>
        </div>
      `).join('') || '<div style="font-size:12px;color:var(--muted)">No comments yet</div>'}</div>
    `;
    host.querySelector('#cmtSubmitBtn')?.addEventListener('click', async () => {
      const txt = host.querySelector('#cmtInput').value.trim();
      if (!txt) return;
      try {
        await userApi('comments/add', 'POST', { mediaId: String(mediaId), text: txt, rating: 5 });
        toast('Review posted!');
        loadCommentsBlock(host, mediaId);
      } catch (e) { toast(e.message); }
    });
  } catch { /* Ignore */ }
}
