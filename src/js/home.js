import {
  esc, imgUrl, isInWatchlist, resolveMediaStreams, seriesGet,
  setAmbientAccent, state, tmdbGet, toast, toggleWatchlist, userApi,
} from './api.js';
import { openVodPlayer, updateVodStreamsLive } from './player.js';
import { openSyncAndPartyModal, startWatchPartySync } from './partyQr.js';
import {
  FILM_STUDIOS, OTT_PLATFORMS, actorCardHtml,
  bindBrandAndActorClicks, brandTileHtml, openActorDetailPage,
} from './hubs.js';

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

export function closeDetailPage() {
  const dp = document.getElementById('detailPage');
  const tc = document.getElementById('tabContent');
  if (dp) {
    dp.classList.add('hidden');
    dp.innerHTML = '';
  }
  tc?.classList.remove('hidden');
  setAmbientAccent('');
}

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
      <div class="card-hover-overlay">
        <button class="card-quick-play" data-qplay="${esc(item.id)}" title="Quick Play Direct Stream">▶ Play</button>
      </div>
      <div class="card-body">
        <div class="card-title">${esc(title)}</div>
        <div class="card-sub">${esc(year || 'HD')} • ${item.hotMediaId ? esc(item.studioName || 'Exclusive') : '4K Direct'}</div>
      </div>
    </div>
  `;
}

export function bindCardClicks(container, itemsById) {
  container.querySelectorAll('[data-qplay]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const item = itemsById.get(String(btn.dataset.qplay));
      if (item) quickPlayItem(item);
    };
  });
  container.querySelectorAll('.media-card').forEach((card) => {
    card.onclick = () => {
      const item = itemsById.get(String(card.dataset.mid));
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
    setAmbientAccent(title);
    host.innerHTML = `
      <img class="hero-bg" src="${esc(bg)}" alt="" />
      <div class="hero-gradient">
        <div class="hero-info">
          <span class="hero-tag">★ ${Number(it.vote_average || 8.0).toFixed(1)} • ${(it.media_type === 'tv' || !it.title) ? 'SERIES SPOTLIGHT' : 'FEATURED MOVIE'}</span>
          <h1>${esc(title)}</h1>
          <p>${esc(it.overview || 'Stream in crisp 4K / 1080p HDR with multi-server direct extraction.')}</p>
          <div class="hero-actions">
            <button class="primary-btn" id="heroWatchAction">▶ Watch Now</button>
            <button class="secondary-btn" id="heroInfoAction">ℹ Full Details</button>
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
  closeDetailPage();
  host.innerHTML = `
    <div id="homeHero" class="hero-banner" style="min-height:330px"></div>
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
      const [trend, nowPlay, popMov, topMov, popTv, kDrama, bolly, anime, asianHot, popActors] = await Promise.all([
        tmdbGet('trending/all/day', { page: 1 }),
        tmdbGet('movie/now_playing', { page: 1 }),
        tmdbGet('movie/popular', { page: 1 }),
        tmdbGet('movie/top_rated', { page: 1 }),
        tmdbGet('tv/popular', { page: 1 }),
        tmdbGet('discover/tv', { with_original_language: 'ko', sort_by: 'popularity.desc', page: 1 }),
        tmdbGet('discover/movie', { with_original_language: 'hi', sort_by: 'popularity.desc', page: 1 }),
        tmdbGet('discover/tv', { with_genres: '16', with_original_language: 'ja', sort_by: 'popularity.desc', page: 1 }),
        seriesGet('sections').catch(() => ({ featured: [] })),
        tmdbGet('person/popular', { page: 1 }).catch(() => ({ results: [] })),
      ]);
      const hotNorm = (asianHot.featured || []).map((x) => ({
        ...x, hotMediaId: x.id, id: x.id, poster_path: x.poster, backdrop_path: x.backdrop, media_type: 'tv',
      }));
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
        actors: (popActors.results || []).filter((p) => p.profile_path).slice(0, 20),
      };
      state.cachedHomeSections = cachedSections;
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

    const heroPool = (activeChip === 'asian' && cachedSections.asianHot.length)
      ? cachedSections.asianHot.slice(0, 8)
      : cachedSections.trending.slice(0, 8);
    renderHeroBanner(host.querySelector('#homeHero'), heroPool, (it) => quickPlayItem(it), (it) => openMediaDetail(it));

    const ottAndStudioHtml = activeChip === 'all' ? `
      <div class="section-header"><h2>📡 OTT Platforms</h2></div>
      <div class="brand-tiles-row">${OTT_PLATFORMS.map((b) => brandTileHtml(b, true)).join('')}</div>
      <div class="section-header"><h2>🏢 Film Studios &amp; Universes</h2></div>
      <div class="brand-tiles-row">${FILM_STUDIOS.map((b) => brandTileHtml(b, true)).join('')}</div>
    ` : '';

    const actorsHtml = (activeChip === 'all' && cachedSections.actors?.length) ? `
      <div class="section-header"><h2>🎭 Popular Stars &amp; Actors</h2></div>
      <div class="media-row">${cachedSections.actors.map(actorCardHtml).join('')}</div>
    ` : '';

    secHost.innerHTML = shelves.map((s, idx) => `
      <div class="section-header">
        <h2>${esc(s.title)}</h2>
        <button class="pill-btn sm" data-see="${idx}">See All (${s.items.length})</button>
      </div>
      <div class="media-row">${s.items.map(mediaCardHtml).join('')}</div>
      ${idx === 0 ? ottAndStudioHtml : ''}
    `).join('') + actorsHtml;

    bindCardClicks(secHost, itemsMap);
    bindBrandAndActorClicks(secHost);
    secHost.querySelectorAll('[data-see]').forEach((btn) => {
      btn.onclick = () => showGridPopup(shelves[Number(btn.dataset.see)].title, shelves[Number(btn.dataset.see)].items);
    });
  }

  paintSections();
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
  return playSpecificEpisode(item, item.targetSeason || 1, item.targetEpisode || 1, [], item.seasons || []);
}

function openTrailerModal(title, ytKey) {
  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');
  body.innerHTML = `
    <h3 style="margin:0 0 12px">🎬 Official Trailer — ${esc(title)}</h3>
    <div style="position:relative;padding-top:56.25%;background:#000;border-radius:12px;overflow:hidden">
      <webview src="https://www.youtube.com/embed/${esc(ytKey)}?autoplay=1" style="position:absolute;inset:0;width:100%;height:100%"></webview>
    </div>
  `;
  modal.classList.remove('hidden');
}

export async function openMediaDetail(item) {
  document.getElementById('genericModal')?.classList.add('hidden');
  const tc = document.getElementById('tabContent');
  const dp = document.getElementById('detailPage');
  tc?.classList.add('hidden');
  dp.classList.remove('hidden');
  document.getElementById('mainViewport').scrollTop = 0;

  if (item.hotMediaId || String(item.id).startsWith('hot_')) {
    return openHotDetail(item, dp);
  }

  const isSeries = item.media_type === 'tv' || (!item.title && !!item.name);
  const title = item.title || item.name || 'Media Detail';
  setAmbientAccent(title);
  dp.innerHTML = `
    <div style="margin-bottom:12px"><button class="pill-btn" id="detailBackBtn">← Back</button></div>
    <div class="panel-box" style="padding:40px;text-align:center;color:var(--muted)">⏳ Loading Cinemascope details for ${esc(title)}...</div>
  `;
  dp.querySelector('#detailBackBtn').onclick = closeDetailPage;

  try {
    const [det, recs] = await Promise.all([
      tmdbGet(`${isSeries ? 'tv' : 'movie'}/${item.id}`, { append_to_response: 'credits,videos,images' }),
      tmdbGet(`${isSeries ? 'tv' : 'movie'}/${item.id}/recommendations`, { page: 1 }).catch(() => ({ results: [] })),
    ]);

    const merged = { ...item, ...det, media_type: isSeries ? 'tv' : 'movie' };
    const genres = (det.genres || []).map((g) => g.name).join(' • ');
    const cast = (det.credits?.cast || []).slice(0, 12);
    const seasons = (det.seasons || []).filter((s) => s.season_number > 0);
    const recList = recs.results || [];
    const saved = isInWatchlist(merged.id);
    const trailer = (det.videos?.results || []).find((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'));
    const enLogo = (det.images?.logos || []).find((l) => l.iso_639_1 === 'en' || !l.iso_639_1);
    const bgUrl = imgUrl(det.backdrop_path || item.backdrop_path || det.poster_path, true);
    const posterUrl = imgUrl(det.poster_path || item.poster_path);

    dp.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <button class="pill-btn" id="detailBackBtn">← Back to Browse</button>
        <span class="hero-tag" style="margin:0">${isSeries ? 'TV SERIES' : 'FEATURE FILM'} • TMDB #${merged.id}</span>
      </div>

      <div class="detail-hero">
        <img class="detail-hero-bg" src="${esc(bgUrl)}" alt="" />
        <div class="detail-hero-shade">
          <img class="detail-poster" src="${esc(posterUrl)}" />
          <div style="flex:1;min-width:280px">
            <span class="hero-tag">★ ${Number(det.vote_average || 0).toFixed(1)} • ${esc(String(det.release_date || det.first_air_date || '').slice(0, 4))} ${det.runtime ? `• ${det.runtime}m` : ''}</span>
            ${enLogo?.file_path ? `<img class="detail-logo-img" src="${esc(imgUrl(enLogo.file_path))}" alt="${esc(det.title || det.name || title)}" />` : `<h1 style="margin:6px 0;font-size:32px">${esc(det.title || det.name || title)}</h1>`}
            <div style="font-size:13px;color:var(--cyan);margin-bottom:10px;font-weight:600">${esc(genres)}</div>
            <p style="font-size:14px;line-height:1.55;color:#E2E8F0;max-width:740px">${esc(det.overview || '')}</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
              <button class="primary-btn" id="detPlayBtn">▶ Watch Now (Auto Extract)</button>
              ${trailer ? `<button class="secondary-btn" id="detTrailerBtn">🎬 Watch Trailer</button>` : ''}
              <button class="secondary-btn" id="detWlBtn">${saved ? '✓ In Watchlist' : '+ Watchlist'}</button>
              <button class="pill-btn gold" id="detPartyBtn">🍿 Watch Party / 📱 QR</button>
            </div>
          </div>
        </div>
      </div>

      ${isSeries && seasons.length ? `
        <div class="panel-box">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:10px">
            <h3 style="margin:0">📺 Seasons &amp; Episodes</h3>
            <select id="detSeasonSelect" class="select-sm" style="padding:7px 12px;font-size:13px">
              ${seasons.map((s) => `<option value="${s.season_number}">Season ${s.season_number} (${s.episode_count || ''} Ep)</option>`).join('')}
            </select>
          </div>
          <div id="detEpisodesHost" class="ep-rich-grid"></div>
        </div>
      ` : ''}

      ${cast.length ? `
        <div class="panel-box">
          <h3 style="margin:0 0 10px">🎭 Top Cast (Click Actor for Filmography)</h3>
          <div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:6px">
            ${cast.map((c) => `
              <div class="cast-pill" data-actor="${c.id}" data-aname="${esc(c.name)}">
                <img src="${esc(imgUrl(c.profile_path))}" style="width:74px;height:74px;object-fit:cover;border-radius:50%;border:1px solid var(--border);background:#1E293B" onerror="this.style.opacity=0.2" />
                <div style="font-weight:700;font-size:11.5px;margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.name)}</div>
                <div style="font-size:10px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.character || '')}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div id="detCommentsSection"></div>

      ${recList.length ? `
        <div style="margin-top:18px">
          <div class="section-header"><h2>✨ Similar &amp; Recommended</h2></div>
          <div class="media-row" id="detRecRow">${recList.slice(0, 14).map(mediaCardHtml).join('')}</div>
        </div>
      ` : ''}
    `;

    dp.querySelector('#detailBackBtn').onclick = closeDetailPage;
    dp.querySelector('#detPlayBtn').onclick = () => playSpecificEpisode(merged, item.targetSeason || 1, item.targetEpisode || 1, [], seasons);
    dp.querySelector('#detTrailerBtn')?.addEventListener('click', () => openTrailerModal(merged.title || merged.name, trailer.key));

    const wlBtn = dp.querySelector('#detWlBtn');
    wlBtn.onclick = async () => {
      await toggleWatchlist(merged);
      wlBtn.textContent = isInWatchlist(merged.id) ? '✓ In Watchlist' : '+ Watchlist';
    };

    dp.querySelector('#detPartyBtn').onclick = () => {
      openSyncAndPartyModal({
        activeMedia: merged,
        season: Number(dp.querySelector('#detSeasonSelect')?.value || 1),
        episode: 1,
        onJoinedRoom: (room, isHost) => {
          playSpecificEpisode(merged, room.seasonNumber || 1, room.episodeNumber || 1, [], seasons);
          startWatchPartySync({
            roomCode: room.roomCode,
            isHost,
            getVideoState: () => {
              const v = document.getElementById('mainVideo');
              return { currentTime: v?.currentTime || 0, playing: v ? !v.paused : true, season: room.seasonNumber || 1, episode: room.episodeNumber || 1 };
            },
            onGuestSync: (rm) => {
              const v = document.getElementById('mainVideo');
              if (!v) return;
              const target = (rm.positionMs || 0) / 1000;
              if (Math.abs(v.currentTime - target) > 3.5) v.currentTime = target;
              if (rm.isPlaying && v.paused) v.play().catch(() => {});
              else if (!rm.isPlaying && !v.paused) v.pause();
            },
          });
        },
      });
    };

    dp.querySelectorAll('[data-actor]').forEach((el) => {
      el.onclick = () => openActorDetailPage(el.dataset.actor, el.dataset.aname);
    });

    if (isSeries && seasons.length) {
      const sSel = dp.querySelector('#detSeasonSelect');
      const loadSeason = async (sNum) => {
        const epHost = dp.querySelector('#detEpisodesHost');
        epHost.innerHTML = `<span style="color:var(--muted)">⏳ Loading Season ${sNum} episodes...</span>`;
        try {
          const sd = await tmdbGet(`tv/${merged.id}/season/${sNum}`);
          const eps = sd.episodes || [];
          epHost.innerHTML = eps.map((ep) => `
            <div class="ep-rich-card" data-ep="${ep.episode_number}">
              ${ep.still_path ? `<img class="ep-still" loading="lazy" src="${esc(imgUrl(ep.still_path))}" />` : ''}
              <div class="ep-body">
                <div style="font-size:11px;color:var(--cyan);font-weight:700">EP ${ep.episode_number}${ep.runtime ? ` • ${ep.runtime}m` : ''}</div>
                <div style="font-weight:700;font-size:13px;margin:2px 0">${esc(ep.name || `Episode ${ep.episode_number}`)}</div>
                <div style="font-size:11.5px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(ep.overview || '')}</div>
              </div>
            </div>
          `).join('');
          epHost.querySelectorAll('[data-ep]').forEach((b) => {
            b.onclick = () => playSpecificEpisode(merged, sNum, Number(b.dataset.ep), eps, seasons);
          });
        } catch {
          epHost.innerHTML = `<span style="color:var(--muted)">Could not load episode list</span>`;
        }
      };
      sSel.onchange = () => loadSeason(Number(sSel.value));
      loadSeason(Number(sSel.value));
    }

    if (recList.length) {
      bindCardClicks(dp.querySelector('#detRecRow'), new Map(recList.map((r) => [String(r.id), { ...r, media_type: isSeries ? 'tv' : 'movie' }])));
    }
    loadCommentsBlock(dp.querySelector('#detCommentsSection'), merged.id);
  } catch (err) {
    dp.innerHTML = `
      <button class="pill-btn" id="detailBackBtn">← Back</button>
      <div class="panel-box" style="margin-top:14px">Failed loading detail: ${esc(err.message)}</div>
    `;
    dp.querySelector('#detailBackBtn').onclick = closeDetailPage;
  }
}

