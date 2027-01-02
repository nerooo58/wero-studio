import { Capacitor, registerPlugin } from '@capacitor/core';
import { Share } from '@capacitor/share';
import {
  ALL_FORMATS,
  AppendOnlyStreamTarget,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  CanvasSource,
  Input,
  InputAudioTrack,
  Mp4OutputFormat,
  Output,
  Quality,
  UrlSource,
  VideoSampleSink,
  canEncodeAudio,
} from 'mediabunny';
import {
  MediaItem,
  MusicDropWindow,
  ProjectSettings,
  SceneTiming,
  SfxEvent,
  SfxType,
  VideoFormat,
  getExportOutputResolution,
  getExportVideoBitrate,
  getResolution,
} from '../types';
import { MediaAssetEntry } from '../scenes/common';
import { getActiveMediaPlaybackMap, getResolvedMediaSlots } from '../scenes/mediaSlots';
import { computeOfflineFrequencyData, resolvePlayableVideoUrl } from './exportHelpers';
import { releaseRendererScratchBuffers, renderFrame } from './renderer';
import { resolveSceneAtTime } from './timeline';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import {
  clearCachedAudioBuffer,
  decodeMediaToAudioBuffer,
  getCachedAudioBuffer,
} from '../subtitles/audioAnalysis';
import { applyBgMusicEnvelopeToGain } from './bgMusicMix';
import { computeNormalizedSpeechGain, createBroadcastSpeechLimiter } from './audioLoudness';
import {
  BG_MUSIC_AUTO_BASE_VOLUME,
  dbToLinear,
  detectMusicDropWindows,
  generateTimelineSfxEvents,
  synthesizeSfxPcmSamples,
} from '../audio/sfxEngine';
import { getCurrentAppVersion } from '../storage/studioStorage';
import { keepScreenAwake } from './keepScreenAwake';

export const NEW_EXPORT_FPS = 30 as const;
export const NEW_EXPORT_RESOLUTION = '720p' as const;
const STREAM_WRITE_SLICE_BYTES = 256 * 1024;
export const AUDIO_CHUNK_FRAMES = 1024;
export const AUDIO_RENDER_CHUNK_SEC = 10;
export const AUDIO_PREROLL_SEC = 0.25;

export type NewExportQualityId = '720p30' | '1080p30' | '1080p60';
export const NEW_EXPORT_DEFAULT_QUALITY: NewExportQualityId = '720p30';
export const NEW_EXPORT_QUALITY_ORDER: readonly NewExportQualityId[] = [
  '720p30',
  '1080p30',
  '1080p60',
] as const;

export interface NewExportQualitySpec {
  id: NewExportQualityId;
  resolution: '720p' | '1080p';
  fps: 30 | 60;
  label: string;
  isDefault: boolean;
}

export const NEW_EXPORT_QUALITY_SPECS: Record<NewExportQualityId, NewExportQualitySpec> = {
  '720p30': {
    id: '720p30',
    resolution: '720p',
    fps: 30,
    label: '720p 30 FPS',
    isDefault: true,
  },
  '1080p30': {
    id: '1080p30',
    resolution: '1080p',
    fps: 30,
    label: '1080p 30 FPS',
    isDefault: false,
  },
  '1080p60': {
    id: '1080p60',
    resolution: '1080p',
    fps: 60,
    label: '1080p 60 FPS',
    isDefault: false,
  },
};

export interface ResolvedNewExportQualityConfig {
  id: NewExportQualityId;
  label: string;
  isDefault: boolean;
  format: VideoFormat;
  resolution: '720p' | '1080p';
  fps: 30 | 60;
  width: number;
  height: number;
  bitrate: number;
  bitrateMbps: number;
  minAvcLevelHex: string;
  minAvcLevelLabel: string;
  maxEncoderQueueSize: number;
}

interface MediaGalleryBridge {
  openVideoStream(options: { fileName: string; mimeType: string }): Promise<{ sessionId: string }>;
  writeVideoChunk(options: { sessionId: string; data: string }): Promise<{ bytesWritten: number }>;
  finishVideoStream(options: { sessionId: string }): Promise<{
    uri: string;
    savedLocation: string;
    bytesWritten: number;
    remuxed?: boolean;
    remuxStatus?: string;
    remuxError?: string;
  }>;
  abortVideoStream(options: { sessionId: string }): Promise<{ aborted: boolean }>;
  setKeepScreenOn?(options: { enabled: boolean }): Promise<{ active: boolean }>;
}

const MediaGalleryNative = registerPlugin<MediaGalleryBridge>('MediaGallery');

export interface NewExportProgressInfo {
  stageLabel: string;
  progress: number;
  currentFrame: number;
  totalFrames: number;
  currentTime: number;
  totalDuration: number;
  bytesWritten: number;
  elapsedMs: number;
  fpsActual: number;
  keepScreenAwakeActive: boolean;
  warnings?: string[];
}

export interface NewExportTimingProfile {
  videoDecodeMs: number;
  audioMs: number;
  renderFrameMs: number;
  encodeMs: number;
  diskWriteMs: number;
  totalMs: number;
  videoDecodePct: number;
  audioPct: number;
  renderFramePct: number;
  encodePct: number;
  diskWritePct: number;
}

export interface NewExportResult {
  fileName: string;
  mimeType: string;
  quality: NewExportQualityId;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  totalFrames: number;
  encodedFrames: number;
  durationSec: number;
  bytesWritten: number;
  elapsedMs: number;
  isNativeAndroid: boolean;
  nativeUri: string | null;
  previewUrl: string | null;
  savedLocation: string | null;
  blobUrl: string | null;
  blob: Blob | null;
  codecUsed: string | null;
  hardwareAccelerationUsed: HardwareAcceleration | null;
  profile: NewExportTimingProfile;
  remuxed: boolean;
  remuxStatus: string;
  remuxError: string | null;
  audioEncoded: boolean;
  audioWarning: string | null;
  warnings: string[];
  logText: string;
}

export class NewExportCancelledError extends Error {
  constructor(message = 'Export kullanıcı tarafından iptal edildi.') {
    super(message);
    this.name = 'NewExportCancelledError';
  }
}

export class NewExportFailureError extends Error {
  readonly errorLog: string;

  constructor(message: string, errorLog: string) {
    super(message);
    this.name = 'NewExportFailureError';
    this.errorLog = errorLog;
  }
}

export interface NewExportDiskSink {
  writeChunk: (chunk: Uint8Array) => Promise<void>;
  finish: () => Promise<{
    uri: string | null;
    savedLocation: string | null;
    bytesWritten: number;
    blob: Blob | null;
    remuxed?: boolean;
    remuxStatus?: string;
    remuxError?: string;
  }>;
  abort: () => Promise<void>;
}

export interface DecodableVideoSampleLike {
  timestamp: number;
  duration: number;
  rotation: number;
  flip: boolean;
  displayWidth: number;
  displayHeight: number;
  toVideoFrame: () => VideoFrame;
  toCanvasImageSource: () => CanvasImageSource;
  draw: (
    context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    dx: number,
    dy: number,
    dWidth?: number,
    dHeight?: number
  ) => void;
  close: () => void;
}

export interface SequentialVideoSampleStream {
  width: number;
  height: number;
  codecLabel?: string;
  iterator: AsyncIterator<DecodableVideoSampleLike, void, unknown>;
  dispose: () => Promise<void> | void;
}

export type OpenSequentialVideoStreamFn = (
  mediaId: string,
  startOffsetSec: number
) => Promise<SequentialVideoSampleStream | null>;

export interface NewExportHooks {
  isNativeAndroid?: () => boolean;
  openNativeGallerySink?: (fileName: string, mimeType: string) => NewExportDiskSink;
  setKeepScreenOn?: (enabled: boolean) => Promise<boolean>;
  openShareSheet?: (uri: string, fileName: string) => Promise<void>;
  probeVideoConfig?: (
    width: number,
    height: number,
    fps: number,
    bitrate: number
  ) => Promise<{ codec: string; hardwareAcceleration: HardwareAcceleration } | null>;
  canEncodeAac?: (sampleRate: number) => Promise<boolean>;
  openSequentialVideoStream?: OpenSequentialVideoStreamFn;
  offlineAudioContextClass?: typeof OfflineAudioContext;
  decodeAudioBuffer?: (mediaId: string, url: string) => Promise<AudioBuffer>;
  maxEncoderQueueSize?: number;
  now?: () => number;
}

export interface NewExportOptions {
  timings: SceneTiming[];
  settings: ProjectSettings;
  totalDuration: number;
  quality?: NewExportQualityId;
  mediaMap: Map<string, MediaAssetEntry>;
  masterAudioEl: HTMLAudioElement | null;
  hasAnyAudio: boolean;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  speechClips?: SpeechClip[];
  mediaItems?: MediaItem[];
  sfxEvents?: SfxEvent[];
  musicDrops?: MusicDropWindow[];
  openShareSheet?: boolean;
  loadMediaBlobById?: (
    mediaId: string
  ) => Promise<{ blob: Blob; mimeType?: string; kind?: 'image' | 'video' | 'audio' } | null>;
  signal: AbortSignal;
  onProgress: (info: NewExportProgressInfo) => void;
  hooks?: NewExportHooks;
}

export function buildNewExportFileName(
  format: VideoFormat,
  date = new Date(),
  quality: NewExportQualityId = NEW_EXPORT_DEFAULT_QUALITY
): string {
  const stamp = date.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const formatSlug = format === '16:9' ? '16x9' : '9x16';
  const spec = NEW_EXPORT_QUALITY_SPECS[quality] ?? NEW_EXPORT_QUALITY_SPECS[NEW_EXPORT_DEFAULT_QUALITY];
  return `wero-${formatSlug}-${spec.resolution}-${spec.fps}fps-${stamp}.mp4`;
}

function buildTimingProfile(
  raw: {
    videoDecodeMs: number;
    audioMs: number;
    renderFrameMs: number;
    encodeMs: number;
    diskWriteMs: number;
  },
  totalMs: number
): NewExportTimingProfile {
  const safeTotal = Math.max(1, totalMs);
  const toPct = (ms: number) => Number(((Math.max(0, ms) / safeTotal) * 100).toFixed(1));
  return {
    videoDecodeMs: Math.round(raw.videoDecodeMs),
    audioMs: Math.round(raw.audioMs),
    renderFrameMs: Math.round(raw.renderFrameMs),
    encodeMs: Math.round(raw.encodeMs),
    diskWriteMs: Math.round(raw.diskWriteMs),
    totalMs: Math.round(safeTotal),
    videoDecodePct: toPct(raw.videoDecodeMs),
    audioPct: toPct(raw.audioMs),
    renderFramePct: toPct(raw.renderFrameMs),
    encodePct: toPct(raw.encodeMs),
    diskWritePct: toPct(raw.diskWriteMs),
  };
}

function formatTimingProfileLines(profile: NewExportTimingProfile): string[] {
  return [
    `Video Decode: ${(profile.videoDecodeMs / 1000).toFixed(2)} sn (%${profile.videoDecodePct.toFixed(1)})`,
    `Ses (Decode+Mix+AAC): ${(profile.audioMs / 1000).toFixed(2)} sn (%${profile.audioPct.toFixed(1)})`,
    `renderFrame: ${(profile.renderFrameMs / 1000).toFixed(2)} sn (%${profile.renderFramePct.toFixed(1)})`,
    `Video Encode: ${(profile.encodeMs / 1000).toFixed(2)} sn (%${profile.encodePct.toFixed(1)})`,
    `Disk Yazma: ${(profile.diskWriteMs / 1000).toFixed(2)} sn (%${profile.diskWritePct.toFixed(1)})`,
    `Toplam Süre: ${(profile.totalMs / 1000).toFixed(2)} sn`,
  ];
}

export function buildNewExportErrorLog(context: {
  stage: string;
  error: unknown;
  fileName: string;
  quality?: NewExportQualityId;
  width: number;
  height: number;
  fps: number;
  bitrate?: number;
  totalFrames: number;
  encodedFrames: number;
  bytesWritten: number;
  elapsedMs: number;
  maxObservedQueueDepth?: number;
  backpressureWaits?: number;
  codecCandidate: { codec: string; hardwareAcceleration: HardwareAcceleration } | null;
  activeVideoEncoderConfig: VideoEncoderConfig | null;
  activeAudioEncoderConfig: AudioEncoderConfig | null;
  profile?: NewExportTimingProfile;
  warnings?: string[];
  traces: string[];
}): string {
  const err = context.error;
  const errName = err instanceof Error ? err.name : typeof err;
  const errMsg = err instanceof Error ? err.message : String(err ?? 'Bilinmeyen hata');
  const errStack = err instanceof Error && err.stack ? err.stack : '(stack yok)';
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const deviceMemory =
    nav && 'deviceMemory' in nav
      ? String((nav as Navigator & { deviceMemory?: number }).deviceMemory ?? 'bilinmiyor')
      : 'bilinmiyor';
  const cores = nav?.hardwareConcurrency ? String(nav.hardwareConcurrency) : 'bilinmiyor';
  const bitrateStr = context.bitrate
    ? ` · ${(context.bitrate / 1_000_000).toFixed(1)} Mbps`
    : '';
  const queueInfo =
    context.maxObservedQueueDepth !== undefined
      ? `Maks Encoder Kuyruğu: ${context.maxObservedQueueDepth} (Backpressure beklemeleri: ${context.backpressureWaits ?? 0})`
      : null;

  const lines = [
    '=== WERO STUDIO EXPORT HATA KAYDI ===',
    `Zaman: ${new Date().toISOString()}`,
    `Sürüm: ${getCurrentAppVersion()}`,
    `Platform: ${Capacitor.getPlatform()} (Native: ${Capacitor.isNativePlatform() ? 'Evet' : 'Hayır'})`,
    `Aşama: ${context.stage}`,
    `Hata: [${errName}] ${errMsg}`,
    `Dosya: ${context.fileName}`,
    `Kalite: ${context.quality ?? '720p30'} · ${context.width}x${context.height} @ ${context.fps} FPS${bitrateStr} (H.264 fMP4)`,
    `Kare İlerlemesi: ${context.encodedFrames}/${context.totalFrames}`,
    `Yazılan Bayt: ${context.bytesWritten}`,
    `Geçen Süre: ${(context.elapsedMs / 1000).toFixed(2)} sn`,
    ...(queueInfo ? [queueInfo] : []),
    `Aday Video Codec: ${
      context.codecCandidate
        ? `${context.codecCandidate.codec} (${context.codecCandidate.hardwareAcceleration})`
        : 'yok / doğrulanamadı'
    }`,
    `Aktif VideoEncoderConfig: ${
      context.activeVideoEncoderConfig ? JSON.stringify(context.activeVideoEncoderConfig) : 'yok'
    }`,
    `Aktif AudioEncoderConfig: ${
      context.activeAudioEncoderConfig ? JSON.stringify(context.activeAudioEncoderConfig) : 'yok'
    }`,
    `Donanım: RAM~${deviceMemory} GB · CPU=${cores} · UA=${nav?.userAgent ?? 'yok'}`,
    ...(context.profile
      ? ['', '--- Hız Ölçümü ---', ...formatTimingProfileLines(context.profile)]
      : []),
    ...(context.warnings && context.warnings.length > 0
      ? ['', '--- Uyarılar ---', ...context.warnings.map((w) => `! ${w}`)]
      : []),
    '',
    '--- Adım Geçmişi ---',
    ...context.traces.slice(-24),
    '',
    '--- Stack Trace ---',
    errStack,
  ];
  return lines.join('\n');
}

