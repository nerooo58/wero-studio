import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  ExportFps,
  ExportResolution,
  MediaItem,
  ProjectSettings,
  Scene,
  SceneTiming,
  getResolution,
} from '../types';
import { MediaAssetEntry } from '../scenes/common';
import { getResolvedMediaSlots } from '../scenes/mediaSlots';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { renderFrame, releaseRendererScratchBuffers } from './renderer';
import { isDirectAndroidUri } from './nativeExport';
import { pushDiagnosticLog, updateDiagnosticStep } from '../diagnostics/crashLogger';
import {
  buildCleanAudioTrackSpecs,
  type CleanAudioTrackSpec,
  type CleanExportConfig,
  type CleanExportProgressInfo,
  type CleanExportResult,
} from './cleanExportEngine';

const MEDIA_STAGE_CHUNK_BYTES = 256 * 1024;
const MEDIA3_MIN_VALID_BYTES = 1024;

export interface Media3Capabilities {
  supported: boolean;
  engine: string;
  media3Version?: string;
  sdkInt: number;
  model: string;
  totalRamMb: number;
  availableRamMb: number;
  lowMemory: boolean;
}

export interface Media3VideoScenePayload {
  id: string;
  kind: 'video' | 'image';
  uri: string;
  durationMs: number;
  trimStartMs?: number;
  trimEndMs?: number;
  hasAudio?: boolean;
  muteVideoAudio?: boolean;
  overlayPngPath?: string;
  overlayStartMs?: number;
  overlayEndMs?: number;
}

export interface Media3AudioTrackPayload {
  id: string;
  uri: string;
  timelineStartMs: number;
  sourceStartMs: number;
  durationMs: number;
  gain: number;
  loop: boolean;
}

export interface Media3ProgressEvent {
  sessionId: string;
  progress: number;
  elapsedMs: number;
  etaMs: number;
  state: number;
}

export interface Media3ExportResultPayload {
  engine: string;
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
  audioIncluded: boolean;
  elapsedRealMs: number;
  effectiveSpeedX: number;
}

