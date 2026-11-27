/**
 * Storyboard schema validation, repair, and icon resolution.
 * Scene types: intro, question, concept, process, compare, stat, recap
 * Templates: body, zoom, flow, cycle, timeline, chart, layers, cards, meter, map, orbit
 */

export const SCENE_TYPES = ['intro', 'question', 'concept', 'process', 'compare', 'stat', 'recap'];
export const SCENE_TEMPLATES = [
  'body',
  'zoom',
  'flow',
  'cycle',
  'timeline',
  'chart',
  'layers',
  'cards',
  'meter',
  'map',
  'orbit'
];
export const ACCENT_TONES = ['accent', 'accent2', 'success', 'warning'];

function pickAlternateTemplate(forbidden, seedIndex) {
  const candidates = SCENE_TEMPLATES.filter((t) => t !== forbidden);
  return candidates[seedIndex % candidates.length] || 'cards';
}

function defaultTemplateForType(type, index) {
  switch (type) {
    case 'intro': return 'orbit';
    case 'question': return 'cards';
    case 'process': return 'flow';
    case 'compare': return 'cards';
    case 'stat': return 'chart';
    case 'recap': return 'layers';
    default: return SCENE_TEMPLATES[(index * 3 + 1) % SCENE_TEMPLATES.length];
  }
}

function normalizeSceneItem(raw, maxWordIdx, fallbackIdx) {
  const type = SCENE_TYPES.includes(raw?.type) ? raw.type : 'concept';
  const template = SCENE_TEMPLATES.includes(raw?.template)
    ? raw.template
    : defaultTemplateForType(type, fallbackIdx);
  const at = Math.min(maxWordIdx, Math.max(0, Math.round(Number(raw?.at ?? 0))));
  const icons = Array.isArray(raw?.icons)
    ? raw.icons.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean).slice(0, 6)
    : [];
  const items = Array.isArray(raw?.items)
    ? raw.items.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 6)
    : [];

  return {
    type,
    template,
    at,
    title: String(raw?.title || '').trim() || 'مفهوم علمي',
    subtitle: String(raw?.subtitle || '').trim(),
    icons: icons.length ? icons : ['atom', 'bulb'],
    items: items.length ? items : ['الفكرة الأساسية', 'التأثير', 'النتيجة'],
    statValue: raw?.statValue != null ? String(raw.statValue) : '75%',
    statLabel: String(raw?.statLabel || '').trim(),
    meterValue: Math.min(100, Math.max(0, Number(raw?.meterValue ?? 72))),
    focusOrgan: String(raw?.focusOrgan || 'brain').toLowerCase()
  };
}

/**
 * Validates and repairs an LLM-generated storyboard:
 * - Clamps & sorts word indices
 * - Ensures first scene of part 1 (partIndex === 0) is `intro` at word index 0
 * - Ensures first scene of subsequent parts starts at word index 0
 * - Prevents the same template from appearing 3 times in a row
 * - Splits gaps longer than `maxSceneSeconds` (~8s) so long videos never feel static
 * - Validates accents `[[wordIndex, tone]]`
 */
