const api = window.studioAPI;

const STAGE_LABELS = {
  script: 'السكربت',
  voice: 'الصوت',
  timing: 'المزامنة',
  storyboard: 'الستوري بورد',
  render: 'الرندر'
};

const STATUS_LABELS = {
  idle: 'في الانتظار',
  running: 'جاري التنفيذ...',
  review: 'بانتظار موافقتك',
  done: 'مكتمل',
  error: 'خطأ'
};

const appState = {
  project: null,
  settings: null,
  themeState: null,
  reference: null,
  refFilePaths: [],
  pendingApproval: null,
  editingPartIndex: null
};

const $ = (id) => document.getElementById(id);

function showBanner(msg, isInfo = false) {
  const banner = $('alert-banner');
  $('alert-message').textContent = msg;
  banner.classList.toggle('info', isInfo);
  banner.classList.remove('hidden');
}

function hideBanner() {
  $('alert-banner').classList.add('hidden');
}

$('alert-close').addEventListener('click', hideBanner);

// Navigation
const SCREEN_TITLES = {
  studio: 'المشروع والإنتاج',
  style: 'التصميم والمظهر',
  reference: 'مرجع القناة',
  settings: 'الإعدادات والمفاتيح'
};

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.screen;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${target}`));
    $('topbar-heading').textContent = SCREEN_TITLES[target] || '';
    if (target === 'style') {
      scalePreviewIframe();
    }
  });
});

// Duration Controls
function getSelectedDurationMinutes() {
  return Math.min(60, Math.max(1, Number($('input-custom-minutes').value) || 5));
}

document.querySelectorAll('#duration-presets .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#duration-presets .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    $('input-custom-minutes').value = btn.dataset.min;
    refreshEstimateInline();
  });
});

$('input-custom-minutes').addEventListener('input', () => {
  const val = $('input-custom-minutes').value;
  document.querySelectorAll('#duration-presets .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.min === val);
  });
  refreshEstimateInline();
});

$('select-part-length').addEventListener('change', refreshEstimateInline);
$('select-voice-mode').addEventListener('change', () => {
  const isUpload = $('select-voice-mode').value === 'upload';
  $('upload-voice-group').classList.toggle('hidden', !isUpload);
  refreshEstimateInline();
});

async function refreshEstimateInline() {
  const est = await api.estimateJob({
    totalMinutes: getSelectedDurationMinutes(),
    partLengthMinutes: Number($('select-part-length').value || 2),
    fps: appState.settings?.video?.fps || 24,
    voiceMode: $('select-voice-mode').value
  });
  $('estimate-inline').textContent =
    `${est.numParts} فصول · ~${est.totalWords} كلمة · ${est.estimatedElevenLabsChars} حرف صوتي`;
}

// File pickers on Studio screen
let selectedVoicePath = '';
let selectedMusicPath = '';

$('btn-pick-voice').addEventListener('click', async () => {
  const p = await api.pickAudioFile();
  if (p) {
    selectedVoicePath = p;
    $('uploaded-voice-label').textContent = p.split(/[\\/]/).pop();
  }
});

$('btn-pick-music').addEventListener('click', async () => {
  const p = await api.pickAudioFile();
  if (p) {
    selectedMusicPath = p;
    $('music-file-label').textContent = p.split(/[\\/]/).pop();
    $('btn-clear-music').classList.remove('hidden');
  }
});

$('btn-clear-music').addEventListener('click', () => {
  selectedMusicPath = '';
  $('music-file-label').textContent = 'بدون موسيقى';
  $('btn-clear-music').classList.add('hidden');
});

$('btn-open-projects-dir').addEventListener('click', () => api.openProjectsFolder());

// Recent projects & New project
async function refreshProjectsList() {
  const list = await api.listProjects();
  const sel = $('recent-projects-select');
  sel.innerHTML = '<option value="">-- اختر مشروعاً --</option>';
  for (const p of list) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.topic || 'بدون عنوان'} (${p.durationMinutes} د)`;
    if (appState.project?.id === p.id) opt.selected = true;
    sel.appendChild(opt);
  }
}

$('recent-projects-select').addEventListener('change', async () => {
  const id = $('recent-projects-select').value;
  if (!id) return;
  const proj = await api.loadProject(id);
  setActiveProject(proj);
});

$('btn-new-project').addEventListener('click', () => {
  appState.project = null;
  $('input-topic').value = '';
  $('outline-panel').classList.add('hidden');
  $('parts-panel').classList.add('hidden');
  $('output-panel').classList.add('hidden');
  $('btn-start-pipeline').disabled = true;
  $('llm-stream-box').textContent = '';
  $('stage-log-box').textContent = '';
  $('live-preview-img').classList.add('hidden');
  $('live-preview-placeholder').classList.remove('hidden');
  $('render-progress-fill').style.width = '0%';
  $('render-progress-label').textContent = '0%';
});

