import { CtaScene, ThemePalette } from '../../types';
import {
  drawRoundedRect,
  getContrastText,
  getLuminance,
  hexToRgba,
  wrapTextLines,
} from '../../engine/canvasHelpers';
import {
  clamp,
  easeInCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  easeOutQuint,
  progress,
} from '../../engine/easing';
export { easeInCubic, easeOutBack, easeOutQuint } from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import { renderCtaProTemplate } from './ctaProTemplates';
import { renderCtaStudioTemplate } from './ctaStudioTemplates';

/* ============================================================================
 *  MOTION GRAPHICS HELPERS (scoped exclusively to Kapanış / CTA)
 *  Canonical easing curves imported from ../../engine/easing above
 * ========================================================================== */

export function isLightPalette(palette: ThemePalette): boolean {
  return getLuminance(palette.background) > 0.56;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '#000000').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [0, 0, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function mixHex(a: string, b: string, t: number): string {
  const k = clamp(t);
  const [ar, ag, ab] = parseHexRgb(a);
  const [br, bg, bb] = parseHexRgb(b);
  const r = Math.round(ar + (br - ar) * k);
  const g = Math.round(ag + (bg - ag) * k);
  const bl = Math.round(ab + (bb - ab) * k);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl
    .toString(16)
    .padStart(2, '0')}`;
}

export function safeUpperTr(text: string): string {
  return (text || '').toLocaleUpperCase('tr-TR');
}

export function safeRadius(r: number, w: number, h: number): number {
  return Math.max(0, Math.min(r, Math.max(0, w) / 2, Math.max(0, h) / 2));
}

export function safeArcRadius(r: number): number {
  return Math.max(0.1, Number.isFinite(r) ? r : 0.1);
}

export function drawSafeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const sw = Math.max(0, w);
  const sh = Math.max(0, h);
  drawRoundedRect(ctx, x, y, sw, sh, safeRadius(r, sw, sh));
}

export function getMonogram(name: string): string {
  return (
    ((name || '').trim() || 'W')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toLocaleUpperCase('tr-TR') ?? '')
      .join('') || 'W'
  );
}

export interface SemanticColors {
  emerald: string;
  crimson: string;
  amber: string;
  gold: string;
  cyan: string;
  violet: string;
  slate: string;
}

export function getSemanticColors(palette: ThemePalette): SemanticColors {
  const light = isLightPalette(palette);
  return {
    emerald: light ? '#059669' : '#22C55E',
    crimson: light ? '#DC2626' : '#EF4444',
    amber: light ? '#D97706' : '#F59E0B',
    gold: light ? '#B45309' : '#FACC15',
    cyan: light ? '#0284C7' : '#38BDF8',
    violet: light ? '#7C3AED' : '#A78BFA',
    slate: light ? '#64748B' : '#94A3B8',
  };
}

export interface CtaAnimState {
  enterP: number;
  exitP: number;
  holdT: number;
  masterAlpha: number;
  exitLift: number;
  exitScale: number;
  isLight: boolean;
  safeBottomY: number;
  safeMarginBottom: number;
}

export function getCtaAnimState(sctx: SceneRenderContext, options?: { loopSeamless?: boolean }): CtaAnimState {
  const { localTime, duration, phase, palette, height } = sctx;
  const safeDur = Math.max(0.6, duration);
  const enterP = easeOutQuint(progress(localTime, 0, Math.min(0.8, safeDur * 0.34)));
  const exitRaw = clamp(phase.exitEased);
  const exitP = easeInCubic(exitRaw);
  const marginB = getWaveformSafeBottom(sctx);

  // Seamless loop keeps opacity vibrant right up to the cut
  const masterAlpha = options?.loopSeamless
    ? clamp(0.65 + phase.enterEased * 0.35)
    : clamp(phase.enterEased * 1.2) * (1 - exitP);

  return {
    enterP,
    exitP,
    holdT: sctx.globalTime,
    masterAlpha,
    exitLift: options?.loopSeamless ? 0 : -exitP * Math.min(44, height * 0.042),
    exitScale: options?.loopSeamless ? 1 + exitP * 0.06 : 1 - exitP * 0.04,
    isLight: isLightPalette(palette),
    safeBottomY: height - marginB,
    safeMarginBottom: marginB,
  };
}

export interface FittedTextLayout {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  font: string;
}

const loggedEmptyCtaWarnings = new Set<string>();
const MAX_LOGGED_EMPTY_CTA_WARNINGS = 128;

function warnEmptyCtaText(key: string, message: string): void {
  if (loggedEmptyCtaWarnings.has(key)) return;
  if (loggedEmptyCtaWarnings.size >= MAX_LOGGED_EMPTY_CTA_WARNINGS) {
    loggedEmptyCtaWarnings.clear();
  }
  loggedEmptyCtaWarnings.add(key);
  console.warn(`[WeroPlan] ${message}`);
}

export function fitTextLayout(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxFontSize: number,
  minFontSize: number,
  options: {
    weight?: number | string;
    family?: string;
    maxLines?: number;
    lineHeightRatio?: number;
    maxHeight?: number;
    warningContext?: string;
  } = {}
): FittedTextLayout {
  const weight = options.weight ?? 800;
  const family = options.family ?? FONT_DISPLAY;
  const maxLines = Math.max(1, options.maxLines ?? 2);
  const ratio = options.lineHeightRatio ?? 1.14;
  const safeMaxW = Math.max(24, maxWidth);
  const cleanText = (text || '').trim();

  if (!cleanText) {
    warnEmptyCtaText(
      `${options.warningContext || 'cta:fitTextLayout'}:empty`,
      `CTA şablon metni boş (${options.warningContext || 'fitTextLayout'}).`
    );
    return {
      lines: [],
      fontSize: minFontSize,
      lineHeight: minFontSize * ratio,
      font: `${weight} ${Math.round(minFontSize)}px ${family}`,
    };
  }

  let lo = Math.max(8, Math.floor(minFontSize));
  let hi = Math.max(lo, Math.round(maxFontSize));
  ctx.font = `${weight} ${lo}px ${family}`;
  let best: FittedTextLayout = {
    lines: wrapTextLines(ctx, cleanText, safeMaxW, maxLines),
    fontSize: lo,
    lineHeight: lo * ratio,
    font: `${weight} ${lo}px ${family}`,
  };

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const font = `${weight} ${mid}px ${family}`;
    ctx.font = font;
    const lines = wrapTextLines(ctx, cleanText, safeMaxW, maxLines + 2);
    const fitsLines = lines.length <= maxLines;
    const widest = lines.reduce((acc, ln) => Math.max(acc, ctx.measureText(ln).width), 0);
    const fitsWidth = widest <= safeMaxW * 1.01;
    const totalH = lines.length * mid * ratio;
    const fitsHeight = !options.maxHeight || totalH <= options.maxHeight;

    if (fitsLines && fitsWidth && fitsHeight) {
      best = { lines, fontSize: mid, lineHeight: mid * ratio, font };
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (best.lines.length > maxLines) {
    ctx.font = best.font;
    best.lines = wrapTextLines(ctx, cleanText, safeMaxW, maxLines);
  }
  return best;
}

export function drawFittedLines(
  ctx: CanvasRenderingContext2D,
  layout: FittedTextLayout,
  x: number,
  y: number,
  align: CanvasTextAlign = 'center',
  baseline: CanvasTextBaseline = 'middle'
): number {
  if (layout.lines.length === 0) return y;
  ctx.font = layout.font;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  const totalH = layout.lines.length * layout.lineHeight;
  let startY = y;
  if (baseline === 'middle') {
    startY = y - totalH / 2 + layout.lineHeight / 2;
  } else if (baseline === 'bottom') {
    startY = y - totalH + layout.lineHeight;
  }
  for (let i = 0; i < layout.lines.length; i++) {
    ctx.fillText(layout.lines[i], x, startY + i * layout.lineHeight);
  }
  return startY + (layout.lines.length - 1) * layout.lineHeight;
}

export function drawDiagonalSheen(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  sheenProgress: number,
  color: string,
  alpha = 0.22
): void {
  const sw = Math.max(0, w);
  const sh = Math.max(0, h);
  if (sw < 2 || sh < 2 || alpha <= 0.004) return;
  const bandW = Math.max(40, sw * 0.26);
  const cx = x - bandW + (sw + bandW * 2.2) * clamp(sheenProgress);
  ctx.save();
  drawSafeRoundRect(ctx, x, y, sw, sh, r);
  ctx.clip();
  const grad = ctx.createLinearGradient(cx - bandW * 0.5, y, cx + bandW * 0.5, y + sh * 0.55);
  grad.addColorStop(0, hexToRgba(color, 0));
  grad.addColorStop(0.42, hexToRgba(color, alpha * 0.6));
  grad.addColorStop(0.52, hexToRgba(color, alpha));
  grad.addColorStop(0.62, hexToRgba(color, alpha * 0.55));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, sw, sh);
  ctx.restore();
}

export function drawBorderBeam(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  beamPhase: number,
  color: string,
  lineWidth = 2.6
): void {
  const sw = Math.max(0, w);
  const sh = Math.max(0, h);
  if (sw < 8 || sh < 8) return;
  const perim = 2 * (sw + sh);
  const seg = Math.max(48, perim * 0.22);
  ctx.save();
  drawSafeRoundRect(ctx, x, y, sw, sh, r);
  ctx.strokeStyle = hexToRgba(color, 0.92);
  ctx.lineWidth = lineWidth;
  ctx.setLineDash([seg, Math.max(10, perim - seg)]);
  ctx.lineDashOffset = -beamPhase * perim;
  ctx.shadowColor = hexToRgba(color, 0.55);
  ctx.shadowBlur = 12;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

export function drawCtaSurface(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  palette: ThemePalette,
  options: {
    tintColor?: string;
    tintAlpha?: number;
    borderColor?: string;
    borderAlpha?: number;
    borderWidth?: number;
    elevation?: number;
    fillTopAlpha?: number;
    fillBottomAlpha?: number;
  } = {}
): void {
  const sw = Math.max(0, w);
  const sh = Math.max(0, h);
  if (sw < 2 || sh < 2) return;
  const light = isLightPalette(palette);
  const elev = options.elevation ?? 1;
  const baseTop = mixHex(
    palette.card,
    options.tintColor || '#FFFFFF',
    options.tintAlpha ?? (light ? 0.06 : 0.05)
  );
  const baseBot = mixHex(palette.card, palette.background, light ? 0.14 : 0.34);

  ctx.save();
  if (elev > 0) {
    ctx.shadowColor = hexToRgba('#000000', light ? 0.12 * elev : 0.44 * elev);
    ctx.shadowBlur = 24 * elev;
    ctx.shadowOffsetY = 12 * elev;
  }
  drawSafeRoundRect(ctx, x, y, sw, sh, r);
  const grad = ctx.createLinearGradient(x, y, x + sw * 0.25, y + sh);
  grad.addColorStop(0, hexToRgba(baseTop, options.fillTopAlpha ?? (light ? 0.96 : 0.92)));
  grad.addColorStop(1, hexToRgba(baseBot, options.fillBottomAlpha ?? (light ? 0.94 : 0.88)));
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();

  // Inner top highlight bevel
  ctx.save();
  drawSafeRoundRect(ctx, x + 1, y + 1, sw - 2, Math.max(1, sh - 2), Math.max(0, r - 1));
  ctx.clip();
  const bevel = ctx.createLinearGradient(x, y, x, y + Math.min(80, sh * 0.42));
  bevel.addColorStop(0, hexToRgba('#FFFFFF', light ? 0.56 : 0.11));
  bevel.addColorStop(1, hexToRgba('#FFFFFF', 0));
  ctx.fillStyle = bevel;
  ctx.fillRect(x, y, sw, Math.min(80, sh * 0.42));
  ctx.restore();

  // Rim stroke
  ctx.save();
  drawSafeRoundRect(ctx, x, y, sw, sh, r);
  ctx.strokeStyle = hexToRgba(
    options.borderColor || (light ? palette.text : '#FFFFFF'),
    options.borderAlpha ?? (light ? 0.12 : 0.14)
  );
  ctx.lineWidth = options.borderWidth ?? 1.6;
  ctx.stroke();
  ctx.restore();
}

export function drawCtaAtmosphere(
  sctx: SceneRenderContext,
  variant: 'grid' | 'radial' | 'minimal' = 'radial',
  accentOverride?: string
): void {
  drawStudioBackground(sctx, variant);
  const { ctx, width, height, palette, globalTime } = sctx;
  const light = isLightPalette(palette);
  const ac = accentOverride || palette.accent;

  ctx.save();
  const gx = width * (0.5 + Math.cos(globalTime * 0.3) * 0.12);
  const gy = height * (0.46 + Math.sin(globalTime * 0.26) * 0.08);
  const r = safeArcRadius(Math.max(width, height) * 0.54);
  const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
  g.addColorStop(0, hexToRgba(ac, light ? 0.1 : 0.14));
  g.addColorStop(0.52, hexToRgba(ac, light ? 0.028 : 0.045));
  g.addColorStop(1, hexToRgba(ac, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);

  // Subtle floating ambient bokeh particles
  for (let i = 0; i < 16; i++) {
    const seed = i * 83.1;
    const px = ((Math.sin(seed * 1.17) * 0.5 + 0.5) * width + Math.sin(globalTime * 0.25 + i) * 26 + width) % width;
    const py = ((Math.cos(seed * 0.89) * 0.5 + 0.5) * height - globalTime * (10 + (i % 4) * 3.5) + height * 4) % height;
    const rad = safeArcRadius(1.6 + (i % 3) * 1.3);
    const pulse = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(globalTime * 1.5 + i * 1.3));
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(i % 2 === 0 ? ac : palette.text, (light ? 0.08 : 0.15) * pulse);
    ctx.fill();
  }
  ctx.restore();
}

export function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  color: string,
  palette: ThemePalette,
  options: {
    fontSize?: number;
    dot?: boolean;
    dotColor?: string;
    filled?: boolean;
    uppercase?: boolean;
    alpha?: number;
    align?: 'center' | 'left' | 'right';
    height?: number;
    mono?: boolean;
  } = {}
): { w: number; h: number; x: number } {
  const raw = (text || '').trim();
  if (!raw) return { w: 0, h: 0, x: cx };
  const label = options.uppercase !== false ? safeUpperTr(raw) : raw;
  const light = isLightPalette(palette);
  const fz = options.fontSize ?? 16;
  const h = options.height ?? Math.round(fz * 2.15);
  const dot = options.dot ?? false;
  const family = options.mono ? FONT_MONO : FONT_DISPLAY;

  ctx.save();
  ctx.globalAlpha *= options.alpha ?? 1;
  ctx.font = `800 ${Math.round(fz)}px ${family}`;
  const textW = Math.min(Math.max(20, maxWidth - (dot ? 44 : 28)), ctx.measureText(label).width);
  const w = Math.max(h * 1.2, Math.min(maxWidth, textW + (dot ? 46 : 32)));
  const align = options.align ?? 'center';
  const x = align === 'left' ? cx : align === 'right' ? cx - w : cx - w / 2;
  const y = cy - h / 2;

  drawSafeRoundRect(ctx, x, y, w, h, h / 2);
  if (options.filled) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.fillStyle = hexToRgba(color, light ? 0.13 : 0.17);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(color, light ? 0.44 : 0.5);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  const textColor = options.filled ? getContrastText(color) : mixHex(color, palette.text, light ? 0.25 : 0.18);
  let tx = x + w / 2;
  if (dot) {
    ctx.beginPath();
    ctx.arc(x + 16, cy, safeArcRadius(Math.max(3.5, fz * 0.26)), 0, Math.PI * 2);
    ctx.fillStyle = options.dotColor || (options.filled ? textColor : color);
    ctx.fill();
    tx = x + 28 + (w - 36) / 2;
  }

  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, tx, cy + 0.5, Math.max(16, w - (dot ? 36 : 20)));
  ctx.restore();
  return { w, h, x };
}

export function drawGlowingCtaButton(
  sctx: SceneRenderContext,
  text: string,
  cx: number,
  cy: number,
  options: {
    scale?: number;
    maxWidth?: number;
    fontSize?: number;
    height?: number;
    color?: string;
    showPlayIcon?: boolean;
    sheenPhase?: number;
    pulse?: number;
  } = {}
): { w: number; h: number } {
  const label = (text || '').trim();
  if (!label) return { w: 0, h: 0 };
  const { ctx, palette, isPortrait, globalTime } = sctx;
  const btnColor = options.color || palette.accent;
  const fz = options.fontSize ?? (isPortrait ? 28 : 26);
  const h = options.height ?? (isPortrait ? 82 : 72);
  const maxW = options.maxWidth ?? (isPortrait ? 520 : 460);
  const iconSpace = options.showPlayIcon ? 34 : 0;

  ctx.save();
  ctx.font = `800 ${Math.round(fz)}px ${FONT_DISPLAY}`;
  const rawTW = ctx.measureText(label).width;
  const w = Math.max(h * 2.6, Math.min(maxW, rawTW + 92 + iconSpace));
  const sc = (options.scale ?? 1) * (options.pulse ?? 1 + Math.sin(globalTime * 2.8) * 0.018);

  ctx.translate(cx, cy);
  ctx.scale(sc, sc);

  // Soft outer button glow
  ctx.save();
  ctx.shadowColor = hexToRgba(btnColor, 0.52);
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  drawSafeRoundRect(ctx, -w / 2, -h / 2, w, h, h / 2);
  const bg = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  bg.addColorStop(0, mixHex(btnColor, '#FFFFFF', 0.22));
  bg.addColorStop(0.55, btnColor);
  bg.addColorStop(1, mixHex(btnColor, '#000000', 0.14));
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();

  // Inner top rim highlight
  drawSafeRoundRect(ctx, -w / 2 + 1.5, -h / 2 + 1.5, w - 3, h - 3, h / 2 - 1.5);
  ctx.strokeStyle = hexToRgba('#FFFFFF', 0.34);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Diagonal traveling sheen
  const sheenP = options.sheenPhase ?? (((globalTime * 0.48) % 1.9) - 0.2);
  drawDiagonalSheen(ctx, -w / 2, -h / 2, w, h, h / 2, sheenP, '#FFFFFF', 0.34);

  const textCol = getContrastText(btnColor);
  if (options.showPlayIcon) {
    const ix = -Math.min(rawTW, w - 110) / 2 - 18;
    ctx.fillStyle = textCol;
    ctx.beginPath();
    ctx.moveTo(ix - 7, -10);
    ctx.lineTo(ix + 10, 0);
    ctx.lineTo(ix - 7, 10);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = textCol;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, options.showPlayIcon ? 14 : 0, 1, Math.max(40, w - 58 - iconSpace));
  ctx.restore();
  return { w, h };
}

export function drawAvatarEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  channelName: string,
  palette: ThemePalette,
  options: {
    ringColor?: string;
    ringProgress?: number;
    verified?: boolean;
    borderWidth?: number;
    accentColor?: string;
  } = {}
): void {
  const rad = safeArcRadius(r);
  const ac = options.accentColor || palette.accent;

  ctx.save();
  ctx.translate(cx, cy);

  // Subtle ambient halo
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(rad + 12), 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(ac, 0.14);
  ctx.fill();

  // Animated border ring
  if (options.ringProgress !== undefined) {
    ctx.beginPath();
    ctx.arc(0, 0, safeArcRadius(rad + 6), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(options.ringProgress));
    ctx.strokeStyle = options.ringColor || ac;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  ctx.save();
  ctx.shadowColor = hexToRgba(ac, 0.48);
  ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.arc(0, 0, rad, 0, Math.PI * 2);
  const g = ctx.createLinearGradient(-rad, -rad, rad, rad);
  g.addColorStop(0, mixHex(ac, '#FFFFFF', 0.25));
  g.addColorStop(1, mixHex(ac, '#0F172A', 0.2));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();

  ctx.lineWidth = options.borderWidth ?? 4;
  ctx.strokeStyle = palette.background;
  ctx.beginPath();
  ctx.arc(0, 0, rad, 0, Math.PI * 2);
  ctx.stroke();

  ctx.font = `900 ${Math.round(rad * 0.78)}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(ac);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(getMonogram(channelName), 0, rad * 0.04);

  // Crisp verified checkmark medallion
  if (options.verified) {
    const vx = rad * 0.72;
    const vy = rad * 0.7;
    const vr = safeArcRadius(Math.max(14, rad * 0.24));
    ctx.beginPath();
    ctx.arc(vx, vy, vr, 0, Math.PI * 2);
    ctx.fillStyle = '#22C55E';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = palette.background;
    ctx.stroke();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(2.5, vr * 0.2);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(vx - vr * 0.36, vy + vr * 0.02);
    ctx.lineTo(vx - vr * 0.06, vy + vr * 0.3);
    ctx.lineTo(vx + vr * 0.4, vy - vr * 0.26);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawCornerTicks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
  lineWidth = 2.6
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  const corners: [number, number, number, number][] = [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * len, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * len);
    ctx.stroke();
  }
  ctx.restore();
}

