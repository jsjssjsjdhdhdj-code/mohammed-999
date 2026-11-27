import path from 'node:path';
import { calculatePartsPlan } from '../../shared/parts.js';
import { createDryRunWav } from './audio.js';

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Aborted'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('Aborted'));
    }, { once: true });
  });
}

export async function mockGenerateOutline({ topic, totalMinutes, partLengthMinutes, wordsPerSecond, dialect = 'egyptian', seriesQuestion = 'عارف ليه؟', onChunk, signal }) {
  const plan = calculatePartsPlan({ totalMinutes, partLengthMinutes, wordsPerSecond });
  const isEn = dialect === 'english';
  const isDe = dialect === 'german';

  const arcNames = isEn
    ? ['The Hook & Mystery', 'The Hidden Mechanism', 'Going Deeper', 'The Unexpected Twist', 'The Big Picture']
    : isDe
      ? ['Der Einstieg & das Rätsel', 'Der versteckte Mechanismus', 'Tiefer eintauchen', 'Die unerwartete Wende', 'Das Gesamtbild']
      : ['اللغز والبداية', 'الآلية الخفية', 'التعمق العلمي', 'المفاجأة غير المتوقعة', 'الصورة الكاملة والخاتمة'];

  const outline = {
    title: isEn ? `The Science Behind: ${topic}` : isDe ? `Die Wissenschaft hinter: ${topic}` : `السر العلمي وراء: ${topic}`,
    hook: isEn
      ? `Every single second, ${topic} is happening right under your nose — here is why.`
      : isDe
        ? `Jede einzelne Sekunde passiert ${topic} direkt vor deinen Augen — weißt du warum?`
        : `تخيل إن ${topic} بيحصل حوالينا كل يوم من غير ما ناخد بالنا، بس وراه آلية مذهلة في الفيزياء والأحياء!`,
    parts: plan.parts.map((p, i) => ({
      index: i + 1,
      title: i === 0 ? arcNames[0] : i === plan.parts.length - 1 ? arcNames[4] : `${arcNames[Math.min(3, i)]} (${i + 1})`,
      goal: isEn
        ? `Explain ${topic} clearly with an everyday analogy`
        : isDe
          ? `${topic} verständlich mit einem Alltagsvergleich erklären`
          : `شرح تفاصيل ${topic} بتشبيه بسيط ومعلومة دقيقة`,
      key_points: isEn
        ? [`Daily observation about ${topic}`, 'Why does this happen?', 'Practical everyday analogy']
        : isDe
          ? [`Alltagsbeobachtung zu ${topic}`, 'Warum passiert das?', 'Anschaulicher Alltagsvergleich']
          : [`الملاحظة اليومية المرتبطة بـ ${topic}`, `التفسير العلمي المبسط (${seriesQuestion})`, 'تشبيه عملي من الحياة اليومية'],
      target_words: p.targetWords
    }))
  };

  const jsonStr = JSON.stringify(outline, null, 2);
  for (let i = 0; i < jsonStr.length; i += 60) {
    await delay(15, signal);
    onChunk?.(jsonStr.slice(i, i + 60));
  }
  return outline;
}

