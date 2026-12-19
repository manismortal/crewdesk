'use strict';

const $ = (id) => document.getElementById(id);
const api = window.desktop;

$('closeBtn').addEventListener('click', () => api.panel.close());

api.panel.onState(({ open, section }) => {
  if (!open || !section) return;
  const el = $(`sec-${section}`);
  if (el?.dataset.page) showPage(el.dataset.page);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1200);
});

// ------------------------------------------------------------- microphone

let micStream = null;
let audioCtx = null;
let analyser = null;
let levelRaf = null;
let recorder = null;
let recChunks = [];
let recBlob = null;
let recStartedAt = 0;
let recTimer = null;

function micStatus(msg) { $('micStatus').textContent = msg; }

async function listMics() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === 'audioinput');
    const select = $('micDevice');
    const current = select.value;
    select.innerHTML = '<option value="">Default microphone</option>';
    mics.forEach((mic, i) => {
      const opt = document.createElement('option');
      opt.value = mic.deviceId;
      opt.textContent = mic.label || `Microphone ${i + 1} (test mic to reveal name)`;
      select.appendChild(opt);
    });
    select.value = current;
    if (mics.length === 0) micStatus('No microphone found. Plug one in and press Refresh.');
  } catch (err) {
    micStatus(`Could not list microphones: ${err.message}`);
  }
}

async function startMic() {
  const deviceId = $('micDevice').value;
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: deviceId
      ? { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false }
      : { echoCancellation: false, noiseSuppression: false },
  });
  audioCtx = new AudioContext();
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512;
  audioCtx.createMediaStreamSource(micStream).connect(analyser);
  const data = new Uint8Array(analyser.fftSize);
  const tick = () => {
    analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (const v of data) peak = Math.max(peak, Math.abs(v - 128) / 128);
    $('micLevel').style.width = `${Math.min(100, Math.round(peak * 140))}%`;
    levelRaf = requestAnimationFrame(tick);
  };
  tick();
  const track = micStream.getAudioTracks()[0];
  micStatus(`Listening: ${track.label || 'microphone'} — speak and watch the level. Aim for strong green, occasional yellow, no red.`);
  listMics(); // labels become available after permission is granted
}

function stopMic() {
  cancelAnimationFrame(levelRaf);
  $('micLevel').style.width = '0%';
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  audioCtx?.close().catch(() => {});
  audioCtx = null;
}

$('micRefresh').addEventListener('click', listMics);

$('micTest').addEventListener('click', async () => {
  if (micStream) {
    stopMic();
    $('micTest').textContent = 'Test mic';
    micStatus('Mic test stopped.');
    return;
  }
  try {
    await startMic();
    $('micTest').textContent = 'Stop test';
  } catch (err) {
    micStatus(`Microphone error: ${err.message}. Check Ubuntu Settings → Sound → Input, and that no other app is holding the mic.`);
  }
});

function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

$('recBtn').addEventListener('click', async () => {
  if (recorder && recorder.state === 'recording') {
    recorder.stop();
    return;
  }
  try {
    if (!micStream) {
      await startMic();
      $('micTest').textContent = 'Stop test';
    }
    recChunks = [];
    recBlob = null;
    $('recSave').disabled = true;
    recorder = new MediaRecorder(micStream, { audioBitsPerSecond: 192_000 });
    recorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
    recorder.onstop = () => {
      recBlob = new Blob(recChunks, { type: recorder.mimeType || 'audio/webm' });
      const audio = $('recAudio');
      audio.src = URL.createObjectURL(recBlob);
      audio.classList.add('on');
      $('recSave').disabled = false;
      $('recDot').classList.remove('on');
      $('recBtn').textContent = 'Record';
      clearInterval(recTimer);
      micStatus(`Recorded ${fmtTime(Date.now() - recStartedAt)} (${(recBlob.size / 1024).toFixed(0)} KB). Play it back, then Save recording to attach it in Muse.`);
    };
    recorder.start(250);
    recStartedAt = Date.now();
    $('recDot').classList.add('on');
    $('recBtn').textContent = 'Stop recording';
    recTimer = setInterval(() => {
      $('recTime').textContent = fmtTime(Date.now() - recStartedAt);
    }, 250);
    micStatus('Recording… speak now.');
  } catch (err) {
    micStatus(`Recording error: ${err.message}`);
  }
});

