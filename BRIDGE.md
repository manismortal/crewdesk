# Local Agent Bridge

The bridge lets Muse (running in the cloud) ask this app to do things
on your PC — run commands, install tools, read/write files in approved
folders, take screenshots, record your mic — **only** with your token,
your permission settings, and a full audit log.

## Security model

- **Off by default.** Enable it in Panel → Local Agent Bridge.
- **Localhost only** (`127.0.0.1:8765`). The bridge never binds a
  public interface. Muse reaches it through *your* tunnel (below).
- **Pairing**: the app shows a one-time code (10-minute expiry).
  Muse exchanges it for a 256-bit token; only the token's SHA-256
  hash is stored in the app. Revoke any time in the panel.
- **Per-category permissions** (Ask / Allow / Block): system info,
  commands, installs, files, screenshot, mic, input. "Ask" shows a
  native dialog with the exact command/request before anything runs.
- **Denylist** even when a category is Allow: `rm -rf /`, `mkfs`,
  `dd` to a disk, shutdown/reboot, partition tools, fork bombs, etc.
- **Approved folders**: file tools and command working directories
  are restricted to folders you approve (default `~/muse-tools`).
- **Installs**: apt goes through `pkexec` — the native GUI password
  prompt. Your sudo password is never seen or stored by the app.
  pip installs into `~/muse-tools/venv`, npm into `~/muse-tools/npm`.
- **Audit log**: every call (tool, summary, decision, exit status)
  is appended to the app's `audit-log.jsonl` and shown in the panel.
- **Kill switch**: panel button or tray menu — stops the bridge and
  kills any running command immediately.

## Pairing (first time)

1. Open Crewdesk → Panel → Local Agent Bridge → enable it.
2. Click **Generate pairing code**.
3. Give Muse the code in chat. Muse runs:
   `scripts/bridge-client.py pair <CODE> --url <tunnel-url>`
4. Approve the first tool call dialog on your PC. Done — the token
   persists until you revoke it.

## How Muse reaches your PC

The bridge is localhost-only, so Muse's cloud machine needs a tunnel
**you** control. Two supported options:

**Tailscale (recommended)** — install Tailscale on your PC and share
the device/node with Muse's machine, then Muse uses
`http://<your-pc-tailscale-ip>:8765`. Note: the bridge still only
listens on `127.0.0.1`, so expose it to the tailnet explicitly, e.g.
`tailscale serve --tcp 8765 tcp://127.0.0.1:8765` (tailnet-only,
never Funnel/public).

**SSH reverse tunnel** — from your PC:
`ssh -R 8765:127.0.0.1:8765 <muse-machine>` so Muse can call
`http://127.0.0.1:8765` on its side.

Never port-forward 8765 on your router or expose it to the internet.
The token + approvals are defense in depth, not a reason to publish it.

## Tools (v1)

| Tool | Category | Notes |
|---|---|---|
| `system_info` | system | OS/CPU/RAM/disk, GPU via `nvidia-smi` |
| `run_command` | commands | bash, streamed output, timeout ≤10 min, cwd in approved folders, denylist applies |
| `install_tool` | installs | `apt` (pkexec GUI prompt) / `pip` (venv) / `npm` (local prefix) |
| `file_read` / `file_write` / `file_list` | files | approved folders only, size caps |
| `screenshot` | screen | gnome-screenshot / grim / scrot / ImageMagick; returns base64 PNG |
| `mic_record` | mic | 1–60 s from your selected mic; returns base64 audio |
| `ui_tree` | screen | AT-SPI accessibility tree (name/role/bounds) |
| `display_info` | screen | monitors, scale factors, cursor, input backend |
| `input_session_start/stop` | input | scoped session (≤30 min, optional app allowlist, Esc kill) |
| `input_batch` | input | click/type/key/scroll/wait sequence + verification screenshot |
| `input_click/type/key/scroll` | input | single actions inside a session |

API: `GET /health`, `POST /pair`, `GET /tools`,
`POST /tools/:name` with `Authorization: Bearer <token>`.
`run_command`/`install_tool` stream NDJSON lines
(`{"type":"stdout"|"stderr","data":...}` then `{"type":"exit","code":n}`).

## Wayland limits (honest)

- **Screenshot**: portal-based capture requires an interactive picker
  per request. v1 uses `gnome-screenshot`/`grim` when installed
  (works on X11 and some Wayland setups); if none works you get a
  clear error, not a fake image.
- **Mouse/keyboard**: see INPUT.md. v1.2 ships sessions, batching,
  verification, takeover detection and xdotool (X11) / ydotool-uinput
  (Wayland fallback) backends; portal RemoteDesktop + libei is the
  v2 primary. Missing backend = clear error, never faked.
- **Global shortcut / tray** may need GNOME extensions on Wayland.