export async function mockGeneratePartScript({ topic, part, partIndex, totalParts, dialect = 'egyptian', seriesQuestion = 'عارف ليه؟', onChunk, signal }) {
  const targetWords = Math.max(60, Number(part.target_words) || 260);
  const isEn = dialect === 'english';
  const isDe = dialect === 'german';

  const sentences = isEn ? [
    partIndex === 0
      ? `Every single second, something remarkable related to ${topic} happens without you even noticing.`
      : `Now let us zoom in even closer on how ${topic} actually works.`,
    `Do you know why? Because your body runs this system like a high-precision clock.`,
    `Think of it like a busy subway network routing signals in milliseconds.`,
    `Ninety-nine percent of the work happens quietly beneath the surface.`,
    partIndex === totalParts - 1
      ? `That is the real secret behind ${topic} — next time you see it, you will know why.`
      : `And that leads directly into the surprising mechanism in the next chapter.`
  ] : isDe ? [
    partIndex === 0
      ? `Jede Sekunde passiert etwas Erstaunliches rund um ${topic}, ohne dass du es merkst.`
      : `Schauen wir uns jetzt noch genauer an, wie ${topic} wirklich funktioniert.`,
    `Weißt du warum? Weil dieses System im Hintergrund wie ein präzises Uhrwerk arbeitet.`,
    `Stell es dir vor wie ein geschäftiges U-Bahn-Netz, das Signale in Millisekunden weiterleitet.`,
    `Neunundneunzig Prozent der Arbeit laufen völlig lautlos unter der Oberfläche ab.`,
    partIndex === totalParts - 1
      ? `Genau das ist das Geheimnis hinter ${topic} — beim nächsten Mal weißt du sofort warum.`
      : `Und genau das führt uns direkt zum überraschenden nächsten Schritt.`
  ] : [
    partIndex === 0
      ? `في كل ثانية بيحصل حاجة غريبة ليها علاقة بـ ${topic} ومحدش فينا بياخد باله منها.`
      : `نكمل بقى رحلتنا مع ${topic} عشان نفهم الصورة من زاوية أعمق.`,
    `${seriesQuestion} لأن النظام اللي بيتحكم في الظاهرة دي بيشتغل بدقة متناهية تشبه ساعة ميكانيكية صغيرة جداً.`,
    `تخيل إن جوه النظام ده إشارات سريعة بتتنقل زي شبكة مترو أنفاق مزدحمة في ساعة الذروة.`,
    `الدراسات الحديثة بتوضح إن التوازن بين Energy والاستجابة الحيوية هو اللي بيحمي الجسم والطبيعة من الانهيار.`,
    `المفاجأة بقى إن أبسط تغيير في الظروف المحيطة ممكن يقلب المعادلة دي تماماً خلال أجزاء من الثانية.`,
    partIndex === totalParts - 1
      ? `وبكده نكون شفنا الصورة الكاملة وراء ${topic}، فكر فيها المرة الجاية واسأل نفسك: إيه اللي لسه مستخبي؟`
      : `وده بياخدنا مباشرة للخطوة الأهم في الفصل الجاي من قصتنا العلمية.`
  ];

  const words = [];
  let sIdx = 0;
  while (words.length < targetWords) {
    const piece = sentences[sIdx % sentences.length].split(/\s+/);
    words.push(...piece);
    sIdx++;
  }
  const scriptText = words.slice(0, targetWords).join(' ');

  const output = `TITLE: ${part.title}\n\nSCRIPT:\n${scriptText}\n\nSOURCES:\n- Nature Reviews Science (2024)\n- MIT OpenCourseWare Explainer Notes`;
  for (let i = 0; i < output.length; i += 45) {
    await delay(12, signal);
    onChunk?.(output.slice(i, i + 45));
  }

  return {
    title: part.title,
    script: scriptText,
    sources: ['Nature Reviews Science (2024)', 'MIT OpenCourseWare Explainer Notes']
  };
}

export async function mockSynthesizePartVoice({ scriptText, outputAudioPath, signal }) {
  if (signal?.aborted) throw new Error('Aborted');
  const tokens = String(scriptText || '').trim().split(/\s+/).filter(Boolean);
  const words = [];
  let cursor = 0.08;

  for (const token of tokens) {
    const dur = Math.min(0.65, Math.max(0.22, token.length * 0.055));
    words.push({
      word: token,
      start: Number(cursor.toFixed(4)),
      end: Number((cursor + dur).toFixed(4)),
      confidence: 0.98
    });
    cursor += dur + 0.06;
  }

  const totalDuration = Math.max(2, Number((cursor + 0.4).toFixed(3)));
  const wavPath = outputAudioPath.replace(/\.mp3$/i, '.wav');
  await createDryRunWav(wavPath, totalDuration);
  return {
    audioPath: wavPath,
    words,
    duration: totalDuration,
    chunkCount: 1
  };
}

