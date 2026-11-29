import { countryToFlag, esc, imgUrl, recordWatchProgress, toast, userApi } from './api.js';
import { adjustSubtitleOffset, clearSubtitles, loadSubtitleFromString, toggleSubtitleDrawer, updateSubtitleFrame } from './subtitles.js';
import { openSyncAndPartyModal, partyState, startWatchPartySync, stopWatchPartyLoop } from './partyQr.js';

let activeHls = null;
let watchCoinTimer = null;
let activeServers = [];
let activeBackupEmbeds = [];
let activeStreamIndex = 0;
let activeStreamObj = null;
let activeMediaContext = null;
let hudHideTimer = null;
let statsTimer = null;
let miniMode = false;
let speedIdx = 0;
let aspectIdx = 0;
let boostIdx = 0;
let audioCtx = null;
let gainNode = null;
let mediaSrcNode = null;
let liveChannelPool = [];
let onLiveSwitchCb = null;
let zapBuffer = '';
let zapTimer = null;
let multiHlsInstances = [];

const SPEEDS = [1.0, 1.25, 1.5, 2.0, 0.75];
const ASPECTS = [
  { label: 'Fit', fit: 'contain' },
  { label: 'Fill', fit: 'cover' },
  { label: 'Stretch', fit: 'fill' },
];
const BOOSTS = [1.0, 1.5, 2.0];

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}

function showHudTemporarily() {
  const stage = document.getElementById('videoStage');
  if (!stage) return;
  stage.classList.remove('hud-hidden');
  clearTimeout(hudHideTimer);
  const v = document.getElementById('mainVideo');
  if (v && !v.paused && document.getElementById('subDrawer')?.classList.contains('hidden')) {
    hudHideTimer = setTimeout(() => stage.classList.add('hud-hidden'), 2800);
  }
}

function ensureAudioBoost(video, gainVal) {
  if (!video) return;
  if (gainVal === 1.0 && !gainNode) return;
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      mediaSrcNode = audioCtx.createMediaElementSource(video);
      gainNode = audioCtx.createGain();
      mediaSrcNode.connect(gainNode);
      gainNode.connect(audioCtx.destination);
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    if (gainNode) gainNode.gain.value = gainVal;
  } catch { /* Graceful fallback if source lacks CORS */ }
}

function destroyCurrentMedia() {
  if (activeHls) {
    try { activeHls.destroy(); } catch { /* Ignore */ }
    activeHls = null;
  }
  const v = document.getElementById('mainVideo');
  if (v) {
    v.pause();
    v.removeAttribute('src');
    v.load();
  }
  const embedHost = document.getElementById('embedHost');
  if (embedHost) {
    embedHost.innerHTML = '';
    embedHost.classList.add('hidden');
  }
}

export async function closePlayer() {
  clearInterval(watchCoinTimer);
  clearInterval(statsTimer);
  clearSubtitles();
  stopWatchPartyLoop();

  if (miniMode) {
    miniMode = false;
    document.body.classList.remove('mini-mode');
    document.getElementById('miniRestoreBtn')?.classList.add('hidden');
    await window.cinemaxNative?.setMiniMode(false).catch(() => {});
  }

  const v = document.getElementById('mainVideo');
  if (activeMediaContext?.item && v && v.currentTime > 5) {
    recordWatchProgress(activeMediaContext.item, v.currentTime, v.duration || 0);
  }
  destroyCurrentMedia();
  document.getElementById('subDrawer')?.classList.add('hidden');
  document.getElementById('statsHud')?.classList.add('hidden');
  document.getElementById('playerModal')?.classList.add('hidden');
  window.cinemaxNative?.toggleFullscreen(false).catch(() => {});
  window.cinemaxNative?.setDiscordActivity({ details: 'Browsing CinemaX', state: 'Movies, Series & Live TV' }).catch(() => {});
}

async function toggleMiniMode(force = null) {
  const next = typeof force === 'boolean' ? force : !miniMode;
  miniMode = next;
  document.body.classList.toggle('mini-mode', next);
  document.getElementById('miniRestoreBtn')?.classList.toggle('hidden', !next);
  await window.cinemaxNative?.setMiniMode(next).catch(() => {});
}

