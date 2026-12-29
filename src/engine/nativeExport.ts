import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { Share } from '@capacitor/share';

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
}

export type NativeTestStage = 'preparing' | 'encoding';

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

interface MediaGalleryPluginInterface {
  openVideoStream(options: { fileName: string; mimeType: string }): Promise<{ sessionId: string }>;
  writeVideoChunk(options: { sessionId: string; data: string }): Promise<{ bytesWritten: number }>;
  finishVideoStream(options: { sessionId: string }): Promise<{
    uri: string;
    savedLocation: string;
    bytesWritten: number;
  }>;
  abortVideoStream(options: { sessionId: string }): Promise<{ aborted: boolean }>;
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

function isDirectAndroidUri(url: string): boolean {
  return url.startsWith('file://') || url.startsWith('content://');
}

async function stageBlobForNativeExport(blob: Blob, fileName: string): Promise<{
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

    for (let offset = 0; offset < totalSize; offset += STREAM_CHUNK_BYTES) {
      const end = Math.min(totalSize, offset + STREAM_CHUNK_BYTES);
      const sliceBuffer = await blob.slice(offset, end).arrayBuffer();
      const encodedChunk = uint8ChunkToBase64(new Uint8Array(sliceBuffer));
      await NativeExportPlugin.writeTempInputChunk({
        inputId,
        data: encodedChunk,
      });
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
