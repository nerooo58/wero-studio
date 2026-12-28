import { StatScene } from '../../types';
import {
  drawRoundedRect,
  getContrastText,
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
// Shared helpers scoped exclusively to İstatistik / Büyük Sayı templates 21–30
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
  // Handle Turkish thousands dots like 74.500 vs decimal like 142.8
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

/** Smoothly counts a string containing a number while preserving prefix/suffix/decimals */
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

function drawSubtleGrid(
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
 *  21. ÇİFT METRİK KARŞILAŞTIRMA PANELİ
 *  Two sculpted hero metric cards with animated count-up + bottom summary bar
 * ========================================================================== */
function statDualMetricPro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.25, area.y + area.h * 0.45, 440, 320, palette.accent, 0.18 * vis);
  drawDepthPool(ctx, area.x + area.w * 0.75, area.y + area.h * 0.45, 440, 320, '#10B981', 0.16 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getStatFieldValue(scene, 'title');
  const subtitle = getStatFieldValue(scene, 'subtitle');
  const left = {
    label: getStatFieldValue(scene, 'lLabel'),
    val: getStatFieldValue(scene, 'lVal'),
    unit: getStatFieldValue(scene, 'lUnit'),
    delta: getStatFieldValue(scene, 'lDelta'),
    color: palette.accent,
  };
  const right = {
    label: getStatFieldValue(scene, 'rLabel'),
    val: getStatFieldValue(scene, 'rVal'),
    unit: getStatFieldValue(scene, 'rUnit'),
    delta: getStatFieldValue(scene, 'rDelta'),
    color: '#10B981',
  };

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.38));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const footerH = subtitle.trim() ? (isPortrait ? 96 : 78) : 0;
  const bodyTop = area.y + (isPortrait ? 92 : 98);
  const bodyH = area.y + area.h - bodyTop - (footerH ? footerH + 24 : 0);
  const gap = isPortrait ? 26 : 36;
  const countP = easeOutExpo(stageP(enterP, 0.14, 0.72));

  [left, right].forEach((m, i) => {
    const b: Box = isPortrait
      ? { x: area.x, y: bodyTop + i * ((bodyH - gap) / 2 + gap), w: area.w, h: (bodyH - gap) / 2 }
      : { x: area.x + i * ((area.w - gap) / 2 + gap), y: bodyTop, w: (area.w - gap) / 2, h: bodyH };

    const cp = easeOutBackSoft(stageP(enterP, 0.1 + i * 0.12, 0.5));
    const floatY = Math.sin(holdT * 1.9 + i * Math.PI) * 4;

    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.08 + i * 0.1, 0.3));
    ctx.translate(isPortrait ? 0 : lerp(i === 0 ? -36 : 36, 0, clamp(cp)), floatY + exitP * 18);

    drawElevatedPanel(ctx, b, 30, palette.background, palette.card, m.color, 0.55, {
      lineWidth: 2.2,
      glowColor: m.color,
      glowAlpha: 0.18,
      shadowAlpha: 0.38,
    });

    // Top color accent strip
    ctx.save();
    drawRoundedRect(ctx, b.x, b.y, b.w, b.h, 30);
    ctx.clip();
    ctx.fillStyle = m.color;
    ctx.fillRect(b.x, b.y, b.w, 10);
    ctx.restore();

    const cx = b.x + b.w / 2;
    drawPill(ctx, cx, b.y + (isPortrait ? 58 : 74), trUpper(m.label), isPortrait ? 18 : 20, hexToRgba(m.color, 0.18), m.color, {
      align: 'center',
      mono: true,
      borderColor: hexToRgba(m.color, 0.52),
      padX: 22,
      padY: 9,
    });

    const animVal = animateNumericText(m.val, countP);
    const vFit = fitText(ctx, animVal, b.w - 80, isPortrait ? 116 : 148, 56, 1, 900, FONT_MONO);
    ctx.font = `900 ${vFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(vFit.lines[0] || animVal, cx, b.y + b.h * (isPortrait ? 0.50 : 0.48));

    if (m.unit.trim()) {
      ctx.font = `800 ${isPortrait ? 26 : 32}px ${FONT_MONO}`;
      ctx.fillStyle = m.color;
      ctx.textBaseline = 'top';
      ctx.fillText(trUpper(m.unit), cx, b.y + b.h * (isPortrait ? 0.50 : 0.48) + vFit.fontSize * 0.48);
    }

    if (m.delta.trim()) {
      drawPill(
        ctx,
        cx,
        b.y + b.h - (isPortrait ? 44 : 58),
        m.delta,
        isPortrait ? 19 : 21,
        hexToRgba('#10B981', light ? 0.14 : 0.18),
        light ? '#047857' : '#34D399',
        { align: 'center', mono: true, borderColor: hexToRgba('#10B981', 0.45), padX: 22, padY: 10, maxW: b.w - 48 }
      );
    }

    drawSheenSweep(ctx, b, 30, ((holdT * 0.34 + i * 0.5) % 2.0) - 0.3, m.color, 0.13);
    ctx.restore();
  });

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    const fp = easeOutExpo(stageP(enterP, 0.48, 0.42));
    ctx.save();
    ctx.globalAlpha = vis * fp;
    ctx.translate(0, lerp(20, 0, fp) + exitP * 16);
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, palette.accent, 0.38);
    const sf = fitText(ctx, subtitle, fBox.w - 48, isPortrait ? 24 : 26, 16, 2, 700, FONT_DISPLAY);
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
 *  22. 4'LÜ KPI GÖSTERGE PANELİ
 *  Header + period badge + 2×2 high-contrast dashboard tiles
 * ========================================================================== */
function statFourKpiPro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.25, area.y + area.h * 0.3, 400, 300, palette.accent, 0.14 * vis);
  drawDepthPool(ctx, area.x + area.w * 0.78, area.y + area.h * 0.78, 400, 300, '#A78BFA', 0.13 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.04, 62);

  const title = getStatFieldValue(scene, 'title');
  const periodTag = getStatFieldValue(scene, 'periodTag');
  const colors = [palette.accent, '#10B981', '#F59E0B', '#A78BFA'];
  const kpis = [1, 2, 3, 4].map((i) => ({
    label: getStatFieldValue(scene, `k${i}Label`),
    val: getStatFieldValue(scene, `k${i}Val`),
    note: getStatFieldValue(scene, `k${i}Note`),
    color: colors[i - 1],
  }));

  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.68, isPortrait ? 50 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);
  if (periodTag.trim()) {
    drawPill(
      ctx,
      isPortrait ? area.x + area.w / 2 : area.x + area.w,
      area.y + (isPortrait ? tFit.fontSize + 34 : tFit.fontSize / 2 + 4),
      trUpper(periodTag),
      isPortrait ? 17 : 18,
      hexToRgba(palette.accent, 0.2),
      palette.accent,
      { align: isPortrait ? 'center' : 'right', mono: true, borderColor: hexToRgba(palette.accent, 0.55), padX: 20, padY: 9 }
    );
  }
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 136 : 96);
  const bodyH = area.y + area.h - bodyTop;
  const colGap = isPortrait ? 20 : 28;
  const rowGap = isPortrait ? 22 : 28;
  const cw = (area.w - colGap) / 2;
  const ch = (bodyH - rowGap) / 2;
  const countP = easeOutExpo(stageP(enterP, 0.16, 0.72));
  const active = Math.floor((holdT * 0.65) % 4);

  kpis.forEach((k, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const b: Box = { x: area.x + col * (cw + colGap), y: bodyTop + row * (ch + rowGap), w: cw, h: ch };
    const cp = easeOutBackSoft(stageP(enterP, 0.1 + i * 0.09, 0.46));
    const isAct = i === active;

    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.08 + i * 0.08, 0.28));
    ctx.translate(0, lerp(30, 0, clamp(cp)) + (isAct ? -4 : 0) + exitP * 16);

    drawElevatedPanel(ctx, b, 24, palette.background, palette.card, k.color, isAct ? 0.8 : 0.35, {
      lineWidth: isAct ? 2.5 : 1.6,
      glowColor: k.color,
      glowAlpha: isAct ? 0.22 : 0.1,
    });

    const pad = isPortrait ? 24 : 34;
    // Left top corner dot
    ctx.fillStyle = k.color;
    ctx.beginPath();
    ctx.arc(b.x + pad + 8, b.y + pad + 10, 7, 0, Math.PI * 2);
    ctx.fill();

    const lf = fitText(ctx, trUpper(k.label), b.w - pad * 2 - 30, isPortrait ? 18 : 20, 13, 1, 800, FONT_MONO);
    ctx.font = `800 ${lf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = k.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(lf.lines[0] || '', b.x + pad + 26, b.y + pad + 10);

    const animVal = animateNumericText(k.val, countP);
    const vf = fitText(ctx, animVal, b.w - pad * 2, isPortrait ? 78 : 112, 38, 1, 900, FONT_MONO);
    ctx.font = `900 ${vf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(vf.lines[0] || animVal, b.x + pad, b.y + b.h * 0.50);

    if (k.note.trim()) {
      const nf = fitText(ctx, k.note, b.w - pad * 2, isPortrait ? 20 : 23, 14, 2, 600, FONT_BODY);
      ctx.font = `600 ${nf.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.textBaseline = 'bottom';
      ctx.fillText(nf.lines[0] || '', b.x + pad, b.y + b.h - pad);
    }

    // Mini animated corner bar
    const barW = (b.w - pad * 2) * (0.45 + 0.45 * Math.sin(holdT * 1.4 + i) * 0.1 + 0.4);
    drawRoundedRect(ctx, b.x + pad, b.y + b.h - 10, barW * easeOutExpo(stageP(enterP, 0.25 + i * 0.08, 0.5)), 5, 3);
    ctx.fillStyle = k.color;
    ctx.fill();

    ctx.restore();
  });
}

