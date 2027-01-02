import { ChangeEvent, memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  Eye,
  EyeOff,
  FileJson,
  Film,
  Gauge,
  Globe,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Music,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { ExportTestPanel } from '../components/ExportTestPanel';
import { YouTubeSettingsSection } from '../components/YouTubeSettingsSection';
import { YouTubeVisibilityPicker } from '../components/YouTubeVisibilityPicker';
import { buildDefaultScheduledLocalIso } from '../youtube/packager';
import { YouTubeAuthStatus, YouTubePrepOptions, YouTubeVisibility } from '../youtube/types';
import { getYouTubeAuthStatus } from '../youtube/youtubeService';
import {
  loadDefaultYouTubeVisibility,
  loadYouTubeUltraAutomation,
  saveDefaultYouTubeVisibility,
  saveYouTubeUltraAutomation,
} from '../youtube/youtubeSettingsStorage';
import { formatAspectRatio, formatTime } from '../engine/easing';
import { useVideoPoster } from '../engine/videoPosterCache';
import { MediaItem, OutputLanguage, ProjectSettings, Scene, ThemePalette, VideoFormat } from '../types';
import { StudioSelect } from '../components/StudioSelect';
import { AgentOrchestrationScreen } from './AgentOrchestrationScreen';
import { testApiPoolKey } from './agentProviders';
import { getTotalCatalogTemplateCount } from './catalogSummary';
import { runAIDirectorPipeline } from './directorEngine';
import { PlanJsonPanel } from './PlanJsonPanel';
import { ExternalPlanApplyResult, ExternalPlanProjectSnapshot } from './externalPlanJson';

const VideoPosterThumbnail = memo(function VideoPosterThumbnail({
  item,
  alt,
}: {
  item: MediaItem;
  alt: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const posterUrl = useVideoPoster(item, containerRef);
  return (
    <div ref={containerRef} className="w-full h-full flex items-center justify-center bg-[#0D1016] text-[#34D399]/80">
      {posterUrl ? (
        <img
          src={posterUrl}
          alt={alt}
          className="w-full h-full object-cover"
          decoding="async"
        />
      ) : (
        <Film className="w-5 h-5" />
      )}
    </div>
  );
});
import {
  AnalysisCacheStats,
  clearAnalysisCache,
  formatCacheBytes,
  getAnalysisCacheStats,
} from './analysisCache';
import {
  DailyUsageRecord,
  estimatePreflightLoad,
  formatAudioDurationShort,
  formatTokenCount,
  getQuotaStatusLevel,
  loadDailyUsage,
} from './usageTracker';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import {
  addOrUpdatePoolKey,
  buildAgentCredentialPool,
  clearStockMediaKeys,
  detectApiKeyProvider,
  getAgentKeyBadgeInfo,
  hasAnyConfiguredKey,
  hasAnyStockMediaKey,
  isAgentEnabled,
  loadAgentConfigs,
  loadApiPool,
  loadDirectorMediaNotes,
  loadDirectorPrefs,
  loadStockMediaKeys,
  loadZeroModePrefs,
  maskApiKey,
  removePoolKey,
  resolveAgentCredential,
  saveAllAgentConfigs,
  saveDirectorMediaNotes,
  saveDirectorPrefs,
  saveStockMediaKeys,
  saveZeroModePrefs,
  setPoolKeyPin,
  togglePoolKeyEnabled,
  updatePoolKeyTestResult,
} from './settings';
import {
  AGENT_DEFINITIONS,
  AIWizardConfig,
  AgentConfigsMap,
  AgentId,
  ApiPoolKeyEntry,
  AudioTranscriptEntry,
  DIRECTOR_RUN_MODES,
  DIRECTOR_VIDEO_STYLES,
  DirectorMediaNote,
  DirectorPhase,
  DirectorPlanResult,
  DirectorProgressUpdate,
  DirectorProvider,
  DirectorRunMode,
  DirectorVideoStyle,
  normalizeDirectorRunMode,
} from './types';

interface AIDirectorModalProps {
  open: boolean;
  initialRunMode?: DirectorRunMode;
  onClose: () => void;
  mediaItems: MediaItem[];
  currentFormat: VideoFormat;
  currentOutputLanguage?: OutputLanguage;
  currentPalette?: ThemePalette;
  defaultKeepTheme?: boolean;
  existingSubtitles?: SubtitleSegment[];
  currentScenes?: Scene[];
  currentSettings?: ProjectSettings;
  currentSubtitleStyle?: SubtitleStyle;
  currentSpeechClips?: SpeechClip[];
  currentProjectTitle?: string;
  onUploadFiles: (files: FileList | File[]) => Promise<MediaItem[]>;
  onDeleteMedia: (mediaId: string) => void;
  onApplyPlan: (
    plan: DirectorPlanResult,
    options: {
      applyPalette: boolean;
      youtubePrep?: YouTubePrepOptions;
      prompt?: string;
      wizardConfig?: AIWizardConfig;
    }
  ) => void;
  onApplyExternalPlan?: (
    result: ExternalPlanApplyResult,
    addedStockItems: MediaItem[]
  ) => void | Promise<void>;
  onRestoreExternalPlanBackup?: (
    snapshot: ExternalPlanProjectSnapshot
  ) => void | Promise<void>;
  onNotifyBuffersReady?: () => void;
}

function getExtBadge(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx < 0) return '';
  return name.slice(idx + 1).toUpperCase().slice(0, 5);
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function AIDirectorModal({
  open,
  initialRunMode,
  onClose,
  mediaItems,
  currentFormat,
  currentOutputLanguage = 'tr',
  currentPalette,
  defaultKeepTheme = false,
  existingSubtitles,
  currentScenes,
  currentSettings,
  currentSubtitleStyle,
  currentSpeechClips,
  currentProjectTitle,
  onUploadFiles,
  onDeleteMedia,
  onApplyPlan,
  onApplyExternalPlan,
  onRestoreExternalPlanBackup,
  onNotifyBuffersReady,
}: AIDirectorModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const finishEarlyFnRef = useRef<(() => void) | null>(null);
  const runStartMsRef = useRef<number>(0);
  const transcriptCacheRef = useRef<Map<string, AudioTranscriptEntry>>(new Map());
  const wasOpenRef = useRef<boolean>(false);

  const [view, setView] = useState<'studio' | 'plan_json' | 'settings'>('studio');
  const [settingsTab, setSettingsTab] = useState<'pool' | 'youtube' | 'export_test'>('pool');
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [ytPrepEnabled, setYtPrepEnabled] = useState<boolean>(false);
  const [ytUltraAutomation, setYtUltraAutomation] = useState<boolean>(() =>
    loadYouTubeUltraAutomation()
  );
  const [ytVisibility, setYtVisibility] = useState<YouTubeVisibility>(() =>
    loadDefaultYouTubeVisibility()
  );
  const [ytScheduledLocalIso, setYtScheduledLocalIso] = useState<string>(() =>
    buildDefaultScheduledLocalIso()
  );
  const [ytAuthStatus, setYtAuthStatus] = useState<YouTubeAuthStatus | null>(null);
  const [phase, setPhase] = useState<DirectorPhase>('idle');
  const [progress, setProgress] = useState<DirectorProgressUpdate | null>(null);
  const [displayPercent, setDisplayPercent] = useState<number>(0);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [finishEarlyTriggered, setFinishEarlyTriggered] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  // Centralized device-only API Pool + per-agent toggles/providers (never embedded in source/APK)
  const [apiPool, setApiPool] = useState<ApiPoolKeyEntry[]>(() => loadApiPool());
  const [newPoolLabel, setNewPoolLabel] = useState<string>('');
  const [newPoolKey, setNewPoolKey] = useState<string>('');
  const [newPoolProvider, setNewPoolProvider] = useState<DirectorProvider | 'auto'>('auto');
  const [revealNewPoolKey, setRevealNewPoolKey] = useState<boolean>(false);
  const [poolFormError, setPoolFormError] = useState<string>('');
  const [testingPoolKeyIds, setTestingPoolKeyIds] = useState<Record<string, boolean>>({});
  const [agentConfigs, setAgentConfigs] = useState<AgentConfigsMap>(() => loadAgentConfigs());
  const [agentDraftConfigs, setAgentDraftConfigs] = useState<AgentConfigsMap>(() =>
    loadAgentConfigs()
  );
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string>('');
  const [cacheStats, setCacheStats] = useState<AnalysisCacheStats>(() => getAnalysisCacheStats());
  const [dailyUsage, setDailyUsage] = useState<DailyUsageRecord>(() => loadDailyUsage());
  const [cacheClearedMsg, setCacheClearedMsg] = useState<string>('');
  // Stock Media Keys & single-purpose missing-media toggle (default false, no hardcoded keys)
  const initialStockKeys = useMemo(() => loadStockMediaKeys(), []);
  const initialZeroPrefs = useMemo(() => loadZeroModePrefs(), []);
  const [pexelsApiKey, setPexelsApiKey] = useState<string>(initialStockKeys.pexelsApiKey);
  const [pixabayApiKey, setPixabayApiKey] = useState<string>(initialStockKeys.pixabayApiKey);
  const [revealPexelsKey, setRevealPexelsKey] = useState<boolean>(false);
  const [revealPixabayKey, setRevealPixabayKey] = useState<boolean>(false);
  const [autoFetchMissingStockMedia, setAutoFetchMissingStockMedia] = useState<boolean>(
    Boolean(initialZeroPrefs.autoFetchMissingStockMedia)
  );
  const [autoCleanupTempStock, setAutoCleanupTempStock] = useState<boolean>(
    initialZeroPrefs.autoCleanupTempStock
  );
  const [includeStockAttribution, setIncludeStockAttribution] = useState<boolean>(
    initialZeroPrefs.includeStockAttribution
  );
  const hasAnyStockKey = hasAnyStockMediaKey({ pexelsApiKey, pixabayApiKey });

  // Preferences
  const initialPrefs = useMemo(() => loadDirectorPrefs(), []);
  const [prompt, setPrompt] = useState<string>(initialPrefs.prompt);
  const [videoStyle, setVideoStyle] = useState<DirectorVideoStyle>(initialPrefs.videoStyle);
  const [runMode, setRunMode] = useState<DirectorRunMode>(
    normalizeDirectorRunMode(initialPrefs.runMode)
  );
  const [primaryProvider, setPrimaryProvider] = useState<DirectorProvider>(
    initialPrefs.primaryProvider
  );
  const [allowFallback, setAllowFallback] = useState<boolean>(initialPrefs.allowFallback);
  const [skipVision, setSkipVision] = useState<boolean>(Boolean(initialPrefs.skipVision));
  const [targetFormat, setTargetFormat] = useState<VideoFormat>(currentFormat);
  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>(currentOutputLanguage);
  const [targetDurationSec, setTargetDurationSec] = useState<number | null>(null);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState<boolean>(true);
  const [bgMusicAutoDuck, setBgMusicAutoDuck] = useState<boolean>(true);
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(true);
  const [endScreenSafeZoneEnabled, setEndScreenSafeZoneEnabled] = useState<boolean>(true);
  const [customEndScreenBridgeText, setCustomEndScreenBridgeText] = useState<string>('');
  const [keepCurrentTheme, setKeepCurrentTheme] = useState<boolean>(defaultKeepTheme);

  useEffect(() => {
    if (open) {
      setKeepCurrentTheme(defaultKeepTheme);
      setOutputLanguage(currentOutputLanguage);
      setCacheStats(getAnalysisCacheStats());
      setDailyUsage(loadDailyUsage());
      setCacheClearedMsg('');
      setYtUltraAutomation(loadYouTubeUltraAutomation());
      void getYouTubeAuthStatus().then(setYtAuthStatus).catch(() => {});
    }
  }, [open, defaultKeepTheme, currentOutputLanguage, view]);

  // Optional background music selection among uploaded audio files
  const [bgMusicMediaId, setBgMusicMediaId] = useState<string>('');

  // Per-media display name & 1-line note (never alters original binary file)
  const [mediaNotes, setMediaNotes] = useState<Record<string, DirectorMediaNote>>(() =>
    loadDirectorMediaNotes()
  );

  // Selection toggles for which media items participate in AI edit
  const [excludedMediaIds, setExcludedMediaIds] = useState<Set<string>>(() => new Set());

  // Media preview lightbox for inspecting randomly named files before naming/noting
  const [previewMediaId, setPreviewMediaId] = useState<string | null>(null);

  const totalCatalogCount = useMemo(() => getTotalCatalogTemplateCount(), []);

  const audioItems = useMemo(
    () => mediaItems.filter((m) => m.kind === 'audio'),
    [mediaItems]
  );
  const visualItems = useMemo(
    () => mediaItems.filter((m) => m.kind === 'image' || m.kind === 'video'),
    [mediaItems]
  );

  const selectedAudioIds = useMemo(
    () =>
      audioItems
        .filter((m) => !excludedMediaIds.has(m.id) && m.id !== bgMusicMediaId)
        .map((m) => m.id),
    [audioItems, excludedMediaIds, bgMusicMediaId]
  );
  const selectedVisualIds = useMemo(
    () => visualItems.filter((m) => !excludedMediaIds.has(m.id)).map((m) => m.id),
    [visualItems, excludedMediaIds]
  );

  const preflightLoad = useMemo(() => {
    const selAudios = audioItems.filter((m) => selectedAudioIds.includes(m.id));
    const selVisuals = visualItems.filter((m) => selectedVisualIds.includes(m.id));
    return estimatePreflightLoad({
      runMode,
      audioItems: selAudios,
      visualItems: selVisuals,
      daily: dailyUsage,
    });
  }, [runMode, audioItems, visualItems, selectedAudioIds, selectedVisualIds, dailyUsage]);

  const previewMediaItem = useMemo(
    () => (previewMediaId ? mediaItems.find((m) => m.id === previewMediaId) ?? null : null),
    [previewMediaId, mediaItems]
  );

  const previewOrderedItems = useMemo(
    () => [...audioItems, ...visualItems],
    [audioItems, visualItems]
  );

  const previewIndex = useMemo(
    () =>
      previewMediaItem
        ? previewOrderedItems.findIndex((m) => m.id === previewMediaItem.id)
        : -1,
    [previewMediaItem, previewOrderedItems]
  );

  // Keep bgMusicMediaId valid if user deletes the file
  useEffect(() => {
    if (bgMusicMediaId && !audioItems.some((m) => m.id === bgMusicMediaId)) {
      setBgMusicMediaId('');
    }
  }, [bgMusicMediaId, audioItems]);

  // Clear preview if item deleted or modal closes
  useEffect(() => {
    if (!open || (previewMediaId && !mediaItems.some((m) => m.id === previewMediaId))) {
      setPreviewMediaId(null);
    }
  }, [open, previewMediaId, mediaItems]);

  // Keyboard navigation inside lightbox (Escape closes lightbox, arrows cycle items)
  useEffect(() => {
    if (!open || !previewMediaId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPreviewMediaId(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if (isEditingText || previewOrderedItems.length <= 1 || previewIndex < 0) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const prevIdx =
          (previewIndex - 1 + previewOrderedItems.length) % previewOrderedItems.length;
        setPreviewMediaId(previewOrderedItems[prevIdx].id);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const nextIdx = (previewIndex + 1) % previewOrderedItems.length;
        setPreviewMediaId(previewOrderedItems[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, previewMediaId, previewOrderedItems, previewIndex]);

  // Sync format ONLY on closed->open transition so user selection inside Step 1 is never overwritten
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (justOpened) {
      setTargetFormat(currentFormat);
      if (initialRunMode) {
        setRunMode(normalizeDirectorRunMode(initialRunMode));
      }
      setYtUltraAutomation(loadYouTubeUltraAutomation());
      const loadedPool = loadApiPool();
      setApiPool(loadedPool);
      const loadedStock = loadStockMediaKeys();
      setPexelsApiKey(loadedStock.pexelsApiKey);
      setPixabayApiKey(loadedStock.pixabayApiKey);
      const loadedZeroPrefs = loadZeroModePrefs();
      setAutoFetchMissingStockMedia(Boolean(loadedZeroPrefs.autoFetchMissingStockMedia));
      setAutoCleanupTempStock(loadedZeroPrefs.autoCleanupTempStock);
      setIncludeStockAttribution(loadedZeroPrefs.includeStockAttribution);
      const loadedAgents = loadAgentConfigs();
      setAgentConfigs(loadedAgents);
      setAgentDraftConfigs(loadedAgents);
      setPrimaryProvider(loadedAgents.director.provider);
      setSettingsSavedMsg('');
      setPoolFormError('');
      if (phase === 'ready' || phase === 'error') {
        setPhase('idle');
        setProgress(null);
        setDisplayPercent(0);
      }
    }
  }, [open, currentFormat, initialRunMode, phase]);

  // Smooth incremental percentage climb while waiting on active specialist agents
  const isBusy =
    phase === 'researching' ||
    phase === 'fetching_stock' ||
    phase === 'transcribing' ||
    phase === 'clip_extracting' ||
    phase === 'designing' ||
    phase === 'planning' ||
    phase === 'copywriting' ||
    phase === 'qa_checking' ||
    phase === 'repairing' ||
    phase === 'validating' ||
    phase === 'ready';

  useEffect(() => {
    if (!isBusy || !progress) return;
    setDisplayPercent((prev) => Math.max(prev, progress.percent));

    if (phase === 'ready') {
      setDisplayPercent(100);
      return;
    }

    const cap =
      phase === 'researching'
        ? 8
        : phase === 'fetching_stock'
          ? 14
          : phase === 'transcribing'
            ? 22
        : phase === 'clip_extracting'
          ? 42
          : phase === 'designing'
            ? 58
            : phase === 'planning'
              ? 58
              : phase === 'qa_checking'
                ? 76
                : phase === 'repairing'
                  ? 79
                  : phase === 'copywriting'
                    ? 90
                    : 98;

    const timer = window.setInterval(() => {
      setDisplayPercent((prev) => {
        if (prev >= cap) return prev;
        return Math.min(cap, prev + 1);
      });
    }, 340);

    return () => window.clearInterval(timer);
  }, [isBusy, phase, progress]);

  // 1-second live elapsed timer while pipeline is running
  useEffect(() => {
    if (!isBusy || phase === 'ready') return;
    if (!runStartMsRef.current) {
      runStartMsRef.current = Date.now();
    }
    const tick = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - runStartMsRef.current) / 1000)));
    }, 1000);
    return () => window.clearInterval(tick);
  }, [isBusy, phase]);

  // Persist prefs automatically
  useEffect(() => {
    saveDirectorPrefs({
      prompt,
      videoStyle,
      runMode,
      primaryProvider,
      allowFallback,
      skipVision,
    });
  }, [prompt, videoStyle, runMode, primaryProvider, allowFallback, skipVision]);

  // Persist media notes automatically
  useEffect(() => {
    saveDirectorMediaNotes(mediaNotes);
  }, [mediaNotes]);

  const transcriberEnabled = isAgentEnabled('transcriber', agentConfigs);
  const clipExtractorEnabled = isAgentEnabled('clipExtractor', agentConfigs);
  const designerEnabled = isAgentEnabled('designer', agentConfigs);
  const copywriterEnabled = isAgentEnabled('copywriter', agentConfigs);
  const qaInspectorEnabled = isAgentEnabled('qaInspector', agentConfigs);
  const transcriberCred = resolveAgentCredential('transcriber', agentConfigs, false, undefined, apiPool);
  const directorPool = buildAgentCredentialPool('director', agentConfigs, allowFallback, undefined, apiPool);
  const directorCred = directorPool[0] ?? null;
  const hasAnyDirectorKey = Boolean(directorCred) || hasAnyConfiguredKey(agentConfigs, apiPool);
  const needsGroqInfo = transcriberEnabled && selectedAudioIds.length > 0 && !transcriberCred;
  const enabledGeminiCount = apiPool.filter((e) => e.enabled && e.provider === 'gemini').length;
  const enabledGroqCount = apiPool.filter((e) => e.enabled && e.provider === 'groq').length;
  const activeAgentCount = AGENT_DEFINITIONS.filter((d) =>
    isAgentEnabled(d.id, agentConfigs)
  ).length;
  const detectedNewProvider = detectApiKeyProvider(newPoolKey);

  if (!open) return null;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selectedFiles.length > 0) {
      const added = await onUploadFiles(selectedFiles);
      if (added.length > 0) {
        setExcludedMediaIds((prev) => {
          const next = new Set(prev);
          added.forEach((a) => next.delete(a.id));
          return next;
        });
      }
    }
  };

  const handleToggleMedia = (mediaId: string) => {
    setExcludedMediaIds((prev) => {
      const next = new Set(prev);
      if (next.has(mediaId)) next.delete(mediaId);
      else next.add(mediaId);
      return next;
    });
  };

  const handleToggleGroupSelection = (items: MediaItem[], selectAll: boolean) => {
    setExcludedMediaIds((prev) => {
      const next = new Set(prev);
      for (const it of items) {
        if (selectAll) next.delete(it.id);
        else next.add(it.id);
      }
      return next;
    });
  };

  const handleUpdateNote = (mediaId: string, patch: Partial<DirectorMediaNote>) => {
    setMediaNotes((prev) => ({
      ...prev,
      [mediaId]: {
        ...(prev[mediaId] || { mediaId }),
        mediaId,
        ...patch,
      },
    }));
  };

  const handleUpdateAgentDraft = (
    agentId: AgentId,
    patch: Partial<{ provider: DirectorProvider; apiKey: string; enabled: boolean }>
  ) => {
    setAgentDraftConfigs((prev) => ({
      ...prev,
      [agentId]: {
        ...prev[agentId],
        ...patch,
        enabled:
          agentId === 'director'
            ? true
            : patch.enabled !== undefined
              ? patch.enabled
              : prev[agentId].enabled !== false,
      },
    }));
  };

  const handleSaveApiSettings = () => {
    saveAllAgentConfigs(agentDraftConfigs);
    saveStockMediaKeys({ pexelsApiKey, pixabayApiKey });
    saveZeroModePrefs({
      autoFetchMissingStockMedia,
      autoCleanupTempStock,
      includeStockAttribution,
    });
    const synced = loadAgentConfigs();
    setAgentConfigs(synced);
    setAgentDraftConfigs(synced);
    setPrimaryProvider(synced.director.provider);
    setSettingsSavedMsg(
      'API havuzu, stok medya anahtarları ve ajan tercihleri yalnızca bu cihaza güvenle kaydedildi.'
    );
    window.setTimeout(() => setSettingsSavedMsg(''), 3400);
  };

  const handleAddPoolKey = () => {
    setPoolFormError('');
    const result = addOrUpdatePoolKey(apiPool, {
      label: newPoolLabel,
      provider: newPoolProvider,
      apiKey: newPoolKey,
    });
    if (result.error) {
      setPoolFormError(result.error);
      return;
    }
    setApiPool(result.pool);
    setNewPoolLabel('');
    setNewPoolKey('');
    setNewPoolProvider('auto');
    setRevealNewPoolKey(false);
    if (result.addedEntry) {
      setSettingsSavedMsg(
        `"${result.addedEntry.label}" (${result.addedEntry.provider === 'gemini' ? 'Gemini' : 'Groq'}) havuza eklendi.`
      );
      window.setTimeout(() => setSettingsSavedMsg(''), 3000);
    }
  };

  const handleRemovePoolKey = (keyId: string) => {
    setApiPool(removePoolKey(apiPool, keyId));
  };

  const handleTogglePoolKey = (keyId: string) => {
    setApiPool(togglePoolKeyEnabled(apiPool, keyId));
  };

  const handleChangePoolKeyPin = (keyId: string, pinnedAgentId?: AgentId) => {
    setApiPool(setPoolKeyPin(apiPool, keyId, pinnedAgentId));
  };

  const handleTestPoolKey = async (entry: ApiPoolKeyEntry) => {
    setTestingPoolKeyIds((prev) => ({ ...prev, [entry.id]: true }));
    try {
      const res = await testApiPoolKey({
        provider: entry.provider,
        apiKey: entry.apiKey,
      });
      setApiPool((curr) => updatePoolKeyTestResult(curr, entry.id, res));
    } finally {
      setTestingPoolKeyIds((prev) => ({ ...prev, [entry.id]: false }));
    }
  };

  const handleClearAnalysisCache = () => {
    clearAnalysisCache();
    transcriptCacheRef.current.clear();
    setCacheStats(getAnalysisCacheStats());
    setCacheClearedMsg('Yerel analiz, transkript ve Vision etiket önbelleği temizlendi.');
    window.setTimeout(() => setCacheClearedMsg(''), 3200);
  };

  const handleStartGenerate = async () => {
    if (
      selectedAudioIds.length === 0 &&
      selectedVisualIds.length === 0 &&
      !bgMusicMediaId &&
      !prompt.trim()
    ) {
      setErrorMessage('Lütfen en az bir ses/medya dosyası ekleyin veya kısa bir kurgu promptu yazın.');
      setPhase('error');
      return;
    }

    if (runMode === 'full_ai' && !hasAnyDirectorKey) {
      setView('settings');
      setSettingsSavedMsg(
        'Tam AI modunu başlatmak için AI Ayarları bölümünden ücretsiz Gemini veya Groq API anahtarı girin. İsterseniz “Hibrit” modunu seçerek yerel yedekle devam edebilirsiniz.'
      );
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    finishEarlyFnRef.current = null;
    runStartMsRef.current = Date.now();
    setElapsedSec(0);
    setFinishEarlyTriggered(false);

    setView('studio');
    setErrorMessage('');

    const activeRunModeLabel =
      DIRECTOR_RUN_MODES.find((m) => m.id === runMode)?.label ?? 'Hibrit (Kod + AI)';
    const runTranscriber = selectedAudioIds.length > 0 && transcriberEnabled;
    const runClipExtractor = selectedVisualIds.length > 0 && clipExtractorEnabled;
    const initialPhase = runTranscriber
      ? 'transcribing'
      : runClipExtractor
        ? 'clip_extracting'
        : designerEnabled
          ? 'designing'
          : 'planning';
    const initialAgent: AgentId = runTranscriber
      ? 'transcriber'
      : runClipExtractor
        ? 'clipExtractor'
        : designerEnabled
          ? 'designer'
          : 'director';

    const initAgentNotes: Partial<Record<AgentId, string>> = {};
    const initHandoffNotes: string[] = [];
    if (selectedAudioIds.length > 0 && !transcriberEnabled) {
      const m = 'Kapalı — mevcut ses/altyazı verisiyle devam edildi.';
      initAgentNotes.transcriber = m;
      initHandoffNotes.push(`Ses Çözümleyici: ${m}`);
    }
    if (selectedVisualIds.length > 0 && !clipExtractorEnabled) {
      const m = 'Kapalı — görsel ve video içerik analizi Ana Kurgu Yönetmenine devredildi.';
      initAgentNotes.clipExtractor = m;
      initHandoffNotes.push(`Kesit & İçerik Etiketleyici: ${m}`);
    }
    if (!designerEnabled) {
      const m = 'Kapalı — zaman çizelgesi planını Ana Yönetmen doğrudan kuracak.';
      initAgentNotes.designer = m;
      initHandoffNotes.push(`Kurgu Tasarımcısı: ${m}`);
    }
    if (!copywriterEnabled) {
      const m = 'Kapalı — başlık ve yazılar Ana Yönetmen tarafından yazılacak.';
      initAgentNotes.copywriter = m;
      initHandoffNotes.push(`Metin & Kanca Yazarı: ${m}`);
    }
    if (!qaInspectorEnabled) {
      const m = 'Kapalı — kurgu bitince doğrudan stüdyoda açılacak.';
      initAgentNotes.qaInspector = m;
      initHandoffNotes.push(`Kalite Kontrol: ${m}`);
    }

    setPhase(initialPhase);
    setDisplayPercent(4);
    setProgress({
      phase: initialPhase,
      activeAgent: initialAgent,
      runMode,
      runModeLabel: activeRunModeLabel,
      agentStatuses: {
        transcriber:
          selectedAudioIds.length === 0
            ? 'skipped'
            : runTranscriber
              ? 'active'
              : 'delegated',
        clipExtractor:
          selectedVisualIds.length === 0
            ? 'skipped'
            : !runClipExtractor
              ? 'delegated'
              : runTranscriber
                ? 'waiting'
                : 'active',
        designer: !designerEnabled
          ? 'delegated'
          : !runTranscriber && !runClipExtractor
            ? 'active'
            : 'waiting',
        qaInspector: qaInspectorEnabled ? 'waiting' : 'delegated',
        copywriter: copywriterEnabled ? 'waiting' : 'delegated',
        director:
          !runTranscriber && !runClipExtractor && !designerEnabled
            ? 'active'
            : 'waiting',
      },
      agentNotes: initAgentNotes,
      handoffNotes: initHandoffNotes,
      message: runTranscriber
        ? 'Ses Çözümleyici başlatılıyor...'
        : runClipExtractor
          ? 'Kesit & İçerik Etiketleyici başlatılıyor...'
          : designerEnabled
            ? 'Kurgu Tasarımcısı başlatılıyor...'
            : 'Ana Kurgu Yönetmeni başlatılıyor...',
      percent: 4,
    });

    let lastProgressSnapshot: DirectorProgressUpdate | null = null;

    try {
      const effectiveGroqFallback =
        resolveAgentCredential('transcriber', agentConfigs, false, undefined, apiPool)?.apiKey || '';
      const effectiveGeminiFallback =
        apiPool.find((e) => e.enabled && e.provider === 'gemini')?.apiKey || '';

      const youtubePrepOpt: YouTubePrepOptions | undefined = ytPrepEnabled
        ? {
            enabled: true,
            ultraAutomation: ytUltraAutomation,
            visibility: ytVisibility,
            scheduledLocalIso: ytScheduledLocalIso,
          }
        : undefined;

      const wizardConfig: AIWizardConfig = {
        format: targetFormat,
        outputLanguage,
        targetDurationSec,
        videoStyle,
        runMode,
        prompt: prompt.trim(),
        bgMusicMediaId: bgMusicMediaId || undefined,
        bgMusicAutoDuck,
        sfxEnabled,
        subtitlesEnabled,
        endScreenSafeZoneEnabled: targetFormat === '16:9' ? endScreenSafeZoneEnabled : false,
        customEndScreenBridgeText:
          targetFormat === '16:9' && customEndScreenBridgeText.trim()
            ? customEndScreenBridgeText.trim()
            : undefined,
        keepCurrentTheme,
        activeAgents: {
          transcriber: isAgentEnabled('transcriber', agentConfigs),
          clipExtractor: isAgentEnabled('clipExtractor', agentConfigs),
          designer: isAgentEnabled('designer', agentConfigs),
          qaInspector: isAgentEnabled('qaInspector', agentConfigs),
          copywriter: isAgentEnabled('copywriter', agentConfigs),
          director: true,
        },
        youtubePrep: youtubePrepOpt,
        voiceoverSource: selectedAudioIds.length > 0 ? 'user' : 'none',
        autoFetchMissingStockMedia,
        includeStockAttribution,
        autoCleanupTempStock,
        skipVision,
      };

      const result = await runAIDirectorPipeline(mediaItems, {
        prompt,
        videoStyle,
        runMode,
        format: wizardConfig.format,
        outputLanguage: wizardConfig.outputLanguage,
        targetDurationSec: wizardConfig.targetDurationSec,
        bgMusicAutoDuck: wizardConfig.bgMusicAutoDuck,
        sfxEnabled: wizardConfig.sfxEnabled,
        subtitlesEnabled: wizardConfig.subtitlesEnabled,
        endScreenSafeZoneEnabled: wizardConfig.endScreenSafeZoneEnabled,
        customEndScreenBridgeText: wizardConfig.customEndScreenBridgeText,
        autoFetchMissingStockMedia: wizardConfig.autoFetchMissingStockMedia,
        wizardConfig,
        primaryProvider: agentConfigs.director.provider,
        allowFallback,
        skipVision,
        groqApiKey: effectiveGroqFallback,
        geminiApiKey: effectiveGeminiFallback,
        pexelsApiKey,
        pixabayApiKey,
        agentConfigs,
        apiPool,
        selectedAudioIds,
        selectedVisualIds,
        bgMusicMediaId: bgMusicMediaId || undefined,
        mediaNotes,
        existingSubtitles,
        cachedTranscripts: transcriptCacheRef.current,
        audioBuffersReadyCallback: onNotifyBuffersReady,
        signal: controller.signal,
        onRegisterFinishEarly: (trigger) => {
          finishEarlyFnRef.current = trigger;
        },
        onProgress: (upd) => {
          lastProgressSnapshot = upd;
          setPhase(upd.phase);
          setProgress(upd);
          setDisplayPercent((prev) => Math.max(prev, upd.percent));
          if (upd.elapsedSec !== undefined) {
            setElapsedSec((prev) => Math.max(prev, upd.elapsedSec!));
          }
        },
      });

      if (controller.signal.aborted) return;

      setPhase('ready');
      setCacheStats(getAnalysisCacheStats());
      setDailyUsage(loadDailyUsage());
      setDisplayPercent(100);
      setProgress({
        phase: 'ready',
        activeAgent: 'director',
        runMode: lastProgressSnapshot?.runMode ?? runMode,
        runModeLabel: lastProgressSnapshot?.runModeLabel ?? activeRunModeLabel,
        activePoolHealthyCount: lastProgressSnapshot?.activePoolHealthyCount,
        activePoolTotalCount: lastProgressSnapshot?.activePoolTotalCount,
        activePoolProviderLabel: lastProgressSnapshot?.activePoolProviderLabel,
        disabledPoolKeys: lastProgressSnapshot?.disabledPoolKeys,
        localWorkNote: lastProgressSnapshot?.localWorkNote,
        aiSupportNote: lastProgressSnapshot?.aiSupportNote,
        agentStatuses: lastProgressSnapshot?.agentStatuses,
        agentNotes: lastProgressSnapshot?.agentNotes,
        handoffNotes: result.handoffNotes ?? lastProgressSnapshot?.handoffNotes,
        message: 'Hazır — Proje Tamamlandı',
        detail: `${result.stats.sceneCount} sahne oluşturuldu, düzenlenebilir stüdyo açılıyor...`,
        percent: 100,
      });

      // Brief 100% completion effect, then save and open directly editable in Studio (NO auto-export)
      window.setTimeout(() => {
        if (controller.signal.aborted) return;
        onApplyPlan(result, {
          applyPalette: !keepCurrentTheme && Boolean(result.recommendedPaletteId),
          prompt: prompt.trim(),
          youtubePrep: youtubePrepOpt,
          wizardConfig,
        });
        setPhase('idle');
        setProgress(null);
        setDisplayPercent(0);
        setFinishEarlyTriggered(false);
        onClose();
      }, 680);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'AI kurgu oluşturulurken beklenmeyen bir hata oluştu.';
      if (msg === 'İşlem iptal edildi.') {
        setPhase('idle');
        setProgress(null);
        setDisplayPercent(0);
        setFinishEarlyTriggered(false);
      } else {
        setErrorMessage(msg);
        setPhase('error');
      }
    } finally {
      finishEarlyFnRef.current = null;
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  const handleFinishWithBestPlan = () => {
    if (!finishEarlyFnRef.current || finishEarlyTriggered) return;
    setFinishEarlyTriggered(true);
    finishEarlyFnRef.current();
  };

  const handleCancel = () => {
    finishEarlyFnRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
  };

  const handleCloseSafe = () => {
    if (isBusy) {
      handleCancel();
    }
    onClose();
  };

  const renderMediaRow = (item: MediaItem, orderIdx?: number) => {
    const selected = !excludedMediaIds.has(item.id);
    const meta = mediaNotes[item.id];
    const ext = getExtBadge(item.name);
    const sizeText = formatFileSize(item.size);
    const durText = item.duration && item.duration > 0 ? formatTime(item.duration) : item.kind === 'image' ? 'Görsel' : '';
    const ratioText = formatAspectRatio(item.width, item.height);
    const dimText =
      item.width && item.height
        ? `${item.width}×${item.height}${ratioText ? ` (${ratioText})` : ''}`
        : '';

    return (
      <div
        key={item.id}
        className={`rounded-2xl border p-3 transition-colors ${
          selected
            ? 'bg-[#11131A] border-white/[0.08]'
            : 'bg-[#090A0F] border-white/[0.04] opacity-60'
        }`}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => handleToggleMedia(item.id)}
            aria-label={selected ? 'Kurgudan çıkar' : 'Kurguya ekle'}
            className={`mt-1 w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              selected
                ? 'bg-[#06B6D4] border-[#06B6D4] text-[#051014]'
                : 'bg-[#08090B] border-white/[0.2] text-transparent hover:border-white/[0.4]'
            }`}
          >
            <Check className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setPreviewMediaId(item.id)}
            title={item.kind === 'audio' ? 'Sesi Dinle ve İsimlendir' : 'Önizle ve İsimlendir'}
            aria-label={item.kind === 'audio' ? 'Sesi Dinle' : 'Medyayı Önizle'}
            className="group relative w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-[#08090B] border border-[#1E222B] hover:border-[#06B6D4]/60 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            {item.kind === 'audio' ? (
              <div className="flex flex-col items-center justify-center gap-0.5 text-[#10B981]">
                <Music className="w-5 h-5" />
                <span className="text-[10px] font-semibold text-[#94A3B8] group-hover:text-white">
                  Dinle
                </span>
              </div>
            ) : item.kind === 'video' ? (
              <>
                <VideoPosterThumbnail
                  item={item}
                  alt={meta?.displayName || item.name}
                />
                <span className="absolute inset-0 bg-black/25 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                  <span className="w-7 h-7 rounded-full bg-black/75 border border-white/25 flex items-center justify-center text-white">
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  </span>
                </span>
              </>
            ) : (
              <>
                <img
                  src={item.url}
                  alt={meta?.displayName || item.name}
                  className="w-full h-full object-cover"
                />
                <span className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
                  <Eye className="w-4 h-4 text-white drop-shadow" />
                </span>
              </>
            )}
          </button>

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {orderIdx !== undefined && selected && (
                <span className="px-2 py-0.5 rounded-md bg-[#06B6D4]/20 text-[#67E8F9] text-[10px] font-mono font-semibold tabular-nums shrink-0">
                  #{orderIdx + 1}
                </span>
              )}
              <input
                type="text"
                value={meta?.displayName ?? item.name}
                onChange={(e) => handleUpdateNote(item.id, { displayName: e.target.value })}
                aria-label="Dosya görünen adı"
                placeholder={item.name}
                className="flex-1 min-w-0 min-h-[38px] bg-[#08090B] border border-[#1E222B] focus:border-[#06B6D4] rounded-lg px-3 py-1.5 text-xs font-medium text-[#F2F4F7] outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => setPreviewMediaId(item.id)}
                title={item.kind === 'audio' ? 'Sesi Dinle ve Düzenle' : 'Büyüt ve İncele'}
                aria-label={item.kind === 'audio' ? 'Sesi Dinle' : 'Görseli / Videoyu Aç'}
                className="min-h-[38px] px-3 rounded-lg inline-flex items-center gap-1.5 bg-[#08090B] border border-[#1E222B] hover:border-[#06B6D4]/50 text-xs font-semibold text-[#67E8F9] hover:text-white transition-colors shrink-0 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{item.kind === 'audio' ? 'Dinle' : 'Bak'}</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteMedia(item.id)}
                title="Dosyayı Sil"
                aria-label="Dosyayı Sil"
                className="w-9 h-9 rounded-lg inline-flex items-center justify-center bg-[#08090B] border border-[#1A1D24] text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#EF4444]/12 hover:border-[#EF4444]/30 transition-colors shrink-0 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono text-[#8A92A2]">
                {ext && (
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[#CBD5E1]">
                    .{ext}
                  </span>
                )}
                <span>
                  {item.kind === 'audio' ? 'Ses' : item.kind === 'video' ? 'Video' : 'Görsel'}
                </span>
                {dimText && <span className="tabular-nums">· {dimText}</span>}
                {durText && <span className="tabular-nums">· {durText}</span>}
                {item.kind === 'video' && (item.duration ?? 0) > 3600 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#F59E0B]/15 text-[#FBBF24]">
                    İlk 60 dk incelenir
                  </span>
                )}
                {sizeText && <span className="tabular-nums">· {sizeText}</span>}
              </div>

              {item.kind === 'audio' && (
                <button
                  type="button"
                  onClick={() =>
                    setBgMusicMediaId((prev) => (prev === item.id ? '' : item.id))
                  }
                  className={`min-h-[34px] px-3 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                    bgMusicMediaId === item.id
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/50 text-[#FCD34D]'
                      : 'bg-[#08090B] border-[#1E222B] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {bgMusicMediaId === item.id ? 'Arka Plan Müziği ✓' : 'Müzik Olarak Ayarla'}
                </button>
              )}
            </div>

            <input
              type="text"
              value={meta?.note ?? ''}
              onChange={(e) => handleUpdateNote(item.id, { note: e.target.value })}
              placeholder={
                item.kind === 'audio'
                  ? 'Kısa not (ör. giriş konuşması, hata anı...)'
                  : item.kind === 'video'
                    ? 'Kısa not (ör. oynanis.mp4 — en komik patlama anı)'
                    : 'Kısa not (ör. anamenu.png — 2D çizim)'
              }
              className="w-full min-h-[38px] bg-[#08090B] border border-[#1E222B] focus:border-[#06B6D4] rounded-lg px-3 py-1.5 text-xs text-[#CBD5E1] placeholder:text-[#64748B] outline-none transition-colors"
            />
          </div>
        </div>
      </div>
    );
  };

  const isFullscreenProgress = view === 'studio' && isBusy;

  return (
    <div
      className="fixed inset-0 z-50 w-screen h-[100dvh] bg-[#090A0F] flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-director-title"
    >
      <div className="flex flex-col w-full h-full overflow-hidden bg-[#090A0F]">
        {/* Hidden multi-file uploader */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="audio/*,image/*,video/*,.mp3,.wav,.m4a,.ogg,.png,.jpg,.jpeg,.webp,.mp4,.webm"
          className="hidden"
          onChange={handleFileChange}
        />

        {/* Single-Row Fullscreen Studio Header */}
        <header className="h-14 shrink-0 px-3 sm:px-6 border-b border-white/[0.07] bg-[#090A0F] flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Back to Home + AI Yönetmen */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
            <button
              type="button"
              onClick={handleCloseSafe}
              aria-label="Ana Ekran"
              className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-xl bg-[#11131A] hover:bg-[#171A24] border border-white/[0.07] active:scale-[0.98] text-xs font-medium text-[#CBD5E1] hover:text-white transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Ana Ekran</span>
            </button>
            <h2
              id="ai-director-title"
              className="font-display text-sm sm:text-[15px] font-bold tracking-tight text-[#F2F4F7] whitespace-nowrap truncate"
            >
              AI Yönetmen
            </h2>
          </div>

          {/* Center: Soft Segmented Control (3 Clean Tabs) */}
          {!isBusy && (
            <nav
              aria-label="AI Yönetmen Sekmeleri"
              className="flex items-center gap-1 p-1 rounded-xl bg-[#11131A] border border-white/[0.07] min-w-0"
            >
              <button
                type="button"
                onClick={() => setView('studio')}
                className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3.5 rounded-lg text-xs font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                  view === 'studio'
                    ? 'bg-[#171A24] text-[#F2F4F7] shadow-sm'
                    : 'text-[#8A92A2] hover:text-[#E5E7EB]'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
                <span>Sihirbaz</span>
              </button>
              <button
                type="button"
                onClick={() => setView('plan_json')}
                className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3.5 rounded-lg text-xs font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                  view === 'plan_json'
                    ? 'bg-[#171A24] text-[#F2F4F7] shadow-sm'
                    : 'text-[#8A92A2] hover:text-[#E5E7EB]'
                }`}
              >
                <FileJson className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
                <span>Plan JSON</span>
              </button>
              <button
                type="button"
                onClick={() => setView('settings')}
                className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 sm:px-3.5 rounded-lg text-xs font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                  view === 'settings'
                    ? 'bg-[#171A24] text-[#F2F4F7] shadow-sm'
                    : 'text-[#8A92A2] hover:text-[#E5E7EB]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">API &amp; Ajanlar</span>
                <span className="sm:hidden">API</span>
              </button>
            </nav>
          )}

          {/* Right: Compact Ready Badge */}
          <div className="hidden md:flex items-center justify-end shrink-0">
            <span className="px-2.5 py-1 rounded-lg bg-[#11131A] border border-white/[0.07] text-[11px] font-mono tabular-nums text-[#98A0AF] whitespace-nowrap">
              {activeAgentCount}/6 hazır
            </span>
          </div>
        </header>

        {/* Body */}
        <div
          className={
            isFullscreenProgress || (view === 'studio' && phase === 'idle')
              ? 'flex-1 min-h-0 overflow-hidden bg-[#090A0F]'
              : 'flex-1 min-h-0 overflow-y-auto bg-[#090A0F] p-4 sm:p-6 lg:p-8'
          }
        >
          {/* === EXACT PLAN JSON v1 VIEW === */}
          {view === 'plan_json' && (
            <div className="max-w-6xl mx-auto">
            <PlanJsonPanel
              mediaItems={mediaItems}
              currentFormat={targetFormat}
              currentOutputLanguage={outputLanguage}
              currentScenes={currentScenes ?? []}
              currentSettings={currentSettings}
              currentSubtitles={existingSubtitles ?? []}
              currentSubtitleStyle={currentSubtitleStyle}
              currentSpeechClips={currentSpeechClips}
              currentProjectTitle={currentProjectTitle}
              autoFetchMissingStockMedia={autoFetchMissingStockMedia}
              pexelsApiKey={pexelsApiKey}
              pixabayApiKey={pixabayApiKey}
              geminiApiKey={
                transcriberCred?.provider === 'gemini' ? transcriberCred.apiKey : undefined
              }
              onApplyExternalPlan={onApplyExternalPlan}
              onRestoreExternalPlanBackup={onRestoreExternalPlanBackup}
            />
            </div>
          )}

          {/* === CENTRALIZED API POOL + YOUTUBE SETTINGS VIEW === */}
          {view === 'settings' && (
            <div className="max-w-5xl mx-auto space-y-4">
              {/* Settings Sub-tabs: AI Pool vs YouTube vs Export Test */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-[#11131A] border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setSettingsTab('pool')}
                  className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 rounded-xl text-xs font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                    settingsTab === 'pool'
                      ? 'bg-[#171A24] text-[#F2F4F7]'
                      : 'text-[#8A92A2] hover:text-[#E5E7EB]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
                  <span className="truncate">API &amp; Ajanlar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab('youtube')}
                  className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 rounded-xl text-xs font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                    settingsTab === 'youtube'
                      ? 'bg-[#171A24] text-[#F2F4F7]'
                      : 'text-[#8A92A2] hover:text-[#E5E7EB]'
                  }`}
                >
                  <Tv className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                  <span>YouTube</span>
                  {ytAuthStatus?.connected && !ytAuthStatus.reauthRequired && (
                    <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[#22C55E]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab('export_test')}
                  className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 rounded-xl text-xs font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                    settingsTab === 'export_test'
                      ? 'bg-[#171A24] text-[#F2F4F7]'
                      : 'text-[#8A92A2] hover:text-[#E5E7EB]'
                  }`}
                >
                  <Gauge className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
                  <span>Export Testi</span>
                </button>
              </div>

              {settingsTab === 'export_test' ? (
                <ExportTestPanel />
              ) : settingsTab === 'youtube' ? (
                <YouTubeSettingsSection
                  onStatusChange={setYtAuthStatus}
                  onUltraAutomationChange={setYtUltraAutomation}
                />
              ) : (
                <>
              {/* Security & Quota Tip Banner */}
              <div className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-[#4ADE80] shrink-0 mt-0.5" />
                <div className="text-xs text-[#CBD5E1] leading-relaxed space-y-0.5">
                  <p>
                    Tüm API anahtarları <strong className="text-[#F2F4F7]">yalnızca bu cihazda yerel saklanır</strong>, maskeli gösterilir ve APK&apos;ya gömülmez.
                  </p>
                  <p className="text-[11px] text-[#8A92A2]">
                    Gerçek ek kota için farklı proje veya hesaplardan anahtar ekleyin.
                  </p>
                </div>
              </div>

              {settingsSavedMsg && (
                <div className="rounded-2xl bg-[#22D3EE]/10 border border-[#22D3EE]/30 px-4 py-3 text-xs font-medium text-[#A5F3FC] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#22D3EE] shrink-0" />
                  <span>{settingsSavedMsg}</span>
                </div>
              )}

              {/* Pool Summary & Add New Key Card */}
              <div className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#F2F4F7]">
                      Merkezi API Havuzu
                    </h3>
                    <p className="text-xs text-[#8A92A2] mt-0.5">
                      Ses Çözümleyici yalnızca Groq, diğer aşamalar Gemini ve uyumlu yedekleri otomatik paylaşır.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums shrink-0">
                    <span className="px-2.5 py-1 rounded-lg bg-[#06B6D4]/15 border border-[#06B6D4]/30 text-[#67E8F9]">
                      Gemini: {enabledGeminiCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-[#10B981]/15 border border-[#10B981]/30 text-[#6EE7B7]">
                      Groq: {enabledGroqCount}
                    </span>
                  </div>
                </div>

                {/* Add Key Form */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <input
                    type="text"
                    value={newPoolLabel}
                    onChange={(e) => setNewPoolLabel(e.target.value)}
                    placeholder="Etiket (ör. Hesap 1, Proje 2)"
                    maxLength={32}
                    className="sm:col-span-3 min-h-[42px] bg-[#08090B] border border-[#1E222B] focus:border-[#06B6D4] rounded-xl px-3 py-2 text-xs text-[#F2F4F7] placeholder:text-[#64748B] outline-none transition-colors"
                  />

                  <div className="sm:col-span-3">
                    <StudioSelect
                      title="API Sağlayıcı"
                      subtitle="Anahtar türünü otomatik algıla veya elle seç"
                      value={newPoolProvider}
                      onChange={(val) =>
                        setNewPoolProvider(val as DirectorProvider | 'auto')
                      }
                      options={[
                        {
                          value: 'auto',
                          label: detectedNewProvider
                            ? `Otomatik (${detectedNewProvider === 'gemini' ? 'Gemini' : 'Groq'})`
                            : 'Otomatik Algıla',
                          description: 'AIza... (Gemini) veya gsk_... (Groq)',
                        },
                        {
                          value: 'gemini',
                          label: 'Gemini',
                          description: 'Görsel etiketleme, kurgu planı ve denetim',
                        },
                        {
                          value: 'groq',
                          label: 'Groq',
                          description: 'Whisper altyazı ve hızlı metin yedekleri',
                        },
                      ]}
                    />
                  </div>

                  <div className="sm:col-span-6 relative flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <input
                        type={revealNewPoolKey ? 'text' : 'password'}
                        value={newPoolKey}
                        onChange={(e) => {
                          setNewPoolKey(e.target.value);
                          if (poolFormError) setPoolFormError('');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddPoolKey();
                          }
                        }}
                        placeholder="AIza... veya gsk_..."
                        autoComplete="off"
                        className="w-full min-h-[42px] bg-[#08090B] border border-[#1E222B] focus:border-[#06B6D4] rounded-xl px-3 py-2 pr-10 text-xs font-mono text-[#F2F4F7] placeholder:text-[#64748B] outline-none transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setRevealNewPoolKey((v) => !v)}
                        aria-label={revealNewPoolKey ? 'Anahtarı gizle' : 'Anahtarı göster'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-[#8A92A2] hover:text-white cursor-pointer"
                      >
                        {revealNewPoolKey ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddPoolKey}
                      className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-semibold shrink-0 cursor-pointer transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Ekle</span>
                    </button>
                  </div>
                </div>

                {poolFormError && (
                  <p className="text-xs text-[#FCA5A5] flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{poolFormError}</span>
                  </p>
                )}

                {apiPool.some((e) => e.enabled && e.provider === 'groq' && e.lastTestStatus === 'invalid') && (
                  <div className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 px-3.5 py-2.5 text-xs text-[#FCA5A5] flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F87171]" />
                    <span>
                      Bozuk veya yetkisiz bir Groq anahtarı algılandı. Diğer sağlıklı anahtarlar öncelikli kullanıldığı için akış yavaşlamaz; hatalı anahtarı yenileyebilir veya kapatabilirsiniz.
                    </span>
                  </div>
                )}

                {/* Pool Keys List */}
                <div className="space-y-2.5 pt-1">
                  {apiPool.length === 0 ? (
                    <div className="rounded-xl bg-[#08090B] border border-dashed border-[#2A2F3B] px-4 py-6 text-center text-xs text-[#8A92A2]">
                      Havuzda henüz API anahtarı yok. Ücretsiz Gemini veya Groq anahtarınızı yukarıdan ekleyin.
                    </div>
                  ) : (
                    apiPool.map((entry) => {
                      const isTesting = Boolean(testingPoolKeyIds[entry.id]);
                      const healthMeta = !entry.enabled
                        ? { label: 'Pasif', cls: 'bg-white/[0.06] text-[#94A3B8] border-[#252A34]' }
                        : isTesting
                          ? { label: 'Çalışıyor...', cls: 'bg-[#06B6D4]/15 text-[#67E8F9] border-[#06B6D4]/35' }
                          : entry.lastTestStatus === 'invalid'
                            ? { label: 'Hatalı', cls: 'bg-[#EF4444]/15 text-[#FCA5A5] border-[#EF4444]/35' }
                            : entry.lastTestStatus === 'limited'
                              ? { label: 'Limitte', cls: 'bg-[#F59E0B]/15 text-[#FDE68A] border-[#F59E0B]/35' }
                              : { label: 'Hazır', cls: 'bg-[#22C55E]/15 text-[#4ADE80] border-[#22C55E]/30' };

                      return (
                        <div
                          key={entry.id}
                          className={`rounded-xl border p-3.5 transition-colors space-y-2.5 ${
                            entry.enabled
                              ? 'bg-[#0D0F13] border-[#1E222B]'
                              : 'bg-[#08090B] border-white/[0.04] opacity-65'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2.5">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="text-xs sm:text-sm font-semibold text-[#F2F4F7] truncate max-w-[180px]">
                                {entry.label}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide ${
                                  entry.provider === 'gemini'
                                    ? 'bg-[#06B6D4]/18 text-[#67E8F9]'
                                    : 'bg-[#10B981]/18 text-[#6EE7B7]'
                                }`}
                              >
                                {entry.provider === 'gemini' ? 'Gemini' : 'Groq'}
                              </span>
                              <span className="text-[11px] font-mono text-[#8A92A2]">
                                {maskApiKey(entry.apiKey)}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${healthMeta.cls}`}
                              >
                                {healthMeta.label}
                              </span>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={isTesting}
                                onClick={() => handleTestPoolKey(entry)}
                                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-[#13161C] border border-[#1E222B] hover:border-[#06B6D4]/50 text-xs font-semibold text-[#CBD5E1] cursor-pointer disabled:opacity-50 transition-colors"
                              >
                                {isTesting ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3.5 h-3.5" />
                                )}
                                <span>Test Et</span>
                              </button>

                              <button
                                type="button"
                                role="switch"
                                aria-checked={entry.enabled}
                                aria-label={`${entry.label} ${entry.enabled ? 'pasif yap' : 'etkinleştir'}`}
                                onClick={() => handleTogglePoolKey(entry.id)}
                                className={`relative w-11 h-6 rounded-full border transition-colors cursor-pointer shrink-0 ${
                                  entry.enabled
                                    ? 'bg-[#06B6D4] border-[#22D3EE]/60'
                                    : 'bg-[#08090B] border-[#3A4252]'
                                }`}
                              >
                                <span
                                  className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                                    entry.enabled ? 'left-[21px]' : 'left-0.5'
                                  }`}
                                />
                              </button>

                              <button
                                type="button"
                                onClick={() => handleRemovePoolKey(entry.id)}
                                aria-label={`${entry.label} sil`}
                                className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-[#1E222B] bg-[#13161C] text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#EF4444]/12 hover:border-[#EF4444]/30 cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-[#1A1D24]">
                            <div className="flex items-center gap-2 text-[#8A92A2] min-w-[210px] max-w-xs flex-1">
                              <span className="shrink-0">Kullanım:</span>
                              <div className="flex-1 min-w-0">
                                <StudioSelect
                                  title={`${entry.label} Ajan Ataması`}
                                  subtitle="Anahtarın havuzda hangi görevde öncelikli kullanılacağını seçin"
                                  value={entry.pinnedAgentId || ''}
                                  onChange={(val) =>
                                    handleChangePoolKeyPin(
                                      entry.id,
                                      (val || undefined) as AgentId | undefined
                                    )
                                  }
                                  options={[
                                    {
                                      value: '',
                                      label: 'Otomatik Havuz (Önerilen)',
                                      description: 'Sağlıklı tüm anahtarlar aşamalara ortak dağıtılır',
                                    },
                                    ...AGENT_DEFINITIONS.filter(
                                      (def) =>
                                        def.id !== 'transcriber' || entry.provider === 'groq'
                                    ).map((def) => ({
                                      value: def.id,
                                      label: `Sabit Öncelik: ${def.shortName}`,
                                      description: def.roleDesc,
                                    })),
                                  ]}
                                />
                              </div>
                            </div>
                            {entry.lastTestMessage && (
                              <span
                                className={`text-[11px] ${
                                  entry.lastTestStatus === 'invalid'
                                    ? 'text-[#FCA5A5]'
                                    : entry.lastTestStatus === 'limited'
                                      ? 'text-[#FDE68A]'
                                      : 'text-[#6EE7B7]'
                                }`}
                              >
                                {entry.lastTestMessage}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Daily Usage / Free-Tier Quota Indicator & Local Analysis Cache Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {(() => {
                  const totalTodayTokens = dailyUsage.inputTokens + dailyUsage.outputTokens;
                  const quotaLevel = getQuotaStatusLevel(dailyUsage);
                  const badgeCls =
                    quotaLevel === 'high'
                      ? 'bg-[#EF4444]/15 text-[#FCA5A5] border-[#EF4444]/35'
                      : quotaLevel === 'approaching'
                        ? 'bg-[#F59E0B]/15 text-[#FDE68A] border-[#F59E0B]/35'
                        : 'bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/30';
                  const badgeLabel =
                    quotaLevel === 'high'
                      ? 'Yoğun kullanım'
                      : quotaLevel === 'approaching'
                        ? 'Limite yaklaşıyor'
                        : 'Rahat seviye';
                  return (
                    <div className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Gauge className="w-4 h-4 text-[#22D3EE] shrink-0" />
                          <h3 className="font-display text-sm font-bold text-[#F2F4F7] truncate">
                            Günlük Kullanım (Bugün)
                          </h3>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${badgeCls}`}
                        >
                          {badgeLabel}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded-lg bg-[#08090B] border border-[#1E222B] px-3 py-2">
                          <div className="text-[10px] text-[#8A92A2]">Toplam Token</div>
                          <div className="mt-0.5 font-mono font-bold tabular-nums text-[#F2F4F7]">
                            {dailyUsage.hasEstimatedTokens && totalTodayTokens > 0 ? '~' : ''}
                            {formatTokenCount(totalTodayTokens)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#08090B] border border-[#1E222B] px-3 py-2">
                          <div className="text-[10px] text-[#8A92A2]">Groq Ses Süresi</div>
                          <div className="mt-0.5 font-mono font-bold tabular-nums text-[#F2F4F7]">
                            {formatAudioDurationShort(dailyUsage.groqAudioSec)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#08090B] border border-[#1E222B] px-3 py-2">
                          <div className="text-[10px] text-[#8A92A2]">API İsteği</div>
                          <div className="mt-0.5 font-mono font-bold tabular-nums text-[#F2F4F7]">
                            {dailyUsage.requests}
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#08090B] border border-[#1E222B] px-3 py-2">
                          <div className="text-[10px] text-[#8A92A2]">Önbellek Tasarrufu</div>
                          <div className="mt-0.5 font-mono font-bold tabular-nums text-[#6EE7B7]">
                            {dailyUsage.cacheHits} kayıt
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#8A92A2] leading-snug">
                        Yalnızca bu cihazdaki günlük ücretsiz kota takibidir; ücretlendirme göstermez.
                      </p>
                    </div>
                  );
                })()}

                <div className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Database className="w-4 h-4 text-[#22D3EE] shrink-0" />
                        <h3 className="font-display text-sm font-bold text-[#F2F4F7] truncate">
                          Analiz Önbelleği
                        </h3>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-[#94A3B8] shrink-0">
                        {formatCacheBytes(cacheStats.approxBytes)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#A1A8B6] leading-relaxed">
                      Daha önce çıkarılan sahne sınırları, ses enerjisi, Groq altyazıları ve Vision etiketleri bu cihazda saklanır; tekrar denemelerde boşa kota harcanmaz.
                    </p>
                    <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] font-mono tabular-nums text-[#CBD5E1]">
                      <span>{cacheStats.entryCount} toplam kayıt</span>
                      <span className="text-[#4B5563]">·</span>
                      <span>{cacheStats.transcriptCount} transkript</span>
                      <span className="text-[#4B5563]">·</span>
                      <span>{cacheStats.videoCount + cacheStats.imageCount} medya</span>
                      <span className="text-[#4B5563]">·</span>
                      <span>{cacheStats.visionCount} Vision</span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={cacheStats.entryCount === 0}
                      onClick={handleClearAnalysisCache}
                      className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-[#0D0F13] hover:bg-[#EF4444]/12 border border-[#252A34] hover:border-[#EF4444]/40 text-xs font-semibold text-[#E5E7EB] hover:text-[#FCA5A5] disabled:opacity-45 disabled:hover:bg-[#0D0F13] disabled:hover:border-[#252A34] disabled:hover:text-[#E5E7EB] cursor-pointer disabled:cursor-not-allowed transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Analiz Önbelleğini Temizle</span>
                    </button>
                    {cacheClearedMsg && (
                      <p className="text-[11px] text-[#6EE7B7] text-center">{cacheClearedMsg}</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Compact 6-Agent Role Controls (Switches & Preferred Provider) */}
              <div className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 sm:p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#F2F4F7]">
                    6 Ajan Görev &amp; Sağlayıcı Ayarları
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-[#8A92A2]">
                    {activeAgentCount}/6 aktif
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {AGENT_DEFINITIONS.map((def) => {
                    const draft = agentDraftConfigs[def.id];
                    const isRequired = Boolean(def.required);
                    const isEnabled = isRequired ? true : draft?.enabled !== false;
                    const badge = getAgentKeyBadgeInfo(
                      def.id,
                      agentDraftConfigs,
                      allowFallback,
                      apiPool
                    );
                    const canSwitchProvider = def.supportedProviders.length > 1;

                    return (
                      <div
                        key={def.id}
                        className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                          isEnabled
                            ? 'bg-[#0D0F13] border-[#1E222B]'
                            : 'bg-[#08090B] border-white/[0.04] opacity-70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className={`w-6 h-6 rounded-lg border text-[11px] font-bold font-mono flex items-center justify-center shrink-0 mt-0.5 ${
                                isEnabled
                                  ? 'bg-[#06B6D4]/18 border-[#06B6D4]/35 text-[#67E8F9]'
                                  : 'bg-white/[0.04] border-[#1E222B] text-[#64748B]'
                              }`}
                            >
                              {def.order}
                            </span>
                            <div className="min-w-0">
                              <h4 className="text-xs sm:text-sm font-semibold text-[#F2F4F7] truncate">
                                {def.shortName}
                              </h4>
                              <p className="text-[11px] text-[#8A92A2] leading-snug line-clamp-2 mt-0.5">
                                {def.roleDesc}
                              </p>
                            </div>
                          </div>

                          {isRequired ? (
                            <span
                              title="Ana Kurgu Yönetmeni zorunludur ve kapatılamaz"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#22C55E]/12 border border-[#22C55E]/30 text-[10px] font-semibold text-[#4ADE80] shrink-0"
                            >
                              <Lock className="w-3 h-3" />
                              <span>Zorunlu</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isEnabled}
                              aria-label={`${def.name} ${isEnabled ? 'kapat' : 'aç'}`}
                              onClick={() =>
                                handleUpdateAgentDraft(def.id, { enabled: !isEnabled })
                              }
                              className={`relative w-11 h-6 rounded-full border transition-colors cursor-pointer shrink-0 ${
                                isEnabled
                                  ? 'bg-[#06B6D4] border-[#22D3EE]/60'
                                  : 'bg-[#08090B] border-[#3A4252]'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                                  isEnabled ? 'left-[21px]' : 'left-0.5'
                                }`}
                              />
                            </button>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {canSwitchProvider ? (
                            <div className="flex items-center p-0.5 rounded-lg bg-[#08090B] border border-[#1E222B] shrink-0">
                              {def.supportedProviders.map((prov) => {
                                const active = draft.provider === prov;
                                return (
                                  <button
                                    key={prov}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateAgentDraft(def.id, { provider: prov })
                                    }
                                    className={`min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                                      active
                                        ? 'bg-[#1B1F27] text-[#F2F4F7]'
                                        : 'text-[#8A92A2] hover:text-[#CBD5E1]'
                                    }`}
                                  >
                                    {prov === 'gemini' ? 'Gemini' : 'Groq'}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="px-2.5 py-1 rounded-lg bg-[#08090B] border border-[#1E222B] text-[11px] font-semibold text-[#6EE7B7] shrink-0">
                              Groq Whisper
                            </span>
                          )}

                          <span
                            className={`text-[10px] font-mono px-2 py-0.5 rounded-md shrink-0 ${
                              badge.status === 'own'
                                ? 'bg-[#22C55E]/15 text-[#4ADE80]'
                                : badge.status === 'fallback'
                                  ? 'bg-[#06B6D4]/15 text-[#67E8F9]'
                                  : badge.status === 'disabled'
                                    ? 'bg-[#F59E0B]/15 text-[#FBBF24]'
                                    : 'bg-white/[0.06] text-[#94A3B8]'
                            }`}
                          >
                            {badge.label}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={allowFallback}
                  onClick={() => setAllowFallback(!allowFallback)}
                  className="w-full rounded-xl bg-[#0D0F13] border border-[#1E222B] hover:border-[#343B4A] p-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                >
                  <span className="text-xs text-[#CBD5E1] leading-relaxed">
                    Tercih edilen sağlayıcıdaki tüm anahtarlar limite girerse veya hata verirse (Whisper hariç) havuzdaki diğer uyumlu sağlayıcının sağlıklı anahtarlarına otomatik geç
                  </span>
                  <span
                    aria-hidden="true"
                    className={`relative w-11 h-6 rounded-full border transition-colors shrink-0 ${
                      allowFallback
                        ? 'bg-[#06B6D4] border-[#22D3EE]/60'
                        : 'bg-[#08090B] border-[#3A4252]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${
                        allowFallback ? 'left-[21px]' : 'left-0.5'
                      }`}
                    />
                  </span>
                </button>
              </div>

              {/* Eksik Medya Stok Arama Anahtarları (Pexels / Pixabay — cihaz içi, gömülü anahtar yok) */}
              <div className="space-y-3 pt-4 border-t border-[#1E222B]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-[#34D399]" />
                    <h3 className="font-display text-sm font-bold text-[#F2F4F7]">
                      Eksik Medya Stok Arama
                    </h3>
                  </div>
                  {(pexelsApiKey || pixabayApiKey) && (
                    <button
                      type="button"
                      onClick={() => {
                        clearStockMediaKeys();
                        setPexelsApiKey('');
                        setPixabayApiKey('');
                        setSettingsSavedMsg('Stok medya anahtarları cihazdan temizlendi.');
                      }}
                      className="text-[11px] font-semibold text-[#FCA5A5] hover:text-[#F87171] cursor-pointer"
                    >
                      Temizle
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={autoFetchMissingStockMedia}
                  onClick={() => {
                    const next = !autoFetchMissingStockMedia;
                    setAutoFetchMissingStockMedia(next);
                    saveZeroModePrefs({ autoFetchMissingStockMedia: next });
                  }}
                  className="w-full rounded-xl bg-[#0D0F13] border border-[#1E222B] hover:border-[#343B4A] p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#F2F4F7]">
                      Eksik medyayı stoktan bul
                    </div>
                    <div className="text-[11px] text-[#98A0AF] leading-snug">
                      Açıkken yalnızca medyası eksik sahneler için filigransız (≤1080p) Pexels/Pixabay medyası aranır.
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`relative w-10 h-5.5 rounded-full border shrink-0 transition-colors ${
                      autoFetchMissingStockMedia
                        ? 'bg-[#10B981] border-[#34D399]/60'
                        : 'bg-[#08090B] border-[#3A4252]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                        autoFetchMissingStockMedia ? 'left-[19px]' : 'left-0.5'
                      }`}
                    />
                  </span>
                </button>

                <p className="text-[11px] text-[#98A0AF] leading-relaxed">
                  Ücretsiz ve filigransız stok video/fotoğraf için{' '}
                  <strong className="text-[#CBD5E1]">Pexels</strong> (birincil) ve{' '}
                  <strong className="text-[#CBD5E1]">Pixabay</strong> (yedek/çeşitlilik) anahtarlarınızı
                  yalnızca bu cihazda saklar; loglarda otomatik maskelenir.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="wero-pexels-key" className="text-xs font-semibold text-[#E2E8F0]">
                        Pexels API Anahtarı
                      </label>
                      <span className="text-[10px] font-mono text-[#64748B]">
                        {pexelsApiKey ? maskApiKey(pexelsApiKey) : 'Girilmedi'}
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        id="wero-pexels-key"
                        type={revealPexelsKey ? 'text' : 'password'}
                        value={pexelsApiKey}
                        onChange={(e) => setPexelsApiKey(e.target.value)}
                        placeholder="Pexels ücretsiz API anahtarı"
                        autoComplete="off"
                        className="w-full min-h-[38px] rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#10B981] outline-none px-3 pr-9 text-xs text-[#F2F4F7] placeholder:text-[#555D6D]"
                      />
                      <button
                        type="button"
                        aria-label={revealPexelsKey ? 'Anahtarı gizle' : 'Anahtarı göster'}
                        onClick={() => setRevealPexelsKey((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8A92A2] hover:text-white cursor-pointer"
                      >
                        {revealPexelsKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="wero-pixabay-key" className="text-xs font-semibold text-[#E2E8F0]">
                        Pixabay API Anahtarı
                      </label>
                      <span className="text-[10px] font-mono text-[#64748B]">
                        {pixabayApiKey ? maskApiKey(pixabayApiKey) : 'Girilmedi'}
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        id="wero-pixabay-key"
                        type={revealPixabayKey ? 'text' : 'password'}
                        value={pixabayApiKey}
                        onChange={(e) => setPixabayApiKey(e.target.value)}
                        placeholder="Pixabay ücretsiz API anahtarı"
                        autoComplete="off"
                        className="w-full min-h-[38px] rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#10B981] outline-none px-3 pr-9 text-xs text-[#F2F4F7] placeholder:text-[#555D6D]"
                      />
                      <button
                        type="button"
                        aria-label={revealPixabayKey ? 'Anahtarı gizle' : 'Anahtarı göster'}
                        onClick={() => setRevealPixabayKey((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8A92A2] hover:text-white cursor-pointer"
                      >
                        {revealPixabayKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeStockAttribution}
                    onClick={() => setIncludeStockAttribution((v) => !v)}
                    className="rounded-xl bg-[#0D0F13] border border-[#1E222B] hover:border-[#343B4A] p-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="text-[11px] text-[#CBD5E1] leading-snug">
                      YouTube açıklamasına stok kaynakçası ekle
                    </span>
                    <span
                      aria-hidden="true"
                      className={`relative w-10 h-5.5 rounded-full border shrink-0 transition-colors ${
                        includeStockAttribution
                          ? 'bg-[#10B981] border-[#34D399]/60'
                          : 'bg-[#08090B] border-[#3A4252]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                          includeStockAttribution ? 'left-[19px]' : 'left-0.5'
                        }`}
                      />
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoCleanupTempStock}
                    onClick={() => setAutoCleanupTempStock((v) => !v)}
                    className="rounded-xl bg-[#0D0F13] border border-[#1E222B] hover:border-[#343B4A] p-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="text-[11px] text-[#CBD5E1] leading-snug">
                      Geçici stok dosyalarını export sonrası temizle
                    </span>
                    <span
                      aria-hidden="true"
                      className={`relative w-10 h-5.5 rounded-full border shrink-0 transition-colors ${
                        autoCleanupTempStock
                          ? 'bg-[#10B981] border-[#34D399]/60'
                          : 'bg-[#08090B] border-[#3A4252]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                          autoCleanupTempStock ? 'left-[19px]' : 'left-0.5'
                        }`}
                      />
                    </span>
                  </button>
                </div>
              </div>
                </>
              )}
            </div>
          )}

          {/* === 6-AGENT FULL-SCREEN LIVE PROGRESS BOARD (0% -> 100%) === */}
          {view === 'studio' && isBusy && (
            <AgentOrchestrationScreen
              phase={phase}
              progress={progress}
              displayPercent={displayPercent}
              elapsedSec={elapsedSec}
              runMode={runMode}
              agentConfigs={agentConfigs}
              apiPool={apiPool}
              allowFallback={allowFallback}
              selectedAudioCount={selectedAudioIds.length}
              selectedVisualCount={selectedVisualIds.length}
            />
          )}

          {/* === ERROR VIEW === */}
          {view === 'studio' && phase === 'error' && (
            <div className="py-4 space-y-4">
              <div className="rounded-2xl bg-[#11131A] border border-[#F87171]/30 p-5 flex items-start gap-3.5">
                <span className="w-10 h-10 rounded-xl bg-[#F87171]/15 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5 text-[#FCA5A5]" />
                </span>
                <div className="space-y-1.5 min-w-0">
                  <h3 className="font-display text-sm font-bold text-[#F2F4F7]">Kurgu Oluşturulamadı</h3>
                  <p className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed">
                    {errorMessage}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setView('settings')}
                  className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#13161C] border border-[#1E222B] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:border-[#343B4A] cursor-pointer transition-colors"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>AI Ayarlarını Aç</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPhase('idle')}
                  className="min-h-[44px] px-4 rounded-xl bg-[#13161C] border border-[#1E222B] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:border-[#343B4A] cursor-pointer transition-colors"
                >
                  Düzenlemeye Dön
                </button>
                <button
                  type="button"
                  onClick={handleStartGenerate}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs sm:text-sm font-semibold cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Tekrar Dene</span>
                </button>
              </div>
            </div>
          )}

          {/* === 4-STEP WIZARD SETUP — TWO-COLUMN TABLET LAYOUT === */}
          {view === 'studio' && phase === 'idle' && (
            <div className="h-full flex flex-col md:flex-row overflow-hidden">
              {/* Left Narrow Sidebar: 4 Vertical Minimal Steps + Pinned Media Summary */}
              <aside className="w-full md:w-[224px] lg:w-[248px] shrink-0 border-b md:border-b-0 md:border-r border-white/[0.07] bg-[#0C0E14] p-2.5 sm:p-3 md:p-4 flex md:flex-col justify-between gap-2 overflow-x-auto md:overflow-x-visible">
                <nav
                  aria-label="Kurgu Adımları"
                  className="grid grid-cols-4 md:grid-cols-1 gap-1.5 w-full min-w-0"
                >
                  {(
                    [
                      { num: 1, title: 'Mod' },
                      { num: 2, title: 'Prompt' },
                      { num: 3, title: 'Medya' },
                      { num: 4, title: 'Başlat' },
                    ] as const
                  ).map((step) => {
                    const active = wizardStep === step.num;
                    const done = wizardStep > step.num;
                    return (
                      <button
                        key={step.num}
                        type="button"
                        onClick={() => setWizardStep(step.num)}
                        className={`min-h-[42px] md:min-h-[46px] px-2.5 md:px-3.5 rounded-xl border text-left transition-all duration-150 active:scale-[0.98] cursor-pointer flex items-center gap-2.5 ${
                          active
                            ? 'bg-[#171A24] border-[#22D3EE]/50 text-[#F2F4F7] shadow-[0_0_20px_rgba(34,211,238,0.08)]'
                            : done
                              ? 'bg-[#11131A]/70 border-white/[0.06] text-[#CBD5E1] hover:bg-[#171A24]'
                              : 'bg-transparent border-transparent text-[#8A92A2] hover:bg-[#11131A] hover:text-[#E5E7EB]'
                        }`}
                      >
                        <span
                          className={`w-6 h-6 rounded-lg text-[11px] font-mono font-bold flex items-center justify-center shrink-0 ${
                            active
                              ? 'bg-[#22D3EE] text-[#051014]'
                              : done
                                ? 'bg-[#10B981]/18 text-[#34D399]'
                                : 'bg-white/[0.06] text-[#8A92A2]'
                          }`}
                        >
                          {done ? <Check className="w-3.5 h-3.5" /> : step.num}
                        </span>
                        <span className="text-xs font-semibold truncate">{step.title}</span>
                      </button>
                    );
                  })}
                </nav>

                {/* Pinned Bottom Media Summary (Tablet / Desktop) */}
                <div className="hidden md:block pt-4 mt-4 border-t border-white/[0.07] space-y-1.5 text-xs">
                  <div className="text-[11px] text-[#6B7280]">Eklenen Kaynaklar</div>
                  <div className="font-mono tabular-nums text-[#E5E7EB] font-medium">
                    {selectedAudioIds.length} ses · {selectedVisualIds.length} medya
                    {bgMusicMediaId ? ' · 1 müzik' : ''}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-[#6B7280]">
                    {totalCatalogCount} şablon · {enabledGeminiCount + enabledGroqCount} anahtar
                  </div>
                </div>
              </aside>

              {/* Right Wide Spacious Content Column */}
              <div className="flex-1 min-w-0 min-h-0 overflow-y-auto px-4 py-4 sm:px-7 sm:py-5">
                <div className="max-w-4xl mx-auto space-y-4">
                  {/* Quick missing-key banner when autoFetchMissingStockMedia is ON without stock keys */}
                  {autoFetchMissingStockMedia && !hasAnyStockKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsTab('pool');
                        setView('settings');
                      }}
                      className="w-full text-left rounded-2xl bg-[#10B981]/10 border border-[#10B981]/25 px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#10B981]/15 active:scale-[0.98] transition-all duration-150 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Globe className="w-4 h-4 text-[#34D399] shrink-0" />
                        <span className="text-xs text-[#A7F3D0] truncate">
                          Stok arama açık — ücretsiz Wikimedia Commons aktif (Pexels/Pixabay isteğe bağlı).
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-[#34D399] shrink-0 whitespace-nowrap">Anahtar Ekle →</span>
                    </button>
                  )}

                  {/* Quick missing-key banner */}
                  {(!hasAnyDirectorKey || needsGroqInfo) && (
                    <button
                      type="button"
                      onClick={() => setView('settings')}
                      className="w-full text-left rounded-2xl bg-[#F59E0B]/10 border border-[#F59E0B]/25 px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#F59E0B]/15 active:scale-[0.98] transition-all duration-150 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <KeyRound className="w-4 h-4 text-[#FBBF24] shrink-0" />
                        <span className="text-xs text-[#FDE68A] truncate">
                          {!hasAnyDirectorKey
                            ? runMode === 'hybrid'
                              ? 'API anahtarı yok — Hibrit mod yerel yedekle çalışabilir.'
                              : 'Tam AI modu için Gemini veya Groq API anahtarı ekleyin.'
                            : 'Groq anahtarı yok — ses çözümleme otomatik atlanır.'}
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-[#FBBF24] shrink-0 whitespace-nowrap">Ayarla →</span>
                    </button>
                  )}

                  {/* STEP 1: Mod Seçimi + Format + Tarz (Fits cleanly without scrolling) */}
                  {wizardStep === 1 && (
                    <div className="space-y-4">
                      <section className="space-y-2.5">
                        <h3 className="font-display text-base font-bold text-[#F2F4F7]">
                          Çalışma Modu
                        </h3>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {DIRECTOR_RUN_MODES.map((mode) => {
                            const selected = runMode === mode.id;
                            const Icon = mode.id === 'hybrid' ? Cpu : Sparkles;
                            const isFullAi = mode.id === 'full_ai';
                            return (
                              <button
                                key={mode.id}
                                type="button"
                                onClick={() => setRunMode(mode.id)}
                                className={`text-left rounded-2xl p-4 border transition-all duration-150 active:scale-[0.98] cursor-pointer space-y-3 flex flex-col justify-between ${
                                  selected
                                    ? isFullAi
                                      ? 'bg-[#171A24] border-[#A78BFA]/60 shadow-[0_0_24px_rgba(167,139,250,0.1)] text-white'
                                      : 'bg-[#171A24] border-[#22D3EE]/60 shadow-[0_0_24px_rgba(34,211,238,0.1)] text-white'
                                    : 'bg-[#11131A] border-white/[0.07] text-[#C8CDD6] hover:bg-[#171A24]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                                      selected
                                        ? isFullAi
                                          ? 'bg-[#A78BFA]/15 border-[#A78BFA]/35 text-[#A78BFA]'
                                          : 'bg-[#22D3EE]/15 border-[#22D3EE]/35 text-[#22D3EE]'
                                        : 'bg-white/[0.04] border-white/[0.07] text-[#8A92A2]'
                                    }`}
                                  >
                                    <Icon className="w-4 h-4" />
                                  </span>
                                  <span
                                    className={`text-[11px] font-medium ${
                                      selected
                                        ? isFullAi
                                          ? 'text-[#A78BFA]'
                                          : 'text-[#22D3EE]'
                                        : 'text-[#6B7280]'
                                    }`}
                                  >
                                    {mode.badge}
                                  </span>
                                </div>
                                <div className="min-w-0">
                                  <div className="text-sm font-bold leading-snug">{mode.label}</div>
                                  <p className="mt-0.5 text-xs text-[#98A0AF] truncate">
                                    {mode.shortDesc}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </section>

                      <section className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="text-xs font-semibold text-[#CBD5E1]">Video Formatı</span>
                          <div className="flex items-center p-1 rounded-xl bg-[#090A0F] border border-white/[0.07]">
                            {(['16:9', '9:16'] as VideoFormat[]).map((fmt) => (
                              <button
                                key={fmt}
                                type="button"
                                onClick={() => setTargetFormat(fmt)}
                                className={`min-h-[34px] px-4 text-xs font-semibold rounded-lg transition-all duration-150 active:scale-[0.98] cursor-pointer ${
                                  targetFormat === fmt
                                    ? 'bg-[#171A24] text-[#22D3EE]'
                                    : 'text-[#8A92A2] hover:text-[#E5E7EB]'
                                }`}
                              >
                                {fmt === '16:9' ? '16:9 Yatay' : '9:16 Dikey'}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-2.5">
                          <span className="block text-xs font-semibold text-[#CBD5E1]">Kurgu Tarzı</span>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {DIRECTOR_VIDEO_STYLES.map((st) => {
                              const active = videoStyle === st.id;
                              return (
                                <button
                                  key={st.id}
                                  type="button"
                                  onClick={() => setVideoStyle(st.id)}
                                  className={`text-left p-3 rounded-xl border transition-all duration-150 active:scale-[0.98] cursor-pointer min-h-[58px] min-w-0 ${
                                    active
                                      ? 'bg-[#171A24] border-[#22D3EE]/60 text-white'
                                      : 'bg-[#090A0F]/60 border-white/[0.07] text-[#C8CDD6] hover:bg-[#171A24]'
                                  }`}
                                >
                                  <div className="text-xs font-bold leading-snug truncate">{st.label}</div>
                                  <div className="mt-0.5 text-[11px] text-[#8A92A2] truncate">
                                    {st.shortDesc}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </section>
                    </div>
                  )}

              {/* STEP 2: Prompt */}
              {wizardStep === 2 && (
                <section className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#F2F4F7]">
                        Kurgu Promptu
                      </h3>
                      <p className="text-xs text-[#8A92A2] mt-0.5">
                        Videonun akışını, temposunu ve istediğin sahne vurgularını yaz.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextProv: DirectorProvider =
                          agentConfigs.director.provider === 'gemini' ? 'groq' : 'gemini';
                        const updated: AgentConfigsMap = {
                          ...agentConfigs,
                          director: { ...agentConfigs.director, provider: nextProv },
                        };
                        saveAllAgentConfigs(updated);
                        setAgentConfigs(updated);
                        setAgentDraftConfigs(updated);
                        setPrimaryProvider(nextProv);
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-[#13161C] border border-[#252A34] text-[11px] font-semibold text-[#C8CDD6] hover:border-[#06B6D4]/50 cursor-pointer transition-colors shrink-0"
                    >
                      Ana Yönetmen: {agentConfigs.director.provider === 'gemini' ? 'Gemini' : 'Groq'}
                    </button>
                  </div>

                  <textarea
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    rows={7}
                    placeholder="Ör: Enerjik bir oyun devlog videosu yap. Açılış kancası 2.5 sn olsun, oynanış klibini uzun tut, hata anında uyarı kartı kullan..."
                    className="w-full rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] p-4 text-sm text-[#F2F4F7] placeholder:text-[#5F6777] outline-none resize-y leading-relaxed transition-colors"
                  />

                  <div className="space-y-2">
                    <span className="text-[11px] font-medium text-[#7C8596]">Hızlı şablonlar</span>
                    <div className="flex flex-wrap gap-2">
                      {[
                        {
                          label: 'Hızlı Shorts (30 sn)',
                          text: 'Toplam 30 saniyelik hızlı ve vurucu bir Shorts hazırla. İlk 2.5 saniyede güçlü kanca başlığı aç, ardından görselleri ve kilit noktaları dinamik geçişlerle bağla, sonunda kısa takip çağrısı ekle.',
                        },
                        {
                          label: 'Uygulama / Proje Tanıtımı',
                          text: 'Modern ve net bir ürün tanıtım videosu kurgula. Önce problemi tek vurucu cümleyle aç, sonra yüklenen ekran görüntülerini açıklayıcı kartlar ve rakamsal istatistikle destekle.',
                        },
                        {
                          label: 'Detaylı Anlatım',
                          text: 'Ses kaydındaki anlatıma birebir uyumlu, izleyiciyi sıkmayan akıcı bir YouTube kurgusu yap. Önemli vurgulara liste ve kart şablonları ekle, görselleri tam zamanında ekrana getir.',
                        },
                      ].map((ex) => (
                        <button
                          key={ex.label}
                          type="button"
                          onClick={() => setPrompt(ex.text)}
                          className="min-h-[36px] px-3 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-medium text-[#C8CDD6] hover:text-white transition-colors cursor-pointer"
                        >
                          + {ex.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Optional Target Duration Chips */}
                  <div className="pt-2 border-t border-[#1E222B] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#98A0AF]">
                        Hedef Süre Tercihi
                      </span>
                      <span className="text-[11px] font-mono text-[#67E8F9]">
                        {targetDurationSec === 600
                          ? '8–12 dk (Mid-Roll)'
                          : targetDurationSec
                            ? `${targetDurationSec} sn`
                            : 'Otomatik (Ses / İçerik)'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { label: 'Otomatik', val: null },
                        { label: '15 sn', val: 15 },
                        { label: '30 sn', val: 30 },
                        { label: '60 sn', val: 60 },
                        { label: '3 dk', val: 180 },
                        { label: '8–12 dk (Mid-Roll)', val: 600 },
                      ].map((opt) => {
                        const active = targetDurationSec === opt.val;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => setTargetDurationSec(opt.val)}
                            className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#06B6D4]/20 border-[#06B6D4] text-[#22D3EE]'
                                : 'bg-[#13161C] border-[#252A34] text-[#C8CDD6] hover:border-[#343B4A]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>
              )}

              {/* STEP 3: Ses & Medyalar */}
              {wizardStep === 3 && (
                <section className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-[#F2F4F7]">
                        Ses &amp; Medyalar
                      </h3>
                      <p className="text-xs text-[#8A92A2] mt-0.5">
                        Orijinal dosyalarına dokunulmaz; adını netleştirip kısa not ekleyebilirsin.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-bold cursor-pointer shrink-0 transition-colors"
                    >
                      <Upload className="w-4 h-4 stroke-[2.5]" />
                      <span>Dosya Ekle</span>
                    </button>
                  </div>

                  {mediaItems.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full rounded-xl border border-dashed border-[#2A2F3B] hover:border-[#06B6D4]/70 bg-[#08090B] py-12 px-4 flex flex-col items-center justify-center text-center gap-2.5 transition-colors cursor-pointer"
                    >
                      <span className="w-12 h-12 rounded-lg bg-[#06B6D4]/12 text-[#22D3EE] flex items-center justify-center">
                        <Upload className="w-5 h-5" />
                      </span>
                      <div className="text-sm font-semibold text-[#F2F4F7]">
                        Ses, görsel ve video yükle
                      </div>
                      <div className="text-xs text-[#8A92A2]">
                        MP3, WAV, M4A · PNG, JPG, WEBP · MP4, WEBM
                      </div>
                    </button>
                  ) : (
                    <div className="space-y-4">
                      {audioItems.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#34D399]">
                            <span>Ses Dosyaları ({selectedAudioIds.length}/{audioItems.length})</span>
                            {audioItems.length >= 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleGroupSelection(
                                    audioItems,
                                    selectedAudioIds.length < audioItems.filter((a) => a.id !== bgMusicMediaId).length
                                  )
                                }
                                className="text-[11px] font-semibold text-[#22D3EE] hover:underline cursor-pointer"
                              >
                                {selectedAudioIds.length < audioItems.filter((a) => a.id !== bgMusicMediaId).length
                                  ? 'Tümünü Seç'
                                  : 'Seçimi Kaldır'}
                              </button>
                            )}
                          </div>
                          <div className="space-y-2">
                            {audioItems.map((item) => {
                              const orderIdx = selectedAudioIds.indexOf(item.id);
                              return renderMediaRow(item, orderIdx >= 0 ? orderIdx : undefined);
                            })}
                          </div>
                        </div>
                      )}

                      {visualItems.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#22D3EE]">
                            <span>Görsel &amp; Videolar ({selectedVisualIds.length}/{visualItems.length})</span>
                            {visualItems.length >= 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleGroupSelection(
                                    visualItems,
                                    selectedVisualIds.length < visualItems.length
                                  )
                                }
                                className="text-[11px] font-semibold text-[#22D3EE] hover:underline cursor-pointer"
                              >
                                {selectedVisualIds.length < visualItems.length
                                  ? 'Tümünü Seç'
                                  : 'Seçimi Kaldır'}
                              </button>
                            )}
                          </div>
                          <div className="space-y-2">
                            {visualItems.map((item) => renderMediaRow(item))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Subtitle & Audio Ducking Controls */}
                  <div className="pt-2 border-t border-[#1E222B] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={subtitlesEnabled}
                      onClick={() => setSubtitlesEnabled((prev) => !prev)}
                      className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        subtitlesEnabled
                          ? 'border-[#06B6D4]/45 bg-[#06B6D4]/10'
                          : 'border-[#1E222B] bg-[#08090B] hover:border-[#343B4A]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F2F4F7]">
                          Ekranda Altyazılar
                        </div>
                        <div className="text-[11px] text-[#8A92A2]">
                          {subtitlesEnabled ? 'Altyazılar videoda gösterilir' : 'Altyazılar gizli tutulur'}
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative w-10 h-5.5 rounded-full transition-colors shrink-0 ${
                          subtitlesEnabled ? 'bg-[#06B6D4]' : 'bg-[#252A34]'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform duration-200 ${
                            subtitlesEnabled ? 'translate-x-4.5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>

                    {bgMusicMediaId && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={bgMusicAutoDuck}
                        onClick={() => setBgMusicAutoDuck((prev) => !prev)}
                        className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                          bgMusicAutoDuck
                            ? 'border-[#10B981]/45 bg-[#10B981]/10'
                            : 'border-[#1E222B] bg-[#08090B] hover:border-[#343B4A]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#F2F4F7]">
                            Konuşmada Müziği Kıs
                          </div>
                          <div className="text-[11px] text-[#8A92A2]">
                            {bgMusicAutoDuck ? 'Auto-Duck aktif' : 'Sabit müzik seviyesi'}
                          </div>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`relative w-10 h-5.5 rounded-full transition-colors shrink-0 ${
                            bgMusicAutoDuck ? 'bg-[#10B981]' : 'bg-[#252A34]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform duration-200 ${
                              bgMusicAutoDuck ? 'translate-x-4.5' : 'translate-x-0'
                            }`}
                          />
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={sfxEnabled}
                      onClick={() => setSfxEnabled((prev) => !prev)}
                      className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        sfxEnabled
                          ? 'border-[#10B981]/45 bg-[#10B981]/10'
                          : 'border-[#1E222B] bg-[#08090B] hover:border-[#343B4A]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F2F4F7]">
                          Ses Efektleri (SFX)
                        </div>
                        <div className="text-[11px] text-[#8A92A2]">
                          {sfxEnabled ? 'Yerel telifsiz SFX açık' : 'SFX kapalı'}
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative w-10 h-5.5 rounded-full transition-colors shrink-0 ${
                          sfxEnabled ? 'bg-[#10B981]' : 'bg-[#252A34]'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform duration-200 ${
                            sfxEnabled ? 'translate-x-4.5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {/* Output Language Selector */}
                  <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[#F2F4F7]">Çıktı Dili</div>
                        <div className="text-[11px] text-[#8A92A2]">
                          {outputLanguage === 'en'
                            ? 'Ekran yazıları, kapak, başlık, SEO ve sabit yorum İngilizce üretilir'
                            : 'Tüm video metinleri ve YouTube paketi Türkçe üretilir'}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono font-semibold text-[#22D3EE]">
                        {outputLanguage === 'en' ? 'EN' : 'TR'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Çıktı Dili">
                      {(
                        [
                          { id: 'tr', label: 'Türkçe', desc: 'TR Kanal' },
                          { id: 'en', label: 'English', desc: 'EN Kanal' },
                        ] as const
                      ).map((langOpt) => {
                        const active = outputLanguage === langOpt.id;
                        return (
                          <button
                            key={langOpt.id}
                            type="button"
                            onClick={() => setOutputLanguage(langOpt.id)}
                            className={`min-h-[42px] px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#112026] border-[#06B6D4] text-[#F2F4F7]'
                                : 'bg-[#0D0F13] border-[#252A34] text-[#98A0AF] hover:border-[#343B4A] hover:text-[#E2E8F0]'
                            }`}
                          >
                            <div className="text-xs font-semibold leading-tight">{langOpt.label}</div>
                            <div className="text-[10px] text-[#7C8596] leading-tight">{langOpt.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Single-purpose toggle: Eksik medyayı stoktan bul */}
                  <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoFetchMissingStockMedia}
                      onClick={() => {
                        const next = !autoFetchMissingStockMedia;
                        setAutoFetchMissingStockMedia(next);
                        saveZeroModePrefs({ autoFetchMissingStockMedia: next });
                      }}
                      className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Globe className="w-3.5 h-3.5 text-[#34D399]" />
                          <span className="text-xs font-semibold text-[#F2F4F7]">
                            Eksik medyayı stoktan bul
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#8A92A2] leading-snug">
                          {autoFetchMissingStockMedia
                            ? 'Açık · Yalnızca medyası eksik sahnelere filigransız (≤1080p) Pexels/Pixabay medyası eklenir'
                            : 'Kapalı · Dış stok araması yapılmaz, medyasız sahneler nötr/metin kartı olarak kalır'}
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative w-10 h-5.5 rounded-full transition-colors shrink-0 ${
                          autoFetchMissingStockMedia ? 'bg-[#10B981]' : 'bg-[#252A34]'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform duration-200 ${
                            autoFetchMissingStockMedia ? 'translate-x-4.5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {targetFormat === '16:9' && (
                    <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5 space-y-3">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={endScreenSafeZoneEnabled}
                        onClick={() => setEndScreenSafeZoneEnabled((prev) => !prev)}
                        className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#F2F4F7]">
                            YouTube Bitiş Ekranı Safe-Zone (16:9)
                          </div>
                          <div className="text-[11px] text-[#8A92A2]">
                            {endScreenSafeZoneEnabled
                              ? 'Son 15–20 sn (kısa videoda 6–10 sn) · Video kartı/Abone Ol alanı temiz'
                              : 'Kapalı · Standart kapanış şablonu kullanılır'}
                          </div>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`relative w-10 h-5.5 rounded-full transition-colors shrink-0 ${
                            endScreenSafeZoneEnabled ? 'bg-[#06B6D4]' : 'bg-[#252A34]'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform duration-200 ${
                              endScreenSafeZoneEnabled ? 'translate-x-4.5' : 'translate-x-0'
                            }`}
                          />
                        </span>
                      </button>

                      <div>
                        <label
                          htmlFor="wizard-end-bridge"
                          className="block text-[11px] font-semibold text-[#98A0AF] mb-1.5"
                        >
                          İsteğe Bağlı Kapanış Yönlendirme Köprüsü
                        </label>
                        <input
                          id="wizard-end-bridge"
                          type="text"
                          value={customEndScreenBridgeText}
                          onChange={(e) => setCustomEndScreenBridgeText(e.target.value)}
                          placeholder="Boş bırakılırsa konuya göre doğal köprü üretilir (görüşürüz yasağı aktif)"
                          className="w-full min-h-[38px] rounded-lg bg-[#0D0F13] border border-[#252A34] px-3 py-1.5 text-xs text-[#F2F4F7] placeholder-[#5F6777] focus:outline-none focus:border-[#06B6D4]"
                        />
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl border border-[#1E222B] bg-[#08090B] p-3.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={skipVision}
                      onClick={() => setSkipVision((prev) => !prev)}
                      className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F2F4F7]">
                          Hızlı Yerel Etiketleme (Vision Atla)
                        </div>
                        <div className="text-[11px] text-[#8A92A2]">
                          {skipVision
                            ? 'Açık · Vision ağ isteği atlanır, saniyeler içinde Kurgu Tasarımcısına geçilir'
                            : 'Kapalı · Tek güvenli grup (maks. 6 temsilci kare) ile Vision etiketlemesi yapılır'}
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative w-10 h-5.5 rounded-full transition-colors shrink-0 ${
                          skipVision ? 'bg-[#06B6D4]' : 'bg-[#252A34]'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 rounded-full bg-white shadow transition-transform duration-200 ${
                            skipVision ? 'translate-x-4.5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                </section>
              )}

              {/* STEP 4: Başlat — Clean Summary */}
              {wizardStep === 4 && (
                <section className="rounded-2xl bg-[#11131A] border border-white/[0.07] p-4 sm:p-6 space-y-5">
                  <div>
                    <h3 className="font-display text-base sm:text-lg font-bold text-[#F2F4F7]">
                      Kurguya Hazır
                    </h3>
                    <p className="text-xs text-[#8A92A2] mt-0.5">
                      Seçimlerini kontrol edip tek tıkla otomatik kurguyu başlat.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-3">
                      <div className="text-[11px] text-[#8A92A2]">Mod</div>
                      <div className="mt-1 text-sm font-bold text-[#F2F4F7] truncate">
                        {DIRECTOR_RUN_MODES.find((m) => m.id === runMode)?.label}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-3">
                      <div className="text-[11px] text-[#8A92A2]">Format</div>
                      <div className="mt-1 text-sm font-bold font-mono text-[#22D3EE] truncate">
                        {targetFormat === '9:16'
                          ? '9:16 Dikey (1080×1920)'
                          : '16:9 Yatay (1920×1080)'}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-3">
                      <div className="text-[11px] text-[#8A92A2]">Tarz &amp; Süre</div>
                      <div className="mt-1 text-sm font-bold text-[#F2F4F7] truncate">
                        {DIRECTOR_VIDEO_STYLES.find((s) => s.id === videoStyle)?.label}
                        {targetDurationSec ? ` · ${targetDurationSec} sn` : ''}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-3">
                      <div className="text-[11px] text-[#8A92A2]">Kaynaklar</div>
                      <div className="mt-1 text-sm font-bold font-mono tabular-nums text-[#F2F4F7]">
                        {selectedAudioIds.length}S · {selectedVisualIds.length}G
                        {bgMusicMediaId ? ' · 1M' : ''}
                        {autoFetchMissingStockMedia ? ' · Stok' : ''}
                        {subtitlesEnabled ? ' · Altyazı' : ''}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-3.5 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-[#8A92A2]">Prompt</span>
                      <button
                        type="button"
                        onClick={() => setWizardStep(2)}
                        className="text-[11px] font-semibold text-[#22D3EE] hover:underline cursor-pointer"
                      >
                        Düzenle
                      </button>
                    </div>
                    <p className="text-xs text-[#E5E7EB] leading-relaxed line-clamp-3">
                      {prompt.trim() || 'Prompt girilmedi — yüklenen ses ve medyalara göre otomatik kurgu oluşturulacak.'}
                    </p>
                  </div>

                  {currentPalette && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={keepCurrentTheme}
                      onClick={() => setKeepCurrentTheme((prev) => !prev)}
                      className="w-full min-h-[54px] rounded-xl bg-[#08090B] border border-[#1E222B] hover:border-[#343B4A] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-10 h-6 rounded-md overflow-hidden flex border border-white/10 shrink-0"
                          aria-hidden="true"
                        >
                          <span className="flex-1 h-full" style={{ backgroundColor: currentPalette.background }} />
                          <span className="w-3 h-full" style={{ backgroundColor: currentPalette.accent }} />
                          <span
                            className="w-2.5 h-full"
                            style={{ backgroundColor: currentPalette.secondaryAccent || currentPalette.card }}
                          />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#F2F4F7] truncate">
                            Mevcut temayı koru ({currentPalette.name})
                          </div>
                          <div className="text-[11px] text-[#8A92A2]">
                            {keepCurrentTheme
                              ? 'AI seçili temanı değiştirmeyecek'
                              : 'AI prompta en uygun temayı otomatik seçecek'}
                          </div>
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                          keepCurrentTheme ? 'bg-[#06B6D4]' : 'bg-[#252A34]'
                        }`}
                      >
                        <span
                          className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                            keepCurrentTheme ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  )}

                  {/* === YouTube İçin Hazırla + Optional Ultra Automation === */}
                  <div className="rounded-xl bg-[#08090B] border border-[#1E222B] overflow-hidden">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={ytPrepEnabled}
                      onClick={() => setYtPrepEnabled((prev) => !prev)}
                      className="w-full min-h-[56px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#101319] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/30 text-[#F87171] inline-flex items-center justify-center shrink-0">
                          <Tv className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#F2F4F7]">
                            YouTube İçin Hazırla
                          </div>
                          <div className="text-[11px] text-[#8A92A2] leading-snug">
                            Video + 1280×720 kapak + bölüm saatleri + başlık, açıklama ve etiketler
                          </div>
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                          ytPrepEnabled ? 'bg-[#EF4444]' : 'bg-[#252A34]'
                        }`}
                      >
                        <span
                          className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                            ytPrepEnabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>

                    {ytPrepEnabled && (
                      <div className="border-t border-[#1E222B] p-3.5 space-y-3.5 bg-[#0B0D11]">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#98A0AF]">
                            Varsayılan olarak yüklemeden önce <strong className="text-[#F2F4F7]">İncele ve Onayla</strong> ekranı açılır.
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSettingsTab('youtube');
                              setView('settings');
                            }}
                            className="text-[#22D3EE] font-semibold hover:underline cursor-pointer whitespace-nowrap"
                          >
                            {ytAuthStatus?.connected && !ytAuthStatus.reauthRequired
                              ? 'YouTube Bağlı ✓'
                              : 'YouTube Ayarları'}
                          </button>
                        </div>

                        <YouTubeVisibilityPicker
                          compact
                          visibility={ytVisibility}
                          scheduledLocalIso={ytScheduledLocalIso}
                          onVisibilityChange={(nextVis) => {
                            setYtVisibility(nextVis);
                            saveDefaultYouTubeVisibility(nextVis);
                          }}
                          onScheduledChange={setYtScheduledLocalIso}
                        />

                        {/* Optional Ultra Automation Mode (DEFAULT OFF) */}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={ytUltraAutomation}
                          onClick={() => {
                            setYtUltraAutomation((prev) => {
                              const next = !prev;
                              saveYouTubeUltraAutomation(next);
                              return next;
                            });
                          }}
                          className={`w-full rounded-lg border px-3 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                            ytUltraAutomation
                              ? 'border-[#F59E0B]/55 bg-[#F59E0B]/10'
                              : 'border-[#1E222B] bg-[#08090B] hover:border-[#343B4A]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[#F2F4F7]">
                              Ultra Otomasyon (Onay İstemeden Yükle)
                            </div>
                            <div className="text-[11px] text-[#98A0AF] leading-snug mt-0.5">
                              {ytUltraAutomation
                                ? 'Açık: Kurgu → MP4 → Bütünlük kontrolü → Kapak → Doğrudan YouTube yükleme. Hata veya risk olursa güvenlik freni devreye girer.'
                                : 'Kapalı (önerilen): Önce İncele ve Onayla ekranında her şeyi kontrol edersin.'}
                            </div>
                          </div>
                          <span
                            aria-hidden="true"
                            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                              ytUltraAutomation ? 'bg-[#F59E0B]' : 'bg-[#252A34]'
                            }`}
                          >
                            <span
                              className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                                ytUltraAutomation ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Polite Preflight High-Load / Quota Notice */}
                  {preflightLoad.isHighLoad && (
                    <div className="rounded-xl bg-[#F59E0B]/[0.08] border border-[#F59E0B]/30 px-3.5 py-3 flex items-start gap-2.5 text-left">
                      <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-xs font-semibold text-[#FDE68A]">
                          Yüksek API Yükü Uyarısı
                        </div>
                        <p className="text-[11px] text-[#FDE68A]/90 leading-relaxed">
                          {preflightLoad.message}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Clear & Simple Privacy Notice */}
                  <div className="rounded-xl border px-3.5 py-3 flex items-start gap-2.5 text-left bg-[#08090B] border-[#1E222B]">
                    <ShieldCheck className="w-4 h-4 text-[#22D3EE] shrink-0 mt-0.5" />
                    <p className="text-[11px] text-[#CBD5E1] leading-relaxed">
                      <strong className="text-[#F2F4F7]">Gizlilik Bildirimi:</strong> Seçtiğiniz{' '}
                      {runMode === 'full_ai' ? 'Tam AI' : 'Hibrit'} modunda yalnızca gereken
                      küçültülmüş kareler, ses parçaları ve prompt kendi API anahtarınızla ilgili
                      sağlayıcıya gönderilir. API anahtarlarınız yalnızca bu cihazda tutulur.
                      {autoFetchMissingStockMedia
                        ? ' Eksik medya stok araması açık olduğunda yalnızca eksik sahneler için Pexels/Pixabay anahtarınız kullanılır.'
                        : ''}
                    </p>
                  </div>
                </section>
              )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="shrink-0 px-4 sm:px-6 py-3 border-t border-white/[0.07] bg-[#090A0F] flex flex-wrap items-center justify-between gap-2.5">
          {view === 'plan_json' ? (
            <>
              <button
                type="button"
                onClick={() => setView('studio')}
                className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#11131A] border border-white/[0.07] text-xs font-semibold text-[#C8CDD6] hover:bg-[#171A24] active:scale-[0.98] cursor-pointer transition-all duration-150"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Sihirbaza Dön</span>
              </button>
              <button
                type="button"
                onClick={handleCloseSafe}
                className="inline-flex items-center gap-2 min-h-[40px] px-5 rounded-xl bg-[#11131A] border border-white/[0.07] hover:bg-[#171A24] active:scale-[0.98] text-xs font-semibold text-[#E5E7EB] cursor-pointer transition-all duration-150"
              >
                <span>Ana Ekran</span>
              </button>
            </>
          ) : view === 'settings' ? (
            <>
              <button
                type="button"
                onClick={() => setView('studio')}
                className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#11131A] border border-white/[0.07] text-xs font-semibold text-[#C8CDD6] hover:bg-[#171A24] active:scale-[0.98] cursor-pointer transition-all duration-150"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Sihirbaza Dön</span>
              </button>
              <button
                type="button"
                onClick={handleSaveApiSettings}
                className="inline-flex items-center gap-2 min-h-[40px] px-5 rounded-xl bg-[#22D3EE] hover:bg-[#38BDF8] active:scale-[0.98] text-[#051014] text-xs font-bold shadow-[0_0_20px_rgba(34,211,238,0.16)] cursor-pointer transition-all duration-150"
              >
                <Check className="w-4 h-4 stroke-[2.5]" />
                <span>Ayarları Kaydet</span>
              </button>
            </>
          ) : isBusy ? (
            <>
              <div className="min-w-0 flex-1 text-xs text-[#98A0AF] truncate">
                {phase === 'ready'
                  ? 'Kurgu %100 tamamlandı — düzenlenebilir stüdyo açılıyor...'
                  : finishEarlyTriggered
                    ? 'Mevcut en iyi plan Ana Kurgu Yönetmenine aktarılıyor...'
                    : `${progress?.message || 'Kurgu işleniyor'} · Tamamlanınca doğrudan stüdyoda açılır.`}
              </div>
              {phase !== 'ready' && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {progress?.canFinishEarly && (
                    <button
                      type="button"
                      disabled={finishEarlyTriggered}
                      onClick={handleFinishWithBestPlan}
                      className="min-h-[40px] px-4 rounded-xl bg-[#10B981]/18 hover:bg-[#10B981]/28 border border-[#10B981]/40 active:scale-[0.98] text-xs font-semibold text-[#6EE7B7] cursor-pointer disabled:opacity-60 transition-all duration-150 whitespace-nowrap"
                    >
                      {finishEarlyTriggered ? 'Yönetmene Geçiliyor...' : 'Mevcut En İyi Planla Bitir'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="min-h-[40px] px-4 rounded-xl bg-[#11131A] border border-white/[0.07] text-xs font-semibold text-[#C8CDD6] hover:bg-[#171A24] active:scale-[0.98] cursor-pointer whitespace-nowrap transition-all duration-150"
                  >
                    İptal
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                {wizardStep > 1 ? (
                  <button
                    type="button"
                    onClick={() => setWizardStep((s) => (Math.max(1, s - 1) as 1 | 2 | 3 | 4))}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#11131A] hover:bg-[#171A24] border border-white/[0.07] active:scale-[0.98] text-xs font-semibold text-[#C8CDD6] cursor-pointer transition-all duration-150"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Geri</span>
                  </button>
                ) : (
                  <span className="md:hidden text-xs font-mono tabular-nums text-[#8A92A2]">
                    {selectedAudioIds.length} ses · {selectedVisualIds.length} medya
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {wizardStep < 4 ? (
                  <button
                    type="button"
                    onClick={() => setWizardStep((s) => (Math.min(4, s + 1) as 1 | 2 | 3 | 4))}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-6 rounded-xl bg-[#22D3EE] hover:bg-[#38BDF8] active:scale-[0.98] text-[#051014] text-xs sm:text-sm font-bold shadow-[0_0_20px_rgba(34,211,238,0.16)] cursor-pointer transition-all duration-150"
                  >
                    <span>İleri</span>
                    <ChevronRight className="w-4 h-4 stroke-[2.5]" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartGenerate}
                    className="inline-flex items-center justify-center gap-2 min-h-[42px] px-6 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-all duration-150 active:scale-[0.98] bg-[#22D3EE] hover:bg-[#38BDF8] text-[#051014] shadow-[0_0_20px_rgba(34,211,238,0.16)]"
                  >
                    <Wand2 className="w-4 h-4" />
                    <span>Kurguyu Başlat</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* === MEDIA PREVIEW LIGHTBOX (Inspect & Name Random Files Easily) === */}
      {previewMediaItem && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-2 sm:p-5"
          onClick={() => setPreviewMediaId(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Medya Önizleme ve Adlandırma"
        >
          <div
            className="w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-3xl bg-[#11131A] border border-white/[0.1] shadow-[0_32px_96px_rgba(0,0,0,0.9)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Lightbox Header */}
            <div className="shrink-0 px-4 py-3 border-b border-white/[0.07] bg-[#090A0F] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#F2F4F7] truncate">
                  <span>
                    {previewMediaItem.kind === 'audio'
                      ? 'Ses Önizleme'
                      : previewMediaItem.kind === 'video'
                        ? 'Video Önizleme'
                        : 'Görsel Önizleme'}
                  </span>
                  {previewOrderedItems.length > 1 && previewIndex >= 0 && (
                    <span className="text-[11px] font-mono text-[#8A92A2]">
                      ({previewIndex + 1}/{previewOrderedItems.length})
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-[#8A92A2] truncate">
                  Orijinal: {previewMediaItem.name}
                  {previewMediaItem.width && previewMediaItem.height
                    ? ` · ${previewMediaItem.width}×${previewMediaItem.height}`
                    : ''}
                  {previewMediaItem.duration && previewMediaItem.duration > 0
                    ? ` · ${formatTime(previewMediaItem.duration)}`
                    : ''}
                  {previewMediaItem.size > 0
                    ? ` · ${formatFileSize(previewMediaItem.size)}`
                    : ''}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {previewOrderedItems.length > 1 && previewIndex >= 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const prevIdx =
                          (previewIndex - 1 + previewOrderedItems.length) %
                          previewOrderedItems.length;
                        setPreviewMediaId(previewOrderedItems[prevIdx].id);
                      }}
                      aria-label="Önceki dosya"
                      title="Önceki (Sol Ok)"
                      className="w-9 h-9 rounded-lg bg-[#13161C] border border-[#1E222B] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextIdx = (previewIndex + 1) % previewOrderedItems.length;
                        setPreviewMediaId(previewOrderedItems[nextIdx].id);
                      }}
                      aria-label="Sonraki dosya"
                      title="Sonraki (Sağ Ok)"
                      className="w-9 h-9 rounded-lg bg-[#13161C] border border-[#1E222B] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewMediaId(null)}
                  aria-label="Önizlemeyi kapat"
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-[#8A92A2] hover:text-white hover:bg-[#1B1F27] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Lightbox Media Stage (Unmodified Original Quality) */}
            <div className="flex-1 min-h-[200px] bg-[#050608] flex items-center justify-center p-3 sm:p-4 overflow-hidden">
              {previewMediaItem.kind === 'image' ? (
                <img
                  src={previewMediaItem.url}
                  alt={mediaNotes[previewMediaItem.id]?.displayName || previewMediaItem.name}
                  className="max-w-full max-h-[48dvh] object-contain rounded-lg"
                />
              ) : previewMediaItem.kind === 'video' ? (
                <video
                  key={previewMediaItem.id}
                  src={previewMediaItem.url}
                  controls
                  autoPlay
                  playsInline
                  className="max-w-full max-h-[48dvh] rounded-lg bg-black"
                />
              ) : (
                <div className="w-full max-w-md py-6 px-4 rounded-2xl bg-[#13161C] border border-[#1E222B] flex flex-col items-center gap-4 text-center">
                  <span className="w-12 h-12 rounded-2xl bg-[#10B981]/15 border border-[#10B981]/30 flex items-center justify-center text-[#34D399]">
                    <Music className="w-6 h-6" />
                  </span>
                  <div className="text-xs font-medium text-[#CBD5E1] truncate max-w-full">
                    {mediaNotes[previewMediaItem.id]?.displayName || previewMediaItem.name}
                  </div>
                  <audio
                    key={previewMediaItem.id}
                    src={previewMediaItem.url}
                    controls
                    autoPlay
                    className="w-full"
                  />
                </div>
              )}
            </div>

            {/* Inline Naming & AI Note Editor */}
            <div className="shrink-0 p-4 border-t border-[#1E222B] bg-[#13161C] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[#94A3B8]">
                    Dosya Adı (AI bunu görür)
                  </span>
                  <input
                    type="text"
                    value={mediaNotes[previewMediaItem.id]?.displayName ?? previewMediaItem.name}
                    onChange={(e) =>
                      handleUpdateNote(previewMediaItem.id, { displayName: e.target.value })
                    }
                    placeholder={previewMediaItem.name}
                    className="w-full min-h-[40px] bg-[#08090B] border border-[#1E222B] focus:border-[#06B6D4] rounded-xl px-3 py-2 text-xs font-medium text-[#F2F4F7] outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[#94A3B8]">
                    AI İçin Kısa Not (Nerede kullanılsın?)
                  </span>
                  <input
                    type="text"
                    value={mediaNotes[previewMediaItem.id]?.note ?? ''}
                    onChange={(e) =>
                      handleUpdateNote(previewMediaItem.id, { note: e.target.value })
                    }
                    placeholder={
                      previewMediaItem.kind === 'audio'
                        ? 'Ör: Giriş konuşması, hız vurgusu...'
                        : previewMediaItem.kind === 'video'
                          ? 'Ör: En heyecanlı gol / oyun anı'
                          : 'Ör: Ana menü ekran görüntüsü'
                    }
                    className="w-full min-h-[40px] bg-[#08090B] border border-[#1E222B] focus:border-[#06B6D4] rounded-xl px-3 py-2 text-xs text-[#CBD5E1] placeholder:text-[#64748B] outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleMedia(previewMediaItem.id)}
                    className={`inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      !excludedMediaIds.has(previewMediaItem.id)
                        ? 'bg-[#06B6D4]/15 border-[#06B6D4]/50 text-[#67E8F9]'
                        : 'bg-[#08090B] border-[#1E222B] text-[#94A3B8]'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {!excludedMediaIds.has(previewMediaItem.id)
                        ? 'Kurguya Dahil'
                        : 'Kurgudan Çıkarıldı'}
                    </span>
                  </button>

                  {previewMediaItem.kind === 'audio' && (
                    <button
                      type="button"
                      onClick={() =>
                        setBgMusicMediaId((prev) =>
                          prev === previewMediaItem.id ? '' : previewMediaItem.id
                        )
                      }
                      className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        bgMusicMediaId === previewMediaItem.id
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/50 text-[#FCD34D]'
                          : 'bg-[#08090B] border-[#1E222B] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {bgMusicMediaId === previewMediaItem.id
                        ? 'Arka Plan Müziği ✓'
                        : 'Müzik Olarak Ayarla'}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setPreviewMediaId(null)}
                  className="min-h-[40px] px-5 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-semibold cursor-pointer"
                >
                  Tamam
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
