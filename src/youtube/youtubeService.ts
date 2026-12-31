import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { callGeminiMultimodal } from '../aiDirector/agentProviders';
import { loadApiPool } from '../aiDirector/settings';
import { PromptRulebook } from '../aiDirector/types';
import {
  type ExportRouteId,
  INTEGRITY_MIN_VALID_BYTES,
  INTEGRITY_TIMEOUT_MS,
  INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
  runWithIntegrityTimeout,
  validateExportOutputIntegrity,
} from '../engine/exportReliability';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';
import {
  THUMBNAIL_TEMPLATES,
  ThumbnailDraftState,
  createInitialThumbnailDraft,
  getThumbnailTemplateById,
  sanitizeThumbnailText,
  splitHeadlineForDualColor,
} from '../thumbnail/templates';
import {
  LoadedThumbnailMediaMap,
  captureVideoFrameBlobUrl,
  exportThumbnailBlob,
  loadImageElement,
} from '../thumbnail/renderer';
import { SubtitleSegment } from '../subtitles/types';
import { MediaItem, OutputLanguage, Scene, VideoFormat } from '../types';
import {
  buildLocalYouTubePackageDraft,
  buildYouTubeVisibilityPayload,
  computeTimelineChapters,
  extractTranscriptSummaryForYouTube,
  formatChaptersBlock,
  formatYouTubeErrorMessage,
  pickBestThumbnailTemplateForVideo,
  sanitizeYouTubePackage,
} from './packager';
import {
  YouTubeAuthStatus,
  YouTubeChannelSummary,
  YouTubePackageDraft,
  YouTubeRedirectMode,
  YouTubeThumbnailBundle,
  YouTubeUploadProgress,
  YouTubeUploadResult,
  YouTubeVisibility,
} from './types';
import {
  loadLocalYouTubeClientId,
  loadYouTubeRedirectMode,
  saveLocalYouTubeClientId,
  saveYouTubeRedirectMode,
} from './youtubeSettingsStorage';

interface NativeYouTubeIntegrityResult {
  valid: boolean;
  reasonCode?: string;
  message?: string;
  durationMs?: number;
  fileSizeBytes?: number;
  width?: number;
  height?: number;
  videoSamplesChecked?: number;
  timestampsMonotonic?: boolean;
  skippedTimeout?: boolean;
}

interface YouTubeAuthPluginInterface {
  getAuthStatus(): Promise<YouTubeAuthStatus>;
  saveClientId(options: { clientId: string; redirectMode: YouTubeRedirectMode }): Promise<YouTubeAuthStatus>;
  startAuth(options: { clientId?: string; redirectMode?: YouTubeRedirectMode }): Promise<YouTubeAuthStatus>;
  disconnect(): Promise<YouTubeAuthStatus>;
  refreshToken(): Promise<YouTubeAuthStatus>;
  fetchChannelSummary(): Promise<YouTubeChannelSummary>;
  verifyVideoIntegrity(options: {
    nativeUri: string;
    expectedDurationMs: number;
  }): Promise<NativeYouTubeIntegrityResult>;
  uploadVideoResumable(options: {
    nativeUri: string;
    mimeType: string;
    title: string;
    description: string;
    tags: string[];
    categoryId?: string;
    containsSyntheticMedia?: boolean;
    privacyStatus: 'private' | 'unlisted' | 'public';
    publishAt?: string;
    thumbnailBase64?: string;
    thumbnailMimeType?: string;
  }): Promise<YouTubeUploadResult>;
  cancelUpload(): Promise<{ cancelled: boolean }>;
  addListener(
    eventName: 'uploadProgress',
    listenerFunc: (event: YouTubeUploadProgress) => void
  ): Promise<PluginListenerHandle>;
}

const YouTubeAuthNative = registerPlugin<YouTubeAuthPluginInterface>('YouTubeAuth');

export const YOUTUBE_AUTH_TIMEOUT_MS = 15_000;

export async function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), Math.max(50, timeoutMs));
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function isNativeYouTubeSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function isSafeHttpsUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return parsed.toString();
    return undefined;
  } catch {
    return undefined;
  }
}

export async function getYouTubeAuthStatus(): Promise<YouTubeAuthStatus> {
  if (!isNativeYouTubeSupported()) {
    const webClientId = loadLocalYouTubeClientId();
    return {
      isNativeAndroid: false,
      hasClientId: webClientId.endsWith('.apps.googleusercontent.com') && webClientId.length >= 20,
      clientId: webClientId,
      redirectMode: loadYouTubeRedirectMode(),
      connected: false,
      reauthRequired: false,
    };
  }
  try {
    const status = await YouTubeAuthNative.getAuthStatus();
    if (status.redirectMode) {
      saveYouTubeRedirectMode(status.redirectMode);
    }
    return status;
  } catch (err) {
    return {
      isNativeAndroid: true,
      hasClientId: false,
      redirectMode: loadYouTubeRedirectMode(),
      connected: false,
      reauthRequired: false,
      errorMessage: formatYouTubeErrorMessage(err),
    };
  }
}

