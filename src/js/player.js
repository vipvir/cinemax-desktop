import { countryToFlag, esc, imgUrl, recordWatchProgress, tmdbGet, toast, userApi } from './api.js';
import { adjustSubtitleOffset, clearSubtitles, loadSubtitleFromString, toggleSubtitleDrawer, updateSubtitleFrame } from './subtitles.js';
import { openSyncAndPartyModal, startWatchPartySync, stopWatchPartyLoop } from './partyQr.js';

let activeHls = null;
let watchCoinTimer = null;
let activeServers = [];
let activeBackupEmbeds = [];
let activeStreamIndex = 0;
let activeStreamObj = null;
let activeMediaContext = null;
let zenTimer = null;
let statsTimer = null;
let connectWatchdog = null;
let audioCheckTimer = null;
let upNextTimer = null;
let upNextDismissed = false;
let autoNextEnabled = true;
let isMiniPip = false;
let speedIdx = 0;
let aspectIdx = 0;
let boostIdx = 0;
let audioCtx = null;
let gainNode = null;
let mediaSrcNode = null;
let decoderMode = 'swhw';
let ffmpegAvailable = false;
let liveChannelPool = [];
let onLiveSwitchCb = null;
let zapBuffer = '';
let zapTimer = null;
let multiHlsInstances = [];
let triedProxyFallbackForUrl = new Set();

const SPEEDS = [1.0, 1.25, 1.5, 2.0, 0.75];
const ASPECTS = [
  { label: 'Fit', fit: 'contain' },
  { label: 'Fill', fit: 'cover' },
  { label: 'Stretch', fit: 'fill' },
];
const BOOSTS = [1.0, 1.5, 2.0];
const DECODER_LABELS = { swhw: '⚙ SW+HW', hw: '⚙ HW', sw: '⚙ SW' };

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}

function wakeZenControls() {
  const shell = document.getElementById('playerShell');
  if (!shell) return;
  shell.classList.remove('zen-hidden');
  clearTimeout(zenTimer);
  const v = document.getElementById('mainVideo');
  const anyDrawerOpen =
    !document.getElementById('subDrawer')?.classList.contains('hidden') ||
    !document.getElementById('decoderPopover')?.classList.contains('hidden');
  if (v && !v.paused && !isMiniPip && !anyDrawerOpen && !activeStreamObj?.isEmbed) {
    zenTimer = setTimeout(() => {
      if (!isMiniPip && document.getElementById('playerModal') && !document.getElementById('playerModal').classList.contains('hidden')) {
        shell.classList.add('zen-hidden');
      }
    }, 2600);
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
  } catch { /* Graceful fallback */ }
}

function clearUpNextOverlay() {
  clearInterval(upNextTimer);
  upNextTimer = null;
  document.getElementById('upNextOverlay')?.classList.add('hidden');
}

function destroyCurrentMedia() {
  clearTimeout(connectWatchdog);
  clearTimeout(audioCheckTimer);
  window.cinemaxNative?.stopDecoderProxy?.().catch(() => {});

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
  clearTimeout(zenTimer);
  clearUpNextOverlay();
  clearSubtitles();
  stopWatchPartyLoop();

  if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {});
  }

  isMiniPip = false;
  const pModal = document.getElementById('playerModal');
  pModal?.classList.remove('mini-pip');
  if (pModal) {
    pModal.style.left = '';
    pModal.style.top = '';
    pModal.style.right = '';
    pModal.style.bottom = '';
  }
  document.getElementById('miniFloatingControls')?.classList.add('hidden');

  const v = document.getElementById('mainVideo');
  if (activeMediaContext?.item && v && v.currentTime > 5) {
    recordWatchProgress(activeMediaContext.item, v.currentTime, v.duration || 0);
  }
  destroyCurrentMedia();
  document.getElementById('playerShell')?.classList.remove('zen-hidden');
  document.getElementById('subDrawer')?.classList.add('hidden');
  document.getElementById('decoderPopover')?.classList.add('hidden');
  document.getElementById('statsHud')?.classList.add('hidden');
  pModal?.classList.add('hidden');
  window.cinemaxNative?.toggleFullscreen(false).catch(() => {});
  window.cinemaxNative?.setDiscordActivity({ details: 'Browsing CinemaX', state: 'Movies, Series & Live TV' }).catch(() => {});
}

