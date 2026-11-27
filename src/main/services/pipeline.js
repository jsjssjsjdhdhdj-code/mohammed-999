import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DIALECTS,
  DEFAULT_SERIES_QUESTION,
  translateArabicError
} from '../../shared/defaults.js';
import { calculatePartsPlan } from '../../shared/parts.js';
import {
  alignTimingsToScript,
  generateSRT,
  generateChaptersText
} from '../../shared/timing-lcs.js';
import {
  validateAndRepairStoryboard,
  resolveIconsForStoryboard
} from '../../shared/storyboard.js';
import {
  loadRawSettings,
  loadThemeState,
  loadChannelReference,
  getUserDataDirs
} from './settings-store.js';
import { generateWithLLM, extractJsonFromLlmText } from './llm.js';
import { synthesizePartElevenLabs } from './elevenlabs.js';
import { transcribeWithDeepgram } from './deepgram.js';
import {
  mixPartAudio,
  assembleFinalVideo,
  probeAudioDuration,
  extractAudioSlice
} from './audio.js';
import { renderPartWithOffscreenWindow } from './offscreen-renderer.js';
import {
  mockGenerateOutline,
  mockGeneratePartScript,
  mockSynthesizePartVoice,
  mockGenerateStoryboard,
  mockGenerateYouTubeMeta,
  mockAnalyzeReference
} from './mock-services.js';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICONS_PATH = path.resolve(__dirname, '../../../assets/icons/icons.json');

let cachedIconLibrary = null;
async function getIconLibrary() {
  if (!cachedIconLibrary) {
    cachedIconLibrary = JSON.parse(await fs.readFile(ICONS_PATH, 'utf8'));
  }
  return cachedIconLibrary;
}

const STAGES = ['script', 'voice', 'timing', 'storyboard', 'render'];

function createEmptyPart(index, outlinePart = {}) {
  return {
    index,
    title: outlinePart.title || `الفصل ${index}`,
    goal: outlinePart.goal || '',
    key_points: Array.isArray(outlinePart.key_points) ? outlinePart.key_points : [],
    target_words: Number(outlinePart.target_words) || 250,
    stages: {
      script: { status: 'idle', log: [] },
      voice: { status: 'idle', log: [] },
      timing: { status: 'idle', log: [] },
      storyboard: { status: 'idle', log: [] },
      render: { status: 'idle', log: [] }
    },
    script: '',
    sources: [],
    audioPath: '',
    duration: 0,
    weakWordsCount: 0,
    mp4Path: ''
  };
}

function parseTitleScriptSources(rawText, fallbackTitle) {
  const txt = String(rawText || '').trim();
  const titleMatch = txt.match(/TITLE\s*:\s*(.+)/i);
  const scriptMatch = txt.match(/SCRIPT\s*:\s*([\s\S]*?)(?=\n\s*SOURCES\s*:|$)/i);
  const sourcesMatch = txt.match(/SOURCES\s*:\s*([\s\S]*)$/i);

  const title = titleMatch ? titleMatch[1].trim() : fallbackTitle;
  const script = scriptMatch
    ? scriptMatch[1].trim()
    : txt.replace(/^TITLE\s*:.*$/im, '').replace(/SOURCES\s*:[\s\S]*$/i, '').trim();

  const sources = sourcesMatch
    ? sourcesMatch[1]
        .split(/\r?\n/)
        .map((l) => l.replace(/^[-*•\d.]+\s*/, '').trim())
        .filter(Boolean)
    : [];

  return { title, script, sources };
}

export class StudioPipelineManager {
  constructor(emitEvent) {
    this.emitEvent = emitEvent;
    this.activeAbort = null;
    this.approvalResolvers = new Map();
    this.runningProjectId = null;
  }

  emit(channel, payload) {
    this.emitEvent?.(channel, payload);
  }

  getProjectDir(projectId) {
    const { projectsDir } = getUserDataDirs();
    return path.join(projectsDir, projectId);
  }

  async listProjects() {
    const { projectsDir } = getUserDataDirs();
    await fs.mkdir(projectsDir, { recursive: true });
    const entries = await fs.readdir(projectsDir, { withFileTypes: true });
    const projects = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      try {
        const raw = await fs.readFile(path.join(projectsDir, ent.name, 'project.json'), 'utf8');
        const p = JSON.parse(raw);
        projects.push({
          id: p.id,
          topic: p.topic,
          durationMinutes: p.durationMinutes,
          updatedAt: p.updatedAt,
          assembleStatus: p.assemble?.status || 'idle',
          partsCount: p.parts?.length || 0
        });
      } catch {
        // skip corrupt folder
      }
    }
    return projects.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  async loadProject(projectId) {
    const file = path.join(this.getProjectDir(projectId), 'project.json');
    const raw = await fs.readFile(file, 'utf8');
    return JSON.parse(raw);
  }

  async saveProject(project) {
    const dir = this.getProjectDir(project.id);
    await fs.mkdir(dir, { recursive: true });
    project.updatedAt = new Date().toISOString();
    await fs.writeFile(path.join(dir, 'project.json'), JSON.stringify(project, null, 2), 'utf8');
    this.emit('pipeline:project-updated', project);
    return project;
  }

