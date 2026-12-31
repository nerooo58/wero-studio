import { createId } from '../presets';
import { enforceTransitionFamilyOnDraftScenes, selectTransitionFamily } from '../engine/transitionFamilies';
import { CTA_MULTI_FIELD_SCHEMAS } from '../scenes/ctaTemplateFields';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, OutputLanguage, TransitionType, VideoFormat } from '../types';
import { resolveAudioDurationSafe, round3, throwIfAborted, yieldWithPaint } from './agentProviders';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';
import {
  buildSpokenMediaReservationMap,
  isMediaReservedForLaterScene,
} from './editorialGuards';
import { enforceCentralRulePriorities } from './rulePriority';
import {
  AudioEnergyMap,
  analyzeImageLocallySafe,
  analyzeMediaAudioEnergySafe,
  analyzeVideoLocallySafe,
  computeSignatureSimilarity,
  getSilenceOverlapRatio,
  getWindowAverageEnergy,
  scoreLocalMediaConfidence,
  snapTimeToSceneBoundary,
} from './localAnalyzer';
import {
  buildMediaFingerprint,
  getCachedImageAnalysis,
  getCachedVideoAnalysis,
  setCachedImageAnalysis,
  setCachedVideoAnalysis,
} from './analysisCache';
import {
  buildLocalCopyInsights,
  compactDisplayText,
  enrichLocalSceneCopy,
  sanitizeForbiddenWords,
  summarizeSubtitleWindowForScene,
} from './localCopywriter';
import { sanitizePromptLeak } from './promptLeakSanitizer';
import {
  applyDesignerAudioPlacements,
  applyDeterministicCriticalRepairs,
  applyMinorInPlacePolishes,
  auditAssembledProjectPlan,
  computeTargetSceneCountBounds,
  consolidateShortScenesForHorizontal,
  enforceVideoWideTemplateDiversity,
  getFormatPacingProfile,
  isRawCameraFileName,
  scoreDirectorPlan,
} from './planValidator';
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
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  DirectorVideoStyle,
  EditingIntentSpec,
  MediaContentCard,
  PlannedAudioPlacement,
  PromptRulebook,
  QAAuditReport,
  SceneEvidenceGraph,
  VirtualVideoClip,
} from './types';
import {
  createTemplateVarietyTracker,
  detectEditorialRoleFromText,
  getMaxTemplateUsageForSceneCount,
  pickEnergyAlignedTransition,
  pickRoleBasedTemplate,
  pickSemanticTemplateWithReason,
  scoreVisualFourSignals,
} from './semanticMatcher';

function inferLocalContentTag(
  text: string,
  kind: 'image' | 'video',
  visualKindHint?: 'action' | 'static_screen' | 'balanced',
  energyLevel?: 'low' | 'medium' | 'high'
): string {
  const lower = text.toLocaleLowerCase('tr-TR');
  if (/menü|menu|lobi|lobby|ana\s*ekran|giriş\s*ekran/.test(lower)) return 'menü/lobi';
  if (/kod|ai|yapay|geliştir|sistem|editör|editor|panel|uygulama|ayar/.test(lower)) return 'AI/geliştirme';
  if (/bomba|patla|vur|aksiyon|savaş|çatış|boss|kritik|fight/.test(lower)) return 'bomba anı';
  if (/komik|gül|kahkaha|tepki|şaşır|fail|hata|şaka/.test(lower)) return 'komik tepki';
  if (/kazan|win|final|zafer|skor|bitiş|ölüm|lose/.test(lower)) return 'kazanma/kaybetme';
  if (/kapanış|abone|takip|teşekkür|outro/.test(lower)) return 'kapanış';
  if (/intro|giriş|açılış|kanca|hook/.test(lower)) return 'giriş/kanca';

  if (kind === 'video') {
    if (visualKindHint === 'static_screen') return 'ekran/bilgi';
    if (visualKindHint === 'action' && energyLevel === 'high') return 'yüksek aksiyon';
    if (energyLevel === 'high') return 'bomba anı';
    return 'oynanış';
  }
  return 'görsel sahne';
}

function extractLocalKeywords(text: string): string[] {
  const stop = new Set([
    've', 'ile', 'bir', 'bu', 'da', 'de', 'için', 'olan', 'gibi', 'çok', 'daha', 'en',
    'mp4', 'png', 'jpg', 'jpeg', 'webp', 'mov', 'wav', 'mp3',
  ]);
  const tokens = text
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stop.has(t));
  return Array.from(new Set(tokens)).slice(0, 8);
}

function cleanDisplayTitle(rawName: string, note?: string, fallbackLabel = 'Sahne'): string {
  if (note && note.trim().length >= 4) {
    return compactDisplayText(note.trim(), 64);
  }
  const stripped = rawName.replace(/\.[a-zA-Z0-9]{2,5}$/, '').trim();
  if (stripped && !isRawCameraFileName(stripped)) {
    return compactDisplayText(stripped.replace(/[_-]+/g, ' '), 64);
  }
  return fallbackLabel;
}

function computeKeywordOverlapScore(aTexts: string[], bKeywords: string[]): number {
  if (bKeywords.length === 0 || aTexts.length === 0) return 0;
  const hay = aTexts.join(' ').toLocaleLowerCase('tr-TR');
  let hits = 0;
  for (const kw of bKeywords) {
    const clean = kw.toLocaleLowerCase('tr-TR');
    if (clean.length >= 3 && hay.includes(clean)) {
      hits += 1;
    }
  }
  return Math.min(1, hits / Math.min(3, bKeywords.length));
}

/**
 * Determines whether uploaded visuals have ambiguous metadata where AI visual analysis
 * adds clear value in Hybrid mode.
 */
export function assessVisualAmbiguity(
  visualItems: MediaItem[],
  mediaNotes: Record<string, DirectorMediaNote>
): { ambiguousCount: number; hasVideos: boolean; shouldInvokeAI: boolean } {
  let ambiguousCount = 0;
  let hasVideos = false;
  for (const it of visualItems) {
    if (it.kind === 'video') hasVideos = true;
    const meta = mediaNotes[it.id];
    const hasNote = Boolean(meta?.note && meta.note.trim().length >= 5);
    const hasCleanName =
      Boolean(meta?.displayName && !isRawCameraFileName(meta.displayName)) ||
      !isRawCameraFileName(it.name);
    if (!hasNote && !hasCleanName) {
      ambiguousCount += 1;
    }
  }
  return {
    ambiguousCount,
    hasVideos,
    shouldInvokeAI: hasVideos || ambiguousCount > 0,
  };
}

/**
 * Local offline audio preparer (zero API): resolves exact durations, detects active
 * speech regions, energy peaks, and dead silence ranges without modifying original files
 * or holding giant PCM buffers in tablet RAM.
 */
export async function prepareLocalAudioClips(params: {
  audioItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  existingSubtitles?: SubtitleSegment[];
  rulebook?: PromptRulebook;
  signal?: AbortSignal;
}): Promise<{
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  energyMaps: Record<string, AudioEnergyMap>;
  summaryText: string;
  activeSpeechRegionCount: number;
  energyPeakCount: number;
}> {
  const speechClips: SpeechClip[] = [];
  const energyMaps: Record<string, AudioEnergyMap> = {};
  let cursor = 0;
  let regionCount = 0;
  let peakCount = 0;

  for (const item of params.audioItems) {
    throwIfAborted(params.signal);
    const meta = params.mediaNotes[item.id];
    const dispName = meta?.displayName?.trim() || item.name;
    const durationSec = round3(await resolveAudioDurationSafe(item));

    const energyMap = await analyzeMediaAudioEnergySafe(item, durationSec);
    if (energyMap) {
      energyMaps[item.id] = energyMap;
      regionCount += energyMap.speechRegions.length;
      peakCount += energyMap.peakTimesSec.length;
    }

    speechClips.push({
      id: createId('clip'),
      mediaId: item.id,
      name: dispName,
      timelineStartSec: round3(cursor),
      sourceStartSec: 0,
      durationSec,
      sourceDurationSec: durationSec,
      volume: 1,
      muted: false,
    });
    cursor = round3(cursor + durationSec);
  }

  return {
    speechClips,
    subtitles: params.existingSubtitles ?? [],
    energyMaps,
    activeSpeechRegionCount: regionCount,
    energyPeakCount: peakCount,
    summaryText:
      speechClips.length > 0
        ? `Yerel: ${speechClips.length} ses (${round3(cursor)} sn) · ${regionCount} konuşma bölgesi · ${peakCount} enerji tepesi`
        : 'Ses dosyası eklenmedi.',
  };
}

/**
 * Advanced sequential offline media analyzer (0 API, 1-hour safe per video, tablet RAM bounded).
 * Measures visual motion deltas, snaps clip bounds to scene boundaries, detects audio peaks
 * & dead silences, removes near-duplicate clips, and attaches confidence scores (high / uncertain).
 */
