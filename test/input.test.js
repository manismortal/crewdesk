'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const input = require('../src/lib/input-policy');

test('batch validation accepts good actions, rejects bad ones', () => {
  assert.equal(input.validateBatch([
    { type: 'click', x: 100, y: 200 },
    { type: 'type', text: 'hello' },
    { type: 'key', key: 'ctrl+s' },
    { type: 'scroll', dy: -3 },
    { type: 'wait', ms: 500 },
  ]), null);
  assert.match(input.validateBatch([]), /non-empty/);
  assert.match(input.validateBatch([{ type: 'click', x: 'a', y: 1 }]), /numeric/);
  assert.match(input.validateBatch([{ type: 'key', key: 'ctrl+;rm' }]), /invalid key/);
  assert.match(input.validateBatch([{ type: 'type', text: 'x'.repeat(5001) }]), /5000/);
  assert.match(
    input.validateBatch(Array.from({ length: 51 }, () => ({ type: 'wait', ms: 1 }))),
    /at most 50/,
  );
});

test('coordinate mapping handles scaling and monitor offset', () => {
  const display = { bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 2 };
  assert.deepEqual(input.screenshotToDesktop(200, 100, display), { x: 2020, y: 50 });
  const plain = { bounds: { x: 0, y: 0 }, scaleFactor: 1 };
  assert.deepEqual(input.screenshotToDesktop(300, 400, plain), { x: 300, y: 400 });
});

test('session caps duration, expires, scopes apps', () => {
  const session = new input.InputSession({ minutes: 999, allowedApps: ['ComfyUI', 'Firefox'] });
  assert.ok(session.expiresAt - session.startedAt <= 30 * 60_000);
  assert.equal(session.usable, true);
  assert.equal(session.appAllowed('ComfyUI - Google Chrome'), true);
  assert.equal(session.appAllowed('Banking - Firefox'), true);
  assert.equal(session.appAllowed('Files'), false);
  assert.equal(session.appAllowed(null), false); // unknown + allowlist = blocked
  session.stop();
  assert.equal(session.usable, false);

  const open = new input.InputSession({ minutes: 5 });
  assert.equal(open.appAllowed(null), true); // no allowlist
});

test('batch summary is audit-friendly and hides typed text', () => {
  const summary = input.summarizeBatch([
    { type: 'click', x: 10, y: 20 },
    { type: 'type', text: 'secret password here' },
    { type: 'key', key: 'Return' },
  ]);
  assert.match(summary, /click\(10,20\)/);
  assert.match(summary, /type\(20 chars\)/);
  assert.doesNotMatch(summary, /secret/);
});