export async function playSpecificEpisode(item, season = 1, episode = 1, episodes = [], seasons = []) {
  const isSeries = item.media_type === 'tv' || !!item.hotMediaId || (!item.title && !!item.name);
  const title = item.title || item.name || 'CinemaX Stream';
  const year = String(item.release_date || item.first_air_date || '').slice(0, 4);
  const searchTitle = year && !title.includes(year) ? `${title} (${year})` : title;

  let curSeasons = seasons || item.seasons || [];
  let curEpisodes = episodes || [];
  if (isSeries && !item.hotMediaId && (!curSeasons.length || !curEpisodes.length)) {
    try {
      const [tvDet, sDet] = await Promise.all([
        curSeasons.length ? Promise.resolve({ seasons: curSeasons }) : tmdbGet(`tv/${item.id}`),
        curEpisodes.length ? Promise.resolve({ episodes: curEpisodes }) : tmdbGet(`tv/${item.id}/season/${season}`),
      ]);
      curSeasons = (tvDet?.seasons || []).filter((s) => s.season_number > 0);
      curEpisodes = sDet?.episodes || [];
    } catch { /* Non-fatal */ }
  }

  await openVodPlayer({
    title,
    meta: isSeries ? `Season ${season} • Episode ${episode}` : 'Feature Film',
    streams: [],
    embeds: [],
    item,
    subCtx: { tmdbId: item.id, isSeries, season, episode },
    seasons: curSeasons,
    currentSeason: season,
    episodes: curEpisodes,
    currentEpIndex: Math.max(0, episode - 1),
    onSelectEpisode: (idx, sOverride) => playSpecificEpisode(item, sOverride || season, (curEpisodes[idx]?.episode_number || idx + 1), curEpisodes, curSeasons),
    onSelectSeasonEpisode: async (nextSeason, nextEp) => {
      let nextEps = [];
      try {
        const sDet = await tmdbGet(`tv/${item.id}/season/${nextSeason}`);
        nextEps = sDet?.episodes || [];
      } catch { /* Ignore */ }
      playSpecificEpisode(item, nextSeason, nextEp, nextEps, curSeasons);
    },
    extracting: true,
  });

  try {
    const res = await resolveMediaStreams({
      tmdbId: item.id,
      isSeries,
      season,
      episode,
      mediaTitle: searchTitle,
      hotMediaId: item.hotMediaId || null,
      onProgress: (prog) => {
        updateVodStreamsLive(prog);
      },
    });
    await updateVodStreamsLive({
      direct: res.direct,
      embeds: res.embeds,
      done: true,
    });
  } catch (err) {
    toast(err.message);
  }
}

