import {
  ChangeEvent,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  Hand,
  KeyRound,
  Loader2,
  Minus,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  SkipBack,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { createId } from '../presets';
import { MediaAssetEntry } from '../scenes/common';
import { renderFrame } from '../engine/renderer';
import { audioEngine } from '../engine/audioEngine';
import { MediaItem, ProjectSettings, SceneTiming, getResolution } from '../types';
import {
  alignTextToSpeechRegions,
  decodeMediaToAudioBuffer,
  detectSpeechRegions,
  extractWaveformPeaks,
  getAllCachedAudioBuffers,
  getCachedAudioBuffer,
} from './audioAnalysis';
import {
  clearSavedGroqKey,
  loadSavedGroqKey,
  loadSavedGroqPrompt,
  sanitizeSubtitleSegments,
  saveGroqKey,
  saveGroqPrompt,
  transcribeWithGroqWhisper,
} from './groqTranscriber';
import { generateTimedSubtitlesFromText } from './parsers';
import {
  flattenSubtitleWords,
  formatExactTimestamp,
  formatRulerTime,
  linkExistingSubtitlesToClip,
  nudgeWordDuration,
  removeSubtitlesForClip,
  replaceSubtitlesForScope,
  shiftSubtitlesForClip,
  splitClipAndSubtitles,
  stampWordTapTime,
  updateSingleSubtitleWord,
} from './syncHelpers';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from './types';

interface LyricsSubtitleEditorModalProps {
  open: boolean;
  onClose: () => void;
  timings: SceneTiming[];
  settings: ProjectSettings;
  totalDuration: number;
  mediaItems: MediaItem[];
  mediaMapRef: React.RefObject<Map<string, MediaAssetEntry>>;
  subtitles: SubtitleSegment[];
  subtitleStyle: SubtitleStyle;
  speechClips: SpeechClip[];
  currentTime: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onSubtitlesChange: (next: SubtitleSegment[]) => void;
  onSubtitleStyleChange: (next: SubtitleStyle) => void;
  onSpeechClipsChange: (next: SpeechClip[]) => void;
  onSettingsChange: (next: ProjectSettings) => void;
  onUploadAudioFiles: (files: FileList) => Promise<MediaItem[]>;
  onExtendLastSceneTo: (targetDurationSec: number) => void;
  onSnapScenesToBeats?: () => void;
  onNotifyBuffersReady?: () => void;
  initialEditorPrefs?: {
    groqLang?: 'tr' | 'auto';
    silenceSensitivity?: number;
    timelineZoomPxPerSec?: number;
  };
  onEditorPrefsChange?: (patch: {
    groqLang?: 'tr' | 'auto';
    silenceSensitivity?: number;
    timelineZoomPxPerSec?: number;
  }) => void;
}

type SyncMethodTab = 'groq' | 'silence' | 'tap';

function ClipWaveformCanvas({
  peaks,
  color,
  muted,
  widthPx,
}: {
  peaks: number[];
  color: string;
  muted: boolean;
  widthPx: number;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const h = 44;
    const w = Math.max(24, Math.min(2000, Math.round(widthPx)));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);

    if (peaks.length === 0) {
      ctx.fillStyle = muted ? 'rgba(148,163,184,0.22)' : 'rgba(96,165,250,0.35)';
      ctx.fillRect(0, h / 2 - 1, w, 2);
      return;
    }

    const barGap = 1.5;
    const step = w / peaks.length;
    const barW = Math.max(1.2, step - barGap);
    ctx.fillStyle = muted ? 'rgba(148,163,184,0.35)' : color;

    for (let i = 0; i < peaks.length; i++) {
      const barH = Math.max(3, peaks[i] * (h - 6));
      const x = i * step;
      const y = (h - barH) / 2;
      ctx.fillRect(x, y, barW, barH);
    }
  }, [peaks, color, muted, widthPx]);

  return <canvas ref={ref} className="w-full h-11 block pointer-events-none" />;
}

