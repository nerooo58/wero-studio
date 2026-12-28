import { CardItem, CardsScene, ThemePalette } from '../../types';
import {
  drawRoundedRect,
  getContrastText,
  getLuminance,
  hexToRgba,
  wrapTextLines,
} from '../../engine/canvasHelpers';
import {
  clamp,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  progress,
} from '../../engine/easing';
import {
  drawSceneText,
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import { renderCardsProTemplate } from './cardsProTemplates';
import { renderCardsStudioTemplate } from './cardsStudioTemplates';

/* ============================================================================
 *  MOTION GRAPHICS HELPERS (scoped exclusively to Kartlar / Vurgu)
 * ========================================================================== */

function easeOutQuint(t: number): number {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 5);
}

function easeInCubic(t: number): number {
  const x = clamp(t);
  return x * x * x;
}

function easeInOutQuart(t: number): number {
  const x = clamp(t);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
}

function isLightPalette(palette: ThemePalette): boolean {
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
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixHex(a: string, b: string, t: number): string {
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

function safeUpperTr(text: string): string {
  return (text || '').toLocaleUpperCase('tr-TR');
}

function safeRadius(r: number, w: number, h: number): number {
  return Math.max(0, Math.min(r, Math.max(0, w) / 2, Math.max(0, h) / 2));
}

function drawSafeRoundRect(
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

function drawCustomRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rTL: number,
  rTR: number,
  rBR: number,
  rBL: number
): void {
  const sw = Math.max(0, w);
  const sh = Math.max(0, h);
  const maxR = Math.min(sw, sh) / 2;
  const tl = Math.max(0, Math.min(rTL, maxR));
  const tr = Math.max(0, Math.min(rTR, maxR));
  const br = Math.max(0, Math.min(rBR, maxR));
  const bl = Math.max(0, Math.min(rBL, maxR));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + sw - tr, y);
  if (tr > 0) ctx.quadraticCurveTo(x + sw, y, x + sw, y + tr);
  ctx.lineTo(x + sw, y + sh - br);
  if (br > 0) ctx.quadraticCurveTo(x + sw, y + sh, x + sw - br, y + sh);
  ctx.lineTo(x + bl, y + sh);
  if (bl > 0) ctx.quadraticCurveTo(x, y + sh, x, y + sh - bl);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

interface SemanticColors {
  emerald: string;
  emeraldSoft: string;
  crimson: string;
  crimsonSoft: string;
  amber: string;
  amberSoft: string;
  gold: string;
  cyan: string;
}

function getSemanticColors(palette: ThemePalette): SemanticColors {
  const light = isLightPalette(palette);
  return {
    emerald: light ? '#059669' : '#10B981',
    emeraldSoft: light ? '#10B981' : '#34D399',
    crimson: light ? '#DC2626' : '#EF4444',
    crimsonSoft: light ? '#EF4444' : '#F87171',
    amber: light ? '#D97706' : '#F59E0B',
    amberSoft: light ? '#F59E0B' : '#FBBF24',
    gold: light ? '#CA8A04' : '#FBBF24',
    cyan: light ? '#0284C7' : '#38BDF8',
  };
}

/** Smooth per-item staggered exit progress [0..1] during phase.exitRaw */
function getStaggerExit(
  exitRaw: number,
  index: number,
  total: number,
  reverse = false
): number {
  if (exitRaw <= 0) return 0;
  if (total <= 1) return easeInCubic(exitRaw);
  const order = reverse ? total - 1 - index : index;
  const delay = (order / Math.max(1, total - 1)) * 0.34;
  return easeInCubic(clamp((exitRaw - delay) / (1 - 0.34)));
}

/** Smoothly progresses across [0..n-1] and holds steadily on the final card without looping back */
function getCycleFloat(sctx: SceneRenderContext, n: number, _speed = 0.65): number {
  if (n <= 1) return 0;
  const holdStart = Math.min(0.9, sctx.duration * 0.16);
  const elapsed = Math.max(0, sctx.localTime - holdStart);
  const activeSpan = Math.max(1.0, sctx.duration - holdStart - sctx.duration * 0.22);
  const sweepDur = Math.min(activeSpan, Math.max(1.1, (n - 1) * 0.65));
  const t = clamp(elapsed / sweepDur);
  return easeInOutCubic(t) * (n - 1);
}

/** Smooth Gaussian-like weight [0..1] showing how focused card `i` is at `cyclePos` */
function getFocusWeight(cyclePos: number, index: number, total: number): number {
  if (total <= 1) return 1;
  const d = Math.abs(cyclePos - index);
  return Math.max(0, 1 - d * 1.35);
}

/** Clean Turkish-safe fitted text helper — never overflows box */
interface FittedText {
  fontSize: number;
  lineHeight: number;
  lines: string[];
  totalHeight: number;
}

function fitTextLayout(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxHeight: number,
  startSize: number,
  minSize: number,
  weight: number,
  fontFamily: string,
  maxLines: number,
  lineHeightMult = 1.18
): FittedText {
  const clean = (text || '').trim();
  const safeMaxW = Math.max(24, maxWidth);
  const safeMaxH = Math.max(14, maxHeight);
  if (!clean) {
    return { fontSize: minSize, lineHeight: minSize * lineHeightMult, lines: [], totalHeight: 0 };
  }

  let size = Math.max(minSize, startSize);
  while (size >= minSize) {
    ctx.font = `${weight} ${size}px ${fontFamily}`;
    const lines = wrapTextLines(ctx, clean, safeMaxW, maxLines);
    const lineHeight = size * lineHeightMult;
    const widest = lines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
    const totalH = lines.length * lineHeight;
    if (widest <= safeMaxW + 2 && totalH <= safeMaxH + 2) {
      return { fontSize: size, lineHeight, lines, totalHeight: totalH };
    }
    size -= size > 36 ? 2 : 1;
  }

  ctx.font = `${weight} ${minSize}px ${fontFamily}`;
  const lines = wrapTextLines(ctx, clean, safeMaxW, maxLines);
  const lh = minSize * lineHeightMult;
  return { fontSize: minSize, lineHeight: lh, lines, totalHeight: lines.length * lh };
}

function drawFittedLines(
  ctx: CanvasRenderingContext2D,
  fit: FittedText,
  x: number,
  y: number,
  color: string,
  weight: number,
  fontFamily: string,
  align: CanvasTextAlign = 'left',
  baseline: CanvasTextBaseline = 'top'
): number {
  if (fit.lines.length === 0) return 0;
  ctx.font = `${weight} ${fit.fontSize}px ${fontFamily}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  fit.lines.forEach((line, i) => {
    ctx.fillText(line, x, y + i * fit.lineHeight);
  });
  return fit.totalHeight;
}

/** Smoothly draws a traveling luminous glint around a rounded card border */
function drawBorderBeam(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  phase01: number,
  alpha = 0.85,
  lineWidth = 2.4
): void {
  const sw = Math.max(2, w);
  const sh = Math.max(2, h);
  const rr = safeRadius(r, sw, sh);
  const perim = Math.max(40, 2 * (sw + sh) - 8 * rr + 2 * Math.PI * rr);
  const segLen = Math.max(44, perim * 0.22);
  const offset = -((phase01 % 1) + 1) % 1 * perim;

  ctx.save();
  ctx.strokeStyle = hexToRgba(color, clamp(alpha));
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.setLineDash([segLen, perim]);
  ctx.lineDashOffset = offset;
  drawRoundedRect(ctx, x, y, sw, sh, rr);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/** Subtle diagonal light sheen sweeping strictly across a card surface */
function drawDiagonalSheen(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  sheenT: number,
  color: string,
  alpha: number
): void {
  if (alpha <= 0.005 || w < 40 || h < 40) return;
  const bandW = Math.max(70, w * 0.34);
  const cx = x - bandW + ((sheenT % 1) + 1) % 1 * (w + bandW * 2);

  ctx.save();
  drawSafeRoundRect(ctx, x, y, w, h, r);
  ctx.clip();
  const grad = ctx.createLinearGradient(cx - bandW * 0.5, y, cx + bandW * 0.5, y + h * 0.55);
  grad.addColorStop(0, hexToRgba(color, 0));
  grad.addColorStop(0.5, hexToRgba(color, alpha));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

/** Layered subtle ambient studio background tailored for cards */
function drawCardsAtmosphere(
  sctx: SceneRenderContext,
  variant: 'grid' | 'radial' | 'minimal',
  extraAccent?: string
): void {
  drawStudioBackground(sctx, variant);
  const { ctx, width, height, palette, globalTime } = sctx;
  const light = isLightPalette(palette);
  const glowColor = extraAccent || palette.accent;

  // Secondary balanced lower-right glow for richer spatial depth
  const gx = width * (0.82 + Math.cos(globalTime * 0.24) * 0.06);
  const gy = height * (0.76 + Math.sin(globalTime * 0.2) * 0.05);
  const rad = Math.max(width, height) * 0.48;
  const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, rad);
  grad.addColorStop(0, hexToRgba(glowColor, light ? 0.07 : 0.1));
  grad.addColorStop(1, hexToRgba(glowColor, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Faint floating dust specks (behind cards, never distracting)
  const count = 14;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const px = ((i * 197.3 + globalTime * (8 + (i % 3) * 4)) % (width + 40)) - 20;
    const py = ((i * 131.7 + Math.sin(globalTime * 0.55 + i) * 32) % height + height) % height;
    const pr = 1.5 + (i % 3) * 1.1;
    const pa = (light ? 0.08 : 0.14) * (0.45 + 0.55 * Math.sin(globalTime * 1.4 + i * 1.9));
    ctx.fillStyle = hexToRgba(i % 4 === 0 ? glowColor : palette.text, pa);
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Crisp studio header with optional kicker pill, animated rule, and exit sync */
function drawEditorialHeader(
  scene: CardsScene,
  sctx: SceneRenderContext,
  options?: {
    center?: boolean;
    kicker?: string;
    kickerColor?: string;
    topPad?: number;
    maxTitleLines?: number;
  }
): number {
  const { ctx, width, palette, isPortrait, phase } = sctx;
  const light = isLightPalette(palette);
  const center = options?.center ?? isPortrait;
  const padX = isPortrait ? 68 : 108;
  const maxW = width - padX * 2;
  const top = options?.topPad ?? (isPortrait ? 104 : 62);
  const enterP = easeOutQuint(progress(sctx.localTime, 0, 0.52));
  const exitP = phase.exitEased;
  const alpha = Math.min(1, enterP * 1.35) * (1 - exitP);
  const shiftY = (1 - enterP) * -18 - exitP * 16;

  ctx.save();
  ctx.globalAlpha = clamp(alpha);
  ctx.translate(0, shiftY);

  let y = top;
  if (options?.kicker) {
    const kColor = options.kickerColor || palette.accent;
    const kText = safeUpperTr(options.kicker);
    const kSize = isPortrait ? 18 : 15;
    ctx.font = `700 ${kSize}px ${FONT_MONO}`;
    const kw = Math.min(maxW, Math.max(108, ctx.measureText(kText).width + 38));
    const kh = isPortrait ? 34 : 30;
    const kx = center ? (width - kw) / 2 : padX;

    ctx.fillStyle = hexToRgba(kColor, light ? 0.14 : 0.18);
    drawSafeRoundRect(ctx, kx, y, kw, kh, kh / 2);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(kColor, light ? 0.34 : 0.45);
    ctx.lineWidth = 1.25;
    drawSafeRoundRect(ctx, kx, y, kw, kh, kh / 2);
    ctx.stroke();

    // Small live beacon dot
    ctx.fillStyle = kColor;
    ctx.beginPath();
    ctx.arc(kx + 16, y + kh / 2, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = light ? mixHex(kColor, '#0F172A', 0.25) : kColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(kText, kx + 28, y + kh / 2 + 0.5);
    y += kh + (isPortrait ? 14 : 10);
  }

  // Title
  const tStart = isPortrait ? 54 : 50;
  const maxLines = options?.maxTitleLines ?? 2;
  const tFit = fitTextLayout(
    ctx,
    scene.title || 'Öne Çıkan Kartlar',
    center ? maxW : maxW * 0.92,
    tStart * maxLines * 1.18,
    tStart,
    isPortrait ? 30 : 28,
    800,
    FONT_DISPLAY,
    maxLines,
    1.1
  );
  ctx.font = `800 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const th = drawSceneText(
    sctx,
    scene.title || 'Öne Çıkan Kartlar',
    center ? width / 2 : padX,
    y,
    center ? maxW : maxW * 0.92,
    tFit.lineHeight,
    { align: center ? 'center' : 'left', maxLines }
  );
  y += Math.max(tFit.fontSize, th) + 8;

  // Subtitle
  if (scene.subtitle.trim()) {
    const sStart = isPortrait ? 25 : 22;
    const sFit = fitTextLayout(
      ctx,
      scene.subtitle,
      center ? maxW * 0.94 : maxW * 0.72,
      sStart * 1.5,
      sStart,
      16,
      400,
      FONT_BODY,
      1,
      1.3
    );
    ctx.font = `400 ${sFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    const sh = drawSceneText(
      sctx,
      scene.subtitle,
      center ? width / 2 : padX,
      y,
      center ? maxW * 0.94 : maxW * 0.72,
      sFit.lineHeight,
      { align: center ? 'center' : 'left', maxLines: 1, delayFrac: 0.18 }
    );
    y += sh + 8;
  }

  // Animated crisp accent underline bar
  const ruleW = (isPortrait ? 92 : 108) * easeOutExpo(progress(sctx.localTime, 0.14, 0.55));
  if (ruleW > 2) {
    const rx = center ? width / 2 - ruleW / 2 : padX;
    const ry = y + 2;
    ctx.fillStyle = palette.accent;
    drawSafeRoundRect(ctx, rx, ry, ruleW, 4, 2);
    ctx.fill();
    y += 12;
  }

  ctx.restore();
  return y;
}

type CardVariant = 'surface' | 'accent' | 'emerald' | 'crimson' | 'amber' | 'gold' | 'muted';

interface ProCardOptions {
  variant?: CardVariant;
  radius?: number;
  pad?: number;
  focus?: number; // 0..1 active spotlight elevation
  overrideLabel?: string;
  hideIndexWatermark?: boolean;
  hideTopBar?: boolean;
  sheenPhase?: number;
  borderBeam?: boolean;
  compact?: boolean;
  badgeText?: string;
  badgeColor?: string;
  maxTitleLines?: number;
  maxDescLines?: number;
  topInset?: number;
  bottomInset?: number;
  dimFactor?: number;
}

/**
 * Multi-layered motion graphics card face with:
 * - Contact + ambient elevation shadows
 * - Rich diagonal gradient surface
 * - Top bevel highlight hairline
 * - Subtle sweeping sheen glint
 * - Optional traveling border beam on focus
 * - Turkish-safe auto-fitted Label / Title / Description hierarchy
 */
function drawProCard(
  sctx: SceneRenderContext,
  card: CardItem,
  index: number,
  x: number,
  y: number,
  w: number,
  h: number,
  options?: ProCardOptions
): void {
  if (w < 24 || h < 24) return;
  const { ctx, palette } = sctx;
  const light = isLightPalette(palette);
  const sem = getSemanticColors(palette);
  const variant: CardVariant = options?.variant ?? 'surface';
  const focus = clamp(options?.focus ?? 0);
  const radius = safeRadius(options?.radius ?? 22, w, h);
  const pad =
    options?.pad ?? Math.max(18, Math.min(34, Math.round(Math.min(w * 0.08, h * 0.11))));

  // Resolve colors cleanly per variant
  let bgStart = palette.card;
  let bgEnd = light ? mixHex(palette.card, palette.background, 0.45) : mixHex(palette.card, '#05070B', 0.32);
  let fg = palette.text;
  let subFg = palette.muted;
  let accentCol = palette.accent;
  let borderBase = light ? '#0F172A' : '#FFFFFF';
  let borderAlpha = light ? 0.1 : 0.11;

  if (variant === 'accent') {
    bgStart = mixHex(palette.accent, '#FFFFFF', light ? 0.08 : 0.12);
    bgEnd = mixHex(palette.accent, '#000000', light ? 0.12 : 0.24);
    fg = getContrastText(palette.accent);
    subFg = hexToRgba(fg, 0.86);
    accentCol = fg;
    borderBase = fg;
    borderAlpha = 0.28;
  } else if (variant === 'emerald') {
    bgStart = mixHex(sem.emerald, '#FFFFFF', 0.06);
    bgEnd = mixHex(sem.emerald, '#022C22', 0.35);
    fg = '#FFFFFF';
    subFg = 'rgba(255,255,255,0.88)';
    accentCol = '#D1FAE5';
    borderBase = '#A7F3D0';
    borderAlpha = 0.38;
  } else if (variant === 'crimson') {
    bgStart = mixHex(sem.crimson, '#FFFFFF', 0.05);
    bgEnd = mixHex(sem.crimson, '#450A0A', 0.35);
    fg = '#FFFFFF';
    subFg = 'rgba(255,255,255,0.88)';
    accentCol = '#FEE2E2';
    borderBase = '#FECACA';
    borderAlpha = 0.36;
  } else if (variant === 'amber') {
    bgStart = mixHex(sem.amber, '#FFFFFF', 0.08);
    bgEnd = mixHex(sem.amber, '#451A03', 0.32);
    fg = '#FFFFFF';
    subFg = 'rgba(255,255,255,0.9)';
    accentCol = '#FEF3C7';
    borderBase = '#FDE68A';
    borderAlpha = 0.36;
  } else if (variant === 'gold') {
    bgStart = mixHex(sem.gold, '#FEF08A', 0.18);
    bgEnd = mixHex('#B45309', '#78350F', 0.35);
    fg = '#0F172A';
    subFg = 'rgba(15,23,42,0.82)';
    accentCol = '#0F172A';
    borderBase = '#FEF08A';
    borderAlpha = 0.55;
  } else if (variant === 'muted') {
    bgStart = mixHex(palette.card, palette.background, 0.35);
    bgEnd = mixHex(palette.card, '#000000', light ? 0.08 : 0.42);
    fg = hexToRgba(palette.text, 0.72);
    subFg = hexToRgba(palette.muted, 0.75);
    accentCol = sem.crimsonSoft;
    borderBase = palette.text;
    borderAlpha = 0.1;
  }

  // 1. Multi-layer elevation shadow (stronger when focused)
  ctx.save();
  ctx.shadowColor = hexToRgba(
    variant === 'accent'
      ? palette.accent
      : variant === 'emerald'
        ? sem.emerald
        : '#000000',
    light
      ? variant === 'surface' || variant === 'muted'
        ? 0.09 + focus * 0.08
        : 0.24 + focus * 0.14
      : variant === 'surface' || variant === 'muted'
        ? 0.38 + focus * 0.2
        : 0.35 + focus * 0.22
  );
  ctx.shadowBlur = 22 + focus * 24;
  ctx.shadowOffsetY = 10 + focus * 8;
  const fillGrad = ctx.createLinearGradient(x, y, x + w * 0.85, y + h);
  fillGrad.addColorStop(0, bgStart);
  fillGrad.addColorStop(1, bgEnd);
  ctx.fillStyle = fillGrad;
  drawSafeRoundRect(ctx, x, y, w, h, radius);
  ctx.fill();
  ctx.restore();

  // 2. Clipped subtle internal polish (corner radial wash, watermark numeral, sheen)
  ctx.save();
  drawSafeRoundRect(ctx, x, y, w, h, radius);
  ctx.clip();

  // Subtle corner inner glow
  const glowR = Math.max(w, h) * 0.65;
  const cornerGrad = ctx.createRadialGradient(x + w * 0.92, y + h * 0.08, 0, x + w * 0.92, y + h * 0.08, glowR);
  cornerGrad.addColorStop(0, hexToRgba(variant === 'surface' ? palette.accent : '#FFFFFF', light ? 0.07 : 0.1 + focus * 0.09));
  cornerGrad.addColorStop(1, hexToRgba(accentCol, 0));
  ctx.fillStyle = cornerGrad;
  ctx.fillRect(x, y, w, h);

  // Subtle ghost numeral watermark inside bottom-right
  if (!options?.hideIndexWatermark && w >= 190 && h >= 130) {
    const wmSize = Math.round(Math.min(w * 0.42, h * 0.72));
    ctx.font = `900 ${wmSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = hexToRgba(fg, variant === 'surface' ? (light ? 0.045 : 0.05) : 0.09);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(String(index + 1).padStart(2, '0'), x + w - pad * 0.45, y + h + wmSize * 0.14);
  }

  // Sweeping sheen glint during hold
  if (options?.sheenPhase !== undefined) {
    drawDiagonalSheen(
      ctx,
      x,
      y,
      w,
      h,
      radius,
      options.sheenPhase,
      variant === 'surface' ? (light ? '#FFFFFF' : palette.accent) : '#FFFFFF',
      variant === 'surface' ? (light ? 0.28 : 0.07 + focus * 0.08) : 0.18 + focus * 0.1
    );
  }

  // Optional top bevel highlight line for glass precision
  const topBev = ctx.createLinearGradient(x, y, x + w, y);
  topBev.addColorStop(0, hexToRgba('#FFFFFF', 0));
  topBev.addColorStop(0.5, hexToRgba('#FFFFFF', variant === 'surface' ? (light ? 0.65 : 0.22 + focus * 0.18) : 0.42));
  topBev.addColorStop(1, hexToRgba('#FFFFFF', 0));
  ctx.strokeStyle = topBev;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + radius * 0.6, y + 1.2);
  ctx.lineTo(x + w - radius * 0.6, y + 1.2);
  ctx.stroke();
  ctx.restore();

  // 3. Base perimeter border
  ctx.save();
  ctx.strokeStyle =
    focus > 0.25 && variant === 'surface'
      ? hexToRgba(palette.accent, 0.25 + focus * 0.55)
      : hexToRgba(borderBase, borderAlpha + focus * 0.22);
  ctx.lineWidth = focus > 0.45 ? 2.4 : 1.4;
  drawSafeRoundRect(ctx, x, y, w, h, radius);
  ctx.stroke();
  ctx.restore();

  // 4. Optional animated border beam when focused
  if (options?.borderBeam && focus > 0.15) {
    drawBorderBeam(
      ctx,
      x,
      y,
      w,
      h,
      radius,
      variant === 'surface' ? palette.accent : '#FFFFFF',
      sctx.globalTime * 0.36 + index * 0.23,
      focus * 0.85,
      2.6
    );
  }

  // 5. Internal Typography Hierarchy
  const topInset = options?.topInset ?? 0;
  const bottomInset = options?.bottomInset ?? 0;
  const innerX = x + pad;
  const innerW = Math.max(40, w - pad * 2);
  let curY = y + pad + topInset;
  const bottomLimit = y + h - pad - bottomInset;

  // Top precision bar
  if (!options?.hideTopBar && !options?.compact && h >= 145) {
    const barW = Math.min(58, innerW * (0.16 + focus * 0.08));
    ctx.fillStyle = variant === 'surface' ? palette.accent : hexToRgba(fg, 0.72);
    drawSafeRoundRect(ctx, innerX, curY, barW, 4.5, 2.5);
    ctx.fill();
    curY += 15;
  }

  // Optional right-aligned badge pill
  let labelReserveRight = 0;
  if (options?.badgeText) {
    const bTxt = safeUpperTr(options.badgeText);
    const bSize = Math.max(12, Math.min(16, Math.round(h * 0.065)));
    ctx.font = `800 ${bSize}px ${FONT_MONO}`;
    const bw = Math.min(innerW * 0.55, ctx.measureText(bTxt).width + 22);
    const bh = bSize + 12;
    const bCol = options.badgeColor || (variant === 'surface' ? palette.accent : '#FFFFFF');
    const bx = x + w - pad - bw;
    ctx.fillStyle = variant === 'surface' ? hexToRgba(bCol, light ? 0.14 : 0.22) : hexToRgba('#000000', 0.22);
    drawSafeRoundRect(ctx, bx, curY - 2, bw, bh, bh / 2);
    ctx.fill();
    ctx.fillStyle = variant === 'surface' ? bCol : '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bTxt, bx + bw / 2, curY - 2 + bh / 2 + 0.5);
    labelReserveRight = bw + 12;
  }

  // Label (mono eyebrow)
  const labelText = safeUpperTr(options?.overrideLabel ?? (card.label || String(index + 1).padStart(2, '0')));
  const labelSize = Math.max(12, Math.min(20, Math.round(Math.min(w * 0.055, h * 0.088))));
  const labelMaxW = Math.max(40, innerW - labelReserveRight);
  const labelFit = fitTextLayout(ctx, labelText, labelMaxW, labelSize * 1.4, labelSize, 11, 700, FONT_MONO, 1, 1.15);
  drawFittedLines(
    ctx,
    labelFit,
    innerX,
    curY,
    variant === 'surface' ? palette.accent : accentCol,
    700,
    FONT_MONO
  );
  curY += labelFit.totalHeight + Math.max(6, Math.min(12, h * 0.036));

  // Title + Description space allocation
  const remH = Math.max(24, bottomLimit - curY);
  const hasDesc = Boolean(card.description && card.description.trim()) && remH >= 78;
  const maxTitleLines = options?.maxTitleLines ?? (remH > 200 ? 3 : 2);
  const titleBudgetH = hasDesc ? remH * (h > 250 ? 0.5 : 0.54) : remH;
  const titleStart = Math.max(18, Math.min(40, Math.round(Math.min(w * 0.098, h * 0.145))));

  const titleFit = fitTextLayout(
    ctx,
    card.title || 'Kart Başlığı',
    innerW,
    titleBudgetH,
    titleStart,
    15,
    800,
    FONT_DISPLAY,
    maxTitleLines,
    1.14
  );
  const th = drawFittedLines(ctx, titleFit, innerX, curY, fg, 800, FONT_DISPLAY);
  curY += th + Math.max(6, Math.min(12, h * 0.032));

  // Description
  if (hasDesc && bottomLimit - curY >= 24) {
    const descAvailH = bottomLimit - curY;
    const descStart = Math.max(14, Math.min(24, Math.round(Math.min(w * 0.056, h * 0.088))));
    const maxDescLines = options?.maxDescLines ?? (descAvailH > 110 ? 4 : descAvailH > 60 ? 3 : 2);
    const descFit = fitTextLayout(
      ctx,
      card.description,
      innerW,
      descAvailH,
      descStart,
      12,
      400,
      FONT_BODY,
      maxDescLines,
      1.36
    );
    drawFittedLines(ctx, descFit, innerX, curY, subFg, 400, FONT_BODY);
  }
}

/** Crisp vector icon helpers for Pros/Cons, Winner/Loser, Warnings, Tactics */
function drawVectorCrown(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
  const s = size;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-s * 0.9, s * 0.52);
  ctx.lineTo(-s * 1.05, -s * 0.35);
  ctx.lineTo(-s * 0.38, s * 0.06);
  ctx.lineTo(0, -s * 0.65);
  ctx.lineTo(s * 0.38, s * 0.06);
  ctx.lineTo(s * 1.05, -s * 0.35);
  ctx.lineTo(s * 0.9, s * 0.52);
  ctx.closePath();
  ctx.fill();
  // Base jewel strip
  ctx.fillRect(-s * 0.85, s * 0.62, s * 1.7, s * 0.16);
  // Tip dots
  ctx.beginPath();
  ctx.arc(0, -s * 0.72, s * 0.11, 0, Math.PI * 2);
  ctx.arc(-s * 1.05, -s * 0.42, s * 0.09, 0, Math.PI * 2);
  ctx.arc(s * 1.05, -s * 0.42, s * 0.09, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawVectorCheck(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.5, r * 0.28);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.46, cy + r * 0.04);
  ctx.lineTo(cx - r * 0.12, cy + r * 0.42);
  ctx.lineTo(cx + r * 0.52, cy - r * 0.34);
  ctx.stroke();
  ctx.restore();
}

function drawVectorCross(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.5, r * 0.26);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.38, cy - r * 0.38);
  ctx.lineTo(cx + r * 0.38, cy + r * 0.38);
  ctx.moveTo(cx + r * 0.38, cy - r * 0.38);
  ctx.lineTo(cx - r * 0.38, cy + r * 0.38);
  ctx.stroke();
  ctx.restore();
}

