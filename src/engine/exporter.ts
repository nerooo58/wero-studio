import {
  HARDWARE_BLOCKED_ENCODER_NOTICE,
  type AppEncoderSettings,
  type EncoderSettingsStoreAdapter,
  getCurrentAppVersion,
  isHardwareEncoderBlockedForVersion,
  loadAppEncoderSettings,
} from '../storage/studioStorage';
import type { ExportFps, ExportResolution, ProjectSettings, SceneTiming, VideoFormat } from '../types';
import type { MediaAssetEntry } from '../scenes/common';
import type { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import type { MediaItem } from '../types';
import { renderFrame } from './renderer';

function getExportDimensions(
  format: VideoFormat,
  resolution: ExportResolution
): { width: number; height: number } {
  const shortSide =
    resolution === '4k'
      ? 2160
      : resolution === '2k'
        ? 1440
        : resolution === '1080p'
          ? 1080
          : 720;
  const longSide = Math.round((shortSide * 16) / 9);
  return format === '9:16'
    ? { width: shortSide, height: longSide }
    : { width: longSide, height: shortSide };
}

export const ALL_ENCODERS_FAILED_ERROR =
  'Video kodlayıcı (donanım ve yazılım modları) başlatılamadı.';

export const SOFTWARE_FALLBACK_ENCODER_NOTICE =
  'Donanım video kodlayıcı başlatılamadığı için yazılım kodlayıcıya geçildi.';

export type HardwareAccelPreference = 'prefer-hardware' | 'no-preference' | 'prefer-software';

export interface VideoEncoderProbeHooks {
  appVersion?: string;
  encoderSettingsStore?: EncoderSettingsStoreAdapter;
  isConfigSupported?: (config: VideoEncoderConfig) => Promise<VideoEncoderSupport>;
  createVideoEncoder?: (init: VideoEncoderInit) => VideoEncoder;
  createSyntheticFrame?: (
    width: number,
    height: number,
    timestampUs: number,
    durationUs: number
  ) => VideoFrame;
  smokeTestFrameCount?: number;
}

export interface SyntheticSmokeTestResult {
  ok: boolean;
  chunksEmitted: number;
  error?: string;
}

export interface VerifiedVideoEncoderResult {
  config: VideoEncoderConfig;
  hardwareAcceleration: HardwareAccelPreference;
  fellBackToSoftware: boolean;
  hardwareBlocked: boolean;
  notice: string | null;
}

function defaultCreateSyntheticFrame(
  width: number,
  height: number,
  timestampUs: number,
  durationUs: number
): VideoFrame {
  const w = Math.max(16, width);
  const h = Math.max(16, height);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#111827';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 0, Math.min(32, w), Math.min(32, h));
  }
  return new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
}

function safeCloseEncoder(encoder: VideoEncoder | null): void {
  if (!encoder) return;
  try {
    if (encoder.state !== 'closed') {
      encoder.close();
    }
  } catch {
    // ignore close race
  }
}

