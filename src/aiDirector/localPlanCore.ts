import { enforceTransitionFamilyOnDraftScenes, selectTransitionFamily } from '../engine/transitionFamilies';
import { CTA_MULTI_FIELD_SCHEMAS } from '../scenes/ctaTemplateFields';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, OutputLanguage, TransitionType, VideoFormat } from '../types';
import {
  buildSpokenMediaReservationMap,
  isMediaReservedForLaterScene,
} from './editorialGuards';
import {
  buildLocalCopyInsights,
  compactDisplayText,
  enrichLocalSceneCopy,
  sanitizeForbiddenWords,
  summarizeSubtitleWindowForScene,
} from './localCopywriter';
import {
  computeTargetSceneCountBounds,
  consolidateShortScenesForHorizontal,
  enforceVideoWideTemplateDiversity,
  getFormatPacingProfile,
  isRawCameraFileName,
} from './planValidator';
import { sanitizePromptLeak } from './promptLeakSanitizer';
import { enforceCentralRulePriorities } from './rulePriority';
import {
  buildSceneEvidenceGraph,
  resolveEvidenceNodeForScene,
} from './sceneEvidenceGraph';
import {
  alignPromptToTranscript,
  buildSpeechBoundSceneWindows,
  tightenDeadSilenceGaps,
} from './scriptAlignment';
import {
  createTemplateVarietyTracker,
  detectEditorialRoleFromText,
  getMaxTemplateUsageForSceneCount,
  pickEnergyAlignedTransition,
  pickRoleBasedTemplate,
  pickSemanticTemplateWithReason,
  scoreVisualFourSignals,
} from './semanticMatcher';
import {
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  DirectorVideoStyle,
  EditingIntentSpec,
  MediaContentCard,
  PlannedAudioPlacement,
  PromptRulebook,
  SceneEvidenceGraph,
  TimedSceneIntent,
  VirtualVideoClip,
} from './types';

export interface Stage03PlanInput {
  visualItems: MediaItem[];
  speechClips: SpeechClip[];
  virtualClips: VirtualVideoClip[];
  contentCards: MediaContentCard[];
  mediaNotes: Record<string, DirectorMediaNote>;
  userPrompt: string;
  videoStyle: DirectorVideoStyle;
  format: VideoFormat;
  rulebook: PromptRulebook;
  existingSubtitles?: SubtitleSegment[];
  evidenceGraph?: SceneEvidenceGraph;
  intentSpec?: EditingIntentSpec;
  timedIntents?: TimedSceneIntent[];
  beatTimesSec?: number[];
  outputLanguage?: OutputLanguage;
}

export interface Stage03ProgressInfo {
  percent: number;
  detail: string;
}

const DEFAULT_SLICE_BUDGET_MS = 6;
const MIN_SLICE_BUDGET_MS = 5;
const MAX_SLICE_BUDGET_MS = 8;
const MAX_SPEECH_CLIPS_GUARD = 120;
const MAX_SPEECH_WINDOWS_PER_CLIP_GUARD = 180;
const MAX_VISUAL_MONTAGE_GUARD = 240;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function nowPerfMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('İşlem iptal edildi.');
  }
}

function defaultYieldSlice(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 16);
  });
}

function cleanDisplayTitle(
  rawName: string,
  note?: string,
  fallbackLabel = '',
  isStockItem = false
): string {
  // Stock provider name/displayName/description must NEVER be placed on screen.
  if (isStockItem) {
    return fallbackLabel ? compactDisplayText(fallbackLabel, 64, 'title') : '';
  }
  if (note && note.trim().length >= 4) {
    return compactDisplayText(note.trim(), 64, 'title');
  }
  const stripped = (rawName || '').replace(/\.[a-zA-Z0-9]{2,5}$/, '').trim();
  if (stripped && !isRawCameraFileName(stripped)) {
    return compactDisplayText(stripped.replace(/[_-]+/g, ' '), 64, 'title');
  }
  return fallbackLabel ? compactDisplayText(fallbackLabel, 64, 'title') : '';
}

/**
 * 2 GB RAM guard: strips Blob/File/Canvas/Video/ImageBitmap/URL buffers and keeps
 * only lightweight JSON metadata before crossing Web Worker structured clone boundary.
 */
export function sanitizeStage03WorkerInput(input: Stage03PlanInput): Stage03PlanInput {
  const safeVisualItems: MediaItem[] = (input.visualItems ?? []).map((item) => ({
    id: item.id,
    name: item.name,
    kind: item.kind,
    mimeType: item.mimeType,
    // Never transfer blob:/data: URLs or file buffers into the Worker
    url: '',
    size: typeof item.size === 'number' && Number.isFinite(item.size) ? item.size : 0,
    ...(typeof item.duration === 'number' && Number.isFinite(item.duration)
      ? { duration: item.duration }
      : {}),
    ...(typeof item.width === 'number' && Number.isFinite(item.width)
      ? { width: item.width }
      : {}),
    ...(typeof item.height === 'number' && Number.isFinite(item.height)
      ? { height: item.height }
      : {}),
    ...(item.isTemporaryStock ? { isTemporaryStock: true } : {}),
    ...(item.stockAttribution
      ? {
          stockAttribution: {
            provider: item.stockAttribution.provider,
            id: item.stockAttribution.id,
            kind: item.stockAttribution.kind,
            author: '',
            sourceUrl: item.stockAttribution.sourceUrl,
            ...(typeof item.stockAttribution.description === 'string'
              ? { description: item.stockAttribution.description.slice(0, 260) }
              : {}),
            ...(Array.isArray(item.stockAttribution.tags)
              ? { tags: item.stockAttribution.tags.slice(0, 12).map((t) => String(t).slice(0, 48)) }
              : {}),
            ...(typeof item.stockAttribution.matchedQuery === 'string'
              ? { matchedQuery: item.stockAttribution.matchedQuery.slice(0, 140) }
              : {}),
            ...(typeof item.stockAttribution.confidence === 'number' &&
            Number.isFinite(item.stockAttribution.confidence)
              ? { confidence: item.stockAttribution.confidence }
              : {}),
            ...(item.stockAttribution.lowConfidence ? { lowConfidence: true } : {}),
          },
        }
      : {}),
  }));

  const safeNotes: Record<string, DirectorMediaNote> = {};
  for (const [k, v] of Object.entries(input.mediaNotes ?? {})) {
    if (!v) continue;
    safeNotes[k] = {
      mediaId: typeof v.mediaId === 'string' ? v.mediaId : k,
      displayName: typeof v.displayName === 'string' ? v.displayName.slice(0, 160) : undefined,
      note: typeof v.note === 'string' ? v.note.slice(0, 320) : undefined,
    };
  }

  return {
    visualItems: safeVisualItems,
    speechClips: (input.speechClips ?? []).map((sc) => ({
      id: sc.id,
      mediaId: sc.mediaId,
      name: sc.name,
      timelineStartSec: sc.timelineStartSec,
      sourceStartSec: sc.sourceStartSec,
      durationSec: sc.durationSec,
      sourceDurationSec: sc.sourceDurationSec,
      volume: sc.volume,
      muted: sc.muted,
    })),
    virtualClips: (input.virtualClips ?? []).map((vc) => ({ ...vc })),
    contentCards: (input.contentCards ?? []).map((cc) => ({ ...cc })),
    mediaNotes: safeNotes,
    userPrompt: input.userPrompt,
    videoStyle: input.videoStyle,
    format: input.format,
    rulebook: input.rulebook,
    existingSubtitles: (input.existingSubtitles ?? []).map((seg) => ({
      id: seg.id,
      clipId: seg.clipId,
      startSec: seg.startSec,
      endSec: seg.endSec,
      relStartSec: seg.relStartSec,
      relEndSec: seg.relEndSec,
      words: (seg.words ?? []).map((w) => ({
        text: w.text,
        startSec: w.startSec,
        endSec: w.endSec,
        relStartSec: w.relStartSec,
        relEndSec: w.relEndSec,
      })),
    })),
    evidenceGraph: input.evidenceGraph,
    intentSpec: input.intentSpec,
    timedIntents: (input.timedIntents ?? []).map((ti) => ({
      ...ti,
    })),
    beatTimesSec: input.beatTimesSec ? [...input.beatTimesSec] : undefined,
    outputLanguage: input.outputLanguage,
  };
}

// 100% VERIFIED transition IDs from src/engine/transitions.ts
export const LOCAL_TRANSITIONS_BY_STYLE: Record<DirectorVideoStyle, TransitionType[]> = {
  energetic_youtube: ['zoomPunch', 'slideLeft', 'whipPan', 'diagonalWipe', 'lightLeak', 'zoomIn', 'slideRight', 'neonSweep'],
  shorts_fast: ['whipPan', 'zoomPunch', 'shutterFlash', 'spinWhip', 'slideLeft', 'colorScanline', 'zoomIn', 'flash'],
  documentary: ['fade', 'focusShift', 'dipToBlack', 'lightLeak', 'zoomIn', 'letterboxShutter', 'slideRight'],
  tutorial: ['slideLeft', 'fade', 'diagonalWipe', 'slideRight', 'focusShift', 'zoomIn', 'splitCurtain'],
};

function pickLocalPaletteId(style: DirectorVideoStyle, prompt: string): string {
  const lower = (prompt || '').toLocaleLowerCase('tr-TR');
  if (/siber|neon|espor|e-spor|twitch|cyber|fps/.test(lower)) return 'siber-neon-oyun';
  if (/retro|arcade|8-bit|piksel|nostalji|atari/.test(lower)) return 'retro-arcade';
  if (/pastel|devlog|indie|tatlı|yumuşak|çizim|sanat/.test(lower)) return 'pastel-devlog';
  if (/kızıl|kırmızı|aksiyon|hız|yarış|kavga|boss|patla|son dakika/.test(lower)) return 'aksiyon-kizili';
  if (/mor|galaksi|uzay|kozmik|gece sohbet|bilim kurgu|sci-fi|müzik/.test(lower)) return 'mor-galaksi';
  if (/sinema|sinematik|altın|lüks|gold|film|fragman|inceleme/.test(lower)) return 'sinematik-gece-altin';
  if (/toprak|mat|tarih|belgesel|doğa|orman|seyahat|gezi|organik/.test(lower)) return 'mat-toprak-belgesel';
  if (/buz|soğuk|analiz|bilim|finans|kurumsal|istatistik|veri/.test(lower)) return 'buz-mavisi-pro';
  if (/yapay\s*zek[aâ]|kod|yazılım|teknoloji|uygulama|sistem|otomasyon/.test(lower)) return 'zumrut-teknoloji';
  if (/minimal|temiz|aydınlık|ferah|beyaz|sade|sunum/.test(lower)) return 'temiz-minimal-acik';
  if (/kâğıt|kagit|mürekkep|yazı|kitap|makale/.test(lower)) return 'kagit-murekkep';
  if (/doğa|para|kazanç|yeşil|modern/.test(lower)) return 'zumrut-modern';
  if (/sıcak|ateş|heyecan|kehribar/.test(lower)) return 'kehribar-koyu';
  if (/eğitim|rehber|okyanus/.test(lower) && style === 'tutorial') return 'okyanus-acik';
  if (style === 'documentary') return 'mat-toprak-belgesel';
  if (style === 'tutorial') return 'zumrut-teknoloji';
  if (style === 'shorts_fast') return 'siber-neon-oyun';
  if (/oyun|oynanış|gameplay|gamer|minecraft|valorant|gta|roblox|ps5|xbox|pc\s*oyun/.test(lower)) return 'aksiyon-kizili';
  return 'gece-studyo';
}

function buildLocalCtaExtraFields(
  templateId: number,
  copyInsights: ReturnType<typeof buildLocalCopyInsights>,
  _outputLanguage: OutputLanguage = 'tr'
): Record<string, string> {
  const schema = CTA_MULTI_FIELD_SCHEMAS[templateId];
  const out: Record<string, string> = {};
  if (!schema) return out;

  for (const field of schema) {
    if (
      field.key === 'title' ||
      field.key === 'subtitle' ||
      field.key === 'channelName' ||
      field.key === 'handle' ||
      field.key === 'buttonText'
    ) {
      continue;
    }
    if (field.key === 'point1' && copyInsights.actionPoints[0]) {
      out[field.key] = compactDisplayText(copyInsights.actionPoints[0], 68, 'card');
    } else if (field.key === 'point2' && copyInsights.actionPoints[1]) {
      out[field.key] = compactDisplayText(copyInsights.actionPoints[1], 68, 'card');
    } else if (field.key === 'point3' && copyInsights.actionPoints[2]) {
      out[field.key] = compactDisplayText(copyInsights.actionPoints[2], 68, 'card');
    } else if (field.key === 'question' && copyInsights.ctaSubtitle) {
      out[field.key] = compactDisplayText(copyInsights.ctaSubtitle, 92, 'subtitle');
    } else if (field.key === 'nextVideoTitle' && copyInsights.shortHeadline) {
      out[field.key] = compactDisplayText(copyInsights.shortHeadline, 56, 'title');
    }
    // Intentionally omit all other fields (including badge) instead of writing template sample defaultValue
  }
  return out;
}

/**
 * Pure DOM-free Stage 03 core (used inside Web Worker & chunked async runner).
 * Synchronous convenience wrapper preserved for tests & pure deterministic calls.
 */
export function buildLocalDirectorPlan(params: Stage03PlanInput): DirectorPlanRaw {
  return buildLocalDirectorPlanInternal(params, undefined);
}

/**
 * Cooperative chunked async runner (5–8 ms slices + yieldFn between slices).
 * Used automatically when Web Worker is unavailable/unsupported or inside Worker with progress notifications.
 */
