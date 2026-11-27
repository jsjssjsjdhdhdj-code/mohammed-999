import { translateArabicError } from '../../shared/defaults.js';

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Aborted'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    }, { once: true });
  });
}

async function fetchWithRetry(url, options, { maxRetries = 3, signal, onRetry } = {}) {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetch(url, { ...options, signal });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        if (RETRY_STATUSES.has(res.status) && attempt < maxRetries) {
          attempt++;
          const waitMs = Math.min(16000, 1200 * Math.pow(2, attempt - 1)) + Math.round(Math.random() * 400);
          onRetry?.(res.status, attempt, waitMs);
          await sleep(waitMs, signal);
          continue;
        }
        const err = new Error(`HTTP ${res.status}: ${bodyText.slice(0, 300)}`);
        err.status = res.status;
        throw err;
      }
      return res;
    } catch (err) {
      if (signal?.aborted || err.name === 'AbortError') {
        throw new Error('Aborted');
      }
      if (attempt < maxRetries && !err.status) {
        attempt++;
        const waitMs = 1200 * Math.pow(2, attempt - 1);
        onRetry?.('network', attempt, waitMs);
        await sleep(waitMs, signal);
        continue;
      }
      throw new Error(translateArabicError(err));
    }
  }
}

/**
 * Strips `<think>...</think>` blocks cleanly even across streaming chunks.
 */
export function createThinkStripper() {
  let buffer = '';
  let insideThink = false;

  return {
    push(chunk) {
      buffer += chunk;
      let output = '';

      while (buffer.length > 0) {
        if (!insideThink) {
          const openIdx = buffer.indexOf('<think>');
          if (openIdx === -1) {
            // Keep trailing partial '<think' prefix just in case
            const partialIdx = buffer.lastIndexOf('<');
            if (partialIdx !== -1 && '<think>'.startsWith(buffer.slice(partialIdx))) {
              output += buffer.slice(0, partialIdx);
              buffer = buffer.slice(partialIdx);
            } else {
              output += buffer;
              buffer = '';
            }
            break;
          }
          output += buffer.slice(0, openIdx);
          buffer = buffer.slice(openIdx + 7);
          insideThink = true;
        } else {
          const closeIdx = buffer.indexOf('</think>');
          if (closeIdx === -1) {
            // Keep trailing partial '</think'
            const partialIdx = buffer.lastIndexOf('<');
            buffer = partialIdx !== -1 ? buffer.slice(partialIdx) : '';
            break;
          }
          buffer = buffer.slice(closeIdx + 8);
          insideThink = false;
        }
      }
      return output;
    },
    flush() {
      const rem = insideThink ? '' : buffer;
      buffer = '';
      return rem;
    }
  };
}

export function extractJsonFromLlmText(text) {
  const cleaned = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  // Try direct parse
  try {
    return JSON.parse(cleaned);
  } catch {
    // Try fenced code block
  }

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Fall through
    }
  }

  // Extract outermost {...} or [...]
  const firstBrace = cleaned.indexOf('{');
  const firstBracket = cleaned.indexOf('[');
  let start = -1;
  let endChar = '}';
  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    start = firstBrace;
    endChar = '}';
  } else if (firstBracket !== -1) {
    start = firstBracket;
    endChar = ']';
  }

  if (start !== -1) {
    const last = cleaned.lastIndexOf(endChar);
    if (last > start) {
      return JSON.parse(cleaned.slice(start, last + 1));
    }
  }
  throw new Error('لم يرسل النموذج صيغة JSON صالحة. حاول مرة أخرى أو بدّل النموذج.');
}

async function streamGemini({
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  attachments = [],
  temperature = 0.7,
  responseMimeType,
  signal,
  onChunk,
  onRetry
}) {
  if (!apiKey) throw new Error(translateArabicError('missing_key'));
  const cleanModel = (model || 'gemini-2.5-flash').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

  const parts = [{ text: userPrompt }];
  for (const att of attachments) {
    if (att?.base64 && att?.mimeType) {
      parts.push({
        inlineData: {
          mimeType: att.mimeType,
          data: att.base64
        }
      });
    }
  }

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature,
      ...(responseMimeType ? { responseMimeType } : {})
    }
  };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  const res = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    },
    { signal, onRetry }
  );

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let sseBuf = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuf += decoder.decode(value, { stream: true });
    const lines = sseBuf.split(/\r?\n/);
    sseBuf = lines.pop() || '';

    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;
      try {
        const json = JSON.parse(dataStr);
        const textPart = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        if (textPart) {
          fullText += textPart;
          onChunk?.(textPart, fullText);
        }
      } catch {
        // Ignore partial SSE JSON
      }
    }
  }

  return fullText;
}

async function streamOpenAICompatible({
  baseUrl,
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  temperature = 0.7,
  signal,
  onChunk,
  onRetry
}) {
  const cleanBase = String(baseUrl || 'http://127.0.0.1:31415/v1').replace(/\/+$/, '');
  const url = `${cleanBase}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: userPrompt });

  const res = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: (model || 'auto').trim(),
        messages,
        temperature,
        stream: true
      })
    },
    { signal, onRetry }
  );

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const stripper = createThinkStripper();
  let sseBuf = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuf += decoder.decode(value, { stream: true });
    const lines = sseBuf.split(/\r?\n/);
    sseBuf = lines.pop() || '';

    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;
      try {
        const json = JSON.parse(dataStr);
        const delta = json?.choices?.[0]?.delta?.content ?? json?.choices?.[0]?.message?.content ?? '';
        if (delta) {
          const clean = stripper.push(delta);
          if (clean) {
            fullText += clean;
            onChunk?.(clean, fullText);
          }
        }
      } catch {
        // Ignore partial JSON
      }
    }
  }

  const tail = stripper.flush();
  if (tail) {
    fullText += tail;
    onChunk?.(tail, fullText);
  }
  return fullText;
}

export async function generateWithLLM(llmSettings, params) {
  const provider = llmSettings?.provider || 'gemini';
  if (provider === 'openai') {
    return streamOpenAICompatible({
      baseUrl: llmSettings.openaiBaseUrl,
      apiKey: llmSettings.openaiApiKey,
      model: llmSettings.openaiModel,
      ...params
    });
  }
  return streamGemini({
    apiKey: llmSettings.geminiApiKey,
    model: llmSettings.geminiModel,
    ...params
  });
}

export async function testLlmConnection(llmSettings) {
  const text = await generateWithLLM(llmSettings, {
    systemPrompt: 'أجب بكلمة واحدة فقط: جاهز',
    userPrompt: 'اختبار الاتصال: اكتب كلمة جاهز فقط.',
    temperature: 0.1
  });
  return { ok: true, reply: text.trim().slice(0, 80) };
}
