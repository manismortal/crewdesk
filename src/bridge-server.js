'use strict';

/**
 * Local Agent Bridge server — no Electron imports.
 * The main process injects approval dialogs, audit logging, permission
 * state and desktop-only tools (screenshot/mic). This module owns the
 * localhost HTTP API, token auth, pairing, tool execution and the
 * kill switch, so it can be integration-tested with plain Node.
 *
 * API (JSON, Authorization: Bearer <token> except /health and /pair):
 *   GET  /health          -> { ok, bridge, version }
 *   POST /pair {code}     -> { token }   (one-time pairing code)
 *   GET  /tools           -> tool list with categories
 *   POST /tools/:name     -> { ok, result } or NDJSON stream for
 *                            run_command / install_tool:
 *                            {"type":"stdout","data":"..."}
 *                            {"type":"exit","code":0}
 */

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const policy = require('./lib/bridge-policy');
const platformLib = require('./lib/platform');

const MAX_BODY = 6 * 1024 * 1024;
const MAX_OUTPUT = 1024 * 1024;

class BridgeServer {
  /**
   * @param {object} opts
   * @param {number} opts.port
   * @param {() => object} opts.getPermissions  key -> allow|ask|deny
   * @param {(category, tool, summary) => Promise<boolean>} opts.approve
   * @param {(entry: object) => void} opts.audit
   * @param {() => string[]} opts.getApprovedFolders
   * @param {string} opts.toolsDir  ~/muse-tools
   * @param {() => string|null} opts.getTokenHash
   * @param {(hash: string) => void} opts.setTokenHash
   * @param {(tool: string, args: object) => Promise<object>} [opts.desktopTool]
   *        screenshot / mic_record / input_* handled by the desktop shell
   */
  constructor(opts) {
    this.opts = opts;
    this.server = null;
    this.pairing = null; // { code, expiresAt }
    this.running = new Set(); // child processes, for kill switch
    this.requestCount = 0;
    this.windowStart = Date.now();
  }

  get listening() { return Boolean(this.server?.listening); }

