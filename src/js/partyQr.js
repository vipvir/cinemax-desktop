import { esc, imgUrl, state, toast, userApi } from './api.js';
import { openAuthModal } from './accountAdmin.js';

/**
 * Spec-compliant Byte-Mode QR Code Matrix & SVG Generator (Version 5-M: 37x37, up to 84 bytes).
 */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function polyMul(p, q) {
  const res = new Uint8Array(p.length + q.length - 1);
  for (let i = 0; i < p.length; i++) {
    for (let j = 0; j < q.length; j++) res[i + j] ^= gfMul(p[i], q[j]);
  }
  return res;
}

function rsGeneratorPoly(nsym) {
  let g = new Uint8Array([1]);
  for (let i = 0; i < nsym; i++) g = polyMul(g, new Uint8Array([1, GF_EXP[i]]));
  return g;
}

function rsEncodeBlock(data, nsym) {
  const gen = rsGeneratorPoly(nsym);
  const res = new Uint8Array(data.length + nsym);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], coef);
    }
  }
  return res.slice(data.length);
}

// Version 5-M: size=37, total=134 codewords = 2 blocks x (43 data + 24 ecc) -> 86 data bytes max
export function generateQrSvg(text, px = 190) {
  const utf8 = Array.from(new TextEncoder().encode(String(text || '').slice(0, 84)));
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(utf8.length, 8);
  for (const b of utf8) pushBits(b, 8);
  const dataCap = 86;
  pushBits(0, Math.min(4, dataCap * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    dataBytes.push(v);
  }
  const pads = [0xec, 0x11];
  for (let p = 0; dataBytes.length < dataCap; p++) dataBytes.push(pads[p % 2]);

  const b1 = new Uint8Array(dataBytes.slice(0, 43));
  const b2 = new Uint8Array(dataBytes.slice(43, 86));
  const e1 = rsEncodeBlock(b1, 24);
  const e2 = rsEncodeBlock(b2, 24);

  const codewords = [];
  for (let i = 0; i < 43; i++) { codewords.push(b1[i], b2[i]); }
  for (let i = 0; i < 24; i++) { codewords.push(e1[i], e2[i]); }

  const streamBits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) streamBits.push((cw >> i) & 1);
  }
  for (let i = 0; i < 7; i++) streamBits.push(0); // Version 5 remainder bits

  const N = 37;
  const mat = Array.from({ length: N }, () => Array(N).fill(null));
  const reserved = Array.from({ length: N }, () => Array(N).fill(false));

  const setFixed = (r, c, val) => {
    if (r >= 0 && r < N && c >= 0 && c < N) {
      mat[r][c] = val ? 1 : 0;
      reserved[r][c] = true;
    }
  };

  const drawFinder = (tr, tc) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = tr + r;
        const cc = tc + c;
        if (rr < 0 || rr >= N || cc < 0 || cc >= N) continue;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6);
        const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setFixed(rr, cc, inOuter || inInner ? 1 : 0);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, N - 7);
  drawFinder(N - 7, 0);

  // Version 5 alignment at (30, 30)
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      setFixed(30 + r, 30 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1 ? 1 : 0);
    }
  }
  // Timing patterns & dark module
  for (let i = 8; i < N - 8; i++) {
    setFixed(6, i, i % 2 === 0 ? 1 : 0);
    setFixed(i, 6, i % 2 === 0 ? 1 : 0);
  }
  setFixed(N - 8, 8, 1);

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (i !== 6) { reserved[8][i] = true; reserved[i][8] = true; }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][N - 1 - i] = true;
    reserved[N - 1 - i][8] = true;
  }

  // Zigzag placement with Mask 0: (r + c) % 2 === 0
  let bitIdx = 0;
  let up = true;
  for (let col = N - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < N; i++) {
      const r = up ? N - 1 - i : i;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!reserved[r][c]) {
          const bit = bitIdx < streamBits.length ? streamBits[bitIdx++] : 0;
          mat[r][c] = ((r + c) % 2 === 0) ? (bit ^ 1) : bit;
        }
      }
    }
    up = !up;
  }

  // Format Info for EC Level M (00) + Mask 0 (000) -> masked BCH = 101010000010010 (0x5412)
  const fmtBits = [1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0];
  const fCoordsA = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const fCoordsB = [
    [N - 1, 8], [N - 2, 8], [N - 3, 8], [N - 4, 8], [N - 5, 8], [N - 6, 8], [N - 7, 8],
    [8, N - 8], [8, N - 7], [8, N - 6], [8, N - 5], [8, N - 4], [8, N - 3], [8, N - 2], [8, N - 1],
  ];
  for (let i = 0; i < 15; i++) {
    mat[fCoordsA[i][0]][fCoordsA[i][1]] = fmtBits[i];
    mat[fCoordsB[i][0]][fCoordsB[i][1]] = fmtBits[i];
  }

  let rects = '';
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (mat[r][c] === 1) rects += `<rect x="${c + 2}" y="${r + 2}" width="1" height="1"/>`;
    }
  }
  const vb = N + 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#FFFFFF" rx="3"/><g fill="#080C15">${rects}</g></svg>`;
}

