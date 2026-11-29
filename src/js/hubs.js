import { esc, imgUrl, setAmbientAccent, tmdbGet } from './api.js';
import { bindCardClicks, closeDetailPage, mediaCardHtml, openMediaDetail } from './home.js';
import { bindLivingWallpapers, setLivingWallpaper } from './tvNav.js';

export const OTT_PLATFORMS = [
  { key: 'netflix', name: 'Netflix', kind: 'ott', networkId: 213, providerId: 8, region: 'US', bg: 'linear-gradient(135deg, rgba(229,9,20,0.45), rgba(15,23,42,0.85))', badge: 'Originals & 4K' },
  { key: 'apple', name: 'Apple TV+', kind: 'ott', networkId: 2552, providerId: 350, region: 'US', bg: 'linear-gradient(135deg, rgba(148,163,184,0.35), rgba(15,23,42,0.9))', badge: 'Apple Originals' },
  { key: 'prime', name: 'Prime Video', kind: 'ott', networkId: 1024, providerId: 9, region: 'US', bg: 'linear-gradient(135deg, rgba(0,168,225,0.45), rgba(15,23,42,0.88))', badge: 'Amazon Originals' },
  { key: 'disney', name: 'Disney+', kind: 'ott', networkId: 2739, providerId: 337, region: 'US', bg: 'linear-gradient(135deg, rgba(37,99,235,0.48), rgba(15,23,42,0.88))', badge: 'Disney / Star' },
  { key: 'max', name: 'Max / HBO', kind: 'ott', networkId: 49, providerId: 1899, region: 'US', bg: 'linear-gradient(135deg, rgba(124,58,237,0.48), rgba(15,23,42,0.88))', badge: 'HBO Series' },
  { key: 'hulu', name: 'Hulu', kind: 'ott', networkId: 453, providerId: 15, region: 'US', bg: 'linear-gradient(135deg, rgba(16,185,129,0.42), rgba(15,23,42,0.88))', badge: 'Streaming Hits' },
  { key: 'crunchy', name: 'Crunchyroll', kind: 'ott', networkId: null, providerId: 283, region: 'US', bg: 'linear-gradient(135deg, rgba(249,115,22,0.48), rgba(15,23,42,0.88))', badge: 'Top Anime' },
  { key: 'hotstar', name: 'JioHotstar / IN', kind: 'ott', networkId: 3919, providerId: 122, region: 'IN', bg: 'linear-gradient(135deg, rgba(14,165,233,0.45), rgba(15,23,42,0.88))', badge: 'India Specials' },
  { key: 'sonyliv', name: 'SonyLIV', kind: 'ott', networkId: 2813, providerId: 237, region: 'IN', bg: 'linear-gradient(135deg, rgba(234,179,8,0.38), rgba(15,23,42,0.88))', badge: 'Indian Web' },
  { key: 'zee5', name: 'ZEE5', kind: 'ott', networkId: 3290, providerId: 232, region: 'IN', bg: 'linear-gradient(135deg, rgba(168,85,247,0.42), rgba(15,23,42,0.88))', badge: 'Desi Originals' },
];

export const FILM_STUDIOS = [
  { key: 'marvel', name: 'Marvel Studios', kind: 'studio', companyId: 420, bg: 'linear-gradient(135deg, rgba(220,38,38,0.48), rgba(15,23,42,0.9))', badge: 'MCU Universe' },
  { key: 'dc', name: 'DC Studios', kind: 'studio', companyId: 9993, bg: 'linear-gradient(135deg, rgba(37,99,235,0.48), rgba(15,23,42,0.9))', badge: 'DC Heroes' },
  { key: 'a24', name: 'A24 Films', kind: 'studio', companyId: 41077, bg: 'linear-gradient(135deg, rgba(100,116,139,0.45), rgba(10,14,24,0.92))', badge: 'Indie Cinema' },
  { key: 'pixar', name: 'Pixar', kind: 'studio', companyId: 3, bg: 'linear-gradient(135deg, rgba(56,189,248,0.42), rgba(15,23,42,0.9))', badge: 'Animation' },
  { key: 'ghibli', name: 'Studio Ghibli', kind: 'studio', companyId: 10342, bg: 'linear-gradient(135deg, rgba(52,211,153,0.42), rgba(15,23,42,0.9))', badge: 'Japanese Classics' },
  { key: 'wb', name: 'Warner Bros.', kind: 'studio', companyId: 174, bg: 'linear-gradient(135deg, rgba(251,191,36,0.38), rgba(15,23,42,0.9))', badge: 'Blockbusters' },
  { key: 'sony', name: 'Sony Pictures', kind: 'studio', companyId: 34, bg: 'linear-gradient(135deg, rgba(99,102,241,0.42), rgba(15,23,42,0.9))', badge: 'Feature Films' },
  { key: 'yrf', name: 'Yash Raj Films', kind: 'studio', companyId: 1569, bg: 'linear-gradient(135deg, rgba(236,72,153,0.42), rgba(15,23,42,0.9))', badge: 'Bollywood Iconic' },
];

