import { countryToFlag, esc, recordWatchProgress, state, toast, userApi } from './api.js';

let activeHls = null;
let watchCoinTimer = null;
let activeProgressTimer = null;
let activeServers = [];
let activeMediaContext = null;

function destroyCurrentMedia() {
  if (activeHls) {
    try { activeHls.destroy(); } catch {}
    activeHls = null;
  }
  clearInterval(watchCoinTimer);
  clearInterval(activeProgressTimer);
  const video = document.getElementById('mainVideo');
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  const embedHost = document.getElementById('embedHost');
  if (embedHost) {
    embedHost.innerHTML = '';
    embedHost.classList.add('hidden');
  }
}

export function closePlayer() {
  destroyCurrentMedia();
  if (window.cinemaxNative?.toggleFullscreen) window.cinemaxNative.toggleFullscreen(false);
  document.getElementById('playerModal')?.classList.add('hidden');
}

export function setupPlayerControls() {
  const video = document.getElementById('mainVideo');
  const speedBtn = document.getElementById('playerSpeedBtn');
  const fsBtn = document.getElementById('playerFullscreenBtn');
  const closeBtn = document.getElementById('playerCloseBtn');
  const qSel = document.getElementById('playerQualitySelect');

  const speeds = [1.0, 1.25, 1.5, 2.0, 0.75];
  let sIdx = 0;

  speedBtn?.addEventListener('click', () => {
    sIdx = (sIdx + 1) % speeds.length;
    if (video) video.playbackRate = speeds[sIdx];
    speedBtn.textContent = `${speeds[sIdx]}x`;
  });

  fsBtn?.addEventListener('click', () => {
    const stage = document.getElementById('videoStage');
    if (document.fullscreenElement) document.exitFullscreen();
    else stage?.requestFullscreen?.();
  });

  qSel?.addEventListener('change', () => {
    if (activeHls) activeHls.currentLevel = Number(qSel.value);
  });

  closeBtn?.addEventListener('click', closePlayer);

  document.addEventListener('keydown', (e) => {
    const modal = document.getElementById('playerModal');
    if (!modal || modal.classList.contains('hidden')) return;
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.code === 'Space' && video && !video.classList.contains('hidden')) {
      e.preventDefault();
      if (video.paused) video.play(); else video.pause();
    } else if (e.key === 'f' || e.key === 'F') {
      fsBtn?.click();
    } else if (e.key === 'm' || e.key === 'M') {
      if (video) video.muted = !video.muted;
    } else if (e.key === 'ArrowRight' && video) {
      video.currentTime += 10;
    } else if (e.key === 'ArrowLeft' && video) {
      video.currentTime = Math.max(0, video.currentTime - 10);
    } else if (e.key === 'Escape') {
      closePlayer();
    }
  });
}