/* ============================================================================
 * SYNCED WATCH PARTY & MOBILE HANDOFF (Matches Android UserApi endpoints)
 * ========================================================================== */
export const partyState = {
  roomCode: '',
  isHost: false,
  timer: null,
};

export function stopWatchPartyLoop() {
  clearInterval(partyState.timer);
  partyState.timer = null;
}

export function leaveWatchParty() {
  stopWatchPartyLoop();
  partyState.roomCode = '';
  partyState.isHost = false;
}

export function startWatchPartySync({ roomCode, isHost, getVideoState, onGuestSync, onRoomData }) {
  stopWatchPartyLoop();
  partyState.roomCode = roomCode;
  partyState.isHost = isHost;

  partyState.timer = setInterval(async () => {
    if (!partyState.roomCode || partyState.roomCode !== roomCode) return stopWatchPartyLoop();
    try {
      if (isHost && typeof getVideoState === 'function') {
        const st = getVideoState();
        await userApi('party/sync', 'POST', {
          roomCode,
          positionMs: Math.max(0, Math.round((st.currentTime || 0) * 1000)),
          isPlaying: !!st.playing,
          seasonNumber: st.season || 1,
          episodeNumber: st.episode || 1,
        });
      }
      const res = await userApi('party/state', 'GET', null, { code: roomCode });
      if (res.room) {
        if (!res.room.isHost && typeof onGuestSync === 'function') {
          onGuestSync(res.room);
        }
        if (typeof onRoomData === 'function') onRoomData(res.room);
      }
    } catch { /* Non-fatal poll skip */ }
  }, 2000);
}

