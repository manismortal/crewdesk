# SaaS Feasibility Study — Linux Local Agent Bridge App

**Date:** 18 December 2026 · **Prepared for:** Tanvir · **Status:** research report, no code changed

## সংক্ষেপে (Bengali summary)

হ্যাঁ, এটা লাভজনক open-source SaaS হতে পারে — তবে "Muse" নামে না, নিজের brand নামে, আর শুধু Linux-এ আটকে থাকলে আয় ছোট থাকবে। সঠিক মডেল: local app + bridge সম্পূর্ণ open source (AGPL), টাকা আসবে hosted relay (cloud agent যেন সহজে তোমার PC-তে পৌঁছায়), team dashboard, multi-device আর overnight queue থেকে — মাসে ~$9–15। বাস্তব হিসাব: ১০০ paying user ≈ $800 MRR, ১,০০০ user ≈ $8,000 MRR; কিন্তু সেখানে পৌঁছাতে হাজার হাজার free user লাগবে, আর OpenAI/Anthropic নিজেরাই এই feature তাদের plan-এ ফ্রি দিচ্ছে বলে প্রতিযোগিতা কঠিন। সবচেয়ে বড় ঝুঁকি: full-allow remote control-এর security দায়, আর Windows/macOS port ছাড়া বাজার খুব ছোট। আগে landing page + waitlist দিয়ে demand যাচাই করো, তারপর SaaS backend বানাও।

---

## 1. Market and competitors (December 2026)

### The giants are bundling computer use into subscriptions

- **OpenAI Skydive** (14 Dec 2026): real-time computer use inside the ChatGPT macOS app — watches the screen, clicks, types, navigates. macOS 26+ only, no Windows/Linux yet, and gated behind ChatGPT Pro ($100/$200/$500/mo) or Business Premium ($100/seat/mo annual) with weekly hour caps (5/10/25 h). It is not sold separately. [1][2]
- **Anthropic Claude Duet** (10 Dec 2026): proactive agent included at no extra cost in Claude Pro ($20/mo), Max ($100), Ultra ($200) and Team plans; runs on its own cloud computer/browser, with optional computer use on Mac. No Linux desktop control. [3][4]
- Implication: "AI controls my computer" is becoming a **bundled feature of $20–100/mo subscriptions**, not a standalone product category. A standalone bridge cannot charge for the *idea* of computer use; it must charge for what the giants don't do: **Linux support, agent-agnostic orchestration (Pi/Codex/Claude/Antigravity/your own scripts in one team), local GPU/local-AI tooling, self-hosting, and reaching your own machine from anywhere.**

### Open-source / indie competitors

- **Open Interpreter**: Apache-2.0 terminal agent, $0; separate Interpreter Desktop freemium ($0 / $20 Pro / $60 Business) with experimental macOS control. Cross-platform packages including Linux. [5]
- **Screenpipe**: local screen/audio memory layer for agents via MCP; ~21.8k GitHub stars; Free / Basic ~$21–25/mo / Business ~$42–50/seat/mo. Notably it **moved from MIT to a commercial source-available license in June 2026** — a cautionary tale about license choice (see §2). [6][7]
- **AgentDock / AgentsDock / Agent Relay / agent-bridge** and similar: a fast-growing crowd of indie tools for supervising multiple coding agents, MCP tool runtimes across machines, and agent-to-agent messaging — several already cross-platform, some YC-backed (Agent Relay: open source + hosted cloud). This niche is filling up *now*, in Dec 2026. [8][9][10]
- **Tailscale** is the silent competitor for the relay piece: free Personal plan (6 users, unlimited devices, non-commercial), Standard $8/user/mo, Premium $18/user/mo, with E2E-encrypted WireGuard and relays that cannot decrypt traffic. Any paid relay must beat "just install Tailscale free" on convenience, not features. [11][12]

### MCP ecosystem tailwind

MCP is now infrastructure: official registry ~75k servers (Nov 2026, up from ~2k a year earlier), SDK downloads in the hundreds of millions per month, governance under the Linux Foundation's Agentic AI Foundation, support from OpenAI/Google/Microsoft. [13][14] Building the bridge as an MCP server+client is the right bet — it plugs into every agent instead of competing with them. The flip side: 382 MCP-related CVEs by Oct 2026 and ~40% of live remote MCP servers exposing tools without authentication — security is the ecosystem's weak point, which is both a risk and a differentiation opportunity ("the safe bridge"). [13][15]

### Who pays, and how big is this really?

