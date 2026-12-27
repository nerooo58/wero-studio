import { App } from '@capacitor/app';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { APP_PACKAGE_NAME, MANIFEST_CANDIDATE_URLS } from './config';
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

const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/nerooo58/wero-studio/releases/latest';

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

export function formatUpdaterErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const normalized = raw.trim();
  const lower = normalized.toLowerCase();

  if (
    !normalized ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('network request failed') ||
    lower.includes('unknownhostexception') ||
    lower.includes('connectexception') ||
    lower.includes('sockettimeoutexception') ||
    lower.includes('sslhandshakeexception')
  ) {
    return 'Güncelleme sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.';
  }

  return normalized;
}

function withCacheBust(baseUrl: string): string {
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}t=${Date.now()}`;
}

async function fetchManifestViaSimpleCorsGet(urls: string[]): Promise<RemoteReleaseManifest> {
  let lastError: Error | null = null;

  for (const requestUrl of urls) {
    try {
      // Custom headers (e.g. Cache-Control / Pragma) force CORS OPTIONS preflight and trigger
      // "Failed to fetch" in Android WebView & browsers. Keep this a simple CORS GET request.
      const response = await fetch(requestUrl, {
        method: 'GET',
        cache: 'no-store',
      });

      if (!response.ok) {
        lastError = new Error(`Güncelleme sunucusu yanıt vermedi (HTTP ${response.status}).`);
        continue;
      }

      const json: unknown = await response.json();
      return validateRemoteManifest(json);
    } catch (err) {
      lastError = new Error(formatUpdaterErrorMessage(err));
    }
  }

  throw (
    lastError ??
    new Error(
      'Güncelleme sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
    )
  );
}

async function fetchManifestFromGitHubApiFallback(): Promise<RemoteReleaseManifest> {
  const response = await fetch(GITHUB_LATEST_RELEASE_API, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Sürüm API yanıt vermedi (HTTP ${response.status}).`);
  }

  const release = (await response.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    assets?: Array<{ name?: string; browser_download_url?: string }>;
  };

  const tag = (release.tag_name || '').trim();
  const tagMatch = /^v?(\d+\.\d+\.\d+)(?:\+(\d+))?/i.exec(tag);
  if (!tagMatch) {
    throw new Error('GitHub sürüm etiketi okunamadı.');
  }

  const version = tagMatch[1];
  const versionCode = tagMatch[2] ? Number.parseInt(tagMatch[2], 10) : 1;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const apkAsset = assets.find(
    (asset) =>
      typeof asset.name === 'string' &&
      asset.name.toLowerCase().endsWith('.apk') &&
      typeof asset.browser_download_url === 'string' &&
      asset.browser_download_url.startsWith('https://')
  );

  if (!apkAsset?.browser_download_url) {
    throw new Error('Son sürümde APK dosyası bulunamadı.');
  }

  const bodyText = typeof release.body === 'string' ? release.body : '';
  const shaMatch = /([a-f0-9]{64})/i.exec(bodyText);

  return validateRemoteManifest({
    packageName: APP_PACKAGE_NAME,
    version,
    versionCode,
    apkUrl: apkAsset.browser_download_url,
    sha256: shaMatch ? shaMatch[1].toLowerCase() : '',
    releaseNotes: release.name?.trim() || `Wero Studio v${version}`,
  });
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const current = await getInstalledVersionInfo();
  const bustedUrls = MANIFEST_CANDIDATE_URLS.map(withCacheBust);
  let lastError: Error | null = null;

  // On native Android, fetch manifests natively via HttpURLConnection to bypass WebView CORS
  if (current.isNativeAndroid) {
    try {
      const nativeRes = await UpdaterPlugin.fetchManifest({ urls: bustedUrls });
      const parsed: unknown = JSON.parse(nativeRes.jsonText);
      const remote = validateRemoteManifest(parsed);
      return {
        hasUpdate: remote.versionCode > current.versionCode,
        current,
        remote,
      };
    } catch (err) {
      lastError = new Error(formatUpdaterErrorMessage(err));
    }
  }

  // Fallback / Web path: simple CORS GET without custom preflight headers
  try {
    const remote = await fetchManifestViaSimpleCorsGet(bustedUrls);
    return {
      hasUpdate: remote.versionCode > current.versionCode,
      current,
      remote,
    };
  } catch (err) {
    lastError = new Error(formatUpdaterErrorMessage(err));
  }

  // Final resilient fallback: GitHub Releases API
  try {
    const remote = await fetchManifestFromGitHubApiFallback();
    return {
      hasUpdate: remote.versionCode > current.versionCode,
      current,
      remote,
    };
  } catch {
    throw (
      lastError ??
      new Error(
        'Güncelleme sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
      )
    );
  }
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
  } catch (err) {
    throw new Error(formatUpdaterErrorMessage(err));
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
