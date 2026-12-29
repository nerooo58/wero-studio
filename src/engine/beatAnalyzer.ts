import { AudioAnalysisBuffer } from '../subtitles/audioAnalysis';
import { SubtitleSegment } from '../subtitles/types';
import { SpeechClip } from '../subtitles/types';
import { Scene } from '../types';

export interface AudioBeatMap {
  bpm: number;
  beatsSec: number[];
  strongBeatsSec: number[];
  durationSec: number;
  analyzedAt: number;
}

const MAX_STORED_BEATS = 360;
const MAX_STORED_STRONG_BEATS = 180;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Lightweight, 0-API, tablet-RAM-friendly audio onset & beat detector.
 * Processes mono-mixed 40ms frames in a single pass with low-band / spectral-flux emphasis.
 */
export function analyzeAudioBeats(buffer: AudioAnalysisBuffer): AudioBeatMap {
  const sr = Math.max(8000, buffer.sampleRate || 44100);
  const totalSamples = buffer.length;
  const durationSec = Math.max(0.1, totalSamples / sr);

  const frameSec = 0.04; // 25 Hz resolution (1500 frames per minute)
  const frameSamples = Math.max(128, Math.floor(sr * frameSec));
  const frameCount = Math.floor(totalSamples / frameSamples);

  if (frameCount < 8) {
    return {
      bpm: 120,
      beatsSec: [],
      strongBeatsSec: [],
      durationSec: round3(durationSec),
      analyzedAt: Date.now(),
    };
  }

  const numChannels = Math.max(1, buffer.numberOfChannels);
  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  // Compute frame RMS energy and low-pass smoothed energy (emphasizes kick/bass transients)
  const energies = new Float32Array(frameCount);
  const lowEnergies = new Float32Array(frameCount);
  const step = Math.max(1, Math.floor(frameSamples / 96));

  for (let f = 0; f < frameCount; f++) {
    const start = f * frameSamples;
    const end = Math.min(totalSamples, start + frameSamples);
    let sumSq = 0;
    let lowSumSq = 0;
    let lp = 0;
    let count = 0;
    for (let s = start; s < end; s += step) {
      let v = 0;
      for (let c = 0; c < numChannels; c++) {
        v += channels[c][s];
      }
      v /= numChannels;
      lp = lp * 0.72 + v * 0.28;
      sumSq += v * v;
      lowSumSq += lp * lp;
      count++;
    }
    energies[f] = count > 0 ? Math.sqrt(sumSq / count) : 0;
    lowEnergies[f] = count > 0 ? Math.sqrt(lowSumSq / count) : 0;
  }

  // Half-wave rectified onset flux combining full energy + bass energy
  const flux = new Float32Array(frameCount);
  for (let f = 1; f < frameCount; f++) {
    const dfFull = Math.max(0, energies[f] - energies[f - 1]);
    const dfLow = Math.max(0, lowEnergies[f] - lowEnergies[f - 1]);
    flux[f] = dfFull * 0.65 + dfLow * 0.95 + Math.max(0, energies[f] - 0.02) * 0.15;
  }

  // Adaptive threshold over +-12-frame neighborhood (~ +-0.48s)
  const radius = 12;
  const beatsRaw: Array<{ timeSec: number; strength: number }> = [];
  const minPeakSpacingSec = 0.28;
  let lastPeakTime = -1;

  for (let f = 2; f < frameCount - 2; f++) {
    const cur = flux[f];
    if (cur <= 0.005) continue;
    // Strict local peak check across 5-frame window
    if (cur < flux[f - 1] || cur < flux[f + 1] || cur < flux[f - 2] * 0.98 || cur < flux[f + 2] * 0.98) {
      continue;
    }

    const winStart = Math.max(0, f - radius);
    const winEnd = Math.min(frameCount - 1, f + radius);
    let localSum = 0;
    let winLen = 0;
    for (let j = winStart; j <= winEnd; j++) {
      localSum += flux[j];
      winLen++;
    }
    const localAvg = winLen > 0 ? localSum / winLen : 0;
    if (cur < Math.max(0.012, localAvg * 1.42)) continue;

    const tSec = round3(f * frameSec);
    if (lastPeakTime >= 0 && tSec - lastPeakTime < minPeakSpacingSec) {
      // Replace previous peak if this one is significantly stronger
      const prev = beatsRaw[beatsRaw.length - 1];
      if (prev && cur > prev.strength * 1.15) {
        beatsRaw[beatsRaw.length - 1] = { timeSec: tSec, strength: cur };
        lastPeakTime = tSec;
      }
      continue;
    }

    beatsRaw.push({ timeSec: tSec, strength: cur });
    lastPeakTime = tSec;
  }

  // Estimate dominant BPM via IOI histogram (60..190 BPM)
  const bpm = estimateDominantBpm(beatsRaw.map((b) => b.timeSec));

  // Separate strong structural beats (top ~50% energy peaks well-spaced >= 0.45s)
  const strengths = beatsRaw.map((b) => b.strength).sort((a, b) => a - b);
  const medianStrength = strengths[Math.floor(strengths.length * 0.5)] ?? 0;
  const strongBeats: number[] = [];
  let lastStrong = -1;
  for (const b of beatsRaw) {
    if (b.strength >= medianStrength * 1.05 && (lastStrong < 0 || b.timeSec - lastStrong >= 0.45)) {
      strongBeats.push(b.timeSec);
      lastStrong = b.timeSec;
    }
  }

  return {
    bpm,
    beatsSec: beatsRaw.map((b) => b.timeSec).slice(0, MAX_STORED_BEATS),
    strongBeatsSec: (strongBeats.length > 0 ? strongBeats : beatsRaw.map((b) => b.timeSec)).slice(
      0,
      MAX_STORED_STRONG_BEATS
    ),
    durationSec: round3(durationSec),
    analyzedAt: Date.now(),
  };
}

