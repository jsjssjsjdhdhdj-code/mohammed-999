(() => {
  if (window.studioAPI) return; // Running inside Electron preload bridge

  const listeners = new Map();
  async function post(url, body = {}) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return res.json();
  }
  function on(evt, cb) {
    if (!listeners.has(evt)) listeners.set(evt, []);
    listeners.get(evt).push(cb);
    return () => {};
  }

  window.studioAPI = {
    getSettings: () => post('/api/settings/get'),
    saveSettings: (data) => post('/api/settings/save', data),
    testLlmConnection: (overrideLlm) => post('/api/settings/test-llm', overrideLlm),
    listElevenLabsVoices: () => Promise.resolve([]),
    openProjectsFolder: () => Promise.resolve(''),
    openPath: () => Promise.resolve(''),

    pickAudioFile: () => Promise.resolve(''),
    pickFolder: () => Promise.resolve(''),
    pickReferenceFiles: () => Promise.resolve([]),
    exportPresetFile: async (preset) => {
      const blob = new Blob([JSON.stringify(preset.theme || preset, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${preset.name || 'preset'}.json`;
      a.click();
      return true;
    },
    importPresetFile: () => Promise.resolve(null),

    getThemeState: () => post('/api/theme/get'),
    saveTheme: (theme) => post('/api/theme/save', theme),
    savePreset: (name, theme) => post('/api/theme/save-preset', { name, theme }),
    deletePreset: (id) => post('/api/theme/delete-preset', { id }),

    getChannelReference: () => post('/api/reference/get'),
    saveChannelReference: (data) => post('/api/reference/save', data),
    analyzeChannelReference: (payload) => post('/api/reference/analyze', payload),
    resetChannelReference: () => post('/api/reference/reset'),

    estimateJob: (params) => post('/api/pipeline/estimate', params),
    listProjects: () => post('/api/pipeline/list-projects'),
    loadProject: (id) => post('/api/pipeline/load-project', { id }),
    createProject: (config) => post('/api/pipeline/create-project', config),
    generateOutline: (projectId) => post('/api/pipeline/generate-outline', { projectId }),
    updateOutline: (projectId, outline) => post('/api/pipeline/update-outline', { projectId, outline }),
    runPipeline: (projectId, opts) => post('/api/pipeline/run', { projectId, opts }),
    approveStage: () => Promise.resolve(true),
    cancelPipeline: () => Promise.resolve(true),
    updatePartData: () => Promise.resolve(null),
    getPartArtifacts: (projectId, partIndex) => post('/api/pipeline/get-part-artifacts', { projectId, partIndex }),

    checkForUpdates: () => post('/api/app/check-updates'),
    installUpdate: () => Promise.resolve(false),

    onProjectUpdated: (cb) => on('project-updated', cb),
    onStageLog: (cb) => on('stage-log', cb),
    onLlmStream: (cb) => on('llm-stream', cb),
    onRenderProgress: (cb) => on('render-progress', cb),
    onPreviewFrame: (cb) => on('preview-frame', cb),
    onAwaitingApproval: (cb) => on('awaiting-approval', cb),
    onUpdateStatus: (cb) => on('update-status', cb)
  };
})();
