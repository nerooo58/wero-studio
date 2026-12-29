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
  const baseDur = isShort ? 3.4 : params.videoStyle === 'documentary' ? 5.0 : 4.4;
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

  const isFast =
    params.rulebook.tempo === 'fast' ||
    /(?:hızlı|kesintisiz|tempolu|durmadan|peş\s*peşe|shorts\s*hızlı)/i.test(params.userPrompt || '');
  const hasVideo = params.visualItems.some((v) => v.kind === 'video');

  // Helper: extract full spoken text for a specific SpeechClip
  const getClipSpeechText = (clip: SpeechClip): string => {
    const segs = subtitles
      .filter((s) => s.clipId === clip.id)
      .sort((a, b) => a.startSec - b.startSec);
    if (segs.length > 0) {
      return segs
        .map((s) => s.words.map((w) => w.text).join(' '))
        .join(' ')
        .trim();
    }
    const overlap = subtitles.filter(
      (s) => s.endSec > clip.timelineStartSec && s.startSec < clip.timelineStartSec + clip.durationSec
    );
    return overlap
      .map((s) => s.words.map((w) => w.text).join(' '))
      .join(' ')
      .trim();
  };

  // Helper: strict semantic score between a speech/topic blob and a media clip or image card
  const scoreVisualAgainstTopic = (
    topicText: string,
    candidate: {
      kind: 'image' | 'video';
      contentTag?: string;
      keywords?: string[];
      summary?: string;
      visualKindHint?: 'action' | 'static_screen' | 'balanced';
      energyLevel?: 'low' | 'medium' | 'high';
    }
  ): number => {
    const lowerTopic = topicText.toLocaleLowerCase('tr-TR');
    const isExplanatoryTopic = /(?:nasıl|neden|ayar|kod|sistem|menü|lobi|örnek|çünkü|adım|bilgi|yapay|geliştir|arayüz|ekran|anlat|özellik|tasarım|studio)/.test(
      lowerTopic
    );
    const isActionTopic = /(?:bomba|patla|vur|öl|komik|gül|şok|efsane|koş|kaç|kazan|final|boss|aksiyon|oyna)/.test(
      lowerTopic
    );

    const kwPool = Array.from(
      new Set([
        ...(candidate.keywords ?? []),
        ...extractLocalKeywords(`${candidate.contentTag ?? ''} ${candidate.summary ?? ''}`),
      ])
    );
    const kwScore = computeKeywordOverlapScore([topicText], kwPool);
    const tagLower = (candidate.contentTag ?? '').toLocaleLowerCase('tr-TR');
    const tagHit = tagLower.length >= 3 && lowerTopic.includes(tagLower.split('/')[0]) ? 0.35 : 0;

    let styleAlignment = 0;
    if (isExplanatoryTopic) {
      if (candidate.visualKindHint === 'static_screen' || candidate.kind === 'image') {
        styleAlignment += 0.24;
      } else if (candidate.visualKindHint === 'action' && kwScore === 0 && tagHit === 0) {
        // Strictly penalize gameplay videos during UI/AI/code explanations!
        styleAlignment -= 0.4;
      }
    } else if (isActionTopic) {
      if (candidate.visualKindHint === 'action' || candidate.energyLevel === 'high') {
        styleAlignment += 0.26;
      } else if (candidate.kind === 'image' && kwScore === 0) {
        styleAlignment -= 0.15;
      }
    }

    return kwScore * 0.65 + tagHit + styleAlignment;
  };

  const remainingImages = params.visualItems.filter((v) => v.kind === 'image');
  const usedClipIds = new Set<string>();
  const usedImageIds = new Set<string>();
  const scenes: DirectorPlanSceneRaw[] = [];
  let prevTemplateId: number | undefined;
  let prevTransition: string | undefined;
  let tCursor = 0;
  let typoToggle = 0;

  // Pick a clean non-media typography scene for spoken topics that have NO matching uploaded visual
  const buildCleanTopicTypographyScene = (paramsTopic: {
    speechClip?: SpeechClip;
    topicText: string;
    dur: number;
    idx: number;
    reason: string;
  }): DirectorPlanSceneRaw => {
    const trans = pickUniqueTransition(transitions, prevTransition, paramsTopic.idx);
    const summaryCap = sanitizeForbiddenWords(
      summarizeSubtitleWindowForScene(
        subtitles,
        paramsTopic.speechClip?.timelineStartSec ?? 0,
        (paramsTopic.speechClip?.timelineStartSec ?? 0) + (paramsTopic.speechClip?.durationSec ?? 5),
        params.rulebook,
        68
      ) || copyInsights.subHeadline,
      params.rulebook
    );

    const hasStat = typoToggle % 3 === 1 && copyInsights.stats.length > 0;
    const useCards = !hasStat && typoToggle % 2 === 0;
    typoToggle += 1;

    if (hasStat) {
      const st = copyInsights.stats[0];
      prevTemplateId = 1;
      prevTransition = trans;
      return {
        type: 'stat',
        templateId: 1,
        kicker: 'ÖNE ÇIKAN VERİ',
        title: st.label,
        subtitle: summaryCap,
        value: st.value,
        suffix: st.suffix,
        unitLabel: st.label,
        barProgress: Math.min(100, Math.max(25, st.value <= 100 ? st.value : 85)),
        showBar: true,
        duration: round3(paramsTopic.dur),
        transition: trans,
        transitionDuration: 0.45,
        speechClipIds: paramsTopic.speechClip ? [paramsTopic.speechClip.id] : undefined,
        speechMatch: summaryCap,
        visualSelectionReason: paramsTopic.reason,
        matchConfidence: 'high',
        matchConfidenceScore: 0.85,
        aiEnhanceCandidate: true,
      };
    }

    if (useCards) {
      const tpl = prevTemplateId === 4 ? 2 : 4;
      prevTemplateId = tpl;
      prevTransition = trans;
      const pts =
        copyInsights.actionPoints.length >= 2
          ? copyInsights.actionPoints.slice(0, 3)
          : ['Ana Fikir', 'Kritik Detay', 'Uygulama Adımı'];
      return {
        type: 'cards',
        templateId: tpl,
        kicker: 'KONU ÖZETİ',
        title: summaryCap || copyInsights.shortHeadline,
        subtitle: copyInsights.subHeadline,
        duration: round3(paramsTopic.dur),
        transition: trans,
        transitionDuration: 0.45,
        speechClipIds: paramsTopic.speechClip ? [paramsTopic.speechClip.id] : undefined,
        speechMatch: summaryCap,
        visualSelectionReason: paramsTopic.reason,
        cards: pts.map((pt, ci) => ({
          label: `0${ci + 1}`,
          title: pt,
          description: copyInsights.keywords[ci] ? `${copyInsights.keywords[ci]} odaklı bölüm` : 'Temel vurgu',
        })),
        matchConfidence: 'high',
        matchConfidenceScore: 0.84,
        aiEnhanceCandidate: true,
      };
    }

    const listTpl = prevTemplateId === 1 ? 2 : 1;
    prevTemplateId = listTpl;
    prevTransition = trans;
    const items = (
      copyInsights.actionPoints.length >= 2
        ? copyInsights.actionPoints.slice(0, 4)
        : ['Giriş ve Bağlam', 'Öne Çıkan Detaylar', 'Kısa Değerlendirme']
    ).map((pt, li) => ({
      title: pt,
      value: `#${li + 1}`,
    }));
    return {
      type: 'list',
      templateId: listTpl,
      style: 'numbered',
      kicker: 'ADIM ADIM',
      title: summaryCap || copyInsights.shortHeadline,
      subtitle: copyInsights.subHeadline,
      duration: round3(paramsTopic.dur),
      transition: trans,
      transitionDuration: 0.45,
      speechClipIds: paramsTopic.speechClip ? [paramsTopic.speechClip.id] : undefined,
      speechMatch: summaryCap,
      visualSelectionReason: paramsTopic.reason,
      items,
      matchConfidence: 'high',
      matchConfidenceScore: 0.83,
      aiEnhanceCandidate: true,
    };
  };

  // --- ACT 1: SCENE-FIRST OPENING HOOK ---
  const openerTpl = TITLE_OPENING_TEMPLATES[params.videoStyle][0] ?? 1;
  const openerDur = isShort ? 2.4 : 2.9;
  const openerTrans = pickUniqueTransition(transitions, prevTransition, 0);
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
    duration: openerDur,
    transition: openerTrans,
    transitionDuration: isShort ? 0.35 : 0.5,
    textAnimation: isShort ? 'wordBounce' : 'maskSlide',
    motionStyle: isShort ? 'sharp' : 'smooth',
    visualSelectionReason: 'İzleyiciyi ilk saniyelerde yakalayan açılış kancası.',
    matchConfidence: 'high',
    matchConfidenceScore: 0.88,
    aiEnhanceCandidate: true,
  });
  prevTemplateId = openerTpl;
  prevTransition = openerTrans;
  tCursor = round3(tCursor + openerDur);

  // Optional silent high-energy cold-open gameplay teaser ONLY if we have high-energy action video & NOT fast-continuous
  const highEnergyClips = [...params.virtualClips]
    .filter((vc) => !vc.hasSpeech && ((vc.energyScore ?? 0) >= 0.68 || vc.energyLevel === 'high'))
    .sort((a, b) => (b.energyScore ?? 0.5) - (a.energyScore ?? 0.5));

  if (!params.rulebook.skipAllVisuals && !isFast && highEnergyClips.length > 0 && params.speechClips.length > 0) {
    const teaser = highEnergyClips[0];
    usedClipIds.add(teaser.id);
    const teaserDur = round3(Math.max(2.4, Math.min(isShort ? 3.0 : 3.8, teaser.durationSec)));
    const teaserTrans = pickUniqueTransition(transitions, prevTransition, scenes.length);
    const teaserTpl = isShort ? 12 : 11;
    scenes.push({
      type: 'media',
      templateId: teaserTpl,
      title: cleanDisplayTitle(teaser.displayName, params.mediaNotes[teaser.mediaId]?.note, teaser.contentTag || 'Öne Çıkan An'),
      subtitle: teaser.description,
      duration: teaserDur,
      transition: teaserTrans,
      transitionDuration: isShort ? 0.32 : 0.45,
      topicTag: teaser.contentTag || 'oynanış',
      isSilentGameplay: true,
      speechMatch: 'Konuşmasız yüksek enerjili açılış kesiti',
      visualSelectionReason: 'Konuşma başlamadan önce yüksek enerjili oynanış kancası ile dikkat çekildi.',
      fit: 'contain',
      layout: 'framed',
      showCaption: false,
      matchConfidence: teaser.confidenceLevel ?? 'high',
      matchConfidenceScore: teaser.confidenceScore ?? 0.82,
      mediaSlots: [
        {
          mediaId: teaser.mediaId,
          fileName: teaser.fileName,
          startOffset: teaser.startSec,
          muteVideo: false,
          contentTag: teaser.contentTag,
        },
      ],
    });
    prevTemplateId = teaserTpl;
    prevTransition = teaserTrans;
    tCursor = round3(tCursor + teaserDur);
  }

  // Track where each SpeechClip lands directly from its owning scene start time!
  const clipStartBySceneMap = new Map<string, number>();
  const MIN_STRICT_MATCH_SCORE = 0.28;

  // --- ACT 2: SPEECH-BOUND TOPIC SCENES + SILENT HIGH-ENERGY INTERLUDES ---
  if (params.speechClips.length > 0) {
    for (let si = 0; si < params.speechClips.length; si++) {
      const clip = params.speechClips[si];
      const topicText = getClipSpeechText(clip) || clip.name || params.userPrompt;
      const clipPlayStartSec = round3(tCursor + (si === 0 ? 0.12 : 0.2));
      clipStartBySceneMap.set(clip.id, clipPlayStartSec);

      // Required scene span to hold this unbroken speech segment comfortably
      const requiredSceneSpan = round3(Math.max(2.6, clip.durationSec + 0.45));

      type VisualCandidate =
        | { kind: 'video'; clip: VirtualVideoClip; score: number }
        | { kind: 'image'; item: MediaItem; card?: MediaContentCard; score: number };

      const candidates: VisualCandidate[] = [];
      if (!params.rulebook.skipAllVisuals && params.visualItems.length > 0) {
        for (const vc of params.virtualClips) {
          if (usedClipIds.has(vc.id)) continue;
          const sc = scoreVisualAgainstTopic(topicText, {
            kind: 'video',
            contentTag: vc.contentTag,
            keywords: vc.keywords,
            summary: vc.description,
            visualKindHint: vc.visualKindHint,
            energyLevel: vc.energyLevel,
          });
          if (sc >= MIN_STRICT_MATCH_SCORE) {
            candidates.push({ kind: 'video', clip: vc, score: sc });
          }
        }
        for (const img of remainingImages) {
          if (usedImageIds.has(img.id)) continue;
          const card = params.contentCards.find((c) => c.mediaId === img.id);
          const sc = scoreVisualAgainstTopic(topicText, {
            kind: 'image',
            contentTag: card?.contentTag,
            keywords: card?.keywords,
            summary: card?.summary ?? params.mediaNotes[img.id]?.note,
            visualKindHint: card?.visualKindHint,
            energyLevel: card?.energyLevel,
          });
          if (sc >= MIN_STRICT_MATCH_SCORE) {
            candidates.push({ kind: 'image', item: img, card, score: sc });
          }
        }
        candidates.sort((a, b) => b.score - a.score);
      }

      // Distribute long unbroken speech segment across 1–2 matched scenes (or clean typography fallback)
      const subSceneCount =
        requiredSceneSpan >= 11 && candidates.length >= 2
          ? Math.min(3, candidates.length)
          : requiredSceneSpan >= 14
            ? 2
            : 1;

      const perSubDur = round3(Math.max(2.5, requiredSceneSpan / subSceneCount));
      for (let sub = 0; sub < subSceneCount; sub++) {
        const pick = candidates[sub];
        const attachedIds = sub === 0 ? [clip.id] : undefined;

        if (!pick) {
          scenes.push(
            buildCleanTopicTypographyScene({
              speechClip: sub === 0 ? clip : undefined,
              topicText,
              dur: perSubDur,
              idx: scenes.length,
              reason:
                params.visualItems.length === 0
                  ? 'Görsel eklenmediği için konuşma konusuna uygun temiz şablon seçildi.'
                  : 'Bu bölümdeki konuşma konusuyla eşleşen yüklenen medya bulunmadığından alakasız oynanış yerine temiz tipografi şablonu kullanıldı.',
            })
          );
          tCursor = round3(tCursor + perSubDur);
          continue;
        }

        const trans = pickUniqueTransition(transitions, prevTransition, scenes.length);
        if (pick.kind === 'video') {
          const vc = pick.clip;
          usedClipIds.add(vc.id);
          const tpl = pickUniqueTemplate(SINGLE_MEDIA_TEMPLATE_POOL, prevTemplateId, scenes.length);
          const dur = round3(Math.max(perSubDur, Math.min(30, vc.durationSec)));
          scenes.push({
            type: 'media',
            templateId: tpl,
            title: cleanDisplayTitle(vc.displayName, params.mediaNotes[vc.mediaId]?.note, vc.contentTag || 'Anlatım Kesiti'),
            subtitle: vc.description,
            duration: dur,
            transition: trans,
            transitionDuration: isShort ? 0.34 : 0.48,
            topicTag: vc.contentTag,
            speechClipIds: attachedIds,
            speechMatch: compactDisplayText(topicText, 76),
            visualSelectionReason: `Konuşma konusu ile "${vc.contentTag || 'video'}" görsel etiketi %${Math.round(Math.min(99, pick.score * 100))} eşleştiği için seçildi.`,
            isSilentGameplay: false,
            fit: vc.visualKindHint === 'static_screen' ? 'contain' : 'contain',
            layout: 'framed',
            showCaption: true,
            matchConfidence: pick.score >= 0.5 ? 'high' : 'uncertain',
            matchConfidenceScore: Math.min(0.95, round3(0.45 + pick.score * 0.5)),
            aiEnhanceCandidate: pick.score < 0.55,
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
          prevTransition = trans;
          tCursor = round3(tCursor + dur);
        } else {
          const { item: img, card } = pick;
          usedImageIds.add(img.id);
          const isPortrait = Boolean(img.height && img.width && img.height > img.width);
          const tplPool = isPortrait ? [4, 6, 2, 3, 12] : SINGLE_MEDIA_TEMPLATE_POOL;
          const tpl = pickUniqueTemplate(tplPool, prevTemplateId, scenes.length);
          const meta = params.mediaNotes[img.id];
          scenes.push({
            type: 'media',
            templateId: tpl,
            title: cleanDisplayTitle(meta?.displayName || img.name, meta?.note, card?.contentTag || 'Görsel'),
            subtitle: card?.summary || meta?.note || 'Görsel detay',
            duration: perSubDur,
            transition: trans,
            transitionDuration: isShort ? 0.35 : 0.48,
            topicTag: card?.contentTag,
            speechClipIds: attachedIds,
            speechMatch: compactDisplayText(topicText, 76),
            visualSelectionReason: `Konuşmadaki anlatımla "${card?.contentTag || 'görsel'}" içeriği doğrudan eşleştiği için yerleştirildi.`,
            fit: 'contain',
            layout: 'framed',
            showCaption: true,
            matchConfidence: pick.score >= 0.48 ? 'high' : 'uncertain',
            matchConfidenceScore: Math.min(0.95, round3(0.45 + pick.score * 0.5)),
            aiEnhanceCandidate: pick.score < 0.55,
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
          prevTransition = trans;
          tCursor = round3(tCursor + perSubDur);
        }
      }

      // Insert ONE crisp silent high-energy gameplay interlude AFTER this speech topic when available & not fast-continuous
      const nextUnusedHigh = params.virtualClips.find(
        (vc) =>
          !usedClipIds.has(vc.id) &&
          vc.keepOriginalAudio !== false &&
          ((vc.energyScore ?? 0) >= 0.58 || vc.energyLevel === 'high' || vc.visualKindHint === 'action')
      );
      if (nextUnusedHigh && !isFast && !params.rulebook.skipAllVisuals && si < params.speechClips.length - 1) {
        usedClipIds.add(nextUnusedHigh.id);
        const breakDur = round3(Math.max(2.8, Math.min(isShort ? 4.0 : 5.2, nextUnusedHigh.durationSec)));
        const breakTrans = pickUniqueTransition(transitions, prevTransition, scenes.length);
        const breakTpl = pickUniqueTemplate(SINGLE_MEDIA_TEMPLATE_POOL, prevTemplateId, scenes.length);
        scenes.push({
          type: 'media',
          templateId: breakTpl,
          title: cleanDisplayTitle(nextUnusedHigh.displayName, params.mediaNotes[nextUnusedHigh.mediaId]?.note, nextUnusedHigh.contentTag || 'Oynanış Anı'),
          subtitle: nextUnusedHigh.description,
          duration: breakDur,
          transition: breakTrans,
          transitionDuration: isShort ? 0.32 : 0.45,
          topicTag: nextUnusedHigh.contentTag || 'oynanış',
          isSilentGameplay: true,
          speechMatch: 'Konuşmasız oynanış / tepki molası (orijinal ses + müzik)',
          visualSelectionReason: 'Konu geçişinde yüksek enerjili oynanış anı kendi orijinal sesiyle izleyiciye nefes alanı açması için eklendi.',
          fit: 'contain',
          layout: 'framed',
          showCaption: false,
          matchConfidence: nextUnusedHigh.confidenceLevel ?? 'high',
          matchConfidenceScore: nextUnusedHigh.confidenceScore ?? 0.85,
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
        prevTransition = breakTrans;
        tCursor = round3(tCursor + breakDur);
      }
    }

    // Add up to 1 closing silent high-energy highlight before CTA if unused video highlight remains
    const closingHighlight = params.virtualClips.find(
      (vc) =>
        !usedClipIds.has(vc.id) &&
        vc.keepOriginalAudio !== false &&
        ((vc.energyScore ?? 0) >= 0.6 || vc.energyLevel === 'high')
    );
    if (closingHighlight && !isFast && !params.rulebook.skipAllVisuals) {
      usedClipIds.add(closingHighlight.id);
      const hlDur = round3(Math.max(2.8, Math.min(isShort ? 3.8 : 5.0, closingHighlight.durationSec)));
      const hlTrans = pickUniqueTransition(transitions, prevTransition, scenes.length);
      const hlTpl = pickUniqueTemplate(SINGLE_MEDIA_TEMPLATE_POOL, prevTemplateId, scenes.length);
      scenes.push({
        type: 'media',
        templateId: hlTpl,
        title: cleanDisplayTitle(closingHighlight.displayName, params.mediaNotes[closingHighlight.mediaId]?.note, closingHighlight.contentTag || 'Öne Çıkan An'),
        subtitle: closingHighlight.description,
        duration: hlDur,
        transition: hlTrans,
        transitionDuration: 0.42,
        topicTag: closingHighlight.contentTag || 'oynanış',
        isSilentGameplay: true,
        speechMatch: 'Kapanış öncesi konuşmasız yüksek enerjili kesit',
        visualSelectionReason: 'Kapanış çağrısından önce tempoyu zirveye taşıyan konuşmasız kesit olarak yerleştirildi.',
        fit: 'contain',
        layout: 'framed',
        showCaption: false,
        matchConfidence: 'high',
        matchConfidenceScore: 0.85,
        mediaSlots: [
          {
            mediaId: closingHighlight.mediaId,
            fileName: closingHighlight.fileName,
            startOffset: closingHighlight.startSec,
            muteVideo: false,
            contentTag: closingHighlight.contentTag,
          },
        ],
      });
      prevTemplateId = hlTpl;
      prevTransition = hlTrans;
      tCursor = round3(tCursor + hlDur);
    }
  } else if (params.visualItems.length > 0 && !params.rulebook.skipAllVisuals) {
    // Pure visual montage (NO speech files): showcase top extracted video clips & images cleanly
    const clipsSorted = [...params.virtualClips].sort((a, b) => a.startSec - b.startSec);
    for (const vc of clipsSorted.slice(0, 6)) {
      const dur = round3(Math.max(2.5, Math.min(isShort ? 4.5 : 8.5, vc.durationSec)));
      const trans = pickUniqueTransition(transitions, prevTransition, scenes.length);
      const tpl = pickUniqueTemplate(SINGLE_MEDIA_TEMPLATE_POOL, prevTemplateId, scenes.length);
      scenes.push({
        type: 'media',
        templateId: tpl,
        title: cleanDisplayTitle(vc.displayName, params.mediaNotes[vc.mediaId]?.note, vc.contentTag || 'Kesit'),
        subtitle: vc.description,
        duration: dur,
        transition: trans,
        transitionDuration: 0.45,
        topicTag: vc.contentTag,
        isSilentGameplay: true,
        visualSelectionReason: 'Dış ses olmadığı için videonun öne çıkan yüksek enerjili bölümü orijinal sesiyle eklendi.',
        fit: 'contain',
        layout: 'framed',
        showCaption: true,
        matchConfidence: vc.confidenceLevel ?? 'high',
        matchConfidenceScore: vc.confidenceScore ?? 0.8,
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
      prevTransition = trans;
      tCursor = round3(tCursor + dur);
    }
    for (const img of remainingImages.slice(0, 4)) {
      const card = params.contentCards.find((c) => c.mediaId === img.id);
      const trans = pickUniqueTransition(transitions, prevTransition, scenes.length);
      const tpl = pickUniqueTemplate(SINGLE_MEDIA_TEMPLATE_POOL, prevTemplateId, scenes.length);
      const meta = params.mediaNotes[img.id];
      scenes.push({
        type: 'media',
        templateId: tpl,
        title: cleanDisplayTitle(meta?.displayName || img.name, meta?.note, card?.contentTag || 'Görsel'),
        subtitle: card?.summary || meta?.note || 'Görsel sahne',
        duration: round3(baseDur),
        transition: trans,
        transitionDuration: 0.45,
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
      prevTransition = trans;
      tCursor = round3(tCursor + baseDur);
    }
  } else {
    // Text-only project (no speech & no visuals)
    scenes.push(
      buildCleanTopicTypographyScene({
        topicText: params.userPrompt || 'Ana Konu',
        dur: 4.4,
        idx: scenes.length,
        reason: 'Yüklenen medya/ses olmadığı için hikâye kartlarıyla özet oluşturuldu.',
      })
    );
    tCursor = round3(tCursor + 4.4);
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
    visualSelectionReason: 'İzleyiciyi etkileşime davet eden kapanış sahnesi.',
    matchConfidence: 'high',
    matchConfidenceScore: 0.9,
    aiEnhanceCandidate: true,
  });

  // Derive audioPlacements strictly FROM scene start coordinates (Scene-First, zero 0:00 back-to-back forcing!)
  const audioPlacements: PlannedAudioPlacement[] = [];
  let fallbackAudioCursor = openerDur;
  for (const clip of params.speechClips) {
    const boundStart = clipStartBySceneMap.get(clip.id);
    const chosenStart = round3(
      Math.max(
        fallbackAudioCursor,
        boundStart !== undefined ? boundStart : fallbackAudioCursor
      )
    );
    audioPlacements.push({
      clipId: clip.id,
      mediaId: clip.mediaId,
      displayName: clip.name,
      timelineStartSec: chosenStart,
      reason: 'Sahne akışındaki ilgili konunun başlangıcına yerleştirildi',
    });
    fallbackAudioCursor = round3(chosenStart + clip.durationSec + 0.3);
  }

  // Respect explicit target duration from rulebook only if user requested one
  if (params.rulebook.targetDurationSec && params.rulebook.targetDurationSec >= 6 && scenes.length >= 2) {
    const curr = scenes.reduce((s, sc) => s + (sc.duration ?? baseDur), 0);
    const lastSpeechEnd =
      audioPlacements.length > 0 && params.speechClips.length > 0
        ? Math.max(
            ...audioPlacements.map((ap, i) => ap.timelineStartSec + (params.speechClips[i]?.durationSec ?? 0))
          )
        : 0;
    const goal = Math.max(lastSpeechEnd + 0.5, params.rulebook.targetDurationSec);
    if (curr > 0 && goal > curr + 2.0) {
      const ratio = Math.min(1.8, goal / curr);
      for (let i = 0; i < scenes.length; i++) {
        scenes[i].duration = Math.max(2.0, Math.min(26, round3((scenes[i].duration ?? baseDur) * ratio)));
      }
    }
  }

  const enrichedScenes = enrichLocalSceneCopy({
    scenes,
    insights: copyInsights,
    rulebook: params.rulebook,
    isShort,
  });

  return {
    summary: `Sahne öncelikli kurgu planı (${enrichedScenes.length} sahne, ${audioPlacements.length} konuşma bölümü).`,
    recommendedPaletteId: pickLocalPaletteId(params.videoStyle, params.userPrompt),
    recommendedBgMotion: params.videoStyle === 'documentary' ? 'lightRings' : 'risingParticles',
    recommendedShowWaveform: params.speechClips.length > 0 && params.visualItems.length === 0,
    recommendedBgMusicVolume: params.speechClips.length > 0 ? 0.22 : 0.44,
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
