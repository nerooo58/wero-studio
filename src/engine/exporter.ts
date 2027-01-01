import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import {
  ExportFps,
  ExportResolution,
  MediaItem,
  ProjectSettings,
  SceneTiming,
  getExportOutputResolution,
  getExportVideoBitrate,
  getResolution,
} from '../types';
import {
  ExportRouteId,
  detectQualityDowngrade,
  formatActualExportFileName,
} from './exportReliability';
import { MediaAssetEntry } from '../scenes/common';
import { getActiveMediaPlaybackMap } from '../scenes/mediaSlots';
import { audioEngine } from './audioEngine';
import {
  computeExportFrameSchedule,
  computeOfflineFrequencyData,
  normalizeMonotonicChunkTiming,
} from './exportHelpers';
import { releaseRendererScratchBuffers, renderFrame } from './renderer';
import { resolveSceneAtTime } from './timeline';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import {
  clearCachedAudioBuffer,
  decodeMediaToAudioBuffer,
  getAllCachedAudioBuffers,
  getCachedAudioBuffer,
} from '../subtitles/audioAnalysis';
import { applyBgMusicEnvelopeToGain } from './bgMusicMix';
import { computeNormalizedSpeechGain, createBroadcastSpeechLimiter } from './audioLoudness';
import {
  type AppEncoderSettings,
  type EncoderSettingsStoreAdapter,
  HARDWARE_BLOCKED_ENCODER_NOTICE,
  getCurrentAppVersion,
  isHardwareEncoderBlockedForVersion,
  loadAppEncoderSettings,
  markHardwareEncoderProbeFinished,
  markHardwareEncoderProbeStarted,
} from '../storage/studioStorage';

export interface SupportedMimeInfo {
  mimeType: string;
  extension: string;
}

/**
 * Fallback codec selection for environments lacking WebCodecs.
 * WebM (VP8/VP9 + Opus) is preferred over MediaRecorder MP4 because Android WebView's
 * MediaRecorder MP4 container suffers from timestamp drift, whereas our primary WebCodecs +
 * mp4-muxer pipeline produces compliant native MP4 directly.
 */
export function pickSupportedMimeType(): SupportedMimeInfo | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates: SupportedMimeInfo[] = [
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', extension: 'webm' };
}

export interface ExportJobOptions {
  timings: SceneTiming[];
  settings: ProjectSettings;
  totalDuration: number;
  mediaMap: Map<string, MediaAssetEntry>;
  masterAudioEl: HTMLAudioElement | null;
  hasAnyAudio: boolean;
  onProgress: (info: {
    progress: number;
    currentTime: number;
    mimeType: string;
    extension: string;
    stageLabel?: string;
    notice?: string;
  }) => void;
  signal: AbortSignal;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  speechClips?: SpeechClip[];
  mediaItems?: MediaItem[];
  preferSoftwareOnly?: boolean;
  encoderBlockedNotice?: string | null;
  onEncoderSettingsUpdated?: (next: AppEncoderSettings) => void;
}

export interface ExportJobResult {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  fileName: string;
  requestedResolution?: ExportResolution;
  requestedFps?: ExportFps;
  actualResolution?: ExportResolution;
  actualFps?: ExportFps;
  wasDowngraded?: boolean;
  downgradeNotice?: string | null;
  exportRoute?: ExportRouteId;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('Dışa aktarma iptal edildi.');
  }
}

function isMobileOrTabletDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /Android|iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints ?? 0) > 1
  );
}

export interface LowRamNavInfo {
  userAgent?: string;
  deviceMemory?: number;
}

export function isLowRamAndroidDevice(navInfo?: LowRamNavInfo): boolean {
  const ua =
    navInfo?.userAgent !== undefined
      ? navInfo.userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  if (!/Android/i.test(ua)) return false;

  const mem =
    navInfo?.deviceMemory !== undefined
      ? navInfo.deviceMemory
      : typeof navigator !== 'undefined' && 'deviceMemory' in navigator
        ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
        : undefined;

  if (typeof mem === 'number' && Number.isFinite(mem) && mem > 0) {
    return mem <= 3;
  }
  return true;
}

export interface JsFallbackPassPlan {
  lowRamAndroid: boolean;
  effectiveResolution: ExportResolution;
  effectiveFps: ExportFps;
  singlePassOnly: boolean;
  maxAudioSampleRate: number;
  downgrade: ReturnType<typeof detectQualityDowngrade>;
  passNotice: string | null;
}

export const LOW_RAM_ANDROID_FALLBACK_NOTICE =
  '2 GB RAM Android cihaz koruması nedeniyle JS yedek dışa aktarma 720p 30 FPS tek geçişle sınırlandırıldı.' as const;

export function resolveJsFallbackPassPlan(params: {
  requestedResolution?: ExportResolution;
  requestedFps?: ExportFps;
  preferSoftwareOnly?: boolean;
  lowRamAndroid?: boolean;
}): JsFallbackPassPlan {
  const requestedResolution: ExportResolution = params.requestedResolution ?? '1080p';
  const requestedFps: ExportFps = params.requestedFps ?? 30;
  const lowRamAndroid = params.lowRamAndroid ?? isLowRamAndroidDevice();

  const effectiveResolution: ExportResolution = lowRamAndroid
    ? '720p'
    : requestedResolution;
  const effectiveFps: ExportFps = lowRamAndroid
    ? ((requestedFps > 30 ? 30 : requestedFps) as ExportFps)
    : requestedFps;

  const downgrade = detectQualityDowngrade({
    requestedResolution,
    requestedFps,
    actualResolution: effectiveResolution,
    actualFps: effectiveFps,
    reason: lowRamAndroid
      ? '2 GB RAM Android cihaz koruması nedeniyle'
      : 'Cihaz sınırları nedeniyle',
  });

  return {
    lowRamAndroid,
    effectiveResolution,
    effectiveFps,
    singlePassOnly: lowRamAndroid,
    maxAudioSampleRate: lowRamAndroid ? 44100 : 48000,
    downgrade,
    passNotice: downgrade.notice ?? (lowRamAndroid ? LOW_RAM_ANDROID_FALLBACK_NOTICE : null),
  };
}

/**
 * Lightweight active-scene video pool for exports.
 * Keeps ONLY the video elements required by the active (and transitioning previous)
 * scene open in hardware/software decoders, immediately freeing finished videos so
 * long multi-video projects never crash tablet RAM at %0 or mid-export.
 */
interface ExportVideoPool {
  syncActiveVideos: (keepIds: Set<string>) => Promise<Map<string, HTMLVideoElement>>;
  getMediaMapView: (baseMap: Map<string, MediaAssetEntry>) => Map<string, MediaAssetEntry>;
  getLoadedVideo: (mediaId: string) => HTMLVideoElement | null;
  disposeAll: () => void;
}

function unloadVideoElement(video: HTMLVideoElement): void {
  try {
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch {
    // ignore cleanup errors on detached elements
  }
}

function createExportVideoPool(
  mediaItems: MediaItem[],
  maxActiveDecoders: number
): ExportVideoPool {
  const itemById = new Map<string, MediaItem>();
  mediaItems.forEach((m) => {
    if (m.kind === 'video') itemById.set(m.id, m);
  });

  const activeVideos = new Map<string, HTMLVideoElement>();
  const videoMeta = new Map<string, { width: number; height: number }>();

  const loadVideo = async (mediaId: string): Promise<HTMLVideoElement | null> => {
    const existing = activeVideos.get(mediaId);
    if (existing) return existing;
    const item = itemById.get(mediaId);
    if (!item || !item.url) return null;

    const video = document.createElement('video');
    video.preload = 'metadata';
    video.playsInline = true;
    video.muted = true;
    video.crossOrigin = 'anonymous';

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        video.removeEventListener('loadeddata', done);
        video.removeEventListener('loadedmetadata', done);
        video.removeEventListener('error', done);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 1500);
      video.addEventListener('loadeddata', done, { once: true });
      video.addEventListener('loadedmetadata', done, { once: true });
      video.addEventListener('error', done, { once: true });
      video.src = item.url;
      try {
        video.load();
      } catch {
        done();
      }
    });

    videoMeta.set(mediaId, {
      width: video.videoWidth || item.width || 0,
      height: video.videoHeight || item.height || 0,
    });
    activeVideos.set(mediaId, video);
    return video;
  };

  return {
    async syncActiveVideos(keepIds: Set<string>): Promise<Map<string, HTMLVideoElement>> {
      // Immediately release any video no longer needed by the current/transitioning scene
      for (const [id, v] of Array.from(activeVideos.entries())) {
        if (!keepIds.has(id)) {
          unloadVideoElement(v);
          activeVideos.delete(id);
        }
      }

      // Guard hard decoder cap on tablet/mobile WebView
      const orderedIds = Array.from(keepIds).slice(0, Math.max(1, maxActiveDecoders));
      for (const id of orderedIds) {
        if (!activeVideos.has(id)) {
          await loadVideo(id);
        }
      }
      return activeVideos;
    },

    getMediaMapView(baseMap: Map<string, MediaAssetEntry>): Map<string, MediaAssetEntry> {
      const view = new Map<string, MediaAssetEntry>();
      baseMap.forEach((entry, id) => {
        if (entry.kind !== 'video') {
          view.set(id, entry);
        }
      });
      activeVideos.forEach((v, id) => {
        const meta = videoMeta.get(id);
        const baseEntry = baseMap.get(id);
        view.set(id, {
          element: v,
          kind: 'video',
          width: v.videoWidth || meta?.width || 0,
          height: v.videoHeight || meta?.height || 0,
          focalX: baseEntry?.focalX,
          focalY: baseEntry?.focalY,
        });
      });
      return view;
    },

    getLoadedVideo(mediaId: string): HTMLVideoElement | null {
      return activeVideos.get(mediaId) ?? null;
    },

    disposeAll(): void {
      activeVideos.forEach((v) => unloadVideoElement(v));
      activeVideos.clear();
      videoMeta.clear();
    },
  };
}

