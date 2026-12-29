import { Capacitor, registerPlugin } from '@capacitor/core';
import { Share } from '@capacitor/share';

export interface NativeSaveResult {
  isNativeAndroid: boolean;
  nativeUri: string | null;
  savedLocation: string | null;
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

const MediaGalleryPlugin = registerPlugin<MediaGalleryPluginInterface>('MediaGallery');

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