async function openHotDetail(item, dp) {
  const hotId = item.hotMediaId || item.id;
  try {
    const d = await seriesGet('detail', { id: hotId });
    const m = d.media || item;
    const seasons = d.seasons || [];
    const bgUrl = imgUrl(m.backdrop || m.poster || item.poster_path, true);
    dp.innerHTML = `
      <div style="margin-bottom:12px"><button class="pill-btn" id="detailBackBtn">← Back</button></div>
      <div class="detail-hero">
        <img class="detail-hero-bg" src="${esc(bgUrl)}" alt="" />
        <div class="detail-hero-shade">
          <img class="detail-poster" src="${esc(imgUrl(m.poster || item.poster_path))}" />
          <div style="flex:1;min-width:280px">
            <span class="hero-tag">🔥 HOT SERIES • ${esc(m.studioName || 'Exclusive')}</span>
            <h1 style="margin:6px 0">${esc(m.title)}</h1>
            <p style="font-size:14px;color:#CBD5E1">${esc(m.overview || 'Uncensored streaming series.')}</p>
            <button class="primary-btn" id="hotPlayFirstBtn" style="margin-top:10px">▶ Watch Episode 1</button>
          </div>
        </div>
      </div>
      <div class="panel-box" id="hotSeasonsBox">
        ${seasons.map((s) => `
          <h4 style="margin:12px 0 8px">Season ${s.seasonNumber}</h4>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${(s.episodes || []).map((e) => `
              <button class="pill-btn sm" data-hs="${s.seasonNumber}" data-he="${e.episodeNumber}">▶ E${e.episodeNumber}: ${esc(e.title || '')}</button>
            `).join('')}
          </div>
        `).join('')}
      </div>
    `;
    dp.querySelector('#detailBackBtn').onclick = closeDetailPage;
    const hotItem = { ...m, hotMediaId: hotId, media_type: 'tv' };
    const hotEps = (seasons[0]?.episodes || []).map((e) => ({ episode_number: e.episodeNumber, name: e.title || `Episode ${e.episodeNumber}` }));
    const hotSeasons = seasons.map((s) => ({ season_number: s.seasonNumber, episode_count: (s.episodes || []).length }));
    dp.querySelector('#hotPlayFirstBtn').onclick = () => playSpecificEpisode(hotItem, seasons[0]?.seasonNumber || 1, 1, hotEps, hotSeasons);
    dp.querySelectorAll('[data-he]').forEach((b) => {
      b.onclick = () => {
        const sNum = Number(b.dataset.hs);
        const sObj = seasons.find((s) => Number(s.seasonNumber) === sNum);
        const sEps = (sObj?.episodes || []).map((e) => ({ episode_number: e.episodeNumber, name: e.title || `Episode ${e.episodeNumber}` }));
        playSpecificEpisode(hotItem, sNum, Number(b.dataset.he), sEps, hotSeasons);
      };
    });
  } catch (err) {
    dp.innerHTML = `<button class="pill-btn" id="detailBackBtn">← Back</button><div class="panel-box" style="margin-top:12px">Failed: ${esc(err.message)}</div>`;
    dp.querySelector('#detailBackBtn').onclick = closeDetailPage;
  }
}

