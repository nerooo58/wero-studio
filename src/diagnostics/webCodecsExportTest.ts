export const WEBCODECS_BENCHMARK_FRAME_COUNT = 150;

export type VideoProfileId = '720p30' | '1080p30';
export type BenchmarkTargetMode = 'both' | '720p30' | '1080p30';

export interface VideoProfileSpec {
  id: VideoProfileId;
  label: string;
  width: number;
  height: number;
  framerate: number;
  bitrate: number;
  candidates: readonly string[];
}

export const VIDEO_TEST_PROFILES: Record<VideoProfileId, VideoProfileSpec> = {
  '720p30': {
    id: '720p30',
    label: '720p30 (1280×720 @ 30fps)',
    width: 1280,
    height: 720,
    framerate: 30,
    bitrate: 4_000_000,
    candidates: [
      'avc1.42E01F',
      'avc1.4D401F',
      'avc1.64001F',
      'avc1.42001E',
      'avc1.640028',
    ],
  },
  '1080p30': {
    id: '1080p30',
    label: '1080p30 (1920×1080 @ 30fps)',
    width: 1920,
    height: 1080,
    framerate: 30,
    bitrate: 8_000_000,
    candidates: [
      'avc1.42E028',
      'avc1.4D4028',
      'avc1.640028',
      'avc1.64002A',
      'avc1.420028',
    ],
  },
};

export interface AudioAacCandidate {
  label: string;
  codec: string;
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
}

export const AUDIO_AAC_CANDIDATES: readonly AudioAacCandidate[] = [
  {
    label: '48 kHz Stereo (128 kbps)',
    codec: 'mp4a.40.2',
    sampleRate: 48_000,
    numberOfChannels: 2,
    bitrate: 128_000,
  },
  {
    label: '44.1 kHz Stereo (128 kbps)',
    codec: 'mp4a.40.2',
    sampleRate: 44_100,
    numberOfChannels: 2,
    bitrate: 128_000,
  },
  {
    label: '48 kHz Mono (96 kbps)',
    codec: 'mp4a.40.2',
    sampleRate: 48_000,
    numberOfChannels: 1,
    bitrate: 96_000,
  },
];

export interface VideoCodecAttempt {
  codec: string;
  hardwareAcceleration: HardwareAcceleration;
  supported: boolean;
  error?: string;
}

export interface VideoProfileProbeResult {
  id: VideoProfileId;
  label: string;
  width: number;
  height: number;
  framerate: number;
  apiAvailable: boolean;
  supported: boolean;
  hardwareSupported: boolean;
  softwareSupported: boolean;
  noPreferenceSupported: boolean;
  bestCodec: string | null;
  bestHardwareAcceleration: HardwareAcceleration | null;
  attempts: VideoCodecAttempt[];
}

export interface AudioProfileProbeEntry extends AudioAacCandidate {
  supported: boolean;
  error?: string;
}

export interface AudioAacProbeResult {
  apiAvailable: boolean;
  audioDataAvailable: boolean;
  supported: boolean;
  profiles: AudioProfileProbeEntry[];
  liveEncodeAttempted: boolean;
  liveEncodeOk: boolean;
  liveChunksEmitted: number;
  liveBytesEmitted: number;
  liveError: string | null;
}

export interface CanvasBenchmarkResult {
  profileId: VideoProfileId;
  label: string;
  width: number;
  height: number;
  targetFrames: number;
  encodedFrames: number;
  ok: boolean;
  skippedReason: string | null;
  error: string | null;
  codecUsed: string | null;
  hardwareAccelerationUsed: HardwareAcceleration | null;
  fellBackToSoftware: boolean;
  hardwareFailureReason: string | null;
  totalMs: number;
  drawMs: number;
  flushMs: number;
  fps: number;
  chunksEmitted: number;
  keyFramesEmitted: number;
  totalBytes: number;
}

export interface ExportTestEnvironmentInfo {
  timestampIso: string;
  appVersion: string;
  userAgent: string;
  platform: string;
  origin: string;
  isSecureContext: boolean;
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
  hasVideoEncoder: boolean;
  hasVideoFrame: boolean;
  hasAudioEncoder: boolean;
  hasAudioData: boolean;
  hasOffscreenCanvas: boolean;
}

export interface WebCodecsExportTestReport {
  environment: ExportTestEnvironmentInfo;
  video720p30: VideoProfileProbeResult;
  video1080p30: VideoProfileProbeResult;
  audioAac: AudioAacProbeResult;
  benchmarks: CanvasBenchmarkResult[];
  cancelled: boolean;
  durationTotalMs: number;
  reportText: string;
}

