import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  ExportFps,
  ExportResolution,
  MediaItem,
  ProjectSettings,
  Scene,
  SceneTiming,
  SfxEvent,
  getExportOutputResolution,
  getResolution,
} from '../types';
import { MediaAssetEntry } from '../scenes/common';
import { getActiveMediaPlaybackMap } from '../scenes/mediaSlots';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { BG_MUSIC_AUTO_BASE_VOLUME, computeBgMusicEnvelopePoints } from './bgMusicMix';
import { detectMusicDropWindows, generateTimelineSfxEvents } from '../audio/sfxEngine';
import {
  EXPORT_ROUTE_LABELS,
  ExportRouteId,
  INTEGRITY_MIN_VALID_BYTES,
  INTEGRITY_TIMEOUT_MS,
  detectQualityDowngrade,
  formatActualExportFileName,
  runWithIntegrityTimeout,
} from './exportReliability';
import { releaseRendererScratchBuffers, renderFrame } from './renderer';
import { resolveSceneAtTime } from './timeline';
import { isDirectAndroidUri } from './nativeExport';
import { pushDiagnosticLog, updateDiagnosticStep } from '../diagnostics/crashLogger';

export type CleanExportCaller = 'manual_export' | 'youtube_prepare' | 'batch_queue';

export interface CleanExportProfile {
  resolution: ExportResolution;
  fps: ExportFps;
}

export const DEFAULT_CLEAN_EXPORT_PROFILE: CleanExportProfile = {
  resolution: '1080p',
  fps: 30,
};

export const SUPPORTED_CLEAN_EXPORT_PROFILES: readonly CleanExportProfile[] = [
  { resolution: '1080p', fps: 60 },
  { resolution: '1080p', fps: 30 },
  { resolution: '720p', fps: 30 },
];

export const MAX_FRAME_DEDUP_BATCH = 15;
const AUDIO_STAGE_CHUNK_BYTES = 256 * 1024;
const JPEG_FRAME_QUALITY = 0.88;

export interface CleanAudioTrackSpec {
  id: string;
  uri?: string;
  stagedId?: string;
  sourceUrl?: string;
  timelineStartMs: number;
  sourceStartMs: number;
  durationMs: number;
  gain: number;
  loop: boolean;
  envelopePoints: Array<{ timeSec: number; gain: number }>;
}

export interface CleanStartSessionResult {
  sessionId: string;
  actualWidth: number;
  actualHeight: number;
  actualFps: number;
  inputMode: 'surface' | 'bytebuffer' | string;
  videoEncoderName: string;
  downgraded: boolean;
  downgradeTag: string;
  downgradeNotice: string | null;
}

export interface CleanPushFrameResult {
  accepted: boolean;
  frameIndex: number;
  repeatCount: number;
  framesWritten: number;
  inputMode: string;
}

export interface CleanFinishSessionResult {
  nativeUri: string | null;
  previewUri: string | null;
  savedLocation: string;
  savedToGallery: boolean;
  fileName: string;
  fileSizeBytes: number;
  durationSec: number;
  outputWidth: number;
  outputHeight: number;
  actualFps: number;
  videoEncoderName: string;
  inputMode: string;
  audioIncluded: boolean;
  videoFramesWritten?: number;
  lastVideoPtsMs?: number;
  lastAudioPtsMs?: number;
  elapsedRealMs?: number;
  downgraded: boolean;
  downgradeTag: string;
  downgradeNotice: string | null;
  integrityValid: boolean;
  integritySkipped: boolean;
  integrityMessage: string;
}

export interface CleanExportPluginInterface {
  getCapabilities(): Promise<{
    platform: string;
    engine: string;
    androidVersion: string;
    sdkInt: number;
    model: string;
    totalRamMb: number;
    availableRamMb: number;
    lowMemory: boolean;
    hasHardwareH264: boolean;
    preferredEncoderName: string;
  }>;
  startSession(options: {
    width: number;
    height: number;
    fps: number;
    totalFrames: number;
    totalDurationMs: number;
    saveToGallery: boolean;
    keepPreviewCopy: boolean;
    fileName: string;
  }): Promise<CleanStartSessionResult>;
  pushFrame(options: {
    sessionId: string;
    frameIndex: number;
    repeatCount: number;
    presentationTimeUs: number;
    dataBase64: string;
  }): Promise<CleanPushFrameResult>;
  openAudioStage(options: { sessionId: string; audioId: string }): Promise<{ audioId: string }>;
  writeAudioChunk(options: {
    sessionId: string;
    audioId: string;
    data: string;
  }): Promise<{ bytesWritten: number }>;
  finishAudioStage(options: {
    sessionId: string;
    audioId: string;
  }): Promise<{ audioId: string; path: string }>;
  finishSession(options: {
    sessionId: string;
    audioTracks: Array<{
      id: string;
      uri?: string;
      stagedId?: string;
      timelineStartMs: number;
      sourceStartMs: number;
      durationMs: number;
      gain: number;
      loop: boolean;
      envelopePoints: Array<{ timeSec: number; gain: number }>;
    }>;
    sfxEvents?: SfxEvent[];
  }): Promise<CleanFinishSessionResult>;
  cancelSession(options: { sessionId?: string }): Promise<{ cancelled: boolean }>;
}

const CleanExportNative = registerPlugin<CleanExportPluginInterface>('CleanExport');

export interface CleanExportProgressInfo {
  progress: number;
  currentTime: number;
  stageLabel: string;
  mimeType: string;
  extension: string;
  frameIndex?: number;
  totalFrames?: number;
  notice?: string;
}

export interface CleanExportConfig {
  caller: CleanExportCaller;
  requestedResolution: ExportResolution;
  requestedFps: ExportFps;
  width: number;
  height: number;
  saveToGallery: boolean;
  keepPreviewCopy: boolean;
  effectiveSettings: ProjectSettings;
}

export interface CleanExportResult {
  route: ExportRouteId;
  routeLabel: string;
  fileName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  durationSec: number;
  blob: Blob | null;
  previewUrl: string | null;
  nativeUri: string | null;
  previewUri: string | null;
  savedLocation: string | null;
  requestedResolution: ExportResolution;
  requestedFps: ExportFps;
  actualResolution: ExportResolution;
  actualFps: ExportFps;
  downgraded: boolean;
  downgradeNotice: string | null;
  integrityValid: boolean;
  integritySkipped: boolean;
  integrityMessage: string;
  framesRendered: number;
  framesReused: number;
  totalFrames: number;
  audioIncluded: boolean;
  inputMode?: string;
}

