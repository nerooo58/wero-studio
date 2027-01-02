import { MusicDropWindow, SceneTiming, SfxEvent, SfxType } from '../types';
import { SceneEvidenceGraph } from '../aiDirector/types';
import { SpeechClip } from '../subtitles/types';

export const SFX_TYPES: readonly SfxType[] = ['whoosh', 'pop', 'click', 'impact'] as const;

export const SFX_MIN_GAP_SEC = 1.2;
export const SFX_SPEECH_GAIN_MIN_DB = -24;
export const SFX_SPEECH_GAIN_MAX_DB = -18;

export const BG_MUSIC_SPEECH_TARGET_DB = -22;
export const BG_MUSIC_SPEECH_MIN_DB = -25;
export const BG_MUSIC_SPEECH_MAX_DB = -20;
export const BG_MUSIC_AUTO_BASE_VOLUME = 0.22;

export const MUSIC_DROP_MIN_INTERVAL_SEC = 45;
export const MUSIC_DROP_MIN_DURATION_SEC = 1.0;
export const MUSIC_DROP_MAX_DURATION_SEC = 1.8;

export function dbToLinear(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 0.00001) return -100;
  return 20 * Math.log10(linear);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

/** Deterministic lightweight PRNG (xorshift32) for zero-allocation repeatable SFX synthesis. */
function createSeededNoise(seedInit: number): () => number {
  let state = seedInit >>> 0;
  if (state === 0) state = 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0xffffffff) * 2 - 1;
  };
}

/**
 * Generates pure offline, royalty-free synthesized mono PCM waveforms for the 4 core SFX types.
 * Zero network calls, zero external files, normalized to ~0.92 peak amplitude.
 */
export function synthesizeSfxPcmSamples(type: SfxType, sampleRate = 44100): Float32Array {
  const sr = Math.max(8000, Math.min(96000, Math.round(sampleRate)));

  if (type === 'whoosh') {
    const durSec = 0.3;
    const len = Math.max(1, Math.round(sr * durSec));
    const out = new Float32Array(len);
    const rand = createSeededNoise(0x57484f4f);
    let lp1 = 0;
    let lp2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // Smooth swell and tail envelope
      const env = Math.sin(Math.PI * Math.pow(t, 0.72)) * Math.pow(1 - t, 0.45);
      // Sweeping cutoff for airy transition feel
      const cutoff = 0.04 + 0.32 * Math.sin(Math.PI * t);
      const n = rand();
      lp1 += cutoff * (n - lp1);
      lp2 += cutoff * 0.65 * (lp1 - lp2);
      const band = lp1 - lp2 * 0.78;
      out[i] = band * env * 2.2;
    }
    return normalizePeak(out, 0.92);
  }

  if (type === 'pop') {
    const durSec = 0.11;
    const len = Math.max(1, Math.round(sr * durSec));
    const out = new Float32Array(len);
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.min(1, t / 0.06) * Math.exp(-t * 6.2);
      const freq = 440 - 290 * Math.pow(t, 0.55);
      phase += (2 * Math.PI * freq) / sr;
      out[i] = Math.sin(phase) * env;
    }
    return normalizePeak(out, 0.92);
  }

  if (type === 'click') {
    const durSec = 0.045;
    const len = Math.max(1, Math.round(sr * durSec));
    const out = new Float32Array(len);
    const rand = createSeededNoise(0x434c4943);
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.min(1, t / 0.03) * Math.exp(-t * 11.5);
      const freq = 1950 - 750 * t;
      phase += (2 * Math.PI * freq) / sr;
      out[i] = (Math.sin(phase) * 0.78 + rand() * 0.22) * env;
    }
    return normalizePeak(out, 0.92);
  }

  // impact
  const durSec = 0.42;
  const len = Math.max(1, Math.round(sr * durSec));
  const out = new Float32Array(len);
  const rand = createSeededNoise(0x494d5041);
  let phase = 0;
  let thumpLp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / len;
    const subEnv = Math.min(1, t / 0.018) * Math.exp(-t * 4.8);
    const freq = 128 * Math.exp(-t * 3.1) + 34;
    phase += (2 * Math.PI * freq) / sr;
    const noiseEnv = Math.exp(-t * 16.0);
    thumpLp += 0.14 * (rand() - thumpLp);
    out[i] = Math.sin(phase) * subEnv * 0.85 + thumpLp * noiseEnv * 1.4;
  }
  return normalizePeak(out, 0.92);
}