/* ============================================================================
 *  23. DETAYLI FPS & CİHAZ PERFORMANS EKRANI
 *  Animated semi-circle speedometer gauge + avg / min / max cards + commentary
 * ========================================================================== */
function statFpsPerformancePro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.42, 480, 320, '#10B981', 0.18 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.04, 60);

  const title = getStatFieldValue(scene, 'title');
  const deviceName = getStatFieldValue(scene, 'deviceName');
  const avgStr = getStatFieldValue(scene, 'avgFps');
  const minStr = getStatFieldValue(scene, 'minFps');
  const maxStr = getStatFieldValue(scene, 'maxFps');
  const subtitle = getStatFieldValue(scene, 'subtitle');

  const avgNum = Math.max(1, parseNumber(avgStr, 60));
  const maxScale = Math.max(120, parseNumber(maxStr, 90) * 1.2);
  const needleP = easeOutExpo(stageP(enterP, 0.12, 0.72));
  const jitter = Math.sin(holdT * 3.8) * 1.6;
  const liveRatio = clamp(((avgNum + jitter) / maxScale) * needleP, 0, 1);

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.58, isPortrait ? 50 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);
  if (deviceName.trim()) {
    drawPill(
      ctx,
      isPortrait ? area.x + area.w / 2 : area.x + area.w,
      area.y + (isPortrait ? tFit.fontSize + 34 : tFit.fontSize / 2 + 4),
      trUpper(deviceName),
      isPortrait ? 16 : 17,
      hexToRgba('#10B981', 0.18),
      '#34D399',
      { align: isPortrait ? 'center' : 'right', mono: true, borderColor: hexToRgba('#10B981', 0.5), padX: 18, padY: 8 }
    );
  }
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 138 : 96);
  const footerH = subtitle.trim() ? (isPortrait ? 96 : 74) : 0;
  const bodyH = area.y + area.h - bodyTop - (footerH ? footerH + 22 : 0);

  const gaugeBox: Box = isPortrait
    ? { x: area.x, y: bodyTop, w: area.w, h: Math.round(bodyH * 0.54) }
    : { x: area.x, y: bodyTop, w: Math.round(area.w * 0.56), h: bodyH };
  const sideBox: Box = isPortrait
    ? { x: area.x, y: gaugeBox.y + gaugeBox.h + 24, w: area.w, h: bodyH - gaugeBox.h - 24 }
    : { x: gaugeBox.x + gaugeBox.w + 30, y: bodyTop, w: area.w - gaugeBox.w - 30, h: bodyH };

  // Semi-circle FPS Gauge
  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.42));
  drawElevatedPanel(ctx, gaugeBox, 28, palette.background, palette.card, '#10B981', 0.42, {
    glowColor: '#10B981',
    glowAlpha: 0.14,
  });

  const gcx = gaugeBox.x + gaugeBox.w / 2;
  const gcy = gaugeBox.y + gaugeBox.h * 0.72;
  const radius = Math.min(gaugeBox.w * 0.39, gaugeBox.h * 0.58, 290);

  // Track arc
  ctx.strokeStyle = hexToRgba(palette.text, 0.12);
  ctx.lineWidth = isPortrait ? 28 : 34;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(gcx, gcy, radius, Math.PI, Math.PI * 2);
  ctx.stroke();

  // Gradient value arc
  const ag = ctx.createLinearGradient(gcx - radius, gcy, gcx + radius, gcy);
  ag.addColorStop(0, '#EF4444');
  ag.addColorStop(0.45, '#F59E0B');
  ag.addColorStop(1, '#10B981');
  ctx.strokeStyle = ag;
  ctx.lineWidth = isPortrait ? 28 : 34;
  ctx.beginPath();
  ctx.arc(gcx, gcy, radius, Math.PI, Math.PI + Math.PI * liveRatio);
  ctx.stroke();
  ctx.lineCap = 'butt';

  // Needle line
  const nAng = Math.PI + Math.PI * liveRatio;
  ctx.strokeStyle = palette.text;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(gcx, gcy);
  ctx.lineTo(gcx + Math.cos(nAng) * (radius - 30), gcy + Math.sin(nAng) * (radius - 30));
  ctx.stroke();
  ctx.fillStyle = '#10B981';
  ctx.beginPath();
  ctx.arc(gcx, gcy, 12, 0, Math.PI * 2);
  ctx.fill();

  // Big FPS readout
  const animAvg = Math.round(avgNum * needleP);
  ctx.font = `900 ${isPortrait ? 86 : 112}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(String(animAvg), gcx, gcy - 28);
  ctx.font = `800 22px ${FONT_MONO}`;
  ctx.fillStyle = '#10B981';
  ctx.textBaseline = 'top';
  ctx.fillText('ORTALAMA FPS', gcx, gcy + 18);
  ctx.restore();

  // 3 FPS stat cards (AVG / MIN / MAX)
  const cards = [
    { label: 'ORTALAMA', val: avgStr, unit: 'FPS', color: '#10B981' },
    { label: 'EN DÜŞÜK (%1)', val: minStr, unit: 'FPS', color: '#F59E0B' },
    { label: 'MAKSİMUM', val: maxStr, unit: 'FPS', color: '#38BDF8' },
  ];
  const cGap = isPortrait ? 14 : 20;
  cards.forEach((c, i) => {
    const b: Box = isPortrait
      ? { x: sideBox.x + i * ((sideBox.w - cGap * 2) / 3 + cGap), y: sideBox.y, w: (sideBox.w - cGap * 2) / 3, h: sideBox.h }
      : { x: sideBox.x, y: sideBox.y + i * ((sideBox.h - cGap * 2) / 3 + cGap), w: sideBox.w, h: (sideBox.h - cGap * 2) / 3 };
    const cp = easeOutBackSoft(stageP(enterP, 0.18 + i * 0.1, 0.45));
    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.15 + i * 0.1, 0.25));
    ctx.translate(isPortrait ? 0 : lerp(36, 0, clamp(cp)), exitP * 14);
    drawElevatedPanel(ctx, b, 22, palette.background, palette.card, c.color, 0.45, { lineWidth: 2 });

    if (isPortrait) {
      ctx.font = `800 15px ${FONT_MONO}`;
      ctx.fillStyle = c.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(c.label, b.x + b.w / 2, b.y + 28);
      ctx.font = `900 58px ${FONT_MONO}`;
      ctx.fillStyle = palette.text;
      ctx.textBaseline = 'middle';
      ctx.fillText(animateNumericText(c.val, needleP), b.x + b.w / 2, b.y + b.h * 0.56);
      ctx.font = `700 18px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textBaseline = 'bottom';
      ctx.fillText(c.unit, b.x + b.w / 2, b.y + b.h - 24);
    } else {
      ctx.font = `800 18px ${FONT_MONO}`;
      ctx.fillStyle = c.color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.label, b.x + 30, b.y + b.h * 0.34);
      ctx.font = `900 66px ${FONT_MONO}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'right';
      ctx.fillText(animateNumericText(c.val, needleP), b.x + b.w - 30, b.y + b.h * 0.52);
      ctx.font = `700 20px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.fillText(c.unit, b.x + 30, b.y + b.h * 0.68);
    }
    ctx.restore();
  });

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.45, 0.4));
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, '#10B981', 0.35);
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
 *  24. HALKA İÇİNDE YÜZDE + 3 ALT DETAY
 *  Sculpted hero circular ring + 3 stacked info pills beside/below
 * ========================================================================== */