async function seekVideoDeterministic(
  video: HTMLVideoElement,
  targetTimeSec: number
): Promise<void> {
  if (video.error || !video.src) return;
  if (!Number.isFinite(targetTimeSec) || targetTimeSec < 0) return;

  const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
  const clampedTarget = maxDur ? Math.max(0, Math.min(maxDur - 0.04, targetTimeSec)) : targetTimeSec;

  if (!video.paused) {
    video.pause();
  }
  if (Math.abs(video.currentTime - clampedTarget) <= 0.015 && video.readyState >= 2) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', done);
      video.removeEventListener('loadeddata', done);
      video.removeEventListener('error', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 650);
    video.addEventListener('seeked', done, { once: true });
    video.addEventListener('loadeddata', done, { once: true });
    video.addEventListener('error', done, { once: true });
    try {
      video.currentTime = clampedTarget;
    } catch {
      done();
    }
  });
}

export const EXPORT_FASTSTART_MODE = 'in-memory' as const;

export function classifyH264Profile(codec: string): 'high' | 'main' | 'baseline' {
  const norm = codec.trim().toLowerCase();
  if (norm.startsWith('avc1.64')) return 'high';
  if (norm.startsWith('avc1.4d')) return 'main';
  return 'baseline';
}

export const SOFTWARE_FALLBACK_ENCODER_NOTICE =
  'Donanım kodlayıcı kullanılamadı, yazılım kodlama kullanılıyor.' as const;

export const ALL_ENCODERS_FAILED_ERROR =
  'Video kodlayıcı (donanım ve yazılım modları) başlatılamadı. Lütfen cihazınızı yeniden başlatıp tekrar deneyin.' as const;

export interface ProbedVideoEncoder {
  config: VideoEncoderConfig;
  hardwareAcceleration: HardwareAcceleration;
  fellBackToSoftware: boolean;
  hardwareBlocked?: boolean;
  notice: string | null;
}

export interface VideoEncoderProbeHooks {
  isConfigSupported?: (config: VideoEncoderConfig) => Promise<VideoEncoderSupport>;
  createVideoEncoder?: (init: VideoEncoderInit) => VideoEncoder;
  createSyntheticFrame?: (
    width: number,
    height: number,
    timestampUs: number,
    durationUs: number
  ) => VideoFrame;
  smokeTestFrameCount?: number;
  appVersion?: string;
  encoderSettingsStore?: EncoderSettingsStoreAdapter;
  onEncoderSettingsUpdated?: (next: AppEncoderSettings) => void;
  respectHardwareBlock?: boolean;
}

export interface SyntheticSmokeTestResult {
  ok: boolean;
  chunksEmitted: number;
  errorMessage: string | null;
}

export function getOrderedH264CodecCandidates(
  width: number,
  height: number,
  forceBaselineOnly = false
): string[] {
  const isUltraHd = Math.max(width, height) >= 2560;
  if (forceBaselineOnly) {
    return isUltraHd
      ? ['avc1.420034', 'avc1.420033', 'avc1.42002a']
      : ['avc1.42002a', 'avc1.420028', 'avc1.42001f'];
  }
  // Prefer H.264 High Profile first for crisp YouTube/mobile quality at balanced bitrates,
  // automatically falling back to Main and Baseline if unsupported on older hardware.
  return isUltraHd
    ? [
        'avc1.640034',
        'avc1.640033',
        'avc1.4d0034',
        'avc1.4d0033',
        'avc1.420034',
        'avc1.420033',
        'avc1.64002a',
        'avc1.42002a',
      ]
    : [
        'avc1.64002a',
        'avc1.640028',
        'avc1.64001f',
        'avc1.4d002a',
        'avc1.4d0028',
        'avc1.4d001f',
        'avc1.42002a',
        'avc1.420028',
        'avc1.42001f',
      ];
}

/**
 * Runs a real synthetic-frame encode smoke test on an isolated VideoEncoder instance
 * before main export starts, catching tablets/SoCs whose native hardware encoder
 * reports isConfigSupported=true yet aborts or emits zero chunks on actual frames.
 */
export async function runSyntheticEncoderSmokeTest(
  config: VideoEncoderConfig,
  hooks?: VideoEncoderProbeHooks
): Promise<SyntheticSmokeTestResult> {
  if (!hooks?.createVideoEncoder && typeof VideoEncoder === 'undefined') {
    return { ok: false, chunksEmitted: 0, errorMessage: 'VideoEncoder API kullanılamıyor.' };
  }
  if (!hooks?.createSyntheticFrame && typeof VideoFrame === 'undefined') {
    return { ok: false, chunksEmitted: 0, errorMessage: 'VideoFrame API kullanılamıyor.' };
  }

  let blankCanvas: HTMLCanvasElement | null = null;
  if (!hooks?.createSyntheticFrame) {
    if (typeof document === 'undefined') {
      return {
        ok: false,
        chunksEmitted: 0,
        errorMessage: 'Sentetik test karesi için canvas oluşturulamadı.',
      };
    }
    blankCanvas = document.createElement('canvas');
    blankCanvas.width = config.width;
    blankCanvas.height = config.height;
    const ctx = blankCanvas.getContext('2d', { alpha: false });
    if (ctx) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, config.width, config.height);
    }
  }

  let chunkCount = 0;
  let smokeErrorMessage: string | null = null;
  const encoderInit: VideoEncoderInit = {
    output: (chunk) => {
      if (chunk && chunk.byteLength > 0) {
        chunkCount += 1;
      }
    },
    error: (err) => {
      const detail = err instanceof Error ? err.message : String(err ?? 'Bilinmeyen hata');
      smokeErrorMessage = `Kodlayıcı test hatası: ${detail}`;
    },
  };

  let testEncoder: VideoEncoder | null = null;
  try {
    testEncoder = hooks?.createVideoEncoder
      ? hooks.createVideoEncoder(encoderInit)
      : new VideoEncoder(encoderInit);

    testEncoder.configure(config);
    if (smokeErrorMessage) {
      return { ok: false, chunksEmitted: chunkCount, errorMessage: smokeErrorMessage };
    }

    const frameCount = Math.max(3, Math.min(5, hooks?.smokeTestFrameCount ?? 4));
    const frameDurUs = Math.max(1, Math.round(1_000_000 / (config.framerate || 30)));

    for (let i = 0; i < frameCount; i++) {
      if (smokeErrorMessage) break;
      const timestampUs = i * frameDurUs;
      const frame = hooks?.createSyntheticFrame
        ? hooks.createSyntheticFrame(config.width, config.height, timestampUs, frameDurUs)
        : new VideoFrame(blankCanvas!, { timestamp: timestampUs, duration: frameDurUs });
      try {
        testEncoder.encode(frame, { keyFrame: i === 0 });
      } finally {
        frame.close();
      }
    }

    if (smokeErrorMessage) {
      return { ok: false, chunksEmitted: chunkCount, errorMessage: smokeErrorMessage };
    }

    await testEncoder.flush();
    if (smokeErrorMessage) {
      return { ok: false, chunksEmitted: chunkCount, errorMessage: smokeErrorMessage };
    }

    if (chunkCount < 1) {
      return {
        ok: false,
        chunksEmitted: 0,
        errorMessage: 'Kodlayıcı test kareleri sonrası çıktı paketi üretmedi.',
      };
    }

    return { ok: true, chunksEmitted: chunkCount, errorMessage: null };
  } catch (err) {
    return {
      ok: false,
      chunksEmitted: chunkCount,
      errorMessage:
        smokeErrorMessage ||
        (err instanceof Error ? err.message : 'Sentetik kodlama testi başarısız oldu.'),
    };
  } finally {
    if (testEncoder) {
      try {
        if (testEncoder.state !== 'closed') {
          testEncoder.close();
        }
      } catch {
        // ignore close error on failed probe encoder
      }
    }
    if (blankCanvas) {
      blankCanvas.width = 0;
      blankCanvas.height = 0;
    }
  }
}

/**
 * Probes H.264 High -> Main -> Baseline profiles, verifying every supported config
 * with a real synthetic frame encode + flush before accepting it for export.
 */
