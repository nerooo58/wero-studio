import { StatScene, ThemePalette } from '../../types';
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
  easeOutQuart,
  easeOutQuint,
  formatTurkishNumber,
  progress,
} from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import { renderStatProTemplate } from './statProTemplates';
import { renderStatStudioTemplate } from './statStudioTemplates';

/* ============================================================================
 *  MOTION GRAPHICS HELPERS (scoped exclusively to İstatistik / Büyük Sayı / Sayaç)
 * ========================================================================== */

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
  if (Number.isNaN(num)) return [0, 0, 0];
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

function safeArcRadius(r: number): number {
  return Math.max(0.1, Number.isFinite(r) ? r : 0.1);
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

function fmtStat(scene: StatScene, value: number): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  return `${scene.prefix || ''}${formatTurkishNumber(safeVal, Math.max(0, Math.min(4, scene.decimals || 0)))}${scene.suffix || ''}`;
}

interface SemanticColors {
  emerald: string;
  emeraldSoft: string;
  crimson: string;
  crimsonSoft: string;
  amber: string;
  gold: string;
  cyan: string;
  silver: string;
  slate: string;
}

function getSemanticColors(palette: ThemePalette): SemanticColors {
  const light = isLightPalette(palette);
  return {
    emerald: light ? '#059669' : '#22C55E',
    emeraldSoft: light ? '#047857' : '#4ADE80',
    crimson: light ? '#DC2626' : '#EF4444',
    crimsonSoft: light ? '#B91C1C' : '#F87171',
    amber: light ? '#D97706' : '#F59E0B',
    gold: light ? '#B45309' : '#FACC15',
    cyan: light ? '#0284C7' : '#38BDF8',
    silver: light ? '#64748B' : '#CBD5E1',
    slate: light ? '#94A3B8' : '#64748B',
  };
}

interface StatAnimState {
  enterP: number;
  countP: number;
  exitP: number;
  holdT: number;
  masterAlpha: number;
  exitLift: number;
  exitScale: number;
  isLight: boolean;
  safeBottom: number;
}

function getStatAnimState(sctx: SceneRenderContext): StatAnimState {
  const { localTime, duration, phase, palette, height } = sctx;
  const safeDur = Math.max(0.6, duration);
  const enterP = easeOutQuint(progress(localTime, 0, Math.min(0.85, safeDur * 0.35)));
  const countDur = Math.min(1.55, Math.max(0.65, safeDur * 0.42));
  const countP = easeOutExpo(progress(localTime, 0.14, countDur));
  const exitRaw = clamp(phase.exitEased);
  const exitP = easeInCubic(exitRaw);
  const masterAlpha = clamp(phase.enterEased * 1.18) * (1 - exitP);
  return {
    enterP,
    countP,
    exitP,
    holdT: sctx.globalTime,
    masterAlpha,
    exitLift: -exitP * Math.min(48, height * 0.045),
    exitScale: 1 - exitP * 0.045,
    isLight: isLightPalette(palette),
    safeBottom: height - getWaveformSafeBottom(sctx),
  };
}

interface FittedTextLayout {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  font: string;
}

const loggedEmptyStatWarnings = new Set<string>();
const MAX_LOGGED_EMPTY_STAT_WARNINGS = 128;

function warnEmptyStatText(key: string, message: string): void {
  if (loggedEmptyStatWarnings.has(key)) return;
  if (loggedEmptyStatWarnings.size >= MAX_LOGGED_EMPTY_STAT_WARNINGS) {
    loggedEmptyStatWarnings.clear();
  }
  loggedEmptyStatWarnings.add(key);
  console.warn(`[WeroPlan] ${message}`);
}

