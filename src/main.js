'use strict';

/**
 * Crewdesk for Linux — main process.
 *
 * Architecture (the security boundary is the whole point):
 *
 *   ┌────────────────────────────────────────────────────────┐
 *   │ Toolbar view   (local file://, trusted, has preload)   │
 *   ├──────────────────────────────────────┬─────────────────┤
 *   │ muse.ai view (remote, sandboxed,   │ Panel view      │
 *   │ NO preload, NO Node, no IPC access)  │ (local, trusted)│
 *   └──────────────────────────────────────┴─────────────────┘
 *
 * The remote web app can never call into the local machine directly.
 * Microphone / camera / screen / files reach it only through:
 *   1. Electron session permission handlers below (prompt + remember), or
 *   2. explicit user actions in the trusted panel (file picker, mic test).
 */

const {
  app, BaseWindow, WebContentsView, Menu, Tray, Notification,
  dialog, shell, clipboard, ipcMain, session, globalShortcut,
  desktopCapturer, nativeImage, screen,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');

const { JsonStore } = require('./lib/store');
const perms = require('./lib/permissions');
const { BridgeServer } = require('./bridge-server');

const HOME_URL = 'https://muse.ai';
const TOOLBAR_H = 54;
const PANEL_W = 520;
const SMOKE = process.env.MUSE_DESKTOP_SMOKE === '1';

// Wayland-friendly defaults + PipeWire screen capture on Ubuntu.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let toolbarView = null;
let contentView = null;
let panelView = null;
let tray = null;
let panelOpen = false;
let quitting = false;
let settings = null;
let permissionStore = null;
const recentDownloads = [];
let promptChain = Promise.resolve();

const iconPath = path.join(__dirname, '..', 'build', 'icon.png');

// ---------------------------------------------------------------- stores

function initStores() {
  const dir = app.getPath('userData');
  settings = new JsonStore(path.join(dir, 'settings.json'), {
    closeToTray: false,
    askDownloadLocation: false,
    globalShortcut: true,
    zoomLevel: 0,
    windowBounds: null,
    bridgeEnabled: false,
    bridgePort: 8765,
    bridgeFolders: [],
    bridgeTokenHash: null,
    fullAllow: 'off',
    onboarded: false,
  });
  permissionStore = new JsonStore(path.join(dir, 'permissions.json'), {
    permissions: perms.defaultPermissions(),
  });
  permissionStore.set(
    'permissions',
    perms.sanitizePermissions(permissionStore.get('permissions')),
  );
}

const getPermissions = () => permissionStore.get('permissions');

// ------------------------------------------------------------- autostart

function autostartFile() {
  return path.join(os.homedir(), '.config', 'autostart', 'crewdesk.desktop');
}

function isAutostartEnabled() {
  if (process.platform !== 'linux') return app.getLoginItemSettings().openAtLogin;
  return fs.existsSync(autostartFile());
}

function setAutostart(enabled) {
  if (process.platform !== 'linux') {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    return Boolean(enabled);
  }
  const file = autostartFile();
  if (!enabled) {
    try { fs.unlinkSync(file); } catch { /* already gone */ }
    return false;
  }
  // AppImage sets $APPIMAGE to the real .AppImage path; a .deb install
  // runs from /opt or /usr, where process.execPath is correct.
  const exec = process.env.APPIMAGE || process.execPath;
  const args = app.isPackaged ? '' : ` "${app.getAppPath()}"`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Crewdesk',
    `Exec="${exec}"${args}`,
    'Icon=crewdesk',
    'X-GNOME-Autostart-enabled=true',
    'Comment=Muse desktop app for Linux',
    '',
  ].join('\n'));
  return true;
}

// ------------------------------------------------------------ permissions

function isLocalShellContents(contents) {
  return contents === toolbarView?.webContents || contents === panelView?.webContents;
}

function labelForKey(key) {
  if (key === 'camera+microphone') return 'Camera and microphone';
  const def = perms.PERMISSION_DEFS.find((d) => d.key === key);
  return def ? def.label : key;
}

/** Serialize permission prompts so dialogs never stack. */
function promptPermission(key, origin) {
  const run = async () => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      title: 'Permission request',
      message: `Allow ${labelForKey(key).toLowerCase()} access?`,
      detail: `${origin} is requesting access to your ${labelForKey(key).toLowerCase()}. `
        + 'You can change this any time in the side panel (Permissions).',
      buttons: ['Allow once', 'Always allow', 'Block'],
      defaultId: 0,
      cancelId: 2,
      icon: nativeImage.createFromPath(iconPath),
    });
    if (response === 1) {
      const next = { ...getPermissions() };
      if (key === 'camera+microphone') {
        next.camera = 'allow';
        next.microphone = 'allow';
      } else {
        next[key] = 'allow';
      }
      permissionStore.set('permissions', perms.sanitizePermissions(next));
      broadcast('permissions-changed', getPermissions());
      return true;
    }
    return response === 0;
  };
  promptChain = promptChain.then(run, run);
  return promptChain;
}

function installPermissionHandlers() {
  const ses = session.defaultSession;

  // Present as a normal Chrome on Linux so Google/Meta sign-in flows
  // don't reject the embedded browser.
  ses.setUserAgent(
    `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) `
    + `Chrome/${process.versions.chrome} Safari/537.36`,
  );

  ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const key = perms.permissionKey(permission, details);
    const decision = perms.decide({
      origin: requestingOrigin,
      key,
      permissions: getPermissions(),
      isLocalShell: isLocalShellContents(contents),
    });
    return decision === 'allow';
  });

  ses.setPermissionRequestHandler(async (contents, permission, callback, details) => {
    const key = perms.permissionKey(permission, details);
    const origin = details.requestingUrl
      ? new URL(details.requestingUrl).origin
      : '';
    const decision = perms.decide({
      origin,
      key,
      permissions: getPermissions(),
      isLocalShell: isLocalShellContents(contents),
    });
    if (decision === 'allow') return callback(true);
    if (decision === 'deny') return callback(false);
    callback(await promptPermission(key, origin));
  });

  // USB / HID / serial: synchronous API, so these only work when the
  // user pre-allows them in the panel. Default is deny.
  ses.setDevicePermissionHandler((details) => {
    if (!perms.isTrustedWebOrigin(details.origin)) return false;
    return getPermissions()[details.deviceType] === 'allow';
  });

  // Screen sharing: native portal picker on Wayland when available,
  // otherwise our own source picker dialog.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    const origin = request.securityOrigin || '';
    const decision = perms.decide({
      origin,
      key: 'display-capture',
      permissions: getPermissions(),
    });
    if (decision === 'deny') return callback({});
    if (decision === 'ask' && !(await promptPermission('display-capture', origin))) {
      return callback({});
    }
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 0, height: 0 },
      });
      const choices = sources.slice(0, 8);
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'Share your screen',
        message: 'Choose what to share with Muse',
        buttons: [...choices.map((s) => s.name.slice(0, 48)), 'Cancel'],
        defaultId: 0,
        cancelId: choices.length,
      });
      if (response >= choices.length) return callback({});
      callback({ video: choices[response] });
    } catch {
      callback({});
    }
  }, { useSystemPicker: true });

  // Downloads: save to ~/Downloads (or ask), track, notify, reveal.
  ses.on('will-download', async (_event, item) => {
    const filename = item.getFilename();
    let savePath = path.join(app.getPath('downloads'), filename);
    if (settings.get('askDownloadLocation')) {
      const result = await dialog.showSaveDialog(win, { defaultPath: savePath });
      if (result.canceled) return item.cancel();
      savePath = result.filePath;
    } else {
      // Avoid silently overwriting an existing file.
      let candidate = savePath;
      let n = 1;
      while (fs.existsSync(candidate)) {
        const ext = path.extname(filename);
        candidate = path.join(
          app.getPath('downloads'),
          `${path.basename(filename, ext)} (${n})${ext}`,
        );
        n += 1;
      }
      savePath = candidate;
    }
    item.setSavePath(savePath);
    const record = { filename: path.basename(savePath), path: savePath, state: 'progressing', at: Date.now() };
    recentDownloads.unshift(record);
    recentDownloads.splice(20);
    broadcast('downloads-changed', recentDownloads);

    item.on('updated', () => {
      const total = item.getTotalBytes();
      const done = item.getReceivedBytes();
      if (win && total > 0) win.setProgressBar(done / total);
    });
    item.once('done', (_e, state) => {
      if (win) win.setProgressBar(-1);
      record.state = state;
      broadcast('downloads-changed', recentDownloads);
      if (state === 'completed' && Notification.isSupported()) {
        const note = new Notification({
          title: 'Download complete',
          body: record.filename,
          icon: iconPath,
        });
        note.on('click', () => shell.showItemInFolder(savePath));
        note.show();
      }
    });
  });
}


