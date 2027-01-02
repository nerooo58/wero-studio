import { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Download, FileText, Info, Share2, ShieldCheck, X } from 'lucide-react';
import {
  ExportFps,
  ExportResolution,
  ExportState,
  VideoFormat,
  getExportProfileSummary,
} from '../types';
import { formatTime } from '../engine/easing';
import { formatExportRouteBadge } from '../engine/exportReliability';
import { saveDiagnosticsLog } from '../diagnostics/crashLogger';

interface ExportModalProps {
  state: ExportState;
  format: VideoFormat;
  resolution?: ExportResolution;
  fps?: ExportFps;
  onCancel: () => void;
  onClose: () => void;
  onShareNative?: (nativeUri: string, fileName: string) => void;
  onSelectQualityPreset?: (resolution: ExportResolution, fps: ExportFps) => void;
  keepScreenAwakeActive?: boolean;
}

export function ExportModal({
  state,
  format,
  resolution = '1080p',
  fps = 30,
  onCancel,
  onClose,
  onShareNative,
  onSelectQualityPreset,
  keepScreenAwakeActive = false,
}: ExportModalProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [logSaving, setLogSaving] = useState(false);
  const [logSaveFeedback, setLogSaveFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [qualityNoticeDismissed, setQualityNoticeDismissed] = useState(false);

  useEffect(() => {
    if (state.status !== 'recording') return;
    const baseStart = state.startedAt || Date.now();
    const updateElapsed = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseStart) / 1000)));
    };
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 500);
    return () => window.clearInterval(timer);
  }, [state.status, state.startedAt]);

  useEffect(() => {
    if (state.status === 'idle' || state.status === 'recording') {
      setQualityNoticeDismissed(false);
    }
    if (state.status === 'idle') {
      setLogSaveFeedback(null);
      setElapsedSec(0);
    }
  }, [state.status]);

  if (state.status === 'idle') return null;

  const actualRes = state.actualResolution ?? resolution;
  const actualFps = state.actualFps ?? fps;
  const profile = getExportProfileSummary(format, actualRes, actualFps);
  const extLabel = state.fileExtension ? state.fileExtension.toUpperCase() : 'MP4 / WebM';
  const isNativeSaved = Boolean(state.nativeUri);
  const routeLabel =
    state.exportRouteLabel ||
    (state.exportRoute === 'clean_native'
      ? 'CleanExport Native'
      : state.exportRoute === 'transmux'
        ? 'Transmux'
        : state.exportRoute === 'js_fallback'
          ? 'JS Yedek'
          : null);

  const handleSaveLog = async () => {
    if (logSaving) return;
    setLogSaving(true);
    try {
      const reason =
        state.status === 'error'
          ? `Export hatası: ${state.errorMessage || 'Bilinmeyen hata'}`
          : state.status === 'recording'
            ? `Export sırasında manuel kayıt (%${Math.round(state.progress)} — ${state.stageLabel || 'işleniyor'})`
            : 'Export tamamlandıktan sonra manuel log kaydı';
      const saved = await saveDiagnosticsLog({
        prefix: 'wero-log',
        reason,
      });
      setLogSaveFeedback({
        ok: true,
        message: `Log kaydedildi: ${saved.savedLocation}`,
      });
    } catch (err) {
      setLogSaveFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Log kaydedilemedi.',
      });
    } finally {
      setLogSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-[#0D0F13] border border-[#1E222B] p-6 shadow-[0_32px_88px_rgba(0,0,0,0.8)]">
        <>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="export-modal-title" className="font-display text-lg font-bold text-[#F2F4F7]">
                  {state.status === 'recording' && 'Video Hazırlanıyor'}
                  {state.status === 'done' && (isNativeSaved ? 'Video Kaydedildi' : 'Video Hazır')}
                  {state.status === 'error' && 'Dışa Aktarma Durduruldu'}
                </h2>
                <p className="mt-1 text-xs font-mono tabular-nums text-[#8A92A2]">
                  {profile.width}×{profile.height} · {actualFps} FPS · ~{profile.bitrateMbps} Mbps · {extLabel} · {formatTime(state.totalDuration)}
                </p>
                {routeLabel && (
                  <div className="mt-1.5 inline-flex items-center px-2 py-0.5 rounded-md border border-[#1E222B] bg-[#11141A] text-[10px] font-mono text-[#22D3EE]">
                    {formatExportRouteBadge(routeLabel, actualRes, actualFps)}
                  </div>
                )}
              </div>
              {state.status !== 'recording' && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Kapat"
                  className="w-11 h-11 inline-flex items-center justify-center rounded-xl text-[#8A92A2] hover:text-white hover:bg-[#1B1F27] transition-colors shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {state.status === 'recording' && (
              <div className="mt-5">
                <div className="mb-3 rounded-xl border border-[#1E222B] bg-[#08090B] px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-[#E2E8F0] truncate">
                    {state.stageLabel || 'Video hazırlanıyor…'}
                  </span>
                  <span className="shrink-0 text-[11px] font-mono tabular-nums text-[#94A3B8]">
                    Geçen: {formatTime(elapsedSec)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#DCE2EE] mb-2">
                  <span>
                    {formatTime(state.currentTime)} / {formatTime(state.totalDuration)}
                  </span>
                  <span className="font-semibold text-[#22D3EE]">
                    %{Math.round(state.progress)}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#1B1F27] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#06B6D4] transition-[width] duration-150"
                    style={{ width: `${Math.min(100, Math.max(0, state.progress))}%` }}
                  />
                </div>
                <div className="mt-3 rounded-xl border border-[#10B981]/25 bg-[#10B981]/8 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[#A7F3D0]">
                  <ShieldCheck className="w-4 h-4 shrink-0 text-[#34D399]" />
                  <span>
                    {keepScreenAwakeActive
                      ? 'Ekran export bitene kadar sürekli açık tutuluyor.'
                      : 'Video kare kare yüksek hassasiyetle işleniyor. İşlem bitene kadar ekranı açık tutun.'}
                  </span>
                </div>
                {state.downgradeNotice && (
                  <div className="mt-3 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-3 text-xs text-[#FDE68A] leading-relaxed">
                    {state.downgradeNotice}
                  </div>
                )}
                {logSaveFeedback && (
                  <div
                    className={`mt-3 rounded-xl border px-3 py-2 text-[11px] leading-snug ${
                      logSaveFeedback.ok
                        ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#A7F3D0]'
                        : 'border-[#F87171]/35 bg-[#F87171]/10 text-[#FECACA]'
                    }`}
                  >
                    {logSaveFeedback.message}
                  </div>
                )}
                <div className="mt-5 flex items-center justify-between gap-2.5">
                  <button
                    type="button"
                    disabled={logSaving}
                    onClick={handleSaveLog}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-[#252A34] bg-[#08090B] hover:bg-[#13161C] text-xs font-medium text-[#98A0AF] hover:text-[#22D3EE] transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{logSaving ? 'Kaydediliyor…' : 'Son Logu Kaydet'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onCancel}
                    className="min-h-[42px] px-5 rounded-xl bg-[#13161C] border border-[#252A34] text-sm font-semibold text-[#CBD5E1] hover:bg-[#222733] transition-colors cursor-pointer"
                  >
                    İptal Et
                  </button>
                </div>
              </div>
            )}

            {state.status === 'done' && (
              <div className="mt-5">
                <div className="rounded-xl bg-[#08090B] border border-[#1A1D24] p-4 flex items-start gap-3">
                  <span className="w-8 h-8 rounded-full bg-[#22C55E]/15 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
                  </span>
                  <span className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed pt-1">
                    {isNativeSaved
                      ? `Video cihaza kaydedildi (${state.savedLocation || state.fileName}). Paylaş penceresinden galeriye aktarabilirsiniz.`
                      : 'Video oluşturuldu ve indirme başlatıldı.'}
                  </span>
                </div>
                {state.integrityNotice && (
                  <div className="mt-3 rounded-xl border border-[#06B6D4]/30 bg-[#06B6D4]/10 p-3 text-xs text-[#CFFAFE] leading-relaxed">
                    {state.integrityNotice}
                  </div>
                )}
                {(state.downgradeNotice || state.fallbackNotice) && (
                  <div className="mt-3 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-3 space-y-1 text-xs text-[#FDE68A] leading-relaxed">
                    {state.downgradeNotice && <div>{state.downgradeNotice}</div>}
                    {state.fallbackNotice && (
                      <div className="text-[#FCD34D]/90">{state.fallbackNotice}</div>
                    )}
                  </div>
                )}
                {!qualityNoticeDismissed && state.qualityStatus === 'checking' && (
                  <div className="mt-3 rounded-xl border border-[#1E222B] bg-[#0B0D11] px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-[#98A0AF]">
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Info className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
                      <span className="truncate">Teknik kalite kontrolü arka planda yapılıyor…</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setQualityNoticeDismissed(true)}
                      aria-label="Uyarıyı kapat"
                      className="p-1 rounded-lg text-[#64748B] hover:text-[#E2E8F0] hover:bg-[#1B1F27] transition-colors shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {!qualityNoticeDismissed && state.qualityStatus === 'unavailable' && (
                  <div className="mt-3 rounded-xl border border-[#334155]/70 bg-[#11151C] px-3 py-2.5 flex items-start justify-between gap-2 text-[11px] text-[#CBD5E1] leading-snug">
                    <div className="flex items-start gap-2 min-w-0">
                      <Info className="w-3.5 h-3.5 text-[#94A3B8] shrink-0 mt-0.5" />
                      <div>
                        <div className="font-medium text-[#E2E8F0]">Teknik kalite kontrolü yapılamadı</div>
                        <div className="text-[#94A3B8] mt-0.5">
                          {state.qualityReport?.errorMessage ||
                            'Video yine de hazır; bu ortamda otomatik kontrol çalıştırılamadı.'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQualityNoticeDismissed(true)}
                      aria-label="Uyarıyı kapat"
                      className="p-1 rounded-lg text-[#64748B] hover:text-[#E2E8F0] hover:bg-[#1B1F27] transition-colors shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {!qualityNoticeDismissed &&
                  state.qualityStatus === 'done' &&
                  state.qualityReport &&
                  state.qualityReport.status === 'checked' && (
                    <div
                      className={`mt-3 rounded-xl border px-3 py-2.5 flex items-start justify-between gap-2 text-[11px] leading-snug ${
                        state.qualityReport.level === 'ok'
                          ? 'border-[#10B981]/30 bg-[#10B981]/10 text-[#A7F3D0]'
                          : 'border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#FDE68A]'
                      }`}
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        {state.qualityReport.level === 'ok' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-[#FBBF24] shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium">
                            {state.qualityReport.level === 'ok'
                              ? 'Teknik kalite kontrolü temiz'
                              : `${state.qualityReport.summary} (Bilgi amaçlı)`}
                          </div>
                          {state.qualityReport.level !== 'ok' && (
                            <ul className="mt-1 space-y-0.5 text-[10.5px] text-[#FEF3C7]/90 list-disc list-inside">
                              {state.qualityReport.checks
                                .filter((c) => c.level !== 'ok')
                                .map((c) => (
                                  <li key={c.id}>{c.message}</li>
                                ))}
                            </ul>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setQualityNoticeDismissed(true)}
                        aria-label="Uyarıyı kapat"
                        className="p-1 rounded-lg opacity-75 hover:opacity-100 hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                {onSelectQualityPreset && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { res: '1080p' as ExportResolution, f: 60 as ExportFps, label: '1080p 60 FPS' },
                        { res: '1080p' as ExportResolution, f: 30 as ExportFps, label: '1080p 30 FPS' },
                        { res: '720p' as ExportResolution, f: 30 as ExportFps, label: '720p 30 FPS' },
                      ]
                    ).map((opt) => {
                      const active = resolution === opt.res && fps === opt.f;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => onSelectQualityPreset(opt.res, opt.f)}
                          className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#22D3EE]'
                              : 'border-[#1E222B] bg-[#08090B] text-[#8A92A2] hover:border-[#343B4A] hover:text-[#CBD5E1]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                {logSaveFeedback && (
                  <div
                    className={`mt-3 rounded-xl border px-3 py-2 text-[11px] leading-snug ${
                      logSaveFeedback.ok
                        ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#A7F3D0]'
                        : 'border-[#F87171]/35 bg-[#F87171]/10 text-[#FECACA]'
                    }`}
                  >
                    {logSaveFeedback.message}
                  </div>
                )}
                <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={logSaving}
                      onClick={handleSaveLog}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-[#252A34] bg-[#08090B] hover:bg-[#13161C] text-xs font-medium text-[#98A0AF] hover:text-[#22D3EE] transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{logSaving ? 'Kaydediliyor…' : 'Son Logu Kaydet'}</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[42px] px-4 rounded-xl bg-[#13161C] border border-[#252A34] text-sm font-semibold text-[#CBD5E1] hover:bg-[#222733] transition-colors cursor-pointer"
                    >
                      Kapat
                    </button>
                    {isNativeSaved && state.nativeUri && onShareNative ? (
                      <button
                        type="button"
                        onClick={() => onShareNative(state.nativeUri!, state.fileName)}
                        className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-sm font-semibold transition-colors cursor-pointer"
                      >
                        <Share2 className="w-4 h-4" />
                        <span>Kaydet / Paylaş</span>
                      </button>
                    ) : (
                      state.downloadUrl && (
                        <a
                          href={state.downloadUrl}
                          download={state.fileName}
                          className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-sm font-semibold transition-colors"
                        >
                          <Download className="w-4 h-4" />
                          <span>Tekrar İndir</span>
                        </a>
                      )
                    )}
                  </div>
                </div>
              </div>
            )}

            {state.status === 'error' && (
              <div className="mt-5">
                <div className="rounded-xl bg-[#08090B] border border-[#F87171]/20 p-4 flex items-start gap-3">
                  <span className="w-8 h-8 rounded-full bg-[#F87171]/15 flex items-center justify-center shrink-0">
                    <AlertCircle className="w-4 h-4 text-[#FCA5A5]" />
                  </span>
                  <span className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed pt-1">
                    {state.errorMessage || 'Video dışa aktarılırken beklenmeyen bir hata oluştu.'}
                  </span>
                </div>
                {onSelectQualityPreset && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { res: '1080p' as ExportResolution, f: 60 as ExportFps, label: '1080p 60 FPS' },
                        { res: '1080p' as ExportResolution, f: 30 as ExportFps, label: '1080p 30 FPS' },
                        { res: '720p' as ExportResolution, f: 30 as ExportFps, label: '720p 30 FPS' },
                      ]
                    ).map((opt) => {
                      const active = resolution === opt.res && fps === opt.f;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => onSelectQualityPreset(opt.res, opt.f)}
                          className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#22D3EE]'
                              : 'border-[#1E222B] bg-[#08090B] text-[#8A92A2] hover:border-[#343B4A] hover:text-[#CBD5E1]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                {logSaveFeedback && (
                  <div
                    className={`mt-3 rounded-xl border px-3 py-2 text-[11px] leading-snug ${
                      logSaveFeedback.ok
                        ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#A7F3D0]'
                        : 'border-[#F87171]/35 bg-[#F87171]/10 text-[#FECACA]'
                    }`}
                  >
                    {logSaveFeedback.message}
                  </div>
                )}
                <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={logSaving}
                      onClick={handleSaveLog}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-[#252A34] bg-[#08090B] hover:bg-[#13161C] text-xs font-medium text-[#98A0AF] hover:text-[#22D3EE] transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{logSaving ? 'Kaydediliyor…' : 'Son Logu Kaydet'}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-[42px] px-5 rounded-xl bg-[#1B1F27] hover:bg-[#252B36] text-sm font-semibold text-[#F2F4F7] transition-colors cursor-pointer"
                  >
                    Tamam
                  </button>
                </div>
              </div>
            )}
        </>
      </div>
    </div>
  );
}
