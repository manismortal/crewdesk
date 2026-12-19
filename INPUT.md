# Mouse / Keyboard Control — Research & Design

Goal: Muse can operate Tanvir's Ubuntu desktop reliably and safely —
clicking, typing, verifying — with Tanvir always able to take over.
This is the bridge to using his RTX 3060 PC for income work
(ComfyUI, voice tools, rendering) without him babysitting every step.

## The correct Linux stack

| Layer | Technology | Notes |
|---|---|---|
| Screen capture | XDG Desktop Portal **ScreenCast** + PipeWire | The sanctioned Wayland path. Portal shows a picker; `restore_token` persists consent. |
| Input injection (primary) | XDG Desktop Portal **RemoteDesktop** → `ConnectToEIS` → **libei** sender | GNOME/KDE/COSMIC offer this. Permission dialog + restore token. `python-libei` on PyPI (ctypes, no build) makes a Python helper feasible. |
| Input fallback | `/dev/uinput` virtual device (`ydotool`) | Works everywhere incl. wlroots. Needs udev rule/group permission — setup wizard explains, never silently chmod. |
| wlroots (Hyprland/Sway, Omarchy) | virtual-pointer / virtual-keyboard protocols | Later phase (v4). |
| X11 | `xdotool` | Only when session is actually X11; detect and report honestly. |

Session detection: `XDG_SESSION_TYPE`, `WAYLAND_DISPLAY`, `DISPLAY`.
The app reports which backend it will use and errors clearly when
none is available — it never fakes input working.

## What makes agent control reliable (not just possible)

1. **Screenshot + region crop + coordinate mapping** — multi-monitor
   bounds and scale factor are returned with every screenshot so
   clicks land where Muse thinks they will. Region crop zooms into
   small UI before clicking.
2. **AT-SPI accessibility tree** (`ui_tree` tool) — element
   name/role/bounds from the desktop accessibility bus. Clicking by
   element beats raw coordinates wherever apps expose a tree.
   Helper: `src/helpers/atspi-dump.py` (needs `python3-pyatspi`,
   installable via the bridge `install_tool` apt path).
3. **Action batching with verification** (`input_batch`) — a sequence
   of click/type/key/scroll/wait, then an automatic screenshot so
   Muse verifies the result before the next step.
4. **Human-takeover detection** — if the physical pointer moves away
   from where automation put it during a batch, automation pauses
   and reports. **Esc** during a session is a global kill switch
   (stops session + bridge). Best-effort on Wayland, documented.
5. **Session scoping** — input requires an explicit session
   (`input_session_start`, max 30 min, default 10), optional per-app
   allowlist (checked via active-window title where the platform
   exposes it; unknown window + allowlist = blocked), visible
   "Muse is controlling" indicator in tray + panel, and the
   `bridge-input` permission category (default **Block**).
6. **Macros (later)** — record Tanvir doing a task once, replay with
   parameters.

## Roadmap

- **v1 (done)**: commands / files / installs / screenshot / mic.
- **v1.2 (this release)**: input session + batching + verification,
  screenshot crop/coordinate mapping, `ui_tree`, backends:
  xdotool (X11) and ydotool/uinput (Wayland fallback), Esc kill,
  takeover detection, indicator. Portal+libei designed, not yet wired.
- **v2**: Portal ScreenCast + RemoteDesktop/libei as primary backend
  with restore-token persistence; setup wizard for uinput udev rule.
- **v3**: AT-SPI element targeting (`click_element` by name/role)
  + verification loop hardening.
- **v4**: macros, Omarchy/Hyprland wlroots protocols.

## Safety defaults

- `bridge-input` permission defaults to **Block**; Tanvir sets Ask/Allow.
- No session = no input, even if category is Allow.
- Session expiry, Esc kill, tray/panel indicator, full audit log
  (tool, action summary, decision, status) for every input call.
- Typing passwords via automation is discouraged: use pkexec GUI
  prompts and the app's own credential flows instead.