function updateStatsHud() {
  const hud = document.getElementById('statsHud');
  const v = document.getElementById('mainVideo');
  if (!hud || hud.classList.contains('hidden') || !v) return;

  let bufAhead = 0;
  for (let i = 0; i < v.buffered.length; i++) {
    if (v.currentTime >= v.buffered.start(i) && v.currentTime <= v.buffered.end(i)) {
      bufAhead = Math.max(0, v.buffered.end(i) - v.currentTime);
    }
  }
  const lvl = activeHls && activeHls.currentLevel >= 0 ? activeHls.levels?.[activeHls.currentLevel] : null;
  const bitrateMbps = lvl?.bitrate ? `${(lvl.bitrate / 1e6).toFixed(2)} Mbps` : 'Adaptive';
  const qual = v.getVideoPlaybackQuality?.();
  const dropped = qual ? `${qual.droppedVideoFrames}/${qual.totalVideoFrames}` : 'N/A';
  let hostName = 'Local / Direct';
  try { hostName = new URL(activeStreamObj?.url || '').host; } catch { /* Ignore */ }

  hud.innerHTML = `
    <div style="color:var(--cyan);font-weight:700;margin-bottom:4px">📊 Stats for Nerds (I)</div>
    <div>Server: ${esc(activeStreamObj?.serverName || '-')}</div>
    <div>Host: ${esc(hostName)}</div>
    <div>Resolution: ${v.videoWidth || 0}×${v.videoHeight || 0}</div>
    <div>Bitrate: ${bitrateMbps}</div>
    <div>Buffer Ahead: ${bufAhead.toFixed(1)}s</div>
    <div>Dropped Frames: ${dropped}</div>
    <div>Speed / Boost: ${v.playbackRate}x / ${Math.round(BOOSTS[boostIdx] * 100)}%</div>
  `;
}

function updateMediaSession() {
  if (!('mediaSession' in navigator) || !activeMediaContext) return;
  const v = document.getElementById('mainVideo');
  try {
    const artworkUrl = activeMediaContext.item?.poster_path ? imgUrl(activeMediaContext.item.poster_path) : '';
    navigator.mediaSession.metadata = new MediaMetadata({
      title: activeMediaContext.title || 'CinemaX Stream',
      artist: activeMediaContext.meta || 'CinemaX Desktop Pro',
      ...(artworkUrl ? { artwork: [{ src: artworkUrl, sizes: '512x512', type: 'image/jpeg' }] } : {}),
    });
    navigator.mediaSession.setActionHandler('play', () => v?.play().catch(() => {}));
    navigator.mediaSession.setActionHandler('pause', () => v?.pause());
    navigator.mediaSession.setActionHandler('seekbackward', () => { if (v) v.currentTime = Math.max(0, v.currentTime - 10); });
    navigator.mediaSession.setActionHandler('seekforward', () => { if (v) v.currentTime += 10; });
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      document.getElementById('hudNextEpBtn')?.click();
    });
  } catch { /* Ignore unsupported OS hook */ }
}

