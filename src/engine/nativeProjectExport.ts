import type { PluginListenerHandle } from '@capacitor/core';
import {
  ExportFps,
  ExportResolution,
  MediaItem,
  MediaScene,
  ProjectSettings,
  SceneTiming,
  VideoFormat,
  getExportOutputResolution,
} from '../types';
import { MediaAssetEntry } from '../scenes/common';
import { getActiveMediaPlaybackMap } from '../scenes/mediaSlots';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { computeBgMusicEnvelopePoints } from './bgMusicMix';
import {
  EXPORT_ROUTE_LABELS,
  QualityDowngradeInfo,
  detectQualityDowngrade,
  formatActualExportFileName,
  formatExportRouteBadge,
  resolveNextMedia3Fallback,
} from './exportReliability';
import { validateExportTimelineSources } from './exporter';
import {
  NativeOverlayItemSpec,
  collectSimpleTimelineOverlays,
  prepareOverlayBitmapsSequential,
} from './nativeOverlayPrep';
import {
  buildGraphicSceneAnimationStages,
  mapSceneTransitionToNative,
  resolveNativeOverlayAnimation,
} from './nativeOverlayAnimation';
import {
  TimelineContractPayload,
  buildTimelineContractFromProject,
} from './timelineContract';
import {
  DeviceCapabilitiesReport,
  NativeFullProjectAssetInput,
  NativeFullProjectBgMusicInput,
  NativeFullProjectExportResult,
  NativeFullProjectSegmentInput,
  NativeFullProjectSpeechClipInput,
  NativeOverlayBridgePayload,
  cancelNativeTrimmedClipTest,
  getNativeDeviceCapabilities,
  getNativeExportPluginBridge,
  isDirectAndroidUri,
  isNativeExportSupported,
  stageBlobForNativeExport,
} from './nativeExport';
import { releaseRendererScratchBuffers, renderFrame } from './renderer';
import {
  createExportStageTracker,
  pushDiagnosticLog,
  updateDiagnosticStep,
  updateExportDiagnosticContext,
} from '../diagnostics/crashLogger';

export interface NativeTargetProfile {
  width: number;
  height: number;
  requestedResolution: ExportResolution;
  requestedFps: ExportFps;
  actualResolution: ExportResolution;
  actualFps: ExportFps;
  downgrade: QualityDowngradeInfo;
  lowRamCapped: boolean;
  routeBadge: string;
  fileName: string;
}

export interface NativeProjectAudioPlan {
  speechClips: NativeFullProjectSpeechClipInput[];
  bgMusic: NativeFullProjectBgMusicInput | null;
  requiredAudioMediaIds: string[];
  usedOfflineAudioContext: false;
}

export interface NativeProjectExportOptions {
  timings: SceneTiming[];
  settings: ProjectSettings;
  totalDuration: number;
  mediaMap: Map<string, MediaAssetEntry>;
  masterAudioEl: HTMLAudioElement | null;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  speechClips?: SpeechClip[];
  mediaItems: MediaItem[];
  fileNamePrefix?: string;
  saveToGallery?: boolean;
  keepPreviewCopy?: boolean;
  glShaderEngineEnabled?: boolean;
  textureAtlasBudgetBytes?: number;
  timelineContract?: TimelineContractPayload;
  signal: AbortSignal;
  onProgress?: (info: {
    progress: number;
    currentTime: number;
    mimeType: string;
    extension: string;
    stageLabel?: string;
    notice?: string;
  }) => void;
}

export interface NativeProjectExportOutcome {
  nativeResult: NativeFullProjectExportResult;
  fileName: string;
  mimeType: 'video/mp4';
  extension: 'mp4';
  sizeBytes: number;
  durationSec: number;
  nativeUri: string | null;
  savedLocation: string | null;
  previewUri: string | null;
  requestedResolution: ExportResolution;
  requestedFps: ExportFps;
  actualResolution: ExportResolution;
  actualFps: ExportFps;
  downgradeNotice: string | null;
  wasDowngraded: boolean;
  integritySkipped?: boolean;
  integrityMessage?: string | null;
  engineRouteUsed?: 'gl_shader' | 'legacy_bitmap_fallback';
}

/**
 * Resolves output resolution & FPS for Native Media3 on Android.
 * NEVER blindly forces 720p30 based on 2-3 GB RAM alone — hardware Media3 handles 1080p60 directly!
 * Only downgrades ahead of time when getDeviceCapabilities() explicitly reports the hardware
 * H.264 encoder does not support the requested resolution/FPS (sequential: 1080p60 -> 1080p30 -> 720p30).
 */
