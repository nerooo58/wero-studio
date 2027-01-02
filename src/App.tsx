import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Layers,
  LayoutGrid,
  Loader2,
  Music,
  Palette,
  Sliders,
  Sparkles,
  Subtitles,
  Type,
  X,
} from 'lucide-react';
import {
  ExportFps,
  ExportResolution,
  ExportState,
  MediaItem,
  MediaKind,
  ProjectSettings,
  Scene,
  SceneType,
  ThemePalette,
  TransitionDirection,
  TransitionType,
} from './types';
import { THEME_PALETTES, createId, createSceneByType } from './presets';
import { buildSceneTimings, getTotalDuration, resolveSceneAtTime } from './engine/timeline';
import { renderFrame } from './engine/renderer';
import { audioEngine } from './engine/audioEngine';
import {
  BG_MUSIC_AUTO_BASE_VOLUME,
  generateTimelineSfxEvents,
} from './audio/sfxEngine';
import { computeMidRollMarkers } from './engine/horizontalYouTubeProfile';
import { validateExportTimelineSources } from './engine/exporter';
import {
  createUnavailableQualityReport,
  measureExportQuality,
} from './engine/exportQualityGuard';
import {
  isNativeExportSupported,
  reopenNativeVideoShare,
  saveAndShareExportedVideo,
} from './engine/nativeExport';
import {
  cancelActiveCleanExport,
  ensureExportMediaReadinessGate,
  runCleanExport,
  runYouTubePrepareAfterExport,
} from './engine/cleanExportEngine';
import { AudioBeatMap, analyzeAudioBeats, snapScenesToMusicBeats } from './engine/beatAnalyzer';
import { detectMediaFocalPoint } from './engine/smartFraming';
import {
  clearAllVideoPosters,
  revokeVideoPoster,
  setPosterExtractionPaused,
} from './engine/videoPosterCache';
import { MediaAssetEntry } from './scenes/common';
import {
  clearDeletedMediaFromScene,
  getActiveMediaPlaybackMap,
  getResolvedMediaSlots,
  updateMediaSlot,
} from './scenes/mediaSlots';
import {
  hydrateTitleSceneDefaults,
  isMultiFieldTitleTemplate,
} from './scenes/titleTemplateFields';
import {
  hydrateMediaSceneDefaults,
  isMultiFieldMediaTemplate,
} from './scenes/mediaTemplateFields';
import {
  hydrateCardsSceneDefaults,
  isMultiFieldCardsTemplate,
} from './scenes/cardsTemplateFields';
import {
  hydrateListSceneDefaults,
  isMultiFieldListTemplate,
} from './scenes/listTemplateFields';
import {
  hydrateStatSceneDefaults,
  isMultiFieldStatTemplate,
} from './scenes/statTemplateFields';
import {
  hydrateCtaSceneDefaults,
  isMultiFieldCtaTemplate,
} from './scenes/ctaTemplateFields';
import { Header, InspectorTab } from './components/Header';
import { PreviewPlayer } from './components/PreviewPlayer';
import { Timeline } from './components/Timeline';
import { SceneEditor } from './components/SceneEditor';
import { MediaLibrary } from './components/MediaLibrary';
import { StylePanel } from './components/StylePanel';
import { ExportModal } from './components/ExportModal';
import { INITIAL_NEW_EXPORT_STATE, NewExportModal, NewExportState } from './components/NewExportModal';
import {
  NEW_EXPORT_DEFAULT_QUALITY,
  NewExportCancelledError,
  NewExportFailureError,
  NewExportQualityId,
  buildNewExportProbeReportText,
  getNewExportQualityConfig,
  probeAllNewExportQualities,
  runNewExport,
} from './engine/newExport';
import { keepScreenAwake } from './engine/keepScreenAwake';
import {
  EXPORT_ROUTE_LABELS,
  INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
} from './engine/exportReliability';
import { TemplatePickerModal, TemplatePickerModalMode } from './components/TemplatePickerModal';
import { MyVideosModal } from './components/MyVideosModal';
import { HomeScreen } from './components/HomeScreen';
import { ThumbnailStudioModal } from './components/ThumbnailStudioModal';
import { YouTubeReviewModal } from './components/YouTubeReviewModal';
import { YouTubeSettingsModal } from './components/YouTubeSettingsModal';
import { AIWizardConfig, PromptRulebook } from './aiDirector/types';
import {
  buildLocalYouTubePackageDraft,
  evaluateUltraAutomationGate,
  formatYouTubeErrorMessage,
  runApprovedYouTubeFlow,
  validateYouTubeTitle,
} from './youtube/packager';
import {
  YouTubeAuthStatus,
  YouTubePackageDraft,
  YouTubePrepOptions,
  YouTubeThumbnailBundle,
} from './youtube/types';
import {
  PendingYouTubeSession,
  YouTubeContentChangeKind,
  YouTubeExportedInfo,
  YouTubeIntegrityResult,
  YouTubeSessionEvent,
  YouTubeSessionState,
  applyPendingYouTubeSessionToPackage,
  canReuseExportedVideo,
  clearPendingYouTubeSession,
  closeYouTubeReviewModalOnly,
  createInitialYouTubeSession,
  createPendingYouTubeSession,
  invalidateYouTubeSessionExport,
  loadPendingYouTubeSession,
  savePendingYouTubeSession,
  shouldReturnToYouTubeReviewAfterEditorExit,
  transitionYouTubeSession,
} from './youtube/session';
import {
  YOUTUBE_AUTH_TIMEOUT_MS,
  cancelYouTubeUpload,
  generateAutoThumbnailForPackage,
  generateThumbnailFromLibraryImage,
  generateYouTubePackageWithAI,
  getYouTubeAuthStatus,
  isNativeYouTubeSupported,
  refreshYouTubeAuthIfNeeded,
  runWithTimeout,
  uploadVideoToYouTubeResumable,
  verifyExportedVideoForYouTube,
} from './youtube/youtubeService';
import { SubtitlePanel } from './subtitles/SubtitlePanel';
import { LyricsSubtitleEditorModal } from './subtitles/LyricsSubtitleEditorModal';
import {
  clearCachedAudioBuffer,
  decodeMediaToAudioBuffer,
  decodeMediaToMonoAnalysisBuffer,
  getAllCachedAudioBuffers,
  getCachedAudioBuffer,
  releaseAudioBuffersExcept,
} from './subtitles/audioAnalysis';
import {
  SpeechClip,
  SubtitleSegment,
  SubtitleStyle,
} from './subtitles/types';
import { shiftMediaOnSceneChange } from './subtitles/syncHelpers';
import {
  ExportedVideoMeta,
  ProjectEditorPrefs,
  SavedProjectRecord,
  SavedThumbnailMeta,
  buildSavedProjectRecordFromExternalPlan,
  checkStorageSpaceForBlob,
  deleteExportedVideoRecord,
  AppEncoderSettings,
  DEFAULT_APP_ENCODER_SETTINGS,
  HARDWARE_BLOCKED_ENCODER_NOTICE,
  deleteMediaRecord,
  deleteProjectRecord,
  deleteProjectThumbnailRecord,
  duplicateProjectThumbnailRecord,
  formatStorageErrorMessage,
  getActiveProjectId,
  getCurrentAppVersion,
  getShortStorageFailureReason,
  initAppEncoderSettingsOnStartup,
  isHardwareEncoderBlockedForVersion,
  loadAllExportedVideoMetas,
  loadAllMediaRecords,
  loadAllProjects,
  loadAppEncoderSettings,
  loadExportedVideoRecord,
  loadMediaRecordById,
  loadProjectThumbnailRecord,
  loadRememberedDefaults,
  normalizeEditorPrefs,
  normalizeProjectSettings,
  normalizeSubtitleStyle,
  requestPersistentDeviceStorage,
  resetHardwareEncoderBlock,
  resolveYouTubeEncoderMode,
  sanitizeThumbnailDraftForStorage,
  saveExportedVideoRecord,
  saveMediaRecord,
  saveProjectRecord,
  saveProjectThumbnailRecord,
  saveRememberedDefaults,
  setActiveProjectId as persistActiveProjectId,
  shouldPreserveExistingThumbnail,
  updateMediaRecordMetadata,
} from './storage/studioStorage';
import {
  pushDiagnosticLog,
  reportCriticalDiagnosticError,
  saveDiagnosticsLog,
  updateDiagnosticStep,
} from './diagnostics/crashLogger';
import { optimizeCustomImageForThumbnail } from './thumbnail/renderer';
import {
  THUMBNAIL_HEIGHT,
  THUMBNAIL_TEMPLATES,
  THUMBNAIL_WIDTH,
  createInitialThumbnailDraft,
  formatBytesCompact,
} from './thumbnail/templates';
import { UpdateModal, UpdateModalState } from './updater/UpdateModal';
import {
  RemoteReleaseManifest,
  checkForUpdates,
  downloadAndInstallUpdate,
  openInstallPermissionSettings,
  retryInstallDownloadedApk,
} from './updater/updaterService';
import { AIDirectorModal } from './aiDirector/AIDirectorModal';
import {
  buildMediaFingerprint,
  getCachedBeatMap,
  getCachedFocalPoint,
  setCachedBeatMap,
  setCachedFocalPoint,
} from './aiDirector/analysisCache';
import { AIDiagnosticSummary, DirectorPlanResult, DirectorRunMode } from './aiDirector/types';
import type {
  ExternalPlanApplyResult,
  ExternalPlanProjectSnapshot,
} from './aiDirector/externalPlanJson';

function detectMediaKind(file: File): MediaKind | null {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg'].includes(ext)) {
    return 'audio';
  }
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'webm'].includes(ext)) {
    return 'video';
  }
  return null;
}

function getPerfNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

interface FocalQueueJob {
  id: string;
  name: string;
  kind: 'image' | 'video';
  fp: string;
  element: HTMLImageElement | HTMLVideoElement;
  width: number;
  height: number;
}

interface VideoMetaProbeJob {
  item: MediaItem;
  persistMeta: boolean;
}