export function setupPlayerControls() {
  const v = document.getElementById('mainVideo');
  const stage = document.getElementById('videoStage');
  const hudPlay = document.getElementById('hudPlayBtn');
  const hudTime = document.getElementById('hudTimeText');
  const fill = document.getElementById('hudProgressFill');
  const buffered = document.getElementById('hudProgressBuffered');
  const progWrap = document.getElementById('hudProgressWrap');
  const hoverTime = document.getElementById('hudHoverTime');
  const volSlider = document.getElementById('hudVolSlider');
  const muteBtn = document.getElementById('hudMuteBtn');

  document.getElementById('playerCloseBtn')?.addEventListener('click', closePlayer);
  document.getElementById('miniRestoreBtn')?.addEventListener('click', () => toggleMiniMode(false));
  document.getElementById('playerMiniBtn')?.addEventListener('click', () => toggleMiniMode());
  document.getElementById('hudFullscreenBtn')?.addEventListener('click', () => window.cinemaxNative?.toggleFullscreen());
  document.getElementById('hudBack10Btn')?.addEventListener('click', () => { if (v) v.currentTime = Math.max(0, v.currentTime - 10); });
  document.getElementById('hudFwd10Btn')?.addEventListener('click', () => { if (v) v.currentTime += 10; });

  hudPlay?.addEventListener('click', () => {
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  });

  v?.addEventListener('click', () => {
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    showHudTemporarily();
  });
  v?.addEventListener('dblclick', () => window.cinemaxNative?.toggleFullscreen());
  v?.addEventListener('play', () => { if (hudPlay) hudPlay.textContent = '⏸'; showHudTemporarily(); });
  v?.addEventListener('pause', () => { if (hudPlay) hudPlay.textContent = '▶'; showHudTemporarily(); });

  v?.addEventListener('timeupdate', () => {
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const pct = dur ? Math.min(100, (v.currentTime / dur) * 100) : 0;
    if (fill) fill.style.width = `${pct}%`;
    if (hudTime) {
      hudTime.textContent = activeMediaContext?.isLive ? `LIVE • ${fmtTime(v.currentTime)}` : `${fmtTime(v.currentTime)} / ${fmtTime(dur)}`;
    }
    if (buffered && dur && v.buffered.length) {
      const end = v.buffered.end(v.buffered.length - 1);
      buffered.style.width = `${Math.min(100, (end / dur) * 100)}%`;
    }
    updateSubtitleFrame(v.currentTime);
  });

  stage?.addEventListener('mousemove', showHudTemporarily);
  stage?.addEventListener('dragover', (e) => { e.preventDefault(); });
  stage?.addEventListener('drop', async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file && /\.(srt|vtt)$/i.test(file.name)) {
      loadSubtitleFromString(await file.text(), file.name);
    }
  });

  progWrap?.addEventListener('mousemove', (e) => {
    const rect = progWrap.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (v && Number.isFinite(v.duration) && hoverTime) {
      hoverTime.textContent = fmtTime(ratio * v.duration);
      hoverTime.style.left = `${ratio * 100}%`;
      hoverTime.classList.remove('hidden');
    }
  });
  progWrap?.addEventListener('mouseleave', () => hoverTime?.classList.add('hidden'));
  progWrap?.addEventListener('click', (e) => {
    const rect = progWrap.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (v && Number.isFinite(v.duration) && v.duration > 0) v.currentTime = ratio * v.duration;
  });

  volSlider?.addEventListener('input', () => {
    if (!v) return;
    v.volume = Number(volSlider.value);
    v.muted = v.volume === 0;
    if (muteBtn) muteBtn.textContent = v.muted ? '🔇' : '🔊';
  });
  muteBtn?.addEventListener('click', () => {
    if (!v) return;
    v.muted = !v.muted;
    muteBtn.textContent = v.muted ? '🔇' : '🔊';
  });

  document.getElementById('hudBoostBtn')?.addEventListener('click', (e) => {
    boostIdx = (boostIdx + 1) % BOOSTS.length;
    const val = BOOSTS[boostIdx];
    e.target.textContent = `${Math.round(val * 100)}%`;
    ensureAudioBoost(v, val);
    toast(`Audio Gain: ${Math.round(val * 100)}%`);
  });

  document.getElementById('hudSpeedBtn')?.addEventListener('click', (e) => {
    speedIdx = (speedIdx + 1) % SPEEDS.length;
    const sp = SPEEDS[speedIdx];
    if (v) v.playbackRate = sp;
    e.target.textContent = `${sp.toFixed(sp % 1 === 0 ? 1 : 2)}x`;
  });

  document.getElementById('hudAspectBtn')?.addEventListener('click', (e) => {
    aspectIdx = (aspectIdx + 1) % ASPECTS.length;
    const asp = ASPECTS[aspectIdx];
    if (v) v.style.objectFit = asp.fit;
    e.target.textContent = asp.label;
  });

  document.getElementById('hudQualitySelect')?.addEventListener('change', (e) => {
    if (activeHls) activeHls.currentLevel = Number(e.target.value);
  });

  document.getElementById('hudAudioSelect')?.addEventListener('change', (e) => {
    if (activeHls) activeHls.audioTrack = Number(e.target.value);
  });

  document.getElementById('hudSubBtn')?.addEventListener('click', () => {
    toggleSubtitleDrawer(activeMediaContext?.subCtx || {});
  });

  document.getElementById('playerStatsBtn')?.addEventListener('click', () => {
    const hud = document.getElementById('statsHud');
    hud?.classList.toggle('hidden');
    updateStatsHud();
  });

  document.getElementById('playerVlcBtn')?.addEventListener('click', async () => {
    if (!activeStreamObj?.url) return;
    const res = await window.cinemaxNative?.launchExternalPlayer({
      url: activeStreamObj.url,
      title: activeMediaContext?.title || 'CinemaX',
      headers: activeStreamObj.headers || {},
    });
    if (res?.ok) toast(`▶ Opened in ${res.playerName}`);
    else toast(res?.error || 'Install VLC, MPV, or PotPlayer to open externally');
  });

  document.getElementById('playerPartyBtn')?.addEventListener('click', () => {
    openSyncAndPartyModal({
      activeMedia: activeMediaContext?.item || { id: activeMediaContext?.subCtx?.tmdbId || 0, title: activeMediaContext?.title, media_type: activeMediaContext?.subCtx?.isSeries ? 'tv' : 'movie' },
      season: activeMediaContext?.subCtx?.season || 1,
      episode: activeMediaContext?.subCtx?.episode || 1,
      onJoinedRoom: (room, isHost) => {
        startWatchPartySync({
          roomCode: room.roomCode,
          isHost,
          getVideoState: () => ({
            currentTime: v?.currentTime || 0,
            playing: v ? !v.paused : true,
            season: activeMediaContext?.subCtx?.season || 1,
            episode: activeMediaContext?.subCtx?.episode || 1,
          }),
          onGuestSync: (rm) => {
            if (!v || activeMediaContext?.isLive) return;
            const targetSec = (rm.positionMs || 0) / 1000;
            if (Math.abs(v.currentTime - targetSec) > 3.5) v.currentTime = targetSec;
            if (rm.isPlaying && v.paused) v.play().catch(() => {});
            else if (!rm.isPlaying && !v.paused) v.pause();
          },
        });
      },
    });
  });

  document.getElementById('playerBackupEmbedsBtn')?.addEventListener('click', () => {
    if (!activeBackupEmbeds.length) return;
    renderServerButtons([...activeServers, ...activeBackupEmbeds]);
    toast(`Showing ${activeBackupEmbeds.length} backup web embeds`);
  });

  window.cinemaxNative?.onMediaKey?.((key) => {
    if (document.getElementById('playerModal')?.classList.contains('hidden')) return;
    if (key === 'playpause' && v) {
      if (v.paused) v.play().catch(() => {});
      else v.pause();
    } else if (key === 'next') {
      document.getElementById('hudNextEpBtn')?.click();
    }
  });

  document.addEventListener('keydown', (e) => {
    const pModal = document.getElementById('playerModal');
    if (!pModal || pModal.classList.contains('hidden')) return;
    if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    showHudTemporarily();

    if (e.key === ' ') {
      e.preventDefault();
      if (v) (v.paused ? v.play().catch(() => {}) : v.pause());
    } else if (e.key.toLowerCase() === 'f') {
      window.cinemaxNative?.toggleFullscreen();
    } else if (e.key === 'ArrowRight' && v) {
      v.currentTime += 10;
    } else if (e.key === 'ArrowLeft' && v) {
      v.currentTime = Math.max(0, v.currentTime - 10);
    } else if (e.key.toLowerCase() === 'm') {
      muteBtn?.click();
    } else if (e.key.toLowerCase() === 'i') {
      document.getElementById('playerStatsBtn')?.click();
    } else if (e.key.toLowerCase() === 'g') {
      adjustSubtitleOffset(-100);
    } else if (e.key.toLowerCase() === 'h') {
      adjustSubtitleOffset(100);
    } else if (e.key === 'Escape') {
      closePlayer();
    } else if (activeMediaContext?.isLive && onLiveSwitchCb && liveChannelPool.length > 1) {
      if (e.key === 'PageUp' || e.key === 'ArrowUp') {
        const idx = Math.max(0, liveChannelPool.findIndex((c) => c.id === activeMediaContext.channelId));
        onLiveSwitchCb(liveChannelPool[(idx - 1 + liveChannelPool.length) % liveChannelPool.length]);
      } else if (e.key === 'PageDown' || e.key === 'ArrowDown') {
        const idx = Math.max(0, liveChannelPool.findIndex((c) => c.id === activeMediaContext.channelId));
        onLiveSwitchCb(liveChannelPool[(idx + 1) % liveChannelPool.length]);
      } else if (/^\d$/.test(e.key)) {
        zapBuffer += e.key;
        clearTimeout(zapTimer);
        toast(`Channel #${zapBuffer}...`, 1100);
        zapTimer = setTimeout(() => {
          const chIdx = Number(zapBuffer) - 1;
          zapBuffer = '';
          if (chIdx >= 0 && chIdx < liveChannelPool.length) onLiveSwitchCb(liveChannelPool[chIdx]);
        }, 700);
      }
    }
  });
}

