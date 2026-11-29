'use strict';

const fs = require('fs');
const path = require('path');
const { DEFAULT_UA } = require('../extractors/common.cjs');

const REPO_SLUG = 'vipvir/cinemax-desktop';

function compareSemver(a, b) {
  const parse = (v) => {
    const clean = String(v || '0.0.0').replace(/^v/i, '');
    const [core, pre] = clean.split('-', 2);
    const nums = core.split('.').map((n) => parseInt(n, 10) || 0);
    const preNum = pre ? (parseInt(pre.replace(/^\D+/, ''), 10) || 0) : Infinity;
    return [nums[0] || 0, nums[1] || 0, nums[2] || 0, pre ? 0 : 1, preNum];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < pa.length; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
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
    const isBetaBuild = /beta/i.test(String(currentVersion || ''));
    const allTags = [...xml.matchAll(/releases\/tag\/(v?\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)/gi)].map((m) => m[1]);
    const eligibleTags = isBetaBuild ? allTags : allTags.filter((t) => !/beta|alpha|rc/i.test(t));
    const latestTag = eligibleTags[0] || allTags[0] || '';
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
