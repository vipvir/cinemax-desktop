'use strict';

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const DEAD_DOMAINS = [
  'vidsrc.icu', 'autoembed.cc', 'smashy.stream', 'vidsrc.in', 'vidsrc.xyz',
  'rive.stream', 'moviesapi.club', 'embed.su', 'vidsrcme.ru', 'vidsrc.nl',
  'vidbinge.dev', '2embed.cc', 'vidcore.org', 'vidsrc.rip', 'vidsrc.su',
  'vidsrc.pm',
];

const EMBED_DOMAINS = [
  'streamtape.', 'streamta.pe', 'strtape', 'streamadblockplus', 'tapewithadblock',
  'adblocktape', 'antiadtape', 'shavetape', 'watchadsontape',
  'filemoon.', 'byse.', 'moonplayer',
  'dood.', 'd000d.', 'ds2play.', 'ds2video.', 'do0od.', 'doodstream.', 'playmogo.',
  'doply.', 'myvidplay.', 'vidply.',
  'voe.sx', 'voe-network.', 'voe.eu', 'veev.to',
  'mixdrop.', 'mdfx9dc.',
  'streamwish.', 'wishembed.', 'awish.', 'vidhide.', 'dhtpre.', 'filelions.',
  'ryderjet.', 'earnvids.', 'lulustream.', 'luluvdo.', 'lulu.', 'streamhub.',
  'ok.ru/videoembed', 'odnoklassniki.ru/videoembed', 'dailymotion.com/embed',
  'gdrive-player', 'jwplayer/?', 'upns.', 'rpmvid.', 'abyss.', 'hydrax.',
];