function renderServerButtons(list) {
  const sBar = document.getElementById('playerServersBar');
  if (!sBar) return;
  sBar.innerHTML = list.map((s, idx) => `
    <button class="pill-btn sm ${idx === activeStreamIndex ? 'crimson' : ''}" data-sidx="${idx}">
      ${s.isEmbed ? '🌐' : '⚡'} ${esc(s.serverName)} • ${esc(s.quality || 'HD')}
    </button>
  `).join('');
  sBar.querySelectorAll('button').forEach((btn) => {
    btn.onclick = async () => {
      const idx = Number(btn.dataset.sidx);
      const chosen = list[idx];
      if (!chosen) return;
      sBar.querySelectorAll('button').forEach((b) => b.classList.remove('crimson'));
      btn.classList.add('crimson');
      activeStreamIndex = idx;

      if (chosen.isEmbed && window.cinemaxNative?.sniffEmbed) {
        const statusEl = document.getElementById('playerOverlayStatus');
        statusEl.textContent = `⏳ Extracting direct stream from ${chosen.serverName}...`;
        statusEl.classList.remove('hidden');
        const sniffed = await window.cinemaxNative.sniffEmbed(chosen).catch(() => null);
        if (sniffed?.url) {
          toast(`✅ Extracted direct stream from ${chosen.serverName}`);
          return attachStream(sniffed);
        }
      }
      attachStream(chosen);
    };
  });
}

