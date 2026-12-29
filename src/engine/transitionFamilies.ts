import { TransitionType, VideoFormat } from '../types';

export type TransitionFamilyId =
  | 'cinematic_soft'
  | 'warm_story'
  | 'dynamic_yt'
  | 'shorts_punch'
  | 'editorial_clean'
  | 'tech_neon';

export interface TransitionFamilySpec {
  id: TransitionFamilyId;
  label: string;
  transitions: [TransitionType, TransitionType, TransitionType];
  defaultDurationSec: number;
}

/**
 * Curated cohesive 2-3 transition families so each video feels professionally edited
 * with consistent visual language rather than mixing arbitrary gimmicks.
 */
export const TRANSITION_FAMILIES: Record<TransitionFamilyId, TransitionFamilySpec> = {
  cinematic_soft: {
    id: 'cinematic_soft',
    label: 'Sinematik Yumuşak',
    transitions: ['fade', 'focusShift', 'dipToBlack'],
    defaultDurationSec: 0.62,
  },
  warm_story: {
    id: 'warm_story',
    label: 'Sıcak Hikâye',
    transitions: ['fade', 'lightLeak', 'focusShift'],
    defaultDurationSec: 0.58,
  },
  dynamic_yt: {
    id: 'dynamic_yt',
    label: 'Dinamik YouTube',
    transitions: ['slideLeft', 'zoomPunch', 'whipPan'],
    defaultDurationSec: 0.42,
  },
  shorts_punch: {
    id: 'shorts_punch',
    label: 'Shorts & Hızlı Tempo',
    transitions: ['whipPan', 'zoomPunch', 'shutterFlash'],
    defaultDurationSec: 0.3,
  },
  editorial_clean: {
    id: 'editorial_clean',
    label: 'Temiz Editoryal',
    transitions: ['slideLeft', 'diagonalWipe', 'fade'],
    defaultDurationSec: 0.46,
  },
  tech_neon: {
    id: 'tech_neon',
    label: 'Teknoloji & Siber',
    transitions: ['colorScanline', 'zoomIn', 'slideLeft'],
    defaultDurationSec: 0.44,
  },
};

export function selectTransitionFamily(params: {
  videoStyle?: 'energetic_youtube' | 'shorts_fast' | 'documentary' | 'tutorial';
  format?: VideoFormat;
  tempo?: 'fast' | 'medium' | 'slow' | 'calm';
  prompt?: string;
}): TransitionFamilySpec {
  const lower = (params.prompt || '').toLocaleLowerCase('tr-TR');

  if (
    params.videoStyle === 'shorts_fast' ||
    (params.format === '9:16' && params.tempo === 'fast')
  ) {
    return TRANSITION_FAMILIES.shorts_punch;
  }
  if (/siber|neon|espor|e-spor|cyber|kod|yazılım|yapay\s*zek/i.test(lower)) {
    return TRANSITION_FAMILIES.tech_neon;
  }
  if (params.videoStyle === 'documentary' || params.tempo === 'slow' || params.tempo === 'calm') {
    return /sinema|hikâye|hikaye|anı|nostalji|duygu|günlük|vlog/i.test(lower)
      ? TRANSITION_FAMILIES.warm_story
      : TRANSITION_FAMILIES.cinematic_soft;
  }
  if (params.videoStyle === 'tutorial') {
    return TRANSITION_FAMILIES.editorial_clean;
  }
  if (params.format === '9:16') {
    return TRANSITION_FAMILIES.dynamic_yt;
  }
  if (/belgesel|tarih|sakin|inceleme/i.test(lower)) {
    return TRANSITION_FAMILIES.warm_story;
  }
  return TRANSITION_FAMILIES.dynamic_yt;
}

/**
 * Infers the strongest matching 3-transition family from an existing scene sequence
 * (used when normalizing auto-generated AI drafts without overriding manual single choices).
 */
export function inferBestTransitionFamilyFromScenes(
  scenes: Array<{ transition?: string }>,
  hint?: {
    videoStyle?: 'energetic_youtube' | 'shorts_fast' | 'documentary' | 'tutorial';
    format?: VideoFormat;
    tempo?: 'fast' | 'medium' | 'slow' | 'calm';
    prompt?: string;
  }
): TransitionFamilySpec {
  const used = scenes.map((s) => s.transition).filter(Boolean) as TransitionType[];
  if (used.length === 0) {
    return selectTransitionFamily(hint ?? {});
  }

  let bestSpec = selectTransitionFamily(hint ?? {});
  let bestOverlap = -1;

  for (const spec of Object.values(TRANSITION_FAMILIES)) {
    const set = new Set<TransitionType>(spec.transitions);
    const overlap = used.reduce((acc, tr) => acc + (set.has(tr) ? 1 : 0), 0);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestSpec = spec;
    }
  }
  return bestSpec;
}

/**
 * Normalizes an auto-planned scene sequence to use ONLY the 2-3 transitions from
 * a single cohesive family (plus optional 'none' on scene 0), preventing jarring random mixes
 * and eliminating consecutive duplicate transitions.
 */
export function enforceTransitionFamilyOnDraftScenes<
  T extends { transition?: string; transitionDuration?: number }
>(
  scenes: T[],
  family: TransitionFamilySpec
): { scenes: T[]; changedCount: number } {
  if (scenes.length <= 1) return { scenes, changedCount: 0 };

  const allowed = new Set<string>([...family.transitions, 'none']);
  const next = scenes.map((s) => ({ ...s }));
  let changedCount = 0;

  for (let i = 0; i < next.length; i++) {
    const sc = next[i];
    const prevTr = i > 0 ? next[i - 1].transition : undefined;
    const rawTr = typeof sc.transition === 'string' ? sc.transition.trim() : '';

    const needsFamilyFix = !rawTr || (i > 0 && rawTr === 'none') || !allowed.has(rawTr);
    const isRepeat = i > 0 && rawTr === prevTr;

    if (needsFamilyFix || isRepeat) {
      const candidates = family.transitions.filter((t) => t !== prevTr);
      const picked = candidates[i % candidates.length] ?? family.transitions[0];
      if (sc.transition !== picked) {
        sc.transition = picked;
        changedCount += 1;
      }
      if (typeof sc.transitionDuration !== 'number' || !Number.isFinite(sc.transitionDuration)) {
        sc.transitionDuration = family.defaultDurationSec;
      }
    }
  }

  return { scenes: next, changedCount };
}