export interface ExportTestProgress {
  phase: 'probe' | 'audio' | 'benchmark' | 'done';
  message: string;
  profileId?: VideoProfileId;
  frameCurrent?: number;
  frameTotal?: number;
  percent: number;
}

export interface WebCodecsTestDeps {
  appVersion?: string;
  now?: () => number;
  userAgent?: string;
  platform?: string;
  origin?: string;
  isSecureContext?: boolean;
  hardwareConcurrency?: number | null;
  deviceMemoryGb?: number | null;
  isVideoConfigSupported?: (config: VideoEncoderConfig) => Promise<VideoEncoderSupport>;
  isAudioConfigSupported?: (config: AudioEncoderConfig) => Promise<AudioEncoderSupport>;
  createVideoEncoder?: (init: VideoEncoderInit) => VideoEncoder;
  createAudioEncoder?: (init: AudioEncoderInit) => AudioEncoder;
  createFrameFromCanvas?: (
    canvas: HTMLCanvasElement | OffscreenCanvas,
    timestampUs: number,
    durationUs: number
  ) => VideoFrame;
  createSilentAudioData?: (sampleRate: number, numberOfChannels: number) => AudioData;
  createCanvasSurface?: (width: number, height: number) => {
    canvas: HTMLCanvasElement | OffscreenCanvas;
    drawFrame: (frameIndex: number, totalFrames: number) => void;
  };
  yieldFrame?: () => Promise<void>;
  hasVideoEncoder?: boolean;
  hasVideoFrame?: boolean;
  hasAudioEncoder?: boolean;
  hasAudioData?: boolean;
  hasOffscreenCanvas?: boolean;
}

export interface RunWebCodecsExportTestOptions {
  frameCount?: number;
  benchmarkTarget?: BenchmarkTargetMode;
  signal?: AbortSignal;
  onProgress?: (progress: ExportTestProgress) => void;
  deps?: WebCodecsTestDeps;
}

const ACCEL_PREFERENCES: readonly HardwareAcceleration[] = [
  'prefer-hardware',
  'prefer-software',
  'no-preference',
];

function defaultNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function defaultYield(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return `${err.name ? `${err.name}: ` : ''}${err.message || 'Bilinmeyen hata'}`;
  }
  return String(err || 'Bilinmeyen hata');
}

