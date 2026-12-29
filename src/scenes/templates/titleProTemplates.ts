import { TitleScene } from '../../types';
import {
  drawRoundedRect,
  getContrastText,
  getLuminance,
  hexToRgba,
  wrapTextLines,
} from '../../engine/canvasHelpers';
import { clamp, easeInOutCubic, easeOutCubic, easeOutExpo, lerp } from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import { getTitleFieldValue } from '../titleTemplateFields';

// ─────────────────────────────────────────────────────────────────────────────
// Shared visual & motion helpers (strictly deterministic for preview & export)
// ─────────────────────────────────────────────────────────────────────────────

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

function fitTextLayout(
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
      const fitsAll = wrapped.every((ln) => ctx.measureText(ln).width <= maxWidth + 2);
      if (fitsAll) return { fontSize: size, lines: wrapped };
    }
    size -= Math.max(2, Math.round(size * 0.06));
  }

  ctx.font = `${fontWeight} ${minFontSize}px ${fontFamily}`;
  return {
    fontSize: minFontSize,
    lines: wrapTextLines(ctx, clean, maxWidth, maxLines),
  };
}

function drawDepthPool(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  color: string,
  alpha: number
): void {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(10, rx));
  g.addColorStop(0, hexToRgba(color, alpha));
  g.addColorStop(0.55, hexToRgba(color, alpha * 0.28));
  g.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(cx - rx, cy - rx, rx * 2, rx * 2);
}

function drawVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strength: number
): void {
  const g = ctx.createRadialGradient(
    width * 0.5,
    height * 0.46,
    Math.min(width, height) * 0.28,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.72
  );
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(2,6,18,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
}

function drawAmbientParticles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color: string,
  time: number,
  count: number,
  alphaBase: number,
  seed = 1
): void {
  ctx.save();
  for (let i = 0; i < count; i++) {
    const f1 = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
    const f2 = Math.sin(i * 93.9898 + seed * 31.123) * 24634.6345;
    const rx = f1 - Math.floor(f1);
    const ry = f2 - Math.floor(f2);
    const speed = 10 + (i % 5) * 6;
    const x = ((rx * width + Math.sin(time * 0.45 + i * 1.7) * 26) + width) % width;
    const y = ((ry * height - time * speed) % height + height) % height;
    const r = 1.6 + (i % 4) * 1.1;
    const twinkle = 0.45 + 0.55 * Math.sin(time * 2.1 + i * 2.3);
    ctx.fillStyle = hexToRgba(color, alphaBase * twinkle);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawMaskedTextLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  progressVal: number,
  align: CanvasTextAlign = 'left',
  baseline: CanvasTextBaseline = 'middle'
): void {
  const e = easeOutQuint(progressVal);
  if (e <= 0.001 || !text) return;
  const padY = fontSize * 0.85;
  ctx.save();
  ctx.beginPath();
  const clipLeft = align === 'center' ? x - 1400 : align === 'right' ? x - 2200 : x - 20;
  ctx.rect(clipLeft, y - padY, 2800, padY * 2.1);
  ctx.clip();
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.globalAlpha *= clamp(e * 1.25);
  ctx.fillText(text, x, y + (1 - e) * fontSize * 0.72);
  ctx.restore();
}

function drawBorderGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  phasePos: number,
  color: string,
  alpha = 0.16
): void {
  const t = ((phasePos % 1) + 1) % 1;
  const sx = x - w * 0.45 + t * (w * 1.9);
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.clip();
  const grad = ctx.createLinearGradient(sx - 90, y, sx + 90, y + h);
  grad.addColorStop(0, hexToRgba(color, 0));
  grad.addColorStop(0.5, hexToRgba(color, alpha));
  grad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawChamferRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number
): void {
  const c = Math.max(0, Math.min(cut, w * 0.25, h * 0.25));
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

function drawDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - size);
  ctx.lineTo(cx + size, cy);
  ctx.lineTo(cx, cy + size);
  ctx.lineTo(cx - size, cy);
  ctx.closePath();
}

function drawPrecisionTicks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
  lineWidth = 2.2
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  // TL
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  // TR
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  // BL
  ctx.moveTo(x, y + h - len);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + len, y + h);
  // BR
  ctx.moveTo(x + w - len, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - len);
  ctx.stroke();
  ctx.restore();
}

