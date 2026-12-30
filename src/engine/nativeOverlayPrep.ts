import { Scene, VideoFormat } from '../types';
import { buildSceneTimings } from './timeline';
import { SubtitlePreset, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import {
  NativeOverlayAnimationSpec,
  buildAnimatedSubtitleOverlaySpecs,
  resolveNativeOverlayAnimation,
} from './nativeOverlayAnimation';

export type OverlayPositionPreset = 'top' | 'center' | 'bottom';

export interface NativeOverlayItemSpec {
  id: string;
  text: string;
  startMs: number;
  endMs: number;
  /** Normalized center X position (0 = left edge, 1 = right edge) */
  centerX: number;
  /** Normalized center Y position (0 = top edge, 1 = bottom edge) */
  centerY: number;
  /** Target font size in output video pixel space (e.g. 1080p) */
  fontSize?: number;
  textColor?: string;
  boxColor?: string;
  boxOpacity?: number;
  strokeColor?: string;
  uppercase?: boolean;
  positionPreset?: OverlayPositionPreset;
  maxWidthRatio?: number;
  kind?: 'text' | 'subtitle';
  /** Optional GPU OverlaySettings animation metadata (v1.0.61) */
  animation?: NativeOverlayAnimationSpec;
  /** Optional word-level highlight metadata for karaoke/animated subtitles */
  words?: string[];
  highlightWordIndex?: number;
  highlightColor?: string;
  highlightPreset?: SubtitlePreset;
}

export interface NativeOverlayLayoutMetrics {
  outputWidth: number;
  outputHeight: number;
  fontSizePx: number;
  maxTextWidthPx: number;
  boxPadXPx: number;
  boxPadYPx: number;
  safeCenterX: number;
  safeCenterY: number;
  safeMaxWidthRatio: number;
}

export interface PreparedOverlayMeta {
  id: string;
  text: string;
  startMs: number;
  endMs: number;
  centerX: number;
  centerY: number;
  widthRatio: number;
  heightRatio: number;
  pixelWidth: number;
  pixelHeight: number;
  byteSize: number;
  kind: 'text' | 'subtitle';
  animation?: NativeOverlayAnimationSpec;
}

export interface PrepareOverlaysSequentialOptions {
  overlays: NativeOverlayItemSpec[];
  outputWidth: number;
  outputHeight: number;
  hasBottomWaveform?: boolean;
  signal?: AbortSignal;
  /**
   * Called right after each PNG is encoded so the caller can stream it to native cache
   * and immediately drop the base64 reference from JS heap (2 GB RAM tablet safety).
   */
  onOverlayEncoded: (meta: PreparedOverlayMeta, pngBase64: string) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

export interface PrepareOverlaysResult {
  preparedCount: number;
  skippedCount: number;
  totalPngBytes: number;
  prepElapsedMs: number;
  items: PreparedOverlayMeta[];
}

export interface OverlayDurationComparison {
  phase1BaselineMs: number;
  phase2ElapsedMs: number;
  deltaMs: number;
  deltaPercent: number;
}

const DEFAULT_FONT_STACK =
  '"Plus Jakarta Sans", "DM Sans", "Roboto", "Noto Sans", system-ui, -apple-system, sans-serif';

export function clampNormalizedRatio(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0.02, Math.min(0.98, value));
}

export function normalizeTurkishDisplayText(text: string, uppercase?: boolean): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return uppercase ? cleaned.toLocaleUpperCase('tr-TR') : cleaned;
}

export function computeOverlayDurationComparison(
  phase2ElapsedMs: number,
  phase1BaselineMs?: number | null
): OverlayDurationComparison | null {
  if (
    !Number.isFinite(phase1BaselineMs) ||
    !phase1BaselineMs ||
    phase1BaselineMs <= 0 ||
    !Number.isFinite(phase2ElapsedMs) ||
    phase2ElapsedMs <= 0
  ) {
    return null;
  }
  const deltaMs = Math.round(phase2ElapsedMs - phase1BaselineMs);
  const deltaPercent = Math.round((deltaMs / phase1BaselineMs) * 1000) / 10;
  return {
    phase1BaselineMs: Math.round(phase1BaselineMs),
    phase2ElapsedMs: Math.round(phase2ElapsedMs),
    deltaMs,
    deltaPercent,
  };
}

