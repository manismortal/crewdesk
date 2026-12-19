# Product Structure — Open-Core SaaS

Aligned with [SAAS-FEASIBILITY.md](SAAS-FEASIBILITY.md) (18 Dec 2026).

## Model

- **Open source (this repo)**: local app + bridge — commands, files,
  installs, screen/input, MCP server+client, agent runner, local-AI
  tools, downloads, audit log, kill switch. Trust is the product:
  nobody installs a full-allow remote-control daemon they can't audit.
- **Paid SaaS (future, separate service)**: hosted E2E-encrypted relay
  (zero network setup), account/pairing, multi-device, team dashboard
  with seats/roles/shared audit, overnight cloud queue, priority
  support. Suggested pricing from feasibility: Relay ~$9/mo,
  Team ~$15/seat/mo. Free self-hosted forever (own Tailscale/SSH).
- **License**: **AGPL-3.0** (chosen by Tanvir, 19 Dec 2026, before
  outside contributors arrive; deters hosted free-riding, enables
  dual licensing — see `LICENSE` and `CLA.md`).
- **Validation first**: landing page + waitlist to test demand before
  building SaaS backend. Linux-first is the wedge; Windows port is
  where volume is (Electron helps; input/screen layer is per-OS work).

## Branding

The product is **Crewdesk** (chosen by Tanvir, 19 Dec 2026): an
independent open-source companion that works with Muse and other AI
agents — not a Meta product, and never sold under the "Muse" name.
Check domain/trademark availability before public launch.

## Roadmap

- v1.x (done): shell, permissions, bridge, input sessions, Full-Allow,
  MCP both ways, agent team, overnight queue, dashboard UI,
  downloads, local-AI tools.
- v2: portal ScreenCast/RemoteDesktop+libei input, overnight
  scheduler + morning push, landing page + waitlist. (Brand Crewdesk
  and AGPL-3.0 done 19 Dec 2026.)
- v3: AT-SPI element targeting, hosted relay MVP (E2E), accounts.
- v4: team dashboard SaaS, Windows port, macros, Omarchy/Hyprland.
