import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_SETTINGS,
  DEFAULT_SCRIPT_STYLE_MD,
  DEFAULT_STYLE_PROFILE,
  maskSecret
} from '../src/shared/defaults.js';
import { THEME_PRESETS, getDefaultTheme, sanitizeTheme } from '../src/shared/themes.js';
import { calculatePartsPlan, estimateJobResources } from '../src/shared/parts.js';
import { alignTimingsToScript } from '../src/shared/timing-lcs.js';
import { validateAndRepairStoryboard, resolveIconsForStoryboard } from '../src/shared/storyboard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

// In-memory preview session state (browser preview only; Electron uses userData)
const previewState = {
  settings: structuredClone(DEFAULT_SETTINGS),
  theme: getDefaultTheme(),
  customPresets: [],
  reference: {
    styleMd: DEFAULT_SCRIPT_STYLE_MD,
    profile: structuredClone(DEFAULT_STYLE_PROFILE)
  },
  projects: new Map()
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function getMaskedSettingsPayload() {
  const masked = structuredClone(previewState.settings);
  masked.llm.geminiApiKey = maskSecret(masked.llm.geminiApiKey);
  masked.llm.openaiApiKey = maskSecret(masked.llm.openaiApiKey);
  masked.voice.elevenLabsApiKey = maskSecret(masked.voice.elevenLabsApiKey);
  masked.deepgram.apiKey = maskSecret(masked.deepgram.apiKey);
  return {
    settings: masked,
    keyStatus: {
      'llm.geminiApiKey': Boolean(previewState.settings.llm.geminiApiKey),
      'llm.openaiApiKey': Boolean(previewState.settings.llm.openaiApiKey),
      'voice.elevenLabsApiKey': Boolean(previewState.settings.voice.elevenLabsApiKey),
      'deepgram.apiKey': Boolean(previewState.settings.deepgram.apiKey)
    }
  };
}

async function handleApi(req, res, urlPath) {
  const body = req.method === 'POST' ? await readBody(req) : {};

  if (urlPath === '/api/health') return sendJson(res, 200, { ok: true });
  if (urlPath === '/api/settings/get') return sendJson(res, 200, getMaskedSettingsPayload());
  if (urlPath === '/api/settings/save') {
    if (body.llm) Object.assign(previewState.settings.llm, body.llm);
    if (body.voice) Object.assign(previewState.settings.voice, body.voice);
    if (body.deepgram) Object.assign(previewState.settings.deepgram, body.deepgram);
    if (body.video) Object.assign(previewState.settings.video, body.video);
    if (body.approvals) Object.assign(previewState.settings.approvals, body.approvals);
    return sendJson(res, 200, getMaskedSettingsPayload());
  }
  if (urlPath === '/api/settings/test-llm') {
    return sendJson(res, 200, { ok: true, reply: 'جاهز (معاينة الويب — شغّل التطبيق على ويندوز للاتصال المباشر)' });
  }
  if (urlPath === '/api/theme/get') {
    return sendJson(res, 200, { theme: previewState.theme, presets: [...THEME_PRESETS, ...previewState.customPresets] });
  }
  if (urlPath === '/api/theme/save') {
    previewState.theme = sanitizeTheme(body);
    return sendJson(res, 200, previewState.theme);
  }
  if (urlPath === '/api/theme/save-preset') {
    previewState.customPresets.push({
      id: `custom-${Date.now()}`,
      name: body.name || 'قالب مخصص',
      builtin: false,
      theme: sanitizeTheme(body.theme)
    });
    return sendJson(res, 200, { theme: previewState.theme, presets: [...THEME_PRESETS, ...previewState.customPresets] });
  }
  if (urlPath === '/api/theme/delete-preset') {
    previewState.customPresets = previewState.customPresets.filter((p) => p.id !== body.id);
    return sendJson(res, 200, { theme: previewState.theme, presets: [...THEME_PRESETS, ...previewState.customPresets] });
  }
  if (urlPath === '/api/reference/get') return sendJson(res, 200, previewState.reference);
  if (urlPath === '/api/reference/save') {
    if (typeof body.styleMd === 'string') previewState.reference.styleMd = body.styleMd;
    if (body.profile) previewState.reference.profile = body.profile;
    return sendJson(res, 200, previewState.reference);
  }
  if (urlPath === '/api/reference/reset') {
    previewState.reference = {
      styleMd: DEFAULT_SCRIPT_STYLE_MD,
      profile: structuredClone(DEFAULT_STYLE_PROFILE)
    };
    return sendJson(res, 200, previewState.reference);
  }
  if (urlPath === '/api/reference/analyze') {
    return sendJson(res, 200, previewState.reference);
  }
  if (urlPath === '/api/pipeline/estimate') {
    return sendJson(res, 200, estimateJobResources(body));
  }
  if (urlPath === '/api/pipeline/list-projects') {
    return sendJson(res, 200, Array.from(previewState.projects.values()));
  }
  if (urlPath === '/api/pipeline/load-project') {
    return sendJson(res, 200, previewState.projects.get(body.id) || null);
  }
  if (urlPath === '/api/pipeline/create-project') {
    const id = `proj_${Date.now()}`;
    const plan = calculatePartsPlan({
      totalMinutes: body.durationMinutes || 5,
      partLengthMinutes: body.partLengthMinutes || 2,
      wordsPerSecond: previewState.settings.video.wordsPerSecond || 2.5
    });
    const proj = {
      id,
      topic: body.topic || 'موضوع علمي',
      durationMinutes: Number(body.durationMinutes || 5),
      partLengthMinutes: Number(body.partLengthMinutes || 2),
      dialect: body.dialect || 'egyptian',
      voiceMode: body.voiceMode || 'elevenlabs',
      dryRun: true,
      outline: {
        status: 'idle',
        title: body.topic || '',
        hook: '',
        parts: plan.parts.map((p) => ({ index: p.index, title: `الفصل ${p.index}`, goal: '', key_points: [], target_words: p.targetWords }))
      },
      parts: [],
      assemble: { status: 'idle', log: [] }
    };
    previewState.projects.set(id, proj);
    return sendJson(res, 200, proj);
  }
  if (urlPath === '/api/pipeline/generate-outline') {
    const proj = previewState.projects.get(body.projectId);
    if (!proj) return sendJson(res, 404, { error: 'المشروع غير موجود' });
    const plan = calculatePartsPlan({
      totalMinutes: proj.durationMinutes,
      partLengthMinutes: proj.partLengthMinutes
    });
    proj.outline = {
      status: 'done',
      title: `السر العلمي وراء: ${proj.topic}`,
      hook: `تخيل إن ${proj.topic} بيحصل في جسمك كل ثانية من غير ما تحس، عارف ليه؟`,
      parts: plan.parts.map((p, i) => ({
        index: i + 1,
        title: i === 0 ? 'الخطفة واللغز اليومي' : i === plan.parts.length - 1 ? 'الصورة الكاملة والخاتمة' : `الآلية العلمية (${i + 1})`,
        goal: `تفسير ${proj.topic} بتشبيه عملي بسيط`,
        key_points: ['ملاحظة يومية', 'عارف ليه؟', 'تشبيه ومقارنة رقمية'],
        target_words: p.targetWords
      }))
    };
    proj.parts = proj.outline.parts.map((op, i) => ({
      index: i + 1,
      title: op.title,
      goal: op.goal,
      key_points: op.key_points,
      target_words: op.target_words,
      stages: {
        script: { status: 'idle', log: [] },
        voice: { status: 'idle', log: [] },
        timing: { status: 'idle', log: [] },
        storyboard: { status: 'idle', log: [] },
        render: { status: 'idle', log: [] }
      },
      script: '',
      sources: [],
      duration: 0,
      weakWordsCount: 0
    }));
    return sendJson(res, 200, proj);
  }
  if (urlPath === '/api/pipeline/update-outline') {
    const proj = previewState.projects.get(body.projectId);
    if (!proj) return sendJson(res, 404, { error: 'المشروع غير موجود' });
    proj.outline.title = body.outline?.title || proj.outline.title;
    proj.outline.hook = body.outline?.hook || proj.outline.hook;
    proj.outline.parts = (body.outline?.parts || []).map((p, i) => ({ ...p, index: i + 1 }));
    proj.parts = proj.outline.parts.map((op, i) => ({
      index: i + 1,
      title: op.title,
      goal: op.goal,
      key_points: op.key_points || [],
      target_words: op.target_words || 250,
      stages: proj.parts[i]?.stages || {
        script: { status: 'idle', log: [] },
        voice: { status: 'idle', log: [] },
        timing: { status: 'idle', log: [] },
        storyboard: { status: 'idle', log: [] },
        render: { status: 'idle', log: [] }
      },
      script: proj.parts[i]?.script || '',
      sources: proj.parts[i]?.sources || [],
      duration: proj.parts[i]?.duration || 0,
      weakWordsCount: proj.parts[i]?.weakWordsCount || 0
    }));
    return sendJson(res, 200, proj);
  }
  if (urlPath === '/api/pipeline/run') {
    const proj = previewState.projects.get(body.projectId);
    if (!proj) return sendJson(res, 404, { error: 'المشروع غير موجود' });
    const iconLib = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'assets/icons/icons.json'), 'utf8'));
    for (let i = 0; i < proj.parts.length; i++) {
      const p = proj.parts[i];
      p.script = `${proj.outline.hook} عارف ليه؟ لأن ${proj.topic} بيشتغل بتوازن دقيق جداً جوه جسمك.`;
      const words = p.script.split(/\s+/).map((w, idx) => ({ word: w, start: idx * 0.4, end: (idx + 1) * 0.4 }));
      const aligned = alignTimingsToScript(p.script, words);
      const sb = validateAndRepairStoryboard({ scenes: [{ type: i === 0 ? 'intro' : 'concept', template: 'orbit', at: 0, title: p.title, icons: ['brain', 'atom'] }] }, { words: aligned.alignedWords, partIndex: i, totalParts: proj.parts.length });
      resolveIconsForStoryboard(sb, iconLib);
      p.duration = aligned.alignedWords.length * 0.4;
      p.weakWordsCount = aligned.weakIndices.length;
      p._artifacts = { script: { title: p.title, script: p.script, sources: [] }, timing: aligned, storyboard: sb };
      for (const s of ['script', 'voice', 'timing', 'storyboard', 'render']) {
        p.stages[s].status = 'done';
      }
    }
    proj.assemble = {
      status: 'done',
      log: ['معاينة الويب: تم التحقق من المراحل. للتصدير الفعلي لملف MP4 شغّل التطبيق عبر start-dev.bat على ويندوز.'],
      youtubeMeta: {
        titles: [proj.outline.title, `عارف ليه؟ ${proj.topic}`, `السر العلمي: ${proj.topic}`],
        description: `${proj.outline.hook}\n\n(معاينة ويب — التصدير الفعلي يتم عبر تطبيق Electron + FFmpeg على ويندوز)`
      }
    };
    return sendJson(res, 200, proj);
  }
  if (urlPath === '/api/pipeline/get-part-artifacts') {
    const proj = previewState.projects.get(body.projectId);
    const part = proj?.parts?.[body.partIndex];
    return sendJson(res, 200, part?._artifacts || {});
  }
  if (urlPath === '/api/app/check-updates') {
    return sendJson(res, 200, {
      status: 'latest',
      version: '1.0.0',
      message: 'الإصدار الحالي v1.0.0. عند نشر تحديث مستقبلي على GitHub Releases سيعمل التحديث تلقائياً في نسخة ويندوز المثبتة.'
    });
  }

  return sendJson(res, 200, { ok: true });
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
    let urlPath = decodeURIComponent(reqUrl.pathname);

    if (urlPath.startsWith('/api/')) {
      return await handleApi(req, res, urlPath);
    }

    if (urlPath === '/' || urlPath === '/index.html') {
      res.writeHead(302, { Location: '/src/ui/index.html' });
      res.end();
      return;
    }

    const safeRel = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
    const filePath = path.join(ROOT_DIR, safeRel);
    if (!filePath.startsWith(ROOT_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Studio Long v1 web preview server listening on http://0.0.0.0:${PORT}`);
});