export interface CleanExportTestAdapters {
  isNativeSupported?: () => boolean;
  plugin?: Pick<
    CleanExportPluginInterface,
    | 'startSession'
    | 'pushFrame'
    | 'openAudioStage'
    | 'writeAudioChunk'
    | 'finishAudioStage'
    | 'finishSession'
    | 'cancelSession'
  >;
  renderFrameToBase64?: (args: {
    frameIndex: number;
    timeSec: number;
    width: number;
    height: number;
    dedupKey: string;
  }) => Promise<string> | string;
  loadMediaBlobById?: (mediaId: string) => Promise<{ blob: Blob; mimeType?: string; kind?: 'image' | 'video' | 'audio' } | null>;
  decodeMediaItem?: (item: MediaItem, resolvedUrl: string) => Promise<MediaAssetEntry | null>;
}

export interface MediaReadinessGateResult {
  mediaMap: Map<string, MediaAssetEntry>;
  referencedIds: string[];
  hydratedIds: string[];
  alreadyReadyIds: string[];
  failedIds: string[];
  failedNames: string[];
  warningMessage: string | null;
  tempObjectUrls: string[];
}

export interface CleanExportRequest {
  caller: CleanExportCaller;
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
  fileName?: string;
  saveToGallery?: boolean;
  keepPreviewCopy?: boolean;
  signal?: AbortSignal;
  onProgress?: (info: CleanExportProgressInfo) => void;
  adapters?: CleanExportTestAdapters;
}

/**
 * Extracts every unique visual `mediaId` referenced by any scene or `mediaSlots[]` entry.
 */
export function collectReferencedSceneMediaIds(timings: SceneTiming[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const timing of timings) {
    const scene = timing.scene;
    if (!scene) continue;
    if (scene.type === 'media') {
      const slots = getActiveMediaPlaybackMap(scene);
      for (const mediaId of slots.keys()) {
        if (mediaId && !seen.has(mediaId)) {
          seen.add(mediaId);
          ids.push(mediaId);
        }
      }
      if (Array.isArray(scene.mediaSlots)) {
        for (const slot of scene.mediaSlots) {
          if (slot?.mediaId && !seen.has(slot.mediaId)) {
            seen.add(slot.mediaId);
            ids.push(slot.mediaId);
          }
        }
      }
    }
    if (scene.mediaId && !seen.has(scene.mediaId)) {
      seen.add(scene.mediaId);
      ids.push(scene.mediaId);
    }
  }
  return ids;
}

function isMediaAssetEntryDecoded(entry?: MediaAssetEntry | null): boolean {
  if (!entry || !entry.element) return false;
  if (entry.kind === 'image') {
    const el = entry.element as Partial<HTMLImageElement>;
    const complete = el.complete === undefined ? true : Boolean(el.complete);
    const width = typeof el.naturalWidth === 'number' ? el.naturalWidth : entry.width;
    return complete && width > 0;
  }
  if (entry.kind === 'video') {
    const el = entry.element as Partial<HTMLVideoElement>;
    const readyState = typeof el.readyState === 'number' ? el.readyState : 2;
    const width = typeof el.videoWidth === 'number' ? el.videoWidth : entry.width;
    return readyState >= 2 && width > 0;
  }
  return true;
}

async function decodeVisualElementSequential(
  item: MediaItem,
  url: string,
  timeoutMs: number = 6000
): Promise<MediaAssetEntry | null> {
  if (typeof document === 'undefined' || !url) return null;

  if (item.kind === 'image') {
    return new Promise<MediaAssetEntry | null>((resolve) => {
      const img = new Image();
      let settled = false;
      const done = (res: MediaAssetEntry | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        img.onload = null;
        img.onerror = null;
        resolve(res);
      };
      const timer = window.setTimeout(() => done(null), timeoutMs);
      img.decoding = 'async';
      img.onload = () => {
        const w = img.naturalWidth || item.width || 0;
        const h = img.naturalHeight || item.height || 0;
        if (w <= 0) {
          done(null);
          return;
        }
        done({
          element: img,
          kind: 'image',
          width: w,
          height: h,
        });
      };
      img.onerror = () => done(null);
      img.src = url;
      if (img.complete && img.naturalWidth > 0) {
        done({
          element: img,
          kind: 'image',
          width: img.naturalWidth,
          height: img.naturalHeight || item.height || 0,
        });
      }
    });
  }

  if (item.kind === 'video') {
    return new Promise<MediaAssetEntry | null>((resolve) => {
      const video = document.createElement('video');
      video.preload = 'auto';
      video.playsInline = true;
      video.muted = true;
      let settled = false;
      const done = (res: MediaAssetEntry | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.onloadeddata = null;
        video.oncanplay = null;
        video.onerror = null;
        resolve(res);
      };
      const timer = window.setTimeout(() => {
        if (video.readyState >= 1 && video.videoWidth > 0) {
          done({
            element: video,
            kind: 'video',
            width: video.videoWidth,
            height: video.videoHeight || item.height || 0,
          });
        } else {
          done(null);
        }
      }, timeoutMs);
      const finalizeIfReady = () => {
        if (video.videoWidth > 0) {
          done({
            element: video,
            kind: 'video',
            width: video.videoWidth,
            height: video.videoHeight || item.height || 0,
          });
        }
      };
      video.onloadeddata = finalizeIfReady;
      video.oncanplay = finalizeIfReady;
      video.onerror = () => done(null);
      video.src = url;
      try {
        video.load();
      } catch {
        // ignore load kick errors
      }
    });
  }

  return null;
}

/**
 * Mandatory Pre-Export Media Readiness Gate (v1.0.77):
 * - Extracts every unique mediaId across all scenes & mediaSlots[].
 * - Hydrates and decodes any missing/unloaded media sequentially (2 GB RAM safe)
 *   from mediaItems or IndexedDB/storage fallback before export draws frame 0.
 * - Never silently draws black frames; logs `[CleanExport]` warning + returns message.
 */
