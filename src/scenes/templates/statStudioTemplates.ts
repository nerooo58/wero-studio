import { StatScene } from '../../types';
import {
  drawRoundedRect,
  getLuminance,
  hexToRgba,
  wrapTextLines,
} from '../../engine/canvasHelpers';
import { clamp, easeInOutCubic, easeOutExpo, lerp } from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import { getStatFieldValue } from '../statTemplateFields';

// ─────────────────────────────────────────────────────────────────────────────
// Shared helpers scoped exclusively to İstatistik / Büyük Sayı templates 31–40
// ─────────────────────────────────────────────────────────────────────────────

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function trUpper(str: string): string {
  return (str || '').toLocaleUpperCase('tr-TR');
}

function isLightPalette(bgHex: string): boolean {
  return getLuminance(bgHex) > 0.56;
}

function easeOutQuint(t: number): number {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 5);
}

function easeOutBackSoft(t: number): number {
  const x = clamp(t);
  const c1 = 1.25;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function stageP(p: number, start: number, span: number): number {
  return clamp((p - start) / Math.max(0.001, span), 0, 1);
}

function parseNumber(text: string, fallback = 0): number {
  if (!text) return fallback;
  let clean = text.replace(/[^\d.,-]/g, '');
  if (!clean) return fallback;
  if (/^\d{1,3}(\.\d{3})+$/.test(clean)) {
    clean = clean.replace(/\./g, '');
  } else {
    clean = clean.replace(',', '.');
  }
  const n = parseFloat(clean);
  return Number.isFinite(n) ? n : fallback;
}

function parsePercent(text: string, fallback = 75): number {
  const slash = (text || '').match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/);
  if (slash) {
    const a = parseNumber(slash[1], 0);
    const b = Math.max(1, parseNumber(slash[2], 100));
    return clamp((a / b) * 100, 0, 100);
  }
  const n = parseNumber(text, fallback);
  if (n > 0 && n <= 10 && !text.includes('%')) return clamp(n * 10, 0, 100);
  return clamp(n, 0, 100);
}

function animateNumericText(raw: string, progress01: number): string {
  const s = (raw || '').trim();
  const match = s.match(/([^\d-]*)(\d+(?:[.,]\d+)*)(.*)/);
  if (!match) return s;
  const [, pre, numStr, post] = match;
  const isThousands = /^\d{1,3}(\.\d{3})+$/.test(numStr);
  const hasCommaDec = !isThousands && numStr.includes(',');
  const hasDotDec = !isThousands && numStr.includes('.');
  const target = parseNumber(numStr, 0);
  const cur = target * clamp(progress01);

  let formatted = '';
  if (isThousands) {
    formatted = Math.round(cur).toLocaleString('tr-TR');
  } else if (hasCommaDec || hasDotDec) {
    const decPart = (hasCommaDec ? numStr.split(',')[1] : numStr.split('.')[1]) || '';
    const dec = Math.min(2, decPart.length);
    formatted = cur.toFixed(dec);
    if (hasCommaDec) formatted = formatted.replace('.', ',');
  } else {
    formatted = String(Math.round(cur));
  }
  return `${pre}${formatted}${post}`;
}

function parseTimeSec(text: string): number {
  const parts = (text || '').trim().split(':');
  if (parts.length === 2) {
    const m = parseFloat(parts[0].replace(',', '.')) || 0;
    const s = parseFloat(parts[1].replace(',', '.')) || 0;
    return m * 60 + s;
  }
  return parseNumber(text, 0);
}

function formatTimeSec(sec: number, showTenths: boolean): string {
  const clamped = Math.max(0, sec);
  const m = Math.floor(clamped / 60);
  const s = clamped - m * 60;
  const mStr = String(m).padStart(2, '0');
  if (showTenths) {
    return `${mStr}:${s.toFixed(1).padStart(4, '0')}`;
  }
  return `${mStr}:${String(Math.floor(s)).padStart(2, '0')}`;
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxFontSize: number,
  minFontSize: number,
  maxLines: number,
  fontWeight: number | string,
  fontFamily: string
): { fontSize: number; lines: string[] } {
  const clean = (text || '').trim();
  if (!clean) return { fontSize: maxFontSize, lines: [] };
  let size = maxFontSize;
  while (size > minFontSize) {
    ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
    const wrapped = wrapTextLines(ctx, clean, maxWidth, maxLines + 2);
    if (wrapped.length <= maxLines) {
      if (wrapped.every((ln) => ctx.measureText(ln).width <= maxWidth + 2)) {
        return { fontSize: size, lines: wrapped };
      }
    }
    size -= Math.max(2, Math.round(size * 0.06));
  }
  ctx.font = `${fontWeight} ${minFontSize}px ${fontFamily}`;
  return { fontSize: minFontSize, lines: wrapTextLines(ctx, clean, maxWidth, maxLines) };
}

function drawLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
  align: CanvasTextAlign = 'left'
): void {
  ctx.textAlign = align;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x, y + i * lineHeight);
  }
}