// ------------------------------------------------------- Local Agent Bridge

let bridge = null;

function toolsDir() {
  return path.join(os.homedir(), 'muse-tools');
}

function approvedFolders() {
  const folders = settings.get('bridgeFolders') || [];
  return folders.length ? folders : [toolsDir()];
}

function auditLogPath() {
  return path.join(app.getPath('userData'), 'audit-log.jsonl');
}

function audit(entry) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  try { fs.appendFileSync(auditLogPath(), `${line}\n`); } catch { /* disk full etc. */ }
  broadcast('audit-changed', readAudit(50));
}

function readAudit(limit = 50) {
  try {
    return fs.readFileSync(auditLogPath(), 'utf8')
      .trim().split('\n').filter(Boolean).slice(-limit)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean).reverse();
  } catch {
    return [];
  }
}

function promptBridge(category, tool, summary) {
  if (SMOKE) return Promise.resolve(true); // headless verification only
  const run = async () => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      title: 'Muse bridge request',
      message: `Muse wants to use: ${tool}`,
      detail: `${summary || '(no details)'}\n\nCategory: ${category}. `
        + 'This request came through your Local Agent Bridge.',
      buttons: ['Allow once', 'Always allow this category', 'Block'],
      defaultId: 0,
      cancelId: 2,
      icon: nativeImage.createFromPath(iconPath),
    });
    if (response === 1) {
      const next = { ...getPermissions(), [category]: 'allow' };
      permissionStore.set('permissions', perms.sanitizePermissions(next));
      broadcast('permissions-changed', getPermissions());
      return true;
    }
    return response === 0;
  };
  promptChain = promptChain.then(run, run);
  return promptChain;
}

let inputSession = null;

function inputBackend() {
  const sessionType = (process.env.XDG_SESSION_TYPE || '').toLowerCase();
  const find = (bin) => ['/usr/bin', '/usr/local/bin']
    .map((d) => path.join(d, bin)).find((p) => fs.existsSync(p)) || null;
  if (sessionType === 'x11' || (process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)) {
    return { kind: 'x11', tool: find('xdotool'), sessionType: sessionType || 'x11' };
  }
  // Wayland: portal+libei is the v2 primary (INPUT.md); ydotool/uinput
  // is the working fallback when installed and permitted.
  return { kind: 'wayland', tool: find('ydotool'), sessionType: sessionType || 'wayland' };
}

function execTool(bin, argv, timeout = 15000) {
  return new Promise((resolve) => {
    const child = spawn(bin, argv, { timeout });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ code: -1, out, err: String(e.message) }));
    child.on('close', (code) => resolve({ code: code ?? -1, out, err }));
  });
}

function displayInfo() {
  return screen.getAllDisplays().map((d) => ({
    id: d.id,
    bounds: d.bounds,
    scaleFactor: d.scaleFactor,
    primary: d.id === screen.getPrimaryDisplay().id,
  }));
}

async function takeScreenshot(args = {}) {
  fs.mkdirSync(toolsDir(), { recursive: true });
  const file = path.join(toolsDir(), `screenshot-${Date.now()}.png`);
  const candidates = require('./lib/platform').screenshotCandidates(file);
  for (const [bin, argv] of candidates) {
    const full = process.platform === 'linux'
      ? ['/usr/bin', '/usr/local/bin'].map((d) => path.join(d, bin)).find((p) => fs.existsSync(p))
      : bin;
    if (!full) continue;
    const { code } = await execTool(full, argv);
    if (code === 0 && fs.existsSync(file)) {
      let image = nativeImage.createFromPath(file);
      let region = null;
      if (args.region) {
        const { x, y, width, height } = args.region;
        region = {
          x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)),
          width: Math.round(width), height: Math.round(height),
        };
        image = image.crop(region);
        fs.writeFileSync(file, image.toPNG());
      }
      const data = fs.readFileSync(file);
      if (data.length > 8 * 1024 * 1024) throw new Error('screenshot larger than 8 MB');
      return {
        format: 'png',
        base64: data.toString('base64'),
        path: file,
        size: image.getSize(),
        region,
        displays: displayInfo(),
        note: 'Coordinates for input tools are logical desktop coordinates; '
          + 'divide screenshot pixels by the display scaleFactor and add bounds offset.',
      };
    }
  }
  throw new Error(
    'no screenshot tool found (install gnome-screenshot or grim via install_tool; '
    + 'portal ScreenCast capture is the v2 path — see INPUT.md)',
  );
}

async function activeWindowTitle() {
  const backend = inputBackend();
  if (backend.kind === 'x11' && backend.tool) {
    const { code, out } = await execTool(backend.tool, ['getactivewindow', 'getwindowname'], 3000);
    if (code === 0) return out.trim();
  }
  return null; // Wayland does not expose this without a portal
}

function setControllingIndicator(on) {
  if (tray) tray.setToolTip(on ? 'Crewdesk — Muse is controlling input (Esc to stop)' : 'Crewdesk');
  broadcast('input-session', { controlling: on, session: inputSession?.status() || null });
}

function stopInputSession(reason) {
  if (inputSession) inputSession.stop();
  inputSession = null;
  try { globalShortcut.unregister('Escape'); } catch { /* not registered */ }
  setControllingIndicator(false);
  if (reason) audit({ tool: 'input_session', summary: reason, decision: 'allow', status: 'ok' });
}