function fitTextLayout(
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
    warnEmptyStatText(
      `${options.warningContext || 'stat:fitTextLayout'}:empty`,
      `Stat şablon metni boş (${options.warningContext || 'fitTextLayout'}).`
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
  let best: FittedTextLayout = {
    lines: [cleanText],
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

function drawFittedLines(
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

function drawDiagonalSheen(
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
  const bandW = Math.max(40, sw * 0.28);
  const cx = x - bandW + (sw + bandW * 2.2) * clamp(sheenProgress);
  ctx.save();
  drawSafeRoundRect(ctx, x, y, sw, sh, r);
  ctx.clip();
  const grad = ctx.createLinearGradient(cx - bandW * 0.5, y, cx + bandW * 0.5, y + sh * 0.55);
  grad.addColorStop(0, hexToRgba(color, 0));
  grad.addColorStop(0.42, hexToRgba(color, alpha * 0.65));
  grad.addColorStop(0.52, hexToRgba(color, alpha));
  grad.addColorStop(0.62, hexToRgba(color, alpha * 0.55));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, sw, sh);
  ctx.restore();
}

function drawBorderBeam(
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
  ctx.strokeStyle = hexToRgba(color, 0.9);
  ctx.lineWidth = lineWidth;
  ctx.setLineDash([seg, Math.max(10, perim - seg)]);
  ctx.lineDashOffset = -beamPhase * perim;
  ctx.shadowColor = hexToRgba(color, 0.55);
  ctx.shadowBlur = 12;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawStatSurface(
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
    options.tintColor || (light ? '#FFFFFF' : '#FFFFFF'),
    options.tintAlpha ?? (light ? 0.08 : 0.06)
  );
  const baseBot = mixHex(palette.card, palette.background, light ? 0.16 : 0.34);

  ctx.save();
  if (elev > 0) {
    ctx.shadowColor = hexToRgba('#000000', light ? 0.11 * elev : 0.42 * elev);
    ctx.shadowBlur = 22 * elev;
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
  bevel.addColorStop(0, hexToRgba('#FFFFFF', light ? 0.55 : 0.11));
  bevel.addColorStop(1, hexToRgba('#FFFFFF', 0));
  ctx.fillStyle = bevel;
  ctx.fillRect(x, y, sw, Math.min(80, sh * 0.42));
  ctx.restore();

  // Rim stroke
  ctx.save();
  drawSafeRoundRect(ctx, x, y, sw, sh, r);
  ctx.strokeStyle = hexToRgba(
    options.borderColor || (light ? palette.text : '#FFFFFF'),
    options.borderAlpha ?? (light ? 0.13 : 0.14)
  );
  ctx.lineWidth = options.borderWidth ?? 1.5;
  ctx.stroke();
  ctx.restore();
}

function drawStatAtmosphere(
  sctx: SceneRenderContext,
  variant: 'grid' | 'radial' | 'minimal' = 'radial',
  accentOverride?: string
): void {
  drawStudioBackground(sctx, variant);
  const { ctx, width, height, palette, globalTime } = sctx;
  const light = isLightPalette(palette);
  const ac = accentOverride || palette.accent;

  // Secondary ambient depth glow
  ctx.save();
  const gx = width * (0.52 + Math.cos(globalTime * 0.34) * 0.12);
  const gy = height * (0.48 + Math.sin(globalTime * 0.28) * 0.08);
  const r = safeArcRadius(Math.max(width, height) * 0.52);
  const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
  g.addColorStop(0, hexToRgba(ac, light ? 0.09 : 0.13));
  g.addColorStop(0.55, hexToRgba(ac, light ? 0.025 : 0.04));
  g.addColorStop(1, hexToRgba(ac, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);

  // Subtle floating data motes
  const count = 14;
  for (let i = 0; i < count; i++) {
    const seed = i * 91.7;
    const px = ((Math.sin(seed * 1.13) * 0.5 + 0.5) * width + Math.sin(globalTime * 0.22 + i) * 28 + width) % width;
    const py =
      ((Math.cos(seed * 0.77) * 0.5 + 0.5) * height - globalTime * (8 + (i % 4) * 3) + height * 4) % height;
    const rad = safeArcRadius(1.5 + (i % 3) * 1.2);
    const pulse = 0.2 + 0.8 * (0.5 + 0.5 * Math.sin(globalTime * 1.4 + i * 1.7));
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(i % 2 === 0 ? ac : palette.text, (light ? 0.08 : 0.14) * pulse);
    ctx.fill();
  }
  ctx.restore();
}

function drawUnitPill(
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
  const textW = Math.min(Math.max(20, maxWidth - (dot ? 46 : 28)), ctx.measureText(label).width);
  const w = Math.max(h * 1.2, Math.min(maxWidth, textW + (dot ? 46 : 32)));
  const align = options.align ?? 'center';
  const x = align === 'left' ? cx : align === 'right' ? cx - w : cx - w / 2;
  const y = cy - h / 2;

  drawSafeRoundRect(ctx, x, y, w, h, h / 2);
  if (options.filled) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.fillStyle = hexToRgba(color, light ? 0.13 : 0.16);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(color, light ? 0.42 : 0.48);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  const textColor = options.filled ? getContrastText(color) : mixHex(color, palette.text, light ? 0.25 : 0.18);
  let tx = x + w / 2;
  if (dot) {
    const dx = x + 16;
    ctx.beginPath();
    ctx.arc(dx, cy, safeArcRadius(Math.max(3.5, fz * 0.26)), 0, Math.PI * 2);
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

function drawStatHeader(
  sctx: SceneRenderContext,
  anim: StatAnimState,
  title: string,
  subtitle: string,
  x: number,
  y: number,
  maxWidth: number,
  align: CanvasTextAlign = 'center',
  options: {
    titleMaxSize?: number;
    titleMinSize?: number;
    subtitleMaxSize?: number;
    subtitleMinSize?: number;
    showAccentBar?: boolean;
    titleColor?: string;
    gap?: number;
  } = {}
): number {
  const { ctx, palette, localTime, isPortrait } = sctx;
  const titleP = easeOutQuint(progress(localTime, 0.04, 0.55));
  const subP = easeOutQuint(progress(localTime, 0.18, 0.55));
  const gap = options.gap ?? (isPortrait ? 12 : 14);
  let curY = y;

  if (options.showAccentBar) {
    const barW = (isPortrait ? 52 : 64) * titleP;
    const barX = align === 'center' ? x - barW / 2 : align === 'right' ? x - barW : x;
    ctx.save();
    ctx.globalAlpha = anim.masterAlpha * titleP;
    ctx.fillStyle = palette.accent;
    drawSafeRoundRect(ctx, barX, curY, Math.max(0, barW), 5, 3);
    ctx.fill();
    ctx.restore();
    curY += 18;
  }

  if (title.trim()) {
    const layout = fitTextLayout(
      ctx,
      title,
      maxWidth,
      options.titleMaxSize ?? (isPortrait ? 48 : 44),
      options.titleMinSize ?? 22,
      { weight: 800, family: FONT_DISPLAY, maxLines: 2, lineHeightRatio: 1.12 }
    );
    ctx.save();
    ctx.globalAlpha = anim.masterAlpha * titleP;
    ctx.fillStyle = options.titleColor || palette.text;
    const shift = (1 - titleP) * 18;
    const endY = drawFittedLines(ctx, layout, x, curY + shift, align, 'top');
    ctx.restore();
    curY = endY + layout.lineHeight + gap * 0.4;
  }

  if (subtitle.trim()) {
    const subLayout = fitTextLayout(
      ctx,
      subtitle,
      maxWidth,
      options.subtitleMaxSize ?? (isPortrait ? 25 : 22),
      options.subtitleMinSize ?? 14,
      { weight: 500, family: FONT_BODY, maxLines: 2, lineHeightRatio: 1.24 }
    );
    ctx.save();
    ctx.globalAlpha = anim.masterAlpha * subP * 0.82;
    ctx.fillStyle = palette.muted;
    const shift = (1 - subP) * 14;
    const endY = drawFittedLines(ctx, subLayout, x, curY + shift, align, 'top');
    ctx.restore();
    curY = endY + subLayout.lineHeight * 0.65;
  }

  return curY;
}

function drawVectorCrown(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
  accentColor: string
): void {
  const hw = size * 0.56;
  const hh = size * 0.4;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(-hw, hh);
  ctx.lineTo(-hw * 1.08, -hh * 0.55);
  ctx.lineTo(-hw * 0.44, hh * 0.1);
  ctx.lineTo(0, -hh * 1.05);
  ctx.lineTo(hw * 0.44, hh * 0.1);
  ctx.lineTo(hw * 1.08, -hh * 0.55);
  ctx.lineTo(hw, hh);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(1.4, size * 0.06);
  ctx.strokeStyle = hexToRgba('#FFFFFF', 0.42);
  ctx.stroke();

  // Crown band
  ctx.fillStyle = hexToRgba(accentColor, 0.9);
  drawSafeRoundRect(ctx, -hw * 0.88, hh * 0.55, hw * 1.76, Math.max(3, size * 0.14), 2);
  ctx.fill();

  // Tip jewels
  const jewels: [number, number][] = [
    [-hw * 1.08, -hh * 0.58],
    [0, -hh * 1.08],
    [hw * 1.08, -hh * 0.58],
  ];
  for (const [jx, jy] of jewels) {
    ctx.beginPath();
    ctx.arc(jx, jy, safeArcRadius(size * 0.09), 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
  }
  ctx.restore();
}

function drawSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  rotation = 0,
  alpha = 1
): void {
  if (size <= 0.5 || alpha <= 0.01) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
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

function drawCornerTicks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
  lineWidth = 2.4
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

/* ============================================================================
 *  DISPATCHER — All 40 Stat Templates (1–20 Classic/Gaming, 21–30 Pro, 31–40 Studio)
 * ========================================================================== */

function hasAnyStatText(scene: StatScene): boolean {
  if (
    (scene.title || '').trim() ||
    (scene.subtitle || '').trim() ||
    (scene.unitLabel || '').trim() ||
    (scene.prefix || '').trim() ||
    (scene.suffix || '').trim()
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

export function renderStatTemplate(scene: StatScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(40, scene.templateId || 1));
  if (!hasAnyStatText(scene)) {
    const msg = `Stat sahnesi (#${id}, id=${scene.id}) görünür metin içermiyor.`;
    if (!Array.isArray(scene.warnings)) {
      scene.warnings = [msg];
    } else if (!scene.warnings.includes(msg)) {
      scene.warnings.push(msg);
    }
    warnEmptyStatText(`stat:${scene.id}:${id}:all-empty`, msg);
  }
  if (id >= 31) {
    renderStatStudioTemplate(id, scene, sctx);
    return;
  }
  if (id >= 21) {
    renderStatProTemplate(id, scene, sctx);
    return;
  }
  switch (id) {
    case 1:
      statRollingCounter(scene, sctx);
      break;
    case 2:
      statRadialRing(scene, sctx);
      break;
    case 3:
      statColumnChart(scene, sctx);
      break;
    case 4:
      statHorizontalBarRace(scene, sctx);
      break;
    case 5:
      statBeforeAfter(scene, sctx);
      break;
    case 6:
      statRecordBadge(scene, sctx);
      break;
    case 7:
      statCountdownDial(scene, sctx);
      break;
    case 8:
      statTripleKpi(scene, sctx);
      break;
    case 9:
      statMilestoneLine(scene, sctx);
      break;
    case 10:
      statUpwardArrowChart(scene, sctx);
      break;
    case 11:
      statFpsSpeedometer(scene, sctx);
      break;
    case 12:
      statHighScoreBurst(scene, sctx);
      break;
    case 13:
      statStopwatchCounter(scene, sctx);
      break;
    case 14:
      statOutOfTenScore(scene, sctx);
      break;
    case 15:
      statTwoPlayerRace(scene, sctx);
      break;
    case 16:
      statXpLevelBar(scene, sctx);
      break;
    case 17:
      statGoalCompletionPct(scene, sctx);
      break;
    case 18:
      statLiveViewsTicker(scene, sctx);
      break;
    case 19:
      statWinLossDonut(scene, sctx);
      break;
    case 20:
      statFreeSavingsBadge(scene, sctx);
      break;
    default:
      statRollingCounter(scene, sctx);
      break;
  }
}

/* ============================================================================
 *  1. DÖNEN SAYAÇ — Mechanical Split-Flap / Odometer Reel Housing
 * ========================================================================== */
function statRollingCounter(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  drawStatAtmosphere(sctx, 'grid');

  const padX = isPortrait ? width * 0.07 : width * 0.08;
  const availH = anim.safeBottom - (isPortrait ? height * 0.09 : height * 0.1);
  const centerY = (isPortrait ? height * 0.09 : height * 0.1) + availH * 0.5;
  const cx = width * 0.5;

  const formattedFinal = fmtStat(scene, scene.value);
  const chars = formattedFinal.split('');
  const charCount = Math.max(1, chars.length);

  // Determine slot widths (narrower for separators/punctuation)
  const isDigitChar = (ch: string) => ch >= '0' && ch <= '9';
  const maxReelW = width - padX * 2 - (isPortrait ? 48 : 88);
  const unitsSum = chars.reduce((acc, ch) => acc + (isDigitChar(ch) ? 1 : ch === '.' || ch === ',' || ch === ' ' ? 0.36 : 0.62), 0);
  const gap = Math.max(6, Math.min(12, Math.floor((isPortrait ? 10 : 12) * (6 / Math.max(4, charCount)))));
  const totalGaps = Math.max(0, charCount - 1) * gap;
  const baseUnitW = Math.min(isPortrait ? 102 : 122, Math.max(38, (maxReelW - totalGaps) / Math.max(1, unitsSum)));
  const slotWidths = chars.map((ch) =>
    isDigitChar(ch) ? baseUnitW : ch === '.' || ch === ',' || ch === ' ' ? baseUnitW * 0.36 : baseUnitW * 0.62
  );
  const reelsTotalW = slotWidths.reduce((a, b) => a + b, 0) + totalGaps;
  const reelH = Math.min(isPortrait ? 176 : 210, Math.max(108, baseUnitW * 1.62));
  const housingPadX = isPortrait ? 24 : 38;
  const housingPadY = isPortrait ? 24 : 32;
  const housingW = Math.min(width - padX * 2, reelsTotalW + housingPadX * 2);
  const housingH = reelH + housingPadY * 2;
  const housingX = cx - housingW / 2;
  const housingY = centerY - housingH / 2 + (isPortrait ? 0 : 8);

  const settle = easeOutBack(progress(localTime, 0, 0.72), 1.15);
  const breath = 1 + Math.sin(anim.holdT * 2.1) * 0.008;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(cx, housingY + housingH / 2 + anim.exitLift);
  ctx.scale(settle * anim.exitScale * breath, settle * anim.exitScale * breath);
  ctx.translate(-cx, -(housingY + housingH / 2));

  // Header above housing
  if (scene.unitLabel) {
    drawUnitPill(ctx, scene.unitLabel, cx, housingY - (isPortrait ? 52 : 50), housingW, palette.accent, palette, {
      dot: true,
      fontSize: isPortrait ? 17 : 16,
      alpha: easeOutQuint(progress(localTime, 0.1, 0.45)),
    });
  }

  // Housing surface
  drawStatSurface(ctx, housingX, housingY, housingW, housingH, 28, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.07,
    borderColor: palette.accent,
    borderAlpha: 0.34,
    borderWidth: 2,
    elevation: 1.35,
  });

  // Animated border beam on lock-in
  drawBorderBeam(ctx, housingX, housingY, housingW, housingH, 28, anim.holdT * 0.14, palette.accent, 2.4);
  drawCornerTicks(ctx, housingX - 10, housingY - 10, housingW + 20, housingH + 20, 22, hexToRgba(palette.accent, 0.65), 2.5);

  // Render odometer reel slots
  const digitFontSize = Math.round(reelH * 0.62);
  let curX = cx - reelsTotalW / 2;
  const reelY = housingY + housingPadY;
  let digitIndex = 0;
  const totalDigits = chars.filter(isDigitChar).length;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const sw = slotWidths[i];
    const isDigit = isDigitChar(ch);

    if (isDigit) {
      const targetDigit = parseInt(ch, 10);
      // Stagger right-to-left or left-to-right; left-to-right lands cleanly like a slot counter
      const delay = 0.08 + digitIndex * 0.095;
      const spinDur = Math.max(0.75, 1.35 - (totalDigits - 1 - digitIndex) * 0.04);
      const p = easeOutQuint(progress(localTime, delay, spinDur));
      const turns = 2 + (digitIndex % 3);
      const virtualPos = (turns * 10 + targetDigit) * p;
      const baseDigit = Math.floor(virtualPos);
      const frac = virtualPos - baseDigit;
      digitIndex++;

      // Recessed slot cavity
      const slotGrad = ctx.createLinearGradient(curX, reelY, curX, reelY + reelH);
      slotGrad.addColorStop(0, anim.isLight ? mixHex(palette.background, '#0F172A', 0.1) : '#05080F');
      slotGrad.addColorStop(0.5, anim.isLight ? '#FFFFFF' : mixHex(palette.card, '#1E293B', 0.4));
      slotGrad.addColorStop(1, anim.isLight ? mixHex(palette.background, '#0F172A', 0.12) : '#05080F');

      ctx.save();
      drawSafeRoundRect(ctx, curX, reelY, sw, reelH, Math.min(18, sw * 0.2));
      ctx.fillStyle = slotGrad;
      ctx.fill();
      ctx.strokeStyle = hexToRgba(p >= 0.99 ? palette.accent : palette.text, p >= 0.99 ? 0.42 : 0.14);
      ctx.lineWidth = p >= 0.99 ? 1.8 : 1.2;
      ctx.stroke();
      ctx.clip();

      // Scrolling digit glyphs
      ctx.font = `900 ${digitFontSize}px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = p >= 0.985 ? palette.text : mixHex(palette.text, palette.accent, 0.35);

      const d0 = ((baseDigit % 10) + 10) % 10;
      const d1 = (d0 + 1) % 10;
      const dy0 = reelY + reelH * 0.5 - frac * reelH;
      const dy1 = dy0 + reelH;
      ctx.fillText(String(d0), curX + sw / 2, dy0);
      if (frac > 0.01) ctx.fillText(String(d1), curX + sw / 2, dy1);

      // Split-flap mechanical center hinge line
      ctx.strokeStyle = hexToRgba(anim.isLight ? '#0F172A' : '#000000', anim.isLight ? 0.14 : 0.5);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(curX, reelY + reelH / 2);
      ctx.lineTo(curX + sw, reelY + reelH / 2);
      ctx.stroke();

      // Top/bottom cylinder shadows
      const topShade = ctx.createLinearGradient(curX, reelY, curX, reelY + reelH * 0.28);
      topShade.addColorStop(0, hexToRgba('#000000', anim.isLight ? 0.14 : 0.55));
      topShade.addColorStop(1, hexToRgba('#000000', 0));
      ctx.fillStyle = topShade;
      ctx.fillRect(curX, reelY, sw, reelH * 0.28);

      const botShade = ctx.createLinearGradient(curX, reelY + reelH * 0.72, curX, reelY + reelH);
      botShade.addColorStop(0, hexToRgba('#000000', 0));
      botShade.addColorStop(1, hexToRgba('#000000', anim.isLight ? 0.14 : 0.55));
      ctx.fillStyle = botShade;
      ctx.fillRect(curX, reelY + reelH * 0.72, sw, reelH * 0.28);
      ctx.restore();
    } else {
      // Static crisp separator / prefix / suffix glyph
      ctx.save();
      ctx.font = `900 ${Math.round(digitFontSize * (ch === '.' || ch === ',' ? 0.92 : 0.76))}px ${FONT_DISPLAY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = ch === '.' || ch === ',' ? 'bottom' : 'middle';
      ctx.fillStyle = ch === '.' || ch === ',' ? palette.muted : palette.accent;
      ctx.fillText(ch, curX + sw / 2, ch === '.' || ch === ',' ? reelY + reelH * 0.84 : reelY + reelH * 0.52);
      ctx.restore();
    }

    curX += sw + gap;
  }

  // Sweeping specular glass sheen across the whole housing
  const sheenP = ((anim.holdT * 0.34) % 1.8) - 0.2;
  drawDiagonalSheen(ctx, housingX, housingY, housingW, housingH, 28, sheenP, '#FFFFFF', anim.isLight ? 0.34 : 0.16);

  // Side calibration accent bars
  ctx.fillStyle = palette.accent;
  drawSafeRoundRect(ctx, housingX + 10, housingY + housingH * 0.32, 4, housingH * 0.36, 2);
  ctx.fill();
  drawSafeRoundRect(ctx, housingX + housingW - 14, housingY + housingH * 0.32, 4, housingH * 0.36, 2);
  ctx.fill();

  // Caption below housing
  const capY = housingY + housingH + (isPortrait ? 42 : 34);
  if (scene.showBar) {
    const bw = Math.min(housingW * 0.72, 420);
    const bp = clamp(scene.barProgress / 100) * anim.countP;
    ctx.save();
    drawSafeRoundRect(ctx, cx - bw / 2, capY - 6, bw, 8, 4);
    ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.12);
    ctx.fill();
    drawSafeRoundRect(ctx, cx - bw / 2, capY - 6, Math.max(0, bw * bp), 8, 4);
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.restore();
  }

  drawStatHeader(
    sctx,
    anim,
    scene.title,
    scene.subtitle,
    cx,
    capY + (scene.showBar ? 26 : 0),
    width - padX * 2,
    'center',
    { titleMaxSize: isPortrait ? 46 : 42, subtitleMaxSize: isPortrait ? 24 : 21 }
  );

  ctx.restore();
}

/* ============================================================================
 *  2. YÜZDE HALKASI — Dual-Ring Precision Radial Dial
 * ========================================================================== */
function statRadialRing(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  drawStatAtmosphere(sctx, 'radial');

  const padX = isPortrait ? width * 0.08 : width * 0.08;
  const usableH = anim.safeBottom - height * 0.08;
  const ringR = safeArcRadius(isPortrait ? Math.min(width * 0.32, usableH * 0.24) : Math.min(height * 0.31, width * 0.2));
  const ringCx = isPortrait ? width * 0.5 : width * 0.31;
  const ringCy = isPortrait ? height * 0.08 + usableH * 0.34 : height * 0.08 + usableH * 0.48;
  const pct = clamp(scene.barProgress / 100) * anim.countP;
  const startA = -Math.PI / 2;
  const endA = startA + Math.PI * 2 * pct;
  const ringThick = Math.max(18, ringR * 0.145);

  const scaleIn = easeOutBack(progress(localTime, 0, 0.7), 1.15);
  const pulse = 1 + Math.sin(anim.holdT * 2.2) * 0.012;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  // Outer rotating calibration dial
  ctx.save();
  ctx.translate(ringCx, ringCy);
  ctx.scale(scaleIn * anim.exitScale * pulse, scaleIn * anim.exitScale * pulse);

  const outerR = safeArcRadius(ringR + ringThick * 0.92);
  ctx.save();
  ctx.rotate(anim.holdT * 0.12);
  const tickCount = 40;
  for (let i = 0; i < tickCount; i++) {
    const a = (i / tickCount) * Math.PI * 2;
    const major = i % 5 === 0;
    const r0 = outerR;
    const r1 = outerR + (major ? 14 : 7);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.strokeStyle = hexToRgba(major ? palette.accent : palette.text, major ? 0.55 : 0.18);
    ctx.lineWidth = major ? 2.5 : 1.5;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ctx.restore();

  // Ambient inner glass disc
  const innerDiscR = safeArcRadius(ringR - ringThick * 0.72);
  ctx.save();
  ctx.shadowColor = hexToRgba('#000000', anim.isLight ? 0.12 : 0.45);
  ctx.shadowBlur = 32;
  ctx.beginPath();
  ctx.arc(0, 0, innerDiscR, 0, Math.PI * 2);
  const discGrad = ctx.createRadialGradient(-innerDiscR * 0.25, -innerDiscR * 0.3, 0, 0, 0, innerDiscR);
  discGrad.addColorStop(0, mixHex(palette.card, '#FFFFFF', anim.isLight ? 0.4 : 0.08));
  discGrad.addColorStop(1, mixHex(palette.card, palette.background, anim.isLight ? 0.14 : 0.35));
  ctx.fillStyle = discGrad;
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.text, anim.isLight ? 0.08 : 0.12);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // Base track arc
  ctx.beginPath();
  ctx.arc(0, 0, ringR, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.1);
  ctx.lineWidth = ringThick;
  ctx.stroke();

  // Active sweeping gradient progress arc
  if (pct > 0.002) {
    const arcGrad = ctx.createLinearGradient(-ringR, -ringR, ringR, ringR);
    arcGrad.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.25));
    arcGrad.addColorStop(0.55, palette.accent);
    arcGrad.addColorStop(1, mixHex(palette.accent, anim.isLight ? '#0F172A' : '#38BDF8', 0.3));
    ctx.save();
    ctx.shadowColor = hexToRgba(palette.accent, 0.55);
    ctx.shadowBlur = 20;
    ctx.beginPath();
    ctx.arc(0, 0, ringR, startA, endA);
    ctx.strokeStyle = arcGrad;
    ctx.lineWidth = ringThick;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    // Glowing leading orb tip
    const tipX = Math.cos(endA) * ringR;
    const tipY = Math.sin(endA) * ringR;
    ctx.beginPath();
    ctx.arc(tipX, tipY, safeArcRadius(ringThick * 0.58), 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = palette.accent;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // Centered value readout
  const valStr = fmtStat(scene, scene.value * anim.countP);
  const valLayout = fitTextLayout(ctx, valStr, innerDiscR * 1.68, ringR * 0.54, 28, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, valLayout, 0, scene.unitLabel ? -14 : 0, 'center', 'middle');

  if (scene.unitLabel) {
    drawUnitPill(ctx, scene.unitLabel, 0, innerDiscR * 0.44, innerDiscR * 1.48, palette.accent, palette, {
      fontSize: Math.max(13, Math.round(ringR * 0.085)),
      dot: true,
    });
  }

  ctx.restore();

  // Editorial caption & metric breakdown
  if (isPortrait) {
    const infoY = ringCy + outerR + 58;
    drawStatHeader(sctx, anim, scene.title, scene.subtitle, width * 0.5, infoY, width - padX * 2, 'center', {
      showAccentBar: true,
      titleMaxSize: 52,
      subtitleMaxSize: 26,
    });
  } else {
    const rightX = width * 0.54;
    const rightW = width - padX - rightX;
    const blockY = ringCy - 120;
    const afterText = drawStatHeader(sctx, anim, scene.title, scene.subtitle, rightX, blockY, rightW, 'left', {
      showAccentBar: true,
      titleMaxSize: 58,
      subtitleMaxSize: 25,
    });

    // Supporting progress chip cards
    const chipY = Math.min(anim.safeBottom - 110, afterText + 36);
    const chipW = (rightW - 18) / 2;
    const chipH = 92;
    const isEn = sctx.outputLanguage === 'en';
    const items = isEn
      ? [
          { label: 'COMPLETION', val: `${formatTurkishNumber(Math.round(scene.barProgress * anim.countP), 0)}%`, col: palette.accent },
          { label: 'TARGET STATUS', val: scene.barProgress >= 100 ? 'DONE' : 'IN PROGRESS', col: getSemanticColors(palette).emerald },
        ]
      : [
          { label: 'TAMAMLAMA', val: `%${formatTurkishNumber(Math.round(scene.barProgress * anim.countP), 0)}`, col: palette.accent },
          { label: 'HEDEF DURUMU', val: scene.barProgress >= 100 ? 'TAMAM' : 'DEVAM EDİYOR', col: getSemanticColors(palette).emerald },
        ];
    items.forEach((it, idx) => {
      const ix = rightX + idx * (chipW + 18);
      const cp = easeOutQuint(progress(localTime, 0.28 + idx * 0.1, 0.5));
      ctx.save();
      ctx.globalAlpha *= cp;
      drawStatSurface(ctx, ix, chipY + (1 - cp) * 18, chipW, chipH, 18, palette, {
        tintColor: it.col,
        tintAlpha: 0.06,
        borderColor: it.col,
        borderAlpha: 0.26,
      });
      ctx.fillStyle = palette.muted;
      ctx.font = `700 13px ${FONT_DISPLAY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(it.label, ix + 20, chipY + (1 - cp) * 18 + 18);
      ctx.fillStyle = palette.text;
      ctx.font = `800 24px ${FONT_MONO}`;
      ctx.fillText(it.val, ix + 20, chipY + (1 - cp) * 18 + 44, chipW - 36);
      ctx.restore();
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  3. SÜTUN GRAFİK — Ascending Gradient Columns & Peak Crown Highlight
 * ========================================================================== */
function statColumnChart(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  drawStatAtmosphere(sctx, 'grid');

  const padX = isPortrait ? width * 0.075 : width * 0.075;
  const topY = isPortrait ? height * 0.08 : height * 0.09;
  const contentW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  // Hero stat header
  const heroVal = fmtStat(scene, scene.value * anim.countP);
  if (isPortrait) {
    drawStatHeader(sctx, anim, scene.title, scene.subtitle, width * 0.5, topY, contentW, 'center', {
      titleMaxSize: 48,
      subtitleMaxSize: 24,
    });
    const valY = topY + 150;
    const vl = fitTextLayout(ctx, heroVal, contentW, 108, 46, { weight: 900, family: FONT_MONO, maxLines: 1 });
    ctx.fillStyle = palette.accent;
    drawFittedLines(ctx, vl, width * 0.5, valY, 'center', 'middle');
    if (scene.unitLabel) {
      drawUnitPill(ctx, scene.unitLabel, width * 0.5, valY + 72, contentW * 0.7, palette.accent, palette, { dot: true });
    }
  } else {
    drawStatHeader(sctx, anim, scene.title, scene.subtitle, padX, topY + 6, contentW * 0.58, 'left', {
      showAccentBar: true,
      titleMaxSize: 50,
      subtitleMaxSize: 23,
    });
    const vl = fitTextLayout(ctx, heroVal, contentW * 0.38, 100, 44, { weight: 900, family: FONT_MONO, maxLines: 1 });
    ctx.fillStyle = palette.accent;
    drawFittedLines(ctx, vl, width - padX, topY + 52, 'right', 'middle');
    if (scene.unitLabel) {
      drawUnitPill(ctx, scene.unitLabel, width - padX, topY + 122, contentW * 0.35, palette.accent, palette, {
        align: 'right',
        dot: true,
      });
    }
  }

  // Chart deck surface
  const chartX = padX;
  const chartY = isPortrait ? topY + 286 : topY + 178;
  const chartW = contentW;
  const chartH = Math.max(220, anim.safeBottom - chartY - 40);
  drawStatSurface(ctx, chartX, chartY, chartW, chartH, 26, palette, { elevation: 1.1 });

  const innerPadX = isPortrait ? 36 : 56;
  const innerTop = 76;
  const innerBot = 58;
  const plotX = chartX + innerPadX;
  const plotY = chartY + innerTop;
  const plotW = chartW - innerPadX * 2;
  const plotH = Math.max(90, chartH - innerTop - innerBot);

  // Horizontal dashed gridlines
  ctx.save();
  ctx.setLineDash([7, 8]);
  ctx.lineWidth = 1.2;
  for (let i = 0; i <= 4; i++) {
    const gy = plotY + (plotH * i) / 4;
    ctx.strokeStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.11);
    ctx.beginPath();
    ctx.moveTo(plotX, gy);
    ctx.lineTo(plotX + plotW, gy);
    ctx.stroke();

    ctx.font = `600 13px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(palette.muted, 0.72);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`%${100 - i * 25}`, plotX - 10, gy);
  }
  ctx.setLineDash([]);
  ctx.restore();

  const isEn = sctx.outputLanguage === 'en';
  // 7 ascending columns with final peak column
  const heights = [0.24, 0.34, 0.31, 0.52, 0.48, 0.71, clamp(scene.barProgress / 100, 0.18, 1)];
  const peakWord = isEn ? 'PEAK' : 'ZİRVE';
  const labels = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', peakWord];
  const colCount = heights.length;
  const colGap = isPortrait ? 14 : 26;
  const colW = Math.max(18, (plotW - colGap * (colCount - 1)) / colCount);

  for (let i = 0; i < colCount; i++) {
    const isPeak = i === colCount - 1;
    const p = easeOutBack(progress(localTime, 0.12 + i * 0.08, 0.65), isPeak ? 1.22 : 1.08);
    const idleWave = 1 + Math.sin(anim.holdT * 2.2 + i * 0.9) * (isPeak ? 0.018 : 0.012);
    const bh = Math.max(8, plotH * heights[i] * clamp(p, 0, 1.08) * idleWave);
    const bx = plotX + i * (colW + colGap);
    const by = plotY + plotH - bh;

    ctx.save();
    if (isPeak) {
      ctx.shadowColor = hexToRgba(palette.accent, 0.5);
      ctx.shadowBlur = 22;
    }
    const grad = ctx.createLinearGradient(bx, by, bx, plotY + plotH);
    if (isPeak) {
      grad.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.25));
      grad.addColorStop(0.5, palette.accent);
      grad.addColorStop(1, mixHex(palette.accent, palette.background, 0.35));
    } else {
      grad.addColorStop(0, hexToRgba(palette.accent, anim.isLight ? 0.42 : 0.36));
      grad.addColorStop(1, hexToRgba(palette.accent, anim.isLight ? 0.12 : 0.08));
    }
    drawSafeRoundRect(ctx, bx, by, colW, bh, Math.min(14, colW * 0.24));
    ctx.fillStyle = grad;
    ctx.fill();

    // Glowing cap line
    ctx.fillStyle = isPeak ? '#FFFFFF' : hexToRgba(palette.accent, 0.72);
    drawSafeRoundRect(ctx, bx + colW * 0.16, by + 6, colW * 0.68, 4, 2);
    ctx.fill();
    ctx.restore();

    if (isPeak) {
      const sheenP = ((anim.holdT * 0.48) % 1.6) - 0.1;
      drawDiagonalSheen(ctx, bx, by, colW, bh, Math.min(14, colW * 0.24), sheenP, '#FFFFFF', 0.34);
      const bob = Math.sin(anim.holdT * 2.8) * 5;
      drawUnitPill(ctx, peakWord, bx + colW / 2, Math.max(chartY + 26, by - 28 + bob), colW + 64, palette.accent, palette, {
        filled: true,
        fontSize: isPortrait ? 13 : 14,
        height: 30,
      });
    }

    // X-axis label
    ctx.font = `${isPeak ? 800 : 600} ${isPortrait ? 14 : 15}px ${FONT_DISPLAY}`;
    ctx.fillStyle = isPeak ? palette.accent : palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(labels[i], bx + colW / 2, plotY + plotH + 16);
  }

  ctx.restore();
}

/* ============================================================================
 *  4. YATAY BAR YARIŞI — Calibrated Horizontal Comparison Bars
 * ========================================================================== */
function statHorizontalBarRace(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'grid');

  const padX = isPortrait ? width * 0.075 : width * 0.08;
  const contentW = width - padX * 2;
  const topY = isPortrait ? height * 0.09 : height * 0.11;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const afterHeader = drawStatHeader(
    sctx,
    anim,
    scene.title,
    scene.subtitle,
    isPortrait ? width * 0.5 : padX,
    topY,
    contentW,
    isPortrait ? 'center' : 'left',
    { showAccentBar: true, titleMaxSize: isPortrait ? 48 : 50, subtitleMaxSize: isPortrait ? 24 : 23 }
  );

  const isEn = sctx.outputLanguage === 'en';
  const rows = [
    { rank: '01', label: scene.unitLabel || (isEn ? 'THIS RESULT' : 'BU SONUÇ'), val: scene.value, frac: clamp(scene.barProgress / 100, 0.25, 1), color: palette.accent, lead: true },
    { rank: '02', label: isEn ? 'TARGET' : 'HEDEF', val: scene.value * 0.82, frac: clamp((scene.barProgress / 100) * 0.82, 0.2, 0.9), color: sem.emerald, lead: false },
    { rank: '03', label: isEn ? 'AVERAGE' : 'ORTALAMA', val: scene.value * 0.58, frac: clamp((scene.barProgress / 100) * 0.58, 0.15, 0.72), color: sem.cyan, lead: false },
    { rank: '04', label: isEn ? 'BASELINE' : 'BAŞLANGIÇ', val: scene.value * 0.28, frac: clamp((scene.barProgress / 100) * 0.28, 0.08, 0.45), color: sem.silver, lead: false },
  ];

  const cardX = padX;
  const cardY = afterHeader + (isPortrait ? 38 : 34);
  const cardH = Math.max(280, Math.min(anim.safeBottom - cardY - 30, isPortrait ? 640 : 490));
  drawStatSurface(ctx, cardX, cardY, contentW, cardH, 26, palette, { elevation: 1.2 });

  const innerPadX = isPortrait ? 28 : 44;
  const innerPadY = isPortrait ? 34 : 36;
  const rowGap = isPortrait ? 24 : 22;
  const rowH = (cardH - innerPadY * 2 - rowGap * (rows.length - 1)) / rows.length;

  rows.forEach((row, idx) => {
    const rp = easeOutQuint(progress(localTime, 0.14 + idx * 0.11, 0.95));
    const ry = cardY + innerPadY + idx * (rowH + rowGap);
    const barTop = ry + (isPortrait ? 36 : 32);
    const barH = Math.max(24, rowH - (isPortrait ? 40 : 36));
    const rx = cardX + innerPadX;
    const rw = contentW - innerPadX * 2;
    const curVal = row.val * rp;
    const fillW = Math.max(12, rw * row.frac * rp * (1 + Math.sin(anim.holdT * 2 + idx) * 0.008));

    ctx.save();
    ctx.globalAlpha *= clamp(rp * 1.4);

    // Rank badge + label
    drawSafeRoundRect(ctx, rx, ry, 40, 26, 8);
    ctx.fillStyle = row.lead ? row.color : hexToRgba(row.color, 0.18);
    ctx.fill();
    ctx.font = `800 13px ${FONT_MONO}`;
    ctx.fillStyle = row.lead ? getContrastText(row.color) : row.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(row.rank, rx + 20, ry + 13.5);

    ctx.font = `${row.lead ? 800 : 700} ${isPortrait ? 18 : 19}px ${FONT_DISPLAY}`;
    ctx.fillStyle = row.lead ? palette.text : palette.muted;
    ctx.textAlign = 'left';
    ctx.fillText(safeUpperTr(row.label), rx + 52, ry + 13.5, rw * 0.56);

    // Right value readout
    ctx.font = `900 ${isPortrait ? 24 : 26}px ${FONT_MONO}`;
    ctx.fillStyle = row.lead ? row.color : palette.text;
    ctx.textAlign = 'right';
    ctx.fillText(fmtStat(scene, curVal), rx + rw, ry + 13.5);

    // Track groove
    drawSafeRoundRect(ctx, rx, barTop, rw, barH, barH / 2);
    ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.09 : 0.1);
    ctx.fill();

    // Glossy filled bar
    const g = ctx.createLinearGradient(rx, barTop, rx + fillW, barTop);
    g.addColorStop(0, mixHex(row.color, '#000000', 0.14));
    g.addColorStop(0.75, row.color);
    g.addColorStop(1, mixHex(row.color, '#FFFFFF', 0.28));
    drawSafeRoundRect(ctx, rx, barTop, fillW, barH, barH / 2);
    ctx.fillStyle = g;
    ctx.fill();

    // Leading glow orb
    if (fillW > barH * 0.7) {
      ctx.beginPath();
      ctx.arc(rx + fillW - barH * 0.45, barTop + barH / 2, safeArcRadius(barH * 0.24), 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = row.color;
      ctx.shadowBlur = 12;
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    if (row.lead) {
      const sp = ((anim.holdT * 0.42) % 1.6) - 0.1;
      drawDiagonalSheen(ctx, rx, barTop, fillW, barH, barH / 2, sp, '#FFFFFF', 0.36);
    }

    ctx.restore();
  });

  ctx.restore();
}

/* ============================================================================
 *  5. ÖNCE / SONRA — Dramatic Transformation Comparison Cards
 * ========================================================================== */
function statBeforeAfter(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'radial', sem.emerald);

  const padX = isPortrait ? width * 0.075 : width * 0.075;
  const contentW = width - padX * 2;
  const topY = isPortrait ? height * 0.085 : height * 0.11;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const afterHeader = drawStatHeader(sctx, anim, scene.title, scene.subtitle, width * 0.5, topY, contentW, 'center', {
    showAccentBar: true,
    titleMaxSize: isPortrait ? 48 : 50,
    subtitleMaxSize: isPortrait ? 24 : 22,
  });

  const isEn = sctx.outputLanguage === 'en';
  const beforeVal = scene.value === 0 ? 100 : Math.max(0, scene.value * 0.28);
  const pctGain = beforeVal > 0 ? Math.round(((scene.value - beforeVal) / beforeVal) * 100) : 0;
  const gainText = isEn
    ? pctGain >= 0
      ? `+${formatTurkishNumber(pctGain, 0)}% GAIN`
      : `${formatTurkishNumber(pctGain, 0)}% DROP`
    : pctGain >= 0
      ? `+%${formatTurkishNumber(pctGain, 0)} ARTIŞ`
      : `%${formatTurkishNumber(pctGain, 0)} DÜŞÜŞ`;

  const availTop = afterHeader + (isPortrait ? 42 : 48);
  const availH = Math.max(260, anim.safeBottom - availTop - 40);
  const leftP = easeOutQuint(progress(localTime, 0.08, 0.6));
  const rightP = easeOutBack(progress(localTime, 0.28, 0.72), 1.16);
  const arrowP = easeOutBack(progress(localTime, 0.22, 0.58), 1.3);

  const gap = isPortrait ? 72 : 84;
  const cardW = isPortrait ? contentW : (contentW - gap) / 2;
  const cardH = isPortrait ? Math.min(340, (availH - gap) / 2) : Math.min(380, availH * 0.86);
  const beforeX = isPortrait ? padX : padX;
  const beforeY = isPortrait ? availTop + (availH - (cardH * 2 + gap)) / 2 : availTop + (availH - cardH) / 2;
  const afterX = isPortrait ? padX : padX + cardW + gap;
  const afterY = isPortrait ? beforeY + cardH + gap : beforeY;

  // ÖNCE card (cool muted slate)
  ctx.save();
  ctx.globalAlpha *= leftP;
  ctx.translate(isPortrait ? 0 : -(1 - leftP) * 44, isPortrait ? -(1 - leftP) * 32 : 0);
  drawStatSurface(ctx, beforeX, beforeY, cardW, cardH, 28, palette, {
    tintColor: sem.slate,
    tintAlpha: 0.08,
    borderColor: sem.slate,
    borderAlpha: 0.28,
    elevation: 0.9,
  });
  drawUnitPill(ctx, isEn ? 'BEFORE' : 'ÖNCE', beforeX + cardW / 2, beforeY + 46, cardW * 0.6, sem.slate, palette, {
    fontSize: 15,
    dot: true,
  });
  const bv = fmtStat(scene, beforeVal * anim.countP);
  const bvLayout = fitTextLayout(ctx, bv, cardW - 60, isPortrait ? 92 : 88, 34, {
    weight: 800,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.muted;
  drawFittedLines(ctx, bvLayout, beforeX + cardW / 2, beforeY + cardH * 0.54, 'center', 'middle');
  ctx.font = `600 17px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.muted, 0.78);
  ctx.textAlign = 'center';
  ctx.fillText(isEn ? 'STARTING POINT' : 'BAŞLANGIÇ SEVİYESİ', beforeX + cardW / 2, beforeY + cardH - 42);
  ctx.restore();

  // SONRA card (radiant accent/emerald)
  ctx.save();
  ctx.globalAlpha *= rightP;
  ctx.translate(afterX + cardW / 2, afterY + cardH / 2);
  ctx.scale(0.92 + rightP * 0.08, 0.92 + rightP * 0.08);
  ctx.translate(-(afterX + cardW / 2), -(afterY + cardH / 2));
  const afterAccent = scene.value >= beforeVal ? sem.emerald : sem.crimson;
  drawStatSurface(ctx, afterX, afterY, cardW, cardH, 28, palette, {
    tintColor: afterAccent,
    tintAlpha: 0.14,
    borderColor: afterAccent,
    borderAlpha: 0.6,
    borderWidth: 2.5,
    elevation: 1.5,
  });
  drawBorderBeam(ctx, afterX, afterY, cardW, cardH, 28, anim.holdT * 0.16, afterAccent, 2.8);

  drawUnitPill(ctx, isEn ? 'AFTER' : 'SONRA', afterX + cardW / 2, afterY + 46, cardW * 0.6, afterAccent, palette, {
    filled: true,
    fontSize: 15,
  });
  const av = fmtStat(scene, scene.value * anim.countP);
  const avLayout = fitTextLayout(ctx, av, cardW - 60, isPortrait ? 104 : 98, 38, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, avLayout, afterX + cardW / 2, afterY + cardH * 0.52, 'center', 'middle');

  drawUnitPill(ctx, gainText, afterX + cardW / 2, afterY + cardH - 44, cardW * 0.8, afterAccent, palette, {
    fontSize: 16,
    dot: true,
    mono: true,
  });
  const sheenP = ((anim.holdT * 0.4) % 1.8) - 0.2;
  drawDiagonalSheen(ctx, afterX, afterY, cardW, cardH, 28, sheenP, '#FFFFFF', anim.isLight ? 0.35 : 0.18);
  ctx.restore();

  // Animated directional medallion connector
  const medX = isPortrait ? width * 0.5 : beforeX + cardW + gap / 2;
  const medY = isPortrait ? beforeY + cardH + gap / 2 : beforeY + cardH / 2;
  const medR = safeArcRadius(34 * arrowP);
  const bob = Math.sin(anim.holdT * 3.4) * 4;
  ctx.save();
  ctx.translate(medX + (isPortrait ? 0 : bob), medY + (isPortrait ? bob : 0));
  ctx.shadowColor = hexToRgba(palette.accent, 0.5);
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.arc(0, 0, medR, 0, Math.PI * 2);
  ctx.fillStyle = palette.accent;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = palette.background;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Arrow glyph
  ctx.strokeStyle = getContrastText(palette.accent);
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (isPortrait) {
    ctx.moveTo(0, -11);
    ctx.lineTo(0, 11);
    ctx.moveTo(-10, 2);
    ctx.lineTo(0, 12);
    ctx.lineTo(10, 2);
  } else {
    ctx.moveTo(-11, 0);
    ctx.lineTo(11, 0);
    ctx.moveTo(2, -10);
    ctx.lineTo(12, 0);
    ctx.lineTo(2, 10);
  }
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

/* ============================================================================
 *  6. REKOR ROZETİ — Scalloped Metallic Trophy Crest & Rays
 * ========================================================================== */
function statRecordBadge(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  const crestGold = mixHex(palette.accent, sem.gold, 0.45);
  drawStatAtmosphere(sctx, 'radial', crestGold);

  const cx = width * 0.5;
  const usableH = anim.safeBottom - height * 0.08;
  const badgeR = safeArcRadius(isPortrait ? Math.min(width * 0.34, usableH * 0.25) : Math.min(height * 0.31, 270));
  const cy = height * 0.08 + usableH * (isPortrait ? 0.39 : 0.43);

  const pop = easeOutBack(progress(localTime, 0, 0.72), 1.32);
  const lockPulse = easeOutCubic(progress(localTime, 1.35, 0.65));

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  // Rotating volumetric sun rays behind crest
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(anim.holdT * 0.14);
  const rayCount = 12;
  for (let i = 0; i < rayCount; i++) {
    const a = (i / rayCount) * Math.PI * 2;
    const span = (Math.PI / rayCount) * 0.52;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, badgeR * 2.1, a - span, a + span);
    ctx.closePath();
    const rg = ctx.createRadialGradient(0, 0, badgeR * 0.4, 0, 0, badgeR * 2.1);
    rg.addColorStop(0, hexToRgba(crestGold, anim.isLight ? 0.18 : 0.2));
    rg.addColorStop(1, hexToRgba(crestGold, 0));
    ctx.fillStyle = rg;
    ctx.fill();
  }
  ctx.restore();

  // Shockwave pulse ring upon count completion
  if (lockPulse > 0.01 && lockPulse < 0.99) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, safeArcRadius(badgeR * (1 + lockPulse * 0.55)), 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(crestGold, (1 - lockPulse) * 0.75);
    ctx.lineWidth = Math.max(1, 7 * (1 - lockPulse));
    ctx.stroke();
    ctx.restore();
  }

  // Crest emblem
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(pop * anim.exitScale, pop * anim.exitScale);

  // Scalloped 12-point outer seal
  const pts = 12;
  ctx.beginPath();
  for (let i = 0; i < pts * 2; i++) {
    const r = i % 2 === 0 ? badgeR : badgeR * 0.87;
    const a = (i * Math.PI) / pts + anim.holdT * 0.06;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  const sealGrad = ctx.createLinearGradient(-badgeR, -badgeR, badgeR, badgeR);
  sealGrad.addColorStop(0, mixHex(crestGold, '#FFFFFF', 0.3));
  sealGrad.addColorStop(0.5, crestGold);
  sealGrad.addColorStop(1, mixHex(crestGold, '#0F172A', 0.3));
  ctx.shadowColor = hexToRgba(crestGold, 0.52);
  ctx.shadowBlur = 32;
  ctx.fillStyle = sealGrad;
  ctx.fill();
  ctx.shadowBlur = 0;

  // Inner dark/light beveled disc
  const innerR = safeArcRadius(badgeR * 0.78);
  ctx.beginPath();
  ctx.arc(0, 0, innerR, 0, Math.PI * 2);
  ctx.fillStyle = palette.card;
  ctx.fill();

  // Counter-rotating dashed hairline
  ctx.save();
  ctx.rotate(-anim.holdT * 0.22);
  ctx.setLineDash([8, 10]);
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(innerR * 0.9), 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(crestGold, 0.65);
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Crown perched atop crest
  drawVectorCrown(ctx, 0, -innerR * 0.56, Math.max(46, badgeR * 0.28), crestGold, palette.accent);

  // Value readout
  const valStr = fmtStat(scene, scene.value * anim.countP);
  const vl = fitTextLayout(ctx, valStr, innerR * 1.56, badgeR * 0.44, 24, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, vl, 0, innerR * 0.06, 'center', 'middle');

  if (scene.unitLabel) {
    drawUnitPill(ctx, scene.unitLabel, 0, innerR * 0.48, innerR * 1.38, crestGold, palette, {
      fontSize: Math.max(12, Math.round(badgeR * 0.072)),
    });
  }

  // Orbiting sparkles
  for (let i = 0; i < 4; i++) {
    const a = anim.holdT * 0.7 + (i * Math.PI) / 2;
    const dist = badgeR * (1.1 + Math.sin(anim.holdT * 2.4 + i) * 0.05);
    drawSparkle(ctx, Math.cos(a) * dist, Math.sin(a) * dist, 15, i % 2 === 0 ? crestGold : '#FFFFFF', a, 0.9);
  }
  ctx.restore();

  // Title below badge
  drawStatHeader(
    sctx,
    anim,
    scene.title,
    scene.subtitle,
    cx,
    cy + badgeR + (isPortrait ? 52 : 34),
    width - (isPortrait ? 80 : 200),
    'center',
    { titleMaxSize: isPortrait ? 50 : 46, subtitleMaxSize: isPortrait ? 24 : 21 }
  );

  ctx.restore();
}

/* ============================================================================
 *  7. GERİ SAYIM — 48-Tick Precision Radial Chronometer
 * ========================================================================== */
function statCountdownDial(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime, duration } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);

  const safeDur = Math.max(0.5, duration);
  const totalSec = Math.max(1, scene.value || 10);
  const fracLeft = clamp(1 - localTime / (safeDur * 0.88), 0, 1);
  const displayVal = totalSec * fracLeft;
  const urgentColor = fracLeft < 0.25 ? sem.crimson : fracLeft < 0.5 ? sem.amber : palette.accent;

  drawStatAtmosphere(sctx, 'radial', urgentColor);

  const cx = width * 0.5;
  const usableH = anim.safeBottom - height * 0.08;
  const r = safeArcRadius(isPortrait ? Math.min(width * 0.34, usableH * 0.25) : Math.min(height * 0.32, 260));
  const cy = height * 0.08 + usableH * (isPortrait ? 0.38 : 0.43);
  const scaleIn = easeOutBack(progress(localTime, 0, 0.65), 1.16);

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scaleIn * anim.exitScale, scaleIn * anim.exitScale);

  // Subtle recessed backing disc
  ctx.save();
  ctx.shadowColor = hexToRgba('#000000', anim.isLight ? 0.14 : 0.48);
  ctx.shadowBlur = 32;
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(r + 22), 0, Math.PI * 2);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.strokeStyle = hexToRgba(urgentColor, 0.32);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // 48-tick radial chronometer ring
  const ticks = 48;
  for (let i = 0; i < ticks; i++) {
    const a = -Math.PI / 2 + (i / ticks) * Math.PI * 2;
    const active = i / ticks < fracLeft;
    const major = i % 4 === 0;
    const r0 = r - (major ? 22 : 12);
    const r1 = r;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.strokeStyle = active ? urgentColor : hexToRgba(palette.text, anim.isLight ? 0.12 : 0.13);
    ctx.lineWidth = major ? 5 : 2.8;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // Draining inner sweep arc
  if (fracLeft > 0.005) {
    const sweepEnd = -Math.PI / 2 + Math.PI * 2 * fracLeft;
    ctx.save();
    ctx.shadowColor = hexToRgba(urgentColor, 0.55);
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(0, 0, safeArcRadius(r - 36), -Math.PI / 2, sweepEnd);
    ctx.strokeStyle = urgentColor;
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    // Glowing active dot
    ctx.beginPath();
    ctx.arc(Math.cos(sweepEnd) * (r - 36), Math.sin(sweepEnd) * (r - 36), safeArcRadius(8), 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
  }

  // Center countdown digits
  const heartbeat = fracLeft < 0.3 && fracLeft > 0 ? 1 + Math.abs(Math.sin(anim.holdT * 6)) * 0.05 : 1;
  ctx.save();
  ctx.scale(heartbeat, heartbeat);
  const labelText =
    scene.decimals > 0
      ? fmtStat(scene, displayVal)
      : `${scene.prefix || ''}${Math.ceil(displayVal)}${scene.suffix || ''}`;
  const vl = fitTextLayout(ctx, labelText, r * 1.38, r * 0.58, 32, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = fracLeft < 0.25 ? urgentColor : palette.text;
  drawFittedLines(ctx, vl, 0, scene.unitLabel ? -14 : 0, 'center', 'middle');
  ctx.restore();

  const isEn = sctx.outputLanguage === 'en';
  drawUnitPill(
    ctx,
    scene.unitLabel || (isEn ? (fracLeft <= 0.01 ? 'TIME UP' : 'TIME LEFT') : (fracLeft <= 0.01 ? 'SÜRE DOLDU' : 'KALAN SÜRE')),
    0,
    r * 0.42,
    r * 1.3,
    urgentColor,
    palette,
    {
    dot: true,
    dotColor: urgentColor,
    fontSize: Math.max(13, Math.round(r * 0.075)),
  });

  ctx.restore();

  drawStatHeader(
    sctx,
    anim,
    scene.title,
    scene.subtitle,
    cx,
    cy + r + (isPortrait ? 64 : 50),
    width - (isPortrait ? 80 : 180),
    'center',
    { titleMaxSize: isPortrait ? 48 : 44, subtitleMaxSize: isPortrait ? 24 : 21 }
  );

  ctx.restore();
}

/* ============================================================================
 *  8. 3’LÜ KPI KUTUSU — Elevated Center Hero Metric Flanked by Companions
 * ========================================================================== */
function statTripleKpi(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'grid');

  const padX = isPortrait ? width * 0.07 : width * 0.065;
  const contentW = width - padX * 2;
  const topY = isPortrait ? height * 0.085 : height * 0.11;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const afterHeader = drawStatHeader(sctx, anim, scene.title, scene.subtitle, width * 0.5, topY, contentW, 'center', {
    showAccentBar: true,
    titleMaxSize: isPortrait ? 48 : 50,
    subtitleMaxSize: isPortrait ? 24 : 22,
  });

  const availTop = afterHeader + (isPortrait ? 38 : 52);
  const availH = Math.max(260, anim.safeBottom - availTop - 40);

  const isEn = sctx.outputLanguage === 'en';
  const kpis = [
    {
      label: isEn ? 'BASELINE' : 'BAŞLANGIÇ',
      val: fmtStat(scene, scene.value * 0.25 * anim.countP),
      badge: isEn ? 'INITIAL' : 'İLK VERİ',
      col: sem.cyan,
      hero: false,
    },
    {
      label: scene.unitLabel || (isEn ? 'MAIN RESULT' : 'ANA SONUÇ'),
      val: fmtStat(scene, scene.value * anim.countP),
      badge: isEn ? 'PEAK' : 'ZİRVE',
      col: palette.accent,
      hero: true,
    },
    {
      label: isEn ? 'TARGET' : 'HEDEF',
      val: fmtStat(scene, scene.value * 1.25 * anim.countP),
      badge: '+25%',
      col: sem.emerald,
      hero: false,
    },
  ];

  if (isPortrait) {
    // Center hero first vertically (or natural top-mid-bottom emphasis)
    const gap = 22;
    const heroH = Math.min(280, availH * 0.42);
    const sideH = Math.min(185, (availH - heroH - gap * 2) / 2);
    const order = [kpis[1], kpis[0], kpis[2]];
    let y = availTop + (availH - (heroH + sideH * 2 + gap * 2)) / 2;

    order.forEach((k, idx) => {
      const ch = k.hero ? heroH : sideH;
      const kp = easeOutBack(progress(localTime, 0.1 + idx * 0.12, 0.65), 1.14);
      const bob = Math.sin(anim.holdT * 2 + idx) * (k.hero ? 4 : 2.5);
      ctx.save();
      ctx.globalAlpha *= clamp(kp * 1.2);
      ctx.translate(0, (1 - kp) * 32 + bob);
      drawStatSurface(ctx, padX, y, contentW, ch, 26, palette, {
        tintColor: k.col,
        tintAlpha: k.hero ? 0.14 : 0.06,
        borderColor: k.col,
        borderAlpha: k.hero ? 0.62 : 0.28,
        borderWidth: k.hero ? 2.5 : 1.5,
        elevation: k.hero ? 1.5 : 0.9,
      });
      if (k.hero) drawBorderBeam(ctx, padX, y, contentW, ch, 26, anim.holdT * 0.16, k.col, 2.6);

      drawUnitPill(ctx, k.label, padX + 28, y + 40, contentW * 0.6, k.col, palette, {
        align: 'left',
        filled: k.hero,
        fontSize: 14,
      });
      drawUnitPill(ctx, k.badge, padX + contentW - 28, y + 40, 150, k.col, palette, {
        align: 'right',
        fontSize: 13,
        mono: true,
      });

      const vl = fitTextLayout(ctx, k.val, contentW - 60, k.hero ? 94 : 62, 30, {
        weight: 900,
        family: FONT_MONO,
        maxLines: 1,
      });
      ctx.fillStyle = k.hero ? palette.text : palette.muted;
      drawFittedLines(ctx, vl, padX + contentW / 2, y + ch * 0.64, 'center', 'middle');
      ctx.restore();
      y += ch + gap;
    });
  } else {
    const gap = 28;
    const cardW = (contentW - gap * 2) / 3;
    const baseH = Math.min(340, availH * 0.78);
    const heroH = Math.min(410, availH * 0.94);

    kpis.forEach((k, idx) => {
      const ch = k.hero ? heroH : baseH;
      const x = padX + idx * (cardW + gap);
      const y = availTop + (availH - ch) / 2;
      const kp = easeOutBack(progress(localTime, 0.08 + Math.abs(idx - 1) * 0.12 + (k.hero ? 0 : 0.06), 0.68), 1.15);
      const bob = Math.sin(anim.holdT * 2.1 + idx * 1.1) * (k.hero ? 5 : 3);

      ctx.save();
      ctx.globalAlpha *= clamp(kp * 1.2);
      ctx.translate(x + cardW / 2, y + ch / 2 + (1 - kp) * 40 + bob);
      ctx.scale(0.92 + kp * 0.08, 0.92 + kp * 0.08);
      ctx.translate(-(x + cardW / 2), -(y + ch / 2));

      drawStatSurface(ctx, x, y, cardW, ch, 28, palette, {
        tintColor: k.col,
        tintAlpha: k.hero ? 0.15 : 0.06,
        borderColor: k.col,
        borderAlpha: k.hero ? 0.65 : 0.28,
        borderWidth: k.hero ? 2.5 : 1.5,
        elevation: k.hero ? 1.6 : 0.95,
      });

      if (k.hero) {
        drawBorderBeam(ctx, x, y, cardW, ch, 28, anim.holdT * 0.15, k.col, 2.8);
        const sp = ((anim.holdT * 0.36) % 1.9) - 0.2;
        drawDiagonalSheen(ctx, x, y, cardW, ch, 28, sp, '#FFFFFF', anim.isLight ? 0.36 : 0.18);
      }

      drawUnitPill(ctx, k.label, x + cardW / 2, y + 48, cardW - 44, k.col, palette, {
        filled: k.hero,
        fontSize: k.hero ? 15 : 14,
      });

      const vl = fitTextLayout(ctx, k.val, cardW - 44, k.hero ? 84 : 62, 26, {
        weight: 900,
        family: FONT_MONO,
        maxLines: 1,
      });
      ctx.fillStyle = k.hero ? palette.text : mixHex(palette.text, palette.muted, 0.28);
      drawFittedLines(ctx, vl, x + cardW / 2, y + ch * 0.54, 'center', 'middle');

      // Micro trend indicator bottom
      drawUnitPill(ctx, k.badge, x + cardW / 2, y + ch - 46, cardW * 0.62, k.col, palette, {
        fontSize: 14,
        dot: true,
        mono: true,
      });
      ctx.restore();
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  9. KİLOMETRE TAŞI — Editorial Milestone Track & Glowing Marker Beacon
 * ========================================================================== */
function statMilestoneLine(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  drawStatAtmosphere(sctx, 'minimal');

  const padX = isPortrait ? width * 0.08 : width * 0.085;
  const lineW = width - padX * 2;
  const cx = width * 0.5;
  const usableH = anim.safeBottom - height * 0.08;
  const trackY = height * 0.08 + usableH * (isPortrait ? 0.58 : 0.6);
  const targetPct = clamp(scene.barProgress / 100);
  const curPct = targetPct * anim.countP;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  // Giant hero count-up above track
  if (scene.unitLabel) {
    drawUnitPill(ctx, scene.unitLabel, cx, trackY - (isPortrait ? 255 : 235), lineW * 0.72, palette.accent, palette, {
      dot: true,
      fontSize: isPortrait ? 18 : 16,
    });
  }
  const heroText = fmtStat(scene, scene.value * anim.countP);
  const vl = fitTextLayout(ctx, heroText, lineW, isPortrait ? 128 : 138, 48, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, vl, cx, trackY - (isPortrait ? 148 : 134), 'center', 'middle');

  // Track rail background
  const trackH = 14;
  drawSafeRoundRect(ctx, padX, trackY - trackH / 2, lineW, trackH, trackH / 2);
  ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.12);
  ctx.fill();

  // Glowing progress beam
  const fillW = Math.max(0, lineW * curPct);
  if (fillW > 2) {
    ctx.save();
    ctx.shadowColor = hexToRgba(palette.accent, 0.55);
    ctx.shadowBlur = 18;
    const beamGrad = ctx.createLinearGradient(padX, trackY, padX + fillW, trackY);
    beamGrad.addColorStop(0, mixHex(palette.accent, '#000000', 0.1));
    beamGrad.addColorStop(0.75, palette.accent);
    beamGrad.addColorStop(1, mixHex(palette.accent, '#FFFFFF', 0.35));
    drawSafeRoundRect(ctx, padX, trackY - trackH / 2, fillW, trackH, trackH / 2);
    ctx.fillStyle = beamGrad;
    ctx.fill();
    ctx.restore();
  }

  // Milestone nodes (%0, %25, %50, %75, %100)
  const stops = [0, 0.25, 0.5, 0.75, 1];
  stops.forEach((s, idx) => {
    const nx = padX + lineW * s;
    const reached = curPct >= s - 0.004;
    const pop = reached ? easeOutBack(progress(localTime, 0.18 + idx * 0.12, 0.48), 1.35) : 1;
    const nr = safeArcRadius((reached ? 16 : 12) * pop);

    ctx.save();
    if (reached) {
      ctx.shadowColor = hexToRgba(palette.accent, 0.5);
      ctx.shadowBlur = 14;
    }
    ctx.beginPath();
    ctx.arc(nx, trackY, nr, 0, Math.PI * 2);
    ctx.fillStyle = reached ? palette.accent : palette.card;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = reached ? palette.background : hexToRgba(palette.text, 0.26);
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.font = `${reached ? 800 : 600} ${isPortrait ? 18 : 18}px ${FONT_MONO}`;
    ctx.fillStyle = reached ? palette.accent : palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`%${Math.round(s * 100)}`, nx, trackY + 28);
    ctx.restore();
  });

  // Pulsing active tooltip marker at head
  const headX = padX + fillW;
  const bob = Math.sin(anim.holdT * 3.1) * 5;
  const pulseR = safeArcRadius(22 + Math.sin(anim.holdT * 4) * 6);
  ctx.save();
  ctx.beginPath();
  ctx.arc(headX, trackY, pulseR, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(palette.accent, 0.22);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(headX, trackY, safeArcRadius(11), 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  drawUnitPill(
    ctx,
    `%${Math.round(curPct * 100)}`,
    clamp(headX, padX + 44, padX + lineW - 44),
    trackY - 48 + bob,
    120,
    palette.accent,
    palette,
    { filled: true, fontSize: 16, mono: true, height: 34 }
  );
  ctx.restore();

  // Caption below track
  drawStatHeader(sctx, anim, scene.title, scene.subtitle, cx, trackY + (isPortrait ? 92 : 84), lineW, 'center', {
    titleMaxSize: isPortrait ? 48 : 44,
    subtitleMaxSize: isPortrait ? 24 : 21,
  });

  ctx.restore();
}

/* ============================================================================
 *  10. YÜKSELME OKU — Smooth Area Chart & Animated Vector Arrowhead
 * ========================================================================== */
function statUpwardArrowChart(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'grid', sem.emerald);

  const padX = isPortrait ? width * 0.07 : width * 0.07;
  const deckW = width - padX * 2;
  const deckY = isPortrait ? height * 0.1 : height * 0.1;
  const deckH = Math.max(360, anim.safeBottom - deckY - 34);

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawStatSurface(ctx, padX, deckY, deckW, deckH, 30, palette, { elevation: 1.25 });

  // Header & floating hero stat
  const innerPadX = isPortrait ? 34 : 54;
  const headY = deckY + (isPortrait ? 40 : 44);
  if (isPortrait) {
    const heroStr = fmtStat(scene, scene.value * anim.countP);
    const vl = fitTextLayout(ctx, heroStr, deckW - innerPadX * 2, 108, 42, {
      weight: 900,
      family: FONT_MONO,
      maxLines: 1,
    });
    ctx.fillStyle = palette.accent;
    drawFittedLines(ctx, vl, padX + deckW / 2, headY + 46, 'center', 'middle');
    drawStatHeader(sctx, anim, scene.title, scene.subtitle, padX + deckW / 2, headY + 114, deckW - innerPadX * 2, 'center', {
      titleMaxSize: 44,
      subtitleMaxSize: 22,
    });
  } else {
    drawStatHeader(sctx, anim, scene.title, scene.subtitle, padX + innerPadX, headY, deckW * 0.56, 'left', {
      showAccentBar: true,
      titleMaxSize: 46,
      subtitleMaxSize: 22,
    });
    const heroStr = fmtStat(scene, scene.value * anim.countP);
    const vl = fitTextLayout(ctx, heroStr, deckW * 0.36, 98, 40, {
      weight: 900,
      family: FONT_MONO,
      maxLines: 1,
    });
    ctx.fillStyle = palette.accent;
    drawFittedLines(ctx, vl, padX + deckW - innerPadX, headY + 44, 'right', 'middle');
    if (scene.unitLabel) {
      drawUnitPill(ctx, scene.unitLabel, padX + deckW - innerPadX, headY + 108, 280, palette.accent, palette, {
        align: 'right',
        dot: true,
      });
    }
  }

  // Plot coordinates
  const plotX = padX + innerPadX;
  const plotY = deckY + (isPortrait ? 286 : 196);
  const plotW = deckW - innerPadX * 2;
  const plotH = Math.max(150, deckY + deckH - plotY - 56);

  // Dashed horizontal grid
  ctx.save();
  ctx.setLineDash([6, 8]);
  for (let i = 0; i <= 4; i++) {
    const gy = plotY + (plotH * i) / 4;
    ctx.strokeStyle = hexToRgba(palette.text, anim.isLight ? 0.09 : 0.1);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(plotX, gy);
    ctx.lineTo(plotX + plotW, gy);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();

  // Trend points
  const normPoints: [number, number][] = [
    [0.0, 0.12],
    [0.18, 0.24],
    [0.34, 0.19],
    [0.52, 0.44],
    [0.68, 0.4],
    [0.84, 0.72],
    [1.0, clamp(0.68 + (scene.barProgress / 100) * 0.28, 0.75, 0.96)],
  ];
  const pts = normPoints.map(([px, py]) => [plotX + px * plotW, plotY + plotH - py * plotH] as [number, number]);

  const drawP = easeOutCubic(progress(localTime, 0.14, 1.35));
  const segFloat = drawP * (pts.length - 1);
  const fullIdx = Math.floor(segFloat);
  const segFrac = segFloat - fullIdx;

  // Build visible curve points
  const visible: [number, number][] = pts.slice(0, fullIdx + 1);
  if (fullIdx < pts.length - 1) {
    const a = pts[fullIdx];
    const b = pts[fullIdx + 1];
    visible.push([a[0] + (b[0] - a[0]) * segFrac, a[1] + (b[1] - a[1]) * segFrac]);
  }

  if (visible.length >= 2) {
    // Area wash beneath curve
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(visible[0][0], plotY + plotH);
    visible.forEach(([px, py]) => ctx.lineTo(px, py));
    ctx.lineTo(visible[visible.length - 1][0], plotY + plotH);
    ctx.closePath();
    const areaG = ctx.createLinearGradient(plotX, plotY, plotX, plotY + plotH);
    areaG.addColorStop(0, hexToRgba(palette.accent, anim.isLight ? 0.3 : 0.36));
    areaG.addColorStop(1, hexToRgba(palette.accent, 0));
    ctx.fillStyle = areaG;
    ctx.fill();

    // Glowing trend stroke
    ctx.shadowColor = hexToRgba(palette.accent, 0.55);
    ctx.shadowBlur = 16;
    ctx.beginPath();
    visible.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();

    // Milestone node dots
    for (let i = 0; i <= fullIdx; i++) {
      const [px, py] = pts[i];
      ctx.beginPath();
      ctx.arc(px, py, safeArcRadius(i === pts.length - 1 ? 0 : 7), 0, Math.PI * 2);
      ctx.fillStyle = palette.card;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = palette.accent;
      ctx.stroke();
    }

    // Crisp vector arrowhead at leading tip
    const tip = visible[visible.length - 1];
    const prev = visible[visible.length - 2];
    const angle = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
    const breath = 1 + Math.sin(anim.holdT * 3.5) * 0.06;
    ctx.save();
    ctx.translate(tip[0], tip[1]);
    ctx.rotate(angle);
    ctx.scale(breath, breath);
    ctx.beginPath();
    ctx.moveTo(22, 0);
    ctx.lineTo(-10, -14);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-10, 14);
    ctx.closePath();
    ctx.fillStyle = palette.accent;
    ctx.shadowColor = hexToRgba(palette.accent, 0.7);
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

/* ============================================================================
 *  11. FPS / HIZ İBRESİ — Pro Esports Tachometer with Performance Zones
 * ========================================================================== */
function statFpsSpeedometer(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'radial');

  const cx = width * 0.5;
  const usableH = anim.safeBottom - height * 0.08;
  const r = safeArcRadius(isPortrait ? Math.min(width * 0.4, usableH * 0.28) : Math.min(height * 0.42, width * 0.25));
  const cy = height * 0.08 + usableH * (isPortrait ? 0.44 : 0.56);
  const startA = Math.PI * 0.82;
  const totalSpan = Math.PI * 1.36;
  const targetRatio = clamp(scene.barProgress / 100);
  const jitter = localTime > 1.2 ? Math.sin(anim.holdT * 6.5) * 0.011 + Math.cos(anim.holdT * 11) * 0.005 : 0;
  const needleRatio = clamp(targetRatio * anim.countP + jitter, 0, 1);
  const needleAngle = startA + totalSpan * needleRatio;
  const arcW = Math.max(22, r * 0.13);

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const scaleIn = easeOutBack(progress(localTime, 0, 0.65), 1.12);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scaleIn * anim.exitScale, scaleIn * anim.exitScale);

  // Subtle recessed tachometer backdrop arc
  ctx.beginPath();
  ctx.arc(0, 0, r + arcW * 0.8, startA - 0.08, startA + totalSpan + 0.08);
  ctx.strokeStyle = hexToRgba(palette.text, anim.isLight ? 0.07 : 0.09);
  ctx.lineWidth = arcW * 1.8;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Performance color zones (crimson -> amber -> emerald -> accent)
  const zones = [
    { from: 0, to: 0.28, col: sem.crimson },
    { from: 0.28, to: 0.58, col: sem.amber },
    { from: 0.58, to: 0.82, col: sem.emerald },
    { from: 0.82, to: 1.0, col: palette.accent },
  ];
  zones.forEach((z) => {
    const a0 = startA + totalSpan * z.from + 0.015;
    const a1 = startA + totalSpan * z.to - 0.015;
    ctx.beginPath();
    ctx.arc(0, 0, r, a0, a1);
    ctx.strokeStyle = hexToRgba(z.col, needleRatio >= z.from ? 0.92 : 0.25);
    ctx.lineWidth = arcW;
    ctx.lineCap = 'butt';
    ctx.stroke();
  });

  // Inner tick ruler
  const ticks = 28;
  for (let i = 0; i <= ticks; i++) {
    const a = startA + (i / ticks) * totalSpan;
    const major = i % 7 === 0;
    const r0 = r - arcW * 0.72;
    const r1 = r - arcW * (major ? 1.48 : 1.08);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.strokeStyle = hexToRgba(major ? palette.text : palette.muted, major ? 0.75 : 0.35);
    ctx.lineWidth = major ? 3.2 : 1.8;
    ctx.lineCap = 'round';
    ctx.stroke();

    if (major) {
      const labelR = r - arcW * 2.05;
      ctx.font = `800 ${Math.max(13, Math.round(r * 0.068))}px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.round((i / ticks) * 100)), Math.cos(a) * labelR, Math.sin(a) * labelR);
    }
  }

  // Sweeping metallic needle
  ctx.save();
  ctx.rotate(needleAngle);
  ctx.shadowColor = hexToRgba('#000000', 0.48);
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  ctx.beginPath();
  ctx.moveTo(-r * 0.16, -7);
  ctx.lineTo(r * 0.9, 0);
  ctx.lineTo(-r * 0.16, 7);
  ctx.closePath();
  ctx.fillStyle = palette.accent;
  ctx.fill();
  ctx.restore();

  // Beveled pivot hub
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(r * 0.13), 0, Math.PI * 2);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = palette.accent;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(r * 0.055), 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  // Framed FPS readout pill below pivot
  const pillW = Math.min(r * 1.48, 360);
  const pillH = Math.max(82, r * 0.34);
  const pillY = r * 0.28;
  drawStatSurface(ctx, -pillW / 2, pillY, pillW, pillH, 20, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.1,
    borderColor: palette.accent,
    borderAlpha: 0.45,
    borderWidth: 2,
    elevation: 1.2,
  });
  const liveVal = scene.value * anim.countP * (1 + jitter * 0.45);
  const valStr = fmtStat(scene, liveVal);
  const vl = fitTextLayout(ctx, valStr, pillW - 36, pillH * 0.6, 26, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, vl, 0, pillY + pillH * 0.42, 'center', 'middle');

  ctx.font = `800 13px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(safeUpperTr(scene.unitLabel || 'PERFORMANS'), 0, pillY + pillH - 16);

  ctx.restore();

  drawStatHeader(
    sctx,
    anim,
    scene.title,
    scene.subtitle,
    cx,
    isPortrait ? height * 0.095 : height * 0.095,
    width - (isPortrait ? 80 : 160),
    'center',
    { titleMaxSize: isPortrait ? 46 : 44, subtitleMaxSize: isPortrait ? 23 : 20 }
  );

  ctx.restore();
}

/* ============================================================================
 *  12. HIGH SCORE PATLAMASI — Counter-Rotating Starburst Emblem
 * ========================================================================== */
function statHighScoreBurst(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  const burstGold = mixHex(sem.gold, palette.accent, 0.35);
  drawStatAtmosphere(sctx, 'radial', burstGold);

  const cx = width * 0.5;
  const usableH = anim.safeBottom - height * 0.08;
  const outerR = safeArcRadius(isPortrait ? Math.min(width * 0.4, usableH * 0.28) : Math.min(height * 0.38, 300));
  const cy = height * 0.08 + usableH * (isPortrait ? 0.39 : 0.45);
  const pop = easeOutBack(progress(localTime, 0, 0.62), 1.42);
  const pulse = 1 + Math.sin(anim.holdT * 3.1) * 0.025;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(pop * anim.exitScale * pulse, pop * anim.exitScale * pulse);

  // Outer rotating 16-point starburst
  const drawStarPoly = (points: number, rOut: number, rIn: number, rot: number, fill: string | CanvasGradient) => {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const rr = i % 2 === 0 ? rOut : rIn;
      const a = (i * Math.PI) / points + rot;
      if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };

  ctx.save();
  ctx.shadowColor = hexToRgba(burstGold, 0.55);
  ctx.shadowBlur = 36;
  const g1 = ctx.createRadialGradient(0, 0, outerR * 0.15, 0, 0, outerR);
  g1.addColorStop(0, mixHex(burstGold, '#FFFFFF', 0.4));
  g1.addColorStop(1, burstGold);
  drawStarPoly(16, outerR, outerR * 0.72, anim.holdT * 0.18, g1);
  ctx.restore();

  // Counter-rotating inner starburst halo
  drawStarPoly(12, outerR * 0.84, outerR * 0.62, -anim.holdT * 0.25, hexToRgba(palette.accent, 0.86));

  // Clean high-contrast inner badge card
  const innerR = safeArcRadius(outerR * 0.6);
  ctx.beginPath();
  ctx.arc(0, 0, innerR, 0, Math.PI * 2);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();

  drawVectorCrown(ctx, 0, -innerR * 0.55, Math.max(46, outerR * 0.22), sem.gold, palette.accent);

  const valStr = fmtStat(scene, scene.value * anim.countP);
  const vl = fitTextLayout(ctx, valStr, innerR * 1.62, outerR * 0.34, 24, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, vl, 0, innerR * 0.04, 'center', 'middle');

  drawUnitPill(ctx, scene.unitLabel || 'YENİ REKOR', 0, innerR * 0.48, innerR * 1.48, palette.accent, palette, {
    filled: true,
    fontSize: Math.max(12, Math.round(outerR * 0.056)),
    height: 30,
  });

  // Floating sparkle ring
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + anim.holdT * 0.6;
    const dist = outerR * (1.06 + Math.sin(anim.holdT * 3 + i) * 0.05);
    drawSparkle(ctx, Math.cos(a) * dist, Math.sin(a) * dist, 16, i % 2 === 0 ? '#FFFFFF' : burstGold, a, 0.92);
  }
  ctx.restore();

  drawStatHeader(
    sctx,
    anim,
    scene.title,
    scene.subtitle,
    cx,
    cy + outerR + (isPortrait ? 44 : 26),
    width - (isPortrait ? 76 : 160),
    'center',
    { titleMaxSize: isPortrait ? 48 : 44, subtitleMaxSize: isPortrait ? 24 : 20 }
  );

  ctx.restore();
}

/* ============================================================================
 *  13. KRONOMETRE SAYACI — Digital Stopwatch Housing (Respects Exact Value)
 * ========================================================================== */
function statStopwatchCounter(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  drawStatAtmosphere(sctx, 'grid');

  const cx = width * 0.5;
  const usableH = anim.safeBottom - height * 0.08;
  const boxW = Math.min(isPortrait ? width * 0.86 : 740, width - 80);
  const boxH = isPortrait ? 290 : 300;
  const cy = height * 0.08 + usableH * (isPortrait ? 0.41 : 0.44);
  const boxX = cx - boxW / 2;
  const boxY = cy - boxH / 2;

  // Respect exact scene.value (no forced Math.max(10, ...))
  const targetSec = Math.max(0, scene.value);
  const curSec = targetSec * anim.countP;
  const mins = Math.floor(curSec / 60);
  const secs = Math.floor(curSec % 60);
  const tenths = Math.floor((curSec - Math.floor(curSec)) * 10);
  const mmStr = String(mins).padStart(2, '0');
  const ssStr = String(secs).padStart(2, '0');

  const pushPress = easeOutCubic(progress(localTime, 0, 0.25)) * (1 - easeOutCubic(progress(localTime, 0.25, 0.35)));
  const colonAlpha = 0.35 + 0.65 * Math.abs(Math.sin(anim.holdT * 3.1));

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  // Physical stopwatch top crown & side pusher buttons
  const crownW = 92;
  const crownH = 26;
  ctx.fillStyle = mixHex(palette.card, palette.accent, 0.35);
  drawSafeRoundRect(ctx, cx - crownW / 2, boxY - crownH - 12 + pushPress * 8, crownW, crownH, 10);
  ctx.fill();
  drawSafeRoundRect(ctx, cx - 22, boxY - 14 + pushPress * 6, 44, 18, 4);
  ctx.fill();

  // Side lap button
  ctx.save();
  ctx.translate(boxX + boxW - 34, boxY - 4);
  ctx.rotate(0.55);
  drawSafeRoundRect(ctx, -22, -16, 44, 18, 6);
  ctx.fillStyle = palette.accent;
  ctx.fill();
  ctx.restore();

  // Main stopwatch body
  drawStatSurface(ctx, boxX, boxY, boxW, boxH, 36, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.08,
    borderColor: palette.accent,
    borderAlpha: 0.48,
    borderWidth: 2.5,
    elevation: 1.5,
  });
  drawBorderBeam(ctx, boxX, boxY, boxW, boxH, 36, anim.holdT * 0.14, palette.accent, 2.5);

  // Mini analog sub-dial left
  if (!isPortrait) {
    const sdX = boxX + 86;
    const sdY = cy - 10;
    const sdR = safeArcRadius(40);
    ctx.beginPath();
    ctx.arc(sdX, sdY, sdR, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(palette.text, 0.2);
    ctx.lineWidth = 3;
    ctx.stroke();
    const handA = -Math.PI / 2 + curSec * 0.8;
    ctx.beginPath();
    ctx.moveTo(sdX, sdY);
    ctx.lineTo(sdX + Math.cos(handA) * (sdR - 9), sdY + Math.sin(handA) * (sdR - 9));
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sdX, sdY, safeArcRadius(4.5), 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();
  }

  // Digital MM:SS.t display
  const digitsCx = isPortrait ? cx : cx + 38;
  const digitFz = Math.round(isPortrait ? Math.min(116, boxW * 0.175) : 126);
  ctx.font = `900 ${digitFz}px ${FONT_MONO}`;
  ctx.textBaseline = 'middle';
  const colW = ctx.measureText(':').width;
  const mmW = ctx.measureText(mmStr).width;
  const ssW = ctx.measureText(ssStr).width;
  const totalDigitW = mmW + colW + ssW;
  const startDigitX = digitsCx - totalDigitW / 2 - (scene.decimals > 0 ? 22 : 0);

  ctx.textAlign = 'left';
  ctx.fillStyle = palette.text;
  ctx.fillText(mmStr, startDigitX, cy - 14);
  ctx.fillStyle = hexToRgba(palette.accent, colonAlpha);
  ctx.fillText(':', startDigitX + mmW, cy - 20);
  ctx.fillStyle = palette.text;
  ctx.fillText(ssStr, startDigitX + mmW + colW, cy - 14);

  // Centisecond / tenth tag
  ctx.font = `800 ${Math.round(digitFz * 0.34)}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.fillText(`.${tenths}`, startDigitX + totalDigitW + 6, cy + digitFz * 0.16);

  // Smooth progress strip beneath digits
  const barW = boxW - (isPortrait ? 64 : 112);
  const barX = cx - barW / 2;
  const barY = boxY + boxH - 54;
  drawSafeRoundRect(ctx, barX, barY, barW, 10, 5);
  ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.12);
  ctx.fill();
  drawSafeRoundRect(ctx, barX, barY, Math.max(8, barW * anim.countP), 10, 5);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  const sheenP = ((anim.holdT * 0.36) % 1.8) - 0.2;
  drawDiagonalSheen(ctx, boxX, boxY, boxW, boxH, 36, sheenP, '#FFFFFF', anim.isLight ? 0.32 : 0.15);

  // Label pill above
  drawUnitPill(ctx, scene.unitLabel || (sctx.outputLanguage === 'en' ? 'DURATION' : 'SÜRE'), cx, boxY + 40, boxW * 0.5, palette.accent, palette, {
    dot: true,
    fontSize: 15,
  });

  drawStatHeader(
    sctx,
    anim,
    scene.title,
    scene.subtitle,
    cx,
    boxY + boxH + (isPortrait ? 50 : 40),
    width - (isPortrait ? 80 : 180),
    'center',
    { titleMaxSize: isPortrait ? 48 : 44, subtitleMaxSize: isPortrait ? 24 : 21 }
  );

  ctx.restore();
}

