import { createId } from '../presets';
import { selectTransitionFamily } from '../engine/transitionFamilies';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, OutputLanguage, VideoFormat } from '../types';
import {
  createThrottledCallback,
  resolveAudioDurationSafe,
  round3,
  throwIfAborted,
  yieldToMain,
  yieldWithPaint,
} from './agentProviders';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';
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
import { sanitizeForbiddenWords } from './localCopywriter';
import {
  applyDesignerAudioPlacements,
  applyDeterministicCriticalRepairs,
  applyMinorInPlacePolishes,
  auditAssembledProjectPlan,
  enforceVideoWideTemplateDiversity,
  isRawCameraFileName,
  scoreDirectorPlan,
} from './planValidator';
import {
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorVideoStyle,
  EditingIntentSpec,
  MediaContentCard,
  PromptRulebook,
  QAAuditReport,
  SceneEvidenceGraph,
  VirtualVideoClip,
} from './types';
import { pickEnergyAlignedTransition } from './semanticMatcher';
import {
  Stage03PlanInput,
  Stage03ProgressInfo,
  buildLocalDirectorPlan,
  buildLocalDirectorPlanChunkedAsync,
  sanitizeStage03WorkerInput,
} from './localPlanCore';
import { Stage03WorkerRequest, Stage03WorkerResponse } from './localDirectorWorker';

export {
  buildLocalDirectorPlan,
  buildLocalDirectorPlanChunkedAsync,
  sanitizeStage03WorkerInput,
};
export type { Stage03PlanInput, Stage03ProgressInfo };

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
    return note.trim().replace(/\s+/g, ' ').slice(0, 64);
  }
  const stripped = rawName.replace(/\.[a-zA-Z0-9]{2,5}$/, '').trim();
  if (stripped && !isRawCameraFileName(stripped)) {
    return stripped.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64);
  }
  return fallbackLabel;
}