async function runInputAction(action) {
  const backend = inputBackend();
  if (!backend.tool) {
    throw new Error(
      backend.kind === 'x11'
        ? 'xdotool not installed (bridge install_tool apt: xdotool)'
        : 'no Wayland input backend available: install ydotool + uinput permission '
          + '(see INPUT.md setup), or wait for portal+libei in v2',
    );
  }
  const tool = backend.tool;
  const isX = backend.kind === 'x11';
  const btn = { left: '1', middle: '2', right: '3' }[action.button || 'left'];
  let argv = null;
  switch (action.type) {
    case 'move':
      argv = isX
        ? ['mousemove', String(Math.round(action.x)), String(Math.round(action.y))]
        : ['mousemove', '--absolute', '-x', String(Math.round(action.x)), '-y', String(Math.round(action.y))];
      break;
    case 'click':
      if (isX) argv = ['mousemove', String(Math.round(action.x)), String(Math.round(action.y)), 'click', btn];
      else {
        await execTool(tool, ['mousemove', '--absolute', '-x', String(Math.round(action.x)), '-y', String(Math.round(action.y))]);
        argv = ['click', `0xC${btn === '1' ? '0' : btn === '3' ? '1' : '2'}`];
      }
      break;
    case 'type':
      argv = ['type', '--', action.text];
      break;
    case 'key':
      argv = ['key', action.key];
      break;
    case 'scroll':
      argv = isX
        ? ['click', '--repeat', String(Math.abs(Math.round(action.dy))), action.dy > 0 ? '5' : '4']
        : ['mousemove', '--wheel', '-y', String(Math.round(action.dy))];
      break;
    case 'wait':
      await new Promise((r) => setTimeout(r, action.ms));
      return;
    default:
      throw new Error(`unknown action: ${action.type}`);
  }
  const { code, err } = await execTool(tool, argv);
  if (code !== 0) throw new Error(`${path.basename(tool)} failed: ${err.trim() || code}`);
}

async function desktopTool(tool, args, send) {
  const { validateBatch, summarizeBatch, InputSession } = require('./lib/input-policy');
  const aiResult = await localAiTool(tool, args, send);
  if (aiResult !== null) return aiResult;
  const teamResult = await teamTool(tool, args, send);
  if (teamResult !== null) return teamResult;

  if (tool === 'display_info') {
    return { displays: displayInfo(), backend: inputBackend(), cursor: screen.getCursorScreenPoint() };
  }
  if (tool === 'screenshot') return takeScreenshot(args);
  if (tool === 'ui_tree') {
    const helper = path.join(__dirname, 'helpers', 'atspi-dump.py')
      .replace('app.asar', 'app.asar.unpacked');
    const { code, out, err } = await execTool('python3', [helper], 20000);
    try {
      const parsed = JSON.parse(out);
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed;
    } catch (e) {
      if (e.message && !e.message.includes('JSON')) throw e;
      throw new Error(`ui_tree failed: ${err.trim() || code}`);
    }
  }
  if (tool === 'mic_record') {
    const seconds = Math.min(Math.max(Number(args.seconds) || 5, 1), 60);
    if (!panelView || panelView.webContents.isDestroyed()) {
      throw new Error('panel view unavailable for mic recording');
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('mic record timed out')), (seconds + 15) * 1000);
      ipcMain.once('bridge:mic-result', (_event, result) => {
        clearTimeout(timer);
        if (result?.error) reject(new Error(result.error));
        else resolve(result);
      });
      panelView.webContents.send('bridge:mic-record', { seconds });
    });
  }

  if (tool === 'input_session_start') {
    stopInputSession(null);
    inputSession = new InputSession({ minutes: args.minutes, allowedApps: args.allowedApps });
    // Esc = global kill switch for the session + bridge.
    globalShortcut.register('Escape', async () => {
      stopInputSession('Esc kill switch pressed');
      await setBridgeEnabled(false);
      if (Notification.isSupported()) {
        new Notification({ title: 'Crewdesk', body: 'Input session and bridge stopped (Esc).', icon: iconPath }).show();
      }
    });
    setControllingIndicator(true);
    return { ...inputSession.status(), backend: inputBackend() };
  }
  if (tool === 'input_session_stop') {
    stopInputSession('session stopped by Muse');
    return { active: false };
  }

  // Single actions become a one-action batch.
  const single = {
    input_click: { type: 'click', x: args.x, y: args.y, button: args.button },
    input_type: { type: 'type', text: args.text },
    input_key: { type: 'key', key: args.key },
    input_scroll: { type: 'scroll', dy: args.dy },
  }[tool];
  const actions = tool === 'input_batch' ? args.actions : single ? [single] : null;
  if (!actions) throw new Error(`unknown desktop tool: ${tool}`);

  if (!inputSession?.usable) {
    throw new Error('no active input session — call input_session_start first (approval required)');
  }
  const invalid = validateBatch(actions);
  if (invalid) throw new Error(invalid);
  if (!inputSession.appAllowed(await activeWindowTitle())) {
    throw new Error('active app is outside the session allowlist (or unknown on Wayland)');
  }

  const summary = summarizeBatch(actions);
  let lastTarget = null;
  for (const action of actions) {
    if (!inputSession?.usable) throw new Error('input session ended during batch');
    // Human-takeover detection: pointer far from our last target
    // before we act means Tanvir grabbed the mouse — pause.
    if (lastTarget) {
      const cursor = screen.getCursorScreenPoint();
      const drift = Math.hypot(cursor.x - lastTarget.x, cursor.y - lastTarget.y);
      if (drift > 60) {
        stopInputSession('human takeover detected — automation paused');
        throw new Error('human takeover detected: physical mouse moved, automation paused');
      }
    }
    await runInputAction(action);
    if (action.type === 'click' || action.type === 'move') {
      lastTarget = { x: action.x, y: action.y };
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  const result = { executed: actions.length, summary, session: inputSession.status() };
  if (args.verify !== false) {
    try { result.screenshot = await takeScreenshot({}); }
    catch (err) { result.verifyError = String(err.message || err); }
  }
  return result;
}

// ------------------------------------------------- Full-Allow + team tools

let fullAllowSession = false;

function fullAllowActive() {
  return fullAllowSession || settings.get('fullAllow') === 'always';
}

function effectivePermissions() {
  const base = getPermissions();
  if (!fullAllowActive()) return base;
  // Tanvir mode: every bridge category allowed. Denylist, audit,
  // kill switch and pkexec sudo prompt still apply (see TEAM.md).
  const out = { ...base };
  for (const key of Object.keys(out)) {
    if (key.startsWith('bridge-')) out[key] = 'allow';
  }
  return out;
}

let teamStore = null;
function getTeamStore() {
  if (!teamStore) {
    const { TeamStore } = require('./lib/team-store');
    teamStore = new TeamStore(path.join(app.getPath('userData'), 'team-tasks.json'));
  }
  return teamStore;
}

const SEED_SKILLS = {
  'install-comfyui': '# Install ComfyUI (RTX 3060 12GB)\n\n1. Check GPU: system_info (nvidia-smi).\n2. Clone ComfyUI into ~/muse-tools/comfyui (approved folder).\n3. Create venv, install torch CUDA build matching driver.\n4. Start with --listen 127.0.0.1 --port 8188, verify /system_stats.\n5. Wan 2.2 TI2V-5B fits 12GB; avoid models needing >12GB VRAM.\n',
  'voice-enhance': '# Voice enhance (Bengali voiceover)\n\n1. Record via mic_record or panel recorder (good PC mic).\n2. Light denoise, presence/air EQ, exciter, two-stage compression.\n3. Tighten hesitation pauses; splice retakes per line.\n4. Loudness gate: mean -14 to -17 dB, peak 0 to -0.9 dB.\n',
  'video-render': '# Video render (Bhatir Itihas / File No. 71)\n\n1. Scene-timed script first, real motion only, no zoompan.\n2. Per-scene TTS/voice + frame-synced SFX.\n3. Loudness verified before shipping; upload pack per platform.\n',
};

function skillsDir() {
  const dir = path.join(toolsDir(), 'skills');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(SEED_SKILLS)) {
    const file = path.join(dir, name, 'SKILL.md');
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
  }
  return dir;
}