export function brandTileHtml(b, small = false) {
  return `
    <div class="brand-tile tv-focusable" tabindex="0" style="background:${b.bg};${small ? 'min-width:168px;padding:13px 15px' : ''}" data-brand="${esc(b.key)}">
      <div class="brand-tile-title">${esc(b.name)}</div>
      <div class="brand-tile-sub">${esc(b.badge)}</div>
    </div>
  `;
}

export function actorCardHtml(p) {
  const knownFor = (p.known_for || []).slice(0, 2).map((x) => x.title || x.name).filter(Boolean).join(', ');
  return `
    <div class="actor-card tv-focusable" tabindex="0" data-actor-id="${esc(p.id)}" data-actor-name="${esc(p.name)}" data-bg="${esc(p.profile_path || '')}">
      <img class="actor-avatar" loading="lazy" src="${esc(imgUrl(p.profile_path))}" onerror="this.style.opacity=0.2" />
      <div style="font-weight:700;font-size:13px;margin-top:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</div>
      <div style="font-size:11px;color:var(--muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(knownFor || p.known_for_department || 'Star')}</div>
    </div>
  `;
}

export function bindBrandAndActorClicks(container) {
  const allBrands = [...OTT_PLATFORMS, ...FILM_STUDIOS];
  container.querySelectorAll('[data-brand]').forEach((el) => {
    el.onclick = () => {
      const b = allBrands.find((x) => x.key === el.dataset.brand);
      if (b) openBrandUniverse(b);
    };
  });
  container.querySelectorAll('[data-actor-id]').forEach((el) => {
    el.onclick = () => openActorDetailPage(el.dataset.actorId, el.dataset.actorName);
  });
  bindLivingWallpapers(container);
}

export async function renderStudiosOttTab(host) {
  closeDetailPage();
  host.innerHTML = `
    <div class="section-header" style="margin-top:0"><h2>📡 Streaming OTT Platforms</h2></div>
    <div class="brand-tiles-grid" style="margin-bottom:26px">${OTT_PLATFORMS.map((b) => brandTileHtml(b)).join('')}</div>
    <div class="section-header"><h2>🏢 Major Film Studios &amp; Universes</h2></div>
    <div class="brand-tiles-grid">${FILM_STUDIOS.map((b) => brandTileHtml(b)).join('')}</div>
  `;
  bindBrandAndActorClicks(host);
}