function drawVectorChevron(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
  direction: 'right' | 'down'
): void {
  ctx.save();
  ctx.translate(cx, cy);
  if (direction === 'down') ctx.rotate(Math.PI / 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.6, size * 0.24);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-size * 0.55, -size * 0.55);
  ctx.lineTo(size * 0.0, 0);
  ctx.lineTo(-size * 0.55, size * 0.55);
  ctx.moveTo(size * 0.08, -size * 0.55);
  ctx.lineTo(size * 0.63, 0);
  ctx.lineTo(size * 0.08, size * 0.55);
  ctx.stroke();
  ctx.restore();
}

/** Extracts numeric target ratio from card text for calibrated slider bars */
function extractSliderRatio(card: CardItem, index: number): { ratio: number; readout: string } {
  const combined = `${card.label} ${card.title} ${card.description}`;
  const pctMatch = /(\d{1,3})\s*%/.exec(combined);
  if (pctMatch) {
    const val = clamp(Number(pctMatch[1]), 5, 100);
    return { ratio: val / 100, readout: `${val}%` };
  }
  const dpiMatch = /(\d{3,4})\s*dpi/i.exec(combined);
  if (dpiMatch) {
    const dpi = Number(dpiMatch[1]);
    return { ratio: clamp(dpi / 3200, 0.12, 0.96), readout: `${dpi} DPI` };
  }
  const fpsMatch = /(\d{2,3})\s*fps/i.exec(combined);
  if (fpsMatch) {
    const fps = Number(fpsMatch[1]);
    return { ratio: clamp(fps / 240, 0.18, 0.98), readout: `${fps} FPS` };
  }
  const presets = [0.78, 0.62, 0.88, 0.54];
  const r = presets[index % presets.length];
  return { ratio: r, readout: `${Math.round(r * 100)}%` };
}