- **Linux desktop is ~4.5–5.6% of desktop web traffic** (Nov 2026, source-dependent), but **developers skew Linux**: Ubuntu alone is used by 27.8% of developers personally (Stack Overflow 2025). [16][17] Your buyer is not "Linux users" in general; it is the much smaller set of **developers/creators who already run multiple AI coding agents and a home GPU rig** and want them orchestrated and reachable remotely.
- Realistic indie math: this is a **niche dev-tool**, comparable to Screenpipe/Tailscale-personal scale, not a mass consumer app. A good outcome is hundreds to low thousands of paying users over 1–2 years. Anyone promising more is selling hype.
- **Linux-first is a wedge, not a destination.** It wins early adopters and press ("Skydive for Linux, agent-agnostic") but caps TAM. Windows is where the volume is; macOS is where Skydive/Duet already live. Plan the port from day one (Electron helps; the input/screen layer is the hard part per-OS).

## 2. Open-core model

### What stays open, what is paid

| Layer | License / model | Why |
|---|---|---|
| Local app + bridge daemon (commands, files, installs, screen/input, MCP server+client, agent runner, local-AI tools, downloads, audit log, kill switch) | **Open source, AGPL-3.0** (recommended) | Trust is the product: nobody sane installs a full-allow remote-control daemon they can't audit. AGPL forces anyone offering a modified hosted version to publish changes, deterring cloud free-riding while keeping self-hosting free. [18][19] |
| Hosted relay (E2E-encrypted tunnel so cloud agents reach the home PC with zero network setup), account/pairing, multi-device sync | **Paid SaaS (proprietary backend)** | This is the convenience people actually pay for; Tailscale proves the model ($8–18/user/mo) with open clients + closed coordination server. [11][12] |
| Team dashboard (shared task board, seats, roles, shared audit), overnight cloud queue (tasks run/report while PC off), priority support, managed auto-update channel | **Paid tiers** | Classic open-core: team/enterprise features behind the paywall, exactly how GitLab/Grafana/Nextcloud monetize. [19][20] |

### License tradeoffs

- **MIT/Apache-2.0**: maximum adoption, patent grant with Apache — but anyone (including a funded competitor) can take the code, close their changes, and sell a hosted version owing you nothing. [18][21]
- **AGPL-3.0**: still true open source; network use of modified code triggers source disclosure. Deters hosted free-riding, enables dual licensing later. Some enterprise legal teams dislike it — acceptable at indie scale. [18][19]
- **BSL/FSL (source-available)**: strongest moat, but *not* open source by OSI definition; Linux community backlash risk, and Tanvir explicitly wants open source. Screenpipe's 2026 switch from MIT to commercial terms shows how painful changing later is — **choose AGPL now, before outside contributors arrive.** [6][18]
- Practical rule: get a CLA or DCO from contributors from the first external PR, or dual-licensing becomes impossible later.

### Pricing and MRR scenarios (honest numbers)

Benchmarks: Tailscale $8/$18 per user/mo [11]; Screenpipe ~$21–25 individual, ~$42–50/seat [6][7]; Open Interpreter Desktop Pro $20 [5]. Suggested pricing: **Relay $9/mo** (1 user, 3 devices, E2E relay, overnight queue), **Team $15/seat/mo** (shared board, roles, audit export, priority support). Free self-hosted forever (bring your own Tailscale/SSH).

Assumes all users on Relay $9, Paddle fees 5% + $0.50/transaction (see §3), so you keep **$8.05/user/mo** before costs:

| Paying users | Gross MRR | After Paddle fees | Main costs | Realistic net |
|---|---|---|---|---|
| 10 | $90 | ~$81 | $20/mo VPS + domain/email | ~$60/mo — pocket money, validates demand |
| 100 | $900 | ~$805 | $50–100 hosting/relay bandwidth, ~5–10 h/mo support | ~$700/mo — covers Tanvir's $500–600 income goal |
| 1,000 | $9,000 | ~$8,050 | $300–800 hosting (relay bandwidth is the wildcard if screen streaming is heavy), part-time support, security audit amortized | ~$6,500–7,500/mo — a real small business |

Reality checks: free→paid conversion for dev tools is typically **1–3%**, so 100 paying users implies roughly **3,000–10,000 active free users**; 1,000 paying implies a top-of-funnel most indie Linux tools never reach. Relay bandwidth: command/file traffic is tiny; continuous screen streaming is not — meter or cap screen-stream minutes on Relay, or route screen traffic peer-to-peer (WebRTC/WireGuard-style) with the relay as fallback only, like Tailscale's DERP model. [11]

## 3. Legal and brand blockers

