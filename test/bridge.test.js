'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const policy = require('../src/lib/bridge-policy');
const { BridgeServer } = require('../src/bridge-server');

test('denylist blocks destructive commands, allows normal ones', () => {
  for (const cmd of [
    'rm -rf /', 'rm -fr ~', 'mkfs.ext4 /dev/sda1', 'dd if=x of=/dev/sda',
    'shutdown now', 'reboot', ':(){ :|:& };:', 'chmod -R 777 /',
  ]) {
    assert.equal(policy.checkCommand(cmd).allowed, false, cmd);
  }
  for (const cmd of ['ls -la', 'rm -rf ./build', 'ffmpeg -version', 'echo rebooting the project']) {
    // note: 'echo rebooting...' contains no bare reboot command word boundary issue:
    // \breboot\b does not match 'rebooting'
    assert.equal(policy.checkCommand(cmd).allowed, true, cmd);
  }
});

test('approved folders contain paths, traversal rejected', () => {
  const base = '/home/tanvir/muse-tools';
  assert.equal(policy.isPathApproved(`${base}/a.txt`, [base]), true);
  assert.equal(policy.isPathApproved(base, [base]), true);
  assert.equal(policy.isPathApproved('/home/tanvir/secret.txt', [base]), false);
  assert.equal(policy.isPathApproved(`${base}/../secret.txt`, [base]), false);
  assert.equal(policy.isPathApproved('/home/tanvir/muse-tools-evil/x', [base]), false);
});

test('package validation rejects shell injection', () => {
  assert.equal(policy.validatePackages(['ffmpeg', 'python3-pip']).ok, true);
  assert.equal(policy.validatePackages(['@scope/pkg', 'numpy>=1.26']).ok, true);
  assert.equal(policy.validatePackages(['ffmpeg; rm -rf /']).ok, false);
  assert.equal(policy.validatePackages(['$(evil)']).ok, false);
  assert.equal(policy.validatePackages([]).ok, false);
});

test('token hashing + timing-safe match', () => {
  const token = policy.generateToken();
  assert.equal(policy.tokenMatches(token, policy.hashToken(token)), true);
  assert.equal(policy.tokenMatches('wrong', policy.hashToken(token)), false);
  assert.equal(policy.tokenMatches(token, null), false);
  assert.match(policy.generatePairingCode(), /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
});

// ------------------------------------------------------------- integration

let bridge;
let base;
let token;
let auditLog;
let approvals;
let tmpDir;
let permissions;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewdesk-bridge-'));
  auditLog = [];
  approvals = [];
  permissions = {
    'bridge-system': 'allow',
    'bridge-commands': 'ask',
    'bridge-files': 'allow',
    'bridge-installs': 'deny',
    'bridge-screen': 'deny',
    'bridge-mic': 'deny',
    'bridge-input': 'deny',
  };
  let tokenHash = null;
  bridge = new BridgeServer({
    port: 18765,
    getPermissions: () => permissions,
    approve: async (category, tool, summary) => {
      approvals.push({ category, tool, summary });
      return !summary.includes('reject-me');
    },
    audit: (entry) => auditLog.push(entry),
    getApprovedFolders: () => [tmpDir],
    toolsDir: tmpDir,
    getTokenHash: () => tokenHash,
    setTokenHash: (hash) => { tokenHash = hash; },
    desktopTool: async () => { throw new Error('not implemented in test'); },
  });
  await bridge.start();
  base = 'http://127.0.0.1:18765';
});

after(async () => { await bridge.stop(); });

async function call(tool, args, tok = token) {
  const res = await fetch(`${base}/tools/${tool}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
    body: JSON.stringify(args),
  });
  return { status: res.status, text: await res.text() };
}

test('unauthenticated calls are rejected', async () => {
  const res = await call('system_info', {}, 'nope');
  assert.equal(res.status, 401);
});

test('pairing code exchanges once for a token', async () => {
  const { code } = bridge.createPairingCode();
  const res = await fetch(`${base}/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  assert.equal(res.status, 200);
  token = (await res.json()).token;
  assert.ok(token.length >= 32);
  const again = await fetch(`${base}/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  assert.equal(again.status, 401); // one-time use
});

test('system_info works with Allow category', async () => {
  const res = await call('system_info', {});
  assert.equal(res.status, 200);
  const body = JSON.parse(res.text);
  assert.equal(body.ok, true);
  assert.ok(body.result.cpu);
  assert.deepEqual(body.result.approvedFolders, [tmpDir]);
});

test('run_command streams output after approval, audit logged', async () => {
  const res = await call('run_command', { command: 'echo hello-bridge' });
  assert.equal(res.status, 200);
  assert.match(res.text, /hello-bridge/);
  assert.match(res.text, /"type":"exit","code":0/);
  assert.ok(approvals.some((a) => a.tool === 'run_command'));
  assert.ok(auditLog.some((a) => a.tool === 'run_command' && a.status === 'ok'));
});

test('rejected approval blocks the command', async () => {
  const res = await call('run_command', { command: 'echo reject-me' });
  assert.equal(res.status, 403);
  assert.ok(auditLog.some((a) => a.status === 'rejected'));
});

test('denylist blocks even before approval', async () => {
  const beforeCount = approvals.length;
  const res = await call('run_command', { command: 'rm -rf /' });
  assert.equal(res.status, 403);
  assert.match(res.text, /denylist/);
  assert.equal(approvals.length, beforeCount);
});

test('Block category and folder escape are refused', async () => {
  assert.equal((await call('install_tool', { manager: 'pip', packages: ['numpy'] })).status, 403);
  assert.equal((await call('file_read', { path: '/etc/passwd' })).status, 400);
  const write = await call('file_write', { path: path.join(tmpDir, 'note.txt'), content: 'hi' });
  assert.equal(write.status, 200);
  const read = await call('file_read', { path: path.join(tmpDir, 'note.txt') });
  assert.match(read.text, /hi/);
});

test('kill switch stops server and running commands', async () => {
  const longRun = call('run_command', { command: 'sleep 30', timeoutMs: 30000 })
    .catch(() => null);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(bridge.running.size, 1);
  await bridge.stop();
  assert.equal(bridge.running.size, 0);
  assert.equal(bridge.listening, false);
  await longRun;
  await assert.rejects(fetch(`${base}/health`));
});