function getSafeCards(scene: CardsScene): CardItem[] {
  if (scene.cards && scene.cards.length > 0) return scene.cards.slice(0, 4);
  return [
    { id: 'c1', label: '01', title: 'Kart İçeriği', description: 'Kısa ve net vurgu açıklaması.' },
  ];
}

/* ============================================================================
 *  ROUTER — 20 DISTINCT KARTLAR / VURGU TEMPLATES
 * ========================================================================== */

export function renderCardsTemplate(scene: CardsScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(40, scene.templateId || 1));
  if (id >= 31) {
    renderCardsStudioTemplate(id, scene, sctx);
    return;
  }
  if (id >= 21) {
    renderCardsProTemplate(id, scene, sctx);
    return;
  }
  switch (id) {
    case 1:
      cardsFolderDrop(scene, sctx);
      break;
    case 2:
      cardsFanSpread(scene, sctx);
      break;
    case 3:
      cardsHorizontalCarousel(scene, sctx);
      break;
    case 4:
      cardsGridBurst(scene, sctx);
      break;
    case 5:
      cardsStaircase(scene, sctx);
      break;
    case 6:
      cardsSpotlightFocus(scene, sctx);
      break;
    case 7:
      cardsVersusAB(scene, sctx);
      break;
    case 8:
      cardsOrbit(scene, sctx);
      break;
    case 9:
      cardsTimelineBoxes(scene, sctx);
      break;
    case 10:
      cardsStackedDeck(scene, sctx);
      break;
    case 11:
      cardsWinnerLoser(scene, sctx);
      break;
    case 12:
      cardsProsCons(scene, sctx);
      break;
    case 13:
      cardsFeatureShowcase(scene, sctx);
      break;
    case 14:
      cardsFlippingTactics(scene, sctx);
      break;
    case 15:
      cardsInstallFolders(scene, sctx);
      break;
    case 16:
      cardsPriceValueTags(scene, sctx);
      break;
    case 17:
      cardsMistakeWarnings(scene, sctx);
      break;
    case 18:
      cardsPatchNotes(scene, sctx);
      break;
    case 19:
      cardsGearSensitivity(scene, sctx);
      break;
    case 20:
      cardsQuickSummaryStrip(scene, sctx);
      break;
  }
}

/* ============================================================================
 *  01. KLASÖR DÜŞÜŞÜ — Layered 3D archive folder with tucking & lifting cards
 * ========================================================================== */
