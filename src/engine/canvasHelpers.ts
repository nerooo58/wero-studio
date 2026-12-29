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

/**
 * Draws an uploaded image or video element WITHOUT any filter, tint, distortion, or modification.
 * Strictly preserves natural aspect ratio.
 */
export function drawUnmodifiedMedia(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  box: DrawMediaRect,
  fit: 'contain' | 'cover'
): DrawMediaRect {
  if (srcW <= 0 || srcH <= 0 || box.w <= 0 || box.h <= 0) {
    return box;
  }

  const prevFilter = ctx.filter;
  ctx.filter = 'none';

  const srcRatio = srcW / srcH;
  const boxRatio = box.w / box.h;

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
    ctx.drawImage(source, drawX, drawY, drawW, drawH);
    drawn = { x: drawX, y: drawY, w: drawW, h: drawH };
  } else {
    let cropW = srcW;
    let cropH = srcH;
    let cropX = 0;
    let cropY = 0;
    if (srcRatio > boxRatio) {
      cropW = srcH * boxRatio;
      cropX = (srcW - cropW) / 2;
    } else {
      cropH = srcW / boxRatio;
      cropY = (srcH - cropH) / 2;
    }
    ctx.drawImage(source, cropX, cropY, cropW, cropH, box.x, box.y, box.w, box.h);
    drawn = box;
  }

  ctx.filter = prevFilter;
  return drawn;
}
