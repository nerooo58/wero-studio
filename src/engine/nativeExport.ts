import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';
import {
  NativeOverlayItemSpec,
  computeOverlayDurationComparison,
  prepareOverlayBitmapsSequential,
} from './nativeOverlayPrep';
import type {
  NativeOverlayAnimationSpec,
  NativeTransitionKind,
  OverlaySubtleMotionType,
} from './nativeOverlayAnimation';
import type { TimelineContractPayload } from './timelineContract';
import {
  ProjectNativeRouteReport,
  evaluateProjectNativeExportRoute,
  prepareMigratedTemplateOverlaysSequential,
} from './nativeTemplateCompat';
import { MediaItem, ProjectSettings, Scene } from '../types';

export interface NativeSaveResult {
  isNativeAndroid: boolean;
  nativeUri: string | null;
  savedLocation: string | null;
}

export interface CodecCapabilityInfo {
  name: string;
  mimeType: string;
  isHardwareAccelerated: boolean;
  isSoftwareOnly: boolean;
  maxWidth: number;
  maxHeight: number;
  maxFps: number;
}

export interface DeviceCapabilitiesReport {
  platform: 'android';
  androidVersion: string;
  sdkInt: number;
  manufacturer: string;
  brand: string;
  model: string;
  device: string;
  hardware: string;
  board: string;
  socModel: string;
  supportedAbis: string[];
  totalRamBytes: number;
  availableRamBytes: number;
  totalRamMb: number;
  availableRamMb: number;
  lowMemory: boolean;
  hasHardwareH264: boolean;
  hasHardwareHevc: boolean;
  supports1080p60?: boolean;
  supports1080p30?: boolean;
  preferredH264Encoder: CodecCapabilityInfo | null;
  preferredHevcEncoder: CodecCapabilityInfo | null;
  h264Encoders: CodecCapabilityInfo[];
  hevcEncoders: CodecCapabilityInfo[];
  cacheFreeBytes: number;
  cacheFreeMb: number;
}

export interface NativeExportProgressEvent {
  progress: number;
  state: 'started' | 'available' | 'waiting' | 'unavailable' | 'completed';
  elapsedMs: number;
  stageLabel?: string;
}

export interface NativeTrimExportResult {
  elapsedMs: number;
  requestedDurationMs: number;
  outputDurationMs: number;
  durationDiffMs: number;
  fileSizeBytes: number;
  outputWidth: number;
  outputHeight: number;
  videoEncoderName: string;
  audioEncoderName: string;
  isHardwareEncoder: boolean;
  usedFallback: boolean;
  savedToGallery: boolean;
  nativeUri: string | null;
  savedLocation: string | null;
  progressSupported: boolean;
  actualFps?: number;
  resolutionDowngraded?: boolean;
  fpsDowngraded?: boolean;
  integrityValid?: boolean;
  integritySkipped?: boolean;
  integrityReasonCode?: string;
  integrityMessage?: string;
  timestampsMonotonic?: boolean;
  playable?: boolean;
  videoSamplesChecked?: number;
}

export interface NativeOverlayBridgePayload {
  overlayId: string;
  overlayPath: string;
  startMs: number;
  endMs: number;
  centerX: number;
  centerY: number;
  widthRatio: number;
  heightRatio: number;
  animation?: NativeOverlayAnimationSpec;
}

export interface NativeOverlayExportResult extends NativeTrimExportResult {
  overlayMode: boolean;
  overlayCount: number;
  overlayLanes: number;
  overlayPathsCleaned: boolean;
  overlayPrepElapsedMs?: number;
  overlayTotalBytes?: number;
  phase1BaselineMs?: number | null;
  phaseDiffMs?: number | null;
  phaseDiffPercent?: number | null;
}

export type NativeTestStage = 'preparing' | 'overlays' | 'encoding';

export interface NativeTrimExportTestParams {
  mediaUrl: string;
  fileName: string;
  startMs: number;
  endMs: number;
  width?: number;
  height?: number;
  fps?: number;
  saveToGallery?: boolean;
  onStageChange?: (stage: NativeTestStage) => void;
  onProgress?: (event: NativeExportProgressEvent) => void;
}

export interface NativeOverlayExportTestParams extends NativeTrimExportTestParams {
  overlays: NativeOverlayItemSpec[];
  hasBottomWaveform?: boolean;
  phase1BaselineMs?: number | null;
  onOverlayPrepProgress?: (done: number, total: number) => void;
}

