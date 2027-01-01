import { isDrawableSource } from './canvasHelpers';

export type ExportQualityLevel = 'ok' | 'warn' | 'error';

export type ExportQualityCheckId =
  | 'duration'
  | 'black_frames'
  | 'frozen_frames'
  | 'audio_silence'
  | 'audio_clipping'
  | 'audio_loudness';

export interface ExportQualityCheckResult {
  id: ExportQualityCheckId;
  label: string;
  level: ExportQualityLevel;
  message: string;
  value?: number;
  threshold?: number;
}

export interface ExportQualityFrozenRegion {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface ExportQualityVideoMeasurements {
  actualDurationSec: number;
  sampleIntervalSec: number;
  sampledFrameCount: number;
  blackFrameCount: number;
  maxFrozenDurationSec: number;
  frozenRegions?: ExportQualityFrozenRegion[];
}

export interface ExportQualityAudioMeasurements {
  durationSec: number;
  sampleRate: number;
  totalSamples: number;
  totalWindows: number;
  silentWindows: number;
  clippedSamples: number;
  /** Yaklaşık RMS dBFS (tam LUFS hesabı değildir). */
  approxRmsDbfs: number;
}

export interface ExportQualityMeasurements {
  targetDurationSec: number;
  hasExpectedAudio?: boolean;
  video: ExportQualityVideoMeasurements;
  audio: ExportQualityAudioMeasurements | null;
  audioUnavailableReason?: string | null;
}

export interface ExportQualityThresholds {
  durationToleranceRatio: number;
  durationToleranceMinSec: number;
  blackBrightnessMax: number;
  blackFrameWarnRatio: number;
  frozenDiffMax: number;
  frozenRegionWarnSec: number;
  silenceRmsThreshold: number;
  silenceWarnRatio: number;
  clippingSampleAbsThreshold: number;
  clippingWarnRatio: number;
  targetApproxRmsDbfs: number;
  loudnessDiffWarnDb: number;
  maxVideoSamples: number;
  sampleIntervalSec: number;
  audioWindowMs: number;
}

export const DEFAULT_EXPORT_QUALITY_THRESHOLDS: ExportQualityThresholds = {
  durationToleranceRatio: 0.05,
  durationToleranceMinSec: 0.5,
  blackBrightnessMax: 8 / 255,
  blackFrameWarnRatio: 0.2,
  frozenDiffMax: 1 / 255,
  frozenRegionWarnSec: 3,
  silenceRmsThreshold: 0.003,
  silenceWarnRatio: 0.3,
  clippingSampleAbsThreshold: 0.99,
  clippingWarnRatio: 0.001,
  targetApproxRmsDbfs: -16,
  loudnessDiffWarnDb: 6,
  maxVideoSamples: 60,
  sampleIntervalSec: 1,
  audioWindowMs: 100,
};

export interface ExportQualityReport {
  status: 'checked' | 'unavailable';
  level: ExportQualityLevel;
  summary: string;
  checks: ExportQualityCheckResult[];
  measurements?: ExportQualityMeasurements;
  errorMessage?: string;
}

function roundTo(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function combineLevel(a: ExportQualityLevel, b: ExportQualityLevel): ExportQualityLevel {
  if (a === 'error' || b === 'error') return 'error';
  if (a === 'warn' || b === 'warn') return 'warn';
  return 'ok';
}

/**
 * Pure evaluation function for post-export technical quality metrics.
 * Uses zero DOM or browser APIs so it can be unit-tested directly in Node.
 */
export function evaluateExportQuality(
  measurements: ExportQualityMeasurements,
  thresholdOverrides?: Partial<ExportQualityThresholds>
): ExportQualityReport {
  const th: ExportQualityThresholds = {
    ...DEFAULT_EXPORT_QUALITY_THRESHOLDS,
    ...thresholdOverrides,
  };

  const checks: ExportQualityCheckResult[] = [];
  let overallLevel: ExportQualityLevel = 'ok';

  // a) Duration check
  const targetSec = Math.max(0, Number.isFinite(measurements.targetDurationSec) ? measurements.targetDurationSec : 0);
  const actualSec = Math.max(
    0,
    Number.isFinite(measurements.video.actualDurationSec) ? measurements.video.actualDurationSec : 0
  );
  const durationDiffSec = Math.abs(actualSec - targetSec);
  const durationToleranceSec = Math.max(targetSec * th.durationToleranceRatio, th.durationToleranceMinSec);
  const durationWarn = durationDiffSec > durationToleranceSec;
  const durationCheck: ExportQualityCheckResult = {
    id: 'duration',
    label: 'Süre',
    level: durationWarn ? 'warn' : 'ok',
    message: durationWarn
      ? `Süre sapması: hedef ${roundTo(targetSec, 1)} sn, gerçek ${roundTo(actualSec, 1)} sn (fark ${roundTo(durationDiffSec, 2)} sn, tolerans ±${roundTo(durationToleranceSec, 2)} sn).`
      : `Süre uygun (${roundTo(actualSec, 1)} sn / hedef ${roundTo(targetSec, 1)} sn).`,
    value: roundTo(durationDiffSec, 3),
    threshold: roundTo(durationToleranceSec, 3),
  };
  checks.push(durationCheck);
  overallLevel = combineLevel(overallLevel, durationCheck.level);

  // b) Black frames check
  const sampledCount = Math.max(0, Math.floor(measurements.video.sampledFrameCount));
  const blackCount = Math.max(0, Math.min(sampledCount, Math.floor(measurements.video.blackFrameCount)));
  const blackRatio = sampledCount > 0 ? blackCount / sampledCount : 0;
  const blackPct = roundTo(blackRatio * 100, 1);
  const blackWarn = sampledCount > 0 && blackRatio > th.blackFrameWarnRatio;
  const blackCheck: ExportQualityCheckResult = {
    id: 'black_frames',
    label: 'Siyah Kare',
    level: blackWarn ? 'warn' : 'ok',
    message:
      sampledCount === 0
        ? 'Siyah kare örneği alınamadı.'
        : blackWarn
          ? `Örneklenen karelerin %${blackPct}'i siyah görünüyor (${blackCount}/${sampledCount}).`
          : `Siyah kare oranı normal (%${blackPct}, ${blackCount}/${sampledCount}).`,
    value: roundTo(blackRatio, 4),
    threshold: th.blackFrameWarnRatio,
  };
  checks.push(blackCheck);
  overallLevel = combineLevel(overallLevel, blackCheck.level);

  // c) Frozen frames check
  const maxFrozenSec = Math.max(
    0,
    Number.isFinite(measurements.video.maxFrozenDurationSec) ? measurements.video.maxFrozenDurationSec : 0
  );
  const frozenWarn = maxFrozenSec > th.frozenRegionWarnSec;
  const frozenCheck: ExportQualityCheckResult = {
    id: 'frozen_frames',
    label: 'Donmuş Kare',
    level: frozenWarn ? 'warn' : 'ok',
    message: frozenWarn
      ? `Yaklaşık ${roundTo(maxFrozenSec, 1)} sn süren hareketsiz (donmuş) görüntü bölgesi algılandı.`
      : `Uzun süreli donmuş kare algılanmadı (en uzun: ${roundTo(maxFrozenSec, 1)} sn).`,
    value: roundTo(maxFrozenSec, 2),
    threshold: th.frozenRegionWarnSec,
  };
  checks.push(frozenCheck);
  overallLevel = combineLevel(overallLevel, frozenCheck.level);

  // Audio checks (d, e, f)
  const audio = measurements.audio;
  if (!audio) {
    const audioNote =
      measurements.audioUnavailableReason ||
      (measurements.hasExpectedAudio === false
        ? 'Projede ses kanalı bulunmuyor.'
        : 'Ses kanalı okunamadı veya videoda ses akışı yok.');

    checks.push(
      {
        id: 'audio_silence',
        label: 'Ses Sessizliği',
        level: 'ok',
        message: audioNote,
      },
      {
        id: 'audio_clipping',
        label: 'Ses Patlaması (Clipping)',
        level: 'ok',
        message: audioNote,
      },
      {
        id: 'audio_loudness',
        label: 'Ses Seviyesi (Yaklaşık)',
        level: 'ok',
        message: audioNote,
      }
    );
  } else {
    // d) Silence check
    const totalWindows = Math.max(0, Math.floor(audio.totalWindows));
    const silentWindows = Math.max(0, Math.min(totalWindows, Math.floor(audio.silentWindows)));
    const silenceRatio = totalWindows > 0 ? silentWindows / totalWindows : 0;
    const silencePct = roundTo(silenceRatio * 100, 1);
    const silenceWarn = totalWindows > 0 && silenceRatio > th.silenceWarnRatio;
    const silenceCheck: ExportQualityCheckResult = {
      id: 'audio_silence',
      label: 'Ses Sessizliği',
      level: silenceWarn ? 'warn' : 'ok',
      message: silenceWarn
        ? `Sesin %${silencePct}'i sessiz görünüyor (eşik: %${roundTo(th.silenceWarnRatio * 100, 0)}).`
        : `Ses sessizlik oranı normal (%${silencePct}).`,
      value: roundTo(silenceRatio, 4),
      threshold: th.silenceWarnRatio,
    };
    checks.push(silenceCheck);
    overallLevel = combineLevel(overallLevel, silenceCheck.level);

    // e) Clipping check
    const totalSamples = Math.max(0, Math.floor(audio.totalSamples));
    const clippedSamples = Math.max(0, Math.min(totalSamples, Math.floor(audio.clippedSamples)));
    const clippingRatio = totalSamples > 0 ? clippedSamples / totalSamples : 0;
    const clippingPct = roundTo(clippingRatio * 100, 3);
    const clippingWarn = totalSamples > 0 && clippingRatio > th.clippingWarnRatio;
    const clippingCheck: ExportQualityCheckResult = {
      id: 'audio_clipping',
      label: 'Ses Patlaması (Clipping)',
      level: clippingWarn ? 'warn' : 'ok',
      message: clippingWarn
        ? `Örneklerin %${clippingPct}'inde tepe aşımı (|x| > ${th.clippingSampleAbsThreshold}) saptandı.`
        : `Belirgin ses patlaması (clipping) saptanmadı (%${clippingPct}).`,
      value: roundTo(clippingRatio, 5),
      threshold: th.clippingWarnRatio,
    };
    checks.push(clippingCheck);
    overallLevel = combineLevel(overallLevel, clippingCheck.level);

    // f) Approximate RMS dBFS loudness check (NOT full LUFS)
    const approxRmsDbfs = Number.isFinite(audio.approxRmsDbfs) ? audio.approxRmsDbfs : -100;
    const loudnessDiff = Math.abs(approxRmsDbfs - th.targetApproxRmsDbfs);
    const loudnessWarn = totalSamples > 0 && loudnessDiff > th.loudnessDiffWarnDb;
    const formattedLevel = approxRmsDbfs <= -99 ? '-∞ dBFS' : `${roundTo(approxRmsDbfs, 1)} dBFS`;
    const loudnessCheck: ExportQualityCheckResult = {
      id: 'audio_loudness',
      label: 'Ses Seviyesi (Yaklaşık)',
      level: loudnessWarn ? 'warn' : 'ok',
      message: loudnessWarn
        ? `Yaklaşık ses seviyesi ${formattedLevel} (hedef yaklaşık ${th.targetApproxRmsDbfs} dBFS, fark ${roundTo(loudnessDiff, 1)} dB).`
        : `Yaklaşık ses seviyesi uygun (${formattedLevel}, hedef yaklaşık ${th.targetApproxRmsDbfs} dBFS).`,
      value: roundTo(approxRmsDbfs, 2),
      threshold: th.loudnessDiffWarnDb,
    };
    checks.push(loudnessCheck);
    overallLevel = combineLevel(overallLevel, loudnessCheck.level);
  }

  const warnCount = checks.filter((c) => c.level !== 'ok').length;
  const summary =
    warnCount > 0
      ? `Teknik kalite kontrolünde ${warnCount} bilgi uyarısı bulundu.`
      : 'Teknik kalite kontrolü tamamlandı; sorun görülmedi.';

  return {
    status: 'checked',
    level: overallLevel,
    summary,
    checks,
    measurements,
  };
}

export function createUnavailableQualityReport(reason?: string): ExportQualityReport {
  const cleanReason = (reason || '').trim();
  return {
    status: 'unavailable',
    level: 'ok',
    summary: cleanReason
      ? `Teknik kalite kontrolü yapılamadı (${cleanReason}).`
      : 'Teknik kalite kontrolü yapılamadı.',
    checks: [],
    errorMessage: cleanReason || 'Kontrol yapılamadı',
  };
}

function seekVideoElement(video: HTMLVideoElement, targetTimeSec: number, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const safeTarget = Math.max(0, Math.min(Math.max(0, video.duration - 0.02), targetTimeSec));
    if (Math.abs(video.currentTime - safeTarget) < 0.015 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      window.clearTimeout(timer);
    };
    const onSeeked = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Video karesine atlanamadı.'));
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Video karesi okuma zaman aşımına uğradı.'));
    }, timeoutMs);

    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    try {
      video.currentTime = safeTarget;
    } catch (err) {
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error('Video zamanı ayarlanamadı.'));
    }
  });
}

