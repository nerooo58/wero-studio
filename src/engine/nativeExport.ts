import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export interface NativeSaveResult {
  isNativeAndroid: boolean;
  nativeUri: string | null;
  savedLocation: string | null;
}

function arrayBufferToBase64Chunked(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode.apply(null, slice as unknown as number[]);
  }
  return btoa(binary);
}

async function blobToBase64Safe(blob: Blob): Promise<string> {
  // Prefer chunked encoding for medium files to avoid WebView FileReader dataURL doubling
  if (blob.size > 0 && blob.size <= 35 * 1024 * 1024) {
    try {
      const buf = await blob.arrayBuffer();
      return arrayBufferToBase64Chunked(buf);
    } catch {
      // Fall back to FileReader below
    }
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Video verisi dönüştürülemedi.'));
        return;
      }
      resolve(dataUrl.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Video dosyası okunamadı.'));
    reader.readAsDataURL(blob);
  });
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

  let base64Data = '';
  try {
    base64Data = await blobToBase64Safe(blob);
  } catch {
    throw new Error(
      'Video dosyası cihaz belleği için çok büyük oldu. 720p çözünürlükle tekrar dışa aktarmayı deneyin.'
    );
  }
  const relativePath = `WeroStudio/${fileName}`;

  let savedUri: string | null = null;
  let savedLocation: string | null = null;

  // Try public Documents/WeroStudio first, fall back to app Cache/WeroStudio if restricted
  try {
    const res = await Filesystem.writeFile({
      path: relativePath,
      data: base64Data,
      directory: Directory.Documents,
      recursive: true,
    });
    savedUri = res.uri;
    savedLocation = `Belgeler/${relativePath}`;
  } catch {
    const res = await Filesystem.writeFile({
      path: relativePath,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    savedUri = res.uri;
    savedLocation = `Önbellek/${relativePath}`;
  } finally {
    base64Data = '';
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
      // User may dismiss the Android share sheet; file remains saved at savedUri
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