function setActiveProject(proj) {
  appState.project = proj;
  if (!proj) return;
  $('input-topic').value = proj.topic || '';
  $('input-custom-minutes').value = proj.durationMinutes || 5;
  $('select-part-length').value = String(proj.partLengthMinutes || 2);
  $('select-dialect').value = proj.dialect || 'egyptian';
  $('select-voice-mode').value = proj.voiceMode || 'elevenlabs';
  $('upload-voice-group').classList.toggle('hidden', proj.voiceMode !== 'upload');
  $('toggle-dry-run').checked = Boolean(proj.dryRun);

  selectedVoicePath = proj.uploadedVoicePath || '';
  $('uploaded-voice-label').textContent = selectedVoicePath ? selectedVoicePath.split(/[\\/]/).pop() : 'لم يتم الاختيار';
  selectedMusicPath = proj.musicPath || '';
  $('music-file-label').textContent = selectedMusicPath ? selectedMusicPath.split(/[\\/]/).pop() : 'بدون موسيقى';
  $('btn-clear-music').classList.toggle('hidden', !selectedMusicPath);

  renderOutlineEditor(proj);
  renderPartsList(proj);
  renderFinalOutput(proj);
  refreshEstimateInline();
}

// Outline Generation & Editor
async function ensureProjectFromForm() {
  const topic = $('input-topic').value.trim();
  if (!topic) {
    throw new Error('من فضلك اكتب موضوع الفيديو أولاً.');
  }
  const config = {
    topic,
    durationMinutes: getSelectedDurationMinutes(),
    partLengthMinutes: Number($('select-part-length').value || 2),
    dialect: $('select-dialect').value,
    voiceMode: $('select-voice-mode').value,
    uploadedVoicePath: selectedVoicePath,
    musicPath: selectedMusicPath,
    dryRun: $('toggle-dry-run').checked
  };
  const proj = await api.createProject(config);
  appState.project = proj;
  await refreshProjectsList();
  return proj;
}

$('btn-generate-outline').addEventListener('click', async () => {
  hideBanner();
  try {
    $('llm-stream-box').textContent = '';
    const proj = await ensureProjectFromForm();
    $('btn-generate-outline').disabled = true;
    $('btn-cancel-pipeline').classList.remove('hidden');
    const updated = await api.generateOutline(proj.id);
    setActiveProject(updated);
    showBanner('تم توليد خطة الفصول بنجاح. يمكنك تعديلها أو بدء الإنتاج.', true);
  } catch (err) {
    showBanner(err.message || String(err));
  } finally {
    $('btn-generate-outline').disabled = false;
    $('btn-cancel-pipeline').classList.add('hidden');
  }
});

