export interface ExportFrameTick {
  index: number;
  timeSec: number;
  timestampUs: number;
  durationUs: number;
}

export interface ExportFrameSchedule {
  fps: number;
  totalDurationSec: number;
  totalFrames: number;
  encodedDurationSec: number;
  getFrameTick: (index: number) => ExportFrameTick;
}

/**
 * Builds an exact microsecond-accurate frame schedule so a N-second project ALWAYS
 * produces a N.000s exported video regardless of real-time render speed or CPU load.
 */
export function computeExportFrameSchedule(
  totalDurationSec: number,
  fps: number
): ExportFrameSchedule {
  const safeDuration = Math.max(0.5, Number.isFinite(totalDurationSec) ? totalDurationSec : 0.5);
  const safeFps = Math.max(12, Math.min(120, Math.round(Number.isFinite(fps) ? fps : 30)));
  const totalFrames = Math.max(1, Math.round(safeDuration * safeFps));

  return {
    fps: safeFps,
    totalDurationSec: safeDuration,
    totalFrames,
    encodedDurationSec: totalFrames / safeFps,
    getFrameTick(index: number): ExportFrameTick {
      const clampedIdx = Math.max(0, Math.min(totalFrames - 1, index));
      const timestampUs = Math.round((clampedIdx / safeFps) * 1_000_000);
      const nextTimestampUs = Math.round(((clampedIdx + 1) / safeFps) * 1_000_000);
      const durationUs = Math.max(1, nextTimestampUs - timestampUs);
      const timeSec = Math.min(safeDuration, clampedIdx / safeFps);
      return {
        index: clampedIdx,
        timeSec,
        timestampUs,
        durationUs,
      };
    },
  };
}

/**
 * Synthesizes 64 live-style frequency bins directly from an offline-mixed PCM AudioBuffer
 * around `timeSec`, keeping the bottom audio waveform synchronized with frame time.
 */
export function computeOfflineFrequencyData(
  channels: Float32Array[],
  sampleRate: number,
  timeSec: number,
  outBins?: Uint8Array
): Uint8Array {
  const target = outBins && outBins.length >= 64 ? outBins : new Uint8Array(64);
  if (channels.length === 0 || channels[0].length === 0 || sampleRate <= 0) {
    target.fill(0);
    return target;
  }

  const ch0 = channels[0];
  const ch1 = channels[1] ?? ch0;
  const totalLen = ch0.length;
  const centerSample = Math.max(0, Math.min(totalLen - 1, Math.floor(timeSec * sampleRate)));
  const windowSize = 512;
  const halfWin = windowSize >> 1;
  const start = Math.max(0, centerSample - halfWin);
  const end = Math.min(totalLen - 1, start + windowSize);
  const count = Math.max(1, end - start);

  let sumSq = 0;
  let diff1Sq = 0;
  let diff2Sq = 0;
  let prev = 0;
  let prevDiff = 0;

  for (let i = start; i < end; i++) {
    const s = 0.5 * (ch0[i] + ch1[i]);
    sumSq += s * s;
    const d1 = s - prev;
    diff1Sq += d1 * d1;
    const d2 = d1 - prevDiff;
    diff2Sq += d2 * d2;
    prev = s;
    prevDiff = d1;
  }

  const rms = Math.sqrt(sumSq / count);
  const midEnergy = Math.sqrt(diff1Sq / count);
  const highEnergy = Math.sqrt(diff2Sq / count);

  // Subtle harmonic ripple modulated by real audio energy so adjacent bars breathe naturally
  for (let b = 0; b < target.length; b++) {
    const norm = b / (target.length - 1);
    const bandEnergy =
      norm < 0.35
        ? rms * 1.45
        : norm < 0.72
          ? rms * 0.65 + midEnergy * 1.35
          : midEnergy * 0.6 + highEnergy * 0.95;

    const spatial = 0.72 + 0.28 * Math.sin(b * 0.85 + timeSec * 11.5);
    const normalized = Math.max(0, Math.min(1, bandEnergy * 3.1 * spatial));
    target[b] = Math.round(normalized * 255);
  }

  return target;
}

export interface AudioChunkSlice {
  chunkIndex: number;
  startOffsetSec: number;
  durationSec: number;
}

/**
 * Splits a long audio region into sequential chunks strictly under Groq's 25 MB limit
 * (16 kHz 16-bit mono WAV uses ~32,000 bytes/sec; 450s ≈ 14.4 MB per chunk).
 */
export function computeWavChunkPlan(
  totalDurationSec: number,
  maxChunkDurationSec = 450
): AudioChunkSlice[] {
  const safeTotal = Math.max(0, Number.isFinite(totalDurationSec) ? totalDurationSec : 0);
  const safeMax = Math.max(30, maxChunkDurationSec);
  if (safeTotal <= 0.05) return [];

  if (safeTotal <= safeMax) {
    return [{ chunkIndex: 0, startOffsetSec: 0, durationSec: safeTotal }];
  }

  const slices: AudioChunkSlice[] = [];
  let cursor = 0;
  let idx = 0;
  while (cursor < safeTotal - 0.1) {
    const remaining = safeTotal - cursor;
    const dur = Math.min(safeMax, remaining);
    slices.push({
      chunkIndex: idx++,
      startOffsetSec: cursor,
      durationSec: dur,
    });
    cursor += dur;
  }
  return slices;
}

export interface NormalizedChunkTiming {
  timestampUs: number;
  durationUs: number;
  endUs: number;
}

/**
 * Guarantees strictly monotonic non-decreasing timestamps for mp4-muxer raw chunks
 * even when mobile hardware encoders emit duplicate, zero, or slightly reordered timestamps.
 */
export function normalizeMonotonicChunkTiming(
  rawTimestampUs: number,
  rawDurationUs: number | null | undefined,
  prevTimestampUs: number | null,
  fallbackDurationUs: number
): NormalizedChunkTiming {
  const safeFallbackDur = Math.max(1000, Math.round(fallbackDurationUs));
  const safeDurationUs =
    typeof rawDurationUs === 'number' && Number.isFinite(rawDurationUs) && rawDurationUs >= 1000
      ? Math.round(rawDurationUs)
      : safeFallbackDur;

  const baseTs = Number.isFinite(rawTimestampUs) ? Math.max(0, Math.round(rawTimestampUs)) : 0;
  const minAllowedTs = prevTimestampUs === null ? 0 : prevTimestampUs + 1;
  const timestampUs = Math.max(minAllowedTs, baseTs);

  return {
    timestampUs,
    durationUs: safeDurationUs,
    endUs: timestampUs + safeDurationUs,
  };
}

