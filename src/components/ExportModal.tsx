import { AlertCircle, CheckCircle2, Download, Share2, X } from 'lucide-react';
import { ExportState, VideoFormat, getResolution } from '../types';
import { formatTime } from '../engine/easing';

interface ExportModalProps {
  state: ExportState;
  format: VideoFormat;
  onCancel: () => void;
  onClose: () => void;
  onShareNative?: (nativeUri: string, fileName: string) => void;
}

export function ExportModal({
  state,
  format,
  onCancel,
  onClose,
  onShareNative,
}: ExportModalProps) {
  if (state.status === 'idle') return null;

  const { width, height } = getResolution(format);
  const extLabel = state.fileExtension ? state.fileExtension.toUpperCase() : 'MP4 / WebM';
  const isNativeSaved = Boolean(state.nativeUri);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-md rounded-xl bg-[#151820] border border-[#2A303E] p-6 shadow-[0_28px_80px_rgba(0,0,0,0.7)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="export-modal-title" className="text-lg font-bold text-[#F3F6FA]">
              {state.status === 'recording' && 'Video Hazırlanıyor'}
              {state.status === 'done' && (isNativeSaved ? 'Video Kaydedildi' : 'Video İndirmeye Hazır')}
              {state.status === 'error' && 'Dışa Aktarma Durduruldu'}
            </h2>
            <p className="mt-1 text-xs font-mono tabular-nums text-[#8C98AB]">
              {width}×{height} · 30 FPS · {extLabel} · {formatTime(state.totalDuration)}
            </p>
          </div>
          {state.status !== 'recording' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#8C98AB] hover:text-white hover:bg-[#232936] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {state.status === 'recording' && (
          <div className="mt-6">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#CBD5E1] mb-2">
              <span>
                {formatTime(state.currentTime)} / {formatTime(state.totalDuration)}
              </span>
              <span>%{Math.round(state.progress)}</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#242A36] overflow-hidden">
              <div
                className="h-full bg-[#3B82F6] transition-[width] duration-150"
                style={{ width: `${Math.min(100, Math.max(0, state.progress))}%` }}
              />
            </div>
            <p className="mt-3 text-xs text-[#8C98AB] leading-relaxed">
              Gerçek zamanlı kayıt alınıyor. İşlem tamamlanana kadar bu ekranı açık tutun;
              dosya bittiğinde otomatik olarak kaydedilecektir.
            </p>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 rounded-md border border-[#323A4A] text-sm font-medium text-[#CBD5E1] hover:bg-[#232936] transition-colors cursor-pointer"
              >
                İptal Et
              </button>
            </div>
          </div>
        )}

        {state.status === 'done' && (
          <div className="mt-5">
            <div className="flex items-start gap-3 text-sm text-[#D1FAE5]">
              <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
              <span className="text-[#CBD5E1] leading-relaxed">
                {isNativeSaved
                  ? `Video cihaza kaydedildi (${state.savedLocation || state.fileName}). Paylaş / Kaydet penceresinden galeriye veya istediğiniz uygulamaya aktarabilirsiniz.`
                  : 'Video oluşturuldu ve indirme başlatıldı. Otomatik başlamadıysa aşağıdaki düğmeden tekrar indirebilirsiniz.'}
              </span>
            </div>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-md border border-[#323A4A] text-sm font-medium text-[#CBD5E1] hover:bg-[#232936] transition-colors cursor-pointer"
              >
                Kapat
              </button>
              {isNativeSaved && state.nativeUri && onShareNative ? (
                <button
                  type="button"
                  onClick={() => onShareNative(state.nativeUri!, state.fileName)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Kaydet / Paylaş</span>
                </button>
              ) : (
                state.downloadUrl && (
                  <a
                    href={state.downloadUrl}
                    download={state.fileName}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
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
            <div className="flex items-start gap-3 text-sm text-[#CBD5E1]">
              <AlertCircle className="w-5 h-5 text-[#F87171] shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                {state.errorMessage || 'Video dışa aktarılırken beklenmeyen bir hata oluştu.'}
              </span>
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-md bg-[#232936] hover:bg-[#2E3646] text-sm font-medium text-[#F3F6FA] transition-colors cursor-pointer"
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
