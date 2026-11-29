import { countryToFlag, esc, imgUrl, state, tmdbGet } from './api.js';
import { openMediaDetail } from './home.js';
import { openActorDetailPage } from './hubs.js';
import { openLiveChannelWatch } from './player.js';

let searchDebounce = null;

export function openCommandPalette({ onCommand } = {}) {
  const modal = document.getElementById('cmdPaletteModal');
  const inp = document.getElementById('cmdInput');
  const resHost = document.getElementById('cmdResults');
  if (!modal || !inp || !resHost) return;

  modal.classList.remove('hidden');
  inp.value = '';
  inp.focus();

  const commands = [
    { key: 'search', label: '🔍 Smart TV Search Stage (On-Screen Keyboard)', hint: 'Tab' },
    { key: 'movies', label: '🎬 Movies Stage & 4K Catalog', hint: 'Tab' },
    { key: 'series', label: '📺 TV Series & Web Shows Stage', hint: 'Tab' },
    { key: 'livetv', label: '📡 Live Cable EPG Guide & Channel Scanner', hint: 'Tab' },
    { key: 'hotreels', label: '🔥 Hot Originals & 9:16 Short Reels', hint: 'Tab' },
    { key: 'studios', label: '🏢 OTT Platforms & Film Studios Hub', hint: 'Tab' },
    { key: 'actors', label: '🎭 Stars & Actors Directory', hint: 'Tab' },
    { key: 'multiview', label: '⊞ Launch Live TV 2×2 Quad Multi-View', hint: 'Live TV' },
    { key: 'downloads', label: '⬇️ Offline Downloads Manager', hint: 'Tab' },
    { key: 'sync', label: '📱 Mobile QR Sync & Watch Party', hint: 'Sync' },
    { key: 'fullscreen', label: '⛶ Toggle 10-Foot Smart TV Fullscreen (F11)', hint: 'View' },
    { key: 'update', label: '↻ Check for GitHub Updates', hint: 'Updater' },
  ];

  const renderQuery = async (raw) => {
    const q = raw.trim();
    const qLow = q.toLowerCase().replace(/^>/, '').trim();

    if (!q || q.startsWith('>')) {
      const filteredCmds = commands.filter((c) => !qLow || c.label.toLowerCase().includes(qLow));
      resHost.innerHTML = `
        <div style="font-size:11px;color:var(--muted);padding:4px 10px">QUICK COMMANDS</div>
        ${filteredCmds.map((c) => `
          <div class="cmd-row tv-focusable" tabindex="0" data-cmd="${c.key}">
            <span style="flex:1;font-weight:600">${esc(c.label)}</span>
            <span class="kbd-hint">${esc(c.hint)}</span>
          </div>
        `).join('')}
      `;
      resHost.querySelectorAll('[data-cmd]').forEach((r) => {
        r.onclick = () => {
          modal.classList.add('hidden');
          onCommand?.(r.dataset.cmd);
        };
      });
      return;
    }

    const liveHits = (state.cachedLiveChannels || [])
      .filter((c) => String(c.title || '').toLowerCase().includes(qLow) || String(c.category || '').toLowerCase().includes(qLow))
      .slice(0, 6);

    resHost.innerHTML = `
      ${liveHits.length ? `
        <div style="font-size:11px;color:var(--gold);padding:4px 10px">📡 LIVE TV CHANNELS</div>
        ${liveHits.map((c, idx) => `
          <div class="cmd-row tv-focusable" tabindex="0" data-cmdlive="${idx}">
            <span style="font-size:18px">${countryToFlag(c.country)}</span>
            <div style="flex:1"><b>${esc(c.title)}</b><div style="font-size:11px;color:var(--muted)">${esc(c.country)} • ${esc(c.category)}</div></div>
            <span class="hero-tag" style="margin:0">▶ LIVE</span>
          </div>
        `).join('')}
      ` : ''}
      <div style="padding:10px;color:var(--muted);font-size:12px" id="cmdTmdbStatus">⏳ Searching Movies &amp; TV Series...</div>
    `;

    resHost.querySelectorAll('[data-cmdlive]').forEach((r) => {
      r.onclick = () => {
        modal.classList.add('hidden');
        const ch = liveHits[Number(r.dataset.cmdlive)];
        if (ch) openLiveChannelWatch(ch, (n) => openLiveChannelWatch(n, null, state.cachedLiveChannels), state.cachedLiveChannels);
      };
    });

    try {
      const tr = await tmdbGet('search/multi', { query: q, page: 1, include_adult: false });
      if (inp.value.trim() !== q) return;
      const items = (tr.results || []).filter((x) => x.media_type === 'movie' || x.media_type === 'tv' || x.media_type === 'person').slice(0, 14);
      const stEl = resHost.querySelector('#cmdTmdbStatus');
      if (!stEl) return;
      if (!items.length) {
        stEl.textContent = 'No TMDB Movies, Series, or Actors matched.';
        return;
      }
      stEl.outerHTML = `
        <div style="font-size:11px;color:var(--cyan);padding:6px 10px">🎬 MOVIES, SERIES &amp; ACTORS</div>
        ${items.map((it, idx) => `
          <div class="cmd-row tv-focusable" tabindex="0" data-cmdtmdb="${idx}">
            <img class="cmd-thumb" style="${it.media_type === 'person' ? 'border-radius:50%;height:42px;width:42px' : ''}" src="${esc(imgUrl(it.poster_path || it.backdrop_path || it.profile_path))}" onerror="this.style.opacity=0.2" />
            <div style="flex:1;min-width:0">
              <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.title || it.name)}</div>
              <div style="font-size:11px;color:var(--muted)">${it.media_type === 'person' ? '🎭 Actor / Celebrity' : it.media_type === 'tv' ? 'TV Series' : 'Movie'} ${it.media_type !== 'person' ? `• ${esc(String(it.release_date || it.first_air_date || '').slice(0, 4))} • ★ ${Number(it.vote_average || 0).toFixed(1)}` : ''}</div>
            </div>
          </div>
        `).join('')}
      `;
      resHost.querySelectorAll('[data-cmdtmdb]').forEach((r) => {
        r.onclick = () => {
          modal.classList.add('hidden');
          const it = items[Number(r.dataset.cmdtmdb)];
          if (!it) return;
          if (it.media_type === 'person') openActorDetailPage(it.id, it.name);
          else openMediaDetail(it);
        };
      });
    } catch { /* Ignore */ }
  };

  inp.oninput = () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => renderQuery(inp.value), 180);
  };
  document.getElementById('cmdCloseBtn').onclick = () => modal.classList.add('hidden');
  modal.onclick = (e) => { if (e.target === modal) modal.classList.add('hidden'); };
  renderQuery('');
}
