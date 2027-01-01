import { ListItem, ListScene, ThemePalette } from '../../types';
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
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  easeOutQuint,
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
import { renderListProTemplate } from './listProTemplates';
import { renderListStudioTemplate } from './listStudioTemplates';

/* ============================================================================
 *  MOTION GRAPHICS HELPERS (scoped exclusively to Madde / Sıralama / Liste)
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
  amber: string;
  orange: string;
  gold: string;
  cyan: string;
  silver: string;
  bronze: string;
}

function getSemanticColors(palette: ThemePalette): SemanticColors {
  const light = isLightPalette(palette);
  return {
    emerald: light ? '#059669' : '#10B981',
    emeraldSoft: light ? '#10B981' : '#34D399',
    crimson: light ? '#DC2626' : '#EF4444',
    amber: light ? '#D97706' : '#F59E0B',
    orange: light ? '#EA580C' : '#F97316',
    gold: light ? '#CA8A04' : '#FBBF24',
    cyan: light ? '#0284C7' : '#38BDF8',
    silver: light ? '#64748B' : '#CBD5E1',
    bronze: light ? '#B45309' : '#F59E0B',
  };
}

function getStaggerExit(exitRaw: number, index: number, total: number, reverse = false): number {
  if (exitRaw <= 0) return 0;
  if (total <= 1) return easeInCubic(exitRaw);
  const order = reverse ? total - 1 - index : index;
  const delay = (order / Math.max(1, total - 1)) * 0.34;
  return easeInCubic(clamp((exitRaw - delay) / (1 - 0.34)));
}

function getCycleFloat(sctx: SceneRenderContext, n: number, _speed = 0.78): number {
  if (n <= 1) return 0;
  const holdStart = Math.min(0.85, sctx.duration * 0.14);
  const elapsed = Math.max(0, sctx.localTime - holdStart);
  const activeSpan = Math.max(1.0, sctx.duration - holdStart - sctx.duration * 0.22);
  const sweepDur = Math.min(activeSpan, Math.max(1.1, (n - 1) * 0.62));
  const t = clamp(elapsed / sweepDur);
  return easeInOutCubic(t) * (n - 1);
}

function getFocusWeight(cyclePos: number, index: number, total: number): number {
  if (total <= 1) return 1;
  const d = Math.abs(cyclePos - index);
  return Math.max(0, 1 - d * 1.35);
}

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
  lineHeightMult = 1.15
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

function drawFittedTextCenteredY(
  ctx: CanvasRenderingContext2D,
  fit: FittedText,
  x: number,
  midY: number,
  color: string,
  weight: number,
  fontFamily: string,
  align: CanvasTextAlign = 'left'
): void {
  if (fit.lines.length === 0) return;
  ctx.font = `${weight} ${fit.fontSize}px ${fontFamily}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const startY = midY - ((fit.lines.length - 1) * fit.lineHeight) / 2;
  fit.lines.forEach((line, i) => {
    ctx.fillText(line, x, startY + i * fit.lineHeight);
  });
}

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
  if (alpha <= 0.005 || w < 36 || h < 24) return;
  const bandW = Math.max(64, w * 0.28);
  const cx = x - bandW + (((sheenT % 1) + 1) % 1) * (w + bandW * 2);
  ctx.save();
  drawSafeRoundRect(ctx, x, y, w, h, r);
  ctx.clip();
  const grad = ctx.createLinearGradient(cx - bandW * 0.5, y, cx + bandW * 0.5, y + h);
  grad.addColorStop(0, hexToRgba(color, 0));
  grad.addColorStop(0.5, hexToRgba(color, alpha));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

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
  const segLen = Math.max(42, perim * 0.22);
  const offset = -(((phase01 % 1) + 1) % 1) * perim;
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

function drawRowSurface(
  ctx: CanvasRenderingContext2D,
  palette: ThemePalette,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  focus: number,
  accentColor?: string
): void {
  const light = isLightPalette(palette);
  const ac = accentColor || palette.accent;
  ctx.save();
  ctx.shadowColor = hexToRgba(focus > 0.3 ? ac : '#000000', light ? 0.08 + focus * 0.08 : 0.32 + focus * 0.16);
  ctx.shadowBlur = 16 + focus * 14;
  ctx.shadowOffsetY = 6 + focus * 4;
  const g = ctx.createLinearGradient(x, y, x + w * 0.7, y + h);
  g.addColorStop(0, mixHex(palette.card, '#FFFFFF', light ? 0.08 : 0.03 + focus * 0.04));
  g.addColorStop(1, light ? mixHex(palette.card, palette.background, 0.3) : mixHex(palette.card, '#05070B', 0.28));
  ctx.fillStyle = g;
  drawSafeRoundRect(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.restore();

  // Top hairline bevel
  ctx.save();
  drawSafeRoundRect(ctx, x, y, w, h, r);
  ctx.clip();
  const topBev = ctx.createLinearGradient(x, y, x + w, y);
  topBev.addColorStop(0, 'rgba(255,255,255,0)');
  topBev.addColorStop(0.5, hexToRgba('#FFFFFF', light ? 0.55 : 0.16 + focus * 0.14));
  topBev.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.strokeStyle = topBev;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x + r, y + 1);
  ctx.lineTo(x + w - r, y + 1);
  ctx.stroke();
  ctx.restore();

  // Outer rim
  ctx.strokeStyle =
    focus > 0.22
      ? hexToRgba(ac, 0.26 + focus * 0.55)
      : hexToRgba(light ? '#0F172A' : '#FFFFFF', light ? 0.09 : 0.09);
  ctx.lineWidth = focus > 0.45 ? 2.2 : 1.3;
  drawSafeRoundRect(ctx, x, y, w, h, r);
  ctx.stroke();
}

function drawValuePill(
  ctx: CanvasRenderingContext2D,
  text: string,
  rightX: number,
  midY: number,
  color: string,
  maxW: number,
  height = 36,
  filled = false
): number {
  const clean = (text || '').trim();
  if (!clean) return 0;
  const fSize = Math.max(13, Math.min(20, Math.round(height * 0.52)));
  ctx.font = `700 ${fSize}px ${FONT_MONO}`;
  const pw = Math.min(maxW, Math.max(66, ctx.measureText(clean).width + 26));
  const px = rightX - pw;
  const py = midY - height / 2;
  ctx.fillStyle = filled ? color : hexToRgba(color, 0.15);
  drawSafeRoundRect(ctx, px, py, pw, height, Math.min(12, height / 2));
  ctx.fill();
  if (!filled) {
    ctx.strokeStyle = hexToRgba(color, 0.4);
    ctx.lineWidth = 1.25;
    drawSafeRoundRect(ctx, px, py, pw, height, Math.min(12, height / 2));
    ctx.stroke();
  }
  ctx.fillStyle = filled ? getContrastText(color) : color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, px + pw / 2, midY + 1, pw - 14);
  return pw;
}

function drawListAtmosphere(
  sctx: SceneRenderContext,
  variant: 'grid' | 'radial' | 'minimal',
  extraAccent?: string
): void {
  drawStudioBackground(sctx, variant);
  const { ctx, width, height, palette, globalTime } = sctx;
  const light = isLightPalette(palette);
  const ac = extraAccent || palette.accent;
  const gx = width * (0.84 + Math.cos(globalTime * 0.25) * 0.05);
  const gy = height * (0.78 + Math.sin(globalTime * 0.2) * 0.04);
  const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(width, height) * 0.46);
  grad.addColorStop(0, hexToRgba(ac, light ? 0.06 : 0.1));
  grad.addColorStop(1, hexToRgba(ac, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

function drawListHeader(
  scene: ListScene,
  sctx: SceneRenderContext,
  options?: { center?: boolean; kicker?: string; kickerColor?: string; topPad?: number }
): number {
  const { ctx, width, palette, isPortrait, phase } = sctx;
  const light = isLightPalette(palette);
  const center = options?.center ?? isPortrait;
  const padX = isPortrait ? 64 : 112;
  const maxW = width - padX * 2;
  const top = options?.topPad ?? (isPortrait ? 104 : 62);
  const enterP = easeOutQuint(progress(sctx.localTime, 0, 0.5));
  const exitP = phase.exitEased;

  ctx.save();
  ctx.globalAlpha = clamp(enterP * 1.35) * (1 - exitP);
  ctx.translate(0, (1 - enterP) * -18 - exitP * 14);

  let y = top;
  if (options?.kicker) {
    const kColor = options.kickerColor || palette.accent;
    const kText = safeUpperTr(options.kicker);
    const kSize = isPortrait ? 17 : 15;
    ctx.font = `700 ${kSize}px ${FONT_MONO}`;
    const kw = Math.min(maxW, Math.max(106, ctx.measureText(kText).width + 38));
    const kh = isPortrait ? 33 : 29;
    const kx = center ? (width - kw) / 2 : padX;

    ctx.fillStyle = hexToRgba(kColor, light ? 0.13 : 0.18);
    drawSafeRoundRect(ctx, kx, y, kw, kh, kh / 2);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(kColor, light ? 0.34 : 0.45);
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.fillStyle = kColor;
    ctx.beginPath();
    ctx.arc(kx + 16, y + kh / 2, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = light ? mixHex(kColor, '#0F172A', 0.25) : kColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(kText, kx + 28, y + kh / 2 + 0.5);
    y += kh + (isPortrait ? 12 : 9);
  }

  const tStart = isPortrait ? 52 : 48;
  const tFit = fitTextLayout(
    ctx,
    scene.title || 'Sıralama & Liste',
    center ? maxW : maxW * 0.92,
    tStart * 2.25,
    tStart,
    isPortrait ? 28 : 26,
    800,
    FONT_DISPLAY,
    2,
    1.1
  );
  ctx.font = `800 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const th = drawSceneText(
    sctx,
    scene.title || 'Sıralama & Liste',
    center ? width / 2 : padX,
    y,
    center ? maxW : maxW * 0.92,
    tFit.lineHeight,
    { align: center ? 'center' : 'left', maxLines: 2 }
  );
  y += Math.max(tFit.fontSize, th) + 8;

  if (scene.subtitle.trim()) {
    const sStart = isPortrait ? 24 : 21;
    const sFit = fitTextLayout(
      ctx,
      scene.subtitle,
      center ? maxW * 0.94 : maxW * 0.72,
      sStart * 1.5,
      sStart,
      15,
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
      { align: center ? 'center' : 'left', maxLines: 1, delayFrac: 0.16 }
    );
    y += sh + 8;
  }

  const ruleW = (isPortrait ? 88 : 104) * easeOutExpo(progress(sctx.localTime, 0.12, 0.52));
  if (ruleW > 2) {
    const rx = center ? width / 2 - ruleW / 2 : padX;
    ctx.fillStyle = palette.accent;
    drawSafeRoundRect(ctx, rx, y + 2, ruleW, 4, 2);
    ctx.fill();
    y += 12;
  }

  ctx.restore();
  return y;
}

/* Vector icons */
function drawVectorCheck(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  drawProg = 1
): void {
  const p = clamp(drawProg);
  if (p <= 0.02) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.6, r * 0.3);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const x0 = cx - r * 0.45;
  const y0 = cy + r * 0.04;
  const x1 = cx - r * 0.1;
  const y1 = cy + r * 0.42;
  const x2 = cx + r * 0.52;
  const y2 = cy - r * 0.36;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  if (p < 0.42) {
    const k = p / 0.42;
    ctx.lineTo(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k);
  } else {
    const k = (p - 0.42) / 0.58;
    ctx.lineTo(x1, y1);
    ctx.lineTo(x1 + (x2 - x1) * k, y1 + (y2 - y1) * k);
  }
  ctx.stroke();
  ctx.restore();
}