export async function analyzeLocalMediaCardsAndClips(params: {
  videoItems: MediaItem[];
  imageItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  signal?: AbortSignal;
  onItemProgress?: (info: { index: number; total: number; detail: string; fraction: number }) => void;
}): Promise<{
  virtualClips: VirtualVideoClip[];
  contentCards: MediaContentCard[];
  summaryText: string;
  removedDuplicateCount: number;
  highConfidenceCount: number;
  uncertainConfidenceCount: number;
  videoCacheHits: number;
  imageCacheHits: number;
  cachedLabels: string[];
}> {
  const virtualClips: VirtualVideoClip[] = [];
  const contentCards: MediaContentCard[] = [];
  const totalCount = Math.max(1, params.videoItems.length + params.imageItems.length);
  const keptVideoSignatures: Array<{ mediaId: string; signature: Uint8Array }> = [];
  const keptImageSignatures: Uint8Array[] = [];
  let removedDuplicateCount = 0;
  let videoCacheHits = 0;
  let imageCacheHits = 0;
  const cachedLabels: string[] = [];
  let processed = 0;

  // 1. Scan videos SEQUENTIALLY (1 video at a time to protect tablet RAM)
  for (const vid of params.videoItems) {
    throwIfAborted(params.signal);
    const meta = params.mediaNotes[vid.id];
    const dispName = meta?.displayName?.trim() || vid.name;

    const vidFp = buildMediaFingerprint(vid);
    let analysis = getCachedVideoAnalysis(vidFp, vid.id);
    if (analysis) {
      videoCacheHits += 1;
      cachedLabels.push(`${dispName} (yerel analiz)`);
      params.onItemProgress?.({
        index: processed + 1,
        total: totalCount,
        detail: `${dispName}: yerel önbellekten yüklendi`,
        fraction: (processed + 1) / totalCount,
      });
    } else {
      analysis = await analyzeVideoLocallySafe({
        item: vid,
        signal: params.signal,
        onProgress: (subFrac) => {
          params.onItemProgress?.({
            index: processed + 1,
            total: totalCount,
            detail: `${dispName}: hareket, sahne değişimi ve ses enerjisi taranıyor`,
            fraction: (processed + subFrac) / totalCount,
          });
        },
      });
      setCachedVideoAnalysis(vidFp, analysis);
      if (vid.duration !== analysis.durationSec) {
        const fpWithDur = buildMediaFingerprint(vid, analysis.durationSec);
        if (fpWithDur !== vidFp) {
          setCachedVideoAnalysis(fpWithDur, analysis);
        }
      }
    }
    processed += 1;

    const rawDur = analysis.durationSec;
    const maxClipsForVideo =
      rawDur >= 600 ? 6 : rawDur >= 180 ? 5 : rawDur >= 45 ? 4 : rawDur >= 16 ? 2 : 1;
    const targetSpan = round3(Math.max(2.8, Math.min(9.5, rawDur / Math.max(1, maxClipsForVideo + 0.6))));

    interface CandidateWindow {
      startSec: number;
      endSec: number;
      peakTimeSec: number;
      motionScore: number;
      energyScore: number;
      silenceRatio: number;
      brightness: number;
      visualKindHint: 'action' | 'static_screen' | 'balanced';
      signature: Uint8Array | null;
      snapped: boolean;
      combinedScore: number;
    }

    const candidates: CandidateWindow[] = [];

    // Candidate centers from audio energy peaks first (laughter, explosions, shouts!)
    const candidateCenters: number[] = [];
    if (analysis.audioEnergy?.peakTimesSec?.length) {
      for (const pSec of analysis.audioEnergy.peakTimesSec.slice(0, maxClipsForVideo * 2)) {
        candidateCenters.push(pSec);
      }
    }
    // Add motion-rich, crisp, non-black sample points
    const rankedSamples = [...analysis.samples]
      .filter((s) => s.brightness >= 0.045 && (s.detailScore >= 0.065 || s.motionDelta >= 0.08)) // reject pure black/blank or overly blurry frames
      .sort((a, b) => (b.motionDelta + b.detailScore * 0.25) - (a.motionDelta + a.detailScore * 0.25));
    for (const smp of rankedSamples.slice(0, maxClipsForVideo * 2)) {
      if (candidateCenters.every((c) => Math.abs(c - smp.timeSec) >= Math.max(3, targetSpan * 0.65))) {
        candidateCenters.push(smp.timeSec);
      }
    }
    // Ensure uniform coverage if metadata/samples were sparse
    if (candidateCenters.length < maxClipsForVideo) {
      for (let i = 0; i < maxClipsForVideo * 2; i++) {
        const t = round3(((i + 0.4) / (maxClipsForVideo * 2)) * rawDur);
        if (candidateCenters.every((c) => Math.abs(c - t) >= Math.max(2.5, targetSpan * 0.6))) {
          candidateCenters.push(t);
        }
      }
    }

    for (const center of candidateCenters) {
      let startSec = round3(Math.max(0, Math.min(Math.max(0, rawDur - targetSpan), center - targetSpan * 0.4)));
      let endSec = round3(Math.min(rawDur, startSec + targetSpan));

      // Align start/end onto visual scene boundaries when close
      const snapStart = snapTimeToSceneBoundary(startSec, analysis.sceneBoundariesSec, 2.0, 0, Math.max(0, endSec - 2.4));
      const snapEnd = snapTimeToSceneBoundary(endSec, analysis.sceneBoundariesSec, 2.0, snapStart.timeSec + 2.4, rawDur);
      startSec = snapStart.timeSec;
      endSec = Math.min(rawDur, Math.max(startSec + 2.4, snapEnd.timeSec));

      // Pick nearest sample point inside window
      const nearestSample = analysis.samples.reduce<typeof analysis.samples[number] | null>((best, curr) => {
        if (!best) return curr;
        return Math.abs(curr.timeSec - center) < Math.abs(best.timeSec - center) ? curr : best;
      }, null);

      const brightness = nearestSample?.brightness ?? 0.4;
      if (brightness < 0.04) continue; // drop pure black frames

      const detailScore = nearestSample?.detailScore ?? 0.35;
      const motionScore = Math.min(1, nearestSample?.motionDelta ?? analysis.averageMotion);
      const energyVal = getWindowAverageEnergy(analysis.audioEnergy, startSec, endSec);
      const energyScore = energyVal ?? Math.min(1, motionScore * 2.1 + 0.15);
      const silenceRatio = getSilenceOverlapRatio(analysis.audioEnergy, startSec, endSec);

      // Skip windows that are overwhelmingly dead silence / loading / blurry flat frames
      if (
        ((silenceRatio >= 0.78 && motionScore < 0.08) || (detailScore < 0.06 && motionScore < 0.05)) &&
        candidateCenters.length > 1
      ) {
        continue;
      }

      const visualKindHint: 'action' | 'static_screen' | 'balanced' =
        motionScore >= 0.165 ? 'action' : motionScore <= 0.065 ? 'static_screen' : 'balanced';

      const combinedScore =
        energyScore * 0.44 +
        Math.min(1, motionScore * 3.0) * 0.32 +
        (1 - silenceRatio) * 0.14 +
        Math.min(1, detailScore) * 0.1;

      candidates.push({
        startSec,
        endSec,
        peakTimeSec: round3(center),
        motionScore: round3(motionScore),
        energyScore: round3(energyScore),
        silenceRatio: round3(silenceRatio),
        brightness: round3(brightness),
        visualKindHint,
        signature: nearestSample?.signature ?? null,
        snapped: snapStart.snapped || snapEnd.snapped,
        combinedScore,
      });
    }

    // Rank best moments first and eliminate overlapping or near-duplicate frames
    candidates.sort((a, b) => b.combinedScore - a.combinedScore);
    const chosen: CandidateWindow[] = [];

    for (const cand of candidates) {
      if (chosen.length >= maxClipsForVideo) break;
      // Avoid overlapping same-video time windows
      const overlapsExisting = chosen.some(
        (c) => Math.min(c.endSec, cand.endSec) - Math.max(c.startSec, cand.startSec) > 0.8
      );
      if (overlapsExisting) continue;

      // Eliminate near-identical / static duplicate frames
      if (cand.signature) {
        const tooSimilarSame = chosen.some(
          (c) => c.signature && computeSignatureSimilarity(c.signature, cand.signature!) >= 0.9
        );
        const tooSimilarOther = keptVideoSignatures.some(
          (k) => k.mediaId !== vid.id && computeSignatureSimilarity(k.signature, cand.signature!) >= 0.93
        );
        if ((tooSimilarSame || tooSimilarOther) && chosen.length >= 1) {
          removedDuplicateCount += 1;
          continue;
        }
      }

      chosen.push(cand);
      if (cand.signature) {
        keptVideoSignatures.push({ mediaId: vid.id, signature: cand.signature });
      }
    }

    // Fallback: always preserve at least 1 clip per uploaded video
    if (chosen.length === 0) {
      const span = round3(Math.max(2.6, Math.min(8, rawDur)));
      chosen.push({
        startSec: 0,
        endSec: span,
        peakTimeSec: round3(span * 0.5),
        motionScore: analysis.averageMotion,
        energyScore: 0.45,
        silenceRatio: 0,
        brightness: 0.45,
        visualKindHint: analysis.visualKindHint,
        signature: null,
        snapped: false,
        combinedScore: 0.45,
      });
    }

    // Emit clips in chronological order inside the video (planner will promote the hottest hook!)
    chosen.sort((a, b) => a.startSec - b.startSec);

    for (const c of chosen) {
      const energyLevel: 'low' | 'medium' | 'high' =
        c.energyScore >= 0.65 || c.motionScore >= 0.22
          ? 'high'
          : c.energyScore <= 0.3 && c.motionScore <= 0.07
            ? 'low'
            : 'medium';

      const tag = inferLocalContentTag(
        `${dispName} ${meta?.note ?? ''}`,
        'video',
        c.visualKindHint,
        energyLevel
      );

      const conf = scoreLocalMediaConfidence({
        fileName: vid.name,
        meta,
        contentTag: tag,
        kind: 'video',
        visualKindHint: c.visualKindHint,
        motionScore: c.motionScore,
        energyScore: c.energyScore,
      });

      const emotion =
        energyLevel === 'high'
          ? 'heyecanlı'
          : c.visualKindHint === 'static_screen'
            ? 'bilgilendirici'
            : 'dengeli';

      const desc =
        meta?.note?.trim() ||
        `${cleanDisplayTitle(dispName, meta?.note, tag === 'ekran/bilgi' ? 'Ekran / Bilgi' : 'Oyun Kesiti')} (${Math.floor(c.startSec)}–${Math.floor(c.endSec)} sn)`;

      virtualClips.push({
        id: createId('vclip'),
        mediaId: vid.id,
        fileName: vid.name,
        displayName: dispName,
        startSec: c.startSec,
        endSec: c.endSec,
        durationSec: round3(Math.max(2.4, c.endSec - c.startSec)),
        description: desc,
        reason: c.snapped
          ? 'Sahne değişim sınırına hizalanmış yerel kesit'
          : energyLevel === 'high'
            ? 'Yüksek ses/hareket enerji tepesi'
            : 'Ölü boşluktan arındırılmış yerel kesit',
        hasSpeech: false,
        contentTag: tag,
        keywords: extractLocalKeywords(`${tag} ${desc} ${dispName} ${c.visualKindHint}`),
        energyLevel,
        emotion,
        keepOriginalAudio: c.silenceRatio < 0.65,
        confidenceLevel: conf.level,
        confidenceScore: conf.score,
        motionScore: c.motionScore,
        energyScore: c.energyScore,
        peakTimeSec: c.peakTimeSec,
        visualKindHint: c.visualKindHint,
        sceneBoundaryAligned: c.snapped,
      });

      contentCards.push({
        id: createId('card'),
        mediaId: vid.id,
        kind: 'video',
        displayName: dispName,
        contentTag: tag,
        summary: desc,
        keywords: extractLocalKeywords(`${tag} ${desc}`),
        durationSec: round3(Math.max(2.4, c.endSec - c.startSec)),
        startSec: c.startSec,
        endSec: c.endSec,
        hasSpeech: false,
        energyLevel,
        emotion,
        keepOriginalAudio: c.silenceRatio < 0.65,
        confidenceLevel: conf.level,
        confidenceScore: conf.score,
        motionScore: c.motionScore,
        energyScore: c.energyScore,
        visualKindHint: c.visualKindHint,
      });
    }
  }

  // 2. Analyze static images (aspect ratio, brightness, near-duplicate filtering, confidence)
  for (const img of params.imageItems) {
    throwIfAborted(params.signal);
    const meta = params.mediaNotes[img.id];
    const dispName = meta?.displayName?.trim() || img.name;
    params.onItemProgress?.({
      index: processed + 1,
      total: totalCount,
      detail: `${dispName}: en-boy oranı ve içerik güveni ölçülüyor`,
      fraction: (processed + 0.5) / totalCount,
    });

    const imgFp = buildMediaFingerprint(img);
    let imgInfo = getCachedImageAnalysis(imgFp, img.id);
    if (imgInfo) {
      imageCacheHits += 1;
      cachedLabels.push(`${dispName} (görsel analizi)`);
    } else {
      imgInfo = await analyzeImageLocallySafe(img);
      setCachedImageAnalysis(imgFp, imgInfo);
    }
    processed += 1;

    // Skip near-identical duplicate images when user uploaded many
    if (
      imgInfo.signature &&
      params.imageItems.length > 2 &&
      keptImageSignatures.some((sig) => computeSignatureSimilarity(sig, imgInfo.signature!) >= 0.94)
    ) {
      removedDuplicateCount += 1;
      continue;
    }
    if (imgInfo.signature) {
      keptImageSignatures.push(imgInfo.signature);
    }

    const tag = inferLocalContentTag(
      `${dispName} ${meta?.note ?? ''}`,
      'image',
      imgInfo.visualKindHint,
      'medium'
    );
    const conf = scoreLocalMediaConfidence({
      fileName: img.name,
      meta,
      contentTag: tag,
      kind: 'image',
      visualKindHint: imgInfo.visualKindHint,
    });
    const summary =
      meta?.note?.trim() ||
      cleanDisplayTitle(dispName, meta?.note, tag === 'görsel sahne' ? 'Görsel' : tag);

    contentCards.push({
      id: createId('card'),
      mediaId: img.id,
      kind: 'image',
      displayName: dispName,
      contentTag: tag,
      summary,
      keywords: extractLocalKeywords(`${tag} ${summary} ${dispName} ${imgInfo.orientation}`),
      energyLevel: 'medium',
      emotion: 'bilgilendirici',
      keepOriginalAudio: false,
      confidenceLevel: conf.level,
      confidenceScore: conf.score,
      visualKindHint: imgInfo.visualKindHint,
    });
  }

  const highConfidenceCount = contentCards.filter((c) => c.confidenceLevel === 'high').length;
  const uncertainConfidenceCount = contentCards.length - highConfidenceCount;

  return {
    virtualClips,
    contentCards,
    removedDuplicateCount,
    highConfidenceCount,
    uncertainConfidenceCount,
    videoCacheHits,
    imageCacheHits,
    cachedLabels,
    summaryText: `Yerel: ${virtualClips.length} kesit · ${contentCards.length} kart (${highConfidenceCount} yüksek güven, ${uncertainConfidenceCount} belirsiz${removedDuplicateCount > 0 ? `, ${removedDuplicateCount} tekrar elendi` : ''}${videoCacheHits + imageCacheHits > 0 ? `, ${videoCacheHits + imageCacheHits} önbellekten` : ''})`,
  };
}

