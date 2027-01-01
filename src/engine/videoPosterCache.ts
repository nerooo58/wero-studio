import { RefObject, useEffect, useState } from 'react';
import { MediaItem } from '../types';
import { isDrawableSource } from './canvasHelpers';

interface PosterEntry {
  mediaId: string;
  url: string;
  isObjectUrl: boolean;
}

interface PosterJob {
  mediaId: string;
  name: string;
  sourceUrl: string;
  durationHint?: number;
}

const MAX_POSTER_WIDTH = 288;
const MAX_POSTER_HEIGHT = 288;
const POSTER_JPEG_QUALITY = 0.72;
const POSTER_TIMEOUT_MS = 2200;
const POSTER_RESUME_IDLE_MS = 700;

const posterCache = new Map<string, PosterEntry>();
const posterListeners = new Map<string, Set<(url: string | null) => void>>();
const failedPosterIds = new Set<string>();
const queuedIds = new Set<string>();
const jobQueue: PosterJob[] = [];
let activeJobId: string | null = null;
let queueRunning = false;
let postersPaused = false;
let resumeTimerId: number | null = null;

function scheduleNextTask(cb: () => void): void {
  if (typeof window === 'undefined') {
    cb();
    return;
  }
  const win = window as unknown as {
    requestIdleCallback?: (fn: () => void, opts?: { timeout?: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(cb, { timeout: 1200 });
  } else {
    window.setTimeout(cb, 250);
  }
}

function notifyListeners(mediaId: string, url: string | null): void {
  const subs = posterListeners.get(mediaId);
  if (!subs) return;
  subs.forEach((cb) => {
    try {
      cb(url);
    } catch {
      // ignore subscriber errors
    }
  });
}

function releaseTempVideoAndCanvas(
  video: HTMLVideoElement | null,
  canvas: HTMLCanvasElement | null
): void {
  if (video) {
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
  if (canvas) {
    try {
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // ignore cleanup failures
    }
  }
}

function capturePosterSequentially(job: PosterJob): Promise<PosterEntry | null> {
  return new Promise<PosterEntry | null>((resolve) => {
    if (typeof document === 'undefined' || !job.sourceUrl || postersPaused) {
      resolve(null);
      return;
    }

    let settled = false;
    let timerId = 0;
    let fallbackTimerId = 0;
    let video: HTMLVideoElement | null = document.createElement('video');
    let canvas: HTMLCanvasElement | null = document.createElement('canvas');

    const finish = (entry: PosterEntry | null) => {
      if (settled) return;
      settled = true;
      if (timerId) window.clearTimeout(timerId);
      if (fallbackTimerId) window.clearTimeout(fallbackTimerId);
      try {
        resolve(entry);
      } finally {
        releaseTempVideoAndCanvas(video, canvas);
        video = null;
        canvas = null;
      }
    };

    const drawAndExportFrame = () => {
      if (settled || !video || !canvas) return;
      const vw = video.videoWidth || 0;
      const vh = video.videoHeight || 0;
      if (vw <= 0 || vh <= 0 || video.readyState < 2) {
        finish(null);
        return;
      }

      const scale = Math.min(1, MAX_POSTER_WIDTH / vw, MAX_POSTER_HEIGHT / vh);
      const outW = Math.max(1, Math.round(vw * scale));
      const outH = Math.max(1, Math.round(vh * scale));
      canvas.width = outW;
      canvas.height = outH;

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        finish(null);
        return;
      }

      if (!isDrawableSource(video)) {
        finish(null);
        return;
      }
      try {
        ctx.drawImage(video, 0, 0, outW, outH);
      } catch {
        finish(null);
        return;
      }

      const finishWithDataUrl = () => {
        if (!canvas || settled) return;
        try {
          const dataUrl = canvas.toDataURL('image/jpeg', POSTER_JPEG_QUALITY);
          if (dataUrl && dataUrl.length > 32) {
            finish({ mediaId: job.mediaId, url: dataUrl, isObjectUrl: false });
          } else {
            finish(null);
          }
        } catch {
          finish(null);
        }
      };

      if (typeof canvas.toBlob === 'function') {
        try {
          canvas.toBlob(
            (blob) => {
              if (settled) return;
              if (blob && blob.size > 0) {
                const url = URL.createObjectURL(blob);
                finish({ mediaId: job.mediaId, url, isObjectUrl: true });
              } else {
                finishWithDataUrl();
              }
            },
            'image/jpeg',
            POSTER_JPEG_QUALITY
          );
        } catch {
          finishWithDataUrl();
        }
      } else {
        finishWithDataUrl();
      }
    };

    // At most 1 short seek per video; if it stalls, fail silently to placeholder icon.
    let attemptedSeek = false;
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    video.onloadedmetadata = () => {
      if (settled || !video || postersPaused) {
        finish(null);
        return;
      }
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : job.durationHint ?? 0;
      const targetSec = dur > 0.35 ? Math.min(0.4, dur * 0.08) : 0;
      if (targetSec > 0.05 && !attemptedSeek) {
        attemptedSeek = true;
        try {
          video.currentTime = targetSec;
        } catch {
          attemptedSeek = false;
        }
      }
    };

    video.onseeked = () => {
      if (!settled) {
        drawAndExportFrame();
      }
    };

    video.onloadeddata = () => {
      if (settled) return;
      if (!attemptedSeek) {
        drawAndExportFrame();
      } else if (!fallbackTimerId) {
        // One short fallback timer if seek event lags on older WebViews
        fallbackTimerId = window.setTimeout(() => {
          if (!settled) drawAndExportFrame();
        }, 120);
      }
    };

    video.onerror = () => finish(null);

    timerId = window.setTimeout(() => finish(null), POSTER_TIMEOUT_MS);
    try {
      video.src = job.sourceUrl;
      video.load();
    } catch {
      finish(null);
    }
  });
}

function drainQueue(): void {
  if (queueRunning || postersPaused) return;
  const next = jobQueue.shift();
  if (!next) return;

  queueRunning = true;
  activeJobId = next.mediaId;
  queuedIds.delete(next.mediaId);

  scheduleNextTask(() => {
    if (postersPaused || activeJobId !== next.mediaId) {
      if (activeJobId === next.mediaId && !posterCache.has(next.mediaId) && !failedPosterIds.has(next.mediaId)) {
        queuedIds.add(next.mediaId);
        jobQueue.unshift(next);
      }
      activeJobId = null;
      queueRunning = false;
      return;
    }

    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    capturePosterSequentially(next)
      .then((entry) => {
        if (entry) {
          // Only store if the media item wasn't deleted while decoding
          if (activeJobId === next.mediaId) {
            const existing = posterCache.get(next.mediaId);
            if (existing?.isObjectUrl && existing.url !== entry.url) {
              URL.revokeObjectURL(existing.url);
            }
            failedPosterIds.delete(next.mediaId);
            posterCache.set(next.mediaId, entry);
            notifyListeners(next.mediaId, entry.url);
            const ms = Math.round(
              (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
            );
            console.info(`[WeroPoster] Poster: ${next.name} — ${ms} ms`);
          } else if (entry.isObjectUrl) {
            URL.revokeObjectURL(entry.url);
          }
        } else if (!postersPaused && activeJobId === next.mediaId) {
          failedPosterIds.add(next.mediaId);
        }
      })
      .finally(() => {
        activeJobId = null;
        queueRunning = false;
        if (!postersPaused && jobQueue.length > 0) {
          drainQueue();
        }
      });
  });
}

/**
 * Suspends poster extraction while media files are actively being imported so
 * hardware decoders and I/O never compete with import/metadata reading.
 */
export function setPosterExtractionPaused(paused: boolean): void {
  postersPaused = paused;
  if (resumeTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(resumeTimerId);
    resumeTimerId = null;
  }
  if (!paused && jobQueue.length > 0 && typeof window !== 'undefined') {
    resumeTimerId = window.setTimeout(() => {
      resumeTimerId = null;
      if (!postersPaused && jobQueue.length > 0) {
        drainQueue();
      }
    }, POSTER_RESUME_IDLE_MS);
  }
}

export function isPosterExtractionPaused(): boolean {
  return postersPaused;
}

export function getCachedVideoPoster(mediaId: string): string | null {
  return posterCache.get(mediaId)?.url ?? null;
}

export function requestVideoPoster(item: MediaItem): void {
  if (item.kind !== 'video' || !item.url) return;
  if (
    posterCache.has(item.id) ||
    failedPosterIds.has(item.id) ||
    queuedIds.has(item.id) ||
    activeJobId === item.id
  ) {
    return;
  }
  queuedIds.add(item.id);
  jobQueue.push({
    mediaId: item.id,
    name: item.name,
    sourceUrl: item.url,
    durationHint: item.duration,
  });
  if (!postersPaused) {
    drainQueue();
  }
}

export function revokeVideoPoster(mediaId: string): void {
  queuedIds.delete(mediaId);
  failedPosterIds.delete(mediaId);
  if (activeJobId === mediaId) {
    activeJobId = null;
  }
  const idx = jobQueue.findIndex((j) => j.mediaId === mediaId);
  if (idx >= 0) {
    jobQueue.splice(idx, 1);
  }
  const entry = posterCache.get(mediaId);
  if (entry) {
    if (entry.isObjectUrl) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // ignore
      }
    }
    posterCache.delete(mediaId);
  }
  notifyListeners(mediaId, null);
  posterListeners.delete(mediaId);
}

export function clearAllVideoPosters(): void {
  queuedIds.clear();
  failedPosterIds.clear();
  jobQueue.length = 0;
  activeJobId = null;
  if (resumeTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(resumeTimerId);
    resumeTimerId = null;
  }
  posterCache.forEach((entry) => {
    if (entry.isObjectUrl) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // ignore
      }
    }
  });
  posterCache.clear();
  posterListeners.clear();
}

