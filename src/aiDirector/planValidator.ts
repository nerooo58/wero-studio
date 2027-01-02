import {
  ALL_TRANSITIONS,
  DIRECTIONAL_TRANSITIONS,
  TRANSITION_CATEGORY_MAP,
} from '../engine/animations';
import {
  enforceTransitionFamilyOnDraftScenes,
  inferBestTransitionFamilyFromScenes,
} from '../engine/transitionFamilies';
import { createId, createSceneByType, THEME_PALETTES } from '../presets';
import { getMediaSlotCount } from '../scenes/mediaSlots';
import { normalizeChartData, templateIdFromChartType } from '../scenes/chartUtils';
import { TEMPLATE_CATALOG } from '../scenes/templates/catalog';
import { sanitizeSubtitleSegments } from '../subtitles/groqTranscriber';
import { lockSubtitlesToSpeechClips } from '../subtitles/syncHelpers';
import {
  SpeechClip,
  SubtitlePositionY,
  SubtitlePreset,
  SubtitleSegment,
  SubtitleStyle,
} from '../subtitles/types';
import {
  BackgroundMotion,
  CardItem,
  ListItem,
  ListStyle,
  MediaFit,
  MediaItem,
  MediaLayout,
  MediaScene,
  MediaSlot,
  MotionStyle,
  OutputLanguage,
  Scene,
  SceneType,
  TransitionDirection,
  TransitionType,
  VideoFormat,
} from '../types';
import { getTemplateMultiFieldSchema } from './catalogSummary';
import {
  PHONE_MOCKUP_MEDIA_TEMPLATES,
  SAFE_NEUTRAL_TEMPLATE,
  buildSpokenMediaReservationMap,
  isLandscapeMediaItem,
  isMediaReservedForLaterScene,
  isTemplateSemanticallyAllowed,
  resolveOrientationSafeMediaTemplate,
  resolveSemanticSafeTemplate,
  sanitizeObjectForbiddenWordsRecursive,
} from './editorialGuards';
import {
  recordFieldProvenance,
  remapExtraFieldsOnTemplateSwap,
} from './fieldProvenance';
import { summarizeSubtitleWindowForScene } from './localCopywriter';
import { isPromptCommandOrLeak, sweepPlanPromptLeaks } from './promptLeakSanitizer';
import { OverlayTextKind, formatOverlayText, trimToCleanBoundary } from './textPolicy';
import { enforceCentralRulePriorities } from './rulePriority';
import { extractGroundedNumbersFromText, resolveEvidenceNodeForScene } from './sceneEvidenceGraph';
import {
  alignPromptToTranscript,
  enforceSingleTimelineLock,
  findAlignedClauseForWindow,
  findSceneSpeechBoundaryViolations,
  findSubtitleSceneOverflowIssues,
  snapDraftSceneDurationsToSafeSpeechBoundaries,
} from './scriptAlignment';
import {
  createTemplateVarietyTracker,
  getMaxTemplateUsageForSceneCount,
  getRoleTemplatePool,
  HEAVY_BOX_MEDIA_TEMPLATES,
  isStatAllowedByEvidence,
  NarrativeRole,
} from './semanticMatcher';
import {
  AudioTranscriptEntry,
  DirectorDesignerPatchRaw,
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanResult,
  DirectorPlanSceneRaw,
  DirectorProvider,
  DirectorVideoStyle,
  EditingIntentSpec,
  MediaContentCard,
  PlannedAudioPlacement,
  PromptRulebook,
  QAAuditIssue,
  SceneEvidenceGraph,
  VirtualVideoClip,
} from './types';

const VALID_SCENE_TYPES: SceneType[] = ['title', 'media', 'cards', 'list', 'stat', 'cta', 'chart'];
const VALID_TRANSITIONS = new Set<string>(ALL_TRANSITIONS);
const VALID_DIRECTIONS: TransitionDirection[] = ['left', 'right', 'up', 'down'];
const VALID_MOTION_STYLES: MotionStyle[] = ['smooth', 'bouncy', 'elastic', 'sharp'];
const VALID_TEXT_ANIMS: Scene['textAnimation'][] = [
  'normal',
  'wordBounce',
  'typewriter',
  'maskSlide',
  'expandFade',
];
const VALID_BG_MOTIONS: BackgroundMotion[] = [
  'none',
  'floatingShapes',
  'movingDotGrid',
  'lightRings',
  'risingParticles',
  'diagonalLines',
];
const VALID_LIST_STYLES: ListStyle[] = ['numbered', 'check', 'comparison'];
const VALID_SUBTITLE_PRESETS: SubtitlePreset[] = [
  'shorts_bold',
  'clean_bar',
  'box_highlight',
  'neon_pop',
];

function resolveSmartTransitionDuration(
  rawDuration: unknown,
  transition: TransitionType,
  sceneDuration: number
): number {
  const maxAllowed = Math.max(0.25, Math.min(1.4, sceneDuration * 0.35));
  if (transition === 'none') return 0.25;
  const parsed =
    typeof rawDuration === 'number' ? rawDuration : Number.parseFloat(String(rawDuration ?? ''));
  if (Number.isFinite(parsed) && parsed >= 0.2 && parsed <= 1.5) {
    return Math.round(Math.min(maxAllowed, parsed) * 100) / 100;
  }
  const cat = TRANSITION_CATEGORY_MAP[transition] || 'classic';
  const base =
    cat === 'accent' || cat === 'dynamic'
      ? 0.38
      : cat === 'cinematic'
        ? 0.85
        : 0.55;
  return Math.round(Math.min(maxAllowed, base) * 100) / 100;
}

function isLikelyUiOrDocumentImage(item?: MediaItem, note?: string): boolean {
  const hay = `${item?.name || ''} ${note || ''}`.toLocaleLowerCase('tr-TR');
  return /(ekran|screenshot|arayüz|arayuz|menü|menu|kod|tablo|belge|chart|grafik|ui|hud)/.test(
    hay
  );
}

function resolveSmartMediaPresentation(params: {
  rawLayout: unknown;
  rawFit: unknown;
  rawShowCaption: unknown;
  templateId: number;
  visual?: MediaItem;
  note?: string;
  format: VideoFormat;
  hasSubtitles: boolean;
}): { layout: MediaLayout; fit: MediaFit; showCaption: boolean; focusX?: number; focusY?: number } {
  const hasKnownDims = Boolean(params.visual?.width && params.visual?.height);
  const imgRatio = hasKnownDims
    ? (params.visual!.width as number) / Math.max(1, params.visual!.height as number)
    : 1;
  const targetPortrait = params.format === '9:16';
  const mediaPortrait = hasKnownDims ? imgRatio < 0.9 : targetPortrait;
  const sameOrientation = !hasKnownDims || targetPortrait === mediaPortrait;
  const isUiDoc = isLikelyUiOrDocumentImage(params.visual, params.note);
  const isLandscapeInPortrait = targetPortrait && hasKnownDims && imgRatio >= 1.12;

  let layout: MediaLayout;
  if (params.rawLayout === 'fullscreen' || params.rawLayout === 'framed') {
    layout = params.rawLayout;
  } else if (isLandscapeInPortrait && !isUiDoc && params.templateId === 1) {
    layout = 'fullscreen';
  } else {
    layout = params.templateId === 1 && sameOrientation && !isUiDoc ? 'fullscreen' : 'framed';
  }

  let fit: MediaFit;
  if (params.rawFit === 'cover' || params.rawFit === 'contain') {
    fit = params.rawFit;
  } else if (isLandscapeInPortrait && !isUiDoc && (params.templateId === 1 || params.templateId === 12 || params.templateId === 11)) {
    // Use smart focal crop for horizontal action footage placed into vertical 9:16 Shorts
    fit = 'cover';
  } else {
    fit = sameOrientation && !isUiDoc && layout === 'fullscreen' ? 'cover' : 'contain';
  }

  let showCaption: boolean;
  if (params.rawShowCaption !== undefined) {
    showCaption = Boolean(params.rawShowCaption);
  } else {
    showCaption = !(layout === 'fullscreen' && params.templateId === 1 && params.hasSubtitles);
  }

  const focusX = isLandscapeInPortrait && !isUiDoc ? 0.5 : undefined;
  const focusY = isLandscapeInPortrait && !isUiDoc ? 0.45 : undefined;

  return { layout, fit, showCaption, focusX, focusY };
}

function extractPromptHandle(userPrompt?: string): string | undefined {
  if (!userPrompt) return undefined;
  const m = /(@[a-zA-Z0-9._-]{2,30})/.exec(userPrompt);
  return m ? m[1] : undefined;
}

const GENERIC_CHANNEL_VALUES = new Set([
  'kanal adı',
  'kanal adınız',
  'kanalım',
  '@kanal',
  '@kanaladiniz',
  '@kanaladı',
]);

function safeStr(
  val: unknown,
  maxLen = 240,
  kind: OverlayTextKind = 'card'
): string | undefined {
  if (val === null || val === undefined) return undefined;
  const formatted = formatOverlayText(String(val), { kind, maxChars: maxLen });
  return formatted || undefined;
}

function clampDuration(val: unknown, fallback = 4): number {
  const n = typeof val === 'number' ? val : Number.parseFloat(String(val ?? ''));
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(1.8, Math.min(30, n)) * 10) / 10;
}

export interface FormatPacingProfile {
  isShort: boolean;
  minSceneSec: number;
  targetAvgSec: number;
  maxSceneBeatSec: number;
  openerSec: number;
  ctaSec: number;
}

export function getFormatPacingProfile(
  format: VideoFormat = '16:9',
  videoStyle?: DirectorVideoStyle,
  tempo?: 'fast' | 'medium' | 'calm'
): FormatPacingProfile {
  const isShort = format === '9:16' || videoStyle === 'shorts_fast';
  if (isShort) {
    return {
      isShort: true,
      minSceneSec: 2.4,
      targetAvgSec: 2.7,
      maxSceneBeatSec: 3.8,
      openerSec: 2.1,
      ctaSec: 2.3,
    };
  }
  const isDoc = videoStyle === 'documentary';
  return {
    isShort: false,
    minSceneSec: isDoc ? 6.0 : 5.2,
    targetAvgSec: isDoc ? 7.0 : tempo === 'fast' ? 5.6 : 6.2,
    maxSceneBeatSec: isDoc ? 11.0 : tempo === 'fast' ? 7.6 : 9.0,
    openerSec: isDoc ? 3.8 : 3.4,
    ctaSec: isDoc ? 5.8 : 5.0,
  };
}

export function computeTargetSceneCountBounds(params: {
  targetDurationSec: number;
  format?: VideoFormat;
  videoStyle?: DirectorVideoStyle;
  tempo?: 'fast' | 'medium' | 'calm';
  speechClipCount?: number;
}): { minScenes: number; targetScenes: number; maxScenes: number; minAvgSec: number } {
  const total = Math.max(8, params.targetDurationSec || 20);
  const pacing = getFormatPacingProfile(params.format ?? '16:9', params.videoStyle, params.tempo);
  if (pacing.isShort) {
    const minScenes = Math.max(3, Math.floor(total / 5.5));
    return {
      minScenes,
      targetScenes: Math.max(minScenes, Math.round(total / pacing.targetAvgSec)),
      maxScenes: Math.max(4, Math.ceil(total / 2.2) + 1),
      minAvgSec: 2.2,
    };
  }
  const minScenes = Math.max(3, Math.floor(total / 14));
  const targetScenes = Math.max(minScenes, Math.round(total / pacing.targetAvgSec));
  const baseMax = Math.max(4, Math.floor(total / 5.0));
  const speechCount = params.speechClipCount ?? 0;
  const maxScenes =
    speechCount > 0
      ? Math.max(baseMax, Math.min(Math.floor(total / 3.8), speechCount + 2))
      : baseMax;
  return {
    minScenes,
    targetScenes: Math.min(targetScenes, maxScenes),
    maxScenes,
    minAvgSec: 5.0,
  };
}

function getStandaloneShortSpeechClipSet(
  scenes: DirectorPlanSceneRaw[],
  speechClips: SpeechClip[] | undefined,
  minSceneSec: number
): Set<string> {
  const out = new Set<string>();
  if (!speechClips || speechClips.length === 0) return out;
  const counts = new Map<string, number>();
  for (const sc of scenes) {
    const cid = sc.speechClipId || (sc.speechClipIds?.length === 1 ? sc.speechClipIds[0] : undefined);
    if (cid) counts.set(cid, (counts.get(cid) ?? 0) + 1);
  }
  for (const clip of speechClips) {
    if (clip.durationSec < minSceneSec && (counts.get(clip.id) ?? 0) === 1) {
      out.add(clip.id);
    }
  }
  return out;
}

function getSingleBoundSpeechClipId(sc: DirectorPlanSceneRaw): string | undefined | 'multi' {
  if (Array.isArray(sc.speechClipIds) && sc.speechClipIds.length > 1) return 'multi';
  if (sc.speechClipId) return sc.speechClipId;
  if (Array.isArray(sc.speechClipIds) && sc.speechClipIds.length === 1) return sc.speechClipIds[0];
  return undefined;
}

function mergeAdjacentHorizontalScenes(
  a: DirectorPlanSceneRaw,
  b: DirectorPlanSceneRaw,
  maxMergedDuration = 28
): DirectorPlanSceneRaw {
  const durA = clampDuration(a.duration, 4);
  const durB = clampDuration(b.duration, 4);
  const combinedDur = Math.round(Math.min(maxMergedDuration, Math.max(2, durA + durB)) * 10) / 10;

  const isMediaA = a.type === 'media' && Array.isArray(a.mediaSlots) && a.mediaSlots.length > 0;
  const isMediaB = b.type === 'media' && Array.isArray(b.mediaSlots) && b.mediaSlots.length > 0;
  const base: DirectorPlanSceneRaw = isMediaA
    ? { ...a }
    : isMediaB
      ? { ...b }
      : { ...a };

  if (isMediaA && isMediaB) {
    const dedupSlots: NonNullable<DirectorPlanSceneRaw['mediaSlots']> = [];
    const seen = new Set<string>();
    for (const sl of [...(a.mediaSlots ?? []), ...(b.mediaSlots ?? [])]) {
      const key = `${sl.mediaId || sl.fileName || ''}:${Math.round((sl.startOffset ?? 0) * 10)}`;
      if (!seen.has(key)) {
        seen.add(key);
        dedupSlots.push({ ...sl });
      }
    }
    const cappedSlots = dedupSlots.slice(0, 4);
    base.type = 'media';
    base.mediaSlots = cappedSlots;
    base.templateId = getClassicMediaTemplateForSlots(cappedSlots.length);
  }

  const titleA = safeStr(a.title, 72);
  const titleB = safeStr(b.title, 72);
  if (titleA && titleB && titleA.toLocaleLowerCase('tr-TR') !== titleB.toLocaleLowerCase('tr-TR')) {
    base.title = titleA;
    if (!safeStr(base.subtitle, 120)) {
      base.subtitle = titleB;
    }
  } else {
    base.title = titleA || titleB || base.title;
  }
  if (!safeStr(base.subtitle, 140)) {
    base.subtitle = safeStr(b.subtitle, 140) || safeStr(a.subtitle, 140);
  }

  const matchA = safeStr(a.speechMatch, 60);
  const matchB = safeStr(b.speechMatch, 60);
  if (matchA || matchB) {
    base.speechMatch = safeStr([matchA, matchB].filter(Boolean).join(' · '), 120);
  }

  const clipIdsMerged = Array.from(
    new Set([
      ...(Array.isArray(a.speechClipIds) ? a.speechClipIds : []),
      ...(Array.isArray(b.speechClipIds) ? b.speechClipIds : []),
    ])
  );
  if (a.speechClipId || b.speechClipId) {
    base.speechClipId = a.speechClipId || b.speechClipId;
  }
  if (clipIdsMerged.length > 0) {
    base.speechClipIds = clipIdsMerged;
  }

  base.isSilentGameplay =
    a.isSilentGameplay && b.isSilentGameplay
      ? true
      : a.isSilentGameplay || b.isSilentGameplay
        ? Boolean(base.mediaSlots?.every((sl) => sl.muteVideo === false))
        : undefined;
  base.duration = combinedDur;
  base.transition = a.transition || b.transition;
  base.transitionDuration = a.transitionDuration ?? b.transitionDuration;
  return base;
}

/**
 * Consolidates micro-cuts / flickering short clips into balanced 5-6s+ horizontal scenes
 * without breaking speech-clip timeline locks, cutting words mid-utterance, or dropping uploaded visuals.
 */
