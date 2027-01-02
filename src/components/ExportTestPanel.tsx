import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Gauge,
  Loader2,
  Play,
  Square,
} from 'lucide-react';
import { getCurrentAppVersion } from '../storage/studioStorage';
import {
  type BenchmarkTargetMode,
  type ExportTestProgress,
  WEBCODECS_BENCHMARK_FRAME_COUNT,
  type WebCodecsExportTestReport,
  runFullWebCodecsExportTest,
} from '../diagnostics/webCodecsExportTest';

export function ExportTestPanel() {
  const [targetMode, setTargetMode] = useState<BenchmarkTargetMode>('both');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ExportTestProgress | null>(null);
  const [report, setReport] = useState<WebCodecsExportTestReport | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleStartTest = async () => {
    if (running) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setRunError(null);
    setCopied(false);
    setProgress({
      phase: 'probe',
      message: 'WebCodecs testleri başlatılıyor…',
      percent: 4,
    });

    try {
      const result = await runFullWebCodecsExportTest({
        frameCount: WEBCODECS_BENCHMARK_FRAME_COUNT,
        benchmarkTarget: targetMode,
        signal: controller.signal,
        onProgress: setProgress,
        deps: {
          appVersion: getCurrentAppVersion(),
        },
      });
      setReport(result);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Test çalıştırılırken hata oluştu.');
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleCancelTest = () => {
    abortRef.current?.abort();
  };

  const handleCopyReport = async () => {
    if (!report?.reportText) return;
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(report.reportText);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok && textareaRef.current) {
      try {
        textareaRef.current.focus();
        textareaRef.current.select();
        textareaRef.current.setSelectionRange(0, report.reportText.length);
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
    }

    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-4">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-lg bg-[#06B6D4]/12 border border-[#06B6D4]/30 text-[#22D3EE] inline-flex items-center justify-center shrink-0">
            <Gauge className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-sm font-bold text-[#F2F4F7]">
              WebCodecs Export Testi
            </h3>
            <p className="mt-1 text-xs text-[#98A0AF] leading-relaxed">
              Android WebView üzerinde VideoEncoder H.264 (720p30 ve 1080p30), AudioEncoder AAC ve canvas üzerinden {WEBCODECS_BENCHMARK_FRAME_COUNT} kare kodlama hızını ölçer.
            </p>
          </div>
        </div>

        <div className="pt-3 border-t border-[#1E222B] space-y-2">
          <span className="block text-xs font-semibold text-[#C8CDD6]">
            {WEBCODECS_BENCHMARK_FRAME_COUNT} Kare Encode Test Profili
          </span>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Benchmark Profili">
            {(
              [
                { id: 'both', label: '720p + 1080p' },
                { id: '720p30', label: 'Sadece 720p30' },
                { id: '1080p30', label: 'Sadece 1080p30' },
              ] as const
            ).map((opt) => {
              const active = targetMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={running}
                  onClick={() => setTargetMode(opt.id)}
                  className={`min-h-[44px] px-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                    active
                      ? 'border-[#06B6D4] bg-[#06B6D4]/12 text-[#22D3EE]'
                      : 'border-[#1E222B] bg-[#08090B] text-[#98A0AF] hover:border-[#343B4A] hover:text-[#F2F4F7]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={running}
            onClick={handleStartTest}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#051014] text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
          >
            {running ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4 fill-current" />
            )}
            <span>{running ? 'Test Çalışıyor…' : 'Testi Başlat'}</span>
          </button>

          {running && (
            <button
              type="button"
              onClick={handleCancelTest}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-[#1F1315] hover:bg-[#2C181B] border border-[#EF4444]/40 text-xs font-semibold text-[#FCA5A5] whitespace-nowrap cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Durdur</span>
            </button>
          )}
        </div>

        {running && progress && (
          <div className="pt-3 border-t border-[#1E222B] space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#CBD5E1] truncate">{progress.message}</span>
              <span className="font-mono tabular-nums text-[#22D3EE] shrink-0">
                %{progress.percent}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#08090B] overflow-hidden">
              <div
                className="h-full bg-[#06B6D4] transition-all duration-150"
                style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {runError && (
          <div className="pt-3 border-t border-[#1E222B] text-xs text-[#FCA5A5]">
            Hata: {runError}
          </div>
        )}
      </div>

      {report && (
        <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-display text-sm font-bold text-[#F2F4F7]">
              Özet Sonuçlar
            </h4>
            <span className="text-xs font-mono tabular-nums text-[#8A92A2]">
              {(report.durationTotalMs / 1000).toFixed(2)} sn
            </span>
          </div>

          <div className="divide-y divide-[#1E222B] text-xs">
            {/* 720p30 Support */}
            <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[#F2F4F7]">VideoEncoder H.264 720p30</div>
                <div className="mt-0.5 text-[11px] font-mono text-[#8A92A2]">
                  {report.video720p30.bestCodec ?? 'Codec yok'} · HW:{' '}
                  {report.video720p30.hardwareSupported ? 'Var' : 'Yok'} · SW:{' '}
                  {report.video720p30.softwareSupported ? 'Var' : 'Yok'}
                </div>
              </div>
              <span
                className={`font-semibold ${
                  report.video720p30.supported ? 'text-[#34D399]' : 'text-[#FCA5A5]'
                }`}
              >
                {report.video720p30.supported ? 'Destekleniyor' : 'Desteklenmiyor'}
              </span>
            </div>

            {/* 1080p30 Support */}
            <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[#F2F4F7]">VideoEncoder H.264 1080p30</div>
                <div className="mt-0.5 text-[11px] font-mono text-[#8A92A2]">
                  {report.video1080p30.bestCodec ?? 'Codec yok'} · HW:{' '}
                  {report.video1080p30.hardwareSupported ? 'Var' : 'Yok'} · SW:{' '}
                  {report.video1080p30.softwareSupported ? 'Var' : 'Yok'}
                </div>
              </div>
              <span
                className={`font-semibold ${
                  report.video1080p30.supported ? 'text-[#34D399]' : 'text-[#FCA5A5]'
                }`}
              >
                {report.video1080p30.supported ? 'Destekleniyor' : 'Desteklenmiyor'}
              </span>
            </div>

            {/* AudioEncoder AAC Support */}
            <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[#F2F4F7]">AudioEncoder AAC (mp4a.40.2)</div>
                <div className="mt-0.5 text-[11px] font-mono text-[#8A92A2]">
                  {report.audioAac.profiles
                    .filter((p) => p.supported)
                    .map((p) => `${p.sampleRate / 1000}kHz/${p.numberOfChannels}ch`)
                    .join(' · ') || 'Desteklenen profil yok'}
                  {report.audioAac.liveEncodeAttempted
                    ? ` · Canlı: ${report.audioAac.liveEncodeOk ? `${report.audioAac.liveChunksEmitted} chunk` : 'Hata'}`
                    : ''}
                </div>
              </div>
              <span
                className={`font-semibold ${
                  report.audioAac.supported &&
                  (!report.audioAac.liveEncodeAttempted || report.audioAac.liveEncodeOk)
                    ? 'text-[#34D399]'
                    : report.audioAac.supported
                      ? 'text-[#FDE68A]'
                      : 'text-[#FCA5A5]'
                }`}
              >
                {!report.audioAac.supported
                  ? 'Desteklenmiyor'
                  : report.audioAac.liveEncodeAttempted && !report.audioAac.liveEncodeOk
                    ? 'Kısmi / Canlı Hata'
                    : 'Destekleniyor'}
              </span>
            </div>

            {/* 150-Frame Benchmarks */}
            {report.benchmarks.map((b) => (
              <div
                key={b.profileId}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <div className="font-semibold text-[#F2F4F7]">
                    Canvas {b.targetFrames} Kare ({b.profileId})
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#8A92A2]">
                    {b.skippedReason
                      ? b.skippedReason
                      : `${b.totalMs.toFixed(1)} ms · Çizim ${b.drawMs.toFixed(1)} ms · ${b.hardwareAccelerationUsed ?? '-'} · ${b.chunksEmitted} chunk`}
                  </div>
                </div>
                <span
                  className={`font-mono tabular-nums font-bold ${
                    b.ok ? 'text-[#22D3EE]' : b.skippedReason ? 'text-[#98A0AF]' : 'text-[#FCA5A5]'
                  }`}
                >
                  {b.ok
                    ? `${b.fps.toFixed(1)} fps`
                    : b.skippedReason
                      ? 'Atlandı'
                      : 'Başarısız'}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#1E222B] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="export-test-report-output"
                className="text-xs font-semibold text-[#C8CDD6]"
              >
                Kopyalanabilir Test Raporu
              </label>
              <button
                type="button"
                onClick={handleCopyReport}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-[#1B1F27] hover:bg-[#262C38] border border-[#2E3543] text-xs font-semibold text-[#F2F4F7] whitespace-nowrap cursor-pointer"
              >
                {copied ? (
                  <Check className="w-4 h-4 text-[#34D399]" />
                ) : (
                  <Copy className="w-4 h-4 text-[#22D3EE]" />
                )}
                <span>{copied ? 'Kopyalandı' : 'Sonucu Kopyala'}</span>
              </button>
            </div>

            <textarea
              id="export-test-report-output"
              ref={textareaRef}
              readOnly
              value={report.reportText}
              rows={13}
              onClick={(e) => e.currentTarget.select()}
              className="w-full rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] p-3 text-[11px] leading-relaxed font-mono text-[#CBD5E1] select-all resize-y"
            />
          </div>
        </div>
      )}
    </div>
  );
}