async function attachStream(stream) {
  destroyCurrentMedia();
  activeStreamObj = stream;

  const v = document.getElementById('mainVideo');
  const embedHost = document.getElementById('embedHost');
  const statusEl = document.getElementById('playerOverlayStatus');
  const qSel = document.getElementById('hudQualitySelect');
  const aSel = document.getElementById('hudAudioSelect');
  const dlBtn = document.getElementById('hudDownloadBtn');
  const vlcBtn = document.getElementById('playerVlcBtn');

  qSel?.classList.add('hidden');
  aSel?.classList.add('hidden');
  if (qSel) qSel.innerHTML = '';
  if (aSel) aSel.innerHTML = '';

  if (stream.headers && Object.keys(stream.headers).length && window.cinemaxNative?.registerStreamHeaders) {
    await window.cinemaxNative.registerStreamHeaders(stream.url, stream.headers);
  }

  if (stream.isEmbed) {
    v.classList.add('hidden');
    document.getElementById('playerHud')?.classList.add('hidden');
    embedHost.classList.remove('hidden');
    dlBtn?.classList.add('hidden');
    vlcBtn?.classList.add('hidden');
    statusEl.classList.add('hidden');
    embedHost.innerHTML = `<webview src="${esc(stream.url)}" allowpopups style="width:100%;height:100%"></webview>`;
    return;
  }

  embedHost.classList.add('hidden');
  v.classList.remove('hidden');
  document.getElementById('playerHud')?.classList.remove('hidden');
  statusEl.textContent = `⏳ Connecting ${stream.serverName || 'stream'}...`;
  statusEl.classList.remove('hidden');

  vlcBtn?.classList.remove('hidden');

  const canDownload = !!stream.url && !activeMediaContext?.isLive && !String(stream.url).startsWith('file://');
  dlBtn?.classList.toggle('hidden', !canDownload);
  if (dlBtn) {
    dlBtn.onclick = async () => {
      if (window.cinemaxNative?.startDownload) {
        const res = await window.cinemaxNative.startDownload({
          title: activeMediaContext?.title || 'CinemaX Video',
          url: stream.downloadUrl || stream.url,
          quality: stream.quality || 'HD',
          isHls: !!stream.isHls || /\.m3u8(\?|$)/i.test(stream.url),
          headers: stream.headers || {},
        });
        if (res?.ok) toast('⬇ Added to Offline Downloads Manager!');
        else toast(res?.error || 'Download failed');
      }
    };
  }

  const url = stream.url;
  const isHls = !!stream.isHls || /\.m3u8/i.test(url) || url.includes('m3u8-proxy');

  const tryAutoAdvance = () => {
    const nextIdx = activeStreamIndex + 1;
    const pool = activeServers;
    if (nextIdx < pool.length && !activeMediaContext?.isLive) {
      const next = pool[nextIdx];
      activeStreamIndex = nextIdx;
      const btns = document.querySelectorAll('#playerServersBar button');
      btns.forEach((b, i) => b.classList.toggle('crimson', i === nextIdx));
      toast(`Switching to ${next.serverName}...`, 1500);
      attachStream(next);
      return true;
    }
    return false;
  };

  if (isHls && window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({ enableWorker: true, lowLatencyMode: !!activeMediaContext?.isLive });
    activeHls = hls;
    hls.loadSource(url);
    hls.attachMedia(v);
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      statusEl.classList.add('hidden');
      v.play().catch(() => {});
      if (hls.levels?.length > 1 && qSel) {
        qSel.innerHTML = `<option value="-1">Auto</option>` +
          hls.levels.map((l, idx) => `<option value="${idx}">${l.height ? l.height + 'p' : 'L' + (idx + 1)}</option>`).join('');
        qSel.classList.remove('hidden');
      }
      if (hls.audioTracks?.length > 1 && aSel) {
        aSel.innerHTML = hls.audioTracks.map((a, idx) => `<option value="${idx}">🔊 ${esc(a.name || a.lang || 'Track ' + (idx + 1))}</option>`).join('');
        aSel.classList.remove('hidden');
      }
    });
    hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, () => {
      if (hls.audioTracks?.length > 1 && aSel) {
        aSel.innerHTML = hls.audioTracks.map((a, idx) => `<option value="${idx}">🔊 ${esc(a.name || a.lang || 'Track ' + (idx + 1))}</option>`).join('');
        aSel.classList.remove('hidden');
      }
    });
    hls.on(window.Hls.Events.ERROR, (_e, data) => {
      if (data.fatal) {
        if (!tryAutoAdvance()) {
          statusEl.textContent = '⚠ Stream offline — switch server or open in VLC/MPV';
          statusEl.classList.remove('hidden');
        }
      }
    });
  } else {
    v.src = url;
    v.oncanplay = () => {
      statusEl.classList.add('hidden');
      v.play().catch(() => {});
    };
    v.onerror = () => {
      if (!tryAutoAdvance()) {
        statusEl.textContent = stream.isMkv
          ? '⚠ MKV/HEVC/AC3 codec unsupported in browser — click "▶ VLC / MPV" above to play directly!'
          : '⚠ Playback failed — switch server or click "▶ VLC / MPV" above';
        statusEl.classList.remove('hidden');
      }
    };
  }

  clearInterval(statsTimer);
  statsTimer = setInterval(updateStatsHud, 1000);
  updateMediaSession();
  window.cinemaxNative?.setDiscordActivity({
    details: activeMediaContext?.title || 'Watching CinemaX',
    state: `${stream.serverName || 'CinemaX'} • ${stream.quality || 'HD'}`,
  }).catch(() => {});

  clearInterval(watchCoinTimer);
  watchCoinTimer = setInterval(async () => {
    try { await userApi('rewards/watch-tick', 'POST', {}); } catch { /* Non-fatal */ }
  }, 120000);
}

