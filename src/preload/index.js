import { contextBridge, ipcRenderer } from 'electron';

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('studioAPI', {
  // Settings & System
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (data) => ipcRenderer.invoke('settings:save', data),
  testLlmConnection: (overrideLlm) => ipcRenderer.invoke('settings:test-llm', overrideLlm),
  listElevenLabsVoices: (overrideKey) => ipcRenderer.invoke('settings:list-voices', overrideKey),
  openProjectsFolder: () => ipcRenderer.invoke('system:open-projects-folder'),
  openPath: (targetPath) => ipcRenderer.invoke('system:open-path', targetPath),

  // Dialogs
  pickAudioFile: () => ipcRenderer.invoke('dialog:pick-audio'),
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  pickReferenceFiles: () => ipcRenderer.invoke('dialog:pick-reference-files'),
  exportPresetFile: (preset) => ipcRenderer.invoke('dialog:export-preset', preset),
  importPresetFile: () => ipcRenderer.invoke('dialog:import-preset'),

  // Themes
  getThemeState: () => ipcRenderer.invoke('theme:get'),
  saveTheme: (theme) => ipcRenderer.invoke('theme:save', theme),
  savePreset: (name, theme) => ipcRenderer.invoke('theme:save-preset', { name, theme }),
  deletePreset: (id) => ipcRenderer.invoke('theme:delete-preset', id),

  // Channel Reference
  getChannelReference: () => ipcRenderer.invoke('reference:get'),
  saveChannelReference: (data) => ipcRenderer.invoke('reference:save', data),
  analyzeChannelReference: (payload) => ipcRenderer.invoke('reference:analyze', payload),
  resetChannelReference: () => ipcRenderer.invoke('reference:reset'),

  // Projects & Pipeline
  estimateJob: (params) => ipcRenderer.invoke('pipeline:estimate', params),
  listProjects: () => ipcRenderer.invoke('pipeline:list-projects'),
  loadProject: (id) => ipcRenderer.invoke('pipeline:load-project', id),
  createProject: (config) => ipcRenderer.invoke('pipeline:create-project', config),
  generateOutline: (projectId) => ipcRenderer.invoke('pipeline:generate-outline', projectId),
  updateOutline: (projectId, outline) => ipcRenderer.invoke('pipeline:update-outline', { projectId, outline }),
  runPipeline: (projectId, opts) => ipcRenderer.invoke('pipeline:run', { projectId, opts }),
  approveStage: (projectId, partIndex, stage) => ipcRenderer.invoke('pipeline:approve', { projectId, partIndex, stage }),
  cancelPipeline: () => ipcRenderer.invoke('pipeline:cancel'),
  updatePartData: (projectId, partIndex, updates) => ipcRenderer.invoke('pipeline:update-part', { projectId, partIndex, updates }),
  getPartArtifacts: (projectId, partIndex) => ipcRenderer.invoke('pipeline:get-part-artifacts', { projectId, partIndex }),

  // Updates
  checkForUpdates: () => ipcRenderer.invoke('app:check-updates'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),

  // Events
  onProjectUpdated: (cb) => subscribe('pipeline:project-updated', cb),
  onStageLog: (cb) => subscribe('pipeline:log', cb),
  onLlmStream: (cb) => subscribe('pipeline:llm-stream', cb),
  onRenderProgress: (cb) => subscribe('pipeline:render-progress', cb),
  onPreviewFrame: (cb) => subscribe('pipeline:preview-frame', cb),
  onAwaitingApproval: (cb) => subscribe('pipeline:awaiting-approval', cb),
  onUpdateStatus: (cb) => subscribe('app:update-status', cb)
});