function resolveItemAnalysisMetadata(
  item: MediaItem,
  meta: DirectorMediaNote | undefined,
  kind: 'video' | 'image'
): {
  displayName: string;
  tagSourceText: string;
  summaryText: string;
  extraKeywordText: string;
  isStockWithAttribution: boolean;
  stockConfidence?: number;
  stockLowConfidence: boolean;
} {
  const attr = item.isTemporaryStock ? item.stockAttribution : undefined;
  if (attr) {
    const desc = (attr.description ?? '').trim();
    const tags = Array.isArray(attr.tags) ? attr.tags.filter(Boolean).join(' ') : '';
    const metaDesc = `${desc} ${tags}`.trim();
    const displayName =
      meta?.displayName?.trim() ||
      (desc ? desc.slice(0, 64) : undefined) ||
      (kind === 'video' ? 'Stok Video' : 'Stok Görsel');
    const summaryText =
      meta?.note?.trim() ||
      desc ||
      tags ||
      (kind === 'video' ? 'Stok video sahnesi' : 'Stok görsel sahnesi');
    return {
      displayName,
      tagSourceText: `${meta?.note ?? ''} ${metaDesc}`.trim(),
      summaryText,
      extraKeywordText: metaDesc,
      isStockWithAttribution: true,
      stockConfidence: typeof attr.confidence === 'number' ? attr.confidence : undefined,
      stockLowConfidence: Boolean(attr.lowConfidence),
    };
  }
  const dispName = meta?.displayName?.trim() || item.name;
  return {
    displayName: dispName,
    tagSourceText: `${dispName} ${meta?.note ?? ''}`.trim(),
    summaryText: '',
    extraKeywordText: dispName,
    isStockWithAttribution: false,
    stockLowConfidence: false,
  };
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
    const resolvedMeta = resolveItemAnalysisMetadata(vid, meta, 'video');
    const dispName = resolvedMeta.displayName;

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
        resolvedMeta.tagSourceText,
        'video',
        c.visualKindHint,
        energyLevel
      );

      const conf = resolvedMeta.isStockWithAttribution
        ? (() => {
            const rawConf = resolvedMeta.stockConfidence ?? 0.5;
            const low = resolvedMeta.stockLowConfidence || rawConf < 0.35;
            return {
              score: Math.max(0.15, Math.min(0.95, Math.round(rawConf * 100) / 100)),
              level: (low ? 'uncertain' : rawConf >= 0.68 ? 'high' : 'uncertain') as 'high' | 'uncertain',
            };
          })()
        : scoreLocalMediaConfidence({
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
        resolvedMeta.isStockWithAttribution
          ? `${resolvedMeta.summaryText} (${Math.floor(c.startSec)}–${Math.floor(c.endSec)} sn)`
          : meta?.note?.trim() ||
            `${cleanDisplayTitle(dispName, meta?.note, tag === 'ekran/bilgi' ? 'Ekran / Bilgi' : 'Oyun Kesiti')} (${Math.floor(c.startSec)}–${Math.floor(c.endSec)} sn)`;

      const kwText = resolvedMeta.isStockWithAttribution
        ? `${tag} ${resolvedMeta.extraKeywordText} ${c.visualKindHint}`
        : `${tag} ${desc} ${dispName} ${c.visualKindHint}`;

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
        keywords: extractLocalKeywords(kwText),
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
        keywords: extractLocalKeywords(kwText),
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
    const resolvedMeta = resolveItemAnalysisMetadata(img, meta, 'image');
    const dispName = resolvedMeta.displayName;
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
      resolvedMeta.tagSourceText,
      'image',
      imgInfo.visualKindHint,
      'medium'
    );
    const conf = resolvedMeta.isStockWithAttribution
      ? (() => {
          const rawConf = resolvedMeta.stockConfidence ?? 0.5;
          const low = resolvedMeta.stockLowConfidence || rawConf < 0.35;
          return {
            score: Math.max(0.15, Math.min(0.95, Math.round(rawConf * 100) / 100)),
            level: (low ? 'uncertain' : rawConf >= 0.68 ? 'high' : 'uncertain') as 'high' | 'uncertain',
          };
        })()
      : scoreLocalMediaConfidence({
          fileName: img.name,
          meta,
          contentTag: tag,
          kind: 'image',
          visualKindHint: imgInfo.visualKindHint,
        });
    const summary =
      resolvedMeta.isStockWithAttribution
        ? resolvedMeta.summaryText
        : meta?.note?.trim() ||
          cleanDisplayTitle(dispName, meta?.note, tag === 'görsel sahne' ? 'Görsel' : tag);

    const imgKwText = resolvedMeta.isStockWithAttribution
      ? `${tag} ${resolvedMeta.extraKeywordText} ${imgInfo.orientation}`
      : `${tag} ${summary} ${dispName} ${imgInfo.orientation}`;

    contentCards.push({
      id: createId('card'),
      mediaId: img.id,
      kind: 'image',
      displayName: dispName,
      contentTag: tag,
      summary,
      keywords: extractLocalKeywords(imgKwText),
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
    const resolvedMeta = resolveItemAnalysisMetadata(vid, meta, 'video');
    const dispName = resolvedMeta.displayName;
    const rawDur =
      vid.duration && Number.isFinite(vid.duration) && vid.duration > 0.5
        ? Math.min(3600, vid.duration)
        : 18;
    const clipCount = rawDur >= 180 ? 4 : rawDur >= 45 ? 3 : rawDur >= 16 ? 2 : 1;
    const span = round3(Math.max(3, Math.min(12, rawDur / Math.max(1, clipCount + 0.5))));
    const tag = inferLocalContentTag(resolvedMeta.tagSourceText, 'video');
    const conf = resolvedMeta.isStockWithAttribution
      ? (() => {
          const rawConf = resolvedMeta.stockConfidence ?? 0.5;
          const low = resolvedMeta.stockLowConfidence || rawConf < 0.35;
          return {
            score: Math.max(0.15, Math.min(0.95, Math.round(rawConf * 100) / 100)),
            level: (low ? 'uncertain' : rawConf >= 0.68 ? 'high' : 'uncertain') as 'high' | 'uncertain',
          };
        })()
      : scoreLocalMediaConfidence({
          fileName: vid.name,
          meta,
          contentTag: tag,
          kind: 'video',
        });

    for (let i = 0; i < clipCount; i++) {
      const ratio = clipCount === 1 ? 0.1 : (i + 0.35) / clipCount;
      const startSec = round3(Math.max(0, Math.min(Math.max(0, rawDur - span), rawDur * ratio)));
      const endSec = round3(Math.min(rawDur, startSec + span));
      const desc = resolvedMeta.isStockWithAttribution
        ? `${resolvedMeta.summaryText} (${Math.floor(startSec)}–${Math.floor(endSec)} sn)`
        : meta?.note?.trim() ||
          `${cleanDisplayTitle(dispName, meta?.note, 'Video Kesiti')} (${Math.floor(startSec)}–${Math.floor(endSec)} sn)`;
      const kwText = resolvedMeta.isStockWithAttribution
        ? `${tag} ${resolvedMeta.extraKeywordText}`
        : `${tag} ${desc} ${dispName}`;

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
        keywords: extractLocalKeywords(kwText),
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
        keywords: extractLocalKeywords(kwText),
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
    const resolvedMeta = resolveItemAnalysisMetadata(img, meta, 'image');
    const dispName = resolvedMeta.displayName;
    const tag = inferLocalContentTag(resolvedMeta.tagSourceText, 'image');
    const conf = resolvedMeta.isStockWithAttribution
      ? (() => {
          const rawConf = resolvedMeta.stockConfidence ?? 0.5;
          const low = resolvedMeta.stockLowConfidence || rawConf < 0.35;
          return {
            score: Math.max(0.15, Math.min(0.95, Math.round(rawConf * 100) / 100)),
            level: (low ? 'uncertain' : rawConf >= 0.68 ? 'high' : 'uncertain') as 'high' | 'uncertain',
          };
        })()
      : scoreLocalMediaConfidence({
          fileName: img.name,
          meta,
          contentTag: tag,
          kind: 'image',
        });
    const summary = resolvedMeta.isStockWithAttribution
      ? resolvedMeta.summaryText
      : meta?.note?.trim() || cleanDisplayTitle(dispName, meta?.note, 'Görsel');
    const kwText = resolvedMeta.isStockWithAttribution
      ? `${tag} ${resolvedMeta.extraKeywordText}`
      : `${tag} ${summary} ${dispName}`;
    contentCards.push({
      id: createId('card'),
      mediaId: img.id,
      kind: 'image',
      displayName: dispName,
      contentTag: tag,
      summary,
      keywords: extractLocalKeywords(kwText),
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

const DEFAULT_STAGE03_WORKER_TIMEOUT_MS = 35_000;

async function runStage03InWebWorker(params: {
  payload: Stage03PlanInput;
  signal?: AbortSignal;
  onProgress?: (info: Stage03ProgressInfo) => void;
  workerFactory?: () => Worker;
  timeoutMs?: number;
}): Promise<DirectorPlanRaw> {
  const worker = params.workerFactory
    ? params.workerFactory()
    : new Worker(new URL('./localDirectorWorker.ts', import.meta.url), { type: 'module' });

  const requestId = createId('st03w');
  const timeoutMs = Math.max(
    1_000,
    Math.min(60_000, params.timeoutMs ?? DEFAULT_STAGE03_WORKER_TIMEOUT_MS)
  );

  return new Promise<DirectorPlanRaw>((resolve, reject) => {
    let settled = false;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (safetyTimer !== null) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      params.signal?.removeEventListener('abort', handleAbort);
      worker.onmessage = null;
      worker.onerror = null;
      try {
        worker.terminate();
      } catch {
        // ignore terminate error
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (plan: DirectorPlanRaw) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(plan);
    };

    const handleAbort = () => {
      try {
        worker.postMessage({ type: 'CANCEL', requestId } satisfies Stage03WorkerRequest);
      } catch {
        // ignore postMessage failure during cancellation
      }
      fail(new Error('İşlem iptal edildi.'));
    };

    if (params.signal?.aborted) {
      handleAbort();
      return;
    }

    params.signal?.addEventListener('abort', handleAbort, { once: true });

    safetyTimer = setTimeout(() => {
      fail(new Error('Stage 03 Worker yanıt süresi aşıldı.'));
    }, timeoutMs + 1500);

    worker.onmessage = (event: MessageEvent<Stage03WorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.requestId !== requestId) return;
      if (msg.type === 'PROGRESS') {
        params.onProgress?.({ percent: msg.percent, detail: msg.detail });
        return;
      }
      if (msg.type === 'RESULT') {
        succeed(msg.plan);
        return;
      }
      if (msg.type === 'ERROR') {
        fail(new Error(msg.message || 'Stage 03 Worker hata verdi.'));
      }
    };

    worker.onerror = (event: ErrorEvent | Event) => {
      const errMsg =
        'message' in event && typeof event.message === 'string' && event.message
          ? event.message
          : 'Stage 03 Worker başlatılamadı.';
      fail(new Error(errMsg));
    };

    const startReq: Stage03WorkerRequest = {
      type: 'START',
      requestId,
      payload: params.payload,
      timeoutMs,
    };
    worker.postMessage(startReq);
  });
}

/**
 * Async wrapper for Stage 03 local skeleton construction.
 * Offloads heavy synchronous script alignment + 4-signal matching + scene skeleton
 * into a cancellable DOM-independent Web Worker with compact JSON-only metadata
 * (2 GB RAM safe). Automatically falls back to 5–8 ms chunked `yieldToMain()` slices
 * when Worker is unavailable or unsupported.
 */
export async function buildLocalDirectorPlanAsync(
  params: Stage03PlanInput & {
    signal?: AbortSignal;
    onProgress?: (info: Stage03ProgressInfo) => void;
    workerFactory?: () => Worker;
    workerTimeoutMs?: number;
  }
): Promise<DirectorPlanRaw> {
  const t0 = Date.now();
  throwIfAborted(params.signal);

  const throttledProgress = createThrottledCallback(
    (info: Stage03ProgressInfo) => {
      params.onProgress?.(info);
    },
    320
  );

  // Strip Blobs/URLs/Canvas refs before worker clone or chunked run
  const safePayload = sanitizeStage03WorkerInput(params);

  let plan: DirectorPlanRaw | null = null;
  let executionMode: 'worker' | 'chunked_fallback' = 'chunked_fallback';
  const canTryWorker = Boolean(params.workerFactory) || typeof Worker !== 'undefined';

  if (canTryWorker) {
    try {
      plan = await runStage03InWebWorker({
        payload: safePayload,
        signal: params.signal,
        workerFactory: params.workerFactory,
        timeoutMs: params.workerTimeoutMs,
        onProgress: (info) => throttledProgress.call(info),
      });
      executionMode = 'worker';
    } catch (workerErr) {
      if (params.signal?.aborted) {
        throttledProgress.cancel();
        throw new Error('İşlem iptal edildi.');
      }
      const errMsg = workerErr instanceof Error ? workerErr.message : String(workerErr);
      pushDiagnosticLog(
        'WARN',
        'AIDirector',
        `[Stage03] worker_fallback_to_chunked (${errMsg})`
      );
    }
  }

  if (!plan) {
    executionMode = 'chunked_fallback';
    plan = await buildLocalDirectorPlanChunkedAsync({
      ...safePayload,
      signal: params.signal,
      sliceBudgetMs: 6,
      yieldFn: () => yieldToMain(),
      onProgress: (info) => throttledProgress.call(info),
    });
  }

  throttledProgress.flush();
  const elapsedMs = Date.now() - t0;
  pushDiagnosticLog(
    'INFO',
    'AIDirector',
    `[Stage03] local_skeleton_done (${elapsedMs}ms, mode=${executionMode}, scenes=${plan.scenes?.length ?? 0}, audio=${plan.audioPlacements?.length ?? 0})`
  );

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

