import { SpeechClip } from '../subtitles/types';

export interface SpeechWindow {
  startSec: number;
  endSec: number;
}

export interface BgMusicGainPoint {
  timeSec: number;
  gain: number;
}

export interface BgMusicEnvelopeOptions {
  durationSec: number;
  baseVolume: number;
  muted?: boolean;
  autoDuck?: boolean;
  fadeInOut?: boolean;
  speechClips: SpeechClip[];
  duckRatio?: number;
}

// Broadcast-calibrated ducking depth & natural attack/release curves
const DEFAULT_DUCK_RATIO = 0.21;
const DUCK_LEAD_SEC = 0.28;
const DUCK_TRAIL_SEC = 0.48;
const WINDOW_MERGE_GAP_SEC = 0.24;
const RAMP_SUBDIVISIONS = 4;

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

/** Smooth cosine S-curve easing for natural musical ducking swells */
function cosineEase(u: number): number {
  const c = clamp01(u);
  return 0.5 - 0.5 * Math.cos(Math.PI * c);
}

/**
 * Merges active (unmuted, audible) speech clip time intervals into sorted non-overlapping windows
 * so background music ducks smoothly throughout spoken sections without pumping between close cuts.
 */
export function mergeSpeechWindows(speechClips: SpeechClip[]): SpeechWindow[] {
  const raw = speechClips
    .filter((c) => !c.muted && c.volume > 0.001 && c.durationSec > 0.02)
    .map((c) => ({
      startSec: Math.max(0, c.timelineStartSec),
      endSec: Math.max(0, c.timelineStartSec + c.durationSec),
    }))
    .filter((w) => w.endSec > w.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  if (raw.length === 0) return [];

  const merged: SpeechWindow[] = [{ ...raw[0] }];
  for (let i = 1; i < raw.length; i++) {
    const cur = raw[i];
    const last = merged[merged.length - 1];
    if (cur.startSec <= last.endSec + WINDOW_MERGE_GAP_SEC) {
      last.endSec = Math.max(last.endSec, cur.endSec);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

function computeFadeFactor(tSec: number, durationSec: number, fadeInOut: boolean): number {
  if (!fadeInOut || durationSec <= 0.2) return 1;
  const fadeInSec = Math.min(1.4, durationSec * 0.18);
  const fadeOutSec = Math.min(1.8, durationSec * 0.22);

  let fIn = 1;
  if (fadeInSec > 0.05 && tSec < fadeInSec) {
    fIn = cosineEase(tSec / fadeInSec);
  }

  let fOut = 1;
  const outStart = durationSec - fadeOutSec;
  if (fadeOutSec > 0.05 && tSec > outStart) {
    fOut = cosineEase((durationSec - tSec) / fadeOutSec);
  }

  return Math.min(fIn, fOut);
}

function computeDuckFactor(
  tSec: number,
  windows: SpeechWindow[],
  autoDuck: boolean,
  duckRatio: number
): number {
  if (!autoDuck || windows.length === 0) return 1;

  let factor = 1;
  for (const w of windows) {
    const rampStart = Math.max(0, w.startSec - DUCK_LEAD_SEC);
    const rampEnd = w.endSec + DUCK_TRAIL_SEC;

    if (tSec <= rampStart || tSec >= rampEnd) continue;

    if (tSec >= w.startSec && tSec <= w.endSec) {
      factor = Math.min(factor, duckRatio);
    } else if (tSec < w.startSec) {
      const span = Math.max(0.01, w.startSec - rampStart);
      const u = cosineEase((tSec - rampStart) / span);
      factor = Math.min(factor, 1 - (1 - duckRatio) * u);
    } else {
      const span = Math.max(0.01, rampEnd - w.endSec);
      const u = cosineEase((tSec - w.endSec) / span);
      factor = Math.min(factor, duckRatio + (1 - duckRatio) * u);
    }
  }
  return clamp01(factor);
}

/**
 * Evaluates the exact background music gain at any timeline instant `tSec`.
 */
export function evaluateBgMusicGainAtTime(
  tSec: number,
  options: BgMusicEnvelopeOptions
): number {
  if (options.muted || options.baseVolume <= 0.001 || options.durationSec <= 0) {
    return 0;
  }
  const safeVol = clamp01(options.baseVolume);
  const windows = mergeSpeechWindows(options.speechClips);
  const duckRatio = options.duckRatio ?? DEFAULT_DUCK_RATIO;
  const fade = computeFadeFactor(tSec, options.durationSec, options.fadeInOut !== false);
  const duck = computeDuckFactor(tSec, windows, options.autoDuck !== false, duckRatio);
  return Math.round(safeVol * fade * duck * 10000) / 10000;
}

/**
 * Generates deterministic smooth cosine-eased breakpoints covering fade-in, auto-ducking
 * speech transitions, and fade-out. Used identically by live Web Audio playback and offline export.
 */
export function computeBgMusicEnvelopePoints(
  options: BgMusicEnvelopeOptions,
  fromTimelineSec = 0
): BgMusicGainPoint[] {
  const dur = Math.max(0, options.durationSec);
  const startT = Math.max(0, Math.min(dur, fromTimelineSec));

  if (options.muted || options.baseVolume <= 0.001 || dur <= 0.01 || startT >= dur) {
    return [{ timeSec: startT, gain: 0 }];
  }

  const safeVol = clamp01(options.baseVolume);
  const fadeInOut = options.fadeInOut !== false;
  const autoDuck = options.autoDuck !== false;
  const duckRatio = options.duckRatio ?? DEFAULT_DUCK_RATIO;
  const windows = mergeSpeechWindows(options.speechClips);

  const times = new Set<number>([round3(startT), round3(dur)]);

  if (fadeInOut) {
    const fadeInSec = Math.min(1.4, dur * 0.18);
    const fadeOutSec = Math.min(1.8, dur * 0.22);
    for (let s = 1; s <= RAMP_SUBDIVISIONS; s++) {
      const fi = (fadeInSec * s) / RAMP_SUBDIVISIONS;
      if (fi > startT && fi < dur) times.add(round3(fi));
      const fo = dur - fadeOutSec + (fadeOutSec * (RAMP_SUBDIVISIONS - s)) / RAMP_SUBDIVISIONS;
      if (fo > startT && fo < dur) times.add(round3(fo));
    }
  }

  if (autoDuck) {
    for (const w of windows) {
      const rampStart = Math.max(0, w.startSec - DUCK_LEAD_SEC);
      const rampEnd = w.endSec + DUCK_TRAIL_SEC;
      // Add smooth subdivided cosine curve points on lead attack and trail release
      for (let s = 0; s <= RAMP_SUBDIVISIONS; s++) {
        const atk = rampStart + ((w.startSec - rampStart) * s) / RAMP_SUBDIVISIONS;
        if (atk > startT && atk < dur) times.add(round3(atk));
        const rel = w.endSec + ((rampEnd - w.endSec) * s) / RAMP_SUBDIVISIONS;
        if (rel > startT && rel < dur) times.add(round3(rel));
      }
    }
  }

  const sorted = Array.from(times).sort((a, b) => a - b);
  return sorted.map((t) => ({
    timeSec: t,
    gain:
      Math.round(
        safeVol *
          computeFadeFactor(t, dur, fadeInOut) *
          computeDuckFactor(t, windows, autoDuck, duckRatio) *
          10000
      ) / 10000,
  }));
}

/**
 * Applies the smooth S-curve gain breakpoints onto a Web Audio / OfflineAudioContext GainParam.
 */
export function applyBgMusicEnvelopeToGain(
  gainParam: AudioParam,
  ctxStartTime: number,
  fromTimelineSec: number,
  options: BgMusicEnvelopeOptions
): void {
  const points = computeBgMusicEnvelopePoints(options, fromTimelineSec);
  if (points.length === 0) return;

  gainParam.cancelScheduledValues(ctxStartTime);
  gainParam.setValueAtTime(points[0].gain, ctxStartTime);

  for (let i = 1; i < points.length; i++) {
    const offset = Math.max(0, points[i].timeSec - fromTimelineSec);
    gainParam.linearRampToValueAtTime(points[i].gain, ctxStartTime + offset);
  }
}
