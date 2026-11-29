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
import { bindLivingWallpapers, setLivingWallpaper } from './tvNav.js';

let cachedSections = null;
let heroTimer = null;
let activeChip = 'all';

const QUICK_CHIPS = [
  { key: 'all', label: '✨ For You' },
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

/**
 * Google TV / Apple TV 16:9 Widescreen Card (supports D-Pad focus, living wallpaper & progress bar).
 */
export function mediaCardHtml(item) {
  const title = item.title || item.name || item.original_title || 'Untitled';
  const art = imgUrl(item.backdrop_path || item.poster_path || item.posterUrl);
  const bg = imgUrl(item.backdrop_path || item.poster_path || item.posterUrl, true);
  const score = Number(item.vote_average || 0);
  const year = String(item.release_date || item.first_air_date || '').slice(0, 4);
  const type = (item.media_type === 'tv' || (!item.title && item.name) || item.hotMediaId) ? 'SERIES' : 'MOVIE';
  const pct = (item.durationSec > 0 && item.progressSec > 0)
    ? Math.min(100, Math.round((item.progressSec / item.durationSec) * 100))
    : 0;

  return `
    <div class="tv-card-wide tv-focusable" tabindex="0" data-mid="${esc(item.id)}" data-bg="${esc(bg)}" data-mtype="${esc(item.media_type || (type === 'SERIES' ? 'tv' : 'movie'))}" data-hot="${esc(item.hotMediaId || '')}">
      <img class="tv-wide-img" loading="lazy" src="${esc(art)}" onerror="this.style.opacity=0.2" />
      <div class="tv-wide-overlay">
        <div class="tv-wide-top">
          <span class="card-badge">${item.hotMediaId ? '🔥 HOT' : type}</span>
          ${score > 0 ? `<span class="card-rating">★ ${score.toFixed(1)}</span>` : ''}
        </div>
        <div>
          <div class="tv-wide-title">${esc(title)}</div>
          <div class="tv-wide-meta">${esc(year || '4K HDR')} • ${item.hotMediaId ? esc(item.studioName || 'Exclusive') : 'Direct Stream'}</div>
        </div>
      </div>
      ${pct > 0 ? `<div class="tv-progress-strip"><div style="width:${pct}%"></div></div>` : ''}
    </div>
  `;
}

export function top10CardHtml(item, rank) {
  const title = item.title || item.name || 'Trending';
  const poster = imgUrl(item.poster_path || item.posterUrl || item.backdrop_path);
  const bg = imgUrl(item.backdrop_path || item.poster_path, true);
  return `
    <div class="tv-top10-card tv-focusable" tabindex="0" data-mid="${esc(item.id)}" data-bg="${esc(bg)}">
      <div class="tv-top10-num">${rank}</div>
      <div class="tv-top10-poster-wrap">
        <img loading="lazy" src="${esc(poster)}" alt="${esc(title)}" onerror="this.style.opacity=0.2" />
      </div>
    </div>
  `;
}

export function bindCardClicks(container, itemsById) {
  bindLivingWallpapers(container);
  container.querySelectorAll('[data-mid]').forEach((card) => {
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
    setLivingWallpaper(bg);
    host.innerHTML = `
      <img class="hero-bg" src="${esc(bg)}" alt="" />
      <div class="hero-gradient">
        <div class="hero-info">
          <span class="hero-tag">★ ${Number(it.vote_average || 8.0).toFixed(1)} • ${esc(String(it.release_date || it.first_air_date || '').slice(0, 4) || '2026')} • ${(it.media_type === 'tv' || !it.title) ? 'TV SPOTLIGHT' : '4K CINEMA'}</span>
          <h1>${esc(title)}</h1>
          <p>${esc(it.overview || 'Stream in crisp 4K / 1080p HDR with multi-server direct extraction.')}</p>
          <div class="hero-actions">
            <button class="primary-btn tv-focusable" id="heroWatchAction">▶ Watch Now</button>
            <button class="secondary-btn tv-focusable" id="heroInfoAction">ℹ Full Details</button>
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
  }, 6200);
}

function skeletonHtml() {
  return `<div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(5)}</div>`;
}

export async function renderHomeTab(host) {
  closeDetailPage();
  host.innerHTML = `
    <div id="homeHero" class="tv-hero-billboard"></div>
    <div class="chips-row" id="homeChips"></div>
    <div id="homeSections">${skeletonHtml()}${skeletonHtml()}</div>
  `;

  const renderChips = () => {
    const chHost = host.querySelector('#homeChips');
    chHost.innerHTML = QUICK_CHIPS.map((c) => `
      <button class="pill-btn tv-focusable ${activeChip === c.key ? 'active' : ''}" data-ck="${c.key}">${c.label}</button>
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
      host.querySelector('#homeSections').innerHTML = `<div class="panel-box">⚠ Failed to load TV catalog: ${esc(err.message)} <button class="pill-btn sm" id="retryHomeBtn">↻ Retry</button></div>`;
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
      shelves.push({ title: '🎟 Now Playing in Theaters', items: cachedSections.nowPlaying });
      shelves.push({ title: '🎬 Popular Movies', items: cachedSections.popularMovies });
      shelves.push({ title: '🏆 Top Rated Classics', items: cachedSections.topRated });
    }
    if (activeChip === 'all' || activeChip === 'series') {
      shelves.push({ title: '📺 Binge-Worthy TV Series', items: cachedSections.popularTv });
    }
    if (activeChip === 'all' || activeChip === 'korean') {
      shelves.push({ title: '🇰🇷 Trending K-Drama', items: cachedSections.kDrama });
    }
    if (activeChip === 'all' || activeChip === 'bollywood') {
      shelves.push({ title: '🇮🇳 Bollywood Blockbusters', items: cachedSections.bollywood });
    }
    if (activeChip === 'all' || activeChip === 'anime') {
      shelves.push({ title: '🎌 Top Anime Picks', items: cachedSections.anime });
    }

    cachedSections.trending.forEach((it) => itemsMap.set(String(it.id), it));
    shelves.forEach((s) => s.items.forEach((it) => itemsMap.set(String(it.id), it)));

    const heroPool = (activeChip === 'asian' && cachedSections.asianHot.length)
      ? cachedSections.asianHot.slice(0, 8)
      : cachedSections.trending.slice(0, 8);
    renderHeroBanner(host.querySelector('#homeHero'), heroPool, (it) => quickPlayItem(it), (it) => openMediaDetail(it));

    const top10Html = (activeChip === 'all' && cachedSections.trending.length >= 3) ? `
      <div class="section-header"><h2>🔥 Top 10 Trending on CinemaX TV</h2></div>
      <div class="tv-row-track">${cachedSections.trending.slice(0, 10).map((it, i) => top10CardHtml(it, i + 1)).join('')}</div>
    ` : '';

    const ottHtml = activeChip === 'all' ? `
      <div class="section-header"><h2>📡 Streaming OTT Apps &amp; Studios</h2></div>
      <div class="brand-tiles-row">${OTT_PLATFORMS.slice(0, 6).concat(FILM_STUDIOS.slice(0, 4)).map((b) => brandTileHtml(b, true)).join('')}</div>
    ` : '';

    const actorsHtml = (activeChip === 'all' && cachedSections.actors?.length) ? `
      <div class="section-header"><h2>🎭 Popular Stars &amp; Directors</h2></div>
      <div class="tv-row-track">${cachedSections.actors.map(actorCardHtml).join('')}</div>
    ` : '';

    secHost.innerHTML = shelves.map((s, idx) => `
      <div class="section-header">
        <h2>${esc(s.title)}</h2>
        <button class="pill-btn sm tv-focusable" data-see="${idx}">See All (${s.items.length})</button>
      </div>
      <div class="tv-row-track">${s.items.map(mediaCardHtml).join('')}</div>
      ${idx === 0 ? top10Html + ottHtml : ''}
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
    <div style="position:relative;padding-top:56.25%;background:#000;border-radius:14px;overflow:hidden">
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
  if (item.backdrop_path || item.poster_path) setLivingWallpaper(item.backdrop_path || item.poster_path);

  dp.innerHTML = `
    <div style="margin-bottom:14px"><button class="pill-btn tv-focusable" id="detailBackBtn">← Back</button></div>
    <div class="panel-box" style="padding:40px;text-align:center;color:var(--muted)">⏳ Loading Smart TV stage for ${esc(title)}...</div>
  `;
  dp.querySelector('#detailBackBtn').onclick = closeDetailPage;

  try {
    const [det, recs] = await Promise.all([
      tmdbGet(`${isSeries ? 'tv' : 'movie'}/${item.id}`, { append_to_response: 'credits,videos,images' }),
      tmdbGet(`${isSeries ? 'tv' : 'movie'}/${item.id}/recommendations`, { page: 1 }).catch(() => ({ results: [] })),
    ]);

    const merged = { ...item, ...det, media_type: isSeries ? 'tv' : 'movie' };
    const genres = (det.genres || []).map((g) => g.name).join(' • ');
    const cast = (det.credits?.cast || []).slice(0, 14);
    const seasons = (det.seasons || []).filter((s) => s.season_number > 0);
    const recList = recs.results || [];
    const saved = isInWatchlist(merged.id);
    const trailer = (det.videos?.results || []).find((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'));
    const enLogo = (det.images?.logos || []).find((l) => l.iso_639_1 === 'en' || !l.iso_639_1);
    const bgUrl = imgUrl(det.backdrop_path || item.backdrop_path || det.poster_path, true);
    const posterUrl = imgUrl(det.poster_path || item.poster_path);
    setLivingWallpaper(bgUrl);

    dp.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <button class="pill-btn tv-focusable" id="detailBackBtn">← Back (Backspace)</button>
        <span class="hero-tag" style="margin:0">${isSeries ? 'TV SERIES' : '4K MOVIE'} • TMDB #${merged.id}</span>
      </div>

      <div class="detail-hero">
        <img class="detail-hero-bg" src="${esc(bgUrl)}" alt="" />
        <div class="detail-hero-shade">
          <img class="detail-poster" src="${esc(posterUrl)}" />
          <div style="flex:1;min-width:280px">
            <span class="hero-tag">★ ${Number(det.vote_average || 0).toFixed(1)} • ${esc(String(det.release_date || det.first_air_date || '').slice(0, 4))} ${det.runtime ? `• ${det.runtime}m` : ''}</span>
            ${enLogo?.file_path ? `<img class="detail-logo-img" src="${esc(imgUrl(enLogo.file_path))}" alt="${esc(det.title || det.name || title)}" />` : `<h1 style="margin:6px 0;font-size:36px">${esc(det.title || det.name || title)}</h1>`}
            <div style="font-size:13.5px;color:var(--cyan);margin-bottom:10px;font-weight:700">${esc(genres)}</div>
            <p style="font-size:14.5px;line-height:1.55;color:#E2E8F0;max-width:760px">${esc(det.overview || '')}</p>
            <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:18px">
              <button class="primary-btn tv-focusable" id="detPlayBtn">▶ Play Now</button>
              ${trailer ? `<button class="secondary-btn tv-focusable" id="detTrailerBtn">🎬 Trailer</button>` : ''}
              <button class="secondary-btn tv-focusable" id="detWlBtn">${saved ? '✓ Saved' : '+ Library'}</button>
              <button class="pill-btn gold tv-focusable" id="detPartyBtn">🍿 Watch Party / 📱 QR</button>
            </div>
          </div>
        </div>
      </div>

      ${isSeries && seasons.length ? `
        <div class="panel-box">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:10px">
            <h3 style="margin:0">📺 Seasons &amp; Episodes</h3>
            <select id="detSeasonSelect" class="select-sm tv-focusable" style="padding:7px 14px;font-size:13px">
              ${seasons.map((s) => `<option value="${s.season_number}">Season ${s.season_number} (${s.episode_count || ''} Ep)</option>`).join('')}
            </select>
          </div>
          <div id="detEpisodesHost" class="ep-rich-grid"></div>
        </div>
      ` : ''}

      ${cast.length ? `
        <div class="panel-box">
          <h3 style="margin:0 0 10px">🎭 Cast &amp; Stars</h3>
          <div class="tv-row-track" style="padding:6px 2px">
            ${cast.map((c) => `
              <div class="cast-pill tv-focusable" tabindex="0" data-actor="${c.id}" data-aname="${esc(c.name)}">
                <img src="${esc(imgUrl(c.profile_path))}" style="width:78px;height:78px;object-fit:cover;border-radius:50%;border:2px solid rgba(255,255,255,0.22);background:#1E293B" onerror="this.style.opacity=0.2" />
                <div style="font-weight:700;font-size:12px;margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.name)}</div>
                <div style="font-size:10.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.character || '')}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div id="detCommentsSection"></div>

      ${recList.length ? `
        <div class="section-header"><h2>✨ More Like This</h2></div>
        <div class="tv-row-track" id="detRecRow">${recList.slice(0, 14).map(mediaCardHtml).join('')}</div>
      ` : ''}
    `;

    dp.querySelector('#detailBackBtn').onclick = closeDetailPage;
    dp.querySelector('#detPlayBtn').onclick = () => playSpecificEpisode(merged, item.targetSeason || 1, item.targetEpisode || 1, [], seasons);
    dp.querySelector('#detTrailerBtn')?.addEventListener('click', () => openTrailerModal(merged.title || merged.name, trailer.key));

    const wlBtn = dp.querySelector('#detWlBtn');
    wlBtn.onclick = async () => {
      await toggleWatchlist(merged);
      wlBtn.textContent = isInWatchlist(merged.id) ? '✓ Saved' : '+ Library';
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
            <div class="ep-rich-card tv-focusable" tabindex="0" data-ep="${ep.episode_number}">
              ${ep.still_path ? `<img class="ep-still" loading="lazy" src="${esc(imgUrl(ep.still_path))}" />` : ''}
              <div class="ep-body">
                <div style="font-size:11px;color:var(--cyan);font-weight:800">EP ${ep.episode_number}${ep.runtime ? ` • ${ep.runtime}m` : ''}</div>
                <div style="font-weight:700;font-size:13.5px;margin:2px 0">${esc(ep.name || `Episode ${ep.episode_number}`)}</div>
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
    dp.querySelector('#detPlayBtn')?.focus({ preventScroll: true });
  } catch (err) {
    dp.innerHTML = `<button class="pill-btn" id="detailBackBtn">← Back</button><div class="panel-box" style="margin-top:14px">Failed: ${esc(err.message)}</div>`;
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
      onProgress: (prog) => updateVodStreamsLive(prog),
    });
    await updateVodStreamsLive({ direct: res.direct, embeds: res.embeds, done: true });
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
    setLivingWallpaper(bgUrl);
    dp.innerHTML = `
      <div style="margin-bottom:14px"><button class="pill-btn tv-focusable" id="detailBackBtn">← Back</button></div>
      <div class="detail-hero">
        <img class="detail-hero-bg" src="${esc(bgUrl)}" alt="" />
        <div class="detail-hero-shade">
          <img class="detail-poster" src="${esc(imgUrl(m.poster || item.poster_path))}" />
          <div style="flex:1;min-width:280px">
            <span class="hero-tag">🔥 HOT SERIES • ${esc(m.studioName || 'Exclusive')}</span>
            <h1 style="margin:6px 0;font-size:34px">${esc(m.title)}</h1>
            <p style="font-size:14px;color:#CBD5E1">${esc(m.overview || 'Uncensored streaming series.')}</p>
            <button class="primary-btn tv-focusable" id="hotPlayFirstBtn" style="margin-top:12px">▶ Watch Episode 1</button>
          </div>
        </div>
      </div>
      <div class="panel-box">
        ${seasons.map((s) => `
          <h4 style="margin:12px 0 8px">Season ${s.seasonNumber}</h4>
          <div style="display:flex;gap:9px;flex-wrap:wrap">
            ${(s.episodes || []).map((e) => `
              <button class="pill-btn tv-focusable" data-hs="${s.seasonNumber}" data-he="${e.episodeNumber}">▶ EP ${e.episodeNumber}: ${esc(e.title || '')}</button>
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
        <h3 style="margin:0 0 10px">💬 Reviews (${cmts.length}) • ${r.avgRating ? `★ ${r.avgRating}` : 'Rate & Review'}</h3>
        <div style="display:flex;gap:8px;margin-bottom:10px">
          <input id="cmtInput" class="field-input" placeholder="${state.token ? 'Write a comment...' : 'Sign in to review'}" />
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
  return renderWatchlistTab(host);
}

export function renderWatchlistTab(host) {
  closeDetailPage();
  const cw = state.continueWatch;
  const list = state.watchlist;
  const hist = state.history;
  const map = new Map([...cw, ...list, ...hist].map((i) => [String(i.id), i]));

  host.innerHTML = `
    ${cw.length ? `
      <div class="section-header" style="margin-top:0"><h2>▶ Continue Watching (${cw.length})</h2></div>
      <div class="tv-row-track">${cw.map(mediaCardHtml).join('')}</div>
    ` : ''}
    <div class="section-header"><h2>🔖 Saved TV Library (${list.length})</h2></div>
    ${list.length ? `<div class="media-grid">${list.map(mediaCardHtml).join('')}</div>` : `<div class="panel-box" style="color:var(--muted)">Your library is empty. Open any Movie or Series and click "+ Library".</div>`}
    <div class="section-header" style="margin-top:26px"><h2>🕒 Watch History (${hist.length})</h2></div>
    ${hist.length ? `<div class="media-grid">${hist.map(mediaCardHtml).join('')}</div>` : `<div class="panel-box" style="color:var(--muted)">No watch history yet.</div>`}
  `;
  bindCardClicks(host, map);
}