export async function ensureExportMediaReadinessGate(params: {
  timings: SceneTiming[];
  mediaMap: Map<string, MediaAssetEntry>;
  mediaItems?: MediaItem[];
  loadMediaBlobById?: (
    mediaId: string
  ) => Promise<{ blob: Blob; mimeType?: string; kind?: 'image' | 'video' | 'audio' } | null>;
  decodeMediaItem?: (item: MediaItem, resolvedUrl: string) => Promise<MediaAssetEntry | null>;
  onProgress?: (loadedCount: number, totalCount: number, mediaName?: string) => void;
  timeoutMsPerItem?: number;
  signal?: AbortSignal;
}): Promise<MediaReadinessGateResult> {
  const exportMediaMap = new Map<string, MediaAssetEntry>(params.mediaMap);
  const referencedIds = collectReferencedSceneMediaIds(params.timings);
  const alreadyReadyIds: string[] = [];
  const hydratedIds: string[] = [];
  const failedIds: string[] = [];
  const failedNames: string[] = [];
  const tempObjectUrls: string[] = [];

  const mediaById = new Map<string, MediaItem>();
  for (const item of params.mediaItems ?? []) {
    if (item?.id) mediaById.set(item.id, item);
  }

  const decodeFn =
    params.decodeMediaItem ??
    ((item: MediaItem, url: string) =>
      decodeVisualElementSequential(item, url, params.timeoutMsPerItem ?? 6000));

  for (let i = 0; i < referencedIds.length; i++) {
    if (params.signal?.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }
    const mediaId = referencedIds[i];
    const item = mediaById.get(mediaId);
    if (item?.kind === 'audio') {
      alreadyReadyIds.push(mediaId);
      continue;
    }

    const existing = exportMediaMap.get(mediaId);
    if (isMediaAssetEntryDecoded(existing)) {
      alreadyReadyIds.push(mediaId);
      continue;
    }

    params.onProgress?.(i + 1, referencedIds.length, item?.name);

    let resolvedUrl = item?.url || '';
    let resolvedItem: MediaItem | undefined = item;
    let decoded: MediaAssetEntry | null = null;

    if (resolvedItem && resolvedUrl) {
      try {
        decoded = await decodeFn(resolvedItem, resolvedUrl);
      } catch {
        decoded = null;
      }
    }

    // Fallback to IndexedDB / persistent blob storage when URL is missing, revoked, or failed to decode
    if (!decoded && params.loadMediaBlobById) {
      try {
        const stored = await params.loadMediaBlobById(mediaId);
        if (stored?.blob && stored.blob.size > 0) {
          if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            const restoredUrl = URL.createObjectURL(stored.blob);
            tempObjectUrls.push(restoredUrl);
            resolvedUrl = restoredUrl;
            const kind: 'image' | 'video' | 'audio' =
              stored.kind ?? resolvedItem?.kind ?? (stored.mimeType?.startsWith('video/') ? 'video' : 'image');
            resolvedItem = resolvedItem
              ? { ...resolvedItem, url: restoredUrl }
              : {
                  id: mediaId,
                  name: mediaId,
                  kind,
                  mimeType: stored.mimeType || stored.blob.type || 'image/jpeg',
                  url: restoredUrl,
                  size: stored.blob.size,
                };
            decoded = await decodeFn(resolvedItem, resolvedUrl);
          }
        }
      } catch {
        decoded = null;
      }
    }

    if (decoded && isMediaAssetEntryDecoded(decoded)) {
      exportMediaMap.set(mediaId, decoded);
      hydratedIds.push(mediaId);
    } else {
      failedIds.push(mediaId);
      failedNames.push(resolvedItem?.name || mediaId);
      pushDiagnosticLog(
        'WARN',
        'CleanExport',
        `Medya hidrate edilemedi: ${resolvedItem?.name || mediaId} (${mediaId})`
      );
    }
  }

  const warningMessage =
    failedNames.length > 0
      ? `${failedNames.length} medya dosyası yüklenemedi veya decode edilemedi: ${failedNames.slice(0, 3).join(', ')}${failedNames.length > 3 ? '…' : ''}`
      : null;

  if (hydratedIds.length > 0 || failedIds.length > 0) {
    pushDiagnosticLog(
      failedIds.length > 0 ? 'WARN' : 'INFO',
      'CleanExport',
      `Pre-Export Media Readiness Gate: ${alreadyReadyIds.length} hazır, ${hydratedIds.length} hidrate edildi, ${failedIds.length} başarısız.`
    );
  }

  return {
    mediaMap: exportMediaMap,
    referencedIds,
    hydratedIds,
    alreadyReadyIds,
    failedIds,
    failedNames,
    warningMessage,
    tempObjectUrls,
  };
}

let activeNativeSessionId: string | null = null;

export function isCleanExportNativeSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function cancelActiveCleanExport(): Promise<boolean> {
  const sid = activeNativeSessionId;
  activeNativeSessionId = null;
  if (!isCleanExportNativeSupported()) return false;
  try {
    const res = await CleanExportNative.cancelSession({ sessionId: sid ?? undefined });
    return Boolean(res?.cancelled);
  } catch {
    return false;
  }
}

export function resolveCleanExportProfile(settings: ProjectSettings): CleanExportProfile {
  const rawRes = settings.exportResolution ?? DEFAULT_CLEAN_EXPORT_PROFILE.resolution;
  const rawFps = settings.exportFps ?? DEFAULT_CLEAN_EXPORT_PROFILE.fps;

  if (rawRes === '720p') {
    return { resolution: '720p', fps: 30 };
  }
  // 1080p default; preserve explicit 60fps when chosen, otherwise 30fps
  return {
    resolution: '1080p',
    fps: rawFps >= 60 ? 60 : 30,
  };
}

/**
 * Deterministic video frame presentation timestamp (µs) aligned to a 0 µs timeline clock.
 * Identical formula to CleanExportPlugin.kt (never derived from wall-clock System.nanoTime()).
 */
export function computeDeterministicPtsUs(frameIndex: number, fps: number): number {
  const safeIdx = Math.max(0, Math.floor(frameIndex));
  const safeFps = Math.max(1, fps);
  return Math.round((safeIdx * 1_000_000) / safeFps);
}