export function openSyncAndPartyModal({ activeMedia = null, season = 1, episode = 1, onJoinedRoom = null } = {}) {
  const modal = document.getElementById('genericModal');
  const body = document.getElementById('genericBody');

  const deepLink = activeMedia
    ? `https://moviesbuzz.top/watch?tmdb=${activeMedia.id}&type=${activeMedia.media_type === 'tv' ? 'tv' : 'movie'}&s=${season}&e=${episode}`
    : `https://moviesbuzz.top/?uid=${encodeURIComponent(state.user?.uid || 'guest')}`;
  const qrSvg = generateQrSvg(deepLink, 178);

  body.innerHTML = `
    <h2 style="margin:0 0 12px">📱 Mobile ↔ PC Sync &amp; Watch Party</h2>
    <div style="display:grid;grid-template-columns:190px 1fr;gap:18px;align-items:center;margin-bottom:18px">
      <div style="background:#fff;padding:6px;border-radius:12px;width:190px">${qrSvg}</div>
      <div>
        <div class="hero-tag" style="margin-bottom:6px">Instant Cross-Device Handoff</div>
        <h3 style="margin:0 0 6px">${activeMedia ? esc(activeMedia.title || activeMedia.name) : 'Sync Android & PC Library'}</h3>
        <p style="font-size:12.5px;color:var(--muted);margin:0 0 10px">
          Sign in with the same CinemaX account on Android &amp; PC to sync Watchlist, Continue Watching, VIP &amp; Coins automatically — or create/join a live synced Watch Party below!
        </p>
        <div style="font-size:11.5px;color:var(--cyan);word-break:break-all;margin-bottom:8px">${esc(deepLink)}</div>
        <button class="pill-btn sm" id="copyDeepLinkBtn">📋 Copy Link</button>
      </div>
    </div>

    <div class="panel-box" style="margin:0">
      <h3 style="margin:0 0 8px">🍿 Live Synced Watch Party (PC ↔ Android)</h3>
      <div id="partyActiveBox">
        ${partyState.roomCode ? `
          <div style="color:var(--green);font-weight:700;margin-bottom:8px">Connected to Room: ${esc(partyState.roomCode)} (${partyState.isHost ? 'Host' : 'Guest'})</div>
          <div style="display:flex;gap:8px">
            <input id="partyChatInput" class="field-input" placeholder="Send party chat message..." />
            <button class="pill-btn sm cyan" id="partySendChatBtn">Send</button>
            <button class="pill-btn sm danger" id="partyLeaveBtn">Leave</button>
          </div>
          <div id="partyChatLog" style="margin-top:10px;max-height:140px;overflow-y:auto;font-size:12px;color:#CBD5E1"></div>
        ` : `
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${activeMedia ? `<button class="primary-btn" id="partyHostBtn">🍿 Host New Room</button>` : ''}
            <input id="partyJoinCode" class="field-input" style="max-width:210px" placeholder="6-char Code (e.g. CX7K2P)" />
            <button class="secondary-btn" id="partyJoinBtn">Join Room</button>
          </div>
        `}
      </div>
    </div>
  `;

  body.querySelector('#copyDeepLinkBtn').onclick = () => {
    navigator.clipboard?.writeText(deepLink);
    toast('Copied link!');
  };

  body.querySelector('#partyHostBtn')?.addEventListener('click', async () => {
    if (!state.token) {
      toast('Sign in first to host a Watch Party');
      return openAuthModal();
    }
    try {
      const r = await userApi('party/create', 'POST', {
        tmdbId: Number(activeMedia.id || 0),
        mediaType: activeMedia.media_type === 'tv' ? 'tv' : 'movie',
        title: activeMedia.title || activeMedia.name || 'CinemaX Party',
        posterPath: activeMedia.poster_path || '',
        seasonNumber: season,
        episodeNumber: episode,
        positionMs: 0,
        isPlaying: true,
      });
      const code = r.room?.roomCode;
      if (code) {
        partyState.roomCode = code;
        partyState.isHost = true;
        navigator.clipboard?.writeText(code);
        toast(`🍿 Watch Party Created: ${code} (Copied!)`);
        modal.classList.add('hidden');
        if (onJoinedRoom) onJoinedRoom(r.room, true);
      }
    } catch (e) { toast(e.message); }
  });

  body.querySelector('#partyJoinBtn')?.addEventListener('click', async () => {
    if (!state.token) {
      toast('Sign in first to join a Watch Party');
      return openAuthModal();
    }
    const code = body.querySelector('#partyJoinCode').value.trim().toUpperCase();
    if (code.length < 4) return toast('Enter a valid Party Room Code');
    try {
      const r = await userApi('party/state', 'GET', null, { code });
      if (!r.room) return toast('Room not found');
      partyState.roomCode = r.room.roomCode;
      partyState.isHost = !!r.room.isHost;
      toast(`🍿 Joined Party ${partyState.roomCode}!`);
      modal.classList.add('hidden');
      if (onJoinedRoom) onJoinedRoom(r.room, !!r.room.isHost);
      else if (state.onOpenDetail && r.room.tmdbId) {
        state.onOpenDetail({
          id: r.room.tmdbId,
          title: r.room.title,
          name: r.room.title,
          poster_path: r.room.posterPath,
          media_type: r.room.mediaType,
        });
      }
    } catch (e) { toast(e.message); }
  });

  body.querySelector('#partySendChatBtn')?.addEventListener('click', async () => {
    const inp = body.querySelector('#partyChatInput');
    const msg = inp.value.trim();
    if (!msg || !partyState.roomCode) return;
    try {
      await userApi('party/chat', 'POST', { roomCode: partyState.roomCode, message: msg });
      inp.value = '';
      const st = await userApi('party/state', 'GET', null, { code: partyState.roomCode });
      const log = body.querySelector('#partyChatLog');
      if (log) log.innerHTML = (st.room?.messages || []).map((m) => `<div>${esc(m)}</div>`).join('');
    } catch (e) { toast(e.message); }
  });

  body.querySelector('#partyLeaveBtn')?.addEventListener('click', () => {
    leaveWatchParty();
    modal.classList.add('hidden');
    toast('Left Watch Party');
  });

  modal.classList.remove('hidden');
}
