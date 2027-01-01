import { isDrawableSource } from '../scenes/mediaGuard';

export { isDrawableSource };

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getLuminance(hex: string): number {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastText(bgHex: string): string {
  return getLuminance(bgHex) > 0.56 ? '#0F172A' : '#F8FAFC';
}

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function measureAllWrappedLines(
  ctx: CanvasRenderingContext2D,
  trimmed: string,
  maxWidth: number
): { lines: string[]; widest: number } {
  const paragraphs = trimmed.split('\n');
  const lines: string[] = [];
  let widest = 0;

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        widest = Math.max(widest, ctx.measureText(current).width);
        lines.push(current);
        current = words[i];
      }
    }
    widest = Math.max(widest, ctx.measureText(current).width);
    lines.push(current);
  }

  return { lines, widest };
}

export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];
  const { lines } = measureAllWrappedLines(ctx, trimmed, maxWidth);
  return lines.slice(0, maxLines);
}

/**
 * Smart text layout fitter: preserves every word by progressively scaling down the canvas font
 * whenever text would wrap past `maxLines` or overflow `maxWidth`.
 */
export function fitWrappedTextFontAndLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  lineHeight: number,
  maxLines = 4
): {
  lines: string[];
  font: string;
  originalFont: string;
  lineHeight: number;
  offsetY: number;
} {
  const originalFont = ctx.font;
  const trimmed = (text || '').trim();
  if (!trimmed) {
    return { lines: [], font: originalFont, originalFont, lineHeight, offsetY: 0 };
  }

  const safeMaxW = Math.max(36, maxWidth);
  const safeMaxLines = Math.max(1, maxLines);
  const initial = measureAllWrappedLines(ctx, trimmed, safeMaxW);
  if (initial.lines.length <= safeMaxLines && initial.widest <= safeMaxW * 1.02) {
    return {
      lines: initial.lines,
      font: originalFont,
      originalFont,
      lineHeight,
      offsetY: 0,
    };
  }

  const pxMatch = /(\d+(?:\.\d+)?)px/i.exec(originalFont);
  if (!pxMatch) {
    return {
      lines: initial.lines.slice(0, safeMaxLines),
      font: originalFont,
      originalFont,
      lineHeight,
      offsetY: 0,
    };
  }

  const origPx = Number.parseFloat(pxMatch[1]);
  const scaleSteps = [0.92, 0.85, 0.78, 0.71, 0.64, 0.56];
  let bestLines = initial.lines;
  let bestFont = originalFont;
  let bestLh = lineHeight;

  for (const scale of scaleSteps) {
    const nextPx = Math.max(12, Math.round(origPx * scale));
    const nextFont = originalFont.replace(pxMatch[0], `${nextPx}px`);
    ctx.font = nextFont;
    const measured = measureAllWrappedLines(ctx, trimmed, safeMaxW);
    bestLines = measured.lines;
    bestFont = nextFont;
    bestLh = lineHeight * (nextPx / Math.max(1, origPx));
    if (measured.lines.length <= safeMaxLines && measured.widest <= safeMaxW * 1.02) {
      break;
    }
  }

  const extraTruncated =
    bestLines.length > safeMaxLines
      ? [
          ...bestLines.slice(0, safeMaxLines - 1),
          bestLines.slice(safeMaxLines - 1).join(' '),
        ]
      : bestLines;

  // Keep original vertical footprint centered softly when scaled smaller
  const origBlockH = Math.min(safeMaxLines, initial.lines.length) * lineHeight;
  const nextBlockH = extraTruncated.length * bestLh;
  const offsetY = Math.max(0, (origBlockH - nextBlockH) * 0.25);

  ctx.font = originalFont;
  return {
    lines: extraTruncated,
    font: bestFont,
    originalFont,
    lineHeight: bestLh,
    offsetY,
  };
}

export type WrappedTextHook = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  options?: {
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    maxLines?: number;
  }
) => number;

let activeWrappedTextHook: WrappedTextHook | null = null;

export function setActiveWrappedTextHook(hook: WrappedTextHook | null): void {
  activeWrappedTextHook = hook;
}

export interface CanvasRegionLuminance {
  avgLuminance: number;
  minLuminance: number;
  maxLuminance: number;
  variance: number;
}

let contrastProbeCanvas: HTMLCanvasElement | null = null;
let contrastProbeCtx: CanvasRenderingContext2D | null = null;

function getContrastProbeCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!contrastProbeCanvas) {
    contrastProbeCanvas = document.createElement('canvas');
    contrastProbeCanvas.width = 12;
    contrastProbeCanvas.height = 4;
    contrastProbeCtx = contrastProbeCanvas.getContext('2d', { willReadFrequently: true });
  }
  return contrastProbeCtx;
}

function parseColorLuminance(color: string): number {
  if (!color || typeof color !== 'string') return 0.9;
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) return getLuminance(trimmed);
  const rgbMatch = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]) / 255;
    const g = Number(rgbMatch[2]) / 255;
    const b = Number(rgbMatch[3]) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return 0.9;
}

export function computeWcagContrastRatio(lumA: number, lumB: number): number {
  const hi = Math.max(lumA, lumB);
  const lo = Math.min(lumA, lumB);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Downsamples a target rectangle on `ctx.canvas` into a 12x4 scratch buffer (48 pixels total)
 * to inspect backdrop luminance without stalling tablet/mobile GPU pipelines or modifying source media.
 */
export function sampleCanvasRegionLuminance(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): CanvasRegionLuminance | null {
  const canvas = ctx.canvas;
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return null;
  const pCtx = getContrastProbeCtx();
  if (!pCtx) return null;

  const sx = Math.max(0, Math.min(canvas.width - 1, Math.floor(x)));
  const sy = Math.max(0, Math.min(canvas.height - 1, Math.floor(y)));
  const sw = Math.max(2, Math.min(canvas.width - sx, Math.ceil(w)));
  const sh = Math.max(2, Math.min(canvas.height - sy, Math.ceil(h)));

  try {
    pCtx.save();
    pCtx.filter = 'none';
    pCtx.clearRect(0, 0, 12, 4);
    if (!isDrawableSource(canvas)) {
      pCtx.restore();
      return null;
    }
    pCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, 12, 4);
    pCtx.restore();
    const data = pCtx.getImageData(0, 0, 12, 4).data;
    let sum = 0;
    let sumSq = 0;
    let min = 1;
    let max = 0;
    const count = 48;
    for (let i = 0; i < count; i++) {
      const idx = i * 4;
      const lum = (0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2]) / 255;
      sum += lum;
      sumSq += lum * lum;
      if (lum < min) min = lum;
      if (lum > max) max = lum;
    }
    const avg = sum / count;
    const variance = Math.max(0, sumSq / count - avg * avg);
    return { avgLuminance: avg, minLuminance: min, maxLuminance: max, variance };
  } catch {
    return null;
  }
}

export interface ContrastProtectionDecision {
  needsBackdrop: boolean;
  backdropColor: string;
  backdropBorderColor: string;
  boostShadow: boolean;
  outlineColor: string;
  contrastRatioValue: number;
}

export function evaluateBackdropContrastProtection(
  stats: CanvasRegionLuminance | null,
  textColor: string
): ContrastProtectionDecision {
  const textLum = parseColorLuminance(textColor);
  if (!stats) {
    return {
      needsBackdrop: false,
      backdropColor: 'rgba(8, 10, 16, 0.56)',
      backdropBorderColor: 'rgba(255, 255, 255, 0.14)',
      boostShadow: false,
      outlineColor: textLum > 0.4 ? 'rgba(8, 10, 16, 0.94)' : 'rgba(255, 255, 255, 0.9)',
      contrastRatioValue: 7,
    };
  }

  const ratioAvg = computeWcagContrastRatio(textLum, stats.avgLuminance);
  const ratioWorst =
    textLum > 0.45
      ? computeWcagContrastRatio(textLum, stats.maxLuminance)
      : computeWcagContrastRatio(textLum, stats.minLuminance);
  const effectiveRatio = Math.min(ratioAvg, ratioWorst * 1.18);
  const isBusyPhoto = stats.variance > 0.032;
  const needsBackdrop = effectiveRatio < 4.2 || (effectiveRatio < 5.6 && isBusyPhoto);
  const preferDarkScrim = textLum >= 0.36;

  return {
    needsBackdrop,
    backdropColor: preferDarkScrim ? 'rgba(8, 11, 18, 0.62)' : 'rgba(248, 250, 252, 0.78)',
    backdropBorderColor: preferDarkScrim ? 'rgba(255, 255, 255, 0.13)' : 'rgba(15, 23, 42, 0.14)',
    boostShadow: needsBackdrop || isBusyPhoto,
    outlineColor: preferDarkScrim ? 'rgba(8, 10, 16, 0.95)' : 'rgba(255, 255, 255, 0.92)',
    contrastRatioValue: Math.round(effectiveRatio * 100) / 100,
  };
}