export function validateAndRepairStoryboard(
  rawStoryboard,
  { words = [], partIndex = 0, totalParts = 1, maxSceneSeconds = 8, partTitle = '' } = {}
) {
  const wordCount = Math.max(1, words.length);
  const maxWordIdx = wordCount - 1;
  const maxSec = Math.max(4, Number(maxSceneSeconds) || 8);

  const rawScenes = Array.isArray(rawStoryboard?.scenes) ? rawStoryboard.scenes : [];
  let scenes = rawScenes.map((s, idx) => normalizeSceneItem(s, maxWordIdx, idx));

  // Sort by `at` and deduplicate identical word indices
  scenes.sort((a, b) => a.at - b.at);
  const deduped = [];
  for (const s of scenes) {
    if (deduped.length === 0 || s.at > deduped[deduped.length - 1].at) {
      deduped.push(s);
    }
  }
  scenes = deduped;

  // Ensure scene at word 0
  if (scenes.length === 0 || scenes[0].at !== 0) {
    scenes.unshift(
      normalizeSceneItem(
        {
          type: partIndex === 0 ? 'intro' : 'concept',
          template: partIndex === 0 ? 'orbit' : 'flow',
          at: 0,
          title: partTitle || (partIndex === 0 ? 'مقدمة القصة العلمية' : `الفصل ${partIndex + 1}`),
          icons: [partIndex === 0 ? 'atom' : 'bulb', 'wave'],
          items: ['السؤال', 'التفسير', 'الخلاصة']
        },
        maxWordIdx,
        0
      )
    );
  }

  // First scene of part 1 MUST be intro at 0
  if (partIndex === 0) {
    scenes[0].type = 'intro';
    scenes[0].at = 0;
  }

  // Last scene of final part should be recap if enough words exist
  if (partIndex === totalParts - 1 && scenes.length >= 2 && words.length > 20) {
    scenes[scenes.length - 1].type = 'recap';
  }

  // Enforce scene changes at least every ~maxSceneSeconds (using word timestamps when available)
  const getWordTime = (idx) => {
    const w = words[Math.min(maxWordIdx, Math.max(0, idx))];
    return w ? Number(w.start) || 0 : idx * 0.4;
  };
  const totalDur = words.length
    ? Math.max(getWordTime(maxWordIdx) + 0.4, Number(words[maxWordIdx]?.end) || 0)
    : wordCount * 0.4;

  const filled = [];
  for (let i = 0; i < scenes.length; i++) {
    const curr = scenes[i];
    filled.push(curr);
    const nextAt = i + 1 < scenes.length ? scenes[i + 1].at : wordCount;
    const tCurr = getWordTime(curr.at);
    const tNext = i + 1 < scenes.length ? getWordTime(nextAt) : totalDur;

    if (tNext - tCurr > maxSec && nextAt - curr.at > 4) {
      const segments = Math.ceil((tNext - tCurr) / maxSec);
      for (let seg = 1; seg < segments; seg++) {
        const targetTime = tCurr + (seg * (tNext - tCurr)) / segments;
        let targetWordIdx = curr.at + Math.round((seg * (nextAt - curr.at)) / segments);
        if (words.length > 0) {
          const found = words.findIndex((w, wIdx) => wIdx > curr.at && wIdx < nextAt && w.start >= targetTime);
          if (found !== -1) targetWordIdx = found;
        }
        if (targetWordIdx > filled[filled.length - 1].at && targetWordIdx < nextAt) {
          const tpl = SCENE_TEMPLATES[(filled.length + seg) % SCENE_TEMPLATES.length];
          filled.push(
            normalizeSceneItem(
              {
                type: seg === segments - 1 && partIndex === totalParts - 1 && i === scenes.length - 1 ? 'recap' : 'concept',
                template: tpl,
                at: targetWordIdx,
                title: curr.title,
                subtitle: curr.subtitle,
                icons: curr.icons,
                items: curr.items
              },
              maxWordIdx,
              filled.length
            )
          );
        }
      }
    }
  }

  // Prevent the same template 3 times in a row
  for (let i = 2; i < filled.length; i++) {
    if (filled[i].template === filled[i - 1].template && filled[i - 1].template === filled[i - 2].template) {
      filled[i].template = pickAlternateTemplate(filled[i].template, i);
    }
  }

  // Validate accents [[wordIndex, tone]]
  const rawAccents = Array.isArray(rawStoryboard?.accents) ? rawStoryboard.accents : [];
  const accentMap = new Map();
  for (const entry of rawAccents) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const wIdx = Math.round(Number(entry[0]));
    const tone = ACCENT_TONES.includes(entry[1]) ? entry[1] : 'accent';
    if (Number.isFinite(wIdx) && wIdx >= 0 && wIdx <= maxWordIdx) {
      accentMap.set(wIdx, tone);
    }
  }
  const accents = Array.from(accentMap.entries()).sort((a, b) => a[0] - b[0]);

  return {
    scenes: filled,
    accents
  };
}

/**
 * Resolves simple English icon nouns against the unified icon library and returns
 * ONLY the subset of icons actually used by this storyboard/project.
 */
export function resolveIconsForStoryboard(storyboard, iconLibrary) {
  const iconsDict = iconLibrary?.icons || {};
  const aliases = iconLibrary?.aliases || {};
  const resolved = {};

  const resolveName = (name) => {
    const clean = String(name || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (iconsDict[clean]) return clean;
    if (aliases[clean] && iconsDict[aliases[clean]]) return aliases[clean];
    // Partial match fallback
    const partial = Object.keys(iconsDict).find((k) => clean.includes(k) || k.includes(clean));
    if (partial) return partial;
    return iconsDict.atom ? 'atom' : Object.keys(iconsDict)[0];
  };

  const scenes = Array.isArray(storyboard?.scenes) ? storyboard.scenes : [];
  for (const scene of scenes) {
    const names = [...(scene.icons || []), scene.focusOrgan].filter(Boolean);
    const mapped = [];
    for (const n of names) {
      const key = resolveName(n);
      if (key && iconsDict[key]) {
        resolved[key] = iconsDict[key];
        mapped.push(key);
      }
    }
    if (Array.isArray(scene.icons)) {
      scene.icons = scene.icons.map((n) => resolveName(n));
    }
    if (scene.focusOrgan) {
      scene.focusOrgan = resolveName(scene.focusOrgan);
    }
  }

  return resolved;
}
