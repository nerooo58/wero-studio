import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { ExportFps, ExportResolution, MediaItem, MidRollMarker, Scene, StockMediaAttribution } from '../types';
import { formatMidRollMarkersCopyText } from '../engine/horizontalYouTubeProfile';
import {
  checkCoverTitleOverlap,
  evaluateCopyrightOriginalityPreCheck,
  evaluateMobileReadability,
  formatFullPackageCopyText,
  isLowResolutionThumbnailImage,
  mergeYouTubeTitleOptions,
  parseAndValidateScheduleUtc,
  sanitizeYouTubeTags,
  scoreYouTubeTitleLength,
  sortLibraryImagesForThumbnail,
  tightenYouTubeTitle,
  validateChaptersAscending,
  validateYouTubeTitle,
} from '../youtube/packager';
import {
  YOUTUBE_CATEGORY_OPTIONS,
  YOUTUBE_IDEAL_TITLE_MAX,
  YOUTUBE_MAX_DESCRIPTION_LENGTH,
  YOUTUBE_MAX_TAGS_COUNT,
  YOUTUBE_MAX_TAGS_TOTAL_LENGTH,
  YOUTUBE_MAX_TITLE_LENGTH,
  YOUTUBE_SYNTHETIC_MEDIA_NOTICE,
  YouTubeAuthStatus,
  YouTubeCategoryId,
  YouTubePackageDraft,
  YouTubeThumbnailBundle,
  YouTubeUploadProgress,
  YouTubeUploadResult,
} from '../youtube/types';
import { formatExportRouteBadge, type ExportRouteId } from '../engine/exportReliability';
import { saveDiagnosticsLog } from '../diagnostics/crashLogger';
import { STALE_VIDEO_NOTICE, YouTubeSessionStatus } from '../youtube/session';
import { isNativeYouTubeSupported } from '../youtube/youtubeService';
import { YouTubeVisibilityPicker } from './YouTubeVisibilityPicker';

