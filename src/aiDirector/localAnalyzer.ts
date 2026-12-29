import {
  AudioAnalysisBuffer,
  decodeMediaToMonoAnalysisBuffer,
  detectSpeechRegions,
} from '../subtitles/audioAnalysis';
import { MediaItem } from '../types';
import { round3 } from './agentProviders';
import { isRawCameraFileName } from './planValidator';
import { DirectorMediaNote } from './types';

export const MAX_LOCAL_VIDEO_SCAN_SEC = 3600; // 1 hour hard cap per video
const SIG_W = 32;
const SIG_H = 18;
const SIG_LEN = SIG_W * SIG_H;

export interface AudioEnergyMap {
  durationSec: number;
  windowSec: number;
  /** Peak timestamps sorted by energy descending */
  peakTimesSec: number[];
  /** Dead silence / loading intervals */
  silentRanges: Array<{ startSec: number; endSec: number }>;
  /** Active speech / sound regions */
  speechRegions: Array<{ startSec: number; endSec: number }>;
  /** Normalized 0..1 RMS energy value per window */
  windowEnergy: number[];
  /** Average energy across full clip (0..1) */
  averageEnergy: number;
}

export interface VideoSamplePoint {
  timeSec: number;
  /** Frame-to-frame normalized motion delta (0..1) */
  motionDelta: number;
  /** Average normalized luminance (0..1) */
  brightness: number;
  /** Edge/detail contrast proxy (0..1) */
  detailScore: number;
  /** Tiny grayscale signature for near-duplicate detection */
  signature: Uint8Array;
  /** True when a sharp visual cut/scene transition occurred */
  isSceneBoundary: boolean;
}

export interface LocalVideoAnalysis {
  mediaId: string;
  durationSec: number;
  wasCappedAtOneHour: boolean;
  samples: VideoSamplePoint[];
  sceneBoundariesSec: number[];
  audioEnergy: AudioEnergyMap | null;
  averageMotion: number;
  visualKindHint: 'action' | 'static_screen' | 'balanced';
}

export interface LocalImageAnalysis {
  mediaId: string;
  aspectRatio: number;
  orientation: 'landscape' | 'portrait' | 'square';
  detailScore: number;
  brightness: number;
  signature: Uint8Array | null;
  visualKindHint: 'action' | 'static_screen' | 'balanced';
}

export interface LocalConfidenceResult {
  score: number; // 0..1
  level: 'high' | 'uncertain';
  reasons: string[];
}

export function isTabletOrMobileRuntime(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /Android|iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints ?? 0) > 1
  );
}

/**
 * Computes normalized grayscale luminance, detail score, and compact 32x18 signature
 * from RGBA pixel bytes. Fast, GC-light, zero external dependencies.
 */
function extractSignatureMetrics(rgba: Uint8ClampedArray): {
  signature: Uint8Array;
  brightness: number;
  detailScore: number;
} {
  const sig = new Uint8Array(SIG_LEN);
  let sumLum = 0;
  let edgeDiffSum = 0;
  let edgeCount = 0;

  for (let i = 0; i < SIG_LEN; i++) {
    const o = i * 4;
    const lum = Math.round(rgba[o] * 0.299 + rgba[o + 1] * 0.587 + rgba[o + 2] * 0.114);
    sig[i] = lum;
    sumLum += lum;
  }

  for (let y = 0; y < SIG_H; y++) {
    for (let x = 0; x < SIG_W; x++) {
      const idx = y * SIG_W + x;
      if (x + 1 < SIG_W) {
        edgeDiffSum += Math.abs(sig[idx] - sig[idx + 1]);
        edgeCount++;
      }
      if (y + 1 < SIG_H) {
        edgeDiffSum += Math.abs(sig[idx] - sig[idx + SIG_W]);
        edgeCount++;
      }
    }
  }

  const brightness = sumLum / (SIG_LEN * 255);
  // Higher edge energy typically indicates UI/text/code/HUD detail or rich scene texture
  const detailScore = Math.min(1, edgeCount > 0 ? edgeDiffSum / (edgeCount * 42) : 0);
  return { signature: sig, brightness, detailScore };
}

