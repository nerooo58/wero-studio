import { App } from '@capacitor/app';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { APP_PACKAGE_NAME, FALLBACK_LATEST_JSON_URL, LATEST_JSON_URL } from './config';
import { DownloadProgressEvent, UpdaterPlugin } from './nativeUpdater';

export interface InstalledVersionInfo {
  packageName: string;
  version: string;
  versionCode: number;
  isNativeAndroid: boolean;
}

export interface RemoteReleaseManifest {
  packageName: string;
  version: string;
  versionCode: number;
  apkUrl: string;
  sha256: string;
  releaseNotes: string;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  current: InstalledVersionInfo;
  remote: RemoteReleaseManifest;
}

export async function getInstalledVersionInfo(): Promise<InstalledVersionInfo> {
  const isNativeAndroid =
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  if (isNativeAndroid) {
    try {
      const info = await App.getInfo();
      const parsedBuild = Number.parseInt(info.build || '', 10);
      return {
        packageName: info.id || APP_PACKAGE_NAME,
        version: info.version || __APP_VERSION__,
        versionCode: Number.isFinite(parsedBuild) ? parsedBuild : __APP_VERSION_CODE__,
        isNativeAndroid: true,
      };
    } catch {
      // Fallback to compile-time constants from package.json
    }
  }

  return {
    packageName: APP_PACKAGE_NAME,
    version: __APP_VERSION__,
    versionCode: __APP_VERSION_CODE__,
    isNativeAndroid,
  };
}

function validateRemoteManifest(raw: unknown): RemoteReleaseManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Güncelleme verisi geçersiz biçimde.');
  }
  const obj = raw as Record<string, unknown>;
  const packageName = typeof obj.packageName === 'string' ? obj.packageName.trim() : '';
  const version = typeof obj.version === 'string' ? obj.version.trim() : '';
  const versionCode =
    typeof obj.versionCode === 'number'
      ? obj.versionCode
      : Number.parseInt(String(obj.versionCode ?? ''), 10);
  const apkUrl = typeof obj.apkUrl === 'string' ? obj.apkUrl.trim() : '';
  const sha256 = typeof obj.sha256 === 'string' ? obj.sha256.trim().toLowerCase() : '';
  const releaseNotes =
    typeof obj.releaseNotes === 'string' ? obj.releaseNotes.trim() : '';

  if (packageName !== APP_PACKAGE_NAME) {
    throw new Error('Paket kimliği eşleşmiyor.');
  }
  if (!version || !Number.isFinite(versionCode) || versionCode < 1) {
    throw new Error('Sürüm bilgisi eksik veya hatalı.');
  }
  if (!apkUrl.startsWith('https://')) {
    throw new Error('Geçerli bir HTTPS APK bağlantısı bulunamadı.');
  }

  return {
    packageName,
    version,
    versionCode,
    apkUrl,
    sha256,
    releaseNotes,
  };
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const current = await getInstalledVersionInfo();
  const candidates = [FALLBACK_LATEST_JSON_URL, LATEST_JSON_URL];
  let lastError: Error | null = null;

  for (const baseUrl of candidates) {
    const separator = baseUrl.includes('?') ? '&' : '?';
    const requestUrl = `${baseUrl}${separator}t=${Date.now()}`;
    try {
      const response = await fetch(requestUrl, {
        method: 'GET',
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-store',
          Pragma: 'no-cache',
        },
      });

      if (!response.ok) {
        lastError = new Error(`Güncelleme sunucusu yanıt vermedi (HTTP ${response.status}).`);
        continue;
      }

      const json: unknown = await response.json();
      const remote = validateRemoteManifest(json);
      return {
        hasUpdate: remote.versionCode > current.versionCode,
        current,
        remote,
      };
    } catch (err) {
      lastError =
        err instanceof Error
          ? err
          : new Error('Güncelleme bilgisi alınamadı.');
    }
  }

  throw lastError ?? new Error('Güncelleme sunucusuna ulaşılamadı.');
}

export async function computeWebSha256(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function downloadAndInstallUpdate(
  manifest: RemoteReleaseManifest,
  onProgress: (event: DownloadProgressEvent) => void
): Promise<{ status: 'installer_launched' | 'needs_permission'; filePath: string }> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    throw new Error('APK kurulumu yalnızca Android cihazlarda çalıştırılabilir.');
  }

  let listener: PluginListenerHandle | null = null;
  try {
    listener = await UpdaterPlugin.addListener('downloadProgress', onProgress);
    const result = await UpdaterPlugin.downloadAndInstallApk({
      url: manifest.apkUrl,
      sha256: manifest.sha256,
      fileName: `wero-studio-v${manifest.version}-${manifest.versionCode}.apk`,
    });
    return {
      status: result.status,
      filePath: result.filePath,
    };
  } finally {
    if (listener) {
      await listener.remove().catch(() => {});
    }
  }
}

export async function openInstallPermissionSettings(): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    await UpdaterPlugin.openInstallPermissionSettings();
  }
}

export async function retryInstallDownloadedApk(
  filePath: string
): Promise<'installer_launched' | 'needs_permission'> {
  const res = await UpdaterPlugin.installDownloadedApk({ filePath });
  return res.status;
}
