'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const { downloadFile } = require('../src/lib/download');

const CONTENT = Buffer.alloc(200_000, 'x');
let server;
let base;
let tmpDir;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-dl-'));
  server = http.createServer((req, res) => {
    const range = req.headers.range;
    if (range) {
      const start = Number(range.match(/bytes=(\d+)-/)[1]);
      res.writeHead(206, { 'Content-Length': CONTENT.length - start });
      res.end(CONTENT.subarray(start));
    } else {
      res.writeHead(200, { 'Content-Length': CONTENT.length });
      res.end(CONTENT);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('download with progress + checksum', async () => {
  const dest = path.join(tmpDir, 'file.bin');
  const sha = crypto.createHash('sha256').update(CONTENT).digest('hex');
  const progress = [];
  const result = await downloadFile({
    url: `${base}/file.bin`, destPath: dest, sha256: sha,
    onProgress: (p) => progress.push(p.percent),
  });
  assert.equal(result.bytes, CONTENT.length);
  assert.equal(result.sha256, sha);
  assert.ok(progress.includes(100));
  assert.equal(fs.statSync(dest).size, CONTENT.length);
});

test('resume from .part file', async () => {
  const dest = path.join(tmpDir, 'resume.bin');
  fs.writeFileSync(`${dest}.part`, CONTENT.subarray(0, 50_000));
  const result = await downloadFile({ url: `${base}/resume.bin`, destPath: dest });
  assert.equal(result.resumed, true);
  assert.equal(fs.statSync(dest).size, CONTENT.length);
});

test('checksum mismatch and bad protocol are rejected', async () => {
  await assert.rejects(
    downloadFile({ url: `${base}/x.bin`, destPath: path.join(tmpDir, 'bad.bin'), sha256: '0'.repeat(64) }),
    /checksum mismatch/,
  );
  await assert.rejects(
    downloadFile({ url: 'file:///etc/passwd', destPath: path.join(tmpDir, 'y.bin') }),
    /only http/,
  );
});