/**
 * Draws a subtle protective pill behind text ONLY when rendered background luminance fails contrast.
 * Never alters raw media pixels outside the pill.
 */
export function drawContrastScrimIfNeeded(
  ctx: CanvasRenderingContext2D,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  textColor: string,
  radius = 14
): ContrastProtectionDecision {
  const stats = sampleCanvasRegionLuminance(ctx, boxX, boxY, boxW, boxH);
  const decision = evaluateBackdropContrastProtection(stats, textColor);
  if (!decision.needsBackdrop || boxW <= 8 || boxH <= 8) {
    return decision;
  }

  ctx.save();
  ctx.fillStyle = decision.backdropColor;
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, Math.min(radius, boxH / 2));
  ctx.fill();
  ctx.strokeStyle = decision.backdropBorderColor;
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, Math.min(radius, boxH / 2));
  ctx.stroke();
  ctx.restore();
  return decision;
}

export function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  options?: {
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    maxLines?: number;
    protectContrast?: boolean;
  }
): number {
  if (activeWrappedTextHook) {
    return activeWrappedTextHook(ctx, text, x, y, maxWidth, lineHeight, options);
  }

  const align = options?.align ?? 'left';
  const baseline = options?.baseline ?? 'top';
  const maxLines = options?.maxLines ?? 4;

  const fitted = fitWrappedTextFontAndLines(ctx, text, maxWidth, lineHeight, maxLines);
  if (fitted.lines.length === 0) return 0;

  const safeMaxW = Math.max(36, maxWidth);
  ctx.save();
  ctx.font = fitted.font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;

  if (options?.protectContrast !== false && typeof ctx.fillStyle === 'string') {
    let maxW = 0;
    for (const l of fitted.lines) {
      maxW = Math.max(maxW, ctx.measureText(l).width);
    }
    const clampedW = Math.min(safeMaxW, maxW);
    const totalH = fitted.lines.length * fitted.lineHeight;
    const padX = 18;
    const padY = 8;
    const rx = align === 'center' ? x - clampedW / 2 - padX : align === 'right' ? x - clampedW - padX : x - padX;
    const ry = baseline === 'middle' ? y + fitted.offsetY - fitted.lineHeight / 2 - padY : y + fitted.offsetY - padY;
    const decision = drawContrastScrimIfNeeded(ctx, rx, ry, clampedW + padX * 2, totalH + padY * 2, ctx.fillStyle, 14);
    if (decision.boostShadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
    }
  }

  fitted.lines.forEach((line, index) => {
    ctx.fillText(line, x, y + fitted.offsetY + index * fitted.lineHeight, safeMaxW * 1.04);
  });
  ctx.restore();

  return fitted.lines.length * fitted.lineHeight;
}

export interface DrawMediaRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MediaFocalInput {
  x?: number;
  y?: number;
}

export interface KenBurnsOptions {
  /** Normalized progress in [0, 1] across the scene duration. */
  progress: number;
  /** Starting scale (>= 1.0). Defaults to 1.02. */
  zoomFrom?: number;
  /** Ending scale (>= 1.0). Defaults to 1.11. */
  zoomTo?: number;
  /** Subtle normalized pan drift X in [-1, 1]. */
  panX?: number;
  /** Subtle normalized pan drift Y in [-1, 1]. */
  panY?: number;
}

export interface KenBurnsCropRect {
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  scale: number;
}

/**
 * Computes a geometry-only smooth zoom/pan crop window for cover-fit rendering.
 * Never applies any color filter, brightness, contrast, or distortion.
 */