export function setMiniPip(flag = null) {
  const modal = document.getElementById('playerModal');
  const miniBar = document.getElementById('miniFloatingControls');
  if (!modal || modal.classList.contains('hidden')) return;
  const next = typeof flag === 'boolean' ? flag : !isMiniPip;
  isMiniPip = next;

  if (next) {
    window.cinemaxNative?.toggleFullscreen(false).catch(() => {});
    document.getElementById('playerShell')?.classList.remove('zen-hidden');
    document.getElementById('subDrawer')?.classList.add('hidden');
    document.getElementById('decoderPopover')?.classList.add('hidden');
    modal.classList.add('mini-pip');
    miniBar?.classList.remove('hidden');
    document.getElementById('miniTitle').textContent = activeMediaContext?.title || 'CinemaX';
  } else {
    modal.classList.remove('mini-pip');
    modal.style.left = '';
    modal.style.top = '';
    modal.style.right = '';
    modal.style.bottom = '';
    miniBar?.classList.add('hidden');
    wakeZenControls();
  }
}

async function triggerOsDesktopPip() {
  const v = document.getElementById('mainVideo');
  if (!v || !document.pictureInPictureEnabled) {
    toast('System PiP is not available on this stream');
    return;
  }
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await v.requestPictureInPicture();
  } catch (err) {
    toast(`Desktop PiP unavailable: ${err.message}`);
  }
}

function makeMiniDraggable() {
  const dragBar = document.getElementById('miniDragBar');
  const modal = document.getElementById('playerModal');
  if (!dragBar || !modal) return;
  let dragging = false;
  let ox = 0;
  let oy = 0;

  dragBar.addEventListener('mousedown', (e) => {
    if (!isMiniPip || e.target.closest('button')) return;
    dragging = true;
    const rect = modal.getBoundingClientRect();
    ox = e.clientX - rect.left;
    oy = e.clientY - rect.top;
    modal.style.right = 'auto';
    modal.style.bottom = 'auto';
    modal.style.left = `${rect.left}px`;
    modal.style.top = `${rect.top}px`;
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging || !isMiniPip) return;
    const x = Math.max(8, Math.min(window.innerWidth - modal.offsetWidth - 8, e.clientX - ox));
    const y = Math.max(60, Math.min(window.innerHeight - modal.offsetHeight - 8, e.clientY - oy));
    modal.style.left = `${x}px`;
    modal.style.top = `${y}px`;
  });
  window.addEventListener('mouseup', () => { dragging = false; });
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
    <div>Decoder: ${decoderMode.toUpperCase()} ${ffmpegAvailable ? '(FFmpeg Ready)' : '(Browser Native)'}</div>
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
    navigator.mediaSession.setActionHandler('nexttrack', () => triggerNextEpisode());
  } catch { /* Ignore */ }
}

function triggerNextEpisode() {
  clearUpNextOverlay();
  if (!activeMediaContext || activeMediaContext.isLive) return false;
  const ctx = activeMediaContext;
  if (Array.isArray(ctx.episodes) && ctx.currentEpIndex + 1 < ctx.episodes.length && typeof ctx.onSelectEpisode === 'function') {
    ctx.onSelectEpisode(ctx.currentEpIndex + 1, ctx.currentSeason);
    return true;
  }
  // Roll to next season Episode 1 if TMDB seasons exist!
  if (Array.isArray(ctx.seasons) && ctx.seasons.length && typeof ctx.onSelectSeasonEpisode === 'function') {
    const curSIdx = ctx.seasons.findIndex((s) => Number(s.season_number) === Number(ctx.currentSeason));
    if (curSIdx >= 0 && curSIdx + 1 < ctx.seasons.length) {
      const nextSeason = ctx.seasons[curSIdx + 1].season_number;
      toast(`▶ Rolling into Season ${nextSeason} Episode 1`);
      ctx.onSelectSeasonEpisode(nextSeason, 1);
      return true;
    }
  }
  return false;
}

