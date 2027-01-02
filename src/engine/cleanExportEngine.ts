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
import {
  CapturedVideoOverlayLayout,
  releaseRendererScratchBuffers,
  renderFrame,
} from './renderer';
import { resolveSceneAtTime } from './timeline';
import { isDirectAndroidUri } from './nativeExport';
import { pushDiagnosticLog, updateDiagnosticStep } from '../diagnostics/crashLogger';

export type CleanExportCaller = 'manual_export' | 'youtube_prepare' | 'batch_queue';

export interface CleanExportProfile {
  resolution: ExportResolution;
  fps: ExportFps;
}

export const DEFAULT_CLEAN_EXPORT_PROFILE: CleanExportProfile = {
  resolution: '720p',
  fps: 24,
};

export const SUPPORTED_CLEAN_EXPORT_PROFILES: readonly CleanExportProfile[] = [
  { resolution: '720p', fps: 24 },
  { resolution: '720p', fps: 30 },
  { resolution: '1080p', fps: 30 },
  { resolution: '1080p', fps: 60 },
];

export const CLEAN_EXPORT_SCENES_PER_CHUNK = 12;
export const MAX_FRAME_DEDUP_BATCH = 60;
export const MAX_NATIVE_VIDEO_SPAN_BATCH = 60;
const AUDIO_STAGE_CHUNK_BYTES = 256 * 1024;
const VIDEO_STAGE_CHUNK_BYTES = 512 * 1024;
export const JPEG_FRAME_QUALITY = 0.83;
const MAX_STATIC_FRAME_CACHE_ENTRIES = 2;
const MAX_NATIVE_STAGED_VIDEOS = 3;
const PERF_LOG_INTERVAL_FRAMES = 100;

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
  actualBitrate?: number;
  inputMode: 'surface' | 'bytebuffer' | string;
  videoEncoderName: string;
  isHardware?: boolean;
  downgraded: boolean;
  downgradeTag: string;
  downgradeNotice: string | null;
  usedSoftwareFallback?: boolean;
}

export interface CleanStartChunkResult {
  chunkIndex: number;
  videoEncoderName: string;
  isHardware?: boolean;
  inputMode: string;
  usedSoftwareFallback?: boolean;
}

export interface CleanFinishChunkResult {
  chunkIndex: number;
  fileSizeBytes: number;
  framesWritten: number;
  lastPtsUs: number;
}

export interface CleanPushFrameResult {
  accepted: boolean;
  frameIndex: number;
  repeatCount: number;
  framesWritten: number;
  inputMode: string;
  cacheHit?: boolean;
  nativeDecodeMs?: number;
  muxEncodeMs?: number;
}

export interface CleanPushNativeVideoSpanResult {
  accepted: boolean;
  fallbackToCanvas?: boolean;
  framesProcessed?: number;
  framesWritten?: number;
  inputMode?: string;
  lastPtsUs?: number;
  nativeDecodeMs?: number;
  muxEncodeMs?: number;
  reason?: string;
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
    segmentedMode?: boolean;
    fileName: string;
  }): Promise<CleanStartSessionResult>;
  startChunk?(options: {
    sessionId: string;
    chunkIndex: number;
    startFrameIndex: number;
    endFrameIndex: number;
  }): Promise<CleanStartChunkResult>;
  finishChunk?(options: {
    sessionId: string;
    chunkIndex: number;
  }): Promise<CleanFinishChunkResult>;
  pushFrame(options: {
    sessionId: string;
    frameIndex: number;
    repeatCount: number;
    presentationTimeUs: number;
    dataBase64: string;
    staticCacheKey?: string;
    useCachedFrame?: boolean;
  }): Promise<CleanPushFrameResult>;
  openVideoStage?(options: {
    sessionId: string;
    mediaId: string;
  }): Promise<{ mediaId: string; alreadyStaged?: boolean; path?: string }>;
  writeVideoChunk?(options: {
    sessionId: string;
    mediaId: string;
    data: string;
  }): Promise<{ bytesWritten: number }>;
  finishVideoStage?(options: {
    sessionId: string;
    mediaId: string;
  }): Promise<{ mediaId: string; path: string }>;
  pushNativeVideoSpan?(options: {
    sessionId: string;
    mediaId: string;
    uri?: string;
    startFrameIndex: number;
    frames: Array<{ sourceTimeMs: number; videoAlpha?: number }>;
    slot: {
      x: number;
      y: number;
      w: number;
      h: number;
      fit: 'contain' | 'cover';
      focalX: number;
      focalY: number;
      radius: number;
      bgColor: string;
    };
    overlayCacheKey?: string;
    overlayDataBase64?: string;
  }): Promise<CleanPushNativeVideoSpanResult>;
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
  routeLabel?: string;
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
  > &
    Partial<
      Pick<
        CleanExportPluginInterface,
        | 'getCapabilities'
        | 'startChunk'
        | 'finishChunk'
        | 'openVideoStage'
        | 'writeVideoChunk'
        | 'finishVideoStage'
        | 'pushNativeVideoSpan'
      >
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
  media3Plugin?: import('./media3ExportBridge').Media3ExportPluginInterface;
  preferMedia3?: boolean;
  renderStaticScenePng?: (
    scenePlan: import('./media3ExportBridge').PlannedMedia3Scene,
    width: number,
    height: number
  ) => string;
  renderTemplateFrameToJpegBase64?: (
    scenePlan: import('./media3ExportBridge').PlannedMedia3Scene,
    localTimeSec: number,
    width: number,
    height: number
  ) => string;
}

