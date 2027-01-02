import { Capacitor } from '@capacitor/core';
import { MediaItem, ProjectSettings, SceneTiming } from '../types';
import { MediaAssetEntry } from '../scenes/common';
import { getActiveMediaPlaybackMap } from '../scenes/mediaSlots';
import { SpeechClip } from '../subtitles/types';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';

export interface ExportFrameTick {
  index: number;
  timeSec: number;
  timestampUs: number;
  durationUs: number;
}

export interface ExportFrameSchedule {
  fps: number;
  totalDurationSec: number;
  totalFrames: number;
  encodedDurationSec: number;
  getFrameTick: (index: number) => ExportFrameTick;
}

/**
 * Builds an exact microsecond-accurate frame schedule so a N-second project ALWAYS
 * produces a N.000s exported video regardless of real-time render speed or CPU load.
 */
export function computeExportFrameSchedule(
  totalDurationSec: number,
  fps: number
): ExportFrameSchedule {
  const safeDuration = Math.max(0.5, Number.isFinite(totalDurationSec) ? totalDurationSec : 0.5);
  const safeFps = Math.max(12, Math.min(120, Math.round(Number.isFinite(fps) ? fps : 30)));
  const totalFrames = Math.max(1, Math.round(safeDuration * safeFps));

  return {
    fps: safeFps,
    totalDurationSec: safeDuration,
    totalFrames,
    encodedDurationSec: totalFrames / safeFps,
    getFrameTick(index: number): ExportFrameTick {
      const clampedIdx = Math.max(0, Math.min(totalFrames - 1, index));
      const timestampUs = Math.round((clampedIdx / safeFps) * 1_000_000);
      const nextTimestampUs = Math.round(((clampedIdx + 1) / safeFps) * 1_000_000);
      const durationUs = Math.max(1, nextTimestampUs - timestampUs);
      const timeSec = Math.min(safeDuration, clampedIdx / safeFps);
      return {
        index: clampedIdx,
        timeSec,
        timestampUs,
        durationUs,
      };
    },
  };
}

/**
 * Synthesizes 64 live-style frequency bins directly from an offline-mixed PCM AudioBuffer
 * around `timeSec`, keeping the bottom audio waveform synchronized with frame time.
 */
export function computeOfflineFrequencyData(
  channels: Float32Array[],
  sampleRate: number,
  timeSec: number,
  outBins?: Uint8Array
): Uint8Array {
  const target = outBins && outBins.length >= 64 ? outBins : new Uint8Array(64);
  if (channels.length === 0 || channels[0].length === 0 || sampleRate <= 0) {
    target.fill(0);
    return target;
  }

  const ch0 = channels[0];
  const ch1 = channels[1] ?? ch0;
  const totalLen = ch0.length;
  const centerSample = Math.max(0, Math.min(totalLen - 1, Math.floor(timeSec * sampleRate)));
  const windowSize = 512;
  const halfWin = windowSize >> 1;
  const start = Math.max(0, centerSample - halfWin);
  const end = Math.min(totalLen - 1, start + windowSize);
  const count = Math.max(1, end - start);

  let sumSq = 0;
  let diff1Sq = 0;
  let diff2Sq = 0;
  let prev = 0;
  let prevDiff = 0;

  for (let i = start; i < end; i++) {
    const s = 0.5 * (ch0[i] + ch1[i]);
    sumSq += s * s;
    const d1 = s - prev;
    diff1Sq += d1 * d1;
    const d2 = d1 - prevDiff;
    diff2Sq += d2 * d2;
    prev = s;
    prevDiff = d1;
  }

  const rms = Math.sqrt(sumSq / count);
  const midEnergy = Math.sqrt(diff1Sq / count);
  const highEnergy = Math.sqrt(diff2Sq / count);

  // Subtle harmonic ripple modulated by real audio energy so adjacent bars breathe naturally
  for (let b = 0; b < target.length; b++) {
    const norm = b / (target.length - 1);
    const bandEnergy =
      norm < 0.35
        ? rms * 1.45
        : norm < 0.72
          ? rms * 0.65 + midEnergy * 1.35
          : midEnergy * 0.6 + highEnergy * 0.95;

    const spatial = 0.72 + 0.28 * Math.sin(b * 0.85 + timeSec * 11.5);
    const normalized = Math.max(0, Math.min(1, bandEnergy * 3.1 * spatial));
    target[b] = Math.round(normalized * 255);
  }

  return target;
}