function uint8SliceToBase64(bytes: Uint8Array): string {
  const subSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += subSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + subSize));
    binary += String.fromCharCode.apply(null, slice as unknown as number[]);
  }
  return btoa(binary);
}

function sleepZero(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new NewExportCancelledError();
  }
}

function isNativeAndroidPlatform(hooks?: NewExportHooks): boolean {
  if (hooks?.isNativeAndroid) return hooks.isNativeAndroid();
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function createAndroidMediaGallerySink(
  fileName: string,
  mimeType: string
): NewExportDiskSink {
  let sessionId: string | null = null;
  let openPromise: Promise<string> | null = null;
  let totalBytes = 0;
  let finished = false;
  let aborted = false;

  const ensureSession = async (): Promise<string> => {
    if (aborted) {
      throw new NewExportCancelledError();
    }
    if (sessionId) return sessionId;
    if (!openPromise) {
      openPromise = MediaGalleryNative.openVideoStream({ fileName, mimeType }).then((res) => {
        sessionId = res.sessionId;
        return res.sessionId;
      });
    }
    return openPromise;
  };

  return {
    async writeChunk(chunk: Uint8Array): Promise<void> {
      if (chunk.byteLength === 0) return;
      const activeSessionId = await ensureSession();
      for (let offset = 0; offset < chunk.byteLength; offset += STREAM_WRITE_SLICE_BYTES) {
        if (aborted) {
          throw new NewExportCancelledError();
        }
        const end = Math.min(chunk.byteLength, offset + STREAM_WRITE_SLICE_BYTES);
        const sub = chunk.subarray(offset, end);
        const encoded = uint8SliceToBase64(sub);
        const res = await MediaGalleryNative.writeVideoChunk({
          sessionId: activeSessionId,
          data: encoded,
        });
        totalBytes = res.bytesWritten;
      }
    },
    async finish() {
      const activeSessionId = await ensureSession();
      const res = await MediaGalleryNative.finishVideoStream({ sessionId: activeSessionId });
      finished = true;
      totalBytes = res.bytesWritten || totalBytes;
      return {
        uri: res.uri,
        savedLocation: res.savedLocation,
        bytesWritten: totalBytes,
        blob: null,
        remuxed: res.remuxed,
        remuxStatus: res.remuxStatus,
        remuxError: res.remuxError,
      };
    },
    async abort(): Promise<void> {
      aborted = true;
      if (finished) return;
      const idToAbort = sessionId ?? (await openPromise?.catch(() => null));
      if (idToAbort) {
        await MediaGalleryNative.abortVideoStream({ sessionId: idToAbort }).catch(() => {});
      }
    },
  };
}

function createWebFallbackSink(mimeType: string): NewExportDiskSink {
  const chunks: ArrayBuffer[] = [];
  let totalBytes = 0;
  let aborted = false;

  return {
    async writeChunk(chunk: Uint8Array): Promise<void> {
      if (aborted) throw new NewExportCancelledError();
      if (chunk.byteLength === 0) return;
      const copy = new Uint8Array(chunk.byteLength);
      copy.set(chunk);
      chunks.push(copy.buffer);
      totalBytes += chunk.byteLength;
    },
    async finish() {
      const blob = new Blob(chunks, { type: mimeType });
      chunks.length = 0;
      return {
        uri: null,
        savedLocation: null,
        bytesWritten: totalBytes || blob.size,
        blob,
      };
    },
    async abort(): Promise<void> {
      aborted = true;
      chunks.length = 0;
    },
  };
}

async function acquireKeepScreenAwake(
  hooks?: NewExportHooks
): Promise<{ active: boolean; release: () => Promise<void> }> {
  if (!hooks?.setKeepScreenOn) {
    // Use shared ref-counted controller on real devices so overlapping exports never clear the flag early
    const handle = await keepScreenAwake.acquire();
    // Retain explicit Web Wake Lock fallback reference if controller wasn't active in a pure web browser
    let extraWakeLock: WakeLockSentinel | null = null;
    if (!handle.active && typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        extraWakeLock = await navigator.wakeLock.request('screen');
      } catch {
        extraWakeLock = null;
      }
    }
    return {
      active: handle.active || Boolean(extraWakeLock),
      release: async () => {
        if (extraWakeLock) {
          await extraWakeLock.release().catch(() => {});
          extraWakeLock = null;
        }
        await handle.release();
      },
    };
  }

  let wakeLock: WakeLockSentinel | null = null;
  let wakeLockActive = false;
  let released = false;
  const nativeActive = await hooks.setKeepScreenOn(true).catch(() => false);

  const requestWebLock = async () => {
    if (released) return;
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLockActive = true;
      } catch {
        wakeLockActive = false;
      }
    }
  };
  await requestWebLock();

  const onVisibilityChange = () => {
    if (!released && typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void hooks.setKeepScreenOn?.(true).catch(() => false);
      if (!wakeLock) {
        void requestWebLock();
      }
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const release = async () => {
    if (released) return;
    released = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (wakeLock) {
      await wakeLock.release().catch(() => {});
      wakeLock = null;
    }
    await hooks.setKeepScreenOn?.(false).catch(() => false);
  };

  return {
    active: nativeActive || wakeLockActive,
    release,
  };
}

interface AvcLevelSpec {
  levelHex: string;
  levelLabel: string;
  maxMacroblocks: number;
  maxMbPerSec: number;
  maxBitrate: number;
}

const AVC_LEVEL_SPECS: readonly AvcLevelSpec[] = [
  { levelHex: '1f', levelLabel: '3.1', maxMacroblocks: 3600, maxMbPerSec: 108_000, maxBitrate: 14_000_000 },
  { levelHex: '20', levelLabel: '3.2', maxMacroblocks: 5120, maxMbPerSec: 216_000, maxBitrate: 20_000_000 },
  { levelHex: '28', levelLabel: '4.0', maxMacroblocks: 8192, maxMbPerSec: 245_760, maxBitrate: 20_000_000 },
  { levelHex: '29', levelLabel: '4.1', maxMacroblocks: 8192, maxMbPerSec: 245_760, maxBitrate: 50_000_000 },
  { levelHex: '2a', levelLabel: '4.2', maxMacroblocks: 8704, maxMbPerSec: 522_240, maxBitrate: 50_000_000 },
  { levelHex: '32', levelLabel: '5.0', maxMacroblocks: 22080, maxMbPerSec: 589_824, maxBitrate: 135_000_000 },
  { levelHex: '33', levelLabel: '5.1', maxMacroblocks: 36864, maxMbPerSec: 983_040, maxBitrate: 240_000_000 },
];

export function resolveH264CodecCandidates(
  width: number,
  height: number,
  fps: number,
  bitrate: number
): {
  minLevelHex: string;
  minLevelLabel: string;
  macroblocks: number;
  mbPerSec: number;
  codecStrings: string[];
} {
  const safeW = Math.max(16, Math.round(width));
  const safeH = Math.max(16, Math.round(height));
  const safeFps = Math.max(1, Math.round(fps));
  const macroblocks = Math.ceil(safeW / 16) * Math.ceil(safeH / 16);
  const mbPerSec = macroblocks * safeFps;

  const compliant = AVC_LEVEL_SPECS.filter(
    (lvl) =>
      macroblocks <= lvl.maxMacroblocks &&
      mbPerSec <= lvl.maxMbPerSec &&
      bitrate <= lvl.maxBitrate
  );
  const effectiveLevels = compliant.length > 0 ? compliant : [AVC_LEVEL_SPECS[AVC_LEVEL_SPECS.length - 1]];
  const minLevel = effectiveLevels[0];
  const candidateLevels = effectiveLevels.slice(0, 3);
  const profilePrefixes = ['6400', '4d40', '4d00', '42e0', '4200'];
  const codecStrings: string[] = [];

  for (const lvl of candidateLevels) {
    for (const prefix of profilePrefixes) {
      codecStrings.push(`avc1.${prefix}${lvl.levelHex}`);
    }
  }

  return {
    minLevelHex: minLevel.levelHex,
    minLevelLabel: minLevel.levelLabel,
    macroblocks,
    mbPerSec,
    codecStrings,
  };
}

export function getNewExportQualityConfig(
  format: VideoFormat,
  quality: NewExportQualityId = NEW_EXPORT_DEFAULT_QUALITY
): ResolvedNewExportQualityConfig {
  const spec =
    NEW_EXPORT_QUALITY_SPECS[quality] ?? NEW_EXPORT_QUALITY_SPECS[NEW_EXPORT_DEFAULT_QUALITY];
  const { width, height } = getExportOutputResolution(format, spec.resolution);
  const bitrate = getExportVideoBitrate(spec.resolution, spec.fps, format);
  const levelInfo = resolveH264CodecCandidates(width, height, spec.fps, bitrate);

  return {
    id: spec.id,
    label: spec.label,
    isDefault: spec.isDefault,
    format,
    resolution: spec.resolution,
    fps: spec.fps,
    width,
    height,
    bitrate,
    bitrateMbps: Math.round((bitrate / 1_000_000) * 10) / 10,
    minAvcLevelHex: levelInfo.minLevelHex,
    minAvcLevelLabel: levelInfo.minLevelLabel,
    maxEncoderQueueSize: spec.resolution === '1080p' ? 4 : 5,
  };
}

export interface NewExportQualityProbeResult {
  quality: NewExportQualityId;
  label: string;
  isDefault: boolean;
  format: VideoFormat;
  width: number;
  height: number;
  fps: 30 | 60;
  bitrate: number;
  bitrateMbps: number;
  requiredLevelLabel: string;
  supported: boolean;
  reason: string | null;
  codecCandidate: { codec: string; hardwareAcceleration: HardwareAcceleration } | null;
}

export async function probeNewExportQualityPreset(
  format: VideoFormat,
  quality: NewExportQualityId,
  options?: {
    isConfigSupported?: (config: VideoEncoderConfig) => Promise<VideoEncoderSupport>;
  }
): Promise<NewExportQualityProbeResult> {
  const cfg = getNewExportQualityConfig(format, quality);
  const isConfigSupportedFn =
    options?.isConfigSupported ??
    (typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function'
      ? (c: VideoEncoderConfig) => VideoEncoder.isConfigSupported(c)
      : null);

  if (!isConfigSupportedFn) {
    return {
      quality: cfg.id,
      label: cfg.label,
      isDefault: cfg.isDefault,
      format,
      width: cfg.width,
      height: cfg.height,
      fps: cfg.fps,
      bitrate: cfg.bitrate,
      bitrateMbps: cfg.bitrateMbps,
      requiredLevelLabel: cfg.minAvcLevelLabel,
      supported: false,
      reason: 'Bu cihaz/WebView WebCodecs VideoEncoder API desteklemiyor.',
      codecCandidate: null,
    };
  }

  const { codecStrings } = resolveH264CodecCandidates(cfg.width, cfg.height, cfg.fps, cfg.bitrate);
  const accelModes: HardwareAcceleration[] = [
    'prefer-hardware',
    'no-preference',
    'prefer-software',
  ];

  let lastRejectionReason: string | null = null;
  for (const hardwareAcceleration of accelModes) {
    for (const codec of codecStrings) {
      try {
        const res = await isConfigSupportedFn({
          codec,
          width: cfg.width,
          height: cfg.height,
          bitrate: cfg.bitrate,
          bitrateMode: 'variable',
          framerate: cfg.fps,
          hardwareAcceleration,
          avc: { format: 'avc' },
        });
        if (res?.supported) {
          const retW = res.config?.width;
          const retH = res.config?.height;
          const retFps = res.config?.framerate;
          if (
            (retW && retW !== cfg.width) ||
            (retH && retH !== cfg.height) ||
            (retFps && Math.round(retFps) !== cfg.fps)
          ) {
            lastRejectionReason = `Kodlayıcı hedef ayarı (${cfg.width}×${cfg.height} @ ${cfg.fps} FPS) yerine ${retW ?? cfg.width}×${retH ?? cfg.height} @ ${retFps ?? cfg.fps} FPS önerdi; sessiz kalite düşürme engellendi.`;
            continue;
          }
          return {
            quality: cfg.id,
            label: cfg.label,
            isDefault: cfg.isDefault,
            format,
            width: cfg.width,
            height: cfg.height,
            fps: cfg.fps,
            bitrate: cfg.bitrate,
            bitrateMbps: cfg.bitrateMbps,
            requiredLevelLabel: cfg.minAvcLevelLabel,
            supported: true,
            reason: null,
            codecCandidate: {
              codec: res.config?.codec || codec,
              hardwareAcceleration: res.config?.hardwareAcceleration ?? hardwareAcceleration,
            },
          };
        }
      } catch (err) {
        lastRejectionReason =
          err instanceof Error && err.message ? err.message : String(err ?? 'Doğrulama hatası');
      }
    }
  }

  return {
    quality: cfg.id,
    label: cfg.label,
    isDefault: cfg.isDefault,
    format,
    width: cfg.width,
    height: cfg.height,
    fps: cfg.fps,
    bitrate: cfg.bitrate,
    bitrateMbps: cfg.bitrateMbps,
    requiredLevelLabel: cfg.minAvcLevelLabel,
    supported: false,
    reason:
      lastRejectionReason ||
      `Cihazın VideoEncoder H.264 kodlayıcısı ${cfg.width}×${cfg.height} @ ${cfg.fps} FPS (Seviye ${cfg.minAvcLevelLabel}, ~${cfg.bitrateMbps} Mbps) profilini desteklemiyor.`,
    codecCandidate: null,
  };
}

export async function probeAllNewExportQualities(
  format: VideoFormat,
  options?: {
    isConfigSupported?: (config: VideoEncoderConfig) => Promise<VideoEncoderSupport>;
  }
): Promise<Record<NewExportQualityId, NewExportQualityProbeResult>> {
  const results = await Promise.all(
    NEW_EXPORT_QUALITY_ORDER.map((q) => probeNewExportQualityPreset(format, q, options))
  );
  return {
    '720p30': results[0],
    '1080p30': results[1],
    '1080p60': results[2],
  };
}

export function buildNewExportProbeReportText(
  format: VideoFormat,
  probes: Partial<Record<NewExportQualityId, NewExportQualityProbeResult>>
): string {
  const lines = [
    '=== WERO STUDIO EXPORT KODLAYICI KONTROLÜ ===',
    `Zaman: ${new Date().toISOString()}`,
    `Sürüm: ${getCurrentAppVersion()}`,
    `Format: ${format}`,
  ];
  for (const id of NEW_EXPORT_QUALITY_ORDER) {
    const p = probes[id];
    if (!p) continue;
    if (p.supported && p.codecCandidate) {
      lines.push(
        `[DESTEKLENİYOR] ${p.label} (${p.width}x${p.height} @ ${p.fps}fps, ~${p.bitrateMbps} Mbps, Seviye ${p.requiredLevelLabel}) -> ${p.codecCandidate.codec} (${p.codecCandidate.hardwareAcceleration})`
      );
    } else {
      lines.push(
        `[DESTEKLENMİYOR] ${p.label} (${p.width}x${p.height} @ ${p.fps}fps, ~${p.bitrateMbps} Mbps, Seviye ${p.requiredLevelLabel}) -> ${p.reason || 'Desteklenmiyor'}`
      );
    }
  }
  return lines.join('\n');
}

export interface EncoderBackpressureGate {
  waitForCapacity: (signal: AbortSignal) => Promise<void>;
  onFrameSubmitted: () => void;
  onPacketEmitted: () => void;
  releaseAll: () => void;
  getStats: () => {
    inFlight: number;
    maxObservedQueueDepth: number;
    backpressureWaits: number;
    maxQueueLimit: number;
  };
}

export function createEncoderBackpressureGate(maxQueueLimit = 4): EncoderBackpressureGate {
  const safeLimit = Math.max(1, Math.round(maxQueueLimit));
  let inFlight = 0;
  let maxObservedQueueDepth = 0;
  let backpressureWaits = 0;
  let waiters: Array<() => void> = [];

  const flushWaiters = () => {
    if (waiters.length === 0) return;
    const toWake = waiters;
    waiters = [];
    for (const wake of toWake) wake();
  };

  return {
    async waitForCapacity(signal: AbortSignal): Promise<void> {
      while (inFlight >= safeLimit) {
        throwIfAborted(signal);
        backpressureWaits++;
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            waiters = waiters.filter((w) => w !== wake);
            reject(new NewExportCancelledError());
          };
          const wake = () => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          };
          signal.addEventListener('abort', onAbort, { once: true });
          waiters.push(wake);
        });
      }
    },
    onFrameSubmitted() {
      inFlight++;
      if (inFlight > maxObservedQueueDepth) {
        maxObservedQueueDepth = inFlight;
      }
    },
    onPacketEmitted() {
      inFlight = Math.max(0, inFlight - 1);
      if (inFlight < safeLimit) {
        flushWaiters();
      }
    },
    releaseAll() {
      inFlight = 0;
      flushWaiters();
    },
    getStats() {
      return {
        inFlight,
        maxObservedQueueDepth,
        backpressureWaits,
        maxQueueLimit: safeLimit,
      };
    },
  };
}