export async function buildLocalDirectorPlanChunkedAsync(
  params: Stage03PlanInput & {
    signal?: AbortSignal;
    onProgress?: (info: Stage03ProgressInfo) => void;
    sliceBudgetMs?: number;
    yieldFn?: () => Promise<void>;
  }
): Promise<DirectorPlanRaw> {
  const sliceBudgetMs = Math.max(
    MIN_SLICE_BUDGET_MS,
    Math.min(MAX_SLICE_BUDGET_MS, params.sliceBudgetMs ?? DEFAULT_SLICE_BUDGET_MS)
  );
  const yieldSlice = params.yieldFn ?? defaultYieldSlice;
  let lastProgressEmitMs = 0;

  const reportProgress = (percent: number, detail: string, force = false) => {
    if (!params.onProgress) return;
    const now = nowPerfMs();
    if (!force && now - lastProgressEmitMs < 280) return;
    lastProgressEmitMs = now;
    params.onProgress({ percent, detail });
  };

  throwIfCancelled(params.signal);
  reportProgress(5, 'Anlatım hizalama ve kopya içgörüleri hazırlanıyor', true);

  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';
  const isShort = params.format === '9:16' || params.videoStyle === 'shorts_fast';
  const effectiveFormat: VideoFormat = params.format;
  const pacing = getFormatPacingProfile(effectiveFormat, params.videoStyle, params.rulebook.tempo);
  const baseDur = pacing.targetAvgSec;
  const targetBeatSec = pacing.targetAvgSec;
  const rawEstimatedDurationForBudget =
    params.rulebook.targetDurationSec ??
    (params.speechClips.length > 0
      ? Math.max(
          20,
          params.speechClips.reduce((s, c) => s + c.durationSec, 0) + pacing.openerSec + pacing.ctaSec + 6
        )
      : Math.max(
          18,
          params.virtualClips.reduce((s, vc) => s + Math.max(pacing.minSceneSec, vc.durationSec), 0) +
            params.visualItems.filter((v) => v.kind === 'image').length * pacing.targetAvgSec +
            pacing.openerSec +
            pacing.ctaSec
        ));
  const estimatedDurationForBudget =
    params.rulebook.targetDurationMaxSec && params.speechClips.length === 0
      ? Math.min(rawEstimatedDurationForBudget, params.rulebook.targetDurationMaxSec)
      : rawEstimatedDurationForBudget;
  const rawSceneBudget = computeTargetSceneCountBounds({
    targetDurationSec: estimatedDurationForBudget,
    format: effectiveFormat,
    videoStyle: params.videoStyle,
    tempo: params.rulebook.tempo,
    speechClipCount: params.speechClips.length,
  });
  const sceneBudget = isShort
    ? rawSceneBudget
    : {
        ...rawSceneBudget,
        maxScenes: Math.min(95, rawSceneBudget.maxScenes),
        targetScenes: Math.min(95, rawSceneBudget.targetScenes),
      };
  const subtitles = params.existingSubtitles ?? [];
  const transitionFamily = selectTransitionFamily({
    videoStyle: params.videoStyle,
    format: params.format,
    tempo: params.rulebook.tempo,
    prompt: params.userPrompt,
  });

  const scriptAlignment = alignPromptToTranscript({
    userPrompt: params.userPrompt,
    subtitles,
    speechClips: params.speechClips,
  });

  await yieldSlice();
  throwIfCancelled(params.signal);

  const copyInsights = buildLocalCopyInsights({
    userPrompt: params.userPrompt,
    subtitles,
    contentCards: params.contentCards,
    virtualClips: params.virtualClips,
    videoStyle: params.videoStyle,
    rulebook: params.rulebook,
    isShort,
    outputLanguage,
    scriptAlignment,
  });

  let sliceStartMs = nowPerfMs();
  const maybeYieldSlice = async (pct: number, detail: string) => {
    throwIfCancelled(params.signal);
    if (nowPerfMs() - sliceStartMs >= sliceBudgetMs) {
      reportProgress(pct, detail);
      await yieldSlice();
      throwIfCancelled(params.signal);
      sliceStartMs = nowPerfMs();
    }
  };

  reportProgress(20, 'Konuşma pencereleri ve sahne rezervasyonları kuruluyor');

  const ctx = prepareLocalPlanContext({
    params,
    isEn,
    isShort,
    effectiveFormat,
    pacing,
    baseDur,
    targetBeatSec,
    sceneBudget,
    subtitles,
    transitionFamily,
    scriptAlignment,
    copyInsights,
  });

  // Chunked pre-window reservation scan
  const limitedSpeechClips = params.speechClips.slice(0, MAX_SPEECH_CLIPS_GUARD);
  const preWindowTexts: string[] = [];
  const clipWindowOffset = new Map<string, number>();
  for (let psi = 0; psi < limitedSpeechClips.length; psi++) {
    const pClip = limitedSpeechClips[psi];
    clipWindowOffset.set(pClip.id, preWindowTexts.length);
    const pWindows = buildSpeechBoundSceneWindows({
      clip: pClip,
      clipPlayStartSec: pClip.timelineStartSec,
      subtitles,
      targetBeatSec,
      maxBeatSec: pacing.maxSceneBeatSec,
      minSceneDur: pacing.isShort ? 2.05 : pacing.minSceneSec,
      alignment: scriptAlignment,
    }).slice(0, MAX_SPEECH_WINDOWS_PER_CLIP_GUARD);
    for (const pw of pWindows) {
      const pEnd = Math.min(pClip.durationSec, pw.relEndSec);
      const pText =
        pw.matchedClause?.matchedText ||
        pw.speechText ||
        ctx.getClipSpeechText(pClip, pw.relStartSec, pEnd) ||
        pClip.name;
      preWindowTexts.push(pText);
    }
    await maybeYieldSlice(28, 'Konuşma pencereleri analiz ediliyor');
  }
  const spokenReservations = buildSpokenMediaReservationMap({
    sceneTexts: preWindowTexts,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    contentCards: params.contentCards,
  });

  await yieldSlice();
  throwIfCancelled(params.signal);
  sliceStartMs = nowPerfMs();

  if (limitedSpeechClips.length > 0) {
    for (let si = 0; si < limitedSpeechClips.length; si++) {
      const clip = limitedSpeechClips[si];
      const clipNarrativeProgress =
        limitedSpeechClips.length > 1 ? (si + 0.5) / limitedSpeechClips.length : 0.45;
      const clipLeadGap = si === 0 ? 0.12 : 0.2;
      const clipPlayStartSec = round3(ctx.tCursor + clipLeadGap);
      ctx.clipStartBySceneMap.set(clip.id, clipPlayStartSec);
      ctx.clipLeadGapById.set(clip.id, clipLeadGap);

      const speechWindows = buildSpeechBoundSceneWindows({
        clip,
        clipPlayStartSec,
        subtitles,
        targetBeatSec,
        maxBeatSec: pacing.maxSceneBeatSec,
        minSceneDur: pacing.isShort ? 2.05 : pacing.minSceneSec,
        alignment: scriptAlignment,
      }).slice(0, MAX_SPEECH_WINDOWS_PER_CLIP_GUARD);

      const usedPickSignaturesThisClip = new Set<string>();
      for (let sub = 0; sub < speechWindows.length; sub++) {
        processSpeechWindowStep({
          ctx,
          params,
          clip,
          si,
          sub,
          speechWindows,
          clipPlayStartSec,
          clipLeadGap,
          clipNarrativeProgress,
          clipWindowOffset,
          spokenReservations,
          usedPickSignaturesThisClip,
        });
        const pct = Math.min(72, Math.round(32 + ((sub + 1) / Math.max(1, speechWindows.length)) * 38));
        await maybeYieldSlice(pct, `Sahne iskeleti (${ctx.scenes.length} sahne)`);
      }

      insertSilentInterludeAfterClip({ ctx, params, si, speechClipsCount: limitedSpeechClips.length });
      await maybeYieldSlice(74, `Ara aksiyon sahneleri (${ctx.scenes.length} sahne)`);
    }

    insertPreFinaleClimax({ ctx, params });
  } else {
    appendNonSpeechScenes({ ctx, params });
  }

  appendClosingCta({ ctx, params });
  await maybeYieldSlice(80, 'Kapanış ve zaman çizelgesi birleştiriliyor');

  const preFinalize = finalizeSceneDurationsAndEnrich({
    ctx,
    params,
    estimatedDurationForBudget,
  });

  await yieldSlice();
  throwIfCancelled(params.signal);
  sliceStartMs = nowPerfMs();

  // Semantic anchoring in 5-8 ms slices so long 95-scene lists never stall main thread
  const resolvedEvidenceGraph =
    params.evidenceGraph ??
    buildSceneEvidenceGraph({
      visualItems: params.visualItems,
      virtualClips: params.virtualClips,
      contentCards: params.contentCards,
      speechClips: params.speechClips,
      subtitles,
      mediaNotes: params.mediaNotes,
      userPrompt: params.userPrompt,
      format: effectiveFormat,
      beatTimesSec: params.beatTimesSec,
    });

  const semanticTracker = createTemplateVarietyTracker(ctx.planSeed + 41);
  const semanticMaxCap = getMaxTemplateUsageForSceneCount(preFinalize.cohesiveScenes.length);
  for (const sc of preFinalize.cohesiveScenes) {
    if (sc.manualTemplateLocked && sc.type && sc.templateId) {
      semanticTracker.recordUsage(sc.type as any, Math.round(sc.templateId), 1);
    }
  }

  let semCursorSec = 0;
  let prevSemType: string | undefined;
  let prevSemTpl: number | undefined;
  const semanticallyAnchoredScenes: DirectorPlanSceneRaw[] = [];
  for (let idx = 0; idx < preFinalize.cohesiveScenes.length; idx++) {
    const sc = preFinalize.cohesiveScenes[idx];
    const dur = sc.duration ?? baseDur;
    const scStart = semCursorSec;
    const scEnd = semCursorSec + dur;
    semCursorSec = scEnd;

    const ev = resolveEvidenceNodeForScene(resolvedEvidenceGraph, sc, scStart, scEnd);
    const sType = (sc.type || 'title') as any;
    const roleGuess =
      sType === 'cta'
        ? 'closing_cta'
        : idx === 0
          ? 'hook'
          : sType === 'list'
            ? 'step_list'
            : sType === 'stat'
              ? 'stat_highlight'
              : sType === 'media'
                ? 'media_showcase'
                : 'emphasis_card';

    const semPick = pickSemanticTemplateWithReason({
      sceneType: sType,
      role: roleGuess,
      videoStyle: params.videoStyle,
      format: effectiveFormat,
      visualRole: ev?.visualRole,
      motionLevel: sc.isSilentGameplay ? 'high' : ev?.motionLevel,
      aspectType: ev?.aspectType,
      extractedNumbers: ev?.extractedNumbers,
      speechText: sc.speechMatch || ev?.transcriptText || sc.title,
      visualKindHint:
        ev?.motionLevel === 'high' ? 'action' : ev?.motionLevel === 'low' ? 'static_screen' : 'balanced',
      requiredMediaSlots:
        sType === 'media' && Array.isArray(sc.mediaSlots) ? sc.mediaSlots.length : 1,
      manualTemplateLocked: sc.manualTemplateLocked,
      currentTemplateId: sc.templateId,
      prevTemplateId: prevSemTpl,
      prevSceneType: prevSemType as any,
      cursor: idx,
      tracker: semanticTracker,
      maxUsagePerTemplate: semanticMaxCap,
    });

    prevSemType = sType;
    prevSemTpl = sc.manualTemplateLocked ? sc.templateId : semPick.templateId;

    const nextMediaSlots =
      Array.isArray(sc.mediaSlots) && (semPick.recommendedFocusX !== undefined || semPick.recommendedFocusY !== undefined)
        ? sc.mediaSlots.map((sl) => ({
            ...sl,
            focusX: sl.focusX ?? semPick.recommendedFocusX,
            focusY: sl.focusY ?? semPick.recommendedFocusY,
          }))
        : sc.mediaSlots;

    semanticallyAnchoredScenes.push({
      ...sc,
      templateId: sc.manualTemplateLocked ? sc.templateId : semPick.templateId,
      evidenceId: sc.evidenceId ?? ev?.sceneId,
      templateReason: sc.templateReason || semPick.templateReason,
      fit: sc.fit ?? semPick.recommendedFit,
      layout: sc.layout ?? semPick.recommendedLayout,
      mediaSlots: nextMediaSlots,
    });

    await maybeYieldSlice(
      Math.min(94, Math.round(82 + ((idx + 1) / Math.max(1, preFinalize.cohesiveScenes.length)) * 12)),
      'Şablon ve kanıt grafiği hizalanıyor'
    );
  }

  const result = finalizeTightenAndPrioritize({
    ctx,
    params,
    effectiveFormat,
    subtitles,
    resolvedEvidenceGraph,
    semanticallyAnchoredScenes,
    audioPlacements: preFinalize.audioPlacements,
  });

  reportProgress(100, `${result.scenes?.length ?? 0} sahneli iskelet hazır`, true);
  return result;
}