function maybeShowUpNextCountdown() {
  if (!autoNextEnabled || upNextDismissed || activeMediaContext?.isLive) return;
  if (upNextTimer) return;

  const ctx = activeMediaContext;
  let nextLabel = '';
  if (Array.isArray(ctx?.episodes) && ctx.currentEpIndex + 1 < ctx.episodes.length) {
    const nxt = ctx.episodes[ctx.currentEpIndex + 1];
    nextLabel = `EP ${nxt.ep || nxt.episode_number || ctx.currentEpIndex + 2}${nxt.name ? ': ' + nxt.name : ''}`;
  } else if (Array.isArray(ctx?.seasons)) {
    const curSIdx = ctx.seasons.findIndex((s) => Number(s.season_number) === Number(ctx.currentSeason));
    if (curSIdx >= 0 && curSIdx + 1 < ctx.seasons.length) {
      nextLabel = `Season ${ctx.seasons[curSIdx + 1].season_number} • Episode 1`;
    }
  }
  if (!nextLabel) return;

  const ov = document.getElementById('upNextOverlay');
  const metaEl = document.getElementById('upNextMeta');
  const cdEl = document.getElementById('upNextCountdown');
  if (!ov || !metaEl || !cdEl) return;

  let left = 6;
  metaEl.textContent = nextLabel;
  cdEl.textContent = String(left);
  ov.classList.remove('hidden');

  document.getElementById('upNextPlayNowBtn').onclick = () => triggerNextEpisode();
  document.getElementById('upNextCancelBtn').onclick = () => {
    upNextDismissed = true;
    clearUpNextOverlay();
  };

  upNextTimer = setInterval(() => {
    left--;
    if (left <= 0) {
      triggerNextEpisode();
    } else if (cdEl) {
      cdEl.textContent = String(left);
    }
  }, 1000);
}