  async createProject(config) {
    const settings = await loadRawSettings();
    const id = `proj_${Date.now()}`;
    const durationMinutes = Number(config.durationMinutes || settings.video.defaultDurationMinutes || 5);
    const partLengthMinutes = Number(config.partLengthMinutes || settings.video.partLengthMinutes || 2);
    const plan = calculatePartsPlan({
      totalMinutes: durationMinutes,
      partLengthMinutes,
      wordsPerSecond: settings.video.wordsPerSecond || 2.5
    });

    const project = {
      id,
      topic: String(config.topic || '').trim(),
      durationMinutes,
      partLengthMinutes,
      dialect: config.dialect || settings.video.dialect || 'egyptian',
      voiceMode: config.voiceMode || 'elevenlabs', // 'elevenlabs' | 'upload'
      uploadedVoicePath: config.uploadedVoicePath || '',
      musicPath: config.musicPath || '',
      dryRun: Boolean(config.dryRun),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      outline: {
        status: 'idle',
        title: '',
        hook: '',
        parts: plan.parts.map((p) => ({
          index: p.index,
          title: `الفصل ${p.index}`,
          goal: '',
          key_points: [],
          target_words: p.targetWords
        }))
      },
      parts: [],
      assemble: {
        status: 'idle',
        log: [],
        finalMp4Path: '',
        srtPath: '',
        thumbnailPath: '',
        chaptersPath: '',
        youtubeMeta: null
      }
    };

    return this.saveProject(project);
  }

  getPartDir(projectId, partIndex) {
    return path.join(this.getProjectDir(projectId), 'parts', `part_${partIndex}`);
  }

  async appendStageLog(project, partIndex, stage, line) {
    const ts = new Date().toLocaleTimeString('en-GB', { hour12: false });
    const entry = `[${ts}] ${line}`;
    if (partIndex === null) {
      project.assemble.log.push(entry);
      if (project.assemble.log.length > 80) project.assemble.log.shift();
    } else {
      const part = project.parts[partIndex];
      if (part) {
        part.stages[stage].log.push(entry);
        if (part.stages[stage].log.length > 80) part.stages[stage].log.shift();
      }
    }
    this.emit('pipeline:log', { projectId: project.id, partIndex, stage, line: entry });
  }

  async generateOutline(projectId) {
    const project = await this.loadProject(projectId);
    const settings = await loadRawSettings();
    const { styleMd } = await loadChannelReference();
    const plan = calculatePartsPlan({
      totalMinutes: project.durationMinutes,
      partLengthMinutes: project.partLengthMinutes,
      wordsPerSecond: settings.video.wordsPerSecond || 2.5
    });

    const dialectObj = DIALECTS.find((d) => d.id === project.dialect) || DIALECTS[0];
    const seriesQuestion = settings.video.seriesQuestion || DEFAULT_SERIES_QUESTION;

    this.activeAbort = new AbortController();
    const signal = this.activeAbort.signal;

    project.outline.status = 'running';
    await this.saveProject(project);

    try {
      let outlineJson;
      if (project.dryRun) {
        outlineJson = await mockGenerateOutline({
          topic: project.topic,
          totalMinutes: project.durationMinutes,
          partLengthMinutes: project.partLengthMinutes,
          wordsPerSecond: settings.video.wordsPerSecond,
          dialect: project.dialect,
          seriesQuestion,
          signal,
          onChunk: (chunk) => this.emit('pipeline:llm-stream', { projectId, stage: 'outline', chunk })
        });
      } else {
        const systemPrompt = `أنت كاتب ومخرج أفلام علمية وثائقية طويلة على يوتيوب.
${dialectObj.instruction}

دليل أسلوب القناة:
${styleMd}

أعد النتيجة بصيغة JSON صالحة فقط بدون أي نص إضافي خارج الـ JSON.`;

        const userPrompt = `صمم خطة (Outline) لفيديو علمي طويل مدته ${project.durationMinutes} دقيقة عن الموضوع التالي:
"${project.topic}"

عدد الفصول المطلوب بالضبط: ${plan.numParts} فصل.
توزيع الكلمات المستهدف لكل فصل:
${plan.parts.map((p) => `- الفصل ${p.index}: ${p.targetWords} كلمة`).join('\n')}

يجب أن يتبع الفيديو قوساً درامياً متكاملاً:
(جذب انتباه Hook في الفصل الأول -> بناء الفكرة -> التعمق العلمي -> مفاجأة أو نقطة تحول -> تلخيص وختام وسؤال فضولي في الفصل الأخير).
استخدم سؤال السلسلة المتكرر «${seriesQuestion}» في بنية السرد.

أرجع JSON بهذا الشكل بالضبط:
{
  "title": "عنوان رئيسي جذاب للفيديو",
  "hook": "جملة افتتاحية قوية ومباشرة",
  "parts": [
    {
      "title": "عنوان الفصل",
      "goal": "الهدف السردي والعلمي من الفصل",
      "key_points": ["نقطة 1", "نقطة 2", "نقطة 3"],
      "target_words": 300
    }
  ]
}`;

        const raw = await generateWithLLM(settings.llm, {
          systemPrompt,
          userPrompt,
          temperature: 0.7,
          responseMimeType: settings.llm.provider === 'gemini' ? 'application/json' : undefined,
          signal,
          onChunk: (chunk) => this.emit('pipeline:llm-stream', { projectId, stage: 'outline', chunk })
        });
        outlineJson = extractJsonFromLlmText(raw);
      }

      const rawParts = Array.isArray(outlineJson.parts) ? outlineJson.parts : [];
      const normalizedParts = rawParts.map((p, idx) => ({
        index: idx + 1,
        title: String(p.title || `الفصل ${idx + 1}`).trim(),
        goal: String(p.goal || '').trim(),
        key_points: Array.isArray(p.key_points) ? p.key_points.map((x) => String(x)) : [],
        target_words: Number(p.target_words) || plan.parts[idx]?.targetWords || 280
      }));

      project.outline = {
        status: 'done',
        title: String(outlineJson.title || project.topic).trim(),
        hook: String(outlineJson.hook || '').trim(),
        parts: normalizedParts
      };
      project.parts = normalizedParts.map((op, i) => createEmptyPart(i + 1, op));

      await this.saveProject(project);
      return project;
    } catch (err) {
      project.outline.status = 'error';
      await this.saveProject(project);
      throw new Error(translateArabicError(err));
    } finally {
      this.activeAbort = null;
    }
  }