/**
 * Computes safe-area proportional position and scaled typography matching
 * src/subtitles/subtitleRenderer.ts across both 16:9 and 9:16 video outputs.
 */
export function computeOverlaySafeLayout(options: {
  outputWidth: number;
  outputHeight: number;
  fontSize?: number;
  centerX?: number;
  centerY?: number;
  positionPreset?: OverlayPositionPreset;
  hasBottomWaveform?: boolean;
  maxWidthRatio?: number;
}): NativeOverlayLayoutMetrics {
  const outputWidth = Math.max(320, Math.round(options.outputWidth || 1280));
  const outputHeight = Math.max(320, Math.round(options.outputHeight || 720));
  const isPortrait = outputHeight > outputWidth;

  // Match preview reference scale (1080x1920 or 1920x1080) proportionally
  const refWidth = isPortrait ? 1080 : 1920;
  const refHeight = isPortrait ? 1920 : 1080;
  const scale = Math.min(outputWidth / refWidth, outputHeight / refHeight);

  const baseFont = Number.isFinite(options.fontSize) ? Number(options.fontSize) : isPortrait ? 50 : 44;
  const clampedRefFont = Math.max(24, Math.min(100, baseFont));
  const fontSizePx = Math.max(16, Math.round(clampedRefFont * scale));

  // Keep inside Shorts/Reels/YouTube safe margins (matching subtitleRenderer 0.78 width rule)
  const requestedWidthRatio = Number.isFinite(options.maxWidthRatio)
    ? Number(options.maxWidthRatio)
    : isPortrait
      ? 0.8
      : 0.78;
  const safeMaxWidthRatio = Math.max(0.35, Math.min(0.9, requestedWidthRatio));
  const maxTextWidthPx = Math.round(outputWidth * safeMaxWidthRatio);

  const boxPadXPx = Math.max(12, Math.round(fontSizePx * 0.42));
  const boxPadYPx = Math.max(8, Math.round(fontSizePx * 0.24));

  const safeCenterX = clampNormalizedRatio(options.centerX ?? 0.5, 0.5);

  let safeCenterY: number;
  if (typeof options.centerY === 'number' && Number.isFinite(options.centerY)) {
    safeCenterY = clampNormalizedRatio(options.centerY, 0.82);
  } else {
    const preset: OverlayPositionPreset = options.positionPreset ?? 'bottom';
    if (preset === 'top') {
      const topOffsetRef = isPortrait ? 210 : 112;
      safeCenterY = clampNormalizedRatio(topOffsetRef / refHeight, 0.12);
    } else if (preset === 'center') {
      safeCenterY = 0.5;
    } else {
      const bottomClearanceRef = options.hasBottomWaveform
        ? isPortrait
          ? 345
          : 220
        : isPortrait
          ? 290
          : 138;
      safeCenterY = clampNormalizedRatio((refHeight - bottomClearanceRef) / refHeight, 0.84);
    }
  }

  return {
    outputWidth,
    outputHeight,
    fontSizePx,
    maxTextWidthPx,
    boxPadXPx,
    boxPadYPx,
    safeCenterX,
    safeCenterY,
    safeMaxWidthRatio,
  };
}

/**
 * Wraps text into at most maxLines lines cleanly on word boundaries,
 * breaking long single words only when needed so nothing clips off-screen.
 */
export function wrapTextLinesForMeasure(
  text: string,
  maxWidthPx: number,
  measureWidth: (s: string) => number,
  maxLines = 3
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measureWidth(candidate) <= maxWidthPx || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        break;
      }
    }
  }

  if (current && lines.length < maxLines) {
    // Append remaining words if we stopped early
    const consumedCount = lines.join(' ').split(/\s+/).filter(Boolean).length;
    const restWords = words.slice(consumedCount);
    lines.push(restWords.join(' '));
  }

  return lines.slice(0, maxLines);
}

/**
 * Extracts timed simple text & subtitle overlays from the current project timeline
 * within [clipStartMs, clipEndMs], shifted so startMs=0 aligns with clip start.
 */
