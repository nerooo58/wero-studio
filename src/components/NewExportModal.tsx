import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { VideoFormat } from '../types';
import { formatTime } from '../engine/easing';
import {
  NEW_EXPORT_DEFAULT_QUALITY,
  NEW_EXPORT_QUALITY_ORDER,
  NewExportQualityId,
  NewExportQualityProbeResult,
  buildNewExportProbeReportText,
  getNewExportQualityConfig,
} from '../engine/newExport';

export interface NewExportState {
  status: 'idle' | 'configuring' | 'recording' | 'done' | 'error';
  selectedQuality: NewExportQualityId;
  probingQualities: boolean;
  qualityProbes: Partial<Record<NewExportQualityId, NewExportQualityProbeResult>>;
  stageLabel: string;
  progress: number;
  currentFrame: number;
  totalFrames: number;
  currentTime: number;
  totalDuration: number;
  bytesWritten: number;
  elapsedMs: number;
  fpsActual: number;
  keepScreenAwakeActive: boolean;
  fileName: string;
  nativeUri: string | null;
  savedLocation: string | null;
  blobUrl: string | null;
  codecUsed: string | null;
  hardwareAccelerationUsed: HardwareAcceleration | null;
  audioEncoded: boolean;
  warnings: string[];
  logText: string | null;
  errorMessage: string | null;
  errorLog: string | null;
}

export const INITIAL_NEW_EXPORT_STATE: NewExportState = {
  status: 'idle',
  selectedQuality: NEW_EXPORT_DEFAULT_QUALITY,
  probingQualities: false,
  qualityProbes: {},
  stageLabel: '',
  progress: 0,
  currentFrame: 0,
  totalFrames: 0,
  currentTime: 0,
  totalDuration: 0,
  bytesWritten: 0,
  elapsedMs: 0,
  fpsActual: 0,
  keepScreenAwakeActive: false,
  fileName: '',
  nativeUri: null,
  savedLocation: null,
  blobUrl: null,
  codecUsed: null,
  hardwareAccelerationUsed: null,
  audioEncoded: false,
  warnings: [],
  logText: null,
  errorMessage: null,
  errorLog: null,
};