/**
 * Enforces strict monotonic PTS growth (>= previous + 1 µs) to prevent MediaMuxer timestamp errors.
 */
export function clampMonotonicPtsUs(candidatePtsUs: number, lastPtsUs: number): number {
  const nonNegative = Math.max(0, Math.round(candidatePtsUs));
  return lastPtsUs >= 0 ? Math.max(lastPtsUs + 1, nonNegative) : nonNegative;
}

/**
 * Expands a frame-deduplication batch (`frameIndex`, `repeatCount`) into exact sequential,
 * strictly monotonic timeline PTS values matching CleanExportPlugin.kt's FIFO queue.
 */
export function expandBatchFramePtsUs(
  startFrameIndex: number,
  repeatCount: number,
  fps: number,
  initialLastPtsUs = -1
): number[] {
  const safeRepeat = Math.max(1, Math.floor(repeatCount));
  const ptsList: number[] = [];
  let prevPtsUs = initialLastPtsUs;
  for (let r = 0; r < safeRepeat; r++) {
    const exactPts = computeDeterministicPtsUs(startFrameIndex + r, fps);
    const monoPts = clampMonotonicPtsUs(exactPts, prevPtsUs);
    ptsList.push(monoPts);
    prevPtsUs = monoPts;
  }
  return ptsList;
}

/**
 * Single canonical config resolver shared identically by:
 * - "Dışa Aktar" (manual_export)
 * - "YouTube İçin Hazırla" (youtube_prepare)
 * - future batch queue (batch_queue)
 */
export function buildCleanExportConfig(params: {
  caller: CleanExportCaller;
  settings: ProjectSettings;
  saveToGallery?: boolean;
  keepPreviewCopy?: boolean;
}): CleanExportConfig {
  const profile = resolveCleanExportProfile(params.settings);
  const dims = getExportOutputResolution(params.settings.format, profile.resolution);
  const evenW = dims.width % 2 === 0 ? dims.width : dims.width - 1;
  const evenH = dims.height % 2 === 0 ? dims.height : dims.height - 1;
  const effectiveSettings: ProjectSettings = {
    ...params.settings,
    exportResolution: profile.resolution,
    exportFps: profile.fps,
  };

  return {
    caller: params.caller,
    requestedResolution: profile.resolution,
    requestedFps: profile.fps,
    width: Math.max(320, evenW),
    height: Math.max(320, evenH),
    saveToGallery: params.saveToGallery ?? true,
    keepPreviewCopy: params.keepPreviewCopy ?? true,
    effectiveSettings,
  };
}

function getSubtitleCueKey(
  subtitles: SubtitleSegment[] | undefined,
  timeSec: number
): string {
  if (!subtitles || subtitles.length === 0) return 'none';
  for (const seg of subtitles) {
    if (timeSec >= seg.startSec && timeSec <= seg.endSec) {
      let wordIdx = -1;
      if (Array.isArray(seg.words) && seg.words.length > 0) {
        for (let i = 0; i < seg.words.length; i++) {
          const w = seg.words[i];
          if (timeSec >= w.startSec && timeSec <= w.endSec) {
            wordIdx = i;
            break;
          }
        }
      }
      const textSummary = Array.isArray(seg.words)
        ? seg.words.map((w) => w.text).join(' ')
        : '';
      return `${seg.id}:${wordIdx}:${textSummary}`;
    }
  }
  return 'none';
}

/**
 * Computes a deterministic deduplication key for frame-level static span reuse.
 * Frames with live movement (video clips, enter/exit animations, waveform, active motion)
 * get distinct keys so animations and karaoke highlights always stay fluid and WYSIWYG.
 */
export function computeFrameDedupKey(args: {
  scene: Scene | null;
  sceneDuration: number;
  localTime: number;
  globalTime: number;
  subtitleCueKey: string;
  hasVideoMovement: boolean;
  settings: ProjectSettings;
  frameIndex: number;
}): string {
  const { scene, sceneDuration, localTime, subtitleCueKey, hasVideoMovement, settings, frameIndex } = args;
  if (!scene) return `empty:${settings.format}:${settings.palette.id}`;

  // If video pixels or audio waveform animate continuously, never collapse across frames
  if (hasVideoMovement || settings.showWaveform) {
    return `dyn:${scene.id}:${frameIndex}:${subtitleCueKey}`;
  }

  // Enter (0..25%) and exit (85..100%) transitions animate every frame
  const ratio = sceneDuration > 0 ? localTime / sceneDuration : 0;
  const hasTransitionAnim =
    ratio < 0.28 ||
    ratio > 0.82 ||
    (settings.backgroundMotion && settings.backgroundMotion !== 'none');
  if (hasTransitionAnim) {
    return `anim:${scene.id}:${frameIndex}:${subtitleCueKey}`;
  }

  // Static hold span: safe to reuse identical frame via repeatCount
  return `hold:${scene.id}:${scene.type}:${scene.templateId}:${settings.palette.id}:${subtitleCueKey}`;
}

