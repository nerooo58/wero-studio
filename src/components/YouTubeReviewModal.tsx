import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import {
  formatFullPackageCopyText,
  parseAndValidateScheduleUtc,
  sanitizeYouTubeTags,
} from '../youtube/packager';
import {
  YOUTUBE_MAX_DESCRIPTION_LENGTH,
  YOUTUBE_MAX_TAGS_TOTAL_LENGTH,
  YOUTUBE_MAX_TITLE_LENGTH,
  YouTubeAuthStatus,
  YouTubePackageDraft,
  YouTubeThumbnailBundle,
  YouTubeUploadProgress,
  YouTubeUploadResult,
} from '../youtube/types';
import { isNativeYouTubeSupported } from '../youtube/youtubeService';
import { YouTubeVisibilityPicker } from './YouTubeVisibilityPicker';

interface YouTubeReviewModalProps {
  open: boolean;
  onClose: () => void;
  pkg: YouTubePackageDraft;
  onPackageChange: (next: YouTubePackageDraft) => void;
  thumbnail: YouTubeThumbnailBundle | null;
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
  authStatus: YouTubeAuthStatus | null;
  onOpenYouTubeSettings: () => void;
  uploadProgress: YouTubeUploadProgress;
  uploadResult: YouTubeUploadResult | null;
  uploadError?: string | null;
  onConfirmUpload: () => void;
  onCancelUpload: () => void;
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
  thumbnail,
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
  authStatus,
  onOpenYouTubeSettings,
  uploadProgress,
  uploadResult,
  uploadError,
  onConfirmUpload,
  onCancelUpload,
}: YouTubeReviewModalProps) {
  const [tagsDraft, setTagsDraft] = useState(pkg.tags.join(', '));
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setTagsDraft(pkg.tags.join(', '));
  }, [pkg.tags, open]);

  const isNative = isNativeYouTubeSupported();
  const isWorking =
    uploadProgress.phase === 'exporting' ||
    uploadProgress.phase === 'verifying' ||
    uploadProgress.phase === 'thumbnail' ||
    uploadProgress.phase === 'copywriting' ||
    uploadProgress.phase === 'initializing' ||
    uploadProgress.phase === 'uploading_video' ||
    uploadProgress.phase === 'uploading_thumbnail';

  const scheduleInvalid = useMemo(() => {
    if (pkg.visibility !== 'scheduled') return false;
    return !parseAndValidateScheduleUtc(pkg.scheduledLocalIso).valid;
  }, [pkg.visibility, pkg.scheduledLocalIso]);

  const tagsCharLen = useMemo(() => pkg.tags.join(',').length, [pkg.tags]);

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

  const handleCopyAll = () => {
    const text = formatFullPackageCopyText(pkg);
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const canUploadNow =
    !isWorking &&
    !scheduleInvalid &&
    pkg.title.trim().length >= 2 &&
    (!isNative || Boolean(authStatus?.connected && !authStatus.reauthRequired));

  return (
    <div
      className="fixed inset-0 z-[85] bg-black/85 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="YouTube İncele ve Onayla"
    >
      <div className="w-full max-w-5xl max-h-[94dvh] rounded-2xl bg-[#0D0F13] border border-[#262B36] shadow-[0_32px_96px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden">
        {/* Header */}
        <header className="shrink-0 h-14 px-4 sm:px-5 border-b border-[#1E222B] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#F87171] inline-flex items-center justify-center shrink-0">
              <Tv className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold text-[#F2F4F7] truncate">
                İncele ve Onayla — YouTube Paketi
              </h2>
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
              </div>
            </div>
          )}

          {/* Live Upload Progress Bar */}
          {isWorking && (
            <div className="rounded-xl border border-[#06B6D4]/40 bg-[#06B6D4]/8 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold text-[#E0F2FE]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#22D3EE]" />
                  <span>{uploadProgress.message || 'İşleniyor…'}</span>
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
            <div className="rounded-xl border border-[#EF4444]/45 bg-[#EF4444]/10 px-3.5 py-2.5 flex items-start gap-2 text-xs text-[#FCA5A5]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Two-column Review Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Video + Thumbnail Previews */}
            <div className="lg:col-span-5 space-y-4">
              {/* Thumbnail Preview */}
              <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider">
                    Kapak Fotosu (1280×720)
                  </span>
                  {thumbnail && (
                    <span className="text-[10px] font-mono text-[#7E8799]">
                      {formatBytesMb(thumbnail.byteSize)}
                    </span>
                  )}
                </div>

                <div className="aspect-video rounded-lg overflow-hidden bg-[#13161C] border border-[#1E222B] flex items-center justify-center">
                  {thumbnail?.objectUrl ? (
                    <img
                      src={thumbnail.objectUrl}
                      alt="Otomatik oluşturulan YouTube kapağı"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1.5 text-[#64748B] text-xs">
                      <ImageIcon className="w-6 h-6" />
                      <span>Kapak hazırlanıyor…</span>
                    </div>
                  )}
                </div>

                {thumbnail?.templateName && (
                  <div className="text-[11px] text-[#8A92A2] truncate">
                    Şablon: <span className="text-[#E5E7EB]">{thumbnail.templateName}</span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isRegeneratingThumbnail || isWorking}
                    onClick={onRegenerateThumbnail}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#E5E7EB] cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRegeneratingThumbnail ? 'animate-spin' : ''}`} />
                    <span>Yeniden Üret</span>
                  </button>
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={onEditThumbnail}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#22D3EE] cursor-pointer disabled:opacity-50"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Kapağı Düzenle</span>
                  </button>
                </div>
              </div>

              {/* Exported Video Preview & Integrity */}
              <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider">
                    Video Dosyası
                  </span>
                  {integrityValid === true && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#10B981]/15 text-[#6EE7B7]">
                      Doğrulandı
                    </span>
                  )}
                  {integrityValid === false && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#EF4444]/15 text-[#FCA5A5]">
                      Kontrol Başarısız
                    </span>
                  )}
                </div>

                {videoPreviewUrl ? (
                  <video
                    src={videoPreviewUrl}
                    controls
                    playsInline
                    className="w-full aspect-video rounded-lg bg-black border border-[#1E222B]"
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-[#2A2F3B] bg-[#0D0F13] px-3 py-5 text-center text-[11px] text-[#98A0AF] leading-relaxed">
                    {videoNativeUri
                      ? 'Video dışa aktarıldı ve yüklemeye hazır.'
                      : '“Onayla ve YouTube’a Yükle” dediğinizde önce MP4 oluşturulup bütünlük kontrolü yapılır, ardından yüklenir.'}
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
                  <span className="text-[10px] font-mono tabular-nums text-[#7E8799]">
                    {pkg.title.length}/{YOUTUBE_MAX_TITLE_LENGTH}
                  </span>
                </div>

                {pkg.titleSuggestions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {pkg.titleSuggestions.map((s, idx) => {
                      const active = s === pkg.title;
                      return (
                        <button
                          key={`${idx}-${s}`}
                          type="button"
                          disabled={isWorking}
                          onClick={() => onPackageChange({ ...pkg, title: s })}
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#E0F2FE]'
                              : 'border-[#1E222B] bg-[#08090B] text-[#98A0AF] hover:border-[#343B4A] hover:text-white'
                          }`}
                        >
                          {s}
                        </button>
                      );
                    })}
                  </div>
                )}

                <input
                  type="text"
                  disabled={isWorking}
                  maxLength={YOUTUBE_MAX_TITLE_LENGTH}
                  value={pkg.title}
                  onChange={(e) => onPackageChange({ ...pkg, title: e.target.value })}
                  placeholder="YouTube video başlığı"
                  className="w-full min-h-[42px] rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] px-3 text-sm font-semibold text-[#F2F4F7] focus:outline-none disabled:opacity-50"
                />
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
                  disabled={isWorking}
                  maxLength={YOUTUBE_MAX_DESCRIPTION_LENGTH}
                  value={pkg.description}
                  onChange={(e) => onPackageChange({ ...pkg, description: e.target.value })}
                  className="w-full rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] px-3 py-2.5 text-xs text-[#E5E7EB] leading-relaxed focus:outline-none disabled:opacity-50"
                />
              </div>

              {/* Tags */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider">
                    Etiketler (virgülle ayır)
                  </label>
                  <span className="text-[10px] font-mono tabular-nums text-[#7E8799]">
                    {tagsCharLen}/{YOUTUBE_MAX_TAGS_TOTAL_LENGTH} karakter
                  </span>
                </div>
                <input
                  type="text"
                  disabled={isWorking}
                  value={tagsDraft}
                  onChange={(e) => commitTags(e.target.value)}
                  placeholder="ör. türkçe, oyun, rehber"
                  className="w-full min-h-[40px] rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] px-3 text-xs text-[#E5E7EB] focus:outline-none disabled:opacity-50"
                />
              </div>

              {/* Visibility & Scheduling */}
              <YouTubeVisibilityPicker
                visibility={pkg.visibility}
                scheduledLocalIso={pkg.scheduledLocalIso}
                onVisibilityChange={(visibility) => onPackageChange({ ...pkg, visibility })}
                onScheduledChange={(scheduledLocalIso) =>
                  onPackageChange({ ...pkg, scheduledLocalIso })
                }
                disabled={isWorking}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="shrink-0 px-4 sm:px-5 py-3 border-t border-[#1E222B] bg-[#0D0F13] flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            disabled={isWorking}
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#C8CDD6] cursor-pointer disabled:opacity-50"
          >
            Stüdyoda Düzenle
          </button>

          <div className="flex flex-wrap items-center gap-2">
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