export function resolveNativeTargetProfile(params: {
  format: VideoFormat;
  requestedResolution?: ExportResolution;
  requestedFps?: ExportFps;
  deviceCaps?: Partial<
    Pick<
      DeviceCapabilitiesReport,
      | 'lowMemory'
      | 'totalRamMb'
      | 'hasHardwareH264'
      | 'supports1080p60'
      | 'supports1080p30'
      | 'preferredH264Encoder'
    >
  > | null;
  stamp?: string;
}): NativeTargetProfile {
  const requestedResolution: ExportResolution = params.requestedResolution ?? '1080p';
  const requestedFps: ExportFps = params.requestedFps ?? 30;
  const caps = params.deviceCaps;

  let actualResolution: ExportResolution = requestedResolution;
  let actualFps: ExportFps = requestedFps;
  let encoderDowngradeReason: string | undefined;

  if (caps && caps.hasHardwareH264) {
    const enc = caps.preferredH264Encoder;
    const explicitNo1080p60 =
      caps.supports1080p60 === false ||
      (enc && enc.maxFps > 0 && enc.maxFps < 55);
    const explicitNo1080p30 =
      caps.supports1080p30 === false ||
      (enc && enc.maxWidth > 0 && enc.maxHeight > 0 && Math.max(enc.maxWidth, enc.maxHeight) < 1920);

    if (actualResolution === '1080p' && actualFps > 30 && explicitNo1080p60) {
      const next = resolveNextMedia3Fallback(actualResolution, actualFps);
      if (next) {
        actualResolution = next.resolution;
        actualFps = next.fps;
        encoderDowngradeReason = 'Cihaz donanım kodlayıcısı 1080p 60 FPS desteklemiyor';
      }
    }
    if (actualResolution === '1080p' && explicitNo1080p30) {
      actualResolution = '720p';
      actualFps = 30;
      encoderDowngradeReason = 'Cihaz donanım kodlayıcısı 1080p desteklemiyor';
    }
  }

  const res = getExportOutputResolution(params.format, actualResolution);
  const width = Math.max(320, res.width - (res.width % 2));
  const height = Math.max(320, res.height - (res.height % 2));

  const downgrade = detectQualityDowngrade({
    requestedResolution,
    requestedFps,
    actualResolution,
    actualFps,
    reason: encoderDowngradeReason ?? 'Cihaz donanım kodlayıcı sınırları nedeniyle',
  });

  const formatSlug = params.format === '16:9' ? '16x9' : '9x16';
  const stamp =
    params.stamp || new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const baseFileName = `wero-video-${formatSlug}-${actualResolution}-${actualFps}fps-${stamp}.mp4`;

  return {
    width,
    height,
    requestedResolution,
    requestedFps,
    actualResolution,
    actualFps,
    downgrade,
    lowRamCapped: false,
    routeBadge: formatExportRouteBadge(
      EXPORT_ROUTE_LABELS.media3_native,
      actualResolution,
      actualFps
    ),
    fileName: formatActualExportFileName(baseFileName, downgrade),
  };
}

/**
 * Computes native audio track specs directly from project speech clips, master audio,
 * and background music envelope — ZERO OfflineAudioContext or JS Float32 PCM mixdown.
 */
export function buildNativeProjectAudioPlan(params: {
  settings: ProjectSettings;
  speechClips?: SpeechClip[];
  mediaItems: MediaItem[];
  totalDurationSec: number;
}): NativeProjectAudioPlan {
  const { settings, speechClips = [], mediaItems, totalDurationSec } = params;
  const itemById = new Map<string, MediaItem>();
  mediaItems.forEach((m) => itemById.set(m.id, m));

  const requiredSet = new Set<string>();
  const nativeSpeechClips: NativeFullProjectSpeechClipInput[] = [];
  const masterVol = settings.masterAudioMuted
    ? 0
    : Math.max(0, Math.min(1, settings.masterAudioVolume));

  if (masterVol > 0.001) {
    if (Array.isArray(speechClips) && speechClips.length > 0) {
      for (const clip of speechClips) {
        if (clip.muted || clip.volume <= 0.001) continue;
        if (clip.timelineStartSec >= totalDurationSec) continue;
        const item = itemById.get(clip.mediaId);
        if (!item || !item.url) continue;

        const srcStartSec = Math.max(0, clip.sourceStartSec);
        const maxRemainingSec = Math.max(0, totalDurationSec - clip.timelineStartSec);
        const durSec = Math.min(Math.max(0, clip.durationSec), maxRemainingSec);
        if (durSec <= 0.02) continue;

        const gain = Math.max(0, Math.min(3.0, clip.volume * masterVol));
        if (gain <= 0.001) continue;

        requiredSet.add(item.id);
        nativeSpeechClips.push({
          assetId: item.id,
          sourceStartMs: Math.round(srcStartSec * 1000),
          sourceEndMs: Math.round((srcStartSec + durSec) * 1000),
          timelineStartMs: Math.max(0, Math.round(clip.timelineStartSec * 1000)),
          durationMs: Math.round(durSec * 1000),
          gain,
        });
      }
    } else if (settings.masterAudioId) {
      const masterItem = itemById.get(settings.masterAudioId);
      if (masterItem && masterItem.url && totalDurationSec > 0.02) {
        const masterDurSec =
          masterItem.duration && masterItem.duration > 0
            ? Math.min(masterItem.duration, totalDurationSec)
            : totalDurationSec;
        if (masterDurSec > 0.02) {
          requiredSet.add(masterItem.id);
          nativeSpeechClips.push({
            assetId: masterItem.id,
            sourceStartMs: 0,
            sourceEndMs: Math.round(masterDurSec * 1000),
            timelineStartMs: 0,
            durationMs: Math.round(masterDurSec * 1000),
            gain: masterVol,
          });
        }
      }
    }
  }

  let bgMusic: NativeFullProjectBgMusicInput | null = null;
  const bgVol = settings.bgMusicMuted
    ? 0
    : Math.max(0, Math.min(1, settings.bgMusicVolume ?? 0.35));

  if (settings.bgMusicMediaId && !settings.bgMusicMuted && bgVol > 0.001 && totalDurationSec > 0.05) {
    const bgItem = itemById.get(settings.bgMusicMediaId);
    if (bgItem && bgItem.url) {
      const envelopePoints = computeBgMusicEnvelopePoints(
        {
          durationSec: totalDurationSec,
          baseVolume: bgVol,
          muted: Boolean(settings.bgMusicMuted),
          autoDuck: settings.bgMusicAutoDuck !== false,
          fadeInOut: settings.bgMusicFadeInOut !== false,
          speechClips,
        },
        0
      );
      requiredSet.add(bgItem.id);
      bgMusic = {
        assetId: bgItem.id,
        loop: settings.bgMusicLoop !== false,
        envelopePoints,
      };
    }
  }

  return {
    speechClips: nativeSpeechClips,
    bgMusic,
    requiredAudioMediaIds: Array.from(requiredSet),
    usedOfflineAudioContext: false,
  };
}