function drawEndScreenSlot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  badge: string,
  palette: ThemePalette,
  holdT: number,
  phaseOffset = 0
): void {
  const light = isLightPalette(palette);
  drawCtaSurface(ctx, x, y, w, h, 24, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.05,
    borderColor: palette.accent,
    borderAlpha: 0.48,
    borderWidth: 2.2,
    elevation: 1.25,
  });

  // Subtle dashed inner safe-zone rectangle (YouTube End Screen placement guide)
  ctx.save();
  ctx.setLineDash([12, 10]);
  ctx.lineDashOffset = -holdT * 18;
  drawSafeRoundRect(ctx, x + 16, y + 16, w - 32, h - 32, 16);
  ctx.strokeStyle = hexToRgba(palette.accent, light ? 0.36 : 0.42);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  drawCornerTicks(ctx, x - 4, y - 4, w + 8, h + 8, 22, palette.accent, 3);

  // Center translucent play medallion
  const mcx = x + w / 2;
  const mcy = y + h / 2 - 12;
  const mr = safeArcRadius(Math.min(44, Math.min(w, h) * 0.16));
  const pulse = 1 + Math.sin(holdT * 2.6 + phaseOffset) * 0.06;
  ctx.save();
  ctx.translate(mcx, mcy);
  ctx.scale(pulse, pulse);
  ctx.beginPath();
  ctx.arc(0, 0, mr, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(palette.accent, 0.18);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.65);
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.moveTo(-mr * 0.24, -mr * 0.34);
  ctx.lineTo(mr * 0.38, 0);
  ctx.lineTo(-mr * 0.24, mr * 0.34);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.font = `700 ${Math.max(15, Math.round(Math.min(w, h) * 0.055))}px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mcx, y + h / 2 + mr + 28, w - 56);

  drawPill(ctx, badge, x + 28, y + 36, w * 0.56, palette.accent, palette, {
    align: 'left',
    fontSize: 13,
    height: 28,
    dot: true,
  });

  const sp = ((holdT * 0.34 + phaseOffset * 0.3) % 1.9) - 0.2;
  drawDiagonalSheen(ctx, x, y, w, h, 24, sp, '#FFFFFF', light ? 0.34 : 0.15);
}

export function drawBellVector(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  swingAngle: number,
  waveAlpha: number
): void {
  ctx.save();
  ctx.translate(x, y);

  // Radiating soundwave arcs on left & right of bell
  if (waveAlpha > 0.04) {
    ctx.strokeStyle = hexToRgba(color, waveAlpha);
    ctx.lineWidth = Math.max(2.5, size * 0.075);
    ctx.lineCap = 'round';
    [-1, 1].forEach((dir) => {
      for (let i = 0; i < 2; i++) {
        const rr = safeArcRadius(size * (0.72 + i * 0.24));
        ctx.beginPath();
        if (dir === 1) ctx.arc(0, -size * 0.08, rr, -0.55, 0.55);
        else ctx.arc(0, -size * 0.08, rr, Math.PI - 0.55, Math.PI + 0.55);
        ctx.globalAlpha = i === 0 ? 1 : 0.55;
        ctx.stroke();
      }
    });
    ctx.globalAlpha = 1;
  }

  ctx.rotate(swingAngle);
  // Top loop
  ctx.beginPath();
  ctx.arc(0, -size * 0.52, safeArcRadius(size * 0.11), 0, Math.PI * 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(3, size * 0.09);
  ctx.stroke();

  // Bell dome
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, -size * 0.14, safeArcRadius(size * 0.34), Math.PI, 0);
  ctx.lineTo(size * 0.48, size * 0.32);
  ctx.quadraticCurveTo(size * 0.52, size * 0.4, size * 0.42, size * 0.4);
  ctx.lineTo(-size * 0.42, size * 0.4);
  ctx.quadraticCurveTo(-size * 0.52, size * 0.4, -size * 0.48, size * 0.32);
  ctx.closePath();
  ctx.fill();

  // Highlight stripe
  ctx.strokeStyle = hexToRgba('#FFFFFF', 0.38);
  ctx.lineWidth = Math.max(2, size * 0.065);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, -size * 0.12, safeArcRadius(size * 0.22), Math.PI * 1.15, Math.PI * 1.52);
  ctx.stroke();

  // Clapper
  ctx.beginPath();
  ctx.arc(0, size * 0.48, safeArcRadius(size * 0.13), 0, Math.PI * 2);
  ctx.fillStyle = mixHex(color, '#FFFFFF', 0.28);
  ctx.fill();
  ctx.restore();
}

export function drawThumbsUpVector(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.fillStyle = hexToRgba(color, 0.22);
  ctx.lineWidth = Math.max(2.2, size * 0.09);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Cuff
  drawSafeRoundRect(ctx, -size * 0.46, -size * 0.06, size * 0.22, size * 0.46, 4);
  ctx.fill();
  ctx.stroke();
  // Hand & thumb silhouette
  ctx.beginPath();
  ctx.moveTo(-size * 0.22, -size * 0.04);
  ctx.lineTo(-size * 0.02, -size * 0.42);
  ctx.quadraticCurveTo(size * 0.12, -size * 0.44, size * 0.12, -size * 0.24);
  ctx.lineTo(size * 0.08, -size * 0.08);
  ctx.lineTo(size * 0.38, -size * 0.08);
  ctx.quadraticCurveTo(size * 0.48, -size * 0.08, size * 0.44, size * 0.06);
  ctx.lineTo(size * 0.36, size * 0.34);
  ctx.quadraticCurveTo(size * 0.32, size * 0.42, size * 0.2, size * 0.42);
  ctx.lineTo(-size * 0.22, size * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  rot = 0,
  alpha = 1
): void {
  if (size <= 0.5 || alpha <= 0.01) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha *= alpha;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? size : size * 0.24;
    const a = (i * Math.PI) / 4;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/* ============================================================================
 *  DISPATCHER — All 40 CTA Templates (Classic 1-10, Gaming 11-20, Pro 21-30, Studio 31-40)
 * ========================================================================== */

function hasAnyCtaText(scene: CtaScene): boolean {
  if (
    (scene.title || '').trim() ||
    (scene.subtitle || '').trim() ||
    (scene.channelName || '').trim() ||
    (scene.handle || '').trim() ||
    (scene.buttonText || '').trim()
  ) {
    return true;
  }
  if (scene.extraFields && typeof scene.extraFields === 'object') {
    for (const v of Object.values(scene.extraFields)) {
      if (typeof v === 'string' && v.trim()) return true;
    }
  }
  return false;
}

export function renderCtaTemplate(scene: CtaScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(40, scene.templateId || 1));
  if (!hasAnyCtaText(scene)) {
    const msg = `CTA sahnesi (#${id}, id=${scene.id}) görünür metin içermiyor.`;
    if (!Array.isArray(scene.warnings)) {
      scene.warnings = [msg];
    } else if (!scene.warnings.includes(msg)) {
      scene.warnings.push(msg);
    }
    warnEmptyCtaText(`cta:${scene.id}:${id}:all-empty`, msg);
  }
  if (id >= 21 && id <= 30) {
    renderCtaProTemplate(scene, sctx, id);
    return;
  }
  if (id >= 31 && id <= 40) {
    renderCtaStudioTemplate(scene, sctx, id);
    return;
  }
  switch (id) {
    case 1:
      ctaSubscribeCard(scene, sctx);
      break;
    case 2:
      ctaNextVideoSlots(scene, sctx);
      break;
    case 3:
      ctaBigChannelLines(scene, sctx);
      break;
    case 4:
      ctaRipplingRing(scene, sctx);
      break;
    case 5:
      ctaTopDropBanner(scene, sctx);
      break;
    case 6:
      ctaSplitClosing(scene, sctx);
      break;
    case 7:
      ctaScrollingMarquee(scene, sctx);
      break;
    case 8:
      ctaMinimalMonogram(scene, sctx);
      break;
    case 9:
      ctaClosingFrame(scene, sctx);
      break;
    case 10:
      ctaCommentBubble(scene, sctx);
      break;
    case 11:
      ctaCommentPollCard(scene, sctx);
      break;
    case 12:
      ctaWhichGamePoll(scene, sctx);
      break;
    case 13:
      ctaGamerBellBanner(scene, sctx);
      break;
    case 14:
      ctaCommunityLinksCard(scene, sctx);
      break;
    case 15:
      ctaCountdownNextClosing(scene, sctx);
      break;
    case 16:
      ctaPlayerCreditsRoll(scene, sctx);
      break;
    case 17:
      ctaThreeTakeawaysClosing(scene, sctx);
      break;
    case 18:
      ctaGuessYourScoreCard(scene, sctx);
      break;
    case 19:
      ctaDualVideoCenterLogo(scene, sctx);
      break;
    case 20:
      ctaShortsEnergyLoop(scene, sctx);
      break;
    default:
      ctaSubscribeCard(scene, sctx);
      break;
  }
}

