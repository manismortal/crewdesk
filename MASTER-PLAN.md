# Master Plan — Local Agent Bridge Desktop App

Consolidated 2026-12-18 night from Tanvir's direction. This is the
single product plan; other docs (BRIDGE, INPUT, TEAM, MCP, PRODUCT,
PLATFORMS, RUST, SAAS-FEASIBILITY) detail each part.

## Vision

The app is **Muse's door into the user's PC**. Main window = Muse's
native chat itself (muse.ai — login once; conversations, memory,
goals, files, voice all sync; never a rebuilt/fake chat client).
Beside it, a trusted bridge panel: PC/GPU status, agent team,
overnight queue, kill switch. Everything else is done through the
GUI — terminal complexity hidden, every bridge action visible
(activity feed, progress, logs), no silent magic. Through this app
Muse gives the user every kind of support: installs tools, runs
jobs, downloads, browses, records, trains local AI, coordinates a
coding-agent team, works overnight.

Reference user: Tanvir — Bengali creator, RTX 3060 12GB, two YouTube
channels + Facebook Page, clipping income goal $500-600/mo, own-voice
recording workflow, new Linux user. If it works for him without a
terminal, it works for the market.

## Competitor wedge

| Competitor | What they do | Gap we take |
|---|---|---|
| OpenAI Skydive | Computer use in ChatGPT app, macOS only, Pro-gated | Linux/Windows, any agent, self-host |
| Anthropic Claude Duet | Cloud agent + Mac computer use, bundled in plans | Local GPU, agent team, overnight queue |
| Open Interpreter | Terminal agent, desktop freemium | GUI-first, team orchestration, bridge API/MCP |
| Screenpipe | Local screen memory via MCP, went commercial | Open source AGPL, action not just memory |
| Tailscale | E2E tunnel, free personal | We sell convenience relay + team/overnight, not VPN |
| Indie agent docks | Multi-agent supervision, filling fast | Linux-first + local AI + creator workflows |

Wedge: **Linux-first, agent-agnostic team (Pi/Codex/Claude/
Antigravity/own scripts), local GPU/local-AI tooling, self-hosting,
reaching your own machine from anywhere.** Detail: SAAS-FEASIBILITY.md.

## Architecture

- **Shell**: Tauri 2 (Rust + system webview), cross-platform
  Linux/Windows/macOS x64+ARM, small binaries (bridge core 634KB
  measured; app target 5-15MB vs Electron 97-121MB). Electron v1.5
  remains working fallback until Tauri parity.
- **Native chat webview**: muse.ai, sandboxed, **no capability =
  no IPC**. It can never touch the PC directly.
- **Panel webview**: trusted local UI, capability file, bridge
  commands only.
- **Bridge core (Rust crate)**: pairing (10-min code), token auth
  (SHA-256 hash only, constant-time), per-category Ask/Allow/Block,
  Full-Allow opt-in, destructive denylist, audit log (JSONL),
  kill switch, localhost-only HTTP tool API + MCP endpoint.
  Remote access via user's Tailscale/SSH today; paid E2E relay later.
- **Tools**: system/GPU, commands (bash/PowerShell), installs
  (apt-pkexec/winget/brew/pip/npm), files (approved folders),
  downloads (resume+checksum+progress), screenshot, input sessions
  (portal+libei primary, uinput/ydotool fallback, xdotool X11;
  SendInput/UIA Windows; Accessibility macOS), AT-SPI/UIA element
  targeting + verification screenshot + human-takeover pause,
  mic/camera, browser automation (Playwright dedicated profile),
  local AI (Ollama/llama.cpp/ComfyUI detect+infer, LoRA/training
  jobs with logs+GPU stats), MCP server+client, skills folder.
- **Agent team**: CLI detection + headless runner, per-agent git
  worktree/branch, task board, Muse coordinates and reviews diffs
  before merge. Each CLI keeps its own login; no key passing.
- **Overnight**: queue split needs-PC vs Muse-cloud; PC tasks run
  when bridge connects under Full-Allow; cloud tasks run on Muse's
  machine; morning report in chat + `~/muse-tools/reports/`.

## GUI screen map (demo: ~/workspace/demo/app-ui/)

1. **Native chat** (center) + right panel: Your PC (GPU/VRAM),
   Agent team, Overnight queue, Kill switch, Bridge/Full-Allow
   indicators. (`native-chat.png`, `demo.gif`)
2. **Dashboard**: bridge/GPU/agents/tasks/local-AI/downloads cards,
   activity feed (every bridge action visible).
3. **Agents**: team board, add/assign tasks, agent status, diffs.
4. **Tools & Local AI**: Ollama/ComfyUI/llama.cpp, models, jobs,
   skills, downloads with progress.
5. **Permissions**: web + bridge categories Ask/Allow/Block,
   Full-Allow toggle with warning, approved folders, audit log.
6. **Settings/Pairing**: bridge on/off, pairing code, revoke,
   autostart, onboarding wizard (pair → friction level → first tools).

## Security model (non-negotiable)

Full-Allow removes per-action dialogs, never these: destructive
denylist, full audit log, tray/panel kill switch + Esc, visible
activity/controlling indicators, sudo only via OS prompt (pkexec/
UAC), localhost-only bridge, token hash-only storage, approved-folder
scoping, input sessions with app allowlist + takeover pause.
Never store/bypass passwords; never pass API keys between agents;
never expose bridge publicly.

## Roadmap

- **v1.x Electron (done)**: shell, permissions, bridge, input,
  Full-Allow, MCP, team, overnight queue, dashboard, downloads,
  local AI, cross-platform config + CI. Linux x64/arm64 built.
- **v2 Rust/Tauri parity**: bridge core ✅, native-chat layout ✅
  code, GUI screens per demo, approval dialogs, mic/files/downloads/
  team/local-AI shell commands, CI binaries all platforms,
  portal+libei input, overnight scheduler + morning push.
- **v3 Product**: brand name, AGPL license switch, landing page +
  waitlist (validate demand), GitHub public launch, AT-SPI targeting.
- **v4 SaaS**: hosted E2E relay, accounts, multi-device, team
  dashboard, overnight cloud queue, Paddle billing (BD), Relay ~$9 /
  Team ~$15 per seat, signing certs from revenue.

## SaaS path

Open-core: local app+bridge AGPL open source (trust is the product);
paid hosted relay/team/overnight. Validate with waitlist before
backend. Honest math in SAAS-FEASIBILITY.md: niche dev/creator tool,
hundreds-thousands of paying users is a good outcome; giants bundle
computer use, so charge for Linux+team+local-GPU+self-host+anywhere.

## Open decisions for Tanvir (morning report)

1. ~~Brand name~~ **Decided 2026-12-19: Crewdesk.**
2. **GitHub repo**: create empty public `crewdesk` +
   select it in Muse GitHub App → Muse pushes, CI builds all
   platforms. (Integration cannot create repos — 403.)
3. ~~License~~ **Decided 2026-12-19: AGPL-3.0** (applied, CLA.md).
4. Later: Paddle account, signing certificates, domain.