### You cannot sell it as "Muse"

Muse is Meta's product and trademark. Selling "Crewdesk for Linux" implies Meta affiliation, invites a takedown, and blocks trademark registration, app-store listings, and payment-processor approval. The product must be rebranded as a **generic, agent-agnostic local agent bridge** ("works with Muse, Codex, Claude Code, Pi, Antigravity…"), with nominative fair-use mentions only ("compatible with…"), no Meta logos, and a clear "not affiliated with Meta/OpenAI/Anthropic" disclaimer. This rebrand is also strategically better: agent-agnostic is the differentiator.

Name candidates (preliminary web conflict check only — verify domain, GitHub org, and trademark databases before committing): the obvious names are **taken** — AgentRelay, AgentHarbor, AgentDock, LocalPilot all have live products in this exact space. [8][22][23] Less-conflicted directions found: **Deskhand**, **AgentYard**, **RigBridge**, **Handbridge**, **Crewdesk**. Pick one, check `.com`/`.dev` availability and USPTO/EUIPO/Bangladesh DPDT, then register the GitHub org the same day.

### Security liability of full-allow remote control

This product is, by design, a remote-code-execution tool for the owner's own machine. That creates real exposure:

- **Terms of Service + EULA** must state: user is responsible for agents they connect; full-allow mode is opt-in at user's risk; no warranty; liability cap. A lawyer review before charging money is not optional — budget for it.
- **Abuse surface**: a stolen pairing token = full PC compromise. Mitigations are product features, not afterthoughts: hardware-bound keys where possible, token rotation/revocation, per-agent scoped tokens, destructive-command denylist even in full-allow, immutable audit log, kill switch, session expiry.
- **Security audit expectations**: paying users and any team customer will ask. Plan a public security page, responsible-disclosure policy, signed releases with checksums, and eventually a paid third-party audit (several thousand USD) once revenue exists. The MCP ecosystem's CVE/auth problems [13][15] mean "audited, E2E, scoped tokens" is a selling point.
- **Privacy/GDPR**: if the relay can see traffic, you are a data processor for screen contents, files, and commands — heavy obligations. Design **end-to-end encryption** (keys generated on user devices, relay forwards ciphertext only, like Tailscale/WireGuard [11][12]) so the relay is a dumb pipe; then publish a short, honest privacy policy: metadata you do see (account, device names, connection times, bytes), retention, deletion. Opt-in telemetry only, off by default.

### Getting paid from Bangladesh

- **Stripe is not available to Bangladesh-based businesses** (checked Oct–Nov 2026). Stripe Atlas (US company, $500 setup + $100/yr) is possible but adds US tax/compliance overhead — premature at this stage. [24][25]
- **Merchant-of-record options that pay out to Bangladesh**: **Paddle** (5% + $0.50/transaction, monthly payout by wire/Payoneer, $100 minimum, handles global VAT/sales tax, software-only) and **Polar** (5% + $0.50 + 1.5% non-US cards, payouts via Stripe Connect Express). [24][25][26]
- **Lemon Squeezy is closed to new sellers** (16 Nov 2026; processing stops 31 Mar 2027) — do not build on it. [26][27]
- Recommendation: **Paddle** for the SaaS (mature, BD-friendly, tax handled), revisit Atlas only if revenue justifies a US entity. Confirm current country/fee lists at signup; they change.

## 4. Technical must-haves before charging money

1. **E2E-encrypted relay** with device keys, pairing flow, revocation — the core paid asset; without it there is no SaaS, only a donation button.
2. **Signed releases + auto-update**: Linux has no single notarization gatekeeper like macOS, but users need GPG-signed packages/checksums, a signed apt repo or Flatpak/AppImage update channel, and rollback. (Windows/macOS ports will need Authenticode/Apple notarization, ~$100–400/yr in certificates/accounts.)
3. **Sandboxing & least privilege**: bridge daemon runs as the user, never root; installs in user-space venvs; sudo only via OS prompt (pkexec), password never stored; per-agent token scopes; folder allowlists.
4. **Crash reporting + telemetry, opt-in only**, with a public data inventory.
5. **Security review**: internal threat model published, dependency scanning in CI, signed commits/releases, disclosure policy; external audit when MRR allows.
6. **Windows port** (then macOS): Linux-only caps the market at ~5% of desktops [16][17]; Electron shell ports easily, screen/input layers do not (Wayland portal+libei vs Windows UI Automation/SendInput vs macOS Accessibility/ScreenCaptureKit). Budget this as the single biggest engineering item after the relay.
7. **Support burden**: every distro/GPU/compositor combo is a support ticket. Mitigate with a `doctor` diagnostics command, structured bug reports, docs, and a community Discord/Matrix — and price Team tier to include the support you will actually give.

