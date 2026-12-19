# Crewdesk — Cross-Platform Local Agent Bridge

A native Ubuntu/Linux desktop app for [muse.ai](https://muse.ai) —
built because there is no official Linux app. It wraps Muse in a real
desktop window and adds the local-machine powers a browser tab can't
manage well:

- **Permission manager** — microphone, camera, notifications, screen
  sharing, clipboard, location, USB/HID/serial. Each one: *Ask me /
  Allow / Block*. Only `muse.ai` may even ask; every other site is
  blocked automatically.
- **Microphone test & recorder** — pick your good PC mic, watch the
  live level meter, record a voiceover, play it back, save it as a
  file, then attach it in Muse.
- **Local files** — native file picker, open/reveal files, Downloads
  and Home shortcuts, open a terminal.
- **Downloads** — saved to `~/Downloads` (or ask each time), progress
  in the taskbar, notification when done, click to reveal.
- **Local Agent Bridge** — Muse can run commands, install tools,
  manage files in approved folders, screenshot and record your mic on
  this PC, behind pairing-token auth, per-category Ask/Allow/Block
  approvals, a destructive-command denylist, audit log and kill
  switch. Off by default, localhost only. See [BRIDGE.md](BRIDGE.md), [INPUT.md](INPUT.md), [TEAM.md](TEAM.md), [MCP.md](MCP.md), [PRODUCT.md](PRODUCT.md), [SAAS-FEASIBILITY.md](SAAS-FEASIBILITY.md), [PLATFORMS.md](PLATFORMS.md), [RUST.md](RUST.md).
- **Desktop integration** — tray icon, `Ctrl+Shift+M` show/hide,
  start-on-login, window size/position remembered, zoom, spellcheck,
  single-instance, external links open in your real browser.

## Install (Ubuntu)

**Option A — .deb (recommended):**

```bash
sudo apt install ./crewdesk_1.6.0_amd64.deb
```

Then launch **Crewdesk** from the app grid and sign in with your
normal Muse account.

**Option B — AppImage (no install):**

```bash
chmod +x Muse-Desktop-1.6.0.AppImage
./Muse-Desktop-1.6.0.AppImage
```

## First run

1. Sign in to Muse inside the app (same account as the web).
2. Click **Mic** in the top bar → **Test mic** → speak. If the level
   moves, your mic works. Use the dropdown to pick the right device.
3. In a Muse voice chat / voice note, Muse will ask for microphone
   permission — choose **Always allow** so it never asks again.
   Change your mind any time in **Panel → Permissions**.

## Security model (read this)

- The muse.ai page runs **sandboxed with no Node.js and no local
  API access**. The toolbar/panel are separate local views; the web
  page cannot call them.
- Muse (the cloud agent) does **not** get silent access to your PC,
  files, or microphone through this app. Web access happens only
  when *you* grant a permission prompt or pick a file yourself.
  The optional Local Agent Bridge is off by default and every tool
  call is token-authenticated, categorized, approved per your
  settings, audit-logged, and kill-switchable — see BRIDGE.md.
- Sign-in happens on muse.ai / Google / Meta pages inside the app;
  the app never sees or stores your password. Session cookies live in
  `~/.config/crewdesk/` like any Electron app.
  **Panel → Clear site data / sign out** wipes them.
- This is an unofficial personal build, not a Meta product.

## Build from source

```bash
npm install
npm test          # permission-policy unit tests
npm start         # run in dev mode
npm run dist      # build AppImage + .deb into dist/
```

Requires Node 20+. Icon: `npm run icon` (Pillow).

## Known limits

- `Ctrl+Shift+M` global shortcut may not register on Wayland
  (compositor policy) — the app still works, use the tray/dock.
- Stock GNOME hides tray icons without an extension; enable
  "Close to tray" only if you can see the tray.
- Screen sharing uses the PipeWire portal picker on Wayland.


## Platforms

Linux, Windows and macOS, x64 + ARM64 (see PLATFORMS.md for the
feature matrix and signing notes). CI builds native packages for
every platform; Windows/macOS binaries come from GitHub Actions
releases.


## Rust / Tauri

Migration in progress: Rust bridge core (634KB binary, cargo-tested)
+ Tauri 2 shell reusing this UI. Electron remains the working
fallback until parity. See RUST.md.


## License

Crewdesk is free software under the **GNU AGPL-3.0** (see LICENSE).
Crewdesk is an independent open-source companion that works with
Muse and other AI agents — it is not a Meta product and is not
affiliated with Meta. Contributors: see CLA.md.