function buildLocalDirectorPlanInternal(
  params: Stage03PlanInput,
  onProgress?: (info: Stage03ProgressInfo) => void
): DirectorPlanRaw {
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';
  const isShort = params.format === '9:16' || params.videoStyle === 'shorts_fast';
  const effectiveFormat: VideoFormat = params.format;
  const pacing = getFormatPacingProfile(effectiveFormat, params.videoStyle, params.rulebook.tempo);
  const baseDur = pacing.targetAvgSec;
  const targetBeatSec = pacing.targetAvgSec;
  const rawEstimatedDurationForBudget =
    params.rulebook.targetDurationSec ??
    (params.speechClips.length > 0
      ? Math.max(
          20,
          params.speechClips.reduce((s, c) => s + c.durationSec, 0) + pacing.openerSec + pacing.ctaSec + 6
        )
      : Math.max(
          18,
          params.virtualClips.reduce((s, vc) => s + Math.max(pacing.minSceneSec, vc.durationSec), 0) +
            params.visualItems.filter((v) => v.kind === 'image').length * pacing.targetAvgSec +
            pacing.openerSec +
            pacing.ctaSec
        ));
  const estimatedDurationForBudget =
    params.rulebook.targetDurationMaxSec && params.speechClips.length === 0
      ? Math.min(rawEstimatedDurationForBudget, params.rulebook.targetDurationMaxSec)
      : rawEstimatedDurationForBudget;
  const rawSceneBudget = computeTargetSceneCountBounds({
    targetDurationSec: estimatedDurationForBudget,
    format: effectiveFormat,
    videoStyle: params.videoStyle,
    tempo: params.rulebook.tempo,
    speechClipCount: params.speechClips.length,
  });
  const sceneBudget = isShort
    ? rawSceneBudget
    : {
        ...rawSceneBudget,
        maxScenes: Math.min(95, rawSceneBudget.maxScenes),
        targetScenes: Math.min(95, rawSceneBudget.targetScenes),
      };
  const subtitles = params.existingSubtitles ?? [];
  const transitionFamily = selectTransitionFamily({
    videoStyle: params.videoStyle,
    format: params.format,
    tempo: params.rulebook.tempo,
    prompt: params.userPrompt,
  });

  onProgress?.({ percent: 8, detail: 'Anlatım hizalanıyor' });
  const scriptAlignment = alignPromptToTranscript({
    userPrompt: params.userPrompt,
    subtitles,
    speechClips: params.speechClips,
  });

  const copyInsights = buildLocalCopyInsights({
    userPrompt: params.userPrompt,
    subtitles,
    contentCards: params.contentCards,
    virtualClips: params.virtualClips,
    videoStyle: params.videoStyle,
    rulebook: params.rulebook,
    isShort,
    outputLanguage,
    scriptAlignment,
  });

  const ctx = prepareLocalPlanContext({
    params,
    isEn,
    isShort,
    effectiveFormat,
    pacing,
    baseDur,
    targetBeatSec,
    sceneBudget,
    subtitles,
    transitionFamily,
    scriptAlignment,
    copyInsights,
  });

  const limitedSpeechClips = params.speechClips.slice(0, MAX_SPEECH_CLIPS_GUARD);
  const preWindowTexts: string[] = [];
  const clipWindowOffset = new Map<string, number>();
  for (let psi = 0; psi < limitedSpeechClips.length; psi++) {
    const pClip = limitedSpeechClips[psi];
    clipWindowOffset.set(pClip.id, preWindowTexts.length);
    const pWindows = buildSpeechBoundSceneWindows({
      clip: pClip,
      clipPlayStartSec: pClip.timelineStartSec,
      subtitles,
      targetBeatSec,
      maxBeatSec: pacing.maxSceneBeatSec,
      minSceneDur: pacing.isShort ? 2.05 : pacing.minSceneSec,
      alignment: scriptAlignment,
    }).slice(0, MAX_SPEECH_WINDOWS_PER_CLIP_GUARD);
    for (const pw of pWindows) {
      const pEnd = Math.min(pClip.durationSec, pw.relEndSec);
      const pText =
        pw.matchedClause?.matchedText ||
        pw.speechText ||
        ctx.getClipSpeechText(pClip, pw.relStartSec, pEnd) ||
        pClip.name;
      preWindowTexts.push(pText);
    }
  }
  const spokenReservations = buildSpokenMediaReservationMap({
    sceneTexts: preWindowTexts,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    contentCards: params.contentCards,
  });

  onProgress?.({ percent: 30, detail: 'Konuşma pencereleri ve sahne eşleşmeleri kuruluyor' });

  if (limitedSpeechClips.length > 0) {
    for (let si = 0; si < limitedSpeechClips.length; si++) {
      const clip = limitedSpeechClips[si];
      const clipNarrativeProgress =
        limitedSpeechClips.length > 1 ? (si + 0.5) / limitedSpeechClips.length : 0.45;
      const clipLeadGap = si === 0 ? 0.12 : 0.2;
      const clipPlayStartSec = round3(ctx.tCursor + clipLeadGap);
      ctx.clipStartBySceneMap.set(clip.id, clipPlayStartSec);
      ctx.clipLeadGapById.set(clip.id, clipLeadGap);

      const speechWindows = buildSpeechBoundSceneWindows({
        clip,
        clipPlayStartSec,
        subtitles,
        targetBeatSec,
        maxBeatSec: pacing.maxSceneBeatSec,
        minSceneDur: pacing.isShort ? 2.05 : pacing.minSceneSec,
        alignment: scriptAlignment,
      }).slice(0, MAX_SPEECH_WINDOWS_PER_CLIP_GUARD);

      const usedPickSignaturesThisClip = new Set<string>();
      for (let sub = 0; sub < speechWindows.length; sub++) {
        processSpeechWindowStep({
          ctx,
          params,
          clip,
          si,
          sub,
          speechWindows,
          clipPlayStartSec,
          clipLeadGap,
          clipNarrativeProgress,
          clipWindowOffset,
          spokenReservations,
          usedPickSignaturesThisClip,
        });
        if (onProgress && (sub + 1) % 16 === 0) {
          onProgress({
            percent: Math.min(72, Math.round(32 + ((sub + 1) / Math.max(1, speechWindows.length)) * 38)),
            detail: `Sahne iskeleti (${ctx.scenes.length} sahne)`,
          });
        }
      }

      insertSilentInterludeAfterClip({ ctx, params, si, speechClipsCount: limitedSpeechClips.length });
    }

    insertPreFinaleClimax({ ctx, params });
  } else {
    appendNonSpeechScenes({ ctx, params });
  }

  appendClosingCta({ ctx, params });

  onProgress?.({ percent: 80, detail: 'Şablon çeşitliliği ve geçiş ailesi uygulanıyor' });

  const preFinalize = finalizeSceneDurationsAndEnrich({
    ctx,
    params,
    estimatedDurationForBudget,
  });

  const resolvedEvidenceGraph =
    params.evidenceGraph ??
    buildSceneEvidenceGraph({
      visualItems: params.visualItems,
      virtualClips: params.virtualClips,
      contentCards: params.contentCards,
      speechClips: params.speechClips,
      subtitles,
      mediaNotes: params.mediaNotes,
      userPrompt: params.userPrompt,
      format: effectiveFormat,
      beatTimesSec: params.beatTimesSec,
    });

  const semanticTracker = createTemplateVarietyTracker(ctx.planSeed + 41);
  const semanticMaxCap = getMaxTemplateUsageForSceneCount(preFinalize.cohesiveScenes.length);
  for (const sc of preFinalize.cohesiveScenes) {
    if (sc.manualTemplateLocked && sc.type && sc.templateId) {
      semanticTracker.recordUsage(sc.type as any, Math.round(sc.templateId), 1);
    }
  }

  let semCursorSec = 0;
  let prevSemType: string | undefined;
  let prevSemTpl: number | undefined;
  const semanticallyAnchoredScenes = preFinalize.cohesiveScenes.map((sc, idx) => {
    const dur = sc.duration ?? baseDur;
    const scStart = semCursorSec;
    const scEnd = semCursorSec + dur;
    semCursorSec = scEnd;

    const ev = resolveEvidenceNodeForScene(resolvedEvidenceGraph, sc, scStart, scEnd);
    const sType = (sc.type || 'title') as any;
    const roleGuess =
      sType === 'cta'
        ? 'closing_cta'
        : idx === 0
          ? 'hook'
          : sType === 'list'
            ? 'step_list'
            : sType === 'stat'
              ? 'stat_highlight'
              : sType === 'media'
                ? 'media_showcase'
                : 'emphasis_card';

    const semPick = pickSemanticTemplateWithReason({
      sceneType: sType,
      role: roleGuess,
      videoStyle: params.videoStyle,
      format: effectiveFormat,
      visualRole: ev?.visualRole,
      motionLevel: sc.isSilentGameplay ? 'high' : ev?.motionLevel,
      aspectType: ev?.aspectType,
      extractedNumbers: ev?.extractedNumbers,
      speechText: sc.speechMatch || ev?.transcriptText || sc.title,
      visualKindHint:
        ev?.motionLevel === 'high' ? 'action' : ev?.motionLevel === 'low' ? 'static_screen' : 'balanced',
      requiredMediaSlots:
        sType === 'media' && Array.isArray(sc.mediaSlots) ? sc.mediaSlots.length : 1,
      manualTemplateLocked: sc.manualTemplateLocked,
      currentTemplateId: sc.templateId,
      prevTemplateId: prevSemTpl,
      prevSceneType: prevSemType as any,
      cursor: idx,
      tracker: semanticTracker,
      maxUsagePerTemplate: semanticMaxCap,
    });

    prevSemType = sType;
    prevSemTpl = sc.manualTemplateLocked ? sc.templateId : semPick.templateId;

    const nextMediaSlots =
      Array.isArray(sc.mediaSlots) && (semPick.recommendedFocusX !== undefined || semPick.recommendedFocusY !== undefined)
        ? sc.mediaSlots.map((sl) => ({
            ...sl,
            focusX: sl.focusX ?? semPick.recommendedFocusX,
            focusY: sl.focusY ?? semPick.recommendedFocusY,
          }))
        : sc.mediaSlots;

    return {
      ...sc,
      templateId: sc.manualTemplateLocked ? sc.templateId : semPick.templateId,
      evidenceId: sc.evidenceId ?? ev?.sceneId,
      templateReason: sc.templateReason || semPick.templateReason,
      fit: sc.fit ?? semPick.recommendedFit,
      layout: sc.layout ?? semPick.recommendedLayout,
      mediaSlots: nextMediaSlots,
    };
  });

  onProgress?.({ percent: 95, detail: 'Nefes boşlukları ve kurallar kilitleniyor' });

  const result = finalizeTightenAndPrioritize({
    ctx,
    params,
    effectiveFormat,
    subtitles,
    resolvedEvidenceGraph,
    semanticallyAnchoredScenes,
    audioPlacements: preFinalize.audioPlacements,
  });

  onProgress?.({ percent: 100, detail: `${result.scenes?.length ?? 0} sahneli iskelet hazır` });
  return result;
}

interface LocalPlanContext {
  isEn: boolean;
  isShort: boolean;
  effectiveFormat: VideoFormat;
  pacing: ReturnType<typeof getFormatPacingProfile>;
  baseDur: number;
  targetBeatSec: number;
  sceneBudget: { minScenes: number; targetScenes: number; maxScenes: number };
  subtitles: SubtitleSegment[];
  transitionFamily: ReturnType<typeof selectTransitionFamily>;
  copyInsights: ReturnType<typeof buildLocalCopyInsights>;
  allowSilentBreaks: boolean;
  isFast: boolean;
  excludeTagsLower: string[];
  getClipSpeechText: (clip: SpeechClip, winOffsetStart?: number, winOffsetEnd?: number) => string;
  contentCardByMediaId: Map<string, MediaContentCard>;
  visualById: Map<string, MediaItem>;
  timedIntents: TimedSceneIntent[];
  remainingImages: MediaItem[];
  videoDurationById: Map<string, number>;
  lastUsedSourceRatioByMedia: Map<string, number>;
  usedClipIds: Set<string>;
  usedImageIds: Set<string>;
  scenes: DirectorPlanSceneRaw[];
  planSeed: number;
  templateTracker: ReturnType<typeof createTemplateVarietyTracker>;
  trackerMaxUsage: number;
  prevTemplateId: number | undefined;
  prevSceneType: DirectorPlanSceneRaw['type'] | undefined;
  prevTransition: string | undefined;
  tCursor: number;
  openerDur: number;
  reservedClimaxClip: VirtualVideoClip | undefined;
  clipStartBySceneMap: Map<string, number>;
  clipLeadGapById: Map<string, number>;
  silentBreakCount: number;
  maxHorizontalSilentBreaks: number;
  buildCleanTopicTypographyScene: (paramsTopic: {
    speechClip?: SpeechClip;
    boundClipId?: string;
    topicText: string;
    dur: number;
    idx: number;
    subWinStartSec?: number;
    subWinEndSec?: number;
    reason: string;
    isChapterShift?: boolean;
    intent?: TimedSceneIntent;
  }) => DirectorPlanSceneRaw;
}