function renderOutlineEditor(proj) {
  const panel = $('outline-panel');
  if (!proj?.outline?.parts?.length && proj?.outline?.status !== 'done') {
    panel.classList.add('hidden');
    $('btn-start-pipeline').disabled = true;
    return;
  }
  panel.classList.remove('hidden');
  $('btn-start-pipeline').disabled = false;
  $('outline-title').value = proj.outline.title || '';
  $('outline-hook').value = proj.outline.hook || '';

  const list = $('outline-parts-list');
  list.innerHTML = '';
  proj.outline.parts.forEach((p, idx) => {
    const item = document.createElement('div');
    item.className = 'outline-item';
    item.innerHTML = `
      <div class="outline-item-head">
        <strong>الفصل ${idx + 1}</strong>
        <div class="row-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-act="up" ${idx === 0 ? 'disabled' : ''}>▲</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="down" ${idx === proj.outline.parts.length - 1 ? 'disabled' : ''}>▼</button>
          <button type="button" class="btn btn-danger btn-sm" data-act="del" ${proj.outline.parts.length <= 1 ? 'disabled' : ''}>حذف</button>
        </div>
      </div>
      <div class="form-grid">
        <div class="form-group">
          <label>عنوان الفصل</label>
          <input type="text" class="input-field out-p-title" value="${escapeAttr(p.title)}" />
        </div>
        <div class="form-group">
          <label>الكلمات المستهدفة</label>
          <input type="number" class="input-field out-p-words" value="${p.target_words || 250}" min="50" />
        </div>
        <div class="form-group span-2">
          <label>هدف الفصل والنقاط</label>
          <input type="text" class="input-field out-p-goal" value="${escapeAttr(p.goal || '')}" />
        </div>
      </div>
    `;

    item.querySelector('[data-act="up"]').addEventListener('click', () => {
      syncOutlineInputsToState();
      const arr = appState.project.outline.parts;
      [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
      renderOutlineEditor(appState.project);
    });
    item.querySelector('[data-act="down"]').addEventListener('click', () => {
      syncOutlineInputsToState();
      const arr = appState.project.outline.parts;
      [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
      renderOutlineEditor(appState.project);
    });
    item.querySelector('[data-act="del"]').addEventListener('click', () => {
      syncOutlineInputsToState();
      appState.project.outline.parts.splice(idx, 1);
      renderOutlineEditor(appState.project);
    });
    list.appendChild(item);
  });
}

function syncOutlineInputsToState() {
  if (!appState.project) return;
  appState.project.outline.title = $('outline-title').value;
  appState.project.outline.hook = $('outline-hook').value;
  const rows = $('outline-parts-list').querySelectorAll('.outline-item');
  rows.forEach((row, idx) => {
    const target = appState.project.outline.parts[idx];
    if (!target) return;
    target.title = row.querySelector('.out-p-title').value;
    target.target_words = Number(row.querySelector('.out-p-words').value) || 250;
    target.goal = row.querySelector('.out-p-goal').value;
  });
}

$('btn-add-outline-part').addEventListener('click', () => {
  if (!appState.project) return;
  syncOutlineInputsToState();
  appState.project.outline.parts.push({
    index: appState.project.outline.parts.length + 1,
    title: `فصل إضافي`,
    goal: 'شرح نقطة علمية إضافية',
    key_points: [],
    target_words: 250
  });
  renderOutlineEditor(appState.project);
});

$('btn-save-outline').addEventListener('click', async () => {
  if (!appState.project) return;
  syncOutlineInputsToState();
  const updated = await api.updateOutline(appState.project.id, appState.project.outline);
  setActiveProject(updated);
  showBanner('تم حفظ تعديلات خطة الفصول.', true);
});

// Cost/Time warning modal before running pipeline
function confirmJobModal(est, isDryRun) {
  return new Promise((resolve) => {
    const body = $('confirm-modal-body');
    body.innerHTML = `
      <p><strong>ملخص التشغيل:</strong></p>
      <ul>
        <li>عدد الفصول: <strong>${est.numParts}</strong></li>
        <li>إجمالي الكلمات التقريبي: <strong>${est.totalWords}</strong> كلمة</li>
        <li>عدد استدعاءات الذكاء الاصطناعي (LLM): <strong>${est.llmCalls}</strong></li>
        <li>أحرف ElevenLabs المقدرة: <strong>${est.estimatedElevenLabsChars.toLocaleString('en-US')}</strong> حرف</li>
        <li>الوقت المتوقع للرندر: <strong>~${est.estimatedRenderMinutes}</strong> دقيقة (${est.totalFrames} إطار)</li>
      </ul>
      ${isDryRun ? '<p style="color: var(--success)">وضع التجربة (Dry Run) مفعّل — لن يتم استهلاك أي رصيد من الـ APIs.</p>' : ''}
    `;
    $('confirm-modal').classList.remove('hidden');

    const cleanup = (ans) => {
      $('confirm-modal').classList.add('hidden');
      $('btn-confirm-proceed').removeEventListener('click', onOk);
      $('btn-confirm-cancel').removeEventListener('click', onCancel);
      resolve(ans);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);

    $('btn-confirm-proceed').addEventListener('click', onOk);
    $('btn-confirm-cancel').addEventListener('click', onCancel);
  });
}

async function runProjectPipeline(opts = {}) {
  if (!appState.project) return;
  hideBanner();
  syncOutlineInputsToState();

  appState.project.dryRun = $('toggle-dry-run').checked;
  appState.project.musicPath = selectedMusicPath;
  appState.project.uploadedVoicePath = selectedVoicePath;
  appState.project.dialect = $('select-dialect').value;
  appState.project.voiceMode = $('select-voice-mode').value;

  await api.updateOutline(appState.project.id, {
    ...appState.project.outline,
    dryRun: appState.project.dryRun,
    musicPath: appState.project.musicPath,
    uploadedVoicePath: appState.project.uploadedVoicePath,
    dialect: appState.project.dialect,
    voiceMode: appState.project.voiceMode
  });

  const est = await api.estimateJob({
    totalMinutes: appState.project.durationMinutes,
    partLengthMinutes: appState.project.partLengthMinutes,
    fps: appState.settings?.video?.fps || 24,
    voiceMode: appState.project.voiceMode
  });

  if (opts.singlePartIndex === undefined) {
    const ok = await confirmJobModal(est, $('toggle-dry-run').checked);
    if (!ok) return;
  }

  $('btn-start-pipeline').disabled = true;
  $('btn-cancel-pipeline').classList.remove('hidden');
  try {
    const finalProj = await api.runPipeline(appState.project.id, opts);
    setActiveProject(finalProj);
    showBanner('تم إكمال خط الإنتاج بنجاح!', true);
  } catch (err) {
    showBanner(err.message || String(err));
  } finally {
    $('btn-start-pipeline').disabled = false;
    $('btn-cancel-pipeline').classList.add('hidden');
    $('approval-prompt-box').classList.add('hidden');
  }
}

$('btn-start-pipeline').addEventListener('click', () => runProjectPipeline({}));
$('btn-cancel-pipeline').addEventListener('click', () => api.cancelPipeline());

// Stage approvals checkboxes
document.querySelectorAll('#approvals-bar input[type="checkbox"]').forEach((cb) => {
  cb.addEventListener('change', async () => {
    if (!appState.settings) return;
    appState.settings.approvals[cb.dataset.approval] = cb.checked ? 'wait' : 'auto';
    await api.saveSettings({ approvals: appState.settings.approvals });
  });
});

$('btn-approve-continue').addEventListener('click', () => {
  if (!appState.pendingApproval) return;
  const { projectId, partIndex, stage } = appState.pendingApproval;
  api.approveStage(projectId, partIndex, stage);
  $('approval-prompt-box').classList.add('hidden');
  appState.pendingApproval = null;
});

function renderPartsList(proj) {
  const panel = $('parts-panel');
  if (!proj?.parts?.length) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');

  const list = $('parts-list');
  list.innerHTML = '';

  proj.parts.forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'part-card';
    const durLabel = p.duration ? `${p.duration.toFixed(1)} ث` : `~${p.target_words} كلمة`;
    const weakBadge = p.weakWordsCount ? ` · ${p.weakWordsCount} كلمة تحتاج مراجعة` : '';

    card.innerHTML = `
      <div class="part-card-head">
        <div>
          <strong>الفصل ${p.index}: ${escapeHtml(p.title)}</strong>
          <span class="meta-text tabular-nums"> (${durLabel}${weakBadge})</span>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-act="edit">تعديل / معاينة</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="rerun">إعادة تشغيل الفصل</button>
        </div>
      </div>
      <div class="stages-strip">
        ${Object.keys(STAGE_LABELS).map((stKey) => {
          const st = p.stages?.[stKey]?.status || 'idle';
          return `
            <div class="stage-box status-${st}" data-stage="${stKey}">
              <strong>${STAGE_LABELS[stKey]}</strong>
              <span class="stage-state">${STATUS_LABELS[st] || st}</span>
              <button type="button" class="btn btn-ghost btn-sm" data-rerun-stage="${stKey}">إعادة من هنا</button>
            </div>
          `;
        }).join('')}
      </div>
    `;

    card.querySelector('[data-act="edit"]').addEventListener('click', () => openPartModal(idx));
    card.querySelector('[data-act="rerun"]').addEventListener('click', () =>
      runProjectPipeline({ singlePartIndex: idx, singleFromStage: 'script' })
    );
    card.querySelectorAll('[data-rerun-stage]').forEach((btn) => {
      btn.addEventListener('click', () =>
        runProjectPipeline({ singlePartIndex: idx, singleFromStage: btn.dataset.rerunStage })
      );
    });

    list.appendChild(card);
  });
}

