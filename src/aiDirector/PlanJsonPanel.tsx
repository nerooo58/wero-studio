import { ChangeEvent, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileJson,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { formatTime } from '../engine/easing';
import { THEME_PALETTES } from '../presets';
import { DEFAULT_SUBTITLE_STYLE, SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { MediaItem, OutputLanguage, ProjectSettings, Scene, VideoFormat } from '../types';
import {
  applyExternalPlanJson,
  exportCurrentProjectPlanJson,
  ExternalPlanApplyResult,
  ExternalPlanMediaResolutionResult,
  ExternalPlanMediaResolutionStatus,
  ExternalPlanProjectSnapshot,
  ExternalPlanValidationResult,
  generateExternalPlanPromptForAI,
  hasProjectBackup,
  resolveExternalPlanMedia,
  restoreProjectBackup,
  validateExternalPlanJson,
} from './externalPlanJson';

interface PlanJsonPanelProps {
  mediaItems: MediaItem[];
  currentFormat: VideoFormat;
  currentOutputLanguage: OutputLanguage;
  currentScenes: Scene[];
  currentSettings?: ProjectSettings;
  currentSubtitles: SubtitleSegment[];
  currentSubtitleStyle?: SubtitleStyle;
  currentSpeechClips?: SpeechClip[];
  currentProjectTitle?: string;
  autoFetchMissingStockMedia: boolean;
  pexelsApiKey?: string;
  pixabayApiKey?: string;
  geminiApiKey?: string;
  onApplyExternalPlan?: (
    result: ExternalPlanApplyResult,
    addedStockItems: MediaItem[]
  ) => void | Promise<void>;
  onRestoreExternalPlanBackup?: (
    snapshot: ExternalPlanProjectSnapshot
  ) => void | Promise<void>;
}

const STATUS_META: Record<
  ExternalPlanMediaResolutionStatus,
  { label: string; className: string }
> = {
  local_matched: {
    label: 'Yerel Eşleşti',
    className: 'bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/35',
  },
  stock_fetched: {
    label: 'Stoktan Bulundu',
    className: 'bg-[#06B6D4]/15 text-[#67E8F9] border-[#06B6D4]/35',
  },
  fallback_neutral_card: {
    label: 'Nötr Kart',
    className: 'bg-[#F59E0B]/15 text-[#FCD34D] border-[#F59E0B]/35',
  },
  missing_media: {
    label: 'Eksik Medya',
    className: 'bg-[#EF4444]/15 text-[#FCA5A5] border-[#EF4444]/35',
  },
};

function safeCopyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopyText(text));
  }
  return Promise.resolve(fallbackCopyText(text));
}