/* ============================================================================
 *  1. ABONE OL KARTI — Creator Spotlight with Verified Crest & Action Trio
 * ========================================================================== */
function ctaSubscribeCard(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'grid');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.5;
  const cardW = Math.min(isPortrait ? width - 96 : 1080, width - 80);
  const cardH = isPortrait ? Math.min(820, usableH * 0.78) : Math.min(560, usableH * 0.8);
  const cardX = cx - cardW / 2;
  const cardY = cy - cardH / 2;
  const settle = easeOutBack(progress(localTime, 0, 0.7), 1.15);

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(cx, cy + anim.exitLift);
  ctx.scale(settle * anim.exitScale, settle * anim.exitScale);
  ctx.translate(-cx, -cy);

  drawCtaSurface(ctx, cardX, cardY, cardW, cardH, 34, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.09,
    borderColor: palette.accent,
    borderAlpha: 0.48,
    borderWidth: 2.4,
    elevation: 1.5,
  });
  drawBorderBeam(ctx, cardX, cardY, cardW, cardH, 34, anim.holdT * 0.14, palette.accent, 2.8);

  // Orbiting avatar crest
  const avR = isPortrait ? 74 : 68;
  const avY = cardY + avR + (isPortrait ? 64 : 52);
  drawAvatarEmblem(ctx, cx, avY, avR, scene.channelName, palette, {
    verified: true,
    ringProgress: anim.enterP,
  });

  // Channel name + handle
  const chLayout = fitTextLayout(ctx, scene.channelName || 'Wero Studio', cardW - 100, isPortrait ? 52 : 50, 26, {
    weight: 900,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, chLayout, cx, avY + avR + 48, 'center', 'middle');

  if (scene.handle.trim()) {
    drawPill(ctx, scene.handle, cx, avY + avR + 96, cardW * 0.7, palette.accent, palette, {
      mono: true,
      uppercase: false,
      fontSize: 16,
      height: 32,
    });
  }

  // Title message
  const titleLayout = fitTextLayout(
    ctx,
    scene.title || 'Yeni videoları kaçırmamak için aileye katıl!',
    cardW - 120,
    isPortrait ? 34 : 30,
    18,
    { weight: 600, family: FONT_BODY, maxLines: 2 }
  );
  ctx.fillStyle = palette.muted;
  drawFittedLines(ctx, titleLayout, cx, avY + avR + (scene.handle.trim() ? 156 : 128), 'center', 'middle');

  // Action trio: Like icon + Glowing Subscribe button + Ringing Bell icon
  const actionY = cardY + cardH - (isPortrait ? 104 : 84);
  const btnRes = drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx, actionY, {
    scale: easeOutBack(progress(localTime, 0.28, 0.56), 1.2),
    showPlayIcon: true,
  });

  const sideOffset = Math.min(cardW * 0.36, btnRes.w / 2 + (isPortrait ? 64 : 82));
  const showSides = cardW > btnRes.w + 150;
  if (showSides) {
    // Left Like button medallion
    const likePop = 1 + Math.sin(anim.holdT * 2.5) * 0.06;
    ctx.save();
    ctx.translate(cx - sideOffset, actionY);
    ctx.scale(likePop, likePop);
    ctx.beginPath();
    ctx.arc(0, 0, 32, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(palette.accent, anim.isLight ? 0.12 : 0.16);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
    ctx.lineWidth = 2;
    ctx.stroke();
    drawThumbsUpVector(ctx, 0, 1, 28, palette.accent);
    ctx.restore();

    // Right Bell medallion
    const bellSwing = Math.sin(anim.holdT * 6.5) * 0.16 * (0.5 + 0.5 * Math.sin(anim.holdT * 1.4));
    ctx.save();
    ctx.translate(cx + sideOffset, actionY);
    ctx.beginPath();
    ctx.arc(0, 0, 32, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(palette.accent, anim.isLight ? 0.12 : 0.16);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
    ctx.lineWidth = 2;
    ctx.stroke();
    drawBellVector(ctx, 0, 0, 26, palette.accent, bellSwing, Math.abs(bellSwing) * 4);
    ctx.restore();
  }

  const sp = ((anim.holdT * 0.36) % 2.1) - 0.25;
  drawDiagonalSheen(ctx, cardX, cardY, cardW, cardH, 34, sp, '#FFFFFF', anim.isLight ? 0.28 : 0.11);
  ctx.restore();
}

/* ============================================================================
 *  2. SONRAKİ VİDEO — YouTube End-Screen Friendly Dual Slots
 * ========================================================================== */
function ctaNextVideoSlots(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal');

  const cx = width * 0.5;
  const topY = isPortrait ? height * 0.08 : height * 0.08;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawPill(ctx, 'SIRADAKİ İZLEME', cx, topY + 20, width * 0.6, palette.accent, palette, {
    dot: true,
    fontSize: 15,
  });

  const tl = fitTextLayout(ctx, scene.title || 'Bu Videoları da Kaçırma', width - 120, isPortrait ? 52 : 50, 26, {
    weight: 900,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, topY + 76, 'center', 'middle');

  if (!isPortrait) {
    // True 16:9 YouTube End Screen proportions (560x315)
    const slotW = Math.min(600, (width - 260) / 2);
    const slotH = Math.round(slotW * 9 / 16);
    const gap = 88;
    const startX = cx - slotW - gap / 2;
    const sy = topY + 148;

    [
      { label: 'ÖNERİLEN VİDEO 1', badge: 'SIRADAKİ' },
      { label: 'ÖNERİLEN VİDEO 2', badge: 'POPÜLER' },
    ].forEach((slot, i) => {
      const sp = easeOutBack(progress(localTime, 0.1 + i * 0.12, 0.65), 1.12);
      const sx = startX + i * (slotW + gap);
      ctx.save();
      ctx.globalAlpha *= clamp(sp * 1.2);
      ctx.translate(sx + slotW / 2, sy + slotH / 2 + (1 - sp) * 28);
      ctx.scale(0.94 + 0.06 * sp, 0.94 + 0.06 * sp);
      ctx.translate(-(sx + slotW / 2), -(sy + slotH / 2));
      drawEndScreenSlot(ctx, sx, sy, slotW, slotH, slot.label, slot.badge, palette, anim.holdT, i * 1.5);
      ctx.restore();
    });

    // Balanced bottom channel & subscribe bar
    const barY = Math.min(anim.safeBottomY - 62, sy + slotH + 128);
    const avX = cx - 220;
    drawAvatarEmblem(ctx, avX, barY, 44, scene.channelName, palette, { borderWidth: 3 });
    ctx.font = `800 26px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.channelName || 'Wero Studio', avX + 64, barY - 10, 210);
    ctx.font = `600 17px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    if (scene.handle.trim()) {
      ctx.fillText(scene.handle, avX + 64, barY + 18, 210);
    }

    drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx + 190, barY, {
      scale: easeOutBack(progress(localTime, 0.34, 0.56), 1.15),
      height: 68,
      maxWidth: 300,
    });
  } else {
    const slotW = width - 140;
    const slotH = Math.min(430, Math.round(slotW * 9 / 16));
    const sx = cx - slotW / 2;
    const startY = topY + 148;
    const gap = 40;

    [
      { label: 'ÖNERİLEN VİDEO 1', badge: 'SIRADAKİ' },
      { label: 'ÖNERİLEN VİDEO 2', badge: 'POPÜLER' },
    ].forEach((slot, i) => {
      const sp = easeOutBack(progress(localTime, 0.1 + i * 0.12, 0.65), 1.12);
      const sy = startY + i * (slotH + gap);
      ctx.save();
      ctx.globalAlpha *= clamp(sp * 1.2);
      ctx.translate(0, (1 - sp) * 28);
      drawEndScreenSlot(ctx, sx, sy, slotW, slotH, slot.label, slot.badge, palette, anim.holdT, i * 1.5);
      ctx.restore();
    });

    const bottomY = anim.safeBottomY - 96;
    drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx, bottomY, {
      scale: easeOutBack(progress(localTime, 0.34, 0.56), 1.15),
      showPlayIcon: true,
    });
    ctx.font = `700 22px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(scene.channelName || 'Wero Studio', cx, bottomY - 56);
  }

  ctx.restore();
}

/* ============================================================================
 *  3. BÜYÜK KANAL ADI — Editorial Cinema Laser Lines & Giant Wordmark
 * ========================================================================== */
function ctaBigChannelLines(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'grid');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.46;
  const lineP = easeOutExpo(progress(localTime, 0.08, 0.85));
  const fullW = isPortrait ? width * 0.82 : Math.min(1340, width * 0.72);
  const halfW = (fullW / 2) * lineP;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  // Subtle decorative background horizontal speed lines
  for (let i = 0; i < 6; i++) {
    const ly = cy + (i - 2.5) * 90;
    const ox = ((anim.holdT * (40 + i * 14) * (i % 2 === 0 ? 1 : -1)) % width + width) % width;
    ctx.fillStyle = hexToRgba(palette.accent, anim.isLight ? 0.05 : 0.06);
    ctx.fillRect(ox - 120, ly, 240, 2);
  }

  // Twin laser bars above & below wordmark
  const topLineY = cy - (isPortrait ? 116 : 124);
  const botLineY = cy + (isPortrait ? 86 : 92);

  const drawLaserBar = (y: number) => {
    const g = ctx.createLinearGradient(cx - halfW, y, cx + halfW, y);
    g.addColorStop(0, hexToRgba(palette.accent, 0));
    g.addColorStop(0.2, palette.accent);
    g.addColorStop(0.5, mixHex(palette.accent, '#FFFFFF', 0.45));
    g.addColorStop(0.8, palette.accent);
    g.addColorStop(1, hexToRgba(palette.accent, 0));
    ctx.save();
    ctx.shadowColor = hexToRgba(palette.accent, 0.6);
    ctx.shadowBlur = 16;
    ctx.fillStyle = g;
    drawSafeRoundRect(ctx, cx - halfW, y - 3, Math.max(0, halfW * 2), 6, 3);
    ctx.fill();
    ctx.restore();
  };

  drawLaserBar(topLineY);
  drawLaserBar(botLineY);

  // Subtle top kicker
  drawPill(ctx, scene.title || 'İZLEDİĞİNİZ İÇİN TEŞEKKÜRLER', cx, topLineY - 48, fullW, palette.accent, palette, {
    dot: true,
    fontSize: isPortrait ? 15 : 14,
  });

  // Giant auto-fitted channel name with subtle glow
  const nameP = easeOutQuint(progress(localTime, 0.16, 0.6));
  const nl = fitTextLayout(ctx, scene.channelName || 'Wero Studio', fullW - 32, isPortrait ? 102 : 128, 42, {
    weight: 900,
    maxLines: 2,
    lineHeightRatio: 1.05,
  });
  ctx.save();
  ctx.globalAlpha *= nameP;
  ctx.translate(0, (1 - nameP) * 20);
  ctx.shadowColor = hexToRgba(palette.accent, anim.isLight ? 0.12 : 0.35);
  ctx.shadowBlur = 32;
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, nl, cx, (topLineY + botLineY) / 2, 'center', 'middle');
  ctx.restore();

  if (scene.handle.trim()) {
    ctx.font = `700 ${isPortrait ? 26 : 24}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.handle, cx, botLineY + 28, fullW);
  }

  drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx, botLineY + (scene.handle.trim() ? 132 : 98), {
    scale: easeOutBack(progress(localTime, 0.38, 0.56), 1.2),
    showPlayIcon: true,
  });

  ctx.restore();
}