async function openDecoderPopover() {
  const pop = document.getElementById('decoderPopover');
  const sub = document.getElementById('subDrawer');
  if (!pop) return;
  sub?.classList.add('hidden');
  if (!pop.classList.contains('hidden')) {
    pop.classList.add('hidden');
    wakeZenControls();
    return;
  }

  const info = await window.cinemaxNative?.getDecoderInfo?.().catch(() => null);
  if (info) {
    decoderMode = info.mode || decoderMode;
    ffmpegAvailable = !!info.ffmpegAvailable;
  }

  pop.classList.remove('hidden');
  wakeZenControls();

  const modes = [
    { key: 'swhw', label: '⚡ SW + HW Hybrid (Recommended)', desc: 'GPU video + Software AAC Audio Fix' },
    { key: 'hw', label: '🚀 HW (GPU Accelerated)', desc: 'Maximum battery/CPU efficiency' },
    { key: 'sw', label: '🧩 SW (Software Safe Mode)', desc: 'Strict software decode (restarts flag on next launch)' },
  ];

  pop.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <b>⚙ Video &amp; Audio Decoder Engine</b>
      <button class="icon-mini" id="decCloseBtn">✕</button>
    </div>
    <div style="font-size:11.5px;color:${ffmpegAvailable ? 'var(--green)' : 'var(--gold)'};margin-bottom:10px">
      ${ffmpegAvailable
        ? '✅ FFmpeg Audio Bridge Active (AC3/DTS/EAC3 -> AAC in-app)'
        : '⚠ FFmpeg not found on PC — audio fix uses next server or VLC/MPV'}
    </div>
    <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px">
      ${modes.map((m) => `
        <button class="pill-btn sm ${decoderMode === m.key ? 'crimson' : ''}" style="justify-content:space-between;border-radius:10px;padding:8px 10px" data-decm="${m.key}">
          <span>${esc(m.label)}</span>
          <small style="opacity:0.75">${decoderMode === m.key ? 'ACTIVE' : ''}</small>
        </button>
      `).join('')}
    </div>
    <div style="border-top:1px solid var(--glass-border);padding-top:10px;display:flex;flex-direction:column;gap:7px">
      ${!ffmpegAvailable ? `<button class="pill-btn sm cyan" id="decInstallFfmpegBtn">⬇ Enable Built-in SW/Audio Codec Engine</button>` : ''}
      <button class="pill-btn sm blue" id="decFixAudioBtn">🔊 Fix Missing Audio Now (SW Audio Proxy)</button>
      <button class="pill-btn sm green" id="decFullSwBtn">🧩 Force Full SW H.264/AAC Remux</button>
      <button class="pill-btn sm gold" id="decLaunchVlcBtn">▶ Open Current Stream in VLC / MPV</button>
    </div>
  `;

  pop.querySelector('#decCloseBtn').onclick = () => pop.classList.add('hidden');
  pop.querySelector('#decInstallFfmpegBtn')?.addEventListener('click', async () => {
    toast('⏳ Downloading FFmpeg Audio/Video Codec Engine...');
    const res = await window.cinemaxNative?.installFfmpegCodec?.().catch(() => null);
    if (res?.ok) {
      ffmpegAvailable = true;
      toast('✅ Codec Engine Installed! Applying Audio Fix...');
      pop.classList.add('hidden');
      applyDecoderProxyOnCurrent('audio-fix');
    } else {
      toast(res?.error || 'Could not install automatically — use VLC / MPV');
    }
  });
  pop.querySelectorAll('[data-decm]').forEach((b) => {
    b.onclick = async () => {
      const m = b.dataset.decm;
      const res = await window.cinemaxNative?.setDecoderMode?.(m).catch(() => null);
      decoderMode = res?.mode || m;
      const btn = document.getElementById('hudDecoderBtn');
      if (btn) btn.textContent = DECODER_LABELS[decoderMode] || '⚙ SW+HW';
      toast(`Decoder set to ${decoderMode.toUpperCase()}`);
      pop.classList.add('hidden');
    };
  });
  pop.querySelector('#decFixAudioBtn').onclick = () => { pop.classList.add('hidden'); applyDecoderProxyOnCurrent('audio-fix'); };
  pop.querySelector('#decFullSwBtn').onclick = () => { pop.classList.add('hidden'); applyDecoderProxyOnCurrent('full-sw'); };
  pop.querySelector('#decLaunchVlcBtn').onclick = () => { pop.classList.add('hidden'); document.getElementById('playerVlcBtn')?.click(); };
}

async function applyDecoderProxyOnCurrent(transcodeMode = 'audio-fix') {
  if (!activeStreamObj?.url) return;
  const rawOrigUrl = activeStreamObj.originalUrl || activeStreamObj.url;
  const r = await window.cinemaxNative?.proxyStreamDecoder?.({
    url: rawOrigUrl,
    headers: activeStreamObj.headers || {},
    mode: transcodeMode,
  }).catch(() => null);

  if (r?.ok && r.proxyUrl) {
    toast(`🔊 Re-streaming via ${transcodeMode === 'full-sw' ? 'Full SW' : 'SW+HW Audio Fix'}...`);
    await attachStream({
      ...activeStreamObj,
      originalUrl: rawOrigUrl,
      url: r.proxyUrl,
      isHls: false,
      isDirectFile: true,
      isProxyRemux: true,
    });
  } else {
    toast(r?.error || 'Audio proxy unavailable — switching server or opening VLC/MPV');
    if (!tryAdvanceServer('decoder audio fallback')) {
      document.getElementById('playerVlcBtn')?.click();
    }
  }
}

export async function setupPlayerControls() {
  const v = document.getElementById('mainVideo');
  const shell = document.getElementById('playerShell');
  const stage = document.getElementById('videoStage');
  const hudPlay = document.getElementById('hudPlayBtn');
  const hudTime = document.getElementById('hudTimeText');
  const fill = document.getElementById('hudProgressFill');
  const buffered = document.getElementById('hudProgressBuffered');
  const progWrap = document.getElementById('hudProgressWrap');
  const hoverTime = document.getElementById('hudHoverTime');
  const volSlider = document.getElementById('hudVolSlider');
  const muteBtn = document.getElementById('hudMuteBtn');

  makeMiniDraggable();

  const decInfo = await window.cinemaxNative?.getDecoderInfo?.().catch(() => null);
  if (decInfo) {
    decoderMode = decInfo.mode || 'swhw';
    ffmpegAvailable = !!decInfo.ffmpegAvailable;
    const decBtn = document.getElementById('hudDecoderBtn');
    if (decBtn) decBtn.textContent = DECODER_LABELS[decoderMode] || '⚙ SW+HW';
  }

  document.getElementById('playerCloseBtn')?.addEventListener('click', closePlayer);
  document.getElementById('miniCloseBtn')?.addEventListener('click', closePlayer);
  document.getElementById('miniExpandBtn')?.addEventListener('click', () => setMiniPip(false));
  document.getElementById('playerMiniBtn')?.addEventListener('click', () => setMiniPip());
  document.getElementById('playerOsPipBtn')?.addEventListener('click', triggerOsDesktopPip);
  document.getElementById('miniOsPipBtn')?.addEventListener('click', triggerOsDesktopPip);
  document.getElementById('hudFullscreenBtn')?.addEventListener('click', () => window.cinemaxNative?.toggleFullscreen());
  document.getElementById('hudBack10Btn')?.addEventListener('click', () => { if (v) v.currentTime = Math.max(0, v.currentTime - 10); });
  document.getElementById('hudFwd10Btn')?.addEventListener('click', () => { if (v) v.currentTime += 10; });

  document.getElementById('playerEpisodesDrawerBtn')?.addEventListener('click', () => {
    const sp = document.getElementById('playerSidePanel');
    sp?.classList.toggle('hidden');
  });

  const togglePlay = () => {
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    wakeZenControls();
  };
  hudPlay?.addEventListener('click', togglePlay);
  document.getElementById('miniPlayBtn')?.addEventListener('click', togglePlay);

  v?.addEventListener('click', () => { if (!isMiniPip) togglePlay(); });
  v?.addEventListener('dblclick', () => {
    if (isMiniPip) setMiniPip(false);
    else window.cinemaxNative?.toggleFullscreen();
  });
  v?.addEventListener('play', () => {
    if (hudPlay) hudPlay.textContent = '⏸';
    const mp = document.getElementById('miniPlayBtn');
    if (mp) mp.textContent = '⏸';
    wakeZenControls();
  });
  v?.addEventListener('pause', () => {
    if (hudPlay) hudPlay.textContent = '▶';
    const mp = document.getElementById('miniPlayBtn');
    if (mp) mp.textContent = '▶';
    wakeZenControls();
  });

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
    if (dur > 60 && dur - v.currentTime <= 12 && !activeMediaContext?.isLive) {
      maybeShowUpNextCountdown();
    }
  });

  v?.addEventListener('ended', () => {
    if (autoNextEnabled && !activeMediaContext?.isLive) {
      triggerNextEpisode();
    }
  });

  shell?.addEventListener('mousemove', wakeZenControls);
  stage?.addEventListener('dragover', (e) => e.preventDefault());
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

  const syncMuteIcons = () => {
    const ico = v?.muted ? '🔇' : '🔊';
    if (muteBtn) muteBtn.textContent = ico;
    const mm = document.getElementById('miniMuteBtn');
    if (mm) mm.textContent = ico;
  };
  volSlider?.addEventListener('input', () => {
    if (!v) return;
    v.volume = Number(volSlider.value);
    v.muted = v.volume === 0;
    syncMuteIcons();
  });
  muteBtn?.addEventListener('click', () => { if (v) { v.muted = !v.muted; syncMuteIcons(); } });
  document.getElementById('miniMuteBtn')?.addEventListener('click', () => { if (v) { v.muted = !v.muted; syncMuteIcons(); } });

  document.getElementById('hudBoostBtn')?.addEventListener('click', (e) => {
    boostIdx = (boostIdx + 1) % BOOSTS.length;
    const val = BOOSTS[boostIdx];
    e.target.textContent = `${Math.round(val * 100)}%`;
    ensureAudioBoost(v, val);
    toast(`Audio Boost: ${Math.round(val * 100)}%`);
  });

  document.getElementById('hudDecoderBtn')?.addEventListener('click', openDecoderPopover);
  document.getElementById('hudAutoNextBtn')?.addEventListener('click', (e) => {
    autoNextEnabled = !autoNextEnabled;
    e.target.textContent = autoNextEnabled ? 'AutoNext: ON' : 'AutoNext: OFF';
    e.target.classList.toggle('green', autoNextEnabled);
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
    document.getElementById('decoderPopover')?.classList.add('hidden');
    toggleSubtitleDrawer(activeMediaContext?.subCtx || {});
    wakeZenControls();
  });

  document.getElementById('playerStatsBtn')?.addEventListener('click', () => {
    document.getElementById('statsHud')?.classList.toggle('hidden');
    updateStatsHud();
  });

  document.getElementById('playerVlcBtn')?.addEventListener('click', async () => {
    if (!activeStreamObj?.url) return;
    const targetUrl = activeStreamObj.originalUrl || activeStreamObj.url;
    const res = await window.cinemaxNative?.launchExternalPlayer({
      url: targetUrl,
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
    if (key === 'playpause') togglePlay();
    else if (key === 'next') triggerNextEpisode();
  });

  document.addEventListener('keydown', (e) => {
    const pModal = document.getElementById('playerModal');
    if (!pModal || pModal.classList.contains('hidden') || isMiniPip) return;
    if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    wakeZenControls();

    if (e.key === ' ') {
      e.preventDefault();
      togglePlay();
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

function tryAdvanceServer(reason = 'playback issue') {
  const nextIdx = activeStreamIndex + 1;
  if (nextIdx < activeServers.length && !activeMediaContext?.isLive) {
    const next = activeServers[nextIdx];
    activeStreamIndex = nextIdx;
    document.querySelectorAll('#playerServersBar button').forEach((b, i) => b.classList.toggle('crimson', i === nextIdx));
    toast(`↻ ${reason} — moving to Server #${nextIdx + 1}: ${next.serverName}`, 2200);
    attachStream(next);
    return true;
  }
  return false;
}