function unescapeHtml(str) {
  return String(str || '')
    .replace(/&#038;|&#38;|&amp;/g, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#8211;/g, '-')
    .replace(/&#8212;/g, '—')
    .replace(/&#8216;|&#8217;|&#039;/g, "'")
    .replace(/&#8220;|&#8221;|&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function cleanMediaUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let url = unescapeHtml(raw).trim().replace(/['"\[\]),;\s]+$/g, '');
  if (url.startsWith('//')) url = `https:${url}`;

  if (/source=/i.test(url) && (/gdrive-player/i.test(url) || /jwplayer/i.test(url))) {
    try {
      const u = new URL(url);
      let srcParam = u.searchParams.get('source') || '';
      if (srcParam) {
        if (/%3A%2F%2F/i.test(srcParam)) srcParam = decodeURIComponent(srcParam);
        if (srcParam.startsWith('//')) srcParam = `https:${srcParam}`;
        if (srcParam.startsWith('http')) url = srcParam.trim();
      }
    } catch { /* Ignore */ }
  }

  if (/^http:\/\/(s1\.flixsix\.com|s2\.flixsix\.com|seriescdn\.)/i.test(url)) {
    url = url.replace(/^http:\/\//i, 'https://');
  }
  return url;
}

function originOf(rawUrl, fallback = 'https://moviesbuzz.top/') {
  try {
    const u = new URL(rawUrl);
    if (u.protocol && u.host) return `${u.protocol}//${u.host}/`;
  } catch { /* Ignore */ }
  return fallback;
}

function isEmbedUrl(rawUrl) {
  const url = cleanMediaUrl(rawUrl);
  if (!url.startsWith('http')) return false;
  const lower = url.toLowerCase();
  if (lower.includes('tapecontent.net') || lower.includes('/get_video')) return false;
  if (EMBED_DOMAINS.some((d) => lower.includes(d))) return true;
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    const looksEmbed = pathname.startsWith('/e/') || pathname.startsWith('/embed') || pathname.includes('/embed/');
    const pathClean = lower.split('?')[0];
    const isRawExt = pathClean.endsWith('.m3u8') || pathClean.endsWith('.mpd') || pathClean.endsWith('.ts');
    return looksEmbed && !isRawExt;
  } catch {
    return false;
  }
}

function isDirectVideoUrl(rawUrl) {
  const url = cleanMediaUrl(rawUrl);
  if (!url.startsWith('http') || isEmbedUrl(url)) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes('.mp4') ||
    lower.includes('.mkv') ||
    lower.includes('.m3u8') ||
    lower.includes('/hls/') ||
    lower.includes('/playlist/') ||
    lower.includes('nizu.top/') ||
    lower.includes('luly.top/') ||
    lower.includes('1a-1791.com/') ||
    lower.includes('rumble.cloud/') ||
    lower.includes('azmaal.com/') ||
    lower.includes('tapecontent.net/') ||
    lower.includes('/get_video') ||
    lower.includes('pixeldrain.com/api/file/')
  );
}

function inferHostReferer(url, fallbackReferer = '') {
  const lower = String(url || '').toLowerCase();
  if (lower.includes('luly.top')) return 'https://kisskh.top/';
  if (lower.includes('nizu.top') || lower.includes('1a-1791.com') || lower.includes('rumble.cloud')) return 'https://vivamax.cam/';
  if (lower.includes('azmaal.com') || lower.includes('hotmaza.')) return 'https://hotmaza.net/';
  if (lower.includes('flixsix.') || lower.includes('seriescdn.')) return 'https://flixsix.com/';
  if (lower.includes('tapecontent.net') || lower.includes('/get_video')) return 'https://streamtape.com/';
  if (lower.includes('vixsrc.')) return 'https://vixsrc.to/';
  if (lower.includes('castletv.') || lower.includes('hscow.com') || lower.includes('fcxmb.com')) return 'https://castletv.net/';
  if (lower.includes('vidbolt.')) return 'https://vidbolt.xyz/';
  if (lower.includes('urdubox.')) return 'https://urdubox.pk/';
  if (lower.includes('chartdrama.')) return 'https://www.chartdrama.com/';
  if (fallbackReferer) return fallbackReferer;
  return originOf(url, 'https://moviesbuzz.top/');
}

function resolveHeadersForUrl(url, explicitHeaders = {}, fallbackReferer = '') {
  const merged = { 'User-Agent': DEFAULT_UA };
  if (explicitHeaders && typeof explicitHeaders === 'object') {
    for (const [k, v] of Object.entries(explicitHeaders)) {
      if (k && v) merged[k] = String(v);
    }
  }
  const existingRefKey = Object.keys(merged).find((k) => k.toLowerCase() === 'referer');
  const existingRef = existingRefKey ? merged[existingRefKey] : '';
  const hostRef = inferHostReferer(url, fallbackReferer);
  if (!existingRef || (/moviesbuzz\.top/i.test(existingRef) && !/moviesbuzz\.top/i.test(hostRef))) {
    if (hostRef) merged.Referer = hostRef;
  }
  return merged;
}

function unwrapProxiedUrl(rawUrl, rawHeaders = {}) {
  const headers = { 'User-Agent': DEFAULT_UA };
  if (rawHeaders && typeof rawHeaders === 'object') {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (k && v) headers[k] = String(v);
    }
  }

  let directUrl = String(rawUrl || '').trim();
  let isPreview = false;

  if (directUrl.includes('m3u8-proxy') || directUrl.includes('ts-proxy') || directUrl.includes('?url=') || directUrl.includes('&url=')) {
    try {
      const u = new URL(directUrl);
      const targetParam = u.searchParams.get('url');
      if (targetParam) {
        directUrl = /%3A%2F%2F/i.test(targetParam) ? decodeURIComponent(targetParam) : targetParam;
      }
      const headersParam = u.searchParams.get('headers');
      if (headersParam) {
        try {
          const parsed = JSON.parse(headersParam);
          for (const [k, v] of Object.entries(parsed)) {
            if (k && v) headers[k] = String(v);
          }
        } catch { /* Ignore */ }
      }
    } catch { /* Ignore */ }
  }

  const isCastleHls = /hscow\.com|fcxmb\.com|castle/i.test(directUrl) || /hscow\.com|fcxmb\.com/i.test(rawUrl);
  if (!isCastleHls && (directUrl.includes('/sample.') || directUrl.includes('_trailer'))) {
    isPreview = true;
  }

  return { url: directUrl, headers, isPreview };
}

async function fetchWithTimeout(url, options = {}) {
  const timeoutMs = options.timeoutMs || 12000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        'User-Agent': DEFAULT_UA,
        ...(options.headers || {}),
      },
      body: options.body,
      redirect: options.redirect || 'follow',
      signal: ctrl.signal,
    });
    const text = options.skipBody ? '' : await resp.text();
    let json = null;
    if (text && (options.expectJson || text.trim().startsWith('{') || text.trim().startsWith('['))) {
      try { json = JSON.parse(text); } catch { /* Not JSON */ }
    }
    return {
      ok: resp.ok,
      status: resp.status,
      finalUrl: resp.url || url,
      location: resp.headers.get('location') || '',
      headers: resp.headers,
      text,
      json,
    };
  } catch (err) {
    return { ok: false, status: 0, finalUrl: url, location: '', text: '', json: null, error: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function postForm(url, fields, referer, extraHeaders = {}, timeoutMs = 12000) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(fields || {})) {
    params.append(k, String(v ?? ''));
  }
  return fetchWithTimeout(url, {
    method: 'POST',
    timeoutMs,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': DEFAULT_UA,
      ...(referer ? { Referer: referer } : {}),
      ...extraHeaders,
    },
    body: params.toString(),
  });
}