export function mockGenerateStoryboard({ words, partIndex, totalParts, partTitle }) {
  const templates = ['orbit', 'zoom', 'flow', 'body', 'chart', 'layers', 'cards', 'meter', 'cycle', 'timeline', 'map'];
  const types = ['intro', 'question', 'concept', 'process', 'stat', 'compare', 'recap'];
  const iconSets = [
    ['atom', 'wave'],
    ['brain', 'neuron'],
    ['heart', 'blood'],
    ['dna', 'cell'],
    ['chart', 'target'],
    ['bulb', 'gear']
  ];

  const scenes = [];
  const stepWords = Math.max(6, Math.round(6 / 0.4)); // ~every 6s
  for (let idx = 0, s = 0; idx < words.length; idx += stepWords, s++) {
    const isFirstPartIntro = partIndex === 0 && s === 0;
    const isFinalRecap = partIndex === totalParts - 1 && idx + stepWords >= words.length;
    scenes.push({
      type: isFirstPartIntro ? 'intro' : isFinalRecap ? 'recap' : types[(s + 1) % (types.length - 1)],
      template: templates[(s + partIndex * 2) % templates.length],
      at: idx,
      title: s === 0 ? (partTitle || 'الفصل العلمي') : `نقطة محورية ${s + 1}`,
      subtitle: 'توضيح بصري متزامن',
      icons: iconSets[s % iconSets.length],
      items: ['المؤثر الأول', 'التفاعل الأساسي', 'النتيجة النهائية'],
      statValue: `${65 + ((s * 7) % 30)}%`,
      statLabel: 'معدل الكفاءة المرصود',
      meterValue: 60 + ((s * 11) % 35),
      focusOrgan: s % 2 === 0 ? 'brain' : 'heart'
    });
  }

  const accents = [];
  for (let i = 3; i < words.length; i += 11) {
    accents.push([i, i % 2 === 0 ? 'accent' : 'accent2']);
  }

  return { scenes, accents };
}

export async function mockGenerateYouTubeMeta({ topic, outline, sources }) {
  return {
    titles: [
      `السر اللي محدش قالهولك عن ${topic}`,
      `إزاي ${topic} بيشتغل فعلاً؟ (${outline.title})`,
      `الحقيقة العلمية الكاملة وراء ${topic}`
    ],
    description: `${outline.hook}\n\nفي الحلقة دي بنشرح بالتفصيل وبطريقة بسيطة ${topic}.\n\nالمصادر:\n${(sources || []).map((s) => `- ${s}`).join('\n')}`,
    sources: sources?.length ? sources : ['Nature Science Digest', 'Scientific American']
  };
}

export async function mockAnalyzeReference({ rawText }) {
  const snippet = String(rawText || '').trim().slice(0, 140);
  return {
    styleMd: `# دليل أسلوب القناة (مستخلص تلقائياً)\n\n- **الافتتاحية**: جملة قصيرة تضع المشاهد أمام مفارقة علمية مباشرة.\n- **السؤال المتكرر**: «عارف ليه؟» للانتقال من السؤال إلى الشرح.\n- **الأسلوب**: جمل سريعة، تشبيه من الحياة اليومية، وحفظ المصطلح العلمي بالإنجليزية.\n\n${snippet ? `> مقتطف مرجعي: ${snippet}...` : ''}`,
    profile: {
      hookType: 'surprising_everyday_question',
      signaturePhrases: ['عارف ليه؟', 'خلينا نبص جوه'],
      sentenceLength: 'short_6_to_12_words',
      analogyPolicy: 'concrete_daily_analogy',
      loanwordPolicy: 'keep_english_science_terms',
      recapPattern: 'concise_chapter_recap',
      callToAction: 'open_curiosity_question',
      pacing: '2.5_words_per_sec',
      topics: ['العلوم المبسطة', 'الفيزياء والأحياء']
    }
  };
}