function drawVectorCross(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.6, r * 0.28);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.38, cy - r * 0.38);
  ctx.lineTo(cx + r * 0.38, cy + r * 0.38);
  ctx.moveTo(cx + r * 0.38, cy - r * 0.38);
  ctx.lineTo(cx - r * 0.38, cy + r * 0.38);
  ctx.stroke();
  ctx.restore();
}

function drawVectorStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  fill: string,
  stroke?: string
): void {
  ctx.save();
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const rad = k % 2 === 0 ? r : r * 0.44;
    const ang = -Math.PI / 2 + (k * Math.PI) / 5;
    if (k === 0) ctx.moveTo(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad);
    else ctx.lineTo(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.restore();
}

function drawVectorCrown(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-s * 0.85, s * 0.48);
  ctx.lineTo(-s * 1.0, -s * 0.32);
  ctx.lineTo(-s * 0.36, s * 0.08);
  ctx.lineTo(0, -s * 0.62);
  ctx.lineTo(s * 0.36, s * 0.08);
  ctx.lineTo(s * 1.0, -s * 0.32);
  ctx.lineTo(s * 0.85, s * 0.48);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(-s * 0.82, s * 0.56, s * 1.64, s * 0.14);
  ctx.restore();
}

function drawPlayTriangle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.48, cy - r * 0.62);
  ctx.lineTo(cx + r * 0.66, cy);
  ctx.lineTo(cx - r * 0.48, cy + r * 0.62);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function getSafeItems(scene: ListScene, maxCount = 5): ListItem[] {
  if (!scene.items || scene.items.length === 0) return [];
  return scene.items
    .filter((item) => Boolean(item.title?.trim() || item.value?.trim()))
    .slice(0, maxCount);
}

function extractPercentRatio(value: string, index: number, total: number): number {
  const numMatch = /(\d{1,3}(?:[.,]\d+)?)/.exec(value || '');
  if (numMatch) {
    const raw = parseFloat(numMatch[1].replace(',', '.'));
    if (/%/.test(value)) return clamp(raw / 100, 0.08, 1);
    if (/fps/i.test(value)) return clamp(raw / 144, 0.12, 1);
    if (raw > 0 && raw <= 10) return clamp(raw / 10, 0.1, 1);
    if (raw > 10 && raw <= 100) return clamp(raw / 100, 0.1, 1);
    if (raw > 100) return clamp(raw / 240, 0.15, 1);
  }
  return Math.max(0.28, 1 - (index / Math.max(1, total)) * 0.62);
}

/* ============================================================================
 *  ROUTER — 20 DISTINCT MADDE / SIRALAMA / LİSTE TEMPLATES
 * ========================================================================== */

export function renderListTemplate(scene: ListScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(40, scene.templateId || 1));
  if (id >= 31) {
    renderListStudioTemplate(id, scene, sctx);
    return;
  }
  if (id >= 21) {
    renderListProTemplate(id, scene, sctx);
    return;
  }
  switch (id) {
    case 1:
      listBigNumbered(scene, sctx);
      break;
    case 2:
      listChecklist(scene, sctx);
      break;
    case 3:
      listVerticalTimeline(scene, sctx);
      break;
    case 4:
      listAlternatingRows(scene, sctx);
      break;
    case 5:
      listTagCloud(scene, sctx);
      break;
    case 6:
      listProgressBars(scene, sctx);
      break;
    case 7:
      listIconFeatureTable(scene, sctx);
      break;
    case 8:
      listStairSteps(scene, sctx);
      break;
    case 9:
      listTop5Ribbons(scene, sctx);
      break;
    case 10:
      listComparisonTable(scene, sctx);
      break;
    case 11:
      listCountdownTop5(scene, sctx);
      break;
    case 12:
      listTierRanks(scene, sctx);
      break;
    case 13:
      listInstallSteps(scene, sctx);
      break;
    case 14:
      listFpsPerformance(scene, sctx);
      break;
    case 15:
      listStarRatings(scene, sctx);
      break;
    case 16:
      listDosAndDonts(scene, sctx);
      break;
    case 17:
      listTimestampsChapters(scene, sctx);
      break;
    case 18:
      listMiniGlossary(scene, sctx);
      break;
    case 19:
      listQuestTracker(scene, sctx);
      break;
    case 20:
      listPatchChangelog(scene, sctx);
      break;
  }
}

/* ============================================================================
 *  01. BÜYÜK SIRALAMA — Oversized architectural numerals + sweeping row focus
 * ========================================================================== */
