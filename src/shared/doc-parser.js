import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const TEXT_EXTS = new Set(['.txt', '.md', '.srt', '.vtt', '.csv', '.json']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

/**
 * Minimal pure-Node DOCX ZIP reader (extracts word/document.xml text without external npm dependencies).
 */
function extractDocxText(buffer) {
  // Locate End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return '';

  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries && pos + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const fileName = buffer.toString('utf8', pos + 46, pos + 46 + nameLen);

    if (fileName === 'word/document.xml') {
      const lNameLen = buffer.readUInt16LE(localOffset + 26);
      const lExtraLen = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const compressed = buffer.subarray(dataStart, dataStart + compSize);
      const xmlBuf = method === 8 ? zlib.inflateRawSync(compressed) : compressed;
      const xml = xmlBuf.toString('utf8');
      return xml
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n\s+/g, '\n')
        .trim();
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }
  return '';
}

/**
 * Lightweight pure-Node PDF text extractor (handles uncompressed & FlateDecode text streams).
 */
function extractPdfText(buffer) {
  const raw = buffer.toString('latin1');
  const chunks = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;

  const extractParenStrings = (content) => {
    const out = [];
    const strRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let m;
    while ((m = strRe.exec(content)) !== null) {
      const txt = m[1]
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '')
        .replace(/\\([()\\])/g, '$1');
      if (txt.trim()) out.push(txt);
    }
    return out.join(' ');
  };

  while ((match = streamRe.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], 'latin1');
    let decoded = '';
    try {
      decoded = zlib.inflateSync(streamBytes).toString('utf8');
    } catch {
      decoded = streamBytes.toString('utf8');
    }
    if (decoded.includes('Tj') || decoded.includes('TJ')) {
      const extracted = extractParenStrings(decoded);
      if (extracted) chunks.push(extracted);
    }
  }

  return chunks.join('\n').trim();
}

export async function parseReferenceFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const name = path.basename(filePath);
  const buf = await fs.readFile(filePath);

  if (TEXT_EXTS.has(ext)) {
    return { name, kind: 'text', ext, text: buf.toString('utf8') };
  }
  if (ext === '.docx') {
    const text = extractDocxText(buf);
    return { name, kind: 'text', ext, text };
  }
  if (ext === '.pdf') {
    const text = extractPdfText(buf);
    return {
      name,
      kind: 'pdf',
      ext,
      text,
      base64: buf.toString('base64'),
      mimeType: 'application/pdf'
    };
  }
  if (IMAGE_EXTS.has(ext)) {
    const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return {
      name,
      kind: 'image',
      ext,
      text: `[صورة مرجعية: ${name}]`,
      base64: buf.toString('base64'),
      mimeType
    };
  }

  return { name, kind: 'text', ext, text: buf.toString('utf8') };
}
