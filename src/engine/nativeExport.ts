import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export interface NativeSaveResult {
  isNativeAndroid: boolean;
  nativeUri: string | null;
  savedLocation: string | null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Video verisi base64 biçimine dönüştürülemedi.'));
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

  const base64Data = await blobToBase64(blob);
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
