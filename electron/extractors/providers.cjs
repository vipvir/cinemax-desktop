'use strict';

const crypto = require('crypto');
const {
  DEAD_DOMAINS,
  DEFAULT_UA,
  cleanMediaUrl,
  cleanProviderName,
  fetchWithTimeout,
  isDirectVideoUrl,
  isEmbedUrl,
  originOf,
  postForm,
  resolveHeadersForUrl,
  sortAndDeduplicate,
  unescapeHtml,
  unwrapProxiedUrl,
  verifyOrHealHeaders,
} = require('./common.cjs');
const { extractUrl, resolveAllEmbedsConcurrently } = require('./embedExtractors.cjs');

function withTimeout(promise, ms, fallback = []) {
  let t;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise((res) => { t = setTimeout(() => res(fallback), ms); }),
  ]).finally(() => clearTimeout(t));
}

function cleanSearchTitle(raw) {
  return String(raw || '')
    .replace(/\b(hindi|web\s*series|season\s*\d+|s\d+|full\s*episodes?|full\s*movie|dubbed|dual\s*audio|uncut|18\+)\b/gi, ' ')
    .replace(/\s*[\(\[\{].*?[\)\]\}]\s*/g, ' ')
    .replace(/[:\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleMatchConfidence(candidate, target) {
  const clean = (s) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const cClean = clean(candidate);
  const stop = new Set(['the', 'and', 'season', 'episode', 'part', 'vol']);
  const tokens = clean(cleanSearchTitle(target)).split(' ').filter((w) => w.length > 1 && !stop.has(w));
  if (!tokens.length) return false;
  const hit = tokens.filter((t) => cClean.includes(t)).length;
  return tokens.length <= 2 ? hit === tokens.length : hit / tokens.length >= 0.6;
}

/* ============================================================================
 * 1. BACKEND FAST STREAMS (apk.moviesbuzz.top/api/stream + series/api/stream)
 * ========================================================================== */
async function extractBackendFast({ tmdbId, isSeries, season, episode, hotMediaId }) {
  const direct = [];
  const embeds = [];

  if (hotMediaId) {
    const r = await fetchWithTimeout(
      `https://moviesbuzz.top/series/api/stream?id=${encodeURIComponent(hotMediaId)}&season=${season}&episode=${episode}`,
      { timeoutMs: 7000 }
    );
    const list = r.json?.streams || [];
    for (const s of list) {
      const rawUrl = s.directUrl || s.downloadUrl || '';
      const cleanUrl = cleanMediaUrl(rawUrl);
      if (!cleanUrl.startsWith('http')) continue;
      const hdrs = resolveHeadersForUrl(cleanUrl, s.headers || {}, r.json?.sourceUrl || '');
      if (s.isEmbed || isEmbedUrl(cleanUrl)) {
        embeds.push({
          serverName: s.serverName || '⚡ Cloud Embed',
          quality: String(s.quality || '1080P').toUpperCase(),
          url: cleanUrl,
          directUrl: cleanUrl,
          isEmbed: true,
          headers: hdrs,
          notes: s.notes || 'CinemaX Series CDN',
        });
      } else {
        const isHls = !!s.isHls || /\.m3u8/i.test(cleanUrl);
        direct.push({
          serverName: s.serverName || 'Hot Series Direct',
          quality: String(s.quality || '1080P').toUpperCase(),
          url: cleanUrl,
          directUrl: cleanUrl,
          downloadUrl: s.downloadUrl || cleanUrl,
          isEmbed: false,
          isDirectFile: !isHls,
          isHls,
          headers: hdrs,
          notes: s.notes || '⚡ Instant Series Direct CDN',
        });
      }
    }
    return { direct, embeds };
  }

  if (!tmdbId || Number(tmdbId) <= 0 || Number(tmdbId) > 7_000_000_000) return { direct, embeds };
  const ep = isSeries ? `tv/${tmdbId}?season=${season}&episode=${episode}` : `movie/${tmdbId}`;
  const resp = await fetchWithTimeout(`https://apk.moviesbuzz.top/api/stream/${ep}`, { timeoutMs: 8000 });
  const root = resp.json || {};
  const list = [...(root.streams || [])];
  if (root.selectedStream) {
    const selUrl = String(root.selectedStream.url || root.selectedStream.directUrl || root.selectedStream.direct_url || '').trim();
    if (selUrl && !list.some((x) => (x.url || x.directUrl || x.direct_url) === selUrl)) list.unshift(root.selectedStream);
  }

  for (const item of list) {
    const rawUrl = String(item.url || item.directUrl || item.direct_url || '').trim();
    if (!rawUrl) continue;
    const low = rawUrl.toLowerCase();
    const isProxied = rawUrl.includes('m3u8-proxy') || rawUrl.includes('ts-proxy');
    const isNakedPrivate = !isProxied && (low.includes('172.16.') || low.includes('192.168.') || /\b10\./.test(low));
    if (isNakedPrivate || low.includes('scalableimpactgroup') || low.includes('onlinecoaching') || low.includes('hbplay.pages.dev')) continue;

    const rawName = String(item.name || item.provider || item.label || 'Direct Stream').trim();
    const unwrapped = unwrapProxiedUrl(rawUrl, item.headers || {});
    if (unwrapped.isPreview) continue;

    const nameLower = rawName.toLowerCase();
    const isCastle = nameLower.includes('castle') || unwrapped.url.includes('hscow.com') || unwrapped.url.includes('fcxmb.com');
    if (isSeries && isCastle) continue;

    const hdrs = { ...unwrapped.headers };
    if (nameLower.includes('onetouch') || nameLower.includes('loklok')) {
      hdrs['User-Agent'] = 'Dalvik/2.1.0 (Linux; U; Android 16; SM-S985B Build/UP843)';
      delete hdrs.Referer;
      delete hdrs.Origin;
    } else if (nameLower.includes('castle')) {
      hdrs.Referer = 'https://castletv.net/';
    } else if (nameLower.includes('vixsrc')) {
      hdrs.Referer = 'https://vixsrc.to/';
    }

    const primaryUrl = isProxied ? rawUrl : unwrapped.url;
    const fmt = String(item.format || '').toLowerCase();
    const isHls = fmt === 'm3u8' || primaryUrl.includes('.m3u8') || primaryUrl.includes('m3u8-proxy') || primaryUrl.includes('/hls/');
    const isDirectFile = fmt === 'mp4' || fmt === 'mkv' || /\.(mp4|mkv)/i.test(primaryUrl);

    direct.push({
      serverName: cleanProviderName(rawName, primaryUrl),
      quality: String(item.quality || '1080P').toUpperCase(),
      url: primaryUrl,
      directUrl: primaryUrl,
      downloadUrl: primaryUrl,
      proxiedUrl: rawUrl,
      isEmbed: false,
      isDirectFile,
      isHls,
      headers: hdrs,
      notes: isHls ? 'High-Speed Master HLS Stream' : 'High-Speed Direct Video Stream',
    });
  }

  for (const emb of (root.embedServers || [])) {
    let eUrl = String(emb.embedUrl || emb.url || '').trim();
    if (!eUrl || DEAD_DOMAINS.some((d) => eUrl.includes(d))) continue;
    if (eUrl.includes('autoembed.co')) {
      eUrl = isSeries ? `https://autoembed.me/tv/tmdb/${tmdbId}/${season}/${episode}` : `https://autoembed.me/movie/tmdb/${tmdbId}`;
    }
    embeds.push({
      serverName: cleanProviderName(emb.name || 'Stream Server', eUrl),
      quality: 'HD 1080P',
      url: eUrl,
      directUrl: eUrl,
      isEmbed: true,
      headers: { Referer: originOf(eUrl, 'https://autoembed.co/'), 'User-Agent': DEFAULT_UA },
      notes: 'Interactive Web Embed Server',
    });
  }

  return { direct, embeds };
}

/* ============================================================================
 * 2. BDIX EXTRACTOR (Backend BDIX API + DhakaFlix Crawl)
 * ========================================================================== */
async function extractBdix({ tmdbId, title, isSeries, season, episode }) {
  const TS_PROXY = 'https://apk.moviesbuzz.top/ts-proxy?url=';
  const out = [];

  if (tmdbId > 0 && tmdbId < 7_000_000_000) {
    const ep = isSeries ? `tv/${tmdbId}?season=${season}&episode=${episode}` : `movie/${tmdbId}`;
    const r = await fetchWithTimeout(`https://apk.moviesbuzz.top/api/extractor/bdix/${ep}`, { timeoutMs: 6000 });
    for (const item of (r.json?.streams || [])) {
      const rawStream = String(item.url || item.directUrl || '').trim();
      if (!rawStream) continue;
      let upstream = String(item.rawUrl || item.directUpstreamUrl || '').trim();
      if (!upstream) {
        try { upstream = new URL(rawStream).searchParams.get('url') || rawStream; } catch { upstream = rawStream; }
      }
      const proxied = (rawStream.includes('ts-proxy') || rawStream.includes('m3u8-proxy'))
        ? rawStream
        : `${TS_PROXY}${encodeURIComponent(upstream)}`;
      const isHls = item.format === 'm3u8' || rawStream.includes('.m3u8');
      const sz = item.size ? ` (${item.size})` : '';
      out.push({
        serverName: 'BDIX High-Speed CDN',
        quality: String(item.quality || '1080P').toUpperCase(),
        url: proxied,
        directUrl: proxied,
        isEmbed: false,
        isDirectFile: !isHls,
        isHls,
        headers: { 'User-Agent': DEFAULT_UA },
        notes: `BDIX 10Gbps Proxy CDN${sz}`,
      });
    }
    if (out.length) return out;
  }

  // Stage 2 quick directory scan on DHAKA-FLIX (succeeds cleanly when user is on BDIX Wi-Fi)
  const cleanTitle = cleanSearchTitle(title);
  const tokens = cleanTitle.toLowerCase().split(' ').filter((t) => t.length >= 2);
  if (!tokens.length || isSeries) return out;

  const ym = /\b(19\d{2}|20\d{2})\b/.exec(String(title || ''));
  const year = ym ? ym[1] : '2024';
  const dirs = [
    `http://172.16.50.14/DHAKA-FLIX-14/English%20Movies%20(1080p)/(${year})%201080p/`,
    `http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/(${year})/`,
    `http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/(${year})/`,
  ];
  await Promise.all(dirs.map(async (dir) => {
    const r = await fetchWithTimeout(dir, { timeoutMs: 2500 });
    if (!r.ok || !r.text) return;
    const hrefs = [...r.text.matchAll(/href=["']([^"']+\/)["']/gi)].map((m) => m[1]);
    for (const f of hrefs) {
      const dec = decodeURIComponent(f).toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
      if (tokens.slice(0, 2).every((t) => dec.includes(t))) {
        const subUrl = f.startsWith('http') ? f : (f.startsWith('/') ? `${originOf(dir).replace(/\/$/, '')}${f}` : `${dir}${f}`);
        const sub = await fetchWithTimeout(subUrl, { timeoutMs: 2500 });
        if (!sub.ok || !sub.text) break;
        const vid = [...sub.text.matchAll(/href=["']([^"']+\.(?:mp4|mkv|m3u8))["']/gi)][0]?.[1];
        if (vid) {
          const fullVid = vid.startsWith('http') ? vid : `${subUrl}${vid}`;
          out.push({
            serverName: 'BDIX Direct Local (WiFi)',
            quality: '1080P',
            url: fullVid,
            directUrl: fullVid,
            isEmbed: false,
            isDirectFile: true,
            isHls: false,
            headers: { 'User-Agent': DEFAULT_UA },
            notes: 'BDIX Local LAN • 1Gbps Direct Speed',
          });
        }
        break;
      }
    }
  }));
  return out;
}

/* ============================================================================
 * 3. FOJIK / MLWBD EXTRACTOR
 * ========================================================================== */
async function extractFojik({ title, isSeries, season, episode }) {
  const BASE = 'https://fojik.com';
  const cleanTitle = cleanSearchTitle(title);
  if (!cleanTitle) return [];
  const ym = /\b(19\d{2}|20\d{2})\b/.exec(String(title || ''));
  const year = ym ? ym[1] : '';
  const slug = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  let postHtml = '';
  let permalink = '';
  if (slug) {
    const candidates = isSeries
      ? [`${BASE}/movie/${slug}-season-${season}/`, `${BASE}/movie/${slug}/`]
      : [...(year ? [`${BASE}/movie/${slug}-${year}/`] : []), `${BASE}/movie/${slug}/`];
    for (const cand of candidates) {
      const r = await fetchWithTimeout(cand, { timeoutMs: 5500, headers: { Referer: `${BASE}/` } });
      if (r.ok && r.text && (r.text.includes('name="FU"') || r.text.includes("name='FU'") || r.text.includes('id="link-'))) {
        postHtml = r.text;
        permalink = cand;
        break;
      }
    }
  }

  if (!postHtml) {
    const sRes = await fetchWithTimeout(`${BASE}/?s=${encodeURIComponent(year ? `${cleanTitle} ${year}` : cleanTitle)}`, {
      timeoutMs: 6500,
      headers: { Referer: `${BASE}/` },
    });
    if (!sRes.ok || !sRes.text) return [];
    const posts = [...sRes.text.matchAll(/<div class="result-item">[\s\S]*?<a\s+href="([^"]+)"[\s\S]*?alt="([^"]+)"/g)]
      .map((m) => ({ url: m[1].trim(), title: unescapeHtml(m[2].trim()) }));
    const match = posts.find((p) => titleMatchConfidence(p.title, title)) || posts[0];
    if (!match) return [];
    const pRes = await fetchWithTimeout(match.url, { timeoutMs: 6500, headers: { Referer: `${BASE}/` } });
    if (!pRes.ok || !pRes.text) return [];
    postHtml = pRes.text;
    permalink = match.url;
  }

  const rowRe = /<tr id=['"]link-(\d+)['"]>[\s\S]*?name=['"]FU['"]\s*value=['"]([^'"]+)['"][\s\S]*?name=['"]FN['"]\s*value=['"]([^'"]+)['"][\s\S]*?<strong class=['"]quality['"]>([^<]+)<\/strong>[\s\S]*?<td>([^<]*)<\/td>/g;
  const rows = [...postHtml.matchAll(rowRe)].map((m) => ({
    fu: m[2], fn: m[3], quality: unescapeHtml(m[4].trim()), language: unescapeHtml(m[5].trim()),
  }));
  if (!rows.length) return [];

  const distinctRows = [];
  const seenKey = new Set();
  for (const r of rows) {
    const k = `${r.fu}:::${r.fn}`;
    if (!seenKey.has(k)) { seenKey.add(k); distinctRows.push(r); }
  }

  const out = [];
  for (const row of distinctRows.slice(0, 2)) {
    const r1 = await postForm('https://search.technews24.site/blog.php', { FU: row.fu, FN: row.fn }, permalink, {}, 7000);
    const act1 = /<form[^>]*action=['"]([^'"]+)['"]/.exec(r1.text || '')?.[1];
    const fu2a = /name=['"]FU2['"][^>]*value=['"]([^'"]+)['"]|value=['"]([^'"]+)['"][^>]*name=['"]FU2['"]/.exec(r1.text || '');
    const fu2Val1 = fu2a?.[1] || fu2a?.[2];
    if (!act1 || !fu2Val1) continue;

    const r2 = await postForm(act1, { FU2: fu2Val1 }, 'https://search.technews24.site/blog.php', {}, 7000);
    const act2 = /<form[^>]*action=['"]([^'"]+)['"]/.exec(r2.text || '')?.[1];
    const fu2b = /name=['"]FU2['"][^>]*value=['"]([^'"]+)['"]|value=['"]([^'"]+)['"][^>]*name=['"]FU2['"]/.exec(r2.text || '');
    const fu2Val2 = fu2b?.[1] || fu2b?.[2];
    if (!act2 || !fu2Val2) continue;

    const r3 = await postForm(act2, { FU2: fu2Val2 }, act1, {}, 7000);
    const sss = /var\s+sss\s*=\s*['"]([^'"]+)['"]/.exec(r3.text || '')?.[1];
    const v = /['"]([a-f0-9]{12,16})['"]/.exec(r3.text || '')?.[1];
    if (!sss || !v) continue;

    const host = originOf(act2, 'https://freethemesy.shop/').replace(/\/$/, '');
    const api = await postForm(`${host}/new/l/api/m`, { s: sss, v }, act2, { 'X-Requested-With': 'XMLHttpRequest' }, 7000);
    const linksUrl = String(api.text || '').trim();
    if (!linksUrl.startsWith('http')) continue;

    const lRes = await fetchWithTimeout(linksUrl, { timeoutMs: 7000, headers: { Referer: 'https://freethemesy.shop/' } });
    let targetHtml = lRes.text || '';
    if (isSeries) {
      const epM = new RegExp(`(?:Epi|Episode|Part)[\\s._-]*0*${episode}\\b`, 'i').exec(targetHtml);
      if (epM) {
        const start = epM.index;
        const nextM = new RegExp(`(?:Epi|Episode|Part)[\\s._-]*0*${episode + 1}\\b`, 'i').exec(targetHtml.slice(start + 10));
        targetHtml = targetHtml.slice(start, nextM ? start + 10 + nextM.index : start + 2600);
      }
    }

    for (const pm of targetHtml.matchAll(/pixeldrain\.com\/u\/([a-zA-Z0-9]+)/g)) {
      const url = `https://pixeldrain.com/api/file/${pm[1]}`;
      out.push({
        serverName: `Fojik [PDR] ${row.quality}`,
        quality: row.quality || '1080P',
        url,
        directUrl: url,
        isEmbed: false,
        isDirectFile: true,
        isHls: false,
        headers: { 'User-Agent': DEFAULT_UA },
        notes: `Fojik / MLWBD • ${row.language || 'Dual Audio'} • Ultra Fast`,
      });
    }

    const go2Links = [...targetHtml.matchAll(/href=['"]([^'"]*go2\.php[^'"]*)['"]/g)].map((m) => unescapeHtml(m[1])).slice(0, 3);
    const go2Resolved = await Promise.all(go2Links.map(async (goUrl) => {
      const g1 = await fetchWithTimeout(goUrl, { timeoutMs: 6500, headers: { Referer: 'https://technews24.site/' } });
      const ga1 = /<form[^>]*action=['"]([^'"]+)['"]/.exec(g1.text || '')?.[1];
      const fu5m = /name=['"]FU5['"][^>]*value=['"]([^'"]+)['"]|value=['"]([^'"]+)['"][^>]*name=['"]FU5['"]/.exec(g1.text || '');
      const fu5 = fu5m?.[1] || fu5m?.[2];
      if (!ga1 || !fu5) return null;
      const g2 = await postForm(ga1, { FU5: fu5 }, goUrl, {}, 6500);
      const ga2 = /<form[^>]*action=['"]([^'"]+)['"]/.exec(g2.text || '')?.[1];
      const fu7m = /name=['"]FU7['"][^>]*value=['"]([^'"]+)['"]|value=['"]([^'"]+)['"][^>]*name=['"]FU7['"]/.exec(g2.text || '');
      const fu7 = fu7m?.[1] || fu7m?.[2];
      if (!ga2 || !fu7) return null;
      const g3 = await postForm(ga2, { FU7: fu7 }, ga1, {}, 6500);
      const gs = /var\s+sss\s*=\s*['"]([^'"]+)['"]/.exec(g3.text || '')?.[1];
      const gv = /v\s*:\s*['"]([^'"]+)['"]/.exec(g3.text || '')?.[1] || /['"]([a-f0-9]{12,16})['"]/.exec(g3.text || '')?.[1];
      if (!gs || !gv) return null;
      const gHost = originOf(ga2, 'https://sharelink-3.shop/').replace(/\/$/, '');
      const gApi = await postForm(`${gHost}/l/api/m`, { s: gs, v: gv }, ga2, { 'X-Requested-With': 'XMLHttpRequest' }, 6500);
      const cdn = String(gApi.text || '').trim();
      if (!cdn.startsWith('http') || /boabd\.com|mega\.nz\/folder|sharepoint\.com\/:f:|drive\.google\.com\/drive\/folders/i.test(cdn)) return null;
      return cdn.includes('photo=') ? cdn.replace('/url?', '/embed?') : cdn;
    }));

    for (const cdnUrl of go2Resolved) {
      if (!cdnUrl) continue;
      out.push({
        serverName: `Fojik [Google CDN] ${row.quality}`,
        quality: row.quality || '1080P',
        url: cdnUrl,
        directUrl: cdnUrl,
        isEmbed: false,
        isDirectFile: true,
        isHls: /\.m3u8/i.test(cdnUrl),
        headers: { 'User-Agent': DEFAULT_UA },
        notes: 'Fojik / MLWBD • Google High Speed Server',
      });
    }
    if (out.length && !isSeries) break;
  }
  return out;
}

/* ============================================================================
 * 4. HDHUB4U EXTRACTOR
 * ========================================================================== */
function rot13(str) {
  return str.replace(/[a-zA-Z]/g, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function decodeGreenMotors(oVal) {
  try {
    const s1 = Buffer.from(oVal, 'base64').toString('utf8');
    const s2 = Buffer.from(s1, 'base64').toString('utf8');
    const s4 = Buffer.from(rot13(s2), 'base64').toString('utf8');
    const enc = JSON.parse(s4).o;
    return enc ? Buffer.from(enc, 'base64').toString('utf8').trim() : null;
  } catch { return null; }
}

async function resolveHubcdn(hubUrl, quality) {
  const r = await fetchWithTimeout(hubUrl, { timeoutMs: 5500 });
  if (!r.ok || !r.text) return null;
  const b64r = /reurl\s*=\s*"[^"]*[?&]r=([A-Za-z0-9+/=]+)/.exec(r.text)?.[1]
    || /[?&]r=([A-Za-z0-9+/=]+)/.exec(r.text)?.[1];
  if (!b64r) return null;
  const dec = Buffer.from(b64r, 'base64').toString('utf8');
  const finalUrl = (dec.includes('link=') ? dec.split('link=').slice(1).join('link=') : dec).trim();
  if (!finalUrl.startsWith('http')) return null;
  return {
    serverName: 'HDHub4u Cloud',
    quality,
    url: finalUrl,
    directUrl: finalUrl,
    isEmbed: false,
    isDirectFile: true,
    isHls: /\.m3u8/i.test(finalUrl),
    headers: { 'User-Agent': DEFAULT_UA },
    notes: `HDHub4u ${quality} • High-Speed Cloud Direct`,
  };
}

async function extractHdhub4u({ title, isSeries, season, episode }) {
  const query = cleanSearchTitle(title);
  if (!query) return [];
  let host = 'https://new15.hdhub4u.cl';
  for (const resUrl of ['https://h4.suncdn.org/host/', 'https://ml.theapii.org/host/', 'https://points.topapii.com/host/']) {
    const hr = await fetchWithTimeout(resUrl, { timeoutMs: 2500 });
    if (hr.json?.c) {
      const dec = Buffer.from(hr.json.c, 'base64').toString('utf8').split('?')[0].trim().replace(/\/+$/, '');
      if (dec.startsWith('http')) { host = dec; break; }
    }
  }

  const pRes = await fetchWithTimeout(
    `https://search.pingora.fyi/collections/post/documents/search?q=${encodeURIComponent(query)}&query_by=post_title,category,stars,director,imdb_id&limit=15`,
    { timeoutMs: 5500, headers: { Referer: `${host}/`, Origin: host } }
  );
  const hits = (pRes.json?.hits || []).map((h) => h.document).filter((d) => d?.post_title && d?.permalink);
  const matching = hits.filter((d) => titleMatchConfidence(d.post_title, title));
  if (!matching.length) return [];

  const target = isSeries
    ? matching.find((d) => new RegExp(`(?:season|s)\\s*0*${season}\\b`, 'i').test(`${d.post_title} ${d.permalink}`)) || matching[0]
    : matching[0];
  let pathPart = target.permalink;
  try { pathPart = new URL(target.permalink).pathname; } catch { /* Ignore */ }
  const postRes = await fetchWithTimeout(pathPart.startsWith('http') ? pathPart : `${host}${pathPart}`, {
    timeoutMs: 6000,
    headers: { Referer: `${host}/` },
  });
  const html = postRes.text || '';
  if (!html) return [];

  let chunk = html;
  if (isSeries) {
    const epM = new RegExp(`(?:EPiSODE|Episode|Part|EP)\\s*0*${episode}\\b`, 'i').exec(html);
    if (!epM) return [];
    const nextM = new RegExp(`(?:EPiSODE|Episode|Part|EP)\\s*0*${episode + 1}\\b`, 'i').exec(html.slice(epM.index + 8));
    chunk = html.slice(epM.index, nextM ? epM.index + 8 + nextM.index : epM.index + 3500);
  }

  const out = [];
  const links = [...chunk.matchAll(/<a[^>]+href="(https?:\/\/[^"]*(?:hubcdn|greenmotors)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)].slice(0, 4);
  await Promise.all(links.map(async (m) => {
    const href = m[1];
    const lbl = m[2].toLowerCase();
    const qual = lbl.includes('4k') || lbl.includes('2160') ? '4K' : lbl.includes('1080') ? '1080P' : lbl.includes('720') ? '720P' : 'HD';
    if (href.includes('hubcdn')) {
      const s = await resolveHubcdn(href, qual);
      if (s) out.push(s);
    } else {
      const gr = await fetchWithTimeout(href, { timeoutMs: 5000 });
      const oVal = /s\('o','([A-Za-z0-9+/=]+)'/.exec(gr.text || '')?.[1];
      const by = oVal ? decodeGreenMotors(oVal) : null;
      if (by?.includes('hubcdn')) {
        const s = await resolveHubcdn(by, qual);
        if (s) out.push(s);
      } else if (by?.includes('hblinks')) {
        const hb = await fetchWithTimeout(by, { timeoutMs: 5000 });
        const hc = /href="(https?:\/\/[^"]*hubcdn[^"]*)"/.exec(hb.text || '')?.[1];
        if (hc) {
          const s = await resolveHubcdn(hc, qual);
          if (s) out.push(s);
        }
      }
    }
  }));
  return out;
}

/* ============================================================================
 * 5. BOLLYFLIX, HOTMAZA, VIDBOLT, ONETOUCHTV, HDGHARTV, DAHMERMOVIES
 * ========================================================================== */
async function extractBollyflix({ title, isSeries, season, episode }) {
  const BASE = 'https://new1.bollyflix.tours';
  const q = cleanSearchTitle(title);
  if (!q) return [];
  const sRes = await fetchWithTimeout(`${BASE}/search/${encodeURIComponent(q)}/page/1/`, { timeoutMs: 5500 });
  const arts = [...(sRes.text || '').matchAll(/<article[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*title="([^"]+)"/g)];
  if (!arts.length) return [];
  const target = isSeries
    ? (arts.find((a) => new RegExp(`(?:season|s0?)${season}`, 'i').test(a[2]))?.[1] || arts[0][1])
    : arts[0][1];
  const pRes = await fetchWithTimeout(target, { timeoutMs: 5500 });
  const btns = [...(pRes.text || '').matchAll(/<a[^>]*class="[^"]*(?:maxbutton|dl|btnn)[^"]*"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  let epListUrl = null;
  for (const href of btns) {
    if (href.includes('?id=')) {
      const sid = href.split('id=').pop();
      const sb = await fetchWithTimeout(`https://web.sidexfee.com/?id=${sid}`, { timeoutMs: 5000 });
      const lm = /"link":"([^"]+)"/.exec(sb.text || '');
      if (lm) {
        epListUrl = Buffer.from(lm[1].replace(/\\\//g, '/'), 'base64').toString('utf8').trim();
        break;
      }
    } else if (href.includes('fxlinks') || href.includes('fastdlserver')) {
      epListUrl = href;
      break;
    }
  }
  if (!epListUrl) return [];
  const epRes = await fetchWithTimeout(epListUrl, { timeoutMs: 5500 });
  const epHtml = epRes.text || '';
  const epRe = new RegExp(`<a[^>]*href="([^"]+)"[^>]*>[^<]*?(?:Episode\\s*0?${episode}\\b|Part\\s*0?${episode}\\b)[^<]*?<\\/a>`, 'i');
  const fastdl = epRe.exec(epHtml)?.[1] || /<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]*fastdlserver[^"]*)"/.exec(epHtml)?.[1];
  if (!fastdl) return [];

  const fRes = await fetchWithTimeout(fastdl, { timeoutMs: 5500 });
  let gdUrl = fRes.finalUrl || fastdl;
  if (gdUrl.includes('gdflix')) {
    const fileId = gdUrl.split('/file/').pop().split('?')[0].split('/')[0];
    gdUrl = `https://new10.gdflix.io/file/${fileId}`;
  }
  const gdRes = await fetchWithTimeout(gdUrl, { timeoutMs: 5500 });
  const rawStream = /href="(https:\/\/[^"]+instadl[^"]+)"/.exec(gdRes.text || '')?.[1]
    || /<a[^>]+href="(https:\/\/[^"]+)"[^>]*class="btn btn-danger"/.exec(gdRes.text || '')?.[1];
  if (!rawStream) return [];
  return [{
    serverName: 'BollyFlix Direct',
    quality: '1080P',
    url: rawStream,
    directUrl: rawStream,
    isEmbed: false,
    isDirectFile: true,
    isHls: false,
    headers: { 'User-Agent': DEFAULT_UA },
    notes: 'Google CDN Direct Video',
  }];
}

async function extractHotmaza({ title, isSeries, season, episode }) {
  const BASE = 'https://hotmaza.net';
  const q = cleanSearchTitle(title);
  if (!q) return [];
  const wp = await fetchWithTimeout(`${BASE}/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=10`, {
    timeoutMs: 5000, headers: { Referer: `${BASE}/` },
  });
  let posts = Array.isArray(wp.json) ? wp.json.map((p) => ({ title: unescapeHtml(p.title?.rendered || ''), url: p.link })) : [];
  posts = posts.filter((p) => p.url && titleMatchConfidence(p.title, q));
  if (!posts.length) return [];

  const target = isSeries
    ? (posts.find((p) => new RegExp(`(?:episode|ep|e|part)[\\s._-]*0*${episode}\\b`, 'i').test(`${p.title} ${p.url}`)) || posts[0])
    : posts[0];
  const pRes = await fetchWithTimeout(target.url, { timeoutMs: 5500, headers: { Referer: `${BASE}/` } });
  const html = pRes.text || '';
  if (!html) return [];

  const found = new Set();
  for (const m of html.matchAll(/<(?:source|video)\s+[^>]*src=["']([^"']+)["']/gi)) found.add(m[1]);
  for (const m of html.matchAll(/<iframe\s+[^>]*src=["']([^"']+)["']/gi)) {
    if (m[1].startsWith('http') && !m[1].includes('youtube') && !m[1].includes('facebook')) found.add(m[1]);
  }
  for (const m of html.matchAll(/(https?:\/\/[^\s"'<>]+\.(?:mp4|mkv|m3u8)(?:\?[^\s"'<>]*)?)/gi)) found.add(m[1]);

  const out = [];
  const embeds = [];
  for (const raw of found) {
    const u = cleanMediaUrl(raw);
    if (!u.startsWith('http') || /trailer|sample/i.test(u)) continue;
    const isHls = /\.m3u8/i.test(u);
    const emb = isEmbedUrl(u) || (!isHls && !/\.(mp4|mkv)/i.test(u));
    const obj = {
      serverName: 'HotMaza Direct',
      quality: '1080P',
      url: u,
      directUrl: u,
      isEmbed: emb,
      isDirectFile: !isHls && !emb,
      isHls,
      headers: { Referer: `${BASE}/`, 'User-Agent': DEFAULT_UA },
      notes: 'HotMaza Cloud Stream',
    };
    if (emb) embeds.push(obj);
    else {
      const hdrs = await verifyOrHealHeaders(u, obj.headers);
      if (hdrs) out.push({ ...obj, headers: hdrs });
    }
  }
  if (embeds.length) {
    const resolved = await resolveAllEmbedsConcurrently(embeds, { allowSniffer: false });
    out.push(...resolved);
  }
  return out;
}

async function extractVidbolt({ tmdbId, isSeries, season, episode }) {
  if (!tmdbId || tmdbId <= 0 || tmdbId > 7_000_000_000) return [];
  const url = isSeries
    ? `https://vidbolt.xyz/api/resolve?type=tv&id=${tmdbId}&season=${season}&episode=${episode}`
    : `https://vidbolt.xyz/api/resolve?type=movie&id=${tmdbId}`;
  const r = await fetchWithTimeout(url, { timeoutMs: 6000, headers: { Referer: 'https://vidbolt.xyz/' } });
  const streamObj = r.json?.stream;
  if (!streamObj?.sources?.length) return [];
  const server = String(streamObj.server || 'cloud').toLowerCase();
  const displayName = server.includes('vega') ? 'VegaMovies HD' : server.includes('callisto') ? 'Callisto Direct' : `VidBolt ${server}`;
  return streamObj.sources
    .filter((s) => s?.url)
    .map((s) => {
      const rawUrl = String(s.url).trim();
      const isHls = s.kind === 'hls' || rawUrl.includes('.m3u8');
      return {
        serverName: displayName,
        quality: String(s.quality || 'HD').toUpperCase(),
        url: rawUrl,
        directUrl: rawUrl,
        isEmbed: false,
        isDirectFile: !isHls,
        isHls,
        headers: { 'User-Agent': DEFAULT_UA, ...(rawUrl.includes('vidbolt.xyz') ? { Referer: 'https://vidbolt.xyz/' } : {}) },
        notes: `${displayName} • ${s.language || 'Hindi'}`,
      };
    });
}

async function extractOnetouchtv({ title, isSeries, episode }) {
  const KEY = Buffer.from('im72charPasswordofdInitVectorStm', 'utf8');
  const IV = Buffer.from('im72charPassword', 'utf8');
  const decryptPayload = (enc) => {
    try {
      let s = String(enc || '').replace(/[-_.]/g, '/').replace(/@/g, '+').replace(/\s+/g, '');
      if (s.length % 4 !== 0) s += '='.repeat(4 - (s.length % 4));
      const dec = crypto.createDecipheriv('aes-256-cbc', KEY, IV);
      const out = Buffer.concat([dec.update(Buffer.from(s, 'base64')), dec.final()]).toString('utf8');
      return JSON.parse(out).result;
    } catch { return null; }
  };
  const fetchEnc = async (path) => {
    const r = await fetchWithTimeout(`https://api3.devcorp.me${path}`, {
      timeoutMs: 6000,
      headers: { Referer: 'https://onetouchtv.xyz/' },
    });
    return r.ok && r.text ? decryptPayload(r.text.trim()) : null;
  };
  const q = cleanSearchTitle(title);
  if (!q) return [];
  const search = await fetchEnc(`/vod/search?keyword=${encodeURIComponent(q)}`);
  if (!Array.isArray(search) || !search.length) return [];
  const match = search.find((it) => (isSeries ? it.type !== 'movie' : it.type === 'movie') && titleMatchConfidence(it.title || '', q)) || search[0];
  if (!match?.id) return [];
  const detail = await fetchEnc(`/vod/${match.id}/detail`);
  const eps = detail?.episodes || [];
  if (!eps.length) return [];
  const epObj = isSeries ? (eps.find((e, idx) => String(e.episode) === String(episode) || idx + 1 === episode) || eps[0]) : eps[0];
  if (!epObj?.playId) return [];
  const st = await fetchEnc(`/vod/${match.id}/episode/${epObj.playId}`);
  return (st?.sources || []).filter((s) => s?.url).map((s) => ({
    serverName: 'OneTouchTV (LokLok)',
    quality: String(s.quality || '1080P').toUpperCase(),
    url: String(s.url).trim(),
    directUrl: String(s.url).trim(),
    isEmbed: false,
    isHls: true,
    isDirectFile: false,
    headers: { 'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 16; SM-S985B Build/UP843)' },
    notes: 'Fresh Direct Akamai HLS Stream',
  }));
}

async function extractHdghartv({ tmdbId, title, isSeries, season, episode }) {
  const BASE = 'https://urdubox.pk/api';
  const q = cleanSearchTitle(title);
  if (!q) return [];
  const s = await fetchWithTimeout(`${BASE}/search?q=${encodeURIComponent(q)}`, {
    timeoutMs: 6000, headers: { Referer: 'https://urdubox.pk/' },
  });
  const arr = (isSeries ? s.json?.series : s.json?.movies) || [];
  const target = arr.find((x) => Number(x.tmdbId) === Number(tmdbId) || titleMatchConfidence(x.title || '', q)) || arr[0];
  if (!target?._id) return [];
  const d = await fetchWithTimeout(`${BASE}/${isSeries ? 'series' : 'movies'}/public/${target._id}`, {
    timeoutMs: 6000, headers: { Referer: 'https://urdubox.pk/' },
  });
  let links = [];
  if (!isSeries) links = d.json?.streamingLinks || [];
  else {
    const sea = (d.json?.seasons || []).find((x) => Number(x.seasonNumber) === Number(season));
    const ep = (sea?.episodes || []).find((x) => Number(x.episodeNumber) === Number(episode));
    links = ep?.streamingLinks || [];
  }
  return links.filter((l) => l?.isActive !== false && l?.url).map((l) => ({
    serverName: 'HDGharTV (Dual Audio)',
    quality: String(l.quality || '1080P').toUpperCase(),
    url: String(l.url).trim(),
    directUrl: String(l.url).trim(),
    isEmbed: false,
    isHls: true,
    isDirectFile: false,
    headers: { Referer: 'https://urdubox.pk/', 'User-Agent': DEFAULT_UA },
    notes: 'HD HLS Master • Multi-Audio (Hindi + English)',
  }));
}

async function extractDahmermovies({ tmdbId, isSeries, season, episode }) {
  if (!tmdbId || tmdbId <= 0 || tmdbId > 2_000_000_000) return [];
  const tm = await fetchWithTimeout(
    `https://moviesbuzz.top/user_api/api/tmdb/${isSeries ? 'tv' : 'movie'}/${tmdbId}?append_to_response=external_ids`,
    { timeoutMs: 5000 }
  );
  const imdbId = tm.json?.external_ids?.imdb_id || tm.json?.imdb_id || '';
  if (!imdbId.startsWith('tt')) return [];
  const keys = ['8265bd1679663a7ea12ac168da84d2e8', '1865f43a0549ca50d341dd9ab8b29f49'];
  const path = isSeries ? `series/${imdbId}:${season}:${episode}.json` : `movie/${imdbId}.json`;
  for (const key of keys) {
    const cfg = Buffer.from(`https://a.111477.xyz/:A11::tmdb=${key}::limit=3`).toString('base64url');
    const r = await fetchWithTimeout(`https://st.111477.xyz/config/${cfg}/stream/${path}`, { timeoutMs: 6000 });
    const list = r.json?.streams || [];
    if (list.length) {
      return list.filter((s) => s?.url).map((s) => {
        const t = String(s.title || '').toLowerCase();
        const q = (t.includes('2160p') || t.includes('4k')) ? '4K' : t.includes('1080p') ? '1080P' : t.includes('720p') ? '720P' : '1080P';
        return {
          serverName: 'DahmerMovies',
          quality: q,
          url: String(s.url).trim(),
          directUrl: String(s.url).trim(),
          isEmbed: false,
          isDirectFile: true,
          isHls: false,
          headers: { 'User-Agent': DEFAULT_UA },
          notes: `DahmerMovies • ${q} Direct`,
        };
      });
    }
  }
  return [];
}

/* ============================================================================
 * 6. CAT3MOVIE & FLIXSIX QUICK IN-APP EXTRACTORS
 * ========================================================================== */
async function extractCat3AndFlixsix({ title, isSeries, season, episode }) {
  const cleanTitle = cleanSearchTitle(title);
  if (!cleanTitle) return [];
  const out = [];
  const embeds = [];

  await Promise.all([
    // Cat3 SPA API partner check (vivamax.cam)
    (async () => {
      const r = await fetchWithTimeout(`https://vivamax.cam/api/movies.php?search=${encodeURIComponent(cleanTitle)}&paginated=1`, {
        timeoutMs: 6000, headers: { Referer: 'https://vivamax.cam/' },
      });
      const item = (r.json?.data || []).find((x) => titleMatchConfidence(x.title || '', cleanTitle));
      if (!item?.servers) return;
      try {
        const srvs = JSON.parse(item.servers);
        for (const srv of srvs) {
          for (const ep of (srv.episodes || [])) {
            const u = cleanMediaUrl(ep.url || '');
            if (!u.startsWith('http')) continue;
            if (isDirectVideoUrl(u)) {
              out.push({
                serverName: `Asian Hot (${srv.name || 'Mirror'})`,
                quality: 'HD',
                url: u,
                directUrl: u,
                isEmbed: false,
                isDirectFile: !/\.m3u8/i.test(u),
                isHls: /\.m3u8/i.test(u),
                headers: { Referer: 'https://vivamax.cam/', 'User-Agent': DEFAULT_UA },
                notes: 'Asian Hot Direct CDN',
              });
            } else if (isEmbedUrl(u)) {
              embeds.push({ serverName: srv.name || 'Asian Mirror', quality: 'HD', url: u, isEmbed: true, headers: { Referer: 'https://vivamax.cam/' } });
            }
          }
        }
      } catch { /* Ignore */ }
    })(),
    // Flixsix fast slug AJAX probe
    (async () => {
      const slug = cleanTitle.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-');
      if (!slug) return;
      const targetUrl = isSeries ? `https://flixsix.com/episodes/${slug}-${season}x${episode}/` : `https://flixsix.com/movies/${slug}/`;
      const page = await fetchWithTimeout(targetUrl, { timeoutMs: 6000, headers: { Referer: 'https://flixsix.com/' } });
      if (!page.ok || !page.text) return;
      const opts = [...page.text.matchAll(/data-type=['"]([^'"]+)['"][^>]*data-post=['"](\d+)['"][^>]*data-nume=['"]([^'"]+)['"]/g)].slice(0, 4);
      for (const m of opts) {
        const aj = await postForm('https://flixsix.com/wp-admin/admin-ajax.php', {
          action: 'doo_player_ajax', post: m[2], nume: m[3], type: m[1],
        }, targetUrl, { 'X-Requested-With': 'XMLHttpRequest' }, 5000);
        const emb = cleanMediaUrl(aj.json?.embed_url || /src=["']([^"']+)["']/i.exec(aj.text || '')?.[1] || '');
        if (!emb.startsWith('http')) continue;
        if (isDirectVideoUrl(emb)) {
          out.push({
            serverName: 'Flixsix Fast CDN',
            quality: '1080P',
            url: emb,
            directUrl: emb,
            isEmbed: false,
            isDirectFile: !/\.m3u8/i.test(emb),
            isHls: /\.m3u8/i.test(emb),
            headers: resolveHeadersForUrl(emb, {}, targetUrl),
            notes: 'Flixsix Direct CDN',
          });
        } else {
          embeds.push({ serverName: 'Flixsix', quality: 'HD', url: emb, isEmbed: true, headers: { Referer: targetUrl } });
        }
      }
    })(),
  ]);

  if (embeds.length) {
    const resolved = await resolveAllEmbedsConcurrently(embeds, { allowSniffer: false });
    out.push(...resolved);
  }
  return out;
}

/* ============================================================================
 * MASTER PARALLEL EXTRACTION ORCHESTRATOR
 * ========================================================================== */
async function extractAllStreams(params, onProgress = null, snifferFn = null) {
  const { tmdbId = 0, isSeries = false, season = 1, episode = 1, mediaTitle = '', hotMediaId = null, forceSniff = false } = params || {};
  const directPool = [];
  const embedPool = [];

  const emitProgress = (done = false, stageLabel = '') => {
    if (typeof onProgress === 'function') {
      onProgress({
        directStreams: sortAndDeduplicate(directPool),
        embedServers: embedPool.slice(),
        stageLabel,
        done,
      });
    }
  };

  if (hotMediaId) {
    const hot = await withTimeout(extractBackendFast({ tmdbId, isSeries, season, episode, hotMediaId }), 9000, { direct: [], embeds: [] });
    directPool.push(...hot.direct);
    embedPool.push(...hot.embeds);
    if (embedPool.length) {
      const resolved = await resolveAllEmbedsConcurrently(embedPool, { allowSniffer: directPool.length === 0, snifferFn });
      directPool.push(...resolved);
    }
    emitProgress(true, 'Hot Series ready');
    return { directStreams: sortAndDeduplicate(directPool), embedServers: embedPool };
  }

  const jobs = [
    { name: 'Backend API', p: withTimeout(extractBackendFast({ tmdbId, isSeries, season, episode }), 8000, { direct: [], embeds: [] }), isBackend: true },
    { name: 'BDIX', p: withTimeout(extractBdix({ tmdbId, title: mediaTitle, isSeries, season, episode }), 7000, []) },
    { name: 'Fojik', p: withTimeout(extractFojik({ title: mediaTitle, isSeries, season, episode }), 15000, []) },
    { name: 'HDHub4u', p: withTimeout(extractHdhub4u({ title: mediaTitle, isSeries, season, episode }), 8000, []) },
    { name: 'BollyFlix', p: withTimeout(extractBollyflix({ title: mediaTitle, isSeries, season, episode }), 8000, []) },
    { name: 'HotMaza', p: withTimeout(extractHotmaza({ title: mediaTitle, isSeries, season, episode }), 8000, []) },
    { name: 'VidBolt', p: withTimeout(extractVidbolt({ tmdbId, isSeries, season, episode }), 7000, []) },
    { name: 'OneTouchTV', p: withTimeout(extractOnetouchtv({ title: mediaTitle, isSeries, episode }), 8000, []) },
    { name: 'HDGharTV', p: withTimeout(extractHdghartv({ tmdbId, title: mediaTitle, isSeries, season, episode }), 8000, []) },
    { name: 'DahmerMovies', p: withTimeout(extractDahmermovies({ tmdbId, isSeries, season, episode }), 8000, []) },
    { name: 'Asian/Flixsix', p: withTimeout(extractCat3AndFlixsix({ title: mediaTitle, isSeries, season, episode }), 9000, []) },
  ];

  await Promise.all(jobs.map(async (j) => {
    const res = await j.p;
    if (j.isBackend) {
      if (res.direct?.length) directPool.push(...res.direct);
      if (res.embeds?.length) embedPool.push(...res.embeds);
      if (res.direct?.length) emitProgress(false, 'MoviesBuzz Direct');
      return;
    }
    const list = Array.isArray(res) ? res : [];
    const dirs = list.filter((s) => !s.isEmbed && !isEmbedUrl(s.url));
    const embs = list.filter((s) => s.isEmbed || isEmbedUrl(s.url));
    if (embs.length) embedPool.push(...embs);
    if (dirs.length) {
      directPool.push(...dirs);
      emitProgress(false, j.name);
    }
  }));

  // Resolve embeds using HTTP/JS unpackers, plus headless Chromium StreamSniffer if no direct streams yet!
  if (embedPool.length) {
    const uniqueEmbeds = [];
    const seenEmb = new Set();
    for (const e of embedPool) {
      if (e.url && !seenEmb.has(e.url)) {
        seenEmb.add(e.url);
        uniqueEmbeds.push(e);
      }
    }
    const shouldSniff = forceSniff || directPool.length === 0;
    const fromEmbeds = await withTimeout(
      resolveAllEmbedsConcurrently(uniqueEmbeds, { allowSniffer: shouldSniff, snifferFn, maxSniffCount: 3 }),
      shouldSniff ? 20000 : 8000,
      []
    );
    if (fromEmbeds.length) {
      directPool.push(...fromEmbeds.filter((x) => !x.isEmbed));
    }
  }

  const finalDirect = sortAndDeduplicate(directPool);
  emitProgress(true, finalDirect.length ? `${finalDirect.length} direct streams ready` : 'Fallback embeds ready');
  return { directStreams: finalDirect, embedServers: embedPool };
}

module.exports = { extractAllStreams, extractUrl };