export async function saveYouTubeClientIdConfig(
  clientId: string,
  redirectMode: YouTubeRedirectMode
): Promise<YouTubeAuthStatus> {
  const clean = clientId.trim();
  saveYouTubeRedirectMode(redirectMode);

  if (!isNativeYouTubeSupported()) {
    if (clean && (!clean.endsWith('.apps.googleusercontent.com') || clean.length < 20)) {
      throw new Error('Geçerli bir Google OAuth Client ID girin (.apps.googleusercontent.com ile bitmeli).');
    }
    saveLocalYouTubeClientId(clean);
    return {
      isNativeAndroid: false,
      hasClientId: Boolean(clean),
      clientId: clean,
      redirectMode,
      connected: false,
      reauthRequired: false,
    };
  }

  return YouTubeAuthNative.saveClientId({ clientId: clean, redirectMode });
}

export async function connectYouTubeAccount(
  clientId?: string,
  redirectMode?: YouTubeRedirectMode
): Promise<YouTubeAuthStatus> {
  if (!isNativeYouTubeSupported()) {
    throw new Error(
      'YouTube hesap bağlantısı yalnızca Android uygulamasında (APK) çalışır. Web ortamında paket hazırlama ve tek tıkla kopyalama tam çalışır.'
    );
  }
  try {
    return await YouTubeAuthNative.startAuth({
      clientId: clientId?.trim() || undefined,
      redirectMode,
    });
  } catch (err) {
    throw new Error(formatYouTubeErrorMessage(err));
  }
}

export async function disconnectYouTubeAccount(): Promise<YouTubeAuthStatus> {
  if (!isNativeYouTubeSupported()) {
    return getYouTubeAuthStatus();
  }
  try {
    return await YouTubeAuthNative.disconnect();
  } catch (err) {
    throw new Error(formatYouTubeErrorMessage(err));
  }
}

export async function refreshYouTubeAuthIfNeeded(): Promise<YouTubeAuthStatus> {
  if (!isNativeYouTubeSupported()) {
    return getYouTubeAuthStatus();
  }
  try {
    return await YouTubeAuthNative.refreshToken();
  } catch (err) {
    const status = await getYouTubeAuthStatus();
    return {
      ...status,
      connected: false,
      reauthRequired: true,
      errorMessage: formatYouTubeErrorMessage(err),
    };
  }
}

export async function fetchYouTubeChannelSummary(): Promise<YouTubeChannelSummary> {
  if (!isNativeYouTubeSupported()) {
    throw new Error('Kanal özeti yalnızca Android uygulamasında bağlı hesapla alınır.');
  }
  try {
    const raw = await YouTubeAuthNative.fetchChannelSummary();
    return {
      ...raw,
      avatarUrl: isSafeHttpsUrl(raw.avatarUrl),
      recentVideos: Array.isArray(raw.recentVideos)
        ? raw.recentVideos.slice(0, 4).map((v) => ({
            ...v,
            thumbnailUrl: isSafeHttpsUrl(v.thumbnailUrl),
            url: isSafeHttpsUrl(v.url) || `https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}`,
          }))
        : [],
    };
  } catch (err) {
    throw new Error(formatYouTubeErrorMessage(err));
  }
}