interface YouTubeReviewModalProps {
  open: boolean;
  onClose: () => void;
  pkg: YouTubePackageDraft;
  onPackageChange: (next: YouTubePackageDraft) => void;
  customTitles?: string[];
  onAddCustomTitle?: (title: string) => void;
  mediaItems?: MediaItem[];
  thumbnail: YouTubeThumbnailBundle | null;
  thumbnailMode?: 'template' | 'library';
  onSelectThumbnailMode?: (mode: 'template' | 'library') => void;
  selectedThumbnailMediaId?: string | null;
  onSelectLibraryThumbnail?: (mediaItem: MediaItem) => void;
  onUploadCustomThumbnail?: (file: File) => void;
  thumbnailNotice?: { tone: 'ok' | 'warn' | 'error'; message: string } | null;
  isSavingThumbnail?: boolean;
  onRegenerateThumbnail: () => void;
  onEditThumbnail: () => void;
  isRegeneratingThumbnail?: boolean;
  videoPreviewUrl?: string | null;
  videoFileName?: string | null;
  videoSizeBytes?: number;
  videoNativeUri?: string | null;
  integrityValid?: boolean | null;
  integrityMessage?: string | null;
  safetyBrakeReason?: string | null;
  encoderBlockedNotice?: string | null;
  exportRoute?: ExportRouteId;
  exportRouteLabel?: string | null;
  exportResolution?: ExportResolution;
  exportFps?: ExportFps;
  onSelectExportQuality?: (resolution: ExportResolution, fps: ExportFps) => void;
  downgradeNotice?: string | null;
  authStatus: YouTubeAuthStatus | null;
  onOpenYouTubeSettings: () => void;
  uploadProgress: YouTubeUploadProgress;
  uploadResult: YouTubeUploadResult | null;
  uploadError?: string | null;
  sessionStatus?: YouTubeSessionStatus;
  staleNotice?: string | null;
  suppressEscape?: boolean;
  onPrepareExport?: () => void;
  onConfirmUpload: () => void;
  onCancelUpload: () => void;
  onDiscardPending?: () => void;
  midRollMarkers?: MidRollMarker[];
  scenes?: Scene[];
  sfxEnabled?: boolean;
  hasBgMusic?: boolean;
  voiceoverSource?: 'none' | 'user' | 'tts';
  stockAttributions?: StockMediaAttribution[];
  isZeroMode?: boolean;
  userPrompt?: string;
  transcriptText?: string;
}

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function YouTubeReviewModal({
  open,
  onClose,
  pkg,
  onPackageChange,
  customTitles = [],
  onAddCustomTitle,
  mediaItems = [],
  thumbnail,
  thumbnailMode = 'template',
  onSelectThumbnailMode,
  selectedThumbnailMediaId = null,
  onSelectLibraryThumbnail,
  onUploadCustomThumbnail,
  thumbnailNotice = null,
  isSavingThumbnail = false,
  onRegenerateThumbnail,
  onEditThumbnail,
  isRegeneratingThumbnail = false,
  videoPreviewUrl,
  videoFileName,
  videoSizeBytes = 0,
  videoNativeUri,
  integrityValid,
  integrityMessage,
  safetyBrakeReason,
  encoderBlockedNotice,
  exportRoute,
  exportRouteLabel,
  exportResolution = '1080p',
  exportFps = 30,
  onSelectExportQuality,
  downgradeNotice,
  authStatus,
  onOpenYouTubeSettings,
  uploadProgress,
  uploadResult,
  uploadError,
  sessionStatus,
  staleNotice,
  suppressEscape = false,
  onPrepareExport,
  onConfirmUpload,
  onCancelUpload,
  onDiscardPending,
  midRollMarkers = [],
  scenes = [],
  sfxEnabled = true,
  hasBgMusic = false,
  voiceoverSource = 'none',
  stockAttributions,
  isZeroMode = false,
  userPrompt,
  transcriptText,
}: YouTubeReviewModalProps) {
  const [tagsDraft, setTagsDraft] = useState(pkg.tags.join(', '));
  const [customTitleDraft, setCustomTitleDraft] = useState('');
  const [customTitleError, setCustomTitleError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedMidRoll, setCopiedMidRoll] = useState(false);
  const [copiedPinned, setCopiedPinned] = useState(false);
  const [copiedPlanB, setCopiedPlanB] = useState(false);
  const [logSaving, setLogSaving] = useState(false);
  const [logSavedText, setLogSavedText] = useState<string | null>(null);
  const customThumbInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTagsDraft(pkg.tags.join(', '));
  }, [pkg.tags, open]);

  useEffect(() => {
    if (!open) {
      setCustomTitleDraft('');
      setCustomTitleError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || suppressEscape) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, suppressEscape, onClose]);

  const isNative = isNativeYouTubeSupported();
  const isUploading =
    sessionStatus === 'uploading' ||
    uploadProgress.phase === 'initializing' ||
    uploadProgress.phase === 'uploading_video' ||
    uploadProgress.phase === 'uploading_thumbnail';
  const isExporting =
    sessionStatus === 'exporting' ||
    uploadProgress.phase === 'exporting' ||
    uploadProgress.phase === 'verifying';
  const isWorking =
    isExporting ||
    isUploading ||
    uploadProgress.phase === 'thumbnail' ||
    uploadProgress.phase === 'copywriting';

  const scheduleInvalid = useMemo(() => {
    if (pkg.visibility !== 'scheduled') return false;
    return !parseAndValidateScheduleUtc(pkg.scheduledLocalIso).valid;
  }, [pkg.visibility, pkg.scheduledLocalIso]);

  const titleValidation = useMemo(() => validateYouTubeTitle(pkg.title), [pkg.title]);

  const unifiedTitleOptions = useMemo(
    () => mergeYouTubeTitleOptions(pkg.titleSuggestions, customTitles.length > 0 ? customTitles : pkg.customTitles || [], pkg.title),
    [pkg.titleSuggestions, pkg.customTitles, pkg.title, customTitles]
  );

  const sortedLibraryImages = useMemo(
    () => sortLibraryImagesForThumbnail(mediaItems.filter((m) => m.kind === 'image')),
    [mediaItems]
  );

  const tagsCharLen = useMemo(() => pkg.tags.join(',').length, [pkg.tags]);
  const titleScore = useMemo(() => scoreYouTubeTitleLength(pkg.title), [pkg.title]);
  const coverText = useMemo(
    () => [thumbnail?.draft?.title, thumbnail?.draft?.accentText].filter(Boolean).join(' ').trim(),
    [thumbnail?.draft?.title, thumbnail?.draft?.accentText]
  );
  const coverTitleOverlap = useMemo(
    () => checkCoverTitleOverlap(coverText, pkg.title),
    [coverText, pkg.title]
  );
  const chapterValidation = useMemo(
    () => validateChaptersAscending(pkg.chapters),
    [pkg.chapters]
  );
  const originalityCheck = useMemo(
    () =>
      evaluateCopyrightOriginalityPreCheck({
        sfxEnabled,
        hasBgMusic,
        isZeroMode,
        stockAttributions,
        pkg,
        userPrompt,
        transcriptText,
      }),
    [sfxEnabled, hasBgMusic, isZeroMode, stockAttributions, pkg, userPrompt, transcriptText]
  );
  const mobileReadability = useMemo(
    () =>
      evaluateMobileReadability({
        coverText,
        accentColor: thumbnail?.draft?.accentColor,
        scenes,
      }),
    [coverText, thumbnail?.draft?.accentColor, scenes]
  );

  if (!open) return null;

  const commitTags = (raw: string) => {
    setTagsDraft(raw);
    const parsed = sanitizeYouTubeTags(
      raw
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
    onPackageChange({ ...pkg, tags: parsed });
  };

  const handleAddCustomTitle = () => {
    const check = validateYouTubeTitle(customTitleDraft);
    if (!check.valid) {
      setCustomTitleError(check.error || 'Geçersiz başlık.');
      return;
    }
    setCustomTitleError(null);
    setCustomTitleDraft('');
    if (onAddCustomTitle) {
      onAddCustomTitle(check.value);
    } else {
      const nextCustom = Array.from(new Set([...(pkg.customTitles || []), check.value]));
      onPackageChange({ ...pkg, title: check.value, customTitles: nextCustom });
    }
  };

  const handleCopyAll = () => {
    const text = formatFullPackageCopyText(pkg);
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const canUploadNow =
    sessionStatus === 'exported' &&
    integrityValid === true &&
    Boolean(videoNativeUri) &&
    !isWorking &&
    !scheduleInvalid &&
    titleValidation.valid &&
    (!isNative || Boolean(authStatus?.connected && !authStatus.reauthRequired));

  return (
    <div
      className="fixed inset-0 z-[85] bg-black/85 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="YouTube İncele ve Onayla"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-5xl max-h-[94dvh] rounded-2xl bg-[#0D0F13] border border-[#262B36] shadow-[0_32px_96px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="shrink-0 h-14 px-4 sm:px-5 border-b border-[#1E222B] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#F87171] inline-flex items-center justify-center shrink-0">
              <Tv className="w-4 h-4" />
            </span>
            <div className="min-w-0 flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-sm sm:text-base font-bold text-[#F2F4F7] truncate">
                İncele ve Onayla — YouTube Paketi
              </h2>
              {(exportRouteLabel || exportRoute) && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-[#1E222B] bg-[#11141A] text-[10px] font-mono text-[#22D3EE] shrink-0">
                  Yol:{' '}
                  {exportRouteLabel ||
                    (exportRoute === 'clean_native'
                      ? 'CleanExport Native'
                      : exportRoute === 'transmux'
                        ? 'Transmux'
                        : 'JS Yedek')}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyAll}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#E5E7EB] cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#34D399]" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{copied ? 'Kopyalandı' : 'Paketi Kopyala'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className="w-9 h-9 rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Stale Export Warning Banner */}
          {sessionStatus === 'export_stale' && (
            <div
              role="status"
              className="rounded-xl border border-[#F59E0B]/50 bg-[#F59E0B]/12 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-bold text-[#FDE68A]">
                    {staleNotice || STALE_VIDEO_NOTICE}
                  </div>
                  <p className="text-xs text-[#FDE68A]/85 leading-snug">
                    Düzenlemeleriniz bitince videoyu yeniden hazırlayın; yükleme yalnızca yeniden hazırlandıktan sonra açılır.
                  </p>
                </div>
              </div>
              {onPrepareExport && (
                <button
                  type="button"
                  disabled={isWorking}
                  onClick={onPrepareExport}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] disabled:opacity-50 text-[#08090B] text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Yeniden Hazırla</span>
                </button>
              )}
            </div>
          )}

          {/* Ultra Automation Safety Brake Banner */}
          {safetyBrakeReason && (
            <div className="rounded-xl border border-[#F59E0B]/45 bg-[#F59E0B]/10 px-3.5 py-3 flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-bold text-[#FDE68A]">
                  Otomatik Yükleme Güvenlik Freniyle Durduruldu
                </div>
                <p className="text-xs text-[#FDE68A]/90 leading-snug">{safetyBrakeReason}</p>
              </div>
            </div>
          )}

          {/* Hardware Encoder Blocked Notice (shown ONLY when hardware block is active) */}
          {encoderBlockedNotice && (
            <div
              role="status"
              className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2.5 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
              <p className="text-xs text-[#FDE68A] leading-snug">{encoderBlockedNotice}</p>
            </div>
          )}

          {/* Non-silent Quality Downgrade / Route Fallback Notice */}
          {downgradeNotice && (
            <div
              role="status"
              className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2.5 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
              <p className="text-xs text-[#FDE68A] leading-snug">{downgradeNotice}</p>
            </div>
          )}

          {/* Account Notice if disconnected or expired */}
          {(!isNative || !authStatus?.connected || authStatus.reauthRequired) && !uploadResult && (
            <div className="rounded-xl border border-[#252A34] bg-[#08090B] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-[#CBD5E1] min-w-0">
                <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0" />
                <span>
                  {!isNative
                    ? 'Web ortamındasınız: Paketi inceleyip tek tıkla kopyalayabilirsiniz.'
                    : authStatus?.reauthRequired
                      ? 'YouTube oturum süresi doldu — yüklemek için tekrar giriş yapın.'
                      : 'Doğrudan yükleme için YouTube hesabınızı bağlayın.'}
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenYouTubeSettings}
                className="min-h-[32px] px-3 rounded-lg bg-[#1B1F27] hover:bg-[#262C38] border border-[#2E3543] text-xs font-semibold text-[#22D3EE] cursor-pointer whitespace-nowrap"
              >
                YouTube Ayarları
              </button>
            </div>
          )}

          {/* Completed Upload Banner */}
          {uploadResult && (
            <div className="rounded-xl border border-[#10B981]/45 bg-[#10B981]/10 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-[#6EE7B7] font-display text-sm font-bold">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <span>Video YouTube’a Başarıyla Yüklendi</span>
              </div>
              <p className="text-xs text-[#D1FAE5]">
                {uploadResult.thumbnailUploaded
                  ? '1280×720 kapak fotoğrafı otomatik olarak videoya uygulandı.'
                  : uploadResult.thumbnailError
                    ? `Video yüklendi ancak kapak ayarlanamadı: ${uploadResult.thumbnailError}`
                    : 'Video yüklendi.'}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <a
                  href={uploadResult.studioUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-[#10B981] hover:bg-[#34D399] text-[#05140F] text-xs font-bold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>YouTube Studio’da Aç</span>
                </a>
                <a
                  href={uploadResult.videoUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-[#0D0F13] border border-[#10B981]/40 text-[#A7F3D0] text-xs font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Videoyu Görüntüle</span>
                </a>
                {pkg.pinnedCommentDraft && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(pkg.pinnedCommentDraft || '').catch(() => {});
                      setCopiedPinned(true);
                      window.setTimeout(() => setCopiedPinned(false), 1800);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-[#0D0F13] border border-[#06B6D4]/45 text-[#67E8F9] text-xs font-semibold cursor-pointer"
                  >
                    {copiedPinned ? <Check className="w-3.5 h-3.5 text-[#34D399]" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedPinned ? 'Yorum Kopyalandı' : 'Sabit Yorumu Kopyala'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Live Upload Progress Bar */}
          {isWorking && (
            <div className="rounded-xl border border-[#06B6D4]/40 bg-[#06B6D4]/8 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold text-[#E0F2FE]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#22D3EE]" />
                  <span>
                    {isUploading &&
                    uploadProgress.message.toLocaleLowerCase('tr-TR').includes('bütünlük doğrulaması')
                      ? 'Oturum ve kanal yetkisi kontrol ediliyor...'
                      : uploadProgress.message ||
                        (isUploading ? 'Oturum ve kanal yetkisi kontrol ediliyor...' : 'İşleniyor…')}
                  </span>
                </div>
                <span className="font-mono text-xs font-bold text-[#22D3EE] tabular-nums">
                  %{uploadProgress.percent}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#08090B] overflow-hidden border border-[#1E222B]">
                <div
                  className="h-full bg-[#06B6D4] transition-all duration-200"
                  style={{ width: `${Math.max(2, Math.min(100, uploadProgress.percent))}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#98A0AF] font-mono">
                <span>
                  {uploadProgress.totalBytes > 0
                    ? `${formatBytesMb(uploadProgress.bytesSent)} / ${formatBytesMb(uploadProgress.totalBytes)}`
                    : 'Akış hazırlanıyor…'}
                </span>
                <button
                  type="button"
                  onClick={onCancelUpload}
                  className="px-2.5 py-1 rounded bg-[#1F1315] hover:bg-[#2C181B] border border-[#EF4444]/40 text-[#FCA5A5] font-sans font-semibold cursor-pointer"
                >
                  İptal Et
                </button>
              </div>
            </div>
          )}

          {uploadError && !isWorking && (
            <div className="rounded-xl border border-[#EF4444]/45 bg-[#EF4444]/10 px-3.5 py-2.5 space-y-2 text-xs text-[#FCA5A5]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{uploadError}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  disabled={logSaving}
                  onClick={async () => {
                    setLogSaving(true);
                    try {
                      const saved = await saveDiagnosticsLog({
                        prefix: 'wero-log',
                        reason: `YouTube hatası: ${uploadError}`,
                      });
                      setLogSavedText(`Log kaydedildi: ${saved.savedLocation}`);
                    } catch {
                      setLogSavedText('Log kaydedilemedi.');
                    } finally {
                      setLogSaving(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0D0F13] border border-[#252A34] text-[11px] font-semibold text-[#CBD5E1] hover:text-[#22D3EE] cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-3 h-3" />
                  <span>{logSaving ? 'Kaydediliyor…' : 'Son Logu Kaydet'}</span>
                </button>
                {logSavedText && <span className="text-[11px] text-[#A7F3D0]">{logSavedText}</span>}
              </div>
            </div>
          )}

          {/* Two-column Review Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Video + Thumbnail Previews */}
            <div className="lg:col-span-5 space-y-4">
              {/* Thumbnail Preview */}
              <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3 space-y-2.5">
                {onUploadCustomThumbnail && (
                  <input
                    ref={customThumbInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onUploadCustomThumbnail(file);
                      e.target.value = '';
                    }}
                  />
                )}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider truncate">
                      Kapak Fotosu (1280×720)
                    </span>
                    {thumbnail?.isCustom && (
                      <span className="shrink-0 px-1.5 py-0.5 rounded bg-[#06B6D4]/20 border border-[#06B6D4]/40 text-[9px] font-bold text-[#22D3EE]">
                        Özel
                      </span>
                    )}
                  </div>
                  {thumbnail && (
                    <span className="text-[10px] font-mono text-[#7E8799] shrink-0">
                      {formatBytesMb(thumbnail.byteSize)}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#0D0F13] p-1 border border-[#1E222B]">
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => onSelectThumbnailMode?.('template')}
                    className={`min-h-[32px] rounded-md text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                      thumbnailMode === 'template'
                        ? 'bg-[#1F2531] text-[#F2F4F7]'
                        : 'text-[#8A92A2] hover:text-white'
                    }`}
                  >
                    Şablon
                  </button>
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => onSelectThumbnailMode?.('library')}
                    className={`min-h-[32px] rounded-md text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                      thumbnailMode === 'library'
                        ? 'bg-[#1F2531] text-[#22D3EE]'
                        : 'text-[#8A92A2] hover:text-white'
                    }`}
                  >
                    Kütüphaneden Seç ({sortedLibraryImages.length})
                  </button>
                </div>

                <div className="aspect-video rounded-lg overflow-hidden bg-[#13161C] border border-[#1E222B] flex items-center justify-center">
                  {thumbnail?.objectUrl ? (
                    <img
                      key={thumbnail.objectUrl}
                      src={thumbnail.objectUrl}
                      alt={thumbnail.isCustom ? 'Kullanıcının kaydettiği YouTube kapağı' : 'Otomatik oluşturulan YouTube kapağı'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1.5 text-[#64748B] text-xs">
                      <ImageIcon className="w-6 h-6" />
                      <span>Kapak hazırlanıyor…</span>
                    </div>
                  )}
                </div>

                {onUploadCustomThumbnail && (
                  <button
                    type="button"
                    disabled={isUploading || isSavingThumbnail || isRegeneratingThumbnail}
                    onClick={() => customThumbInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg bg-[#06B6D4]/15 hover:bg-[#06B6D4]/25 border border-[#06B6D4]/45 text-xs font-semibold text-[#22D3EE] cursor-pointer disabled:opacity-50"
                  >
                    {isSavingThumbnail ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{isSavingThumbnail ? 'Kapak Kaydediliyor…' : 'Kendi Fotoğrafını Yükle'}</span>
                  </button>
                )}

                {thumbnailNotice && (
                  <div
                    role="status"
                    className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
                      thumbnailNotice.tone === 'ok'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                        : thumbnailNotice.tone === 'warn'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                          : 'border-red-500/40 bg-red-500/10 text-red-200'
                    }`}
                  >
                    {thumbnailNotice.tone === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                    )}
                    <span>{thumbnailNotice.message}</span>
                  </div>
                )}

                {thumbnailMode === 'template' ? (
                  <>
                    {thumbnail?.templateName && (
                      <div className="space-y-0.5">
                        <div className="text-[11px] text-[#8A92A2] truncate">
                          Şablon: <span className="text-[#E5E7EB]">{thumbnail.templateName}</span>
                        </div>
                        {thumbnail.templateReason && (
                          <div className="text-[10px] text-[#7E8799] leading-snug">
                            {thumbnail.templateReason}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isRegeneratingThumbnail || isUploading}
                        onClick={onRegenerateThumbnail}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#E5E7EB] cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isRegeneratingThumbnail ? 'animate-spin' : ''}`} />
                        <span>Yeniden Üret</span>
                      </button>
                      <button
                        type="button"
                        onClick={onEditThumbnail}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#22D3EE] cursor-pointer"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Kapağı Düzenle</span>
                      </button>
                    </div>
                  </>
                ) : sortedLibraryImages.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#2A2F3B] bg-[#0D0F13] px-3 py-4 text-center text-[11px] text-[#98A0AF]">
                    Kütüphanede henüz görsel yok. Projeye fotoğraf ekledikten sonra buradan seçebilirsiniz.
                  </div>
                ) : (
                  <div className="max-h-48 overflow-y-auto grid grid-cols-2 gap-2 pr-0.5">
                    {sortedLibraryImages.map((item) => {
                      const active = selectedThumbnailMediaId === item.id;
                      const lowRes = isLowResolutionThumbnailImage(item.width, item.height);
                      const isPrioritized = item.name.toLowerCase().includes('thumbnail');
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={isUploading || isRegeneratingThumbnail}
                          onClick={() => onSelectLibraryThumbnail?.(item)}
                          className={`group rounded-lg overflow-hidden border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'border-[#06B6D4] bg-[#06B6D4]/12'
                              : 'border-[#1E222B] bg-[#0D0F13] hover:border-[#343B4A]'
                          }`}
                        >
                          <div className="relative aspect-video bg-[#13161C] overflow-hidden">
                            <img
                              src={item.url}
                              alt={item.name}
                              className="w-full h-full object-cover"
                            />
                            {isPrioritized && (
                              <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#06B6D4]/90 text-[#051014] text-[9px] font-bold">
                                Öne Çıkan
                              </span>
                            )}
                          </div>
                          <div className="p-1.5 space-y-0.5">
                            <div className="text-[10px] font-medium text-[#E5E7EB] truncate">
                              {item.name}
                            </div>
                            {lowRes && (
                              <div className="flex items-center gap-1 text-[9px] text-[#FBBF24]">
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                <span>Düşük çözünürlük (&lt;720p)</span>
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* ~180px Mobile Screen Readability Preview */}
                <div className="pt-2 border-t border-[#1E222B] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-[#C8CDD6] uppercase tracking-wider">
                      <Smartphone className="w-3 h-3 text-[#22D3EE]" />
                      <span>Mobil Önizleme (~180px)</span>
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold ${
                        mobileReadability.level === 'good'
                          ? 'border-[#10B981]/40 bg-[#10B981]/12 text-[#6EE7B7]'
                          : mobileReadability.level === 'fair'
                            ? 'border-[#F59E0B]/40 bg-[#F59E0B]/12 text-[#FDE68A]'
                            : 'border-[#EF4444]/40 bg-[#EF4444]/12 text-[#FCA5A5]'
                      }`}
                    >
                      {mobileReadability.score}/100
                    </span>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <div className="relative w-[180px] shrink-0 aspect-video rounded-md overflow-hidden border border-[#1E222B] bg-[#13161C]">
                      {thumbnail?.objectUrl ? (
                        <img
                          src={thumbnail.objectUrl}
                          alt="Mobil akış kapak önizlemesi"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[9px] text-[#64748B]">
                          Kapak yok
                        </div>
                      )}
                      <span
                        aria-hidden="true"
                        className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/85 text-[8px] font-mono font-bold text-white leading-none"
                      >
                        12:45
                      </span>
                    </div>
                    <div className="min-w-0 text-[10px] text-[#98A0AF] space-y-0.5 leading-snug">
                      <div className="font-semibold text-[#E5E7EB]">{mobileReadability.summary}</div>
                      <div>{mobileReadability.coverWordCount} kelime · kontrast {mobileReadability.contrastRatio}:1</div>
                      {mobileReadability.warnings[0] && (
                        <div className="text-[#FDE68A]">{mobileReadability.warnings[0]}</div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Exported Video Preview & Integrity */}
              <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider">
                    Video Dosyası
                  </span>
                  {sessionStatus === 'export_stale' && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#F59E0B]/20 text-[#FDE68A]">
                      Yeniden Hazırlanacak
                    </span>
                  )}
                  {sessionStatus === 'exporting' && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#06B6D4]/15 text-[#22D3EE]">
                      Hazırlanıyor
                    </span>
                  )}
                  {sessionStatus !== 'export_stale' &&
                    sessionStatus !== 'exporting' &&
                    integrityValid === true && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#10B981]/15 text-[#6EE7B7]">
                        Doğrulandı
                      </span>
                    )}
                  {sessionStatus !== 'export_stale' &&
                    sessionStatus !== 'exporting' &&
                    integrityValid === false && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#EF4444]/15 text-[#FCA5A5]">
                        Kontrol Başarısız
                      </span>
                    )}
                  {sessionStatus !== 'export_stale' &&
                    sessionStatus !== 'exporting' &&
                    integrityValid == null &&
                    !videoPreviewUrl &&
                    !videoNativeUri && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#F59E0B]/15 text-[#FDE68A]">
                        Hazır Değil
                      </span>
                    )}
                </div>

                {/* Active Output Badge + Quality Preset Selector (1080p60 / 1080p30 / 720p30) */}
                <div className="space-y-1.5">
                  <div className="inline-flex items-center px-2 py-0.5 rounded-md border border-[#1E222B] bg-[#11141A] text-[10px] font-mono text-[#22D3EE]">
                    {formatExportRouteBadge(
                      exportRouteLabel ||
                        (exportRoute === 'clean_native'
                          ? 'CleanExport Native'
                          : exportRoute === 'transmux'
                            ? 'Transmux'
                            : exportRoute === 'js_fallback'
                              ? 'JS Yedek'
                              : isNative
                                ? 'CleanExport Native'
                                : 'JS Yedek'),
                      exportResolution,
                      exportFps
                    )}
                  </div>
                  {onSelectExportQuality && (
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { res: '1080p' as ExportResolution, f: 60 as ExportFps, label: '1080p 60 FPS' },
                          { res: '1080p' as ExportResolution, f: 30 as ExportFps, label: '1080p 30 FPS' },
                          { res: '720p' as ExportResolution, f: 30 as ExportFps, label: '720p 30 FPS' },
                        ]
                      ).map((opt) => {
                        const active = exportResolution === opt.res && exportFps === opt.f;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            disabled={isWorking}
                            onClick={() => onSelectExportQuality(opt.res, opt.f)}
                            className={`min-h-[30px] px-1.5 rounded-lg border text-[10px] font-mono font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                              active
                                ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#22D3EE]'
                                : 'border-[#1E222B] bg-[#0D0F13] text-[#8A92A2] hover:border-[#343B4A] hover:text-[#CBD5E1]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {videoPreviewUrl && sessionStatus !== 'export_stale' ? (
                  <video
                    src={videoPreviewUrl}
                    controls
                    playsInline
                    className="w-full aspect-video rounded-lg bg-black border border-[#1E222B]"
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-[#2A2F3B] bg-[#0D0F13] px-3 py-5 text-center text-[11px] text-[#98A0AF] leading-relaxed space-y-2.5">
                    <p>
                      {sessionStatus === 'exporting' || isExporting
                        ? 'Video arka planda hazırlanıyor. Export ve bütünlük doğrulaması bittiğinde buradan izleyebileceksiniz.'
                        : sessionStatus === 'export_stale'
                          ? 'Video içeriği değiştiği için önceki çıktı geçersiz oldu. Devam etmek için “Yeniden Hazırla”ya basın.'
                          : sessionStatus === 'cancelled' || sessionStatus === 'error'
                            ? 'Video henüz hazır değil. “Yeniden Hazırla” ile videoyu dışa aktarabilirsiniz.'
                            : videoNativeUri
                              ? 'Video dışa aktarıldı ve yüklemeye hazır.'
                              : 'Video dışa aktarıldığında burada izleyebilir, ardından onaylayıp YouTube’a yükleyebilirsiniz.'}
                    </p>
                    {onPrepareExport &&
                      !isWorking &&
                      (sessionStatus === 'export_stale' ||
                        sessionStatus === 'cancelled' ||
                        sessionStatus === 'error' ||
                        sessionStatus === 'idle') && (
                        <button
                          type="button"
                          onClick={onPrepareExport}
                          className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#1B1F27] hover:bg-[#262C38] border border-[#2E3543] text-xs font-semibold text-[#22D3EE] cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Yeniden Hazırla</span>
                        </button>
                      )}
                  </div>
                )}

                {(videoFileName || videoSizeBytes > 0 || integrityMessage) && (
                  <div className="space-y-0.5 text-[11px] text-[#8A92A2]">
                    {videoFileName && <div className="truncate font-mono text-[#CBD5E1]">{videoFileName}</div>}
                    {videoSizeBytes > 0 && <div className="font-mono">{formatBytesMb(videoSizeBytes)}</div>}
                    {integrityMessage && <div className="text-[10px]">{integrityMessage}</div>}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Metadata, Chapters, Visibility */}
            <div className="lg:col-span-7 space-y-4">
              {/* AI / Local Title Suggestions */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider flex items-center gap-1.5">
                    <span>Başlık</span>
                    {pkg.source === 'ai' && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium normal-case text-[#22D3EE]">
                        <Sparkles className="w-3 h-3" /> AI Önerisi
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold ${
                        titleScore.status === 'ideal'
                          ? 'border-[#10B981]/40 bg-[#10B981]/12 text-[#6EE7B7]'
                          : titleScore.status === 'short'
                            ? 'border-[#F59E0B]/40 bg-[#F59E0B]/12 text-[#FDE68A]'
                            : 'border-[#EF4444]/40 bg-[#EF4444]/12 text-[#FCA5A5]'
                      }`}
                    >
                      {titleScore.message}
                    </span>
                    <span className="text-[10px] font-mono tabular-nums text-[#7E8799]">
                      {pkg.title.length}/{YOUTUBE_MAX_TITLE_LENGTH}
                    </span>
                  </div>
                </div>

                {unifiedTitleOptions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {unifiedTitleOptions.map((opt, idx) => {
                      const active = opt.title === pkg.title;
                      const matchedStrategy =
                        opt.origin === 'ai'
                          ? pkg.titleStrategies?.find((st) => st.title === opt.title)
                          : undefined;
                      return (
                        <button
                          key={`${opt.origin}-${idx}-${opt.title}`}
                          type="button"
                          disabled={isUploading}
                          onClick={() => onPackageChange({ ...pkg, title: opt.title })}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#E0F2FE]'
                              : 'border-[#1E222B] bg-[#08090B] text-[#98A0AF] hover:border-[#343B4A] hover:text-white'
                          }`}
                        >
                          <span
                            className={`text-[9px] font-bold uppercase ${
                              opt.origin === 'ai' ? 'text-[#22D3EE]' : 'text-[#FBBF24]'
                            }`}
                          >
                            {opt.origin === 'ai' ? matchedStrategy?.label || 'AI' : 'Sen'}
                          </span>
                          <span>{opt.title}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <input
                  type="text"
                  disabled={isUploading}
                  value={pkg.title}
                  onChange={(e) => onPackageChange({ ...pkg, title: e.target.value })}
                  placeholder="YouTube video başlığı"
                  className={`w-full min-h-[42px] rounded-lg bg-[#08090B] border px-3 text-sm font-semibold text-[#F2F4F7] focus:outline-none disabled:opacity-50 ${
                    titleValidation.valid
                      ? 'border-[#252A34] focus:border-[#06B6D4]'
                      : 'border-[#EF4444]/70 focus:border-[#EF4444]'
                  }`}
                />
                {!titleValidation.valid && (
                  <p className="text-[11px] text-[#FCA5A5]">{titleValidation.error}</p>
                )}
                {titleValidation.valid && pkg.title.length > 65 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2.5 py-1.5 text-[11px] text-[#FDE68A]">
                    <span>Başlık 65 karakteri aşıyor; mobilde son kısmı kesilebilir.</span>
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() =>
                        onPackageChange({
                          ...pkg,
                          title: tightenYouTubeTitle(pkg.title, YOUTUBE_IDEAL_TITLE_MAX),
                        })
                      }
                      className="px-2 py-0.5 rounded bg-[#F59E0B] text-[#08090B] text-[10px] font-bold cursor-pointer"
                    >
                      60 kr Sıkılaştır
                    </button>
                  </div>
                )}
                {coverTitleOverlap.hasOverlap && (
                  <div className="flex items-start gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2.5 py-1.5 text-[11px] text-[#FDE68A]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#FBBF24]" />
                    <span>{coverTitleOverlap.warning}</span>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <input
                    type="text"
                    disabled={isUploading}
                    value={customTitleDraft}
                    onChange={(e) => {
                      setCustomTitleDraft(e.target.value);
                      if (customTitleError) setCustomTitleError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomTitle();
                      }
                    }}
                    placeholder="Listeye kendi başlığını ekle…"
                    className="flex-1 min-w-0 min-h-[36px] rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] px-3 text-xs text-[#E5E7EB] focus:outline-none disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={handleAddCustomTitle}
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg bg-[#1B1F27] hover:bg-[#262C38] border border-[#2E3543] text-xs font-semibold text-[#E5E7EB] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Ekle</span>
                  </button>
                </div>
                {customTitleError && (
                  <p className="text-[11px] text-[#FCA5A5]">{customTitleError}</p>
                )}
                {pkg.aiNote && <p className="text-[10px] text-[#7E8799]">{pkg.aiNote}</p>}
              </div>

              {/* Description with auto chapters */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider">
                    Açıklama ve Bölüm Saatleri
                  </label>
                  <span className="text-[10px] font-mono tabular-nums text-[#7E8799]">
                    {pkg.description.length}/{YOUTUBE_MAX_DESCRIPTION_LENGTH}
                  </span>
                </div>
                <textarea
                  rows={6}
                  disabled={isUploading}
                  maxLength={YOUTUBE_MAX_DESCRIPTION_LENGTH}
                  value={pkg.description}
                  onChange={(e) => onPackageChange({ ...pkg, description: e.target.value })}
                  className="w-full rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] px-3 py-2.5 text-xs text-[#E5E7EB] leading-relaxed focus:outline-none disabled:opacity-50"
                />
                {!chapterValidation.valid && chapterValidation.issues[0] && (
                  <p className="text-[10px] text-[#FDE68A]">{chapterValidation.issues[0]}</p>
                )}
              </div>

              {/* Tags (Strict 5-8 limit) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider">
                    Etiketler (5–{YOUTUBE_MAX_TAGS_COUNT} adet, virgülle ayır)
                  </label>
                  <span
                    className={`text-[10px] font-mono tabular-nums ${
                      pkg.tags.length >= 5 && pkg.tags.length <= YOUTUBE_MAX_TAGS_COUNT
                        ? 'text-[#6EE7B7]'
                        : 'text-[#FDE68A]'
                    }`}
                  >
                    {pkg.tags.length}/{YOUTUBE_MAX_TAGS_COUNT} etiket · {tagsCharLen}/{YOUTUBE_MAX_TAGS_TOTAL_LENGTH} kr
                  </span>
                </div>
                <input
                  type="text"
                  disabled={isUploading}
                  value={tagsDraft}
                  onChange={(e) => commitTags(e.target.value)}
                  placeholder="ör. türkçe, oyun, rehber, ipuçları, inceleme"
                  className="w-full min-h-[40px] rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] px-3 text-xs text-[#E5E7EB] focus:outline-none disabled:opacity-50"
                />
              </div>

              {/* Category Selector & Transparent AI/Synthetic Media Disclosure */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3 space-y-1.5">
                  <label
                    htmlFor="yt-category-select"
                    className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider block"
                  >
                    YouTube Kategorisi
                  </label>
                  <select
                    id="yt-category-select"
                    disabled={isUploading}
                    value={pkg.categoryId || '24'}
                    onChange={(e) =>
                      onPackageChange({
                        ...pkg,
                        categoryId: e.target.value as YouTubeCategoryId,
                      })
                    }
                    className="w-full min-h-[38px] rounded-lg bg-[#0D0F13] border border-[#252A34] px-2.5 text-xs font-semibold text-[#F2F4F7] focus:border-[#06B6D4] focus:outline-none disabled:opacity-50"
                  >
                    {YOUTUBE_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} ({opt.id})
                      </option>
                    ))}
                  </select>
                </div>

                <label className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3 flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={isUploading}
                    checked={Boolean(pkg.containsSyntheticMedia)}
                    onChange={(e) =>
                      onPackageChange({
                        ...pkg,
                        containsSyntheticMedia: e.target.checked,
                      })
                    }
                    className="mt-0.5 accent-[#06B6D4] w-4 h-4 shrink-0"
                  />
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#F2F4F7] leading-snug">
                      <span>Değiştirilmiş / Sentetik İçerik (Yapay Zekâ)</span>
                      {voiceoverSource === 'tts' && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#112026] border border-[#06B6D4]/40 text-[9px] font-mono text-[#22D3EE]">
                          AI TTS aktif — kontrol önerilir
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-[#7E8799] leading-snug">
                      {YOUTUBE_SYNTHETIC_MEDIA_NOTICE}
                    </p>
                  </div>
                </label>
              </div>

              {/* Pinned First Comment Draft */}
              <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider">
                    Sabitlenecek İlk Yorum
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(pkg.pinnedCommentDraft || '').catch(() => {});
                      setCopiedPinned(true);
                      window.setTimeout(() => setCopiedPinned(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#13161C] border border-[#252A34] text-[10px] font-semibold text-[#22D3EE] cursor-pointer"
                  >
                    {copiedPinned ? <Check className="w-3 h-3 text-[#34D399]" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedPinned ? 'Kopyalandı' : 'Yorumu Kopyala'}</span>
                  </button>
                </div>
                <textarea
                  rows={2}
                  disabled={isUploading}
                  value={pkg.pinnedCommentDraft || ''}
                  onChange={(e) => onPackageChange({ ...pkg, pinnedCommentDraft: e.target.value })}
                  placeholder="İzleyiciye soru veya puan soran doğal bir ilk yorum…"
                  className="w-full rounded-lg bg-[#0D0F13] border border-[#252A34] focus:border-[#06B6D4] px-3 py-2 text-xs text-[#E5E7EB] leading-snug focus:outline-none disabled:opacity-50"
                />
              </div>

              {/* First 24h Plan B (CTR Düşükse Kullan) */}
              {pkg.planB && (
                <div className="rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/8 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-bold text-[#FDE68A] uppercase tracking-wider">
                      B Planı (CTR Düşükse Kullan)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const txt = `Yedek Başlık (${pkg.planB?.backupStrategyLabel}): ${pkg.planB?.backupTitle}\nYedek Kapak (${pkg.planB?.backupTemplateName}): ${pkg.planB?.backupCoverText}`;
                          navigator.clipboard?.writeText(txt).catch(() => {});
                          setCopiedPlanB(true);
                          window.setTimeout(() => setCopiedPlanB(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0D0F13] border border-[#F59E0B]/40 text-[10px] font-semibold text-[#FDE68A] cursor-pointer"
                      >
                        {copiedPlanB ? <Check className="w-3 h-3 text-[#34D399]" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedPlanB ? 'Kopyalandı' : 'B Planını Kopyala'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onEditThumbnail}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0D0F13] border border-[#252A34] text-[10px] font-semibold text-[#CBD5E1] cursor-pointer"
                      >
                        <ImageIcon className="w-3 h-3" />
                        <span>Kapağı Aç</span>
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-[#FEF3C7] space-y-1">
                    <div>
                      <span className="font-bold text-[#FBBF24]">Yedek Başlık ({pkg.planB.backupStrategyLabel}):</span>{' '}
                      {pkg.planB.backupTitle}
                    </div>
                    <div>
                      <span className="font-bold text-[#FBBF24]">Yedek Kapak ({pkg.planB.backupTemplateName}):</span>{' '}
                      {pkg.planB.backupCoverText}
                    </div>
                  </div>
                </div>
              )}

              {/* Manual Mid-Roll Markers (8:00+ Horizontal Videos) */}
              {midRollMarkers.length > 0 && (
                <div className="rounded-xl border border-[#06B6D4]/30 bg-[#06B6D4]/8 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#A5F3FC] uppercase tracking-wider">
                      Manuel Mid-Roll Noktaları (8+ dk)
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            formatMidRollMarkersCopyText(midRollMarkers)
                          );
                          setCopiedMidRoll(true);
                          setTimeout(() => setCopiedMidRoll(false), 1800);
                        } catch {
                          // ignore clipboard failures in restricted webviews
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0D0F13] border border-[#06B6D4]/40 text-[11px] font-semibold text-[#67E8F9] cursor-pointer"
                    >
                      {copiedMidRoll ? (
                        <>
                          <Check className="w-3 h-3 text-[#34D399]" />
                          <span>Kopyalandı</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Tümünü Kopyala</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="space-y-1 text-[11px] text-[#E2E8F0]">
                    {midRollMarkers.map((m) => (
                      <div
                        key={`${m.timestamp}-${m.sceneIndex}`}
                        className="flex items-center gap-2 rounded-md bg-[#08090B]/70 px-2.5 py-1.5 border border-[#1E222B]"
                      >
                        <span className="font-mono font-bold text-[#22D3EE] tabular-nums shrink-0">
                          {m.timestamp}
                        </span>
                        <span className="text-[#CBD5E1] truncate">{m.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Visibility & Scheduling */}
              <YouTubeVisibilityPicker
                visibility={pkg.visibility}
                scheduledLocalIso={pkg.scheduledLocalIso}
                onVisibilityChange={(visibility) => onPackageChange({ ...pkg, visibility })}
                onScheduledChange={(scheduledLocalIso) =>
                  onPackageChange({ ...pkg, scheduledLocalIso })
                }
                disabled={isUploading}
              />

              {/* Copyright / Originality Pre-Check Summary (Right Before Upload) */}
              <div
                className={`rounded-xl border px-3 py-2.5 space-y-1.5 ${
                  originalityCheck.allClear
                    ? 'border-[#10B981]/40 bg-[#10B981]/8'
                    : 'border-[#F59E0B]/45 bg-[#F59E0B]/10'
                }`}
              >
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#F2F4F7]">
                  <ShieldCheck
                    className={`w-4 h-4 shrink-0 ${
                      originalityCheck.allClear ? 'text-[#34D399]' : 'text-[#FBBF24]'
                    }`}
                  />
                  <span>Telif ve Özgünlük Ön Kontrolü</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[10px]">
                  <div className="rounded-md bg-[#08090B]/70 border border-[#1E222B] px-2 py-1 text-[#CBD5E1]">
                    {originalityCheck.audioLabel}
                  </div>
                  <div
                    className={`rounded-md bg-[#08090B]/70 border border-[#1E222B] px-2 py-1 ${
                      originalityCheck.stockAttributionOk ? 'text-[#CBD5E1]' : 'text-[#FDE68A]'
                    }`}
                  >
                    {originalityCheck.stockAttributionLabel}
                  </div>
                  <div
                    className={`rounded-md bg-[#08090B]/70 border border-[#1E222B] px-2 py-1 font-semibold ${
                      originalityCheck.promptLeakCount === 0 ? 'text-[#6EE7B7]' : 'text-[#FCA5A5]'
                    }`}
                  >
                    {originalityCheck.promptLeakLabel}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="shrink-0 px-4 sm:px-5 py-3 border-t border-[#1E222B] bg-[#0D0F13] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#C8CDD6] cursor-pointer"
            >
              Stüdyoda Düzenle
            </button>
            {onDiscardPending && !isUploading && (
              <button
                type="button"
                onClick={onDiscardPending}
                className="min-h-[42px] px-3 rounded-lg bg-transparent hover:bg-[#1F1517] border border-[#3B1E22] text-xs font-semibold text-[#FCA5A5] cursor-pointer"
              >
                İptal Et / Vazgeç
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onPrepareExport &&
              !isWorking &&
              (sessionStatus === 'export_stale' ||
                sessionStatus === 'cancelled' ||
                sessionStatus === 'error' ||
                sessionStatus === 'idle') && (
                <button
                  type="button"
                  onClick={onPrepareExport}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-lg bg-[#1B1F27] hover:bg-[#262C38] border border-[#2E3543] text-xs font-bold text-[#22D3EE] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Yeniden Hazırla</span>
                </button>
              )}
            {isNative && (!authStatus?.connected || authStatus.reauthRequired) ? (
              <button
                type="button"
                onClick={onOpenYouTubeSettings}
                className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-lg bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-bold cursor-pointer"
              >
                <Tv className="w-4 h-4" />
                <span>{authStatus?.reauthRequired ? 'Tekrar Giriş Yap' : 'YouTube Hesabı Bağla'}</span>
              </button>
            ) : !isNative ? (
              <button
                type="button"
                onClick={handleCopyAll}
                className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-bold cursor-pointer"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'Kopyalandı' : 'Tüm Paketi Kopyala'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!canUploadNow}
                onClick={onConfirmUpload}
                className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-lg bg-[#EF4444] hover:bg-[#DC2626] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Onayla ve YouTube’a Yükle</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