async function attachStream(stream) {
  destroyCurrentMedia();
  const video = document.getElementById('mainVideo');
  const embedHost = document.getElementById('embedHost');
  const statusEl = document.getElementById('playerOverlayStatus');
  const qSel = document.getElementById('playerQualitySelect');
  const dlBtn = document.getElementById('playerDownloadBtn');

  qSel.classList.add('hidden');
  qSel.innerHTML = '';

  if (stream.headers && Object.keys(stream.headers).length && window.cinemaxNative?.registerStreamHeaders) {
    await window.cinemaxNative.registerStreamHeaders(stream.url, stream.headers);
  }

  if (stream.isEmbed) {
    video.classList.add('hidden');
    embedHost.classList.remove('hidden');
    dlBtn.classList.add('hidden');
    statusEl.classList.add('hidden');
    embedHost.innerHTML = `<webview src="${esc(stream.url)}" allowpopups style="width:100%;height:100%"></webview>`;
    return;
  }

  embedHost.classList.add('hidden');
  video.classList.remove('hidden');
  statusEl.textContent = '⏳ Connecting stream...';
  statusEl.classList.remove('hidden');

  const canDownload = !!(stream.downloadUrl || (!stream.isHls && stream.url)) && !activeMediaContext?.isLive;
  dlBtn.classList.toggle('hidden', !canDownload);
  dlBtn.onclick = async () => {
    const dlUrl = stream.downloadUrl || stream.url;
    const fn = `${activeMediaContext?.title || 'CinemaX'}-${stream.quality || 'HD'}.mp4`;
    if (window.cinemaxNative?.downloadMedia) {
      await window.cinemaxNative.downloadMedia(dlUrl, fn);
      toast('Download started!');
    } else if (window.cinemaxNative?.openExternal) {
      window.cinemaxNative.openExternal(dlUrl);
    }
  };

  const url = stream.url;
  const isHls = stream.isHls || url.toLowerCase().includes('.m3u8');

  if (isHls && window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({ enableWorker: true, lowLatencyMode: !!activeMediaContext?.isLive });
    activeHls = hls;
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      statusEl.classList.add('hidden');
      video.play().catch(() => {});
      if (hls.levels && hls.levels.length > 1) {
        qSel.innerHTML = `<option value="-1">Auto Quality</option>` +
          hls.levels.map((lvl, idx) => `<option value="${idx}">${lvl.height ? lvl.height + 'p' : 'Level ' + (idx + 1)}</option>`).join('');
        qSel.classList.remove('hidden');
      }
    });
    hls.on(window.Hls.Events.ERROR, (_evt, data) => {
      if (data.fatal) {
        statusEl.textContent = '⚠ Stream offline or geo-blocked — switch server / related channel';
        statusEl.classList.remove('hidden');
      }
    });
  } else {
    video.src = url;
    video.oncanplay = () => {
      statusEl.classList.add('hidden');
      video.play().catch(() => {});
    };
    video.onerror = () => {
      statusEl.textContent = '⚠ Playback error — try another server';
      statusEl.classList.remove('hidden');
    };
  }

  startCoinAndProgressTrackers(video);
}

function startCoinAndProgressTrackers(video) {
  if (state.token) {
    watchCoinTimer = setInterval(async () => {
      if (video.paused || video.ended) return;
      try {
        const r = await userApi('rewards/watch-tick', 'POST', {});
        if (r.earned > 0 && state.user) {
          state.user.coins = r.coins;
          const badge = document.getElementById('headerCoinsVal');
          if (badge) badge.textContent = String(r.coins);
          toast(`🪙 +${r.earned} Watch Coins earned!`);
        }
      } catch { /* Ignore cap */ }
    }, 120000);
  }

  if (activeMediaContext?.item && !activeMediaContext.isLive) {
    activeProgressTimer = setInterval(() => {
      if (!video.paused && video.currentTime > 5) {
        recordWatchProgress(activeMediaContext.item, video.currentTime, video.duration || 0);
      }
    }, 12000);
  }
}

export async function openVodPlayer({ title, meta = '', streams = [], item = null, episodes = [], currentEpIndex = 0, onSelectEpisode = null }) {
  if (!streams.length) {
    toast('No playable streams found right now');
    return;
  }
  activeServers = streams;
  activeMediaContext = { title, item, isLive: false };

  document.getElementById('playerLiveDot').classList.add('hidden');
  document.getElementById('playerTitle').textContent = title;
  document.getElementById('playerMeta').textContent = meta;
  document.getElementById('playerSidePanel').classList.add('hidden');

  const sBar = document.getElementById('playerServersBar');
  sBar.innerHTML = streams.map((s, idx) => `
    <button class="pill-btn sm ${idx === 0 ? 'crimson' : ''}" data-sidx="${idx}">
      ${s.isEmbed ? '🌐' : '⚡'} ${esc(s.serverName)} • ${esc(s.quality)}
    </button>
  `).join('');
  sBar.querySelectorAll('button').forEach((btn) => {
    btn.onclick = () => {
      sBar.querySelectorAll('button').forEach((b) => b.classList.remove('crimson'));
      btn.classList.add('crimson');
      attachStream(activeServers[Number(btn.dataset.sidx)]);
    };
  });

  const epBar = document.getElementById('playerEpisodesBar');
  if (episodes.length && typeof onSelectEpisode === 'function') {
    epBar.classList.remove('hidden');
    epBar.innerHTML = episodes.map((ep, idx) => `
      <button class="pill-btn sm ${idx === currentEpIndex ? 'active' : ''}" data-epidx="${idx}">
        EP ${esc(ep.ep || ep.episode_number || idx + 1)}
      </button>
    `).join('');
    epBar.querySelectorAll('button').forEach((btn) => {
      btn.onclick = () => onSelectEpisode(Number(btn.dataset.epidx));
    });
  } else {
    epBar.classList.add('hidden');
    epBar.innerHTML = '';
  }

  document.getElementById('playerModal').classList.remove('hidden');
  await attachStream(streams[0]);
}

