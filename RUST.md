# Rust / Tauri 2 Migration

Trendy and right: Rust backend + system webview instead of bundled
Chromium. Electron stays as the working fallback (v1.5.0) until
Tauri reaches parity on a real desktop.

## Why

- **Size**: Electron .deb 97MB / AppImage 121MB. Rust bridge core
  binary measured locally: **634KB**. Tauri full app typically
  5-15MB (system webview, no bundled Chromium).
- **Safety**: the security-critical bridge (auth, denylist, audit)
  is memory-safe Rust, no GC pauses, small attack surface.
- **Performance/RAM**: native process, tokio-style threading model
  (tiny_http threaded server in core), far lower idle RAM.
- **Cross-platform**: Tauri bundler + GitHub Actions matrix for
  Linux/Windows/macOS x64+ARM (`.github/workflows/tauri.yml`).

## Layout

- `crates/bridge-core/` — pure Rust bridge: pairing, token hash auth,
  per-category permissions, Full-Allow, denylist, audit log,
  localhost HTTP tool API + MCP endpoint, core tools
  (system_info, gpu_status, run_command, install_tool, file_*).
  Standalone daemon: `cargo run --release -- --full-allow`.
- `src-tauri/` — Tauri 2 shell. **UI target (Tanvir 2026-12-18):
  main window is Muse's native chat itself** — full muse.ai (his
  login, same conversations/memory/voice/files) as primary surface,
  trusted bridge/dashboard/agent-team panel beside it (400px, chat
  flexes on resize). Demo: `~/workspace/demo/app-ui/native-chat.png`
  + dashboard/agents/tools/permissions screens + demo.gif. Chat is
  never a fake/rebuilt client. Multi-webview via Tauri `unstable`
  feature; "muse" webview has **no capability = no IPC**, "panel"
  webview holds the capability file. Tray + kill switch,
  Ctrl+Shift+M, autostart/dialog/notification plugins, bridge
  server thread.
- `ui-tauri/` — existing HTML/CSS/JS panel reused via
  `scripts/prepare-tauri-ui.js` + `scripts/tauri-shim.js`
  (`window.desktop.*` → Tauri `invoke()`).
- GUI-only tools (screenshot, mic, input, team board, local AI jobs)
  delegate from bridge-core to the shell, same split as Electron.

## Parity checklist

| Feature | Electron v1.5 | Rust/Tauri |
|---|---|---|
| Bridge pairing/token/denylist/audit | ✅ | ✅ compiled + live-tested |
| Tool API + MCP endpoint | ✅ | ✅ core tools; GUI tools delegate |
| Full-Allow guardrails | ✅ | ✅ core-enforced |
| muse.ai sandboxed webview | ✅ | ✅ code (no capability); verify on desktop |
| Tray + kill switch, Ctrl+Shift+M | ✅ | ✅ code |
| Permission manager UI | ✅ | UI reused; Rust commands pending |
| Mic test/recorder, file picker | ✅ | shim stubs (honest errors) |
| Downloads, team board, local AI | ✅ | pending shell commands |
| Packages all platforms | Linux built, rest CI | CI matrix ready |

## Verified vs not

- ✅ `cargo test`: 10/10 (policy, auth, pairing, denylist-under-
  Full-Allow, folder scoping, audit).
- ✅ Live daemon: pairing, run_command, denylist block, health.
- ✅ Binary size: 634KB bridge core.
- ❌ Tauri GUI binary **not compiled on Muse's VM** (no WebKitGTK
  dev libraries, no sudo). It builds in CI on native runners and
  on Tanvir's PC with the deps below. Not claiming otherwise.

## Build from source

```bash
# Linux deps (Ubuntu/Debian)
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev \
  libayatana-appindicator3-dev librsvg2-dev patchelf
# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
# Bridge core only
cargo test --manifest-path crates/bridge-core/Cargo.toml
cargo build --release --manifest-path crates/bridge-core/Cargo.toml
# Full app (needs tauri-cli)
cargo install tauri-cli --version "^2"
cargo tauri build
```

Windows: WebView2 (preinstalled on Win11) + MSVC build tools.
macOS: Xcode CLT; signing/notarization as in PLATFORMS.md.