function listBigNumbered(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, { center: isPortrait, kicker: 'ÖNE ÇIKAN SIRALAMA' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 60 : 112;
  const listW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 18 : 16;
  const rowH = Math.min(isPortrait ? 156 : 114, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 24 + (availH - (n * rowH + (n - 1) * gap)) * 0.35;
  const cyclePos = getCycleFloat(sctx, n, 0.8);

  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.12, 0.56));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const y = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate((1 - enterP) * 72 - exitP * 84 + focus * 6, 0);

    drawRowSurface(ctx, palette, padX, y, listW, rowH, 18, focus);

    // Left vertical accent indicator
    ctx.fillStyle = focus > 0.35 ? palette.accent : hexToRgba(palette.accent, 0.32);
    drawSafeRoundRect(ctx, padX, y + 14, 7, rowH - 28, 4);
    ctx.fill();

    // Oversized clipped numeral backdrop
    ctx.save();
    drawSafeRoundRect(ctx, padX, y, listW, rowH, 18);
    ctx.clip();
    const numSize = Math.round(rowH * 1.12);
    ctx.font = `900 ${numSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = hexToRgba(palette.accent, 0.14 + focus * 0.22);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1).padStart(2, '0'), padX + 20, y + rowH * 0.57);
    if (focus > 0.2) {
      drawDiagonalSheen(ctx, padX, y, listW, rowH, 18, localTime * 0.42 + i * 0.2, palette.accent, 0.12);
    }
    ctx.restore();

    if (focus > 0.45) {
      drawBorderBeam(ctx, padX, y, listW, rowH, 18, palette.accent, localTime * 0.4 + i * 0.15, focus * 0.78, 2.2);
    }

    // Crisp right value pill
    const pillMaxW = isPortrait ? 190 : 240;
    const pillW = item.value.trim()
      ? drawValuePill(ctx, item.value, padX + listW - 24, y + rowH / 2, palette.accent, pillMaxW, 38, focus > 0.55)
      : 0;

    // Auto-fitted title
    const tx = padX + (isPortrait ? 126 : 148);
    const tw = Math.max(80, listW - (tx - padX) - (pillW > 0 ? pillW + 44 : 28));
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 22, isPortrait ? 31 : 29, 16, 800, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, y + rowH / 2, palette.text, 800, FONT_DISPLAY);

    ctx.restore();
  });
}

/* ============================================================================
 *  02. KONTROL LİSTESİ — Stroke-drawn checkmarks + live progress counter pill
 * ========================================================================== */
function listChecklist(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawListAtmosphere(sctx, 'minimal', sem.emerald);
  const headBottom = drawListHeader(scene, sctx, { center: isPortrait, kicker: 'KONTROL LİSTESİ', kickerColor: sem.emerald });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 60 : 124;
  const listW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 56);
  const rowH = Math.min(isPortrait ? 142 : 104, (availH - 24) / n);
  const boxH = n * rowH + 20;
  const startY = headBottom + 36 + (availH - boxH) * 0.25;

  const enterBox = easeOutQuint(progress(localTime, 0, 0.5));
  const exitBox = phase.exitEased;
  const doneCount = items.filter((_, i) => localTime > 0.34 + i * 0.22).length;

  // Container card
  ctx.save();
  ctx.globalAlpha = clamp(enterBox * (1 - exitBox));
  ctx.translate(0, (1 - enterBox) * 28 + exitBox * 26);
  drawRowSurface(ctx, palette, padX, startY, listW, boxH, 24, 0.25, sem.emerald);

  // Floating progress pill right-aligned at top edge
  const badgeW = 148;
  const bx = padX + listW - badgeW - 24;
  ctx.fillStyle = sem.emerald;
  drawSafeRoundRect(ctx, bx, startY - 18, badgeW, 34, 17);
  ctx.fill();
  ctx.font = `800 15px ${FONT_MONO}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${doneCount} / ${n} TAMAM`, bx + badgeW / 2, startY);

  items.forEach((item, i) => {
    const delay = 0.16 + i * 0.2;
    const rowP = easeOutCubic(progress(localTime, delay, 0.42));
    const checkP = easeOutExpo(progress(localTime, delay + 0.14, 0.46));
    const y = startY + 10 + i * rowH;
    const midY = y + rowH / 2;

    if (i > 0) {
      ctx.strokeStyle = hexToRgba(palette.text, 0.08);
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(padX + 28, y);
      ctx.lineTo(padX + 28 + (listW - 56) * rowP, y);
      ctx.stroke();
    }

    ctx.save();
    ctx.globalAlpha = clamp(rowP * (1 - exitBox));

    // Check disc
    const r = isPortrait ? 23 : 22;
    const cx = padX + 52;
    ctx.fillStyle = checkP > 0.08 ? sem.emerald : hexToRgba(palette.text, 0.08);
    ctx.beginPath();
    ctx.arc(cx, midY, r * (0.72 + 0.28 * easeOutBack(checkP)), 0, Math.PI * 2);
    ctx.fill();

    if (checkP > 0.05) {
      drawVectorCheck(ctx, cx, midY, r * 0.9, '#FFFFFF', checkP);
    }

    const pillW = item.value.trim()
      ? drawValuePill(ctx, item.value, padX + listW - 28, midY, sem.emerald, isPortrait ? 160 : 210, 34)
      : 0;

    const tx = cx + r + 26;
    const tw = Math.max(80, listW - (tx - padX) - (pillW > 0 ? pillW + 44 : 28));
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 22, isPortrait ? 30 : 28, 16, 700, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, midY, palette.text, 700, FONT_DISPLAY);
    ctx.restore();
  });

  ctx.restore();
}

/* ============================================================================
 *  03. DİKEY ÇİZELGE — Glowing milestone spine with travelling beacon & cards
 * ========================================================================== */
function listVerticalTimeline(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, { center: false, kicker: sctx.outputLanguage === 'en' ? 'PROCESS TIMELINE' : 'SÜREÇ ÇİZELGESİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const lineX = isPortrait ? 96 : 216;
  const padRight = isPortrait ? 58 : 112;
  const availH = Math.max(280, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 18 : 16;
  const rowH = Math.min(isPortrait ? 148 : 104, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 28 + (availH - (n * rowH + (n - 1) * gap)) * 0.3;
  const firstCy = startY + rowH / 2;
  const lastCy = startY + (n - 1) * (rowH + gap) + rowH / 2;
  const totalSpan = Math.max(10, lastCy - firstCy);

  const spineP = easeInOutCubic(progress(localTime, 0.08, 0.8));
  const exitP = phase.exitEased;
  const cyclePos = getCycleFloat(sctx, n, 0.78);
  const beaconY = firstCy + (n <= 1 ? 0 : (cyclePos / (n - 1)) * totalSpan);

  // Track line & glowing active progress fill
  ctx.save();
  ctx.globalAlpha = 1 - exitP;
  if (n > 1) {
    ctx.strokeStyle = hexToRgba(palette.text, 0.14);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(lineX, firstCy);
    ctx.lineTo(lineX, lastCy);
    ctx.stroke();

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(lineX, firstCy);
    ctx.lineTo(lineX, firstCy + totalSpan * spineP);
    ctx.stroke();

    // Glowing travelling beacon pulse
    ctx.shadowColor = hexToRgba(palette.accent, 0.8);
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(lineX, clamp(beaconY, firstCy, firstCy + totalSpan * spineP), 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
  ctx.restore();

  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.14 + i * 0.13, 0.54));
    const itemExit = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - itemExit);
    const y = startY + i * (rowH + gap);
    const midY = y + rowH / 2;
    const cardX = lineX + (isPortrait ? 44 : 54);
    const cardW = width - cardX - padRight;

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - itemExit));

    // Left time/value stamp on 16:9
    if (!isPortrait && item.value.trim()) {
      ctx.font = `700 20px ${FONT_MONO}`;
      ctx.fillStyle = focus > 0.4 ? palette.accent : palette.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.value, lineX - 32, midY, 145);
    }

    // Horizontal connector arm
    ctx.strokeStyle = hexToRgba(palette.accent, 0.4 + focus * 0.6);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(lineX, midY);
    ctx.lineTo(lineX + (cardX - lineX) * enterP, midY);
    ctx.stroke();

    // Node ring
    ctx.fillStyle = focus > 0.45 ? palette.accent : palette.card;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(lineX, midY, (12 + focus * 4) * enterP, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Milestone card
    const slideX = (1 - enterP) * 44 + itemExit * 44;
    drawRowSurface(ctx, palette, cardX + slideX, y, cardW, rowH, 16, focus);
    if (focus > 0.45) {
      drawBorderBeam(ctx, cardX + slideX, y, cardW, rowH, 16, palette.accent, localTime * 0.4, focus * 0.78, 2);
    }

    const inlinePillW =
      isPortrait && item.value.trim()
        ? drawValuePill(ctx, item.value, cardX + slideX + cardW - 20, midY, palette.accent, 150, 32, focus > 0.5)
        : 0;
    const tx = cardX + slideX + 26;
    const tw = Math.max(80, cardW - 52 - (inlinePillW > 0 ? inlinePillW + 14 : 0));
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 22, isPortrait ? 29 : 28, 16, 700, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, midY, palette.text, 700, FONT_DISPLAY);
    ctx.restore();
  });
}

/* ============================================================================
 *  04. DÖNÜŞÜMLÜ SATIR — Opposing left/right staggered kinetic banners
 * ========================================================================== */
function listAlternatingRows(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'minimal');
  const headBottom = drawListHeader(scene, sctx, { center: true });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 58 : 124;
  const maxW = isPortrait ? width - padX * 2 : (width - padX * 2) * 0.76;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 18 : 16;
  const rowH = Math.min(isPortrait ? 148 : 106, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 26 + (availH - (n * rowH + (n - 1) * gap)) * 0.32;
  const cyclePos = getCycleFloat(sctx, n, 0.82);

  items.forEach((item, i) => {
    const isRight = i % 2 === 1;
    const dir = isRight ? 1 : -1;
    const enterP = easeOutBack(progress(localTime, 0.1 + i * 0.12, 0.58));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const tx = isRight ? width - padX - maxW : padX;
    const x = tx + (1 - enterP) * dir * 130 + exitP * dir * 150;
    const y = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08 + i * 0.12, 0.32)) * (1 - exitP));

    if (isRight) {
      const grad = ctx.createLinearGradient(x, y, x + maxW, y + rowH);
      grad.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.1));
      grad.addColorStop(1, mixHex(palette.accent, '#000000', 0.2));
      ctx.shadowColor = hexToRgba(palette.accent, 0.3 + focus * 0.2);
      ctx.shadowBlur = 18 + focus * 12;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = grad;
      drawSafeRoundRect(ctx, x, y, maxW, rowH, 20);
      ctx.fill();
      ctx.shadowBlur = 0;
      if (focus > 0.2) drawDiagonalSheen(ctx, x, y, maxW, rowH, 20, localTime * 0.45, '#FFFFFF', 0.18);
    } else {
      drawRowSurface(ctx, palette, x, y, maxW, rowH, 20, focus);
      if (focus > 0.2) drawDiagonalSheen(ctx, x, y, maxW, rowH, 20, localTime * 0.45 + 0.5, palette.accent, 0.1);
    }

    const fg = isRight ? getContrastText(palette.accent) : palette.text;
    const badgeColor = isRight ? fg : palette.accent;

    // Index chip
    ctx.fillStyle = isRight ? 'rgba(0,0,0,0.18)' : hexToRgba(palette.accent, 0.16);
    drawSafeRoundRect(ctx, x + 22, y + (rowH - 42) / 2, 54, 42, 11);
    ctx.fill();
    ctx.font = `800 20px ${FONT_MONO}`;
    ctx.fillStyle = badgeColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1).padStart(2, '0'), x + 49, y + rowH / 2 + 1);

    const pillW = item.value.trim()
      ? drawValuePill(ctx, item.value, x + maxW - 24, y + rowH / 2, isRight ? fg : palette.accent, isPortrait ? 160 : 190, 36, false)
      : 0;

    const titleX = x + 94;
    const titleW = Math.max(80, maxW - 118 - (pillW > 0 ? pillW + 14 : 0));
    const tFit = fitTextLayout(ctx, item.title, titleW, rowH - 22, isPortrait ? 30 : 28, 16, 800, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, titleX, y + rowH / 2, fg, 800, FONT_DISPLAY);
    ctx.restore();
  });
}

/* ============================================================================
 *  05. ETİKET BULUTU — Sculpted floating capsule cloud with constellation lines
 * ========================================================================== */
function listTagCloud(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const light = isLightPalette(palette);
  drawListAtmosphere(sctx, 'radial');
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: sctx.outputLanguage === 'en' ? 'KEY HEADINGS' : 'ANAHTAR BAŞLIKLAR' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 56 : 132;
  const maxLineW = width - padX * 2;
  const fSize = isPortrait ? 30 : 32;
  const gap = isPortrait ? 20 : 24;
  ctx.font = `800 ${fSize}px ${FONT_DISPLAY}`;

  interface PillNode {
    item: ListItem;
    i: number;
    w: number;
    x: number;
    y: number;
  }

  const rowGroups: { item: ListItem; i: number; w: number }[][] = [[]];
  let curW = 0;
  items.forEach((item, i) => {
    const valExtra = item.value.trim() ? Math.min(120, ctx.measureText(item.value).width * 0.65 + 34) : 0;
    const tw = Math.min(maxLineW - 24, Math.max(180, ctx.measureText(item.title).width + 96 + valExtra));
    if (curW + tw > maxLineW && rowGroups[rowGroups.length - 1].length > 0) {
      rowGroups.push([]);
      curW = 0;
    }
    rowGroups[rowGroups.length - 1].push({ item, i, w: tw });
    curW += tw + gap;
  });

  const rowH = isPortrait ? 104 : 108;
  const totalH = rowGroups.length * rowH + (rowGroups.length - 1) * gap;
  let ry = headBottom + 24 + Math.max(0, (height - safeBottom - headBottom - totalH - 36) * 0.44);

  const nodes: PillNode[] = [];
  rowGroups.forEach((row) => {
    const rw = row.reduce((acc, it) => acc + it.w, 0) + (row.length - 1) * gap;
    let x = (width - rw) / 2;
    row.forEach((it) => {
      nodes.push({ item: it.item, i: it.i, w: it.w, x: x + it.w / 2, y: ry + rowH / 2 });
      x += it.w + gap;
    });
    ry += rowH + gap;
  });

  // Subtle constellation connecting lines behind capsules
  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.18 * (1 - phase.exitEased));
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 10]);
  ctx.beginPath();
  nodes.forEach((nd, idx) => {
    if (idx === 0) ctx.moveTo(nd.x, nd.y);
    else ctx.lineTo(nd.x, nd.y);
  });
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  const cyclePos = getCycleFloat(sctx, n, 0.78);
  nodes.forEach((nd) => {
    const enterP = easeOutBack(progress(localTime, 0.12 + nd.i * 0.11, 0.56));
    const exitP = getStaggerExit(phase.exitRaw, nd.i, n, true);
    const focus = getFocusWeight(cyclePos, nd.i, n) * (1 - exitP);
    const bob = Math.sin(localTime * 2.1 + nd.i * 1.4) * 6;
    const isLit = focus > 0.55;
    const sc = enterP * (1 - exitP * 0.45) * (1 + focus * 0.05);

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08 + nd.i * 0.11, 0.3)) * (1 - exitP));
    ctx.translate(nd.x, nd.y + bob);
    ctx.scale(sc, sc);

    ctx.shadowColor = hexToRgba(isLit ? palette.accent : '#000000', light ? 0.14 : 0.38);
    ctx.shadowBlur = isLit ? 26 : 16;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = isLit ? palette.accent : palette.card;
    drawSafeRoundRect(ctx, -nd.w / 2, -rowH / 2, nd.w, rowH, rowH / 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = isLit ? '#FFFFFF' : hexToRgba(palette.accent, 0.28);
    ctx.lineWidth = isLit ? 2.6 : 1.6;
    drawSafeRoundRect(ctx, -nd.w / 2, -rowH / 2, nd.w, rowH, rowH / 2);
    ctx.stroke();

    const fg = isLit ? getContrastText(palette.accent) : palette.text;
    // Small leading dot
    ctx.fillStyle = isLit ? fg : palette.accent;
    ctx.beginPath();
    ctx.arc(-nd.w / 2 + 34, 0, 7, 0, Math.PI * 2);
    ctx.fill();

    const textW = nd.w - 86;
    const tFit = fitTextLayout(ctx, nd.item.title, textW, rowH - 28, fSize, 18, 800, FONT_DISPLAY, 1, 1.1);
    drawFittedTextCenteredY(ctx, tFit, -nd.w / 2 + 54, 0, fg, 800, FONT_DISPLAY, 'left');
    ctx.restore();
  });
}

/* ============================================================================
 *  06. İLERLEME ÇUBUKLU — Glossy tick-ruled bars with count-up percentages
 * ========================================================================== */
function listProgressBars(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, { center: isPortrait, kicker: sctx.outputLanguage === 'en' ? 'BREAKDOWN ANALYSIS' : 'DAĞILIM ANALİZİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 64 : 124;
  const barW = width - padX * 2;
  const availH = Math.max(280, height - headBottom - safeBottom - 36);
  const rowH = Math.min(isPortrait ? 156 : 112, availH / n);
  const startY = headBottom + 28 + (availH - n * rowH) * 0.25;
  const cyclePos = getCycleFloat(sctx, n, 0.78);

  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.14 + i * 0.12, 0.85));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const pct = extractPercentRatio(item.value, i, n);
    const livePct = clamp(pct * enterP * (1 - exitP * 0.5), 0.04, 1);
    const y = startY + i * rowH;

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08 + i * 0.12, 0.34)) * (1 - exitP));

    // Title + live numeric readout
    const valStr = item.value.trim() || `${Math.round(pct * enterP * 100)}%`;
    ctx.font = `800 ${isPortrait ? 24 : 23}px ${FONT_MONO}`;
    ctx.fillStyle = focus > 0.45 ? palette.accent : palette.text;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(valStr, padX + barW, y + 2, 180);

    const tFit = fitTextLayout(ctx, item.title, barW - 196, 40, isPortrait ? 30 : 27, 16, 800, FONT_DISPLAY, 1, 1.12);
    ctx.font = `800 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.fillText(tFit.lines[0] || '', padX, y);

    // Track with subtle vertical ticks
    const trackY = y + (isPortrait ? 52 : 46);
    const trackH = isPortrait ? 28 : 24;
    ctx.fillStyle = hexToRgba(palette.text, 0.1);
    drawSafeRoundRect(ctx, padX, trackY, barW, trackH, trackH / 2);
    ctx.fill();

    // Glossy gradient bar
    const fw = Math.max(trackH, barW * livePct);
    const barGrad = ctx.createLinearGradient(padX, trackY, padX + fw, trackY);
    barGrad.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.18));
    barGrad.addColorStop(1, i === 0 || focus > 0.45 ? palette.accent : hexToRgba(palette.accent, 0.72));
    ctx.fillStyle = barGrad;
    drawSafeRoundRect(ctx, padX, trackY, fw, trackH, trackH / 2);
    ctx.fill();

    drawDiagonalSheen(ctx, padX, trackY, fw, trackH, trackH / 2, localTime * 0.52 + i * 0.18, '#FFFFFF', 0.3);

    // Glowing leading tip dot
    ctx.save();
    ctx.shadowColor = hexToRgba(palette.accent, 0.75);
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(padX + fw - trackH / 2, trackY + trackH / 2, trackH * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  });
}