export interface AudioChunkSlice {
  chunkIndex: number;
  startOffsetSec: number;
  durationSec: number;
}

/**
 * Splits a long audio region into sequential chunks strictly under Groq's 25 MB limit
 * (16 kHz 16-bit mono WAV uses ~32,000 bytes/sec; 450s ≈ 14.4 MB per chunk).
 */
export function computeWavChunkPlan(
  totalDurationSec: number,
  maxChunkDurationSec = 450
): AudioChunkSlice[] {
  const safeTotal = Math.max(0, Number.isFinite(totalDurationSec) ? totalDurationSec : 0);
  const safeMax = Math.max(30, maxChunkDurationSec);
  if (safeTotal <= 0.05) return [];

  if (safeTotal <= safeMax) {
    return [{ chunkIndex: 0, startOffsetSec: 0, durationSec: safeTotal }];
  }

  const slices: AudioChunkSlice[] = [];
  let cursor = 0;
  let idx = 0;
  while (cursor < safeTotal - 0.1) {
    const remaining = safeTotal - cursor;
    const dur = Math.min(safeMax, remaining);
    slices.push({
      chunkIndex: idx++,
      startOffsetSec: cursor,
      durationSec: dur,
    });
    cursor += dur;
  }
  return slices;
}

export interface NormalizedChunkTiming {
  timestampUs: number;
  durationUs: number;
  endUs: number;
}

/**
 * Guarantees strictly monotonic non-decreasing timestamps for encoded MP4 raw chunks
 * even when mobile hardware encoders emit duplicate, zero, or slightly reordered timestamps.
 */
export function normalizeMonotonicChunkTiming(
  rawTimestampUs: number,
  rawDurationUs: number | null | undefined,
  prevTimestampUs: number | null,
  fallbackDurationUs: number
): NormalizedChunkTiming {
  const safeFallbackDur = Math.max(1000, Math.round(fallbackDurationUs));
  const safeDurationUs =
    typeof rawDurationUs === 'number' && Number.isFinite(rawDurationUs) && rawDurationUs >= 1000
      ? Math.round(rawDurationUs)
      : safeFallbackDur;

  const baseTs = Number.isFinite(rawTimestampUs) ? Math.max(0, Math.round(rawTimestampUs)) : 0;
  const minAllowedTs = prevTimestampUs === null ? 0 : prevTimestampUs + 1;
  const timestampUs = Math.max(minAllowedTs, baseTs);

  return {
    timestampUs,
    durationUs: safeDurationUs,
    endUs: timestampUs + safeDurationUs,
  };
}

export interface ExportSourceStatus {
  id: string;
  kind: 'video' | 'audio' | 'image';
  name: string;
  open: boolean;
  reason?: string;
}

export interface ExportSourceValidationResult {
  valid: boolean;
  sources: ExportSourceStatus[];
  missing: ExportSourceStatus[];
  errorMessage: string | null;
}

export interface MediaReadinessGateResult {
  mediaMap: Map<string, MediaAssetEntry>;
  referencedIds: string[];
  hydratedIds: string[];
  alreadyReadyIds: string[];
  lazyVideoIds: string[];
  failedIds: string[];
  failedNames: string[];
  warningMessage: string | null;
  tempObjectUrls: string[];
}

function isVideoElementReadable(element: unknown): { ok: boolean; reason?: string } {
  if (typeof HTMLVideoElement !== 'undefined' && element instanceof HTMLVideoElement) {
    if (element.error) {
      return { ok: false, reason: 'Video kaynağı hata durumunda ve okunamıyor.' };
    }
    const src = (element.currentSrc || element.getAttribute('src') || element.src || '').trim();
    if (!src) {
      return { ok: false, reason: 'Video kaynağı kapatılmış veya adresi boş.' };
    }
    return { ok: true };
  }
  return { ok: false, reason: 'Video öğesi geçersiz veya kapatılmış.' };
}

function isAudioElementReadable(element: HTMLAudioElement | null | undefined): {
  ok: boolean;
  reason?: string;
} {
  if (!element) {
    return { ok: true };
  }
  if (element.error) {
    return { ok: false, reason: 'Ses kaynağı hata durumunda ve okunamıyor.' };
  }
  return { ok: true };
}