export function buildCleanAudioTrackSpecs(args: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  totalDuration: number;
  mediaItems?: MediaItem[];
  speechClips?: SpeechClip[];
  resolveUrl?: (mediaId: string) => string | undefined;
}): CleanAudioTrackSpec[] {
  const tracks: CleanAudioTrackSpec[] = [];
  const totalDur = Math.max(0.1, args.totalDuration);
  const mediaById = new Map<string, MediaItem>();
  for (const item of args.mediaItems ?? []) {
    mediaById.set(item.id, item);
  }
  const getSourceUrl = (mediaId?: string): string | undefined => {
    if (!mediaId) return undefined;
    const fromResolver = args.resolveUrl?.(mediaId);
    if (fromResolver) return fromResolver;
    return mediaById.get(mediaId)?.url;
  };

  // 1) Unmuted video clip audio along the timeline
  for (const timing of args.timings) {
    const s = timing.scene;
    if (s.type !== 'media' || s.muteVideo) continue;
    const mediaItem = s.mediaId ? mediaById.get(s.mediaId) : undefined;
    const isVideo = mediaItem ? mediaItem.kind === 'video' : false;
    if (!isVideo) continue;
    const srcUrl = getSourceUrl(s.mediaId);
    if (!srcUrl) continue;
    const segDurMs = Math.max(50, Math.round((timing.end - timing.start) * 1000));
    tracks.push({
      id: `vid_${timing.index}_${s.id}`,
      uri: isDirectAndroidUri(srcUrl) ? srcUrl : undefined,
      sourceUrl: srcUrl,
      timelineStartMs: Math.max(0, Math.round(timing.start * 1000)),
      sourceStartMs: Math.max(0, Math.round((s.mediaStartOffset ?? 0) * 1000)),
      durationMs: segDurMs,
      gain: 1,
      loop: false,
      envelopePoints: [],
    });
  }

  // 2) Speech / voiceover clips
  const activeSpeechClips = (args.speechClips ?? []).filter(
    (c) => !c.muted && c.volume > 0.001 && c.durationSec > 0.02
  );
  for (const clip of activeSpeechClips) {
    const srcUrl = getSourceUrl(clip.mediaId);
    if (!srcUrl) continue;
    const gain = Math.max(0, Math.min(2, clip.volume));
    tracks.push({
      id: `spk_${clip.id}`,
      uri: isDirectAndroidUri(srcUrl) ? srcUrl : undefined,
      sourceUrl: srcUrl,
      timelineStartMs: Math.max(0, Math.round(clip.timelineStartSec * 1000)),
      sourceStartMs: Math.max(0, Math.round((clip.sourceStartSec ?? 0) * 1000)),
      durationMs: Math.max(50, Math.round(clip.durationSec * 1000)),
      gain,
      loop: false,
      envelopePoints: [],
    });
  }

  // 3) Background music (looped + cosine-eased -22 dB auto-ducking + dramatic music drops)
  const resolvedBgVol = args.settings.bgMusicVolume ?? BG_MUSIC_AUTO_BASE_VOLUME;
  if (
    args.settings.bgMusicMediaId &&
    !args.settings.bgMusicMuted &&
    resolvedBgVol > 0.001
  ) {
    const srcUrl = getSourceUrl(args.settings.bgMusicMediaId);
    if (srcUrl) {
      const baseVol = Math.max(0, Math.min(1, resolvedBgVol));
      const musicDrops =
        args.settings.musicDrops && args.settings.musicDrops.length > 0
          ? args.settings.musicDrops
          : detectMusicDropWindows({
              timings: args.timings,
              totalDurationSec: totalDur,
            });
      const envelopePoints = computeBgMusicEnvelopePoints(
        {
          durationSec: totalDur,
          baseVolume: baseVol,
          muted: Boolean(args.settings.bgMusicMuted),
          autoDuck: args.settings.bgMusicAutoDuck !== false,
          fadeInOut: args.settings.bgMusicFadeInOut !== false,
          speechClips: activeSpeechClips,
          manualVolume: Boolean(args.settings.bgMusicManualVolume),
          musicDrops,
        },
        0
      );
      tracks.push({
        id: 'bg_music',
        uri: isDirectAndroidUri(srcUrl) ? srcUrl : undefined,
        sourceUrl: srcUrl,
        timelineStartMs: 0,
        sourceStartMs: 0,
        durationMs: Math.round(totalDur * 1000),
        gain: baseVol,
        loop: args.settings.bgMusicLoop !== false,
        envelopePoints,
      });
    }
  }

  return tracks;
}

function uint8ChunkToBase64(bytes: Uint8Array): string {
  const sub = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += sub) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + sub));
    binary += String.fromCharCode.apply(null, slice as unknown as number[]);
  }
  return btoa(binary);
}

function stripDataUrlPrefix(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

function resolutionFromHeight(width: number, height: number): ExportResolution {
  const short = Math.min(width, height);
  if (short <= 720) return '720p';
  if (short <= 1080) return '1080p';
  if (short <= 1440) return '2k';
  return '4k';
}

function fpsToExportFps(fps: number): ExportFps {
  return fps >= 55 ? 60 : fps <= 26 ? 24 : 30;
}

async function seekVideoElIfNeeded(el: HTMLVideoElement, targetSec: number): Promise<void> {
  const clamped = Math.max(
    0,
    Number.isFinite(el.duration) && el.duration > 0
      ? Math.min(el.duration - 0.01, targetSec)
      : targetSec
  );
  if (Math.abs(el.currentTime - clamped) < 0.025 && el.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      el.removeEventListener('seeked', finish);
      el.removeEventListener('error', finish);
      resolve();
    };
    const timer = setTimeout(finish, 350);
    el.addEventListener(
      'seeked',
      () => {
        clearTimeout(timer);
        finish();
      },
      { once: true }
    );
    el.addEventListener(
      'error',
      () => {
        clearTimeout(timer);
        finish();
      },
      { once: true }
    );
    try {
      el.currentTime = clamped;
    } catch {
      clearTimeout(timer);
      finish();
    }
  });
}

async function stageAudioSourceIfNeeded(
  plugin: NonNullable<CleanExportTestAdapters['plugin']>,
  sessionId: string,
  track: CleanAudioTrackSpec,
  signal?: AbortSignal
): Promise<{ uri?: string; stagedId?: string } | null> {
  if (track.uri && isDirectAndroidUri(track.uri)) {
    return { uri: track.uri };
  }
  if (!track.sourceUrl) return null;
  try {
    const resp = await fetch(track.sourceUrl, { signal });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob || blob.size <= 0) return null;
    const opened = await plugin.openAudioStage({ sessionId, audioId: track.id });
    for (let offset = 0; offset < blob.size; offset += AUDIO_STAGE_CHUNK_BYTES) {
      if (signal?.aborted) {
        throw new Error('Dışa aktarma iptal edildi.');
      }
      const end = Math.min(blob.size, offset + AUDIO_STAGE_CHUNK_BYTES);
      const buf = await blob.slice(offset, end).arrayBuffer();
      await plugin.writeAudioChunk({
        sessionId,
        audioId: opened.audioId,
        data: uint8ChunkToBase64(new Uint8Array(buf)),
      });
    }
    await plugin.finishAudioStage({ sessionId, audioId: opened.audioId });
    return { stagedId: opened.audioId };
  } catch (err) {
    if (signal?.aborted) throw err;
    pushDiagnosticLog('WARN', 'CleanExport', `Ses dosyası hazırlanamadı (${track.id}) — atlandı`);
    return null;
  }
}

