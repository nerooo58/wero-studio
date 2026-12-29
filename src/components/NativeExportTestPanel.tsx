import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Gauge,
  Play,
  Share2,
  Smartphone,
  Square,
  X,
} from 'lucide-react';
import {
  ExportFps,
  ExportResolution,
  MediaItem,
  VideoFormat,
  getExportOutputResolution,
} from '../types';
import {
  DeviceCapabilitiesReport,
  NativeTestStage,
  NativeTrimExportResult,
  cancelNativeTrimmedClipTest,
  getNativeDeviceCapabilities,
  getPhase1EnvironmentNotice,
  isNativeExportSupported,
  reopenNativeVideoShare,
  runNativeTrimmedClipTest,
} from '../engine/nativeExport';

interface NativeExportTestPanelProps {
  mediaItems: MediaItem[];
  format: VideoFormat;
  resolution: ExportResolution;
  fps: ExportFps;
  onClose: () => void;
}

type ClipPreset = '15s' | '30s' | 'full';

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMsShort(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} sn (${Math.round(ms)} ms)`;
}

export function NativeExportTestPanel({
  mediaItems,
  format,
  resolution,
  fps,
  onClose,
}: NativeExportTestPanelProps) {
  const videoItems = useMemo(
    () => mediaItems.filter((item) => item.kind === 'video'),
    [mediaItems]
  );

  const [selectedVideoId, setSelectedVideoId] = useState<string>(() => videoItems[0]?.id ?? '');
  const [clipPreset, setClipPreset] = useState<ClipPreset>('15s');
  const [saveToGallery, setSaveToGallery] = useState(false);

  const [capsLoading, setCapsLoading] = useState<boolean>(isNativeExportSupported());
  const [capsError, setCapsError] = useState<string | null>(null);
  const [caps, setCaps] = useState<DeviceCapabilitiesReport | null>(null);

  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState<NativeTestStage | null>(null);
  const [progress, setProgress] = useState(0);
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<NativeTrimExportResult | null>(null);

  const supported = isNativeExportSupported();
  const envNotice = getPhase1EnvironmentNotice();
  const outputRes = getExportOutputResolution(format, resolution);

  useEffect(() => {
    if (videoItems.length > 0 && !videoItems.some((v) => v.id === selectedVideoId)) {
      setSelectedVideoId(videoItems[0].id);
    }
  }, [videoItems, selectedVideoId]);

  useEffect(() => {
    if (!supported) {
      setCapsLoading(false);
      return;
    }
    let cancelled = false;
    setCapsLoading(true);
    setCapsError(null);
    getNativeDeviceCapabilities()
      .then((report) => {
        if (!cancelled) {
          setCaps(report);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCapsError(err instanceof Error ? err.message : 'Cihaz bilgisi okunamadı.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCapsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [supported]);

  const selectedVideo = useMemo(
    () => videoItems.find((v) => v.id === selectedVideoId) ?? videoItems[0] ?? null,
    [videoItems, selectedVideoId]
  );

  const targetClipMs = useMemo(() => {
    const rawDurationMs = Math.max(
      1000,
      Math.round((selectedVideo?.duration || 30) * 1000)
    );
    if (clipPreset === '15s') return Math.min(rawDurationMs, 15000);
    if (clipPreset === '30s') return Math.min(rawDurationMs, 30000);
    return Math.min(rawDurationMs, 60000);
  }, [selectedVideo, clipPreset]);

  const handleRunTest = async () => {
    if (!supported || running || !selectedVideo) return;
    setRunning(true);
    setRunError(null);
    setResult(null);
    setProgress(0);
    setLiveElapsedMs(0);
    setStage('preparing');

    try {
      const res = await runNativeTrimmedClipTest({
        mediaUrl: selectedVideo.url,
        fileName: selectedVideo.name || 'clip.mp4',
        startMs: 0,
        endMs: targetClipMs,
        width: outputRes.width,
        height: outputRes.height,
        fps,
        saveToGallery,
        onStageChange: (nextStage) => setStage(nextStage),
        onProgress: (ev) => {
          if (ev.progress >= 0) {
            setProgress(ev.progress);
          }
          setLiveElapsedMs(ev.elapsedMs);
        },
      });
      setProgress(100);
      setResult(res);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Native test tamamlanamadı.');
    } finally {
      setRunning(false);
      setStage(null);
    }
  };

  const handleCancelTest = async () => {
    await cancelNativeTrimmedClipTest().catch(() => {});
    setRunning(false);
    setStage(null);
    setRunError('Test kullanıcı tarafından iptal edildi.');
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#22D3EE]">
            <Gauge className="w-3.5 h-3.5" />
            <span>Aşama 1 · Media3 Prototip</span>
          </div>
          <h2 id="export-modal-title" className="mt-1 font-display text-lg font-bold text-[#F2F4F7]">
            Native Export Hız Testi (Aşama 1)
          </h2>
          <p className="mt-0.5 text-xs text-[#8A92A2]">
            Yalnızca tek klip efektsiz H.264/MP4 kesit hız ölçümü. Mevcut JS dışa aktarımına dokunulmaz.
          </p>
        </div>
        {!running && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-[#8A92A2] hover:text-white hover:bg-[#1B1F27] transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Environment notice when opened on Web */}
      {!supported && envNotice && (
        <div className="rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-3.5 flex items-start gap-3">
          <Smartphone className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
          <div className="text-xs text-[#FDE68A] leading-relaxed">
            <div className="font-semibold">{envNotice}</div>
            <p className="mt-0.5 text-[#FCD34D]/80">
              Media3 donanım kodlayıcı ölçümü yalnızca Android cihazda (APK) çalışır. Normal web dışa aktarma akışı etkilenmez.
            </p>
          </div>
        </div>
      )}

      {/* Device & Codec capabilities card */}
      {supported && (
        <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#CBD5E1]">
            <span className="inline-flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[#22D3EE]" />
              Cihaz &amp; Donanım Codec Özeti
            </span>
            {caps && (
              <span className="text-[11px] font-mono text-[#8A92A2]">
                Android {caps.androidVersion} (SDK {caps.sdkInt})
              </span>
            )}
          </div>

          {capsLoading && (
            <p className="text-xs text-[#8A92A2]">Cihaz kodlayıcı yetenekleri okunuyor…</p>
          )}
          {capsError && (
            <p className="text-xs text-[#FCA5A5]">{capsError}</p>
          )}
          {caps && (
            <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-mono tabular-nums">
              <div className="rounded-lg bg-[#11141A] border border-[#1E222B] p-2">
                <div className="text-[#7C8596]">Cihaz / RAM</div>
                <div className="mt-0.5 text-[#E2E8F0] truncate">
                  {caps.manufacturer} {caps.model}
                </div>
                <div className="text-[#94A3B8]">
                  {caps.availableRamMb} / {caps.totalRamMb} MB boş
                </div>
              </div>
              <div className="rounded-lg bg-[#11141A] border border-[#1E222B] p-2">
                <div className="text-[#7C8596]">Donanım H.264 / HEVC</div>
                <div className="mt-0.5 text-[#E2E8F0]">
                  H.264: {caps.hasHardwareH264 ? 'Var' : 'Yok'} · HEVC: {caps.hasHardwareHevc ? 'Var' : 'Yok'}
                </div>
                <div className="text-[#94A3B8] truncate">
                  {caps.preferredH264Encoder
                    ? `${caps.preferredH264Encoder.maxWidth}×${caps.preferredH264Encoder.maxHeight} @${caps.preferredH264Encoder.maxFps}`
                    : 'Codec bilgisi yok'}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Source video & range selection */}
      <div className="rounded-xl border border-[#1E222B] bg-[#13161C] p-3.5 space-y-3">
        <div>
          <label
            htmlFor="native-test-video-select"
            className="block text-xs font-semibold text-[#98A0AF] mb-1.5"
          >
            Test Edilecek Yüklenmiş Video
          </label>
          {videoItems.length === 0 ? (
            <div className="rounded-lg border border-[#252A34] bg-[#08090B] px-3 py-2.5 text-xs text-[#8A92A2]">
              Önce Medya sekmesinden en az bir video ekleyin.
            </div>
          ) : (
            <select
              id="native-test-video-select"
              value={selectedVideo?.id || ''}
              onChange={(e) => setSelectedVideoId(e.target.value)}
              disabled={running}
              className="w-full min-h-[38px] rounded-lg border border-[#252A34] bg-[#08090B] px-3 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#06B6D4]"
            >
              {videoItems.map((vid) => (
                <option key={vid.id} value={vid.id}>
                  {vid.name} ({Math.round(vid.duration || 0)} sn)
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="font-semibold text-[#98A0AF]">Kesit Uzunluğu</span>
            <span className="font-mono tabular-nums text-[11px] text-[#22D3EE]">
              {outputRes.width}×{outputRes.height} · {fps} FPS
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: '15s', label: 'İlk 15 sn' },
                { id: '30s', label: 'İlk 30 sn' },
                { id: 'full', label: 'Tamamı (≤60s)' },
              ] as { id: ClipPreset; label: string }[]
            ).map((opt) => {
              const active = clipPreset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={running}
                  onClick={() => setClipPreset(opt.id)}
                  className={`min-h-[36px] px-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#112026] border-[#06B6D4] text-[#F2F4F7]'
                      : 'bg-[#08090B] border-[#1E222B] text-[#CBD5E1] hover:border-[#343B4A]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer select-none pt-1">
          <input
            type="checkbox"
            checked={saveToGallery}
            onChange={(e) => setSaveToGallery(e.target.checked)}
            disabled={running}
            className="w-4 h-4 accent-[#06B6D4] rounded cursor-pointer"
          />
          <span>Test MP4 çıktısını cihaz galerisine de kaydet</span>
        </label>
      </div>

      {/* Live progress bar */}
      {running && (
        <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#DCE2EE]">
            <span>
              {stage === 'preparing'
                ? 'Video önbelleğe aktarılıyor…'
                : 'Media3 Transformer işliyor…'}
            </span>
            <span className="font-semibold text-[#22D3EE]">
              %{Math.round(progress)} · {(liveElapsedMs / 1000).toFixed(1)}s
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#1B1F27] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#06B6D4] transition-[width] duration-150"
              style={{ width: `${Math.min(100, Math.max(stage === 'preparing' ? 8 : 5, progress))}%` }}
            />
          </div>
        </div>
      )}

      {/* Error box */}
      {runError && (
        <div className="rounded-xl border border-[#F87171]/25 bg-[#08090B] p-3.5 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-[#FCA5A5] shrink-0 mt-0.5" />
          <span className="text-xs text-[#CBD5E1] leading-relaxed">{runError}</span>
        </div>
      )}

      {/* Result telemetry card */}
      {result && (
        <div className="rounded-xl border border-[#22C55E]/30 bg-[#08090B] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#4ADE80]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Aşama 1 Testi Tamamlandı</span>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[#112026] text-[#22D3EE]">
              {result.isHardwareEncoder ? 'Donanım Kodlayıcı' : 'Yazılım / Yedek'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
            <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
              <div className="text-[#7C8596]">Geçen Süre</div>
              <div className="text-[#F2F4F7] font-semibold mt-0.5">
                {formatMsShort(result.elapsedMs)}
              </div>
            </div>
            <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
              <div className="text-[#7C8596]">Boyut / Çözünürlük</div>
              <div className="text-[#F2F4F7] font-semibold mt-0.5">
                {formatMb(result.fileSizeBytes)} · {result.outputWidth}×{result.outputHeight}
              </div>
            </div>
            <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
              <div className="text-[#7C8596]">Süre Doğrulaması</div>
              <div className="text-[#F2F4F7] mt-0.5">
                {Math.round(result.requestedDurationMs)} ms → {Math.round(result.outputDurationMs)} ms (fark {Math.round(result.durationDiffMs)} ms)
              </div>
            </div>
            <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
              <div className="text-[#7C8596]">Encoder</div>
              <div className="text-[#F2F4F7] truncate mt-0.5" title={result.videoEncoderName || 'Varsayılan'}>
                {result.videoEncoderName || 'Media3 Varsayılan'}
              </div>
            </div>
          </div>

          {result.savedToGallery && result.savedLocation && (
            <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[#94A3B8]">
              <span className="truncate">{result.savedLocation}</span>
              {result.nativeUri && (
                <button
                  type="button"
                  onClick={() =>
                    reopenNativeVideoShare(result.nativeUri!, 'wero-native-test.mp4').catch(() => {})
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1B1F27] hover:bg-[#252A34] text-[#F2F4F7] font-semibold shrink-0 cursor-pointer"
                >
                  <Share2 className="w-3 h-3" />
                  <span>Paylaş</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Footer actions */}
      <div className="flex items-center justify-end gap-2.5 pt-1">
        {!running ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl bg-[#13161C] border border-[#252A34] text-xs font-semibold text-[#CBD5E1] hover:bg-[#222733] transition-colors cursor-pointer"
            >
              Kapat
            </button>
            <button
              type="button"
              disabled={!supported || !selectedVideo}
              onClick={handleRunTest}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-40 disabled:cursor-not-allowed text-[#051014] text-xs font-bold transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Aşama 1 Testini Başlat</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={handleCancelTest}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#13161C] border border-[#F87171]/40 text-xs font-semibold text-[#FCA5A5] hover:bg-[#222733] transition-colors cursor-pointer"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Testi İptal Et</span>
          </button>
        )}
      </div>
    </div>
  );
}
