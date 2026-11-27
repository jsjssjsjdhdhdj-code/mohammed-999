import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { BrowserWindow } from 'electron';
import { fileURLToPath } from 'node:url';
import { getFfmpegPath } from './audio.js';
import { translateArabicError } from '../../shared/defaults.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RENDER_HTML_PATH = path.resolve(__dirname, '../../render/render.html');

async function discoverCustomFontFaces(fontFolder) {
  if (!fontFolder) return '';
  try {
    const files = await fs.readdir(fontFolder);
    const fontFiles = files.filter((f) => /\.(ttf|otf|woff2?)$/i.test(f));
    if (fontFiles.length === 0) return '';
    return fontFiles
      .slice(0, 4)
      .map((f) => {
        const full = path.join(fontFolder, f).replace(/\\/g, '/');
        const ext = path.extname(f).toLowerCase();
        const fmt = ext === '.woff2' ? 'woff2' : ext === '.woff' ? 'woff' : ext === '.otf' ? 'opentype' : 'truetype';
        return `@font-face { font-family: 'CustomArabicFont'; src: url('file:///${full}') format('${fmt}'); font-display: swap; }`;
      })
      .join('\n');
  } catch {
    return '';
  }
}

function writeFrameToStdin(stdin, buffer) {
  return new Promise((resolve, reject) => {
    const ok = stdin.write(buffer, (err) => {
      if (err) reject(err);
    });
    if (ok) {
      resolve();
    } else {
      stdin.once('drain', resolve);
    }
  });
}

/**
 * Renders one part (or captures a hook thumbnail) using a hidden offscreen BrowserWindow
 * piping raw BGRA 1920x1080 frames straight into ffmpeg stdin (no PNG files on disk).
 * Frees the offscreen BrowserWindow immediately when finished.
 */
export async function renderPartWithOffscreenWindow({
  partNumber,
  totalParts,
  durationSec,
  fps = 24,
  theme,
  storyboard,
  alignedWords,
  icons,
  audioPath,
  outputMp4Path,
  thumbnailOutPath = '',
  fontFolder = '',
  partTitle = '',
  dir = 'rtl',
  onProgress,
  onPreviewFrame,
  signal
}) {
  const width = 1920;
  const height = 1080;
  const safeFps = fps === 30 ? 30 : 24;
  const totalFrames = Math.max(1, Math.ceil(durationSec * safeFps));

  const customFontCss = await discoverCustomFontFaces(fontFolder);
  const ffmpeg = getFfmpegPath();

  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    backgroundColor: theme?.bg || '#0C1014',
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  let proc = null;

  try {
    win.webContents.setFrameRate(safeFps);
    await win.loadFile(RENDER_HTML_PATH);

    const payload = {
      theme,
      storyboard,
      words: alignedWords,
      icons,
      duration: durationSec,
      partNumber,
      totalParts,
      partTitle,
      dir,
      customFontCss
    };

    await win.webContents.executeJavaScript(
      `window.initRenderScene(${JSON.stringify(payload)})`
    );

    // Capture hook thumbnail from part 1 if requested
    if (thumbnailOutPath) {
      const thumbTime = Math.min(durationSec * 0.4, 2.2);
      await win.webContents.executeJavaScript(`window.drawFrame(${thumbTime})`);
      const thumbImg = await win.webContents.capturePage();
      await fs.writeFile(thumbnailOutPath, thumbImg.toPNG());
    }

    const ffmpegArgs = [
      '-y',
      '-f', 'rawvideo',
      '-pixel_format', 'bgra',
      '-video_size', `${width}x${height}`,
      '-framerate', String(safeFps),
      '-i', 'pipe:0',
      '-i', audioPath,
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '20',
      '-pix_fmt', 'yuv420p',
      '-r', String(safeFps),
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2',
      '-shortest',
      '-movflags', '+faststart',
      outputMp4Path
    ];

    proc = spawn(ffmpeg, ffmpegArgs, { windowsHide: true });
    let ffmpegErr = '';
    proc.stderr?.on('data', (d) => {
      ffmpegErr += d.toString();
    });

    const procExitPromise = new Promise((resolve, reject) => {
      proc.on('error', (err) => reject(new Error(translateArabicError(`ffmpeg error: ${err.message}`))));
      proc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(translateArabicError(`ffmpeg exited with code ${code}: ${ffmpegErr.slice(-400)}`)));
      });
    });

    const startedAt = Date.now();
    const previewEvery = Math.max(12, safeFps);

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) {
        throw new Error('Aborted');
      }

      const t = frameIdx / safeFps;
      await win.webContents.executeJavaScript(`window.drawFrame(${t.toFixed(5)})`);
      const image = await win.webContents.capturePage();
      const bitmap = image.toBitmap();

      await writeFrameToStdin(proc.stdin, bitmap);

      if (frameIdx % previewEvery === 0 || frameIdx === totalFrames - 1) {
        const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
        const doneFrames = frameIdx + 1;
        const speed = doneFrames / elapsedSec;
        const etaSec = Math.max(0, Math.round((totalFrames - doneFrames) / Math.max(0.1, speed)));
        const percent = Math.round((doneFrames / totalFrames) * 100);

        onProgress?.({
          frame: doneFrames,
          totalFrames,
          percent,
          etaSeconds: etaSec,
          fpsActual: Number(speed.toFixed(1))
        });

        if (onPreviewFrame) {
          const jpegBuf = image.resize({ width: 640, height: 360 }).toJPEG(72);
          onPreviewFrame(`data:image/jpeg;base64,${jpegBuf.toString('base64')}`);
        }
      }
    }

    proc.stdin.end();
    await procExitPromise;
    return outputMp4Path;
  } catch (err) {
    if (proc && !proc.killed) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    throw err;
  } finally {
    if (!win.isDestroyed()) {
      win.destroy();
    }
  }
}
