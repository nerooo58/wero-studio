import {
  BackgroundMotion,
  MotionStyle,
  OutputLanguage,
  TextAnimation,
  ThemePalette,
  VideoFormat,
} from '../types';
import {
  drawAnimatedTextLines,
  drawBackgroundMotionLayer,
  ScenePhaseInfo,
} from '../engine/animations';
import { getLuminance, hexToRgba } from '../engine/canvasHelpers';

export const FONT_DISPLAY = '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
export const FONT_BODY = '"DM Sans", system-ui, -apple-system, sans-serif';
export const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

export interface MediaAssetEntry {
  element: HTMLImageElement | HTMLVideoElement | CanvasImageSource;
  kind: 'image' | 'video';
  width: number;
  height: number;
  focalX?: number;
  focalY?: number;
}

export interface CapturedVideoSlotBox {
  mediaId: string;
  slotIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fit: 'contain' | 'cover';
  focalX: number;
  focalY: number;
  radius: number;
}

export interface SceneRenderContext {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  format: VideoFormat;
  outputLanguage?: OutputLanguage;
  isPortrait: boolean;
  palette: ThemePalette;
  localTime: number;
  duration: number;
  globalTime: number;
  showWaveform: boolean;
  mediaMap: Map<string, MediaAssetEntry>;
  phase: ScenePhaseInfo;
  motionStyle: MotionStyle;
  textAnimation: TextAnimation;
  backgroundMotion: BackgroundMotion;
  isExport?: boolean;
  suppressVideoSlotDraw?: boolean;
  onCaptureVideoSlotBox?: (slot: CapturedVideoSlotBox) => void;
}

export function drawSceneText(
  sctx: SceneRenderContext,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  options?: {
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    maxLines?: number;
    delayFrac?: number;
  }
): number {
  return drawAnimatedTextLines(sctx.ctx, text, x, y, maxWidth, lineHeight, {
    align: options?.align,
    baseline: options?.baseline,
    maxLines: options?.maxLines,
    phase: sctx.phase,
    textAnimation: sctx.textAnimation,
    motionStyle: sctx.motionStyle,
    accentColor: sctx.palette.accent,
    delayFrac: options?.delayFrac,
  });
}

export function drawStudioBackground(
  sctx: SceneRenderContext,
  variant: 'grid' | 'radial' | 'minimal' = 'grid'
): void {
  const { ctx, width, height, palette, globalTime, backgroundMotion } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;

  // Clean base fill
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  // Restrained ambient moving radial wash
  const washX = width * (0.16 + Math.sin(globalTime * 0.28) * 0.08);
  const washY = height * (0.14 + Math.cos(globalTime * 0.22) * 0.07);
  const washAlpha = isLight ? 0.08 : 0.12;
  const grad1 = ctx.createRadialGradient(
    washX,
    washY,
    0,
    washX,
    washY,
    Math.max(width, height) * 0.6
  );
  grad1.addColorStop(0, hexToRgba(palette.accent, washAlpha));
  grad1.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.fillStyle = grad1;
  ctx.fillRect(0, 0, width, height);

  if (palette.secondaryAccent) {
    const wash2X = width * (0.84 - Math.sin(globalTime * 0.24) * 0.08);
    const wash2Y = height * (0.82 - Math.cos(globalTime * 0.2) * 0.07);
    const grad2 = ctx.createRadialGradient(
      wash2X,
      wash2Y,
      0,
      wash2X,
      wash2Y,
      Math.max(width, height) * 0.52
    );
    grad2.addColorStop(0, hexToRgba(palette.secondaryAccent, washAlpha * 0.72));
    grad2.addColorStop(1, hexToRgba(palette.secondaryAccent, 0));
    ctx.fillStyle = grad2;
    ctx.fillRect(0, 0, width, height);
  }

  if (variant === 'grid') {
    const step = sctx.isPortrait ? 90 : 96;
    const driftX = (globalTime * 14) % step;
    const driftY = (globalTime * 9) % step;
    ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.048 : 0.042);
    ctx.lineWidth = 1;

    ctx.beginPath();
    for (let x = -step + driftX; x < width + step; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = -step + driftY; y < height + step; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  } else if (variant === 'radial') {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const baseR = Math.min(width, height) * 0.28;
    ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.055 : 0.05);
    ctx.lineWidth = 1.5;
    for (let i = 1; i <= 3; i++) {
      const pulse = Math.sin(globalTime * 1.1 + i) * 14;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * i * 0.72 + pulse, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Optional live background motion layer (strictly behind content, never over user media)
  drawBackgroundMotionLayer(ctx, width, height, palette, backgroundMotion, globalTime);
}

export function drawCornerBrackets(sctx: SceneRenderContext, opacity = 0.28): void {
  const { ctx, width, height, palette, isPortrait, phase } = sctx;
  const pad = isPortrait ? 48 : 56;
  const len = (isPortrait ? 28 : 32) * (0.7 + 0.3 * phase.enterEased);

  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, opacity * (0.75 + 0.25 * phase.pulse));
  ctx.lineWidth = 2.5;

  // Top-left
  ctx.beginPath();
  ctx.moveTo(pad, pad + len);
  ctx.lineTo(pad, pad);
  ctx.lineTo(pad + len, pad);
  // Top-right
  ctx.moveTo(width - pad - len, pad);
  ctx.lineTo(width - pad, pad);
  ctx.lineTo(width - pad, pad + len);
  // Bottom-left
  ctx.moveTo(pad, height - pad - len);
  ctx.lineTo(pad, height - pad);
  ctx.lineTo(pad + len, height - pad);
  // Bottom-right
  ctx.moveTo(width - pad - len, height - pad);
  ctx.lineTo(width - pad, height - pad);
  ctx.lineTo(width - pad, height - pad - len);
  ctx.stroke();
  ctx.restore();
}

export function getWaveformSafeBottom(sctx: SceneRenderContext): number {
  if (!sctx.showWaveform) return sctx.isPortrait ? 235 : 64;
  return sctx.isPortrait ? 300 : 148;
}

export function getPortraitSafeBounds(sctx: SceneRenderContext): {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
} {
  if (!sctx.isPortrait) {
    const b = getWaveformSafeBottom(sctx);
    return {
      top: 56,
      right: 72,
      bottom: b,
      left: 72,
      width: sctx.width - 144,
      height: sctx.height - 56 - b,
    };
  }
  const top = 128;
  const left = 56;
  const right = 112;
  const bottom = getWaveformSafeBottom(sctx);
  return {
    top,
    right,
    bottom,
    left,
    width: Math.max(120, sctx.width - left - right),
    height: Math.max(200, sctx.height - top - bottom),
  };
}
