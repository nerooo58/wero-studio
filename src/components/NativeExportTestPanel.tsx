import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Gauge,
  Layers,
  Play,
  Scissors,
  Share2,
  Smartphone,
  Square,
  X,
} from 'lucide-react';
import {
  ExportFps,
  ExportResolution,
  MediaItem,
  ProjectSettings,
  Scene,
  VideoFormat,
  getExportOutputResolution,
} from '../types';
import { SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import {
  DeviceCapabilitiesReport,
  NativeOverlayExportResult,
  NativeSmartTransmuxResult,
  NativeTestStage,
  NativeTrimExportResult,
  cancelNativeTrimmedClipTest,
  getNativeDeviceCapabilities,
  getPhase1EnvironmentNotice,
  isNativeExportSupported,
  reopenNativeVideoShare,
  runNativeOverlayExportTest,
  runNativePhase3TemplateTest,
  runNativeSmartTransmuxTest,
  runNativeTrimmedClipTest,
} from '../engine/nativeExport';
import {
  buildPhase2SampleTurkishOverlays,
  collectSimpleTimelineOverlays,
} from '../engine/nativeOverlayPrep';
import {
  buildPhase3SampleMigratedScenes,
  evaluateProjectNativeExportRoute,
  getNativeSupportedTemplatesByCategory,
} from '../engine/nativeTemplateCompat';
import { planSmartRenderSegments } from '../engine/smartTransmuxPlanner';

interface NativeExportTestPanelProps {
  mediaItems: MediaItem[];
  format: VideoFormat;
  resolution: ExportResolution;
  fps: ExportFps;
  settings?: ProjectSettings;
  scenes?: Scene[];
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  hasBottomWaveform?: boolean;
  onClose: () => void;
}

type ClipPreset = '15s' | '30s' | 'full';
type OverlaySourceMode = 'sample_tr' | 'timeline';

function formatMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMsShort(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} sn (${Math.round(ms)} ms)`;
}

type AnyNativeTestResult =
  | NativeTrimExportResult
  | NativeOverlayExportResult
  | NativeSmartTransmuxResult;

function isOverlayResult(res: AnyNativeTestResult | null): res is NativeOverlayExportResult {
  return Boolean(res && 'overlayMode' in res && res.overlayMode);
}

function isTransmuxResult(res: AnyNativeTestResult | null): res is NativeSmartTransmuxResult {
  return Boolean(res && 'usedTransmux' in res);
}

export function NativeExportTestPanel({
  mediaItems,
  format,
  resolution,
  fps,
  settings,
  scenes = [],
  subtitles = [],
  subtitleStyle,
  hasBottomWaveform = false,
  onClose,
}: NativeExportTestPanelProps) {
  const videoItems = useMemo(
    () => mediaItems.filter((item) => item.kind === 'video'),
    [mediaItems]
  );

  const [selectedVideoId, setSelectedVideoId] = useState<string>(() => videoItems[0]?.id ?? '');
  const [clipPreset, setClipPreset] = useState<ClipPreset>('15s');
  const [saveToGallery, setSaveToGallery] = useState(false);
  const [overlaySource, setOverlaySource] = useState<OverlaySourceMode>('sample_tr');

  const [capsLoading, setCapsLoading] = useState<boolean>(isNativeExportSupported());
  const [capsError, setCapsError] = useState<string | null>(null);
  const [caps, setCaps] = useState<DeviceCapabilitiesReport | null>(null);

  const [running, setRunning] = useState(false);
  const [runningPhase, setRunningPhase] = useState<1 | 2 | 3 | 4 | null>(null);
  const [stage, setStage] = useState<NativeTestStage | null>(null);
  const [overlayPrepStatus, setOverlayPrepStatus] = useState<{ done: number; total: number } | null>(
    null
  );
  const [progress, setProgress] = useState(0);
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [runError, setRunError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [phase1BaselineMs, setPhase1BaselineMs] = useState<number | null>(null);
  const [result, setResult] = useState<AnyNativeTestResult | null>(null);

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

  const timelineOverlays = useMemo(() => {
    if (!subtitleStyle && scenes.length === 0) return [];
    const safeStyle: SubtitleStyle = subtitleStyle ?? {
      enabled: false,
      preset: 'clean_bar',
      textColor: '#FFFFFF',
      activeColor: '#FACC15',
      boxColor: '#0F172A',
      fontSize: 48,
      positionY: 'bottom',
      wordsPerLine: 4,
      offsetSec: 0,
    };
    return collectSimpleTimelineOverlays({
      scenes,
      subtitles,
      subtitleStyle: safeStyle,
      clipStartMs: 0,
      clipEndMs: targetClipMs,
      hasBottomWaveform,
    });
  }, [scenes, subtitles, subtitleStyle, targetClipMs, hasBottomWaveform]);

  const sampleOverlays = useMemo(
    () => buildPhase2SampleTurkishOverlays(targetClipMs, format),
    [targetClipMs, format]
  );

  const activeOverlays =
    overlaySource === 'timeline' && timelineOverlays.length > 0
      ? timelineOverlays
      : sampleOverlays;

  const compatCounts = useMemo(() => getNativeSupportedTemplatesByCategory(), []);
  const projectRouteReport = useMemo(
    () =>
      evaluateProjectNativeExportRoute({
        scenes,
        settings: settings ?? {
          showWaveform: hasBottomWaveform,
          backgroundMotion: 'none',
        },
        mediaItems,
        isNativeAndroid: supported,
      }),
    [scenes, settings, hasBottomWaveform, mediaItems, supported]
  );

  const transmuxPlan = useMemo(
    () =>
      planSmartRenderSegments({
        scenes,
        settings: settings ?? {
          showWaveform: hasBottomWaveform,
          backgroundMotion: 'none',
          masterAudioMuted: false,
          bgMusicMuted: false,
        },
        mediaItems,
        outputWidth: outputRes.width,
        outputHeight: outputRes.height,
        subtitles,
        subtitleStyle,
      }),
    [scenes, settings, hasBottomWaveform, mediaItems, outputRes.width, outputRes.height, subtitles, subtitleStyle]
  );

  const handleRunPhase1Test = async () => {
    if (!supported || running || !selectedVideo) return;
    setRunning(true);
    setRunningPhase(1);
    setRunError(null);
    setFallbackNotice(null);
    setResult(null);
    setOverlayPrepStatus(null);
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
      setPhase1BaselineMs(res.elapsedMs);
      setResult(res);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Native test tamamlanamadı.');
    } finally {
      setRunning(false);
      setRunningPhase(null);
      setStage(null);
      setOverlayPrepStatus(null);
    }
  };

  const handleRunPhase2Test = async () => {
    if (!supported || running || !selectedVideo) return;
    setRunning(true);
    setRunningPhase(2);
    setRunError(null);
    setFallbackNotice(null);
    setResult(null);
    setOverlayPrepStatus({ done: 0, total: activeOverlays.length });
    setProgress(0);
    setLiveElapsedMs(0);
    setStage('preparing');

    try {
      const res = await runNativeOverlayExportTest({
        mediaUrl: selectedVideo.url,
        fileName: selectedVideo.name || 'clip.mp4',
        startMs: 0,
        endMs: targetClipMs,
        width: outputRes.width,
        height: outputRes.height,
        fps,
        saveToGallery,
        overlays: activeOverlays,
        hasBottomWaveform,
        phase1BaselineMs,
        onStageChange: (nextStage) => setStage(nextStage),
        onOverlayPrepProgress: (done, total) => setOverlayPrepStatus({ done, total }),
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
      setRunError(err instanceof Error ? err.message : 'Aşama 2 overlay testi tamamlanamadı.');
    } finally {
      setRunning(false);
      setRunningPhase(null);
      setStage(null);
      setOverlayPrepStatus(null);
    }
  };

  const handleRunPhase3Test = async () => {
    if (!supported || running || !selectedVideo) return;

    const testScenes =
      projectRouteReport.route === 'native_media3' && scenes.length > 0
        ? scenes
        : scenes.length === 0
          ? buildPhase3SampleMigratedScenes(format, targetClipMs)
          : scenes;

    const testSettings: ProjectSettings = settings ?? {
      format,
      palette: {
        id: 'studio-dark',
        name: 'Studio',
        background: '#0A0D14',
        accent: '#06B6D4',
        card: '#13161C',
        text: '#F8FAFC',
        muted: '#94A3B8',
      },
      showWaveform: false,
      backgroundMotion: 'none',
      masterAudioVolume: 1,
      masterAudioMuted: false,
    };

    setRunning(true);
    setRunningPhase(3);
    setRunError(null);
    setFallbackNotice(null);
    setResult(null);
    setOverlayPrepStatus({ done: 0, total: testScenes.length });
    setProgress(0);
    setLiveElapsedMs(0);
    setStage('preparing');

    try {
      const outcome = await runNativePhase3TemplateTest({
        mediaUrl: selectedVideo.url,
        fileName: selectedVideo.name || 'clip.mp4',
        startMs: 0,
        endMs: targetClipMs,
        width: outputRes.width,
        height: outputRes.height,
        fps,
        saveToGallery,
        scenes: testScenes,
        settings: testSettings,
        mediaItems,
        phase1BaselineMs,
        onStageChange: (nextStage) => setStage(nextStage),
        onOverlayPrepProgress: (done, total) => setOverlayPrepStatus({ done, total }),
        onProgress: (ev) => {
          if (ev.progress >= 0) {
            setProgress(ev.progress);
          }
          setLiveElapsedMs(ev.elapsedMs);
        },
      });

      if (outcome.usedRoute === 'js_fallback') {
        setFallbackNotice(outcome.routeReport.reasonSummary);
      } else {
        setProgress(100);
        setResult(outcome.result);
      }
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Aşama 3 şablon testi tamamlanamadı.');
    } finally {
      setRunning(false);
      setRunningPhase(null);
      setStage(null);
      setOverlayPrepStatus(null);
    }
  };

  const handleRunPhase4Test = async () => {
    if (!supported || running || !selectedVideo) return;
    setRunning(true);
    setRunningPhase(4);
    setRunError(null);
    setFallbackNotice(null);
    setResult(null);
    setOverlayPrepStatus(null);
    setProgress(0);
    setLiveElapsedMs(0);
    setStage('preparing');

    try {
      const res = await runNativeSmartTransmuxTest({
        mediaUrl: selectedVideo.url,
        fileName: selectedVideo.name || 'clip.mp4',
        startMs: 0,
        endMs: targetClipMs,
        maxKeyframeDriftMs: 1500,
        width: outputRes.width,
        height: outputRes.height,
        fps,
        saveToGallery,
        phase1BaselineMs,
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
      setRunError(err instanceof Error ? err.message : 'Aşama 4 transmux testi tamamlanamadı.');
    } finally {
      setRunning(false);
      setRunningPhase(null);
      setStage(null);
      setOverlayPrepStatus(null);
    }
  };

  const handleCancelTest = async () => {
    await cancelNativeTrimmedClipTest().catch(() => {});
    setRunning(false);
    setRunningPhase(null);
    setStage(null);
    setOverlayPrepStatus(null);
    setRunError('Test kullanıcı tarafından iptal edildi.');
  };

  const phase2Result = isOverlayResult(result) ? result : null;
  const phase4Result = isTransmuxResult(result) ? result : null;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#22D3EE]">
            <Gauge className="w-3.5 h-3.5" />
            <span>Aşama 1–5 · Media3 &amp; Güvenilirlik</span>
          </div>
          <h2 id="export-modal-title" className="mt-1 font-display text-lg font-bold text-[#F2F4F7]">
            Native Export Hız Testi
          </h2>
          <p className="mt-0.5 text-xs text-[#8A92A2]">
            Aşama 1 hız · Aşama 2 overlay · Aşama 3 şablon · Aşama 4 transmux · Aşama 5 bütünlük &amp; güvenli yedek.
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
              Media3 donanım kodlayıcı ve Aşama 2 overlay testi yalnızca Android cihazda (APK) çalışır. Normal web dışa aktarma akışı etkilenmez.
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

      {/* Source video, range & Phase 2 overlay source */}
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
              onChange={(e) => {
                setSelectedVideoId(e.target.value);
                setPhase1BaselineMs(null);
              }}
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
                  onClick={() => {
                    setClipPreset(opt.id);
                    setPhase1BaselineMs(null);
                  }}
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

        {/* Phase 2 overlay source selector */}
        <div className="pt-1 border-t border-[#1E222B]">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#98A0AF]">
              <Layers className="w-3.5 h-3.5 text-[#22D3EE]" />
              Aşama 2 Overlay Kaynağı
            </span>
            <span className="font-mono tabular-nums text-[11px] text-[#94A3B8]">
              {activeOverlays.length} katman
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={running}
              onClick={() => setOverlaySource('sample_tr')}
              className={`min-h-[34px] px-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                overlaySource === 'sample_tr'
                  ? 'bg-[#112026] border-[#06B6D4] text-[#F2F4F7]'
                  : 'bg-[#08090B] border-[#1E222B] text-[#CBD5E1] hover:border-[#343B4A]'
              }`}
            >
              Örnek Türkçe ({sampleOverlays.length})
            </button>
            <button
              type="button"
              disabled={running || timelineOverlays.length === 0}
              onClick={() => setOverlaySource('timeline')}
              className={`min-h-[34px] px-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                overlaySource === 'timeline' && timelineOverlays.length > 0
                  ? 'bg-[#112026] border-[#06B6D4] text-[#F2F4F7]'
                  : 'bg-[#08090B] border-[#1E222B] text-[#CBD5E1] hover:border-[#343B4A]'
              }`}
            >
              Zaman Çizelgesi ({timelineOverlays.length})
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-[#7C8596]">
            Örnek set tüm Türkçe karakterleri (ğ, ş, ı, İ, ö, ü, ç) üst/orta/alt güvenli alanda zamanlı olarak test eder.
          </p>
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

      {/* Phase 3 template compatibility summary */}
      <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#CBD5E1]">
            Aşama 3 · Şablon Uyumluluğu
          </span>
          <span
            className={`text-[10px] font-mono px-2 py-0.5 rounded-md ${
              projectRouteReport.route === 'native_media3'
                ? 'bg-[#22C55E]/15 text-[#4ADE80]'
                : 'bg-[#F59E0B]/15 text-[#FBBF24]'
            }`}
          >
            {projectRouteReport.route === 'native_media3'
              ? 'Media3 Native'
              : 'JS Yedek (exporter.ts)'}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#94A3B8]">
          <span>
            {projectRouteReport.supportedCatalogCount} / {projectRouteReport.totalCatalogCount} şablon native destekli
          </span>
          <span className="text-[#E2E8F0]">
            {projectRouteReport.supportedScenes} / {projectRouteReport.totalScenes} sahne native destekli
          </span>
        </div>
        <div className="text-[10px] font-mono text-[#7C8596]">
          Başlık {compatCounts.title} · Medya {compatCounts.media} · Kart {compatCounts.cards} · Liste {compatCounts.list} · Kapanış {compatCounts.cta} · İstatistik {compatCounts.stat}
        </div>
        <p className="text-[11px] text-[#94A3B8] leading-relaxed">
          {projectRouteReport.reasonSummary}
        </p>
      </div>

      {/* Phase 4 smart render (transmux) summary */}
      <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#CBD5E1]">
            <Scissors className="w-3.5 h-3.5 text-[#22D3EE]" />
            <span>Aşama 4 · Akıllı Render (Transmux)</span>
          </span>
          <span
            className={`text-[10px] font-mono px-2 py-0.5 rounded-md ${
              transmuxPlan.timelineContiguous
                ? 'bg-[#22C55E]/15 text-[#4ADE80]'
                : 'bg-[#F59E0B]/15 text-[#FBBF24]'
            }`}
          >
            {transmuxPlan.timelineContiguous ? 'Sıralı' : 'Kontrol gerekli'}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#E2E8F0]">
          <span>
            {transmuxPlan.transmuxCount} transmux kopya / {transmuxPlan.reencodeCount} yeniden kodlama
          </span>
          <span className="text-[#22D3EE]">
            Tahmini kazanç: ~%{transmuxPlan.estimatedSavingsPercent}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-[#7C8596]">
          <span>Kopya: {(transmuxPlan.transmuxDurationMs / 1000).toFixed(1)} sn</span>
          <span>Re-encode: {(transmuxPlan.reencodeDurationMs / 1000).toFixed(1)} sn</span>
          <span>Toplam: {(transmuxPlan.totalDurationMs / 1000).toFixed(1)} sn</span>
        </div>
        <p className="text-[11px] text-[#94A3B8] leading-relaxed">
          {transmuxPlan.segments.length === 0
            ? 'Projede henüz sahne yok. Aşama 4 testi seçili MP4 kesiti üzerinde kayıpsız anahtar kare hizalamasını dener.'
            : transmuxPlan.allTransmuxCompatible
              ? 'Tüm sahneler efektsiz uyumlu MP4 — yeniden kodlamadan kayıpsız kopyalama adayları.'
              : 'Efekt, geçiş, yazı veya uyumsuz formatlı sahneler güvenle yeniden kodlama yoluna ayrılır.'}
        </p>
      </div>

      {/* Live progress bar */}
      {running && (
        <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#DCE2EE]">
            <span>
              {stage === 'preparing'
                ? 'Video önbelleğe aktarılıyor…'
                : stage === 'overlays'
                  ? runningPhase === 3
                    ? `Taşınmış şablon PNG'leri hazırlanıyor (${overlayPrepStatus?.done ?? 0}/${overlayPrepStatus?.total ?? scenes.length})…`
                    : `Türkçe overlay PNG'leri hazırlanıyor (${overlayPrepStatus?.done ?? 0}/${overlayPrepStatus?.total ?? activeOverlays.length})…`
                  : runningPhase === 4
                    ? 'Anahtar kare hizalaması ve transmux / güvenli re-encode çalışıyor…'
                    : runningPhase === 2 || runningPhase === 3
                      ? 'Media3 OverlayEffect işliyor…'
                      : 'Media3 Transformer işliyor…'}
            </span>
            <span className="font-semibold text-[#22D3EE]">
              %{Math.round(progress)} · {(liveElapsedMs / 1000).toFixed(1)}s
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#1B1F27] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#06B6D4] transition-[width] duration-150"
              style={{
                width: `${Math.min(
                  100,
                  Math.max(stage === 'preparing' ? 8 : stage === 'overlays' ? 18 : 5, progress)
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Safe fallback notice when Phase 3 chooses JS motor */}
      {fallbackNotice && (
        <div className="rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-3.5 flex items-start gap-2.5">
          <Smartphone className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
          <div className="text-xs text-[#FDE68A] leading-relaxed">
            <div className="font-semibold">Güvenli Yedek Yol Seçildi (JS Motoru)</div>
            <p className="mt-0.5 text-[#FCD34D]/85">{fallbackNotice}</p>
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
              <span>
                {phase4Result
                  ? 'Aşama 4 Transmux Testi Tamamlandı'
                  : phase2Result
                    ? 'Aşama 2 Overlay Testi Tamamlandı'
                    : 'Aşama 1 Testi Tamamlandı'}
              </span>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[#112026] text-[#22D3EE]">
              {phase4Result
                ? phase4Result.usedTransmux
                  ? 'Kayıpsız Transmux Kopya'
                  : 'Güvenli Media3 Re-encode'
                : result.isHardwareEncoder
                  ? 'Donanım Kodlayıcı'
                  : 'Yazılım / Yedek'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
            <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
              <div className="text-[#7C8596]">Geçen Süre</div>
              <div className="text-[#F2F4F7] font-semibold mt-0.5">
                {formatMsShort(result.elapsedMs)}
              </div>
              {phase2Result?.overlayPrepElapsedMs !== undefined && (
                <div className="text-[10px] text-[#94A3B8] mt-0.5">
                  PNG hazırlık: {Math.round(phase2Result.overlayPrepElapsedMs)} ms
                </div>
              )}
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
              <div
                className="text-[#F2F4F7] truncate mt-0.5"
                title={result.videoEncoderName || 'Varsayılan'}
              >
                {result.videoEncoderName || 'Media3 Varsayılan'}
              </div>
            </div>

            {phase2Result && (
              <>
                <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
                  <div className="text-[#7C8596]">Overlay Sayısı / Hat</div>
                  <div className="text-[#F2F4F7] font-semibold mt-0.5">
                    {phase2Result.overlayCount} adet · {phase2Result.overlayLanes} hat
                  </div>
                </div>
                <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
                  <div className="text-[#7C8596]">
                    {phase2Result.phaseDiffMs !== null && phase2Result.phaseDiffMs !== undefined
                      ? 'Aşama 1 Farkı'
                      : 'Geçici Dosyalar'}
                  </div>
                  <div className="text-[#F2F4F7] font-semibold mt-0.5">
                    {phase2Result.phaseDiffMs !== null && phase2Result.phaseDiffMs !== undefined
                      ? `${phase2Result.phaseDiffMs >= 0 ? '+' : ''}${Math.round(phase2Result.phaseDiffMs)} ms (${phase2Result.phaseDiffPercent !== null && phase2Result.phaseDiffPercent !== undefined ? `${phase2Result.phaseDiffPercent >= 0 ? '+' : ''}${phase2Result.phaseDiffPercent}%` : '—'})`
                      : phase2Result.overlayPathsCleaned
                        ? 'Temizlendi'
                        : 'Kontrol edilmeli'}
                  </div>
                </div>
              </>
            )}
            {phase4Result && (
              <>
                <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
                  <div className="text-[#7C8596]">Keyframe Hizalama / Sapma</div>
                  <div className="text-[#F2F4F7] font-semibold mt-0.5">
                    {phase4Result.usedTransmux
                      ? `${Math.round(phase4Result.keyframeAlignedStartMs ?? 0)} ms (sapma ${Math.round(phase4Result.keyframeDriftMs ?? 0)} ms)`
                      : 'Re-encode yolu kullanıldı'}
                  </div>
                </div>
                <div className="rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
                  <div className="text-[#7C8596]">
                    {phase4Result.usedTransmux ? 'Kopyalanan Örnekler' : 'Yedek Neden'}
                  </div>
                  <div className="text-[#F2F4F7] font-semibold mt-0.5 truncate" title={phase4Result.transmuxFallbackReason || ''}>
                    {phase4Result.usedTransmux
                      ? `V:${phase4Result.copiedVideoSamples ?? 0} · A:${phase4Result.copiedAudioSamples ?? 0}`
                      : phase4Result.transmuxFallbackReason || 'Uyumsuzluk koruması'}
                  </div>
                </div>
                {phase4Result.phaseDiffMs !== null && phase4Result.phaseDiffMs !== undefined && (
                  <div className="col-span-2 rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
                    <div className="text-[#7C8596]">Aşama 1 Karşılaştırması</div>
                    <div className="text-[#F2F4F7] font-semibold mt-0.5">
                      {phase4Result.phaseDiffMs >= 0 ? '+' : ''}
                      {Math.round(phase4Result.phaseDiffMs)} ms (
                      {phase4Result.phaseDiffPercent !== null &&
                      phase4Result.phaseDiffPercent !== undefined
                        ? `${phase4Result.phaseDiffPercent >= 0 ? '+' : ''}${phase4Result.phaseDiffPercent}%`
                        : '—'}
                      )
                    </div>
                  </div>
                )}
              </>
            )}
            {result.integrityValid !== undefined && (
              <div className="col-span-2 rounded-lg bg-[#11141A] p-2 border border-[#1E222B]">
                <div className="text-[#7C8596]">Aşama 5 · Çıktı Bütünlük Doğrulaması</div>
                <div className="mt-0.5 font-semibold text-[#E2E8F0]">
                  {result.integrityValid ? 'Doğrulandı' : 'Başarısız'} ·{' '}
                  {result.playable === false ? 'Oynatılamadı' : 'Oynatılabilir'} ·{' '}
                  {result.timestampsMonotonic === false ? 'Zaman damgası bozuk' : 'Sıralı PTS'}
                  {typeof result.videoSamplesChecked === 'number' && result.videoSamplesChecked > 0
                    ? ` (${result.videoSamplesChecked} kare)`
                    : ''}
                </div>
              </div>
            )}
          </div>

          {(result.resolutionDowngraded || result.fpsDowngraded) && (
            <div className="rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-2.5 text-[11px] text-[#FDE68A]">
              Dikkat: Cihaz sınırları nedeniyle çıktı{' '}
              {result.resolutionDowngraded ? `çözünürlüğü (${result.outputWidth}×${result.outputHeight}) ` : ''}
              {result.fpsDowngraded ? `FPS değeri (${Math.round(result.actualFps ?? 0)} FPS) ` : ''}
              istenenden düşük oluştu.
            </div>
          )}

          {result.savedToGallery && result.savedLocation && (
            <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[#94A3B8]">
              <span className="truncate">{result.savedLocation}</span>
              {result.nativeUri && (
                <button
                  type="button"
                  onClick={() =>
                    reopenNativeVideoShare(
                      result.nativeUri!,
                      phase4Result
                        ? 'wero-native-transmux-test.mp4'
                        : phase2Result
                          ? 'wero-native-overlay-test.mp4'
                          : 'wero-native-test.mp4'
                    ).catch(() => {})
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
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {!running ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#13161C] border border-[#252A34] text-xs font-semibold text-[#CBD5E1] hover:bg-[#222733] transition-colors cursor-pointer"
            >
              Kapat
            </button>
            <button
              type="button"
              disabled={!supported || !selectedVideo}
              onClick={handleRunPhase1Test}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[#13161C] border border-[#06B6D4]/50 hover:bg-[#112026] disabled:opacity-40 disabled:cursor-not-allowed text-[#22D3EE] text-xs font-semibold transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Aşama 1 Testi</span>
            </button>
            <button
              type="button"
              disabled={!supported || !selectedVideo || activeOverlays.length === 0}
              onClick={handleRunPhase2Test}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[#13161C] border border-[#06B6D4]/50 hover:bg-[#112026] disabled:opacity-40 disabled:cursor-not-allowed text-[#22D3EE] text-xs font-semibold transition-colors cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Aşama 2: Overlay</span>
            </button>
            <button
              type="button"
              disabled={!supported || !selectedVideo}
              onClick={handleRunPhase3Test}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[#13161C] border border-[#06B6D4]/50 hover:bg-[#112026] disabled:opacity-40 disabled:cursor-not-allowed text-[#22D3EE] text-xs font-semibold transition-colors cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Aşama 3: Şablon</span>
            </button>
            <button
              type="button"
              disabled={!supported || !selectedVideo}
              onClick={handleRunPhase4Test}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-40 disabled:cursor-not-allowed text-[#051014] text-xs font-bold transition-colors cursor-pointer"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>Aşama 4: Transmux Testi</span>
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