export async function openVodPlayer({
  title,
  meta = '',
  streams = [],
  embeds = [],
  item = null,
  subCtx = {},
  episodes = [],
  currentEpIndex = 0,
  onSelectEpisode = null,
  extracting = false,
}) {
  activeServers = streams || [];
  activeBackupEmbeds = embeds || [];
  activeStreamIndex = 0;
  activeMediaContext = { title, meta, item, isLive: false, subCtx };
  clearSubtitles();

  document.getElementById('playerLiveDot').classList.add('hidden');
  document.getElementById('playerTitle').textContent = title;
  document.getElementById('playerMeta').textContent = meta;
  document.getElementById('playerSidePanel').classList.add('hidden');

  const extBadge = document.getElementById('playerExtractBadge');
  extBadge.classList.toggle('hidden', !extracting);
  extBadge.textContent = '⚡ Extracting direct streams...';

  const backupBtn = document.getElementById('playerBackupEmbedsBtn');
  backupBtn.classList.toggle('hidden', !activeBackupEmbeds.length || !activeServers.length);

  const nextBtn = document.getElementById('hudNextEpBtn');
  if (episodes.length > 1 && currentEpIndex + 1 < episodes.length && typeof onSelectEpisode === 'function') {
    nextBtn.classList.remove('hidden');
    nextBtn.onclick = () => onSelectEpisode(currentEpIndex + 1);
  } else {
    nextBtn.classList.add('hidden');
  }

  const epBar = document.getElementById('playerEpisodesBar');
  if (episodes.length && typeof onSelectEpisode === 'function') {
    epBar.classList.remove('hidden');
    epBar.innerHTML = episodes.map((ep, idx) => `
      <button class="pill-btn sm ${idx === currentEpIndex ? 'active' : ''}" data-epidx="${idx}">
        EP ${esc(ep.ep || ep.episode_number || idx + 1)}
      </button>
    `).join('');
    epBar.querySelectorAll('button').forEach((b) => {
      b.onclick = () => onSelectEpisode(Number(b.dataset.epidx));
    });
  } else {
    epBar.classList.add('hidden');
    epBar.innerHTML = '';
  }

  document.getElementById('playerModal').classList.remove('hidden');

  if (activeServers.length) {
    renderServerButtons(activeServers);
    await attachStream(activeServers[0]);
  } else if (extracting) {
    destroyCurrentMedia();
    document.getElementById('playerServersBar').innerHTML = `<span style="color:var(--cyan);font-size:12px">⚡ Running parallel providers (BDIX, Fojik, HDHub4u, BollyFlix, VidBolt, OneTouchTV, DahmerMovies)...</span>`;
    const statusEl = document.getElementById('playerOverlayStatus');
    statusEl.textContent = '⚡ Resolving fastest direct servers...';
    statusEl.classList.remove('hidden');
  } else if (activeBackupEmbeds.length) {
    activeServers = activeBackupEmbeds;
    renderServerButtons(activeServers);
    await attachStream(activeServers[0]);
  } else {
    document.getElementById('playerOverlayStatus').textContent = '⚠ No playable streams found for this title.';
    document.getElementById('playerOverlayStatus').classList.remove('hidden');
  }
}

