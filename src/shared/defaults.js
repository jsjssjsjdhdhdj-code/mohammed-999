export const DIALECTS = [
  { id: 'egyptian', lang: 'ar', dir: 'rtl', label: 'العربية (اللهجة المصرية)', instruction: 'اكتب باللهجة المصرية السلسة الذكية والواضحة المستخدمة في القنوات العلمية العربية الشهيرة، مع الحفاظ على دقة المصطلحات العلمية.' },
  { id: 'msa', lang: 'ar', dir: 'rtl', label: 'العربية الفصحى المبسطة', instruction: 'اكتب بالعربية الفصحى المبسطة الواضحة القريبة من المتلقي العربي المعاصر.' },
  { id: 'gulf', lang: 'ar', dir: 'rtl', label: 'العربية (اللهجة الخليجية البيضاء)', instruction: 'اكتب بلهجة خليجية بيضاء مفهومة وشيقة مناسبة للشرح العلمي.' },
  { id: 'levantine', lang: 'ar', dir: 'rtl', label: 'العربية (اللهجة الشامية البيضاء)', instruction: 'اكتب بلهجة شامية بيضاء سلسة ومفهومة مناسبة للشرح العلمي.' },
  { id: 'english', lang: 'en', dir: 'ltr', label: 'English (الإنجليزية)', instruction: 'Write in clear, natural, engaging conversational English for a science-explainer YouTube channel. Keep sentences short, visualizable (5-10 words), zero filler, concrete analogies, and spell out numbers naturally for voice-over.' },
  { id: 'german', lang: 'de', dir: 'ltr', label: 'Deutsch (الألمانية)', instruction: 'Schreibe in klarem, natürlichem und fesselndem Alltagsdeutsch für einen wissenschaftlichen YouTube-Erklärkanal. Kurze, bildhafte Sätze ohne Füllwörter, mit anschaulichen Alltagsvergleichen und ausgeschriebenen Zahlen für die Sprachausgabe.' }
];

export const GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
  'gemini-1.5-pro'
];

export const DEFAULT_SERIES_QUESTION = 'عارف ليه؟';
export const DEFAULT_SERIES_TAG = 'عارف ليه؟';

export const DEFAULT_SCRIPT_STYLE_MD = `# دليل أسلوب القناة (مرجع الأسلوب العلمي المصري)

- **النبرة والضمائر**: عامية مصرية طبيعية موجهة للمشاهد بـ «إنت» (جسمك، عضمك، دماغك) — معلومات علمية لطيفة وممتعة بدون تخويف أو مشاهد دموية.
- **قانون الجملة الواحدة البصرية**: جمل قصيرة جداً (4 إلى 8 كلمات)، كل جملة تحمل فكرة واحدة واضحة يمكن رسمها وتحويلها لمشهد بصري فوراً (لو الجملة لا تتخيل لها صورة، أعد صياغتها).
- **ممنوع الحشو تماماً**: ابدأ بالجملة الصادمة/الملموسة فوراً. يُمنع منعاً باتاً مقدمات مثل «النهاردة هنتكلم عن..» أو «في الفيديو ده هنشوف..» أو «أهلاً بكم».
- **الخطّاف (Hook)**: حقيقة ملموسة عجيبة فيها رقم أو مفارقة حسية تشد الانتباه من أول ثانية.
- **السؤال المتكرر للسلسلة**: استخدم عبارة «عارف ليه؟» (أو سؤال السلسلة المضبوط) للربط بين اللغز والتفسير، وعبارات انتقال خفيفة مثل «والأغرب؟».
- **الأرقام في السكربت**: تُكتب الأرقام بالحروف العربية حتى ينطقها الصوت بشكل صحيح تماماً (مثل: «مية ألف فولت»، «تسعة وتسعين في المية»).
- **التشبيه والمقارنة**: تشبيه واحد من الحياة اليومية + رقم عملي ومقارنة ملموسة تقرّب المعنى.
- **المصطلحات الإنجليزية**: الكلمات العلمية أو التقنية الدارجة تُكتب/تُنطق بشكلها العلمي الطبيعي عند اللزوم (مثل Dopamine، Electrons، Volt) أو بأقرب صيغة مألوفة للجمهور.
- **إيقاع الفقرة**: خطف + سؤال السلسلة + شرح مركز في جمل قصيرة متدفقة + جملة ختام ذكية.
`;