$('recSave').addEventListener('click', async () => {
  if (!recBlob) return;
  const ext = recBlob.type.includes('ogg') ? 'ogg' : 'webm';
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  try {
    const saved = await api.recording.save(
      await recBlob.arrayBuffer(),
      `muse-voice-${stamp}.${ext}`,
    );
    if (saved) micStatus(`Saved to ${saved} — now attach that file in the Muse chat.`);
  } catch (err) {
    micStatus(`Save failed: ${err.message}`);
  }
});

// ------------------------------------------------------------ permissions

async function renderPermissions() {
  const { defs, values } = await api.permissions.get();
  const list = $('permList');
  list.innerHTML = '';
  let bridgeHeadingAdded = false;
  for (const def of defs) {
    if (def.key.startsWith('bridge-') && !bridgeHeadingAdded) {
      bridgeHeadingAdded = true;
      const h = document.createElement('div');
      h.className = 'muted small';
      h.style.cssText = 'margin:14px 0 2px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em';
      h.textContent = 'Local Agent Bridge (Muse on this PC)';
      list.appendChild(h);
    }
    const row = document.createElement('div');
    row.className = 'perm-row';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.innerHTML = `<div class="name"></div><div class="desc"></div>`;
    meta.querySelector('.name').textContent = def.label;
    meta.querySelector('.desc').textContent = def.description;
    const select = document.createElement('select');
    select.setAttribute('aria-label', `${def.label} permission`);
    for (const [value, label] of [['ask', 'Ask me'], ['allow', 'Allow'], ['deny', 'Block']]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      select.appendChild(opt);
    }
    select.value = values[def.key] || def.default;
    select.addEventListener('change', () => api.permissions.set(def.key, select.value));
    row.append(meta, select);
    list.appendChild(row);
  }
}

$('permReset').addEventListener('click', async () => {
  await api.permissions.reset();
  renderPermissions();
});
api.permissions.onChanged(renderPermissions);

// ------------------------------------------------------------------ files

