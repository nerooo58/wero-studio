import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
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
  Upload,
  Wand2,
  WifiOff,
  X,
} from 'lucide-react';
import { formatTime } from '../engine/easing';
import { MediaItem, VideoFormat } from '../types';
import { StudioSelect } from '../components/StudioSelect';
import { AgentOrchestrationScreen } from './AgentOrchestrationScreen';
import { testApiPoolKey } from './agentProviders';
import { getTotalCatalogTemplateCount } from './catalogSummary';
import { runAIDirectorPipeline } from './directorEngine';
import { SubtitleSegment } from '../subtitles/types';
import {
  addOrUpdatePoolKey,
  buildAgentCredentialPool,
  detectApiKeyProvider,
  getAgentKeyBadgeInfo,
  hasAnyConfiguredKey,
  isAgentEnabled,
  loadAgentConfigs,
  loadApiPool,
  loadDirectorMediaNotes,
  loadDirectorPrefs,
  maskApiKey,
  removePoolKey,
  resolveAgentCredential,
  saveAllAgentConfigs,
  saveDirectorMediaNotes,
  saveDirectorPrefs,
  setPoolKeyPin,
  togglePoolKeyEnabled,
  updatePoolKeyTestResult,
} from './settings';
import {
  AGENT_DEFINITIONS,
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
} from './types';