function unloadPreviewVideo(video: HTMLVideoElement): void {
  try {
    video.onloadedmetadata = null;
    video.onloadeddata = null;
    video.onseeked = null;
    video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch {
    // ignore cleanup failures on detached video elements
  }
}

interface MediaMetaProbeResult {
  width?: number;
  height?: number;
  duration?: number;
}

/**
 * Single-pass lightweight header metadata reader for newly imported files.
 * Never seeks video frames, never decodes PCM audio, never alters the original blob.
 */
function readMediaMetadataOnce(
  item: MediaItem,
  registerCancel: (cleanup: (() => void) | null) => void
): Promise<MediaMetaProbeResult> {
  return new Promise<MediaMetaProbeResult>((resolve) => {
    if (typeof document === 'undefined' || !item.url) {
      resolve({});
      return;
    }

    let settled = false;
    let timerId = 0;

    let finish = (res: MediaMetaProbeResult = {}) => {
      if (settled) return;
      settled = true;
      if (timerId) window.clearTimeout(timerId);
      registerCancel(null);
      resolve(res);
    };

    if (item.kind === 'video') {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.muted = true;
      probe.playsInline = true;

      const origFinish = finish;
      finish = (res: MediaMetaProbeResult = {}) => {
        if (settled) return;
        unloadPreviewVideo(probe);
        origFinish(res);
      };

      registerCancel(() => finish({}));
      probe.onloadedmetadata = () => {
        const dur = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : undefined;
        finish({
          width: probe.videoWidth || undefined,
          height: probe.videoHeight || undefined,
          duration: dur,
        });
      };
      probe.onerror = () => finish({});
      timerId = window.setTimeout(() => finish({}), 3500);
      try {
        probe.src = item.url;
        probe.load();
      } catch {
        finish({});
      }
      return;
    }

    if (item.kind === 'audio') {
      const probe = new Audio();
      probe.preload = 'metadata';

      const origFinish = finish;
      finish = (res: MediaMetaProbeResult = {}) => {
        if (settled) return;
        try {
          probe.onloadedmetadata = null;
          probe.onerror = null;
          probe.removeAttribute('src');
          probe.load();
        } catch {
          // ignore
        }
        origFinish(res);
      };

      registerCancel(() => finish({}));
      probe.onloadedmetadata = () => {
        const dur = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : undefined;
        finish({ duration: dur });
      };
      probe.onerror = () => finish({});
      timerId = window.setTimeout(() => finish({}), 2500);
      try {
        probe.src = item.url;
        probe.load();
      } catch {
        finish({});
      }
      return;
    }

    // Image header read
    const img = new Image();
    const origFinish = finish;
    finish = (res: MediaMetaProbeResult = {}) => {
      if (settled) return;
      img.onload = null;
      img.onerror = null;
      try {
        img.removeAttribute('src');
      } catch {
        // ignore
      }
      origFinish(res);
    };

    registerCancel(() => finish({}));
    img.onload = () => {
      finish({
        width: img.naturalWidth || undefined,
        height: img.naturalHeight || undefined,
      });
    };
    img.onerror = () => finish({});
    timerId = window.setTimeout(() => finish({}), 2500);
    img.src = item.url;
  });
}

const inFlightBeatAnalyses = new Map<string, Promise<AudioBeatMap | null>>();

async function ensureBgMusicBeatMap(bgItem: MediaItem): Promise<AudioBeatMap | null> {
  const hintFp = bgItem.duration ? buildMediaFingerprint(bgItem, bgItem.duration) : null;
  if (hintFp) {
    const cached = getCachedBeatMap(hintFp);
    if (cached) return cached;
  }
  const existingTask = inFlightBeatAnalyses.get(bgItem.id);
  if (existingTask) return existingTask;

  const task = (async (): Promise<AudioBeatMap | null> => {
    const startedAt = getPerfNow();
    try {
      // Decode strictly mono at <= 22.05 kHz for beat detection; temp PCM is dropped right after
      const mono = await decodeMediaToMonoAnalysisBuffer(bgItem.url, {
        targetSampleRate: 22050,
      });
      const fp = buildMediaFingerprint(bgItem, mono.duration);
      const cachedAfter = getCachedBeatMap(fp);
      if (cachedAfter) return cachedAfter;
      const beatMap = analyzeAudioBeats(mono);
      setCachedBeatMap(fp, beatMap);
      if (hintFp && hintFp !== fp) {
        setCachedBeatMap(hintFp, beatMap);
      }
      const elapsedMs = Math.round(getPerfNow() - startedAt);
      console.info(
        `[WeroImport] Ritim analizi (mono ${Math.round(mono.sampleRate / 100) / 10}kHz): ${bgItem.name} — ${elapsedMs} ms`
      );
      return beatMap;
    } catch {
      return null;
    } finally {
      inFlightBeatAnalyses.delete(bgItem.id);
    }
  })();

  inFlightBeatAnalyses.set(bgItem.id, task);
  return task;
}

const INITIAL_EXPORT_STATE: ExportState = {
  status: 'idle',
  progress: 0,
  currentTime: 0,
  totalDuration: 0,
  stageLabel: null,
  startedAt: null,
  mimeType: '',
  fileExtension: '',
  downloadUrl: null,
  fileName: '',
  nativeUri: null,
  savedLocation: null,
  qualityStatus: null,
  qualityReport: null,
  errorMessage: null,
};

export default function App() {
  const initialDefaultsRef = useRef(loadRememberedDefaults());
  const [activeProjectId, setActiveProjectId] = useState<string>(() => createId('proj'));
  const [projectName, setProjectName] = useState<string>('Projem 1');
  const [appView, setAppView] = useState<'home' | 'editor'>('home');
  const [savedProjects, setSavedProjects] = useState<SavedProjectRecord[]>([]);
  const [exportedVideos, setExportedVideos] = useState<ExportedVideoMeta[]>([]);
  const [myVideosOpen, setMyVideosOpen] = useState(false);
  const [thumbnailOpen, setThumbnailOpen] = useState(false);
  const [youtubeSettingsOpen, setYoutubeSettingsOpen] = useState(false);
  const [youtubeReviewOpen, setYoutubeReviewOpen] = useState(false);
  const [youtubeAuthStatus, setYoutubeAuthStatus] = useState<YouTubeAuthStatus | null>(null);
  const [appEncoderSettings, setAppEncoderSettings] = useState<AppEncoderSettings>(
    DEFAULT_APP_ENCODER_SETTINGS
  );
  const [youtubeSession, setYoutubeSession] = useState<YouTubeSessionState>(() =>
    createInitialYouTubeSession(buildLocalYouTubePackageDraft({ scenes: [] }))
  );
  const [youtubeThumbnail, setYoutubeThumbnail] = useState<YouTubeThumbnailBundle | null>(null);
  const youtubeThumbnailRef = useRef<YouTubeThumbnailBundle | null>(null);
  const [projectThumbnailMeta, setProjectThumbnailMeta] = useState<SavedThumbnailMeta | null>(null);
  const [thumbnailSlotBlobs, setThumbnailSlotBlobs] = useState<Record<string, Blob>>({});
  const thumbnailSlotBlobsRef = useRef<Record<string, Blob>>({});
  const [thumbnailNotice, setThumbnailNotice] = useState<{
    tone: 'ok' | 'warn' | 'error';
    message: string;
  } | null>(null);
  const [isSavingThumbnail, setIsSavingThumbnail] = useState(false);
  const [youtubeRegenThumb, setYoutubeRegenThumb] = useState(false);
  const youtubeRulebookRef = useRef<PromptRulebook | undefined>(undefined);
  const youtubePromptRef = useRef<string>('');
  // Non-serializable live AbortController handle synchronized with youtubeSession.abortRequested
  const youtubeExportAbortRef = useRef<AbortController | null>(null);
  const youtubeExportedBlobRef = useRef<Blob | null>(null);
  const youtubeSessionRef = useRef<YouTubeSessionState>(youtubeSession);
  youtubeSessionRef.current = youtubeSession;
  const lastVideoFingerprintRef = useRef<string | null>(null);
  const dispatchYouTubeSession = useCallback((event: YouTubeSessionEvent) => {
    setYoutubeSession((prev) => transitionYouTubeSession(prev, event).state);
  }, []);
  const youtubePackage = youtubeSession.pkg;
  const youtubeExportedInfo = youtubeSession.exportedInfo;
  const youtubeSafetyBrakeReason = youtubeSession.safetyBrakeReason;
  const youtubeUploadProgress = youtubeSession.uploadProgress;
  const youtubeUploadResult = youtubeSession.uploadResult;
  const youtubeUploadError = youtubeSession.uploadError;
  const [ultraAutoActive, setUltraAutoActive] = useState(false);
  const [ultraAutoBannerDismissed, setUltraAutoBannerDismissed] = useState(false);
  const [myVideosInitialTab, setMyVideosInitialTab] = useState<'auto' | 'exports' | 'projects'>('projects');

  const [scenes, setScenes] = useState<Scene[]>([]);
  const [selectedSceneId, setSelectedSceneId] = useState<string>('');
  const [settings, setSettings] = useState<ProjectSettings>(() => initialDefaultsRef.current.settings);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleSegment[]>([]);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(
    () => initialDefaultsRef.current.subtitleStyle
  );
  const [speechClips, setSpeechClips] = useState<SpeechClip[]>([]);
  const [aiDiagnosticSummary, setAiDiagnosticSummary] = useState<AIDiagnosticSummary | undefined>(
    undefined
  );
  const [youtubeCustomTitles, setYoutubeCustomTitles] = useState<string[]>([]);
  const [youtubeThumbnailMode, setYoutubeThumbnailMode] = useState<'template' | 'library'>('template');
  const [selectedThumbnailMediaId, setSelectedThumbnailMediaId] = useState<string | null>(null);
  const [editorPrefs, setEditorPrefs] = useState<ProjectEditorPrefs>(
    () => initialDefaultsRef.current.editorPrefs
  );
  const [lyricsEditorOpen, setLyricsEditorOpen] = useState(false);
  const [aiDirectorOpen, setAiDirectorOpen] = useState(false);
  const [aiDirectorInitialMode, setAiDirectorInitialMode] = useState<DirectorRunMode | undefined>(undefined);
  const [manualThemeSelected, setManualThemeSelected] = useState(false);
  const [bufferSyncVersion, setBufferSyncVersion] = useState(0);
  const [activeTab, setActiveTab] = useState<InspectorTab>(
    () => initialDefaultsRef.current.editorPrefs.activeTab ?? 'scene'
  );
  const [mobileTab, setMobileTab] = useState<'timeline' | 'scene' | 'media' | 'subtitles' | 'style'>(
    () => initialDefaultsRef.current.editorPrefs.mobileTab ?? 'timeline'
  );
  const [templateModal, setTemplateModal] = useState<TemplatePickerModalMode>({ open: false });
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaVersion, setMediaVersion] = useState(0);
  const [exportState, setExportState] = useState<ExportState>(INITIAL_EXPORT_STATE);
  const [newExportState, setNewExportState] = useState<NewExportState>(INITIAL_NEW_EXPORT_STATE);
  const newExportAbortRef = useRef<AbortController | null>(null);
  const newExportProbeRunIdRef = useRef(0);
  const exportQualityRunIdRef = useRef(0);
  const exportQualityAbortRef = useRef<AbortController | null>(null);
  const [storageNotice, setStorageNotice] = useState<{
    id: number;
    tone: 'error' | 'warning';
    message: string;
  } | null>(null);
  const storageNoticeTimerRef = useRef<number | null>(null);
  const [importProgress, setImportProgress] = useState<{
    fileName: string;
    stepLabel: string;
    currentIndex: number;
    totalCount: number;
    elapsedSec: number;
    cancelling?: boolean;
  } | null>(null);
  const importActiveRef = useRef<boolean>(false);
  const importCancelRef = useRef<boolean>(false);
  const importStartedAtRef = useRef<number>(0);
  const activeImportCleanupRef = useRef<(() => void) | null>(null);
  const isImporting = importProgress !== null;

  useEffect(() => {
    if (!isImporting) return;
    const id = window.setInterval(() => {
      const elapsedSec = Math.max(0, Math.floor((Date.now() - importStartedAtRef.current) / 1000));
      setImportProgress((prev) => (prev ? { ...prev, elapsedSec } : null));
    }, 500);
    return () => window.clearInterval(id);
  }, [isImporting]);

  const handleCancelImport = useCallback(() => {
    importCancelRef.current = true;
    activeImportCleanupRef.current?.();
    activeImportCleanupRef.current = null;
    setImportProgress((prev) => (prev ? { ...prev, stepLabel: 'İptal ediliyor…', cancelling: true } : null));
  }, []);

  const dismissStorageNotice = useCallback(() => {
    if (storageNoticeTimerRef.current !== null) {
      window.clearTimeout(storageNoticeTimerRef.current);
      storageNoticeTimerRef.current = null;
    }
    setStorageNotice(null);
  }, []);

  const showStorageNotice = useCallback(
    (message: string, tone: 'error' | 'warning' = 'error') => {
      if (storageNoticeTimerRef.current !== null) {
        window.clearTimeout(storageNoticeTimerRef.current);
      }
      setStorageNotice({ id: Date.now(), tone, message });
      storageNoticeTimerRef.current = window.setTimeout(() => {
        storageNoticeTimerRef.current = null;
        setStorageNotice(null);
      }, 14000);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (storageNoticeTimerRef.current !== null) {
        window.clearTimeout(storageNoticeTimerRef.current);
      }
      for (const m of latestRef.current.mediaItems) {
        if (m.url && m.url.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(m.url);
          } catch {
            // ignore
          }
        }
      }
    };
  }, []);
  const [updateModalState, setUpdateModalState] = useState<UpdateModalState>({ status: 'closed' });
  const [hasUpdateBadge, setHasUpdateBadge] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const masterAudioRef = useRef<HTMLAudioElement | null>(null);
  const mediaMapRef = useRef<Map<string, MediaAssetEntry>>(new Map());
  const [pendingYouTubeSession, setPendingYouTubeSession] = useState<PendingYouTubeSession | null>(
    () => loadPendingYouTubeSession()
  );
  const pendingYouTubeSessionRef = useRef<PendingYouTubeSession | null>(pendingYouTubeSession);
  useEffect(() => {
    pendingYouTubeSessionRef.current = pendingYouTubeSession;
  }, [pendingYouTubeSession]);
  const loadMediaBlobAdapter = useCallback(async (mediaId: string) => {
    const rec = await loadMediaRecordById(mediaId);
    if (!rec?.blob) return null;
    return { blob: rec.blob, mimeType: rec.mimeType, kind: rec.kind };
  }, []);
  const playTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const lastFramePerfRef = useRef<number>(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const isStorageHydratedRef = useRef<boolean>(false);
  const hasPersistedActiveProjectRef = useRef<boolean>(false);
  const projectCreatedAtRef = useRef<number>(Date.now());
  const saveTimerRef = useRef<number | null>(null);

  const timings = useMemo(() => buildSceneTimings(scenes), [scenes]);
  const totalDuration = useMemo(() => getTotalDuration(scenes), [scenes]);

  // Keep valid selected scene ID
  const effectiveSelectedId = useMemo(() => {
    if (selectedSceneId && scenes.some((s) => s.id === selectedSceneId)) {
      return selectedSceneId;
    }
    return scenes[0]?.id ?? '';
  }, [scenes, selectedSceneId]);

  const selectedScene = useMemo(
    () => scenes.find((s) => s.id === effectiveSelectedId) ?? scenes[0],
    [scenes, effectiveSelectedId]
  );

  const activeInfo = useMemo(
    () => resolveSceneAtTime(timings, currentTime),
    [timings, currentTime]
  );

  const audioItems = useMemo(
    () => mediaItems.filter((m) => m.kind === 'audio'),
    [mediaItems]
  );

  const masterAudioItem = useMemo(
    () => mediaItems.find((m) => m.id === settings.masterAudioId && m.kind === 'audio'),
    [mediaItems, settings.masterAudioId]
  );

  const bgMusicItem = useMemo(
    () => mediaItems.find((m) => m.id === settings.bgMusicMediaId && m.kind === 'audio'),
    [mediaItems, settings.bgMusicMediaId]
  );

  const hasAnyAudio = useMemo(() => {
    if (speechClips.some((c) => !c.muted && c.volume > 0)) return true;
    if (masterAudioItem) return true;
    if (bgMusicItem && !settings.bgMusicMuted && (settings.bgMusicVolume ?? 0.35) > 0.001) {
      return true;
    }
    return scenes.some((s) => {
      if (s.type !== 'media') return false;
      const playbackMap = getActiveMediaPlaybackMap(s);
      for (const [mediaId, directive] of playbackMap.entries()) {
        if (directive.muteVideo) continue;
        if (mediaItems.some((m) => m.id === mediaId && m.kind === 'video')) return true;
      }
      return false;
    });
  }, [
    speechClips,
    masterAudioItem,
    bgMusicItem,
    settings.bgMusicMuted,
    settings.bgMusicVolume,
    scenes,
    mediaItems,
  ]);

  const latestRef = useRef({
    activeProjectId,
    projectName,
    scenes,
    selectedSceneId: effectiveSelectedId,
    timings,
    settings,
    totalDuration,
    hasAnyAudio,
    subtitles,
    subtitleStyle,
    speechClips,
    aiDiagnosticSummary,
    youtubeCustomTitles,
    projectThumbnailMeta,
    editorPrefs,
    mediaItems,
  });
  latestRef.current = {
    activeProjectId,
    projectName,
    scenes,
    selectedSceneId: effectiveSelectedId,
    timings,
    settings,
    totalDuration,
    hasAnyAudio,
    subtitles,
    subtitleStyle,
    speechClips,
    aiDiagnosticSummary,
    youtubeCustomTitles,
    projectThumbnailMeta,
    editorPrefs,
    mediaItems,
  };

  // Sync playTimeRef when state changes externally
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // STRICTLY preview-only dashed End Screen guide overlay (never passed to export!)
  const [showEndScreenGuides, setShowEndScreenGuides] = useState<boolean>(true);
  const showEndScreenGuidesRef = useRef<boolean>(true);
  useEffect(() => {
    showEndScreenGuidesRef.current = showEndScreenGuides;
  }, [showEndScreenGuides]);

  const [keepScreenAwakeActive, setKeepScreenAwakeActive] = useState(false);
  const isAnyExportActive =
    exportState.status === 'recording' ||
    newExportState.status === 'recording' ||
    youtubeSession.status === 'exporting';

  const isExportingRef = useRef(false);
  useEffect(() => {
    isExportingRef.current = isAnyExportActive;
  }, [isAnyExportActive]);

  useEffect(() => {
    const unsubscribe = keepScreenAwake.subscribe(setKeepScreenAwakeActive);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isAnyExportActive) return;
    let cancelled = false;
    let releaseFn: (() => Promise<void>) | null = null;
    void keepScreenAwake.acquire().then((handle) => {
      if (cancelled) {
        void handle.release();
      } else {
        releaseFn = handle.release;
      }
    });
    return () => {
      cancelled = true;
      if (releaseFn) {
        void releaseFn();
      }
    };
  }, [isAnyExportActive]);

  // Sequential background queue for visual focal-point detection (keeps bulk import UI responsive)
  const focalQueueRef = useRef<FocalQueueJob[]>([]);
  const focalQueueRunningRef = useRef(false);
  const focalQueuedIdsRef = useRef<Set<string>>(new Set());

  const scheduleIdleTask = useCallback((cb: () => void) => {
    const win = window as unknown as {
      requestIdleCallback?: (fn: () => void, opts?: { timeout?: number }) => number;
    };
    if (typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(cb, { timeout: 250 });
    } else {
      window.setTimeout(cb, 24);
    }
  }, []);

  const drainFocalQueue = useCallback(() => {
    if (focalQueueRunningRef.current) return;
    const nextJob = focalQueueRef.current.shift();
    if (!nextJob) return;

    focalQueueRunningRef.current = true;
    scheduleIdleTask(() => {
      try {
        focalQueuedIdsRef.current.delete(nextJob.id);
        const curEntry = mediaMapRef.current.get(nextJob.id);
        if (curEntry && curEntry.element === nextJob.element) {
          let focal = getCachedFocalPoint(nextJob.fp);
          if (!focal) {
            const ready =
              nextJob.element instanceof HTMLVideoElement
                ? nextJob.element.readyState >= 2
                : nextJob.element.complete;
            if (ready && nextJob.width > 0 && nextJob.height > 0) {
              const startedAt = getPerfNow();
              const det = detectMediaFocalPoint(nextJob.element, nextJob.width, nextJob.height);
              focal = { ...det, updatedAt: Date.now() };
              setCachedFocalPoint(nextJob.fp, det);
              const elapsedMs = Math.round(getPerfNow() - startedAt);
              console.info(
                `[WeroImport] Odak (${nextJob.kind}): ${nextJob.name} — ${elapsedMs} ms`
              );
            }
          }
          if (focal) {
            curEntry.focalX = focal.x;
            curEntry.focalY = focal.y;
          }
        }
      } finally {
        focalQueueRunningRef.current = false;
        if (focalQueueRef.current.length > 0) {
          drainFocalQueue();
        }
      }
    });
  }, [scheduleIdleTask]);

  const enqueueFocalDetection = useCallback(
    (job: FocalQueueJob) => {
      if (focalQueuedIdsRef.current.has(job.id)) return;
      if (getCachedFocalPoint(job.fp)) return;
      focalQueuedIdsRef.current.add(job.id);
      focalQueueRef.current.push(job);
      drainFocalQueue();
    },
    [drainFocalQueue]
  );

  // Bounded on-demand preview decoder tracking & sequential metadata probe queue
  const previewVideoSeekTargetRef = useRef<Map<string, number>>(new Map());
  const previewVideoMetaQueueRef = useRef<VideoMetaProbeJob[]>([]);
  const previewVideoMetaRunningRef = useRef(false);
  const previewVideoMetaQueuedIdsRef = useRef<Set<string>>(new Set());

  const drainVideoMetaProbeQueue = useCallback(() => {
    if (previewVideoMetaRunningRef.current) return;
    const job = previewVideoMetaQueueRef.current.shift();
    if (!job) return;

    const { item, persistMeta } = job;
    previewVideoMetaRunningRef.current = true;
    previewVideoMetaQueuedIdsRef.current.delete(item.id);

    scheduleIdleTask(() => {
      const startedAt = getPerfNow();
      let settled = false;
      let timerId = 0;
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.muted = true;
      probe.playsInline = true;

      const finish = (meta?: { width: number; height: number; duration?: number }) => {
        if (settled) return;
        settled = true;
        if (timerId) window.clearTimeout(timerId);
        unloadPreviewVideo(probe);

        if (meta && (meta.width > 0 || meta.height > 0 || meta.duration !== undefined)) {
          setMediaItems((prev) =>
            prev.map((m) =>
              m.id === item.id
                ? {
                    ...m,
                    width: meta.width || m.width,
                    height: meta.height || m.height,
                    duration: meta.duration ?? m.duration,
                  }
                : m
            )
          );
          if (persistMeta) {
            updateMediaRecordMetadata(item.id, {
              width: meta.width || undefined,
              height: meta.height || undefined,
              duration: meta.duration,
            });
          }
          console.info(
            `[WeroImport] Meta (video): ${item.name} — ${Math.round(getPerfNow() - startedAt)} ms`
          );
          setMediaVersion((v) => v + 1);
        }

        previewVideoMetaRunningRef.current = false;
        if (previewVideoMetaQueueRef.current.length > 0) {
          drainVideoMetaProbeQueue();
        }
      };

      probe.onloadedmetadata = () => {
        const dur = Number.isFinite(probe.duration) ? probe.duration : undefined;
        finish({
          width: probe.videoWidth || 0,
          height: probe.videoHeight || 0,
          duration: dur,
        });
      };
      probe.onerror = () => finish();
      timerId = window.setTimeout(() => finish(), 3500);
      try {
        probe.src = item.url;
        probe.load();
      } catch {
        finish();
      }
    });
  }, [scheduleIdleTask]);

  const enqueueVideoMetaProbe = useCallback(
    (item: MediaItem, persistMeta: boolean) => {
      if (previewVideoMetaQueuedIdsRef.current.has(item.id)) return;
      previewVideoMetaQueuedIdsRef.current.add(item.id);
      previewVideoMetaQueueRef.current.push({ item, persistMeta });
      drainVideoMetaProbeQueue();
    },
    [drainVideoMetaProbeQueue]
  );

  // Clamp currentTime if scenes are shortened/deleted
  useEffect(() => {
    if (currentTime > totalDuration) {
      playTimeRef.current = Math.max(0, totalDuration);
      setCurrentTime(playTimeRef.current);
    }
  }, [totalDuration, currentTime]);

  // Core frame drawer
  const drawAtTime = useCallback((time: number, playing: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const {
      timings: tList,
      settings: st,
      hasAnyAudio: audioFlag,
      subtitles: subs,
      subtitleStyle: subStyle,
    } = latestRef.current;
    renderFrame({
      ctx,
      timings: tList,
      settings: st,
      time,
      mediaMap: mediaMapRef.current,
      frequencyData: audioEngine.getFrequencyData(),
      hasAudioSource: audioFlag,
      isPlaying: playing,
      subtitles: subs,
      subtitleStyle: subStyle,
      showEndScreenGuides: showEndScreenGuidesRef.current,
    });
  }, []);

  useEffect(() => {
    drawAtTime(playTimeRef.current, isPlayingRef.current);
  }, [showEndScreenGuides, drawAtTime]);

  // Creates an on-demand live <video> decoder strictly for the active, transitioning, or next scene
  const ensurePreviewVideoLoaded = useCallback(
    (mediaId: string, role: 'active' | 'previous' | 'next'): HTMLVideoElement | null => {
      const existing = mediaMapRef.current.get(mediaId);
      if (existing && existing.kind === 'video' && existing.element instanceof HTMLVideoElement) {
        if (role === 'active' && existing.element.preload !== 'auto') {
          existing.element.preload = 'auto';
        }
        return existing.element;
      }

      const item = latestRef.current.mediaItems.find((m) => m.id === mediaId && m.kind === 'video');
      if (!item || !item.url) return null;

      const video = document.createElement('video');
      video.preload = role === 'active' ? 'auto' : 'metadata';
      video.playsInline = true;
      video.muted = true;

      const fp = buildMediaFingerprint(item, item.duration);
      const cachedFocal = getCachedFocalPoint(fp);

      mediaMapRef.current.set(mediaId, {
        element: video,
        kind: 'video',
        width: item.width || 0,
        height: item.height || 0,
        focalX: cachedFocal?.x,
        focalY: cachedFocal?.y,
      });

      const applyPendingSeek = () => {
        const pending = previewVideoSeekTargetRef.current.get(mediaId);
        if (pending === undefined) return;
        const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
        const safeTarget = maxDur ? Math.max(0, Math.min(maxDur - 0.04, pending)) : Math.max(0, pending);
        if (Math.abs(video.currentTime - safeTarget) > 0.04) {
          try {
            video.currentTime = safeTarget;
          } catch {
            // ignore seek race
          }
        }
      };

      const queueVideoFocalIfNeeded = () => {
        const dur = Number.isFinite(video.duration) ? video.duration : item.duration;
        const curFp = buildMediaFingerprint(item, dur);
        const curCached = getCachedFocalPoint(curFp);
        const curEntry = mediaMapRef.current.get(mediaId);
        if (curCached) {
          if (curEntry && (curEntry.focalX === undefined || curEntry.focalY === undefined)) {
            curEntry.focalX = curCached.x;
            curEntry.focalY = curCached.y;
          }
          return;
        }
        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          enqueueFocalDetection({
            id: mediaId,
            name: item.name,
            kind: 'video',
            fp: curFp,
            element: video,
            width: video.videoWidth,
            height: video.videoHeight,
          });
        }
      };

      video.onloadedmetadata = () => {
        const curEntry = mediaMapRef.current.get(mediaId);
        if (!curEntry || curEntry.element !== video) return;
        const dur = Number.isFinite(video.duration) ? video.duration : undefined;
        curEntry.width = video.videoWidth || curEntry.width;
        curEntry.height = video.videoHeight || curEntry.height;
        const curCached = getCachedFocalPoint(buildMediaFingerprint(item, dur));
        if (curCached) {
          curEntry.focalX = curCached.x;
          curEntry.focalY = curCached.y;
        }
        applyPendingSeek();
      };

      video.onloadeddata = () => {
        const curEntry = mediaMapRef.current.get(mediaId);
        if (!curEntry || curEntry.element !== video) return;
        queueVideoFocalIfNeeded();
        if (!isPlayingRef.current && !isExportingRef.current) {
          const active = resolveSceneAtTime(latestRef.current.timings, playTimeRef.current);
          if (active && active.current.scene.type === 'media' && getActiveMediaPlaybackMap(active.current.scene).has(mediaId)) {
            drawAtTime(playTimeRef.current, false);
          }
        }
      };

      video.onseeked = () => {
        const curEntry = mediaMapRef.current.get(mediaId);
        if (!curEntry || curEntry.element !== video) return;
        queueVideoFocalIfNeeded();
        if (isPlayingRef.current || isExportingRef.current) return;
        const active = resolveSceneAtTime(latestRef.current.timings, playTimeRef.current);
        if (!active || active.current.scene.type !== 'media') return;
        if (getActiveMediaPlaybackMap(active.current.scene).has(mediaId)) {
          drawAtTime(playTimeRef.current, false);
        }
      };

      video.src = item.url;
      return video;
    },
    [drawAtTime, enqueueFocalDetection]
  );

  // Sync bounded preview video decoders (keeps ONLY active + transitioning/single next scene live)
  const syncVideosForTime = useCallback(
    (time: number, playing: boolean) => {
      const { timings: tList, mediaItems: mItems } = latestRef.current;
      const active = resolveSceneAtTime(tList, time);
      const videoIdSet = new Set<string>();
      mItems.forEach((m) => {
        if (m.kind === 'video') videoIdSet.add(m.id);
      });

      const activePlaybackMap =
        active && active.current.scene.type === 'media'
          ? getActiveMediaPlaybackMap(active.current.scene)
          : null;
      const isTransitioning = Boolean(
        active &&
          active.previous &&
          active.previous.scene.type === 'media' &&
          active.current.scene.transition !== 'none' &&
          active.transitionProgress < 1
      );
      const prevPlaybackMap =
        isTransitioning && active?.previous && active.previous.scene.type === 'media'
          ? getActiveMediaPlaybackMap(active.previous.scene)
          : null;

      // Determine exact decoder keep-set: active scene videos + transitioning prev OR 1 upcoming next video
      const keepRoles = new Map<string, 'active' | 'previous' | 'next'>();
      if (activePlaybackMap) {
        activePlaybackMap.forEach((_, id) => {
          if (videoIdSet.has(id)) keepRoles.set(id, 'active');
        });
      }
      if (prevPlaybackMap) {
        prevPlaybackMap.forEach((_, id) => {
          if (videoIdSet.has(id) && !keepRoles.has(id)) keepRoles.set(id, 'previous');
        });
      } else if (active && active.current.index + 1 < tList.length && keepRoles.size < 2) {
        const nextTiming = tList[active.current.index + 1];
        if (nextTiming.scene.type === 'media') {
          const nextMap = getActiveMediaPlaybackMap(nextTiming.scene);
          for (const [id] of nextMap.entries()) {
            if (videoIdSet.has(id) && !keepRoles.has(id)) {
              keepRoles.set(id, 'next');
              break; // Prewarm at most ONE upcoming video scene
            }
          }
        }
      }

      // Immediately release any idle live video decoder outside the active keep-set
      for (const [id, entry] of Array.from(mediaMapRef.current.entries())) {
        if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement && !keepRoles.has(id)) {
          audioEngine.setVideoAudioGain(entry.element, 0);
          unloadPreviewVideo(entry.element);
          mediaMapRef.current.delete(id);
          previewVideoSeekTargetRef.current.delete(id);
        }
      }

      // Ensure needed decoders are loaded and synced
      keepRoles.forEach((role, id) => {
        const video = ensurePreviewVideoLoaded(id, role);
        if (!video) return;

        if (role === 'active' && active && activePlaybackMap) {
          const directive = activePlaybackMap.get(id);
          if (!directive) return;
          const offset = directive.startOffset || 0;
          const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
          const rawTarget = Math.max(0, offset + active.localTime);
          const target = maxDur ? Math.min(maxDur - 0.05, rawTarget) : rawTarget;
          previewVideoSeekTargetRef.current.set(id, target);

          const driftThreshold = playing ? 0.28 : 0.06;
          if (
            video.readyState >= 1 &&
            Math.abs(video.currentTime - target) > driftThreshold &&
            (!maxDur || rawTarget < maxDur || video.currentTime < maxDur - 0.08)
          ) {
            try {
              video.currentTime = target;
            } catch {
              // ignore seek while loading
            }
          }

          if (playing) {
            audioEngine.attachVideoElement(video);
            audioEngine.setVideoAudioGain(video, directive.muteVideo ? 0 : 1);
            if (video.paused && (!maxDur || rawTarget < maxDur)) {
              video.play().catch(() => {});
            }
          } else {
            if (!video.paused) video.pause();
            audioEngine.setVideoAudioGain(video, 0);
          }
        } else if (role === 'previous' && active?.previous && prevPlaybackMap) {
          const prevDirective = prevPlaybackMap.get(id);
          if (!prevDirective) return;
          if (!video.paused) video.pause();
          audioEngine.setVideoAudioGain(video, 0);
          const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
          const rawTarget = Math.max(0, (prevDirective.startOffset || 0) + active.previous.scene.duration);
          const target = maxDur ? Math.min(maxDur - 0.04, rawTarget) : rawTarget;
          previewVideoSeekTargetRef.current.set(id, target);
          const driftThreshold = playing ? 0.16 : 0.04;
          if (video.readyState >= 1 && Math.abs(video.currentTime - target) > driftThreshold) {
            try {
              video.currentTime = target;
            } catch {
              // ignore seek while loading
            }
          }
        } else {
          // Prewarmed next video scene stays paused and muted at its startOffset
          if (!video.paused) video.pause();
          audioEngine.setVideoAudioGain(video, 0);
          if (active && active.current.index + 1 < tList.length) {
            const nextTiming = tList[active.current.index + 1];
            if (nextTiming.scene.type === 'media') {
              const nextDirective = getActiveMediaPlaybackMap(nextTiming.scene).get(id);
              if (nextDirective) {
                const startOffset = Math.max(0, nextDirective.startOffset || 0);
                previewVideoSeekTargetRef.current.set(id, startOffset);
                if (video.readyState >= 1 && Math.abs(video.currentTime - startOffset) > 0.15) {
                  try {
                    video.currentTime = startOffset;
                  } catch {
                    // ignore seek while prewarming
                  }
                }
              }
            }
          }
        }
      });
    },
    [ensurePreviewVideoLoaded]
  );

  // Redraw whenever visual state changes while paused or entering editor view
  useEffect(() => {
    if (appView === 'editor' && !isPlaying) {
      syncVideosForTime(playTimeRef.current, false);
      drawAtTime(playTimeRef.current, false);
    }
  }, [appView, scenes, settings, subtitles, subtitleStyle, mediaVersion, isPlaying, drawAtTime, syncVideosForTime]);

  // Redraw once Google Fonts finish loading so Turkish display type is crisp immediately
  useEffect(() => {
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        drawAtTime(playTimeRef.current, isPlayingRef.current);
      });
    }
  }, [drawAtTime]);

  // Sync master audio volume/mute
  useEffect(() => {
    audioEngine.setMasterVolume(settings.masterAudioVolume, settings.masterAudioMuted);
  }, [settings.masterAudioVolume, settings.masterAudioMuted]);

  // Attach master audio element URL
  useEffect(() => {
    const audioEl = masterAudioRef.current;
    if (!audioEl) return;
    if (masterAudioItem) {
      if (audioEl.src !== masterAudioItem.url) {
        audioEl.src = masterAudioItem.url;
        audioEl.load();
      }
    } else {
      audioEl.pause();
      audioEl.removeAttribute('src');
      audioEl.load();
    }
  }, [masterAudioItem]);

  // Pre-decode AudioBuffers only for active speech clips and background music (never during import, never for videos).
  // Beat detection runs lazily via lightweight mono low-rate analysis ONLY when bgMusicMediaId is explicitly selected.
  useEffect(() => {
    if (importActiveRef.current || isImporting) return;
    const neededIds = new Set<string>(speechClips.map((c) => c.mediaId));
    if (settings.bgMusicMediaId) {
      neededIds.add(settings.bgMusicMediaId);
    }
    releaseAudioBuffersExcept(neededIds);
    if (mediaItems.length === 0 || neededIds.size === 0) return;
    let cancelled = false;

    if (settings.bgMusicMediaId && settings.bgMusicBeatSnap !== false) {
      const bgItem = mediaItems.find((m) => m.id === settings.bgMusicMediaId && m.kind === 'audio');
      if (bgItem) {
        ensureBgMusicBeatMap(bgItem)
          .then((bm) => {
            if (cancelled || !bm?.bpm) return;
            setSettings((prev) =>
              prev.bgMusicMediaId === bgItem.id && prev.bgMusicBpm !== bm.bpm
                ? { ...prev, bgMusicBpm: bm.bpm }
                : prev
            );
          })
          .catch(() => {});
      }
    }

    for (const mid of neededIds) {
      const item = mediaItems.find((m) => m.id === mid);
      if (!item || item.kind !== 'audio' || getCachedAudioBuffer(mid)) continue;
      decodeMediaToAudioBuffer(item.id, item.url)
        .then(() => {
          if (cancelled) return;
          setBufferSyncVersion((v) => v + 1);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [speechClips, settings.bgMusicMediaId, settings.bgMusicBeatSnap, mediaItems, isImporting]);

  // Live playback rAF loop (supports multi-clip speech scheduling, background music + legacy master audio)
  useEffect(() => {
    if (!isPlaying) {
      audioEngine.stopSpeechClips();
      audioEngine.stopBackgroundMusic();
      if (masterAudioRef.current && !masterAudioRef.current.paused) {
        masterAudioRef.current.pause();
      }
      syncVideosForTime(playTimeRef.current, false);
      return;
    }

    let rafId = 0;
    lastFramePerfRef.current = performance.now();

    const startAudio = async () => {
      await audioEngine.resume();
      const activeClips = latestRef.current.speechClips;
      const audioEl = masterAudioRef.current;

      if (activeClips.length > 0) {
        if (audioEl && !audioEl.paused) {
          audioEl.pause();
        }
        audioEngine.setMasterVolume(settings.masterAudioVolume, settings.masterAudioMuted);
        audioEngine.scheduleSpeechClips(
          activeClips,
          getAllCachedAudioBuffers(),
          playTimeRef.current
        );
      } else if (audioEl && masterAudioItem) {
        audioEngine.stopSpeechClips();
        audioEngine.attachMasterAudio(audioEl);
        audioEngine.setMasterVolume(settings.masterAudioVolume, settings.masterAudioMuted);
        if (Math.abs(audioEl.currentTime - playTimeRef.current) > 0.2) {
          audioEl.currentTime = Math.min(
            Math.max(0, playTimeRef.current),
            Number.isFinite(audioEl.duration) ? Math.max(0, audioEl.duration - 0.05) : playTimeRef.current
          );
        }
        audioEl.play().catch(() => {});
      }

      const st = latestRef.current.settings;
      const bgItem = st.bgMusicMediaId
        ? latestRef.current.mediaItems.find((m) => m.id === st.bgMusicMediaId && m.kind === 'audio')
        : undefined;
      const bgBuf = bgItem ? (getCachedAudioBuffer(bgItem.id) ?? null) : null;
      audioEngine.scheduleBackgroundMusic({
        buffer: bgBuf,
        timelineTimeSec: playTimeRef.current,
        totalDurationSec: latestRef.current.totalDuration,
        volume: st.bgMusicVolume ?? BG_MUSIC_AUTO_BASE_VOLUME,
        muted: Boolean(st.bgMusicMuted),
        loop: st.bgMusicLoop !== false,
        autoDuck: st.bgMusicAutoDuck !== false,
        fadeInOut: st.bgMusicFadeInOut !== false,
        speechClips: activeClips,
        manualVolume: Boolean(st.bgMusicManualVolume),
        musicDrops: st.musicDrops,
      });
    };
    startAudio();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastFramePerfRef.current) / 1000);
      lastFramePerfRef.current = now;

      const prevTime = playTimeRef.current;
      const nextTime = prevTime + dt;
      const total = latestRef.current.totalDuration;

      if (nextTime >= total) {
        playTimeRef.current = total;
        setCurrentTime(total);
        drawAtTime(total, false);
        syncVideosForTime(total, false);
        setIsPlaying(false);
        return;
      }

      playTimeRef.current = nextTime;
      setCurrentTime(nextTime);
      const stTick = latestRef.current.settings;
      if (stTick.sfxEnabled !== false) {
        const sfxList =
          stTick.sfxEvents && stTick.sfxEvents.length > 0
            ? stTick.sfxEvents
            : generateTimelineSfxEvents({
                timings: latestRef.current.timings,
                speechClips: latestRef.current.speechClips,
                sfxEnabled: true,
              });
        audioEngine.triggerSfxEvents(prevTime, nextTime, sfxList);
      }
      syncVideosForTime(nextTime, true);
      drawAtTime(nextTime, true);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      audioEngine.stopSpeechClips();
      audioEngine.stopBackgroundMusic();
      audioEngine.resetSfxPreview();
    };
  }, [
    isPlaying,
    masterAudioItem,
    bgMusicItem,
    speechClips,
    bufferSyncVersion,
    settings.masterAudioVolume,
    settings.masterAudioMuted,
    settings.bgMusicVolume,
    settings.bgMusicManualVolume,
    settings.bgMusicMuted,
    settings.bgMusicLoop,
    settings.bgMusicAutoDuck,
    settings.bgMusicFadeInOut,
    settings.sfxEnabled,
    settings.sfxEvents,
    settings.musicDrops,
    drawAtTime,
    syncVideosForTime,
  ]);

  // Spacebar shortcut for play/pause (disabled on HomeScreen, full-screen lyrics editor, or AI director modal)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (appView !== 'editor' || lyricsEditorOpen || aiDirectorOpen) return;
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') {
        return;
      }
      if (
        exportState.status === 'recording' ||
        newExportState.status === 'recording' ||
        latestRef.current.totalDuration <= 0
      ) {
        return;
      }
      e.preventDefault();
      if (!isPlayingRef.current && playTimeRef.current >= latestRef.current.totalDuration - 0.05) {
        playTimeRef.current = 0;
        setCurrentTime(0);
      }
      setIsPlaying((prev) => !prev);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appView, exportState.status, newExportState.status, lyricsEditorOpen, aiDirectorOpen]);

  // Clean up object URLs, poster cache, and live video decoders on unmount
  useEffect(() => {
    return () => {
      if (exportAbortRef.current) {
        exportAbortRef.current.abort();
      }
      mediaMapRef.current.forEach((entry) => {
        if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement) {
          audioEngine.setVideoAudioGain(entry.element, 0);
          unloadPreviewVideo(entry.element);
        }
      });
      mediaMapRef.current.clear();
      previewVideoSeekTargetRef.current.clear();
      previewVideoMetaQueueRef.current = [];
      clearAllVideoPosters();
    };
  }, []);

  const handleSeek = useCallback(
    (time: number) => {
      const clamped = Math.max(0, Math.min(totalDuration, time));
      playTimeRef.current = clamped;
      setCurrentTime(clamped);

      const activeClips = latestRef.current.speechClips;
      if (activeClips.length > 0) {
        if (isPlayingRef.current) {
          audioEngine.scheduleSpeechClips(activeClips, getAllCachedAudioBuffers(), clamped);
        }
      } else {
        const audioEl = masterAudioRef.current;
        if (audioEl && masterAudioItem) {
          const dur = Number.isFinite(audioEl.duration) ? audioEl.duration : null;
          audioEl.currentTime = dur ? Math.min(dur - 0.05, clamped) : clamped;
        }
      }

      audioEngine.resetSfxPreview();
      if (isPlayingRef.current) {
        const st = latestRef.current.settings;
        const bgBuf = bgMusicItem ? (getCachedAudioBuffer(bgMusicItem.id) ?? null) : null;
        if (bgBuf) {
          audioEngine.scheduleBackgroundMusic({
            buffer: bgBuf,
            timelineTimeSec: clamped,
            totalDurationSec: latestRef.current.totalDuration,
            volume: st.bgMusicVolume ?? BG_MUSIC_AUTO_BASE_VOLUME,
            muted: Boolean(st.bgMusicMuted),
            loop: st.bgMusicLoop !== false,
            autoDuck: st.bgMusicAutoDuck !== false,
            fadeInOut: st.bgMusicFadeInOut !== false,
            speechClips: activeClips,
            manualVolume: Boolean(st.bgMusicManualVolume),
            musicDrops: st.musicDrops,
          });
        } else {
          audioEngine.stopBackgroundMusic();
        }
      }

      syncVideosForTime(clamped, isPlayingRef.current);
      drawAtTime(clamped, isPlayingRef.current);
    },
    [totalDuration, masterAudioItem, bgMusicItem, syncVideosForTime, drawAtTime]
  );

  const handleTogglePlay = useCallback(() => {
    if (latestRef.current.totalDuration <= 0) return;
    if (!isPlayingRef.current && playTimeRef.current >= latestRef.current.totalDuration - 0.05) {
      playTimeRef.current = 0;
      setCurrentTime(0);
      if (masterAudioRef.current && masterAudioItem) {
        masterAudioRef.current.currentTime = 0;
      }
    }
    setIsPlaying((prev) => !prev);
  }, [masterAudioItem]);

  const handleRestart = useCallback(() => {
    if (latestRef.current.totalDuration <= 0) return;
    handleSeek(0);
    setIsPlaying(true);
  }, [handleSeek]);

  const handlePrevScene = useCallback(() => {
    if (!activeInfo) return;
    const prevIdx = Math.max(0, activeInfo.current.index - 1);
    const target = timings[prevIdx];
    if (target) {
      setSelectedSceneId(target.scene.id);
      handleSeek(target.start + 0.02);
    }
  }, [activeInfo, timings, handleSeek]);

  const handleNextScene = useCallback(() => {
    if (!activeInfo) return;
    const nextIdx = Math.min(timings.length - 1, activeInfo.current.index + 1);
    const target = timings[nextIdx];
    if (target) {
      setSelectedSceneId(target.scene.id);
      handleSeek(target.start + 0.02);
    }
  }, [activeInfo, timings, handleSeek]);

  const handleSelectSceneFromTimeline = useCallback(
    (scene: Scene, startTime: number) => {
      setSelectedSceneId(scene.id);
      // Jump to a representative frame inside the scene so user sees settled motion immediately
      const jumpOffset = Math.min(0.95, scene.duration * 0.35);
      handleSeek(startTime + jumpOffset);
      setActiveTab('scene');
      setMobileTab('scene');
    },
    [handleSeek]
  );

  /**
   * Atomically updates scenes and shifts every SpeechClip & SubtitleSegment so voiceovers and
   * subtitles stay strictly locked onto their owning scenes across inserts, reorders, duplicates,
   * deletions, and duration adjustments.
   */
  const commitScenesMutation = useCallback((updater: (prev: Scene[]) => Scene[]) => {
    const snap = latestRef.current;
    const prevScenes = snap.scenes;
    const nextScenes = updater(prevScenes);
    const { clips: nextClips, subtitles: nextSubs } = shiftMediaOnSceneChange(
      prevScenes,
      nextScenes,
      snap.speechClips,
      snap.subtitles
    );
    latestRef.current.scenes = nextScenes;
    latestRef.current.speechClips = nextClips;
    latestRef.current.subtitles = nextSubs;
    setScenes(nextScenes);
    if (nextClips !== snap.speechClips) {
      setSpeechClips(nextClips);
    }
    if (nextSubs !== snap.subtitles) {
      setSubtitles(nextSubs);
    }
    return { prevScenes, nextScenes };
  }, []);

  const handleUpdateScene = useCallback(
    (updated: Scene) => {
      commitScenesMutation((prev) =>
        prev.map((s) => (s.id === updated.id ? updated : s))
      );
    },
    [commitScenesMutation]
  );

  const handleApplyTransitionToAll = useCallback(
    (
      transition: TransitionType,
      transitionDuration: number,
      transitionDirection?: TransitionDirection
    ) => {
      commitScenesMutation((prev) =>
        prev.map((s) => ({
          ...s,
          transition,
          transitionDuration: Math.max(0.2, Math.min(1.8, transitionDuration)),
          transitionDirection,
        }))
      );
    },
    [commitScenesMutation]
  );

  const handleOpenAddSceneModal = useCallback(() => {
    setTemplateModal({ open: true, mode: 'add', initialType: 'title' });
  }, []);

  const handleOpenChangeTemplateModal = useCallback((scene: Scene) => {
    setTemplateModal({
      open: true,
      mode: 'change',
      sceneType: scene.type,
      currentTemplateId: scene.templateId || 1,
    });
  }, []);

  const handleAddScene = useCallback(
    (type: SceneType, templateId = 1) => {
      let next = createSceneByType(type, templateId);
      if (next.type === 'media') {
        next.layout = templateId === 1 ? 'fullscreen' : 'framed';
        if (isMultiFieldMediaTemplate(templateId)) {
          next = hydrateMediaSceneDefaults(next, templateId);
        }
      } else if (next.type === 'title' && isMultiFieldTitleTemplate(templateId)) {
        next = hydrateTitleSceneDefaults(next, templateId);
      } else if (next.type === 'cards' && isMultiFieldCardsTemplate(templateId)) {
        next = hydrateCardsSceneDefaults(next, templateId);
      } else if (next.type === 'list' && isMultiFieldListTemplate(templateId)) {
        next = hydrateListSceneDefaults(next, templateId);
      } else if (next.type === 'stat' && isMultiFieldStatTemplate(templateId)) {
        next = hydrateStatSceneDefaults(next, templateId);
      } else if (next.type === 'cta' && isMultiFieldCtaTemplate(templateId)) {
        next = hydrateCtaSceneDefaults(next, templateId);
      }
      const newStart = getTotalDuration(latestRef.current.scenes);
      commitScenesMutation((prev) => [...prev, next]);
      setSelectedSceneId(next.id);
      setActiveTab('scene');
      setMobileTab('scene');
      setTimeout(() => {
        playTimeRef.current = newStart + 0.6;
        setCurrentTime(newStart + 0.6);
        drawAtTime(newStart + 0.6, false);
      }, 20);
    },
    [commitScenesMutation, drawAtTime]
  );

  const handleChangeSelectedTemplate = useCallback(
    (templateId: number) => {
      if (!selectedScene) return;
      if (selectedScene.type === 'media') {
        const updated = {
          ...selectedScene,
          templateId,
          layout: (templateId === 1 ? 'fullscreen' : 'framed') as 'fullscreen' | 'framed',
        };
        handleUpdateScene(
          isMultiFieldMediaTemplate(templateId)
            ? hydrateMediaSceneDefaults(updated, templateId)
            : updated
        );
      } else if (selectedScene.type === 'title' && isMultiFieldTitleTemplate(templateId)) {
        handleUpdateScene(hydrateTitleSceneDefaults(selectedScene, templateId));
      } else if (selectedScene.type === 'cards' && isMultiFieldCardsTemplate(templateId)) {
        handleUpdateScene(hydrateCardsSceneDefaults(selectedScene, templateId));
      } else if (selectedScene.type === 'list' && isMultiFieldListTemplate(templateId)) {
        handleUpdateScene(hydrateListSceneDefaults(selectedScene, templateId));
      } else if (selectedScene.type === 'stat' && isMultiFieldStatTemplate(templateId)) {
        handleUpdateScene(hydrateStatSceneDefaults(selectedScene, templateId));
      } else if (selectedScene.type === 'cta' && isMultiFieldCtaTemplate(templateId)) {
        handleUpdateScene(hydrateCtaSceneDefaults(selectedScene, templateId));
      } else {
        handleUpdateScene({ ...selectedScene, templateId });
      }
    },
    [selectedScene, handleUpdateScene]
  );

  const handleDuplicateScene = useCallback(
    (sceneId: string) => {
      commitScenesMutation((prev) => {
        const idx = prev.findIndex((s) => s.id === sceneId);
        if (idx === -1) return prev;
        const original = prev[idx];
        const cloned: Scene = JSON.parse(JSON.stringify(original));
        cloned.id = createId('scene');
        if (cloned.type === 'cards') {
          cloned.cards = cloned.cards.map((c) => ({ ...c, id: createId('card') }));
        } else if (cloned.type === 'list') {
          cloned.items = cloned.items.map((it) => ({ ...it, id: createId('item') }));
        }
        const next = [...prev.slice(0, idx + 1), cloned, ...prev.slice(idx + 1)];
        setSelectedSceneId(cloned.id);
        return next;
      });
    },
    [commitScenesMutation]
  );

  const handleDeleteScene = useCallback(
    (sceneId: string) => {
      commitScenesMutation((prev) => {
        const idx = prev.findIndex((s) => s.id === sceneId);
        const next = prev.filter((s) => s.id !== sceneId);
        if (next.length === 0) {
          setSelectedSceneId('');
          setIsPlaying(false);
          playTimeRef.current = 0;
          setCurrentTime(0);
        } else {
          const fallback = next[Math.min(idx, next.length - 1)];
          if (fallback) setSelectedSceneId(fallback.id);
        }
        return next;
      });
    },
    [commitScenesMutation]
  );

  const handleMoveScene = useCallback(
    (sceneId: string, direction: -1 | 1) => {
      const { nextScenes } = commitScenesMutation((prev) => {
        const idx = prev.findIndex((s) => s.id === sceneId);
        const target = idx + direction;
        if (idx === -1 || target < 0 || target >= prev.length) return prev;
        const next = [...prev];
        const [moved] = next.splice(idx, 1);
        next.splice(target, 0, moved);
        return next;
      });

      if (!isPlayingRef.current && latestRef.current.selectedSceneId === sceneId) {
        const nextTiming = buildSceneTimings(nextScenes).find((t) => t.scene.id === sceneId);
        if (nextTiming) {
          const seekTo = nextTiming.start + Math.min(0.6, (nextTiming.end - nextTiming.start) * 0.25);
          playTimeRef.current = seekTo;
          setCurrentTime(seekTo);
          setTimeout(() => drawAtTime(seekTo, false), 15);
        }
      }
    },
    [commitScenesMutation, drawAtTime]
  );

  const handleReorderScene = useCallback(
    (fromIndex: number, toIndex: number) => {
      let movedId = '';
      const { nextScenes } = commitScenesMutation((prev) => {
        if (
          fromIndex === toIndex ||
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= prev.length ||
          toIndex >= prev.length
        ) {
          return prev;
        }
        const next = [...prev];
        const [moved] = next.splice(fromIndex, 1);
        movedId = moved.id;
        next.splice(toIndex, 0, moved);
        return next;
      });

      if (movedId && !isPlayingRef.current && latestRef.current.selectedSceneId === movedId) {
        const nextTiming = buildSceneTimings(nextScenes).find((t) => t.scene.id === movedId);
        if (nextTiming) {
          const seekTo = nextTiming.start + Math.min(0.6, (nextTiming.end - nextTiming.start) * 0.25);
          playTimeRef.current = seekTo;
          setCurrentTime(seekTo);
          setTimeout(() => drawAtTime(seekTo, false), 15);
        }
      }
    },
    [commitScenesMutation, drawAtTime]
  );

  const hydrateMediaElement = useCallback(
    (item: MediaItem, persistMeta: boolean) => {
      const { id, kind, url, name } = item;
      const metaStartedAt = getPerfNow();
      if (kind === 'image') {
        const img = new Image();
        img.onload = () => {
          const fp = buildMediaFingerprint(item);
          const cachedFocal = getCachedFocalPoint(fp);
          mediaMapRef.current.set(id, {
            element: img,
            kind: 'image',
            width: img.naturalWidth,
            height: img.naturalHeight,
            focalX: cachedFocal?.x ?? 0.5,
            focalY: cachedFocal?.y ?? 0.5,
          });
          setMediaItems((prev) =>
            prev.map((m) =>
              m.id === id
                ? { ...m, width: img.naturalWidth, height: img.naturalHeight }
                : m
            )
          );
          if (persistMeta) {
            updateMediaRecordMetadata(id, {
              width: img.naturalWidth,
              height: img.naturalHeight,
            });
          }
          console.info(
            `[WeroImport] Meta (görsel): ${name} — ${Math.round(getPerfNow() - metaStartedAt)} ms`
          );
          setMediaVersion((v) => v + 1);
          if (!cachedFocal) {
            enqueueFocalDetection({
              id,
              name,
              kind: 'image',
              fp,
              element: img,
              width: img.naturalWidth,
              height: img.naturalHeight,
            });
          }
        };
        img.src = url;
      } else if (kind === 'video') {
        // Never keep uploaded library videos open as live decoders in RAM.
        // Only probe metadata sequentially if missing; preview decoders open on demand via syncVideosForTime.
        if (!item.width || !item.height || !item.duration) {
          enqueueVideoMetaProbe(item, persistMeta);
        }
      } else if (kind === 'audio') {
        const probe = new Audio();
        probe.preload = 'metadata';
        probe.onloadedmetadata = () => {
          if (Number.isFinite(probe.duration)) {
            const dur = probe.duration;
            setMediaItems((prev) =>
              prev.map((m) => (m.id === id ? { ...m, duration: dur } : m))
            );
            if (persistMeta) {
              updateMediaRecordMetadata(id, { duration: dur });
            }
          }
          console.info(
            `[WeroImport] Meta (ses): ${name} — ${Math.round(getPerfNow() - metaStartedAt)} ms`
          );
          probe.removeAttribute('src');
        };
        probe.src = url;
      }
    },
    [enqueueFocalDetection, enqueueVideoMetaProbe]
  );

  // Hydrate all saved media, projects, and exported videos from IndexedDB on startup
  useEffect(() => {
    let active = true;

    const hydrateAll = async () => {
      await requestPersistentDeviceStorage();

      const [storedMedia, storedProjects, storedExports, savedActiveId, encoderBoot] =
        await Promise.all([
          loadAllMediaRecords(),
          loadAllProjects(),
          loadAllExportedVideoMetas(),
          getActiveProjectId(),
          initAppEncoderSettingsOnStartup(getCurrentAppVersion()),
        ]);
      if (!active) return;

      setAppEncoderSettings(encoderBoot.state);
      if (encoderBoot.crashedPreviously) {
        console.warn(
          '[WeroEncode] Önceki çalıştırmada donanım kodlayıcı ön testinde kapanma tespit edildi; bu cihaz ve sürüm için donanım modu devre dışı bırakıldı.'
        );
      }

      // 1. Restore uploaded media files (Blob -> fresh ObjectURL, zero alteration)
      if (storedMedia.length > 0) {
        const restoredItems: MediaItem[] = storedMedia.map((rec) => ({
          id: rec.id,
          name: rec.name,
          kind: rec.kind,
          mimeType: rec.mimeType,
          url: URL.createObjectURL(rec.blob),
          size: rec.size,
          duration: rec.duration,
          width: rec.width,
          height: rec.height,
        }));
        setMediaItems(restoredItems);
        restoredItems.forEach((item) => hydrateMediaElement(item, false));
      }

      // 2. Restore exported videos list
      setExportedVideos(storedExports);

      // 3. Restore saved projects cleanly (do not create phantom empty project on cold start)
      if (storedProjects.length > 0 && !hasPersistedActiveProjectRef.current) {
        hasPersistedActiveProjectRef.current = true;
        setSavedProjects(storedProjects);
        const chosen =
          (savedActiveId && storedProjects.find((p) => p.id === savedActiveId)) ||
          storedProjects[0];

        const restoredSettings = normalizeProjectSettings(chosen.settings);
        const restoredSubStyle = normalizeSubtitleStyle(chosen.subtitleStyle);
        const restoredPrefs = normalizeEditorPrefs(chosen.editorPrefs);

        projectCreatedAtRef.current = chosen.createdAt || Date.now();
        setActiveProjectId(chosen.id);
        setProjectName(chosen.name || 'Projem 1');
        setScenes(chosen.scenes || []);
        setSettings(restoredSettings);
        setSubtitles(chosen.subtitles || []);
        setSubtitleStyle(restoredSubStyle);
        setSpeechClips(chosen.speechClips || []);
        setEditorPrefs(restoredPrefs);
        if (restoredPrefs.activeTab) setActiveTab(restoredPrefs.activeTab);
        if (restoredPrefs.mobileTab) setMobileTab(restoredPrefs.mobileTab);
        setSelectedSceneId(chosen.selectedSceneId || chosen.scenes[0]?.id || '');
        setProjectThumbnailMeta(chosen.thumbnailMeta ?? null);

        const initialSeek =
          chosen.scenes.length > 0 ? Math.min(0.8, (chosen.scenes[0]?.duration || 3) * 0.25) : 0;
        playTimeRef.current = initialSeek;
        setCurrentTime(initialSeek);
        persistActiveProjectId(chosen.id);

        // Restore persisted thumbnail Blob from IndexedDB for the active project
        try {
          const savedThumb = await loadProjectThumbnailRecord(chosen.id);
          if (active && savedThumb?.blob) {
            const restoredUrl = URL.createObjectURL(savedThumb.blob);
            const restoredBundle: YouTubeThumbnailBundle = {
              blob: savedThumb.blob,
              objectUrl: restoredUrl,
              mimeType: savedThumb.meta.mimeType,
              extension: savedThumb.meta.extension,
              byteSize: savedThumb.meta.byteSize || savedThumb.blob.size,
              templateId: savedThumb.meta.templateId,
              templateName: savedThumb.meta.templateName,
              draft: savedThumb.meta.draft,
              isCustom: savedThumb.meta.isCustom,
              source: savedThumb.meta.source,
              sourceMediaId: savedThumb.meta.sourceMediaId ?? null,
              updatedAt: savedThumb.meta.updatedAt,
              savedGalleryLocation: savedThumb.meta.savedGalleryLocation ?? null,
              savedGalleryUri: savedThumb.meta.savedGalleryUri ?? null,
            };
            youtubeThumbnailRef.current = restoredBundle;
            setYoutubeThumbnail(restoredBundle);
            setProjectThumbnailMeta(savedThumb.meta);
            const restoredSlots = savedThumb.customSlotBlobs ? { ...savedThumb.customSlotBlobs } : {};
            thumbnailSlotBlobsRef.current = restoredSlots;
            setThumbnailSlotBlobs(restoredSlots);
            setYoutubeThumbnailMode(savedThumb.meta.source === 'library' ? 'library' : 'template');
            setSelectedThumbnailMediaId(savedThumb.meta.sourceMediaId ?? null);
          }
        } catch (err) {
          pushDiagnosticLog('WARN', 'THUMBNAIL', 'Kayıtlı kapak yüklenemedi', err);
        }
      } else {
        hasPersistedActiveProjectRef.current = false;
        setSavedProjects([]);
      }

      isStorageHydratedRef.current = true;
    };

    hydrateAll();
    return () => {
      active = false;
    };
  }, [hydrateMediaElement]);

  // Remember user's preferred defaults whenever settings, subtitle style, or editor preferences change
  useEffect(() => {
    if (!isStorageHydratedRef.current || !hasPersistedActiveProjectRef.current) return;
    saveRememberedDefaults(settings, subtitleStyle, editorPrefs);
  }, [settings, subtitleStyle, editorPrefs]);

  const flushCurrentProjectSave = useCallback(async () => {
    if (!isStorageHydratedRef.current || !hasPersistedActiveProjectRef.current) return;
    const snap = latestRef.current;
    const record: SavedProjectRecord = {
      id: snap.activeProjectId,
      name: snap.projectName || 'Adsız Proje',
      scenes: snap.scenes,
      settings: normalizeProjectSettings(snap.settings),
      subtitles: snap.subtitles,
      subtitleStyle: normalizeSubtitleStyle(snap.subtitleStyle),
      speechClips: snap.speechClips,
      selectedSceneId: snap.selectedSceneId,
      editorPrefs: normalizeEditorPrefs(snap.editorPrefs),
      aiDiagnosticSummary: snap.aiDiagnosticSummary,
      youtubeCustomTitles: snap.youtubeCustomTitles,
      thumbnailMeta: snap.projectThumbnailMeta,
      createdAt: projectCreatedAtRef.current,
      updatedAt: Date.now(),
    };
    await saveProjectRecord(record);
    setSavedProjects((prev) => {
      const filtered = prev.filter((p) => p.id !== record.id);
      return [record, ...filtered].sort((a, b) => b.updatedAt - a.updatedAt);
    });
  }, []);

  // Auto-save active project swiftly whenever scenes, settings, subtitles, speech clips, prefs, or name changes
  useEffect(() => {
    if (!isStorageHydratedRef.current || !hasPersistedActiveProjectRef.current) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushCurrentProjectSave();
    }, 100);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        void flushCurrentProjectSave();
      }
    };
  }, [
    activeProjectId,
    projectName,
    scenes,
    settings,
    subtitles,
    subtitleStyle,
    speechClips,
    aiDiagnosticSummary,
    youtubeCustomTitles,
    projectThumbnailMeta,
    editorPrefs,
    effectiveSelectedId,
    flushCurrentProjectSave,
  ]);

  // Flush immediately if app goes to background or closes on mobile/desktop
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        flushCurrentProjectSave();
      }
    };
    const onPageHide = () => {
      flushCurrentProjectSave();
    };
    const onBeforeUnload = () => {
      flushCurrentProjectSave();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [flushCurrentProjectSave]);

  // Single-pass lightweight local media upload: header metadata only (zero poster seek, zero PCM decode) + safe IndexedDB persistence
  const handleUploadFiles = useCallback(
    async (files: FileList | File[]): Promise<MediaItem[]> => {
      const list = Array.from(files).filter((file) => Boolean(detectMediaKind(file)));
      if (list.length === 0) return [];

      const addedItems: MediaItem[] = [];
      const failedItems: Array<{ name: string; reason: string; detailMessage: string }> = [];
      let firstAudioId: string | undefined;

      importActiveRef.current = true;
      importCancelRef.current = false;
      importStartedAtRef.current = Date.now();
      setPosterExtractionPaused(true);

      const cleanupCancelledItem = (itemId: string, objectUrl: string) => {
        setMediaItems((prev) => prev.filter((m) => m.id !== itemId));
        const entry = mediaMapRef.current.get(itemId);
        if (entry?.kind === 'video' && entry.element instanceof HTMLVideoElement) {
          unloadPreviewVideo(entry.element);
        } else if (entry?.kind === 'image' && entry.element instanceof HTMLImageElement) {
          try {
            entry.element.removeAttribute('src');
          } catch {
            // ignore
          }
        }
        mediaMapRef.current.delete(itemId);
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
      };

      try {
        for (let idx = 0; idx < list.length; idx++) {
          if (importCancelRef.current) break;
          const file = list[idx];
          const kind = detectMediaKind(file);
          if (!kind) continue;

          const id = createId('media');
          // Strictly create a single objectURL per imported file
          const url = URL.createObjectURL(file);
          const item: MediaItem = {
            id,
            name: file.name,
            kind,
            mimeType: file.type,
            url,
            size: file.size,
            lastModified: typeof file.lastModified === 'number' ? file.lastModified : undefined,
          };

          // Show file immediately in the list while header metadata & storage complete
          setMediaItems((prev) => [...prev, item]);
          updateDiagnosticStep('import', 'Dosya bilgisi alınıyor…', `${file.name} (${idx + 1}/${list.length})`, true);
          setImportProgress({
            fileName: file.name,
            stepLabel: 'Dosya bilgisi alınıyor…',
            currentIndex: idx + 1,
            totalCount: list.length,
            elapsedSec: Math.max(0, Math.floor((Date.now() - importStartedAtRef.current) / 1000)),
          });

          const metaStartedAt = getPerfNow();
          const meta = await readMediaMetadataOnce(item, (cleanup) => {
            activeImportCleanupRef.current = cleanup;
          });
          console.info(
            `[WeroImport] Meta (${kind}): ${file.name} — ${Math.round(getPerfNow() - metaStartedAt)} ms`
          );

          if (importCancelRef.current) {
            cleanupCancelledItem(id, url);
            break;
          }

          const enrichedItem: MediaItem = {
            ...item,
            width: meta.width ?? item.width,
            height: meta.height ?? item.height,
            duration: meta.duration ?? item.duration,
          };

          if (meta.width || meta.height || meta.duration !== undefined) {
            setMediaItems((prev) =>
              prev.map((m) => (m.id === id ? enrichedItem : m))
            );
          }

          // Check free storage before writing large media blobs to IndexedDB; never crash if full
          const spaceCheck = await checkStorageSpaceForBlob(file.size);
          if (importCancelRef.current) {
            cleanupCancelledItem(id, url);
            break;
          }

          if (!spaceCheck.ok) {
            const quotaErr = new Error(
              formatStorageErrorMessage({ name: 'QuotaExceededError' }, file.name)
            );
            quotaErr.name = 'QuotaExceededError';
            console.warn('[WeroImport] Yetersiz depolama alanı — yalnızca oturumda tutuluyor:', file.name);
            failedItems.push({
              name: file.name,
              reason: spaceCheck.reason ?? 'depolama dolu',
              detailMessage: quotaErr.message,
            });
          } else {
            updateDiagnosticStep('import', 'Kaydediliyor…', `${file.name} (${idx + 1}/${list.length})`, true);
            setImportProgress({
              fileName: file.name,
              stepLabel: 'Kaydediliyor…',
              currentIndex: idx + 1,
              totalCount: list.length,
              elapsedSec: Math.max(0, Math.floor((Date.now() - importStartedAtRef.current) / 1000)),
            });

            const saveStartedAt = getPerfNow();
            try {
              await saveMediaRecord({
                id,
                name: file.name,
                kind,
                mimeType: file.type,
                size: file.size,
                duration: enrichedItem.duration,
                width: enrichedItem.width,
                height: enrichedItem.height,
                blob: file,
                createdAt: Date.now(),
              });
              console.info(
                `[WeroImport] IndexedDB kayıt (${kind}): ${file.name} — ${Math.round(getPerfNow() - saveStartedAt)} ms`
              );
            } catch (err) {
              void reportCriticalDiagnosticError('IMPORT_STORAGE_ERROR', `Dosya kaydedilemedi: ${file.name}`, err);
              failedItems.push({
                name: file.name,
                reason: getShortStorageFailureReason(err),
                detailMessage:
                  err instanceof Error && err.message
                    ? err.message
                    : formatStorageErrorMessage(err, file.name),
              });
            }

            if (importCancelRef.current) {
              cleanupCancelledItem(id, url);
              deleteMediaRecord(id).catch(() => {});
              break;
            }
          }

          // Keep item usable in the active session via its single objectURL even if permanent DB write failed
          addedItems.push(enrichedItem);
          if (kind === 'audio' && !firstAudioId) {
            firstAudioId = id;
          }
          // Images can be cached in memory lightly for instant preview without touching videos/audio
          if (kind === 'image') {
            hydrateMediaElement(enrichedItem, false);
          }
        }
      } finally {
        activeImportCleanupRef.current = null;
        importActiveRef.current = false;
        setImportProgress(null);
        setPosterExtractionPaused(false);
      }

      if (firstAudioId) {
        setSettings((prev) =>
          prev.masterAudioId ? prev : { ...prev, masterAudioId: firstAudioId }
        );
      }

      if (failedItems.length === 1) {
        showStorageNotice(failedItems[0].detailMessage, 'error');
      } else if (failedItems.length > 1) {
        const sampleSummary = failedItems
          .slice(0, 3)
          .map((f) => `${f.name} (${f.reason})`)
          .join(', ');
        const extraCount =
          failedItems.length > 3 ? ` ve ${failedItems.length - 3} dosya daha` : '';
        showStorageNotice(
          `${failedItems.length} dosya kalıcı olarak kaydedilemedi (${sampleSummary}${extraCount}). Bu dosyalar mevcut oturumda geçici olarak çalışmaya devam eder; uygulama kapanırsa yeniden eklemeniz gerekebilir.`,
          'error'
        );
      }

      return addedItems;
    },
    [hydrateMediaElement, showStorageNotice]
  );

  const handleUploadAudioFilesAsync = useCallback(
    async (files: FileList): Promise<MediaItem[]> => handleUploadFiles(files),
    [handleUploadFiles]
  );

  const handleExtendLastSceneTo = useCallback(
    (targetTotalSec: number) => {
      commitScenesMutation((prev) => {
        if (prev.length === 0) return prev;
        const beforeLast = getTotalDuration(prev.slice(0, -1));
        const last = prev[prev.length - 1];
        const neededLastDur = Math.max(last.duration, Math.ceil(targetTotalSec - beforeLast));
        const next = [...prev];
        next[next.length - 1] = { ...last, duration: neededLastDur };
        return next;
      });
    },
    [commitScenesMutation]
  );

  // Aligns inter-scene cuts gently to background music beats without shifting speech clips or subtitle locks
  const handleSnapScenesToBeats = useCallback(async () => {
    const snap = latestRef.current;
    const bgId = snap.settings.bgMusicMediaId;
    if (!bgId || snap.scenes.length < 2) return;
    const bgItem = snap.mediaItems.find((m) => m.id === bgId && m.kind === 'audio');
    if (!bgItem) return;

    const beatMap = await ensureBgMusicBeatMap(bgItem);
    if (!beatMap) return;

    const res = snapScenesToMusicBeats({
      scenes: snap.scenes,
      beatMap,
      speechClips: snap.speechClips,
      subtitles: snap.subtitles,
      loopMusic: snap.settings.bgMusicLoop !== false,
    });
    if (res.snappedCutsCount > 0) {
      latestRef.current.scenes = res.scenes;
      setScenes(res.scenes);
    }
    if (beatMap.bpm && snap.settings.bgMusicBpm !== beatMap.bpm) {
      setSettings((prev) => ({ ...prev, bgMusicBpm: beatMap!.bpm }));
    }
  }, []);

  const handleDeleteMedia = useCallback((mediaId: string) => {
    const targetUrl = latestRef.current.mediaItems.find((m) => m.id === mediaId)?.url;
    setMediaItems((prev) => prev.filter((m) => m.id !== mediaId));

    const cached = mediaMapRef.current.get(mediaId);
    if (cached?.kind === 'video' && cached.element instanceof HTMLVideoElement) {
      audioEngine.setVideoAudioGain(cached.element, 0);
      unloadPreviewVideo(cached.element);
    } else if (cached?.kind === 'image' && cached.element instanceof HTMLImageElement) {
      try {
        cached.element.removeAttribute('src');
      } catch {
        // ignore
      }
    }
    mediaMapRef.current.delete(mediaId);
    previewVideoSeekTargetRef.current.delete(mediaId);
    previewVideoMetaQueueRef.current = previewVideoMetaQueueRef.current.filter(
      (j) => j.item.id !== mediaId
    );
    previewVideoMetaQueuedIdsRef.current.delete(mediaId);
    revokeVideoPoster(mediaId);
    if (targetUrl) {
      try {
        URL.revokeObjectURL(targetUrl);
      } catch {
        // ignore
      }
    }
    focalQueueRef.current = focalQueueRef.current.filter((job) => job.id !== mediaId);
    focalQueuedIdsRef.current.delete(mediaId);
    clearCachedAudioBuffer(mediaId);
    deleteMediaRecord(mediaId);

    setSettings((prev) => {
      if (prev.masterAudioId !== mediaId && prev.bgMusicMediaId !== mediaId) return prev;
      return {
        ...prev,
        ...(prev.masterAudioId === mediaId ? { masterAudioId: undefined } : {}),
        ...(prev.bgMusicMediaId === mediaId ? { bgMusicMediaId: undefined } : {}),
      };
    });
    setSpeechClips((prev) => prev.filter((c) => c.mediaId !== mediaId));
    setScenes((prev) =>
      prev.map((s) =>
        s.type === 'media'
          ? clearDeletedMediaFromScene(s, mediaId)
          : s.mediaId === mediaId
            ? { ...s, mediaId: undefined }
            : s
      )
    );
    setMediaVersion((v) => v + 1);
  }, []);

  const handleAssignToActiveScene = useCallback(
    (mediaId: string) => {
      const item = mediaItems.find((m) => m.id === mediaId);
      if (!item || item.kind === 'audio') return;

      if (selectedScene && selectedScene.type === 'media') {
        const resolved = getResolvedMediaSlots(selectedScene);
        const firstEmptyIdx = resolved.findIndex((sl) => !sl.mediaId);
        const targetIdx = firstEmptyIdx >= 0 ? firstEmptyIdx : 0;
        handleUpdateScene(updateMediaSlot(selectedScene, targetIdx, { mediaId }));
        setActiveTab('scene');
        setMobileTab('scene');
      } else {
        const newScene = createSceneByType('media');
        if (newScene.type === 'media') {
          newScene.mediaId = mediaId;
          newScene.title = item.name.replace(/\.[^.]+$/, '');
          if (item.kind === 'video' && item.duration) {
            newScene.duration = Math.max(2, Math.min(30, Math.round(item.duration)));
          }
        }
        const newStart = getTotalDuration(latestRef.current.scenes);
        commitScenesMutation((prev) => [...prev, newScene]);
        setSelectedSceneId(newScene.id);
        setActiveTab('scene');
        setMobileTab('scene');
        setTimeout(() => {
          playTimeRef.current = newStart + 0.5;
          setCurrentTime(newStart + 0.5);
          syncVideosForTime(newStart + 0.5, false);
          drawAtTime(newStart + 0.5, false);
        }, 40);
      }
    },
    [mediaItems, selectedScene, commitScenesMutation, handleUpdateScene, syncVideosForTime, drawAtTime]
  );

  // Video export (WebCodecs MP4 primary + MediaRecorder fallback)
  const handleStartExport = useCallback(async () => {
    if (exportState.status === 'recording' || scenes.length === 0 || totalDuration <= 0) return;
    await flushCurrentProjectSave();
    setIsPlaying(false);

    // Invalidate any previous background quality check before revoking old blob URL
    exportQualityRunIdRef.current += 1;
    if (exportQualityAbortRef.current) {
      exportQualityAbortRef.current.abort();
      exportQualityAbortRef.current = null;
    }

    // Revoke previous export blob URL if any
    if (exportState.downloadUrl && exportState.downloadUrl.startsWith('blob:')) {
      URL.revokeObjectURL(exportState.downloadUrl);
    }

    const abortController = new AbortController();
    exportAbortRef.current = abortController;

    setExportState({
      status: 'recording',
      progress: 0,
      currentTime: 0,
      totalDuration,
      stageLabel: 'Medya kaynakları ve zaman çizelgesi doğrulanıyor…',
      startedAt: Date.now(),
      mimeType: '',
      fileExtension: '',
      downloadUrl: null,
      fileName: '',
      qualityStatus: null,
      qualityReport: null,
      errorMessage: null,
    });
    updateDiagnosticStep('export', 'Dışa Aktar başlatılıyor', `${scenes.length} sahne`, true);

    const exportMasterAudioEl = masterAudioItem ? masterAudioRef.current : null;
    const exportMediaMap = new Map<string, MediaAssetEntry>(mediaMapRef.current);
    let outcomeStatus = 'ok';

    try {
      isExportingRef.current = true;

      // Pause and mute live preview decoders cleanly while keeping every source open and intact
      for (const [, entry] of exportMediaMap.entries()) {
        if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement) {
          try {
            audioEngine.setVideoAudioGain(entry.element, 0);
            entry.element.pause();
          } catch {
            // ignore pause/mute errors on preview elements
          }
        }
      }
      if (exportMasterAudioEl && !exportMasterAudioEl.paused) {
        try {
          exportMasterAudioEl.pause();
        } catch {
          // ignore
        }
      }

      const gateRes = await ensureExportMediaReadinessGate({
        timings,
        mediaMap: exportMediaMap,
        mediaItems,
        loadMediaBlobById: loadMediaBlobAdapter,
        lazyVideos: true,
        signal: abortController.signal,
        onProgress: (loaded, total, name) => {
          setExportState((prev) => ({
            ...prev,
            stageLabel: name
              ? `Medyalar hazırlanıyor (${loaded}/${total}): ${name}`
              : `Medyalar hazırlanıyor (${loaded}/${total})…`,
          }));
        },
      });
      for (const [mId, entry] of gateRes.mediaMap.entries()) {
        if (entry.kind !== 'video' && !mediaMapRef.current.has(mId)) {
          mediaMapRef.current.set(mId, entry);
        }
      }
      if (gateRes.warningMessage) {
        showStorageNotice(gateRes.warningMessage, 'warning');
      }

      const startValidation = validateExportTimelineSources({
        timings,
        settings,
        mediaMap: gateRes.mediaMap,
        mediaItems,
        masterAudioEl: exportMasterAudioEl,
        speechClips,
      });

      console.info('[WeroExport] Dışa Aktar başlangıç', {
        projectId: activeProjectId,
        sourceCount: startValidation.sources.length,
        valid: startValidation.valid,
        gateHydrated: gateRes.hydratedIds.length,
        gateFailed: gateRes.failedIds.length,
        sources: startValidation.sources.map((s) => ({
          id: s.id,
          kind: s.kind,
          open: s.open,
        })),
      });

      if (!startValidation.valid) {
        throw new Error(
          startValidation.errorMessage ||
            gateRes.warningMessage ||
            'Dışa aktarma başlatılamadı: Eksik veya okunamayan medya kaynağı bulundu.'
        );
      }

      const cleanRes = await runCleanExport({
        caller: 'manual_export',
        timings,
        settings,
        totalDuration,
        mediaMap: gateRes.mediaMap,
        masterAudioEl: exportMasterAudioEl,
        hasAnyAudio,
        subtitles,
        subtitleStyle,
        speechClips,
        mediaItems,
        saveToGallery: true,
        keepPreviewCopy: true,
        signal: abortController.signal,
        adapters: {
          loadMediaBlobById: loadMediaBlobAdapter,
        },
        onProgress: (info) => {
          setExportState((prev) => ({
            ...prev,
            progress: info.progress,
            currentTime: info.currentTime,
            stageLabel: info.stageLabel,
            mimeType: info.mimeType,
            fileExtension: info.extension,
            exportRoute: isNativeExportSupported() ? 'clean_native' : 'js_fallback',
            exportRouteLabel:
              info.routeLabel ??
              prev.exportRouteLabel ??
              (isNativeExportSupported()
                ? EXPORT_ROUTE_LABELS.clean_native
                : EXPORT_ROUTE_LABELS.js_fallback),
            downgradeNotice: info.notice ?? prev.downgradeNotice,
          }));
        },
      });
      if (!isNativeExportSupported() && cleanRes.blob) {
        const savedWeb = await saveAndShareExportedVideo(cleanRes.blob, cleanRes.fileName);
        cleanRes.nativeUri = savedWeb.nativeUri;
        cleanRes.savedLocation = savedWeb.savedLocation;
      }
      const reliableOutcome = {
        route: cleanRes.route,
        routeLabel: cleanRes.routeLabel || EXPORT_ROUTE_LABELS[cleanRes.route],
        fallbackReason: null as string | null,
      };
      const result = {
        ...cleanRes,
        downloadUrl: cleanRes.previewUrl,
      };

      // Persist exported video permanently to IndexedDB for "Videolarım" (blob omitted on native path to save RAM)
      const exportId = createId('vid');
      const createdAt = Date.now();
      const firstTitle =
        scenes.find((s) => s.title.trim())?.title.trim() || projectName || 'Wero Studio Video';
      const exportedRecord = {
        id: exportId,
        projectId: activeProjectId,
        title: firstTitle,
        fileName: result.fileName,
        mimeType: result.mimeType,
        extension: result.extension,
        format: settings.format,
        duration: totalDuration,
        size: result.sizeBytes,
        nativeUri: result.nativeUri,
        previewUri: result.previewUri,
        savedLocation: result.savedLocation,
        createdAt,
        blob: result.blob,
      };
      await saveExportedVideoRecord(exportedRecord);
      setExportedVideos((prev) => [
        {
          id: exportedRecord.id,
          projectId: exportedRecord.projectId,
          title: exportedRecord.title,
          fileName: exportedRecord.fileName,
          mimeType: exportedRecord.mimeType,
          extension: exportedRecord.extension,
          format: exportedRecord.format,
          duration: exportedRecord.duration,
          size: exportedRecord.size,
          nativeUri: exportedRecord.nativeUri,
          previewUri: exportedRecord.previewUri,
          savedLocation: exportedRecord.savedLocation,
          createdAt: exportedRecord.createdAt,
        },
        ...prev,
      ]);

      const resolvedRoute = reliableOutcome.route;
      const integrityNotice = result.integritySkipped
        ? result.integrityMessage || INTEGRITY_TIMEOUT_SKIPPED_MESSAGE
        : null;
      updateDiagnosticStep('export', 'Tamamlandı', `${resolvedRoute} — ${result.fileName}`, true);
      const qualityCheckUrl = result.downloadUrl;
      const qualityRunId = exportQualityRunIdRef.current + 1;
      exportQualityRunIdRef.current = qualityRunId;
      const qualityAbort = new AbortController();
      exportQualityAbortRef.current = qualityAbort;

      setExportState({
        status: 'done',
        progress: 100,
        currentTime: totalDuration,
        totalDuration,
        stageLabel: 'Tamamlandı',
        mimeType: result.mimeType,
        fileExtension: result.extension,
        downloadUrl: qualityCheckUrl,
        fileName: result.fileName,
        nativeUri: result.nativeUri,
        savedLocation: result.savedLocation,
        exportRoute: resolvedRoute,
        exportRouteLabel: reliableOutcome.routeLabel,
        fallbackNotice: reliableOutcome.fallbackReason,
        downgradeNotice: result.downgradeNotice ?? null,
        integrityNotice,
        actualResolution: result.actualResolution,
        actualFps: result.actualFps,
        qualityStatus: qualityCheckUrl ? 'checking' : 'unavailable',
        qualityReport: qualityCheckUrl
          ? null
          : createUnavailableQualityReport('Önizleme adresi bulunamadı'),
        errorMessage: null,
      });

      // Run technical quality guard strictly in background — never blocks or fails export
      if (qualityCheckUrl) {
        const expectedHasAudio = hasAnyAudio;
        const expectedDuration = totalDuration;
        void measureExportQuality({
          blobUrl: qualityCheckUrl,
          targetDurationSec: expectedDuration,
          hasExpectedAudio: expectedHasAudio,
          signal: qualityAbort.signal,
        })
          .then((report) => {
            if (exportQualityRunIdRef.current !== qualityRunId || qualityAbort.signal.aborted) {
              return;
            }
            setExportState((prev) => {
              if (prev.status !== 'done' || prev.downloadUrl !== qualityCheckUrl) {
                return prev;
              }
              return {
                ...prev,
                qualityStatus: report.status === 'unavailable' ? 'unavailable' : 'done',
                qualityReport: report,
              };
            });
          })
          .catch((qErr) => {
            if (exportQualityRunIdRef.current !== qualityRunId || qualityAbort.signal.aborted) {
              return;
            }
            const unavailable = createUnavailableQualityReport(
              qErr instanceof Error ? qErr.message : 'Kontrol yapılamadı'
            );
            setExportState((prev) => {
              if (prev.status !== 'done' || prev.downloadUrl !== qualityCheckUrl) {
                return prev;
              }
              return {
                ...prev,
                qualityStatus: 'unavailable',
                qualityReport: unavailable,
              };
            });
          });
      }

      // Trigger automatic browser file download when running on web
      if (!isNativeExportSupported() && result.downloadUrl) {
        const a = document.createElement('a');
        a.href = result.downloadUrl;
        a.download = result.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {
      outcomeStatus = 'error';
      const msg = err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.';
      if (!abortController.signal.aborted) {
        void reportCriticalDiagnosticError('EXPORT_ERROR', msg, err);
        setExportState((prev) => ({
          ...prev,
          status: 'error',
          errorMessage: msg,
        }));
      }
    } finally {
      exportAbortRef.current = null;
      isExportingRef.current = false;
      const endValidation = validateExportTimelineSources({
        timings,
        settings,
        mediaMap: mediaMapRef.current,
        mediaItems,
        masterAudioEl: exportMasterAudioEl,
        speechClips,
      });
      console.info('[WeroExport] Dışa Aktar bitiş', {
        projectId: activeProjectId,
        status: outcomeStatus,
        sourceCount: endValidation.sources.length,
        sources: endValidation.sources.map((s) => ({
          id: s.id,
          kind: s.kind,
          open: s.open,
        })),
      });
      syncVideosForTime(playTimeRef.current, false);
      drawAtTime(playTimeRef.current, false);
    }
  }, [
    exportState.status,
    exportState.downloadUrl,
    timings,
    settings,
    totalDuration,
    masterAudioItem,
    hasAnyAudio,
    subtitles,
    subtitleStyle,
    speechClips,
    mediaItems,
    scenes,
    projectName,
    activeProjectId,
    flushCurrentProjectSave,
    syncVideosForTime,
    drawAtTime,
  ]);

  // Project & "Videolarım" handlers
  const applyProjectToWorkspace = useCallback(
    (proj: SavedProjectRecord) => {
      setIsPlaying(false);
      const nextSettings = normalizeProjectSettings(proj.settings);
      const nextSubStyle = normalizeSubtitleStyle(proj.subtitleStyle);
      const nextPrefs = normalizeEditorPrefs(proj.editorPrefs);

      projectCreatedAtRef.current = proj.createdAt || Date.now();
      setActiveProjectId(proj.id);
      setProjectName(proj.name);
      setScenes(proj.scenes);
      setSettings(nextSettings);
      setSubtitles(proj.subtitles || []);
      setSubtitleStyle(nextSubStyle);
      setSpeechClips(proj.speechClips || []);
      setAiDiagnosticSummary(proj.aiDiagnosticSummary);
      setYoutubeCustomTitles(Array.isArray(proj.youtubeCustomTitles) ? proj.youtubeCustomTitles : []);
      setEditorPrefs(nextPrefs);
      if (nextPrefs.activeTab) setActiveTab(nextPrefs.activeTab);
      if (nextPrefs.mobileTab) setMobileTab(nextPrefs.mobileTab);
      setSelectedSceneId(proj.selectedSceneId || proj.scenes[0]?.id || '');
      setProjectThumbnailMeta(proj.thumbnailMeta ?? null);
      setThumbnailNotice(null);
      persistActiveProjectId(proj.id);

      // Immediately clear previous project's live thumbnail ref, then hydrate target project's saved thumbnail
      youtubeThumbnailRef.current = null;
      setYoutubeThumbnail((prev) => {
        if (prev?.objectUrl) {
          try {
            URL.revokeObjectURL(prev.objectUrl);
          } catch {
            // ignore
          }
        }
        return null;
      });
      thumbnailSlotBlobsRef.current = {};
      setThumbnailSlotBlobs({});
      setYoutubeThumbnailMode(proj.thumbnailMeta?.source === 'library' ? 'library' : 'template');
      setSelectedThumbnailMediaId(proj.thumbnailMeta?.sourceMediaId ?? null);

      void loadProjectThumbnailRecord(proj.id).then((savedThumb) => {
        if (latestRef.current.activeProjectId !== proj.id || !savedThumb?.blob) return;
        const restoredUrl = URL.createObjectURL(savedThumb.blob);
        const restoredBundle: YouTubeThumbnailBundle = {
          blob: savedThumb.blob,
          objectUrl: restoredUrl,
          mimeType: savedThumb.meta.mimeType,
          extension: savedThumb.meta.extension,
          byteSize: savedThumb.meta.byteSize || savedThumb.blob.size,
          templateId: savedThumb.meta.templateId,
          templateName: savedThumb.meta.templateName,
          draft: savedThumb.meta.draft,
          isCustom: savedThumb.meta.isCustom,
          source: savedThumb.meta.source,
          sourceMediaId: savedThumb.meta.sourceMediaId ?? null,
          updatedAt: savedThumb.meta.updatedAt,
          savedGalleryLocation: savedThumb.meta.savedGalleryLocation ?? null,
          savedGalleryUri: savedThumb.meta.savedGalleryUri ?? null,
        };
        youtubeThumbnailRef.current = restoredBundle;
        setYoutubeThumbnail(restoredBundle);
        setProjectThumbnailMeta(savedThumb.meta);
        const restoredSlots = savedThumb.customSlotBlobs ? { ...savedThumb.customSlotBlobs } : {};
        thumbnailSlotBlobsRef.current = restoredSlots;
        setThumbnailSlotBlobs(restoredSlots);
      });

      const startAt =
        proj.scenes.length > 0 ? Math.min(0.8, (proj.scenes[0]?.duration || 3) * 0.25) : 0;
      playTimeRef.current = startAt;
      setCurrentTime(startAt);
      setTimeout(() => {
        syncVideosForTime(startAt, false);
        drawAtTime(startAt, false);
      }, 30);
    },
    [syncVideosForTime, drawAtTime]
  );

  const handleSelectSavedProject = useCallback(
    async (projectId: string) => {
      await flushCurrentProjectSave();
      const target = savedProjects.find((p) => p.id === projectId);
      if (target) {
        hasPersistedActiveProjectRef.current = true;
        applyProjectToWorkspace(target);
        setAppView('editor');
      }
    },
    [flushCurrentProjectSave, savedProjects, applyProjectToWorkspace]
  );

  const handleCreateNewProject = useCallback(async () => {
    await flushCurrentProjectSave();
    const defaults = loadRememberedDefaults();
    const nextNum = savedProjects.length + 1;
    const newProj: SavedProjectRecord = {
      id: createId('proj'),
      name: `Projem ${nextNum}`,
      scenes: [],
      settings: defaults.settings,
      subtitles: [],
      subtitleStyle: defaults.subtitleStyle,
      speechClips: [],
      selectedSceneId: '',
      editorPrefs: defaults.editorPrefs,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    hasPersistedActiveProjectRef.current = true;
    await saveProjectRecord(newProj);
    setSavedProjects((prev) => [newProj, ...prev]);
    applyProjectToWorkspace(newProj);
    setAppView('editor');
  }, [flushCurrentProjectSave, savedProjects.length, applyProjectToWorkspace]);

  const handleDuplicateSavedProject = useCallback(
    async (projectId: string) => {
      await flushCurrentProjectSave();
      const source = savedProjects.find((p) => p.id === projectId);
      if (!source) return;
      const cloned: SavedProjectRecord = {
        ...(JSON.parse(JSON.stringify(source)) as SavedProjectRecord),
        id: createId('proj'),
        name: `${source.name} (Kopya)`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await saveProjectRecord(cloned);
      await duplicateProjectThumbnailRecord(source.id, cloned.id).catch(() => {});
      setSavedProjects((prev) => [cloned, ...prev]);
    },
    [flushCurrentProjectSave, savedProjects]
  );

  const handleRenameSavedProject = useCallback(
    async (projectId: string, newName: string) => {
      if (projectId === activeProjectId) {
        setProjectName(newName);
      }
      const target = savedProjects.find((p) => p.id === projectId);
      if (target) {
        const updated = { ...target, name: newName, updatedAt: Date.now() };
        await saveProjectRecord(updated);
        setSavedProjects((prev) =>
          prev.map((p) => (p.id === projectId ? updated : p))
        );
      }
    },
    [activeProjectId, savedProjects]
  );

  const handleDeleteSavedProject = useCallback(
    async (projectId: string) => {
      await deleteProjectRecord(projectId);
      await deleteProjectThumbnailRecord(projectId).catch(() => {});
      const remaining = savedProjects.filter((p) => p.id !== projectId);

      if (remaining.length === 0) {
        const defaults = loadRememberedDefaults();
        hasPersistedActiveProjectRef.current = false;
        setSavedProjects([]);
        setIsPlaying(false);
        isPlayingRef.current = false;
        audioEngine.stopSpeechClips();
        audioEngine.stopBackgroundMusic();
        setActiveProjectId(createId('proj'));
        setProjectName('Projem 1');
        setScenes([]);
        setSettings(defaults.settings);
        setSubtitles([]);
        setSubtitleStyle(defaults.subtitleStyle);
        setSpeechClips([]);
        setEditorPrefs(defaults.editorPrefs);
        setSelectedSceneId('');
        playTimeRef.current = 0;
        setCurrentTime(0);
        setMyVideosOpen(false);
        setAppView('home');
      } else {
        setSavedProjects(remaining);
        if (projectId === activeProjectId) {
          applyProjectToWorkspace(remaining[0]);
        }
      }
    },
    [savedProjects, activeProjectId, applyProjectToWorkspace]
  );

  const handleGoHome = useCallback(async () => {
    setIsPlaying(false);
    isPlayingRef.current = false;
    audioEngine.stopSpeechClips();
    audioEngine.stopBackgroundMusic();
    if (masterAudioRef.current && !masterAudioRef.current.paused) {
      masterAudioRef.current.pause();
    }
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await flushCurrentProjectSave();
    const freshProjects = await loadAllProjects().catch(() => null);
    if (freshProjects) {
      setSavedProjects(freshProjects);
    }

    // v1.0.77: Preserve pending YouTube review session across Editor round-trips
    const pending = pendingYouTubeSessionRef.current;
    const snap = latestRef.current;
    if (
      shouldReturnToYouTubeReviewAfterEditorExit({
        pending,
        activeProjectId: snap.activeProjectId,
      }) &&
      pending
    ) {
      const refreshedDraft = buildLocalYouTubePackageDraft({
        scenes: snap.scenes,
        subtitles: snap.subtitles,
        prompt: youtubePromptRef.current,
        projectName:
          (freshProjects ?? savedProjects).find((p) => p.id === snap.activeProjectId)?.name ||
          snap.projectName ||
          'Wero Studio Video',
        format: snap.settings.format,
        outputLanguage: snap.settings.outputLanguage,
        visibility: pending.visibility,
        scheduledLocalIso: pending.scheduledLocalIso,
        rulebook: youtubeRulebookRef.current,
      });
      const mergedPkg = applyPendingYouTubeSessionToPackage(
        {
          ...refreshedDraft,
          customTitles: snap.youtubeCustomTitles,
        },
        pending
      );
      setYoutubeThumbnailMode(pending.thumbnailMode);
      setSelectedThumbnailMediaId(pending.selectedThumbnailMediaId);
      dispatchYouTubeSession({ type: 'SET_PACKAGE', pkg: mergedPkg });
      setYoutubeReviewOpen(true);
      return;
    }

    setAppView('home');
  }, [flushCurrentProjectSave, savedProjects, dispatchYouTubeSession]);

  const handleShareOrDownloadExport = useCallback(async (meta: ExportedVideoMeta) => {
    if (meta.nativeUri) {
      try {
        await reopenNativeVideoShare(meta.nativeUri, meta.fileName);
        return;
      } catch {
        // Fallback to blob if present
      }
    }

    const rec = await loadExportedVideoRecord(meta.id);
    if (!rec?.blob) return;

    const nativeRes = await saveAndShareExportedVideo(rec.blob, meta.fileName);
    if (!nativeRes.isNativeAndroid) {
      const url = URL.createObjectURL(rec.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = meta.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }, []);

  const handleDeleteExportedVideo = useCallback(async (id: string) => {
    await deleteExportedVideoRecord(id);
    setExportedVideos((prev) => prev.filter((v) => v.id !== id));
  }, []);

  const handleCancelExport = useCallback(() => {
    exportQualityRunIdRef.current += 1;
    if (exportQualityAbortRef.current) {
      exportQualityAbortRef.current.abort();
      exportQualityAbortRef.current = null;
    }
    if (exportAbortRef.current) {
      exportAbortRef.current.abort();
      exportAbortRef.current = null;
    }
    isExportingRef.current = false;
    setExportState((prev) =>
      prev.status === 'recording'
        ? {
            ...prev,
            status: 'error',
            stageLabel: 'İptal edildi',
            errorMessage: 'Dışa aktarma iptal edildi.',
          }
        : prev
    );
    updateDiagnosticStep('export', 'Kullanıcı tarafından iptal edildi', '', true);
    void cancelActiveCleanExport().catch(() => {});
  }, []);

  const runNewExportQualityProbe = useCallback(async () => {
    const runId = ++newExportProbeRunIdRef.current;
    setNewExportState((prev) => ({
      ...prev,
      probingQualities: true,
      stageLabel: 'VideoEncoder.isConfigSupported kontrol ediliyor…',
    }));
    try {
      const probes = await probeAllNewExportQualities(settings.format);
      if (newExportProbeRunIdRef.current !== runId) return;
      setNewExportState((prev) => ({
        ...prev,
        probingQualities: false,
        qualityProbes: probes,
        stageLabel: 'Kalite seçimi hazır',
      }));
    } catch (err) {
      if (newExportProbeRunIdRef.current !== runId) return;
      const reason =
        err instanceof Error && err.message
          ? err.message
          : 'Kodlayıcı kontrolü çalıştırılamadı.';
      setNewExportState((prev) => ({
        ...prev,
        status: 'error',
        probingQualities: false,
        stageLabel: 'Kodlayıcı kontrolü başarısız',
        errorMessage: reason,
        errorLog: err instanceof Error ? err.stack || err.message : String(err),
      }));
    }
  }, [settings.format]);

  const handleStartNewExportBeta = useCallback(async () => {
    if (
      exportState.status === 'recording' ||
      newExportState.status === 'recording' ||
      scenes.length === 0 ||
      totalDuration <= 0
    ) {
      return;
    }

    setIsPlaying(false);

    if (newExportState.blobUrl && newExportState.blobUrl.startsWith('blob:')) {
      URL.revokeObjectURL(newExportState.blobUrl);
    }

    setNewExportState({
      ...INITIAL_NEW_EXPORT_STATE,
      status: 'configuring',
      selectedQuality: NEW_EXPORT_DEFAULT_QUALITY,
      probingQualities: true,
      qualityProbes: {},
      stageLabel: 'VideoEncoder.isConfigSupported kontrol ediliyor…',
      totalDuration,
    });

    await runNewExportQualityProbe();
  }, [
    exportState.status,
    newExportState.status,
    newExportState.blobUrl,
    scenes.length,
    totalDuration,
    runNewExportQualityProbe,
  ]);

  const handleExecuteNewExportBeta = useCallback(async () => {
    if (
      exportState.status === 'recording' ||
      newExportState.status === 'recording' ||
      newExportState.probingQualities ||
      scenes.length === 0 ||
      totalDuration <= 0
    ) {
      return;
    }

    const chosenQuality = newExportState.selectedQuality;
    const probeResult = newExportState.qualityProbes[chosenQuality];
    const qCfg = getNewExportQualityConfig(settings.format, chosenQuality);
    if (!probeResult?.supported) {
      const reason =
        probeResult?.reason ||
        `Seçilen kalite (${qCfg.label}) bu cihazda desteklenmiyor. Kalite sessizce düşürülmedi.`;
      setNewExportState((prev) => ({
        ...prev,
        status: 'error',
        stageLabel: 'Kodlayıcı desteklemiyor',
        errorMessage: reason,
        errorLog: buildNewExportProbeReportText(settings.format, newExportState.qualityProbes),
      }));
      return;
    }

    await flushCurrentProjectSave();
    setIsPlaying(false);

    if (newExportState.blobUrl && newExportState.blobUrl.startsWith('blob:')) {
      URL.revokeObjectURL(newExportState.blobUrl);
    }

    const abortController = new AbortController();
    newExportAbortRef.current = abortController;

    const totalFrames = Math.max(1, Math.round(Math.max(0.5, totalDuration) * qCfg.fps));
    setNewExportState({
      ...INITIAL_NEW_EXPORT_STATE,
      status: 'recording',
      selectedQuality: chosenQuality,
      qualityProbes: newExportState.qualityProbes,
      stageLabel: `Yeni Export (${qCfg.label}) hazırlanıyor…`,
      totalFrames,
      totalDuration,
    });

    const exportMasterAudioEl = masterAudioItem ? masterAudioRef.current : null;
    const exportMediaMap = new Map<string, MediaAssetEntry>(mediaMapRef.current);

    try {
      isExportingRef.current = true;
      for (const [, entry] of exportMediaMap.entries()) {
        if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement) {
          try {
            audioEngine.setVideoAudioGain(entry.element, 0);
            entry.element.pause();
          } catch {
            // ignore
          }
        }
      }
      if (exportMasterAudioEl && !exportMasterAudioEl.paused) {
        try {
          exportMasterAudioEl.pause();
        } catch {
          // ignore
        }
      }

      const result = await runNewExport({
        timings,
        settings,
        totalDuration,
        quality: chosenQuality,
        mediaMap: exportMediaMap,
        masterAudioEl: exportMasterAudioEl,
        hasAnyAudio,
        subtitles,
        subtitleStyle,
        speechClips,
        mediaItems,
        loadMediaBlobById: loadMediaBlobAdapter,
        signal: abortController.signal,
        onProgress: (info) => {
          setNewExportState((prev) => ({
            ...prev,
            stageLabel: info.stageLabel,
            progress: info.progress,
            currentFrame: info.currentFrame,
            totalFrames: info.totalFrames,
            currentTime: info.currentTime,
            totalDuration: info.totalDuration,
            bytesWritten: info.bytesWritten,
            elapsedMs: info.elapsedMs,
            fpsActual: info.fpsActual,
            keepScreenAwakeActive: info.keepScreenAwakeActive,
          }));
        },
      });

      const exportId = createId('vid');
      const createdAt = Date.now();
      const firstTitle =
        scenes.find((s) => s.title.trim())?.title.trim() || projectName || 'Wero Studio Video';
      const exportedRecord = {
        id: exportId,
        projectId: activeProjectId,
        title: `${firstTitle} (Beta ${qCfg.label})`,
        fileName: result.fileName,
        mimeType: result.mimeType,
        extension: 'mp4',
        format: settings.format,
        duration: totalDuration,
        size: result.bytesWritten,
        nativeUri: result.nativeUri,
        previewUri: result.blobUrl,
        savedLocation: result.savedLocation,
        createdAt,
        blob: result.blob,
      };
      await saveExportedVideoRecord(exportedRecord);
      setExportedVideos((prev) => [
        {
          id: exportedRecord.id,
          projectId: exportedRecord.projectId,
          title: exportedRecord.title,
          fileName: exportedRecord.fileName,
          mimeType: exportedRecord.mimeType,
          extension: exportedRecord.extension,
          format: exportedRecord.format,
          duration: exportedRecord.duration,
          size: exportedRecord.size,
          nativeUri: exportedRecord.nativeUri,
          previewUri: exportedRecord.previewUri,
          savedLocation: exportedRecord.savedLocation,
          createdAt: exportedRecord.createdAt,
        },
        ...prev,
      ]);

      setNewExportState({
        ...INITIAL_NEW_EXPORT_STATE,
        status: 'done',
        selectedQuality: chosenQuality,
        qualityProbes: newExportState.qualityProbes,
        stageLabel: 'Tamamlandı',
        progress: 100,
        currentFrame: result.encodedFrames,
        totalFrames: result.totalFrames,
        currentTime: result.durationSec,
        totalDuration: result.durationSec,
        bytesWritten: result.bytesWritten,
        elapsedMs: result.elapsedMs,
        fpsActual: result.elapsedMs > 0 ? result.encodedFrames / (result.elapsedMs / 1000) : 0,
        keepScreenAwakeActive: false,
        fileName: result.fileName,
        nativeUri: result.nativeUri,
        savedLocation: result.savedLocation,
        blobUrl: result.blobUrl,
        codecUsed: result.codecUsed,
        audioEncoded: result.audioEncoded,
      });
    } catch (err) {
      if (err instanceof NewExportCancelledError || abortController.signal.aborted) {
        setNewExportState((prev) => ({
          ...prev,
          status: 'error',
          stageLabel: 'İptal edildi',
          errorMessage: 'Yeni Export (beta) iptal edildi.',
          errorLog: null,
        }));
      } else {
        const msg = err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.';
        const errLog = err instanceof NewExportFailureError ? err.errorLog : String(err);
        void reportCriticalDiagnosticError('NEW_EXPORT_BETA_ERROR', msg, err);
        setNewExportState((prev) => ({
          ...prev,
          status: 'error',
          stageLabel: 'Hata oluştu',
          errorMessage: msg,
          errorLog: errLog,
        }));
      }
    } finally {
      newExportAbortRef.current = null;
      isExportingRef.current = false;
      syncVideosForTime(playTimeRef.current, false);
      drawAtTime(playTimeRef.current, false);
    }
  }, [
    exportState.status,
    newExportState.status,
    newExportState.probingQualities,
    newExportState.selectedQuality,
    newExportState.qualityProbes,
    newExportState.blobUrl,
    scenes,
    totalDuration,
    flushCurrentProjectSave,
    masterAudioItem,
    timings,
    settings,
    hasAnyAudio,
    subtitles,
    subtitleStyle,
    speechClips,
    mediaItems,
    loadMediaBlobAdapter,
    projectName,
    activeProjectId,
    syncVideosForTime,
    drawAtTime,
  ]);

  const handleCancelNewExportBeta = useCallback(() => {
    if (newExportAbortRef.current) {
      newExportAbortRef.current.abort();
      newExportAbortRef.current = null;
    }
    isExportingRef.current = false;
    setNewExportState((prev) =>
      prev.status === 'recording'
        ? {
            ...prev,
            status: 'error',
            stageLabel: 'İptal edildi',
            errorMessage: 'Yeni Export (beta) iptal edildi.',
          }
        : prev
    );
  }, []);

  // Silent update check on startup
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      checkForUpdates()
        .then((res) => {
          if (!active) return;
          if (res.hasUpdate) {
            setHasUpdateBadge(true);
            setUpdateModalState({
              status: 'available',
              current: res.current,
              remote: res.remote,
            });
          }
        })
        .catch(() => {
          // Silent failure on startup when offline
        });
    }, 1200);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  const handleManualCheckUpdates = useCallback(async () => {
    setUpdateModalState({ status: 'checking' });
    try {
      const res = await checkForUpdates();
      setHasUpdateBadge(res.hasUpdate);
      if (res.hasUpdate) {
        setUpdateModalState({
          status: 'available',
          current: res.current,
          remote: res.remote,
        });
      } else {
        setUpdateModalState({
          status: 'upToDate',
          current: res.current,
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Güncellemeler denetlenirken bir hata oluştu.';
      setUpdateModalState({ status: 'error', message: msg });
    }
  }, []);

  const handleStartUpdate = useCallback(async (remote: RemoteReleaseManifest) => {
    setUpdateModalState({
      status: 'downloading',
      remote,
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
    });
    try {
      const res = await downloadAndInstallUpdate(remote, (ev) => {
        setUpdateModalState({
          status: 'downloading',
          remote,
          progress: ev.progress,
          downloadedBytes: ev.downloadedBytes,
          totalBytes: ev.totalBytes,
        });
      });

      if (res.status === 'needs_permission') {
        setUpdateModalState({
          status: 'needsPermission',
          remote,
          filePath: res.filePath,
        });
      } else {
        setUpdateModalState({ status: 'launched', remote });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Güncelleme indirilirken bir hata oluştu.';
      setUpdateModalState({ status: 'error', message: msg, remote });
    }
  }, []);

  const handleRetryInstallAfterPermission = useCallback(
    async (remote: RemoteReleaseManifest, filePath: string) => {
      try {
        const status = await retryInstallDownloadedApk(filePath);
        if (status === 'needs_permission') {
          setUpdateModalState({ status: 'needsPermission', remote, filePath });
        } else {
          setUpdateModalState({ status: 'launched', remote });
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Kurulum başlatılamadı.';
        setUpdateModalState({ status: 'error', message: msg, remote });
      }
    },
    []
  );

  const handleHeaderTabChange = useCallback((tab: InspectorTab) => {
    setActiveTab(tab);
    setMobileTab(tab);
    setEditorPrefs((prev) => ({ ...prev, activeTab: tab, mobileTab: tab }));
  }, []);

  const handleEditorPrefsPatch = useCallback((patch: Partial<ProjectEditorPrefs>) => {
    setEditorPrefs((prev) => {
      const changed = Object.entries(patch).some(
        ([k, v]) => prev[k as keyof ProjectEditorPrefs] !== v
      );
      return changed ? { ...prev, ...patch } : prev;
    });
  }, []);

  const handleSelectTheme = useCallback((palette: ThemePalette) => {
    setManualThemeSelected(true);
    setSettings((prev) => ({ ...prev, palette }));
    const highlight = palette.subtitleHighlight || palette.accent;
    setSubtitleStyle((prev) => ({
      ...prev,
      activeColor: highlight,
      ...(palette.isLight && prev.preset === 'shorts_bold'
        ? { textColor: '#FFFFFF', boxColor: '#0F172A' }
        : {}),
    }));
  }, []);

  const refreshYouTubeStatusNow = useCallback(async () => {
    try {
      let status = await getYouTubeAuthStatus();
      if (status.isNativeAndroid && status.connected) {
        status = await refreshYouTubeAuthIfNeeded();
      }
      setYoutubeAuthStatus(status);
      return status;
    } catch {
      return null;
    }
  }, []);

  const exportProjectForYouTube = useCallback(
    async (params: {
      exportScenes: Scene[];
      exportSettings: ProjectSettings;
      exportSubtitles: SubtitleSegment[];
      exportSubtitleStyle: SubtitleStyle;
      exportSpeechClips: SpeechClip[];
      exportProjectId: string;
      exportProjectName: string;
      exportMediaItems?: MediaItem[];
    }) => {
      const exportTimings = buildSceneTimings(params.exportScenes);
      const exportTotalDur = getTotalDuration(params.exportScenes);
      const allMedia = params.exportMediaItems ?? latestRef.current.mediaItems;
      const exportMasterAudioItem = params.exportSettings.masterAudioId
        ? allMedia.find((m) => m.id === params.exportSettings.masterAudioId)
        : null;
      const exportMasterAudioEl = exportMasterAudioItem ? masterAudioRef.current : null;
      let outcomeStatus = 'ok';

      // Build a dedicated export snapshot without unloading or deleting live preview elements
      const exportMediaMap = new Map<string, MediaAssetEntry>(mediaMapRef.current);

      try {
        if (youtubeSessionRef.current.status === 'uploading') {
          throw new Error('Yükleme devam ederken dışa aktarma yeniden başlatılamaz.');
        }

        if (exportTimings.length === 0 || exportTotalDur <= 0) {
          throw new Error('Dışa aktarılacak sahne bulunamadı.');
        }

        // Pause and mute live preview decoders cleanly while keeping every source open and intact
        setIsPlaying(false);
        for (const [, entry] of exportMediaMap.entries()) {
          if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement) {
            try {
              audioEngine.setVideoAudioGain(entry.element, 0);
              entry.element.pause();
            } catch {
              // ignore pause/mute errors on inactive preview elements
            }
          }
        }
        if (exportMasterAudioEl && !exportMasterAudioEl.paused) {
          try {
            exportMasterAudioEl.pause();
          } catch {
            // ignore
          }
        }

        const abortController = new AbortController();
        youtubeExportAbortRef.current = abortController;
        youtubeExportedBlobRef.current = null;

        const currentEncoderSettings = await loadAppEncoderSettings();
        setAppEncoderSettings(currentEncoderSettings);
        const ytEncoderMode = resolveYouTubeEncoderMode(
          currentEncoderSettings,
          getCurrentAppVersion()
        );

        dispatchYouTubeSession({
          type: 'START_EXPORT',
          message: ytEncoderMode.encoderBlockedNotice || 'Medyalar hazırlanıyor…',
        });

        // Paket A: lazyVideos=true keeps video decoders closed until the active scene renders
        const gateRes = await ensureExportMediaReadinessGate({
          timings: exportTimings,
          mediaMap: exportMediaMap,
          mediaItems: allMedia,
          loadMediaBlobById: loadMediaBlobAdapter,
          lazyVideos: true,
          signal: abortController.signal,
          onProgress: (loaded, total, name) => {
            dispatchYouTubeSession({
              type: 'EXPORT_PROGRESS',
              percent: 5,
              message: name
                ? `Medyalar hazırlanıyor (${loaded}/${total}): ${name}`
                : `Medyalar hazırlanıyor (${loaded}/${total})…`,
            });
          },
        });
        for (const [mId, entry] of gateRes.mediaMap.entries()) {
          if (entry.kind !== 'video' && !mediaMapRef.current.has(mId)) {
            mediaMapRef.current.set(mId, entry);
          }
        }
        if (gateRes.warningMessage) {
          showStorageNotice(gateRes.warningMessage, 'warning');
        }

        const startValidation = validateExportTimelineSources({
          timings: exportTimings,
          settings: params.exportSettings,
          mediaMap: gateRes.mediaMap,
          mediaItems: allMedia,
          masterAudioEl: exportMasterAudioEl,
          speechClips: params.exportSpeechClips,
        });

        console.info('[WeroExport] YouTube export başlangıç', {
          projectId: params.exportProjectId,
          sourceCount: startValidation.sources.length,
          valid: startValidation.valid,
          gateHydrated: gateRes.hydratedIds.length,
          gateFailed: gateRes.failedIds.length,
          sources: startValidation.sources.map((s) => ({
            id: s.id,
            kind: s.kind,
            open: s.open,
          })),
        });

        if (!startValidation.valid) {
          throw new Error(
            startValidation.errorMessage ||
              gateRes.warningMessage ||
              'Dışa aktarma başlatılamadı: Eksik veya okunamayan medya kaynağı bulundu.'
          );
        }

        const exportHasAudio =
          Boolean(exportMasterAudioItem) ||
          params.exportSpeechClips.length > 0 ||
          Boolean(params.exportSettings.bgMusicMediaId) ||
          params.exportScenes.some((s) => s.type === 'media' && Boolean(s.mediaId));

        const result = await runCleanExport({
          caller: 'youtube_prepare',
          timings: exportTimings,
          settings: params.exportSettings,
          totalDuration: exportTotalDur,
          mediaMap: gateRes.mediaMap,
          masterAudioEl: exportMasterAudioEl,
          hasAnyAudio: exportHasAudio,
          subtitles: params.exportSubtitles,
          subtitleStyle: params.exportSubtitleStyle,
          speechClips: params.exportSpeechClips,
          mediaItems: allMedia,
          saveToGallery: true,
          keepPreviewCopy: true,
          signal: abortController.signal,
          adapters: {
            loadMediaBlobById: loadMediaBlobAdapter,
          },
          onProgress: (info) => {
            dispatchYouTubeSession({
              type: 'EXPORT_PROGRESS',
              percent: info.progress,
              message: info.stageLabel || info.notice || 'MP4 video hazırlanıyor…',
            });
          },
        });
        const outcome = {
          route: result.route,
          routeLabel: result.routeLabel,
          fallbackReason: null as string | null,
        };

        youtubeExportAbortRef.current = null;

        const exportedRecord = {
          id: createId('vid'),
          projectId: params.exportProjectId,
          title: params.exportProjectName,
          fileName: result.fileName,
          mimeType: result.mimeType,
          extension: result.extension,
          format: params.exportSettings.format,
          duration: exportTotalDur,
          size: result.sizeBytes,
          nativeUri: result.nativeUri,
          previewUri: result.previewUri,
          savedLocation: result.savedLocation,
          createdAt: Date.now(),
          blob: result.blob,
        };
        await saveExportedVideoRecord(exportedRecord);
        setExportedVideos((prev) => [
          {
            id: exportedRecord.id,
            projectId: exportedRecord.projectId,
            title: exportedRecord.title,
            fileName: exportedRecord.fileName,
            mimeType: exportedRecord.mimeType,
            extension: exportedRecord.extension,
            format: exportedRecord.format,
            duration: exportedRecord.duration,
            size: exportedRecord.size,
            nativeUri: exportedRecord.nativeUri,
            previewUri: exportedRecord.previewUri,
            savedLocation: exportedRecord.savedLocation,
            createdAt: exportedRecord.createdAt,
          },
          ...prev,
        ]);

        const skipHeavyExportVerify =
          outcome.route === 'clean_native' &&
          Boolean(result.nativeUri) &&
          result.sizeBytes > 1024;
        if (!skipHeavyExportVerify) {
          dispatchYouTubeSession({
            type: 'EXPORT_VERIFYING',
            totalBytes: result.sizeBytes,
            message: 'Hızlı bütünlük doğrulaması (en fazla 5 sn)',
          });
        }
        const integrity = await verifyExportedVideoForYouTube({
          nativeUri: result.nativeUri,
          blob: result.blob,
          fileSizeBytes: result.sizeBytes,
          expectedDurationSec: exportTotalDur,
          exportRoute: outcome.route,
          signal: abortController.signal,
        });

        const combinedDowngradeNotice =
          [result.downgradeNotice, outcome.fallbackReason]
            .filter((n): n is string => Boolean(n && n.trim()))
            .join(' ') || null;

        const info = {
          previewUrl: result.previewUrl,
          fileName: result.fileName,
          mimeType: result.mimeType,
          sizeBytes: result.sizeBytes,
          nativeUri: result.nativeUri,
          integrityValid: integrity.valid,
          integrityMessage: integrity.message,
          expectedDurationSec: exportTotalDur,
          exportRoute: outcome.route,
          exportRouteLabel: outcome.routeLabel,
          downgradeNotice: combinedDowngradeNotice,
        };
        youtubeExportedBlobRef.current = result.blob;

        if (!integrity.valid) {
          outcomeStatus = 'error';
          dispatchYouTubeSession({
            type: 'SAFETY_BRAKE',
            reason: `Video bütünlük kontrolünden geçemedi (${integrity.message}). Yükleme güvenlik için engellendi.`,
            message: integrity.message,
            exportedInfo: info,
            integrity,
          });
          return { info, integrity };
        }

        dispatchYouTubeSession({
          type: 'EXPORT_SUCCEEDED',
          exportedInfo: info,
          integrity,
        });
        return { info, integrity };
      } catch (err) {
        youtubeExportedBlobRef.current = null;
        const isCancelled =
          youtubeExportAbortRef.current?.signal.aborted ||
          youtubeSessionRef.current.abortRequested ||
          (err instanceof Error && err.name === 'AbortError');
        if (isCancelled) {
          outcomeStatus = 'error';
          if (youtubeSessionRef.current.status !== 'cancelled') {
            dispatchYouTubeSession({ type: 'CANCEL', message: 'İşlem iptal edildi.' });
          }
          throw err instanceof Error ? err : new Error('İşlem iptal edildi.');
        }
        outcomeStatus = 'error';
        const message =
          err instanceof Error && err.message.trim()
            ? err.message
            : 'MP4 dışa aktarma sırasında beklenmeyen bir hata oluştu.';
        dispatchYouTubeSession({
          type: 'FAIL',
          error: message,
          message,
        });
        throw err instanceof Error ? err : new Error(message);
      } finally {
        youtubeExportAbortRef.current = null;
        const endValidation = validateExportTimelineSources({
          timings: exportTimings,
          settings: params.exportSettings,
          mediaMap: mediaMapRef.current,
          mediaItems: allMedia,
          masterAudioEl: exportMasterAudioEl,
          speechClips: params.exportSpeechClips,
        });
        console.info('[WeroExport] YouTube export bitiş', {
          projectId: params.exportProjectId,
          status: outcomeStatus,
          sourceCount: endValidation.sources.length,
          sources: endValidation.sources.map((s) => ({
            id: s.id,
            kind: s.kind,
            open: s.open,
          })),
        });
      }
    },
    [dispatchYouTubeSession]
  );

  const commitProjectThumbnail = useCallback(
    async (
      bundle: YouTubeThumbnailBundle,
      slotBlobs: Record<string, Blob> = thumbnailSlotBlobsRef.current,
      options?: {
        targetProjectId?: string;
        galleryLocation?: string | null;
        galleryUri?: string | null;
      }
    ) => {
      const targetId = options?.targetProjectId || latestRef.current.activeProjectId;
      const now = Date.now();
      const source = bundle.source ?? (bundle.isCustom ? 'template' : 'auto');
      const isCustom = bundle.isCustom ?? source !== 'auto';
      const meta: SavedThumbnailMeta = {
        templateId: bundle.templateId,
        templateName: bundle.templateName,
        mimeType: bundle.mimeType,
        extension: bundle.extension,
        byteSize: bundle.byteSize || bundle.blob.size,
        width: THUMBNAIL_WIDTH,
        height: THUMBNAIL_HEIGHT,
        source,
        isCustom,
        sourceMediaId: bundle.sourceMediaId ?? null,
        savedGalleryLocation: options?.galleryLocation ?? bundle.savedGalleryLocation ?? null,
        savedGalleryUri: options?.galleryUri ?? bundle.savedGalleryUri ?? null,
        draft: sanitizeThumbnailDraftForStorage(bundle.draft),
        updatedAt: now,
      };
      const enriched: YouTubeThumbnailBundle = {
        ...bundle,
        isCustom,
        source,
        updatedAt: now,
        savedGalleryLocation: meta.savedGalleryLocation,
        savedGalleryUri: meta.savedGalleryUri,
      };

      // Update live upload ref & UI state immediately so YouTube always uploads the latest thumbnail
      const prevThumb = youtubeThumbnailRef.current;
      youtubeThumbnailRef.current = enriched;
      setYoutubeThumbnail(enriched);
      setProjectThumbnailMeta(meta);
      thumbnailSlotBlobsRef.current = { ...slotBlobs };
      setThumbnailSlotBlobs({ ...slotBlobs });
      setYoutubeThumbnailMode(source === 'library' ? 'library' : 'template');
      setSelectedThumbnailMediaId(source === 'library' ? (bundle.sourceMediaId ?? null) : null);

      if (prevThumb?.objectUrl && prevThumb.objectUrl !== enriched.objectUrl) {
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(prevThumb.objectUrl);
          } catch {
            // ignore
          }
        }, 400);
      }

      // Persist binary Blob + sanitized draft metadata to IndexedDB (throws real error on failure)
      await saveProjectThumbnailRecord({
        projectId: targetId,
        blob: enriched.blob,
        customSlotBlobs: Object.keys(slotBlobs).length > 0 ? { ...slotBlobs } : undefined,
        meta,
      });

      // Keep project record in sync with thumbnailMeta as single source of truth
      const snap = latestRef.current;
      if (targetId === snap.activeProjectId && hasPersistedActiveProjectRef.current) {
        const record: SavedProjectRecord = {
          id: snap.activeProjectId,
          name: snap.projectName || 'Adsız Proje',
          scenes: snap.scenes,
          settings: normalizeProjectSettings(snap.settings),
          subtitles: snap.subtitles,
          subtitleStyle: normalizeSubtitleStyle(snap.subtitleStyle),
          speechClips: snap.speechClips,
          selectedSceneId: snap.selectedSceneId,
          editorPrefs: normalizeEditorPrefs(snap.editorPrefs),
          aiDiagnosticSummary: snap.aiDiagnosticSummary,
          youtubeCustomTitles: snap.youtubeCustomTitles,
          thumbnailMeta: meta,
          createdAt: projectCreatedAtRef.current,
          updatedAt: Date.now(),
        };
        await saveProjectRecord(record);
        setSavedProjects((prev) => {
          const filtered = prev.filter((p) => p.id !== record.id);
          return [record, ...filtered].sort((a, b) => b.updatedAt - a.updatedAt);
        });
      }

      pushDiagnosticLog(
        'INFO',
        'THUMBNAIL',
        `Kapak kalıcı kaydedildi (${source}, isCustom=${isCustom}, ${meta.byteSize} B)`
      );
    },
    []
  );

  const handleSaveStudioThumbnail = useCallback(
    async (
      bundle: YouTubeThumbnailBundle,
      customBlobs: Record<string, Blob>,
      options?: {
        explicitSave?: boolean;
        galleryLocation?: string | null;
        galleryUri?: string | null;
      }
    ) => {
      await commitProjectThumbnail(bundle, customBlobs, {
        galleryLocation: options?.galleryLocation,
        galleryUri: options?.galleryUri,
      });
      if (options?.explicitSave) {
        setThumbnailNotice({
          tone: 'ok',
          message: options.galleryLocation
            ? `Kapak fotoğrafı kaydedildi. (${options.galleryLocation})`
            : 'Kapak fotoğrafı kaydedildi.',
        });
      }
    },
    [commitProjectThumbnail]
  );

  const handleUploadCustomYouTubeThumbnail = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) {
        const msg = 'Lütfen geçerli bir görsel dosyası seçin (JPG, PNG, WebP).';
        setThumbnailNotice({ tone: 'error', message: msg });
        return;
      }
      setIsSavingThumbnail(true);
      setThumbnailNotice(null);
      try {
        // Single-pass 1280×720 resize with zero color filters, strictly < 2 MB
        const optimized = await optimizeCustomImageForThumbnail(file, { format: 'jpeg' });
        const objectUrl = URL.createObjectURL(optimized.blob);
        const tpl = THUMBNAIL_TEMPLATES[0];
        const cleanDraft = createInitialThumbnailDraft({
          templateId: tpl.id,
          projectTitle: '',
        });
        cleanDraft.title = '';
        cleanDraft.accentText = '';
        cleanDraft.slots = {
          bg: {
            sourceName: file.name,
            isTempObjectUrl: true,
          },
        };
        const mimeType: 'image/jpeg' | 'image/png' =
          optimized.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
        const bundle: YouTubeThumbnailBundle = {
          blob: optimized.blob,
          objectUrl,
          mimeType,
          extension: optimized.extension,
          byteSize: optimized.byteSize,
          templateId: tpl.id,
          templateName: 'Özel Yüklenen Kapak',
          draft: cleanDraft,
          isCustom: true,
          source: 'upload',
          sourceMediaId: null,
          updatedAt: Date.now(),
        };
        await commitProjectThumbnail(bundle, { bg: optimized.blob });
        setThumbnailNotice({
          tone: 'ok',
          message: `Kapak fotoğrafı kaydedildi. (1280×720 · ${formatBytesCompact(optimized.byteSize)})`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Kapak fotoğrafı kaydedilemedi.';
        pushDiagnosticLog('ERROR', 'THUMBNAIL', `YouTube özel kapak yükleme hatası: ${file.name}`, err);
        setThumbnailNotice({ tone: 'error', message: msg });
      } finally {
        setIsSavingThumbnail(false);
      }
    },
    [commitProjectThumbnail]
  );

  const handleRegenerateYouTubeThumbnail = useCallback(async () => {
    setYoutubeThumbnailMode('template');
    setSelectedThumbnailMediaId(null);
    setYoutubeRegenThumb(true);
    setThumbnailNotice(null);
    try {
      const nextThumb = await generateAutoThumbnailForPackage({
        scenes: latestRef.current.scenes,
        mediaItems: latestRef.current.mediaItems,
        prompt: youtubePromptRef.current,
        projectName: latestRef.current.projectName,
        titleHint: youtubePackage.title,
        rulebook: youtubeRulebookRef.current,
        outputLanguage: latestRef.current.settings.outputLanguage ?? 'tr',
      });
      await commitProjectThumbnail(
        {
          ...nextThumb,
          isCustom: false,
          source: 'auto',
          sourceMediaId: null,
        },
        {}
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kapak yeniden üretilemedi.';
      pushDiagnosticLog('ERROR', 'THUMBNAIL', msg, err);
      setThumbnailNotice({ tone: 'error', message: msg });
    } finally {
      setYoutubeRegenThumb(false);
    }
  }, [youtubePackage.title, commitProjectThumbnail]);

  const handleAddYouTubeCustomTitle = useCallback((rawTitle: string) => {
    const check = validateYouTubeTitle(rawTitle);
    if (!check.valid) return;
    setYoutubeCustomTitles((prev) => {
      const key = check.value.toLocaleLowerCase('tr-TR');
      if (prev.some((t) => t.toLocaleLowerCase('tr-TR') === key)) return prev;
      return [...prev, check.value];
    });
    dispatchYouTubeSession({
      type: 'UPDATE_PACKAGE',
      updater: (prev) => {
        const currentCustom = prev.customTitles || [];
        const key = check.value.toLocaleLowerCase('tr-TR');
        const nextCustom = currentCustom.some((t) => t.toLocaleLowerCase('tr-TR') === key)
          ? currentCustom
          : [...currentCustom, check.value];
        return {
          ...prev,
          title: check.value,
          customTitles: nextCustom,
        };
      },
    });
  }, [dispatchYouTubeSession]);

  const handleSelectYouTubeLibraryThumbnail = useCallback(
    async (imageItem: MediaItem) => {
      setYoutubeThumbnailMode('library');
      setSelectedThumbnailMediaId(imageItem.id);
      setYoutubeRegenThumb(true);
      setThumbnailNotice(null);
      try {
        const nextThumb = await generateThumbnailFromLibraryImage({
          imageItem,
          titleText: youtubePackage.title,
          baseDraft: youtubeThumbnailRef.current?.draft,
        });
        await commitProjectThumbnail(
          {
            ...nextThumb,
            isCustom: true,
            source: 'library',
            sourceMediaId: imageItem.id,
          },
          {}
        );
        setThumbnailNotice({
          tone: 'ok',
          message: 'Kapak fotoğrafı kaydedildi.',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Kütüphane görseli kapak yapılamadı.';
        pushDiagnosticLog('ERROR', 'THUMBNAIL', msg, err);
        setThumbnailNotice({ tone: 'error', message: msg });
      } finally {
        setYoutubeRegenThumb(false);
      }
    },
    [youtubePackage.title, commitProjectThumbnail]
  );

  // Refresh selected library thumbnail headline softly when the user picks or edits the YouTube title
  useEffect(() => {
    if (!youtubeReviewOpen || youtubeThumbnailMode !== 'library' || !selectedThumbnailMediaId) {
      return;
    }
    const targetImg = mediaItems.find(
      (m) => m.id === selectedThumbnailMediaId && m.kind === 'image'
    );
    if (!targetImg) return;
    const timer = window.setTimeout(() => {
      void generateThumbnailFromLibraryImage({
        imageItem: targetImg,
        titleText: youtubePackage.title,
        baseDraft: youtubeThumbnailRef.current?.draft,
      })
        .then((nextThumb) =>
          commitProjectThumbnail(
            {
              ...nextThumb,
              isCustom: true,
              source: 'library',
              sourceMediaId: targetImg.id,
            },
            {}
          )
        )
        .catch((err) => {
          pushDiagnosticLog('WARN', 'THUMBNAIL', 'Kütüphane başlık yenileme hatası', err);
        });
    }, 260);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubePackage.title, youtubeReviewOpen, youtubeThumbnailMode, selectedThumbnailMediaId]);

  // Invalidate cached YouTube export ONLY when video content changes (never on thumbnail-only edits)
  const videoContentFingerprint = useMemo(
    () =>
      JSON.stringify({
        scenes,
        subtitles,
        speechClips,
        settings,
      }),
    [scenes, subtitles, speechClips, settings]
  );

  useEffect(() => {
    if (lastVideoFingerprintRef.current === null) {
      lastVideoFingerprintRef.current = videoContentFingerprint;
      return;
    }
    if (lastVideoFingerprintRef.current === videoContentFingerprint) return;
    lastVideoFingerprintRef.current = videoContentFingerprint;
    setYoutubeSession((prev) => {
      const next = invalidateYouTubeSessionExport(prev, 'video');
      if (next.status === 'export_stale') {
        youtubeExportedBlobRef.current = null;
      }
      return next;
    });
  }, [videoContentFingerprint]);

  const handleThumbnailStudioContentChange = useCallback((kind: YouTubeContentChangeKind) => {
    setYoutubeSession((prev) => invalidateYouTubeSessionExport(prev, kind));
  }, []);

  const handleRetryHardwareEncoder = useCallback(async () => {
    const updated = await resetHardwareEncoderBlock();
    setAppEncoderSettings(updated);
  }, []);

  const encoderHardwareBlocked = useMemo(
    () => isHardwareEncoderBlockedForVersion(appEncoderSettings, getCurrentAppVersion()),
    [appEncoderSettings]
  );

  const handlePrepareYouTubeExport = useCallback(() => {
    const status = youtubeSessionRef.current.status;
    if (status === 'uploading' || status === 'exporting') return;
    const currentProjName =
      savedProjects.find((p) => p.id === activeProjectId)?.name || projectName || 'Wero Studio Video';
    void exportProjectForYouTube({
      exportScenes: latestRef.current.scenes,
      exportSettings: latestRef.current.settings,
      exportSubtitles: latestRef.current.subtitles,
      exportSubtitleStyle: latestRef.current.subtitleStyle,
      exportSpeechClips: latestRef.current.speechClips,
      exportProjectId: activeProjectId,
      exportProjectName: currentProjName,
    }).catch(() => {
      // errors and cancellations are handled directly in youtubeSession
    });
  }, [activeProjectId, exportProjectForYouTube, projectName, savedProjects]);

  const executeYouTubeUpload = useCallback(
    async (override?: {
      exportedInfo: YouTubeExportedInfo;
      integrity?: YouTubeIntegrityResult;
      pkg?: YouTubePackageDraft;
      thumbnail?: YouTubeThumbnailBundle | null;
    }): Promise<'uploaded' | 'safety_brake' | 'failed' | 'cancelled'> => {
      const activeSession = youtubeSessionRef.current;
      const effectiveExportedInfo = override?.exportedInfo ?? activeSession.exportedInfo;
      const effectiveIntegrity = override?.integrity ?? activeSession.integrity;
      const effectivePkg = override?.pkg ?? activeSession.pkg;

      if (!override) {
        // Manual upload ONLY runs from exported status with passed integrity and an explicit user click.
        // Never auto-restart export or bypass export_stale.
        if (activeSession.status !== 'exported' || !canReuseExportedVideo(activeSession)) {
          return 'cancelled';
        }
      } else {
        if (override.thumbnail !== undefined) {
          youtubeThumbnailRef.current = override.thumbnail;
        }
        if (!effectiveExportedInfo.fileName || !effectiveExportedInfo.integrityValid) {
          dispatchYouTubeSession({
            type: 'SAFETY_BRAKE',
            reason:
              effectiveExportedInfo.integrityMessage ||
              'Video bütünlük doğrulaması geçersiz olduğu için otomatik yükleme durduruldu.',
            exportedInfo: effectiveExportedInfo,
            integrity: effectiveIntegrity,
          });
          return 'safety_brake';
        }
      }

      const titleCheck = validateYouTubeTitle(effectivePkg.title);
      if (!titleCheck.valid) {
        dispatchYouTubeSession({
          type: 'SAFETY_BRAKE',
          reason: titleCheck.error || 'Geçerli bir YouTube video başlığı gerekli.',
          message: titleCheck.error,
          exportedInfo: effectiveExportedInfo,
          integrity: effectiveIntegrity,
        });
        return 'safety_brake';
      }

      dispatchYouTubeSession({ type: 'CLEAR_FEEDBACK' });
      // Immediately clear any stale export text and show live Turkish upload status + active cancel button
      const flowStartedAt = Date.now();
      const elapsedMs = () => Date.now() - flowStartedAt;
      pushDiagnosticLog(
        'INFO',
        'YouTubeUpload',
        `[YouTubeUpload] ${override ? 'Ultra Otomasyon yüklemesi' : 'Kullanıcı yüklemeyi onayladı'} (route=${effectiveExportedInfo.exportRoute || 'unknown'}, size=${effectiveExportedInfo.sizeBytes} bayt)`
      );
      dispatchYouTubeSession({
        type: 'SET_PROGRESS',
        progress: {
          phase: 'initializing',
          percent: 2,
          bytesSent: 0,
          totalBytes: effectiveExportedInfo.sizeBytes,
          message: 'Oturum ve kanal yetkisi kontrol ediliyor...',
        },
      });

      try {
        const currentStatus = await runWithTimeout(
          refreshYouTubeStatusNow(),
          YOUTUBE_AUTH_TIMEOUT_MS,
          'Oturum ve kanal yetkisi kontrolü 15 saniye içinde yanıt vermedi (zaman aşımı). İnternet bağlantınızı kontrol edip yeniden deneyin.'
        );
        pushDiagnosticLog('INFO', 'YouTubeUpload', `[YouTubeUpload] Oturum kontrolü bitti (${elapsedMs()} ms)`);
        if (youtubeSessionRef.current.abortRequested || youtubeSessionRef.current.status === 'cancelled') {
          return 'cancelled';
        }
        if (!isNativeYouTubeSupported()) {
          dispatchYouTubeSession({
            type: 'FAIL',
            error:
              'Doğrudan YouTube yüklemesi Android uygulamasında çalışır. Paket hazır; tek tıkla kopyalayabilirsiniz.',
          });
          return 'failed';
        }

        const tokenExpired = Boolean(
          currentStatus?.tokenExpiresAt && currentStatus.tokenExpiresAt <= Date.now()
        );
        if (!currentStatus?.connected || currentStatus.reauthRequired || tokenExpired) {
          const reason = 'YouTube hesabı bağlı değil veya oturum süresi doldu.';
          if (override) {
            dispatchYouTubeSession({
              type: 'SAFETY_BRAKE',
              reason,
              message: reason,
              exportedInfo: effectiveExportedInfo,
              integrity: effectiveIntegrity,
            });
            return 'safety_brake';
          }
          dispatchYouTubeSession({
            type: 'FAIL',
            error: reason,
          });
          return 'failed';
        }

        const flowResult = await runApprovedYouTubeFlow({
          approved: true,
          preExported: {
            info: effectiveExportedInfo,
            integrity: effectiveIntegrity ?? {
              valid: true,
              message: effectiveExportedInfo.integrityMessage || 'Video daha önce doğrulandı.',
            },
          },
          onVerify: async (exported) => {
            const isCompletedNative =
              exported.info.exportRoute === 'clean_native' &&
              Boolean(exported.info.nativeUri) &&
              exported.info.sizeBytes > 1024;
            if (!isCompletedNative) {
              dispatchYouTubeSession({
                type: 'SET_PROGRESS',
                progress: {
                  phase: 'verifying',
                  percent: 5,
                  bytesSent: 0,
                  totalBytes: exported.info.sizeBytes,
                  message: 'Oturum ve kanal yetkisi kontrol ediliyor...',
                },
              });
            }
            return verifyExportedVideoForYouTube({
              nativeUri: exported.info.nativeUri,
              blob: youtubeExportedBlobRef.current,
              fileSizeBytes: exported.info.sizeBytes,
              exportRoute: exported.info.exportRoute,
              expectedDurationSec:
                exported.info.expectedDurationSec ?? getTotalDuration(latestRef.current.scenes),
            });
          },
          onUpload: async (exported) => {
            if (youtubeSessionRef.current.abortRequested || youtubeSessionRef.current.status === 'cancelled') {
              throw new Error('İşlem iptal edildi.');
            }
            if (!exported.info.nativeUri) {
              throw new Error('Yükleme için geçerli bir MP4 dosya konumu bulunamadı.');
            }
            const sizeMb = (Math.max(0, exported.info.sizeBytes) / (1024 * 1024)).toFixed(1);
            dispatchYouTubeSession({
              type: 'START_UPLOAD',
              totalBytes: exported.info.sizeBytes,
              message: `Dosya hazır (${sizeMb} MB), yükleme oturumu açılıyor...`,
            });
            return uploadVideoToYouTubeResumable({
              nativeUri: exported.info.nativeUri,
              mimeType: exported.info.mimeType || 'video/mp4',
              pkg: effectivePkg,
              // Always read live ref so the newest user-saved thumbnail is uploaded (never a stale closure)
              thumbnail: youtubeThumbnailRef.current,
              onProgress: (upd) => dispatchYouTubeSession({ type: 'UPLOAD_PROGRESS', progress: upd }),
            });
          },
        });

        if (flowResult.status === 'integrity_failed') {
          dispatchYouTubeSession({
            type: 'SAFETY_BRAKE',
            reason: `Video yükleme öncesi bütünlük kontrolünden geçemedi (${flowResult.integrity.message}). Yükleme güvenlik için durduruldu.`,
            message: flowResult.integrity.message,
            exportedInfo: {
              ...effectiveExportedInfo,
              integrityValid: false,
              integrityMessage: flowResult.integrity.message,
            },
            integrity: flowResult.integrity,
          });
          return 'safety_brake';
        }

        if (flowResult.status === 'uploaded') {
          const currentStatusAfterUpload: string = youtubeSessionRef.current.status;
          if (currentStatusAfterUpload !== 'cancelled') {
            dispatchYouTubeSession({
              type: 'UPLOAD_SUCCEEDED',
              result: flowResult.upload,
              totalBytes: flowResult.exported.info.sizeBytes,
              message: 'Tamamlandı',
            });
            clearPendingYouTubeSession();
            pendingYouTubeSessionRef.current = null;
            setPendingYouTubeSession(null);
          }
          return 'uploaded';
        }
        return 'cancelled';
      } catch (err) {
        const currentStatusOnErr: string = youtubeSessionRef.current.status;
        if (youtubeSessionRef.current.abortRequested || currentStatusOnErr === 'cancelled') {
          return 'cancelled';
        }
        const msg = formatYouTubeErrorMessage(err);
        pushDiagnosticLog('WARN', 'YouTubeUpload', `[YouTubeUpload] Akış hatası (${elapsedMs()} ms): ${msg}`);
        dispatchYouTubeSession({
          type: 'FAIL',
          error: msg,
          message: msg,
        });
        return 'failed';
      }
    },
    [
      dispatchYouTubeSession,
      refreshYouTubeStatusNow,
    ]
  );

  const handleConfirmYouTubeUpload = useCallback(async () => {
    await executeYouTubeUpload();
  }, [executeYouTubeUpload]);

  const handleCancelYouTubeUpload = useCallback(() => {
    youtubeExportAbortRef.current?.abort();
    youtubeExportAbortRef.current = null;
    void cancelActiveCleanExport().catch(() => {});
    void cancelYouTubeUpload();
    dispatchYouTubeSession({ type: 'CANCEL', message: 'İşlem iptal edildi.' });
  }, [dispatchYouTubeSession]);

  // Visibility-only close ("Stüdyoda Düzenle"): MUST preserve pendingYouTubeSession & active export/upload.
  const handleCloseYouTubeReview = useCallback(() => {
    const snap = latestRef.current;
    const activeSess = youtubeSessionRef.current;
    if (activeSess.status !== 'done' && activeSess.status !== 'cancelled') {
      const pending = createPendingYouTubeSession({
        projectId: snap.activeProjectId,
        pkg: activeSess.pkg,
        returnToYouTubeReview: true,
        thumbnailMode: youtubeThumbnailMode,
        selectedThumbnailMediaId,
      });
      setPendingYouTubeSession(pending);
      pendingYouTubeSessionRef.current = pending;
      savePendingYouTubeSession(pending);
    }
    setYoutubeSession((prev) => closeYouTubeReviewModalOnly(prev));
    setYoutubeReviewOpen(false);
  }, [youtubeThumbnailMode, selectedThumbnailMediaId]);

  const handleDiscardPendingYouTubeSession = useCallback(() => {
    youtubeExportAbortRef.current?.abort();
    youtubeExportAbortRef.current = null;
    void cancelActiveCleanExport().catch(() => {});
    void cancelYouTubeUpload();
    clearPendingYouTubeSession();
    pendingYouTubeSessionRef.current = null;
    setPendingYouTubeSession(null);
    setYoutubeReviewOpen(false);
    dispatchYouTubeSession({ type: 'CANCEL', message: 'YouTube hazırlığı iptal edildi.' });
  }, [dispatchYouTubeSession]);

  const handleApplyAIDirectorPlan = useCallback(
    async (
      plan: DirectorPlanResult,
      options: {
        applyPalette: boolean;
        youtubePrep?: YouTubePrepOptions;
        prompt?: string;
        wizardConfig?: AIWizardConfig;
      }
    ) => {
      await flushCurrentProjectSave();
      setIsPlaying(false);
      isPlayingRef.current = false;

      // Merge any newly fetched missing-scene stock MediaItems into the normal project pool synchronously
      let mergedMediaItemsSnapshot: MediaItem[] = latestRef.current.mediaItems;
      if (plan.addedMediaItems && plan.addedMediaItems.length > 0) {
        const existingIds = new Set(mergedMediaItemsSnapshot.map((m) => m.id));
        const newAddedItems = plan.addedMediaItems.filter((m) => !existingIds.has(m.id));
        if (newAddedItems.length > 0) {
          mergedMediaItemsSnapshot = [...mergedMediaItemsSnapshot, ...newAddedItems];
          latestRef.current = { ...latestRef.current, mediaItems: mergedMediaItemsSnapshot };
          setMediaItems(mergedMediaItemsSnapshot);
          setMediaVersion((v) => v + 1);
        }
      }

      const defaults = loadRememberedDefaults();
      const baseSettings = normalizeProjectSettings(latestRef.current.settings);
      const clippedMediaIds = new Set(plan.speechClips.map((c) => c.mediaId));
      const authoritativeFormat = options.wizardConfig?.format ?? plan.format;
      const shouldApplyPalette = options.wizardConfig
        ? !options.wizardConfig.keepCurrentTheme && Boolean(plan.recommendedPaletteId)
        : options.applyPalette;
      const matchedPalette =
        shouldApplyPalette && plan.recommendedPaletteId
          ? THEME_PALETTES.find((p) => p.id === plan.recommendedPaletteId)
          : undefined;
      const resolvedBgMusicAutoDuck =
        options.wizardConfig?.bgMusicAutoDuck ?? plan.recommendedBgMusicAutoDuck ?? true;

      const resolvedSfxEnabled =
        options.wizardConfig?.sfxEnabled ?? plan.recommendedSfxEnabled ?? true;
      const resolvedOutputLanguage =
        options.wizardConfig?.outputLanguage ??
        plan.diagnosticSummary?.horizontalProfile?.outputLanguage ??
        baseSettings.outputLanguage ??
        'tr';
      let nextSettings = normalizeProjectSettings({
        ...baseSettings,
        format: authoritativeFormat,
        outputLanguage: resolvedOutputLanguage,
        ...(baseSettings.masterAudioId && clippedMediaIds.has(baseSettings.masterAudioId)
          ? { masterAudioId: undefined }
          : {}),
        ...(plan.recommendedBgMotion ? { backgroundMotion: plan.recommendedBgMotion } : {}),
        ...(plan.recommendedShowWaveform !== undefined
          ? { showWaveform: plan.recommendedShowWaveform }
          : {}),
        ...(matchedPalette ? { palette: matchedPalette } : {}),
        sfxEnabled: resolvedSfxEnabled,
        sfxEvents: resolvedSfxEnabled ? plan.sfxEvents : [],
        musicDrops: plan.musicDrops,
        midRollMarkers: plan.midRollMarkers,
        endScreenSafeZoneEnabled:
          authoritativeFormat === '16:9'
            ? (options.wizardConfig?.endScreenSafeZoneEnabled ??
                plan.recommendedEndScreenSafeZoneEnabled ??
                true)
            : false,
        customEndScreenBridgeText:
          options.wizardConfig?.customEndScreenBridgeText ??
          plan.recommendedEndScreenBridgeText,
        voiceoverSource: plan.speechClips.length > 0 ? 'user' : 'none',
        ...(plan.bgMusicMediaId
          ? {
              bgMusicMediaId: plan.bgMusicMediaId,
              bgMusicMuted: false,
              bgMusicVolume: plan.recommendedBgMusicVolume ?? BG_MUSIC_AUTO_BASE_VOLUME,
              bgMusicManualVolume: false,
              bgMusicLoop: true,
              bgMusicAutoDuck: resolvedBgMusicAutoDuck,
              bgMusicFadeInOut: true,
            }
          : { bgMusicMediaId: undefined }),
      });

      // Gently snap scene cuts to detected background music beats (0 API, respects speech & subtitle locks)
      let alignedScenes = plan.scenes;
      if (plan.bgMusicMediaId && nextSettings.bgMusicBeatSnap !== false && plan.scenes.length >= 2) {
        const bgMedia = latestRef.current.mediaItems.find(
          (m) => m.id === plan.bgMusicMediaId && m.kind === 'audio'
        );
        if (bgMedia) {
          const beatMap = await ensureBgMusicBeatMap(bgMedia);
          if (beatMap) {
            const beatRes = snapScenesToMusicBeats({
              scenes: plan.scenes,
              beatMap,
              speechClips: plan.speechClips,
              subtitles: plan.subtitles,
              loopMusic: nextSettings.bgMusicLoop !== false,
            });
            alignedScenes = beatRes.scenes;
            if (beatMap.bpm) {
              nextSettings = { ...nextSettings, bgMusicBpm: beatMap.bpm };
            }
          }
        }
      }

      const currentSubStyle = latestRef.current.subtitleStyle ?? defaults.subtitleStyle;
      const aiSubPatch = { ...(plan.recommendedSubtitleStyle ?? {}) };
      if (!shouldApplyPalette) {
        delete aiSubPatch.activeColor;
        delete aiSubPatch.textColor;
        delete aiSubPatch.boxColor;
      }
      const explicitSubEnabled =
        options.wizardConfig?.subtitlesEnabled ?? plan.recommendedSubtitlesEnabled;
      const nextSubStyle = normalizeSubtitleStyle({
        ...currentSubStyle,
        ...aiSubPatch,
        enabled:
          explicitSubEnabled === false
            ? false
            : plan.subtitles.length > 0 || plan.speechClips.length > 0
              ? true
              : currentSubStyle.enabled,
      });

      const rawTitle =
        alignedScenes.find((s) => s.title.trim())?.title.trim() || plan.summary?.trim() || '';
      const cleanTitle = rawTitle.replace(/\s+/g, ' ').trim();
      const projectTitle = cleanTitle
        ? cleanTitle.length > 36
          ? `${cleanTitle.slice(0, 34).trim()}…`
          : cleanTitle
        : `AI Kurgu ${savedProjects.length + 1}`;

      const now = Date.now();
      const nextPrefs = normalizeEditorPrefs({
        ...latestRef.current.editorPrefs,
        activeTab: 'scene',
        mobileTab: 'timeline',
      });

      const newProj: SavedProjectRecord = {
        id: createId('proj'),
        name: projectTitle,
        scenes: alignedScenes,
        settings: nextSettings,
        subtitles: plan.subtitles,
        subtitleStyle: nextSubStyle,
        speechClips: plan.speechClips,
        selectedSceneId: alignedScenes[0]?.id ?? '',
        editorPrefs: nextPrefs,
        aiDiagnosticSummary: plan.diagnosticSummary,
        youtubeCustomTitles: latestRef.current.youtubeCustomTitles,
        createdAt: now,
        updatedAt: now,
      };

      hasPersistedActiveProjectRef.current = true;
      await saveProjectRecord(newProj);
      await persistActiveProjectId(newProj.id);
      setSavedProjects((prev) => [newProj, ...prev.filter((p) => p.id !== newProj.id)]);
      applyProjectToWorkspace(newProj);
      setBufferSyncVersion((v) => v + 1);
      setActiveTab('scene');
      setMobileTab('timeline');
      setAppView('editor');

      // === "YouTube İçin Hazırla" Flow (v1.0.65: single clean export first; if Ultra Automation ON, validate & upload immediately without waiting in Review Modal) ===
      const ytPrep = options.youtubePrep ?? options.wizardConfig?.youtubePrep;
      if (ytPrep?.enabled) {
        const isUltra = Boolean(ytPrep.ultraAutomation);
        setUltraAutoActive(isUltra);
        setUltraAutoBannerDismissed(false);

        youtubeRulebookRef.current = plan.promptRulebook;
        youtubePromptRef.current = options.prompt || '';
        youtubeExportedBlobRef.current = null;
        lastVideoFingerprintRef.current = JSON.stringify({
          scenes: alignedScenes,
          subtitles: plan.subtitles,
          speechClips: plan.speechClips,
          settings: nextSettings,
        });

        // Step 1: Prepare initial metadata draft strictly from scene plan + transcript
        const includeStockAttribution =
          options.wizardConfig?.includeStockAttribution !== false;
        const initialPkg = buildLocalYouTubePackageDraft({
          scenes: alignedScenes,
          subtitles: plan.subtitles,
          prompt: options.prompt,
          projectName: projectTitle,
          format: nextSettings.format,
          outputLanguage: nextSettings.outputLanguage,
          visibility: ytPrep.visibility,
          scheduledLocalIso: ytPrep.scheduledLocalIso,
          rulebook: plan.promptRulebook,
          stockAttributions: includeStockAttribution ? plan.stockAttributions : undefined,
        });
        let preparedPkg: YouTubePackageDraft = {
          ...initialPkg,
          customTitles: latestRef.current.youtubeCustomTitles,
        };
        let preparedThumb: YouTubeThumbnailBundle | null = youtubeThumbnailRef.current;
        let exportRes: { info: YouTubeExportedInfo; integrity: YouTubeIntegrityResult } | null = null;
        let latestAuthStatus: YouTubeAuthStatus | null = null;

        dispatchYouTubeSession({
          type: 'RESET_SESSION',
          pkg: preparedPkg,
        });

        // Save pending YouTube session immediately so Editor round-trips never drop it
        const initialPending = createPendingYouTubeSession({
          projectId: newProj.id,
          pkg: preparedPkg,
          returnToYouTubeReview: true,
          thumbnailMode: youtubeThumbnailMode,
          selectedThumbnailMediaId,
        });
        setPendingYouTubeSession(initialPending);
        pendingYouTubeSessionRef.current = initialPending;
        savePendingYouTubeSession(initialPending);

        // When Ultra Automation is ON, keep Review Modal CLOSED unless Safety Brake or real error occurs
        setYoutubeReviewOpen(!isUltra);

        try {
          await runYouTubePrepareAfterExport({
            runExport: async () => {
              const exported = await exportProjectForYouTube({
                exportScenes: alignedScenes,
                exportSettings: nextSettings,
                exportSubtitles: plan.subtitles,
                exportSubtitleStyle: nextSubStyle,
                exportSpeechClips: plan.speechClips,
                exportProjectId: newProj.id,
                exportProjectName: projectTitle,
                exportMediaItems: mergedMediaItemsSnapshot,
              });
              exportRes = exported;
              return exported;
            },
            onPrepareAfterExport: async () => {
              const metadataTask = (async () => {
                const finalPkg = await generateYouTubePackageWithAI({
                  scenes: alignedScenes,
                  subtitles: plan.subtitles,
                  prompt: options.prompt,
                  projectName: projectTitle,
                  format: nextSettings.format,
                  outputLanguage: nextSettings.outputLanguage,
                  visibility: ytPrep.visibility,
                  scheduledLocalIso: ytPrep.scheduledLocalIso,
                  rulebook: plan.promptRulebook,
                  runLocalOnly: plan.providerUsed === 'gemini' && plan.modelUsed === 'local-offline',
                });
                dispatchYouTubeSession({
                  type: 'UPDATE_PACKAGE',
                  updater: (prev) => {
                    const mergedPkg: YouTubePackageDraft = {
                      ...finalPkg,
                      title: prev.title !== initialPkg.title ? prev.title : finalPkg.title,
                      visibility: prev.visibility,
                      scheduledLocalIso: prev.scheduledLocalIso,
                      customTitles: Array.from(
                        new Set([
                          ...(latestRef.current.youtubeCustomTitles || []),
                          ...(prev.customTitles || []),
                        ])
                      ),
                    };
                    preparedPkg = mergedPkg;
                    return mergedPkg;
                  },
                });
                preparedPkg = {
                  ...finalPkg,
                  customTitles: Array.from(
                    new Set([
                      ...(latestRef.current.youtubeCustomTitles || []),
                      ...(preparedPkg.customTitles || []),
                    ])
                  ),
                };
                try {
                  latestAuthStatus = await runWithTimeout(
                    refreshYouTubeStatusNow(),
                    YOUTUBE_AUTH_TIMEOUT_MS,
                    'Oturum kontrolü zaman aşımına uğradı.'
                  );
                } catch {
                  latestAuthStatus = null;
                }
              })();

              const thumbnailTask = (async () => {
                if (shouldPreserveExistingThumbnail(latestRef.current.projectThumbnailMeta, 'auto')) {
                  preparedThumb = youtubeThumbnailRef.current;
                  return;
                }
                try {
                  const generatedThumb = await generateAutoThumbnailForPackage({
                    scenes: alignedScenes,
                    mediaItems: latestRef.current.mediaItems,
                    prompt: options.prompt,
                    projectName: projectTitle,
                    titleHint: initialPkg.title,
                    rulebook: plan.promptRulebook,
                    outputLanguage: nextSettings.outputLanguage,
                  });
                  await commitProjectThumbnail(
                    {
                      ...generatedThumb,
                      isCustom: false,
                      source: 'auto',
                      sourceMediaId: null,
                    },
                    {},
                    { targetProjectId: newProj.id }
                  );
                  preparedThumb = youtubeThumbnailRef.current;
                } catch (err) {
                  pushDiagnosticLog('WARN', 'THUMBNAIL', 'Otomatik kapak oluşturulamadı', err);
                }
              })();

              await Promise.allSettled([metadataTask, thumbnailTask]);
            },
          });
        } catch {
          if (
            isUltra &&
            !youtubeSessionRef.current.abortRequested &&
            youtubeSessionRef.current.status !== 'cancelled'
          ) {
            setYoutubeReviewOpen(true);
          }
          return;
        }

        if (
          !isUltra ||
          youtubeSessionRef.current.abortRequested ||
          youtubeSessionRef.current.status === 'cancelled'
        ) {
          return;
        }

        if (!exportRes) {
          setYoutubeReviewOpen(true);
          return;
        }

        if (!latestAuthStatus) {
          try {
            latestAuthStatus = await runWithTimeout(
              refreshYouTubeStatusNow(),
              YOUTUBE_AUTH_TIMEOUT_MS,
              'Oturum ve kanal yetkisi kontrolü yanıt vermedi.'
            );
          } catch {
            latestAuthStatus = null;
          }
        }

        const postAuthStatus: string = youtubeSessionRef.current.status;
        if (youtubeSessionRef.current.abortRequested || postAuthStatus === 'cancelled') {
          return;
        }

        const titleCheck = validateYouTubeTitle(preparedPkg.title);
        const tokenExpired = Boolean(
          latestAuthStatus?.tokenExpiresAt && latestAuthStatus.tokenExpiresAt <= Date.now()
        );
        const gate = evaluateUltraAutomationGate({
          ultraEnabled: true,
          exportSucceeded: Boolean(exportRes.info),
          integrityValid: Boolean(exportRes.integrity?.valid),
          integrityReason: exportRes.integrity?.message,
          isNativeAndroid: isNativeYouTubeSupported(),
          isAuthenticated: Boolean(latestAuthStatus?.connected),
          tokenExpired,
          reauthRequired: Boolean(latestAuthStatus?.reauthRequired),
          visibility: preparedPkg.visibility,
          scheduledLocalIso: preparedPkg.scheduledLocalIso,
          criticalError: titleCheck.valid ? undefined : titleCheck.error,
        });

        if (!gate.allowUpload) {
          dispatchYouTubeSession({
            type: 'SAFETY_BRAKE',
            reason:
              gate.blockReason ||
              'Güvenlik freni nedeniyle otomatik yükleme durduruldu.',
            message: gate.blockReason,
            exportedInfo: exportRes.info,
            integrity: exportRes.integrity,
          });
          setYoutubeReviewOpen(true);
          return;
        }

        const uploadOutcome = await executeYouTubeUpload({
          exportedInfo: exportRes.info,
          integrity: exportRes.integrity,
          pkg: preparedPkg,
          thumbnail: preparedThumb,
        });
        if (uploadOutcome === 'failed' || uploadOutcome === 'safety_brake') {
          setYoutubeReviewOpen(true);
        }
        return;
      }
    },
    [
      applyProjectToWorkspace,
      commitProjectThumbnail,
      dispatchYouTubeSession,
      executeYouTubeUpload,
      exportProjectForYouTube,
      flushCurrentProjectSave,
      refreshYouTubeStatusNow,
      savedProjects.length,
    ]
  );

  const hasScenes = scenes.length > 0;

  return (
    <>
      {appView === 'home' ? (
        <HomeScreen
          projects={savedProjects}
          hasUpdateBadge={hasUpdateBadge}
          onCreateNewVideo={handleCreateNewProject}
          onOpenAIDirector={() => {
            setAiDirectorInitialMode(undefined);
            setAiDirectorOpen(true);
          }}
          onOpenThumbnail={() => setThumbnailOpen(true)}
          onOpenYouTubeSettings={() => setYoutubeSettingsOpen(true)}
          onOpenProject={handleSelectSavedProject}
          onRenameProject={handleRenameSavedProject}
          onDeleteProject={handleDeleteSavedProject}
          onCheckUpdates={handleManualCheckUpdates}
        />
      ) : (
        <div className="h-[100dvh] lg:h-screen overflow-hidden flex flex-col bg-[#08090B] text-[#F2F4F7]">
          {/* Hidden persistent audio element for master voiceover/music */}
          <audio ref={masterAudioRef} preload="auto" className="hidden" />

          <Header
            format={settings.format}
            onFormatChange={(format) => setSettings((prev) => ({ ...prev, format }))}
            onExport={handleStartExport}
            onBetaExport={handleStartNewExportBeta}
            isExporting={exportState.status === 'recording'}
            isBetaExporting={newExportState.status === 'recording'}
            canExport={hasScenes && totalDuration > 0}
            onCheckUpdates={handleManualCheckUpdates}
            hasUpdateBadge={hasUpdateBadge}
            onOpenMyVideos={() => {
              setMyVideosInitialTab('auto');
              setMyVideosOpen(true);
            }}
            onOpenAIDirector={() => setAiDirectorOpen(true)}
            onOpenThumbnail={() => setThumbnailOpen(true)}
            savedVideoCount={exportedVideos.length}
            onBrandClick={() => handleHeaderTabChange('scene')}
            onGoHome={handleGoHome}
            projectName={savedProjects.find((p) => p.id === activeProjectId)?.name}
          />

      {pendingYouTubeSession?.returnToYouTubeReview &&
        pendingYouTubeSession.projectId === activeProjectId &&
        !youtubeReviewOpen && (
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-[#112026] border-b border-[#06B6D4]/40 text-xs text-[#E2E8F0]">
            <span className="font-medium truncate">
              YouTube hazırlığı bekliyor — Düzenleme bittiğinde İncele ve Onayla ekranına dönebilirsiniz.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleGoHome()}
                className="px-3 py-1 rounded-md bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] font-bold cursor-pointer"
              >
                İncele ve Onayla&apos;ya Dön
              </button>
              <button
                type="button"
                onClick={handleDiscardPendingYouTubeSession}
                className="px-2.5 py-1 rounded-md bg-[#1F1517] hover:bg-[#2A1B1E] border border-[#3B1E22] text-[#FCA5A5] font-semibold cursor-pointer"
              >
                Vazgeç
              </button>
            </div>
          </div>
        )}

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Upper NLE Workspace: Preview Monitor + Docked Right Inspector (lg+) */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Monitor Stage */}
          <div className="shrink-0 h-[39dvh] min-h-[210px] max-h-[360px] lg:max-h-none lg:h-auto lg:flex-1 min-w-0 lg:min-h-0 flex flex-col">
            <PreviewPlayer
              canvasRef={canvasRef}
              format={settings.format}
              hasScenes={hasScenes}
              isPlaying={isPlaying}
              currentTime={currentTime}
              totalDuration={totalDuration}
              hasMasterAudio={Boolean(masterAudioItem)}
              masterAudioMuted={settings.masterAudioMuted}
              onTogglePlay={handleTogglePlay}
              onRestart={handleRestart}
              onPrevScene={handlePrevScene}
              onNextScene={handleNextScene}
              onSeek={handleSeek}
              onToggleMasterMute={() =>
                setSettings((prev) => ({
                  ...prev,
                  masterAudioMuted: !prev.masterAudioMuted,
                }))
              }
              onOpenAddSceneModal={handleOpenAddSceneModal}
              showEndScreenGuideToggle={
                settings.format === '16:9' &&
                activeInfo?.current.scene.type === 'cta' &&
                activeInfo?.current.scene.endScreenSafeZone !== false
              }
              endScreenGuidesVisible={showEndScreenGuides}
              onToggleEndScreenGuides={() => setShowEndScreenGuides((prev) => !prev)}
            />
          </div>

          {/* Mobile Active Tool / Timeline Panel (Phone / Portrait narrow screens only) */}
          <div className="lg:hidden flex-1 min-h-0 overflow-y-auto bg-[#0D0F13] border-t border-[#1E222B] w-full">
            {mobileTab === 'timeline' && (
              <Timeline
                timings={timings}
                selectedSceneId={effectiveSelectedId}
                activeSceneId={activeInfo?.current.scene.id ?? null}
                aiDiagnosticSummary={aiDiagnosticSummary}
                onSelectScene={handleSelectSceneFromTimeline}
                onOpenAddModal={handleOpenAddSceneModal}
                onDuplicateScene={handleDuplicateScene}
                onDeleteScene={handleDeleteScene}
                onMoveScene={handleMoveScene}
                onReorderScene={handleReorderScene}
                onSeek={handleSeek}
                currentTime={currentTime}
                totalDuration={totalDuration}
                speechClipCount={speechClips.length}
                hasBgMusic={Boolean(settings.bgMusicMediaId)}
                subtitleCount={subtitles.length}
              />
            )}

            {mobileTab === 'scene' && (
              <SceneEditor
                scene={selectedScene}
                mediaItems={mediaItems}
                settings={settings}
                onChange={handleUpdateScene}
                onSettingsChange={setSettings}
                onSelectTheme={handleSelectTheme}
                onOpenMediaTab={() => {
                  setActiveTab('media');
                  setMobileTab('media');
                }}
                onOpenAddSceneModal={handleOpenAddSceneModal}
                onOpenChangeTemplateModal={handleOpenChangeTemplateModal}
                onApplyTransitionToAll={handleApplyTransitionToAll}
              />
            )}

            {mobileTab === 'media' && (
              <MediaLibrary
                items={mediaItems}
                masterAudioId={settings.masterAudioId}
                activeSceneMediaId={selectedScene?.mediaId}
                isActiveSceneMediaType={selectedScene?.type === 'media'}
                onUploadFiles={handleUploadFiles}
                onAssignMasterAudio={(mediaId) =>
                  setSettings((prev) => ({ ...prev, masterAudioId: mediaId }))
                }
                onAssignToActiveScene={handleAssignToActiveScene}
                onDeleteMedia={handleDeleteMedia}
              />
            )}

            {mobileTab === 'subtitles' && (
              <SubtitlePanel
                segments={subtitles}
                style={subtitleStyle}
                mediaItems={mediaItems}
                masterAudioId={settings.masterAudioId}
                totalDuration={totalDuration}
                speechClipCount={speechClips.length}
                onOpenLyricsEditor={() => setLyricsEditorOpen(true)}
                onSegmentsChange={setSubtitles}
                onStyleChange={setSubtitleStyle}
                onSeekTo={handleSeek}
                onOpenMediaTab={() => {
                  setActiveTab('media');
                  setMobileTab('media');
                }}
              />
            )}

            {mobileTab === 'style' && (
              <StylePanel
                settings={settings}
                audioItems={audioItems}
                onChange={setSettings}
                onSelectTheme={handleSelectTheme}
                encoderHardwareBlocked={encoderHardwareBlocked}
                onRetryHardwareEncoder={handleRetryHardwareEncoder}
              />
            )}
          </div>

          {/* Right Docked Inspector Sidebar (Tablet Landscape / Desktop) */}
          <aside
            aria-label="Ayar Müfettişi"
            className="hidden lg:flex lg:flex-col w-[364px] xl:w-[404px] shrink-0 border-l border-[#1E222B] bg-[#0D0F13] min-h-0"
          >
            <div
              role="tablist"
              aria-label="Panel Sekmeleri"
              className="shrink-0 grid grid-cols-4 border-b border-[#1E222B] bg-[#0A0B0E]"
            >
              {(
                [
                  { id: 'scene', label: 'Ayarlar', Icon: Sliders },
                  { id: 'media', label: 'Medya', Icon: FolderOpen },
                  { id: 'subtitles', label: 'Altyazı', Icon: Subtitles },
                  { id: 'style', label: 'Stil', Icon: Palette },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleHeaderTabChange(id)}
                    className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 border-b-2 text-[10px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'border-[#06B6D4] text-[#22D3EE] bg-[#13161C]'
                        : 'border-transparent text-[#8A92A2] hover:text-[#E5E7EB] hover:bg-[#111317]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto">
              {activeTab === 'scene' && (
                <SceneEditor
                  scene={selectedScene}
                  mediaItems={mediaItems}
                  settings={settings}
                  onChange={handleUpdateScene}
                  onSettingsChange={setSettings}
                  onSelectTheme={handleSelectTheme}
                  onOpenMediaTab={() => setActiveTab('media')}
                  onOpenAddSceneModal={handleOpenAddSceneModal}
                  onOpenChangeTemplateModal={handleOpenChangeTemplateModal}
                  onApplyTransitionToAll={handleApplyTransitionToAll}
                />
              )}

              {activeTab === 'media' && (
                <MediaLibrary
                  items={mediaItems}
                  masterAudioId={settings.masterAudioId}
                  activeSceneMediaId={selectedScene?.mediaId}
                  isActiveSceneMediaType={selectedScene?.type === 'media'}
                  onUploadFiles={handleUploadFiles}
                  onAssignMasterAudio={(mediaId) =>
                    setSettings((prev) => ({ ...prev, masterAudioId: mediaId }))
                  }
                  onAssignToActiveScene={handleAssignToActiveScene}
                  onDeleteMedia={handleDeleteMedia}
                />
              )}

              {activeTab === 'subtitles' && (
                <SubtitlePanel
                  segments={subtitles}
                  style={subtitleStyle}
                  mediaItems={mediaItems}
                  masterAudioId={settings.masterAudioId}
                  totalDuration={totalDuration}
                  speechClipCount={speechClips.length}
                  onOpenLyricsEditor={() => setLyricsEditorOpen(true)}
                  onSegmentsChange={setSubtitles}
                  onStyleChange={setSubtitleStyle}
                  onSeekTo={handleSeek}
                  onOpenMediaTab={() => setActiveTab('media')}
                />
              )}

              {activeTab === 'style' && (
                <StylePanel
                  settings={settings}
                  audioItems={audioItems}
                  onChange={setSettings}
                  onSelectTheme={handleSelectTheme}
                  encoderHardwareBlocked={encoderHardwareBlocked}
                  onRetryHardwareEncoder={handleRetryHardwareEncoder}
                />
              )}
            </div>
          </aside>
        </div>

        {/* Full-Width Docked Multi-Track Timeline (Tablet Landscape / Desktop) */}
        <div className="hidden lg:block shrink-0 w-full">
          <Timeline
            timings={timings}
            selectedSceneId={effectiveSelectedId}
            activeSceneId={activeInfo?.current.scene.id ?? null}
            aiDiagnosticSummary={aiDiagnosticSummary}
            onSelectScene={handleSelectSceneFromTimeline}
            onOpenAddModal={handleOpenAddSceneModal}
            onDuplicateScene={handleDuplicateScene}
            onDeleteScene={handleDeleteScene}
            onMoveScene={handleMoveScene}
            onReorderScene={handleReorderScene}
            onSeek={handleSeek}
            currentTime={currentTime}
            totalDuration={totalDuration}
            speechClipCount={speechClips.length}
            hasBgMusic={Boolean(settings.bgMusicMediaId)}
            subtitleCount={subtitles.length}
          />
        </div>

        {/* Mobile Bottom Thumb-Zone Icon Toolbar (CapCut Mobile style) */}
        <nav
          aria-label="Alt Araç Çubuğu"
          className="lg:hidden shrink-0 border-t border-[#1E222B] bg-[#0D0F13] px-1 py-1 flex items-center justify-between gap-0.5 overflow-x-auto no-scrollbar"
        >
          {(
            [
              {
                key: 'timeline',
                label: 'Sahneler',
                Icon: Layers,
                active: mobileTab === 'timeline',
                onClick: () => {
                  setMobileTab('timeline');
                  setEditorPrefs((prev) => ({ ...prev, mobileTab: 'timeline' }));
                },
              },
              {
                key: 'template',
                label: 'Şablon',
                Icon: LayoutGrid,
                active: false,
                onClick: handleOpenAddSceneModal,
              },
              {
                key: 'scene',
                label: 'Metin',
                Icon: Type,
                active: mobileTab === 'scene',
                onClick: () => {
                  setMobileTab('scene');
                  setActiveTab('scene');
                  setEditorPrefs((prev) => ({ ...prev, mobileTab: 'scene', activeTab: 'scene' }));
                },
              },
              {
                key: 'media',
                label: 'Medya',
                Icon: FolderOpen,
                active: mobileTab === 'media',
                onClick: () => {
                  setMobileTab('media');
                  setActiveTab('media');
                  setEditorPrefs((prev) => ({ ...prev, mobileTab: 'media', activeTab: 'media' }));
                },
              },
              {
                key: 'audio',
                label: 'Ses',
                Icon: Music,
                active: false,
                onClick: () => setLyricsEditorOpen(true),
              },
              {
                key: 'subtitles',
                label: 'Altyazı',
                Icon: Subtitles,
                active: mobileTab === 'subtitles',
                onClick: () => {
                  setMobileTab('subtitles');
                  setActiveTab('subtitles');
                  setEditorPrefs((prev) => ({
                    ...prev,
                    mobileTab: 'subtitles',
                    activeTab: 'subtitles',
                  }));
                },
              },
              {
                key: 'style',
                label: 'Stil',
                Icon: Palette,
                active: mobileTab === 'style',
                onClick: () => {
                  setMobileTab('style');
                  setActiveTab('style');
                  setEditorPrefs((prev) => ({ ...prev, mobileTab: 'style', activeTab: 'style' }));
                },
              },
              {
                key: 'ai',
                label: 'AI',
                Icon: Sparkles,
                active: false,
                onClick: () => setAiDirectorOpen(true),
              },
            ] as const
          ).map(({ key, label, Icon, active, onClick }) => (
            <button
              key={key}
              type="button"
              onClick={onClick}
              className={`flex-1 min-w-[52px] min-h-[50px] px-1.5 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer shrink-0 ${
                key === 'ai'
                  ? 'text-[#22D3EE] hover:bg-[#06B6D4]/12'
                  : active
                    ? 'text-[#22D3EE] bg-[#16222B]'
                    : 'text-[#8A92A2] hover:text-[#F2F4F7] hover:bg-[#161920]'
              }`}
            >
              <Icon className="w-[18px] h-[18px] shrink-0" />
              <span className="text-[10px] font-semibold leading-none whitespace-nowrap">
                {label}
              </span>
            </button>
          ))}
        </nav>
      </main>

      <TemplatePickerModal
        state={templateModal}
        onClose={() => setTemplateModal({ open: false })}
        onAddScene={handleAddScene}
        onChangeTemplate={handleChangeSelectedTemplate}
      />

      <ExportModal
        state={exportState}
        format={settings.format}
        resolution={settings.exportResolution ?? '1080p'}
        fps={settings.exportFps ?? 30}
        onCancel={handleCancelExport}
        onClose={() => {
          exportQualityRunIdRef.current += 1;
          if (exportQualityAbortRef.current) {
            exportQualityAbortRef.current.abort();
            exportQualityAbortRef.current = null;
          }
          setExportState(INITIAL_EXPORT_STATE);
        }}
        onShareNative={(uri, name) => {
          reopenNativeVideoShare(uri, name).catch(() => {});
        }}
        onSelectQualityPreset={(res, fps) =>
          setSettings((prev) => ({ ...prev, exportResolution: res, exportFps: fps }))
        }
        keepScreenAwakeActive={keepScreenAwakeActive}
      />

      <NewExportModal
        state={newExportState}
        format={settings.format}
        onCancel={handleCancelNewExportBeta}
        onClose={() => {
          newExportProbeRunIdRef.current += 1;
          if (newExportState.blobUrl && newExportState.blobUrl.startsWith('blob:')) {
            URL.revokeObjectURL(newExportState.blobUrl);
          }
          setNewExportState(INITIAL_NEW_EXPORT_STATE);
        }}
        onSelectQuality={(quality: NewExportQualityId) => {
          setNewExportState((prev) => ({ ...prev, selectedQuality: quality }));
        }}
        onStartExport={handleExecuteNewExportBeta}
        onRetryProbe={runNewExportQualityProbe}
        onShareNative={(uri, name) => {
          reopenNativeVideoShare(uri, name).catch(() => {});
        }}
      />

      <MyVideosModal
        open={myVideosOpen}
        onClose={() => setMyVideosOpen(false)}
        initialTab={myVideosInitialTab}
        projects={savedProjects}
        activeProjectId={activeProjectId}
        exportedVideos={exportedVideos}
        onSelectProject={handleSelectSavedProject}
        onCreateProject={handleCreateNewProject}
        onDuplicateProject={handleDuplicateSavedProject}
        onRenameProject={handleRenameSavedProject}
        onDeleteProject={handleDeleteSavedProject}
        onShareOrDownloadExport={handleShareOrDownloadExport}
        onDeleteExportedVideo={handleDeleteExportedVideo}
      />

      <LyricsSubtitleEditorModal
        open={lyricsEditorOpen}
        onClose={() => setLyricsEditorOpen(false)}
        timings={timings}
        settings={settings}
        totalDuration={totalDuration}
        mediaItems={mediaItems}
        mediaMapRef={mediaMapRef}
        subtitles={subtitles}
        subtitleStyle={subtitleStyle}
        speechClips={speechClips}
        currentTime={currentTime}
        isPlaying={isPlaying}
        onTogglePlay={handleTogglePlay}
        onSeek={handleSeek}
        onSubtitlesChange={setSubtitles}
        onSubtitleStyleChange={setSubtitleStyle}
        onSpeechClipsChange={setSpeechClips}
        onSettingsChange={setSettings}
        onUploadAudioFiles={handleUploadAudioFilesAsync}
        onExtendLastSceneTo={handleExtendLastSceneTo}
        onSnapScenesToBeats={handleSnapScenesToBeats}
        onNotifyBuffersReady={() => setBufferSyncVersion((v) => v + 1)}
        initialEditorPrefs={editorPrefs}
        onEditorPrefsChange={handleEditorPrefsPatch}
      />
        </div>
      )}

      <UpdateModal
        state={updateModalState}
        onClose={() => setUpdateModalState({ status: 'closed' })}
        onStartUpdate={handleStartUpdate}
        onOpenPermissionSettings={() => {
          openInstallPermissionSettings().catch(() => {});
        }}
        onRetryInstallAfterPermission={handleRetryInstallAfterPermission}
        onRetryCheck={handleManualCheckUpdates}
      />

      <AIDirectorModal
        open={aiDirectorOpen}
        initialRunMode={aiDirectorInitialMode}
        onClose={() => {
          setAiDirectorOpen(false);
          setAiDirectorInitialMode(undefined);
        }}
        mediaItems={mediaItems}
        currentFormat={settings.format}
        currentOutputLanguage={settings.outputLanguage ?? 'tr'}
        currentPalette={settings.palette}
        defaultKeepTheme={manualThemeSelected}
        existingSubtitles={subtitles}
        currentScenes={scenes}
        currentSettings={settings}
        currentSubtitleStyle={subtitleStyle}
        currentSpeechClips={speechClips}
        currentProjectTitle={
          savedProjects.find((p) => p.id === activeProjectId)?.name || projectName
        }
        onUploadFiles={handleUploadFiles}
        onDeleteMedia={handleDeleteMedia}
        onApplyPlan={handleApplyAIDirectorPlan}
        onApplyExternalPlan={async (result: ExternalPlanApplyResult, addedStockItems: MediaItem[]) => {
          if (!result.ok) return;
          setIsPlaying(false);
          isPlayingRef.current = false;

          if (appView === 'editor' && hasPersistedActiveProjectRef.current) {
            await flushCurrentProjectSave();
          }

          if (addedStockItems.length > 0) {
            const existingIds = new Set(latestRef.current.mediaItems.map((m) => m.id));
            const newItems = addedStockItems.filter(
              (m) =>
                !existingIds.has(m.id) &&
                typeof m.url === 'string' &&
                m.url.trim().length > 0
            );
            if (newItems.length > 0) {
              const merged = [...latestRef.current.mediaItems, ...newItems];
              latestRef.current = { ...latestRef.current, mediaItems: merged };
              setMediaItems(merged);
              newItems.forEach((item) => hydrateMediaElement(item, false));
              setMediaVersion((v) => v + 1);
              void (async () => {
                for (const item of newItems) {
                  try {
                    const resp = await fetch(item.url);
                    if (!resp.ok) continue;
                    const blob = await resp.blob();
                    if (!blob || blob.size === 0) continue;
                    await saveMediaRecord({
                      id: item.id,
                      name: item.name,
                      kind: item.kind,
                      mimeType:
                        item.mimeType ||
                        blob.type ||
                        (item.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
                      size: blob.size || item.size,
                      duration: item.duration,
                      width: item.width,
                      height: item.height,
                      blob,
                      createdAt: Date.now(),
                    });
                  } catch (err) {
                    console.warn(
                      '[WeroPlanJson] Stok medya kalıcı depoya kaydedilemedi:',
                      item.name,
                      err
                    );
                  }
                }
              })();
            }
          }

          const shouldCreateNewProject =
            appView === 'home' || !hasPersistedActiveProjectRef.current;
          const now = Date.now();
          const targetId = shouldCreateNewProject
            ? createId('proj')
            : latestRef.current.activeProjectId || createId('proj');
          const createdAt = shouldCreateNewProject
            ? now
            : projectCreatedAtRef.current || now;
          const nextPrefs = normalizeEditorPrefs({
            ...latestRef.current.editorPrefs,
            activeTab: 'scene',
            mobileTab: 'timeline',
          });
          const nextRecord = buildSavedProjectRecordFromExternalPlan({
            id: targetId,
            planTitle: result.projectTitle || result.plan?.meta?.title,
            existingName: shouldCreateNewProject ? undefined : latestRef.current.projectName,
            fallbackName: `Plan Projesi ${savedProjects.length + 1}`,
            scenes: result.scenes,
            settings: result.settings,
            subtitles: result.subtitles,
            subtitleStyle: result.subtitleStyle,
            speechClips: shouldCreateNewProject ? [] : latestRef.current.speechClips,
            editorPrefs: nextPrefs,
            youtubeCustomTitles: shouldCreateNewProject
              ? []
              : latestRef.current.youtubeCustomTitles,
            thumbnailMeta: shouldCreateNewProject
              ? null
              : latestRef.current.projectThumbnailMeta,
            createdAt,
            updatedAt: now,
          });

          hasPersistedActiveProjectRef.current = true;
          isStorageHydratedRef.current = true;
          projectCreatedAtRef.current = createdAt;
          latestRef.current = {
            ...latestRef.current,
            activeProjectId: nextRecord.id,
            projectName: nextRecord.name,
            scenes: nextRecord.scenes,
            selectedSceneId: nextRecord.selectedSceneId,
            settings: nextRecord.settings,
            subtitles: nextRecord.subtitles,
            subtitleStyle: nextRecord.subtitleStyle,
            speechClips: nextRecord.speechClips ?? [],
            editorPrefs: nextRecord.editorPrefs ?? nextPrefs,
            youtubeCustomTitles: nextRecord.youtubeCustomTitles ?? [],
            projectThumbnailMeta: nextRecord.thumbnailMeta ?? null,
          };

          await saveProjectRecord(nextRecord);
          await persistActiveProjectId(nextRecord.id);
          setSavedProjects((prev) =>
            [nextRecord, ...prev.filter((p) => p.id !== nextRecord.id)].sort(
              (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
            )
          );

          applyProjectToWorkspace(nextRecord);
          setBufferSyncVersion((v) => v + 1);
          setActiveTab('scene');
          setMobileTab('timeline');
          setAppView('editor');
        }}
        onRestoreExternalPlanBackup={async (snapshot: ExternalPlanProjectSnapshot) => {
          setIsPlaying(false);
          isPlayingRef.current = false;
          const nextSettings = normalizeProjectSettings(snapshot.settings);
          const nextSubStyle = normalizeSubtitleStyle(snapshot.subtitleStyle);
          const nextSpeechClips = snapshot.speechClips ?? latestRef.current.speechClips;
          const nextSelectedSceneId = snapshot.scenes[0]?.id ?? latestRef.current.selectedSceneId;
          const nextName = snapshot.projectTitle?.trim() || latestRef.current.projectName;

          setProjectName(nextName);
          setScenes(snapshot.scenes);
          setSettings(nextSettings);
          setSubtitles(snapshot.subtitles);
          setSubtitleStyle(nextSubStyle);
          if (snapshot.speechClips) {
            setSpeechClips(snapshot.speechClips);
          }
          if (snapshot.scenes[0]) {
            setSelectedSceneId(snapshot.scenes[0].id);
          }
          latestRef.current = {
            ...latestRef.current,
            projectName: nextName,
            scenes: snapshot.scenes,
            selectedSceneId: nextSelectedSceneId,
            settings: nextSettings,
            subtitles: snapshot.subtitles,
            subtitleStyle: nextSubStyle,
            speechClips: nextSpeechClips,
          };
          await flushCurrentProjectSave();
          setBufferSyncVersion((v) => v + 1);
        }}
        onNotifyBuffersReady={() => setBufferSyncVersion((v) => v + 1)}
      />

      <ThumbnailStudioModal
        open={thumbnailOpen}
        onClose={() => setThumbnailOpen(false)}
        mediaItems={mediaItems}
        scenes={scenes}
        projectName={savedProjects.find((p) => p.id === activeProjectId)?.name || projectName}
        initialThumbnail={youtubeThumbnail}
        customSlotBlobs={thumbnailSlotBlobs}
        onSaveThumbnail={handleSaveStudioThumbnail}
        onContentChange={handleThumbnailStudioContentChange}
      />

      <YouTubeReviewModal
        open={youtubeReviewOpen}
        onClose={handleCloseYouTubeReview}
        pkg={youtubePackage}
        onPackageChange={(next) => dispatchYouTubeSession({ type: 'SET_PACKAGE', pkg: next })}
        customTitles={youtubeCustomTitles}
        onAddCustomTitle={handleAddYouTubeCustomTitle}
        mediaItems={mediaItems}
        thumbnail={youtubeThumbnail}
        thumbnailMode={youtubeThumbnailMode}
        onSelectThumbnailMode={setYoutubeThumbnailMode}
        selectedThumbnailMediaId={selectedThumbnailMediaId}
        onSelectLibraryThumbnail={handleSelectYouTubeLibraryThumbnail}
        onUploadCustomThumbnail={handleUploadCustomYouTubeThumbnail}
        thumbnailNotice={thumbnailNotice}
        isSavingThumbnail={isSavingThumbnail}
        onRegenerateThumbnail={handleRegenerateYouTubeThumbnail}
        onEditThumbnail={() => setThumbnailOpen(true)}
        isRegeneratingThumbnail={youtubeRegenThumb}
        videoPreviewUrl={youtubeExportedInfo.previewUrl}
        videoFileName={youtubeExportedInfo.fileName}
        videoSizeBytes={youtubeExportedInfo.sizeBytes}
        videoNativeUri={youtubeExportedInfo.nativeUri}
        integrityValid={youtubeExportedInfo.integrityValid}
        integrityMessage={youtubeExportedInfo.integrityMessage}
        safetyBrakeReason={youtubeSafetyBrakeReason}
        encoderBlockedNotice={
          encoderHardwareBlocked ? HARDWARE_BLOCKED_ENCODER_NOTICE : null
        }
        exportRoute={youtubeExportedInfo.exportRoute}
        exportRouteLabel={youtubeExportedInfo.exportRouteLabel}
        exportResolution={settings.exportResolution ?? '1080p'}
        exportFps={settings.exportFps ?? 30}
        onSelectExportQuality={(res, fps) =>
          setSettings((prev) => ({ ...prev, exportResolution: res, exportFps: fps }))
        }
        downgradeNotice={youtubeExportedInfo.downgradeNotice}
        authStatus={youtubeAuthStatus}
        onOpenYouTubeSettings={() => setYoutubeSettingsOpen(true)}
        uploadProgress={youtubeUploadProgress}
        uploadResult={youtubeUploadResult}
        uploadError={youtubeUploadError}
        sessionStatus={youtubeSession.status}
        staleNotice={youtubeSession.staleNotice}
        suppressEscape={thumbnailOpen}
        onPrepareExport={handlePrepareYouTubeExport}
        onConfirmUpload={handleConfirmYouTubeUpload}
        onCancelUpload={handleCancelYouTubeUpload}
        onDiscardPending={handleDiscardPendingYouTubeSession}
        scenes={scenes}
        sfxEnabled={settings.sfxEnabled !== false}
        hasBgMusic={Boolean(settings.bgMusicMediaId)}
        voiceoverSource={settings.voiceoverSource === 'user' ? 'user' : 'none'}
        midRollMarkers={
          settings.midRollMarkers && settings.midRollMarkers.length > 0
            ? settings.midRollMarkers
            : aiDiagnosticSummary?.midRollMarkers && aiDiagnosticSummary.midRollMarkers.length > 0
              ? aiDiagnosticSummary.midRollMarkers
              : settings.format === '16:9' && totalDuration >= 480
                ? computeMidRollMarkers({
                    timings,
                    totalDurationSec: totalDuration,
                    speechClips,
                    subtitles,
                  })
                : []
        }
      />

      <YouTubeSettingsModal
        open={youtubeSettingsOpen}
        onClose={() => setYoutubeSettingsOpen(false)}
        onStatusChange={setYoutubeAuthStatus}
        encoderHardwareBlocked={encoderHardwareBlocked}
        onRetryHardwareEncoder={handleRetryHardwareEncoder}
      />

      {ultraAutoActive &&
        !youtubeReviewOpen &&
        !ultraAutoBannerDismissed &&
        (youtubeSession.status === 'exporting' ||
          youtubeSession.status === 'exported' ||
          youtubeSession.status === 'uploading' ||
          youtubeSession.status === 'done' ||
          youtubeSession.status === 'error') && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-4 right-4 left-4 sm:left-auto z-[94] sm:w-[430px] rounded-xl border border-[#2A3140] bg-[#0D1016]/95 px-4 py-3 text-xs text-[#E2E8F0] shadow-2xl backdrop-blur-md space-y-2"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                {youtubeSession.status === 'done' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
                ) : youtubeSession.status === 'error' ? (
                  <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0" />
                ) : (
                  <Loader2 className="w-4 h-4 text-[#F87171] animate-spin shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-semibold text-[#F8FAFC] truncate">
                    {youtubeSession.status === 'done'
                      ? 'YouTube’a Yüklendi'
                      : youtubeSession.status === 'uploading'
                        ? 'YouTube’a Otomatik Yükleniyor'
                        : youtubeSession.status === 'exported'
                          ? 'YouTube Yüklemesi Hazırlanıyor'
                          : youtubeSession.status === 'error'
                            ? youtubeSafetyBrakeReason
                              ? 'Güvenlik Freni Devrede'
                              : 'YouTube Yükleme Hatası'
                            : 'Ultra Otomasyon · Video Hazırlanıyor'}
                  </div>
                  <div className="text-[11px] text-[#94A3B8] truncate">
                    {youtubeSession.status === 'done'
                      ? youtubePackage.title
                      : youtubeUploadProgress.message ||
                        youtubeSafetyBrakeReason ||
                        youtubeUploadError ||
                        'İşlem devam ediyor…'}
                  </div>
                </div>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-[#FDE68A] shrink-0">
                {youtubeSession.status === 'done'
                  ? '100%'
                  : `${Math.max(0, Math.min(100, Math.round(youtubeUploadProgress.percent || 0)))}%`}
              </span>
            </div>

            {(youtubeSession.status === 'exporting' ||
              youtubeSession.status === 'exported' ||
              youtubeSession.status === 'uploading') && (
              <div className="space-y-1.5">
                <div className="h-1.5 w-full rounded-full bg-[#1E222B] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      youtubeSession.status === 'uploading' ? 'bg-[#EF4444]' : 'bg-[#06B6D4]'
                    }`}
                    style={{
                      width: `${Math.max(4, Math.min(100, Math.round(youtubeUploadProgress.percent || 0)))}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                  <span className="font-mono tabular-nums">
                    {youtubeUploadProgress.totalBytes > 0
                      ? `${(youtubeUploadProgress.bytesSent / (1024 * 1024)).toFixed(1)} / ${(youtubeUploadProgress.totalBytes / (1024 * 1024)).toFixed(1)} MB`
                      : 'Hazırlanıyor…'}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setYoutubeReviewOpen(true)}
                      className="text-[#CBD5E1] hover:text-white underline cursor-pointer"
                    >
                      Detaylar
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelYouTubeUpload}
                      className="px-2 py-1 rounded-md border border-[#EF4444]/40 bg-[#EF4444]/15 text-[#FCA5A5] hover:bg-[#EF4444]/25 font-semibold cursor-pointer"
                    >
                      İptal Et
                    </button>
                  </div>
                </div>
              </div>
            )}

            {youtubeSession.status === 'done' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  {youtubeUploadResult?.videoUrl && (
                    <a
                      href={youtubeUploadResult.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#EF4444] hover:bg-[#DC2626] text-white font-semibold"
                    >
                      <span>İzle</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {youtubeUploadResult?.studioUrl && (
                    <a
                      href={youtubeUploadResult.studioUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#181C24] border border-[#2A3140] text-[#E2E8F0] hover:text-white font-semibold"
                    >
                      <span>Studio</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setYoutubeReviewOpen(true)}
                    className="text-[#CBD5E1] hover:text-white underline cursor-pointer"
                  >
                    Detaylar
                  </button>
                  <button
                    type="button"
                    onClick={() => setUltraAutoBannerDismissed(true)}
                    className="px-2 py-1 rounded-md border border-white/15 bg-white/5 text-[#CBD5E1] hover:text-white cursor-pointer"
                  >
                    Kapat
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

      {importProgress && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-[96] flex w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 items-center gap-3 rounded-xl border border-[#06B6D4]/45 bg-[#0B1016]/95 px-4 py-2.5 text-xs text-[#E2E8F0] shadow-2xl backdrop-blur-md"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#22D3EE]" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="truncate font-semibold text-[#F8FAFC]">
                {importProgress.fileName}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#67E8F9]">
                {importProgress.currentIndex}/{importProgress.totalCount}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#94A3B8]">
              <span className="truncate">{importProgress.stepLabel}</span>
              <span className="shrink-0 font-mono tabular-nums text-[#64748B]">
                · {importProgress.elapsedSec} sn
              </span>
            </div>
            <div className="mt-0.5 text-[10px] text-[#7C8A9E] truncate">
              Yalnızca projeye eklenir · Galeriye kayıt Dışa Aktar ile yapılır
            </div>
          </div>
          <div className="shrink-0 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                void saveDiagnosticsLog({
                  prefix: 'wero-log',
                  reason: `Import sırasında manuel log (${importProgress.fileName} — ${importProgress.stepLabel})`,
                })
                  .then((saved) => {
                    showStorageNotice(`Log kaydedildi: ${saved.savedLocation}`, 'warning');
                  })
                  .catch(() => {});
              }}
              className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] transition hover:border-[#22D3EE]/50 hover:text-[#22D3EE] cursor-pointer"
            >
              Log Kaydet
            </button>
            <button
              type="button"
              disabled={importProgress.cancelling}
              onClick={handleCancelImport}
              className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-[#F8FAFC] transition hover:border-red-400/50 hover:bg-red-500/15 hover:text-red-200 disabled:opacity-50 cursor-pointer"
            >
              İptal
            </button>
          </div>
        </div>
      )}

      {storageNotice && (
        <div
          key={storageNotice.id}
          role="alert"
          aria-live="assertive"
          className={`fixed bottom-4 left-1/2 z-[95] flex w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-2xl backdrop-blur-md ${
            storageNotice.tone === 'error'
              ? 'border-red-500/50 bg-[#1f1315]/95 text-red-100'
              : 'border-amber-500/50 bg-[#201a11]/95 text-amber-100'
          }`}
        >
          <AlertTriangle
            className={`mt-0.5 h-5 w-5 shrink-0 ${
              storageNotice.tone === 'error' ? 'text-red-400' : 'text-amber-400'
            }`}
          />
          <p className="flex-1 leading-snug">{storageNotice.message}</p>
          <button
            type="button"
            onClick={dismissStorageNotice}
            aria-label="Bildirimi kapat"
            className="rounded-lg p-1 text-white/70 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </>
  );
}