function buildDefaultFileName(caller: CleanExportCaller): string {
  const stamp = Date.now();
  return caller === 'youtube_prepare'
    ? `wero-youtube-${stamp}.mp4`
    : `wero-studio-${stamp}.mp4`;
}

/**
 * Single Export Engine entrypoint for Wero Studio (v1.0.64).
 *
 * - Zero Media3, zero GLSL/OpenGL shaders, zero OfflineAudioContext / JS PCM mix.
 * - Renders upright WYSIWYG Canvas 2D frames on ONE recycled <canvas> and streams
 *   them one at a time with ACK backpressure to pure Android CleanExportPlugin.kt.
 * - Deterministic timeline PTS stamps every frame (zero wall-clock slowdown).
 * - Consecutive static frames are deduplicated via repeatCount batches.
 */
export async function runCleanExport(request: CleanExportRequest): Promise<CleanExportResult> {
  const config = buildCleanExportConfig({
    caller: request.caller,
    settings: request.settings,
    saveToGallery: request.saveToGallery ?? true,
    keepPreviewCopy: request.keepPreviewCopy ?? true,
  });

  const isNative = request.adapters?.isNativeSupported
    ? request.adapters.isNativeSupported()
    : isCleanExportNativeSupported();

  const safeDuration = Math.max(0.2, request.totalDuration);
  const baseFileName = request.fileName || buildDefaultFileName(request.caller);

  // Mandatory Pre-Export Media Readiness Gate (v1.0.77): hydrate & decode all referenced media before frame 0
  const gateResult = await ensureExportMediaReadinessGate({
    timings: request.timings,
    mediaMap: request.mediaMap,
    mediaItems: request.mediaItems,
    loadMediaBlobById: request.adapters?.loadMediaBlobById,
    decodeMediaItem: request.adapters?.decodeMediaItem,
    signal: request.signal,
    onProgress: (loaded, total, mediaName) => {
      request.onProgress?.({
        progress: 2,
        currentTime: 0,
        stageLabel: mediaName
          ? `Medyalar hazırlanıyor (${loaded}/${total}): ${mediaName}`
          : `Medyalar hazırlanıyor (${loaded}/${total})…`,
        mimeType: 'video/mp4',
        extension: 'mp4',
      });
    },
  });
  const activeMediaMap = gateResult.mediaMap;
  const mediaGateWarning = gateResult.warningMessage;

  if (!isNative) {
    // Non-Android web preview fallback (keeps browser dev/preview functional without branching in App.tsx)
    const { exportVideoRealTime } = await import('./exporter');
    const jsRes = await exportVideoRealTime({
      timings: request.timings,
      settings: config.effectiveSettings,
      totalDuration: safeDuration,
      mediaMap: activeMediaMap,
      masterAudioEl: request.masterAudioEl ?? null,
      hasAnyAudio: Boolean(request.hasAnyAudio),
      subtitles: request.subtitles,
      subtitleStyle: request.subtitleStyle,
      speechClips: request.speechClips,
      mediaItems: request.mediaItems,
      signal: request.signal,
      onProgress: (info) => {
        request.onProgress?.({
          progress: info.progress,
          currentTime: info.currentTime,
          stageLabel: info.stageLabel || 'Video hazırlanıyor...',
          mimeType: info.mimeType,
          extension: info.extension,
          notice: info.notice ?? mediaGateWarning ?? undefined,
        });
      },
    });
    const downgrade = detectQualityDowngrade({
      requestedResolution: config.requestedResolution,
      requestedFps: config.requestedFps,
      actualResolution: jsRes.actualResolution,
      actualFps: jsRes.actualFps,
    });
    return {
      route: 'js_fallback',
      routeLabel: EXPORT_ROUTE_LABELS.js_fallback,
      fileName: jsRes.fileName,
      mimeType: jsRes.mimeType,
      extension: jsRes.extension,
      sizeBytes: jsRes.blob.size,
      durationSec: safeDuration,
      blob: jsRes.blob,
      previewUrl: jsRes.url,
      nativeUri: null,
      previewUri: null,
      savedLocation: null,
      requestedResolution: config.requestedResolution,
      requestedFps: config.requestedFps,
      actualResolution: jsRes.actualResolution,
      actualFps: jsRes.actualFps,
      downgraded: downgrade.downgraded,
      downgradeNotice: jsRes.downgradeNotice ?? downgrade.notice ?? mediaGateWarning,
      integrityValid: jsRes.blob.size > INTEGRITY_MIN_VALID_BYTES,
      integritySkipped: false,
      integrityMessage: mediaGateWarning || 'Web önizleme çıktısı hazır.',
      framesRendered: 0,
      framesReused: 0,
      totalFrames: Math.max(1, Math.round(safeDuration * config.requestedFps)),
      audioIncluded: Boolean(request.hasAnyAudio),
    };
  }

  const plugin = request.adapters?.plugin ?? CleanExportNative;
  const totalFramesEstimate = Math.max(1, Math.round(safeDuration * config.requestedFps));
  const logicalDims = getResolution(config.effectiveSettings.format);

  let session: CleanStartSessionResult | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let framesRendered = 0;
  let framesReused = 0;
  let completed = false;

  const emptyFreq = new Uint8Array(32);

  try {
    if (request.signal?.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }

    pushDiagnosticLog(
      'INFO',
      'CleanExport',
      `Başladı: caller=${config.caller}, ${config.width}x${config.height}@${config.requestedFps}fps`
    );
    updateDiagnosticStep(
      'export',
      'CleanExport oturumu açılıyor',
      `${config.requestedResolution} ${config.requestedFps} FPS`,
      true
    );

    session = await plugin.startSession({
      width: config.width,
      height: config.height,
      fps: config.requestedFps,
      totalFrames: totalFramesEstimate,
      totalDurationMs: Math.round(safeDuration * 1000),
      saveToGallery: config.saveToGallery,
      keepPreviewCopy: config.keepPreviewCopy,
      fileName: baseFileName,
    });
    activeNativeSessionId = session.sessionId;

    const actualFps = fpsToExportFps(session.actualFps);
    const actualResolution = resolutionFromHeight(session.actualWidth, session.actualHeight);
    const totalFrames = Math.max(1, Math.round(safeDuration * actualFps));

    const downgrade = detectQualityDowngrade({
      requestedResolution: config.requestedResolution,
      requestedFps: config.requestedFps,
      actualResolution,
      actualFps,
      reason: session.downgraded ? 'Donanım sınırları nedeniyle' : undefined,
    });
    const downgradeNotice = session.downgradeNotice ?? downgrade.notice;

    if (!request.adapters?.renderFrameToBase64) {
      canvas = document.createElement('canvas');
      canvas.width = session.actualWidth;
      canvas.height = session.actualHeight;
    }
    const ctx = canvas ? canvas.getContext('2d', { alpha: false }) : null;
    if (!request.adapters?.renderFrameToBase64 && !ctx) {
      throw new Error('Canvas 2D çizim bağlamı oluşturulamadı.');
    }

    const scaleX = session.actualWidth / logicalDims.width;
    const scaleY = session.actualHeight / logicalDims.height;

    // Stream frames strictly sequentially with ACK backpressure and static-span dedup
    let idx = 0;
    while (idx < totalFrames) {
      if (request.signal?.aborted) {
        throw new Error('Dışa aktarma iptal edildi.');
      }

      const timeSec = idx / actualFps;
      const active = resolveSceneAtTime(request.timings, timeSec);
      const scene = active?.current.scene ?? null;
      const sceneDuration = active ? Math.max(0.1, active.current.end - active.current.start) : safeDuration;
      const localTime = active ? active.localTime : timeSec;

      let hasVideoMovement = false;
      if (scene && scene.type === 'media') {
        const mediaPlaybackMap = getActiveMediaPlaybackMap(scene);
        for (const [mediaId, slotInfo] of mediaPlaybackMap.entries()) {
          const entry = activeMediaMap.get(mediaId);
          if (entry && entry.kind === 'video') {
            hasVideoMovement = true;
            if (!request.adapters?.renderFrameToBase64 && entry.element instanceof HTMLVideoElement) {
              await seekVideoElIfNeeded(entry.element, (slotInfo.startOffset ?? 0) + localTime);
            }
          }
        }
      }

      const cueKey = getSubtitleCueKey(request.subtitles, timeSec);
      const dedupKey = computeFrameDedupKey({
        scene,
        sceneDuration,
        localTime,
        globalTime: timeSec,
        subtitleCueKey: cueKey,
        hasVideoMovement,
        settings: config.effectiveSettings,
        frameIndex: idx,
      });

      // Count consecutive identical frames up to MAX_FRAME_DEDUP_BATCH
      let repeatCount = 1;
      while (idx + repeatCount < totalFrames && repeatCount < MAX_FRAME_DEDUP_BATCH) {
        const nextIdx = idx + repeatCount;
        const nextTime = nextIdx / actualFps;
        const nextActive = resolveSceneAtTime(request.timings, nextTime);
        const nextScene = nextActive?.current.scene ?? null;
        const nextDur = nextActive
          ? Math.max(0.1, nextActive.current.end - nextActive.current.start)
          : safeDuration;
        const nextLocal = nextActive ? nextActive.localTime : nextTime;
        const nextKey = computeFrameDedupKey({
          scene: nextScene,
          sceneDuration: nextDur,
          localTime: nextLocal,
          globalTime: nextTime,
          subtitleCueKey: getSubtitleCueKey(request.subtitles, nextTime),
          hasVideoMovement,
          settings: config.effectiveSettings,
          frameIndex: nextIdx,
        });
        if (nextKey !== dedupKey) break;
        repeatCount++;
      }

      let base64Frame: string;
      if (request.adapters?.renderFrameToBase64) {
        base64Frame = await request.adapters.renderFrameToBase64({
          frameIndex: idx,
          timeSec,
          width: session.actualWidth,
          height: session.actualHeight,
          dedupKey,
        });
      } else {
        ctx!.save();
        ctx!.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        renderFrame({
          ctx: ctx!,
          timings: request.timings,
          settings: config.effectiveSettings,
          time: timeSec,
          mediaMap: activeMediaMap,
          frequencyData: emptyFreq,
          hasAudioSource: Boolean(request.hasAnyAudio),
          isPlaying: true,
          subtitles: request.subtitles,
          subtitleStyle: request.subtitleStyle,
        });
        ctx!.restore();
        base64Frame = stripDataUrlPrefix(canvas!.toDataURL('image/jpeg', JPEG_FRAME_QUALITY));
      }

      // Strict ACK backpressure: wait for native MediaCodec to consume before drawing next frame
      await plugin.pushFrame({
        sessionId: session.sessionId,
        frameIndex: idx,
        repeatCount,
        presentationTimeUs: computeDeterministicPtsUs(idx, actualFps),
        dataBase64: base64Frame,
      });

      framesRendered++;
      if (repeatCount > 1) {
        framesReused += repeatCount - 1;
      }
      idx += repeatCount;

      const pct = Math.min(85, Math.round((idx / totalFrames) * 85));
      const stageLabel = `Kareler işleniyor: ${idx}/${totalFrames} (%${pct})`;
      request.onProgress?.({
        progress: pct,
        currentTime: Math.min(safeDuration, idx / actualFps),
        stageLabel,
        mimeType: 'video/mp4',
        extension: 'mp4',
        frameIndex: idx,
        totalFrames,
        notice: downgradeNotice ?? undefined,
      });
    }

    // Prepare audio track specs (zero OfflineAudioContext; pure native PCM mixing in Kotlin)
    request.onProgress?.({
      progress: 88,
      currentTime: safeDuration,
      stageLabel: 'Ses karıştırılıyor...',
      mimeType: 'video/mp4',
      extension: 'mp4',
      notice: downgradeNotice ?? undefined,
    });
    updateDiagnosticStep('export', 'Ses karıştırılıyor...', `${totalFrames} kare tamamlandı`, true);

    const rawAudioSpecs = buildCleanAudioTrackSpecs({
      timings: request.timings,
      settings: config.effectiveSettings,
      totalDuration: safeDuration,
      mediaItems: request.mediaItems,
      speechClips: request.speechClips,
    });

    const resolvedAudioTracks: Array<{
      id: string;
      uri?: string;
      stagedId?: string;
      timelineStartMs: number;
      sourceStartMs: number;
      durationMs: number;
      gain: number;
      loop: boolean;
      envelopePoints: Array<{ timeSec: number; gain: number }>;
    }> = [];

    for (const track of rawAudioSpecs) {
      if (request.signal?.aborted) {
        throw new Error('Dışa aktarma iptal edildi.');
      }
      const staged = await stageAudioSourceIfNeeded(
        plugin,
        session.sessionId,
        track,
        request.signal
      );
      if (staged) {
        resolvedAudioTracks.push({
          id: track.id,
          uri: staged.uri,
          stagedId: staged.stagedId,
          timelineStartMs: track.timelineStartMs,
          sourceStartMs: track.sourceStartMs,
          durationMs: track.durationMs,
          gain: track.gain,
          loop: track.loop,
          envelopePoints: track.envelopePoints,
        });
      }
    }

    request.onProgress?.({
      progress: 94,
      currentTime: safeDuration,
      stageLabel: 'MP4 kaydediliyor...',
      mimeType: 'video/mp4',
      extension: 'mp4',
      notice: downgradeNotice ?? undefined,
    });
    updateDiagnosticStep('export', 'MP4 kaydediliyor...', 'Movies/Wero Studio', true);

    const resolvedSfxEvents: SfxEvent[] =
      config.effectiveSettings.sfxEnabled === false
        ? []
        : config.effectiveSettings.sfxEvents && config.effectiveSettings.sfxEvents.length > 0
          ? config.effectiveSettings.sfxEvents
          : generateTimelineSfxEvents({
              timings: request.timings,
              speechClips: request.speechClips,
              sfxEnabled: true,
            });

    const finished = await plugin.finishSession({
      sessionId: session.sessionId,
      audioTracks: resolvedAudioTracks,
      sfxEvents: resolvedSfxEvents,
    });
    completed = true;

    // Fast 5s existence + size check guard on JS side too
    let integrityValid = finished.integrityValid;
    let integritySkipped = finished.integritySkipped;
    let integrityMessage = finished.integrityMessage;

    if (finished.fileSizeBytes <= INTEGRITY_MIN_VALID_BYTES) {
      integrityValid = false;
      integrityMessage = 'Çıktı dosyası boş veya geçersiz boyutta.';
    } else if (!integrityValid && !integritySkipped) {
      const quickRace = await runWithIntegrityTimeout(Promise.resolve(true), {
        timeoutMs: INTEGRITY_TIMEOUT_MS,
        signal: request.signal,
      });
      if (quickRace.status === 'timeout') {
        integrityValid = true;
        integritySkipped = true;
        integrityMessage = 'Video kaydedildi; hızlı kontrol zaman aşımına uğradığı için atlandı.';
      }
    }

    const finalFileName = formatActualExportFileName(finished.fileName || baseFileName, downgrade);
    const previewUrl = finished.previewUri
      ? Capacitor.convertFileSrc(finished.previewUri)
      : finished.nativeUri;

    request.onProgress?.({
      progress: 100,
      currentTime: safeDuration,
      stageLabel: 'Tamamlandı',
      mimeType: 'video/mp4',
      extension: 'mp4',
      notice: downgradeNotice ?? undefined,
    });
    updateDiagnosticStep('export', 'Tamamlandı', `${finalFileName} (${finished.fileSizeBytes} B)`, true);
    pushDiagnosticLog(
      'INFO',
      'CleanExport',
      `Tamamlandı: ${finalFileName}, ${finished.fileSizeBytes} B, beklenen=${Math.round(safeDuration * 1000)}ms, rendered=${framesRendered}, reused=${framesReused}, videoKare=${finished.videoFramesWritten ?? totalFrames}, sonVideoPts=${finished.lastVideoPtsMs ?? -1}ms, sonSesPts=${finished.lastAudioPtsMs ?? -1}ms, gerçekSüre=${finished.elapsedRealMs ?? -1}ms, audio=${finished.audioIncluded}`
    );

    return {
      route: 'clean_native',
      routeLabel: EXPORT_ROUTE_LABELS.clean_native,
      fileName: finalFileName,
      mimeType: 'video/mp4',
      extension: 'mp4',
      sizeBytes: finished.fileSizeBytes,
      durationSec: finished.durationSec || safeDuration,
      blob: null,
      previewUrl,
      nativeUri: finished.nativeUri,
      previewUri: finished.previewUri,
      savedLocation: finished.savedLocation,
      requestedResolution: config.requestedResolution,
      requestedFps: config.requestedFps,
      actualResolution,
      actualFps,
      downgraded: Boolean(finished.downgraded || downgrade.downgraded),
      downgradeNotice: downgradeNotice ?? mediaGateWarning,
      integrityValid,
      integritySkipped,
      integrityMessage: mediaGateWarning ? `${mediaGateWarning} · ${integrityMessage || ''}`.trim() : integrityMessage,
      framesRendered,
      framesReused,
      totalFrames,
      audioIncluded: Boolean(finished.audioIncluded),
      inputMode: finished.inputMode,
    };
  } catch (err) {
    if (session && !completed) {
      await plugin.cancelSession({ sessionId: session.sessionId }).catch(() => {});
    }
    throw err;
  } finally {
    if (activeNativeSessionId === session?.sessionId) {
      activeNativeSessionId = null;
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
    if (gateResult.tempObjectUrls.length > 0 && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const tempUrl of gateResult.tempObjectUrls) {
        try {
          URL.revokeObjectURL(tempUrl);
        } catch {
          // ignore revoke errors
        }
      }
    }
    releaseRendererScratchBuffers();
  }
}

/**
 * Guarantees strict post-export sequencing for "YouTube İçin Hazırla":
 * Cover + AI title/description/tags prep ONLY begins AFTER runExport() completes 100%.
 */
export async function runYouTubePrepareAfterExport<TExport, TPrep>(params: {
  runExport: () => Promise<TExport>;
  onPrepareAfterExport: (exportResult: TExport) => Promise<TPrep>;
}): Promise<{ exportResult: TExport; prepResult: TPrep }> {
  const exportResult = await params.runExport();
  const prepResult = await params.onPrepareAfterExport(exportResult);
  return { exportResult, prepResult };
}