export interface NativePhase3ExportTestParams extends NativeTrimExportTestParams {
  scenes: Scene[];
  settings: ProjectSettings;
  mediaItems?: MediaItem[];
  phase1BaselineMs?: number | null;
  onOverlayPrepProgress?: (done: number, total: number) => void;
}

export interface NativeSmartTransmuxSegmentInput {
  inputUri?: string;
  inputPath?: string;
  startMs: number;
  endMs: number;
}

export interface NativeSmartTransmuxResult extends NativeTrimExportResult {
  usedTransmux: boolean;
  transmuxFallbackReason?: string | null;
  keyframeAlignedStartMs?: number;
  keyframeDriftMs?: number;
  copiedVideoSamples?: number;
  copiedAudioSamples?: number;
  segmentCount?: number;
  failedSegmentIndex?: number;
  phase1BaselineMs?: number | null;
  phaseDiffMs?: number | null;
  phaseDiffPercent?: number | null;
}

export interface NativeSmartTransmuxTestParams extends NativeTrimExportTestParams {
  maxKeyframeDriftMs?: number;
  segments?: NativeSmartTransmuxSegmentInput[];
  phase1BaselineMs?: number | null;
}

export type NativePhase3RunOutcome =
  | {
      usedRoute: 'native_media3';
      routeReport: ProjectNativeRouteReport;
      result: NativeOverlayExportResult;
    }
  | {
      usedRoute: 'js_fallback';
      routeReport: ProjectNativeRouteReport;
      result: null;
    };

interface MediaGalleryPluginInterface {
  openVideoStream(options: { fileName: string; mimeType: string }): Promise<{ sessionId: string }>;
  writeVideoChunk(options: { sessionId: string; data: string }): Promise<{ bytesWritten: number }>;
  finishVideoStream(options: { sessionId: string }): Promise<{
    uri: string;
    savedLocation: string;
    bytesWritten: number;
  }>;
  abortVideoStream(options: { sessionId: string }): Promise<{ aborted: boolean }>;
  openImageStream(options: { fileName: string; mimeType: string }): Promise<{ sessionId: string }>;
  writeImageChunk(options: { sessionId: string; data: string }): Promise<{ bytesWritten: number }>;
  finishImageStream(options: { sessionId: string }): Promise<{
    uri: string;
    savedLocation: string;
    bytesWritten: number;
  }>;
  abortImageStream(options: { sessionId: string }): Promise<{ aborted: boolean }>;
}

export interface NativeFullProjectAssetInput {
  inputUri?: string;
  inputPath?: string;
  deleteAfter?: boolean;
}

export interface NativeFullProjectSegmentInput {
  kind: 'image' | 'video';
  durationMs: number;
  imagePath?: string;
  assetId?: string;
  sourceStartMs?: number;
  sourceEndMs?: number;
  muteAudio?: boolean;
  videoVolume?: number;
  overlays?: NativeOverlayBridgePayload[];
  transitionIn?: NativeTransitionKind;
  transitionInMs?: number;
  transitionOut?: NativeTransitionKind;
  transitionOutMs?: number;
  subtleMotion?: OverlaySubtleMotionType;
}

export interface NativeFullProjectSpeechClipInput {
  assetId: string;
  sourceStartMs: number;
  sourceEndMs: number;
  timelineStartMs: number;
  durationMs: number;
  gain: number;
}

export interface NativeFullProjectBgMusicInput {
  assetId: string;
  loop: boolean;
  envelopePoints: Array<{ timeSec: number; gain: number }>;
}

export interface NativeFullProjectExportResult extends NativeTrimExportResult {
  previewUri?: string | null;
  animationsEnabled?: boolean;
  usedStaticOverlayFallback?: boolean;
  overlayFallbackReason?: string | null;
  engineRoute?: 'gl_shader' | 'legacy_bitmap_fallback';
  engineFallbackReason?: string | null;
  atlasBudgetBytes?: number;
  maxConcurrentDecoders?: number;
}

