'use strict';

/** Input-layer policy: action validation, sessions, coordinate mapping.
 *  Pure logic, unit-tested. See INPUT.md for the design. */

const MAX_ACTIONS = 50;
const MAX_SESSION_MINUTES = 30;
const KEY_RE = /^[A-Za-z0-9_+]{1,30}$/;

function validateAction(action) {
  if (!action || typeof action !== 'object') return 'action must be an object';
  switch (action.type) {
    case 'click':
    case 'move':
      if (!Number.isFinite(action.x) || !Number.isFinite(action.y)) return `${action.type} needs numeric x/y`;
      if (Math.abs(action.x) > 20000 || Math.abs(action.y) > 20000) return 'coordinates out of range';
      if (action.button && !['left', 'right', 'middle'].includes(action.button)) return 'invalid button';
      return null;
    case 'type':
      if (typeof action.text !== 'string' || action.text.length > 5000) return 'type needs text up to 5000 chars';
      return null;
    case 'key':
      if (!KEY_RE.test(String(action.key || ''))) return 'invalid key name';
      return null;
    case 'scroll':
      if (!Number.isFinite(action.dy) || Math.abs(action.dy) > 100) return 'scroll needs dy within ±100';
      return null;
    case 'wait':
      if (!Number.isFinite(action.ms) || action.ms < 0 || action.ms > 30000) return 'wait ms within 0-30000';
      return null;
    default:
      return `unknown action type: ${action.type}`;
  }
}

function validateBatch(actions) {
  if (!Array.isArray(actions) || actions.length === 0) return 'actions must be a non-empty list';
  if (actions.length > MAX_ACTIONS) return `at most ${MAX_ACTIONS} actions per batch`;
  for (const action of actions) {
    const err = validateAction(action);
    if (err) return err;
  }
  return null;
}

function summarizeBatch(actions) {
  return actions.map((a) => {
    if (a.type === 'click' || a.type === 'move') return `${a.type}(${Math.round(a.x)},${Math.round(a.y)})`;
    if (a.type === 'type') return `type(${a.text.length} chars)`;
    if (a.type === 'key') return `key(${a.key})`;
    if (a.type === 'scroll') return `scroll(${a.dy})`;
    return `wait(${a.ms}ms)`;
  }).join(' → ').slice(0, 200);
}

/** Map a point in screenshot pixels to logical desktop coordinates. */
function screenshotToDesktop(x, y, display) {
  const scale = display.scaleFactor || 1;
  return {
    x: Math.round(display.bounds.x + x / scale),
    y: Math.round(display.bounds.y + y / scale),
  };
}

class InputSession {
  constructor({ minutes = 10, allowedApps = [] } = {}) {
    const capped = Math.min(Math.max(Number(minutes) || 10, 1), MAX_SESSION_MINUTES);
    this.startedAt = Date.now();
    this.expiresAt = this.startedAt + capped * 60_000;
    this.allowedApps = Array.isArray(allowedApps)
      ? allowedApps.map(String).slice(0, 20) : [];
    this.active = true;
  }

  get expired() { return Date.now() > this.expiresAt; }
  get usable() { return this.active && !this.expired; }

  stop() { this.active = false; }

  /** Per-app scoping: unknown active window + allowlist = blocked. */
  appAllowed(activeWindowTitle) {
    if (this.allowedApps.length === 0) return true;
    if (!activeWindowTitle) return false;
    const title = activeWindowTitle.toLowerCase();
    return this.allowedApps.some((app) => title.includes(app.toLowerCase()));
  }

  status() {
    return {
      active: this.usable,
      expiresAt: new Date(this.expiresAt).toISOString(),
      allowedApps: this.allowedApps,
    };
  }
}

module.exports = {
  MAX_ACTIONS,
  MAX_SESSION_MINUTES,
  validateAction,
  validateBatch,
  summarizeBatch,
  screenshotToDesktop,
  InputSession,
};
