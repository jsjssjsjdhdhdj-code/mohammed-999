export const THEME_PRESETS = [
  {
    id: 'dark-tech',
    name: 'الوضع التقني الداكن (افتراضي)',
    builtin: true,
    theme: {
      bg: '#0C1014',
      card: '#161C22',
      elevated: '#202830',
      text: '#F4F3EE',
      secondary: '#9AA5AE',
      accent: '#27B8C7',
      accent2: '#5978FF',
      success: '#36C98F',
      warning: '#F28A30',
      captionFontSize: 40,
      captionPosition: 'bottom',
      captionHighlightStyle: 'color',
      gridEnabled: true,
      cardRadius: 24,
      seriesTagText: 'عارف ليه؟',
      seriesTagPosition: 'top-right',
      animationSpeed: 'normal',
      introOutroEnabled: true
    }
  },
  {
    id: 'light-clean',
    name: 'فاتح نظيف',
    builtin: true,
    theme: {
      bg: '#F5F6F8',
      card: '#FFFFFF',
      elevated: '#E9EEF3',
      text: '#14191F',
      secondary: '#5B6773',
      accent: '#0E8FA3',
      accent2: '#3B5BDB',
      success: '#1E9E6A',
      warning: '#D96B16',
      captionFontSize: 40,
      captionPosition: 'bottom',
      captionHighlightStyle: 'underline',
      gridEnabled: true,
      cardRadius: 24,
      seriesTagText: 'عارف ليه؟',
      seriesTagPosition: 'top-right',
      animationSpeed: 'normal',
      introOutroEnabled: true
    }
  },
  {
    id: 'warm',
    name: 'دافئ',
    builtin: true,
    theme: {
      bg: '#17120E',
      card: '#231B15',
      elevated: '#30251D',
      text: '#FAF3EA',
      secondary: '#B8A898',
      accent: '#E59A3C',
      accent2: '#D96B43',
      success: '#5BBF7A',
      warning: '#F07143',
      captionFontSize: 42,
      captionPosition: 'bottom',
      captionHighlightStyle: 'box',
      gridEnabled: true,
      cardRadius: 20,
      seriesTagText: 'عارف ليه؟',
      seriesTagPosition: 'top-right',
      animationSpeed: 'slow',
      introOutroEnabled: true
    }
  },
  {
    id: 'neon',
    name: 'نيون تقني',
    builtin: true,
    theme: {
      bg: '#080B12',
      card: '#101624',
      elevated: '#182136',
      text: '#F2F7FF',
      secondary: '#8C9BB5',
      accent: '#00E5FF',
      accent2: '#7C5CFF',
      success: '#2EE59D',
      warning: '#FF9F43',
      captionFontSize: 40,
      captionPosition: 'bottom',
      captionHighlightStyle: 'color',
      gridEnabled: true,
      cardRadius: 18,
      seriesTagText: 'عارف ليه؟',
      seriesTagPosition: 'top-left',
      animationSpeed: 'fast',
      introOutroEnabled: true
    }
  }
];

export function getDefaultTheme() {
  return structuredClone(THEME_PRESETS[0].theme);
}

export function sanitizeTheme(raw = {}) {
  const base = getDefaultTheme();
  const hex = (val, fallback) =>
    typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim()) ? val.trim() : fallback;

  return {
    bg: hex(raw.bg, base.bg),
    card: hex(raw.card, base.card),
    elevated: hex(raw.elevated, base.elevated),
    text: hex(raw.text, base.text),
    secondary: hex(raw.secondary, base.secondary),
    accent: hex(raw.accent, base.accent),
    accent2: hex(raw.accent2, base.accent2),
    success: hex(raw.success, base.success),
    warning: hex(raw.warning, base.warning),
    captionFontSize: Math.min(64, Math.max(24, Number(raw.captionFontSize) || base.captionFontSize)),
    captionPosition: ['bottom', 'center', 'top'].includes(raw.captionPosition) ? raw.captionPosition : base.captionPosition,
    captionHighlightStyle: ['color', 'underline', 'box'].includes(raw.captionHighlightStyle) ? raw.captionHighlightStyle : base.captionHighlightStyle,
    gridEnabled: typeof raw.gridEnabled === 'boolean' ? raw.gridEnabled : base.gridEnabled,
    cardRadius: Math.min(48, Math.max(0, Number(raw.cardRadius ?? base.cardRadius))),
    seriesTagText: typeof raw.seriesTagText === 'string' ? raw.seriesTagText.slice(0, 60) : base.seriesTagText,
    seriesTagPosition: ['top-right', 'top-left', 'hidden'].includes(raw.seriesTagPosition) ? raw.seriesTagPosition : base.seriesTagPosition,
    animationSpeed: ['slow', 'normal', 'fast'].includes(raw.animationSpeed) ? raw.animationSpeed : base.animationSpeed,
    introOutroEnabled: typeof raw.introOutroEnabled === 'boolean' ? raw.introOutroEnabled : base.introOutroEnabled
  };
}

export function themeToCssVars(theme) {
  const t = sanitizeTheme(theme);
  return {
    '--bg': t.bg,
    '--card': t.card,
    '--elevated': t.elevated,
    '--text': t.text,
    '--secondary': t.secondary,
    '--accent': t.accent,
    '--accent2': t.accent2,
    '--success': t.success,
    '--warning': t.warning,
    '--caption-size': `${t.captionFontSize}px`,
    '--card-radius': `${t.cardRadius}px`
  };
}

export function getAnimationSpeedFactor(speed) {
  if (speed === 'slow') return 0.72;
  if (speed === 'fast') return 1.38;
  return 1.0;
}