## 5. Go-to-market

- **GitHub public repo is the funnel**: README with 60-second demo GIF, one-command install, "Skydive-style control for Linux, works with every agent" positioning, AGPL license, CONTRIBUTING + CLA, releases with .deb/AppImage. Stars → installs → relay trials.
- **Launch moments**: Hacker News (Show HN), Product Hunt, r/linux, r/LocalLLaMA, Linux YouTube/newsletters, MCP directories/registry listing. Content angle: build-in-public from Bangladesh, RTX 3060 local-AI recipes (Ollama/ComfyUI/LoRA) as SEO/tutorial funnel.
- **Validate before building the backend** (2–3 weeks, near-zero cost): landing page with pricing + waitlist, demo video, post in the communities above. Success bar to proceed: e.g. **300+ waitlist emails or 50+ people saying they'd pay $9**, plus 20 user interviews. If the bar isn't met, keep it as a free OSS tool that powers Tanvir's own income work — still a win.
- **Timeline phases** (solo + AI team, part-time): Phase 0 validation (2–3 wks) → Phase 1 bridge v1 + rebrand + public launch (4–6 wks) → Phase 2 relay MVP + Paddle billing, charge first users (4–6 wks) → Phase 3 team dashboard + overnight queue (4 wks) → Phase 4 Windows port (6–10 wks). Total to a chargeable product: roughly **3–4 months** of focused work; to 100 paying users, realistically **6–12 months** including marketing.

## 6. Verdict

**Feasible — as a niche, open-core dev tool, not as a mass-market SaaS.** The winning positioning is: *"The open-source, agent-agnostic bridge that lets any AI agent safely use your own computer — Linux first, your GPU, your rules — with an optional encrypted relay so it works from anywhere."* Do not compete with Skydive/Duet on computer-use quality; compete on openness, Linux, multi-agent team orchestration, and local AI.

**Biggest risks, in order:**
1. **Platform bundling** — OpenAI/Anthropic/Meta ship "agent uses your PC" free inside subscriptions and eventually on Linux/Windows; the standalone window may be 12–24 months.
2. **Security incident** — one token-theft/RCE story can kill trust and create legal exposure; full-allow must be armored.
3. **TAM ceiling** — Linux-only + multi-agent power users is a small pond; without Windows, ~100–300 paying users is a plausible ceiling, ~1,000 requires the port + real marketing.
4. **Trademark/brand** — must rebrand away from "Muse" before any public/commercial push.
5. **Support sink** — distro/GPU/agent-CLI matrix eats solo-founder time; price and automate accordingly.

**Recommended next 5 steps:**
1. **Rebrand + license**: pick a name (check domain/trademark), rename repo/app, set AGPL-3.0 + CLA, add non-affiliation disclaimer.
2. **Validate demand**: landing page + demo GIF + waitlist with $9 pricing shown; Show HN / r/linux / r/LocalLLaMA posts; 20 interviews. Gate: 300 waitlist or 50 pay-intent.
3. **Ship bridge v1 publicly** (commands/files/installs/MCP/audit/kill switch) with signed releases and a `doctor` command; list in MCP registry/directories.
4. **Build relay MVP + Paddle billing** only after validation; E2E encryption from day one; charge Relay $9.
5. **Windows port + team tier** once relay revenue proves retention; external security audit before Team/enterprise push.

---

## Appendix: UI / product spec outline (one page)

**Design direction:** premium dev-tool feel — dark-first theme, one accent color, dense but calm layout, monospace for commands/logs, clear status colors (green = agent working, amber = waiting/blocked, red = kill/stopped). Think Linear/Raycast polish applied to an agent control room. Every screen answers three questions: *What is running? What did it do? How do I stop it?*

**Main screens:**
1. **Dashboard / Agent Team Board** — cards per agent (Muse, Pi, Codex, Claude, Antigravity, local models) with status, current task, elapsed time, token/cost where known; task queue with drag-to-assign; overnight queue section; big visible **Stop All** button.
2. **Permissions** — master mode toggle (Ask / Allow-list / Full Allow with warning), per-category switches (commands, installs, files, screen, input, mic, browser), per-agent token scopes, folder allowlist, destructive-denylist viewer.
3. **Tools & Local AI** — installed tools with versions and update buttons; one-click recipes (Ollama, llama.cpp, ComfyUI, Whisper, voice enhance); GPU monitor (VRAM/temp/utilization); model manager (download, disk usage); LoRA/training jobs with progress.
4. **Downloads** — queue with source URL, size, checksum verification, destination folder, pause/resume; history.
5. **Audit Log** — searchable timeline: timestamp, agent, tool, arguments summary, decision (allowed/asked/blocked), exit status, diff/file changes; export; "replay what happened" view per task.
6. **Settings / Pairing** — devices list, pairing QR/code, relay status (direct vs relayed, E2E badge), token rotation/revoke, auto-update channel, telemetry opt-in, account/billing (SaaS), kill-switch shortcut.