/* ============================================================================
 *  07. İKONLU TABLO — Spec sheet with unique geometric vector icons per row
 * ========================================================================== */
function listIconFeatureTable(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'minimal');
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: sctx.outputLanguage === 'en' ? 'FEATURE MATRIX' : 'ÖZELLİK TABLOSU' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 60 : 124;
  const tableW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const rowH = Math.min(isPortrait ? 142 : 102, availH / n);
  const tableH = n * rowH;
  const startY = headBottom + 26 + (availH - tableH) * 0.32;
  const enterBox = easeOutQuint(progress(localTime, 0, 0.5));
  const exitP = phase.exitEased;
  const cyclePos = getCycleFloat(sctx, n, 0.8);

  ctx.save();
  ctx.globalAlpha = clamp(enterBox * (1 - exitP));
  ctx.translate(0, (1 - enterBox) * 24 + exitP * 24);
  drawRowSurface(ctx, palette, padX, startY, tableW, tableH, 24, 0.15);

  items.forEach((item, i) => {
    const enterP = easeOutCubic(progress(localTime, 0.14 + i * 0.11, 0.45));
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const y = startY + i * rowH;
    const midY = y + rowH / 2;

    if (focus > 0.2) {
      ctx.save();
      drawSafeRoundRect(ctx, padX + 8, y + 6, tableW - 16, rowH - 12, 16);
      ctx.fillStyle = hexToRgba(palette.accent, focus * 0.12);
      ctx.fill();
      ctx.restore();
    }

    if (i > 0) {
      ctx.strokeStyle = hexToRgba(palette.text, 0.08);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(padX + 26, y);
      ctx.lineTo(padX + tableW - 26, y);
      ctx.stroke();
    }

    ctx.save();
    ctx.globalAlpha = clamp(enterBox * enterP * (1 - exitP));
    const bx = padX + 54;
    ctx.fillStyle = focus > 0.45 ? palette.accent : hexToRgba(palette.accent, 0.16);
    drawSafeRoundRect(ctx, bx - 24, midY - 24, 48, 48, 14);
    ctx.fill();

    const ic = focus > 0.45 ? getContrastText(palette.accent) : palette.accent;
    ctx.fillStyle = ic;
    if (i % 5 === 0) {
      ctx.beginPath();
      ctx.arc(bx, midY, 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (i % 5 === 1) {
      ctx.beginPath();
      ctx.moveTo(bx, midY - 11);
      ctx.lineTo(bx + 11, midY);
      ctx.lineTo(bx, midY + 11);
      ctx.lineTo(bx - 11, midY);
      ctx.closePath();
      ctx.fill();
    } else if (i % 5 === 2) {
      ctx.fillRect(bx - 9, midY - 9, 18, 18);
    } else if (i % 5 === 3) {
      drawVectorStar(ctx, bx, midY, 12, ic);
    } else {
      ctx.beginPath();
      ctx.moveTo(bx, midY - 11);
      ctx.lineTo(bx + 11, midY + 9);
      ctx.lineTo(bx - 11, midY + 9);
      ctx.closePath();
      ctx.fill();
    }

    const pillW = item.value.trim()
      ? drawValuePill(ctx, item.value, padX + tableW - 28, midY, palette.accent, isPortrait ? 165 : 210, 36, focus > 0.5)
      : 0;

    const tx = padX + 102;
    const tw = Math.max(80, tableW - 130 - (pillW > 0 ? pillW + 16 : 0));
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 22, isPortrait ? 29 : 27, 16, 700, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, midY, palette.text, 700, FONT_DISPLAY);
    ctx.restore();
  });

  ctx.restore();
}

/* ============================================================================
 *  08. MERDİVEN ADIMLAR — Ascending glowing podium columns & dashed arrow arc
 * ========================================================================== */
