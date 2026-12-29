import { createId } from '../presets';
import { SubtitleSegment, SubtitleWord } from './types';

export interface SpeechRegion {
  startSec: number;
  endSec: number;
}

/**
 * Duck-typed interface accepted by lightweight audio analysis routines
 * (compatible with both full Web Audio AudioBuffer and compact mono analysis buffers).
 */
export interface AudioAnalysisBuffer {
  sampleRate: number;
  duration: number;
  length: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export interface MonoAnalysisOptions {
  targetSampleRate?: number;
  maxDurationSec?: number;
}

interface CachedAudioEntry {
  buffer: AudioBuffer;
  bytes: number;
  lastUsed: number;
}

const audioBufferEntries = new Map<string, CachedAudioEntry>();
const audioBufferCache = new Map<string, AudioBuffer>();
const inFlightAudioDecodes = new Map<string, Promise<AudioBuffer>>();

function getAudioCacheBudgetBytes(): number {
  const isTouchMobile =
    typeof navigator !== 'undefined' &&
    (/Android|iPad|iPhone|iPod/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints ?? 0) > 1);
  return isTouchMobile ? 80 * 1024 * 1024 : 180 * 1024 * 1024;
}

function estimateAudioBufferBytes(buffer: AudioBuffer): number {
  return Math.max(1024, buffer.length * buffer.numberOfChannels * 4);
}

function touchAudioEntry(mediaId: string): void {
  const entry = audioBufferEntries.get(mediaId);
  if (entry) {
    entry.lastUsed = performance.now();
  }
}

function evictAudioCacheIfNeeded(protectId?: string): void {
  const budget = getAudioCacheBudgetBytes();
  let total = 0;
  audioBufferEntries.forEach((e) => {
    total += e.bytes;
  });
  if (total <= budget) return;

  const candidates = Array.from(audioBufferEntries.entries())
    .filter(([id]) => id !== protectId)
    .sort((a, b) => a[1].lastUsed - b[1].lastUsed);

  for (const [id, entry] of candidates) {
    if (total <= budget) break;
    audioBufferEntries.delete(id);
    audioBufferCache.delete(id);
    total -= entry.bytes;
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function getTempAudioContext(preferredSampleRate?: number): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Bu cihazda Web Audio API desteklenmiyor.');
  }
  if (preferredSampleRate && Number.isFinite(preferredSampleRate) && preferredSampleRate >= 8000) {
    try {
      return new AudioCtx({ sampleRate: Math.round(preferredSampleRate) });
    } catch {
      // Fallback for older WebViews rejecting AudioContextOptions
    }
  }
  return new AudioCtx();
}

export function getCachedAudioBuffer(mediaId: string): AudioBuffer | null {
  const buf = audioBufferCache.get(mediaId) ?? null;
  if (buf) touchAudioEntry(mediaId);
  return buf;
}

export function clearCachedAudioBuffer(mediaId: string): void {
  audioBufferEntries.delete(mediaId);
  audioBufferCache.delete(mediaId);
  inFlightAudioDecodes.delete(mediaId);
}

/**
 * Releases cached uncompressed PCM AudioBuffers not listed in keepIds
 * to keep tablet/mobile memory usage strictly bounded.
 */
export function releaseAudioBuffersExcept(keepIds: Set<string>): void {
  for (const id of Array.from(audioBufferCache.keys())) {
    if (!keepIds.has(id)) {
      audioBufferEntries.delete(id);
      audioBufferCache.delete(id);
    }
  }
}

export function getAllCachedAudioBuffers(): Map<string, AudioBuffer> {
  return audioBufferCache;
}

/**
 * Decodes an audio or video URL into a bounded-memory LRU AudioBuffer cache without
 * modifying the original file on disk or in storage.
 */