async function openPartModal(partIdx) {
  if (!appState.project) return;
  appState.editingPartIndex = partIdx;
  const part = appState.project.parts[partIdx];
  const artifacts = await api.getPartArtifacts(appState.project.id, partIdx);
  $('part-modal-title').textContent = `تعديل الفصل ${part.index}: ${part.title}`;
  $('part-modal-script').value = artifacts.script?.script || part.script || '';
  $('part-modal-sb').value = artifacts.storyboard ? JSON.stringify(artifacts.storyboard, null, 2) : '';
  $('part-modal').classList.remove('hidden');
}

$('btn-part-modal-close').addEventListener('click', () => $('part-modal').classList.add('hidden'));
$('btn-part-modal-save').addEventListener('click', async () => {
  if (appState.editingPartIndex === null || !appState.project) return;
  try {
    const updates = { script: $('part-modal-script').value };
    const sbRaw = $('part-modal-sb').value.trim();
    if (sbRaw) updates.storyboard = JSON.parse(sbRaw);
    const updated = await api.updatePartData(appState.project.id, appState.editingPartIndex, updates);
    setActiveProject(updated);
    $('part-modal').classList.add('hidden');
    showBanner('تم حفظ تعديلات الفصل.', true);
  } catch (err) {
    showBanner('تأكد من صحة صيغة JSON للستوري بورد: ' + err.message);
  }
});