/**
 * Validates that every video and audio source referenced by the timeline is present and readable
 * before export starts, without modifying or deleting user media files.
 */
export function validateExportTimelineSources(params: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  mediaMap: Map<string, MediaAssetEntry>;
  mediaItems: MediaItem[];
  masterAudioEl?: HTMLAudioElement | null;
  speechClips?: SpeechClip[];
}): ExportSourceValidationResult {
  const { timings, settings, mediaMap, mediaItems, masterAudioEl, speechClips } = params;
  const itemById = new Map<string, MediaItem>();
  mediaItems.forEach((m) => itemById.set(m.id, m));

  const checked = new Map<string, ExportSourceStatus>();

  for (const timing of timings) {
    if (timing.scene.type !== 'media') continue;
    const playbackMap = getActiveMediaPlaybackMap(timing.scene);
    for (const mediaId of playbackMap.keys()) {
      if (checked.has(mediaId)) continue;
      const item = itemById.get(mediaId);
      const mapEntry = mediaMap.get(mediaId);
      const resolvedKind = item?.kind ?? mapEntry?.kind ?? 'video';

      if (resolvedKind === 'image') {
        const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
        const open = Boolean(mapEntry || hasUrl);
        checked.set(mediaId, {
          id: mediaId,
          kind: 'image',
          name: item?.name || mediaId,
          open,
          reason: open ? undefined : 'Görsel kaynağı bulunamadı.',
        });
        continue;
      }

      if (resolvedKind === 'audio') {
        const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
        checked.set(mediaId, {
          id: mediaId,
          kind: 'audio',
          name: item?.name || mediaId,
          open: hasUrl,
          reason: hasUrl ? undefined : 'Ses dosyası bulunamadı veya adresi boş.',
        });
        continue;
      }

      const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
      if (mapEntry) {
        const elCheck = isVideoElementReadable(mapEntry.element);
        const open = elCheck.ok && (item ? hasUrl : true);
        checked.set(mediaId, {
          id: mediaId,
          kind: 'video',
          name: item?.name || mediaId,
          open,
          reason: open
            ? undefined
            : !hasUrl && item
              ? 'Video dosyası adresi boş veya silinmiş.'
              : elCheck.reason || 'Video kaynağı okunamıyor.',
        });
      } else {
        checked.set(mediaId, {
          id: mediaId,
          kind: 'video',
          name: item?.name || mediaId,
          open: hasUrl,
          reason: hasUrl ? undefined : 'Video dosyası bulunamadı veya okunamıyor.',
        });
      }
    }
  }

  if (settings.masterAudioId) {
    const mid = settings.masterAudioId;
    const item = itemById.get(mid);
    const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
    const elCheck = isAudioElementReadable(masterAudioEl);
    const open = hasUrl && elCheck.ok;
    checked.set(mid, {
      id: mid,
      kind: 'audio',
      name: item?.name || mid,
      open,
      reason: open
        ? undefined
        : !hasUrl
          ? 'Ana ses dosyası bulunamadı veya adresi boş.'
          : elCheck.reason,
    });
  }

  if (settings.bgMusicMediaId && !settings.bgMusicMuted) {
    const bgId = settings.bgMusicMediaId;
    if (!checked.has(bgId)) {
      const item = itemById.get(bgId);
      const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
      checked.set(bgId, {
        id: bgId,
        kind: 'audio',
        name: item?.name || bgId,
        open: hasUrl,
        reason: hasUrl ? undefined : 'Arka plan müziği bulunamadı veya adresi boş.',
      });
    }
  }

  if (Array.isArray(speechClips)) {
    for (const clip of speechClips) {
      if (!clip.mediaId || checked.has(clip.mediaId)) continue;
      const item = itemById.get(clip.mediaId);
      const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
      checked.set(clip.mediaId, {
        id: clip.mediaId,
        kind: 'audio',
        name: item?.name || clip.mediaId,
        open: hasUrl,
        reason: hasUrl ? undefined : 'Konuşma ses dosyası bulunamadı veya adresi boş.',
      });
    }
  }

  const sources = Array.from(checked.values());
  const missing = sources.filter((s) => (s.kind === 'video' || s.kind === 'audio') && !s.open);

  if (missing.length > 0) {
    const names = missing
      .slice(0, 4)
      .map((s) => `${s.name} (${s.kind === 'video' ? 'video' : 'ses'})`)
      .join(', ');
    const extra = missing.length > 4 ? ` ve ${missing.length - 4} kaynak daha` : '';
    return {
      valid: false,
      sources,
      missing,
      errorMessage: `Dışa aktarma başlatılamadı: Eksik veya okunamayan medya kaynağı bulundu (${names}${extra}). Lütfen dosyaları kontrol edip tekrar deneyin.`,
    };
  }

  return {
    valid: true,
    sources,
    missing: [],
    errorMessage: null,
  };
}