function fallbackCopyText(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function PlanJsonPanel({
  mediaItems,
  currentFormat,
  currentOutputLanguage,
  currentScenes,
  currentSettings,
  currentSubtitles,
  currentSubtitleStyle,
  currentSpeechClips,
  currentProjectTitle,
  autoFetchMissingStockMedia,
  pexelsApiKey,
  pixabayApiKey,
  geminiApiKey,
  onApplyExternalPlan,
  onRestoreExternalPlanBackup,
}: PlanJsonPanelProps) {
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  const [rawJson, setRawJson] = useState<string>('');
  const [validating, setValidating] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);
  const [validation, setValidation] = useState<ExternalPlanValidationResult | null>(null);
  const [mediaResolution, setMediaResolution] =
    useState<ExternalPlanMediaResolutionResult | null>(null);
  const [warningsAccepted, setWarningsAccepted] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [copiedExport, setCopiedExport] = useState<boolean>(false);
  const [backupAvailable, setBackupAvailable] = useState<boolean>(() => hasProjectBackup());
  const [includeSubtitles, setIncludeSubtitles] = useState<boolean>(() => {
    try {
      const saved =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('wero_plan_json_include_subtitles_v1')
          : null;
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const handleToggleIncludeSubtitles = (next: boolean) => {
    setIncludeSubtitles(next);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('wero_plan_json_include_subtitles_v1', String(next));
      }
    } catch {
      // Ignore storage errors
    }
  };

  const resolvedSettings = useMemo<ProjectSettings>(
    () =>
      currentSettings ?? {
        format: currentFormat,
        outputLanguage: currentOutputLanguage,
        palette: THEME_PALETTES[0],
        showWaveform: false,
        backgroundMotion: 'none',
        masterAudioVolume: 1,
        masterAudioMuted: false,
        voiceoverSource: 'none',
      },
    [currentFormat, currentOutputLanguage, currentSettings]
  );

  const resolvedSubtitleStyle = useMemo<SubtitleStyle>(
    () => currentSubtitleStyle ?? DEFAULT_SUBTITLE_STYLE,
    [currentSubtitleStyle]
  );

  const handleCopyPrompt = async () => {
    const promptText = generateExternalPlanPromptForAI({
      aspectRatio: resolvedSettings.format,
      language: resolvedSettings.outputLanguage ?? 'tr',
      projectTitle: currentProjectTitle,
      mediaItems,
      scenes: currentScenes,
      subtitles: currentSubtitles,
    });
    const ok = await safeCopyText(promptText);
    if (ok) {
      setCopiedPrompt(true);
      setFeedback({
        kind: 'info',
        text: 'AI Şema Promptu panoya kopyalandı. Claude, ChatGPT veya Gemini’ye yapıştırabilirsiniz.',
      });
      setTimeout(() => setCopiedPrompt(false), 2400);
    } else {
      setFeedback({
        kind: 'error',
        text: 'Pano erişimi engellendi; lütfen tarayıcı izinlerini kontrol edin.',
      });
    }
  };

  const handleCopyCurrentExport = async () => {
    const exported = exportCurrentProjectPlanJson({
      projectTitle: currentProjectTitle,
      settings: resolvedSettings,
      scenes: currentScenes,
      subtitles: currentSubtitles,
      subtitleStyle: resolvedSubtitleStyle,
      mediaItems,
    });
    const ok = await safeCopyText(exported.formattedJson);
    if (ok) {
      setCopiedExport(true);
      setFeedback({
        kind: 'info',
        text: `Mevcut plan, ${exported.mediaInventory.length} medya kaydı ve ${exported.availableTemplateCount} şablon özeti kopyalandı.`,
      });
      setTimeout(() => setCopiedExport(false), 2400);
    } else {
      setFeedback({ kind: 'error', text: 'Plan JSON kopyalanamadı.' });
    }
  };

  const handleDownloadCurrentExport = () => {
    const exported = exportCurrentProjectPlanJson({
      projectTitle: currentProjectTitle,
      settings: resolvedSettings,
      scenes: currentScenes,
      subtitles: currentSubtitles,
      subtitleStyle: resolvedSubtitleStyle,
      mediaItems,
    });
    const blob = new Blob([exported.formattedJson], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'wero-plan-export.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFeedback({
      kind: 'info',
      text: 'Mevcut plan ve medya listesi JSON dosyası olarak indirildi.',
    });
  };

  const handleSelectJsonFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setRawJson(text);
      setValidation(null);
      setMediaResolution(null);
      setWarningsAccepted(false);
      setFeedback({
        kind: 'info',
        text: `"${file.name}" yüklendi. Devam etmek için "Doğrula ve Önizle" butonuna basın.`,
      });
    } catch {
      setFeedback({
        kind: 'error',
        text: 'Seçilen JSON dosyası okunamadı.',
      });
    }
  };

  const handleValidateAndPreview = async () => {
    setFeedback(null);
    setWarningsAccepted(false);
    setValidating(true);
    try {
      const val = validateExternalPlanJson(rawJson);
      setValidation(val);
      if (!val.valid || !val.plan) {
        setMediaResolution(null);
        return;
      }
      const res = await resolveExternalPlanMedia(val.plan, {
        mediaItems,
        autoFetchMissingStockMedia,
        pexelsApiKey,
        pixabayApiKey,
        geminiApiKey,
      });
      setMediaResolution(res);
    } finally {
      setValidating(false);
    }
  };

  const combinedWarnings = useMemo(() => {
    const seen = new Set<string>();
    const list = [
      ...(validation?.warnings ?? []),
      ...(mediaResolution?.warnings ?? []),
    ];
    return list.filter((w) => {
      const key = `${w.code}:${w.path}:${w.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [mediaResolution, validation]);

  const criticalErrors = validation?.errors ?? [];
  const hasCriticalErrors = criticalErrors.length > 0;
  const hasWarnings = combinedWarnings.length > 0;
  const canApply =
    Boolean(validation?.valid && validation?.plan && mediaResolution?.ok) &&
    !hasCriticalErrors &&
    (!hasWarnings || warningsAccepted) &&
    !applying;

  const handleApply = async () => {
    if (!validation?.plan || !mediaResolution?.ok || !canApply) return;
    setApplying(true);
    setFeedback(null);
    try {
      const applied = applyExternalPlanJson(validation.plan, {
        mediaItems,
        currentSettings: resolvedSettings,
        currentSubtitleStyle: resolvedSubtitleStyle,
        mediaResolutionResult: mediaResolution,
        includeSubtitles,
        currentSnapshot: {
          projectTitle: currentProjectTitle,
          scenes: currentScenes,
          settings: resolvedSettings,
          subtitles: currentSubtitles,
          subtitleStyle: resolvedSubtitleStyle,
          speechClips: currentSpeechClips,
        },
      });
      if (!applied.ok) {
        setFeedback({
          kind: 'error',
          text: applied.errors[0]?.message || 'Plan uygulanamadı.',
        });
        return;
      }
      setBackupAvailable(hasProjectBackup());
      await onApplyExternalPlan?.(applied, mediaResolution.fetchedStockItems);
      setFeedback({
        kind: 'success',
        text: applied.subtitlesIncluded
          ? `${applied.scenes.length} sahne ve ${applied.subtitles.length} altyazı birebir uygulandı. Önceki projeye tek tıkla dönebilirsiniz.`
          : `${applied.scenes.length} sahne birebir uygulandı; altyazılar sadece zaman referansı olarak okundu ve videoya eklenmedi.`,
      });
    } finally {
      setApplying(false);
    }
  };

  const handleRestoreBackup = async () => {
    const snapshot = restoreProjectBackup();
    if (!snapshot) {
      setBackupAvailable(false);
      setFeedback({
        kind: 'error',
        text: 'Geri dönülecek bir proje yedeği bulunamadı.',
      });
      return;
    }
    await onRestoreExternalPlanBackup?.(snapshot);
    setFeedback({
      kind: 'success',
      text: `Önceki proje geri yüklendi (${snapshot.scenes.length} sahne).`,
    });
  };

  const totalPlanDuration = useMemo(() => {
    if (!validation?.plan) return 0;
    return validation.plan.meta.totalDurationSec;
  }, [validation]);

  return (
    <div className="space-y-4">
      {/* Top actions bar */}
      <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#F2F4F7] flex items-center gap-2">
              <FileJson className="w-4 h-4 text-[#22D3EE]" />
              <span>Exact Plan JSON v1</span>
            </h3>
            <p className="text-[11px] text-[#8A92A2] mt-0.5">
              Dışarıdan hazırlanan kurgu planını zaman ve yazı kayması olmadan birebir uygular.
            </p>
          </div>
          <span className="text-[11px] text-[#98A0AF] bg-[#13161C] border border-[#252A34] px-2.5 py-1 rounded-md">
            Eksik medya stok: {autoFetchMissingStockMedia ? 'Açık' : 'Kapalı'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handleCopyPrompt}
            className="inline-flex items-center justify-center gap-2 min-h-[38px] px-3 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#E5E7EB] transition-colors cursor-pointer"
          >
            {copiedPrompt ? (
              <Check className="w-3.5 h-3.5 text-[#34D399]" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#22D3EE]" />
            )}
            <span>{copiedPrompt ? 'Prompt Kopyalandı' : 'AI Şema Promptu Kopyala'}</span>
          </button>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleCopyCurrentExport}
              className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#E5E7EB] transition-colors cursor-pointer"
            >
              {copiedExport ? (
                <Check className="w-3.5 h-3.5 text-[#34D399]" />
              ) : (
                <ClipboardCopy className="w-3.5 h-3.5 text-[#98A0AF]" />
              )}
              <span>{copiedExport ? 'Kopyalandı' : 'Planı Kopyala'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCurrentExport}
              title="Mevcut Plan ve Medya Listesini İndir"
              className="inline-flex items-center justify-center min-h-[38px] px-3 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#C8CDD6] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>

          {backupAvailable ? (
            <button
              type="button"
              onClick={handleRestoreBackup}
              className="inline-flex items-center justify-center gap-2 min-h-[38px] px-3 rounded-lg bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/40 text-xs font-semibold text-[#FCD34D] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Önceki Projeye Dön</span>
            </button>
          ) : (
            <div className="inline-flex items-center justify-center min-h-[38px] px-3 rounded-lg bg-[#0A0B0E] border border-[#1E222B] text-[11px] text-[#6B7280]">
              Yedek: İlk uygulamada oluşturulur
            </div>
          )}
        </div>
      </div>

      {/* Feedback notice */}
      {feedback && (
        <div
          className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs ${
            feedback.kind === 'success'
              ? 'bg-[#10B981]/10 border-[#10B981]/35 text-[#6EE7B7]'
              : feedback.kind === 'error'
                ? 'bg-[#EF4444]/10 border-[#EF4444]/35 text-[#FCA5A5]'
                : 'bg-[#06B6D4]/10 border-[#06B6D4]/30 text-[#A5F3FC]'
          }`}
        >
          {feedback.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : feedback.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Import editor */}
      <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="external-plan-json-input"
            className="text-xs font-semibold text-[#C8CDD6]"
          >
            Plan JSON İçe Aktar
          </label>
          <div className="flex items-center gap-2">
            <input
              ref={jsonFileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleSelectJsonFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => jsonFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#E5E7EB] transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#22D3EE]" />
              <span>.json Dosyası Seç</span>
            </button>
            <button
              type="button"
              disabled={!rawJson.trim() || validating}
              onClick={handleValidateAndPreview}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-bold text-[#051014] transition-colors cursor-pointer"
            >
              {validating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>Doğrula ve Önizle</span>
            </button>
          </div>
        </div>

        <textarea
          id="external-plan-json-input"
          value={rawJson}
          onChange={(e) => {
            setRawJson(e.target.value);
            setValidation(null);
            setMediaResolution(null);
            setWarningsAccepted(false);
          }}
          rows={9}
          spellCheck={false}
          placeholder='{ "schemaVersion": "1.0", "meta": { ... }, "scenes": [ ... ] }'
          className="w-full rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#22D3EE] focus:outline-none p-3 font-mono text-[11px] leading-relaxed text-[#E5E7EB] placeholder:text-[#555D6D] resize-y"
        />
      </div>

      {/* Validation & Media Preview */}
      {validation && (
        <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-4">
          {/* Summary counts */}
          {validation.plan && (
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg bg-[#13161C] border border-[#1E222B] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8A92A2]">Sahne</div>
                <div className="text-base font-bold text-[#F2F4F7]">
                  {validation.plan.scenes.length}
                </div>
              </div>
              <div className="rounded-lg bg-[#13161C] border border-[#1E222B] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8A92A2]">
                  Toplam Süre
                </div>
                <div className="text-base font-bold text-[#F2F4F7]">
                  {formatTime(totalPlanDuration)}
                </div>
              </div>
              <div className="rounded-lg bg-[#13161C] border border-[#1E222B] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8A92A2]">Altyazı</div>
                <div className="text-base font-bold text-[#F2F4F7]">
                  {validation.plan.subtitles?.length ?? 0}
                </div>
              </div>
            </div>
          )}

          {/* Media status summary */}
          {mediaResolution && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 p-2">
                <div className="text-[10px] text-[#6EE7B7]">Yerel Eşleşti</div>
                <div className="text-sm font-bold text-[#ECFDF5]">
                  {mediaResolution.localMatchedCount}
                </div>
              </div>
              <div className="rounded-lg bg-[#06B6D4]/10 border border-[#06B6D4]/30 p-2">
                <div className="text-[10px] text-[#67E8F9]">Stoktan Bulundu</div>
                <div className="text-sm font-bold text-[#ECFEFF]">
                  {mediaResolution.stockFetchedCount}
                </div>
              </div>
              <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 p-2">
                <div className="text-[10px] text-[#FCD34D]">Nötr Kart</div>
                <div className="text-sm font-bold text-[#FFFBEB]">
                  {mediaResolution.fallbackNeutralCount}
                </div>
              </div>
              <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 p-2">
                <div className="text-[10px] text-[#FCA5A5]">Eksik Medya</div>
                <div className="text-sm font-bold text-[#FEF2F2]">
                  {mediaResolution.missingMediaCount}
                </div>
              </div>
            </div>
          )}

          {/* Critical errors */}
          {hasCriticalErrors && (
            <div className="rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 p-3 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#FCA5A5]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {criticalErrors.length} kritik hata bulundu — düzeltilmeden uygulanamaz
                </span>
              </div>
              <ul className="space-y-1 text-[11px] text-[#FECACA] list-disc pl-5">
                {criticalErrors.map((err, i) => (
                  <li key={`${err.code}-${i}`}>
                    <span className="font-mono text-[#FCA5A5]">{err.path}:</span> {err.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Warnings */}
          {hasWarnings && (
            <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/35 p-3 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#FCD34D]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{combinedWarnings.length} uyarı var</span>
              </div>
              <ul className="space-y-1 text-[11px] text-[#FDE68A] list-disc pl-5 max-h-36 overflow-y-auto">
                {combinedWarnings.map((warn, i) => (
                  <li key={`${warn.code}-${i}`}>
                    <span className="font-mono text-[#FCD34D]">{warn.path}:</span> {warn.message}
                  </li>
                ))}
              </ul>
              {!hasCriticalErrors && (
                <label className="flex items-center gap-2 pt-1 text-xs text-[#FEF3C7] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={warningsAccepted}
                    onChange={(e) => setWarningsAccepted(e.target.checked)}
                    className="rounded border-[#F59E0B]/60 bg-[#08090B] accent-[#F59E0B]"
                  />
                  <span>Uyarıları okudum, planı olduğu gibi uygulamak istiyorum.</span>
                </label>
              )}
            </div>
          )}

          {/* Per-scene media preview */}
          {mediaResolution && mediaResolution.sceneResults.length > 0 && (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              <div className="text-[11px] font-semibold text-[#98A0AF]">Sahne Medya Durumları</div>
              {mediaResolution.sceneResults.map((item) => {
                const badge = STATUS_META[item.status];
                return (
                  <div
                    key={item.sceneId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#13161C] border border-[#1E222B] px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-[#E5E7EB] truncate">
                        {item.sceneId} · {item.effectiveTemplateId} ({item.start}–{item.end} sn)
                      </div>
                      <div className="text-[#8A92A2] truncate">{item.message}</div>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded border text-[10px] font-semibold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Subtitle embed toggle */}
          <div className="rounded-lg bg-[#13161C] border border-[#1E222B] px-3 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#E5E7EB]">
                Altyazıları sahneye/export&apos;a ekle
              </div>
              <div className="text-[11px] text-[#8A92A2]">
                {includeSubtitles
                  ? 'JSON içindeki subtitles[] zamanları ve metinleri projeye birebir yazılır.'
                  : 'Kapalı: subtitles[] sadece doğrulama/zaman referansı için okunur, videoya gömülmez.'}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={includeSubtitles}
              aria-label="Altyazıları sahneye/export'a ekle"
              onClick={() => handleToggleIncludeSubtitles(!includeSubtitles)}
              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${
                includeSubtitles ? 'bg-[#06B6D4]' : 'bg-[#252A34]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                  includeSubtitles ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Apply button */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={!canApply}
              onClick={handleApply}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-lg bg-[#10B981] hover:bg-[#34D399] disabled:opacity-40 disabled:cursor-not-allowed text-xs sm:text-sm font-bold text-[#051014] transition-colors cursor-pointer"
            >
              {applying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4 stroke-[2.5]" />
              )}
              <span>Uygula</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