async function verifyOrHealHeaders(rawUrl, initialHeaders = {}) {
  const candidates = [
    { ...initialHeaders },
    { ...initialHeaders, Referer: originOf(rawUrl) },
    { ...initialHeaders, Referer: 'https://vivamax.cam/' },
    { ...initialHeaders, Referer: 'https://kisskh.top/' },
  ];
  const tried = new Set();
  for (const hdrs of candidates) {
    const refKey = hdrs.Referer || '';
    if (tried.has(refKey)) continue;
    tried.add(refKey);
    const res = await fetchWithTimeout(rawUrl, {
      method: 'GET',
      timeoutMs: 4500,
      skipBody: true,
      headers: { Range: 'bytes=0-1', ...hdrs },
    });
    if (res.status >= 200 && res.status < 400) return hdrs;
    if (res.status === 416) return hdrs;
  }
  return null;
}

/**
 * Dean Edwards JavaScript Packer decoder supporting single and multi-block obfuscated scripts.
 */
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

function unbase(token, rad) {
  if (rad <= 36) {
    const v = parseInt(token, rad);
    return Number.isNaN(v) ? -1 : v;
  }
  let res = 0;
  for (const c of token) {
    const idx = ALPHABET.indexOf(c);
    if (idx === -1 || idx >= rad) return -1;
    res = res * rad + idx;
  }
  return res;
}

function decodePacked(rawPayload, radix, symtab) {
  if (!rawPayload || radix < 2 || radix > 62) return null;
  const payload = rawPayload
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
  return payload.replace(/\b[0-9a-zA-Z]+\b/g, (word) => {
    const idx = unbase(word, radix);
    if (idx >= 0 && idx < symtab.length && symtab[idx]) return symtab[idx];
    return word;
  });
}

function unpackAllJs(source) {
  if (!source || typeof source !== 'string') return [];
  const results = [];
  const blockRegex = /eval\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[rd]\s*\)[\s\S]*?\}\s*\(\s*(['"])([\s\S]*?)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])([\s\S]*?)\5\.split\(\s*['"]\|['"]\s*\)/g;
  let m;
  while ((m = blockRegex.exec(source)) !== null) {
    const decoded = decodePacked(m[2], parseInt(m[3], 10) || 36, m[6].split('|'));
    if (decoded) results.push(decoded);
  }
  if (!results.length) {
    const legacy = /\}\s*\(\s*['"]([\s\S]*)['"]\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*['"]([\s\S]*)['"]\.split\(['"]\|['"]\)/.exec(source);
    if (legacy) {
      const decoded = decodePacked(legacy[1], parseInt(legacy[2], 10) || 36, legacy[4].split('|'));
      if (decoded) results.push(decoded);
    }
  }
  return results;
}