function prepareLocalPlanContext(args: {
  params: Stage03PlanInput;
  isEn: boolean;
  isShort: boolean;
  effectiveFormat: VideoFormat;
  pacing: ReturnType<typeof getFormatPacingProfile>;
  baseDur: number;
  targetBeatSec: number;
  sceneBudget: { minScenes: number; targetScenes: number; maxScenes: number };
  subtitles: SubtitleSegment[];
  transitionFamily: ReturnType<typeof selectTransitionFamily>;
  scriptAlignment: ReturnType<typeof alignPromptToTranscript>;
  copyInsights: ReturnType<typeof buildLocalCopyInsights>;
}): LocalPlanContext {
  const {
    params,
    isEn,
    isShort,
    effectiveFormat,
    pacing,
    baseDur,
    targetBeatSec,
    sceneBudget,
    subtitles,
    transitionFamily,
    copyInsights,
  } = args;

  const allowSilentBreaks =
    !params.rulebook.noSilentBreaks &&
    !/(?:hiç\s+boşluk|kesintisiz\s+konuşma|nefes\s+boşluğu\s+olmasın)/i.test(params.userPrompt || '');
  const isFast =
    params.rulebook.tempo === 'fast' ||
    /(?:durmadan|peş\s*peşe|sürekli\s+konuşma)/i.test(params.userPrompt || '');

  const sortedSubtitles = [...subtitles].sort((a, b) => a.startSec - b.startSec);
  const subtitlesByClipId = new Map<string, SubtitleSegment[]>();
  for (const s of sortedSubtitles) {
    if (!s.clipId) continue;
    let bucket = subtitlesByClipId.get(s.clipId);
    if (!bucket) {
      bucket = [];
      subtitlesByClipId.set(s.clipId, bucket);
    }
    bucket.push(s);
  }
  const contentCardByMediaId = new Map<string, MediaContentCard>();
  for (const c of params.contentCards) {
    if (!contentCardByMediaId.has(c.mediaId)) {
      contentCardByMediaId.set(c.mediaId, c);
    }
  }
  const visualById = new Map<string, MediaItem>();
  for (const v of params.visualItems) {
    visualById.set(v.id, v);
  }
  const timedIntents = Array.isArray(params.timedIntents) ? params.timedIntents : [];

  const getClipSpeechText = (clip: SpeechClip, winOffsetStart = 0, winOffsetEnd?: number): string => {
    const absStart = clip.timelineStartSec + winOffsetStart;
    const absEnd =
      winOffsetEnd !== undefined
        ? clip.timelineStartSec + winOffsetEnd
        : clip.timelineStartSec + clip.durationSec;

    const candidateSegs = subtitlesByClipId.get(clip.id) ?? sortedSubtitles;
    const clipSegs: SubtitleSegment[] = [];
    for (let i = 0; i < candidateSegs.length; i++) {
      const s = candidateSegs[i];
      if (s.startSec >= absEnd + 0.15) break;
      if (s.endSec <= absStart - 0.15) continue;
      if (
        s.clipId === clip.id ||
        (s.endSec > clip.timelineStartSec && s.startSec < clip.timelineStartSec + clip.durationSec)
      ) {
        clipSegs.push(s);
      }
    }

    if (clipSegs.length > 0) {
      return clipSegs
        .map((s) => s.words.map((w) => w.text).join(' '))
        .join(' ')
        .trim();
    }

    const fallbackClipSegs = subtitlesByClipId.get(clip.id) ?? [];
    return (
      fallbackClipSegs
        .map((s) => s.words.map((w) => w.text).join(' '))
        .join(' ')
        .trim() || clip.name
    );
  };

  const remainingImages = params.visualItems.filter((v) => v.kind === 'image');
  const videoDurationById = new Map<string, number>();
  for (const v of params.visualItems) {
    if (v.kind === 'video' && v.duration && Number.isFinite(v.duration)) {
      videoDurationById.set(v.id, v.duration);
    }
  }
  const lastUsedSourceRatioByMedia = new Map<string, number>();

  const usedClipIds = new Set<string>();
  const usedImageIds = new Set<string>();
  const scenes: DirectorPlanSceneRaw[] = [];
  const planSeed =
    (params.userPrompt || '').length * 31 +
    params.visualItems.length * 17 +
    params.speechClips.length * 13 +
    params.videoStyle.length * 7;
  const templateTracker = createTemplateVarietyTracker(planSeed);
  const trackerMaxUsage = getMaxTemplateUsageForSceneCount(Math.max(4, sceneBudget.targetScenes));

  const ctx: LocalPlanContext = {
    isEn,
    isShort,
    effectiveFormat,
    pacing,
    baseDur,
    targetBeatSec,
    sceneBudget,
    subtitles,
    transitionFamily,
    copyInsights,
    allowSilentBreaks,
    isFast,
    excludeTagsLower: (params.rulebook.excludeVisualTags ?? []).map((t) =>
      t.toLocaleLowerCase('tr-TR')
    ),
    getClipSpeechText,
    contentCardByMediaId,
    visualById,
    timedIntents,
    remainingImages,
    videoDurationById,
    lastUsedSourceRatioByMedia,
    usedClipIds,
    usedImageIds,
    scenes,
    planSeed,
    templateTracker,
    trackerMaxUsage,
    prevTemplateId: undefined,
    prevSceneType: undefined,
    prevTransition: undefined,
    tCursor: 0,
    openerDur: pacing.openerSec,
    reservedClimaxClip: undefined,
    clipStartBySceneMap: new Map<string, number>(),
    clipLeadGapById: new Map<string, number>(),
    silentBreakCount: 0,
    maxHorizontalSilentBreaks: Math.max(
      1,
      Math.floor(Math.max(0, sceneBudget.maxScenes - params.speechClips.length - 2) / 2)
    ),
    buildCleanTopicTypographyScene: (paramsTopic) => {
      const { role, sceneTypeHint, listStyleHint } = detectEditorialRoleFromText(paramsTopic.topicText);
      const transChoice = pickEnergyAlignedTransition({
        energy: params.rulebook.tempo === 'fast' ? 'high' : 'medium',
        isChapterShift: paramsTopic.isChapterShift,
        isShort,
        videoStyle: params.videoStyle,
        prevTransition: ctx.prevTransition,
        cursor: paramsTopic.idx,
        familyPool: transitionFamily.transitions,
      });
      const trans = transChoice.transition;

      const winStart = paramsTopic.subWinStartSec ?? paramsTopic.speechClip?.timelineStartSec ?? 0;
      const winEnd =
        paramsTopic.subWinEndSec ??
        (paramsTopic.speechClip ? paramsTopic.speechClip.timelineStartSec + paramsTopic.speechClip.durationSec : winStart + 5);

      const resolvedBoundClipId = paramsTopic.boundClipId ?? paramsTopic.speechClip?.id;
      const intentObj = paramsTopic.intent;
      const intentSubjectCap = intentObj?.subject
        ? sanitizeForbiddenWords(compactDisplayText(intentObj.subject, 58), params.rulebook)
        : '';
      const intentEvidenceList = (intentObj?.evidence ?? '')
        .split(/[;|]+/)
        .map((e) => sanitizeForbiddenWords(compactDisplayText(e.trim(), 48), params.rulebook))
        .filter(Boolean);
      const summaryCap = sanitizeForbiddenWords(
        summarizeSubtitleWindowForScene(subtitles, winStart, winEnd, params.rulebook, 68) ||
          (intentObj?.spokenText ? compactDisplayText(intentObj.spokenText, 68) : '') ||
          (subtitles.length === 0 ? copyInsights.subHeadline : ''),
        params.rulebook
      );

      let chosenType = sceneTypeHint;
      if (chosenType === ctx.prevSceneType && chosenType === 'cards') chosenType = 'list';
      else if (chosenType === 'list' && chosenType === ctx.prevSceneType) chosenType = 'cards';

      if (chosenType === 'stat' && copyInsights.stats.length > 0) {
        const st = copyInsights.stats[paramsTopic.idx % copyInsights.stats.length];
        const tpl = pickRoleBasedTemplate({
          role,
          sceneType: 'stat',
          videoStyle: params.videoStyle,
          isShort,
          prevTemplateId: ctx.prevTemplateId,
          prevSceneType: ctx.prevSceneType as any,
          cursor: paramsTopic.idx,
          tracker: templateTracker,
          maxUsagePerTemplate: trackerMaxUsage,
        });
        ctx.prevTemplateId = tpl;
        ctx.prevSceneType = 'stat';
        ctx.prevTransition = trans;
        return {
          type: 'stat',
          templateId: tpl,
          kicker: isEn ? 'KEY METRIC' : 'ÖNE ÇIKAN VERİ',
          title: intentSubjectCap || st.label,
          subtitle: summaryCap || copyInsights.subHeadline,
          value: st.value,
          suffix: st.suffix,
          unitLabel: st.label,
          barProgress: Math.min(100, Math.max(25, st.value <= 100 ? st.value : 85)),
          showBar: true,
          duration: round3(paramsTopic.dur),
          transition: trans,
          transitionDuration: transChoice.durationSec,
          speechClipId: resolvedBoundClipId,
          speechClipIds: paramsTopic.speechClip ? [paramsTopic.speechClip.id] : undefined,
          speechMatch: summaryCap || undefined,
          visualSelectionReason: paramsTopic.reason,
          matchConfidence: 'high',
          matchConfidenceScore: 0.86,
          aiEnhanceCandidate: true,
        };
      }

      if (chosenType === 'cards') {
        const tpl = pickRoleBasedTemplate({
          role,
          sceneType: 'cards',
          videoStyle: params.videoStyle,
          isShort,
          prevTemplateId: ctx.prevTemplateId,
          prevSceneType: ctx.prevSceneType as any,
          cursor: paramsTopic.idx,
          tracker: templateTracker,
          maxUsagePerTemplate: trackerMaxUsage,
        });
        ctx.prevTemplateId = tpl;
        ctx.prevSceneType = 'cards';
        ctx.prevTransition = trans;
        const pts =
          intentEvidenceList.length >= 2
            ? intentEvidenceList.slice(0, 3)
            : copyInsights.actionPoints.length >= 2
              ? copyInsights.actionPoints.slice(0, 3)
              : isEn
                ? ['Main Idea', 'Critical Detail', 'Clear Outcome']
                : ['Ana Fikir', 'Kritik Detay', 'Somut Sonuç'];
        return {
          type: 'cards',
          templateId: tpl,
          kicker: isEn
            ? role === 'comparison'
              ? 'COMPARISON'
              : 'KEY POINTS'
            : role === 'comparison'
              ? 'KARŞILAŞTIRMA'
              : 'ANA NOKTALAR',
          title: summaryCap || intentSubjectCap || copyInsights.shortHeadline,
          subtitle: intentObj?.context || copyInsights.subHeadline,
          duration: round3(paramsTopic.dur),
          transition: trans,
          transitionDuration: transChoice.durationSec,
          speechClipId: resolvedBoundClipId,
          speechClipIds: paramsTopic.speechClip ? [paramsTopic.speechClip.id] : undefined,
          speechMatch: summaryCap || undefined,
          visualSelectionReason: paramsTopic.reason,
          cards: pts.map((pt, ci) => ({
            label: role === 'comparison'
              ? isEn
                ? ci === 0
                  ? 'BEFORE'
                  : ci === 1
                    ? 'AFTER'
                    : 'RESULT'
                : ci === 0
                  ? 'ÖNCE'
                  : ci === 1
                    ? 'SONRA'
                    : 'SONUÇ'
              : `0${ci + 1}`,
            title: pt,
            description: copyInsights.keywords[ci]
              ? isEn
                ? `${copyInsights.keywords[ci]} in focus`
                : `${copyInsights.keywords[ci]} odaklı bölüm`
              : isEn
                ? 'Featured key point'
                : 'Öne çıkan temel vurgu',
          })),
          matchConfidence: 'high',
          matchConfidenceScore: 0.85,
          aiEnhanceCandidate: true,
        };
      }

      const listTpl = pickRoleBasedTemplate({
        role,
        sceneType: 'list',
        videoStyle: params.videoStyle,
        isShort,
        prevTemplateId: ctx.prevTemplateId,
        prevSceneType: ctx.prevSceneType as any,
        cursor: paramsTopic.idx,
        tracker: templateTracker,
        maxUsagePerTemplate: trackerMaxUsage,
      });
      ctx.prevTemplateId = listTpl;
      ctx.prevSceneType = 'list';
      ctx.prevTransition = trans;
      const items = (
        intentEvidenceList.length >= 2
          ? intentEvidenceList.slice(0, 4)
          : copyInsights.actionPoints.length >= 2
            ? copyInsights.actionPoints.slice(0, 4)
            : isEn
              ? ['Intro & Context', 'Core Detail', 'Key Takeaway']
              : ['Giriş ve Bağlam', 'Temel Ayrıntı', 'Uygulama ve Sonuç']
      ).map((pt, li) => ({
        title: pt,
        value:
          listStyleHint === 'comparison'
            ? isEn
              ? li % 2 === 0
                ? 'Pro'
                : 'Tip'
              : li % 2 === 0
                ? 'Artı'
                : 'Öneri'
            : isEn
              ? `Step ${li + 1}`
              : `${li + 1}. Adım`,
      }));
      return {
        type: 'list',
        templateId: listTpl,
        style: listStyleHint ?? 'numbered',
        kicker: isEn
          ? role === 'comparison'
            ? 'COMPARISON'
            : 'STEP BY STEP'
          : role === 'comparison'
            ? 'KIYASLAMA'
            : 'ADIM ADIM',
        title: summaryCap || intentSubjectCap || copyInsights.shortHeadline,
        subtitle: intentObj?.context || copyInsights.subHeadline,
        duration: round3(paramsTopic.dur),
        transition: trans,
        transitionDuration: transChoice.durationSec,
        speechClipId: resolvedBoundClipId,
        speechClipIds: paramsTopic.speechClip ? [paramsTopic.speechClip.id] : undefined,
        speechMatch: summaryCap || undefined,
        visualSelectionReason: paramsTopic.reason,
        items,
        matchConfidence: 'high',
        matchConfidenceScore: 0.84,
        aiEnhanceCandidate: true,
      };
    },
  };

  // --- ACT 1: ATTENTION HOOK ---
  const openerTpl = pickRoleBasedTemplate({
    role: 'hook',
    sceneType: 'title',
    videoStyle: params.videoStyle,
    isShort,
    prevTemplateId: ctx.prevTemplateId,
    prevSceneType: ctx.prevSceneType as any,
    cursor: 0,
    tracker: templateTracker,
    maxUsagePerTemplate: trackerMaxUsage,
  });
  const openerTransChoice = pickEnergyAlignedTransition({
    energy: 'high',
    isShort,
    videoStyle: params.videoStyle,
    prevTransition: ctx.prevTransition,
    cursor: 0,
    familyPool: transitionFamily.transitions,
  });
  scenes.push({
    type: 'title',
    templateId: openerTpl,
    kicker: isEn
      ? params.videoStyle === 'tutorial'
        ? 'GUIDE'
        : params.videoStyle === 'documentary'
          ? 'CASE FILE'
          : isShort
            ? "DON'T MISS"
            : 'STARTING NOW'
      : params.videoStyle === 'tutorial'
        ? 'REHBER'
        : params.videoStyle === 'documentary'
          ? 'DOSYA'
          : isShort
            ? 'KAÇIRMA'
            : 'BAŞLIYORUZ',
    title: copyInsights.shortHeadline,
    subtitle: copyInsights.subHeadline,
    duration: ctx.openerDur,
    transition: openerTransChoice.transition,
    transitionDuration: openerTransChoice.durationSec,
    textAnimation: isShort ? 'wordBounce' : 'maskSlide',
    motionStyle: isShort ? 'sharp' : 'smooth',
    visualSelectionReason: 'İlk saniyelerde izleyici dikkatini yakalayan yüksek etkili açılış kancası.',
    matchConfidence: 'high',
    matchConfidenceScore: 0.9,
    aiEnhanceCandidate: true,
  });
  ctx.prevTemplateId = openerTpl;
  ctx.prevSceneType = 'title';
  ctx.prevTransition = openerTransChoice.transition;
  ctx.tCursor = round3(ctx.tCursor + ctx.openerDur);

  const eligibleEnergyClips = [...params.virtualClips]
    .filter((vc) => {
      if (vc.hasSpeech) return false;
      const visItem = ctx.visualById.get(vc.mediaId);
      if (visItem?.isTemporaryStock && visItem.stockAttribution?.lowConfidence) return false;
      const tagL = (vc.contentTag ?? '').toLocaleLowerCase('tr-TR');
      if (ctx.excludeTagsLower.some((ex) => tagL.includes(ex))) return false;
      return (vc.energyScore ?? 0) >= 0.62 || vc.energyLevel === 'high';
    })
    .sort((a, b) => (b.energyScore ?? 0.5) - (a.energyScore ?? 0.5));

  let openingTeaserClip: VirtualVideoClip | undefined;
  if (eligibleEnergyClips.length >= 2) {
    openingTeaserClip = eligibleEnergyClips[0];
    ctx.reservedClimaxClip = eligibleEnergyClips[1];
  } else if (eligibleEnergyClips.length === 1) {
    if (params.speechClips.length >= 2) {
      ctx.reservedClimaxClip = eligibleEnergyClips[0];
    } else {
      openingTeaserClip = eligibleEnergyClips[0];
    }
  }

  if (
    openingTeaserClip &&
    !params.rulebook.skipAllVisuals &&
    allowSilentBreaks &&
    !isFast &&
    params.speechClips.length > 0 &&
    (isShort || openingTeaserClip.durationSec >= 4.2)
  ) {
    usedClipIds.add(openingTeaserClip.id);
    const teaserDur = round3(
      isShort
        ? Math.max(2.1, Math.min(2.6, openingTeaserClip.durationSec))
        : Math.max(pacing.minSceneSec, Math.min(8.0, openingTeaserClip.durationSec))
    );
    const teaserTrans = pickEnergyAlignedTransition({
      energy: 'high',
      isShort,
      videoStyle: params.videoStyle,
      prevTransition: ctx.prevTransition,
      cursor: scenes.length,
      familyPool: transitionFamily.transitions,
    });
    const teaserTpl = pickRoleBasedTemplate({
      role: 'hook',
      sceneType: 'media',
      videoStyle: params.videoStyle,
      isShort,
      visualKindHint: openingTeaserClip.visualKindHint,
      prevTemplateId: ctx.prevTemplateId,
      prevSceneType: ctx.prevSceneType as any,
      cursor: scenes.length,
      requiredMediaSlots: 1,
      tracker: templateTracker,
      maxUsagePerTemplate: trackerMaxUsage,
    });
    const isStockTeaser = Boolean(ctx.visualById.get(openingTeaserClip.mediaId)?.isTemporaryStock);
    scenes.push({
      type: 'media',
      templateId: teaserTpl,
      title: cleanDisplayTitle(
        openingTeaserClip.displayName,
        params.mediaNotes[openingTeaserClip.mediaId]?.note,
        isStockTeaser ? '' : openingTeaserClip.contentTag || (isEn ? 'Featured Moment' : 'Öne Çıkan An'),
        isStockTeaser
      ),
      subtitle: isStockTeaser ? '' : openingTeaserClip.description,
      duration: teaserDur,
      transition: teaserTrans.transition,
      transitionDuration: teaserTrans.durationSec,
      topicTag: openingTeaserClip.contentTag || 'oynanış',
      isSilentGameplay: true,
      speechMatch: 'Konuşma öncesi yüksek enerjili kanca kesiti',
      visualSelectionReason:
        'İlk 3–6 saniyede dikkati kilitlemek için en yüksek enerjili kesitlerden biri açılış kancasına yerleştirildi.',
      fit: 'contain',
      layout: 'framed',
      showCaption: false,
      matchConfidence: openingTeaserClip.confidenceLevel ?? 'high',
      matchConfidenceScore: openingTeaserClip.confidenceScore ?? 0.86,
      mediaSlots: [
        {
          mediaId: openingTeaserClip.mediaId,
          fileName: openingTeaserClip.fileName,
          startOffset: openingTeaserClip.startSec,
          muteVideo: false,
          contentTag: openingTeaserClip.contentTag,
        },
      ],
    });
    ctx.prevTemplateId = teaserTpl;
    ctx.prevSceneType = 'media';
    ctx.prevTransition = teaserTrans.transition;
    ctx.tCursor = round3(ctx.tCursor + teaserDur);
  }

  return ctx;
}

