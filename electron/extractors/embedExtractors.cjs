'use strict';

const {
  DEFAULT_UA,
  cleanMediaUrl,
  fetchWithTimeout,
  isDirectVideoUrl,
  originOf,
  resolveHeadersForUrl,
  unpackAllJs,
} = require('./common.cjs');

const STREAMTAPE_DOMAINS = [
  'streamtape.', 'streamta.pe', 'streamadblockplus.', 'tapewithadblock.',
  'adblocktape.', 'antiadtape.', 'shavetape.', 'watchadsontape.',
  'strtape', 'streamtape',
];

const FILEMOON_DOMAINS = [
  'filemoon.sx', 'filemoon.to', 'filemoon.in', 'filemoon.link',
  'byse.sx', 'moonplayer', 'fmoon', 'filemoon',
];

const DOOD_DOMAINS = [
  'dood.', 'd000d.', 'ds2play.', 'ds2video.', 'do0od.',
  'doodstream.', 'playmogo.', 'doply.', 'myvidplay.', 'vidply.',
];

const VOE_DOMAINS = [
  'voe.sx', 'voe-network.net', 'voe.eu', 'voe.', 'jilliandescribecompany', 'mikaylaarealike',
];

const PACKED_DOMAINS = [
  'streamwish', 'wishembed', 'awish', 'vidhide', 'dhtpre', 'filelions',
  'ryderjet', 'earnvids', 'lulustream', 'luluvdo', 'lulu.', 'mixdrop',
  'mdfx9dc', 'ok.ru', 'odnoklassniki', 'dailymotion', 'veev.to', 'streamhub',
  'rpmvid', 'upns', 'abyss', 'hydrax',
];