export function consolidateShortScenesForHorizontal(params: {
  scenes: DirectorPlanSceneRaw[];
  format?: VideoFormat;
  videoStyle?: DirectorVideoStyle;
  tempo?: 'fast' | 'medium' | 'calm';
  targetDurationSec?: number | null;
  speechClips?: SpeechClip[];
}): { scenes: DirectorPlanSceneRaw[]; mergedCount: number } {
  const pacing = getFormatPacingProfile(params.format ?? '16:9', params.videoStyle, params.tempo);
  if (pacing.isShort || params.scenes.length <= 2) {
    return { scenes: params.scenes.map((s) => ({ ...s })), mergedCount: 0 };
  }

  let next = params.scenes.map((s) => ({
    ...s,
    ...(Array.isArray(s.mediaSlots) ? { mediaSlots: s.mediaSlots.map((sl) => ({ ...sl })) } : {}),
  }));
  let mergedCount = 0;

  const canPairMerge = (idx: number, allowOpenerMerge: boolean, maxCombinedDur = 24): boolean => {
    if (idx < 0 || idx >= next.length - 1) return false;
    if (!allowOpenerMerge && idx === 0 && next[0]?.type === 'title') return false;
    const a = next[idx];
    const b = next[idx + 1];
    if (a.type === 'cta' || b.type === 'cta') return false;

    const clipA = getSingleBoundSpeechClipId(a);
    const clipB = getSingleBoundSpeechClipId(b);
    if (clipA === 'multi' || clipB === 'multi') return false;
    // Never merge across two different speech clips or merge a speech scene with a speechless one
    if (Boolean(clipA) !== Boolean(clipB)) return false;
    if (clipA && clipB && clipA !== clipB) return false;

    const durA = clampDuration(a.duration, 4);
    const durB = clampDuration(b.duration, 4);
    if (durA + durB > maxCombinedDur) return false;

    // Never silently drop a media slot beyond template max (4 slots)
    if (a.type === 'media' && b.type === 'media') {
      const seen = new Set<string>();
      for (const sl of [...(a.mediaSlots ?? []), ...(b.mediaSlots ?? [])]) {
        seen.add(`${sl.mediaId || sl.fileName || ''}:${Math.round((sl.startOffset ?? 0) * 10)}`);
      }
      if (seen.size > 4) return false;
    }

    return true;
  };

  // Pass 1: Merge short (< pacing.minSceneSec) body scenes with adjacent compatible neighbor
  let guard = 0;
  while (guard++ < 80) {
    const standaloneShort = getStandaloneShortSpeechClipSet(next, params.speechClips, pacing.minSceneSec);
    let bestIdx = -1;
    let bestCombined = Infinity;
    for (let i = 0; i < next.length - 1; i++) {
      if (!canPairMerge(i, false, 22)) continue;
      const a = next[i];
      const b = next[i + 1];
      const cidA = getSingleBoundSpeechClipId(a);
      const cidB = getSingleBoundSpeechClipId(b);
      if (typeof cidA === 'string' && standaloneShort.has(cidA)) continue;
      if (typeof cidB === 'string' && standaloneShort.has(cidB)) continue;

      const durA = clampDuration(a.duration, 4);
      const durB = clampDuration(b.duration, 4);
      const isBodyShortA = !(i === 0 && a.type === 'title') && durA < pacing.minSceneSec;
      const isBodyShortB = b.type !== 'cta' && durB < pacing.minSceneSec;
      if (!isBodyShortA && !isBodyShortB) continue;

      const sum = durA + durB;
      if (sum < bestCombined) {
        bestCombined = sum;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    next.splice(bestIdx, 2, mergeAdjacentHorizontalScenes(next[bestIdx], next[bestIdx + 1], 24));
    mergedCount += 1;
  }

  // Pass 2: Enforce horizontal scene-count budget if scenes overflow target maxScenes
  const totalPlanned = next.reduce((s, sc) => s + clampDuration(sc.duration, 4), 0);
  const estTarget =
    params.targetDurationSec && params.targetDurationSec > 0
      ? Math.max(totalPlanned, params.targetDurationSec)
      : totalPlanned;
  const bounds = computeTargetSceneCountBounds({
    targetDurationSec: estTarget,
    format: params.format,
    videoStyle: params.videoStyle,
    tempo: params.tempo,
    speechClipCount: params.speechClips?.length ?? 0,
  });

  guard = 0;
  while (next.length > bounds.maxScenes && guard++ < 80) {
    let bestIdx = -1;
    let bestCombined = Infinity;
    for (let i = 0; i < next.length - 1; i++) {
      if (!canPairMerge(i, next.length > bounds.maxScenes + 1, 28)) continue;
      const sum = clampDuration(next[i].duration, 4) + clampDuration(next[i + 1].duration, 4);
      if (sum < bestCombined) {
        bestCombined = sum;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    next.splice(bestIdx, 2, mergeAdjacentHorizontalScenes(next[bestIdx], next[bestIdx + 1], 28));
    mergedCount += 1;
  }

  return { scenes: next, mergedCount };
}

const GENERIC_PLACEHOLDER_TITLES = new Set([
  'yeni bölüm',
  'kendi medyanız',
  'başlık',
  'ana başlık',
  'alt başlık',
  'sahne başlığı',
  'undefined',
  'null',
  'tbd',
  'n/a',
  'lorem',
  'lorem ipsum',
  'anlatım devam ediyor',
  'her fikir bir hikâyedir',
  'öne çıkan üç adım',
  'temel özellikler',
  'tamamen yerel i̇şleme',
  'tamamen yerel işleme',
  'izlediğiniz i̇çin teşekkürler',
  'izlediğiniz için teşekkürler',
  'cyber horizon',
  'cyber frontier',
  'wero cup',
  'valkyrie rifle',
  'atlas drift',
]);

const LEAKED_SAMPLE_SUBSTRINGS = [
  'cyber horizon',
  'cyber frontier',
  'nova games',
  'wero cup',
  'valkyrie rifle',
  'atlas drift',
  '@kanaladiniz',
  'kanal adınız',
  'lorem ipsum',
  'sahneyi seçin',
  'medyanızı ekleyin',
  'videoyu indirin',
  'tarayıcıda çalışır',
  'cihaz i̇çi üretim',
  'cihaz içi üretim',
  'her fikir bir hikâyedir',
  '14 kasım 2024',
  'kayıp kayıtların sırrı',
  '₺1.199',
];

const CLASSIC_FALLBACK_TEMPLATE: Record<SceneType, number> = {
  title: 6,
  media: 2,
  cards: 4,
  list: 1,
  stat: 2,
  cta: 1,
  chart: 1,
};

function getClassicMediaTemplateForSlots(slotCount: number): number {
  if (slotCount >= 4) return 20;
  if (slotCount === 3) return 17;
  if (slotCount === 2) return 9;
  return 2;
}

export function isRawCameraFileName(rawName: string): boolean {
  const trimmed = rawName.trim();
  if (!trimmed) return false;
  const base = trimmed.replace(/\.(?:jpe?g|png|webp|gif|bmp|heic|mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|aac|ogg)$/i, '').trim();
  if (!base) return true;
  if (/^(img|vid|pxl|dsc|dji|mov|mp4|dcim|wa|whatsapp|screenshot|screen[_ -]?recording|ekran[_ -]?görüntüsü|ekran[_ -]?kaydı|photo|video|clip|image)[_-]?\d+/i.test(base)) {
    return true;
  }
  if (/^(whatsapp\s+(image|video|audio)|screen\s+recording|ekran\s+(görüntüsü|kaydı))/i.test(base)) {
    return true;
  }
  if (/^\d{5,}([_-]\d+)*$/.test(base)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(base)) return true;
  return false;
}

export function isSuspiciousBoilerplateText(text?: string): boolean {
  if (!text) return false;
  const lower = text.trim().toLocaleLowerCase('tr-TR');
  if (!lower) return false;
  if (GENERIC_PLACEHOLDER_TITLES.has(lower)) return true;
  return LEAKED_SAMPLE_SUBSTRINGS.some((s) => lower.includes(s));
}

function resolveCleanVisualCaption(
  item?: MediaItem,
  noteEntry?: DirectorMediaNote,
  _fallbackIndex = 1,
  _outputLanguage: OutputLanguage = 'tr'
): { title: string; subtitle: string } {
  const note = safeStr(noteEntry?.note, 160);
  const displayName = safeStr(noteEntry?.displayName, 90);
  const rawName = item?.name;

  let cleanName: string | undefined;
  if (
    displayName &&
    !isRawCameraFileName(displayName) &&
    (!rawName || displayName.trim().toLowerCase() !== rawName.trim().toLowerCase())
  ) {
    cleanName = displayName;
  }

  if (note && cleanName) {
    return { title: cleanName, subtitle: note };
  }
  if (note) {
    const cleanNote = safeStr(note, 72) || note;
    return {
      title: cleanNote,
      subtitle: note.length > cleanNote.length ? note : '',
    };
  }
  if (cleanName) {
    return { title: cleanName, subtitle: '' };
  }
  return {
    title: '',
    subtitle: '',
  };
}

function deriveCardsFromRawScene(
  rawScene: DirectorPlanSceneRaw,
  fallbackTitle: string,
  fallbackSubtitle: string,
  outputLanguage: OutputLanguage = 'tr'
): CardItem[] {
  const isEn = outputLanguage === 'en';
  if (Array.isArray(rawScene.items) && rawScene.items.length > 0) {
    const fromItems = rawScene.items
      .slice(0, 4)
      .map((it, i) => {
        const t = safeStr(it?.title, 60);
        if (!t || isSuspiciousBoilerplateText(t)) return null;
        return {
          id: createId('card'),
          label: String(i + 1).padStart(2, '0'),
          title: t,
          description: safeStr(it?.value, 120) ?? '',
        };
      })
      .filter((x): x is CardItem => Boolean(x));
    if (fromItems.length > 0) return fromItems;
  }

  if (rawScene.extraFields && typeof rawScene.extraFields === 'object') {
    const extraStrings = Object.entries(rawScene.extraFields)
      .filter(([k]) => !['title', 'subtitle', 'kicker', 'vsBadge', 'midBadge'].includes(k))
      .map(([, v]) => sanitizeExtraValue(v, 72))
      .filter((s): s is string => Boolean(s && s.length >= 2));
    if (extraStrings.length >= 2) {
      return extraStrings.slice(0, 4).map((s, i) => ({
        id: createId('card'),
        label: String(i + 1).padStart(2, '0'),
        title: s,
        description: '',
      }));
    }
  }

  const clauses = fallbackSubtitle
    .split(/[•;|,]|\s+-\s+/)
    .map((s) => safeStr(s, 72))
    .filter((s): s is string => Boolean(s && s.length >= 3 && !isSuspiciousBoilerplateText(s)));
  if (clauses.length >= 2) {
    return clauses.slice(0, 4).map((c, i) => ({
      id: createId('card'),
      label: String(i + 1).padStart(2, '0'),
      title: c,
      description: '',
    }));
  }

  return [
    {
      id: createId('card'),
      label: '01',
      title: fallbackTitle || (isEn ? 'Key Point' : 'Ana Nokta'),
      description: fallbackSubtitle,
    },
    {
      id: createId('card'),
      label: '02',
      title: isEn ? 'Quick Takeaway' : 'Kısa Değerlendirme',
      description: isEn ? 'Key highlight in the flow' : 'Akıştaki önemli vurgu',
    },
  ];
}

function deriveListItemsFromRawScene(
  rawScene: DirectorPlanSceneRaw,
  fallbackTitle: string,
  fallbackSubtitle: string,
  outputLanguage: OutputLanguage = 'tr'
): ListItem[] {
  const isEn = outputLanguage === 'en';
  if (Array.isArray(rawScene.cards) && rawScene.cards.length > 0) {
    const fromCards = rawScene.cards
      .slice(0, 5)
      .map((c) => {
        const t = safeStr(c?.title, 90);
        if (!t || isSuspiciousBoilerplateText(t)) return null;
        return {
          id: createId('item'),
          title: t,
          value: safeStr(c?.label, 24) ?? '',
        };
      })
      .filter((x): x is ListItem => Boolean(x));
    if (fromCards.length > 0) return fromCards;
  }

  if (rawScene.extraFields && typeof rawScene.extraFields === 'object') {
    const extraStrings = Object.entries(rawScene.extraFields)
      .filter(([k]) => !['title', 'subtitle', 'kicker', 'vsBadge', 'midBadge'].includes(k))
      .map(([, v]) => sanitizeExtraValue(v, 84))
      .filter((s): s is string => Boolean(s && s.length >= 2));
    if (extraStrings.length >= 2) {
      return extraStrings.slice(0, 5).map((s, i) => ({
        id: createId('item'),
        title: s,
        value: isEn ? `Step ${i + 1}` : `${i + 1}. Adım`,
      }));
    }
  }

  const clauses = fallbackSubtitle
    .split(/[•;|,]|\s+-\s+/)
    .map((s) => safeStr(s, 84))
    .filter((s): s is string => Boolean(s && s.length >= 3 && !isSuspiciousBoilerplateText(s)));
  if (clauses.length >= 2) {
    return clauses.slice(0, 5).map((c, i) => ({
      id: createId('item'),
      title: c,
      value: isEn ? `Step ${i + 1}` : `${i + 1}. Adım`,
    }));
  }

  return [
    { id: createId('item'), title: fallbackTitle || (isEn ? 'Featured Item' : 'Öne Çıkan Madde'), value: '01' },
    { id: createId('item'), title: fallbackSubtitle || (isEn ? 'Important detail in story' : 'Akıştaki önemli ayrıntı'), value: '02' },
  ];
}

/**
 * Extracts an explicit total target duration requested in Turkish user prompts
 * (e.g., "toplam 45 saniye", "1 dakikalık video", "60 sn olsun"), or null if unspecified.
 */
export function parsePromptTargetTotalSec(userPrompt?: string): number | null {
  if (!userPrompt) return null;
  const lower = userPrompt.toLocaleLowerCase('tr-TR');
  if (lower.includes('her sahne') || lower.includes('her biri')) {
    return null;
  }

  const minMatch =
    /(?:toplam(?:da)?\s*)?(\d+(?:[.,]\d+)?)\s*(?:dakika(?:lık)?|dk(?:'lık|'lik)?)(?:\s*(?:video|olsun|sürsün|kurgula))?/i.exec(
      lower
    );
  if (minMatch) {
    const mins = Number.parseFloat(minMatch[1].replace(',', '.'));
    if (Number.isFinite(mins) && mins > 0.15 && mins <= 5) {
      return Math.round(mins * 60);
    }
  }

  const secMatch =
    /(?:toplam(?:da)?\s*|yaklaşık\s*)(\d+(?:[.,]\d+)?)\s*(?:saniye(?:lik)?|sn(?:'lik|'lık)?)/i.exec(
      lower
    );
  if (secMatch) {
    const secs = Number.parseFloat(secMatch[1].replace(',', '.'));
    if (Number.isFinite(secs) && secs >= 8 && secs <= 300) {
      return Math.round(secs);
    }
  }

  return null;
}

function userRequestedUniformDurations(userPrompt?: string): boolean {
  if (!userPrompt) return false;
  const lower = userPrompt.toLocaleLowerCase('tr-TR');
  return (
    /her\s+sahne\s+\d+/.test(lower) ||
    /hepsi\s+\d+\s*(?:sn|saniye)/.test(lower) ||
    /eşit\s+süre/.test(lower)
  );
}

function computeSmartFallbackDuration(
  rawScene: DirectorPlanSceneRaw,
  type: SceneType,
  visualMatch?: MediaItem
): number {
  switch (type) {
    case 'title':
      return 3.2;
    case 'stat':
      return 3.6;
    case 'chart':
      return 5.5;
    case 'cta':
      return 3.5;
    case 'cards': {
      const count = Array.isArray(rawScene.cards) ? rawScene.cards.length : 3;
      return Math.round((3.0 + Math.max(2, Math.min(4, count)) * 0.9) * 10) / 10;
    }
    case 'list': {
      const count = Array.isArray(rawScene.items) ? rawScene.items.length : 4;
      return Math.round((2.8 + Math.max(2, Math.min(5, count)) * 0.8) * 10) / 10;
    }
    case 'media': {
      if (visualMatch?.kind === 'video' && visualMatch.duration && visualMatch.duration > 2) {
        return Math.round(Math.max(3.5, Math.min(18, visualMatch.duration)) * 10) / 10;
      }
      const slotCount = Array.isArray(rawScene.mediaSlots) ? rawScene.mediaSlots.length : 1;
      return Math.round((4.0 + Math.max(1, slotCount) * 0.8) * 10) / 10;
    }
  }
}

function normalizeLookupName(name: string): string {
  return name.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

/**
 * Extracts a JSON object safely even if the LLM wraps it in markdown fences or commentary.
 */
export function extractJsonObjectFromText(rawText: string): DirectorPlanRaw {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!cleaned) {
    throw new Error('Yapay zekâ boş bir kurgu planı döndürdü.');
  }

  // Direct parse first
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as DirectorPlanRaw;
    }
  } catch {
    // Try stripping code fences / finding outer braces
  }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('Yapay zekâ yanıtı geçerli bir JSON kurgu planına dönüştürülemedi.');
  }

  const sliced = candidate.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(sliced) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON nesnesi bekleniyordu.');
    }
    return parsed as DirectorPlanRaw;
  } catch {
    throw new Error('Yapay zekâ JSON çıktısı okunamadı. Lütfen "Yeniden Oluştur" seçeneğini deneyin.');
  }
}

function buildVisualMediaMatcher(
  visualItems: MediaItem[],
  mediaNotes: Record<string, DirectorMediaNote>
): (rawId?: string, rawFileName?: string) => MediaItem | undefined {
  const byId = new Map<string, MediaItem>();
  const byName = new Map<string, MediaItem>();
  const byBaseName = new Map<string, MediaItem>();

  for (const item of visualItems) {
    byId.set(item.id, item);
    const origNorm = normalizeLookupName(item.name);
    byName.set(origNorm, item);
    byBaseName.set(normalizeLookupName(stripExt(item.name)), item);

    const displayName = mediaNotes[item.id]?.displayName?.trim();
    if (displayName) {
      const dispNorm = normalizeLookupName(displayName);
      byName.set(dispNorm, item);
      byBaseName.set(normalizeLookupName(stripExt(displayName)), item);
    }
  }

  return (rawId?: string, rawFileName?: string): MediaItem | undefined => {
    const candidates = [rawId, rawFileName].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    for (const c of candidates) {
      const exact = byId.get(c.trim());
      if (exact) return exact;
      const norm = normalizeLookupName(c);
      const exactName = byName.get(norm);
      if (exactName) return exactName;
      const base = byBaseName.get(normalizeLookupName(stripExt(c)));
      if (base) return base;
    }
    // Partial contains fallback only for unique unambiguous match
    for (const c of candidates) {
      const needle = normalizeLookupName(stripExt(c));
      if (needle.length < 3) continue;
      const hits = visualItems.filter((item) => {
        const orig = normalizeLookupName(stripExt(item.name));
        const disp = normalizeLookupName(stripExt(mediaNotes[item.id]?.displayName || ''));
        return (orig && (orig.includes(needle) || needle.includes(orig))) ||
               (disp && (disp.includes(needle) || needle.includes(disp)));
      });
      if (hits.length === 1) return hits[0];
    }
    return undefined;
  };
}

function resolveValidTemplateId(type: SceneType, rawId: unknown, fixes: string[], sceneIdx: number): number {
  const validList = TEMPLATE_CATALOG[type];
  const parsed = typeof rawId === 'number' ? Math.round(rawId) : Number.parseInt(String(rawId ?? ''), 10);
  if (Number.isFinite(parsed) && validList.some((m) => m.id === parsed)) {
    return parsed;
  }
  const fallback = validList[0]?.id ?? 1;
  fixes.push(`Sahne ${sceneIdx + 1}: Geçersiz şablon kodu (${String(rawId ?? '?')}) → ${type} #${fallback} olarak düzeltildi.`);
  return fallback;
}

function resolveValidTransition(raw: unknown, fixes: string[], sceneIdx: number): TransitionType {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (val && VALID_TRANSITIONS.has(val)) {
    return val as TransitionType;
  }
  if (val) {
    fixes.push(`Sahne ${sceneIdx + 1}: Bilinmeyen geçiş "${val}" → fade olarak düzeltildi.`);
  }
  const defaults: TransitionType[] = ['fade', 'slideLeft', 'zoomIn', 'irisCircle', 'diagonalWipe', 'lightLeak'];
  return defaults[sceneIdx % defaults.length];
}

const NEUTRAL_EXTRA_KEY_VALUES: Record<string, string> = {
  vsBadge: 'VS',
  midBadge: 'YA DA',
  stepBadge: '01',
};

function sanitizeExtraValue(v: unknown, maxLen = 200): string | undefined {
  const s = safeStr(v, maxLen);
  if (!s) return undefined;
  if (isSuspiciousBoilerplateText(s) || isRawCameraFileName(s)) return undefined;
  return s;
}

/**
 * Evaluates multi-field `extraFields` (templates 21-40) with ZERO sample-default leakage.
 * If the AI provided fewer than 55% of non-base required keys, cleanly downgrades to a
 * classic 1-20 template so the renderer never shows empty placeholders or Cyber/Wero boilerplate.
 */
function resolveSceneMultiFields(params: {
  type: SceneType;
  requestedTemplateId: number;
  rawExtra: Record<string, unknown> | undefined;
  topTitle?: string;
  topSubtitle?: string;
  topKicker?: string;
  mediaCountHint?: number;
  sceneIdx: number;
  fixes: string[];
}): {
  templateId: number;
  extraFields: Record<string, string> | undefined;
  titleOverride?: string;
  subtitleOverride?: string;
  kickerOverride?: string;
} {
  const schema = getTemplateMultiFieldSchema(params.type, params.requestedTemplateId);
  if (!schema || schema.length === 0) {
    return {
      templateId: params.requestedTemplateId,
      extraFields: undefined,
    };
  }

  const rawMap =
    params.rawExtra && typeof params.rawExtra === 'object' ? params.rawExtra : {};
  const extraKeys = schema
    .map((f) => f.key)
    .filter(
      (k) =>
        k !== 'title' &&
        k !== 'subtitle' &&
        k !== 'kicker' &&
        k !== 'channelName' &&
        k !== 'handle' &&
        k !== 'buttonText'
    );

  const cleanedExtraValues: Record<string, string> = {};
  let providedCount = 0;
  for (const k of extraKeys) {
    const clean = sanitizeExtraValue(rawMap[k], 220);
    if (clean) {
      cleanedExtraValues[k] = clean;
      providedCount += 1;
    }
  }

  const titleOverride = sanitizeExtraValue(rawMap.title, 120) ?? params.topTitle;
  const subtitleOverride = sanitizeExtraValue(rawMap.subtitle, 220) ?? params.topSubtitle;
  const kickerOverride = sanitizeExtraValue(rawMap.kicker, 48) ?? params.topKicker;

  const coverageRatio = extraKeys.length > 0 ? providedCount / extraKeys.length : 1;
  if (extraKeys.length > 0 && coverageRatio < 0.55) {
    const fallbackTpl =
      params.type === 'media'
        ? getClassicMediaTemplateForSlots(
            Math.max(1, Math.min(getMediaSlotCount(params.requestedTemplateId), params.mediaCountHint ?? 1))
          )
        : CLASSIC_FALLBACK_TEMPLATE[params.type];
    params.fixes.push(
      `Sahne ${params.sceneIdx + 1}: Çoklu alanlı şablon (${params.type} #${params.requestedTemplateId}) eksik alan içerdiği için temiz klasik şablona (#${fallbackTpl}) geçirildi.`
    );
    return {
      templateId: fallbackTpl,
      extraFields: undefined,
      titleOverride,
      subtitleOverride,
      kickerOverride,
    };
  }

  // Keep the multi-field template, and explicitly populate EVERY schema key so
  // get*FieldValue() NEVER falls back to hardcoded Cyber/Gaming sample defaults.
  const completeExtra: Record<string, string> = {};
  for (const k of extraKeys) {
    completeExtra[k] = cleanedExtraValues[k] ?? NEUTRAL_EXTRA_KEY_VALUES[k] ?? '';
  }

  return {
    templateId: params.requestedTemplateId,
    extraFields: completeExtra,
    titleOverride: titleOverride ?? '',
    subtitleOverride: subtitleOverride ?? '',
    kickerOverride: kickerOverride ?? '',
  };
}

function reconcileScenesToAudioDuration(scenes: Scene[], targetTotalSec: number, fixes: string[]): Scene[] {
  if (scenes.length === 0 || targetTotalSec <= 0) return scenes;

  const currentTotal = scenes.reduce((sum, s) => sum + s.duration, 0);
  const diff = targetTotalSec - currentTotal;
  if (Math.abs(diff) <= 1.2) return scenes;

  const hasSpeechBoundScenes = scenes.some((s) => Boolean(s.speechClipId));
  if (hasSpeechBoundScenes) {
    // Preserve spoken scene durations/cuts strictly; absorb deficit/excess on trailing or speech-free scenes only
    const adjusted = scenes.map((s) => ({ ...s }));
    let remaining = Math.round(diff * 10) / 10;

    for (let i = adjusted.length - 1; i >= 0 && Math.abs(remaining) > 0.2; i--) {
      if (adjusted[i].speechClipId) continue;
      const curD = adjusted[i].duration;
      const nextD = Math.round(Math.max(2, Math.min(30, curD + remaining)) * 10) / 10;
      const applied = nextD - curD;
      if (Math.abs(applied) >= 0.1) {
        adjusted[i] = { ...adjusted[i], duration: nextD };
        remaining = Math.round((remaining - applied) * 10) / 10;
      }
    }

    // If still expanding beyond last non-speech scenes, extend tail scene or append continuation scene
    if (remaining > 0.4) {
      const tail = adjusted[adjusted.length - 1];
      const nextTail = Math.round(Math.max(2, Math.min(30, tail.duration + remaining)) * 10) / 10;
      const applied = nextTail - tail.duration;
      adjusted[adjusted.length - 1] = { ...tail, duration: nextTail };
      remaining = Math.round((remaining - applied) * 10) / 10;
    }

    let guard = 0;
    while (remaining > 1.5 && guard < 12) {
      guard++;
      const chunkDur = Math.min(18, Math.max(3, Math.round(remaining * 10) / 10));
      const filler = createSceneByType('title', 6);
      if (filler.type === 'title') {
        filler.kicker = '';
        filler.title = 'Öne Çıkan Detay';
        filler.subtitle = '';
      }
      filler.duration = chunkDur;
      filler.transition = 'fade';
      adjusted.splice(Math.max(0, adjusted.length - 1), 0, filler);
      remaining = Math.round((remaining - chunkDur) * 10) / 10;
    }

    fixes.push(
      `Toplam sahne süresi konuşma kesimleri korunarak (${Math.round(targetTotalSec * 10) / 10} sn) ses uzunluğuna dengelendi.`
    );
    return adjusted;
  }

  // Try proportional gentle scaling within [2, 30]s per scene when no speech-bound scenes exist
  const factor = targetTotalSec / Math.max(1, currentTotal);
  const scaled = scenes.map((s) => ({
    ...s,
    duration: Math.round(Math.max(2, Math.min(30, s.duration * factor)) * 10) / 10,
  }));

  let scaledTotal = scaled.reduce((sum, s) => sum + s.duration, 0);
  let remaining = Math.round((targetTotalSec - scaledTotal) * 10) / 10;

  // Distribute tiny residual across scenes that have headroom
  if (Math.abs(remaining) > 0.2) {
    for (let i = scaled.length - 1; i >= 0 && Math.abs(remaining) > 0.2; i--) {
      const s = scaled[i];
      const next = Math.round(Math.max(2, Math.min(30, s.duration + remaining)) * 10) / 10;
      const applied = next - s.duration;
      scaled[i] = { ...s, duration: next };
      remaining = Math.round((remaining - applied) * 10) / 10;
    }
  }

  // If audio is still longer than max capacity (30s * N), append clean media/title continuation scenes
  scaledTotal = scaled.reduce((sum, s) => sum + s.duration, 0);
  let extraNeeded = Math.round((targetTotalSec - scaledTotal) * 10) / 10;
  let guard = 0;
  while (extraNeeded > 1.5 && guard < 12) {
    guard++;
    const chunkDur = Math.min(18, Math.max(3, Math.round(extraNeeded * 10) / 10));
    const filler = createSceneByType('title', 6);
    if (filler.type === 'title') {
      filler.kicker = '';
      filler.title = 'Öne Çıkan Detay';
      filler.subtitle = '';
    }
    filler.duration = chunkDur;
    filler.transition = 'fade';
    scaled.splice(Math.max(0, scaled.length - 1), 0, filler);
    extraNeeded = Math.round((extraNeeded - chunkDur) * 10) / 10;
  }

  fixes.push(
    `Toplam sahne süresi ses uzunluğuna (${Math.round(targetTotalSec * 10) / 10} sn) otomatik eşitlendi.`
  );
  return scaled;
}

export interface ValidatePlanParams {
  raw: DirectorPlanRaw;
  format: VideoFormat;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  transcripts: AudioTranscriptEntry[];
  providerUsed: DirectorProvider;
  modelUsed: string;
  userPrompt?: string;
  bgMusicMediaId?: string;
  repairPassUsed?: boolean;
  preserveDesignerTiming?: boolean;
  contentCards?: MediaContentCard[];
  rulebook?: PromptRulebook;
  outputLanguage?: OutputLanguage;
}

export interface AuditDraftParams {
  raw: DirectorPlanRaw;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  totalAudioSec: number;
  userPrompt?: string;
  allowSilentGaps?: boolean;
}

/**
 * Applies Designer's planned `audioPlacements` onto `speechClips` while preventing
 * overlapping speech and mathematically re-locking every subtitle word to its parent
 * clip's real timeline start so zero drift can occur.
 */
