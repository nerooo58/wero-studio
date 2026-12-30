import { MotionStyle, TextAnimation, TransitionType } from '../types';
import { SubtitlePreset, SubtitleSegment, SubtitleStyle } from '../subtitles/types';

export type OverlayEntranceType =
  | 'none'
  | 'fade'
  | 'slide_up'
  | 'slide_down'
  | 'slide_left'
  | 'slide_right'
  | 'scale_pop'
  | 'zoom_in';

export type OverlayExitType =
  | 'none'
  | 'fade'
  | 'slide_down'
  | 'slide_left'
  | 'slide_right'
  | 'scale_out';

export type OverlayEasingType = 'easeOutCubic' | 'easeInOutCubic' | 'spring';

export type OverlaySubtleMotionType = 'none' | 'breathe' | 'zoom' | 'float';

export type NativeTransitionKind =
  | 'none'
  | 'fade'
  | 'slide_left'
  | 'slide_right'
  | 'slide_up'
  | 'slide_down'
  | 'zoom_in';

export interface NativeOverlayAnimationSpec {
  entranceType: OverlayEntranceType;
  entranceMs: number;
  exitType: OverlayExitType;
  exitMs: number;
  subtleMotion: OverlaySubtleMotionType;
  easing: OverlayEasingType;
  /** Target steady-state alpha (0..1) */
  targetAlpha: number;
  /** Target steady-state uniform scale multiplier (default 1.0) */
  targetScale: number;
  /** Slide travel distance in normalized device coordinates (0.04..0.35) */
  slideDistanceNdc: number;
}

export interface NativeSegmentTransitionSpec {
  transitionIn: NativeTransitionKind;
  transitionInMs: number;
  transitionOut: NativeTransitionKind;
  transitionOutMs: number;
  subtleMotion: OverlaySubtleMotionType;
}

export interface EvaluatedOverlayAnimState {
  alpha: number;
  scaleMul: number;
  offsetX: number;
  offsetY: number;
}

export interface AnimatedSubtitleSliceSpec {
  id: string;
  text: string;
  words: string[];
  highlightWordIndex: number;
  highlightColor: string;
  highlightPreset: SubtitlePreset;
  startMs: number;
  endMs: number;
  animation: NativeOverlayAnimationSpec;
}