  start() {
    if (this.server) return Promise.resolve(this.opts.port);
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this.handle(req, res).catch((err) => {
          this.json(res, 500, { ok: false, error: String(err?.message || err) });
        });
      });
      this.server.once('error', reject);
      // Localhost only — never bind 0.0.0.0. Remote access is via the
      // user's own Tailscale / SSH tunnel, documented in BRIDGE.md.
      this.server.listen(this.opts.port, '127.0.0.1', () => resolve(this.opts.port));
    });
  }

  /** Kill switch: stop listening AND kill every running command. */
  async stop() {
    for (const child of this.running) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {
        try { child.kill('SIGKILL'); } catch { /* already dead */ }
      }
    }
    this.running.clear();
    this.pairing = null;
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise((resolve) => server.close(resolve));
  }

  createPairingCode() {
    const code = policy.generatePairingCode();
    this.pairing = { code, expiresAt: Date.now() + 10 * 60 * 1000 };
    return { code, expiresInSeconds: 600 };
  }

  revokeToken() {
    this.opts.setTokenHash(null);
    this.pairing = null;
  }

  json(res, status, body) {
    if (res.headersSent) return;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) reject(new Error('body too large'));
        else chunks.push(chunk);
      });
      req.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
        catch { reject(new Error('invalid JSON')); }
      });
      req.on('error', reject);
    });
  }

  rateLimited() {
    const now = Date.now();
    if (now - this.windowStart > 60_000) {
      this.windowStart = now;
      this.requestCount = 0;
    }
    this.requestCount += 1;
    return this.requestCount > 120;
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');

    if (url.pathname === '/health' && req.method === 'GET') {
      return this.json(res, 200, { ok: true, bridge: 'crewdesk', version: 1 });
    }

    if (url.pathname === '/pair' && req.method === 'POST') {
      const { code } = await this.readBody(req);
      const valid = this.pairing
        && Date.now() < this.pairing.expiresAt
        && String(code || '').trim().toUpperCase() === this.pairing.code;
      this.opts.audit({
        tool: 'pair', summary: valid ? 'pairing succeeded' : 'pairing failed',
        decision: valid ? 'allow' : 'deny', status: valid ? 'ok' : 'error',
      });
      if (!valid) return this.json(res, 401, { ok: false, error: 'invalid or expired pairing code' });
      this.pairing = null; // one-time use
      const token = policy.generateToken();
      this.opts.setTokenHash(policy.hashToken(token));
      return this.json(res, 200, { ok: true, token });
    }

    // Everything below requires the bearer token.
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!policy.tokenMatches(token, this.opts.getTokenHash())) {
      return this.json(res, 401, { ok: false, error: 'unauthorized — pair first (see BRIDGE.md)' });
    }
    if (this.rateLimited()) {
      return this.json(res, 429, { ok: false, error: 'rate limit: 120 requests/minute' });
    }

    if (url.pathname === '/mcp' && req.method === 'POST') {
      return this.handleMcp(await this.readBody(req), res);
    }

    if (url.pathname === '/tools' && req.method === 'GET') {
      return this.json(res, 200, {
        ok: true,
        tools: Object.entries(policy.TOOL_CATEGORIES).map(([name, category]) => ({ name, category })),
        approvedFolders: this.opts.getApprovedFolders(),
      });
    }

    const match = url.pathname.match(/^\/tools\/([a-z_]+)$/);
    if (match && req.method === 'POST') {
      return this.callTool(match[1], await this.readBody(req), res);
    }

    return this.json(res, 404, { ok: false, error: 'not found' });
  }


  toolSchemas() {
    const schema = (properties, required = []) => ({
      type: 'object', properties, required,
    });
    const str = { type: 'string' };
    const num = { type: 'number' };
    return {
      system_info: schema({}),
      run_command: schema({ command: str, cwd: str, timeoutMs: num }, ['command']),
      install_tool: schema({
        manager: { type: 'string', enum: ['apt', 'pip', 'npm'] },
        packages: { type: 'array', items: str },
      }, ['manager', 'packages']),
      file_read: schema({ path: str }, ['path']),
      file_write: schema({ path: str, content: str }, ['path', 'content']),
      file_list: schema({ path: str }, ['path']),
      screenshot: schema({ region: { type: 'object' } }),
      ui_tree: schema({}),
      display_info: schema({}),
      mic_record: schema({ seconds: num }),
      input_session_start: schema({ minutes: num, allowedApps: { type: 'array', items: str } }),
      input_session_stop: schema({}),
      input_batch: schema({ actions: { type: 'array' }, verify: { type: 'boolean' } }, ['actions']),
      input_click: schema({ x: num, y: num, button: str }, ['x', 'y']),
      input_type: schema({ text: str }, ['text']),
      input_key: schema({ key: str }, ['key']),
      input_scroll: schema({ dy: num }, ['dy']),
      agents_status: schema({}),
      agent_run: schema({ agent: str, prompt: str, cwd: str, timeoutMs: num }, ['agent', 'prompt']),
      team_add: schema({ title: str, prompt: str, assignee: str, needsPc: { type: 'boolean' }, folder: str }, ['title']),
      team_list: schema({}),
      team_update: schema({ id: str, status: str, result: str }, ['id']),
      team_run: schema({ id: str }, ['id']),
      overnight_report: schema({}),
      skills_list: schema({}),
      skills_load: schema({ name: str }, ['name']),
      mcp_list_servers: schema({}),
      mcp_list_tools: schema({ server: str }, ['server']),
      mcp_call: schema({ server: str, tool: str, args: { type: 'object' } }, ['server', 'tool']),
      browser_task: schema({ url: str, actions: { type: 'array' } }, ['url']),
      download_file: schema({ url: str, dest: str, sha256: str }, ['url']),
      gpu_status: schema({}),
      local_ai_status: schema({}),
      local_ai_infer: schema({ model: str, prompt: str }, ['model', 'prompt']),
      local_ai_job_start: schema({ name: str, command: str, cwd: str }, ['command']),
      local_ai_job_stop: schema({ id: str }, ['id']),
      local_ai_jobs: schema({}),
    };
  }

  /** MCP over streamable HTTP (JSON-RPC 2.0), same auth/approvals/audit. */
  async handleMcp(body, res) {
    const reply = (result) => this.json(res, 200, { jsonrpc: '2.0', id: body.id ?? null, result });
    const fail = (code, message) => this.json(res, 200, {
      jsonrpc: '2.0', id: body.id ?? null, error: { code, message },
    });
    switch (body.method) {
      case 'initialize':
        return reply({
          protocolVersion: body.params?.protocolVersion || '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'crewdesk-bridge', version: '1.3.0' },
        });
      case 'notifications/initialized':
        res.writeHead(202); return res.end();
      case 'ping':
        return reply({});
      case 'tools/list': {
        const schemas = this.toolSchemas();
        return reply({
          tools: Object.entries(policy.TOOL_CATEGORIES).map(([name, category]) => ({
            name,
            description: `Crewdesk bridge tool (${category})`,
            inputSchema: schemas[name] || { type: 'object', properties: {} },
          })),
        });
      }
      case 'tools/call': {
        const { name, arguments: args = {} } = body.params || {};
        // Reuse callTool with a capturing response so approvals,
        // denylist and audit apply exactly as for REST calls.
        const captured = { status: 200, chunks: [], headersSent: false,
          writeHead(status) { this.status = status; this.headersSent = true; },
          write(chunk) { this.chunks.push(String(chunk)); },
          end(chunk) { if (chunk) this.chunks.push(String(chunk)); } };
        await this.callTool(name, args, captured);
        const text = captured.chunks.join('');
        return reply({
          content: [{ type: 'text', text }],
          isError: captured.status >= 400,
        });
      }
      default:
        return fail(-32601, `method not found: ${body.method}`);
    }
  }

  async callTool(tool, args, res) {
    const category = policy.TOOL_CATEGORIES[tool];
    const summary = policy.summarizeArgs(tool, args);
    const audit = (decision, status, extra = {}) => this.opts.audit({
      tool, category, summary, decision, status, ...extra,
    });

    if (!category) {
      audit('deny', 'error');
      return this.json(res, 404, { ok: false, error: `unknown tool: ${tool}` });
    }

    // Denylist beats every permission setting.
    if (tool === 'run_command') {
      const check = policy.checkCommand(args.command);
      if (!check.allowed) {
        audit('deny', 'blocked', { why: check.why });
        return this.json(res, 403, { ok: false, error: `blocked by denylist: ${check.why}` });
      }
    }

    const decision = this.opts.getPermissions()[category] || 'ask';
    if (decision === 'deny') {
      audit('deny', 'blocked');
      return this.json(res, 403, { ok: false, error: `${category} is set to Block in the app panel` });
    }
    if (decision === 'ask') {
      const approved = await this.opts.approve(category, tool, summary, args);
      if (!approved) {
        audit('deny', 'rejected');
        return this.json(res, 403, { ok: false, error: 'rejected by user' });
      }
    }

    try {
      const streaming = ['run_command', 'install_tool', 'download_file'].includes(tool);
      if (streaming) {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        const send = (obj) => res.write(`${JSON.stringify(obj)}\n`);
        const result = await this.execute(tool, args, send);
        send({ type: 'exit', code: result.code ?? 0, result: result.code === undefined ? result : undefined });
        audit(decision, result.code === 0 ? 'ok' : 'error', { exitCode: result.code });
        return res.end();
      }
      const result = await this.execute(tool, args, null);
      audit(decision, 'ok');
      return this.json(res, 200, { ok: true, result });
    } catch (err) {
      audit(decision, 'error', { why: String(err?.message || err) });
      return this.json(res, 400, { ok: false, error: String(err?.message || err) });
    }
  }

  approvedPath(target) {
    const folders = this.opts.getApprovedFolders();
    let resolved = path.resolve(String(target || ''));
    try { resolved = fs.realpathSync(resolved); } catch { /* new file */ }
    if (!policy.isPathApproved(resolved, folders)) {
      throw new Error(`path is outside approved folders (${folders.join(', ')}): ${resolved}`);
    }
    return resolved;
  }

  async execute(tool, args, send) {
    switch (tool) {
      case 'system_info': return this.systemInfo();
      case 'run_command': return this.runCommand(args, send);
      case 'install_tool': return this.installTool(args, send);
      case 'file_list': {
        const dir = this.approvedPath(args.path);
        return {
          path: dir,
          entries: fs.readdirSync(dir, { withFileTypes: true }).slice(0, 500).map((e) => ({
            name: e.name,
            type: e.isDirectory() ? 'dir' : e.isFile() ? 'file' : 'other',
            size: e.isFile() ? fs.statSync(path.join(dir, e.name)).size : null,
          })),
        };
      }
      case 'file_read': {
        const file = this.approvedPath(args.path);
        const stat = fs.statSync(file);
        if (stat.size > 2 * 1024 * 1024) throw new Error('file larger than 2 MB');
        return { path: file, content: fs.readFileSync(file, 'utf8') };
      }
      case 'file_write': {
        const file = this.approvedPath(args.path);
        const content = String(args.content ?? '');
        if (Buffer.byteLength(content) > 5 * 1024 * 1024) throw new Error('content larger than 5 MB');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
        return { path: file, bytes: Buffer.byteLength(content) };
      }
      default: {
        if (!this.opts.desktopTool) throw new Error(`${tool} needs the desktop shell`);
        return this.opts.desktopTool(tool, args, send);
      }
    }
  }

  async systemInfo() {
    const cpus = os.cpus();
    let disk = null;
    try {
      const stat = fs.statfsSync(os.homedir());
      disk = {
        totalGB: +(stat.blocks * stat.bsize / 1024 ** 3).toFixed(1),
        freeGB: +(stat.bavail * stat.bsize / 1024 ** 3).toFixed(1),
      };
    } catch { /* statfs unavailable */ }
    const gpu = await new Promise((resolve) => {
      const child = spawn('nvidia-smi', [
        '--query-gpu=name,memory.total,memory.used,driver_version',
        '--format=csv,noheader',
      ], { timeout: 5000 });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.on('error', () => resolve(null));
      child.on('close', (code) => resolve(code === 0 ? out.trim() : null));
    });
    return {
      hostname: os.hostname(),
      os: `${os.type()} ${os.release()} (${os.arch()})`,
      cpu: cpus[0]?.model || 'unknown',
      cores: cpus.length,
      memoryTotalGB: +(os.totalmem() / 1024 ** 3).toFixed(1),
      memoryFreeGB: +(os.freemem() / 1024 ** 3).toFixed(1),
      disk,
      gpu,
      home: os.homedir(),
      approvedFolders: this.opts.getApprovedFolders(),
      session: process.env.XDG_SESSION_TYPE || 'unknown',
      desktop: process.env.XDG_CURRENT_DESKTOP || 'unknown',
    };
  }

  spawnStreaming(command, argv, { cwd, timeoutMs, send, shell = false }) {
    return new Promise((resolve) => {
      const child = spawn(command, argv, {
        cwd,
        shell,
        detached: true, // own process group so kill switch gets children too
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      });
      this.running.add(child);
      let bytes = 0;
      const forward = (type) => (data) => {
        bytes += data.length;
        if (bytes <= MAX_OUTPUT) send({ type, data: data.toString('utf8') });
      };
      child.stdout.on('data', forward('stdout'));
      child.stderr.on('data', forward('stderr'));
      const timer = setTimeout(() => {
        send({ type: 'stderr', data: `\n[bridge] timeout after ${timeoutMs}ms, killing\n` });
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }, timeoutMs);
      child.on('error', (err) => {
        clearTimeout(timer);
        this.running.delete(child);
        send({ type: 'stderr', data: String(err.message) });
        resolve({ code: -1 });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        this.running.delete(child);
        resolve({ code: code ?? -1 });
      });
    });
  }

  runCommand(args, send) {
    const folders = this.opts.getApprovedFolders();
    const cwd = args.cwd ? this.approvedPath(args.cwd) : folders[0];
    if (!cwd) throw new Error('no approved folders configured');
    const timeoutMs = Math.min(Math.max(Number(args.timeoutMs) || 60_000, 1000), 600_000);
    const shell = platformLib.shellCommand(String(args.command));
    return this.spawnStreaming(shell.bin, shell.args, { cwd, timeoutMs, send });
  }

  async installTool(args, send) {
    const check = policy.validatePackages(args.packages);
    if (!check.ok) throw new Error(check.why);
    const packages = args.packages;
    const toolsDir = this.opts.toolsDir;
    fs.mkdirSync(toolsDir, { recursive: true });
    const timeoutMs = 600_000;
    const cmd = platformLib.installCommand(args.manager, packages, { tools: toolsDir });
    if (!cmd) {
      throw new Error(
        `manager "${args.manager}" is not available on ${platformLib.currentPlatform().os}; `
        + `use one of: ${platformLib.managersFor().join(', ')}`,
      );
    }
    if (args.manager === 'pip' && !fs.existsSync(cmd.bin)) {
      send({ type: 'stdout', data: `Creating venv at ${cmd.venv}\n` });
      const made = await this.spawnStreaming(
        process.platform === 'win32' ? 'python' : 'python3',
        ['-m', 'venv', cmd.venv],
        { cwd: toolsDir, timeoutMs, send },
      );
      if (made.code !== 0) return made;
    }
    if (args.manager === 'npm') fs.mkdirSync(path.join(toolsDir, 'npm'), { recursive: true });
    send({ type: 'stdout', data: `Installing via ${args.manager}: ${packages.join(', ')}\n` });
    return this.spawnStreaming(cmd.bin, cmd.args, { cwd: toolsDir, timeoutMs, send });
  }

}

module.exports = { BridgeServer };