function sliceSceneIntervalBySubtitles(
  startMs: number,
  endMs: number,
  subtitles: SubtitleSegment[],
  subtitleStyle?: SubtitleStyle,
  maxSlicesPerScene = 12
): Array<{ sliceStartMs: number; sliceEndMs: number; hasSubtitleCue: boolean }> {
  const durationMs = endMs - startMs;
  if (durationMs <= 0) return [];
  if (!subtitleStyle?.enabled || subtitles.length === 0) {
    return [{ sliceStartMs: startMs, sliceEndMs: endMs, hasSubtitleCue: false }];
  }

  const offsetMs = Math.round((subtitleStyle.offsetSec || 0) * 1000);
  const preset = subtitleStyle.preset || 'shorts_bold';
  const usesWordHighlight =
    preset === 'shorts_bold' || preset === 'box_highlight' || preset === 'neon_pop';
  const cuts = new Set<number>([startMs, endMs]);
  let foundAnyCue = false;

  for (const seg of subtitles) {
    const s = Math.round(seg.startSec * 1000) + offsetMs;
    const e = Math.round(seg.endSec * 1000) + offsetMs;
    if (e <= startMs || s >= endMs) continue;
    foundAnyCue = true;
    if (s > startMs && s < endMs) cuts.add(s);
    if (e > startMs && e < endMs) cuts.add(e);

    // Slice on word-change moments when karaoke/word-highlight style is active
    if (usesWordHighlight && Array.isArray(seg.words) && seg.words.length > 1) {
      for (const word of seg.words) {
        const ws = Math.round(word.startSec * 1000) + offsetMs;
        if (ws > startMs + 80 && ws < endMs - 80) {
          cuts.add(ws);
        }
      }
    }
  }

  if (!foundAnyCue) {
    return [{ sliceStartMs: startMs, sliceEndMs: endMs, hasSubtitleCue: false }];
  }

  const sorted = Array.from(cuts).sort((a, b) => a - b);
  const minSliceMs = usesWordHighlight ? 160 : 220;
  const rawSlices: Array<{ sliceStartMs: number; sliceEndMs: number; hasSubtitleCue: boolean }> = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (b - a < minSliceMs && rawSlices.length > 0) {
      rawSlices[rawSlices.length - 1].sliceEndMs = b;
    } else if (b > a) {
      rawSlices.push({ sliceStartMs: a, sliceEndMs: b, hasSubtitleCue: true });
    }
  }

  if (rawSlices.length <= maxSlicesPerScene) {
    return rawSlices;
  }

  // Uniformly merge neighbor slices if a scene has excessive word boundaries (2 GB RAM safety)
  const step = Math.ceil(rawSlices.length / maxSlicesPerScene);
  const merged: Array<{ sliceStartMs: number; sliceEndMs: number; hasSubtitleCue: boolean }> = [];
  for (let i = 0; i < rawSlices.length; i += step) {
    const chunk = rawSlices.slice(i, i + step);
    merged.push({
      sliceStartMs: chunk[0].sliceStartMs,
      sliceEndMs: chunk[chunk.length - 1].sliceEndMs,
      hasSubtitleCue: chunk.some((c) => c.hasSubtitleCue),
    });
  }
  return merged;
}

function blobToBase64NoPrefix(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Sahne karesi PNG kodlanamadı.'));
    reader.readAsDataURL(blob);
  });
}

function renderSingleCanvasSliceToBase64(params: {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  targetWidth: number;
  targetHeight: number;
  timings: SceneTiming[];
  settings: ProjectSettings;
  sampleTimeSec: number;
  mediaMap: Map<string, MediaAssetEntry>;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
}): Promise<string> {
  const {
    canvas,
    ctx,
    targetWidth,
    targetHeight,
    timings,
    settings,
    sampleTimeSec,
    mediaMap,
    subtitles,
    subtitleStyle,
  } = params;

  const refRes =
    settings.format === '9:16'
      ? { width: 1080, height: 1920 }
      : { width: 1920, height: 1080 };
  const scaleX = targetWidth / refRes.width;
  const scaleY = targetHeight / refRes.height;

  canvas.width = targetWidth;
  canvas.height = targetHeight;

  ctx.save();
  ctx.filter = 'none';
  ctx.clearRect(0, 0, targetWidth, targetHeight);
  ctx.scale(scaleX, scaleY);
  renderFrame({
    ctx,
    timings,
    settings,
    time: sampleTimeSec,
    mediaMap,
    frequencyData: new Uint8Array(64),
    hasAudioSource: false,
    isPlaying: false,
    subtitles,
    subtitleStyle,
  });
  ctx.restore();

  return new Promise<string>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        // Release GPU/RAM backing store immediately right after capture
        canvas.width = 0;
        canvas.height = 0;
        if (!blob) {
          reject(new Error('Sahne PNG karesi oluşturulamadı.'));
          return;
        }
        blobToBase64NoPrefix(blob).then(resolve).catch(reject);
      },
      'image/png'
    );
  });
}