async function loadCommentsBlock(host, tmdbId) {
  if (!host || !tmdbId || Number.isNaN(Number(tmdbId))) return;
  try {
    const r = await userApi(`media/${tmdbId}/comments`, 'GET');
    const cmts = r.comments || [];
    host.innerHTML = `
      <div class="panel-box">
        <h3 style="margin:0 0 10px">💬 Community Reviews (${cmts.length}) • ${r.avgRating ? `★ ${r.avgRating}` : 'Be first to review'}</h3>
        <div style="display:flex;gap:8px;margin-bottom:10px">
          <input id="cmtInput" class="field-input" placeholder="${state.token ? 'Write a comment or review...' : 'Sign in to leave a review'}" />
          <select id="cmtRate" class="select-sm">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${n}★</option>`).join('')}</select>
          <button id="cmtSendBtn" class="pill-btn crimson">Post</button>
        </div>
        ${cmts.slice(0, 8).map((c) => `
          <div style="border-top:1px solid var(--border);padding:8px 0;font-size:12.5px">
            <b>${esc(c.userName)}</b> <span style="color:var(--gold)">★${c.rating}</span>
            <div style="color:#CBD5E1;margin-top:2px">${esc(c.comment)}</div>
          </div>
        `).join('')}
      </div>
    `;
    host.querySelector('#cmtSendBtn').onclick = async () => {
      if (!state.token) return toast('Please sign in first');
      const txt = host.querySelector('#cmtInput').value.trim();
      const rating = Number(host.querySelector('#cmtRate').value || 5);
      if (!txt) return;
      await userApi(`media/${tmdbId}/comments`, 'POST', { comment: txt, rating });
      toast('Comment posted!');
      loadCommentsBlock(host, tmdbId);
    };
  } catch { /* Ignore */ }
}

export async function renderExploreTab(host) {
  closeDetailPage();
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

  const run = async () => {
    const type = host.querySelector('#expType').value;
    const genre = host.querySelector('#expGenre').value;
    const lang = host.querySelector('#expLang').value;
    const gridHost = host.querySelector('#exploreGridHost');
    gridHost.innerHTML = skeletonHtml();
    try {
      const q = { sort_by: 'popularity.desc', page: 1 };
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
  host.querySelector('#expRunBtn').onclick = run;
  run();
}

export function renderWatchlistTab(host) {
  closeDetailPage();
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