function waitForVideoMetadata(video: HTMLVideoElement, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 1 && Number.isFinite(video.duration)) {
      resolve();
      return;
    }
    let settled = false;
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('error', onError);
      window.clearTimeout(timer);
    };
    const onLoaded = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Video meta verisi okunamadı.'));
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Video meta verisi zaman aşımına uğradı.'));
    }, timeoutMs);

    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('error', onError);
  });
}

function computeFrameLumaData(
  rgba: Uint8ClampedArray
): { meanBrightness01: number; lumaBytes: Uint8Array } {
  const pixelCount = Math.floor(rgba.length / 4);
  const lumaBytes = new Uint8Array(pixelCount);
  let sumLuma = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 4;
    const luma = 0.2126 * rgba[off] + 0.7152 * rgba[off + 1] + 0.0722 * rgba[off + 2];
    lumaBytes[i] = luma;
    sumLuma += luma;
  }
  const meanBrightness01 = pixelCount > 0 ? sumLuma / pixelCount / 255 : 0;
  return { meanBrightness01, lumaBytes };
}

function computeMeanAbsDiff01(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sum = 0;
  for (let i = 0; i < len; i += 1) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / len / 255;
}

async function measureAudioFromBlobUrl(
  blobUrl: string,
  th: ExportQualityThresholds
): Promise<{ audio: ExportQualityAudioMeasurements | null; reason: string | null }> {
  const AudioCtx =
    typeof window !== 'undefined'
      ? (window.AudioContext ||
          (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined;
  if (!AudioCtx) {
    return { audio: null, reason: 'Tarayıcı Web Audio ölçümünü desteklemiyor.' };
  }

  let audioCtx: AudioContext | null = null;
  try {
    const response = await fetch(blobUrl);
    if (!response.ok) {
      return { audio: null, reason: 'Ses verisi okunamadı.' };
    }
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0) {
      return { audio: null, reason: 'Ses verisi boş.' };
    }

    audioCtx = new AudioCtx();
    const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const numChannels = Math.max(1, decoded.numberOfChannels);
    const totalSamples = decoded.length;
    const sampleRate = Math.max(1, decoded.sampleRate);

    if (totalSamples === 0) {
      return { audio: null, reason: 'Videoda ses örneği bulunamadı.' };
    }

    const channels: Float32Array[] = [];
    for (let c = 0; c < numChannels; c += 1) {
      channels.push(decoded.getChannelData(c));
    }

    const windowSamples = Math.max(1, Math.round((sampleRate * th.audioWindowMs) / 1000));
    let totalWindows = 0;
    let silentWindows = 0;
    let clippedSamples = 0;
    let globalSumSq = 0;

    for (let start = 0; start < totalSamples; start += windowSamples) {
      const end = Math.min(totalSamples, start + windowSamples);
      const count = end - start;
      if (count <= 0) continue;

      let winSumSq = 0;
      for (let i = start; i < end; i += 1) {
        let mono = 0;
        let sampleClipped = false;
        for (let c = 0; c < numChannels; c += 1) {
          const val = channels[c][i];
          if (Math.abs(val) > th.clippingSampleAbsThreshold) {
            sampleClipped = true;
          }
          mono += val;
        }
        if (sampleClipped) clippedSamples += 1;
        mono /= numChannels;
        const sq = mono * mono;
        winSumSq += sq;
        globalSumSq += sq;
      }

      const winRms = Math.sqrt(winSumSq / count);
      totalWindows += 1;
      if (winRms < th.silenceRmsThreshold) {
        silentWindows += 1;
      }
    }

    const globalRms = Math.sqrt(globalSumSq / totalSamples);
    const approxRmsDbfs = globalRms > 1e-5 ? 20 * Math.log10(globalRms) : -100;

    return {
      audio: {
        durationSec: decoded.duration,
        sampleRate,
        totalSamples,
        totalWindows,
        silentWindows,
        clippedSamples,
        approxRmsDbfs,
      },
      reason: null,
    };
  } catch {
    return { audio: null, reason: 'Ses kanalı bulunamadı veya tarayıcı tarafından çözümlenemedi.' };
  } finally {
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
    }
  }
}