/**
 * Primary Android hardware-accelerated full-project export engine via AndroidX Media3 Composition.
 * - Supports all 240 templates across all 6 categories without touching user media files.
 * - Uses native Media3 Composition for multi-track audio mixing & ducking (zero OfflineAudioContext).
 * - Renders graphic/image scenes sequentially onto ONE recycled canvas with immediate 0x0 reset.
 * - Streams MP4 straight to Movies/Wero Studio + lightweight disk preview URI (no 50 MB RAM Blob).
 */
export async function exportProjectWithNativeMedia3(
  options: NativeProjectExportOptions
): Promise<NativeProjectExportOutcome> {
  if (!isNativeExportSupported()) {
    throw new Error('Native Media3 dışa aktarma yalnızca Android cihazda kullanılabilir.');
  }

  const {
    timings,
    settings,
    totalDuration,
    mediaMap,
    masterAudioEl,
    subtitles = [],
    subtitleStyle,
    speechClips = [],
    mediaItems,
    saveToGallery = true,
    keepPreviewCopy = true,
    signal,
    onProgress,
  } = options;

  const throwIfAborted = () => {
    if (signal.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }
  };

  throwIfAborted();

  // Work from a safe shallow snapshot so live preview DOM elements remain untouched
  const safeMediaMap = new Map<string, MediaAssetEntry>(mediaMap);
  const startValidation = validateExportTimelineSources({
    timings,
    settings,
    mediaMap: safeMediaMap,
    mediaItems,
    masterAudioEl,
    speechClips,
  });

  console.info('[WeroExport] Native Media3 başlangıç', {
    sourceCount: startValidation.sources.length,
    valid: startValidation.valid,
    sceneCount: timings.length,
    totalDurationSec: totalDuration,
  });

  if (!startValidation.valid) {
    throw new Error(
      startValidation.errorMessage ||
        'Dışa aktarma için gereken medya kaynakları açılamadı.'
    );
  }

  const stageTracker = createExportStageTracker('NATIVE_EXPORT');
  const emitProgress = (
    progress: number,
    currentTime: number,
    stageLabel?: string,
    notice?: string
  ) => {
    if (stageLabel) {
      updateDiagnosticStep('export', stageLabel, `%${Math.round(progress)}`);
    }
    onProgress?.({
      progress: Math.max(0, Math.min(100, progress)),
      currentTime,
      mimeType: 'video/mp4',
      extension: 'mp4',
      stageLabel,
      notice,
    });
  };

  stageTracker.enterStage('prep_caps', 'Cihaz donanım kodlayıcı kontrolü');
  emitProgress(1, 0, 'Sahne kareleri ve ses hazırlanıyor (kare 0/0)');

  const plugin = getNativeExportPluginBridge();
  const deviceCaps = await getNativeDeviceCapabilities().catch(() => null);
  throwIfAborted();

  const targetProfile = resolveNativeTargetProfile({
    format: settings.format,
    requestedResolution: settings.exportResolution,
    requestedFps: settings.exportFps,
    deviceCaps,
  });
  const activeProfileLabel = `${targetProfile.actualResolution}${targetProfile.actualFps}`;
  updateExportDiagnosticContext({
    route: EXPORT_ROUTE_LABELS.media3_native,
    resolution: `${targetProfile.actualResolution} ${targetProfile.actualFps}fps`,
    subStage: `Sahne kareleri ve ses hazırlanıyor (kare 0/${timings.length})`,
  });

  emitProgress(
    2,
    0,
    `Sahne kareleri ve ses hazırlanıyor (kare 0/${timings.length})`,
    targetProfile.downgrade.notice ?? undefined
  );

  const audioPlan = buildNativeProjectAudioPlan({
    settings,
    speechClips,
    mediaItems,
    totalDurationSec: totalDuration,
  });

  const itemById = new Map<string, MediaItem>();
  mediaItems.forEach((m) => itemById.set(m.id, m));

  // Pre-classify scenes & gather required video/audio asset IDs
  const requiredAssetIds = new Set<string>(audioPlan.requiredAudioMediaIds);
  const scenePlan: Array<
    | {
        kind: 'video';
        timing: SceneTiming;
        mediaScene: MediaScene;
        assetId: string;
        sourceStartMs: number;
        muteAudio: boolean;
      }
    | {
        kind: 'graphic';
        timing: SceneTiming;
      }
  > = [];

  for (const timing of timings) {
    const scene = timing.scene;
    if (scene.type === 'media') {
      const playbackMap = getActiveMediaPlaybackMap(scene);
      let primaryVideoId: string | null = null;
      let primaryVideoDirective: { muteVideo: boolean; startOffset: number } | null = null;

      playbackMap.forEach((directive, mediaId) => {
        if (primaryVideoId) return;
        const item = itemById.get(mediaId);
        if (item?.kind === 'video' && item.url) {
          primaryVideoId = mediaId;
          primaryVideoDirective = directive;
        }
      });

      if (primaryVideoId && primaryVideoDirective) {
        requiredAssetIds.add(primaryVideoId);
        scenePlan.push({
          kind: 'video',
          timing,
          mediaScene: scene,
          assetId: primaryVideoId,
          sourceStartMs: Math.max(0, Math.round((primaryVideoDirective.startOffset || 0) * 1000)),
          muteAudio: Boolean(primaryVideoDirective.muteVideo),
        });
        continue;
      }
    }

    scenePlan.push({ kind: 'graphic', timing });
  }

  const overlaySessionId = `full_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const stagedInputs: Array<{ inputId: string; inputPath: string }> = [];
  const uploadedOverlayPaths: string[] = [];
  let listenerHandle: PluginListenerHandle | null = null;
  let exportSubmittedToNative = false;
  let singleCanvas: HTMLCanvasElement | null = null;

  const abortListener = () => {
    void cancelNativeTrimmedClipTest().catch(() => {});
  };
  signal.addEventListener('abort', abortListener, { once: true });

  try {
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready.catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 250)),
      ]);
    }
    throwIfAborted();

    // 1) Stage all referenced video & audio assets in memory-safe 256 KB slices (zero copy if direct file:// / content://)
    const assetsPayload: Record<string, NativeFullProjectAssetInput> = {};
    const requiredIdsList = Array.from(requiredAssetIds);
    for (let idx = 0; idx < requiredIdsList.length; idx++) {
      throwIfAborted();
      const assetId = requiredIdsList[idx];
      const item = itemById.get(assetId);
      if (!item || !item.url) continue;

      const shortName = item.name.length > 26 ? `${item.name.slice(0, 23)}…` : item.name;
      if (isDirectAndroidUri(item.url)) {
        emitProgress(
          2 + Math.round(((idx + 0.5) / Math.max(1, requiredIdsList.length)) * 10),
          0,
          `Medya kaynağı bağlanıyor (${idx + 1}/${requiredIdsList.length}): ${shortName}…`,
          targetProfile.downgrade.notice ?? undefined
        );
        assetsPayload[assetId] = {
          inputUri: item.url,
          deleteAfter: false,
        };
      } else {
        emitProgress(
          2 + Math.round((idx / Math.max(1, requiredIdsList.length)) * 10),
          0,
          `Medya hazırlanıyor (${idx + 1}/${requiredIdsList.length}): ${shortName}…`,
          targetProfile.downgrade.notice ?? undefined
        );
        const res = await fetch(item.url);
        if (!res.ok) {
          throw new Error(`Medya kaynağı okunamadı: ${item.name}`);
        }
        const blob = await res.blob();
        const staged = await stageBlobForNativeExport(
          blob,
          item.name || `${assetId}.bin`,
          (writtenBytes, totalBytes) => {
            const frac = totalBytes > 0 ? writtenBytes / totalBytes : 1;
            const stagePct =
              2 + Math.round(((idx + frac) / Math.max(1, requiredIdsList.length)) * 10);
            const chunkPct = Math.round(frac * 100);
            emitProgress(
              stagePct,
              0,
              `Medya kopyalanıyor (${idx + 1}/${requiredIdsList.length}): ${shortName} (%${chunkPct})…`,
              targetProfile.downgrade.notice ?? undefined
            );
          }
        );
        stagedInputs.push(staged);
        assetsPayload[assetId] = {
          inputPath: staged.inputPath,
          deleteAfter: true,
        };
      }

      const stagePct = 2 + Math.round(((idx + 1) / Math.max(1, requiredIdsList.length)) * 10);
      emitProgress(
        stagePct,
        0,
        `Medya hazırlandı (${idx + 1}/${requiredIdsList.length})…`,
        targetProfile.downgrade.notice ?? undefined
      );
    }

    // 2) Sequentially prepare PNG frames for graphic/image scenes and transparent PNG overlays for live video segments
    if (typeof document === 'undefined') {
      throw new Error('Sahne hazırlığı WebView/tarayıcı ortamında çalışır.');
    }
    singleCanvas = document.createElement('canvas');
    const ctx = singleCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D Canvas bağlamı oluşturulamadı.');
    }

    const segmentsPayload: NativeFullProjectSegmentInput[] = [];
    let pngCounter = 0;

    for (let sIdx = 0; sIdx < scenePlan.length; sIdx++) {
      throwIfAborted();
      const entry = scenePlan[sIdx];
      const segStartMs = Math.max(0, Math.round(entry.timing.start * 1000));
      const segEndMs = Math.max(segStartMs + 100, Math.round(entry.timing.end * 1000));
      const segDurMs = segEndMs - segStartMs;
      const startPrepPct = 8 + Math.round((sIdx / Math.max(1, scenePlan.length)) * 7);
      const framePrepLabel = `Animasyon katmanları ve kareler hazırlanıyor (${sIdx + 1}/${scenePlan.length})`;
      stageTracker.enterStage('prep_frames', framePrepLabel);
      emitProgress(
        startPrepPct,
        entry.timing.start * 0.25,
        framePrepLabel,
        targetProfile.downgrade.notice ?? undefined
      );

      const transitionSpec = mapSceneTransitionToNative(
        entry.timing.scene.transition,
        entry.timing.scene.transitionDuration,
        segDurMs,
        entry.kind === 'graphic'
      );

      if (entry.kind === 'video') {
        const segOverlaysPayload: NativeOverlayBridgePayload[] = [];
        const specs: NativeOverlayItemSpec[] = [];
        const vScene = entry.mediaScene;

        if (subtitleStyle) {
          specs.push(
            ...collectSimpleTimelineOverlays({
              scenes: vScene.showCaption || vScene.templateId !== 1
                ? [
                    {
                      ...vScene,
                      duration: segDurMs / 1000,
                    },
                  ]
                : [],
              subtitles,
              subtitleStyle,
              clipStartMs: segStartMs,
              clipEndMs: segEndMs,
              hasBottomWaveform: settings.showWaveform,
              maxOverlays: 48,
            })
          );
        } else if (vScene.showCaption || vScene.title.trim()) {
          const capText = (vScene.title || vScene.subtitle || '').trim();
          if (capText) {
            specs.push({
              id: `vcap_${sIdx}`,
              text: capText,
              startMs: 0,
              endMs: segDurMs,
              centerX: 0.5,
              centerY: vScene.templateId === 1 ? 0.85 : 0.13,
              fontSize: settings.format === '9:16' ? 44 : 40,
              textColor: '#FFFFFF',
              boxColor: '#0B1220',
              boxOpacity: 0.78,
              strokeColor: '#05070A',
              positionPreset: vScene.templateId === 1 ? 'bottom' : 'top',
              kind: 'text',
              animation: resolveNativeOverlayAnimation({
                kind: 'text',
                durationMs: segDurMs,
                motionStyle: vScene.motionStyle,
                textAnimation: vScene.textAnimation,
              }),
            });
          }
        }

        if (specs.length > 0) {
          await prepareOverlayBitmapsSequential({
            overlays: specs,
            outputWidth: targetProfile.width,
            outputHeight: targetProfile.height,
            hasBottomWaveform: settings.showWaveform,
            signal,
            onOverlayEncoded: async (meta, pngBase64) => {
              const ovId = `vov_${pngCounter++}_${meta.id}`;
              const saved = await plugin.saveTempOverlayPng({
                jobSessionId: overlaySessionId,
                overlayId: ovId,
                data: pngBase64,
              });
              uploadedOverlayPaths.push(saved.overlayPath);
              segOverlaysPayload.push({
                overlayId: ovId,
                overlayPath: saved.overlayPath,
                startMs: meta.startMs,
                endMs: meta.endMs,
                centerX: meta.centerX,
                centerY: meta.centerY,
                widthRatio: meta.widthRatio,
                heightRatio: meta.heightRatio,
                animation: meta.animation,
              });
            },
          });
        }

        segmentsPayload.push({
          kind: 'video',
          durationMs: segDurMs,
          assetId: entry.assetId,
          sourceStartMs: entry.sourceStartMs,
          sourceEndMs: entry.sourceStartMs + segDurMs,
          muteAudio: entry.muteAudio,
          videoVolume: entry.muteAudio ? 0 : 1,
          overlays: segOverlaysPayload,
          transitionIn: transitionSpec.transitionIn,
          transitionInMs: transitionSpec.transitionInMs,
          transitionOut: transitionSpec.transitionOut,
          transitionOutMs: transitionSpec.transitionOutMs,
          subtleMotion: transitionSpec.subtleMotion,
        });
      } else {
        // Graphic / still-image scene: combine progressive 2–3 stage slices or word-highlight subtitle slices
        // with GPU subtle zoom/breathe & scene transitions on ONE recycled canvas.
        const rawSubtitleSlices = sliceSceneIntervalBySubtitles(
          segStartMs,
          segEndMs,
          subtitles,
          subtitleStyle
        );
        const hasSubtitleCues = rawSubtitleSlices.some((sl) => sl.hasSubtitleCue);
        const finalSlices: Array<{ sliceStartMs: number; sliceEndMs: number; sampleTimeSec: number }> = [];

        if (!hasSubtitleCues && rawSubtitleSlices.length === 1) {
          const stages = buildGraphicSceneAnimationStages(segDurMs, false);
          let cursorMs = segStartMs;
          for (let st = 0; st < stages.length; st++) {
            const isLast = st === stages.length - 1;
            const nextCutMs = isLast
              ? segEndMs
              : Math.min(segEndMs, Math.round(segStartMs + segDurMs * ((st + 1) / stages.length)));
            const stageSampleSec =
              entry.timing.start + Math.max(0.05, Math.min(entry.timing.scene.duration - 0.05, entry.timing.scene.duration * stages[st]));
            finalSlices.push({
              sliceStartMs: cursorMs,
              sliceEndMs: Math.max(cursorMs + 100, nextCutMs),
              sampleTimeSec: stageSampleSec,
            });
            cursorMs = nextCutMs;
          }
        } else {
          for (const sl of rawSubtitleSlices) {
            const sliceMidSec = (sl.sliceStartMs + sl.sliceEndMs) / 2000;
            const sceneHoldSec = entry.timing.start + entry.timing.scene.duration * 0.55;
            finalSlices.push({
              sliceStartMs: sl.sliceStartMs,
              sliceEndMs: sl.sliceEndMs,
              sampleTimeSec:
                rawSubtitleSlices.length === 1
                  ? Math.max(entry.timing.start + 0.05, Math.min(entry.timing.end - 0.05, sceneHoldSec))
                  : Math.max(entry.timing.start + 0.02, Math.min(entry.timing.end - 0.02, sliceMidSec)),
            });
          }
        }

        for (let k = 0; k < finalSlices.length; k++) {
          throwIfAborted();
          const sl = finalSlices[k];
          const slDurMs = Math.max(100, sl.sliceEndMs - sl.sliceStartMs);

          const base64Png = await renderSingleCanvasSliceToBase64({
            canvas: singleCanvas,
            ctx,
            targetWidth: targetProfile.width,
            targetHeight: targetProfile.height,
            timings,
            settings,
            sampleTimeSec: sl.sampleTimeSec,
            mediaMap: safeMediaMap,
            subtitles,
            subtitleStyle,
          });

          const segImgId = `seg_${sIdx}_${k}_${pngCounter++}`;
          const saved = await plugin.saveTempOverlayPng({
            jobSessionId: overlaySessionId,
            overlayId: segImgId,
            data: base64Png,
          });
          uploadedOverlayPaths.push(saved.overlayPath);

          const isFirst = k === 0;
          const isLast = k === finalSlices.length - 1;
          segmentsPayload.push({
            kind: 'image',
            durationMs: slDurMs,
            imagePath: saved.overlayPath,
            transitionIn: isFirst ? transitionSpec.transitionIn : 'fade',
            transitionInMs: isFirst ? transitionSpec.transitionInMs : Math.min(120, Math.round(slDurMs * 0.2)),
            transitionOut: isLast ? transitionSpec.transitionOut : 'none',
            transitionOutMs: isLast ? transitionSpec.transitionOutMs : 0,
            subtleMotion: transitionSpec.subtleMotion,
          });
        }
      }

      const prepPct = 8 + Math.round(((sIdx + 1) / Math.max(1, scenePlan.length)) * 7);
      emitProgress(
        prepPct,
        entry.timing.end * 0.25,
        `Animasyon katmanları ve kareler hazırlanıyor (${sIdx + 1}/${scenePlan.length})`,
        targetProfile.downgrade.notice ?? undefined
      );
    }

    // Release JS canvas & renderer scratch buffers BEFORE starting native Media3 encode
    singleCanvas.width = 0;
    singleCanvas.height = 0;
    releaseRendererScratchBuffers();

    throwIfAborted();

    const encodeLabel = `Donanım ile kodlanıyor (Media3 ${activeProfileLabel})`;
    stageTracker.enterStage('media3_encode', encodeLabel);
    updateExportDiagnosticContext({
      route: EXPORT_ROUTE_LABELS.media3_native,
      resolution: `${targetProfile.actualResolution} ${targetProfile.actualFps}fps`,
      subStage: encodeLabel,
    });
    emitProgress(
      15,
      0,
      encodeLabel,
      targetProfile.downgrade.notice ?? undefined
    );

    listenerHandle = await plugin.addListener('nativeExportProgress', (ev) => {
      if (ev.progress >= 96 && ev.progress < 97) {
        stageTracker.enterStage('mux_faststart', 'MP4 kapatılıyor (muxing / faststart)');
        emitProgress(
          96,
          totalDuration,
          ev.stageLabel || 'MP4 kapatılıyor (muxing / faststart)',
          targetProfile.downgrade.notice ?? undefined
        );
      } else if (ev.progress >= 97 && ev.progress < 98) {
        stageTracker.enterStage('gallery_save', 'Movies/Wero Studio klasörüne kaydediliyor');
        emitProgress(
          97,
          totalDuration,
          ev.stageLabel || 'Movies/Wero Studio klasörüne kaydediliyor',
          targetProfile.downgrade.notice ?? undefined
        );
      } else if (ev.progress >= 98 && ev.progress < 100) {
        stageTracker.enterStage('integrity_check', 'Hızlı bütünlük doğrulaması (en fazla 5 sn)');
        emitProgress(
          98,
          totalDuration,
          ev.stageLabel || 'Hızlı bütünlük doğrulaması (en fazla 5 sn)',
          targetProfile.downgrade.notice ?? undefined
        );
      } else if (ev.progress >= 100 || ev.state === 'completed') {
        stageTracker.enterStage('completed', 'Tamamlandı');
        emitProgress(
          99,
          totalDuration,
          'Tamamlandı',
          targetProfile.downgrade.notice ?? undefined
        );
      } else if (ev.progress >= 0) {
        const mapped = 15 + Math.round((Math.min(95, ev.progress) / 95) * 80);
        const nativeStage = ev.stageLabel || encodeLabel;
        emitProgress(
          Math.min(95, mapped),
          (ev.progress / 100) * totalDuration,
          nativeStage,
          targetProfile.downgrade.notice ?? undefined
        );
      } else if (ev.stageLabel || ev.state === 'unavailable') {
        emitProgress(
          15,
          0,
          ev.stageLabel || encodeLabel,
          targetProfile.downgrade.notice ?? undefined
        );
      }
    });

    const totalDurationMs = Math.max(500, Math.round(totalDuration * 1000));
    exportSubmittedToNative = true;

    const glShaderEngineEnabled = options.glShaderEngineEnabled !== false;
    const timelineContract =
      options.timelineContract ??
      buildTimelineContractFromProject({
        timings,
        settings,
        subtitles,
        subtitleStyle,
        resolution: targetProfile.actualResolution,
        fps: targetProfile.actualFps,
        glShaderEngineEnabled,
        textureAtlasBudgetBytes: options.textureAtlasBudgetBytes,
      });

    const nativeResult = await plugin.exportFullProject({
      width: targetProfile.width,
      height: targetProfile.height,
      fps: targetProfile.actualFps,
      totalDurationMs,
      saveToGallery,
      keepPreviewCopy,
      fileName: targetProfile.fileName,
      overlaySessionId,
      assets: assetsPayload,
      segments: segmentsPayload,
      speechClips: audioPlan.speechClips,
      bgMusic: audioPlan.bgMusic,
      disableDynamicAnimations: false,
      glShaderEngineEnabled,
      timelineContract,
    });

    if (nativeResult.engineFallbackReason) {
      pushDiagnosticLog(
        'WARN',
        'ExportEngine',
        `[ExportEngine] yol=${nativeResult.engineRoute || 'legacy_bitmap_fallback'} — ${nativeResult.engineFallbackReason}`
      );
    }

    if (nativeResult.usedStaticOverlayFallback) {
      pushDiagnosticLog(
        'WARN',
        'ANIMATION',
        nativeResult.overlayFallbackReason ||
          'Dinamik GPU animasyon efekti bu cihazda desteklenmedi; güvenli sabit PNG bindirmesine dönüldü.'
      );
    }

    stageTracker.finishCurrent();

    // Reflect any runtime hardware downgrade returned by Media3 sequential fallback (1080p60 -> 1080p30 -> 720p30)
    const runtimeActualRes: ExportResolution =
      Math.min(nativeResult.outputWidth, nativeResult.outputHeight) <= 720 &&
      Math.max(nativeResult.outputWidth, nativeResult.outputHeight) <= 1280
        ? '720p'
        : Math.min(nativeResult.outputWidth, nativeResult.outputHeight) <= 1080 &&
            targetProfile.actualResolution !== '720p'
          ? '1080p'
          : targetProfile.actualResolution;
    const runtimeActualFps: ExportFps =
      nativeResult.fpsDowngraded ||
      (nativeResult.actualFps && nativeResult.actualFps <= 35 && targetProfile.actualFps > 30)
        ? 30
        : targetProfile.actualFps;

    const finalDowngrade = detectQualityDowngrade({
      requestedResolution: targetProfile.requestedResolution,
      requestedFps: targetProfile.requestedFps,
      actualResolution: runtimeActualRes,
      actualFps: runtimeActualFps,
      reason: 'Cihaz donanım kodlayıcı sınırları nedeniyle',
    });

    if (nativeResult.integritySkipped) {
      pushDiagnosticLog(
        'WARN',
        'INTEGRITY',
        nativeResult.integrityMessage ||
          'Video kaydedildi; hızlı bütünlük kontrolü zaman aşımına uğradığı için atlandı.'
      );
    }

    const finalNotice =
      [
        finalDowngrade.notice,
        nativeResult.usedStaticOverlayFallback
          ? nativeResult.overlayFallbackReason ||
            'Bu cihazda dinamik GPU animasyonu yerine güvenli sabit PNG bindirmesi kullanıldı.'
          : null,
      ]
        .filter((s): s is string => Boolean(s && s.trim()))
        .join(' ') || undefined;

    const finalFileName = formatActualExportFileName(targetProfile.fileName, finalDowngrade);
    updateExportDiagnosticContext({
      route: EXPORT_ROUTE_LABELS.media3_native,
      resolution: `${runtimeActualRes} ${runtimeActualFps}fps`,
      subStage: 'Tamamlandı',
    });
    emitProgress(
      100,
      totalDuration,
      'Tamamlandı',
      finalNotice
    );

    return {
      nativeResult,
      fileName: finalFileName,
      mimeType: 'video/mp4',
      extension: 'mp4',
      sizeBytes: nativeResult.fileSizeBytes,
      durationSec: nativeResult.outputDurationMs > 0 ? nativeResult.outputDurationMs / 1000 : totalDuration,
      nativeUri: nativeResult.nativeUri,
      savedLocation: nativeResult.savedLocation,
      previewUri: nativeResult.previewUri ?? null,
      requestedResolution: targetProfile.requestedResolution,
      requestedFps: targetProfile.requestedFps,
      actualResolution: runtimeActualRes,
      actualFps: runtimeActualFps,
      downgradeNotice: finalDowngrade.notice,
      wasDowngraded: finalDowngrade.downgraded,
      integritySkipped: Boolean(nativeResult.integritySkipped),
      integrityMessage: nativeResult.integrityMessage ?? null,
      engineRouteUsed: nativeResult.engineRoute ?? timelineContract.parity.recommendedEngineRoute,
    };
  } finally {
    signal.removeEventListener('abort', abortListener);
    if (singleCanvas) {
      singleCanvas.width = 0;
      singleCanvas.height = 0;
    }
    releaseRendererScratchBuffers();
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => {});
    }
    if (!exportSubmittedToNative) {
      for (const staged of stagedInputs) {
        await plugin
          .cleanupTempInput({
            inputId: staged.inputId,
            inputPath: staged.inputPath,
          })
          .catch(() => {});
      }
      if (uploadedOverlayPaths.length > 0 || overlaySessionId) {
        await plugin
          .cleanupTempOverlays({
            jobSessionId: overlaySessionId,
            overlayPaths: uploadedOverlayPaths,
          })
          .catch(() => {});
      }
    }
  }
}