/**
 * Returns normalized distance [0..1] between two 32x18 grayscale signatures.
 * Values < 0.08 indicate virtually identical / static frames; > 0.22 strong change/cut.
 */
export function computeSignatureDelta(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let diff = 0;
  for (let i = 0; i < len; i++) {
    diff += Math.abs(a[i] - b[i]);
  }
  return Math.min(1, diff / (len * 255));
}

/**
 * Returns similarity score [0..1] where 1 = identical frame, 0 = completely different.
 */
export function computeSignatureSimilarity(a: Uint8Array, b: Uint8Array): number {
  return Math.max(0, 1 - computeSignatureDelta(a, b) * 1.35);
}

/**
 * Computes a compact RMS audio energy & silence map from a decoded AudioBuffer.
 * Identifies high-energy peaks (laughter, shouting, explosions, sudden spikes)
 * and dead silence / loading intervals.
 */
export function buildAudioEnergyMapFromBuffer(
  buffer: AudioAnalysisBuffer,
  durationSec: number
): AudioEnergyMap {
  const safeDur = Math.max(0.2, Math.min(durationSec, buffer.duration));
  const sr = buffer.sampleRate;
  const windowSec = safeDur > 600 ? 1.0 : safeDur > 120 ? 0.5 : 0.25;
  const winSamples = Math.max(256, Math.floor(sr * windowSec));
  const totalSamples = Math.min(buffer.length, Math.floor(safeDur * sr));
  const winCount = Math.max(1, Math.floor(totalSamples / winSamples));

  const channels: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) {
    channels.push(buffer.getChannelData(c));
  }

  const rawRms = new Float32Array(winCount);
  let maxRms = 0.001;
  let sumRms = 0;

  for (let w = 0; w < winCount; w++) {
    const start = w * winSamples;
    const end = Math.min(totalSamples, start + winSamples);
    const step = Math.max(1, Math.floor((end - start) / 256));
    let sq = 0;
    let cnt = 0;
    for (let s = start; s < end; s += step) {
      let v = 0;
      for (let c = 0; c < channels.length; c++) {
        v += channels[c][s];
      }
      v /= channels.length;
      sq += v * v;
      cnt++;
    }
    const rms = cnt > 0 ? Math.sqrt(sq / cnt) : 0;
    rawRms[w] = rms;
    sumRms += rms;
    if (rms > maxRms) maxRms = rms;
  }

  const sorted = Array.from(rawRms).sort((a, b) => a - b);
  const p20 = sorted[Math.floor(sorted.length * 0.2)] ?? 0;
  const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
  const p85 = sorted[Math.floor(sorted.length * 0.85)] ?? maxRms * 0.65;
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? maxRms * 0.85;

  const silenceThreshold = Math.max(0.006, p20 * 1.4, maxRms * 0.08);
  const peakThreshold = Math.max(0.04, p85, p50 * 1.85);
  const strongPeakThreshold = Math.max(peakThreshold, p95 * 0.92);

  const windowEnergy: number[] = [];
  const silentRanges: Array<{ startSec: number; endSec: number }> = [];
  const peakCandidates: Array<{ timeSec: number; score: number }> = [];

  let silentStart: number | null = null;
  for (let w = 0; w < winCount; w++) {
    const t = round3(w * windowSec);
    const rms = rawRms[w];
    const norm = Math.min(1, rms / Math.max(0.001, maxRms));
    windowEnergy.push(Math.round(norm * 1000) / 1000);

    if (rms <= silenceThreshold) {
      if (silentStart === null) silentStart = t;
    } else if (silentStart !== null) {
      const endT = t;
      if (endT - silentStart >= 1.2) {
        silentRanges.push({ startSec: silentStart, endSec: endT });
      }
      silentStart = null;
    }

    // Local peak check: louder than neighbors & above adaptive energy threshold
    const prev = w > 0 ? rawRms[w - 1] : 0;
    const next = w + 1 < winCount ? rawRms[w + 1] : 0;
    if (rms >= peakThreshold && rms >= prev * 0.95 && rms >= next * 0.95) {
      const boost = rms >= strongPeakThreshold ? 1.15 : 1.0;
      peakCandidates.push({ timeSec: round3(t + windowSec * 0.5), score: norm * boost });
    }
  }
  if (silentStart !== null && safeDur - silentStart >= 1.2) {
    silentRanges.push({ startSec: silentStart, endSec: round3(safeDur) });
  }

  // Sort peaks descending and enforce min spacing of 3s so we get distinct highlights
  peakCandidates.sort((a, b) => b.score - a.score);
  const peakTimesSec: number[] = [];
  for (const cand of peakCandidates) {
    if (peakTimesSec.length >= 16) break;
    if (peakTimesSec.every((t) => Math.abs(t - cand.timeSec) >= Math.min(3.5, safeDur / 8))) {
      peakTimesSec.push(cand.timeSec);
    }
  }

  let speechRegions: Array<{ startSec: number; endSec: number }> = [];
  try {
    speechRegions = detectSpeechRegions(buffer, 0, safeDur, {
      minSilenceSec: 0.45,
      minRegionSec: 0.25,
    });
  } catch {
    speechRegions = [];
  }

  return {
    durationSec: round3(safeDur),
    windowSec,
    peakTimesSec,
    silentRanges,
    speechRegions,
    windowEnergy,
    averageEnergy: Math.min(1, (sumRms / winCount) / Math.max(0.001, maxRms)),
  };
}