function listSkills() {
  const dir = skillsDir();
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'SKILL.md')))
    .map((e) => {
      const first = fs.readFileSync(path.join(dir, e.name, 'SKILL.md'), 'utf8').split('\n')[0];
      return { name: e.name, title: first.replace(/^#\s*/, '') };
    });
}

const AGENT_BINS = {
  pi: ['pi'],
  codex: ['codex'],
  claude: ['claude'],
  antigravity: ['agy', 'antigravity'],
};
const AGENT_ARGS = {
  pi: ['-p', '{prompt}'],
  codex: ['exec', '{prompt}'],
  claude: ['-p', '{prompt}'],
  antigravity: ['-p', '{prompt}'],
};

function agentConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(toolsDir(), 'agents.json'), 'utf8'));
  } catch { return {}; }
}

function findBin(names) {
  const dirs = ['/usr/local/bin', '/usr/bin', path.join(os.homedir(), '.local', 'bin'),
    path.join(os.homedir(), '.npm-global', 'bin'), path.join(toolsDir(), 'npm', 'node_modules', '.bin')];
  for (const name of names) {
    for (const dir of dirs) {
      const full = path.join(dir, name);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

async function agentsStatus() {
  const config = agentConfig();
  const out = {};
  for (const [agent, bins] of Object.entries(AGENT_BINS)) {
    const bin = config[agent]?.bin || findBin(bins);
    if (!bin) { out[agent] = { installed: false }; continue; }
    const { code, out: version } = await execTool(bin, ['--version'], 8000);
    out[agent] = { installed: true, bin, version: code === 0 ? version.trim().split('\n')[0] : 'unknown' };
  }
  return out;
}

async function agentRun(args) {
  const agent = String(args.agent || '');
  if (!AGENT_BINS[agent]) throw new Error(`agent must be one of ${Object.keys(AGENT_BINS).join(', ')}`);
  const config = agentConfig();
  const bin = config[agent]?.bin || findBin(AGENT_BINS[agent]);
  if (!bin) throw new Error(`${agent} CLI not found on this PC (install it, or set bin in ~/muse-tools/agents.json)`);
  const folders = approvedFolders();
  let cwd = args.cwd ? path.resolve(args.cwd) : folders[0];
  const { isPathApproved } = require('./lib/bridge-policy');
  if (!isPathApproved(cwd, folders)) throw new Error(`cwd outside approved folders: ${cwd}`);

  let worktree = null;
  if (args.worktree) {
    const stamp = Date.now().toString(36);
    worktree = `${cwd}-${agent}-${stamp}`;
    const branch = `agent/${agent}-${stamp}`;
    const { code, err } = await execTool('git', ['-C', cwd, 'worktree', 'add', worktree, '-b', branch], 30000);
    if (code !== 0) throw new Error(`git worktree failed: ${err.trim()}`);
    cwd = worktree;
  }

  const template = config[agent]?.args || AGENT_ARGS[agent];
  const argv = template.map((a) => a.replace('{prompt}', String(args.prompt || '')));
  const timeout = Math.min(Math.max(Number(args.timeoutMs) || 600_000, 5000), 1_800_000);
  const started = Date.now();
  const { code, out, err } = await execTool(bin, argv, timeout);
  let diff = null;
  if (worktree) {
    const stat = await execTool('git', ['-C', worktree, 'diff', '--stat'], 15000);
    const status = await execTool('git', ['-C', worktree, 'status', '--porcelain'], 15000);
    diff = { stat: stat.out.trim(), status: status.out.trim() };
  }
  return {
    agent, bin, cwd, worktree, exitCode: code,
    durationMs: Date.now() - started,
    output: (out + (err ? `\n[stderr]\n${err}` : '')).slice(-20000),
    diff,
    note: 'Each CLI uses its own login; no keys are passed between agents. '
      + 'Review the diff before merging (Muse coordinates).',
  };
}

function mcpServersConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(toolsDir(), 'mcp-servers.json'), 'utf8'));
    return parsed.servers || {};
  } catch { return {}; }
}

function mcpClientCall(serverName, method, params) {
  const servers = mcpServersConfig();
  const config = servers[serverName];
  if (!config?.command) {
    throw new Error(`MCP server "${serverName}" not configured in ~/muse-tools/mcp-servers.json`);
  }
  return new Promise((resolve, reject) => {
    const child = spawn(config.command, config.args || [], {
      env: { ...process.env, ...(config.env || {}) },
      cwd: toolsDir(),
    });
    let buffer = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('MCP server timeout')); }, 30000);
    const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'crewdesk', version: '1.3.0' } } });
    child.stdout.on('data', (data) => {
      buffer += data.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1) {
          send({ jsonrpc: '2.0', method: 'notifications/initialized' });
          send({ jsonrpc: '2.0', id: 2, method, params });
        } else if (msg.id === 2) {
          clearTimeout(timer);
          child.kill();
          if (msg.error) reject(new Error(msg.error.message || 'MCP error'));
          else resolve(msg.result);
        }
      }
    });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

async function browserTask(args) {
  let playwright = null;
  const candidates = [
    path.join(toolsDir(), 'npm', 'node_modules', 'playwright'),
    path.join(toolsDir(), 'npm', 'node_modules', 'playwright-core'),
    'playwright', 'playwright-core',
  ];
  for (const candidate of candidates) {
    try { playwright = require(candidate); break; } catch { /* next */ }
  }
  if (!playwright) {
    throw new Error('Playwright not installed. Use install_tool npm: playwright, '
      + 'then run: npx playwright install chromium (dedicated profile, not your personal Chrome)');
  }
  const profile = path.join(toolsDir(), 'browser-profile');
  const context = await playwright.chromium.launchPersistentContext(profile, { headless: false });
  try {
    const page = context.pages()[0] || await context.newPage();
    const results = [];
    await page.goto(String(args.url), { waitUntil: 'domcontentloaded', timeout: 60000 });
    for (const action of (args.actions || []).slice(0, 30)) {
      if (action.type === 'click') await page.click(action.selector, { timeout: 15000 });
      else if (action.type === 'type') await page.fill(action.selector, String(action.text || ''));
      else if (action.type === 'wait') await page.waitForTimeout(Math.min(action.ms || 1000, 30000));
      else if (action.type === 'extract') {
        results.push({ selector: action.selector, text: (await page.textContent(action.selector || 'body'))?.slice(0, 20000) });
      } else if (action.type === 'screenshot') {
        const shot = await page.screenshot({ type: 'png' });
        results.push({ screenshotBase64: shot.toString('base64') });
      } else throw new Error(`unknown browser action: ${action.type}`);
    }
    return { url: page.url(), title: await page.title(), results, profile };
  } finally {
    await context.close();
  }
}

// ------------------------------------------------------ downloads + local AI

const aiJobs = new Map();

async function gpuStatus() {
  const { code, out } = await execTool('nvidia-smi', [
    '--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu,driver_version',
    '--format=csv,noheader,nounits',
  ], 8000);
  if (code !== 0) return { available: false, error: 'nvidia-smi not available' };
  const [name, total, used, util, temp, driver] = out.trim().split(',').map((v) => v.trim());
  return {
    available: true, name,
    vramTotalMB: Number(total), vramUsedMB: Number(used),
    utilizationPercent: Number(util), temperatureC: Number(temp), driver,
  };
}