export function computeKenBurnsCrop(
  srcW: number,
  srcH: number,
  boxW: number,
  boxH: number,
  fx: number,
  fy: number,
  kenBurns?: KenBurnsOptions
): KenBurnsCropRect {
  const srcRatio = srcW / srcH;
  const boxRatio = boxW / boxH;

  let baseW = srcW;
  let baseH = srcH;
  if (srcRatio > boxRatio) {
    baseW = srcH * boxRatio;
  } else {
    baseH = srcW / boxRatio;
  }

  let scale = 1;
  let effFx = Math.max(0, Math.min(1, fx));
  let effFy = Math.max(0, Math.min(1, fy));

  if (kenBurns) {
    const p = Math.max(0, Math.min(1, Number.isFinite(kenBurns.progress) ? kenBurns.progress : 0));
    const eased = p * p * (3 - 2 * p); // smoothstep
    const z0 = Math.max(1, Math.min(1.35, kenBurns.zoomFrom ?? 1.02));
    const z1 = Math.max(1, Math.min(1.35, kenBurns.zoomTo ?? 1.11));
    scale = z0 + (z1 - z0) * eased;

    const drift = (eased - 0.5) * 0.22;
    const px = Number.isFinite(kenBurns.panX) ? Math.max(-1, Math.min(1, kenBurns.panX as number)) : 0;
    const py = Number.isFinite(kenBurns.panY) ? Math.max(-1, Math.min(1, kenBurns.panY as number)) : 0;
    effFx = Math.max(0, Math.min(1, effFx + px * drift));
    effFy = Math.max(0, Math.min(1, effFy + py * drift));
  }

  const cropW = baseW / scale;
  const cropH = baseH / scale;
  const cropX = Math.max(0, Math.min(srcW - cropW, (srcW - cropW) * effFx));
  const cropY = Math.max(0, Math.min(srcH - cropH, (srcH - cropH) * effFy));

  return { cropX, cropY, cropW, cropH, scale };
}

/**
 * Draws an uploaded image or video element WITHOUT any filter, tint, distortion, or modification.
 * Strictly preserves natural aspect ratio and supports optional smart/manual focal crop
 * and geometry-only Ken Burns motion in 'cover' mode.
 */
export function drawUnmodifiedMedia(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  box: DrawMediaRect,
  fit: 'contain' | 'cover',
  focalPoint?: MediaFocalInput,
  kenBurns?: KenBurnsOptions
): DrawMediaRect {
  if (!isDrawableSource(source) || srcW <= 0 || srcH <= 0 || box.w <= 0 || box.h <= 0) {
    return box;
  }

  const prevFilter = ctx.filter;
  ctx.filter = 'none';

  const srcRatio = srcW / srcH;
  const boxRatio = box.w / box.h;
  const fx =
    typeof focalPoint?.x === 'number' && Number.isFinite(focalPoint.x)
      ? Math.max(0, Math.min(1, focalPoint.x))
      : 0.5;
  const fy =
    typeof focalPoint?.y === 'number' && Number.isFinite(focalPoint.y)
      ? Math.max(0, Math.min(1, focalPoint.y))
      : 0.5;

  let drawn: DrawMediaRect;

  if (fit === 'contain') {
    let drawW = box.w;
    let drawH = box.h;
    if (srcRatio > boxRatio) {
      drawH = box.w / srcRatio;
    } else {
      drawW = box.h * srcRatio;
    }
    const drawX = box.x + (box.w - drawW) / 2;
    const drawY = box.y + (box.h - drawH) / 2;
    if (kenBurns) {
      const p = Math.max(0, Math.min(1, Number.isFinite(kenBurns.progress) ? kenBurns.progress : 0));
      const eased = p * p * (3 - 2 * p);
      const z0 = Math.max(1, Math.min(1.18, kenBurns.zoomFrom ?? 1.0));
      const z1 = Math.max(1, Math.min(1.18, kenBurns.zoomTo ?? 1.08));
      const scale = z0 + (z1 - z0) * eased;
      const sw = drawW * scale;
      const sh = drawH * scale;
      const sx = box.x + (box.w - sw) / 2;
      const sy = box.y + (box.h - sh) / 2;
      ctx.drawImage(source, sx, sy, sw, sh);
      drawn = { x: sx, y: sy, w: sw, h: sh };
    } else {
      ctx.drawImage(source, drawX, drawY, drawW, drawH);
      drawn = { x: drawX, y: drawY, w: drawW, h: drawH };
    }
  } else {
    const crop = computeKenBurnsCrop(srcW, srcH, box.w, box.h, fx, fy, kenBurns);
    ctx.drawImage(
      source,
      crop.cropX,
      crop.cropY,
      crop.cropW,
      crop.cropH,
      box.x,
      box.y,
      box.w,
      box.h
    );
    drawn = box;
  }

  ctx.filter = prevFilter;
  return drawn;
}