export function collectEnvironmentInfo(deps?: WebCodecsTestDeps): ExportTestEnvironmentInfo {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;
  const loc = typeof location !== 'undefined' ? location : undefined;

  return {
    timestampIso: new Date().toISOString(),
    appVersion: deps?.appVersion ?? 'unknown',
    userAgent: deps?.userAgent ?? nav?.userAgent ?? 'unknown',
    platform: deps?.platform ?? nav?.platform ?? 'unknown',
    origin: deps?.origin ?? loc?.origin ?? 'unknown',
    isSecureContext: deps?.isSecureContext ?? Boolean(win?.isSecureContext),
    hardwareConcurrency:
      deps?.hardwareConcurrency !== undefined
        ? deps.hardwareConcurrency
        : typeof nav?.hardwareConcurrency === 'number'
          ? nav.hardwareConcurrency
          : null,
    deviceMemoryGb:
      deps?.deviceMemoryGb !== undefined
        ? deps.deviceMemoryGb
        : typeof (nav as { deviceMemory?: number } | undefined)?.deviceMemory === 'number'
          ? (nav as { deviceMemory?: number }).deviceMemory ?? null
          : null,
    hasVideoEncoder:
      deps?.hasVideoEncoder ??
      (typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function'),
    hasVideoFrame: deps?.hasVideoFrame ?? typeof VideoFrame !== 'undefined',
    hasAudioEncoder:
      deps?.hasAudioEncoder ??
      (typeof AudioEncoder !== 'undefined' && typeof AudioEncoder.isConfigSupported === 'function'),
    hasAudioData: deps?.hasAudioData ?? typeof AudioData !== 'undefined',
    hasOffscreenCanvas: deps?.hasOffscreenCanvas ?? typeof OffscreenCanvas !== 'undefined',
  };
}

function buildDefaultCanvasSurface(width: number, height: number): {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  drawFrame: (frameIndex: number, totalFrames: number) => void;
} {
  let canvas: HTMLCanvasElement | OffscreenCanvas;
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;

  if (typeof document !== 'undefined') {
    const el = document.createElement('canvas');
    el.width = width;
    el.height = height;
    canvas = el;
    ctx = el.getContext('2d', { alpha: false });
  } else if (typeof OffscreenCanvas !== 'undefined') {
    const off = new OffscreenCanvas(width, height);
    canvas = off;
    ctx = off.getContext('2d', { alpha: false });
  } else {
    throw new Error('Canvas 2D bağlamı oluşturulamadı.');
  }

  const drawFrame = (frameIndex: number, totalFrames: number) => {
    if (!ctx) return;
    const progress = totalFrames > 1 ? frameIndex / (totalFrames - 1) : 0;
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#08090B');
    bgGrad.addColorStop(0.5, '#0F172A');
    bgGrad.addColorStop(1, '#111827');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Moving accent bar & pulse circle to prevent encoder static-frame short-circuiting
    const barWidth = Math.round(width * 0.65);
    const barX = Math.round((width - barWidth) * 0.5);
    const barY = Math.round(height * 0.72);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(barX, barY, barWidth, 16);
    ctx.fillStyle = '#06B6D4';
    ctx.fillRect(barX, barY, Math.max(8, Math.round(barWidth * progress)), 16);

    const orbX = Math.round(width * (0.2 + 0.6 * progress));
    const orbY = Math.round(height * 0.36 + Math.sin(frameIndex * 0.25) * (height * 0.08));
    ctx.beginPath();
    ctx.arc(orbX, orbY, Math.round(height * 0.075), 0, Math.PI * 2);
    ctx.fillStyle = frameIndex % 2 === 0 ? '#22D3EE' : '#38BDF8';
    ctx.fill();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = `bold ${Math.round(height * 0.055)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(
      `WERO EXPORT TEST · KARE ${frameIndex + 1}/${totalFrames}`,
      width / 2,
      Math.round(height * 0.56)
    );
  };

  return { canvas, drawFrame };
}

export async function probeH264Profile(
  profile: VideoProfileSpec,
  deps?: WebCodecsTestDeps
): Promise<VideoProfileProbeResult> {
  const apiAvailable =
    deps?.hasVideoEncoder ??
    (typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function');

  const isSupportedFn =
    deps?.isVideoConfigSupported ??
    ((cfg: VideoEncoderConfig) => VideoEncoder.isConfigSupported(cfg));

  if (!apiAvailable) {
    return {
      id: profile.id,
      label: profile.label,
      width: profile.width,
      height: profile.height,
      framerate: profile.framerate,
      apiAvailable: false,
      supported: false,
      hardwareSupported: false,
      softwareSupported: false,
      noPreferenceSupported: false,
      bestCodec: null,
      bestHardwareAcceleration: null,
      attempts: [],
    };
  }

  const attempts: VideoCodecAttempt[] = [];
  for (const accel of ACCEL_PREFERENCES) {
    for (const codec of profile.candidates) {
      try {
        const support = await isSupportedFn({
          codec,
          width: profile.width,
          height: profile.height,
          bitrate: profile.bitrate,
          framerate: profile.framerate,
          hardwareAcceleration: accel,
        });
        attempts.push({
          codec,
          hardwareAcceleration: accel,
          supported: Boolean(support?.supported),
        });
      } catch (err) {
        attempts.push({
          codec,
          hardwareAcceleration: accel,
          supported: false,
          error: formatErrorMessage(err),
        });
      }
    }
  }

  const hardwareMatch = attempts.find(
    (a) => a.supported && a.hardwareAcceleration === 'prefer-hardware'
  );
  const noPrefMatch = attempts.find(
    (a) => a.supported && a.hardwareAcceleration === 'no-preference'
  );
  const softwareMatch = attempts.find(
    (a) => a.supported && a.hardwareAcceleration === 'prefer-software'
  );
  const best = hardwareMatch ?? noPrefMatch ?? softwareMatch ?? null;

  return {
    id: profile.id,
    label: profile.label,
    width: profile.width,
    height: profile.height,
    framerate: profile.framerate,
    apiAvailable: true,
    supported: Boolean(best),
    hardwareSupported: Boolean(hardwareMatch),
    softwareSupported: Boolean(softwareMatch),
    noPreferenceSupported: Boolean(noPrefMatch),
    bestCodec: best?.codec ?? null,
    bestHardwareAcceleration: best?.hardwareAcceleration ?? null,
    attempts,
  };
}

export async function probeAudioAac(deps?: WebCodecsTestDeps): Promise<AudioAacProbeResult> {
  const apiAvailable =
    deps?.hasAudioEncoder ??
    (typeof AudioEncoder !== 'undefined' && typeof AudioEncoder.isConfigSupported === 'function');
  const audioDataAvailable = deps?.hasAudioData ?? typeof AudioData !== 'undefined';

  const isAudioSupportedFn =
    deps?.isAudioConfigSupported ??
    ((cfg: AudioEncoderConfig) => AudioEncoder.isConfigSupported(cfg));

  if (!apiAvailable) {
    return {
      apiAvailable: false,
      audioDataAvailable,
      supported: false,
      profiles: AUDIO_AAC_CANDIDATES.map((c) => ({
        ...c,
        supported: false,
        error: 'AudioEncoder API mevcut değil',
      })),
      liveEncodeAttempted: false,
      liveEncodeOk: false,
      liveChunksEmitted: 0,
      liveBytesEmitted: 0,
      liveError: 'AudioEncoder API bulunamadı.',
    };
  }

  const profiles: AudioProfileProbeEntry[] = [];
  for (const candidate of AUDIO_AAC_CANDIDATES) {
    try {
      const support = await isAudioSupportedFn({
        codec: candidate.codec,
        sampleRate: candidate.sampleRate,
        numberOfChannels: candidate.numberOfChannels,
        bitrate: candidate.bitrate,
      });
      profiles.push({
        ...candidate,
        supported: Boolean(support?.supported),
      });
    } catch (err) {
      profiles.push({
        ...candidate,
        supported: false,
        error: formatErrorMessage(err),
      });
    }
  }

  const firstSupported = profiles.find((p) => p.supported);
  if (!firstSupported) {
    return {
      apiAvailable: true,
      audioDataAvailable,
      supported: false,
      profiles,
      liveEncodeAttempted: false,
      liveEncodeOk: false,
      liveChunksEmitted: 0,
      liveBytesEmitted: 0,
      liveError: 'Hiçbir AAC profili isConfigSupported tarafından desteklenmedi.',
    };
  }

  if (!audioDataAvailable && !deps?.createSilentAudioData) {
    return {
      apiAvailable: true,
      audioDataAvailable: false,
      supported: true,
      profiles,
      liveEncodeAttempted: false,
      liveEncodeOk: false,
      liveChunksEmitted: 0,
      liveBytesEmitted: 0,
      liveError: 'AudioData API mevcut değil (canlı AAC encode atlandı).',
    };
  }

  let encoder: AudioEncoder | null = null;
  let chunksEmitted = 0;
  let bytesEmitted = 0;
  let liveError: string | null = null;

  try {
    const createEncoder =
      deps?.createAudioEncoder ?? ((init: AudioEncoderInit) => new AudioEncoder(init));

    encoder = createEncoder({
      output: (chunk) => {
        chunksEmitted += 1;
        bytesEmitted += chunk.byteLength || 0;
      },
      error: (err) => {
        liveError = formatErrorMessage(err);
      },
    });

    encoder.configure({
      codec: firstSupported.codec,
      sampleRate: firstSupported.sampleRate,
      numberOfChannels: firstSupported.numberOfChannels,
      bitrate: firstSupported.bitrate,
    });

    const frameSamples = 1024;
    for (let i = 0; i < 4; i++) {
      const audioData = deps?.createSilentAudioData
        ? deps.createSilentAudioData(firstSupported.sampleRate, firstSupported.numberOfChannels)
        : new AudioData({
            format: 'f32-planar',
            sampleRate: firstSupported.sampleRate,
            numberOfFrames: frameSamples,
            numberOfChannels: firstSupported.numberOfChannels,
            timestamp: Math.round((i * frameSamples * 1_000_000) / firstSupported.sampleRate),
            data: new Float32Array(frameSamples * firstSupported.numberOfChannels),
          });
      try {
        encoder.encode(audioData);
      } finally {
        audioData.close();
      }
    }

    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('AudioEncoder.flush zaman aşımı (4 sn)')), 4_000)
      ),
    ]);
  } catch (err) {
    liveError = liveError || formatErrorMessage(err);
  } finally {
    if (encoder) {
      try {
        if (encoder.state !== 'closed') {
          encoder.close();
        }
      } catch {
        // Ignore close errors during cleanup
      }
    }
  }

  return {
    apiAvailable: true,
    audioDataAvailable: audioDataAvailable || Boolean(deps?.createSilentAudioData),
    supported: true,
    profiles,
    liveEncodeAttempted: true,
    liveEncodeOk: chunksEmitted > 0 && !liveError,
    liveChunksEmitted: chunksEmitted,
    liveBytesEmitted: bytesEmitted,
    liveError,
  };
}

async function runSingleEncodePass(params: {
  profile: VideoProfileSpec;
  codec: string;
  hardwareAcceleration: HardwareAcceleration;
  frameCount: number;
  signal?: AbortSignal;
  onFrameProgress?: (done: number, total: number) => void;
  deps?: WebCodecsTestDeps;
}): Promise<{
  ok: boolean;
  encodedFrames: number;
  totalMs: number;
  drawMs: number;
  flushMs: number;
  fps: number;
  chunksEmitted: number;
  keyFramesEmitted: number;
  totalBytes: number;
  error: string | null;
}> {
  const { profile, codec, hardwareAcceleration, frameCount, signal, onFrameProgress, deps } = params;
  const now = deps?.now ?? defaultNow;
  const yieldFrame = deps?.yieldFrame ?? defaultYield;

  const surface = deps?.createCanvasSurface
    ? deps.createCanvasSurface(profile.width, profile.height)
    : buildDefaultCanvasSurface(profile.width, profile.height);

  const createEncoder =
    deps?.createVideoEncoder ?? ((init: VideoEncoderInit) => new VideoEncoder(init));
  const createFrame =
    deps?.createFrameFromCanvas ??
    ((canvas: HTMLCanvasElement | OffscreenCanvas, ts: number, dur: number) =>
      new VideoFrame(canvas, { timestamp: ts, duration: dur }));

  let chunksEmitted = 0;
  let keyFramesEmitted = 0;
  let totalBytes = 0;
  let encoderError: string | null = null;
  let encodedFrames = 0;
  let drawMs = 0;
  let flushMs = 0;
  let encoder: VideoEncoder | null = null;

  const startMs = now();

  try {
    encoder = createEncoder({
      output: (chunk) => {
        chunksEmitted += 1;
        if (chunk.type === 'key') {
          keyFramesEmitted += 1;
        }
        totalBytes += chunk.byteLength || 0;
      },
      error: (err) => {
        encoderError = formatErrorMessage(err);
      },
    });

    encoder.configure({
      codec,
      width: profile.width,
      height: profile.height,
      bitrate: profile.bitrate,
      framerate: profile.framerate,
      hardwareAcceleration,
      latencyMode: 'quality',
    });

    const frameDurationUs = Math.round(1_000_000 / profile.framerate);

    for (let i = 0; i < frameCount; i++) {
      if (signal?.aborted) {
        throw new Error('Test kullanıcı tarafından iptal edildi.');
      }
      if (encoderError) {
        throw new Error(encoderError);
      }
      if (encoder.state === 'closed') {
        throw new Error('VideoEncoder beklenmedik şekilde kapandı.');
      }

      // Backpressure guard so Android MediaCodec buffers never overflow
      let waitSteps = 0;
      while (encoder.encodeQueueSize >= 4 && encoder.state === 'configured' && !encoderError) {
        await yieldFrame();
        waitSteps += 1;
        if (waitSteps > 2000) {
          throw new Error('VideoEncoder kuyruğu boşalmadı (zaman aşımı).');
        }
      }

      if (encoderError) {
        throw new Error(encoderError);
      }

      const drawStart = now();
      surface.drawFrame(i, frameCount);
      drawMs += Math.max(0, now() - drawStart);

      const timestampUs = Math.round((i * 1_000_000) / profile.framerate);
      const frame = createFrame(surface.canvas, timestampUs, frameDurationUs);
      try {
        encoder.encode(frame, { keyFrame: i % profile.framerate === 0 });
        encodedFrames += 1;
      } finally {
        frame.close();
      }

      if ((i + 1) % 10 === 0 || i === frameCount - 1) {
        onFrameProgress?.(i + 1, frameCount);
        await yieldFrame();
      }
    }

    const flushStart = now();
    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('VideoEncoder.flush zaman aşımı (15 sn)')), 15_000)
      ),
    ]);
    flushMs = Math.max(0, now() - flushStart);

    if (encoderError) {
      throw new Error(encoderError);
    }
    if (chunksEmitted <= 0) {
      throw new Error('Encoder 0 video chunk üretti.');
    }

    const totalMs = Math.max(0.01, now() - startMs);
    const fps = Number((encodedFrames / (totalMs / 1000)).toFixed(2));

    return {
      ok: true,
      encodedFrames,
      totalMs: Number(totalMs.toFixed(1)),
      drawMs: Number(drawMs.toFixed(1)),
      flushMs: Number(flushMs.toFixed(1)),
      fps,
      chunksEmitted,
      keyFramesEmitted,
      totalBytes,
      error: null,
    };
  } catch (err) {
    const totalMs = Math.max(0.01, now() - startMs);
    return {
      ok: false,
      encodedFrames,
      totalMs: Number(totalMs.toFixed(1)),
      drawMs: Number(drawMs.toFixed(1)),
      flushMs: Number(flushMs.toFixed(1)),
      fps: encodedFrames > 0 ? Number((encodedFrames / (totalMs / 1000)).toFixed(2)) : 0,
      chunksEmitted,
      keyFramesEmitted,
      totalBytes,
      error: encoderError || formatErrorMessage(err),
    };
  } finally {
    if (encoder) {
      try {
        if (encoder.state !== 'closed') {
          encoder.close();
        }
      } catch {
        // Ignore cleanup close error
      }
    }
  }
}

export async function runCanvasEncodeBenchmark(params: {
  profile: VideoProfileSpec;
  probe: VideoProfileProbeResult;
  frameCount?: number;
  signal?: AbortSignal;
  onFrameProgress?: (done: number, total: number) => void;
  deps?: WebCodecsTestDeps;
}): Promise<CanvasBenchmarkResult> {
  const { profile, probe, frameCount = WEBCODECS_BENCHMARK_FRAME_COUNT, signal, onFrameProgress, deps } = params;
  const hasVideoFrame = deps?.hasVideoFrame ?? typeof VideoFrame !== 'undefined';

  if (!probe.apiAvailable || !hasVideoFrame) {
    return {
      profileId: profile.id,
      label: profile.label,
      width: profile.width,
      height: profile.height,
      targetFrames: frameCount,
      encodedFrames: 0,
      ok: false,
      skippedReason: 'WebCodecs VideoEncoder / VideoFrame API mevcut değil',
      error: 'WebCodecs desteklenmiyor.',
      codecUsed: null,
      hardwareAccelerationUsed: null,
      fellBackToSoftware: false,
      hardwareFailureReason: null,
      totalMs: 0,
      drawMs: 0,
      flushMs: 0,
      fps: 0,
      chunksEmitted: 0,
      keyFramesEmitted: 0,
      totalBytes: 0,
    };
  }

  if (!probe.supported || !probe.bestCodec || !probe.bestHardwareAcceleration) {
    return {
      profileId: profile.id,
      label: profile.label,
      width: profile.width,
      height: profile.height,
      targetFrames: frameCount,
      encodedFrames: 0,
      ok: false,
      skippedReason: `${profile.label} için desteklenen H.264 yapılandırması bulunamadı`,
      error: null,
      codecUsed: null,
      hardwareAccelerationUsed: null,
      fellBackToSoftware: false,
      hardwareFailureReason: null,
      totalMs: 0,
      drawMs: 0,
      flushMs: 0,
      fps: 0,
      chunksEmitted: 0,
      keyFramesEmitted: 0,
      totalBytes: 0,
    };
  }

  const primaryPass = await runSingleEncodePass({
    profile,
    codec: probe.bestCodec,
    hardwareAcceleration: probe.bestHardwareAcceleration,
    frameCount,
    signal,
    onFrameProgress,
    deps,
  });

  if (primaryPass.ok || signal?.aborted) {
    return {
      profileId: profile.id,
      label: profile.label,
      width: profile.width,
      height: profile.height,
      targetFrames: frameCount,
      encodedFrames: primaryPass.encodedFrames,
      ok: primaryPass.ok,
      skippedReason: null,
      error: primaryPass.error,
      codecUsed: probe.bestCodec,
      hardwareAccelerationUsed: probe.bestHardwareAcceleration,
      fellBackToSoftware: false,
      hardwareFailureReason: null,
      totalMs: primaryPass.totalMs,
      drawMs: primaryPass.drawMs,
      flushMs: primaryPass.flushMs,
      fps: primaryPass.fps,
      chunksEmitted: primaryPass.chunksEmitted,
      keyFramesEmitted: primaryPass.keyFramesEmitted,
      totalBytes: primaryPass.totalBytes,
    };
  }

  // If prefer-hardware or no-preference failed at runtime, test prefer-software fallback when available
  const swFallbackAttempt = probe.attempts.find(
    (a) => a.supported && a.hardwareAcceleration === 'prefer-software'
  );
  if (
    probe.bestHardwareAcceleration !== 'prefer-software' &&
    swFallbackAttempt
  ) {
    const swPass = await runSingleEncodePass({
      profile,
      codec: swFallbackAttempt.codec,
      hardwareAcceleration: 'prefer-software',
      frameCount,
      signal,
      onFrameProgress,
      deps,
    });

    return {
      profileId: profile.id,
      label: profile.label,
      width: profile.width,
      height: profile.height,
      targetFrames: frameCount,
      encodedFrames: swPass.encodedFrames,
      ok: swPass.ok,
      skippedReason: null,
      error: swPass.error,
      codecUsed: swFallbackAttempt.codec,
      hardwareAccelerationUsed: 'prefer-software',
      fellBackToSoftware: true,
      hardwareFailureReason: primaryPass.error,
      totalMs: swPass.totalMs,
      drawMs: swPass.drawMs,
      flushMs: swPass.flushMs,
      fps: swPass.fps,
      chunksEmitted: swPass.chunksEmitted,
      keyFramesEmitted: swPass.keyFramesEmitted,
      totalBytes: swPass.totalBytes,
    };
  }

  return {
    profileId: profile.id,
    label: profile.label,
    width: profile.width,
    height: profile.height,
    targetFrames: frameCount,
    encodedFrames: primaryPass.encodedFrames,
    ok: false,
    skippedReason: null,
    error: primaryPass.error,
    codecUsed: probe.bestCodec,
    hardwareAccelerationUsed: probe.bestHardwareAcceleration,
    fellBackToSoftware: false,
    hardwareFailureReason: null,
    totalMs: primaryPass.totalMs,
    drawMs: primaryPass.drawMs,
    flushMs: primaryPass.flushMs,
    fps: primaryPass.fps,
    chunksEmitted: primaryPass.chunksEmitted,
    keyFramesEmitted: primaryPass.keyFramesEmitted,
    totalBytes: primaryPass.totalBytes,
  };
}

function summarizeSupportedCodecs(probe: VideoProfileProbeResult): string {
  const passed = probe.attempts.filter((a) => a.supported);
  if (passed.length === 0) return 'Yok';
  return passed.map((a) => `${a.codec}[${a.hardwareAcceleration}]`).join(', ');
}

export function formatWebCodecsExportTestReport(
  report: Omit<WebCodecsExportTestReport, 'reportText'>
): string {
  const env = report.environment;
  const lines: string[] = [
    '=== WERO STUDIO EXPORT (WEBCODECS) TEST RAPORU ===',
    `Tarih: ${env.timestampIso}`,
    `Uygulama Sürümü: ${env.appVersion}`,
    `Durum: ${report.cancelled ? 'İPTAL EDİLDİ' : 'TAMAMLANDI'} (Toplam: ${(report.durationTotalMs / 1000).toFixed(2)} sn)`,
    '',
    '--- CİHAZ & WEBVIEW ORTAMI ---',
    `SecureContext: ${env.isSecureContext ? 'EVET' : 'HAYIR'} (${env.origin})`,
    `CPU Çekirdek: ${env.hardwareConcurrency ?? 'Bilinmiyor'} | RAM: ${env.deviceMemoryGb != null ? `${env.deviceMemoryGb} GB` : 'Bilinmiyor'}`,
    `API Varlığı: VideoEncoder=${env.hasVideoEncoder ? 'VAR' : 'YOK'}, VideoFrame=${env.hasVideoFrame ? 'VAR' : 'YOK'}, AudioEncoder=${env.hasAudioEncoder ? 'VAR' : 'YOK'}, AudioData=${env.hasAudioData ? 'VAR' : 'YOK'}, OffscreenCanvas=${env.hasOffscreenCanvas ? 'VAR' : 'YOK'}`,
    `UserAgent: ${env.userAgent}`,
    '',
    '--- VIDEOENCODER H.264 DESTEĞİ ---',
  ];

  for (const probe of [report.video720p30, report.video1080p30]) {
    lines.push(
      `[${probe.id}] ${probe.supported ? 'DESTEKLENİYOR' : 'DESTEKLENMİYOR'} | HW: ${probe.hardwareSupported ? 'EVET' : 'HAYIR'} | SW: ${probe.softwareSupported ? 'EVET' : 'HAYIR'} | Auto: ${probe.noPreferenceSupported ? 'EVET' : 'HAYIR'}`
    );
    lines.push(
      `  En iyi aday: ${probe.bestCodec ?? '-'} (${probe.bestHardwareAcceleration ?? '-'})`
    );
    lines.push(`  Geçenler: ${summarizeSupportedCodecs(probe)}`);
  }

  lines.push('', '--- AUDIOENCODER AAC (mp4a.40.2) DESTEĞİ ---');
  lines.push(
    `API: ${report.audioAac.apiAvailable ? 'VAR' : 'YOK'} | Genel Destek: ${report.audioAac.supported ? 'EVET' : 'HAYIR'} | Canlı Encode: ${
      !report.audioAac.liveEncodeAttempted
        ? 'ATLANDI'
        : report.audioAac.liveEncodeOk
          ? `BAŞARILI (${report.audioAac.liveChunksEmitted} chunk, ${report.audioAac.liveBytesEmitted} bayt)`
          : `BAŞARISIZ (${report.audioAac.liveError || 'bilinmeyen hata'})`
    }`
  );
  for (const p of report.audioAac.profiles) {
    lines.push(
      `  - ${p.label}: ${p.supported ? 'EVET' : 'HAYIR'}${p.error ? ` (${p.error})` : ''}`
    );
  }

  lines.push('', '--- CANVAS -> VIDEOENCODER BENCHMARK (150 KARE) ---');
  if (report.benchmarks.length === 0) {
    lines.push('Benchmark çalıştırılmadı.');
  } else {
    for (const b of report.benchmarks) {
      if (b.skippedReason) {
        lines.push(`[${b.profileId}] ATLANDI: ${b.skippedReason}`);
        continue;
      }
      const statusLabel = b.ok ? 'BAŞARILI' : 'BAŞARISIZ';
      lines.push(
        `[${b.profileId}] ${statusLabel} | ${b.encodedFrames}/${b.targetFrames} kare | Süre: ${b.totalMs.toFixed(1)} ms (${(b.totalMs / 1000).toFixed(2)} sn) | Hız: ${b.fps.toFixed(2)} fps`
      );
      lines.push(
        `  Detay: Çizim=${b.drawMs.toFixed(1)} ms | Flush=${b.flushMs.toFixed(1)} ms | Mod=${b.codecUsed ?? '-'}/${b.hardwareAccelerationUsed ?? '-'} | Chunks=${b.chunksEmitted} (Key=${b.keyFramesEmitted}) | Boyut=${(b.totalBytes / 1024).toFixed(1)} KB`
      );
      if (b.fellBackToSoftware && b.hardwareFailureReason) {
        lines.push(`  Not: Donanım modu başarısız oldu (${b.hardwareFailureReason}), yazılıma düşüldü.`);
      }
      if (!b.ok && b.error) {
        lines.push(`  Hata: ${b.error}`);
      }
    }
  }

  return lines.join('\n');
}

export async function runFullWebCodecsExportTest(
  options: RunWebCodecsExportTestOptions = {}
): Promise<WebCodecsExportTestReport> {
  const {
    frameCount = WEBCODECS_BENCHMARK_FRAME_COUNT,
    benchmarkTarget = 'both',
    signal,
    onProgress,
    deps,
  } = options;

  const now = deps?.now ?? defaultNow;
  const startedAt = now();
  const environment = collectEnvironmentInfo(deps);

  onProgress?.({
    phase: 'probe',
    message: 'VideoEncoder H.264 720p30 ve 1080p30 desteği kontrol ediliyor…',
    percent: 8,
  });

  const video720p30 = await probeH264Profile(VIDEO_TEST_PROFILES['720p30'], deps);
  const video1080p30 = await probeH264Profile(VIDEO_TEST_PROFILES['1080p30'], deps);

  onProgress?.({
    phase: 'audio',
    message: 'AudioEncoder AAC (mp4a.40.2) desteği ve canlı kodlama test ediliyor…',
    percent: 22,
  });

  const audioAac = await probeAudioAac(deps);

  const benchmarksToRun: Array<{ spec: VideoProfileSpec; probe: VideoProfileProbeResult }> = [];
  if (benchmarkTarget === 'both' || benchmarkTarget === '720p30') {
    benchmarksToRun.push({ spec: VIDEO_TEST_PROFILES['720p30'], probe: video720p30 });
  }
  if (benchmarkTarget === 'both' || benchmarkTarget === '1080p30') {
    benchmarksToRun.push({ spec: VIDEO_TEST_PROFILES['1080p30'], probe: video1080p30 });
  }

  const benchmarks: CanvasBenchmarkResult[] = [];
  const totalPasses = Math.max(1, benchmarksToRun.length);

  for (let idx = 0; idx < benchmarksToRun.length; idx++) {
    if (signal?.aborted) break;
    const item = benchmarksToRun[idx];
    const basePercent = 25 + Math.round((idx / totalPasses) * 70);
    const spanPercent = Math.round(70 / totalPasses);

    onProgress?.({
      phase: 'benchmark',
      profileId: item.spec.id,
      frameCurrent: 0,
      frameTotal: frameCount,
      message: `${item.spec.id} için ${frameCount} kare canvas encode testi çalışıyor…`,
      percent: basePercent,
    });

    const result = await runCanvasEncodeBenchmark({
      profile: item.spec,
      probe: item.probe,
      frameCount,
      signal,
      deps,
      onFrameProgress: (done, total) => {
        onProgress?.({
          phase: 'benchmark',
          profileId: item.spec.id,
          frameCurrent: done,
          frameTotal: total,
          message: `${item.spec.id} encode ediliyor: ${done}/${total} kare…`,
          percent: Math.min(96, basePercent + Math.round((done / Math.max(1, total)) * spanPercent)),
        });
      },
    });
    benchmarks.push(result);
  }

  const durationTotalMs = Math.max(0, now() - startedAt);
  const cancelled = Boolean(signal?.aborted);

  const partial: Omit<WebCodecsExportTestReport, 'reportText'> = {
    environment,
    video720p30,
    video1080p30,
    audioAac,
    benchmarks,
    cancelled,
    durationTotalMs: Number(durationTotalMs.toFixed(1)),
  };

  const reportText = formatWebCodecsExportTestReport(partial);

  onProgress?.({
    phase: 'done',
    message: cancelled ? 'Test iptal edildi.' : 'Export testi tamamlandı.',
    percent: 100,
  });

  return {
    ...partial,
    reportText,
  };
}
