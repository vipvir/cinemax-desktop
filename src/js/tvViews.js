import { countryToFlag, esc, imgUrl, state, tmdbGet } from './api.js';
import { bindCardClicks, closeDetailPage, mediaCardHtml, openMediaDetail, quickPlayItem } from './home.js';
import { actorCardHtml, bindBrandAndActorClicks } from './hubs.js';
import { openLiveChannelWatch } from './player.js';
import { setLivingWallpaper } from './tvNav.js';

const TV_KEYS = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G',
  'H', 'I', 'J', 'K', 'L', 'M', 'N',
  'O', 'P', 'Q', 'R', 'S', 'T', 'U',
  'V', 'W', 'X', 'Y', 'Z', '0', '1',
  '2', '3', '4', '5', '6', '7', '8',
  '9', 'SPACE', '⌫', 'CLEAR',
];

const MOVIE_GENRES = [
  { key: 'popular', label: '🔥 Trending' },
  { key: '28', label: '💥 Action' },
  { key: '878', label: '🚀 Sci-Fi' },
  { key: '53', label: '🕵️ Thriller' },
  { key: '27', label: '👻 Horror' },
  { key: '35', label: '😂 Comedy' },
  { key: '10749', label: '❤️ Romance' },
  { key: '16', label: '🎨 Animation' },
  { key: 'hi', label: '🇮🇳 Hindi' },
  { key: 'bn', label: '🇧🇩 Bengali' },
];

const SERIES_GENRES = [
  { key: 'popular', label: '🔥 Trending' },
  { key: '10759', label: '⚔️ Action & Adv' },
  { key: '18', label: '🎭 Drama' },
  { key: '10765', label: '🛸 Sci-Fi & Fantasy' },
  { key: '9648', label: '🔎 Mystery' },
  { key: '35', label: '😂 Comedy' },
  { key: 'ko', label: '🇰🇷 K-Drama' },
  { key: 'ja', label: '🎌 Anime' },
];

export async function renderTvSearchTab(host) {
  closeDetailPage();
  let query = '';
  let timer = null;

  host.innerHTML = `
    <div class="section-header" style="margin-top:0"><h2>🔍 Smart TV Search Stage</h2></div>
    <div class="tv-search-layout">
      <div class="tv-kbd-panel">
        <input id="tvSearchInput" class="field-input tv-focusable" placeholder="Type title, actor, or live channel..." autocomplete="off" />
        <div class="tv-kbd-grid">
          ${TV_KEYS.map((k) => `<button class="tv-key-btn tv-focusable" data-tvk="${k}">${k === 'SPACE' ? '␣' : k}</button>`).join('')}
        </div>
      </div>

      <div id="tvSearchResultsHost">
        <div class="panel-box" style="color:var(--muted)">
          Type using your physical keyboard or click/D-pad keys on the left TV keyboard to search Movies, Series, Actors, and Live TV channels live!
        </div>
      </div>
    </div>
  `;

  const inp = host.querySelector('#tvSearchInput');
  const resHost = host.querySelector('#tvSearchResultsHost');

  const run = async (q) => {
    const clean = q.trim();
    if (!clean) {
      resHost.innerHTML = `<div class="panel-box" style="color:var(--muted)">Enter a search query on the left to explore CinemaX TV...</div>`;
      return;
    }
    resHost.innerHTML = `<div class="panel-box">⏳ Searching "${esc(clean)}" across CinemaX...</div>`;

    const qLow = clean.toLowerCase();
    const liveHits = (state.cachedLiveChannels || [])
      .filter((c) => `${c.title} ${c.category} ${c.country}`.toLowerCase().includes(qLow))
      .slice(0, 12);

    try {
      const r = await tmdbGet('search/multi', { query: clean, page: 1, include_adult: false });
      const all = r.results || [];
      const media = all.filter((x) => x.media_type === 'movie' || x.media_type === 'tv');
      const actors = all.filter((x) => x.media_type === 'person' && x.profile_path);
      const map = new Map(media.map((i) => [String(i.id), i]));

      resHost.innerHTML = `
        ${liveHits.length ? `
          <div class="section-header" style="margin-top:0"><h3>📡 Live TV Channels (${liveHits.length})</h3></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
            ${liveHits.map((c, idx) => `
              <button class="pill-btn tv-focusable" data-tvsl="${idx}">
                ${countryToFlag(c.country)} ${esc(c.title)} • 🔴 LIVE
              </button>
            `).join('')}
          </div>
        ` : ''}
        ${actors.length ? `
          <div class="section-header"><h3>🎭 Stars &amp; Actors (${actors.length})</h3></div>
          <div class="tv-row-track">${actors.map(actorCardHtml).join('')}</div>
        ` : ''}
        <div class="section-header"><h3>🎬 Movies &amp; TV Series (${media.length})</h3></div>
        ${media.length ? `<div class="media-grid">${media.map(mediaCardHtml).join('')}</div>` : `<div class="panel-box" style="color:var(--muted)">No TMDB matches for "${esc(clean)}".</div>`}
      `;
      bindCardClicks(resHost, map);
      bindBrandAndActorClicks(resHost);
      resHost.querySelectorAll('[data-tvsl]').forEach((b) => {
        b.onclick = () => {
          const ch = liveHits[Number(b.dataset.tvsl)];
          if (ch) openLiveChannelWatch(ch, (n) => openLiveChannelWatch(n, null, state.cachedLiveChannels), state.cachedLiveChannels);
        };
      });
    } catch (err) {
      resHost.innerHTML = `<div class="panel-box">${esc(err.message)}</div>`;
    }
  };

  const scheduleRun = () => {
    clearTimeout(timer);
    timer = setTimeout(() => run(inp.value), 260);
  };

  inp.oninput = scheduleRun;
  host.querySelectorAll('[data-tvk]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.tvk;
      if (k === 'CLEAR') inp.value = '';
      else if (k === '⌫') inp.value = inp.value.slice(0, -1);
      else if (k === 'SPACE') inp.value += ' ';
      else inp.value += k.toLowerCase();
      query = inp.value;
      scheduleRun();
    };
  });
  inp.focus({ preventScroll: true });
}

