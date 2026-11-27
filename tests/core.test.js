import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  calculatePartsPlan,
  splitNarrationIntoChunks,
  offsetChunkTimings,
  elevenLabsCharsToWords
} from '../src/shared/parts.js';
import {
  alignTimingsToScript,
  charLCSLength,
  generateSRT
} from '../src/shared/timing-lcs.js';
import {
  validateAndRepairStoryboard,
  resolveIconsForStoryboard
} from '../src/shared/storyboard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('calculatePartsPlan splits 10 minutes into 5 parts of 2 minutes at 2.5 wps', () => {
  const plan = calculatePartsPlan({ totalMinutes: 10, partLengthMinutes: 2, wordsPerSecond: 2.5 });
  assert.equal(plan.numParts, 5);
  assert.equal(plan.totalWords, 1500);
  assert.equal(plan.parts.length, 5);
  const sumWords = plan.parts.reduce((acc, p) => acc + p.targetWords, 0);
  assert.equal(sumWords, 1500);
});

test('splitNarrationIntoChunks splits long text under 2500 chars at sentence boundaries', () => {
  const sentence = 'المخ البشري بيستهلك عشرين في المية من طاقة الجسم رغم إنه اتنين في المية بس من وزنه؟ ';
  const longText = sentence.repeat(80); // ~6500 chars
  const chunks = splitNarrationIntoChunks(longText, 2500);

  assert.ok(chunks.length >= 3);
  for (const c of chunks) {
    assert.ok(c.length <= 2500, `Chunk exceeded 2500 chars: ${c.length}`);
    assert.ok(c.endsWith('؟'), `Chunk did not split cleanly at sentence end: ${c.slice(-20)}`);
  }
});

test('offsetChunkTimings shifts timestamps by cumulative duration + 120ms silence gap', () => {
  const chunks = [
    {
      duration: 2.0,
      words: [
        { word: 'أهلاً', start: 0.1, end: 0.5 },
        { word: 'بيكم', start: 0.6, end: 1.1 }
      ]
    },
    {
      duration: 1.5,
      words: [
        { word: 'عارف', start: 0.05, end: 0.4 },
        { word: 'ليه؟', start: 0.5, end: 0.9 }
      ]
    }
  ];
  const res = offsetChunkTimings(chunks, 0.12);
  assert.equal(res.words.length, 4);
  assert.equal(res.words[2].start, 2.17); // 2.0 + 0.12 + 0.05
  assert.equal(res.words[3].end, 3.02);   // 2.0 + 0.12 + 0.9
  assert.equal(res.totalDuration, 3.62);  // 2.0 + 0.12 + 1.5
});

test('elevenLabsCharsToWords converts character alignment into word timestamps', () => {
  const alignment = {
    characters: ['ع', 'ا', 'ر', 'ف', ' ', 'ل', 'ي', 'ه'],
    character_start_times_seconds: [0.0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35],
    character_end_times_seconds: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.45]
  };
  const words = elevenLabsCharsToWords(alignment);
  assert.equal(words.length, 2);
  assert.equal(words[0].word, 'عارف');
  assert.equal(words[0].start, 0);
  assert.equal(words[0].end, 0.2);
  assert.equal(words[1].word, 'ليه');
  assert.equal(words[1].start, 0.25);
  assert.equal(words[1].end, 0.45);
});