function cardsFolderDrop(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const light = isLightPalette(palette);
  drawCardsAtmosphere(sctx, 'grid');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true, kicker: 'ARŞİV KLASÖRÜ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const availH = Math.max(300, height - headBottom - safeBottom - 26);
  const folderW = isPortrait ? width - 112 : Math.min(1240, width - 220);
  const folderH = isPortrait ? Math.min(310, availH * 0.34) : Math.min(250, availH * 0.42);
  const fx = (width - folderW) / 2;
  const fy = height - safeBottom - folderH - 18;

  const folderEnter = easeOutQuint(progress(localTime, 0, 0.5));
  const folderExit = phase.exitEased;
  const fAlpha = clamp(folderEnter * 1.4) * (1 - folderExit);
  const fShiftY = (1 - folderEnter) * 90 + folderExit * 110;

  // Back folder silhouette with tab
  ctx.save();
  ctx.globalAlpha = fAlpha;
  ctx.translate(0, fShiftY);
  const tabW = isPortrait ? 240 : 280;
  ctx.fillStyle = mixHex(palette.accent, '#000000', light ? 0.14 : 0.28);
  drawCustomRoundRect(ctx, fx, fy - 42, tabW, 58, 18, 28, 0, 0);
  ctx.fill();

  // Inner dark pocket depth
  const backGrad = ctx.createLinearGradient(fx, fy, fx, fy + folderH);
  backGrad.addColorStop(0, mixHex(palette.card, '#000000', light ? 0.08 : 0.38));
  backGrad.addColorStop(1, palette.card);
  ctx.fillStyle = backGrad;
  drawSafeRoundRect(ctx, fx, fy, folderW, folderH, 26);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.38);
  ctx.lineWidth = 2;
  drawSafeRoundRect(ctx, fx, fy, folderW, folderH, 26);
  ctx.stroke();

  // Subtle tab label
  ctx.font = `700 ${isPortrait ? 16 : 15}px ${FONT_MONO}`;
  ctx.fillStyle = getContrastText(mixHex(palette.accent, '#000000', 0.2));
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('DOSYALAR', fx + 28, fy - 20);
  ctx.restore();

  // Cards dropping into pocket behind the front lip
  const cyclePos = getCycleFloat(sctx, n, 0.72);
  const cw = isPortrait
    ? Math.min(390, folderW * 0.56)
    : Math.min(360, Math.max(240, (folderW - 72) / Math.max(2, n) + 28));
  const ch = isPortrait ? Math.min(340, availH * 0.48) : Math.min(320, availH * 0.62);
  const spread = n === 1 ? 0 : (folderW - cw - 68) / Math.max(1, n - 1);

  cards.forEach((card, i) => {
    const enterP = easeOutBack(progress(localTime, 0.16 + i * 0.14, 0.66));
    const exitP = getStaggerExit(phase.exitRaw, i, n, true);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const tx = n === 1 ? width / 2 - cw / 2 : fx + 34 + i * spread;
    const baseY = fy - ch * (isPortrait ? 0.58 : 0.68) - (i % 2 === 0 ? 18 : 0);
    const liftY = -focus * (isPortrait ? 44 : 40);
    const floatY = Math.sin(localTime * 2.1 + i * 1.4) * 5;
    const startY = headBottom - ch * 0.5;
    const targetY = baseY + liftY + floatY;
    const y = startY + (targetY - startY) * enterP + exitP * (ch * 0.95);
    const rot =
      (1 - enterP) * (i % 2 === 0 ? -0.14 : 0.14) +
      (n === 1 ? 0 : (i - (n - 1) / 2) * 0.032) * (1 - focus * 0.7);
    const scale = 0.96 + focus * 0.06;

    // Draw non-focused first, then focused will draw sharply
    if (focus > 0.65 && n > 1) return;
    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.12 + i * 0.14, 0.3)) * (1 - exitP));
    ctx.translate(tx + cw / 2, y + ch / 2 + fShiftY);
    ctx.rotate(rot);
    ctx.scale(scale, scale);
    drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      pad: isPortrait ? 20 : 22,
      radius: 20,
      focus,
      borderBeam: false,
      maxDescLines: 2,
      sheenPhase: focus > 0.2 ? localTime * 0.45 + i * 0.2 : undefined,
    });
    ctx.restore();
  });

  // Render focused card on top layer before pocket lip
  cards.forEach((card, i) => {
    const enterP = easeOutBack(progress(localTime, 0.16 + i * 0.14, 0.66));
    const exitP = getStaggerExit(phase.exitRaw, i, n, true);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    if (!(focus > 0.65 && n > 1)) return;
    const tx = fx + 34 + i * spread;
    const baseY = fy - ch * (isPortrait ? 0.58 : 0.68) - (i % 2 === 0 ? 18 : 0);
    const y =
      headBottom -
      ch * 0.5 +
      (baseY - focus * (isPortrait ? 44 : 40) + Math.sin(localTime * 2.1 + i * 1.4) * 5 - (headBottom - ch * 0.5)) *
        enterP +
      exitP * (ch * 0.95);
    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.12 + i * 0.14, 0.3)) * (1 - exitP));
    ctx.translate(tx + cw / 2, y + ch / 2 + fShiftY);
    ctx.rotate((i - (n - 1) / 2) * 0.012);
    ctx.scale(1.03, 1.03);
    drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      pad: isPortrait ? 20 : 22,
      radius: 20,
      focus,
      borderBeam: true,
      maxDescLines: 2,
      sheenPhase: localTime * 0.45 + i * 0.2,
    });
    ctx.restore();
  });

  // Front glossy folder pocket lip
  ctx.save();
  ctx.globalAlpha = fAlpha;
  ctx.translate(0, fShiftY);
  const lipY = fy + Math.round(folderH * 0.42);
  const lipH = folderH - Math.round(folderH * 0.42);
  ctx.shadowColor = hexToRgba('#000000', light ? 0.18 : 0.45);
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = -6;
  const lipGrad = ctx.createLinearGradient(fx, lipY, fx + folderW, lipY + lipH);
  lipGrad.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.12));
  lipGrad.addColorStop(1, mixHex(palette.accent, '#000000', 0.18));
  ctx.fillStyle = lipGrad;
  drawSafeRoundRect(ctx, fx - 8, lipY, folderW + 16, lipH + 4, 24);
  ctx.fill();
  ctx.shadowBlur = 0;

  // Metallic lip edge highlight
  const edgeGrad = ctx.createLinearGradient(fx, lipY, fx + folderW, lipY);
  edgeGrad.addColorStop(0, 'rgba(255,255,255,0)');
  edgeGrad.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  edgeGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.strokeStyle = edgeGrad;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(fx + 28, lipY + 2);
  ctx.lineTo(fx + folderW - 28, lipY + 2);
  ctx.stroke();

  drawDiagonalSheen(ctx, fx - 8, lipY, folderW + 16, lipH + 4, 24, localTime * 0.25, '#FFFFFF', 0.16);

  // Clean count + live indicator centered on pocket front
  const fg = getContrastText(palette.accent);
  ctx.font = `800 ${isPortrait ? 26 : 24}px ${FONT_MONO}`;
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${n} ÖĞE ARŞİVDE`, width / 2, lipY + lipH * 0.44);

  // Mini pagination dots inside pocket
  const dotY = lipY + lipH * 0.74;
  for (let i = 0; i < n; i++) {
    const fw = getFocusWeight(cyclePos, i, n);
    const dw = 10 + fw * 22;
    ctx.fillStyle = hexToRgba(fg, 0.32 + fw * 0.68);
    drawSafeRoundRect(ctx, width / 2 + (i - (n - 1) / 2) * 34 - dw / 2, dotY - 4, dw, 8, 4);
    ctx.fill();
  }
  ctx.restore();
}

/* ============================================================================
 *  02. YELPAZE AÇILIŞ — Symmetrical playing-card fan arc with live lift
 * ========================================================================== */
function cardsFanSpread(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'radial');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const availH = Math.max(300, height - headBottom - safeBottom - 30);
  const cw = isPortrait ? (n <= 2 ? 390 : 320) : Math.min(390, Math.max(300, 1480 / Math.max(3, n)));
  const ch = isPortrait ? Math.min(460, availH * 0.56) : Math.min(440, availH * 0.72);
  const pivotX = width / 2;
  const radiusDist = isPortrait ? Math.min(420, availH * 0.52) : Math.min(540, availH * 0.88);
  const pivotY = headBottom + availH * 0.44 + radiusDist * 0.76;

  // Faint arc track behind cards
  const spreadP = easeOutBack(progress(localTime, 0.14, 0.86));
  const exitP = phase.exitEased;
  const maxAngle = n === 1 ? 0 : isPortrait ? (n === 2 ? 0.18 : 0.28) : n === 2 ? 0.2 : 0.4;

  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.18 * (1 - exitP));
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 12]);
  ctx.beginPath();
  ctx.arc(pivotX, pivotY, radiusDist, -Math.PI / 2 - maxAngle - 0.1, -Math.PI / 2 + maxAngle + 0.1);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  const cyclePos = getCycleFloat(sctx, n, 0.7);
  const drawOrder = cards.map((_, i) => i).sort((a, b) => getFocusWeight(cyclePos, a, n) - getFocusWeight(cyclePos, b, n));

  drawOrder.forEach((i) => {
    const card = cards[i];
    const t = n === 1 ? 0 : i / (n - 1) - 0.5;
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const enterAlpha = easeOutCubic(progress(localTime, 0.1 + i * 0.08, 0.42));
    const fanFold = spreadP * (1 - exitP * 0.9);
    const angle = t * maxAngle * 2 * fanFold;
    const popOut = focus * (isPortrait ? 32 : 36);
    const breathe = Math.sin(localTime * 1.9 + i * 1.3) * 5;
    const dropExit = exitP * 110;

    ctx.save();
    ctx.globalAlpha = clamp(enterAlpha * (1 - exitP));
    ctx.translate(pivotX, pivotY + dropExit);
    ctx.rotate(angle);
    ctx.translate(0, -radiusDist - popOut + breathe);
    const sc = 0.94 + focus * 0.09;
    ctx.scale(sc, sc);
    drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      variant: focus > 0.52 ? 'accent' : 'surface',
      focus,
      radius: 24,
      pad: isPortrait ? 22 : 26,
      borderBeam: focus > 0.45,
      sheenPhase: localTime * 0.35 + i * 0.25,
    });
    ctx.restore();
  });

  // Clean bottom anchor pivot emblem
  ctx.save();
  ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08, 0.4)) * (1 - exitP));
  const anchorY = Math.min(height - safeBottom - 18, headBottom + availH - 12);
  ctx.fillStyle = palette.card;
  ctx.beginPath();
  ctx.arc(pivotX, anchorY, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(pivotX, anchorY, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/* ============================================================================
 *  03. YATAY KARUSEL — Smooth rail glide with flanking perspective cards
 * ========================================================================== */
function cardsHorizontalCarousel(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'grid');
  const headBottom = drawEditorialHeader(scene, sctx, { center: isPortrait, kicker: 'ÖNE ÇIKANLAR' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const availH = Math.max(300, height - headBottom - safeBottom - 54);
  const cw = isPortrait ? Math.min(720, width - 190) : Math.min(680, width * 0.4);
  const ch = isPortrait ? Math.min(540, availH * 0.78) : Math.min(430, availH * 0.8);
  const gap = isPortrait ? 44 : 56;
  const cy = headBottom + 18 + (availH - ch) * 0.42;
  const centerX = width / 2;

  const enterRail = easeOutQuint(progress(localTime, 0, 0.55));
  const exitP = phase.exitEased;

  // Horizontal precision rail line
  ctx.save();
  ctx.globalAlpha = 0.25 * enterRail * (1 - exitP);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2;
  const ry = cy + ch / 2;
  ctx.beginPath();
  ctx.moveTo(centerX - width * 0.48 * enterRail, ry);
  ctx.lineTo(centerX + width * 0.48 * enterRail, ry);
  ctx.stroke();
  ctx.restore();

  // Center focus frame brackets behind active card
  const framePad = 18;
  ctx.save();
  ctx.globalAlpha = 0.45 * enterRail * (1 - exitP);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  const bx = centerX - cw / 2 - framePad;
  const by = cy - framePad;
  const bw = cw + framePad * 2;
  const bh = ch + framePad * 2;
  const bl = 28;
  ctx.beginPath();
  ctx.moveTo(bx, by + bl); ctx.lineTo(bx, by); ctx.lineTo(bx + bl, by);
  ctx.moveTo(bx + bw - bl, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + bl);
  ctx.moveTo(bx, by + bh - bl); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + bl, by + bh);
  ctx.moveTo(bx + bw - bl, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - bl);
  ctx.stroke();
  ctx.restore();

  const scrollSpan = Math.max(1.2, duration - 1.25);
  const activeFloat =
    n > 1 ? easeInOutQuart(progress(localTime, 0.45, scrollSpan)) * (n - 1) : 0;

  // Draw outer cards first, centered card last for crisp overlap
  const order = cards.map((_, i) => i).sort((a, b) => Math.abs(b - activeFloat) - Math.abs(a - activeFloat));

  order.forEach((i) => {
    const card = cards[i];
    const dist = i - activeFloat;
    const focus = clamp(1 - Math.abs(dist) * 1.15);
    const scale = 0.8 + focus * 0.2;
    const alpha = clamp(Math.max(0.28, 1 - Math.abs(dist) * 0.52) * enterRail * (1 - exitP));
    const entryOffset = (1 - easeOutExpo(progress(localTime, 0.08 + i * 0.06, 0.6))) * 180;
    const exitOffset = -exitP * 260;
    const cx = centerX + dist * (cw + gap) + entryOffset + exitOffset;
    const floatY = Math.sin(localTime * 2 + i) * (focus * 6);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy + ch / 2 + floatY);
    ctx.scale(scale, scale);
    drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      variant: focus > 0.55 ? 'accent' : 'surface',
      focus,
      radius: 26,
      pad: isPortrait ? 32 : 34,
      borderBeam: focus > 0.5,
      sheenPhase: focus > 0.35 ? localTime * 0.4 + i * 0.1 : undefined,
      badgeText: focus > 0.6 ? 'AKTİF' : undefined,
    });
    ctx.restore();
  });

  // Sleek pagination dots + slide rail
  const dotY = Math.min(height - safeBottom - 20, cy + ch + 46);
  ctx.save();
  ctx.globalAlpha = enterRail * (1 - exitP);
  for (let i = 0; i < n; i++) {
    const fw = clamp(1 - Math.abs(i - activeFloat));
    const pw = 12 + fw * 34;
    ctx.fillStyle = fw > 0.45 ? palette.accent : hexToRgba(palette.muted, 0.32);
    drawSafeRoundRect(ctx, centerX + (i - (n - 1) / 2) * 44 - pw / 2, dotY - 5, pw, 10, 5);
    ctx.fill();
  }
  ctx.restore();
}

/* ============================================================================
 *  04. 2x2 IZGARA — Explosive bento center burst with diagonal wave sheen
 * ========================================================================== */
function cardsGridBurst(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'grid');
  const headBottom = drawEditorialHeader(scene, sctx, { center: isPortrait });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 64 : 108;
  const gridW = width - padX * 2;
  const availH = Math.max(280, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 24 : 30;
  const cols = n === 1 ? 1 : isPortrait && n < 4 ? 1 : n === 3 && !isPortrait ? 3 : 2;
  const rows = Math.ceil(n / cols);
  const cw = (gridW - gap * (cols - 1)) / cols;
  const ch = Math.min(
    rows === 1 ? 440 : isPortrait ? 380 : 290,
    (availH - gap * (rows - 1)) / rows
  );
  const startY = headBottom + 24 + (availH - (rows * ch + (rows - 1) * gap)) * 0.4;
  const originX = width / 2;
  const originY = startY + (rows * ch + (rows - 1) * gap) / 2;

  // Brief radial burst ring at scene open
  const ringP = progress(localTime, 0, 0.72);
  if (ringP > 0 && ringP < 1) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.accent, (1 - ringP) * 0.45);
    ctx.lineWidth = 4 * (1 - ringP);
    ctx.beginPath();
    ctx.arc(originX, originY, ringP * Math.min(width, height) * 0.42, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const cyclePos = getCycleFloat(sctx, n, 0.78);

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const tx = padX + col * (cw + gap) + cw / 2;
    const ty = startY + row * (ch + gap) + ch / 2;
    const enterP = easeOutBack(progress(localTime, 0.1 + i * 0.11, 0.65));
    const exitP = getStaggerExit(phase.exitRaw, i, n, true);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);

    const cx = originX + (tx - originX) * enterP + (originX - tx) * exitP * 0.55;
    const cy = originY + (ty - originY) * enterP + (originY - ty) * exitP * 0.55;
    const rot = (1 - enterP) * ((col === 0 ? -1 : 1) * 0.12) + exitP * ((col === 0 ? 1 : -1) * 0.08);
    const sc = (0.72 + 0.28 * enterP) * (1 - exitP * 0.28) * (1 + focus * 0.025);
    const alpha = clamp(easeOutCubic(progress(localTime, 0.08 + i * 0.11, 0.34)) * (1 - exitP));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(sc, sc);
    drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      variant: focus > 0.62 ? 'accent' : 'surface',
      focus,
      radius: 22,
      pad: isPortrait ? 22 : 26,
      borderBeam: focus > 0.35,
      sheenPhase: localTime * 0.32 + i * 0.24,
    });
    ctx.restore();
  });
}

/* ============================================================================
 *  05. MERDİVEN DİZİLİMİ — Architectural stepped cascade & connecting trail
 * ========================================================================== */
function cardsStaircase(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'minimal');
  const headBottom = drawEditorialHeader(scene, sctx, { center: false, kicker: 'KADEME AKIŞI' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 64 : 108;
  const availW = width - padX * 2;
  const availH = Math.max(300, height - headBottom - safeBottom - 40);
  const cw = isPortrait ? Math.min(availW * 0.78, 720) : Math.min(480, availW * 0.42);
  const ch = isPortrait
    ? Math.min(240, (availH - Math.max(0, n - 1) * 18) / n)
    : Math.min(265, availH * 0.46);

  const targets = cards.map((_, i) => {
    const frac = n === 1 ? 0.5 : i / (n - 1);
    const x = padX + frac * (availW - cw);
    const y = headBottom + 24 + frac * Math.max(0, availH - ch - 12);
    return { x, y, cx: x + cw / 2, cy: y + ch / 2 };
  });

  // Animated diagonal trajectory line connecting steps
  const lineP = easeOutExpo(progress(localTime, 0.08, 0.9)) * (1 - phase.exitEased);
  if (n > 1 && lineP > 0.02) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.45 * lineP);
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 10]);
    ctx.lineDashOffset = -localTime * 36;
    ctx.beginPath();
    ctx.moveTo(targets[0].cx, targets[0].cy);
    for (let i = 1; i < n; i++) {
      ctx.lineTo(targets[i].cx, targets[i].cy);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  const cyclePos = getCycleFloat(sctx, n, 0.75);

  cards.forEach((card, i) => {
    const { x, y } = targets[i];
    const enterP = easeOutBack(progress(localTime, 0.14 + i * 0.15, 0.64));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const dropY = (1 - enterP) * -130 + exitP * 110;
    const floatY = Math.sin(localTime * 2 + i * 1.1) * 4 - focus * 8;
    const alpha = clamp(easeOutCubic(progress(localTime, 0.1 + i * 0.15, 0.3)) * (1 - exitP));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y + dropY + floatY);
    drawProCard(sctx, card, i, 0, 0, cw, ch, {
      variant: i === n - 1 || focus > 0.65 ? 'accent' : 'surface',
      focus,
      radius: 22,
      pad: isPortrait ? 20 : 24,
      borderBeam: focus > 0.4,
      sheenPhase: localTime * 0.35 + i * 0.22,
      badgeText: `ADIM ${i + 1}`,
    });
    ctx.restore();
  });
}

/* ============================================================================
 *  06. TEK-TEK ODAK — Broadcast overhead spotlight beam sweeping across cards
 * ========================================================================== */
function cardsSpotlightFocus(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'radial');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 64 : 104;
  const gap = isPortrait ? 22 : 28;
  const cols = isPortrait ? 1 : n;
  const rows = isPortrait ? n : 1;
  const availH = Math.max(280, height - headBottom - safeBottom - 62);
  const cw = (width - padX * 2 - gap * (cols - 1)) / cols;
  const ch = Math.min(isPortrait ? 235 : 430, (availH - gap * (rows - 1)) / rows);
  const startY = headBottom + 30 + (availH - (rows * ch + (rows - 1) * gap)) * 0.38;

  // Smooth spotlight index gliding across duration
  const span = Math.max(1.2, duration - 0.9);
  const spotFloat = n > 1 ? clamp(progress(localTime, 0.35, span)) * (n - 1) : 0;
  const activeIdx = Math.min(n - 1, Math.round(spotFloat));

  // Sweeping spotlight cone behind cards
  const spotCol = isPortrait ? 0 : spotFloat;
  const spotRow = isPortrait ? spotFloat : 0;
  const spotCx = padX + spotCol * (cw + gap) + cw / 2;
  const spotCy = startY + spotRow * (ch + gap) + ch / 2;
  const enterAlpha = easeOutCubic(progress(localTime, 0.1, 0.45));
  const exitP = phase.exitEased;

  ctx.save();
  ctx.globalAlpha = 0.24 * enterAlpha * (1 - exitP);
  const coneGrad = ctx.createRadialGradient(spotCx, spotCy, 10, spotCx, spotCy, Math.max(cw, ch) * 0.92);
  coneGrad.addColorStop(0, palette.accent);
  coneGrad.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.fillStyle = coneGrad;
  ctx.beginPath();
  if (!isPortrait) {
    ctx.moveTo(spotCx - 60, headBottom);
    ctx.lineTo(spotCx + 60, headBottom);
    ctx.lineTo(spotCx + cw * 0.85, height - safeBottom);
    ctx.lineTo(spotCx - cw * 0.85, height - safeBottom);
  } else {
    ctx.arc(spotCx, spotCy, Math.max(cw, ch) * 0.65, 0, Math.PI * 2);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (cw + gap);
    const y = startY + row * (ch + gap);
    const focus = n === 1 ? 1 : clamp(1 - Math.abs(i - spotFloat) * 1.15);
    const enterP = easeOutExpo(progress(localTime, 0.08 + i * 0.09, 0.56));
    const itemExit = getStaggerExit(phase.exitRaw, i, n, true);
    const scale = 0.92 + focus * 0.11;
    const alpha = clamp(enterP * (0.38 + focus * 0.62) * (1 - itemExit));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x + cw / 2, y + ch / 2 + (1 - enterP) * 44 + itemExit * 60 - focus * 10);
    ctx.scale(scale, scale);
    drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      variant: focus > 0.55 ? 'accent' : 'surface',
      focus,
      radius: 22,
      pad: isPortrait ? 22 : 24,
      borderBeam: focus > 0.5,
      sheenPhase: focus > 0.35 ? localTime * 0.45 : undefined,
    });
    ctx.restore();
  });

  // Compact active stage counter pill at bottom
  const counterY = Math.min(height - safeBottom - 16, startY + rows * ch + (rows - 1) * gap + 34);
  ctx.save();
  ctx.globalAlpha = enterAlpha * (1 - exitP);
  const cText = `${String(activeIdx + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}`;
  ctx.font = `700 16px ${FONT_MONO}`;
  const cW = 110;
  ctx.fillStyle = hexToRgba(palette.card, 0.92);
  drawSafeRoundRect(ctx, width / 2 - cW / 2, counterY - 16, cW, 32, 16);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cText, width / 2, counterY + 1);
  ctx.restore();
}

/* ============================================================================
 *  07. KARŞILAŞTIRMA (A/B) — High-energy collision split + VS shockwave ring
 * ========================================================================== */
function cardsVersusAB(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawCardsAtmosphere(sctx, 'grid', sem.cyan);
  const headBottom = drawEditorialHeader(scene, sctx, { center: true, kicker: 'KARŞILAŞTIRMA' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cardA = scene.cards[0] ?? { id: 'a', label: 'A', title: 'Seçenek A', description: '' };
  const cardB = scene.cards[1] ?? { id: 'b', label: 'B', title: 'Seçenek B', description: '' };

  const pL = easeOutExpo(progress(localTime, 0.1, 0.6));
  const pR = easeOutExpo(progress(localTime, 0.18, 0.6));
  const vsP = easeOutBack(progress(localTime, 0.34, 0.58));
  const exitP = phase.exitEased;
  const waveP = progress(localTime, 0.36, 0.9);
  const padX = isPortrait ? 68 : 112;
  const availH = Math.max(300, height - headBottom - safeBottom - 56);

  const cycle = Math.sin(localTime * 2.1);
  const fA = clamp(0.5 + cycle * 0.5);
  const fB = clamp(0.5 - cycle * 0.5);

  let vsX = width / 2;
  let vsY = headBottom + availH * 0.5;

  if (!isPortrait) {
    const gap = 88;
    const cw = (width - padX * 2 - gap) / 2;
    const ch = Math.min(470, availH);
    const y = headBottom + 28 + (availH - ch) * 0.4;
    vsY = y + ch / 2;

    // Center clash rift line
    ctx.save();
    ctx.globalAlpha = 0.42 * pL * (1 - exitP);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(vsX + 26, y - 16);
    ctx.lineTo(vsX - 26, y + ch + 16);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = clamp(pL * (1 - exitP));
    ctx.translate(-(1 - pL) * 140 - exitP * 140, Math.sin(localTime * 2) * 5);
    drawProCard(sctx, cardA, 0, padX, y, cw, ch, {
      variant: 'surface',
      focus: fA * 0.75,
      radius: 26,
      pad: 32,
      overrideLabel: cardA.label || 'SEÇENEK A',
      borderBeam: fA > 0.55,
      sheenPhase: localTime * 0.32,
      badgeText: 'A',
      badgeColor: sem.cyan,
    });
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = clamp(pR * (1 - exitP));
    ctx.translate((1 - pR) * 140 + exitP * 140, -Math.sin(localTime * 2) * 5);
    drawProCard(sctx, cardB, 1, padX + cw + gap, y, cw, ch, {
      variant: 'accent',
      focus: fB * 0.75,
      radius: 26,
      pad: 32,
      overrideLabel: cardB.label || 'SEÇENEK B',
      borderBeam: fB > 0.55,
      sheenPhase: localTime * 0.32 + 0.5,
      badgeText: 'B',
    });
    ctx.restore();
  } else {
    const gap = 86;
    const cw = width - padX * 2;
    const ch = Math.min(400, (availH - gap) / 2);
    const y1 = headBottom + 24;
    const y2 = y1 + ch + gap;
    vsY = y1 + ch + gap / 2;

    ctx.save();
    ctx.globalAlpha = clamp(pL * (1 - exitP));
    ctx.translate(-(1 - pL) * 100 - exitP * 100, 0);
    drawProCard(sctx, cardA, 0, padX, y1, cw, ch, {
      variant: 'surface',
      focus: fA * 0.7,
      radius: 24,
      pad: 26,
      overrideLabel: cardA.label || 'SEÇENEK A',
      borderBeam: fA > 0.55,
      sheenPhase: localTime * 0.32,
      badgeText: 'A',
      badgeColor: sem.cyan,
    });
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = clamp(pR * (1 - exitP));
    ctx.translate((1 - pR) * 100 + exitP * 100, 0);
    drawProCard(sctx, cardB, 1, padX, y2, cw, ch, {
      variant: 'accent',
      focus: fB * 0.7,
      radius: 24,
      pad: 26,
      overrideLabel: cardB.label || 'SEÇENEK B',
      borderBeam: fB > 0.55,
      sheenPhase: localTime * 0.32 + 0.5,
      badgeText: 'B',
    });
    ctx.restore();
  }

  // Impact shockwave burst
  if (waveP > 0 && waveP < 1) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.accent, (1 - waveP) * 0.75);
    ctx.lineWidth = 6 * (1 - waveP);
    ctx.beginPath();
    ctx.arc(vsX, vsY, 44 + waveP * 165, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Dynamic rotating halo + octagonal VS medallion
  const r = isPortrait ? 48 : 56;
  ctx.save();
  ctx.globalAlpha = clamp(vsP * (1 - exitP));
  ctx.translate(vsX, vsY);
  const pulseSc = vsP * (1 - exitP * 0.5) * (1 + Math.sin(localTime * 4) * 0.04);
  ctx.scale(pulseSc, pulseSc);

  ctx.rotate(localTime * 0.6);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
  ctx.lineWidth = 2.5;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.arc(0, 0, r + 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.rotate(-localTime * 0.6);

  ctx.shadowColor = hexToRgba(palette.accent, 0.48);
  ctx.shadowBlur = 24;
  ctx.fillStyle = palette.background;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.font = `900 ${isPortrait ? 30 : 34}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VS', 0, 2);
  ctx.restore();
}