export interface Media3ExportPluginInterface {
  getCapabilities(): Promise<Media3Capabilities>;
  openMediaStage(options: {
    sessionId: string;
    mediaId: string;
    extension: string;
  }): Promise<{ mediaId: string; path: string }>;
  writeMediaChunk(options: {
    sessionId: string;
    mediaId: string;
    data: string;
  }): Promise<{ bytesWritten: number }>;
  finishMediaStage(options: {
    sessionId: string;
    mediaId: string;
  }): Promise<{ mediaId: string; path: string; uri: string; sizeBytes: number }>;
  exportWithMedia3(options: {
    sessionId: string;
    width: number;
    height: number;
    fps: number;
    bitrate: number;
    totalDurationMs: number;
    fileName: string;
    saveToGallery: boolean;
    keepPreviewCopy: boolean;
    videoItems: Media3VideoScenePayload[];
    audioTracks: Media3AudioTrackPayload[];
  }): Promise<Media3ExportResultPayload>;
  cancelMedia3Export(options?: { sessionId?: string }): Promise<{ cancelled: boolean }>;
  addListener?(
    eventName: 'media3Progress',
    listenerFunc: (event: Media3ProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const Media3ExportNative = registerPlugin<Media3ExportPluginInterface>('Media3Export');

export interface PlannedMedia3Scene {
  scene: Scene;
  startSec: number;
  endSec: number;
  durationMs: number;
  kind: 'video' | 'image';
  mediaId?: string;
  trimStartMs: number;
  trimEndMs: number;
  needsOverlay: boolean;
}

export interface Media3ExportPlan {
  width: number;
  height: number;
  fps: ExportFps;
  bitrate: number;
  scenes: PlannedMedia3Scene[];
  audioSpecs: CleanAudioTrackSpec[];
}

export function isMedia3NativeAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function computeMedia3Bitrate(width: number, height: number, fps: ExportFps): number {
  const pixels = Math.max(1, width) * Math.max(1, height);
  const base =
    pixels >= 1920 * 1080
      ? 8_000_000
      : pixels >= 1280 * 720
        ? 4_500_000
        : 2_500_000;
  if (fps >= 50) return Math.round(base * 1.4);
  if (fps >= 30) return Math.round(base * 1.15);
  return base;
}

function sceneHasVisibleTextOverlay(
  scene: Scene,
  startSec: number,
  endSec: number,
  subtitles?: SubtitleSegment[]
): boolean {
  if ((scene.title && scene.title.trim()) || (scene.subtitle && scene.subtitle.trim())) {
    return true;
  }
  if (subtitles && subtitles.length > 0) {
    return subtitles.some((sub) => sub.endSec > startSec + 0.05 && sub.startSec < endSec - 0.05);
  }
  return false;
}

/**
 * Pure, unit-testable planner converting Wero Studio scene timings into a
 * Media3 Transformer sequence plan (video clips with trims + single-frame image scenes + audio tracks).
 */
export function buildMedia3ExportPlan(args: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  width: number;
  height: number;
  fps: ExportFps;
  totalDuration: number;
  mediaItems?: MediaItem[];
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
}): Media3ExportPlan {
  const safeW = Math.max(2, args.width & ~1);
  const safeH = Math.max(2, args.height & ~1);
  const mediaById = new Map<string, MediaItem>();
  for (const item of args.mediaItems ?? []) {
    if (item?.id) mediaById.set(item.id, item);
  }

  const scenes: PlannedMedia3Scene[] = args.timings.map((timing) => {
    const startSec = Math.max(0, timing.start);
    const endSec = Math.max(startSec + 0.1, timing.end);
    const durationMs = Math.max(100, Math.round((endSec - startSec) * 1000));
    const scene = timing.scene;

    let videoMediaId: string | undefined;
    let trimStartMs = 0;

    if (scene.type === 'media') {
      const slots = getResolvedMediaSlots(scene);
      const assignedSlots = slots.filter((s) => Boolean(s.mediaId));
      // Only treat single-slot video scenes as direct zero-copy hardware video clips.
      // Multi-slot collages render cleanly as composited static scenes (or fallback to CleanExport).
      if (assignedSlots.length === 1 && assignedSlots[0].mediaId) {
        const candidate = mediaById.get(assignedSlots[0].mediaId);
        if (candidate?.kind === 'video') {
          videoMediaId = candidate.id;
          trimStartMs = Math.max(0, Math.round((scene.mediaStartOffset ?? 0) * 1000));
        }
      }
    }

    const needsOverlay =
      Boolean(videoMediaId) && sceneHasVisibleTextOverlay(scene, startSec, endSec, args.subtitles);

    return {
      scene,
      startSec,
      endSec,
      durationMs,
      kind: videoMediaId ? 'video' : 'image',
      mediaId: videoMediaId,
      trimStartMs,
      trimEndMs: trimStartMs + durationMs,
      needsOverlay,
    };
  });

  const audioSpecs = buildCleanAudioTrackSpecs({
    timings: args.timings,
    settings: args.settings,
    totalDuration: args.totalDuration,
    mediaItems: args.mediaItems,
    speechClips: args.speechClips,
  });

  return {
    width: safeW,
    height: safeH,
    fps: args.fps,
    bitrate: computeMedia3Bitrate(safeW, safeH, args.fps),
    scenes,
    audioSpecs,
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function guessExtensionFromUrl(url: string, fallback: string): string {
  const clean = url.split('?')[0].split('#')[0];
  const m = /\.([a-zA-Z0-9]{2,5})$/.exec(clean);
  if (m) return m[1].toLowerCase();
  return fallback;
}

async function stageBlobToMedia3(args: {
  plugin: Media3ExportPluginInterface;
  sessionId: string;
  mediaId: string;
  blob: Blob;
  extension: string;
  signal?: AbortSignal;
}): Promise<{ path: string; uri: string }> {
  await args.plugin.openMediaStage({
    sessionId: args.sessionId,
    mediaId: args.mediaId,
    extension: args.extension,
  });
  const total = args.blob.size;
  for (let offset = 0; offset < total; offset += MEDIA_STAGE_CHUNK_BYTES) {
    if (args.signal?.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }
    const slice = args.blob.slice(offset, Math.min(total, offset + MEDIA_STAGE_CHUNK_BYTES));
    const buf = new Uint8Array(await slice.arrayBuffer());
    await args.plugin.writeMediaChunk({
      sessionId: args.sessionId,
      mediaId: args.mediaId,
      data: uint8ToBase64(buf),
    });
  }
  const done = await args.plugin.finishMediaStage({
    sessionId: args.sessionId,
    mediaId: args.mediaId,
  });
  return { path: done.path, uri: done.uri };
}

async function stageBase64PngToMedia3(args: {
  plugin: Media3ExportPluginInterface;
  sessionId: string;
  mediaId: string;
  base64Png: string;
}): Promise<{ path: string; uri: string }> {
  await args.plugin.openMediaStage({
    sessionId: args.sessionId,
    mediaId: args.mediaId,
    extension: 'png',
  });
  const raw = stripDataUrlPrefix(args.base64Png);
  const step = 128 * 1024;
  for (let offset = 0; offset < raw.length; offset += step) {
    await args.plugin.writeMediaChunk({
      sessionId: args.sessionId,
      mediaId: args.mediaId,
      data: raw.slice(offset, Math.min(raw.length, offset + step)),
    });
  }
  const done = await args.plugin.finishMediaStage({
    sessionId: args.sessionId,
    mediaId: args.mediaId,
  });
  return { path: done.path, uri: done.uri };
}

function formatEtaLabel(progress: number, elapsedMs: number, etaMs: number): string {
  const parts = [`GPU hızında işleniyor (%${progress})`];
  if (elapsedMs >= 1000) {
    parts.push(`${Math.round(elapsedMs / 1000)} sn`);
  }
  if (etaMs >= 1000) {
    parts.push(`kalan ~${Math.max(1, Math.round(etaMs / 1000))} sn`);
  }
  return parts.join(' · ');
}

export interface Media3ExportAttemptOutcome {
  ok: boolean;
  result?: CleanExportResult;
  cancelled?: boolean;
  reason?: string;
}

/**
 * Attempts zero-copy GPU export via AndroidX Media3 Transformer.
 * Never throws for recoverable engine/device failures; returns { ok: false, reason }
 * so runCleanExport can log and automatically fall back to CleanExport.
 */
export async function tryRunMedia3Export(args: {
  pluginOverride?: Media3ExportPluginInterface;
  config: CleanExportConfig;
  timings: SceneTiming[];
  totalDuration: number;
  baseFileName: string;
  activeMediaMap: Map<string, MediaAssetEntry>;
  mediaItems?: MediaItem[];
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  hasAnyAudio: boolean;
  mediaGateWarning: string | null;
  signal?: AbortSignal;
  loadMediaBlobById?: (
    mediaId: string
  ) => Promise<{ blob: Blob; mimeType?: string; kind?: 'image' | 'video' | 'audio' } | null>;
  onProgress?: (info: CleanExportProgressInfo) => void;
  renderStaticScenePng?: (scenePlan: PlannedMedia3Scene, width: number, height: number) => string;
}): Promise<Media3ExportAttemptOutcome> {
  const plugin = args.pluginOverride ?? Media3ExportNative;
  const sessionId = `m3_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const safeDuration = Math.max(0.2, args.totalDuration);
  const totalDurationMs = Math.round(safeDuration * 1000);

  let listenerHandle: PluginListenerHandle | null = null;
  let tempCanvas: HTMLCanvasElement | null = null;

  const abortHandler = () => {
    plugin.cancelMedia3Export({ sessionId }).catch(() => {});
  };

  try {
    if (args.signal?.aborted) {
      return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
    }

    const caps = await plugin.getCapabilities();
    if (!caps?.supported) {
      return { ok: false, reason: 'Cihazda Media3 Transformer desteklenmiyor.' };
    }

    const plan = buildMedia3ExportPlan({
      timings: args.timings,
      settings: args.config.effectiveSettings,
      width: args.config.width,
      height: args.config.height,
      fps: args.config.requestedFps,
      totalDuration: safeDuration,
      mediaItems: args.mediaItems,
      speechClips: args.speechClips,
      subtitles: args.subtitles,
    });

    if (plan.scenes.length === 0) {
      return { ok: false, reason: 'Media3 için geçerli sahne bulunamadı.' };
    }

    const mediaById = new Map<string, MediaItem>();
    for (const item of args.mediaItems ?? []) {
      if (item?.id) mediaById.set(item.id, item);
    }

    const logicalDims = getResolution(args.config.effectiveSettings.format);
    const scaleX = plan.width / Math.max(1, logicalDims.width);
    const scaleY = plan.height / Math.max(1, logicalDims.height);
    const emptyFreq = new Uint8Array(32);

    const ensureCanvasCtx = (alpha: boolean): CanvasRenderingContext2D | null => {
      if (typeof document === 'undefined') return null;
      if (!tempCanvas) {
        tempCanvas = document.createElement('canvas');
      }
      tempCanvas.width = plan.width;
      tempCanvas.height = plan.height;
      return tempCanvas.getContext('2d', { alpha });
    };

    const renderScenePngOnce = (scenePlan: PlannedMedia3Scene, transparentBg: boolean): string => {
      if (args.renderStaticScenePng) {
        return args.renderStaticScenePng(scenePlan, plan.width, plan.height);
      }
      const ctx = ensureCanvasCtx(transparentBg);
      if (!ctx) {
        throw new Error('Canvas 2D bağlamı oluşturulamadı.');
      }
      if (transparentBg) {
        ctx.clearRect(0, 0, plan.width, plan.height);
      }
      const midTime = scenePlan.startSec + Math.min(0.45, Math.max(0.05, (scenePlan.endSec - scenePlan.startSec) * 0.45));
      ctx.save();
      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
      renderFrame({
        ctx,
        timings: args.timings,
        settings: args.config.effectiveSettings,
        time: midTime,
        mediaMap: args.activeMediaMap,
        frequencyData: emptyFreq,
        hasAudioSource: args.hasAnyAudio,
        isPlaying: true,
        subtitles: args.subtitles,
        subtitleStyle: args.subtitleStyle,
        isExport: true,
        punchOutVideoSlot: transparentBg,
      });
      ctx.restore();
      return tempCanvas!.toDataURL('image/png');
    };

    const stagedVideoUriCache = new Map<string, string>();
    const resolveVideoUri = async (mediaId: string): Promise<string> => {
      const cached = stagedVideoUriCache.get(mediaId);
      if (cached) return cached;
      const item = mediaById.get(mediaId);
      const directUrl = item?.url?.trim() || '';
      if (directUrl && isDirectAndroidUri(directUrl)) {
        stagedVideoUriCache.set(mediaId, directUrl);
        return directUrl;
      }
      let blob: Blob | null = null;
      if (directUrl && typeof fetch === 'function') {
        try {
          const resp = await fetch(directUrl);
          if (resp.ok) blob = await resp.blob();
        } catch {
          blob = null;
        }
      }
      if (!blob && args.loadMediaBlobById) {
        const stored = await args.loadMediaBlobById(mediaId);
        if (stored?.blob && stored.blob.size > 0) blob = stored.blob;
      }
      if (!blob || blob.size === 0) {
        throw new Error(`Video kaynağı hazırlanamadı: ${mediaId}`);
      }
      const ext = guessExtensionFromUrl(directUrl || item?.name || '', 'mp4');
      const staged = await stageBlobToMedia3({
        plugin,
        sessionId,
        mediaId: `vid_${mediaId}`,
        blob,
        extension: ext,
        signal: args.signal,
      });
      stagedVideoUriCache.set(mediaId, staged.uri);
      return staged.uri;
    };

    args.onProgress?.({
      progress: 4,
      currentTime: 0,
      stageLabel: 'Media3 GPU sahneleri hazırlanıyor...',
      mimeType: 'video/mp4',
      extension: 'mp4',
    });

    const videoItems: Media3VideoScenePayload[] = [];
    for (let i = 0; i < plan.scenes.length; i++) {
      if (args.signal?.aborted) {
        return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
      }
      const sc = plan.scenes[i];
      if (sc.kind === 'video' && sc.mediaId) {
        const videoUri = await resolveVideoUri(sc.mediaId);
        let overlayPngPath: string | undefined;
        if (sc.needsOverlay) {
          try {
            const ovPng = renderScenePngOnce(sc, true);
            const ovStaged = await stageBase64PngToMedia3({
              plugin,
              sessionId,
              mediaId: `ov_${i}`,
              base64Png: ovPng,
            });
            overlayPngPath = ovStaged.path;
          } catch {
            overlayPngPath = undefined;
          }
        }
        videoItems.push({
          id: sc.scene.id || `scene_${i}`,
          kind: 'video',
          uri: videoUri,
          durationMs: sc.durationMs,
          trimStartMs: sc.trimStartMs,
          trimEndMs: sc.trimEndMs,
          hasAudio: false,
          muteVideoAudio: true,
          overlayPngPath,
          overlayStartMs: 0,
          overlayEndMs: sc.durationMs,
        });
      } else {
        const scenePng = renderScenePngOnce(sc, false);
        const imgStaged = await stageBase64PngToMedia3({
          plugin,
          sessionId,
          mediaId: `img_${i}`,
          base64Png: scenePng,
        });
        videoItems.push({
          id: sc.scene.id || `scene_${i}`,
          kind: 'image',
          uri: imgStaged.uri,
          durationMs: sc.durationMs,
        });
      }

      const prepPct = Math.min(18, 4 + Math.round(((i + 1) / plan.scenes.length) * 14));
      args.onProgress?.({
        progress: prepPct,
        currentTime: sc.endSec,
        stageLabel: `Media3 GPU hazırlanıyor (${i + 1}/${plan.scenes.length})...`,
        mimeType: 'video/mp4',
        extension: 'mp4',
      });
    }

    // Free JS canvas backing store immediately before hardware Transformer starts (2 GB RAM safety)
    if (tempCanvas) {
      tempCanvas.width = 0;
      tempCanvas.height = 0;
      tempCanvas = null;
    }
    releaseRendererScratchBuffers();

    // Stage audio sequence tracks (e.g. Konuşmasesi.mp3)
    const audioTracks: Media3AudioTrackPayload[] = [];
    for (let i = 0; i < plan.audioSpecs.length; i++) {
      if (args.signal?.aborted) {
        return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
      }
      const spec = plan.audioSpecs[i];
      let resolvedAudioUri = '';
      if (spec.uri && isDirectAndroidUri(spec.uri)) {
        resolvedAudioUri = spec.uri;
      } else if (spec.sourceUrl && typeof fetch === 'function') {
        try {
          const resp = await fetch(spec.sourceUrl);
          if (resp.ok) {
            const blob = await resp.blob();
            if (blob.size > 0) {
              const ext = guessExtensionFromUrl(spec.sourceUrl, 'mp3');
              const staged = await stageBlobToMedia3({
                plugin,
                sessionId,
                mediaId: `aud_${i}`,
                blob,
                extension: ext,
                signal: args.signal,
              });
              resolvedAudioUri = staged.uri;
            }
          }
        } catch {
          resolvedAudioUri = '';
        }
      }
      if (resolvedAudioUri) {
        audioTracks.push({
          id: spec.id,
          uri: resolvedAudioUri,
          timelineStartMs: spec.timelineStartMs,
          sourceStartMs: spec.sourceStartMs,
          durationMs: spec.durationMs,
          gain: spec.gain,
          loop: spec.loop,
        });
      }
    }

    if (typeof plugin.addListener === 'function') {
      listenerHandle = await plugin.addListener('media3Progress', (evt) => {
        if (evt.sessionId && evt.sessionId !== sessionId) return;
        const pct = Math.max(18, Math.min(98, 18 + Math.round((evt.progress / 100) * 80)));
        args.onProgress?.({
          progress: pct,
          currentTime: (evt.progress / 100) * safeDuration,
          stageLabel: formatEtaLabel(evt.progress, evt.elapsedMs, evt.etaMs),
          mimeType: 'video/mp4',
          extension: 'mp4',
        });
      });
    }

    args.signal?.addEventListener('abort', abortHandler, { once: true });

    pushDiagnosticLog(
      'INFO',
      'Media3Export',
      `engine: "Media3Transformer", ${plan.width}x${plan.height} @ ${plan.fps}fps, sceneCount=${videoItems.length}, audioPath=${audioTracks[0]?.uri || 'none'}`
    );
    updateDiagnosticStep('export', 'GPU ile kodlanıyor (Media3)...', `${plan.width}x${plan.height} @${plan.fps}fps`, true);

    const nativeRes = await plugin.exportWithMedia3({
      sessionId,
      width: plan.width,
      height: plan.height,
      fps: plan.fps,
      bitrate: plan.bitrate,
      totalDurationMs,
      fileName: args.baseFileName,
      saveToGallery: args.config.saveToGallery,
      keepPreviewCopy: args.config.keepPreviewCopy,
      videoItems,
      audioTracks,
    });

    if (!nativeRes || nativeRes.fileSizeBytes < MEDIA3_MIN_VALID_BYTES) {
      return { ok: false, reason: 'Media3 çıktı dosyası boş veya geçersiz boyutta.' };
    }

    const previewUrl = nativeRes.previewUri
      ? Capacitor.convertFileSrc(nativeRes.previewUri)
      : nativeRes.nativeUri;

    const actualRes: ExportResolution =
      Math.max(nativeRes.outputWidth, nativeRes.outputHeight) >= 1920 ? '1080p' : '720p';
    const actualFps: ExportFps =
      nativeRes.actualFps >= 55 ? 60 : nativeRes.actualFps >= 28 ? 30 : 24;

    args.onProgress?.({
      progress: 100,
      currentTime: nativeRes.durationSec || safeDuration,
      stageLabel: 'Tamamlandı (Media3 GPU)',
      mimeType: 'video/mp4',
      extension: 'mp4',
    });

    pushDiagnosticLog(
      'INFO',
      'Media3Export',
      `Tamamlandı: elapsedMs=${nativeRes.elapsedRealMs}, outputSizeBytes=${nativeRes.fileSizeBytes}, effectiveSpeedX=${nativeRes.effectiveSpeedX}x`
    );

    return {
      ok: true,
      result: {
        route: 'clean_native',
        routeLabel: 'Media3 Transformer (GPU)',
        fileName: nativeRes.fileName || args.baseFileName,
        mimeType: 'video/mp4',
        extension: 'mp4',
        sizeBytes: nativeRes.fileSizeBytes,
        durationSec: nativeRes.durationSec || safeDuration,
        blob: null,
        previewUrl,
        nativeUri: nativeRes.nativeUri,
        previewUri: nativeRes.previewUri,
        savedLocation: nativeRes.savedLocation,
        requestedResolution: args.config.requestedResolution,
        requestedFps: args.config.requestedFps,
        actualResolution: actualRes,
        actualFps,
        downgraded: false,
        downgradeNotice: args.mediaGateWarning,
        integrityValid: true,
        integritySkipped: false,
        integrityMessage: `Media3 GPU export tamamlandı (${nativeRes.effectiveSpeedX}x).`,
        framesRendered: videoItems.length,
        framesReused: 0,
        totalFrames: Math.max(1, Math.round(safeDuration * actualFps)),
        audioIncluded: Boolean(nativeRes.audioIncluded),
        inputMode: 'media3_transformer',
      },
    };
  } catch (err) {
    if (args.signal?.aborted) {
      return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
    }
    const reason = err instanceof Error ? err.message : String(err || 'Bilinmeyen Media3 hatası');
    return { ok: false, reason };
  } finally {
    args.signal?.removeEventListener('abort', abortHandler);
    if (listenerHandle) {
      listenerHandle.remove().catch(() => {});
    }
    if (tempCanvas) {
      tempCanvas.width = 0;
      tempCanvas.height = 0;
      tempCanvas = null;
    }
  }
}
