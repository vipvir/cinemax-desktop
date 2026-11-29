import { imgUrl } from './api.js';

let wallpaperTimer = null;

export function setLivingWallpaper(backdropOrPosterPath) {
  const img = document.getElementById('tvStageImg');
  if (!img) return;
  clearTimeout(wallpaperTimer);
  wallpaperTimer = setTimeout(() => {
    const resolved = backdropOrPosterPath
      ? (/^https?:\/\//i.test(backdropOrPosterPath) ? backdropOrPosterPath : imgUrl(backdropOrPosterPath, true))
      : '';
    if (!resolved || img.dataset.cur === resolved) return;
    img.dataset.cur = resolved;
    img.style.opacity = '0.08';
    const loader = new Image();
    loader.onload = () => {
      if (img.dataset.cur === resolved) {
        img.src = resolved;
        img.style.opacity = '0.36';
      }
    };
    loader.src = resolved;
  }, 90);
}

export function bindLivingWallpapers(container) {
  if (!container) return;
  container.querySelectorAll('[data-bg]').forEach((el) => {
    const apply = () => setLivingWallpaper(el.dataset.bg);
    el.addEventListener('mouseenter', apply);
    el.addEventListener('focus', apply);
  });
}

function getVisibleFocusables() {
  const playerOpen = !document.getElementById('playerModal')?.classList.contains('hidden') && !document.getElementById('playerModal')?.classList.contains('mini-pip');
  const genericOpen = !document.getElementById('genericModal')?.classList.contains('hidden');
  const cmdOpen = !document.getElementById('cmdPaletteModal')?.classList.contains('hidden');

  let root = document.body;
  if (cmdOpen) root = document.getElementById('cmdPaletteModal');
  else if (genericOpen) root = document.getElementById('genericModal');
  else if (playerOpen) root = document.getElementById('playerModal');
  else {
    const detail = document.getElementById('detailPage');
    if (detail && !detail.classList.contains('hidden')) root = document.body;
  }

  const sel = 'button:not(.hidden):not([disabled]), .tv-focusable, .tv-card-wide, .tv-top10-card, .brand-tile, .actor-card, .ep-rich-card, .epg-guide-row, .side-ep-card, input:not(.hidden), select:not(.hidden)';
  return [...root.querySelectorAll(sel)].filter((el) => {
    if (el.closest('.hidden')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function moveSpatialFocus(dir) {
  const candidates = getVisibleFocusables();
  if (!candidates.length) return;
  const active = document.activeElement;
  const curIdx = candidates.indexOf(active);

  if (curIdx === -1) {
    const first = candidates.find((el) => el.closest('#tabContent, #detailPage')) || candidates[0];
    first?.focus({ preventScroll: true });
    first?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    return;
  }

  const cur = active.getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;
  const sameRowGroup = active.closest('.tv-row-track, .media-row, .brand-tiles-row, .chips-row, #tvRail');

  let best = null;
  let bestScore = Infinity;

  for (const cand of candidates) {
    if (cand === active) continue;
    const r = cand.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;
    const dx = tx - cx;
    const dy = ty - cy;

    if (dir === 'right' && dx <= 12) continue;
    if (dir === 'left' && dx >= -12) continue;
    if (dir === 'down' && dy <= 12) continue;
    if (dir === 'up' && dy >= -12) continue;

    let dist;
    if (dir === 'left' || dir === 'right') {
      const sameRowBonus = sameRowGroup && cand.closest('.tv-row-track, .media-row, .brand-tiles-row, .chips-row') === sameRowGroup ? 0.3 : 1;
      dist = (Math.abs(dx) + Math.abs(dy) * 3.4) * sameRowBonus;
    } else {
      dist = Math.abs(dy) + Math.abs(dx) * 2.2;
    }

    if (dist < bestScore) {
      bestScore = dist;
      best = cand;
    }
  }

  // Fallback into left TV rail if pressing ArrowLeft cleanly at edge
  if (!best && dir === 'left') {
    best = document.querySelector('#sidebarNav .nav-btn.active') || document.querySelector('#sidebarNav .nav-btn');
  }
  // Exit rail right into main content stage
  if (dir === 'right' && active.closest('#tvRail')) {
    best = candidates.find((el) => !el.closest('#tvRail') && el.getBoundingClientRect().left > cur.right) || best;
  }

  if (best) {
    best.focus({ preventScroll: true });
    best.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }
}

export function initTvSpatialNavigation({ onBack } = {}) {
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA';
    const playerOpen = !document.getElementById('playerModal')?.classList.contains('hidden') && !document.getElementById('playerModal')?.classList.contains('mini-pip');

    if (e.key === 'F11') {
      e.preventDefault();
      window.cinemaxNative?.toggleFullscreen?.();
      return;
    }

    if (isTyping && e.key !== 'Escape' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;

    // Let player.js handle playback shortcuts when player stage is focused
    if (playerOpen && !['ArrowUp', 'ArrowDown', 'Backspace'].includes(e.key)) {
      if (['ArrowLeft', 'ArrowRight', ' ', 'Escape'].includes(e.key) && document.activeElement?.tagName !== 'BUTTON') {
        return;
      }
    }

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveSpatialFocus('right');
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveSpatialFocus('left');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveSpatialFocus('down');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveSpatialFocus('up');
    } else if (e.key === 'Enter' && document.activeElement && document.activeElement !== document.body && !isTyping) {
      if (document.activeElement.tagName !== 'BUTTON' && document.activeElement.tagName !== 'SELECT') {
        e.preventDefault();
        document.activeElement.click();
      }
    } else if ((e.key === 'Backspace' && !isTyping) || e.key === 'Escape') {
      if (typeof onBack === 'function') {
        const handled = onBack();
        if (handled) e.preventDefault();
      }
    }
  });
}
