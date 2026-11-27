import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fontsDir = path.resolve(__dirname, '../assets/fonts');

const FONT_FILES = [
  {
    name: 'IBMPlexSansArabic-Regular.ttf',
    url: 'https://github.com/IBM/plex/raw/master/packages/plex-sans-arabic/fonts/complete/ttf/IBMPlexSansArabic-Regular.ttf'
  },
  {
    name: 'IBMPlexSansArabic-Medium.ttf',
    url: 'https://github.com/IBM/plex/raw/master/packages/plex-sans-arabic/fonts/complete/ttf/IBMPlexSansArabic-Medium.ttf'
  },
  {
    name: 'IBMPlexSansArabic-Bold.ttf',
    url: 'https://github.com/IBM/plex/raw/master/packages/plex-sans-arabic/fonts/complete/ttf/IBMPlexSansArabic-Bold.ttf'
  }
];

async function main() {
  await fs.mkdir(fontsDir, { recursive: true });
  for (const font of FONT_FILES) {
    const dest = path.join(fontsDir, font.name);
    try {
      const stat = await fs.stat(dest);
      if (stat.size > 10000) continue;
    } catch {
      // File missing, proceed to download
    }
    try {
      const res = await fetch(font.url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 10000) {
        await fs.writeFile(dest, buf);
        console.log(`[fonts] Downloaded ${font.name}`);
      }
    } catch (err) {
      console.warn(`[fonts] Could not download ${font.name} (will use system fallback): ${err.message}`);
    }
  }
}

main();