function fmtSize(bytes) {
  if (bytes === null || bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function fileRow({ name, path: filePath, size, state }) {
  const row = document.createElement('div');
  row.className = 'file-item';
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.innerHTML = '<div class="name"></div><div class="path"></div>';
  meta.querySelector('.name').textContent = name + (state && state !== 'completed' ? ` (${state})` : '');
  meta.querySelector('.path').textContent = [filePath, fmtSize(size)].filter(Boolean).join(' · ');
  meta.title = filePath;
  const open = document.createElement('button');
  open.textContent = 'Open';
  open.addEventListener('click', () => api.files.open(filePath));
  const reveal = document.createElement('button');
  reveal.textContent = 'Reveal';
  reveal.addEventListener('click', () => api.files.reveal(filePath));
  row.append(meta, open, reveal);
  return row;
}

$('chooseFiles').addEventListener('click', async () => {
  const files = await api.files.choose();
  const list = $('fileList');
  list.innerHTML = '';
  files.forEach((f) => list.appendChild(fileRow(f)));
  if (files.length) {
    $('fileStatus').textContent = `${files.length} file(s) selected. Drag them into the Muse chat, or use Muse's attach button and pick the same files.`;
  }
});
$('openDownloads').addEventListener('click', () => api.files.openDownloads());
$('openHome').addEventListener('click', () => api.files.openHome());
$('openTerminal').addEventListener('click', async () => {
  const term = await api.system.openTerminal();
  $('fileStatus').textContent = term
    ? `Opened ${term}.`
    : 'No terminal found (looked for gnome-terminal, kgx, konsole, xfce4-terminal, xterm).';
});

function renderDownloads(downloads) {
  const list = $('dlList');
  list.innerHTML = '';
  if (!downloads.length) {
    list.innerHTML = '<span class="muted small">No downloads yet this session.</span>';
    return;
  }
  downloads.forEach((d) => list.appendChild(fileRow({
    name: d.filename, path: d.path, state: d.state,
  })));
}
api.files.onDownloadsChanged(renderDownloads);

// ----------------------------------------------------------------- system

async function renderSystem() {
  const info = await api.system.info();
  const rows = [
    ['Computer', info.hostname],
    ['System', info.platform],
    ['Desktop', `${info.desktop} (${info.session})`],
    ['CPU', `${info.cpu} · ${info.cores} threads`],
    ['Memory', `${info.memoryFreeGB} GB free of ${info.memoryTotalGB} GB`],
    ['Display', info.display],
    ['Home', info.home],
    ['Downloads', info.downloads],
  ];
  $('sysInfo').innerHTML = rows
    .map(([k, v]) => `<div class="kv"><span class="k">${k}</span><span class="v" title=""></span></div>`)
    .join('');
  [...$('sysInfo').querySelectorAll('.v')].forEach((el, i) => {
    el.textContent = rows[i][1];
    el.title = rows[i][1];
  });
}

async function renderSettings() {
  const s = await api.settings.get();
  $('setAutostart').checked = Boolean(s.autostart);
  $('setTray').checked = Boolean(s.closeToTray);
  $('setShortcut').checked = Boolean(s.globalShortcut);
  $('setAskDownload').checked = Boolean(s.askDownloadLocation);
  $('appVersion').textContent = `Crewdesk v${s.version} · Electron ${s.electron} · Chromium ${s.chrome}`;
}

$('setAutostart').addEventListener('change', (e) => api.settings.set('autostart', e.target.checked));
$('setTray').addEventListener('change', (e) => api.settings.set('closeToTray', e.target.checked));
$('setShortcut').addEventListener('change', (e) => api.settings.set('globalShortcut', e.target.checked));
$('setAskDownload').addEventListener('change', (e) => api.settings.set('askDownloadLocation', e.target.checked));
api.settings.onChanged(renderSettings);

$('notifyTest').addEventListener('click', () => api.system.notifyTest());
$('clearData').addEventListener('click', () => api.system.clearData());


// ------------------------------------------------------------------ bridge

function renderBridge(state) {
  if (!state) return;
  $('bridgeEnabled').checked = Boolean(state.enabled);
  $('fullAllow').value = state.fullAllow || 'off';
  $('fullAllowStatus').textContent = state.fullAllow && state.fullAllow !== 'off'
    ? `ON (${state.fullAllow}) — no per-action dialogs. Denylist, audit, kill switch still active.`
    : 'Off — Muse asks per category.';
  $('bridgeStatus').textContent = state.listening
    ? `Listening on 127.0.0.1:${state.port} · ${state.paired ? 'paired with Muse' : 'not paired yet'}`
    : 'Off. Muse cannot reach this PC.';
  const list = $('bridgeFolders');
  list.innerHTML = '';
  for (const folder of state.folders) {
    const row = document.createElement('div');
    row.className = 'file-item';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.innerHTML = '<div class="path"></div>';
    meta.querySelector('.path').textContent = folder;
    meta.title = folder;
    const remove = document.createElement('button');
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => renderBridge(await api.bridge.removeFolder(folder)));
    row.append(meta, remove);
    list.appendChild(row);
  }
}

function renderAudit(entries) {
  const list = $('auditList');
  list.innerHTML = '';
  if (!entries?.length) {
    list.innerHTML = '<span class="muted small">No bridge activity yet.</span>';
    return;
  }
  for (const entry of entries.slice(0, 20)) {
    const row = document.createElement('div');
    row.className = 'file-item';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.innerHTML = '<div class="name"></div><div class="path"></div>';
    meta.querySelector('.name').textContent =
      `${entry.tool} · ${entry.decision} · ${entry.status}${entry.exitCode !== undefined ? ` · exit ${entry.exitCode}` : ''}`;
    meta.querySelector('.path').textContent =
      `${new Date(entry.at).toLocaleString()} — ${entry.summary || ''}${entry.why ? ` (${entry.why})` : ''}`;
    row.appendChild(meta);
    list.appendChild(row);
  }
}

$('bridgeEnabled').addEventListener('change', async (e) => {
  renderBridge(await api.bridge.setEnabled(e.target.checked));
});
$('bridgePair').addEventListener('click', async () => {
  const { code } = await api.bridge.pairingCode();
  $('pairingCode').textContent = code;
  renderBridge(await api.bridge.state());
});
$('bridgeRevoke').addEventListener('click', async () => {
  $('pairingCode').textContent = '';
  renderBridge(await api.bridge.revoke());
});
$('bridgeKill').addEventListener('click', async () => {
  $('pairingCode').textContent = '';
  renderBridge(await api.bridge.kill());
});
$('bridgeAddFolder').addEventListener('click', async () => {
  renderBridge(await api.bridge.addFolder());
});
$('auditClear').addEventListener('click', async () => renderAudit(await api.bridge.auditClear()));
api.bridge.onState(renderBridge);
api.bridge.onAuditChanged(renderAudit);
api.bridge.onInputSession(({ controlling }) => {
  $('controlling').style.display = controlling ? 'block' : 'none';
});

// Bridge mic_record: record with the selected/default mic, return base64.
api.bridge.onMicRecordRequest(async ({ seconds }) => {
  const wasStreaming = Boolean(micStream);
  if (!micStream) await startMic();
  try {
    const chunks = [];
    const rec = new MediaRecorder(micStream, { audioBitsPerSecond: 192_000 });
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise((resolve) => { rec.onstop = resolve; });
    rec.start(250);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    rec.stop();
    await stopped;
    const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
    const buffer = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < buffer.length; i += 0x8000) {
      binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
    }
    return { format: blob.type, seconds, base64: btoa(binary) };
  } finally {
    if (!wasStreaming) stopMic();
  }
});