/* ============================================================================
 *  4. VURGU HALKASI — Concentric Sonar Ripples & Orbiting Dots
 * ========================================================================== */
function ctaRipplingRing(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const hubY = height * 0.08 + usableH * (isPortrait ? 0.36 : 0.38);
  const avR = isPortrait ? 96 : 90;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  // 4 smooth concentric expanding sonar rings
  for (let i = 0; i < 4; i++) {
    const cycle = (anim.holdT * 0.42 + i * 0.25) % 1;
    const r = safeArcRadius(avR + 24 + cycle * (isPortrait ? 310 : 370));
    ctx.beginPath();
    ctx.arc(cx, hubY, r, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(palette.accent, (1 - cycle) * (anim.isLight ? 0.44 : 0.55));
    ctx.lineWidth = Math.max(1.2, 4.5 * (1 - cycle));
    ctx.stroke();
  }

  // Orbiting satellite ring
  const orbitR = safeArcRadius(avR + 48);
  ctx.save();
  ctx.translate(cx, hubY);
  ctx.rotate(anim.holdT * 0.55);
  ctx.setLineDash([8, 12]);
  ctx.beginPath();
  ctx.arc(0, 0, orbitR, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.42);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * orbitR, Math.sin(a) * orbitR, safeArcRadius(6.5), 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();
  }
  ctx.restore();

  const pop = easeOutBack(progress(localTime, 0, 0.65), 1.25);
  ctx.save();
  ctx.translate(cx, hubY);
  ctx.scale(pop, pop);
  drawAvatarEmblem(ctx, 0, 0, avR, scene.channelName, palette, { verified: true });
  ctx.restore();

  const infoY = hubY + orbitR + (isPortrait ? 58 : 42);
  const cl = fitTextLayout(ctx, scene.channelName || 'Wero Studio', width - 140, isPortrait ? 58 : 54, 28, {
    weight: 900,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, cl, cx, infoY, 'center', 'middle');

  if (scene.title.trim()) {
    ctx.font = `500 ${isPortrait ? 26 : 24}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.title, cx, infoY + 52, width - 160);
  }

  drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx, infoY + (scene.title.trim() ? 132 : 96), {
    scale: easeOutBack(progress(localTime, 0.3, 0.56), 1.2),
    showPlayIcon: true,
  });

  ctx.restore();
}

/* ============================================================================
 *  5. İNEN TEŞEKKÜR — Hanging Curtain Drop Banner with Guide Cables
 * ========================================================================== */
function ctaTopDropBanner(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'grid');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cardW = Math.min(isPortrait ? width - 96 : 1120, width - 80);
  const cardH = isPortrait ? Math.min(760, usableH * 0.72) : Math.min(540, usableH * 0.76);
  const targetY = height * 0.08 + (usableH - cardH) * 0.5;
  const dropP = easeOutBack(progress(localTime, 0, 0.8), 1.12);
  const y = -cardH + (targetY + cardH) * dropP + anim.exitLift;
  const x = cx - cardW / 2;
  const sway = Math.sin(anim.holdT * 1.45) * 0.008 * Math.min(1, localTime * 0.8);

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;

  // Twin vertical hanging metallic cables from top edge
  const cableOffsets = [-cardW * 0.36, cardW * 0.36];
  cableOffsets.forEach((ox) => {
    ctx.strokeStyle = hexToRgba(palette.accent, 0.52);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx + ox, 0);
    ctx.lineTo(cx + ox, Math.max(0, y + 18));
    ctx.stroke();

    // Rivet fastener
    ctx.beginPath();
    ctx.arc(cx + ox, y + 24, safeArcRadius(9), 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.strokeStyle = palette.background;
    ctx.lineWidth = 3;
    ctx.stroke();
  });

  ctx.translate(cx, Math.max(0, y));
  ctx.rotate(sway);
  ctx.translate(-cx, -Math.max(0, y));

  drawCtaSurface(ctx, x, y, cardW, cardH, 32, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.07,
    borderColor: palette.accent,
    borderAlpha: 0.42,
    borderWidth: 2,
    elevation: 1.5,
  });

  // Top bold accent crown stripe
  ctx.save();
  drawSafeRoundRect(ctx, x, y, cardW, cardH, 32);
  ctx.clip();
  ctx.fillStyle = palette.accent;
  ctx.fillRect(x, y, cardW, 18);
  ctx.restore();

  drawPill(ctx, scene.channelName || 'TEŞEKKÜRLER', cx, y + 72, cardW * 0.72, palette.accent, palette, {
    dot: true,
    fontSize: 16,
  });

  const tl = fitTextLayout(ctx, scene.title || 'İzlediğiniz İçin Teşekkürler!', cardW - 110, isPortrait ? 68 : 72, 32, {
    weight: 900,
    maxLines: 2,
    lineHeightRatio: 1.1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, y + cardH * 0.39, 'center', 'middle');

  if (scene.subtitle.trim()) {
    const sl = fitTextLayout(ctx, scene.subtitle, cardW - 140, isPortrait ? 30 : 28, 17, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sl, cx, y + cardH * 0.62, 'center', 'middle');
  }

  drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx, y + cardH - (isPortrait ? 98 : 82), {
    showPlayIcon: true,
  });

  const sp = ((anim.holdT * 0.36) % 2) - 0.2;
  drawDiagonalSheen(ctx, x, y, cardW, cardH, 32, sp, '#FFFFFF', anim.isLight ? 0.3 : 0.12);
  ctx.restore();
}

/* ============================================================================
 *  6. BÖLÜNMÜŞ KAPANIŞ — Sculptural Split Editorial Layout (16:9 & 9:16!)
 * ========================================================================== */
function ctaSplitClosing(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal');

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const p = easeOutQuint(progress(localTime, 0, 0.72));
  const usableH = anim.safeBottomY - height * 0.08;

  if (!isPortrait) {
    // Diagonal sculpted right accent zone
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(width * 0.62, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, height);
    ctx.lineTo(width * 0.54, height);
    ctx.closePath();
    const panelG = ctx.createLinearGradient(width * 0.54, 0, width, height);
    panelG.addColorStop(0, hexToRgba(palette.accent, anim.isLight ? 0.12 : 0.16));
    panelG.addColorStop(1, hexToRgba(palette.accent, anim.isLight ? 0.04 : 0.06));
    ctx.fillStyle = panelG;
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(width * 0.62, 0);
    ctx.lineTo(width * 0.54, height);
    ctx.stroke();
    ctx.restore();

    // Left editorial block
    const padX = 112;
    const leftW = width * 0.44;
    const cy = height * 0.08 + usableH * 0.48;

    drawPill(ctx, scene.handle || `@${(scene.channelName || 'kanal').toLowerCase().replace(/\s+/g, '')}`, padX, cy - 160, leftW, palette.accent, palette, {
      align: 'left',
      mono: true,
      uppercase: false,
      dot: true,
    });

    const tl = fitTextLayout(ctx, scene.title || 'Görüşmek Üzere!', leftW, 74, 34, {
      weight: 900,
      maxLines: 2,
      lineHeightRatio: 1.08,
    });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tl, padX, cy - 52, 'left', 'middle');

    if (scene.subtitle.trim()) {
      const sl = fitTextLayout(ctx, scene.subtitle, leftW, 28, 17, {
        weight: 500,
        family: FONT_BODY,
        maxLines: 2,
      });
      ctx.fillStyle = palette.muted;
      drawFittedLines(ctx, sl, padX, cy + 56, 'left', 'middle');
    }

    drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', padX + 168, cy + 162, {
      scale: easeOutBack(progress(localTime, 0.3, 0.56), 1.2),
      showPlayIcon: true,
    });

    // Right sculptural giant emblem
    const rcx = width * 0.78;
    const rcy = cy;
    const embR = 166;
    ctx.save();
    ctx.translate(rcx, rcy);
    ctx.scale(p, p);

    ctx.save();
    ctx.rotate(anim.holdT * 0.25);
    ctx.setLineDash([16, 12]);
    ctx.beginPath();
    ctx.arc(0, 0, safeArcRadius(embR + 36), 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(palette.accent, 0.52);
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    drawAvatarEmblem(ctx, 0, 0, embR, scene.channelName, palette, { verified: true });
    ctx.restore();
  } else {
    // Dedicated vertical split layout for 9:16
    const topBandH = height * 0.42;
    ctx.save();
    const bgG = ctx.createLinearGradient(0, 0, width, topBandH);
    bgG.addColorStop(0, hexToRgba(palette.accent, anim.isLight ? 0.16 : 0.2));
    bgG.addColorStop(1, hexToRgba(palette.accent, 0.04));
    ctx.fillStyle = bgG;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, topBandH);
    ctx.lineTo(0, topBandH - 56);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    const rcx = width * 0.5;
    const rcy = topBandH * 0.54;
    ctx.save();
    ctx.translate(rcx, rcy);
    ctx.scale(p, p);
    drawAvatarEmblem(ctx, 0, 0, 128, scene.channelName, palette, { verified: true });
    ctx.restore();

    const textY = topBandH + 92;
    drawPill(ctx, scene.handle || scene.channelName || '@kanal', rcx, textY, width - 140, palette.accent, palette, {
      mono: true,
      uppercase: false,
      dot: true,
    });
    const tl = fitTextLayout(ctx, scene.title || 'Görüşmek Üzere!', width - 120, 68, 32, {
      weight: 900,
      maxLines: 2,
    });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tl, rcx, textY + 112, 'center', 'middle');

    if (scene.subtitle.trim()) {
      const sl = fitTextLayout(ctx, scene.subtitle, width - 140, 29, 18, {
        weight: 500,
        family: FONT_BODY,
        maxLines: 2,
      });
      ctx.fillStyle = palette.muted;
      drawFittedLines(ctx, sl, rcx, textY + 236, 'center', 'middle');
    }

    drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', rcx, Math.min(anim.safeBottomY - 96, textY + 360), {
      scale: easeOutBack(progress(localTime, 0.3, 0.56), 1.2),
      showPlayIcon: true,
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  7. KAYAN BANT — Dual Counter-Scrolling Kinetic Marquee & Hero Card
 * ========================================================================== */
function ctaScrollingMarquee(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.5;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const isEn = sctx.outputLanguage === 'en';
  // Dual angled counter-scrolling kinetic bands
  const bandA = `${safeUpperTr(scene.title || (isEn ? 'THANK YOU' : 'TEŞEKKÜRLER'))}   ✦   `;
  const bandB = `${safeUpperTr(scene.channelName || (isEn ? 'SUBSCRIBE' : 'ABONE OL'))}   ●   `;
  const drawBand = (y: number, text: string, dir: number, angle: number, speed: number) => {
    ctx.save();
    ctx.translate(cx, y);
    ctx.rotate(angle);
    const bandW = width * 1.4;
    ctx.fillStyle = hexToRgba(palette.accent, anim.isLight ? 0.11 : 0.15);
    ctx.fillRect(-bandW / 2, -52, bandW, 104);
    ctx.font = `900 ${isPortrait ? 58 : 66}px ${FONT_DISPLAY}`;
    const unitW = Math.max(240, ctx.measureText(text).width);
    const off = ((anim.holdT * speed * dir) % unitW + unitW) % unitW;
    ctx.fillStyle = hexToRgba(palette.accent, anim.isLight ? 0.32 : 0.36);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const count = Math.ceil((bandW * 1.2) / unitW) + 2;
    for (let i = -1; i < count; i++) {
      ctx.fillText(text, -bandW / 2 + i * unitW + off - unitW, 2);
    }
    ctx.restore();
  };

  drawBand(cy - (isPortrait ? 260 : 185), bandA, -1, -0.055, 110);
  drawBand(cy + (isPortrait ? 260 : 185), bandB, 1, 0.055, 96);

  // Center hero floating card
  const cardW = Math.min(isPortrait ? width - 104 : 880, width - 80);
  const cardH = isPortrait ? 430 : 380;
  const pop = easeOutBack(progress(localTime, 0.08, 0.65), 1.2);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(pop * anim.exitScale, pop * anim.exitScale);
  ctx.translate(-cx, -cy);

  drawCtaSurface(ctx, cx - cardW / 2, cy - cardH / 2, cardW, cardH, 32, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.1,
    borderColor: palette.accent,
    borderAlpha: 0.6,
    borderWidth: 2.8,
    elevation: 1.65,
  });
  drawBorderBeam(ctx, cx - cardW / 2, cy - cardH / 2, cardW, cardH, 32, anim.holdT * 0.18, palette.accent, 3);

  drawPill(ctx, scene.handle || (isEn ? 'NEW EPISODES SOON' : 'YENİ BÖLÜMLER YAKINDA'), cx, cy - cardH / 2 + 58, cardW - 80, palette.accent, palette, {
    dot: true,
    mono: !!scene.handle.trim(),
    uppercase: !scene.handle.trim(),
  });

  const cl = fitTextLayout(ctx, scene.channelName || 'Wero Studio', cardW - 96, isPortrait ? 62 : 66, 30, {
    weight: 900,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, cl, cx, cy - 18, 'center', 'middle');

  drawGlowingCtaButton(sctx, scene.buttonText || (isEn ? 'Subscribe' : 'Abone Ol'), cx, cy + cardH / 2 - 86, {
    showPlayIcon: true,
  });
  ctx.restore();

  ctx.restore();
}

/* ============================================================================
 *  8. MİNİMAL MONOGRAM — Luxury Geometric Signature Frame
 * ========================================================================== */
function ctaMinimalMonogram(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.45;
  const sq = isPortrait ? 250 : 244;
  const drawP = easeOutExpo(progress(localTime, 0, 0.9));

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawCornerTicks(ctx, 48, 48, width - 96, anim.safeBottomY - 96, 38, hexToRgba(palette.accent, 0.42), 2.5);

  // Outer rotated faint diamond guide
  ctx.save();
  ctx.translate(cx, cy - 42);
  ctx.rotate(Math.PI / 4 + Math.sin(anim.holdT * 0.5) * 0.04);
  drawSafeRoundRect(ctx, -sq * 0.58, -sq * 0.58, sq * 1.16, sq * 1.16, 26);
  ctx.strokeStyle = hexToRgba(palette.accent, anim.isLight ? 0.14 : 0.18);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Primary monogram seal
  const sx = cx - sq / 2;
  const sy = cy - sq / 2 - 42;
  drawCtaSurface(ctx, sx, sy, sq, sq, 44, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.08,
    borderColor: palette.accent,
    borderAlpha: 0.65,
    borderWidth: 3.5,
    elevation: 1.5,
  });
  drawBorderBeam(ctx, sx, sy, sq, sq, 44, anim.holdT * 0.12, palette.accent, 3.2);

  ctx.save();
  ctx.globalAlpha *= drawP;
  ctx.font = `900 ${isPortrait ? 124 : 120}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(getMonogram(scene.channelName), cx, sy + sq / 2 + 4);
  ctx.restore();

  const sp = ((anim.holdT * 0.34) % 2.1) - 0.25;
  drawDiagonalSheen(ctx, sx, sy, sq, sq, 44, sp, '#FFFFFF', anim.isLight ? 0.42 : 0.2);

  // Minimal editorial text
  const textY = sy + sq + 56;
  const cl = fitTextLayout(ctx, scene.channelName || 'Wero Studio', width - 160, isPortrait ? 52 : 50, 26, {
    weight: 900,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, cl, cx, textY, 'center', 'middle');

  if (scene.handle.trim()) {
    ctx.font = `600 ${isPortrait ? 25 : 23}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.handle, cx, textY + 46);
  }

  if (scene.buttonText.trim()) {
    drawGlowingCtaButton(sctx, scene.buttonText, cx, textY + (scene.handle.trim() ? 128 : 96), {
      height: 68,
      scale: easeOutBack(progress(localTime, 0.35, 0.56), 1.15),
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  9. ÇEKİLEN ÇERÇEVE — Cinema Viewfinder Pulling Inward
 * ========================================================================== */
function ctaClosingFrame(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'grid');

  const p = easeOutExpo(progress(localTime, 0, 0.85));
  const extraExit = anim.exitP * (isPortrait ? 80 : 120);
  const insetX = (isPortrait ? 62 : 140) * p + extraExit;
  const insetY = (isPortrait ? 132 : 84) * p + extraExit * 0.55;
  const frameW = Math.max(120, width - insetX * 2);
  const frameH = Math.max(160, anim.safeBottomY - insetY - (isPortrait ? 40 : 28));

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;

  // Dim matte vignette outside viewfinder frame
  ctx.fillStyle = hexToRgba('#000000', anim.isLight ? 0.08 : 0.34);
  ctx.fillRect(0, 0, width, insetY);
  ctx.fillRect(0, insetY + frameH, width, height - (insetY + frameH));
  ctx.fillRect(0, insetY, insetX, frameH);
  ctx.fillRect(insetX + frameW, insetY, width - (insetX + frameW), frameH);

  // Inner sharp cinema border + corner viewfinder brackets
  drawSafeRoundRect(ctx, insetX, insetY, frameW, frameH, 24);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.72);
  ctx.lineWidth = 3;
  ctx.stroke();
  drawCornerTicks(ctx, insetX - 6, insetY - 6, frameW + 12, frameH + 12, 34, palette.accent, 5);

  // Top viewfinder status pill
  const cx = width * 0.5;
  const cy = insetY + frameH * 0.48;
  drawPill(ctx, 'FİNAL SAHNESİ', cx, insetY + 46, frameW * 0.6, '#EF4444', palette, {
    dot: true,
    dotColor: hexToRgba('#EF4444', 0.4 + 0.6 * Math.abs(Math.sin(anim.holdT * 4))),
    fontSize: 13,
    height: 28,
  });

  const tl = fitTextLayout(ctx, scene.title || 'Bir Sonraki Videoda Görüşürüz', frameW - 96, isPortrait ? 68 : 78, 30, {
    weight: 900,
    maxLines: 2,
    lineHeightRatio: 1.1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, cy - 58, 'center', 'middle');

  ctx.font = `700 ${isPortrait ? 28 : 26}px ${FONT_BODY}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(scene.channelName || 'Wero Studio', cx, cy + 48, frameW - 100);

  drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx, Math.min(insetY + frameH - 76, cy + 148), {
    scale: easeOutBack(progress(localTime, 0.34, 0.56), 1.2),
    showPlayIcon: true,
  });

  ctx.restore();
}

/* ============================================================================
 *  10. YORUM ÇAĞRISI — 3D Floating Speech Bubble with Typing Indicator
 * ========================================================================== */
function ctaCommentBubble(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'radial');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.44;
  const bw = Math.min(isPortrait ? width - 104 : 1040, width - 80);
  const bh = isPortrait ? 490 : 370;
  const pop = easeOutBack(progress(localTime, 0.08, 0.68), 1.24);
  const bob = Math.sin(anim.holdT * 2.2) * 5;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(cx, cy + anim.exitLift + bob);
  ctx.scale(pop * anim.exitScale, pop * anim.exitScale);

  // Bubble body with layered shadow
  ctx.save();
  ctx.shadowColor = hexToRgba('#000000', anim.isLight ? 0.14 : 0.45);
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 16;
  drawSafeRoundRect(ctx, -bw / 2, -bh / 2, bw, bh, 38);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.restore();

  // Bubble border + glowing tail
  drawSafeRoundRect(ctx, -bw / 2, -bh / 2, bw, bh, 38);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Seamless speech pointer tail
  ctx.fillStyle = palette.card;
  ctx.beginPath();
  ctx.moveTo(-46, bh / 2 - 4);
  ctx.lineTo(0, bh / 2 + 54);
  ctx.lineTo(46, bh / 2 - 4);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(-46, bh / 2 - 1);
  ctx.lineTo(0, bh / 2 + 54);
  ctx.lineTo(46, bh / 2 - 1);
  ctx.stroke();

  drawPill(ctx, 'YORUMLARDA BULUŞALIM', 0, -bh / 2 + 52, bw * 0.72, palette.accent, palette, {
    dot: true,
    fontSize: 15,
  });

  // Animated typing indicator pill top-right
  const dotBaseX = bw / 2 - 64;
  const dotY = -bh / 2 + 52;
  for (let i = 0; i < 3; i++) {
    const bounce = Math.sin(anim.holdT * 6 - i * 0.75);
    const dy = bounce > 0 ? -bounce * 6 : 0;
    ctx.beginPath();
    ctx.arc(dotBaseX + (i - 1) * 16, dotY + dy, safeArcRadius(5), 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(palette.accent, 0.45 + 0.55 * Math.max(0, bounce));
    ctx.fill();
  }

  const tl = fitTextLayout(ctx, scene.title || 'Sen Bu Konuda Ne Düşünüyorsun?', bw - 108, isPortrait ? 52 : 56, 26, {
    weight: 900,
    maxLines: 2,
    lineHeightRatio: 1.12,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, 0, -14, 'center', 'middle');

  if (scene.subtitle.trim()) {
    const sl = fitTextLayout(ctx, scene.subtitle, bw - 130, isPortrait ? 27 : 25, 16, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sl, 0, bh / 2 - 78, 'center', 'middle');
  }

  drawDiagonalSheen(ctx, -bw / 2, -bh / 2, bw, bh, 38, ((anim.holdT * 0.34) % 2) - 0.2, '#FFFFFF', anim.isLight ? 0.3 : 0.11);
  ctx.restore();

  drawGlowingCtaButton(sctx, scene.buttonText || 'Yorumunu Yaz', cx, Math.min(anim.safeBottomY - 68, cy + bh / 2 + 114), {
    scale: easeOutBack(progress(localTime, 0.34, 0.56), 1.2),
  });
}

/* ============================================================================
 *  11. BÖLÜM OYLAMA KARTI — Live Animated 3-Option Ballot Board
 * ========================================================================== */
function ctaCommentPollCard(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'grid');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cardW = Math.min(isPortrait ? width - 92 : 1080, width - 80);
  const cardH = isPortrait ? Math.min(820, usableH * 0.8) : Math.min(590, usableH * 0.85);
  const cardX = cx - cardW / 2;
  const cardY = height * 0.08 + (usableH - cardH) * 0.5;
  const activeOpt = Math.floor(anim.holdT * 0.85) % 3;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawCtaSurface(ctx, cardX, cardY, cardW, cardH, 32, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.06,
    borderColor: palette.accent,
    borderAlpha: 0.38,
    borderWidth: 2,
    elevation: 1.4,
  });

  drawPill(ctx, 'YORUM ANKETİ', cx, cardY + 46, cardW * 0.6, palette.accent, palette, { dot: true, fontSize: 15 });

  const tl = fitTextLayout(ctx, scene.title || 'Sıradaki Bölümde Ne Olsun?', cardW - 96, isPortrait ? 48 : 46, 26, {
    weight: 900,
    maxLines: 2,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, cardY + (isPortrait ? 120 : 108), 'center', 'middle');

  const opts = [
    { num: '1', label: 'Rekor / Challenge', pct: 48 },
    { num: '2', label: 'Detaylı Rehber & Taktik', pct: 32 },
    { num: '3', label: 'Karşılaştırma & Sıralama', pct: 20 },
  ];

  const startY = cardY + (isPortrait ? 204 : 178);
  const optH = isPortrait ? 106 : 80;
  const optGap = isPortrait ? 20 : 16;
  const optW = cardW - (isPortrait ? 72 : 112);
  const optX = cx - optW / 2;

  opts.forEach((opt, i) => {
    const rp = easeOutQuint(progress(localTime, 0.14 + i * 0.12, 0.6));
    const oy = startY + i * (optH + optGap);
    const hot = i === activeOpt;

    ctx.save();
    ctx.globalAlpha *= rp;
    ctx.translate(hot ? 6 : 0, (1 - rp) * 20);

    // Base card track
    drawSafeRoundRect(ctx, optX, oy, optW, optH, 18);
    ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.06 : 0.07);
    ctx.fill();

    // Animated live vote fill bar
    const fillW = Math.max(0, optW * (opt.pct / 100) * rp);
    drawSafeRoundRect(ctx, optX, oy, fillW, optH, 18);
    ctx.fillStyle = hexToRgba(palette.accent, hot ? (anim.isLight ? 0.28 : 0.34) : anim.isLight ? 0.12 : 0.15);
    ctx.fill();

    drawSafeRoundRect(ctx, optX, oy, optW, optH, 18);
    ctx.strokeStyle = hot ? palette.accent : hexToRgba(palette.text, 0.12);
    ctx.lineWidth = hot ? 2.6 : 1.4;
    ctx.stroke();

    // Number badge
    const nbSize = isPortrait ? 46 : 42;
    drawSafeRoundRect(ctx, optX + 18, oy + (optH - nbSize) / 2, nbSize, nbSize, 12);
    ctx.fillStyle = hot ? palette.accent : hexToRgba(palette.accent, 0.2);
    ctx.fill();
    ctx.font = `900 ${isPortrait ? 24 : 21}px ${FONT_MONO}`;
    ctx.fillStyle = hot ? getContrastText(palette.accent) : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opt.num, optX + 18 + nbSize / 2, oy + optH / 2 + 1);

    ctx.font = `${hot ? 800 : 700} ${isPortrait ? 27 : 25}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.fillText(opt.label, optX + 18 + nbSize + 20, oy + optH / 2 + 1, optW - 180);

    ctx.font = `900 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = hot ? palette.accent : palette.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`%${opt.pct}`, optX + optW - 22, oy + optH / 2 + 1);
    ctx.restore();
  });

  drawGlowingCtaButton(sctx, scene.buttonText || 'Yoruma Numarayı Yaz', cx, cardY + cardH - (isPortrait ? 78 : 66), {
    height: isPortrait ? 76 : 68,
  });

  ctx.restore();
}