function estimateDominantBpm(beatsSec: number[]): number {
  if (beatsSec.length < 4) return 120;
  const bins = new Float32Array(201); // 0..200 BPM
  for (let i = 0; i < beatsSec.length; i++) {
    for (let j = i + 1; j < Math.min(beatsSec.length, i + 5); j++) {
      const dt = beatsSec[j] - beatsSec[i];
      if (dt < 0.3 || dt > 1.25) continue;
      let candidate = 60 / dt;
      while (candidate < 72) candidate *= 2;
      while (candidate > 176) candidate /= 2;
      const idx = Math.round(candidate);
      if (idx >= 60 && idx <= 190) {
        bins[idx] += 1;
        if (idx - 1 >= 60) bins[idx - 1] += 0.5;
        if (idx + 1 <= 190) bins[idx + 1] += 0.5;
      }
    }
  }
  let bestBpm = 120;
  let bestScore = -1;
  for (let b = 65; b <= 180; b++) {
    if (bins[b] > bestScore) {
      bestScore = bins[b];
      bestBpm = b;
    }
  }
  return bestBpm;
}

function findNearestBeatTime(
  targetSec: number,
  beatMap: AudioBeatMap,
  musicDurSec: number,
  maxDistSec: number,
  loopMusic: boolean
): number | null {
  if (musicDurSec <= 0.2) return null;
  const pool = beatMap.strongBeatsSec.length >= 4 ? beatMap.strongBeatsSec : beatMap.beatsSec;
  if (pool.length === 0) return null;

  const loopCount = loopMusic ? Math.floor(Math.max(0, targetSec) / musicDurSec) : 0;
  let bestBeat: number | null = null;
  let bestDist = maxDistSec;

  for (let k = Math.max(0, loopCount - 1); k <= loopCount + 1; k++) {
    const baseOffset = k * musicDurSec;
    for (const b of pool) {
      const absB = baseOffset + b;
      const d = Math.abs(absB - targetSec);
      if (d < bestDist) {
        bestDist = d;
        bestBeat = absB;
      }
    }
  }
  return bestBeat !== null ? round2(bestBeat) : null;
}

