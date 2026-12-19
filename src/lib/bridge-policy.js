'use strict';

/**
 * Local Agent Bridge policy — pure logic, unit-tested with plain Node.
 *
 * The bridge lets Muse (cloud) ask this app to do things on Tanvir's PC.
 * Every call is authenticated (bearer token), categorized, approved per
 * the permission manager, audit-logged, and subject to a destructive
 * command denylist that applies even when a category is set to Allow.
 */

const crypto = require('node:crypto');
const path = require('node:path');

const BRIDGE_CATEGORIES = [
  { key: 'bridge-system', label: 'Bridge: system info', description: 'OS, CPU, RAM, GPU, disk queries from Muse', default: 'ask' },
  { key: 'bridge-commands', label: 'Bridge: run commands', description: 'Shell commands Muse asks to run on this PC', default: 'ask' },
  { key: 'bridge-installs', label: 'Bridge: install tools', description: 'apt (GUI password) / pip / npm installs', default: 'ask' },
  { key: 'bridge-files', label: 'Bridge: files', description: 'Read/write/list inside approved folders only', default: 'ask' },
  { key: 'bridge-screen', label: 'Bridge: screenshot', description: 'Capture this screen for Muse', default: 'ask' },
  { key: 'bridge-mic', label: 'Bridge: microphone record', description: 'Record a short clip from your mic', default: 'ask' },
  { key: 'bridge-agents', label: 'Bridge: coding agents', description: 'Run Pi/Codex/Claude/Antigravity CLIs on this PC', default: 'ask' },
  { key: 'bridge-mcp', label: 'Bridge: MCP servers', description: 'Call tools on local MCP servers you installed', default: 'ask' },
  { key: 'bridge-browser', label: 'Bridge: browser automation', description: 'Playwright browser with its own profile', default: 'ask' },
  { key: 'bridge-downloads', label: 'Bridge: downloads', description: 'Download files from URLs into approved folders', default: 'ask' },
  { key: 'bridge-local-ai', label: 'Bridge: local AI', description: 'Ollama/ComfyUI inference and training jobs on your GPU', default: 'ask' },
  { key: 'bridge-input', label: 'Bridge: mouse/keyboard', description: 'Mouse/keyboard sessions (see INPUT.md)', default: 'deny' },
];

const TOOL_CATEGORIES = {
  system_info: 'bridge-system',
  run_command: 'bridge-commands',
  install_tool: 'bridge-installs',
  file_read: 'bridge-files',
  file_write: 'bridge-files',
  file_list: 'bridge-files',
  screenshot: 'bridge-screen',
  ui_tree: 'bridge-screen',
  display_info: 'bridge-screen',
  mic_record: 'bridge-mic',
  input_click: 'bridge-input',
  input_type: 'bridge-input',
  input_key: 'bridge-input',
  input_scroll: 'bridge-input',
  input_batch: 'bridge-input',
  input_session_start: 'bridge-input',
  input_session_stop: 'bridge-input',
  agents_status: 'bridge-agents',
  agent_run: 'bridge-agents',
  team_add: 'bridge-agents',
  team_list: 'bridge-system',
  team_update: 'bridge-agents',
  team_run: 'bridge-agents',
  overnight_report: 'bridge-system',
  skills_list: 'bridge-system',
  skills_load: 'bridge-system',
  mcp_list_servers: 'bridge-mcp',
  mcp_list_tools: 'bridge-mcp',
  mcp_call: 'bridge-mcp',
  browser_task: 'bridge-browser',
  download_file: 'bridge-downloads',
  gpu_status: 'bridge-system',
  local_ai_status: 'bridge-local-ai',
  local_ai_infer: 'bridge-local-ai',
  local_ai_job_start: 'bridge-local-ai',
  local_ai_job_stop: 'bridge-local-ai',
  local_ai_jobs: 'bridge-local-ai',
};