export async function decodeMediaToAudioBuffer(
  mediaId: string,
  mediaUrl: string
): Promise<AudioBuffer> {
  const existing = audioBufferCache.get(mediaId);
  if (existing) {
    touchAudioEntry(mediaId);
    return existing;
  }

  const inFlight = inFlightAudioDecodes.get(mediaId);
  if (inFlight) {
    return inFlight;
  }

  const task = (async (): Promise<AudioBuffer> => {
    const response = await fetch(mediaUrl);
    if (!response.ok) {
      throw new Error('Ses dosyası okunamadı.');
    }
    const arrayBuffer = await response.arrayBuffer();

    const ctx = getTempAudioContext();
    try {
      // Pass arrayBuffer directly to avoid a 2x peak RAM spike from arrayBuffer.slice(0)
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      const bytes = estimateAudioBufferBytes(decoded);
      audioBufferEntries.set(mediaId, {
        buffer: decoded,
        bytes,
        lastUsed: performance.now(),
      });
      audioBufferCache.set(mediaId, decoded);
      evictAudioCacheIfNeeded(mediaId);
      return decoded;
    } catch {
      throw new Error('Bu medya dosyasının sesi çözümlenemedi.');
    } finally {
      ctx.close().catch(() => {});
    }
  })();

  inFlightAudioDecodes.set(mediaId, task);
  try {
    return await task;
  } finally {
    inFlightAudioDecodes.delete(mediaId);
  }
}

/**
 * Decodes media audio strictly for lightweight analysis (beat detection, RMS energy,
 * speech region scanning) as a compact mono Float32Array at a low sample rate (default 22.05 kHz).
 * Never caches uncompressed PCM in audioBufferCache and never alters the original media file.
 */