function cleanProviderName(rawName, url = '') {
  const lower = String(rawName || '').toLowerCase();
  const urlLower = String(url || '').toLowerCase();
  if (lower.includes('fojik') || lower.includes('mlwbd') || urlLower.includes('fojik')) return 'Fojik [MLWBD]';
  if (lower.includes('hdhub') || urlLower.includes('hdhub4u') || urlLower.includes('hubcloud')) return 'HDHub4u Cloud';
  if (lower.includes('bollyflix') || urlLower.includes('bollyflix')) return 'BollyFlix Direct';
  if (lower.includes('hotmaza') || urlLower.includes('hotmaza') || urlLower.includes('azmaal')) return 'HotMaza Direct';
  if (lower.includes('vegamovies') || (lower.includes('vega') && !lower.includes('videasy')) || urlLower.includes('vegamovies')) return 'VegaMovies HD';
  if (lower.includes('callisto')) return 'Callisto Direct';
  if (lower.includes('vidbolt')) return 'VidBolt HLS';
  if (lower.includes('vixsrc') || urlLower.includes('vixsrc')) return 'VixSrc HLS';
  if (lower.includes('netmirror') || urlLower.includes('netmirror')) {
    if (lower.includes('netflix')) return 'NetMirror (Netflix CDN)';
    if (lower.includes('prime')) return 'NetMirror (Prime CDN)';
    return 'NetMirror CDN';
  }
  if (lower.includes('streamflix') || urlLower.includes('streamflix')) return 'StreamFlix';
  if (lower.includes('castletv') || lower.includes('castle')) {
    const br = /\[(.*?)\]/.exec(rawName);
    return br ? `CastleTV [${br[1]}]` : 'CastleTV';
  }
  if (lower.includes('4khdhub')) return '4KHDHub (10Gbps CDN)';
  if (lower.includes('onetouch') || lower.includes('loklok')) return 'OneTouchTV (LokLok)';
  if (lower.includes('hdghar')) return 'HDGharTV (Dual Audio)';
  if (lower.includes('dahmer')) return 'DahmerMovies';
  if (lower.includes('bdix')) {
    return lower.includes('wifi') || lower.includes('local') ? 'BDIX Direct Local (WiFi)' : 'BDIX High-Speed CDN';
  }
  if (lower.includes('filemoon')) return 'Filemoon CDN';
  if (lower.includes('streamtape')) return 'Streamtape MP4';
  if (lower.includes('dood')) return 'DoodStream MP4';
  if (lower.includes('voe')) return 'Voe CDN';
  if (lower.includes('vivamax')) return 'Asian Hot (Vivamax)';
  if (lower.includes('kissasian')) return 'Asian Hot (KissAsian)';
  if (lower.includes('kisskh')) return 'Asian Hot (KissKh)';
  if (lower.includes('cat3') || lower.includes('asian hot')) return 'Asian Hot Direct';
  const cleaned = String(rawName || '').split('|')[0].trim();
  return cleaned || 'Direct Stream';
}

function scoreStream(s) {
  let score = 0;
  const name = String(s.serverName || '').toLowerCase();
  const urlLow = String(s.url || s.directUrl || '').toLowerCase();
  if (name.includes('moviesbuzz') || name.includes('fast cdn') || name.includes('direct cloud cdn')) score += 600;
  if (name.includes('bdix')) score += 400;
  if (name.includes('fojik') || name.includes('mlwbd')) score += 380;
  if (name.includes('hdhub')) score += 350;
  if (name.includes('bollyflix')) score += 340;
  if (name.includes('hotmaza')) score += 335;
  if (name.includes('vega')) score += 330;
  if (name.includes('callisto')) score += 325;
  if (name.includes('vidbolt')) score += 320;
  if (name.includes('vixsrc')) score += 310;
  if (name.includes('netmirror')) score += 300;
  if (name.includes('castle')) score += 290;
  if (name.includes('dahmer')) score += 285;
  if (name.includes('onetouch')) score += 275;
  if (name.includes('streamflix')) score += 260;
  if (name.includes('hdghar')) score += 250;
  if (name.includes('flixsix') || name.includes('streamtape') || name.includes('filemoon') || name.includes('dood') || name.includes('voe')) score += 240;
  if (s.isHls) score += 160;
  else if (s.isDirectFile && !urlLow.includes('.mkv')) score += 145;
  else if (urlLow.includes('.mkv')) score -= 60;
  if (String(s.quality || '').includes('4K') || String(s.quality || '').includes('2160')) score += 35;
  else if (String(s.quality || '').includes('1080')) score += 25;
  else if (String(s.quality || '').includes('720')) score += 10;
  return score;
}

function sortAndDeduplicate(streams) {
  const seen = new Set();
  const unique = [];
  for (const s of streams || []) {
    const key = String(s.url || s.directUrl || '').trim();
    if (!key || s.isEmbed || seen.has(key)) continue;
    seen.add(key);
    unique.push({
      ...s,
      url: key,
      directUrl: key,
      downloadUrl: s.downloadUrl || key,
      isMkv: /\.mkv(\?|$)/i.test(key) || /mkv/i.test(s.format || ''),
    });
  }
  unique.sort((a, b) => scoreStream(b) - scoreStream(a));
  return unique;
}

module.exports = {
  DEFAULT_UA,
  DEAD_DOMAINS,
  EMBED_DOMAINS,
  unescapeHtml,
  cleanMediaUrl,
  originOf,
  isEmbedUrl,
  isDirectVideoUrl,
  inferHostReferer,
  resolveHeadersForUrl,
  unwrapProxiedUrl,
  fetchWithTimeout,
  postForm,
  verifyOrHealHeaders,
  unpackAllJs,
  cleanProviderName,
  sortAndDeduplicate,
};