export interface MediaReadinessGateResult {
  mediaMap: Map<string, MediaAssetEntry>;
  referencedIds: string[];
  hydratedIds: string[];
  alreadyReadyIds: string[];
  lazyVideoIds: string[];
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
  lazyVideos?: boolean;
  signal?: AbortSignal;
}): Promise<MediaReadinessGateResult> {
  const exportMediaMap = new Map<string, MediaAssetEntry>(params.mediaMap);
  const referencedIds = collectReferencedSceneMediaIds(params.timings);
  const alreadyReadyIds: string[] = [];
  const hydratedIds: string[] = [];
  const lazyVideoIds: string[] = [];
  const failedIds: string[] = [];
  const failedNames: string[] = [];
  const tempObjectUrls: string[] = [];
  const lazyVideos = Boolean(params.lazyVideos);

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
    const isVideoRef = item?.kind === 'video' || existing?.kind === 'video';

    // Paket A (Lazy-Open): Do NOT open 27-32 <video> hardware decoders upfront before export!
    if (lazyVideos && isVideoRef) {
      const hasReadyElement = isMediaAssetEntryDecoded(existing);
      const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
      if (hasReadyElement || hasUrl || params.loadMediaBlobById) {
        lazyVideoIds.push(mediaId);
        if (hasReadyElement) {
          alreadyReadyIds.push(mediaId);
        }
        continue;
      }
      failedIds.push(mediaId);
      failedNames.push(item?.name || mediaId);
      pushDiagnosticLog(
        'WARN',
        'CleanExport',
        `Video kaynağı eksik veya adresi boş: ${item?.name || mediaId} (${mediaId})`
      );
      continue;
    }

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

  if (hydratedIds.length > 0 || failedIds.length > 0 || lazyVideoIds.length > 0) {
    pushDiagnosticLog(
      failedIds.length > 0 ? 'WARN' : 'INFO',
      'CleanExport',
      `Pre-Export Media Readiness Gate: ${alreadyReadyIds.length} hazır, ${hydratedIds.length} hidrate edildi, ${lazyVideoIds.length} video lazy-open, ${failedIds.length} başarısız.`
    );
  }

  return {
    mediaMap: exportMediaMap,
    referencedIds,
    hydratedIds,
    alreadyReadyIds,
    lazyVideoIds,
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
    return {
      resolution: '720p',
      fps: rawFps <= 26 ? 24 : 30,
    };
  }
  // Preserve explicit higher resolution when user intentionally picks it
  return {
    resolution: '1080p',
    fps: rawFps >= 55 ? 60 : rawFps <= 26 ? 24 : 30,
  };
}

export interface CleanExportChunkRange {
  chunkIndex: number;
  startFrameIndex: number;
  endFrameIndex: number; // exclusive
  sceneStartIndex: number;
  sceneEndIndex: number; // exclusive
  timings: SceneTiming[];
}

/**
 * Splits a project's timeline into contiguous 10-15 scene chunks (default 12)
 * covering every frame `[0, totalFrames)` with zero gaps and zero overlaps.
 */
export function partitionTimingsIntoChunks(
  timings: SceneTiming[],
  totalFrames: number,
  fps: number,
  scenesPerChunk: number = CLEAN_EXPORT_SCENES_PER_CHUNK
): CleanExportChunkRange[] {
  const safeTotalFrames = Math.max(1, Math.floor(totalFrames));
  const safeFps = Math.max(1, fps);
  const safePerChunk = Math.max(1, Math.min(15, Math.floor(scenesPerChunk)));

  if (!timings || timings.length === 0) {
    return [
      {
        chunkIndex: 0,
        startFrameIndex: 0,
        endFrameIndex: safeTotalFrames,
        sceneStartIndex: 0,
        sceneEndIndex: 0,
        timings: [],
      },
    ];
  }

  const chunks: CleanExportChunkRange[] = [];
  let cursorFrame = 0;

  for (let startIdx = 0; startIdx < timings.length; startIdx += safePerChunk) {
    const endIdx = Math.min(timings.length, startIdx + safePerChunk);
    const slice = timings.slice(startIdx, endIdx);
    const isLast = endIdx >= timings.length;
    const endSec = slice[slice.length - 1]?.end ?? 0;
    const computedEndFrame = isLast
      ? safeTotalFrames
      : Math.min(safeTotalFrames, Math.max(cursorFrame + 1, Math.round(endSec * safeFps)));

    chunks.push({
      chunkIndex: chunks.length,
      startFrameIndex: cursorFrame,
      endFrameIndex: computedEndFrame,
      sceneStartIndex: startIdx,
      sceneEndIndex: endIdx,
      timings: slice,
    });
    cursorFrame = computedEndFrame;
    if (cursorFrame >= safeTotalFrames) break;
  }

  if (chunks.length > 0 && chunks[chunks.length - 1].endFrameIndex < safeTotalFrames) {
    chunks[chunks.length - 1].endFrameIndex = safeTotalFrames;
  }

  return chunks;
}

/**
 * Returns true when a scene's hold span is completely static and safe to draw once
 * and cache (title:*, list:*, cards:*, and still-photo media scenes).
 */