function renderFinalOutput(proj) {
  const panel = $('output-panel');
  if (proj?.assemble?.status !== 'done') {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');

  const yt = proj.assemble.youtubeMeta || {};
  const list = $('yt-titles-list');
  list.innerHTML = '';
  for (const t of yt.titles || []) {
    const li = document.createElement('li');
    li.textContent = t;
    list.appendChild(li);
  }
  $('yt-description').value = yt.description || '';
}

$('btn-open-mp4').addEventListener('click', () => api.openPath(appState.project?.assemble?.finalMp4Path));
$('btn-open-srt').addEventListener('click', () => api.openPath(appState.project?.assemble?.srtPath));
$('btn-open-thumb').addEventListener('click', () => api.openPath(appState.project?.assemble?.thumbnailPath));
$('btn-open-chapters').addEventListener('click', () => api.openPath(appState.project?.assemble?.chaptersPath));
$('btn-open-project-folder').addEventListener('click', () => {
  if (!appState.project?.assemble?.finalMp4Path) return;
  const folder = appState.project.assemble.finalMp4Path.replace(/[\\/][^\\/]+$/, '');
  api.openPath(folder);
});

// Live IPC Listeners
api.onProjectUpdated((proj) => {
  if (appState.project?.id === proj.id) {
    appState.project = proj;
    renderPartsList(proj);
    renderFinalOutput(proj);
  }
});

api.onLlmStream(({ chunk }) => {
  const box = $('llm-stream-box');
  box.textContent = (box.textContent + chunk).slice(-4000);
  box.scrollTop = box.scrollHeight;
});

api.onStageLog(({ line }) => {
  const box = $('stage-log-box');
  box.textContent = (box.textContent + '\n' + line).trim().slice(-5000);
  box.scrollTop = box.scrollHeight;
});

api.onRenderProgress(({ percent, etaSeconds, frame, totalFrames }) => {
  $('render-progress-fill').style.width = `${percent}%`;
  $('render-progress-label').textContent = `${percent}% (${frame}/${totalFrames})`;
  $('render-eta-badge').textContent = `الوقت المتبقي: ${etaSeconds} ث`;
});

api.onPreviewFrame(({ dataUrl }) => {
  const img = $('live-preview-img');
  img.src = dataUrl;
  img.classList.remove('hidden');
  $('live-preview-placeholder').classList.add('hidden');
});

api.onAwaitingApproval(({ projectId, partIndex, stage }) => {
  appState.pendingApproval = { projectId, partIndex, stage };
  $('approval-prompt-text').textContent = `الفصل ${partIndex + 1} (${STAGE_LABELS[stage] || stage}) بانتظار موافقتك.`;
  $('approval-prompt-box').classList.remove('hidden');
});

// SCREEN 2: STYLE & THEME
function scalePreviewIframe() {
  const wrap = document.querySelector('.iframe-stage-wrap');
  const iframe = $('style-preview-iframe');
  if (!wrap || !iframe) return;
  const w = wrap.clientWidth;
  if (w > 0) {
    iframe.style.transform = `scale(${w / 1920})`;
  }
}

window.addEventListener('resize', scalePreviewIframe);

function initStylePreviewScene() {
  const iframe = $('style-preview-iframe');
  const win = iframe?.contentWindow;
  if (!win || !win.initRenderScene || !appState.themeState) return;
  const tpl = $('style-demo-template').value || 'orbit';

  const demoWords = [
    { index: 0, word: 'تخيل', start: 0.1, end: 0.45 },
    { index: 1, word: 'إن', start: 0.48, end: 0.7 },
    { index: 2, word: 'مخك', start: 0.74, end: 1.15 },
    { index: 3, word: 'بيستهلك', start: 1.2, end: 1.75 },
    { index: 4, word: 'عشرين', start: 1.8, end: 2.3 },
    { index: 5, word: 'في', start: 2.35, end: 2.55 },
    { index: 6, word: 'المية', start: 2.6, end: 3.0 },
    { index: 7, word: 'من', start: 3.05, end: 3.25 },
    { index: 8, word: 'طاقة', start: 3.3, end: 3.75 },
    { index: 9, word: 'جسمك', start: 3.8, end: 4.3 },
    { index: 10, word: 'كلها،', start: 4.35, end: 4.8 },
    { index: 11, word: 'عارف', start: 4.9, end: 5.3 },
    { index: 12, word: 'ليه؟', start: 5.35, end: 5.9 }
  ];

  win.initRenderScene({
    theme: appState.themeState.theme,
    partNumber: 1,
    totalParts: 3,
    partTitle: 'طاقة المخ البشري',
    duration: 8,
    words: demoWords,
    icons: {
      brain: { paths: ['M9.5 4C7.5 4 6 5.5 6 7.5C4.5 8 3.5 9.5 3.5 11.2C3.5 12.7 4.3 14 5.5 14.6C5.5 16.8 7.2 18.5 9.5 18.5C10.5 18.5 11.4 18.1 12 17.4V4.8C11.4 4.3 10.5 4 9.5 4Z', 'M14.5 4C16.5 4 18 5.5 18 7.5C19.5 8 20.5 9.5 20.5 11.2C20.5 12.7 19.7 14 18.5 14.6C18.5 16.8 16.8 18.5 14.5 18.5C13.5 18.5 12.6 18.1 12 17.4V4.8C12.6 4.3 13.5 4 14.5 4Z'] },
      bolt: { paths: ['M13 3L5 14H12L11 21L19 10H12L13 3Z'] },
      atom: { paths: ['M12 12m-1.5 0a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0', 'M12 12m-9 0a9 3.6 45 1 0 18 0a9 3.6 45 1 0 -18 0'] }
    },
    storyboard: {
      scenes: [{
        type: 'concept',
        template: tpl,
        at: 0,
        title: 'استهلاك الطاقة في المخ',
        subtitle: 'تشبيه عملي مبسط',
        icons: ['brain', 'bolt', 'atom'],
        items: ['استقبال الإشارات', 'معالجة البيانات', 'إنتاج القرار'],
        statValue: '20%',
        statLabel: 'من إجمالي الطاقة',
        meterValue: 78,
        focusOrgan: 'brain'
      }],
      accents: [[2, 'accent'], [4, 'warning'], [12, 'accent2']]
    }
  });
  win.drawFrame(Number($('style-time-scrubber').value));
}

$('style-preview-iframe').addEventListener('load', () => {
  scalePreviewIframe();
  initStylePreviewScene();
});

$('style-time-scrubber').addEventListener('input', () => {
  const t = Number($('style-time-scrubber').value);
  $('preview-time-val').textContent = t.toFixed(1);
  $('style-preview-iframe').contentWindow?.drawFrame?.(t);
});

$('style-demo-template').addEventListener('change', initStylePreviewScene);

function syncThemeControlsFromState() {
  if (!appState.themeState) return;
  const { theme, presets } = appState.themeState;

  const sel = $('select-preset');
  sel.innerHTML = '';
  for (const p of presets) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    sel.appendChild(opt);
  }

  document.querySelectorAll('[data-theme]').forEach((el) => {
    const k = el.dataset.theme;
    if (el.type === 'checkbox') el.checked = Boolean(theme[k]);
    else el.value = theme[k] ?? '';
  });
  $('val-caption-size').textContent = theme.captionFontSize;
  $('val-card-radius').textContent = theme.cardRadius;
}