async function httpJson(url, options = {}, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

async function localAiStatus() {
  const ollamaBin = findBin(['ollama']);
  const llamaBin = findBin(['llama-cli', 'llama-server', 'llama.cpp']);
  const comfyDir = [path.join(toolsDir(), 'comfyui'), path.join(os.homedir(), 'ComfyUI')]
    .find((d) => fs.existsSync(path.join(d, 'main.py'))) || null;
  let ollamaModels = null;
  let comfyQueue = null;
  try {
    const tags = await httpJson('http://127.0.0.1:11434/api/tags');
    ollamaModels = (tags.models || []).map((m) => ({ name: m.name, sizeGB: +(m.size / 1024 ** 3).toFixed(2) }));
  } catch { /* ollama not running */ }
  try {
    comfyQueue = await httpJson('http://127.0.0.1:8188/queue');
  } catch { /* comfyui not running */ }
  return {
    gpu: await gpuStatus(),
    ollama: { installed: Boolean(ollamaBin), running: ollamaModels !== null, models: ollamaModels },
    llamaCpp: { installed: Boolean(llamaBin), bin: llamaBin },
    comfyui: { installed: Boolean(comfyDir), dir: comfyDir, running: comfyQueue !== null, queue: comfyQueue },
    jobs: [...aiJobs.values()].map(({ id, name, status, startedAt, logFile }) => (
      { id, name, status, startedAt, logFile }
    )),
  };
}

async function localAiTool(tool, args, send) {
  switch (tool) {
    case 'gpu_status': return gpuStatus();
    case 'local_ai_status': return localAiStatus();
    case 'local_ai_infer': {
      const data = await httpJson('http://127.0.0.1:11434/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: args.model, prompt: String(args.prompt || ''), stream: false }),
      }, 300000);
      return { model: args.model, response: data.response, evalCount: data.eval_count };
    }
    case 'local_ai_job_start': {
      const { checkCommand, isPathApproved } = require('./lib/bridge-policy');
      const check = checkCommand(args.command);
      if (!check.allowed) throw new Error(`blocked by denylist: ${check.why}`);
      const cwd = args.cwd ? path.resolve(args.cwd) : toolsDir();
      if (!isPathApproved(cwd, approvedFolders())) throw new Error(`cwd outside approved folders: ${cwd}`);
      const id = Date.now().toString(36);
      const logDir = path.join(toolsDir(), 'ai-jobs');
      fs.mkdirSync(logDir, { recursive: true });
      const logFile = path.join(logDir, `${id}.log`);
      const logStream = fs.createWriteStream(logFile);
      const shellCmd = require('./lib/platform').shellCommand(String(args.command));
      const child = spawn(shellCmd.bin, shellCmd.args, {
        cwd, detached: true, env: { ...process.env },
      });
      child.stdout.pipe(logStream);
      child.stderr.pipe(logStream);
      const job = {
        id, name: String(args.name || 'ai-job').slice(0, 80),
        status: 'running', startedAt: new Date().toISOString(), logFile, child,
      };
      aiJobs.set(id, job);
      child.on('close', (code) => {
        job.status = code === 0 ? 'done' : `failed (${code})`;
        logStream.end();
        audit({ tool: 'local_ai_job', summary: `${job.name} ${job.status}`, decision: 'allow', status: code === 0 ? 'ok' : 'error' });
        broadcast('ai-jobs-changed', [...aiJobs.values()].map(({ child: _c, ...rest }) => rest));
      });
      broadcast('ai-jobs-changed', [...aiJobs.values()].map(({ child: _c, ...rest }) => rest));
      return { id, name: job.name, status: job.status, logFile, gpu: await gpuStatus() };
    }
    case 'local_ai_job_stop': {
      const job = aiJobs.get(String(args.id));
      if (!job) throw new Error(`no job ${args.id}`);
      try { process.kill(-job.child.pid, 'SIGTERM'); } catch { job.child.kill('SIGTERM'); }
      job.status = 'stopped';
      return { id: job.id, status: job.status };
    }
    case 'local_ai_jobs': {
      return {
        jobs: [...aiJobs.values()].map((job) => {
          let tail = '';
          try { tail = fs.readFileSync(job.logFile, 'utf8').slice(-2000); } catch { /* no log yet */ }
          const { child: _c, ...rest } = job;
          return { ...rest, logTail: tail };
        }),
        gpu: await gpuStatus(),
      };
    }
    case 'download_file': {
      const { downloadFile } = require('./lib/download');
      const { isPathApproved } = require('./lib/bridge-policy');
      const url = new URL(String(args.url));
      const filename = path.basename(url.pathname) || 'download.bin';
      const dest = args.dest ? path.resolve(args.dest) : path.join(toolsDir(), 'downloads', filename);
      if (!isPathApproved(dest, approvedFolders())) {
        throw new Error(`destination outside approved folders: ${dest}`);
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const result = await downloadFile({
        url: String(args.url), destPath: dest, sha256: args.sha256 || null,
        onProgress: (p) => {
          if (send) send({ type: 'progress', ...p });
          broadcast('download-progress', { url: String(args.url), dest, ...p });
        },
      });
      broadcast('download-progress', { url: String(args.url), dest, percent: 100, done: true });
      return result;
    }
    default: return null;
  }
}

async function teamTool(tool, args, send) {
  const store = getTeamStore();
  switch (tool) {
    case 'agents_status': return agentsStatus();
    case 'agent_run': return agentRun(args);
    case 'team_add': return store.add(args);
    case 'team_list': return { tasks: store.list() };
    case 'team_update': return store.update(args.id, { status: args.status, result: args.result });
    case 'team_run': {
      const task = store.list().find((t) => t.id === args.id);
      if (!task) throw new Error(`no task ${args.id}`);
      if (task.assignee === 'Muse') {
        store.update(task.id, { status: task.needsPc ? 'running' : 'queued-cloud' });
        return {
          task: store.list().find((t) => t.id === task.id),
          note: task.needsPc
            ? 'Muse coordinates: execute via bridge tools, then team_update done/failed.'
            : 'Cloud/overnight task: Muse runs this on its own machine while the PC sleeps.',
        };
      }
      store.update(task.id, { status: 'running' });
      try {
        const result = await agentRun({
          agent: task.assignee, prompt: task.prompt,
          cwd: task.folder || undefined, worktree: Boolean(task.folder),
        });
        store.update(task.id, {
          status: result.exitCode === 0 ? 'done' : 'failed',
          result: result.output.slice(-2000),
        });
        return { task: store.list().find((t) => t.id === task.id), run: result };
      } catch (err) {
        store.update(task.id, { status: 'failed', result: String(err.message || err) });
        throw err;
      }
    }
    case 'overnight_report': {
      const report = store.report();
      const dir = path.join(toolsDir(), 'reports');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `report-${new Date().toISOString().slice(0, 10)}.md`);
      fs.writeFileSync(file, report);
      return { report, path: file };
    }
    case 'skills_list': return { skills: listSkills(), dir: skillsDir() };
    case 'skills_load': {
      const name = String(args.name || '').replace(/[^\w-]/g, '');
      const file = path.join(skillsDir(), name, 'SKILL.md');
      if (!fs.existsSync(file)) throw new Error(`no skill named ${name}`);
      return { name, content: fs.readFileSync(file, 'utf8').slice(0, 50000) };
    }
    case 'mcp_list_servers': return { servers: Object.keys(mcpServersConfig()) };
    case 'mcp_list_tools': return mcpClientCall(args.server, 'tools/list', {});
    case 'mcp_call': return mcpClientCall(args.server, 'tools/call', { name: args.tool, arguments: args.args || {} });
    case 'browser_task': return browserTask(args);
    default: return null;
  }
}

