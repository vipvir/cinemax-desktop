import { esc, formatBytes, toast } from './api.js';
import { openVodPlayer } from './player.js';

let cachedList = [];

export function updateDownloadsBadge(items) {
  cachedList = Array.isArray(items) ? items : [];
  const activeCount = cachedList.filter((x) => x.status === 'downloading' || x.status === 'muxing').length;
  const badge = document.getElementById('downloadsBadge');
  if (badge) {
    badge.textContent = String(activeCount);
    badge.classList.toggle('hidden', activeCount === 0);
  }
  const activeHost = document.getElementById('downloadsActiveHost');
  if (activeHost) paintDownloadRows(activeHost, cachedList);
}

function paintDownloadRows(host, list) {
  if (!list.length) {
    host.innerHTML = `
      <div class="panel-box" style="text-align:center;color:var(--muted);padding:34px">
        No offline downloads yet. Click <b>⬇ Save</b> inside the player on any Movie, Series, Reels, or `.m3u8` stream!
      </div>
    `;
    return;
  }

  host.innerHTML = list.map((d) => {
    const speedTxt = d.speedBps > 0 ? `${formatBytes(d.speedBps)}/s` : '';
    const sizeTxt = d.isHls && d.status === 'downloading'
      ? `${d.pct}% (${formatBytes(d.received)})`
      : `${formatBytes(d.received)}${d.total ? ` / ${formatBytes(d.total)}` : ''}`;
    const statusLabel = d.status === 'completed'
      ? '✅ Ready Offline'
      : d.status === 'muxing'
        ? '⚙️ Muxing HLS to MP4...'
        : d.status === 'downloading'
          ? `⬇ Downloading ${d.pct}% ${speedTxt}`
          : `⚠ ${d.status}${d.error ? ': ' + d.error : ''}`;

    return `
      <div class="panel-box" style="display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap">
        <div style="flex:1;min-width:260px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
            <b>${esc(d.title)}</b>
            <span class="hero-tag" style="margin:0">${esc(d.quality || 'HD')} • ${d.isHls ? 'HLS' : 'DIRECT'}</span>
          </div>
          <div style="font-size:12px;color:${d.status === 'completed' ? 'var(--green)' : '#93C5FD'};margin-bottom:6px">
            ${esc(statusLabel)} • ${esc(sizeTxt)}
          </div>
          <div class="epg-progress" style="height:6px">
            <div style="width:${d.pct || 0}%;background:${d.status === 'completed' ? 'var(--green)' : 'var(--cyan)'}"></div>
          </div>
        </div>

        <div style="display:flex;gap:7px;flex-wrap:wrap">
          ${d.status === 'completed' && d.exists ? `<button class="pill-btn sm crimson tv-focusable" data-dlplay="${esc(d.id)}">▶ Play Offline</button>` : ''}
          ${d.exists ? `<button class="pill-btn sm tv-focusable" data-dlrev="${esc(d.id)}">📁 Folder</button>` : ''}
          ${d.status === 'downloading' ? `<button class="pill-btn sm danger tv-focusable" data-dlcan="${esc(d.id)}">⏸ Cancel</button>` : ''}
          <button class="pill-btn sm danger tv-focusable" data-dldel="${esc(d.id)}">🗑️ Remove</button>
        </div>
      </div>
    `;
  }).join('');

  host.querySelectorAll('[data-dlplay]').forEach((btn) => {
    btn.onclick = async () => {
      const item = list.find((x) => x.id === btn.dataset.dlplay);
      if (!item || !window.cinemaxNative?.getLocalMediaUrl) return;
      const fileUrl = await window.cinemaxNative.getLocalMediaUrl(item.filePath);
      if (!fileUrl) return toast('Offline file missing on disk');
      await openVodPlayer({
        title: `${item.title} (Offline)`,
        meta: `${item.quality} • Local Disk`,
        streams: [{
          serverName: 'Local Disk (Offline)',
          quality: item.quality || 'HD',
          url: fileUrl,
          isEmbed: false,
          isHls: false,
          isDirectFile: true,
          headers: {},
        }],
      });
    };
  });

  host.querySelectorAll('[data-dlrev]').forEach((btn) => {
    btn.onclick = () => {
      const item = list.find((x) => x.id === btn.dataset.dlrev);
      if (item?.filePath) window.cinemaxNative?.revealFile(item.filePath);
    };
  });

  host.querySelectorAll('[data-dlcan]').forEach((btn) => {
    btn.onclick = () => window.cinemaxNative?.cancelDownload(btn.dataset.dlcan);
  });

  host.querySelectorAll('[data-dldel]').forEach((btn) => {
    btn.onclick = async () => {
      await window.cinemaxNative?.removeDownload(btn.dataset.dldel, true);
      toast('Removed download');
    };
  });
}

export async function renderDownloadsTab(host) {
  const list = window.cinemaxNative?.listDownloads ? await window.cinemaxNative.listDownloads() : cachedList;
  cachedList = list;
  host.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">
      <div>
        <h2 style="margin:0">⬇️ Offline Downloads Manager</h2>
        <div style="font-size:12.5px;color:var(--muted)">Supports Direct MP4/MKV and Multi-Segment HLS (.m3u8) decryption &amp; muxing</div>
      </div>
      <button class="pill-btn green tv-focusable" id="openDlFolderBtn">📂 Open Downloads Folder</button>
    </div>
    <div id="downloadsActiveHost"></div>
  `;
  host.querySelector('#openDlFolderBtn')?.addEventListener('click', () => window.cinemaxNative?.openDownloadsDir());
  paintDownloadRows(host.querySelector('#downloadsActiveHost'), list);
}
