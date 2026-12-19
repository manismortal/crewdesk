'use strict';

/**
 * Preload for the TRUSTED local views only (toolbar + panel).
 * The muse.ai view never loads this file, so the remote site has
 * no access to any of these functions.
 */

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('desktop', {
  nav: {
    back: () => ipcRenderer.invoke('nav:back'),
    forward: () => ipcRenderer.invoke('nav:forward'),
    reload: () => ipcRenderer.invoke('nav:reload'),
    home: () => ipcRenderer.invoke('nav:home'),
    state: () => ipcRenderer.invoke('nav:state'),
    openExternal: () => ipcRenderer.invoke('nav:open-external'),
    copyUrl: () => ipcRenderer.invoke('nav:copy-url'),
    onState: on('nav-state'),
  },
  panel: {
    toggle: (section) => ipcRenderer.invoke('panel:toggle', section),
    open: (section) => ipcRenderer.invoke('panel:open', section),
    close: () => ipcRenderer.invoke('panel:close'),
    onState: on('panel-state'),
  },
  permissions: {
    get: () => ipcRenderer.invoke('permissions:get'),
    set: (key, value) => ipcRenderer.invoke('permissions:set', key, value),
    reset: () => ipcRenderer.invoke('permissions:reset'),
    onChanged: on('permissions-changed'),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (key, value) => ipcRenderer.invoke('settings:set', key, value),
    onChanged: on('settings-changed'),
  },
  files: {
    choose: () => ipcRenderer.invoke('files:choose'),
    open: (p) => ipcRenderer.invoke('files:open', p),
    reveal: (p) => ipcRenderer.invoke('files:reveal', p),
    copyPath: (p) => ipcRenderer.invoke('files:copy-path', p),
    openDownloads: () => ipcRenderer.invoke('files:open-downloads'),
    openHome: () => ipcRenderer.invoke('files:open-home'),
    downloads: () => ipcRenderer.invoke('files:downloads'),
    onDownloadsChanged: on('downloads-changed'),
  },
  system: {
    info: () => ipcRenderer.invoke('system:info'),
    openTerminal: () => ipcRenderer.invoke('system:open-terminal'),
    notifyTest: () => ipcRenderer.invoke('system:notify-test'),
    clearData: () => ipcRenderer.invoke('system:clear-data'),
  },
  recording: {
    save: (arrayBuffer, name) => ipcRenderer.invoke('recording:save', arrayBuffer, name),
  },
  bridge: {
    state: () => ipcRenderer.invoke('bridge:state'),
    setEnabled: (enabled) => ipcRenderer.invoke('bridge:set-enabled', enabled),
    pairingCode: () => ipcRenderer.invoke('bridge:pairing-code'),
    revoke: () => ipcRenderer.invoke('bridge:revoke'),
    addFolder: () => ipcRenderer.invoke('bridge:add-folder'),
    removeFolder: (folder) => ipcRenderer.invoke('bridge:remove-folder', folder),
    audit: () => ipcRenderer.invoke('bridge:audit'),
    auditClear: () => ipcRenderer.invoke('bridge:audit-clear'),
    kill: () => ipcRenderer.invoke('bridge:kill'),
    setFullAllow: (mode) => ipcRenderer.invoke('bridge:set-full-allow', mode),
    onState: on('bridge-state'),
    onAuditChanged: on('audit-changed'),
    onInputSession: on('input-session'),
    onMicRecordRequest: (handler) => {
      ipcRenderer.on('bridge:mic-record', async (_event, args) => {
        try {
          const result = await handler(args);
          ipcRenderer.send('bridge:mic-result', result);
        } catch (err) {
          ipcRenderer.send('bridge:mic-result', { error: String(err?.message || err) });
        }
      });
    },
  },
  team: {
    list: () => ipcRenderer.invoke('team:list'),
    add: (task) => ipcRenderer.invoke('team:add', task),
    onChanged: on('team-changed'),
  },
  agents: { status: () => ipcRenderer.invoke('agents:status') },
  skills: { list: () => ipcRenderer.invoke('skills:list') },
  dashboard: {
    status: () => ipcRenderer.invoke('dashboard:status'),
    onboarded: () => ipcRenderer.invoke('settings:onboarded'),
    onDownloadProgress: on('download-progress'),
    onAiJobsChanged: on('ai-jobs-changed'),
  },
  zoom: {
    set: (level) => ipcRenderer.invoke('zoom:set', level),
  },
});
