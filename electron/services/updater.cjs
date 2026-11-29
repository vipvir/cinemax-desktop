'use strict';

const fs = require('fs');
const path = require('path');
const { DEFAULT_UA } = require('../extractors/common.cjs');

const REPO_SLUG = 'vipvir/cinemax-desktop';

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

async function checkForUpdate(currentVersion) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(`https://github.com/${REPO_SLUG}/releases.atom`, {
      headers: { 'User-Agent': DEFAULT_UA },
      signal: ctrl.signal,
    });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    const xml = await r.text();
    const tagMatch = /releases\/tag\/(v?\d+\.\d+\.\d+)/i.exec(xml) || /<title>(v?\d+\.\d+\.\d+)<\/title>/i.exec(xml);
    const latestTag = tagMatch?.[1] || '';
    const latestVer = latestTag.replace(/^v/i, '');
    if (!latestVer) return { ok: true, hasUpdate: false, currentVersion };

    const isPortable = !!process.env.PORTABLE_EXECUTABLE_FILE;
    const tagWithV = latestTag.startsWith('v') ? latestTag : `v${latestVer}`;
    const assetName = isPortable ? `CinemaX-Portable-${latestVer}.exe` : `CinemaX-Setup-${latestVer}.exe`;
    const downloadUrl = `https://github.com/${REPO_SLUG}/releases/download/${tagWithV}/${assetName}`;
    const releaseUrl = `https://github.com/${REPO_SLUG}/releases/tag/${tagWithV}`;

    return {
      ok: true,
      hasUpdate: compareSemver(latestVer, currentVersion) > 0,
      currentVersion,
      latestVersion: latestVer,
      tag: tagWithV,
      assetName,
      isPortable,
      downloadUrl,
      releaseUrl,
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    clearTimeout(t);
  }
}

async function downloadUpdateAsset({ downloadUrl, assetName, targetDir, onProgress }) {
  const outPath = path.join(targetDir, assetName || 'CinemaX-Update.exe');
  const r = await fetch(downloadUrl, { headers: { 'User-Agent': DEFAULT_UA }, redirect: 'follow' });
  if (!r.ok || !r.body) return { ok: false, error: `HTTP ${r.status}` };
  const total = Number(r.headers.get('content-length') || 0);
  const ws = fs.createWriteStream(outPath);
  const reader = r.body.getReader();
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      ws.write(Buffer.from(value));
      received += value.length;
      if (typeof onProgress === 'function' && total > 0) {
        onProgress({ received, total, pct: Math.round((received / total) * 100) });
      }
    }
    await new Promise((res) => ws.end(res));
    return { ok: true, filePath: outPath };
  } catch (err) {
    ws.close();
    return { ok: false, error: String(err?.message || err) };
  }
}

module.exports = { checkForUpdate, downloadUpdateAsset };