/* ============================================================================
 *  14. 10 ÜZERİNDEN PUAN — Segmented 10-Block Score Gauge (Zero Overlap)
 * ========================================================================== */
function statOutOfTenScore(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);

  const isEn = sctx.outputLanguage === 'en';
  const score = clamp(scene.value, 0, 10);
  const scoreColor = score >= 8.5 ? sem.emerald : score >= 6.5 ? palette.accent : score >= 4 ? sem.amber : sem.crimson;
  const tierLabel = isEn
    ? score >= 9 ? 'LEGENDARY' : score >= 8 ? 'GREAT' : score >= 6.5 ? 'GOOD' : score >= 4.5 ? 'AVERAGE' : 'LOW'
    : score >= 9 ? 'EFSANE' : score >= 8 ? 'ÇOK İYİ' : score >= 6.5 ? 'İYİ' : score >= 4.5 ? 'ORTA' : 'DÜŞÜK';

  drawStatAtmosphere(sctx, 'radial', scoreColor);

  const padX = isPortrait ? width * 0.07 : width * 0.08;
  const contentW = width - padX * 2;
  const cx = width * 0.5;
  const usableH = anim.safeBottom - height * 0.08;
  const cardH = isPortrait ? 440 : 390;
  const cardY = height * 0.08 + usableH * (isPortrait ? 0.22 : 0.16);

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawStatSurface(ctx, padX, cardY, contentW, cardH, 32, palette, {
    tintColor: scoreColor,
    tintAlpha: 0.11,
    borderColor: scoreColor,
    borderAlpha: 0.52,
    borderWidth: 2.2,
    elevation: 1.4,
  });
  drawBorderBeam(ctx, padX, cardY, contentW, cardH, 32, anim.holdT * 0.14, scoreColor, 2.6);

  // Top semantic tier pill
  drawUnitPill(ctx, `${tierLabel} · ${scene.unitLabel || (isEn ? 'SCORE' : 'PUAN')}`, cx, cardY + 52, contentW * 0.72, scoreColor, palette, {
    filled: true,
    fontSize: 16,
  });

  // Explicitly measured side-by-side layout for large score + "/ 10" (ZERO overlap!)
  const curScore = score * anim.countP;
  const dec = scene.decimals > 0 || score % 1 !== 0 ? Math.max(1, scene.decimals || 1) : 0;
  const mainScoreStr = formatTurkishNumber(curScore, dec);
  const slashStr = '/ 10';
  const mainFz = Math.round(isPortrait ? Math.min(168, contentW * 0.28) : 178);
  const subFz = Math.round(mainFz * 0.34);

  ctx.font = `900 ${mainFz}px ${FONT_MONO}`;
  const mainW = ctx.measureText(mainScoreStr).width;
  ctx.font = `800 ${subFz}px ${FONT_DISPLAY}`;
  const slashW = ctx.measureText(slashStr).width;
  const inlineGap = 18;
  const totalInlineW = mainW + inlineGap + slashW;
  const scoreScale = totalInlineW > contentW - 80 ? (contentW - 80) / totalInlineW : 1;

  ctx.save();
  ctx.translate(cx, cardY + cardH * 0.48);
  ctx.scale(scoreScale, scoreScale);
  ctx.font = `900 ${mainFz}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(mainScoreStr, -totalInlineW / 2, 0);

  ctx.font = `800 ${subFz}px ${FONT_DISPLAY}`;
  ctx.fillStyle = scoreColor;
  ctx.fillText(slashStr, -totalInlineW / 2 + mainW + inlineGap, mainFz * 0.16);
  ctx.restore();

  // 10 crisp rounded segmented rating blocks
  const segCount = 10;
  const segGap = isPortrait ? 8 : 12;
  const railW = contentW - (isPortrait ? 56 : 120);
  const segW = (railW - segGap * (segCount - 1)) / segCount;
  const segH = isPortrait ? 36 : 38;
  const segY = cardY + cardH - 84;
  const segStartX = cx - railW / 2;

  for (let i = 0; i < segCount; i++) {
    const sx = segStartX + i * (segW + segGap);
    const fillFrac = clamp(curScore - i, 0, 1);
    const blockPop = fillFrac > 0 ? easeOutBack(progress(localTime, 0.12 + i * 0.06, 0.4), 1.2) : 1;
    ctx.save();
    ctx.translate(sx + segW / 2, segY + segH / 2);
    ctx.scale(1, 0.85 + 0.15 * blockPop);
    ctx.translate(-(sx + segW / 2), -(segY + segH / 2));

    drawSafeRoundRect(ctx, sx, segY, segW, segH, 9);
    ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.11);
    ctx.fill();

    if (fillFrac > 0.01) {
      drawSafeRoundRect(ctx, sx, segY, Math.max(4, segW * fillFrac), segH, 9);
      const sg = ctx.createLinearGradient(sx, segY, sx, segY + segH);
      sg.addColorStop(0, mixHex(scoreColor, '#FFFFFF', 0.28));
      sg.addColorStop(1, scoreColor);
      ctx.fillStyle = sg;
      ctx.fill();
    }
    ctx.restore();
  }

  const sp = ((anim.holdT * 0.38) % 1.8) - 0.2;
  drawDiagonalSheen(ctx, padX, cardY, contentW, cardH, 32, sp, '#FFFFFF', anim.isLight ? 0.32 : 0.14);

  drawStatHeader(sctx, anim, scene.title, scene.subtitle, cx, cardY + cardH + (isPortrait ? 48 : 34), contentW, 'center', {
    titleMaxSize: isPortrait ? 48 : 44,
    subtitleMaxSize: isPortrait ? 24 : 21,
  });

  ctx.restore();
}

/* ============================================================================
 *  15. İKİ OYUNCU YARIŞI — P1 vs P2 Stadium Lanes & Finish Line
 * ========================================================================== */
function statTwoPlayerRace(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'grid');

  const padX = isPortrait ? width * 0.07 : width * 0.075;
  const contentW = width - padX * 2;
  const topY = isPortrait ? height * 0.085 : height * 0.1;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const afterHeader = drawStatHeader(sctx, anim, scene.title, scene.subtitle, width * 0.5, topY, contentW, 'center', {
    showAccentBar: true,
    titleMaxSize: isPortrait ? 46 : 48,
    subtitleMaxSize: isPortrait ? 23 : 21,
  });

  const p1Target = scene.value;
  const p2Target = Math.max(0, scene.value * clamp(1 - (scene.barProgress / 100) * 0.24, 0.42, 0.92));
  const p1Frac = clamp(scene.barProgress / 100, 0.35, 0.98) * anim.countP;
  const p2Frac = p1Frac * (p1Target > 0 ? p2Target / p1Target : 0.72);
  const gapVal = Math.abs(p1Target - p2Target) * anim.countP;

  const stadiumY = afterHeader + (isPortrait ? 42 : 38);
  const stadiumH = Math.max(300, Math.min(anim.safeBottom - stadiumY - 40, isPortrait ? 500 : 410));
  drawStatSurface(ctx, padX, stadiumY, contentW, stadiumH, 30, palette, { elevation: 1.3 });

  const isEn = sctx.outputLanguage === 'en';
  // Header gap readout
  drawUnitPill(
    ctx,
    `${isEn ? 'GAP' : 'FARK'}: ${fmtStat(scene, gapVal)}`,
    width * 0.5,
    stadiumY + 42,
    contentW * 0.7,
    palette.accent,
    palette,
    { mono: true, dot: true, fontSize: 15 }
  );

  // Checkered vertical finish line
  const laneStartX = padX + (isPortrait ? 104 : 138);
  const laneEndX = padX + contentW - (isPortrait ? 38 : 60);
  const laneW = laneEndX - laneStartX;
  const sqSize = 14;
  const finTop = stadiumY + 84;
  const finBot = stadiumY + stadiumH - 34;
  for (let fy = finTop; fy < finBot; fy += sqSize) {
    const rowIdx = Math.floor((fy - finTop) / sqSize);
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = (rowIdx + c) % 2 === 0 ? hexToRgba(palette.text, 0.35) : hexToRgba(palette.background, 0.25);
      ctx.fillRect(laneEndX - sqSize * 2 + c * sqSize, fy, sqSize, Math.min(sqSize, finBot - fy));
    }
  }

  const lanes = [
    { tag: 'P1', name: isEn ? 'PLAYER 1' : 'OYUNCU 1', val: p1Target, frac: p1Frac, col: palette.accent, lead: p1Target >= p2Target },
    { tag: 'P2', name: isEn ? 'PLAYER 2' : 'OYUNCU 2', val: p2Target, frac: p2Frac, col: sem.cyan, lead: p2Target > p1Target },
  ];

  const laneGap = isPortrait ? 36 : 38;
  const laneBlockH = (finBot - finTop - laneGap) / 2;

  lanes.forEach((lane, idx) => {
    const lp = easeOutQuint(progress(localTime, 0.14 + idx * 0.1, 0.7));
    const ly = finTop + idx * (laneBlockH + laneGap);
    const midY = ly + laneBlockH * 0.56;
    const barH = Math.min(62, Math.max(42, laneBlockH * 0.44));
    const fillW = Math.max(18, (laneW - sqSize * 2) * lane.frac * (1 + Math.sin(anim.holdT * 3 + idx) * 0.008));

    ctx.save();
    ctx.globalAlpha *= lp;

    // Avatar badge left
    const avR = safeArcRadius(isPortrait ? 32 : 40);
    const avX = padX + (isPortrait ? 52 : 70);
    ctx.beginPath();
    ctx.arc(avX, midY, avR, 0, Math.PI * 2);
    ctx.fillStyle = lane.col;
    ctx.shadowColor = hexToRgba(lane.col, 0.45);
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.font = `900 ${isPortrait ? 22 : 26}px ${FONT_DISPLAY}`;
    ctx.fillStyle = getContrastText(lane.col);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lane.tag, avX, midY + 1);

    // Name & score above bar
    ctx.font = `800 ${isPortrait ? 17 : 19}px ${FONT_DISPLAY}`;
    ctx.fillStyle = lane.lead ? palette.text : palette.muted;
    ctx.textAlign = 'left';
    ctx.fillText(lane.name, laneStartX, midY - barH / 2 - 20);

    if (lane.lead) {
      drawUnitPill(ctx, isEn ? 'LEADING' : 'ÖNDE', laneStartX + 148, midY - barH / 2 - 20, 96, lane.col, palette, {
        filled: true,
        fontSize: 12,
        height: 24,
        align: 'left',
      });
    }

    ctx.font = `900 ${isPortrait ? 24 : 28}px ${FONT_MONO}`;
    ctx.fillStyle = lane.lead ? lane.col : palette.text;
    ctx.textAlign = 'right';
    ctx.fillText(fmtStat(scene, lane.val * anim.countP), laneEndX - sqSize * 2 - 8, midY - barH / 2 - 20);

    // Track groove
    drawSafeRoundRect(ctx, laneStartX, midY - barH / 2, laneW - sqSize * 2, barH, barH / 2);
    ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.09 : 0.1);
    ctx.fill();

    // Glossy lane bar
    const g = ctx.createLinearGradient(laneStartX, midY, laneStartX + fillW, midY);
    g.addColorStop(0, mixHex(lane.col, '#000000', 0.18));
    g.addColorStop(0.8, lane.col);
    g.addColorStop(1, mixHex(lane.col, '#FFFFFF', 0.3));
    drawSafeRoundRect(ctx, laneStartX, midY - barH / 2, fillW, barH, barH / 2);
    ctx.fillStyle = g;
    ctx.fill();

    // Leading glow spark
    ctx.beginPath();
    ctx.arc(laneStartX + fillW - barH * 0.42, midY, safeArcRadius(barH * 0.24), 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();
  });

  ctx.restore();
}

/* ============================================================================
 *  16. SEVİYE / XP BARI — Gaming HUD Shield & Segmented XP Track
 * ========================================================================== */
function statXpLevelBar(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'radial', palette.accent);

  const padX = isPortrait ? width * 0.07 : width * 0.08;
  const cardW = width - padX * 2;
  const cardH = isPortrait ? 380 : 320;
  const usableH = anim.safeBottom - height * 0.08;
  const cardY = height * 0.08 + usableH * 0.5 - cardH * 0.5 - (isPortrait ? 30 : 20);
  const xpPct = clamp(scene.barProgress / 100);
  const curPct = xpPct * anim.countP;
  const leveledUp = xpPct >= 0.99 && anim.countP > 0.94;
  const pop = easeOutBack(progress(localTime, 0, 0.7), 1.15);

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(width / 2, cardY + cardH / 2 + anim.exitLift);
  ctx.scale(pop * anim.exitScale, pop * anim.exitScale);
  ctx.translate(-width / 2, -(cardY + cardH / 2));

  drawStatSurface(ctx, padX, cardY, cardW, cardH, 30, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.1,
    borderColor: leveledUp ? sem.gold : palette.accent,
    borderAlpha: leveledUp ? 0.72 : 0.44,
    borderWidth: 2.4,
    elevation: 1.45,
  });
  drawBorderBeam(ctx, padX, cardY, cardW, cardH, 30, anim.holdT * 0.16, leveledUp ? sem.gold : palette.accent, 2.8);

  // Hexagonal level shield
  const shCx = isPortrait ? width / 2 : padX + 106;
  const shCy = isPortrait ? cardY + 96 : cardY + cardH * 0.5;
  const shR = safeArcRadius(isPortrait ? 58 : 66);

  if (leveledUp) {
    const ringPulse = (anim.holdT * 0.85) % 1;
    ctx.beginPath();
    ctx.arc(shCx, shCy, safeArcRadius(shR * (1 + ringPulse * 0.65)), 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(sem.gold, (1 - ringPulse) * 0.65);
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  ctx.save();
  ctx.translate(shCx, shCy);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 - Math.PI / 2;
    const px = Math.cos(a) * shR;
    const py = Math.sin(a) * shR;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const shG = ctx.createLinearGradient(-shR, -shR, shR, shR);
  shG.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.25));
  shG.addColorStop(1, mixHex(palette.accent, '#0F172A', 0.25));
  ctx.shadowColor = hexToRgba(palette.accent, 0.55);
  ctx.shadowBlur = 20;
  ctx.fillStyle = shG;
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.shadowBlur = 0;

  const isEn = sctx.outputLanguage === 'en';
  ctx.font = `800 13px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(isEn ? 'LEVEL' : 'SEVİYE', 0, -shR * 0.3);
  ctx.font = `900 ${Math.round(shR * 0.66)}px ${FONT_MONO}`;
  const lvlNum = Math.round(scene.value * anim.countP);
  ctx.fillText(String(lvlNum), 0, shR * 0.14);
  ctx.restore();

  // XP bar & title region
  const contentX = isPortrait ? padX + 36 : padX + 206;
  const contentW = isPortrait ? cardW - 72 : cardW - 252;
  const barY = isPortrait ? cardY + 266 : cardY + cardH * 0.58;
  const barH = 44;

  // Label row
  ctx.font = `800 ${isPortrait ? 24 : 30}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(scene.title || (isEn ? 'XP PROGRESS' : 'XP İLERLEMESİ'), contentX, barY - 22, contentW * 0.68);

  ctx.font = `900 ${isPortrait ? 26 : 32}px ${FONT_MONO}`;
  ctx.fillStyle = leveledUp ? sem.gold : palette.accent;
  ctx.textAlign = 'right';
  ctx.fillText(`%${formatTurkishNumber(curPct * 100, 0)}`, contentX + contentW, barY - 22);

  // Track groove
  drawSafeRoundRect(ctx, contentX, barY, contentW, barH, 16);
  ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.12);
  ctx.fill();

  // Filled XP bar
  const fillW = Math.max(12, contentW * curPct);
  const xpGrad = ctx.createLinearGradient(contentX, barY, contentX + fillW, barY);
  xpGrad.addColorStop(0, mixHex(palette.accent, '#000000', 0.1));
  xpGrad.addColorStop(0.65, palette.accent);
  xpGrad.addColorStop(1, leveledUp ? sem.gold : mixHex(palette.accent, '#FFFFFF', 0.35));
  ctx.save();
  ctx.shadowColor = hexToRgba(leveledUp ? sem.gold : palette.accent, 0.55);
  ctx.shadowBlur = 18;
  drawSafeRoundRect(ctx, contentX, barY, fillW, barH, 16);
  ctx.fillStyle = xpGrad;
  ctx.fill();
  ctx.restore();

  // Segment divider ticks
  ctx.strokeStyle = hexToRgba(palette.card, 0.48);
  ctx.lineWidth = 2.5;
  for (let i = 1; i < 10; i++) {
    const tx = contentX + (contentW * i) / 10;
    ctx.beginPath();
    ctx.moveTo(tx, barY + 4);
    ctx.lineTo(tx, barY + barH - 4);
    ctx.stroke();
  }

  // Leading spark flare
  drawSparkle(ctx, contentX + fillW, barY + barH / 2, 16, '#FFFFFF', anim.holdT * 2.4, 0.95);
  drawDiagonalSheen(ctx, contentX, barY, fillW, barH, 16, ((anim.holdT * 0.52) % 1.5) - 0.1, '#FFFFFF', 0.38);

  // Bottom status pills
  ctx.font = `700 ${isPortrait ? 16 : 17}px ${FONT_BODY}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(scene.subtitle || fmtStat(scene, scene.value * anim.countP), contentX, barY + barH + 18, contentW * 0.65);

  if (scene.unitLabel || leveledUp) {
    drawUnitPill(
      ctx,
      leveledUp ? (isEn ? 'LEVEL UP!' : 'SEVİYE ATLADIN!') : scene.unitLabel,
      contentX + contentW,
      barY + barH + 28,
      240,
      leveledUp ? sem.gold : palette.accent,
      palette,
      { align: 'right', filled: leveledUp, fontSize: 13, height: 28 }
    );
  }

  ctx.restore();
}