function statRingWithDetailsPro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, isPortrait ? width * 0.5 : area.x + area.w * 0.28, area.y + area.h * 0.5, 420, 420, palette.accent, 0.2 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.035, 70);

  const title = getStatFieldValue(scene, 'title');
  const pctStr = getStatFieldValue(scene, 'pctVal');
  const pctUnit = getStatFieldValue(scene, 'pctUnit') || '%';
  const pctLabel = getStatFieldValue(scene, 'pctLabel');
  const pctNum = clamp(parseNumber(pctStr, 86), 0, 100);
  const details = [1, 2, 3].map((i) => ({
    label: getStatFieldValue(scene, `d${i}Label`),
    val: getStatFieldValue(scene, `d${i}Val`),
  }));

  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 90 : 94);
  const bodyH = area.y + area.h - bodyTop;
  const ringP = easeOutExpo(stageP(enterP, 0.14, 0.72));

  const ringCx = isPortrait ? area.x + area.w / 2 : area.x + area.w * 0.29;
  const ringCy = isPortrait ? bodyTop + bodyH * 0.31 : bodyTop + bodyH * 0.5;
  const radius = isPortrait ? Math.min(area.w * 0.28, bodyH * 0.22, 210) : Math.min(area.w * 0.2, bodyH * 0.38, 250);

  // Big Ring
  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.4));
  // Outer faint halo ring
  ctx.strokeStyle = hexToRgba(palette.accent, 0.16);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(ringCx, ringCy, radius + 34 + Math.sin(holdT * 2.2) * 5, 0, Math.PI * 2);
  ctx.stroke();

  // Base track
  ctx.strokeStyle = hexToRgba(palette.text, 0.12);
  ctx.lineWidth = isPortrait ? 32 : 38;
  ctx.beginPath();
  ctx.arc(ringCx, ringCy, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Filled arc
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = isPortrait ? 32 : 38;
  ctx.lineCap = 'round';
  const endAng = -Math.PI / 2 + Math.PI * 2 * (pctNum / 100) * ringP;
  ctx.beginPath();
  ctx.arc(ringCx, ringCy, radius, -Math.PI / 2, endAng);
  ctx.stroke();
  ctx.lineCap = 'butt';

  // Glowing tip dot
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(ringCx + Math.cos(endAng) * radius, ringCy + Math.sin(endAng) * radius, 10 * ringP, 0, Math.PI * 2);
  ctx.fill();

  // Center readout
  const animVal = `${Math.round(pctNum * ringP)}${pctUnit}`;
  const vf = fitText(ctx, animVal, radius * 1.5, isPortrait ? 92 : 112, 46, 1, 900, FONT_MONO);
  ctx.font = `900 ${vf.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(vf.lines[0] || animVal, ringCx, ringCy - 12);

  if (pctLabel.trim()) {
    ctx.font = `800 ${isPortrait ? 19 : 21}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.fillText(trUpper(pctLabel), ringCx, ringCy + vf.fontSize * 0.46);
  }
  ctx.restore();

  // 3 Detail info rows
  const detBox: Box = isPortrait
    ? { x: area.x, y: bodyTop + bodyH * 0.62, w: area.w, h: bodyH * 0.36 }
    : { x: area.x + area.w * 0.56, y: bodyTop + 40, w: area.w * 0.44, h: bodyH - 80 };
  const gap = isPortrait ? 18 : 26;
  const rH = (detBox.h - gap * 2) / 3;

  details.forEach((d, i) => {
    const b: Box = { x: detBox.x, y: detBox.y + i * (rH + gap), w: detBox.w, h: rH };
    const dp = easeOutQuint(stageP(enterP, 0.22 + i * 0.12, 0.45));
    ctx.save();
    ctx.globalAlpha = vis * dp;
    ctx.translate(lerp(36, 0, dp), exitP * 14);
    drawElevatedPanel(ctx, b, 22, palette.background, palette.card, palette.accent, 0.38);

    // Left vertical bar
    drawRoundedRect(ctx, b.x + 14, b.y + 20, 7, b.h - 40, 4);
    ctx.fillStyle = palette.accent;
    ctx.fill();

    ctx.font = `700 ${isPortrait ? 23 : 26}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.label, b.x + 42, b.y + b.h / 2 + 1);

    ctx.font = `900 ${isPortrait ? 30 : 36}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'right';
    ctx.fillText(d.val, b.x + b.w - 30, b.y + b.h / 2 + 1);
    ctx.restore();
  });
}