/** Destructive patterns blocked even when commands category = Allow. */
const DENYLIST = [
  { re: /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\s+(\/|~|\$HOME|\/\*|~\/\*)\s*($|[;&|])/, why: 'recursive delete of root/home' },
  { re: /\bmkfs(\.\w+)?\b/, why: 'filesystem format' },
  { re: /\bdd\b[^|;&]*\bof=\/dev\//, why: 'raw disk write' },
  { re: />\s*\/dev\/(sd|nvme|hd|vd)/, why: 'raw disk overwrite' },
  { re: /\b(shutdown|reboot|poweroff|halt)\b/, why: 'power control' },
  { re: /\bwipefs\b|\bfdisk\b|\bparted\b|\bsgdisk\b/, why: 'partition table change' },
  { re: /cryptsetup\s+luksFormat/, why: 'disk encryption format' },
  { re: /:\(\)\s*\{\s*:\|:&\s*\}\s*;/, why: 'fork bomb' },
  { re: /\bchmod\s+-R\s+777\s+\//, why: 'recursive world-writable root' },
  { re: /\bchown\s+-R\s+\S+\s+\/\s*($|[;&|])/, why: 'recursive chown of root' },
  { re: /\bmv\s+\/\S*\s+\/dev\/null/, why: 'moving system files to /dev/null' },
  { re: /\binit\s+[06]\b/, why: 'runlevel power control' },
];

function checkCommand(command) {
  if (typeof command !== 'string' || !command.trim()) {
    return { allowed: false, why: 'empty command' };
  }
  for (const { re, why } of DENYLIST) {
    if (re.test(command)) return { allowed: false, why };
  }
  return { allowed: true };
}

/** True when target is inside one of the approved folders (no symlink games
 *  at this layer — callers realpath first when the file exists). */
function isPathApproved(target, approvedFolders) {
  if (!target || !Array.isArray(approvedFolders)) return false;
  const resolved = path.resolve(target);
  return approvedFolders.some((folder) => {
    const base = path.resolve(folder);
    return resolved === base || resolved.startsWith(base + path.sep);
  });
}

const PACKAGE_RE = /^[@a-zA-Z0-9][@a-zA-Z0-9._\-/]*([<>=!~]=?[a-zA-Z0-9._\-+*]+)?$/;

function validatePackages(packages) {
  if (!Array.isArray(packages) || packages.length === 0 || packages.length > 20) {
    return { ok: false, why: 'packages must be a list of 1-20 names' };
  }
  for (const pkg of packages) {
    if (typeof pkg !== 'string' || !PACKAGE_RE.test(pkg) || pkg.includes('..')) {
      return { ok: false, why: `invalid package name: ${pkg}` };
    }
  }
  return { ok: true };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function tokenMatches(token, storedHash) {
  if (!token || !storedHash) return false;
  const a = Buffer.from(hashToken(token));
  const b = Buffer.from(storedHash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

/** Human-friendly one-time pairing code, e.g. K7QX-4M2P. */
function generatePairingCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const pick = () => alphabet[crypto.randomInt(alphabet.length)];
  return `${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}

function summarizeArgs(tool, args = {}) {
  switch (tool) {
    case 'run_command': return String(args.command || '').slice(0, 200);
    case 'install_tool': return `${args.manager}: ${(args.packages || []).join(', ')}`.slice(0, 200);
    case 'file_read':
    case 'file_write':
    case 'file_list': return String(args.path || '').slice(0, 200);
    case 'mic_record': return `${args.seconds || 5}s`;
    case 'input_click': return `(${args.x}, ${args.y})`;
    case 'input_type': return `${String(args.text || '').length} chars`;
    case 'input_key': return String(args.key || '').slice(0, 50);
    case 'input_batch': return `${(args.actions || []).length} actions`;
    case 'input_session_start': return `${args.minutes || 10} min session`;
    case 'agent_run': return `${args.agent}: ${String(args.prompt || '').slice(0, 120)}`;
    case 'team_add': return `[${args.assignee || 'Muse'}] ${String(args.title || '').slice(0, 120)}`;
    case 'mcp_call': return `${args.server}/${args.tool}`;
    case 'browser_task': return String(args.url || '').slice(0, 160);
    case 'download_file': return String(args.url || '').slice(0, 160);
    case 'local_ai_infer': return `${args.model}: ${String(args.prompt || '').slice(0, 80)}`;
    case 'local_ai_job_start': return String(args.command || '').slice(0, 160);
    default: return '';
  }
}

module.exports = {
  BRIDGE_CATEGORIES,
  TOOL_CATEGORIES,
  DENYLIST,
  checkCommand,
  isPathApproved,
  validatePackages,
  hashToken,
  tokenMatches,
  generateToken,
  generatePairingCode,
  summarizeArgs,
};