document.querySelectorAll('[data-theme]').forEach((el) => {
  const handler = () => {
    if (!appState.themeState) return;
    const k = el.dataset.theme;
    const val = el.type === 'checkbox'
      ? el.checked
      : (el.type === 'range' ? Number(el.value) : el.value);
    appState.themeState.theme[k] = val;
    if (k === 'captionFontSize') $('val-caption-size').textContent = val;
    if (k === 'cardRadius') $('val-card-radius').textContent = val;
    $('style-preview-iframe').contentWindow?.updateThemeLive?.(appState.themeState.theme);
  };
  el.addEventListener('input', handler);
  el.addEventListener('change', handler);
});

$('select-preset').addEventListener('change', () => {
  const id = $('select-preset').value;
  const found = appState.themeState.presets.find((p) => p.id === id);
  if (found) {
    appState.themeState.theme = structuredClone(found.theme);
    $('btn-delete-preset').classList.toggle('hidden', Boolean(found.builtin));
    syncThemeControlsFromState();
    $('select-preset').value = id;
    $('style-preview-iframe').contentWindow?.updateThemeLive?.(appState.themeState.theme);
  }
});

$('btn-save-theme').addEventListener('click', async () => {
  appState.themeState.theme = await api.saveTheme(appState.themeState.theme);
  showBanner('تم حفظ المظهر وتفعيله لكل الفيديوهات القادمة.', true);
});

$('btn-save-preset').addEventListener('click', async () => {
  const name = $('input-preset-name').value.trim() || 'قالبي المخصص';
  appState.themeState = await api.savePreset(name, appState.themeState.theme);
  $('input-preset-name').value = '';
  syncThemeControlsFromState();
  showBanner('تم حفظ القالب المخصص.', true);
});

$('btn-delete-preset').addEventListener('click', async () => {
  const id = $('select-preset').value;
  appState.themeState = await api.deletePreset(id);
  syncThemeControlsFromState();
});

$('btn-export-preset').addEventListener('click', () => {
  api.exportPresetFile({ name: 'studio-long-preset', theme: appState.themeState.theme });
});

$('btn-import-preset').addEventListener('click', async () => {
  const next = await api.importPresetFile();
  if (next) {
    appState.themeState = next;
    syncThemeControlsFromState();
    showBanner('تم استيراد القالب بنجاح.', true);
  }
});