export async function updateVodStreamsLive({ direct = [], embeds = [], stageLabel = '', done = false }) {
  if (document.getElementById('playerModal')?.classList.contains('hidden')) return;
  const extBadge = document.getElementById('playerExtractBadge');
  if (extBadge) {
    extBadge.classList.toggle('hidden', done);
    if (!done && stageLabel) extBadge.textContent = `⚡ Found ${stageLabel}... (${direct.length})`;
  }
  activeBackupEmbeds = embeds || activeBackupEmbeds;

  if (direct.length) {
    const wasEmpty = !activeStreamObj;
    const prevUrl = activeStreamObj?.url || '';
    activeServers = direct;
    const newIdx = prevUrl ? Math.max(0, activeServers.findIndex((s) => s.url === prevUrl)) : 0;
    activeStreamIndex = newIdx;
    renderServerButtons(activeServers);
    document.getElementById('playerBackupEmbedsBtn')?.classList.toggle('hidden', !activeBackupEmbeds.length);
    if (wasEmpty) {
      await attachStream(activeServers[0]);
    }
  } else if (done) {
    if (activeBackupEmbeds.length) {
      toast('Direct sources unavailable — sniffing / loading backup embed...');
      const firstEmb = activeBackupEmbeds[0];
      const sniffed = window.cinemaxNative?.sniffEmbed ? await window.cinemaxNative.sniffEmbed(firstEmb).catch(() => null) : null;
      if (sniffed?.url) {
        activeServers = [sniffed];
        activeStreamIndex = 0;
        renderServerButtons(activeServers);
        await attachStream(sniffed);
      } else {
        activeServers = activeBackupEmbeds;
        activeStreamIndex = 0;
        renderServerButtons(activeServers);
        await attachStream(activeServers[0]);
      }
    } else {
      document.getElementById('playerOverlayStatus').textContent = '⚠ All direct providers returned no streams for this title.';
      document.getElementById('playerOverlayStatus').classList.remove('hidden');
    }
  }
}

export async function openLiveChannelWatch(channel, onOpenChannel, pool = []) {
  liveChannelPool = Array.isArray(pool) && pool.length ? pool : [channel];
  onLiveSwitchCb = onOpenChannel;
  activeMediaContext = { title: channel.title, channelId: channel.id, isLive: true };
  clearSubtitles();

  document.getElementById('playerLiveDot').classList.remove('hidden');
  document.getElementById('playerTitle').textContent = channel.title;
  document.getElementById('playerMeta').textContent = `${countryToFlag(channel.country)} ${channel.country} • ${channel.category} (PgUp/PgDn to zap)`;
  document.getElementById('playerEpisodesBar').classList.add('hidden');
  document.getElementById('playerExtractBadge').classList.add('hidden');
  document.getElementById('playerBackupEmbedsBtn').classList.add('hidden');
  document.getElementById('hudNextEpBtn').classList.add('hidden');

  const side = document.getElementById('playerSidePanel');
  side.classList.remove('hidden');
  side.innerHTML = `<div style="color:var(--muted);padding:16px">⏳ Loading schedule &amp; related channels...</div>`;

  document.getElementById('playerModal').classList.remove('hidden');

  try {
    const r = await userApi(`live/watch?id=${channel.id}`, 'GET');
    const fullCh = r.channel || channel;
    const rel = r.related || [];
    const epg = r.epg || [];
    const mainStream = {
      serverName: 'Primary Live Feed',
      quality: 'LIVE',
      url: fullCh.streamUrl || channel.streamUrl,
      isEmbed: false,
      isHls: true,
      headers: fullCh.headers || {},
    };
    activeServers = [mainStream];
    activeStreamIndex = 0;
    renderServerButtons(activeServers);
    await attachStream(mainStream);

    const epgHtml = epg.length
      ? epg.map((e, i) => `
          <div class="epg-card ${i === 0 ? 'now' : ''}">
            <div style="font-size:11px;color:${i === 0 ? '#FCA5A5' : 'var(--gold)'};font-weight:700">
              ${i === 0 ? '🔴 ON NOW' : esc(e.startTimeLabel || 'UPCOMING')} • ${esc(e.endTimeLabel || '')}
            </div>
            <div style="font-weight:700;font-size:13px;margin-top:2px">${esc(e.title)}</div>
            <div style="font-size:11.5px;color:var(--muted);margin-top:2px">${esc(e.description || '')}</div>
            ${i === 0 ? `<div class="epg-progress"><div style="width:${Number(e.progressPct || 40)}%"></div></div>` : ''}
          </div>
        `).join('')
      : `<div class="epg-card">24/7 Continuous Broadcast</div>`;

    const relHtml = rel.map((c, i) => `
      <button class="pill-btn sm" style="width:100%;justify-content:space-between;margin-bottom:6px;border-radius:10px" data-ridx="${i}">
        <span>${countryToFlag(c.country)} ${esc(c.title)}</span>
        <span style="color:var(--cyan)">${esc(c.category)}</span>
      </button>
    `).join('');

    side.innerHTML = `
      <h4 style="margin:0 0 10px">📅 TV Guide (EPG)</h4>
      ${epgHtml}
      <h4 style="margin:16px 0 8px">📡 Related Channels (${rel.length})</h4>
      ${relHtml}
    `;
    side.querySelectorAll('[data-ridx]').forEach((b) => {
      b.onclick = () => {
        const next = rel[Number(b.dataset.ridx)];
        if (next && onOpenChannel) onOpenChannel(next);
      };
    });
  } catch (err) {
    side.innerHTML = `<div style="color:var(--muted)">${esc(err.message)}</div>`;
    if (channel.streamUrl) {
      await attachStream({ serverName: 'Direct Live', quality: 'LIVE', url: channel.streamUrl, isHls: true, headers: channel.headers || {} });
    }
  }
}