function processSpeechWindowStep(args: {
  ctx: LocalPlanContext;
  params: Stage03PlanInput;
  clip: SpeechClip;
  si: number;
  sub: number;
  speechWindows: ReturnType<typeof buildSpeechBoundSceneWindows>;
  clipPlayStartSec: number;
  clipLeadGap: number;
  clipNarrativeProgress: number;
  clipWindowOffset: Map<string, number>;
  spokenReservations: ReturnType<typeof buildSpokenMediaReservationMap>;
  usedPickSignaturesThisClip: Set<string>;
}): void {
  const {
    ctx,
    params,
    clip,
    si,
    sub,
    speechWindows,
    clipLeadGap,
    clipNarrativeProgress,
    clipWindowOffset,
    spokenReservations,
    usedPickSignaturesThisClip,
  } = args;

  const MIN_STRICT_MATCH_SCORE = 0.25;
  const win = speechWindows[sub];
  const winDur = round3(
    Math.max(
      2.0,
      Math.min(30, sub === 0 ? clipLeadGap + win.durationSec : win.durationSec)
    )
  );
  const subOffsetStart = win.relStartSec;
  const subOffsetEnd = Math.min(clip.durationSec, win.relEndSec);
  const absWinStart = clip.timelineStartSec + subOffsetStart;
  const absWinEnd = clip.timelineStartSec + subOffsetEnd;
  let overlappingIntent: TimedSceneIntent | undefined;
  let bestIntentOverlap = 0;
  for (const ti of ctx.timedIntents) {
    const ov = Math.min(ti.end, absWinEnd) - Math.max(ti.start, absWinStart);
    const clipBoost = ti.speechClipId && ti.speechClipId === clip.id ? 0.25 : 0;
    if (ov > 0.08 && ov + clipBoost > bestIntentOverlap) {
      bestIntentOverlap = ov + clipBoost;
      overlappingIntent = ti;
    }
  }
  const subTopicText =
    win.matchedClause?.matchedText ||
    win.speechText ||
    ctx.getClipSpeechText(clip, subOffsetStart, subOffsetEnd) ||
    overlappingIntent?.spokenText ||
    clip.name;
  const scoringTopicText = overlappingIntent
    ? `${subTopicText} ${overlappingIntent.subject} ${overlappingIntent.action} ${overlappingIntent.context}`.trim()
    : subTopicText;
  const subNarrativeProgress = Math.min(
    0.95,
    clipNarrativeProgress + (sub / Math.max(1, speechWindows.length)) * 0.14
  );

  type VisualCandidate =
    | { kind: 'video'; clip: VirtualVideoClip; score: number; reason: string }
    | { kind: 'image'; item: MediaItem; card?: MediaContentCard; score: number; reason: string };

  const candidates: VisualCandidate[] = [];
  const currentWindowIdx = (clipWindowOffset.get(clip.id) ?? 0) + sub;
  if (!params.rulebook.skipAllVisuals && params.visualItems.length > 0) {
    for (const vc of params.virtualClips) {
      if (ctx.usedClipIds.has(vc.id)) continue;
      if (ctx.reservedClimaxClip && vc.id === ctx.reservedClimaxClip.id) continue;
      if (usedPickSignaturesThisClip.has(`vc:${vc.id}`)) continue;
      if (isMediaReservedForLaterScene(vc.mediaId, currentWindowIdx, spokenReservations)) continue;
      const visItem = ctx.visualById.get(vc.mediaId);
      const stockAttr = visItem?.isTemporaryStock ? visItem.stockAttribution : undefined;
      if (
        visItem?.isTemporaryStock &&
        (stockAttr?.lowConfidence === true ||
          (typeof stockAttr?.confidence === 'number' && stockAttr.confidence < 0.35))
      ) {
        continue;
      }
      const stockSafeName = stockAttr
        ? (stockAttr.description ?? vc.description ?? vc.contentTag ?? '')
        : vc.displayName;
      const res = scoreVisualFourSignals({
        topicText: scoringTopicText,
        subtopics: params.rulebook.subtopics,
        format: params.format,
        sceneNarrativeProgress: subNarrativeProgress,
        rulebook: params.rulebook,
        candidate: {
          kind: 'video',
          displayName: stockSafeName,
          contentTag: vc.contentTag,
          keywords: stockAttr?.tags?.length ? stockAttr.tags : vc.keywords,
          summary: stockAttr?.description ?? vc.description,
          visualKindHint: vc.visualKindHint,
          energyLevel: vc.energyLevel,
          confidenceLevel: vc.confidenceLevel,
          confidenceScore: vc.confidenceScore,
          startSec: vc.startSec,
          sourceDurationSec: ctx.videoDurationById.get(vc.mediaId),
        },
        lastUsedSourceTimeRatio: ctx.lastUsedSourceRatioByMedia.get(vc.mediaId),
      });
      if (
        visItem?.isTemporaryStock &&
        vc.confidenceLevel === 'uncertain' &&
        res.signals.visionTagScore === 0 &&
        res.signals.stemSynonymScore < 0.08
      ) {
        continue;
      }
      if (res.totalScore >= MIN_STRICT_MATCH_SCORE) {
        candidates.push({ kind: 'video', clip: vc, score: res.totalScore, reason: res.reasonText });
      }
    }
    for (const img of ctx.remainingImages) {
      if (ctx.usedImageIds.has(img.id)) continue;
      if (usedPickSignaturesThisClip.has(`img:${img.id}`)) continue;
      if (isMediaReservedForLaterScene(img.id, currentWindowIdx, spokenReservations)) continue;
      const stockAttr = img.isTemporaryStock ? img.stockAttribution : undefined;
      if (
        img.isTemporaryStock &&
        (stockAttr?.lowConfidence === true ||
          (typeof stockAttr?.confidence === 'number' && stockAttr.confidence < 0.35))
      ) {
        continue;
      }
      const card = ctx.contentCardByMediaId.get(img.id);
      const stockSafeName = stockAttr
        ? (stockAttr.description ?? card?.summary ?? card?.contentTag ?? '')
        : card?.displayName ?? '';
      const res = scoreVisualFourSignals({
        topicText: scoringTopicText,
        subtopics: params.rulebook.subtopics,
        format: params.format,
        sceneNarrativeProgress: subNarrativeProgress,
        rulebook: params.rulebook,
        candidate: {
          kind: 'image',
          displayName: stockSafeName,
          contentTag: card?.contentTag,
          keywords: stockAttr?.tags?.length ? stockAttr.tags : card?.keywords,
          summary: stockAttr?.description ?? card?.summary ?? params.mediaNotes[img.id]?.note,
          visualKindHint: card?.visualKindHint,
          energyLevel: card?.energyLevel,
          confidenceLevel: card?.confidenceLevel,
          confidenceScore: card?.confidenceScore,
          width: img.width,
          height: img.height,
        },
      });
      if (
        img.isTemporaryStock &&
        card?.confidenceLevel === 'uncertain' &&
        res.signals.visionTagScore === 0 &&
        res.signals.stemSynonymScore < 0.08
      ) {
        continue;
      }
      if (res.totalScore >= MIN_STRICT_MATCH_SCORE) {
        candidates.push({ kind: 'image', item: img, card, score: res.totalScore, reason: res.reasonText });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
  }

  const attachedIds = sub === 0 ? [clip.id] : undefined;
  const pick = candidates[0];

  if (!pick) {
    ctx.scenes.push(
      ctx.buildCleanTopicTypographyScene({
        speechClip: sub === 0 ? clip : undefined,
        boundClipId: clip.id,
        topicText: subTopicText,
        dur: winDur,
        idx: ctx.scenes.length,
        subWinStartSec: clip.timelineStartSec + subOffsetStart,
        subWinEndSec: clip.timelineStartSec + subOffsetEnd,
        isChapterShift: sub === 0 && si > 0,
        intent: overlappingIntent,
        reason:
          params.visualItems.length === 0
            ? 'Görsel yüklenmediği için cümle sınırına hizalı konuşma tipografisi seçildi.'
            : 'Bu bölümdeki konuşmayla yüksek güvenli görsel eşleşmediğinden alakasız stok video yerine ilgili grafik/metin kartı üretildi.',
      })
    );
    ctx.tCursor = round3(ctx.tCursor + winDur);
    return;
  }

  if (pick.kind === 'video') {
    const vc = pick.clip;
    ctx.usedClipIds.add(vc.id);
    usedPickSignaturesThisClip.add(`vc:${vc.id}`);
    const srcDur = ctx.videoDurationById.get(vc.mediaId);
    if (srcDur && srcDur > 1) {
      ctx.lastUsedSourceRatioByMedia.set(vc.mediaId, Math.max(0, Math.min(1, vc.startSec / srcDur)));
    }

    const transChoice = pickEnergyAlignedTransition({
      energy: vc.energyLevel ?? 'medium',
      isChapterShift: sub === 0 && si > 0,
      isShort: ctx.isShort,
      videoStyle: params.videoStyle,
      prevTransition: ctx.prevTransition,
      cursor: ctx.scenes.length,
      familyPool: ctx.transitionFamily.transitions,
    });
    const tpl = pickRoleBasedTemplate({
      role: 'media_showcase',
      sceneType: 'media',
      videoStyle: params.videoStyle,
      isShort: ctx.isShort,
      visualKindHint: vc.visualKindHint,
      prevTemplateId: ctx.prevTemplateId,
      prevSceneType: ctx.prevSceneType as any,
      cursor: ctx.scenes.length,
      requiredMediaSlots: 1,
      tracker: ctx.templateTracker,
      maxUsagePerTemplate: ctx.trackerMaxUsage,
    });

    const isStockClip = Boolean(ctx.visualById.get(vc.mediaId)?.isTemporaryStock);
    ctx.scenes.push({
      type: 'media',
      templateId: tpl,
      title: cleanDisplayTitle(
        vc.displayName || '',
        params.mediaNotes[vc.mediaId]?.note,
        subTopicText ? compactDisplayText(subTopicText, 52, 'title') : (isStockClip ? '' : vc.contentTag || ''),
        isStockClip
      ),
      subtitle: isStockClip ? '' : vc.description,
      duration: winDur,
      transition: transChoice.transition,
      transitionDuration: transChoice.durationSec,
      topicTag: vc.contentTag,
      speechClipId: clip.id,
      speechClipIds: attachedIds,
      speechMatch: compactDisplayText(subTopicText, 76),
      visualSelectionReason: `4-sinyal eşleşme (%${Math.round(Math.min(99, pick.score * 100))}): ${pick.reason}.`,
      isSilentGameplay: false,
      fit: 'contain',
      layout: 'framed',
      showCaption: true,
      matchConfidence: pick.score >= 0.48 ? 'high' : 'uncertain',
      matchConfidenceScore: Math.min(0.96, round3(0.42 + pick.score * 0.52)),
      aiEnhanceCandidate: pick.score < 0.54,
      mediaSlots: [
        {
          mediaId: vc.mediaId,
          fileName: vc.fileName,
          startOffset: vc.startSec,
          muteVideo: true,
          contentTag: vc.contentTag,
        },
      ],
    });
    ctx.prevTemplateId = tpl;
    ctx.prevSceneType = 'media';
    ctx.prevTransition = transChoice.transition;
    ctx.tCursor = round3(ctx.tCursor + winDur);
  } else {
    const { item: img, card } = pick;
    ctx.usedImageIds.add(img.id);
    usedPickSignaturesThisClip.add(`img:${img.id}`);
    const isPortrait = Boolean(img.height && img.width && img.height > img.width);
    const transChoice = pickEnergyAlignedTransition({
      energy: card?.energyLevel ?? 'medium',
      isChapterShift: sub === 0 && si > 0,
      isShort: ctx.isShort,
      videoStyle: params.videoStyle,
      prevTransition: ctx.prevTransition,
      cursor: ctx.scenes.length,
      familyPool: ctx.transitionFamily.transitions,
    });
    const tpl = pickRoleBasedTemplate({
      role: 'media_showcase',
      sceneType: 'media',
      videoStyle: params.videoStyle,
      isShort: ctx.isShort,
      isPortraitMedia: isPortrait,
      visualKindHint: card?.visualKindHint ?? 'static_screen',
      prevTemplateId: ctx.prevTemplateId,
      prevSceneType: ctx.prevSceneType as any,
      cursor: ctx.scenes.length,
      requiredMediaSlots: 1,
      tracker: ctx.templateTracker,
      maxUsagePerTemplate: ctx.trackerMaxUsage,
    });
    const meta = params.mediaNotes[img.id];
    const isStockImg = Boolean(img.isTemporaryStock);
    ctx.scenes.push({
      type: 'media',
      templateId: tpl,
      title: cleanDisplayTitle(
        meta?.displayName || card?.displayName || '',
        meta?.note || card?.summary,
        subTopicText ? compactDisplayText(subTopicText, 52, 'title') : (isStockImg ? '' : card?.contentTag || ''),
        isStockImg
      ),
      subtitle: isStockImg ? '' : (card?.summary || meta?.note || ''),
      duration: winDur,
      transition: transChoice.transition,
      transitionDuration: transChoice.durationSec,
      topicTag: card?.contentTag,
      speechClipId: clip.id,
      speechClipIds: attachedIds,
      speechMatch: compactDisplayText(subTopicText, 76),
      visualSelectionReason: `4-sinyal eşleşme (%${Math.round(Math.min(99, pick.score * 100))}): ${pick.reason}.`,
      fit: 'contain',
      layout: 'framed',
      showCaption: true,
      matchConfidence: pick.score >= 0.45 ? 'high' : 'uncertain',
      matchConfidenceScore: Math.min(0.96, round3(0.42 + pick.score * 0.52)),
      aiEnhanceCandidate: pick.score < 0.54,
      mediaSlots: [
        {
          mediaId: img.id,
          fileName: img.name,
          muteVideo: false,
          contentTag: card?.contentTag,
        },
      ],
    });
    ctx.prevTemplateId = tpl;
    ctx.prevSceneType = 'media';
    ctx.prevTransition = transChoice.transition;
    ctx.tCursor = round3(ctx.tCursor + winDur);
  }
}

function insertSilentInterludeAfterClip(args: {
  ctx: LocalPlanContext;
  params: Stage03PlanInput;
  si: number;
  speechClipsCount: number;
}): void {
  const { ctx, params, si, speechClipsCount } = args;
  const nextUnusedHigh = params.virtualClips.find((vc) => {
    if (ctx.usedClipIds.has(vc.id)) return false;
    if (ctx.reservedClimaxClip && vc.id === ctx.reservedClimaxClip.id) return false;
    if (vc.keepOriginalAudio === false) return false;
    const visItem = ctx.visualById.get(vc.mediaId);
    if (visItem?.isTemporaryStock && visItem.stockAttribution?.lowConfidence) return false;
    if (ctx.excludeTagsLower.some((ex) => (vc.contentTag ?? '').toLocaleLowerCase('tr-TR').includes(ex))) {
      return false;
    }
    return (vc.energyScore ?? 0) >= 0.56 || vc.energyLevel === 'high' || vc.visualKindHint === 'action';
  });
  if (
    nextUnusedHigh &&
    ctx.allowSilentBreaks &&
    !ctx.isFast &&
    !params.rulebook.skipAllVisuals &&
    si < speechClipsCount - 1 &&
    (ctx.isShort ||
      (nextUnusedHigh.durationSec >= 4.0 && ctx.silentBreakCount < ctx.maxHorizontalSilentBreaks))
  ) {
    ctx.usedClipIds.add(nextUnusedHigh.id);
    ctx.silentBreakCount += 1;
    const breakDur = round3(
      ctx.isShort
        ? Math.max(2.2, Math.min(3.2, nextUnusedHigh.durationSec))
        : Math.max(ctx.pacing.minSceneSec, Math.min(8.5, nextUnusedHigh.durationSec))
    );
    const breakTrans = pickEnergyAlignedTransition({
      energy: 'high',
      isShort: ctx.isShort,
      videoStyle: params.videoStyle,
      prevTransition: ctx.prevTransition,
      cursor: ctx.scenes.length,
      familyPool: ctx.transitionFamily.transitions,
    });
    const breakTpl = pickRoleBasedTemplate({
      role: 'media_showcase',
      sceneType: 'media',
      videoStyle: params.videoStyle,
      isShort: ctx.isShort,
      visualKindHint: 'action',
      prevTemplateId: ctx.prevTemplateId,
      prevSceneType: ctx.prevSceneType as any,
      cursor: ctx.scenes.length,
      requiredMediaSlots: 1,
      tracker: ctx.templateTracker,
      maxUsagePerTemplate: ctx.trackerMaxUsage,
    });
    const isStockBreak = Boolean(ctx.visualById.get(nextUnusedHigh.mediaId)?.isTemporaryStock);
    ctx.scenes.push({
      type: 'media',
      templateId: breakTpl,
      title: cleanDisplayTitle(
        nextUnusedHigh.displayName,
        params.mediaNotes[nextUnusedHigh.mediaId]?.note,
        isStockBreak ? '' : nextUnusedHigh.contentTag || 'Oynanış Anı',
        isStockBreak
      ),
      subtitle: isStockBreak ? '' : nextUnusedHigh.description,
      duration: breakDur,
      transition: breakTrans.transition,
      transitionDuration: breakTrans.durationSec,
      topicTag: nextUnusedHigh.contentTag || 'oynanış',
      isSilentGameplay: true,
      speechMatch: 'Konuşmasız yüksek enerjili oynanış / tepki molası (orijinal ses + müzik)',
      visualSelectionReason:
        'Anlatım blokları arasında izleyiciye nefes alanı açan tempolu oynanış/tepki molası olarak yerleştirildi.',
      fit: 'contain',
      layout: 'framed',
      showCaption: false,
      matchConfidence: nextUnusedHigh.confidenceLevel ?? 'high',
      matchConfidenceScore: nextUnusedHigh.confidenceScore ?? 0.86,
      mediaSlots: [
        {
          mediaId: nextUnusedHigh.mediaId,
          fileName: nextUnusedHigh.fileName,
          startOffset: nextUnusedHigh.startSec,
          muteVideo: false,
          contentTag: nextUnusedHigh.contentTag,
        },
      ],
    });
    ctx.prevTemplateId = breakTpl;
    ctx.prevSceneType = 'media';
    ctx.prevTransition = breakTrans.transition;
    ctx.tCursor = round3(ctx.tCursor + breakDur);
  }
}

function insertPreFinaleClimax(args: {
  ctx: LocalPlanContext;
  params: Stage03PlanInput;
}): void {
  const { ctx, params } = args;
  const preFinaleClip =
    (ctx.reservedClimaxClip && !ctx.usedClipIds.has(ctx.reservedClimaxClip.id) ? ctx.reservedClimaxClip : undefined) ??
    params.virtualClips.find((vc) => {
      if (ctx.usedClipIds.has(vc.id)) return false;
      if (vc.keepOriginalAudio === false) return false;
      const visItem = ctx.visualById.get(vc.mediaId);
      if (visItem?.isTemporaryStock && visItem.stockAttribution?.lowConfidence) return false;
      if (ctx.excludeTagsLower.some((ex) => (vc.contentTag ?? '').toLocaleLowerCase('tr-TR').includes(ex))) {
        return false;
      }
      return (vc.energyScore ?? 0) >= 0.56 || vc.energyLevel === 'high';
    });

  if (
    preFinaleClip &&
    ctx.allowSilentBreaks &&
    !ctx.isFast &&
    !params.rulebook.skipAllVisuals &&
    (ctx.isShort || (preFinaleClip.durationSec >= 3.8 && ctx.scenes.length + 1 < ctx.sceneBudget.maxScenes))
  ) {
    ctx.usedClipIds.add(preFinaleClip.id);
    const hlDur = round3(
      ctx.isShort
        ? Math.max(2.4, Math.min(3.4, preFinaleClip.durationSec))
        : Math.max(ctx.pacing.minSceneSec, Math.min(8.5, preFinaleClip.durationSec))
    );
    const hlTrans = pickEnergyAlignedTransition({
      energy: 'high',
      isShort: ctx.isShort,
      videoStyle: params.videoStyle,
      prevTransition: ctx.prevTransition,
      cursor: ctx.scenes.length,
      familyPool: ctx.transitionFamily.transitions,
    });
    const hlTpl = pickRoleBasedTemplate({
      role: 'media_showcase',
      sceneType: 'media',
      videoStyle: params.videoStyle,
      isShort: ctx.isShort,
      visualKindHint: 'action',
      prevTemplateId: ctx.prevTemplateId,
      prevSceneType: ctx.prevSceneType as any,
      cursor: ctx.scenes.length,
      requiredMediaSlots: 1,
      tracker: ctx.templateTracker,
      maxUsagePerTemplate: ctx.trackerMaxUsage,
    });
    const isStockClimax = Boolean(ctx.visualById.get(preFinaleClip.mediaId)?.isTemporaryStock);
    ctx.scenes.push({
      type: 'media',
      templateId: hlTpl,
      title: cleanDisplayTitle(
        preFinaleClip.displayName,
        params.mediaNotes[preFinaleClip.mediaId]?.note,
        isStockClimax ? '' : preFinaleClip.contentTag || (ctx.isEn ? 'Climax Highlight' : 'Doruk Anı'),
        isStockClimax
      ),
      subtitle: isStockClimax ? '' : preFinaleClip.description,
      duration: hlDur,
      transition: hlTrans.transition,
      transitionDuration: hlTrans.durationSec,
      topicTag: preFinaleClip.contentTag || 'oynanış',
      isSilentGameplay: true,
      speechMatch: 'Final öncesi doruk / eğlenceli yüksek enerjili kesit',
      visualSelectionReason:
        'İzleyiciyi finale yüksek enerjiyle taşımak için en güçlü/eğlenceli kesit kapanış öncesine yerleştirildi.',
      fit: 'contain',
      layout: 'framed',
      showCaption: false,
      matchConfidence: 'high',
      matchConfidenceScore: 0.9,
      mediaSlots: [
        {
          mediaId: preFinaleClip.mediaId,
          fileName: preFinaleClip.fileName,
          startOffset: preFinaleClip.startSec,
          muteVideo: false,
          contentTag: preFinaleClip.contentTag,
        },
      ],
    });
    ctx.prevTemplateId = hlTpl;
    ctx.prevSceneType = 'media';
    ctx.prevTransition = hlTrans.transition;
    ctx.tCursor = round3(ctx.tCursor + hlDur);
  }
}

function appendNonSpeechScenes(args: {
  ctx: LocalPlanContext;
  params: Stage03PlanInput;
}): void {
  const { ctx, params } = args;
  const isLowConfStockItem = (v?: MediaItem) =>
    Boolean(
      v?.isTemporaryStock &&
        (v.stockAttribution?.lowConfidence === true ||
          (typeof v.stockAttribution?.confidence === 'number' && v.stockAttribution.confidence < 0.35))
    );
  const eligibleNonSpeechClips = [...params.virtualClips]
    .filter((vc) => !isLowConfStockItem(ctx.visualById.get(vc.mediaId)))
    .sort((a, b) => a.startSec - b.startSec);
  const eligibleNonSpeechImages = ctx.remainingImages.filter((img) => !isLowConfStockItem(img));

  if (
    params.visualItems.length > 0 &&
    !params.rulebook.skipAllVisuals &&
    (eligibleNonSpeechClips.length > 0 || eligibleNonSpeechImages.length > 0)
  ) {
    const clipsSorted = eligibleNonSpeechClips;
    const maxBodyScenes = Math.min(
      MAX_VISUAL_MONTAGE_GUARD,
      ctx.isShort ? 11 : Math.max(2, ctx.sceneBudget.maxScenes - 2)
    );
    let placedBodyScenes = 0;

    if (ctx.isShort) {
      for (const vc of clipsSorted.slice(0, 7)) {
        const dur = round3(Math.max(2.0, Math.min(3.4, vc.durationSec)));
        const transChoice = pickEnergyAlignedTransition({
          energy: vc.energyLevel ?? 'medium',
          isShort: ctx.isShort,
          videoStyle: params.videoStyle,
          prevTransition: ctx.prevTransition,
          cursor: ctx.scenes.length,
          familyPool: ctx.transitionFamily.transitions,
        });
        const tpl = pickRoleBasedTemplate({
          role: ctx.scenes.length === 1 ? 'hook' : 'media_showcase',
          sceneType: 'media',
          videoStyle: params.videoStyle,
          isShort: ctx.isShort,
          visualKindHint: vc.visualKindHint,
          prevTemplateId: ctx.prevTemplateId,
          prevSceneType: ctx.prevSceneType as any,
          cursor: ctx.scenes.length,
          requiredMediaSlots: 1,
          tracker: ctx.templateTracker,
          maxUsagePerTemplate: ctx.trackerMaxUsage,
        });
        const isStockVc = Boolean(ctx.visualById.get(vc.mediaId)?.isTemporaryStock);
        ctx.scenes.push({
          type: 'media',
          templateId: tpl,
          title: cleanDisplayTitle(
            vc.displayName,
            params.mediaNotes[vc.mediaId]?.note,
            isStockVc ? '' : vc.contentTag || (ctx.isEn ? 'Clip' : 'Kesit'),
            isStockVc
          ),
          subtitle: isStockVc ? '' : vc.description,
          duration: dur,
          transition: transChoice.transition,
          transitionDuration: transChoice.durationSec,
          topicTag: vc.contentTag,
          isSilentGameplay: true,
          visualSelectionReason:
            'Dış ses olmadığı için videonun kronolojik ve enerjik kesitleri orijinal sesiyle eklendi.',
          fit: 'contain',
          layout: 'framed',
          showCaption: true,
          matchConfidence: vc.confidenceLevel ?? 'high',
          matchConfidenceScore: vc.confidenceScore ?? 0.82,
          mediaSlots: [
            {
              mediaId: vc.mediaId,
              fileName: vc.fileName,
              startOffset: vc.startSec,
              muteVideo: false,
              contentTag: vc.contentTag,
            },
          ],
        });
        ctx.prevTemplateId = tpl;
        ctx.prevSceneType = 'media';
        ctx.prevTransition = transChoice.transition;
        ctx.tCursor = round3(ctx.tCursor + dur);
        placedBodyScenes += 1;
      }
    } else {
      for (let ci = 0; ci < clipsSorted.length && placedBodyScenes < maxBodyScenes; ci++) {
        const vc = clipsSorted[ci];
        const nextVc = ci + 1 < clipsSorted.length ? clipsSorted[ci + 1] : undefined;
        if (
          vc.durationSec < ctx.pacing.minSceneSec &&
          nextVc &&
          nextVc.durationSec < ctx.pacing.minSceneSec &&
          vc.durationSec + nextVc.durationSec <= 12.0
        ) {
          ci += 1;
          const dur = round3(Math.max(ctx.pacing.minSceneSec, Math.min(11.0, vc.durationSec + nextVc.durationSec)));
          const transChoice = pickEnergyAlignedTransition({
            energy: vc.energyLevel ?? 'medium',
            isShort: false,
            videoStyle: params.videoStyle,
            prevTransition: ctx.prevTransition,
            cursor: ctx.scenes.length,
            familyPool: ctx.transitionFamily.transitions,
          });
          const twoSlotTpl = pickRoleBasedTemplate({
            role: 'media_showcase',
            sceneType: 'media',
            videoStyle: params.videoStyle,
            isShort: false,
            prevTemplateId: ctx.prevTemplateId,
            prevSceneType: ctx.prevSceneType as any,
            cursor: ctx.scenes.length,
            requiredMediaSlots: 2,
            tracker: ctx.templateTracker,
            maxUsagePerTemplate: ctx.trackerMaxUsage,
          });
          const isStockVc = Boolean(ctx.visualById.get(vc.mediaId)?.isTemporaryStock);
          const isStockNextVc = Boolean(ctx.visualById.get(nextVc.mediaId)?.isTemporaryStock);
          ctx.scenes.push({
            type: 'media',
            templateId: twoSlotTpl,
            title: cleanDisplayTitle(
              vc.displayName,
              params.mediaNotes[vc.mediaId]?.note,
              isStockVc ? '' : vc.contentTag || (ctx.isEn ? 'Clip' : 'Kesit'),
              isStockVc
            ),
            subtitle: isStockNextVc
              ? ''
              : cleanDisplayTitle(
                  nextVc.displayName,
                  params.mediaNotes[nextVc.mediaId]?.note,
                  nextVc.description || (ctx.isEn ? 'Combined clips' : 'Birleştirilmiş kesitler'),
                  false
                ),
            duration: dur,
            transition: transChoice.transition,
            transitionDuration: transChoice.durationSec,
            topicTag: vc.contentTag,
            isSilentGameplay: true,
            visualSelectionReason:
              'Kısa klipler yatay tempoda yanıp sönme yaratmaması için tek iki-panelli sahnede dengeli birleştirildi.',
            fit: 'contain',
            layout: 'framed',
            showCaption: true,
            matchConfidence: vc.confidenceLevel ?? 'high',
            matchConfidenceScore: vc.confidenceScore ?? 0.84,
            mediaSlots: [
              {
                mediaId: vc.mediaId,
                fileName: vc.fileName,
                startOffset: vc.startSec,
                muteVideo: false,
                contentTag: vc.contentTag,
              },
              {
                mediaId: nextVc.mediaId,
                fileName: nextVc.fileName,
                startOffset: nextVc.startSec,
                muteVideo: false,
                contentTag: nextVc.contentTag,
              },
            ],
          });
          ctx.prevTemplateId = twoSlotTpl;
          ctx.prevSceneType = 'media';
          ctx.prevTransition = transChoice.transition;
          ctx.tCursor = round3(ctx.tCursor + dur);
          placedBodyScenes += 1;
          continue;
        }

        const dur = round3(Math.max(ctx.pacing.minSceneSec, Math.min(12.0, vc.durationSec)));
        const transChoice = pickEnergyAlignedTransition({
          energy: vc.energyLevel ?? 'medium',
          isShort: false,
          videoStyle: params.videoStyle,
          prevTransition: ctx.prevTransition,
          cursor: ctx.scenes.length,
          familyPool: ctx.transitionFamily.transitions,
        });
        const tpl = pickRoleBasedTemplate({
          role: ctx.scenes.length === 1 ? 'hook' : 'media_showcase',
          sceneType: 'media',
          videoStyle: params.videoStyle,
          isShort: false,
          visualKindHint: vc.visualKindHint,
          prevTemplateId: ctx.prevTemplateId,
          prevSceneType: ctx.prevSceneType as any,
          cursor: ctx.scenes.length,
          requiredMediaSlots: 1,
          tracker: ctx.templateTracker,
          maxUsagePerTemplate: ctx.trackerMaxUsage,
        });
        const isStockVc = Boolean(ctx.visualById.get(vc.mediaId)?.isTemporaryStock);
        ctx.scenes.push({
          type: 'media',
          templateId: tpl,
          title: cleanDisplayTitle(
            vc.displayName,
            params.mediaNotes[vc.mediaId]?.note,
            isStockVc ? '' : vc.contentTag || (ctx.isEn ? 'Clip' : 'Kesit'),
            isStockVc
          ),
          subtitle: isStockVc ? '' : vc.description,
          duration: dur,
          transition: transChoice.transition,
          transitionDuration: transChoice.durationSec,
          topicTag: vc.contentTag,
          isSilentGameplay: true,
          visualSelectionReason:
            'Dış ses olmadığı için videonun kronolojik ve enerjik kesitleri yatay tempo aralığında orijinal sesiyle eklendi.',
          fit: 'contain',
          layout: 'framed',
          showCaption: true,
          matchConfidence: vc.confidenceLevel ?? 'high',
          matchConfidenceScore: vc.confidenceScore ?? 0.82,
          mediaSlots: [
            {
              mediaId: vc.mediaId,
              fileName: vc.fileName,
              startOffset: vc.startSec,
              muteVideo: false,
              contentTag: vc.contentTag,
            },
          ],
        });
        ctx.prevTemplateId = tpl;
        ctx.prevSceneType = 'media';
        ctx.prevTransition = transChoice.transition;
        ctx.tCursor = round3(ctx.tCursor + dur);
        placedBodyScenes += 1;
      }
    }

    const imgList = ctx.isShort ? eligibleNonSpeechImages.slice(0, 4) : eligibleNonSpeechImages;
    for (let ii = 0; ii < imgList.length && placedBodyScenes < maxBodyScenes; ii++) {
      const img = imgList[ii];
      const nextImg = !ctx.isShort && placedBodyScenes + 1 >= maxBodyScenes && ii + 1 < imgList.length ? imgList[ii + 1] : undefined;
      const card = ctx.contentCardByMediaId.get(img.id);
      const transChoice = pickEnergyAlignedTransition({
        energy: card?.energyLevel ?? 'medium',
        isShort: ctx.isShort,
        videoStyle: params.videoStyle,
        prevTransition: ctx.prevTransition,
        cursor: ctx.scenes.length,
        familyPool: ctx.transitionFamily.transitions,
      });

      if (nextImg) {
        ii += 1;
        const nextCard = ctx.contentCardByMediaId.get(nextImg.id);
        const meta = params.mediaNotes[img.id];
        const nextMeta = params.mediaNotes[nextImg.id];
        const dur = round3(Math.max(ctx.pacing.minSceneSec, ctx.baseDur));
        const twoSlotImgTpl = pickRoleBasedTemplate({
          role: 'media_showcase',
          sceneType: 'media',
          videoStyle: params.videoStyle,
          isShort: false,
          prevTemplateId: ctx.prevTemplateId,
          prevSceneType: ctx.prevSceneType as any,
          cursor: ctx.scenes.length,
          requiredMediaSlots: 2,
          tracker: ctx.templateTracker,
          maxUsagePerTemplate: ctx.trackerMaxUsage,
        });
        const isStockImg = Boolean(img.isTemporaryStock);
        const isNextStockImg = Boolean(nextImg.isTemporaryStock);
        ctx.scenes.push({
          type: 'media',
          templateId: twoSlotImgTpl,
          title: cleanDisplayTitle(
            meta?.displayName || card?.displayName || '',
            meta?.note || card?.summary,
            isStockImg ? '' : card?.contentTag || '',
            isStockImg
          ),
          subtitle: isNextStockImg
            ? ''
            : (nextMeta?.displayName || nextCard?.summary || (isStockImg ? '' : meta?.note) || ''),
          duration: dur,
          transition: transChoice.transition,
          transitionDuration: transChoice.durationSec,
          topicTag: card?.contentTag,
          visualSelectionReason: 'Hedef sahne bütçesini aşmadan görselleri sergilemek için iki-panelli sahne oluşturuldu.',
          fit: 'contain',
          layout: 'framed',
          showCaption: true,
          matchConfidence: card?.confidenceLevel ?? 'high',
          matchConfidenceScore: card?.confidenceScore ?? 0.8,
          mediaSlots: [
            {
              mediaId: img.id,
              fileName: img.name,
              muteVideo: false,
              contentTag: card?.contentTag,
            },
            {
              mediaId: nextImg.id,
              fileName: nextImg.name,
              muteVideo: false,
              contentTag: nextCard?.contentTag,
            },
          ],
        });
        ctx.prevTemplateId = twoSlotImgTpl;
        ctx.prevSceneType = 'media';
        ctx.prevTransition = transChoice.transition;
        ctx.tCursor = round3(ctx.tCursor + dur);
        placedBodyScenes += 1;
        continue;
      }

      const tpl = pickRoleBasedTemplate({
        role: 'media_showcase',
        sceneType: 'media',
        videoStyle: params.videoStyle,
        isShort: ctx.isShort,
        isPortraitMedia: Boolean(img.height && img.width && img.height > img.width),
        visualKindHint: card?.visualKindHint ?? 'static_screen',
        prevTemplateId: ctx.prevTemplateId,
        prevSceneType: ctx.prevSceneType as any,
        cursor: ctx.scenes.length,
        requiredMediaSlots: 1,
        tracker: ctx.templateTracker,
        maxUsagePerTemplate: ctx.trackerMaxUsage,
      });
      const meta = params.mediaNotes[img.id];
      const dur = round3(ctx.isShort ? ctx.baseDur : Math.max(ctx.pacing.minSceneSec, ctx.baseDur));
      const isStockImg = Boolean(img.isTemporaryStock);
      ctx.scenes.push({
        type: 'media',
        templateId: tpl,
        title: cleanDisplayTitle(
          meta?.displayName || card?.displayName || '',
          meta?.note || card?.summary,
          isStockImg ? '' : card?.contentTag || '',
          isStockImg
        ),
        subtitle: isStockImg ? '' : (card?.summary || meta?.note || ''),
        duration: dur,
        transition: transChoice.transition,
        transitionDuration: transChoice.durationSec,
        topicTag: card?.contentTag,
        visualSelectionReason: 'Görsel içerik akışa dengeli sırayla yerleştirildi.',
        fit: 'contain',
        layout: 'framed',
        showCaption: true,
        matchConfidence: card?.confidenceLevel ?? 'high',
        matchConfidenceScore: card?.confidenceScore ?? 0.8,
        mediaSlots: [
          {
            mediaId: img.id,
            fileName: img.name,
            muteVideo: false,
            contentTag: card?.contentTag,
          },
        ],
      });
      ctx.prevTemplateId = tpl;
      ctx.prevSceneType = 'media';
      ctx.prevTransition = transChoice.transition;
      ctx.tCursor = round3(ctx.tCursor + dur);
      placedBodyScenes += 1;
    }
  } else {
    const outputLanguage: OutputLanguage = ctx.isEn ? 'en' : 'tr';
    if (ctx.timedIntents.length > 0) {
      for (let ti = 0; ti < Math.min(8, ctx.timedIntents.length); ti++) {
        const intent = ctx.timedIntents[ti];
        const segDur = round3(
          Math.max(
            ctx.isShort ? 2.4 : ctx.pacing.minSceneSec,
            Math.min(12, intent.end - intent.start || ctx.pacing.targetAvgSec)
          )
        );
        ctx.scenes.push(
          ctx.buildCleanTopicTypographyScene({
            topicText: intent.spokenText || intent.subject,
            dur: segDur,
            idx: ctx.scenes.length,
            isChapterShift: ti > 0,
            intent,
            reason:
              'Düşük güvenli stok medya yerine konuşma niyeti ve doğrulanmış kanıtla ilgili grafik/metin kartı üretildi.',
          })
        );
        ctx.tCursor = round3(ctx.tCursor + segDur);
      }
      return;
    }
    const topicSegments =
      params.rulebook.subtopics && params.rulebook.subtopics.length >= 2
        ? params.rulebook.subtopics
            .slice(0, 4)
            .map((t) =>
              sanitizePromptLeak({
                candidate: t,
                userPrompt: params.userPrompt,
                rulebook: params.rulebook,
                defaultFallback: ctx.isEn ? 'Featured Chapter' : 'Öne Çıkan Bölüm',
                kind: 'scene_title',
                outputLanguage,
              })
            )
        : [
            sanitizePromptLeak({
              candidate: params.rulebook.mainTopic,
              userPrompt: params.userPrompt,
              rulebook: params.rulebook,
              defaultFallback: ctx.isEn ? 'Featured Moments' : 'Öne Çıkan Anlar',
              kind: 'scene_title',
              outputLanguage,
            }),
          ];

    for (let ti = 0; ti < topicSegments.length; ti++) {
      const segDur = ctx.isShort ? 2.6 : Math.max(ctx.pacing.minSceneSec, ctx.pacing.targetAvgSec);
      ctx.scenes.push(
        ctx.buildCleanTopicTypographyScene({
          topicText: topicSegments[ti],
          dur: segDur,
          idx: ctx.scenes.length,
          isChapterShift: ti > 0,
          reason: 'Prompttaki alt başlık ve anlatım rolüne uygun tipografi/kart sahnesi üretildi.',
        })
      );
      ctx.tCursor = round3(ctx.tCursor + segDur);
    }
  }
}

function appendClosingCta(args: {
  ctx: LocalPlanContext;
  params: Stage03PlanInput;
}): void {
  const { ctx, params } = args;
  const outputLanguage: OutputLanguage = ctx.isEn ? 'en' : 'tr';
  const ctaTpl = pickRoleBasedTemplate({
    role: 'closing_cta',
    sceneType: 'cta',
    videoStyle: params.videoStyle,
    isShort: ctx.isShort,
    prevTemplateId: ctx.prevTemplateId,
    prevSceneType: ctx.prevSceneType as any,
    cursor: ctx.scenes.length,
    tracker: ctx.templateTracker,
    maxUsagePerTemplate: ctx.trackerMaxUsage,
  });
  const ctaTransChoice = pickEnergyAlignedTransition({
    energy: 'low',
    isChapterShift: true,
    isShort: ctx.isShort,
    videoStyle: params.videoStyle,
    prevTransition: ctx.prevTransition,
    cursor: ctx.scenes.length,
    familyPool: ctx.transitionFamily.transitions,
  });
  const ctaExtraFields: Record<string, string> | undefined =
    ctaTpl >= 21 ? buildLocalCtaExtraFields(ctaTpl, ctx.copyInsights, outputLanguage) : undefined;
  ctx.scenes.push({
    type: 'cta',
    templateId: ctaTpl,
    title: ctx.copyInsights.ctaTitle,
    subtitle: ctx.copyInsights.ctaSubtitle,
    channelName: params.rulebook.channelHandle || 'Wero Studio',
    handle: params.rulebook.channelHandle || '',
    buttonText: ctx.copyInsights.ctaButton,
    ...(ctaExtraFields ? { extraFields: ctaExtraFields } : {}),
    duration: ctx.pacing.ctaSec,
    transition: ctaTransChoice.transition,
    transitionDuration: ctaTransChoice.durationSec,
    visualSelectionReason: 'Net kapanış mesajı ve izleyici etkileşimi için rol uyumlu CTA sahnesi.',
    matchConfidence: 'high',
    matchConfidenceScore: 0.92,
    aiEnhanceCandidate: true,
  });
}

function finalizeSceneDurationsAndEnrich(args: {
  ctx: LocalPlanContext;
  params: Stage03PlanInput;
  estimatedDurationForBudget: number;
}): {
  cohesiveScenes: DirectorPlanSceneRaw[];
  audioPlacements: PlannedAudioPlacement[];
} {
  const { ctx, params, estimatedDurationForBudget } = args;
  const outputLanguage: OutputLanguage = ctx.isEn ? 'en' : 'tr';

  let finalDraftScenes = ctx.scenes;
  if (!ctx.isShort) {
    const consolidated = consolidateShortScenesForHorizontal({
      scenes: finalDraftScenes,
      format: ctx.effectiveFormat,
      videoStyle: params.videoStyle,
      tempo: params.rulebook.tempo,
      targetDurationSec: estimatedDurationForBudget,
      speechClips: params.speechClips,
    });
    finalDraftScenes = consolidated.scenes;
  }

  const sceneStarts: number[] = [];
  let accStart = 0;
  for (const sc of finalDraftScenes) {
    sceneStarts.push(round3(accStart));
    accStart += sc.duration ?? ctx.baseDur;
  }
  const audioPlacements: PlannedAudioPlacement[] = [];
  let fallbackAudioCursor = ctx.openerDur;
  for (const clip of params.speechClips) {
    const ownerIdx = finalDraftScenes.findIndex(
      (sc) =>
        sc.speechClipId === clip.id ||
        (Array.isArray(sc.speechClipIds) && sc.speechClipIds.includes(clip.id))
    );
    const boundStart =
      ownerIdx >= 0
        ? round3(sceneStarts[ownerIdx] + (ctx.clipLeadGapById.get(clip.id) ?? 0.12))
        : ctx.clipStartBySceneMap.get(clip.id);
    const chosenStart = round3(
      Math.max(fallbackAudioCursor, boundStart !== undefined ? boundStart : fallbackAudioCursor)
    );
    audioPlacements.push({
      clipId: clip.id,
      mediaId: clip.mediaId,
      displayName: clip.name,
      timelineStartSec: chosenStart,
      reason: 'Sahne akışındaki ilgili konunun başlangıcına yerleştirildi',
    });
    fallbackAudioCursor = round3(chosenStart + clip.durationSec + 0.28);
  }

  const targetGoal = params.rulebook.targetDurationSec;
  if (targetGoal && targetGoal >= 6 && finalDraftScenes.length >= 2) {
    const curr = finalDraftScenes.reduce((s, sc) => s + (sc.duration ?? ctx.baseDur), 0);
    const lastSpeechEnd =
      audioPlacements.length > 0 && params.speechClips.length > 0
        ? Math.max(
            ...audioPlacements.map((ap, i) => ap.timelineStartSec + (params.speechClips[i]?.durationSec ?? 0))
          )
        : 0;
    const goal = Math.max(lastSpeechEnd + 0.5, targetGoal);
    if (curr > 0 && goal > curr + 2.0) {
      if (params.speechClips.length === 0) {
        const ratio = Math.min(1.8, goal / curr);
        for (let i = 0; i < finalDraftScenes.length; i++) {
          const sc = finalDraftScenes[i];
          const scaled = round3((sc.duration ?? ctx.baseDur) * ratio);
          if (!ctx.isShort && i === 0 && sc.type === 'title') {
            sc.duration = Math.max(2.6, Math.min(4.2, scaled));
          } else {
            const floor = ctx.isShort ? 2.0 : sc.type === 'cta' ? 4.5 : ctx.pacing.minSceneSec;
            sc.duration = Math.max(floor, Math.min(26, scaled));
          }
        }
      } else {
        let extra = round3(goal - curr);
        const lastIdx = finalDraftScenes.length - 1;
        const lastSc = finalDraftScenes[lastIdx];
        if (lastSc && !lastSc.speechClipId && (!lastSc.speechClipIds || lastSc.speechClipIds.length === 0)) {
          const curLast = lastSc.duration ?? ctx.baseDur;
          const nextLast = Math.min(14, round3(curLast + extra));
          lastSc.duration = nextLast;
          extra = round3(extra - (nextLast - curLast));
        }
        if (extra > 0.4) {
          for (let i = finalDraftScenes.length - 2; i >= 0 && extra > 0.4; i--) {
            const sc = finalDraftScenes[i];
            if (sc.isSilentGameplay) {
              const curD = sc.duration ?? ctx.baseDur;
              const add = Math.min(extra, Math.max(0, 10 - curD));
              if (add > 0.1) {
                sc.duration = round3(curD + add);
                extra = round3(extra - add);
              }
            }
          }
        }
      }
    }
  }

  const enrichedScenes = enrichLocalSceneCopy({
    scenes: finalDraftScenes,
    insights: ctx.copyInsights,
    rulebook: params.rulebook,
    isShort: ctx.isShort,
    outputLanguage,
  });
  const diversityEnforced = enforceVideoWideTemplateDiversity({
    scenes: enrichedScenes,
    format: ctx.effectiveFormat,
    videoStyle: params.videoStyle,
    seed: ctx.planSeed,
    visualItems: params.visualItems,
  });
  const cohesiveScenes = enforceTransitionFamilyOnDraftScenes(
    diversityEnforced.scenes,
    ctx.transitionFamily
  ).scenes;

  return { cohesiveScenes, audioPlacements };
}

function finalizeTightenAndPrioritize(args: {
  ctx: LocalPlanContext;
  params: Stage03PlanInput;
  effectiveFormat: VideoFormat;
  subtitles: SubtitleSegment[];
  resolvedEvidenceGraph: SceneEvidenceGraph;
  semanticallyAnchoredScenes: DirectorPlanSceneRaw[];
  audioPlacements: PlannedAudioPlacement[];
}): DirectorPlanRaw {
  const {
    ctx,
    params,
    effectiveFormat,
    subtitles,
    resolvedEvidenceGraph,
    semanticallyAnchoredScenes,
    audioPlacements,
  } = args;

  const tightened = tightenDeadSilenceGaps({
    scenes: semanticallyAnchoredScenes,
    speechClips: params.speechClips,
    subtitles,
    format: effectiveFormat,
    preserveRules: params.intentSpec?.preserveRules,
    evidenceGraph: resolvedEvidenceGraph,
    beatTimesSec: params.beatTimesSec ?? resolvedEvidenceGraph.beatTimesSec,
    timedIntents: params.timedIntents,
  });

  const prioritized = enforceCentralRulePriorities({
    raw: {
      audioPlacements,
      scenes: tightened.scenes,
    },
    rulebook: params.rulebook,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    speechClips: params.speechClips,
    format: params.format,
  });

  return {
    summary: `Profesyonel kurgu planı (${(prioritized.draft.scenes ?? tightened.scenes).length} sahne, ${(prioritized.draft.audioPlacements ?? audioPlacements).length} konuşma bölümü).`,
    recommendedPaletteId: pickLocalPaletteId(params.videoStyle, params.userPrompt),
    recommendedBgMotion: params.videoStyle === 'documentary' ? 'lightRings' : 'risingParticles',
    recommendedShowWaveform: params.speechClips.length > 0 && params.visualItems.length === 0,
    recommendedBgMusicVolume: params.speechClips.length > 0 ? 0.22 : 0.44,
    recommendedBgMusicAutoDuck: true,
    recommendedSubtitlePosition: 'bottom',
    recommendedSubtitlePreset: ctx.isShort ? 'shorts_bold' : 'clean_bar',
    recommendedSubtitleWordsPerLine: ctx.isShort ? 3 : 5,
    recommendedSubtitleFontSize: ctx.isShort ? 54 : 44,
    audioPlacements: prioritized.draft.audioPlacements ?? audioPlacements,
    scenes: prioritized.draft.scenes ?? tightened.scenes,
  };
}