// -------------------------------------------------------------------- team

function renderTeam(tasks) {
  const list = $('teamList');
  list.innerHTML = '';
  if (!tasks?.length) {
    list.innerHTML = '<span class="muted small">No tasks yet. Add one above or ask Muse.</span>';
    return;
  }
  for (const task of tasks.slice(0, 20)) {
    const row = document.createElement('div');
    row.className = 'file-item';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.innerHTML = '<div class="name"></div><div class="path"></div>';
    meta.querySelector('.name').textContent = task.title;
    meta.querySelector('.path').textContent =
      `${task.assignee} · ${task.status} · ${task.needsPc ? 'needs PC' : 'cloud/overnight'}`;
    row.appendChild(meta);
    list.appendChild(row);
  }
}

$('fullAllow').addEventListener('change', async (e) => {
  renderBridge(await api.bridge.setFullAllow(e.target.value));
});
$('agentsStatus').addEventListener('click', async () => {
  const status = await api.agents.status();
  $('agentsOut').textContent = Object.entries(status)
    .map(([name, s]) => `${name}: ${s.installed ? s.version : 'not installed'}`)
    .join(' · ');
});
$('skillsList').addEventListener('click', async () => {
  const skills = await api.skills.list();
  $('agentsOut').textContent = skills.length
    ? `Skills: ${skills.map((s) => s.name).join(', ')} (~/muse-tools/skills)`
    : 'No skills yet.';
});
$('taskAdd').addEventListener('click', async () => {
  const title = $('taskTitle').value.trim();
  if (!title) return;
  await api.team.add({
    title,
    assignee: $('taskAssignee').value,
    needsPc: $('taskNeedsPc').checked,
  });
  $('taskTitle').value = '';
  renderTeam(await api.team.list());
});
api.team.onChanged(renderTeam);



function renderActivity(entries) {
  const feed = $('activityFeed');
  if (!feed) return;
  if (!entries?.length) return;
  feed.innerHTML = '';
  feed.classList.remove('muted');
  for (const entry of entries.slice(-12).reverse()) {
    const row = document.createElement('div');
    row.className = 'audit-row';
    const icon = entry.status === 'ok' ? '✓' : entry.status === 'blocked' ? '⛔' : '•';
    row.textContent = `${icon} ${entry.tool} — ${entry.summary || ''} (${entry.decision})`;
    feed.appendChild(row);
  }
}

// ------------------------------------------------------- pages / dashboard

function showPage(page) {
  document.querySelectorAll('section[data-page]').forEach((section) => {
    section.style.display = section.dataset.page === page ? '' : 'none';
  });
  document.querySelectorAll('#pageNav button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.page === page);
  });
  if (page === 'dashboard') renderDashboard();
}

document.querySelectorAll('#pageNav button').forEach((btn) => {
  btn.addEventListener('click', () => showPage(btn.dataset.page));
});