async function decodeImageUrl(url: string, timeoutMs = 6000): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return null;
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok && img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = url;
  });
}

async function prepareImageAssets(params: {
  timings: SceneTiming[];
  baseMediaMap: Map<string, MediaAssetEntry>;
  mediaItems: MediaItem[];
  loadMediaBlobById?: NewExportOptions['loadMediaBlobById'];
  signal: AbortSignal;
}): Promise<{ mediaMap: Map<string, MediaAssetEntry>; tempUrls: string[] }> {
  const nextMap = new Map<string, MediaAssetEntry>(params.baseMediaMap);
  const tempUrls: string[] = [];
  const itemById = new Map<string, MediaItem>();
  for (const item of params.mediaItems) {
    if (item?.id) itemById.set(item.id, item);
  }

  const neededIds = new Set<string>();
  for (const timing of params.timings) {
    const s = timing.scene;
    if (s.type === 'media') {
      for (const slot of getResolvedMediaSlots(s)) {
        if (slot.mediaId) neededIds.add(slot.mediaId);
      }
    }
    if (s.mediaId) neededIds.add(s.mediaId);
  }

  for (const mediaId of neededIds) {
    throwIfAborted(params.signal);
    const existing = nextMap.get(mediaId);
    const item = itemById.get(mediaId);
    const isVideo = item?.kind === 'video' || existing?.kind === 'video';
    const isAudio = item?.kind === 'audio';
    if (isVideo || isAudio) continue;
    if (existing && existing.width > 0 && existing.height > 0) continue;

    let imgEl: HTMLImageElement | null = null;
    if (item?.url) {
      imgEl = await decodeImageUrl(item.url);
    }
    if (!imgEl && params.loadMediaBlobById) {
      const stored = await params.loadMediaBlobById(mediaId).catch(() => null);
      if (stored?.blob && stored.blob.size > 0 && typeof URL !== 'undefined') {
        const objectUrl = URL.createObjectURL(stored.blob);
        tempUrls.push(objectUrl);
        imgEl = await decodeImageUrl(objectUrl);
      }
    }
    if (!imgEl) {
      const displayName = item?.name || mediaId;
      throw new Error(
        `Görsel açılamadı: "${displayName}" (mediaId=${mediaId}). Dosya silinmiş veya bozulmuş olabilir.`
      );
    }
    nextMap.set(mediaId, {
      element: imgEl,
      kind: 'image',
      width: imgEl.naturalWidth,
      height: imgEl.naturalHeight,
      focalX: existing?.focalX,
      focalY: existing?.focalY,
    });
  }

  return { mediaMap: nextMap, tempUrls };
}

const VIDEO_FRAME_MATCH_EPSILON_SEC = 0.002;
const DEMUXER_MAX_CACHE_BYTES = 4 * 1024 * 1024;

export interface DesiredVideoStreamTarget {
  streamKey: string;
  mediaId: string;
  startOffset: number;
  targetVideoTime: number;
}

interface HeldDecodedVideoFrame {
  element: CanvasImageSource;
  width: number;
  height: number;
  ownedCanvas?: HTMLCanvasElement | OffscreenCanvas | null;
  close: () => void;
}

interface ActiveSequentialVideoState {
  streamKey: string;
  mediaId: string;
  stream: SequentialVideoSampleStream | null;
  width: number;
  height: number;
  currentFrame: HeldDecodedVideoFrame | null;
  nextSample: DecodableVideoSampleLike | null;
  rotCanvas: HTMLCanvasElement | OffscreenCanvas | null;
  rotCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  eof: boolean;
}

function releaseScratchCanvasMemory(canvas: HTMLCanvasElement | OffscreenCanvas | null): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore cleanup failures
  }
}

function closeSampleSafe(sample: DecodableVideoSampleLike | null | undefined): void {
  if (!sample) return;
  try {
    sample.close();
  } catch {
    // ignore double-close
  }
}

function materializeSampleToFrame(
  sample: DecodableVideoSampleLike,
  state: Pick<ActiveSequentialVideoState, 'rotCanvas' | 'rotCtx' | 'width' | 'height'>
): HeldDecodedVideoFrame {
  try {
    const needsTransform = sample.rotation !== 0 || Boolean(sample.flip);

    if (!needsTransform && typeof VideoFrame !== 'undefined') {
      const vf = sample.toVideoFrame();
      const width = Math.max(
        1,
        Math.round(sample.displayWidth || vf.displayWidth || vf.codedWidth || state.width || 1)
      );
      const height = Math.max(
        1,
        Math.round(sample.displayHeight || vf.displayHeight || vf.codedHeight || state.height || 1)
      );
      return {
        element: vf,
        width,
        height,
        close: () => {
          try {
            vf.close();
          } catch {
            // ignore
          }
        },
      };
    }

    const w = Math.max(1, Math.round(sample.displayWidth || state.width || 1));
    const h = Math.max(1, Math.round(sample.displayHeight || state.height || 1));

    if (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined') {
      let canvas = state.rotCanvas;
      let ctx = state.rotCtx;
      if (!canvas) {
        if (typeof OffscreenCanvas !== 'undefined') {
          canvas = new OffscreenCanvas(w, h);
        } else {
          canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
        }
        ctx = canvas.getContext('2d', { alpha: false }) as
          | CanvasRenderingContext2D
          | OffscreenCanvasRenderingContext2D
          | null;
      }
      if (!ctx) {
        throw new Error('Video karesi çizmek için 2D Canvas bağlamı oluşturulamadı.');
      }
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      sample.draw(ctx, 0, 0, w, h);
      state.rotCanvas = canvas;
      state.rotCtx = ctx;
      return {
        element: canvas,
        width: w,
        height: h,
        close: () => {
          // Canvas lifetime is managed by stream or transferred explicitly on transition hold
        },
      };
    }

    // Headless test fallback when neither VideoFrame nor Canvas constructors exist
    const src = sample.toCanvasImageSource();
    return {
      element: src,
      width: w,
      height: h,
      close: () => {},
    };
  } finally {
    closeSampleSafe(sample);
  }
}

function detachFrameForTransitionHold(state: ActiveSequentialVideoState): HeldDecodedVideoFrame | null {
  const frame = state.currentFrame;
  if (!frame) return null;

  // If the stream used a reusable canvas (rotated/flipped track), freeze a standalone copy so the stream canvas can be released immediately
  if (state.rotCanvas && frame.element === state.rotCanvas) {
    if (typeof VideoFrame !== 'undefined') {
      const vf = new VideoFrame(state.rotCanvas, { timestamp: 0 });
      releaseScratchCanvasMemory(state.rotCanvas);
      state.rotCanvas = null;
      state.rotCtx = null;
      state.currentFrame = null;
      return {
        element: vf,
        width: frame.width,
        height: frame.height,
        close: () => {
          try {
            vf.close();
          } catch {
            // ignore
          }
        },
      };
    }

    const ownedCanvas = state.rotCanvas;
    state.rotCanvas = null;
    state.rotCtx = null;
    state.currentFrame = null;
    return {
      element: ownedCanvas,
      width: frame.width,
      height: frame.height,
      ownedCanvas,
      close: () => {
        releaseScratchCanvasMemory(ownedCanvas);
      },
    };
  }

  state.currentFrame = null;
  return frame;
}

async function closeStreamDecoderOnly(state: ActiveSequentialVideoState): Promise<void> {
  closeSampleSafe(state.nextSample);
  state.nextSample = null;
  const stream = state.stream;
  state.stream = null;
  if (stream) {
    await Promise.resolve(stream.dispose()).catch(() => {});
  }
}

async function closeActiveStreamFully(state: ActiveSequentialVideoState): Promise<void> {
  if (state.currentFrame) {
    state.currentFrame.close();
    state.currentFrame = null;
  }
  releaseScratchCanvasMemory(state.rotCanvas);
  state.rotCanvas = null;
  state.rotCtx = null;
  await closeStreamDecoderOnly(state);
}

async function advanceStreamToTime(
  state: ActiveSequentialVideoState,
  targetVideoTime: number
): Promise<void> {
  const safeTarget = Math.max(0, Number.isFinite(targetVideoTime) ? targetVideoTime : 0);

  if (state.eof || !state.stream) {
    return;
  }

  if (!state.currentFrame) {
    const first = await state.stream.iterator.next();
    if (first.done || !first.value) {
      state.eof = true;
      await closeStreamDecoderOnly(state);
      return;
    }
    state.currentFrame = materializeSampleToFrame(first.value, state);
    state.width = state.currentFrame.width || state.width;
    state.height = state.currentFrame.height || state.height;
  }

  while (!state.eof && state.stream) {
    if (!state.nextSample) {
      const res = await state.stream.iterator.next();
      if (res.done || !res.value) {
        state.eof = true;
        await closeStreamDecoderOnly(state);
        break;
      }
      state.nextSample = res.value;
    }

    if (state.nextSample.timestamp <= safeTarget + VIDEO_FRAME_MATCH_EPSILON_SEC) {
      const next = state.nextSample;
      state.nextSample = null;
      const prevFrame = state.currentFrame;
      state.currentFrame = null;
      if (prevFrame) {
        prevFrame.close();
      }
      state.currentFrame = materializeSampleToFrame(next, state);
      state.width = state.currentFrame.width || state.width;
      state.height = state.currentFrame.height || state.height;
    } else {
      break;
    }
  }
}