/* ============================================================================
 *  08. YÖRÜNGE DİZİLİMİ — Depth-sorted elliptical orbit around central hub
 * ========================================================================== */
function cardsOrbit(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'radial');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.52;
  const cards = getSafeCards(scene);
  const n = cards.length;

  const cw = isPortrait ? 330 : 365;
  const ch = isPortrait ? 210 : 210;
  const rx = isPortrait ? Math.min(285, (width - cw - 52) * 0.52) : Math.min(540, (width - cw - 120) * 0.52);
  const ry = isPortrait ? Math.min(440, (height - safeBottom - ch - 180) * 0.46) : Math.min(255, (height - safeBottom - ch - 110) * 0.46);
  const enterP = easeOutQuint(progress(localTime, 0, 0.85));
  const exitP = phase.exitEased;
  const orbitScale = enterP * (1 - exitP * 0.45);

  // Dual concentric dashed ellipse tracks
  ctx.save();
  ctx.globalAlpha = clamp(enterP * (1 - exitP));
  ctx.strokeStyle = hexToRgba(palette.accent, 0.28);
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 12]);
  ctx.lineDashOffset = -localTime * 22;
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(4, rx * orbitScale), Math.max(4, ry * orbitScale), 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = hexToRgba(palette.text, 0.08);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(4, rx * 0.62 * orbitScale), Math.max(4, ry * 0.62 * orbitScale), 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Compute orbital positions with z-depth (sin(angle): -1 back, +1 front)
  const items = cards.map((card, i) => {
    const angle = -Math.PI / 2 + (i / Math.max(1, n)) * Math.PI * 2 + localTime * 0.22;
    const x = cx + Math.cos(angle) * rx * orbitScale;
    const y = cy + Math.sin(angle) * ry * orbitScale;
    const depth = (Math.sin(angle) + 1) / 2; // 0..1
    return { card, i, x, y, depth };
  });

  // Draw radial spokes behind cards
  ctx.save();
  ctx.globalAlpha = 0.28 * enterP * (1 - exitP);
  items.forEach(({ x, y, depth }) => {
    ctx.strokeStyle = hexToRgba(palette.accent, 0.25 + depth * 0.45);
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(x, y);
    ctx.stroke();
  });
  ctx.restore();

  const drawHub = () => {
    const hubR = isPortrait ? 114 : 126;
    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate(cx, cy);
    const pulseSc = 1 + Math.sin(localTime * 2.5) * 0.025;
    ctx.scale(enterP * pulseSc, enterP * pulseSc);

    // Outer halo ring
    ctx.strokeStyle = hexToRgba(palette.accent, 0.35);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, hubR + 18 + Math.sin(localTime * 3) * 6, 0, Math.PI * 2);
    ctx.stroke();

    ctx.shadowColor = hexToRgba(palette.accent, 0.45);
    ctx.shadowBlur = 32;
    const hubGrad = ctx.createRadialGradient(-20, -24, 10, 0, 0, hubR);
    hubGrad.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.16));
    hubGrad.addColorStop(1, mixHex(palette.accent, '#000000', 0.24));
    ctx.fillStyle = hubGrad;
    ctx.beginPath();
    ctx.arc(0, 0, hubR, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    const hubFit = fitTextLayout(
      ctx,
      scene.title || 'MERKEZ',
      hubR * 1.56,
      hubR * 1.1,
      isPortrait ? 28 : 30,
      16,
      800,
      FONT_DISPLAY,
      3,
      1.12
    );
    drawFittedLines(
      ctx,
      hubFit,
      0,
      -hubFit.totalHeight / 2 + hubFit.lineHeight * 0.48,
      getContrastText(palette.accent),
      800,
      FONT_DISPLAY,
      'center',
      'middle'
    );
    ctx.restore();
  };

  // Back cards -> Hub -> Front cards (true spatial depth!)
  const backCards = items.filter((it) => it.depth < 0.5).sort((a, b) => a.depth - b.depth);
  const frontCards = items.filter((it) => it.depth >= 0.5).sort((a, b) => a.depth - b.depth);

  const renderItem = ({ card, i, x, y, depth }: (typeof items)[number]) => {
    const enterC = easeOutCubic(progress(localTime, 0.12 + i * 0.1, 0.48));
    const scale = 0.86 + depth * 0.18;
    const alpha = clamp(enterC * (0.68 + depth * 0.32) * (1 - exitP));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      variant: depth > 0.78 ? 'accent' : 'surface',
      focus: depth,
      radius: 20,
      pad: 20,
      borderBeam: depth > 0.72,
      maxDescLines: 2,
      sheenPhase: depth > 0.6 ? localTime * 0.38 + i * 0.2 : undefined,
    });
    ctx.restore();
  };

  backCards.forEach(renderItem);
  drawHub();
  frontCards.forEach(renderItem);
}

/* ============================================================================
 *  09. ZAMAN AKIŞI — Precision timeline spine with glowing traveling beacon
 * ========================================================================== */
function cardsTimelineBoxes(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'grid');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true, kicker: 'ZAMAN AKIŞI' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const spineP = easeInOutCubic(progress(localTime, 0.08, 0.78));
  const exitP = phase.exitEased;
  const cyclePos = getCycleFloat(sctx, n, 0.75);

  if (!isPortrait) {
    const padX = 108;
    const availH = Math.max(300, height - headBottom - safeBottom - 26);
    const lineY = headBottom + availH * 0.5;
    const lineW = width - padX * 2;
    const cw = Math.min(390, (lineW - 44 * Math.max(0, n - 1)) / Math.max(1, n));
    const ch = Math.min(245, availH * 0.41);

    // Base spine line
    ctx.save();
    ctx.globalAlpha = 1 - exitP;
    ctx.strokeStyle = hexToRgba(palette.accent, 0.28);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(padX, lineY);
    ctx.lineTo(padX + lineW * spineP, lineY);
    ctx.stroke();

    // Glowing traveling progress beam along spine
    const beaconX = padX + (n <= 1 ? 0.5 : cyclePos / Math.max(1, n - 1)) * lineW;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(padX, lineY);
    ctx.lineTo(clamp(beaconX, padX, padX + lineW * spineP), lineY);
    ctx.stroke();
    ctx.restore();

    cards.forEach((card, i) => {
      const cx = n === 1 ? width / 2 : padX + cw / 2 + (i / (n - 1)) * (lineW - cw);
      const isTop = i % 2 === 0;
      const enterP = easeOutBack(progress(localTime, 0.2 + i * 0.14, 0.58));
      const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
      const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);
      const stemH = 44;
      const boxY = isTop ? lineY - ch - stemH : lineY + stemH;

      ctx.save();
      ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.18 + i * 0.14, 0.35)) * (1 - itemExit));

      // Connector stem
      ctx.strokeStyle = hexToRgba(palette.accent, 0.45 + focus * 0.55);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx, lineY);
      ctx.lineTo(cx, isTop ? lineY - stemH * enterP : lineY + stemH * enterP);
      ctx.stroke();

      // Anchor node ring
      ctx.fillStyle = focus > 0.45 ? palette.accent : palette.card;
      ctx.beginPath();
      ctx.arc(cx, lineY, 10 + focus * 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.stroke();

      drawProCard(
        sctx,
        card,
        i,
        cx - cw / 2,
        boxY + (1 - enterP) * (isTop ? -36 : 36) + itemExit * (isTop ? -28 : 28),
        cw,
        ch,
        {
          variant: focus > 0.6 ? 'accent' : 'surface',
          focus,
          radius: 20,
          pad: 22,
          borderBeam: focus > 0.4,
          sheenPhase: focus > 0.25 ? localTime * 0.4 : undefined,
        }
      );
      ctx.restore();
    });
  } else {
    const lineX = 104;
    const topY = headBottom + 34;
    const availH = Math.max(300, height - safeBottom - topY - 22);
    const gap = 24;
    const ch = Math.min(245, (availH - gap * Math.max(0, n - 1)) / Math.max(1, n));
    const cw = width - lineX - 100;

    ctx.save();
    ctx.globalAlpha = 1 - exitP;
    ctx.strokeStyle = hexToRgba(palette.accent, 0.28);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(lineX, topY);
    ctx.lineTo(lineX, topY + availH * spineP);
    ctx.stroke();

    const beaconY = topY + ch / 2 + (n <= 1 ? 0 : (cyclePos / Math.max(1, n - 1)) * (n - 1) * (ch + gap));
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(lineX, topY);
    ctx.lineTo(lineX, clamp(beaconY, topY, topY + availH * spineP));
    ctx.stroke();
    ctx.restore();

    cards.forEach((card, i) => {
      const y = topY + i * (ch + gap);
      const enterP = easeOutExpo(progress(localTime, 0.16 + i * 0.13, 0.56));
      const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
      const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);
      const ny = y + ch / 2;

      ctx.save();
      ctx.globalAlpha = clamp(enterP * (1 - itemExit));

      ctx.strokeStyle = hexToRgba(palette.accent, 0.45 + focus * 0.55);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(lineX, ny);
      ctx.lineTo(lineX + 38 * enterP, ny);
      ctx.stroke();

      ctx.fillStyle = focus > 0.45 ? palette.accent : palette.card;
      ctx.beginPath();
      ctx.arc(lineX, ny, 10 + focus * 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.stroke();

      drawProCard(sctx, card, i, lineX + 40 + (1 - enterP) * 44 + itemExit * 50, y, cw, ch, {
        variant: focus > 0.6 ? 'accent' : 'surface',
        focus,
        radius: 20,
        pad: 22,
        borderBeam: focus > 0.4,
        sheenPhase: focus > 0.25 ? localTime * 0.4 : undefined,
      });
      ctx.restore();
    });
  }
}

/* ============================================================================
 *  10. YIĞILAN DESTE — Tactile layered card deck piling smoothly in depth
 * ========================================================================== */
function cardsStackedDeck(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'minimal');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const cw = isPortrait ? width - 148 : 880;
  const ch = isPortrait ? Math.min(620, height - headBottom - safeBottom - 110) : Math.min(440, height - headBottom - safeBottom - 110);
  const baseX = width / 2;
  const baseY = headBottom + 24 + (height - safeBottom - headBottom - ch) * 0.4;
  const step = Math.max(0.65, (duration - 1.1) / Math.max(1, n));

  let visibleTop = 0;

  cards.forEach((card, i) => {
    const startT = 0.12 + i * step;
    const enterP = easeOutExpo(progress(localTime, startT, 0.56));
    if (enterP <= 0.01) return;
    visibleTop = i;
    const exitP = getStaggerExit(phase.exitRaw, i, n, true);

    // Depth relative to the latest card that has landed on top
    const nextLand = i < n - 1 ? easeOutCubic(progress(localTime, 0.12 + (i + 1) * step, 0.45)) : 0;
    const depth = clamp(1 - nextLand);
    const buryShift = (n - 1 - i) * 6;
    const scale = (0.9 + depth * 0.1) * (1 - exitP * 0.08);
    const slideX = (1 - enterP) * width * 0.58 - exitP * 180;
    const yOff = -((1 - depth) * 18) + (1 - enterP) * -28 + buryShift * 0.6 + Math.sin(localTime * 1.8 + i) * 3;
    const rot = (1 - enterP) * 0.09 + (i % 2 === 0 ? -0.014 : 0.014) * (1 - depth * 0.3);

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (0.48 + depth * 0.52) * (1 - exitP));
    ctx.translate(baseX + slideX, baseY + ch / 2 + yOff);
    ctx.rotate(rot);
    ctx.scale(scale, scale);
    drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      variant: i === n - 1 && depth > 0.4 ? 'accent' : 'surface',
      focus: depth,
      radius: 26,
      pad: isPortrait ? 32 : 40,
      borderBeam: depth > 0.65,
      sheenPhase: depth > 0.65 ? localTime * 0.38 : undefined,
      badgeText: `KART ${i + 1}/${n}`,
    });
    ctx.restore();
  });

  // Compact deck progress strip below
  const stripY = Math.min(height - safeBottom - 16, baseY + ch + 40);
  ctx.save();
  ctx.globalAlpha = 1 - phase.exitEased;
  const sw = Math.min(340, cw * 0.55);
  const sx = width / 2 - sw / 2;
  ctx.fillStyle = hexToRgba(palette.text, 0.14);
  drawSafeRoundRect(ctx, sx, stripY - 4, sw, 8, 4);
  ctx.fill();
  const fillFrac = (visibleTop + 1) / Math.max(1, n);
  ctx.fillStyle = palette.accent;
  drawSafeRoundRect(ctx, sx, stripY - 4, Math.max(16, sw * fillFrac), 8, 4);
  ctx.fill();
  ctx.restore();
}