export async function probeVideoEncoderConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  preferSoftwareOnly: boolean,
  forceBaselineOnly = false,
  hooks?: VideoEncoderProbeHooks
): Promise<ProbedVideoEncoder | null> {
  const hasNativeWebCodecs = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const hasInjectedWebCodecs = Boolean(
    hooks?.isConfigSupported && hooks?.createVideoEncoder && hooks?.createSyntheticFrame
  );
  if (!hasNativeWebCodecs && !hasInjectedWebCodecs) {
    return null;
  }

  const safeW = width % 2 === 0 ? width : Math.max(2, width - 1);
  const safeH = height % 2 === 0 ? height : Math.max(2, height - 1);
  const codecs = getOrderedH264CodecCandidates(safeW, safeH, forceBaselineOnly);

  const appVersion = hooks?.appVersion ?? getCurrentAppVersion();
  const storedEncoderSettings = await loadAppEncoderSettings(hooks?.encoderSettingsStore);
  const hardwareBlocked =
    hooks?.respectHardwareBlock !== false &&
    isHardwareEncoderBlockedForVersion(storedEncoderSettings, appVersion);

  const accelModes: HardwareAcceleration[] =
    preferSoftwareOnly || hardwareBlocked
      ? ['prefer-software']
      : ['prefer-hardware', 'no-preference', 'prefer-software'];

  const latencyModes: Array<'realtime' | undefined> = ['realtime', undefined];
  const bitrateModes: Array<'variable' | undefined> = forceBaselineOnly
    ? [undefined]
    : ['variable', undefined];

  let hardwareTestRejected = false;
  const checkSupport =
    hooks?.isConfigSupported ?? ((c: VideoEncoderConfig) => VideoEncoder.isConfigSupported(c));

  for (const hardwareAcceleration of accelModes) {
    for (const codec of codecs) {
      for (const latencyMode of latencyModes) {
        for (const bitrateMode of bitrateModes) {
          const cfg: VideoEncoderConfig = {
            codec,
            width: safeW,
            height: safeH,
            bitrate,
            framerate: fps,
            hardwareAcceleration,
            ...(latencyMode ? { latencyMode } : {}),
            ...(bitrateMode ? { bitrateMode } : {}),
            avc: { format: 'avc' },
          };
          try {
            const res = await checkSupport(cfg);
            if (!res.supported || !res.config) continue;

            const candidateConfig: VideoEncoderConfig = {
              ...res.config,
              hardwareAcceleration: res.config.hardwareAcceleration ?? hardwareAcceleration,
            };

            const isHardwareCandidate = hardwareAcceleration !== 'prefer-software';
            if (isHardwareCandidate) {
              // Persist crash sentinel BEFORE entering native hardware encoder smoke test
              const armed = await markHardwareEncoderProbeStarted(
                appVersion,
                hooks?.encoderSettingsStore
              );
              hooks?.onEncoderSettingsUpdated?.(armed);
            }

            let smoke: SyntheticSmokeTestResult;
            try {
              smoke = await runSyntheticEncoderSmokeTest(candidateConfig, hooks);
            } finally {
              // If native abort occurred above, execution dies before reaching here cleanly.
            }

            if (isHardwareCandidate) {
              const cleared = await markHardwareEncoderProbeFinished(
                smoke.ok,
                appVersion,
                hooks?.encoderSettingsStore
              );
              hooks?.onEncoderSettingsUpdated?.(cleared);
            }

            if (smoke.ok) {
              const fellBackToSoftware =
                hardwareBlocked ||
                (!preferSoftwareOnly && hardwareAcceleration === 'prefer-software');
              const notice = hardwareBlocked
                ? HARDWARE_BLOCKED_ENCODER_NOTICE
                : fellBackToSoftware ||
                    (hardwareTestRejected && hardwareAcceleration === 'prefer-software')
                  ? SOFTWARE_FALLBACK_ENCODER_NOTICE
                  : null;
              console.info('[WeroEncode] Kodlayıcı ön testi geçti', {
                codec: candidateConfig.codec,
                hardwareAcceleration,
                width: candidateConfig.width,
                height: candidateConfig.height,
                fps,
                bitrate,
                chunksEmitted: smoke.chunksEmitted,
                fellBackToSoftware,
                hardwareBlocked,
              });
              return {
                config: candidateConfig,
                hardwareAcceleration,
                fellBackToSoftware,
                hardwareBlocked,
                notice,
              };
            }

            if (isHardwareCandidate) {
              hardwareTestRejected = true;
            }
            console.warn('[WeroEncode] Kodlayıcı ön testi reddedildi', {
              codec: candidateConfig.codec,
              hardwareAcceleration,
              chunksEmitted: smoke.chunksEmitted,
              reason: smoke.errorMessage,
            });
          } catch (err) {
            if (hardwareAcceleration !== 'prefer-software') {
              hardwareTestRejected = true;
            }
            console.warn('[WeroEncode] Kodlayıcı aday kontrolü başarısız', {
              codec,
              hardwareAcceleration,
              reason: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }
    }
  }
  return null;
}

export async function requireVerifiedVideoEncoderConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  preferSoftwareOnly: boolean,
  forceBaselineOnly = false,
  hooks?: VideoEncoderProbeHooks
): Promise<ProbedVideoEncoder> {
  const probed = await probeVideoEncoderConfig(
    width,
    height,
    fps,
    bitrate,
    preferSoftwareOnly,
    forceBaselineOnly,
    hooks
  );
  if (!probed) {
    throw new Error(ALL_ENCODERS_FAILED_ERROR);
  }
  return probed;
}

interface ProbedAudioEncoder {
  config: AudioEncoderConfig;
  muxerCodec: 'aac' | 'opus';
  sampleRate: number;
}

async function probeAudioEncoderConfig(): Promise<ProbedAudioEncoder | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return null;
  }
  const candidates: Array<{ config: AudioEncoderConfig; muxerCodec: 'aac' | 'opus' }> = [
    {
      config: {
        codec: 'mp4a.40.2',
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 160_000,
      },
      muxerCodec: 'aac',
    },
    {
      config: {
        codec: 'mp4a.40.2',
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 128_000,
      },
      muxerCodec: 'aac',
    },
    {
      config: {
        codec: 'mp4a.40.2',
        sampleRate: 44100,
        numberOfChannels: 2,
        bitrate: 128_000,
      },
      muxerCodec: 'aac',
    },
    {
      config: {
        codec: 'opus',
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 128_000,
      },
      muxerCodec: 'opus',
    },
  ];

  for (const c of candidates) {
    try {
      const res = await AudioEncoder.isConfigSupported(c.config);
      if (res.supported && res.config) {
        return {
          config: res.config,
          muxerCodec: c.muxerCodec,
          sampleRate: res.config.sampleRate || c.config.sampleRate,
        };
      }
    } catch {
      // Try next audio codec
    }
  }
  return null;
}

async function renderOfflineMixedAudio(options: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  durationSec: number;
  sampleRate: number;
  mediaItems: MediaItem[];
  speechClips?: SpeechClip[];
  masterAudioEl: HTMLAudioElement | null;
}): Promise<{ buffer: AudioBuffer; hasAudibleSound: boolean } | null> {
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) return null;

  const {
    timings,
    settings,
    durationSec,
    sampleRate,
    mediaItems,
    speechClips,
    masterAudioEl,
  } = options;
  const safeRate = Math.max(8000, Math.round(sampleRate));
  const totalSamples = Math.max(1, Math.ceil(durationSec * safeRate));
  const offlineCtx = new OfflineCtx(2, totalSamples, safeRate);

  const masterVol = settings.masterAudioMuted
    ? 0
    : Math.max(0, Math.min(1, settings.masterAudioVolume));
  const speechLimiter = createBroadcastSpeechLimiter(offlineCtx);
  speechLimiter.connect(offlineCtx.destination);
  let scheduledSources = 0;

  const useSpeechClips = Array.isArray(speechClips) && speechClips.length > 0;
  if (useSpeechClips && speechClips && masterVol > 0.001) {
    for (const clip of speechClips) {
      if (clip.muted || clip.volume <= 0.001) continue;
      if (clip.timelineStartSec >= durationSec) continue;
      const item = mediaItems.find((m) => m.id === clip.mediaId);
      if (!item) continue;
      try {
        const decoded = await decodeMediaToAudioBuffer(item.id, item.url);
        const offsetInSource = Math.max(0, clip.sourceStartSec);
        const avail = Math.max(0, decoded.duration - offsetInSource);
        const playDur = Math.min(
          clip.durationSec,
          avail,
          Math.max(0, durationSec - clip.timelineStartSec)
        );
        if (playDur <= 0.01) continue;

        const src = offlineCtx.createBufferSource();
        src.buffer = decoded;
        const g = offlineCtx.createGain();
        const normGain = computeNormalizedSpeechGain(decoded);
        g.gain.value = Math.max(0, Math.min(3.0, clip.volume * normGain)) * masterVol;
        src.connect(g);
        g.connect(speechLimiter);
        src.start(Math.max(0, clip.timelineStartSec), offsetInSource, playDur);
        scheduledSources++;
      } catch {
        // Skip undecodable clip
      }
    }
  } else if (masterAudioEl && settings.masterAudioId && masterVol > 0.001) {
    const masterItem = mediaItems.find((m) => m.id === settings.masterAudioId);
    if (masterItem) {
      try {
        const decoded = await decodeMediaToAudioBuffer(masterItem.id, masterItem.url);
        const playDur = Math.min(decoded.duration, durationSec);
        if (playDur > 0.01) {
          const src = offlineCtx.createBufferSource();
          src.buffer = decoded;
          const g = offlineCtx.createGain();
          g.gain.value = masterVol;
          src.connect(g);
          g.connect(speechLimiter);
          src.start(0, 0, playDur);
          scheduledSources++;
        }
      } catch {
        return null;
      }
    }
  }

  const tempVideoAudioIds: string[] = [];

  for (const timing of timings) {
    if (timing.scene.type !== 'media') continue;
    const sceneDur = timing.end - timing.start;
    if (sceneDur <= 0.01 || timing.start >= durationSec) continue;

    const playbackMap = getActiveMediaPlaybackMap(timing.scene);
    for (const [mediaId, directive] of playbackMap.entries()) {
      if (directive.muteVideo) continue;
      const item = mediaItems.find((m) => m.id === mediaId);
      if (!item) continue;
      const wasCached = Boolean(getCachedAudioBuffer(item.id));
      try {
        const decoded = await decodeMediaToAudioBuffer(item.id, item.url);
        if (!wasCached && item.kind === 'video') {
          tempVideoAudioIds.push(item.id);
        }
        const offset = Math.max(0, directive.startOffset || 0);
        const avail = Math.max(0, decoded.duration - offset);
        const playDur = Math.min(sceneDur, avail, Math.max(0, durationSec - timing.start));
        if (playDur <= 0.01) continue;

        const src = offlineCtx.createBufferSource();
        src.buffer = decoded;
        const g = offlineCtx.createGain();
        g.gain.value = 1;
        src.connect(g);
        g.connect(speechLimiter);
        src.start(Math.max(0, timing.start), offset, playDur);
        scheduledSources++;
      } catch {
        // Video might have no audio track
      }
    }
  }

  // Mix optional Background Music (independent volume, loop, speech-aware auto-ducking, fade in/out)
  const bgMusicVol = settings.bgMusicMuted
    ? 0
    : Math.max(0, Math.min(1, settings.bgMusicVolume ?? 0.35));
  if (settings.bgMusicMediaId && bgMusicVol > 0.001 && durationSec > 0.02) {
    const musicItem = mediaItems.find((m) => m.id === settings.bgMusicMediaId);
    if (musicItem) {
      try {
        const decodedMusic = await decodeMediaToAudioBuffer(musicItem.id, musicItem.url);
        const trackDur = Math.max(0.05, decodedMusic.duration);
        const loop = settings.bgMusicLoop !== false;
        const playDur = loop ? durationSec : Math.min(durationSec, trackDur);
        if (playDur > 0.01) {
          const src = offlineCtx.createBufferSource();
          src.buffer = decodedMusic;
          src.loop = loop;
          if (loop) {
            src.loopStart = 0;
            src.loopEnd = decodedMusic.duration;
          }

          const g = offlineCtx.createGain();
          applyBgMusicEnvelopeToGain(g.gain, 0, 0, {
            durationSec,
            baseVolume: bgMusicVol,
            muted: Boolean(settings.bgMusicMuted),
            autoDuck: settings.bgMusicAutoDuck !== false,
            fadeInOut: settings.bgMusicFadeInOut !== false,
            speechClips: speechClips || [],
          });

          src.connect(g);
          g.connect(offlineCtx.destination);
          src.start(0, 0, playDur);
          scheduledSources++;
        }
      } catch {
        // Skip undecodable background music gracefully
      }
    }
  }

  if (scheduledSources === 0) {
    const silent = offlineCtx.createBuffer(2, totalSamples, safeRate);
    return { buffer: silent, hasAudibleSound: false };
  }

  const rendered = await offlineCtx.startRendering();
  // Release giant video-derived audio tracks right after offline mixdown while keeping
  // small speech clips and bgMusic ready for live preview playback after export.
  for (const vidId of tempVideoAudioIds) {
    clearCachedAudioBuffer(vidId);
  }
  return { buffer: rendered, hasAudibleSound: true };
}

