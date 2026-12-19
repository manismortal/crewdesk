# Morning Report — 2026-12-19

Tanvir, tumi ghumiye chhile, ami kaj chaliye gechi. Guardrails
shob somoy chilo: denylist, audit log, kill switch, sudo bypass na.

## Raate ja holo (desktop app)

- **MASTER-PLAN.md** — puro vision ek jaygay: native chat main
  window, bridge panel pashe, competitor table (Skydive/Duet/Open
  Interpreter/Screenpipe/Tailscale), architecture, GUI screen map,
  security model, roadmap v1→v4, SaaS path.
- **Rust bridge parity barlo**: download_file (resume+checksum),
  skills list/load, team board add/list/update, overnight report,
  agents_status, local_ai_status — shob Rust core-e, cargo test pass.
- **GUI activity feed**: dashboard-e ekhon prottek bridge action
  dekha jay (no silent magic).
- Agei hoyeche: Electron v1.5 (Linux x64+arm64), Full-Allow, MCP,
  agent team, overnight queue, dashboard UI, cross-platform CI,
  Rust/Tauri scaffold native-chat layout shoho (634KB bridge binary).

## Tomar decision lagbe (queue)

1. **Brand name**: Setu / BridgeDesk / LocalPilot / AgentDesk /
   Deskhand — konta?
2. **GitHub repo**: empty public `crewdesk` banao +
   Muse GitHub App-e select koro → ami push korbo, CI shob
   platform build korbe.
3. **License**: MIT → AGPL-3.0 switch korbo public launch-er age?
4. PC-te app install kore pairing code dile bridge live hobe.

## Next (tomar yes pelei)

Tauri GUI parity (approval dialog, mic/files/team commands),
portal+libei input, overnight scheduler + sokal 8tar report,
landing page + waitlist.
