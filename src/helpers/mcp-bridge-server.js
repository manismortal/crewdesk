#!/usr/bin/env node
'use strict';

/**
 * MCP stdio server exposing the Local Agent Bridge tools.
 * Point any MCP client (Muse, Codex, Claude Code, Pi) at:
 *   node /path/to/mcp-bridge-server.js
 * It forwards JSON-RPC to the bridge HTTP /mcp endpoint, so token
 * auth, approvals, denylist and audit all still apply.
 * Env: MUSE_BRIDGE_URL (default http://127.0.0.1:8765),
 *      MUSE_BRIDGE_TOKEN or ~/.config/crewdesk-bridge/token
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const base = process.env.MUSE_BRIDGE_URL || 'http://127.0.0.1:8765';
let token = process.env.MUSE_BRIDGE_TOKEN || '';
if (!token) {
  try {
    token = fs.readFileSync(path.join(os.homedir(), '.config', 'crewdesk-bridge', 'token'), 'utf8').trim();
  } catch { /* pairing needed */ }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  try {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(message),
    });
    const text = await res.text();
    if (text) process.stdout.write(`${text}\n`);
  } catch (err) {
    process.stdout.write(`${JSON.stringify({
      jsonrpc: '2.0',
      id: message.id ?? null,
      error: { code: -32000, message: `bridge unreachable at ${base}: ${err.message}` },
    })}\n`);
  }
});