// SCREEN 3: CHANNEL REFERENCE
function renderRefFilesList() {
  const box = $('ref-files-list');
  box.innerHTML = '';
  appState.refFilePaths.forEach((fp, i) => {
    const tag = document.createElement('span');
    tag.className = 'ref-file-item';
    tag.innerHTML = `<span>${escapeHtml(fp.split(/[\\/]/).pop())}</span><button type="button" class="btn-icon" style="font-size:14px">×</button>`;
    tag.querySelector('button').addEventListener('click', () => {
      appState.refFilePaths.splice(i, 1);
      renderRefFilesList();
    });
    box.appendChild(tag);
  });
}

$('btn-pick-ref-files').addEventListener('click', async () => {
  const files = await api.pickReferenceFiles();
  if (files?.length) {
    appState.refFilePaths.push(...files);
    renderRefFilesList();
  }
});

$('btn-analyze-ref').addEventListener('click', async () => {
  hideBanner();
  $('btn-analyze-ref').disabled = true;
  try {
    const res = await api.analyzeChannelReference({
      rawText: $('ref-paste-text').value,
      filePaths: appState.refFilePaths,
      dryRun: $('toggle-dry-run').checked
    });
    appState.reference = res;
    $('ref-style-md').value = res.styleMd;
    $('ref-profile-json').textContent = JSON.stringify(res.profile, null, 2);
    showBanner('تم تحليل المرجع وحفظ دليل الأسلوب بنجاح.', true);
  } catch (err) {
    showBanner(err.message || String(err));
  } finally {
    $('btn-analyze-ref').disabled = false;
  }
});

$('btn-save-ref-md').addEventListener('click', async () => {
  const res = await api.saveChannelReference({ styleMd: $('ref-style-md').value });
  appState.reference = res;
  showBanner('تم حفظ دليل أسلوب القناة.', true);
});

$('btn-reset-ref').addEventListener('click', async () => {
  const res = await api.resetChannelReference();
  appState.reference = res;
  $('ref-style-md').value = res.styleMd;
  $('ref-profile-json').textContent = JSON.stringify(res.profile, null, 2);
  showBanner('تمت استعادة الأسلوب المصري الافتراضي.', true);
});

// SCREEN 4: SETTINGS
function syncProviderFields() {
  const isOpenai = $('set-llm-provider').value === 'openai';
  $('gemini-fields').classList.toggle('hidden', isOpenai);
  $('openai-fields').classList.toggle('hidden', !isOpenai);
}

$('set-llm-provider').addEventListener('change', syncProviderFields);
$('set-gemini-model-preset').addEventListener('change', () => {
  $('set-gemini-model').value = $('set-gemini-model-preset').value;
});

$('set-voice-stability').addEventListener('input', () => {
  $('val-stability').textContent = Number($('set-voice-stability').value).toFixed(2);
});
$('set-voice-similarity').addEventListener('input', () => {
  $('val-similarity').textContent = Number($('set-voice-similarity').value).toFixed(2);
});
$('set-voice-speed').addEventListener('input', () => {
  $('val-speed').textContent = Number($('set-voice-speed').value).toFixed(2);
});

let selectedFontFolder = '';
$('btn-pick-font-folder').addEventListener('click', async () => {
  const dir = await api.pickFolder();
  if (dir) {
    selectedFontFolder = dir;
    $('font-folder-label').textContent = dir;
  }
});

function populateSettingsForm(data) {
  const s = data.settings;
  appState.settings = s;

  $('set-llm-provider').value = s.llm.provider;
  $('set-gemini-key').value = s.llm.geminiApiKey || '';
  $('set-gemini-model').value = s.llm.geminiModel || 'gemini-2.5-flash';
  $('set-openai-url').value = s.llm.openaiBaseUrl || 'http://127.0.0.1:31415/v1';
  $('set-openai-key').value = s.llm.openaiApiKey || '';
  $('set-openai-model').value = s.llm.openaiModel || 'auto';
  syncProviderFields();

  $('set-eleven-key').value = s.voice.elevenLabsApiKey || '';
  if (s.voice.voiceId) {
    const sel = $('set-eleven-voice');
    sel.innerHTML = `<option value="${escapeAttr(s.voice.voiceId)}">${escapeHtml(s.voice.voiceName || s.voice.voiceId)}</option>`;
  }
  $('set-voice-stability').value = s.voice.stability ?? 0.5;
  $('val-stability').textContent = Number(s.voice.stability ?? 0.5).toFixed(2);
  $('set-voice-similarity').value = s.voice.similarity ?? 0.75;
  $('val-similarity').textContent = Number(s.voice.similarity ?? 0.75).toFixed(2);
  $('set-voice-speed').value = s.voice.speed ?? 1.0;
  $('val-speed').textContent = Number(s.voice.speed ?? 1.0).toFixed(2);
  $('set-deepgram-key').value = s.deepgram.apiKey || '';

  $('set-fps').value = String(s.video.fps || 24);
  $('set-series-q').value = s.video.seriesQuestion || 'عارف ليه؟';
  $('set-series-tag').value = s.video.seriesTag || 'عارف ليه؟';
  selectedFontFolder = s.video.fontFolder || '';
  $('font-folder-label').textContent = selectedFontFolder || 'IBM Plex Sans Arabic (الافتراضي)';

  document.querySelectorAll('#approvals-bar input[type="checkbox"]').forEach((cb) => {
    cb.checked = s.approvals?.[cb.dataset.approval] === 'wait';
  });
}