function listStairSteps(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, { center: false, kicker: sctx.outputLanguage === 'en' ? 'STEP BY STEP' : 'ADIM ADIM YÜKSELİŞ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 52 : 108;
  const availW = width - padX * 2;
  const baseLine = height - safeBottom - 30;
  const maxStepH = Math.max(240, baseLine - headBottom - 98);
  const gap = isPortrait ? 12 : 20;
  const colW = (availW - gap * (n - 1)) / n;
  const cyclePos = getCycleFloat(sctx, n, 0.78);

  // Baseline rail
  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.4 * (1 - phase.exitEased));
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(padX, baseLine);
  ctx.lineTo(padX + availW, baseLine);
  ctx.stroke();
  ctx.restore();

  items.forEach((item, i) => {
    const enterP = easeOutBack(progress(localTime, 0.12 + i * 0.14, 0.65));
    const exitP = getStaggerExit(phase.exitRaw, i, n, true);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const targetH = maxStepH * (0.28 + 0.66 * ((i + 1) / n));
    const h = Math.max(12, targetH * enterP * (1 - exitP));
    const x = padX + i * (colW + gap);
    const y = baseLine - h;
    const isTop = i === n - 1;

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08 + i * 0.14, 0.3)) * (1 - exitP));

    // Podium fill
    const g = ctx.createLinearGradient(x, y, x, baseLine);
    if (isTop || focus > 0.58) {
      g.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.15));
      g.addColorStop(1, mixHex(palette.accent, '#000000', 0.25));
    } else {
      g.addColorStop(0, mixHex(palette.card, palette.accent, 0.16));
      g.addColorStop(1, palette.card);
    }
    ctx.fillStyle = g;
    drawCustomRoundRect(ctx, x, y, colW, h, 16, 16, 4, 4);
    ctx.fill();

    // Glowing top cap lip
    ctx.fillStyle = isTop || focus > 0.45 ? '#FFFFFF' : palette.accent;
    drawSafeRoundRect(ctx, x, y, colW, 7, 3.5);
    ctx.fill();

    if (isTop || focus > 0.45) {
      drawDiagonalSheen(ctx, x, y, colW, h, 16, localTime * 0.4 + i * 0.2, '#FFFFFF', 0.14);
    }

    // Floating step number above podium
    const numAlpha = easeOutCubic(progress(localTime, 0.24 + i * 0.14, 0.4)) * (1 - exitP);
    ctx.globalAlpha = clamp(numAlpha);
    ctx.font = `900 ${isPortrait ? 24 : 28}px ${FONT_MONO}`;
    ctx.fillStyle = isTop || focus > 0.5 ? palette.accent : palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(String(i + 1).padStart(2, '0'), x + colW / 2, y - 14 - focus * 6);

    if (h > 92) {
      const ink = isTop || focus > 0.58 ? getContrastText(palette.accent) : palette.text;
      const tFit = fitTextLayout(
        ctx,
        item.title,
        colW - 18,
        Math.min(h - 32, 180),
        isPortrait ? 21 : 24,
        13,
        700,
        FONT_DISPLAY,
        4,
        1.18
      );
      drawFittedTextCenteredY(ctx, tFit, x + colW / 2, y + 26 + tFit.totalHeight / 2, ink, 700, FONT_DISPLAY, 'center');
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  09. TOP-5 ŞERİTLERİ — Esports metallic medal blocks & notched ribbons
 * ========================================================================== */
function listTop5Ribbons(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawListAtmosphere(sctx, 'minimal', sem.gold);
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: sctx.outputLanguage === 'en' ? 'RANKINGS TABLE' : 'SIRALAMA TABLOSU', kickerColor: sem.gold });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 58 : 116;
  const ribbonW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 18 : 16;
  const rowH = Math.min(isPortrait ? 142 : 102, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 26 + (availH - (n * rowH + (n - 1) * gap)) * 0.32;
  const rankW = isPortrait ? 104 : 116;
  const medalColors = [sem.gold, sem.silver, sem.bronze, palette.accent, palette.accent];
  const cyclePos = getCycleFloat(sctx, n, 0.8);

  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.56));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const y = startY + i * (rowH + gap);
    const medal = medalColors[Math.min(i, medalColors.length - 1)];
    const isMedal = i < 3;

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate((1 - enterP) * -82 + exitP * 90, 0);

    // Left metallic rank block
    const rGrad = ctx.createLinearGradient(padX, y, padX + rankW, y + rowH);
    rGrad.addColorStop(0, mixHex(medal, '#FFFFFF', isMedal ? 0.18 : 0.08));
    rGrad.addColorStop(1, mixHex(medal, '#000000', isMedal ? 0.25 : 0.35));
    ctx.fillStyle = rGrad;
    drawSafeRoundRect(ctx, padX, y, rankW, rowH, 16);
    ctx.fill();

    ctx.font = `900 ${isPortrait ? 42 : 40}px ${FONT_DISPLAY}`;
    ctx.fillStyle = i === 0 || i === 1 ? '#0F172A' : getContrastText(medal);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${i + 1}`, padX + rankW / 2, y + rowH / 2 + 2);

    // Ribbon content strip
    const rx = padX + rankW + 12;
    const rw = ribbonW - rankW - 12;
    drawRowSurface(ctx, palette, rx, y, rw, rowH, 16, i === 0 ? Math.max(0.65, focus) : focus, medal);
    if (i === 0 || focus > 0.45) {
      drawDiagonalSheen(ctx, rx, y, rw, rowH, 16, localTime * 0.4 + i * 0.2, medal, 0.12);
    }

    const pillW = item.value.trim()
      ? drawValuePill(ctx, item.value, rx + rw - 24, y + rowH / 2, medal, isPortrait ? 160 : 200, 36, i === 0)
      : 0;
    const tx = rx + 28;
    const tw = Math.max(80, rw - 54 - (pillW > 0 ? pillW + 16 : 0));
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 20, isPortrait ? 30 : 28, 16, 800, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, y + rowH / 2, palette.text, 800, FONT_DISPLAY);
    ctx.restore();
  });
}

/* ============================================================================
 *  10. KARŞILAŞTIRMA — Broadcast dual-column zebra matrix w/ live scan row
 * ========================================================================== */
function listComparisonTable(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const light = isLightPalette(palette);
  drawListAtmosphere(sctx, 'grid');
  const isEn = sctx.outputLanguage === 'en';
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: isEn ? 'CRITERIA MATRIX' : 'KRİTER MATRİSİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 58 : 138;
  const w = width - padX * 2;
  const colSplit = w * (isPortrait ? 0.64 : 0.68);
  const headerH = isPortrait ? 60 : 62;
  const availH = Math.max(260, height - headBottom - safeBottom - 36 - headerH);
  const rowH = Math.min(isPortrait ? 132 : 96, availH / n);
  const startY = headBottom + 26 + (availH - n * rowH) * 0.25;
  const enterP = easeOutQuint(progress(localTime, 0, 0.5));
  const exitP = phase.exitEased;
  const cyclePos = getCycleFloat(sctx, n, 0.8);

  ctx.save();
  ctx.globalAlpha = clamp(enterP * (1 - exitP));
  ctx.translate(0, (1 - enterP) * 24 + exitP * 24);

  // Header row gradient
  const hGrad = ctx.createLinearGradient(padX, startY, padX + w, startY);
  hGrad.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.1));
  hGrad.addColorStop(1, mixHex(palette.accent, '#000000', 0.18));
  ctx.fillStyle = hGrad;
  drawSafeRoundRect(ctx, padX, startY, w, headerH, 16);
  ctx.fill();

  const hInk = getContrastText(palette.accent);
  ctx.font = `800 ${isPortrait ? 20 : 19}px ${FONT_MONO}`;
  ctx.fillStyle = hInk;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(isEn ? 'TITLE / CRITERION' : 'BAŞLIK / KRİTER', padX + 28, startY + headerH / 2 + 1);
  ctx.textAlign = 'right';
  ctx.fillText(isEn ? 'VALUE' : 'DEĞER', padX + w - 28, startY + headerH / 2 + 1);

  items.forEach((item, i) => {
    const rp = easeOutCubic(progress(localTime, 0.14 + i * 0.1, 0.45));
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const y = startY + headerH + 10 + i * rowH;
    const rh = Math.max(46, rowH - 8);

    ctx.save();
    ctx.globalAlpha = clamp(enterP * rp * (1 - exitP));
    ctx.fillStyle =
      focus > 0.45
        ? hexToRgba(palette.accent, light ? 0.14 : 0.2)
        : i % 2 === 0
          ? palette.card
          : hexToRgba(palette.card, light ? 0.65 : 0.52);
    drawSafeRoundRect(ctx, padX, y, w, rh, 12);
    ctx.fill();
    ctx.strokeStyle = focus > 0.45 ? palette.accent : hexToRgba(palette.text, 0.08);
    ctx.lineWidth = focus > 0.45 ? 2 : 1;
    ctx.stroke();

    // Vertical column divider hairline
    ctx.strokeStyle = hexToRgba(palette.text, 0.1);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(padX + colSplit, y + 12);
    ctx.lineTo(padX + colSplit, y + rh - 12);
    ctx.stroke();

    const tFit = fitTextLayout(ctx, item.title, colSplit - 46, rh - 16, isPortrait ? 27 : 26, 15, 700, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, padX + 26, y + rh / 2, palette.text, 700, FONT_DISPLAY);

    const vFit = fitTextLayout(ctx, item.value || '—', w - colSplit - 44, rh - 16, isPortrait ? 24 : 23, 14, 800, FONT_MONO, 1, 1.1);
    drawFittedTextCenteredY(ctx, vFit, padX + w - 26, y + rh / 2, palette.accent, 800, FONT_MONO, 'right');
    ctx.restore();
  });

  ctx.restore();
}

/* ============================================================================
 *  11. 5'TEN 1'E TOP 5 — Suspenseful bottom-to-top reveal + crowned #1 climax
 * ========================================================================== */
function listCountdownTop5(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawListAtmosphere(sctx, 'radial', sem.gold);
  const headBottom = drawListHeader(scene, sctx, {
    center: true,
    kicker: sctx.outputLanguage === 'en' ? '5 → 1 COUNTDOWN' : '5 → 1 GERİ SAYIM',
    kickerColor: sem.gold,
  });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 58 : 118;
  const rowW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 18 : 16;
  const rowH = Math.min(isPortrait ? 148 : 104, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 28 + (availH - (n * rowH + (n - 1) * gap)) * 0.34;

  // Dramatic shockwave burst timed to #1 arrival!
  const firstArrival = 0.14 + (n - 1) * 0.24;
  const burstP = progress(localTime, firstArrival + 0.08, 0.72);
  if (burstP > 0 && burstP < 1) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(sem.gold, (1 - burstP) * 0.7);
    ctx.lineWidth = 6 * (1 - burstP);
    ctx.beginPath();
    ctx.arc(width / 2, startY + rowH / 2, 40 + burstP * (rowW * 0.48), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  items.forEach((item, i) => {
    // Reveal bottom (#5) first upward to #1 for true Top-5 tension!
    const revealOrder = n - 1 - i;
    const enterT = 0.14 + revealOrder * 0.24;
    const p = easeOutBack(progress(localTime, enterT, 0.56));
    const exitP = getStaggerExit(phase.exitRaw, i, n, true);
    const y = startY + i * (rowH + gap);
    const isFirst = i === 0;
    const breathe = isFirst ? 1 + Math.sin(localTime * 3.4) * 0.018 : 1;

    // Anticipation dashed ghost slot before card slams in
    if (p < 0.08 && exitP === 0) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(isFirst ? sem.gold : palette.accent, 0.25);
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 10]);
      drawSafeRoundRect(ctx, padX, y, rowW, rowH, 18);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, enterT - 0.02, 0.3)) * (1 - exitP));
    ctx.translate(width / 2, y + rowH / 2);
    ctx.scale((0.86 + 0.14 * p) * breathe, (0.86 + 0.14 * p) * breathe);
    const hx = -rowW / 2;
    const hy = -rowH / 2;

    if (isFirst) {
      ctx.shadowColor = hexToRgba(sem.gold, 0.42);
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      const g = ctx.createLinearGradient(hx, hy, hx + rowW, hy + rowH);
      g.addColorStop(0, mixHex(palette.accent, sem.gold, 0.35));
      g.addColorStop(1, mixHex(palette.accent, '#000000', 0.14));
      ctx.fillStyle = g;
      drawSafeRoundRect(ctx, hx, hy, rowW, rowH, 20);
      ctx.fill();
      ctx.shadowBlur = 0;

      drawDiagonalSheen(ctx, hx, hy, rowW, rowH, 20, localTime * 0.48, '#FFFFFF', 0.26);
      drawBorderBeam(ctx, hx, hy, rowW, rowH, 20, sem.gold, localTime * 0.44, 0.92, 3);
      drawVectorCrown(ctx, hx + 46, hy - 14 + Math.sin(localTime * 3.8) * 3, 20, sem.gold);
    } else {
      drawRowSurface(ctx, palette, hx, hy, rowW, rowH, 18, 0.2);
    }

    const fg = isFirst ? getContrastText(mixHex(palette.accent, sem.gold, 0.25)) : palette.text;
    ctx.font = `900 ${isPortrait ? 40 : 38}px ${FONT_MONO}`;
    ctx.fillStyle = isFirst ? fg : palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${i + 1}`, hx + 28, 2);

    const pillW = item.value.trim()
      ? drawValuePill(ctx, item.value, hx + rowW - 24, 0, isFirst ? sem.gold : palette.accent, isPortrait ? 160 : 200, 36, isFirst)
      : 0;

    const tx = hx + (isPortrait ? 114 : 122);
    const tw = Math.max(80, rowW - (isPortrait ? 142 : 150) - (pillW > 0 ? pillW + 16 : 0));
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 18, isPortrait ? 31 : 29, 16, 800, FONT_DISPLAY, 2, 1.12);
    drawFittedTextCenteredY(ctx, tFit, tx, 0, fg, 800, FONT_DISPLAY);
    ctx.restore();
  });
}

