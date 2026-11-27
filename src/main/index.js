import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import pkg from 'electron-updater';
const { autoUpdater } = pkg;

import {
  DEFAULT_SCRIPT_STYLE_MD,
  DEFAULT_STYLE_PROFILE,
  translateArabicError
} from '../shared/defaults.js';
import { estimateJobResources } from '../shared/parts.js';
import { sanitizeTheme } from '../shared/themes.js';
import {
  ensureUserDataDirs,
  getUserDataDirs,
  loadMaskedSettingsForUI,
  loadRawSettings,
  saveSettingsFromUI,
  loadThemeState,
  saveActiveTheme,
  saveCustomPreset,
  deleteCustomPreset,
  loadChannelReference,
  saveChannelReference
} from './services/settings-store.js';
import { testLlmConnection } from './services/llm.js';
import { listElevenLabsVoices } from './services/elevenlabs.js';
import { StudioPipelineManager } from './services/pipeline.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_HTML_PATH = path.resolve(__dirname, '../ui/index.html');
const PRELOAD_PATH = path.resolve(__dirname, '../preload/index.js');

let mainWindow = null;

function broadcast(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

const pipeline = new StudioPipelineManager(broadcast);

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    title: 'Studio Long v1 — استوديو لونج',
    backgroundColor: '#0C1014',
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(UI_HTML_PATH);
}