export async function openLiveChannelWatch(channel, onOpenChannel) {
  activeMediaContext = { title: channel.title, isLive: true };
  document.getElementById('playerLiveDot').classList.remove('hidden');
  document.getElementById('playerTitle').textContent = channel.title;
  document.getElementById('playerMeta').textContent = `${countryToFlag(channel.country)} ${channel.country} • ${channel.category}`;
  document.getElementById('playerEpisodesBar').classList.add('hidden');

  const side = document.getElementById('playerSidePanel');
  side.classList.remove('hidden');
  side.innerHTML = `<div style="color:var(--muted);padding:16px">⏳ Loading schedule &amp; related channels...</div>`;

  const sBar = document.getElementById('playerServersBar');
  sBar.innerHTML = `<span class="pill-btn sm crimson">📡 Direct Live Stream</span>`;

  document.getElementById('playerModal').classList.remove('hidden');

  try {
    const detail = await userApi(`live/channel`, 'GET', null, { id: channel.id });
    const fullCh = detail.channel || channel;
    const progs = detail.programs || fullCh.programs || [];
    const related = detail.related || [];

    await attachStream({
      url: fullCh.streamUrl || channel.streamUrl,
      isHls: true,
      isEmbed: false,
      headers: fullCh.headers || channel.headers || {},
    });

    side.innerHTML = `
      <h4 style="margin:0 0 10px">📅 Live Now &amp; Upcoming Shows</h4>
      ${progs.length ? progs.map((p) => `
        <div class="epg-card ${p.isLiveNow ? 'now' : ''}">
          <div style="display:flex;justify-content:space-between;font-size:11px;color:${p.isLiveNow ? '#FCA5A5' : 'var(--muted)'};font-weight:700">
            <span>${p.isLiveNow ? '🔴 LIVE NOW' : '🕒 UPCOMING'}</span>
            <span>${esc(p.timeRange)}</span>
          </div>
          <div style="font-weight:700;font-size:13px;margin-top:4px">${esc(p.title)}</div>
          <div style="font-size:11.5px;color:var(--muted);margin-top:2px">${esc(p.desc || '')}</div>
          ${p.isLiveNow ? `<div class="epg-progress"><div style="width:${Number(p.progressPercent || 35)}%"></div></div>` : ''}
        </div>
      `).join('') : `<div class="epg-card">24/7 Continuous Live Broadcast</div>`}

      <h4 style="margin:18px 0 10px">📺 Related Channels (${related.length})</h4>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${related.map((rc) => `
          <div class="epg-card rel-ch-item" data-cid="${rc.id}" style="display:flex;gap:10px;align-items:center;cursor:pointer">
            <img src="${esc(rc.artUrl || rc.logoUrl || '')}" style="width:48px;height:36px;object-fit:contain;background:#0B0F19;border-radius:7px" onerror="this.style.opacity=0.2" />
            <div style="min-width:0">
              <div style="font-weight:700;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(rc.title)}</div>
              <div style="font-size:11px;color:var(--muted)">${countryToFlag(rc.country)} ${esc(rc.country)} • ${esc(rc.category)}</div>
            </div>
          </div>
        `).join('')}
      </div>
    `;
    side.querySelectorAll('.rel-ch-item').forEach((el, idx) => {
      el.onclick = () => onOpenChannel(related[idx]);
    });
  } catch (err) {
    toast(err.message);
    if (channel.streamUrl) {
      await attachStream({ url: channel.streamUrl, isHls: true, headers: channel.headers || {} });
    }
  }
}
