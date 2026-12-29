import { App } from '@capacitor/app';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import {
  APP_PACKAGE_NAME,
  GITHUB_LATEST_RELEASE_API,
  MANIFEST_CANDIDATE_URLS,
  WEB_CORS_MANIFEST_URLS,
} from './config';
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

const SHA256_REGEX = /^[a-f0-9]{64}$/i;

function isValidHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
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
  if (!isValidHttpsUrl(apkUrl)) {
    throw new Error('Yalnızca güvenli HTTPS APK bağlantıları kabul edilir.');
  }
  if (!SHA256_REGEX.test(sha256)) {
    throw new Error(
      'Güncelleme doğrulama kodu (SHA-256) eksik veya geçersiz. Güvenlik nedeniyle güncelleme reddedildi.'
    );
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

export function pickBestManifest(candidates: RemoteReleaseManifest[]): RemoteReleaseManifest {
  if (candidates.length === 0) {
    throw new Error(
      'Güncelleme sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
    );
  }

  const sorted = [...candidates].sort((a, b) => {
    if (b.versionCode !== a.versionCode) {
      return b.versionCode - a.versionCode;
    }
    const aHasSha = SHA256_REGEX.test(a.sha256) ? 1 : 0;
    const bHasSha = SHA256_REGEX.test(b.sha256) ? 1 : 0;
    if (bHasSha !== aHasSha) {
      return bHasSha - aHasSha;
    }
    const aHasNotes = a.releaseNotes.length > 0 ? 1 : 0;
    const bHasNotes = b.releaseNotes.length > 0 ? 1 : 0;
    return bHasNotes - aHasNotes;
  });

  const best = sorted[0];
  if (!SHA256_REGEX.test(best.sha256)) {
    const sameVersionWithSha = sorted.find(
      (item) => item.versionCode === best.versionCode && SHA256_REGEX.test(item.sha256)
    );
    if (sameVersionWithSha) {
      return sameVersionWithSha;
    }
  }
  return best;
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

export function parseGitHubReleasePayload(raw: unknown): RemoteReleaseManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('GitHub sürüm verisi okunamadı.');
  }

  const release = raw as {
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
      isValidHttpsUrl(asset.browser_download_url)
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

async function fetchSingleManifestViaSimpleCorsGet(url: string): Promise<RemoteReleaseManifest> {
  // Custom headers (e.g. Cache-Control / Pragma) force CORS OPTIONS preflight and trigger
  // "Failed to fetch" in Android WebView & browsers. Keep this a simple CORS GET request.
  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Güncelleme sunucusu yanıt vermedi (HTTP ${response.status}).`);
  }

  const json: unknown = await response.json();
  return validateRemoteManifest(json);
}

async function fetchManifestFromGitHubApiFallback(): Promise<RemoteReleaseManifest> {
  const response = await fetch(withCacheBust(GITHUB_LATEST_RELEASE_API), {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Sürüm API yanıt vermedi (HTTP ${response.status}).`);
  }

  const json: unknown = await response.json();
  return parseGitHubReleasePayload(json);
}

function collectSettledManifests(
  results: PromiseSettledResult<RemoteReleaseManifest>[]
): { manifests: RemoteReleaseManifest[]; lastError: Error | null } {
  const manifests: RemoteReleaseManifest[] = [];
  let lastError: Error | null = null;

  for (const result of results) {
    if (result.status === 'fulfilled') {
      manifests.push(result.value);
    } else {
      lastError = new Error(formatUpdaterErrorMessage(result.reason));
    }
  }

  return { manifests, lastError };
}

async function fetchSingleNativeManifest(
  url: string,
  parser: (json: unknown) => RemoteReleaseManifest
): Promise<RemoteReleaseManifest> {
  // Call the native plugin with one URL per invocation so even older installed APKs
  // (whose native loop stops at the first HTTP 200) cannot mask a newer release behind a CDN cache.
  const nativeRes = await UpdaterPlugin.fetchManifest({ urls: [url] });
  const parsed: unknown = JSON.parse(nativeRes.jsonText);
  return parser(parsed);
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const current = await getInstalledVersionInfo();
  let lastError: Error | null = null;

  // On native Android, query all sources natively via HttpURLConnection to bypass WebView CORS
  // and prevent stale raw/jsDelivr caches from hiding a newer GitHub Release.
  if (current.isNativeAndroid) {
    const nativeTasks = [
      ...MANIFEST_CANDIDATE_URLS.map((url) =>
        fetchSingleNativeManifest(withCacheBust(url), validateRemoteManifest)
      ),
      fetchSingleNativeManifest(withCacheBust(GITHUB_LATEST_RELEASE_API), parseGitHubReleasePayload),
    ];
    const settled = await Promise.allSettled(nativeTasks);
    const { manifests, lastError: nativeError } = collectSettledManifests(settled);
    if (manifests.length > 0) {
      const remote = pickBestManifest(manifests);
      return {
        hasUpdate: remote.versionCode > current.versionCode,
        current,
        remote,
      };
    }
    lastError = nativeError;
  }

  // Fallback / Web path: simple CORS GET across CORS-compatible manifests + GitHub Releases API
  const webTasks = [
    ...WEB_CORS_MANIFEST_URLS.map((url) =>
      fetchSingleManifestViaSimpleCorsGet(withCacheBust(url))
    ),
    fetchManifestFromGitHubApiFallback(),
  ];
  const webSettled = await Promise.allSettled(webTasks);
  const { manifests: webManifests, lastError: webError } = collectSettledManifests(webSettled);

  if (webManifests.length > 0) {
    const remote = pickBestManifest(webManifests);
    return {
      hasUpdate: remote.versionCode > current.versionCode,
      current,
      remote,
    };
  }

  throw (
    webError ??
    lastError ??
    new Error(
      'Güncelleme sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
    )
  );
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
  if (!isValidHttpsUrl(manifest.apkUrl)) {
    throw new Error('Yalnızca güvenli HTTPS APK bağlantıları kabul edilir.');
  }
  const normalizedSha256 = (manifest.sha256 || '').trim().toLowerCase();
  if (!SHA256_REGEX.test(normalizedSha256)) {
    throw new Error(
      'Güncelleme doğrulama kodu (SHA-256) eksik veya geçersiz. Güvenlik nedeniyle kurulum reddedildi.'
    );
  }

  let listener: PluginListenerHandle | null = null;
  try {
    listener = await UpdaterPlugin.addListener('downloadProgress', onProgress);
    const result = await UpdaterPlugin.downloadAndInstallApk({
      url: manifest.apkUrl,
      sha256: normalizedSha256,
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