interface NativeExportPluginInterface {
  getDeviceCapabilities(): Promise<DeviceCapabilitiesReport>;
  openTempInputStream(options: { fileName: string }): Promise<{
    inputId: string;
    inputPath: string;
  }>;
  writeTempInputChunk(options: { inputId: string; data: string }): Promise<{
    bytesWritten: number;
  }>;
  finishTempInputStream(options: { inputId: string }): Promise<{
    inputId: string;
    inputPath: string;
    inputUri: string;
    bytesWritten: number;
  }>;
  cleanupTempInput(options: { inputId?: string; inputPath?: string }): Promise<{
    cleaned: boolean;
  }>;
  cancelExportTest(): Promise<{ cancelled: boolean }>;
  exportTrimmedClipTest(options: {
    inputUri?: string;
    inputPath?: string;
    startMs: number;
    endMs: number;
    width?: number;
    height?: number;
    fps?: number;
    saveToGallery?: boolean;
    deleteInputAfter?: boolean;
    fileName?: string;
  }): Promise<NativeTrimExportResult>;
  saveTempOverlayPng(options: {
    jobSessionId: string;
    overlayId: string;
    data: string;
  }): Promise<{
    overlayPath: string;
    bytesWritten: number;
  }>;
  cleanupTempOverlays(options: {
    jobSessionId?: string;
    overlayPaths?: string[];
  }): Promise<{
    cleaned: boolean;
    deletedCount: number;
  }>;
  exportTrimmedClipWithOverlaysTest(options: {
    inputUri?: string;
    inputPath?: string;
    startMs: number;
    endMs: number;
    width?: number;
    height?: number;
    fps?: number;
    saveToGallery?: boolean;
    deleteInputAfter?: boolean;
    fileName?: string;
    overlaySessionId?: string;
    overlays: NativeOverlayBridgePayload[];
  }): Promise<NativeOverlayExportResult>;
  exportSmartTransmuxTest(options: {
    inputUri?: string;
    inputPath?: string;
    startMs: number;
    endMs: number;
    maxKeyframeDriftMs?: number;
    width?: number;
    height?: number;
    fps?: number;
    saveToGallery?: boolean;
    deleteInputAfter?: boolean;
    fileName?: string;
    segments?: NativeSmartTransmuxSegmentInput[];
  }): Promise<NativeSmartTransmuxResult>;
  exportFullProject(options: {
    width: number;
    height: number;
    fps: number;
    totalDurationMs: number;
    saveToGallery: boolean;
    keepPreviewCopy?: boolean;
    fileName: string;
    overlaySessionId: string;
    assets: Record<string, NativeFullProjectAssetInput>;
    segments: NativeFullProjectSegmentInput[];
    speechClips: NativeFullProjectSpeechClipInput[];
    bgMusic?: NativeFullProjectBgMusicInput | null;
    disableDynamicAnimations?: boolean;
    glShaderEngineEnabled?: boolean;
    timelineContract?: TimelineContractPayload;
  }): Promise<NativeFullProjectExportResult>;
  addListener(
    eventName: 'nativeExportProgress',
    listenerFunc: (event: NativeExportProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const MediaGalleryPlugin = registerPlugin<MediaGalleryPluginInterface>('MediaGallery');
const NativeExportPlugin = registerPlugin<NativeExportPluginInterface>('NativeExport');

// Fixed 256 KB stream slices keep peak JS + native bridge memory under ~1 MB even for huge videos
const STREAM_CHUNK_BYTES = 256 * 1024;

function uint8ChunkToBase64(bytes: Uint8Array): string {
  const subChunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += subChunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + subChunkSize));
    binary += String.fromCharCode.apply(null, slice as unknown as number[]);
  }
  return btoa(binary);
}

function inferVideoMimeType(blob: Blob, fileName: string): string {
  const cleanType = (blob.type || '').split(';')[0].trim().toLowerCase();
  if (cleanType.startsWith('video/')) return cleanType;
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  return 'video/mp4';
}

export function isNativeExportSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function getPhase1EnvironmentNotice(): string | null {
  if (isNativeExportSupported()) return null;
  return 'Yalnızca Android cihazda kullanılabilir';
}

export async function getNativeDeviceCapabilities(): Promise<DeviceCapabilitiesReport | null> {
  if (!isNativeExportSupported()) {
    return null;
  }
  return NativeExportPlugin.getDeviceCapabilities();
}

export async function cancelNativeTrimmedClipTest(): Promise<boolean> {
  if (!isNativeExportSupported()) return false;
  const res = await NativeExportPlugin.cancelExportTest();
  return Boolean(res?.cancelled);
}

export function isDirectAndroidUri(url: string): boolean {
  return url.startsWith('file://') || url.startsWith('content://');
}

