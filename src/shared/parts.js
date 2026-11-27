/**
 * Pure functions for video part planning, TTS narration chunking (<2500 chars at sentence boundaries),
 * timing chunk offsetting (with 120ms silence gap), and resource/cost estimation.
 */

export function calculatePartsPlan({ totalMinutes = 5, partLengthMinutes = 2, wordsPerSecond = 2.5 } = {}) {
  const safeTotalMin = Math.min(60, Math.max(1, Number(totalMinutes) || 5));
  const safePartMin = Math.min(4, Math.max(1, Number(partLengthMinutes) || 2));
  const safeWps = Math.min(4, Math.max(1.5, Number(wordsPerSecond) || 2.5));

  const numParts = Math.max(1, Math.ceil(safeTotalMin / safePartMin));
  const totalSeconds = Math.round(safeTotalMin * 60);
  const totalWords = Math.round(totalSeconds * safeWps);

  const parts = [];
  let assignedSeconds = 0;
  let assignedWords = 0;

  for (let i = 0; i < numParts; i++) {
    const isLast = i === numParts - 1;
    const partSeconds = isLast
      ? Math.max(20, totalSeconds - assignedSeconds)
      : Math.round(totalSeconds / numParts);
    const partWords = isLast
      ? Math.max(40, totalWords - assignedWords)
      : Math.round(partSeconds * safeWps);

    assignedSeconds += partSeconds;
    assignedWords += partWords;

    parts.push({
      index: i + 1,
      targetSeconds: partSeconds,
      targetWords: partWords
    });
  }

  return {
    totalMinutes: safeTotalMin,
    partLengthMinutes: safePartMin,
    wordsPerSecond: safeWps,
    numParts,
    totalSeconds,
    totalWords,
    parts
  };
}

/**
 * Splits Arabic/mixed narration text into chunks strictly under `maxChars` (default 2500)
 * at natural sentence boundaries (. ؟ ! \n), falling back to commas or spaces if a single sentence exceeds maxChars.
 */
export function splitNarrationIntoChunks(text, maxChars = 2500) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const limit = Math.max(200, Math.min(4500, Number(maxChars) || 2500));
  if (clean.length <= limit) return [clean];

  // Split into sentence-like segments keeping punctuation attached
  const rawSentences = clean.match(/[^.!؟\n]+(?:[.!؟\n]+|$)/g) || [clean];
  const chunks = [];
  let current = '';

  const pushCurrent = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = '';
  };

  for (const rawSentence of rawSentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (sentence.length > limit) {
      // Flush existing buffer first
      pushCurrent();
      // Split oversized sentence on commas/spaces
      const words = sentence.split(/\s+/);
      let piece = '';
      for (const word of words) {
        if (!piece) {
          piece = word;
        } else if (piece.length + 1 + word.length <= limit) {
          piece += ' ' + word;
        } else {
          chunks.push(piece);
          piece = word;
        }
      }
      if (piece) {
        current = piece;
      }
      continue;
    }

    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= limit) {
      current += ' ' + sentence;
    } else {
      pushCurrent();
      current = sentence;
    }
  }

  pushCurrent();
  return chunks;
}

/**
 * Offsets word or character timing entries across concatenated audio chunks,
 * accounting for `silenceGapSeconds` (default 0.12s = 120ms) between chunks.
 *
 * @param {Array<{words: Array<{word: string, start: number, end: number}>, duration: number}>} chunkResults
 * @param {number} silenceGapSeconds
 * @returns {{ words: Array<{word: string, start: number, end: number, chunkIndex: number}>, totalDuration: number }}
 */
export function offsetChunkTimings(chunkResults, silenceGapSeconds = 0.12) {
  const gap = Math.max(0, Number(silenceGapSeconds) || 0);
  const allWords = [];
  let cumulativeOffset = 0;

  for (let i = 0; i < chunkResults.length; i++) {
    const chunk = chunkResults[i] || {};
    const words = Array.isArray(chunk.words) ? chunk.words : [];

    for (const w of words) {
      const start = Math.max(0, Number(w.start) || 0) + cumulativeOffset;
      const end = Math.max(start + 0.01, (Number(w.end) || 0) + cumulativeOffset);
      allWords.push({
        word: String(w.word || ''),
        start: Number(start.toFixed(4)),
        end: Number(end.toFixed(4)),
        confidence: w.confidence ?? 1,
        chunkIndex: i
      });
    }

    const chunkDur = Number(chunk.duration) > 0
      ? Number(chunk.duration)
      : (words.length ? Math.max(...words.map((x) => Number(x.end) || 0)) : 0);

    cumulativeOffset += chunkDur;
    if (i < chunkResults.length - 1) {
      cumulativeOffset += gap;
    }
  }

  return {
    words: allWords,
    totalDuration: Number(cumulativeOffset.toFixed(4))
  };
}

/**
 * Converts ElevenLabs character-level alignment ({ characters, character_start_times_seconds, character_end_times_seconds })
 * into word-level timings [{ word, start, end }].
 */
export function elevenLabsCharsToWords(alignment) {
  if (!alignment || !Array.isArray(alignment.characters)) return [];
  const { characters, character_start_times_seconds: starts = [], character_end_times_seconds: ends = [] } = alignment;

  const words = [];
  let buf = '';
  let wordStart = null;
  let wordEnd = null;

  for (let i = 0; i < characters.length; i++) {
    const ch = characters[i];
    const s = Number(starts[i] ?? 0);
    const e = Number(ends[i] ?? s);

    if (/^\s$/.test(ch)) {
      if (buf) {
        words.push({
          word: buf,
          start: Number((wordStart ?? 0).toFixed(4)),
          end: Number(Math.max((wordStart ?? 0) + 0.02, wordEnd ?? 0).toFixed(4))
        });
        buf = '';
        wordStart = null;
        wordEnd = null;
      }
    } else {
      if (wordStart === null) wordStart = s;
      wordEnd = e;
      buf += ch;
    }
  }

  if (buf) {
    words.push({
      word: buf,
      start: Number((wordStart ?? 0).toFixed(4)),
      end: Number(Math.max((wordStart ?? 0) + 0.02, wordEnd ?? 0).toFixed(4))
    });
  }

  return words;
}

export function estimateJobResources({ totalMinutes = 5, partLengthMinutes = 2, fps = 24, voiceMode = 'elevenlabs' } = {}) {
  const plan = calculatePartsPlan({ totalMinutes, partLengthMinutes });
  // Average Arabic word ~ 5.5 characters including space
  const estimatedChars = Math.round(plan.totalWords * 5.6);
  // 1 outline + (script + storyboard + self-review) per part + 1 youtube meta
  const llmCalls = 1 + plan.numParts * 3 + 1;
  const totalFrames = Math.round(plan.totalSeconds * (fps || 24));
  // Conservative desktop render speed ~ 18 frames/sec via offscreen capture -> ffmpeg
  const estimatedRenderMinutes = Math.max(0.5, Number((totalFrames / 18 / 60).toFixed(1)));

  return {
    numParts: plan.numParts,
    totalWords: plan.totalWords,
    estimatedElevenLabsChars: voiceMode === 'elevenlabs' ? estimatedChars : 0,
    llmCalls,
    totalFrames,
    estimatedRenderMinutes,
    isHeavyJob: totalMinutes >= 10 || estimatedChars >= 9000
  };
}