export async function decodeMediaToMonoAnalysisBuffer(
  mediaUrl: string,
  options?: MonoAnalysisOptions
): Promise<AudioAnalysisBuffer> {
  const targetRate = Math.max(8000, Math.min(24000, Math.round(options?.targetSampleRate ?? 22050)));
  const maxDurationSec = options?.maxDurationSec;

  const response = await fetch(mediaUrl);
  if (!response.ok) {
    throw new Error('Ses dosyası okunamadı.');
  }
  const arrayBuffer = await response.arrayBuffer();

  const ctx = getTempAudioContext(targetRate);
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    const srcRate = decoded.sampleRate || targetRate;
    const totalSrcSamples = decoded.length;
    const clampedSrcSamples =
      maxDurationSec && Number.isFinite(maxDurationSec) && maxDurationSec > 0
        ? Math.min(totalSrcSamples, Math.max(1, Math.floor(maxDurationSec * srcRate)))
        : totalSrcSamples;
    const numChannels = Math.max(1, decoded.numberOfChannels);
    const duration = decoded.duration;

    const channels: Float32Array[] = [];
    for (let c = 0; c < numChannels; c++) {
      channels.push(decoded.getChannelData(c));
    }

    let outRate = srcRate;
    let samples: Float32Array;

    if (srcRate > targetRate * 1.05) {
      outRate = targetRate;
      const ratio = srcRate / outRate;
      const outLen = Math.max(1, Math.floor(clampedSrcSamples / ratio));
      samples = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const sStart = Math.floor(i * ratio);
        const sEnd = Math.min(clampedSrcSamples, Math.max(sStart + 1, Math.floor((i + 1) * ratio)));
        const step = Math.max(1, Math.floor((sEnd - sStart) / 4));
        let acc = 0;
        let cnt = 0;
        for (let s = sStart; s < sEnd; s += step) {
          let v = 0;
          for (let c = 0; c < numChannels; c++) {
            v += channels[c][s];
          }
          acc += v / numChannels;
          cnt++;
        }
        samples[i] = cnt > 0 ? acc / cnt : 0;
      }
    } else {
      samples = new Float32Array(clampedSrcSamples);
      if (numChannels === 1) {
        samples.set(channels[0].subarray(0, clampedSrcSamples));
      } else {
        const inv = 1 / numChannels;
        for (let s = 0; s < clampedSrcSamples; s++) {
          let v = 0;
          for (let c = 0; c < numChannels; c++) {
            v += channels[c][s];
          }
          samples[s] = v * inv;
        }
      }
    }

    return {
      sampleRate: outRate,
      duration,
      length: samples.length,
      numberOfChannels: 1,
      getChannelData: () => samples,
    };
  } catch {
    throw new Error('Bu medya dosyasının sesi analiz için çözümlenemedi.');
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Extracts normalized [0..1] waveform peaks for a trimmed slice of an AudioBuffer.
 */
export function extractWaveformPeaks(
  buffer: AudioBuffer,
  sourceStartSec: number,
  durationSec: number,
  barCount: number
): number[] {
  const safeBars = Math.max(8, Math.min(240, Math.round(barCount)));
  const sr = buffer.sampleRate;
  const totalSamples = buffer.length;
  const startSample = Math.max(0, Math.min(totalSamples - 1, Math.floor(sourceStartSec * sr)));
  const sliceSamples = Math.max(
    1,
    Math.min(totalSamples - startSample, Math.floor(durationSec * sr))
  );
  const channelCount = buffer.numberOfChannels;
  const channels: Float32Array[] = [];
  for (let c = 0; c < channelCount; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const samplesPerBar = Math.max(1, Math.floor(sliceSamples / safeBars));
  const rawPeaks: number[] = new Array(safeBars).fill(0);
  let maxPeak = 0.001;

  for (let i = 0; i < safeBars; i++) {
    const bStart = startSample + i * samplesPerBar;
    const bEnd = Math.min(totalSamples, bStart + samplesPerBar);
    const step = Math.max(1, Math.floor((bEnd - bStart) / 64));
    let peak = 0;
    for (let s = bStart; s < bEnd; s += step) {
      let sampleVal = 0;
      for (let c = 0; c < channels.length; c++) {
        sampleVal += Math.abs(channels[c][s]);
      }
      sampleVal /= channels.length;
      if (sampleVal > peak) peak = sampleVal;
    }
    rawPeaks[i] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  return rawPeaks.map((p) => Math.max(0.06, Math.min(1, p / maxPeak)));
}

/**
 * Computes real RMS voice energy across a trimmed audio range and returns active speech
 * regions (relative to slice start 0..durationSec), skipping silent pauses and breaths.
 */
export function detectSpeechRegions(
  buffer: AudioAnalysisBuffer,
  sourceStartSec: number,
  durationSec: number,
  options?: {
    sensitivity?: number; // 0..1 (higher detects softer speech)
    minSilenceSec?: number;
    minRegionSec?: number;
  }
): SpeechRegion[] {
  const sr = buffer.sampleRate;
  const startSample = Math.max(0, Math.min(buffer.length - 1, Math.floor(sourceStartSec * sr)));
  const sliceLen = Math.max(1, Math.min(buffer.length - startSample, Math.floor(durationSec * sr)));
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const frameSec = 0.02; // 20 ms analysis windows
  const frameSamples = Math.max(1, Math.floor(sr * frameSec));
  const frameCount = Math.max(1, Math.floor(sliceLen / frameSamples));
  const rmsValues = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const fStart = startSample + f * frameSamples;
    const fEnd = Math.min(buffer.length, fStart + frameSamples);
    let sumSq = 0;
    let count = 0;
    for (let s = fStart; s < fEnd; s += 2) {
      let v = 0;
      for (let c = 0; c < channels.length; c++) {
        v += channels[c][s];
      }
      v /= channels.length;
      sumSq += v * v;
      count++;
    }
    rmsValues[f] = count > 0 ? Math.sqrt(sumSq / count) : 0;
  }

  // Adaptive threshold using percentile noise floor and loud speech energy
  const sorted = Array.from(rmsValues).sort((a, b) => a - b);
  const p20 = sorted[Math.floor(sorted.length * 0.2)] ?? 0;
  const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0.05;
  const sensitivity = Math.max(0, Math.min(1, options?.sensitivity ?? 0.55));
  const dynamicFactor = 0.24 - sensitivity * 0.14; // 0.10 .. 0.24
  const threshold = Math.max(0.008, p20 * 1.9, p90 * dynamicFactor);

  const minSilenceSec = options?.minSilenceSec ?? 0.18;
  const minRegionSec = options?.minRegionSec ?? 0.09;

  const rawRegions: SpeechRegion[] = [];
  let inSpeech = false;
  let regStart = 0;

  for (let f = 0; f < frameCount; f++) {
    const loud = rmsValues[f] >= threshold;
    const t = f * frameSec;
    if (loud && !inSpeech) {
      inSpeech = true;
      regStart = t;
    } else if (!loud && inSpeech) {
      inSpeech = false;
      rawRegions.push({ startSec: regStart, endSec: t });
    }
  }
  if (inSpeech) {
    rawRegions.push({ startSec: regStart, endSec: Math.min(durationSec, frameCount * frameSec) });
  }

  if (rawRegions.length === 0) {
    return [{ startSec: 0, endSec: Math.max(0.3, round3(durationSec)) }];
  }

  // Merge micro pauses inside syllables / quick speech
  const merged: SpeechRegion[] = [];
  for (const reg of rawRegions) {
    const prev = merged[merged.length - 1];
    if (prev && reg.startSec - prev.endSec < minSilenceSec) {
      prev.endSec = reg.endSec;
    } else {
      merged.push({ ...reg });
    }
  }

  // Filter out isolated clicks/pops
  const filtered = merged.filter((r) => r.endSec - r.startSec >= minRegionSec);
  const finalList = filtered.length > 0 ? filtered : merged;

  // Add slight natural breathing padding without overlapping adjacent regions
  return finalList.map((reg, idx) => {
    const prevEnd = idx > 0 ? finalList[idx - 1].endSec : 0;
    const nextStart = idx < finalList.length - 1 ? finalList[idx + 1].startSec : durationSec;
    const padBefore = Math.min(0.03, (reg.startSec - prevEnd) * 0.4);
    const padAfter = Math.min(0.04, (nextStart - reg.endSec) * 0.4);
    return {
      startSec: round3(Math.max(0, reg.startSec - padBefore)),
      endSec: round3(Math.min(durationSec, reg.endSec + padAfter)),
    };
  });
}

function estimateWordSpeechWeight(word: string): number {
  const letters = word.replace(/[^\p{L}\p{N}]/gu, '');
  const vowels = (letters.match(/[aeıioöuüAEIİOÖUÜ]/g) || []).length;
  const base = Math.max(1.5, vowels * 1.15 + letters.length * 0.35);
  const pause = /[.!?…]$/.test(word) ? 1.8 : /[,;:]$/.test(word) ? 0.9 : 0;
  return base + pause;
}

/**
 * Distributes pasted text strictly across detected non-silent speech regions so words
 * land on spoken parts rather than silent pauses.
 */
export function alignTextToSpeechRegions(
  rawText: string,
  regions: SpeechRegion[],
  timelineOffsetSec: number,
  options?: {
    clipId?: string;
    maxWordsPerSegment?: number;
  }
): SubtitleSegment[] {
  const tokens = rawText
    .replace(/\r/g, ' ')
    .replace(/\n/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0 || regions.length === 0) return [];

  const maxWordsPerSeg = Math.max(2, Math.min(10, options?.maxWordsPerSegment ?? 6));
  const weights = tokens.map(estimateWordSpeechWeight);
  const totalWordWeight = weights.reduce((a, b) => a + b, 0) || tokens.length;

  const regionSpans = regions.map((r) => Math.max(0.05, r.endSec - r.startSec));
  const totalSpeechSpan = regionSpans.reduce((a, b) => a + b, 0) || 1;

  // Map a cumulative speech-time cursor (0..totalSpeechSpan) onto actual region timestamps
  const speechPosToRealSec = (pos: number): number => {
    const clamped = Math.max(0, Math.min(totalSpeechSpan, pos));
    let acc = 0;
    for (let i = 0; i < regions.length; i++) {
      const span = regionSpans[i];
      if (clamped <= acc + span || i === regions.length - 1) {
        const local = Math.max(0, Math.min(span, clamped - acc));
        return round3(timelineOffsetSec + regions[i].startSec + local);
      }
      acc += span;
    }
    const last = regions[regions.length - 1];
    return round3(timelineOffsetSec + last.endSec);
  };

  const timedWords: SubtitleWord[] = [];
  let cursorWeight = 0;

  for (let i = 0; i < tokens.length; i++) {
    const startSpeechPos = (cursorWeight / totalWordWeight) * totalSpeechSpan;
    cursorWeight += weights[i];
    const endSpeechPos = (cursorWeight / totalWordWeight) * totalSpeechSpan;

    const startSec = speechPosToRealSec(startSpeechPos);
    let endSec = speechPosToRealSec(endSpeechPos);
    if (endSec <= startSec + 0.06) {
      endSec = round3(startSec + 0.08);
    }

    timedWords.push({
      text: tokens[i],
      startSec,
      endSec,
    });
  }

  // Group into readable segments, breaking on long silent gaps (>0.45s), sentence ends, or maxWordsPerSeg
  const segments: SubtitleSegment[] = [];
  let bucket: SubtitleWord[] = [];

  const flushBucket = () => {
    if (bucket.length === 0) return;
    segments.push({
      id: createId('sub'),
      startSec: bucket[0].startSec,
      endSec: Math.max(bucket[0].startSec + 0.2, bucket[bucket.length - 1].endSec),
      words: bucket,
      clipId: options?.clipId,
    });
    bucket = [];
  };

  for (let i = 0; i < timedWords.length; i++) {
    const w = timedWords[i];
    const prev = bucket[bucket.length - 1];
    if (prev && (w.startSec - prev.endSec > 0.45 || bucket.length >= maxWordsPerSeg)) {
      flushBucket();
    }
    bucket.push(w);
    if (/[.!?…]$/.test(w.text) && bucket.length >= 2) {
      flushBucket();
    }
  }
  flushBucket();

  return segments;
}

export interface WavSliceResult {
  blob: Blob;
  /** Sample-exact start time inside the source AudioBuffer (seconds). */
  exactStartSec: number;
  /** Sample-exact duration encoded in the WAV blob (seconds). */
  exactDurationSec: number;
  sampleRate: number;
}

/**
 * Slices an AudioBuffer range into a compact 16 kHz mono 16-bit PCM WAV Blob
 * with exact sample-aligned timing and anti-aliased box-averaging downsampling
 * so Groq Whisper word timestamps stay strictly drift-free across chunks.
 */
export function sliceAudioBufferToWavWithMeta(
  buffer: AudioBuffer,
  sourceStartSec: number,
  durationSec: number,
  targetSampleRate = 16000
): WavSliceResult {
  const srcRate = buffer.sampleRate;
  const startSample = Math.max(0, Math.min(buffer.length - 1, Math.round(sourceStartSec * srcRate)));
  const endSample = Math.max(
    startSample + 1,
    Math.min(buffer.length, Math.round((sourceStartSec + durationSec) * srcRate))
  );
  const sliceSamples = endSample - startSample;

  const exactStartSec = startSample / srcRate;
  const exactDurationSec = sliceSamples / srcRate;

  // Mix down channels to mono
  const mono = new Float32Array(sliceSamples);
  const numChannels = buffer.numberOfChannels;
  for (let c = 0; c < numChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < sliceSamples; i++) {
      mono[i] += ch[startSample + i] / numChannels;
    }
  }

  // Anti-aliased box-average + fractional edge weighting downsample to keep exact duration lock
  const outRate = Math.min(srcRate, targetSampleRate);
  const ratio = srcRate / outRate;
  const outLength = Math.max(1, Math.round(sliceSamples / ratio));
  const pcm16 = new Int16Array(outLength);

  if (ratio <= 1.0001) {
    for (let i = 0; i < outLength; i++) {
      const sample = Math.max(-1, Math.min(1, mono[Math.min(sliceSamples - 1, i)] ?? 0));
      pcm16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
  } else {
    for (let i = 0; i < outLength; i++) {
      const winStart = i * ratio;
      const winEnd = Math.min(sliceSamples, (i + 1) * ratio);
      const firstIdx = Math.floor(winStart);
      const lastIdx = Math.min(sliceSamples - 1, Math.floor(winEnd));
      let acc = 0;
      let weightSum = 0;
      for (let j = firstIdx; j <= lastIdx; j++) {
        const left = Math.max(winStart, j);
        const right = Math.min(winEnd, j + 1);
        const w = Math.max(0, right - left);
        if (w > 0) {
          acc += mono[j] * w;
          weightSum += w;
        }
      }
      const raw = weightSum > 0 ? acc / weightSum : mono[Math.min(sliceSamples - 1, firstIdx)] ?? 0;
      const sample = Math.max(-1, Math.min(1, raw));
      pcm16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
  }

  const dataByteLen = pcm16.byteLength;
  const wavBuffer = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(wavBuffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLen, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, outRate, true);
  view.setUint32(28, outRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLen, true);

  let offset = 44;
  for (let i = 0; i < pcm16.length; i++, offset += 2) {
    view.setInt16(offset, pcm16[i], true);
  }

  return {
    blob: new Blob([wavBuffer], { type: 'audio/wav' }),
    exactStartSec,
    exactDurationSec,
    sampleRate: outRate,
  };
}

/**
 * Slices an AudioBuffer range into a compact 16 kHz mono 16-bit PCM WAV Blob
 * for fast, accurate upload to Groq Whisper (even for long videos or trimmed clips).
 */
export function sliceAudioBufferToWavBlob(
  buffer: AudioBuffer,
  sourceStartSec: number,
  durationSec: number,
  targetSampleRate = 16000
): Blob {
  return sliceAudioBufferToWavWithMeta(buffer, sourceStartSec, durationSec, targetSampleRate).blob;
}