async function attachStream(stream) {
  destroyCurrentMedia();
  activeStreamObj = stream;
  upNextDismissed = false;
  clearUpNextOverlay();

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
  statusEl.textContent = `⏳ Connecting Server #${activeStreamIndex + 1}: ${stream.serverName || 'stream'}...`;
  statusEl.classList.remove('hidden');

  vlcBtn?.classList.remove('hidden');

  const canDownload = !!stream.url && !activeMediaContext?.isLive && !String(stream.url).startsWith('file://');
  dlBtn?.classList.toggle('hidden', !canDownload);
  if (dlBtn) {
    dlBtn.onclick = async () => {
      if (window.cinemaxNative?.startDownload) {
        const res = await window.cinemaxNative.startDownload({
          title: activeMediaContext?.title || 'CinemaX Video',
          url: stream.downloadUrl || stream.originalUrl || stream.url,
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
  let streamStarted = false;

  // 7.5s Connection Watchdog: automatically hops to Server 2 if Server 1 hangs/stalls
  connectWatchdog = setTimeout(() => {
    if (!streamStarted && v && v.readyState < 2) {
      if (!tryAdvanceServer('Server timed out')) {
        statusEl.textContent = '⚠ Connection slow or blocked — pick another server or click ▶ VLC / MPV';
        statusEl.classList.remove('hidden');
      }
    }
  }, 7500);

  const scheduleAudioHealthCheck = () => {
    clearTimeout(audioCheckTimer);
    if (stream.isProxyRemux || activeMediaContext?.isLive) return;
    audioCheckTimer = setTimeout(async () => {
      if (!v || v.paused || v.currentTime < 1.0) return;
      const decodedAudio = Number(v.webkitAudioDecodedByteCount || 0);
      const hasTrack = (v.audioTracks && v.audioTracks.length > 0) || (activeHls && activeHls.audioTracks?.length > 0);
      if (decodedAudio === 0 && !hasTrack && v.videoWidth > 0) {
        const origKey = stream.originalUrl || stream.url;
        if ((decoderMode === 'swhw' || decoderMode === 'sw') && ffmpegAvailable && !triedProxyFallbackForUrl.has(origKey)) {
          triedProxyFallbackForUrl.add(origKey);
          await applyDecoderProxyOnCurrent('audio-fix');
        } else if (!tryAdvanceServer('No audio track in browser')) {
          toast('🔇 This stream uses AC3/DTS audio — open ⚙ Decoder or ▶ VLC/MPV for sound', 4500);
        }
      }
    }, 2400);
  };

  if (isHls && window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({ enableWorker: true, lowLatencyMode: !!activeMediaContext?.isLive });
    activeHls = hls;
    hls.loadSource(url);
    hls.attachMedia(v);
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      streamStarted = true;
      clearTimeout(connectWatchdog);
      statusEl.classList.add('hidden');
      v.play().catch(() => {});
      wakeZenControls();
      scheduleAudioHealthCheck();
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
        clearTimeout(connectWatchdog);
        if (!tryAdvanceServer('Stream error')) {
          statusEl.textContent = '⚠ Stream offline — switch server or open in VLC/MPV';
          statusEl.classList.remove('hidden');
        }
      }
    });
  } else {
    v.src = url;
    v.oncanplay = () => {
      streamStarted = true;
      clearTimeout(connectWatchdog);
      statusEl.classList.add('hidden');
      v.play().catch(() => {});
      wakeZenControls();
      scheduleAudioHealthCheck();
    };
    v.onerror = () => {
      clearTimeout(connectWatchdog);
      if (!tryAdvanceServer(stream.isMkv ? 'MKV codec unsupported' : 'Stream error')) {
        statusEl.textContent = stream.isMkv
          ? '⚠ MKV/HEVC/AC3 unsupported natively — click "⚙ SW+HW" Decoder or "▶ VLC / MPV"!'
          : '⚠ Playback failed — switch server or click "▶ VLC / MPV"';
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

function renderVodEpisodesSidebar({ seasons = [], currentSeason = 1, episodes = [], currentEpIndex = 0, tmdbId = 0, isSeries = false, onSelectEpisode = null, onSelectSeasonEpisode = null }) {
  const side = document.getElementById('playerSidePanel');
  const drawerBtn = document.getElementById('playerEpisodesDrawerBtn');
  if (!side || !drawerBtn) return;

  const hasEps = (episodes && episodes.length > 0) || (seasons && seasons.length > 0);
  drawerBtn.classList.toggle('hidden', !hasEps);
  if (!hasEps) {
    side.classList.add('hidden');
    return;
  }

  // Open sidebar by default for series so season + episodes are immediately browsable
  side.classList.remove('hidden');

  const drawEpList = (epsList, activeIdx, sNum) => {
    const listEl = side.querySelector('#sideEpList');
    if (!listEl) return;
    listEl.innerHTML = epsList.map((ep, idx) => {
      const epNum = ep.ep || ep.episode_number || (idx + 1);
      const isCur = idx === activeIdx && Number(sNum) === Number(currentSeason);
      return `
        <div class="side-ep-card ${isCur ? 'playing' : ''}" data-sep="${idx}">
          ${ep.still_path ? `<img src="${esc(imgUrl(ep.still_path))}" style="width:94px;height:56px;object-fit:cover;border-radius:8px;flex-shrink:0;background:#1E293B" />` : ''}
          <div style="min-width:0;flex:1">
            <div style="font-size:11px;color:${isCur ? 'var(--cyan)' : 'var(--gold)'};font-weight:700">
              ${isCur ? '▶ NOW PLAYING • ' : ''}EP ${epNum}${ep.runtime ? ` • ${ep.runtime}m` : ''}
            </div>
            <div style="font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ep.name || `Episode ${epNum}`)}</div>
            ${ep.overview ? `<div style="font-size:11px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(ep.overview)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-sep]').forEach((card) => {
      card.onclick = () => {
        const idx = Number(card.dataset.sep);
        if (Number(sNum) === Number(currentSeason) && typeof onSelectEpisode === 'function') {
          onSelectEpisode(idx);
        } else if (typeof onSelectSeasonEpisode === 'function') {
          const epObj = epsList[idx];
          onSelectSeasonEpisode(sNum, epObj?.episode_number || idx + 1);
        }
      };
    });
  };

  side.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px">
      <h4 style="margin:0">📺 Seasons &amp; Episodes</h4>
      <button class="icon-mini" id="sideCloseBtn" title="Hide Sidebar">✕</button>
    </div>
    ${seasons.length > 1 ? `
      <select id="sideSeasonSel" class="field-input" style="margin-bottom:12px">
        ${seasons.map((s) => `<option value="${s.season_number}" ${Number(s.season_number) === Number(currentSeason) ? 'selected' : ''}>Season ${s.season_number} (${s.episode_count || ''} Ep)</option>`).join('')}
      </select>
    ` : ''}
    <div id="sideEpList"></div>
  `;

  side.querySelector('#sideCloseBtn').onclick = () => side.classList.add('hidden');
  drawEpList(episodes, currentEpIndex, currentSeason);

  const sSel = side.querySelector('#sideSeasonSel');
  if (sSel && tmdbId > 0) {
    sSel.onchange = async () => {
      const targetSeason = Number(sSel.value);
      const listEl = side.querySelector('#sideEpList');
      if (listEl) listEl.innerHTML = `<div style="color:var(--muted);padding:12px">⏳ Loading Season ${targetSeason}...</div>`;
      try {
        const sd = await tmdbGet(`tv/${tmdbId}/season/${targetSeason}`);
        drawEpList(sd.episodes || [], -1, targetSeason);
      } catch {
        if (listEl) listEl.innerHTML = `<div style="color:var(--muted);padding:12px">Could not load Season ${targetSeason}</div>`;
      }
    };
  }
}

export async function openVodPlayer({
  title,
  meta = '',
  streams = [],
  embeds = [],
  item = null,
  subCtx = {},
  seasons = [],
  currentSeason = 1,
  episodes = [],
  currentEpIndex = 0,
  onSelectEpisode = null,
  onSelectSeasonEpisode = null,
  extracting = false,
}) {
  activeServers = streams || [];
  activeBackupEmbeds = embeds || [];
  activeStreamIndex = 0;
  upNextDismissed = false;
  clearUpNextOverlay();
  activeMediaContext = {
    title, meta, item, isLive: false, subCtx,
    seasons, currentSeason, episodes, currentEpIndex, onSelectEpisode, onSelectSeasonEpisode,
  };
  clearSubtitles();

  document.getElementById('playerLiveDot').classList.add('hidden');
  document.getElementById('playerTitle').textContent = title;
  document.getElementById('playerMeta').textContent = meta;

  const miniTitleEl = document.getElementById('miniTitle');
  if (miniTitleEl) miniTitleEl.textContent = title;

  const extBadge = document.getElementById('playerExtractBadge');
  extBadge.classList.toggle('hidden', !extracting);
  extBadge.textContent = '⚡ Extracting direct streams...';

  const backupBtn = document.getElementById('playerBackupEmbedsBtn');
  backupBtn.classList.toggle('hidden', !activeBackupEmbeds.length || !activeServers.length);

  const hasNextEp = (episodes.length > 1 && currentEpIndex + 1 < episodes.length) || (seasons.length > 1);
  const nextBtn = document.getElementById('hudNextEpBtn');
  const autoNextBtn = document.getElementById('hudAutoNextBtn');
  if (hasNextEp) {
    nextBtn.classList.remove('hidden');
    nextBtn.onclick = triggerNextEpisode;
    autoNextBtn.classList.remove('hidden');
  } else {
    nextBtn.classList.add('hidden');
    autoNextBtn.classList.add('hidden');
  }

  renderVodEpisodesSidebar({
    seasons, currentSeason, episodes, currentEpIndex,
    tmdbId: subCtx?.tmdbId || 0, isSeries: !!subCtx?.isSeries,
    onSelectEpisode, onSelectSeasonEpisode,
  });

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
  wakeZenControls();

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
    const v = document.getElementById('mainVideo');
    const wasEmpty = !activeStreamObj;
    const stillConnectingBetter = activeStreamObj && !activeStreamObj.isProxyRemux && v && v.readyState < 2 && direct[0].url !== activeStreamObj.url && !direct[0].isMkv;
    const prevUrl = activeStreamObj?.url || '';
    activeServers = direct;
    const newIdx = prevUrl ? Math.max(0, activeServers.findIndex((s) => s.url === prevUrl)) : 0;
    activeStreamIndex = newIdx;
    renderServerButtons(activeServers);
    document.getElementById('playerBackupEmbedsBtn')?.classList.toggle('hidden', !activeBackupEmbeds.length);
    if (wasEmpty || stillConnectingBetter) {
      activeStreamIndex = 0;
      renderServerButtons(activeServers);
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
  upNextDismissed = false;
  clearUpNextOverlay();
  activeMediaContext = { title: channel.title, channelId: channel.id, isLive: true };
  clearSubtitles();

  document.getElementById('playerLiveDot').classList.remove('hidden');
  document.getElementById('playerTitle').textContent = channel.title;
  document.getElementById('playerMeta').textContent = `${countryToFlag(channel.country)} ${channel.country} • ${channel.category} (PgUp/PgDn to zap)`;
  const miniTitleEl = document.getElementById('miniTitle');
  if (miniTitleEl) miniTitleEl.textContent = `🔴 ${channel.title}`;
  document.getElementById('playerEpisodesBar').classList.add('hidden');
  document.getElementById('playerEpisodesDrawerBtn').classList.add('hidden');
  document.getElementById('playerExtractBadge').classList.add('hidden');
  document.getElementById('playerBackupEmbedsBtn').classList.add('hidden');
  document.getElementById('hudNextEpBtn').classList.add('hidden');
  document.getElementById('hudAutoNextBtn').classList.add('hidden');

  const side = document.getElementById('playerSidePanel');
  side.classList.remove('hidden');
  side.innerHTML = `<div style="color:var(--muted);padding:16px">⏳ Loading schedule &amp; related channels...</div>`;

  document.getElementById('playerModal').classList.remove('hidden');
  wakeZenControls();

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