export function collectSimpleTimelineOverlays(params: {
  scenes: Scene[];
  subtitles: SubtitleSegment[];
  subtitleStyle: SubtitleStyle;
  clipStartMs: number;
  clipEndMs: number;
  hasBottomWaveform?: boolean;
  maxOverlays?: number;
}): NativeOverlayItemSpec[] {
  const {
    scenes,
    subtitles,
    subtitleStyle,
    clipStartMs,
    clipEndMs,
    hasBottomWaveform = false,
    maxOverlays = 40,
  } = params;

  const clipDurationMs = Math.max(0, clipEndMs - clipStartMs);
  if (clipDurationMs <= 0) return [];

  const collected: NativeOverlayItemSpec[] = [];

  // 1) Animated / word-highlighted subtitle slices (honoring global sync offset + enabled toggle)
  if (subtitleStyle.enabled && subtitles.length > 0) {
    const subBudget = Math.max(8, Math.min(maxOverlays, Math.round(maxOverlays * 0.85)));
    const animatedSubs = buildAnimatedSubtitleOverlaySpecs({
      subtitles,
      subtitleStyle,
      clipStartMs,
      clipEndMs,
      maxSlices: subBudget,
    });
    const centerY =
      subtitleStyle.positionY === 'top'
        ? 0.14
        : subtitleStyle.positionY === 'center'
          ? 0.5
          : hasBottomWaveform
            ? 0.78
            : 0.84;

    for (const sub of animatedSubs) {
      collected.push({
        id: sub.id,
        text: sub.text,
        words: sub.words,
        highlightWordIndex: sub.highlightWordIndex,
        highlightColor: sub.highlightColor,
        highlightPreset: sub.highlightPreset,
        startMs: sub.startMs,
        endMs: sub.endMs,
        centerX: 0.5,
        centerY,
        fontSize: subtitleStyle.fontSize || 50,
        textColor: subtitleStyle.textColor || '#FFFFFF',
        boxColor: subtitleStyle.boxColor || '#0F172A',
        boxOpacity: subtitleStyle.preset === 'clean_bar' ? 0.84 : 0.68,
        strokeColor: '#05070A',
        uppercase: subtitleStyle.preset === 'shorts_bold',
        positionPreset: subtitleStyle.positionY,
        kind: 'subtitle',
        animation: sub.animation,
      });
    }
  }

  // 2) Scene title overlays placed near top safe area with GPU entrance/exit animation
  if (scenes.length > 0) {
    const timings = buildSceneTimings(scenes);
    for (let i = 0; i < timings.length; i++) {
      const timing = timings[i];
      const sceneTitle = (timing.scene.title || '').trim();
      if (!sceneTitle) continue;

      const absStartMs = Math.round(timing.start * 1000);
      const absEndMs = Math.round(timing.end * 1000);
      if (absEndMs <= clipStartMs || absStartMs >= clipEndMs) continue;

      const relStart = Math.max(0, absStartMs - clipStartMs);
      const relEnd = Math.min(clipDurationMs, absEndMs - clipStartMs);
      const ovDurMs = relEnd - relStart;
      if (ovDurMs < 250) continue;

      collected.push({
        id: `txt_${i}_${timing.scene.id || 'scene'}`,
        text: sceneTitle,
        startMs: relStart,
        endMs: relEnd,
        centerX: 0.5,
        centerY: 0.14,
        fontSize: 44,
        textColor: '#FFFFFF',
        boxColor: '#0B1220',
        boxOpacity: 0.76,
        strokeColor: '#05070A',
        uppercase: false,
        positionPreset: 'top',
        kind: 'text',
        animation: resolveNativeOverlayAnimation({
          kind: 'text',
          durationMs: ovDurMs,
          motionStyle: timing.scene.motionStyle,
          textAnimation: timing.scene.textAnimation,
        }),
      });
    }
  }

  return collected
    .sort((a, b) => a.startMs - b.startMs || (a.kind === 'subtitle' ? -1 : 1))
    .slice(0, maxOverlays);
}

/**
 * Generates timed Turkish sample overlays exercising all Turkish characters
 * (ğ, ş, ı, İ, ö, ü, ç) across top, center, and bottom safe areas.
 */