  async updateOutlineParts(projectId, outlineData) {
    const project = await this.loadProject(projectId);
    const parts = (outlineData.parts || []).map((p, i) => ({
      index: i + 1,
      title: String(p.title || `الفصل ${i + 1}`).trim(),
      goal: String(p.goal || '').trim(),
      key_points: Array.isArray(p.key_points) ? p.key_points : [],
      target_words: Math.max(50, Number(p.target_words) || 250)
    }));

    if (typeof outlineData.dryRun === 'boolean') project.dryRun = outlineData.dryRun;
    if (typeof outlineData.musicPath === 'string') project.musicPath = outlineData.musicPath;
    if (typeof outlineData.uploadedVoicePath === 'string') project.uploadedVoicePath = outlineData.uploadedVoicePath;
    if (typeof outlineData.dialect === 'string') project.dialect = outlineData.dialect;
    if (typeof outlineData.voiceMode === 'string') project.voiceMode = outlineData.voiceMode;

    project.outline.title = String(outlineData.title || project.outline.title || project.topic);
    project.outline.hook = String(outlineData.hook || project.outline.hook || '');
    project.outline.parts = parts;
    project.outline.status = 'done';
    project.parts = parts.map((op, i) => {
      const existing = project.parts[i];
      if (existing && existing.title === op.title && existing.stages.script.status === 'done') {
        return { ...existing, index: i + 1, target_words: op.target_words, goal: op.goal, key_points: op.key_points };
      }
      return createEmptyPart(i + 1, op);
    });

    return this.saveProject(project);
  }

  async waitForApprovalIfNeeded(project, partIndex, stage, settings) {
    if (settings.approvals?.[stage] !== 'wait') return;
    if (partIndex !== null) {
      project.parts[partIndex].stages[stage].status = 'review';
    } else {
      project.assemble.status = 'review';
    }
    await this.saveProject(project);
    this.emit('pipeline:awaiting-approval', { projectId: project.id, partIndex, stage });

    const key = `${project.id}:${partIndex}:${stage}`;
    await new Promise((resolve, reject) => {
      this.approvalResolvers.set(key, { resolve, reject });
    });
  }

  approveStage(projectId, partIndex, stage) {
    const key = `${projectId}:${partIndex}:${stage}`;
    const entry = this.approvalResolvers.get(key);
    if (entry) {
      this.approvalResolvers.delete(key);
      entry.resolve();
      return true;
    }
    return false;
  }

  cancelActiveJob() {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    for (const [key, entry] of this.approvalResolvers.entries()) {
      entry.reject(new Error('Aborted'));
      this.approvalResolvers.delete(key);
    }
    this.runningProjectId = null;
  }