export const DEFAULT_STYLE_PROFILE = {
  hookType: 'tangible_surprising_fact_with_number',
  signaturePhrases: ['عارف ليه؟', 'والأغرب؟', 'تخيل كده'],
  sentenceLength: 'short_4_to_8_words_visualizable',
  analogyPolicy: 'everyday_life_analogy_with_practical_number_comparison',
  loanwordPolicy: 'natural_english_science_terms_and_arabic_spelled_numbers',
  recapPattern: 'concise_recap_plus_smart_closing_line',
  callToAction: 'curious_closing_thought',
  pacing: '2.5_words_per_sec_zero_filler',
  topics: ['جسم الإنسان', 'الفيزياء اليومية', 'علم الأعصاب', 'الفضاء', 'أسرار الطبيعة']
};

export const DEFAULT_SETTINGS = {
  llm: {
    provider: 'gemini',
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    openaiBaseUrl: 'http://127.0.0.1:31415/v1',
    openaiApiKey: '',
    openaiModel: 'auto'
  },
  voice: {
    elevenLabsApiKey: '',
    voiceId: '',
    voiceName: '',
    stability: 0.5,
    similarity: 0.75,
    speed: 1.0
  },
  deepgram: {
    apiKey: ''
  },
  video: {
    fps: 24,
    defaultDurationMinutes: 5,
    partLengthMinutes: 2,
    wordsPerSecond: 2.5,
    dialect: 'egyptian',
    fontFolder: '',
    seriesQuestion: DEFAULT_SERIES_QUESTION,
    seriesTag: DEFAULT_SERIES_TAG
  },
  approvals: {
    script: 'auto',
    voice: 'auto',
    timing: 'auto',
    storyboard: 'auto',
    render: 'auto'
  },
  activePresetId: 'dark-tech'
};

export function maskSecret(value) {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 4) return '••••';
  return '••••••••' + trimmed.slice(-4);
}

export function translateArabicError(err) {
  const msg = typeof err === 'string' ? err : (err?.message || String(err || ''));
  const lower = msg.toLowerCase();

  if (lower.includes('401') || lower.includes('403') || lower.includes('unauthorized') || lower.includes('invalid api key') || lower.includes('api_key_invalid') || lower.includes('missing_key')) {
    return 'مفتاح الـ API غير صالح أو غير موجود. تأكد من إدخال المفتاح الصحيح في شاشة الإعدادات.';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('rate limit') || lower.includes('insufficient_quota') || lower.includes('resource_exhausted')) {
    return 'تم تجاوز حد الاستخدام أو نفد الرصيد (Quota / Rate Limit). انتظر قليلاً أو راجع رصيد حسابك.';
  }
  if (lower.includes('enotfound') || lower.includes('econnrefused') || lower.includes('etimedout') || lower.includes('network') || lower.includes('fetch failed') || lower.includes('no internet')) {
    return 'تعذر الاتصال بالإنترنت أو بالخادم المحلي. تحقق من الشبكة أو من تشغيل الخادم المحلي ثم أعد المحاولة.';
  }
  if (lower.includes('ffmpeg') || lower.includes('ffprobe') || lower.includes('enoent') && lower.includes('spawn')) {
    return `فشل تشغيل أداة معالجة الفيديو (FFmpeg): ${msg}`;
  }
  if (lower.includes('abort') || lower.includes('cancel')) {
    return 'تم إيقاف العملية بناءً على طلب المستخدم.';
  }
  return msg || 'حدث خطأ غير متوقع.';
}
