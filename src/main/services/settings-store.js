import fs from 'node:fs/promises';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SCRIPT_STYLE_MD,
  DEFAULT_STYLE_PROFILE,
  maskSecret
} from '../../shared/defaults.js';
import { THEME_PRESETS, getDefaultTheme, sanitizeTheme } from '../../shared/themes.js';

const SECRET_PATHS = [
  ['llm', 'geminiApiKey'],
  ['llm', 'openaiApiKey'],
  ['voice', 'elevenLabsApiKey'],
  ['deepgram', 'apiKey']
];

function getDeep(obj, keys) {
  return keys.reduce((acc, k) => (acc && typeof acc === 'object' ? acc[k] : undefined), obj);
}

function setDeep(obj, keys, val) {
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (!cur[keys[i]] || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = val;
}

function encryptSecret(plain) {
  if (!plain || typeof plain !== 'string') return '';
  if (plain.startsWith('enc:') || plain.startsWith('plain:')) return plain;
  try {
    if (safeStorage?.isEncryptionAvailable?.()) {
      const buf = safeStorage.encryptString(plain);
      return 'enc:' + buf.toString('base64');
    }
  } catch {
    // Fallback if OS keyring unavailable
  }
  return 'plain:' + Buffer.from(plain, 'utf8').toString('base64');
}

function decryptSecret(stored) {
  if (!stored || typeof stored !== 'string') return '';
  if (stored.startsWith('enc:')) {
    try {
      if (safeStorage?.isEncryptionAvailable?.()) {
        const buf = Buffer.from(stored.slice(4), 'base64');
        return safeStorage.decryptString(buf);
      }
    } catch {
      return '';
    }
  }
  if (stored.startsWith('plain:')) {
    try {
      return Buffer.from(stored.slice(6), 'base64').toString('utf8');
    } catch {
      return '';
    }
  }
  return stored;
}

export function getUserDataDirs() {
  const base = app.getPath('userData');
  return {
    base,
    settingsFile: path.join(base, 'settings.json'),
    themeFile: path.join(base, 'theme.json'),
    presetsFile: path.join(base, 'custom-presets.json'),
    projectsDir: path.join(base, 'projects'),
    referencesDir: path.join(base, 'references'),
    styleMdFile: path.join(base, 'references', 'script-style.md'),
    styleProfileFile: path.join(base, 'references', 'style-profile.json')
  };
}

export async function ensureUserDataDirs() {
  const dirs = getUserDataDirs();
  await fs.mkdir(dirs.projectsDir, { recursive: true });
  await fs.mkdir(dirs.referencesDir, { recursive: true });
  return dirs;
}

function mergeDefaults(target, defaults) {
  const out = structuredClone(defaults);
  if (!target || typeof target !== 'object') return out;
  for (const [k, v] of Object.entries(target)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object') {
      out[k] = mergeDefaults(v, out[k]);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export async function loadRawSettings() {
  const dirs = await ensureUserDataDirs();
  let parsed = {};
  try {
    const raw = await fs.readFile(dirs.settingsFile, 'utf8');
    parsed = JSON.parse(raw);
  } catch {
    parsed = {};
  }
  const merged = mergeDefaults(parsed, DEFAULT_SETTINGS);
  for (const keyPath of SECRET_PATHS) {
    const val = getDeep(merged, keyPath);
    setDeep(merged, keyPath, decryptSecret(val));
  }
  return merged;
}

export async function loadMaskedSettingsForUI() {
  const raw = await loadRawSettings();
  const masked = structuredClone(raw);
  const keyStatus = {};
  for (const keyPath of SECRET_PATHS) {
    const secret = getDeep(raw, keyPath) || '';
    setDeep(masked, keyPath, maskSecret(secret));
    keyStatus[keyPath.join('.')] = Boolean(secret);
  }
  return { settings: masked, keyStatus };
}

export async function saveSettingsFromUI(incoming) {
  const dirs = await ensureUserDataDirs();
  const current = await loadRawSettings();
  const next = mergeDefaults(incoming, current);

  // Preserve existing secrets if UI sent masked string or omitted change
  for (const keyPath of SECRET_PATHS) {
    const incomingVal = getDeep(incoming, keyPath);
    const currentVal = getDeep(current, keyPath);
    if (incomingVal === undefined) {
      setDeep(next, keyPath, currentVal);
    } else if (typeof incomingVal === 'string' && incomingVal.includes('••••')) {
      setDeep(next, keyPath, currentVal);
    } else {
      setDeep(next, keyPath, String(incomingVal || '').trim());
    }
  }

  const toPersist = structuredClone(next);
  for (const keyPath of SECRET_PATHS) {
    const plain = getDeep(next, keyPath);
    setDeep(toPersist, keyPath, encryptSecret(plain));
  }

  await fs.writeFile(dirs.settingsFile, JSON.stringify(toPersist, null, 2), 'utf8');
  return loadMaskedSettingsForUI();
}

export async function loadThemeState() {
  const dirs = await ensureUserDataDirs();
  let theme = getDefaultTheme();
  try {
    const raw = await fs.readFile(dirs.themeFile, 'utf8');
    theme = sanitizeTheme(JSON.parse(raw));
  } catch {
    theme = getDefaultTheme();
  }

  let customPresets = [];
  try {
    const raw = await fs.readFile(dirs.presetsFile, 'utf8');
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      customPresets = arr.map((p) => ({
        id: String(p.id || `custom-${Date.now()}`),
        name: String(p.name || 'قالب مخصص'),
        builtin: false,
        theme: sanitizeTheme(p.theme)
      }));
    }
  } catch {
    customPresets = [];
  }

  return {
    theme,
    presets: [...THEME_PRESETS, ...customPresets]
  };
}

export async function saveActiveTheme(theme) {
  const dirs = await ensureUserDataDirs();
  const clean = sanitizeTheme(theme);
  await fs.writeFile(dirs.themeFile, JSON.stringify(clean, null, 2), 'utf8');
  return clean;
}

export async function saveCustomPreset(name, theme) {
  const dirs = await ensureUserDataDirs();
  const state = await loadThemeState();
  const customOnly = state.presets.filter((p) => !p.builtin);
  const entry = {
    id: `custom-${Date.now()}`,
    name: String(name || 'قالب مخصص').trim() || 'قالب مخصص',
    builtin: false,
    theme: sanitizeTheme(theme)
  };
  customOnly.push(entry);
  await fs.writeFile(dirs.presetsFile, JSON.stringify(customOnly, null, 2), 'utf8');
  return loadThemeState();
}

export async function deleteCustomPreset(id) {
  const dirs = await ensureUserDataDirs();
  const state = await loadThemeState();
  const remaining = state.presets.filter((p) => !p.builtin && p.id !== id);
  await fs.writeFile(dirs.presetsFile, JSON.stringify(remaining, null, 2), 'utf8');
  return loadThemeState();
}

export async function loadChannelReference() {
  const dirs = await ensureUserDataDirs();
  let styleMd = DEFAULT_SCRIPT_STYLE_MD;
  let profile = structuredClone(DEFAULT_STYLE_PROFILE);

  try {
    styleMd = await fs.readFile(dirs.styleMdFile, 'utf8');
  } catch {
    await fs.writeFile(dirs.styleMdFile, styleMd, 'utf8');
  }
  try {
    profile = JSON.parse(await fs.readFile(dirs.styleProfileFile, 'utf8'));
  } catch {
    await fs.writeFile(dirs.styleProfileFile, JSON.stringify(profile, null, 2), 'utf8');
  }

  return { styleMd, profile, paths: { styleMdFile: dirs.styleMdFile, styleProfileFile: dirs.styleProfileFile } };
}

export async function saveChannelReference({ styleMd, profile }) {
  const dirs = await ensureUserDataDirs();
  if (typeof styleMd === 'string') {
    await fs.writeFile(dirs.styleMdFile, styleMd, 'utf8');
  }
  if (profile && typeof profile === 'object') {
    await fs.writeFile(dirs.styleProfileFile, JSON.stringify(profile, null, 2), 'utf8');
  }
  return loadChannelReference();
}