export async function stageBlobForNativeExport(
  blob: Blob,
  fileName: string,
  onChunkProgress?: (writtenBytes: number, totalBytes: number) => void
): Promise<{
  inputId: string;
  inputPath: string;
}> {
  const opened = await NativeExportPlugin.openTempInputStream({ fileName });
  const inputId = opened.inputId;
  let finalized = false;

  try {
    const totalSize = blob.size;
    if (totalSize <= 0) {
      throw new Error('Seçilen video dosyası boş görünüyor.');
    }

    let lastNotifyAt = 0;
    for (let offset = 0; offset < totalSize; offset += STREAM_CHUNK_BYTES) {
      const end = Math.min(totalSize, offset + STREAM_CHUNK_BYTES);
      const sliceBuffer = await blob.slice(offset, end).arrayBuffer();
      const encodedChunk = uint8ChunkToBase64(new Uint8Array(sliceBuffer));
      await NativeExportPlugin.writeTempInputChunk({
        inputId,
        data: encodedChunk,
      });
      if (onChunkProgress) {
        const now = Date.now();
        if (end >= totalSize || now - lastNotifyAt >= 250) {
          lastNotifyAt = now;
          onChunkProgress(end, totalSize);
        }
      }
    }

    const finished = await NativeExportPlugin.finishTempInputStream({ inputId });
    finalized = true;
    return {
      inputId,
      inputPath: finished.inputPath,
    };
  } finally {
    if (!finalized) {
      await NativeExportPlugin.cleanupTempInput({ inputId }).catch(() => {});
    }
  }
}

export function getNativeExportPluginBridge(): NativeExportPluginInterface {
  return NativeExportPlugin;
}

export async function runNativeTrimmedClipTest(
  params: NativeTrimExportTestParams
): Promise<NativeTrimExportResult> {
  if (!isNativeExportSupported()) {
    throw new Error('Yalnızca Android cihazda kullanılabilir.');
  }

  const startMs = Math.max(0, Math.round(params.startMs));
  const endMs = Math.max(startMs + 500, Math.round(params.endMs));
  let stagedInput: { inputId: string; inputPath: string } | null = null;
  let listenerHandle: PluginListenerHandle | null = null;
  let exportFinishedCleanly = false;

  try {
    let inputUri: string | undefined;
    let inputPath: string | undefined;

    if (isDirectAndroidUri(params.mediaUrl)) {
      inputUri = params.mediaUrl;
    } else {
      params.onStageChange?.('preparing');
      const response = await fetch(params.mediaUrl);
      if (!response.ok) {
        throw new Error('Seçilen video belleği okunamadı.');
      }
      const sourceBlob = await response.blob();
      stagedInput = await stageBlobForNativeExport(sourceBlob, params.fileName || 'clip.mp4');
      inputPath = stagedInput.inputPath;
    }

    params.onStageChange?.('encoding');
    if (params.onProgress) {
      listenerHandle = await NativeExportPlugin.addListener('nativeExportProgress', (event) => {
        params.onProgress?.(event);
      });
    }

    const result = await NativeExportPlugin.exportTrimmedClipTest({
      inputUri,
      inputPath,
      startMs,
      endMs,
      width: params.width,
      height: params.height,
      fps: params.fps,
      saveToGallery: Boolean(params.saveToGallery),
      deleteInputAfter: Boolean(stagedInput),
      fileName: `wero-native-test-${Date.now()}.mp4`,
    });
    exportFinishedCleanly = true;
    return result;
  } finally {
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => {});
    }
    if (stagedInput && !exportFinishedCleanly) {
      await NativeExportPlugin.cleanupTempInput({
        inputId: stagedInput.inputId,
        inputPath: stagedInput.inputPath,
      }).catch(() => {});
    }
  }
}