async function renderDashboard() {
  try {
    const d = await api.dashboard.status();
    $('dashBridge').textContent = d.bridge.listening ? 'Online' : 'Off';
    $('dashBridgeSub').textContent = d.bridge.listening
      ? `127.0.0.1:${d.bridge.port} · ${d.bridge.paired ? 'paired' : 'not paired'} · Full-Allow ${d.bridge.fullAllow}`
      : 'Enable in Settings / Pairing';
    if (d.gpu?.available) {
      $('dashGpu').textContent = d.gpu.name.replace('NVIDIA GeForce ', '');
      $('dashGpuSub').textContent =
        `${(d.gpu.vramUsedMB / 1024).toFixed(1)} / ${(d.gpu.vramTotalMB / 1024).toFixed(0)} GB VRAM · ${d.gpu.utilizationPercent}% · ${d.gpu.temperatureC}°C`;
      $('dashVram').style.width = `${Math.round(d.gpu.vramUsedMB / d.gpu.vramTotalMB * 100)}%`;
    } else {
      $('dashGpu').textContent = 'No NVIDIA GPU';
      $('dashGpuSub').textContent = 'nvidia-smi not available';
    }
    const installed = Object.entries(d.agents).filter(([, v]) => v.installed).map(([k]) => k);
    $('dashAgents').textContent = installed.length ? installed.join(', ') : 'None detected';
    $('dashAgentsSub').textContent = 'Pi · Codex · Claude · Antigravity';
    const running = d.tasks.filter((t) => t.status === 'running').length;
    const queued = d.tasks.filter((t) => t.status.startsWith('queued')).length;
    $('dashTasks').textContent = `${running} running`;
    $('dashTasksSub').textContent = `${queued} queued · ${d.tasks.length} recent`;
    const ai = d.localAi;
    $('dashAi').textContent = ai?.ollama.running ? 'Ollama running'
      : ai?.comfyui.running ? 'ComfyUI running' : 'Idle';
    $('dashAiSub').textContent = ai
      ? `Ollama ${ai.ollama.installed ? 'installed' : '—'} · ComfyUI ${ai.comfyui.installed ? 'installed' : '—'} · ${ai.jobs.length} jobs`
      : '';
    $('localAiCard').innerHTML = '';
    const rows = ai ? [
      ['Ollama', ai.ollama.running ? `running · ${(ai.ollama.models || []).map((m) => m.name).join(', ') || 'no models'}`
        : ai.ollama.installed ? 'installed, not running' : 'not installed'],
      ['llama.cpp', ai.llamaCpp.installed ? ai.llamaCpp.bin : 'not installed'],
      ['ComfyUI', ai.comfyui.running ? 'running on :8188'
        : ai.comfyui.installed ? `installed at ${ai.comfyui.dir}` : 'not installed'],
      ['AI jobs', ai.jobs.length ? ai.jobs.map((j) => `${j.name}: ${j.status}`).join(' · ') : 'none'],
    ] : [];
    for (const [k, v] of rows) {
      const row = document.createElement('div');
      row.className = 'kv';
      row.innerHTML = '<span class="k"></span><span class="v"></span>';
      row.querySelector('.k').textContent = k;
      row.querySelector('.v').textContent = v;
      row.querySelector('.v').title = v;
      $('localAiCard').appendChild(row);
    }
    if (!d.onboarded) startOnboarding();
  } catch (err) {
    $('dashBridgeSub').textContent = String(err.message || err);
  }
}

$('dashRefresh').addEventListener('click', renderDashboard);
api.dashboard.onDownloadProgress((p) => {
  $('dashDl').textContent = p.done ? 'Complete' : `${p.percent ?? '…'}%`;
  $('dashDlSub').textContent = p.dest || p.url || '';
  $('dashDlBar').style.width = `${p.percent || 0}%`;
});

// -------------------------------------------------------------- onboarding

const OB_STEPS = [
  ['Welcome to your agent desktop',
   'Muse on the left, your PC powers in this panel: permissions, mic, files, '
   + 'downloads, local AI, and a coding-agent team.'],
  ['Pair the bridge',
   'Settings / Pairing → enable the bridge → Generate pairing code → give it to '
   + 'Muse in chat. The bridge is localhost-only; Muse reaches it via your tunnel.'],
  ['Choose your friction level',
   'Keep Ask-per-category, or enable Full-Allow (Tanvir mode) once — denylist, '
   + 'audit log and kill switch stay active either way.'],
  ['Install your first tools',
   'Ask Muse to install Ollama/ComfyUI/Playwright through the bridge, or check '
   + 'Agents to see which coding CLIs are detected. You are in control via log + kill switch.'],
];
let obStep = 0;
function startOnboarding() {
  obStep = 0;
  $('onboarding').classList.add('on');
  renderObStep();
}
function renderObStep() {
  $('obTitle').textContent = OB_STEPS[obStep][0];
  $('obText').textContent = OB_STEPS[obStep][1];
  $('obNext').textContent = obStep === OB_STEPS.length - 1 ? 'Get started' : 'Next';
}
async function finishOnboarding() {
  $('onboarding').classList.remove('on');
  await api.dashboard.onboarded();
}
$('obNext').addEventListener('click', () => {
  obStep += 1;
  if (obStep >= OB_STEPS.length) finishOnboarding();
  else renderObStep();
});
$('obSkip').addEventListener('click', finishOnboarding);

// ------------------------------------------------------------------- init

listMics();
renderPermissions();
renderSystem();
renderSettings();
api.files.downloads().then(renderDownloads).catch(() => {});
api.bridge.state().then(renderBridge).catch(() => {});
api.bridge.audit().then((entries) => { renderAudit(entries); renderActivity(entries); }).catch(() => {});
api.team.list().then(renderTeam).catch(() => {});
showPage('dashboard');
navigator.mediaDevices?.addEventListener?.('devicechange', listMics);