interface WebCodecsPassConfig {
  preferSoftwareOnly: boolean;
  forceBaselineOnly?: boolean;
  resolutionOverride?: ExportResolution;
  fpsOverride?: ExportFps;
  maxAudioSampleRate?: number;
  downgradeReason?: string;
  encoderFallbackNotice?: string;
}

/**
 * Primary Deterministic Exporter:
 * Frame-by-frame WebCodecs (VideoEncoder + AudioEncoder) + mp4-muxer
 * paired with OfflineAudioContext mixdown and lazy active-scene video pool.
 * Guarantees exact 1:1 duration, 0 frozen frames, lean tablet RAM, and sample-accurate sync.
 */
async function tryWebCodecsExport(
  options: ExportJobOptions,
  pass: WebCodecsPassConfig
): Promise<ExportJobResult | null> {
  const {
    timings,
    settings,
    totalDuration,
    mediaMap,
    masterAudioEl,
    hasAnyAudio,
    onProgress,
    signal,
    subtitles,
    subtitleStyle,
    speechClips,
    mediaItems = [],
  } = options;

  const exportResolution = pass.resolutionOverride ?? settings.exportResolution ?? '1080p';
  const exportFps = pass.fpsOverride ?? settings.exportFps ?? 30;
  const logicalRes = getResolution(settings.format);
  const outputRes = getExportOutputResolution(settings.format, exportResolution);
  const bitrate = getExportVideoBitrate(exportResolution, exportFps, settings.format);

  // Immediately lift progress off %0 so the user sees responsive initialization
  onProgress({
    progress: 1,
    currentTime: 0,
    mimeType: 'video/mp4',
    extension: 'mp4',
    stageLabel: pass.preferSoftwareOnly
      ? 'Yazılım video kodlayıcı test ediliyor…'
      : 'Donanım kodlayıcı uyumluluğu test ediliyor…',
  });
  await sleepMs(0);

  const videoProbe = await probeVideoEncoderConfig(
    outputRes.width,
    outputRes.height,
    exportFps,
    bitrate,
    pass.preferSoftwareOnly,
    Boolean(pass.forceBaselineOnly),
    {
      onEncoderSettingsUpdated: options.onEncoderSettingsUpdated,
    }
  );
  if (!videoProbe) return null;

  const activeEncoderNotice = videoProbe.notice ?? pass.encoderFallbackNotice ?? null;
  if (activeEncoderNotice) {
    onProgress({
      progress: 1,
      currentTime: 0,
      mimeType: 'video/mp4',
      extension: 'mp4',
      stageLabel: 'Kodlayıcı profili doğrulandı…',
      notice: activeEncoderNotice,
    });
  }

  let audioProbe: ProbedAudioEncoder | null = null;
  if (hasAnyAudio) {
    audioProbe = await probeAudioEncoderConfig();
  }

  // Pause live editor playback cleanly without mutating or destroying editor elements
  if (masterAudioEl && !masterAudioEl.paused) {
    masterAudioEl.pause();
  }
  mediaMap.forEach((entry) => {
    if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement) {
      if (!entry.element.paused) entry.element.pause();
    }
  });

  const schedule = computeExportFrameSchedule(totalDuration, exportFps);
  const audioSampleRate = audioProbe?.sampleRate ?? 48000;

  let mixedAudio: { buffer: AudioBuffer; hasAudibleSound: boolean } | null = null;
  if (hasAnyAudio) {
    onProgress({
      progress: 2,
      currentTime: 0,
      mimeType: 'video/mp4',
      extension: 'mp4',
      stageLabel: 'Ses kanalları karıştırılıyor…',
      ...(activeEncoderNotice ? { notice: activeEncoderNotice } : {}),
    });
    await sleepMs(0);

    // Protect tablet memory on long projects or low-RAM Android when offline mixing audio
    const cappedRate =
      pass.maxAudioSampleRate && audioSampleRate > pass.maxAudioSampleRate
        ? pass.maxAudioSampleRate
        : audioSampleRate;
    const effectiveMixRate =
      isMobileOrTabletDevice() && schedule.encodedDurationSec > 90 && cappedRate > 44100
        ? 44100
        : cappedRate;

    mixedAudio = await renderOfflineMixedAudio({
      timings,
      settings,
      durationSec: schedule.encodedDurationSec,
      sampleRate: effectiveMixRate,
      mediaItems,
      speechClips,
      masterAudioEl,
    });
    if (!mixedAudio) {
      return null;
    }
    if (mixedAudio.hasAudibleSound && !audioProbe) {
      return null;
    }
    onProgress({
      progress: 4,
      currentTime: 0,
      mimeType: 'video/mp4',
      extension: 'mp4',
      stageLabel: 'Sahneler ve kare zamanlaması hazırlanıyor…',
      ...(activeEncoderNotice ? { notice: activeEncoderNotice } : {}),
    });
    await sleepMs(0);
  } else {
    onProgress({
      progress: 4,
      currentTime: 0,
      mimeType: 'video/mp4',
      extension: 'mp4',
      stageLabel: 'Sahneler ve kare zamanlaması hazırlanıyor…',
      ...(activeEncoderNotice ? { notice: activeEncoderNotice } : {}),
    });
    await sleepMs(0);
  }

  const encodeAudioTrack = Boolean(audioProbe && mixedAudio && mixedAudio.hasAudibleSound);

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // proceed
    }
  }
  throwIfAborted(signal);

  const encW = videoProbe.config.width;
  const encH = videoProbe.config.height;
  const scaleX = encW / logicalRes.width;
  const scaleY = encH / logicalRes.height;

  const canvas = document.createElement('canvas');
  canvas.width = encW;
  canvas.height = encH;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Canvas 2D bağlamı oluşturulamadı.');
  }

  const videoPool = createExportVideoPool(
    mediaItems,
    isMobileOrTabletDevice() ? 2 : 4
  );

  const target = new ArrayBufferTarget();
  // Omit frameRate on Muxer.video so mp4-muxer uses its high-precision 57600 timescale
  // (exact integer multiple for 24, 30, 60 FPS without coarse rounding).
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width: encW,
      height: encH,
    },
    audio:
      encodeAudioTrack && audioProbe && mixedAudio
        ? {
            codec: audioProbe.muxerCodec,
            numberOfChannels: 2,
            sampleRate: mixedAudio.buffer.sampleRate,
          }
        : undefined,
    fastStart: EXPORT_FASTSTART_MODE,
    firstTimestampBehavior: 'offset',
  });

  const effectiveAudioSampleRate =
    mixedAudio?.buffer.sampleRate ?? audioSampleRate;

  let videoErr: Error | null = null;
  let audioErr: Error | null = null;
  const defaultFrameDurUs = Math.round(1_000_000 / schedule.fps);
  let lastVideoChunkTsUs: number | null = null;
  let lastVideoChunkEndUs = 0;
  let emittedVideoCount = 0;

  let lastAudioChunkTsUs: number | null = null;
  const defaultAudioBlockUs = Math.round((1024 / effectiveAudioSampleRate) * 1_000_000);

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        const timing = normalizeMonotonicChunkTiming(
          chunk.timestamp,
          chunk.duration,
          lastVideoChunkTsUs,
          defaultFrameDurUs
        );
        lastVideoChunkTsUs = timing.timestampUs;
        lastVideoChunkEndUs = Math.max(lastVideoChunkEndUs, timing.endUs);
        emittedVideoCount += 1;

        const raw = new Uint8Array(chunk.byteLength);
        chunk.copyTo(raw);
        muxer.addVideoChunkRaw(
          raw,
          chunk.type,
          timing.timestampUs,
          timing.durationUs,
          meta
        );
      } catch (err) {
        videoErr = err instanceof Error ? err : new Error('Video paketleme hatası.');
      }
    },
    error: (err) => {
      const detail = err instanceof Error ? err.message : String(err ?? 'Bilinmeyen hata');
      console.error('[WeroEncode] Video kodlayıcı hatası', {
        detail,
        codec: videoProbe.config.codec,
        hardwareAcceleration: videoProbe.hardwareAcceleration,
      });
      videoErr = new Error(`Video kodlama sırasında kodlayıcı hatası oluştu: ${detail}`);
    },
  });

  let audioEncoder: AudioEncoder | null = null;
  if (encodeAudioTrack && audioProbe) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        try {
          const timing = normalizeMonotonicChunkTiming(
            chunk.timestamp,
            chunk.duration,
            lastAudioChunkTsUs,
            defaultAudioBlockUs
          );
          lastAudioChunkTsUs = timing.timestampUs;

          const raw = new Uint8Array(chunk.byteLength);
          chunk.copyTo(raw);
          muxer.addAudioChunkRaw(
            raw,
            chunk.type,
            timing.timestampUs,
            timing.durationUs,
            meta
          );
        } catch (err) {
          audioErr = err instanceof Error ? err : new Error('Ses paketleme hatası.');
        }
      },
      error: (err) => {
        audioErr = err instanceof Error ? err : new Error('Ses kodlama hatası.');
      },
    });
  }

  try {
    videoEncoder.configure(videoProbe.config);
    if (audioEncoder && audioProbe) {
      audioEncoder.configure({
        ...audioProbe.config,
        sampleRate: effectiveAudioSampleRate,
      });
    }

    const mixedChannels: Float32Array[] = [];
    if (mixedAudio && mixedAudio.hasAudibleSound) {
      for (let c = 0; c < mixedAudio.buffer.numberOfChannels; c++) {
        mixedChannels.push(mixedAudio.buffer.getChannelData(c));
      }
    }
    const freqBuf = new Uint8Array(64);
    // 1-second GOP interval keeps Android MediaCodec pipelines draining steadily (no 4s buffer stall)
    const keyFrameInterval = Math.max(10, schedule.fps);

    for (let i = 0; i < schedule.totalFrames; i++) {
      throwIfAborted(signal);
      if (videoErr) throw videoErr;

      const tick = schedule.getFrameTick(i);
      const active = resolveSceneAtTime(timings, tick.timeSec);
      const neededVideoIds = new Set<string>();

      if (active) {
        if (active.current.scene.type === 'media') {
          const playbackMap = getActiveMediaPlaybackMap(active.current.scene);
          playbackMap.forEach((_dir, mediaId) => neededVideoIds.add(mediaId));
        }
        if (
          active.previous &&
          active.previous.scene.type === 'media' &&
          active.current.scene.transition !== 'none' &&
          active.transitionProgress < 1
        ) {
          const prevMap = getActiveMediaPlaybackMap(active.previous.scene);
          prevMap.forEach((_dir, mediaId) => neededVideoIds.add(mediaId));
        }
      }

      // Lazily load ONLY active-scene videos and release finished videos immediately
      await videoPool.syncActiveVideos(neededVideoIds);

      if (active) {
        if (active.current.scene.type === 'media') {
          const playbackMap = getActiveMediaPlaybackMap(active.current.scene);
          for (const [mediaId, directive] of playbackMap.entries()) {
            const v = videoPool.getLoadedVideo(mediaId);
            if (!v) continue;
            const targetTime = Math.max(0, (directive.startOffset || 0) + active.localTime);
            await seekVideoDeterministic(v, targetTime);
          }
        }
        if (
          active.previous &&
          active.previous.scene.type === 'media' &&
          active.current.scene.transition !== 'none' &&
          active.transitionProgress < 1
        ) {
          const prevMap = getActiveMediaPlaybackMap(active.previous.scene);
          for (const [mediaId, directive] of prevMap.entries()) {
            const v = videoPool.getLoadedVideo(mediaId);
            if (!v) continue;
            const targetTime = Math.max(
              0,
              (directive.startOffset || 0) + active.previous.scene.duration
            );
            await seekVideoDeterministic(v, targetTime);
          }
        }
      }

      if (mixedChannels.length > 0) {
        computeOfflineFrequencyData(
          mixedChannels,
          effectiveAudioSampleRate,
          tick.timeSec,
          freqBuf
        );
      } else {
        freqBuf.fill(0);
      }

      const activeMediaMapView =
        neededVideoIds.size > 0 ? videoPool.getMediaMapView(mediaMap) : mediaMap;

      ctx.save();
      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = isMobileOrTabletDevice() ? 'medium' : 'high';
      renderFrame({
        ctx,
        timings,
        settings,
        time: tick.timeSec,
        mediaMap: activeMediaMapView,
        frequencyData: freqBuf,
        hasAudioSource: Boolean(mixedAudio?.hasAudibleSound),
        isPlaying: true,
        subtitles,
        subtitleStyle,
        isExport: true,
      });
      ctx.restore();

      // Tight backpressure prevents hardware encoders from dropping or freezing mid-export
      while (videoEncoder.encodeQueueSize >= 2) {
        throwIfAborted(signal);
        if (videoErr) throw videoErr;
        await sleepMs(4);
      }

      const vFrame = new VideoFrame(canvas, {
        timestamp: tick.timestampUs,
        duration: tick.durationUs,
      });
      const isKeyFrame = i % keyFrameInterval === 0;
      try {
        videoEncoder.encode(vFrame, { keyFrame: isKeyFrame });
      } finally {
        vFrame.close();
      }

      if (i % 30 === 0 || i === schedule.totalFrames - 1) {
        console.info('[WeroEncode] Kare kodlandı', {
          frameIndex: i,
          totalFrames: schedule.totalFrames,
          timestampUs: tick.timestampUs,
          timeSec: Number(tick.timeSec.toFixed(3)),
          keyFrame: isKeyFrame,
          encodeQueueSize: videoEncoder.encodeQueueSize,
          hardwareAcceleration: videoProbe.hardwareAcceleration,
        });
      }

      const isProgressStep =
        i === 0 ||
        i === schedule.totalFrames - 1 ||
        i % Math.max(1, Math.floor(schedule.fps / 4)) === 0;
      if (isProgressStep) {
        const videoSpan = audioEncoder ? 87 : 94;
        const pct = 4 + ((i + 1) / schedule.totalFrames) * videoSpan;
        onProgress({
          progress: Math.min(98, pct),
          currentTime: tick.timeSec,
          mimeType: 'video/mp4',
          extension: 'mp4',
          stageLabel: `Kareler kodlanıyor (${i + 1}/${schedule.totalFrames})…`,
          ...(activeEncoderNotice ? { notice: activeEncoderNotice } : {}),
        });
      }

      // Yield regularly so mobile WebView encoder threads drain chunks continuously
      if (i % 2 === 0 || encW >= 1920 || isMobileOrTabletDevice()) {
        await sleepMs(0);
      }
    }

    // Free all video decoders before audio encoding & MP4 muxing
    videoPool.disposeAll();
    releaseRendererScratchBuffers();

    // Encode sample-accurate stereo PCM in 1024-sample native AAC-LC blocks
    if (audioEncoder && mixedAudio && mixedAudio.hasAudibleSound) {
      const audioBuf = mixedAudio.buffer;
      const totalSamples = audioBuf.length;
      const ch0 = audioBuf.getChannelData(0);
      const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : ch0;
      const chunkSamples = 1024;
      let audioBlocks = 0;

      for (let offset = 0; offset < totalSamples; offset += chunkSamples) {
        throwIfAborted(signal);
        if (audioErr) throw audioErr;

        const len = Math.min(chunkSamples, totalSamples - offset);
        const planar = new Float32Array(len * 2);
        planar.set(ch0.subarray(offset, offset + len), 0);
        planar.set(ch1.subarray(offset, offset + len), len);

        while (audioEncoder.encodeQueueSize >= 6) {
          throwIfAborted(signal);
          if (audioErr) throw audioErr;
          await sleepMs(3);
        }

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: effectiveAudioSampleRate,
          numberOfChannels: 2,
          numberOfFrames: len,
          timestamp: Math.round((offset / effectiveAudioSampleRate) * 1_000_000),
          data: planar,
        });
        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }
        audioBlocks++;
        if (audioBlocks % 80 === 0) {
          const apct = 91 + (offset / totalSamples) * 7;
          onProgress({
            progress: Math.min(98, apct),
            currentTime: totalDuration,
            mimeType: 'video/mp4',
            extension: 'mp4',
            stageLabel: 'Ses kodlanıyor ve MP4 dosyası paketleniyor…',
          });
          await sleepMs(0);
        }
      }
    }

    onProgress({
      progress: 98,
      currentTime: totalDuration,
      mimeType: 'video/mp4',
      extension: 'mp4',
      stageLabel: 'Kodlayıcı tamponu boşaltılıyor ve MP4 birleştiriliyor…',
      ...(activeEncoderNotice ? { notice: activeEncoderNotice } : {}),
    });

    await videoEncoder.flush();
    if (videoErr) throw videoErr;

    if (audioEncoder) {
      await audioEncoder.flush();
      if (audioErr) throw audioErr;
    }

    // Release multi-minute stereo Float32 PCM buffer before MP4 muxer allocates final output buffer
    mixedChannels.length = 0;
    mixedAudio = null;

    // Detect silent encoder truncation (e.g. mobile GPU stalled at 4s out of 16s)
    const minRequiredFrames = Math.max(1, Math.floor(schedule.totalFrames * 0.92));
    const minRequiredEndUs = Math.round(schedule.encodedDurationSec * 1_000_000 * 0.88);
    if (emittedVideoCount < minRequiredFrames || lastVideoChunkEndUs < minRequiredEndUs) {
      throw new Error(
        `Video kodlayıcı yalnızca ${emittedVideoCount}/${schedule.totalFrames} kare üretti.`
      );
    }

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    if (blob.size === 0) {
      throw new Error('Dışa aktarma boş MP4 üretti.');
    }

    onProgress({
      progress: 100,
      currentTime: totalDuration,
      mimeType: 'video/mp4',
      extension: 'mp4',
      stageLabel: 'Dışa aktarma tamamlandı',
      ...(activeEncoderNotice ? { notice: activeEncoderNotice } : {}),
    });

    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const formatSlug = settings.format === '16:9' ? '16x9' : '9x16';
    const requestedResolution: ExportResolution = settings.exportResolution ?? '1080p';
    const requestedFps: ExportFps = settings.exportFps ?? 30;
    const downgrade = detectQualityDowngrade({
      requestedResolution,
      requestedFps,
      actualResolution: exportResolution,
      actualFps: exportFps,
      reason: pass.downgradeReason || 'Donanım/bellek sınırı nedeniyle',
    });
    const baseFileName = `wero-video-${formatSlug}-${exportResolution}-${exportFps}fps-${stamp}.mp4`;
    const combinedNotice = Array.from(
      new Set(
        [activeEncoderNotice, downgrade.notice].filter((n): n is string => Boolean(n && n.trim()))
      )
    ).join(' ');
    return {
      blob,
      url,
      mimeType: 'video/mp4',
      extension: 'mp4',
      fileName: formatActualExportFileName(baseFileName, downgrade),
      requestedResolution,
      requestedFps,
      actualResolution: exportResolution,
      actualFps: exportFps,
      wasDowngraded: downgrade.downgraded,
      downgradeNotice: combinedNotice || null,
      exportRoute: 'js_fallback',
    };
  } finally {
    mixedAudio = null;
    videoPool.disposeAll();
    releaseRendererScratchBuffers();
    canvas.width = 0;
    canvas.height = 0;
    try {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // ignore
    }
    if (audioEncoder) {
      try {
        if (audioEncoder.state !== 'closed') audioEncoder.close();
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Hardened MediaRecorder fallback for environments where WebCodecs is unavailable or unsupported.
 * Uses continuous canvas.captureStream(exportFps) (avoiding Android Chromium captureStream(0) stalls),
 * dual rAF + timer frame pumping, and a tail flush wait before stopping MediaRecorder.
 */
async function exportWithMediaRecorderFallback(
  options: ExportJobOptions
): Promise<ExportJobResult> {
  const {
    timings,
    settings,
    totalDuration,
    mediaMap,
    masterAudioEl,
    hasAnyAudio,
    onProgress,
    signal,
    subtitles,
    subtitleStyle,
    speechClips,
    mediaItems,
  } = options;

  const mimeInfo = pickSupportedMimeType();
  if (!mimeInfo) {
    throw new Error('Bu tarayıcı video kaydı (WebCodecs / MediaRecorder) desteklemiyor.');
  }

  const requestedRes = settings.exportResolution ?? '1080p';
  const requestedFps = settings.exportFps ?? 30;
  // Cap MediaRecorder fallback at 720p/30fps on mobile/tablet to prevent OOM crashes
  const exportResolution: ExportResolution =
    isMobileOrTabletDevice() && requestedRes !== '720p' ? '720p' : requestedRes;
  const exportFps: ExportFps =
    isMobileOrTabletDevice() && requestedFps > 30 ? 30 : requestedFps;
  const logicalRes = getResolution(settings.format);
  const outputRes = getExportOutputResolution(settings.format, exportResolution);
  const scaleX = outputRes.width / logicalRes.width;
  const scaleY = outputRes.height / logicalRes.height;

  const canvas = document.createElement('canvas');
  canvas.width = outputRes.width;
  canvas.height = outputRes.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Canvas 2D bağlamı oluşturulamadı.');
  }

  let effectiveMediaMap: Map<string, MediaAssetEntry> = mediaMap;

  const paintScaledFrame = (timeSec: number) => {
    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    renderFrame({
      ctx,
      timings,
      settings,
      time: timeSec,
      mediaMap: effectiveMediaMap,
      frequencyData: audioEngine.getFrequencyData(),
      hasAudioSource: hasAnyAudio,
      isPlaying: true,
      subtitles,
      subtitleStyle,
      isExport: true,
    });
    ctx.restore();
  };

  await audioEngine.resume();
  onProgress({
    progress: 2,
    currentTime: 0,
    mimeType: mimeInfo.mimeType || 'video/webm',
    extension: mimeInfo.extension,
    stageLabel: 'Yedek kayıt motoru ve ses kaynakları hazırlanıyor…',
  });
  audioEngine.setExportSpeakerMuted(true);
  if (hasAnyAudio) {
    audioEngine.setExportKeepAlive(true);
  }

  const useSpeechClips = Array.isArray(speechClips) && speechClips.length > 0;

  if (useSpeechClips && speechClips) {
    audioEngine.setMasterVolume(settings.masterAudioVolume, settings.masterAudioMuted);
    if (masterAudioEl) {
      masterAudioEl.pause();
    }
    const itemsList = mediaItems || [];
    const neededMediaIds = Array.from(new Set(speechClips.map((c) => c.mediaId)));
    for (const mid of neededMediaIds) {
      const m = itemsList.find((it) => it.id === mid);
      if (m) {
        try {
          await decodeMediaToAudioBuffer(m.id, m.url);
        } catch {
          // Skip undecodable clip gracefully
        }
      }
    }
  } else if (masterAudioEl) {
    audioEngine.attachMasterAudio(masterAudioEl);
    audioEngine.setMasterVolume(settings.masterAudioVolume, settings.masterAudioMuted);
    masterAudioEl.currentTime = 0;
  }

  const bgMusicMediaId = settings.bgMusicMediaId;
  const bgMusicVol = settings.bgMusicMuted
    ? 0
    : Math.max(0, Math.min(1, settings.bgMusicVolume ?? 0.35));
  if (bgMusicMediaId && bgMusicVol > 0.001) {
    const musicItem = (mediaItems || []).find((it) => it.id === bgMusicMediaId);
    if (musicItem && !getCachedAudioBuffer(bgMusicMediaId)) {
      try {
        await decodeMediaToAudioBuffer(musicItem.id, musicItem.url);
      } catch {
        // Skip undecodable background music
      }
    }
  }

  const videoElements = new Map<string, HTMLVideoElement>();
  const createdFallbackVideos: HTMLVideoElement[] = [];
  const referencedVideoIds = new Set<string>();
  timings.forEach((t) => {
    if (t.scene.type === 'media') {
      getActiveMediaPlaybackMap(t.scene).forEach((_, mediaId) => {
        referencedVideoIds.add(mediaId);
      });
    }
  });

  const mediaMapCopy = new Map<string, MediaAssetEntry>(mediaMap);
  mediaMapCopy.forEach((entry, id) => {
    if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement) {
      audioEngine.attachVideoElement(entry.element);
      audioEngine.setVideoAudioGain(entry.element, 0);
      entry.element.pause();
      videoElements.set(id, entry.element);
    }
  });

  if (mediaItems && mediaItems.length > 0) {
    for (const mediaId of referencedVideoIds) {
      if (videoElements.has(mediaId)) continue;
      const item = mediaItems.find((m) => m.id === mediaId && m.kind === 'video');
      if (!item || !item.url) continue;
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.playsInline = true;
      video.muted = true;
      video.crossOrigin = 'anonymous';
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          video.removeEventListener('loadeddata', done);
          video.removeEventListener('loadedmetadata', done);
          video.removeEventListener('error', done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 1500);
        video.addEventListener('loadeddata', done, { once: true });
        video.addEventListener('loadedmetadata', done, { once: true });
        video.addEventListener('error', done, { once: true });
        video.src = item.url;
        try {
          video.load();
        } catch {
          done();
        }
      });
      audioEngine.attachVideoElement(video);
      audioEngine.setVideoAudioGain(video, 0);
      mediaMapCopy.set(mediaId, {
        element: video,
        kind: 'video',
        width: video.videoWidth || item.width || 0,
        height: video.videoHeight || item.height || 0,
      });
      videoElements.set(mediaId, video);
      createdFallbackVideos.push(video);
    }
  }
  effectiveMediaMap = mediaMapCopy;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly
    }
  }

  paintScaledFrame(0);

  // Continuous fixed-rate captureStream avoids Android Chromium captureStream(0) encoder stalls
  const videoStream = canvas.captureStream(exportFps);
  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
  if (hasAnyAudio) {
    audioEngine.getExportAudioTracks().forEach((t) => tracks.push(t));
  }

  const combinedStream = new MediaStream(tracks);
  const recorderOpts: MediaRecorderOptions = {
    videoBitsPerSecond: getExportVideoBitrate(exportResolution, exportFps, settings.format),
    audioBitsPerSecond: 128_000,
  };
  if (mimeInfo.mimeType) {
    recorderOpts.mimeType = mimeInfo.mimeType;
  }

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(combinedStream, recorderOpts);
  } catch {
    recorder = new MediaRecorder(combinedStream);
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev: BlobEvent) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  return new Promise<ExportJobResult>((resolve, reject) => {
    let rafId = 0;
    let pumpTimerId = 0;
    let stopDelayId = 0;
    let stopping = false;
    let finished = false;
    const frameIntervalMs = 1000 / exportFps;
    let lastFrameEmitPerf = 0;

    const cleanup = () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(pumpTimerId);
      window.clearTimeout(stopDelayId);
      audioEngine.stopSpeechClips();
      audioEngine.stopBackgroundMusic();
      audioEngine.setExportKeepAlive(false);
      audioEngine.setExportSpeakerMuted(false);
      if (masterAudioEl) {
        masterAudioEl.pause();
      }
      videoElements.forEach((v) => {
        v.pause();
        audioEngine.setVideoAudioGain(v, 0);
      });
      createdFallbackVideos.forEach((v) => unloadVideoElement(v));
      releaseRendererScratchBuffers();
      canvas.width = 0;
      canvas.height = 0;
      videoStream.getTracks().forEach((t) => t.stop());
    };

    const handleAbort = () => {
      if (finished) return;
      finished = true;
      cleanup();
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
      reject(new Error('Dışa aktarma iptal edildi.'));
    };

    signal.addEventListener('abort', handleAbort, { once: true });

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', handleAbort);
      cleanup();
      reject(new Error('Video kaydı sırasında bir hata oluştu.'));
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', handleAbort);
      cleanup();

      const actualMime = recorder.mimeType || mimeInfo.mimeType || 'video/webm';
      const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: actualMime });
      if (blob.size === 0) {
        reject(new Error('Kayıt boş çıktı verdi. Lütfen tekrar deneyin.'));
        return;
      }
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const formatSlug = settings.format === '16:9' ? '16x9' : '9x16';
      const downgrade = detectQualityDowngrade({
        requestedResolution: requestedRes,
        requestedFps,
        actualResolution: exportResolution,
        actualFps: exportFps,
        reason: 'Yedek kayıt motorunda cihaz güvenliği için',
      });
      const baseFileName = `wero-video-${formatSlug}-${exportResolution}-${exportFps}fps-${stamp}.${ext}`;
      resolve({
        blob,
        url,
        mimeType: actualMime,
        extension: ext,
        fileName: formatActualExportFileName(baseFileName, downgrade),
        requestedResolution: requestedRes,
        requestedFps,
        actualResolution: exportResolution,
        actualFps: exportFps,
        wasDowngraded: downgrade.downgraded,
        downgradeNotice: downgrade.notice,
        exportRoute: 'js_fallback',
      });
    };

    recorder.start(250);
    const startPerf = performance.now();
    lastFrameEmitPerf = startPerf - frameIntervalMs;

    if (useSpeechClips && speechClips) {
      audioEngine.scheduleSpeechClips(speechClips, getAllCachedAudioBuffers(), 0);
    } else if (masterAudioEl) {
      masterAudioEl.play().catch(() => {});
    }

    if (bgMusicMediaId && bgMusicVol > 0.001) {
      const musicBuf = getCachedAudioBuffer(bgMusicMediaId) ?? null;
      audioEngine.scheduleBackgroundMusic({
        buffer: musicBuf,
        timelineTimeSec: 0,
        totalDurationSec: totalDuration,
        volume: bgMusicVol,
        muted: Boolean(settings.bgMusicMuted),
        loop: settings.bgMusicLoop !== false,
        autoDuck: settings.bgMusicAutoDuck !== false,
        fadeInOut: settings.bgMusicFadeInOut !== false,
        speechClips: speechClips || [],
      });
    }

    const activeVideoIds = new Set<string>();

    const stepFrame = () => {
      if (finished || stopping) return;
      const nowPerf = performance.now();
      const elapsed = (nowPerf - startPerf) / 1000;
      const clampedTime = Math.min(totalDuration, elapsed);

      if (nowPerf - lastFrameEmitPerf >= frameIntervalMs * 0.8 || elapsed >= totalDuration) {
        lastFrameEmitPerf = nowPerf;

        const active = resolveSceneAtTime(timings, clampedTime);
        activeVideoIds.clear();
        if (active && active.current.scene.type === 'media') {
          const playbackMap = getActiveMediaPlaybackMap(active.current.scene);
          playbackMap.forEach((directive, mediaId) => {
            const v = videoElements.get(mediaId);
            if (!v) return;
            activeVideoIds.add(mediaId);
            const targetTime = Math.max(0, (directive.startOffset || 0) + active.localTime);
            const maxDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
            const wrappedTarget = maxDur ? Math.min(maxDur - 0.05, targetTime) : targetTime;
            if (
              Math.abs(v.currentTime - wrappedTarget) > 0.2 &&
              (!maxDur || targetTime < maxDur || v.currentTime < maxDur - 0.08)
            ) {
              try {
                v.currentTime = wrappedTarget;
              } catch {
                // ignore seek race
              }
            }
            if (v.paused && (!maxDur || targetTime < maxDur)) {
              v.play().catch(() => {});
            }
            audioEngine.setVideoAudioGain(v, directive.muteVideo ? 0 : 1);
          });
        }

        videoElements.forEach((v, id) => {
          if (!activeVideoIds.has(id)) {
            if (!v.paused) v.pause();
            audioEngine.setVideoAudioGain(v, 0);
          }
        });

        paintScaledFrame(clampedTime);

        const pct = totalDuration > 0 ? Math.min(99, (clampedTime / totalDuration) * 100) : 99;
        onProgress({
          progress: pct,
          currentTime: clampedTime,
          mimeType: recorder.mimeType || mimeInfo.mimeType || 'video/webm',
          extension: (recorder.mimeType || mimeInfo.mimeType).includes('mp4') ? 'mp4' : 'webm',
          stageLabel:
            pct < 15
              ? 'Yedek motor ile kayıt başlatılıyor…'
              : 'Yedek motor ile video kaydediliyor…',
        });
      }

      if (elapsed >= totalDuration) {
        stopping = true;
        paintScaledFrame(totalDuration);
        cancelAnimationFrame(rafId);
        window.clearInterval(pumpTimerId);
        stopDelayId = window.setTimeout(() => {
          if (finished) return;
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
        }, 320);
        return;
      }
    };

    const rafTick = () => {
      stepFrame();
      if (!finished && !stopping) {
        rafId = requestAnimationFrame(rafTick);
      }
    };

    // Dual pump prevents frozen frames if requestAnimationFrame slows on Android WebView
    pumpTimerId = window.setInterval(stepFrame, Math.max(16, Math.round(frameIntervalMs)));
    rafId = requestAnimationFrame(rafTick);
  });
}

