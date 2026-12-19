'use strict';

/** Team board + overnight queue store. Plain JSON file, unit-tested. */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ASSIGNEES = ['Muse', 'pi', 'codex', 'claude', 'antigravity'];
const STATUSES = ['queued', 'running', 'done', 'failed', 'waiting-pc', 'queued-cloud'];

class TeamStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.tasks = [];
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) this.tasks = parsed;
    } catch { /* fresh board */ }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.tasks, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  add({ title, prompt, assignee = 'Muse', needsPc = true, folder = null }) {
    if (!title || !String(title).trim()) throw new Error('task needs a title');
    if (!ASSIGNEES.includes(assignee)) throw new Error(`assignee must be one of ${ASSIGNEES.join(', ')}`);
    const task = {
      id: crypto.randomBytes(4).toString('hex'),
      title: String(title).slice(0, 200),
      prompt: String(prompt || title).slice(0, 8000),
      assignee,
      needsPc: Boolean(needsPc),
      folder,
      status: needsPc ? 'queued' : 'queued-cloud',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      result: null,
    };
    this.tasks.unshift(task);
    this.save();
    return task;
  }

  update(id, patch) {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) throw new Error(`no task ${id}`);
    if (patch.status && !STATUSES.includes(patch.status)) throw new Error('invalid status');
    Object.assign(task, patch, { updatedAt: new Date().toISOString() });
    this.save();
    return task;
  }

  list() { return [...this.tasks]; }

  /** Morning report: what finished, what's waiting, what's for cloud. */
  report() {
    const by = (status) => this.tasks.filter((t) => t.status === status);
    const line = (t) => `- [${t.assignee}] ${t.title}${t.result ? ` — ${String(t.result).slice(0, 160)}` : ''}`;
    return [
      `# Team report ${new Date().toISOString().slice(0, 10)}`,
      '',
      `## Done (${by('done').length})`, ...by('done').map(line),
      '',
      `## Failed (${by('failed').length})`, ...by('failed').map(line),
      '',
      `## Running (${by('running').length})`, ...by('running').map(line),
      '',
      `## Queued for this PC (${by('queued').length + by('waiting-pc').length})`,
      ...[...by('queued'), ...by('waiting-pc')].map(line),
      '',
      `## Queued for Muse cloud / overnight (${by('queued-cloud').length})`,
      ...by('queued-cloud').map(line),
      '',
    ].join('\n');
  }
}

module.exports = { TeamStore, ASSIGNEES, STATUSES };