export async function runNativeOverlayExportTest(
  params: NativeOverlayExportTestParams
): Promise<NativeOverlayExportResult> {
  if (!isNativeExportSupported()) {
    throw new Error('Yalnızca Android cihazda kullanılabilir.');
  }

  const startMs = Math.max(0, Math.round(params.startMs));
  const endMs = Math.max(startMs + 500, Math.round(params.endMs));
  const targetWidth = Math.max(320, Math.round(params.width || 1280));
  const targetHeight = Math.max(320, Math.round(params.height || 720));
  const overlaySessionId = `ov_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  let stagedInput: { inputId: string; inputPath: string } | null = null;
  let listenerHandle: PluginListenerHandle | null = null;
  let exportFinishedCleanly = false;
  const uploadedPaths: string[] = [];
  const overlayPayloads: NativeOverlayBridgePayload[] = [];

  try {
    let inputUri: string | undefined;
    let inputPath: string | undefined;

    if (isDirectAndroidUri(params.mediaUrl)) {
      inputUri = params.mediaUrl;
    } else {
      params.onStageChange?.('preparing');
      const response = await fetch(params.mediaUrl);
      if (!response.ok) {
        throw new Error('Seçilen video belleği okunamadı.');
      }
      const sourceBlob = await response.blob();
      stagedInput = await stageBlobForNativeExport(sourceBlob, params.fileName || 'clip.mp4');
      inputPath = stagedInput.inputPath;
    }

    params.onStageChange?.('overlays');
    const prepResult = await prepareOverlayBitmapsSequential({
      overlays: params.overlays,
      outputWidth: targetWidth,
      outputHeight: targetHeight,
      hasBottomWaveform: params.hasBottomWaveform,
      onProgress: params.onOverlayPrepProgress,
      onOverlayEncoded: async (meta, pngBase64) => {
        const saved = await NativeExportPlugin.saveTempOverlayPng({
          jobSessionId: overlaySessionId,
          overlayId: meta.id,
          data: pngBase64,
        });
        uploadedPaths.push(saved.overlayPath);
        overlayPayloads.push({
          overlayId: meta.id,
          overlayPath: saved.overlayPath,
          startMs: meta.startMs,
          endMs: meta.endMs,
          centerX: meta.centerX,
          centerY: meta.centerY,
          widthRatio: meta.widthRatio,
          heightRatio: meta.heightRatio,
        });
      },
    });

    if (overlayPayloads.length === 0) {
      throw new Error('Bindirilecek geçerli metin veya altyazı katmanı bulunamadı.');
    }

    params.onStageChange?.('encoding');
    if (params.onProgress) {
      listenerHandle = await NativeExportPlugin.addListener('nativeExportProgress', (event) => {
        params.onProgress?.(event);
      });
    }

    const result = await NativeExportPlugin.exportTrimmedClipWithOverlaysTest({
      inputUri,
      inputPath,
      startMs,
      endMs,
      width: targetWidth,
      height: targetHeight,
      fps: params.fps,
      saveToGallery: Boolean(params.saveToGallery),
      deleteInputAfter: Boolean(stagedInput),
      fileName: `wero-native-overlay-test-${Date.now()}.mp4`,
      overlaySessionId,
      overlays: overlayPayloads,
    });
    exportFinishedCleanly = true;

    const comparison = computeOverlayDurationComparison(
      result.elapsedMs,
      params.phase1BaselineMs
    );

    return {
      ...result,
      overlayMode: true,
      overlayCount: result.overlayCount ?? overlayPayloads.length,
      overlayLanes: result.overlayLanes ?? 1,
      overlayPathsCleaned: result.overlayPathsCleaned ?? true,
      overlayPrepElapsedMs: prepResult.prepElapsedMs,
      overlayTotalBytes: prepResult.totalPngBytes,
      phase1BaselineMs: comparison?.phase1BaselineMs ?? null,
      phaseDiffMs: comparison?.deltaMs ?? null,
      phaseDiffPercent: comparison?.deltaPercent ?? null,
    };
  } finally {
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => {});
    }
    if (stagedInput && !exportFinishedCleanly) {
      await NativeExportPlugin.cleanupTempInput({
        inputId: stagedInput.inputId,
        inputPath: stagedInput.inputPath,
      }).catch(() => {});
    }
    // Always guarantee temp overlay PNG cleanup on both success and failure
    if (uploadedPaths.length > 0 || overlaySessionId) {
      await NativeExportPlugin.cleanupTempOverlays({
        jobSessionId: overlaySessionId,
        overlayPaths: uploadedPaths,
      }).catch(() => {});
    }
  }
}

/**
 * Phase 3 safe template export runner:
 * - Always checks evaluateProjectNativeExportRoute() first.
 * - If ANY scene or project layer is not yet native-supported, returns 'js_fallback'
 *   immediately without crashing or producing a partial/mismatched video.
 * - Otherwise renders migrated templates sequentially via the exact existing canvas
 *   renderers (0x0 reset after every frame), streams PNGs to native cache, and
 *   runs Media3 OverlayEffect with guaranteed finally cleanup.
 */
export async function runNativePhase3TemplateTest(
  params: NativePhase3ExportTestParams
): Promise<NativePhase3RunOutcome> {
  const supported = isNativeExportSupported();
  const routeReport = evaluateProjectNativeExportRoute({
    scenes: params.scenes,
    settings: params.settings,
    mediaItems: params.mediaItems,
    isNativeAndroid: supported,
  });

  if (routeReport.route !== 'native_media3') {
    return {
      usedRoute: 'js_fallback',
      routeReport,
      result: null,
    };
  }

  const startMs = Math.max(0, Math.round(params.startMs));
  const endMs = Math.max(startMs + 500, Math.round(params.endMs));
  const targetWidth = Math.max(320, Math.round(params.width || 1280));
  const targetHeight = Math.max(320, Math.round(params.height || 720));
  const overlaySessionId = `p3_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  let stagedInput: { inputId: string; inputPath: string } | null = null;
  let listenerHandle: PluginListenerHandle | null = null;
  let exportFinishedCleanly = false;
  const uploadedPaths: string[] = [];
  const overlayPayloads: NativeOverlayBridgePayload[] = [];

  try {
    let inputUri: string | undefined;
    let inputPath: string | undefined;

    if (isDirectAndroidUri(params.mediaUrl)) {
      inputUri = params.mediaUrl;
    } else {
      params.onStageChange?.('preparing');
      const response = await fetch(params.mediaUrl);
      if (!response.ok) {
        throw new Error('Seçilen video belleği okunamadı.');
      }
      const sourceBlob = await response.blob();
      stagedInput = await stageBlobForNativeExport(sourceBlob, params.fileName || 'clip.mp4');
      inputPath = stagedInput.inputPath;
    }

    params.onStageChange?.('overlays');
    const prepTemplates = await prepareMigratedTemplateOverlaysSequential({
      scenes: params.scenes,
      settings: params.settings,
      outputWidth: targetWidth,
      outputHeight: targetHeight,
      clipStartMs: startMs,
      clipEndMs: endMs,
      maxTotalFrames: 12,
      onProgress: params.onOverlayPrepProgress,
      onOverlayEncoded: async (meta, pngBase64) => {
        const saved = await NativeExportPlugin.saveTempOverlayPng({
          jobSessionId: overlaySessionId,
          overlayId: meta.id,
          data: pngBase64,
        });
        uploadedPaths.push(saved.overlayPath);
        overlayPayloads.push({
          overlayId: meta.id,
          overlayPath: saved.overlayPath,
          startMs: meta.startMs,
          endMs: meta.endMs,
          centerX: meta.centerX,
          centerY: meta.centerY,
          widthRatio: meta.widthRatio,
          heightRatio: meta.heightRatio,
        });
      },
    });

    let totalPrepMs = prepTemplates.prepElapsedMs;
    let totalPngBytes = prepTemplates.totalPngBytes;

    // Optional transparent captions for fullscreen media (#1) templates
    if (prepTemplates.captionSpecs.length > 0) {
      const capPrep = await prepareOverlayBitmapsSequential({
        overlays: prepTemplates.captionSpecs,
        outputWidth: targetWidth,
        outputHeight: targetHeight,
        hasBottomWaveform: false,
        onOverlayEncoded: async (meta, pngBase64) => {
          const saved = await NativeExportPlugin.saveTempOverlayPng({
            jobSessionId: overlaySessionId,
            overlayId: meta.id,
            data: pngBase64,
          });
          uploadedPaths.push(saved.overlayPath);
          overlayPayloads.push({
            overlayId: meta.id,
            overlayPath: saved.overlayPath,
            startMs: meta.startMs,
            endMs: meta.endMs,
            centerX: meta.centerX,
            centerY: meta.centerY,
            widthRatio: meta.widthRatio,
            heightRatio: meta.heightRatio,
          });
        },
      });
      totalPrepMs += capPrep.prepElapsedMs;
      totalPngBytes += capPrep.totalPngBytes;
    }

    params.onStageChange?.('encoding');
    if (params.onProgress) {
      listenerHandle = await NativeExportPlugin.addListener('nativeExportProgress', (event) => {
        params.onProgress?.(event);
      });
    }

    const result =
      overlayPayloads.length > 0
        ? await NativeExportPlugin.exportTrimmedClipWithOverlaysTest({
            inputUri,
            inputPath,
            startMs,
            endMs,
            width: targetWidth,
            height: targetHeight,
            fps: params.fps,
            saveToGallery: Boolean(params.saveToGallery),
            deleteInputAfter: Boolean(stagedInput),
            fileName: `wero-native-phase3-${Date.now()}.mp4`,
            overlaySessionId,
            overlays: overlayPayloads,
          })
        : {
            ...(await NativeExportPlugin.exportTrimmedClipTest({
              inputUri,
              inputPath,
              startMs,
              endMs,
              width: targetWidth,
              height: targetHeight,
              fps: params.fps,
              saveToGallery: Boolean(params.saveToGallery),
              deleteInputAfter: Boolean(stagedInput),
              fileName: `wero-native-phase3-${Date.now()}.mp4`,
            })),
            overlayMode: true,
            overlayCount: 0,
            overlayLanes: 0,
            overlayPathsCleaned: true,
          };

    exportFinishedCleanly = true;

    const comparison = computeOverlayDurationComparison(
      result.elapsedMs,
      params.phase1BaselineMs
    );

    return {
      usedRoute: 'native_media3',
      routeReport,
      result: {
        ...result,
        overlayMode: true,
        overlayCount: result.overlayCount ?? overlayPayloads.length,
        overlayLanes: result.overlayLanes ?? 1,
        overlayPathsCleaned: result.overlayPathsCleaned ?? true,
        overlayPrepElapsedMs: totalPrepMs,
        overlayTotalBytes: totalPngBytes,
        phase1BaselineMs: comparison?.phase1BaselineMs ?? null,
        phaseDiffMs: comparison?.deltaMs ?? null,
        phaseDiffPercent: comparison?.deltaPercent ?? null,
      },
    };
  } finally {
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => {});
    }
    if (stagedInput && !exportFinishedCleanly) {
      await NativeExportPlugin.cleanupTempInput({
        inputId: stagedInput.inputId,
        inputPath: stagedInput.inputPath,
      }).catch(() => {});
    }
    if (uploadedPaths.length > 0 || overlaySessionId) {
      await NativeExportPlugin.cleanupTempOverlays({
        jobSessionId: overlaySessionId,
        overlayPaths: uploadedPaths,
      }).catch(() => {});
    }
  }
}