function createBridge() {
  return new BridgeServer({
    port: settings.get('bridgePort') || 8765,
    getPermissions: effectivePermissions,
    approve: promptBridge,
    audit,
    getApprovedFolders: approvedFolders,
    toolsDir: toolsDir(),
    getTokenHash: () => settings.get('bridgeTokenHash'),
    setTokenHash: (hash) => settings.set('bridgeTokenHash', hash),
    desktopTool,
  });
}

async function setBridgeEnabled(enabled) {
  settings.set('bridgeEnabled', Boolean(enabled));
  if (enabled) {
    fs.mkdirSync(toolsDir(), { recursive: true });
    if (!bridge) bridge = createBridge();
    await bridge.start();
    audit({ tool: 'bridge', summary: `bridge started on 127.0.0.1:${settings.get('bridgePort')}`, decision: 'allow', status: 'ok' });
  } else if (bridge) {
    await bridge.stop(); // kill switch: also kills running commands
    audit({ tool: 'bridge', summary: 'bridge stopped (kill switch)', decision: 'allow', status: 'ok' });
  }
  broadcast('bridge-state', bridgeState());
  return bridgeState();
}

function bridgeState() {
  return {
    enabled: Boolean(settings.get('bridgeEnabled')),
    listening: Boolean(bridge?.listening),
    port: settings.get('bridgePort') || 8765,
    paired: Boolean(settings.get('bridgeTokenHash')),
    folders: approvedFolders(),
    toolsDir: toolsDir(),
    fullAllow: fullAllowSession ? 'session' : settings.get('fullAllow') || 'off',
  };
}

// ------------------------------------------------------------------ views

function layout() {
  if (!win) return;
  const [width, height] = win.getContentSize();
  toolbarView.setBounds({ x: 0, y: 0, width, height: TOOLBAR_H });
  const panelW = panelOpen ? Math.min(PANEL_W, Math.floor(width * 0.55)) : 0;
  contentView.setBounds({ x: 0, y: TOOLBAR_H, width: width - panelW, height: height - TOOLBAR_H });
  panelView.setBounds({ x: width - panelW, y: TOOLBAR_H, width: panelW, height: height - TOOLBAR_H });
  panelView.setVisible(panelOpen);
}

function setPanel(open, section) {
  panelOpen = open;
  layout();
  broadcast('panel-state', { open, section: section || null });
  if (open) panelView.webContents.focus();
}

function broadcast(channel, payload) {
  for (const view of [toolbarView, panelView]) {
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.send(channel, payload);
    }
  }
}

function navState() {
  const wc = contentView.webContents;
  return {
    url: wc.getURL(),
    title: wc.getTitle(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    panelOpen,
  };
}

const AUTH_HOSTS = [
  'accounts.google.com', 'accounts.youtube.com',
  'www.facebook.com', 'm.facebook.com', 'business.facebook.com',
  'www.meta.com', 'auth.meta.com', 'login.microsoftonline.com',
  'appleid.apple.com',
];

function isAllowedNavigation(url) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol === 'about:' || protocol === 'blob:' || protocol === 'data:') return true;
    if (protocol !== 'https:') return false;
    if (hostname === 'muse.ai' || hostname.endsWith('.muse.ai')) return true;
    return AUTH_HOSTS.includes(hostname);
  } catch {
    return false;
  }
}

function guardContentView() {
  const wc = contentView.webContents;

  wc.on('will-navigate', (event, url) => {
    if (isAllowedNavigation(url)) return;
    event.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });

  wc.setWindowOpenHandler(({ url }) => {
    if (isAllowedNavigation(url) && !url.includes('muse.ai')) {
      // Sign-in popups: sandboxed child window, no preload, no Node.
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
        },
      };
    }
    if (/^https?:\/\//.test(url)) {
      // Muse links stay in-app; everything else goes to the real browser.
      if (isAllowedNavigation(url)) wc.loadURL(url);
      else shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const push = () => broadcast('nav-state', navState());
  wc.on('did-navigate', push);
  wc.on('did-navigate-in-page', push);
  wc.on('page-title-updated', push);
  wc.on('did-start-loading', push);
  wc.on('did-stop-loading', push);

  wc.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = aborted (normal)
    if (url.startsWith('file://')) return;
    wc.loadFile(path.join(__dirname, 'renderer', 'offline.html'));
  });

  // Ctrl/Cmd +/-/0 zoom, Ctrl+R reload, Alt+Left/Right history.
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const mod = input.control || input.meta;
    if (mod && (input.key === '=' || input.key === '+')) { setZoom(settings.get('zoomLevel') + 0.5); event.preventDefault(); }
    if (mod && input.key === '-') { setZoom(settings.get('zoomLevel') - 0.5); event.preventDefault(); }
    if (mod && input.key === '0') { setZoom(0); event.preventDefault(); }
    if (mod && input.key.toLowerCase() === 'r') { wc.reload(); event.preventDefault(); }
  });
}

function setZoom(level) {
  const clamped = Math.max(-2, Math.min(3, level));
  settings.set('zoomLevel', clamped);
  contentView.webContents.setZoomLevel(clamped);
  broadcast('settings-changed', publicSettings());
}

function publicSettings() {
  return {
    ...settings.get(),
    autostart: isAutostartEnabled(),
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  };
}

// -------------------------------------------------------------------- IPC
// Only the trusted local views may use IPC. The remote muse.ai view has
// no preload, so it cannot reach any of this even if compromised.

function trustedSender(event) {
  return event.sender === toolbarView?.webContents
    || event.sender === panelView?.webContents;
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trustedSender(event)) throw new Error('Untrusted sender');
    return fn(...args);
  });
}