export async function openBrandUniverse(brand) {
  document.getElementById('genericModal')?.classList.add('hidden');
  const tc = document.getElementById('tabContent');
  const dp = document.getElementById('detailPage');
  tc?.classList.add('hidden');
  dp.classList.remove('hidden');
  document.getElementById('mainViewport').scrollTop = 0;
  setAmbientAccent(brand.name);

  let mode = brand.kind === 'studio' ? 'movie' : 'all';

  const draw = async () => {
    dp.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <button class="pill-btn tv-focusable" id="brandBackBtn">← Back</button>
        ${brand.kind === 'ott' ? `
          <div style="display:flex;gap:8px">
            <button class="pill-btn tv-focusable ${mode === 'all' ? 'crimson' : ''}" data-bm="all">Movies + TV</button>
            <button class="pill-btn tv-focusable ${mode === 'movie' ? 'crimson' : ''}" data-bm="movie">Movies</button>
            <button class="pill-btn tv-focusable ${mode === 'tv' ? 'crimson' : ''}" data-bm="tv">Series</button>
          </div>
        ` : ''}
      </div>
      <div class="panel-box" style="background:${brand.bg};padding:26px">
        <span class="hero-tag">${esc(brand.badge)}</span>
        <h1 style="margin:6px 0 4px;font-size:32px">${esc(brand.name)}</h1>
        <div style="font-size:13px;color:#E2E8F0">Curated 4K Streaming Library &amp; Top Releases</div>
      </div>
      <div id="brandGridHost"><div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div></div>
    `;
    dp.querySelector('#brandBackBtn').onclick = closeDetailPage;
    dp.querySelectorAll('[data-bm]').forEach((b) => {
      b.onclick = () => { mode = b.dataset.bm; draw(); };
    });

    try {
      let items = [];
      if (brand.kind === 'studio') {
        const r = await tmdbGet('discover/movie', { with_companies: brand.companyId, sort_by: 'popularity.desc', page: 1 });
        items = (r.results || []).map((x) => ({ ...x, media_type: 'movie' }));
      } else {
        const reqs = [];
        if (mode === 'all' || mode === 'movie') {
          reqs.push(tmdbGet('discover/movie', { with_watch_providers: brand.providerId, watch_region: brand.region || 'US', sort_by: 'popularity.desc', page: 1 }).then((r) => (r.results || []).map((x) => ({ ...x, media_type: 'movie' }))));
        }
        if (mode === 'all' || mode === 'tv') {
          const tvQuery = brand.networkId ? { with_networks: brand.networkId, sort_by: 'popularity.desc', page: 1 } : { with_watch_providers: brand.providerId, watch_region: brand.region || 'US', sort_by: 'popularity.desc', page: 1 };
          reqs.push(tmdbGet('discover/tv', tvQuery).then((r) => (r.results || []).map((x) => ({ ...x, media_type: 'tv' }))));
        }
        const parts = await Promise.all(reqs);
        items = parts.flat().sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
      }

      const map = new Map(items.map((i) => [String(i.id), i]));
      const gHost = dp.querySelector('#brandGridHost');
      if (!gHost) return;
      gHost.innerHTML = items.length
        ? `<div class="media-grid">${items.map(mediaCardHtml).join('')}</div>`
        : `<div class="panel-box" style="color:var(--muted)">No titles found right now for ${esc(brand.name)}.</div>`;
      bindCardClicks(gHost, map);
      bindLivingWallpapers(gHost);
      const lead = items.find((i) => i.backdrop_path || i.poster_path);
      if (lead) setLivingWallpaper(lead.backdrop_path || lead.poster_path);
    } catch (err) {
      const gHost = dp.querySelector('#brandGridHost');
      if (gHost) gHost.innerHTML = `<div class="panel-box">Error loading catalog: ${esc(err.message)}</div>`;
    }
  };

  draw();
}

export async function renderActorsTab(host) {
  closeDetailPage();
  host.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">
      <h2 style="margin:0">🎭 Popular Actors &amp; Directors</h2>
      <div class="live-search-input-wrap" style="max-width:300px;height:38px">
        <span>🔍</span>
        <input id="actorSearchInput" type="text" placeholder="Search actor name..." />
      </div>
    </div>
    <div id="actorsGridHost"><div class="skeleton-row">${'<div class="skeleton-card"></div>'.repeat(6)}</div></div>
  `;

  let timer = null;
  const load = async (q = '') => {
    const gh = host.querySelector('#actorsGridHost');
    try {
      const r = q ? await tmdbGet('search/person', { query: q, page: 1 }) : await tmdbGet('person/popular', { page: 1 });
      const people = (r.results || []).filter((p) => p.profile_path);
      gh.innerHTML = people.length
        ? `<div class="media-grid" style="grid-template-columns:repeat(auto-fill,minmax(145px,1fr))">${people.map(actorCardHtml).join('')}</div>`
        : `<div class="panel-box" style="color:var(--muted)">No actors matched "${esc(q)}".</div>`;
      bindBrandAndActorClicks(gh);
    } catch (err) {
      gh.innerHTML = `<div class="panel-box">${esc(err.message)}</div>`;
    }
  };

  host.querySelector('#actorSearchInput').oninput = (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => load(e.target.value.trim()), 250);
  };
  load();
}