/**
 * Phase 4 smart render (lossless transmux) test runner:
 * - Uses official Android MediaExtractor / MediaMuxer to align to nearest SYNC_SAMPLE
 *   and copy packets without re-encoding whenever format/profile/resolution match.
 * - Falls back transparently to Media3 Transformer re-encode inside native code if
 *   any mismatch or excessive keyframe drift is detected.
 * - Never touches or alters user original media files; cleans temp staged inputs in finally.
 */
export async function runNativeSmartTransmuxTest(
  params: NativeSmartTransmuxTestParams
): Promise<NativeSmartTransmuxResult> {
  if (!isNativeExportSupported()) {
    throw new Error('Yalnızca Android cihazda kullanılabilir.');
  }

  const startMs = Math.max(0, Math.round(params.startMs));
  const endMs = Math.max(startMs + 500, Math.round(params.endMs));
  let stagedInput: { inputId: string; inputPath: string } | null = null;
  let listenerHandle: PluginListenerHandle | null = null;
  let exportFinishedCleanly = false;

  try {
    let inputUri: string | undefined;
    let inputPath: string | undefined;

    if (isDirectAndroidUri(params.mediaUrl)) {
      inputUri = params.mediaUrl;
    } else {
      params.onStageChange?.('preparing');
      const response = await fetch(params.mediaUrl);
      if (!response.ok) {
        throw new Error('Seçilen video belleği okunamadı.');
      }
      const sourceBlob = await response.blob();
      stagedInput = await stageBlobForNativeExport(sourceBlob, params.fileName || 'clip.mp4');
      inputPath = stagedInput.inputPath;
    }

    params.onStageChange?.('encoding');
    if (params.onProgress) {
      listenerHandle = await NativeExportPlugin.addListener('nativeExportProgress', (event) => {
        params.onProgress?.(event);
      });
    }

    const result = await NativeExportPlugin.exportSmartTransmuxTest({
      inputUri,
      inputPath,
      startMs,
      endMs,
      maxKeyframeDriftMs: params.maxKeyframeDriftMs ?? 1500,
      width: params.width,
      height: params.height,
      fps: params.fps,
      saveToGallery: Boolean(params.saveToGallery),
      deleteInputAfter: Boolean(stagedInput),
      fileName: `wero-native-transmux-test-${Date.now()}.mp4`,
      segments: params.segments,
    });
    exportFinishedCleanly = true;

    const comparison = computeOverlayDurationComparison(
      result.elapsedMs,
      params.phase1BaselineMs
    );

    return {
      ...result,
      usedTransmux: Boolean(result.usedTransmux),
      phase1BaselineMs: comparison?.phase1BaselineMs ?? null,
      phaseDiffMs: comparison?.deltaMs ?? null,
      phaseDiffPercent: comparison?.deltaPercent ?? null,
    };
  } finally {
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => {});
    }
    if (stagedInput && !exportFinishedCleanly) {
      await NativeExportPlugin.cleanupTempInput({
        inputId: stagedInput.inputId,
        inputPath: stagedInput.inputPath,
      }).catch(() => {});
    }
  }
}