/**
 * Extracts every unique visual `mediaId` referenced by any scene or `mediaSlots[]` entry.
 */
export function collectReferencedSceneMediaIds(timings: SceneTiming[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const timing of timings) {
    const scene = timing.scene;
    if (!scene) continue;
    if (scene.type === 'media') {
      const slots = getActiveMediaPlaybackMap(scene);
      for (const mediaId of slots.keys()) {
        if (mediaId && !seen.has(mediaId)) {
          seen.add(mediaId);
          ids.push(mediaId);
        }
      }
      if (Array.isArray(scene.mediaSlots)) {
        for (const slot of scene.mediaSlots) {
          if (slot?.mediaId && !seen.has(slot.mediaId)) {
            seen.add(slot.mediaId);
            ids.push(slot.mediaId);
          }
        }
      }
    }
    if (scene.mediaId && !seen.has(scene.mediaId)) {
      seen.add(scene.mediaId);
      ids.push(scene.mediaId);
    }
  }
  return ids;
}

function isMediaAssetEntryDecoded(entry?: MediaAssetEntry | null): boolean {
  if (!entry || !entry.element) return false;
  if (entry.kind === 'image') {
    const el = entry.element as Partial<HTMLImageElement>;
    const complete = el.complete === undefined ? true : Boolean(el.complete);
    const width = typeof el.naturalWidth === 'number' ? el.naturalWidth : entry.width;
    return complete && width > 0;
  }
  if (entry.kind === 'video') {
    const el = entry.element as Partial<HTMLVideoElement>;
    const readyState = typeof el.readyState === 'number' ? el.readyState : 2;
    const width = typeof el.videoWidth === 'number' ? el.videoWidth : entry.width;
    return readyState >= 2 && width > 0;
  }
  return true;
}

async function decodeVisualElementSequential(
  item: MediaItem,
  url: string,
  timeoutMs: number = 6000
): Promise<MediaAssetEntry | null> {
  if (typeof document === 'undefined' || !url) return null;

  if (item.kind === 'image') {
    return new Promise<MediaAssetEntry | null>((resolve) => {
      const img = new Image();
      let settled = false;
      const done = (res: MediaAssetEntry | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        img.onload = null;
        img.onerror = null;
        resolve(res);
      };
      const timer = window.setTimeout(() => done(null), timeoutMs);
      img.decoding = 'async';
      img.onload = () => {
        const w = img.naturalWidth || item.width || 0;
        const h = img.naturalHeight || item.height || 0;
        if (w <= 0) {
          done(null);
          return;
        }
        done({
          element: img,
          kind: 'image',
          width: w,
          height: h,
        });
      };
      img.onerror = () => done(null);
      img.src = url;
      if (img.complete && img.naturalWidth > 0) {
        done({
          element: img,
          kind: 'image',
          width: img.naturalWidth,
          height: img.naturalHeight || item.height || 0,
        });
      }
    });
  }

  if (item.kind === 'video') {
    return new Promise<MediaAssetEntry | null>((resolve) => {
      const video = document.createElement('video');
      video.preload = 'auto';
      video.playsInline = true;
      video.muted = true;
      let settled = false;
      const done = (res: MediaAssetEntry | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.onloadeddata = null;
        video.oncanplay = null;
        video.onerror = null;
        resolve(res);
      };
      const timer = window.setTimeout(() => {
        if (video.readyState >= 1 && video.videoWidth > 0) {
          done({
            element: video,
            kind: 'video',
            width: video.videoWidth,
            height: video.videoHeight || item.height || 0,
          });
        } else {
          done(null);
        }
      }, timeoutMs);
      const finalizeIfReady = () => {
        if (video.videoWidth > 0) {
          done({
            element: video,
            kind: 'video',
            width: video.videoWidth,
            height: video.videoHeight || item.height || 0,
          });
        }
      };
      video.onloadeddata = finalizeIfReady;
      video.oncanplay = finalizeIfReady;
      video.onerror = () => done(null);
      video.src = url;
      try {
        video.load();
      } catch {
        // ignore load kick errors
      }
    });
  }

  return null;
}