function normalizePeak(samples: Float32Array, targetPeak: number): Float32Array {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs < 0.0001) return samples;
  const scale = targetPeak / maxAbs;
  for (let i = 0; i < samples.length; i++) {
    samples[i] = clamp(samples[i] * scale, -1, 1);
  }
  return samples;
}

function isSpeechActiveAtTime(tSec: number, speechClips: SpeechClip[]): boolean {
  for (const clip of speechClips) {
    if (clip.muted || clip.volume <= 0.001 || clip.durationSec <= 0.02) continue;
    const start = Math.max(0, clip.timelineStartSec - 0.12);
    const end = clip.timelineStartSec + clip.durationSec + 0.12;
    if (tSec >= start && tSec <= end) return true;
  }
  return false;
}

const DRAMA_KEYWORDS_RE =
  /\b(hata|kriz|krizi|çöküş|felaket|büyük|sürpriz|komik|troll|şok|dikkat|engel|yok oluş|dönüm|patla|patladı|kırıl|kırıldı|kaybet|kaybettik|mistake|fail|disaster|shock|twist|warning|danger|crash|climax|big reveal)\b/i;

function isDramaticMoment(text: string): boolean {
  return DRAMA_KEYWORDS_RE.test(text);
}

function getGainDbForEvent(type: SfxType, speechActive: boolean): number {
  if (speechActive) {
    switch (type) {
      case 'impact':
        return -19;
      case 'pop':
        return -21;
      case 'whoosh':
        return -22;
      case 'click':
        return -23;
    }
  }
  switch (type) {
    case 'impact':
      return -18;
    case 'pop':
      return -18;
    case 'whoosh':
      return -19;
    case 'click':
      return -20;
  }
}

export interface GenerateSfxEventsParams {
  timings: SceneTiming[];
  speechClips?: SpeechClip[];
  evidenceGraph?: Pick<SceneEvidenceGraph, 'nodes'>;
  sfxEnabled?: boolean;
}

/**
 * Generates balanced, anti-spam timeline SFX events strictly adhering to:
 * - Max 1 SFX per integer second
 * - Minimum 1.2s gap between consecutive SFX
 * - Speech-active gain strictly within [-24 dB, -18 dB]
 */
