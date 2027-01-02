/**
 * Lightweight, 100% on-device speaker verification ("Ses İzi — Sadece Beni Tanı").
 * Extracts a compact pitch + 12-band spectral energy + ZCR acoustic vector with
 * zero cloud API calls and low memory overhead for 2 GB RAM devices.
 */

export interface VoicePrintProfile {
  vector: number[];
  sampleCount: number;
  createdAt: number;
  updatedAt: number;
}

const PROFILE_STORAGE_KEY = 'pedro_voice_print_profile_v1';
const ENABLED_STORAGE_KEY = 'pedro_voice_print_enabled_v1';
const DEFAULT_MATCH_THRESHOLD = 0.72;

// 12 log-spaced voice frequency bands covering 110 Hz – 4200 Hz
const BAND_FREQS_HZ = [110, 155, 215, 295, 405, 560, 770, 1060, 1460, 2020, 2800, 3900];

export function loadVoicePrintProfile(): VoicePrintProfile | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as VoicePrintProfile).vector) &&
      (parsed as VoicePrintProfile).vector.length >= 14
    ) {
      return parsed as VoicePrintProfile;
    }
    return null;
  } catch {
    return null;
  }
}

export function isVoicePrintEnabled(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(ENABLED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setVoicePrintEnabled(enabled: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export function resetVoicePrintProfile(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(PROFILE_STORAGE_KEY);
    window.localStorage.setItem(ENABLED_STORAGE_KEY, 'false');
  } catch {
    // Ignore storage errors
  }
}

function goertzelPower(samples: Float32Array, start: number, len: number, freq: number, sr: number): number {
  const omega = (2 * Math.PI * freq) / sr;
  const coeff = 2 * Math.cos(omega);
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < len; i += 1) {
    const s = samples[start + i];
    // Simple Hann window keeps spectral leakage minimal
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, len - 1));
    q0 = coeff * q1 - q2 + s * w;
    q2 = q1;
    q1 = q0;
  }
  const power = q1 * q1 + q2 * q2 - q1 * q2 * coeff;
  return Math.max(0, power) / Math.max(1, len * len);
}

function estimatePitchHz(samples: Float32Array, start: number, len: number, sr: number): number {
  const minLag = Math.max(16, Math.floor(sr / 340));
  const maxLag = Math.min(Math.floor(len * 0.5), Math.floor(sr / 75));
  if (maxLag <= minLag) return 0;

  let bestLag = 0;
  let bestCorr = 0;
  let zeroLagEnergy = 0;
  for (let i = 0; i < len - maxLag; i += 2) {
    const v = samples[start + i];
    zeroLagEnergy += v * v;
  }
  if (zeroLagEnergy < 1e-5) return 0;

  for (let lag = minLag; lag <= maxLag; lag += 2) {
    let corr = 0;
    for (let i = 0; i < len - maxLag; i += 2) {
      corr += samples[start + i] * samples[start + i + lag];
    }
    const normCorr = corr / zeroLagEnergy;
    if (normCorr > bestCorr) {
      bestCorr = normCorr;
      bestLag = lag;
    }
  }

  return bestCorr > 0.25 && bestLag > 0 ? sr / bestLag : 0;
}

/**
 * Extracts a normalized 15-element voice fingerprint vector:
 * [0..11] 12 log-spaced spectral band ratios, [12] normalized F0 pitch,
 * [13] spectral centroid ratio, [14] zero-crossing rate.
 */
export function extractVoiceFeatureVector(
  samples: Float32Array,
  sampleRate: number
): { vector: number[]; voicedFrames: number } {
  const frameLen = Math.min(1024, Math.max(256, Math.floor(sampleRate * 0.032)));
  const hop = Math.floor(frameLen / 2);
  const bandAccum = new Array<number>(BAND_FREQS_HZ.length).fill(0);
  let pitchSum = 0;
  let pitchCount = 0;
  let zcrSum = 0;
  let voicedFrames = 0;

  for (let start = 0; start + frameLen <= samples.length; start += hop) {
    let energy = 0;
    let zc = 0;
    for (let i = 0; i < frameLen; i += 1) {
      const v = samples[start + i];
      energy += v * v;
      if (i > 0) {
        const prev = samples[start + i - 1];
        if ((v >= 0 && prev < 0) || (v < 0 && prev >= 0)) zc += 1;
      }
    }
    const rms = Math.sqrt(energy / frameLen);
    if (rms < 0.015) continue; // Ignore silent frames

    voicedFrames += 1;
    zcrSum += zc / frameLen;

    for (let b = 0; b < BAND_FREQS_HZ.length; b += 1) {
      bandAccum[b] += Math.sqrt(goertzelPower(samples, start, frameLen, BAND_FREQS_HZ[b], sampleRate));
    }

    const f0 = estimatePitchHz(samples, start, frameLen, sampleRate);
    if (f0 > 0) {
      pitchSum += f0;
      pitchCount += 1;
    }
  }

  if (voicedFrames === 0) {
    return { vector: new Array<number>(BAND_FREQS_HZ.length + 3).fill(0), voicedFrames: 0 };
  }

  const totalBand = bandAccum.reduce((acc, v) => acc + v, 0) || 1e-6;
  const bandRatios = bandAccum.map((v) => v / totalBand);

  let weightedFreq = 0;
  for (let b = 0; b < BAND_FREQS_HZ.length; b += 1) {
    weightedFreq += bandRatios[b] * BAND_FREQS_HZ[b];
  }
  const centroidNorm = Math.min(1, weightedFreq / 3900);
  const meanPitch = pitchCount > 0 ? pitchSum / pitchCount : 0;
  const pitchNorm = meanPitch > 0 ? Math.min(1, Math.max(0, (meanPitch - 60) / 300)) : 0.35;
  const zcrNorm = Math.min(1, (zcrSum / voicedFrames) * 2.5);

  return {
    vector: [...bandRatios, pitchNorm, centroidNorm, zcrNorm],
    voicedFrames,
  };
}

