import { SpeechClip } from '../subtitles/types';
import { MusicDropWindow, SfxEvent } from '../types';
import { SfxPreviewPlayer } from '../audio/sfxEngine';
import { computeNormalizedSpeechGain, createBroadcastSpeechLimiter } from './audioLoudness';
import { applyBgMusicEnvelopeToGain } from './bgMusicMix';

interface ConnectedAudioNode {
  source: MediaElementAudioSourceNode;
  gain: GainNode;
}

interface ActiveClipSource {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Browser Web Audio API engine managing:
 * - Master audio track routing through AnalyserNode (for real waveform data)
 * - Sample-accurate multi-clip speech tracks (AudioBufferSourceNode)
 * - Unmuted scene video audio routing
 * - Combined MediaStreamAudioDestinationNode for MediaRecorder video export
 */
export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private exportDest: MediaStreamAudioDestinationNode | null = null;
  private frequencyData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  private masterGain: GainNode | null = null;
  private clipMixGain: GainNode | null = null;
  private speechLimiter: DynamicsCompressorNode | null = null;
  private bgMusicMixGain: GainNode | null = null;
  private speakerMonitorGain: GainNode | null = null;
  private keepAliveSource: ConstantSourceNode | null = null;
  private keepAliveGain: GainNode | null = null;
  private masterElement: HTMLAudioElement | null = null;
  private videoNodes = new WeakMap<HTMLVideoElement, ConnectedAudioNode>();
  private mediaNodes = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private activeClipSources: ActiveClipSource[] = [];
  private activeBgMusicSource: ActiveClipSource | null = null;
  private sfxPlayer = new SfxPreviewPlayer();

  public ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.78;
      this.frequencyData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.exportDest = this.ctx.createMediaStreamDestination();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1;

      this.clipMixGain = this.ctx.createGain();
      this.clipMixGain.gain.value = 1;

      this.speechLimiter = createBroadcastSpeechLimiter(this.ctx);

      this.bgMusicMixGain = this.ctx.createGain();
      this.bgMusicMixGain.gain.value = 1;

      this.speakerMonitorGain = this.ctx.createGain();
      this.speakerMonitorGain.gain.value = 1;