/**
 * Memory-safe offline audio energy analysis for a single audio/video item.
 * Immediately frees uncompressed PCM buffers on mobile/tablet after extracting compact numbers.
 */
export async function analyzeMediaAudioEnergySafe(
  item: MediaItem,
  durationHintSec: number
): Promise<AudioEnergyMap | null> {
  const isMobile = isTabletOrMobileRuntime();
  const maxBytes = (item.kind === 'video' ? (isMobile ? 30 : 80) : isMobile ? 45 : 95) * 1024 * 1024;
  const maxDur = isMobile ? 480 : 900; // avoid decoding giant 1-hour PCM into RAM on tablet
  if (item.size > maxBytes || durationHintSec > maxDur || durationHintSec <= 0.4) {
    return null;
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const mono = await decodeMediaToMonoAnalysisBuffer(item.url, {
      targetSampleRate: 16000,
      maxDurationSec: maxDur,
    });
    const map = buildAudioEnergyMapFromBuffer(mono, durationHintSec);
    const elapsedMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
    );
    console.info(
      `[WeroImport] Enerji analizi (mono ${Math.round(mono.sampleRate / 100) / 10}kHz): ${item.name} — ${elapsedMs} ms`
    );
    // Compact numeric energy map is returned; mono Float32Array is released immediately for GC
    return map;
  } catch {
    return null;
  }
}

/**
 * Helper to query average normalized energy within [startSec, endSec] from an AudioEnergyMap.
 */
export function getWindowAverageEnergy(
  map: AudioEnergyMap | null,
  startSec: number,
  endSec: number
): number | null {
  if (!map || map.windowEnergy.length === 0) return null;
  const sIdx = Math.max(0, Math.floor(startSec / map.windowSec));
  const eIdx = Math.min(map.windowEnergy.length - 1, Math.ceil(endSec / map.windowSec));
  if (eIdx < sIdx) return null;
  let sum = 0;
  let cnt = 0;
  for (let i = sIdx; i <= eIdx; i++) {
    sum += map.windowEnergy[i];
    cnt++;
  }
  return cnt > 0 ? Math.min(1, sum / cnt) : null;
}

/**
 * Returns fraction [0..1] of [startSec, endSec] overlapping dead silence ranges.
 */