function drawDepthPool(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  alpha: number
): void {
  if (alpha <= 0.002 || rx <= 2 || ry <= 2) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  grad.addColorStop(0, hexToRgba(color, alpha));
  grad.addColorStop(0.55, hexToRgba(color, alpha * 0.35));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFineGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color: string,
  alpha: number,
  step: number
): void {
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = step; x < width; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = step; y < height; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawElevatedPanel(
  ctx: CanvasRenderingContext2D,
  box: Box,
  radius: number,
  bgHex: string,
  surfaceHex: string,
  borderColor: string,
  borderAlpha: number,
  opts?: { shadowAlpha?: number; fillAlpha?: number; lineWidth?: number; glowColor?: string; glowAlpha?: number }
): void {
  const light = isLightPalette(bgHex);
  const fillAlpha = opts?.fillAlpha ?? (light ? 0.94 : 0.88);
  const shadowAlpha = opts?.shadowAlpha ?? (light ? 0.08 : 0.36);

  ctx.save();
  if (shadowAlpha > 0) {
    ctx.shadowColor = light ? hexToRgba('#0F172A', shadowAlpha) : hexToRgba('#000000', shadowAlpha);
    ctx.shadowBlur = light ? 22 : 30;
    ctx.shadowOffsetY = light ? 8 : 10;
  }
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fillStyle = hexToRgba(surfaceHex, fillAlpha);
  ctx.fill();
  ctx.restore();

  if (opts?.glowColor && (opts.glowAlpha ?? 0) > 0.005) {
    ctx.save();
    drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.clip();
    drawDepthPool(
      ctx,
      box.x + box.w * 0.25,
      box.y + box.h * 0.2,
      Math.max(box.w, box.h) * 0.65,
      Math.max(box.w, box.h) * 0.45,
      opts.glowColor,
      opts.glowAlpha ?? 0
    );
    ctx.restore();
  }

  ctx.save();
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.strokeStyle = hexToRgba(borderColor, borderAlpha);
  ctx.lineWidth = opts?.lineWidth ?? 1.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(box.x + radius, box.y + 1);
  ctx.lineTo(box.x + box.w - radius, box.y + 1);
  ctx.strokeStyle = light ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawSheenSweep(
  ctx: CanvasRenderingContext2D,
  box: Box,
  radius: number,
  tNorm: number,
  color: string,
  alpha: number
): void {
  if (tNorm <= -0.25 || tNorm >= 1.25 || alpha <= 0.004) return;
  ctx.save();
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.clip();
  const bandW = Math.max(80, box.w * 0.22);
  const cx = box.x - bandW + tNorm * (box.w + bandW * 2);
  const grad = ctx.createLinearGradient(cx - bandW, box.y, cx + bandW, box.y + box.h);
  grad.addColorStop(0, hexToRgba(color, 0));
  grad.addColorStop(0.5, hexToRgba(color, alpha));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  fontSize: number,
  bgColor: string,
  textColor: string,
  opts?: {
    borderColor?: string;
    borderWidth?: number;
    padX?: number;
    padY?: number;
    align?: 'left' | 'center' | 'right';
    maxW?: number;
    mono?: boolean;
    weight?: number;
    radius?: number;
  }
): Box {
  const family = opts?.mono ? FONT_MONO : FONT_DISPLAY;
  const weight = opts?.weight ?? 700;
  ctx.save();
  ctx.font = `${weight} ${fontSize}px ${family}`;
  const rawW = ctx.measureText(text).width;
  const padX = opts?.padX ?? Math.round(fontSize * 0.85);
  const padY = opts?.padY ?? Math.round(fontSize * 0.42);
  const maxW = opts?.maxW ?? 9999;
  const w = Math.min(maxW, rawW + padX * 2);
  const h = fontSize + padY * 2;
  const align = opts?.align ?? 'left';
  const bx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  const by = y - h / 2;
  const r = opts?.radius ?? h / 2;

  drawRoundedRect(ctx, bx, by, w, h, r);
  ctx.fillStyle = bgColor;
  ctx.fill();
  if (opts?.borderColor) {
    ctx.strokeStyle = opts.borderColor;
    ctx.lineWidth = opts.borderWidth ?? 1.5;
    ctx.stroke();
  }

  let drawText = text;
  if (rawW > w - padX * 1.6) {
    const fitted = fitText(ctx, text, w - padX * 1.4, fontSize, Math.max(10, fontSize - 6), 1, weight, family);
    drawText = fitted.lines[0] || text;
    ctx.font = `${weight} ${fitted.fontSize}px ${family}`;
  }

  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(drawText, bx + w / 2, by + h / 2 + 1);
  ctx.restore();
  return { x: bx, y: by, w, h };
}

function getSafeArea(sctx: SceneRenderContext): Box {
  const { width, height, isPortrait } = sctx;
  const padX = isPortrait ? 58 : 88;
  const topY = isPortrait ? 76 : 56;
  const safeBottom = getWaveformSafeBottom(sctx);
  const bottomPad = isPortrait ? 38 : 30;
  return {
    x: padX,
    y: topY,
    w: width - padX * 2,
    h: Math.max(360, height - safeBottom - topY - bottomPad),
  };
}

function getPhase(sctx: SceneRenderContext) {
  const enterP = sctx.phase.enterRaw;
  const exitP = sctx.phase.exitRaw;
  return {
    enterP,
    exitP,
    vis: 1 - easeInOutCubic(exitP),
    holdT: sctx.localTime,
  };
}

/* ============================================================================
 *  31. OYUN PUANI / 5 KRİTERLİ RADAR ÖZETİ
 *  Animated 5-axis pentagon radar chart + 5 score cards + overall badge
 * ========================================================================== */
function statPentagonRadarStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, isPortrait ? width * 0.5 : area.x + area.w * 0.3, area.y + area.h * 0.48, 420, 380, palette.accent, 0.2 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getStatFieldValue(scene, 'title');
  const overallScore = getStatFieldValue(scene, 'overallScore');
  const subtitle = getStatFieldValue(scene, 'subtitle');
  const dims = [1, 2, 3, 4, 5].map((i) => ({
    name: getStatFieldValue(scene, `r${i}Name`) || `K${i}`,
    valStr: getStatFieldValue(scene, `r${i}Val`),
    ratio: clamp(parseNumber(getStatFieldValue(scene, `r${i}Val`), 8.5) / 10, 0.1, 1),
  }));

  // Header + overall pill
  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.65, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);
  drawPill(ctx, isPortrait ? area.x + area.w / 2 : area.x + area.w, area.y + (isPortrait ? tFit.fontSize + 36 : tFit.fontSize / 2 + 4), `GENEL: ${overallScore}`, isPortrait ? 19 : 22, palette.accent, '#0F172A', {
    align: isPortrait ? 'center' : 'right',
    mono: true,
    weight: 900,
    padX: 24,
    padY: 10,
  });
  ctx.restore();

  const footerH = subtitle.trim() ? (isPortrait ? 90 : 72) : 0;
  const bodyTop = area.y + (isPortrait ? 142 : 96);
  const bodyH = area.y + area.h - bodyTop - (footerH ? footerH + 22 : 0);

  const rBox: Box = isPortrait
    ? { x: area.x, y: bodyTop, w: area.w, h: Math.round(bodyH * 0.52) }
    : { x: area.x, y: bodyTop, w: Math.round(area.w * 0.52), h: bodyH };
  const sBox: Box = isPortrait
    ? { x: area.x, y: rBox.y + rBox.h + 22, w: area.w, h: bodyH - rBox.h - 22 }
    : { x: rBox.x + rBox.w + 32, y: bodyTop, w: area.w - rBox.w - 32, h: bodyH };

  // Pentagon Radar
  const animP = easeOutExpo(stageP(enterP, 0.14, 0.7));
  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.4));
  drawElevatedPanel(ctx, rBox, 28, palette.background, palette.card, palette.accent, 0.4, {
    glowColor: palette.accent,
    glowAlpha: 0.14,
  });

  const cx = rBox.x + rBox.w / 2;
  const cy = rBox.y + rBox.h / 2 + 6;
  const maxR = Math.min(rBox.w * 0.34, rBox.h * 0.34, 210);

  [0.33, 0.66, 1].forEach((sc) => {
    ctx.strokeStyle = hexToRgba(palette.text, sc === 1 ? 0.25 : 0.1);
    ctx.lineWidth = sc === 1 ? 1.8 : 1;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / 5;
      const px = cx + Math.cos(ang) * maxR * sc;
      const py = cy + Math.sin(ang) * maxR * sc;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  });
  for (let i = 0; i < 5; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / 5;
    ctx.strokeStyle = hexToRgba(palette.text, 0.12);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * maxR, cy + Math.sin(ang) * maxR);
    ctx.stroke();
    // Axis labels
    const lx = cx + Math.cos(ang) * (maxR + (isPortrait ? 34 : 44));
    const ly = cy + Math.sin(ang) * (maxR + (isPortrait ? 30 : 38));
    ctx.font = `800 ${isPortrait ? 16 : 18}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(trUpper(dims[i].name), lx, ly);
  }

  const breath = 1 + Math.sin(holdT * 2.2) * 0.025;
  ctx.beginPath();
  dims.forEach((d, i) => {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / 5;
    const r = maxR * d.ratio * animP * breath;
    const px = cx + Math.cos(ang) * r;
    const py = cy + Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fillStyle = hexToRgba(palette.accent, 0.3);
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  dims.forEach((d, i) => {
    const ang = -Math.PI / 2 + (i * Math.PI * 2) / 5;
    const r = maxR * d.ratio * animP * breath;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, 6.5, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();

  // 5 Criteria breakdown bars
  const gap = isPortrait ? 12 : 16;
  const rowH = (sBox.h - gap * 4) / 5;
  dims.forEach((d, i) => {
    const b: Box = { x: sBox.x, y: sBox.y + i * (rowH + gap), w: sBox.w, h: rowH };
    const dp = easeOutQuint(stageP(enterP, 0.14 + i * 0.08, 0.42));
    ctx.save();
    ctx.globalAlpha = vis * dp;
    ctx.translate(lerp(28, 0, dp), exitP * 12);
    drawElevatedPanel(ctx, b, 16, palette.background, palette.card, palette.accent, 0.28);
    ctx.font = `800 ${isPortrait ? 20 : 24}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.name, b.x + 24, b.y + b.h * 0.42);
    ctx.font = `900 ${isPortrait ? 22 : 26}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'right';
    ctx.fillText(`${d.valStr} / 10`, b.x + b.w - 24, b.y + b.h * 0.42);
    const barW = b.w - 48;
    const barY = b.y + b.h - 20;
    drawRoundedRect(ctx, b.x + 24, barY, barW, 8, 4);
    ctx.fillStyle = hexToRgba(palette.text, 0.1);
    ctx.fill();
    drawRoundedRect(ctx, b.x + 24, barY, Math.max(8, barW * d.ratio * animP), 8, 4);
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.restore();
  });

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.46, 0.4));
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, palette.accent, 0.4);
    const sf = fitText(ctx, subtitle, fBox.w - 48, isPortrait ? 22 : 24, 15, 2, 700, FONT_DISPLAY);
    ctx.font = `700 ${sf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = sf.fontSize * 1.25;
    drawLines(ctx, sf.lines, fBox.x + fBox.w / 2, fBox.y + (fBox.h - sf.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  32. KRONOMETRE & TUR SÜRESİ KARTI
 *  Animated ticking digital stopwatch + orbital ring + best & avg lap cards
 * ========================================================================== */
function statStopwatchLapStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);
  const cyan = '#38BDF8';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.42, 480, 320, cyan, 0.18 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 64);

  const title = getStatFieldValue(scene, 'title');
  const startStr = getStatFieldValue(scene, 'timeStart') || '00:00.0';
  const endStr = getStatFieldValue(scene, 'timeEnd') || '01:24.6';
  const bestLbl = getStatFieldValue(scene, 'bestLbl') || 'EN İYİ TUR';
  const bestVal = getStatFieldValue(scene, 'bestVal');
  const avgLbl = getStatFieldValue(scene, 'avgLbl') || 'ORTALAMA TUR';
  const avgVal = getStatFieldValue(scene, 'avgVal');

  const sSec = parseTimeSec(startStr);
  const eSec = parseTimeSec(endStr);
  const tickP = easeOutExpo(stageP(enterP, 0.1, 0.85));
  const curSec = lerp(sSec, eSec, tickP);
  const displayClock = formatTimeSec(curSec, endStr.includes('.') || startStr.includes('.'));

  // Header
  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 96 : 102);
  const lapH = isPortrait ? 190 : 156;
  const watchBox: Box = { x: area.x, y: bodyTop, w: area.w, h: area.y + area.h - bodyTop - lapH - 28 };

  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.42));
  ctx.translate(0, exitP * 18);
  drawElevatedPanel(ctx, watchBox, 32, palette.background, palette.card, cyan, 0.52, {
    lineWidth: 2,
    glowColor: cyan,
    glowAlpha: 0.16,
  });

  // Spinning outer segmented dial ring behind clock
  const wCx = watchBox.x + watchBox.w / 2;
  const wCy = watchBox.y + watchBox.h / 2;
  const dialR = Math.min(watchBox.w * 0.36, watchBox.h * 0.44, 210);
  ctx.save();
  ctx.translate(wCx, wCy);
  ctx.rotate(holdT * 0.65);
  ctx.strokeStyle = hexToRgba(cyan, 0.25);
  ctx.lineWidth = 4;
  ctx.setLineDash([12, 18]);
  ctx.beginPath();
  ctx.arc(0, 0, dialR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  ctx.font = `900 ${isPortrait ? 108 : 162}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(displayClock, wCx, wCy - 6);
  ctx.font = `800 18px ${FONT_MONO}`;
  ctx.fillStyle = cyan;
  ctx.fillText(`${startStr}  →  ${endStr}`, wCx, wCy + (isPortrait ? 78 : 104));
  ctx.restore();

  // Best & Average lap cards
  const gap = isPortrait ? 20 : 30;
  const lw = (area.w - gap) / 2;
  const ly = area.y + area.h - lapH;
  [
    { lbl: bestLbl, val: bestVal, color: '#10B981' },
    { lbl: avgLbl, val: avgVal, color: '#F59E0B' },
  ].forEach((lap, i) => {
    const b: Box = { x: area.x + i * (lw + gap), y: ly, w: lw, h: lapH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutBackSoft(stageP(enterP, 0.3 + i * 0.12, 0.45));
    drawElevatedPanel(ctx, b, 24, palette.background, palette.card, lap.color, 0.55, { lineWidth: 2 });
    ctx.font = `800 ${isPortrait ? 16 : 18}px ${FONT_MONO}`;
    ctx.fillStyle = lap.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(trUpper(lap.lbl), b.x + b.w / 2, b.y + 28);
    ctx.font = `900 ${isPortrait ? 46 : 62}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textBaseline = 'middle';
    ctx.fillText(lap.val, b.x + b.w / 2, b.y + b.h * 0.64);
    ctx.restore();
  });
}