  async runPipeline(projectId, { fromPartIndex = 0, singlePartIndex = null, singleFromStage = null } = {}) {
    if (this.runningProjectId) {
      throw new Error('توجد عملية إنتاج قيد التشغيل حالياً.');
    }
    this.runningProjectId = projectId;
    this.activeAbort = new AbortController();
    const signal = this.activeAbort.signal;

    let project = await this.loadProject(projectId);
    const settings = await loadRawSettings();
    const { theme } = await loadThemeState();
    const { styleMd } = await loadChannelReference();
    const iconLibrary = await getIconLibrary();

    if (!project.parts || project.parts.length === 0) {
      if (project.outline?.parts?.length > 0) {
        project.parts = project.outline.parts.map((op, i) => createEmptyPart(i + 1, op));
        await this.saveProject(project);
      } else {
        throw new Error('قم بتوليد خطة الفيديو (Outline) أولاً.');
      }
    }

    try {
      const startIdx = singlePartIndex !== null ? singlePartIndex : fromPartIndex;
      const endIdx = singlePartIndex !== null ? singlePartIndex : project.parts.length - 1;

      // If single-part rerun requested from a specific stage, reset from that stage onward for that part
      if (singlePartIndex !== null && singleFromStage) {
        const sPos = STAGES.indexOf(singleFromStage);
        if (sPos !== -1) {
          for (let k = sPos; k < STAGES.length; k++) {
            project.parts[singlePartIndex].stages[STAGES[k]].status = 'idle';
          }
          project.assemble.status = 'idle';
          await this.saveProject(project);
        }
      }

      for (let pIdx = startIdx; pIdx <= endIdx; pIdx++) {
        if (signal.aborted) throw new Error('Aborted');
        const part = project.parts[pIdx];
        const partDir = this.getPartDir(project.id, part.index);
        await fs.mkdir(partDir, { recursive: true });

        // 1. SCRIPT
        if (part.stages.script.status !== 'done') {
          part.stages.script.status = 'running';
          await this.appendStageLog(project, pIdx, 'script', `كتابة سكربت الفصل ${part.index}...`);
          await this.saveProject(project);

          await this.executePartScript(project, pIdx, settings, styleMd, signal);
          await this.waitForApprovalIfNeeded(project, pIdx, 'script', settings);
          project = await this.loadProject(project.id);
          project.parts[pIdx].stages.script.status = 'done';
          await this.saveProject(project);
        }

        // 2. VOICE
        if (project.parts[pIdx].stages.voice.status !== 'done') {
          project.parts[pIdx].stages.voice.status = 'running';
          await this.appendStageLog(project, pIdx, 'voice', `تجهيز الصوت للفصل ${part.index}...`);
          await this.saveProject(project);

          await this.executePartVoice(project, pIdx, settings, signal);
          await this.waitForApprovalIfNeeded(project, pIdx, 'voice', settings);
          project = await this.loadProject(project.id);
          project.parts[pIdx].stages.voice.status = 'done';
          await this.saveProject(project);
        }

        // 3. TIMING
        if (project.parts[pIdx].stages.timing.status !== 'done') {
          project.parts[pIdx].stages.timing.status = 'running';
          await this.appendStageLog(project, pIdx, 'timing', 'مزامنة الكلمات بخوارزمية LCS...');
          await this.saveProject(project);

          await this.executePartTiming(project, pIdx);
          await this.waitForApprovalIfNeeded(project, pIdx, 'timing', settings);
          project = await this.loadProject(project.id);
          project.parts[pIdx].stages.timing.status = 'done';
          await this.saveProject(project);
        }

        // 4. STORYBOARD (+ self-review)
        if (project.parts[pIdx].stages.storyboard.status !== 'done') {
          project.parts[pIdx].stages.storyboard.status = 'running';
          await this.appendStageLog(project, pIdx, 'storyboard', 'تصميم الستوري بورد والمراجعة الذاتية...');
          await this.saveProject(project);

          await this.executePartStoryboard(project, pIdx, settings, iconLibrary, signal);
          await this.waitForApprovalIfNeeded(project, pIdx, 'storyboard', settings);
          project = await this.loadProject(project.id);
          project.parts[pIdx].stages.storyboard.status = 'done';
          await this.saveProject(project);
        }

        // 5. RENDER
        if (project.parts[pIdx].stages.render.status !== 'done') {
          project.parts[pIdx].stages.render.status = 'running';
          await this.appendStageLog(project, pIdx, 'render', `بدء رندر الفصل ${part.index} (${settings.video.fps || 24} fps)...`);
          await this.saveProject(project);

          await this.executePartRender(project, pIdx, settings, theme, iconLibrary, signal);
          await this.waitForApprovalIfNeeded(project, pIdx, 'render', settings);
          project = await this.loadProject(project.id);
          project.parts[pIdx].stages.render.status = 'done';
          await this.saveProject(project);
        }
      }

      // 6. FINAL ASSEMBLE (if all parts rendered)
      const allPartsDone = project.parts.every((p) => p.stages.render.status === 'done');
      if (allPartsDone && project.assemble.status !== 'done') {
        project.assemble.status = 'running';
        await this.appendStageLog(project, null, 'assemble', 'تجميع الفيديو النهائي وتصدير SRT والغلاف والفصول...');
        await this.saveProject(project);

        await this.executeAssemble(project, settings, signal);
        project.assemble.status = 'done';
        await this.saveProject(project);
      }

      return project;
    } catch (err) {
      const msg = translateArabicError(err);
      // Mark running stages as error
      for (const p of project.parts) {
        for (const st of STAGES) {
          if (p.stages[st].status === 'running' || p.stages[st].status === 'review') {
            p.stages[st].status = 'error';
            p.stages[st].log.push(`[خطأ] ${msg}`);
          }
        }
      }
      if (project.assemble.status === 'running') {
        project.assemble.status = 'error';
        project.assemble.log.push(`[خطأ] ${msg}`);
      }
      await this.saveProject(project);
      throw new Error(msg);
    } finally {
      this.activeAbort = null;
      this.runningProjectId = null;
    }
  }

