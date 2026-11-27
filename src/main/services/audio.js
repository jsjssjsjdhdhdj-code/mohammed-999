import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import { translateArabicError } from '../../shared/defaults.js';

export function resolveBinaryPath(binPath) {
  if (!binPath) return '';
  return binPath.replace('app.asar', 'app.asar.unpacked');
}

export function getFfmpegPath() {
  const p = resolveBinaryPath(ffmpegStatic);
  if (!p) throw new Error(translateArabicError('ffmpeg binary missing'));
  return p;
}

export function getFfprobePath() {
  const p = resolveBinaryPath(ffprobeStatic?.path);
  if (!p) throw new Error(translateArabicError('ffprobe binary missing'));
  return p;
}

export function runProcess(bin, args, { signal, onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let stderr = '';
    let stdout = '';

    const onAbort = () => {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      reject(new Error('Aborted'));
    };

    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    proc.stdout?.on('data', (d) => {
      stdout += d.toString();
    });
    proc.stderr?.on('data', (d) => {
      const s = d.toString();
      stderr += s;
      onStderr?.(s);
    });
    proc.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(translateArabicError(`ffmpeg error: ${err.message}`)));
    });
    proc.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(translateArabicError(`ffmpeg exited with code ${code}: ${stderr.slice(-400)}`)));
    });
  });
}

export async function probeAudioDuration(filePath) {
  try {
    const ffprobe = getFfprobePath();
    const { stdout } = await runProcess(ffprobe, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath
    ]);
    const val = parseFloat(stdout.trim());
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export async function splitAudioIntoChunks(inputPath, outDir, chunkSeconds = 480) {
  await fs.mkdir(outDir, { recursive: true });
  const ffmpeg = getFfmpegPath();
  const pattern = path.join(outDir, 'dg_chunk_%03d.mp3');
  await runProcess(ffmpeg, [
    '-y',
    '-i', inputPath,
    '-f', 'segment',
    '-segment_time', String(chunkSeconds),
    '-ac', '1',
    '-ar', '16000',
    '-c:a', 'libmp3lame',
    '-b:a', '96k',
    pattern
  ]);
  const entries = (await fs.readdir(outDir))
    .filter((f) => f.startsWith('dg_chunk_') && f.endsWith('.mp3'))
    .sort()
    .map((f) => path.join(outDir, f));
  return entries;
}

export async function extractAudioSlice(inputPath, outPath, startSec, durationSec) {
  const ffmpeg = getFfmpegPath();
  await runProcess(ffmpeg, [
    '-y',
    '-ss', String(Math.max(0, startSec)),
    '-t', String(Math.max(0.2, durationSec)),
    '-i', inputPath,
    '-vn',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '48000',
    '-ac', '2',
    outPath
  ]);
  return outPath;
}

/**
 * Concatenates TTS audio chunks with `gapMs` ms of silence between chunks.
 */
export async function concatAudioChunksWithSilence(chunkFiles, outputPath, gapMs = 120) {
  const ffmpeg = getFfmpegPath();
  if (chunkFiles.length === 1) {
    await runProcess(ffmpeg, [
      '-y',
      '-i', chunkFiles[0],
      '-ar', '48000',
      '-ac', '2',
      '-c:a', 'libmp3lame',
      '-b:a', '192k',
      outputPath
    ]);
    return outputPath;
  }

  const gapSec = (gapMs / 1000).toFixed(3);
  const args = ['-y'];
  for (const f of chunkFiles) {
    args.push('-i', f);
  }
  args.push('-f', 'lavfi', '-t', gapSec, '-i', 'anullsrc=r=48000:cl=stereo');

  const gapIdx = chunkFiles.length;
  const filterParts = [];
  const concatInputs = [];

  for (let i = 0; i < chunkFiles.length; i++) {
    filterParts.push(`[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`);
    concatInputs.push(`[a${i}]`);
    if (i < chunkFiles.length - 1) {
      filterParts.push(`[${gapIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo[g${i}]`);
      concatInputs.push(`[g${i}]`);
    }
  }

  const totalInputs = concatInputs.length;
  filterParts.push(`${concatInputs.join('')}concat=n=${totalInputs}:v=0:a=1[out]`);

  args.push(
    '-filter_complex', filterParts.join(';'),
    '-map', '[out]',
    '-c:a', 'libmp3lame',
    '-b:a', '192k',
    outputPath
  );

  await runProcess(ffmpeg, args);
  return outputPath;
}

/**
 * Generates a mono/stereo 48kHz PCM WAV buffer for soft synthesized scene-cut SFX (whoosh or tick).
 */
export function buildSynthesizedSfxWav(type = 'tick') {
  const sampleRate = 48000;
  const duration = type === 'whoosh' ? 0.22 : 0.065;
  const numSamples = Math.floor(sampleRate * duration);
  const dataSize = numSamples * 2 * 2; // 16-bit stereo
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // stereo
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let noiseLP = 0;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const norm = i / numSamples;
    let sample = 0;

    if (type === 'whoosh') {
      const env = Math.sin(Math.PI * norm) ** 1.4;
      const white = (Math.random() * 2 - 1);
      noiseLP = noiseLP * 0.86 + white * 0.14;
      const sweep = Math.sin(2 * Math.PI * (180 + 420 * norm) * t) * 0.15;
      sample = (noiseLP * 0.55 + sweep) * env * 0.18;
    } else {
      const env = Math.exp(-norm * 6.5);
      sample = (Math.sin(2 * Math.PI * 820 * t) * 0.6 + Math.sin(2 * Math.PI * 1440 * t) * 0.4) * env * 0.16;
    }

    const int16 = Math.max(-32767, Math.min(32767, Math.round(sample * 32767)));
    const off = 44 + i * 4;
    buf.writeInt16LE(int16, off);
    buf.writeInt16LE(int16, off + 2);
  }
  return buf;
}