/* ============================================================================
 *  12. HANGİ OYUN ANKETİ — Esports VS Arena & Live Tug-of-War Bar
 * ========================================================================== */
function ctaWhichGamePoll(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'radial');

  const cx = width * 0.5;
  const topY = isPortrait ? height * 0.08 : height * 0.09;
  const leftLabel = (scene.channelName || 'SEÇENEK A').trim();
  const rightLabel = (scene.handle || 'SEÇENEK B').trim();
  const sway = 0.5 + Math.sin(anim.holdT * 1.9) * 0.12;
  const pctA = Math.round(sway * 100);
  const pctB = 100 - pctA;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawPill(ctx, 'OYUNU SEÇ', cx, topY + 20, width * 0.5, palette.accent, palette, { dot: true });
  const tl = fitTextLayout(ctx, scene.title || 'Sence Hangisi Daha İyi?', width - 120, isPortrait ? 52 : 52, 26, {
    weight: 900,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, topY + 78, 'center', 'middle');

  const boxW = isPortrait ? width - 116 : 490;
  const boxH = isPortrait ? 240 : 290;
  const gap = isPortrait ? 64 : 88;
  const b1X = isPortrait ? cx - boxW / 2 : cx - gap / 2 - boxW;
  const b1Y = isPortrait ? topY + 148 : topY + 150;
  const b2X = isPortrait ? cx - boxW / 2 : cx + gap / 2;
  const b2Y = isPortrait ? b1Y + boxH + gap : b1Y;
  const p = easeOutBack(progress(localTime, 0.1, 0.65), 1.15);

  const drawContender = (x: number, y: number, col: string, tag: string, label: string, pct: number, side: number) => {
    ctx.save();
    ctx.translate(x + boxW / 2 + (1 - p) * side * 36, y + boxH / 2);
    ctx.scale(0.92 + 0.08 * p, 0.92 + 0.08 * p);
    ctx.translate(-(x + boxW / 2), -(y + boxH / 2));

    drawCtaSurface(ctx, x, y, boxW, boxH, 28, palette, {
      tintColor: col,
      tintAlpha: 0.13,
      borderColor: col,
      borderAlpha: 0.6,
      borderWidth: 2.6,
      elevation: 1.4,
    });

    drawPill(ctx, tag, x + boxW / 2, y + 48, boxW * 0.5, col, palette, { filled: true, fontSize: 13, height: 28 });

    const ll = fitTextLayout(ctx, label, boxW - 56, isPortrait ? 46 : 44, 22, { weight: 900, maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, ll, x + boxW / 2, y + boxH * 0.52, 'center', 'middle');

    ctx.font = `900 28px ${FONT_MONO}`;
    ctx.fillStyle = col;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`%${pct}`, x + boxW / 2, y + boxH - 42);
    ctx.restore();
  };

  drawContender(b1X, b1Y, sem.cyan, 'SEÇENEK A', leftLabel, pctA, -1);
  drawContender(b2X, b2Y, palette.accent, 'SEÇENEK B', rightLabel, pctB, 1);

  // Central VS medallion
  const vsX = isPortrait ? cx : cx;
  const vsY = isPortrait ? b1Y + boxH + gap / 2 : b1Y + boxH / 2;
  ctx.save();
  ctx.translate(vsX, vsY);
  ctx.shadowColor = hexToRgba(palette.accent, 0.55);
  ctx.shadowBlur = 20;
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(40), 0, Math.PI * 2);
  ctx.fillStyle = palette.accent;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = palette.background;
  ctx.stroke();
  ctx.font = `900 26px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VS', 0, 2);
  ctx.restore();

  // Live tug-of-war meter
  const barW = isPortrait ? width - 120 : 1060;
  const barY = (isPortrait ? b2Y + boxH : b1Y + boxH) + 52;
  drawSafeRoundRect(ctx, cx - barW / 2, barY, barW, 24, 12);
  ctx.fillStyle = palette.accent;
  ctx.fill();
  drawSafeRoundRect(ctx, cx - barW / 2, barY, Math.max(24, barW * sway), 24, 12);
  ctx.fillStyle = sem.cyan;
  ctx.fill();

  drawGlowingCtaButton(sctx, scene.buttonText || 'Oyununu Yorumla', cx, Math.min(anim.safeBottomY - 66, barY + 96), {
    scale: easeOutBack(progress(localTime, 0.3, 0.55), 1.2),
  });

  ctx.restore();
}

/* ============================================================================
 *  13. ABONE + ZİL ŞERİDİ — Gaming Broadcast Bell Notification Strip
 * ========================================================================== */
function ctaGamerBellBanner(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid', sem.gold);

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.48;
  const barW = Math.min(isPortrait ? width - 92 : 1240, width - 80);
  const barH = isPortrait ? 450 : 250;
  const bx = cx - barW / 2;
  const by = cy - barH / 2;
  const pop = easeOutBack(progress(localTime, 0, 0.65), 1.15);

  const ringCycle = (anim.holdT * 1.1) % 2.2;
  const isRinging = ringCycle < 1.1;
  const bellSwing = isRinging ? Math.sin(ringCycle * Math.PI * 6) * 0.24 * (1 - ringCycle / 1.1) : 0;
  const waveAlpha = isRinging ? Math.max(0, 1 - ringCycle / 1.1) * 0.9 : 0;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(cx, cy + anim.exitLift);
  ctx.scale(pop * anim.exitScale, pop * anim.exitScale);
  ctx.translate(-cx, -cy);

  drawCtaSurface(ctx, bx, by, barW, barH, 34, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.1,
    borderColor: palette.accent,
    borderAlpha: 0.55,
    borderWidth: 2.6,
    elevation: 1.55,
  });
  drawBorderBeam(ctx, bx, by, barW, barH, 34, anim.holdT * 0.18, sem.gold, 3);

  const bellX = isPortrait ? cx : bx + 118;
  const bellY = isPortrait ? by + 98 : cy;
  ctx.beginPath();
  ctx.arc(bellX, bellY, safeArcRadius(isPortrait ? 58 : 62), 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(sem.gold, anim.isLight ? 0.16 : 0.18);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(sem.gold, 0.62);
  ctx.lineWidth = 2.5;
  ctx.stroke();
  drawBellVector(ctx, bellX, bellY, isPortrait ? 54 : 56, sem.gold, bellSwing, waveAlpha);

  if (!isPortrait) {
    const textX = bx + 210;
    const textW = barW - 560;
    const nl = fitTextLayout(ctx, scene.channelName || 'Wero Studio', textW, 50, 26, { weight: 900, maxLines: 1 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, nl, textX, cy - 22, 'left', 'middle');
    ctx.font = `500 25px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.title || 'Bildirim zilini açmayı unutma!', textX, cy + 32, textW);

    drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', bx + barW - 182, cy, {
      maxWidth: 300,
      showPlayIcon: true,
    });
  } else {
    const nl = fitTextLayout(ctx, scene.channelName || 'Wero Studio', barW - 84, 52, 26, { weight: 900, maxLines: 1 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, nl, cx, by + 206, 'center', 'middle');

    ctx.font = `500 26px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.title || 'Bildirim zilini açmayı unutma!', cx, by + 266, barW - 84);

    drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx, by + barH - 80, {
      showPlayIcon: true,
    });
  }

  const sp = ((anim.holdT * 0.42) % 1.9) - 0.2;
  drawDiagonalSheen(ctx, bx, by, barW, barH, 34, sp, '#FFFFFF', anim.isLight ? 0.34 : 0.14);
  ctx.restore();
}

/* ============================================================================
 *  14. TOPLULUK & LİNK — Discord / Community Hub Card
 * ========================================================================== */
function ctaCommunityLinksCard(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.49;
  const cardW = Math.min(isPortrait ? width - 96 : 1060, width - 80);
  const cardH = isPortrait ? Math.min(720, usableH * 0.72) : Math.min(520, usableH * 0.78);
  const x = cx - cardW / 2;
  const y = cy - cardH / 2;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawCtaSurface(ctx, x, y, cardW, cardH, 32, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.08,
    borderColor: palette.accent,
    borderAlpha: 0.44,
    borderWidth: 2,
    elevation: 1.45,
  });
  drawBorderBeam(ctx, x, y, cardW, cardH, 32, anim.holdT * 0.14, palette.accent, 2.5);

  drawPill(ctx, 'TOPLULUK & BAĞLANTILAR', cx, y + 52, cardW * 0.72, palette.accent, palette, {
    filled: true,
    fontSize: 15,
  });

  const tl = fitTextLayout(ctx, scene.title || 'Topluluğa Katıl', cardW - 96, isPortrait ? 58 : 60, 30, {
    weight: 900,
    maxLines: 2,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, y + (isPortrait ? 156 : 148), 'center', 'middle');

  // 3 clean community chips
  const chips = ['SOHBET / DISCORD', 'SOSYAL MEDYA', 'KAYNAKLAR'];
  const cGap = isPortrait ? 12 : 16;
  const cw = (cardW - (isPortrait ? 80 : 140) - cGap * 2) / 3;
  const chipY = y + (isPortrait ? 276 : 232);
  chips.forEach((lbl, idx) => {
    const chX = cx - (cw * 3 + cGap * 2) / 2 + idx * (cw + cGap);
    const cp = easeOutQuint(progress(localTime, 0.18 + idx * 0.08, 0.45));
    ctx.save();
    ctx.globalAlpha *= cp;
    drawSafeRoundRect(ctx, chX, chipY, cw, 44, 14);
    ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.06 : 0.07);
    ctx.fill();
    ctx.font = `700 ${isPortrait ? 12 : 14}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, chX + cw / 2, chipY + 22, cw - 16);
    ctx.restore();
  });

  // Prominent monospace link pill with bouncing downward arrows
  const linkW = Math.min(cardW - 88, 680);
  const linkY = y + (isPortrait ? 366 : 302);
  drawSafeRoundRect(ctx, cx - linkW / 2, linkY, linkW, 78, 18);
  ctx.fillStyle = hexToRgba(palette.accent, anim.isLight ? 0.12 : 0.16);
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  const arrowBob = Math.sin(anim.holdT * 4.5) * 5;
  ctx.font = `800 ${isPortrait ? 26 : 25}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(scene.handle || 'Link Açıklama Kısmında', cx, linkY + 39, linkW - 96);

  ctx.fillText('↓', cx + linkW / 2 - 28, linkY + 39 + arrowBob);
  ctx.fillText('↓', cx - linkW / 2 + 28, linkY + 39 + arrowBob);

  drawGlowingCtaButton(sctx, scene.buttonText || 'Açıklamaya Göz At', cx, y + cardH - (isPortrait ? 86 : 74), {
    height: isPortrait ? 78 : 70,
  });

  ctx.restore();
}

/* ============================================================================
 *  15. GERİ SAYIMLI KAPANIŞ — Radial Chronometer & Next Video Teaser
 * ========================================================================== */
function ctaCountdownNextClosing(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'grid');

  const safeDur = Math.max(0.8, duration);
  const frac = clamp(localTime / (safeDur * 0.92), 0, 1);
  const rem = Math.max(1, Math.ceil((1 - frac) * 5));
  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const r = safeArcRadius(isPortrait ? 128 : 132);
  const ringCx = isPortrait ? cx : width * 0.3;
  const ringCy = isPortrait ? height * 0.08 + usableH * 0.38 : height * 0.08 + usableH * 0.48;

  // Background disc & 36 chronometer ticks
  ctx.save();
  ctx.translate(ringCx, ringCy);
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(r + 22), 0, Math.PI * 2);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.25);
  ctx.lineWidth = 2;
  ctx.stroke();

  const ticks = 36;
  for (let i = 0; i < ticks; i++) {
    const a = -Math.PI / 2 + (i / ticks) * Math.PI * 2;
    const active = i / ticks < 1 - frac;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * (r - 12), Math.sin(a) * (r - 12));
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    ctx.strokeStyle = active ? palette.accent : hexToRgba(palette.text, 0.14);
    ctx.lineWidth = i % 3 === 0 ? 4.5 : 2.6;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // Sweeping drain arc + glowing tip dot
  const endA = -Math.PI / 2 + Math.PI * 2 * (1 - frac);
  ctx.save();
  ctx.shadowColor = hexToRgba(palette.accent, 0.6);
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(r - 28), -Math.PI / 2, endA);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(Math.cos(endA) * (r - 28), Math.sin(endA) * (r - 28), safeArcRadius(8), 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  const pulse = 1 + (frac > 0.6 ? Math.abs(Math.sin(anim.holdT * 6)) * 0.08 : 0);
  ctx.scale(pulse, pulse);
  ctx.font = `900 ${Math.round(r * 0.8)}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(rem), 0, 4);
  ctx.restore();

  const isEn = sctx.outputLanguage === 'en';
  if (!isPortrait) {
    const rightX = width * 0.5;
    const slotW = Math.min(640, width - rightX - 96);
    const slotH = Math.round(slotW * 9 / 16);
    const slotY = ringCy - slotH / 2 - 42;
    drawPill(ctx, isEn ? 'NEXT EPISODE STARTING' : 'SIRADAKİ BÖLÜM BAŞLIYOR', rightX, slotY - 40, slotW, palette.accent, palette, {
      align: 'left',
      dot: true,
    });
    drawEndScreenSlot(ctx, rightX, slotY, slotW, slotH, scene.title || (isEn ? "Don't Miss the Next Video" : 'Bir Sonraki Videoyu Kaçırma'), 'UP NEXT', palette, anim.holdT, 0);
    drawGlowingCtaButton(sctx, scene.buttonText || (isEn ? 'Subscribe' : 'Abone Ol'), rightX + slotW / 2, slotY + slotH + 74, {
      showPlayIcon: true,
    });
  } else {
    drawPill(ctx, isEn ? 'NEXT EPISODE STARTING' : 'SIRADAKİ BÖLÜM BAŞLIYOR', cx, ringCy - r - 64, width - 120, palette.accent, palette, {
      dot: true,
    });
    const tl = fitTextLayout(ctx, scene.title || (isEn ? "Don't Miss the Next Video" : 'Bir Sonraki Videoyu Kaçırma'), width - 110, 46, 26, {
      weight: 900,
      maxLines: 2,
    });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tl, cx, ringCy + r + 88, 'center', 'middle');

    const slotW = width - 160;
    const slotH = Math.min(340, Math.round(slotW * 9 / 16));
    const slotY = ringCy + r + 158;
    if (slotY + slotH + 100 < anim.safeBottomY) {
      drawEndScreenSlot(ctx, cx - slotW / 2, slotY, slotW, slotH, isEn ? 'RECOMMENDED VIDEO' : 'ÖNERİLEN VİDEO', 'UP NEXT', palette, anim.holdT, 0);
    }
    drawGlowingCtaButton(sctx, scene.buttonText || (isEn ? 'Subscribe' : 'Abone Ol'), cx, anim.safeBottomY - 76, {
      showPlayIcon: true,
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  16. OYUNCU JENERİK AKIŞI — Soft-Masked Cinema Credits Roll
 * ========================================================================== */
function ctaPlayerCreditsRoll(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal');

  const cx = width * 0.5;
  const scrollP = clamp(localTime / Math.max(1, duration));
  const boxTop = isPortrait ? 140 : 100;
  const boxBot = anim.safeBottomY - 148;
  const boxH = Math.max(260, boxBot - boxTop);

  const isEn = sctx.outputLanguage === 'en';
  const lines = isEn
    ? [
        { role: 'PRODUCED BY', text: scene.channelName || 'Wero Studio' },
        { role: 'CHANNEL & HANDLE', text: scene.handle || '@werostudio' },
        { role: 'FEATURED', text: scene.title || 'Continue Watching Next' },
        { role: 'NEXT UP', text: scene.subtitle || 'Watch the next chapter right here' },
        { role: 'NEXT STEP', text: 'Subscribe · Like · Comment' },
      ]
    : [
        { role: 'HAZIRLAYAN', text: scene.channelName || 'Wero Studio' },
        { role: 'KANAL & HESAP', text: scene.handle || '@werostudio' },
        { role: 'TEŞEKKÜRLER', text: scene.title || 'İzlediğiniz İçin Teşekkürler' },
        { role: 'ÖZEL NOT', text: scene.subtitle || 'Yeni bölümlerde görüşmek üzere!' },
        { role: 'SONRAKİ ADIM', text: 'Abone Ol · Beğen · Yorum Yap' },
      ];

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;

  // Clipping region with decorative vertical side tracks
  ctx.save();
  ctx.beginPath();
  ctx.rect(48, boxTop, width - 96, boxH);
  ctx.clip();

  const rowStep = isPortrait ? 156 : 128;
  const baseY = boxTop + boxH * 0.72 - scrollP * (lines.length * rowStep * 0.65);

  lines.forEach((entry, i) => {
    const ry = baseY + i * rowStep;
    // Soft alpha fade near top & bottom edges of credits window
    const topFade = clamp((ry - boxTop) / 110);
    const botFade = clamp((boxBot - ry) / 110);
    const alpha = Math.min(topFade, botFade);
    if (alpha <= 0.01) return;

    ctx.save();
    ctx.globalAlpha *= alpha;
    drawPill(ctx, entry.role, cx, ry, width * 0.6, palette.accent, palette, {
      mono: true,
      fontSize: 13,
      height: 26,
    });
    const tl = fitTextLayout(ctx, entry.text, width - 160, isPortrait ? 46 : 48, 22, {
      weight: 900,
      maxLines: 1,
    });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tl, cx, ry + 48, 'center', 'middle');

    if (i < lines.length - 1) {
      ctx.fillStyle = hexToRgba(palette.accent, 0.25);
      ctx.fillRect(cx - 32, ry + rowStep * 0.64, 64, 2);
    }
    ctx.restore();
  });
  ctx.restore();

  // Elegant top/bottom horizontal separator lines
  ctx.strokeStyle = hexToRgba(palette.accent, 0.28);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(width * 0.16, boxTop);
  ctx.lineTo(width * 0.84, boxTop);
  ctx.moveTo(width * 0.16, boxBot);
  ctx.lineTo(width * 0.84, boxBot);
  ctx.stroke();

  drawGlowingCtaButton(sctx, scene.buttonText || (isEn ? 'Subscribe' : 'Abone Ol'), cx, anim.safeBottomY - 68, {
    showPlayIcon: true,
  });

  ctx.restore();
}

/* ============================================================================
 *  17. 3 ÇIKARIMLI ÖZET — Key Takeaways Recap & Checkmarks
 * ========================================================================== */
function ctaThreeTakeawaysClosing(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid');

  const padX = isPortrait ? 64 : 140;
  const maxW = width - padX * 2;
  const topY = isPortrait ? height * 0.08 : height * 0.085;
  const cx = width * 0.5;
  const activeIdx = Math.min(
    2,
    Math.floor(clamp((localTime - 0.25) / Math.max(1.0, sctx.duration * 0.58)) * 3)
  );

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const isEn = sctx.outputLanguage === 'en';
  drawPill(ctx, isEn ? 'QUICK RECAP' : 'HIZLI ÖZET', cx, topY + 20, maxW * 0.5, sem.emerald, palette, { dot: true });
  const tl = fitTextLayout(ctx, scene.title || (isEn ? '3 Key Takeaways' : 'Özetle 3 Önemli Nokta'), maxW, isPortrait ? 52 : 52, 26, {
    weight: 900,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, topY + 76, 'center', 'middle');

  const takeaways = isEn
    ? [
        scene.subtitle.trim() || 'Dial in these settings for peak performance',
        `Follow ${scene.channelName || 'our channel'} for more deep dives`,
        scene.handle.trim() || 'Subscribe and turn on notifications',
      ]
    : [
        scene.subtitle.trim() || 'Doğru ayarlarla maksimum akıcılık elde et',
        `${scene.channelName || 'Kanalımız'} ile yeni rehberleri takip et`,
        scene.handle.trim() || 'Abone olup bildirim zilini açık tut',
      ];
  const startY = topY + (isPortrait ? 156 : 144);
  const availForRows = Math.max(260, anim.safeBottomY - 140 - startY);
  const rowGap = isPortrait ? 24 : 20;
  const rowH = Math.min(isPortrait ? 148 : 112, (availForRows - rowGap * 2) / 3);

  takeaways.forEach((txt, i) => {
    const rp = easeOutBack(progress(localTime, 0.14 + i * 0.13, 0.58), 1.12);
    const y = startY + i * (rowH + rowGap);
    const hot = i === activeIdx;

    ctx.save();
    ctx.globalAlpha *= clamp(rp * 1.2);
    ctx.translate(hot ? 8 : 0, (1 - rp) * 28);

    drawCtaSurface(ctx, padX, y, maxW, rowH, 22, palette, {
      tintColor: hot ? palette.accent : sem.emerald,
      tintAlpha: hot ? 0.1 : 0.04,
      borderColor: hot ? palette.accent : palette.text,
      borderAlpha: hot ? 0.58 : 0.12,
      borderWidth: hot ? 2.4 : 1.4,
      elevation: hot ? 1.4 : 0.9,
    });

    // Number crest left
    const nbS = Math.min(58, rowH - 32);
    drawSafeRoundRect(ctx, padX + 24, y + (rowH - nbS) / 2, nbS, nbS, 14);
    ctx.fillStyle = hot ? palette.accent : hexToRgba(palette.accent, 0.18);
    ctx.fill();
    ctx.font = `900 24px ${FONT_MONO}`;
    ctx.fillStyle = hot ? getContrastText(palette.accent) : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`0${i + 1}`, padX + 24 + nbS / 2, y + rowH / 2 + 1);

    const layout = fitTextLayout(ctx, txt, maxW - nbS - 134, isPortrait ? 28 : 27, 17, {
      weight: 700,
      maxLines: 2,
    });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, layout, padX + 46 + nbS, y + rowH / 2, 'left', 'middle');

    // Checkmark circle right
    const chkX = padX + maxW - 44;
    ctx.beginPath();
    ctx.arc(chkX, y + rowH / 2, safeArcRadius(18), 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(sem.emerald, hot ? 0.95 : 0.24);
    ctx.fill();
    ctx.strokeStyle = hot ? '#FFFFFF' : sem.emerald;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(chkX - 7, y + rowH / 2);
    ctx.lineTo(chkX - 1, y + rowH / 2 + 6);
    ctx.lineTo(chkX + 8, y + rowH / 2 - 5);
    ctx.stroke();
    ctx.restore();
  });

  drawGlowingCtaButton(sctx, scene.buttonText || (isEn ? 'Subscribe' : 'Abone Ol'), cx, anim.safeBottomY - 68, {
    showPlayIcon: true,
  });

  ctx.restore();
}

/* ============================================================================
 *  18. SEN KAÇ ALIRDIN? — Interactive 1..10 Score Strip Challenge
 * ========================================================================== */
function ctaGuessYourScoreCard(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'radial');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.49;
  const cardW = Math.min(isPortrait ? width - 92 : 1120, width - 80);
  const cardH = isPortrait ? 620 : 500;
  const x = cx - cardW / 2;
  const y = cy - cardH / 2;

  const activeScore = (Math.floor(anim.holdT * 2.2) % 10) + 1;
  const scoreColor =
    activeScore >= 9 ? sem.emerald : activeScore >= 7 ? palette.accent : activeScore >= 4 ? sem.amber : sem.crimson;
  const isEn = sctx.outputLanguage === 'en';
  const reaction = isEn
    ? activeScore >= 9 ? 'LEGENDARY!' : activeScore >= 7 ? 'GREAT!' : activeScore >= 4 ? 'SOLID' : 'TOUGH!'
    : activeScore >= 9 ? 'EFSANE!' : activeScore >= 7 ? 'ÇOK İYİ!' : activeScore >= 4 ? 'ORTA' : 'ZORLU!';

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawCtaSurface(ctx, x, y, cardW, cardH, 34, palette, {
    tintColor: scoreColor,
    tintAlpha: 0.08,
    borderColor: scoreColor,
    borderAlpha: 0.48,
    borderWidth: 2.4,
    elevation: 1.45,
  });
  drawBorderBeam(ctx, x, y, cardW, cardH, 34, anim.holdT * 0.16, scoreColor, 2.8);

  drawPill(ctx, isEn ? "WHAT'S YOUR SCORE?" : 'SENİN PUANIN KAÇ?', cx, y + 52, cardW * 0.65, scoreColor, palette, { dot: true });

  const tl = fitTextLayout(ctx, scene.title || (isEn ? 'How Would You Rate This?' : 'Sen Olsan Kaç Verirdin?'), cardW - 96, isPortrait ? 52 : 58, 28, {
    weight: 900,
    maxLines: 2,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, y + (isPortrait ? 156 : 148), 'center', 'middle');

  // Dynamic feedback badge above active number
  const rowW = cardW - (isPortrait ? 64 : 112);
  const gap = isPortrait ? 8 : 12;
  const pillW = (rowW - gap * 9) / 10;
  const pillH = isPortrait ? 78 : 76;
  const sy = cy + (isPortrait ? 44 : 26);
  const startX = cx - rowW / 2;

  for (let n = 1; n <= 10; n++) {
    const px = startX + (n - 1) * (pillW + gap);
    const hot = n === activeScore;
    const filled = n <= activeScore;
    const col = n >= 9 ? sem.emerald : n >= 7 ? palette.accent : n >= 4 ? sem.amber : sem.crimson;
    const bump = hot ? easeOutBack(0.75, 1.35) : 1;

    ctx.save();
    ctx.translate(px + pillW / 2, sy + pillH / 2 + (hot ? -8 : 0));
    ctx.scale(bump * (hot ? 1.08 : 1), bump * (hot ? 1.08 : 1));
    ctx.translate(-(px + pillW / 2), -(sy + pillH / 2));

    drawSafeRoundRect(ctx, px, sy, pillW, pillH, 14);
    ctx.fillStyle = hot ? col : filled ? hexToRgba(col, 0.28) : hexToRgba(palette.text, 0.08);
    ctx.fill();
    if (hot) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    ctx.font = `900 ${isPortrait ? 26 : 28}px ${FONT_MONO}`;
    ctx.fillStyle = hot ? getContrastText(col) : filled ? palette.text : palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), px + pillW / 2, sy + pillH / 2 + 1);
    ctx.restore();
  }

  // Live reaction pill
  const activeX = startX + (activeScore - 1) * (pillW + gap) + pillW / 2;
  drawPill(ctx, reaction, clamp(activeX, x + 78, x + cardW - 78), sy - 38, 160, scoreColor, palette, {
    filled: true,
    fontSize: 13,
    height: 28,
  });

  drawGlowingCtaButton(sctx, scene.buttonText || (isEn ? 'Drop Your Score' : 'Yorumda Paylaş'), cx, y + cardH - (isPortrait ? 84 : 74), {
    scale: easeOutBack(progress(localTime, 0.3, 0.56), 1.18),
    color: scoreColor,
  });

  ctx.restore();
}