async function extractStreamtape(url, referer = '') {
  const cleanUrl = cleanMediaUrl(url);
  const lower = cleanUrl.toLowerCase();
  if (!lower.startsWith('http') || lower.includes('tapecontent.net') || lower.includes('/get_video')) return [];
  if (!STREAMTAPE_DOMAINS.some((d) => lower.includes(d))) return [];

  const embedOrigin = originOf(cleanUrl, 'https://streamtape.com/').replace(/\/$/, '');
  const effRef = referer || `${embedOrigin}/`;
  const resp = await fetchWithTimeout(cleanUrl, {
    timeoutMs: 10000,
    headers: { Referer: effRef },
  });
  if (!resp.ok || !resp.text) return [];
  const html = resp.text;

  let assembled = null;
  const scriptRegex = /getElementById\(\s*['"](?:norobotlink|robotlink|videolink)['"]\s*\)\.innerHTML\s*=\s*['"]([^'"]+)['"]\s*\+\s*\(?\s*['"]([^'"]+)['"]\s*\)?((?:\s*\.substring\(\s*\d+\s*\))*)/;
  const m = scriptRegex.exec(html);
  if (m) {
    const prefix = m[1];
    let tail = m[2];
    const subRegex = /\.substring\(\s*(\d+)\s*\)/g;
    let sm;
    while ((sm = subRegex.exec(m[3] || '')) !== null) {
      const idx = parseInt(sm[1], 10) || 0;
      if (idx >= 0 && idx < tail.length) tail = tail.slice(idx);
    }
    assembled = prefix + tail;
  }
  if (!assembled) {
    const fb = /id=["'](?:norobotlink|robotlink|videolink)["'][^>]*>\s*(\/\/[^<\s]+|\/get_video[^<\s]+|https?:\/\/[^<\s]+)\s*</.exec(html);
    if (fb) assembled = fb[1].trim();
  }
  if (!assembled) return [];

  let getVideoUrl = assembled.startsWith('//')
    ? `https:${assembled}`
    : assembled.startsWith('/')
      ? `${embedOrigin}${assembled}`
      : assembled.startsWith('http') ? assembled : `https://${assembled}`;
  getVideoUrl = cleanMediaUrl(getVideoUrl);
  if (!getVideoUrl.includes('stream=1')) {
    getVideoUrl += (getVideoUrl.includes('?') ? '&' : '?') + 'stream=1';
  }

  let resolvedDirect = getVideoUrl;
  try {
    const hop = await fetchWithTimeout(getVideoUrl, {
      timeoutMs: 8000,
      redirect: 'manual',
      skipBody: true,
      headers: { Referer: `${embedOrigin}/` },
    });
    if (hop.location && hop.location.startsWith('http')) resolvedDirect = hop.location;
  } catch { /* Keep get_video fallback */ }

  return [{
    serverName: '⚡ Streamtape Direct MP4',
    quality: '1080P HD',
    url: resolvedDirect,
    directUrl: resolvedDirect,
    isEmbed: false,
    isDirectFile: true,
    isHls: false,
    headers: { 'User-Agent': DEFAULT_UA, Referer: `${embedOrigin}/` },
    notes: 'In-App Extracted • Direct CDN MP4',
  }];
}

async function extractFilemoon(url, referer = '') {
  const cleanUrl = cleanMediaUrl(url);
  if (!FILEMOON_DOMAINS.some((d) => cleanUrl.toLowerCase().includes(d))) return [];
  const origin = originOf(cleanUrl, 'https://filemoon.sx/');
  const effRef = referer || origin;
  const resp = await fetchWithTimeout(cleanUrl, { timeoutMs: 10000, headers: { Referer: effRef } });
  if (!resp.ok || !resp.text) return [];

  const blocks = [...unpackAllJs(resp.text), resp.text];
  const inner = /<iframe[^>]+src=["'](https?:\/\/[^"']+)["']/i.exec(resp.text);
  if (inner && inner[1] !== cleanUrl) {
    const inResp = await fetchWithTimeout(inner[1], { timeoutMs: 9000, headers: { Referer: cleanUrl } });
    if (inResp.ok && inResp.text) blocks.push(...unpackAllJs(inResp.text), inResp.text);
  }

  const headers = { 'User-Agent': DEFAULT_UA, Referer: origin, Origin: origin.replace(/\/$/, '') };
  const mediaRe = /(?:file|sources|src|hls|url)\s*[:=]\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']/gi;
  const seen = new Set();
  const out = [];
  for (const blk of blocks) {
    let m;
    while ((m = mediaRe.exec(blk)) !== null) {
      const mediaUrl = m[1].replace(/\\\//g, '/').trim();
      if (mediaUrl.startsWith('http') && !seen.has(mediaUrl)) {
        seen.add(mediaUrl);
        const isHls = /\.m3u8/i.test(mediaUrl);
        out.push({
          serverName: '⚡ Filemoon CDN',
          quality: '1080P FHD',
          url: mediaUrl,
          directUrl: mediaUrl,
          isEmbed: false,
          isDirectFile: !isHls,
          isHls,
          headers,
          notes: 'In-App Extracted • Filemoon Direct',
        });
      }
    }
  }
  return out;
}

async function extractDood(url, referer = '') {
  const cleanUrl = cleanMediaUrl(url);
  if (!DOOD_DOMAINS.some((d) => cleanUrl.toLowerCase().includes(d))) return [];
  const effRef = referer || originOf(cleanUrl, 'https://d000d.com/');
  const resp = await fetchWithTimeout(cleanUrl, { timeoutMs: 10000, headers: { Referer: effRef } });
  if (!resp.ok || !resp.text) return [];

  const passMatch = /(\/pass_md5\/[^'"\\\s]+)/.exec(resp.text);
  if (!passMatch) return [];
  const origin = originOf(resp.finalUrl, 'https://d000d.com/').replace(/\/$/, '');
  const passResp = await fetchWithTimeout(`${origin}${passMatch[1]}`, {
    timeoutMs: 9000,
    headers: { Referer: resp.finalUrl, 'X-Requested-With': 'XMLHttpRequest' },
  });
  const basePrefix = (passResp.text || '').trim();
  if (!basePrefix.startsWith('http')) return [];

  const tokMatch = /[?&]token=([^&'"\\\s]+)|makePlay\(\)[\s\S]{0,400}?\?token=([^&'"\\\s]+)/.exec(resp.text);
  const token = tokMatch?.[1] || tokMatch?.[2] || passMatch[1].split('/').pop();
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let salt = '';
  for (let i = 0; i < 10; i++) salt += chars[Math.floor(Math.random() * chars.length)];
  const directUrl = `${basePrefix}${salt}?token=${token}&expiry=${Date.now()}`;

  return [{
    serverName: '⚡ DoodStream Direct MP4',
    quality: 'HD MP4',
    url: directUrl,
    directUrl,
    isEmbed: false,
    isDirectFile: true,
    isHls: false,
    headers: { 'User-Agent': DEFAULT_UA, Referer: `${origin}/` },
    notes: 'In-App Extracted • DoodStream Direct',
  }];
}

async function extractVoe(url, referer = '') {
  const cleanUrl = cleanMediaUrl(url);
  if (!VOE_DOMAINS.some((d) => cleanUrl.toLowerCase().includes(d))) return [];
  let curUrl = cleanUrl;
  let resp = await fetchWithTimeout(curUrl, { timeoutMs: 10000, headers: { Referer: referer || 'https://voe.sx/' } });
  if (!resp.ok || !resp.text) return [];
  let html = resp.text;

  const redir = /window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i.exec(html);
  if (redir && redir[1] !== curUrl) {
    curUrl = redir[1];
    resp = await fetchWithTimeout(curUrl, { timeoutMs: 10000, headers: { Referer: cleanUrl } });
    if (resp.ok && resp.text) html = resp.text;
  }

  const finalOrigin = originOf(resp.finalUrl || curUrl, 'https://voe.sx/');
  let hlsUrl = /['"]hls['"]\s*:\s*['"]([^'"]+)['"]/.exec(html)?.[1] || '';
  let mp4Url = /['"]mp4['"]\s*:\s*['"]([^'"]+)['"]/.exec(html)?.[1] || '';

  if (!hlsUrl && !mp4Url) {
    const b64M = /var\s+sources\s*=\s*['"]([A-Za-z0-9+/=]+)['"]/.exec(html);
    if (b64M) {
      try {
        const dec = Buffer.from(b64M[1], 'base64').toString('utf8');
        hlsUrl = /['"]hls['"]\s*:\s*['"]([^'"]+)['"]/.exec(dec)?.[1] || '';
        mp4Url = /['"]mp4['"]\s*:\s*['"]([^'"]+)['"]/.exec(dec)?.[1] || '';
      } catch { /* Ignore */ }
    }
  }
  if (!hlsUrl && !mp4Url) {
    const atobRe = /atob\(\s*['"]([A-Za-z0-9+/=]{20,})['"]\s*\)/g;
    let am;
    while ((am = atobRe.exec(html)) !== null) {
      try {
        const dec = Buffer.from(am[1], 'base64').toString('utf8');
        const cand = /(https?:\/\/[^\s"'\\]+\.(?:m3u8|mp4)[^\s"'\\]*)/.exec(dec)?.[1];
        if (cand) {
          if (cand.includes('.m3u8')) hlsUrl = cand;
          else mp4Url = cand;
          break;
        }
      } catch { /* Ignore */ }
    }
  }

  const headers = { 'User-Agent': DEFAULT_UA, Referer: finalOrigin };
  const out = [];
  if (hlsUrl && hlsUrl.startsWith('http')) {
    out.push({
      serverName: '⚡ Voe CDN HLS',
      quality: '1080P FHD',
      url: hlsUrl,
      directUrl: hlsUrl,
      isEmbed: false,
      isDirectFile: false,
      isHls: true,
      headers,
      notes: 'In-App Extracted • Native HLS Direct Stream',
    });
  }
  if (mp4Url && mp4Url.startsWith('http')) {
    out.push({
      serverName: '⚡ Voe CDN MP4',
      quality: '1080P FHD',
      url: mp4Url,
      directUrl: mp4Url,
      isEmbed: false,
      isDirectFile: true,
      isHls: false,
      headers,
      notes: 'In-App Extracted • Direct MP4 Stream',
    });
  }
  return out;
}

function resolveAbs(raw, base) {
  const cleaned = cleanMediaUrl(raw).replace(/\\\//g, '/');
  if (!cleaned) return '';
  try { return new URL(cleaned, base).toString(); } catch { return cleaned; }
}

function isRealVideoUrl(u) {
  if (!u || !u.startsWith('http')) return false;
  const low = u.toLowerCase();
  return !low.includes('blank.mp4') && !low.includes('sample.') && !low.includes('.png') && !low.includes('.jpg') && !low.includes('jwplayer');
}

function detectPackedLabel(url) {
  const low = url.toLowerCase();
  if (low.includes('streamwish') || low.includes('awish') || low.includes('wishembed')) return 'StreamWish CDN';
  if (low.includes('vidhide') || low.includes('dhtpre')) return 'VidHide CDN';
  if (low.includes('filelions') || low.includes('ryderjet')) return 'FileLions CDN';
  if (low.includes('lulustream') || low.includes('luluvdo') || low.includes('lulu.')) return 'LuluStream CDN';
  if (low.includes('mixdrop') || low.includes('mdfx9dc')) return 'Mixdrop MP4';
  if (low.includes('veev.')) return 'Veev CDN';
  if (low.includes('dailymotion')) return 'Dailymotion HLS';
  if (low.includes('earnvids')) return 'EarnVids HLS';
  return 'Cloud Direct CDN';
}

async function extractPackedVideo(url, referer = '') {
  const cleanUrl = cleanMediaUrl(url);
  if (!cleanUrl.startsWith('http')) return [];
  const origin = originOf(cleanUrl, 'https://streamwish.to/');
  const resp = await fetchWithTimeout(cleanUrl, {
    timeoutMs: 9000,
    headers: { Referer: referer || origin },
  });
  if (!resp.ok || !resp.text) return [];
  const html = resp.text;
  const finalUrl = resp.finalUrl || cleanUrl;
  const finalOrigin = originOf(finalUrl, origin);
  const label = detectPackedLabel(finalUrl);
  const defaultHeaders = { 'User-Agent': DEFAULT_UA, Referer: finalOrigin, Origin: finalOrigin.replace(/\/$/, '') };

  if (/ok\.ru|odnoklassniki/i.test(finalUrl)) {
    const attrM = /data-options=["']([^"']+)["']/i.exec(html);
    if (attrM) {
      try {
        const opt = JSON.parse(attrM[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
        const meta = JSON.parse(opt?.flashvars?.metadata || '{}');
        const order = { full: 0, hd: 1, sd: 2, low: 3, lowest: 4, mobile: 5 };
        const list = (meta.videos || [])
          .slice()
          .sort((a, b) => (order[String(a.name).toLowerCase()] ?? 9) - (order[String(b.name).toLowerCase()] ?? 9))
          .map((v) => {
            const vUrl = cleanMediaUrl(v.url);
            const q = String(v.name || 'HD').toUpperCase();
            return vUrl.startsWith('http') ? {
              serverName: `⚡ OK.ru Direct (${q})`,
              quality: q,
              url: vUrl,
              directUrl: vUrl,
              isEmbed: false,
              isDirectFile: true,
              isHls: /\.m3u8/i.test(vUrl),
              headers: defaultHeaders,
              notes: 'In-App Extracted • OK.ru CDN',
            } : null;
          })
          .filter(Boolean);
        if (list.length) return list;
      } catch { /* Fall through */ }
    }
  }

  const candidates = [...unpackAllJs(html), html];
  const seen = new Set();
  const out = [];
  const pushUrl = (raw) => {
    const abs = resolveAbs(raw, finalUrl);
    if (!isRealVideoUrl(abs) || seen.has(abs)) return;
    seen.add(abs);
    const isHls = /\.m3u8/i.test(abs) || /\/hls\//i.test(abs);
    out.push({
      serverName: `⚡ ${label}`,
      quality: isHls ? '1080P HLS' : '1080P MP4',
      url: abs,
      directUrl: abs,
      isEmbed: false,
      isDirectFile: !isHls,
      isHls,
      headers: defaultHeaders,
      notes: `In-App Extracted • ${isHls ? 'Native HLS' : 'Direct MP4'}`,
    });
  };

  for (const chunk of candidates) {
    const mdRe = /MDCore\.wurl\s*=\s*["']([^"']+)["']/g;
    let mm;
    while ((mm = mdRe.exec(chunk)) !== null) pushUrl(mm[1]);

    const quotedRe = /(?:file|hls2|hls3|hls4|src|url|wurl)\s*[:=]\s*["']([^"']+\.(?:m3u8|mp4)(?:\?[^"']*)?)["']/gi;
    let qm;
    while ((qm = quotedRe.exec(chunk)) !== null) pushUrl(qm[1]);
  }

  if (!out.length) {
    const genericRe = /((?:https?:)?\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)(?:\?[^\s"'<>\\]*)?)/gi;
    for (const chunk of candidates) {
      let gm;
      while ((gm = genericRe.exec(chunk)) !== null) pushUrl(gm[1]);
    }
  }

  if (!out.length) {
    const ifr = /<iframe[^>]+src=["']([^"']+)["']/i.exec(html);
    if (ifr) {
      const ifrUrl = resolveAbs(ifr[1], finalUrl);
      if (ifrUrl && ifrUrl !== finalUrl && isDirectVideoUrl(ifrUrl)) pushUrl(ifrUrl);
    }
  }

  return out;
}

async function extractUrl(url, referer = '') {
  const cleanUrl = cleanMediaUrl(url);
  if (!cleanUrl.startsWith('http')) return [];
  if (isDirectVideoUrl(cleanUrl)) {
    const isHls = /\.m3u8/i.test(cleanUrl);
    return [{
      serverName: '⚡ Direct Fast CDN',
      quality: '1080P FHD',
      url: cleanUrl,
      directUrl: cleanUrl,
      isEmbed: false,
      isDirectFile: !isHls,
      isHls,
      headers: resolveHeadersForUrl(cleanUrl, {}, referer),
      notes: 'In-App Unwrapped Direct Stream',
    }];
  }

  const lower = cleanUrl.toLowerCase();
  if (STREAMTAPE_DOMAINS.some((d) => lower.includes(d))) return extractStreamtape(cleanUrl, referer);
  if (FILEMOON_DOMAINS.some((d) => lower.includes(d))) return extractFilemoon(cleanUrl, referer);
  if (DOOD_DOMAINS.some((d) => lower.includes(d))) return extractDood(cleanUrl, referer);
  if (VOE_DOMAINS.some((d) => lower.includes(d))) return extractVoe(cleanUrl, referer);
  if (PACKED_DOMAINS.some((d) => lower.includes(d))) return extractPackedVideo(cleanUrl, referer);
  return [];
}

async function resolveEmbedToDirect(embedStream, { allowSniffer = false, snifferFn = null, snifferTimeoutMs = 11000 } = {}) {
  const cleanUrl = cleanMediaUrl(embedStream.url || embedStream.directUrl);
  if (!cleanUrl.startsWith('http')) return [];
  const ref = embedStream.headers?.Referer || '';

  if (isDirectVideoUrl(cleanUrl)) {
    const isHls = /\.m3u8/i.test(cleanUrl);
    return [{
      ...embedStream,
      url: cleanUrl,
      directUrl: cleanUrl,
      isEmbed: false,
      isDirectFile: !isHls,
      isHls,
      headers: resolveHeadersForUrl(cleanUrl, embedStream.headers, ref),
      notes: 'In-App Unwrapped Direct Stream',
    }];
  }

  const nativeStreams = (await extractUrl(cleanUrl, ref)).filter((s) => !s.isEmbed && s.url.startsWith('http'));
  if (nativeStreams.length) {
    return nativeStreams.map((resolved) => ({
      ...resolved,
      serverName: /flixsix|kisskh|vivamax|hotmaza/i.test(embedStream.serverName || '')
        ? `${resolved.serverName} • ${embedStream.serverName}`
        : resolved.serverName,
    }));
  }

  // Generic packed JS attempt even on unknown iframe domains
  const genericAttempt = (await extractPackedVideo(cleanUrl, ref)).filter((s) => !s.isEmbed && s.url.startsWith('http'));
  if (genericAttempt.length) return genericAttempt;

  if (allowSniffer && typeof snifferFn === 'function') {
    const sniffed = await snifferFn({ ...embedStream, url: cleanUrl, directUrl: cleanUrl }, snifferTimeoutMs).catch(() => null);
    if (sniffed && sniffed.url && sniffed.url.startsWith('http')) return [sniffed];
  }
  return [];
}

async function resolveAllEmbedsConcurrently(embeds, { allowSniffer = true, snifferFn = null, maxSniffCount = 3 } = {}) {
  if (!Array.isArray(embeds) || !embeds.length) return [];

  const resolved = [];
  const unresolved = [];

  // Bounded concurrency (4 at a time) for fast HTTP/JS unpackers
  const queue = embeds.slice(0, 14);
  for (let i = 0; i < queue.length; i += 4) {
    const batch = queue.slice(i, i + 4);
    const out = await Promise.all(
      batch.map(async (emb) => ({ emb, list: await resolveEmbedToDirect(emb, { allowSniffer: false }) }))
    );
    for (const { emb, list } of out) {
      if (list.length) resolved.push(...list);
      else unresolved.push(emb);
    }
  }

  if (allowSniffer && typeof snifferFn === 'function' && resolved.length === 0 && unresolved.length > 0) {
    // Prioritize known fast Chromium-friendly embed players first
    const ordered = unresolved.slice().sort((a, b) => {
      const scoreEmb = (u) => {
        const s = String(u.url || '').toLowerCase();
        if (s.includes('vidlink.pro')) return 100;
        if (s.includes('vidsrc.cc') || s.includes('vidsrc.to')) return 90;
        if (s.includes('videasy.to')) return 85;
        if (s.includes('multiembed') || s.includes('autoembed')) return 75;
        if (s.includes('vidnest') || s.includes('vidjoy')) return 65;
        return 10;
      };
      return scoreEmb(b) - scoreEmb(a);
    });

    for (const emb of ordered.slice(0, maxSniffCount)) {
      const sniffed = await snifferFn(emb, 11000).catch(() => null);
      if (sniffed && sniffed.url && sniffed.url.startsWith('http')) {
        resolved.push(sniffed);
        break;
      }
    }
  }

  return resolved;
}

module.exports = {
  extractStreamtape,
  extractFilemoon,
  extractDood,
  extractVoe,
  extractPackedVideo,
  extractUrl,
  resolveEmbedToDirect,
  resolveAllEmbedsConcurrently,
};