export function LyricsSubtitleEditorModal({
  open,
  onClose,
  timings,
  settings,
  totalDuration,
  mediaItems,
  mediaMapRef,
  subtitles,
  subtitleStyle,
  speechClips,
  currentTime,
  isPlaying,
  onTogglePlay,
  onSeek,
  onSubtitlesChange,
  onSubtitleStyleChange,
  onSpeechClipsChange,
  onSettingsChange,
  onUploadAudioFiles,
  onExtendLastSceneTo,
  onSnapScenesToBeats,
  onNotifyBuffersReady,
  initialEditorPrefs,
  onEditorPrefsChange,
}: LyricsSubtitleEditorModalProps) {
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const bgMusicInputRef = useRef<HTMLInputElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);

  const [selectedClipId, setSelectedClipId] = useState<string>('');
  const [syncTab, setSyncTab] = useState<SyncMethodTab>('groq');
  const [pxPerSec, setPxPerSec] = useState<number>(
    initialEditorPrefs?.timelineZoomPxPerSec ?? 28
  );
  const [wordFilter, setWordFilter] = useState<'selected' | 'all'>('all');
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showBgMusicPicker, setShowBgMusicPicker] = useState(false);

  // Waveform peak cache keyed by clip signature
  const [bufferVersion, setBufferVersion] = useState(0);
  const [decodingIds, setDecodingIds] = useState<Record<string, boolean>>({});

  // Groq Whisper state (strictly localStorage)
  const [groqKey, setGroqKey] = useState<string>(() => loadSavedGroqKey());
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [groqLang, setGroqLang] = useState<'tr' | 'auto'>(initialEditorPrefs?.groqLang ?? 'tr');
  const [groqPrompt, setGroqPrompt] = useState<string>(() => loadSavedGroqPrompt());
  const [groqProgress, setGroqProgress] = useState<{ chunkIndex: number; totalChunks: number } | null>(
    null
  );
  const [isTranscribing, setIsTranscribing] = useState(false);

  // Silence detection alignment state
  const [silenceText, setSilenceText] = useState('');
  const [silenceSensitivity, setSilenceSensitivity] = useState(
    initialEditorPrefs?.silenceSensitivity ?? 0.55
  );
  const [isAligning, setIsAligning] = useState(false);

  // Tap-Sync state
  const [tapArmed, setTapArmed] = useState(false);
  const [tapIndex, setTapIndex] = useState(0);
  const [tapDraftText, setTapDraftText] = useState('');
  const [tapUndoStack, setTapUndoStack] = useState<SubtitleSegment[][]>([]);

  // Status banner
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Dragging state for moving a speech clip cleanly with coupled subtitles
  const dragRef = useRef<{
    clipId: string;
    pointerId: number;
    startClientX: number;
    initialTimelineStart: number;
    baseClips: SpeechClip[];
    baseSubtitles: SubtitleSegment[];
  } | null>(null);
  const [draggingInfo, setDraggingInfo] = useState<{
    clipId: string;
    startSec: number;
    endSec: number;
  } | null>(null);

  const audioItems = useMemo(
    () => mediaItems.filter((m) => m.kind === 'audio' || m.kind === 'video'),
    [mediaItems]
  );

  const musicOnlyItems = useMemo(
    () => mediaItems.filter((m) => m.kind === 'audio'),
    [mediaItems]
  );

  const masterAudioItem = useMemo(
    () => mediaItems.find((m) => m.id === settings.masterAudioId && m.kind === 'audio'),
    [mediaItems, settings.masterAudioId]
  );

  const bgMusicItem = useMemo(
    () => mediaItems.find((m) => m.id === settings.bgMusicMediaId),
    [mediaItems, settings.bgMusicMediaId]
  );

  const selectedClip = useMemo(() => {
    if (selectedClipId && speechClips.some((c) => c.id === selectedClipId)) {
      return speechClips.find((c) => c.id === selectedClipId) ?? null;
    }
    return speechClips[0] ?? null;
  }, [selectedClipId, speechClips]);

  const maxClipEnd = useMemo(
    () =>
      speechClips.reduce((acc, c) => Math.max(acc, c.timelineStartSec + c.durationSec), 0),
    [speechClips]
  );

  const timelineSpanSec = useMemo(
    () => Math.max(30, totalDuration + 5, maxClipEnd + 15),
    [totalDuration, maxClipEnd]
  );

  const timelineWidthPx = useMemo(
    () => Math.max(680, Math.round(timelineSpanSec * pxPerSec)),
    [timelineSpanSec, pxPerSec]
  );

  const resolution = useMemo(() => getResolution(settings.format), [settings.format]);

  const allFlatWords = useMemo(() => flattenSubtitleWords(subtitles), [subtitles]);

  const visibleWords = useMemo(() => {
    if (wordFilter === 'selected' && selectedClip) {
      return allFlatWords.filter((item) => item.clipId === selectedClip.id);
    }
    return allFlatWords;
  }, [wordFilter, selectedClip, allFlatWords]);

  const shiftedTime = currentTime - subtitleStyle.offsetSec;

  const activeWordKey = useMemo(() => {
    for (const item of allFlatWords) {
      if (shiftedTime >= item.word.startSec && shiftedTime <= item.word.endSec) {
        return `${item.segmentId}:${item.wordIdx}`;
      }
    }
    return '';
  }, [allFlatWords, shiftedTime]);

  const clipPeaksMap = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const clip of speechClips) {
      const buf = getCachedAudioBuffer(clip.mediaId);
      if (buf) {
        const width = Math.max(36, clip.durationSec * pxPerSec);
        const bars = Math.max(16, Math.min(180, Math.round(width / 4.2)));
        map.set(clip.id, extractWaveformPeaks(buf, clip.sourceStartSec, clip.durationSec, bars));
      } else {
        map.set(clip.id, []);
      }
    }
    return map;
  }, [speechClips, pxPerSec, bufferVersion]);

  // Save Groq API key & prompt hint strictly to localStorage
  useEffect(() => {
    saveGroqKey(groqKey);
  }, [groqKey]);

  useEffect(() => {
    saveGroqPrompt(groqPrompt);
  }, [groqPrompt]);

  // Sync persisted per-project editor preferences when modal opens
  useEffect(() => {
    if (!open || !initialEditorPrefs) return;
    if (initialEditorPrefs.groqLang) setGroqLang(initialEditorPrefs.groqLang);
    if (typeof initialEditorPrefs.silenceSensitivity === 'number') {
      setSilenceSensitivity(initialEditorPrefs.silenceSensitivity);
    }
    if (typeof initialEditorPrefs.timelineZoomPxPerSec === 'number') {
      setPxPerSec(initialEditorPrefs.timelineZoomPxPerSec);
    }
  }, [open, initialEditorPrefs]);

  useEffect(() => {
    if (!open || !onEditorPrefsChange) return;
    onEditorPrefsChange({
      groqLang,
      silenceSensitivity,
      timelineZoomPxPerSec: pxPerSec,
    });
  }, [open, groqLang, silenceSensitivity, pxPerSec, onEditorPrefsChange]);

  // Keep selectedClipId valid
  useEffect(() => {
    if (speechClips.length > 0 && !speechClips.some((c) => c.id === selectedClipId)) {
      setSelectedClipId(speechClips[0].id);
    }
  }, [speechClips, selectedClipId]);

  // Decode audio buffers for all clips and background music so waveforms & playback work instantly
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const idSet = new Set(speechClips.map((c) => c.mediaId));
    if (settings.bgMusicMediaId) idSet.add(settings.bgMusicMediaId);
    const needed = Array.from(idSet);

    for (const mediaId of needed) {
      if (getCachedAudioBuffer(mediaId)) continue;
      const item = mediaItems.find((m) => m.id === mediaId);
      if (!item) continue;

      setDecodingIds((prev) => ({ ...prev, [mediaId]: true }));
      decodeMediaToAudioBuffer(item.id, item.url)
        .then(() => {
          if (!cancelled) {
            setBufferVersion((v) => v + 1);
            onNotifyBuffersReady?.();
          }
        })
        .catch(() => {
          // Silently handled if media format unsupported
        })
        .finally(() => {
          if (!cancelled) {
            setDecodingIds((prev) => {
              const next = { ...prev };
              delete next[mediaId];
              return next;
            });
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [open, speechClips, settings.bgMusicMediaId, mediaItems, onNotifyBuffersReady]);

  // Paint mirror preview canvas live so active karaoke word glows & scales in real time
  useEffect(() => {
    if (!open) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const hasBgMusic = Boolean(
      bgMusicItem && !settings.bgMusicMuted && (settings.bgMusicVolume ?? 0.35) > 0.001
    );
    const hasAudioSource =
      Boolean(masterAudioItem) || hasBgMusic || speechClips.some((c) => !c.muted && c.volume > 0);

    renderFrame({
      ctx,
      timings,
      settings,
      time: Math.min(currentTime, Math.max(0, totalDuration)),
      mediaMap: mediaMapRef.current ?? new Map(),
      frequencyData: audioEngine.getFrequencyData(),
      hasAudioSource,
      isPlaying,
      subtitles,
      subtitleStyle,
    });
  }, [
    open,
    timings,
    settings,
    currentTime,
    totalDuration,
    isPlaying,
    subtitles,
    subtitleStyle,
    masterAudioItem,
    speechClips,
    mediaMapRef,
  ]);

  // Tap-Sync words list scoped to selected clip or all words
  const tapWordsScope = useMemo(() => {
    if (selectedClip) {
      const scoped = allFlatWords.filter((w) => w.clipId === selectedClip.id);
      if (scoped.length > 0) return scoped;
    }
    return allFlatWords;
  }, [selectedClip, allFlatWords]);

  const handleTapStamp = useCallback(() => {
    if (!tapArmed) return;
    const targetWord = tapWordsScope[tapIndex];
    if (!targetWord) {
      setTapArmed(false);
      setFeedback({ kind: 'success', text: 'Tüm kelimeler dokunularak senkronlandı!' });
      return;
    }

    const globalIdx = allFlatWords.findIndex(
      (w) => w.segmentId === targetWord.segmentId && w.wordIdx === targetWord.wordIdx
    );
    if (globalIdx === -1) return;

    setTapUndoStack((prev) => [...prev.slice(-19), subtitles]);
    const tapSec = Math.max(0, currentTime - subtitleStyle.offsetSec);
    const updated = stampWordTapTime(subtitles, globalIdx, tapSec);
    onSubtitlesChange(updated);
    onSubtitleStyleChange({ ...subtitleStyle, enabled: true });

    if (tapIndex + 1 >= tapWordsScope.length) {
      setTapArmed(false);
      setTapIndex(0);
      setFeedback({ kind: 'success', text: 'Harika! Son kelime de senkronlandı.' });
    } else {
      setTapIndex((prev) => prev + 1);
    }
  }, [
    tapArmed,
    tapWordsScope,
    tapIndex,
    allFlatWords,
    subtitles,
    currentTime,
    subtitleStyle,
    onSubtitlesChange,
    onSubtitleStyleChange,
  ]);

  // Keyboard shortcuts while editor is open: Space handles Tap-Sync when armed, else play/pause
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Escape') {
        if (tapArmed) {
          setTapArmed(false);
        } else {
          onClose();
        }
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (tapArmed) {
          handleTapStamp();
        } else {
          onTogglePlay();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, tapArmed, handleTapStamp, onTogglePlay, onClose]);

  if (!open) return null;

  const createClipFromMedia = async (media: MediaItem, placeAtSec: number) => {
    let dur = media.duration && media.duration > 0 ? media.duration : 0;
    try {
      const buf = await decodeMediaToAudioBuffer(media.id, media.url);
      dur = buf.duration;
      setBufferVersion((v) => v + 1);
      onNotifyBuffersReady?.();
    } catch {
      if (!dur) dur = 5;
    }

    const newClip: SpeechClip = {
      id: createId('clip'),
      mediaId: media.id,
      name: media.name.replace(/\.[^/.]+$/, '') || 'Konuşma Parçası',
      timelineStartSec: Math.round(Math.max(0, placeAtSec) * 100) / 100,
      sourceStartSec: 0,
      durationSec: Math.round(Math.max(0.4, dur) * 100) / 100,
      sourceDurationSec: Math.round(Math.max(0.4, dur) * 100) / 100,
      volume: 1,
      muted: false,
    };

    const nextClips = [...speechClips, newClip];
    onSpeechClipsChange(nextClips);
    setSelectedClipId(newClip.id);
    setShowAddMenu(false);

    // If this is the first clip added from existing master audio, attach existing subtitles cleanly
    if (speechClips.length === 0 && subtitles.length > 0 && placeAtSec === 0) {
      onSubtitlesChange(linkExistingSubtitlesToClip(subtitles, newClip));
    }

    setFeedback({
      kind: 'success',
      text: `"${newClip.name}" zaman çizelgesine eklendi (${formatExactTimestamp(
        newClip.timelineStartSec
      )}).`,
    });
  };

  const handleUploadNewAudio = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setFeedback(null);
    try {
      const added = await onUploadAudioFiles(files);
      const firstAudio = added.find((m) => m.kind === 'audio' || m.kind === 'video');
      if (firstAudio) {
        const placeAt = speechClips.length === 0 ? 0 : Math.max(currentTime, maxClipEnd);
        await createClipFromMedia(firstAudio, placeAt);
      }
    } catch {
      setFeedback({ kind: 'error', text: 'Ses dosyası yüklenirken hata oluştu.' });
    }
    e.target.value = '';
  };

  const handleUploadBgMusic = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setFeedback(null);
    try {
      const added = await onUploadAudioFiles(files);
      const track = added.find((m) => m.kind === 'audio' || m.kind === 'video');
      if (track) {
        try {
          await decodeMediaToAudioBuffer(track.id, track.url);
          setBufferVersion((v) => v + 1);
          onNotifyBuffersReady?.();
        } catch {
          // Playback & export fallback gracefully if format requires probing
        }
        onSettingsChange({
          ...settings,
          bgMusicMediaId: track.id,
          bgMusicMuted: false,
          bgMusicVolume: settings.bgMusicVolume ?? 0.35,
          bgMusicLoop: settings.bgMusicLoop !== false,
          bgMusicAutoDuck: settings.bgMusicAutoDuck !== false,
          bgMusicFadeInOut: settings.bgMusicFadeInOut !== false,
        });
        setShowBgMusicPicker(false);
        setFeedback({
          kind: 'success',
          text: `"${track.name}" arka plan müziği olarak eklendi.`,
        });
      }
    } catch {
      setFeedback({ kind: 'error', text: 'Arka plan müziği yüklenirken hata oluştu.' });
    }
    e.target.value = '';
  };

  const handleSelectExistingBgMusic = async (media: MediaItem) => {
    setShowBgMusicPicker(false);
    try {
      await decodeMediaToAudioBuffer(media.id, media.url);
      setBufferVersion((v) => v + 1);
      onNotifyBuffersReady?.();
    } catch {
      // Ignore
    }
    onSettingsChange({
      ...settings,
      bgMusicMediaId: media.id,
      bgMusicMuted: false,
      bgMusicVolume: settings.bgMusicVolume ?? 0.35,
      bgMusicLoop: settings.bgMusicLoop !== false,
      bgMusicAutoDuck: settings.bgMusicAutoDuck !== false,
      bgMusicFadeInOut: settings.bgMusicFadeInOut !== false,
    });
    setFeedback({
      kind: 'success',
      text: `"${media.name}" arka plan müziği olarak seçildi.`,
    });
  };

  const handleSplitAtPlayhead = () => {
    if (!selectedClip) {
      setFeedback({ kind: 'error', text: 'Bölmek için önce bir konuşma parçası seçin.' });
      return;
    }
    const { clips: nextClips, segments: nextSubs, newClipId } = splitClipAndSubtitles(
      speechClips,
      subtitles,
      selectedClip.id,
      currentTime
    );
    if (!newClipId) {
      setFeedback({
        kind: 'error',
        text: 'Mavi oynatma çizgisini seçili parçanın içine getirin (kenarlardan en az 0.25 sn uzakta).',
      });
      return;
    }
    onSpeechClipsChange(nextClips);
    onSubtitlesChange(nextSubs);
    setSelectedClipId(newClipId);
    setFeedback({
      kind: 'success',
      text: `Parça ${formatExactTimestamp(currentTime)} noktasından bölündü; altyazılar da ayrıldı.`,
    });
  };

  const handleToggleClipMute = () => {
    if (!selectedClip) return;
    onSpeechClipsChange(
      speechClips.map((c) => (c.id === selectedClip.id ? { ...c, muted: !c.muted } : c))
    );
  };

  const handleDeleteClip = () => {
    if (!selectedClip) return;
    const remaining = speechClips.filter((c) => c.id !== selectedClip.id);
    onSpeechClipsChange(remaining);
    onSubtitlesChange(removeSubtitlesForClip(subtitles, selectedClip.id));
    setSelectedClipId(remaining[0]?.id ?? '');
    setFeedback({
      kind: 'success',
      text: `"${selectedClip.name}" parçası ve bağlı altyazıları silindi.`,
    });
  };

  const handleClipPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    clip: SpeechClip
  ) => {
    e.stopPropagation();
    setSelectedClipId(clip.id);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Fallback gracefully
    }
    dragRef.current = {
      clipId: clip.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      initialTimelineStart: clip.timelineStartSec,
      baseClips: speechClips,
      baseSubtitles: subtitles,
    };
    setDraggingInfo({
      clipId: clip.id,
      startSec: clip.timelineStartSec,
      endSec: clip.timelineStartSec + clip.durationSec,
    });
  };

  const handleClipPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const rawDelta = dx / pxPerSec;
    const nextStart = Math.max(0, Math.round((drag.initialTimelineStart + rawDelta) * 20) / 20);
    const appliedDelta = nextStart - drag.initialTimelineStart;

    const targetClip = drag.baseClips.find((c) => c.id === drag.clipId);
    if (!targetClip) return;

    const nextClips = drag.baseClips.map((c) =>
      c.id === drag.clipId ? { ...c, timelineStartSec: nextStart } : c
    );
    const nextSubs = shiftSubtitlesForClip(drag.baseSubtitles, drag.clipId, appliedDelta);

    onSpeechClipsChange(nextClips);
    onSubtitlesChange(nextSubs);
    setDraggingInfo({
      clipId: drag.clipId,
      startSec: nextStart,
      endSec: nextStart + targetClip.durationSec,
    });
  };

  const handleClipPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    dragRef.current = null;
    setDraggingInfo(null);
  };

  const handleRulerPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    const t = Math.max(0, Math.min(timelineSpanSec, x / pxPerSec));
    onSeek(Math.min(t, totalDuration));
  };

  const handleFitZoom = () => {
    const containerW = timelineScrollRef.current?.clientWidth || 360;
    const targetSpan = Math.max(10, Math.min(timelineSpanSec, Math.max(totalDuration, maxClipEnd, 15)));
    setPxPerSec(Math.max(4, Math.min(110, Math.floor((containerW - 36) / targetSpan))));
  };

  // Sync Method 1: Groq Whisper Real Word Timestamps
  const handleRunGroqWhisper = async () => {
    setFeedback(null);
    if (!groqKey.trim()) {
      setFeedback({
        kind: 'error',
        text: 'Önce kendi ücretsiz Groq API anahtarınızı girin (yalnızca bu cihazda saklanır).',
      });
      return;
    }

    const targetMedia = selectedClip
      ? mediaItems.find((m) => m.id === selectedClip.mediaId)
      : masterAudioItem || audioItems[0];

    if (!targetMedia) {
      setFeedback({
        kind: 'error',
        text: 'Önce "Parça Ekle" ile bir ses veya video dosyası ekleyin.',
      });
      return;
    }

    setIsTranscribing(true);
    setGroqProgress(null);
    try {
      const extracted = await transcribeWithGroqWhisper({
        apiKey: groqKey,
        mediaId: targetMedia.id,
        mediaUrl: targetMedia.url,
        fileName: targetMedia.name,
        language: groqLang,
        prompt: groqPrompt,
        sourceStartSec: selectedClip?.sourceStartSec,
        durationSec: selectedClip?.durationSec,
        timelineOffsetSec: selectedClip?.timelineStartSec ?? 0,
        clipId: selectedClip?.id,
        maxWordsPerSegment: Math.max(4, subtitleStyle.wordsPerLine + 2),
        onProgress: (info) => setGroqProgress(info),
      });

      const merged = replaceSubtitlesForScope(subtitles, extracted, selectedClip?.id);
      onSubtitlesChange(merged);
      onSubtitleStyleChange({ ...subtitleStyle, enabled: true });
      const wordCount = extracted.reduce((acc, s) => acc + s.words.length, 0);
      setFeedback({
        kind: 'success',
        text: `Groq Whisper tamamlandı: ${wordCount} kelime gerçek zaman damgasıyla senkronlandı.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Groq Whisper çalıştırılamadı.',
      });
    } finally {
      setIsTranscribing(false);
      setGroqProgress(null);
    }
  };

  // Sync Method 2: Silence-Aware Energy Alignment (No API Key!)
  const handleRunSilenceAlign = async () => {
    setFeedback(null);
    if (!silenceText.trim()) {
      setFeedback({
        kind: 'error',
        text: 'Lütfen konuşma veya şarkı sözlerini metin kutusuna yapıştırın.',
      });
      return;
    }

    const targetMedia = selectedClip
      ? mediaItems.find((m) => m.id === selectedClip.mediaId)
      : masterAudioItem || audioItems[0];

    setIsAligning(true);
    try {
      if (!targetMedia) {
        const fallback = generateTimedSubtitlesFromText(
          silenceText,
          Math.max(2, totalDuration),
          Math.max(4, subtitleStyle.wordsPerLine + 2)
        );
        onSubtitlesChange(fallback);
        onSubtitleStyleChange({ ...subtitleStyle, enabled: true });
        setFeedback({
          kind: 'success',
          text: 'Ses parçası olmadığı için metin video süresine orantılı dağıtıldı.',
        });
        return;
      }

      const buffer = await decodeMediaToAudioBuffer(targetMedia.id, targetMedia.url);
      setBufferVersion((v) => v + 1);
      const start = selectedClip?.sourceStartSec ?? 0;
      const dur = selectedClip?.durationSec ?? buffer.duration;
      const offset = selectedClip?.timelineStartSec ?? 0;

      const regions = detectSpeechRegions(buffer, start, dur, {
        sensitivity: silenceSensitivity,
      });

      const aligned = alignTextToSpeechRegions(silenceText, regions, offset, {
        clipId: selectedClip?.id,
        maxWordsPerSegment: Math.max(4, subtitleStyle.wordsPerLine + 2),
      });

      const merged = replaceSubtitlesForScope(subtitles, aligned, selectedClip?.id);
      onSubtitlesChange(merged);
      onSubtitleStyleChange({ ...subtitleStyle, enabled: true });
      const wordCount = aligned.reduce((acc, s) => acc + s.words.length, 0);
      setFeedback({
        kind: 'success',
        text: `${regions.length} konuşma bölgesi bulundu; ${wordCount} kelime sessiz boşluklar atlanarak yerleştirildi.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Sessizlik analizi yapılamadı.',
      });
    } finally {
      setIsAligning(false);
    }
  };

  // Sync Method 3: Arm / Prepare Tap-Sync
  const handleStartTapSync = () => {
    setFeedback(null);
    let workingCount = tapWordsScope.length;

    if (workingCount === 0) {
      if (!tapDraftText.trim()) {
        setFeedback({
          kind: 'error',
          text: 'Önce sözleri/metni yapıştırın veya başka bir yöntemle kelimeleri ekleyin.',
        });
        return;
      }
      const start = selectedClip?.timelineStartSec ?? 0;
      const dur = selectedClip?.durationSec ?? Math.max(4, totalDuration);
      const seed = generateTimedSubtitlesFromText(
        tapDraftText,
        dur,
        Math.max(4, subtitleStyle.wordsPerLine + 2)
      ).map((seg) => ({
        ...seg,
        clipId: selectedClip?.id,
        startSec: Math.round((seg.startSec + start) * 1000) / 1000,
        endSec: Math.round((seg.endSec + start) * 1000) / 1000,
        words: seg.words.map((w) => ({
          ...w,
          startSec: Math.round((w.startSec + start) * 1000) / 1000,
          endSec: Math.round((w.endSec + start) * 1000) / 1000,
        })),
      }));
      const merged = replaceSubtitlesForScope(subtitles, seed, selectedClip?.id);
      onSubtitlesChange(merged);
      workingCount = seed.reduce((a, s) => a + s.words.length, 0);
    }

    setTapIndex(0);
    setTapUndoStack([]);
    setTapArmed(true);
    if (selectedClip) {
      onSeek(Math.min(totalDuration, selectedClip.timelineStartSec));
    }
    if (!isPlaying) {
      onTogglePlay();
    }
  };

  const handleUndoTap = () => {
    setTapUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      onSubtitlesChange(last);
      setTapIndex((idx) => Math.max(0, idx - 1));
      return prev.slice(0, -1);
    });
  };

  // Ruler tick spacing adapts cleanly to zoom level
  const rulerStepSec = pxPerSec >= 60 ? 1 : pxPerSec >= 24 ? 5 : pxPerSec >= 10 ? 10 : pxPerSec >= 5 ? 30 : 60;
  const rulerTicks: number[] = [];
  for (let t = 0; t <= timelineSpanSec; t += rulerStepSec) {
    rulerTicks.push(t);
  }

  const clipExceedsVideo = maxClipEnd > totalDuration + 0.5;
  const isPortrait = settings.format === '9:16';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#0B0D12] text-[#F2F4F7] h-[100dvh] overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Söz ve Altyazı Editörü"
    >
      <input
        ref={uploadInputRef}
        type="file"
        accept="audio/*,video/*"
        multiple
        onChange={handleUploadNewAudio}
        className="hidden"
      />
      <input
        ref={bgMusicInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
        onChange={handleUploadBgMusic}
        className="hidden"
      />

      {/* Header */}
      <header className="h-14 shrink-0 px-3 sm:px-5 border-b border-[#1E222B] bg-[#0D0F13] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-[#6366F1]/18 border border-[#818CF8]/35 flex items-center justify-center shrink-0">
            <Waves className="w-4.5 h-4.5 text-[#A5B4FC]" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold leading-tight truncate">
              Söz &amp; Altyazı Editörü
            </h2>
            <p className="text-[11px] text-[#8A92A2] truncate">
              {speechClips.length} ses parçası · {allFlatWords.length} kelime
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setTapArmed(false);
            onClose();
          }}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-semibold shrink-0 cursor-pointer"
        >
          <Check className="w-4 h-4" />
          <span>Bitti</span>
        </button>
      </header>

      {/* Main Scrollable Studio Body */}
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(340px,0.85fr)] lg:overflow-hidden">
        {/* LEFT / TOP COLUMN: Preview + Multi-Clip Waveform + Real Sync */}
        <div className="flex flex-col lg:min-h-0 lg:overflow-y-auto lg:border-r lg:border-[#1E222B]">
          {/* 1. Preview & Transport */}
          <section className="bg-[#050608] border-b border-[#1E222B] px-3 sm:px-5 py-3 space-y-2.5 shrink-0">
            <div className="w-full h-[210px] sm:h-[250px] lg:h-[290px] flex items-center justify-center overflow-hidden">
              <canvas
                ref={previewCanvasRef}
                width={resolution.width}
                height={resolution.height}
                className={`w-auto h-auto max-w-full max-h-full rounded-xl shadow-[0_14px_40px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.08] ${
                  isPortrait ? 'aspect-[9/16]' : 'aspect-video'
                }`}
              />
            </div>

            {/* Transport controls */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => onSeek(0)}
                aria-label="Başa Sar"
                className="w-9 h-9 rounded-xl bg-[#13161C] hover:bg-[#202635] border border-[#1E222B] flex items-center justify-center text-[#CBD5E1] cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onSeek(Math.max(0, currentTime - 5))}
                className="min-h-[36px] px-2.5 rounded-xl bg-[#13161C] hover:bg-[#202635] border border-[#1E222B] text-[11px] font-semibold text-[#CBD5E1] tabular-nums cursor-pointer"
              >
                -5s
              </button>
              <button
                type="button"
                onClick={() => onSeek(Math.max(0, currentTime - 1))}
                className="min-h-[36px] px-2.5 rounded-xl bg-[#13161C] hover:bg-[#202635] border border-[#1E222B] text-[11px] font-semibold text-[#CBD5E1] tabular-nums cursor-pointer"
              >
                -1s
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-bold shadow-[0_2px_12px_rgba(59,130,246,0.35)] cursor-pointer"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                <span>{isPlaying ? 'Durdur' : 'Oynat'}</span>
              </button>
              <button
                type="button"
                onClick={() => onSeek(Math.min(totalDuration, currentTime + 1))}
                className="min-h-[36px] px-2.5 rounded-xl bg-[#13161C] hover:bg-[#202635] border border-[#1E222B] text-[11px] font-semibold text-[#CBD5E1] tabular-nums cursor-pointer"
              >
                +1s
              </button>
              <button
                type="button"
                onClick={() => onSeek(Math.min(totalDuration, currentTime + 5))}
                className="min-h-[36px] px-2.5 rounded-xl bg-[#13161C] hover:bg-[#202635] border border-[#1E222B] text-[11px] font-semibold text-[#CBD5E1] tabular-nums cursor-pointer"
              >
                +5s
              </button>

              <div className="px-2.5 py-1.5 rounded-xl bg-[#0D0F13] border border-[#1E222B] text-xs font-mono font-semibold tabular-nums text-[#E2E8F0]">
                <span className="text-[#22D3EE]">{formatExactTimestamp(currentTime)}</span>
                <span className="text-[#64748B] mx-1">/</span>
                <span>{formatExactTimestamp(totalDuration)}</span>
              </div>
            </div>
          </section>

          {/* 2. Multi-Clip Speech Timeline & Waveform */}
          <section className="bg-[#0D0F13] border-b border-[#1E222B] px-3 sm:px-5 py-3.5 space-y-3 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 relative">
                <button
                  type="button"
                  onClick={() => setShowAddMenu((v) => !v)}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[#112026] hover:bg-[#1E2E4A] border border-[#10B981]/40 text-[#6EE7B7] text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Parça Ekle</span>
                </button>

                {showAddMenu && (
                  <div className="absolute left-0 top-11 z-30 w-64 rounded-2xl bg-[#13161C] border border-[#2A2F3B] shadow-2xl p-2 space-y-1">
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#06B6D4]/15 hover:bg-[#06B6D4]/25 text-[#67E8F9] text-xs font-semibold flex items-center gap-2 cursor-pointer"
                    >
                      <Upload className="w-4 h-4" />
                      Yeni Ses Dosyası Yükle
                    </button>
                    {audioItems.length > 0 && (
                      <div className="pt-1 border-t border-[#1E222B] max-h-44 overflow-y-auto space-y-1">
                        {audioItems.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              const placeAt =
                                speechClips.length === 0 ? 0 : Math.max(currentTime, maxClipEnd);
                              createClipFromMedia(m, placeAt);
                            }}
                            className="w-full px-3 py-2 rounded-xl hover:bg-[#212838] text-left text-xs text-[#E2E8F0] truncate cursor-pointer"
                          >
                            {m.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAddMenu(false)}
                      className="w-full py-1.5 text-[11px] text-[#8A92A2] hover:text-white cursor-pointer"
                    >
                      Kapat
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSplitAtPlayhead}
                  disabled={!selectedClip}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[#13161C] hover:bg-[#212838] disabled:opacity-40 border border-[#252A34] text-xs font-semibold text-[#E2E8F0] cursor-pointer"
                >
                  <Scissors className="w-3.5 h-3.5 text-[#22D3EE]" />
                  <span>Böl</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleClipMute}
                  disabled={!selectedClip}
                  aria-label={selectedClip?.muted ? 'Sesi Aç' : 'Sessize Al'}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-xl bg-[#13161C] hover:bg-[#212838] disabled:opacity-40 border border-[#252A34] text-xs font-semibold text-[#E2E8F0] cursor-pointer"
                >
                  {selectedClip?.muted ? (
                    <VolumeX className="w-4 h-4 text-[#FCA5A5]" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-[#CBD5E1]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDeleteClip}
                  disabled={!selectedClip}
                  aria-label="Parçayı Sil"
                  className="inline-flex items-center justify-center min-h-[38px] w-9 rounded-xl bg-[#13161C] hover:bg-[#2D1B20] disabled:opacity-40 border border-[#252A34] text-[#CBD5E1] hover:text-[#FCA5A5] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPxPerSec((z) => Math.max(4, Math.round(z * 0.72)))}
                  aria-label="Uzaklaştır"
                  className="w-9 h-9 rounded-xl bg-[#13161C] border border-[#1E222B] flex items-center justify-center text-[#CBD5E1] cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleFitZoom}
                  className="min-h-[36px] px-2.5 rounded-xl bg-[#13161C] border border-[#1E222B] text-[11px] font-semibold text-[#CBD5E1] cursor-pointer"
                >
                  Sığdır
                </button>
                <button
                  type="button"
                  onClick={() => setPxPerSec((z) => Math.min(120, Math.round(z * 1.4)))}
                  aria-label="Yakınlaştır"
                  className="w-9 h-9 rounded-xl bg-[#13161C] border border-[#1E222B] flex items-center justify-center text-[#CBD5E1] cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
            </div>

            {masterAudioItem && speechClips.length === 0 && (
              <div className="rounded-xl bg-[#1A2438] border border-[#06B6D4]/35 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[#DCE8FF]">
                  Projede ana ses var: <strong>{masterAudioItem.name}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => createClipFromMedia(masterAudioItem, 0)}
                  className="min-h-[34px] px-3 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-semibold cursor-pointer"
                >
                  Parça Olarak Ekle
                </button>
              </div>
            )}

            {clipExceedsVideo && (
              <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#FCD34D]">
                <span>
                  Ses parçası {formatExactTimestamp(maxClipEnd)} saniyesine kadar uzanıyor (video:{' '}
                  {formatExactTimestamp(totalDuration)}).
                </span>
                <button
                  type="button"
                  onClick={() => onExtendLastSceneTo(Math.ceil(maxClipEnd + 0.5))}
                  className="px-2.5 py-1 rounded-lg bg-[#F59E0B]/20 hover:bg-[#F59E0B]/30 font-semibold text-[#FEF3C7] cursor-pointer"
                >
                  Video Süresini Uzat
                </button>
              </div>
            )}

            {/* Draggable Waveform Track */}
            <div
              ref={timelineScrollRef}
              className="rounded-xl border border-[#1E222B] bg-[#08090B] overflow-x-auto touch-pan-x"
            >
              <div
                className="relative select-none"
                style={{ width: `${timelineWidthPx}px`, minHeight: '116px' }}
              >
                {/* Ruler (click/tap to seek) */}
                <div
                  onPointerDown={handleRulerPointer}
                  className="h-7 border-b border-[#1E222B] bg-[#10141C] relative cursor-pointer"
                >
                  {rulerTicks.map((t) => (
                    <div
                      key={t}
                      className="absolute top-0 bottom-0 border-l border-[#2A2F3B] pl-1 flex items-center"
                      style={{ left: `${t * pxPerSec}px` }}
                    >
                      <span className="text-[10px] font-mono text-[#7C8596] tabular-nums whitespace-nowrap">
                        {formatRulerTime(t)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Video end marker */}
                {totalDuration > 0 && (
                  <div
                    className="absolute top-7 bottom-0 border-r border-dashed border-[#F59E0B]/45 pointer-events-none"
                    style={{ left: `${totalDuration * pxPerSec}px` }}
                    title="Video sonu"
                  />
                )}

                {/* Clips lane */}
                <div className="relative h-[88px] px-0 py-2">
                  {speechClips.length === 0 && (
                    <div className="h-full flex items-center justify-start px-4 text-xs text-[#6B7689]">
                      &ldquo;Parça Ekle&rdquo; butonuna dokunup konuşma sesi ekleyin. Parçayı sürükleyerek videonun istediğiniz saniyesine koyabilirsiniz.
                    </div>
                  )}

                  {speechClips.map((clip) => {
                    const isSelected = selectedClip?.id === clip.id;
                    const leftPx = clip.timelineStartSec * pxPerSec;
                    const widthPx = Math.max(46, clip.durationSec * pxPerSec);
                    const peaks = clipPeaksMap.get(clip.id) ?? [];
                    const linkedSubs = subtitles.filter((s) => s.clipId === clip.id);
                    const isDecoding = Boolean(decodingIds[clip.mediaId]);

                    return (
                      <div
                        key={clip.id}
                        onPointerDown={(e) => handleClipPointerDown(e, clip)}
                        onPointerMove={handleClipPointerMove}
                        onPointerUp={handleClipPointerUp}
                        onPointerCancel={handleClipPointerUp}
                        style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                        className={`absolute top-2 bottom-2 rounded-xl border overflow-hidden cursor-grab active:cursor-grabbing touch-none transition-colors ${
                          isSelected
                            ? 'bg-[#0F2821] border-[#10B981] ring-1 ring-[#10B981]/45'
                            : 'bg-[#13161C] border-[#10B981]/30 hover:border-[#10B981]/65'
                        } ${clip.muted ? 'opacity-55' : ''}`}
                      >
                        <div className="px-2 pt-1 flex items-center justify-between gap-1 text-[10px] font-semibold">
                          <span className="truncate text-[#E2E8F0]">
                            {clip.muted ? '🔇 ' : ''}
                            {clip.name}
                          </span>
                          <span className="font-mono text-[#6EE7B7] shrink-0 tabular-nums">
                            {formatExactTimestamp(clip.timelineStartSec)}
                          </span>
                        </div>

                        {isDecoding ? (
                          <div className="h-11 flex items-center justify-center text-[10px] text-[#8A92A2]">
                            Dalga formu yükleniyor...
                          </div>
                        ) : (
                          <ClipWaveformCanvas
                            peaks={peaks}
                            color={isSelected ? '#34D399' : '#6EE7B7'}
                            muted={clip.muted}
                            widthPx={widthPx}
                          />
                        )}

                        {/* Coupled subtitle markers under waveform (Indigo channel) */}
                        <div className="absolute left-0 right-0 bottom-0 h-2 bg-black/35 pointer-events-none">
                          {linkedSubs.map((seg) => {
                            const segLeft =
                              ((seg.startSec - clip.timelineStartSec) / Math.max(0.1, clip.durationSec)) *
                              100;
                            const segW = Math.max(
                              2,
                              ((seg.endSec - seg.startSec) / Math.max(0.1, clip.durationSec)) * 100
                            );
                            return (
                              <span
                                key={seg.id}
                                className="absolute top-0 bottom-0 bg-[#818CF8] rounded-full"
                                style={{
                                  left: `${Math.max(0, Math.min(100, segLeft))}%`,
                                  width: `${Math.min(100, segW)}%`,
                                }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Vertical Playhead */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[#06B6D4] shadow-[0_0_8px_rgba(59,130,246,0.9)] pointer-events-none z-20"
                  style={{ left: `${currentTime * pxPerSec}px` }}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-[#22D3EE] block -ml-[4px] -mt-0.5" />
                </div>
              </div>
            </div>

            {draggingInfo && (
              <div className="text-center text-xs font-mono font-semibold text-[#67E8F9]">
                Taşınıyor: {formatExactTimestamp(draggingInfo.startSec)} →{' '}
                {formatExactTimestamp(draggingInfo.endSec)} (bağlı altyazılar otomatik kayıyor)
              </div>
            )}
          </section>

          {/* 2b. Background Music Controls */}
          <section className="bg-[#0C1018] border-b border-[#1E222B] px-3 sm:px-5 py-3.5 space-y-3 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/35 flex items-center justify-center shrink-0 text-[#FBBF24]">
                  <Music className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-bold text-[#F2F4F7] leading-tight">
                    Arka Plan Müziği
                  </h3>
                  <p className="text-[11px] text-[#8A92A2] truncate">
                    {bgMusicItem
                      ? `${bgMusicItem.name}${bgMusicItem.duration ? ` · ${formatExactTimestamp(bgMusicItem.duration)}` : ''}`
                      : 'Konuşmanın arkasında çalacak müzik seçin'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 relative">
                <button
                  type="button"
                  onClick={() => bgMusicInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[#13161C] hover:bg-[#1F2636] border border-[#F59E0B]/35 text-[#FCD34D] text-xs font-semibold cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{bgMusicItem ? 'Değiştir' : 'Müzik Yükle'}</span>
                </button>

                {musicOnlyItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowBgMusicPicker((v) => !v)}
                    className="inline-flex items-center gap-1 min-h-[38px] px-3 rounded-xl bg-[#13161C] hover:bg-[#1F2636] border border-[#252A34] text-[#CBD5E1] text-xs font-semibold cursor-pointer"
                  >
                    <span>Kütüphane</span>
                  </button>
                )}

                {bgMusicItem && (
                  <button
                    type="button"
                    onClick={() =>
                      onSettingsChange({
                        ...settings,
                        bgMusicMediaId: undefined,
                      })
                    }
                    aria-label="Arka plan müziğini kaldır"
                    className="inline-flex items-center justify-center min-h-[38px] w-9 rounded-xl bg-[#13161C] hover:bg-[#2D1B20] border border-[#252A34] text-[#94A3B8] hover:text-[#FCA5A5] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}

                {showBgMusicPicker && musicOnlyItems.length > 0 && (
                  <div className="absolute right-0 top-11 z-30 w-64 rounded-2xl bg-[#13161C] border border-[#2A2F3B] shadow-2xl p-2 space-y-1">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#8A92A2]">
                      Yüklenen Seslerden Seç
                    </div>
                    <div className="max-h-44 overflow-y-auto space-y-1">
                      {musicOnlyItems.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleSelectExistingBgMusic(m)}
                          className={`w-full px-3 py-2 rounded-xl text-left text-xs truncate cursor-pointer ${
                            m.id === settings.bgMusicMediaId
                              ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                              : 'hover:bg-[#212838] text-[#E2E8F0]'
                          }`}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowBgMusicPicker(false)}
                      className="w-full py-1.5 text-[11px] text-[#8A92A2] hover:text-white cursor-pointer"
                    >
                      Kapat
                    </button>
                  </div>
                )}
              </div>
            </div>

            {bgMusicItem && (
              <div className="rounded-2xl bg-[#13161C] border border-[#1E222B] p-3.5 space-y-3">
                {/* Music Volume Slider + Mute */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onSettingsChange({
                            ...settings,
                            bgMusicMuted: !settings.bgMusicMuted,
                          })
                        }
                        aria-label={settings.bgMusicMuted ? 'Müziğin sesini aç' : 'Müziği sessize al'}
                        className="w-8 h-8 rounded-lg bg-[#08090B] border border-[#1E222B] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
                      >
                        {settings.bgMusicMuted ? (
                          <VolumeX className="w-4 h-4 text-[#FCA5A5]" />
                        ) : (
                          <Volume2 className="w-4 h-4 text-[#FBBF24]" />
                        )}
                      </button>
                      <span className="text-xs font-semibold text-[#E2E8F0]">Müzik Ses Seviyesi</span>
                    </div>
                    <span className="text-xs font-mono font-semibold tabular-nums text-[#FCD34D]">
                      {settings.bgMusicMuted
                        ? 'Sessiz'
                        : `%${Math.round((settings.bgMusicVolume ?? 0.35) * 100)}`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings.bgMusicMuted ? 0 : (settings.bgMusicVolume ?? 0.35)}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      onSettingsChange({
                        ...settings,
                        bgMusicVolume: val,
                        bgMusicManualVolume: true,
                        bgMusicMuted: val <= 0.001,
                      });
                    }}
                    className="studio-slider studio-slider-amber w-full"
                  />
                </div>

                {/* Loop, Auto-Duck, Fade-In/Out & Beat-Snap Switches */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-[#1A1D24]">
                  {(
                    [
                      {
                        key: 'bgMusicLoop' as const,
                        label: 'Döngü',
                        hint: 'Video boyunca tekrarla',
                        checked: settings.bgMusicLoop !== false,
                      },
                      {
                        key: 'bgMusicAutoDuck' as const,
                        label: 'Otomatik Kısma',
                        hint: 'Konuşma varken kısılır',
                        checked: settings.bgMusicAutoDuck !== false,
                      },
                      {
                        key: 'bgMusicFadeInOut' as const,
                        label: 'Yumuşak Giriş/Bitiş',
                        hint: 'Yavaş başlar & biter',
                        checked: settings.bgMusicFadeInOut !== false,
                      },
                      {
                        key: 'bgMusicBeatSnap' as const,
                        label: 'Ritme (Beat) Göre Hizala',
                        hint: settings.bgMusicBpm
                          ? `${settings.bgMusicBpm} BPM — kesimleri vuruşa oturtur`
                          : 'Kesimleri müzik vuruşuna oturtur',
                        checked: settings.bgMusicBeatSnap !== false,
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      role="switch"
                      aria-checked={item.checked}
                      onClick={() => {
                        const nextChecked = !item.checked;
                        onSettingsChange({
                          ...settings,
                          [item.key]: nextChecked,
                        });
                        if (item.key === 'bgMusicBeatSnap' && nextChecked && onSnapScenesToBeats) {
                          onSnapScenesToBeats();
                        }
                      }}
                      className={`min-h-[44px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                        item.checked
                          ? 'bg-[#F59E0B]/12 border-[#F59E0B]/45 text-[#F2F4F7]'
                          : 'bg-[#08090B] border-[#1E222B] text-[#94A3B8]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold leading-tight truncate">
                          {item.label}
                        </div>
                        <div className="text-[10px] text-[#7C8596] leading-tight truncate">
                          {item.hint}
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
                          item.checked ? 'bg-[#F59E0B]' : 'bg-[#252A34]'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                            item.checked ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Global Offline Royalty-Free SFX Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={settings.sfxEnabled !== false}
              onClick={() =>
                onSettingsChange({
                  ...settings,
                  sfxEnabled: settings.sfxEnabled === false,
                })
              }
              className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                settings.sfxEnabled !== false
                  ? 'bg-[#10B981]/10 border-[#10B981]/45 text-[#F2F4F7]'
                  : 'bg-[#08090B] border-[#1E222B] text-[#94A3B8]'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold leading-tight">
                  Ses Efektleri (SFX)
                </div>
                <div className="text-[10px] text-[#8A92A2] leading-tight">
                  {settings.sfxEnabled !== false
                    ? 'Whoosh, pop, click ve impact (yerel telifsiz, dengeli)'
                    : 'Ses efektleri devre dışı'}
                </div>
              </div>
              <span
                aria-hidden="true"
                className={`relative w-9 h-5 rounded-full transition-colors shrink-0 ${
                  settings.sfxEnabled !== false ? 'bg-[#10B981]' : 'bg-[#252A34]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                    settings.sfxEnabled !== false ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>
          </section>

          {/* 3. Real Word Sync Modes */}
          <section className="px-3 sm:px-5 py-3.5 space-y-3 bg-[#0D0F13]">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#08090B] border border-[#1E222B]">
              {(
                [
                  { id: 'groq', label: 'Groq Whisper', icon: Sparkles },
                  { id: 'silence', label: 'Sessizlik Modu', icon: Waves },
                  { id: 'tap', label: 'Dokun-Senkron', icon: Hand },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = syncTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSyncTab(t.id);
                      setFeedback(null);
                      if (t.id !== 'tap') setTapArmed(false);
                    }}
                    className={`min-h-[40px] px-2 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      active
                        ? 'bg-[#1B1F27] text-[#F2F4F7] shadow-sm'
                        : 'text-[#8A92A2] hover:text-[#E2E8F0]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Method 1: Groq Whisper */}
            {syncTab === 'groq' && (
              <div className="rounded-2xl bg-[#13161C] border border-[#1E222B] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#98A0AF] flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[#22D3EE]" />
                    Ücretsiz Groq API Anahtarı
                  </label>
                  {groqKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setGroqKey('');
                        clearSavedGroqKey();
                      }}
                      className="text-[11px] font-semibold text-[#F87171] cursor-pointer"
                    >
                      Anahtarı Sil
                    </button>
                  )}
                </div>

                <div className="relative">
                  <input
                    type={showGroqKey ? 'text' : 'password'}
                    value={groqKey}
                    onChange={(e) => setGroqKey(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="gsk_..."
                    className="w-full min-h-[40px] rounded-xl bg-[#08090B] border border-[#252A34] px-3 pr-10 text-xs font-mono text-[#F2F4F7] placeholder-[#5F6777] focus:outline-none focus:border-[#06B6D4]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowGroqKey((v) => !v)}
                    aria-label={showGroqKey ? 'Gizle' : 'Göster'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-[#8A92A2] hover:text-white cursor-pointer"
                  >
                    {showGroqKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#8A92A2] block">
                    Özel Kelimeler / İpucu (isteğe bağlı)
                  </label>
                  <input
                    type="text"
                    value={groqPrompt}
                    onChange={(e) => setGroqPrompt(e.target.value)}
                    placeholder="Örn: Valorant, CS2, FPS, özel isim veya terimler..."
                    className="w-full min-h-[36px] rounded-xl bg-[#08090B] border border-[#1E222B] px-3 text-xs text-[#F2F4F7] placeholder-[#5F6777] focus:outline-none focus:border-[#06B6D4]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-[#7C8596] leading-snug">
                    Anahtar yalnızca bu cihazda saklanır; uzun sesler otomatik bölünür.
                  </p>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#08090B] border border-[#1E222B]">
                    {(
                      [
                        { id: 'tr', label: 'Türkçe' },
                        { id: 'auto', label: 'Otomatik' },
                      ] as const
                    ).map((lang) => (
                      <button
                        key={lang.id}
                        type="button"
                        onClick={() => setGroqLang(lang.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                          groqLang === lang.id
                            ? 'bg-[#1B1F27] text-white'
                            : 'text-[#8A92A2]'
                        }`}
                      >
                        {lang.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRunGroqWhisper}
                  disabled={isTranscribing || !groqKey.trim()}
                  className="w-full min-h-[42px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-45 text-[#051014] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isTranscribing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {groqProgress && groqProgress.totalChunks > 1
                          ? `Bölüm ${groqProgress.chunkIndex}/${groqProgress.totalChunks} Analiz Ediliyor...`
                          : 'Kelime Zaman Damgaları Çıkarılıyor...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {selectedClip
                          ? `"${selectedClip.name}" İçin Gerçek Zaman Çıkar`
                          : 'Gerçek Kelime Zamanlarını Çıkar'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Method 2: Silence Detection (No API) */}
            {syncTab === 'silence' && (
              <div className="rounded-2xl bg-[#13161C] border border-[#1E222B] p-3.5 space-y-3">
                <textarea
                  rows={3}
                  value={silenceText}
                  onChange={(e) => setSilenceText(e.target.value)}
                  placeholder="Metni veya şarkı sözlerini buraya yapıştırın. Sessiz nefes boşlukları algılanıp kelimeler sadece konuşulan bölgelere dağıtılır..."
                  className="w-full rounded-xl bg-[#08090B] border border-[#252A34] px-3 py-2 text-xs text-[#F2F4F7] placeholder-[#5F6777] focus:outline-none focus:border-[#06B6D4] resize-y"
                />
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#98A0AF]">
                    <span>Sessizlik Hassasiyeti</span>
                    <span className="font-mono tabular-nums text-[#E2E8F0]">
                      %{Math.round(silenceSensitivity * 100)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={0.9}
                    step={0.05}
                    value={silenceSensitivity}
                    onChange={(e) => setSilenceSensitivity(parseFloat(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleRunSilenceAlign}
                  disabled={isAligning || !silenceText.trim()}
                  className="w-full min-h-[42px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-45 text-[#051014] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isAligning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Dalga Enerjisi Analiz Ediliyor...</span>
                    </>
                  ) : (
                    <>
                      <Waves className="w-4 h-4" />
                      <span>Sessizliği Atlayarak Dağıt (API&apos;siz)</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Method 3: Tap-Sync */}
            {syncTab === 'tap' && (
              <div className="rounded-2xl bg-[#13161C] border border-[#1E222B] p-3.5 space-y-3">
                {!tapArmed ? (
                  <>
                    {tapWordsScope.length === 0 && (
                      <textarea
                        rows={3}
                        value={tapDraftText}
                        onChange={(e) => setTapDraftText(e.target.value)}
                        placeholder="Dokunarak senkronlamak için önce konuşma/şarkı sözlerini buraya yapıştırın..."
                        className="w-full rounded-xl bg-[#08090B] border border-[#252A34] px-3 py-2 text-xs text-[#F2F4F7] placeholder-[#5F6777] focus:outline-none focus:border-[#06B6D4]"
                      />
                    )}
                    <button
                      type="button"
                      onClick={handleStartTapSync}
                      className="w-full min-h-[46px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Hand className="w-4 h-4" />
                      <span>Dokun-Senkronu Başlat</span>
                    </button>
                    <p className="text-[11px] text-[#7C8596] text-center">
                      Ses çalarken her kelime söylendiğinde butona dokunun veya Boşluk tuşuna basın.
                    </p>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-[#08090B] border border-[#06B6D4]/35 px-3 py-3 text-center space-y-1">
                      <div className="text-[11px] text-[#8A92A2] font-mono">
                        Kelime {tapIndex + 1} / {tapWordsScope.length}
                      </div>
                      <div className="flex items-center justify-center gap-2.5 flex-wrap">
                        <span className="text-xs text-[#64748B]">
                          {tapWordsScope[tapIndex - 1]?.word.text || ''}
                        </span>
                        <span className="text-xl sm:text-2xl font-extrabold text-[#FACC15]">
                          {tapWordsScope[tapIndex]?.word.text || '—'}
                        </span>
                        <span className="text-xs text-[#94A3B8]">
                          {tapWordsScope[tapIndex + 1]?.word.text || ''}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleTapStamp}
                      className="w-full min-h-[60px] rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] active:scale-[0.98] text-[#0B0D12] text-base font-extrabold shadow-[0_6px_24px_rgba(250,204,21,0.28)] transition-transform cursor-pointer"
                    >
                      ŞİMDİ SÖYLENDİ (Dokun / Boşluk)
                    </button>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handleUndoTap}
                        disabled={tapUndoStack.length === 0}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[#0D0F13] border border-[#252A34] disabled:opacity-40 text-xs font-semibold text-[#CBD5E1] cursor-pointer"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>Geri Al</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTapArmed(false)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[#0D0F13] border border-[#252A34] text-xs font-semibold text-[#FCA5A5] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Durdur</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {feedback && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium border ${
                  feedback.kind === 'success'
                    ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#6EE7B7]'
                    : 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#FCA5A5]'
                }`}
              >
                {feedback.text}
              </div>
            )}
          </section>
        </div>

        {/* RIGHT / BOTTOM COLUMN: Word List & Global Sync Offset */}
        <section className="flex flex-col bg-[#08090B] lg:min-h-0 lg:overflow-hidden">
          <div className="shrink-0 px-3 sm:px-4 py-3 border-b border-[#1E222B] bg-[#0D0F13] space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#CBD5E1]">
                  Kelime Listesi ({visibleWords.length})
                </h3>
                {subtitles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onSubtitlesChange(sanitizeSubtitleSegments(subtitles));
                      setFeedback({
                        kind: 'success',
                        text: 'Altyazı zaman çakışmaları temizlendi.',
                      });
                    }}
                    title="Çakışan kelime sürelerini otomatik düzelt"
                    className="px-2 py-0.5 rounded-md bg-[#13161C] border border-[#252A34] text-[10px] font-semibold text-[#67E8F9] hover:text-white cursor-pointer"
                  >
                    Senkronu Temizle
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#08090B] border border-[#1E222B]">
                <button
                  type="button"
                  onClick={() => setWordFilter('all')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    wordFilter === 'all' ? 'bg-[#1B1F27] text-white' : 'text-[#8A92A2]'
                  }`}
                >
                  Tümü
                </button>
                <button
                  type="button"
                  disabled={!selectedClip}
                  onClick={() => setWordFilter('selected')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold disabled:opacity-40 cursor-pointer ${
                    wordFilter === 'selected' ? 'bg-[#1B1F27] text-white' : 'text-[#8A92A2]'
                  }`}
                >
                  Seçili Parça
                </button>
              </div>
            </div>

            {/* Global Sync Offset */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#98A0AF]">Genel Senkron Kaydırma</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold tabular-nums text-[#F2F4F7]">
                    {subtitleStyle.offsetSec > 0
                      ? `+${subtitleStyle.offsetSec.toFixed(2)}`
                      : subtitleStyle.offsetSec.toFixed(2)}{' '}
                    sn
                  </span>
                  {Math.abs(subtitleStyle.offsetSec) > 0.01 && (
                    <button
                      type="button"
                      onClick={() => onSubtitleStyleChange({ ...subtitleStyle, offsetSec: 0 })}
                      className="inline-flex items-center gap-1 text-[#22D3EE] hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Sıfırla
                    </button>
                  )}
                </div>
              </div>
              <input
                type="range"
                min={-3}
                max={3}
                step={0.05}
                value={subtitleStyle.offsetSec}
                onChange={(e) =>
                  onSubtitleStyleChange({
                    ...subtitleStyle,
                    offsetSec: parseFloat(e.target.value),
                  })
                }
                className="studio-slider w-full"
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-2">
            {visibleWords.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#2A2F3B] bg-[#0D0F13] p-6 text-center text-xs text-[#8A92A2] leading-relaxed">
                Henüz zamanlanmış kelime yok. Yukarıdan <strong>Groq Whisper</strong>,{' '}
                <strong>Sessizlik Modu</strong> veya <strong>Dokun-Senkron</strong> kullanarak
                kelimeleri oluşturun.
              </div>
            ) : (
              visibleWords.map((item, idx) => {
                const key = `${item.segmentId}:${item.wordIdx}`;
                const isActive = key === activeWordKey;
                const dur = Math.max(0.05, item.word.endSec - item.word.startSec);

                return (
                  <div
                    key={key}
                    className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
                      isActive
                        ? 'bg-[#1A253B] border-[#FACC15]/70 ring-1 ring-[#FACC15]/30'
                        : 'bg-[#13161C] border-[#1E222B]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onSeek(Math.max(0, item.word.startSec + subtitleStyle.offsetSec + 0.02))
                        }
                        title="Bu kelimenin saniyesine git"
                        className={`inline-flex items-center gap-1 min-h-[34px] px-2 rounded-lg text-[11px] font-mono font-semibold shrink-0 cursor-pointer ${
                          isActive
                            ? 'bg-[#FACC15] text-[#0B0D12]'
                            : 'bg-[#08090B] text-[#67E8F9] hover:bg-[#1F2737]'
                        }`}
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>#{idx + 1}</span>
                      </button>

                      <input
                        type="text"
                        value={item.word.text}
                        onChange={(e) =>
                          onSubtitlesChange(
                            updateSingleSubtitleWord(subtitles, item.segmentId, item.wordIdx, {
                              text: e.target.value,
                            })
                          )
                        }
                        aria-label="Kelime metni"
                        className="flex-1 min-w-0 min-h-[34px] rounded-lg bg-[#08090B] border border-[#1E222B] px-2.5 text-xs font-semibold text-[#F2F4F7] focus:outline-none focus:border-[#06B6D4]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <label className="text-[10px] text-[#7C8596]">Baş.</label>
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          value={item.word.startSec}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (Number.isFinite(val)) {
                              onSubtitlesChange(
                                updateSingleSubtitleWord(subtitles, item.segmentId, item.wordIdx, {
                                  startSec: val,
                                })
                              );
                            }
                          }}
                          className="w-[70px] h-8 rounded-lg bg-[#08090B] border border-[#1E222B] px-1.5 text-[11px] font-mono text-[#E2E8F0] tabular-nums text-center focus:outline-none focus:border-[#06B6D4]"
                        />
                        <ChevronRight className="w-3 h-3 text-[#475569]" />
                        <label className="text-[10px] text-[#7C8596]">Bit.</label>
                        <input
                          type="number"
                          step={0.05}
                          min={0.05}
                          value={item.word.endSec}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (Number.isFinite(val)) {
                              onSubtitlesChange(
                                updateSingleSubtitleWord(subtitles, item.segmentId, item.wordIdx, {
                                  endSec: val,
                                })
                              );
                            }
                          }}
                          className="w-[70px] h-8 rounded-lg bg-[#08090B] border border-[#1E222B] px-1.5 text-[11px] font-mono text-[#E2E8F0] tabular-nums text-center focus:outline-none focus:border-[#06B6D4]"
                        />
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onSubtitlesChange(
                              nudgeWordDuration(subtitles, item.segmentId, item.wordIdx, -0.1)
                            )
                          }
                          title="Süreyi kısalt (-0.1s)"
                          className="w-8 h-8 rounded-lg bg-[#08090B] border border-[#1E222B] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-[11px] font-mono tabular-nums text-[#98A0AF] min-w-[40px] text-center">
                          {dur.toFixed(2)}s
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onSubtitlesChange(
                              nudgeWordDuration(subtitles, item.segmentId, item.wordIdx, 0.1)
                            )
                          }
                          title="Süreyi uzat (+0.1s)"
                          className="w-8 h-8 rounded-lg bg-[#08090B] border border-[#1E222B] flex items-center justify-center text-[#CBD5E1] hover:text-white cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Mobile tiny safe-area footer shortcut */}
      <div className="lg:hidden h-0 shrink-0" />
    </div>
  );
}