  async executePartScript(project, pIdx, settings, styleMd, signal) {
    const part = project.parts[pIdx];
    const partDir = this.getPartDir(project.id, part.index);
    const dialectObj = DIALECTS.find((d) => d.id === project.dialect) || DIALECTS[0];
    const seriesQuestion = settings.video.seriesQuestion || DEFAULT_SERIES_QUESTION;

    let result;
    if (project.dryRun) {
      result = await mockGeneratePartScript({
        topic: project.topic,
        part,
        partIndex: pIdx,
        totalParts: project.parts.length,
        dialect: project.dialect,
        seriesQuestion,
        signal,
        onChunk: (chunk) => this.emit('pipeline:llm-stream', { projectId: project.id, partIndex: pIdx, stage: 'script', chunk })
      });
    } else {
      const prevTexts = project.parts
        .slice(0, pIdx)
        .map((p) => `### ${p.title}\n${p.script}`)
        .join('\n\n');
      const rollingContext = prevTexts.length > 3500
        ? `ملخص الأجزاء السابقة:\n${prevTexts.slice(0, 1200)}\n...\nآخر جزء سابق:\n${prevTexts.slice(-2000)}`
        : prevTexts;

      const systemPrompt = `أنت كاتب سكربتات علمية احترافي على يوتيوب.
${dialectObj.instruction}

دليل أسلوب القناة:
${styleMd}

التزم بالصيغة النصية التالية تماماً:
TITLE: <عنوان الفصل>
SCRIPT:
<نص التعليق الصوتي فقط بدون توجيهات كاميرا أو أقواس أو إيموجي>
SOURCES:
- <مصدر 1>
- <مصدر 2>`;

      const userPrompt = `اكتب سكربت الفصل رقم ${part.index} من أصل ${project.parts.length} للفيديو "${project.outline.title || project.topic}".

عنوان الفصل: ${part.title}
هدف الفصل: ${part.goal}
النقاط الأساسية: ${(part.key_points || []).join(' | ')}
عدد الكلمات المطلوب تقريباً: ${part.target_words} كلمة.
${pIdx === 0 ? `ملاحظة: هذا هو الفصل الأول، ابدأ مباشرة بالـ Hook: "${project.outline.hook}"` : ''}
${pIdx === project.parts.length - 1 ? 'ملاحظة: هذا هو الفصل الأخير، أنهِه بتلخيص ذكي (Recap) وسؤال ختامي يعلق في ذهن المشاهد.' : 'ملاحظة: اربط نهاية الفصل بسلاسة بالفصل التالي بدون تكرار ما سبق.'}
استخدم السؤال المتكرر «${seriesQuestion}» بشكل طبيعي عند الانتقال للتفسير العلمي.

${rollingContext ? `ما تم كتابته في الفصول السابقة (لا تكرر نفس المعلومات أو التشبيهات):\n${rollingContext}` : ''}`;

      const raw = await generateWithLLM(settings.llm, {
        systemPrompt,
        userPrompt,
        temperature: 0.72,
        signal,
        onChunk: (chunk) => this.emit('pipeline:llm-stream', { projectId: project.id, partIndex: pIdx, stage: 'script', chunk })
      });
      result = parseTitleScriptSources(raw, part.title);
    }

    part.title = result.title || part.title;
    part.script = result.script;
    part.sources = result.sources;
    await fs.writeFile(path.join(partDir, 'script.json'), JSON.stringify(result, null, 2), 'utf8');
    await this.saveProject(project);
  }

  async executePartVoice(project, pIdx, settings, signal) {
    const part = project.parts[pIdx];
    const partDir = this.getPartDir(project.id, part.index);
    const voiceOut = path.join(partDir, 'narration.mp3');

    let voiceData;
    if (project.dryRun) {
      voiceData = await mockSynthesizePartVoice({
        scriptText: part.script,
        outputAudioPath: voiceOut,
        signal
      });
    } else if (project.voiceMode === 'upload') {
      if (!project.uploadedVoicePath) {
        throw new Error('لم يتم اختيار ملف التعليق الصوتي المرفوع.');
      }
      // Transcribe uploaded file once and cache at project root
      const dgCachePath = path.join(this.getProjectDir(project.id), 'uploaded-deepgram.json');
      let fullDg;
      try {
        fullDg = JSON.parse(await fs.readFile(dgCachePath, 'utf8'));
      } catch {
        const dialectObj = DIALECTS.find((d) => d.id === project.dialect) || DIALECTS[0];
        fullDg = await transcribeWithDeepgram({
          apiKey: settings.deepgram.apiKey,
          audioPath: project.uploadedVoicePath,
          workDir: path.join(this.getProjectDir(project.id), 'dg_chunks'),
          language: dialectObj.lang || 'ar',
          onProgress: (m) => this.appendStageLog(project, pIdx, 'voice', m),
          signal
        });
        await fs.writeFile(dgCachePath, JSON.stringify(fullDg, null, 2), 'utf8');
      }

      // Slice uploaded audio & words proportionally by part word counts
      const totalScriptWords = project.parts.reduce((acc, p) => acc + Math.max(1, p.script.split(/\s+/).length), 0);
      const prevWordsCount = project.parts.slice(0, pIdx).reduce((acc, p) => acc + Math.max(1, p.script.split(/\s+/).length), 0);
      const currWordsCount = Math.max(1, part.script.split(/\s+/).length);

      const dgWords = fullDg.words || [];
      const startWordIdx = Math.floor((prevWordsCount / totalScriptWords) * dgWords.length);
      const endWordIdx = pIdx === project.parts.length - 1
        ? dgWords.length
        : Math.min(dgWords.length, Math.floor(((prevWordsCount + currWordsCount) / totalScriptWords) * dgWords.length));

      const sliceWords = dgWords.slice(startWordIdx, endWordIdx);
      const startSec = sliceWords[0]?.start ?? (pIdx * (fullDg.duration / project.parts.length));
      const endSec = sliceWords[sliceWords.length - 1]?.end ?? ((pIdx + 1) * (fullDg.duration / project.parts.length));
      const partAudioPath = path.join(partDir, 'narration.aac');

      await extractAudioSlice(project.uploadedVoicePath, partAudioPath, startSec, Math.max(1, endSec - startSec + 0.15));
      const actualDur = (await probeAudioDuration(partAudioPath)) || Math.max(1, endSec - startSec);

      const rebasedWords = sliceWords.map((w) => ({
        ...w,
        start: Math.max(0, Number((w.start - startSec).toFixed(4))),
        end: Math.max(0.02, Number((w.end - startSec).toFixed(4)))
      }));

      voiceData = {
        audioPath: partAudioPath,
        words: rebasedWords,
        duration: actualDur,
        chunkCount: 1
      };
    } else {
      voiceData = await synthesizePartElevenLabs({
        apiKey: settings.voice.elevenLabsApiKey,
        voiceId: settings.voice.voiceId,
        voiceSettings: settings.voice,
        scriptText: part.script,
        workDir: path.join(partDir, 'tts_chunks'),
        outputAudioPath: voiceOut,
        onProgress: (m) => this.appendStageLog(project, pIdx, 'voice', m),
        signal
      });
    }

    part.audioPath = voiceData.audioPath;
    part.duration = voiceData.duration;
    await fs.writeFile(path.join(partDir, 'voice.json'), JSON.stringify(voiceData, null, 2), 'utf8');
    await this.saveProject(project);
  }

