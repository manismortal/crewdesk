# Agent Team, Full-Allow & Overnight Mode

Tanvir's direction: minimal friction, Muse + coding-agent team working
around the clock toward income goals, control via audit log + kill
switch instead of per-action approvals.

## Full-Allow ("Tanvir mode") — implemented v1.3

One master toggle in Panel → Agent team: **Off / Until app closes /
Always**, with a warning dialog on enable. When on, all bridge
categories (commands, installs, files, screen, mic, input, agents,
MCP, browser) are allowed without dialogs.

Non-negotiable guardrails that stay even in Full-Allow:
- Destructive denylist (`rm -rf /`, mkfs, raw-disk dd, shutdown…)
- Full audit log of every call
- Tray/panel kill switch + Esc during input sessions
- Visible activity/controlling indicators
- Sudo only via pkexec OS prompt — password never stored/bypassed.
  Prefer user-space installs (`~/muse-tools` venv/npm) so sudo is rare.

## Coding-agent team — implemented v1.3

- `agents_status`: detects Pi, Codex, Claude Code, Antigravity
  (`agy`/`antigravity`) on PATH / `~/.local/bin` / npm-global, probes
  `--version`. Override bins/args in `~/muse-tools/agents.json`:
  `{"codex": {"bin": "/path/codex", "args": ["exec", "{prompt}"]}}`
  (defaults: pi `-p`, codex `exec`, claude `-p`, antigravity `-p` —
  verify flags for your installed versions).
- `agent_run`: headless spawn in an approved folder, captured output,
  timeout, optional **git worktree + branch per agent** so parallel
  agents never collide; returns diff stat for Muse to review before
  merge. Each CLI uses its own login — keys are never passed around.
- **Team board**: tasks with assignee (Muse / Pi / Codex / Claude /
  Antigravity), status, result; panel UI + `team_add/list/update/run`.
  Muse coordinates: assigns, reviews diffs, merges.

## Overnight mode — implemented queue, cloud handoff by chat

Tasks are tagged **needs my PC** vs **cloud OK**:
- PC tasks queue in the app and run when the PC is on + bridge
  connected (under Full-Allow if enabled).
- Cloud-OK tasks (`queued-cloud`) are handed to Muse's machine via
  chat/pairing channel and run while Tanvir sleeps / PC off.
- `overnight_report` generates the morning summary (done / failed /
  running / queued) to `~/muse-tools/reports/` and via bridge;
  Muse delivers it in chat each morning.
- Designed, not yet automated: a scheduler that auto-runs queued PC
  tasks on bridge connect and pushes the morning report without
  being asked. Needs a Muse-side scheduled job + tunnel uptime.

## Browser work — implemented v1.3 (needs Playwright install)

`browser_task`: Playwright Chromium with a **dedicated profile**
(`~/muse-tools/browser-profile`, separate from personal Chrome):
goto, click, type, wait, extract text, screenshot.
Install once via bridge: `install_tool npm: playwright`, then
`npx playwright install chromium`. CDP attach to an existing Chrome
is a later option.

## Skills — implemented v1.3

`~/muse-tools/skills/<name>/SKILL.md` playbooks; `skills_list` /
`skills_load` bridge tools; panel listing. Seeded: install-comfyui,
voice-enhance, video-render. Add your own folders anytime.