export function applyDesignerAudioPlacements(
  speechClips: SpeechClip[],
  subtitles: SubtitleSegment[],
  audioPlacements?: PlannedAudioPlacement[]
): { speechClips: SpeechClip[]; subtitles: SubtitleSegment[]; appliedCount: number } {
  if (speechClips.length === 0 || !Array.isArray(audioPlacements) || audioPlacements.length === 0) {
    return {
      speechClips,
      subtitles: lockSubtitlesToSpeechClips(subtitles, speechClips),
      appliedCount: 0,
    };
  }

  let appliedCount = 0;
  const usedPlacementIdx = new Set<number>();

  const nextClips = speechClips.map((clip) => {
    // Match by clipId first, then mediaId (first unused occurrence)
    let pIdx = audioPlacements.findIndex(
      (p, i) => !usedPlacementIdx.has(i) && p?.clipId && p.clipId === clip.id
    );
    if (pIdx === -1) {
      pIdx = audioPlacements.findIndex(
        (p, i) => !usedPlacementIdx.has(i) && p?.mediaId && p.mediaId === clip.mediaId
      );
    }
    if (pIdx === -1) return clip;

    const placement = audioPlacements[pIdx];
    const targetStart = Number(placement?.timelineStartSec);
    if (!Number.isFinite(targetStart) || targetStart < 0) return clip;

    usedPlacementIdx.add(pIdx);
    appliedCount += 1;
    return {
      ...clip,
      timelineStartSec: Math.round(targetStart * 1000) / 1000,
    };
  });

  // Sort chronologically and gently separate only true accidental overlaps
  nextClips.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
  let lastEnd = 0;
  for (let i = 0; i < nextClips.length; i++) {
    const c = nextClips[i];
    if (i > 0 && c.timelineStartSec < lastEnd - 0.02) {
      c.timelineStartSec = Math.round((lastEnd + 0.15) * 1000) / 1000;
    }
    lastEnd = c.timelineStartSec + c.durationSec;
  }

  const lockedSubtitles = lockSubtitlesToSpeechClips(subtitles, nextClips);
  return { speechClips: nextClips, subtitles: lockedSubtitles, appliedCount };
}

/**
 * Inspects a raw AI-generated JSON draft for missing fields, invalid templates/transitions,
 * consecutive duplicate templates, unplaced visual assets, or duration mismatches.
 * Returns concrete Turkish repair instructions; empty array means draft passed clean.
 */
export function auditDirectorDraftPlan(params: AuditDraftParams): string[] {
  const issues: string[] = [];
  const rawScenes = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];

  if (rawScenes.length === 0) {
    issues.push('Sahne dizisi boş. En az 4-8 sahneli tam bir akış üret.');
    return issues;
  }

  const matchVisual = buildVisualMediaMatcher(params.visualItems, params.mediaNotes);
  const placedVisualIds = new Set<string>();
  const plannedDurations: number[] = [];
  const transitionCounts = new Map<string, number>();
  const seenNormalizedTitles = new Map<string, number>();
  let totalPlannedDur = 0;

  rawScenes.forEach((sc, idx) => {
    if (!sc || typeof sc !== 'object') {
      issues.push(`Sahne ${idx + 1} geçerli bir nesne değil.`);
      return;
    }

    const rawType = sc.type as SceneType;
    if (!VALID_SCENE_TYPES.includes(rawType)) {
      issues.push(`Sahne ${idx + 1}: "${String(sc.type ?? '')}" geçersiz kategori; title|media|cards|list|stat|cta|chart olmalı.`);
    } else {
      if (rawType === 'media' && params.visualItems.length === 0) {
        issues.push(
          `Sahne ${idx + 1}: Hiç görsel/video eklenmediği halde "media" sahnesi seçilmiş. Bunu title, list, cards veya stat sahnesine çevir.`
        );
      }

      const validIds = TEMPLATE_CATALOG[rawType];
      const tplId = typeof sc.templateId === 'number' ? Math.round(sc.templateId) : Number.parseInt(String(sc.templateId ?? ''), 10);
      if (!Number.isFinite(tplId) || !validIds.some((m) => m.id === tplId)) {
        issues.push(`Sahne ${idx + 1}: "${rawType}" için geçersiz templateId (${String(sc.templateId ?? '?')}). Katalogdan geçerli id seç.`);
      } else {
        const schema = getTemplateMultiFieldSchema(rawType, tplId);
        if (schema && schema.length > 0) {
          const extra = sc.extraFields && typeof sc.extraFields === 'object' ? sc.extraFields : {};
          const missingKeys = schema
            .map((f) => f.key)
            .filter((k) => {
              if (k === 'title' && safeStr(sc.title)) return false;
              if (k === 'subtitle' && safeStr(sc.subtitle)) return false;
              if (k === 'kicker' && safeStr(sc.kicker)) return false;
              return !sanitizeExtraValue((extra as Record<string, unknown>)[k]);
            });
          if (missingKeys.length > 0) {
            issues.push(
              `Sahne ${idx + 1} (${rawType} #${tplId}): Şu extraFields alanları boş veya kalıp metin içeriyor, konuya uygun kısa Türkçe değer yaz (ya da 1-20 klasik şablon kullan): ${missingKeys.join(', ')}.`
            );
          }
        } else if (rawType === 'cards' && (!Array.isArray(sc.cards) || sc.cards.length === 0)) {
          issues.push(`Sahne ${idx + 1} (cards #${tplId}): "cards" dizisi boş bırakılmış; 2-4 anlamlı kart ekle.`);
        } else if (rawType === 'list' && (!Array.isArray(sc.items) || sc.items.length === 0)) {
          issues.push(`Sahne ${idx + 1} (list #${tplId}): "items" dizisi boş bırakılmış; 2-5 anlamlı madde ekle.`);
        }

        if (rawType === 'media' && params.visualItems.length > 0) {
          const reqSlots = getMediaSlotCount(tplId);
          if (reqSlots > params.visualItems.length) {
            issues.push(
              `Sahne ${idx + 1} (media #${tplId}): ${reqSlots} medya yuvası istiyor ama sadece ${params.visualItems.length} görsel/video var. Daha az yuvalı şablon seç.`
            );
          }
          const slotsArr = Array.isArray(sc.mediaSlots) ? sc.mediaSlots : [];
          let filledInScene = 0;
          for (let si = 0; si < reqSlots; si++) {
            const sl = slotsArr[si];
            if (sl && matchVisual(sl.mediaId, sl.fileName)) filledInScene += 1;
          }
          if (filledInScene < reqSlots) {
            issues.push(
              `Sahne ${idx + 1} (media #${tplId}): ${reqSlots} yuvadan ${reqSlots - filledInScene} tanesi boş kalmış. Tüm yuvaları geçerli mediaId/fileName ile doldur.`
            );
          }
        }
      }

      if (idx > 0) {
        const prev = rawScenes[idx - 1];
        if (prev?.type === rawType && prev?.templateId === sc.templateId) {
          issues.push(
            `Sahne ${idx} ve ${idx + 1} aynı şablonu (${rawType} #${String(sc.templateId)}) art arda tekrarlıyor; farklı şablon seç.`
          );
        }
      }
    }

    const tr = typeof sc.transition === 'string' ? sc.transition.trim() : '';
    if (!tr || !VALID_TRANSITIONS.has(tr)) {
      issues.push(`Sahne ${idx + 1}: Geçersiz veya eksik geçiş ("${tr}"). Geçerli bir transition kodu kullan.`);
    } else {
      transitionCounts.set(tr, (transitionCounts.get(tr) ?? 0) + 1);
    }

    if (rawType === 'media' && Array.isArray(sc.mediaSlots)) {
      sc.mediaSlots.forEach((slot) => {
        const found = slot ? matchVisual(slot.mediaId, slot.fileName) : undefined;
        if (found) placedVisualIds.add(found.id);
      });
    }

    const cleanTitle = safeStr(sc.title, 120);
    if (cleanTitle) {
      const normTitle = cleanTitle.toLocaleLowerCase('tr-TR');
      if (isSuspiciousBoilerplateText(cleanTitle)) {
        issues.push(`Sahne ${idx + 1}: "${cleanTitle}" kalıp/örnek başlık; konuya özel doğal bir Türkçe başlık yaz.`);
      } else if (isRawCameraFileName(cleanTitle)) {
        issues.push(`Sahne ${idx + 1}: "${cleanTitle}" ham dosya/kamera adı; başlık olarak anlamlı bir Türkçe cümle yaz.`);
      } else {
        const prevIdx = seenNormalizedTitles.get(normTitle);
        if (prevIdx !== undefined) {
          issues.push(`Sahne ${prevIdx + 1} ve Sahne ${idx + 1} aynı başlığı ("${cleanTitle}") tekrarlıyor; her sahneye özgün ve akıcı yazı yaz.`);
        } else {
          seenNormalizedTitles.set(normTitle, idx);
        }
      }
    }

    if (!hasVisibleSceneText(sc)) {
      issues.push(
        `Sahne ${idx + 1} (${rawType || 'unknown'}): Görünür metin yok — sahne boş kalmış. Transkriptten, istemden veya sahne başlığından en az bir görünür metin ekle.`
      );
    }

    const dur = clampDuration(sc.duration, computeSmartFallbackDuration(sc, rawType));
    plannedDurations.push(dur);
    totalPlannedDur += dur;
  });

  // Catch lazy uniform durations (e.g., all scenes hardcoded to 4s or 5s)
  if (plannedDurations.length >= 4 && !userRequestedUniformDurations(params.userPrompt)) {
    const minDur = Math.min(...plannedDurations);
    const maxDur = Math.max(...plannedDurations);
    if (maxDur - minDur <= 0.6) {
      issues.push(
        `Tüm sahnelere neredeyse aynı süre (~${round1(minDur)} sn) verilmiş. Kanca/istatistik sahnelerini kısa (2.4-3.5 sn), liste/kart/medya sahnelerini ise içeriğin gerektirdiği uzunlukta (5-14 sn) çeşitlendir.`
      );
    }
  }

  // Catch monotonous transition choice or disjoint >4-effect mixing
  if (rawScenes.length >= 4) {
    const nonNoneKeys = Array.from(transitionCounts.keys()).filter((t) => t !== 'none');
    if (nonNoneKeys.length > 4) {
      issues.push(
        `Videoda ${nonNoneKeys.length} farklı geçiş karıştırılmış; tüm video için tutarlı tek bir 2–3 geçiş ailesi seç.`
      );
    } else {
      for (const [tr, cnt] of transitionCounts.entries()) {
        if (cnt / rawScenes.length > 0.7) {
          issues.push(
            `Sahnelerin çoğunda aynı geçiş ("${tr}") kullanılmış. Aile içindeki 2–3 tamamlayıcı geçişi çeşitlendir.`
          );
          break;
        }
      }
    }
  }

  if (params.visualItems.length > 0) {
    const promptLower = (params.userPrompt || '').toLocaleLowerCase('tr-TR');
    const explicitSkipAll = promptLower.includes('görsel kullanma') || promptLower.includes('medyasız');
    if (!explicitSkipAll) {
      const missingVisuals = params.visualItems
        .filter((v) => !placedVisualIds.has(v.id))
        .slice(0, 8);
      if (missingVisuals.length > 0) {
        const listStr = missingVisuals
          .map((v) => `${params.mediaNotes[v.id]?.displayName || v.name} (mediaId="${v.id}")`)
          .join(', ');
        issues.push(
          `Yüklenen şu görsel/videolar medya sahnelerine yerleştirilmemiş: ${listStr}. Uygun medya sahnelerindeki mediaSlots içine ekle.`
        );
      }
    }
  }

  if (params.totalAudioSec > 2) {
    if (totalPlannedDur < params.totalAudioSec - 1.5) {
      issues.push(
        `Toplam sahne süresi (${round1(totalPlannedDur)} sn) konuşma seslerinin bitişinden (${round1(params.totalAudioSec)} sn) kısa kalmış. Konuşmaların kesilmemesi için sahne sürelerini en az ${round1(params.totalAudioSec)} sn olacak şekilde genişlet.`
      );
    } else if (!params.allowSilentGaps && totalPlannedDur - params.totalAudioSec > Math.max(8, params.totalAudioSec * 0.45)) {
      issues.push(
        `Toplam sahne süresi (${round1(totalPlannedDur)} sn) konuşma seslerinin süresinden (${round1(params.totalAudioSec)} sn) çok uzun. Sessiz bölümlerin kasıtlı ve dengeli olduğundan emin ol.`
      );
    }
  } else {
    const promptTargetSec = parsePromptTargetTotalSec(params.userPrompt);
    if (promptTargetSec !== null) {
      const diff = Math.abs(totalPlannedDur - promptTargetSec);
      if (diff > Math.max(4, promptTargetSec * 0.2)) {
        issues.push(
          `Kullanıcı yaklaşık ${promptTargetSec} sn toplam süre istedi (şu an ${round1(totalPlannedDur)} sn). Sahne sürelerini farklı rollerine göre çeşitlendirerek toplamda ${promptTargetSec} sn civarına getir.`
        );
      }
    }
  }

  return issues.slice(0, 8);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Picks clean, non-overlapping subtitle placement and typography matching the generated scenes
 * and format (16:9 horizontal vs 9:16 vertical mobile legibility).
 */
export function recommendSubtitleStyleForPlan(params: {
  scenes: Scene[];
  format: VideoFormat;
  userPrompt?: string;
  aiRecommendedPosition?: 'bottom' | 'top' | 'center';
  aiRecommendedPreset?: SubtitlePreset;
  aiRecommendedWordsPerLine?: number;
  aiRecommendedFontSize?: number;
  recommendedPaletteId?: string;
  hasSubtitles: boolean;
}): Partial<SubtitleStyle> {
  const promptLower = (params.userPrompt || '').toLocaleLowerCase('tr-TR');

  let enabled = params.hasSubtitles;
  if (promptLower.includes('altyazı olmasın') || promptLower.includes('altyazısız')) {
    enabled = false;
  }

  let positionY: SubtitlePositionY = 'bottom';
  if (promptLower.includes('altyazı üstte') || promptLower.includes('altyazılar üstte')) {
    positionY = 'top';
  } else if (promptLower.includes('altyazı ortada') || promptLower.includes('altyazılar ortada')) {
    positionY = 'center';
  } else if (promptLower.includes('altyazı altta') || promptLower.includes('altyazılar altta')) {
    positionY = 'bottom';
  } else if (
    params.aiRecommendedPosition &&
    ['bottom', 'top', 'center'].includes(params.aiRecommendedPosition)
  ) {
    positionY = params.aiRecommendedPosition;
  } else {
    const total = Math.max(1, params.scenes.length);
    let bottomCrowdScore = 0;
    for (const s of params.scenes) {
      if (s.type === 'media' && s.showCaption) bottomCrowdScore += 1;
      if (s.type === 'title' && [15, 16, 17, 25, 29, 34].includes(s.templateId)) bottomCrowdScore += 1;
      if (s.type === 'cta') bottomCrowdScore += 0.5;
    }
    if (bottomCrowdScore / total >= 0.45) {
      positionY = 'top';
    }
  }

  const isPortrait = params.format === '9:16';
  const preset: SubtitlePreset =
    params.aiRecommendedPreset && VALID_SUBTITLE_PRESETS.includes(params.aiRecommendedPreset)
      ? params.aiRecommendedPreset
      : isPortrait
        ? 'shorts_bold'
        : 'clean_bar';

  const rawWords = params.aiRecommendedWordsPerLine;
  const wordsPerLine =
    typeof rawWords === 'number' && Number.isFinite(rawWords)
      ? Math.max(2, Math.min(6, Math.round(rawWords)))
      : isPortrait
        ? 3
        : 4;

  const rawFont = params.aiRecommendedFontSize;
  const fontSize =
    typeof rawFont === 'number' && Number.isFinite(rawFont)
      ? Math.max(36, Math.min(66, Math.round(rawFont)))
      : isPortrait
        ? 52
        : 44;

  const paletteObj = params.recommendedPaletteId
    ? THEME_PALETTES.find((p) => p.id === params.recommendedPaletteId)
    : undefined;
  const isLightTheme = Boolean(
    paletteObj?.isLight ||
      params.recommendedPaletteId === 'kagit-murekkep' ||
      params.recommendedPaletteId === 'okyanus-acik' ||
      params.recommendedPaletteId === 'temiz-minimal-acik'
  );
  const subHighlight = paletteObj?.subtitleHighlight || paletteObj?.accent || '#FACC15';

  return {
    enabled,
    positionY,
    preset,
    fontSize,
    wordsPerLine,
    ...(isLightTheme && preset === 'shorts_bold'
      ? {
          textColor: '#FFFFFF',
          activeColor: subHighlight,
          boxColor: '#0F172A',
        }
      : paletteObj
        ? {
            activeColor:
              preset === 'box_highlight'
                ? subHighlight
                : isLightTheme
                  ? paletteObj.subtitleHighlight || '#FACC15'
                  : subHighlight,
          }
        : {}),
  };
}

