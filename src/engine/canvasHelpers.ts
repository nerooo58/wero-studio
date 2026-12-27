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

export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];

  const paragraphs = trimmed.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
        if (lines.length >= maxLines) break;
      }
    }
    if (lines.length < maxLines) {
      lines.push(current);
    } else {
      break;
    }
  }

  return lines.slice(0, maxLines);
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

  const lines = wrapTextLines(ctx, text, maxWidth, maxLines);
  if (lines.length === 0) return 0;

  ctx.textAlign = align;
  ctx.textBaseline = baseline;

  lines.forEach((line, index) => {
    ctx.fillText(line, x, y + index * lineHeight);
  });

  return lines.length * lineHeight;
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
