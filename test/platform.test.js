'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const platform = require('../src/lib/platform');

test('platform detection maps OS names', () => {
  assert.equal(platform.currentPlatform('linux', 'x64').os, 'linux');
  assert.equal(platform.currentPlatform('win32', 'arm64').os, 'windows');
  assert.equal(platform.currentPlatform('darwin', 'arm64').isMac, true);
});

test('shell: bash on unix, PowerShell on Windows', () => {
  assert.equal(platform.shellCommand('ls', 'linux').bin, '/bin/bash');
  assert.equal(platform.shellCommand('ls', 'darwin').bin, '/bin/bash');
  const win = platform.shellCommand('Get-ChildItem', 'win32');
  assert.equal(win.bin, 'powershell.exe');
  assert.ok(win.args.includes('Get-ChildItem'));
});

test('install managers per OS, unavailable managers rejected', () => {
  assert.equal(platform.installCommand('apt', ['git'], { platform: 'linux' }).bin, 'pkexec');
  assert.equal(platform.installCommand('apt', ['git'], { platform: 'win32' }), null);
  assert.equal(platform.installCommand('winget', ['Git.Git'], { platform: 'win32' }).bin, 'winget');
  assert.equal(platform.installCommand('brew', ['git'], { platform: 'darwin' }).bin, 'brew');
  assert.match(platform.installCommand('pip', ['x'], { platform: 'win32', tools: 'C:\\Users\\t\\muse-tools' }).bin, /pip\.exe$/);
  assert.deepEqual(platform.managersFor('win32'), ['winget', 'pip', 'npm']);
  assert.deepEqual(platform.managersFor('darwin'), ['brew', 'pip', 'npm']);
  assert.deepEqual(platform.managersFor('linux'), ['apt', 'pip', 'npm']);
});

test('screenshot candidates per OS', () => {
  assert.equal(platform.screenshotCandidates('/tmp/a.png', 'darwin')[0][0], 'screencapture');
  assert.equal(platform.screenshotCandidates('C:\\a.png', 'win32')[0][0], 'powershell.exe');
  assert.ok(platform.screenshotCandidates('/tmp/a.png', 'linux').length >= 3);
});

test('GPU note for Apple Silicon', () => {
  assert.match(platform.gpuNote('darwin', 'arm64'), /unified memory/);
  assert.match(platform.gpuNote('linux', 'x64'), /nvidia-smi/);
});