/**
 * Fast synchronous fallback card/clip builder (kept intact for instant fallback compatibility).
 */
export function buildLocalMediaCardsAndClips(params: {
  videoItems: MediaItem[];
  imageItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
}): {
  virtualClips: VirtualVideoClip[];
  contentCards: MediaContentCard[];
  summaryText: string;
} {
  const virtualClips: VirtualVideoClip[] = [];
  const contentCards: MediaContentCard[] = [];

  for (const vid of params.videoItems) {
    const meta = params.mediaNotes[vid.id];
    const dispName = meta?.displayName?.trim() || vid.name;
    const rawDur =
      vid.duration && Number.isFinite(vid.duration) && vid.duration > 0.5
        ? Math.min(3600, vid.duration)
        : 18;
    const clipCount = rawDur >= 180 ? 4 : rawDur >= 45 ? 3 : rawDur >= 16 ? 2 : 1;
    const span = round3(Math.max(3, Math.min(12, rawDur / Math.max(1, clipCount + 0.5))));
    const tag = inferLocalContentTag(`${dispName} ${meta?.note ?? ''}`, 'video');
    const conf = scoreLocalMediaConfidence({
      fileName: vid.name,
      meta,
      contentTag: tag,
      kind: 'video',
    });

    for (let i = 0; i < clipCount; i++) {
      const ratio = clipCount === 1 ? 0.1 : (i + 0.35) / clipCount;
      const startSec = round3(Math.max(0, Math.min(Math.max(0, rawDur - span), rawDur * ratio)));
      const endSec = round3(Math.min(rawDur, startSec + span));
      const desc =
        meta?.note?.trim() ||
        `${cleanDisplayTitle(dispName, meta?.note, 'Video Kesiti')} (${Math.floor(startSec)}–${Math.floor(endSec)} sn)`;

      virtualClips.push({
        id: createId('vclip'),
        mediaId: vid.id,
        fileName: vid.name,
        displayName: dispName,
        startSec,
        endSec,
        durationSec: round3(Math.max(2.4, endSec - startSec)),
        description: desc,
        reason: 'Cihaz içi dengeli zaman dağılımı',
        hasSpeech: false,
        contentTag: tag,
        keywords: extractLocalKeywords(`${tag} ${desc} ${dispName}`),
        energyLevel: 'medium',
        emotion: 'dengeli',
        keepOriginalAudio: true,
        confidenceLevel: conf.level,
        confidenceScore: conf.score,
      });

      contentCards.push({
        id: createId('card'),
        mediaId: vid.id,
        kind: 'video',
        displayName: dispName,
        contentTag: tag,
        summary: desc,
        keywords: extractLocalKeywords(`${tag} ${desc}`),
        durationSec: round3(Math.max(2.4, endSec - startSec)),
        startSec,
        endSec,
        hasSpeech: false,
        energyLevel: 'medium',
        emotion: 'dengeli',
        keepOriginalAudio: true,
        confidenceLevel: conf.level,
        confidenceScore: conf.score,
      });
    }
  }

  for (const img of params.imageItems) {
    const meta = params.mediaNotes[img.id];
    const dispName = meta?.displayName?.trim() || img.name;
    const tag = inferLocalContentTag(`${dispName} ${meta?.note ?? ''}`, 'image');
    const conf = scoreLocalMediaConfidence({
      fileName: img.name,
      meta,
      contentTag: tag,
      kind: 'image',
    });
    const summary = meta?.note?.trim() || cleanDisplayTitle(dispName, meta?.note, 'Görsel');
    contentCards.push({
      id: createId('card'),
      mediaId: img.id,
      kind: 'image',
      displayName: dispName,
      contentTag: tag,
      summary,
      keywords: extractLocalKeywords(`${tag} ${summary} ${dispName}`),
      energyLevel: 'medium',
      emotion: 'bilgilendirici',
      keepOriginalAudio: false,
      confidenceLevel: conf.level,
      confidenceScore: conf.score,
    });
  }

  return {
    virtualClips,
    contentCards,
    summaryText: `Yerel: ${virtualClips.length} kesit · ${contentCards.length} içerik kartı`,
  };
}

// 100% VERIFIED transition IDs from src/engine/transitions.ts
const LOCAL_TRANSITIONS_BY_STYLE: Record<DirectorVideoStyle, TransitionType[]> = {
  energetic_youtube: ['zoomPunch', 'slideLeft', 'whipPan', 'diagonalWipe', 'lightLeak', 'zoomIn', 'slideRight', 'neonSweep'],
  shorts_fast: ['whipPan', 'zoomPunch', 'shutterFlash', 'spinWhip', 'slideLeft', 'colorScanline', 'zoomIn', 'flash'],
  documentary: ['fade', 'focusShift', 'dipToBlack', 'lightLeak', 'zoomIn', 'letterboxShutter', 'slideRight'],
  tutorial: ['slideLeft', 'fade', 'diagonalWipe', 'slideRight', 'focusShift', 'zoomIn', 'splitCurtain'],
};

// Verified real theme palette IDs from src/presets.ts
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

/**
 * Builds a complete, cohesive, retention-paced DirectorPlanRaw offline (0 API):
 * - Deep PromptRulebook compliance (format hints, tempo, energy curve, duration bounds, bans)
 * - Attention Curve: Strong Opening Hook -> Lively Topic Development (visual beats every 1.6-3.4s in 9:16 or 3.2-6.5s in 16:9 WITHOUT splitting audio) -> Breathing/Gameplay Interludes -> Pre-Finale Climax -> Clean CTA
 * - Strict 4-Signal Visual Matching & Chronology (never forces random gameplay under explanations)
 * - Role-Based Template & Energy-Aligned Transition Selection (zero consecutive duplicates)
 */
