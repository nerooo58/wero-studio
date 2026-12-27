import { AlertCircle, CheckCircle2, Download, Share2, X } from 'lucide-react';
import {
  ExportFps,
  ExportResolution,
  ExportState,
  VideoFormat,
  getExportOutputResolution,
} from '../types';
import { formatTime } from '../engine/easing';

interface ExportModalProps {
  state: ExportState;
  format: VideoFormat;
  resolution?: ExportResolution;
  fps?: ExportFps;
  onCancel: () => void;
  onClose: () => void;
  onShareNative?: (nativeUri: string, fileName: string) => void;
}

export function ExportModal({
  state,
  format,
  resolution = '1080p',
  fps = 30,
  onCancel,
  onClose,
  onShareNative,
}: ExportModalProps) {
  if (state.status === 'idle') return null;

  const { width, height } = getExportOutputResolution(format, resolution);
  const extLabel = state.fileExtension ? state.fileExtension.toUpperCase() : 'MP4 / WebM';
  const isNativeSaved = Boolean(state.nativeUri);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#11141B] border border-white/[0.1] p-6 shadow-[0_32px_88px_rgba(0,0,0,0.75)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="export-modal-title" className="text-lg font-bold text-[#F4F6FA]">
              {state.status === 'recording' && 'Video Hazırlanıyor'}
              {state.status === 'done' && (isNativeSaved ? 'Video Kaydedildi' : 'Video Hazır')}
              {state.status === 'error' && 'Dışa Aktarma Durduruldu'}
            </h2>
            <p className="mt-1 text-xs font-mono tabular-nums text-[#8792A8]">
              {width}×{height} · {fps} FPS · {extLabel} · {formatTime(state.totalDuration)}
            </p>
          </div>
          {state.status !== 'recording' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-[#8792A8] hover:text-white hover:bg-[#1E2431] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {state.status === 'recording' && (
          <div className="mt-6">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#DCE2EE] mb-2.5">
              <span>
                {formatTime(state.currentTime)} / {formatTime(state.totalDuration)}
              </span>
              <span className="font-semibold text-[#60A5FA]">
                %{Math.round(state.progress)}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#1E2433] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#3B82F6] transition-[width] duration-150"
                style={{ width: `${Math.min(100, Math.max(0, state.progress))}%` }}
              />
            </div>
            <p className="mt-3.5 text-xs text-[#8792A8] leading-relaxed">
              Video kare kare yüksek hassasiyetle işleniyor. İşlem tamamlanana kadar bu ekranı açık tutun.
            </p>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onCancel}
                className="min-h-[42px] px-5 rounded-xl bg-[#171B24] border border-white/[0.1] text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] transition-colors cursor-pointer"
              >
                İptal Et
              </button>
            </div>
          </div>
        )}

        {state.status === 'done' && (
          <div className="mt-5">
            <div className="rounded-xl bg-[#0D1016] border border-white/[0.06] p-4 flex items-start gap-3">
              <span className="w-8 h-8 rounded-full bg-[#22C55E]/15 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
              </span>
              <span className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed pt-1">
                {isNativeSaved
                  ? `Video cihaza kaydedildi (${state.savedLocation || state.fileName}). Paylaş penceresinden galeriye aktarabilirsiniz.`
                  : 'Video oluşturuldu ve indirme başlatıldı.'}
              </span>
            </div>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl bg-[#171B24] border border-white/[0.1] text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] transition-colors cursor-pointer"
              >
                Kapat
              </button>
              {isNativeSaved && state.nativeUri && onShareNative ? (
                <button
                  type="button"
                  onClick={() => onShareNative(state.nativeUri!, state.fileName)}
                  className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Kaydet / Paylaş</span>
                </button>
              ) : (
                state.downloadUrl && (
                  <a
                    href={state.downloadUrl}
                    download={state.fileName}
                    className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Tekrar İndir</span>
                  </a>
                )
              )}
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="mt-5">
            <div className="rounded-xl bg-[#0D1016] border border-[#F87171]/20 p-4 flex items-start gap-3">
              <span className="w-8 h-8 rounded-full bg-[#F87171]/15 flex items-center justify-center shrink-0">
                <AlertCircle className="w-4 h-4 text-[#FCA5A5]" />
              </span>
              <span className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed pt-1">
                {state.errorMessage || 'Video dışa aktarılırken beklenmeyen bir hata oluştu.'}
              </span>
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-5 rounded-xl bg-[#1F2636] hover:bg-[#293348] text-sm font-semibold text-[#F4F6FA] transition-colors cursor-pointer"
              >
                Tamam
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