**Cross-cutting:** command palette (Ctrl+K), tray icon with live status + Stop, global Esc stop, notifications when an agent finishes or needs input, morning report view for overnight work.

---

## Sources

1. DataCamp, "What Is OpenAI Skydive?" — https://www.datacamp.com/blog/openai-skydive
2. GrowthCab, "ChatGPT Skydive: Plans, Limits and How to Use It on Mac" — https://www.growthcab.com/chatgpt-skydive
3. TrendDorado, "Claude Duet: No Waitlist, Plans and Price" — https://trenddorado.com/blog/claude-duet-no-waitlist-plans-price
4. Safikul, "What Is Claude Duet? Pricing, Plans, Setup and Limits" — https://safikul.com/what-is-claude-duet/
5. ExploreAI Directory, "Open Interpreter Review, Pricing & Alternatives (2026)" — https://www.exploreai.directory/tools/open-interpreter
6. Anchor Terminal, "screenpipe review (2026)" — https://www.anchorterminal.com/tools/screenpipe
7. AiToolMap, "screenpipe Review, Pricing & Features" — https://aitoolmap.org/tools/screenpipe/
8. DEV Community, "AgentDock v1.0.0" — https://dev.to/melodicvale/agentdock-v100-zero-dependency-mobile-cockpit-for-7-local-ai-coding-agents-2cmc
9. Y Combinator, "Agent Relay: Slack for your team's agents" — https://www.ycombinator.com/companies/agent-relay
10. HumanEdge, "agent-bridge Review: Multi-Computer AI Agent Control" — https://www.humanedge.work/tools/agent-bridge
11. LabRunbook, "Tailscale Pricing (2026)" — https://labrunbook.com/networking/tailscale-pricing/
12. Software Lifecycle, "Tailscale review" — https://www.software-lifecycle.com/software/tailscale
13. DLGT, "36 MCP adoption statistics for 2026" — https://dlgt.io/blog/mcp-adoption-statistics
14. AgentsCamp, "MCP Ecosystem Statistics 2026" — http://agentscamp.com/guides/mcp/mcp-ecosystem-statistics
15. Digital Applied, "MCP Adoption Statistics 2026" — https://www.digitalapplied.com/blog/mcp-adoption-statistics-2026-model-context-protocol
16. TechnologyChecker, "Linux Market Share 2026" — https://technologychecker.io/blog/linux-market-share
17. CommandLinux, "Best Linux Distro for Programming Statistics" — https://commandlinux.com/statistics/best-linux-distro-for-programming/
18. CodeTycoon, "How Open-Source Dev Tools Make Money (2026 Guide)" — https://codetycoon.dev/blog/open-source-dev-tool-monetization
19. OSSAlt, "Open Core vs Source Available: Business Models 2026" — https://ossalt.com/guides/open-core-vs-source-available-business-models-2026
20. Let's Build Solutions, "Open Source Strategy for Startups" — https://letsbuildsolutions.com/blog/engineering-management/open-source-strategy-for-startups-when-to-release-license-selection-and-building-developer-community/
21. MinBook, "Open Source License Selection Guide" — https://www.minbook.dev/en/blog/oss-license-selection-guide
22. GoodExts, "AgentRelay" — https://goodexts.com/agentrelay
23. Agent Harbor — https://agentharbor.agency/how-it-works
24. RemoteBuilders, "Stripe in Bangladesh (2026)" — https://remotebuilders.io/payments/bangladesh/
25. FounderPayouts, "Stripe account from Bangladesh" — https://founderpayouts.com/guides/stripe-account-from-bangladesh/
26. DevAge, "Lemon Squeezy is shutting down: the best alternatives in 2026" — https://www.devage.dev/guides/lemon-squeezy-shutting-down-alternatives
27. Rayso Studio, "Lemon Squeezy shutting down: Stripe vs Paddle compared" — https://www.rayso.studio/blog/lemon-squeezy-shutting-down-alternatives
