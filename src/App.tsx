import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Layers,
  LayoutGrid,
  Music,
  Palette,
  Sliders,
  Sparkles,
  Subtitles,
  Type,
} from 'lucide-react';
import {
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
import { exportVideoRealTime } from './engine/exporter';
import { reopenNativeVideoShare, saveAndShareExportedVideo } from './engine/nativeExport';
import { analyzeAudioBeats, snapScenesToMusicBeats } from './engine/beatAnalyzer';
import { detectMediaFocalPoint } from './engine/smartFraming';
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
import { TemplatePickerModal, TemplatePickerModalMode } from './components/TemplatePickerModal';
import { MyVideosModal } from './components/MyVideosModal';
import { HomeScreen } from './components/HomeScreen';
import { SubtitlePanel } from './subtitles/SubtitlePanel';
import { LyricsSubtitleEditorModal } from './subtitles/LyricsSubtitleEditorModal';
import {
  clearCachedAudioBuffer,
  decodeMediaToAudioBuffer,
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
  deleteExportedVideoRecord,
  deleteMediaRecord,
  deleteProjectRecord,
  getActiveProjectId,
  loadAllExportedVideoMetas,
  loadAllMediaRecords,
  loadAllProjects,
  loadExportedVideoRecord,
  loadRememberedDefaults,
  normalizeEditorPrefs,
  normalizeProjectSettings,
  normalizeSubtitleStyle,
  requestPersistentDeviceStorage,
  saveExportedVideoRecord,
  saveMediaRecord,
  saveProjectRecord,
  saveRememberedDefaults,
  setActiveProjectId as persistActiveProjectId,
  updateMediaRecordMetadata,
} from './storage/studioStorage';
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
import { AIDiagnosticSummary, DirectorPlanResult } from './aiDirector/types';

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

const INITIAL_EXPORT_STATE: ExportState = {
  status: 'idle',
  progress: 0,
  currentTime: 0,
  totalDuration: 0,
  mimeType: '',
  fileExtension: '',
  downloadUrl: null,
  fileName: '',
  nativeUri: null,
  savedLocation: null,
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
  const [editorPrefs, setEditorPrefs] = useState<ProjectEditorPrefs>(
    () => initialDefaultsRef.current.editorPrefs
  );
  const [lyricsEditorOpen, setLyricsEditorOpen] = useState(false);
  const [aiDirectorOpen, setAiDirectorOpen] = useState(false);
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
  const [updateModalState, setUpdateModalState] = useState<UpdateModalState>({ status: 'closed' });
  const [hasUpdateBadge, setHasUpdateBadge] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const masterAudioRef = useRef<HTMLAudioElement | null>(null);
  const mediaMapRef = useRef<Map<string, MediaAssetEntry>>(new Map());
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
    editorPrefs,
    mediaItems,
  };

  // Sync playTimeRef when state changes externally
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const isExportingRef = useRef(false);
  useEffect(() => {
    isExportingRef.current = exportState.status === 'recording';
  }, [exportState.status]);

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
    });
  }, []);

  // Sync video elements for preview (maintains 1:1 transition parity with exporter)
  const syncVideosForTime = useCallback((time: number, playing: boolean) => {
    const { timings: tList } = latestRef.current;
    const active = resolveSceneAtTime(tList, time);
    const activePlaybackMap =
      active && active.current.scene.type === 'media'
        ? getActiveMediaPlaybackMap(active.current.scene)
        : null;
    const prevPlaybackMap =
      active &&
      active.previous &&
      active.previous.scene.type === 'media' &&
      active.current.scene.transition !== 'none' &&
      active.transitionProgress < 1
        ? getActiveMediaPlaybackMap(active.previous.scene)
        : null;

    mediaMapRef.current.forEach((entry, id) => {
      if (entry.kind !== 'video' || !(entry.element instanceof HTMLVideoElement)) return;
      const video = entry.element;
      const directive = activePlaybackMap?.get(id);
      const prevDirective = !directive ? prevPlaybackMap?.get(id) : undefined;

      if (directive && active) {
        const offset = directive.startOffset || 0;
        const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
        const rawTarget = Math.max(0, offset + active.localTime);
        const target = maxDur ? Math.min(maxDur - 0.05, rawTarget) : rawTarget;

        const driftThreshold = playing ? 0.28 : 0.06;
        if (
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
      } else if (prevDirective && active?.previous) {
        if (!video.paused) video.pause();
        audioEngine.setVideoAudioGain(video, 0);
        const maxDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
        const rawTarget = Math.max(0, (prevDirective.startOffset || 0) + active.previous.scene.duration);
        const target = maxDur ? Math.min(maxDur - 0.04, rawTarget) : rawTarget;
        const driftThreshold = playing ? 0.16 : 0.04;
        if (Math.abs(video.currentTime - target) > driftThreshold) {
          try {
            video.currentTime = target;
          } catch {
            // ignore seek while loading
          }
        }
      } else {
        if (!video.paused) video.pause();
        audioEngine.setVideoAudioGain(video, 0);
      }
    });
  }, []);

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

  // Pre-decode AudioBuffers only for active speech clips and background music, freeing unused ones
  useEffect(() => {
    const neededIds = new Set<string>(speechClips.map((c) => c.mediaId));
    if (settings.bgMusicMediaId) {
      neededIds.add(settings.bgMusicMediaId);
    }
    releaseAudioBuffersExcept(neededIds);
    if (mediaItems.length === 0 || neededIds.size === 0) return;
    let cancelled = false;
    for (const mid of neededIds) {
      const item = mediaItems.find((m) => m.id === mid);
      if (!item) continue;
      const existing = getCachedAudioBuffer(mid);
      if (existing) {
        if (mid === settings.bgMusicMediaId) {
          const fp = buildMediaFingerprint(item, existing.duration);
          let bm = getCachedBeatMap(fp);
          if (!bm) {
            bm = analyzeAudioBeats(existing);
            setCachedBeatMap(fp, bm);
          }
          if (bm.bpm && settings.bgMusicBpm !== bm.bpm) {
            setSettings((prev) =>
              prev.bgMusicMediaId === mid && prev.bgMusicBpm !== bm!.bpm
                ? { ...prev, bgMusicBpm: bm!.bpm }
                : prev
            );
          }
        }
        continue;
      }
      decodeMediaToAudioBuffer(item.id, item.url)
        .then((decoded) => {
          if (cancelled) return;
          if (mid === settings.bgMusicMediaId && decoded) {
            const fp = buildMediaFingerprint(item, decoded.duration);
            let bm = getCachedBeatMap(fp);
            if (!bm) {
              bm = analyzeAudioBeats(decoded);
              setCachedBeatMap(fp, bm);
            }
            if (bm.bpm) {
              setSettings((prev) =>
                prev.bgMusicMediaId === mid && prev.bgMusicBpm !== bm!.bpm
                  ? { ...prev, bgMusicBpm: bm!.bpm }
                  : prev
              );
            }
          }
          setBufferSyncVersion((v) => v + 1);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [speechClips, settings.bgMusicMediaId, settings.bgMusicBpm, mediaItems]);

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
        volume: st.bgMusicVolume ?? 0.35,
        muted: Boolean(st.bgMusicMuted),
        loop: st.bgMusicLoop !== false,
        autoDuck: st.bgMusicAutoDuck !== false,
        fadeInOut: st.bgMusicFadeInOut !== false,
        speechClips: activeClips,
      });
    };
    startAudio();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastFramePerfRef.current) / 1000);
      lastFramePerfRef.current = now;

      const nextTime = playTimeRef.current + dt;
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
      syncVideosForTime(nextTime, true);
      drawAtTime(nextTime, true);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      audioEngine.stopSpeechClips();
      audioEngine.stopBackgroundMusic();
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
    settings.bgMusicMuted,
    settings.bgMusicLoop,
    settings.bgMusicAutoDuck,
    settings.bgMusicFadeInOut,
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
      if (exportState.status === 'recording' || latestRef.current.totalDuration <= 0) return;
      e.preventDefault();
      if (!isPlayingRef.current && playTimeRef.current >= latestRef.current.totalDuration - 0.05) {
        playTimeRef.current = 0;
        setCurrentTime(0);
      }
      setIsPlaying((prev) => !prev);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appView, exportState.status, lyricsEditorOpen, aiDirectorOpen]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (exportAbortRef.current) {
        exportAbortRef.current.abort();
      }
      mediaMapRef.current.forEach((entry) => {
        if (entry.kind === 'video' && entry.element instanceof HTMLVideoElement) {
          entry.element.pause();
        }
      });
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

      if (isPlayingRef.current) {
        const st = latestRef.current.settings;
        const bgBuf = bgMusicItem ? (getCachedAudioBuffer(bgMusicItem.id) ?? null) : null;
        if (bgBuf) {
          audioEngine.scheduleBackgroundMusic({
            buffer: bgBuf,
            timelineTimeSec: clamped,
            totalDurationSec: latestRef.current.totalDuration,
            volume: st.bgMusicVolume ?? 0.35,
            muted: Boolean(st.bgMusicMuted),
            loop: st.bgMusicLoop !== false,
            autoDuck: st.bgMusicAutoDuck !== false,
            fadeInOut: st.bgMusicFadeInOut !== false,
            speechClips: activeClips,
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
      const { id, kind, url } = item;
      if (kind === 'image') {
        const img = new Image();
        img.onload = () => {
          const fp = buildMediaFingerprint(item);
          let focal = getCachedFocalPoint(fp);
          if (!focal) {
            const det = detectMediaFocalPoint(img, img.naturalWidth, img.naturalHeight);
            focal = { ...det, updatedAt: Date.now() };
            setCachedFocalPoint(fp, det);
          }
          mediaMapRef.current.set(id, {
            element: img,
            kind: 'image',
            width: img.naturalWidth,
            height: img.naturalHeight,
            focalX: focal.x,
            focalY: focal.y,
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
          setMediaVersion((v) => v + 1);
        };
        img.src = url;
      } else if (kind === 'video') {
        const video = document.createElement('video');
        // Use metadata-only preload so multiple long videos never saturate tablet RAM/decoders
        video.preload = 'metadata';
        video.playsInline = true;
        video.muted = true;
        const captureVideoFocalOnce = () => {
          const dur = Number.isFinite(video.duration) ? video.duration : item.duration;
          const fp = buildMediaFingerprint(item, dur);
          let focal = getCachedFocalPoint(fp);
          if (!focal && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
            const det = detectMediaFocalPoint(video, video.videoWidth, video.videoHeight);
            focal = { ...det, updatedAt: Date.now() };
            setCachedFocalPoint(fp, det);
          }
          if (focal) {
            const cur = mediaMapRef.current.get(id);
            if (cur && (cur.focalX === undefined || cur.focalY === undefined)) {
              cur.focalX = focal.x;
              cur.focalY = focal.y;
            }
          }
        };
        video.onloadedmetadata = () => {
          const dur = Number.isFinite(video.duration) ? video.duration : undefined;
          const fp = buildMediaFingerprint(item, dur);
          const cachedFocal = getCachedFocalPoint(fp);
          mediaMapRef.current.set(id, {
            element: video,
            kind: 'video',
            width: video.videoWidth,
            height: video.videoHeight,
            focalX: cachedFocal?.x,
            focalY: cachedFocal?.y,
          });
          setMediaItems((prev) =>
            prev.map((m) =>
              m.id === id
                ? {
                    ...m,
                    width: video.videoWidth,
                    height: video.videoHeight,
                    duration: dur,
                  }
                : m
            )
          );
          if (persistMeta) {
            updateMediaRecordMetadata(id, {
              width: video.videoWidth,
              height: video.videoHeight,
              duration: dur,
            });
          }
          setMediaVersion((v) => v + 1);
        };
        video.onloadeddata = captureVideoFocalOnce;
        video.onseeked = () => {
          captureVideoFocalOnce();
          if (isPlayingRef.current || isExportingRef.current) return;
          const active = resolveSceneAtTime(latestRef.current.timings, playTimeRef.current);
          if (!active || active.current.scene.type !== 'media') return;
          if (getActiveMediaPlaybackMap(active.current.scene).has(id)) {
            drawAtTime(playTimeRef.current, false);
          }
        };
        video.src = url;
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
        };
        probe.src = url;
      }
    },
    [drawAtTime]
  );

  // Hydrate all saved media, projects, and exported videos from IndexedDB on startup
  useEffect(() => {
    let active = true;

    const hydrateAll = async () => {
      await requestPersistentDeviceStorage();

      const [storedMedia, storedProjects, storedExports, savedActiveId] = await Promise.all([
        loadAllMediaRecords(),
        loadAllProjects(),
        loadAllExportedVideoMetas(),
        getActiveProjectId(),
      ]);
      if (!active) return;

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
      if (storedProjects.length > 0) {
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

        const initialSeek =
          chosen.scenes.length > 0 ? Math.min(0.8, (chosen.scenes[0]?.duration || 3) * 0.25) : 0;
        playTimeRef.current = initialSeek;
        setCurrentTime(initialSeek);
        persistActiveProjectId(chosen.id);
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
      flushCurrentProjectSave();
    }, 100);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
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

  // Real local media upload with ObjectURL + permanent IndexedDB Blob save (zero alteration)
  const handleUploadFiles = useCallback(
    (files: FileList | File[]): MediaItem[] => {
      const list = Array.from(files);
      const addedItems: MediaItem[] = [];
      let firstAudioId: string | undefined;

      list.forEach((file) => {
        const kind = detectMediaKind(file);
        if (!kind) return;

        const id = createId('media');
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

        addedItems.push(item);

        if (kind === 'audio' && !firstAudioId) {
          firstAudioId = id;
        }

        setMediaItems((prev) => [...prev, item]);
        saveMediaRecord({
          id,
          name: file.name,
          kind,
          mimeType: file.type,
          size: file.size,
          blob: file,
          createdAt: Date.now(),
        });

        hydrateMediaElement(item, true);
      });

      if (firstAudioId) {
        setSettings((prev) =>
          prev.masterAudioId ? prev : { ...prev, masterAudioId: firstAudioId }
        );
      }

      return addedItems;
    },
    [hydrateMediaElement]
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

    let buf = getCachedAudioBuffer(bgItem.id);
    if (!buf) {
      try {
        buf = await decodeMediaToAudioBuffer(bgItem.id, bgItem.url);
      } catch {
        return;
      }
    }
    if (!buf) return;

    const fp = buildMediaFingerprint(bgItem, buf.duration);
    let beatMap = getCachedBeatMap(fp);
    if (!beatMap) {
      beatMap = analyzeAudioBeats(buf);
      setCachedBeatMap(fp, beatMap);
    }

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
    setMediaItems((prev) => {
      const target = prev.find((m) => m.id === mediaId);
      if (target) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((m) => m.id !== mediaId);
    });

    const cached = mediaMapRef.current.get(mediaId);
    if (cached?.kind === 'video' && cached.element instanceof HTMLVideoElement) {
      cached.element.pause();
    }
    mediaMapRef.current.delete(mediaId);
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

    // Revoke previous export blob URL if any
    if (exportState.downloadUrl) {
      URL.revokeObjectURL(exportState.downloadUrl);
    }

    const abortController = new AbortController();
    exportAbortRef.current = abortController;

    setExportState({
      status: 'recording',
      progress: 0,
      currentTime: 0,
      totalDuration,
      mimeType: '',
      fileExtension: '',
      downloadUrl: null,
      fileName: '',
      errorMessage: null,
    });

    try {
      const result = await exportVideoRealTime({
        timings,
        settings,
        totalDuration,
        mediaMap: mediaMapRef.current,
        masterAudioEl: masterAudioItem ? masterAudioRef.current : null,
        hasAnyAudio,
        subtitles,
        subtitleStyle,
        speechClips,
        mediaItems,
        signal: abortController.signal,
        onProgress: (info) => {
          setExportState((prev) => ({
            ...prev,
            progress: info.progress,
            currentTime: info.currentTime,
            mimeType: info.mimeType,
            fileExtension: info.extension,
          }));
        },
      });

      const nativeResult = await saveAndShareExportedVideo(result.blob, result.fileName);

      // Persist exported video permanently to IndexedDB for "Videolarım"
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
        size: result.blob.size,
        nativeUri: nativeResult.nativeUri,
        savedLocation: nativeResult.savedLocation,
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
          savedLocation: exportedRecord.savedLocation,
          createdAt: exportedRecord.createdAt,
        },
        ...prev,
      ]);

      setExportState({
        status: 'done',
        progress: 100,
        currentTime: totalDuration,
        totalDuration,
        mimeType: result.mimeType,
        fileExtension: result.extension,
        downloadUrl: result.url,
        fileName: result.fileName,
        nativeUri: nativeResult.nativeUri,
        savedLocation: nativeResult.savedLocation,
        errorMessage: null,
      });

      // Trigger automatic browser file download when running on web
      if (!nativeResult.isNativeAndroid) {
        const a = document.createElement('a');
        a.href = result.url;
        a.download = result.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bilinmeyen bir hata oluştu.';
      setExportState((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: msg,
      }));
    } finally {
      exportAbortRef.current = null;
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
      setEditorPrefs(nextPrefs);
      if (nextPrefs.activeTab) setActiveTab(nextPrefs.activeTab);
      if (nextPrefs.mobileTab) setMobileTab(nextPrefs.mobileTab);
      setSelectedSceneId(proj.selectedSceneId || proj.scenes[0]?.id || '');
      persistActiveProjectId(proj.id);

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
    await flushCurrentProjectSave();
    setAppView('home');
  }, [flushCurrentProjectSave]);

  const handleShareOrDownloadExport = useCallback(async (meta: ExportedVideoMeta) => {
    const rec = await loadExportedVideoRecord(meta.id);
    if (!rec?.blob) return;

    if (meta.nativeUri) {
      try {
        await reopenNativeVideoShare(meta.nativeUri, meta.fileName);
        return;
      } catch {
        // Fallback to saving a fresh native copy or browser download
      }
    }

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
    if (exportAbortRef.current) {
      exportAbortRef.current.abort();
      exportAbortRef.current = null;
    }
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

  const handleApplyAIDirectorPlan = useCallback(
    async (plan: DirectorPlanResult, options: { applyPalette: boolean }) => {
      await flushCurrentProjectSave();
      setIsPlaying(false);
      isPlayingRef.current = false;

      const defaults = loadRememberedDefaults();
      const baseSettings = normalizeProjectSettings(latestRef.current.settings);
      const clippedMediaIds = new Set(plan.speechClips.map((c) => c.mediaId));
      const matchedPalette =
        options.applyPalette && plan.recommendedPaletteId
          ? THEME_PALETTES.find((p) => p.id === plan.recommendedPaletteId)
          : undefined;

      let nextSettings = normalizeProjectSettings({
        ...baseSettings,
        format: plan.format,
        ...(baseSettings.masterAudioId && clippedMediaIds.has(baseSettings.masterAudioId)
          ? { masterAudioId: undefined }
          : {}),
        ...(plan.recommendedBgMotion ? { backgroundMotion: plan.recommendedBgMotion } : {}),
        ...(plan.recommendedShowWaveform !== undefined
          ? { showWaveform: plan.recommendedShowWaveform }
          : {}),
        ...(matchedPalette ? { palette: matchedPalette } : {}),
        ...(plan.bgMusicMediaId
          ? {
              bgMusicMediaId: plan.bgMusicMediaId,
              bgMusicMuted: false,
              bgMusicVolume: plan.recommendedBgMusicVolume ?? 0.35,
              bgMusicLoop: true,
              bgMusicAutoDuck: plan.recommendedBgMusicAutoDuck ?? true,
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
          let bgBuf = getCachedAudioBuffer(bgMedia.id);
          if (!bgBuf) {
            try {
              bgBuf = await decodeMediaToAudioBuffer(bgMedia.id, bgMedia.url);
            } catch {
              bgBuf = undefined;
            }
          }
          if (bgBuf) {
            const fp = buildMediaFingerprint(bgMedia, bgBuf.duration);
            let beatMap = getCachedBeatMap(fp);
            if (!beatMap) {
              beatMap = analyzeAudioBeats(bgBuf);
              setCachedBeatMap(fp, beatMap);
            }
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
      if (!options.applyPalette) {
        delete aiSubPatch.activeColor;
        delete aiSubPatch.textColor;
        delete aiSubPatch.boxColor;
      }
      const nextSubStyle = normalizeSubtitleStyle({
        ...currentSubStyle,
        ...aiSubPatch,
        enabled:
          plan.subtitles.length > 0 || plan.speechClips.length > 0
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
    },
    [flushCurrentProjectSave, savedProjects.length, applyProjectToWorkspace]
  );

  const hasScenes = scenes.length > 0;

  return (
    <>
      {appView === 'home' ? (
        <HomeScreen
          projects={savedProjects}
          hasUpdateBadge={hasUpdateBadge}
          onCreateNewVideo={handleCreateNewProject}
          onOpenAIDirector={() => setAiDirectorOpen(true)}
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
            isExporting={exportState.status === 'recording'}
            canExport={hasScenes && totalDuration > 0}
            onCheckUpdates={handleManualCheckUpdates}
            hasUpdateBadge={hasUpdateBadge}
            onOpenMyVideos={() => {
              setMyVideosInitialTab('auto');
              setMyVideosOpen(true);
            }}
            onOpenAIDirector={() => setAiDirectorOpen(true)}
            savedVideoCount={exportedVideos.length}
            onBrandClick={() => handleHeaderTabChange('scene')}
            onGoHome={handleGoHome}
            projectName={savedProjects.find((p) => p.id === activeProjectId)?.name}
          />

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
        onClose={() => setExportState(INITIAL_EXPORT_STATE)}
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
        onClose={() => setAiDirectorOpen(false)}
        mediaItems={mediaItems}
        currentFormat={settings.format}
        currentPalette={settings.palette}
        defaultKeepTheme={manualThemeSelected}
        existingSubtitles={subtitles}
        onUploadFiles={handleUploadFiles}
        onDeleteMedia={handleDeleteMedia}
        onApplyPlan={handleApplyAIDirectorPlan}
        onNotifyBuffersReady={() => setBufferSyncVersion((v) => v + 1)}
      />
    </>
  );
}