export interface ExportSourceStatus {
  id: string;
  kind: 'video' | 'audio' | 'image';
  name: string;
  open: boolean;
  reason?: string;
}

export interface ExportSourceValidationResult {
  valid: boolean;
  sources: ExportSourceStatus[];
  missing: ExportSourceStatus[];
  errorMessage: string | null;
}

function isVideoElementReadable(element: unknown): { ok: boolean; reason?: string } {
  if (typeof HTMLVideoElement !== 'undefined' && element instanceof HTMLVideoElement) {
    if (element.error) {
      return { ok: false, reason: 'Video kaynağı hata durumunda ve okunamıyor.' };
    }
    const src = (element.currentSrc || element.getAttribute('src') || element.src || '').trim();
    if (!src) {
      return { ok: false, reason: 'Video kaynağı kapatılmış veya adresi boş.' };
    }
    return { ok: true };
  }
  return { ok: false, reason: 'Video öğesi geçersiz veya kapatılmış.' };
}

function isAudioElementReadable(element: HTMLAudioElement | null | undefined): {
  ok: boolean;
  reason?: string;
} {
  if (!element) {
    return { ok: true };
  }
  if (element.error) {
    return { ok: false, reason: 'Ses kaynağı hata durumunda ve okunamıyor.' };
  }
  return { ok: true };
}