export function generateTimelineSfxEvents(params: GenerateSfxEventsParams): SfxEvent[] {
  if (params.sfxEnabled === false) return [];
  const timings = params.timings;
  if (!timings || timings.length === 0) return [];

  const speechClips = params.speechClips ?? [];
  const evidenceNodes = params.evidenceGraph?.nodes ?? [];
  const candidates: Array<{ type: SfxType; startSec: number; priority: number }> = [];

  for (let i = 0; i < timings.length; i++) {
    const t = timings[i];
    const scene = t.scene;
    const dur = Math.max(0, t.end - t.start);
    if (dur < 0.2) continue;

    const evidence = evidenceNodes.find((n) => n.sceneId === scene.id) ?? evidenceNodes[i];
    const combinedText = `${scene.title ?? ''} ${scene.subtitle ?? ''}`;
    const isClimax =
      evidence?.visualRole === 'climax' ||
      (i > 0 && i < timings.length - 1 && isDramaticMoment(combinedText));

    if (i === 0) {
      // Opening hook impact
      candidates.push({ type: 'impact', startSec: Math.max(0.04, t.start + 0.04), priority: 100 });
      continue;
    }

    if (isClimax) {
      candidates.push({ type: 'impact', startSec: t.start + 0.05, priority: 95 });
    } else if (i === timings.length - 1 && scene.type === 'cta') {
      candidates.push({ type: 'impact', startSec: t.start + 0.05, priority: 90 });
    } else if (scene.transition && scene.transition !== 'none') {
      candidates.push({ type: 'whoosh', startSec: t.start + 0.02, priority: 75 });
    } else if (scene.type === 'cards' || scene.type === 'title') {
      candidates.push({ type: 'pop', startSec: t.start + 0.08, priority: 70 });
    } else if (scene.type === 'stat' || scene.type === 'list' || scene.type === 'chart') {
      candidates.push({ type: 'click', startSec: t.start + 0.08, priority: 68 });
    }

    // Secondary internal beat for longer non-hook scenes (respecting anti-spam filter below)
    if (dur >= 3.2) {
      if (scene.type === 'cards' || scene.type === 'title') {
        candidates.push({ type: 'pop', startSec: t.start + 1.4, priority: 45 });
      } else if (scene.type === 'stat' || scene.type === 'list' || scene.type === 'chart') {
        candidates.push({ type: 'click', startSec: t.start + 1.35, priority: 45 });
      }
    }
  }

  // Sort by startSec ascending, breaking close ties by priority descending
  candidates.sort((a, b) => {
    const dt = a.startSec - b.startSec;
    if (Math.abs(dt) < 0.05) return b.priority - a.priority;
    return dt;
  });

  const accepted: SfxEvent[] = [];
  const usedSeconds = new Set<number>();
  let lastStartSec = -Infinity;

  for (const c of candidates) {
    const startSec = round3(Math.max(0, c.startSec));
    const secBucket = Math.floor(startSec);
    if (usedSeconds.has(secBucket)) continue;
    if (startSec - lastStartSec < SFX_MIN_GAP_SEC - 1e-6) continue;

    const speechActive = isSpeechActiveAtTime(startSec, speechClips);
    const rawGainDb = getGainDbForEvent(c.type, speechActive);
    const gainDb = speechActive
      ? clamp(rawGainDb, SFX_SPEECH_GAIN_MIN_DB, SFX_SPEECH_GAIN_MAX_DB)
      : clamp(rawGainDb, SFX_SPEECH_GAIN_MIN_DB, -16);

    accepted.push({
      id: `sfx_${accepted.length + 1}_${c.type}`,
      type: c.type,
      startSec,
      gainDb,
    });
    usedSeconds.add(secBucket);
    lastStartSec = startSec;
  }

  return accepted;
}

export interface DetectMusicDropsParams {
  timings: SceneTiming[];
  totalDurationSec: number;
  evidenceGraph?: Pick<SceneEvidenceGraph, 'nodes'>;
}

/**
 * Detects dramatic / turning-point / mistake / comedic moments for brief 1–2s bgMusic drops.
 * Rate-limited to max ~1 drop per 45–60s (at most 1–2 drops on short videos).
 */
