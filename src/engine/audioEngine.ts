interface ConnectedAudioNode {
  source: MediaElementAudioSourceNode;
  gain: GainNode;
}

/**
 * Browser Web Audio API engine managing:
 * - Master audio track routing through AnalyserNode (for real waveform data)
 * - Unmuted scene video audio routing
 * - Combined MediaStreamAudioDestinationNode for MediaRecorder video export
 */
export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private exportDest: MediaStreamAudioDestinationNode | null = null;
  private frequencyData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  private masterGain: GainNode | null = null;
  private masterElement: HTMLAudioElement | null = null;
  private videoNodes = new WeakMap<HTMLVideoElement, ConnectedAudioNode>();
  private mediaNodes = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();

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

      // Analyser receives the combined mix for the live waveform bar
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.masterGain.connect(this.exportDest);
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
      // Route video audio into analyser (and speaker) + export stream
      gain.connect(this.analyser);
      gain.connect(this.exportDest);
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
