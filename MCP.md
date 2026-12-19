# MCP Support (both ways)

## App as MCP server — implemented v1.3

All 30 bridge tools are exposed via MCP so any MCP client (Muse,
Codex, Claude Code, Pi) can use this PC's tools. Auth, approvals,
Full-Allow, denylist and audit apply exactly as for REST calls.

**Streamable HTTP** (bridge must be enabled + paired):
```
POST http://127.0.0.1:8765/mcp
Authorization: Bearer <bridge-token>
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":2,"method":"tools/call",
 "params":{"name":"system_info","arguments":{}}}
```
Remote clients reach it through the same Tailscale/SSH tunnel as the
bridge (BRIDGE.md). Never expose it publicly.

**stdio** (for local MCP clients on the PC):
```
node src/helpers/mcp-bridge-server.js
```
Reads token from `MUSE_BRIDGE_TOKEN` or `~/.config/crewdesk-bridge/token`,
forwards to the bridge `/mcp` endpoint. Example client config:
```json
{"mcpServers": {"muse-pc": {
  "command": "node",
  "args": ["/opt/Crewdesk/resources/app.asar.unpacked/src/helpers/mcp-bridge-server.js"]
}}}
```

## App as MCP client — implemented v1.3

Connect to local MCP servers Tanvir installs. Configure
`~/muse-tools/mcp-servers.json`:
```json
{"servers": {
  "filesystem": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/home/tanvir/muse-tools"]},
  "my-server": {"command": "python3", "args": ["/home/tanvir/muse-tools/my_mcp.py"]}
}}
```
Bridge tools: `mcp_list_servers`, `mcp_list_tools {server}`,
`mcp_call {server, tool, args}` — category `bridge-mcp`
(Ask/Allow/Block, Full-Allow covers it), audit-logged.
Servers are spawned per call over stdio JSON-RPC with a 30s timeout.