export interface MeasureExportQualityOptions {
  blobUrl: string;
  targetDurationSec: number;
  hasExpectedAudio?: boolean;
  thresholds?: Partial<ExportQualityThresholds>;
  signal?: AbortSignal;
}

/**
 * Browser-side post-export technical quality measurement.
 * Inspects a rendered blob URL with HTMLVideoElement + small canvas + AudioContext.
 * Never throws: returns an unavailable report if the browser cannot measure the file.
 */
export async function measureExportQuality(
  options: MeasureExportQualityOptions
): Promise<ExportQualityReport> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof HTMLVideoElement === 'undefined'
  ) {
    return createUnavailableQualityReport('Tarayıcı ortamı kullanılamıyor');
  }

  const blobUrl = (options.blobUrl || '').trim();
  if (!blobUrl) {
    return createUnavailableQualityReport('Video adresi bulunamadı');
  }

  const th: ExportQualityThresholds = {
    ...DEFAULT_EXPORT_QUALITY_THRESHOLDS,
    ...options.thresholds,
  };

  let video: HTMLVideoElement | null = null;
  try {
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    video.src = blobUrl;
    video.load();

    await waitForVideoMetadata(video);
    if (options.signal?.aborted) {
      return createUnavailableQualityReport('İptal edildi');
    }

    const actualDurationSec = Number.isFinite(video.duration) ? Math.max(0, video.duration) : 0;
    const sampleIntervalSec = th.sampleIntervalSec;
    const maxSamples = Math.max(1, th.maxVideoSamples);

    const sampleTimes: number[] = [];
    if (actualDurationSec > 0) {
      const rawStep = Math.max(sampleIntervalSec, actualDurationSec / maxSamples);
      for (let t = 0; t < actualDurationSec && sampleTimes.length < maxSamples; t += rawStep) {
        sampleTimes.push(t);
      }
      if (sampleTimes.length === 0) sampleTimes.push(0);
    }

    const canvas = document.createElement('canvas');
    const sampleW = 64;
    const sampleH = 36;
    canvas.width = sampleW;
    canvas.height = sampleH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return createUnavailableQualityReport('Canvas bağlamı oluşturulamadı');
    }

    let blackFrameCount = 0;
    let prevLuma: Uint8Array | null = null;
    let prevTimeSec = 0;
    let frozenStartSec: number | null = null;
    let maxFrozenDurationSec = 0;
    const frozenRegions: ExportQualityFrozenRegion[] = [];

    for (const t of sampleTimes) {
      if (options.signal?.aborted) {
        return createUnavailableQualityReport('İptal edildi');
      }
      await seekVideoElement(video, t);
      if (!isDrawableSource(video)) continue;
      ctx.drawImage(video, 0, 0, sampleW, sampleH);
      const imageData = ctx.getImageData(0, 0, sampleW, sampleH);
      const { meanBrightness01, lumaBytes } = computeFrameLumaData(imageData.data);

      if (meanBrightness01 < th.blackBrightnessMax) {
        blackFrameCount += 1;
      }

      if (prevLuma) {
        const diff01 = computeMeanAbsDiff01(prevLuma, lumaBytes);
        if (diff01 < th.frozenDiffMax) {
          if (frozenStartSec === null) frozenStartSec = prevTimeSec;
          const runDur = Math.max(0, t - frozenStartSec);
          if (runDur > maxFrozenDurationSec) maxFrozenDurationSec = runDur;
        } else if (frozenStartSec !== null) {
          const runDur = Math.max(0, prevTimeSec - frozenStartSec);
          frozenRegions.push({
            startSec: roundTo(frozenStartSec, 2),
            endSec: roundTo(prevTimeSec, 2),
            durationSec: roundTo(runDur, 2),
          });
          frozenStartSec = null;
        }
      }

      prevLuma = lumaBytes;
      prevTimeSec = t;
    }

    if (frozenStartSec !== null) {
      const runDur = Math.max(0, prevTimeSec - frozenStartSec);
      frozenRegions.push({
        startSec: roundTo(frozenStartSec, 2),
        endSec: roundTo(prevTimeSec, 2),
        durationSec: roundTo(runDur, 2),
      });
      if (runDur > maxFrozenDurationSec) maxFrozenDurationSec = runDur;
    }

    const effectiveStep =
      sampleTimes.length >= 2 ? sampleTimes[1] - sampleTimes[0] : sampleIntervalSec;

    const audioResult =
      options.hasExpectedAudio === false
        ? { audio: null, reason: 'Projede ses kanalı bulunmuyor.' }
        : await measureAudioFromBlobUrl(blobUrl, th);

    if (options.signal?.aborted) {
      return createUnavailableQualityReport('İptal edildi');
    }

    return evaluateExportQuality(
      {
        targetDurationSec: options.targetDurationSec,
        hasExpectedAudio: options.hasExpectedAudio,
        video: {
          actualDurationSec,
          sampleIntervalSec: effectiveStep,
          sampledFrameCount: sampleTimes.length,
          blackFrameCount,
          maxFrozenDurationSec,
          frozenRegions,
        },
        audio: audioResult.audio,
        audioUnavailableReason: audioResult.reason,
      },
      options.thresholds
    );
  } catch (err) {
    return createUnavailableQualityReport(
      err instanceof Error ? err.message : 'Beklenmeyen ölçüm hatası'
    );
  } finally {
    if (video) {
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup errors
      }
    }
  }
}