function collectSettingsFromForm() {
  const voiceSel = $('set-eleven-voice');
  const voiceName = voiceSel.options[voiceSel.selectedIndex]?.textContent || '';
  return {
    llm: {
      provider: $('set-llm-provider').value,
      geminiApiKey: $('set-gemini-key').value,
      geminiModel: $('set-gemini-model').value,
      openaiBaseUrl: $('set-openai-url').value,
      openaiApiKey: $('set-openai-key').value,
      openaiModel: $('set-openai-model').value
    },
    voice: {
      elevenLabsApiKey: $('set-eleven-key').value,
      voiceId: voiceSel.value,
      voiceName,
      stability: Number($('set-voice-stability').value),
      similarity: Number($('set-voice-similarity').value),
      speed: Number($('set-voice-speed').value)
    },
    deepgram: {
      apiKey: $('set-deepgram-key').value
    },
    video: {
      fps: Number($('set-fps').value),
      seriesQuestion: $('set-series-q').value,
      seriesTag: $('set-series-tag').value,
      fontFolder: selectedFontFolder
    }
  };
}

$('btn-save-settings').addEventListener('click', async () => {
  const res = await api.saveSettings(collectSettingsFromForm());
  populateSettingsForm(res);
  showBanner('تم حفظ الإعدادات وتشفير المفاتيح بنجاح.', true);
});

$('btn-test-llm').addEventListener('click', async () => {
  hideBanner();
  $('btn-test-llm').disabled = true;
  try {
    const payload = collectSettingsFromForm().llm;
    const res = await api.testLlmConnection(payload);
    if (res.ok) showBanner(`نجح الاتصال بنموذج اللغة! الرد: ${res.reply}`, true);
    else showBanner(res.error || 'فشل الاتصال بنموذج اللغة.');
  } catch (err) {
    showBanner(err.message || String(err));
  } finally {
    $('btn-test-llm').disabled = false;
  }
});

$('btn-load-voices').addEventListener('click', async () => {
  hideBanner();
  $('btn-load-voices').disabled = true;
  try {
    const voices = await api.listElevenLabsVoices($('set-eleven-key').value);
    const sel = $('set-eleven-voice');
    const prevId = appState.settings?.voice?.voiceId;
    sel.innerHTML = '';
    for (const v of voices) {
      const opt = document.createElement('option');
      opt.value = v.voice_id;
      opt.textContent = `${v.name} (${v.category})`;
      if (v.voice_id === prevId) opt.selected = true;
      sel.appendChild(opt);
    }
    showBanner(`تم تحميل ${voices.length} صوتاً من ElevenLabs.`, true);
  } catch (err) {
    showBanner(err.message || String(err));
  } finally {
    $('btn-load-voices').disabled = false;
  }
});

// App Updates
$('btn-check-updates').addEventListener('click', async () => {
  hideBanner();
  $('btn-check-updates').disabled = true;
  try {
    const res = await api.checkForUpdates();
    showBanner(res?.message || 'تم التحقق من التحديثات.', res?.status !== 'error');
  } catch (err) {
    showBanner(err.message || String(err));
  } finally {
    $('btn-check-updates').disabled = false;
  }
});

$('btn-install-update').addEventListener('click', () => {
  api.installUpdate();
});

api.onUpdateStatus?.((info) => {
  if (!info) return;
  if (info.status === 'downloaded') {
    $('btn-install-update').classList.remove('hidden');
  }
  if (info.message) {
    showBanner(info.message, info.status !== 'error');
  }
});

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function escapeAttr(str) {
  return escapeHtml(str);
}

// Bootstrap
async function init() {
  const [settingsRes, themeRes, refRes] = await Promise.all([
    api.getSettings(),
    api.getThemeState(),
    api.getChannelReference()
  ]);

  populateSettingsForm(settingsRes);
  appState.themeState = themeRes;
  syncThemeControlsFromState();

  appState.reference = refRes;
  $('ref-style-md').value = refRes.styleMd || '';
  $('ref-profile-json').textContent = JSON.stringify(refRes.profile || {}, null, 2);

  await refreshProjectsList();
  await refreshEstimateInline();
  scalePreviewIframe();
}

init();
