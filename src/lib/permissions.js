'use strict';

/**
 * Permission policy for Crewdesk for Linux.
 *
 * Pure logic only (no Electron imports) so it can be unit-tested with
 * plain Node. The main process wires these decisions into Electron's
 * session permission handlers.
 *
 * Security model:
 *  - Only muse.ai (and its subdomains) may even ask for device access.
 *  - Everything sensitive defaults to "ask" or "deny" — never silent allow.
 *  - The trusted local shell (file:// toolbar/panel) is the only other
 *    origin allowed to use the microphone, and only because the user
 *    explicitly opened the mic test panel.
 */

const { BRIDGE_CATEGORIES } = require('./bridge-policy');

const PERMISSION_DEFS = [
  { key: 'microphone', label: 'Microphone', description: 'Voice chat and voice notes', default: 'ask' },
  { key: 'camera', label: 'Camera', description: 'Video calls / camera capture', default: 'ask' },
  { key: 'notifications', label: 'Notifications', description: 'Desktop notifications from Muse', default: 'ask' },
  { key: 'display-capture', label: 'Screen sharing', description: 'Share a screen or window', default: 'ask' },
  { key: 'clipboard-read', label: 'Clipboard read', description: 'Paste from your clipboard', default: 'ask' },
  { key: 'geolocation', label: 'Location', description: 'Your approximate location', default: 'deny' },
  { key: 'fullscreen', label: 'Fullscreen', description: 'Enter fullscreen mode', default: 'allow' },
  { key: 'pointerLock', label: 'Pointer lock', description: 'Capture the mouse pointer', default: 'ask' },
  { key: 'midi', label: 'MIDI devices', description: 'Musical instruments / controllers', default: 'deny' },
  { key: 'usb', label: 'USB devices', description: 'Direct USB device access', default: 'deny' },
  { key: 'hid', label: 'HID devices', description: 'Keyboards, gamepads, etc.', default: 'deny' },
  { key: 'serial', label: 'Serial devices', description: 'Serial ports (Arduino, etc.)', default: 'deny' },
  ...BRIDGE_CATEGORIES,
];

const VALID_DECISIONS = new Set(['allow', 'ask', 'deny']);

/** Map an Electron permission name (+ details) to one of our keys. */
function permissionKey(electronPermission, details = {}) {
  if (electronPermission === 'media') {
    const types = details.mediaTypes || (details.mediaType ? [details.mediaType] : []);
    if (types.includes('video') && !types.includes('audio')) return 'camera';
    if (types.includes('video') && types.includes('audio')) return 'camera+microphone';
    return 'microphone';
  }
  if (electronPermission === 'midiSysex') return 'midi';
  if (electronPermission === 'clipboard-sanitized-write') return 'clipboard-write';
  return electronPermission;
}

function defaultPermissions() {
  const out = {};
  for (const def of PERMISSION_DEFS) out[def.key] = def.default;
  return out;
}

/** Merge stored values over defaults, dropping anything invalid. */
function sanitizePermissions(stored) {
  const out = defaultPermissions();
  if (stored && typeof stored === 'object') {
    for (const def of PERMISSION_DEFS) {
      if (VALID_DECISIONS.has(stored[def.key])) out[def.key] = stored[def.key];
    }
  }
  return out;
}

function isTrustedWebOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:') return false;
    return url.hostname === 'muse.ai' || url.hostname.endsWith('.muse.ai');
  } catch {
    return false;
  }
}

/**
 * Decide what to do with a permission request.
 * Returns 'allow' | 'deny' | 'ask'.
 */
function decide({ origin, key, permissions, isLocalShell = false }) {
  // Clipboard write (copy button) is harmless and expected to just work.
  if (key === 'clipboard-write') return 'allow';

  if (isLocalShell) {
    // The local panel only ever needs the mic (test/recorder) and
    // notifications for its own test button.
    return key === 'microphone' || key === 'notifications' ? 'allow' : 'deny';
  }

  if (!isTrustedWebOrigin(origin)) return 'deny';

  if (key === 'camera+microphone') {
    const cam = permissions.camera || 'ask';
    const mic = permissions.microphone || 'ask';
    if (cam === 'deny' || mic === 'deny') return 'deny';
    if (cam === 'allow' && mic === 'allow') return 'allow';
    return 'ask';
  }

  const known = PERMISSION_DEFS.some((d) => d.key === key);
  if (!known) return 'deny'; // unknown permission types never pass silently
  return VALID_DECISIONS.has(permissions[key]) ? permissions[key] : 'ask';
}

module.exports = {
  PERMISSION_DEFS,
  VALID_DECISIONS,
  permissionKey,
  defaultPermissions,
  sanitizePermissions,
  isTrustedWebOrigin,
  decide,
};
