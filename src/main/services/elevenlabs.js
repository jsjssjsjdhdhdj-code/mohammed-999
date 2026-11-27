import fs from 'node:fs/promises';
import path from 'node:path';
import { translateArabicError } from '../../shared/defaults.js';
import {
  splitNarrationIntoChunks,
  elevenLabsCharsToWords,
  offsetChunkTimings
} from '../../shared/parts.js';
import { concatAudioChunksWithSilence, probeAudioDuration } from './audio.js';

const BASE_URL = 'https://api.elevenlabs.io/v1';

export async function listElevenLabsVoices(apiKey) {
  if (!apiKey) throw new Error(translateArabicError('missing_key'));
  const res = await fetch(`${BASE_URL}/voices`, {
    headers: { 'xi-api-key': apiKey },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(translateArabicError(`HTTP ${res.status}: ${errText}`));
  }
  const data = await res.json();
  return (data.voices || []).map((v) => ({
    voice_id: v.voice_id,
    name: v.name,
    category: v.category || 'custom',
    labels: v.labels || {},
    preview_url: v.preview_url || ''
  }));
}

async function synthesizeSingleChunk({
  apiKey,
  voiceId,
  text,
  voiceSettings,
  previousText,
  nextText,
  signal
}) {
  const url = `${BASE_URL}/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`;
  const body = {
    text,
    model_id: 'eleven_multilingual_v2',
    voice_settings: {
      stability: Number(voiceSettings?.stability ?? 0.5),
      similarity_boost: Number(voiceSettings?.similarity ?? 0.75),
      speed: Number(voiceSettings?.speed ?? 1.0)
    }
  };
  if (previousText) body.previous_text = previousText.slice(-500);
  if (nextText) body.next_text = nextText.slice(0, 500);

  let attempt = 0;
  while (true) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal
    });

    if (res.ok) {
      return res.json();
    }
    const errText = await res.text().catch(() => '');
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      attempt++;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      continue;
    }
    throw new Error(translateArabicError(`HTTP ${res.status}: ${errText}`));
  }
}

/**
 * Splits long narration (<2500 chars per chunk at sentence boundaries),
 * synthesizes each chunk via ElevenLabs with previous_text / next_text continuity,
 * joins audio with 120ms silence gaps via ffmpeg, and offsets all word timings.
 */
export async function synthesizePartElevenLabs({
  apiKey,
  voiceId,
  voiceSettings,
  scriptText,
  workDir,
  outputAudioPath,
  onProgress,
  signal
}) {
  if (!apiKey) throw new Error(translateArabicError('missing_key'));
  if (!voiceId) throw new Error('اختر صوتاً من قائمة ElevenLabs أولاً من الإعدادات.');

  await fs.mkdir(workDir, { recursive: true });
  const chunks = splitNarrationIntoChunks(scriptText, 2450);
  if (chunks.length === 0) {
    throw new Error('النص فارغ ولا يمكن تحويله إلى صوت.');
  }

  const chunkFiles = [];
  const chunkTimings = [];

  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) throw new Error('Aborted');
    onProgress?.(`توليد المقطع الصوتي ${i + 1} من ${chunks.length} (${chunks[i].length} حرف)...`);

    const resp = await synthesizeSingleChunk({
      apiKey,
      voiceId,
      text: chunks[i],
      voiceSettings,
      previousText: i > 0 ? chunks[i - 1] : undefined,
      nextText: i < chunks.length - 1 ? chunks[i + 1] : undefined,
      signal
    });

    const chunkPath = path.join(workDir, `tts_chunk_${i}.mp3`);
    const audioBuf = Buffer.from(resp.audio_base64, 'base64');
    await fs.writeFile(chunkPath, audioBuf);
    chunkFiles.push(chunkPath);

    const words = elevenLabsCharsToWords(resp.alignment || resp.normalized_alignment);
    const probedDur = await probeAudioDuration(chunkPath);
    const alignmentDur = words.length ? words[words.length - 1].end : 0;
    const duration = probedDur > 0 ? probedDur : alignmentDur;

    chunkTimings.push({ words, duration });
  }

  await concatAudioChunksWithSilence(chunkFiles, outputAudioPath, 120);
  const offsetResult = offsetChunkTimings(chunkTimings, 0.12);
  const actualDuration = (await probeAudioDuration(outputAudioPath)) || offsetResult.totalDuration;

  return {
    audioPath: outputAudioPath,
    words: offsetResult.words,
    duration: actualDuration,
    chunkCount: chunks.length
  };
}