export function buildPhase2SampleTurkishOverlays(
  clipDurationMs: number,
  format: VideoFormat
): NativeOverlayItemSpec[] {
  const duration = Math.max(1500, Math.round(clipDurationMs));
  const isPortrait = format === '9:16';

  const t1End = Math.min(duration, Math.round(duration * 0.34));
  const t2Start = Math.max(0, Math.round(duration * 0.2));
  const t2End = Math.min(duration, Math.round(duration * 0.68));
  const t3Start = Math.max(0, Math.round(duration * 0.56));
  const t3End = duration;

  const items: NativeOverlayItemSpec[] = [
    {
      id: 'sample_tr_top',
      text: 'Wero Studio · Önizleme Başlığı',
      startMs: 0,
      endMs: Math.max(600, t1End),
      centerX: 0.5,
      centerY: isPortrait ? 0.13 : 0.14,
      fontSize: isPortrait ? 44 : 40,
      textColor: '#F8FAFC',
      boxColor: '#082F49',
      boxOpacity: 0.84,
      strokeColor: '#020617',
      positionPreset: 'top',
      kind: 'text',
    },
    {
      id: 'sample_tr_mid',
      text: 'Türkçe: ğ ş ı İ ö ü ç — Güçlü ve Şeffaf!',
      startMs: t2Start,
      endMs: Math.max(t2Start + 600, t2End),
      centerX: 0.5,
      centerY: 0.5,
      fontSize: isPortrait ? 46 : 44,
      textColor: '#FDE047',
      boxColor: '#0F172A',
      boxOpacity: 0.82,
      strokeColor: '#05070A',
      positionPreset: 'center',
      kind: 'text',
    },
    {
      id: 'sample_tr_bottom',
      text: 'İşte çağdaş altyazı testi: ölçülen hız ve net görüntü.',
      startMs: t3Start,
      endMs: Math.max(t3Start + 600, t3End),
      centerX: 0.5,
      centerY: isPortrait ? 0.82 : 0.84,
      fontSize: isPortrait ? 48 : 42,
      textColor: '#FFFFFF',
      boxColor: '#0F172A',
      boxOpacity: 0.84,
      strokeColor: '#05070A',
      positionPreset: 'bottom',
      kind: 'subtitle',
    },
  ];

  return items.filter((item) => item.endMs > item.startMs);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function hexToRgbaSafe(hex: string, alpha: number): string {
  const clean = (hex || '#0F172A').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) {
    return `rgba(15, 23, 42, ${alpha})`;
  }
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function sanitizeOverlayId(rawId: string, idx: number): string {
  const cleaned = (rawId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  return cleaned || `ov_${idx}`;
}

function blobToBase64NoPrefix(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Overlay PNG base64 kodlanamadı.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToPngBase64(canvas: HTMLCanvasElement): Promise<{ base64: string; byteSize: number }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Overlay PNG oluşturulamadı.'));
          return;
        }
        blobToBase64NoPrefix(blob)
          .then((base64) => resolve({ base64, byteSize: blob.size }))
          .catch(reject);
      },
      'image/png'
    );
  });
}

/**
 * Renders transparent PNG bitmaps sequentially using ONE recycled canvas element.
 * Zeroes canvas width/height immediately after each overlay and in finally for
 * 2 GB RAM tablet safety.
 */