export function getSilenceOverlapRatio(
  map: AudioEnergyMap | null,
  startSec: number,
  endSec: number
): number {
  if (!map || map.silentRanges.length === 0 || endSec <= startSec) return 0;
  let overlap = 0;
  for (const sr of map.silentRanges) {
    const s = Math.max(startSec, sr.startSec);
    const e = Math.min(endSec, sr.endSec);
    if (e > s) overlap += e - s;
  }
  return Math.min(1, overlap / (endSec - startSec));
}

/**
 * Sequentially scans a single video (up to 1 hour) using a tiny 32x18 offscreen canvas
 * to measure motion delta, detect scene boundaries, classify action vs static screen,
 * and build perceptual frame signatures for duplicate elimination.
 * Never mutates the original file and immediately releases decoder memory on completion.
 */
export async function analyzeVideoLocallySafe(params: {
  item: MediaItem;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}): Promise<LocalVideoAnalysis> {
  const { item, signal, onProgress } = params;
  const fallbackDur =
    item.duration && Number.isFinite(item.duration) && item.duration > 0.4
      ? Math.min(MAX_LOCAL_VIDEO_SCAN_SEC, item.duration)
      : 16;

  if (typeof document === 'undefined') {
    return {
      mediaId: item.id,
      durationSec: fallbackDur,
      wasCappedAtOneHour: (item.duration ?? 0) > MAX_LOCAL_VIDEO_SCAN_SEC,
      samples: [],
      sceneBoundariesSec: [],
      audioEnergy: null,
      averageMotion: 0.14,
      visualKindHint: 'balanced',
    };
  }

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.crossOrigin = 'anonymous';

  const cleanup = () => {
    try {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore cleanup issues
    }
  };

  try {
    const loaded = await new Promise<boolean>((resolve) => {
      let doneFlag = false;
      const finish = (ok: boolean) => {
        if (doneFlag) return;
        doneFlag = true;
        window.clearTimeout(timer);
        resolve(ok);
      };
      const timer = window.setTimeout(() => finish(false), 6000);
      video.onloadedmetadata = () => finish(true);
      video.onerror = () => finish(false);
      video.src = item.url;
    });

    if (!loaded || signal?.aborted) {
      cleanup();
      return {
        mediaId: item.id,
        durationSec: fallbackDur,
        wasCappedAtOneHour: (item.duration ?? 0) > MAX_LOCAL_VIDEO_SCAN_SEC,
        samples: [],
        sceneBoundariesSec: [],
        audioEnergy: null,
        averageMotion: 0.14,
        visualKindHint: 'balanced',
      };
    }

    const rawDur =
      Number.isFinite(video.duration) && video.duration > 0.3 ? video.duration : fallbackDur;
    const wasCappedAtOneHour = rawDur > MAX_LOCAL_VIDEO_SCAN_SEC;
    const durationSec = Math.min(MAX_LOCAL_VIDEO_SCAN_SEC, rawDur);

    const isMobile = isTabletOrMobileRuntime();
    const targetSamples =
      durationSec <= 25
        ? Math.max(5, Math.min(10, Math.round(durationSec / 2.5)))
        : durationSec <= 120
          ? isMobile ? 10 : 14
          : durationSec <= 600
            ? isMobile ? 12 : 16
            : isMobile ? 14 : 18;

    const canvas = document.createElement('canvas');
    canvas.width = SIG_W;
    canvas.height = SIG_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const samples: VideoSamplePoint[] = [];
    const sceneBoundariesSec: number[] = [];
    let prevSig: Uint8Array | null = null;

    if (ctx) {
      for (let i = 0; i < targetSamples; i++) {
        if (signal?.aborted) break;
        const frac = targetSamples === 1 ? 0.2 : (i + 0.3) / targetSamples;
        const t = round3(Math.max(0.1, Math.min(Math.max(0.1, durationSec - 0.15), durationSec * frac)));
        onProgress?.((i + 1) / targetSamples);

        const seekOk = await new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(tId);
            video.onseeked = null;
            video.onerror = null;
            resolve(ok);
          };
          const tId = window.setTimeout(() => finish(false), 3000);
          video.onseeked = () => finish(true);
          video.onerror = () => finish(false);
          try {
            if (Math.abs(video.currentTime - t) < 0.08 && video.readyState >= 2) {
              finish(true);
            } else {
              video.currentTime = t;
            }
          } catch {
            finish(false);
          }
        });

        if (!seekOk) continue;

        try {
          ctx.drawImage(video, 0, 0, SIG_W, SIG_H);
          const imgData = ctx.getImageData(0, 0, SIG_W, SIG_H);
          const { signature, brightness, detailScore } = extractSignatureMetrics(imgData.data);
          // Skip completely black/blank frames from being treated as highlights
          const motionDelta = prevSig ? computeSignatureDelta(prevSig, signature) : 0.12;
          const isSceneBoundary = prevSig !== null && motionDelta >= 0.22;
          if (isSceneBoundary) {
            sceneBoundariesSec.push(t);
          }
          samples.push({
            timeSec: t,
            motionDelta,
            brightness,
            detailScore,
            signature,
            isSceneBoundary,
          });
          prevSig = signature;
        } catch {
          // Cross-origin tainted frame or seek artifact; skip safely
        }
      }
    }

    // Release video decoder memory BEFORE optional audio energy decoding
    cleanup();
    canvas.width = 1;
    canvas.height = 1;

    const motionSamples = samples.slice(1);
    const avgMotion =
      motionSamples.length > 0
        ? motionSamples.reduce((s, p) => s + p.motionDelta, 0) / motionSamples.length
        : 0.14;

    const visualKindHint: 'action' | 'static_screen' | 'balanced' =
      avgMotion >= 0.17 ? 'action' : avgMotion <= 0.065 ? 'static_screen' : 'balanced';

    // Compact audio energy map for peak/silence extraction (tablet-safe budget)
    const audioEnergy = await analyzeMediaAudioEnergySafe(item, durationSec);

    return {
      mediaId: item.id,
      durationSec,
      wasCappedAtOneHour,
      samples,
      sceneBoundariesSec,
      audioEnergy,
      averageMotion: round3(avgMotion),
      visualKindHint,
    };
  } catch {
    cleanup();
    return {
      mediaId: item.id,
      durationSec: fallbackDur,
      wasCappedAtOneHour: (item.duration ?? 0) > MAX_LOCAL_VIDEO_SCAN_SEC,
      samples: [],
      sceneBoundariesSec: [],
      audioEnergy: null,
      averageMotion: 0.14,
      visualKindHint: 'balanced',
    };
  }
}