export function buildLocalDirectorPlan(params: {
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
  beatTimesSec?: number[];
  outputLanguage?: OutputLanguage;
}): DirectorPlanRaw {
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';
  const isShort =
    params.format === '9:16' ||
    params.videoStyle === 'shorts_fast';
  // Strictly honor the user's explicit aspect ratio (9:16 or 16:9) without overriding it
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

  // Compute scriptAlignment ONCE and pass into buildLocalCopyInsights (eliminates duplicate heavy pass!)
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

  const allowSilentBreaks =
    !params.rulebook.noSilentBreaks &&
    !/(?:hiç\s+boşluk|kesintisiz\s+konuşma|nefes\s+boşluğu\s+olmasın)/i.test(params.userPrompt || '');
  const isFast =
    params.rulebook.tempo === 'fast' ||
    /(?:durmadan|peş\s*peşe|sürekli\s+konuşma)/i.test(params.userPrompt || '');

  // Pre-index sorted subtitles once + contentCards by mediaId (avoids O(windows * subtitles) scans on 10:11+ videos)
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

  // Helper: extract spoken text for a specific SpeechClip (and optionally a time sub-window inside it)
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
  let prevTemplateId: number | undefined;
  let prevSceneType: DirectorPlanSceneRaw['type'] | undefined;
  let prevTransition: string | undefined;
  let tCursor = 0;

  // Pick a clean, role-mapped typography scene for spoken topics/beats without matching media
  const buildCleanTopicTypographyScene = (paramsTopic: {
    speechClip?: SpeechClip;
    boundClipId?: string;
    topicText: string;
    dur: number;
    idx: number;
    subWinStartSec?: number;
    subWinEndSec?: number;
    reason: string;
    isChapterShift?: boolean;
  }): DirectorPlanSceneRaw => {
    const { role, sceneTypeHint, listStyleHint } = detectEditorialRoleFromText(paramsTopic.topicText);
    const transChoice = pickEnergyAlignedTransition({
      energy: params.rulebook.tempo === 'fast' ? 'high' : 'medium',
      isChapterShift: paramsTopic.isChapterShift,
      isShort,
      videoStyle: params.videoStyle,
      prevTransition,
      cursor: paramsTopic.idx,
      familyPool: transitionFamily.transitions,
    });
    const trans = transChoice.transition;

    const winStart = paramsTopic.subWinStartSec ?? paramsTopic.speechClip?.timelineStartSec ?? 0;
    const winEnd =
      paramsTopic.subWinEndSec ??
      (paramsTopic.speechClip ? paramsTopic.speechClip.timelineStartSec + paramsTopic.speechClip.durationSec : winStart + 5);

    const resolvedBoundClipId = paramsTopic.boundClipId ?? paramsTopic.speechClip?.id;
    const summaryCap = sanitizeForbiddenWords(
      summarizeSubtitleWindowForScene(subtitles, winStart, winEnd, params.rulebook, 68) ||
        (subtitles.length === 0 ? copyInsights.subHeadline : ''),
      params.rulebook
    );

    // Avoid repeating the exact same non-media sceneType back-to-back unless semantics strongly require stat
    let chosenType = sceneTypeHint;
    if (chosenType === prevSceneType && chosenType === 'cards') chosenType = 'list';
    else if (chosenType === prevSceneType && chosenType === 'list') chosenType = 'cards';

    if (chosenType === 'stat' && copyInsights.stats.length > 0) {
      const st = copyInsights.stats[paramsTopic.idx % copyInsights.stats.length];
      const tpl = pickRoleBasedTemplate({
        role,
        sceneType: 'stat',
        videoStyle: params.videoStyle,
        isShort,
        prevTemplateId,
        prevSceneType: prevSceneType as any,
        cursor: paramsTopic.idx,
        tracker: templateTracker,
        maxUsagePerTemplate: trackerMaxUsage,
      });
      prevTemplateId = tpl;
      prevSceneType = 'stat';
      prevTransition = trans;
      return {
        type: 'stat',
        templateId: tpl,
        kicker: isEn ? 'KEY METRIC' : 'ÖNE ÇIKAN VERİ',
        title: st.label,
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
        prevTemplateId,
        prevSceneType: prevSceneType as any,
        cursor: paramsTopic.idx,
        tracker: templateTracker,
        maxUsagePerTemplate: trackerMaxUsage,
      });
      prevTemplateId = tpl;
      prevSceneType = 'cards';
      prevTransition = trans;
      const pts =
        copyInsights.actionPoints.length >= 2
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
        title: summaryCap || copyInsights.shortHeadline,
        subtitle: copyInsights.subHeadline,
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
      prevTemplateId,
      prevSceneType: prevSceneType as any,
      cursor: paramsTopic.idx,
      tracker: templateTracker,
      maxUsagePerTemplate: trackerMaxUsage,
    });
    prevTemplateId = listTpl;
    prevSceneType = 'list';
    prevTransition = trans;
    const items = (
      copyInsights.actionPoints.length >= 2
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
      title: summaryCap || copyInsights.shortHeadline,
      subtitle: copyInsights.subHeadline,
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
  };

  // --- ACT 1: ATTENTION HOOK (First 3–8 seconds must grab immediately!) ---
  const openerTpl = pickRoleBasedTemplate({
    role: 'hook',
    sceneType: 'title',
    videoStyle: params.videoStyle,
    isShort,
    prevTemplateId,
    prevSceneType: prevSceneType as any,
    cursor: 0,
    tracker: templateTracker,
    maxUsagePerTemplate: trackerMaxUsage,
  });
  const openerDur = pacing.openerSec;
  const openerTransChoice = pickEnergyAlignedTransition({
    energy: 'high',
    isShort,
    videoStyle: params.videoStyle,
    prevTransition,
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
    duration: openerDur,
    transition: openerTransChoice.transition,
    transitionDuration: openerTransChoice.durationSec,
    textAnimation: isShort ? 'wordBounce' : 'maskSlide',
    motionStyle: isShort ? 'sharp' : 'smooth',
    visualSelectionReason: 'İlk saniyelerde izleyici dikkatini yakalayan yüksek etkili açılış kancası.',
    matchConfidence: 'high',
    matchConfidenceScore: 0.9,
    aiEnhanceCandidate: true,
  });
  prevTemplateId = openerTpl;
  prevSceneType = 'title';
  prevTransition = openerTransChoice.transition;
  tCursor = round3(tCursor + openerDur);

  // Rank high-energy clips (excluding prompt-banned tags) & reserve #1 or #2 for pre-finale climax!
  const excludeTagsLower = (params.rulebook.excludeVisualTags ?? []).map((t) =>
    t.toLocaleLowerCase('tr-TR')
  );
  const eligibleEnergyClips = [...params.virtualClips]
    .filter((vc) => {
      if (vc.hasSpeech) return false;
      const tagL = (vc.contentTag ?? '').toLocaleLowerCase('tr-TR');
      if (excludeTagsLower.some((ex) => tagL.includes(ex))) return false;
      return (vc.energyScore ?? 0) >= 0.62 || vc.energyLevel === 'high';
    })
    .sort((a, b) => (b.energyScore ?? 0.5) - (a.energyScore ?? 0.5));

  // Reserve one top climax clip for pre-finale if >= 2 exist (or single clip if > 1 speech clip)
  let reservedClimaxClip: VirtualVideoClip | undefined;
  let openingTeaserClip: VirtualVideoClip | undefined;
  if (eligibleEnergyClips.length >= 2) {
    openingTeaserClip = eligibleEnergyClips[0];
    reservedClimaxClip = eligibleEnergyClips[1];
  } else if (eligibleEnergyClips.length === 1) {
    if (params.speechClips.length >= 2) {
      reservedClimaxClip = eligibleEnergyClips[0];
    } else {
      openingTeaserClip = eligibleEnergyClips[0];
    }
  }

  // Place cold-open high-energy teaser inside the opening when appropriate (horizontal skips micro <4.2s flashes)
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
      prevTransition,
      cursor: scenes.length,
      familyPool: transitionFamily.transitions,
    });
    const teaserTpl = pickRoleBasedTemplate({
      role: 'hook',
      sceneType: 'media',
      videoStyle: params.videoStyle,
      isShort,
      visualKindHint: openingTeaserClip.visualKindHint,
      prevTemplateId,
      prevSceneType: prevSceneType as any,
      cursor: scenes.length,
      requiredMediaSlots: 1,
      tracker: templateTracker,
      maxUsagePerTemplate: trackerMaxUsage,
    });
    scenes.push({
      type: 'media',
      templateId: teaserTpl,
      title: cleanDisplayTitle(
        openingTeaserClip.displayName,
        params.mediaNotes[openingTeaserClip.mediaId]?.note,
        openingTeaserClip.contentTag || (isEn ? 'Featured Moment' : 'Öne Çıkan An')
      ),
      subtitle: openingTeaserClip.description,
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
    prevTemplateId = teaserTpl;
    prevSceneType = 'media';
    prevTransition = teaserTrans.transition;
    tCursor = round3(tCursor + teaserDur);
  }

  // Track where each SpeechClip lands directly from its owning scene start time
  const clipStartBySceneMap = new Map<string, number>();
  const clipLeadGapById = new Map<string, number>();
  const MIN_STRICT_MATCH_SCORE = 0.25;
  let silentBreakCount = 0;
  const maxHorizontalSilentBreaks = Math.max(
    1,
    Math.floor(Math.max(0, sceneBudget.maxScenes - params.speechClips.length - 2) / 2)
  );

  // Precompute spoken-window texts so explicitly mentioned visuals (e.g. "ana menü",
  // "bekleme odası", "lobi", "takas masası") stay reserved for the scene that names them.
  const preWindowTexts: string[] = [];
  const clipWindowOffset = new Map<string, number>();
  for (let psi = 0; psi < params.speechClips.length; psi++) {
    const pClip = params.speechClips[psi];
    clipWindowOffset.set(pClip.id, preWindowTexts.length);
    const pWindows = buildSpeechBoundSceneWindows({
      clip: pClip,
      clipPlayStartSec: pClip.timelineStartSec,
      subtitles,
      targetBeatSec,
      maxBeatSec: pacing.maxSceneBeatSec,
      minSceneDur: pacing.isShort ? 2.05 : pacing.minSceneSec,
      alignment: scriptAlignment,
    });
    for (const pw of pWindows) {
      const pEnd = Math.min(pClip.durationSec, pw.relEndSec);
      const pText =
        pw.matchedClause?.matchedText ||
        pw.speechText ||
        getClipSpeechText(pClip, pw.relStartSec, pEnd) ||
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

  // --- ACT 2: LIVELY SPEECH-BOUND DEVELOPMENT + CHRONOLOGICAL 4-SIGNAL VISUALS ---
  if (params.speechClips.length > 0) {
    for (let si = 0; si < params.speechClips.length; si++) {
      const clip = params.speechClips[si];
      const clipNarrativeProgress =
        params.speechClips.length > 1 ? (si + 0.5) / params.speechClips.length : 0.45;
      const clipLeadGap = si === 0 ? 0.12 : 0.2;
      const clipPlayStartSec = round3(tCursor + clipLeadGap);
      clipStartBySceneMap.set(clip.id, clipPlayStartSec);
      clipLeadGapById.set(clip.id, clipLeadGap);

      // Partition continuous SpeechClip strictly along real sentence/segment boundaries
      // (0 mid-word cuts, 0 arbitrary mid-sentence divisions)
      const speechWindows = buildSpeechBoundSceneWindows({
        clip,
        clipPlayStartSec,
        subtitles,
        targetBeatSec,
        maxBeatSec: pacing.maxSceneBeatSec,
        minSceneDur: pacing.isShort ? 2.05 : pacing.minSceneSec,
        alignment: scriptAlignment,
      });

      const usedPickSignaturesThisClip = new Set<string>();

      for (let sub = 0; sub < speechWindows.length; sub++) {
        const win = speechWindows[sub];
        // First scene absorbs the short pre-clip lead gap so its cut still lands at clipPlayStartSec + win.relEndSec
        const winDur = round3(
          Math.max(
            2.0,
            Math.min(30, sub === 0 ? clipLeadGap + win.durationSec : win.durationSec)
          )
        );
        const subOffsetStart = win.relStartSec;
        const subOffsetEnd = Math.min(clip.durationSec, win.relEndSec);
        const subTopicText =
          win.matchedClause?.matchedText ||
          win.speechText ||
          getClipSpeechText(clip, subOffsetStart, subOffsetEnd) ||
          clip.name;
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
            if (usedClipIds.has(vc.id)) continue;
            if (reservedClimaxClip && vc.id === reservedClimaxClip.id) continue;
            if (usedPickSignaturesThisClip.has(`vc:${vc.id}`)) continue;
            if (isMediaReservedForLaterScene(vc.mediaId, currentWindowIdx, spokenReservations)) continue;
            const res = scoreVisualFourSignals({
              topicText: subTopicText,
              subtopics: params.rulebook.subtopics,
              format: params.format,
              sceneNarrativeProgress: subNarrativeProgress,
              rulebook: params.rulebook,
              candidate: {
                kind: 'video',
                displayName: vc.displayName,
                contentTag: vc.contentTag,
                keywords: vc.keywords,
                summary: vc.description,
                visualKindHint: vc.visualKindHint,
                energyLevel: vc.energyLevel,
                confidenceLevel: vc.confidenceLevel,
                confidenceScore: vc.confidenceScore,
                startSec: vc.startSec,
                sourceDurationSec: videoDurationById.get(vc.mediaId),
              },
              lastUsedSourceTimeRatio: lastUsedSourceRatioByMedia.get(vc.mediaId),
            });
            if (res.totalScore >= MIN_STRICT_MATCH_SCORE) {
              candidates.push({ kind: 'video', clip: vc, score: res.totalScore, reason: res.reasonText });
            }
          }
          for (const img of remainingImages) {
            if (usedImageIds.has(img.id)) continue;
            if (usedPickSignaturesThisClip.has(`img:${img.id}`)) continue;
            if (isMediaReservedForLaterScene(img.id, currentWindowIdx, spokenReservations)) continue;
            const card = contentCardByMediaId.get(img.id);
            const res = scoreVisualFourSignals({
              topicText: subTopicText,
              subtopics: params.rulebook.subtopics,
              format: params.format,
              sceneNarrativeProgress: subNarrativeProgress,
              rulebook: params.rulebook,
              candidate: {
                kind: 'image',
                displayName: card?.displayName ?? img.name,
                contentTag: card?.contentTag,
                keywords: card?.keywords,
                summary: card?.summary ?? params.mediaNotes[img.id]?.note,
                visualKindHint: card?.visualKindHint,
                energyLevel: card?.energyLevel,
                confidenceLevel: card?.confidenceLevel,
                confidenceScore: card?.confidenceScore,
                width: img.width,
                height: img.height,
              },
            });
            if (res.totalScore >= MIN_STRICT_MATCH_SCORE) {
              candidates.push({ kind: 'image', item: img, card, score: res.totalScore, reason: res.reasonText });
            }
          }
          candidates.sort((a, b) => b.score - a.score);
        }

        const attachedIds = sub === 0 ? [clip.id] : undefined;
        const pick = candidates[0];

        if (!pick) {
          scenes.push(
            buildCleanTopicTypographyScene({
              speechClip: sub === 0 ? clip : undefined,
              boundClipId: clip.id,
              topicText: subTopicText,
              dur: winDur,
              idx: scenes.length,
              subWinStartSec: clip.timelineStartSec + subOffsetStart,
              subWinEndSec: clip.timelineStartSec + subOffsetEnd,
              isChapterShift: sub === 0 && si > 0,
              reason:
                params.visualItems.length === 0
                  ? 'Görsel yüklenmediği için cümle sınırına hizalı konuşma tipografisi seçildi.'
                  : 'Bu bölümdeki konuşmayla yüksek güvenli görsel eşleşmediğinden cümle sınırına bağlı net tipografi/kart sahnesi üretildi.',
            })
          );
          tCursor = round3(tCursor + winDur);
          continue;
        }

        if (pick.kind === 'video') {
          const vc = pick.clip;
          usedClipIds.add(vc.id);
          usedPickSignaturesThisClip.add(`vc:${vc.id}`);
          const srcDur = videoDurationById.get(vc.mediaId);
          if (srcDur && srcDur > 1) {
            lastUsedSourceRatioByMedia.set(vc.mediaId, Math.max(0, Math.min(1, vc.startSec / srcDur)));
          }

          const transChoice = pickEnergyAlignedTransition({
            energy: vc.energyLevel ?? 'medium',
            isChapterShift: sub === 0 && si > 0,
            isShort,
            videoStyle: params.videoStyle,
            prevTransition,
            cursor: scenes.length,
            familyPool: transitionFamily.transitions,
          });
          const tpl = pickRoleBasedTemplate({
            role: 'media_showcase',
            sceneType: 'media',
            videoStyle: params.videoStyle,
            isShort,
            visualKindHint: vc.visualKindHint,
            prevTemplateId,
            prevSceneType: prevSceneType as any,
            cursor: scenes.length,
            requiredMediaSlots: 1,
            tracker: templateTracker,
            maxUsagePerTemplate: trackerMaxUsage,
          });

          scenes.push({
            type: 'media',
            templateId: tpl,
            title: cleanDisplayTitle(
              vc.displayName,
              params.mediaNotes[vc.mediaId]?.note,
              vc.contentTag || 'Anlatım Kesiti'
            ),
            subtitle: vc.description,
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
          prevTemplateId = tpl;
          prevSceneType = 'media';
          prevTransition = transChoice.transition;
          tCursor = round3(tCursor + winDur);
        } else {
          const { item: img, card } = pick;
          usedImageIds.add(img.id);
          usedPickSignaturesThisClip.add(`img:${img.id}`);
          const isPortrait = Boolean(img.height && img.width && img.height > img.width);
          const transChoice = pickEnergyAlignedTransition({
            energy: card?.energyLevel ?? 'medium',
            isChapterShift: sub === 0 && si > 0,
            isShort,
            videoStyle: params.videoStyle,
            prevTransition,
            cursor: scenes.length,
            familyPool: transitionFamily.transitions,
          });
          const tpl = pickRoleBasedTemplate({
            role: 'media_showcase',
            sceneType: 'media',
            videoStyle: params.videoStyle,
            isShort,
            isPortraitMedia: isPortrait,
            visualKindHint: card?.visualKindHint ?? 'static_screen',
            prevTemplateId,
            prevSceneType: prevSceneType as any,
            cursor: scenes.length,
            requiredMediaSlots: 1,
            tracker: templateTracker,
            maxUsagePerTemplate: trackerMaxUsage,
          });
          const meta = params.mediaNotes[img.id];
          scenes.push({
            type: 'media',
            templateId: tpl,
            title: cleanDisplayTitle(meta?.displayName || img.name, meta?.note, card?.contentTag || 'Görsel'),
            subtitle: card?.summary || meta?.note || 'Görsel detay',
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
          prevTemplateId = tpl;
          prevSceneType = 'media';
          prevTransition = transChoice.transition;
          tCursor = round3(tCursor + winDur);
        }
      }

      // Insert crisp silent high-energy gameplay/reaction interlude between speech blocks
      const nextUnusedHigh = params.virtualClips.find(
        (vc) =>
          !usedClipIds.has(vc.id) &&
          (!reservedClimaxClip || vc.id !== reservedClimaxClip.id) &&
          vc.keepOriginalAudio !== false &&
          !excludeTagsLower.some((ex) => (vc.contentTag ?? '').toLocaleLowerCase('tr-TR').includes(ex)) &&
          ((vc.energyScore ?? 0) >= 0.56 || vc.energyLevel === 'high' || vc.visualKindHint === 'action')
      );
      if (
        nextUnusedHigh &&
        allowSilentBreaks &&
        !isFast &&
        !params.rulebook.skipAllVisuals &&
        si < params.speechClips.length - 1 &&
        (isShort ||
          (nextUnusedHigh.durationSec >= 4.0 && silentBreakCount < maxHorizontalSilentBreaks))
      ) {
        usedClipIds.add(nextUnusedHigh.id);
        silentBreakCount += 1;
        const breakDur = round3(
          isShort
            ? Math.max(2.2, Math.min(3.2, nextUnusedHigh.durationSec))
            : Math.max(pacing.minSceneSec, Math.min(8.5, nextUnusedHigh.durationSec))
        );
        const breakTrans = pickEnergyAlignedTransition({
          energy: 'high',
          isShort,
          videoStyle: params.videoStyle,
          prevTransition,
          cursor: scenes.length,
          familyPool: transitionFamily.transitions,
        });
        const breakTpl = pickRoleBasedTemplate({
          role: 'media_showcase',
          sceneType: 'media',
          videoStyle: params.videoStyle,
          isShort,
          visualKindHint: 'action',
          prevTemplateId,
          prevSceneType: prevSceneType as any,
          cursor: scenes.length,
          requiredMediaSlots: 1,
          tracker: templateTracker,
          maxUsagePerTemplate: trackerMaxUsage,
        });
        scenes.push({
          type: 'media',
          templateId: breakTpl,
          title: cleanDisplayTitle(
            nextUnusedHigh.displayName,
            params.mediaNotes[nextUnusedHigh.mediaId]?.note,
            nextUnusedHigh.contentTag || 'Oynanış Anı'
          ),
          subtitle: nextUnusedHigh.description,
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
        prevTemplateId = breakTpl;
        prevSceneType = 'media';
        prevTransition = breakTrans.transition;
        tCursor = round3(tCursor + breakDur);
      }
    }

    // --- PRE-FINALE CLIMAX: Place our reserved highest-energy funny/exciting highlight shortly before CTA ---
    const preFinaleClip =
      (reservedClimaxClip && !usedClipIds.has(reservedClimaxClip.id) ? reservedClimaxClip : undefined) ??
      params.virtualClips.find(
        (vc) =>
          !usedClipIds.has(vc.id) &&
          vc.keepOriginalAudio !== false &&
          !excludeTagsLower.some((ex) => (vc.contentTag ?? '').toLocaleLowerCase('tr-TR').includes(ex)) &&
          ((vc.energyScore ?? 0) >= 0.56 || vc.energyLevel === 'high')
      );

    if (
      preFinaleClip &&
      allowSilentBreaks &&
      !isFast &&
      !params.rulebook.skipAllVisuals &&
      (isShort || (preFinaleClip.durationSec >= 3.8 && scenes.length + 1 < sceneBudget.maxScenes))
    ) {
      usedClipIds.add(preFinaleClip.id);
      const hlDur = round3(
        isShort
          ? Math.max(2.4, Math.min(3.4, preFinaleClip.durationSec))
          : Math.max(pacing.minSceneSec, Math.min(8.5, preFinaleClip.durationSec))
      );
      const hlTrans = pickEnergyAlignedTransition({
        energy: 'high',
        isShort,
        videoStyle: params.videoStyle,
        prevTransition,
        cursor: scenes.length,
        familyPool: transitionFamily.transitions,
      });
      const hlTpl = pickRoleBasedTemplate({
        role: 'media_showcase',
        sceneType: 'media',
        videoStyle: params.videoStyle,
        isShort,
        visualKindHint: 'action',
        prevTemplateId,
        prevSceneType: prevSceneType as any,
        cursor: scenes.length,
        requiredMediaSlots: 1,
        tracker: templateTracker,
        maxUsagePerTemplate: trackerMaxUsage,
      });
      scenes.push({
        type: 'media',
        templateId: hlTpl,
        title: cleanDisplayTitle(
          preFinaleClip.displayName,
          params.mediaNotes[preFinaleClip.mediaId]?.note,
          preFinaleClip.contentTag || (isEn ? 'Climax Highlight' : 'Doruk Anı')
        ),
        subtitle: preFinaleClip.description,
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
      prevTemplateId = hlTpl;
      prevSceneType = 'media';
      prevTransition = hlTrans.transition;
      tCursor = round3(tCursor + hlDur);
    }
  } else if (params.visualItems.length > 0 && !params.rulebook.skipAllVisuals) {
    // Pure visual montage (NO speech files): group micro-clips in horizontal mode and stay within scene budget
    const clipsSorted = [...params.virtualClips].sort((a, b) => a.startSec - b.startSec);
    const maxBodyScenes = isShort ? 11 : Math.max(2, sceneBudget.maxScenes - 2);
    let placedBodyScenes = 0;

    if (isShort) {
      for (const vc of clipsSorted.slice(0, 7)) {
        const dur = round3(Math.max(2.0, Math.min(3.4, vc.durationSec)));
        const transChoice = pickEnergyAlignedTransition({
          energy: vc.energyLevel ?? 'medium',
          isShort,
          videoStyle: params.videoStyle,
          prevTransition,
          cursor: scenes.length,
          familyPool: transitionFamily.transitions,
        });
        const tpl = pickRoleBasedTemplate({
          role: scenes.length === 1 ? 'hook' : 'media_showcase',
          sceneType: 'media',
          videoStyle: params.videoStyle,
          isShort,
          visualKindHint: vc.visualKindHint,
          prevTemplateId,
          prevSceneType: prevSceneType as any,
          cursor: scenes.length,
          requiredMediaSlots: 1,
          tracker: templateTracker,
          maxUsagePerTemplate: trackerMaxUsage,
        });
        scenes.push({
          type: 'media',
          templateId: tpl,
          title: cleanDisplayTitle(vc.displayName, params.mediaNotes[vc.mediaId]?.note, vc.contentTag || (isEn ? 'Clip' : 'Kesit')),
          subtitle: vc.description,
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
        prevTemplateId = tpl;
        prevSceneType = 'media';
        prevTransition = transChoice.transition;
        tCursor = round3(tCursor + dur);
        placedBodyScenes += 1;
      }
    } else {
      for (let ci = 0; ci < clipsSorted.length && placedBodyScenes < maxBodyScenes; ci++) {
        const vc = clipsSorted[ci];
        const nextVc = ci + 1 < clipsSorted.length ? clipsSorted[ci + 1] : undefined;
        // Group back-to-back < minSceneSec clips into a balanced 2-slot horizontal scene to avoid rapid flicker
        if (
          vc.durationSec < pacing.minSceneSec &&
          nextVc &&
          nextVc.durationSec < pacing.minSceneSec &&
          vc.durationSec + nextVc.durationSec <= 12.0
        ) {
          ci += 1;
          const dur = round3(Math.max(pacing.minSceneSec, Math.min(11.0, vc.durationSec + nextVc.durationSec)));
          const transChoice = pickEnergyAlignedTransition({
            energy: vc.energyLevel ?? 'medium',
            isShort: false,
            videoStyle: params.videoStyle,
            prevTransition,
            cursor: scenes.length,
            familyPool: transitionFamily.transitions,
          });
          const twoSlotTpl = pickRoleBasedTemplate({
            role: 'media_showcase',
            sceneType: 'media',
            videoStyle: params.videoStyle,
            isShort: false,
            prevTemplateId,
            prevSceneType: prevSceneType as any,
            cursor: scenes.length,
            requiredMediaSlots: 2,
            tracker: templateTracker,
            maxUsagePerTemplate: trackerMaxUsage,
          });
          scenes.push({
            type: 'media',
            templateId: twoSlotTpl,
            title: cleanDisplayTitle(vc.displayName, params.mediaNotes[vc.mediaId]?.note, vc.contentTag || (isEn ? 'Clip' : 'Kesit')),
            subtitle: cleanDisplayTitle(
              nextVc.displayName,
              params.mediaNotes[nextVc.mediaId]?.note,
              nextVc.description || (isEn ? 'Combined clips' : 'Birleştirilmiş kesitler')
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
          prevTemplateId = twoSlotTpl;
          prevSceneType = 'media';
          prevTransition = transChoice.transition;
          tCursor = round3(tCursor + dur);
          placedBodyScenes += 1;
          continue;
        }

        const dur = round3(Math.max(pacing.minSceneSec, Math.min(12.0, vc.durationSec)));
        const transChoice = pickEnergyAlignedTransition({
          energy: vc.energyLevel ?? 'medium',
          isShort: false,
          videoStyle: params.videoStyle,
          prevTransition,
          cursor: scenes.length,
          familyPool: transitionFamily.transitions,
        });
        const tpl = pickRoleBasedTemplate({
          role: scenes.length === 1 ? 'hook' : 'media_showcase',
          sceneType: 'media',
          videoStyle: params.videoStyle,
          isShort: false,
          visualKindHint: vc.visualKindHint,
          prevTemplateId,
          prevSceneType: prevSceneType as any,
          cursor: scenes.length,
          requiredMediaSlots: 1,
          tracker: templateTracker,
          maxUsagePerTemplate: trackerMaxUsage,
        });
        scenes.push({
          type: 'media',
          templateId: tpl,
          title: cleanDisplayTitle(vc.displayName, params.mediaNotes[vc.mediaId]?.note, vc.contentTag || (isEn ? 'Clip' : 'Kesit')),
          subtitle: vc.description,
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
        prevTemplateId = tpl;
        prevSceneType = 'media';
        prevTransition = transChoice.transition;
        tCursor = round3(tCursor + dur);
        placedBodyScenes += 1;
      }
    }

    const imgList = isShort ? remainingImages.slice(0, 4) : remainingImages;
    for (let ii = 0; ii < imgList.length && placedBodyScenes < maxBodyScenes; ii++) {
      const img = imgList[ii];
      const nextImg = !isShort && placedBodyScenes + 1 >= maxBodyScenes && ii + 1 < imgList.length ? imgList[ii + 1] : undefined;
      const card = params.contentCards.find((c) => c.mediaId === img.id);
      const transChoice = pickEnergyAlignedTransition({
        energy: card?.energyLevel ?? 'medium',
        isShort,
        videoStyle: params.videoStyle,
        prevTransition,
        cursor: scenes.length,
        familyPool: transitionFamily.transitions,
      });

      if (nextImg) {
        ii += 1;
        const nextCard = params.contentCards.find((c) => c.mediaId === nextImg.id);
        const meta = params.mediaNotes[img.id];
        const nextMeta = params.mediaNotes[nextImg.id];
        const dur = round3(Math.max(pacing.minSceneSec, baseDur));
        const twoSlotImgTpl = pickRoleBasedTemplate({
          role: 'media_showcase',
          sceneType: 'media',
          videoStyle: params.videoStyle,
          isShort: false,
          prevTemplateId,
          prevSceneType: prevSceneType as any,
          cursor: scenes.length,
          requiredMediaSlots: 2,
          tracker: templateTracker,
          maxUsagePerTemplate: trackerMaxUsage,
        });
        scenes.push({
          type: 'media',
          templateId: twoSlotImgTpl,
          title: cleanDisplayTitle(meta?.displayName || img.name, meta?.note, card?.contentTag || (isEn ? 'Visual' : 'Görsel')),
          subtitle: nextMeta?.displayName || nextCard?.summary || meta?.note || (isEn ? 'Dual visual showcase' : 'Görsel ikili sunum'),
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
        prevTemplateId = twoSlotImgTpl;
        prevSceneType = 'media';
        prevTransition = transChoice.transition;
        tCursor = round3(tCursor + dur);
        placedBodyScenes += 1;
        continue;
      }

      const tpl = pickRoleBasedTemplate({
        role: 'media_showcase',
        sceneType: 'media',
        videoStyle: params.videoStyle,
        isShort,
        isPortraitMedia: Boolean(img.height && img.width && img.height > img.width),
        visualKindHint: card?.visualKindHint ?? 'static_screen',
        prevTemplateId,
        prevSceneType: prevSceneType as any,
        cursor: scenes.length,
        requiredMediaSlots: 1,
        tracker: templateTracker,
        maxUsagePerTemplate: trackerMaxUsage,
      });
      const meta = params.mediaNotes[img.id];
      const dur = round3(isShort ? baseDur : Math.max(pacing.minSceneSec, baseDur));
      scenes.push({
        type: 'media',
        templateId: tpl,
        title: cleanDisplayTitle(meta?.displayName || img.name, meta?.note, card?.contentTag || (isEn ? 'Visual' : 'Görsel')),
        subtitle: card?.summary || meta?.note || (isEn ? 'Visual highlight' : 'Görsel sahne'),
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
      prevTemplateId = tpl;
      prevSceneType = 'media';
      prevTransition = transChoice.transition;
      tCursor = round3(tCursor + dur);
      placedBodyScenes += 1;
    }
  } else {
    // Text-only project (no speech & no visuals): expand across mainTopic + subtopics into balanced scenes (never echo prompt directives)
    const topicSegments =
      params.rulebook.subtopics && params.rulebook.subtopics.length >= 2
        ? params.rulebook.subtopics
            .slice(0, 4)
            .map((t) =>
              sanitizePromptLeak({
                candidate: t,
                userPrompt: params.userPrompt,
                rulebook: params.rulebook,
                defaultFallback: isEn ? 'Featured Chapter' : 'Öne Çıkan Bölüm',
                kind: 'scene_title',
                outputLanguage,
              })
            )
        : [
            sanitizePromptLeak({
              candidate: params.rulebook.mainTopic,
              userPrompt: params.userPrompt,
              rulebook: params.rulebook,
              defaultFallback: isEn ? 'Featured Moments' : 'Öne Çıkan Anlar',
              kind: 'scene_title',
              outputLanguage,
            }),
          ];

    for (let ti = 0; ti < topicSegments.length; ti++) {
      const segDur = isShort ? 2.6 : Math.max(pacing.minSceneSec, pacing.targetAvgSec);
      scenes.push(
        buildCleanTopicTypographyScene({
          topicText: topicSegments[ti],
          dur: segDur,
          idx: scenes.length,
          isChapterShift: ti > 0,
          reason: 'Prompttaki alt başlık ve anlatım rolüne uygun tipografi/kart sahnesi üretildi.',
        })
      );
      tCursor = round3(tCursor + segDur);
    }
  }

  // --- ACT 3: CLEAN, ROLE-MATCHED CLOSING CTA ---
  const ctaTpl = pickRoleBasedTemplate({
    role: 'closing_cta',
    sceneType: 'cta',
    videoStyle: params.videoStyle,
    isShort,
    prevTemplateId,
    prevSceneType: prevSceneType as any,
    cursor: scenes.length,
    tracker: templateTracker,
    maxUsagePerTemplate: trackerMaxUsage,
  });
  const ctaTransChoice = pickEnergyAlignedTransition({
    energy: 'low',
    isChapterShift: true,
    isShort,
    videoStyle: params.videoStyle,
    prevTransition,
    cursor: scenes.length,
    familyPool: transitionFamily.transitions,
  });
  const ctaExtraFields: Record<string, string> | undefined =
    ctaTpl >= 21 ? buildLocalCtaExtraFields(ctaTpl, copyInsights, outputLanguage) : undefined;
  scenes.push({
    type: 'cta',
    templateId: ctaTpl,
    title: copyInsights.ctaTitle,
    subtitle: copyInsights.ctaSubtitle,
    channelName: params.rulebook.channelHandle || 'Wero Studio',
    handle: params.rulebook.channelHandle || '',
    buttonText: copyInsights.ctaButton,
    ...(ctaExtraFields ? { extraFields: ctaExtraFields } : {}),
    duration: pacing.ctaSec,
    transition: ctaTransChoice.transition,
    transitionDuration: ctaTransChoice.durationSec,
    visualSelectionReason: 'Net kapanış mesajı ve izleyici etkileşimi için rol uyumlu CTA sahnesi.',
    matchConfidence: 'high',
    matchConfidenceScore: 0.92,
    aiEnhanceCandidate: true,
  });

  // Consolidate any remaining micro-scenes in horizontal mode BEFORE deriving audioPlacements
  let finalDraftScenes = scenes;
  if (!isShort) {
    const consolidated = consolidateShortScenesForHorizontal({
      scenes: finalDraftScenes,
      format: effectiveFormat,
      videoStyle: params.videoStyle,
      tempo: params.rulebook.tempo,
      targetDurationSec: estimatedDurationForBudget,
      speechClips: params.speechClips,
    });
    finalDraftScenes = consolidated.scenes;
  }

  // Derive audioPlacements strictly FROM owning scene start coordinates (Scene-First, zero 0:00 back-to-back forcing!)
  const sceneStarts: number[] = [];
  let accStart = 0;
  for (const sc of finalDraftScenes) {
    sceneStarts.push(round3(accStart));
    accStart += sc.duration ?? baseDur;
  }
  const audioPlacements: PlannedAudioPlacement[] = [];
  let fallbackAudioCursor = openerDur;
  for (const clip of params.speechClips) {
    const ownerIdx = finalDraftScenes.findIndex(
      (sc) =>
        sc.speechClipId === clip.id ||
        (Array.isArray(sc.speechClipIds) && sc.speechClipIds.includes(clip.id))
    );
    const boundStart =
      ownerIdx >= 0
        ? round3(sceneStarts[ownerIdx] + (clipLeadGapById.get(clip.id) ?? 0.12))
        : clipStartBySceneMap.get(clip.id);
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

  // Respect explicit target duration / range from rulebook WITHOUT shifting speech-bound scene boundaries
  const targetGoal = params.rulebook.targetDurationSec;
  if (targetGoal && targetGoal >= 6 && finalDraftScenes.length >= 2) {
    const curr = finalDraftScenes.reduce((s, sc) => s + (sc.duration ?? baseDur), 0);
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
          const scaled = round3((sc.duration ?? baseDur) * ratio);
          if (!isShort && i === 0 && sc.type === 'title') {
            sc.duration = Math.max(2.6, Math.min(4.2, scaled));
          } else {
            const floor = isShort ? 2.0 : sc.type === 'cta' ? 4.5 : pacing.minSceneSec;
            sc.duration = Math.max(floor, Math.min(26, scaled));
          }
        }
      } else {
        // Freeze speech-bound scene cuts; add extra breathing time ONLY to trailing/silent scenes
        // (never insert time before an already-placed speechClip's start coordinate)
        let extra = round3(goal - curr);
        const lastIdx = finalDraftScenes.length - 1;
        const lastSc = finalDraftScenes[lastIdx];
        if (lastSc && !lastSc.speechClipId && (!lastSc.speechClipIds || lastSc.speechClipIds.length === 0)) {
          const curLast = lastSc.duration ?? baseDur;
          const nextLast = Math.min(14, round3(curLast + extra));
          lastSc.duration = nextLast;
          extra = round3(extra - (nextLast - curLast));
        }
        if (extra > 0.4) {
          for (let i = finalDraftScenes.length - 2; i >= 0 && extra > 0.4; i--) {
            const sc = finalDraftScenes[i];
            if (sc.isSilentGameplay) {
              const curD = sc.duration ?? baseDur;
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
    insights: copyInsights,
    rulebook: params.rulebook,
    isShort,
    outputLanguage,
  });
  const diversityEnforced = enforceVideoWideTemplateDiversity({
    scenes: enrichedScenes,
    format: effectiveFormat,
    videoStyle: params.videoStyle,
    seed: planSeed,
    visualItems: params.visualItems,
  });
  const cohesiveScenes = enforceTransitionFamilyOnDraftScenes(
    diversityEnforced.scenes,
    transitionFamily
  ).scenes;

  // Semantic template refinement + Turkish templateReason + evidenceId anchoring across all scenes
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

  const semanticTracker = createTemplateVarietyTracker(planSeed + 41);
  const semanticMaxCap = getMaxTemplateUsageForSceneCount(cohesiveScenes.length);
  for (const sc of cohesiveScenes) {
    if (sc.manualTemplateLocked && sc.type && sc.templateId) {
      semanticTracker.recordUsage(sc.type as any, Math.round(sc.templateId), 1);
    }
  }

  let semCursorSec = 0;
  let prevSemType: string | undefined;
  let prevSemTpl: number | undefined;
  const semanticallyAnchoredScenes = cohesiveScenes.map((sc, idx) => {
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

  // Natural breath/silence tightening & silent beat alignment (respecting preserveRules & laughter)
  const tightened = tightenDeadSilenceGaps({
    scenes: semanticallyAnchoredScenes,
    speechClips: params.speechClips,
    subtitles,
    format: effectiveFormat,
    preserveRules: params.intentSpec?.preserveRules,
    evidenceGraph: resolvedEvidenceGraph,
    beatTimesSec: params.beatTimesSec ?? resolvedEvidenceGraph.beatTimesSec,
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
    recommendedSubtitlePreset: isShort ? 'shorts_bold' : 'clean_bar',
    recommendedSubtitleWordsPerLine: isShort ? 3 : 5,
    recommendedSubtitleFontSize: isShort ? 54 : 44,
    audioPlacements: prioritized.draft.audioPlacements ?? audioPlacements,
    scenes: prioritized.draft.scenes ?? tightened.scenes,
  };
}

/**
 * Async wrapper for Stage 03 local skeleton construction.
 * Yields back to the browser paint/scroll loop (16ms) before and after skeleton assembly
 * and records elapsed duration under `[Stage03]` diagnostics.
 */
export async function buildLocalDirectorPlanAsync(
  params: Parameters<typeof buildLocalDirectorPlan>[0] & { signal?: AbortSignal }
): Promise<DirectorPlanRaw> {
  const t0 = Date.now();
  throwIfAborted(params.signal);
  await yieldWithPaint(16);
  throwIfAborted(params.signal);

  const plan = buildLocalDirectorPlan(params);
  const elapsedMs = Date.now() - t0;
  pushDiagnosticLog(
    'INFO',
    'AIDirector',
    `[Stage03] local_skeleton_done (${elapsedMs}ms, scenes=${plan.scenes?.length ?? 0}, audio=${plan.audioPlacements?.length ?? 0})`
  );

  // Yield so Android WebView can paint updated progress & handle scroll/cancel immediately
  await yieldWithPaint(16);
  throwIfAborted(params.signal);
  return plan;
}

/**
 * Splits overly long subtitle segments cleanly along real word boundaries so 9:16 & 16:9
 * captions remain easy to read WITHOUT shifting or fabricating word timestamps!
 */
export function normalizeSubtitlesForFormat(
  subtitles: SubtitleSegment[],
  format: VideoFormat
): { subtitles: SubtitleSegment[]; splitCount: number; overlapFixes: number } {
  const maxCharsPerLine = format === '9:16' ? 28 : 54;
  const maxWordsPerSeg = format === '9:16' ? 5 : 9;
  const out: SubtitleSegment[] = [];
  let splitCount = 0;
  let overlapFixes = 0;

  for (const seg of subtitles) {
    if (!seg.words || seg.words.length === 0) continue;
    const totalChars = seg.words.map((w) => w.text).join(' ').length;
    if (totalChars <= maxCharsPerLine && seg.words.length <= maxWordsPerSeg) {
      out.push({ ...seg, words: seg.words.map((w) => ({ ...w })) });
      continue;
    }

    // Group words into compact readable chunks preserving real timestamps
    let chunk: typeof seg.words = [];
    let chunkLen = 0;
    let partIdx = 0;
    for (const w of seg.words) {
      const nextLen = chunkLen + (chunk.length > 0 ? 1 : 0) + w.text.length;
      if (chunk.length > 0 && (nextLen > maxCharsPerLine || chunk.length >= maxWordsPerSeg)) {
        out.push({
          ...seg,
          id: partIdx === 0 ? seg.id : `${seg.id}_p${partIdx}`,
          startSec: chunk[0].startSec,
          endSec: chunk[chunk.length - 1].endSec,
          relStartSec: chunk[0].relStartSec ?? seg.relStartSec,
          relEndSec: chunk[chunk.length - 1].relEndSec ?? seg.relEndSec,
          words: chunk,
        });
        partIdx += 1;
        splitCount += 1;
        chunk = [w];
        chunkLen = w.text.length;
      } else {
        chunk.push(w);
        chunkLen = nextLen;
      }
    }
    if (chunk.length > 0) {
      out.push({
        ...seg,
        id: partIdx === 0 ? seg.id : `${seg.id}_p${partIdx}`,
        startSec: chunk[0].startSec,
        endSec: chunk[chunk.length - 1].endSec,
        relStartSec: chunk[0].relStartSec ?? seg.relStartSec,
        relEndSec: chunk[chunk.length - 1].relEndSec ?? seg.relEndSec,
        words: chunk,
      });
    }
  }

  // Ensure monotonic non-overlapping subtitle segment boundaries
  out.sort((a, b) => a.startSec - b.startSec);
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1];
    const curr = out[i];
    if (curr.startSec < prev.endSec - 0.01) {
      const clampedEnd = round3(Math.max(prev.startSec + 0.12, curr.startSec - 0.01));
      const trimDelta = Math.max(0, prev.endSec - clampedEnd);
      prev.endSec = clampedEnd;
      const lastWord = prev.words[prev.words.length - 1];
      if (lastWord && lastWord.endSec > clampedEnd) {
        lastWord.endSec = round3(Math.max(lastWord.startSec + 0.04, clampedEnd));
        if (lastWord.relStartSec !== undefined && lastWord.relEndSec !== undefined) {
          lastWord.relEndSec = round3(Math.max(lastWord.relStartSec + 0.04, lastWord.relEndSec - trimDelta));
        }
        if (lastWord.relEndSec !== undefined) {
          prev.relEndSec = lastWord.relEndSec;
        }
      }
      overlapFixes += 1;
    }
  }

  return { subtitles: out, splitCount, overlapFixes };
}

/**
 * Deterministic 0-API Local QA & Instant Auto-Repair engine:
 * Catches and fixes empty/black scenes, missing media slots, blank text fields,
 * forbidden/required prompt rules, overlapping/rigid 0:00 audio blocks, target duration drift,
 * repeated templates/transitions, and unreadable long subtitle lines.
 */
export function runLocalQAAuditAndRepair(params: {
  raw: DirectorPlanRaw;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  virtualClips: VirtualVideoClip[];
  contentCards: MediaContentCard[];
  format: VideoFormat;
  videoStyle: DirectorVideoStyle;
  rulebook: PromptRulebook;
  evidenceGraph?: SceneEvidenceGraph;
  intentSpec?: EditingIntentSpec;
  userPrompt: string;
  outputLanguage?: OutputLanguage;
}): {
  draft: DirectorPlanRaw;
  subtitles: SubtitleSegment[];
  qaReport: QAAuditReport;
  fixesApplied: string[];
} {
  // Step 1: Deterministic critical repair pass (empty scenes/slots/fields, forbidden/required, smart audio continuity, speech cut snap)
  const critFix = applyDeterministicCriticalRepairs({
    raw: params.raw,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    speechClips: params.speechClips,
    subtitles: params.subtitles,
    virtualClips: params.virtualClips,
    rulebook: params.rulebook,
    evidenceGraph: params.evidenceGraph,
    intentSpec: params.intentSpec,
    userPrompt: params.userPrompt,
    format: params.format,
    videoStyle: params.videoStyle,
    outputLanguage: params.outputLanguage,
  });

  // Step 2: Minor in-place polish pass
  const qaTransitionFamily = selectTransitionFamily({
    videoStyle: params.videoStyle,
    format: params.format,
    tempo: params.rulebook.tempo,
    prompt: params.userPrompt,
  });
  const polished = applyMinorInPlacePolishes(critFix.draft, params.rulebook, params.format);
  const nextDraft: DirectorPlanRaw = {
    ...polished.draft,
    scenes: Array.isArray(polished.draft.scenes)
      ? polished.draft.scenes.map((s) => ({ ...s }))
      : [],
  };
  const fixesApplied = [...critFix.fixesApplied];

  // Step 3: De-duplicate back-to-back & video-wide (>10%) template repeats + back-to-back transitions + forbidden words
  const isShort = params.format === '9:16' || params.videoStyle === 'shorts_fast';
  let varietyFixes = 0;
  for (let i = 0; i < nextDraft.scenes.length; i++) {
    const sc = nextDraft.scenes[i];
    if (sc.title) sc.title = sanitizeForbiddenWords(sc.title, params.rulebook);
    if (sc.subtitle) sc.subtitle = sanitizeForbiddenWords(sc.subtitle, params.rulebook);
    if (i > 0) {
      const prev = nextDraft.scenes[i - 1];
      if (sc.transition && sc.transition === prev.transition) {
        const tr = pickEnergyAlignedTransition({
          energy: sc.isSilentGameplay ? 'high' : 'medium',
          isShort,
          videoStyle: params.videoStyle,
          prevTransition: prev.transition,
          cursor: i,
          familyPool: qaTransitionFamily.transitions,
        });
        sc.transition = tr.transition;
        sc.transitionDuration = tr.durationSec;
        varietyFixes += 1;
      }
    }
  }
  const tplDiversity = enforceVideoWideTemplateDiversity({
    scenes: nextDraft.scenes,
    format: params.format,
    videoStyle: params.videoStyle,
    visualItems: params.visualItems,
  });
  nextDraft.scenes = tplDiversity.scenes;
  varietyFixes += tplDiversity.replacedCount;
  if (varietyFixes > 0) {
    fixesApplied.push(`${varietyFixes} tekrar eden şablon/geçiş çeşitlendirildi.`);
  }

  // Step 4: Normalize unreadable long subtitles for 9:16 / 16:9 without timestamp drift
  const subNorm = normalizeSubtitlesForFormat(params.subtitles, params.format);
  if (subNorm.splitCount > 0 || subNorm.overlapFixes > 0) {
    fixesApplied.push(
      `Altyazılar ${params.format} için optimize edildi (${subNorm.splitCount} satır bölündü, ${subNorm.overlapFixes} çakışma düzeltildi).`
    );
  }

  // Step 5: Compute final audio end & run full audit with locked subtitles
  const placed = applyDesignerAudioPlacements(
    params.speechClips,
    subNorm.subtitles,
    nextDraft.audioPlacements
  );
  const totalAudioEnd =
    placed.speechClips.length > 0
      ? Math.max(...placed.speechClips.map((c) => c.timelineStartSec + c.durationSec))
      : 0;
  const subEnd =
    placed.subtitles.length > 0
      ? placed.subtitles[placed.subtitles.length - 1].endSec
      : 0;

  const issues = auditAssembledProjectPlan({
    raw: nextDraft,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    totalAudioSec: totalAudioEnd,
    subtitleEndSec: subEnd,
    virtualClips: params.virtualClips,
    contentCards: params.contentCards,
    speechClips: placed.speechClips,
    subtitles: placed.subtitles,
    format: params.format,
    rulebook: params.rulebook,
    evidenceGraph: params.evidenceGraph,
    intentSpec: params.intentSpec,
    allowSilentGaps: true,
    userPrompt: params.userPrompt,
  });

  const scored = scoreDirectorPlan({ raw: nextDraft, issues });
  const qaReport: QAAuditReport = {
    passed: scored.criticalCount === 0,
    statusLabel: scored.criticalCount === 0 ? 'Geçti' : 'Düzeltme Gerekli',
    round: 1,
    criticalCount: scored.criticalCount,
    minorCount: scored.minorCount,
    qualityScore: scored.qualityScore,
    summary:
      scored.criticalCount === 0
        ? `Yerel denetim temiz geçti (${scored.qualityScore} puan${fixesApplied.length > 0 ? `, ${fixesApplied.length} otomatik onarım` : ''}).`
        : `${scored.criticalCount} madde yerel onarım sonrası kaldı (${scored.qualityScore} puan).`,
    issues,
  };

  return {
    draft: nextDraft,
    subtitles: placed.subtitles,
    qaReport,
    fixesApplied,
  };
}

function localizeCtaExtraValue(raw: string, isEn: boolean): string {
  if (!isEn) return raw;
  const map: Record<string, string> = {
    'BİLDİRİMLER AÇIK': 'NOTIFICATIONS ON',
    'SİZİN İÇİN': 'FOR YOU',
    'YENİ BÖLÜM': 'NEW EPISODE',
    'HER HAFTA YENİ BÖLÜM': 'NEW EPISODE WEEKLY',
    'BÖLÜM ÖZETİ': 'EPISODE RECAP',
    'BÖLÜM SONU': 'END OF CHAPTER',
    'SONRAKİ BÖLÜM BAŞLIYOR': 'UP NEXT',
    'CANLI YAYIN': 'LIVE STREAM',
    'AKILDA KALANLAR': 'KEY TAKEAWAYS',
    'ÖNCEKİ BÖLÜM': 'PREVIOUS',
    'SONRAKİ BÖLÜM': 'NEXT VIDEO',
  };
  const key = raw.trim().toLocaleUpperCase('tr-TR');
  return map[key] ?? raw;
}

function buildLocalCtaExtraFields(
  templateId: number,
  copyInsights: ReturnType<typeof buildLocalCopyInsights>,
  outputLanguage: OutputLanguage = 'tr'
): Record<string, string> {
  const isEn = outputLanguage === 'en';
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
      out[field.key] = compactDisplayText(copyInsights.actionPoints[0], 68);
    } else if (field.key === 'point2' && copyInsights.actionPoints[1]) {
      out[field.key] = compactDisplayText(copyInsights.actionPoints[1], 68);
    } else if (field.key === 'point3' && copyInsights.actionPoints[2]) {
      out[field.key] = compactDisplayText(copyInsights.actionPoints[2], 68);
    } else if (field.key === 'question' && copyInsights.ctaSubtitle) {
      out[field.key] = compactDisplayText(copyInsights.ctaSubtitle, 92);
    } else if (field.key === 'nextVideoTitle' && copyInsights.shortHeadline) {
      out[field.key] = compactDisplayText(copyInsights.shortHeadline, 56);
    } else {
      out[field.key] = localizeCtaExtraValue(field.defaultValue, isEn);
    }
  }
  return out;
}