  async executePartTiming(project, pIdx) {
    const part = project.parts[pIdx];
    const partDir = this.getPartDir(project.id, part.index);
    const voiceData = JSON.parse(await fs.readFile(path.join(partDir, 'voice.json'), 'utf8'));

    const aligned = alignTimingsToScript(part.script, voiceData.words || []);
    part.weakWordsCount = aligned.weakIndices.length;

    await fs.writeFile(path.join(partDir, 'timing.json'), JSON.stringify(aligned, null, 2), 'utf8');
    await this.appendStageLog(
      project,
      pIdx,
      'timing',
      `تمت المزامنة: ${aligned.stats.matchedWords}/${aligned.stats.totalScriptWords} كلمة مطابقة (${aligned.stats.weakWords} كلمة ضعيفة).`
    );
    await this.saveProject(project);
  }

  async executePartStoryboard(project, pIdx, settings, iconLibrary, signal) {
    const part = project.parts[pIdx];
    const partDir = this.getPartDir(project.id, part.index);
    const timing = JSON.parse(await fs.readFile(path.join(partDir, 'timing.json'), 'utf8'));
    const words = timing.alignedWords || [];

    let rawSb;
    if (project.dryRun) {
      rawSb = mockGenerateStoryboard({
        words,
        partIndex: pIdx,
        totalParts: project.parts.length,
        partTitle: part.title
      });
    } else {
      const indexedWords = words.map((w) => `[${w.index}]${w.word}`).join(' ');
      const availableIcons = Object.keys(iconLibrary.icons).join(', ');

      const dialectObj = DIALECTS.find((d) => d.id === project.dialect) || DIALECTS[0];
      const langLabel = dialectObj.lang === 'en' ? 'English' : dialectObj.lang === 'de' ? 'German (Deutsch)' : 'العربية';
      const sysPrompt = `أنت مخرج بصري لمقاطع الشرح العلمي التقني. أخرج JSON فقط بدون أي شرح إضافي.`;
      const draftPrompt = `أنشئ Storyboard بصري لهذا الفصل (${part.title}) بلغة العرض (${langLabel}):
عدد الكلمات: ${words.length}
النص المرقم بفهرس الكلمات:
${indexedWords}

القواعد:
- types المتاحة: intro, question, concept, process, compare, stat, recap
- templates المتاحة: body, zoom, flow, cycle, timeline, chart, layers, cards, meter, map, orbit
- اختر أيقونات إنجليزية بسيطة من هذه القائمة فقط: ${availableIcons}
- غيّر المشهد كل ~5 إلى 8 ثوانٍ (تقريباً كل 12-18 كلمة).
- أعطِ كل مشهد: type, template, at (wordIndex), title (عنوان قصير جداً 2-5 كلمات بلغة ${langLabel}), subtitle, icons (مصفوفة من اسمين إنجليزيين), items (3 نقاط قصيرة بلغة ${langLabel}), statValue, statLabel, meterValue, focusOrgan.
- أعطِ accents: مصفوفة [[wordIndex, tone]] حيث tone من: accent, accent2, success, warning.

أرجع JSON:
{ "scenes": [...], "accents": [[idx, "accent"]] }`;

      const draftRaw = await generateWithLLM(settings.llm, {
        systemPrompt: sysPrompt,
        userPrompt: draftPrompt,
        temperature: 0.6,
        responseMimeType: settings.llm.provider === 'gemini' ? 'application/json' : undefined,
        signal,
        onChunk: (chunk) => this.emit('pipeline:llm-stream', { projectId: project.id, partIndex: pIdx, stage: 'storyboard', chunk })
      });
      const draftJson = extractJsonFromLlmText(draftRaw);

      // Second self-review LLM pass
      await this.appendStageLog(project, pIdx, 'storyboard', 'تشغيل جولة المراجعة الذاتية لتحسين المشاهد...');
      const reviewPrompt = `راجع وحسّن هذا الـ Storyboard العلمي واجعل القوالب أكثر تنوعاً وملاءمة للمحتوى (تجنب التكرار وتأكد أن كل مشهد يخدم الفكرة):
المسودة:
${JSON.stringify(draftJson)}

أرجع JSON محسن بنفس البنية { "scenes": [...], "accents": [...] } فقط.`;

      try {
        const reviewedRaw = await generateWithLLM(settings.llm, {
          systemPrompt: sysPrompt,
          userPrompt: reviewPrompt,
          temperature: 0.45,
          responseMimeType: settings.llm.provider === 'gemini' ? 'application/json' : undefined,
          signal
        });
        rawSb = extractJsonFromLlmText(reviewedRaw);
      } catch {
        rawSb = draftJson;
      }
    }

    const repaired = validateAndRepairStoryboard(rawSb, {
      words,
      partIndex: pIdx,
      totalParts: project.parts.length,
      maxSceneSeconds: 8,
      partTitle: part.title
    });
    const usedIcons = resolveIconsForStoryboard(repaired, iconLibrary);

    const out = { ...repaired, usedIcons };
    await fs.writeFile(path.join(partDir, 'storyboard.json'), JSON.stringify(out, null, 2), 'utf8');
  }