export async function openActorDetailPage(personId, actorName = '') {
  document.getElementById('genericModal')?.classList.add('hidden');
  const tc = document.getElementById('tabContent');
  const dp = document.getElementById('detailPage');
  tc?.classList.add('hidden');
  dp.classList.remove('hidden');
  document.getElementById('mainViewport').scrollTop = 0;
  setAmbientAccent(actorName || String(personId));

  dp.innerHTML = `
    <div style="margin-bottom:12px"><button class="pill-btn" id="actorBackBtn">← Back</button></div>
    <div class="panel-box" style="padding:36px;text-align:center;color:var(--muted)">⏳ Loading profile &amp; filmography for ${esc(actorName || 'Actor')}...</div>
  `;
  dp.querySelector('#actorBackBtn').onclick = closeDetailPage;

  try {
    const p = await tmdbGet(`person/${personId}`, { append_to_response: 'combined_credits' });
    const allCredits = (p.combined_credits?.cast || [])
      .filter((x) => (x.media_type === 'movie' || x.media_type === 'tv') && (x.poster_path || x.backdrop_path));
    const uniqueMap = new Map();
    for (const c of allCredits.sort((a, b) => (b.popularity || 0) - (a.popularity || 0))) {
      if (!uniqueMap.has(String(c.id))) uniqueMap.set(String(c.id), c);
    }
    const movies = [...uniqueMap.values()].filter((c) => c.media_type === 'movie');
    const series = [...uniqueMap.values()].filter((c) => c.media_type === 'tv');
    const heroBg = allCredits.find((c) => c.backdrop_path)?.backdrop_path || p.profile_path;
    setLivingWallpaper(heroBg);

    dp.innerHTML = `
      <div style="margin-bottom:12px"><button class="pill-btn tv-focusable" id="actorBackBtn">← Back to Browse</button></div>
      <div class="detail-hero">
        <img class="detail-hero-bg" src="${esc(imgUrl(heroBg, true))}" alt="" />
        <div class="detail-hero-shade">
          <img class="detail-poster" style="border-radius:18px" src="${esc(imgUrl(p.profile_path))}" />
          <div style="flex:1;min-width:280px">
            <span class="hero-tag">🎭 ${esc(p.known_for_department || 'STAR')} ${p.place_of_birth ? `• ${esc(p.place_of_birth)}` : ''}</span>
            <h1 style="margin:6px 0;font-size:32px">${esc(p.name || actorName)}</h1>
            ${p.birthday ? `<div style="font-size:12.5px;color:var(--cyan);margin-bottom:8px">Born: ${esc(p.birthday)} • ${uniqueMap.size} Credits</div>` : ''}
            <p style="font-size:13.5px;line-height:1.52;color:#E2E8F0;max-width:740px;max-height:110px;overflow-y:auto">${esc(p.biography || 'Biography unavailable.')}</p>
          </div>
        </div>
      </div>

      ${movies.length ? `
        <div class="section-header"><h2>🎬 Movies (${movies.length})</h2></div>
        <div class="media-grid" id="actMovGrid" style="margin-bottom:22px">${movies.slice(0, 30).map(mediaCardHtml).join('')}</div>
      ` : ''}
      ${series.length ? `
        <div class="section-header"><h2>📺 TV Series (${series.length})</h2></div>
        <div class="media-grid" id="actTvGrid">${series.slice(0, 30).map(mediaCardHtml).join('')}</div>
      ` : ''}
    `;
    dp.querySelector('#actorBackBtn').onclick = closeDetailPage;
    bindCardClicks(dp, uniqueMap);
    bindLivingWallpapers(dp);
  } catch (err) {
    dp.innerHTML = `<button class="pill-btn tv-focusable" id="actorBackBtn">← Back</button><div class="panel-box" style="margin-top:14px">${esc(err.message)}</div>`;
    dp.querySelector('#actorBackBtn').onclick = closeDetailPage;
  }
}