export function createMediabunnyVideoPool(params: {
  mediaItems: MediaItem[];
  baseMediaMap: Map<string, MediaAssetEntry>;
  loadMediaBlobById?: NewExportOptions['loadMediaBlobById'];
  openSequentialVideoStream?: OpenSequentialVideoStreamFn;
  onTrace?: (msg: string) => void;
}) {
  const { mediaItems, baseMediaMap, loadMediaBlobById, openSequentialVideoStream, onTrace } = params;
  const itemById = new Map<string, MediaItem>();
  for (const item of mediaItems) {
    if (item?.kind === 'video') itemById.set(item.id, item);
  }

  const activeStreams = new Map<string, ActiveSequentialVideoState>();
  const transitionHolds = new Map<string, { mediaId: string; frame: HeldDecodedVideoFrame }>();

  const getVideoDisplayName = (mediaId: string): string => {
    return itemById.get(mediaId)?.name || mediaId;
  };

  const defaultOpenStream: OpenSequentialVideoStreamFn = async (mediaId, startOffsetSec) => {
    const item = itemById.get(mediaId);
    const displayName = getVideoDisplayName(mediaId);
    const baseEntry = baseMediaMap.get(mediaId);
    let source: BlobSource | UrlSource | null = null;

    if (loadMediaBlobById) {
      const stored = await loadMediaBlobById(mediaId).catch(() => null);
      if (stored?.blob && stored.blob.size > 0) {
        source = new BlobSource(stored.blob, { maxCacheSize: DEMUXER_MAX_CACHE_BYTES });
      }
    }

    if (!source) {
      const fallbackUrl =
        item?.url ||
        (typeof HTMLVideoElement !== 'undefined' && baseEntry?.element instanceof HTMLVideoElement
          ? baseEntry.element.currentSrc || baseEntry.element.src
          : '');
      if (fallbackUrl) {
        if (fallbackUrl.startsWith('blob:') || fallbackUrl.startsWith('data:')) {
          let resp: Response;
          try {
            resp = await fetch(fallbackUrl);
          } catch (fetchErr) {
            const msg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr ?? 'fetch hatası');
            throw new Error(`Video açılamadı: "${displayName}" (${msg}).`);
          }
          if (!resp.ok) {
            throw new Error(`Video açılamadı: "${displayName}" (HTTP ${resp.status}).`);
          }
          const blob = await resp.blob();
          source = new BlobSource(blob, { maxCacheSize: DEMUXER_MAX_CACHE_BYTES });
        } else {
          source = new UrlSource(fallbackUrl, { maxCacheSize: DEMUXER_MAX_CACHE_BYTES });
        }
      }
    }

    if (!source) {
      throw new Error(
        `Video açılamadı: "${displayName}" (mediaId=${mediaId}). Video dosyası bulunamadı.`
      );
    }

    const input = new Input({
      formats: ALL_FORMATS,
      source,
    });

    try {
      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack) {
        input.dispose();
        throw new Error(`Video açılamadı: "${displayName}" (dosyada video akışı bulunamadı).`);
      }

      const decodable = await videoTrack.canDecode();
      const codecLabel = (await videoTrack.getCodec().catch(() => null)) ?? undefined;
      if (!decodable) {
        throw new Error(
          `Video açılamadı: "${displayName}" (kodek "${codecLabel ?? 'bilinmiyor'}" bu cihazda çözülemiyor).`
        );
      }

      const sink = new VideoSampleSink(videoTrack, {
        hardwareAcceleration: 'no-preference',
        optimizeForLatency: false,
      });
      const safeStart = Math.max(0, Number.isFinite(startOffsetSec) ? startOffsetSec : 0);
      const iterator = sink.samples(safeStart) as AsyncIterator<DecodableVideoSampleLike, void, unknown>;
      const width = videoTrack.displayWidth || item?.width || baseEntry?.width || 0;
      const height = videoTrack.displayHeight || item?.height || baseEntry?.height || 0;
      let disposed = false;

      onTrace?.(
        `Mediabunny video decoder açıldı: "${displayName}" (${width}x${height}, codec=${
          codecLabel ?? '?'
        }, kırpma=${safeStart.toFixed(2)}s)`
      );

      return {
        width,
        height,
        codecLabel,
        iterator,
        dispose: async () => {
          if (disposed) return;
          disposed = true;
          try {
            await iterator.return?.();
          } catch {
            // ignore iterator return failure
          }
          try {
            input.dispose();
          } catch {
            // ignore input dispose failure
          }
        },
      };
    } catch (err) {
      try {
        input.dispose();
      } catch {
        // ignore dispose error on failed open
      }
      if (err instanceof Error && err.message.startsWith('Video açılamadı:')) {
        throw err;
      }
      const detail = err instanceof Error ? err.message : String(err ?? 'bilinmeyen hata');
      throw new Error(`Video açılamadı: "${displayName}" (${detail}).`);
    }
  };

  const openStreamFn = openSequentialVideoStream ?? defaultOpenStream;

  const openStateForTarget = async (
    target: DesiredVideoStreamTarget,
    initialDecodeTime: number
  ): Promise<ActiveSequentialVideoState> => {
    const displayName = getVideoDisplayName(target.mediaId);
    let opened: SequentialVideoSampleStream | null;
    try {
      opened = await openStreamFn(target.mediaId, initialDecodeTime);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Video açılamadı:')) {
        throw err;
      }
      const detail = err instanceof Error ? err.message : String(err ?? 'bilinmeyen hata');
      throw new Error(`Video açılamadı: "${displayName}" (${detail}).`);
    }
    if (!opened) {
      throw new Error(
        `Video açılamadı: "${displayName}" (mediaId=${target.mediaId}). Video akışı başlatılamadı.`
      );
    }
    const item = itemById.get(target.mediaId);
    const baseEntry = baseMediaMap.get(target.mediaId);
    return {
      streamKey: target.streamKey,
      mediaId: target.mediaId,
      stream: opened,
      width: opened.width || item?.width || baseEntry?.width || 0,
      height: opened.height || item?.height || baseEntry?.height || 0,
      currentFrame: null,
      nextSample: null,
      rotCanvas: null,
      rotCtx: null,
      eof: false,
    };
  };

  return {
    isVideoMedia(mediaId: string): boolean {
      if (itemById.has(mediaId)) return true;
      return baseMediaMap.get(mediaId)?.kind === 'video';
    },

    async syncAndDecodeFrame(
      currTargets: DesiredVideoStreamTarget[],
      prevTargets: DesiredVideoStreamTarget[]
    ): Promise<void> {
      const currByKey = new Map<string, DesiredVideoStreamTarget>();
      for (const t of currTargets) currByKey.set(t.streamKey, t);
      const prevByKey = new Map<string, DesiredVideoStreamTarget>();
      for (const t of prevTargets) prevByKey.set(t.streamKey, t);

      // 1. Immediately release finished transition holds whose previous scene is no longer visible
      for (const [key, hold] of Array.from(transitionHolds.entries())) {
        if (!prevByKey.has(key)) {
          hold.frame.close();
          transitionHolds.delete(key);
        }
      }

      // 2. Promote outgoing scene's active stream to a single frozen transition frame & close its decoder immediately,
      //    or fully dispose any active stream no longer needed.
      for (const [key, state] of Array.from(activeStreams.entries())) {
        if (currByKey.has(key)) continue;

        const prevTarget = prevByKey.get(key);
        if (prevTarget && !transitionHolds.has(key)) {
          await advanceStreamToTime(state, prevTarget.targetVideoTime);
          const frozen = detachFrameForTransitionHold(state);
          await closeActiveStreamFully(state);
          activeStreams.delete(key);
          if (frozen) {
            transitionHolds.set(key, { mediaId: prevTarget.mediaId, frame: frozen });
          }
        } else {
          await closeActiveStreamFully(state);
          activeStreams.delete(key);
        }
      }

      // 3. Ensure any previous-scene video missing from transitionHolds decodes its final frame and closes immediately
      for (const prevTarget of prevTargets) {
        if (transitionHolds.has(prevTarget.streamKey)) continue;
        const tempState = await openStateForTarget(prevTarget, prevTarget.targetVideoTime);
        try {
          await advanceStreamToTime(tempState, prevTarget.targetVideoTime);
          const frozen = detachFrameForTransitionHold(tempState);
          if (frozen) {
            transitionHolds.set(prevTarget.streamKey, {
              mediaId: prevTarget.mediaId,
              frame: frozen,
            });
          } else {
            throw new Error(
              `Video açılamadı: "${getVideoDisplayName(prevTarget.mediaId)}" (geçiş karesi çözülemedi).`
            );
          }
        } finally {
          await closeActiveStreamFully(tempState);
        }
      }

      // 4. Open sequential streams for active current-scene videos (starting right at trim startOffset) and step forward
      for (const currTarget of currTargets) {
        let state = activeStreams.get(currTarget.streamKey);
        if (!state) {
          state = await openStateForTarget(currTarget, currTarget.startOffset);
          activeStreams.set(currTarget.streamKey, state);
        }
        await advanceStreamToTime(state, currTarget.targetVideoTime);
        if (!state.currentFrame) {
          throw new Error(
            `Video açılamadı: "${getVideoDisplayName(currTarget.mediaId)}" (kare çözülemedi).`
          );
        }
      }
    },

    /**
     * Returns separate media maps for the outgoing (previous) and incoming (current) scenes
     * so consecutive scenes reusing the exact same video show their own distinct frames during transitions.
     */
    getMediaMapViews(
      nonVideoMap: Map<string, MediaAssetEntry>,
      currTargets: DesiredVideoStreamTarget[],
      prevTargets: DesiredVideoStreamTarget[]
    ): {
      currentMap: Map<string, MediaAssetEntry>;
      previousMap: Map<string, MediaAssetEntry>;
    } {
      const previousMap = new Map<string, MediaAssetEntry>(nonVideoMap);
      const currentMap = new Map<string, MediaAssetEntry>(nonVideoMap);

      for (const prevTarget of prevTargets) {
        const hold = transitionHolds.get(prevTarget.streamKey);
        if (!hold) continue;
        const baseEntry = baseMediaMap.get(prevTarget.mediaId);
        previousMap.set(prevTarget.mediaId, {
          element: hold.frame.element,
          kind: 'video',
          width: hold.frame.width,
          height: hold.frame.height,
          focalX: baseEntry?.focalX,
          focalY: baseEntry?.focalY,
        });
      }

      for (const currTarget of currTargets) {
        const state = activeStreams.get(currTarget.streamKey);
        if (!state?.currentFrame) continue;
        const baseEntry = baseMediaMap.get(currTarget.mediaId);
        currentMap.set(currTarget.mediaId, {
          element: state.currentFrame.element,
          kind: 'video',
          width: state.currentFrame.width || state.width,
          height: state.currentFrame.height || state.height,
          focalX: baseEntry?.focalX,
          focalY: baseEntry?.focalY,
        });
      }

      return { currentMap, previousMap };
    },

    getMediaMapView(
      nonVideoMap: Map<string, MediaAssetEntry>,
      currTargets: DesiredVideoStreamTarget[],
      prevTargets: DesiredVideoStreamTarget[]
    ): Map<string, MediaAssetEntry> {
      const view = new Map<string, MediaAssetEntry>(nonVideoMap);

      for (const prevTarget of prevTargets) {
        const hold = transitionHolds.get(prevTarget.streamKey);
        if (!hold) continue;
        const baseEntry = baseMediaMap.get(prevTarget.mediaId);
        view.set(prevTarget.mediaId, {
          element: hold.frame.element,
          kind: 'video',
          width: hold.frame.width,
          height: hold.frame.height,
          focalX: baseEntry?.focalX,
          focalY: baseEntry?.focalY,
        });
      }

      for (const currTarget of currTargets) {
        const state = activeStreams.get(currTarget.streamKey);
        if (!state?.currentFrame) continue;
        const baseEntry = baseMediaMap.get(currTarget.mediaId);
        view.set(currTarget.mediaId, {
          element: state.currentFrame.element,
          kind: 'video',
          width: state.currentFrame.width || state.width,
          height: state.currentFrame.height || state.height,
          focalX: baseEntry?.focalX,
          focalY: baseEntry?.focalY,
        });
      }

      return view;
    },

    getDebugCounts() {
      let openDecoderCount = 0;
      activeStreams.forEach((s) => {
        if (s.stream) openDecoderCount++;
      });
      return {
        activeStreams: activeStreams.size,
        openDecoders: openDecoderCount,
        transitionHolds: transitionHolds.size,
      };
    },

    async disposeAll(): Promise<void> {
      for (const hold of transitionHolds.values()) {
        hold.frame.close();
      }
      transitionHolds.clear();

      const allStates = Array.from(activeStreams.values());
      activeStreams.clear();
      for (const state of allStates) {
        await closeActiveStreamFully(state);
      }
    },
  };
}

async function resolveAudioBufferUrl(
  item: MediaItem,
  loadMediaBlobById: NewExportOptions['loadMediaBlobById'],
  tempUrlByMediaId: Map<string, string>
): Promise<string> {
  if (item.url) return item.url;
  const cachedUrl = tempUrlByMediaId.get(item.id);
  if (cachedUrl) return cachedUrl;
  if (loadMediaBlobById) {
    const stored = await loadMediaBlobById(item.id).catch(() => null);
    if (stored?.blob && stored.blob.size > 0 && typeof URL !== 'undefined') {
      const objUrl = URL.createObjectURL(stored.blob);
      tempUrlByMediaId.set(item.id, objUrl);
      return objUrl;
    }
  }
  return '';
}

export interface AudioChunkLayoutItem {
  index: number;
  startSample: number;
  endSample: number;
  chunkSamples: number;
  prerollSamples: number;
  renderStartSample: number;
  startSec: number;
  endSec: number;
  renderStartSec: number;
}

export interface RenderedAudioChunk {
  index: number;
  startSample: number;
  endSample: number;
  startSec: number;
  endSec: number;
  ch0: Float32Array;
  ch1: Float32Array;
  hadAudibleSources: boolean;
}

/**
 * Partitions `totalSamples` into fixed-size integer sample windows where every intermediate chunk
 * aligns strictly to `packetFrames` (1024 for AAC), eliminating A/V drift and cross-chunk seams.
 */
export function computeAudioChunkLayout(
  totalSamples: number,
  sampleRate: number,
  chunkSec = AUDIO_RENDER_CHUNK_SEC,
  packetFrames = AUDIO_CHUNK_FRAMES,
  prerollSec = AUDIO_PREROLL_SEC
): AudioChunkLayoutItem[] {
  const safeRate = Math.max(8000, Math.round(sampleRate));
  const safeTotal = Math.max(1, Math.round(totalSamples));
  const safePacket = Math.max(64, Math.round(packetFrames));
  const rawPerChunk = Math.max(safePacket, Math.round(Math.max(0.25, chunkSec) * safeRate));
  const samplesPerChunk = Math.max(
    safePacket,
    Math.floor(rawPerChunk / safePacket) * safePacket
  );
  const targetPreroll = Math.max(0, Math.round(Math.max(0, prerollSec) * safeRate));

  const chunks: AudioChunkLayoutItem[] = [];
  let startSample = 0;
  let index = 0;
  while (startSample < safeTotal) {
    const endSample = Math.min(safeTotal, startSample + samplesPerChunk);
    const prerollSamples = startSample > 0 ? Math.min(startSample, targetPreroll) : 0;
    const renderStartSample = startSample - prerollSamples;
    chunks.push({
      index,
      startSample,
      endSample,
      chunkSamples: endSample - startSample,
      prerollSamples,
      renderStartSample,
      startSec: startSample / safeRate,
      endSec: endSample / safeRate,
      renderStartSec: renderStartSample / safeRate,
    });
    startSample = endSample;
    index++;
  }
  return chunks;
}

export function resolveProjectSfxEvents(params: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  speechClips?: SpeechClip[];
  explicitSfxEvents?: SfxEvent[];
}): SfxEvent[] {
  if (params.settings.sfxEnabled === false) return [];
  if (params.explicitSfxEvents && params.explicitSfxEvents.length > 0) {
    return params.explicitSfxEvents;
  }
  if (params.settings.sfxEvents && params.settings.sfxEvents.length > 0) {
    return params.settings.sfxEvents;
  }
  return generateTimelineSfxEvents({
    timings: params.timings,
    speechClips: params.speechClips ?? [],
    sfxEnabled: true,
  });
}

export function resolveProjectMusicDrops(params: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  durationSec: number;
  explicitMusicDrops?: MusicDropWindow[];
}): MusicDropWindow[] {
  if (params.explicitMusicDrops && params.explicitMusicDrops.length > 0) {
    return params.explicitMusicDrops;
  }
  if (params.settings.musicDrops && params.settings.musicDrops.length > 0) {
    return params.settings.musicDrops;
  }
  return detectMusicDropWindows({
    timings: params.timings,
    totalDurationSec: params.durationSec,
  });
}

interface SpeechMixEntry {
  mediaId: string;
  item: MediaItem;
  timelineStartSec: number;
  timelineEndSec: number;
  sourceStartSec: number;
  clipVolume: number;
}

interface VideoMixEntry {
  mediaId: string;
  item: MediaItem;
  timelineStartSec: number;
  timelineEndSec: number;
  sourceStartSec: number;
}

interface MediabunnyAudioTrackReader {
  mediaId: string;
  input: Input;
  audioTrack: InputAudioTrack;
  sink: AudioSampleSink;
  durationSec: number;
  sampleRate: number;
  numberOfChannels: number;
  dispose: () => void;
}

const STREAM_LOUDNESS_TARGET_RMS = 0.165;
const STREAM_LOUDNESS_MIN_GAIN = 0.58;
const STREAM_LOUDNESS_MAX_GAIN = 2.25;
const STREAM_LOUDNESS_PEAK_CEILING = 0.89;