export function detectMusicDropWindows(params: DetectMusicDropsParams): MusicDropWindow[] {
  const { timings, totalDurationSec } = params;
  const evidenceNodes = params.evidenceGraph?.nodes ?? [];
  if (!timings || timings.length < 3 || totalDurationSec < 12) return [];

  const maxDrops =
    totalDurationSec <= 65
      ? 1
      : totalDurationSec <= 125
        ? 2
        : Math.max(2, Math.floor(totalDurationSec / 50));

  const scored: Array<{ startSec: number; endSec: number; score: number; reason: string }> = [];

  for (let i = 1; i < timings.length - 1; i++) {
    const t = timings[i];
    const scene = t.scene;
    const dur = Math.max(0, t.end - t.start);
    if (dur < 1.6) continue;
    if (t.start < 2.5 || t.start > totalDurationSec - 2.5) continue;

    const evidence = evidenceNodes.find((n) => n.sceneId === scene.id) ?? evidenceNodes[i];
    const combinedText = `${scene.title ?? ''} ${scene.subtitle ?? ''} ${evidence?.transcriptText ?? ''}`;
    let score = 0;
    let reason = 'Dramatik dönüm noktası';

    if (evidence?.visualRole === 'climax') {
      score += 50;
      reason = 'Doruk / vurgu anı';
    }
    if (isDramaticMoment(combinedText)) {
      score += 40;
      reason = 'Güçlü vurgu / sürpriz / hata anı';
    }
    if (evidence?.hasLaughterOrEmotion) {
      score += 20;
    }
    if (scene.type === 'stat' || scene.type === 'chart') {
      score += 12;
    }

    if (score >= 40) {
      const dropDur = clamp(Math.min(1.4, dur * 0.45), MUSIC_DROP_MIN_DURATION_SEC, MUSIC_DROP_MAX_DURATION_SEC);
      const startSec = round3(t.start);
      const endSec = round3(Math.min(totalDurationSec - 0.8, startSec + dropDur));
      if (endSec - startSec >= MUSIC_DROP_MIN_DURATION_SEC - 0.05) {
        scored.push({ startSec, endSec, score, reason });
      }
    }
  }

  if (scored.length === 0) return [];

  scored.sort((a, b) => b.score - a.score || a.startSec - b.startSec);

  const selected: MusicDropWindow[] = [];
  for (const cand of scored) {
    if (selected.length >= maxDrops) break;
    const tooClose = selected.some(
      (s) => Math.abs(cand.startSec - s.startSec) < MUSIC_DROP_MIN_INTERVAL_SEC
    );
    if (tooClose) continue;
    selected.push({ startSec: cand.startSec, endSec: cand.endSec, reason: cand.reason });
  }

  return selected.sort((a, b) => a.startSec - b.startSec);
}

/**
 * Lightweight live Web Audio preview player for synthesized royalty-free SFX events.
 * Caches the 4 tiny AudioBuffers (< 150 KB total) and never uses OfflineAudioContext.
 */
export class SfxPreviewPlayer {
  private bufferCache = new Map<SfxType, AudioBuffer>();
  private lastPlayedId: string | null = null;
  private lastPlayedAtCtx = -1;

  private ensureBuffer(ctx: AudioContext, type: SfxType): AudioBuffer | null {
    const existing = this.bufferCache.get(type);
    if (existing && existing.sampleRate === ctx.sampleRate) {
      return existing;
    }
    try {
      const samples = synthesizeSfxPcmSamples(type, ctx.sampleRate);
      const buf = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buf.copyToChannel(new Float32Array(samples), 0);
      this.bufferCache.set(type, buf);
      return buf;
    } catch {
      return null;
    }
  }

  public playNow(
    ctx: AudioContext,
    destination: AudioNode,
    type: SfxType,
    gainDb: number,
    eventId?: string
  ): void {
    const buf = this.ensureBuffer(ctx, type);
    if (!buf) return;
    if (eventId && eventId === this.lastPlayedId && ctx.currentTime - this.lastPlayedAtCtx < 0.35) {
      return;
    }
    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = clamp(dbToLinear(gainDb), 0, 1);
      src.connect(g);
      g.connect(destination);
      src.start(ctx.currentTime);
      this.lastPlayedId = eventId ?? null;
      this.lastPlayedAtCtx = ctx.currentTime;
    } catch {
      // Ignore transient WebAudio errors gracefully
    }
  }

  public triggerDueEvents(
    ctx: AudioContext,
    destination: AudioNode,
    prevSec: number,
    curSec: number,
    events: SfxEvent[]
  ): void {
    if (!events || events.length === 0 || curSec < prevSec) return;
    for (const ev of events) {
      if (ev.startSec > prevSec && ev.startSec <= curSec) {
        this.playNow(ctx, destination, ev.type, ev.gainDb, ev.id);
        break; // Anti-spam safety: never fire multiple SFX in the same tick
      }
    }
  }

  public reset(): void {
    this.lastPlayedId = null;
    this.lastPlayedAtCtx = -1;
  }

  public dispose(): void {
    this.bufferCache.clear();
    this.reset();
  }
}
