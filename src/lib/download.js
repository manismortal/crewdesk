'use strict';

/** Resumable file download with progress + optional SHA-256 verify. */

const fs = require('node:fs');
const crypto = require('node:crypto');

async function downloadFile({ url, destPath, sha256 = null, onProgress = () => {}, fetchImpl = fetch }) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('only http/https downloads are allowed');
  }
  const partPath = `${destPath}.part`;
  let existing = 0;
  try { existing = fs.statSync(partPath).size; } catch { /* fresh */ }

  const headers = existing > 0 ? { Range: `bytes=${existing}-` } : {};
  const res = await fetchImpl(url, { headers, redirect: 'follow' });
  if (!res.ok && res.status !== 206) throw new Error(`download failed: HTTP ${res.status}`);

  const resumed = existing > 0 && res.status === 206;
  if (existing > 0 && !resumed) existing = 0; // server ignored Range: restart
  const total = Number(res.headers.get('content-length') || 0) + (resumed ? existing : 0);

  const out = fs.createWriteStream(partPath, { flags: resumed ? 'a' : 'w' });
  let received = resumed ? existing : 0;
  let lastReport = 0;
  for await (const chunk of res.body) {
    received += chunk.length;
    if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    const now = Date.now();
    if (now - lastReport > 500 || received === total) {
      lastReport = now;
      onProgress({ received, total: total || null, percent: total ? Math.round(received / total * 100) : null });
    }
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));

  let actualSha = null;
  if (sha256) {
    actualSha = crypto.createHash('sha256').update(fs.readFileSync(partPath)).digest('hex');
    if (actualSha.toLowerCase() !== String(sha256).toLowerCase()) {
      throw new Error(`checksum mismatch: expected ${sha256}, got ${actualSha} (.part kept for inspection)`);
    }
  }
  fs.renameSync(partPath, destPath);
  return { path: destPath, bytes: received, resumed, sha256: actualSha };
}

module.exports = { downloadFile };