export async function saveAndShareExportedVideo(
  blob: Blob,
  fileName: string
): Promise<NativeSaveResult> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return {
      isNativeAndroid: false,
      nativeUri: null,
      savedLocation: null,
    };
  }

  if (!blob || blob.size <= 0) {
    throw new Error('Dışa aktarılan video dosyası boş olduğu için galeriye kaydedilemedi.');
  }

  const mimeType = inferVideoMimeType(blob, fileName);
  let sessionId: string | null = null;
  let completed = false;
  let savedUri: string | null = null;
  let savedLocation: string | null = null;

  try {
    const opened = await MediaGalleryPlugin.openVideoStream({
      fileName,
      mimeType,
    });
    sessionId = opened.sessionId;

    const totalSize = blob.size;
    for (let offset = 0; offset < totalSize; offset += STREAM_CHUNK_BYTES) {
      const end = Math.min(totalSize, offset + STREAM_CHUNK_BYTES);
      const sliceBuffer = await blob.slice(offset, end).arrayBuffer();
      const encodedChunk = uint8ChunkToBase64(new Uint8Array(sliceBuffer));
      await MediaGalleryPlugin.writeVideoChunk({
        sessionId,
        data: encodedChunk,
      });
    }

    const finished = await MediaGalleryPlugin.finishVideoStream({ sessionId });
    completed = true;
    savedUri = finished.uri;
    savedLocation = finished.savedLocation;
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'Bilinmeyen depolama hatası';
    throw new Error(
      `Video cihaz galerisine kaydedilemedi: ${detail} Depolama alanını kontrol edin veya 720p çözünürlükle tekrar deneyin.`
    );
  } finally {
    if (sessionId && !completed) {
      await MediaGalleryPlugin.abortVideoStream({ sessionId }).catch(() => {});
    }
  }

  if (savedUri) {
    try {
      await Share.share({
        title: 'Wero Studio Video',
        text: fileName,
        url: savedUri,
        dialogTitle: 'Videoyu Kaydet veya Paylaş',
      });
    } catch {
      // User may dismiss the Android share sheet; file remains permanently saved in Gallery
    }
  }

  return {
    isNativeAndroid: true,
    nativeUri: savedUri,
    savedLocation,
  };
}

