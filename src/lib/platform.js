'use strict';

/**
 * Platform abstraction: Linux / Windows / macOS, x64 + arm64.
 * Pure functions (platform injectable) so they are unit-tested on Linux
 * while describing behaviour on every OS. See PLATFORMS.md.
 */

const os = require('node:os');
const path = require('node:path');

function currentPlatform(platform = process.platform, arch = process.arch) {
  const osName = { linux: 'linux', win32: 'windows', darwin: 'macos' }[platform] || platform;
  return { os: osName, arch, isLinux: osName === 'linux', isWindows: osName === 'windows', isMac: osName === 'macos' };
}

function toolsDir(home = os.homedir()) {
  return path.join(home, 'muse-tools');
}

/** Shell used by run_command / agent jobs. */
function shellCommand(command, platform = process.platform) {
  if (platform === 'win32') {
    return { bin: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', command] };
  }
  return { bin: '/bin/bash', args: ['-lc', command] };
}

/**
 * Install command for a manager on this OS. Returns null when the
 * manager does not exist here (caller errors honestly).
 * apt -> pkexec GUI prompt (Linux); winget (Windows); brew (macOS);
 * pip -> venv in muse-tools; npm -> local prefix. No sudo password
 * is ever stored: OS prompts handle elevation.
 */
function installCommand(manager, packages, { platform = process.platform, tools = toolsDir() } = {}) {
  const p = currentPlatform(platform).os;
  switch (manager) {
    case 'apt':
      return p === 'linux' ? { bin: 'pkexec', args: ['apt-get', 'install', '-y', ...packages] } : null;
    case 'winget':
      return p === 'windows'
        ? { bin: 'winget', args: ['install', '--accept-source-agreements', '--accept-package-agreements', ...packages] }
        : null;
    case 'brew':
      return p === 'macos' ? { bin: 'brew', args: ['install', ...packages] } : null;
    case 'pip': {
      const pip = p === 'windows'
        ? path.join(tools, 'venv', 'Scripts', 'pip.exe')
        : path.join(tools, 'venv', 'bin', 'pip');
      return { bin: pip, args: ['install', ...packages], venv: path.join(tools, 'venv') };
    }
    case 'npm':
      return { bin: p === 'windows' ? 'npm.cmd' : 'npm', args: ['install', '--prefix', path.join(tools, 'npm'), ...packages] };
    default:
      return null;
  }
}

function managersFor(platform = process.platform) {
  const p = currentPlatform(platform).os;
  const system = { linux: 'apt', windows: 'winget', macos: 'brew' }[p];
  return [system, 'pip', 'npm'].filter(Boolean);
}

/** Screenshot command candidates per OS (first available wins). */
function screenshotCandidates(file, platform = process.platform) {
  const p = currentPlatform(platform).os;
  if (p === 'macos') return [['screencapture', ['-x', file]]];
  if (p === 'windows') {
    const ps = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; `
      + `$b=[System.Windows.Forms.SystemInformation]::VirtualScreen; `
      + `$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; `
      + `$g=[System.Drawing.Graphics]::FromImage($bmp); `
      + `$g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); `
      + `$bmp.Save('${file.replace(/'/g, "''")}')`;
    return [['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]]];
  }
  return [
    ['gnome-screenshot', ['-f', file]],
    ['grim', [file]],
    ['scrot', [file]],
    ['import', ['-window', 'root', file]],
  ];
}

/** Input automation backend roadmap per OS (honest status). */
function inputRoadmap(platform = process.platform) {
  const p = currentPlatform(platform).os;
  if (p === 'windows') return 'SendInput + UI Automation (planned); xdotool/ydotool do not apply';
  if (p === 'macos') return 'Accessibility API + AppleScript/System Events (planned, needs Accessibility permission)';
  return 'Portal RemoteDesktop + libei (v2 primary), ydotool/uinput fallback, xdotool on X11';
}

function gpuNote(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin' && arch === 'arm64') {
    return 'Apple Silicon: unified memory GPU, nvidia-smi unavailable; use Activity Monitor / powermetrics';
  }
  return 'nvidia-smi when an NVIDIA GPU + driver are present';
}

module.exports = {
  currentPlatform,
  toolsDir,
  shellCommand,
  installCommand,
  managersFor,
  screenshotCandidates,
  inputRoadmap,
  gpuNote,
};
