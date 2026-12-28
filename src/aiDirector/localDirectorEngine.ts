import { createId } from '../presets';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, TransitionType, VideoFormat } from '../types';
import { resolveAudioDurationSafe, round3, throwIfAborted } from './agentProviders';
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
  buildLocalCopyInsights,
  compactDisplayText,
  enrichLocalSceneCopy,
  sanitizeForbiddenWords,
  summarizeSubtitleWindowForScene,
} from './localCopywriter';
import {
  applyDesignerAudioPlacements,
  applyDeterministicCriticalRepairs,
  applyMinorInPlacePolishes,
  auditAssembledProjectPlan,
  isRawCameraFileName,
  scoreDirectorPlan,
} from './planValidator';
import {
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  DirectorVideoStyle,
  MediaContentCard,
  PlannedAudioPlacement,
  PromptRulebook,
  QAAuditReport,
  VirtualVideoClip,
} from './types';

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
    return compactDisplayText(note.trim(), 42);
  }
  const stripped = rawName.replace(/\.[a-zA-Z0-9]{2,5}$/, '').trim();
  if (stripped && !isRawCameraFileName(stripped)) {
    return compactDisplayText(stripped.replace(/[_-]+/g, ' '), 42);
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
}> {
  const virtualClips: VirtualVideoClip[] = [];
  const contentCards: MediaContentCard[] = [];
  const totalCount = Math.max(1, params.videoItems.length + params.imageItems.length);
  const keptVideoSignatures: Array<{ mediaId: string; signature: Uint8Array }> = [];
  const keptImageSignatures: Uint8Array[] = [];
  let removedDuplicateCount = 0;
  let processed = 0;

  // 1. Scan videos SEQUENTIALLY (1 video at a time to protect tablet RAM)
  for (const vid of params.videoItems) {
    throwIfAborted(params.signal);
    const meta = params.mediaNotes[vid.id];
    const dispName = meta?.displayName?.trim() || vid.name;

    const analysis = await analyzeVideoLocallySafe({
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
    // Add motion-rich or scene-boundary sample points
    const rankedSamples = [...analysis.samples]
      .filter((s) => s.brightness >= 0.045) // reject pure black/blank loading frames
      .sort((a, b) => b.motionDelta - a.motionDelta);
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

      const motionScore = Math.min(1, nearestSample?.motionDelta ?? analysis.averageMotion);
      const energyVal = getWindowAverageEnergy(analysis.audioEnergy, startSec, endSec);
      const energyScore = energyVal ?? Math.min(1, motionScore * 2.1 + 0.15);
      const silenceRatio = getSilenceOverlapRatio(analysis.audioEnergy, startSec, endSec);

      // Skip windows that are overwhelmingly dead silence / loading screens
      if (silenceRatio >= 0.78 && motionScore < 0.08 && candidateCenters.length > 1) {
        continue;
      }

      const visualKindHint: 'action' | 'static_screen' | 'balanced' =
        motionScore >= 0.165 ? 'action' : motionScore <= 0.065 ? 'static_screen' : 'balanced';

      const combinedScore =
        energyScore * 0.48 +
        Math.min(1, motionScore * 3.0) * 0.36 +
        (1 - silenceRatio) * 0.16;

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

    const imgInfo = await analyzeImageLocallySafe(img);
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
    summaryText: `Yerel: ${virtualClips.length} kesit · ${contentCards.length} kart (${highConfidenceCount} yüksek güven, ${uncertainConfidenceCount} belirsiz${removedDuplicateCount > 0 ? `, ${removedDuplicateCount} tekrar elendi` : ''})`,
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
  const lower = prompt.toLocaleLowerCase('tr-TR');
  if (/altın|sıcak|ateş|heyecan|aksiyon|retro/.test(lower)) return 'kehribar-koyu';
  if (/doğa|para|kazanç|teknoloji|kod|yeşil|modern/.test(lower)) return 'zumrut-modern';
  if (/aydınlık|temiz|ferah|eğitim|beyaz/.test(lower) && style === 'tutorial') return 'okyanus-acik';
  if (style === 'documentary') return 'gece-studyo';
  return style === 'shorts_fast' ? 'kehribar-koyu' : 'gece-studyo';
}

const SINGLE_MEDIA_TEMPLATE_POOL = [1, 2, 3, 5, 6, 8, 10, 11, 12];
const TITLE_OPENING_TEMPLATES: Record<DirectorVideoStyle, number[]> = {
  energetic_youtube: [1, 10, 14, 6],
  shorts_fast: [18, 11, 10, 1],
  documentary: [6, 9, 7, 4],
  tutorial: [15, 6, 3, 7],
};
const CTA_TEMPLATES: Record<DirectorVideoStyle, number> = {
  energetic_youtube: 1,
  shorts_fast: 2,
  documentary: 3,
  tutorial: 4,
};

function pickUniqueTemplate(pool: number[], prevId: number | undefined, cursor: number): number {
  for (let i = 0; i < pool.length; i++) {
    const candidate = pool[(cursor + i) % pool.length];
    if (candidate !== prevId) return candidate;
  }
  return pool[cursor % pool.length];
}

function pickUniqueTransition(pool: TransitionType[], prev: string | undefined, cursor: number): TransitionType {
  for (let i = 0; i < pool.length; i++) {
    const candidate = pool[(cursor + i) % pool.length];
    if (candidate !== prev) return candidate;
  }
  return pool[cursor % pool.length];
}

/**
 * Builds a complete, cohesive, story-driven DirectorPlanRaw entirely offline (0 API):
 * - Opening high-energy hook clip + punchy title template
 * - Topic-synced development (static screen/info visuals for explanation, action clips for excitement)
 * - Natural breathing gaps & silent gameplay moments (never splitting continuous narration!)
 * - Clean prompt-aligned closing CTA
 * - Zero back-to-back repeated templates or transitions
 * - Per-scene matchConfidence & aiEnhanceCandidate tags for Hybrid mode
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
}): DirectorPlanRaw {
  const isShort = params.format === '9:16' || params.videoStyle === 'shorts_fast';
  const transitions =
    LOCAL_TRANSITIONS_BY_STYLE[params.videoStyle] || LOCAL_TRANSITIONS_BY_STYLE.energetic_youtube;
  const baseDur = isShort ? 3.2 : params.videoStyle === 'documentary' ? 5.0 : 4.2;
  const subtitles = params.existingSubtitles ?? [];

  const copyInsights = buildLocalCopyInsights({
    userPrompt: params.userPrompt,
    subtitles,
    contentCards: params.contentCards,
    virtualClips: params.virtualClips,
    videoStyle: params.videoStyle,
    rulebook: params.rulebook,
    isShort,
  });

  // 1. Smart audio placements FIRST so scene durations & topic matches align with real audio!
  const isFast =
    params.rulebook.tempo === 'fast' ||
    /(?:hızlı|kesintisiz|tempolu|durmadan|peş\s*peşe|shorts\s*hızlı)/i.test(params.userPrompt || '');
  const hasVideo = params.visualItems.some((v) => v.kind === 'video');
  const audioPlacements: PlannedAudioPlacement[] = [];
  let audioCursor = !isFast && hasVideo ? 0.9 : 0;
  const gapBetween = isFast ? 0.14 : hasVideo ? 0.65 : 0.25;

  for (const clip of params.speechClips) {
    audioPlacements.push({
      clipId: clip.id,
      mediaId: clip.mediaId,
      displayName: clip.name,
      timelineStartSec: round3(audioCursor),
      reason: isFast ? 'Hızlı tempo sürekli anlatım' : 'Doğal nefes boşluklu hikâye ritmi',
    });
    audioCursor += clip.durationSec + gapBetween;
  }

  const placedAudioEndSec =
    audioPlacements.length > 0 && params.speechClips.length > 0
      ? audioPlacements[audioPlacements.length - 1].timelineStartSec +
        params.speechClips[params.speechClips.length - 1].durationSec
      : 0;

  // 2. Build story-ordered media pool (hottest energy clip promoted to opening hook!)
  const sortedClips = [...params.virtualClips].sort(
    (a, b) => (b.energyScore ?? 0.5) - (a.energyScore ?? 0.5)
  );
  const hookClip = sortedClips[0];
  const remainingClips = hookClip
    ? params.virtualClips.filter((c) => c.id !== hookClip.id)
    : [];

  const scenes: DirectorPlanSceneRaw[] = [];
  let prevTemplateId: number | undefined;
  let prevTransition: string | undefined;
  let tCursor = 0;

  // --- ACT 1: OPENING HOOK ---
  const openerTpl = TITLE_OPENING_TEMPLATES[params.videoStyle][0] ?? 1;
  scenes.push({
    type: 'title',
    templateId: openerTpl,
    kicker:
      params.videoStyle === 'tutorial'
        ? 'REHBER'
        : params.videoStyle === 'documentary'
          ? 'DOSYA'
          : isShort
            ? 'ŞOK AN'
            : 'BAŞLIYORUZ',
    title: copyInsights.shortHeadline,
    subtitle: copyInsights.subHeadline,
    duration: isShort ? 2.4 : 2.9,
    transition: pickUniqueTransition(transitions, prevTransition, 0),
    transitionDuration: isShort ? 0.35 : 0.5,
    textAnimation: isShort ? 'wordBounce' : 'maskSlide',
    motionStyle: isShort ? 'sharp' : 'smooth',
    matchConfidence: 'high',
    matchConfidenceScore: 0.85,
    aiEnhanceCandidate: true,
  });
  prevTemplateId = openerTpl;
  prevTransition = scenes[0].transition;
  tCursor += scenes[0].duration ?? 2.8;

  // Immediate high-energy visual hook right after title (for strong first-5-second retention!)
  if (hookClip && !params.rulebook.skipAllVisuals) {
    const hookDur = Math.max(2.4, Math.min(isShort ? 3.4 : 4.8, hookClip.durationSec));
    const hookTpl = isShort ? 12 : 11;
    const hookTrans = pickUniqueTransition(transitions, prevTransition, 1);
    const subHighlight = summarizeSubtitleWindowForScene(
      subtitles,
      tCursor,
      tCursor + hookDur,
      params.rulebook
    );
    const hookCaption =
      subHighlight ||
      compactDisplayText(
        params.mediaNotes[hookClip.mediaId]?.note || hookClip.contentTag || 'Öne Çıkan An',
        36
      );

    scenes.push({
      type: 'media',
      templateId: hookTpl,
      title: hookCaption,
      subtitle: 'En yüksek enerjili açılış anı',
      duration: round3(hookDur),
      transition: hookTrans,
      transitionDuration: isShort ? 0.32 : 0.45,
      topicTag: hookClip.contentTag,
      speechMatch: subHighlight ?? undefined,
      isSilentGameplay: params.speechClips.length === 0 || (hookClip.energyScore ?? 0) >= 0.72,
      fit: 'contain',
      layout: 'framed',
      showCaption: true,
      matchConfidence: hookClip.confidenceLevel ?? 'uncertain',
      matchConfidenceScore: hookClip.confidenceScore ?? 0.55,
      aiEnhanceCandidate: hookClip.confidenceLevel !== 'high',
      mediaSlots: [
        {
          mediaId: hookClip.mediaId,
          fileName: hookClip.fileName,
          startOffset: hookClip.startSec,
          muteVideo: params.speechClips.length > 0 && (hookClip.energyScore ?? 0) < 0.72,
          contentTag: hookClip.contentTag,
        },
      ],
    });
    prevTemplateId = hookTpl;
    prevTransition = hookTrans;
    tCursor += hookDur;
  }

  // --- ACT 2: TOPIC-SYNCED DEVELOPMENT ---
  if (params.visualItems.length > 0 && !params.rulebook.skipAllVisuals) {
    // Combine remaining video clips & static images into one smart selectable pool
    const remainingImages = params.visualItems.filter((v) => v.kind === 'image');
    const usedVideoClipIds = new Set<string>();
    const usedImageIds = new Set<string>();

    const totalSlotsNeeded = Math.max(
      remainingClips.length + remainingImages.length,
      placedAudioEndSec > tCursor + 4 ? Math.min(12, Math.ceil((placedAudioEndSec - tCursor) / baseDur)) : 0
    );

    const mediaPoolSize = remainingClips.length + remainingImages.length;
    const devSceneCount = Math.min(14, Math.max(mediaPoolSize, totalSlotsNeeded > 0 ? Math.min(totalSlotsNeeded, mediaPoolSize + 2) : 0));

    // Insert 1 mid-video stat or highlight card for storytelling rhythm when video has >= 4 scenes
    const insertHighlightCardAt =
      devSceneCount >= 4 && (copyInsights.stats.length > 0 || copyInsights.actionPoints.length >= 2)
        ? Math.floor(devSceneCount / 2)
        : -1;

    for (let i = 0; i < devSceneCount; i++) {
      if (i === insertHighlightCardAt) {
        const trans = pickUniqueTransition(transitions, prevTransition, i + 2);
        if (copyInsights.stats.length > 0) {
          const st = copyInsights.stats[0];
          scenes.push({
            type: 'stat',
            templateId: 1,
            title: compactDisplayText(st.label, 34),
            subtitle: copyInsights.subHeadline,
            value: st.value,
            suffix: st.suffix,
            unitLabel: st.label,
            barProgress: Math.min(100, Math.max(25, st.value <= 100 ? st.value : 85)),
            showBar: true,
            duration: isShort ? 2.6 : 3.4,
            transition: trans,
            transitionDuration: 0.42,
            matchConfidence: 'high',
            matchConfidenceScore: 0.82,
            aiEnhanceCandidate: true,
          });
          prevTemplateId = 1;
        } else {
          scenes.push({
            type: 'cards',
            templateId: 4,
            title: 'Kısa Özet',
            subtitle: copyInsights.subHeadline,
            duration: isShort ? 3.0 : 3.8,
            transition: trans,
            transitionDuration: 0.45,
            cards: copyInsights.actionPoints.slice(0, 3).map((pt, ci) => ({
              label: `0${ci + 1}`,
              title: compactDisplayText(pt, 28),
              description: compactDisplayText(copyInsights.keywords[ci] || 'Öne çıkan nokta', 48),
            })),
            matchConfidence: 'high',
            matchConfidenceScore: 0.8,
            aiEnhanceCandidate: true,
          });
          prevTemplateId = 4;
        }
        prevTransition = trans;
        tCursor += scenes[scenes.length - 1].duration ?? 3.2;
      }

      // Inspect current subtitle text to detect explanatory vs action moment
      const subSnippet = summarizeSubtitleWindowForScene(
        subtitles,
        tCursor,
        tCursor + baseDur,
        params.rulebook,
        64
      );
      const isExplanatoryMoment = Boolean(
        subSnippet &&
          /(?:nasıl|neden|ayar|kod|sistem|menü|lobi|örnek|çünkü|adım|bilgi|yapay|geliştir)/i.test(subSnippet)
      );
      const isActionMoment = Boolean(
        subSnippet &&
          /(?:bomba|patla|vur|öl|komik|gül|şok|efsane|koş|kaç|kazan|final|boss|hızlı)/i.test(subSnippet)
      );

      // Score all unused video clips and images for best topic & energy fit
      let bestPick:
        | { kind: 'video'; clip: VirtualVideoClip; score: number }
        | { kind: 'image'; item: MediaItem; card?: MediaContentCard; score: number }
        | null = null;

      for (const vc of remainingClips) {
        if (usedVideoClipIds.has(vc.id)) continue;
        let sc = 0.45 + (vc.energyScore ?? 0.4) * 0.25;
        if (isActionMoment && vc.visualKindHint === 'action') sc += 0.35;
        if (isExplanatoryMoment && vc.visualKindHint === 'static_screen') sc += 0.32;
        if (subSnippet) {
          sc += computeKeywordOverlapScore([subSnippet], vc.keywords ?? []) * 0.45;
        }
        if (vc.confidenceLevel === 'high') sc += 0.08;
        if (!bestPick || sc > bestPick.score) {
          bestPick = { kind: 'video', clip: vc, score: sc };
        }
      }

      for (const img of remainingImages) {
        if (usedImageIds.has(img.id)) continue;
        const card = params.contentCards.find((c) => c.mediaId === img.id);
        let sc = 0.42;
        if (isExplanatoryMoment) sc += 0.36; // static images excel for explanations!
        if (isActionMoment) sc -= 0.12;
        if (subSnippet && card) {
          sc += computeKeywordOverlapScore([subSnippet], card.keywords ?? []) * 0.5;
        }
        if (card?.confidenceLevel === 'high') sc += 0.08;
        if (!bestPick || sc > bestPick.score) {
          bestPick = { kind: 'image', item: img, card, score: sc };
        }
      }

      if (!bestPick) {
        // Out of unique items; stop rather than repeating duplicates!
        break;
      }

      const tplPool =
        bestPick.kind === 'image' && bestPick.item.height && bestPick.item.width && bestPick.item.height > bestPick.item.width
          ? [4, 6, 2, 3, 12]
          : SINGLE_MEDIA_TEMPLATE_POOL;
      const tpl = pickUniqueTemplate(tplPool, prevTemplateId, i + 1);
      const trans = pickUniqueTransition(transitions, prevTransition, i + 2);

      if (bestPick.kind === 'video') {
        const vc = bestPick.clip;
        usedVideoClipIds.add(vc.id);
        const dur = round3(Math.max(2.5, Math.min(isShort ? 4.8 : 9.0, vc.durationSec)));
        const hasAudioNow = audioPlacements.some((p, idx) => {
          const clipDur = params.speechClips[idx]?.durationSec ?? 0;
          return p.timelineStartSec < tCursor + dur && p.timelineStartSec + clipDur > tCursor;
        });

        const matchConfScore = Math.min(0.96, round3(Math.max(vc.confidenceScore ?? 0.45, bestPick.score * 0.85)));
        const matchConfLevel = matchConfScore >= 0.68 ? 'high' : 'uncertain';

        scenes.push({
          type: 'media',
          templateId: tpl,
          title: compactDisplayText(
            subSnippet || cleanDisplayTitle(vc.displayName, params.mediaNotes[vc.mediaId]?.note, vc.contentTag || 'Oynanış Kesiti'),
            isShort ? 30 : 42
          ),
          subtitle: compactDisplayText(vc.description, isShort ? 50 : 70),
          duration: dur,
          transition: trans,
          transitionDuration: isShort ? 0.34 : 0.48,
          topicTag: vc.contentTag,
          speechMatch: subSnippet ?? undefined,
          isSilentGameplay: !hasAudioNow && hasVideo,
          fit: 'contain',
          layout: 'framed',
          showCaption: true,
          matchConfidence: matchConfLevel,
          matchConfidenceScore: matchConfScore,
          aiEnhanceCandidate: matchConfLevel === 'uncertain',
          mediaSlots: [
            {
              mediaId: vc.mediaId,
              fileName: vc.fileName,
              startOffset: vc.startSec,
              muteVideo: hasAudioNow,
              contentTag: vc.contentTag,
            },
          ],
        });
        tCursor += dur;
      } else {
        const { item: img, card } = bestPick;
        usedImageIds.add(img.id);
        const meta = params.mediaNotes[img.id];
        const dur = round3(baseDur);
        const matchConfScore = Math.min(0.96, round3(Math.max(card?.confidenceScore ?? 0.45, bestPick.score * 0.82)));
        const matchConfLevel = matchConfScore >= 0.68 ? 'high' : 'uncertain';

        scenes.push({
          type: 'media',
          templateId: tpl,
          title: compactDisplayText(
            subSnippet || cleanDisplayTitle(meta?.displayName || img.name, meta?.note, card?.contentTag || 'Görsel'),
            isShort ? 30 : 42
          ),
          subtitle: compactDisplayText(card?.summary || 'Orijinal görsel karesi', isShort ? 50 : 70),
          duration: dur,
          transition: trans,
          transitionDuration: isShort ? 0.35 : 0.48,
          topicTag: card?.contentTag,
          speechMatch: subSnippet ?? undefined,
          fit: 'contain',
          layout: 'framed',
          showCaption: true,
          matchConfidence: matchConfLevel,
          matchConfidenceScore: matchConfScore,
          aiEnhanceCandidate: matchConfLevel === 'uncertain',
          mediaSlots: [
            {
              mediaId: img.id,
              fileName: img.name,
              muteVideo: false,
              contentTag: card?.contentTag,
            },
          ],
        });
        tCursor += dur;
      }
      prevTemplateId = tpl;
      prevTransition = trans;
    }
  } else {
    // Text/Audio-only structured story: Cards + List + optional Stat
    const trans1 = pickUniqueTransition(transitions, prevTransition, 2);
    scenes.push({
      type: 'cards',
      templateId: 4,
      title: 'Temel Noktalar',
      subtitle: copyInsights.subHeadline,
      duration: 4.4,
      transition: trans1,
      cards: (copyInsights.actionPoints.length >= 2
        ? copyInsights.actionPoints.slice(0, 3)
        : ['Giriş ve ana fikir', 'Öne çıkan detaylar', 'Sonuç ve çağrı']
      ).map((h, i) => ({
        label: `0${i + 1}`,
        title: compactDisplayText(h, 30),
        description: compactDisplayText(copyInsights.keywords[i] ? `${copyInsights.keywords[i]} vurgusu` : 'Ana başlık', 56),
      })),
      matchConfidence: 'high',
      matchConfidenceScore: 0.84,
      aiEnhanceCandidate: true,
    });
    prevTransition = trans1;
    tCursor += 4.4;

    if (copyInsights.stats.length > 0) {
      const st = copyInsights.stats[0];
      const transS = pickUniqueTransition(transitions, prevTransition, 3);
      scenes.push({
        type: 'stat',
        templateId: 1,
        title: compactDisplayText(st.label, 34),
        subtitle: copyInsights.subHeadline,
        value: st.value,
        suffix: st.suffix,
        unitLabel: st.label,
        barProgress: Math.min(100, Math.max(25, st.value <= 100 ? st.value : 85)),
        showBar: true,
        duration: 3.6,
        transition: transS,
        matchConfidence: 'high',
        matchConfidenceScore: 0.82,
      });
      prevTransition = transS;
      tCursor += 3.6;
    }

    const trans2 = pickUniqueTransition(transitions, prevTransition, 4);
    scenes.push({
      type: 'list',
      templateId: 1,
      style: 'numbered',
      title: 'Hızlı Özet',
      subtitle: 'Adım adım akış',
      duration: 4.2,
      transition: trans2,
      items: (copyInsights.keywords.length >= 3
        ? copyInsights.keywords.slice(0, 4)
        : ['Ana Fikir', 'Kritik Nokta', 'Uygulama']
      ).map((k, idx) => ({
        title: compactDisplayText(k[0].toLocaleUpperCase('tr-TR') + k.slice(1), 32),
        value: `#${idx + 1}`,
      })),
      matchConfidence: 'high',
      matchConfidenceScore: 0.8,
    });
    prevTransition = trans2;
    tCursor += 4.2;
  }

  // --- ACT 3: CLEAN CLOSING CTA ---
  const ctaTpl = CTA_TEMPLATES[params.videoStyle] ?? 1;
  scenes.push({
    type: 'cta',
    templateId: ctaTpl,
    title: copyInsights.ctaTitle,
    subtitle: copyInsights.ctaSubtitle,
    channelName: params.rulebook.channelHandle || 'Wero Studio',
    handle: params.rulebook.channelHandle || '',
    buttonText: copyInsights.ctaButton,
    duration: isShort ? 2.6 : 3.2,
    transition: 'fade',
    transitionDuration: 0.5,
    matchConfidence: 'high',
    matchConfidenceScore: 0.9,
    aiEnhanceCandidate: true,
  });

  // Stretch smoothly if narration runs longer than initial scene sum
  const sceneSum = scenes.reduce((s, sc) => s + (sc.duration ?? baseDur), 0);
  if (placedAudioEndSec + 0.6 > sceneSum && scenes.length > 2) {
    const extraPerScene = (placedAudioEndSec + 0.6 - sceneSum) / (scenes.length - 1);
    for (let i = 1; i < scenes.length; i++) {
      scenes[i].duration = Math.min(24, round3((scenes[i].duration ?? baseDur) + extraPerScene));
    }
  }

  // Adjust toward explicit target duration from rulebook when specified
  if (params.rulebook.targetDurationSec && params.rulebook.targetDurationSec >= 6 && scenes.length >= 2) {
    const curr = scenes.reduce((s, sc) => s + (sc.duration ?? baseDur), 0);
    const minNeeded = Math.max(6, placedAudioEndSec + 0.5);
    const goal = Math.max(minNeeded, params.rulebook.targetDurationSec);
    if (curr > 0 && Math.abs(goal - curr) > 2.0) {
      const ratio = Math.max(0.55, Math.min(2.0, goal / curr));
      for (let i = 0; i < scenes.length; i++) {
        scenes[i].duration = Math.max(2.0, Math.min(24, round3((scenes[i].duration ?? baseDur) * ratio)));
      }
    }
  }

  // Run offline smart copywriter sweep so no field is empty, forbidden words are gone,
  // required words are present, and AI-enhance candidates are marked cleanly
  const enrichedScenes = enrichLocalSceneCopy({
    scenes,
    insights: copyInsights,
    rulebook: params.rulebook,
    isShort,
  });

  return {
    summary: `Cihaz içi yerel kurgu planı (${enrichedScenes.length} sahne, 0 API).`,
    recommendedPaletteId: pickLocalPaletteId(params.videoStyle, params.userPrompt),
    recommendedBgMotion: params.videoStyle === 'documentary' ? 'lightRings' : 'risingParticles',
    recommendedShowWaveform: params.speechClips.length > 0 && params.visualItems.length === 0,
    recommendedBgMusicVolume: params.speechClips.length > 0 ? 0.19 : 0.42,
    recommendedBgMusicAutoDuck: true,
    recommendedSubtitlePosition: 'bottom',
    recommendedSubtitlePreset: params.format === '9:16' ? 'shorts_bold' : 'clean_bar',
    recommendedSubtitleWordsPerLine: params.format === '9:16' ? 3 : 5,
    recommendedSubtitleFontSize: params.format === '9:16' ? 54 : 44,
    audioPlacements,
    scenes: enrichedScenes,
  };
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
        words: chunk,
      });
    }
  }

  // Ensure monotonic non-overlapping subtitle segment boundaries
  out.sort((a, b) => a.startSec - b.startSec);
  for (let i = 1; i < out.length; i++) {
    if (out[i].startSec < out[i - 1].endSec - 0.02) {
      out[i - 1].endSec = round3(Math.max(out[i - 1].startSec + 0.15, out[i].startSec - 0.02));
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
  userPrompt: string;
}): {
  draft: DirectorPlanRaw;
  subtitles: SubtitleSegment[];
  qaReport: QAAuditReport;
  fixesApplied: string[];
} {
  // Step 1: Deterministic critical repair pass (empty scenes/slots/fields, forbidden/required, smart audio continuity)
  const critFix = applyDeterministicCriticalRepairs({
    raw: params.raw,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    speechClips: params.speechClips,
    virtualClips: params.virtualClips,
    rulebook: params.rulebook,
    userPrompt: params.userPrompt,
  });

  // Step 2: Minor in-place polish pass
  const polished = applyMinorInPlacePolishes(critFix.draft, params.rulebook);
  const nextDraft: DirectorPlanRaw = {
    ...polished.draft,
    scenes: Array.isArray(polished.draft.scenes)
      ? polished.draft.scenes.map((s) => ({ ...s }))
      : [],
  };
  const fixesApplied = [...critFix.fixesApplied];

  // Step 3: De-duplicate back-to-back identical templates & transitions + enforce forbidden word strip
  const transitions =
    LOCAL_TRANSITIONS_BY_STYLE[params.videoStyle] || LOCAL_TRANSITIONS_BY_STYLE.energetic_youtube;
  let varietyFixes = 0;
  for (let i = 0; i < nextDraft.scenes.length; i++) {
    const sc = nextDraft.scenes[i];
    if (sc.title) sc.title = sanitizeForbiddenWords(sc.title, params.rulebook);
    if (sc.subtitle) sc.subtitle = sanitizeForbiddenWords(sc.subtitle, params.rulebook);
    if (i > 0) {
      const prev = nextDraft.scenes[i - 1];
      if (sc.type === prev.type && sc.templateId === prev.templateId) {
        sc.templateId =
          sc.type === 'media'
            ? pickUniqueTemplate(SINGLE_MEDIA_TEMPLATE_POOL, prev.templateId, i)
            : ((sc.templateId ?? 1) % 8) + 1;
        varietyFixes += 1;
      }
      if (sc.transition && sc.transition === prev.transition) {
        sc.transition = pickUniqueTransition(transitions, prev.transition, i);
        varietyFixes += 1;
      }
    }
  }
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

  // Step 5: Compute final audio end & run full audit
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
    speechClips: params.speechClips,
    subtitles: placed.subtitles,
    format: params.format,
    rulebook: params.rulebook,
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
    subtitles: subNorm.subtitles,
    qaReport,
    fixesApplied,
  };
}