/* ============================================================================
 * LIVE TV 2x2 QUAD MULTI-VIEW THEATER
 * ========================================================================== */
function destroyMultiView() {
  for (const h of multiHlsInstances) {
    try { h.destroy(); } catch { /* Ignore */ }
  }
  multiHlsInstances = [];
  const grid = document.getElementById('multiViewGrid');
  if (grid) grid.innerHTML = '';
}

export function openLiveMultiView(channels = []) {
  const pool = (channels || []).filter((c) => !c.locked && c.streamUrl);
  if (!pool.length) return toast('No unlocked Live TV channels available for Multi-View');

  const modal = document.getElementById('multiViewModal');
  const grid = document.getElementById('multiViewGrid');
  destroyMultiView();
  modal.classList.remove('hidden');

  const selected = [0, 1, 2, 3].map((i) => pool[i % pool.length]);
  let audioSlot = 0;

  const paintTiles = () => {
    for (const h of multiHlsInstances) { try { h.destroy(); } catch {} }
    multiHlsInstances = [];

    grid.innerHTML = selected.map((ch, idx) => `
      <div class="mv-tile ${idx === audioSlot ? 'audio-active' : ''}" data-slot="${idx}">
        <div class="mv-tile-bar">
          <select class="select-sm" data-mvsel="${idx}">
            ${pool.slice(0, 120).map((c) => `<option value="${c.id}" ${c.id === ch.id ? 'selected' : ''}>${countryToFlag(c.country)} ${esc(c.title)}</option>`).join('')}
          </select>
          <button class="pill-btn sm ${idx === audioSlot ? 'crimson' : ''}" data-mvaudio="${idx}">${idx === audioSlot ? '🔊 Audio' : '🔇 Muted'}</button>
        </div>
        <video id="mvVideo${idx}" autoplay playsinline></video>
      </div>
    `).join('');

    selected.forEach((ch, idx) => {
      const vid = grid.querySelector(`#mvVideo${idx}`);
      if (!vid) return;
      vid.muted = idx !== audioSlot;
      if (ch.headers && window.cinemaxNative?.registerStreamHeaders) {
        window.cinemaxNative.registerStreamHeaders(ch.streamUrl, ch.headers).catch(() => {});
      }
      if (window.Hls && window.Hls.isSupported() && (/\.m3u8/i.test(ch.streamUrl) || ch.streamUrl.includes('m3u8'))) {
        const hls = new window.Hls({ enableWorker: true, lowLatencyMode: true });
        hls.loadSource(ch.streamUrl);
        hls.attachMedia(vid);
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => vid.play().catch(() => {}));
        multiHlsInstances.push(hls);
      } else {
        vid.src = ch.streamUrl;
        vid.play().catch(() => {});
      }
    });

    grid.querySelectorAll('[data-mvsel]').forEach((sel) => {
      sel.onchange = () => {
        const slot = Number(sel.dataset.mvsel);
        const found = pool.find((c) => String(c.id) === sel.value);
        if (found) {
          selected[slot] = found;
          paintTiles();
        }
      };
    });

    grid.querySelectorAll('[data-mvaudio]').forEach((btn) => {
      btn.onclick = () => {
        audioSlot = Number(btn.dataset.mvaudio);
        grid.querySelectorAll('video').forEach((v, idx) => { v.muted = idx !== audioSlot; });
        grid.querySelectorAll('.mv-tile').forEach((t, idx) => t.classList.toggle('audio-active', idx === audioSlot));
        grid.querySelectorAll('[data-mvaudio]').forEach((b, idx) => {
          b.classList.toggle('crimson', idx === audioSlot);
          b.textContent = idx === audioSlot ? '🔊 Audio' : '🔇 Muted';
        });
      };
    });
  };

  paintTiles();
  document.getElementById('multiViewCloseBtn').onclick = () => {
    destroyMultiView();
    modal.classList.add('hidden');
  };
}