  async executePartRender(project, pIdx, settings, theme, iconLibrary, signal) {
    const part = project.parts[pIdx];
    const partDir = this.getPartDir(project.id, part.index);
    const timing = JSON.parse(await fs.readFile(path.join(partDir, 'timing.json'), 'utf8'));
    const sb = JSON.parse(await fs.readFile(path.join(partDir, 'storyboard.json'), 'utf8'));
    const words = timing.alignedWords || [];

    const sceneTimes = (sb.scenes || []).map((s) => words[s.at]?.start ?? 0);
    const partOffsetSec = project.parts.slice(0, pIdx).reduce((acc, p) => acc + (p.duration || 0), 0);

    const mixedAudioPath = path.join(partDir, 'mixed_audio.aac');
    await this.appendStageLog(project, pIdx, 'render', 'دمج الصوت والمؤثرات والموسيقى الخلفية...');
    await mixPartAudio({
      narrationPath: part.audioPath,
      durationSec: part.duration,
      sceneTimes,
      musicPath: project.musicPath || '',
      partOffsetSec,
      workDir: path.join(partDir, 'audio_work'),
      outputPath: mixedAudioPath,
      signal
    });

    const partMp4Path = path.join(partDir, `part_${part.index}.mp4`);
    const thumbPath = pIdx === 0 ? path.join(this.getProjectDir(project.id), 'thumbnail.png') : '';
    const iconsSubset = sb.usedIcons || resolveIconsForStoryboard(sb, iconLibrary);

    const dialectObj = DIALECTS.find((d) => d.id === project.dialect) || DIALECTS[0];
    await renderPartWithOffscreenWindow({
      partNumber: part.index,
      totalParts: project.parts.length,
      durationSec: part.duration,
      fps: settings.video.fps || 24,
      theme,
      storyboard: sb,
      alignedWords: words,
      icons: iconsSubset,
      audioPath: mixedAudioPath,
      outputMp4Path: partMp4Path,
      thumbnailOutPath: thumbPath,
      fontFolder: settings.video.fontFolder || '',
      partTitle: part.title,
      dir: dialectObj.dir || 'rtl',
      signal,
      onProgress: (info) => {
        this.emit('pipeline:render-progress', { projectId: project.id, partIndex: pIdx, ...info });
      },
      onPreviewFrame: (dataUrl) => {
        this.emit('pipeline:preview-frame', { projectId: project.id, partIndex: pIdx, dataUrl });
      }
    });

    part.mp4Path = partMp4Path;
    if (thumbPath) {
      project.assemble.thumbnailPath = thumbPath;
    }
    await this.saveProject(project);
  }

  async executeAssemble(project, settings, signal) {
    const projectDir = this.getProjectDir(project.id);
    const mp4List = project.parts.map((p) => p.mp4Path);
    const finalOutputPath = path.join(projectDir, 'final.mp4');

    await assembleFinalVideo({
      partMp4Paths: mp4List,
      workDir: path.join(projectDir, 'assemble_work'),
      finalOutputPath,
      signal,
      onProgress: (msg) => this.appendStageLog(project, null, 'assemble', msg)
    });

    // Combine aligned words and chapters across all parts
    const allWords = [];
    const chaptersMeta = [];
    const allSources = new Set();
    let offset = 0;

    for (const p of project.parts) {
      const partDir = this.getPartDir(project.id, p.index);
      const timing = JSON.parse(await fs.readFile(path.join(partDir, 'timing.json'), 'utf8'));
      chaptersMeta.push({ index: p.index, title: p.title, startTime: offset });
      for (const w of timing.alignedWords || []) {
        allWords.push({
          ...w,
          start: Number((w.start + offset).toFixed(4)),
          end: Number((w.end + offset).toFixed(4))
        });
      }
      for (const s of p.sources || []) allSources.add(s);
      const actualPartDur = (await probeAudioDuration(p.mp4Path)) || p.duration || 0;
      offset += actualPartDur;
    }

    const srtPath = path.join(projectDir, 'subtitles.srt');
    await fs.writeFile(srtPath, generateSRT(allWords), 'utf8');

    const chaptersText = generateChaptersText(chaptersMeta);
    const chaptersPath = path.join(projectDir, 'chapters.txt');
    await fs.writeFile(chaptersPath, chaptersText, 'utf8');

    // Generate 3 YouTube titles + description
    let ytMeta;
    if (project.dryRun) {
      ytMeta = await mockGenerateYouTubeMeta({
        topic: project.topic,
        outline: project.outline,
        sources: Array.from(allSources)
      });
    } else {
      try {
        const prompt = `اقترح 3 عناوين يوتيوب احترافية جذابة ووصفاً كاملاً لفيديو علمي باللغة العربية:
الموضوع: ${project.topic}
العنوان المقترح: ${project.outline.title}
الـ Hook: ${project.outline.hook}
الفصول:
${chaptersText}
المصادر:
${Array.from(allSources).join('\n')}

أرجع JSON فقط:
{
  "titles": ["عنوان 1", "عنوان 2", "عنوان 3"],
  "description": "وصف يوتيوب منسق يتضمن الفصول والمصادر"
}`;
        const raw = await generateWithLLM(settings.llm, {
          systemPrompt: 'أنت خبير نمو قنوات يوتيوب علمية عربية. أخرج JSON فقط.',
          userPrompt: prompt,
          temperature: 0.7,
          responseMimeType: settings.llm.provider === 'gemini' ? 'application/json' : undefined,
          signal
        });
        ytMeta = extractJsonFromLlmText(raw);
      } catch {
        ytMeta = {
          titles: [project.outline.title || project.topic],
          description: `${project.outline.hook}\n\nالفصول:\n${chaptersText}`
        };
      }
    }

    const fullMeta = {
      titles: ytMeta.titles || [project.outline.title],
      description: `${ytMeta.description || ''}\n\nالفصول:\n${chaptersText}\n\nالمصادر:\n${Array.from(allSources).map((s) => `- ${s}`).join('\n')}`,
      chapters: chaptersText,
      sources: Array.from(allSources)
    };
    await fs.writeFile(path.join(projectDir, 'youtube-meta.json'), JSON.stringify(fullMeta, null, 2), 'utf8');

    project.assemble.finalMp4Path = finalOutputPath;
    project.assemble.srtPath = srtPath;
    project.assemble.chaptersPath = chaptersPath;
    project.assemble.youtubeMeta = fullMeta;
    await this.saveProject(project);
  }

