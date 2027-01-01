import { isDrawableSource } from './canvasHelpers';

export interface MediaFocalPoint {
  x: number;
  y: number;
  confidence: number;
}

const PROBE_W = 48;
const PROBE_H = 27;

let focalCanvas: HTMLCanvasElement | null = null;
let focalCtx: CanvasRenderingContext2D | null = null;

function getFocalProbeCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!focalCanvas) {
    focalCanvas = document.createElement('canvas');
    focalCanvas.width = PROBE_W;
    focalCanvas.height = PROBE_H;
    focalCtx = focalCanvas.getContext('2d', { willReadFrequently: true });
  }
  return focalCtx;
}

/**
 * Pure saliency grid scorer over downsampled RGB pixel buffer (48x27).
 * Separated cleanly for unit verification as well as DOM image/video analysis.
 */
export function computeFocalPointFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number
): MediaFocalPoint {
  if (!rgba || rgba.length < w * h * 4 || w < 4 || h < 4) {
    return { x: 0.5, y: 0.5, confidence: 0 };
  }

  const lums = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    lums[i] = (0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2]) / 255;
  }

  const scores = new Float32Array(w * h);
  let maxScore = 0;

  for (let y = 1; y < h - 1; y++) {
    const ny = y / (h - 1);
    for (let x = 1; x < w - 1; x++) {
      const nx = x / (w - 1);
      const pos = y * w + x;
      const idx = pos * 4;

      // Local spatial contrast & edge energy
      const gx = Math.abs(lums[pos + 1] - lums[pos - 1]);
      const gy = Math.abs(lums[pos + w] - lums[pos - w]);
      const edge = gx + gy;

      // Mild color chroma & warm skin-tone emphasis (protects faces/subjects vs flat skies/walls)
      const r = rgba[idx] / 255;
      const g = rgba[idx + 1] / 255;
      const b = rgba[idx + 2] / 255;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const warmSubjectBoost = r > g && g > b && r - b > 0.08 && lums[pos] > 0.16 && lums[pos] < 0.88 ? 0.14 : 0;

      // Gentle upper-middle prior (rule-of-thirds / subjects slightly above dead bottom)
      const dx = nx - 0.5;
      const dy = ny - 0.44;
      const centerPrior = 0.65 + 0.35 * Math.exp(-(dx * dx + dy * dy) * 3.2);

      const s = (edge * 1.65 + sat * 0.35 + warmSubjectBoost) * centerPrior;
      scores[pos] = s;
      if (s > maxScore) maxScore = s;
    }
  }

  if (maxScore <= 0.04) {
    return { x: 0.5, y: 0.48, confidence: 0 };
  }

  // Weighted centroid of top salient regions (>= 35% of peak score)
  const threshold = maxScore * 0.35;
  let sumW = 0;
  let sumX = 0;
  let sumY = 0;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const s = scores[y * w + x];
      if (s < threshold) continue;
      const weight = s * s;
      sumW += weight;
      sumX += (x / (w - 1)) * weight;
      sumY += (y / (h - 1)) * weight;
    }
  }

  if (sumW <= 1e-6) {
    return { x: 0.5, y: 0.48, confidence: 0 };
  }

  const fx = Math.max(0.16, Math.min(0.84, Math.round((sumX / sumW) * 1000) / 1000));
  const fy = Math.max(0.16, Math.min(0.84, Math.round((sumY / sumW) * 1000) / 1000));
  const confidence = Math.max(0, Math.min(1, Math.round(Math.min(1, maxScore * 1.4) * 100) / 100));

  return { x: fx, y: fy, confidence };
}

/**
 * Computes a lightweight smart crop focal point from an already-loaded HTMLImageElement
 * or HTMLVideoElement WITHOUT applying any filter or modifying the source pixels.
 * Runs only once per media item and should be cached in analysisCache.
 */
export function detectMediaFocalPoint(
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number
): MediaFocalPoint {
  if (srcW <= 0 || srcH <= 0) return { x: 0.5, y: 0.5, confidence: 0 };
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement && source.readyState < 2) {
    return { x: 0.5, y: 0.5, confidence: 0 };
  }

  const ctx = getFocalProbeCtx();
  if (!ctx) return { x: 0.5, y: 0.5, confidence: 0 };

  if (!isDrawableSource(source)) return { x: 0.5, y: 0.5, confidence: 0 };
  try {
    ctx.save();
    ctx.filter = 'none';
    ctx.clearRect(0, 0, PROBE_W, PROBE_H);
    ctx.drawImage(source, 0, 0, PROBE_W, PROBE_H);
    ctx.restore();
    const imgData = ctx.getImageData(0, 0, PROBE_W, PROBE_H);
    return computeFocalPointFromRgba(imgData.data, PROBE_W, PROBE_H);
  } catch {
    return { x: 0.5, y: 0.5, confidence: 0 };
  }
}