export async function runSyntheticEncoderSmokeTest(
  config: VideoEncoderConfig,
  hooks: VideoEncoderProbeHooks = {}
): Promise<SyntheticSmokeTestResult> {
  const createEncoder =
    hooks.createVideoEncoder ??
    ((init: VideoEncoderInit) => new VideoEncoder(init));
  const createFrame = hooks.createSyntheticFrame ?? defaultCreateSyntheticFrame;
  const frameCount = Math.max(3, Math.min(5, hooks.smokeTestFrameCount ?? 4));
  const fps = Math.max(1, Math.round(config.framerate || 30));
  const frameDurationUs = Math.round(1_000_000 / fps);

  let chunksEmitted = 0;
  let fatalError: string | null = null;
  let encoder: VideoEncoder | null = null;

  try {
    encoder = createEncoder({
      output: () => {
        chunksEmitted += 1;
      },
      error: (err) => {
        fatalError = err instanceof Error ? err.message : String(err);
      },
    });

    encoder.configure(config);

    for (let i = 0; i < frameCount; i += 1) {
      if (fatalError || encoder.state === 'closed') break;
      const frame = createFrame(
        config.width,
        config.height,
        i * frameDurationUs,
        frameDurationUs
      );
      try {
        encoder.encode(frame, { keyFrame: i === 0 });
      } finally {
        try {
          frame.close();
        } catch {
          // ignore
        }
      }
    }

    if (fatalError || encoder.state === 'closed') {
      return { ok: false, chunksEmitted, error: fatalError ?? 'Encoder closed unexpectedly' };
    }

    await encoder.flush();

    if (fatalError || chunksEmitted <= 0) {
      return {
        ok: false,
        chunksEmitted,
        error: fatalError ?? 'Encoder emitted zero chunks',
      };
    }

    return { ok: true, chunksEmitted };
  } catch (err) {
    return {
      ok: false,
      chunksEmitted,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    safeCloseEncoder(encoder);
  }
}

async function readSettingsSafe(
  store?: EncoderSettingsStoreAdapter
): Promise<AppEncoderSettings | null> {
  try {
    if (store) {
      const partial = await store.read();
      return {
        encoderProbeInFlight: Boolean(partial?.encoderProbeInFlight),
        encoderProbeAppVersion: partial?.encoderProbeAppVersion ?? null,
        encoderHardwareBlocked: Boolean(partial?.encoderHardwareBlocked),
        encoderBlockedAppVersion: partial?.encoderBlockedAppVersion ?? null,
        encoderHardwareVerifiedVersion: partial?.encoderHardwareVerifiedVersion ?? null,
        updatedAt: partial?.updatedAt ?? Date.now(),
      };
    }
    return await loadAppEncoderSettings();
  } catch {
    return null;
  }
}

async function writeSettingsSafe(
  store: EncoderSettingsStoreAdapter | undefined,
  state: AppEncoderSettings
): Promise<void> {
  if (!store) return;
  try {
    await store.write(state);
  } catch {
    // ignore persistence failures during probe
  }
}

export async function probeVideoEncoderConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  preferSoftwareOnly = false,
  requireAlpha = false,
  hooks: VideoEncoderProbeHooks = {}
): Promise<VerifiedVideoEncoderResult | null> {
  const appVersion = hooks.appVersion ?? getCurrentAppVersion();
  const isSupportedFn =
    hooks.isConfigSupported ??
    (typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function'
      ? (cfg: VideoEncoderConfig) => VideoEncoder.isConfigSupported(cfg)
      : null);

  if (!isSupportedFn) return null;

  const settings = await readSettingsSafe(hooks.encoderSettingsStore);
  const hardwareBlocked = Boolean(
    settings && isHardwareEncoderBlockedForVersion(settings, appVersion)
  );
  const skipHardware = preferSoftwareOnly || hardwareBlocked;

  const candidates: HardwareAccelPreference[] = skipHardware
    ? ['prefer-software']
    : ['prefer-hardware', 'no-preference', 'prefer-software'];

  const codec = requireAlpha ? 'vp09.00.41.08' : width >= 1920 || height >= 1920 ? 'avc1.64002a' : 'avc1.42001f';

  for (const hw of candidates) {
    const baseCfg: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: hw,
    };

    let support: VideoEncoderSupport;
    try {
      support = await isSupportedFn(baseCfg);
    } catch {
      continue;
    }
    if (!support?.supported) continue;

    const candidateCfg: VideoEncoderConfig = {
      ...(support.config ?? baseCfg),
      hardwareAcceleration: hw,
    };

    const isHardwareAttempt = hw === 'prefer-hardware';
    if (isHardwareAttempt && settings && hooks.encoderSettingsStore) {
      await writeSettingsSafe(hooks.encoderSettingsStore, {
        ...settings,
        encoderProbeInFlight: true,
        encoderProbeAppVersion: appVersion,
        updatedAt: Date.now(),
      });
    }

    const smoke = await runSyntheticEncoderSmokeTest(candidateCfg, hooks);

    if (isHardwareAttempt && settings && hooks.encoderSettingsStore) {
      await writeSettingsSafe(hooks.encoderSettingsStore, {
        ...settings,
        encoderProbeInFlight: false,
        encoderProbeAppVersion: null,
        encoderHardwareBlocked: smoke.ok ? false : settings.encoderHardwareBlocked,
        encoderBlockedAppVersion: smoke.ok ? null : settings.encoderBlockedAppVersion,
        encoderHardwareVerifiedVersion: smoke.ok
          ? appVersion
          : settings.encoderHardwareVerifiedVersion,
        updatedAt: Date.now(),
      });
    }

    if (!smoke.ok) continue;

    const fellBackToSoftware = !skipHardware && hw === 'prefer-software';
    const notice = hardwareBlocked
      ? HARDWARE_BLOCKED_ENCODER_NOTICE
      : fellBackToSoftware
        ? SOFTWARE_FALLBACK_ENCODER_NOTICE
        : null;

    return {
      config: candidateCfg,
      hardwareAcceleration: hw,
      fellBackToSoftware: fellBackToSoftware || hardwareBlocked,
      hardwareBlocked,
      notice,
    };
  }

  return null;
}

export async function requireVerifiedVideoEncoderConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  preferSoftwareOnly = false,
  requireAlpha = false,
  hooks: VideoEncoderProbeHooks = {}
): Promise<VerifiedVideoEncoderResult> {
  const result = await probeVideoEncoderConfig(
    width,
    height,
    fps,
    bitrate,
    preferSoftwareOnly,
    requireAlpha,
    hooks
  );
  if (!result) {
    throw new Error(ALL_ENCODERS_FAILED_ERROR);
  }
  return result;
}

export interface ExportVideoRealTimeOptions {
  timings: SceneTiming[];
  settings: ProjectSettings;
  totalDuration: number;
  mediaMap: Map<string, MediaAssetEntry>;
  masterAudioEl?: HTMLAudioElement | null;
  hasAnyAudio?: boolean;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  speechClips?: SpeechClip[];
  mediaItems?: MediaItem[];
  signal?: AbortSignal;
  onProgress?: (info: {
    progress: number;
    currentTime: number;
    stageLabel?: string;
    mimeType: string;
    extension: 'mp4' | 'webm';
    notice?: string;
  }) => void;
}

export interface ExportVideoRealTimeResult {
  blob: Blob;
  url: string;
  fileName: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  actualResolution: ExportResolution;
  actualFps: ExportFps;
  downgradeNotice?: string | null;
}

/**
 * Lightweight browser preview fallback used only outside Android native runtime.
 */
export async function exportVideoRealTime(
  options: ExportVideoRealTimeOptions
): Promise<ExportVideoRealTimeResult> {
  const safeDuration = Math.max(0.2, options.totalDuration || 1);
  const fps: ExportFps = options.settings.exportFps ?? 30;
  const actualResolution: ExportResolution = options.settings.exportResolution ?? '720p';
  const dims = getExportDimensions(options.settings.format, actualResolution);

  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('Bu ortamda video dışa aktarma desteklenmiyor.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Önizleme çizim alanı oluşturulamadı.');
  }

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: Blob[] = [];

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Web önizleme kaydı başarısız oldu.'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });

  recorder.start(250);
  const startedAt = performance.now();

  while (true) {
    if (options.signal?.aborted) {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
      throw new Error('Dışa aktarma iptal edildi.');
    }
    const elapsed = (performance.now() - startedAt) / 1000;
    const t = Math.min(safeDuration, elapsed);
    renderFrame({
      ctx,
      timings: options.timings,
      settings: options.settings,
      time: t,
      mediaMap: options.mediaMap,
      frequencyData: null,
      hasAudioSource: Boolean(options.hasAnyAudio),
      isPlaying: true,
      subtitles: options.subtitles,
      subtitleStyle: options.subtitleStyle,
      showEndScreenGuides: false,
    });
    const progress = Math.min(99, Math.round((t / safeDuration) * 100));
    options.onProgress?.({
      progress,
      currentTime: t,
      stageLabel: 'Web önizleme hazırlanıyor...',
      mimeType,
      extension: 'webm',
    });
    if (elapsed >= safeDuration) break;
    await new Promise((r) => window.setTimeout(r, Math.max(16, Math.round(1000 / fps))));
  }

  recorder.stop();
  const blob = await stopPromise;
  stream.getTracks().forEach((tr) => tr.stop());
  const url = URL.createObjectURL(blob);

  options.onProgress?.({
    progress: 100,
    currentTime: safeDuration,
    stageLabel: 'Tamamlandı',
    mimeType,
    extension: 'webm',
  });

  return {
    blob,
    url,
    fileName: `wero-preview-${Date.now()}.webm`,
    mimeType,
    extension: 'webm',
    actualResolution,
    actualFps: fps,
    downgradeNotice: null,
  };
}