export async function reopenNativeVideoShare(nativeUri: string, fileName: string): Promise<void> {
  await Share.share({
    title: 'Wero Studio Video',
    text: fileName,
    url: nativeUri,
    dialogTitle: 'Videoyu Kaydet veya Paylaş',
  });
}

function inferImageMimeType(blob: Blob, fileName: string): string {
  const clean = (blob.type || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpeg' || clean === 'image/png' || clean === 'image/webp') {
    return clean;
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

/**
 * Memory-safe, streaming image saver for Android (Pictures/Wero Studio).
 * Sends fixed 256 KB chunks so giant Base64 strings never bloat WebView or native heap.
 */
export async function saveExportedImageToGallery(
  blob: Blob,
  fileName: string
): Promise<NativeSaveResult> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return {
      isNativeAndroid: false,
      nativeUri: null,
      savedLocation: null,
    };
  }

  if (!blob || blob.size <= 0) {
    throw new Error('Kaydedilecek kapak görseli boş.');
  }

  const mimeType = inferImageMimeType(blob, fileName);
  let sessionId: string | null = null;
  let completed = false;
  let savedUri: string | null = null;
  let savedLocation: string | null = null;

  try {
    const opened = await MediaGalleryPlugin.openImageStream({
      fileName,
      mimeType,
    });
    sessionId = opened.sessionId;

    const totalSize = blob.size;
    for (let offset = 0; offset < totalSize; offset += STREAM_CHUNK_BYTES) {
      const end = Math.min(totalSize, offset + STREAM_CHUNK_BYTES);
      const sliceBuffer = await blob.slice(offset, end).arrayBuffer();
      const encodedChunk = uint8ChunkToBase64(new Uint8Array(sliceBuffer));
      await MediaGalleryPlugin.writeImageChunk({
        sessionId,
        data: encodedChunk,
      });
    }

    const finished = await MediaGalleryPlugin.finishImageStream({ sessionId });
    completed = true;
    savedUri = finished.uri;
    savedLocation = finished.savedLocation;
    pushDiagnosticLog('INFO', 'THUMBNAIL', `Galeriye kaydedildi: ${savedLocation || fileName} (${totalSize} B)`);
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'Bilinmeyen depolama hatası';
    pushDiagnosticLog('ERROR', 'THUMBNAIL', `Galeriye kayıt başarısız: ${fileName}`, detail);
    throw new Error(`Kapak görseli cihaz galerisine kaydedilemedi: ${detail}`);
  } finally {
    if (sessionId && !completed) {
      await MediaGalleryPlugin.abortImageStream({ sessionId }).catch(() => {});
    }
  }

  return {
    isNativeAndroid: true,
    nativeUri: savedUri,
    savedLocation,
  };
}