/* ============================================================================
 *  33. MALİYET / BÜTÇE DAĞILIM HALKASI
 *  3-slice animated donut ring + center total + 3 legend rows + savings note
 * ========================================================================== */
function statBudgetDonutStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, isPortrait ? width * 0.5 : area.x + area.w * 0.28, area.y + area.h * 0.46, 420, 420, '#38BDF8', 0.15 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 70);

  const title = getStatFieldValue(scene, 'title');
  const totalLbl = getStatFieldValue(scene, 'totalLbl') || 'TOPLAM';
  const totalVal = getStatFieldValue(scene, 'totalVal');
  const subtitle = getStatFieldValue(scene, 'subtitle');
  const colors = ['#38BDF8', '#A78BFA', '#10B981'];
  const slices = [1, 2, 3].map((i) => {
    const valStr = getStatFieldValue(scene, `i${i}Val`);
    const pctMatch = valStr.match(/%\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*%/);
    const weight = pctMatch ? parseNumber(pctMatch[1] || pctMatch[2], 33) : Math.max(10, parseNumber(valStr, 33));
    return {
      name: getStatFieldValue(scene, `i${i}Name`),
      valStr,
      weight,
      color: colors[i - 1],
    };
  });
  const totalW = Math.max(1, slices.reduce((a, s) => a + s.weight, 0));

  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const footerH = subtitle.trim() ? (isPortrait ? 94 : 74) : 0;
  const bodyTop = area.y + (isPortrait ? 92 : 96);
  const bodyH = area.y + area.h - bodyTop - (footerH ? footerH + 22 : 0);
  const ringP = easeOutExpo(stageP(enterP, 0.14, 0.72));

  const rCx = isPortrait ? area.x + area.w / 2 : area.x + area.w * 0.28;
  const rCy = isPortrait ? bodyTop + bodyH * 0.29 : bodyTop + bodyH * 0.5;
  const radius = isPortrait ? Math.min(area.w * 0.27, bodyH * 0.21, 195) : Math.min(area.w * 0.19, bodyH * 0.38, 240);

  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.4));
  let startA = -Math.PI / 2;
  slices.forEach((s, idx) => {
    const sweep = (s.weight / totalW) * Math.PI * 2 * ringP;
    const active = idx === Math.floor((holdT * 0.6) % 3);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = (isPortrait ? 38 : 48) + (active ? 8 : 0);
    ctx.beginPath();
    ctx.arc(rCx, rCy, radius, startA + 0.03, startA + Math.max(0.04, sweep - 0.03));
    ctx.stroke();
    startA += sweep;
  });

  ctx.font = `800 17px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(trUpper(totalLbl), rCx, rCy - 18);
  const tvFit = fitText(ctx, totalVal, radius * 1.4, isPortrait ? 52 : 60, 26, 1, 900, FONT_MONO);
  ctx.font = `900 ${tvFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textBaseline = 'top';
  ctx.fillText(tvFit.lines[0] || totalVal, rCx, rCy - 12);
  ctx.restore();

  // 3 Legend rows
  const legBox: Box = isPortrait
    ? { x: area.x, y: bodyTop + bodyH * 0.59, w: area.w, h: bodyH * 0.38 }
    : { x: area.x + area.w * 0.55, y: bodyTop + 34, w: area.w * 0.45, h: bodyH - 68 };
  const gap = isPortrait ? 16 : 24;
  const rH = (legBox.h - gap * 2) / 3;
  slices.forEach((s, i) => {
    const b: Box = { x: legBox.x, y: legBox.y + i * (rH + gap), w: legBox.w, h: rH };
    const sp = easeOutQuint(stageP(enterP, 0.22 + i * 0.12, 0.44));
    ctx.save();
    ctx.globalAlpha = vis * sp;
    ctx.translate(lerp(32, 0, sp), exitP * 14);
    drawElevatedPanel(ctx, b, 20, palette.background, palette.card, s.color, 0.48, { lineWidth: 2 });
    drawRoundedRect(ctx, b.x + 22, b.y + (b.h - 28) / 2, 12, 28, 6);
    ctx.fillStyle = s.color;
    ctx.fill();
    ctx.font = `800 ${isPortrait ? 23 : 26}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.name, b.x + 50, b.y + b.h / 2 + 1);
    ctx.font = `800 ${isPortrait ? 22 : 24}px ${FONT_MONO}`;
    ctx.fillStyle = s.color;
    ctx.textAlign = 'right';
    ctx.fillText(s.valStr, b.x + b.w - 26, b.y + b.h / 2 + 1);
    ctx.restore();
  });

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.46, 0.4));
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, '#10B981', 0.42);
    const sf = fitText(ctx, subtitle, fBox.w - 48, isPortrait ? 22 : 24, 15, 2, 600, FONT_BODY);
    ctx.font = `600 ${sf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = sf.fontSize * 1.25;
    drawLines(ctx, sf.lines, fBox.x + fBox.w / 2, fBox.y + (fBox.h - sf.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  34. CANLI KANAL İSTATİSTİK ÖZETİ
 *  Live indicator header + 3 tall dashboard metric cards with growth badges
 * ========================================================================== */
function statLiveChannelStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.25, area.y + area.h * 0.5, 420, 320, '#EF4444', 0.14 * vis);
  drawDepthPool(ctx, width * 0.78, area.y + area.h * 0.5, 420, 320, '#10B981', 0.14 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getStatFieldValue(scene, 'title');
  const periodTag = getStatFieldValue(scene, 'periodTag');
  const metrics = [
    { lbl: 'ABONE SAYISI', val: getStatFieldValue(scene, 'subVal'), delta: getStatFieldValue(scene, 'subDelta'), color: '#EF4444' },
    { lbl: 'TOPLAM İZLENME', val: getStatFieldValue(scene, 'viewVal'), delta: getStatFieldValue(scene, 'viewDelta'), color: '#38BDF8' },
    { lbl: 'İZLENME SÜRESİ', val: getStatFieldValue(scene, 'watchVal'), delta: getStatFieldValue(scene, 'watchDelta'), color: '#10B981' },
  ];

  // Channel header with pulsing live dot
  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const pulseA = 0.45 + Math.sin(holdT * 4.5) * 0.45;
  ctx.fillStyle = hexToRgba('#EF4444', pulseA);
  ctx.beginPath();
  ctx.arc(isPortrait ? area.x + 28 : area.x + 14, area.y + 28, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `900 ${isPortrait ? 44 : 48}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(title, isPortrait ? area.x + 52 : area.x + 38, area.y);
  if (periodTag.trim()) {
    drawPill(ctx, area.x + area.w, area.y + 26, trUpper(periodTag), 16, hexToRgba('#EF4444', 0.16), '#F87171', {
      align: 'right',
      mono: true,
      borderColor: hexToRgba('#EF4444', 0.5),
    });
  }
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 104 : 112);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 24 : 30;
  const countP = easeOutExpo(stageP(enterP, 0.16, 0.72));

  metrics.forEach((m, i) => {
    const b: Box = isPortrait
      ? { x: area.x, y: bodyTop + i * ((bodyH - gap * 2) / 3 + gap), w: area.w, h: (bodyH - gap * 2) / 3 }
      : { x: area.x + i * ((area.w - gap * 2) / 3 + gap), y: bodyTop, w: (area.w - gap * 2) / 3, h: bodyH };
    const mp = easeOutBackSoft(stageP(enterP, 0.1 + i * 0.12, 0.48));
    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.08 + i * 0.1, 0.28));
    ctx.translate(0, lerp(36, 0, clamp(mp)) + Math.sin(holdT * 1.8 + i) * 3.5 + exitP * 16);
    drawElevatedPanel(ctx, b, 28, palette.background, palette.card, m.color, 0.55, {
      lineWidth: 2.2,
      glowColor: m.color,
      glowAlpha: 0.16,
    });

    const cx = b.x + b.w / 2;
    drawPill(ctx, cx, b.y + (isPortrait ? 44 : 68), m.lbl, isPortrait ? 16 : 17, hexToRgba(m.color, 0.18), m.color, {
      align: 'center',
      mono: true,
      borderColor: hexToRgba(m.color, 0.5),
    });

    const vf = fitText(ctx, animateNumericText(m.val, countP), b.w - 48, isPortrait ? 78 : 88, 36, 1, 900, FONT_MONO);
    ctx.font = `900 ${vf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(vf.lines[0] || m.val, cx, b.y + b.h * (isPortrait ? 0.52 : 0.48));

    if (m.delta.trim()) {
      drawPill(ctx, cx, b.y + b.h - (isPortrait ? 42 : 68), `▲ ${m.delta}`, isPortrait ? 19 : 22, hexToRgba('#10B981', light ? 0.14 : 0.2), light ? '#047857' : '#34D399', {
        align: 'center',
        mono: true,
        borderColor: hexToRgba('#10B981', 0.5),
        padX: 22,
        padY: 10,
      });
    }
    ctx.restore();
  });
}

/* ============================================================================
 *  35. SEVİYE / XP & BAŞARI ROZETİ
 *  Hexagon level crest + charging XP bar + next-level reward strip
 * ========================================================================== */
function statLevelXpStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);
  const gold = '#F59E0B';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.36, 460, 320, gold, 0.22 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getStatFieldValue(scene, 'title');
  const levelTag = getStatFieldValue(scene, 'levelTag') || 'LVL 42';
  const curXpStr = getStatFieldValue(scene, 'curXp');
  const goalXpStr = getStatFieldValue(scene, 'goalXp');
  const rewardNote = getStatFieldValue(scene, 'rewardNote');

  const curXp = parseNumber(curXpStr, 8450);
  const goalXp = Math.max(1, parseNumber(goalXpStr, 10000));
  const ratio = clamp(curXp / goalXp, 0.05, 1);
  const fillP = easeOutExpo(stageP(enterP, 0.18, 0.72));

  // Header
  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const cx = area.x + area.w / 2;
  const hexCy = area.y + (isPortrait ? 290 : 285);
  const hexR = isPortrait ? 132 : 148;
  const hp = easeOutBackSoft(stageP(enterP, 0.08, 0.52));

  // Hexagon level crest
  ctx.save();
  ctx.globalAlpha = vis * clamp(hp);
  ctx.translate(cx, hexCy + Math.sin(holdT * 2.2) * 5 - exitP * 18);
  ctx.scale(hp, hp);
  drawDepthPool(ctx, 0, 0, hexR * 1.6, hexR * 1.6, gold, 0.32);

  const drawHex = (r: number) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 3;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };
  drawHex(hexR);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.strokeStyle = gold;
  ctx.lineWidth = 6;
  ctx.stroke();
  drawHex(hexR - 18);
  ctx.strokeStyle = hexToRgba('#FCD34D', 0.45);
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `900 ${isPortrait ? 52 : 60}px ${FONT_MONO}`;
  ctx.fillStyle = '#FCD34D';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(trUpper(levelTag), 0, -4);
  ctx.font = `800 18px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.fillText(`%${Math.round(ratio * 100 * fillP)}`, 0, 52);
  ctx.restore();

  // XP progress bar panel
  const xpBox: Box = {
    x: area.x,
    y: hexCy + hexR + (isPortrait ? 78 : 66),
    w: area.w,
    h: isPortrait ? 190 : 168,
  };
  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.18, 0.45));
  drawElevatedPanel(ctx, xpBox, 26, palette.background, palette.card, gold, 0.55, { lineWidth: 2 });

  const pad = isPortrait ? 32 : 52;
  ctx.font = `900 ${isPortrait ? 28 : 34}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`${Math.round(curXp * fillP).toLocaleString('tr-TR')} XP`, xpBox.x + pad, xpBox.y + 30);

  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'right';
  ctx.fillText(`/ ${Math.round(goalXp).toLocaleString('tr-TR')} XP`, xpBox.x + xpBox.w - pad, xpBox.y + 30);

  const barY = xpBox.y + xpBox.h - (isPortrait ? 78 : 70);
  const barH = isPortrait ? 40 : 44;
  const barW = xpBox.w - pad * 2;
  drawRoundedRect(ctx, xpBox.x + pad, barY, barW, barH, barH / 2);
  ctx.fillStyle = hexToRgba(palette.text, 0.12);
  ctx.fill();
  const fw = Math.max(barH, barW * ratio * fillP);
  drawRoundedRect(ctx, xpBox.x + pad, barY, fw, barH, barH / 2);
  const g = ctx.createLinearGradient(xpBox.x + pad, 0, xpBox.x + pad + fw, 0);
  g.addColorStop(0, '#F59E0B');
  g.addColorStop(1, '#FCD34D');
  ctx.fillStyle = g;
  ctx.fill();
  drawSheenSweep(ctx, { x: xpBox.x + pad, y: barY, w: fw, h: barH }, barH / 2, ((holdT * 0.6) % 1.4) - 0.2, '#FFFFFF', 0.3);
  ctx.restore();

  if (rewardNote.trim()) {
    const rBox: Box = { x: area.x, y: area.y + area.h - 90, w: area.w, h: 90 };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.45, 0.42));
    drawElevatedPanel(ctx, rBox, 20, palette.background, palette.card, gold, 0.45);
    const rf = fitText(ctx, rewardNote, rBox.w - 48, isPortrait ? 22 : 25, 15, 2, 700, FONT_DISPLAY);
    ctx.font = `700 ${rf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = '#FCD34D';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = rf.fontSize * 1.25;
    drawLines(ctx, rf.lines, rBox.x + rBox.w / 2, rBox.y + (rBox.h - rf.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  36. KAZANMA / BERABERLİK / KAYBETME DAĞILIMI
 *  Segmented 3-color horizontal stacked bar + 3 W/D/L stat cards + commentary
 * ========================================================================== */
function statWinDrawLossStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.2, area.y + area.h * 0.45, 380, 300, '#10B981', 0.16 * vis);
  drawDepthPool(ctx, area.x + area.w * 0.8, area.y + area.h * 0.45, 380, 300, '#EF4444', 0.14 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 66);

  const title = getStatFieldValue(scene, 'title');
  const totalMatches = getStatFieldValue(scene, 'totalMatches');
  const subtitle = getStatFieldValue(scene, 'subtitle');

  const items = [
    { lbl: 'GALİBİYET', val: getStatFieldValue(scene, 'winVal'), pctStr: getStatFieldValue(scene, 'winPct'), color: '#10B981' },
    { lbl: 'BERABERLİK', val: getStatFieldValue(scene, 'drawVal'), pctStr: getStatFieldValue(scene, 'drawPct'), color: '#F59E0B' },
    { lbl: 'MAĞLUBİYET', val: getStatFieldValue(scene, 'lossVal'), pctStr: getStatFieldValue(scene, 'lossPct'), color: '#EF4444' },
  ].map((it) => ({ ...it, num: Math.max(0.1, parseNumber(it.val, 10)) }));
  const totalN = Math.max(1, items.reduce((a, b) => a + b.num, 0));

  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.65, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);
  drawPill(ctx, isPortrait ? area.x + area.w / 2 : area.x + area.w, area.y + (isPortrait ? tFit.fontSize + 34 : tFit.fontSize / 2 + 4), trUpper(totalMatches), 18, hexToRgba(palette.accent, 0.2), palette.accent, {
    align: isPortrait ? 'center' : 'right',
    mono: true,
    borderColor: hexToRgba(palette.accent, 0.55),
  });
  ctx.restore();

  const barY = area.y + (isPortrait ? 164 : 132);
  const barH = isPortrait ? 56 : 70;
  const fillP = easeOutExpo(stageP(enterP, 0.14, 0.68));

  // Segmented horizontal ratio bar
  ctx.save();
  ctx.globalAlpha = vis;
  drawRoundedRect(ctx, area.x, barY, area.w, barH, 20);
  ctx.fillStyle = hexToRgba(palette.text, 0.1);
  ctx.fill();
  ctx.beginPath();
  drawRoundedRect(ctx, area.x, barY, area.w, barH, 20);
  ctx.clip();
  let curX = area.x;
  items.forEach((it) => {
    const sw = area.w * (it.num / totalN) * fillP;
    ctx.fillStyle = it.color;
    ctx.fillRect(curX, barY, Math.max(0, sw - 4), barH);
    curX += sw;
  });
  ctx.restore();

  // 3 Result cards
  const footerH = subtitle.trim() ? (isPortrait ? 96 : 76) : 0;
  const cTop = barY + barH + 34;
  const cH = area.y + area.h - cTop - (footerH ? footerH + 24 : 0);
  const gap = isPortrait ? 20 : 28;
  items.forEach((it, i) => {
    const b: Box = isPortrait
      ? { x: area.x, y: cTop + i * ((cH - gap * 2) / 3 + gap), w: area.w, h: (cH - gap * 2) / 3 }
      : { x: area.x + i * ((area.w - gap * 2) / 3 + gap), y: cTop, w: (area.w - gap * 2) / 3, h: cH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutBackSoft(stageP(enterP, 0.2 + i * 0.12, 0.45));
    ctx.translate(0, exitP * 16);
    drawElevatedPanel(ctx, b, 24, palette.background, palette.card, it.color, 0.58, {
      lineWidth: 2.2,
      glowColor: it.color,
      glowAlpha: 0.15,
    });
    const cx = b.x + b.w / 2;
    drawPill(ctx, cx, b.y + (isPortrait ? 38 : 62), it.lbl, 16, hexToRgba(it.color, 0.18), it.color, {
      align: 'center',
      mono: true,
      borderColor: hexToRgba(it.color, 0.5),
    });
    ctx.font = `900 ${isPortrait ? 72 : 108}px ${FONT_MONO}`;
    ctx.fillStyle = it.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(animateNumericText(it.val, fillP), cx, b.y + b.h * (isPortrait ? 0.56 : 0.52));
    drawPill(ctx, cx, b.y + b.h - (isPortrait ? 34 : 56), it.pctStr, isPortrait ? 20 : 24, hexToRgba(it.color, 0.2), palette.text, {
      align: 'center',
      mono: true,
      padX: 22,
      padY: 9,
    });
    ctx.restore();
  });

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.48, 0.4));
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, '#10B981', 0.42);
    const sf = fitText(ctx, subtitle, fBox.w - 48, isPortrait ? 22 : 24, 15, 2, 600, FONT_BODY);
    ctx.font = `600 ${sf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = sf.fontSize * 1.25;
    drawLines(ctx, sf.lines, fBox.x + fBox.w / 2, fBox.y + (fBox.h - sf.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  37. İNDİRİM / DEĞER / FİYAT ETİKETİ SAYACI
 *  Strikethrough old price + glowing emerald new price + pulsing discount badge
 * ========================================================================== */
function statDiscountPriceStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);
  const okCol = '#10B981';
  const red = '#EF4444';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.5, 520, 340, okCol, 0.22 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 72);

  const title = getStatFieldValue(scene, 'title');
  const oldPrice = getStatFieldValue(scene, 'oldPrice');
  const newPrice = getStatFieldValue(scene, 'newPrice');
  const discountBadge = getStatFieldValue(scene, 'discountBadge');
  const campaignNote = getStatFieldValue(scene, 'campaignNote');

  const cardBox: Box = {
    x: area.x + (isPortrait ? 0 : 120),
    y: area.y + (isPortrait ? 120 : 84),
    w: area.w - (isPortrait ? 0 : 240),
    h: area.y + area.h - (area.y + (isPortrait ? 120 : 84)) - (isPortrait ? 80 : 40),
  };
  const cp = easeOutBackSoft(stageP(enterP, 0.08, 0.55));
  const countP = easeOutExpo(stageP(enterP, 0.2, 0.65));

  ctx.save();
  ctx.globalAlpha = vis * clamp(stageP(enterP, 0.06, 0.28));
  const cx = cardBox.x + cardBox.w / 2;
  const cy = cardBox.y + cardBox.h / 2;
  ctx.translate(cx, cy - exitP * 20);
  ctx.scale(lerp(0.92, 1, clamp(cp)), lerp(0.92, 1, clamp(cp)));
  ctx.translate(-cx, -cy);

  drawElevatedPanel(ctx, cardBox, 36, palette.background, palette.card, okCol, 0.72, {
    lineWidth: 3,
    glowColor: okCol,
    glowAlpha: 0.22,
    shadowAlpha: 0.44,
  });

  // Top floating discount badge
  if (discountBadge.trim()) {
    const pulse = 1 + Math.sin(holdT * 3.5) * 0.05;
    ctx.save();
    ctx.translate(cx, cardBox.y + 4);
    ctx.scale(pulse, pulse);
    drawPill(ctx, 0, 0, trUpper(discountBadge), isPortrait ? 26 : 30, red, '#FFFFFF', {
      align: 'center',
      mono: true,
      weight: 900,
      borderColor: '#FFFFFF',
      borderWidth: 3,
      padX: 34,
      padY: 14,
    });
    ctx.restore();
  }

  // Product title
  const tf = fitText(ctx, title, cardBox.w - 80, isPortrait ? 46 : 54, 26, 2, 900, FONT_DISPLAY);
  ctx.font = `900 ${tf.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  drawLines(ctx, tf.lines, cx, cardBox.y + (isPortrait ? 92 : 90), tf.fontSize * 1.12, 'center');

  // Strikethrough old price
  const oldY = cardBox.y + cardBox.h * 0.42;
  ctx.font = `700 ${isPortrait ? 52 : 66}px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.textBaseline = 'middle';
  ctx.fillText(oldPrice, cx, oldY);
  const ow = ctx.measureText(oldPrice).width;
  ctx.strokeStyle = red;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(cx - ow / 2 - 12, oldY + 8);
  ctx.lineTo(cx + ow / 2 + 12, oldY - 8);
  ctx.stroke();

  // Giant glowing new price
  const animNew = animateNumericText(newPrice, countP);
  const nf = fitText(ctx, animNew, cardBox.w - 80, isPortrait ? 128 : 168, 56, 1, 900, FONT_MONO);
  ctx.font = `900 ${nf.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = '#34D399';
  ctx.fillText(nf.lines[0] || animNew, cx, cardBox.y + cardBox.h * 0.64);

  // Campaign deadline ribbon
  if (campaignNote.trim()) {
    drawPill(ctx, cx, cardBox.y + cardBox.h - 62, campaignNote, isPortrait ? 20 : 23, hexToRgba(okCol, 0.16), palette.text, {
      align: 'center',
      borderColor: hexToRgba(okCol, 0.5),
      padX: 28,
      padY: 12,
      maxW: cardBox.w - 60,
    });
  }

  drawSheenSweep(ctx, cardBox, 36, ((holdT * 0.35) % 1.8) - 0.3, '#A7F3D0', 0.18);
  ctx.restore();
}

/* ============================================================================
 *  38. ZAMAN ÇİZELGESİ MİLESTONE SAYACI
 *  3 ascending numeric milestone towers linked by glowing growth arrows
 * ========================================================================== */
function statMilestoneTimelineStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.8, area.y + area.h * 0.35, 440, 320, palette.accent, 0.18 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getStatFieldValue(scene, 'title');
  const stones = [1, 2, 3].map((i) => ({
    stage: getStatFieldValue(scene, `m${i}Stage`),
    num: getStatFieldValue(scene, `m${i}Num`),
    note: getStatFieldValue(scene, `m${i}Note`),
    color: i === 1 ? '#38BDF8' : i === 2 ? '#A78BFA' : '#10B981',
  }));

  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 96 : 104);
  const bodyH = area.y + area.h - bodyTop;
  const countP = easeOutExpo(stageP(enterP, 0.18, 0.72));

  stones.forEach((st, i) => {
    const gap = isPortrait ? 28 : 44;
    const stepLift = isPortrait ? 0 : (2 - i) * 64;
    const b: Box = isPortrait
      ? { x: area.x, y: bodyTop + i * ((bodyH - gap * 2) / 3 + gap), w: area.w, h: (bodyH - gap * 2) / 3 }
      : {
          x: area.x + i * ((area.w - gap * 2) / 3 + gap),
          y: bodyTop + stepLift,
          w: (area.w - gap * 2) / 3,
          h: bodyH - stepLift,
        };
    const sp = easeOutBackSoft(stageP(enterP, 0.1 + i * 0.14, 0.5));
    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.08 + i * 0.12, 0.28));
    ctx.translate(0, lerp(36, 0, clamp(sp)) + Math.sin(holdT * 1.8 + i) * 3.5 + exitP * 16);
    drawElevatedPanel(ctx, b, 28, palette.background, palette.card, st.color, 0.58, {
      lineWidth: 2.4,
      glowColor: st.color,
      glowAlpha: 0.18,
    });

    const pad = isPortrait ? 26 : 34;
    drawPill(ctx, b.x + pad, b.y + (isPortrait ? 44 : 52), trUpper(st.stage), isPortrait ? 16 : 17, hexToRgba(st.color, 0.2), st.color, {
      mono: true,
      borderColor: hexToRgba(st.color, 0.55),
    });

    const nf = fitText(ctx, animateNumericText(st.num, countP), b.w - pad * 2, isPortrait ? 68 : 82, 34, 1, 900, FONT_MONO);
    ctx.font = `900 ${nf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(nf.lines[0] || st.num, b.x + pad, b.y + b.h * (isPortrait ? 0.52 : 0.45));

    const df = fitText(ctx, st.note, b.w - pad * 2, isPortrait ? 21 : 23, 14, 3, 500, FONT_BODY);
    ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textBaseline = 'top';
    drawLines(ctx, df.lines, b.x + pad, b.y + b.h * (isPortrait ? 0.72 : 0.66), df.fontSize * 1.32, 'left');

    if (!isPortrait && i < 2) {
      ctx.font = `900 36px ${FONT_MONO}`;
      ctx.fillStyle = st.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('→', b.x + b.w + gap / 2, b.y + b.h * 0.45);
    }
    ctx.restore();
  });
}