function drawSubtleScanlines(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  step: number,
  color: string
): void {
  ctx.save();
  ctx.fillStyle = color;
  for (let sy = y; sy < y + h; sy += step) {
    ctx.fillRect(x, sy, w, 1);
  }
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 21. Belgesel / Dosya Kapağı
// ─────────────────────────────────────────────────────────────────────────────

function titleProDossier(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const kicker = trUpper(getTitleFieldValue(scene, 'kicker'));
  const datePlace = trUpper(getTitleFieldValue(scene, 'docDatePlace'));
  const titleText = getTitleFieldValue(scene, 'title');
  const summaryText = getTitleFieldValue(scene, 'subtitle');
  const sourceText = trUpper(getTitleFieldValue(scene, 'docSource'));

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(
    ctx,
    width * (isPortrait ? 0.5 : 0.28),
    height * 0.34,
    Math.max(width, height) * 0.45,
    palette.accent,
    light ? 0.1 : 0.18
  );
  if (!light) drawVignette(ctx, width, height, 0.42);
  drawAmbientParticles(ctx, width, height, palette.accent, globalTime, 14, light ? 0.18 : 0.25, 21);

  const padX = isPortrait ? 58 : 112;
  const topSafe = isPortrait ? 130 : 76;
  const usableH = height - safeBottom - topSafe;
  const cardW = Math.min(width - padX * 2, isPortrait ? 964 : 1540);
  const cardH = Math.min(usableH * (isPortrait ? 0.72 : 0.84), isPortrait ? 1120 : 710);
  const cardX = (width - cardW) / 2;
  const cardY = topSafe + (usableH - cardH) * 0.46;

  const cardIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.55));
  const slideY = (1 - cardIn) * 65 - exit * 48;

  ctx.save();
  ctx.globalAlpha = masterAlpha * cardIn;
  ctx.translate(0, slideY);

  // Back folder tab shadow layer
  const tabW = isPortrait ? 310 : 350;
  const tabH = isPortrait ? 52 : 48;
  ctx.fillStyle = hexToRgba(palette.accent, light ? 0.16 : 0.24);
  drawRoundedRect(ctx, cardX + 26, cardY - tabH + 10, tabW, tabH + 14, 14);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Main folder depth shadow + body
  ctx.save();
  ctx.shadowColor = light ? 'rgba(15,23,42,0.16)' : 'rgba(0,0,0,0.58)';
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 24;
  ctx.fillStyle = light
    ? hexToRgba(palette.card, 0.96)
    : hexToRgba(palette.card, 0.92);
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fill();
  ctx.restore();

  // Border & subtle archival lines
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.clip();
  drawSubtleScanlines(
    ctx,
    cardX,
    cardY,
    cardW,
    cardH,
    isPortrait ? 18 : 16,
    hexToRgba(palette.text, light ? 0.024 : 0.028)
  );
  // Subtle left vertical dossier spine
  const spineW = isPortrait ? 18 : 22;
  ctx.fillStyle = palette.accent;
  const spineP = easeOutCubic(stageP(phase.enterRaw, 0.08, 0.5));
  ctx.fillRect(cardX, cardY, spineW, cardH * spineP);

  // Moving scanner sweep during hold
  const scanY = cardY + ((globalTime * 110) % (cardH + 160)) - 80;
  const scanGrad = ctx.createLinearGradient(cardX, scanY - 50, cardX, scanY + 50);
  scanGrad.addColorStop(0, hexToRgba(palette.accent, 0));
  scanGrad.addColorStop(0.5, hexToRgba(palette.accent, light ? 0.07 : 0.1));
  scanGrad.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.fillStyle = scanGrad;
  ctx.fillRect(cardX, scanY - 50, cardW, 100);

  // Archival watermark index inside folder
  ctx.font = `900 ${isPortrait ? 240 : 290}px ${FONT_DISPLAY}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.038 : 0.045);
  const wmNum = kicker.match(/#?\d+/)?.[0] || '04';
  ctx.fillText(wmNum, cardX + cardW - 36, cardY + 12 + Math.sin(globalTime * 0.9) * 5);

  ctx.restore();

  // Outer frame stroke + precision ticks
  ctx.strokeStyle = hexToRgba(palette.text, light ? 0.14 : 0.15);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.stroke();
  drawPrecisionTicks(
    ctx,
    cardX + 18,
    cardY + 18,
    cardW - 36,
    cardH - 36,
    24,
    hexToRgba(palette.accent, 0.45 + 0.25 * phase.pulse),
    2.4
  );

  // Tab label text
  ctx.font = `700 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = light ? palette.text : '#F8FAFC';
  const dotPulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(globalTime * 5.2));
  ctx.beginPath();
  ctx.arc(cardX + 54, cardY - tabH * 0.42, 6, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba('#EF4444', 0.45 + 0.55 * dotPulse);
  ctx.fill();
  ctx.fillStyle = palette.text;
  ctx.fillText(kicker, cardX + 74, cardY - tabH * 0.42, Math.max(120, cardW * 0.42 - 90));

  // Inner content layout
  const innerPadX = isPortrait ? 62 : 84;
  const innerX = cardX + innerPadX;
  const innerW = cardW - innerPadX * 2;
  let curY = cardY + (isPortrait ? 90 : 88);

  // Date / place metadata line
  const metaP = easeOutCubic(stageP(phase.enterRaw, 0.18, 0.45));
  ctx.save();
  ctx.globalAlpha *= metaP;
  ctx.font = `600 ${isPortrait ? 25 : 23}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(datePlace, innerX, curY);

  // Top classification stamp pill (right-aligned)
  if (!isPortrait) {
    const stampText = 'GİZLİ • ARŞİV';
    ctx.font = `700 18px ${FONT_MONO}`;
    const stW = Math.max(170, ctx.measureText(stampText).width + 34);
    const stampP = easeOutBackSoft(stageP(phase.enterRaw, 0.34, 0.42));
    ctx.save();
    const stCx = cardX + cardW - innerPadX - stW / 2;
    ctx.translate(stCx, curY);
    ctx.rotate(-0.07);
    ctx.scale(lerp(1.5, 1, stampP), lerp(1.5, 1, stampP));
    ctx.strokeStyle = hexToRgba('#EF4444', 0.72 * clamp(stampP));
    ctx.lineWidth = 2.5;
    drawRoundedRect(ctx, -stW / 2, -21, stW, 42, 8);
    ctx.stroke();
    ctx.fillStyle = hexToRgba('#EF4444', 0.85 * clamp(stampP));
    ctx.textAlign = 'center';
    ctx.fillText(stampText, 0, 1);
    ctx.restore();
  }
  ctx.restore();

  // Horizontal divider under metadata
  curY += isPortrait ? 38 : 34;
  const lineW = innerW * easeOutExpo(stageP(phase.enterRaw, 0.22, 0.48));
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.16 : 0.18);
  ctx.fillRect(innerX, curY, lineW, 2);

  // Hero headline
  curY += isPortrait ? 64 : 58;
  const titleLayout = fitTextLayout(
    ctx,
    titleText,
    innerW,
    isPortrait ? 86 : 94,
    isPortrait ? 46 : 48,
    3,
    900,
    FONT_DISPLAY
  );
  const titleLH = titleLayout.fontSize * 1.12;
  ctx.font = `900 ${titleLayout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  titleLayout.lines.forEach((ln, idx) => {
    const lnP = stageP(phase.enterRaw, 0.26 + idx * 0.1, 0.46);
    drawMaskedTextLine(
      ctx,
      ln,
      innerX,
      curY + idx * titleLH + titleLayout.fontSize * 0.46,
      titleLayout.fontSize,
      lnP,
      'left',
      'middle'
    );
  });
  curY += titleLayout.lines.length * titleLH + (isPortrait ? 44 : 38);

  // Accent bar under title
  const barP = easeOutExpo(stageP(phase.enterRaw, 0.42, 0.42));
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, innerX, curY, 130 * barP, 7, 4);
  ctx.fill();
  curY += isPortrait ? 52 : 44;

  // Summary paragraph with left rule
  const sumP = easeOutCubic(stageP(phase.enterRaw, 0.46, 0.45));
  const sumLayout = fitTextLayout(
    ctx,
    summaryText,
    innerW - 34,
    isPortrait ? 38 : 34,
    isPortrait ? 24 : 22,
    4,
    500,
    FONT_BODY
  );
  const sumLH = sumLayout.fontSize * 1.38;
  const sumBlockH = Math.max(40, sumLayout.lines.length * sumLH);
  ctx.save();
  ctx.globalAlpha *= sumP;
  ctx.fillStyle = hexToRgba(palette.accent, 0.65);
  ctx.fillRect(innerX, curY + 4, 4, (sumBlockH - 8) * sumP);
  ctx.font = `500 ${sumLayout.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.8 : 0.84);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  sumLayout.lines.forEach((ln, idx) => {
    ctx.fillText(ln, innerX + 26, curY + idx * sumLH + (1 - sumP) * 14);
  });
  ctx.restore();

  // Footer source strip inside folder
  const footerH = isPortrait ? 78 : 72;
  const footerY = cardY + cardH - footerH - 18;
  const footP = easeOutCubic(stageP(phase.enterRaw, 0.56, 0.4));
  ctx.save();
  ctx.globalAlpha *= footP;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.06 : 0.07);
  drawRoundedRect(ctx, innerX - 18, footerY, innerW + 36, footerH, 14);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.35);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const srcLayout = fitTextLayout(
    ctx,
    sourceText,
    innerW - 10,
    isPortrait ? 24 : 22,
    16,
    1,
    700,
    FONT_MONO
  );
  ctx.font = `700 ${srcLayout.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.86 : 0.9);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(srcLayout.lines[0] || '', innerX + 10, footerY + footerH / 2);

  // Small live progress bars on right side of footer (non-looping aesthetic meter)
  if (!isPortrait) {
    for (let i = 0; i < 4; i++) {
      const bx = cardX + cardW - innerPadX - 16 - i * 16;
      const bh = 12 + Math.sin(globalTime * 4 + i * 1.1) * 7 + (i === 0 ? 6 : 0);
      ctx.fillStyle = hexToRgba(palette.accent, 0.45 + 0.45 * (i % 2));
      drawRoundedRect(ctx, bx, footerY + footerH / 2 - bh / 2, 7, bh, 3);
      ctx.fill();
    }
  }
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 22. İkili Karşılaştırma Girişi (Sol vs Sağ)
// ─────────────────────────────────────────────────────────────────────────────

function titleProVersus(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const question = getTitleFieldValue(scene, 'title');
  const leftTitle = getTitleFieldValue(scene, 'vsLeftTitle');
  const leftTag = trUpper(getTitleFieldValue(scene, 'vsLeftTag'));
  const badgeText = trUpper(getTitleFieldValue(scene, 'vsBadge') || 'VS');
  const rightTitle = getTitleFieldValue(scene, 'vsRightTitle');
  const rightTag = trUpper(getTitleFieldValue(scene, 'vsRightTag'));
  const subtitle = getTitleFieldValue(scene, 'subtitle');

  const leftColor = light ? '#334155' : '#38BDF8';
  const rightColor = palette.accent;

  drawStudioBackground(sctx, 'minimal');

  // Atmospheric contrasting halves
  const splitIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.5));
  const waveL = 0.08 + 0.04 * Math.sin(globalTime * 2.2);
  const waveR = 0.08 + 0.04 * Math.sin(globalTime * 2.2 + Math.PI);

  ctx.save();
  ctx.globalAlpha = masterAlpha;
  if (isPortrait) {
    drawDepthPool(ctx, width * 0.25, height * 0.34, width * 0.85, leftColor, (light ? 0.09 : 0.19 + waveL) * splitIn);
    drawDepthPool(ctx, width * 0.75, height * 0.62, width * 0.85, rightColor, (light ? 0.11 : 0.22 + waveR) * splitIn);
  } else {
    drawDepthPool(ctx, width * 0.22, height * 0.5, width * 0.48, leftColor, (light ? 0.09 : 0.18 + waveL) * splitIn);
    drawDepthPool(ctx, width * 0.78, height * 0.5, width * 0.48, rightColor, (light ? 0.11 : 0.22 + waveR) * splitIn);
  }
  if (!light) drawVignette(ctx, width, height, 0.38);

  const padX = isPortrait ? 56 : 84;
  const topSafe = isPortrait ? 110 : 66;
  const bottomLimit = height - safeBottom - 26;
  const usableW = width - padX * 2;

  // Top question banner
  const qIn = easeOutExpo(stageP(phase.enterRaw, 0.08, 0.45));
  const qLayout = fitTextLayout(
    ctx,
    question,
    usableW - 40,
    isPortrait ? 60 : 64,
    isPortrait ? 34 : 36,
    2,
    900,
    FONT_DISPLAY
  );
  const qY = topSafe + (isPortrait ? 20 : 10);
  const qH = qLayout.lines.length * qLayout.fontSize * 1.15 + 34;

  ctx.save();
  ctx.globalAlpha *= qIn;
  ctx.translate(0, (1 - qIn) * -32 - exit * 26);
  ctx.font = `900 ${qLayout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  qLayout.lines.forEach((ln, idx) => {
    const ly = qY + 18 + (idx + 0.5) * qLayout.fontSize * 1.15;
    ctx.fillText(ln, width / 2, ly);
  });
  // Underline glow under question
  ctx.fillStyle = hexToRgba(palette.accent, 0.75);
  const uw = Math.min(240, usableW * 0.32) * qIn;
  drawRoundedRect(ctx, width / 2 - uw / 2, qY + qH - 6, uw, 5, 3);
  ctx.fill();
  ctx.restore();

  // Middle comparison arena bounds
  const subH = isPortrait ? 96 : 86;
  const arenaTop = qY + qH + (isPortrait ? 44 : 42);
  const arenaBottom = bottomLimit - subH - (isPortrait ? 32 : 28);
  const arenaH = Math.max(300, arenaBottom - arenaTop);

  // Draw Left & Right Panels
  const leftP = easeOutExpo(stageP(phase.enterRaw, 0.16, 0.48));
  const rightP = easeOutExpo(stageP(phase.enterRaw, 0.22, 0.48));

  const drawSideCard = (
    x: number,
    y: number,
    w: number,
    h: number,
    tag: string,
    title: string,
    tint: string,
    align: 'left' | 'right' | 'center',
    pVal: number,
    slideDir: number,
    glintOffset: number
  ) => {
    ctx.save();
    ctx.globalAlpha *= pVal;
    const dx = isPortrait ? (1 - pVal) * slideDir * 90 + exit * slideDir * 60 : (1 - pVal) * slideDir * 120 + exit * slideDir * 85;
    ctx.translate(dx, 0);

    // Shadow
    ctx.save();
    ctx.shadowColor = light ? 'rgba(15,23,42,0.14)' : 'rgba(0,0,0,0.48)';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 18;
    ctx.fillStyle = light
      ? hexToRgba(palette.card, 0.94)
      : hexToRgba(palette.card, 0.88);
    drawRoundedRect(ctx, x, y, w, h, 26);
    ctx.fill();
    ctx.restore();

    // Tinted inner wash
    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, 26);
    ctx.clip();
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, hexToRgba(tint, light ? 0.12 : 0.22));
    g.addColorStop(1, hexToRgba(tint, 0.02));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);

    // Top bar accent
    ctx.fillStyle = tint;
    ctx.fillRect(x, y, w, 7);

    // Shimmer sweep
    drawBorderGlint(ctx, x, y, w, h, 26, globalTime * 0.22 + glintOffset, tint, light ? 0.12 : 0.16);
    ctx.restore();

    ctx.strokeStyle = hexToRgba(tint, light ? 0.45 : 0.55);
    ctx.lineWidth = 2.5;
    drawRoundedRect(ctx, x, y, w, h, 26);
    ctx.stroke();

    // Text layout
    const innerPad = isPortrait ? 44 : 52;
    const tx = align === 'center' ? x + w / 2 : align === 'left' ? x + innerPad : x + w - innerPad;
    const maxTW = w - innerPad * 2;
    const tagLayout = fitTextLayout(ctx, tag, maxTW, isPortrait ? 24 : 23, 16, 1, 700, FONT_MONO);
    const mainLayout = fitTextLayout(
      ctx,
      title,
      maxTW,
      isPortrait ? 66 : 74,
      isPortrait ? 34 : 36,
      2,
      900,
      FONT_DISPLAY
    );

    const totalTextH = tagLayout.fontSize * 1.4 + 22 + mainLayout.lines.length * mainLayout.fontSize * 1.1;
    let ty = y + (h - totalTextH) / 2 + tagLayout.fontSize * 0.5;

    // Tag strip (no pill bubble; crisp underlined accent bar)
    ctx.font = `700 ${tagLayout.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = tint;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(tagLayout.lines[0] || '', tx, ty);

    ty += tagLayout.fontSize * 0.8 + 14;
    const lineLen = Math.min(84, maxTW * 0.25);
    const lx = align === 'center' ? tx - lineLen / 2 : align === 'left' ? tx : tx - lineLen;
    ctx.fillStyle = hexToRgba(tint, 0.55);
    ctx.fillRect(lx, ty, lineLen, 3);

    ty += 22 + mainLayout.fontSize * 0.48;
    ctx.font = `900 ${mainLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    mainLayout.lines.forEach((ln, idx) => {
      ctx.fillText(ln, tx, ty + idx * mainLayout.fontSize * 1.1);
    });

    ctx.restore();
  };

  let badgeCx = width / 2;
  let badgeCy = arenaTop + arenaH / 2;

  if (isPortrait) {
    const gap = 82;
    const cardH = Math.max(220, (arenaH - gap) / 2);
    const topY = arenaTop;
    const botY = arenaTop + cardH + gap;
    badgeCy = topY + cardH + gap / 2;

    drawSideCard(padX, topY, usableW, cardH, leftTag, leftTitle, leftColor, 'center', leftP, -1, 0.1);
    drawSideCard(padX, botY, usableW, cardH, rightTag, rightTitle, rightColor, 'center', rightP, 1, 0.6);

    // Horizontal neon split line behind VS
    ctx.save();
    ctx.globalAlpha = splitIn;
    const lineW = usableW * splitIn;
    ctx.strokeStyle = hexToRgba(palette.text, 0.2);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(width / 2 - lineW / 2, badgeCy);
    ctx.lineTo(width / 2 + lineW / 2, badgeCy);
    ctx.stroke();
    ctx.restore();
  } else {
    const gap = 96;
    const cardW = (usableW - gap) / 2;
    const cardH = Math.min(arenaH, 490);
    const cy = arenaTop + (arenaH - cardH) / 2;
    badgeCy = cy + cardH / 2;

    // Angled laser seam behind VS
    ctx.save();
    ctx.globalAlpha = splitIn * (1 - exit);
    ctx.strokeStyle = hexToRgba(palette.accent, 0.5 + 0.3 * phase.pulse);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(width / 2 + 24, cy - 28);
    ctx.lineTo(width / 2 - 24, cy + cardH + 28);
    ctx.stroke();
    ctx.restore();

    drawSideCard(padX, cy, cardW, cardH, leftTag, leftTitle, leftColor, 'center', leftP, -1, 0.1);
    drawSideCard(padX + cardW + gap, cy, cardW, cardH, rightTag, rightTitle, rightColor, 'center', rightP, 1, 0.6);
  }

  // Center VS Emblem
  const vsIn = easeOutBackSoft(stageP(phase.enterRaw, 0.3, 0.45));
  const vsSize = isPortrait ? 116 : 132;
  ctx.save();
  ctx.translate(badgeCx, badgeCy);
  ctx.scale(vsIn * (1 + 0.035 * Math.sin(globalTime * 3.6)), vsIn * (1 + 0.035 * Math.sin(globalTime * 3.6)));
  ctx.globalAlpha = clamp(vsIn) * masterAlpha;

  // Orbiting arc ring
  ctx.save();
  ctx.rotate(globalTime * 0.9);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.72);
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(0, 0, vsSize * 0.62, 0, Math.PI * 1.35);
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(leftColor, 0.65);
  ctx.beginPath();
  ctx.arc(0, 0, vsSize * 0.62, Math.PI, Math.PI * 1.72);
  ctx.stroke();
  ctx.restore();

  // Solid diamond-rounded VS badge
  ctx.save();
  ctx.shadowColor = hexToRgba(palette.accent, 0.52);
  ctx.shadowBlur = 32;
  ctx.fillStyle = palette.accent;
  drawDiamond(ctx, 0, 0, vsSize * 0.52);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = light ? '#FFFFFF' : '#0B0F1A';
  ctx.lineWidth = 5;
  drawDiamond(ctx, 0, 0, vsSize * 0.52);
  ctx.stroke();

  const bFit = fitTextLayout(ctx, badgeText, vsSize * 0.72, isPortrait ? 40 : 44, 22, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${bFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(bFit.lines[0] || 'VS', 0, 2);
  ctx.restore();

  // Bottom intrigue bar
  const subIn = easeOutCubic(stageP(phase.enterRaw, 0.52, 0.44));
  const subY = bottomLimit - subH;
  ctx.save();
  ctx.globalAlpha = subIn * masterAlpha;
  ctx.translate(0, (1 - subIn) * 28 + exit * 20);
  ctx.fillStyle = hexToRgba(palette.card, light ? 0.92 : 0.85);
  drawRoundedRect(ctx, padX + (isPortrait ? 0 : 120), subY, usableW - (isPortrait ? 0 : 240), subH, 18);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.4);
  ctx.lineWidth = 1.8;
  ctx.stroke();

  const sLayout = fitTextLayout(
    ctx,
    subtitle,
    usableW - (isPortrait ? 64 : 310),
    isPortrait ? 30 : 29,
    18,
    2,
    600,
    FONT_BODY
  );
  ctx.font = `600 ${sLayout.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const slh = sLayout.fontSize * 1.24;
  sLayout.lines.forEach((ln, idx) => {
    ctx.fillText(
      ln,
      width / 2,
      subY + subH / 2 + (idx - (sLayout.lines.length - 1) / 2) * slh
    );
  });
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 23. Oyun Modu / Paket Tanıtım Vitrini
// ─────────────────────────────────────────────────────────────────────────────

function titleProGameMod(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const gameName = trUpper(getTitleFieldValue(scene, 'gameName'));
  const modVersion = trUpper(getTitleFieldValue(scene, 'modVersion'));
  const modTitle = getTitleFieldValue(scene, 'title');
  const feats = [
    trUpper(getTitleFieldValue(scene, 'modFeat1')),
    trUpper(getTitleFieldValue(scene, 'modFeat2')),
    trUpper(getTitleFieldValue(scene, 'modFeat3')),
  ];

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.5, height * 0.42, Math.max(width, height) * 0.52, palette.accent, light ? 0.12 : 0.24);
  if (!light) drawVignette(ctx, width, height, 0.42);
  drawAmbientParticles(ctx, width, height, palette.accent, globalTime, 22, light ? 0.2 : 0.34, 23);

  const padX = isPortrait ? 58 : 112;
  const topSafe = isPortrait ? 128 : 82;
  const usableH = height - safeBottom - topSafe;
  const containerW = Math.min(width - padX * 2, isPortrait ? 964 : 1540);
  const cx = width / 2;
  const containerX = cx - containerW / 2;

  const heroH = isPortrait ? Math.min(480, usableH * 0.36) : Math.min(390, usableH * 0.5);
  const badgeGap = isPortrait ? 20 : 26;
  const badgeRowH = isPortrait ? 294 : 112;
  const topBarH = 66;
  const totalBlockH = topBarH + 26 + heroH + 34 + badgeRowH;
  const startY = topSafe + (usableH - totalBlockH) * 0.46;

  ctx.save();
  ctx.globalAlpha = masterAlpha;
  ctx.translate(0, -exit * 24);

  // Top metadata bar: Game Name (left) + Version/Status Chip (right)
  const topIn = easeOutCubic(stageP(phase.enterRaw, 0, 0.42));
  ctx.save();
  ctx.globalAlpha *= topIn;
  ctx.translate(0, (1 - topIn) * -24);

  // Left angled accent tag for game name
  ctx.font = `800 ${isPortrait ? 25 : 24}px ${FONT_MONO}`;
  const gameTextW = Math.min(containerW * 0.58, ctx.measureText(gameName).width + 44);
  ctx.fillStyle = hexToRgba(palette.card, light ? 0.94 : 0.88);
  drawChamferRect(ctx, containerX, startY, gameTextW, topBarH, 14);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.65);
  ctx.lineWidth = 2;
  ctx.stroke();

  // Leading glowing vertical indicator
  ctx.fillStyle = palette.accent;
  ctx.fillRect(containerX + 12, startY + 14, 6, topBarH - 28);
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const gnFit = fitTextLayout(ctx, gameName, gameTextW - 50, isPortrait ? 24 : 23, 15, 1, 800, FONT_MONO);
  ctx.font = `800 ${gnFit.fontSize}px ${FONT_MONO}`;
  ctx.fillText(gnFit.lines[0] || '', containerX + 30, startY + topBarH / 2 + 1);

  // Right glowing version chip
  ctx.font = `800 ${isPortrait ? 22 : 21}px ${FONT_MONO}`;
  const verW = Math.min(containerW * 0.38, Math.max(190, ctx.measureText(modVersion).width + 58));
  const verX = containerX + containerW - verW;
  ctx.fillStyle = palette.accent;
  drawChamferRect(ctx, verX, startY, verW, topBarH, 14);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.beginPath();
  const vDot = 0.5 + 0.5 * Math.sin(globalTime * 6);
  ctx.globalAlpha *= 0.65 + 0.35 * vDot;
  ctx.arc(verX + 26, startY + topBarH / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = topIn * masterAlpha;
  const vFit = fitTextLayout(ctx, modVersion, verW - 52, isPortrait ? 22 : 20, 14, 1, 800, FONT_MONO);
  ctx.font = `800 ${vFit.fontSize}px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.fillText(vFit.lines[0] || '', verX + verW / 2 + 10, startY + topBarH / 2 + 1);
  ctx.restore();

  // Main Hero Showcase Card (chamfered HUD)
  const heroY = startY + topBarH + 26;
  const heroIn = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.5));
  ctx.save();
  ctx.translate(cx, heroY + heroH / 2);
  ctx.scale(lerp(0.92, 1, heroIn), lerp(0.88, 1, heroIn));
  ctx.translate(-cx, -(heroY + heroH / 2));
  ctx.globalAlpha *= heroIn;

  ctx.save();
  ctx.shadowColor = light ? 'rgba(15,23,42,0.16)' : hexToRgba(palette.accent, 0.28);
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 20;
  ctx.fillStyle = light
    ? hexToRgba(palette.card, 0.96)
    : hexToRgba(palette.card, 0.9);
  drawChamferRect(ctx, containerX, heroY, containerW, heroH, 34);
  ctx.fill();
  ctx.restore();

  // Diagonal shimmer & HUD micro bars inside card
  ctx.save();
  drawChamferRect(ctx, containerX, heroY, containerW, heroH, 34);
  ctx.clip();
  const hg = ctx.createLinearGradient(containerX, heroY, containerX + containerW, heroY + heroH);
  hg.addColorStop(0, hexToRgba(palette.accent, light ? 0.08 : 0.2));
  hg.addColorStop(0.5, hexToRgba(palette.accent, 0.02));
  hg.addColorStop(1, hexToRgba(palette.accent, light ? 0.1 : 0.16));
  ctx.fillStyle = hg;
  ctx.fillRect(containerX, heroY, containerW, heroH);

  // Traveling light sheen
  const sweepX = containerX - containerW * 0.4 + (((globalTime * 0.34) % 1) * containerW * 1.8);
  const sg = ctx.createLinearGradient(sweepX - 110, heroY, sweepX + 110, heroY + heroH);
  sg.addColorStop(0, hexToRgba('#FFFFFF', 0));
  sg.addColorStop(0.5, hexToRgba('#FFFFFF', light ? 0.24 : 0.14));
  sg.addColorStop(1, hexToRgba('#FFFFFF', 0));
  ctx.fillStyle = sg;
  ctx.fillRect(containerX, heroY, containerW, heroH);

  // Diagonal racing stripes bottom-right corner
  ctx.fillStyle = hexToRgba(palette.accent, light ? 0.16 : 0.25);
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    const ox = containerX + containerW - 40 - i * 32;
    ctx.moveTo(ox, heroY + heroH);
    ctx.lineTo(ox + 18, heroY + heroH);
    ctx.lineTo(ox + 72, heroY + heroH - 76);
    ctx.lineTo(ox + 54, heroY + heroH - 76);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Glowing chamfer border
  ctx.strokeStyle = hexToRgba(palette.accent, 0.72 + 0.2 * phase.pulse);
  ctx.lineWidth = 3;
  drawChamferRect(ctx, containerX, heroY, containerW, heroH, 34);
  ctx.stroke();

  // Title inside showcase card
  const titlePad = isPortrait ? 52 : 76;
  const titleFit = fitTextLayout(
    ctx,
    modTitle,
    containerW - titlePad * 2,
    isPortrait ? 84 : 96,
    isPortrait ? 44 : 46,
    3,
    900,
    FONT_DISPLAY
  );
  const tlh = titleFit.fontSize * 1.12;
  const tStartY = heroY + heroH / 2 - ((titleFit.lines.length - 1) * tlh) / 2;
  ctx.font = `900 ${titleFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  titleFit.lines.forEach((ln, idx) => {
    const lnP = stageP(phase.enterRaw, 0.22 + idx * 0.1, 0.45);
    drawMaskedTextLine(ctx, ln, cx, tStartY + idx * tlh, titleFit.fontSize, lnP, 'center', 'middle');
  });

  // Glowing center underline below hero title
  const ulW = Math.min(340, containerW * 0.36) * easeOutExpo(stageP(phase.enterRaw, 0.38, 0.45));
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, cx - ulW / 2, heroY + heroH - 36, ulW, 6, 3);
  ctx.fill();
  ctx.restore();

  // 3 Feature Badges below
  const badgeTopY = heroY + heroH + 34;
  const activeIdx = Math.floor(globalTime * 1.1) % 3;

  feats.forEach((feat, idx) => {
    const fP = easeOutBackSoft(stageP(phase.enterRaw, 0.38 + idx * 0.1, 0.42));
    const isLit = idx === activeIdx && phase.phaseName === 'hold';
    const bW = isPortrait ? containerW : (containerW - badgeGap * 2) / 3;
    const bH = isPortrait ? (badgeRowH - badgeGap * 2) / 3 : badgeRowH;
    const bX = isPortrait ? containerX : containerX + idx * (bW + badgeGap);
    const bY = isPortrait ? badgeTopY + idx * (bH + badgeGap) : badgeTopY;

    ctx.save();
    ctx.globalAlpha *= clamp(fP);
    ctx.translate(0, (1 - clamp(fP)) * 34 + (isLit ? -4 : 0));

    ctx.fillStyle = light
      ? hexToRgba(palette.card, isLit ? 0.98 : 0.92)
      : hexToRgba(palette.card, isLit ? 0.95 : 0.82);
    drawChamferRect(ctx, bX, bY, bW, bH, 16);
    ctx.fill();
    ctx.strokeStyle = isLit ? palette.accent : hexToRgba(palette.accent, 0.35);
    ctx.lineWidth = isLit ? 3 : 1.8;
    ctx.stroke();

    // Small geometric icon per badge (diamond / triangle / square)
    const iconCx = bX + 38;
    const iconCy = bY + bH / 2;
    ctx.fillStyle = palette.accent;
    if (idx === 0) {
      drawDiamond(ctx, iconCx, iconCy, 12);
      ctx.fill();
    } else if (idx === 1) {
      ctx.beginPath();
      ctx.moveTo(iconCx + 3, iconCy - 14);
      ctx.lineTo(iconCx - 9, iconCy + 2);
      ctx.lineTo(iconCx + 1, iconCy + 2);
      ctx.lineTo(iconCx - 3, iconCy + 14);
      ctx.lineTo(iconCx + 9, iconCy - 2);
      ctx.lineTo(iconCx - 1, iconCy - 2);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(iconCx, iconCy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = getContrastText(palette.accent);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(iconCx - 4, iconCy + 1);
      ctx.lineTo(iconCx - 1, iconCy + 4);
      ctx.lineTo(iconCx + 5, iconCy - 4);
      ctx.stroke();
    }

    const bfFit = fitTextLayout(ctx, feat, bW - 84, isPortrait ? 28 : 23, 15, 2, 800, FONT_MONO);
    ctx.font = `800 ${bfFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const bflh = bfFit.fontSize * 1.18;
    bfFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, bX + 66, bY + bH / 2 + (li - (bfFit.lines.length - 1) / 2) * bflh + 1);
    });
    ctx.restore();
  });

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 24. Dizi / Bölüm Açılış Jeneriği
// ─────────────────────────────────────────────────────────────────────────────

function titleProEpisodeIntro(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const seriesName = trUpper(getTitleFieldValue(scene, 'epSeries'));
  const epNumber = trUpper(getTitleFieldValue(scene, 'epNumber'));
  const epTitle = getTitleFieldValue(scene, 'title');
  const prevNote = getTitleFieldValue(scene, 'epPrevNote');
  const slogan = getTitleFieldValue(scene, 'subtitle');

  drawStudioBackground(sctx, 'radial');

  // Atmospheric cinematic center glow
  drawDepthPool(
    ctx,
    width / 2,
    height * 0.45,
    Math.max(width, height) * 0.46,
    palette.accent,
    light ? 0.1 : 0.2
  );
  if (!light) drawVignette(ctx, width, height, 0.56);
  drawAmbientParticles(ctx, width, height, light ? palette.text : '#F8FAFC', globalTime, 18, light ? 0.14 : 0.22, 24);

  // Subtle slow Ken Burns zoom during hold
  const slowZoom = 1 + phase.holdRaw * 0.045;
  ctx.save();
  ctx.translate(width / 2, height * 0.46);
  ctx.scale(slowZoom, slowZoom);
  ctx.translate(-width / 2, -height * 0.46);
  ctx.globalAlpha = masterAlpha;

  // Giant translucent watermark number
  const wmNum = epNumber.match(/\d+/)?.[0] || '07';
  const wmAlpha = (light ? 0.048 : 0.055) * easeOutCubic(stageP(phase.enterRaw, 0, 0.6));
  ctx.font = `900 ${isPortrait ? 430 : 520}px ${FONT_DISPLAY}`;
  ctx.fillStyle = hexToRgba(palette.text, wmAlpha);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(wmNum, width / 2, height * (isPortrait ? 0.43 : 0.48) + Math.sin(globalTime * 0.6) * 8);
  ctx.restore();

  // Letterbox cinema bars (top & subtle bottom frame line above safeBottom)
  const barIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.45));
  const topBarH = (isPortrait ? 64 : 58) * barIn * masterAlpha;
  ctx.fillStyle = light ? hexToRgba('#0F172A', 0.9) : '#05070C';
  ctx.fillRect(0, 0, width, topBarH);
  ctx.fillRect(0, height - topBarH * 0.55, width, topBarH * 0.55);

  // Safe inner bounds
  const padX = isPortrait ? 64 : 140;
  const contentW = width - padX * 2;
  const topSafe = isPortrait ? 136 : 92;
  const bottomLimit = height - safeBottom - 36;
  const midY = topSafe + (bottomLimit - topSafe) * 0.46;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Top "ÖNCEKİ BÖLÜMDE..." ribbon note
  const noteIn = easeOutCubic(stageP(phase.enterRaw, 0.06, 0.44));
  const noteLayout = fitTextLayout(
    ctx,
    prevNote,
    contentW - 40,
    isPortrait ? 27 : 25,
    17,
    2,
    500,
    FONT_BODY
  );
  const noteY = topSafe + (isPortrait ? 24 : 18);
  ctx.save();
  ctx.globalAlpha *= noteIn;
  ctx.translate(0, (1 - noteIn) * -18);
  ctx.font = `500 ${noteLayout.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.72 : 0.76);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  noteLayout.lines.forEach((ln, idx) => {
    ctx.fillText(ln, width / 2, noteY + idx * noteLayout.fontSize * 1.32);
  });
  ctx.restore();

  // Series Name + Episode Number line
  const serIn = easeOutExpo(stageP(phase.enterRaw, 0.16, 0.45));
  const serY = midY - (isPortrait ? 170 : 140);
  ctx.save();
  ctx.globalAlpha *= serIn;
  const serText = `${seriesName}   ◆   ${epNumber}`;
  const serFit = fitTextLayout(
    ctx,
    serText,
    contentW,
    isPortrait ? 30 : 28,
    16,
    2,
    800,
    FONT_MONO
  );
  ctx.font = `800 ${serFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  serFit.lines.forEach((ln, idx) => {
    ctx.fillText(ln, width / 2, serY + idx * serFit.fontSize * 1.28);
  });

  // Expanding thin horizontal rules flanking the episode title
  const ruleW = Math.min(contentW * 0.74, 860) * easeOutExpo(stageP(phase.enterRaw, 0.24, 0.46));
  const ruleGrad = ctx.createLinearGradient(width / 2 - ruleW / 2, 0, width / 2 + ruleW / 2, 0);
  ruleGrad.addColorStop(0, hexToRgba(palette.accent, 0));
  ruleGrad.addColorStop(0.5, hexToRgba(palette.accent, 0.85));
  ruleGrad.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.fillStyle = ruleGrad;
  ctx.fillRect(width / 2 - ruleW / 2, serY + serFit.lines.length * serFit.fontSize * 0.9 + 20, ruleW, 2.5);
  ctx.restore();

  // Monumental Episode Title with anamorphic flare streak
  const titleFit = fitTextLayout(
    ctx,
    epTitle,
    contentW,
    isPortrait ? 114 : 132,
    isPortrait ? 52 : 58,
    3,
    900,
    FONT_DISPLAY
  );
  const tlh = titleFit.fontSize * 1.08;
  const titleCenterY = midY + (isPortrait ? 6 : 8);
  const titleStartY = titleCenterY - ((titleFit.lines.length - 1) * tlh) / 2;

  // Anamorphic horizontal light flare sweep behind title
  const flarePos = ((globalTime * 0.28) % 1) * 1.4 - 0.2;
  const flareX = width * flarePos;
  const flareG = ctx.createRadialGradient(flareX, titleCenterY, 0, flareX, titleCenterY, isPortrait ? 300 : 460);
  flareG.addColorStop(0, hexToRgba(palette.accent, light ? 0.14 : 0.34));
  flareG.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.save();
  ctx.globalAlpha = easeOutCubic(stageP(phase.enterRaw, 0.26, 0.5)) * masterAlpha;
  ctx.fillStyle = flareG;
  ctx.fillRect(0, titleCenterY - 90, width, 180);
  ctx.restore();

  ctx.font = `900 ${titleFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  titleFit.lines.forEach((ln, idx) => {
    const lnP = stageP(phase.enterRaw, 0.26 + idx * 0.11, 0.48);
    drawMaskedTextLine(ctx, ln, width / 2, titleStartY + idx * tlh, titleFit.fontSize, lnP, 'center', 'middle');
  });

  // Bottom slogan
  const slogY = titleCenterY + (titleFit.lines.length * tlh) / 2 + (isPortrait ? 72 : 66);
  const slogIn = easeOutCubic(stageP(phase.enterRaw, 0.5, 0.46));
  const slogFit = fitTextLayout(
    ctx,
    slogan,
    contentW - 40,
    isPortrait ? 38 : 36,
    20,
    2,
    500,
    FONT_BODY
  );
  ctx.save();
  ctx.globalAlpha *= slogIn;
  ctx.translate(0, (1 - slogIn) * 20);
  ctx.font = `italic 500 ${slogFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.78 : 0.86);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  slogFit.lines.forEach((ln, idx) => {
    ctx.fillText(ln, width / 2, slogY + idx * slogFit.fontSize * 1.3);
  });
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 25. Acil Haber / Son Dakika Bandı
// ─────────────────────────────────────────────────────────────────────────────

function titleProBreakingNews(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const flashLabel = trUpper(getTitleFieldValue(scene, 'newsFlash') || 'SON DAKİKA');
  const timestamp = trUpper(getTitleFieldValue(scene, 'newsTimestamp'));
  const headline = getTitleFieldValue(scene, 'title');
  const subHeadline = getTitleFieldValue(scene, 'subtitle');
  const tickerText = trUpper(getTitleFieldValue(scene, 'newsTicker'));

  const newsRed = '#DC2626';
  const newsRedBright = '#EF4444';

  drawStudioBackground(sctx, 'grid');
  // Urgent pulsing red glow wash
  const alertPulse = 0.5 + 0.5 * Math.sin(globalTime * 4.8);
  drawDepthPool(
    ctx,
    width * 0.16,
    height * 0.25,
    Math.max(width, height) * 0.5,
    newsRedBright,
    (light ? 0.08 : 0.2) + 0.08 * alertPulse
  );
  if (!light) drawVignette(ctx, width, height, 0.44);

  // Rotating broadcast radar sweep arc in background
  ctx.save();
  ctx.globalAlpha = (light ? 0.09 : 0.14) * masterAlpha;
  ctx.translate(width * (isPortrait ? 0.85 : 0.82), height * 0.34);
  ctx.strokeStyle = newsRedBright;
  ctx.lineWidth = 2;
  const rBase = isPortrait ? 180 : 240;
  for (let i = 1; i <= 3; i++) {
    ctx.beginPath();
    ctx.arc(0, 0, rBase * (0.45 + i * 0.28), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.rotate(globalTime * 1.15);
  ctx.strokeStyle = newsRed;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, rBase * 1.01, 0, Math.PI * 0.45);
  ctx.stroke();
  ctx.restore();

  const padX = isPortrait ? 48 : 88;
  const topSafe = isPortrait ? 116 : 64;
  const usableW = width - padX * 2;
  const tickerH = isPortrait ? 68 : 62;
  const tickerY = height - safeBottom - tickerH - 18;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Top Header Rail: Red Flash Badge (left) & Timestamp Chip (right)
  const topIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.42));
  ctx.save();
  ctx.translate((1 - topIn) * -100, 0);
  ctx.font = `900 ${isPortrait ? 28 : 26}px ${FONT_DISPLAY}`;
  const flashW = Math.min(usableW * 0.6, Math.max(240, ctx.measureText(flashLabel).width + 82));
  const flashH = isPortrait ? 68 : 62;

  ctx.save();
  ctx.shadowColor = hexToRgba(newsRed, 0.55);
  ctx.shadowBlur = 24 + 10 * alertPulse;
  ctx.fillStyle = newsRed;
  ctx.beginPath();
  ctx.moveTo(padX, topSafe);
  ctx.lineTo(padX + flashW, topSafe);
  ctx.lineTo(padX + flashW - 18, topSafe + flashH);
  ctx.lineTo(padX, topSafe + flashH);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Pulsing live dot inside badge
  ctx.fillStyle = '#FFFFFF';
  ctx.globalAlpha = (0.45 + 0.55 * alertPulse) * masterAlpha;
  ctx.beginPath();
  ctx.arc(padX + 28, topSafe + flashH / 2, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = masterAlpha;

  const flFit = fitTextLayout(ctx, flashLabel, flashW - 68, isPortrait ? 27 : 25, 16, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${flFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(flFit.lines[0] || 'SON DAKİKA', padX + 48, topSafe + flashH / 2 + 1);
  ctx.restore();

  // Right Timestamp Chip
  if (timestamp) {
    const tsIn = easeOutCubic(stageP(phase.enterRaw, 0.1, 0.4));
    ctx.save();
    ctx.globalAlpha *= tsIn;
    ctx.font = `700 ${isPortrait ? 22 : 21}px ${FONT_MONO}`;
    const tsW = Math.min(usableW * 0.42, Math.max(170, ctx.measureText(timestamp).width + 40));
    const tsX = width - padX - tsW;
    ctx.fillStyle = light ? hexToRgba('#0F172A', 0.9) : hexToRgba('#090D16', 0.88);
    drawRoundedRect(ctx, tsX, topSafe + 4, tsW, flashH - 8, 12);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(newsRedBright, 0.65);
    ctx.lineWidth = 2;
    ctx.stroke();

    const tsFit = fitTextLayout(ctx, timestamp, tsW - 24, isPortrait ? 21 : 20, 14, 1, 700, FONT_MONO);
    ctx.font = `700 ${tsFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tsFit.lines[0] || '', tsX + tsW / 2, topSafe + flashH / 2 + 1);
    ctx.restore();
  }

  // Main Breaking News Headline Deck
  const deckAvailTop = topSafe + (isPortrait ? 130 : 120);
  const deckAvailBottom = tickerY - (isPortrait ? 38 : 30);
  const headFit = fitTextLayout(
    ctx,
    headline,
    usableW - 86,
    isPortrait ? 78 : 88,
    isPortrait ? 42 : 44,
    3,
    900,
    FONT_DISPLAY
  );
  const subFit = fitTextLayout(
    ctx,
    subHeadline,
    usableW - 86,
    isPortrait ? 35 : 33,
    isPortrait ? 22 : 20,
    3,
    600,
    FONT_BODY
  );
  const hlh = headFit.fontSize * 1.1;
  const slh = subFit.fontSize * 1.3;
  const deckH = Math.min(
    deckAvailBottom - deckAvailTop,
    headFit.lines.length * hlh + subFit.lines.length * slh + (isPortrait ? 116 : 108)
  );
  const deckY = deckAvailBottom - deckH - (isPortrait ? (deckAvailBottom - deckAvailTop - deckH) * 0.3 : 10);
  const deckIn = easeOutExpo(stageP(phase.enterRaw, 0.14, 0.5));

  ctx.save();
  ctx.globalAlpha *= deckIn;
  ctx.translate(0, (1 - deckIn) * 60 + exit * 48);

  // Dark/crisp broadcast card body
  ctx.save();
  ctx.shadowColor = light ? 'rgba(15,23,42,0.2)' : 'rgba(0,0,0,0.62)';
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = light ? hexToRgba('#FFFFFF', 0.96) : hexToRgba('#0B101B', 0.94);
  drawRoundedRect(ctx, padX, deckY, usableW, deckH, 16);
  ctx.fill();
  ctx.restore();

  // Sharp left red broadcast pillar
  ctx.fillStyle = newsRed;
  drawRoundedRect(ctx, padX, deckY, 16, deckH, 8);
  ctx.fill();

  // Shimmer sweep across headline card
  drawBorderGlint(ctx, padX, deckY, usableW, deckH, 16, globalTime * 0.25, '#FFFFFF', light ? 0.2 : 0.08);

  ctx.strokeStyle = hexToRgba(newsRedBright, 0.45);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, padX, deckY, usableW, deckH, 16);
  ctx.stroke();

  // Headline + sub-headline text
  let ty = deckY + 42;
  ctx.font = `900 ${headFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = light ? '#0F172A' : '#F8FAFC';
  headFit.lines.forEach((ln, idx) => {
    const lnP = stageP(phase.enterRaw, 0.24 + idx * 0.09, 0.42);
    drawMaskedTextLine(ctx, ln, padX + 46, ty + idx * hlh + headFit.fontSize * 0.46, headFit.fontSize, lnP, 'left', 'middle');
  });

  ty += headFit.lines.length * hlh + 22;
  const dividerW = (usableW - 92) * easeOutExpo(stageP(phase.enterRaw, 0.36, 0.4));
  ctx.fillStyle = hexToRgba(newsRedBright, 0.85);
  ctx.fillRect(padX + 46, ty, dividerW, 4);

  ty += 22;
  const sIn = easeOutCubic(stageP(phase.enterRaw, 0.42, 0.42));
  ctx.save();
  ctx.globalAlpha *= sIn;
  ctx.font = `600 ${subFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = light ? '#334155' : '#CBD5E1';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  subFit.lines.forEach((ln, idx) => {
    ctx.fillText(ln, padX + 46, ty + idx * slh + (1 - sIn) * 14);
  });
  ctx.restore();

  ctx.restore();

  // Continuous bottom scrolling ticker tape (safely above waveform!)
  const tickIn = easeOutExpo(stageP(phase.enterRaw, 0.26, 0.45));
  ctx.save();
  ctx.globalAlpha *= tickIn;
  ctx.translate(0, (1 - tickIn) * 32 + exit * 28);
  ctx.fillStyle = newsRed;
  ctx.fillRect(0, tickerY, width, tickerH);

  // Subtle top highlight stripe
  ctx.fillStyle = '#FFFFFF';
  ctx.globalAlpha = 0.25 * tickIn * masterAlpha;
  ctx.fillRect(0, tickerY, width, 2);
  ctx.globalAlpha = tickIn * masterAlpha;

  // Scrolling text segment
  const unit = `${tickerText || 'CANLI YAYIN'}     ◆     `;
  ctx.font = `800 ${isPortrait ? 28 : 26}px ${FONT_MONO}`;
  const unitW = Math.max(240, ctx.measureText(unit).width);
  const speed = isPortrait ? 135 : 155;
  const offset = (globalTime * speed) % unitW;

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let drawX = -offset;
  while (drawX < width + unitW) {
    ctx.fillText(unit, drawX, tickerY + tickerH / 2 + 1);
    drawX += unitW;
  }
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 26. Üçlü Vurgu / Vaat Açılışı ("Bu Videoda")
// ─────────────────────────────────────────────────────────────────────────────

function titleProTriplePromise(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const titleText = getTitleFieldValue(scene, 'title');
  const items = [
    { label: trUpper(getTitleFieldValue(scene, 'promLabel1')), text: getTitleFieldValue(scene, 'promText1'), num: '01' },
    { label: trUpper(getTitleFieldValue(scene, 'promLabel2')), text: getTitleFieldValue(scene, 'promText2'), num: '02' },
    { label: trUpper(getTitleFieldValue(scene, 'promLabel3')), text: getTitleFieldValue(scene, 'promText3'), num: '03' },
  ];

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.5, height * 0.28, Math.max(width, height) * 0.5, palette.accent, light ? 0.1 : 0.2);
  if (!light) drawVignette(ctx, width, height, 0.36);

  const padX = isPortrait ? 56 : 96;
  const topSafe = isPortrait ? 124 : 76;
  const usableW = width - padX * 2;
  const bottomLimit = height - safeBottom - 36;
  const usableH = bottomLimit - topSafe;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Header title
  const hIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.44));
  const titleFit = fitTextLayout(
    ctx,
    titleText,
    usableW - 40,
    isPortrait ? 78 : 82,
    isPortrait ? 40 : 44,
    2,
    900,
    FONT_DISPLAY
  );
  const tlh = titleFit.fontSize * 1.1;
  const headerH = titleFit.lines.length * tlh + 44;
  const cardsGap = isPortrait ? 26 : 30;
  const cardsAreaH = isPortrait ? Math.min(760, usableH - headerH - 54) : Math.min(410, usableH - headerH - 64);
  const startY = topSafe + (usableH - (headerH + 46 + cardsAreaH)) * 0.44;

  ctx.save();
  ctx.globalAlpha *= hIn;
  ctx.translate(0, (1 - hIn) * -28 - exit * 20);
  ctx.font = `900 ${titleFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  titleFit.lines.forEach((ln, idx) => {
    ctx.fillText(ln, width / 2, startY + (idx + 0.5) * tlh);
  });
  const barW = Math.min(200, usableW * 0.24) * hIn;
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, width / 2 - barW / 2, startY + headerH - 22, barW, 6, 3);
  ctx.fill();
  ctx.restore();

  // Smooth sequential spotlight cycling across 0 -> 1 -> 2 during hold
  const spotlightStep = (globalTime * 0.85) % 3;
  const activeCardIdx = Math.floor(spotlightStep);
  const cardsY = startY + headerH + 46;

  // Background connecting rail (16:9 horizontal / 9:16 vertical)
  const railP = easeOutExpo(stageP(phase.enterRaw, 0.2, 0.5));
  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.35);
  ctx.lineWidth = 4;
  ctx.setLineDash([10, 10]);
  ctx.beginPath();
  if (isPortrait) {
    ctx.moveTo(padX + 46, cardsY + 20);
    ctx.lineTo(padX + 46, cardsY + cardsAreaH * railP - 20);
  } else {
    ctx.moveTo(padX + 60, cardsY + cardsAreaH / 2);
    ctx.lineTo(padX + 60 + (usableW - 120) * railP, cardsY + cardsAreaH / 2);
  }
  ctx.stroke();
  ctx.restore();

  items.forEach((item, idx) => {
    const cP = easeOutBackSoft(stageP(phase.enterRaw, 0.2 + idx * 0.14, 0.44));
    const isSpot = idx === activeCardIdx && phase.phaseName === 'hold';
    const cardW = isPortrait ? usableW : (usableW - cardsGap * 2) / 3;
    const cardH = isPortrait ? (cardsAreaH - cardsGap * 2) / 3 : cardsAreaH;
    const cx = isPortrait ? padX : padX + idx * (cardW + cardsGap);
    const cy = isPortrait ? cardsY + idx * (cardH + cardsGap) : cardsY;
    const liftY = isSpot ? (isPortrait ? 0 : -12) : 0;
    const liftX = isSpot && isPortrait ? 8 : 0;

    ctx.save();
    ctx.globalAlpha *= clamp(cP);
    ctx.translate(liftX, (1 - clamp(cP)) * 48 + liftY + exit * 28);

    // Card surface
    ctx.save();
    ctx.shadowColor = isSpot
      ? hexToRgba(palette.accent, light ? 0.28 : 0.36)
      : light
        ? 'rgba(15,23,42,0.1)'
        : 'rgba(0,0,0,0.44)';
    ctx.shadowBlur = isSpot ? 40 : 24;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = light
      ? hexToRgba(palette.card, isSpot ? 0.99 : 0.92)
      : hexToRgba(palette.card, isSpot ? 0.96 : 0.86);
    drawRoundedRect(ctx, cx, cy, cardW, cardH, 24);
    ctx.fill();
    ctx.restore();

    // Accent top highlight strip
    ctx.save();
    drawRoundedRect(ctx, cx, cy, cardW, cardH, 24);
    ctx.clip();
    ctx.fillStyle = isSpot ? palette.accent : hexToRgba(palette.accent, 0.35);
    ctx.fillRect(cx, cy, cardW, isPortrait ? cardH : 8);
    if (isPortrait) {
      ctx.fillStyle = isSpot ? palette.accent : hexToRgba(palette.accent, 0.55);
      ctx.fillRect(cx, cy, 10, cardH);
    }

    // Translucent giant index watermark
    ctx.font = `900 ${isPortrait ? 136 : 168}px ${FONT_DISPLAY}`;
    ctx.fillStyle = hexToRgba(palette.accent, isSpot ? (light ? 0.12 : 0.16) : 0.06);
    ctx.textAlign = 'right';
    ctx.textBaseline = isPortrait ? 'middle' : 'bottom';
    ctx.fillText(item.num, cx + cardW - 22, isPortrait ? cy + cardH / 2 + 8 : cy + cardH + 22);
    ctx.restore();

    // Outer border
    ctx.strokeStyle = isSpot ? palette.accent : hexToRgba(palette.text, light ? 0.12 : 0.14);
    ctx.lineWidth = isSpot ? 3 : 1.8;
    drawRoundedRect(ctx, cx, cy, cardW, cardH, 24);
    ctx.stroke();

    // Card text
    const tx = cx + (isPortrait ? 44 : 38);
    const maxTW = cardW - (isPortrait ? 130 : 76);
    const labFit = fitTextLayout(ctx, item.label, maxTW, isPortrait ? 24 : 22, 15, 1, 800, FONT_MONO);
    const bodyFit = fitTextLayout(
      ctx,
      item.text,
      maxTW,
      isPortrait ? 40 : 38,
      isPortrait ? 24 : 22,
      3,
      800,
      FONT_DISPLAY
    );
    const totalInnerH = labFit.fontSize * 1.4 + 22 + bodyFit.lines.length * bodyFit.fontSize * 1.18;
    let ty = cy + (isPortrait ? (cardH - totalInnerH) / 2 : 54);

    ctx.font = `800 ${labFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(labFit.lines[0] || '', tx, ty);

    ty += labFit.fontSize + 20;
    ctx.font = `800 ${bodyFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    bodyFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, tx, ty + li * bodyFit.fontSize * 1.18);
    });

    ctx.restore();
  });

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 27. Skor / İddia / Meydan Okuma Kartı
// ─────────────────────────────────────────────────────────────────────────────

function titleProChallenge(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const titleText = trUpper(getTitleFieldValue(scene, 'title'));
  const leftLabel = trUpper(getTitleFieldValue(scene, 'chalLeftLabel'));
  const leftValue = trUpper(getTitleFieldValue(scene, 'chalLeftValue'));
  const rightLabel = trUpper(getTitleFieldValue(scene, 'chalRightLabel'));
  const rightValue = trUpper(getTitleFieldValue(scene, 'chalRightValue'));
  const slogan = getTitleFieldValue(scene, 'chalSlogan');
  const warningNote = getTitleFieldValue(scene, 'subtitle');

  const warnColor = '#F59E0B';

  drawStudioBackground(sctx, 'radial');
  drawDepthPool(ctx, width * 0.5, height * 0.44, Math.max(width, height) * 0.48, palette.accent, light ? 0.12 : 0.24);
  if (!light) drawVignette(ctx, width, height, 0.44);
  drawAmbientParticles(ctx, width, height, warnColor, globalTime, 16, light ? 0.16 : 0.28, 27);

  const padX = isPortrait ? 56 : 108;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 120 : 72;
  const bottomLimit = height - safeBottom - 30;
  const usableH = bottomLimit - topSafe;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Top challenge banner
  const banIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.44));
  const titleFit = fitTextLayout(
    ctx,
    titleText,
    usableW - 84,
    isPortrait ? 56 : 64,
    isPortrait ? 30 : 34,
    2,
    900,
    FONT_DISPLAY
  );
  const banH = titleFit.lines.length * titleFit.fontSize * 1.15 + 48;
  const statGap = isPortrait ? 24 : 44;
  const statAreaH = isPortrait ? 396 : 290;
  const sloganH = isPortrait ? 106 : 92;
  const noteH = 54;
  const totalH = banH + 34 + statAreaH + 34 + sloganH + 22 + noteH;
  const startY = topSafe + (usableH - totalH) * 0.44;

  ctx.save();
  ctx.globalAlpha *= banIn;
  ctx.translate(0, (1 - banIn) * -34 - exit * 20);
  ctx.fillStyle = palette.accent;
  drawChamferRect(ctx, padX, startY, usableW, banH, 20);
  ctx.fill();
  ctx.font = `900 ${titleFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  titleFit.lines.forEach((ln, idx) => {
    ctx.fillText(
      ln,
      width / 2,
      startY + banH / 2 + (idx - (titleFit.lines.length - 1) / 2) * titleFit.fontSize * 1.15 + 1
    );
  });
  // Flanking chevrons on wide screens
  if (!isPortrait) {
    ctx.strokeStyle = hexToRgba(getContrastText(palette.accent), 0.55);
    ctx.lineWidth = 4;
    [padX + 36, padX + usableW - 36].forEach((cx, side) => {
      const dir = side === 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(cx - dir * 10, startY + banH / 2 - 14);
      ctx.lineTo(cx + dir * 6, startY + banH / 2);
      ctx.lineTo(cx - dir * 10, startY + banH / 2 + 14);
      ctx.stroke();
    });
  }
  ctx.restore();

  // Twin Stat Pedestals
  const statY = startY + banH + 34;
  const drawPedestal = (
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    val: string,
    tint: string,
    pVal: number,
    slideDir: number
  ) => {
    ctx.save();
    ctx.globalAlpha *= pVal;
    ctx.translate((1 - pVal) * slideDir * 90 + exit * slideDir * 56, 0);

    ctx.save();
    ctx.shadowColor = hexToRgba(tint, light ? 0.18 : 0.3);
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = light ? hexToRgba(palette.card, 0.96) : hexToRgba(palette.card, 0.9);
    drawRoundedRect(ctx, x, y, w, h, 24);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = hexToRgba(tint, 0.72 + 0.2 * phase.pulse);
    ctx.lineWidth = 3;
    drawRoundedRect(ctx, x, y, w, h, 24);
    ctx.stroke();

    // Accent strip bottom
    ctx.fillStyle = tint;
    drawRoundedRect(ctx, x + 28, y + h - 10, w - 56, 5, 3);
    ctx.fill();

    const labFit = fitTextLayout(ctx, label, w - 48, isPortrait ? 24 : 24, 15, 1, 800, FONT_MONO);
    const valFit = fitTextLayout(ctx, val, w - 48, isPortrait ? 72 : 84, isPortrait ? 38 : 42, 2, 900, FONT_DISPLAY);

    const midY = y + h / 2 - 4;
    ctx.font = `800 ${labFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = tint;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labFit.lines[0] || '', x + w / 2, midY - valFit.fontSize * 0.56);

    ctx.font = `900 ${valFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    const vlh = valFit.fontSize * 1.05;
    valFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, x + w / 2, midY + 24 + (li - (valFit.lines.length - 1) / 2) * vlh);
    });
    ctx.restore();
  };

  const pL = easeOutExpo(stageP(phase.enterRaw, 0.16, 0.45));
  const pR = easeOutExpo(stageP(phase.enterRaw, 0.24, 0.45));

  if (isPortrait) {
    const pH = (statAreaH - statGap) / 2;
    drawPedestal(padX, statY, usableW, pH, leftLabel, leftValue, palette.accent, pL, -1);
    drawPedestal(padX, statY + pH + statGap, usableW, pH, rightLabel, rightValue, warnColor, pR, 1);
  } else {
    const pW = (usableW - statGap) / 2;
    drawPedestal(padX, statY, pW, statAreaH, leftLabel, leftValue, palette.accent, pL, -1);
    drawPedestal(padX + pW + statGap, statY, pW, statAreaH, rightLabel, rightValue, warnColor, pR, 1);

    // Rotating subtle reticle right in center gap
    ctx.save();
    ctx.translate(width / 2, statY + statAreaH / 2);
    ctx.rotate(globalTime * 0.75);
    ctx.globalAlpha = 0.65 * easeOutCubic(stageP(phase.enterRaw, 0.3, 0.4));
    ctx.strokeStyle = hexToRgba(palette.text, 0.55);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 1.5);
    ctx.stroke();
    ctx.fillStyle = warnColor;
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Center Highlight Slogan Strip
  const slY = statY + statAreaH + 34;
  const slIn = easeOutExpo(stageP(phase.enterRaw, 0.42, 0.44));
  ctx.save();
  ctx.globalAlpha *= slIn;
  ctx.translate(width / 2, slY + sloganH / 2);
  ctx.scale(lerp(0.84, 1, slIn), 1);
  ctx.translate(-width / 2, -(slY + sloganH / 2));

  ctx.fillStyle = light ? hexToRgba('#0F172A', 0.94) : hexToRgba('#0D1322', 0.94);
  drawRoundedRect(ctx, padX, slY, usableW, sloganH, 18);
  ctx.fill();
  drawBorderGlint(ctx, padX, slY, usableW, sloganH, 18, globalTime * 0.32, warnColor, 0.22);
  ctx.strokeStyle = hexToRgba(warnColor, 0.68);
  ctx.lineWidth = 2.5;
  drawRoundedRect(ctx, padX, slY, usableW, sloganH, 18);
  ctx.stroke();

  const slFit = fitTextLayout(ctx, slogan, usableW - 56, isPortrait ? 36 : 36, 20, 2, 800, FONT_DISPLAY);
  ctx.font = `800 ${slFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const slLH = slFit.fontSize * 1.2;
  slFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, slY + sloganH / 2 + (li - (slFit.lines.length - 1) / 2) * slLH);
  });
  ctx.restore();

  // Small warning note at bottom
  const wnY = slY + sloganH + 22;
  const wnIn = easeOutCubic(stageP(phase.enterRaw, 0.56, 0.4));
  ctx.save();
  ctx.globalAlpha *= wnIn;
  const wnFit = fitTextLayout(
    ctx,
    `⚠  ${warningNote}`,
    usableW - 20,
    isPortrait ? 24 : 22,
    15,
    2,
    600,
    FONT_MONO
  );
  ctx.font = `600 ${wnFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.72 : 0.74);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  wnFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, wnY + li * wnFit.fontSize * 1.3);
  });
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 28. Soru – Şık Kancası (Shorts Açılışı)
// ─────────────────────────────────────────────────────────────────────────────

