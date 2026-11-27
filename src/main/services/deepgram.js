import fs from 'node:fs/promises';
import path from 'node:path';
import { translateArabicError } from '../../shared/defaults.js';
import { offsetChunkTimings } from '../../shared/parts.js';
import { probeAudioDuration, splitAudioIntoChunks } from './audio.js';

function buildDeepgramUrl(language = 'ar') {
  const safeLang = ['ar', 'en', 'de'].includes(language) ? language : 'ar';
  return `https://api.deepgram.com/v1/listen?model=nova-3&language=${safeLang}&punctuate=true&smart_format=true`;
}

async function transcribeSingleAudioChunk({ apiKey, filePath, language = 'ar', signal }) {
  const audioBuffer = await fs.readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType =
    ext === '.wav' ? 'audio/wav' : ext === '.m4a' ? 'audio/mp4' : ext === '.ogg' ? 'audio/ogg' : 'audio/mpeg';

  let attempt = 0;
  while (true) {
    const res = await fetch(buildDeepgramUrl(language), {
      method: 'POST',
      headers: {
        Authorization: `Token ${apiKey}`,
        'Content-Type': contentType
      },
      body: audioBuffer,
      signal
    });

    if (res.ok) {
      const json = await res.json();
      const alt = json?.results?.channels?.[0]?.alternatives?.[0];
      const words = (alt?.words || []).map((w) => ({
        word: w.punctuated_word || w.word || '',
        start: Number(w.start || 0),
        end: Number(w.end || 0),
        confidence: Number(w.confidence ?? 0.9)
      }));
      const duration = Number(json?.metadata?.duration || 0);
      return { words, duration, transcript: alt?.transcript || '' };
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
 * Transcribes an uploaded voice-over file with Deepgram nova-3 (ar).
 * Long files (>8 min) are split into chunks via ffmpeg and timings are offset cleanly.
 */
export async function transcribeWithDeepgram({
  apiKey,
  audioPath,
  workDir,
  language = 'ar',
  onProgress,
  signal
}) {
  if (!apiKey) throw new Error(translateArabicError('missing_key'));

  const totalDuration = await probeAudioDuration(audioPath);
  const chunkSeconds = 480; // 8 minutes per chunk

  if (totalDuration <= chunkSeconds) {
    onProgress?.(`تحليل التوقيت الصوتي عبر Deepgram (nova-3 / ${language})...`);
    const single = await transcribeSingleAudioChunk({ apiKey, filePath: audioPath, language, signal });
    return {
      words: single.words,
      duration: totalDuration || single.duration,
      transcript: single.transcript
    };
  }

  await fs.mkdir(workDir, { recursive: true });
  onProgress?.('تقسيم الملف الصوتي الطويل إلى مقاطع لإرسالها إلى Deepgram...');
  const chunks = await splitAudioIntoChunks(audioPath, workDir, chunkSeconds);

  const chunkResults = [];
  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) throw new Error('Aborted');
    onProgress?.(`تحليل المقطع ${i + 1} من ${chunks.length} عبر Deepgram...`);
    const res = await transcribeSingleAudioChunk({ apiKey, filePath: chunks[i], language, signal });
    const dur = (await probeAudioDuration(chunks[i])) || res.duration;
    chunkResults.push({ words: res.words, duration: dur });
  }

  const merged = offsetChunkTimings(chunkResults, 0);
  return {
    words: merged.words,
    duration: totalDuration || merged.totalDuration,
    transcript: ''
  };
}
