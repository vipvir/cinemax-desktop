import { esc, tmdbGet, toast } from './api.js';

const LANG_NAMES = {
  ben: '🇧🇩 বাংলা', bn: '🇧🇩 বাংলা',
  eng: '🇺🇸 English', en: '🇺🇸 English',
  hin: '🇮🇳 हिन्दी', hi: '🇮🇳 हिन्दी',
  urd: '🇵🇰 اردو', ur: '🇵🇰 اردو',
  ara: '🇸🇦 العربية', ar: '🇸🇦 العربية',
  kor: '🇰🇷 Korean', jpn: '🇯🇵 Japanese', spa: '🇪🇸 Spanish', fre: '🇫🇷 French',
};

const TRANSLATE_TARGETS = [
  { code: 'bn', label: '🇧🇩 বাংলা (Bengali)' },
  { code: 'hi', label: '🇮🇳 हिन्दी (Hindi)' },
  { code: 'ur', label: '🇵🇰 اردو (Urdu)' },
  { code: 'ar', label: '🇸🇦 العربية (Arabic)' },
  { code: 'en', label: '🇺🇸 English' },
];

let activeCues = [];
let activeLabel = '';
let offsetMs = 0;
let fontPx = 22;

function parseTimestamp(str) {
  const s = String(str || '').trim().replace(',', '.');
  const parts = s.split(':').map(Number);
  if (parts.length === 3) return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
  if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
  return 0;
}

export function parseSubtitleText(raw) {
  const clean = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = clean.split(/\n{2,}/);
  const cues = [];
  for (const blk of blocks) {
    const lines = blk.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length || /^WEBVTT/i.test(lines[0]) || /^NOTE/i.test(lines[0])) continue;
    const tIdx = lines.findIndex((l) => l.includes('-->'));
    if (tIdx < 0 || tIdx + 1 >= lines.length) continue;
    const timing = lines[tIdx].split('-->');
    const startMs = parseTimestamp((timing[0] || '').trim());
    const endMs = parseTimestamp((timing[1] || '').trim().split(/\s+/)[0]);
    const text = lines.slice(tIdx + 1).join('\n').replace(/<[^>]+>/g, '');
    if (endMs > startMs && text) {
      cues.push({ timingRaw: lines[tIdx], startMs, endMs, text });
    }
  }
  return cues;
}

export function clearSubtitles() {
  activeCues = [];
  activeLabel = '';
  offsetMs = 0;
  const ov = document.getElementById('subtitleOverlay');
  if (ov) {
    ov.innerHTML = '';
    ov.classList.add('hidden');
  }
}

export function adjustSubtitleOffset(deltaMs) {
  offsetMs += deltaMs;
  toast(`Subtitle Offset: ${offsetMs >= 0 ? '+' : ''}${offsetMs} ms`);
}

export function updateSubtitleFrame(currentSec) {
  const ov = document.getElementById('subtitleOverlay');
  if (!ov) return;
  if (!activeCues.length) {
    ov.classList.add('hidden');
    return;
  }
  const nowMs = currentSec * 1000 - offsetMs;
  const cue = activeCues.find((c) => nowMs >= c.startMs && nowMs <= c.endMs);
  if (!cue) {
    ov.classList.add('hidden');
    ov.innerHTML = '';
  } else {
    ov.style.fontSize = `${fontPx}px`;
    ov.innerHTML = `<span>${esc(cue.text).replace(/\n/g, '<br>')}</span>`;
    ov.classList.remove('hidden');
  }
}

export function loadSubtitleFromString(rawText, label = 'Custom Subtitle') {
  const cues = parseSubtitleText(rawText);
  if (!cues.length) {
    toast('⚠ Could not parse cues from subtitle file');
    return false;
  }
  activeCues = cues;
  activeLabel = label;
  offsetMs = 0;
  toast(`✅ Subtitle loaded (${cues.length} lines): ${label}`);
  return true;
}