/* ============================================================================
 *  11. KAZANAN / KAYBEDEN — Unmistakable crown victory vs muted eliminated
 * ========================================================================== */
function cardsWinnerLoser(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawCardsAtmosphere(sctx, 'radial', sem.gold);
  const headBottom = drawEditorialHeader(scene, sctx, {
    center: true,
    kicker: 'SONUÇ KARARI',
    kickerColor: sem.gold,
  });
  const safeBottom = getWaveformSafeBottom(sctx);
  const winCard = scene.cards[0] ?? { id: 'w', label: 'KAZANAN', title: 'Birinci Seçim', description: '' };
  const loseCard = scene.cards[1] ?? { id: 'l', label: 'KAYBEDEN', title: 'İkinci Seçim', description: '' };

  const pW = easeOutBack(progress(localTime, 0.16, 0.68));
  const pL = easeOutExpo(progress(localTime, 0.1, 0.55));
  const exitP = phase.exitEased;
  const padX = isPortrait ? 64 : 112;
  const availH = Math.max(300, height - headBottom - safeBottom - 44);

  const drawVictoryRays = (cx: number, cy: number, r: number, alpha: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(localTime * 0.28);
    ctx.globalAlpha = alpha;
    for (let i = 0; i < 12; i++) {
      ctx.rotate((Math.PI * 2) / 12);
      ctx.fillStyle = hexToRgba(sem.gold, 0.14);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-r * 0.1, -r);
      ctx.lineTo(r * 0.1, -r);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };

  if (!isPortrait) {
    const gap = 58;
    const cw = (width - padX * 2 - gap) / 2;
    const ch = Math.min(460, availH - 28);
    const y = headBottom + 36 + (availH - ch) * 0.38;
    const winLift = -14 + Math.sin(localTime * 2.5) * 6;

    // Subtle victory ray halo behind winner card
    drawVictoryRays(padX + cw / 2, y + ch / 2 + winLift, Math.max(cw, ch) * 0.72, pW * (1 - exitP));

    // Loser card right (recessed, muted, clear X stamp)
    ctx.save();
    ctx.globalAlpha = clamp(0.76 * pL * (1 - exitP));
    ctx.translate(padX + cw + gap + cw / 2 + (1 - pL) * 44, y + 18 + ch / 2 + exitP * 40);
    ctx.scale(0.95, 0.95);
    ctx.rotate(0.015);
    drawProCard(sctx, loseCard, 1, -cw / 2, -ch / 2, cw, ch, {
      variant: 'muted',
      focus: 0,
      radius: 26,
      pad: 32,
      overrideLabel: 'ELENDİ',
      badgeText: 'KAYBEDEN',
      badgeColor: sem.crimson,
    });
    drawVectorCross(ctx, cw / 2 - 42, ch / 2 - 42, 22, sem.crimson);
    ctx.restore();

    // Winner card left (elevated, gold-emerald radiance + crown)
    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.14, 0.38)) * (1 - exitP));
    ctx.translate(padX + cw / 2, y + ch / 2 + winLift + (1 - pW) * 42 - exitP * 28);
    ctx.scale(0.96 + 0.06 * pW, 0.96 + 0.06 * pW);
    drawProCard(sctx, winCard, 0, -cw / 2, -ch / 2, cw, ch, {
      variant: 'emerald',
      focus: 1,
      radius: 26,
      pad: 34,
      overrideLabel: 'KAZANAN',
      borderBeam: true,
      sheenPhase: localTime * 0.42,
      badgeText: '#1 ZİRVE',
      badgeColor: sem.gold,
    });
    // Crown perched boldly at top-right crest
    const crownBounce = Math.sin(localTime * 3.4) * 4;
    drawVectorCrown(ctx, 0, -ch / 2 - 22 + crownBounce, 30, sem.gold);
    ctx.restore();
  } else {
    const gap = 36;
    const cw = width - padX * 2;
    const ch = Math.min(390, (availH - gap - 26) / 2);
    const y1 = headBottom + 42;
    const y2 = y1 + ch + gap;

    drawVictoryRays(width / 2, y1 + ch / 2, cw * 0.65, pW * (1 - exitP));

    // Winner top
    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.14, 0.38)) * (1 - exitP));
    ctx.translate(width / 2, y1 + ch / 2 + (1 - pW) * 32 - exitP * 24);
    ctx.scale(0.95 + 0.05 * pW, 0.95 + 0.05 * pW);
    drawProCard(sctx, winCard, 0, -cw / 2, -ch / 2, cw, ch, {
      variant: 'emerald',
      focus: 1,
      radius: 24,
      pad: 28,
      overrideLabel: 'KAZANAN',
      borderBeam: true,
      sheenPhase: localTime * 0.42,
      badgeText: '#1 ZİRVE',
      badgeColor: sem.gold,
    });
    drawVectorCrown(ctx, 0, -ch / 2 - 18 + Math.sin(localTime * 3.4) * 3, 26, sem.gold);
    ctx.restore();

    // Loser bottom
    ctx.save();
    ctx.globalAlpha = clamp(0.76 * pL * (1 - exitP));
    ctx.translate(width / 2, y2 + ch / 2 + (1 - pL) * 24 + exitP * 32);
    ctx.scale(0.96, 0.96);
    drawProCard(sctx, loseCard, 1, -cw / 2, -ch / 2, cw, ch, {
      variant: 'muted',
      focus: 0,
      radius: 24,
      pad: 26,
      overrideLabel: 'ELENDİ',
      badgeText: 'KAYBEDEN',
      badgeColor: sem.crimson,
    });
    drawVectorCross(ctx, cw / 2 - 38, ch / 2 - 38, 20, sem.crimson);
    ctx.restore();
  }
}

/* ============================================================================
 *  12. ARTILAR VE EKSİLER — Dual emerald/crimson editorial review columns
 * ========================================================================== */
function cardsProsCons(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  const light = isLightPalette(palette);
  drawCardsAtmosphere(sctx, 'minimal');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true, kicker: 'ARTI / EKSİ ANALİZİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);

  const pros = cards.filter((_, i) => i % 2 === 0);
  const cons = cards.filter((_, i) => i % 2 === 1);
  if (cons.length === 0 && pros.length > 0) cons.push(pros[0]);

  const padX = isPortrait ? 62 : 108;
  const availH = Math.max(300, height - headBottom - safeBottom - 44);
  const panelP = easeOutExpo(progress(localTime, 0.1, 0.6));
  const exitP = phase.exitEased;

  const drawPanel = (
    x: number,
    y: number,
    w: number,
    h: number,
    title: string,
    accent: string,
    isPro: boolean,
    list: CardItem[],
    dirX: number
  ) => {
    const hdrH = isPortrait ? 64 : 68;
    ctx.save();
    ctx.globalAlpha = clamp(panelP * (1 - exitP));
    ctx.translate((1 - panelP) * dirX * 56 + exitP * dirX * 50, 0);

    // Shadowed base
    ctx.shadowColor = hexToRgba(accent, light ? 0.1 : 0.22);
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = palette.card;
    drawSafeRoundRect(ctx, x, y, w, h, 24);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Clipped semantic header band
    ctx.save();
    drawSafeRoundRect(ctx, x, y, w, h, 24);
    ctx.clip();
    const hdrGrad = ctx.createLinearGradient(x, y, x + w, y);
    hdrGrad.addColorStop(0, accent);
    hdrGrad.addColorStop(1, mixHex(accent, '#000000', 0.22));
    ctx.fillStyle = hdrGrad;
    ctx.fillRect(x, y, w, hdrH);
    drawDiagonalSheen(ctx, x, y, w, hdrH, 0, localTime * 0.28 + (isPro ? 0 : 0.5), '#FFFFFF', 0.2);

    // Subtle tinted rows glow
    ctx.fillStyle = hexToRgba(accent, light ? 0.04 : 0.05);
    ctx.fillRect(x, y + hdrH, w, h - hdrH);
    ctx.restore();

    ctx.strokeStyle = hexToRgba(accent, 0.45);
    ctx.lineWidth = 2;
    drawSafeRoundRect(ctx, x, y, w, h, 24);
    ctx.stroke();

    // Header vector icon + label + count badge
    if (isPro) {
      drawVectorCheck(ctx, x + 36, y + hdrH / 2, 13, '#FFFFFF');
    } else {
      drawVectorCross(ctx, x + 36, y + hdrH / 2, 12, '#FFFFFF');
    }
    ctx.font = `800 ${isPortrait ? 24 : 23}px ${FONT_MONO}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, x + 60, y + hdrH / 2 + 1);

    // Count pill on right
    const cLabel = `${list.length}`;
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    drawSafeRoundRect(ctx, x + w - 58, y + hdrH / 2 - 15, 36, 30, 15);
    ctx.fill();
    ctx.font = `800 16px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText(cLabel, x + w - 40, y + hdrH / 2 + 1);

    // Rows
    const innerTop = y + hdrH + 18;
    const rowH = Math.max(76, (h - hdrH - 34) / Math.max(1, list.length));
    list.forEach((item, idx) => {
      const rp = easeOutCubic(progress(localTime, 0.24 + idx * 0.14 + (isPro ? 0 : 0.08), 0.45));
      const ry = innerTop + idx * rowH;
      ctx.save();
      ctx.globalAlpha = clamp(panelP * rp * (1 - exitP));
      ctx.translate((1 - rp) * dirX * 18, 0);

      // Divider between rows
      if (idx > 0) {
        ctx.strokeStyle = hexToRgba(palette.text, 0.08);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(x + 24, ry - 8);
        ctx.lineTo(x + w - 24, ry - 8);
        ctx.stroke();
      }

      // Soft icon disc
      ctx.fillStyle = hexToRgba(accent, 0.16);
      ctx.beginPath();
      ctx.arc(x + 42, ry + 26, 17, 0, Math.PI * 2);
      ctx.fill();
      if (isPro) drawVectorCheck(ctx, x + 42, ry + 26, 9, accent);
      else drawVectorCross(ctx, x + 42, ry + 26, 8, accent);

      const textX = x + 74;
      const textW = Math.max(60, w - 100);
      const tFit = fitTextLayout(ctx, item.title, textW, rowH * 0.55, isPortrait ? 28 : 26, 16, 800, FONT_DISPLAY, 2, 1.15);
      const th = drawFittedLines(ctx, tFit, textX, ry + 6, palette.text, 800, FONT_DISPLAY);

      if (item.description.trim() && rowH - th > 34) {
        const dFit = fitTextLayout(
          ctx,
          item.description,
          textW,
          Math.max(24, rowH - th - 16),
          isPortrait ? 20 : 19,
          13,
          400,
          FONT_BODY,
          2,
          1.32
        );
        drawFittedLines(ctx, dFit, textX, ry + 10 + th, palette.muted, 400, FONT_BODY);
      }
      ctx.restore();
    });

    ctx.restore();
  };

  if (!isPortrait) {
    const gap = 42;
    const cw = (width - padX * 2 - gap) / 2;
    const ch = Math.min(470, availH - 28);
    const y = headBottom + 24;
    drawPanel(padX, y, cw, ch, 'ARTILAR', sem.emerald, true, pros, -1);
    drawPanel(padX + cw + gap, y, cw, ch, 'EKSİLER', sem.crimson, false, cons, 1);

    // Bottom balance ratio strip
    const ratioY = Math.min(height - safeBottom - 16, y + ch + 28);
    const barW = Math.min(540, width * 0.34);
    const bx = width / 2 - barW / 2;
    const proFrac = pros.length / Math.max(1, pros.length + cons.length);
    ctx.save();
    ctx.globalAlpha = clamp(panelP * (1 - exitP));
    ctx.fillStyle = sem.crimson;
    drawSafeRoundRect(ctx, bx, ratioY - 5, barW, 10, 5);
    ctx.fill();
    ctx.fillStyle = sem.emerald;
    drawSafeRoundRect(ctx, bx, ratioY - 5, Math.max(10, barW * proFrac * panelP), 10, 5);
    ctx.fill();
    ctx.restore();
  } else {
    const gap = 26;
    const cw = width - padX * 2;
    const ch = Math.min(420, (availH - gap - 10) / 2);
    const y1 = headBottom + 22;
    drawPanel(padX, y1, cw, ch, 'ARTILAR', sem.emerald, true, pros, -1);
    drawPanel(padX, y1 + ch + gap, cw, ch, 'EKSİLER', sem.crimson, false, cons, 1);
  }
}

/* ============================================================================
 *  13. OYUN ÖZELLİK VİTRİNİ — Hero flagship card + pulsing side feature rail
 * ========================================================================== */