/* ============================================================================
 *  12. TIER LIST (S / A / B / C / D) — Iconic saturated tier board w/ S-sheen
 * ========================================================================== */
function listTierRanks(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'grid');
  const isEn = sctx.outputLanguage === 'en';
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: isEn ? 'TIER LIST' : 'TIER LİSTESİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const tiers = [
    { letter: 'S', label: isEn ? 'PEAK' : 'ZİRVE', color: '#EF4444' },
    { letter: 'A', label: isEn ? 'STRONG' : 'GÜÇLÜ', color: '#F97316' },
    { letter: 'B', label: isEn ? 'GOOD' : 'İYİ', color: '#F59E0B' },
    { letter: 'C', label: isEn ? 'SOLID' : 'ORTA', color: '#10B981' },
    { letter: 'D', label: isEn ? 'LOW' : 'DÜŞÜK', color: '#38BDF8' },
  ];

  const padX = isPortrait ? 54 : 112;
  const rowW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 16 : 14;
  const rowH = Math.min(isPortrait ? 142 : 102, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 24 + (availH - (n * rowH + (n - 1) * gap)) * 0.34;
  const tierBoxW = isPortrait ? 104 : 122;
  const cyclePos = getCycleFloat(sctx, n, 0.8);

  items.forEach((item, i) => {
    const tier = tiers[i % tiers.length];
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.12, 0.54));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const y = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate((1 - enterP) * -52 + exitP * 60, 0);

    // Tray card
    drawRowSurface(ctx, palette, padX, y, rowW, rowH, 16, i === 0 ? Math.max(0.65, focus) : focus, tier.color);

    // Saturated gradient tier rank block
    const tGrad = ctx.createLinearGradient(padX, y, padX + tierBoxW, y + rowH);
    tGrad.addColorStop(0, mixHex(tier.color, '#FFFFFF', 0.14));
    tGrad.addColorStop(1, mixHex(tier.color, '#000000', 0.24));
    ctx.fillStyle = tGrad;
    drawCustomRoundRect(ctx, padX, y, tierBoxW, rowH, 16, 6, 6, 16);
    ctx.fill();

    if (i === 0) {
      drawDiagonalSheen(ctx, padX, y, rowW, rowH, 16, localTime * 0.48, tier.color, 0.16);
      drawBorderBeam(ctx, padX, y, rowW, rowH, 16, tier.color, localTime * 0.4, 0.82, 2.4);
    }

    ctx.font = `900 ${isPortrait ? 46 : 44}px ${FONT_DISPLAY}`;
    ctx.fillStyle = '#090D16';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tier.letter, padX + tierBoxW / 2, y + rowH / 2 + 2);

    const pillW = item.value.trim()
      ? drawValuePill(ctx, item.value, padX + rowW - 24, y + rowH / 2, tier.color, isPortrait ? 160 : 200, 34)
      : drawValuePill(ctx, tier.label, padX + rowW - 24, y + rowH / 2, tier.color, 130, 32);

    const tx = padX + tierBoxW + 28;
    const tw = Math.max(80, rowW - tierBoxW - 56 - pillW);
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 20, isPortrait ? 30 : 28, 16, 800, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, y + rowH / 2, palette.text, 800, FONT_DISPLAY);
    ctx.restore();
  });
}

/* ============================================================================
 *  13. KURULUM ADIMLARI — Connected progress pipe + checkmark state transitions
 * ========================================================================== */
function listInstallSteps(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawListAtmosphere(sctx, 'minimal', sem.emerald);
  const isEn = sctx.outputLanguage === 'en';
  const headBottom = drawListHeader(scene, sctx, { center: false, kicker: isEn ? 'SETUP GUIDE' : 'KURULUM REHBERİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 58 : 120;
  const maxW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 18 : 16;
  const rowH = Math.min(isPortrait ? 142 : 102, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 26 + (availH - (n * rowH + (n - 1) * gap)) * 0.3;
  const lineX = padX + 32;
  const activeFloat = Math.min(n - 0.01, (localTime / Math.max(1.2, sctx.duration * 0.85)) * n);
  const activeIdx = Math.floor(activeFloat);

  ctx.save();
  ctx.globalAlpha = 1 - phase.exitEased;
  if (n > 1) {
    const y0 = startY + rowH / 2;
    const y1 = startY + (n - 1) * (rowH + gap) + rowH / 2;
    ctx.strokeStyle = hexToRgba(palette.text, 0.14);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(lineX, y0);
    ctx.lineTo(lineX, y1);
    ctx.stroke();

    const fillY = y0 + (y1 - y0) * clamp(activeFloat / Math.max(1, n - 1));
    ctx.strokeStyle = sem.emerald;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(lineX, y0);
    ctx.lineTo(lineX, fillY);
    ctx.stroke();
  }
  ctx.restore();

  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.5));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const y = startY + i * (rowH + gap);
    const midY = y + rowH / 2;
    const isDone = i < activeIdx;
    const isCurrent = i === activeIdx;
    const badgeColor = isDone ? sem.emerald : isCurrent ? palette.accent : palette.card;

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    const cardX = padX + 76;
    const cardW = maxW - 76;
    drawRowSurface(
      ctx,
      palette,
      cardX + (1 - enterP) * 38,
      y,
      cardW,
      rowH,
      18,
      isCurrent ? 0.9 : isDone ? 0.25 : 0,
      isDone ? sem.emerald : palette.accent
    );

    // Circular step node
    ctx.fillStyle = badgeColor;
    ctx.strokeStyle = isDone ? sem.emerald : palette.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(lineX, midY, isCurrent ? 27 : 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (isDone) {
      drawVectorCheck(ctx, lineX, midY, 15, '#FFFFFF', 1);
    } else {
      ctx.font = `800 20px ${FONT_MONO}`;
      ctx.fillStyle = isCurrent ? getContrastText(palette.accent) : palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), lineX, midY + 1);
    }

    const statusLabel = item.value.trim() || (isEn ? (isDone ? 'DONE' : isCurrent ? 'ACTIVE' : 'NEXT') : (isDone ? 'HAZIR' : isCurrent ? 'AKTİF' : 'SIRADA'));
    const pillColor = isDone ? sem.emerald : isCurrent ? palette.accent : palette.muted;
    const pillW = drawValuePill(ctx, statusLabel, cardX + (1 - enterP) * 38 + cardW - 22, midY, pillColor, 160, 34, isDone);

    const tx = cardX + (1 - enterP) * 38 + 26;
    const tw = Math.max(80, cardW - 52 - pillW - 14);
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 22, isPortrait ? 29 : 27, 16, 700, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, midY, palette.text, 700, FONT_DISPLAY);
    ctx.restore();
  });
}

/* ============================================================================
 *  14. FPS / HIZ KIYASLAMA — Benchmark grid chart w/ leader crown & live pulse
 * ========================================================================== */
function listFpsPerformance(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawListAtmosphere(sctx, 'grid', sem.cyan);
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: sctx.outputLanguage === 'en' ? 'PERFORMANCE / FPS' : 'PERFORMANS / FPS', kickerColor: sem.cyan });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 60 : 124;
  const maxW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 40);
  const rowH = Math.min(isPortrait ? 150 : 108, availH / n);
  const startY = headBottom + 28 + (availH - n * rowH) * 0.28;

  // Vertical reference dashed grid lines behind bars
  ctx.save();
  ctx.globalAlpha = 0.14 * (1 - phase.exitEased);
  ctx.strokeStyle = palette.text;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 8]);
  for (let g = 1; g <= 4; g++) {
    const gx = padX + (maxW / 4) * g;
    ctx.beginPath();
    ctx.moveTo(gx, startY);
    ctx.lineTo(gx, startY + n * rowH - 12);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();

  items.forEach((item, i) => {
    const p = easeOutExpo(progress(localTime, 0.12 + i * 0.12, 0.85));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const y = startY + i * rowH;
    const basePct = extractPercentRatio(item.value, i, n);
    const jitter = p > 0.85 ? Math.sin(localTime * 4.5 + i * 1.3) * 0.018 : 0;
    const frac = clamp(basePct * p * (1 - exitP * 0.55) + jitter, 0.08, 1);
    const isBest = i === 0;
    const barColor = isBest ? sem.emerald : palette.accent;

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.08 + i * 0.12, 0.3)) * (1 - exitP));

    const valStr = item.value.trim() || `${Math.round(frac * 120)} FPS`;
    ctx.font = `800 ${isPortrait ? 23 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = isBest ? sem.emeraldSoft : palette.text;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(valStr, padX + maxW, y + 2, 180);

    const tFit = fitTextLayout(ctx, item.title, maxW - 196, 36, isPortrait ? 28 : 26, 16, 800, FONT_DISPLAY, 1, 1.1);
    ctx.font = `800 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = isBest ? palette.text : palette.text;
    ctx.textAlign = 'left';
    ctx.fillText(tFit.lines[0] || '', padX, y);

    const trackY = y + (isPortrait ? 46 : 42);
    const barH = isPortrait ? 34 : 30;
    ctx.fillStyle = hexToRgba(palette.card, 0.9);
    drawSafeRoundRect(ctx, padX, trackY, maxW, barH, 11);
    ctx.fill();

    const fw = Math.max(barH, maxW * frac);
    const bGrad = ctx.createLinearGradient(padX, trackY, padX + fw, trackY);
    bGrad.addColorStop(0, mixHex(barColor, '#000000', 0.18));
    bGrad.addColorStop(1, mixHex(barColor, '#FFFFFF', 0.16));
    ctx.fillStyle = bGrad;
    drawSafeRoundRect(ctx, padX, trackY, fw, barH, 11);
    ctx.fill();

    if (isBest) {
      drawDiagonalSheen(ctx, padX, trackY, fw, barH, 11, localTime * 0.52, '#FFFFFF', 0.3);
    }
    ctx.restore();
  });
}