async function computeStreamingLoudnessGain(reader: MediabunnyAudioTrackReader): Promise<number> {
  const sr = Math.max(8000, reader.sampleRate || 44100);
  const blockSamples = Math.max(64, Math.floor(sr * 0.05));
  const step = Math.max(1, Math.floor(blockSamples / 64));
  const numCh = Math.max(1, reader.numberOfChannels);
  const blockRmsList: number[] = [];
  let globalPeak = 0;

  let blockSumSq = 0;
  let blockSampleCount = 0;
  let framesInBlock = 0;
  const planeBuffers: Float32Array[] = [];

  const flushBlock = () => {
    if (blockSampleCount > 0) {
      blockRmsList.push(Math.sqrt(blockSumSq / blockSampleCount));
    }
    blockSumSq = 0;
    blockSampleCount = 0;
    framesInBlock = 0;
  };

  for await (const sample of reader.sink.samples(0)) {
    try {
      const frames = sample.numberOfFrames;
      const chCount = Math.max(1, Math.min(numCh, sample.numberOfChannels));
      while (planeBuffers.length < chCount) {
        planeBuffers.push(new Float32Array(Math.max(1024, frames)));
      }
      for (let c = 0; c < chCount; c++) {
        if (planeBuffers[c].length < frames) {
          planeBuffers[c] = new Float32Array(frames);
        }
        sample.copyTo(planeBuffers[c].subarray(0, frames), {
          planeIndex: c,
          format: 'f32-planar',
        });
      }

      for (let i = 0; i < frames; i++) {
        if (framesInBlock % step === 0) {
          let mono = 0;
          for (let c = 0; c < chCount; c++) {
            const val = planeBuffers[c][i];
            const absVal = val < 0 ? -val : val;
            if (absVal > globalPeak) globalPeak = absVal;
            mono += val;
          }
          mono /= chCount;
          blockSumSq += mono * mono;
          blockSampleCount++;
        }
        framesInBlock++;
        if (framesInBlock >= blockSamples) {
          flushBlock();
        }
      }
    } finally {
      sample.close();
    }
  }
  flushBlock();

  if (blockRmsList.length === 0) return 1;
  const sorted = [...blockRmsList].sort((a, b) => a - b);
  const p85 = sorted[Math.floor(sorted.length * 0.85)] ?? 0.05;
  const gateThreshold = Math.max(0.009, p85 * 0.14);

  let activeSqSum = 0;
  let activeCount = 0;
  for (const r of blockRmsList) {
    if (r >= gateThreshold) {
      activeSqSum += r * r;
      activeCount++;
    }
  }
  const gatedRms =
    activeCount > 0
      ? Math.sqrt(activeSqSum / activeCount)
      : sorted[Math.floor(sorted.length * 0.7)] ?? 0.05;

  const rawGain =
    gatedRms > 0.004
      ? Math.max(
          STREAM_LOUDNESS_MIN_GAIN,
          Math.min(STREAM_LOUDNESS_MAX_GAIN, STREAM_LOUDNESS_TARGET_RMS / gatedRms)
        )
      : 1;
  const peakCeilingGain =
    globalPeak > 0.05 ? STREAM_LOUDNESS_PEAK_CEILING / globalPeak : STREAM_LOUDNESS_MAX_GAIN;
  return (
    Math.round(Math.max(STREAM_LOUDNESS_MIN_GAIN, Math.min(rawGain, peakCeilingGain)) * 1000) /
    1000
  );
}

async function decodeStreamingWindowToAudioBuffer(
  reader: MediabunnyAudioTrackReader,
  offlineCtx: OfflineAudioContext,
  windowStartSec: number,
  windowEndSec: number
): Promise<AudioBuffer | null> {
  const safeStart = Math.max(0, windowStartSec);
  const safeEnd = Math.max(safeStart, Math.min(reader.durationSec, windowEndSec));
  const winDur = safeEnd - safeStart;
  if (winDur <= 0.0005) return null;

  const sr = Math.max(8000, Math.round(reader.sampleRate || 48000));
  const numCh = Math.max(1, Math.min(2, reader.numberOfChannels || 2));
  const totalFrames = Math.max(1, Math.ceil(winDur * sr));
  const windowBuf = offlineCtx.createBuffer(numCh, totalFrames, sr);
  const chData: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) {
    chData.push(windowBuf.getChannelData(c));
  }

  let wroteAny = false;
  const scratchPlanes: Float32Array[] = [];
  const iterStart = Math.max(0, safeStart - 0.05);
  const iterEnd = safeEnd + 0.05;

  for await (const sample of reader.sink.samples(iterStart, iterEnd)) {
    try {
      const sampleStart = sample.timestamp;
      const frames = sample.numberOfFrames;
      if (frames <= 0) continue;
      const sampleEnd = sampleStart + frames / Math.max(8000, sample.sampleRate || sr);
      if (sampleEnd <= safeStart || sampleStart >= safeEnd) continue;

      const sCh = Math.max(1, sample.numberOfChannels);
      const copyCh = Math.min(numCh, sCh);
      while (scratchPlanes.length < copyCh) {
        scratchPlanes.push(new Float32Array(Math.max(1024, frames)));
      }
      for (let c = 0; c < copyCh; c++) {
        if (scratchPlanes[c].length < frames) {
          scratchPlanes[c] = new Float32Array(frames);
        }
        sample.copyTo(scratchPlanes[c].subarray(0, frames), {
          planeIndex: c,
          format: 'f32-planar',
        });
      }

      const srcOffsetFrames = Math.max(0, Math.floor((safeStart - sampleStart) * sr));
      const dstOffsetFrames = Math.max(0, Math.round((sampleStart - safeStart) * sr));
      if (srcOffsetFrames >= frames || dstOffsetFrames >= totalFrames) continue;

      const count = Math.min(frames - srcOffsetFrames, totalFrames - dstOffsetFrames);
      if (count <= 0) continue;

      for (let c = 0; c < numCh; c++) {
        const srcPlane = scratchPlanes[Math.min(c, copyCh - 1)];
        chData[c].set(srcPlane.subarray(srcOffsetFrames, srcOffsetFrames + count), dstOffsetFrames);
      }
      wroteAny = true;
    } finally {
      sample.close();
    }
  }

  return wroteAny ? windowBuf : null;
}

export interface ChunkedAudioMixer {
  readonly sampleRate: number;
  readonly totalSamples: number;
  readonly hasPotentialAudio: boolean;
  readonly chunkCount: number;
  readonly sfxCount: number;
  readonly warnings: string[];
  getChunkForIndex: (chunkIdx: number) => Promise<RenderedAudioChunk>;
  getChunkForSampleOffset: (sampleOffset: number) => Promise<RenderedAudioChunk>;
  getChunkForTime: (timeSec: number) => Promise<RenderedAudioChunk>;
  dispose: () => void;
}