/**
 * Validates that every video and audio source referenced by the timeline is present and readable
 * before export starts, without modifying or deleting user media files.
 */
export function validateExportTimelineSources(params: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  mediaMap: Map<string, MediaAssetEntry>;
  mediaItems: MediaItem[];
  masterAudioEl?: HTMLAudioElement | null;
  speechClips?: SpeechClip[];
}): ExportSourceValidationResult {
  const { timings, settings, mediaMap, mediaItems, masterAudioEl, speechClips } = params;
  const itemById = new Map<string, MediaItem>();
  mediaItems.forEach((m) => itemById.set(m.id, m));

  const checked = new Map<string, ExportSourceStatus>();

  // 1. Timeline visual/video sources
  for (const timing of timings) {
    if (timing.scene.type !== 'media') continue;
    const playbackMap = getActiveMediaPlaybackMap(timing.scene);
    for (const mediaId of playbackMap.keys()) {
      if (checked.has(mediaId)) continue;
      const item = itemById.get(mediaId);
      const mapEntry = mediaMap.get(mediaId);
      const resolvedKind = item?.kind ?? mapEntry?.kind ?? 'video';

      if (resolvedKind === 'image') {
        const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
        const open = Boolean(mapEntry || hasUrl);
        checked.set(mediaId, {
          id: mediaId,
          kind: 'image',
          name: item?.name || mediaId,
          open,
          reason: open ? undefined : 'Görsel kaynağı bulunamadı.',
        });
        continue;
      }

      if (resolvedKind === 'audio') {
        const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
        checked.set(mediaId, {
          id: mediaId,
          kind: 'audio',
          name: item?.name || mediaId,
          open: hasUrl,
          reason: hasUrl ? undefined : 'Ses dosyası bulunamadı veya adresi boş.',
        });
        continue;
      }

      // Video source validation (never block lazily-unloaded videos that still have a valid mediaItem URL)
      const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
      if (mapEntry) {
        const elCheck = isVideoElementReadable(mapEntry.element);
        const open = elCheck.ok && (item ? hasUrl : true);
        checked.set(mediaId, {
          id: mediaId,
          kind: 'video',
          name: item?.name || mediaId,
          open,
          reason: open
            ? undefined
            : !hasUrl && item
              ? 'Video dosyası adresi boş veya silinmiş.'
              : elCheck.reason || 'Video kaynağı okunamıyor.',
        });
      } else {
        checked.set(mediaId, {
          id: mediaId,
          kind: 'video',
          name: item?.name || mediaId,
          open: hasUrl,
          reason: hasUrl ? undefined : 'Video dosyası bulunamadı veya okunamıyor.',
        });
      }
    }
  }

  // 2. Master audio source
  if (settings.masterAudioId) {
    const mid = settings.masterAudioId;
    const item = itemById.get(mid);
    const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
    const elCheck = isAudioElementReadable(masterAudioEl);
    const open = hasUrl && elCheck.ok;
    checked.set(mid, {
      id: mid,
      kind: 'audio',
      name: item?.name || mid,
      open,
      reason: open
        ? undefined
        : !hasUrl
          ? 'Ana ses dosyası bulunamadı veya adresi boş.'
          : elCheck.reason,
    });
  }

  // 3. Background music source (only when active)
  if (settings.bgMusicMediaId && !settings.bgMusicMuted) {
    const bgId = settings.bgMusicMediaId;
    if (!checked.has(bgId)) {
      const item = itemById.get(bgId);
      const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
      checked.set(bgId, {
        id: bgId,
        kind: 'audio',
        name: item?.name || bgId,
        open: hasUrl,
        reason: hasUrl ? undefined : 'Arka plan müziği bulunamadı veya adresi boş.',
      });
    }
  }

  // 4. Speech clip audio sources
  if (Array.isArray(speechClips)) {
    for (const clip of speechClips) {
      if (!clip.mediaId || checked.has(clip.mediaId)) continue;
      const item = itemById.get(clip.mediaId);
      const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
      checked.set(clip.mediaId, {
        id: clip.mediaId,
        kind: 'audio',
        name: item?.name || clip.mediaId,
        open: hasUrl,
        reason: hasUrl ? undefined : 'Konuşma ses dosyası bulunamadı veya adresi boş.',
      });
    }
  }

  const sources = Array.from(checked.values());
  const missing = sources.filter((s) => (s.kind === 'video' || s.kind === 'audio') && !s.open);

  if (missing.length > 0) {
    const names = missing
      .slice(0, 4)
      .map((s) => `${s.name} (${s.kind === 'video' ? 'video' : 'ses'})`)
      .join(', ');
    const extra = missing.length > 4 ? ` ve ${missing.length - 4} kaynak daha` : '';
    return {
      valid: false,
      sources,
      missing,
      errorMessage: `Dışa aktarma başlatılamadı: Eksik veya okunamayan medya kaynağı bulundu (${names}${extra}). Lütfen dosyaları kontrol edip tekrar deneyin.`,
    };
  }

  return {
    valid: true,
    sources,
    missing: [],
    errorMessage: null,
  };
}

