# Cross-Platform Support

Linux, Windows, macOS — x64 and ARM64. One codebase (Electron);
CI builds each platform on native GitHub runners and attaches all
artifacts to the release. Windows/macOS binaries come from CI after
the repo is pushed; they cannot be honestly built on a Linux VM.

## Artifacts

| Platform | Artifacts | Install |
|---|---|---|
| Linux x64/arm64 | `.deb`, AppImage | `sudo apt install ./<file>.deb` or `chmod +x` AppImage |
| Windows x64/arm64 | NSIS installer `.exe`, portable `.exe` | Run installer / portable exe |
| macOS Intel/Apple Silicon | `.dmg`, `.zip` | Open dmg, drag to Applications |

## What works where

| Feature | Linux | Windows | macOS |
|---|---|---|---|
| Muse window, permissions, mic, files, tray | ✅ | ✅ | ✅ |
| Bridge (commands/files/downloads/MCP/team) | ✅ bash | ✅ PowerShell | ✅ bash |
| Install tools | apt via pkexec + pip/npm | winget + pip/npm | brew + pip/npm |
| Screenshot | portal tools/grim/scrot | PowerShell/.NET | screencapture |
| Input automation | xdotool (X11), ydotool fallback; portal+libei v2 | SendInput/UIA planned | Accessibility/AppleScript planned |
| UI tree | AT-SPI | UIA planned | Accessibility planned |
| GPU status | nvidia-smi | nvidia-smi | Apple Silicon unified memory (no nvidia-smi) |
| Local AI (Ollama/ComfyUI) | ✅ | ✅ | ✅ (Metal) |
| Autostart | .desktop file | login item | login item |
| Tools folder | `~/muse-tools` | `%USERPROFILE%\muse-tools` | `~/muse-tools` |

## Signing reality

- **Windows**: unsigned builds trigger SmartScreen ("More info → Run
  anyway"). Proper fix: OV/EV code-signing certificate (~$200-400/yr)
  or Microsoft Store distribution. Do this when SaaS revenue starts.
- **macOS**: Gatekeeper blocks unsigned apps (right-click → Open
  works for personal use). Distribution needs Apple Developer Program
  ($99/yr) + Developer ID signing + notarization. Apple Silicon
  requires at least ad-hoc signing to run locally; electron-builder
  ad-hoc signs when no identity is configured (`identity: null`).
- **Linux**: no signing gate; .deb/AppImage run as-is.

## CI

`.github/workflows/release.yml`: matrix ubuntu-24.04 / windows-2022 /
macos-14, tests on each, native packaging, release assets on `v*`
tags. Green CI matrix is the verification for non-Linux platforms.