/**
 * Generates a silent/gentle-tone WAV placeholder for dry-run mode.
 */
export async function createDryRunWav(outputPath, durationSec) {
  const sampleRate = 24000;
  const dur = Math.max(1, Number(durationSec) || 5);
  const numSamples = Math.floor(sampleRate * dur);
  const dataSize = numSamples * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  const pcm = Buffer.alloc(dataSize);
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Very subtle low hum so audio stream is valid & non-zero
    const val = Math.round(Math.sin(2 * Math.PI * 220 * t) * 180 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 1.5 * t)));
    pcm.writeInt16LE(val, i * 2);
  }
  await fs.writeFile(outputPath, Buffer.concat([header, pcm]));
  return outputPath;
}

/**
 * Mixes narration audio + scene-cut SFX + optional ducked background music for a single part.
 */
export async function mixPartAudio({
  narrationPath,
  durationSec,
  sceneTimes = [],
  musicPath = '',
  partOffsetSec = 0,
  workDir,
  outputPath,
  signal
}) {
  const ffmpeg = getFfmpegPath();
  await fs.mkdir(workDir, { recursive: true });

  const tickPath = path.join(workDir, 'sfx_tick.wav');
  const whooshPath = path.join(workDir, 'sfx_whoosh.wav');
  await fs.writeFile(tickPath, buildSynthesizedSfxWav('tick'));
  await fs.writeFile(whooshPath, buildSynthesizedSfxWav('whoosh'));

  const validSfxTimes = sceneTimes
    .filter((t) => Number.isFinite(t) && t > 0.25 && t < durationSec - 0.2)
    .slice(0, 60);

  const args = ['-y', '-i', narrationPath];
  const filterSteps = ['[0:a]aformat=sample_rates=48000:channel_layouts=stereo[voice]'];
  let inputIdx = 1;
  const mixInputs = ['[voice]'];

  for (let i = 0; i < validSfxTimes.length; i++) {
    const sfxFile = i % 2 === 0 ? whooshPath : tickPath;
    args.push('-i', sfxFile);
    const delayMs = Math.round(validSfxTimes[i] * 1000);
    filterSteps.push(`[${inputIdx}:a]adelay=${delayMs}|${delayMs},volume=0.42[sfx${i}]`);
    mixInputs.push(`[sfx${i}]`);
    inputIdx++;
  }

  let hasMusic = false;
  if (musicPath) {
    try {
      await fs.access(musicPath);
      hasMusic = true;
    } catch {
      hasMusic = false;
    }
  }

  if (hasMusic) {
    args.push('-stream_loop', '-1', '-ss', String(Math.max(0, partOffsetSec % 120)), '-t', String(durationSec), '-i', musicPath);
    const musicIdx = inputIdx;
    if (mixInputs.length > 1) {
      filterSteps.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0,volume=${mixInputs.length}[v_sfx]`);
    } else {
      filterSteps.push('[voice]acopy[v_sfx]');
    }
    filterSteps.push('[v_sfx]asplit=2[v_main][v_sc]');
    filterSteps.push(`[${musicIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.18[mus_raw]`);
    filterSteps.push('[mus_raw][v_sc]sidechaincompress=threshold=0.025:ratio=7:attack=35:release=320[mus_ducked]');
    filterSteps.push('[v_main][mus_ducked]amix=inputs=2:duration=first:dropout_transition=0,volume=1.9[final_a]');
  } else if (mixInputs.length > 1) {
    filterSteps.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0,volume=${mixInputs.length}[final_a]`);
  } else {
    filterSteps.push('[voice]acopy[final_a]');
  }

  args.push(
    '-filter_complex', filterSteps.join(';'),
    '-map', '[final_a]',
    '-t', String(durationSec),
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '48000',
    '-ac', '2',
    outputPath
  );

  await runProcess(ffmpeg, args, { signal });
  return outputPath;
}

/**
 * Concatenates part MP4 files with -c copy, then normalizes audio loudness to -14 LUFS.
 */
export async function assembleFinalVideo({ partMp4Paths, workDir, finalOutputPath, signal, onProgress }) {
  const ffmpeg = getFfmpegPath();
  await fs.mkdir(workDir, { recursive: true });
  const concatListPath = path.join(workDir, 'concat_parts.txt');
  const lines = partMp4Paths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
  await fs.writeFile(concatListPath, lines.join('\n'), 'utf8');

  const rawJoinedPath = path.join(workDir, 'joined_raw.mp4');
  onProgress?.('دمج الفصول في ملف فيديو واحد بدون إعادة ضغط الصورة...');
  await runProcess(ffmpeg, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', concatListPath,
    '-c', 'copy',
    rawJoinedPath
  ], { signal });

  onProgress?.('ضبط مستوى الصوت النهائي (-14 LUFS)...');
  await runProcess(ffmpeg, [
    '-y',
    '-i', rawJoinedPath,
    '-c:v', 'copy',
    '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-movflags', '+faststart',
    finalOutputPath
  ], { signal });

  await fs.unlink(rawJoinedPath).catch(() => {});
  return finalOutputPath;
}