export async function renderTvCatalogTab(host, type = 'movie') {
  closeDetailPage();
  const genres = type === 'movie' ? MOVIE_GENRES : SERIES_GENRES;
  let activeKey = 'popular';

  host.innerHTML = `
    <div id="catHero" class="tv-hero-billboard" style="min-height:330px"></div>
    <div class="chips-row" id="catChips"></div>
    <div id="catGridHost"><div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(5)}</div></div>
  `;

  const paintChips = () => {
    const ch = host.querySelector('#catChips');
    ch.innerHTML = genres.map((g) => `
      <button class="pill-btn tv-focusable ${activeKey === g.key ? 'active' : ''}" data-cg="${g.key}">${g.label}</button>
    `).join('');
    ch.querySelectorAll('button').forEach((b) => {
      b.onclick = () => { activeKey = b.dataset.cg; paintChips(); loadCatalog(); };
    });
  };

  const loadCatalog = async () => {
    const gh = host.querySelector('#catGridHost');
    const hero = host.querySelector('#catHero');
    gh.innerHTML = `<div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(5)}</div>`;
    try {
      let data;
      if (activeKey === 'popular') {
        data = await tmdbGet(`${type}/popular`, { page: 1 });
      } else if (/^\d+$/.test(activeKey)) {
        data = await tmdbGet(`discover/${type}`, { with_genres: activeKey, sort_by: 'popularity.desc', page: 1 });
      } else {
        data = await tmdbGet(`discover/${type}`, { with_original_language: activeKey, sort_by: 'popularity.desc', page: 1 });
      }
      const list = (data.results || []).map((x) => ({ ...x, media_type: type }));
      const map = new Map(list.map((i) => [String(i.id), i]));
      const spot = list[0];
      if (spot && hero) {
        const bg = imgUrl(spot.backdrop_path || spot.poster_path, true);
        setLivingWallpaper(bg);
        hero.innerHTML = `
          <img class="hero-bg" src="${esc(bg)}" alt="" />
          <div class="hero-gradient">
            <div class="hero-info">
              <span class="hero-tag">${type === 'movie' ? '🎬 MOVIE SPOTLIGHT' : '📺 SERIES SPOTLIGHT'} • ★ ${Number(spot.vote_average || 0).toFixed(1)}</span>
              <h1>${esc(spot.title || spot.name)}</h1>
              <p>${esc(spot.overview || '')}</p>
              <div class="hero-actions">
                <button class="primary-btn tv-focusable" id="catHeroWatch">▶ Watch Now</button>
                <button class="secondary-btn tv-focusable" id="catHeroInfo">ℹ Full Details</button>
              </div>
            </div>
          </div>
        `;
        hero.querySelector('#catHeroWatch').onclick = () => quickPlayItem(spot);
        hero.querySelector('#catHeroInfo').onclick = () => openMediaDetail(spot);
      }

      gh.innerHTML = `
        <div class="section-header" style="margin-top:8px"><h2>${esc(genres.find((g) => g.key === activeKey)?.label || '')} (${list.length})</h2></div>
        <div class="media-grid">${list.map(mediaCardHtml).join('')}</div>
      `;
      bindCardClicks(gh, map);
    } catch (err) {
      gh.innerHTML = `<div class="panel-box">${esc(err.message)}</div>`;
    }
  };

  paintChips();
  loadCatalog();
}