function cardsFeatureShowcase(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'grid');
  const headBottom = drawEditorialHeader(scene, sctx, { center: false, kicker: 'ÖZELLİK VİTRİNİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 62 : 108;
  const availH = Math.max(300, height - headBottom - safeBottom - 30);
  const heroP = easeOutExpo(progress(localTime, 0.08, 0.62));
  const exitP = phase.exitEased;
  const sideCards = cards.slice(1);
  const activeSideIdx = sideCards.length > 0 ? Math.floor(getCycleFloat(sctx, sideCards.length, 0.8)) : -1;

  if (!isPortrait) {
    const gap = 36;
    const mainW = sideCards.length === 0 ? width - padX * 2 : (width - padX * 2 - gap) * 0.56;
    const sideW = width - padX * 2 - gap - mainW;
    const y = headBottom + 24;
    const h = Math.min(500, availH);

    // Connecting bridge beam from hero to active side card
    if (sideCards.length > 0 && activeSideIdx >= 0) {
      const sh = (h - 24 * Math.max(0, sideCards.length - 1)) / sideCards.length;
      const sy = y + activeSideIdx * (sh + 24) + sh / 2;
      ctx.save();
      ctx.globalAlpha = 0.55 * heroP * (1 - exitP);
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(padX + mainW, y + h * 0.5);
      ctx.lineTo(padX + mainW + gap, sy);
      ctx.stroke();
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(padX + mainW, y + h * 0.5, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Dominant Hero Card
    ctx.save();
    ctx.globalAlpha = clamp(heroP * (1 - exitP));
    ctx.translate(-(1 - heroP) * 44 - exitP * 40, Math.sin(localTime * 1.8) * 3);
    drawProCard(sctx, cards[0], 0, padX, y, mainW, h, {
      variant: 'accent',
      focus: 0.9,
      radius: 28,
      pad: 38,
      borderBeam: true,
      sheenPhase: localTime * 0.34,
      badgeText: 'ÖNE ÇIKAN',
    });
    ctx.restore();

    // Side stack
    if (sideCards.length > 0) {
      const sGap = 24;
      const sh = (h - sGap * Math.max(0, sideCards.length - 1)) / sideCards.length;
      sideCards.forEach((c, idx) => {
        const sp = easeOutExpo(progress(localTime, 0.22 + idx * 0.12, 0.54));
        const itemExit = getStaggerExit(phase.exitRaw, idx, sideCards.length, false);
        const sy = y + idx * (sh + sGap);
        const isActive = idx === activeSideIdx;

        ctx.save();
        ctx.globalAlpha = clamp(sp * (1 - itemExit));
        ctx.translate((1 - sp) * 60 + itemExit * 60, 0);
        drawProCard(sctx, c, idx + 1, padX + mainW + gap, sy, sideW, sh, {
          variant: 'surface',
          focus: isActive ? 0.95 : 0.1,
          radius: 20,
          pad: 22,
          borderBeam: isActive,
          compact: sh < 150,
          maxDescLines: sh > 170 ? 2 : 1,
        });
        ctx.restore();
      });
    }
  } else {
    const gap = 24;
    const w = width - padX * 2;
    const mainH = sideCards.length === 0 ? Math.min(480, availH) : Math.min(360, availH * 0.42);
    const y = headBottom + 24;

    ctx.save();
    ctx.globalAlpha = clamp(heroP * (1 - exitP));
    drawProCard(sctx, cards[0], 0, padX, y + (1 - heroP) * -28, w, mainH, {
      variant: 'accent',
      focus: 0.9,
      radius: 26,
      pad: 28,
      borderBeam: true,
      sheenPhase: localTime * 0.34,
      badgeText: 'ÖNE ÇIKAN',
    });
    ctx.restore();

    if (sideCards.length > 0) {
      const subAvail = Math.max(220, availH - mainH - gap);
      const sGap = 18;
      const sh = Math.min(200, (subAvail - sGap * Math.max(0, sideCards.length - 1)) / sideCards.length);
      sideCards.forEach((c, idx) => {
        const sp = easeOutExpo(progress(localTime, 0.22 + idx * 0.12, 0.52));
        const sy = y + mainH + gap + idx * (sh + sGap);
        const isActive = idx === activeSideIdx;
        ctx.save();
        ctx.globalAlpha = clamp(sp * (1 - exitP));
        drawProCard(sctx, c, idx + 1, padX + (1 - sp) * 40, sy, w, sh, {
          variant: 'surface',
          focus: isActive ? 0.95 : 0.1,
          radius: 18,
          pad: 20,
          borderBeam: isActive,
          compact: sh < 155,
          maxDescLines: 2,
        });
        ctx.restore();
      });
    }
  }

  void n;
}

/* ============================================================================
 *  14. DÖNEN TAKTİK KARTI — True 3D-feel flip reveal from tactical card backs
 * ========================================================================== */
function cardsFlippingTactics(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'radial');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true, kicker: 'TAKTİK KARTLARI' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 60 : 104;
  const availH = Math.max(300, height - headBottom - safeBottom - 36);
  const cols = isPortrait ? (n > 2 ? 2 : 1) : n;
  const rows = Math.ceil(n / cols);
  const gap = isPortrait ? 24 : 26;
  const cw = (width - padX * 2 - gap * (cols - 1)) / cols;
  const ch = Math.min(isPortrait ? 330 : 420, (availH - gap * (rows - 1)) / rows);
  const startY = headBottom + 26 + (availH - (rows * ch + (rows - 1) * gap)) * 0.36;
  const cyclePos = getCycleFloat(sctx, n, 0.78);

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (cw + gap);
    const y = startY + row * (ch + gap);

    // 0 -> 1 flip progress; <0.5 shows card back, >=0.5 reveals front face
    const flipRaw = progress(localTime, 0.1 + i * 0.15, 0.72);
    const flipEased = easeInOutCubic(flipRaw);
    const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
    const angle = (1 - flipEased) * Math.PI + itemExit * (Math.PI * 0.5);
    const scaleX = Math.max(0.04, Math.abs(Math.cos(angle)));
    const showBack = flipEased < 0.5 && itemExit === 0;
    const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);
    const floatY = Math.sin(localTime * 2.3 + i * 1.1) * 7 - focus * 8;
    const alpha = clamp(easeOutCubic(progress(localTime, 0.06 + i * 0.15, 0.25)) * (1 - itemExit));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x + cw / 2, y + ch / 2 + floatY);
    ctx.scale(scaleX * (1 + focus * 0.03), 0.96 + 0.04 * flipEased + focus * 0.03);

    if (showBack) {
      // Tactical patterned card back
      const backGrad = ctx.createLinearGradient(-cw / 2, -ch / 2, cw / 2, ch / 2);
      backGrad.addColorStop(0, mixHex(palette.accent, '#000000', 0.25));
      backGrad.addColorStop(1, palette.card);
      ctx.fillStyle = backGrad;
      drawSafeRoundRect(ctx, -cw / 2, -ch / 2, cw, ch, 22);
      ctx.fill();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.stroke();

      // Inner diamond emblem
      ctx.strokeStyle = hexToRgba('#FFFFFF', 0.45);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -48);
      ctx.lineTo(36, 0);
      ctx.lineTo(0, 48);
      ctx.lineTo(-36, 0);
      ctx.closePath();
      ctx.stroke();

      ctx.font = `900 32px ${FONT_MONO}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1).padStart(2, '0'), 0, 2);
    } else {
      drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
        variant: focus > 0.58 ? 'accent' : 'surface',
        focus,
        radius: 22,
        pad: isPortrait ? 20 : 24,
        borderBeam: focus > 0.4,
        sheenPhase: localTime * 0.35 + i * 0.2,
      });
    }
    ctx.restore();
  });
}

/* ============================================================================
 *  15. KURULUM KLASÖRLERİ — Notched file-tab step cards with flow connectors
 * ========================================================================== */
function cardsInstallFolders(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawCardsAtmosphere(sctx, 'grid');
  const headBottom = drawEditorialHeader(scene, sctx, { center: false, kicker: 'KURULUM REHBERİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 62 : 108;
  const availH = Math.max(300, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 32 : 34;
  const cols = isPortrait ? 1 : Math.min(2, n);
  const rows = Math.ceil(n / cols);
  const cw = (width - padX * 2 - gap * (cols - 1)) / cols;
  const ch = Math.min(isPortrait ? 235 : 235, (availH - gap * (rows - 1)) / rows);
  const startY = headBottom + 36;
  const cyclePos = getCycleFloat(sctx, n, 0.72);

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (cw + gap);
    const y = startY + row * (ch + gap) + 18;
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.12, 0.56));
    const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);
    const isHot = focus > 0.5;
    const bodyH = Math.max(96, ch - 22);

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - itemExit));
    ctx.translate(0, (1 - enterP) * 34 + itemExit * 28 - focus * 4);

    // Connected notched tab silhouette
    const tabW = Math.min(230, Math.max(150, cw * 0.44));
    const tabH = 38;
    ctx.fillStyle = isHot ? palette.accent : mixHex(palette.accent, palette.card, 0.62);
    drawCustomRoundRect(ctx, x, y - 30, tabW, tabH + 8, 14, 18, 0, 0);
    ctx.fill();

    // Status circle inside tab
    ctx.fillStyle = isHot ? sem.emeraldSoft : hexToRgba('#FFFFFF', 0.45);
    ctx.beginPath();
    ctx.arc(x + 22, y - 12, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = `800 15px ${FONT_MONO}`;
    ctx.fillStyle = isHot ? getContrastText(palette.accent) : palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(safeUpperTr(card.label || `ADIM 0${i + 1}`), x + 36, y - 11);

    // Card body joined seamlessly with tab
    drawProCard(sctx, card, i, x, y, cw, bodyH, {
      variant: 'surface',
      focus,
      radius: 20,
      pad: isPortrait ? 22 : 24,
      borderBeam: isHot,
      hideTopBar: true,
      overrideLabel: `KURULUM ADIMI ${String(i + 1).padStart(2, '0')}`,
      sheenPhase: isHot ? localTime * 0.4 : undefined,
      maxDescLines: 2,
    });

    ctx.restore();
  });
}

/* ============================================================================
 *  16. FİYAT & DEĞER ETİKETİ — Hanging tags with damped pendulum swing physics
 * ========================================================================== */
function cardsPriceValueTags(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawCardsAtmosphere(sctx, 'minimal');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true, kicker: 'FİYAT & DEĞER' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 64 : 108;
  const availH = Math.max(300, height - headBottom - safeBottom - 44);
  const wireY = headBottom + 24;
  const wireP = easeOutExpo(progress(localTime, 0, 0.55));
  const exitP = phase.exitEased;

  if (!isPortrait) {
    // Overhead display wire bar
    ctx.save();
    ctx.globalAlpha = 0.45 * wireP * (1 - exitP);
    ctx.strokeStyle = palette.text;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(padX, wireY);
    ctx.lineTo(padX + (width - padX * 2) * wireP, wireY);
    ctx.stroke();
    ctx.restore();

    const gap = 30;
    const cw = (width - padX * 2 - gap * (n - 1)) / n;
    const ch = Math.min(410, availH - 56);
    const tagTopY = wireY + 34;

    cards.forEach((card, i) => {
      const cx = padX + i * (cw + gap) + cw / 2;
      const enterP = easeOutBack(progress(localTime, 0.12 + i * 0.12, 0.62));
      const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
      const isFree = /ücretsiz|bedava|free|fırsat|%/i.test(`${card.label} ${card.title}`);
      const isHighlight = isFree || i === n - 1;

      // Damped pendulum swing settling gently into live micro sway
      const tSince = Math.max(0, localTime - (0.12 + i * 0.12));
      const swing = Math.sin(tSince * 3.8 + i) * 0.08 * Math.exp(-tSince * 0.9) + Math.sin(localTime * 1.6 + i * 1.2) * 0.018;

      ctx.save();
      ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08 + i * 0.12, 0.32)) * (1 - itemExit));
      ctx.translate(cx, wireY - itemExit * 80);
      ctx.rotate(swing);

      // Hanging string from wire to punched eyelet
      ctx.strokeStyle = hexToRgba(palette.text, 0.45);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, (tagTopY - wireY + 28) * enterP);
      ctx.stroke();

      const ty = (tagTopY - wireY) + (1 - enterP) * -40;
      const sc = 0.88 + 0.12 * enterP;
      ctx.scale(sc, sc);

      drawProCard(sctx, card, i, -cw / 2, ty, cw, ch, {
        variant: isFree ? 'emerald' : isHighlight ? 'accent' : 'surface',
        focus: isHighlight ? 0.9 : 0.2,
        radius: 24,
        pad: 24,
        topInset: 26,
        borderBeam: isHighlight,
        sheenPhase: isHighlight ? localTime * 0.4 + i * 0.2 : undefined,
        badgeText: isFree ? 'FIRSAT' : undefined,
        badgeColor: sem.gold,
      });

      // Punched eyelet ring at top-center
      ctx.fillStyle = palette.background;
      ctx.beginPath();
      ctx.arc(0, ty + 24, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isHighlight ? '#FFFFFF' : palette.accent;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.restore();
    });
  } else {
    const gap = 24;
    const cw = width - padX * 2;
    const ch = Math.min(240, (availH - gap * (n - 1)) / n);
    const startY = headBottom + 28;

    cards.forEach((card, i) => {
      const y = startY + i * (ch + gap);
      const enterP = easeOutBack(progress(localTime, 0.1 + i * 0.12, 0.56));
      const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
      const isFree = /ücretsiz|bedava|free|fırsat|%/i.test(`${card.label} ${card.title}`);
      const isHighlight = isFree || i === n - 1;
      const bob = Math.sin(localTime * 2 + i * 0.9) * 4;

      ctx.save();
      ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08 + i * 0.12, 0.3)) * (1 - itemExit));
      ctx.translate(padX + cw / 2 + (1 - enterP) * -45 + itemExit * 60, y + ch / 2 + bob);
      drawProCard(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
        variant: isFree ? 'emerald' : isHighlight ? 'accent' : 'surface',
        focus: isHighlight ? 0.9 : 0.2,
        radius: 22,
        pad: 22,
        borderBeam: isHighlight,
        sheenPhase: isHighlight ? localTime * 0.38 : undefined,
        badgeText: isFree ? 'FIRSAT' : undefined,
      });
      // Right punched hole eyelet
      ctx.fillStyle = palette.background;
      ctx.beginPath();
      ctx.arc(cw / 2 - 28, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isHighlight ? '#FFFFFF' : palette.accent;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    });
  }
}

/* ============================================================================
 *  17. HATA UYARI KARTLARI — Hazard caution strips + pulsing active alert
 * ========================================================================== */
function cardsMistakeWarnings(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  const light = isLightPalette(palette);
  drawCardsAtmosphere(sctx, 'grid', sem.crimson);
  const headBottom = drawEditorialHeader(scene, sctx, {
    center: true,
    kicker: 'DİKKAT · SIK HATALAR',
    kickerColor: sem.crimson,
  });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 60 : 124;
  const cw = width - padX * 2;
  const availH = Math.max(300, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 22 : 20;
  const ch = Math.min(isPortrait ? 235 : 138, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 24 + (availH - (n * ch + (n - 1) * gap)) * 0.35;
  const activeIdx = Math.floor(getCycleFloat(sctx, n, 0.85));

  cards.forEach((card, i) => {
    const y = startY + i * (ch + gap);
    const enterP = easeOutExpo(progress(localTime, 0.12 + i * 0.11, 0.52));
    const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
    const isHot = i === activeIdx;
    const alertCol = isHot ? sem.crimson : sem.amber;
    const shakeX = isHot ? Math.sin(localTime * 22) * 2.5 * Math.max(0, Math.sin(localTime * 2.4)) : 0;

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - itemExit));
    ctx.translate((1 - enterP) * -68 + itemExit * 72 + shakeX, 0);

    // Shadowed base
    ctx.shadowColor = hexToRgba(isHot ? sem.crimson : '#000000', light ? 0.12 : 0.38);
    ctx.shadowBlur = isHot ? 26 : 16;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = palette.card;
    drawSafeRoundRect(ctx, padX, y, cw, ch, 20);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Clipped diagonal hazard stripe left bar (animated drift!)
    ctx.save();
    drawSafeRoundRect(ctx, padX, y, cw, ch, 20);
    ctx.clip();
    const stripeBarW = isPortrait ? 20 : 22;
    ctx.fillStyle = alertCol;
    ctx.fillRect(padX, y, stripeBarW, ch);
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    const drift = (localTime * 28) % 24;
    for (let sy = y - 24; sy < y + ch + 24; sy += 24) {
      ctx.beginPath();
      ctx.moveTo(padX, sy + drift);
      ctx.lineTo(padX + stripeBarW, sy + drift - 10);
      ctx.lineTo(padX + stripeBarW, sy + drift + 2);
      ctx.lineTo(padX, sy + drift + 12);
      ctx.closePath();
      ctx.fill();
    }
    if (isHot) {
      drawDiagonalSheen(ctx, padX, y, cw, ch, 20, localTime * 0.45, sem.crimson, 0.1);
    }
    ctx.restore();

    // Border
    ctx.strokeStyle = isHot ? sem.crimson : hexToRgba(sem.amber, 0.42);
    ctx.lineWidth = isHot ? 2.8 : 1.5;
    drawSafeRoundRect(ctx, padX, y, cw, ch, 20);
    ctx.stroke();

    // Warning triangle glyph
    const wx = padX + (isPortrait ? 62 : 68);
    const wy = y + ch / 2;
    const wScale = isHot ? 1 + Math.sin(localTime * 6) * 0.06 : 1;
    ctx.save();
    ctx.translate(wx, wy);
    ctx.scale(wScale, wScale);
    ctx.fillStyle = alertCol;
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.lineTo(24, 18);
    ctx.lineTo(-24, 18);
    ctx.closePath();
    ctx.fill();
    ctx.font = `900 22px ${FONT_MONO}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', 0, 5);
    ctx.restore();

    // Right badge
    const badgeW = isPortrait ? 92 : 104;
    const badgeX = padX + cw - badgeW - 22;
    ctx.fillStyle = hexToRgba(alertCol, light ? 0.14 : 0.2);
    drawSafeRoundRect(ctx, badgeX, y + 18, badgeW, 28, 8);
    ctx.fill();
    ctx.font = `800 13px ${FONT_MONO}`;
    ctx.fillStyle = alertCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`HATA 0${i + 1}`, badgeX + badgeW / 2, y + 33);

    // Title & Description cleanly bounded
    const tx = padX + (isPortrait ? 108 : 118);
    const tw = Math.max(80, badgeX - tx - 18);
    const hasDesc = Boolean(card.description.trim());
    const tFit = fitTextLayout(
      ctx,
      card.title,
      tw,
      hasDesc ? ch * 0.46 : ch - 30,
      isPortrait ? 30 : 28,
      16,
      800,
      FONT_DISPLAY,
      isPortrait ? 2 : 1,
      1.14
    );
    const blockH = tFit.totalHeight + (hasDesc ? 36 : 0);
    const ty = y + (ch - blockH) * 0.42;
    const th = drawFittedLines(ctx, tFit, tx, ty, palette.text, 800, FONT_DISPLAY);

    if (hasDesc) {
      const dFit = fitTextLayout(
        ctx,
        card.description,
        padX + cw - tx - 28,
        Math.max(24, y + ch - (ty + th + 10)),
        isPortrait ? 22 : 20,
        13,
        400,
        FONT_BODY,
        2,
        1.32
      );
      drawFittedLines(ctx, dFit, tx, ty + th + 6, palette.muted, 400, FONT_BODY);
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  18. YAMA NOTU KARTLARI — Modern game-launcher changelog cards w/ semantic tags
 * ========================================================================== */
function cardsPatchNotes(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  const light = isLightPalette(palette);
  drawCardsAtmosphere(sctx, 'minimal');
  const headBottom = drawEditorialHeader(scene, sctx, { center: false, kicker: 'YAMA NOTLARI' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 62 : 108;
  const availH = Math.max(300, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 22 : 26;
  const cols = isPortrait ? 1 : 2;
  const rows = Math.ceil(n / cols);
  const cw = (width - padX * 2 - gap * (cols - 1)) / cols;
  const ch = Math.min(isPortrait ? 235 : 238, (availH - gap * (rows - 1)) / rows);
  const startY = headBottom + 28;
  const cyclePos = getCycleFloat(sctx, n, 0.72);

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (cw + gap);
    const y = startY + row * (ch + gap);
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.56));
    const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);

    const tag = safeUpperTr(card.label || `v1.${i + 1}`);
    const tagColor = /yeni|new|eklen/i.test(tag)
      ? sem.emerald
      : /düzelt|fix|hata|bug/i.test(tag)
        ? sem.amber
        : /denge|nerf|buff|hız/i.test(tag)
          ? sem.cyan
          : palette.accent;

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - itemExit));
    ctx.translate(0, (1 - enterP) * 32 + itemExit * 28 - focus * 4);

    // Shadowed base
    ctx.shadowColor = hexToRgba('#000000', light ? 0.08 : 0.34);
    ctx.shadowBlur = 18 + focus * 14;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = palette.card;
    drawSafeRoundRect(ctx, x, y, cw, ch, 22);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Border & live focus beam
    ctx.strokeStyle = hexToRgba(tagColor, 0.24 + focus * 0.45);
    ctx.lineWidth = focus > 0.45 ? 2.4 : 1.5;
    drawSafeRoundRect(ctx, x, y, cw, ch, 22);
    ctx.stroke();
    if (focus > 0.3) {
      drawBorderBeam(ctx, x, y, cw, ch, 22, tagColor, localTime * 0.35 + i * 0.2, focus * 0.8, 2.4);
    }

    // Left tiny semantic rail dot + tag pill
    ctx.font = `800 15px ${FONT_MONO}`;
    const tagW = Math.min(cw - 110, Math.max(88, ctx.measureText(tag).width + 28));
    ctx.fillStyle = tagColor;
    drawSafeRoundRect(ctx, x + 24, y + 20, tagW, 32, 8);
    ctx.fill();
    ctx.fillStyle = getContrastText(tagColor);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, x + 24 + tagW / 2, y + 37);

    // Release meta dot right
    ctx.font = `600 13px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`NOT #${String(i + 1).padStart(2, '0')}`, x + cw - 24, y + 36);

    // Animated hairline divider under header
    const divY = y + 66;
    ctx.strokeStyle = hexToRgba(palette.text, 0.1);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x + 24, divY);
    ctx.lineTo(x + 24 + (cw - 48) * enterP, divY);
    ctx.stroke();

    // Title & Description
    const innerW = cw - 48;
    const tFit = fitTextLayout(ctx, card.title, innerW, ch * 0.36, isPortrait ? 28 : 27, 16, 800, FONT_DISPLAY, 2, 1.14);
    const th = drawFittedLines(ctx, tFit, x + 24, divY + 14, palette.text, 800, FONT_DISPLAY);

    if (card.description.trim()) {
      const dAvail = Math.max(24, y + ch - (divY + 20 + th) - 18);
      const dFit = fitTextLayout(ctx, card.description, innerW, dAvail, isPortrait ? 21 : 19, 13, 400, FONT_BODY, 2, 1.32);
      drawFittedLines(ctx, dFit, x + 24, divY + 20 + th, palette.muted, 400, FONT_BODY);
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  19. EKİPMAN & HASSASİYET — Calibrated esports slider gauges + tick rulers
 * ========================================================================== */
function cardsGearSensitivity(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const light = isLightPalette(palette);
  drawCardsAtmosphere(sctx, 'grid');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true, kicker: 'AYAR & HASSASİYET' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 62 : 108;
  const availH = Math.max(300, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 22 : 26;
  const cols = isPortrait ? 1 : 2;
  const rows = Math.ceil(n / cols);
  const cw = (width - padX * 2 - gap * (cols - 1)) / cols;
  const ch = Math.min(isPortrait ? 235 : 240, (availH - gap * (rows - 1)) / rows);
  const startY = headBottom + 26;
  const cyclePos = getCycleFloat(sctx, n, 0.72);

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (cw + gap);
    const y = startY + row * (ch + gap);
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.12, 0.62));
    const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);
    const { ratio, readout } = extractSliderRatio(card, i);
    const liveRatio = clamp(ratio + Math.sin(localTime * 1.9 + i) * 0.025, 0.08, 0.96);

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08 + i * 0.1, 0.32)) * (1 - itemExit));
    ctx.translate(0, (1 - enterP) * 26 + itemExit * 24 - focus * 4);

    // Shadowed base card
    ctx.shadowColor = hexToRgba('#000000', light ? 0.08 : 0.36);
    ctx.shadowBlur = 18 + focus * 14;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = palette.card;
    drawSafeRoundRect(ctx, x, y, cw, ch, 22);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = hexToRgba(palette.accent, 0.18 + focus * 0.5);
    ctx.lineWidth = focus > 0.45 ? 2.4 : 1.5;
    drawSafeRoundRect(ctx, x, y, cw, ch, 22);
    ctx.stroke();

    // Label + right monospace numeric readout
    ctx.font = `700 16px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(safeUpperTr(card.label || 'AYAR'), x + 26, y + 22);

    ctx.font = `800 19px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'right';
    ctx.fillText(readout, x + cw - 26, y + 20);

    // Title & Description
    const innerW = cw - 52;
    const tFit = fitTextLayout(ctx, card.title, innerW, 44, isPortrait ? 30 : 28, 16, 800, FONT_DISPLAY, 1, 1.12);
    drawFittedLines(ctx, tFit, x + 26, y + 52, palette.text, 800, FONT_DISPLAY);

    if (card.description.trim()) {
      const dFit = fitTextLayout(ctx, card.description, innerW, Math.max(24, ch - 154), isPortrait ? 20 : 19, 13, 400, FONT_BODY, 2, 1.3);
      drawFittedLines(ctx, dFit, x + 26, y + 96, palette.muted, 400, FONT_BODY);
    }

    // Calibrated tick ruler above slider track
    const sy = y + ch - 34;
    const sw = cw - 52;
    ctx.strokeStyle = hexToRgba(palette.text, 0.16);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let t = 0; t <= 10; t++) {
      const tx = x + 26 + (sw / 10) * t;
      const th = t % 5 === 0 ? 11 : 6;
      ctx.moveTo(tx, sy - 6);
      ctx.lineTo(tx, sy - 6 - th);
    }
    ctx.stroke();

    // Slider track
    ctx.fillStyle = hexToRgba(palette.text, 0.12);
    drawSafeRoundRect(ctx, x + 26, sy, sw, 10, 5);
    ctx.fill();

    // Active filled bar with gradient
    const fillW = Math.max(16, sw * liveRatio * enterP * (1 - itemExit * 0.6));
    const sGrad = ctx.createLinearGradient(x + 26, sy, x + 26 + fillW, sy);
    sGrad.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.18));
    sGrad.addColorStop(1, palette.accent);
    ctx.fillStyle = sGrad;
    drawSafeRoundRect(ctx, x + 26, sy, fillW, 10, 5);
    ctx.fill();

    // Glowing calibration knob
    const kx = x + 26 + fillW;
    ctx.save();
    ctx.shadowColor = hexToRgba(palette.accent, 0.65);
    ctx.shadowBlur = 12 + focus * 8;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(kx, sy + 5, 11 + focus * 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  });
}