function registerIpcHandlers() {
  // Settings
  ipcMain.handle('settings:get', async () => loadMaskedSettingsForUI());
  ipcMain.handle('settings:save', async (_ev, incoming) => saveSettingsFromUI(incoming));

  ipcMain.handle('settings:test-llm', async (_ev, overrideLlm) => {
    const raw = await loadRawSettings();
    const merged = {
      ...raw.llm,
      ...(overrideLlm || {}),
      geminiApiKey: overrideLlm?.geminiApiKey && !overrideLlm.geminiApiKey.includes('••••')
        ? overrideLlm.geminiApiKey
        : raw.llm.geminiApiKey,
      openaiApiKey: overrideLlm?.openaiApiKey && !overrideLlm.openaiApiKey.includes('••••')
        ? overrideLlm.openaiApiKey
        : raw.llm.openaiApiKey
    };
    try {
      return await testLlmConnection(merged);
    } catch (err) {
      return { ok: false, error: translateArabicError(err) };
    }
  });

  ipcMain.handle('settings:list-voices', async (_ev, overrideKey) => {
    const raw = await loadRawSettings();
    const apiKey = overrideKey && !overrideKey.includes('••••') ? overrideKey : raw.voice.elevenLabsApiKey;
    return listElevenLabsVoices(apiKey);
  });

  ipcMain.handle('system:open-projects-folder', async () => {
    const dirs = await ensureUserDataDirs();
    return shell.openPath(dirs.projectsDir);
  });

  ipcMain.handle('system:open-path', async (_ev, targetPath) => {
    if (!targetPath) return '';
    return shell.openPath(targetPath);
  });

  // Dialogs
  ipcMain.handle('dialog:pick-audio', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر ملفاً صوتياً',
      properties: ['openFile'],
      filters: [{ name: 'ملفات الصوت', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] }]
    });
    return res.canceled ? '' : res.filePaths[0];
  });

  ipcMain.handle('dialog:pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر مجلد الخطوط العربية',
      properties: ['openDirectory']
    });
    return res.canceled ? '' : res.filePaths[0];
  });

  ipcMain.handle('dialog:pick-reference-files', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر ملفات مرجعية للقناة',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'ملفات النصوص والمستندات والصور',
          extensions: ['txt', 'md', 'srt', 'vtt', 'pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp']
        }
      ]
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('dialog:export-preset', async (_ev, preset) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'تصدير قالب التصميم (JSON)',
      defaultPath: `${preset?.name || 'studio-long-preset'}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (res.canceled || !res.filePath) return false;
    await fs.writeFile(res.filePath, JSON.stringify(sanitizeTheme(preset?.theme || preset), null, 2), 'utf8');
    return true;
  });

  ipcMain.handle('dialog:import-preset', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'استيراد قالب التصميم (JSON)',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const raw = JSON.parse(await fs.readFile(res.filePaths[0], 'utf8'));
    const theme = sanitizeTheme(raw.theme || raw);
    const name = path.basename(res.filePaths[0], '.json');
    return saveCustomPreset(name, theme);
  });

  // Themes
  ipcMain.handle('theme:get', async () => loadThemeState());
  ipcMain.handle('theme:save', async (_ev, theme) => saveActiveTheme(theme));
  ipcMain.handle('theme:save-preset', async (_ev, { name, theme }) => saveCustomPreset(name, theme));
  ipcMain.handle('theme:delete-preset', async (_ev, id) => deleteCustomPreset(id));

  // Channel Reference
  ipcMain.handle('reference:get', async () => loadChannelReference());
  ipcMain.handle('reference:save', async (_ev, data) => saveChannelReference(data));
  ipcMain.handle('reference:reset', async () =>
    saveChannelReference({
      styleMd: DEFAULT_SCRIPT_STYLE_MD,
      profile: structuredClone(DEFAULT_STYLE_PROFILE)
    })
  );
  ipcMain.handle('reference:analyze', async (_ev, payload) => {
    const analyzed = await pipeline.analyzeChannelReference(payload);
    return saveChannelReference(analyzed);
  });

  // Pipeline
  ipcMain.handle('pipeline:estimate', async (_ev, params) => estimateJobResources(params));
  ipcMain.handle('pipeline:list-projects', async () => pipeline.listProjects());
  ipcMain.handle('pipeline:load-project', async (_ev, id) => pipeline.loadProject(id));
  ipcMain.handle('pipeline:create-project', async (_ev, config) => pipeline.createProject(config));
  ipcMain.handle('pipeline:generate-outline', async (_ev, projectId) => pipeline.generateOutline(projectId));
  ipcMain.handle('pipeline:update-outline', async (_ev, { projectId, outline }) =>
    pipeline.updateOutlineParts(projectId, outline)
  );
  ipcMain.handle('pipeline:run', async (_ev, { projectId, opts }) => pipeline.runPipeline(projectId, opts));
  ipcMain.handle('pipeline:approve', async (_ev, { projectId, partIndex, stage }) =>
    pipeline.approveStage(projectId, partIndex, stage)
  );
  ipcMain.handle('pipeline:cancel', async () => {
    pipeline.cancelActiveJob();
    return true;
  });
  ipcMain.handle('pipeline:update-part', async (_ev, { projectId, partIndex, updates }) =>
    pipeline.updatePartData(projectId, partIndex, updates)
  );
  ipcMain.handle('pipeline:get-part-artifacts', async (_ev, { projectId, partIndex }) =>
    pipeline.getPartArtifacts(projectId, partIndex)
  );

  // App Updates (electron-updater)
  ipcMain.handle('app:check-updates', async () => {
    const currentVersion = app.getVersion();
    if (!app.isPackaged) {
      return {
        status: 'dev',
        version: currentVersion,
        message: `الإصدار الحالي v${currentVersion}. التحقق التلقائي من التحديثات يعمل في النسخة المثبتة (.exe) المرتبطة بإصدارات GitHub.`
      };
    }
    try {
      const result = await autoUpdater.checkForUpdates();
      const latest = result?.updateInfo?.version || currentVersion;
      if (latest === currentVersion) {
        return { status: 'latest', version: currentVersion, message: `أنت تستخدم أحدث إصدار بالفعل (v${currentVersion}).` };
      }
      return { status: 'available', version: latest, message: `يتوفر تحديث جديد v${latest}، جاري التنزيل...` };
    } catch (err) {
      return { status: 'error', version: currentVersion, message: translateArabicError(err) };
    }
  });

  ipcMain.handle('app:install-update', () => {
    if (app.isPackaged) {
      autoUpdater.quitAndInstall(false, true);
      return true;
    }
    return false;
  });
}

function setupAutoUpdaterEvents() {
  autoUpdater.on('checking-for-update', () => {
    broadcast('app:update-status', { status: 'checking', message: 'جاري التحقق من وجود تحديثات...' });
  });
  autoUpdater.on('update-available', (info) => {
    broadcast('app:update-status', { status: 'available', version: info?.version, message: `يتوفر تحديث جديد (v${info?.version})، جاري التنزيل...` });
  });
  autoUpdater.on('update-not-available', (info) => {
    broadcast('app:update-status', { status: 'latest', version: info?.version || app.getVersion(), message: `أنت تستخدم أحدث إصدار (v${app.getVersion()}).` });
  });
  autoUpdater.on('download-progress', (p) => {
    const pct = Math.round(p?.percent || 0);
    broadcast('app:update-status', { status: 'downloading', percent: pct, message: `جاري تنزيل التحديث: ${pct}%` });
  });
  autoUpdater.on('update-downloaded', (info) => {
    broadcast('app:update-status', { status: 'downloaded', version: info?.version, message: `تم تنزيل التحديث v${info?.version} وجاهز للتثبيت.` });
  });
  autoUpdater.on('error', (err) => {
    broadcast('app:update-status', { status: 'error', message: translateArabicError(err) });
  });
}

app.whenReady().then(async () => {
  await ensureUserDataDirs();
  registerIpcHandlers();
  setupAutoUpdaterEvents();
  createMainWindow();

  if (app.isPackaged) {
    try {
      autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    } catch {
      // Ignore update errors offline
    }
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  pipeline.cancelActiveJob();
  if (process.platform !== 'darwin') app.quit();
});