interface AIDirectorModalProps {
  open: boolean;
  onClose: () => void;
  mediaItems: MediaItem[];
  currentFormat: VideoFormat;
  existingSubtitles?: SubtitleSegment[];
  onUploadFiles: (files: FileList | File[]) => MediaItem[];
  onDeleteMedia: (mediaId: string) => void;
  onApplyPlan: (plan: DirectorPlanResult, options: { applyPalette: boolean }) => void;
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
  onClose,
  mediaItems,
  currentFormat,
  existingSubtitles,
  onUploadFiles,
  onDeleteMedia,
  onApplyPlan,
  onNotifyBuffersReady,
}: AIDirectorModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const finishEarlyFnRef = useRef<(() => void) | null>(null);
  const runStartMsRef = useRef<number>(0);
  const transcriptCacheRef = useRef<Map<string, AudioTranscriptEntry>>(new Map());

  const [view, setView] = useState<'studio' | 'settings'>('studio');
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

  // Preferences
  const initialPrefs = useMemo(() => loadDirectorPrefs(), []);
  const [prompt, setPrompt] = useState<string>(initialPrefs.prompt);
  const [videoStyle, setVideoStyle] = useState<DirectorVideoStyle>(initialPrefs.videoStyle);
  const [runMode, setRunMode] = useState<DirectorRunMode>(initialPrefs.runMode ?? 'hybrid');
  const [primaryProvider, setPrimaryProvider] = useState<DirectorProvider>(
    initialPrefs.primaryProvider
  );
  const [allowFallback, setAllowFallback] = useState<boolean>(initialPrefs.allowFallback);
  const [targetFormat, setTargetFormat] = useState<VideoFormat>(currentFormat);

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

  // Sync format & reload saved 6-agent configs + migrated centralized API pool when modal opens
  useEffect(() => {
    if (open) {
      setTargetFormat(currentFormat);
      const loadedPool = loadApiPool();
      setApiPool(loadedPool);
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
  }, [open, currentFormat]);

  // Smooth incremental percentage climb while waiting on active specialist agents
  const isBusy =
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
      phase === 'transcribing'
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
    });
  }, [prompt, videoStyle, runMode, primaryProvider, allowFallback]);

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

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const added = onUploadFiles(e.target.files);
      if (added.length > 0) {
        setExcludedMediaIds((prev) => {
          const next = new Set(prev);
          added.forEach((a) => next.delete(a.id));
          return next;
        });
      }
      e.target.value = '';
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
    const synced = loadAgentConfigs();
    setAgentConfigs(synced);
    setAgentDraftConfigs(synced);
    setPrimaryProvider(synced.director.provider);
    setSettingsSavedMsg(
      'API havuzu ve ajan tercihleri yalnızca bu cihaza güvenle kaydedildi.'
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
        'Tam AI modunu başlatmak için AI Ayarları bölümünden ücretsiz Gemini veya Groq API anahtarı girin. İsterseniz “Sadece Yerel (API’siz)” modunu seçerek anahtar olmadan da devam edebilirsiniz.'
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

    const isLocalOnly = runMode === 'local_only';
    const activeRunModeLabel =
      DIRECTOR_RUN_MODES.find((m) => m.id === runMode)?.label ?? 'Hibrit (Kod + AI)';
    const runTranscriber =
      selectedAudioIds.length > 0 && (isLocalOnly || transcriberEnabled);
    const runClipExtractor =
      selectedVisualIds.length > 0 && (isLocalOnly || clipExtractorEnabled);
    const initialPhase = runTranscriber
      ? 'transcribing'
      : runClipExtractor
        ? 'clip_extracting'
        : isLocalOnly || designerEnabled
          ? 'designing'
          : 'planning';
    const initialAgent: AgentId = runTranscriber
      ? 'transcriber'
      : runClipExtractor
        ? 'clipExtractor'
        : isLocalOnly || designerEnabled
          ? 'designer'
          : 'director';

    const initAgentNotes: Partial<Record<AgentId, string>> = {};
    const initHandoffNotes: string[] = [];
    if (isLocalOnly) {
      initHandoffNotes.push(
        'Sadece Yerel (API’siz) mod aktif — tüm analiz, planlama ve denetim cihaz içinde çevrimdışı yürütülecek.'
      );
    } else {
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
    }

    setPhase(initialPhase);
    setDisplayPercent(4);
    setProgress({
      phase: initialPhase,
      activeAgent: initialAgent,
      runMode,
      runModeLabel: activeRunModeLabel,
      activePoolProviderLabel: isLocalOnly ? '0 API — Çevrimdışı' : undefined,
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
        designer: !isLocalOnly && !designerEnabled
          ? 'delegated'
          : !runTranscriber && !runClipExtractor
            ? 'active'
            : 'waiting',
        qaInspector: isLocalOnly || qaInspectorEnabled ? 'waiting' : 'delegated',
        copywriter: isLocalOnly || copywriterEnabled ? 'waiting' : 'delegated',
        director:
          !runTranscriber && !runClipExtractor && (isLocalOnly || !designerEnabled)
            ? 'active'
            : 'waiting',
      },
      agentNotes: initAgentNotes,
      handoffNotes: initHandoffNotes,
      message: isLocalOnly
        ? 'Yerel çevrimdışı kurgu başlatılıyor...'
        : runTranscriber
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
      const effectiveGroqFallback = isLocalOnly
        ? ''
        : resolveAgentCredential('transcriber', agentConfigs, false, undefined, apiPool)?.apiKey || '';
      const effectiveGeminiFallback = isLocalOnly
        ? ''
        : apiPool.find((e) => e.enabled && e.provider === 'gemini')?.apiKey || '';

      const result = await runAIDirectorPipeline(mediaItems, {
        prompt,
        videoStyle,
        runMode,
        format: targetFormat,
        primaryProvider: agentConfigs.director.provider,
        allowFallback,
        groqApiKey: effectiveGroqFallback,
        geminiApiKey: effectiveGeminiFallback,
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
        onApplyPlan(result, { applyPalette: Boolean(result.recommendedPaletteId) });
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
    const dimText = item.width && item.height ? `${item.width}×${item.height}` : '';

    return (
      <div
        key={item.id}
        className={`rounded-xl border p-3 transition-colors ${
          selected
            ? 'bg-[#151A26] border-white/[0.08]'
            : 'bg-[#0B0E15] border-white/[0.04] opacity-60'
        }`}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => handleToggleMedia(item.id)}
            aria-label={selected ? 'Kurgudan çıkar' : 'Kurguya ekle'}
            className={`mt-1 w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              selected
                ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                : 'bg-[#0B0E15] border-white/[0.2] text-transparent hover:border-white/[0.4]'
            }`}
          >
            <Check className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setPreviewMediaId(item.id)}
            title={item.kind === 'audio' ? 'Sesi Dinle ve İsimlendir' : 'Önizle ve İsimlendir'}
            aria-label={item.kind === 'audio' ? 'Sesi Dinle' : 'Medyayı Önizle'}
            className="group relative w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-[#0B0E15] border border-white/[0.08] hover:border-[#3B82F6]/60 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer transition-colors"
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
                <video
                  src={item.url}
                  muted
                  playsInline
                  preload="metadata"
                  className="w-full h-full object-cover"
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
                <span className="px-2 py-0.5 rounded-md bg-[#3B82F6]/20 text-[#93C5FD] text-[10px] font-mono font-semibold tabular-nums shrink-0">
                  #{orderIdx + 1}
                </span>
              )}
              <input
                type="text"
                value={meta?.displayName ?? item.name}
                onChange={(e) => handleUpdateNote(item.id, { displayName: e.target.value })}
                aria-label="Dosya görünen adı"
                placeholder={item.name}
                className="flex-1 min-w-0 min-h-[38px] bg-[#0B0E15] border border-white/[0.08] focus:border-[#3B82F6] rounded-lg px-3 py-1.5 text-xs font-medium text-[#F4F6FA] outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => setPreviewMediaId(item.id)}
                title={item.kind === 'audio' ? 'Sesi Dinle ve Düzenle' : 'Büyüt ve İncele'}
                aria-label={item.kind === 'audio' ? 'Sesi Dinle' : 'Görseli / Videoyu Aç'}
                className="min-h-[38px] px-3 rounded-lg inline-flex items-center gap-1.5 bg-[#0B0E15] border border-white/[0.08] hover:border-[#3B82F6]/50 text-xs font-semibold text-[#93C5FD] hover:text-white transition-colors shrink-0 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{item.kind === 'audio' ? 'Dinle' : 'Bak'}</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteMedia(item.id)}
                title="Dosyayı Sil"
                aria-label="Dosyayı Sil"
                className="w-9 h-9 rounded-lg inline-flex items-center justify-center bg-[#0B0E15] border border-white/[0.06] text-[#8792A8] hover:text-[#FCA5A5] hover:bg-[#EF4444]/12 hover:border-[#EF4444]/30 transition-colors shrink-0 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono text-[#8792A8]">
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
                      : 'bg-[#0B0E15] border-white/[0.08] text-[#94A3B8] hover:text-white'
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
              className="w-full min-h-[38px] bg-[#0B0E15] border border-white/[0.07] focus:border-[#3B82F6] rounded-lg px-3 py-1.5 text-xs text-[#CBD5E1] placeholder:text-[#64748B] outline-none transition-colors"
            />
          </div>
        </div>
      </div>
    );
  };

  const isFullscreenProgress = view === 'studio' && isBusy;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center ${
        isFullscreenProgress
          ? 'bg-[#090C11] p-0'
          : 'bg-black/80 p-2 sm:p-4'
      }`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-director-title"
    >
      <div
        className={`flex flex-col overflow-hidden ${
          isFullscreenProgress
            ? 'w-full h-full max-w-none max-h-none rounded-none border-0 bg-[#090C11]'
            : 'w-full max-w-4xl max-h-[94dvh] rounded-2xl bg-[#0F131C] border border-white/[0.08] shadow-[0_32px_96px_rgba(0,0,0,0.85)]'
        }`}
      >
        {/* Hidden multi-file uploader */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="audio/*,image/*,video/*,.mp3,.wav,.m4a,.ogg,.png,.jpg,.jpeg,.webp,.mp4,.webm"
          className="hidden"
          onChange={handleFileChange}
        />

        {/* Header */}
        <div className="shrink-0 px-4 sm:px-6 py-3.5 border-b border-white/[0.08] bg-[#0F131C] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[#3B82F6]/15 border border-[#3B82F6]/30 flex items-center justify-center shrink-0 text-[#60A5FA]">
              <Sparkles className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 id="ai-director-title" className="font-display text-sm sm:text-base font-bold text-[#F4F6FA] truncate">
                AI 6 Ajanlı Kurgu Stüdyosu
              </h2>
              <p className="text-[11px] text-[#8792A8] truncate">
                {activeAgentCount}/6 Ajan Aktif · {totalCatalogCount} şablon hazır
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCloseSafe}
              aria-label="Kapat"
              className="w-11 h-11 inline-flex items-center justify-center rounded-xl bg-[#151A26] border border-white/[0.08] text-[#94A3B8] hover:text-white hover:border-white/[0.16] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Clean 2-tab segmented navigation strip */}
        {!isBusy && (
          <div className="shrink-0 px-4 sm:px-6 py-2.5 border-b border-white/[0.08] bg-[#0F131C]">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0B0E15] border border-white/[0.08]">
              <button
                type="button"
                onClick={() => setView('studio')}
                className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  view === 'studio'
                    ? 'bg-[#1D2536] text-[#F4F6FA] shadow-sm'
                    : 'text-[#8792A8] hover:text-[#E2E8F0]'
                }`}
              >
                <Wand2 className="w-4 h-4 text-[#60A5FA] shrink-0" />
                <span className="truncate">Kurgu Stüdyosu</span>
              </button>
              <button
                type="button"
                onClick={() => setView('settings')}
                className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-3 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  view === 'settings'
                    ? 'bg-[#1D2536] text-[#F4F6FA] shadow-sm'
                    : 'text-[#8792A8] hover:text-[#E2E8F0]'
                }`}
              >
                <KeyRound className="w-4 h-4 shrink-0" />
                <span className="truncate">API Havuzu &amp; Ajanlar</span>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    enabledGeminiCount > 0 && enabledGroqCount > 0
                      ? 'bg-[#22C55E]'
                      : hasAnyDirectorKey
                        ? 'bg-[#F59E0B]'
                        : 'bg-[#EF4444]'
                  }`}
                />
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div
          className={
            isFullscreenProgress
              ? 'flex-1 min-h-0 overflow-hidden'
              : 'flex-1 min-h-0 overflow-y-auto bg-[#090C11] p-4 sm:p-6 space-y-5'
          }
        >
          {/* === CENTRALIZED API POOL + AGENT CONTROLS VIEW === */}
          {view === 'settings' && (
            <div className="space-y-5">
              {/* Security & Quota Tip Banner */}
              <div className="rounded-2xl bg-[#151A26] border border-[#22C55E]/25 p-4 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-[#4ADE80] shrink-0 mt-0.5" />
                <div className="text-xs text-[#CBD5E1] leading-relaxed space-y-1">
                  <p>
                    Tüm API anahtarları <strong className="text-[#F4F6FA]">yalnızca bu cihazda yerel saklanır</strong>, ekranda maskeli gösterilir ve kaynak koda/APK’ya asla gömülmez. Aktif olan her ajan havuzdaki tüm uyumlu ve sağlıklı anahtarları ortak kullanır.
                  </p>
                  <p className="text-[11px] text-[#94A3B8]">
                    Gerçek ek kota için anahtarların <strong className="text-[#CBD5E1]">farklı proje veya hesaplardan</strong> alınması gerekir.
                  </p>
                </div>
              </div>

              {settingsSavedMsg && (
                <div className="rounded-xl bg-[#3B82F6]/15 border border-[#3B82F6]/35 px-4 py-3 text-xs font-medium text-[#BFDBFE] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#60A5FA] shrink-0" />
                  <span>{settingsSavedMsg}</span>
                </div>
              )}

              {/* Pool Summary & Add New Key Card */}
              <div className="rounded-2xl bg-[#151A26] border border-white/[0.08] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#F4F6FA]">
                      Merkezi API Havuzu
                    </h3>
                    <p className="text-xs text-[#8792A8] mt-0.5">
                      Ses Çözümleyici yalnızca Groq, diğer aşamalar Gemini ve uyumlu yedekleri otomatik paylaşır.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums shrink-0">
                    <span className="px-2.5 py-1 rounded-lg bg-[#3B82F6]/15 border border-[#3B82F6]/30 text-[#93C5FD]">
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
                    className="sm:col-span-3 min-h-[42px] bg-[#0B0E15] border border-white/[0.08] focus:border-[#3B82F6] rounded-xl px-3 py-2 text-xs text-[#F4F6FA] placeholder:text-[#64748B] outline-none transition-colors"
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
                        className="w-full min-h-[42px] bg-[#0B0E15] border border-white/[0.08] focus:border-[#3B82F6] rounded-xl px-3 py-2 pr-10 text-xs font-mono text-[#F4F6FA] placeholder:text-[#64748B] outline-none transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setRevealNewPoolKey((v) => !v)}
                        aria-label={revealNewPoolKey ? 'Anahtarı gizle' : 'Anahtarı göster'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-[#8792A8] hover:text-white cursor-pointer"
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
                      className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold shrink-0 cursor-pointer transition-colors"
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

                {/* Pool Keys List */}
                <div className="space-y-2.5 pt-1">
                  {apiPool.length === 0 ? (
                    <div className="rounded-xl bg-[#0B0E15] border border-dashed border-white/[0.12] px-4 py-6 text-center text-xs text-[#8792A8]">
                      Havuzda henüz API anahtarı yok. Ücretsiz Gemini veya Groq anahtarınızı yukarıdan ekleyin.
                    </div>
                  ) : (
                    apiPool.map((entry) => {
                      const isTesting = Boolean(testingPoolKeyIds[entry.id]);
                      const healthMeta = !entry.enabled
                        ? { label: 'Pasif', cls: 'bg-white/[0.06] text-[#94A3B8] border-white/[0.1]' }
                        : isTesting
                          ? { label: 'Çalışıyor...', cls: 'bg-[#3B82F6]/15 text-[#93C5FD] border-[#3B82F6]/35' }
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
                              ? 'bg-[#0F131C] border-white/[0.08]'
                              : 'bg-[#0B0E15] border-white/[0.04] opacity-65'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2.5">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="text-xs sm:text-sm font-semibold text-[#F4F6FA] truncate max-w-[180px]">
                                {entry.label}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide ${
                                  entry.provider === 'gemini'
                                    ? 'bg-[#3B82F6]/18 text-[#93C5FD]'
                                    : 'bg-[#10B981]/18 text-[#6EE7B7]'
                                }`}
                              >
                                {entry.provider === 'gemini' ? 'Gemini' : 'Groq'}
                              </span>
                              <span className="text-[11px] font-mono text-[#8792A8]">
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
                                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-[#151A26] border border-white/[0.08] hover:border-[#3B82F6]/50 text-xs font-semibold text-[#CBD5E1] cursor-pointer disabled:opacity-50 transition-colors"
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
                                    ? 'bg-[#3B82F6] border-[#60A5FA]/60'
                                    : 'bg-[#0B0E15] border-white/[0.18]'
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
                                className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-white/[0.08] bg-[#151A26] text-[#8792A8] hover:text-[#FCA5A5] hover:bg-[#EF4444]/12 hover:border-[#EF4444]/30 cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-white/[0.06]">
                            <div className="flex items-center gap-2 text-[#8792A8] min-w-[210px] max-w-xs flex-1">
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

              {/* Compact 6-Agent Role Controls (Switches & Preferred Provider) */}
              <div className="rounded-2xl bg-[#151A26] border border-white/[0.08] p-4 sm:p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#F4F6FA]">
                    6 Ajan Görev &amp; Sağlayıcı Ayarları
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-[#8792A8]">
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
                            ? 'bg-[#0F131C] border-white/[0.08]'
                            : 'bg-[#0B0E15] border-white/[0.04] opacity-70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className={`w-6 h-6 rounded-lg border text-[11px] font-bold font-mono flex items-center justify-center shrink-0 mt-0.5 ${
                                isEnabled
                                  ? 'bg-[#3B82F6]/18 border-[#3B82F6]/35 text-[#93C5FD]'
                                  : 'bg-white/[0.04] border-white/[0.08] text-[#64748B]'
                              }`}
                            >
                              {def.order}
                            </span>
                            <div className="min-w-0">
                              <h4 className="text-xs sm:text-sm font-semibold text-[#F4F6FA] truncate">
                                {def.shortName}
                              </h4>
                              <p className="text-[11px] text-[#8792A8] leading-snug line-clamp-2 mt-0.5">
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
                                  ? 'bg-[#3B82F6] border-[#60A5FA]/60'
                                  : 'bg-[#0B0E15] border-white/[0.18]'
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
                            <div className="flex items-center p-0.5 rounded-lg bg-[#0B0E15] border border-white/[0.08] shrink-0">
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
                                        ? 'bg-[#1D2536] text-[#F4F6FA]'
                                        : 'text-[#8792A8] hover:text-[#CBD5E1]'
                                    }`}
                                  >
                                    {prov === 'gemini' ? 'Gemini' : 'Groq'}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="px-2.5 py-1 rounded-lg bg-[#0B0E15] border border-white/[0.08] text-[11px] font-semibold text-[#6EE7B7] shrink-0">
                              Groq Whisper
                            </span>
                          )}

                          <span
                            className={`text-[10px] font-mono px-2 py-0.5 rounded-md shrink-0 ${
                              badge.status === 'own'
                                ? 'bg-[#22C55E]/15 text-[#4ADE80]'
                                : badge.status === 'fallback'
                                  ? 'bg-[#3B82F6]/15 text-[#93C5FD]'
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
                  className="w-full rounded-xl bg-[#0F131C] border border-white/[0.08] hover:border-white/[0.16] p-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                >
                  <span className="text-xs text-[#CBD5E1] leading-relaxed">
                    Tercih edilen sağlayıcıdaki tüm anahtarlar limite girerse veya hata verirse (Whisper hariç) havuzdaki diğer uyumlu sağlayıcının sağlıklı anahtarlarına otomatik geç
                  </span>
                  <span
                    aria-hidden="true"
                    className={`relative w-11 h-6 rounded-full border transition-colors shrink-0 ${
                      allowFallback
                        ? 'bg-[#3B82F6] border-[#60A5FA]/60'
                        : 'bg-[#0B0E15] border-white/[0.18]'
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
              <div className="rounded-2xl bg-[#151A26] border border-[#F87171]/30 p-5 flex items-start gap-3.5">
                <span className="w-10 h-10 rounded-xl bg-[#F87171]/15 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5 text-[#FCA5A5]" />
                </span>
                <div className="space-y-1.5 min-w-0">
                  <h3 className="font-display text-sm font-bold text-[#F4F6FA]">Kurgu Oluşturulamadı</h3>
                  <p className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed">
                    {errorMessage}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setView('settings')}
                  className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#151A26] border border-white/[0.08] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:border-white/[0.16] cursor-pointer transition-colors"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>AI Ayarlarını Aç</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPhase('idle')}
                  className="min-h-[44px] px-4 rounded-xl bg-[#151A26] border border-white/[0.08] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:border-white/[0.16] cursor-pointer transition-colors"
                >
                  Düzenlemeye Dön
                </button>
                <button
                  type="button"
                  onClick={handleStartGenerate}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Tekrar Dene</span>
                </button>
              </div>
            </div>
          )}

          {/* === MAIN SETUP VIEW (3 Clean Numbered Cards) === */}
          {view === 'studio' && phase === 'idle' && (
            <div className="space-y-4">
              {/* Card 1: Run Mode Selector (Persisted) */}
              <section className="rounded-2xl bg-[#151A26] border border-white/[0.08] p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#F4F6FA]">
                    1. Çalışma Modu
                  </h3>
                  {runMode === 'local_only' && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#10B981]/15 border border-[#10B981]/30 text-[11px] font-semibold text-[#6EE7B7]">
                      <WifiOff className="w-3.5 h-3.5" />
                      <span>API gerekmez · Çevrimdışı</span>
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {DIRECTOR_RUN_MODES.map((mode) => {
                    const selected = runMode === mode.id;
                    const Icon =
                      mode.id === 'hybrid'
                        ? Cpu
                        : mode.id === 'full_ai'
                          ? Sparkles
                          : WifiOff;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setRunMode(mode.id)}
                        className={`text-left rounded-xl p-3.5 border transition-colors cursor-pointer space-y-1.5 min-h-[76px] ${
                          selected
                            ? mode.id === 'local_only'
                              ? 'bg-[#10B981]/12 border-[#10B981]/60 text-white'
                              : mode.id === 'full_ai'
                                ? 'bg-[#8B5CF6]/12 border-[#8B5CF6]/60 text-white'
                                : 'bg-[#3B82F6]/15 border-[#3B82F6]/65 text-white'
                            : 'bg-[#0B0E15] border-white/[0.08] text-[#CBD5E1] hover:border-white/[0.16]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                selected
                                  ? mode.id === 'local_only'
                                    ? 'text-[#34D399]'
                                    : mode.id === 'full_ai'
                                      ? 'text-[#C4B5FD]'
                                      : 'text-[#60A5FA]'
                                  : 'text-[#8792A8]'
                              }`}
                            />
                            <span className="text-xs sm:text-sm font-bold truncate">{mode.label}</span>
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                              selected
                                ? mode.id === 'local_only'
                                  ? 'bg-[#10B981]/25 text-[#6EE7B7]'
                                  : mode.id === 'full_ai'
                                    ? 'bg-[#8B5CF6]/25 text-[#DDD6FE]'
                                    : 'bg-[#3B82F6]/25 text-[#93C5FD]'
                                : 'bg-white/[0.06] text-[#94A3B8]'
                            }`}
                          >
                            {mode.badge}
                          </span>
                        </div>
                        <p className="text-[11px] leading-snug text-[#94A3B8]">
                          {mode.shortDesc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Quick missing-key banner (hidden in local_only offline mode) */}
              {runMode !== 'local_only' && (!hasAnyDirectorKey || needsGroqInfo) && (
                <button
                  type="button"
                  onClick={() => setView('settings')}
                  className="w-full text-left rounded-2xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F59E0B]/15 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <KeyRound className="w-4 h-4 text-[#FBBF24] shrink-0" />
                    <span className="text-xs text-[#FDE68A] leading-relaxed">
                      {!hasAnyDirectorKey
                        ? runMode === 'hybrid'
                          ? 'API anahtarı henüz eklenmemiş. Hibrit mod yerel ajanlarla başlayabilir; AI desteği için ücretsiz Gemini ve/veya Groq anahtarı ekle.'
                          : 'Tam AI modu için AI Ayarları bölümünden ücretsiz Gemini ve/veya Groq API anahtarı ekle.'
                        : 'Groq anahtarı girilmediği için ses çözümleme adımı otomatik atlanır (istersen şimdi ekleyebilir veya Ses Çözümleyiciyi kapatabilirsin).'}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-[#FBBF24] shrink-0 whitespace-nowrap">Ayarla →</span>
                </button>
              )}

              {/* Card 2: Sources */}
              <section className="rounded-2xl bg-[#151A26] border border-white/[0.08] p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-bold text-[#F4F6FA]">
                      2. Kaynaklar (Ses · Görsel · Video)
                    </h3>
                    <p className="text-xs text-[#8792A8] mt-0.5">
                      Orijinal dosyalarına dokunulmaz; adını netleştirip kısa not ekleyebilirsin.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl bg-[#0B0E15] hover:bg-[#1D2536] border border-white/[0.1] text-xs font-semibold text-[#F4F6FA] cursor-pointer shrink-0 transition-colors"
                  >
                    <Upload className="w-4 h-4 text-[#60A5FA]" />
                    <span>Dosya Ekle</span>
                  </button>
                </div>

                {mediaItems.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full rounded-xl border border-dashed border-white/[0.14] hover:border-[#3B82F6]/60 bg-[#0B0E15] py-8 px-4 flex flex-col items-center justify-center text-center gap-2 transition-colors cursor-pointer"
                  >
                    <span className="w-11 h-11 rounded-xl bg-[#3B82F6]/15 text-[#60A5FA] flex items-center justify-center">
                      <Upload className="w-5 h-5" />
                    </span>
                    <div className="text-sm font-semibold text-[#E2E8F0]">
                      Sınırsız ses, görsel ve video seç
                    </div>
                    <div className="text-xs text-[#8792A8]">
                      MP3, WAV, M4A · PNG, JPG, WEBP · MP4, WEBM
                    </div>
                  </button>
                ) : (
                  <div className="space-y-4">
                    {audioItems.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#10B981]">
                          <span>Ses Dosyaları ({selectedAudioIds.length}/{audioItems.length})</span>
                          <div className="flex items-center gap-3 text-[#8792A8]">
                            {audioItems.length >= 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleGroupSelection(
                                    audioItems,
                                    selectedAudioIds.length < audioItems.filter((a) => a.id !== bgMusicMediaId).length
                                  )
                                }
                                className="normal-case tracking-normal font-semibold text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer min-h-[28px]"
                              >
                                {selectedAudioIds.length < audioItems.filter((a) => a.id !== bgMusicMediaId).length
                                  ? 'Tümünü Seç'
                                  : 'Seçimi Kaldır'}
                              </button>
                            )}
                            <span className="normal-case tracking-normal">Sırayla dizilir</span>
                          </div>
                        </div>
                        <div className="space-y-2.5">
                          {audioItems.map((item) => {
                            const orderIdx = selectedAudioIds.indexOf(item.id);
                            return renderMediaRow(item, orderIdx >= 0 ? orderIdx : undefined);
                          })}
                        </div>
                      </div>
                    )}

                    {visualItems.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#60A5FA]">
                          <span>Görsel &amp; Videolar ({selectedVisualIds.length}/{visualItems.length})</span>
                          <div className="flex items-center gap-3 text-[#8792A8]">
                            {visualItems.length >= 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleGroupSelection(
                                    visualItems,
                                    selectedVisualIds.length < visualItems.length
                                  )
                                }
                                className="normal-case tracking-normal font-semibold text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer min-h-[28px]"
                              >
                                {selectedVisualIds.length < visualItems.length
                                  ? 'Tümünü Seç'
                                  : 'Seçimi Kaldır'}
                              </button>
                            )}
                            <span className="normal-case tracking-normal">Açıp inceleyebilirsin</span>
                          </div>
                        </div>
                        <div className="space-y-2.5">
                          {visualItems.map((item) => renderMediaRow(item))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Card 3: Edit Prompt & Style */}
              <section className="rounded-2xl bg-[#151A26] border border-white/[0.08] p-4 sm:p-5 space-y-3.5">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#F4F6FA]">
                    3. Kurgu Promptu ve Tarz
                  </h3>
                  <p className="text-xs text-[#8792A8] mt-0.5">
                    Videonun nasıl kurgulanacağını anlat; istersen toplam süreyi veya sahne sürelerini belirt.
                  </p>
                </div>

                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={4}
                  placeholder="Ör: Enerjik bir oyun devlog videosu yap. Açılış kancası 2.5 sn olsun, oynanış klibini uzun tut, hata anında uyarı kartı kullan..."
                  className="w-full rounded-xl bg-[#0B0E15] border border-white/[0.08] focus:border-[#3B82F6] p-3.5 text-xs sm:text-sm text-[#F4F6FA] placeholder:text-[#64748B] outline-none resize-y leading-relaxed transition-colors"
                />

                {!prompt.trim() && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-[#64748B] mr-0.5">Örnekler:</span>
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
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-[#0B0E15] hover:bg-[#1D2536] border border-white/[0.08] text-[11px] font-medium text-[#CBD5E1] hover:text-white transition-colors cursor-pointer"
                      >
                        + {ex.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {DIRECTOR_VIDEO_STYLES.map((st) => {
                    const active = videoStyle === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setVideoStyle(st.id)}
                        className={`text-left p-3 rounded-xl border transition-colors cursor-pointer min-h-[64px] ${
                          active
                            ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-white'
                            : 'bg-[#0B0E15] border-white/[0.08] text-[#CBD5E1] hover:border-white/[0.16]'
                        }`}
                      >
                        <div className="text-xs font-bold leading-snug">{st.label}</div>
                        <div className="mt-0.5 text-[11px] text-[#8792A8] leading-snug">
                          {st.shortDesc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center p-1 rounded-xl bg-[#0B0E15] border border-white/[0.08]">
                    {(['16:9', '9:16'] as VideoFormat[]).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setTargetFormat(fmt)}
                        className={`min-h-[38px] px-3.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          targetFormat === fmt
                            ? 'bg-[#1D2536] text-[#F4F6FA]'
                            : 'text-[#8792A8] hover:text-[#E2E8F0]'
                        }`}
                      >
                        {fmt === '16:9' ? '16:9 YouTube' : '9:16 Shorts'}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
                    <span>Ana Yönetmen:</span>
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
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#0B0E15] border border-white/[0.08] text-xs font-semibold text-[#CBD5E1] hover:border-white/[0.16] cursor-pointer transition-colors"
                    >
                      {agentConfigs.director.provider === 'gemini' ? 'Gemini (Önerilen)' : 'Groq'}
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="shrink-0 px-4 sm:px-6 py-3.5 border-t border-white/[0.08] bg-[#0F131C] flex flex-wrap items-center justify-between gap-2.5">
          {view === 'settings' ? (
            <>
              <button
                type="button"
                onClick={() => setView('studio')}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#151A26] border border-white/[0.08] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:border-white/[0.16] cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kurguya Dön</span>
              </button>
              <button
                type="button"
                onClick={handleSaveApiSettings}
                className="inline-flex items-center gap-2 min-h-[46px] px-6 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold cursor-pointer transition-colors"
              >
                <Check className="w-4 h-4" />
                <span>Ayarları Kaydet</span>
              </button>
            </>
          ) : isBusy ? (
            <>
              <div className="min-w-0 flex-1 text-xs text-[#94A3B8] truncate">
                {phase === 'ready'
                  ? 'Kurgu %100 tamamlandı — otomatik indirme olmadan düzenlenebilir stüdyo açılıyor...'
                  : finishEarlyTriggered
                    ? 'Mevcut en iyi plan Ana Kurgu Yönetmenine aktarılıyor...'
                    : `${progress?.message || 'Kurgu işleniyor'} · Tamamlanınca doğrudan Wero Studio düzenleme ekranında açılır.`}
              </div>
              {phase !== 'ready' && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {progress?.canFinishEarly && (
                    <button
                      type="button"
                      disabled={finishEarlyTriggered}
                      onClick={handleFinishWithBestPlan}
                      className="min-h-[44px] px-4 rounded-xl bg-[#10B981]/20 hover:bg-[#10B981]/30 border border-[#10B981]/50 text-xs sm:text-sm font-semibold text-[#6EE7B7] cursor-pointer disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      {finishEarlyTriggered ? 'Yönetmene Geçiliyor...' : 'Mevcut En İyi Planla Bitir'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="min-h-[44px] px-4 rounded-xl bg-[#151A26] border border-white/[0.08] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:border-white/[0.16] cursor-pointer whitespace-nowrap transition-colors"
                  >
                    İptal
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <span className="text-xs font-mono tabular-nums text-[#8792A8]">
                {selectedAudioIds.length} ses
                {bgMusicMediaId ? ' · 1 müzik' : ''} · {selectedVisualIds.length} görsel/video
              </span>
              <button
                type="button"
                onClick={handleStartGenerate}
                className={`inline-flex items-center justify-center gap-2 min-h-[46px] px-6 rounded-xl text-white text-xs sm:text-sm font-semibold cursor-pointer transition-colors ${
                  runMode === 'local_only'
                    ? 'bg-[#10B981] hover:bg-[#059669] shadow-[0_2px_14px_rgba(16,185,129,0.3)]'
                    : 'bg-[#3B82F6] hover:bg-[#2563EB] shadow-[0_2px_14px_rgba(59,130,246,0.3)]'
                }`}
              >
                {runMode === 'local_only' ? (
                  <Cpu className="w-4 h-4" />
                ) : (
                  <Wand2 className="w-4 h-4" />
                )}
                <span>
                  {runMode === 'local_only'
                    ? 'Yerel Kurguyu Başlat'
                    : 'AI ile Kurguyu Oluştur'}
                </span>
              </button>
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
            className="w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-2xl bg-[#0F131C] border border-white/[0.12] shadow-[0_32px_96px_rgba(0,0,0,0.9)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Lightbox Header */}
            <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] bg-[#0F131C] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#F4F6FA] truncate">
                  <span>
                    {previewMediaItem.kind === 'audio'
                      ? 'Ses Önizleme'
                      : previewMediaItem.kind === 'video'
                        ? 'Video Önizleme'
                        : 'Görsel Önizleme'}
                  </span>
                  {previewOrderedItems.length > 1 && previewIndex >= 0 && (
                    <span className="text-[11px] font-mono text-[#8792A8]">
                      ({previewIndex + 1}/{previewOrderedItems.length})
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-[#8792A8] truncate">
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
                      className="w-9 h-9 rounded-lg bg-[#151A26] border border-white/[0.08] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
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
                      className="w-9 h-9 rounded-lg bg-[#151A26] border border-white/[0.08] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewMediaId(null)}
                  aria-label="Önizlemeyi kapat"
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-[#8792A8] hover:text-white hover:bg-[#1E2431] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Lightbox Media Stage (Unmodified Original Quality) */}
            <div className="flex-1 min-h-[200px] bg-[#06080D] flex items-center justify-center p-3 sm:p-4 overflow-hidden">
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
                <div className="w-full max-w-md py-6 px-4 rounded-2xl bg-[#151A26] border border-white/[0.08] flex flex-col items-center gap-4 text-center">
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
            <div className="shrink-0 p-4 border-t border-white/[0.08] bg-[#151A26] space-y-3">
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
                    className="w-full min-h-[40px] bg-[#0B0E15] border border-white/[0.08] focus:border-[#3B82F6] rounded-xl px-3 py-2 text-xs font-medium text-[#F4F6FA] outline-none"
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
                    className="w-full min-h-[40px] bg-[#0B0E15] border border-white/[0.08] focus:border-[#3B82F6] rounded-xl px-3 py-2 text-xs text-[#CBD5E1] placeholder:text-[#64748B] outline-none"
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
                        ? 'bg-[#3B82F6]/15 border-[#3B82F6]/50 text-[#93C5FD]'
                        : 'bg-[#0B0E15] border-white/[0.08] text-[#94A3B8]'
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
                          : 'bg-[#0B0E15] border-white/[0.08] text-[#94A3B8] hover:text-white'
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
                  className="min-h-[40px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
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
