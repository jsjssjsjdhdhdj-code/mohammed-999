/**
 * Arabic script tokenization and character-level LCS timing alignment.
 * Ensures captions preserve exact script spelling while inheriting spoken timestamps.
 */

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const PUNCT_EDGE_RE = /^[\s.,،؛:؟?!«»"“”'()\[\]{}…\-–—]+|[\s.,،؛:؟?!«»"“”'()\[\]{}…\-–—]+$/g;

export function normalizeArabicForMatch(token) {
  return String(token || '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(PUNCT_EDGE_RE, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim();
}

export function tokenizeArabicScript(scriptText) {
  const clean = String(scriptText || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  return clean
    .split(/\s+/)
    .map((raw, index) => ({
      index,
      raw,
      norm: normalizeArabicForMatch(raw)
    }))
    .filter((t) => t.raw.length > 0);
}

/**
 * Computes character-level Longest Common Subsequence length between two strings.
 */
export function charLCSLength(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  const m = s1.length;
  const n = s2.length;
  if (!m || !n) return 0;

  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);

  for (let i = 1; i <= m; i++) {
    const c1 = s1.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      if (c1 === s2.charCodeAt(j - 1)) {
        curr[j] = prev[j - 1] + 1;
      } else {
        curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return prev[n];
}

export function charSimilarity(a, b) {
  const s1 = normalizeArabicForMatch(a);
  const s2 = normalizeArabicForMatch(b);
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const lcs = charLCSLength(s1, s2);
  return (2 * lcs) / (s1.length + s2.length);
}

/**
 * Aligns spoken timed words (from ElevenLabs or Deepgram) onto the script's original tokens
 * using monotonic DP guided by character-level LCS similarity.
 * Unmatched script tokens receive interpolated timings and are flagged `weak: true`.
 *
 * @param {string} scriptText
 * @param {Array<{word: string, start: number, end: number, confidence?: number}>} timedWords
 * @returns {{
 *   alignedWords: Array<{index: number, word: string, norm: string, start: number, end: number, confidence: number, similarity: number, weak: boolean}>,
 *   weakIndices: number[],
 *   stats: { totalScriptWords: number, matchedWords: number, weakWords: number, matchRatio: number }
 * }}
 */
export function alignTimingsToScript(scriptText, timedWords = []) {
  const scriptTokens = tokenizeArabicScript(scriptText);
  if (scriptTokens.length === 0) {
    return {
      alignedWords: [],
      weakIndices: [],
      stats: { totalScriptWords: 0, matchedWords: 0, weakWords: 0, matchRatio: 1 }
    };
  }

  const spoken = (Array.isArray(timedWords) ? timedWords : [])
    .map((w, idx) => ({
      idx,
      raw: String(w.word || ''),
      norm: normalizeArabicForMatch(w.word || ''),
      start: Math.max(0, Number(w.start) || 0),
      end: Math.max(0.01, Number(w.end) || 0),
      confidence: Number.isFinite(Number(w.confidence)) ? Number(w.confidence) : 1
    }))
    .filter((w) => w.raw.length > 0);

  if (spoken.length === 0) {
    // Pure linear fallback
    const avg = 0.4;
    const alignedWords = scriptTokens.map((t, i) => ({
      index: i,
      word: t.raw,
      norm: t.norm,
      start: Number((i * avg).toFixed(4)),
      end: Number(((i + 1) * avg).toFixed(4)),
      confidence: 0,
      similarity: 0,
      weak: true
    }));
    return {
      alignedWords,
      weakIndices: alignedWords.map((w) => w.index),
      stats: {
        totalScriptWords: alignedWords.length,
        matchedWords: 0,
        weakWords: alignedWords.length,
        matchRatio: 0
      }
    };
  }

  const M = scriptTokens.length;
  const N = spoken.length;

  // Banded DP alignment for large scripts (up to thousands of words)
  // Window radius keeps O(M * window) fast even for 30-min scripts if chunked per part (~300-600 words/part)
  const band = Math.max(24, Math.abs(M - N) + 28);
  const NEG_INF = -1e9;

  // Store backpointers: 0 = diag (match), 1 = skip script, 2 = skip spoken
  const dpPrev = new Float64Array(N + 1).fill(NEG_INF);
  const dpCurr = new Float64Array(N + 1).fill(NEG_INF);
  const bt = new Uint8Array((M + 1) * (N + 1));

  dpPrev[0] = 0;
  for (let j = 1; j <= Math.min(N, band); j++) {
    dpPrev[j] = -0.25 * j;
    bt[j] = 2;
  }

  for (let i = 1; i <= M; i++) {
    dpCurr.fill(NEG_INF);
    const center = Math.round((i * N) / M);
    const jMin = Math.max(0, center - band);
    const jMax = Math.min(N, center + band);

    for (let j = jMin; j <= jMax; j++) {
      let best = NEG_INF;
      let dir = 1;

      // Skip script token
      if (dpPrev[j] > NEG_INF / 2) {
        const cand = dpPrev[j] - 0.35;
        if (cand > best) {
          best = cand;
          dir = 1;
        }
      }

      // Skip spoken token
      if (j > 0 && dpCurr[j - 1] > NEG_INF / 2) {
        const cand = dpCurr[j - 1] - 0.25;
        if (cand > best) {
          best = cand;
          dir = 2;
        }
      }

      // Match i-1 with j-1
      if (j > 0 && dpPrev[j - 1] > NEG_INF / 2) {
        const sim = charSimilarity(scriptTokens[i - 1].norm, spoken[j - 1].norm);
        const score = sim >= 0.5 ? (sim * 2.0) : (sim - 0.8);
        const cand = dpPrev[j - 1] + score;
        if (cand > best) {
          best = cand;
          dir = 0;
        }
      }

      dpCurr[j] = best;
      bt[i * (N + 1) + j] = dir;
    }

    dpPrev.set(dpCurr);
  }

  // Backtrack from (M, N)
  let i = M;
  let j = N;
  // Find best reachable j if N was slightly off band
  if (dpPrev[N] <= NEG_INF / 2) {
    let bestJ = N;
    let bestVal = NEG_INF;
    for (let k = 0; k <= N; k++) {
      if (dpPrev[k] > bestVal) {
        bestVal = dpPrev[k];
        bestJ = k;
      }
    }
    j = bestJ;
  }

  const matchedSpokenForScript = new Array(M).fill(null);
  while (i > 0 || j > 0) {
    const dir = bt[i * (N + 1) + j];
    if (i > 0 && j > 0 && dir === 0) {
      const sim = charSimilarity(scriptTokens[i - 1].norm, spoken[j - 1].norm);
      if (sim >= 0.42) {
        matchedSpokenForScript[i - 1] = { spoken: spoken[j - 1], similarity: sim };
      }
      i--;
      j--;
    } else if (i > 0 && (j === 0 || dir === 1)) {
      i--;
    } else {
      j--;
    }
  }

  // Fill unmatched script tokens via linear interpolation between matched anchors
  const totalDuration = Math.max(0.2, spoken[spoken.length - 1].end);
  const alignedWords = new Array(M);

  // First pass: assign anchored words
  for (let k = 0; k < M; k++) {
    const match = matchedSpokenForScript[k];
    if (match) {
      const sp = match.spoken;
      const isWeak = match.similarity < 0.72 || sp.confidence < 0.55;
      alignedWords[k] = {
        index: k,
        word: scriptTokens[k].raw,
        norm: scriptTokens[k].norm,
        start: Number(sp.start.toFixed(4)),
        end: Number(Math.max(sp.start + 0.04, sp.end).toFixed(4)),
        confidence: Number(sp.confidence.toFixed(3)),
        similarity: Number(match.similarity.toFixed(3)),
        weak: isWeak
      };
    }
  }

  // Second pass: interpolate gaps monotonically
  let idx = 0;
  while (idx < M) {
    if (alignedWords[idx]) {
      idx++;
      continue;
    }
    const gapStartIdx = idx;
    while (idx < M && !alignedWords[idx]) idx++;
    const gapEndIdx = idx - 1;
    const count = gapEndIdx - gapStartIdx + 1;

    const prevEnd = gapStartIdx > 0 ? alignedWords[gapStartIdx - 1].end : 0;
    const nextStart = idx < M ? alignedWords[idx].start : totalDuration;
    const span = Math.max(0.08 * count, nextStart - prevEnd);
    const step = span / count;

    for (let g = 0; g < count; g++) {
      const s = prevEnd + g * step;
      const e = prevEnd + (g + 1) * step;
      alignedWords[gapStartIdx + g] = {
        index: gapStartIdx + g,
        word: scriptTokens[gapStartIdx + g].raw,
        norm: scriptTokens[gapStartIdx + g].norm,
        start: Number(s.toFixed(4)),
        end: Number(Math.max(s + 0.04, e).toFixed(4)),
        confidence: 0,
        similarity: 0,
        weak: true
      };
    }
  }

  // Guarantee strict non-overlapping monotonic start times
  for (let k = 1; k < alignedWords.length; k++) {
    if (alignedWords[k].start < alignedWords[k - 1].start) {
      alignedWords[k].start = alignedWords[k - 1].end;
    }
    if (alignedWords[k].end <= alignedWords[k].start) {
      alignedWords[k].end = Number((alignedWords[k].start + 0.06).toFixed(4));
    }
  }

  const weakIndices = alignedWords.filter((w) => w.weak).map((w) => w.index);
  const matchedWords = alignedWords.length - weakIndices.length;

  return {
    alignedWords,
    weakIndices,
    stats: {
      totalScriptWords: alignedWords.length,
      matchedWords,
      weakWords: weakIndices.length,
      matchRatio: Number((matchedWords / Math.max(1, alignedWords.length)).toFixed(3))
    }
  };
}

export function formatSrtTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)},${pad(ms, 3)}`;
}

export function generateSRT(alignedWords = [], wordsPerCue = 7) {
  if (!Array.isArray(alignedWords) || alignedWords.length === 0) return '';
  const cues = [];
  let i = 0;

  while (i < alignedWords.length) {
    const slice = [];
    while (i < alignedWords.length && slice.length < wordsPerCue) {
      const w = alignedWords[i];
      slice.push(w);
      i++;
      if (/[.!؟،؛\n]$/.test(w.word) && slice.length >= 3) break;
    }
    const start = slice[0].start;
    const end = slice[slice.length - 1].end;
    const text = slice.map((w) => w.word).join(' ');
    cues.push(`${cues.length + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${text}`);
  }

  return cues.join('\n\n') + '\n';
}

export function formatTimestampLabel(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function generateChaptersText(partsMeta = []) {
  return partsMeta
    .map((p) => `${formatTimestampLabel(p.startTime || 0)} ${p.title || `الفصل ${p.index}`}`)
    .join('\n');
}