/* ============================================================================
 *  15. YILDIZLI PUANLAMA — Golden 5-star review scorecard + average summary pill
 * ========================================================================== */
function listStarRatings(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawListAtmosphere(sctx, 'minimal', sem.gold);
  const isEn = sctx.outputLanguage === 'en';
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: isEn ? 'SCORECARD' : 'PUANLAMA TABLOSU', kickerColor: sem.gold });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 58 : 124;
  const maxW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 62);
  const gap = isPortrait ? 16 : 15;
  const rowH = Math.min(isPortrait ? 140 : 98, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 24 + (availH - (n * rowH + (n - 1) * gap)) * 0.25;
  const cyclePos = getCycleFloat(sctx, n, 0.8);

  const starCounts: number[] = [];

  items.forEach((item, i) => {
    const numMatch = /(\d(?:[.,]\d)?)/.exec(item.value || '');
    const score = numMatch
      ? clamp(parseFloat(numMatch[1].replace(',', '.')), 1, 5)
      : Math.max(3, 5 - (i % 3));
    starCounts.push(score);
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.52));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const y = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate((1 - enterP) * -40 + exitP * 40, 0);
    drawRowSurface(ctx, palette, padX, y, maxW, rowH, 18, focus, sem.gold);

    const starR = isPortrait ? 14 : 16;
    const starStep = isPortrait ? 34 : 40;
    const scoreW = 74;
    const starsTotalW = 4 * starStep + starR * 2;
    const starStartX = padX + maxW - 26 - scoreW - starsTotalW + starR;

    const tx = padX + 28;
    const tw = Math.max(80, starStartX - starR - tx - 18);
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 20, isPortrait ? 29 : 27, 16, 800, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, y + rowH / 2, palette.text, 800, FONT_DISPLAY);

    for (let s = 0; s < 5; s++) {
      const sp = easeOutBack(progress(localTime, 0.24 + i * 0.09 + s * 0.07, 0.36));
      const lit = s < Math.round(score);
      const sx = starStartX + s * starStep;
      const sy = y + rowH / 2;
      const twinkle = lit ? 1 + Math.sin(localTime * 4 + i + s * 0.8) * 0.07 : 1;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(sp * twinkle, sp * twinkle);
      drawVectorStar(
        ctx,
        0,
        0,
        starR,
        lit ? sem.gold : hexToRgba(palette.muted, 0.24),
        lit ? mixHex(sem.gold, '#FFFFFF', 0.35) : undefined
      );
      ctx.restore();
    }

    // Score readout pill
    ctx.font = `800 20px ${FONT_MONO}`;
    ctx.fillStyle = sem.gold;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${score.toFixed(1)}`, padX + maxW - 26, y + rowH / 2 + 1);
    ctx.restore();
  });

  // Average pill footer
  const avg = starCounts.reduce((a, b) => a + b, 0) / Math.max(1, starCounts.length);
  const footY = Math.min(height - safeBottom - 16, startY + n * (rowH + gap) + 18);
  ctx.save();
  ctx.globalAlpha = clamp(easeOutCubic(progress(localTime, 0.35, 0.45)) * (1 - phase.exitEased));
  const aw = 236;
  ctx.fillStyle = sem.gold;
  drawSafeRoundRect(ctx, width / 2 - aw / 2, footY - 19, aw, 38, 19);
  ctx.fill();
  drawVectorStar(ctx, width / 2 - aw / 2 + 26, footY, 10, '#0F172A');
  ctx.font = `800 17px ${FONT_MONO}`;
  ctx.fillStyle = '#0F172A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${isEn ? 'AVERAGE' : 'ORTALAMA'}  ${avg.toFixed(1)} / 5.0`, width / 2 + 12, footY + 1);
  ctx.restore();
}

/* ============================================================================
 *  16. YAP / YAPMA İKİLİSİ — Crystal-clear emerald vs crimson dual columns
 * ========================================================================== */