test('alignTimingsToScript aligns via character LCS, preserves script spelling, and flags weak words', () => {
  const script = 'المخ البشري مذهل جداً، عارف ليه؟';
  const spoken = [
    { word: 'المخ', start: 0.0, end: 0.35, confidence: 0.98 },
    { word: 'البشرى', start: 0.38, end: 0.8, confidence: 0.95 }, // slight spelling difference (ى vs ي)
    // "مذهل" missing from STT -> interpolated & flagged weak
    { word: 'جدا', start: 1.25, end: 1.6, confidence: 0.9 },
    { word: 'عارف', start: 1.65, end: 2.0, confidence: 0.99 },
    { word: 'ليه', start: 2.05, end: 2.4, confidence: 0.99 }
  ];

  assert.equal(charLCSLength('البشري', 'البشري'), 6);
  const { alignedWords, weakIndices } = alignTimingsToScript(script, spoken);

  assert.equal(alignedWords.length, 6);
  // Preserves exact script spelling including punctuation & diacritic-less spelling
  assert.equal(alignedWords[1].word, 'البشري');
  assert.equal(alignedWords[2].word, 'مذهل');
  assert.equal(alignedWords[3].word, 'جداً،');
  assert.equal(alignedWords[5].word, 'ليه؟');

  // Monotonic timings
  for (let i = 1; i < alignedWords.length; i++) {
    assert.ok(alignedWords[i].start >= alignedWords[i - 1].start);
  }
  // Missing word "مذهل" at index 2 must be flagged weak
  assert.ok(weakIndices.includes(2));

  const srt = generateSRT(alignedWords);
  assert.ok(srt.includes('00:00:00,000 -->'));
  assert.ok(srt.includes('ليه؟'));
});

test('validateAndRepairStoryboard enforces intro@0 on part 1, sorted indices, no 3x template streak, and <=8s gaps', () => {
  // 60 words spanning 30 seconds (0.5s each)
  const words = Array.from({ length: 60 }, (_, i) => ({
    index: i,
    word: `كلمة${i}`,
    start: i * 0.5,
    end: (i + 1) * 0.5
  }));

  const messy = {
    scenes: [
      { type: 'process', template: 'flow', at: 40, title: 'متأخر', icons: ['brain'] },
      { type: 'concept', template: 'flow', at: 4, title: 'مبكر', icons: ['heart'] },
      { type: 'stat', template: 'flow', at: 10, title: 'تالت مرة نفس القالب', icons: ['chart'] },
      { type: 'compare', template: 'flow', at: 14, title: 'رابع مرة', icons: ['scale'] }
    ],
    accents: [
      [999, 'accent'], // invalid out-of-range
      [5, 'warning'],
      [2, 'invalid_tone']
    ]
  };

  const repaired = validateAndRepairStoryboard(messy, {
    words,
    partIndex: 0,
    totalParts: 2,
    maxSceneSeconds: 8
  });

  // First scene of part 1 must be intro at 0
  assert.equal(repaired.scenes[0].at, 0);
  assert.equal(repaired.scenes[0].type, 'intro');

  // Sorted indices & <= 8s gap between consecutive scenes
  for (let i = 1; i < repaired.scenes.length; i++) {
    assert.ok(repaired.scenes[i].at > repaired.scenes[i - 1].at);
    const dt = words[repaired.scenes[i].at].start - words[repaired.scenes[i - 1].at].start;
    assert.ok(dt <= 8.5, `Scene gap too long: ${dt}s`);
  }

  // No template 3 times in a row
  for (let i = 2; i < repaired.scenes.length; i++) {
    const same3 =
      repaired.scenes[i].template === repaired.scenes[i - 1].template &&
      repaired.scenes[i - 1].template === repaired.scenes[i - 2].template;
    assert.equal(same3, false, `Template repeated 3x at scene ${i}`);
  }

  // Accents validated
  assert.ok(repaired.accents.every(([idx]) => idx >= 0 && idx < words.length));
});

test('resolveIconsForStoryboard resolves aliases and returns only used icons', () => {
  const libPath = path.resolve(__dirname, '../assets/icons/icons.json');
  const iconLibrary = JSON.parse(fs.readFileSync(libPath, 'utf8'));

  const sb = {
    scenes: [
      { type: 'intro', template: 'orbit', at: 0, icons: ['mind', 'physics'], focusOrgan: 'cardio' }
    ]
  };
  const used = resolveIconsForStoryboard(sb, iconLibrary);
  assert.ok(used.brain);
  assert.ok(used.atom);
  assert.ok(used.heart);
  assert.equal(Object.keys(used).length, 3);
});