function registerIpc() {
  handle('nav:back', () => contentView.webContents.navigationHistory.goBack());
  handle('nav:forward', () => contentView.webContents.navigationHistory.goForward());
  handle('nav:reload', () => contentView.webContents.reload());
  handle('nav:home', () => contentView.webContents.loadURL(HOME_URL));
  handle('nav:state', () => navState());
  handle('nav:open-external', () => shell.openExternal(contentView.webContents.getURL() || HOME_URL));
  handle('nav:copy-url', () => clipboard.writeText(contentView.webContents.getURL() || HOME_URL));

  handle('panel:toggle', (section) => setPanel(!panelOpen, section));
  handle('panel:open', (section) => setPanel(true, section));
  handle('panel:close', () => setPanel(false));

  handle('permissions:get', () => ({
    defs: perms.PERMISSION_DEFS,
    values: getPermissions(),
  }));
  handle('permissions:set', (key, value) => {
    const next = { ...getPermissions(), [key]: value };
    permissionStore.set('permissions', perms.sanitizePermissions(next));
    broadcast('permissions-changed', getPermissions());
    return getPermissions();
  });
  handle('permissions:reset', () => {
    permissionStore.set('permissions', perms.defaultPermissions());
    broadcast('permissions-changed', getPermissions());
    return getPermissions();
  });

  handle('settings:get', () => publicSettings());
  handle('settings:set', (key, value) => {
    if (key === 'autostart') {
      setAutostart(Boolean(value));
    } else if (['closeToTray', 'askDownloadLocation'].includes(key)) {
      settings.set(key, Boolean(value));
    } else if (key === 'globalShortcut') {
      settings.set(key, Boolean(value));
      registerShortcut();
    }
    broadcast('settings-changed', publicSettings());
    return publicSettings();
  });

  handle('system:info', () => {
    const cpus = os.cpus();
    const display = screen.getPrimaryDisplay();
    return {
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()} (${os.arch()})`,
      cpu: cpus[0]?.model || 'Unknown CPU',
      cores: cpus.length,
      memoryTotalGB: (os.totalmem() / 1024 ** 3).toFixed(1),
      memoryFreeGB: (os.freemem() / 1024 ** 3).toFixed(1),
      home: os.homedir(),
      downloads: app.getPath('downloads'),
      display: `${display.size.width}×${display.size.height} @${display.scaleFactor}x`,
      session: process.env.XDG_SESSION_TYPE || 'unknown',
      desktop: process.env.XDG_CURRENT_DESKTOP || 'unknown',
    };
  });

  // ---- local files (always behind a native picker / explicit click)
  handle('files:choose', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose files',
      properties: ['openFile', 'multiSelections'],
    });
    if (result.canceled) return [];
    return result.filePaths.map((p) => {
      let size = null;
      try { size = fs.statSync(p).size; } catch { /* unreadable */ }
      return { path: p, name: path.basename(p), size };
    });
  });
  handle('files:open', (p) => shell.openPath(p));
  handle('files:reveal', (p) => shell.showItemInFolder(p));
  handle('files:copy-path', (p) => clipboard.writeText(p));
  handle('files:open-downloads', () => shell.openPath(app.getPath('downloads')));
  handle('files:open-home', () => shell.openPath(os.homedir()));
  handle('files:downloads', () => recentDownloads);

  handle('system:open-terminal', () => {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', 'powershell.exe'], { detached: true, stdio: 'ignore' }).unref();
      return 'powershell';
    }
    if (process.platform === 'darwin') {
      spawn('open', ['-a', 'Terminal'], { detached: true, stdio: 'ignore' }).unref();
      return 'Terminal';
    }
    const candidates = [
      ['gnome-terminal', []], ['kgx', []], ['konsole', []],
      ['xfce4-terminal', []], ['xterm', []],
    ];
    for (const [bin, args] of candidates) {
      const full = ['/usr/bin', '/usr/local/bin'].map((d) => path.join(d, bin)).find((p) => fs.existsSync(p));
      if (full) {
        spawn(full, args, { detached: true, stdio: 'ignore' }).unref();
        return bin;
      }
    }
    return null;
  });

  // ---- mic recorder save (panel records locally, user picks the file)
  handle('recording:save', async (arrayBuffer, suggestedName) => {
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.length > 200 * 1024 * 1024) throw new Error('Recording too large');
    const safeName = String(suggestedName || 'muse-voice.webm').replace(/[^\w.\- ]/g, '_');
    const result = await dialog.showSaveDialog(win, {
      title: 'Save voice recording',
      defaultPath: path.join(app.getPath('music') || app.getPath('documents'), safeName),
      filters: [{ name: 'Audio', extensions: ['webm', 'wav', 'ogg', 'm4a'] }],
    });
    if (result.canceled) return null;
    fs.writeFileSync(result.filePath, buffer);
    return result.filePath;
  });

  handle('system:notify-test', () => {
    if (Notification.isSupported()) {
      new Notification({
        title: 'Crewdesk',
        body: 'Notifications are working.',
        icon: iconPath,
      }).show();
      return true;
    }
    return false;
  });

  handle('system:clear-data', async () => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Clear Muse site data?',
      message: 'This signs you out of Muse and clears its cache and cookies.',
      buttons: ['Clear and sign out', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return false;
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    contentView.webContents.loadURL(HOME_URL);
    return true;
  });

  handle('bridge:state', () => bridgeState());
  handle('bridge:set-enabled', (enabled) => setBridgeEnabled(enabled));
  handle('bridge:pairing-code', async () => {
    if (!bridge?.listening) await setBridgeEnabled(true);
    return bridge.createPairingCode();
  });
  handle('bridge:revoke', () => {
    bridge?.revokeToken();
    settings.set('bridgeTokenHash', null);
    audit({ tool: 'pair', summary: 'token revoked', decision: 'allow', status: 'ok' });
    broadcast('bridge-state', bridgeState());
    return bridgeState();
  });
  handle('bridge:add-folder', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Approve a folder for the bridge',
      properties: ['openDirectory'],
    });
    if (result.canceled) return bridgeState();
    const folders = [...new Set([...(settings.get('bridgeFolders') || []), result.filePaths[0]])];
    settings.set('bridgeFolders', folders);
    broadcast('bridge-state', bridgeState());
    return bridgeState();
  });
  handle('bridge:remove-folder', (folder) => {
    settings.set('bridgeFolders', (settings.get('bridgeFolders') || []).filter((f) => f !== folder));
    broadcast('bridge-state', bridgeState());
    return bridgeState();
  });
  handle('bridge:audit', () => readAudit(50));
  handle('bridge:audit-clear', () => {
    try { fs.unlinkSync(auditLogPath()); } catch { /* already gone */ }
    broadcast('audit-changed', []);
    return [];
  });
  handle('bridge:kill', () => setBridgeEnabled(false));
  handle('bridge:set-full-allow', async (mode) => {
    if (!['off', 'session', 'always'].includes(mode)) throw new Error('invalid full-allow mode');
    if (mode !== 'off') {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        title: 'Enable Full-Allow (Tanvir mode)?',
        message: 'Muse will run bridge tools without asking each time.',
        detail: 'Commands, installs, files, screen, mic and input categories '
          + 'are all allowed. Guardrails that stay: destructive denylist, '
          + 'audit log, kill switch + Esc, and the OS sudo password prompt. '
          + (mode === 'session' ? 'This lasts until the app closes.' : 'This persists across restarts.'),
        buttons: ['Enable Full-Allow', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
      if (response !== 0) return bridgeState();
    }
    fullAllowSession = mode === 'session';
    settings.set('fullAllow', mode === 'always' ? 'always' : 'off');
    audit({ tool: 'full-allow', summary: `full-allow set to ${mode}`, decision: 'allow', status: 'ok' });
    broadcast('bridge-state', bridgeState());
    return bridgeState();
  });
  handle('team:list', () => getTeamStore().list());
  handle('team:add', (task) => {
    const added = getTeamStore().add(task);
    broadcast('team-changed', getTeamStore().list());
    return added;
  });
  handle('agents:status', () => agentsStatus());
  handle('skills:list', () => listSkills());
  handle('dashboard:status', async () => ({
    bridge: bridgeState(),
    gpu: await gpuStatus(),
    agents: await agentsStatus(),
    tasks: getTeamStore().list().slice(0, 10),
    localAi: await localAiStatus().catch(() => null),
    onboarded: Boolean(settings.get('onboarded')),
  }));
  handle('settings:onboarded', () => { settings.set('onboarded', true); return true; });

  handle('zoom:set', (level) => setZoom(level));
}

// -------------------------------------------------------------- tray/menu

function toggleWindow() {
  if (!win) return;
  if (win.isVisible() && win.isFocused()) win.hide();
  else { win.show(); win.focus(); }
}

function registerShortcut() {
  globalShortcut.unregisterAll();
  if (settings.get('globalShortcut')) {
    // May fail on Wayland (compositor policy) — that's fine, app still works.
    globalShortcut.register('CommandOrControl+Shift+M', toggleWindow);
  }
}

function createTray() {
  try {
    const image = nativeImage.createFromPath(iconPath).resize({ width: 22, height: 22 });
    tray = new Tray(image);
    tray.setToolTip('Crewdesk');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Show / hide Muse', click: toggleWindow },
      { label: 'Microphone test', click: () => { win.show(); setPanel(true, 'mic'); } },
      { label: 'Permissions', click: () => { win.show(); setPanel(true, 'permissions'); } },
      { label: 'Bridge panel', click: () => { win.show(); setPanel(true, 'bridge'); } },
      { label: 'Kill bridge (stop + kill commands)', click: () => setBridgeEnabled(false) },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('click', toggleWindow);
  } catch {
    tray = null; // No tray host (stock GNOME) — not fatal.
  }
}

function createMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'Open Downloads folder', click: () => shell.openPath(app.getPath('downloads')) },
        { label: 'Side panel', accelerator: 'CmdOrCtrl+Shift+P', click: () => setPanel(!panelOpen) },
        { type: 'separator' },
        { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => { quitting = true; app.quit(); } },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Reload Muse', accelerator: 'CmdOrCtrl+R', click: () => contentView.webContents.reload() },
        { label: 'Zoom in', accelerator: 'CmdOrCtrl+=', click: () => setZoom(settings.get('zoomLevel') + 0.5) },
        { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: () => setZoom(settings.get('zoomLevel') - 0.5) },
        { label: 'Reset zoom', accelerator: 'CmdOrCtrl+0', click: () => setZoom(0) },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Open muse.ai in browser', click: () => shell.openExternal(HOME_URL) },
        {
          label: 'About',
          click: () => dialog.showMessageBox(win, {
            type: 'info',
            title: 'About Crewdesk',
            message: `Crewdesk for Linux v${app.getVersion()}`,
            detail: 'An unofficial native shell for muse.ai with local '
              + 'permission management, microphone test/recorder, downloads '
              + 'and file access — all behind your explicit approval.',
            icon: nativeImage.createFromPath(iconPath),
          }),
        },
      ],
    },
  ]));
}

// ----------------------------------------------------------------- window

function createWindow() {
  const bounds = settings.get('windowBounds') || {};
  win = new BaseWindow({
    width: bounds.width || 1280,
    height: bounds.height || 860,
    x: bounds.x,
    y: bounds.y,
    minWidth: 900,
    minHeight: 600,
    title: 'Crewdesk',
    icon: iconPath,
    backgroundColor: '#101014',
    autoHideMenuBar: true,
  });

  const localPrefs = {
    preload: path.join(__dirname, 'preload.js'),
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
  };

  toolbarView = new WebContentsView({ webPreferences: localPrefs });
  panelView = new WebContentsView({ webPreferences: localPrefs });
  contentView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
      // No preload on purpose: the remote site gets zero local API surface.
    },
  });

  win.contentView.addChildView(contentView);
  win.contentView.addChildView(panelView);
  win.contentView.addChildView(toolbarView);

  if (SMOKE) {
    for (const [name, view] of [['toolbar', toolbarView], ['panel', panelView], ['content', contentView]]) {
      view.webContents.on('console-message', (e) => {
        console.log(`[smoke:${name}] ${e.level} ${e.message}`);
      });
    }
  }

  toolbarView.webContents.loadFile(path.join(__dirname, 'renderer', 'toolbar.html'));
  panelView.webContents.loadFile(path.join(__dirname, 'renderer', 'panel.html'));
  contentView.webContents.loadURL(HOME_URL);
  contentView.webContents.setZoomLevel(settings.get('zoomLevel') || 0);

  guardContentView();
  layout();
  win.on('resize', layout);

  let saveTimer = null;
  win.on('resize', () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => settings.set('windowBounds', win.getBounds()), 400);
  });
  win.on('move', () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => settings.set('windowBounds', win.getBounds()), 400);
  });

  win.on('close', (event) => {
    if (!quitting && settings.get('closeToTray') && tray) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => { win = null; });
}

app.on('second-instance', () => {
  if (win) { win.show(); win.focus(); }
});

app.whenReady().then(async () => {
  initStores();
  installPermissionHandlers();
  registerIpc();
  createWindow();
  createMenu();
  createTray();
  registerShortcut();
  if (settings.get('bridgeEnabled')) {
    setBridgeEnabled(true).catch((err) => console.error('bridge start failed', err));
  }

  if (SMOKE) {
    // Headless verification: wait for views, capture screenshots, report, exit.
    await new Promise((r) => setTimeout(r, 9000));
    const out = {
      title: contentView.webContents.getTitle(),
      url: contentView.webContents.getURL(),
      toolbarUrl: toolbarView.webContents.getURL(),
      panelUrl: panelView.webContents.getURL(),
      permissions: getPermissions(),
      settings: publicSettings(),
    };
    const dir = process.env.MUSE_DESKTOP_SMOKE_DIR || '/tmp';
    for (const [name, view] of [['toolbar', toolbarView], ['content', contentView], ['panel', panelView]]) {
      try {
        const image = await view.webContents.capturePage();
        fs.writeFileSync(path.join(dir, `smoke-${name}.png`), image.toPNG());
      } catch (err) {
        out[`${name}CaptureError`] = String(err);
      }
    }
    setPanel(true, 'mic');
    await new Promise((r) => setTimeout(r, 1500));
    try {
      out.panelIpc = await panelView.webContents.executeJavaScript(
        'window.desktop.permissions.get().then(r => ({defs: r.defs.length, mic: r.values.microphone}))'
        + '.catch(e => ({error: String(e)}))',
      );
      out.panelDom = await panelView.webContents.executeJavaScript(
        '({permRows: document.querySelectorAll(".perm-row").length,'
        + ' sys: document.getElementById("sysInfo").textContent.slice(0, 80),'
        + ' version: document.getElementById("appVersion").textContent})',
      );
    } catch (err) {
      out.panelIpcError = String(err);
    }
    try {
      const image = await panelView.webContents.capturePage();
      fs.writeFileSync(path.join(dir, 'smoke-panel-open.png'), image.toPNG());
    } catch (err) {
      out.panelOpenCaptureError = String(err);
    }
    if (process.env.MUSE_DESKTOP_SMOKE_BRIDGE === '1') {
      await setBridgeEnabled(true);
      const pairing = bridge.createPairingCode();
      fs.writeFileSync(path.join(dir, 'smoke-pairing.json'), JSON.stringify(pairing));
      out.bridge = bridgeState();
      // Stay up so the test script can call the bridge, then exit.
      await new Promise((r) => setTimeout(r, 25000));
      out.audit = readAudit(20);
    }
    fs.writeFileSync(path.join(dir, 'smoke-result.json'), JSON.stringify(out, null, 2));
    quitting = true;
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  quitting = true;
  globalShortcut.unregisterAll();
});