export function saveVoicePrintProfileFromSamples(samples: number[][]): VoicePrintProfile | null {
  const valid = samples.filter((v) => Array.isArray(v) && v.length >= 14);
  if (valid.length === 0) return null;
  const dim = valid[0].length;
  const avg = new Array<number>(dim).fill(0);
  for (const vec of valid) {
    for (let i = 0; i < dim; i += 1) {
      avg[i] += vec[i] || 0;
    }
  }
  for (let i = 0; i < dim; i += 1) {
    avg[i] /= valid.length;
  }
  const now = Date.now();
  const profile: VoicePrintProfile = {
    vector: avg,
    sampleCount: valid.length,
    createdAt: now,
    updatedAt: now,
  };
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
      window.localStorage.setItem(ENABLED_STORAGE_KEY, 'true');
    } catch {
      // Ignore storage errors
    }
  }
  return profile;
}

export function computeVoiceSimilarity(sampleVec: number[], profileVec: number[]): number {
  const len = Math.min(sampleVec.length, profileVec.length);
  if (len < 14) return 0;

  // Spectral cosine similarity on 12 frequency bands
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < 12; i += 1) {
    const a = sampleVec[i] || 0;
    const b = profileVec[i] || 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const spectralSim = normA > 0 && normB > 0 ? dot / Math.sqrt(normA * normB) : 0;

  // Pitch, centroid, ZCR closeness
  const pitchDiff = Math.abs((sampleVec[12] || 0) - (profileVec[12] || 0));
  const centroidDiff = Math.abs((sampleVec[13] || 0) - (profileVec[13] || 0));
  const zcrDiff = Math.abs((sampleVec[14] || 0) - (profileVec[14] || 0));

  const pitchSim = Math.max(0, 1 - pitchDiff * 2.2);
  const timbreSim = Math.max(0, 1 - (centroidDiff * 1.8 + zcrDiff * 1.4) * 0.5);

  return Math.max(0, Math.min(1, spectralSim * 0.58 + pitchSim * 0.27 + timbreSim * 0.15));
}

export async function recordVoiceSample(durationMs = 1500): Promise<{
  ok: boolean;
  vector?: number[];
  voicedFrames?: number;
  error?: string;
}> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    !navigator.mediaDevices.getUserMedia
  ) {
    return { ok: false, error: 'Mikrofon erişimi desteklenmiyor.' };
  }

  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    const chunks: Float32Array[] = [];
    processor.onaudioprocess = (ev: AudioProcessingEvent) => {
      chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, durationMs);
    });

    processor.onaudioprocess = null;
    processor.disconnect();
    source.disconnect();
    silentGain.disconnect();

    const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    const { vector, voicedFrames } = extractVoiceFeatureVector(merged, ctx.sampleRate);
    if (voicedFrames < 3) {
      return {
        ok: false,
        voicedFrames,
        error: 'Ses algılanamadı; lütfen mikrofona daha yakın konuşun.',
      };
    }

    return { ok: true, vector, voicedFrames };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Ses örneği kaydedilemedi.',
    };
  } finally {
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
    }
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }
}

export async function verifySpeakerWithLiveSample(
  durationMs = 1150,
  threshold = DEFAULT_MATCH_THRESHOLD
): Promise<{
  checked: boolean;
  allowed: boolean;
  score: number;
  reason?: string;
}> {
  if (!isVoicePrintEnabled()) {
    return { checked: false, allowed: true, score: 1 };
  }
  const profile = loadVoicePrintProfile();
  if (!profile) {
    return { checked: false, allowed: true, score: 1 };
  }

  const sample = await recordVoiceSample(durationMs);
  if (!sample.ok || !sample.vector) {
    return {
      checked: true,
      allowed: false,
      score: 0,
      reason: sample.error || 'Ses doğrulanamadı.',
    };
  }

  const score = computeVoiceSimilarity(sample.vector, profile.vector);
  return {
    checked: true,
    allowed: score >= threshold,
    score,
    reason: score >= threshold ? undefined : 'Yabancı Ses Yok Sayıldı',
  };
}
