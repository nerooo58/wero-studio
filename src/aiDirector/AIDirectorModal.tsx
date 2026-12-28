import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Music,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { formatTime } from '../engine/easing';
import { MediaItem, VideoFormat } from '../types';
import { getTotalCatalogTemplateCount } from './catalogSummary';
import { runAIDirectorPipeline } from './directorEngine';
import { SubtitleSegment } from '../subtitles/types';
import {
  buildAgentCredentialPool,
  clearAgentKey,
  getAgentKeyBadgeInfo,
  hasAnyConfiguredKey,
  isAgentEnabled,
  loadAgentConfigs,
  loadDirectorMediaNotes,
  loadDirectorPrefs,
  resolveAgentCredential,
  saveAllAgentConfigs,
  saveDirectorMediaNotes,
  saveDirectorPrefs,
} from './settings';
import {
  AGENT_DEFINITIONS,
  AgentConfigsMap,
  AgentId,
  AgentRunStatus,
  AudioTranscriptEntry,
  DIRECTOR_VIDEO_STYLES,
  DirectorMediaNote,
  DirectorPhase,
  DirectorPlanResult,
  DirectorProgressUpdate,
  DirectorProvider,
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

  // Per-agent device-only API keys & providers (never embedded in source/APK)
  const [agentConfigs, setAgentConfigs] = useState<AgentConfigsMap>(() => loadAgentConfigs());
  const [agentDraftConfigs, setAgentDraftConfigs] = useState<AgentConfigsMap>(() =>
    loadAgentConfigs()
  );
  const [revealedAgentKeys, setRevealedAgentKeys] = useState<Partial<Record<AgentId, boolean>>>(
    {}
  );
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string>('');

  // Preferences
  const initialPrefs = useMemo(() => loadDirectorPrefs(), []);
  const [prompt, setPrompt] = useState<string>(initialPrefs.prompt);
  const [videoStyle, setVideoStyle] = useState<DirectorVideoStyle>(initialPrefs.videoStyle);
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

  // Sync format & reload saved 6-agent configs when modal opens
  useEffect(() => {
    if (open) {
      setTargetFormat(currentFormat);
      const loadedAgents = loadAgentConfigs();
      setAgentConfigs(loadedAgents);
      setAgentDraftConfigs(loadedAgents);
      setPrimaryProvider(loadedAgents.director.provider);
      setSettingsSavedMsg('');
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
      primaryProvider,
      allowFallback,
    });
  }, [prompt, videoStyle, primaryProvider, allowFallback]);

  // Persist media notes automatically
  useEffect(() => {
    saveDirectorMediaNotes(mediaNotes);
  }, [mediaNotes]);

  const transcriberEnabled = isAgentEnabled('transcriber', agentConfigs);
  const clipExtractorEnabled = isAgentEnabled('clipExtractor', agentConfigs);
  const designerEnabled = isAgentEnabled('designer', agentConfigs);
  const copywriterEnabled = isAgentEnabled('copywriter', agentConfigs);
  const qaInspectorEnabled = isAgentEnabled('qaInspector', agentConfigs);
  const transcriberCred = resolveAgentCredential('transcriber', agentConfigs, false);
  const directorPool = buildAgentCredentialPool('director', agentConfigs, allowFallback);
  const directorCred = directorPool[0] ?? null;
  const hasAnyDirectorKey = Boolean(directorCred) || hasAnyConfiguredKey(agentConfigs);
  const needsGroqInfo = transcriberEnabled && selectedAudioIds.length > 0 && !transcriberCred;
  const configuredOwnKeyCount = AGENT_DEFINITIONS.filter(
    (d) => agentConfigs[d.id]?.apiKey?.trim().length > 0
  ).length;
  const activeAgentCount = AGENT_DEFINITIONS.filter((d) =>
    isAgentEnabled(d.id, agentConfigs)
  ).length;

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
      '6 ajanın açma/kapatma, sağlayıcı ve API anahtarı ayarları yalnızca bu cihaza kaydedildi.'
    );
    window.setTimeout(() => setSettingsSavedMsg(''), 3400);
  };

  const handleClearSingleAgentKey = (agentId: AgentId) => {
    const next = clearAgentKey(agentId, agentConfigs);
    setAgentConfigs(next);
    setAgentDraftConfigs((prev) => ({
      ...prev,
      [agentId]: {
        ...prev[agentId],
        apiKey: '',
      },
    }));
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

    if (!hasAnyDirectorKey) {
      setView('settings');
      setSettingsSavedMsg(
        '6 ajanlı kurguyu başlatmak için AI Ayarları bölümünden ücretsiz Gemini veya Groq API anahtarı girin.'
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
      agentStatuses: {
        transcriber:
          selectedAudioIds.length === 0
            ? 'skipped'
            : transcriberEnabled
              ? 'active'
              : 'delegated',
        clipExtractor:
          selectedVisualIds.length === 0
            ? 'skipped'
            : !clipExtractorEnabled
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
        resolveAgentCredential('transcriber', agentConfigs, false)?.apiKey || '';
      const effectiveGeminiFallback =
        agentConfigs.director.provider === 'gemini'
          ? agentConfigs.director.apiKey
          : agentConfigs.clipExtractor.provider === 'gemini'
            ? agentConfigs.clipExtractor.apiKey
            : '';

      const result = await runAIDirectorPipeline(mediaItems, {
        prompt,
        videoStyle,
        format: targetFormat,
        primaryProvider: agentConfigs.director.provider,
        allowFallback,
        groqApiKey: effectiveGroqFallback,
        geminiApiKey: effectiveGeminiFallback,
        agentConfigs,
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
        agentStatuses: lastProgressSnapshot?.agentStatuses,
        agentNotes: lastProgressSnapshot?.agentNotes,
        handoffNotes: result.handoffNotes ?? lastProgressSnapshot?.handoffNotes,
        message: 'Hazır',
        detail: `${result.stats.sceneCount} sahne oluşturuldu, stüdyo açılıyor...`,
        percent: 100,
      });

      // Brief 100% beat, then save to Önceki Videolarım and open directly in Studio editor (NO auto-export)
      window.setTimeout(() => {
        if (controller.signal.aborted) return;
        onApplyPlan(result, { applyPalette: Boolean(result.recommendedPaletteId) });
        setPhase('idle');
        setProgress(null);
        setDisplayPercent(0);
        setFinishEarlyTriggered(false);
        onClose();
      }, 420);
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
            ? 'bg-[#141923] border-white/[0.1]'
            : 'bg-[#0D1016] border-white/[0.05] opacity-60'
        }`}
      >
        <div className="flex items-start gap-2.5">
          <button
            type="button"
            onClick={() => handleToggleMedia(item.id)}
            aria-label={selected ? 'Kurgudan çıkar' : 'Kurguya ekle'}
            className={`mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              selected
                ? 'bg-[#3B82F6] border-[#3B82F6] text-white'
                : 'bg-[#0B0D12] border-white/[0.18] text-transparent hover:border-white/[0.35]'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setPreviewMediaId(item.id)}
            title={item.kind === 'audio' ? 'Sesi Dinle ve İsimlendir' : 'Önizle ve İsimlendir'}
            aria-label={item.kind === 'audio' ? 'Sesi Dinle' : 'Medyayı Önizle'}
            className="group relative w-14 h-14 rounded-lg bg-[#0B0D12] border border-white/[0.1] hover:border-[#3B82F6]/60 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            {item.kind === 'audio' ? (
              <div className="flex flex-col items-center justify-center gap-0.5 text-[#60A5FA]">
                <Music className="w-5 h-5" />
                <span className="text-[9px] font-semibold text-[#94A3B8] group-hover:text-white">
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
                  <span className="w-6 h-6 rounded-full bg-black/70 border border-white/25 flex items-center justify-center text-white">
                    <Play className="w-3 h-3 fill-current ml-0.5" />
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
                <span className="px-1.5 py-0.5 rounded-md bg-[#3B82F6]/20 text-[#93C5FD] text-[10px] font-mono tabular-nums shrink-0">
                  #{orderIdx + 1}
                </span>
              )}
              <input
                type="text"
                value={meta?.displayName ?? item.name}
                onChange={(e) => handleUpdateNote(item.id, { displayName: e.target.value })}
                aria-label="Dosya görünen adı"
                placeholder={item.name}
                className="flex-1 min-w-0 bg-[#0B0D12] border border-white/[0.08] focus:border-[#3B82F6] rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#F4F6FA] outline-none"
              />
              <button
                type="button"
                onClick={() => setPreviewMediaId(item.id)}
                title={item.kind === 'audio' ? 'Sesi Dinle ve Düzenle' : 'Büyüt ve İncele'}
                aria-label={item.kind === 'audio' ? 'Sesi Dinle' : 'Görseli / Videoyu Aç'}
                className="min-h-[32px] px-2.5 rounded-lg inline-flex items-center gap-1 bg-[#0B0D12] border border-white/[0.09] hover:border-[#3B82F6]/50 text-[11px] font-semibold text-[#93C5FD] hover:text-white transition-colors shrink-0 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{item.kind === 'audio' ? 'Dinle' : 'Bak'}</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteMedia(item.id)}
                title="Dosyayı Sil"
                aria-label="Dosyayı Sil"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#8792A8] hover:text-[#FCA5A5] hover:bg-[#F87171]/10 transition-colors shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono text-[#8792A8]">
                {ext && (
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[#CBD5E1]">
                    .{ext}
                  </span>
                )}
                <span>
                  {item.kind === 'audio' ? 'Ses' : item.kind === 'video' ? 'Video' : 'Görsel'}
                </span>
                {dimText && <span className="tabular-nums">• {dimText}</span>}
                {durText && <span className="tabular-nums">• {durText}</span>}
                {item.kind === 'video' && (item.duration ?? 0) > 3600 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#F59E0B]/15 text-[#FBBF24]">
                    İlk 60 dk incelenir
                  </span>
                )}
                {sizeText && <span className="tabular-nums">• {sizeText}</span>}
              </div>

              {item.kind === 'audio' && (
                <button
                  type="button"
                  onClick={() =>
                    setBgMusicMediaId((prev) => (prev === item.id ? '' : item.id))
                  }
                  className={`min-h-[28px] px-2.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                    bgMusicMediaId === item.id
                      ? 'bg-[#10B981]/18 border-[#10B981]/50 text-[#6EE7B7]'
                      : 'bg-[#0B0D12] border-white/[0.08] text-[#94A3B8] hover:text-white'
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
              className="w-full bg-[#0B0D12] border border-white/[0.07] focus:border-[#3B82F6] rounded-lg px-2.5 py-1.5 text-xs text-[#CBD5E1] placeholder:text-[#64748B] outline-none"
            />
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-director-title"
    >
      <div className="w-full max-w-3xl max-h-[94dvh] flex flex-col rounded-2xl bg-[#11141B] border border-white/[0.1] shadow-[0_32px_96px_rgba(0,0,0,0.85)] overflow-hidden">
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
        <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-white/[0.08] bg-[#0D1016] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#3B82F6]/15 border border-[#3B82F6]/30 flex items-center justify-center shrink-0 text-[#60A5FA]">
              <Sparkles className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h2 id="ai-director-title" className="text-sm sm:text-base font-bold text-[#F4F6FA] truncate">
                AI 6 Ajanlı Kurgu Stüdyosu
              </h2>
              <p className="text-[11px] text-[#8792A8] truncate">
                Ana Kurgu Yönetmeni Merkezli • {activeAgentCount}/6 Ajan Açık • {totalCatalogCount} şablon hazır
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setView((v) => (v === 'settings' ? 'studio' : 'settings'))}
              className={`relative inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                view === 'settings'
                  ? 'bg-[#1D2433] border-[#3B82F6]/60 text-white'
                  : 'bg-[#171B24] border-white/[0.1] text-[#CBD5E1] hover:bg-[#1F2636]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">AI Ayarları</span>
              <span
                className={`w-2 h-2 rounded-full ${
                  configuredOwnKeyCount >= 6 || (Boolean(directorCred) && Boolean(transcriberCred))
                    ? 'bg-[#22C55E]'
                    : hasAnyDirectorKey
                      ? 'bg-[#F59E0B]'
                      : 'bg-[#EF4444]'
                }`}
              />
            </button>
            <button
              type="button"
              onClick={handleCloseSafe}
              aria-label="Kapat"
              className="w-9 h-9 inline-flex items-center justify-center rounded-xl text-[#8792A8] hover:text-white hover:bg-[#1E2431] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* === 6-AGENT API SETTINGS VIEW === */}
          {view === 'settings' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-[#0D1016] border border-[#22C55E]/25 p-3.5 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-[#4ADE80] shrink-0 mt-0.5" />
                <div className="text-xs text-[#CBD5E1] leading-relaxed">
                  Hiçbir API anahtarı kaynak koda veya APK içine gömülmez. Her ajan için <strong className="text-[#F4F6FA]">ayrı ücretsiz API anahtarı</strong> girip kotaları ayrı kullanabilirsin. İstersen yardımcı ajanları kapatabilirsin; kapalı ajanların görevi <strong className="text-[#F4F6FA]">Ana Kurgu Yönetmeni</strong>ne devredilir ve hata vermez.
                </div>
              </div>

              {settingsSavedMsg && (
                <div className="rounded-xl bg-[#3B82F6]/15 border border-[#3B82F6]/35 px-3.5 py-2.5 text-xs font-medium text-[#BFDBFE] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#60A5FA] shrink-0" />
                  <span>{settingsSavedMsg}</span>
                </div>
              )}

              <div className="space-y-3">
                {AGENT_DEFINITIONS.map((def) => {
                  const draft = agentDraftConfigs[def.id];
                  const isRequired = Boolean(def.required);
                  const isEnabled = isRequired ? true : draft?.enabled !== false;
                  const isRevealed = Boolean(revealedAgentKeys[def.id]);
                  const badge = getAgentKeyBadgeInfo(def.id, agentDraftConfigs, allowFallback);
                  const hasOwnDraftKey = (draft?.apiKey || '').trim().length > 0;
                  const canSwitchProvider = def.supportedProviders.length > 1;

                  return (
                    <div
                      key={def.id}
                      className={`rounded-xl border p-3.5 sm:p-4 space-y-2.5 transition-colors ${
                        isEnabled
                          ? 'bg-[#141923] border-white/[0.08]'
                          : 'bg-[#0F131A] border-white/[0.05]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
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
                            <h3
                              className={`text-xs sm:text-sm font-semibold ${
                                isEnabled ? 'text-[#F4F6FA]' : 'text-[#94A3B8]'
                              }`}
                            >
                              {def.name}
                            </h3>
                            <p className="text-[11px] text-[#8792A8] leading-snug mt-0.5">
                              {def.roleDesc}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-[10px] font-mono px-2 py-0.5 rounded-full shrink-0 ${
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
                                  : 'bg-[#0B0D12] border-white/[0.18]'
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
                      </div>

                      <div
                        className={`flex flex-wrap items-center gap-2 transition-opacity ${
                          isEnabled ? 'opacity-100' : 'opacity-55'
                        }`}
                      >
                        {canSwitchProvider ? (
                          <div className="flex items-center p-0.5 rounded-lg bg-[#0B0D12] border border-white/[0.08] shrink-0">
                            {def.supportedProviders.map((prov) => {
                              const active = draft.provider === prov;
                              return (
                                <button
                                  key={prov}
                                  type="button"
                                  onClick={() => handleUpdateAgentDraft(def.id, { provider: prov })}
                                  className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-[#1F2636] text-[#F4F6FA]'
                                      : 'text-[#8792A8] hover:text-[#CBD5E1]'
                                  }`}
                                >
                                  {prov === 'gemini' ? 'Gemini' : 'Groq'}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="px-2.5 py-1.5 rounded-lg bg-[#0B0D12] border border-white/[0.08] text-[11px] font-semibold text-[#93C5FD] shrink-0">
                            Groq Whisper
                          </span>
                        )}

                        <div className="relative flex-1 min-w-[180px]">
                          <input
                            type={isRevealed ? 'text' : 'password'}
                            value={draft.apiKey}
                            onChange={(e) =>
                              handleUpdateAgentDraft(def.id, { apiKey: e.target.value })
                            }
                            placeholder={
                              isEnabled
                                ? def.keyPlaceholderByProvider[draft.provider]
                                : 'Kapalı (isteğe bağlı yedek anahtar)'
                            }
                            autoComplete="off"
                            className="w-full bg-[#0B0D12] border border-white/[0.1] focus:border-[#3B82F6] rounded-xl px-3 py-2 pr-9 text-xs font-mono text-[#F4F6FA] outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedAgentKeys((prev) => ({
                                ...prev,
                                [def.id]: !prev[def.id],
                              }))
                            }
                            aria-label={isRevealed ? 'Anahtarı gizle' : 'Anahtarı göster'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8792A8] hover:text-white cursor-pointer"
                          >
                            {isRevealed ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>

                        {hasOwnDraftKey && (
                          <button
                            type="button"
                            onClick={() => handleClearSingleAgentKey(def.id)}
                            className="min-h-[34px] px-2.5 rounded-xl border border-white/[0.1] bg-[#0B0D12] text-[11px] font-medium text-[#FCA5A5] hover:bg-[#F87171]/10 cursor-pointer shrink-0"
                          >
                            Sil
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="rounded-xl bg-[#141923] border border-white/[0.08] p-3.5">
                <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowFallback}
                    onChange={(e) => setAllowFallback(e.target.checked)}
                    className="w-4 h-4 accent-[#3B82F6] rounded mt-0.5 shrink-0"
                  />
                  <span>
                    Bir ajanın anahtarı boşsa, kota sınırına takılırsa veya yanıt vermezse önce aynı sağlayıcıdaki diğer anahtarları, yoksa uyumlu diğer sağlayıcıyı otomatik dene
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* === 6-AGENT LIVE PROGRESS VIEW (0% -> 100%) === */}
          {view === 'studio' && isBusy && (
            <div className="py-7 sm:py-9 px-3 sm:px-4 flex flex-col items-center justify-center text-center space-y-5">
              <div
                className={`w-15 h-15 rounded-2xl border flex items-center justify-center ${
                  phase === 'ready'
                    ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#34D399]'
                    : 'bg-[#3B82F6]/15 border-[#3B82F6]/30 text-[#60A5FA]'
                }`}
              >
                {phase === 'ready' ? (
                  <CheckCircle2 className="w-7 h-7" />
                ) : (
                  <Loader2 className="w-7 h-7 animate-spin" />
                )}
              </div>

              <div className="space-y-2 max-w-lg">
                <div className="text-4xl sm:text-5xl font-extrabold font-mono tabular-nums tracking-tight text-[#F4F6FA]">
                  %{Math.max(0, Math.min(100, Math.round(displayPercent)))}
                </div>
                <h3 className="text-sm sm:text-base font-bold text-[#F4F6FA]">
                  {progress?.message || 'Kurgu hazırlanıyor...'} — %{Math.round(displayPercent)}
                </h3>
                {progress?.detail && (
                  <p className="text-xs text-[#94A3B8] leading-relaxed">{progress.detail}</p>
                )}

                {phase !== 'ready' && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1 text-[11px] font-mono tabular-nums">
                    <span className="px-2 py-0.5 rounded-md bg-[#171B24] border border-white/[0.08] text-[#CBD5E1]">
                      Geçen: {Math.floor(elapsedSec / 60)}:{String(elapsedSec % 60).padStart(2, '0')}
                    </span>
                    {progress?.qaRound !== undefined && (
                      <span className="px-2 py-0.5 rounded-md bg-[#3B82F6]/15 border border-[#3B82F6]/35 text-[#93C5FD]">
                        Denetim: Tur {Math.min(progress.qaRound, progress.maxQaRounds ?? 2)}/{progress.maxQaRounds ?? 2}
                      </span>
                    )}
                    {progress?.criticalIssueCount !== undefined && (
                      <span
                        className={`px-2 py-0.5 rounded-md border ${
                          progress.criticalIssueCount === 0
                            ? 'bg-[#10B981]/15 border-[#10B981]/35 text-[#6EE7B7]'
                            : 'bg-[#F59E0B]/15 border-[#F59E0B]/35 text-[#FDE68A]'
                        }`}
                      >
                        Kritik Hata: {progress.criticalIssueCount}
                      </span>
                    )}
                    {progress?.bestPlanScore !== undefined && (
                      <span className="px-2 py-0.5 rounded-md bg-[#171B24] border border-white/[0.08] text-[#94A3B8]">
                        Plan Skoru: {progress.bestPlanScore}/100
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="w-full max-w-lg space-y-4">
                <div className="h-3 rounded-full bg-[#1E2433] overflow-hidden border border-white/[0.06]">
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      phase === 'ready' ? 'bg-[#10B981]' : 'bg-[#3B82F6]'
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, displayPercent))}%` }}
                  />
                </div>

                {/* Live 6-Agent Team Board (Central Orchestration Flow) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
                  {[
                    { id: 'transcriber' as AgentId, step: '1. Ses Çözümleyici' },
                    { id: 'clipExtractor' as AgentId, step: '2. Kesit & İçerik Etiketleyici' },
                    { id: 'designer' as AgentId, step: '3. Kurgu Tasarımcısı' },
                    { id: 'qaInspector' as AgentId, step: '4. Kalite Kontrol & Senkron' },
                    { id: 'copywriter' as AgentId, step: '5. Metin & Kanca Yazarı' },
                    { id: 'director' as AgentId, step: '6. Ana Kurgu Yönetmeni' },
                  ].map((item) => {
                    const st: AgentRunStatus = progress?.agentStatuses?.[item.id] ?? 'waiting';
                    const agentNote = progress?.agentNotes?.[item.id];
                    const isActive = st === 'active' || progress?.activeAgent === item.id;
                    const isFinalDone =
                      st === 'done' ||
                      (phase === 'ready' && st !== 'skipped' && st !== 'delegated' && st !== 'error');
                    const statusText = isFinalDone
                      ? 'Tamam'
                      : st === 'active'
                        ? 'Çalışıyor...'
                        : st === 'delegated'
                          ? 'Devredildi'
                          : st === 'skipped'
                            ? 'Atlandı'
                            : st === 'error'
                              ? 'Hata'
                              : 'Bekliyor';

                    return (
                      <div
                        key={item.id}
                        className={`px-3 py-2 rounded-xl border text-xs transition-colors ${
                          isActive && phase !== 'ready'
                            ? 'bg-[#3B82F6]/15 border-[#3B82F6]/60 text-white'
                            : isFinalDone
                              ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#D1FAE5]'
                              : st === 'delegated'
                                ? 'bg-[#F59E0B]/10 border-[#F59E0B]/30 text-[#FDE68A]'
                                : st === 'error'
                                  ? 'bg-[#EF4444]/10 border-[#EF4444]/35 text-[#FCA5A5]'
                                  : 'bg-[#0D1016] border-white/[0.06] text-[#8792A8]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {isActive && phase !== 'ready' ? (
                              <Loader2 className="w-3.5 h-3.5 text-[#60A5FA] animate-spin shrink-0" />
                            ) : isFinalDone ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                            ) : st === 'delegated' ? (
                              <Info className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                            ) : st === 'error' ? (
                              <AlertCircle className="w-3.5 h-3.5 text-[#FCA5A5] shrink-0" />
                            ) : (
                              <span className="w-2 h-2 rounded-full bg-white/20 shrink-0 ml-0.5 mr-1" />
                            )}
                            <span className="font-semibold truncate">{item.step}</span>
                          </div>
                          <span className="text-[10px] font-mono shrink-0">{statusText}</span>
                        </div>
                        {agentNote && (
                          <p className="mt-1 pl-5 text-[10px] leading-snug opacity-85">
                            {agentNote}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {progress?.handoffNotes && progress.handoffNotes.length > 0 && (
                  <div className="rounded-xl bg-[#0D1016] border border-[#F59E0B]/25 p-3 text-left space-y-1">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#FBBF24]">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      <span>Devir & Yedek Anahtar Bilgisi</span>
                    </div>
                    {progress.handoffNotes.slice(0, 5).map((note, idx) => (
                      <p key={idx} className="text-[11px] text-[#CBD5E1] leading-snug">
                        • {note}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* === ERROR VIEW === */}
          {view === 'studio' && phase === 'error' && (
            <div className="py-6 space-y-4">
              <div className="rounded-2xl bg-[#0D1016] border border-[#F87171]/30 p-5 flex items-start gap-3.5">
                <span className="w-10 h-10 rounded-full bg-[#F87171]/15 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5 text-[#FCA5A5]" />
                </span>
                <div className="space-y-1.5 min-w-0">
                  <h3 className="text-sm font-bold text-[#F4F6FA]">Kurgu Oluşturulamadı</h3>
                  <p className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed">
                    {errorMessage}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setView('settings')}
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl bg-[#171B24] border border-white/[0.1] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>AI Ayarlarını Aç</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPhase('idle')}
                  className="min-h-[42px] px-4 rounded-xl bg-[#171B24] border border-white/[0.1] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] cursor-pointer"
                >
                  Düzenlemeye Dön
                </button>
                <button
                  type="button"
                  onClick={handleStartGenerate}
                  className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Tekrar Dene</span>
                </button>
              </div>
            </div>
          )}

          {/* === MAIN SETUP VIEW (Step 1 & Step 2) === */}
          {view === 'studio' && phase === 'idle' && (
            <div className="space-y-5">
              {/* Quick missing-key banner */}
              {(!hasAnyDirectorKey || needsGroqInfo) && (
                <button
                  type="button"
                  onClick={() => setView('settings')}
                  className="w-full text-left rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 p-3 flex items-center justify-between gap-3 hover:bg-[#F59E0B]/15 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <KeyRound className="w-4 h-4 text-[#FBBF24] shrink-0" />
                    <span className="text-xs text-[#FDE68A]">
                      {!hasAnyDirectorKey
                        ? 'Başlamak için AI Ayarları bölümünden ücretsiz Gemini ve/veya Groq API anahtarı ekle.'
                        : 'Groq anahtarı girilmediği için ses çözümleme adımı otomatik atlanır (istersen şimdi ekleyebilir veya Ses Çözümleyiciyi kapatabilirsin).'}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-[#FBBF24] shrink-0">Ayarla →</span>
                </button>
              )}

              {/* STEP 1: Sources */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#F4F6FA]">
                      1. Kaynakları Ekle (Ses + Görsel + Video)
                    </h3>
                    <p className="text-xs text-[#8792A8]">
                      Dosyaların hiç değiştirilmeden saklanır; adlarını netleştirip kısa not ekleyebilirsin.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#1D2433] hover:bg-[#273146] border border-white/[0.1] text-xs font-semibold text-[#F4F6FA] cursor-pointer shrink-0"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#60A5FA]" />
                    <span>Dosya Ekle</span>
                  </button>
                </div>

                {mediaItems.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full rounded-2xl border border-dashed border-white/[0.16] hover:border-[#3B82F6]/60 bg-[#0D1016] py-7 px-4 flex flex-col items-center justify-center text-center gap-2 transition-colors cursor-pointer"
                  >
                    <span className="w-10 h-10 rounded-xl bg-[#3B82F6]/15 text-[#60A5FA] flex items-center justify-center">
                      <Upload className="w-5 h-5" />
                    </span>
                    <div className="text-xs sm:text-sm font-semibold text-[#E2E8F0]">
                      Sınırsız ses, görsel ve video seç
                    </div>
                    <div className="text-[11px] text-[#8792A8]">
                      MP3, WAV, M4A • PNG, JPG, WEBP • MP4, WEBM
                    </div>
                  </button>
                ) : (
                  <div className="space-y-3">
                    {audioItems.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#8792A8]">
                          <span>Ses Dosyaları ({selectedAudioIds.length}/{audioItems.length})</span>
                          <div className="flex items-center gap-3">
                            {audioItems.length >= 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleGroupSelection(
                                    audioItems,
                                    selectedAudioIds.length < audioItems.filter((a) => a.id !== bgMusicMediaId).length
                                  )
                                }
                                className="normal-case tracking-normal font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
                              >
                                {selectedAudioIds.length < audioItems.filter((a) => a.id !== bgMusicMediaId).length
                                  ? 'Tümünü Seç'
                                  : 'Seçimi Kaldır'}
                              </button>
                            )}
                            <span>Sırayla dizilir</span>
                          </div>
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
                        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#8792A8]">
                          <span>Görsel & Videolar ({selectedVisualIds.length}/{visualItems.length})</span>
                          <div className="flex items-center gap-3">
                            {visualItems.length >= 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleGroupSelection(
                                    visualItems,
                                    selectedVisualIds.length < visualItems.length
                                  )
                                }
                                className="normal-case tracking-normal font-medium text-[#60A5FA] hover:text-[#93C5FD] cursor-pointer"
                              >
                                {selectedVisualIds.length < visualItems.length
                                  ? 'Tümünü Seç'
                                  : 'Seçimi Kaldır'}
                              </button>
                            )}
                            <span>Açıp inceleyebilirsin</span>
                          </div>
                        </div>
                        <div className="space-y-2">
                          {visualItems.map((item) => renderMediaRow(item))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* STEP 2: Edit Prompt & Style */}
              <section className="space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#F4F6FA]">
                    2. Kurgu Promptu ve Tarz
                  </h3>
                  <p className="text-xs text-[#8792A8]">
                    Videonun nasıl kurgulanacağını anlat; istersen toplam süreyi veya sahne sürelerini de belirtebilirsin.
                  </p>
                </div>

                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={4}
                  placeholder="Ör: Enerjik bir oyun devlog videosu yap. Açılış kancası 2.5 sn olsun, oynanış klibini uzun tut, hata anında uyarı kartı kullan..."
                  className="w-full rounded-xl bg-[#0B0D12] border border-white/[0.1] focus:border-[#3B82F6] p-3.5 text-xs sm:text-sm text-[#F4F6FA] placeholder:text-[#64748B] outline-none resize-y leading-relaxed"
                />

                {!prompt.trim() && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#64748B] mr-1">Örnek prompt:</span>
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
                        className="px-2.5 py-1 rounded-lg bg-[#171B24] hover:bg-[#1F2636] border border-white/[0.08] text-[11px] text-[#94A3B8] hover:text-[#F4F6FA] transition-colors cursor-pointer"
                      >
                        + {ex.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {DIRECTOR_VIDEO_STYLES.map((st) => {
                    const active = videoStyle === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setVideoStyle(st.id)}
                        className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#3B82F6]/15 border-[#3B82F6] text-white'
                            : 'bg-[#0D1016] border-white/[0.08] text-[#CBD5E1] hover:bg-[#171B24]'
                        }`}
                      >
                        <div className="text-xs font-bold leading-snug">{st.label}</div>
                        <div className="mt-0.5 text-[10px] text-[#8792A8] leading-snug">
                          {st.shortDesc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                  <div className="flex items-center p-1 rounded-xl bg-[#0B0D12] border border-white/[0.08]">
                    {(['16:9', '9:16'] as VideoFormat[]).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setTargetFormat(fmt)}
                        className={`min-h-[34px] px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          targetFormat === fmt
                            ? 'bg-[#1F2636] text-[#F4F6FA]'
                            : 'text-[#8792A8] hover:text-[#E2E8F0]'
                        }`}
                      >
                        {fmt === '16:9' ? '16:9 YouTube' : '9:16 Shorts'}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 text-xs text-[#94A3B8]">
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
                      className="min-h-[34px] px-3 rounded-lg bg-[#171B24] border border-white/[0.1] text-xs font-semibold text-[#CBD5E1] hover:bg-[#202634] cursor-pointer"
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
        <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-white/[0.08] bg-[#0D1016] flex flex-wrap items-center justify-between gap-2.5">
          {view === 'settings' ? (
            <>
              <button
                type="button"
                onClick={() => setView('studio')}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-[#171B24] border border-white/[0.1] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kurguya Dön</span>
              </button>
              <button
                type="button"
                onClick={handleSaveApiSettings}
                className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Anahtarları Kaydet</span>
              </button>
            </>
          ) : isBusy ? (
            <>
              <span className="text-xs text-[#8792A8]">
                {phase === 'ready'
                  ? 'Kurgu projeye kaydedildi, stüdyo açılıyor...'
                  : finishEarlyTriggered
                    ? 'Mevcut en iyi plan Ana Kurgu Yönetmenine aktarılıyor...'
                    : 'Tamamlanınca proje doğrudan Wero Studio düzenleme ekranında açılır.'}
              </span>
              {phase !== 'ready' && (
                <div className="flex flex-wrap items-center gap-2">
                  {progress?.canFinishEarly && (
                    <button
                      type="button"
                      disabled={finishEarlyTriggered}
                      onClick={handleFinishWithBestPlan}
                      className="min-h-[40px] px-3.5 rounded-xl bg-[#10B981]/18 hover:bg-[#10B981]/28 border border-[#10B981]/45 text-xs sm:text-sm font-semibold text-[#6EE7B7] cursor-pointer disabled:opacity-60 transition-colors"
                    >
                      {finishEarlyTriggered ? 'Yönetmene Geçiliyor...' : 'Mevcut En İyi Planla Bitir'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="min-h-[40px] px-4 rounded-xl bg-[#171B24] border border-white/[0.1] text-xs sm:text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] cursor-pointer"
                  >
                    İptal
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <span className="text-[11px] text-[#8792A8]">
                {selectedAudioIds.length} ses
                {bgMusicMediaId ? ' · 1 müzik' : ''} · {selectedVisualIds.length} görsel/video
              </span>
              <button
                type="button"
                onClick={handleStartGenerate}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold shadow-[0_2px_14px_rgba(59,130,246,0.35)] cursor-pointer"
              >
                <Wand2 className="w-4 h-4" />
                <span>AI ile Kurguyu Oluştur</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* === MEDIA PREVIEW LIGHTBOX (Inspect & Name Random Files Easily) === */}
      {previewMediaItem && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 backdrop-blur-md p-2 sm:p-5"
          onClick={() => setPreviewMediaId(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Medya Önizleme ve Adlandırma"
        >
          <div
            className="w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-2xl bg-[#11141B] border border-white/[0.14] shadow-[0_32px_96px_rgba(0,0,0,0.9)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Lightbox Header */}
            <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] bg-[#0D1016] flex items-center justify-between gap-2">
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
                    ? ` • ${previewMediaItem.width}×${previewMediaItem.height}`
                    : ''}
                  {previewMediaItem.duration && previewMediaItem.duration > 0
                    ? ` • ${formatTime(previewMediaItem.duration)}`
                    : ''}
                  {previewMediaItem.size > 0
                    ? ` • ${formatFileSize(previewMediaItem.size)}`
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
                      className="w-8 h-8 rounded-lg bg-[#171B24] border border-white/[0.1] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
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
                      className="w-8 h-8 rounded-lg bg-[#171B24] border border-white/[0.1] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewMediaId(null)}
                  aria-label="Önizlemeyi kapat"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8792A8] hover:text-white hover:bg-[#1E2431] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Lightbox Media Stage (Unmodified Original Quality) */}
            <div className="flex-1 min-h-[200px] bg-[#06080C] flex items-center justify-center p-3 sm:p-4 overflow-hidden">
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
                <div className="w-full max-w-md py-6 px-4 rounded-2xl bg-[#11141B] border border-white/[0.08] flex flex-col items-center gap-4 text-center">
                  <span className="w-12 h-12 rounded-2xl bg-[#3B82F6]/15 border border-[#3B82F6]/30 flex items-center justify-center text-[#60A5FA]">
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
            <div className="shrink-0 p-4 border-t border-white/[0.08] bg-[#141923] space-y-3">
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
                    className="w-full bg-[#0B0D12] border border-white/[0.1] focus:border-[#3B82F6] rounded-xl px-3 py-2 text-xs font-medium text-[#F4F6FA] outline-none"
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
                    className="w-full bg-[#0B0D12] border border-white/[0.1] focus:border-[#3B82F6] rounded-xl px-3 py-2 text-xs text-[#CBD5E1] placeholder:text-[#64748B] outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleMedia(previewMediaItem.id)}
                    className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      !excludedMediaIds.has(previewMediaItem.id)
                        ? 'bg-[#3B82F6]/15 border-[#3B82F6]/50 text-[#93C5FD]'
                        : 'bg-[#0B0D12] border-white/[0.1] text-[#94A3B8]'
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
                      className={`min-h-[34px] px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        bgMusicMediaId === previewMediaItem.id
                          ? 'bg-[#10B981]/18 border-[#10B981]/50 text-[#6EE7B7]'
                          : 'bg-[#0B0D12] border-white/[0.1] text-[#94A3B8] hover:text-white'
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
                  className="min-h-[36px] px-4 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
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