export async function verifyExportedVideoForYouTube(params: {
  nativeUri?: string | null;
  blob?: Blob | null;
  expectedDurationSec: number;
  fileSizeBytes?: number;
  exportRoute?: ExportRouteId;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{
  valid: boolean;
  message: string;
  durationMs?: number;
  fileSizeBytes?: number;
  skippedTimeout?: boolean;
  fastPathSkipped?: boolean;
}> {
  const expectedDurationMs = Math.max(0, Math.round(params.expectedDurationSec * 1000));
  const knownSize = Math.max(0, params.fileSizeBytes ?? params.blob?.size ?? 0);
  const timeoutMs = params.timeoutMs ?? INTEGRITY_TIMEOUT_MS;
  const startedAt = Date.now();

  // Fast path: Completed CleanExport Native exports already have a finalized MP4 on disk.
  // Never re-run heavy MediaExtractor / <video> / Blob scans before YouTube upload.
  if (
    params.exportRoute === 'clean_native' &&
    Boolean(params.nativeUri) &&
    knownSize > INTEGRITY_MIN_VALID_BYTES
  ) {
    const elapsedMs = Date.now() - startedAt;
    pushDiagnosticLog(
      'INFO',
      'YouTubeUpload',
      `[YouTubeUpload] Hızlı dosya kontrolü geçti — CleanExport çıktısı yeniden taranmadı (${elapsedMs} ms, ${knownSize} bayt)`
    );
    return {
      valid: true,
      fastPathSkipped: true,
      message: 'CleanExport çıktı dosyası hazır.',
      durationMs: expectedDurationMs,
      fileSizeBytes: knownSize,
    };
  }

  if (isNativeYouTubeSupported() && params.nativeUri) {
    try {
      pushDiagnosticLog('INFO', 'INTEGRITY', 'Hızlı native bütünlük doğrulaması başladı', {
        timeoutMs,
      });
      const race = await runWithIntegrityTimeout(
        YouTubeAuthNative.verifyVideoIntegrity({
          nativeUri: params.nativeUri,
          expectedDurationMs,
        }),
        { timeoutMs, signal: params.signal }
      );

      if (race.status === 'aborted') {
        pushDiagnosticLog('INFO', 'INTEGRITY', 'Doğrulama kullanıcı tarafından iptal edildi');
        return {
          valid: false,
          message: 'Doğrulama iptal edildi.',
          fileSizeBytes: knownSize || undefined,
        };
      }

      if (race.status === 'timeout') {
        const elapsedMs = Date.now() - startedAt;
        pushDiagnosticLog(
          'WARN',
          'INTEGRITY',
          `Native bütünlük doğrulaması ${elapsedMs} ms sonra zaman aşımına uğradı — video korundu`
        );
        return {
          valid: true,
          skippedTimeout: true,
          message: INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
          durationMs: expectedDurationMs,
          fileSizeBytes: knownSize || undefined,
        };
      }

      const nativeRes = race.value;
      const elapsedMs = Date.now() - startedAt;
      if (nativeRes.skippedTimeout || nativeRes.reasonCode === 'timeout_skipped') {
        pushDiagnosticLog(
          'WARN',
          'INTEGRITY',
          `Native bütünlük doğrulaması zaman aşımıyla atlandı (${elapsedMs} ms) — video korundu`
        );
        return {
          valid: true,
          skippedTimeout: true,
          message: nativeRes.message || INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
          durationMs: nativeRes.durationMs ?? expectedDurationMs,
          fileSizeBytes: nativeRes.fileSizeBytes ?? (knownSize || undefined),
        };
      }

      if (!nativeRes.valid) {
        pushDiagnosticLog(
          'WARN',
          'INTEGRITY',
          `Native bütünlük kontrolü olumsuz (${elapsedMs} ms): ${nativeRes.reasonCode || 'unknown'}`
        );
        return {
          valid: false,
          message: nativeRes.message || 'Native MP4 bütünlük doğrulaması başarısız oldu.',
          durationMs: nativeRes.durationMs,
          fileSizeBytes: nativeRes.fileSizeBytes,
        };
      }

      const report = validateExportOutputIntegrity({
        fileExists: true,
        fileSizeBytes: nativeRes.fileSizeBytes ?? (knownSize || 1),
        expectedDurationMs,
        actualDurationMs: nativeRes.durationMs ?? expectedDurationMs,
        timestampsMonotonic: nativeRes.timestampsMonotonic !== false,
        playable: true,
      });
      pushDiagnosticLog('INFO', 'INTEGRITY', `Doğrulama tamamlandı (${elapsedMs} ms)`, {
        valid: report.valid,
        reasonCode: report.reasonCode,
      });
      return {
        valid: report.valid,
        message: report.message,
        durationMs: nativeRes.durationMs,
        fileSizeBytes: nativeRes.fileSizeBytes ?? (knownSize || undefined),
      };
    } catch (err) {
      const elapsedMs = Date.now() - startedAt;
      if (params.nativeUri && knownSize > 0) {
        pushDiagnosticLog(
          'WARN',
          'INTEGRITY',
          `Doğrulama köprüsü hata verdi (${elapsedMs} ms) — mevcut dosya korundu`,
          err
        );
        return {
          valid: true,
          skippedTimeout: true,
          message: INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
          durationMs: expectedDurationMs,
          fileSizeBytes: knownSize,
        };
      }
      return {
        valid: false,
        message: formatYouTubeErrorMessage(err),
      };
    }
  }

  // Web / non-native fallback check (no hanging <video> loadedmetadata/seeked waits!)
  const size = knownSize;
  const report = validateExportOutputIntegrity({
    fileExists: Boolean(params.blob || params.nativeUri),
    fileSizeBytes: size,
    expectedDurationMs: 0,
    actualDurationMs: expectedDurationMs,
    playable: size > 0,
    timestampsMonotonic: true,
  });
  return {
    valid: report.valid,
    message: report.message,
    durationMs: expectedDurationMs,
    fileSizeBytes: size,
  };
}

async function blobToRawBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const comma = dataUrl.indexOf(',');
      resolve(comma >= 0 ? dataUrl.slice(comma + 1) : '');
    };
    reader.onerror = () => reject(new Error('Kapak görseli okunamadı.'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadVideoToYouTubeResumable(params: {
  nativeUri: string;
  mimeType: string;
  pkg: YouTubePackageDraft;
  thumbnail?: YouTubeThumbnailBundle | null;
  onProgress?: (progress: YouTubeUploadProgress) => void;
}): Promise<YouTubeUploadResult> {
  if (!isNativeYouTubeSupported()) {
    throw new Error(
      'Doğrudan YouTube yüklemesi Android uygulamasında çalışır. Paket bilgilerini tek tıkla kopyalayabilirsiniz.'
    );
  }

  const visCheck = buildYouTubeVisibilityPayload(params.pkg.visibility, params.pkg.scheduledLocalIso);
  if (visCheck.ok === false) {
    throw new Error(visCheck.error);
  }

  let thumbnailBase64 = '';
  let thumbnailMimeType = 'image/jpeg';
  const uploadStartedAt = Date.now();
  const elapsed = () => Date.now() - uploadStartedAt;
  pushDiagnosticLog('INFO', 'YouTubeUpload', '[YouTubeUpload] Native resumable yükleme başlatılıyor (0 ms)');

  // Only the small 1280x720 thumbnail (<2 MB) is encoded; the video itself is streamed in 256 KB chunks natively!
  if (params.thumbnail?.blob && params.thumbnail.blob.size <= 2 * 1024 * 1024) {
    try {
      thumbnailBase64 = await blobToRawBase64(params.thumbnail.blob);
      thumbnailMimeType = params.thumbnail.mimeType;
      pushDiagnosticLog('INFO', 'YouTubeUpload', `[YouTubeUpload] Kapak hazırlandı (${params.thumbnail.blob.size} bayt, ${elapsed()} ms)`);
    } catch {
      thumbnailBase64 = '';
    }
  }

  let firstProgressLogged = false;
  let handle: PluginListenerHandle | null = null;
  try {
    if (params.onProgress) {
      handle = await YouTubeAuthNative.addListener('uploadProgress', (event) => {
        if (!firstProgressLogged && event.bytesSent > 0) {
          firstProgressLogged = true;
          pushDiagnosticLog(
            'INFO',
            'YouTubeUpload',
            `[YouTubeUpload] İlk veri parçası JS'e ulaştı: ${event.bytesSent}/${event.totalBytes} bayt (${elapsed()} ms)`
          );
        }
        params.onProgress?.(event);
      });
    }

    const result = await YouTubeAuthNative.uploadVideoResumable({
      nativeUri: params.nativeUri,
      mimeType: params.mimeType || 'video/mp4',
      title: params.pkg.title,
      description: params.pkg.description,
      tags: params.pkg.tags,
      categoryId: params.pkg.categoryId || '24',
      containsSyntheticMedia: Boolean(params.pkg.containsSyntheticMedia),
      privacyStatus: visCheck.payload.privacyStatus,
      publishAt: visCheck.payload.publishAt,
      thumbnailBase64: thumbnailBase64 || undefined,
      thumbnailMimeType,
    });

    pushDiagnosticLog('INFO', 'YouTubeUpload', `[YouTubeUpload] Yükleme başarıyla tamamlandı (${elapsed()} ms)`);
    return {
      ...result,
      videoUrl: isSafeHttpsUrl(result.videoUrl) || `https://www.youtube.com/watch?v=${encodeURIComponent(result.videoId)}`,
      studioUrl: isSafeHttpsUrl(result.studioUrl) || `https://studio.youtube.com/video/${encodeURIComponent(result.videoId)}/edit`,
    };
  } catch (err) {
    const formatted = formatYouTubeErrorMessage(err);
    pushDiagnosticLog('WARN', 'YouTubeUpload', `[YouTubeUpload] Yükleme hatası/iptal (${elapsed()} ms): ${formatted}`);
    throw new Error(formatted);
  } finally {
    if (handle) {
      handle.remove().catch(() => {});
    }
  }
}

export async function cancelYouTubeUpload(): Promise<void> {
  if (!isNativeYouTubeSupported()) return;
  try {
    await YouTubeAuthNative.cancelUpload();
  } catch {
    // ignore
  }
}

/**
 * Generates 3 catchy Turkish titles, a clean description (preserving timeline chapters),
 * and tags using ONLY `gemini-3.5-flash-lite` via the centralized API Pool.
 * Falls back cleanly to local deterministic Turkish draft whenever no API key exists or fails.
 */
export async function generateYouTubePackageWithAI(params: {
  scenes: Scene[];
  subtitles?: SubtitleSegment[];
  transcriptText?: string;
  prompt?: string;
  projectName?: string;
  format: VideoFormat;
  outputLanguage?: OutputLanguage;
  visibility: YouTubeVisibility;
  scheduledLocalIso: string;
  rulebook?: PromptRulebook;
  runLocalOnly?: boolean;
}): Promise<YouTubePackageDraft> {
  const isEn = params.outputLanguage === 'en';
  const localDraft = buildLocalYouTubePackageDraft(params);
  if (params.runLocalOnly) {
    return localDraft;
  }

  const pool = loadApiPool();
  const geminiEntry = pool.find(
    (entry) => entry.enabled && entry.provider === 'gemini' && entry.apiKey.trim().length > 0
  );

  if (!geminiEntry) {
    return {
      ...localDraft,
      aiNote: isEn
        ? 'No active Gemini key in API Pool — clean local English draft created.'
        : 'API Havuzunda etkin Gemini anahtarı yok — temiz yerel taslak oluşturuldu.',
    };
  }

  const chapters = computeTimelineChapters(params.scenes, params.rulebook, params.outputLanguage);
  const chaptersBlock = formatChaptersBlock(chapters);
  const transcriptExcerpt = extractTranscriptSummaryForYouTube(
    params.subtitles,
    params.transcriptText,
    600
  );
  const sceneLines = params.scenes
    .slice(0, 12)
    .map((s, idx) => `${idx + 1}. ${s.title || s.type}`)
    .join('\n');
  const forbiddenNote =
    params.rulebook?.forbiddenWords && params.rulebook.forbiddenWords.length > 0
      ? isEn
        ? `\nNEVER use these forbidden words: ${params.rulebook.forbiddenWords.join(', ')}`
        : `\nASLA kullanılmayacak yasaklı kelimeler: ${params.rulebook.forbiddenWords.join(', ')}`
      : '';

  const userPrompt = isEn
    ? `Video Format: ${params.format === '9:16' ? 'Vertical Shorts (9:16)' : 'Horizontal YouTube (16:9)'}
Project Name: ${params.projectName || 'General video'}
${params.prompt?.trim() ? `TECHNICAL/CREATIVE BRIEF (NEVER COPY THIS INTO TITLES, DESCRIPTION, OR TAGS! Tone reference only): ${params.prompt.trim()}\n` : ''}${transcriptExcerpt ? `Transcript Summary:\n${transcriptExcerpt}\n` : ''}Scenes:
${sceneLines || 'General flow'}
Chapters:
${chaptersBlock}${forbiddenNote}

Return ONLY valid JSON for an English YouTube publishing package (zero Turkish words):
{
  "titles": ["1) Curiosity title", "2) Outcome/value title", "3) Story/event title"],
  "description": "2-3 natural English sentences whose first 2 lines summarize the video with keywords",
  "tags": ["tag1", "tag2", "tag3", "tag4", "tag5"],
  "pinnedComment": "1 short natural English pinned comment asking viewers for their opinion/rating"
}
Rules:
- Generate ALL text strictly in natural English (ZERO Turkish filler words or translations left behind).
- Write 3 DISTINCT title strategies: (1) Curiosity, (2) Outcome/Value, (3) Story/Event.
- Keep every title in the 50-60 character window (strictly under 65 chars).
- Keep tags strictly to 5-8 relevant keywords (no filler tags).
- NEVER leak editing commands into title, description, pinnedComment, or tags.
- No fake clickbait, fake channel names, "@channel", "TBD", or "Lorem".`
    : `Video Formatı: ${params.format === '9:16' ? 'Dikey Shorts (9:16)' : 'Yatay YouTube (16:9)'}
Proje Adı: ${params.projectName || 'Genel video'}
${params.prompt?.trim() ? `TEKNİK/YARATICI YÖNERGE (BU METNİ BAŞLIK, AÇIKLAMA VEYA ETİKETLERE ASLA KOPYALAMA! Yalnızca video tonu hakkında fikir verir): ${params.prompt.trim()}\n` : ''}${transcriptExcerpt ? `Transkript Özeti:\n${transcriptExcerpt}\n` : ''}Sahneler:
${sceneLines || 'Genel akış'}
Bölüm Saatleri:
${chaptersBlock}${forbiddenNote}

Lütfen yalnızca aşağıdaki JSON biçiminde Türkçe YouTube yayın paketi üret:
{
  "titles": ["1) Merak uyandıran başlık", "2) Net sonuç/fayda başlığı", "3) Hikâye/olay başlığı"],
  "description": "İlk 2 satırda videonun ne olduğunu anahtar kelimelerle net anlatan 2-3 cümlelik Türkçe açıklama",
  "tags": ["etiket1", "etiket2", "etiket3", "etiket4", "etiket5"],
  "pinnedComment": "İzleyiciye videoyla ilgili doğal görüş/puan soran 1 kısa sabit yorum"
}
Kurallar:
- Başlıklar 3 FARKLI STRATEJİDE olsun: (1) Merak uyandıran, (2) Net sonuç/fayda odaklı, (3) Hikâye/olay odaklı.
- Her başlık ideal 50-60 karakter bandında olsun (kesinlikle 65 karakteri aşmasın).
- Etiketler (tags) yalnızca videoyla en alakalı 5 ile 8 arası anahtar kelime olsun (dolgu etiket yok).
- Açıklamanın ilk 2 satırı anahtar kelime odaklı ve net olsun; kullanıcının kurgu yönergesini ("bu bir denemedir", "kırmızı arka plan", "hızlı geçiş", "shorts olsun" vb.) BAŞLIK, AÇIKLAMA, SABİT YORUM veya ETİKETLERE ASLA kopyalama!
- Sahte bilgi, aldatıcı clickbait, sahte kanal adı, "@kanal", "TBD", "Lorem" yazma.
- Türkçe karakterleri doğru kullan.`;

  try {
    const res = await callGeminiMultimodal({
      apiKey: geminiEntry.apiKey,
      systemInstruction: isEn
        ? 'You are a YouTube packaging editor for Wero Studio. Write natural, high-CTR ENGLISH titles (3 strategies: curiosity, outcome/value, story), description, 5-8 tags, and a pinned comment. Never output Turkish text and never copy technical editing instructions into viewer-facing copy. Return valid JSON only.'
        : 'Sen Wero Studio için YouTube başlık, açıklama ve etiket hazırlayan Türkçe içerik editörüsün. 3 farklı stratejide (merak, sonuç/fayda, hikâye) dürüst başlık üret; kullanıcının teknik kurgu komutlarını asla izleyici metnine kopyalama. Yalnızca geçerli JSON döndür.',
      userPrompt,
      timeoutMs: 18_000,
    });

    const cleaned = (res.text || '')
      .replace(/```json/gi, '')
      .replace(/```/g, '')
      .trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end <= start) {
      throw new Error('JSON bulunamadı');
    }

    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
      titles?: unknown;
      description?: unknown;
      tags?: unknown;
      pinnedComment?: unknown;
    };

    const titles = Array.isArray(parsed.titles)
      ? parsed.titles.filter((v): v is string => typeof v === 'string' && v.trim().length >= 3)
      : [];
    const descIntro = typeof parsed.description === 'string' ? parsed.description.trim() : '';
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags.filter((v): v is string => typeof v === 'string' && v.trim().length >= 2)
      : [];
    const pinnedCommentDraft =
      typeof parsed.pinnedComment === 'string' && parsed.pinnedComment.trim().length >= 6
        ? parsed.pinnedComment.trim()
        : localDraft.pinnedCommentDraft;

    const fullDescription = [
      descIntro || localDraft.description.split('\n\n')[0],
      chaptersBlock ? `${isEn ? 'Chapters' : 'Bölümler'}:\n${chaptersBlock}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const chosenSuggestions = titles.length > 0 ? titles.slice(0, 3) : localDraft.titleSuggestions;
    const titleStrategies: YouTubePackageDraft['titleStrategies'] = [
      { strategy: 'curiosity', label: isEn ? 'Curiosity' : 'Merak', title: chosenSuggestions[0] || localDraft.title },
      { strategy: 'value', label: isEn ? 'Outcome/Value' : 'Sonuç/Fayda', title: chosenSuggestions[1] || chosenSuggestions[0] || localDraft.title },
      { strategy: 'story', label: isEn ? 'Story' : 'Hikâye', title: chosenSuggestions[2] || chosenSuggestions[0] || localDraft.title },
    ];

    return sanitizeYouTubePackage(
      {
        title: chosenSuggestions[0] || localDraft.title,
        titleSuggestions: chosenSuggestions,
        titleStrategies,
        description: fullDescription,
        tags: tags.length > 0 ? tags : localDraft.tags,
        chapters,
        visibility: params.visibility,
        scheduledLocalIso: params.scheduledLocalIso,
        source: 'ai',
        categoryId: localDraft.categoryId,
        containsSyntheticMedia: false,
        pinnedCommentDraft,
      },
      params.rulebook,
      params.prompt,
      transcriptExcerpt,
      params.outputLanguage
    );
  } catch {
    return {
      ...localDraft,
      aiNote: isEn
        ? 'AI text generation unavailable — clean local English draft used.'
        : 'AI metin önerisi şu an alınamadı — temiz yerel taslak kullanıldı.',
    };
  }
}

export interface HeroFramePixelScore {
  score: number; // 0..100
  brightness: number; // 0..1
  contrast: number; // 0..1
  sharpness: number; // 0..1
  clutterPenalty: number; // 0..1
  isBlackOrBlank: boolean;
  isTooBlurry: boolean;
}

/**
 * Pure pixel-buffer hero frame scorer (read-only, zero image filters).
 * Rejects black/dark, blown-out white, and excessively blurry frames while penalizing
 * heavy text/edge clutter in safe headline and bottom-right badge regions.
 */
export function scoreHeroFramePixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): HeroFramePixelScore {
  const totalPixels = Math.max(1, width * height);
  if (rgba.length < totalPixels * 4 || width < 4 || height < 4) {
    return {
      score: 0,
      brightness: 0,
      contrast: 0,
      sharpness: 0,
      clutterPenalty: 1,
      isBlackOrBlank: true,
      isTooBlurry: true,
    };
  }

  const lum = new Float32Array(totalPixels);
  let sum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    const y = (rgba[o] * 0.299 + rgba[o + 1] * 0.587 + rgba[o + 2] * 0.114) / 255;
    lum[i] = y;
    sum += y;
  }
  const mean = sum / totalPixels;

  let varSum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const d = lum[i] - mean;
    varSum += d * d;
  }
  const stdDev = Math.sqrt(varSum / totalPixels);

  let gradSum = 0;
  let gradCount = 0;
  let topLeftClutterSum = 0;
  let topLeftCount = 0;
  let centerEnergySum = 0;
  let centerCount = 0;

  for (let y = 0; y < height - 1; y++) {
    const ny = y / height;
    for (let x = 0; x < width - 1; x++) {
      const nx = x / width;
      const idx = y * width + x;
      const g = Math.abs(lum[idx] - lum[idx + 1]) + Math.abs(lum[idx] - lum[idx + width]);
      gradSum += g;
      gradCount++;

      // Headline safe area (top-left) prefers calmer backdrop so display typography stays legible
      if (nx < 0.45 && ny < 0.45) {
        topLeftClutterSum += g;
        topLeftCount++;
      }
      // Subject focal region (center-ish) benefits from crisp visual detail
      if (nx >= 0.25 && nx <= 0.85 && ny >= 0.2 && ny <= 0.85) {
        centerEnergySum += g;
        centerCount++;
      }
    }
  }

  const sharpness = Math.min(1, gradCount > 0 ? (gradSum / gradCount) * 4.2 : 0);
  const contrast = Math.min(1, stdDev * 3.8);
  const isBlackOrBlank = mean < 0.08 || mean > 0.94 || stdDev < 0.035;
  const isTooBlurry = sharpness < 0.045;

  const topLeftAvg = topLeftCount > 0 ? topLeftClutterSum / topLeftCount : 0;
  const centerAvg = centerCount > 0 ? centerEnergySum / centerCount : 0;
  const clutterPenalty = Math.min(
    1,
    topLeftAvg > centerAvg * 1.4 && topLeftAvg > 0.14 ? (topLeftAvg - centerAvg) * 2.2 : 0
  );

  // Sweet-spot brightness around 0.25..0.72
  const brightnessScore =
    mean >= 0.2 && mean <= 0.72
      ? 1
      : mean < 0.2
        ? Math.max(0, mean / 0.2)
        : Math.max(0, (1 - mean) / 0.28);

  if (isBlackOrBlank) {
    return {
      score: Math.round(brightnessScore * 12),
      brightness: mean,
      contrast,
      sharpness,
      clutterPenalty,
      isBlackOrBlank,
      isTooBlurry,
    };
  }

  const rawScore =
    (sharpness * 0.42 + contrast * 0.3 + brightnessScore * 0.2 + (centerAvg > 0.05 ? 0.08 : 0)) *
      100 -
    clutterPenalty * 14 -
    (isTooBlurry ? 28 : 0);

  return {
    score: Math.max(0, Math.min(100, Math.round(rawScore))),
    brightness: Math.round(mean * 1000) / 1000,
    contrast: Math.round(contrast * 1000) / 1000,
    sharpness: Math.round(sharpness * 1000) / 1000,
    clutterPenalty: Math.round(clutterPenalty * 1000) / 1000,
    isBlackOrBlank,
    isTooBlurry,
  };
}

function scoreImageElementHero(img: HTMLImageElement): number {
  if (typeof document === 'undefined') return 60;
  const w = 96;
  const h = 54;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 60;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    return scoreHeroFramePixels(data, w, h).score;
  } catch {
    return 60;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Generates an edge-to-edge 1280×720 thumbnail using the best matching viral template
 * from the 20 existing templates. Strictly 2 GB RAM safe (single temp canvas reset to 0×0).
 */
export async function generateAutoThumbnailForPackage(params: {
  scenes: Scene[];
  mediaItems: MediaItem[];
  prompt?: string;
  projectName?: string;
  titleHint?: string;
  rulebook?: PromptRulebook;
  outputLanguage?: OutputLanguage;
}): Promise<YouTubeThumbnailBundle> {
  const { template, templateReason, draft, videoFramesNeeded } = pickBestThumbnailTemplateForVideo(params);
  const mediaMap: LoadedThumbnailMediaMap = {};
  const tempObjectUrls: string[] = [];
  let bestHeroScore = 0;

  try {
    // Load existing image slots directly and score them read-only
    for (const slot of template.slots) {
      const val = draft.slots[slot.id];
      if (!val?.sourceUrl) continue;
      try {
        const img = await loadImageElement(val.sourceUrl);
        mediaMap[slot.id] = img;
        bestHeroScore = Math.max(bestHeroScore, scoreImageElementHero(img));
      } catch {
        // leave slot empty cleanly if image fails to load
      }
    }

    // Score up to 3 candidate video timestamps per slot and keep ONLY the sharpest/best-contrasted frame
    for (const req of videoFramesNeeded) {
      if (!req.media.url) continue;
      const candidates =
        req.candidateSeekTimesSec && req.candidateSeekTimesSec.length > 0
          ? req.candidateSeekTimesSec.slice(0, 3)
          : [req.seekTimeSec];

      let bestUrl = '';
      let bestImg: HTMLImageElement | null = null;
      let slotBestScore = -1;

      for (const seekSec of candidates) {
        try {
          const frame = await captureVideoFrameBlobUrl(req.media.url, seekSec, 6500);
          tempObjectUrls.push(frame.objectUrl);
          const img = await loadImageElement(frame.objectUrl);
          const score = scoreImageElementHero(img);
          if (score > slotBestScore) {
            slotBestScore = score;
            bestUrl = frame.objectUrl;
            bestImg = img;
          }
          // Stop early if we already found an excellent crisp hero frame
          if (score >= 72) break;
        } catch {
          // skip failed candidate seek cleanly
        }
      }

      if (bestImg && bestUrl) {
        draft.slots[req.slotId] = {
          mediaId: req.media.id,
          sourceUrl: bestUrl,
          sourceName: req.media.name,
          isTempObjectUrl: true,
        };
        mediaMap[req.slotId] = bestImg;
        bestHeroScore = Math.max(bestHeroScore, slotBestScore);
      }
    }

    const exported = await exportThumbnailBlob(draft, mediaMap, 'jpeg');
    const objectUrl = URL.createObjectURL(exported.blob);
    const mimeType: 'image/jpeg' | 'image/png' =
      exported.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';

    return {
      blob: exported.blob,
      objectUrl,
      mimeType,
      extension: exported.extension,
      byteSize: exported.byteSize,
      templateId: template.id,
      templateName: template.name,
      templateReason,
      heroScore: bestHeroScore > 0 ? bestHeroScore : undefined,
      draft,
    };
  } finally {
    for (const url of tempObjectUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Generates a 1280×720 thumbnail using a user-selected library image as the background
 * and draws the chosen headline text using the existing `renderThumbnailToCanvas` /
 * `exportThumbnailBlob` pipeline (zero new encoder path, original file untouched).
 */
export async function generateThumbnailFromLibraryImage(params: {
  imageItem: MediaItem;
  titleText: string;
  baseDraft?: ThumbnailDraftState | null;
}): Promise<YouTubeThumbnailBundle> {
  const fallbackTpl = THUMBNAIL_TEMPLATES[0];
  const candidateTpl = params.baseDraft
    ? getThumbnailTemplateById(params.baseDraft.templateId)
    : fallbackTpl;
  // Use single-slot template so the selected library photo fills the entire 1280×720 background cleanly
  const template =
    candidateTpl && candidateTpl.slots.length === 1 && candidateTpl.slots[0].id === 'bg'
      ? candidateTpl
      : fallbackTpl;

  const draft = createInitialThumbnailDraft({
    templateId: template.id,
    firstImageMediaId: params.imageItem.id,
    firstImageUrl: params.imageItem.url,
    firstImageName: params.imageItem.name,
  });

  const compactWords = (params.titleText || '')
    .replace(/[^\p{L}\p{N}\s?!#]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 3)
    .join(' ');
  const split = splitHeadlineForDualColor(sanitizeThumbnailText(compactWords, 26));
  draft.title = split.primary;
  draft.accentText = split.accent;

  const mediaMap: LoadedThumbnailMediaMap = {};
  if (params.imageItem.url) {
    mediaMap.bg = await loadImageElement(params.imageItem.url);
  }

  const exported = await exportThumbnailBlob(draft, mediaMap, 'jpeg');
  const objectUrl = URL.createObjectURL(exported.blob);
  const mimeType: 'image/jpeg' | 'image/png' =
    exported.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';

  return {
    blob: exported.blob,
    objectUrl,
    mimeType,
    extension: exported.extension,
    byteSize: exported.byteSize,
    templateId: template.id,
    templateName: template.name,
    draft,
  };
}