function titleProQuizHook(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const question = getTitleFieldValue(scene, 'title');
  const optA = getTitleFieldValue(scene, 'quizOptA');
  const optB = getTitleFieldValue(scene, 'quizOptB');
  const callout = trUpper(getTitleFieldValue(scene, 'subtitle'));

  const colorA = palette.accent;
  const colorB = light ? '#0EA5E9' : '#38BDF8';

  drawStudioBackground(sctx, 'radial');
  drawDepthPool(ctx, width * 0.3, height * 0.36, Math.max(width, height) * 0.45, colorA, light ? 0.1 : 0.22);
  drawDepthPool(ctx, width * 0.75, height * 0.65, Math.max(width, height) * 0.4, colorB, light ? 0.08 : 0.18);
  if (!light) drawVignette(ctx, width, height, 0.36);

  // Floating subtle giant question marks
  ctx.save();
  ctx.globalAlpha = (light ? 0.055 : 0.075) * masterAlpha;
  ctx.font = `900 ${isPortrait ? 320 : 340}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.save();
  ctx.translate(width * 0.14, height * 0.26 + Math.sin(globalTime * 1.4) * 14);
  ctx.rotate(-0.18);
  ctx.fillText('?', 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(width * 0.87, height * 0.68 + Math.cos(globalTime * 1.2) * 14);
  ctx.rotate(0.16);
  ctx.fillText('?', 0, 0);
  ctx.restore();
  ctx.restore();

  const padX = isPortrait ? 60 : 120;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 132 : 84;
  const bottomLimit = height - safeBottom - 36;
  const usableH = bottomLimit - topSafe;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Big Question Card
  const qFit = fitTextLayout(
    ctx,
    question,
    usableW - 88,
    isPortrait ? 78 : 80,
    isPortrait ? 40 : 42,
    3,
    900,
    FONT_DISPLAY
  );
  const qH = Math.max(isPortrait ? 230 : 200, qFit.lines.length * qFit.fontSize * 1.15 + 84);
  const optGap = isPortrait ? 28 : 34;
  const optH = isPortrait ? 176 : 210;
  const optsBlockH = isPortrait ? optH * 2 + optGap : optH;
  const ctaH = isPortrait ? 86 : 76;
  const totalH = qH + 46 + optsBlockH + 44 + ctaH;
  const startY = topSafe + (usableH - totalH) * 0.44;

  const qIn = easeOutBackSoft(stageP(phase.enterRaw, 0, 0.44));
  ctx.save();
  ctx.translate(width / 2, startY + qH / 2);
  ctx.scale(lerp(0.88, 1, qIn), lerp(0.88, 1, qIn));
  ctx.translate(-width / 2, -(startY + qH / 2));
  ctx.globalAlpha *= clamp(qIn);

  ctx.save();
  ctx.shadowColor = light ? 'rgba(15,23,42,0.14)' : 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = light ? hexToRgba('#FFFFFF', 0.96) : hexToRgba(palette.card, 0.92);
  drawRoundedRect(ctx, padX, startY, usableW, qH, 30);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = hexToRgba(palette.accent, 0.6);
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, padX, startY, usableW, qH, 30);
  ctx.stroke();

  ctx.font = `900 ${qFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const qlh = qFit.fontSize * 1.14;
  qFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, startY + qH / 2 + (li - (qFit.lines.length - 1) / 2) * qlh);
  });
  ctx.restore();

  // Alternating alive pulse between option A & B during hold
  const pulseChoice = Math.floor(globalTime * 1.15) % 2;

  const drawOptionTile = (
    x: number,
    y: number,
    w: number,
    h: number,
    letter: string,
    text: string,
    tint: string,
    isLit: boolean,
    pVal: number,
    slideDir: number
  ) => {
    ctx.save();
    ctx.globalAlpha *= clamp(pVal);
    ctx.translate((1 - clamp(pVal)) * slideDir * 95 + exit * slideDir * 50, isLit ? -5 : 0);

    ctx.save();
    ctx.shadowColor = isLit ? hexToRgba(tint, 0.42) : light ? 'rgba(15,23,42,0.1)' : 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = isLit ? 38 : 22;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = light ? hexToRgba('#FFFFFF', 0.96) : hexToRgba(palette.card, 0.9);
    drawRoundedRect(ctx, x, y, w, h, 26);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = isLit ? tint : hexToRgba(tint, 0.4);
    ctx.lineWidth = isLit ? 4 : 2.2;
    drawRoundedRect(ctx, x, y, w, h, 26);
    ctx.stroke();

    // Letter Badge block on left
    const badgeSize = isPortrait ? 104 : 112;
    const bx = x + 28;
    const by = y + (h - badgeSize) / 2;
    ctx.fillStyle = tint;
    drawRoundedRect(ctx, bx, by, badgeSize, badgeSize, 20);
    ctx.fill();

    ctx.font = `900 ${isPortrait ? 56 : 60}px ${FONT_DISPLAY}`;
    ctx.fillStyle = getContrastText(tint);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(letter, bx + badgeSize / 2, by + badgeSize / 2 + 2);

    // Option text
    const tx = bx + badgeSize + 30;
    const maxTW = w - badgeSize - 84;
    const tFit = fitTextLayout(ctx, text, maxTW, isPortrait ? 40 : 40, isPortrait ? 24 : 22, 3, 800, FONT_DISPLAY);
    ctx.font = `800 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tlh = tFit.fontSize * 1.18;
    tFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, tx, y + h / 2 + (li - (tFit.lines.length - 1) / 2) * tlh);
    });

    ctx.restore();
  };

  const optY = startY + qH + 46;
  const pA = easeOutBackSoft(stageP(phase.enterRaw, 0.2, 0.42));
  const pB = easeOutBackSoft(stageP(phase.enterRaw, 0.3, 0.42));

  if (isPortrait) {
    drawOptionTile(padX, optY, usableW, optH, 'A', optA, colorA, pulseChoice === 0 && phase.phaseName === 'hold', pA, -1);
    drawOptionTile(padX, optY + optH + optGap, usableW, optH, 'B', optB, colorB, pulseChoice === 1 && phase.phaseName === 'hold', pB, 1);
  } else {
    const oW = (usableW - optGap) / 2;
    drawOptionTile(padX, optY, oW, optH, 'A', optA, colorA, pulseChoice === 0 && phase.phaseName === 'hold', pA, -1);
    drawOptionTile(padX + oW + optGap, optY, oW, optH, 'B', optB, colorB, pulseChoice === 1 && phase.phaseName === 'hold', pB, 1);
  }

  // Bottom comment callout bar with subtle vertical bob
  const ctaY = optY + optsBlockH + 44;
  const ctaIn = easeOutCubic(stageP(phase.enterRaw, 0.48, 0.42));
  const bob = Math.sin(globalTime * 4.5) * 6;
  ctx.save();
  ctx.globalAlpha *= ctaIn;
  ctx.translate(0, (1 - ctaIn) * 26 + bob);

  ctx.fillStyle = hexToRgba(palette.accent, light ? 0.14 : 0.22);
  const ctaW = Math.min(usableW, isPortrait ? 780 : 720);
  const ctaX = (width - ctaW) / 2;
  drawRoundedRect(ctx, ctaX, ctaY, ctaW, ctaH, 18);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.72);
  ctx.lineWidth = 2.4;
  ctx.stroke();

  const cFit = fitTextLayout(ctx, callout, ctaW - 44, isPortrait ? 30 : 28, 17, 1, 800, FONT_MONO);
  ctx.font = `800 ${cFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cFit.lines[0] || '', width / 2, ctaY + ctaH / 2 + 1);
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 29. Alıntı / Çarpıcı Söz Açılışı
// ─────────────────────────────────────────────────────────────────────────────

function titleProQuoteOpen(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const contextTag = trUpper(getTitleFieldValue(scene, 'kicker'));
  const line1 = getTitleFieldValue(scene, 'title');
  const line2 = getTitleFieldValue(scene, 'quoteLine2');
  const author = trUpper(getTitleFieldValue(scene, 'quoteAuthor'));

  drawStudioBackground(sctx, 'minimal');
  drawDepthPool(ctx, width * 0.5, height * 0.44, Math.max(width, height) * 0.48, palette.accent, light ? 0.09 : 0.19);
  if (!light) drawVignette(ctx, width, height, 0.46);
  drawAmbientParticles(ctx, width, height, palette.accent, globalTime, 12, light ? 0.16 : 0.24, 29);

  const padX = isPortrait ? 70 : 168;
  const contentW = width - padX * 2;
  const topSafe = isPortrait ? 148 : 96;
  const bottomLimit = height - safeBottom - 40;
  const centerY = topSafe + (bottomLimit - topSafe) * 0.46;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Oversized sculptural quotation marks drifting subtly
  const qMarkIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.5));
  ctx.save();
  ctx.globalAlpha = (light ? 0.11 : 0.14) * qMarkIn * masterAlpha;
  ctx.font = `900 ${isPortrait ? 310 : 380}px Georgia, serif`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('“', padX - (isPortrait ? 20 : 62), centerY - (isPortrait ? 380 : 300) + Math.sin(globalTime * 0.9) * 8);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText('”', width - padX + (isPortrait ? 20 : 62), centerY + (isPortrait ? 340 : 280) - Math.sin(globalTime * 0.9) * 8);
  ctx.restore();

  // Compute quote line layouts first for crisp vertical centering
  const l1Fit = fitTextLayout(
    ctx,
    line1,
    contentW - 24,
    isPortrait ? 78 : 88,
    isPortrait ? 40 : 44,
    3,
    700,
    FONT_DISPLAY
  );
  const l2Fit = fitTextLayout(
    ctx,
    line2,
    contentW - 24,
    isPortrait ? 84 : 94,
    isPortrait ? 42 : 46,
    3,
    900,
    FONT_DISPLAY
  );

  const l1LH = l1Fit.fontSize * 1.15;
  const l2LH = l2Fit.fontSize * 1.16;
  const blockH = 74 + l1Fit.lines.length * l1LH + 20 + l2Fit.lines.length * l2LH + 82;
  let curY = centerY - blockH / 2;

  // Context label with horizontal hairline rules
  const ctxIn = easeOutCubic(stageP(phase.enterRaw, 0.08, 0.44));
  ctx.save();
  ctx.globalAlpha *= ctxIn;
  ctx.font = `800 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
  const tagTextW = ctx.measureText(contextTag).width;
  const ruleLen = Math.min(90, (contentW - tagTextW - 50) * 0.45) * ctxIn;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(contextTag, width / 2, curY);
  if (ruleLen > 8) {
    ctx.fillStyle = hexToRgba(palette.accent, 0.6);
    ctx.fillRect(width / 2 - tagTextW / 2 - 22 - ruleLen, curY - 1, ruleLen, 2.5);
    ctx.fillRect(width / 2 + tagTextW / 2 + 22, curY - 1, ruleLen, 2.5);
  }
  ctx.restore();

  curY += 76;

  // Line 1
  ctx.font = `700 ${l1Fit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.88 : 0.9);
  l1Fit.lines.forEach((ln, idx) => {
    const p1 = stageP(phase.enterRaw, 0.18 + idx * 0.09, 0.44);
    drawMaskedTextLine(ctx, ln, width / 2, curY + idx * l1LH + l1Fit.fontSize * 0.45, l1Fit.fontSize, p1, 'center', 'middle');
  });

  curY += l1Fit.lines.length * l1LH + 18;

  // Line 2 with animated marker highlight underline sweeping underneath
  const brushP = easeOutExpo(stageP(phase.enterRaw, 0.36, 0.46));
  ctx.font = `900 ${l2Fit.fontSize}px ${FONT_DISPLAY}`;
  l2Fit.lines.forEach((ln, idx) => {
    const ly = curY + idx * l2LH + l2Fit.fontSize * 0.46;
    const lw = Math.min(contentW, ctx.measureText(ln).width + 26);

    // Sweeping highlight band behind lower half of text
    ctx.save();
    const bandH = l2Fit.fontSize * 0.34;
    ctx.fillStyle = hexToRgba(palette.accent, light ? 0.28 : 0.36);
    drawRoundedRect(ctx, width / 2 - lw / 2, ly + l2Fit.fontSize * 0.14, lw * brushP, bandH, 6);
    ctx.fill();
    // Moving subtle sheen across highlight during hold
    drawBorderGlint(
      ctx,
      width / 2 - lw / 2,
      ly + l2Fit.fontSize * 0.14,
      lw * brushP,
      bandH,
      6,
      globalTime * 0.35 + idx * 0.2,
      '#FFFFFF',
      light ? 0.35 : 0.22
    );
    ctx.restore();

    const p2 = stageP(phase.enterRaw, 0.32 + idx * 0.09, 0.44);
    ctx.fillStyle = palette.accent;
    drawMaskedTextLine(ctx, ln, width / 2, ly, l2Fit.fontSize, p2, 'center', 'middle');
  });

  curY += l2Fit.lines.length * l2LH + 66;

  // Author / source attribution
  const authIn = easeOutCubic(stageP(phase.enterRaw, 0.56, 0.42));
  ctx.save();
  ctx.globalAlpha *= authIn;
  ctx.translate(0, (1 - authIn) * 18);
  const authFit = fitTextLayout(ctx, author, contentW - 40, isPortrait ? 30 : 28, 17, 1, 800, FONT_MONO);
  ctx.font = `800 ${authFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(authFit.lines[0] || '', width / 2, curY);
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 30. Zaman Çizelgesi Köprüsü (Geçmişten Bugüne)
// ─────────────────────────────────────────────────────────────────────────────

function titleProTimelineBridge(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const titleText = getTitleFieldValue(scene, 'title');
  const leftYear = trUpper(getTitleFieldValue(scene, 'tlLeftYear'));
  const leftLabel = trUpper(getTitleFieldValue(scene, 'tlLeftLabel'));
  const bridgeText = trUpper(getTitleFieldValue(scene, 'tlBridgeText'));
  const rightYear = trUpper(getTitleFieldValue(scene, 'tlRightYear'));
  const rightLabel = trUpper(getTitleFieldValue(scene, 'tlRightLabel'));
  const summary = getTitleFieldValue(scene, 'subtitle');

  const pastTint = light ? '#64748B' : '#94A3B8';
  const presentTint = palette.accent;

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(
    ctx,
    width * (isPortrait ? 0.5 : 0.78),
    height * (isPortrait ? 0.62 : 0.48),
    Math.max(width, height) * 0.45,
    presentTint,
    light ? 0.12 : 0.24
  );
  if (!light) drawVignette(ctx, width, height, 0.38);

  const padX = isPortrait ? 60 : 96;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 120 : 76;
  const bottomLimit = height - safeBottom - 36;
  const usableH = bottomLimit - topSafe;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Headline
  const hIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.44));
  const titleFit = fitTextLayout(
    ctx,
    titleText,
    usableW - 40,
    isPortrait ? 72 : 78,
    isPortrait ? 38 : 42,
    2,
    900,
    FONT_DISPLAY
  );
  const headH = titleFit.lines.length * titleFit.fontSize * 1.12 + 34;

  const bridgeBlockH = isPortrait ? 690 : 340;
  const sumFit = fitTextLayout(
    ctx,
    summary,
    usableW - 60,
    isPortrait ? 34 : 32,
    isPortrait ? 20 : 19,
    3,
    500,
    FONT_BODY
  );
  const sumH = sumFit.lines.length * sumFit.fontSize * 1.32 + 24;
  const totalH = headH + 40 + bridgeBlockH + 42 + sumH;
  const startY = topSafe + (usableH - totalH) * 0.44;

  ctx.save();
  ctx.globalAlpha *= hIn;
  ctx.translate(0, (1 - hIn) * -28 - exit * 20);
  ctx.font = `900 ${titleFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  titleFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, startY + (li + 0.5) * titleFit.fontSize * 1.12);
  });
  ctx.restore();

  const drawEraNode = (
    x: number,
    y: number,
    w: number,
    h: number,
    year: string,
    label: string,
    tint: string,
    isPresent: boolean,
    pVal: number
  ) => {
    ctx.save();
    ctx.globalAlpha *= clamp(pVal);
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(lerp(0.84, 1, pVal), lerp(0.84, 1, pVal));
    ctx.translate(-(x + w / 2), -(y + h / 2));

    ctx.save();
    ctx.shadowColor = isPresent
      ? hexToRgba(tint, light ? 0.28 : 0.42)
      : light
        ? 'rgba(15,23,42,0.1)'
        : 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = isPresent ? 46 : 24;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = light ? hexToRgba('#FFFFFF', 0.96) : hexToRgba(palette.card, isPresent ? 0.95 : 0.84);
    drawRoundedRect(ctx, x, y, w, h, 28);
    ctx.fill();
    ctx.restore();

    if (isPresent) {
      drawBorderGlint(ctx, x, y, w, h, 28, globalTime * 0.28, tint, light ? 0.14 : 0.2);
    }

    ctx.strokeStyle = isPresent ? tint : hexToRgba(tint, 0.5);
    ctx.lineWidth = isPresent ? 3.5 : 2;
    drawRoundedRect(ctx, x, y, w, h, 28);
    ctx.stroke();

    const yFit = fitTextLayout(ctx, year, w - 48, isPortrait ? 92 : 96, isPortrait ? 44 : 48, 1, 900, FONT_MONO);
    const lFit = fitTextLayout(ctx, label, w - 48, isPortrait ? 28 : 26, 16, 2, 800, FONT_MONO);

    const midY = y + h / 2;
    ctx.font = `900 ${yFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = isPresent ? tint : palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(yFit.lines[0] || '', x + w / 2, midY - lFit.fontSize * 0.85);

    ctx.font = `800 ${lFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(palette.text, isPresent ? 0.92 : 0.72);
    lFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, x + w / 2, midY + yFit.fontSize * 0.45 + li * lFit.fontSize * 1.2);
    });
    ctx.restore();
  };

  const areaY = startY + headH + 40;
  const pLeft = easeOutBackSoft(stageP(phase.enterRaw, 0.14, 0.42));
  const bridgeP = easeInOutCubic(stageP(phase.enterRaw, 0.28, 0.44));
  const pRight = easeOutBackSoft(stageP(phase.enterRaw, 0.42, 0.44));
  const badgeP = easeOutBackSoft(stageP(phase.enterRaw, 0.48, 0.4));

  if (isPortrait) {
    // Vertical Top -> Down Bridge
    const nodeH = 228;
    const bridgeGap = bridgeBlockH - nodeH * 2;
    const topNodeY = areaY;
    const botNodeY = areaY + nodeH + bridgeGap;
    const railX = width / 2;
    const railStart = topNodeY + nodeH;
    const railEnd = botNodeY;
    const curEnd = lerp(railStart, railEnd, bridgeP);

    // Animated vertical glowing rail
    ctx.save();
    ctx.strokeStyle = hexToRgba(presentTint, 0.75);
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(railX, railStart);
    ctx.lineTo(railX, curEnd);
    ctx.stroke();

    // Flowing downward pulse packet
    if (bridgeP > 0.7) {
      const flowY = railStart + ((globalTime * 150) % Math.max(10, railEnd - railStart));
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(railX, flowY, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    drawEraNode(padX + 40, topNodeY, usableW - 80, nodeH, leftYear, leftLabel, pastTint, false, pLeft);
    drawEraNode(padX + 40, botNodeY, usableW - 80, nodeH, rightYear, rightLabel, presentTint, true, pRight);

    // Centered bridge badge carrying tlBridgeText
    const midBy = railStart + bridgeGap / 2;
    ctx.save();
    ctx.translate(width / 2, midBy);
    ctx.scale(badgeP, badgeP);
    ctx.globalAlpha *= clamp(badgeP);
    ctx.font = `800 24px ${FONT_MONO}`;
    const bw = Math.min(usableW - 100, Math.max(260, ctx.measureText(bridgeText).width + 64));
    ctx.fillStyle = presentTint;
    drawRoundedRect(ctx, -bw / 2, -32, bw, 64, 16);
    ctx.fill();
    ctx.fillStyle = getContrastText(presentTint);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const bFit = fitTextLayout(ctx, bridgeText, bw - 34, 24, 15, 1, 800, FONT_MONO);
    ctx.font = `800 ${bFit.fontSize}px ${FONT_MONO}`;
    ctx.fillText(bFit.lines[0] || '', 0, 1);
    ctx.restore();
  } else {
    // Horizontal Left -> Right Bridge
    const nodeW = Math.min(460, usableW * 0.31);
    const bridgeW = usableW - nodeW * 2;
    const leftX = padX;
    const rightX = padX + nodeW + bridgeW;
    const railY = areaY + bridgeBlockH / 2;
    const railStart = leftX + nodeW;
    const railEnd = rightX;
    const curEnd = lerp(railStart, railEnd, bridgeP);

    // Glowing horizontal rail
    ctx.save();
    const rg = ctx.createLinearGradient(railStart, railY, railEnd, railY);
    rg.addColorStop(0, hexToRgba(pastTint, 0.7));
    rg.addColorStop(1, presentTint);
    ctx.strokeStyle = rg;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(railStart, railY);
    ctx.lineTo(curEnd, railY);
    ctx.stroke();

    // Directional arrow head near right node
    if (bridgeP > 0.85) {
      ctx.fillStyle = presentTint;
      ctx.beginPath();
      ctx.moveTo(railEnd - 2, railY);
      ctx.lineTo(railEnd - 22, railY - 13);
      ctx.lineTo(railEnd - 22, railY + 13);
      ctx.closePath();
      ctx.fill();
    }

    // Animated traveling light pulses along rail
    if (bridgeP > 0.65) {
      for (let i = 0; i < 2; i++) {
        const flowT = (globalTime * 0.65 + i * 0.5) % 1;
        const px = lerp(railStart + 10, railEnd - 24, flowT);
        ctx.fillStyle = hexToRgba('#FFFFFF', 0.9);
        ctx.beginPath();
        ctx.arc(px, railY, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    drawEraNode(leftX, areaY, nodeW, bridgeBlockH, leftYear, leftLabel, pastTint, false, pLeft);
    drawEraNode(rightX, areaY, nodeW, bridgeBlockH, rightYear, rightLabel, presentTint, true, pRight);

    // Centered bridge badge above rail
    ctx.save();
    ctx.translate(width / 2, railY - 56);
    ctx.scale(badgeP, badgeP);
    ctx.globalAlpha *= clamp(badgeP);
    ctx.font = `800 22px ${FONT_MONO}`;
    const bw = Math.min(bridgeW - 44, Math.max(220, ctx.measureText(bridgeText).width + 52));
    ctx.fillStyle = presentTint;
    drawRoundedRect(ctx, -bw / 2, -28, bw, 56, 14);
    ctx.fill();
    ctx.fillStyle = getContrastText(presentTint);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const bFit = fitTextLayout(ctx, bridgeText, bw - 30, 22, 14, 1, 800, FONT_MONO);
    ctx.font = `800 ${bFit.fontSize}px ${FONT_MONO}`;
    ctx.fillText(bFit.lines[0] || '', 0, 1);
    ctx.restore();
  }

  // Bottom summary line
  const sumY = areaY + bridgeBlockH + 42;
  const sumIn = easeOutCubic(stageP(phase.enterRaw, 0.56, 0.42));
  ctx.save();
  ctx.globalAlpha *= sumIn;
  ctx.translate(0, (1 - sumIn) * 20);
  ctx.font = `500 ${sumFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.8 : 0.84);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  sumFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, sumY + li * sumFit.fontSize * 1.32);
  });
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher for Title Templates 21–30
// ─────────────────────────────────────────────────────────────────────────────

export function renderTitleProTemplate(
  id: number,
  scene: TitleScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 21:
      titleProDossier(scene, sctx);
      break;
    case 22:
      titleProVersus(scene, sctx);
      break;
    case 23:
      titleProGameMod(scene, sctx);
      break;
    case 24:
      titleProEpisodeIntro(scene, sctx);
      break;
    case 25:
      titleProBreakingNews(scene, sctx);
      break;
    case 26:
      titleProTriplePromise(scene, sctx);
      break;
    case 27:
      titleProChallenge(scene, sctx);
      break;
    case 28:
      titleProQuizHook(scene, sctx);
      break;
    case 29:
      titleProQuoteOpen(scene, sctx);
      break;
    case 30:
    default:
      titleProTimelineBridge(scene, sctx);
      break;
  }
}