export async function prepareOverlayBitmapsSequential(
  options: PrepareOverlaysSequentialOptions
): Promise<PrepareOverlaysResult> {
  if (typeof document === 'undefined') {
    throw new Error('Overlay bitmap hazırlığı yalnızca tarayıcı/WebView ortamında çalışır.');
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const {
    overlays,
    outputWidth,
    outputHeight,
    hasBottomWaveform = false,
    signal,
    onOverlayEncoded,
    onProgress,
  } = options;

  // Brief non-blocking wait so custom Turkish-capable fonts are ready when available
  if (document.fonts && typeof document.fonts.ready?.then === 'function') {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 250)),
    ]);
  }

  const canvas = document.createElement('canvas');
  const items: PreparedOverlayMeta[] = [];
  let totalPngBytes = 0;
  let skippedCount = 0;

  try {
    for (let i = 0; i < overlays.length; i++) {
      if (signal?.aborted) {
        throw new Error('Overlay hazırlığı iptal edildi.');
      }

      const spec = overlays[i];
      const displayText = normalizeTurkishDisplayText(spec.text, spec.uppercase);
      if (!displayText || spec.endMs <= spec.startMs) {
        skippedCount += 1;
        onProgress?.(i + 1, overlays.length);
        continue;
      }

      const layout = computeOverlaySafeLayout({
        outputWidth,
        outputHeight,
        fontSize: spec.fontSize,
        centerX: spec.centerX,
        centerY: spec.centerY,
        positionPreset: spec.positionPreset,
        hasBottomWaveform,
        maxWidthRatio: spec.maxWidthRatio,
      });

      // Measure first on a tiny context (avoids allocating full-frame backing buffer)
      canvas.width = 4;
      canvas.height = 4;
      const measureCtx = canvas.getContext('2d');
      if (!measureCtx) {
        throw new Error('2D Canvas bağlamı oluşturulamadı.');
      }

      let fontSize = layout.fontSizePx;
      measureCtx.font = `800 ${fontSize}px ${DEFAULT_FONT_STACK}`;
      let lines = wrapTextLinesForMeasure(
        displayText,
        layout.maxTextWidthPx,
        (s) => measureCtx.measureText(s).width,
        3
      );

      // Gentle overflow guard: shrink if any single line exceeds safe width
      let maxLineW = Math.max(...lines.map((l) => measureCtx.measureText(l).width), 1);
      if (maxLineW > layout.maxTextWidthPx && fontSize > 18) {
        const shrink = Math.max(0.55, layout.maxTextWidthPx / maxLineW);
        fontSize = Math.max(16, Math.floor(fontSize * shrink));
        measureCtx.font = `800 ${fontSize}px ${DEFAULT_FONT_STACK}`;
        lines = wrapTextLinesForMeasure(
          displayText,
          layout.maxTextWidthPx,
          (s) => measureCtx.measureText(s).width,
          3
        );
        maxLineW = Math.max(...lines.map((l) => measureCtx.measureText(l).width), 1);
      }

      const lineHeight = Math.round(fontSize * 1.32);
      const padX = Math.max(12, Math.round(fontSize * 0.44));
      const padY = Math.max(8, Math.round(fontSize * 0.26));
      const strokeW = Math.max(3, Math.round(fontSize * 0.14));
      const margin = Math.max(6, Math.round(fontSize * 0.22)); // room for shadow & anti-aliasing

      const boxW = Math.min(layout.outputWidth - 8, Math.ceil(maxLineW + padX * 2));
      const boxH = Math.ceil(lines.length * lineHeight + padY * 2);

      // Even dimensions help GL texture sampling & avoid half-pixel blur
      const rawCanvasW = Math.min(layout.outputWidth, boxW + margin * 2);
      const rawCanvasH = Math.min(layout.outputHeight, boxH + margin * 2);
      const canvasW = Math.max(8, rawCanvasW + (rawCanvasW % 2));
      const canvasH = Math.max(8, rawCanvasH + (rawCanvasH % 2));

      canvas.width = canvasW;
      canvas.height = canvasH;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('2D Canvas çizim bağlamı alınamadı.');
      }

      ctx.clearRect(0, 0, canvasW, canvasH);
      ctx.font = `800 ${fontSize}px ${DEFAULT_FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;

      const boxX = (canvasW - boxW) / 2;
      const boxY = (canvasH - boxH) / 2;
      const radius = Math.min(26, Math.round(fontSize * 0.42));

      // High-contrast protective pill backdrop (safe on bright or dark video frames)
      const opacity = typeof spec.boxOpacity === 'number' ? spec.boxOpacity : 0.78;
      if (opacity > 0.01) {
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
        ctx.shadowBlur = Math.max(4, Math.round(fontSize * 0.2));
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = hexToRgbaSafe(spec.boxColor || '#0F172A', opacity);
        drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, radius);
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = Math.max(1.5, Math.round(fontSize * 0.035));
        drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, radius);
        ctx.stroke();
        ctx.restore();
      }

      const startTextY = boxY + padY + lineHeight / 2;
      const strokeColor = spec.strokeColor || '#05070A';
      const fillColor = spec.textColor || '#FFFFFF';
      const activeIdx =
        typeof spec.highlightWordIndex === 'number' && spec.highlightWordIndex >= 0
          ? spec.highlightWordIndex
          : -1;
      const highlightWords =
        activeIdx >= 0 && Array.isArray(spec.words) && spec.words.length > 0 ? spec.words : null;
      const activeColor = spec.highlightColor || '#FACC15';
      const hlPreset = spec.highlightPreset || 'shorts_bold';

      if (highlightWords) {
        // Draw word-by-word karaoke highlight onto the single recycled canvas
        const spaceW = ctx.measureText(' ').width * 1.15;
        let globalWordCursor = 0;
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          const y = startTextY + lineIdx * lineHeight;
          const lineWords = lines[lineIdx].split(/\s+/).filter(Boolean);
          const widths = lineWords.map((w) => ctx.measureText(w).width);
          const padExtra = hlPreset === 'box_highlight' ? fontSize * 0.28 : 0;
          const totalLineW = widths.reduce((sum, w, idx) => {
            const isAct = globalWordCursor + idx === activeIdx;
            return sum + w + (isAct ? padExtra : 0) + (idx > 0 ? spaceW : 0);
          }, 0);
          let cursorX = (canvasW - totalLineW) / 2;

          for (let wi = 0; wi < lineWords.length; wi++) {
            const word = lineWords[wi];
            const wWidth = widths[wi];
            const isActive = globalWordCursor === activeIdx;
            const slotW = wWidth + (isActive ? padExtra : 0);
            const wordCenterX = cursorX + slotW / 2;

            ctx.save();
            if (isActive && hlPreset === 'box_highlight') {
              ctx.fillStyle = activeColor;
              drawRoundedRectPath(
                ctx,
                cursorX - fontSize * 0.06,
                y - fontSize * 0.62,
                slotW + fontSize * 0.12,
                fontSize * 1.24,
                Math.min(18, Math.round(fontSize * 0.3))
              );
              ctx.fill();
              ctx.fillStyle = '#0B0F17';
              ctx.fillText(word, wordCenterX, y);
            } else {
              if (isActive && hlPreset === 'neon_pop') {
                ctx.shadowColor = activeColor;
                ctx.shadowBlur = Math.max(8, Math.round(fontSize * 0.35));
              }
              ctx.strokeStyle = strokeColor;
              ctx.lineWidth = isActive ? Math.round(strokeW * 1.15) : strokeW;
              ctx.strokeText(word, wordCenterX, y);
              ctx.fillStyle = isActive ? activeColor : fillColor;
              ctx.fillText(word, wordCenterX, y);
            }
            ctx.restore();

            cursorX += slotW + spaceW;
            globalWordCursor += 1;
          }
        }
      } else {
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          const y = startTextY + lineIdx * lineHeight;
          const line = lines[lineIdx];

          ctx.save();
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = strokeW;
          ctx.strokeText(line, canvasW / 2, y);
          ctx.fillStyle = fillColor;
          ctx.fillText(line, canvasW / 2, y);
          ctx.restore();
        }
      }

      const { base64, byteSize } = await canvasToPngBase64(canvas);

      // Immediately release backing store after encoding this single overlay
      canvas.width = 0;
      canvas.height = 0;

      const meta: PreparedOverlayMeta = {
        id: sanitizeOverlayId(spec.id, i),
        text: displayText,
        startMs: Math.max(0, Math.round(spec.startMs)),
        endMs: Math.max(Math.round(spec.startMs) + 100, Math.round(spec.endMs)),
        centerX: layout.safeCenterX,
        centerY: layout.safeCenterY,
        widthRatio: canvasW / layout.outputWidth,
        heightRatio: canvasH / layout.outputHeight,
        pixelWidth: canvasW,
        pixelHeight: canvasH,
        byteSize,
        kind: spec.kind || 'text',
        animation: spec.animation,
      };

      await onOverlayEncoded(meta, base64);
      items.push(meta);
      totalPngBytes += byteSize;
      onProgress?.(i + 1, overlays.length);
    }
  } finally {
    // Guarantee zeroed canvas memory even on error or abort
    canvas.width = 0;
    canvas.height = 0;
  }

  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    preparedCount: items.length,
    skippedCount,
    totalPngBytes,
    prepElapsedMs: Math.max(1, Math.round(finishedAt - startedAt)),
    items,
  };
}