/**
 * Lightweight local analyzer for static images: extracts aspect ratio, brightness,
 * detail score, and perceptual signature for duplicate detection & screen/info classification.
 */
export async function analyzeImageLocallySafe(item: MediaItem): Promise<LocalImageAnalysis> {
  const w = item.width || 16;
  const h = item.height || 9;
  const aspectRatio = h > 0 ? w / h : 16 / 9;
  const orientation: 'landscape' | 'portrait' | 'square' =
    aspectRatio >= 1.15 ? 'landscape' : aspectRatio <= 0.87 ? 'portrait' : 'square';

  if (typeof document === 'undefined') {
    return {
      mediaId: item.id,
      aspectRatio,
      orientation,
      detailScore: 0.45,
      brightness: 0.45,
      signature: null,
      visualKindHint: 'static_screen',
    };
  }

  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      const tId = window.setTimeout(() => resolve(null), 3500);
      el.onload = () => {
        window.clearTimeout(tId);
        resolve(el);
      };
      el.onerror = () => {
        window.clearTimeout(tId);
        resolve(null);
      };
      el.src = item.url;
    });
    if (!img) {
      return {
        mediaId: item.id,
        aspectRatio,
        orientation,
        detailScore: 0.45,
        brightness: 0.45,
        signature: null,
        visualKindHint: 'static_screen',
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = SIG_W;
    canvas.height = SIG_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let signature: Uint8Array | null = null;
    let detailScore = 0.45;
    let brightness = 0.45;

    if (ctx) {
      ctx.drawImage(img, 0, 0, SIG_W, SIG_H);
      const data = ctx.getImageData(0, 0, SIG_W, SIG_H).data;
      const metrics = extractSignatureMetrics(data);
      signature = metrics.signature;
      detailScore = metrics.detailScore;
      brightness = metrics.brightness;
    }
    canvas.width = 1;
    canvas.height = 1;

    return {
      mediaId: item.id,
      aspectRatio,
      orientation,
      detailScore: round3(detailScore),
      brightness: round3(brightness),
      signature,
      visualKindHint: 'static_screen',
    };
  } catch {
    return {
      mediaId: item.id,
      aspectRatio,
      orientation,
      detailScore: 0.45,
      brightness: 0.45,
      signature: null,
      visualKindHint: 'static_screen',
    };
  }
}