/**
 * Mandatory Pre-Export Media Readiness Gate:
 * - Extracts every unique mediaId across all scenes & mediaSlots[].
 * - Hydrates and decodes any missing/unloaded media sequentially (2 GB RAM safe)
 *   from mediaItems or IndexedDB/storage fallback before export draws frame 0.
 */
export async function ensureExportMediaReadinessGate(params: {
  timings: SceneTiming[];
  mediaMap: Map<string, MediaAssetEntry>;
  mediaItems?: MediaItem[];
  loadMediaBlobById?: (
    mediaId: string
  ) => Promise<{ blob: Blob; mimeType?: string; kind?: 'image' | 'video' | 'audio' } | null>;
  decodeMediaItem?: (item: MediaItem, resolvedUrl: string) => Promise<MediaAssetEntry | null>;
  onProgress?: (loadedCount: number, totalCount: number, mediaName?: string) => void;
  timeoutMsPerItem?: number;
  lazyVideos?: boolean;
  signal?: AbortSignal;
}): Promise<MediaReadinessGateResult> {
  const exportMediaMap = new Map<string, MediaAssetEntry>(params.mediaMap);
  const referencedIds = collectReferencedSceneMediaIds(params.timings);
  const alreadyReadyIds: string[] = [];
  const hydratedIds: string[] = [];
  const lazyVideoIds: string[] = [];
  const failedIds: string[] = [];
  const failedNames: string[] = [];
  const tempObjectUrls: string[] = [];
  const lazyVideos = Boolean(params.lazyVideos);

  const mediaById = new Map<string, MediaItem>();
  for (const item of params.mediaItems ?? []) {
    if (item?.id) mediaById.set(item.id, item);
  }

  const decodeFn =
    params.decodeMediaItem ??
    ((item: MediaItem, url: string) =>
      decodeVisualElementSequential(item, url, params.timeoutMsPerItem ?? 6000));

  for (let i = 0; i < referencedIds.length; i++) {
    if (params.signal?.aborted) {
      throw new Error('Dışa aktarma iptal edildi.');
    }
    const mediaId = referencedIds[i];
    const item = mediaById.get(mediaId);
    if (item?.kind === 'audio') {
      alreadyReadyIds.push(mediaId);
      continue;
    }

    const existing = exportMediaMap.get(mediaId);
    const isVideoRef = item?.kind === 'video' || existing?.kind === 'video';

    if (lazyVideos && isVideoRef) {
      const hasReadyElement = isMediaAssetEntryDecoded(existing);
      const hasUrl = Boolean(item?.url && item.url.trim().length > 0);
      if (hasReadyElement || hasUrl || params.loadMediaBlobById) {
        lazyVideoIds.push(mediaId);
        if (hasReadyElement) {
          alreadyReadyIds.push(mediaId);
        }
        continue;
      }
      failedIds.push(mediaId);
      failedNames.push(item?.name || mediaId);
      pushDiagnosticLog(
        'WARN',
        'Export',
        `Video kaynağı eksik veya adresi boş: ${item?.name || mediaId} (${mediaId})`
      );
      continue;
    }

    if (isMediaAssetEntryDecoded(existing)) {
      alreadyReadyIds.push(mediaId);
      continue;
    }

    params.onProgress?.(i + 1, referencedIds.length, item?.name);

    let resolvedUrl = item?.url || '';
    let resolvedItem: MediaItem | undefined = item;
    let decoded: MediaAssetEntry | null = null;

    if (resolvedItem && resolvedUrl) {
      try {
        decoded = await decodeFn(resolvedItem, resolvedUrl);
      } catch {
        decoded = null;
      }
    }

    if (!decoded && params.loadMediaBlobById) {
      try {
        const stored = await params.loadMediaBlobById(mediaId);
        if (stored?.blob && stored.blob.size > 0) {
          if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            const restoredUrl = URL.createObjectURL(stored.blob);
            tempObjectUrls.push(restoredUrl);
            resolvedUrl = restoredUrl;
            const kind: 'image' | 'video' | 'audio' =
              stored.kind ??
              resolvedItem?.kind ??
              (stored.mimeType?.startsWith('video/') ? 'video' : 'image');
            resolvedItem = resolvedItem
              ? { ...resolvedItem, url: restoredUrl }
              : {
                  id: mediaId,
                  name: mediaId,
                  kind,
                  mimeType: stored.mimeType || stored.blob.type || 'image/jpeg',
                  url: restoredUrl,
                  size: stored.blob.size,
                };
            decoded = await decodeFn(resolvedItem, resolvedUrl);
          }
        }
      } catch {
        decoded = null;
      }
    }

    if (decoded && isMediaAssetEntryDecoded(decoded)) {
      exportMediaMap.set(mediaId, decoded);
      hydratedIds.push(mediaId);
    } else {
      failedIds.push(mediaId);
      failedNames.push(resolvedItem?.name || mediaId);
      pushDiagnosticLog(
        'WARN',
        'Export',
        `Medya hidrate edilemedi: ${resolvedItem?.name || mediaId} (${mediaId})`
      );
    }
  }

  const warningMessage =
    failedNames.length > 0
      ? `${failedNames.length} medya dosyası yüklenemedi veya decode edilemedi: ${failedNames.slice(0, 3).join(', ')}${failedNames.length > 3 ? '…' : ''}`
      : null;

  if (hydratedIds.length > 0 || failedIds.length > 0 || lazyVideoIds.length > 0) {
    pushDiagnosticLog(
      failedIds.length > 0 ? 'WARN' : 'INFO',
      'Export',
      `Pre-Export Media Readiness Gate: ${alreadyReadyIds.length} hazır, ${hydratedIds.length} hidrate edildi, ${lazyVideoIds.length} video lazy-open, ${failedIds.length} başarısız.`
    );
  }

  return {
    mediaMap: exportMediaMap,
    referencedIds,
    hydratedIds,
    alreadyReadyIds,
    lazyVideoIds,
    failedIds,
    failedNames,
    warningMessage,
    tempObjectUrls,
  };
}