/* ============================================================================
 *  39. HIZ / SIRALAMA / DERECE ROZETİ
 *  Hero octagonal rank shield (#1 / TOP %5) + halo + compare note + date
 * ========================================================================== */
function statRankShieldStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);
  const gold = '#F59E0B';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.45, 480, 380, gold, 0.24 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 72);

  const title = getStatFieldValue(scene, 'title');
  const rankNum = getStatFieldValue(scene, 'rankNum') || '#1';
  const dateTag = getStatFieldValue(scene, 'dateTag');
  const compareNote = getStatFieldValue(scene, 'compareNote');
  const subtitle = getStatFieldValue(scene, 'subtitle');

  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const cx = area.x + area.w / 2;
  const cy = area.y + (isPortrait ? 390 : 340);
  const rad = isPortrait ? 195 : 195;
  const rp = easeOutBackSoft(stageP(enterP, 0.1, 0.56));

  // Rotating dashed orbital halo
  ctx.save();
  ctx.globalAlpha = vis * 0.45;
  ctx.translate(cx, cy);
  ctx.rotate(holdT * 0.25);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 3;
  ctx.setLineDash([16, 16]);
  ctx.beginPath();
  ctx.arc(0, 0, rad + 42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Octagonal shield badge
  ctx.save();
  ctx.globalAlpha = vis * clamp(rp);
  ctx.translate(cx, cy + Math.sin(holdT * 2.1) * 5 - exitP * 20);
  ctx.scale(rp, rp);
  const drawOct = (r: number) => {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 8 + (i * Math.PI) / 4;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };
  drawOct(rad);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.strokeStyle = gold;
  ctx.lineWidth = 8;
  ctx.stroke();
  drawOct(rad - 22);
  ctx.strokeStyle = hexToRgba('#FCD34D', 0.4);
  ctx.lineWidth = 2;
  ctx.stroke();

  const rf = fitText(ctx, trUpper(rankNum), rad * 1.5, isPortrait ? 116 : 122, 48, 1, 900, FONT_MONO);
  ctx.font = `900 ${rf.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = '#FCD34D';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(rf.lines[0] || rankNum, 0, -10);

  if (dateTag.trim()) {
    drawPill(ctx, 0, rad * 0.48, trUpper(dateTag), 17, hexToRgba(gold, 0.2), '#FCD34D', {
      align: 'center',
      mono: true,
      borderColor: hexToRgba(gold, 0.55),
    });
  }
  ctx.restore();

  // Compare note & description below
  const botBox: Box = {
    x: area.x + (isPortrait ? 0 : 120),
    y: area.y + area.h - (isPortrait ? 200 : 164),
    w: area.w - (isPortrait ? 0 : 240),
    h: isPortrait ? 190 : 158,
  };
  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.35, 0.45));
  drawElevatedPanel(ctx, botBox, 24, palette.background, palette.card, gold, 0.48);
  const cf = fitText(ctx, compareNote, botBox.w - 64, isPortrait ? 30 : 34, 20, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${cf.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = '#FCD34D';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(cf.lines[0] || '', botBox.x + botBox.w / 2, botBox.y + 32);

  if (subtitle.trim()) {
    const sf = fitText(ctx, subtitle, botBox.w - 64, isPortrait ? 22 : 24, 15, 2, 500, FONT_BODY);
    ctx.font = `500 ${sf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawLines(ctx, sf.lines, botBox.x + botBox.w / 2, botBox.y + 82, sf.fontSize * 1.28, 'center');
  }
  ctx.restore();
}

