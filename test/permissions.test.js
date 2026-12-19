'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const perms = require('../src/lib/permissions');
const { JsonStore } = require('../src/lib/store');

test('only muse.ai https origins are trusted', () => {
  assert.equal(perms.isTrustedWebOrigin('https://muse.ai'), true);
  assert.equal(perms.isTrustedWebOrigin('https://app.muse.ai'), true);
  assert.equal(perms.isTrustedWebOrigin('https://evil-muse.ai'), false);
  assert.equal(perms.isTrustedWebOrigin('https://muse.ai.evil.com'), false);
  assert.equal(perms.isTrustedWebOrigin('http://muse.ai'), false);
  assert.equal(perms.isTrustedWebOrigin(''), false);
  assert.equal(perms.isTrustedWebOrigin(null), false);
});

test('defaults: mic asks, location denied, unknown denied', () => {
  const p = perms.defaultPermissions();
  const decide = (key, origin = 'https://muse.ai') =>
    perms.decide({ origin, key, permissions: p });
  assert.equal(decide('microphone'), 'ask');
  assert.equal(decide('camera'), 'ask');
  assert.equal(decide('geolocation'), 'deny');
  assert.equal(decide('usb'), 'deny');
  assert.equal(decide('some-future-permission'), 'deny');
  assert.equal(decide('microphone', 'https://example.com'), 'deny');
});

test('stored allow/deny are honoured; garbage falls back to defaults', () => {
  const p = perms.sanitizePermissions({ microphone: 'allow', camera: 'bogus', hacker: 'allow' });
  assert.equal(p.microphone, 'allow');
  assert.equal(p.camera, 'ask');
  assert.equal('hacker' in p, false);
  assert.equal(
    perms.decide({ origin: 'https://muse.ai', key: 'microphone', permissions: p }),
    'allow',
  );
});

test('camera+microphone combined request needs both', () => {
  const both = perms.sanitizePermissions({ camera: 'allow', microphone: 'allow' });
  const oneDenied = perms.sanitizePermissions({ camera: 'deny', microphone: 'allow' });
  const mixed = perms.sanitizePermissions({ camera: 'allow', microphone: 'ask' });
  const decide = (permissions) => perms.decide({
    origin: 'https://muse.ai', key: 'camera+microphone', permissions,
  });
  assert.equal(decide(both), 'allow');
  assert.equal(decide(oneDenied), 'deny');
  assert.equal(decide(mixed), 'ask');
});

test('local shell gets mic only, never other devices', () => {
  const p = perms.defaultPermissions();
  const decide = (key) => perms.decide({
    origin: 'file://', key, permissions: p, isLocalShell: true,
  });
  assert.equal(decide('microphone'), 'allow');
  assert.equal(decide('camera'), 'deny');
  assert.equal(decide('usb'), 'deny');
});

test('electron permission names map to our keys', () => {
  assert.equal(perms.permissionKey('media', { mediaTypes: ['audio'] }), 'microphone');
  assert.equal(perms.permissionKey('media', { mediaTypes: ['video'] }), 'camera');
  assert.equal(
    perms.permissionKey('media', { mediaTypes: ['audio', 'video'] }),
    'camera+microphone',
  );
  assert.equal(perms.permissionKey('notifications'), 'notifications');
});

test('JsonStore persists atomically and survives corruption', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-store-'));
  const file = path.join(dir, 'settings.json');
  const store = new JsonStore(file, { a: 1 });
  store.set('a', 2);
  assert.equal(new JsonStore(file, { a: 1 }).get('a'), 2);
  fs.writeFileSync(file, 'not json{');
  assert.equal(new JsonStore(file, { a: 1 }).get('a'), 1);
});