export function createChunkedAudioMixer(params: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  durationSec: number;
  sampleRate: number;
  mediaItems: MediaItem[];
  speechClips?: SpeechClip[];
  sfxEvents?: SfxEvent[];
  musicDrops?: MusicDropWindow[];
  loadMediaBlobById?: NewExportOptions['loadMediaBlobById'];
  offlineAudioContextClass?: typeof OfflineAudioContext;
  decodeAudioBuffer?: (mediaId: string, url: string) => Promise<AudioBuffer>;
  onTrace?: (msg: string) => void;
  onWarning?: (msg: string) => void;
}): ChunkedAudioMixer | null {
  const OfflineCtx =
    params.offlineAudioContextClass ??
    (typeof window !== 'undefined'
      ? window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext
      : undefined);
  if (!OfflineCtx) return null;

  const {
    timings,
    settings,
    durationSec,
    sampleRate,
    mediaItems,
    speechClips = [],
    loadMediaBlobById,
    decodeAudioBuffer,
    onTrace,
    onWarning,
  } = params;
  const useInjectedDecoder = typeof decodeAudioBuffer === 'function';

  const safeRate = Math.max(8000, Math.round(sampleRate));
  const safeDuration = Math.max(0.05, durationSec);
  const totalSamples = Math.max(1, Math.round(safeDuration * safeRate));
  const layout = computeAudioChunkLayout(totalSamples, safeRate);
  const mediaById = new Map<string, MediaItem>();
  for (const item of mediaItems) {
    mediaById.set(item.id, item);
  }

  const masterVol = settings.masterAudioMuted
    ? 0
    : Math.max(0, Math.min(1, settings.masterAudioVolume));
  const useSpeechClips = Array.isArray(speechClips) && speechClips.length > 0;

  const speechEntries: SpeechMixEntry[] = [];
  if (useSpeechClips && masterVol > 0.001) {
    for (const clip of speechClips) {
      if (clip.muted || clip.volume <= 0.001 || clip.durationSec <= 0.01) continue;
      if (clip.timelineStartSec >= safeDuration) continue;
      const item = mediaById.get(clip.mediaId);
      if (!item) continue;
      speechEntries.push({
        mediaId: item.id,
        item,
        timelineStartSec: Math.max(0, clip.timelineStartSec),
        timelineEndSec: Math.min(safeDuration, Math.max(0, clip.timelineStartSec) + clip.durationSec),
        sourceStartSec: Math.max(0, clip.sourceStartSec),
        clipVolume: clip.volume,
      });
    }
  }

  const masterItem =
    !useSpeechClips && settings.masterAudioId && masterVol > 0.001
      ? mediaById.get(settings.masterAudioId) ?? null
      : null;

  const videoEntries: VideoMixEntry[] = [];
  for (const timing of timings) {
    if (timing.scene.type !== 'media') continue;
    const sceneDur = timing.end - timing.start;
    if (sceneDur <= 0.01 || timing.start >= safeDuration) continue;
    const playbackMap = getActiveMediaPlaybackMap(timing.scene);
    for (const [mediaId, directive] of playbackMap.entries()) {
      if (directive.muteVideo) continue;
      const item = mediaById.get(mediaId);
      if (!item) continue;
      videoEntries.push({
        mediaId: item.id,
        item,
        timelineStartSec: Math.max(0, timing.start),
        timelineEndSec: Math.min(safeDuration, timing.end),
        sourceStartSec: Math.max(0, directive.startOffset || 0),
      });
    }
  }

  const resolvedBgVol = settings.bgMusicMuted
    ? 0
    : Math.max(0, Math.min(1, settings.bgMusicVolume ?? BG_MUSIC_AUTO_BASE_VOLUME));
  const bgMusicItem =
    settings.bgMusicMediaId && resolvedBgVol > 0.001 && safeDuration > 0.02
      ? mediaById.get(settings.bgMusicMediaId) ?? null
      : null;
  const bgMusicLoop = settings.bgMusicLoop !== false;
  const bgMusicAutoDuck = settings.bgMusicAutoDuck !== false;
  const bgMusicFadeInOut = settings.bgMusicFadeInOut !== false;
  const bgMusicManualVolume = Boolean(settings.bgMusicManualVolume);
  const resolvedMusicDrops = bgMusicItem
    ? resolveProjectMusicDrops({
        timings,
        settings,
        durationSec: safeDuration,
        explicitMusicDrops: params.musicDrops,
      })
    : [];

  const resolvedSfxEvents = resolveProjectSfxEvents({
    timings,
    settings,
    speechClips,
    explicitSfxEvents: params.sfxEvents,
  });

  const hasPotentialAudio =
    speechEntries.length > 0 ||
    masterItem !== null ||
    videoEntries.length > 0 ||
    bgMusicItem !== null ||
    resolvedSfxEvents.length > 0;

  // Track exact timeline end per mediaId so finished temporary PCM buffers are freed right after their last chunk
  const maxNeededEndByMediaId = new Map<string, number>();
  const recordNeededEnd = (mediaId: string, endSec: number) => {
    const prev = maxNeededEndByMediaId.get(mediaId) ?? 0;
    if (endSec > prev) maxNeededEndByMediaId.set(mediaId, endSec);
  };
  for (const s of speechEntries) recordNeededEnd(s.mediaId, s.timelineEndSec);
  if (masterItem) recordNeededEnd(masterItem.id, safeDuration);
  for (const v of videoEntries) recordNeededEnd(v.mediaId, v.timelineEndSec);
  if (bgMusicItem) recordNeededEnd(bgMusicItem.id, safeDuration);

  const preExistingCachedIds = new Set<string>();
  for (const id of maxNeededEndByMediaId.keys()) {
    if (getCachedAudioBuffer(id)) {
      preExistingCachedIds.add(id);
    }
  }

  const localDecodedCache = new Map<string, AudioBuffer>();
  const audioReaders = new Map<string, MediabunnyAudioTrackReader>();
  const tempUrlByMediaId = new Map<string, string>();
  const normGainByMediaId = new Map<string, number>();
  const deadAudioMediaIds = new Set<string>();
  const sfxPcmCache = new Map<SfxType, Float32Array>();
  const warnings: string[] = [];
  const warningSet = new Set<string>();

  const recordWarning = (msg: string) => {
    if (warningSet.has(msg)) return;
    warningSet.add(msg);
    warnings.push(msg);
    onWarning?.(msg);
    onTrace?.(`UYARI: ${msg}`);
  };

  let currentChunk: RenderedAudioChunk | null = null;
  let pendingChunkIdx = -1;
  let pendingChunkPromise: Promise<RenderedAudioChunk> | null = null;
  let disposed = false;

  const getSfxPcm = (type: SfxType): Float32Array => {
    let cached = sfxPcmCache.get(type);
    if (!cached) {
      cached = synthesizeSfxPcmSamples(type, safeRate);
      sfxPcmCache.set(type, cached);
    }
    return cached;
  };

  const releaseMediaAudioResources = (mediaId: string) => {
    localDecodedCache.delete(mediaId);
    const reader = audioReaders.get(mediaId);
    if (reader) {
      audioReaders.delete(mediaId);
      reader.dispose();
    }
    if (!preExistingCachedIds.has(mediaId)) {
      clearCachedAudioBuffer(mediaId);
    }
    const objUrl = tempUrlByMediaId.get(mediaId);
    if (objUrl) {
      tempUrlByMediaId.delete(mediaId);
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // ignore
      }
    }
  };

  const openMediabunnyAudioReader = async (
    item: MediaItem,
    optionalVideoAudio = false
  ): Promise<MediabunnyAudioTrackReader | null> => {
    if (deadAudioMediaIds.has(item.id)) return null;
    const existing = audioReaders.get(item.id);
    if (existing) return existing;

    const displayName = item.name || item.id;
    let input: Input | null = null;
    try {
      let source: BlobSource | UrlSource | null = null;
      if (loadMediaBlobById) {
        const stored = await loadMediaBlobById(item.id).catch(() => null);
        if (stored?.blob && stored.blob.size > 0) {
          source = new BlobSource(stored.blob, { maxCacheSize: DEMUXER_MAX_CACHE_BYTES });
        }
      }

      if (!source && item.url) {
        if (item.url.startsWith('blob:') || item.url.startsWith('data:')) {
          const resp = await fetch(item.url);
          if (!resp.ok) {
            throw new Error(`HTTP ${resp.status}`);
          }
          const blob = await resp.blob();
          source = new BlobSource(blob, { maxCacheSize: DEMUXER_MAX_CACHE_BYTES });
        } else {
          source = new UrlSource(item.url, { maxCacheSize: DEMUXER_MAX_CACHE_BYTES });
        }
      }

      if (!source) {
        deadAudioMediaIds.add(item.id);
        recordWarning(`Ses çözülemedi: "${displayName}" dosyası bulunamadı.`);
        return null;
      }

      input = new Input({
        formats: ALL_FORMATS,
        source,
      });

      const audioTrack = await input.getPrimaryAudioTrack();
      if (!audioTrack) {
        input.dispose();
        input = null;
        deadAudioMediaIds.add(item.id);
        if (!optionalVideoAudio) {
          recordWarning(`Ses çözülemedi: "${displayName}" içinde ses kanalı bulunamadı.`);
        }
        return null;
      }

      const canDec = await audioTrack.canDecode();
      if (!canDec) {
        const codecLabel = (await audioTrack.getCodec().catch(() => null)) ?? 'bilinmiyor';
        input.dispose();
        input = null;
        deadAudioMediaIds.add(item.id);
        recordWarning(
          `Ses çözülemedi: "${displayName}" (kodek "${codecLabel}" bu cihazda desteklenmiyor).`
        );
        return null;
      }

      const duration = Math.max(
        0.05,
        (await audioTrack.computeDuration().catch(() => 0)) || item.duration || safeDuration
      );
      const reader: MediabunnyAudioTrackReader = {
        mediaId: item.id,
        input,
        audioTrack,
        sink: new AudioSampleSink(audioTrack),
        durationSec: duration,
        sampleRate: audioTrack.sampleRate || safeRate,
        numberOfChannels: audioTrack.numberOfChannels || 2,
        dispose: () => {
          try {
            reader.input.dispose();
          } catch {
            // ignore
          }
        },
      };
      audioReaders.set(item.id, reader);
      return reader;
    } catch (err) {
      if (input) {
        try {
          input.dispose();
        } catch {
          // ignore
        }
      }
      deadAudioMediaIds.add(item.id);
      const reason = err instanceof Error && err.message ? err.message : String(err ?? 'bilinmeyen hata');
      recordWarning(`Ses çözülemedi: "${displayName}" (${reason}).`);
      return null;
    }
  };

  const loadDecodedMediaBuffer = async (item: MediaItem): Promise<AudioBuffer | null> => {
    if (deadAudioMediaIds.has(item.id)) return null;
    const localHit = localDecodedCache.get(item.id);
    if (localHit) return localHit;
    const preHit = getCachedAudioBuffer(item.id);
    if (preHit && !useInjectedDecoder) {
      localDecodedCache.set(item.id, preHit);
      return preHit;
    }

    const displayName = item.name || item.id;
    try {
      const srcUrl = await resolveAudioBufferUrl(item, loadMediaBlobById, tempUrlByMediaId);
      if (!srcUrl) {
        deadAudioMediaIds.add(item.id);
        recordWarning(`Ses çözülemedi: "${displayName}" dosyası bulunamadı.`);
        return null;
      }
      const fn = decodeAudioBuffer ?? decodeMediaToAudioBuffer;
      const decoded = await fn(item.id, srcUrl);
      localDecodedCache.set(item.id, decoded);
      return decoded;
    } catch (err) {
      deadAudioMediaIds.add(item.id);
      const reason = err instanceof Error && err.message ? err.message : String(err ?? 'bilinmeyen hata');
      recordWarning(`Ses çözülemedi: "${displayName}" (${reason}).`);
      return null;
    }
  };

  const renderChunkInternal = async (chunkIdx: number): Promise<RenderedAudioChunk> => {
    const chunkInfo = layout[Math.max(0, Math.min(layout.length - 1, chunkIdx))];
    const {
      index,
      startSample,
      endSample,
      chunkSamples,
      prerollSamples,
      renderStartSec,
      startSec,
      endSec,
    } = chunkInfo;

    const releaseExpiredMedia = () => {
      const safeEvictCutoff = endSec - AUDIO_PREROLL_SEC - 0.01;
      for (const [mediaId, maxEnd] of maxNeededEndByMediaId.entries()) {
        if (maxEnd <= safeEvictCutoff) {
          releaseMediaAudioResources(mediaId);
        }
      }
    };

    if (!hasPotentialAudio || disposed) {
      releaseExpiredMedia();
      return {
        index,
        startSample,
        endSample,
        startSec,
        endSec,
        ch0: new Float32Array(chunkSamples),
        ch1: new Float32Array(chunkSamples),
        hadAudibleSources: false,
      };
    }

    const renderTotalSamples = prerollSamples + chunkSamples;
    const offlineCtx = new OfflineCtx(2, renderTotalSamples, safeRate);
    const speechLimiter = createBroadcastSpeechLimiter(offlineCtx);
    speechLimiter.connect(offlineCtx.destination);
    let scheduledSources = 0;

    const scheduleBufferSlice = (
      decoded: AudioBuffer,
      timelineStartSec: number,
      timelineEndSec: number,
      sourceStartSec: number,
      gainValue: number,
      destNode: AudioNode
    ) => {
      const overlapStart = Math.max(timelineStartSec, renderStartSec);
      const overlapEnd = Math.min(timelineEndSec, endSec);
      if (overlapEnd - overlapStart <= 0.0005) return;

      const passedSec = Math.max(0, overlapStart - timelineStartSec);
      const offsetInSource = Math.max(0, sourceStartSec + passedSec);
      const avail = Math.max(0, decoded.duration - offsetInSource);
      const playDur = Math.min(overlapEnd - overlapStart, avail);
      if (playDur <= 0.0005) return;

      const whenInCtx = Math.max(0, overlapStart - renderStartSec);
      const src = offlineCtx.createBufferSource();
      src.buffer = decoded;
      const g = offlineCtx.createGain();
      g.gain.value = gainValue;
      src.connect(g);
      g.connect(destNode);
      src.start(whenInCtx, offsetInSource, playDur);
      scheduledSources++;
    };

    const scheduleStreamingWindow = async (
      reader: MediabunnyAudioTrackReader,
      timelineStartSec: number,
      timelineEndSec: number,
      sourceStartSec: number,
      gainValue: number,
      destNode: AudioNode
    ) => {
      const overlapStart = Math.max(timelineStartSec, renderStartSec);
      const overlapEnd = Math.min(timelineEndSec, endSec);
      if (overlapEnd - overlapStart <= 0.0005) return;

      const passedSec = Math.max(0, overlapStart - timelineStartSec);
      const winStart = Math.max(0, sourceStartSec + passedSec);
      const avail = Math.max(0, reader.durationSec - winStart);
      const playDur = Math.min(overlapEnd - overlapStart, avail);
      if (playDur <= 0.0005) return;

      const windowBuf = await decodeStreamingWindowToAudioBuffer(
        reader,
        offlineCtx,
        winStart,
        winStart + playDur
      );
      if (!windowBuf) return;

      const whenInCtx = Math.max(0, overlapStart - renderStartSec);
      const src = offlineCtx.createBufferSource();
      src.buffer = windowBuf;
      const g = offlineCtx.createGain();
      g.gain.value = gainValue;
      src.connect(g);
      g.connect(destNode);
      src.start(whenInCtx, 0, Math.min(playDur, windowBuf.duration));
      scheduledSources++;
    };

    // 1) Speech clips (loudness-normalized + masterAudioVolume, through speech limiter)
    for (const s of speechEntries) {
      if (s.timelineEndSec <= renderStartSec || s.timelineStartSec >= endSec) continue;
      if (useInjectedDecoder) {
        const decoded = await loadDecodedMediaBuffer(s.item);
        if (!decoded) continue;
        let normGain = normGainByMediaId.get(s.mediaId);
        if (normGain === undefined) {
          normGain = computeNormalizedSpeechGain(decoded);
          normGainByMediaId.set(s.mediaId, normGain);
        }
        const clipGain = Math.max(0, Math.min(3.0, s.clipVolume * normGain)) * masterVol;
        if (clipGain <= 0.0005) continue;
        scheduleBufferSlice(
          decoded,
          s.timelineStartSec,
          s.timelineEndSec,
          s.sourceStartSec,
          clipGain,
          speechLimiter
        );
      } else {
        const reader = await openMediabunnyAudioReader(s.item, false);
        if (!reader) continue;
        let normGain = normGainByMediaId.get(s.mediaId);
        if (normGain === undefined) {
          try {
            normGain = await computeStreamingLoudnessGain(reader);
          } catch (normErr) {
            normGain = 1;
            const reason =
              normErr instanceof Error && normErr.message ? normErr.message : 'analiz hatası';
            recordWarning(`Ses seviyesi analizi atlandı: "${s.item.name || s.mediaId}" (${reason}).`);
          }
          normGainByMediaId.set(s.mediaId, normGain);
        }
        const clipGain = Math.max(0, Math.min(3.0, s.clipVolume * normGain)) * masterVol;
        if (clipGain <= 0.0005) continue;
        try {
          await scheduleStreamingWindow(
            reader,
            s.timelineStartSec,
            s.timelineEndSec,
            s.sourceStartSec,
            clipGain,
            speechLimiter
          );
        } catch (decErr) {
          deadAudioMediaIds.add(s.mediaId);
          const reason =
            decErr instanceof Error && decErr.message ? decErr.message : 'decode hatası';
          recordWarning(`Ses çözülemedi: "${s.item.name || s.mediaId}" (${reason}).`);
        }
      }
    }

    // 2) Master audio fallback when speechClips is empty (through speech limiter)
    if (masterItem && !useSpeechClips && masterVol > 0.001) {
      if (useInjectedDecoder) {
        const decodedMaster = await loadDecodedMediaBuffer(masterItem);
        if (decodedMaster) {
          const masterEndSec = Math.min(safeDuration, decodedMaster.duration);
          scheduleBufferSlice(decodedMaster, 0, masterEndSec, 0, masterVol, speechLimiter);
        }
      } else {
        const reader = await openMediabunnyAudioReader(masterItem, false);
        if (reader) {
          try {
            const masterEndSec = Math.min(safeDuration, reader.durationSec);
            await scheduleStreamingWindow(reader, 0, masterEndSec, 0, masterVol, speechLimiter);
          } catch (decErr) {
            deadAudioMediaIds.add(masterItem.id);
            const reason =
              decErr instanceof Error && decErr.message ? decErr.message : 'decode hatası';
            recordWarning(`Ses çözülemedi: "${masterItem.name || masterItem.id}" (${reason}).`);
          }
        }
      }
    }

    // 3) Unmuted scene video audio (trim startOffset honored, through speech limiter)
    for (const v of videoEntries) {
      if (v.timelineEndSec <= renderStartSec || v.timelineStartSec >= endSec) continue;
      if (useInjectedDecoder) {
        const decodedVid = await loadDecodedMediaBuffer(v.item);
        if (!decodedVid) continue;
        scheduleBufferSlice(
          decodedVid,
          v.timelineStartSec,
          v.timelineEndSec,
          v.sourceStartSec,
          1,
          speechLimiter
        );
      } else {
        const reader = await openMediabunnyAudioReader(v.item, true);
        if (!reader) continue;
        try {
          await scheduleStreamingWindow(
            reader,
            v.timelineStartSec,
            v.timelineEndSec,
            v.sourceStartSec,
            1,
            speechLimiter
          );
        } catch (decErr) {
          deadAudioMediaIds.add(v.mediaId);
          const reason =
            decErr instanceof Error && decErr.message ? decErr.message : 'decode hatası';
          recordWarning(`Ses çözülemedi: "${v.item.name || v.mediaId}" (${reason}).`);
        }
      }
    }

    // 4) Background music (loop, fade-in/out, -22dB auto-ducking / manualVolume, musicDrops)
    if (bgMusicItem && resolvedBgVol > 0.001) {
      if (useInjectedDecoder) {
        const decodedMusic = await loadDecodedMediaBuffer(bgMusicItem);
        if (decodedMusic) {
          const trackDur = Math.max(0.05, decodedMusic.duration);
          const musicEndSec = bgMusicLoop ? safeDuration : Math.min(safeDuration, trackDur);
          const overlapStart = Math.max(0, renderStartSec);
          const overlapEnd = Math.min(musicEndSec, endSec);
          const playDur = overlapEnd - overlapStart;
          if (playDur > 0.0005) {
            const offsetInTrack = bgMusicLoop ? overlapStart % trackDur : overlapStart;
            const src = offlineCtx.createBufferSource();
            src.buffer = decodedMusic;
            src.loop = bgMusicLoop;
            if (bgMusicLoop) {
              src.loopStart = 0;
              src.loopEnd = decodedMusic.duration;
            }
            const g = offlineCtx.createGain();
            applyBgMusicEnvelopeToGain(g.gain, 0, overlapStart, {
              durationSec: safeDuration,
              baseVolume: resolvedBgVol,
              muted: Boolean(settings.bgMusicMuted),
              autoDuck: bgMusicAutoDuck,
              fadeInOut: bgMusicFadeInOut,
              speechClips,
              manualVolume: bgMusicManualVolume,
              musicDrops: resolvedMusicDrops,
            });
            src.connect(g);
            g.connect(offlineCtx.destination);
            src.start(0, offsetInTrack, playDur);
            scheduledSources++;
          }
        }
      } else {
        const reader = await openMediabunnyAudioReader(bgMusicItem, false);
        if (reader) {
          try {
            const trackDur = Math.max(0.05, reader.durationSec);
            const musicEndSec = bgMusicLoop ? safeDuration : Math.min(safeDuration, trackDur);
            const overlapStart = Math.max(0, renderStartSec);
            const overlapEnd = Math.min(musicEndSec, endSec);
            const totalPlayDur = overlapEnd - overlapStart;
            if (totalPlayDur > 0.0005) {
              const g = offlineCtx.createGain();
              applyBgMusicEnvelopeToGain(g.gain, 0, overlapStart, {
                durationSec: safeDuration,
                baseVolume: resolvedBgVol,
                muted: Boolean(settings.bgMusicMuted),
                autoDuck: bgMusicAutoDuck,
                fadeInOut: bgMusicFadeInOut,
                speechClips,
                manualVolume: bgMusicManualVolume,
                musicDrops: resolvedMusicDrops,
              });
              g.connect(offlineCtx.destination);

              let remaining = totalPlayDur;
              let cursorTimeline = overlapStart;
              while (remaining > 0.0005) {
                const offsetInTrack = bgMusicLoop ? cursorTimeline % trackDur : cursorTimeline;
                const sliceDur = Math.min(remaining, Math.max(0.001, trackDur - offsetInTrack));
                const sliceBuf = await decodeStreamingWindowToAudioBuffer(
                  reader,
                  offlineCtx,
                  offsetInTrack,
                  offsetInTrack + sliceDur
                );
                if (sliceBuf) {
                  const src = offlineCtx.createBufferSource();
                  src.buffer = sliceBuf;
                  src.connect(g);
                  src.start(
                    Math.max(0, cursorTimeline - overlapStart),
                    0,
                    Math.min(sliceDur, sliceBuf.duration)
                  );
                  scheduledSources++;
                }
                cursorTimeline += sliceDur;
                remaining -= sliceDur;
                if (!bgMusicLoop && cursorTimeline >= trackDur) break;
              }
            }
          } catch (decErr) {
            deadAudioMediaIds.add(bgMusicItem.id);
            const reason =
              decErr instanceof Error && decErr.message ? decErr.message : 'decode hatası';
            recordWarning(`Ses çözülemedi: "${bgMusicItem.name || bgMusicItem.id}" (${reason}).`);
          }
        }
      }
    }

    // 5) Synthesized timeline SFX events matching editor timing & gain (bypass speech limiter)
    for (const ev of resolvedSfxEvents) {
      const evStart = Math.max(0, ev.startSec);
      if (evStart >= endSec || evStart >= safeDuration) continue;
      const pcm = getSfxPcm(ev.type);
      const sfxDur = pcm.length / safeRate;
      const evEnd = Math.min(safeDuration, evStart + sfxDur);
      if (evEnd <= renderStartSec) continue;

      const sfxGain = Math.max(0, Math.min(1, dbToLinear(ev.gainDb)));
      if (sfxGain <= 0.0005) continue;

      const overlapStart = Math.max(evStart, renderStartSec);
      const overlapEnd = Math.min(evEnd, endSec);
      const playDur = overlapEnd - overlapStart;
      if (playDur <= 0.0005) continue;

      const sfxBuf = offlineCtx.createBuffer(1, pcm.length, safeRate);
      if (typeof sfxBuf.copyToChannel === 'function') {
        sfxBuf.copyToChannel(new Float32Array(pcm), 0);
      } else {
        sfxBuf.getChannelData(0).set(pcm);
      }
      const offsetInSfx = Math.max(0, overlapStart - evStart);
      const whenInCtx = Math.max(0, overlapStart - renderStartSec);

      const src = offlineCtx.createBufferSource();
      src.buffer = sfxBuf;
      const g = offlineCtx.createGain();
      g.gain.value = sfxGain;
      src.connect(g);
      g.connect(offlineCtx.destination);
      src.start(whenInCtx, offsetInSfx, Math.min(playDur, Math.max(0, sfxDur - offsetInSfx)));
      scheduledSources++;
    }

    let ch0: Float32Array;
    let ch1: Float32Array;
    if (scheduledSources === 0) {
      ch0 = new Float32Array(chunkSamples);
      ch1 = new Float32Array(chunkSamples);
    } else {
      const rendered = await offlineCtx.startRendering();
      const raw0 = rendered.getChannelData(0);
      const raw1 = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : raw0;
      const sliceEnd = Math.min(raw0.length, prerollSamples + chunkSamples);
      ch0 = new Float32Array(chunkSamples);
      ch1 = new Float32Array(chunkSamples);
      if (sliceEnd > prerollSamples) {
        ch0.set(raw0.subarray(prerollSamples, sliceEnd), 0);
        ch1.set(raw1.subarray(prerollSamples, sliceEnd), 0);
      }
    }

    // Free finished temporary audio buffers right after this chunk leaves their playback window
    releaseExpiredMedia();

    onTrace?.(
      `Ses parçası #${index + 1}/${layout.length} hazır (${startSec.toFixed(2)}s–${endSec.toFixed(2)}s, ${scheduledSources} kaynak)`
    );

    return {
      index,
      startSample,
      endSample,
      startSec,
      endSec,
      ch0,
      ch1,
      hadAudibleSources: scheduledSources > 0,
    };
  };

  const getChunkForIndex = async (chunkIdx: number): Promise<RenderedAudioChunk> => {
    const safeIdx = Math.max(0, Math.min(layout.length - 1, chunkIdx));
    if (currentChunk && currentChunk.index === safeIdx) {
      return currentChunk;
    }
    if (pendingChunkPromise && pendingChunkIdx === safeIdx) {
      return pendingChunkPromise;
    }
    pendingChunkIdx = safeIdx;
    pendingChunkPromise = renderChunkInternal(safeIdx).then((chunk) => {
      currentChunk = chunk;
      if (pendingChunkIdx === safeIdx) {
        pendingChunkPromise = null;
        pendingChunkIdx = -1;
      }
      return chunk;
    });
    return pendingChunkPromise;
  };

  return {
    sampleRate: safeRate,
    totalSamples,
    hasPotentialAudio,
    chunkCount: layout.length,
    sfxCount: resolvedSfxEvents.length,
    warnings,
    getChunkForIndex,
    async getChunkForSampleOffset(sampleOffset: number): Promise<RenderedAudioChunk> {
      const clamped = Math.max(0, Math.min(totalSamples - 1, Math.floor(sampleOffset)));
      if (currentChunk && clamped >= currentChunk.startSample && clamped < currentChunk.endSample) {
        return currentChunk;
      }
      const found = layout.findIndex((c) => clamped >= c.startSample && clamped < c.endSample);
      return getChunkForIndex(found >= 0 ? found : layout.length - 1);
    },
    async getChunkForTime(timeSec: number): Promise<RenderedAudioChunk> {
      const targetSample = Math.max(0, Math.min(totalSamples - 1, Math.floor(Math.max(0, timeSec) * safeRate)));
      return this.getChunkForSampleOffset(targetSample);
    },
    dispose() {
      disposed = true;
      currentChunk = null;
      pendingChunkPromise = null;
      for (const mediaId of Array.from(maxNeededEndByMediaId.keys())) {
        releaseMediaAudioResources(mediaId);
      }
      sfxPcmCache.clear();
      normGainByMediaId.clear();
      deadAudioMediaIds.clear();
    },
  };
}