/* ============================================================================
 *  40. 3'LÜ İLERLEME ÇUBUĞU ÖZETİ
 *  3 bold animated progress bars + bottom overall completion banner
 * ========================================================================== */
function statThreeBarsSummaryStudio(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);
  const colors = ['#38BDF8', '#A78BFA', '#10B981'];

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.5, 480, 320, palette.accent, 0.16 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getStatFieldValue(scene, 'title');
  const subtitle = getStatFieldValue(scene, 'subtitle');
  const bars = [1, 2, 3].map((i) => {
    const valStr = getStatFieldValue(scene, `b${i}Val`);
    return {
      title: getStatFieldValue(scene, `b${i}Title`),
      valStr,
      sub: getStatFieldValue(scene, `b${i}Sub`),
      pct: parsePercent(valStr, 78),
      color: colors[i - 1],
    };
  });

  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const footerH = subtitle.trim() ? (isPortrait ? 104 : 84) : 0;
  const bodyTop = area.y + (isPortrait ? 94 : 102);
  const bodyH = area.y + area.h - bodyTop - (footerH ? footerH + 26 : 0);
  const gap = isPortrait ? 24 : 26;
  const rowH = (bodyH - gap * 2) / 3;

  bars.forEach((bar, i) => {
    const b: Box = { x: area.x, y: bodyTop + i * (rowH + gap), w: area.w, h: rowH };
    const rp = easeOutQuint(stageP(enterP, 0.1 + i * 0.12, 0.45));
    const fillP = easeOutExpo(stageP(enterP, 0.2 + i * 0.12, 0.65));

    ctx.save();
    ctx.globalAlpha = vis * rp;
    ctx.translate(lerp(-32, 0, rp), exitP * 14);
    drawElevatedPanel(ctx, b, 24, palette.background, palette.card, bar.color, 0.45, { lineWidth: 2 });

    const pad = isPortrait ? 26 : 40;
    ctx.font = `800 ${isPortrait ? 28 : 34}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(bar.title, b.x + pad, b.y + (isPortrait ? 24 : 28));

    ctx.font = `900 ${isPortrait ? 34 : 42}px ${FONT_MONO}`;
    ctx.fillStyle = bar.color;
    ctx.textAlign = 'right';
    ctx.fillText(animateNumericText(bar.valStr, fillP), b.x + b.w - pad, b.y + (isPortrait ? 22 : 24));

    const barW = b.w - pad * 2;
    const barH = isPortrait ? 30 : 36;
    const barY = b.y + b.h / 2 + (isPortrait ? 0 : 2);
    drawRoundedRect(ctx, b.x + pad, barY, barW, barH, barH / 2);
    ctx.fillStyle = hexToRgba(palette.text, 0.1);
    ctx.fill();

    const fw = Math.max(barH, barW * (bar.pct / 100) * fillP);
    drawRoundedRect(ctx, b.x + pad, barY, fw, barH, barH / 2);
    ctx.fillStyle = bar.color;
    ctx.fill();
    drawSheenSweep(ctx, { x: b.x + pad, y: barY, w: fw, h: barH }, barH / 2, ((holdT * 0.45 + i * 0.3) % 1.6) - 0.2, '#FFFFFF', 0.25);

    if (bar.sub.trim()) {
      ctx.font = `600 ${isPortrait ? 20 : 22}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(bar.sub, b.x + pad, b.y + b.h - (isPortrait ? 20 : 22));
    }
    ctx.restore();
  });

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutBackSoft(stageP(enterP, 0.46, 0.45));
    drawElevatedPanel(ctx, fBox, 22, palette.background, palette.card, '#10B981', 0.7, {
      lineWidth: 2.2,
      glowColor: '#10B981',
      glowAlpha: 0.2,
    });
    const sf = fitText(ctx, trUpper(subtitle), fBox.w - 56, isPortrait ? 24 : 28, 16, 2, 900, FONT_MONO);
    ctx.font = `900 ${sf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = '#34D399';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = sf.fontSize * 1.25;
    drawLines(ctx, sf.lines, fBox.x + fBox.w / 2, fBox.y + (fBox.h - sf.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  ROUTER — İSTATİSTİK / BÜYÜK SAYI STUDIO TEMPLATES (31–40)
 * ========================================================================== */
export function renderStatStudioTemplate(
  id: number,
  scene: StatScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 31:
      statPentagonRadarStudio(scene, sctx);
      break;
    case 32:
      statStopwatchLapStudio(scene, sctx);
      break;
    case 33:
      statBudgetDonutStudio(scene, sctx);
      break;
    case 34:
      statLiveChannelStudio(scene, sctx);
      break;
    case 35:
      statLevelXpStudio(scene, sctx);
      break;
    case 36:
      statWinDrawLossStudio(scene, sctx);
      break;
    case 37:
      statDiscountPriceStudio(scene, sctx);
      break;
    case 38:
      statMilestoneTimelineStudio(scene, sctx);
      break;
    case 39:
      statRankShieldStudio(scene, sctx);
      break;
    case 40:
    default:
      statThreeBarsSummaryStudio(scene, sctx);
      break;
  }
}
