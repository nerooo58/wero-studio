/**
 * Shared Canvas drawImage type guard for preview and export rendering.
 * Prevents real-device WebView TypeError crashes when mediaMap holds null,
 * unloaded DOM elements, or raw metadata objects ({ id, url }).
 */
export function isDrawableSource(el: unknown): el is CanvasImageSource {
  if (!el || typeof el !== 'object') return false;
  if (typeof HTMLImageElement !== 'undefined' && el instanceof HTMLImageElement) {
    return el.complete && el.naturalWidth > 0 && el.naturalHeight > 0;
  }
  if (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) {
    return el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0;
  }
  if (typeof VideoFrame !== 'undefined' && el instanceof VideoFrame) {
    return el.codedWidth > 0 && el.codedHeight > 0 && (el.displayWidth > 0 || el.codedWidth > 0);
  }
  if (typeof HTMLCanvasElement !== 'undefined' && el instanceof HTMLCanvasElement) {
    return el.width > 0 && el.height > 0;
  }
  if (typeof ImageBitmap !== 'undefined' && el instanceof ImageBitmap) {
    return el.width > 0 && el.height > 0;
  }
  if (typeof OffscreenCanvas !== 'undefined' && el instanceof OffscreenCanvas) {
    return el.width > 0 && el.height > 0;
  }
  return false;
}

/**
 * Safely retrieves a drawable DOM/Canvas element from a mediaMap entry.
 * Returns null if the entry is missing, is a raw { id, url } descriptor,
 * or holds an unloaded/invalid element.
 */
export function getDrawableElement(
  mediaMap: Map<string, { element?: unknown } | undefined> | undefined,
  mediaId: string | undefined
): CanvasImageSource | null {
  if (!mediaMap || !mediaId) return null;
  const entry = mediaMap.get(mediaId);
  if (!entry || typeof entry !== 'object' || !('element' in entry)) return null;
  return isDrawableSource(entry.element) ? entry.element : null;
}