export async function runNewExport(options: NewExportOptions): Promise<NewExportResult> {
  const {
    timings,
    settings,
    totalDuration,
    quality = NEW_EXPORT_DEFAULT_QUALITY,
    mediaMap,
    hasAnyAudio,
    subtitles,
    subtitleStyle,
    speechClips,
    mediaItems = [],
    loadMediaBlobById,
    signal,
    onProgress,
    hooks,
  } = options;

  const nowFn = hooks?.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const startedMs = nowFn();
  const qualityConfig = getNewExportQualityConfig(settings.format, quality);
  const fps = qualityConfig.fps;
  const safeDuration = Math.max(0.5, Number.isFinite(totalDuration) ? totalDuration : 0.5);
  const totalFrames = Math.max(1, Math.round(safeDuration * fps));
  const encodedDurationSec = totalFrames / fps;

  const logicalRes = getResolution(settings.format);
  const outW = qualityConfig.width;
  const outH = qualityConfig.height;
  const scaleX = outW / logicalRes.width;
  const scaleY = outH / logicalRes.height;
  const videoBitrate = qualityConfig.bitrate;
  const fileName = buildNewExportFileName(settings.format, new Date(), qualityConfig.id);
  const mimeType = 'video/mp4';
  const backpressureGate = createEncoderBackpressureGate(
    hooks?.maxEncoderQueueSize ?? qualityConfig.maxEncoderQueueSize
  );

  const traces: string[] = [];
  const warnings: string[] = [];
  const warningSet = new Set<string>();
  let stage = 'Başlatılıyor';
  let encodedFrames = 0;
  let bytesWritten = 0;
  let codecCandidate: { codec: string; hardwareAcceleration: HardwareAcceleration } | null = null;
  let activeVideoEncoderConfig: VideoEncoderConfig | null = null;
  let activeAudioEncoderConfig: AudioEncoderConfig | null = null;
  let videoDecodeMs = 0;
  let audioMs = 0;
  let renderFrameMs = 0;
  let encodeMs = 0;
  let diskWriteMs = 0;

  const logTrace = (msg: string) => {
    const dt = ((nowFn() - startedMs) / 1000).toFixed(2);
    traces.push(`[+${dt}s] ${msg}`);
  };

  const addWarning = (msg: string) => {
    if (warningSet.has(msg)) return;
    warningSet.add(msg);
    warnings.push(msg);
    logTrace(`UYARI: ${msg}`);
  };

  logTrace(
    `Hedef (${qualityConfig.id}): ${outW}x${outH} @ ${fps} FPS (~${qualityConfig.bitrateMbps} Mbps, H.264 Seviye ${qualityConfig.minAvcLevelLabel}, ${totalFrames} kare), dosya=${fileName}`
  );

  const wake = await acquireKeepScreenAwake(hooks);
  logTrace(`Ekran açık tutma: ${wake.active ? 'aktif' : 'desteklenmiyor/kapalı'}`);

  const emitProgress = (
    pct: number,
    stageLabel: string,
    currentFrame = encodedFrames,
    currentTime = encodedFrames / fps
  ) => {
    const elapsedMs = Math.max(1, nowFn() - startedMs);
    onProgress({
      stageLabel,
      progress: Math.max(0, Math.min(100, pct)),
      currentFrame,
      totalFrames,
      currentTime,
      totalDuration: encodedDurationSec,
      bytesWritten,
      elapsedMs,
      fpsActual: currentFrame > 0 ? currentFrame / (elapsedMs / 1000) : 0,
      keepScreenAwakeActive: wake.active,
      warnings: warnings.length > 0 ? [...warnings] : undefined,
    });
  };

  const nativeAndroid = isNativeAndroidPlatform(hooks);
  const diskSink: NewExportDiskSink = hooks?.openNativeGallerySink
    ? hooks.openNativeGallerySink(fileName, mimeType)
    : nativeAndroid
      ? createAndroidMediaGallerySink(fileName, mimeType)
      : createWebFallbackSink(mimeType);

  let canvas: HTMLCanvasElement | null = null;
  let output: Output<Mp4OutputFormat, AppendOnlyStreamTarget> | null = null;
  let tempImageUrls: string[] = [];
  let videoPool: ReturnType<typeof createMediabunnyVideoPool> | null = null;
  let audioMixer: ChunkedAudioMixer | null = null;
  let sinkCompleted = false;

  try {
    throwIfAborted(signal);

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      stage = 'Yazı tipleri hazırlanıyor';
      emitProgress(1, 'Yazı tipleri hazırlanıyor…', 0, 0);
      await document.fonts.ready.catch(() => {});
    }

    throwIfAborted(signal);
    stage = 'Görseller hazırlanıyor';
    emitProgress(2, 'Sahne medyaları hazırlanıyor…', 0, 0);
    const preparedImages = await prepareImageAssets({
      timings,
      baseMediaMap: mediaMap,
      mediaItems,
      loadMediaBlobById,
      signal,
    });
    tempImageUrls = preparedImages.tempUrls;
    const baseMediaMap = preparedImages.mediaMap;
    const nonVideoBaseMap = new Map<string, MediaAssetEntry>();
    baseMediaMap.forEach((entry, id) => {
      if (entry.kind !== 'video') {
        nonVideoBaseMap.set(id, entry);
      }
    });
    videoPool = createMediabunnyVideoPool({
      mediaItems,
      baseMediaMap,
      loadMediaBlobById,
      openSequentialVideoStream: hooks?.openSequentialVideoStream,
      onTrace: logTrace,
    });
    logTrace(`Görseller hazır (${nonVideoBaseMap.size} görsel, video akışları mediabunny ile sıralı çözülecek)`);

    throwIfAborted(signal);
    stage = 'H.264 kodlayıcı doğrulanıyor';
    emitProgress(3, `H.264 ${qualityConfig.label} doğrulanıyor…`, 0, 0);
    if (hooks?.probeVideoConfig) {
      codecCandidate = await hooks.probeVideoConfig(outW, outH, fps, videoBitrate);
      if (!codecCandidate) {
        throw new Error(
          `Seçilen kalite (${qualityConfig.label} · ${outW}×${outH}) bu cihazda desteklenmiyor. Kalite sessizce düşürülmedi.`
        );
      }
    } else {
      const probe = await probeNewExportQualityPreset(settings.format, qualityConfig.id);
      if (!probe.supported || !probe.codecCandidate) {
        throw new Error(
          probe.reason ||
            `Seçilen kalite (${qualityConfig.label} · ${outW}×${outH}) desteklenmiyor. Kalite sessizce düşürülmedi.`
        );
      }
      codecCandidate = probe.codecCandidate;
    }
    logTrace(
      `H.264 doğrulandı: ${codecCandidate.codec} (${codecCandidate.hardwareAcceleration}, Seviye ${qualityConfig.minAvcLevelLabel}, ${qualityConfig.bitrateMbps} Mbps)`
    );

    const resolvedSfxEvents = resolveProjectSfxEvents({
      timings,
      settings,
      speechClips,
      explicitSfxEvents: options.sfxEvents,
    });
    const resolvedHasAudio = Boolean(hasAnyAudio || resolvedSfxEvents.length > 0);

    let audioSampleRate = 48000;
    let aacSupported = false;
    if (resolvedHasAudio) {
      stage = 'Ses miksajı hazırlanıyor';
      emitProgress(4, 'Ses kanalları hazırlanıyor…', 0, 0);
      const canEncodeAacFn =
        hooks?.canEncodeAac ??
        (async (rate: number) =>
          canEncodeAudio('aac', {
            numberOfChannels: 2,
            sampleRate: rate,
            quality: new Quality({ bitrate: 128_000, bitrateMode: 'variable' }),
          }));

      if (await canEncodeAacFn(48000)) {
        audioSampleRate = 48000;
        aacSupported = true;
      } else if (await canEncodeAacFn(44100)) {
        audioSampleRate = 44100;
        aacSupported = true;
      }

      if (aacSupported) {
        audioMixer = createChunkedAudioMixer({
          timings,
          settings,
          durationSec: encodedDurationSec,
          sampleRate: audioSampleRate,
          mediaItems,
          speechClips,
          sfxEvents: resolvedSfxEvents,
          musicDrops: options.musicDrops,
          loadMediaBlobById,
          offlineAudioContextClass: hooks?.offlineAudioContextClass,
          decodeAudioBuffer: hooks?.decodeAudioBuffer,
          onTrace: logTrace,
          onWarning: addWarning,
        });
        if (!audioMixer) {
          addWarning(
            'Ses miksaj motoru (OfflineAudioContext) kullanılamıyor; video sessiz dışa aktarılıyor.'
          );
          emitProgress(4, 'Uyarı: Ses miksaj motoru yok, video sessiz yazılacak…', 0, 0);
        } else if (audioMixer.hasPotentialAudio) {
          logTrace(
            `Parçalı ses miksajı hazır: ${audioMixer.chunkCount} parça (${audioMixer.sampleRate} Hz, SFX=${audioMixer.sfxCount}, mediabunny=${hooks?.decodeAudioBuffer ? 'test-hook' : 'aktif'})`
          );
        } else {
          logTrace('Etkin ses kaynağı yok, video sessiz yazılacak');
        }
      } else {
        addWarning(
          'AAC ses kodlayıcı bu cihazda desteklenmiyor; video sessiz olarak dışa aktarılıyor.'
        );
        emitProgress(4, 'Uyarı: AAC desteklenmiyor, video sessiz yazılacak…', 0, 0);
      }
    }

    throwIfAborted(signal);
    if (typeof document === 'undefined') {
      throw new Error('Canvas oluşturmak için tarayıcı ortamı gerekli.');
    }
    canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('2D Canvas bağlamı oluşturulamadı.');
    }

    stage = 'Mediabunny çıkış akışı açılıyor';
    const diskWritable = new WritableStream<Uint8Array>({
      async write(chunk) {
        throwIfAborted(signal);
        const tWriteStart = nowFn();
        await diskSink.writeChunk(chunk);
        diskWriteMs += Math.max(0, nowFn() - tWriteStart);
        bytesWritten += chunk.byteLength;
      },
      async abort() {
        await diskSink.abort();
      },
    });

    const format = new Mp4OutputFormat({
      fastStart: 'fragmented',
      minimumFragmentDuration: 1,
    });
    const target = new AppendOnlyStreamTarget(diskWritable);
    output = new Output({
      format,
      target,
    });

    const videoSource = new CanvasSource(canvas, {
      codec: 'avc',
      quality: new Quality({ bitrate: videoBitrate, bitrateMode: 'variable' }),
      fullCodecString: codecCandidate.codec,
      hardwareAcceleration: codecCandidate.hardwareAcceleration,
      keyFrameInterval: 1,
      latencyMode: 'quality',
      onEncoderConfig: (cfg) => {
        activeVideoEncoderConfig = cfg;
        if (
          (cfg.width && cfg.width !== outW) ||
          (cfg.height && cfg.height !== outH)
        ) {
          throw new Error(
            `Kodlayıcı hedef çözünürlüğü (${outW}×${outH}) yerine ${cfg.width}×${cfg.height} yapılandırdı; sessiz kalite düşürme engellendi.`
          );
        }
      },
      onEncodedSample: () => {
        backpressureGate.onFrameSubmitted();
      },
      onEncodedPacket: () => {
        backpressureGate.onPacketEmitted();
      },
    });
    output.addVideoTrack(videoSource, { frameRate: fps });

    const useAudioTrack = Boolean(
      aacSupported && audioMixer && audioMixer.hasPotentialAudio
    );
    const audioSource = useAudioTrack
      ? new AudioSampleSource({
          codec: 'aac',
          quality: new Quality({ bitrate: 128_000, bitrateMode: 'variable' }),
          onEncoderConfig: (cfg) => {
            activeAudioEncoderConfig = cfg;
          },
        })
      : null;
    if (audioSource) {
      output.addAudioTrack(audioSource);
    }

    await output.start();
    logTrace(
      `Mediabunny Output.start() tamamlandı (fragmented MP4, maxKuyruk=${backpressureGate.getStats().maxQueueLimit})`
    );

    const effectiveSampleRate = audioMixer?.sampleRate ?? audioSampleRate;
    const totalAudioSamples = useAudioTrack && audioMixer ? audioMixer.totalSamples : 0;
    let audioSampleOffset = 0;

    const freqBuf = new Uint8Array(64);
    const frameDuration = 1 / fps;
    stage = 'Kare kare render ve H.264/AAC kodlama';

    for (let kareNo = 0; kareNo < totalFrames; kareNo++) {
      throwIfAborted(signal);
      await backpressureGate.waitForCapacity(signal);
      const time = kareNo / fps;

      const active = resolveSceneAtTime(timings, time);
      const currVideoTargets: DesiredVideoStreamTarget[] = [];
      const prevVideoTargets: DesiredVideoStreamTarget[] = [];

      if (active) {
        if (active.current.scene.type === 'media') {
          const playbackMap = getActiveMediaPlaybackMap(active.current.scene);
          playbackMap.forEach((directive, mediaId) => {
            if (!videoPool?.isVideoMedia(mediaId)) return;
            const startOffset = Math.max(0, directive.startOffset || 0);
            currVideoTargets.push({
              streamKey: `${active.current.scene.id}::${mediaId}::${startOffset.toFixed(4)}`,
              mediaId,
              startOffset,
              targetVideoTime: startOffset + Math.max(0, active.localTime),
            });
          });
        }
        if (
          active.previous &&
          active.previous.scene.type === 'media' &&
          active.current.scene.transition !== 'none' &&
          active.transitionProgress < 1
        ) {
          const prevMap = getActiveMediaPlaybackMap(active.previous.scene);
          prevMap.forEach((directive, mediaId) => {
            if (!videoPool?.isVideoMedia(mediaId)) return;
            const startOffset = Math.max(0, directive.startOffset || 0);
            prevVideoTargets.push({
              streamKey: `${active.previous!.scene.id}::${mediaId}::${startOffset.toFixed(4)}`,
              mediaId,
              startOffset,
              targetVideoTime: startOffset + Math.max(0, active.previous!.scene.duration),
            });
          });
        }
      }

      const tDecodeStart = nowFn();
      await videoPool.syncAndDecodeFrame(currVideoTargets, prevVideoTargets);
      videoDecodeMs += Math.max(0, nowFn() - tDecodeStart);

      if (useAudioTrack && audioMixer) {
        const tWaveStart = nowFn();
        const waveChunk = await audioMixer.getChunkForTime(time);
        computeOfflineFrequencyData(
          [waveChunk.ch0, waveChunk.ch1],
          effectiveSampleRate,
          Math.max(0, time - waveChunk.startSec),
          freqBuf
        );
        audioMs += Math.max(0, nowFn() - tWaveStart);
      } else {
        freqBuf.fill(0);
      }

      const mediaMapViews =
        currVideoTargets.length > 0 || prevVideoTargets.length > 0
          ? videoPool.getMediaMapViews(nonVideoBaseMap, currVideoTargets, prevVideoTargets)
          : { currentMap: nonVideoBaseMap, previousMap: nonVideoBaseMap };

      const tRenderStart = nowFn();
      ctx.save();
      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      renderFrame({
        ctx,
        timings,
        settings,
        time,
        mediaMap: mediaMapViews.currentMap,
        previousMediaMap: mediaMapViews.previousMap,
        frequencyData: freqBuf,
        hasAudioSource: useAudioTrack,
        isPlaying: true,
        subtitles,
        subtitleStyle,
        showEndScreenGuides: false,
        isExport: false,
      });
      ctx.restore();
      renderFrameMs += Math.max(0, nowFn() - tRenderStart);

      const writeBeforeEncode = diskWriteMs;
      const tEncodeStart = nowFn();
      await videoSource.add(time, frameDuration);
      encodeMs += Math.max(0, nowFn() - tEncodeStart - (diskWriteMs - writeBeforeEncode));
      encodedFrames = kareNo + 1;

      // Interleave chunked sample-accurate AAC audio synchronized with video timestamps
      if (audioSource && audioMixer) {
        const writeBeforeAudio = diskWriteMs;
        const tAudioStart = nowFn();
        while (audioSampleOffset < totalAudioSamples) {
          throwIfAborted(signal);
          const sampleTime = audioSampleOffset / effectiveSampleRate;
          if (sampleTime > time + frameDuration && kareNo < totalFrames - 1) {
            break;
          }
          const activeAudioChunk = await audioMixer.getChunkForSampleOffset(audioSampleOffset);
          const localOffset = audioSampleOffset - activeAudioChunk.startSample;
          const remainingInChunk = activeAudioChunk.endSample - audioSampleOffset;
          const len = Math.min(
            AUDIO_CHUNK_FRAMES,
            remainingInChunk,
            totalAudioSamples - audioSampleOffset
          );
          if (len <= 0) break;

          const planar = new Float32Array(len * 2);
          planar.set(activeAudioChunk.ch0.subarray(localOffset, localOffset + len), 0);
          planar.set(activeAudioChunk.ch1.subarray(localOffset, localOffset + len), len);

          const sample = new AudioSample({
            data: planar,
            format: 'f32-planar',
            numberOfChannels: 2,
            sampleRate: effectiveSampleRate,
            timestamp: sampleTime,
          });
          try {
            await audioSource.add(sample);
          } finally {
            sample.close();
          }
          audioSampleOffset += len;
        }
        audioMs += Math.max(0, nowFn() - tAudioStart - (diskWriteMs - writeBeforeAudio));
      }

      if (kareNo === 0 || kareNo === totalFrames - 1 || kareNo % 5 === 0) {
        const pct = 5 + ((kareNo + 1) / totalFrames) * 90;
        emitProgress(
          pct,
          `Kare ${kareNo + 1}/${totalFrames} kodlanıyor…`,
          kareNo + 1,
          Math.min(encodedDurationSec, (kareNo + 1) / fps)
        );
        await sleepZero();
      }
    }

    audioMixer?.dispose();
    audioMixer = null;
    await videoPool.disposeAll();
    releaseRendererScratchBuffers();

    throwIfAborted(signal);
    stage = 'Fragmented MP4 sonlandırılıyor';
    emitProgress(97, 'MP4 akışı sonlandırılıyor…', totalFrames, encodedDurationSec);
    const tFinalizeStart = nowFn();
    const writeBeforeFinalize = diskWriteMs;
    await output.finalize();
    encodeMs += Math.max(0, nowFn() - tFinalizeStart - (diskWriteMs - writeBeforeFinalize));
    logTrace(`Output.finalize() tamamlandı (~${bytesWritten} bayt yazıldı)`);

    throwIfAborted(signal);
    stage = 'Galeriye kaydediliyor';
    emitProgress(99, 'Galeriye kaydediliyor…', totalFrames, encodedDurationSec);
    const tFinishStart = nowFn();
    const finishRes = await diskSink.finish();
    diskWriteMs += Math.max(0, nowFn() - tFinishStart);
    sinkCompleted = true;
    bytesWritten = finishRes.bytesWritten || bytesWritten;

    const remuxed = Boolean(finishRes.remuxed);
    const remuxStatus = finishRes.remuxStatus ?? (nativeAndroid ? 'unknown' : 'web');
    const remuxError = finishRes.remuxError ?? null;
    if (remuxStatus === 'ok' && remuxed) {
      logTrace('MP4 remux tamamlandı (yeniden encode edilmeden normal MP4 oluşturuldu)');
    } else if (remuxStatus === 'failed') {
      addWarning(
        `MP4 remux başarısız oldu, ham fragmented MP4 korundu: ${remuxError || 'bilinmeyen hata'}`
      );
    }

    let blobUrl: string | null = null;
    if (finishRes.blob && typeof URL !== 'undefined') {
      blobUrl = URL.createObjectURL(finishRes.blob);
    }
    const previewUrl = resolvePlayableVideoUrl({
      previewUrl: blobUrl,
      nativeUri: finishRes.uri,
    });

    const shouldOpenShareSheet = options.openShareSheet !== false;
    if (nativeAndroid && finishRes.uri && shouldOpenShareSheet) {
      try {
        if (options.hooks?.openShareSheet) {
          await options.hooks.openShareSheet(finishRes.uri, fileName);
        } else {
          await Share.share({
            title: 'Wero Studio Video',
            text: fileName,
            url: finishRes.uri,
            dialogTitle: 'Videoyu Kaydet veya Paylaş',
          });
        }
      } catch {
        // Sharing dialog dismissed by user; file stays in Gallery
      }
    } else if (!nativeAndroid && blobUrl && shouldOpenShareSheet && typeof document !== 'undefined') {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    const bpStats = backpressureGate.getStats();
    const elapsedMs = Math.max(1, nowFn() - startedMs);
    const codecUsed = activeVideoEncoderConfig?.codec ?? codecCandidate.codec;
    const hardwareAccelerationUsed: HardwareAcceleration =
      activeVideoEncoderConfig?.hardwareAcceleration ?? codecCandidate.hardwareAcceleration;
    const profile = buildTimingProfile(
      { videoDecodeMs, audioMs, renderFrameMs, encodeMs, diskWriteMs },
      elapsedMs
    );

    logTrace(
      `Tamamlandı: ${finishRes.savedLocation || fileName} (${(elapsedMs / 1000).toFixed(2)} sn, maksKuyruk=${bpStats.maxObservedQueueDepth}, bekleme=${bpStats.backpressureWaits})`
    );
    emitProgress(100, 'Tamamlandı', totalFrames, encodedDurationSec);

    const logText = [
      '=== WERO STUDIO EXPORT HIZ RAPORU ===',
      `Dosya: ${fileName}`,
      `Kalite: ${qualityConfig.id} · ${outW}x${outH} @ ${fps} FPS · ${(videoBitrate / 1_000_000).toFixed(1)} Mbps`,
      `Codec: ${codecUsed}`,
      `Donanım Hızlandırma (hardwareAcceleration): ${hardwareAccelerationUsed}`,
      `MP4 Remux: ${remuxStatus}${remuxError ? ` (${remuxError})` : ''}`,
      `Kare Sayısı: ${encodedFrames}/${totalFrames}`,
      `Ses: ${useAudioTrack ? 'AAC kodlandı' : 'Sessiz'}`,
      `Maks Encoder Kuyruğu: ${bpStats.maxObservedQueueDepth} (bekleme=${bpStats.backpressureWaits})`,
      ...formatTimingProfileLines(profile),
      ...(warnings.length > 0 ? ['', '--- Uyarılar ---', ...warnings.map((w) => `! ${w}`)] : []),
      '',
      '--- Adım Geçmişi ---',
      ...traces,
    ].join('\n');

    return {
      fileName,
      mimeType,
      quality: qualityConfig.id,
      width: outW,
      height: outH,
      fps,
      bitrate: videoBitrate,
      totalFrames,
      encodedFrames,
      durationSec: encodedDurationSec,
      bytesWritten,
      elapsedMs,
      isNativeAndroid: nativeAndroid,
      nativeUri: finishRes.uri,
      previewUrl,
      savedLocation: finishRes.savedLocation,
      blobUrl,
      blob: finishRes.blob,
      codecUsed,
      hardwareAccelerationUsed,
      profile,
      remuxed,
      remuxStatus,
      remuxError,
      audioEncoded: useAudioTrack,
      audioWarning: warnings.length > 0 ? warnings.join(' | ') : null,
      warnings: [...warnings],
      logText,
    };
  } catch (err) {
    backpressureGate.releaseAll();
    if (output && output.state !== 'finalized' && output.state !== 'canceled') {
      await output.cancel().catch(() => {});
    }
    if (!sinkCompleted) {
      await diskSink.abort().catch(() => {});
    }

    if (signal.aborted || err instanceof NewExportCancelledError) {
      throw new NewExportCancelledError();
    }

    const elapsedMs = Math.max(1, nowFn() - startedMs);
    const bpStats = backpressureGate.getStats();
    const errorLog = buildNewExportErrorLog({
      stage,
      error: err,
      fileName,
      quality: qualityConfig.id,
      width: outW,
      height: outH,
      fps,
      bitrate: videoBitrate,
      totalFrames,
      encodedFrames,
      bytesWritten,
      elapsedMs,
      maxObservedQueueDepth: bpStats.maxObservedQueueDepth,
      backpressureWaits: bpStats.backpressureWaits,
      codecCandidate,
      activeVideoEncoderConfig,
      activeAudioEncoderConfig,
      profile: buildTimingProfile(
        { videoDecodeMs, audioMs, renderFrameMs, encodeMs, diskWriteMs },
        elapsedMs
      ),
      warnings,
      traces,
    });
    const baseMsg = err instanceof Error && err.message ? err.message : 'Bilinmeyen dışa aktarma hatası.';
    throw new NewExportFailureError(baseMsg, errorLog);
  } finally {
    backpressureGate.releaseAll();
    audioMixer?.dispose();
    audioMixer = null;
    await videoPool?.disposeAll().catch(() => {});
    releaseRendererScratchBuffers();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    for (const u of tempImageUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    }
    await wake.release();
  }
}