function summarizeSourcesForLog(sources: ExportSourceStatus[]) {
  return sources.map((s) => ({
    id: s.id,
    kind: s.kind,
    open: s.open,
  }));
}

export async function exportVideoRealTime(options: ExportJobOptions): Promise<ExportJobResult> {
  // Always work from a dedicated shallow snapshot so callers' live preview map is preserved intact
  const safeMediaMap = new Map<string, MediaAssetEntry>(options.mediaMap);
  const safeOptions: ExportJobOptions = {
    ...options,
    mediaMap: safeMediaMap,
  };

  const startCheck = validateExportTimelineSources({
    timings: safeOptions.timings,
    settings: safeOptions.settings,
    mediaMap: safeMediaMap,
    mediaItems: safeOptions.mediaItems ?? [],
    masterAudioEl: safeOptions.masterAudioEl,
    speechClips: safeOptions.speechClips,
  });

  console.info('[WeroExport] exportVideoRealTime başlangıç', {
    sourceCount: startCheck.sources.length,
    valid: startCheck.valid,
    sources: summarizeSourcesForLog(startCheck.sources),
  });

  if (!startCheck.valid) {
    const errMsg =
      startCheck.errorMessage || 'Dışa aktarma için gereken medya kaynakları açılamadı.';
    console.info('[WeroExport] exportVideoRealTime bitiş', {
      status: 'validation_failed',
      sources: summarizeSourcesForLog(startCheck.sources),
    });
    throw new Error(errMsg);
  }

  let outcomeStatus = 'ok';
  let lastWebCodecsError: string | null = null;
  try {
    const requestedRes = safeOptions.settings.exportResolution ?? '1080p';
    const requestedFps = safeOptions.settings.exportFps ?? 30;
    const fallbackPlan = resolveJsFallbackPassPlan({
      requestedResolution: requestedRes,
      requestedFps: requestedFps,
      preferSoftwareOnly: safeOptions.preferSoftwareOnly,
    });

    if (fallbackPlan.singlePassOnly) {
      // Low-RAM Android safety: never cascade through 4–5 consecutive WebCodecs passes.
      // Cap at 720p/30fps + 44.1 kHz audio and run a single WebCodecs attempt before MediaRecorder.
      try {
        const singlePassResult = await tryWebCodecsExport(safeOptions, {
          preferSoftwareOnly: Boolean(safeOptions.preferSoftwareOnly),
          resolutionOverride: fallbackPlan.effectiveResolution,
          fpsOverride: fallbackPlan.effectiveFps,
          maxAudioSampleRate: fallbackPlan.maxAudioSampleRate,
          downgradeReason: '2 GB RAM Android cihaz koruması nedeniyle',
          encoderFallbackNotice:
            safeOptions.encoderBlockedNotice || fallbackPlan.passNotice || undefined,
        });
        if (singlePassResult) return singlePassResult;
      } catch (lowRamErr) {
        if (safeOptions.signal.aborted) throw lowRamErr;
        lastWebCodecsError =
          lowRamErr instanceof Error ? lowRamErr.message : String(lowRamErr);
        console.warn('[WeroEncode] Düşük RAM tek geçiş başarısız oldu, MediaRecorder deneniyor', {
          error: lastWebCodecsError,
        });
      }
    } else {
      if (!safeOptions.preferSoftwareOnly) {
        // Pass 1: Hardware / auto WebCodecs MP4 prioritizing H.264 High profile + faststart moov
        try {
          const primary = await tryWebCodecsExport(safeOptions, { preferSoftwareOnly: false });
          if (primary) return primary;
        } catch (err) {
          if (safeOptions.signal.aborted) throw err;
          lastWebCodecsError = err instanceof Error ? err.message : String(err);
          console.warn('[WeroEncode] Pass 1 başarısız oldu', { error: lastWebCodecsError });
        }

        // Pass 1.5: Hardware Baseline H.264 fallback (zero B-frames) in case hardware High threw on older SoCs
        try {
          const baselineHw = await tryWebCodecsExport(safeOptions, {
            preferSoftwareOnly: false,
            forceBaselineOnly: true,
          });
          if (baselineHw) return baselineHw;
        } catch (hwBaseErr) {
          if (safeOptions.signal.aborted) throw hwBaseErr;
          lastWebCodecsError = hwBaseErr instanceof Error ? hwBaseErr.message : String(hwBaseErr);
          console.warn('[WeroEncode] Pass 1.5 başarısız oldu', { error: lastWebCodecsError });
        }
      }

      const softwareNotice = safeOptions.preferSoftwareOnly
        ? safeOptions.encoderBlockedNotice ?? undefined
        : SOFTWARE_FALLBACK_ENCODER_NOTICE;

      // Pass 2: Software H.264 WebCodecs fallback / safe software-only path
      try {
        const softwareResult = await tryWebCodecsExport(safeOptions, {
          preferSoftwareOnly: true,
          encoderFallbackNotice: softwareNotice,
        });
        if (softwareResult) return softwareResult;
      } catch (swErr) {
        if (safeOptions.signal.aborted) throw swErr;
        lastWebCodecsError = swErr instanceof Error ? swErr.message : String(swErr);
        console.warn('[WeroEncode] Pass 2 (yazılım kodlama) başarısız oldu', { error: lastWebCodecsError });
      }

      // Pass 3: Safe tablet downgrade (720p / 30fps) via WebCodecs before falling back to MediaRecorder
      if (requestedRes !== '720p' || requestedFps > 30) {
        try {
          const safeResult = await tryWebCodecsExport(safeOptions, {
            preferSoftwareOnly: true,
            resolutionOverride: '720p',
            fpsOverride: 30,
            encoderFallbackNotice: softwareNotice,
          });
          if (safeResult) return safeResult;
        } catch (safeErr) {
          if (safeOptions.signal.aborted) throw safeErr;
          lastWebCodecsError = safeErr instanceof Error ? safeErr.message : String(safeErr);
          console.warn('[WeroEncode] Pass 3 (720p/30fps yazılım) başarısız oldu', { error: lastWebCodecsError });
        }
      }
    }

    // Pass 4: Hardened MediaRecorder continuous stream fallback
    try {
      return await exportWithMediaRecorderFallback(safeOptions);
    } catch (mrErr) {
      if (safeOptions.signal.aborted) throw mrErr;
      const mrDetail = mrErr instanceof Error ? mrErr.message : String(mrErr);
      throw new Error(
        lastWebCodecsError
          ? `${ALL_ENCODERS_FAILED_ERROR} (${lastWebCodecsError})`
          : `${ALL_ENCODERS_FAILED_ERROR} (${mrDetail})`
      );
    }
  } catch (err) {
    outcomeStatus = 'error';
    throw err;
  } finally {
    const endCheck = validateExportTimelineSources({
      timings: safeOptions.timings,
      settings: safeOptions.settings,
      mediaMap: safeMediaMap,
      mediaItems: safeOptions.mediaItems ?? [],
      masterAudioEl: safeOptions.masterAudioEl,
      speechClips: safeOptions.speechClips,
    });
    console.info('[WeroExport] exportVideoRealTime bitiş', {
      status: outcomeStatus,
      sourceCount: endCheck.sources.length,
      sources: summarizeSourcesForLog(endCheck.sources),
    });
  }
}
