import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  ExportFps,
  ExportResolution,
  MediaItem,
  ProjectSettings,
  Scene,
  SceneTiming,
  getResolution,
} from '../types';
import { MediaAssetEntry } from '../scenes/common';
import { getResolvedMediaSlots } from '../scenes/mediaSlots';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { renderFrame, releaseRendererScratchBuffers } from './renderer';
import { isDirectAndroidUri } from './nativeExport';
import { pushDiagnosticLog, updateDiagnosticStep } from '../diagnostics/crashLogger';
import {
  buildCleanAudioTrackSpecs,
  type CleanAudioTrackSpec,
  type CleanExportConfig,
  type CleanExportPluginInterface,
  type CleanExportProgressInfo,
  type CleanExportResult,
} from './cleanExportEngine';

const MEDIA_STAGE_CHUNK_BYTES = 256 * 1024;
const BASE64_STAGE_CHUNK_CHARS = 512 * 1024;
const SINGLE_FILE_MAX_BASE64_CHARS = 1_600_000;
const MEDIA3_MIN_VALID_BYTES = 1024;
const MEDIA3_FETCH_TIMEOUT_MS = 15_000;
const MEDIA3_IDB_TIMEOUT_MS = 12_000;
const MEDIA3_STAGE_IPC_TIMEOUT_MS = 10_000;
const MEDIA3_OPAQUE_JPEG_QUALITY = 0.88;

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} zaman aşımına uğradı (${ms} ms).`));
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function fetchBlobWithTimeout(
  url: string,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<Blob | null> {
  if (typeof fetch !== 'function') return null;
  if (outerSignal?.aborted) {
    throw new Error('Dışa aktarma iptal edildi.');
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const onOuterAbort = () => controller?.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
  const timer = setTimeout(() => controller?.abort(), timeoutMs);
  try {
    const resp = await withTimeout(
      fetch(url, controller ? { signal: controller.signal } : undefined),
      timeoutMs,
      `fetch(${url.slice(0, 64)})`
    );
    if (!resp.ok) return null;
    const blob = await withTimeout(resp.blob(), timeoutMs, 'resp.blob()');
    return blob && blob.size > 0 ? blob : null;
  } catch (err) {
    if (outerSignal?.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

export interface Media3Capabilities {
  supported: boolean;
  engine: string;
  media3Version?: string;
  sdkInt: number;
  model: string;
  totalRamMb: number;
  availableRamMb: number;
  lowMemory: boolean;
}

export type Media3TransitionKind = 'none' | 'fade' | 'irisCircle';

export interface Media3SubtitleWordPayload {
  text: string;
  startMs: number;
  endMs: number;
}

export interface Media3SubtitleCuePayload {
  text: string;
  startMs: number;
  endMs: number;
  color: string;
  activeColor: string;
  boxColor: string;
  fontSize: number;
  positionY: 'bottom' | 'center' | 'top';
  preset: 'shorts_bold' | 'clean_bar' | 'box_highlight' | 'neon_pop';
  words?: Media3SubtitleWordPayload[];
}

export interface Media3SubtitleStylePayload {
  enabled: boolean;
  preset: 'shorts_bold' | 'clean_bar' | 'box_highlight' | 'neon_pop';
  textColor: string;
  activeColor: string;
  boxColor: string;
  fontSize: number;
  positionY: 'bottom' | 'center' | 'top';
  wordsPerLine: number;
  offsetSec: number;
}

export interface Media3SceneTextPayload {
  title: string;
  subtitle: string;
  kicker?: string;
}

export interface Media3SceneManifestPayload {
  sceneId: string;
  templateId: number;
  startMs: number;
  endMs: number;
  transition: Media3TransitionKind;
  transitionDurationMs: number;
  bgColor: string;
  accentColor: string;
  textColor: string;
  mutedColor: string;
  drawTextOverlay: boolean;
  text: Media3SceneTextPayload;
  subtitleStyle?: Media3SubtitleStylePayload;
  subtitles: Media3SubtitleCuePayload[];
}

export interface Media3VideoScenePayload {
  id: string;
  kind: 'video' | 'image';
  uri: string;
  durationMs: number;
  trimStartMs?: number;
  trimEndMs?: number;
  hasAudio?: boolean;
  muteVideoAudio?: boolean;
  overlayPngPath?: string;
  overlayStartMs?: number;
  overlayEndMs?: number;
  manifest?: Media3SceneManifestPayload;
}

export interface Media3AudioTrackPayload {
  id: string;
  uri: string;
  timelineStartMs: number;
  sourceStartMs: number;
  durationMs: number;
  gain: number;
  loop: boolean;
}

export interface Media3ProgressEvent {
  sessionId: string;
  progress: number;
  elapsedMs: number;
  etaMs: number;
  state: number;
}

export interface Media3ExportResultPayload {
  engine: string;
  nativeUri: string | null;
  previewUri: string | null;
  savedLocation: string;
  savedToGallery: boolean;
  fileName: string;
  fileSizeBytes: number;
  durationSec: number;
  outputWidth: number;
  outputHeight: number;
  actualFps: number;
  videoEncoderName: string;
  audioIncluded: boolean;
  elapsedRealMs: number;
  effectiveSpeedX: number;
}

export interface Media3ExportPluginInterface {
  getCapabilities(): Promise<Media3Capabilities>;
  openMediaStage(options: {
    sessionId: string;
    mediaId: string;
    extension: string;
  }): Promise<{ mediaId: string; path: string }>;
  writeMediaChunk(options: {
    sessionId: string;
    mediaId: string;
    data: string;
  }): Promise<{ bytesWritten: number }>;
  finishMediaStage(options: {
    sessionId: string;
    mediaId: string;
  }): Promise<{ mediaId: string; path: string; uri: string; sizeBytes: number }>;
  writeSingleMediaFile?(options: {
    sessionId: string;
    mediaId: string;
    extension: string;
    data: string;
  }): Promise<{ mediaId: string; path: string; uri: string; sizeBytes: number }>;
  exportWithMedia3(options: {
    sessionId: string;
    width: number;
    height: number;
    fps: number;
    bitrate: number;
    totalDurationMs: number;
    fileName: string;
    saveToGallery: boolean;
    keepPreviewCopy: boolean;
    videoItems: Media3VideoScenePayload[];
    audioTracks: Media3AudioTrackPayload[];
    subtitleStyle?: Media3SubtitleStylePayload;
    subtitles?: Media3SubtitleCuePayload[];
    animationManifest?: Media3SceneManifestPayload[];
  }): Promise<Media3ExportResultPayload>;
  cancelMedia3Export(options?: { sessionId?: string }): Promise<{ cancelled: boolean }>;
  addListener?(
    eventName: 'media3Progress',
    listenerFunc: (event: Media3ProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const Media3ExportNative = registerPlugin<Media3ExportPluginInterface>('Media3Export');

export interface PlannedMedia3Scene {
  scene: Scene;
  startSec: number;
  endSec: number;
  durationMs: number;
  kind: 'video' | 'image';
  mediaId?: string;
  trimStartMs: number;
  trimEndMs: number;
  needsOverlay: boolean;
}

export interface Media3ExportPlan {
  width: number;
  height: number;
  fps: ExportFps;
  bitrate: number;
  scenes: PlannedMedia3Scene[];
  audioSpecs: CleanAudioTrackSpec[];
}

export function isMedia3NativeAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function computeMedia3Bitrate(width: number, height: number, fps: ExportFps): number {
  const pixels = Math.max(1, width) * Math.max(1, height);
  const base =
    pixels >= 1920 * 1080
      ? 8_000_000
      : pixels >= 1280 * 720
        ? 4_500_000
        : 2_500_000;
  if (fps >= 50) return Math.round(base * 1.4);
  if (fps >= 30) return Math.round(base * 1.15);
  return base;
}

function sceneHasVisibleTextOverlay(
  scene: Scene,
  startSec: number,
  endSec: number,
  subtitles?: SubtitleSegment[]
): boolean {
  if ((scene.title && scene.title.trim()) || (scene.subtitle && scene.subtitle.trim())) {
    return true;
  }
  if (subtitles && subtitles.length > 0) {
    return subtitles.some((sub) => sub.endSec > startSec + 0.05 && sub.startSec < endSec - 0.05);
  }
  return false;
}

export function normalizeMedia3Transition(raw?: string): Media3TransitionKind {
  if (!raw || raw === 'none') return 'none';
  if (
    raw === 'irisCircle' ||
    raw === 'diamondReveal' ||
    raw === 'clockSweep' ||
    raw === 'wedgeWipe'
  ) {
    return 'irisCircle';
  }
  return 'fade';
}

function buildSubtitleStylePayload(style?: SubtitleStyle): Media3SubtitleStylePayload | undefined {
  if (!style) return undefined;
  return {
    enabled: Boolean(style.enabled),
    preset: style.preset || 'shorts_bold',
    textColor: style.textColor || '#FFFFFF',
    activeColor: style.activeColor || '#FACC15',
    boxColor: style.boxColor || '#0F172A',
    fontSize: Math.max(24, Math.min(110, Math.round(style.fontSize || 54))),
    positionY: style.positionY || 'bottom',
    wordsPerLine: Math.max(2, Math.min(7, Math.round(style.wordsPerLine || 4))),
    offsetSec: Number.isFinite(style.offsetSec) ? style.offsetSec : 0,
  };
}

function resolveSegmentWords(seg: SubtitleSegment): Array<{ text: string; startSec: number; endSec: number }> {
  const validWords = (seg.words ?? []).filter(
    (w) => typeof w?.text === 'string' && w.text.trim().length > 0
  );
  if (validWords.length > 0) {
    return validWords;
  }
  const rawText = ((seg as SubtitleSegment & { text?: string }).text ?? '').trim();
  if (!rawText) return [];
  const tokens = rawText.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const segStart = Number.isFinite(seg.startSec) ? seg.startSec : 0;
  const segEnd = Math.max(segStart + 0.1, Number.isFinite(seg.endSec) ? seg.endSec : segStart + 1);
  const wordDur = (segEnd - segStart) / tokens.length;
  return tokens.map((token, idx) => ({
    text: token,
    startSec: segStart + idx * wordDur,
    endSec: segStart + (idx + 1) * wordDur,
  }));
}

/**
 * Slices subtitle segments intersecting a scene into paginated, scene-local cues
 * so native Media3 CanvasOverlay renders smooth moving word-by-word captions on GPU
 * without any per-frame PNG bridge overhead.
 */
export function buildSceneSubtitleCues(
  sceneStartSec: number,
  sceneEndSec: number,
  subtitles?: SubtitleSegment[],
  subtitleStyle?: SubtitleStyle
): Media3SubtitleCuePayload[] {
  if (!subtitleStyle?.enabled || !subtitles || subtitles.length === 0) return [];
  const sceneDurMs = Math.max(100, Math.round((sceneEndSec - sceneStartSec) * 1000));
  const offsetSec = Number.isFinite(subtitleStyle.offsetSec) ? subtitleStyle.offsetSec : 0;
  const wordsPerLine = Math.max(2, Math.min(7, Math.round(subtitleStyle.wordsPerLine || 4)));
  const cues: Media3SubtitleCuePayload[] = [];

  for (const seg of subtitles) {
    const segWords = resolveSegmentWords(seg);
    if (segWords.length === 0) continue;
    const segStart = seg.startSec + offsetSec;
    const segEnd = seg.endSec + offsetSec;
    if (segEnd <= sceneStartSec + 0.02 || segStart >= sceneEndSec - 0.02) continue;

    for (let i = 0; i < segWords.length; i += wordsPerLine) {
      const pageWords = segWords.slice(i, i + wordsPerLine);
      if (pageWords.length === 0) continue;
      const pageStartSec = pageWords[0].startSec + offsetSec;
      const pageEndSec = pageWords[pageWords.length - 1].endSec + offsetSec;
      if (pageEndSec <= sceneStartSec + 0.02 || pageStartSec >= sceneEndSec - 0.02) continue;

      const startMs = Math.max(0, Math.round((pageStartSec - sceneStartSec) * 1000));
      const endMs = Math.min(sceneDurMs, Math.round((pageEndSec - sceneStartSec) * 1000));
      if (endMs <= startMs + 20) continue;

      const wordsPayload: Media3SubtitleWordPayload[] = pageWords
        .map((w) => {
          const wStart = Math.max(startMs, Math.round((w.startSec + offsetSec - sceneStartSec) * 1000));
          const wEnd = Math.min(endMs, Math.max(wStart + 20, Math.round((w.endSec + offsetSec - sceneStartSec) * 1000)));
          return { text: w.text, startMs: wStart, endMs: wEnd };
        })
        .filter((w) => w.text.trim().length > 0);

      if (wordsPayload.length === 0) continue;
      cues.push({
        text: wordsPayload.map((w) => w.text).join(' '),
        startMs,
        endMs,
        color: subtitleStyle.textColor || '#FFFFFF',
        activeColor: subtitleStyle.activeColor || '#FACC15',
        boxColor: subtitleStyle.boxColor || '#0F172A',
        fontSize: Math.max(24, Math.min(110, Math.round(subtitleStyle.fontSize || 54))),
        positionY: subtitleStyle.positionY || 'bottom',
        preset: subtitleStyle.preset || 'shorts_bold',
        words: wordsPayload,
      });
    }
  }

  return cues;
}

/**
 * Converts timeline subtitle segments into a single global cue array (in ms)
 * so native Media3 renders subtitles on a single Composition-level GPU overlay
 * with zero scene-boundary slicing, drops, or preroll offset drift.
 */
export function buildGlobalSubtitles(
  subtitles?: SubtitleSegment[],
  subtitleStyle?: SubtitleStyle,
  totalDurationSec?: number
): Media3SubtitleCuePayload[] {
  if (!subtitleStyle?.enabled || !subtitles || subtitles.length === 0) return [];
  const offsetSec = Number.isFinite(subtitleStyle.offsetSec) ? subtitleStyle.offsetSec : 0;
  const wordsPerLine = Math.max(2, Math.min(7, Math.round(subtitleStyle.wordsPerLine || 4)));
  const maxDurationMs =
    typeof totalDurationSec === 'number' && Number.isFinite(totalDurationSec) && totalDurationSec > 0
      ? Math.round(totalDurationSec * 1000)
      : Number.POSITIVE_INFINITY;
  const cues: Media3SubtitleCuePayload[] = [];

  for (const seg of subtitles) {
    const segWords = resolveSegmentWords(seg);
    if (segWords.length === 0) continue;

    for (let i = 0; i < segWords.length; i += wordsPerLine) {
      const pageWords = segWords.slice(i, i + wordsPerLine);
      if (pageWords.length === 0) continue;
      const pageStartMs = Math.round((pageWords[0].startSec + offsetSec) * 1000);
      const pageEndMs = Math.round((pageWords[pageWords.length - 1].endSec + offsetSec) * 1000);
      if (pageEndMs <= 0 || pageStartMs >= maxDurationMs) continue;

      const startMs = Math.max(0, pageStartMs);
      const endMs = Math.min(maxDurationMs, pageEndMs);
      if (endMs <= startMs + 20) continue;

      const wordsPayload: Media3SubtitleWordPayload[] = pageWords
        .map((w) => {
          const wStart = Math.max(startMs, Math.round((w.startSec + offsetSec) * 1000));
          const wEnd = Math.min(
            endMs,
            Math.max(wStart + 20, Math.round((w.endSec + offsetSec) * 1000))
          );
          return { text: w.text, startMs: wStart, endMs: wEnd };
        })
        .filter((w) => w.text.trim().length > 0);

      if (wordsPayload.length === 0) continue;
      cues.push({
        text: wordsPayload.map((w) => w.text).join(' '),
        startMs,
        endMs,
        color: subtitleStyle.textColor || '#FFFFFF',
        activeColor: subtitleStyle.activeColor || '#FACC15',
        boxColor: subtitleStyle.boxColor || '#0F172A',
        fontSize: Math.max(24, Math.min(110, Math.round(subtitleStyle.fontSize || 54))),
        positionY: subtitleStyle.positionY || 'bottom',
        preset: subtitleStyle.preset || 'shorts_bold',
        words: wordsPayload,
      });
    }
  }

  cues.sort((a, b) => a.startMs - b.startMs);
  return cues;
}

export function isAnimatedTemplateScene(scenePlan: PlannedMedia3Scene): boolean {
  if (scenePlan.kind !== 'image') return false;
  const sc = scenePlan.scene;
  if (sc.type !== 'media') return true;
  const assignedSlots = getResolvedMediaSlots(sc).filter((s) => Boolean(s.mediaId));
  return (
    assignedSlots.length !== 1 ||
    sc.layout !== 'fullscreen' ||
    Boolean(sc.showCaption && ((sc.title || '').trim() || (sc.subtitle || '').trim()))
  );
}

export interface TemplatePreRenderProfile {
  width: number;
  height: number;
  fps: number;
}

export function resolveTemplatePreRenderProfile(args: {
  targetWidth: number;
  targetHeight: number;
  targetFps: number;
  lowMemory: boolean;
}): TemplatePreRenderProfile {
  const isPortrait = args.targetHeight > args.targetWidth;
  const baseLong = args.lowMemory ? 960 : 1280;
  const baseShort = args.lowMemory ? 540 : 720;
  const maxPreW = isPortrait ? baseShort : baseLong;
  const maxPreH = isPortrait ? baseLong : baseShort;
  const width = Math.max(320, Math.min(args.targetWidth, maxPreW) & ~1);
  const height = Math.max(320, Math.min(args.targetHeight, maxPreH) & ~1);
  const fps = Math.max(15, Math.min(args.targetFps || 20, args.lowMemory ? 15 : 20));
  return { width, height, fps };
}

export interface TemplateFrameBatch {
  frameIndex: number;
  repeatCount: number;
  localTimeSec: number;
  isHoldBatch: boolean;
}

/**
 * Splits an animated template scene into:
 * - Frame-by-frame Enter animation (first ~1.0–1.2s)
 * - Single batched Hold frame using CleanExport `repeatCount`
 * - Frame-by-frame Exit animation (last ~0.6s)
 */
export function buildTemplateFrameSchedule(
  durationSec: number,
  fps: number
): TemplateFrameBatch[] {
  const safeDur = Math.max(0.2, durationSec);
  const safeFps = Math.max(15, Math.min(60, Math.round(fps || 20)));
  const totalFrames = Math.max(2, Math.round(safeDur * safeFps));

  const enterDurSec = Math.min(1.15, safeDur * 0.35);
  const exitDurSec = Math.min(0.6, safeDur * 0.2);
  const enterFrames = Math.max(1, Math.round(enterDurSec * safeFps));
  const exitFrames = Math.max(1, Math.round(exitDurSec * safeFps));
  const holdFrames = totalFrames - enterFrames - exitFrames;

  const batches: TemplateFrameBatch[] = [];
  if (holdFrames <= 2) {
    for (let f = 0; f < totalFrames; f++) {
      batches.push({
        frameIndex: f,
        repeatCount: 1,
        localTimeSec: Math.min(safeDur, (f + 0.5) / safeFps),
        isHoldBatch: false,
      });
    }
    return batches;
  }

  for (let f = 0; f < enterFrames; f++) {
    batches.push({
      frameIndex: f,
      repeatCount: 1,
      localTimeSec: Math.min(safeDur, (f + 0.5) / safeFps),
      isHoldBatch: false,
    });
  }

  const holdSampleFrame = enterFrames + Math.floor(holdFrames * 0.5);
  batches.push({
    frameIndex: enterFrames,
    repeatCount: holdFrames,
    localTimeSec: Math.min(safeDur, (holdSampleFrame + 0.5) / safeFps),
    isHoldBatch: true,
  });

  const exitStartFrame = enterFrames + holdFrames;
  for (let f = exitStartFrame; f < totalFrames; f++) {
    batches.push({
      frameIndex: f,
      repeatCount: 1,
      localTimeSec: Math.min(safeDur, (f + 0.5) / safeFps),
      isHoldBatch: false,
    });
  }

  return batches;
}

export function buildSceneAnimationManifest(
  scenePlan: PlannedMedia3Scene,
  settings: ProjectSettings,
  sceneIndex: number,
  subtitles?: SubtitleSegment[],
  subtitleStyle?: SubtitleStyle,
  useGlobalSubtitles = false
): Media3SceneManifestPayload {
  const sc = scenePlan.scene;
  const startMs = Math.max(0, Math.round(scenePlan.startSec * 1000));
  const endMs = startMs + scenePlan.durationMs;
  const transition: Media3TransitionKind =
    sceneIndex === 0 ? 'none' : normalizeMedia3Transition(sc.transition);
  const rawTransMs = Math.round((sc.transitionDuration || 0.65) * 1000);
  const maxAllowedTransMs = Math.min(900, Math.round(scenePlan.durationMs * 0.48));
  const minFloorTransMs = Math.min(550, Math.round(scenePlan.durationMs * 0.5));
  const transitionDurationMs =
    transition === 'none'
      ? 0
      : Math.max(minFloorTransMs, Math.min(maxAllowedTransMs, Math.max(650, rawTransMs)));
  const titleText = (sc.title || '').trim();
  const subtitleText = (sc.subtitle || '').trim();
  const kickerText = 'kicker' in sc && typeof sc.kicker === 'string' ? sc.kicker.trim() : '';
  const palette = settings.palette;
  // Draw native GPU text overlay ONLY on raw video clips.
  // Template scenes (title/media/cta/cards/list/stat) bake their own complete typography,
  // shapes and layout into JPEGs and receive continuous GPU Ken Burns + global subtitles + transitions.
  const canOverlaySceneText = scenePlan.kind === 'video';
  const drawTextOverlay =
    canOverlaySceneText && (titleText.length > 0 || subtitleText.length > 0);

  return {
    sceneId: sc.id || `scene_${sceneIndex}`,
    templateId: typeof sc.templateId === 'number' ? sc.templateId : 1,
    startMs,
    endMs,
    transition,
    transitionDurationMs,
    bgColor: palette?.background || '#08090B',
    accentColor: palette?.accent || '#06B6D4',
    textColor: palette?.text || '#F2F4F7',
    mutedColor: palette?.muted || '#8A92A2',
    drawTextOverlay,
    text: {
      title: titleText,
      subtitle: subtitleText,
      ...(kickerText ? { kicker: kickerText } : {}),
    },
    subtitleStyle: buildSubtitleStylePayload(subtitleStyle),
    subtitles: useGlobalSubtitles
      ? []
      : buildSceneSubtitleCues(scenePlan.startSec, scenePlan.endSec, subtitles, subtitleStyle),
  };
}

/**
 * Pure, unit-testable planner converting Wero Studio scene timings into a
 * Media3 Transformer sequence plan (video clips with trims + single-frame image scenes + audio tracks).
 */
export function buildMedia3ExportPlan(args: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  width: number;
  height: number;
  fps: ExportFps;
  totalDuration: number;
  mediaItems?: MediaItem[];
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
}): Media3ExportPlan {
  const safeW = Math.max(2, args.width & ~1);
  const safeH = Math.max(2, args.height & ~1);
  const mediaById = new Map<string, MediaItem>();
  for (const item of args.mediaItems ?? []) {
    if (item?.id) mediaById.set(item.id, item);
  }

  const scenes: PlannedMedia3Scene[] = args.timings.map((timing) => {
    const startSec = Math.max(0, timing.start);
    const endSec = Math.max(startSec + 0.1, timing.end);
    const durationMs = Math.max(100, Math.round((endSec - startSec) * 1000));
    const scene = timing.scene;

    let videoMediaId: string | undefined;
    let trimStartMs = 0;

    if (scene.type === 'media') {
      const slots = getResolvedMediaSlots(scene);
      const assignedSlots = slots.filter((s) => Boolean(s.mediaId));
      // Only treat single-slot video scenes as direct zero-copy hardware video clips.
      // Multi-slot collages render cleanly as composited static scenes (or fallback to CleanExport).
      if (assignedSlots.length === 1 && assignedSlots[0].mediaId) {
        const candidate = mediaById.get(assignedSlots[0].mediaId);
        if (candidate?.kind === 'video') {
          videoMediaId = candidate.id;
          trimStartMs = Math.max(0, Math.round((scene.mediaStartOffset ?? 0) * 1000));
        }
      }
    }

    const needsOverlay =
      Boolean(videoMediaId) && sceneHasVisibleTextOverlay(scene, startSec, endSec, args.subtitles);

    return {
      scene,
      startSec,
      endSec,
      durationMs,
      kind: videoMediaId ? 'video' : 'image',
      mediaId: videoMediaId,
      trimStartMs,
      trimEndMs: trimStartMs + durationMs,
      needsOverlay,
    };
  });

  const audioSpecs = buildCleanAudioTrackSpecs({
    timings: args.timings,
    settings: args.settings,
    totalDuration: args.totalDuration,
    mediaItems: args.mediaItems,
    speechClips: args.speechClips,
  });

  return {
    width: safeW,
    height: safeH,
    fps: args.fps,
    bitrate: computeMedia3Bitrate(safeW, safeH, args.fps),
    scenes,
    audioSpecs,
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function guessExtensionFromUrl(url: string, fallback: string): string {
  const clean = url.split('?')[0].split('#')[0];
  const m = /\.([a-zA-Z0-9]{2,5})$/.exec(clean);
  if (m) return m[1].toLowerCase();
  return fallback;
}

async function stageBlobToMedia3(args: {
  plugin: Media3ExportPluginInterface;
  sessionId: string;
  mediaId: string;
  blob: Blob;
  extension: string;
  signal?: AbortSignal;
}): Promise<{ path: string; uri: string }> {
  await withTimeout(
    args.plugin.openMediaStage({
      sessionId: args.sessionId,
      mediaId: args.mediaId,
      extension: args.extension,
    }),
    MEDIA3_STAGE_IPC_TIMEOUT_MS,
    `openMediaStage(${args.mediaId})`
  );
  const total = args.blob.size;
  for (let offset = 0; offset < total; offset += MEDIA_STAGE_CHUNK_BYTES) {
    if (args.signal?.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }
    const slice = args.blob.slice(offset, Math.min(total, offset + MEDIA_STAGE_CHUNK_BYTES));
    const buf = new Uint8Array(await withTimeout(slice.arrayBuffer(), MEDIA3_STAGE_IPC_TIMEOUT_MS, `arrayBuffer(${args.mediaId})`));
    await withTimeout(
      args.plugin.writeMediaChunk({
        sessionId: args.sessionId,
        mediaId: args.mediaId,
        data: uint8ToBase64(buf),
      }),
      MEDIA3_STAGE_IPC_TIMEOUT_MS,
      `writeMediaChunk(${args.mediaId})`
    );
  }
  const done = await withTimeout(
    args.plugin.finishMediaStage({
      sessionId: args.sessionId,
      mediaId: args.mediaId,
    }),
    MEDIA3_STAGE_IPC_TIMEOUT_MS,
    `finishMediaStage(${args.mediaId})`
  );
  return { path: done.path, uri: done.uri };
}

async function stageBase64DataToMedia3(args: {
  plugin: Media3ExportPluginInterface;
  sessionId: string;
  mediaId: string;
  extension: 'jpg' | 'png';
  dataUrlOrBase64: string;
  signal?: AbortSignal;
}): Promise<{ path: string; uri: string }> {
  if (args.signal?.aborted) {
    throw new Error('Dışa aktarma iptal edildi.');
  }
  const raw = stripDataUrlPrefix(args.dataUrlOrBase64);
  if (typeof args.plugin.writeSingleMediaFile === 'function' && raw.length <= SINGLE_FILE_MAX_BASE64_CHARS) {
    const done = await withTimeout(
      args.plugin.writeSingleMediaFile({
        sessionId: args.sessionId,
        mediaId: args.mediaId,
        extension: args.extension,
        data: raw,
      }),
      MEDIA3_STAGE_IPC_TIMEOUT_MS,
      `writeSingleMediaFile(${args.mediaId})`
    );
    return { path: done.path, uri: done.uri };
  }
  await withTimeout(
    args.plugin.openMediaStage({
      sessionId: args.sessionId,
      mediaId: args.mediaId,
      extension: args.extension,
    }),
    MEDIA3_STAGE_IPC_TIMEOUT_MS,
    `openMediaStage(${args.mediaId})`
  );
  for (let offset = 0; offset < raw.length; offset += BASE64_STAGE_CHUNK_CHARS) {
    if (args.signal?.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }
    await withTimeout(
      args.plugin.writeMediaChunk({
        sessionId: args.sessionId,
        mediaId: args.mediaId,
        data: raw.slice(offset, Math.min(raw.length, offset + BASE64_STAGE_CHUNK_CHARS)),
      }),
      MEDIA3_STAGE_IPC_TIMEOUT_MS,
      `writeMediaChunk(${args.mediaId})`
    );
  }
  const done = await withTimeout(
    args.plugin.finishMediaStage({
      sessionId: args.sessionId,
      mediaId: args.mediaId,
    }),
    MEDIA3_STAGE_IPC_TIMEOUT_MS,
    `finishMediaStage(${args.mediaId})`
  );
  return { path: done.path, uri: done.uri };
}

function formatEtaLabel(progress: number, elapsedMs: number, etaMs: number): string {
  const parts = [`GPU hızında işleniyor (%${progress})`];
  if (elapsedMs >= 1000) {
    parts.push(`${Math.round(elapsedMs / 1000)} sn`);
  }
  if (etaMs >= 1000) {
    parts.push(`kalan ~${Math.max(1, Math.round(etaMs / 1000))} sn`);
  }
  return parts.join(' · ');
}

export interface Media3ExportAttemptOutcome {
  ok: boolean;
  result?: CleanExportResult;
  cancelled?: boolean;
  reason?: string;
}

export type HybridCleanPreRenderPlugin = Pick<
  CleanExportPluginInterface,
  'startSession' | 'pushFrame' | 'finishSession' | 'cancelSession'
> &
  Partial<Pick<CleanExportPluginInterface, 'getCapabilities'>>;

/**
 * Attempts zero-copy GPU export via AndroidX Media3 Transformer.
 * Never throws for recoverable engine/device failures; returns { ok: false, reason }
 * so runCleanExport can log and automatically fall back to CleanExport.
 */
export async function tryRunMedia3Export(args: {
  pluginOverride?: Media3ExportPluginInterface;
  cleanPluginOverride?: HybridCleanPreRenderPlugin;
  config: CleanExportConfig;
  timings: SceneTiming[];
  totalDuration: number;
  baseFileName: string;
  activeMediaMap: Map<string, MediaAssetEntry>;
  mediaItems?: MediaItem[];
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  hasAnyAudio: boolean;
  mediaGateWarning: string | null;
  signal?: AbortSignal;
  loadMediaBlobById?: (
    mediaId: string
  ) => Promise<{ blob: Blob; mimeType?: string; kind?: 'image' | 'video' | 'audio' } | null>;
  onProgress?: (info: CleanExportProgressInfo) => void;
  renderStaticScenePng?: (scenePlan: PlannedMedia3Scene, width: number, height: number) => string;
  renderTemplateFrameToJpegBase64?: (
    scenePlan: PlannedMedia3Scene,
    localTimeSec: number,
    width: number,
    height: number
  ) => string;
}): Promise<Media3ExportAttemptOutcome> {
  const plugin = args.pluginOverride ?? Media3ExportNative;
  const sessionId = `m3_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const safeDuration = Math.max(0.2, args.totalDuration);
  const totalDurationMs = Math.round(safeDuration * 1000);

  let listenerHandle: PluginListenerHandle | null = null;
  let tempCanvas: HTMLCanvasElement | null = null;
  let tempOverlayCanvas: HTMLCanvasElement | null = null;

  const abortHandler = () => {
    plugin.cancelMedia3Export({ sessionId }).catch(() => {});
  };

  try {
    if (args.signal?.aborted) {
      return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
    }

    const caps = await plugin.getCapabilities();
    if (!caps?.supported) {
      return { ok: false, reason: 'Cihazda Media3 Transformer desteklenmiyor.' };
    }

    const plan = buildMedia3ExportPlan({
      timings: args.timings,
      settings: args.config.effectiveSettings,
      width: args.config.width,
      height: args.config.height,
      fps: args.config.requestedFps,
      totalDuration: safeDuration,
      mediaItems: args.mediaItems,
      speechClips: args.speechClips,
      subtitles: args.subtitles,
    });

    if (plan.scenes.length === 0) {
      return { ok: false, reason: 'Media3 için geçerli sahne bulunamadı.' };
    }

    const mediaById = new Map<string, MediaItem>();
    for (const item of args.mediaItems ?? []) {
      if (item?.id) mediaById.set(item.id, item);
    }

    const logicalDims = getResolution(args.config.effectiveSettings.format);
    const scaleX = plan.width / Math.max(1, logicalDims.width);
    const scaleY = plan.height / Math.max(1, logicalDims.height);
    const emptyFreq = new Uint8Array(32);

    let tempCtx: CanvasRenderingContext2D | null = null;
    let tempOverlayCtx: CanvasRenderingContext2D | null = null;

    const ensureCanvasCtx = (alpha: boolean): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null => {
      if (typeof document === 'undefined') return null;
      if (alpha) {
        if (!tempOverlayCanvas) {
          tempOverlayCanvas = document.createElement('canvas');
        }
        if (tempOverlayCanvas.width !== plan.width) tempOverlayCanvas.width = plan.width;
        if (tempOverlayCanvas.height !== plan.height) tempOverlayCanvas.height = plan.height;
        if (!tempOverlayCtx) {
          tempOverlayCtx = tempOverlayCanvas.getContext('2d', { alpha: true });
        }
        return tempOverlayCtx ? { canvas: tempOverlayCanvas, ctx: tempOverlayCtx } : null;
      }
      if (!tempCanvas) {
        tempCanvas = document.createElement('canvas');
      }
      if (tempCanvas.width !== plan.width) tempCanvas.width = plan.width;
      if (tempCanvas.height !== plan.height) tempCanvas.height = plan.height;
      if (!tempCtx) {
        tempCtx = tempCanvas.getContext('2d', { alpha: false });
      }
      return tempCtx ? { canvas: tempCanvas, ctx: tempCtx } : null;
    };

    const renderSceneDataUrlOnce = (
      scenePlan: PlannedMedia3Scene,
      transparentBg: boolean,
      suppressSceneText = false
    ): { dataUrl: string; ext: 'jpg' | 'png' } => {
      if (args.renderStaticScenePng) {
        const custom = args.renderStaticScenePng(scenePlan, plan.width, plan.height);
        const isJpeg = custom.startsWith('data:image/jpeg');
        return { dataUrl: custom, ext: isJpeg ? 'jpg' : 'png' };
      }
      const target = ensureCanvasCtx(transparentBg);
      if (!target) {
        throw new Error('Canvas 2D bağlamı oluşturulamadı.');
      }
      const { canvas: activeCanvas, ctx } = target;
      if (transparentBg) {
        ctx.clearRect(0, 0, plan.width, plan.height);
      }
      const sceneDur = Math.max(0.1, scenePlan.endSec - scenePlan.startSec);
      const midTime = scenePlan.startSec + sceneDur * 0.5;
      ctx.save();
      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
      renderFrame({
        ctx,
        timings: args.timings,
        settings: args.config.effectiveSettings,
        time: midTime,
        mediaMap: args.activeMediaMap,
        frequencyData: emptyFreq,
        hasAudioSource: args.hasAnyAudio,
        isPlaying: true,
        // Subtitles animate dynamically on native Media3 GPU CanvasOverlay instead of baking statically into JPEGs
        subtitles: undefined,
        subtitleStyle: undefined,
        isExport: true,
        punchOutVideoSlot: transparentBg,
        suppressSceneText,
      });
      ctx.restore();
      if (transparentBg) {
        return { dataUrl: activeCanvas.toDataURL('image/png'), ext: 'png' };
      }
      return {
        dataUrl: activeCanvas.toDataURL('image/jpeg', MEDIA3_OPAQUE_JPEG_QUALITY),
        ext: 'jpg',
      };
    };

    const stagedVideoUriCache = new Map<string, string>();
    const failedVideoIds = new Set<string>();
    const resolveVideoUri = async (mediaId: string): Promise<string | null> => {
      const cached = stagedVideoUriCache.get(mediaId);
      if (cached) return cached;
      if (failedVideoIds.has(mediaId)) return null;
      const item = mediaById.get(mediaId);
      const directUrl = item?.url?.trim() || '';
      if (directUrl && isDirectAndroidUri(directUrl)) {
        stagedVideoUriCache.set(mediaId, directUrl);
        return directUrl;
      }
      let blob: Blob | null = null;
      if (directUrl) {
        try {
          blob = await fetchBlobWithTimeout(directUrl, MEDIA3_FETCH_TIMEOUT_MS, args.signal);
        } catch (err) {
          if (args.signal?.aborted) throw err;
          pushDiagnosticLog(
            'WARN',
            'Media3Export',
            `Video fetch atlandı (${mediaId}): ${err instanceof Error ? err.message : String(err)}`
          );
          blob = null;
        }
      }
      if (!blob && args.loadMediaBlobById) {
        try {
          const stored = await withTimeout(
            args.loadMediaBlobById(mediaId),
            MEDIA3_IDB_TIMEOUT_MS,
            `loadMediaBlobById(${mediaId})`
          );
          if (stored?.blob && stored.blob.size > 0) blob = stored.blob;
        } catch (err) {
          pushDiagnosticLog(
            'WARN',
            'Media3Export',
            `IndexedDB video okuma atlandı (${mediaId}): ${err instanceof Error ? err.message : String(err)}`
          );
          blob = null;
        }
      }
      if (!blob || blob.size === 0) {
        failedVideoIds.add(mediaId);
        return null;
      }
      try {
        const ext = guessExtensionFromUrl(directUrl || item?.name || '', 'mp4');
        const staged = await stageBlobToMedia3({
          plugin,
          sessionId,
          mediaId: `vid_${mediaId}`,
          blob,
          extension: ext,
          signal: args.signal,
        });
        stagedVideoUriCache.set(mediaId, staged.uri);
        return staged.uri;
      } catch (err) {
        if (args.signal?.aborted) throw err;
        failedVideoIds.add(mediaId);
        pushDiagnosticLog(
          'WARN',
          'Media3Export',
          `Video staging başarısız (${mediaId}), sade kart kullanılacak: ${err instanceof Error ? err.message : String(err)}`
        );
        return null;
      }
    };

    let hasHardwareCleanPreRender = false;
    let preRenderLowMemory = Boolean(caps.lowMemory || (caps.totalRamMb > 0 && caps.totalRamMb <= 2560));
    const cleanPlugin = args.cleanPluginOverride;
    const hasAnimatedTemplates = plan.scenes.some((sc) => isAnimatedTemplateScene(sc));
    const canRenderFramesLocally =
      !args.renderStaticScenePng &&
      (typeof document !== 'undefined' || typeof args.renderTemplateFrameToJpegBase64 === 'function');

    if (cleanPlugin && typeof cleanPlugin.getCapabilities === 'function' && hasAnimatedTemplates && canRenderFramesLocally) {
      try {
        const cleanCaps = await withTimeout(
          cleanPlugin.getCapabilities(),
          4000,
          'CleanExport.getCapabilities'
        );
        hasHardwareCleanPreRender = Boolean(cleanCaps?.hasHardwareH264);
        if (cleanCaps?.lowMemory || (cleanCaps?.totalRamMb > 0 && cleanCaps.totalRamMb <= 2560)) {
          preRenderLowMemory = true;
        }
      } catch {
        hasHardwareCleanPreRender = false;
      }
    }

    const templateProfile = resolveTemplatePreRenderProfile({
      targetWidth: plan.width,
      targetHeight: plan.height,
      targetFps: plan.fps,
      lowMemory: preRenderLowMemory,
    });
    const prepStageMaxPct = hasHardwareCleanPreRender ? 36 : 18;

    const preRenderAnimatedTemplateScene = async (
      scenePlan: PlannedMedia3Scene,
      sceneIndex: number
    ): Promise<{ uri: string; durationMs: number } | null> => {
      if (!cleanPlugin) return null;
      const sceneDurSec = Math.max(0.2, scenePlan.durationMs / 1000);
      const estFrames = Math.max(2, Math.round(sceneDurSec * templateProfile.fps));
      let preSessionId = '';
      let finishedSession = false;

      const isolatedScene: Scene = {
        ...scenePlan.scene,
        transition: 'none',
        transitionDuration: 0,
      };
      const isolatedTimings: SceneTiming[] = [
        {
          index: 0,
          start: 0,
          end: sceneDurSec,
          scene: isolatedScene,
        },
      ];

      try {
        const started = await cleanPlugin.startSession({
          width: templateProfile.width,
          height: templateProfile.height,
          fps: templateProfile.fps,
          totalFrames: estFrames,
          totalDurationMs: scenePlan.durationMs,
          saveToGallery: false,
          keepPreviewCopy: true,
          segmentedMode: false,
          fileName: `wero-tpl-${sessionId}-${sceneIndex}.mp4`,
        });
        preSessionId = started.sessionId;
        const encW = started.actualWidth || templateProfile.width;
        const encH = started.actualHeight || templateProfile.height;
        const encFps = Math.max(15, Math.min(60, started.actualFps || templateProfile.fps));
        const totalFrames = Math.max(2, Math.round(sceneDurSec * encFps));
        const schedule = buildTemplateFrameSchedule(sceneDurSec, encFps);
        const encScaleX = encW / Math.max(1, logicalDims.width);
        const encScaleY = encH / Math.max(1, logicalDims.height);

        for (let b = 0; b < schedule.length; b++) {
          if (args.signal?.aborted) {
            throw new Error('Dışa aktarma iptal edildi.');
          }
          const batch = schedule[b];
          let base64 = '';
          if (args.renderTemplateFrameToJpegBase64) {
            base64 = stripDataUrlPrefix(
              args.renderTemplateFrameToJpegBase64(scenePlan, batch.localTimeSec, encW, encH)
            );
          } else {
            const target = ensureCanvasCtx(false);
            if (!target) {
              throw new Error('Canvas 2D bağlamı oluşturulamadı.');
            }
            const { canvas: activeCanvas, ctx } = target;
            if (activeCanvas.width !== encW) activeCanvas.width = encW;
            if (activeCanvas.height !== encH) activeCanvas.height = encH;
            ctx.save();
            ctx.setTransform(encScaleX, 0, 0, encScaleY, 0, 0);
            renderFrame({
              ctx,
              timings: isolatedTimings,
              settings: args.config.effectiveSettings,
              time: batch.localTimeSec,
              mediaMap: args.activeMediaMap,
              frequencyData: emptyFreq,
              hasAudioSource: args.hasAnyAudio,
              isPlaying: true,
              subtitles: undefined,
              subtitleStyle: undefined,
              isExport: true,
              suppressSceneText: false,
            });
            ctx.restore();
            base64 = stripDataUrlPrefix(
              activeCanvas.toDataURL('image/jpeg', MEDIA3_OPAQUE_JPEG_QUALITY)
            );
          }

          await cleanPlugin.pushFrame({
            sessionId: preSessionId,
            frameIndex: batch.frameIndex,
            repeatCount: batch.repeatCount,
            presentationTimeUs: Math.round((batch.frameIndex * 1_000_000) / encFps),
            dataBase64: base64,
            ...(batch.isHoldBatch ? { staticCacheKey: `tpl_${sceneIndex}_hold` } : {}),
          });

          if (batch.isHoldBatch || b % 5 === 0 || b === schedule.length - 1) {
            const doneFrames = Math.min(totalFrames, batch.frameIndex + batch.repeatCount);
            const frac = (sceneIndex + doneFrames / totalFrames) / Math.max(1, plan.scenes.length);
            const pct = Math.min(prepStageMaxPct, 4 + Math.round(frac * (prepStageMaxPct - 4)));
            args.onProgress?.({
              progress: pct,
              currentTime: scenePlan.startSec + batch.localTimeSec,
              stageLabel: `Şablon animasyonu hazırlanıyor (${sceneIndex + 1}/${plan.scenes.length})...`,
              mimeType: 'video/mp4',
              extension: 'mp4',
              routeLabel: 'Media3 Transformer (GPU)',
            });
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        }

        const finished = await cleanPlugin.finishSession({
          sessionId: preSessionId,
          audioTracks: [],
          sfxEvents: [],
        });
        finishedSession = true;
        const clipUri = finished.previewUri || finished.nativeUri || '';
        if (!clipUri || finished.fileSizeBytes < MEDIA3_MIN_VALID_BYTES) {
          return null;
        }
        const actualClipDurationMs =
          typeof finished.durationSec === 'number' && finished.durationSec > 0.1
            ? Math.round(finished.durationSec * 1000)
            : scenePlan.durationMs;
        return {
          uri: clipUri,
          durationMs: Math.min(scenePlan.durationMs, actualClipDurationMs),
        };
      } finally {
        if (preSessionId && !finishedSession) {
          await cleanPlugin.cancelSession({ sessionId: preSessionId }).catch(() => {});
        }
      }
    };

    args.onProgress?.({
      progress: 4,
      currentTime: 0,
      stageLabel: 'Media3 GPU sahneleri hazırlanıyor...',
      mimeType: 'video/mp4',
      extension: 'mp4',
      routeLabel: 'Media3 Transformer (GPU)',
    });

    const videoItems: Media3VideoScenePayload[] = [];
    const animationManifest: Media3SceneManifestPayload[] = [];
    const subtitleStylePayload = buildSubtitleStylePayload(args.subtitleStyle);
    const globalSubtitles = buildGlobalSubtitles(args.subtitles, args.subtitleStyle, safeDuration);

    for (let i = 0; i < plan.scenes.length; i++) {
      if (args.signal?.aborted) {
        return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
      }
      const sc = plan.scenes[i];
      const baseManifest = buildSceneAnimationManifest(
        sc,
        args.config.effectiveSettings,
        i,
        args.subtitles,
        args.subtitleStyle,
        true
      );

      if (sc.kind === 'video' && sc.mediaId) {
        const videoUri = await resolveVideoUri(sc.mediaId);
        if (videoUri) {
          // Dynamic GPU CanvasOverlay renders animated titles, transitions, and moving subtitles natively.
          // Zero static per-scene PNG overlay staging needed for video clips.
          animationManifest.push(baseManifest);
          videoItems.push({
            id: sc.scene.id || `scene_${i}`,
            kind: 'video',
            uri: videoUri,
            durationMs: sc.durationMs,
            trimStartMs: sc.trimStartMs,
            trimEndMs: sc.trimEndMs,
            hasAudio: false,
            muteVideoAudio: true,
            manifest: baseManifest,
          });
        } else {
          // Graceful fallback: render template background JPEG; animate text, transitions & subtitles on GPU.
          pushDiagnosticLog(
            'WARN',
            'Media3Export',
            `Sahne ${i + 1}/${plan.scenes.length} video kaynağı alınamadı (${sc.mediaId}); sade kart ile devam ediliyor.`
          );
          const fallbackManifest: Media3SceneManifestPayload = {
            ...baseManifest,
            drawTextOverlay: false,
          };
          const fallbackImg = renderSceneDataUrlOnce(sc, false, false);
          const imgStaged = await stageBase64DataToMedia3({
            plugin,
            sessionId,
            mediaId: `img_${i}`,
            extension: fallbackImg.ext,
            dataUrlOrBase64: fallbackImg.dataUrl,
            signal: args.signal,
          });
          animationManifest.push(fallbackManifest);
          videoItems.push({
            id: sc.scene.id || `scene_${i}`,
            kind: 'image',
            uri: imgStaged.uri,
            durationMs: sc.durationMs,
            manifest: fallbackManifest,
          });
        }
      } else {
        let preRendered: { uri: string; durationMs: number } | null = null;
        if (hasHardwareCleanPreRender && isAnimatedTemplateScene(sc)) {
          try {
            preRendered = await preRenderAnimatedTemplateScene(sc, i);
          } catch (preErr) {
            if (args.signal?.aborted) {
              return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
            }
            pushDiagnosticLog(
              'WARN',
              'Media3Export',
              `Şablon ön-render atlandı (sahne ${i + 1}, JPEG + Ken Burns kullanılacak): ${preErr instanceof Error ? preErr.message : String(preErr)}`
            );
            preRendered = null;
          }
        }

        if (preRendered) {
          const tplManifest: Media3SceneManifestPayload = {
            ...baseManifest,
            drawTextOverlay: false,
          };
          animationManifest.push(tplManifest);
          videoItems.push({
            id: sc.scene.id || `scene_${i}`,
            kind: 'video',
            uri: preRendered.uri,
            durationMs: sc.durationMs,
            trimStartMs: 0,
            trimEndMs: preRendered.durationMs,
            hasAudio: false,
            muteVideoAudio: true,
            manifest: tplManifest,
          });
        } else {
          const sceneImg = renderSceneDataUrlOnce(sc, false, false);
          const imgStaged = await stageBase64DataToMedia3({
            plugin,
            sessionId,
            mediaId: `img_${i}`,
            extension: sceneImg.ext,
            dataUrlOrBase64: sceneImg.dataUrl,
            signal: args.signal,
          });
          animationManifest.push(baseManifest);
          videoItems.push({
            id: sc.scene.id || `scene_${i}`,
            kind: 'image',
            uri: imgStaged.uri,
            durationMs: sc.durationMs,
            manifest: baseManifest,
          });
        }
      }

      const prepPct = Math.min(
        prepStageMaxPct,
        4 + Math.round(((i + 1) / plan.scenes.length) * (prepStageMaxPct - 4))
      );
      args.onProgress?.({
        progress: prepPct,
        currentTime: sc.endSec,
        stageLabel: `Media3 GPU hazırlanıyor (${i + 1}/${plan.scenes.length})...`,
        mimeType: 'video/mp4',
        extension: 'mp4',
        routeLabel: 'Media3 Transformer (GPU)',
      });
    }

    // Free JS canvas backing stores immediately before hardware Transformer starts (2 GB RAM safety)
    if (tempCanvas) {
      tempCanvas.width = 0;
      tempCanvas.height = 0;
      tempCanvas = null;
      tempCtx = null;
    }
    if (tempOverlayCanvas) {
      tempOverlayCanvas.width = 0;
      tempOverlayCanvas.height = 0;
      tempOverlayCanvas = null;
      tempOverlayCtx = null;
    }
    releaseRendererScratchBuffers();

    // Stage audio sequence tracks (e.g. Konuşmasesi.mp3)
    const audioTracks: Media3AudioTrackPayload[] = [];
    for (let i = 0; i < plan.audioSpecs.length; i++) {
      if (args.signal?.aborted) {
        return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
      }
      const spec = plan.audioSpecs[i];
      let resolvedAudioUri = '';
      if (spec.uri && isDirectAndroidUri(spec.uri)) {
        resolvedAudioUri = spec.uri;
      } else if (spec.sourceUrl) {
        try {
          const blob = await fetchBlobWithTimeout(spec.sourceUrl, MEDIA3_FETCH_TIMEOUT_MS, args.signal);
          if (blob && blob.size > 0) {
            const ext = guessExtensionFromUrl(spec.sourceUrl, 'mp3');
            const staged = await stageBlobToMedia3({
              plugin,
              sessionId,
              mediaId: `aud_${i}`,
              blob,
              extension: ext,
              signal: args.signal,
            });
            resolvedAudioUri = staged.uri;
          }
        } catch (err) {
          if (args.signal?.aborted) throw err;
          pushDiagnosticLog(
            'WARN',
            'Media3Export',
            `Ses kaynağı atlandı (${spec.id}): ${err instanceof Error ? err.message : String(err)}`
          );
          resolvedAudioUri = '';
        }
      }
      if (resolvedAudioUri) {
        audioTracks.push({
          id: spec.id,
          uri: resolvedAudioUri,
          timelineStartMs: spec.timelineStartMs,
          sourceStartMs: spec.sourceStartMs,
          durationMs: spec.durationMs,
          gain: spec.gain,
          loop: spec.loop,
        });
      }
    }

    if (typeof plugin.addListener === 'function') {
      listenerHandle = await plugin.addListener('media3Progress', (evt) => {
        if (evt.sessionId && evt.sessionId !== sessionId) return;
        const pct = Math.max(
          prepStageMaxPct,
          Math.min(98, prepStageMaxPct + Math.round((evt.progress / 100) * (98 - prepStageMaxPct)))
        );
        args.onProgress?.({
          progress: pct,
          currentTime: (evt.progress / 100) * safeDuration,
          stageLabel: formatEtaLabel(evt.progress, evt.elapsedMs, evt.etaMs),
          mimeType: 'video/mp4',
          extension: 'mp4',
          routeLabel: 'Media3 Transformer (GPU)',
        });
      });
    }

    args.signal?.addEventListener('abort', abortHandler, { once: true });

    pushDiagnosticLog(
      'INFO',
      'Media3Export',
      `engine: "Media3Transformer", ${plan.width}x${plan.height} @ ${plan.fps}fps, sceneCount=${videoItems.length}, audioPath=${audioTracks[0]?.uri || 'none'}`
    );
    updateDiagnosticStep('export', 'GPU ile kodlanıyor (Media3)...', `${plan.width}x${plan.height} @${plan.fps}fps`, true);

    const nativeRes = await plugin.exportWithMedia3({
      sessionId,
      width: plan.width,
      height: plan.height,
      fps: plan.fps,
      bitrate: plan.bitrate,
      totalDurationMs,
      fileName: args.baseFileName,
      saveToGallery: args.config.saveToGallery,
      keepPreviewCopy: args.config.keepPreviewCopy,
      videoItems,
      audioTracks,
      subtitleStyle: subtitleStylePayload,
      subtitles: globalSubtitles,
      animationManifest,
    });

    if (!nativeRes || nativeRes.fileSizeBytes < MEDIA3_MIN_VALID_BYTES) {
      return { ok: false, reason: 'Media3 çıktı dosyası boş veya geçersiz boyutta.' };
    }

    const previewUrl = nativeRes.previewUri
      ? Capacitor.convertFileSrc(nativeRes.previewUri)
      : nativeRes.nativeUri;

    const actualRes: ExportResolution =
      Math.max(nativeRes.outputWidth, nativeRes.outputHeight) >= 1920 ? '1080p' : '720p';
    const actualFps: ExportFps =
      nativeRes.actualFps >= 55 ? 60 : nativeRes.actualFps >= 28 ? 30 : 24;

    args.onProgress?.({
      progress: 100,
      currentTime: nativeRes.durationSec || safeDuration,
      stageLabel: 'Tamamlandı (Media3 GPU)',
      mimeType: 'video/mp4',
      extension: 'mp4',
      routeLabel: 'Media3 Transformer (GPU)',
    });

    pushDiagnosticLog(
      'INFO',
      'Media3Export',
      `Tamamlandı: elapsedMs=${nativeRes.elapsedRealMs}, outputSizeBytes=${nativeRes.fileSizeBytes}, effectiveSpeedX=${nativeRes.effectiveSpeedX}x`
    );

    return {
      ok: true,
      result: {
        route: 'clean_native',
        routeLabel: 'Media3 Transformer (GPU)',
        fileName: nativeRes.fileName || args.baseFileName,
        mimeType: 'video/mp4',
        extension: 'mp4',
        sizeBytes: nativeRes.fileSizeBytes,
        durationSec: nativeRes.durationSec || safeDuration,
        blob: null,
        previewUrl,
        nativeUri: nativeRes.nativeUri,
        previewUri: nativeRes.previewUri,
        savedLocation: nativeRes.savedLocation,
        requestedResolution: args.config.requestedResolution,
        requestedFps: args.config.requestedFps,
        actualResolution: actualRes,
        actualFps,
        downgraded: false,
        downgradeNotice: args.mediaGateWarning,
        integrityValid: true,
        integritySkipped: false,
        integrityMessage: `Media3 GPU export tamamlandı (${nativeRes.effectiveSpeedX}x).`,
        framesRendered: videoItems.length,
        framesReused: 0,
        totalFrames: Math.max(1, Math.round(safeDuration * actualFps)),
        audioIncluded: Boolean(nativeRes.audioIncluded),
        inputMode: 'media3_transformer',
      },
    };
  } catch (err) {
    if (args.signal?.aborted) {
      return { ok: false, cancelled: true, reason: 'Dışa aktarma iptal edildi.' };
    }
    const reason = err instanceof Error ? err.message : String(err || 'Bilinmeyen Media3 hatası');
    return { ok: false, reason };
  } finally {
    args.signal?.removeEventListener('abort', abortHandler);
    if (listenerHandle) {
      listenerHandle.remove().catch(() => {});
    }
    if (tempCanvas) {
      tempCanvas.width = 0;
      tempCanvas.height = 0;
      tempCanvas = null;
    }
    if (tempOverlayCanvas) {
      tempOverlayCanvas.width = 0;
      tempOverlayCanvas.height = 0;
      tempOverlayCanvas = null;
    }
  }
}