async function fetchUrlText(url) {
  if (window.cinemaxNative?.netFetch) {
    const r = await window.cinemaxNative.netFetch(url, { rawText: true, timeoutMs: 12000 });
    return r.ok && typeof r.data === 'string' ? r.data : '';
  }
  const res = await fetch(url);
  return res.ok ? res.text() : '';
}

async function translateActiveCues(targetCode, targetLabel) {
  if (!activeCues.length) return toast('Load a subtitle first');
  toast(`🌐 Translating ${activeCues.length} lines to ${targetLabel}...`);
  const translated = [];
  const batchSize = 18;
  for (let i = 0; i < activeCues.length; i += batchSize) {
    const slice = activeCues.slice(i, i + batchSize);
    const joined = slice.map((c) => c.text.replace(/\n/g, ' ')).join('\n§CX§\n');
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetCode)}&dt=t&q=${encodeURIComponent(joined)}`;
    const txt = await fetchUrlText(url);
    let okBatch = false;
    if (txt) {
      try {
        const arr = JSON.parse(txt)?.[0] || [];
        const full = arr.map((seg) => seg?.[0] || '').join('');
        const parts = full.split(/\s*§\s*C\s*X\s*§\s*/);
        if (parts.length === slice.length) {
          parts.forEach((p) => translated.push(p.trim()));
          okBatch = true;
        }
      } catch { /* Fallback to original lines */ }
    }
    if (!okBatch) slice.forEach((c) => translated.push(c.text));
  }
  activeCues = activeCues.map((c, idx) => ({ ...c, text: translated[idx] || c.text }));
  activeLabel = `🌐 ${targetLabel}`;
  toast(`✅ Translated to ${targetLabel}!`);
}

export async function searchOnlineSubtitles({ tmdbId, isSeries = false, season = 1, episode = 1 }) {
  if (!tmdbId || tmdbId <= 0 || tmdbId > 2_000_000_000) return [];
  const det = await tmdbGet(`${isSeries ? 'tv' : 'movie'}/${tmdbId}`, { append_to_response: 'external_ids' }).catch(() => null);
  const imdbId = det?.external_ids?.imdb_id || det?.imdb_id || '';
  if (!imdbId.startsWith('tt')) return [];

  const path = isSeries ? `series/${imdbId}:${season}:${episode}.json` : `movie/${imdbId}.json`;
  const url = `https://opensubtitles-v3.strem.io/subtitles/${path}`;
  let data = null;
  if (window.cinemaxNative?.netFetch) {
    const r = await window.cinemaxNative.netFetch(url, { timeoutMs: 9000 });
    data = r.json || (typeof r.data === 'object' ? r.data : null);
  } else {
    const res = await fetch(url);
    data = await res.json().catch(() => null);
  }
  const subs = data?.subtitles || [];
  const pref = ['ben', 'eng', 'hin', 'urd', 'ara'];
  return subs
    .filter((s) => s.url)
    .map((s, idx) => ({
      lang: String(s.lang || 'eng').toLowerCase(),
      langLabel: LANG_NAMES[String(s.lang || 'eng').toLowerCase()] || String(s.lang || 'SUB').toUpperCase(),
      name: s.movieReleaseName || s.subtitleFileName || `Subtitle #${idx + 1}`,
      url: s.url,
    }))
    .sort((a, b) => {
      const ia = pref.indexOf(a.lang);
      const ib = pref.indexOf(b.lang);
      return (ia >= 0 ? ia : 99) - (ib >= 0 ? ib : 99);
    })
    .slice(0, 35);
}