/* ============================================================================
 *  17. HEDEF TAMAMLAMA — Executive Goal Ring, Delta & Target Pin
 * ========================================================================== */
function statGoalCompletionPct(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  const goalPct = clamp(scene.barProgress / 100);
  const curPct = goalPct * anim.countP;
  const done = goalPct >= 0.995;
  const tone = done ? sem.emerald : palette.accent;
  drawStatAtmosphere(sctx, 'grid', tone);

  const padX = isPortrait ? width * 0.075 : width * 0.08;
  const cardW = width - padX * 2;
  const cardH = isPortrait ? 520 : 390;
  const usableH = anim.safeBottom - height * 0.08;
  const cardY = height * 0.08 + usableH * 0.5 - cardH * 0.5 - 12;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawStatSurface(ctx, padX, cardY, cardW, cardH, 32, palette, {
    tintColor: tone,
    tintAlpha: 0.08,
    borderColor: tone,
    borderAlpha: 0.44,
    borderWidth: 2,
    elevation: 1.35,
  });

  // Mini radial ring
  const ringR = safeArcRadius(isPortrait ? 86 : 104);
  const ringCx = isPortrait ? width / 2 : padX + 162;
  const ringCy = isPortrait ? cardY + 128 : cardY + cardH * 0.42;

  ctx.beginPath();
  ctx.arc(ringCx, ringCy, ringR, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.11);
  ctx.lineWidth = 18;
  ctx.stroke();

  if (curPct > 0.004) {
    ctx.save();
    ctx.shadowColor = hexToRgba(tone, 0.5);
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(ringCx, ringCy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * curPct);
    ctx.strokeStyle = tone;
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  ctx.font = `900 ${Math.round(ringR * 0.52)}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`%${Math.round(curPct * 100)}`, ringCx, ringCy);

  // Text stats beside/below ring
  const tx = isPortrait ? width / 2 : padX + 318;
  const tw = isPortrait ? cardW - 64 : cardW - 368;
  const align: CanvasTextAlign = isPortrait ? 'center' : 'left';
  const infoY = isPortrait ? cardY + 250 : cardY + 62;

  const isEn = sctx.outputLanguage === 'en';
  drawUnitPill(
    ctx,
    done ? (isEn ? 'GOAL REACHED!' : 'HEDEF TAMAM!') : `${isEn ? 'TARGET' : 'HEDEF'} · ${scene.unitLabel || (isEn ? 'PROGRESS' : 'İLERLEME')}`,
    tx,
    infoY,
    tw,
    tone,
    palette,
    {
      align: isPortrait ? 'center' : 'left',
      filled: done,
      dot: !done,
      fontSize: 15,
    }
  );

  const valStr = fmtStat(scene, scene.value * anim.countP);
  const vl = fitTextLayout(ctx, valStr, tw, isPortrait ? 76 : 86, 32, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, vl, tx, infoY + (isPortrait ? 66 : 74), align, 'middle');

  const remPct = Math.max(0, Math.round((1 - goalPct) * 100));
  ctx.font = `700 ${isPortrait ? 20 : 21}px ${FONT_BODY}`;
  ctx.fillStyle = done ? sem.emerald : palette.muted;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(
    done
      ? (scene.subtitle || (isEn ? 'All goals reached' : 'Tüm hedeflere ulaşıldı'))
      : `${isEn ? 'REMAINING' : 'KALAN'}: ${remPct}% · ${scene.title || ''}`.trim(),
    tx,
    infoY + (isPortrait ? 128 : 142),
    tw
  );

  // Full-width bottom progress bar with target marker pin
  const barX = padX + (isPortrait ? 38 : 54);
  const barW = cardW - (isPortrait ? 76 : 108);
  const barY = cardY + cardH - 72;
  const barH = 22;

  drawSafeRoundRect(ctx, barX, barY, barW, barH, barH / 2);
  ctx.fillStyle = hexToRgba(palette.text, anim.isLight ? 0.1 : 0.11);
  ctx.fill();

  const fillW = Math.max(8, barW * curPct);
  drawSafeRoundRect(ctx, barX, barY, fillW, barH, barH / 2);
  ctx.fillStyle = tone;
  ctx.fill();
  drawDiagonalSheen(ctx, barX, barY, fillW, barH, barH / 2, ((anim.holdT * 0.44) % 1.7) - 0.1, '#FFFFFF', 0.34);

  // Target pin flag at end
  const pinX = barX + barW;
  ctx.strokeStyle = palette.text;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(pinX, barY - 22);
  ctx.lineTo(pinX, barY + barH + 8);
  ctx.stroke();
  ctx.fillStyle = tone;
  ctx.beginPath();
  ctx.moveTo(pinX, barY - 22);
  ctx.lineTo(pinX - 18, barY - 14);
  ctx.lineTo(pinX, barY - 6);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

/* ============================================================================
 *  18. CANLI SAYAÇ AKIŞI — Broadcast Live Ticker with Rising Sparkline
 * ========================================================================== */
function statLiveViewsTicker(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'grid', sem.crimson);

  const padX = isPortrait ? width * 0.075 : width * 0.085;
  const cardW = Math.min(isPortrait ? width - padX * 2 : 980, width - padX * 2);
  const cardX = width / 2 - cardW / 2;
  const cardH = isPortrait ? 430 : 380;
  const usableH = anim.safeBottom - height * 0.08;
  const cardY = height * 0.08 + usableH * 0.5 - cardH * 0.5 - 12;

  const liveTick = localTime > 1.4 ? Math.floor((localTime - 1.4) * 1.35) : 0;
  const displayVal = scene.value * anim.countP + (scene.decimals === 0 ? liveTick : liveTick * 0.1);
  const livePulse = 0.35 + 0.65 * Math.abs(Math.sin(anim.holdT * 3.8));

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  drawStatSurface(ctx, cardX, cardY, cardW, cardH, 32, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.07,
    borderColor: palette.accent,
    borderAlpha: 0.38,
    borderWidth: 2,
    elevation: 1.45,
  });
  drawBorderBeam(ctx, cardX, cardY, cardW, cardH, 32, anim.holdT * 0.14, sem.crimson, 2.4);

  // Subtle clipped rising sparkline inside lower interior of card
  ctx.save();
  drawSafeRoundRect(ctx, cardX, cardY, cardW, cardH, 32);
  ctx.clip();
  const spPoints = 18;
  const baseLineY = cardY + cardH - 18;
  const ampH = cardH * 0.34;
  ctx.beginPath();
  ctx.moveTo(cardX, cardY + cardH);
  let lastSx = cardX;
  let lastSy = baseLineY;
  for (let i = 0; i <= spPoints; i++) {
    const t = i / spPoints;
    const sx = cardX + cardW * t;
    const wave = Math.sin(t * 9 + anim.holdT * 1.8) * 10 + Math.cos(t * 5 - anim.holdT * 1.1) * 7;
    const sy = baseLineY - ampH * Math.pow(t, 1.35) * anim.countP + wave * 0.55;
    ctx.lineTo(sx, sy);
    lastSx = sx;
    lastSy = sy;
  }
  ctx.lineTo(cardX + cardW, cardY + cardH);
  ctx.closePath();
  const spG = ctx.createLinearGradient(cardX, baseLineY - ampH, cardX, cardY + cardH);
  spG.addColorStop(0, hexToRgba(palette.accent, anim.isLight ? 0.2 : 0.26));
  spG.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.fillStyle = spG;
  ctx.fill();

  ctx.beginPath();
  for (let i = 0; i <= spPoints; i++) {
    const t = i / spPoints;
    const sx = cardX + cardW * t;
    const wave = Math.sin(t * 9 + anim.holdT * 1.8) * 10 + Math.cos(t * 5 - anim.holdT * 1.1) * 7;
    const sy = baseLineY - ampH * Math.pow(t, 1.35) * anim.countP + wave * 0.55;
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.strokeStyle = hexToRgba(palette.accent, 0.72);
  ctx.lineWidth = 3.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(lastSx - 12, lastSy, safeArcRadius(7 + livePulse * 3), 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(palette.accent, 0.3);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(lastSx - 12, lastSy, safeArcRadius(5), 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.restore();

  // Top broadcast live badge
  const liveX = cardX + 36;
  const liveY = cardY + 46;
  drawUnitPill(ctx, sctx.outputLanguage === 'en' ? 'LIVE' : 'CANLI', liveX, liveY, 130, sem.crimson, palette, {
    align: 'left',
    filled: true,
    dot: true,
    dotColor: hexToRgba('#FFFFFF', livePulse),
    fontSize: 14,
  });

  if (scene.unitLabel) {
    drawUnitPill(ctx, scene.unitLabel, cardX + cardW - 36, liveY, cardW * 0.52, palette.accent, palette, {
      align: 'right',
      fontSize: 14,
    });
  }

  // Hero ticker digits
  const valStr = fmtStat(scene, displayVal);
  const vl = fitTextLayout(ctx, valStr, cardW - 88, isPortrait ? 112 : 126, 42, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, vl, width / 2, cardY + cardH * 0.45, 'center', 'middle');

  // Floating +1 tick pill after lock
  if (localTime > 1.4) {
    const tickCycle = ((localTime - 1.4) * 1.35) % 1;
    const tAlpha = Math.sin(tickCycle * Math.PI);
    ctx.save();
    ctx.globalAlpha *= tAlpha;
    ctx.font = `800 24px ${FONT_MONO}`;
    ctx.fillStyle = sem.emerald;
    ctx.textAlign = 'center';
    ctx.fillText('+1', width / 2 + Math.min(cardW * 0.34, 240), cardY + cardH * 0.3 - tickCycle * 26);
    ctx.restore();
  }

  // Caption below card
  drawStatHeader(
    sctx,
    anim,
    scene.title,
    scene.subtitle,
    width / 2,
    cardY + cardH + (isPortrait ? 44 : 32),
    width - padX * 2,
    'center',
    { titleMaxSize: isPortrait ? 46 : 42, subtitleMaxSize: isPortrait ? 23 : 20 }
  );

  ctx.restore();
}

/* ============================================================================
 *  19. KAZANMA / KAYBETME — Gap-Separated Dual-Segment Donut & Legend Cards
 * ========================================================================== */
function statWinLossDonut(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawStatAtmosphere(sctx, 'radial', sem.emerald);

  const winPct = clamp(scene.barProgress, 0, 100);
  const lossPct = Math.max(0, 100 - winPct);
  const winFrac = (winPct / 100) * anim.countP;
  const lossFrac = (lossPct / 100) * anim.countP;
  const gapAngle = winFrac > 0.02 && lossFrac > 0.02 ? 0.065 : 0;

  const padX = isPortrait ? width * 0.075 : width * 0.08;
  const usableH = anim.safeBottom - height * 0.08;
  const r = safeArcRadius(isPortrait ? Math.min(width * 0.31, usableH * 0.22) : Math.min(height * 0.3, width * 0.19));
  const ringCx = isPortrait ? width * 0.5 : width * 0.32;
  const ringCy = isPortrait ? height * 0.08 + usableH * 0.31 : height * 0.08 + usableH * 0.48;
  const thick = Math.max(26, r * 0.23);

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(0, anim.exitLift);

  const pop = easeOutBack(progress(localTime, 0, 0.72), 1.15);
  ctx.save();
  ctx.translate(ringCx, ringCy);
  ctx.scale(pop * anim.exitScale, pop * anim.exitScale);

  // Subtle recessed inner disc
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(r - thick * 0.65), 0, Math.PI * 2);
  ctx.fillStyle = palette.card;
  ctx.fill();

  // Base subtle ring
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(palette.text, anim.isLight ? 0.08 : 0.09);
  ctx.lineWidth = thick;
  ctx.stroke();

  const startA = -Math.PI / 2;
  if (winFrac > 0.005) {
    const a0 = startA + gapAngle / 2;
    const a1 = startA + Math.PI * 2 * winFrac - gapAngle / 2;
    if (a1 > a0) {
      ctx.save();
      ctx.shadowColor = hexToRgba(sem.emerald, 0.45);
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(0, 0, r, a0, a1);
      ctx.strokeStyle = sem.emerald;
      ctx.lineWidth = thick;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }
  }
  if (lossFrac > 0.005) {
    const b0 = startA + Math.PI * 2 * winFrac + gapAngle / 2;
    const b1 = startA + Math.PI * 2 * (winFrac + lossFrac) - gapAngle / 2;
    if (b1 > b0) {
      ctx.save();
      ctx.shadowColor = hexToRgba(sem.crimson, 0.38);
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(0, 0, r, b0, b1);
      ctx.strokeStyle = sem.crimson;
      ctx.lineWidth = thick;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }
  }

  // Centered win rate percentage
  const winDisplay = `%${Math.round(winPct * anim.countP)}`;
  const vl = fitTextLayout(ctx, winDisplay, r * 1.24, r * 0.56, 30, {
    weight: 900,
    family: FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, vl, 0, -14, 'center', 'middle');
  ctx.font = `800 ${Math.max(13, Math.round(r * 0.095))}px ${FONT_DISPLAY}`;
  ctx.fillStyle = sem.emerald;
  ctx.textAlign = 'center';
  ctx.fillText(safeUpperTr(scene.unitLabel || 'KAZANMA ORANI'), 0, r * 0.32, r * 1.25);
  ctx.restore();

  // Legend cards (non-overlapping on both 16:9 and 9:16)
  const legendItems = [
    { label: 'KAZANMA', pct: `%${Math.round(winPct * anim.countP)}`, col: sem.emerald },
    { label: 'KAYIP', pct: `%${Math.round(lossPct * anim.countP)}`, col: sem.crimson },
  ];

  if (isPortrait) {
    const capY = ringCy + r + 52;
    const afterCap = drawStatHeader(sctx, anim, scene.title, scene.subtitle, width * 0.5, capY, width - padX * 2, 'center', {
      titleMaxSize: 44,
      subtitleMaxSize: 22,
    });
    const lGap = 18;
    const lw = (width - padX * 2 - lGap) / 2;
    const lh = 120;
    const ly = Math.min(anim.safeBottom - lh - 22, afterCap + 26);
    legendItems.forEach((it, idx) => {
      const lx = padX + idx * (lw + lGap);
      drawStatSurface(ctx, lx, ly, lw, lh, 22, palette, {
        tintColor: it.col,
        tintAlpha: 0.1,
        borderColor: it.col,
        borderAlpha: 0.44,
        borderWidth: 2,
      });
      drawUnitPill(ctx, it.label, lx + lw / 2, ly + 36, lw - 24, it.col, palette, {
        dot: true,
        fontSize: 14,
        height: 28,
      });
      ctx.font = `900 42px ${FONT_MONO}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(it.pct, lx + lw / 2, ly + 82);
    });
  } else {
    const rightX = width * 0.54;
    const rightW = width - padX - rightX;
    const afterCap = drawStatHeader(sctx, anim, scene.title, scene.subtitle, rightX, ringCy - 170, rightW, 'left', {
      showAccentBar: true,
      titleMaxSize: 52,
      subtitleMaxSize: 23,
    });

    const lh = 104;
    let ly = afterCap + 28;
    legendItems.forEach((it) => {
      drawStatSurface(ctx, rightX, ly, rightW, lh, 22, palette, {
        tintColor: it.col,
        tintAlpha: 0.1,
        borderColor: it.col,
        borderAlpha: 0.44,
        borderWidth: 2,
      });
      // Left indicator dot & label
      ctx.beginPath();
      ctx.arc(rightX + 34, ly + lh / 2, safeArcRadius(11), 0, Math.PI * 2);
      ctx.fillStyle = it.col;
      ctx.fill();

      ctx.font = `800 22px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(it.label, rightX + 60, ly + lh / 2);

      ctx.font = `900 44px ${FONT_MONO}`;
      ctx.fillStyle = it.col;
      ctx.textAlign = 'right';
      ctx.fillText(it.pct, rightX + rightW - 30, ly + lh / 2);
      ly += lh + 18;
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  20. BEDAVA / TASARRUF — High-Impact Deal Tag & Metallic Ribbon Sheen
 * ========================================================================== */
function statFreeSavingsBadge(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait, localTime } = sctx;
  const anim = getStatAnimState(sctx);
  const sem = getSemanticColors(palette);
  const isFree = scene.value === 0;
  const dealCol = isFree ? sem.emerald : mixHex(sem.gold, palette.accent, 0.35);
  drawStatAtmosphere(sctx, 'radial', dealCol);

  const cx = width * 0.5;
  const usableH = anim.safeBottom - height * 0.08;
  const cardW = Math.min(isPortrait ? width * 0.86 : 860, width - 90);
  const cardH = isPortrait ? 450 : 380;
  const cy = height * 0.08 + usableH * 0.48 - (isPortrait ? 20 : 12);
  const cardX = cx - cardW / 2;
  const cardY = cy - cardH / 2;
  const pop = easeOutBack(progress(localTime, 0, 0.65), 1.28);
  const pulse = 1 + Math.sin(anim.holdT * 2.8) * 0.015;

  ctx.save();
  ctx.globalAlpha = anim.masterAlpha;
  ctx.translate(cx, cy + anim.exitLift);
  ctx.scale(pop * anim.exitScale * pulse, pop * anim.exitScale * pulse);
  ctx.translate(-cx, -cy);

  drawStatSurface(ctx, cardX, cardY, cardW, cardH, 36, palette, {
    tintColor: dealCol,
    tintAlpha: 0.14,
    borderColor: dealCol,
    borderAlpha: 0.68,
    borderWidth: 3,
    elevation: 1.6,
  });
  drawBorderBeam(ctx, cardX, cardY, cardW, cardH, 36, anim.holdT * 0.18, dealCol, 3.2);

  // Diagonal promotional corner ribbon
  ctx.save();
  drawSafeRoundRect(ctx, cardX, cardY, cardW, cardH, 36);
  ctx.clip();
  ctx.save();
  ctx.translate(cardX + cardW - 64, cardY + 52);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = dealCol;
  ctx.fillRect(-130, -22, 260, 44);
  ctx.font = `900 16px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(dealCol);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(isFree ? 'FIRSAT' : 'TASARRUF', 0, 1);
  ctx.restore();

  // Metallic shimmer across card
  const sheenP = ((anim.holdT * 0.44) % 1.6) - 0.15;
  drawDiagonalSheen(ctx, cardX, cardY, cardW, cardH, 36, sheenP, '#FFFFFF', anim.isLight ? 0.42 : 0.2);
  ctx.restore();

  // Punched price-tag decorative circle left
  ctx.beginPath();
  ctx.arc(cardX + 46, cardY + 46, safeArcRadius(14), 0, Math.PI * 2);
  ctx.fillStyle = palette.background;
  ctx.fill();
  ctx.strokeStyle = hexToRgba(dealCol, 0.72);
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Top badge
  drawUnitPill(ctx, scene.unitLabel || (isFree ? 'ÜCRETSİZ ERİŞİM' : 'BÜYÜK AVANTAJ'), cx, cardY + 68, cardW * 0.68, dealCol, palette, {
    dot: true,
    fontSize: 16,
  });

  // Main giant readout
  const mainLabel = isFree ? 'BEDAVA' : fmtStat(scene, scene.value * anim.countP);
  const vl = fitTextLayout(ctx, mainLabel, cardW - 88, isPortrait ? 132 : 148, 48, {
    weight: 900,
    family: isFree ? FONT_DISPLAY : FONT_MONO,
    maxLines: 1,
  });
  ctx.fillStyle = isFree ? dealCol : palette.text;
  drawFittedLines(ctx, vl, cx, cy - 12, 'center', 'middle');

  // Crisp caption inside lower band
  ctx.font = `800 ${isPortrait ? 30 : 32}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(scene.title || (isFree ? 'TAMAMEN ÜCRETSİZ' : 'CİDDİ TASARRUF'), cx, cardY + cardH - 102, cardW - 84);

  if (scene.subtitle) {
    ctx.font = `600 ${isPortrait ? 21 : 21}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(scene.subtitle, cx, cardY + cardH - 58, cardW - 84);
  }

  // Corner sparkles
  drawSparkle(ctx, cardX - 18, cardY + 24, 18, dealCol, anim.holdT * 1.4, 0.92);
  drawSparkle(ctx, cardX + cardW + 20, cardY + cardH - 36, 20, '#FFFFFF', -anim.holdT * 1.8, 0.9);
  drawSparkle(ctx, cardX + 24, cardY + cardH + 16, 14, dealCol, anim.holdT * 2.1, 0.85);

  ctx.restore();
}