/* ============================================================================
 *  19. ÇİFT VİDEO + LOGO — Symmetrical Dual End-Screen Frames + Center Emblem
 * ========================================================================== */
function ctaDualVideoCenterLogo(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'grid');

  const cx = width * 0.5;
  const topY = isPortrait ? height * 0.08 : height * 0.08;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const isEn = sctx.outputLanguage === 'en';
  const tl = fitTextLayout(ctx, scene.title || (isEn ? 'Keep Watching' : 'İzlemeye Devam Et'), width - 120, isPortrait ? 52 : 50, 26, {
    weight: 900,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, tl, cx, topY + 46, 'center', 'middle');

  let logoY = 0;
  if (!isPortrait) {
    const slotW = Math.min(580, (width - 280) / 2);
    const slotH = Math.round(slotW * 9 / 16);
    const gap = 128;
    const sy = topY + 132;
    logoY = sy + slotH / 2;

    drawEndScreenSlot(ctx, cx - gap / 2 - slotW, sy, slotW, slotH, isEn ? 'PREVIOUS VIDEO' : 'ÖNCEKİ BÖLÜM', isEn ? 'PART 1' : 'BÖLÜM 1', palette, anim.holdT, 0);
    drawEndScreenSlot(ctx, cx + gap / 2, sy, slotW, slotH, isEn ? 'NEXT VIDEO' : 'SIRADAKİ VİDEO', isEn ? 'NEW' : 'YENİ', palette, anim.holdT, 1.4);
  } else {
    const slotW = width - 152;
    const slotH = Math.min(390, Math.round(slotW * 9 / 16));
    const sy1 = topY + 114;
    const sy2 = sy1 + slotH + 108;
    logoY = sy1 + slotH + 54;

    drawEndScreenSlot(ctx, cx - slotW / 2, sy1, slotW, slotH, isEn ? 'PREVIOUS VIDEO' : 'ÖNCEKİ BÖLÜM', isEn ? 'PART 1' : 'BÖLÜM 1', palette, anim.holdT, 0);
    drawEndScreenSlot(ctx, cx - slotW / 2, sy2, slotW, slotH, isEn ? 'NEXT VIDEO' : 'SIRADAKİ VİDEO', isEn ? 'NEW' : 'YENİ', palette, anim.holdT, 1.4);
  }

  // Bridging central logo medallion with orbiting accent arc
  const avR = safeArcRadius(isPortrait ? 78 : 88);
  const pop = easeOutBack(progress(localTime, 0.2, 0.65), 1.25);
  ctx.save();
  ctx.translate(cx, logoY);
  ctx.scale(pop, pop);

  ctx.save();
  ctx.rotate(anim.holdT * 0.7);
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(avR + 14), 0, Math.PI * 1.15);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  drawAvatarEmblem(ctx, 0, 0, avR, scene.channelName, palette, { borderWidth: 6 });
  ctx.restore();

  drawGlowingCtaButton(sctx, scene.buttonText || 'Abone Ol', cx, anim.safeBottomY - 70, {
    showPlayIcon: true,
  });

  ctx.restore();
}