/* ============================================================================
 *  20. HIZLI ÖZET BANDI — Connected takeaway strip with hopping active pulse
 * ========================================================================== */
function cardsQuickSummaryStrip(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawCardsAtmosphere(sctx, 'minimal');
  const headBottom = drawEditorialHeader(scene, sctx, { center: true, kicker: 'HIZLI ÖZET' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = getSafeCards(scene);
  const n = cards.length;

  const padX = isPortrait ? 62 : 90;
  const availH = Math.max(300, height - headBottom - safeBottom - 54);
  const cyclePos = getCycleFloat(sctx, n, 0.85);
  const exitP = phase.exitEased;

  if (!isPortrait) {
    const gap = 46;
    const cw = (width - padX * 2 - gap * (n - 1)) / n;
    const ch = Math.min(400, availH - 28);
    const y = headBottom + 24 + (availH - ch) * 0.34;

    cards.forEach((card, i) => {
      const x = padX + i * (cw + gap);
      const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.54));
      const itemExit = getStaggerExit(phase.exitRaw, i, n, true);
      const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);

      ctx.save();
      ctx.globalAlpha = clamp(enterP * (1 - itemExit));
      ctx.translate(0, (1 - enterP) * 34 + itemExit * 34 - focus * 12);

      // Colored cap strip above each summary card
      ctx.fillStyle = focus > 0.5 ? palette.accent : hexToRgba(palette.accent, 0.32);
      drawSafeRoundRect(ctx, x + 20, y - 10, cw - 40, 8, 4);
      ctx.fill();

      drawProCard(sctx, card, i, x, y, cw, ch, {
        variant: focus > 0.55 ? 'accent' : 'surface',
        focus,
        radius: 22,
        pad: 24,
        borderBeam: focus > 0.45,
        sheenPhase: focus > 0.25 ? localTime * 0.42 : undefined,
      });

      // Animated double chevron connector
      if (i < n - 1) {
        const chevFocus = getFocusWeight(cyclePos, i + 0.5, n);
        const shift = Math.sin(localTime * 5 - i) * 3;
        drawVectorChevron(
          ctx,
          x + cw + gap / 2 + shift,
          y + ch / 2,
          16,
          hexToRgba(palette.accent, 0.45 + chevFocus * 0.55),
          'right'
        );
      }
      ctx.restore();
    });

    // Bottom horizontal reading progress bar
    const barY = Math.min(height - safeBottom - 16, y + ch + 34);
    const barW = width - padX * 2;
    ctx.save();
    ctx.globalAlpha = 1 - exitP;
    ctx.fillStyle = hexToRgba(palette.text, 0.12);
    drawSafeRoundRect(ctx, padX, barY - 4, barW, 8, 4);
    ctx.fill();
    const fillW = Math.max(24, barW * ((cyclePos + 1) / Math.max(1, n)));
    ctx.fillStyle = palette.accent;
    drawSafeRoundRect(ctx, padX, barY - 4, Math.min(barW, fillW), 8, 4);
    ctx.fill();
    ctx.restore();
  } else {
    const gap = 36;
    const cw = width - padX * 2;
    const ch = Math.min(220, (availH - gap * (n - 1)) / n);
    const startY = headBottom + 24;

    cards.forEach((card, i) => {
      const y = startY + i * (ch + gap);
      const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.54));
      const itemExit = getStaggerExit(phase.exitRaw, i, n, true);
      const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);

      ctx.save();
      ctx.globalAlpha = clamp(enterP * (1 - itemExit));
      ctx.translate((1 - enterP) * 48 - itemExit * 48, 0);
      drawProCard(sctx, card, i, padX, y, cw, ch, {
        variant: focus > 0.55 ? 'accent' : 'surface',
        focus,
        radius: 20,
        pad: 22,
        borderBeam: focus > 0.45,
        sheenPhase: focus > 0.25 ? localTime * 0.42 : undefined,
      });

      if (i < n - 1) {
        const shift = Math.sin(localTime * 5 - i) * 3;
        drawVectorChevron(
          ctx,
          width / 2,
          y + ch + gap / 2 + shift,
          14,
          hexToRgba(palette.accent, 0.55 + focus * 0.45),
          'down'
        );
      }
      ctx.restore();
    });
  }
}