/**
 * Guarantees strict post-export sequencing for "YouTube İçin Hazırla":
 * Cover + AI title/description/tags prep ONLY begins AFTER runExport() completes 100%.
 */
export async function runYouTubePrepareAfterExport<TExport, TPrep>(params: {
  runExport: () => Promise<TExport>;
  onPrepareAfterExport: (exportResult: TExport) => Promise<TPrep>;
}): Promise<{ exportResult: TExport; prepResult: TPrep }> {
  const exportResult = await params.runExport();
  const prepResult = await params.onPrepareAfterExport(exportResult);
  return { exportResult, prepResult };
}

/**
 * Resolves a playable URL for <video> previews without ever reading the file into RAM.
 * Handles Android content:// / file:// URIs via Capacitor.convertFileSrc while leaving
 * web blob: / http(s): URLs untouched.
 */
export function resolvePlayableVideoUrl(params: {
  previewUrl?: string | null;
  nativeUri?: string | null;
  convertFileSrc?: (uri: string) => string;
}): string | null {
  const direct = (params.previewUrl || '').trim();
  const convert =
    params.convertFileSrc ??
    ((uri: string) => {
      try {
        if (typeof Capacitor?.convertFileSrc === 'function') {
          return Capacitor.convertFileSrc(uri);
        }
      } catch {
        // ignore outside Capacitor runtime
      }
      return uri;
    });

  if (direct) {
    if (direct.startsWith('content://') || direct.startsWith('file://')) {
      return convert(direct);
    }
    return direct;
  }

  const uri = (params.nativeUri || '').trim();
  if (!uri) return null;
  if (uri.startsWith('content://') || uri.startsWith('file://')) {
    return convert(uri);
  }
  return uri;
}

/**
 * Resolves the target export quality preset for YouTube preparation.
 * Always defaults to '1080p30' when unset or non-matching so quality is never silently lowered.
 */
export function resolveYouTubeExportQuality(
  settings: Pick<ProjectSettings, 'exportResolution' | 'exportFps'>
): '720p30' | '1080p30' | '1080p60' {
  if (settings.exportResolution === '720p') {
    return '720p30';
  }
  if (settings.exportResolution === '1080p' && settings.exportFps === 60) {
    return '1080p60';
  }
  return '1080p30';
}


