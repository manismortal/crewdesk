'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { TeamStore } = require('../src/lib/team-store');
const { BridgeServer } = require('../src/bridge-server');
const policy = require('../src/lib/bridge-policy');

test('team board: add, cloud tagging, update, report', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-team-'));
  const store = new TeamStore(path.join(dir, 'tasks.json'));
  const pc = store.add({ title: 'Render video', assignee: 'codex', needsPc: true });
  const cloud = store.add({ title: 'Research topics', assignee: 'Muse', needsPc: false });
  assert.equal(pc.status, 'queued');
  assert.equal(cloud.status, 'queued-cloud');
  store.update(pc.id, { status: 'done', result: 'rendered ok' });
  const report = store.report();
  assert.match(report, /Done \(1\)/);
  assert.match(report, /Render video/);
  assert.match(report, /overnight \(1\)/);
  // persists
  const reopened = new TeamStore(path.join(dir, 'tasks.json'));
  assert.equal(reopened.list().length, 2);
  assert.throws(() => store.add({ title: 'x', assignee: 'nobody' }), /assignee/);
});

// MCP endpoint integration: same auth/approval/audit as REST.
let bridge;
let token;
const auditLog = [];

before(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-mcp-'));
  let tokenHash = null;
  bridge = new BridgeServer({
    port: 18766,
    getPermissions: () => ({ 'bridge-system': 'allow', 'bridge-commands': 'allow' }),
    approve: async () => true,
    audit: (e) => auditLog.push(e),
    getApprovedFolders: () => [tmpDir],
    toolsDir: tmpDir,
    getTokenHash: () => tokenHash,
    setTokenHash: (h) => { tokenHash = h; },
    desktopTool: async (tool) => ({ echo: tool }),
  });
  await bridge.start();
  const { code } = bridge.createPairingCode();
  const res = await fetch('http://127.0.0.1:18766/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  token = (await res.json()).token;
});

after(async () => { await bridge.stop(); });

async function mcp(method, params) {
  const res = await fetch('http://127.0.0.1:18766/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return res.json();
}

test('MCP initialize + tools/list exposes bridge tools with schemas', async () => {
  const init = await mcp('initialize', { protocolVersion: '2025-03-26' });
  assert.equal(init.result.serverInfo.name, 'crewdesk-bridge');
  const list = await mcp('tools/list');
  const names = list.result.tools.map((t) => t.name);
  assert.ok(names.includes('run_command'));
  assert.ok(names.includes('agent_run'));
  assert.ok(names.includes('team_add'));
  assert.equal(names.length, Object.keys(policy.TOOL_CATEGORIES).length);
  const run = list.result.tools.find((t) => t.name === 'run_command');
  assert.deepEqual(run.inputSchema.required, ['command']);
});

test('MCP tools/call goes through denylist + audit', async () => {
  const ok = await mcp('tools/call', { name: 'system_info', arguments: {} });
  assert.equal(ok.result.isError, false);
  const blocked = await mcp('tools/call', { name: 'run_command', arguments: { command: 'rm -rf /' } });
  assert.equal(blocked.result.isError, true);
  assert.match(blocked.result.content[0].text, /denylist/);
  assert.ok(auditLog.some((a) => a.tool === 'run_command' && a.status === 'blocked'));
});

test('MCP endpoint requires auth', async () => {
  const res = await fetch('http://127.0.0.1:18766/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(res.status, 401);
});