/* ============================================================================
 *  25. BÜYÜME GRAFİĞİ (ÇİZGİ + DÖNÜM NOKTALARI)
 *  Glowing area spline chart with 4 milestone dots + gain badge + subtitle
 * ========================================================================== */
function statGrowthLineChartPro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  const lineCol = '#10B981';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.72, area.y + area.h * 0.35, 480, 320, lineCol, 0.16 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.04, 64);

  const title = getStatFieldValue(scene, 'title');
  const gainBadge = getStatFieldValue(scene, 'gainBadge');
  const subtitle = getStatFieldValue(scene, 'subtitle');
  const pts = [1, 2, 3, 4].map((i) => ({
    lbl: getStatFieldValue(scene, `p${i}Lbl`) || `D${i}`,
    valStr: getStatFieldValue(scene, `p${i}Val`),
    val: parseNumber(getStatFieldValue(scene, `p${i}Val`), i * 10),
  }));
  const maxV = Math.max(1, ...pts.map((p) => p.val));
  const minV = Math.min(...pts.map((p) => p.val)) * 0.55;
  const spanV = Math.max(1, maxV - minV);

  // Header + gain badge
  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.65, isPortrait ? 50 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);
  if (gainBadge.trim()) {
    drawPill(
      ctx,
      isPortrait ? area.x + area.w / 2 : area.x + area.w,
      area.y + (isPortrait ? tFit.fontSize + 34 : tFit.fontSize / 2 + 4),
      trUpper(gainBadge),
      isPortrait ? 18 : 20,
      hexToRgba(lineCol, 0.2),
      light ? '#047857' : '#34D399',
      { align: isPortrait ? 'center' : 'right', mono: true, borderColor: hexToRgba(lineCol, 0.6), padX: 22, padY: 9 }
    );
  }
  ctx.restore();

  const footerH = subtitle.trim() ? (isPortrait ? 96 : 74) : 0;
  const chartBox: Box = {
    x: area.x,
    y: area.y + (isPortrait ? 142 : 98),
    w: area.w,
    h: area.y + area.h - (area.y + (isPortrait ? 142 : 98)) - (footerH ? footerH + 22 : 0),
  };

  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.4));
  drawElevatedPanel(ctx, chartBox, 26, palette.background, palette.card, lineCol, 0.35);

  const padX = isPortrait ? 72 : 110;
  const padTop = 76;
  const padBot = 78;
  const innerW = chartBox.w - padX * 2;
  const innerH = chartBox.h - padTop - padBot;

  // Horizontal dashed gridlines
  ctx.strokeStyle = hexToRgba(palette.text, 0.1);
  ctx.setLineDash([6, 8]);
  for (let g = 0; g <= 3; g++) {
    const gy = chartBox.y + padTop + (innerH / 3) * g;
    ctx.beginPath();
    ctx.moveTo(chartBox.x + 36, gy);
    ctx.lineTo(chartBox.x + chartBox.w - 36, gy);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const coords = pts.map((p, i) => ({
    x: chartBox.x + padX + (innerW / 3) * i,
    y: chartBox.y + padTop + innerH - ((p.val - minV) / spanV) * innerH * 0.88,
    p,
  }));

  const drawP = easeOutExpo(stageP(enterP, 0.18, 0.68));
  ctx.save();
  ctx.beginPath();
  ctx.rect(chartBox.x, chartBox.y, chartBox.w * drawP, chartBox.h);
  ctx.clip();

  // Area fill under curve
  const ag = ctx.createLinearGradient(0, chartBox.y + padTop, 0, chartBox.y + padTop + innerH);
  ag.addColorStop(0, hexToRgba(lineCol, 0.34));
  ag.addColorStop(1, hexToRgba(lineCol, 0));
  ctx.fillStyle = ag;
  ctx.beginPath();
  ctx.moveTo(coords[0].x, chartBox.y + padTop + innerH);
  coords.forEach((c) => ctx.lineTo(c.x, c.y));
  ctx.lineTo(coords[coords.length - 1].x, chartBox.y + padTop + innerH);
  ctx.closePath();
  ctx.fill();

  // Main line stroke
  ctx.strokeStyle = lineCol;
  ctx.lineWidth = 6;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  coords.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
  ctx.stroke();
  ctx.restore();

  // Milestone nodes & labels
  const activeIdx = Math.floor((holdT * 0.65) % 4);
  coords.forEach((c, i) => {
    const np = easeOutBackSoft(stageP(enterP, 0.25 + i * 0.11, 0.4));
    const isAct = i === activeIdx;
    ctx.save();
    ctx.globalAlpha = vis * clamp(np);
    if (isAct) drawDepthPool(ctx, c.x, c.y, 44, 44, lineCol, 0.55);

    ctx.fillStyle = palette.card;
    ctx.strokeStyle = isAct ? '#FFFFFF' : lineCol;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(c.x, c.y, isAct ? 15 : 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Value label above node
    ctx.font = `900 ${isPortrait ? 30 : 34}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(c.p.valStr, c.x, c.y - 24);

    // Period label below axis
    ctx.font = `800 ${isPortrait ? 19 : 21}px ${FONT_MONO}`;
    ctx.fillStyle = isAct ? lineCol : palette.muted;
    ctx.textBaseline = 'top';
    ctx.fillText(trUpper(c.p.lbl), c.x, chartBox.y + padTop + innerH + 22);
    ctx.restore();
  });
  ctx.restore();

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.45, 0.4));
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, lineCol, 0.35);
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
 *  26. SÜTUN GRAFİĞİ YARIŞI (4 SEÇENEK)
 *  4 animated rising vertical columns with gold leader badge & footer note
 * ========================================================================== */
function statColumnRacePro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.45, 480, 320, palette.accent, 0.16 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.04, 66);

  const title = getStatFieldValue(scene, 'title');
  const unitLabel = getStatFieldValue(scene, 'unitLabel');
  const subtitle = getStatFieldValue(scene, 'subtitle');
  const bars = [1, 2, 3, 4].map((i) => ({
    name: getStatFieldValue(scene, `b${i}Name`),
    valStr: getStatFieldValue(scene, `b${i}Val`),
    val: Math.max(0.1, parseNumber(getStatFieldValue(scene, `b${i}Val`), 50)),
  }));
  const maxVal = Math.max(...bars.map((b) => b.val), 1);
  const maxIdx = bars.findIndex((b) => b.val === maxVal);

  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.72, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);
  if (unitLabel.trim()) {
    drawPill(
      ctx,
      isPortrait ? area.x + area.w / 2 : area.x + area.w,
      area.y + (isPortrait ? tFit.fontSize + 34 : tFit.fontSize / 2 + 4),
      `BİRİM: ${trUpper(unitLabel)}`,
      isPortrait ? 16 : 17,
      hexToRgba(palette.accent, 0.18),
      palette.accent,
      { align: isPortrait ? 'center' : 'right', mono: true, borderColor: hexToRgba(palette.accent, 0.5) }
    );
  }
  ctx.restore();

  const footerH = subtitle.trim() ? (isPortrait ? 92 : 74) : 0;
  const chartBox: Box = {
    x: area.x,
    y: area.y + (isPortrait ? 140 : 98),
    w: area.w,
    h: area.y + area.h - (area.y + (isPortrait ? 140 : 98)) - (footerH ? footerH + 22 : 0),
  };

  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.4));
  drawElevatedPanel(ctx, chartBox, 26, palette.background, palette.card, palette.accent, 0.3);

  const padX = isPortrait ? 44 : 84;
  const gap = isPortrait ? 26 : 56;
  const colW = (chartBox.w - padX * 2 - gap * 3) / 4;
  const baseLineY = chartBox.y + chartBox.h - 76;
  const maxBarH = chartBox.h - 190;

  bars.forEach((bar, i) => {
    const isLead = i === maxIdx;
    const growP = easeOutBackSoft(stageP(enterP, 0.15 + i * 0.1, 0.6));
    const liveWave = Math.sin(holdT * 2.2 + i) * 4;
    const h = Math.max(24, (bar.val / maxVal) * maxBarH * clamp(growP) + liveWave * clamp(growP));
    const x = chartBox.x + padX + i * (colW + gap);
    const y = baseLineY - h;
    const colHex = isLead ? '#F59E0B' : palette.accent;

    drawRoundedRect(ctx, x, y, colW, h, 18);
    const grad = ctx.createLinearGradient(x, y, x, baseLineY);
    grad.addColorStop(0, colHex);
    grad.addColorStop(1, hexToRgba(colHex, 0.35));
    ctx.fillStyle = grad;
    ctx.fill();

    // Leader crown badge
    if (isLead) {
      drawPill(ctx, x + colW / 2, y - 58, 'LİDER', isPortrait ? 14 : 16, '#F59E0B', '#111827', {
        align: 'center',
        mono: true,
        weight: 900,
        padX: 14,
        padY: 5,
      });
    }

    ctx.font = `900 ${isPortrait ? 30 : 38}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(animateNumericText(bar.valStr, clamp(growP)), x + colW / 2, y - 10);

    const nf = fitText(ctx, bar.name, colW + 12, isPortrait ? 20 : 24, 14, 1, 700, FONT_DISPLAY);
    ctx.font = `700 ${nf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = isLead ? '#F59E0B' : palette.muted;
    ctx.textBaseline = 'top';
    ctx.fillText(nf.lines[0] || '', x + colW / 2, baseLineY + 18);
  });

  // Base axis line
  ctx.strokeStyle = hexToRgba(palette.text, 0.25);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(chartBox.x + 32, baseLineY);
  ctx.lineTo(chartBox.x + chartBox.w - 32, baseLineY);
  ctx.stroke();
  ctx.restore();

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.45, 0.4));
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, '#F59E0B', 0.4);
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
 *  27. YATAY BAR KARŞILAŞTIRMA (ESKİ VS YENİ)
 *  3 paired horizontal bar criteria + total gain highlight footer
 * ========================================================================== */
function statOldVsNewBarsPro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);
  const newCol = '#10B981';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.72, area.y + area.h * 0.5, 440, 340, newCol, 0.14 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.035, 64);

  const title = getStatFieldValue(scene, 'title');
  const totalGain = getStatFieldValue(scene, 'totalGain');
  const rows = [1, 2, 3].map((i) => ({
    name: getStatFieldValue(scene, `c${i}Name`),
    oldStr: getStatFieldValue(scene, `c${i}Old`),
    newStr: getStatFieldValue(scene, `c${i}New`),
    oldN: parseNumber(getStatFieldValue(scene, `c${i}Old`), 45),
    newN: parseNumber(getStatFieldValue(scene, `c${i}New`), 88),
  }));
  const maxVal = Math.max(100, ...rows.flatMap((r) => [r.oldN, r.newN]));

  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, area.w, isPortrait ? 50 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const footerH = isPortrait ? 104 : 84;
  const bodyTop = area.y + (isPortrait ? 88 : 94);
  const bodyH = area.y + area.h - bodyTop - footerH - 24;
  const gap = isPortrait ? 24 : 26;
  const rowH = (bodyH - gap * 2) / 3;

  rows.forEach((r, i) => {
    const b: Box = { x: area.x, y: bodyTop + i * (rowH + gap), w: area.w, h: rowH };
    const rp = easeOutQuint(stageP(enterP, 0.1 + i * 0.12, 0.44));
    const fillP = easeOutExpo(stageP(enterP, 0.22 + i * 0.12, 0.6));
    ctx.save();
    ctx.globalAlpha = vis * rp;
    ctx.translate(lerp(-32, 0, rp), exitP * 14);
    drawElevatedPanel(ctx, b, 22, palette.background, palette.card, newCol, 0.35);

    const pad = isPortrait ? 24 : 32;
    ctx.font = `800 ${isPortrait ? 26 : 30}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(r.name, b.x + pad, b.y + (isPortrait ? 18 : 20));

    const trackW = b.w - pad * 2 - 110;
    const barH = isPortrait ? 20 : 24;

    // Old bar
    const oldY = b.y + (isPortrait ? 64 : 68);
    drawRoundedRect(ctx, b.x + pad, oldY, trackW, barH, barH / 2);
    ctx.fillStyle = hexToRgba(palette.text, 0.1);
    ctx.fill();
    drawRoundedRect(ctx, b.x + pad, oldY, Math.max(barH, trackW * (r.oldN / maxVal) * fillP), barH, barH / 2);
    ctx.fillStyle = hexToRgba(palette.muted, 0.65);
    ctx.fill();
    ctx.font = `800 ${isPortrait ? 20 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(animateNumericText(r.oldStr, fillP), b.x + b.w - pad, oldY + barH / 2 + 1);

    // New bar
    const newY = oldY + barH + (isPortrait ? 16 : 18);
    drawRoundedRect(ctx, b.x + pad, newY, trackW, barH, barH / 2);
    ctx.fillStyle = hexToRgba(newCol, 0.12);
    ctx.fill();
    const nw = Math.max(barH, trackW * (r.newN / maxVal) * fillP);
    drawRoundedRect(ctx, b.x + pad, newY, nw, barH, barH / 2);
    ctx.fillStyle = newCol;
    ctx.fill();
    ctx.fillStyle = light ? '#047857' : '#34D399';
    ctx.fillText(animateNumericText(r.newStr, fillP), b.x + b.w - pad, newY + barH / 2 + 1);

    // Live pulse dot on new bar tip
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(b.x + pad + nw - barH / 2, newY + barH / 2, 4 + Math.sin(holdT * 3 + i) * 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // Bottom total gain ribbon
  const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
  const fp = easeOutBackSoft(stageP(enterP, 0.48, 0.45));
  ctx.save();
  ctx.globalAlpha = vis * clamp(fp);
  drawElevatedPanel(ctx, fBox, 22, palette.background, palette.card, newCol, 0.72, {
    lineWidth: 2.2,
    glowColor: newCol,
    glowAlpha: 0.22,
  });
  ctx.font = `900 ${isPortrait ? 32 : 38}px ${FONT_MONO}`;
  ctx.fillStyle = light ? '#047857' : '#34D399';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(trUpper(totalGain), fBox.x + fBox.w / 2, fBox.y + fBox.h / 2 + 2);
  ctx.restore();
}

/* ============================================================================
 *  28. SKOR TABELASI / MAÇ SONUCU KARTI
 *  Esports broadcast scoreboard: Left vs Right giant scores + meta + winner bar
 * ========================================================================== */
function statScoreboardPro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);
  const lCol = '#EF4444';
  const rCol = '#38BDF8';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.2, area.y + area.h * 0.5, 420, 320, lCol, 0.16 * vis);
  drawDepthPool(ctx, area.x + area.w * 0.8, area.y + area.h * 0.5, 420, 320, rCol, 0.16 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.04, 68);

  const title = getStatFieldValue(scene, 'title');
  const matchMeta = getStatFieldValue(scene, 'matchMeta');
  const lTeam = getStatFieldValue(scene, 'lTeam');
  const lScore = getStatFieldValue(scene, 'lScore');
  const rTeam = getStatFieldValue(scene, 'rTeam');
  const rScore = getStatFieldValue(scene, 'rScore');
  const winnerNote = getStatFieldValue(scene, 'winnerNote');

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  drawPill(ctx, area.x + area.w / 2, area.y + 24, trUpper(title), isPortrait ? 18 : 20, hexToRgba(palette.accent, 0.2), palette.accent, {
    align: 'center',
    mono: true,
    borderColor: hexToRgba(palette.accent, 0.55),
    padX: 28,
    padY: 10,
  });
  ctx.restore();

  const boardBox: Box = {
    x: area.x,
    y: area.y + (isPortrait ? 120 : 104),
    w: area.w,
    h: area.y + area.h - (area.y + (isPortrait ? 120 : 104)) - 118,
  };
  const bp = easeOutBackSoft(stageP(enterP, 0.1, 0.5));
  ctx.save();
  ctx.globalAlpha = vis * clamp(stageP(enterP, 0.08, 0.3));
  ctx.translate(0, lerp(30, 0, clamp(bp)) + exitP * 18);
  drawElevatedPanel(ctx, boardBox, 32, palette.background, palette.card, palette.text, 0.18, {
    lineWidth: 2,
    shadowAlpha: 0.42,
  });

  // Left and Right color accent tops
  ctx.save();
  drawRoundedRect(ctx, boardBox.x, boardBox.y, boardBox.w, boardBox.h, 32);
  ctx.clip();
  ctx.fillStyle = lCol;
  ctx.fillRect(boardBox.x, boardBox.y, boardBox.w / 2, 10);
  ctx.fillStyle = rCol;
  ctx.fillRect(boardBox.x + boardBox.w / 2, boardBox.y, boardBox.w / 2, 10);
  ctx.restore();

  const midX = boardBox.x + boardBox.w / 2;
  const countP = easeOutExpo(stageP(enterP, 0.2, 0.55));

  // Center VS / meta divider
  ctx.strokeStyle = hexToRgba(palette.text, 0.14);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(midX, boardBox.y + 60);
  ctx.lineTo(midX, boardBox.y + boardBox.h - 60);
  ctx.stroke();

  if (matchMeta.trim()) {
    drawPill(ctx, midX, boardBox.y + 52, trUpper(matchMeta), isPortrait ? 14 : 16, palette.background, palette.muted, {
      align: 'center',
      mono: true,
      borderColor: hexToRgba(palette.text, 0.2),
      padX: 18,
      padY: 7,
    });
  }

  // Left Team & Score
  const lCx = boardBox.x + boardBox.w * 0.25;
  const rCx = boardBox.x + boardBox.w * 0.75;
  const scoreY = boardBox.y + boardBox.h * 0.52;

  ctx.font = `900 ${isPortrait ? 118 : 196}px ${FONT_MONO}`;
  ctx.fillStyle = lCol;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(animateNumericText(lScore, countP), lCx, scoreY);

  ctx.fillStyle = rCol;
  ctx.fillText(animateNumericText(rScore, countP), rCx, scoreY);

  // Team names
  const lf = fitText(ctx, trUpper(lTeam), boardBox.w * 0.42, isPortrait ? 28 : 42, 18, 2, 900, FONT_DISPLAY);
  ctx.font = `900 ${lf.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textBaseline = 'top';
  drawLines(ctx, lf.lines, lCx, boardBox.y + boardBox.h * 0.76, lf.fontSize * 1.15, 'center');

  const rf = fitText(ctx, trUpper(rTeam), boardBox.w * 0.42, isPortrait ? 28 : 42, 18, 2, 900, FONT_DISPLAY);
  ctx.font = `900 ${rf.fontSize}px ${FONT_DISPLAY}`;
  drawLines(ctx, rf.lines, rCx, boardBox.y + boardBox.h * 0.76, rf.fontSize * 1.15, 'center');

  // Animated center colon pulse
  ctx.globalAlpha = vis * (0.55 + Math.sin(holdT * 4) * 0.45);
  ctx.font = `900 ${isPortrait ? 72 : 112}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textBaseline = 'middle';
  ctx.fillText(':', midX, scoreY);
  ctx.restore();

  // Winner banner
  if (winnerNote.trim()) {
    const wBox: Box = { x: area.x, y: area.y + area.h - 90, w: area.w, h: 90 };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.45, 0.4));
    drawElevatedPanel(ctx, wBox, 22, palette.background, palette.card, '#F59E0B', 0.72, {
      lineWidth: 2,
      glowColor: '#F59E0B',
      glowAlpha: 0.2,
    });
    const wf = fitText(ctx, trUpper(winnerNote), wBox.w - 48, isPortrait ? 22 : 28, 15, 2, 900, FONT_MONO);
    ctx.font = `900 ${wf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = '#FCD34D';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = wf.fontSize * 1.25;
    drawLines(ctx, wf.lines, wBox.x + wBox.w / 2, wBox.y + (wBox.h - wf.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  29. HEDEF İLERLEME PANOSU (YOLCULUK)
 *  Big journey bar with moving beacon marker, current vs goal, remaining note
 * ========================================================================== */
function statGoalJourneyPro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.5, 500, 320, palette.accent, 0.18 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getStatFieldValue(scene, 'title');
  const dateTag = getStatFieldValue(scene, 'dateTag');
  const curStr = getStatFieldValue(scene, 'curVal');
  const goalStr = getStatFieldValue(scene, 'goalVal');
  const remNote = getStatFieldValue(scene, 'remNote');
  const pctOverride = getStatFieldValue(scene, 'pctOverride');

  const curNum = parseNumber(curStr, 74500);
  const goalNum = Math.max(1, parseNumber(goalStr, 100000));
  const pct = clamp(pctOverride ? parseNumber(pctOverride, (curNum / goalNum) * 100) : (curNum / goalNum) * 100, 0, 100);
  const fillP = easeOutExpo(stageP(enterP, 0.14, 0.72));

  // Header
  ctx.save();
  ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.36));
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.68, isPortrait ? 52 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);
  if (dateTag.trim()) {
    drawPill(ctx, isPortrait ? area.x + area.w / 2 : area.x + area.w, area.y + (isPortrait ? tFit.fontSize + 34 : tFit.fontSize / 2 + 4), trUpper(dateTag), 17, hexToRgba(palette.accent, 0.2), palette.accent, {
      align: isPortrait ? 'center' : 'right',
      mono: true,
      borderColor: hexToRgba(palette.accent, 0.55),
    });
  }
  ctx.restore();

  const cardBox: Box = {
    x: area.x,
    y: area.y + (isPortrait ? 156 : 120),
    w: area.w,
    h: area.y + area.h - (area.y + (isPortrait ? 156 : 120)) - (isPortrait ? 40 : 20),
  };
  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.42));
  ctx.translate(0, lerp(28, 0, easeOutQuint(stageP(enterP, 0.08, 0.42))) + exitP * 18);
  drawElevatedPanel(ctx, cardBox, 32, palette.background, palette.card, palette.accent, 0.45, {
    lineWidth: 2,
    glowColor: palette.accent,
    glowAlpha: 0.16,
  });

  const pad = isPortrait ? 34 : 64;
  // Current big value vs Goal right
  ctx.font = `800 18px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('MEVCUT İLERLEME', cardBox.x + pad, cardBox.y + pad);

  ctx.font = `900 ${isPortrait ? 72 : 112}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.fillText(animateNumericText(curStr, fillP), cardBox.x + pad, cardBox.y + pad + 32);

  ctx.font = `800 18px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'right';
  ctx.fillText('HEDEF', cardBox.x + cardBox.w - pad, cardBox.y + pad);
  ctx.font = `900 ${isPortrait ? 48 : 66}px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.fillText(goalStr, cardBox.x + cardBox.w - pad, cardBox.y + pad + 38);

  // Huge progress track
  const barY = cardBox.y + cardBox.h * 0.56;
  const barH = isPortrait ? 48 : 60;
  const barW = cardBox.w - pad * 2;
  drawRoundedRect(ctx, cardBox.x + pad, barY, barW, barH, barH / 2);
  ctx.fillStyle = hexToRgba(palette.text, 0.1);
  ctx.fill();

  const fw = Math.max(barH, barW * (pct / 100) * fillP);
  drawRoundedRect(ctx, cardBox.x + pad, barY, fw, barH, barH / 2);
  const bg = ctx.createLinearGradient(cardBox.x + pad, 0, cardBox.x + pad + fw, 0);
  bg.addColorStop(0, palette.accent);
  bg.addColorStop(1, '#10B981');
  ctx.fillStyle = bg;
  ctx.fill();

  // Animated traveling beacon ring on progress head
  const bx = cardBox.x + pad + fw - barH / 2;
  const by = barY + barH / 2;
  drawDepthPool(ctx, bx, by, 42 + Math.sin(holdT * 4) * 6, 42, '#10B981', 0.45);
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(bx, by, barH * 0.28, 0, Math.PI * 2);
  ctx.fill();

  // Percentage bubble above beacon
  drawPill(ctx, clamp(bx, cardBox.x + pad + 60, cardBox.x + cardBox.w - pad - 60), barY - 38, `%${(pct * fillP).toFixed(1)}`, isPortrait ? 20 : 24, '#10B981', '#052E16', {
    align: 'center',
    mono: true,
    weight: 900,
    padX: 20,
    padY: 8,
  });

  // Bottom remaining note
  if (remNote.trim()) {
    drawPill(
      ctx,
      cardBox.x + cardBox.w / 2,
      cardBox.y + cardBox.h - pad,
      `→ ${trUpper(remNote)}`,
      isPortrait ? 20 : 24,
      hexToRgba(palette.accent, 0.16),
      palette.text,
      { align: 'center', mono: true, borderColor: hexToRgba(palette.accent, 0.45), padX: 28, padY: 12 }
    );
  }
  ctx.restore();
}

/* ============================================================================
 *  30. ÖNCE / SONRA FARK VURGUSU
 *  Dramatic Before vs After numeric showcase with exploding center diff badge
 * ========================================================================== */
function statBeforeAfterDiffPro(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);
  const newCol = '#10B981';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.78, area.y + area.h * 0.48, 480, 340, newCol, 0.2 * vis);
  drawSubtleGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getStatFieldValue(scene, 'title');
  const beforeLbl = getStatFieldValue(scene, 'beforeLbl') || 'ÖNCE';
  const beforeVal = getStatFieldValue(scene, 'beforeVal');
  const afterLbl = getStatFieldValue(scene, 'afterLbl') || 'SONRA';
  const afterVal = getStatFieldValue(scene, 'afterVal');
  const diffBadge = getStatFieldValue(scene, 'diffBadge');
  const subtitle = getStatFieldValue(scene, 'subtitle');

  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const footerH = subtitle.trim() ? (isPortrait ? 96 : 78) : 0;
  const bodyTop = area.y + (isPortrait ? 92 : 98);
  const bodyH = area.y + area.h - bodyTop - (footerH ? footerH + 24 : 0);
  const gap = isPortrait ? 38 : 54;
  const countP = easeOutExpo(stageP(enterP, 0.16, 0.65));

  const bBox: Box = isPortrait
    ? { x: area.x, y: bodyTop, w: area.w, h: (bodyH - gap) / 2 }
    : { x: area.x, y: bodyTop, w: (area.w - gap) / 2, h: bodyH };
  const aBox: Box = isPortrait
    ? { x: area.x, y: bodyTop + bBox.h + gap, w: area.w, h: (bodyH - gap) / 2 }
    : { x: area.x + bBox.w + gap, y: bodyTop, w: (area.w - gap) / 2, h: bodyH };

  // BEFORE card (muted)
  ctx.save();
  ctx.globalAlpha = vis * easeOutQuint(stageP(enterP, 0.08, 0.42));
  ctx.translate(isPortrait ? 0 : lerp(-36, 0, easeOutQuint(stageP(enterP, 0.08, 0.42))), exitP * 14);
  drawElevatedPanel(ctx, bBox, 30, palette.background, palette.card, palette.muted, 0.35);
  drawPill(ctx, bBox.x + bBox.w / 2, bBox.y + 62, trUpper(beforeLbl), 20, hexToRgba(palette.text, 0.1), palette.muted, {
    align: 'center',
    mono: true,
    padX: 24,
    padY: 9,
  });
  const bf = fitText(ctx, animateNumericText(beforeVal, countP), bBox.w - 64, isPortrait ? 96 : 124, 46, 1, 900, FONT_MONO);
  ctx.font = `900 ${bf.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(bf.lines[0] || beforeVal, bBox.x + bBox.w / 2, bBox.y + bBox.h * 0.56);
  ctx.restore();

  // AFTER card (glowing emerald)
  ctx.save();
  ctx.globalAlpha = vis * easeOutBackSoft(stageP(enterP, 0.16, 0.48));
  ctx.translate(isPortrait ? 0 : lerp(36, 0, clamp(easeOutBackSoft(stageP(enterP, 0.16, 0.48)))), exitP * 14);
  drawElevatedPanel(ctx, aBox, 30, palette.background, palette.card, newCol, 0.78, {
    lineWidth: 2.8,
    glowColor: newCol,
    glowAlpha: 0.24,
    shadowAlpha: 0.42,
  });
  drawPill(ctx, aBox.x + aBox.w / 2, aBox.y + 62, trUpper(afterLbl), 20, hexToRgba(newCol, 0.2), light ? '#047857' : '#34D399', {
    align: 'center',
    mono: true,
    borderColor: hexToRgba(newCol, 0.65),
    padX: 24,
    padY: 9,
  });
  const af = fitText(ctx, animateNumericText(afterVal, countP), aBox.w - 64, isPortrait ? 104 : 138, 48, 1, 900, FONT_MONO);
  ctx.font = `900 ${af.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = light ? '#047857' : '#34D399';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(af.lines[0] || afterVal, aBox.x + aBox.w / 2, aBox.y + aBox.h * 0.56);
  drawSheenSweep(ctx, aBox, 30, ((holdT * 0.36) % 1.8) - 0.3, newCol, 0.16);
  ctx.restore();

  // Center exploding diff badge
  if (diffBadge.trim()) {
    const mx = area.x + area.w / 2;
    const my = isPortrait ? bBox.y + bBox.h + gap / 2 : bodyTop + bodyH / 2;
    const dp = easeOutBackSoft(stageP(enterP, 0.32, 0.45));
    const pulse = 1 + Math.sin(holdT * 3.2) * 0.04;
    ctx.save();
    ctx.globalAlpha = vis * clamp(dp);
    ctx.translate(mx, my);
    ctx.scale(dp * pulse, dp * pulse);
    drawDepthPool(ctx, 0, 0, 120, 70, newCol, 0.45);
    drawPill(ctx, 0, 0, diffBadge, isPortrait ? 30 : 36, newCol, '#052E16', {
      align: 'center',
      mono: true,
      weight: 900,
      borderColor: '#FFFFFF',
      borderWidth: 3,
      padX: 30,
      padY: 16,
    });
    ctx.restore();
  }

  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0.48, 0.4));
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, newCol, 0.38);
    const sf = fitText(ctx, subtitle, fBox.w - 48, isPortrait ? 23 : 25, 15, 2, 600, FONT_BODY);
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
 *  ROUTER — İSTATİSTİK / BÜYÜK SAYI PRO TEMPLATES (21–30)
 * ========================================================================== */
export function renderStatProTemplate(
  id: number,
  scene: StatScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 21:
      statDualMetricPro(scene, sctx);
      break;
    case 22:
      statFourKpiPro(scene, sctx);
      break;
    case 23:
      statFpsPerformancePro(scene, sctx);
      break;
    case 24:
      statRingWithDetailsPro(scene, sctx);
      break;
    case 25:
      statGrowthLineChartPro(scene, sctx);
      break;
    case 26:
      statColumnRacePro(scene, sctx);
      break;
    case 27:
      statOldVsNewBarsPro(scene, sctx);
      break;
    case 28:
      statScoreboardPro(scene, sctx);
      break;
    case 29:
      statGoalJourneyPro(scene, sctx);
      break;
    case 30:
    default:
      statBeforeAfterDiffPro(scene, sctx);
      break;
  }
}