  async updatePartData(projectId, partIndex, updates) {
    const project = await this.loadProject(projectId);
    const part = project.parts[partIndex];
    if (!part) throw new Error('الفصل غير موجود');
    const partDir = this.getPartDir(project.id, part.index);
    await fs.mkdir(partDir, { recursive: true });

    if (typeof updates.script === 'string') {
      part.script = updates.script;
      await fs.writeFile(
        path.join(partDir, 'script.json'),
        JSON.stringify({ title: part.title, script: part.script, sources: part.sources }, null, 2),
        'utf8'
      );
    }
    if (updates.storyboard && typeof updates.storyboard === 'object') {
      const iconLibrary = await getIconLibrary();
      let words = [];
      try {
        const timing = JSON.parse(await fs.readFile(path.join(partDir, 'timing.json'), 'utf8'));
        words = timing.alignedWords || [];
      } catch {
        words = [];
      }
      const repaired = validateAndRepairStoryboard(updates.storyboard, {
        words,
        partIndex,
        totalParts: project.parts.length,
        maxSceneSeconds: 8,
        partTitle: part.title
      });
      const usedIcons = resolveIconsForStoryboard(repaired, iconLibrary);
      await fs.writeFile(
        path.join(partDir, 'storyboard.json'),
        JSON.stringify({ ...repaired, usedIcons }, null, 2),
        'utf8'
      );
    }
    return this.saveProject(project);
  }

  async getPartArtifacts(projectId, partIndex) {
    const project = await this.loadProject(projectId);
    const part = project.parts[partIndex];
    if (!part) return {};
    const partDir = this.getPartDir(project.id, part.index);
    const readJson = async (name) => {
      try {
        return JSON.parse(await fs.readFile(path.join(partDir, name), 'utf8'));
      } catch {
        return null;
      }
    };
    return {
      script: await readJson('script.json'),
      timing: await readJson('timing.json'),
      storyboard: await readJson('storyboard.json')
    };
  }

  async analyzeChannelReference({ rawText, filePaths = [], dryRun = false }) {
    const settings = await loadRawSettings();
    const { parseReferenceFile } = await import('../../shared/doc-parser.js');
    const parsedFiles = [];
    for (const fp of filePaths) {
      try {
        parsedFiles.push(await parseReferenceFile(fp));
      } catch {
        // skip unreadable file
      }
    }

    const combinedText = [
      String(rawText || '').trim(),
      ...parsedFiles.map((f) => `--- ملف: ${f.name} ---\n${f.text || ''}`)
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 35000);

    if (dryRun) {
      return mockAnalyzeReference({ rawText: combinedText });
    }

    const attachments = parsedFiles
      .filter((f) => (f.kind === 'image' || f.kind === 'pdf') && f.base64)
      .slice(0, 4);

    const systemPrompt = `أنت محلل أساليب قنوات يوتيوب علمية عربية. حلل المادة المرجعية بدقة واستخرج دليل الأسلوب بصيغة JSON فقط.`;
    const userPrompt = `حلل النصوص والملفات المرجعية التالية واستخرج أسلوب القناة بدقة:
${combinedText}

أرجع JSON فقط بهذا الشكل:
{
  "styleMd": "دليل أسلوب تفصيلي بصيغة Markdown باللغة العربية يغطي: نوع الـ Hook، العبارات المتكررة، طول الجمل، طريقة التشبيه، سياسة المصطلحات الإنجليزية، نمط التلخيص، والخاتمة.",
  "profile": {
    "hookType": "وصف نوع الافتتاحية",
    "signaturePhrases": ["عبارة 1", "عبارة 2"],
    "sentenceLength": "وصف طول الجمل",
    "analogyPolicy": "كيف تُستخدم التشبيهات",
    "loanwordPolicy": "سياسة المصطلحات الأجنبية",
    "recapPattern": "نمط التلخيص",
    "callToAction": "أسلوب الخاتمة والدعوة للتفاعل",
    "pacing": "إيقاع السرد",
    "topics": ["مجال 1", "مجال 2"]
  }
}`;

    const raw = await generateWithLLM(settings.llm, {
      systemPrompt,
      userPrompt,
      attachments: settings.llm.provider === 'gemini' ? attachments : [],
      temperature: 0.4,
      responseMimeType: settings.llm.provider === 'gemini' ? 'application/json' : undefined
    });

    return extractJsonFromLlmText(raw);
  }
}