/**
 * React hook returning a lightweight cached single-frame poster image URL for a video.
 * Defers capture until the element is actually visible in the viewport (when targetRef
 * is passed) and never runs while media import is active or before metadata exists.
 */
export function useVideoPoster(
  item: MediaItem | null | undefined,
  targetRef?: RefObject<Element | null>
): string | null {
  const mediaId = item?.kind === 'video' ? item.id : null;
  const sourceUrl = item?.kind === 'video' ? item.url : null;
  const hasMetadata = Boolean(item?.width && item?.height && item?.duration);
  const [posterUrl, setPosterUrl] = useState<string | null>(() =>
    mediaId ? getCachedVideoPoster(mediaId) : null
  );

  useEffect(() => {
    if (!mediaId || !sourceUrl || !item) {
      setPosterUrl(null);
      return;
    }

    const cached = getCachedVideoPoster(mediaId);
    setPosterUrl(cached);

    let subs = posterListeners.get(mediaId);
    if (!subs) {
      subs = new Set();
      posterListeners.set(mediaId, subs);
    }
    const listener = (url: string | null) => setPosterUrl(url);
    subs.add(listener);

    let observer: IntersectionObserver | null = null;
    const maybeRequest = () => {
      if (cached || failedPosterIds.has(mediaId)) return;
      requestVideoPoster(item);
    };

    if (!cached && !failedPosterIds.has(mediaId) && hasMetadata) {
      const el = targetRef?.current;
      if (el && typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((e) => e.isIntersecting)) {
              maybeRequest();
              observer?.disconnect();
              observer = null;
            }
          },
          { rootMargin: '80px' }
        );
        observer.observe(el);
      } else {
        maybeRequest();
      }
    }

    return () => {
      observer?.disconnect();
      const cur = posterListeners.get(mediaId);
      if (cur) {
        cur.delete(listener);
        if (cur.size === 0) posterListeners.delete(mediaId);
      }
    };
  }, [mediaId, sourceUrl, hasMetadata, item?.name, item?.duration, targetRef]);

  return posterUrl;
}