export function isStaticCacheableScene(
  scene: Scene | null,
  mediaMap: Map<string, MediaAssetEntry>,
  mediaById?: Map<string, MediaItem>
): boolean {
  if (!scene) return true;
  if (scene.type === 'title' || scene.type === 'list' || scene.type === 'cards') {
    return true;
  }
  if (scene.type === 'media') {
    const slots = getActiveMediaPlaybackMap(scene);
    for (const mediaId of slots.keys()) {
      const item = mediaById?.get(mediaId);
      const entry = mediaMap.get(mediaId);
      if (item?.kind === 'video' || entry?.kind === 'video') {
        return false;
      }
    }
    return true;
  }
  return false;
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
    ratio < 0.25 ||
    ratio > 0.85 ||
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

function releaseVideoElementDecoder(el: HTMLVideoElement | null | undefined): void {
  if (!el) return;
  try {
    el.pause();
  } catch {
    // ignore
  }
  try {
    if (typeof el.removeAttribute === 'function') {
      el.removeAttribute('src');
    } else {
      el.src = '';
    }
  } catch {
    // ignore
  }
  try {
    if (typeof el.load === 'function') {
      el.load();
    }
  } catch {
    // ignore
  }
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

async function stageVideoSourceForNativeDecode(args: {
  plugin: NonNullable<CleanExportTestAdapters['plugin']>;
  sessionId: string;
  mediaId: string;
  mediaItem?: MediaItem;
  loadMediaBlobById?: CleanExportTestAdapters['loadMediaBlobById'];
  signal?: AbortSignal;
}): Promise<{ uri?: string; stagedId?: string } | null> {
  const { plugin, sessionId, mediaId, mediaItem, loadMediaBlobById, signal } = args;
  const srcUrl = mediaItem?.url;
  if (srcUrl && isDirectAndroidUri(srcUrl)) {
    return { uri: srcUrl };
  }
  if (!plugin.openVideoStage || !plugin.writeVideoChunk || !plugin.finishVideoStage) {
    return null;
  }
  try {
    let blob: Blob | null = null;
    if (srcUrl) {
      const resp = await fetch(srcUrl, { signal }).catch(() => null);
      if (resp?.ok) {
        blob = await resp.blob();
      }
    }
    if ((!blob || blob.size <= 0) && loadMediaBlobById) {
      const stored = await loadMediaBlobById(mediaId).catch(() => null);
      if (stored?.blob && stored.blob.size > 0) {
        blob = stored.blob;
      }
    }
    if (!blob || blob.size <= 0) return null;

    const opened = await plugin.openVideoStage({ sessionId, mediaId });
    if (!opened.alreadyStaged) {
      for (let offset = 0; offset < blob.size; offset += VIDEO_STAGE_CHUNK_BYTES) {
        if (signal?.aborted) {
          throw new Error('Dışa aktarma iptal edildi.');
        }
        const end = Math.min(blob.size, offset + VIDEO_STAGE_CHUNK_BYTES);
        const buf = await blob.slice(offset, end).arrayBuffer();
        await plugin.writeVideoChunk({
          sessionId,
          mediaId: opened.mediaId,
          data: uint8ChunkToBase64(new Uint8Array(buf)),
        });
      }
      await plugin.finishVideoStage({ sessionId, mediaId: opened.mediaId });
    }
    return { stagedId: opened.mediaId };
  } catch (err) {
    if (signal?.aborted) throw err;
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

  // Pre-Export Media Readiness Gate (Paket A: lazyVideos=true so zero video decoders are held open upfront!)
  const gateResult = await ensureExportMediaReadinessGate({
    timings: request.timings,
    mediaMap: request.mediaMap,
    mediaItems: request.mediaItems,
    loadMediaBlobById: request.adapters?.loadMediaBlobById,
    decodeMediaItem: request.adapters?.decodeMediaItem,
    lazyVideos: true,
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
  const activeMediaMap = new Map<string, MediaAssetEntry>(gateResult.mediaMap);
  const mediaGateWarning = gateResult.warningMessage;
  const mediaById = new Map<string, MediaItem>();
  for (const item of request.mediaItems ?? []) {
    if (item?.id) mediaById.set(item.id, item);
  }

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

  const shouldTryMedia3 =
    request.adapters?.preferMedia3 === true ||
    Boolean(request.adapters?.media3Plugin) ||
    !request.adapters?.plugin;

  if (shouldTryMedia3) {
    try {
      const { tryRunMedia3Export } = await import('./media3ExportBridge');
      const media3Outcome = await tryRunMedia3Export({
        pluginOverride: request.adapters?.media3Plugin,
        cleanPluginOverride:
          request.adapters?.plugin ?? (!request.adapters?.media3Plugin ? CleanExportNative : undefined),
        config,
        timings: request.timings,
        totalDuration: safeDuration,
        baseFileName,
        activeMediaMap,
        mediaItems: request.mediaItems,
        speechClips: request.speechClips,
        subtitles: request.subtitles,
        subtitleStyle: request.subtitleStyle,
        hasAnyAudio: Boolean(request.hasAnyAudio),
        mediaGateWarning,
        signal: request.signal,
        loadMediaBlobById: request.adapters?.loadMediaBlobById,
        onProgress: request.onProgress,
        renderStaticScenePng: request.adapters?.renderStaticScenePng,
        renderTemplateFrameToJpegBase64: request.adapters?.renderTemplateFrameToJpegBase64,
      });
      if (media3Outcome.ok && media3Outcome.result) {
        if (gateResult.tempObjectUrls.length > 0 && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          for (const tempUrl of gateResult.tempObjectUrls) {
            try {
              URL.revokeObjectURL(tempUrl);
            } catch {
              // ignore revoke errors
            }
          }
        }
        return media3Outcome.result;
      } else if (media3Outcome.cancelled) {
        throw new Error(media3Outcome.reason || 'Dışa aktarma iptal edildi.');
      } else {
        pushDiagnosticLog(
          'WARN',
          'Media3Export',
          `Media3 kullanılamadı / hata verdi, CleanExport fallback devreye alınıyor: ${media3Outcome.reason}`
        );
        request.onProgress?.({
          progress: 3,
          currentTime: 0,
          stageLabel: 'Güvenli CleanExport motoruna geçiliyor...',
          mimeType: 'video/mp4',
          extension: 'mp4',
          notice: 'Media3 GPU motoru yerine güvenli CleanExport kullanılıyor.',
          routeLabel: EXPORT_ROUTE_LABELS.clean_native,
        });
      }
    } catch (media3Err) {
      if (request.signal?.aborted) {
        throw media3Err;
      }
      const msg = media3Err instanceof Error ? media3Err.message : String(media3Err);
      pushDiagnosticLog(
        'WARN',
        'Media3Export',
        `Media3 başlatma istisnası, CleanExport fallback devreye alınıyor: ${msg}`
      );
    }
  }

  const plugin = request.adapters?.plugin ?? CleanExportNative;
  const useSegmentedChunks =
    typeof plugin.startChunk === 'function' && typeof plugin.finishChunk === 'function';
  const totalFramesEstimate = Math.max(1, Math.round(safeDuration * config.requestedFps));
  const logicalDims = getResolution(config.effectiveSettings.format);

  let session: CleanStartSessionResult | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let overlayCanvas: HTMLCanvasElement | null = null;
  let framesRendered = 0;
  let framesReused = 0;
  let completed = false;

  // Single active video decoder tracker (lazy-open on active scene, immediate release on switch/chunk/finally)
  let activeVideoId: string | null = null;
  let activeVideoEntry: MediaAssetEntry | null = null;
  let activeVideoTempUrl: string | null = null;
  let activeVideoOwnedByExport = false;

  // Strip pre-opened video elements from export render map so at most 1 video decoder is active during export
  const renderMediaMap = new Map<string, MediaAssetEntry>();
  for (const [id, entry] of activeMediaMap.entries()) {
    if (entry.kind !== 'video') {
      renderMediaMap.set(id, entry);
    }
  }

  const releaseActiveVideoDecoder = () => {
    if (activeVideoId) {
      renderMediaMap.delete(activeVideoId);
    }
    if (activeVideoOwnedByExport && activeVideoEntry) {
      const el = activeVideoEntry.element as HTMLVideoElement | undefined;
      releaseVideoElementDecoder(el);
    }
    if (activeVideoTempUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(activeVideoTempUrl);
      } catch {
        // ignore revoke errors
      }
    }
    activeVideoId = null;
    activeVideoEntry = null;
    activeVideoTempUrl = null;
    activeVideoOwnedByExport = false;
  };

  const ensureActiveVideoDecoder = async (mediaId: string): Promise<MediaAssetEntry | null> => {
    if (activeVideoId === mediaId && activeVideoEntry) {
      return activeVideoEntry;
    }
    // Always close the previous scene's decoder BEFORE opening a new one (max 1 active video decoder)
    releaseActiveVideoDecoder();

    const item = mediaById.get(mediaId);
    const decodeFn =
      request.adapters?.decodeMediaItem ??
      ((it: MediaItem, url: string) => decodeVisualElementSequential(it, url, 6000));

    let entry: MediaAssetEntry | null = null;
    let tempUrl: string | null = null;
    let ownedByExport = false;

    // Prefer lazy decode via item URL / blob storage so editor elements aren't left hanging
    if (item?.url) {
      try {
        entry = await decodeFn(item, item.url);
        if (entry) ownedByExport = true;
      } catch {
        entry = null;
      }
    }
    if (!entry && request.adapters?.loadMediaBlobById) {
      try {
        const stored = await request.adapters.loadMediaBlobById(mediaId);
        if (stored?.blob && stored.blob.size > 0 && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          tempUrl = URL.createObjectURL(stored.blob);
          const restoredItem: MediaItem = item
            ? { ...item, url: tempUrl }
            : {
                id: mediaId,
                name: mediaId,
                kind: 'video',
                mimeType: stored.mimeType || stored.blob.type || 'video/mp4',
                url: tempUrl,
                size: stored.blob.size,
              };
          entry = await decodeFn(restoredItem, tempUrl);
          if (entry) ownedByExport = true;
        }
      } catch {
        entry = null;
      }
    }
    if (!entry) {
      const existing = activeMediaMap.get(mediaId);
      if (existing && existing.kind === 'video' && isMediaAssetEntryDecoded(existing)) {
        entry = existing;
        ownedByExport = false;
      }
    }

    if (entry) {
      activeVideoId = mediaId;
      activeVideoEntry = entry;
      activeVideoTempUrl = tempUrl;
      activeVideoOwnedByExport = ownedByExport;
      renderMediaMap.set(mediaId, entry);
      return entry;
    }

    if (tempUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(tempUrl);
      } catch {
        // ignore
      }
    }
    return null;
  };

  // Bounded static encoded frame cache (max 2 entries, cleared on scene/chunk change & finally)
  const staticFrameCache = new Map<string, string>();
  const nativeCachedKeys = new Set<string>();
  let lastCachedSceneId: string | null = null;
  const emptyFreq = new Uint8Array(32);

  // Native sequential video decoder fast-path state
  const nativeVideoFastPathSupported =
    typeof plugin.pushNativeVideoSpan === 'function' &&
    typeof plugin.openVideoStage === 'function' &&
    typeof plugin.writeVideoChunk === 'function' &&
    typeof plugin.finishVideoStage === 'function' &&
    !request.adapters?.renderFrameToBase64;
  const stagedVideoCache = new Map<string, { uri?: string; stagedId?: string }>();
  const nativeVideoUnsupportedIds = new Set<string>();
  let lastNativeOverlaySentKey = '';

  const resolveOrStageNativeVideo = async (mediaId: string) => {
    if (nativeVideoUnsupportedIds.has(mediaId)) return null;
    const cached = stagedVideoCache.get(mediaId);
    if (cached) {
      // Refresh LRU insertion order
      stagedVideoCache.delete(mediaId);
      stagedVideoCache.set(mediaId, cached);
      return cached;
    }
    const staged = await stageVideoSourceForNativeDecode({
      plugin,
      sessionId: session!.sessionId,
      mediaId,
      mediaItem: mediaById.get(mediaId),
      loadMediaBlobById: request.adapters?.loadMediaBlobById,
      signal: request.signal,
    });
    if (!staged) {
      nativeVideoUnsupportedIds.add(mediaId);
      return null;
    }
    if (staged.stagedId && stagedVideoCache.size >= MAX_NATIVE_STAGED_VIDEOS) {
      // Evict oldest file-staged key to match Kotlin's bounded 3-file LRU
      for (const [k, v] of stagedVideoCache.entries()) {
        if (v.stagedId) {
          stagedVideoCache.delete(k);
          break;
        }
      }
    }
    stagedVideoCache.set(mediaId, staged);
    return staged;
  };

  // Per-frame profiling metrics window (logged every 100 frames)
  const nowPerf = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  let perfWindowStartMs = nowPerf();
  let perfWindowFrames = 0;
  let perfWindowDrawMs = 0;
  let perfWindowBridgeMs = 0;
  let perfWindowNativeDecodeMs = 0;
  let perfWindowMuxEncodeMs = 0;

  const recordJsPerfWindow = (args: {
    frames: number;
    drawMs: number;
    bridgeMs: number;
    nativeDecodeMs?: number;
    muxEncodeMs?: number;
    currentFrameIdx: number;
    totalFramesCount: number;
  }) => {
    perfWindowFrames += args.frames;
    perfWindowDrawMs += args.drawMs;
    perfWindowBridgeMs += args.bridgeMs;
    perfWindowNativeDecodeMs += args.nativeDecodeMs ?? 0;
    perfWindowMuxEncodeMs += args.muxEncodeMs ?? 0;
    if (perfWindowFrames >= PERF_LOG_INTERVAL_FRAMES) {
      const wallMs = Math.max(1, nowPerf() - perfWindowStartMs);
      const avgDrawMs = perfWindowDrawMs / perfWindowFrames;
      const avgBridgeMs = perfWindowBridgeMs / perfWindowFrames;
      const avgDecodeMs = perfWindowNativeDecodeMs / perfWindowFrames;
      const avgMuxMs = perfWindowMuxEncodeMs / perfWindowFrames;
      const effectiveFps = (perfWindowFrames * 1000) / wallMs;
      pushDiagnosticLog(
        'INFO',
        'CleanExportPerf',
        `kare=${args.currentFrameIdx}/${args.totalFramesCount} | drawMs=${avgDrawMs.toFixed(2)} | encodeBridgeMs=${avgBridgeMs.toFixed(2)} | nativeDecodeMs=${avgDecodeMs.toFixed(2)} | muxEncodeMs=${avgMuxMs.toFixed(2)} | effectiveFps=${effectiveFps.toFixed(2)}`
      );
      perfWindowStartMs = nowPerf();
      perfWindowFrames = 0;
      perfWindowDrawMs = 0;
      perfWindowBridgeMs = 0;
      perfWindowNativeDecodeMs = 0;
      perfWindowMuxEncodeMs = 0;
    }
  };

  try {
    if (request.signal?.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }

    pushDiagnosticLog(
      'INFO',
      'CleanExport',
      `Başladı: caller=${config.caller}, ${config.width}x${config.height}@${config.requestedFps}fps, segmented=${useSegmentedChunks}`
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
      segmentedMode: useSegmentedChunks,
      fileName: baseFileName,
    });
    activeNativeSessionId = session.sessionId;

    const sessionIsHardware =
      typeof session.isHardware === 'boolean'
        ? session.isHardware
        : !session.usedSoftwareFallback;
    pushDiagnosticLog(
      'INFO',
      'CleanExport',
      `Encoder seçildi | encoderName=${session.videoEncoderName || 'unknown'} | isHardware=${sessionIsHardware} | ${session.actualWidth}x${session.actualHeight}@${session.actualFps}fps | bitrate=${session.actualBitrate ?? 0} | inputMode=${session.inputMode}`
    );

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
      if (nativeVideoFastPathSupported) {
        overlayCanvas = document.createElement('canvas');
        overlayCanvas.width = session.actualWidth;
        overlayCanvas.height = session.actualHeight;
      }
    }
    const ctx = canvas ? canvas.getContext('2d', { alpha: false }) : null;
    const overlayCtx = overlayCanvas ? overlayCanvas.getContext('2d', { alpha: true }) : null;
    if (!request.adapters?.renderFrameToBase64 && !ctx) {
      throw new Error('Canvas 2D çizim bağlamı oluşturulamadı.');
    }

    const scaleX = session.actualWidth / logicalDims.width;
    const scaleY = session.actualHeight / logicalDims.height;

    const chunks: CleanExportChunkRange[] = useSegmentedChunks
      ? partitionTimingsIntoChunks(request.timings, totalFrames, actualFps, CLEAN_EXPORT_SCENES_PER_CHUNK)
      : [
          {
            chunkIndex: 0,
            startFrameIndex: 0,
            endFrameIndex: totalFrames,
            sceneStartIndex: 0,
            sceneEndIndex: request.timings.length,
            timings: request.timings,
          },
        ];

    for (const chunk of chunks) {
      if (request.signal?.aborted) {
        throw new Error('Dışa aktarma iptal edildi.');
      }

      if (useSegmentedChunks) {
        await plugin.startChunk!({
          sessionId: session.sessionId,
          chunkIndex: chunk.chunkIndex,
          startFrameIndex: chunk.startFrameIndex,
          endFrameIndex: chunk.endFrameIndex,
        });
        // Native side clears cachedStaticBitmap & cachedOverlayBitmap between chunks
        nativeCachedKeys.clear();
        staticFrameCache.clear();
        lastCachedSceneId = null;
        lastNativeOverlaySentKey = '';
      }

      let idx = chunk.startFrameIndex;
      while (idx < chunk.endFrameIndex) {
        if (request.signal?.aborted) {
          throw new Error('Dışa aktarma iptal edildi.');
        }

        const timeSec = idx / actualFps;
        const active = resolveSceneAtTime(request.timings, timeSec);
        const scene = active?.current.scene ?? null;
        const sceneDuration = active ? Math.max(0.1, active.current.end - active.current.start) : safeDuration;
        const localTime = active ? active.localTime : timeSec;

        if ((scene?.id ?? null) !== lastCachedSceneId) {
          staticFrameCache.clear();
          lastCachedSceneId = scene?.id ?? null;
        }

        let hasVideoMovement = false;
        let sceneHasVideo = false;
        let primaryVideoId: string | null = null;
        let primaryVideoStartOffset = 0;
        let videoSlotCount = 0;
        if (scene && scene.type === 'media') {
          const mediaPlaybackMap = getActiveMediaPlaybackMap(scene);
          for (const [mediaId, slotInfo] of mediaPlaybackMap.entries()) {
            const item = mediaById.get(mediaId);
            const existing = activeMediaMap.get(mediaId);
            if (item?.kind === 'video' || existing?.kind === 'video') {
              sceneHasVideo = true;
              hasVideoMovement = true;
              videoSlotCount++;
              if (!primaryVideoId) {
                primaryVideoId = mediaId;
                primaryVideoStartOffset = slotInfo.startOffset ?? 0;
              }
            }
          }
        }
        if (!sceneHasVideo && activeVideoId) {
          // Immediately release video decoder when leaving a video scene
          releaseActiveVideoDecoder();
        }

        // Fast Path: Native MediaExtractor + MediaCodec decoder for single-video scenes outside transitions
        let handledByNativeVideo = false;
        const inSceneTransition =
          Boolean(
            active?.previous &&
              active.current.scene.transition !== 'none' &&
              active.transitionProgress < 1
          );
        if (
          nativeVideoFastPathSupported &&
          overlayCtx &&
          overlayCanvas &&
          sceneHasVideo &&
          videoSlotCount === 1 &&
          primaryVideoId &&
          !inSceneTransition &&
          !nativeVideoUnsupportedIds.has(primaryVideoId)
        ) {
          const stagedVideo = await resolveOrStageNativeVideo(primaryVideoId);
          if (stagedVideo) {
            // Provide zero-cost metadata stub if real HTMLVideoElement wasn't opened so drawRawSlot reports slot bounds
            const hadStubEntry = renderMediaMap.has(primaryVideoId);
            if (!hadStubEntry) {
              const existingMeta = activeMediaMap.get(primaryVideoId) ?? activeMediaMap.get(primaryVideoId);
              const itemMeta = mediaById.get(primaryVideoId);
              renderMediaMap.set(primaryVideoId, {
                element: null as unknown as HTMLVideoElement,
                kind: 'video',
                width: existingMeta?.width || itemMeta?.width || 1280,
                height: existingMeta?.height || itemMeta?.height || 720,
                focalX: existingMeta?.focalX,
                focalY: existingMeta?.focalY,
              });
            }

            try {
              const renderOverlayProbe = (probeTimeSec: number) => {
                let capturedLayout: CapturedVideoOverlayLayout | null = null;
                overlayCtx.save();
                overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
                overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
                overlayCtx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
                renderFrame({
                  ctx: overlayCtx,
                  timings: request.timings,
                  settings: config.effectiveSettings,
                  time: probeTimeSec,
                  mediaMap: renderMediaMap,
                  frequencyData: emptyFreq,
                  hasAudioSource: Boolean(request.hasAnyAudio),
                  isPlaying: true,
                  subtitles: request.subtitles,
                  subtitleStyle: request.subtitleStyle,
                  isExport: true,
                  punchOutVideoSlot: true,
                  onVideoOverlayLayout: (l) => {
                    capturedLayout = l;
                  },
                });
                overlayCtx.restore();
                return capturedLayout as CapturedVideoOverlayLayout | null;
              };

              const overlayDrawStartMs = nowPerf();
              const layout = renderOverlayProbe(timeSec);
              const overlayDrawMs = Math.max(0, nowPerf() - overlayDrawStartMs);

              if (layout && layout.mediaId === primaryVideoId) {
                // Close any lingering HTMLVideoElement decoder immediately
                if (activeVideoId) {
                  releaseActiveVideoDecoder();
                  // Restore stub if we released active entry
                  if (!renderMediaMap.has(primaryVideoId)) {
                    const itemMeta = mediaById.get(primaryVideoId);
                    renderMediaMap.set(primaryVideoId, {
                      element: null as unknown as HTMLVideoElement,
                      kind: 'video',
                      width: itemMeta?.width || 1280,
                      height: itemMeta?.height || 720,
                    });
                  }
                }

                const computeNativeOverlayKey = (
                  sc: Scene,
                  dur: number,
                  locT: number,
                  cue: string,
                  lay: CapturedVideoOverlayLayout,
                  fIdx: number
                ): string => {
                  const r = dur > 0 ? locT / dur : 0;
                  const isHold =
                    r >= 0.25 &&
                    r <= 0.85 &&
                    (!config.effectiveSettings.backgroundMotion ||
                      config.effectiveSettings.backgroundMotion === 'none');
                  const fullBleed =
                    lay.w >= logicalDims.width * 0.96 &&
                    lay.h >= logicalDims.height * 0.96;
                  if (isHold && fullBleed) {
                    return `nvh:${sc.id}:${cue}`;
                  }
                  const qx = Math.round(lay.x);
                  const qy = Math.round(lay.y);
                  const qw = Math.round(lay.w);
                  const qh = Math.round(lay.h);
                  const qa = Math.round(lay.alpha * 100);
                  if (isHold) {
                    return `nvhf:${sc.id}:${cue}:${qx}:${qy}:${qw}:${qh}:${qa}`;
                  }
                  return `nva:${sc.id}:${fIdx}:${cue}`;
                };

                const initialCueKey = getSubtitleCueKey(request.subtitles, timeSec);
                const overlayKey = computeNativeOverlayKey(
                  scene!,
                  sceneDuration,
                  localTime,
                  initialCueKey,
                  layout,
                  idx
                );
                const overlayDataBase64 =
                  overlayKey === lastNativeOverlaySentKey
                    ? ''
                    : stripDataUrlPrefix(overlayCanvas.toDataURL('image/png'));
                const pngEncodeMs = Math.max(0, nowPerf() - overlayDrawStartMs - overlayDrawMs);

                const spanFrames: Array<{ sourceTimeMs: number; videoAlpha: number }> = [
                  {
                    sourceTimeMs: Math.max(0, Math.round((primaryVideoStartOffset + localTime) * 1000)),
                    videoAlpha: Math.max(0, Math.min(255, Math.round(layout.alpha * 255))),
                  },
                ];

                while (
                  idx + spanFrames.length < chunk.endFrameIndex &&
                  spanFrames.length < MAX_NATIVE_VIDEO_SPAN_BATCH
                ) {
                  const nextIdx = idx + spanFrames.length;
                  const nextTime = nextIdx / actualFps;
                  const nextActive = resolveSceneAtTime(request.timings, nextTime);
                  if (
                    !nextActive ||
                    nextActive.current.scene.id !== scene!.id ||
                    (nextActive.previous &&
                      nextActive.current.scene.transition !== 'none' &&
                      nextActive.transitionProgress < 1)
                  ) {
                    break;
                  }
                  const nextDur = Math.max(0.1, nextActive.current.end - nextActive.current.start);
                  const nextRatio = nextActive.localTime / nextDur;
                  const nextCueKey = getSubtitleCueKey(request.subtitles, nextTime);
                  const fullBleedHold =
                    overlayKey.startsWith('nvh:') &&
                    nextRatio >= 0.25 &&
                    nextRatio <= 0.85 &&
                    `nvh:${scene!.id}:${nextCueKey}` === overlayKey;
                  if (!fullBleedHold) {
                    break;
                  }
                  spanFrames.push({
                    sourceTimeMs: Math.max(
                      0,
                      Math.round((primaryVideoStartOffset + nextActive.localTime) * 1000)
                    ),
                    videoAlpha: 255,
                  });
                }

                const bridgeStartMs = nowPerf();
                const spanRes = await plugin.pushNativeVideoSpan!({
                  sessionId: session.sessionId,
                  mediaId: primaryVideoId,
                  uri: stagedVideo.uri,
                  startFrameIndex: idx,
                  frames: spanFrames,
                  slot: {
                    x: layout.x * scaleX,
                    y: layout.y * scaleY,
                    w: layout.w * scaleX,
                    h: layout.h * scaleY,
                    fit: layout.fit,
                    focalX: layout.focalX,
                    focalY: layout.focalY,
                    radius: layout.radius * Math.min(scaleX, scaleY),
                    bgColor: layout.bgColor,
                  },
                  overlayCacheKey: overlayKey,
                  overlayDataBase64,
                });
                const bridgeMs = Math.max(0, nowPerf() - bridgeStartMs);

                const processedCount = spanRes.accepted
                  ? spanFrames.length
                  : Math.max(0, spanRes.framesProcessed ?? 0);
                if (processedCount > 0) {
                  lastNativeOverlaySentKey = overlayKey;
                  framesRendered++;
                  if (processedCount > 1) {
                    framesReused += processedCount - 1;
                  }
                  recordJsPerfWindow({
                    frames: processedCount,
                    drawMs: overlayDrawMs + pngEncodeMs,
                    bridgeMs,
                    nativeDecodeMs: spanRes.nativeDecodeMs,
                    muxEncodeMs: spanRes.muxEncodeMs,
                    currentFrameIdx: idx + processedCount,
                    totalFramesCount: totalFrames,
                  });
                  idx += processedCount;

                  const pct = Math.min(85, Math.round((idx / totalFrames) * 85));
                  const stageLabel =
                    chunks.length > 1
                      ? `Bölüm ${chunk.chunkIndex + 1}/${chunks.length} · Kareler işleniyor: ${idx}/${totalFrames} (%${pct})`
                      : `Kareler işleniyor: ${idx}/${totalFrames} (%${pct})`;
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

                if (spanRes.accepted && !spanRes.fallbackToCanvas) {
                  handledByNativeVideo = true;
                  if (!hadStubEntry && activeVideoId !== primaryVideoId) {
                    renderMediaMap.delete(primaryVideoId);
                  }
                  continue;
                } else {
                  nativeVideoUnsupportedIds.add(primaryVideoId);
                  if (!hadStubEntry && activeVideoId !== primaryVideoId) {
                    renderMediaMap.delete(primaryVideoId);
                  }
                }
              } else {
                if (!hadStubEntry && activeVideoId !== primaryVideoId) {
                  renderMediaMap.delete(primaryVideoId);
                }
              }
            } catch {
              nativeVideoUnsupportedIds.add(primaryVideoId);
              if (activeVideoId !== primaryVideoId) {
                renderMediaMap.delete(primaryVideoId);
              }
            }
          }
        }

        if (!handledByNativeVideo && primaryVideoId) {
          const videoEntry = await ensureActiveVideoDecoder(primaryVideoId);
          if (
            videoEntry &&
            !request.adapters?.renderFrameToBase64 &&
            typeof HTMLVideoElement !== 'undefined' &&
            videoEntry.element instanceof HTMLVideoElement
          ) {
            await seekVideoElIfNeeded(videoEntry.element, primaryVideoStartOffset + localTime);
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

        // Count consecutive identical frames up to MAX_FRAME_DEDUP_BATCH (clamped to chunk boundary)
        let repeatCount = 1;
        while (idx + repeatCount < chunk.endFrameIndex && repeatCount < MAX_FRAME_DEDUP_BATCH) {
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

        const cacheEligible =
          dedupKey.startsWith('hold:') &&
          isStaticCacheableScene(scene, renderMediaMap, mediaById);
        const staticCacheKey = cacheEligible ? dedupKey : undefined;

        let base64Frame = '';
        let useCachedFrame = false;
        let frameDrawMs = 0;

        if (staticCacheKey && staticFrameCache.has(staticCacheKey)) {
          // Reuse cached frame without re-rendering Canvas 2D or re-encoding JPEG!
          if (useSegmentedChunks && nativeCachedKeys.has(staticCacheKey)) {
            useCachedFrame = true;
            base64Frame = '';
          } else {
            base64Frame = staticFrameCache.get(staticCacheKey)!;
          }
          framesReused += repeatCount;
        } else {
          const drawStartMs = nowPerf();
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
              mediaMap: renderMediaMap,
              frequencyData: emptyFreq,
              hasAudioSource: Boolean(request.hasAnyAudio),
              isPlaying: true,
              subtitles: request.subtitles,
              subtitleStyle: request.subtitleStyle,
              isExport: true,
            });
            ctx!.restore();
            base64Frame = stripDataUrlPrefix(canvas!.toDataURL('image/jpeg', JPEG_FRAME_QUALITY));
          }
          frameDrawMs = Math.max(0, nowPerf() - drawStartMs);

          if (staticCacheKey) {
            if (staticFrameCache.size >= MAX_STATIC_FRAME_CACHE_ENTRIES) {
              const oldest = staticFrameCache.keys().next().value;
              if (oldest !== undefined) staticFrameCache.delete(oldest);
            }
            staticFrameCache.set(staticCacheKey, base64Frame);
            if (useSegmentedChunks) {
              nativeCachedKeys.clear();
              nativeCachedKeys.add(staticCacheKey);
            }
          }
          framesRendered++;
          if (repeatCount > 1) {
            framesReused += repeatCount - 1;
          }
        }

        // Strict ACK backpressure: wait for native MediaCodec to consume before drawing next frame
        const bridgeStartMs = nowPerf();
        const pushRes = await plugin.pushFrame({
          sessionId: session.sessionId,
          frameIndex: idx,
          repeatCount,
          presentationTimeUs: computeDeterministicPtsUs(idx, actualFps),
          dataBase64: base64Frame,
          ...(staticCacheKey ? { staticCacheKey, useCachedFrame } : {}),
        });
        const frameBridgeMs = Math.max(0, nowPerf() - bridgeStartMs);

        idx += repeatCount;
        recordJsPerfWindow({
          frames: repeatCount,
          drawMs: frameDrawMs,
          bridgeMs: frameBridgeMs,
          nativeDecodeMs: pushRes?.nativeDecodeMs,
          muxEncodeMs: pushRes?.muxEncodeMs,
          currentFrameIdx: idx,
          totalFramesCount: totalFrames,
        });

        const pct = Math.min(85, Math.round((idx / totalFrames) * 85));
        const stageLabel =
          chunks.length > 1
            ? `Bölüm ${chunk.chunkIndex + 1}/${chunks.length} · Kareler işleniyor: ${idx}/${totalFrames} (%${pct})`
            : `Kareler işleniyor: ${idx}/${totalFrames} (%${pct})`;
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

      // Release chunk decoder and caches immediately when chunk ends
      releaseActiveVideoDecoder();
      staticFrameCache.clear();
      nativeCachedKeys.clear();
      lastNativeOverlaySentKey = '';

      if (useSegmentedChunks) {
        await plugin.finishChunk!({
          sessionId: session.sessionId,
          chunkIndex: chunk.chunkIndex,
        });
      }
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
    releaseActiveVideoDecoder();
    staticFrameCache.clear();
    nativeCachedKeys.clear();
    if (activeNativeSessionId === session?.sessionId) {
      activeNativeSessionId = null;
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
    if (overlayCanvas) {
      overlayCanvas.width = 0;
      overlayCanvas.height = 0;
      overlayCanvas = null;
    }
    stagedVideoCache.clear();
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