export function validateAndBuildDirectorPlan(params: ValidatePlanParams): DirectorPlanResult {
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';
  const fixes: string[] = [];
  const priorityChecked = enforceCentralRulePriorities({
    raw: params.raw,
    rulebook: params.rulebook,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    speechClips: params.speechClips,
    format: params.format,
  });
  if (priorityChecked.resolutionNotes.length > 0) {
    fixes.push(...priorityChecked.resolutionNotes);
  }
  const effectiveRaw = priorityChecked.draft;
  const rawScenes = Array.isArray(effectiveRaw?.scenes) ? effectiveRaw.scenes : [];
  const matchVisual = buildVisualMediaMatcher(params.visualItems, params.mediaNotes);
  const usedMediaIds = new Set<string>();
  let totalMediaSlotsFilled = 0;

  const builtScenes: Scene[] = [];
  const scriptAlignment =
    params.subtitles.length > 0
      ? alignPromptToTranscript({
          userPrompt: params.userPrompt || '',
          subtitles: params.subtitles,
          speechClips: params.speechClips,
        })
      : null;

  // Precompute scene context texts (overlay text + estimated aligned speech window)
  // so explicitly mentioned visuals are reserved for the scene that names them.
  let preCursorSec = 0;
  const preSceneTexts: string[] = rawScenes.map((rs: DirectorPlanSceneRaw) => {
    const parts: string[] = [];
    if (rs && typeof rs === 'object') {
      const ownText = collectSceneAllText(rs);
      if (ownText) parts.push(ownText);
      const estDur = clampDuration(rs.duration, 4);
      const winStart = preCursorSec;
      const winEnd = preCursorSec + estDur;
      preCursorSec = winEnd;
      if (scriptAlignment) {
        const clause = findAlignedClauseForWindow(scriptAlignment, winStart, winEnd);
        if (clause?.matchedText) parts.push(clause.matchedText);
      }
      if (params.subtitles.length > 0) {
        const subText = params.subtitles
          .filter((seg) => seg.endSec > winStart && seg.startSec < winEnd)
          .map((seg) => seg.words.map((w) => w.text).join(' '))
          .join(' ')
          .trim();
        if (subText) parts.push(subText);
      }
    }
    return parts.join(' ').trim();
  });

  const spokenMediaReservations = buildSpokenMediaReservationMap({
    sceneTexts: preSceneTexts,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
  });

  let timelineCursorSec = 0;

  rawScenes.forEach((rawScene: DirectorPlanSceneRaw, idx: number) => {
    if (!rawScene || typeof rawScene !== 'object') return;

    let type: SceneType = VALID_SCENE_TYPES.includes(rawScene.type as SceneType)
      ? (rawScene.type as SceneType)
      : 'title';

    if (!VALID_SCENE_TYPES.includes(rawScene.type as SceneType)) {
      if (Array.isArray(rawScene.mediaSlots) && rawScene.mediaSlots.length > 0 && params.visualItems.length > 0) {
        type = 'media';
      }
      fixes.push(`Sahne ${idx + 1}: Geçersiz kategori (${String(rawScene.type ?? '?')}) → ${type} olarak düzeltildi.`);
    }

    if (type === 'media' && params.visualItems.length === 0) {
      type = 'title';
      fixes.push(`Sahne ${idx + 1}: Yüklenen görsel/video olmadığı için boş medya sahnesi başlık sahnesine çevrildi.`);
    }

    const requestedTemplateId = resolveValidTemplateId(type, rawScene.templateId, fixes, idx);
    const transition = resolveValidTransition(rawScene.transition, fixes, idx);
    const transitionDirection =
      DIRECTIONAL_TRANSITIONS.has(transition) &&
      VALID_DIRECTIONS.includes(rawScene.transitionDirection as TransitionDirection)
        ? (rawScene.transitionDirection as TransitionDirection)
        : undefined;
    const motionStyle: MotionStyle = VALID_MOTION_STYLES.includes(rawScene.motionStyle as MotionStyle)
      ? (rawScene.motionStyle as MotionStyle)
      : 'smooth';
    const textAnimation: Scene['textAnimation'] = VALID_TEXT_ANIMS.includes(
      rawScene.textAnimation as Scene['textAnimation']
    )
      ? (rawScene.textAnimation as Scene['textAnimation'])
      : 'maskSlide';
    const firstRawSlot = Array.isArray(rawScene.mediaSlots) ? rawScene.mediaSlots[0] : undefined;
    const firstMatchedMedia =
      type === 'media' && firstRawSlot
        ? matchVisual(firstRawSlot.mediaId, firstRawSlot.fileName)
        : undefined;
    const duration = clampDuration(
      rawScene.duration,
      computeSmartFallbackDuration(rawScene, type, firstMatchedMedia)
    );

    const rawCleanTitle = safeStr(rawScene.title, 160);
    const rawCleanSubtitle = safeStr(rawScene.subtitle, 260);
    const rawCleanKicker = safeStr(rawScene.kicker, 64);
    const cleanTitle =
      rawCleanTitle && !isSuspiciousBoilerplateText(rawCleanTitle) && !isRawCameraFileName(rawCleanTitle)
        ? rawCleanTitle
        : undefined;
    const cleanSubtitle =
      rawCleanSubtitle && !isSuspiciousBoilerplateText(rawCleanSubtitle) && !isRawCameraFileName(rawCleanSubtitle)
        ? rawCleanSubtitle
        : undefined;
    const cleanKicker =
      rawCleanKicker && !isSuspiciousBoilerplateText(rawCleanKicker)
        ? rawCleanKicker
        : undefined;

    const multiResolved = resolveSceneMultiFields({
      type,
      requestedTemplateId,
      rawExtra: rawScene.extraFields,
      topTitle: cleanTitle,
      topSubtitle: cleanSubtitle,
      topKicker: cleanKicker,
      mediaCountHint: params.visualItems.length,
      sceneIdx: idx,
      fixes,
    });
    let templateId = multiResolved.templateId;
    let sceneExtraFields = multiResolved.extraFields;

    // Rule 1: Semantic Template Guard (block review/score, pros/cons, setup guide unless speech warrants it)
    const sceneContextText = preSceneTexts[idx] || collectSceneAllText(rawScene);
    const semanticCheck = resolveSemanticSafeTemplate(
      type,
      templateId,
      sceneContextText,
      type === 'media' ? getMediaSlotCount(templateId) : undefined
    );
    if (semanticCheck.replaced) {
      const reasonLabel =
        semanticCheck.reason === 'review_score_mismatch'
          ? 'puan/inceleme'
          : semanticCheck.reason === 'pros_cons_mismatch'
            ? 'artı/eksi kıyaslama'
            : 'kurulum/rehber';
      fixes.push(
        `Sahne ${idx + 1}: Konuşmada gerçek ${reasonLabel} bağlamı olmadığı için ${type} #${templateId} → #${semanticCheck.templateId} güvenli şablonuna çekildi.`
      );
      if (templateId > 20 && semanticCheck.templateId <= 20) {
        sceneExtraFields = undefined;
      }
      templateId = semanticCheck.templateId;
    }

    if (type === 'media' && params.visualItems.length > 0 && getMediaSlotCount(templateId) > params.visualItems.length) {
      const adjustedTpl = getClassicMediaTemplateForSlots(params.visualItems.length);
      fixes.push(
        `Sahne ${idx + 1}: ${getMediaSlotCount(templateId)} yuvalı medya şablonu eldeki ${params.visualItems.length} dosyaya göre #${adjustedTpl} olarak uyarlandı.`
      );
      templateId = adjustedTpl;
    }

    let scene: Scene = createSceneByType(type, templateId);
    const sceneWinStart = timelineCursorSec;
    const sceneWinEnd = sceneWinStart + duration;
    timelineCursorSec = sceneWinEnd;

    const rawBoundSpeechId =
      typeof rawScene.speechClipId === 'string' && rawScene.speechClipId.trim()
        ? rawScene.speechClipId.trim()
        : Array.isArray(rawScene.speechClipIds) && typeof rawScene.speechClipIds[0] === 'string'
          ? rawScene.speechClipIds[0].trim()
          : undefined;
    scene.duration = duration;
    scene.transition = transition;
    scene.transitionDuration = resolveSmartTransitionDuration(
      rawScene.transitionDuration,
      transition,
      duration
    );
    scene.transitionDirection = transitionDirection;
    scene.motionStyle = motionStyle;
    scene.textAnimation = textAnimation;
    if (rawBoundSpeechId) {
      scene.speechClipId = rawBoundSpeechId;
    }
    if (rawScene.source) {
      scene.source = rawScene.source;
    }
    if (Array.isArray(rawScene.warnings) && rawScene.warnings.length > 0) {
      const cleanWarnings = rawScene.warnings.filter(
        (w): w is string => typeof w === 'string' && Boolean(w.trim())
      );
      if (cleanWarnings.length > 0) {
        scene.warnings = cleanWarnings;
      }
    }

    const resolvedSubtitle =
      multiResolved.subtitleOverride ?? cleanSubtitle ?? '';

    if (type === 'title' && scene.type === 'title') {
      const matchedClause = scriptAlignment
        ? findAlignedClauseForWindow(scriptAlignment, sceneWinStart, sceneWinEnd)
        : undefined;
      const transcriptFallback =
        params.subtitles.length > 0
          ? summarizeSubtitleWindowForScene(
              params.subtitles,
              sceneWinStart,
              sceneWinEnd,
              params.rulebook,
              54
            )
          : null;
      const fallbackTitle =
        multiResolved.titleOverride ||
        cleanTitle ||
        (resolvedSubtitle ? safeStr(resolvedSubtitle, 80) || '' : '') ||
        safeStr(matchedClause?.matchedText, 54) ||
        safeStr(transcriptFallback, 54) ||
        (isEn
          ? idx === 0
            ? 'Featured Moment'
            : `Part ${idx + 1}`
          : idx === 0
            ? 'Öne Çıkan An'
            : `Bölüm ${idx + 1}`);
      scene = {
        ...scene,
        kicker: multiResolved.kickerOverride ?? cleanKicker ?? '',
        title: fallbackTitle,
        subtitle: resolvedSubtitle,
        extraFields: sceneExtraFields,
      };
    } else if (type === 'media' && scene.type === 'media') {
      const requiredSlots = getMediaSlotCount(templateId);
      const rawSlots = Array.isArray(rawScene.mediaSlots) ? rawScene.mediaSlots : [];
      const resolvedSlots: MediaSlot[] = [];
      const usedInThisScene = new Set<string>();

      for (let sIdx = 0; sIdx < requiredSlots; sIdx++) {
        const rs = rawSlots[sIdx];
        let matched = rs ? matchVisual(rs.mediaId, rs.fileName) : undefined;
        if (rs && !matched && (rs.mediaId || rs.fileName)) {
          fixes.push(
            `Sahne ${idx + 1} Medya ${sIdx + 1}: "${rs.fileName || rs.mediaId}" bulunamadı, uygun yüklenen medya ile eşleştirildi.`
          );
        }
        // Guarantee ZERO empty slots inside any media scene while respecting later spoken-mention reservations
        if (!matched && params.visualItems.length > 0) {
          matched =
            params.visualItems.find(
              (v) =>
                !usedMediaIds.has(v.id) &&
                !usedInThisScene.has(v.id) &&
                !isMediaReservedForLaterScene(v.id, idx, spokenMediaReservations)
            ) ??
            params.visualItems.find((v) => !usedMediaIds.has(v.id) && !usedInThisScene.has(v.id)) ??
            params.visualItems.find(
              (v) => !usedInThisScene.has(v.id) && !isMediaReservedForLaterScene(v.id, idx, spokenMediaReservations)
            ) ??
            params.visualItems.find((v) => !usedInThisScene.has(v.id)) ??
            params.visualItems[(idx + sIdx) % params.visualItems.length];
        }
        if (matched) {
          usedMediaIds.add(matched.id);
          usedInThisScene.add(matched.id);
          totalMediaSlotsFilled += 1;
        }
        const startOffset =
          rs && typeof rs.startOffset === 'number' && Number.isFinite(rs.startOffset)
            ? Math.max(0, Math.min(matched?.duration ? Math.max(0, matched.duration - 0.5) : 3600, rs.startOffset))
            : 0;
        const slotFocusX =
          rs && typeof rs.focusX === 'number' && Number.isFinite(rs.focusX)
            ? Math.max(0, Math.min(1, rs.focusX))
            : undefined;
        const slotFocusY =
          rs && typeof rs.focusY === 'number' && Number.isFinite(rs.focusY)
            ? Math.max(0, Math.min(1, rs.focusY))
            : undefined;
        const slotKenBurns =
          rs?.kenBurns !== undefined
            ? Boolean(rs.kenBurns)
            : Boolean(matched?.isTemporaryStock && matched.kind === 'image');
        resolvedSlots.push({
          mediaId: matched?.id,
          muteVideo: rs?.muteVideo !== undefined ? Boolean(rs.muteVideo) : true,
          startOffset,
          ...(slotFocusX !== undefined ? { focusX: slotFocusX } : {}),
          ...(slotFocusY !== undefined ? { focusY: slotFocusY } : {}),
          ...(slotKenBurns ? { kenBurns: true } : {}),
        });
      }

      // Rule 2: Never place landscape (width > height) video/image inside vertical phone mockup (#4, #31)
      const assignedVisuals = resolvedSlots.map((slot) =>
        params.visualItems.find((v) => v.id === slot.mediaId)
      );
      const orientCheck = resolveOrientationSafeMediaTemplate(templateId, assignedVisuals);
      if (orientCheck.replaced) {
        fixes.push(
          `Sahne ${idx + 1}: Yatay medya dikey telefon çerçevesine sığmayacağı için media #${templateId} → #${orientCheck.templateId} şablonuna çevrildi.`
        );
        if (templateId > 20 && orientCheck.templateId <= 20) {
          sceneExtraFields = undefined;
        }
        templateId = orientCheck.templateId;
        scene.templateId = templateId;
      }

      const primaryVisual = firstMatchedMedia ?? params.visualItems.find((v) => v.id === resolvedSlots[0]?.mediaId);
      const primaryNoteEntry = primaryVisual ? params.mediaNotes[primaryVisual.id] : undefined;
      const smartCaption = resolveCleanVisualCaption(primaryVisual, primaryNoteEntry, idx + 1, outputLanguage);
      const { layout, fit, showCaption, focusX, focusY } = resolveSmartMediaPresentation({
        rawLayout: rawScene.layout,
        rawFit: rawScene.fit,
        rawShowCaption: rawScene.showCaption,
        templateId,
        visual: primaryVisual,
        note: primaryNoteEntry?.note,
        format: params.format,
        hasSubtitles: params.subtitles.length > 0,
      });

      const resolvedSlotsWithFocus = resolvedSlots.map((sl) => ({
        ...sl,
        ...(sl.focusX === undefined && focusX !== undefined ? { focusX } : {}),
        ...(sl.focusY === undefined && focusY !== undefined ? { focusY } : {}),
      }));

      const finalMediaTitle =
        multiResolved.titleOverride || cleanTitle || smartCaption.title;
      const finalMediaSubtitle =
        multiResolved.subtitleOverride ?? cleanSubtitle ?? smartCaption.subtitle;

      const sceneKenBurns =
        rawScene.kenBurns !== undefined
          ? Boolean(rawScene.kenBurns)
          : resolvedSlotsWithFocus.some((sl) => sl.kenBurns);

      scene = {
        ...scene,
        templateId,
        title: finalMediaTitle,
        subtitle: finalMediaSubtitle,
        layout,
        fit,
        showCaption,
        ...(focusX !== undefined ? { focusX: resolvedSlotsWithFocus[0]?.focusX ?? focusX } : {}),
        ...(focusY !== undefined ? { focusY: resolvedSlotsWithFocus[0]?.focusY ?? focusY } : {}),
        ...(sceneKenBurns ? { kenBurns: true } : {}),
        mediaId: resolvedSlotsWithFocus[0]?.mediaId,
        muteVideo: resolvedSlotsWithFocus[0]?.muteVideo ?? true,
        mediaStartOffset: resolvedSlotsWithFocus[0]?.startOffset ?? 0,
        mediaSlots: resolvedSlotsWithFocus,
        extraFields: sceneExtraFields,
      };
    } else if (type === 'cards' && scene.type === 'cards') {
      const safeCardsTitle =
        multiResolved.titleOverride ||
        cleanTitle ||
        (isEn ? 'Key Highlights' : 'Öne Çıkan Başlıklar');
      let cards: CardItem[] = [];
      if (Array.isArray(rawScene.cards) && rawScene.cards.length > 0) {
        cards = rawScene.cards
          .slice(0, 4)
          .map((c, ci) => {
            const cTitle = safeStr(c?.title, 60);
            if (!cTitle || isSuspiciousBoilerplateText(cTitle) || isRawCameraFileName(cTitle)) {
              return null;
            }
            const cDesc = safeStr(c?.description, 160) ?? '';
            return {
              id: createId('card'),
              label: safeStr(c?.label, 24) ?? String(ci + 1).padStart(2, '0'),
              title: cTitle,
              description: isSuspiciousBoilerplateText(cDesc) ? '' : cDesc,
            };
          })
          .filter((x): x is CardItem => Boolean(x));
      }
      if (cards.length === 0) {
        cards = deriveCardsFromRawScene(rawScene, safeCardsTitle, resolvedSubtitle, outputLanguage);
      }

      scene = {
        ...scene,
        title: safeCardsTitle,
        subtitle: resolvedSubtitle,
        cards,
        extraFields: multiResolved.extraFields,
      };
    } else if (type === 'list' && scene.type === 'list') {
      const safeListTitle =
        multiResolved.titleOverride ||
        cleanTitle ||
        (isEn ? 'Core Points' : 'Temel Noktalar');
      let items: ListItem[] = [];
      if (Array.isArray(rawScene.items) && rawScene.items.length > 0) {
        items = rawScene.items
          .slice(0, 5)
          .map((it) => {
            const iTitle = safeStr(it?.title, 90);
            if (!iTitle || isSuspiciousBoilerplateText(iTitle) || isRawCameraFileName(iTitle)) {
              return null;
            }
            const iVal = safeStr(it?.value, 36) ?? '';
            return {
              id: createId('item'),
              title: iTitle,
              value: isSuspiciousBoilerplateText(iVal) ? '' : iVal,
            };
          })
          .filter((x): x is ListItem => Boolean(x));
      }
      if (items.length === 0) {
        items = deriveListItemsFromRawScene(rawScene, safeListTitle, resolvedSubtitle, outputLanguage);
      }

      const listStyle: ListStyle = VALID_LIST_STYLES.includes(rawScene.style as ListStyle)
        ? (rawScene.style as ListStyle)
        : scene.style;

      scene = {
        ...scene,
        title: safeListTitle,
        subtitle: resolvedSubtitle,
        style: listStyle,
        items,
        extraFields: multiResolved.extraFields,
      };
    } else if (type === 'stat' && scene.type === 'stat') {
      const safeStatTitle =
        multiResolved.titleOverride ||
        cleanTitle ||
        (isEn ? 'Key Metric' : 'Öne Çıkan Veri');
      const value =
        typeof rawScene.value === 'number' && Number.isFinite(rawScene.value)
          ? rawScene.value
          : scene.value;
      const decimals =
        typeof rawScene.decimals === 'number' && Number.isFinite(rawScene.decimals)
          ? Math.max(0, Math.min(2, Math.round(rawScene.decimals)))
          : scene.decimals;
      const barProgress =
        typeof rawScene.barProgress === 'number' && Number.isFinite(rawScene.barProgress)
          ? Math.max(0, Math.min(100, rawScene.barProgress))
          : scene.barProgress;
      const rawUnit = safeStr(rawScene.unitLabel, 40);

      scene = {
        ...scene,
        title: safeStatTitle,
        subtitle: resolvedSubtitle,
        value,
        prefix: safeStr(rawScene.prefix, 8) ?? '',
        suffix: safeStr(rawScene.suffix, 16) ?? '',
        decimals,
        barProgress,
        showBar: rawScene.showBar !== undefined ? Boolean(rawScene.showBar) : scene.showBar,
        unitLabel: rawUnit && !isSuspiciousBoilerplateText(rawUnit) ? rawUnit : '',
        extraFields: multiResolved.extraFields,
      };
    } else if (type === 'cta' && scene.type === 'cta') {
      const promptHandle = extractPromptHandle(params.userPrompt);
      const rawChannel = safeStr(rawScene.channelName, 40);
      const rawHandle = safeStr(rawScene.handle, 36);
      const cleanChannel =
        rawChannel && !GENERIC_CHANNEL_VALUES.has(rawChannel.toLocaleLowerCase('tr-TR'))
          ? rawChannel
          : promptHandle
            ? promptHandle.replace(/^@/, '')
            : 'Wero Studio';
      const cleanHandle =
        rawHandle && !GENERIC_CHANNEL_VALUES.has(rawHandle.toLocaleLowerCase('tr-TR'))
          ? rawHandle
          : promptHandle || '';

      scene = {
        ...scene,
        title:
          multiResolved.titleOverride ||
          cleanTitle ||
          (isEn ? 'Watch the Next Chapter' : 'İzlediğiniz İçin Teşekkürler'),
        subtitle: resolvedSubtitle,
        channelName: cleanChannel,
        handle: cleanHandle,
        buttonText:
          safeStr(rawScene.buttonText, 28) ?? (isEn ? 'Subscribe' : scene.buttonText),
        ...(multiResolved.extraFields ? { extraFields: multiResolved.extraFields } : {}),
      };
    } else if (type === 'chart' && scene.type === 'chart') {
      const normalizedChart = normalizeChartData(rawScene.chart, templateId);
      const syncedTemplateId = templateIdFromChartType(normalizedChart.type);
      scene = {
        ...scene,
        templateId: syncedTemplateId,
        title:
          multiResolved.titleOverride ||
          cleanTitle ||
          (isEn ? 'Data Overview' : 'Veri Analizi'),
        subtitle: resolvedSubtitle,
        chart: normalizedChart,
      };
    }

    builtScenes.push(scene);
  });

  if (builtScenes.length === 0) {
    const fallback = createSceneByType('title', 6);
    if (fallback.type === 'title') {
      fallback.kicker = '';
      fallback.title = isEn ? 'Video Opening' : 'Video Açılışı';
      fallback.subtitle = '';
    }
    builtScenes.push(fallback);
    fixes.push('Yapay zekâ boş sahne dizisi döndürdüğü için temiz açılış sahnesi eklendi.');
  }

  // Avoid blindly dumping unused media as filler when Designer explicitly curated semantic matches
  const promptLower = (params.userPrompt || '').toLocaleLowerCase('tr-TR');
  const explicitSkipAll = promptLower.includes('görsel kullanma') || promptLower.includes('medyasız');
  const hasExplicitSilentOrDesigner =
    Boolean(params.preserveDesignerTiming) ||
    (Array.isArray(params.raw?.audioPlacements) && params.raw.audioPlacements.length > 0) ||
    rawScenes.some((s) => Boolean(s?.isSilentGameplay) || Boolean(s?.topicTag));
  const hasAnyMediaScene = builtScenes.some((s) => s.type === 'media');

  if (!explicitSkipAll && !hasExplicitSilentOrDesigner && !hasAnyMediaScene && params.visualItems.length > 0) {
    const unusedVisuals = params.visualItems.filter((v) => !usedMediaIds.has(v.id));
    if (unusedVisuals.length > 0) {
      const extraMediaScenes: Scene[] = [];
      const cycleTransitions: TransitionType[] = ['fade', 'slideLeft', 'zoomIn', 'diagonalWipe', 'lightLeak'];
      let cursor = 0;
      let unusedLoopGuard = 0;
      const maxUnusedLoops = unusedVisuals.length + 2;

      while (cursor < unusedVisuals.length && unusedLoopGuard++ < maxUnusedLoops) {
        const first = unusedVisuals[cursor];
        const second = unusedVisuals[cursor + 1];
        const pairTwoImages =
          first.kind === 'image' && second !== undefined && second.kind === 'image';
        const batch = pairTwoImages ? [first, second] : [first];
        cursor += batch.length;

        const tplId = pairTwoImages ? 9 : 2;
        const mScene = createSceneByType('media', tplId) as MediaScene;
        const firstNote = params.mediaNotes[first.id];
        const caption = resolveCleanVisualCaption(first, firstNote, extraMediaScenes.length + 1);
        const pres = resolveSmartMediaPresentation({
          rawLayout: undefined,
          rawFit: undefined,
          rawShowCaption: undefined,
          templateId: tplId,
          visual: first,
          note: firstNote?.note,
          format: params.format,
          hasSubtitles: params.subtitles.length > 0,
        });

        const dur =
          first.kind === 'video' && first.duration && first.duration > 2
            ? Math.round(Math.max(3.5, Math.min(16, first.duration)) * 10) / 10
            : pairTwoImages
              ? 5.4
              : 4.2;

        const slots: MediaSlot[] = batch.map((v) => {
          usedMediaIds.add(v.id);
          totalMediaSlotsFilled += 1;
          return {
            mediaId: v.id,
            muteVideo: params.speechClips.length > 0,
            startOffset: 0,
          };
        });

        const tr = cycleTransitions[(builtScenes.length + extraMediaScenes.length) % cycleTransitions.length];
        extraMediaScenes.push({
          ...mScene,
          templateId: tplId,
          title: caption.title,
          subtitle: caption.subtitle,
          duration: dur,
          transition: tr,
          transitionDuration: resolveSmartTransitionDuration(undefined, tr, dur),
          layout: pres.layout,
          fit: pres.fit,
          showCaption: pres.showCaption,
          mediaId: slots[0]?.mediaId,
          muteVideo: slots[0]?.muteVideo ?? true,
          mediaStartOffset: 0,
          mediaSlots: slots,
        });
      }

      const lastScene = builtScenes[builtScenes.length - 1];
      const insertAt = lastScene?.type === 'cta' ? Math.max(0, builtScenes.length - 1) : builtScenes.length;
      builtScenes.splice(insertAt, 0, ...extraMediaScenes);
      fixes.push(
        `AI tarafından atlanan ${unusedVisuals.length} görsel/video eksiksiz biçimde ${extraMediaScenes.length} medya sahnesine yerleştirildi.`
      );
    }
  }

  // NEVER force total video duration down to sum of speech clips!
  // Preserve intentional breathing pauses, intro hooks, and speech-free gameplay windows.
  const latestSpeechEndSec =
    params.speechClips.length > 0
      ? Math.max(...params.speechClips.map((c) => c.timelineStartSec + c.durationSec))
      : 0;
  const promptTargetSec =
    latestSpeechEndSec === 0 ? parsePromptTargetTotalSec(params.userPrompt) : null;

  let finalScenes = builtScenes;
  const curTotal = builtScenes.reduce((sum, s) => sum + s.duration, 0);

  if (latestSpeechEndSec > 0) {
    if (curTotal < latestSpeechEndSec - 0.15) {
      // Only expand when speech would otherwise be cut off!
      finalScenes = reconcileScenesToAudioDuration(builtScenes, latestSpeechEndSec + 0.5, fixes);
    } else if (
      !hasExplicitSilentOrDesigner &&
      Math.abs(curTotal - latestSpeechEndSec) > Math.max(6, latestSpeechEndSec * 0.25)
    ) {
      // Only gently tighten huge accidental excess when Designer did NOT plan silent gaps
      finalScenes = reconcileScenesToAudioDuration(builtScenes, latestSpeechEndSec, fixes);
    }
  } else if (promptTargetSec !== null) {
    if (Math.abs(curTotal - promptTargetSec) > Math.max(3, promptTargetSec * 0.18)) {
      finalScenes = reconcileScenesToAudioDuration(builtScenes, promptTargetSec, fixes);
    }
  }

  // Drift-proof final lock: anchor every subtitle word strictly to its parent SpeechClip
  const lockedSubtitles = lockSubtitlesToSpeechClips(params.subtitles, params.speechClips);
  const preLockSubtitles = sanitizeSubtitleSegments(lockedSubtitles);

  // Single-Timeline Lock: guarantee 0 mid-word cuts, align subtitles inside owning scene bounds,
  // and bind every spoken scene to its owning `speechClipId`.
  const timelineLock = enforceSingleTimelineLock({
    scenes: finalScenes,
    subtitles: preLockSubtitles,
    speechClips: params.speechClips,
  });
  finalScenes = timelineLock.scenes;
  const cleanSubtitles = timelineLock.subtitles;
  if (timelineLock.boundaryFixesCount > 0) {
    fixes.push(`${timelineLock.boundaryFixesCount} sahne kesimi konuşma/kelime sınırına hizalandı.`);
  }
  if (timelineLock.subtitleSplitsCount > 0) {
    fixes.push(`${timelineLock.subtitleSplitsCount} altyazı satırı sahne sınırlarına tam kilitlendi.`);
  }

  const subtitleWordCount = cleanSubtitles.reduce((sum, s) => sum + s.words.length, 0);
  const subtitleDurationSec =
    cleanSubtitles.length > 0
      ? Math.round(cleanSubtitles[cleanSubtitles.length - 1].endSec * 10) / 10
      : 0;
  const totalDurationSec = Math.round(finalScenes.reduce((sum, s) => sum + s.duration, 0) * 10) / 10;

  const recommendedPaletteId = THEME_PALETTES.some(
    (p) => p.id === params.raw?.recommendedPaletteId
  )
    ? params.raw?.recommendedPaletteId
    : undefined;
  const recommendedBgMotion = VALID_BG_MOTIONS.includes(
    params.raw?.recommendedBgMotion as BackgroundMotion
  )
    ? (params.raw?.recommendedBgMotion as BackgroundMotion)
    : undefined;

  const recommendedShowWaveform =
    typeof params.raw?.recommendedShowWaveform === 'boolean'
      ? params.raw.recommendedShowWaveform
      : params.speechClips.length > 0 || Boolean(params.bgMusicMediaId)
        ? true
        : undefined;

  const rawBgVol = params.raw?.recommendedBgMusicVolume;
  const recommendedBgMusicVolume =
    typeof rawBgVol === 'number' && Number.isFinite(rawBgVol)
      ? Math.round(Math.max(0.1, Math.min(0.8, rawBgVol)) * 100) / 100
      : params.bgMusicMediaId
        ? params.speechClips.length > 0
          ? 0.24
          : 0.48
        : undefined;

  const recommendedBgMusicAutoDuck =
    typeof params.raw?.recommendedBgMusicAutoDuck === 'boolean'
      ? params.raw.recommendedBgMusicAutoDuck
      : params.bgMusicMediaId
        ? params.speechClips.length > 0
        : undefined;

  const defaultSummary = `${finalScenes.length} sahne • ${params.speechClips.length} ses • ${totalMediaSlotsFilled} medya yerleştirildi • ${subtitleDurationSec} sn altyazı hazır`;

  const recommendedSubtitleStyle = recommendSubtitleStyleForPlan({
    scenes: finalScenes,
    format: params.format,
    userPrompt: params.userPrompt,
    aiRecommendedPosition: params.raw?.recommendedSubtitlePosition,
    aiRecommendedPreset: params.raw?.recommendedSubtitlePreset,
    aiRecommendedWordsPerLine: params.raw?.recommendedSubtitleWordsPerLine,
    aiRecommendedFontSize: params.raw?.recommendedSubtitleFontSize,
    recommendedPaletteId,
    hasSubtitles: cleanSubtitles.length > 0,
  });

  return {
    summary: safeStr(params.raw?.summary, 280) || defaultSummary,
    format: params.format,
    recommendedPaletteId,
    recommendedBgMotion,
    recommendedShowWaveform,
    recommendedBgMusicVolume,
    recommendedBgMusicAutoDuck,
    recommendedSubtitleStyle,
    bgMusicMediaId: params.bgMusicMediaId,
    scenes: finalScenes,
    speechClips: params.speechClips,
    subtitles: cleanSubtitles,
    transcripts: params.transcripts,
    stats: {
      sceneCount: finalScenes.length,
      audioCount: params.speechClips.length,
      mediaSlotCount: totalMediaSlotsFilled,
      uniqueMediaUsed: usedMediaIds.size,
      totalDurationSec,
      subtitleSegmentCount: cleanSubtitles.length,
      subtitleWordCount,
      subtitleDurationSec,
      fixesApplied: fixes.length,
    },
    providerUsed: params.providerUsed,
    modelUsed: params.modelUsed,
    fixes,
    repairPassUsed: params.repairPassUsed,
  };
}