function isCutSafeAgainstSpeech(
  cutTimeSec: number,
  speechClips: SpeechClip[],
  subtitles: SubtitleSegment[],
  originalCutSec?: number
): boolean {
  const padWord = 0.045;
  const hasOrigin = typeof originalCutSec === 'number' && Number.isFinite(originalCutSec);
  const shiftMin = hasOrigin ? Math.min(originalCutSec!, cutTimeSec) : cutTimeSec;
  const shiftMax = hasOrigin ? Math.max(originalCutSec!, cutTimeSec) : cutTimeSec;
  const shiftedEnough = hasOrigin && Math.abs(cutTimeSec - originalCutSec!) > 0.005;

  for (const seg of subtitles) {
    if (Array.isArray(seg.words) && seg.words.length > 0) {
      for (const w of seg.words) {
        if (cutTimeSec > w.startSec - padWord && cutTimeSec < w.endSec + padWord) {
          return false;
        }
        // Reject beat snaps that jump across a spoken word from originalCutSec
        if (shiftedEnough && w.endSec > shiftMin + 0.015 && w.startSec < shiftMax - 0.015) {
          return false;
        }
      }
      // Reject snaps landing mid-sentence inside a continuous spoken segment
      if (cutTimeSec > seg.startSec + 0.06 && cutTimeSec < seg.endSec - 0.06) {
        const atWordPause = seg.words.some(
          (w, wi) =>
            wi < seg.words.length - 1 &&
            seg.words[wi + 1].startSec - w.endSec >= 0.22 &&
            cutTimeSec >= w.endSec &&
            cutTimeSec <= seg.words[wi + 1].startSec
        );
        if (!atWordPause) return false;
      }
    } else if (cutTimeSec > seg.startSec + 0.05 && cutTimeSec < seg.endSec - 0.05) {
      return false;
    }

    // Do not jump across a subtitle segment boundary
    if (
      shiftedEnough &&
      ((seg.startSec > shiftMin + 0.02 && seg.startSec < shiftMax - 0.02) ||
        (seg.endSec > shiftMin + 0.02 && seg.endSec < shiftMax - 0.02))
    ) {
      return false;
    }
  }

  // Also avoid landing just inside a speech clip onset/offset margin (< 0.14s inside a clip edge)
  for (const c of speechClips) {
    if (c.muted || c.volume <= 0.001) continue;
    const cs = c.timelineStartSec;
    const ce = cs + c.durationSec;
    if ((cutTimeSec > cs + 0.01 && cutTimeSec < cs + 0.14) || (cutTimeSec > ce - 0.14 && cutTimeSec < ce - 0.01)) {
      return false;
    }
  }

  return true;
}

export interface BeatSnapResult {
  scenes: Scene[];
  snappedCutsCount: number;
}

/**
 * Gently snaps scene cut boundaries to nearby strong background-music beats
 * WITHOUT splitting spoken words, WITHOUT crossing speech boundaries,
 * WITHOUT touching subtitle relStartSec/relEndSec locks,
 * and preserving valid timeline durations ([2s..30s]).
 */
export function snapScenesToMusicBeats(params: {
  scenes: Scene[];
  beatMap: AudioBeatMap | null | undefined;
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
  loopMusic?: boolean;
  maxShiftPerCutSec?: number;
}): BeatSnapResult {
  const { scenes, beatMap, speechClips = [], subtitles = [], loopMusic = true } = params;
  if (!beatMap || scenes.length < 2) {
    return { scenes, snappedCutsCount: 0 };
  }

  const hasSpeechContext =
    speechClips.some((c) => !c.muted && c.volume > 0.001) || subtitles.length > 0;
  // Tighter tolerance when speech/subtitles exist so speech phrasing boundaries stay intact
  const maxShift = hasSpeechContext
    ? Math.max(0.08, Math.min(0.18, params.maxShiftPerCutSec ?? 0.16))
    : Math.max(0.15, Math.min(0.65, params.maxShiftPerCutSec ?? 0.38));

  const working = scenes.map((s) => ({
    ...s,
    duration: Math.max(2, Math.min(30, Number(s.duration) || 4)),
  }));

  let runningStart = 0;
  let snappedCutsCount = 0;

  for (let i = 0; i < working.length - 1; i++) {
    const cur = working[i];
    const next = working[i + 1];
    const curCut = runningStart + cur.duration;

    const nearestBeat = findNearestBeatTime(
      curCut,
      beatMap,
      beatMap.durationSec,
      maxShift,
      loopMusic
    );

    if (nearestBeat !== null && Math.abs(nearestBeat - curCut) >= 0.05) {
      const delta = round2(nearestBeat - curCut);
      const nextCurDur = round2(cur.duration + delta);
      const nextNextDur = round2(next.duration - delta);

      const minCur = Math.max(2, cur.duration * 0.78);
      const minNext = Math.max(2, next.duration * 0.78);

      if (
        nextCurDur >= minCur &&
        nextCurDur <= 30 &&
        nextNextDur >= minNext &&
        nextNextDur <= 30 &&
        isCutSafeAgainstSpeech(nearestBeat, speechClips, subtitles, curCut)
      ) {
        cur.duration = nextCurDur;
        next.duration = nextNextDur;
        snappedCutsCount += 1;
      }
    }

    runningStart += cur.duration;
  }

  return {
    scenes: snappedCutsCount > 0 ? working : scenes,
    snappedCutsCount,
  };
}