/* ============================================================================
 *  20. SHORTS HIZLI LOOP — High-Energy Seamless Replay Finale
 * ========================================================================== */
function ctaShortsEnergyLoop(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait } = sctx;
  const anim = getCtaAnimState(sctx, { loopSeamless: true });
  drawCtaAtmosphere(sctx, 'radial');

  const cx = width * 0.5;
  const usableH = anim.safeBottomY - height * 0.08;
  const cy = height * 0.08 + usableH * 0.48;
  const spin = anim.holdT * 3.1;
  const p = easeOutBack(progress(localTime, 0, 0.46), 1.32);

  // Subtle seamless zoom converge toward end so replay connects smoothly
  const loopTail = progress(localTime, Math.max(0.2, duration - 0.55), 0.55);
  const loopScale = 1 + easeInCubic(loopTail) * 0.14;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;

  // Radiating speed bursts from center
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(anim.holdT * 0.22);
  const rays = 16;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    const inner = safeArcRadius(Math.min(width, height) * (0.28 + (i % 2) * 0.06));
    const outer = safeArcRadius(Math.max(width, height) * 0.65);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
    ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
    ctx.strokeStyle = hexToRgba(palette.accent, (anim.isLight ? 0.09 : 0.13) * (0.6 + 0.4 * Math.sin(anim.holdT * 4 + i)));
    ctx.lineWidth = i % 2 === 0 ? 3 : 1.5;
    ctx.stroke();
  }
  ctx.restore();

  ctx.translate(cx, cy);
  ctx.scale(loopScale, loopScale);

  // Rotating twin energy loop arrows icon
  const iconY = isPortrait ? -210 : -168;
  ctx.save();
  ctx.translate(0, iconY);
  ctx.rotate(spin);

  const ringR = safeArcRadius(isPortrait ? 64 : 58);
  [0, Math.PI].forEach((offset) => {
    ctx.save();
    ctx.rotate(offset);
    ctx.shadowColor = hexToRgba(palette.accent, 0.55);
    ctx.shadowBlur = 16;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0.28, Math.PI - 0.35);
    ctx.stroke();

    // Crisp vector arrowhead at tip
    const ax = Math.cos(Math.PI - 0.35) * ringR;
    const ay = Math.sin(Math.PI - 0.35) * ringR;
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(Math.PI - 0.35 + Math.PI / 2);
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-10, -11);
    ctx.lineTo(-6, 0);
    ctx.lineTo(-10, 11);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();
  });
  ctx.restore();

  // Headline & energy pill
  const tl = fitTextLayout(ctx, scene.title || 'Ve İşte Bu Yüzden...', width - 120, isPortrait ? 82 : 94, 38, {
    weight: 900,
    maxLines: 2,
    lineHeightRatio: 1.06,
  });
  ctx.save();
  ctx.scale(0.88 + 0.12 * p, 0.88 + 0.12 * p);
  ctx.fillStyle = palette.text;
  ctx.shadowColor = hexToRgba(palette.accent, anim.isLight ? 0.1 : 0.3);
  ctx.shadowBlur = 24;
  drawFittedLines(ctx, tl, 0, -24, 'center', 'middle');
  ctx.restore();

  // Orbiting corner sparkles
  drawSparkle(ctx, -220, iconY - 10, 18, palette.accent, anim.holdT * 2.1, 0.92);
  drawSparkle(ctx, 220, iconY + 14, 15, '#FFFFFF', -anim.holdT * 2.4, 0.9);

  drawGlowingCtaButton(sctx, scene.buttonText || 'Tekrar İzle ↻', 0, isPortrait ? 196 : 162, {
    scale: p,
    height: isPortrait ? 88 : 78,
  });

  ctx.restore();
}
