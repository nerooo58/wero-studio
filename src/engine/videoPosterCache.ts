import { useEffect, useState } from 'react';
import { MediaItem } from '../types';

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

const posterCache = new Map<string, PosterEntry>();
const posterListeners = new Map<string, Set<(url: string | null) => void>>();
const queuedIds = new Set<string>();
const jobQueue: PosterJob[] = [];
let activeJobId: string | null = null;
let queueRunning = false;

function scheduleNextTask(cb: () => void): void {
  if (typeof window === 'undefined') {
    cb();
    return;
  }
  const win = window as unknown as {
    requestIdleCallback?: (fn: () => void, opts?: { timeout?: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(cb, { timeout: 250 });
  } else {
    window.setTimeout(cb, 32);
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
    if (typeof document === 'undefined' || !job.sourceUrl) {
      resolve(null);
      return;
    }

    let settled = false;
    let timerId = 0;
    let video: HTMLVideoElement | null = document.createElement('video');
    let canvas: HTMLCanvasElement | null = document.createElement('canvas');

    const finish = (entry: PosterEntry | null) => {
      if (settled) return;
      settled = true;
      if (timerId) window.clearTimeout(timerId);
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

    let attemptedSeek = false;
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    video.onloadedmetadata = () => {
      if (settled || !video) return;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : job.durationHint ?? 0;
      const targetSec = dur > 0.35 ? Math.min(0.6, dur * 0.12) : 0;
      if (targetSec > 0.05) {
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
      } else {
        // Fallback if seek event is delayed on older WebViews
        window.setTimeout(() => {
          if (!settled) drawAndExportFrame();
        }, 180);
      }
    };

    video.onerror = () => finish(null);

    timerId = window.setTimeout(() => finish(null), 4500);
    try {
      video.src = job.sourceUrl;
      video.load();
    } catch {
      finish(null);
    }
  });
}

function drainQueue(): void {
  if (queueRunning) return;
  const next = jobQueue.shift();
  if (!next) return;

  queueRunning = true;
  activeJobId = next.mediaId;
  queuedIds.delete(next.mediaId);

  scheduleNextTask(() => {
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
            posterCache.set(next.mediaId, entry);
            notifyListeners(next.mediaId, entry.url);
            const ms = Math.round(
              (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
            );
            console.info(`[WeroPoster] Poster: ${next.name} — ${ms} ms`);
          } else if (entry.isObjectUrl) {
            URL.revokeObjectURL(entry.url);
          }
        }
      })
      .finally(() => {
        activeJobId = null;
        queueRunning = false;
        if (jobQueue.length > 0) {
          drainQueue();
        }
      });
  });
}

export function getCachedVideoPoster(mediaId: string): string | null {
  return posterCache.get(mediaId)?.url ?? null;
}

export function requestVideoPoster(item: MediaItem): void {
  if (item.kind !== 'video' || !item.url) return;
  if (posterCache.has(item.id) || queuedIds.has(item.id) || activeJobId === item.id) return;
  queuedIds.add(item.id);
  jobQueue.push({
    mediaId: item.id,
    name: item.name,
    sourceUrl: item.url,
    durationHint: item.duration,
  });
  drainQueue();
}

export function revokeVideoPoster(mediaId: string): void {
  queuedIds.delete(mediaId);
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
  jobQueue.length = 0;
  activeJobId = null;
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
 * Never mounts a live <video> element in media lists or timelines.
 */
export function useVideoPoster(item: MediaItem | null | undefined): string | null {
  const mediaId = item?.kind === 'video' ? item.id : null;
  const sourceUrl = item?.kind === 'video' ? item.url : null;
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

    if (!cached) {
      requestVideoPoster(item);
    }

    return () => {
      const cur = posterListeners.get(mediaId);
      if (cur) {
        cur.delete(listener);
        if (cur.size === 0) posterListeners.delete(mediaId);
      }
    };
  }, [mediaId, sourceUrl, item?.name, item?.duration]);

  return posterUrl;
}