export async function toggleSubtitleDrawer(ctx) {
  const drawer = document.getElementById('subDrawer');
  if (!drawer) return;
  if (!drawer.classList.contains('hidden')) {
    drawer.classList.add('hidden');
    return;
  }
  drawer.classList.remove('hidden');

  const draw = async (onlineList = null) => {
    drawer.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <b>💬 Subtitles &amp; Translator</b>
        <button class="icon-mini" id="subDrawerClose">✕</button>
      </div>
      <div style="font-size:12px;color:var(--cyan);margin-bottom:8px">
        Active: ${activeCues.length ? `${esc(activeLabel)} (${activeCues.length} cues • Offset ${offsetMs}ms)` : 'Off'}
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
        <label class="pill-btn sm" style="cursor:pointer">
          📂 Load .SRT / .VTT <input type="file" id="subFileInput" accept=".srt,.vtt" style="display:none" />
        </label>
        <button class="pill-btn sm" id="subSyncMinus">-0.2s (G)</button>
        <button class="pill-btn sm" id="subSyncPlus">+0.2s (H)</button>
        <select id="subFontSel" class="select-sm">
          ${[18, 22, 26, 30].map((px) => `<option value="${px}" ${fontPx === px ? 'selected' : ''}>${px}px</option>`).join('')}
        </select>
        ${activeCues.length ? `<button class="pill-btn sm danger" id="subOffBtn">Turn Off</button>` : ''}
      </div>

      ${activeCues.length ? `
        <div style="margin-bottom:10px">
          <div style="font-size:11.5px;color:var(--muted);margin-bottom:5px">🌐 Auto-Translate Active Subtitle:</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap">
            ${TRANSLATE_TARGETS.map((t) => `<button class="pill-btn sm blue" data-trl="${t.code}" data-trln="${esc(t.label)}">${esc(t.label)}</button>`).join('')}
          </div>
        </div>
      ` : ''}

      <div style="border-top:1px solid var(--border);padding-top:10px">
        <div style="font-size:12px;font-weight:700;margin-bottom:6px">🔎 Online Subtitles (OpenSubtitles v3)</div>
        <div id="subOnlineHost">${onlineList === null ? '<span style="color:var(--muted);font-size:12px">⏳ Searching online subtitles...</span>' : ''}</div>
      </div>
    `;

    drawer.querySelector('#subDrawerClose').onclick = () => drawer.classList.add('hidden');
    drawer.querySelector('#subSyncMinus').onclick = () => { adjustSubtitleOffset(-200); draw(onlineList); };
    drawer.querySelector('#subSyncPlus').onclick = () => { adjustSubtitleOffset(200); draw(onlineList); };
    drawer.querySelector('#subFontSel').onchange = (e) => { fontPx = Number(e.target.value); };
    drawer.querySelector('#subOffBtn')?.addEventListener('click', () => { clearSubtitles(); draw(onlineList); });
    drawer.querySelector('#subFileInput').onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const text = await f.text();
      if (loadSubtitleFromString(text, f.name)) draw(onlineList);
    };
    drawer.querySelectorAll('[data-trl]').forEach((b) => {
      b.onclick = async () => {
        await translateActiveCues(b.dataset.trl, b.dataset.trln);
        draw(onlineList);
      };
    });

    if (onlineList === null) {
      const found = await searchOnlineSubtitles(ctx || {});
      onlineList = found;
      const oh = drawer.querySelector('#subOnlineHost');
      if (!oh) return;
      if (!found.length) {
        oh.innerHTML = `<div style="font-size:12px;color:var(--muted)">No OpenSubtitles matches found. Load a local .srt/.vtt above or drag-drop onto video.</div>`;
      } else {
        oh.innerHTML = found.map((s, idx) => `
          <button class="pill-btn sm" style="width:100%;justify-content:space-between;margin-bottom:5px;border-radius:8px" data-osub="${idx}">
            <span style="overflow:hidden;text-overflow:ellipsis">${esc(s.langLabel)} • ${esc(s.name)}</span>
            <span>Load</span>
          </button>
        `).join('');
        oh.querySelectorAll('[data-osub]').forEach((btn) => {
          btn.onclick = async () => {
            const opt = found[Number(btn.dataset.osub)];
            toast(`⬇ Loading subtitle (${opt.langLabel})...`);
            const raw = await fetchUrlText(opt.url);
            if (loadSubtitleFromString(raw, `${opt.langLabel} • ${opt.name}`)) draw(onlineList);
            else toast('Failed downloading subtitle file');
          };
        });
      }
    }
  };

  draw(null);
}