interface NewExportModalProps {
  state: NewExportState;
  format: VideoFormat;
  onCancel: () => void;
  onClose: () => void;
  onShareNative?: (nativeUri: string, fileName: string) => void;
  onSelectQuality?: (quality: NewExportQualityId) => void;
  onStartExport?: () => void;
  onRetryProbe?: () => void;
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function NewExportModal({
  state,
  format,
  onCancel,
  onClose,
  onShareNative,
  onSelectQuality,
  onStartExport,
  onRetryProbe,
}: NewExportModalProps) {
  const [copiedError, setCopiedError] = useState(false);
  const [copiedProbe, setCopiedProbe] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);
  const errorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const probeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const logTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (state.status === 'idle' || state.status === 'recording') {
      setCopiedError(false);
      setCopiedProbe(false);
      setCopiedLog(false);
    }
  }, [state.status]);

  if (state.status === 'idle') return null;

  const qualityConfig = getNewExportQualityConfig(format, state.selectedQuality);
  const elapsedSec = Math.max(0, Math.floor(state.elapsedMs / 1000));
  const isNativeSaved = Boolean(state.nativeUri);

  const selectedProbe = state.qualityProbes[state.selectedQuality];
  const anyUnsupported = NEW_EXPORT_QUALITY_ORDER.some((id) => {
    const p = state.qualityProbes[id];
    return Boolean(p && !p.supported);
  });
  const probeReportText =
    anyUnsupported && !state.probingQualities
      ? buildNewExportProbeReportText(format, state.qualityProbes)
      : '';
  const canStart = Boolean(!state.probingQualities && selectedProbe?.supported && onStartExport);

  const copyTextWithFallback = async (
    text: string,
    textarea: HTMLTextAreaElement | null,
    onSuccess: () => void
  ) => {
    if (!text) return;
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok && textarea) {
      try {
        textarea.focus();
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
    }

    if (ok) {
      onSuccess();
    }
  };

  const handleCopyErrorLog = async () => {
    const text = state.errorLog || state.errorMessage || '';
    await copyTextWithFallback(text, errorTextareaRef.current, () => {
      setCopiedError(true);
      window.setTimeout(() => setCopiedError(false), 2000);
    });
  };

  const handleCopyProbeReport = async () => {
    await copyTextWithFallback(probeReportText, probeTextareaRef.current, () => {
      setCopiedProbe(true);
      window.setTimeout(() => setCopiedProbe(false), 2000);
    });
  };

  const handleCopyExportLog = async () => {
    const text = state.logText || '';
    await copyTextWithFallback(text, logTextareaRef.current, () => {
      setCopiedLog(true);
      window.setTimeout(() => setCopiedLog(false), 2000);
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-export-modal-title"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-[#0D0F13] border border-[#1E222B] p-6 shadow-[0_32px_88px_rgba(0,0,0,0.8)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="new-export-modal-title"
              className="font-display text-lg font-bold text-[#F2F4F7]"
            >
              {state.status === 'configuring' && 'Export — Kalite Seçimi'}
              {state.status === 'recording' && 'Export'}
              {state.status === 'done' && (isNativeSaved ? 'Video Galeriye Kaydedildi' : 'Video Hazır')}
              {state.status === 'error' && 'Export Durduruldu'}
            </h2>
            <p className="mt-1 text-xs font-mono tabular-nums text-[#8A92A2]">
              {qualityConfig.width}×{qualityConfig.height} · {qualityConfig.fps} FPS · ~
              {qualityConfig.bitrateMbps} Mbps · H.264 fMP4 · {formatTime(state.totalDuration)}
            </p>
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

        {state.status === 'configuring' && (
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between gap-2 text-xs text-[#94A3B8]">
              <span>
                En-boy oranı:{' '}
                <strong className="font-mono text-[#E2E8F0]">
                  {format === '16:9' ? '16:9 (Yatay)' : '9:16 (Dikey)'}
                </strong>
              </span>
              {onRetryProbe && (
                <button
                  type="button"
                  onClick={onRetryProbe}
                  disabled={state.probingQualities}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium bg-[#13161C] border border-[#252A34] text-[#CBD5E1] hover:bg-[#1C212B] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${state.probingQualities ? 'animate-spin' : ''}`} />
                  <span>Yeniden Kontrol Et</span>
                </button>
              )}
            </div>

            {state.probingQualities && (
              <div className="rounded-xl border border-[#06B6D4]/30 bg-[#06B6D4]/10 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[#A5F3FC]">
                <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[#22D3EE]" />
                <span>
                  VideoEncoder.isConfigSupported ile cihaz kodlayıcı desteği kontrol ediliyor…
                </span>
              </div>
            )}

            <div className="space-y-2.5" role="radiogroup" aria-label="Video kalitesi">
              {NEW_EXPORT_QUALITY_ORDER.map((qualityId) => {
                const cfg = getNewExportQualityConfig(format, qualityId);
                const probe = state.qualityProbes[qualityId];
                const isSelected = state.selectedQuality === qualityId;
                const isUnsupported = Boolean(probe && !probe.supported);
                const isDisabled = state.probingQualities || isUnsupported;

                return (
                  <button
                    key={qualityId}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-disabled={isDisabled}
                    disabled={isDisabled}
                    onClick={() => {
                      if (!isDisabled) {
                        onSelectQuality?.(qualityId);
                      }
                    }}
                    className={`w-full text-left rounded-xl border p-3.5 transition-colors ${
                      isUnsupported
                        ? 'border-[#EF4444]/30 bg-[#150F12] opacity-65 cursor-not-allowed'
                        : isSelected
                          ? 'border-[#10B981] bg-[#10B981]/10 cursor-pointer'
                          : 'border-[#1E222B] bg-[#08090B] hover:border-[#334155] cursor-pointer'
                    } ${state.probingQualities ? 'opacity-75 cursor-wait' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-sm font-bold ${
                            isUnsupported ? 'text-[#94A3B8]' : 'text-[#F2F4F7]'
                          }`}
                        >
                          {cfg.label}
                        </span>
                        {cfg.isDefault && (
                          <span className="rounded-md bg-[#1E293B] border border-[#334155] px-1.5 py-0.5 text-[10px] font-semibold text-[#CBD5E1]">
                            Varsayılan
                          </span>
                        )}
                      </div>
                      {probe ? (
                        probe.supported ? (
                          <span className="shrink-0 rounded-md bg-[#10B981]/15 px-2 py-0.5 text-[10px] font-semibold text-[#34D399]">
                            Destekleniyor
                          </span>
                        ) : (
                          <span className="shrink-0 rounded-md bg-[#EF4444]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FCA5A5]">
                            Pasif (Desteklenmiyor)
                          </span>
                        )
                      ) : (
                        <span className="shrink-0 text-[10px] font-mono text-[#64748B]">
                          Kontrol ediliyor…
                        </span>
                      )}
                    </div>

                    <div className="mt-1 text-[11px] font-mono tabular-nums text-[#8A92A2]">
                      {cfg.width}×{cfg.height} · ~{cfg.bitrateMbps} Mbps · H.264 Seviye{' '}
                      {cfg.minAvcLevelLabel} · Kuyruk≤{cfg.maxEncoderQueueSize}
                    </div>

                    {probe?.supported && probe.codecCandidate && (
                      <div className="mt-1 text-[11px] font-mono text-[#6EE7B7]">
                        {probe.codecCandidate.codec} · {probe.codecCandidate.hardwareAcceleration}
                      </div>
                    )}

                    {probe && !probe.supported && probe.reason && (
                      <div className="mt-2 rounded-lg bg-[#1F1315] border border-[#EF4444]/30 px-2.5 py-1.5 text-[11px] leading-relaxed text-[#FCA5A5]">
                        Neden: {probe.reason}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {probeReportText && (
              <div className="space-y-2 rounded-xl border border-[#1E222B] bg-[#08090B] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#CBD5E1]">
                    Kodlayıcı Kontrol Kaydı
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyProbeReport}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg bg-[#13161C] hover:bg-[#1E222B] border border-[#252A34] text-[11px] font-semibold text-[#E2E8F0] transition-colors cursor-pointer"
                  >
                    {copiedProbe ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#34D399]" />
                        <span>Kopyalandı</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Kaydı Kopyala</span>
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  ref={probeTextareaRef}
                  readOnly
                  value={probeReportText}
                  rows={4}
                  aria-label="Kodlayıcı kontrol kaydı metni"
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-lg bg-[#0D0F13] border border-[#1E222B] p-2.5 text-[10px] font-mono leading-relaxed text-[#CBD5E1] focus:outline-none focus:border-[#06B6D4]"
                />
              </div>
            )}

            <div className="rounded-xl border border-[#1E222B] bg-[#08090B] px-3.5 py-2.5 text-[11px] leading-relaxed text-[#94A3B8]">
              Seçilen kalite kodlayıcıda çalışmazsa kalite sessizce düşürülmez; hata mesajı ve
              kopyalanabilir kayıt gösterilir.
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl bg-[#13161C] border border-[#252A34] text-xs font-semibold text-[#E2E8F0] hover:bg-[#222733] transition-colors cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={!canStart}
                onClick={() => {
                  if (canStart) onStartExport?.();
                }}
                className="min-h-[44px] px-5 rounded-xl bg-[#10B981] hover:bg-[#34D399] disabled:opacity-40 disabled:cursor-not-allowed text-[#051014] text-xs font-bold transition-colors cursor-pointer"
              >
                Dışa Aktarmayı Başlat
              </button>
            </div>
          </div>
        )}

        {state.status === 'recording' && (
          <div className="mt-5 space-y-3.5">
            <div className="rounded-xl border border-[#1E222B] bg-[#08090B] px-3.5 py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#E2E8F0] truncate">
                {state.stageLabel || 'Hazırlanıyor…'}
              </span>
              <span className="shrink-0 text-[11px] font-mono tabular-nums text-[#94A3B8]">
                {formatTime(elapsedSec)}
              </span>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#DCE2EE] mb-2">
                <span>
                  Kare {state.currentFrame}/{state.totalFrames} · {formatMegabytes(state.bytesWritten)}
                </span>
                <span className="font-semibold text-[#34D399]">
                  %{Math.round(state.progress)}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-[#1B1F27] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#10B981] transition-[width] duration-150"
                  style={{ width: `${Math.min(100, Math.max(0, state.progress))}%` }}
                />
              </div>
              {state.fpsActual > 0 && (
                <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-[#8A92A2]">
                  <span>
                    {formatTime(state.currentTime)} / {formatTime(state.totalDuration)}
                  </span>
                  <span>Hız: {state.fpsActual.toFixed(1)} kare/sn</span>
                </div>
              )}
            </div>

            {state.warnings.length > 0 && (
              <div
                role="alert"
                className="rounded-xl border border-[#F59E0B]/40 bg-[#1C160A] px-3.5 py-2.5 space-y-1 text-xs text-[#FDE68A]"
              >
                <div className="flex items-center gap-2 font-semibold text-[#FBBF24]">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Ses / Dışa Aktarma Uyarısı</span>
                </div>
                {state.warnings.map((w, idx) => (
                  <p key={idx} className="leading-relaxed">
                    {w}
                  </p>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-[#10B981]/25 bg-[#10B981]/8 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[#A7F3D0]">
              <ShieldCheck className="w-4 h-4 shrink-0 text-[#34D399]" />
              <span>
                {state.keepScreenAwakeActive
                  ? 'Ekran açık tutuluyor ve parçalar doğrudan diske yazılıyor.'
                  : 'Parçalar doğrudan diske yazılıyor. İşlem bitene kadar ekranı açık tutun.'}
              </span>
            </div>

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={onCancel}
                className="min-h-[44px] px-5 rounded-xl bg-[#1F1315] hover:bg-[#2C181B] border border-[#EF4444]/40 text-sm font-semibold text-[#FCA5A5] transition-colors cursor-pointer"
              >
                İptal Et
              </button>
            </div>
          </div>
        )}

        {state.status === 'done' && (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl bg-[#08090B] border border-[#1A1D24] p-4 flex items-start gap-3">
              <span className="w-8 h-8 rounded-full bg-[#22C55E]/15 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
              </span>
              <div className="min-w-0 flex-1 text-xs sm:text-sm text-[#CBD5E1] leading-relaxed">
                <div>
                  {isNativeSaved
                    ? `Video galeriye kaydedildi: ${state.savedLocation || state.fileName}`
                    : `Video hazırlandı ve indirildi (${state.fileName}).`}
                </div>
                <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[#8A92A2]">
                  {state.currentFrame} kare · {formatMegabytes(state.bytesWritten)} ·{' '}
                  {(state.elapsedMs / 1000).toFixed(1)} sn · {state.codecUsed || 'avc'}
                  {state.hardwareAccelerationUsed ? ` (${state.hardwareAccelerationUsed})` : ''} ·{' '}
                  {state.audioEncoded ? 'Sesli' : 'Sessiz'}
                </div>
              </div>
            </div>

            {state.warnings.length > 0 && (
              <div
                role="alert"
                className="rounded-xl border border-[#F59E0B]/40 bg-[#1C160A] px-3.5 py-2.5 space-y-1 text-xs text-[#FDE68A]"
              >
                <div className="flex items-center gap-2 font-semibold text-[#FBBF24]">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Uyarılarla Tamamlandı</span>
                </div>
                {state.warnings.map((w, idx) => (
                  <p key={idx} className="leading-relaxed">
                    {w}
                  </p>
                ))}
              </div>
            )}

            {state.logText && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#CBD5E1]">
                    Hız ve Export Kaydı
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyExportLog}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg bg-[#13161C] hover:bg-[#1E222B] border border-[#252A34] text-[11px] font-semibold text-[#E2E8F0] transition-colors cursor-pointer"
                  >
                    {copiedLog ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#34D399]" />
                        <span>Kopyalandı</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Kaydı Kopyala</span>
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  ref={logTextareaRef}
                  readOnly
                  value={state.logText}
                  rows={7}
                  aria-label="Hız ve export kaydı metni"
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-xl bg-[#08090B] border border-[#1E222B] p-2.5 text-[10px] font-mono leading-relaxed text-[#CBD5E1] focus:outline-none focus:border-[#06B6D4]"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              {isNativeSaved && state.nativeUri && onShareNative && (
                <button
                  type="button"
                  onClick={() => onShareNative(state.nativeUri!, state.fileName)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-bold transition-colors cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Paylaş</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-5 rounded-xl bg-[#13161C] border border-[#252A34] text-xs font-semibold text-[#E2E8F0] hover:bg-[#222733] transition-colors cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl bg-[#1F1315] border border-[#EF4444]/35 p-3.5 flex items-start gap-3">
              <AlertCircle className="w-4 h-4 text-[#FCA5A5] shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 text-xs text-[#FECACA] leading-relaxed">
                {state.errorMessage || 'Dışa aktarma tamamlanamadı.'}
              </div>
            </div>

            {state.errorLog && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#CBD5E1]">
                    Kopyalanabilir Hata Kaydı
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyErrorLog}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-bold transition-colors cursor-pointer"
                  >
                    {copiedError ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Kopyalandı</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Hatayı Kopyala</span>
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  ref={errorTextareaRef}
                  readOnly
                  value={state.errorLog}
                  rows={8}
                  aria-label="Hata kaydı metni"
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-xl bg-[#08090B] border border-[#1E222B] p-3 text-[11px] font-mono leading-relaxed text-[#CBD5E1] focus:outline-none focus:border-[#06B6D4]"
                />
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-5 rounded-xl bg-[#13161C] border border-[#252A34] text-xs font-semibold text-[#E2E8F0] hover:bg-[#222733] transition-colors cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