      // Analyser receives the combined mix for the live waveform bar; speech/master pass through peak limiter
      this.masterGain.connect(this.speechLimiter);
      this.clipMixGain.connect(this.speechLimiter);
      this.speechLimiter.connect(this.analyser);
      this.bgMusicMixGain.connect(this.analyser);
      this.analyser.connect(this.speakerMonitorGain);
      this.speakerMonitorGain.connect(this.ctx.destination);
      this.speechLimiter.connect(this.exportDest);
      this.bgMusicMixGain.connect(this.exportDest);
    }
    return this.ctx;
  }

  public async resume(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Autoplay restriction handled gracefully until next gesture
      }
    }
  }

  public setExportSpeakerMuted(muted: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.speakerMonitorGain) return;
    this.speakerMonitorGain.gain.setValueAtTime(muted ? 0 : 1, ctx.currentTime);
  }

  /**
   * Keeps MediaStreamAudioDestinationNode emitting continuous silent frames during
   * silent gaps so MediaRecorder audio clock never stalls or doubles duration.
   */
  public setExportKeepAlive(enabled: boolean): void {
    if (!enabled) {
      if (this.keepAliveSource) {
        try {
          this.keepAliveSource.stop();
        } catch {
          // ignore
        }
        try {
          this.keepAliveSource.disconnect();
        } catch {
          // ignore
        }
        this.keepAliveSource = null;
      }
      if (this.keepAliveGain) {
        try {
          this.keepAliveGain.disconnect();
        } catch {
          // ignore
        }
        this.keepAliveGain = null;
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.exportDest || this.keepAliveSource) return;
    try {
      const src = ctx.createConstantSource();
      src.offset.value = 0;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(g);
      g.connect(this.exportDest);
      src.start();
      this.keepAliveSource = src;
      this.keepAliveGain = g;
    } catch {
      // ConstantSourceNode unsupported — harmless fallback
    }
  }

  public attachMasterAudio(element: HTMLAudioElement | null): void {
    this.masterElement = element;
    if (!element) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (!this.mediaNodes.has(element)) {
      try {
        const source = ctx.createMediaElementSource(element);
        this.mediaNodes.set(element, source);
        source.connect(this.masterGain);
      } catch {
        // Already attached to a context in a prior lifecycle
      }
    }
  }

  public setMasterVolume(volume: number, muted: boolean): void {
    const safeVol = muted ? 0 : Math.max(0, Math.min(1, volume));
    if (this.masterElement) {
      this.masterElement.muted = false; // Gain node controls volume so export stays accurate
      this.masterElement.volume = 1;
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(safeVol, this.ctx.currentTime, 0.02);
    }
    if (this.clipMixGain && this.ctx) {
      this.clipMixGain.gain.setTargetAtTime(safeVol, this.ctx.currentTime, 0.02);
    }
  }

  public stopSpeechClips(): void {
    for (const entry of this.activeClipSources) {
      try {
        entry.source.stop();
      } catch {
        // Already stopped
      }
      try {
        entry.source.disconnect();
        entry.gain.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeClipSources = [];
  }

  /**
   * Schedules all unmuted speech clips relative to `timelineTimeSec` using sample-accurate
   * Web Audio AudioBufferSourceNode scheduling so gaps remain silent and exports match 1:1.
   */
  public scheduleSpeechClips(
    clips: SpeechClip[],
    bufferMap: Map<string, AudioBuffer>,
    timelineTimeSec: number
  ): void {
    this.stopSpeechClips();
    if (clips.length === 0) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.clipMixGain) return;

    const nowCtx = ctx.currentTime + 0.02;

    for (const clip of clips) {
      if (clip.muted || clip.volume <= 0.001) continue;
      const buffer = bufferMap.get(clip.mediaId);
      if (!buffer) continue;

      const clipEnd = clip.timelineStartSec + clip.durationSec;
      if (clipEnd <= timelineTimeSec + 0.005) continue;

      const delaySec = Math.max(0, clip.timelineStartSec - timelineTimeSec);
      const passedSec = Math.max(0, timelineTimeSec - clip.timelineStartSec);
      const offsetInSource = Math.max(0, clip.sourceStartSec + passedSec);
      const maxSourceAvail = Math.max(0, buffer.duration - offsetInSource);
      const remainingDur = Math.min(clip.durationSec - passedSec, maxSourceAvail);
      if (remainingDur <= 0.01) continue;

      try {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const gain = ctx.createGain();
        const normGain = computeNormalizedSpeechGain(buffer);
        gain.gain.value = Math.max(0, Math.min(3.0, clip.volume * normGain));
        source.connect(gain);
        gain.connect(this.clipMixGain);
        source.start(nowCtx + delaySec, offsetInSource, remainingDur);
        this.activeClipSources.push({ source, gain });
      } catch {
        // Skip invalid slice gracefully
      }
    }
  }

  public stopBackgroundMusic(): void {
    if (!this.activeBgMusicSource) return;
    try {
      this.activeBgMusicSource.source.stop();
    } catch {
      // Already stopped
    }
    try {
      this.activeBgMusicSource.source.disconnect();
      this.activeBgMusicSource.gain.disconnect();
    } catch {
      // Ignore
    }
    this.activeBgMusicSource = null;
  }

  /**
   * Schedules background music synchronized to `timelineTimeSec` with seamless looping,
   * fade-in/out, and speech-aware auto-ducking matching offline export 1:1.
   */
  public scheduleBackgroundMusic(options: {
    buffer: AudioBuffer | null;
    timelineTimeSec: number;
    totalDurationSec: number;
    volume: number;
    muted: boolean;
    loop: boolean;
    autoDuck: boolean;
    fadeInOut: boolean;
    speechClips: SpeechClip[];
    manualVolume?: boolean;
    musicDrops?: MusicDropWindow[];
  }): void {
    this.stopBackgroundMusic();
    const {
      buffer,
      timelineTimeSec,
      totalDurationSec,
      volume,
      muted,
      loop,
      autoDuck,
      fadeInOut,
      speechClips,
      manualVolume,
      musicDrops,
    } = options;
    if (!buffer || muted || volume <= 0.001 || totalDurationSec <= 0.02) return;
    if (timelineTimeSec >= totalDurationSec - 0.01) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.bgMusicMixGain) return;

    const trackDur = Math.max(0.05, buffer.duration);
    if (!loop && timelineTimeSec >= trackDur - 0.02) return;

    const remainingVideo = Math.max(0, totalDurationSec - timelineTimeSec);
    const playDur = loop
      ? remainingVideo
      : Math.min(remainingVideo, Math.max(0, trackDur - timelineTimeSec));
    if (playDur <= 0.01) return;

    const offsetInTrack = loop ? timelineTimeSec % trackDur : timelineTimeSec;
    const nowCtx = ctx.currentTime + 0.02;

    try {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = loop;
      if (loop) {
        source.loopStart = 0;
        source.loopEnd = buffer.duration;
      }

      const gain = ctx.createGain();
      applyBgMusicEnvelopeToGain(gain.gain, nowCtx, timelineTimeSec, {
        durationSec: totalDurationSec,
        baseVolume: volume,
        muted,
        autoDuck,
        fadeInOut,
        speechClips,
        manualVolume,
        musicDrops,
      });

      source.connect(gain);
      gain.connect(this.bgMusicMixGain);
      source.start(nowCtx, offsetInTrack, playDur);
      this.activeBgMusicSource = { source, gain };
    } catch {
      // Ignore transient WebAudio errors cleanly
    }
  }

  public triggerSfxEvents(prevSec: number, curSec: number, events: SfxEvent[]): void {
    if (!events || events.length === 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.bgMusicMixGain) return;
    this.sfxPlayer.triggerDueEvents(ctx, this.bgMusicMixGain, prevSec, curSec, events);
  }

  public resetSfxPreview(): void {
    this.sfxPlayer.reset();
  }

  public attachVideoElement(video: HTMLVideoElement): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.analyser || !this.exportDest) return;
    if (this.videoNodes.has(video)) return;

    try {
      const source = this.mediaNodes.get(video) ?? ctx.createMediaElementSource(video);
      this.mediaNodes.set(video, source);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain);
      // Route video audio into limiter -> analyser (and speaker) + export stream
      gain.connect(this.speechLimiter ?? this.analyser);
      if (!this.speechLimiter) {
        gain.connect(this.exportDest);
      }
      this.videoNodes.set(video, { source, gain });
      video.muted = false;
      video.volume = 1;
    } catch {
      // If createMediaElementSource fails, fall back cleanly to native element mute control
    }
  }

  public setVideoAudioGain(video: HTMLVideoElement, gainValue: number): void {
    const node = this.videoNodes.get(video);
    if (node && this.ctx) {
      node.gain.gain.setTargetAtTime(gainValue, this.ctx.currentTime, 0.03);
    } else {
      video.muted = gainValue <= 0.001;
    }
  }

  public getFrequencyData(): Uint8Array {
    if (!this.analyser) {
      this.frequencyData.fill(0);
      return this.frequencyData;
    }
    this.analyser.getByteFrequencyData(this.frequencyData);
    return this.frequencyData;
  }

  public getExportAudioTracks(): MediaStreamTrack[] {
    if (!this.exportDest) return [];
    return this.exportDest.stream.getAudioTracks();
  }
}

export const audioEngine = new StudioAudioEngine();