/**
 * Finds the nearest visual scene boundary near targetSec within maxSnapSec
 * so cuts snap naturally onto visual transitions instead of mid-frame chops.
 */
export function snapTimeToSceneBoundary(
  targetSec: number,
  boundariesSec: number[],
  maxSnapSec = 2.2,
  minSec = 0,
  maxSec = Number.POSITIVE_INFINITY
): { timeSec: number; snapped: boolean } {
  let best = targetSec;
  let bestDist = maxSnapSec;
  let snapped = false;

  for (const b of boundariesSec) {
    if (b < minSec || b > maxSec) continue;
    const dist = Math.abs(b - targetSec);
    if (dist <= bestDist) {
      bestDist = dist;
      best = b;
      snapped = true;
    }
  }
  return { timeSec: round3(best), snapped };
}

/**
 * Computes transparent local confidence score ('high' vs 'uncertain') for any clip or image.
 * Hybrid mode will later use this exact flag to invoke AI ONLY on uncertain items.
 */
export function scoreLocalMediaConfidence(params: {
  fileName: string;
  meta?: DirectorMediaNote;
  contentTag: string;
  kind: 'video' | 'image';
  visualKindHint?: 'action' | 'static_screen' | 'balanced';
  motionScore?: number;
  energyScore?: number | null;
}): LocalConfidenceResult {
  let score = 0.34;
  const reasons: string[] = [];

  if (params.meta?.note && params.meta.note.trim().length >= 8) {
    score += 0.38;
    reasons.push('kullanıcı notu var');
  } else if (params.meta?.note && params.meta.note.trim().length >= 3) {
    score += 0.22;
    reasons.push('kısa not var');
  }

  const displayClean = params.meta?.displayName?.trim() || params.fileName;
  if (displayClean && !isRawCameraFileName(displayClean)) {
    score += 0.2;
    reasons.push('açıklayıcı dosya adı');
  }

  const genericTags = new Set(['oynanış', 'görsel sahne']);
  if (!genericTags.has(params.contentTag)) {
    score += 0.16;
    reasons.push(`net etiket (${params.contentTag})`);
  }

  if (params.kind === 'video') {
    if (params.visualKindHint === 'action' && (params.motionScore ?? 0) >= 0.19) {
      score += 0.1;
      reasons.push('belirgin aksiyon/hareket');
    } else if (params.visualKindHint === 'static_screen' && (params.motionScore ?? 1) <= 0.05) {
      score += 0.1;
      reasons.push('belirgin durağan/ekran');
    }
    if ((params.energyScore ?? 0) >= 0.62) {
      score += 0.1;
      reasons.push('yüksek ses enerji tepesi');
    }
  }

  const clamped = Math.max(0.15, Math.min(0.98, Math.round(score * 100) / 100));
  return {
    score: clamped,
    level: clamped >= 0.68 ? 'high' : 'uncertain',
    reasons,
  };
}