export const STATIC_OVERLAY_ANIMATION: NativeOverlayAnimationSpec = {
  entranceType: 'none',
  entranceMs: 0,
  exitType: 'none',
  exitMs: 0,
  subtleMotion: 'none',
  easing: 'easeOutCubic',
  targetAlpha: 1,
  targetScale: 1,
  slideDistanceNdc: 0,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function evaluateOverlayEasing(t: number, easing: OverlayEasingType): number {
  const x = clamp01(t);
  switch (easing) {
    case 'easeInOutCubic':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'spring': {
      // Lightweight damped spring approximation (matches Kotlin implementation identically)
      const c1 = 1.45;
      const c3 = c1 + 1;
      const p = x - 1;
      return Math.max(0, Math.min(1.18, 1 + c3 * p * p * p + c1 * p * p));
    }
    case 'easeOutCubic':
    default:
      return 1 - Math.pow(1 - x, 3);
  }
}

/**
 * Pure mirror of Kotlin NativeExportPlugin.evaluateOverlayAnimation()
 * so preview math and unit tests stay 100% aligned with GPU OverlaySettings.
 */
export function evaluateOverlayAnimationFrame(
  anim: NativeOverlayAnimationSpec,
  relUs: number,
  startUs: number,
  endUs: number
): EvaluatedOverlayAnimState {
  if (relUs < startUs || relUs > endUs) {
    return { alpha: 0, scaleMul: 0.01, offsetX: 0, offsetY: 0 };
  }

  const durationUs = Math.max(1, endUs - startUs);
  const localUs = Math.max(0, Math.min(durationUs, relUs - startUs));
  const dist = Math.max(0, Math.min(0.45, anim.slideDistanceNdc || 0));

  let alpha = Math.max(0, Math.min(1, anim.targetAlpha ?? 1));
  let scaleMul = Math.max(0.2, Math.min(2.0, anim.targetScale ?? 1));
  let offsetX = 0;
  let offsetY = 0;

  // Entrance phase (clamped to <= 45% of overlay duration)
  const entranceUs = Math.min(Math.max(0, Math.round((anim.entranceMs || 0) * 1000)), Math.round(durationUs * 0.45));
  if (anim.entranceType !== 'none' && entranceUs > 0 && localUs < entranceUs) {
    const rawT = clamp01(localUs / entranceUs);
    const e = evaluateOverlayEasing(rawT, anim.easing);
    const inv = 1 - e;
    switch (anim.entranceType) {
      case 'fade':
        alpha *= clamp01(rawT * 1.15);
        break;
      case 'slide_up':
        alpha *= clamp01(rawT * 1.35);
        offsetY -= dist * inv;
        break;
      case 'slide_down':
        alpha *= clamp01(rawT * 1.35);
        offsetY += dist * inv;
        break;
      case 'slide_left':
        alpha *= clamp01(rawT * 1.35);
        offsetX += dist * inv;
        break;
      case 'slide_right':
        alpha *= clamp01(rawT * 1.35);
        offsetX -= dist * inv;
        break;
      case 'scale_pop':
        alpha *= clamp01(rawT * 1.6);
        scaleMul *= 0.72 + 0.28 * e;
        break;
      case 'zoom_in':
        alpha *= clamp01(rawT * 1.4);
        scaleMul *= 0.86 + 0.14 * e;
        break;
    }
  }

  // Exit phase (clamped to <= 40% of overlay duration)
  const exitUs = Math.min(Math.max(0, Math.round((anim.exitMs || 0) * 1000)), Math.round(durationUs * 0.4));
  const remUs = durationUs - localUs;
  if (anim.exitType !== 'none' && exitUs > 0 && remUs < exitUs) {
    const rawT = clamp01(1 - remUs / exitUs); // 0 -> 1 leaving
    const e = evaluateOverlayEasing(rawT, 'easeInOutCubic');
    switch (anim.exitType) {
      case 'fade':
        alpha *= clamp01(1 - e);
        break;
      case 'slide_down':
        alpha *= clamp01(1 - e);
        offsetY -= dist * 0.75 * e;
        break;
      case 'slide_left':
        alpha *= clamp01(1 - e);
        offsetX -= dist * 0.75 * e;
        break;
      case 'slide_right':
        alpha *= clamp01(1 - e);
        offsetX += dist * 0.75 * e;
        break;
      case 'scale_out':
        alpha *= clamp01(1 - e);
        scaleMul *= 1 - 0.16 * e;
        break;
    }
  }

  // Subtle ambient motion during visible hold
  if (anim.subtleMotion !== 'none') {
    const progress = clamp01(localUs / durationUs);
    const localSec = localUs / 1_000_000;
    switch (anim.subtleMotion) {
      case 'breathe':
        scaleMul *= 1 + Math.sin(localSec * Math.PI * 0.9) * 0.022;
        break;
      case 'zoom':
        scaleMul *= 1 + progress * 0.055;
        break;
      case 'float':
        offsetY += Math.sin(localSec * Math.PI * 1.1) * 0.014;
        break;
    }
  }

  return {
    alpha: Math.max(0, Math.min(1, alpha)),
    scaleMul: Math.max(0.05, Math.min(2.2, scaleMul)),
    offsetX,
    offsetY,
  };
}

/**
 * Resolves GPU OverlaySettings animation metadata matching the scene/subtitle style
 * configured in preview so Native Media3 animates smoothly without extra PNG frames.
 */
export function resolveNativeOverlayAnimation(params: {
  kind: 'text' | 'subtitle';
  durationMs: number;
  motionStyle?: MotionStyle;
  textAnimation?: TextAnimation;
  subtitlePreset?: SubtitlePreset;
  isFirstSlice?: boolean;
  isLastSlice?: boolean;
}): NativeOverlayAnimationSpec {
  const dur = Math.max(120, Math.round(params.durationMs));
  const motion = params.motionStyle ?? 'smooth';
  const easing: OverlayEasingType =
    motion === 'bouncy' || motion === 'elastic'
      ? 'spring'
      : motion === 'sharp'
        ? 'easeOutCubic'
        : 'easeInOutCubic';

  if (params.kind === 'subtitle') {
    const preset = params.subtitlePreset ?? 'shorts_bold';
    const isFirst = params.isFirstSlice !== false;
    const isLast = params.isLastSlice !== false;
    const entranceMs = isFirst ? Math.min(180, Math.round(dur * 0.35)) : 0;
    const exitMs = isLast ? Math.min(140, Math.round(dur * 0.25)) : 0;

    let entranceType: OverlayEntranceType = 'none';
    if (isFirst) {
      if (preset === 'neon_pop' || preset === 'box_highlight') {
        entranceType = 'scale_pop';
      } else if (preset === 'clean_bar') {
        entranceType = 'fade';
      } else {
        entranceType = 'slide_up';
      }
    } else if (preset === 'neon_pop' || preset === 'box_highlight') {
      // Quick word-swap pop without disappearing
      entranceType = 'scale_pop';
    }

    return {
      entranceType,
      entranceMs: isFirst ? entranceMs : preset === 'neon_pop' || preset === 'box_highlight' ? Math.min(90, Math.round(dur * 0.28)) : 0,
      exitType: isLast ? 'fade' : 'none',
      exitMs,
      subtleMotion: 'none',
      easing: preset === 'neon_pop' || preset === 'box_highlight' ? 'spring' : 'easeOutCubic',
      targetAlpha: 1,
      targetScale: 1,
      slideDistanceNdc: 0.08,
    };
  }

  // Title / card / graphic text overlay
  const textAnim = params.textAnimation ?? 'maskSlide';
  let entranceType: OverlayEntranceType = 'slide_up';
  let exitType: OverlayExitType = 'fade';
  let subtleMotion: OverlaySubtleMotionType = 'breathe';
  let entranceMs = Math.min(360, Math.round(dur * 0.28));
  let exitMs = Math.min(260, Math.round(dur * 0.22));

  switch (textAnim) {
    case 'wordBounce':
      entranceType = 'scale_pop';
      exitType = 'scale_out';
      subtleMotion = 'float';
      break;
    case 'expandFade':
      entranceType = 'zoom_in';
      exitType = 'fade';
      subtleMotion = 'zoom';
      break;
    case 'typewriter':
      entranceType = 'slide_right';
      exitType = 'fade';
      subtleMotion = 'none';
      break;
    case 'maskSlide':
      entranceType = 'slide_up';
      exitType = 'slide_down';
      subtleMotion = 'float';
      break;
    case 'normal':
    default:
      entranceType = 'fade';
      exitType = 'fade';
      subtleMotion = 'breathe';
      break;
  }

  if (dur < 600) {
    entranceMs = Math.min(180, Math.round(dur * 0.35));
    exitMs = Math.min(140, Math.round(dur * 0.28));
    subtleMotion = 'none';
  }

  return {
    entranceType,
    entranceMs,
    exitType,
    exitMs,
    subtleMotion,
    easing,
    targetAlpha: 1,
    targetScale: 1,
    slideDistanceNdc: 0.14,
  };
}

/**
 * Maps any of Wero Studio's 30+ preview transition types to a smooth,
 * zero-extra-RAM GPU transition supported natively by Media3 MatrixTransformation / Fade Overlay.
 */
export function mapSceneTransitionToNative(
  transition: TransitionType | undefined,
  transitionDurationSec: number | undefined,
  sceneDurationMs: number,
  isGraphicScene: boolean
): NativeSegmentTransitionSpec {
  const safeDurMs = Math.max(200, Math.round(sceneDurationMs));
  const requestedMs = Math.round((transitionDurationSec ?? 0.42) * 1000);
  const clampedMs = Math.max(0, Math.min(Math.round(safeDurMs * 0.3), Math.min(800, requestedMs)));

  let kind: NativeTransitionKind = 'fade';
  switch (transition) {
    case 'none':
      kind = 'none';
      break;
    case 'slideLeft':
    case 'whipPan':
    case 'diagonalWipe':
    case 'dualCrossSlide':
    case 'lineCurtain':
    case 'waveWipe':
      kind = 'slide_left';
      break;
    case 'slideRight':
    case 'pageFlip':
    case 'clockSweep':
      kind = 'slide_right';
      break;
    case 'zoomIn':
    case 'zoomPunch':
    case 'irisCircle':
    case 'diamondReveal':
      kind = 'zoom_in';
      break;
    case 'zoomOut':
    case 'verticalFlip':
    case 'letterboxShutter':
      kind = 'slide_up';
      break;
    case 'blinds':
    case 'staggeredStrips':
      kind = 'slide_down';
      break;
    case 'fade':
    case 'dipToBlack':
    case 'dipToWhite':
    case 'focusShift':
    case 'lightLeak':
    case 'flash':
    case 'shutterFlash':
    case 'colorScanline':
    case 'neonSweep':
    case 'splitCurtain':
    case 'spinWhip':
    case 'wedgeWipe':
    case 'hexMosaic':
    case 'mosaicGrid':
    default:
      kind = 'fade';
      break;
  }

  return {
    transitionIn: kind,
    transitionInMs: kind === 'none' ? 0 : clampedMs,
    transitionOut: kind === 'none' ? 'none' : 'fade',
    transitionOutMs: kind === 'none' ? 0 : Math.min(260, Math.round(clampedMs * 0.65)),
    subtleMotion: isGraphicScene ? (safeDurMs >= 1600 ? 'zoom' : 'breathe') : 'none',
  };
}

/**
 * Computes 2–4 lightweight normalized sample points for graphic/title/stat/CTA scenes
 * so non-video scenes animate progressively instead of freezing on a single static frame.
 */
export function buildGraphicSceneAnimationStages(
  sceneDurationMs: number,
  hasSubtitleSlices: boolean
): number[] {
  if (hasSubtitleSlices) {
    return [0.55];
  }
  if (sceneDurationMs >= 5200) {
    return [0.22, 0.52, 0.84];
  }
  if (sceneDurationMs >= 2200) {
    return [0.28, 0.74];
  }
  return [0.55];
}

/**
 * Expands subtitle cues inside [clipStartMs, clipEndMs] into lightweight timed overlay slices.
 * When the subtitle preset uses word highlight / karaoke (`shorts_bold`, `box_highlight`, `neon_pop`),
 * emits ONLY the word-change moments (capped for 2 GB RAM tablet safety) with GPU entrance/exit motion.
 */
export function buildAnimatedSubtitleOverlaySpecs(params: {
  subtitles: SubtitleSegment[];
  subtitleStyle: SubtitleStyle;
  clipStartMs: number;
  clipEndMs: number;
  maxSlices?: number;
}): AnimatedSubtitleSliceSpec[] {
  const {
    subtitles,
    subtitleStyle,
    clipStartMs,
    clipEndMs,
    maxSlices = 48,
  } = params;

  if (!subtitleStyle.enabled || subtitles.length === 0) return [];
  const clipDurMs = Math.max(0, clipEndMs - clipStartMs);
  if (clipDurMs <= 0) return [];

  const offsetMs = Math.round((subtitleStyle.offsetSec || 0) * 1000);
  const preset = subtitleStyle.preset || 'shorts_bold';
  const usesWordHighlight =
    preset === 'shorts_bold' || preset === 'box_highlight' || preset === 'neon_pop';
  const wordsPerPage = Math.max(2, Math.min(7, Math.round(subtitleStyle.wordsPerLine || 4)));

  const results: AnimatedSubtitleSliceSpec[] = [];

  for (let sIdx = 0; sIdx < subtitles.length; sIdx++) {
    if (results.length >= maxSlices) break;
    const seg = subtitles[sIdx];
    const segStartMs = Math.round(seg.startSec * 1000) + offsetMs;
    const segEndMs = Math.round(seg.endSec * 1000) + offsetMs;
    if (segEndMs <= clipStartMs || segStartMs >= clipEndMs) continue;
    if (!seg.words || seg.words.length === 0) continue;

    // Group words into steady reading pages matching subtitleRenderer.ts
    for (let pageStart = 0; pageStart < seg.words.length; pageStart += wordsPerPage) {
      if (results.length >= maxSlices) break;
      const pageWords = seg.words.slice(pageStart, pageStart + wordsPerPage);
      if (pageWords.length === 0) continue;

      const pageAbsStart = Math.round(pageWords[0].startSec * 1000) + offsetMs;
      const pageAbsEnd = Math.round(pageWords[pageWords.length - 1].endSec * 1000) + offsetMs;
      if (pageAbsEnd <= clipStartMs || pageAbsStart >= clipEndMs) continue;

      const displayWords = pageWords.map((w) =>
        preset === 'shorts_bold' ? w.text.toLocaleUpperCase('tr-TR') : w.text
      );
      const pageText = displayWords.join(' ').trim();
      if (!pageText) continue;

      const clampedPageStart = Math.max(0, pageAbsStart - clipStartMs);
      const clampedPageEnd = Math.min(clipDurMs, pageAbsEnd - clipStartMs);
      if (clampedPageEnd - clampedPageStart < 120) continue;

      const remainingBudget = maxSlices - results.length;
      const shouldSliceWords =
        usesWordHighlight &&
        pageWords.length > 1 &&
        remainingBudget >= pageWords.length &&
        clampedPageEnd - clampedPageStart >= pageWords.length * 160;

      if (!shouldSliceWords) {
        results.push({
          id: `sub_${sIdx}_${pageStart}`,
          text: pageText,
          words: displayWords,
          highlightWordIndex: usesWordHighlight ? Math.min(pageWords.length - 1, 0) : -1,
          highlightColor: subtitleStyle.activeColor || '#FACC15',
          highlightPreset: preset,
          startMs: clampedPageStart,
          endMs: clampedPageEnd,
          animation: resolveNativeOverlayAnimation({
            kind: 'subtitle',
            durationMs: clampedPageEnd - clampedPageStart,
            subtitlePreset: preset,
            isFirstSlice: true,
            isLastSlice: true,
          }),
        });
        continue;
      }

      // Emit exact word-highlight switches for this page (zero redundant frames!)
      for (let wIdx = 0; wIdx < pageWords.length; wIdx++) {
        const w = pageWords[wIdx];
        const nextW = pageWords[wIdx + 1];
        const wAbsStart = Math.round(w.startSec * 1000) + offsetMs;
        const wAbsEnd = nextW
          ? Math.round(nextW.startSec * 1000) + offsetMs
          : pageAbsEnd;

        const relStart = Math.max(clampedPageStart, wAbsStart - clipStartMs);
        const relEnd = Math.min(clampedPageEnd, Math.max(relStart + 110, wAbsEnd - clipStartMs));
        if (relEnd <= relStart) continue;

        results.push({
          id: `sub_${sIdx}_${pageStart}_w${wIdx}`,
          text: pageText,
          words: displayWords,
          highlightWordIndex: wIdx,
          highlightColor: subtitleStyle.activeColor || '#FACC15',
          highlightPreset: preset,
          startMs: relStart,
          endMs: relEnd,
          animation: resolveNativeOverlayAnimation({
            kind: 'subtitle',
            durationMs: relEnd - relStart,
            subtitlePreset: preset,
            isFirstSlice: wIdx === 0,
            isLastSlice: wIdx === pageWords.length - 1,
          }),
        });
      }
    }
  }

  return results.sort((a, b) => a.startMs - b.startMs).slice(0, maxSlices);
}
