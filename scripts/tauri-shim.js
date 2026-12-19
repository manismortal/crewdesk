// window.desktop shim for Tauri: maps the Electron preload API surface
// to Rust commands. Unmapped calls reject honestly (parity checklist
// in RUST.md) instead of silently pretending to work.
(function () {
  const invoke = window.__TAURI__?.core?.invoke;
  const notYet = (name) => () => Promise.reject(new Error(`${name}: not yet wired in Tauri shell (see RUST.md parity)`));
  window.desktop = {
    bridge: {
      state: () => invoke('bridge_status'),
      setEnabled: notYet('bridge.setEnabled'),
      pairingCode: () => invoke('bridge_pairing_code'),
      revoke: () => invoke('bridge_revoke'),
      kill: () => invoke('bridge_kill'),
      setFullAllow: (mode) => invoke('bridge_set_full_allow', { enabled: mode !== 'off' }),
      audit: notYet('bridge.audit'),
      clearAudit: notYet('bridge.clearAudit'),
      addFolder: notYet('bridge.addFolder'),
      removeFolder: notYet('bridge.removeFolder'),
      onState: () => {},
      onAudit: () => {},
    },
    system: { info: () => invoke('system_info') },
    permissions: { list: notYet('permissions.list'), set: notYet('permissions.set'), onChanged: () => {} },
    panel: { close: notYet('panel.close'), onState: () => {} },
    files: { pick: notYet('files.pick'), openPath: notYet('files.openPath'), reveal: notYet('files.reveal'), listDownloads: notYet('files.listDownloads') },
    downloads: { getSettings: notYet('downloads.getSettings'), setSettings: notYet('downloads.setSettings'), onProgress: () => {} },
    mic: { saveRecording: notYet('mic.saveRecording'), onRecordRequest: () => {}, sendRecording: notYet('mic.sendRecording') },
    team: { list: notYet('team.list'), add: notYet('team.add'), onChanged: () => {} },
    agents: { status: notYet('agents.status') },
    skills: { list: notYet('skills.list') },
    dashboard: { status: notYet('dashboard.status'), onboarded: notYet('dashboard.onboarded'), onDownloadProgress: () => {}, onAiJobsChanged: () => {} },
    zoom: { get: notYet('zoom.get'), set: notYet('zoom.set') },
    autostart: { get: notYet('autostart.get'), set: notYet('autostart.set') },
    site: { clearData: notYet('site.clearData'), reload: notYet('site.reload') },
    openExternal: notYet('openExternal'),
  };
})();