function listDosAndDonts(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  const light = isLightPalette(palette);
  drawListAtmosphere(sctx, 'grid');
  const isEn = sctx.outputLanguage === 'en';
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: isEn ? "DO / DON'T GUIDE" : 'YAP / YAPMA REHBERİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 6);
  const dos = items.filter((_, i) => i % 2 === 0);
  const donts = items.filter((_, i) => i % 2 === 1);
  const safeDonts = donts.length > 0 ? donts : dos;

  const padX = isPortrait ? 56 : 108;
  const availH = Math.max(280, height - headBottom - safeBottom - 36);
  const enterP = easeOutExpo(progress(localTime, 0.1, 0.56));
  const exitP = phase.exitEased;

  const drawCol = (
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    accent: string,
    isDo: boolean,
    rows: ListItem[],
    dirX: number
  ) => {
    const hdrH = isPortrait ? 60 : 64;
    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate((1 - enterP) * dirX * 58 + exitP * dirX * 54, 0);

    drawRowSurface(ctx, palette, x, y, w, h, 24, 0.35, accent);

    // Clipped semantic header band
    ctx.save();
    drawSafeRoundRect(ctx, x, y, w, h, 24);
    ctx.clip();
    const hg = ctx.createLinearGradient(x, y, x + w, y);
    hg.addColorStop(0, accent);
    hg.addColorStop(1, mixHex(accent, '#000000', 0.22));
    ctx.fillStyle = hg;
    ctx.fillRect(x, y, w, hdrH);
    drawDiagonalSheen(ctx, x, y, w, hdrH, 0, localTime * 0.3 + (isDo ? 0 : 0.5), '#FFFFFF', 0.2);
    ctx.restore();

    if (isDo) drawVectorCheck(ctx, x + 34, y + hdrH / 2, 13, '#FFFFFF', 1);
    else drawVectorCross(ctx, x + 34, y + hdrH / 2, 12, '#FFFFFF');
    ctx.font = `800 ${isPortrait ? 22 : 21}px ${FONT_MONO}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 56, y + hdrH / 2 + 1);

    const rh = Math.max(58, (h - hdrH - 30) / Math.max(1, rows.length));
    rows.forEach((it, idx) => {
      const rp = easeOutCubic(progress(localTime, 0.22 + idx * 0.13 + (isDo ? 0 : 0.08), 0.44));
      const ry = y + hdrH + 16 + idx * rh;
      ctx.save();
      ctx.globalAlpha = clamp(enterP * rp * (1 - exitP));
      ctx.translate((1 - rp) * dirX * 18, 0);

      ctx.fillStyle = hexToRgba(accent, light ? 0.09 : 0.13);
      drawSafeRoundRect(ctx, x + 18, ry + 6, w - 36, Math.max(46, rh - 14), 14);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(accent, 0.26);
      ctx.lineWidth = 1.25;
      ctx.stroke();

      const iy = ry + 6 + Math.max(46, rh - 14) / 2;
      if (isDo) drawVectorCheck(ctx, x + 42, iy, 10, accent, rp);
      else drawVectorCross(ctx, x + 42, iy, 9, accent);

      const tFit = fitTextLayout(ctx, it.title, w - 92, rh - 22, isPortrait ? 26 : 25, 14, 700, FONT_DISPLAY, 2, 1.14);
      drawFittedTextCenteredY(ctx, tFit, x + 64, iy, palette.text, 700, FONT_DISPLAY);
      ctx.restore();
    });

    ctx.restore();
  };

  if (!isPortrait) {
    const gap = 36;
    const cw = (width - padX * 2 - gap) / 2;
    const ch = Math.min(480, availH);
    const y = headBottom + 24;
    drawCol(padX, y, cw, ch, isEn ? "DO'S" : 'YAPILACAKLAR', sem.emerald, true, dos, -1);
    drawCol(padX + cw + gap, y, cw, ch, isEn ? "DON'TS" : 'YAPILMAYACAKLAR', sem.crimson, false, safeDonts, 1);
  } else {
    const gap = 22;
    const cw = width - padX * 2;
    const ch = Math.min(420, (availH - gap) / 2);
    const y = headBottom + 22;
    drawCol(padX, y, cw, ch, isEn ? "DO'S" : 'YAPILACAKLAR', sem.emerald, true, dos, -1);
    drawCol(padX, y + ch + gap, cw, ch, isEn ? "DON'TS" : 'YAPILMAYACAKLAR', sem.crimson, false, safeDonts, 1);
  }
}

/* ============================================================================
 *  17. ZAMAN DAMGALARI — Broadcast chapter index w/ live active scrub bar
 * ========================================================================== */
function listTimestampsChapters(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'minimal');
  const headBottom = drawListHeader(scene, sctx, { center: false, kicker: sctx.outputLanguage === 'en' ? 'CHAPTERS & DURATION' : 'BÖLÜMLER & SÜRE' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 58 : 124;
  const maxW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 16 : 14;
  const rowH = Math.min(isPortrait ? 140 : 98, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 26 + (availH - (n * rowH + (n - 1) * gap)) * 0.3;

  const span = Math.max(1.2, sctx.duration * 0.85);
  const activeFloat = Math.min(n - 0.001, (localTime / span) * n);
  const activeIdx = Math.floor(activeFloat);
  const subFrac = activeFloat - activeIdx;

  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.5));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const y = startY + i * (rowH + gap);
    const isHot = i === activeIdx;
    const timecode = item.value.trim() || `0${i}:00`;

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate((1 - enterP) * 44 + exitP * 48, 0);

    drawRowSurface(ctx, palette, padX, y, maxW, rowH, 16, isHot ? 0.95 : 0.08);
    if (isHot) {
      drawBorderBeam(ctx, padX, y, maxW, rowH, 16, palette.accent, localTime * 0.44, 0.82, 2.2);
    }

    // Mini inline scrub bar along the bottom edge of the playing chapter
    if (isHot) {
      ctx.save();
      drawSafeRoundRect(ctx, padX, y, maxW, rowH, 16);
      ctx.clip();
      ctx.fillStyle = palette.accent;
      ctx.fillRect(padX, y + rowH - 5, maxW * clamp(subFrac), 5);
      ctx.restore();
    }

    const pillW = isPortrait ? 138 : 154;
    const pillH = Math.min(48, rowH - 32);
    ctx.fillStyle = isHot ? palette.accent : hexToRgba(palette.accent, 0.18);
    drawSafeRoundRect(ctx, padX + 18, y + (rowH - pillH) / 2, pillW, pillH, 12);
    ctx.fill();

    ctx.font = `800 ${isPortrait ? 20 : 21}px ${FONT_MONO}`;
    ctx.fillStyle = isHot ? getContrastText(palette.accent) : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(timecode, padX + 18 + pillW / 2, y + rowH / 2 + 1);

    const tx = padX + pillW + 42;
    const tw = Math.max(80, maxW - pillW - 108);
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 22, isPortrait ? 29 : 27, 16, 800, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, y + rowH / 2, palette.text, 800, FONT_DISPLAY);

    // Right playhead indicator triangle
    drawPlayTriangle(
      ctx,
      padX + maxW - 36,
      y + rowH / 2,
      isHot ? 14 : 11,
      isHot ? palette.accent : hexToRgba(palette.muted, 0.35)
    );
    ctx.restore();
  });
}

/* ============================================================================
 *  18. MİNİ SÖZLÜK ("NEDİR?") — Term badge notched cleanly into definition card
 * ========================================================================== */
function listMiniGlossary(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  drawListAtmosphere(sctx, 'grid');
  const isEn = sctx.outputLanguage === 'en';
  const headBottom = drawListHeader(scene, sctx, { center: true, kicker: isEn ? 'GLOSSARY' : 'TERİM SÖZLÜĞÜ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 56 : 118;
  const maxW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 18 : 16;
  const rowH = Math.min(isPortrait ? 156 : 108, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 26 + (availH - (n * rowH + (n - 1) * gap)) * 0.32;
  const cyclePos = getCycleFloat(sctx, n, 0.78);

  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.12, 0.56));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const y = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate(0, (1 - enterP) * 28 + exitP * 24);

    drawRowSurface(ctx, palette, padX, y, maxW, rowH, 18, focus);

    const termW = Math.min(isPortrait ? 250 : 280, maxW * 0.36);
    const tg = ctx.createLinearGradient(padX, y, padX + termW, y + rowH);
    tg.addColorStop(0, mixHex(palette.accent, '#FFFFFF', 0.12));
    tg.addColorStop(1, mixHex(palette.accent, '#000000', 0.2));
    ctx.fillStyle = tg;
    drawCustomRoundRect(ctx, padX, y, termW, rowH, 18, 6, 6, 18);
    ctx.fill();

    // Pointer notch linking term -> definition
    ctx.fillStyle = mixHex(palette.accent, '#000000', 0.12);
    ctx.beginPath();
    ctx.moveTo(padX + termW - 1, y + rowH / 2 - 12);
    ctx.lineTo(padX + termW + 13, y + rowH / 2);
    ctx.lineTo(padX + termW - 1, y + rowH / 2 + 12);
    ctx.closePath();
    ctx.fill();

    const termText = safeUpperTr(item.value.trim() || `${isEn ? 'TERM' : 'TERİM'} ${i + 1}`);
    const termFit = fitTextLayout(ctx, termText, termW - 30, rowH - 20, isPortrait ? 24 : 23, 14, 900, FONT_DISPLAY, 2, 1.12);
    drawFittedTextCenteredY(ctx, termFit, padX + termW / 2, y + rowH / 2, getContrastText(palette.accent), 900, FONT_DISPLAY, 'center');

    const dx = padX + termW + 30;
    const dw = Math.max(80, maxW - termW - 56);
    const dFit = fitTextLayout(ctx, item.title, dw, rowH - 20, isPortrait ? 27 : 25, 15, 600, FONT_BODY, 3, 1.24);
    drawFittedTextCenteredY(ctx, dFit, dx, y + rowH / 2, palette.text, 600, FONT_BODY);

    ctx.restore();
  });
}

/* ============================================================================
 *  19. GÖREV TAKİP LİSTESİ — RPG objective HUD w/ overall completion bar
 * ========================================================================== */
function listQuestTracker(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawListAtmosphere(sctx, 'radial', sem.emerald);
  const isEn = sctx.outputLanguage === 'en';
  const headBottom = drawListHeader(scene, sctx, { center: false, kicker: isEn ? 'QUEST TRACKER' : 'GÖREV TAKİBİ', kickerColor: sem.emerald });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const padX = isPortrait ? 58 : 124;
  const maxW = width - padX * 2;
  const topBarH = 44;
  const availH = Math.max(260, height - headBottom - safeBottom - 44 - topBarH);
  const gap = isPortrait ? 16 : 14;
  const rowH = Math.min(isPortrait ? 138 : 96, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 20;

  const doneCount = items.filter((_, i) => localTime > 0.35 + i * 0.28).length;
  const pct = doneCount / Math.max(1, n);

  // Top overall quest progress strip
  ctx.save();
  ctx.globalAlpha = 1 - phase.exitEased;
  ctx.font = `800 15px ${FONT_MONO}`;
  ctx.fillStyle = sem.emeraldSoft;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${isEn ? 'PROGRESS' : 'İLERLEME'}  ${doneCount}/${n}`, padX, startY + 12);
  ctx.fillStyle = hexToRgba(palette.text, 0.12);
  drawSafeRoundRect(ctx, padX, startY + 26, maxW, 10, 5);
  ctx.fill();
  ctx.fillStyle = sem.emerald;
  drawSafeRoundRect(ctx, padX, startY + 26, Math.max(12, maxW * pct), 10, 5);
  ctx.fill();
  ctx.restore();

  const rowsTop = startY + topBarH + 14;
  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.48));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const done = localTime > 0.35 + i * 0.28;
    const checkP = easeOutExpo(progress(localTime, 0.35 + i * 0.28, 0.4));
    const y = rowsTop + i * (rowH + gap);
    const midY = y + rowH / 2;

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate((1 - enterP) * -40 + exitP * 40, 0);
    drawRowSurface(ctx, palette, padX, y, maxW, rowH, 18, done ? 0.65 : 0.1, done ? sem.emerald : palette.accent);

    // Objective square checkbox
    const boxS = 40;
    const bx = padX + 24;
    const by = midY - boxS / 2;
    ctx.fillStyle = done ? sem.emerald : hexToRgba(palette.text, 0.08);
    drawSafeRoundRect(ctx, bx, by, boxS, boxS, 11);
    ctx.fill();
    ctx.strokeStyle = done ? sem.emerald : hexToRgba(palette.accent, 0.45);
    ctx.lineWidth = 2;
    ctx.stroke();

    if (done) {
      drawVectorCheck(ctx, bx + boxS / 2, by + boxS / 2, 13, '#FFFFFF', checkP);
    }

    const statusText = safeUpperTr(item.value.trim() || (isEn ? (done ? 'COMPLETED' : 'ACTIVE') : (done ? 'TAMAMLANDI' : 'DEVAM')));
    const pillW = drawValuePill(ctx, statusText, padX + maxW - 24, midY, done ? sem.emerald : palette.accent, 185, 34, done);

    const tx = bx + boxS + 24;
    const tw = Math.max(80, maxW - (tx - padX) - pillW - 44);
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 20, isPortrait ? 29 : 27, 16, 700, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, midY, done ? hexToRgba(palette.text, 0.85) : palette.text, 700, FONT_DISPLAY);
    ctx.restore();
  });
}

/* ============================================================================
 *  20. SÜRÜM YAMA LİSTESİ — Launcher release notes w/ semantic tag pills
 * ========================================================================== */
function listPatchChangelog(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, phase } = sctx;
  const sem = getSemanticColors(palette);
  drawListAtmosphere(sctx, 'minimal');
  const headBottom = drawListHeader(scene, sctx, { center: false, kicker: sctx.outputLanguage === 'en' ? 'RELEASE NOTES' : 'SÜRÜM DEĞİŞİKLİKLERİ' });
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = getSafeItems(scene, 5);
  const n = items.length;

  const fallbackTags = [
    { label: 'YENİ', color: sem.emerald },
    { label: 'GÜÇLENDİ', color: sem.cyan },
    { label: 'DÜZELTME', color: sem.amber },
  ];

  const padX = isPortrait ? 58 : 124;
  const maxW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 36);
  const gap = isPortrait ? 16 : 15;
  const rowH = Math.min(isPortrait ? 140 : 98, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 26 + (availH - (n * rowH + (n - 1) * gap)) * 0.3;
  const cyclePos = getCycleFloat(sctx, n, 0.8);

  items.forEach((item, i) => {
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.11, 0.52));
    const exitP = getStaggerExit(phase.exitRaw, i, n, false);
    const focus = getFocusWeight(cyclePos, i, n) * (1 - exitP);
    const y = startY + i * (rowH + gap);

    const valUpper = safeUpperTr(item.value);
    const tag = /yeni|new|eklen/i.test(valUpper)
      ? { label: 'YENİ', color: sem.emerald }
      : /düzelt|fix|hata|bug/i.test(valUpper)
        ? { label: 'DÜZELTME', color: sem.amber }
        : /kaldır|sil/i.test(valUpper)
          ? { label: 'KALDIRILDI', color: sem.crimson }
          : fallbackTags[i % fallbackTags.length];

    ctx.save();
    ctx.globalAlpha = clamp(enterP * (1 - exitP));
    ctx.translate((1 - enterP) * 44 + exitP * 44, 0);

    drawRowSurface(ctx, palette, padX, y, maxW, rowH, 16, focus, tag.color);
    // Semantic left rail accent bar
    ctx.fillStyle = tag.color;
    drawSafeRoundRect(ctx, padX, y + 14, 7, rowH - 28, 3.5);
    ctx.fill();

    if (focus > 0.35) {
      drawDiagonalSheen(ctx, padX, y, maxW, rowH, 16, localTime * 0.44, tag.color, 0.12);
    }

    const pillW = isPortrait ? 138 : 150;
    const pillH = Math.min(42, rowH - 34);
    ctx.fillStyle = tag.color;
    drawSafeRoundRect(ctx, padX + 24, y + (rowH - pillH) / 2, pillW, pillH, 10);
    ctx.fill();
    ctx.font = `800 ${isPortrait ? 16 : 17}px ${FONT_MONO}`;
    ctx.fillStyle = getContrastText(tag.color);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag.label, padX + 24 + pillW / 2, y + rowH / 2 + 1);

    const rightValW = item.value.trim()
      ? drawValuePill(ctx, item.value, padX + maxW - 24, y + rowH / 2, tag.color, 150, 32)
      : 0;

    const tx = padX + pillW + 46;
    const tw = Math.max(80, maxW - pillW - 72 - (rightValW > 0 ? rightValW + 14 : 0));
    const tFit = fitTextLayout(ctx, item.title, tw, rowH - 20, isPortrait ? 28 : 26, 15, 700, FONT_DISPLAY, 2, 1.14);
    drawFittedTextCenteredY(ctx, tFit, tx, y + rowH / 2, palette.text, 700, FONT_DISPLAY);

    ctx.restore();
  });
}