export interface AssembledQAAuditParams {
  raw: DirectorPlanRaw;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  totalAudioSec: number;
  subtitleEndSec: number;
  virtualClips: VirtualVideoClip[];
  userPrompt?: string;
  contentCards?: MediaContentCard[];
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
  format?: VideoFormat;
  rulebook?: PromptRulebook;
  evidenceGraph?: SceneEvidenceGraph;
  intentSpec?: EditingIntentSpec;
  allowSilentGaps?: boolean;
}

function fmtShortRange(startSec: number, endSec: number): string {
  const fmt = (s: number) => {
    const safe = Math.max(0, Math.floor(s));
    return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
  };
  return `${fmt(startSec)}-${fmt(endSec)}`;
}

function collectSceneAllText(sc: DirectorPlanSceneRaw): string {
  const parts: string[] = [];
  if (typeof sc.kicker === 'string') parts.push(sc.kicker);
  if (typeof sc.title === 'string') parts.push(sc.title);
  if (typeof sc.subtitle === 'string') parts.push(sc.subtitle);
  if (typeof sc.unitLabel === 'string') parts.push(sc.unitLabel);
  if (typeof sc.channelName === 'string') parts.push(sc.channelName);
  if (typeof sc.buttonText === 'string') parts.push(sc.buttonText);
  if (sc.extraFields && typeof sc.extraFields === 'object') {
    for (const v of Object.values(sc.extraFields)) {
      if (typeof v === 'string') parts.push(v);
    }
  }
  if (Array.isArray(sc.cards)) {
    sc.cards.forEach((c) => {
      if (c?.title) parts.push(c.title);
      if (c?.description) parts.push(c.description);
    });
  }
  if (Array.isArray(sc.items)) {
    sc.items.forEach((it) => {
      if (it?.title) parts.push(it.title);
      if (it?.value) parts.push(it.value);
    });
  }
  if (sc.chart && typeof sc.chart === 'object') {
    if (typeof sc.chart.source === 'string') parts.push(sc.chart.source);
    if (Array.isArray(sc.chart.labels)) sc.chart.labels.forEach((l) => parts.push(String(l)));
    if (Array.isArray(sc.chart.columns)) sc.chart.columns.forEach((c) => parts.push(String(c)));
    if (Array.isArray(sc.chart.rows)) {
      sc.chart.rows.forEach((row) => {
        if (Array.isArray(row)) row.forEach((cell) => parts.push(String(cell)));
      });
    }
  }
  return parts.join(' ').trim();
}

function collectSceneSemanticText(sc: DirectorPlanSceneRaw): string {
  const parts: string[] = [];
  if (typeof sc.kicker === 'string') parts.push(sc.kicker);
  if (typeof sc.title === 'string') parts.push(sc.title);
  if (typeof sc.subtitle === 'string') parts.push(sc.subtitle);
  if (typeof sc.unitLabel === 'string') parts.push(sc.unitLabel);
  if (typeof sc.channelName === 'string') parts.push(sc.channelName);
  if (typeof sc.buttonText === 'string') parts.push(sc.buttonText);
  if (Array.isArray(sc.cards)) {
    sc.cards.forEach((c) => {
      if (c?.title) parts.push(c.title);
      if (c?.description) parts.push(c.description);
    });
  }
  if (Array.isArray(sc.items)) {
    sc.items.forEach((it) => {
      if (it?.title) parts.push(it.title);
      if (it?.value) parts.push(it.value);
    });
  }
  if (sc.chart && typeof sc.chart === 'object') {
    if (typeof sc.chart.source === 'string') parts.push(sc.chart.source);
    if (Array.isArray(sc.chart.labels)) sc.chart.labels.forEach((l) => parts.push(String(l)));
    if (Array.isArray(sc.chart.columns)) sc.chart.columns.forEach((c) => parts.push(String(c)));
  }
  return parts.join(' ').trim();
}

function isCleanVisibleTextCandidate(value: unknown, maxLen = 120): string {
  const cleaned = safeStr(value, maxLen);
  if (!cleaned) return '';
  if (isSuspiciousBoilerplateText(cleaned) || isRawCameraFileName(cleaned)) return '';
  return cleaned;
}

/**
 * Returns true when a scene has at least one non-empty, non-boilerplate, non-raw-filename
 * visible text field to render on screen.
 */
export function hasVisibleSceneText(sc: DirectorPlanSceneRaw): boolean {
  if (!sc || typeof sc !== 'object') return false;
  const directCandidates: unknown[] = [
    sc.title,
    sc.subtitle,
    sc.kicker,
    sc.unitLabel,
    sc.channelName,
    sc.handle,
    sc.buttonText,
  ];
  for (const val of directCandidates) {
    if (isCleanVisibleTextCandidate(val, 260)) return true;
  }
  if (sc.extraFields && typeof sc.extraFields === 'object') {
    for (const val of Object.values(sc.extraFields)) {
      if (isCleanVisibleTextCandidate(val, 200)) return true;
    }
  }
  if (Array.isArray(sc.cards)) {
    for (const c of sc.cards) {
      if (isCleanVisibleTextCandidate(c?.title, 120) || isCleanVisibleTextCandidate(c?.description, 200)) {
        return true;
      }
    }
  }
  if (Array.isArray(sc.items)) {
    for (const it of sc.items) {
      if (isCleanVisibleTextCandidate(it?.title, 120) || isCleanVisibleTextCandidate(it?.value, 120)) {
        return true;
      }
    }
  }
  if (sc.chart && typeof sc.chart === 'object') {
    if (Array.isArray(sc.chart.labels) && sc.chart.labels.some((l) => Boolean(isCleanVisibleTextCandidate(l, 80)))) {
      return true;
    }
    if (Array.isArray(sc.chart.columns) && sc.chart.columns.some((c) => Boolean(isCleanVisibleTextCandidate(c, 80)))) {
      return true;
    }
    if (Array.isArray(sc.chart.rows) && sc.chart.rows.length > 0) {
      return true;
    }
  }
  return false;
}

function trimToWordBoundary(text: string, maxLen: number): string {
  return trimToCleanBoundary(text, { maxChars: maxLen }).text.replace(/[,:;\-]+$/, '').trim();
}

export const HYBRID_MIN_WINDOW_WORDS = 3;
export const HYBRID_MIN_KEYWORD_OVERLAP = 0.25;

const WINDOW_STOP_WORDS = new Set([
  've', 'ile', 'bir', 'bu', 'da', 'de', 'ki', 'mi', 'mı', 'mu', 'mü', 'ne',
  'için', 'olan', 'gibi', 'çok', 'daha', 'ama', 'fakat', 'ancak', 'veya',
  'the', 'and', 'for', 'with', 'this', 'that', 'are', 'was', 'were', 'from',
]);

export function collectWordsInSceneWindow(
  subtitles: SubtitleSegment[],
  windowStartSec: number,
  windowEndSec: number
): Array<{ text: string; startSec: number; endSec: number }> {
  if (
    !Array.isArray(subtitles) ||
    subtitles.length === 0 ||
    !Number.isFinite(windowStartSec) ||
    !Number.isFinite(windowEndSec) ||
    windowEndSec <= windowStartSec
  ) {
    return [];
  }
  const collected: Array<{ text: string; startSec: number; endSec: number }> = [];
  for (const seg of subtitles) {
    if (!seg || !Array.isArray(seg.words) || seg.words.length === 0) continue;
    if (seg.endSec <= windowStartSec || seg.startSec >= windowEndSec) continue;
    for (const w of seg.words) {
      if (!w || typeof w.text !== 'string') continue;
      const trimmed = w.text.trim();
      if (!trimmed) continue;
      if (w.endSec > windowStartSec && w.startSec < windowEndSec) {
        collected.push({ text: trimmed, startSec: w.startSec, endSec: w.endSec });
      }
    }
  }
  return collected;
}

function extractWindowKeywordTokens(text: string): string[] {
  const matches = (text || '').toLocaleLowerCase('tr-TR').match(/[\p{L}\p{N}]+/gu) ?? [];
  return matches.filter((tok) => tok.length >= 3 && !WINDOW_STOP_WORDS.has(tok));
}

/**
 * Measures keyword overlap ratio (0..1) between a scene overlay text candidate
 * and the scene's own [start, end] transcript window text.
 */
export function computeWindowKeywordOverlap(
  candidateText: string,
  windowText: string
): number {
  const candTokens = extractWindowKeywordTokens(candidateText);
  const winTokens = extractWindowKeywordTokens(windowText);
  if (candTokens.length === 0 || winTokens.length === 0) return 0;

  const winExact = new Set(winTokens);
  const winStems = new Set(winTokens.filter((t) => t.length >= 5).map((t) => t.slice(0, 5)));
  let matched = 0;
  for (const tok of candTokens) {
    if (winExact.has(tok) || (tok.length >= 5 && winStems.has(tok.slice(0, 5)))) {
      matched += 1;
    }
  }
  return matched / candTokens.length;
}

function extractWindowPhraseForKind(
  windowText: string,
  kind: OverlayTextKind,
  maxChars: number
): string {
  const normalized = windowText.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';

  // Prefer the first complete sentence inside the window; otherwise use the clean window text
  const sentenceMatch = normalized.match(/^[^.!?…\n]+[.!?…]/);
  const rawCandidate = (sentenceMatch ? sentenceMatch[0] : normalized).trim();
  return formatOverlayText(rawCandidate, { kind, maxChars });
}

/**
 * Hybrid-mode per-scene transcript window grounding:
 * - Collects ONLY words strictly inside each scene's [start, end] interval.
 * - Leaves overlay text empty when the window has fewer than HYBRID_MIN_WINDOW_WORDS words.
 * - Drops/replaces texts whose keyword overlap with the window falls below HYBRID_MIN_KEYWORD_OVERLAP.
 * - Formats all resulting texts via TextPolicy `formatOverlayText`.
 */
export function applyHybridWindowTextGrounding(
  scenes: Scene[],
  subtitles: SubtitleSegment[]
): Scene[] {
  if (!Array.isArray(scenes) || scenes.length === 0 || !Array.isArray(subtitles) || subtitles.length === 0) {
    return scenes;
  }

  let cursorSec = 0;
  return scenes.map((scene) => {
    const startSec = cursorSec;
    const dur = typeof scene.duration === 'number' && scene.duration > 0 ? scene.duration : 0;
    const endSec = startSec + dur;
    cursorSec = endSec;

    const words = collectWordsInSceneWindow(subtitles, startSec, endSec);
    if (words.length < HYBRID_MIN_WINDOW_WORDS) {
      if (scene.type === 'cards') {
        return {
          ...scene,
          title: '',
          subtitle: '',
          cards: scene.cards.map((c) => ({ ...c, title: '', description: '' })),
        };
      }
      return {
        ...scene,
        title: '',
        subtitle: '',
      };
    }

    const windowText = words.map((w) => w.text).join(' ');
    const isValidGrounded = (candidate: string | undefined): boolean => {
      if (!candidate || !candidate.trim()) return false;
      if (isRawCameraFileName(candidate) || isSuspiciousBoilerplateText(candidate)) return false;
      return computeWindowKeywordOverlap(candidate, windowText) >= HYBRID_MIN_KEYWORD_OVERLAP;
    };

    const nextTitle = isValidGrounded(scene.title)
      ? formatOverlayText(scene.title, { kind: 'title', maxChars: 64 })
      : extractWindowPhraseForKind(windowText, 'title', 64);

    const nextSubtitle = isValidGrounded(scene.subtitle)
      ? formatOverlayText(scene.subtitle, { kind: 'subtitle', maxChars: 120 })
      : extractWindowPhraseForKind(windowText, 'subtitle', 120);

    if (scene.type === 'cards') {
      const nextCards = scene.cards.map((card) => ({
        ...card,
        title: isValidGrounded(card.title)
          ? formatOverlayText(card.title, { kind: 'card', maxChars: 48 })
          : '',
        description: isValidGrounded(card.description)
          ? formatOverlayText(card.description, { kind: 'card', maxChars: 96 })
          : '',
      }));
      return {
        ...scene,
        title: nextTitle,
        subtitle: nextSubtitle,
        cards: nextCards,
      };
    }

    return {
      ...scene,
      title: nextTitle,
      subtitle: nextSubtitle,
    };
  });
}

export function extractShortTranscriptSentence(params: {
  subtitles?: SubtitleSegment[];
  windowStartSec?: number;
  windowEndSec?: number;
  transcriptText?: string;
  maxLen?: number;
}): string {
  const maxLen = params.maxLen ?? 72;
  const pickSentence = (raw: string): string => {
    const cleanRaw = raw.replace(/\s+/g, ' ').trim();
    if (!cleanRaw) return '';
    const clauses = cleanRaw
      .split(/[.!?…\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const clause of clauses) {
      const candidate = trimToWordBoundary(clause, maxLen);
      if (
        candidate.length >= 3 &&
        !isSuspiciousBoilerplateText(candidate) &&
        !isRawCameraFileName(candidate)
      ) {
        return candidate;
      }
    }
    return '';
  };

  if (Array.isArray(params.subtitles) && params.subtitles.length > 0) {
    const hasWindow =
      typeof params.windowStartSec === 'number' &&
      Number.isFinite(params.windowStartSec) &&
      typeof params.windowEndSec === 'number' &&
      Number.isFinite(params.windowEndSec) &&
      params.windowEndSec > params.windowStartSec;
    if (hasWindow) {
      const windowWords = collectWordsInSceneWindow(
        params.subtitles,
        params.windowStartSec!,
        params.windowEndSec!
      );
      if (windowWords.length < HYBRID_MIN_WINDOW_WORDS) {
        return '';
      }
      return pickSentence(windowWords.map((w) => w.text).join(' '));
    }
    const joined = params.subtitles
      .map((s) => (Array.isArray(s.words) ? s.words.map((w) => w.text).join(' ') : ''))
      .join(' ');
    const picked = pickSentence(joined);
    if (picked) return picked;
  }

  if (params.transcriptText) {
    return pickSentence(params.transcriptText);
  }
  return '';
}

export function extractPromptKeyPhrase(userPrompt?: string, maxLen = 60): string {
  const raw = (userPrompt || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const clauses = raw
    .split(/[.!?;\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const lower = clause.toLocaleLowerCase('tr-TR');
    // Skip negative/directive clauses so forbidden words are never echoed back as scene text
    if (/(?:geçmesin|olmasın|kullanma|yasak|hariç|ekleme|koyma|yazma)/.test(lower)) {
      continue;
    }
    const stripped = clause
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/["'“”‘’]+/g, ' ')
      .replace(
        /^(?:lütfen\s+|bana\s+|kısa\s+|hızlı\s+|bir\s+)+(?:video\s+|shorts?\s+|reels?\s+|kurgu\s+)?/i,
        ''
      )
      .replace(
        /\s*(?:hakkında\s+)?(?:video(?:yu)?\s+)?(?:hazırla|oluştur|yap|üret|kurgula)\.?$/i,
        ''
      )
      .replace(/\s+/g, ' ')
      .trim();
    const candidate = trimToWordBoundary(stripped, maxLen);
    if (
      candidate.length >= 2 &&
      !isSuspiciousBoilerplateText(candidate) &&
      !isRawCameraFileName(candidate)
    ) {
      return candidate;
    }
  }
  return '';
}

/**
 * Resolves fallback scene copy using the strict priority order:
 * 1) Short sentence from transcript
 * 2) Key phrase from user prompt
 * 3) Clean scene title (no raw filenames, no boilerplate)
 * Returns null if none of these sources contain usable text.
 */
export function resolveOrderedFallbackText(params: {
  transcriptText?: string;
  subtitles?: SubtitleSegment[];
  windowStartSec?: number;
  windowEndSec?: number;
  userPrompt?: string;
  sceneTitle?: string;
  maxLen?: number;
  allowPromptFallback?: boolean;
}): { text: string; origin: 'transcript' | 'prompt' | 'title' } | null {
  const maxLen = params.maxLen ?? 72;
  const fromTranscript = extractShortTranscriptSentence({
    subtitles: params.subtitles,
    windowStartSec: params.windowStartSec,
    windowEndSec: params.windowEndSec,
    transcriptText: params.transcriptText,
    maxLen,
  });
  if (fromTranscript) {
    return { text: fromTranscript, origin: 'transcript' };
  }

  if (params.allowPromptFallback !== false) {
    const fromPrompt = extractPromptKeyPhrase(params.userPrompt, Math.min(maxLen, 60));
    if (fromPrompt) {
      return { text: fromPrompt, origin: 'prompt' };
    }
  }

  const fromTitle = isCleanVisibleTextCandidate(params.sceneTitle, maxLen);
  if (fromTitle) {
    return { text: trimToWordBoundary(fromTitle, maxLen), origin: 'title' };
  }

  return null;
}

/**
 * Strips any explicit forbidden words from scene overlay copy as a final safety net
 * without modifying user media, durations, scene order, or audio placements.
 */
export function enforceRulebookOnDraft(
  raw: DirectorPlanRaw,
  rulebook?: PromptRulebook
): { draft: DirectorPlanRaw; strippedCount: number } {
  if (!rulebook || rulebook.forbiddenWords.length === 0 || !Array.isArray(raw.scenes)) {
    return { draft: raw, strippedCount: 0 };
  }
  const cleaned = sanitizeObjectForbiddenWordsRecursive(
    raw.scenes,
    rulebook.forbiddenWords,
    rulebook.forbiddenReplacements
  );
  if (cleaned.strippedCount === 0) {
    return { draft: raw, strippedCount: 0 };
  }
  return { draft: { ...raw, scenes: cleaned.value }, strippedCount: cleaned.strippedCount };
}

/**
 * Deterministic end-to-end QA inspection for Kalite Kontrol & Senkron Ajanı:
 * checks empty fields, out-of-range video cuts, duration/subtitle drift,
 * overlapping or glued-from-0:00 audio, content-tag mismatches, and transition variety.
 */
export function auditAssembledProjectPlan(params: AssembledQAAuditParams): QAAuditIssue[] {
  const issues: QAAuditIssue[] = [];
  const legacyIssues = auditDirectorDraftPlan({
    raw: params.raw,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    totalAudioSec: params.totalAudioSec,
    userPrompt: params.userPrompt,
    allowSilentGaps: params.allowSilentGaps,
  });

  for (const msg of legacyIssues) {
    const lower = msg.toLocaleLowerCase('tr-TR');
    const sceneMatch = /sahne\s+(\d+)/i.exec(msg);
    const sceneIndex = sceneMatch ? Number.parseInt(sceneMatch[1], 10) - 1 : undefined;
    let category: QAAuditIssue['category'] = 'copy_quality';
    let severity: QAAuditIssue['severity'] = 'medium';
    let isCritical = false;

    if (
      lower.includes('sahne dizisi boş') ||
      lower.includes('extrafields') ||
      lower.includes('cards') ||
      lower.includes('items') ||
      lower.includes('boş kalmış') ||
      lower.includes('görünür metin yok') ||
      lower.includes('geçerli bir nesne değil')
    ) {
      category = 'empty_field';
      severity = 'high';
      isCritical = true;
    } else if (
      lower.includes('yerleştirilmemiş') ||
      lower.includes('medya sahnesi seçilmiş') ||
      lower.includes('yuva istiyor')
    ) {
      category = 'media_mismatch';
      severity = 'high';
      isCritical = true;
    } else if (lower.includes('konuşmaların kesilmemesi') || lower.includes('kısa kalmış')) {
      category = 'duration_sync';
      severity = 'high';
      isCritical = true;
    } else if (lower.includes('neredeyse aynı süre') || lower.includes('süre')) {
      category = 'duration_sync';
      severity = 'low';
      isCritical = false;
    } else if (lower.includes('geçiş')) {
      category = 'transition';
      severity = 'low';
      isCritical = false;
    } else if (lower.includes('kalıp/örnek') || lower.includes('ham dosya')) {
      category = 'copy_quality';
      severity = 'medium';
      isCritical = false;
    }
    issues.push({
      category,
      severity,
      isCritical,
      sceneIndex,
      message: msg,
    });
  }

  const rawScenes = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];
  const matchVisual = buildVisualMediaMatcher(params.visualItems, params.mediaNotes);
  let totalPlannedDur = 0;
  const usedVideoRanges: Array<{ mediaId: string; start: number; end: number; sceneIdx: number; name: string }> = [];
  const allPlanTextParts: string[] = [];

  rawScenes.forEach((sc, idx) => {
    if (!sc || typeof sc !== 'object') return;
    const rawType = sc.type as SceneType;
    const dur = clampDuration(sc.duration, computeSmartFallbackDuration(sc, rawType));
    const sceneStart = totalPlannedDur;
    const sceneEnd = sceneStart + dur;
    const timeRangeLabel = fmtShortRange(sceneStart, sceneEnd);
    totalPlannedDur += dur;

    const sceneText = collectSceneAllText(sc);
    if (sceneText) allPlanTextParts.push(sceneText);

    // Consecutive identical template check (skip only when manually locked by user)
    if (idx > 0) {
      const prevSc = rawScenes[idx - 1];
      if (
        prevSc &&
        prevSc.type === sc.type &&
        Number(prevSc.templateId) === Number(sc.templateId) &&
        !(sc.manualTemplateLocked && prevSc.manualTemplateLocked)
      ) {
        issues.push({
          category: 'transition',
          severity: 'high',
          isCritical: true,
          sceneIndex: idx,
          timeRangeLabel,
          message: `Sahne ${idx} ve Sahne ${idx + 1} art arda aynı şablonu (${sc.type}#${sc.templateId}) kullanıyor.`,
          fixInstruction: `Sahne ${idx + 1} için aynı türde farklı ve daha az kullanılan bir templateId seç.`,
        });
      }
    }

    // Forbidden words from PromptRulebook
    if (params.rulebook && params.rulebook.forbiddenWords.length > 0 && sceneText) {
      const lowerSceneText = sceneText.toLocaleLowerCase('tr-TR');
      for (const fw of params.rulebook.forbiddenWords) {
        if (lowerSceneText.includes(fw.toLocaleLowerCase('tr-TR'))) {
          issues.push({
            category: 'prompt_missing',
            severity: 'high',
            sceneIndex: idx,
            timeRangeLabel,
            message: `Sahne ${idx + 1} içinde kullanıcının yasakladığı "${fw}" kelimesi/ifadesi geçiyor.`,
            fixInstruction: `Sahne ${idx + 1} metinlerinden "${fw}" ifadesini çıkar ve doğal Türkçe karşılıkla değiştir.`,
          });
        }
      }
    }

    // Skip visuals rule violation
    if (params.rulebook?.skipAllVisuals && rawType === 'media') {
      issues.push({
        category: 'prompt_missing',
        severity: 'high',
        sceneIndex: idx,
        timeRangeLabel,
        message: `Kullanıcı görsel/medya kullanılmamasını istedi ancak Sahne ${idx + 1} medya sahnesi.`,
        fixInstruction: `Sahne ${idx + 1} türünü "title", "cards", "list" veya "stat" olarak değiştir.`,
      });
    }

    // Check video cut boundaries & duplicate clip reuse (up to 1-hour videos)
    if (rawType === 'media' && Array.isArray(sc.mediaSlots)) {
      sc.mediaSlots.forEach((slot, si) => {
        if (!slot) return;
        const visual = matchVisual(slot.mediaId, slot.fileName);
        if (!visual || visual.kind !== 'video') return;
        const offset =
          typeof slot.startOffset === 'number' && Number.isFinite(slot.startOffset)
            ? slot.startOffset
            : 0;
        if (offset < 0) {
          issues.push({
            category: 'media_mismatch',
            severity: 'high',
            sceneIndex: idx,
            timeRangeLabel,
            message: `Sahne ${idx + 1} Medya ${si + 1}: "${visual.name}" için negatif startOffset (${offset.toFixed(1)}s) verilmiş.`,
            fixInstruction: 'startOffset değerini 0 veya geçerli pozitif saniyeye çek.',
          });
        } else if (visual.duration && visual.duration > 0.5) {
          if (offset >= visual.duration - 0.3) {
            issues.push({
              category: 'duration_sync',
              severity: 'high',
              sceneIndex: idx,
              timeRangeLabel,
              message: `Sahne ${idx + 1} Medya ${si + 1}: "${visual.name}" (${visual.duration.toFixed(1)}s) için startOffset (${offset.toFixed(1)}s) video süresini aşıyor.`,
              fixInstruction: 'Geçerli bir kesit başlangıç saniyesi kullan.',
            });
          } else if (offset + dur > visual.duration + 1.5 && visual.duration >= 3) {
            issues.push({
              category: 'duration_sync',
              severity: 'medium',
              sceneIndex: idx,
              timeRangeLabel,
              message: `Sahne ${idx + 1}: "${visual.name}" videosunda ${offset.toFixed(1)}s’den başlayan ${dur.toFixed(1)}s kesit video bitimini (${visual.duration.toFixed(1)}s) aşıyor.`,
              fixInstruction: 'startOffset değerini öne al veya sahne süresini kısalt.',
            });
          }
        }

        // Check duplicate / near-duplicate video slice reuse
        const end = offset + dur;
        const dup = usedVideoRanges.find((r) => {
          if (r.mediaId !== visual.id) return false;
          const overlap = Math.max(0, Math.min(r.end, end) - Math.max(r.start, offset));
          return overlap / Math.max(0.5, Math.min(r.end - r.start, dur)) >= 0.55;
        });
        if (dup) {
          issues.push({
            category: 'media_mismatch',
            severity: 'medium',
            sceneIndex: idx,
            timeRangeLabel,
            message: `Sahne ${idx + 1}, Sahne ${dup.sceneIdx + 1} ile aynı video kesitini ("${visual.name}" ${offset.toFixed(1)}s) tekrar ediyor.`,
            fixInstruction: 'Farklı bir içerik kartından kesit veya tamamlayıcı şablon kullan.',
          });
        } else {
          usedVideoRanges.push({ mediaId: visual.id, start: offset, end, sceneIdx: idx, name: visual.name });
        }
      });
    }

    // Check visible text on EVERY scene (including media scenes)
    const hasExistingEmptyTextIssue = issues.some(
      (it) =>
        it.category === 'empty_field' &&
        it.sceneIndex === idx &&
        it.message.toLocaleLowerCase('tr-TR').includes('görünür metin yok')
    );
    if (!hasVisibleSceneText(sc) && !hasExistingEmptyTextIssue) {
      issues.push({
        category: 'empty_field',
        severity: 'high',
        isCritical: true,
        sceneIndex: idx,
        timeRangeLabel,
        message: `Sahne ${idx + 1} (${rawType}): Görünür metin yok — sahne boş kalmış.`,
        fixInstruction: 'Transkriptten kısa bir cümle, istemden bir anahtar ifade veya sahne başlığı ekle; hiçbiri yoksa sahneyi atla.',
      });
    } else if (rawType !== 'media' && !safeStr(sc.title, 120)) {
      issues.push({
        category: 'empty_field',
        severity: 'high',
        isCritical: true,
        sceneIndex: idx,
        timeRangeLabel,
        message: `Sahne ${idx + 1} (${rawType}): Başlık alanı boş kalmış.`,
        fixInstruction: 'Dikkat çekici, kısa ve doğal Türkçe bir başlık ekle.',
      });
    }
  });

  // Check required words from PromptRulebook across the full plan
  if (params.rulebook && params.rulebook.requiredWords.length > 0 && allPlanTextParts.length > 0) {
    const joinedLower = allPlanTextParts.join(' ').toLocaleLowerCase('tr-TR');
    for (const rw of params.rulebook.requiredWords) {
      if (!joinedLower.includes(rw.toLocaleLowerCase('tr-TR'))) {
        issues.push({
          category: 'prompt_missing',
          severity: 'high',
          message: `Kullanıcının zorunlu istediği "${rw}" ifadesi planda hiç geçmiyor.`,
          fixInstruction: `Uygun sahnenin başlık veya alt başlığına "${rw}" ifadesini doğal şekilde ekle.`,
        });
      }
    }
  }

  // Check explicit target duration deviation
  if (params.rulebook?.targetDurationSec && params.rulebook.targetDurationSec > 0 && totalPlannedDur > 0) {
    const target = params.rulebook.targetDurationSec;
    if (Math.abs(totalPlannedDur - target) > Math.max(4, target * 0.22)) {
      issues.push({
        category: 'duration_sync',
        severity: 'medium',
        message: `Toplam sahne süresi (${totalPlannedDur.toFixed(1)} sn), istenen hedef süreden (${target.toFixed(1)} sn) fazla sapıyor.`,
        fixInstruction: `Sahne sürelerini toplam ~${target.toFixed(1)} sn olacak şekilde dengeli ayarla.`,
      });
    }
  }

  // Smart Audio Continuity Protection:
  // - True overlaps between two speech clips are ALWAYS critical.
  // - Do NOT break contiguous continuation narration or rapid montage edits requested by the user.
  // - ONLY flag 0:00-glued stacking if NOT fast-tempo AND all clips pack >=92% of total video gapless from 0:00.
  const hasFastTempoIntent =
    params.rulebook?.tempo === 'fast' ||
    /(?:hızlı|kesintisiz|tempolu|durmadan|peş\s*peşe|ard\s*arda|arka\s*arkaya|hızlı\s*montaj|shorts\s*hızlı)/i.test(
      params.userPrompt || ''
    );
  const placements = Array.isArray(params.raw?.audioPlacements)
    ? params.raw.audioPlacements
    : [];
  if (placements.length >= 2 && params.speechClips && params.speechClips.length >= 2) {
    const resolved = placements
      .map((p) => {
        const clip = params.speechClips!.find(
          (c) => (p.clipId && c.id === p.clipId) || (p.mediaId && c.mediaId === p.mediaId)
        );
        return clip
          ? {
              name: clip.name,
              start: Number(p.timelineStartSec) || 0,
              end: (Number(p.timelineStartSec) || 0) + clip.durationSec,
            }
          : null;
      })
      .filter((x): x is { name: string; start: number; end: number } => Boolean(x))
      .sort((a, b) => a.start - b.start);

    let hasGap = false;
    let totalSpeechSpan = 0;
    for (let i = 0; i < resolved.length; i++) {
      totalSpeechSpan += Math.max(0, resolved[i].end - resolved[i].start);
      if (i === 0) continue;
      const prev = resolved[i - 1];
      const curr = resolved[i];
      if (curr.start < prev.end - 0.15) {
        issues.push({
          category: 'duration_sync',
          severity: 'high',
          isCritical: true,
          timeRangeLabel: fmtShortRange(curr.start, prev.end),
          message: `İki konuşma sesi üst üste biniyor: "${prev.name}" (${prev.end.toFixed(1)}s) bitmeden "${curr.name}" (${curr.start.toFixed(1)}s) başlıyor.`,
          fixInstruction: `"${curr.name}" klibinin timelineStartSec değerini en az ${(prev.end + 0.35).toFixed(1)}s yap.`,
        });
      } else if (curr.start - prev.end >= 0.45) {
        hasGap = true;
      }
    }

    const hasGameplayVideo = params.visualItems.some((v) => v.kind === 'video');
    const lastEnd = resolved[resolved.length - 1]?.end ?? 0;
    const fillRatio = totalPlannedDur > 0 ? totalSpeechSpan / totalPlannedDur : 0;
    if (
      !hasFastTempoIntent &&
      hasGameplayVideo &&
      !hasGap &&
      resolved[0]?.start <= 0.1 &&
      fillRatio >= 0.92 &&
      totalPlannedDur <= lastEnd + 0.8
    ) {
      issues.push({
        category: 'duration_sync',
        severity: 'high',
        isCritical: true,
        timeRangeLabel: fmtShortRange(0, lastEnd),
        message: 'Tüm konuşma sesleri 0:00’dan itibaren hiç nefes/oynanış boşluğu bırakmadan tüm videoyu tek blok gibi dolduruyor.',
        fixInstruction: 'Açılış kancası ve konu geçişlerine kısa nefes/oynanış boşluğu (0.5–1.5 sn) bırak; bitişik devam cümlelerini bozma.',
      });
    }
  }

  // Check audioPlacement end time against total scene duration
  if (placements.length > 0 && params.speechClips && params.speechClips.length > 0) {
    let maxPlacedEnd = 0;
    for (const p of placements) {
      const clip = params.speechClips.find(
        (c) => (p.clipId && c.id === p.clipId) || (p.mediaId && c.mediaId === p.mediaId)
      );
      if (clip && Number.isFinite(Number(p.timelineStartSec))) {
        maxPlacedEnd = Math.max(maxPlacedEnd, Number(p.timelineStartSec) + clip.durationSec);
      }
    }
    if (maxPlacedEnd > totalPlannedDur + 1.0) {
      issues.push({
        category: 'subtitle_sync',
        severity: 'high',
        isCritical: true,
        timeRangeLabel: fmtShortRange(totalPlannedDur, maxPlacedEnd),
        message: `Yerleştirilen konuşma sesi ${maxPlacedEnd.toFixed(1)} sn’de bitiyor ancak toplam sahne süresi ${totalPlannedDur.toFixed(1)} sn.`,
        fixInstruction: `Sahnelerin toplam süresini en az ${maxPlacedEnd.toFixed(1)} sn seviyesine çıkar.`,
      });
    }
  }

  // Check unreadable oversized subtitle lines (minor advisory only — handled automatically by subtitle style)
  if (params.subtitles && params.subtitles.length > 0) {
    const maxChars = params.format === '9:16' ? 36 : 56;
    const maxWords = params.format === '9:16' ? 6 : 9;
    let oversizedCount = 0;
    let firstOversizedLabel = '';
    for (const seg of params.subtitles) {
      const lineText = seg.words.map((w) => w.text).join(' ');
      if (lineText.length > maxChars || seg.words.length > maxWords) {
        oversizedCount += 1;
        if (!firstOversizedLabel) firstOversizedLabel = fmtShortRange(seg.startSec, seg.endSec);
      }
    }
    if (oversizedCount > 0) {
      issues.push({
        category: 'subtitle_sync',
        severity: 'low',
        isCritical: false,
        timeRangeLabel: firstOversizedLabel,
        message: `${oversizedCount} altyazı satırı ${params.format === '9:16' ? 'mobil 9:16' : 'YouTube 16:9'} ekran için biraz uzun görünüyor.`,
        fixInstruction: 'recommendedSubtitleWordsPerLine değerini 3-4 olarak tut.',
      });
    }
  }

  // Subtitle drift beyond total video timeline
  if (params.subtitleEndSec > 0 && totalPlannedDur > 0 && params.subtitleEndSec > totalPlannedDur + 1.5) {
    issues.push({
      category: 'subtitle_sync',
      severity: 'high',
      isCritical: true,
      timeRangeLabel: fmtShortRange(totalPlannedDur, params.subtitleEndSec),
      message: `Altyazılar ${params.subtitleEndSec.toFixed(1)} sn sürüyor ancak toplam sahne süresi ${totalPlannedDur.toFixed(1)} sn.`,
      fixInstruction: `Altyazıların kesilmemesi için sahne sürelerini toplam ~${params.subtitleEndSec.toFixed(1)} sn yap.`,
    });
  }

  // Mid-word / mid-sentence scene cut detection & subtitle-across-scene overflow detection
  if (params.subtitles && params.subtitles.length > 0 && rawScenes.length >= 2) {
    const boundaryViolations = findSceneSpeechBoundaryViolations(
      rawScenes,
      params.subtitles,
      params.speechClips ?? []
    );
    for (const v of boundaryViolations.slice(0, 4)) {
      issues.push({
        category: 'subtitle_sync',
        severity: 'high',
        isCritical: true,
        sceneIndex: v.boundaryIndex,
        timeRangeLabel: fmtShortRange(Math.max(0, v.boundarySec - 0.8), v.boundarySec + 0.8),
        message:
          v.kind === 'mid_word'
            ? `Sahne ${v.boundaryIndex + 1} geçişi (${v.boundarySec.toFixed(2)}s) "${v.wordText || 'kelime'}" kelimesinin ortasından kesiyor.`
            : `Sahne ${v.boundaryIndex + 1} geçişi (${v.boundarySec.toFixed(2)}s) konuşma cümlesinin ortasında yer alıyor.`,
        fixInstruction: `Sahne ${v.boundaryIndex + 1} süresini cümle/segment bitişine hizala.`,
      });
    }

    const overflows = findSubtitleSceneOverflowIssues(rawScenes, params.subtitles);
    for (const ov of overflows.slice(0, 4)) {
      issues.push({
        category: 'subtitle_sync',
        severity: 'high',
        isCritical: true,
        sceneIndex: ov.sceneIndex,
        timeRangeLabel: fmtShortRange(ov.segStartSec, ov.segEndSec),
        message: `Altyazı satırı (${ov.segStartSec.toFixed(2)}–${ov.segEndSec.toFixed(2)}s) Sahne ${ov.sceneIndex + 1} sınırını ([${ov.sceneStartSec.toFixed(2)}–${ov.sceneEndSec.toFixed(2)}s]) aşıyor.`,
        fixInstruction: 'Sahne kesimlerini cümle sonuna hizala veya altyazıyı sahne sınırında temiz böl.',
      });
    }
  }

  // Horizontal (16:9 / normal) pacing & scene-count checks (Shorts keeps ~2.4s dynamic cadence)
  const isHorizontal = (params.format ?? params.rulebook?.detectedFormatHint ?? '16:9') !== '9:16';
  if (isHorizontal && rawScenes.length >= 4 && totalPlannedDur > 0) {
    const pacing = getFormatPacingProfile(params.format ?? '16:9', undefined, params.rulebook?.tempo);
    const standaloneShortIds = getStandaloneShortSpeechClipSet(
      rawScenes,
      params.speechClips,
      pacing.minSceneSec
    );
    const shortBodyScenes: number[] = [];
    const tinyBodyScenes: number[] = [];

    rawScenes.forEach((sc, idx) => {
      if (idx === 0 && sc.type === 'title') return;
      if (sc.type === 'cta') return;
      const cid = getSingleBoundSpeechClipId(sc);
      if (typeof cid === 'string' && standaloneShortIds.has(cid)) return;
      const dur = clampDuration(sc.duration, computeSmartFallbackDuration(sc, sc.type as SceneType));
      if (dur < 4.2) tinyBodyScenes.push(idx);
      if (dur < 5.0) shortBodyScenes.push(idx);
    });

    const avgSceneDur = totalPlannedDur / rawScenes.length;
    const estTargetForBounds =
      params.rulebook?.targetDurationSec && params.rulebook.targetDurationSec > 0
        ? Math.max(totalPlannedDur, params.rulebook.targetDurationSec)
        : totalPlannedDur;
    const bounds = computeTargetSceneCountBounds({
      targetDurationSec: estTargetForBounds,
      format: params.format ?? '16:9',
      tempo: params.rulebook?.tempo,
      speechClipCount: params.speechClips?.length ?? 0,
    });

    if (
      tinyBodyScenes.length >= 1 ||
      shortBodyScenes.length >= 2 ||
      (rawScenes.length >= 5 && avgSceneDur < 4.8)
    ) {
      const sampleIdx = tinyBodyScenes[0] ?? shortBodyScenes[0] ?? 1;
      issues.push({
        category: 'duration_sync',
        severity: 'high',
        isCritical: true,
        sceneIndex: sampleIdx,
        message: `Yatay videoda aşırı kısa sahne yığılması var (${Math.max(shortBodyScenes.length, tinyBodyScenes.length)} kısa sahne, ortalama ${avgSceneDur.toFixed(1)} sn).`,
        fixInstruction:
          'Kısa klipleri komşu uygun sahnelerle birleştirerek yatay sahneleri 5.2–6.0 sn bandında dengele; cümle/kelime ortasından kesme.',
      });
    }

    if (rawScenes.length > bounds.maxScenes) {
      issues.push({
        category: 'duration_sync',
        severity: 'high',
        isCritical: true,
        message: `Yatay videoda hedef sahne sayısı taşması var (${rawScenes.length} sahne üretildi, hedef en fazla ~${bounds.maxScenes} sahne).`,
        fixInstruction: `Bitişik kısa görsel veya aynı konuşma alt-sahnelerini birleştirerek sahne sayısını ~${bounds.targetScenes}–${bounds.maxScenes} aralığına indir.`,
      });
    }
  }

  // Video-wide template usage ceiling check: no template may exceed ceil(sceneCount * 0.10) (min 1)
  if (rawScenes.length >= 2) {
    const maxAllowed = getMaxTemplateUsageForSceneCount(rawScenes.length);
    const occurrences = new Map<string, { type: string; tplId: number; indices: number[]; unlockedIndices: number[] }>();
    rawScenes.forEach((sc, idx) => {
      if (!sc || typeof sc !== 'object') return;
      const t = typeof sc.type === 'string' ? sc.type : '';
      const tid = Number(sc.templateId);
      if (!VALID_SCENE_TYPES.includes(t as SceneType) || !Number.isFinite(tid) || tid <= 0) return;
      const key = `${t}:${Math.round(tid)}`;
      let entry = occurrences.get(key);
      if (!entry) {
        entry = { type: t, tplId: Math.round(tid), indices: [], unlockedIndices: [] };
        occurrences.set(key, entry);
      }
      entry.indices.push(idx);
      if (!sc.manualTemplateLocked) {
        entry.unlockedIndices.push(idx);
      }
    });

    for (const entry of occurrences.values()) {
      if (entry.indices.length > maxAllowed && entry.unlockedIndices.length > 0) {
        const offendingIdx = entry.unlockedIndices[entry.unlockedIndices.length - 1];
        issues.push({
          category: 'transition',
          severity: 'high',
          isCritical: true,
          sceneIndex: offendingIdx,
          message: `${entry.type}#${entry.tplId} şablonu video genelinde ${entry.indices.length} kez tekrarlanmış (%10 sınırı: en fazla ${maxAllowed} kullanım).`,
          fixInstruction: `${entry.type}#${entry.tplId} tekrarlarını aynı kategorideki en az kullanılan uyumlu şablonlarla değiştir; manuel seçili şablonlara dokunma.`,
        });
      }
    }
  }

  // 6 Human-Eye Quality Rules (deadlock-free):
  // (1) Audio-visual mismatch + stat without real numbers, (2) Weak opening first 2.5s,
  // (3) Visual smothering on high-motion media, (4) Unreadable text density vs duration,
  // (5) 3+ consecutive monotonous energy/layout scenes, (6) EditingIntentSpec / prompt-leak violation.
  if (rawScenes.length > 0) {
    let auditCursorSec = 0;
    let consecutiveSamePattern = 1;
    let prevPatternSig = '';
    const openingScene = rawScenes[0];
    const openingDur = clampDuration(openingScene?.duration, computeSmartFallbackDuration(openingScene, openingScene?.type as SceneType));
    const openingEv = resolveEvidenceNodeForScene(params.evidenceGraph, openingScene, 0, openingDur);
    const hasHighEnergyAlternative = Boolean(
      params.evidenceGraph?.nodes.some((n) => n.speechEnergy >= 0.72 || n.motionLevel === 'high') ||
        params.virtualClips.some((vc) => vc.energyLevel === 'high' || (vc.energyScore ?? 0) >= 0.7)
    );
    const openingTitle = safeStr(openingScene?.title, 120) || '';
    const isWeakOpening =
      Boolean(openingScene) &&
      ((openingScene.type === 'media' && openingDur >= 3.2 && !openingTitle && !openingScene.kicker) ||
        (openingEv &&
          openingEv.speechEnergy < 0.34 &&
          openingEv.motionLevel === 'low' &&
          hasHighEnergyAlternative &&
          openingScene.type === 'media' &&
          !openingTitle));

    if (isWeakOpening) {
      issues.push({
        category: 'copy_quality',
        severity: 'high',
        isCritical: true,
        sceneIndex: 0,
        timeRangeLabel: fmtShortRange(0, Math.min(2.5, openingDur)),
        message: 'İlk 2.5 sn açılış kancası zayıf veya düşük enerjili — izleyici hemen atlayabilir.',
        fixInstruction: 'İlk sahneye yüksek enerjili kesit veya kısa, merak uyandıran açılış başlığı ekle.',
      });
    }

    for (let i = 0; i < rawScenes.length; i++) {
      const sc = rawScenes[i];
      const dur = clampDuration(sc?.duration, computeSmartFallbackDuration(sc, sc?.type as SceneType));
      const scStart = auditCursorSec;
      const scEnd = auditCursorSec + dur;
      auditCursorSec = scEnd;
      const rangeLbl = fmtShortRange(scStart, scEnd);

      const ev = resolveEvidenceNodeForScene(params.evidenceGraph, sc, scStart, scEnd);
      const sceneType = (sc?.type || 'title') as SceneType;
      const tid = Math.round(Number(sc?.templateId) || 1);

      // Rule 1b: Forbid `stat` scenes with ZERO real numbers in evidence or scene text
      if (sceneType === 'stat') {
        const sceneNumCount =
          extractGroundedNumbersFromText(collectSceneAllText(sc)).length +
          (typeof sc.value === 'number' && Number.isFinite(sc.value) ? 1 : 0);
        const evHasNums = isStatAllowedByEvidence(ev?.extractedNumbers);
        if (!evHasNums && sceneNumCount === 0) {
          issues.push({
            category: 'media_mismatch',
            severity: 'high',
            isCritical: true,
            sceneIndex: i,
            timeRangeLabel: rangeLbl,
            message: `Sahne ${i + 1}: Gerçek konuşma/kanıt verisinde sayı olmadan istatistik (stat) kartı kullanılmış.`,
            fixInstruction: 'Gerçek sayısal veri yoksa `cards` veya `list` şablonuna dönüştür; sayı uydurma.',
          });
        }
      }

      // Rule 3: Visual smothering — high-motion footage covered by heavy opaque box template
      if (
        sceneType === 'media' &&
        !sc.manualTemplateLocked &&
        (ev?.motionLevel === 'high' || sc.isSilentGameplay) &&
        HEAVY_BOX_MEDIA_TEMPLATES.has(tid)
      ) {
        issues.push({
          category: 'media_mismatch',
          severity: 'medium',
          isCritical: false,
          sceneIndex: i,
          timeRangeLabel: rangeLbl,
          message: `Sahne ${i + 1}: Hareketli video görüntüsü ağır kutulu #${tid} şablonuyla boğuluyor.`,
          fixInstruction: 'Görüntüyü kapatmayan sade #1, #12 veya #11 medya şablonu kullan.',
        });
      }

      // Rule 4: Unreadable text density — too many words crammed into a short scene
      const visibleWords = collectSceneAllText(sc)
        .split(/\s+/)
        .filter((w) => w.length > 0);
      const maxReadableWords = Math.max(9, Math.round(dur * 4.0));
      if (visibleWords.length > maxReadableWords && dur < 5.5) {
        issues.push({
          category: 'copy_quality',
          severity: 'medium',
          isCritical: false,
          sceneIndex: i,
          timeRangeLabel: rangeLbl,
          message: `Sahne ${i + 1} (${dur.toFixed(1)}s) üzerinde ${visibleWords.length} kelime var — kısa sahne için okunması zor yoğunluk.`,
          fixInstruction: `Ekrandaki yazıyı kelime bütünlüğünü bozmadan en fazla ${maxReadableWords} kelimeye sadeleştir.`,
        });
      }

      // Rule 5: Monotony — 3+ consecutive scenes with identical type + layout + energy
      const energyBucket = sc.isSilentGameplay ? 'high' : ev?.motionLevel ?? 'medium';
      const patternSig = `${sceneType}:${sc.layout || 'framed'}:${energyBucket}`;
      if (patternSig === prevPatternSig) {
        consecutiveSamePattern += 1;
        if (consecutiveSamePattern === 3) {
          issues.push({
            category: 'transition',
            severity: 'low',
            isCritical: false,
            sceneIndex: i,
            timeRangeLabel: rangeLbl,
            message: `Sahne ${i - 1}–${i + 1}: 3 ardışık sahnede aynı enerji ve yerleşim (${sceneType}) monotonluk oluşturuyor.`,
            fixInstruction: 'Aradaki sahnede farklı yerleşim, kart/liste veya enerjik geçiş ile görsel ritmi tazele.',
          });
        }
      } else {
        consecutiveSamePattern = 1;
        prevPatternSig = patternSig;
      }

      // Rule 6: Prompt leak or EditingIntentSpec mustExclude check
      const titleSub = [sc.title, sc.subtitle, sc.kicker].filter(Boolean).join(' ');
      if (
        titleSub &&
        params.userPrompt &&
        isPromptCommandOrLeak(titleSub, params.userPrompt, {
          transcriptText: ev?.transcriptText,
          allowedRequiredWords: params.rulebook?.requiredWords,
        })
      ) {
        issues.push({
          category: 'prompt_missing',
          severity: 'high',
          isCritical: true,
          sceneIndex: i,
          timeRangeLabel: rangeLbl,
          message: `Sahne ${i + 1} metnine kullanıcının teknik prompt yönergesi sızmış.`,
          fixInstruction: 'Teknik yönerge cümlesini temizleyip yalnızca video içeriğinden doğal Türkçe başlık üret.',
        });
      }
      if (params.intentSpec && params.intentSpec.mustExclude.length > 0 && titleSub) {
        const lowerTitleSub = titleSub.toLocaleLowerCase('tr-TR');
        const hitExclude = params.intentSpec.mustExclude.find((ex) =>
          ex && lowerTitleSub.includes(ex.toLocaleLowerCase('tr-TR'))
        );
        if (hitExclude) {
          issues.push({
            category: 'prompt_missing',
            severity: 'high',
            isCritical: true,
            sceneIndex: i,
            timeRangeLabel: rangeLbl,
            message: `Sahne ${i + 1}: EditingIntentSpec mustExclude kuralı ("${hitExclude}") ihlal ediliyor.`,
            fixInstruction: `"${hitExclude}" öğesini sahneden çıkar.`,
          });
        }
      }
    }
  }

  // Normalize isCritical across all deterministic issues
  const normalized = issues.map((issue) => ({
    ...issue,
    isCritical:
      typeof issue.isCritical === 'boolean'
        ? issue.isCritical
        : issue.severity === 'high',
  }));

  // Put critical issues first so repairers focus on real blocking bugs
  normalized.sort((a, b) => Number(Boolean(b.isCritical)) - Number(Boolean(a.isCritical)));
  return normalized.slice(0, 14);
}

/**
 * Classifies whether any QA issue (deterministic or AI-reported) is truly critical/blocking
 * vs a minor/subjective polish remark that must NOT trigger a full plan rewrite.
 */
export function isIssueCriticalBlocking(issue: QAAuditIssue): boolean {
  if (typeof issue.isCritical === 'boolean') return issue.isCritical;
  if (issue.severity === 'high') return true;
  if (issue.category === 'transition' || issue.category === 'copy_quality') {
    return false;
  }
  const lower = `${issue.message} ${issue.fixInstruction || ''}`.toLocaleLowerCase('tr-TR');
  return (
    lower.includes('0:00') ||
    lower.includes('uyuşm') ||
    lower.includes('boş') ||
    lower.includes('siyah') ||
    lower.includes('yasak') ||
    lower.includes('zorunlu') ||
    lower.includes('altyazı kay')
  );
}

/**
 * Scores a draft plan on a 0-100 scale based on critical/minor issue counts and structural completeness.
 * Used to always preserve the highest-quality plan seen so far across QA rounds.
 */
export function scoreDirectorPlan(params: {
  raw: DirectorPlanRaw | null | undefined;
  issues: QAAuditIssue[];
}): { qualityScore: number; criticalCount: number; minorCount: number } {
  const scenes = Array.isArray(params.raw?.scenes) ? params.raw!.scenes! : [];
  if (scenes.length === 0) {
    return { qualityScore: 0, criticalCount: Math.max(1, params.issues.length), minorCount: 0 };
  }

  let criticalCount = 0;
  let minorCount = 0;
  for (const it of params.issues) {
    if (isIssueCriticalBlocking(it)) {
      criticalCount += 1;
    } else {
      minorCount += 1;
    }
  }

  let score = 100 - criticalCount * 22 - minorCount * 4;
  if (scenes.length < 3) score -= 8;
  return {
    qualityScore: Math.max(0, Math.min(100, score)),
    criticalCount,
    minorCount,
  };
}

export function enforceVideoWideTemplateDiversity(params: {
  scenes: DirectorPlanSceneRaw[];
  format?: VideoFormat;
  videoStyle?: DirectorVideoStyle;
  seed?: number;
  visualItems?: MediaItem[];
  availableVisualCount?: number;
  globalContextText?: string;
}): { scenes: DirectorPlanSceneRaw[]; replacedCount: number; maxAllowedPerTemplate: number } {
  const totalScenes = params.scenes.length;
  const maxAllowedPerTemplate = getMaxTemplateUsageForSceneCount(totalScenes);
  if (totalScenes <= 1) {
    return {
      scenes: params.scenes.map((s) => ({ ...s })),
      replacedCount: 0,
      maxAllowedPerTemplate,
    };
  }

  const nextScenes = params.scenes.map((s) => ({ ...s }));
  const tracker = createTemplateVarietyTracker(params.seed ?? totalScenes * 97 + 17);
  const isShort = params.format === '9:16' || params.videoStyle === 'shorts_fast';
  const style: DirectorVideoStyle = params.videoStyle ?? (isShort ? 'shorts_fast' : 'energetic_youtube');
  const visualById = new Map<string, MediaItem>((params.visualItems ?? []).map((v) => [v.id, v]));

  // Pre-seed tracker with user-locked templates so we NEVER alter manual user choices
  for (const sc of nextScenes) {
    if (!sc.manualTemplateLocked) continue;
    const sType = sc.type as SceneType;
    const tid = Math.round(Number(sc.templateId) || 0);
    if (VALID_SCENE_TYPES.includes(sType) && tid > 0) {
      tracker.recordUsage(sType, tid, 1);
    }
  }

  let replacedCount = 0;
  for (let i = 0; i < nextScenes.length; i++) {
    const sc = nextScenes[i];
    if (sc.manualTemplateLocked) continue;
    const sType = (VALID_SCENE_TYPES.includes(sc.type as SceneType) ? sc.type : 'title') as SceneType;
    const rawTid = Math.round(Number(sc.templateId) || 1);
    const catalogIds = TEMPLATE_CATALOG[sType].map((m) => m.id);
    const currValid = catalogIds.includes(rawTid);
    const currTid = currValid ? rawTid : CLASSIC_FALLBACK_TEMPLATE[sType];
    const sceneText = collectSceneSemanticText(sc);

    const hasLandscapeAssigned =
      sType === 'media' &&
      Array.isArray(sc.mediaSlots) &&
      sc.mediaSlots.some((slot) => {
        const item = slot?.mediaId ? visualById.get(slot.mediaId) : undefined;
        return isLandscapeMediaItem(item);
      });

    const availableVisualCount =
      typeof params.availableVisualCount === 'number'
        ? Math.max(0, Math.floor(params.availableVisualCount))
        : (params.visualItems ?? []).length > 0
          ? (params.visualItems ?? []).length
          : undefined;
    const semanticContext = `${sceneText} ${params.globalContextText ?? ''}`.trim();

    const isEligibleId = (id: number): boolean => {
      const slotNeed = sType === 'media' ? getMediaSlotCount(id) : 0;
      if (sType === 'media' && availableVisualCount !== undefined && slotNeed > availableVisualCount) {
        return false;
      }
      if (!isTemplateSemanticallyAllowed(sType, id, semanticContext, slotNeed).allowed) return false;
      if (sType === 'media' && hasLandscapeAssigned && PHONE_MOCKUP_MEDIA_TEMPLATES.has(id)) {
        return false;
      }
      return true;
    };

    const prev = i > 0 ? nextScenes[i - 1] : undefined;
    const nextLocked = i + 1 < nextScenes.length && nextScenes[i + 1]?.manualTemplateLocked ? nextScenes[i + 1] : undefined;
    const avoidPrevId = prev && prev.type === sType ? Math.round(Number(prev.templateId) || 0) : undefined;
    const avoidNextId = nextLocked && nextLocked.type === sType ? Math.round(Number(nextLocked.templateId) || 0) : undefined;

    const currentUsage = tracker.getUsageCount(sType, currTid);
    const exceedsCap = currentUsage >= maxAllowedPerTemplate;
    const hitsAdjacent = currTid === avoidPrevId || currTid === avoidNextId;
    const currentEligible = isEligibleId(currTid);

    if (currValid && currentEligible && !exceedsCap && !hitsAdjacent) {
      tracker.recordUsage(sType, currTid, 1);
      continue;
    }

    const reqSlots =
      sType === 'media'
        ? Array.isArray(sc.mediaSlots) && sc.mediaSlots.length > 0
          ? Math.min(4, sc.mediaSlots.length)
          : getMediaSlotCount(currTid)
        : undefined;
    const role: NarrativeRole =
      sType === 'cta'
        ? 'closing_cta'
        : sType === 'title' && i === 0
          ? 'hook'
          : sType === 'list'
            ? 'step_list'
            : sType === 'stat'
              ? 'stat_highlight'
              : sType === 'media'
                ? 'media_showcase'
                : 'emphasis_card';

    const { rolePool, categoryPool } = getRoleTemplatePool({
      role,
      sceneType: sType,
      videoStyle: style,
      isShort,
      requiredMediaSlots: reqSlots,
      isPortraitMedia: sType === 'media' ? !hasLandscapeAssigned : undefined,
    });
    // Include all slot-matched catalog templates as ultimate spillover if classic ones all reach cap
    const fullSlotPool =
      sType === 'media' && reqSlots
        ? TEMPLATE_CATALOG.media.filter((m) => getMediaSlotCount(m.id) === reqSlots).map((m) => m.id)
        : catalogIds.filter((id) => id <= 20);

    const eligibleRolePool = rolePool.filter((id) => id <= 20 && isEligibleId(id));
    const eligibleCategoryPool = Array.from(new Set([...categoryPool, ...fullSlotPool])).filter(isEligibleId);
    const avoidIds = [avoidPrevId, avoidNextId].filter((x): x is number => x !== undefined && x > 0);
    // Semantic gate FIRST: if no semantically eligible candidate exists at all, fall back to a plain title template
    // (verified through the semantic gate itself) and strictly remap extraFields.
    if (eligibleRolePool.length === 0 && eligibleCategoryPool.length === 0) {
      const plainTitleId = SAFE_NEUTRAL_TEMPLATE.title;
      const plainTitleCheck = isTemplateSemanticallyAllowed('title', plainTitleId, semanticContext, 0);
      if (plainTitleCheck.allowed) {
        const prevType = sc.type;
        const swapRes = remapExtraFieldsOnTemplateSwap({
          sceneType: 'title',
          fromTemplateId: currTid,
          toTemplateId: plainTitleId,
          extraFields: sc.extraFields,
          sceneIndex: i,
        });
        sc.type = 'title';
        sc.templateId = plainTitleId;
        if (swapRes.remapped) sc.extraFields = swapRes.remapped;
        else delete sc.extraFields;
        if (prevType === 'media') delete sc.mediaSlots;
        recordFieldProvenance({
          sceneIndex: i,
          templateId: plainTitleId,
          fieldKey: 'templateId',
          value: `${prevType}:${currTid}->title:${plainTitleId}`,
          source: 'template_swap',
        });
        replacedCount += 1;
      }
      continue;
    }

    const picked = tracker.pickNext({
      sceneType: sType,
      rolePool: eligibleRolePool.length > 0 ? eligibleRolePool : eligibleCategoryPool,
      categoryPool: eligibleCategoryPool.length > 0 ? eligibleCategoryPool : eligibleRolePool,
      avoidIds,
      maxUsagePerTemplate: maxAllowedPerTemplate,
      bagKey: `div:${sType}:${reqSlots ?? 1}`,
      record: true,
    });

    if (picked !== currTid) {
      if (sc.extraFields && Object.keys(sc.extraFields).length > 0) {
        // Strictly remap only fields defined in the destination template schema; drop incompatible ones
        const swapRes = remapExtraFieldsOnTemplateSwap({
          sceneType: sType,
          fromTemplateId: currTid,
          toTemplateId: picked,
          extraFields: sc.extraFields,
          sceneIndex: i,
        });
        if (swapRes.remapped) {
          sc.extraFields = swapRes.remapped;
        } else {
          delete sc.extraFields;
        }
      }
      recordFieldProvenance({
        sceneIndex: i,
        templateId: picked,
        fieldKey: 'templateId',
        value: `${sType}:${currTid}->${picked}`,
        source: 'template_swap',
      });
      sc.templateId = picked;
      replacedCount += 1;
    }
  }

  return { scenes: nextScenes, replacedCount, maxAllowedPerTemplate };
}

/**
 * Fixes trivial/minor deterministic glitches directly in-place (video-wide & consecutive
 * duplicate templates, >70% monotonous transitions, forbidden words) without wasting an LLM repair round.
 */
export function applyMinorInPlacePolishes(
  raw: DirectorPlanRaw,
  rulebook?: PromptRulebook,
  formatHint?: VideoFormat
): { draft: DirectorPlanRaw; polishedCount: number } {
  let polishedCount = 0;
  const swept = enforceRulebookOnDraft(raw, rulebook);
  let nextDraft = swept.draft;
  polishedCount += swept.strippedCount;

  const origScenes = Array.isArray(nextDraft.scenes) ? nextDraft.scenes : [];
  if (origScenes.length <= 1) {
    return { draft: nextDraft, polishedCount };
  }

  let nextScenes = origScenes.map((s) => ({ ...s }));

  // Enforce video-wide <=10% template ceiling + non-consecutive repetition (respects manualTemplateLocked)
  const divRes = enforceVideoWideTemplateDiversity({
    scenes: nextScenes,
    format: formatHint ?? rulebook?.detectedFormatHint,
  });
  if (divRes.replacedCount > 0) {
    nextScenes = divRes.scenes;
    polishedCount += divRes.replacedCount;
  }

  // Harmonize transitions into a cohesive 2-3 transition family & break monotony / repeats
  if (nextScenes.length >= 3) {
    const counts = new Map<string, number>();
    let hasRepeat = false;
    nextScenes.forEach((s, idx) => {
      const tr = typeof s.transition === 'string' ? s.transition.trim() : '';
      if (tr) counts.set(tr, (counts.get(tr) ?? 0) + 1);
      if (idx > 0 && tr && tr === (typeof nextScenes[idx - 1].transition === 'string' ? nextScenes[idx - 1].transition?.trim() : '')) {
        hasRepeat = true;
      }
    });
    const nonNoneDistinct = Array.from(counts.keys()).filter((t) => t !== 'none');
    const hasMonotony = Array.from(counts.values()).some((c) => c / nextScenes.length > 0.7);
    if (nonNoneDistinct.length > 3 || hasMonotony || hasRepeat) {
      const family = inferBestTransitionFamilyFromScenes(nextScenes, {
        format: formatHint ?? rulebook?.detectedFormatHint,
        tempo: rulebook?.tempo,
      });
      const enforced = enforceTransitionFamilyOnDraftScenes(nextScenes, family);
      if (enforced.changedCount > 0) {
        nextScenes = enforced.scenes;
        polishedCount += enforced.changedCount;
      }
    }
  }

  if (polishedCount > 0) {
    nextDraft = { ...nextDraft, scenes: nextScenes };
  }
  return { draft: nextDraft, polishedCount };
}

/**
 * Merges Designer's surgical `scenePatches` onto `basePlan` without mutating healthy approved scenes.
 * Falls back cleanly if the model returned a full `scenes` array instead.
 */
export function mergeDesignerScenePatches(
  basePlan: DirectorPlanRaw,
  patchPayload: DirectorDesignerPatchRaw
): { merged: DirectorPlanRaw; patchedSceneCount: number } {
  const baseScenes = Array.isArray(basePlan.scenes) ? basePlan.scenes.map((s) => ({ ...s })) : [];
  let patchedSceneCount = 0;

  if (Array.isArray(patchPayload.scenePatches) && patchPayload.scenePatches.length > 0) {
    for (const patch of patchPayload.scenePatches) {
      if (!patch || typeof patch !== 'object') continue;
      const idx =
        typeof patch.sceneIndex === 'number' && Number.isFinite(patch.sceneIndex)
          ? Math.round(patch.sceneIndex)
          : -1;
      if (idx < 0 || idx >= baseScenes.length) continue;

      const { sceneIndex: _ignore, ...sceneFields } = patch;
      baseScenes[idx] = {
        ...baseScenes[idx],
        ...sceneFields,
      };
      patchedSceneCount += 1;
    }

    return {
      merged: {
        ...basePlan,
        ...(typeof patchPayload.summary === 'string' && patchPayload.summary.trim()
          ? { summary: patchPayload.summary.trim() }
          : {}),
        ...(typeof patchPayload.targetTotalDurationSec === 'number' &&
        Number.isFinite(patchPayload.targetTotalDurationSec)
          ? { targetTotalDurationSec: patchPayload.targetTotalDurationSec }
          : {}),
        ...(Array.isArray(patchPayload.audioPlacements) && patchPayload.audioPlacements.length > 0
          ? { audioPlacements: patchPayload.audioPlacements }
          : {}),
        scenes: baseScenes,
      },
      patchedSceneCount,
    };
  }

  if (Array.isArray(patchPayload.scenes) && patchPayload.scenes.length > 0) {
    return {
      merged: {
        ...basePlan,
        ...patchPayload,
        scenes: patchPayload.scenes,
      },
      patchedSceneCount: patchPayload.scenes.length,
    };
  }

  return { merged: basePlan, patchedSceneCount: 0 };
}

/**
 * Deterministic critical-error circuit breaker: fixes repeating or remaining critical defects
 * (0:00 back-to-back audio stacking, overlapping audio, negative/overflow video offsets,
 * missing media slots, empty titles/cards/lists, forbidden/required prompt rules, short timeline)
 * cleanly without spinning another LLM loop.
 */
export function applyDeterministicCriticalRepairs(params: {
  raw: DirectorPlanRaw;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  speechClips: SpeechClip[];
  subtitles?: SubtitleSegment[];
  virtualClips: VirtualVideoClip[];
  rulebook?: PromptRulebook;
  evidenceGraph?: SceneEvidenceGraph;
  intentSpec?: EditingIntentSpec;
  userPrompt?: string;
  format?: VideoFormat;
  videoStyle?: DirectorVideoStyle;
  outputLanguage?: OutputLanguage;
}): { draft: DirectorPlanRaw; fixesApplied: string[] } {
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';
  const fixesApplied: string[] = [];
  const polished = applyMinorInPlacePolishes(params.raw, params.rulebook, params.format);
  let nextDraft = {
    ...polished.draft,
    scenes: Array.isArray(polished.draft.scenes)
      ? polished.draft.scenes.map((s) => ({ ...s }))
      : [],
  };
  if (polished.polishedCount > 0) {
    fixesApplied.push(`${polished.polishedCount} küçük akış/tekrar pürüzü yerinde düzeltildi.`);
  }

  if (nextDraft.scenes.length === 0) {
    const fallbackScenes: DirectorPlanSceneRaw[] = [
      {
        type: 'title',
        templateId: 1,
        title: isEn ? 'Featured Moments' : 'Öne Çıkan Anlar',
        subtitle: isEn ? 'Quick story overview' : 'Hızlı kurgu özeti',
        duration: 3.5,
        transition: 'fade',
      },
    ];
    if (params.visualItems.length > 0 && !params.rulebook?.skipAllVisuals) {
      const firstVis = params.visualItems[0];
      fallbackScenes.push({
        type: 'media',
        templateId: 1,
        duration: 6,
        transition: 'slideLeft',
        mediaSlots: [{ mediaId: firstVis.id, fileName: firstVis.name, startOffset: 0, muteVideo: params.speechClips.length > 0 }],
      });
    }
    nextDraft.scenes = fallbackScenes;
    fixesApplied.push('Boş sahne dizisi temel sahnelerle onarıldı.');
  }

  const matchVisual = buildVisualMediaMatcher(params.visualItems, params.mediaNotes);
  const usedVisualIds = new Set<string>();

  // 1. Repair invalid media/title scenes, video offsets, empty slots, and empty visible text
  let repairCursorSec = 0;
  const repairedScenes: DirectorPlanSceneRaw[] = [];
  nextDraft.scenes.forEach((sc, idx) => {
    const next = { ...sc };
    if (!VALID_SCENE_TYPES.includes(next.type as SceneType)) {
      next.type = 'title';
      fixesApplied.push(`Sahne ${idx + 1} geçersiz türü düzeltildi.`);
    }

    const sceneDur = clampDuration(next.duration, computeSmartFallbackDuration(next, next.type as SceneType));
    const windowStartSec = repairCursorSec;
    const windowEndSec = windowStartSec + sceneDur;
    repairCursorSec = windowEndSec;

    if ((params.rulebook?.skipAllVisuals || params.visualItems.length === 0) && next.type === 'media') {
      next.type = 'title';
      delete next.mediaSlots;
      fixesApplied.push(`Sahne ${idx + 1} görsel kullanılmadığı için başlık sahnesine çevrildi.`);
    }

    if (next.type === 'media' && params.visualItems.length > 0) {
      const tplId =
        typeof next.templateId === 'number' && Number.isFinite(next.templateId)
          ? Math.round(next.templateId)
          : 1;
      const reqSlots = Math.min(params.visualItems.length, Math.max(1, getMediaSlotCount(tplId)));
      if (getMediaSlotCount(tplId) > params.visualItems.length) {
        next.templateId = getClassicMediaTemplateForSlots(params.visualItems.length);
      }
      const existingSlots = Array.isArray(next.mediaSlots) ? [...next.mediaSlots] : [];
      const fixedSlots = [];
      for (let si = 0; si < reqSlots; si++) {
        const rawSlot = existingSlots[si];
        let matched = rawSlot ? matchVisual(rawSlot.mediaId, rawSlot.fileName) : undefined;
        if (!matched) {
          matched =
            params.visualItems.find((v) => !usedVisualIds.has(v.id)) ||
            params.visualItems[(idx + si) % params.visualItems.length];
          fixesApplied.push(`Sahne ${idx + 1} boş medya yuvası (${matched.name}) ile dolduruldu.`);
        }
        usedVisualIds.add(matched.id);

        let startOffset =
          typeof rawSlot?.startOffset === 'number' && Number.isFinite(rawSlot.startOffset)
            ? rawSlot.startOffset
            : 0;
        if (matched.kind === 'video') {
          const maxStart = Math.max(0, (matched.duration || 8) - 2.5);
          if (startOffset < 0 || (matched.duration && startOffset >= matched.duration - 0.5)) {
            const vclip = params.virtualClips.find((vc) => vc.mediaId === matched!.id);
            startOffset = vclip ? Math.min(maxStart, Math.max(0, vclip.startSec)) : 0;
            fixesApplied.push(`Sahne ${idx + 1} video startOffset (${startOffset.toFixed(1)}s) güvenli aralığa çekildi.`);
          }
        } else {
          startOffset = 0;
        }

        fixedSlots.push({
          ...rawSlot,
          mediaId: matched.id,
          fileName: params.mediaNotes[matched.id]?.displayName?.trim() || matched.name,
          startOffset: Math.round(startOffset * 10) / 10,
          muteVideo: rawSlot?.muteVideo ?? (params.speechClips.length > 0 && !next.isSilentGameplay),
        });
      }
      next.mediaSlots = fixedSlots;
    }

    const hadNoVisibleText = !hasVisibleSceneText(next);
    if (hadNoVisibleText || (next.type !== 'media' && !isCleanVisibleTextCandidate(next.title, 120))) {
      const candidateTitle =
        isCleanVisibleTextCandidate(next.title, 120) ||
        isCleanVisibleTextCandidate(next.subtitle, 72) ||
        isCleanVisibleTextCandidate(next.topicTag, 60);
      const fallback = resolveOrderedFallbackText({
        subtitles: params.subtitles,
        windowStartSec,
        windowEndSec,
        userPrompt: params.userPrompt,
        sceneTitle: candidateTitle || undefined,
        allowPromptFallback: false,
      });

      if (fallback) {
        next.title = fallback.text;
        next.source = 'fallback';
        const originLabel =
          fallback.origin === 'transcript'
            ? 'transkriptten'
            : fallback.origin === 'prompt'
              ? 'istemden'
              : 'sahne başlığından';
        next.warnings = [
          ...(Array.isArray(next.warnings) ? next.warnings : []),
          `Sahne metni boş geldiği için ${originLabel} tamamlandı.`,
        ];
        fixesApplied.push(`Sahne ${idx + 1} boş metni ${originLabel} dolduruldu.`);
      } else if (hadNoVisibleText) {
        next.duration = 0;
        next.warnings = [
          ...(Array.isArray(next.warnings) ? next.warnings : []),
          'Transkript, istem ve sahne başlığı boş olduğu için sahne kısaltılıp atlandı.',
        ];
        fixesApplied.push(
          `Sahne ${idx + 1} (${next.type}): Transkript, istem veya sahne başlığı bulunamadığı için boş sahne kısaltılıp atlandı.`
        );
        return;
      }
    }

    if (next.type === 'cards' && (!Array.isArray(next.cards) || next.cards.length === 0)) {
      const cardsTitle = isCleanVisibleTextCandidate(next.title, 120);
      const cardsSub = isCleanVisibleTextCandidate(next.subtitle, 200);
      if (cardsTitle || cardsSub) {
        next.cards = deriveCardsFromRawScene(next, cardsTitle, cardsSub);
        fixesApplied.push(`Sahne ${idx + 1} boş kart dizisi dolduruldu.`);
      }
    }
    if (next.type === 'list' && (!Array.isArray(next.items) || next.items.length === 0)) {
      const listTitle = isCleanVisibleTextCandidate(next.title, 120);
      const listSub = isCleanVisibleTextCandidate(next.subtitle, 200);
      if (listTitle || listSub) {
        next.items = deriveListItemsFromRawScene(next, listTitle, listSub);
        fixesApplied.push(`Sahne ${idx + 1} boş liste maddeleri dolduruldu.`);
      }
    }

    repairedScenes.push(next);
  });
  nextDraft.scenes = repairedScenes;

  // 2. Recover visuals ONLY if zero media scenes exist at all (never dump unrelated gameplay onto curated scenes)
  const hasAnyMediaSceneInDraft = nextDraft.scenes.some((s) => s.type === 'media');
  if (!hasAnyMediaSceneInDraft && params.visualItems.length > 0 && !params.rulebook?.skipAllVisuals) {
    const missing = params.visualItems.filter((v) => !usedVisualIds.has(v.id));
    if (missing.length > 0) {
      const insertAt = Math.max(1, nextDraft.scenes.length - 1);
      const extraMediaScenes: DirectorPlanSceneRaw[] = missing.slice(0, 4).map((v) => {
        const vclip = params.virtualClips.find((vc) => vc.mediaId === v.id);
        return {
          type: 'media',
          templateId: 1,
          title: resolveCleanVisualCaption(v, params.mediaNotes[v.id]).title,
          duration: v.kind === 'video' ? Math.max(4, Math.min(8, vclip?.durationSec || v.duration || 5)) : 4.2,
          transition: 'slideLeft',
          mediaSlots: [
            {
              mediaId: v.id,
              fileName: params.mediaNotes[v.id]?.displayName?.trim() || v.name,
              startOffset: vclip ? vclip.startSec : 0,
              muteVideo: params.speechClips.length > 0,
            },
          ],
        };
      });
      nextDraft.scenes.splice(insertAt, 0, ...extraMediaScenes);
      fixesApplied.push(`${extraMediaScenes.length} eksik medya sahneye eklendi.`);
    }
  }

  // 2.5 Horizontal (16:9 / normal) short-scene consolidation & target scene count balance
  const effectiveFormat: VideoFormat =
    params.format ?? params.rulebook?.detectedFormatHint ?? params.rulebook?.targetFormat ?? '16:9';
  if (effectiveFormat !== '9:16' && params.videoStyle !== 'shorts_fast' && nextDraft.scenes.length >= 4) {
    const consolidated = consolidateShortScenesForHorizontal({
      scenes: nextDraft.scenes,
      format: effectiveFormat,
      videoStyle: params.videoStyle,
      tempo: params.rulebook?.tempo,
      targetDurationSec: params.rulebook?.targetDurationSec,
      speechClips: params.speechClips,
    });
    if (consolidated.mergedCount > 0) {
      nextDraft.scenes = consolidated.scenes;
      fixesApplied.push(
        `Yatay akışta ${consolidated.mergedCount} kısa sahne komşusuyla birleştirilip tempo dengelendi.`
      );
    }

    // If pure-visual body scenes are still < minSceneSec (e.g. single 3.8s image/clip), safely lift to horizontal min
    const pacing = getFormatPacingProfile(effectiveFormat, params.videoStyle, params.rulebook?.tempo);
    if (params.speechClips.length === 0) {
      let liftedCount = 0;
      nextDraft.scenes = nextDraft.scenes.map((sc, idx) => {
        if (idx === 0 && sc.type === 'title') return sc;
        if (sc.type === 'cta') return sc;
        const d = clampDuration(sc.duration, pacing.targetAvgSec);
        if (d < pacing.minSceneSec) {
          liftedCount += 1;
          return { ...sc, duration: pacing.minSceneSec };
        }
        return sc;
      });
      if (liftedCount > 0) {
        fixesApplied.push(`${liftedCount} yatay sahne minimum ${pacing.minSceneSec.toFixed(1)} sn bandına çıkarıldı.`);
      }
    }
  }

  // 3. Smart Audio Continuity repair: fix true overlaps always; only open 0:00 block when NOT fast-tempo and fills whole video
  if (params.speechClips.length >= 2) {
    const existingPlacements = Array.isArray(nextDraft.audioPlacements) ? nextDraft.audioPlacements : [];
    const resolved = params.speechClips
      .map((clip, i) => {
        const found = existingPlacements.find(
          (p) => (p?.clipId && p.clipId === clip.id) || (p?.mediaId && p.mediaId === clip.mediaId)
        );
        const start =
          found && Number.isFinite(Number(found.timelineStartSec)) && Number(found.timelineStartSec) >= 0
            ? Number(found.timelineStartSec)
            : clip.timelineStartSec;
        return { clip, index: i, start };
      })
      .sort((a, b) => a.start - b.start);

    const hasFastTempoIntent =
      params.rulebook?.tempo === 'fast' ||
      /(?:hızlı|kesintisiz|tempolu|durmadan|peş\s*peşe|ard\s*arda|arka\s*arkaya|hızlı\s*montaj|shorts\s*hızlı)/i.test(
        params.userPrompt || ''
      );
    const hasVideo = params.visualItems.some((v) => v.kind === 'video');
    const totalSceneDur = nextDraft.scenes.reduce((s, sc) => s + clampDuration(sc.duration, 4), 0);
    const speechSpan = resolved.reduce((s, r) => s + r.clip.durationSec, 0);
    const lastEnd = resolved[resolved.length - 1].start + resolved[resolved.length - 1].clip.durationSec;
    const fillRatio = totalSceneDur > 0 ? speechSpan / totalSceneDur : 0;

    let hasRealGap = false;
    let hasOverlap = false;
    for (let i = 1; i < resolved.length; i++) {
      const gap = resolved[i].start - (resolved[i - 1].start + resolved[i - 1].clip.durationSec);
      if (gap < -0.15) hasOverlap = true;
      if (gap >= 0.45) hasRealGap = true;
    }

    const isRigidFullVideoBlock =
      !hasFastTempoIntent &&
      hasVideo &&
      !hasRealGap &&
      resolved[0].start <= 0.1 &&
      fillRatio >= 0.92 &&
      totalSceneDur <= lastEnd + 0.8;

    if (hasOverlap || isRigidFullVideoBlock) {
      let cursor =
        isRigidFullVideoBlock && resolved[0].start <= 0.1 ? 0.8 : Math.max(0, resolved[0].start);
      const padAfterClip = isRigidFullVideoBlock ? 0.6 : 0.25;
      const repairedPlacements: PlannedAudioPlacement[] = [];
      for (let i = 0; i < resolved.length; i++) {
        const item = resolved[i];
        const startSec = i === 0 ? cursor : Math.max(item.start, cursor);
        repairedPlacements.push({
          clipId: item.clip.id,
          mediaId: item.clip.mediaId,
          displayName: item.clip.name,
          timelineStartSec: Math.round(startSec * 10) / 10,
          reason: hasOverlap
            ? 'Ses çakışması giderildi'
            : 'Nefes ve oynanış boşluğu eklendi',
        });
        cursor = startSec + item.clip.durationSec + padAfterClip;
      }
      nextDraft.audioPlacements = repairedPlacements;
      fixesApplied.push(
        hasOverlap
          ? 'Üst üste binen konuşma sesleri güvenli sıraya alındı.'
          : 'Tüm videoyu tek blok kilitleyen seslere kısa nefes boşluğu eklendi.'
      );
    }
  }

  // 4. Ensure total scene duration covers placed audio end
  if (params.speechClips.length > 0) {
    const placements = Array.isArray(nextDraft.audioPlacements) ? nextDraft.audioPlacements : [];
    const maxAudioEnd = params.speechClips.reduce((mx, clip) => {
      const p = placements.find(
        (pl) => (pl?.clipId && pl.clipId === clip.id) || (pl?.mediaId && pl.mediaId === clip.mediaId)
      );
      const st = p && Number.isFinite(Number(p.timelineStartSec)) ? Number(p.timelineStartSec) : clip.timelineStartSec;
      return Math.max(mx, st + clip.durationSec);
    }, 0);
    const totalSceneDur = nextDraft.scenes.reduce(
      (sum, s) => sum + clampDuration(s.duration, 4),
      0
    );
    if (maxAudioEnd > totalSceneDur + 0.4 && nextDraft.scenes.length > 0) {
      const diff = maxAudioEnd + 0.5 - totalSceneDur;
      const last = nextDraft.scenes[nextDraft.scenes.length - 1];
      const curLast = clampDuration(last.duration, 4);
      const newLast = Math.min(30, Math.round((curLast + diff) * 10) / 10);
      last.duration = newLast;
      if (newLast - curLast < diff - 0.5) {
        nextDraft.scenes.push({
          type: 'title',
          templateId: 6,
          title: isEn ? 'Summary & Next' : 'Özet ve Devam',
          subtitle: isEn ? 'Wrapping up the story flow' : 'Anlatım akışı tamamlanıyor',
          duration: Math.min(25, Math.max(2.5, Math.round((diff - (newLast - curLast)) * 10) / 10)),
          transition: 'fade',
        });
      }
      fixesApplied.push('Toplam sahne süresi konuşma sonuna uyumlu hale getirildi.');
    }
  }

  // 5. Required prompt words safety injection
  if (params.rulebook && params.rulebook.requiredWords.length > 0 && nextDraft.scenes.length > 0) {
    const allText = nextDraft.scenes.map(collectSceneAllText).join(' ').toLocaleLowerCase('tr-TR');
    const missingRequired = params.rulebook.requiredWords.filter(
      (rw) => !allText.includes(rw.toLocaleLowerCase('tr-TR'))
    );
    if (missingRequired.length > 0) {
      const targetScene = nextDraft.scenes[0];
      const existingSub = safeStr(targetScene.subtitle, 160) || '';
      targetScene.subtitle = safeStr([existingSub, ...missingRequired].filter(Boolean).join(' · '), 220) || existingSub;
      fixesApplied.push(`Zorunlu prompt kelimesi (${missingRequired.join(', ')}) eklendi.`);
    }
  }

  // 5.5 Speech-boundary snap repair (eliminate mid-word and mid-sentence scene cuts)
  if (params.subtitles && params.subtitles.length > 0 && nextDraft.scenes.length >= 2) {
    const placedForSnap = applyDesignerAudioPlacements(
      params.speechClips,
      params.subtitles,
      nextDraft.audioPlacements
    );
    const snapped = snapDraftSceneDurationsToSafeSpeechBoundaries({
      scenes: nextDraft.scenes,
      subtitles: placedForSnap.subtitles,
      speechClips: placedForSnap.speechClips,
    });
    if (snapped.adjustedCuts > 0) {
      nextDraft.scenes = snapped.scenes;
      fixesApplied.push(`${snapped.adjustedCuts} sahne kesimi konuşma/kelime sınırına çekildi.`);
    }
  }

  // 5.6 Final video-wide template diversity pass (handles any scenes added/merged during repair steps)
  if (nextDraft.scenes.length >= 2) {
    const divAfterRepair = enforceVideoWideTemplateDiversity({
      scenes: nextDraft.scenes,
      format: effectiveFormat,
      videoStyle: params.videoStyle,
      visualItems: params.visualItems,
      availableVisualCount: params.visualItems.length,
      globalContextText: params.userPrompt,
    });
    if (divAfterRepair.replacedCount > 0) {
      nextDraft.scenes = divAfterRepair.scenes;
      fixesApplied.push(
        `Video genelinde ${divAfterRepair.replacedCount} tekrar eden şablon %10 sınırı içinde çeşitlendirildi.`
      );
    }
  }

  // 5.7 Semantic anti-smothering, zero-fabricated-stat, and readable text density guard
  if (nextDraft.scenes.length > 0) {
    let semanticRepairs = 0;
    let curTime = 0;
    nextDraft.scenes = nextDraft.scenes.map((sc, idx) => {
      const dur = clampDuration(sc.duration, computeSmartFallbackDuration(sc, sc.type as SceneType));
      const ev = resolveEvidenceNodeForScene(params.evidenceGraph, sc, curTime, curTime + dur);
      curTime += dur;
      let updated = { ...sc };

      // Replace heavy opaque box on high-motion video unless manually locked
      if (
        updated.type === 'media' &&
        !updated.manualTemplateLocked &&
        (ev?.motionLevel === 'high' || updated.isSilentGameplay) &&
        HEAVY_BOX_MEDIA_TEMPLATES.has(Math.round(Number(updated.templateId) || 1))
      ) {
        updated.templateId = effectiveFormat === '9:16' ? 12 : 1;
        updated.showCaption = false;
        updated.templateReason =
          'Hareketli aksiyon karesini kapatmaması için QA tarafından sade katman şablonuna çekildi.';
        semanticRepairs += 1;
      }

      // Downgrade `stat` without any real numbers to `cards`
      if (
        updated.type === 'stat' &&
        !updated.manualTemplateLocked &&
        !isStatAllowedByEvidence(ev?.extractedNumbers) &&
        extractGroundedNumbersFromText(collectSceneAllText(updated)).length === 0 &&
        !(typeof updated.value === 'number' && Number.isFinite(updated.value))
      ) {
        updated.type = 'cards';
        updated.templateId = 6;
        updated.cards = deriveCardsFromRawScene(
          updated,
          safeStr(updated.title, 70) || (isEn ? 'Key Point' : 'Öne Çıkan Nokta'),
          safeStr(updated.subtitle, 100) || '',
          outputLanguage
        );
        updated.templateReason =
          'Gerçek sayısal veri bulunmadığı için uydurma istatistik yerine kart şablonu kullanıldı.';
        semanticRepairs += 1;
      }

      // Trim unreadable oversized subtitle text on short scenes cleanly at whole-word boundary
      const maxWordsSub = Math.max(6, Math.round(dur * 2.8));
      if (updated.subtitle) {
        const words = updated.subtitle.trim().split(/\s+/);
        if (words.length > maxWordsSub && dur < 5.5) {
          updated.subtitle = formatOverlayText(updated.subtitle, {
            kind: 'subtitle',
            maxWords: maxWordsSub,
          });
          semanticRepairs += 1;
        }
      }

      if (idx === 0 && !safeStr(updated.title, 120) && updated.type === 'media') {
        updated.title = safeStr(
          ev?.transcriptText || params.rulebook?.mainTopic || (isEn ? 'Featured Moment' : 'Öne Çıkan An'),
          54
        );
        updated.showCaption = true;
        semanticRepairs += 1;
      }

      return updated;
    });
    if (semanticRepairs > 0) {
      fixesApplied.push(`${semanticRepairs} görsel-kalite/okunabilirlik iyileştirmesi uygulandı.`);
    }
  }

  // 5.8 Post-repair zero-prompt-leak sweep on non-empty scene copy
  if (params.userPrompt && nextDraft.scenes.length > 0) {
    const sweptRaw = sweepPlanPromptLeaks({
      raw: nextDraft,
      userPrompt: params.userPrompt,
      rulebook: params.rulebook,
      subtitles: params.subtitles,
      mediaNotes: params.mediaNotes,
      outputLanguage,
    });
    if (Array.isArray(sweptRaw.scenes) && sweptRaw.scenes.length === nextDraft.scenes.length) {
      nextDraft.scenes = nextDraft.scenes.map((orig, idx) => {
        const cleaned = sweptRaw.scenes?.[idx];
        if (!cleaned) return orig;
        return {
          ...orig,
          ...(orig.title ? { title: cleaned.title } : {}),
          ...(orig.subtitle ? { subtitle: cleaned.subtitle } : {}),
          ...(orig.kicker ? { kicker: cleaned.kicker } : {}),
        };
      });
    }
  }

  // 6. Central Rule Priority guard (Priorities 1-4 final invariant enforcement)
  const priorityGuard = enforceCentralRulePriorities({
    raw: nextDraft,
    rulebook: params.rulebook,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    speechClips: params.speechClips,
    format: effectiveFormat,
  });
  if (priorityGuard.resolutionNotes.length > 0) {
    fixesApplied.push(...priorityGuard.resolutionNotes);
  }

  return { draft: priorityGuard.draft, fixesApplied };
}


