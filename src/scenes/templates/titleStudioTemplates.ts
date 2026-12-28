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
// Shared deterministic helpers (identical in live preview & video export)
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
  g.addColorStop(0.55, hexToRgba(color, alpha * 0.25));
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

function drawMaskedLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  p: number,
  align: CanvasTextAlign = 'left',
  baseline: CanvasTextBaseline = 'middle'
): void {
  const e = easeOutQuint(p);
  if (e <= 0.001 || !text) return;
  const padY = fontSize * 0.85;
  ctx.save();
  ctx.beginPath();
  const clipLeft = align === 'center' ? x - 1400 : align === 'right' ? x - 2200 : x - 20;
  ctx.rect(clipLeft, y - padY, 2800, padY * 2.1);
  ctx.clip();
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.globalAlpha *= clamp(e * 1.2);
  ctx.fillText(text, x, y + (1 - e) * fontSize * 0.7);
  ctx.restore();
}

function drawSheen(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  pos: number,
  color: string,
  alpha = 0.14
): void {
  const t = ((pos % 1) + 1) % 1;
  const sx = x - w * 0.45 + t * (w * 1.9);
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.clip();
  const g = ctx.createLinearGradient(sx - 95, y, sx + 95, y + h);
  g.addColorStop(0, hexToRgba(color, 0));
  g.addColorStop(0.5, hexToRgba(color, alpha));
  g.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawChamfer(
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
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
}

function drawCornerTicks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
  lw = 2.4
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  ctx.moveTo(x, y + h - len);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + len, y + h);
  ctx.moveTo(x + w - len, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - len);
  ctx.stroke();
  ctx.restore();
}

function drawAmbientDots(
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
    const f1 = Math.sin(i * 19.31 + seed * 47.7) * 43758.5453;
    const f2 = Math.sin(i * 67.13 + seed * 29.3) * 24634.6345;
    const rx = f1 - Math.floor(f1);
    const ry = f2 - Math.floor(f2);
    const x = ((rx * width + Math.cos(time * 0.4 + i * 1.3) * 22) + width) % width;
    const y = ((ry * height - time * (12 + (i % 4) * 5)) % height + height) % height;
    const r = 1.5 + (i % 3) * 1.2;
    const tw = 0.4 + 0.6 * Math.sin(time * 2.2 + i * 1.9);
    ctx.fillStyle = hexToRgba(color, alphaBase * tw);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 31. Hızlı İstatistikli Kanca Girişi
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioStatHook(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const kicker = trUpper(getTitleFieldValue(scene, 'kicker'));
  const titleText = getTitleFieldValue(scene, 'title');
  const s1Label = trUpper(getTitleFieldValue(scene, 'statLabel1'));
  const s1Value = trUpper(getTitleFieldValue(scene, 'statValue1'));
  const s2Label = trUpper(getTitleFieldValue(scene, 'statLabel2'));
  const s2Value = trUpper(getTitleFieldValue(scene, 'statValue2'));

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.25, height * 0.28, Math.max(width, height) * 0.45, palette.accent, light ? 0.1 : 0.22);
  drawDepthPool(ctx, width * 0.8, height * 0.72, Math.max(width, height) * 0.36, '#10B981', light ? 0.08 : 0.15);
  if (!light) drawVignette(ctx, width, height, 0.38);

  const padX = isPortrait ? 60 : 120;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 132 : 84;
  const bottomLimit = height - safeBottom - 36;
  const usableH = bottomLimit - topSafe;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  const titleFit = fitTextLayout(
    ctx,
    titleText,
    usableW - 20,
    isPortrait ? 86 : 98,
    isPortrait ? 44 : 48,
    3,
    900,
    FONT_DISPLAY
  );
  const tlh = titleFit.fontSize * 1.1;
  const kH = 52;
  const dataGap = isPortrait ? 24 : 36;
  const boxH = isPortrait ? 186 : 210;
  const dataBlockH = isPortrait ? boxH * 2 + dataGap : boxH;
  const totalH = kH + 34 + titleFit.lines.length * tlh + 56 + dataBlockH;
  let curY = topSafe + (usableH - totalH) * 0.44;

  // Top category ribbon (left-aligned asymmetric editorial energy)
  const kIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.42));
  ctx.save();
  ctx.globalAlpha *= kIn;
  ctx.translate((1 - kIn) * -40, 0);
  ctx.font = `800 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
  const kw = Math.min(usableW * 0.78, Math.max(210, ctx.measureText(kicker).width + 62));
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, padX, curY, kw, kH, 10);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.beginPath();
  ctx.arc(padX + 24, curY + kH / 2, 5.5, 0, Math.PI * 2);
  ctx.fill();
  const kFit = fitTextLayout(ctx, kicker, kw - 52, isPortrait ? 23 : 21, 15, 1, 800, FONT_MONO);
  ctx.font = `800 ${kFit.fontSize}px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(kFit.lines[0] || '', padX + 42, curY + kH / 2 + 1);
  ctx.restore();

  curY += kH + 34;

  // Big Hook Headline
  ctx.font = `900 ${titleFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  titleFit.lines.forEach((ln, idx) => {
    const lnP = stageP(phase.enterRaw, 0.12 + idx * 0.09, 0.44);
    drawMaskedLine(ctx, ln, padX, curY + idx * tlh + titleFit.fontSize * 0.46, titleFit.fontSize, lnP, 'left', 'middle');
  });

  curY += titleFit.lines.length * tlh + 56;

  // Twin Mini Data Boxes with animated meter bar
  const altActive = Math.floor(globalTime * 1.1) % 2;
  const drawDataBox = (
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    val: string,
    tint: string,
    barFill: number,
    pVal: number,
    lit: boolean
  ) => {
    ctx.save();
    ctx.globalAlpha *= clamp(pVal);
    ctx.translate(0, (1 - clamp(pVal)) * 42 + (lit ? -5 : 0) + exit * 26);

    ctx.save();
    ctx.shadowColor = lit ? hexToRgba(tint, 0.35) : light ? 'rgba(15,23,42,0.1)' : 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = lit ? 38 : 22;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = light ? hexToRgba(palette.card, 0.96) : hexToRgba(palette.card, 0.9);
    drawRoundedRect(ctx, x, y, w, h, 24);
    ctx.fill();
    ctx.restore();

    drawSheen(ctx, x, y, w, h, 24, globalTime * 0.28 + barFill * 0.4, tint, light ? 0.12 : 0.16);
    ctx.strokeStyle = lit ? tint : hexToRgba(tint, 0.45);
    ctx.lineWidth = lit ? 3 : 2;
    drawRoundedRect(ctx, x, y, w, h, 24);
    ctx.stroke();

    drawCornerTicks(ctx, x + 14, y + 14, w - 28, h - 28, 16, hexToRgba(tint, 0.65), 2.2);

    const lFit = fitTextLayout(ctx, label, w - 76, isPortrait ? 24 : 22, 15, 1, 800, FONT_MONO);
    const vFit = fitTextLayout(ctx, val, w - 76, isPortrait ? 68 : 74, isPortrait ? 38 : 42, 1, 900, FONT_DISPLAY);

    ctx.font = `800 ${lFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = tint;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(lFit.lines[0] || '', x + 38, y + 32);

    ctx.font = `900 ${vFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textBaseline = 'middle';
    ctx.fillText(vFit.lines[0] || '', x + 38, y + h * 0.56);

    // Animated bottom meter bar
    const trackX = x + 38;
    const trackY = y + h - 30;
    const trackW = w - 76;
    ctx.fillStyle = hexToRgba(palette.text, light ? 0.1 : 0.12);
    drawRoundedRect(ctx, trackX, trackY, trackW, 8, 4);
    ctx.fill();
    const fillW = trackW * barFill * easeOutExpo(stageP(phase.enterRaw, 0.38, 0.48));
    ctx.fillStyle = tint;
    drawRoundedRect(ctx, trackX, trackY, Math.max(8, fillW), 8, 4);
    ctx.fill();
    ctx.restore();
  };

  const p1 = easeOutBackSoft(stageP(phase.enterRaw, 0.28, 0.44));
  const p2 = easeOutBackSoft(stageP(phase.enterRaw, 0.38, 0.44));

  if (isPortrait) {
    drawDataBox(padX, curY, usableW, boxH, s1Label, s1Value, palette.accent, 0.78, p1, altActive === 0 && phase.phaseName === 'hold');
    drawDataBox(padX, curY + boxH + dataGap, usableW, boxH, s2Label, s2Value, '#10B981', 0.64, p2, altActive === 1 && phase.phaseName === 'hold');
  } else {
    const bw = (usableW - dataGap) / 2;
    drawDataBox(padX, curY, bw, boxH, s1Label, s1Value, palette.accent, 0.78, p1, altActive === 0 && phase.phaseName === 'hold');
    drawDataBox(padX + bw + dataGap, curY, bw, boxH, s2Label, s2Value, '#10B981', 0.64, p2, altActive === 1 && phase.phaseName === 'hold');
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 32. Dergi Kapağı (Editorial) Açılışı
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioMagazine(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const brand = trUpper(getTitleFieldValue(scene, 'magBrand'));
  const issue = trUpper(getTitleFieldValue(scene, 'magIssue'));
  const coverTitle = getTitleFieldValue(scene, 'title');
  const badge = trUpper(getTitleFieldValue(scene, 'magBadge'));
  const subLeft = getTitleFieldValue(scene, 'magSubLeft');
  const subRight = getTitleFieldValue(scene, 'magSubRight');

  drawStudioBackground(sctx, 'minimal');
  drawDepthPool(ctx, width * 0.5, height * 0.36, Math.max(width, height) * 0.52, palette.accent, light ? 0.08 : 0.16);
  if (!light) drawVignette(ctx, width, height, 0.44);

  const padX = isPortrait ? 58 : 110;
  const topSafe = isPortrait ? 112 : 66;
  const usableH = height - safeBottom - topSafe - 24;
  const frameW = Math.min(width - padX * 2, isPortrait ? 964 : 1560);
  const frameH = Math.min(usableH, isPortrait ? 1240 : 760);
  const fx = (width - frameW) / 2;
  const fy = topSafe + (usableH - frameH) * 0.46;

  const frameIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.48));
  ctx.save();
  ctx.globalAlpha = masterAlpha * frameIn;
  ctx.translate(0, (1 - frameIn) * 32 - exit * 28);

  // Outer editorial cover card
  ctx.save();
  ctx.shadowColor = light ? 'rgba(15,23,42,0.16)' : 'rgba(0,0,0,0.58)';
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 20;
  ctx.fillStyle = light ? hexToRgba('#FAF8F5', 0.98) : hexToRgba(palette.card, 0.95);
  drawRoundedRect(ctx, fx, fy, frameW, frameH, 16);
  ctx.fill();
  ctx.restore();

  // Inner editorial hairline grid
  ctx.save();
  drawRoundedRect(ctx, fx, fy, frameW, frameH, 16);
  ctx.clip();
  ctx.strokeStyle = hexToRgba(palette.text, light ? 0.07 : 0.06);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(fx + frameW * 0.5, fy);
  ctx.lineTo(fx + frameW * 0.5, fy + frameH);
  ctx.stroke();

  // Subtle top editorial shimmer
  drawSheen(ctx, fx, fy, frameW, frameH, 16, globalTime * 0.16, palette.accent, light ? 0.06 : 0.08);
  ctx.restore();

  // Crisp double frame border
  ctx.strokeStyle = hexToRgba(palette.text, light ? 0.22 : 0.22);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, fx, fy, frameW, frameH, 16);
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, fx + 12, fy + 12, frameW - 24, frameH - 24, 10);
  ctx.stroke();

  const innerX = fx + (isPortrait ? 46 : 64);
  const innerW = frameW - (isPortrait ? 92 : 128);

  // Top issue strip + giant Masthead brand name
  const topY = fy + (isPortrait ? 50 : 44);
  const issueFit = fitTextLayout(ctx, issue, innerW, isPortrait ? 22 : 20, 14, 1, 700, FONT_MONO);
  ctx.font = `700 ${issueFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(issueFit.lines[0] || '', fx + frameW - (isPortrait ? 46 : 64), topY + 12);

  // Small edition dot on left
  ctx.fillStyle = hexToRgba(palette.text, 0.65);
  ctx.textAlign = 'left';
  ctx.fillText('EDİTORYAL KAPAK', innerX, topY + 12);

  // Thick black/accent editorial rule under masthead label
  ctx.fillStyle = palette.text;
  ctx.fillRect(innerX, topY + 34, innerW, 2.5);

  // Giant masthead wordmark
  const brandFit = fitTextLayout(ctx, brand, innerW, isPortrait ? 96 : 114, isPortrait ? 50 : 58, 1, 900, 'Georgia, "Times New Roman", serif');
  const brandY = topY + 52 + brandFit.fontSize * 0.52;
  ctx.font = `900 ${brandFit.fontSize}px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const brIn = easeOutExpo(stageP(phase.enterRaw, 0.1, 0.45));
  drawMaskedLine(ctx, brandFit.lines[0] || '', fx + frameW / 2, brandY, brandFit.fontSize, brIn, 'center', 'middle');

  const rule2Y = brandY + brandFit.fontSize * 0.62;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(innerX, rule2Y, innerW * easeOutExpo(stageP(phase.enterRaw, 0.18, 0.45)), 5);

  // Floating corner stamp badge (breathing gently)
  if (badge) {
    const bP = easeOutBackSoft(stageP(phase.enterRaw, 0.36, 0.42));
    const bx = fx + frameW - (isPortrait ? 132 : 164);
    const by = rule2Y + (isPortrait ? 78 : 70);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(0.08 + Math.sin(globalTime * 1.8) * 0.025);
    ctx.scale(bP, bP);
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, -110, -28, 220, 56, 10);
    ctx.fill();
    const bgFit = fitTextLayout(ctx, badge, 196, 20, 14, 1, 800, FONT_MONO);
    ctx.font = `800 ${bgFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = getContrastText(palette.accent);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bgFit.lines[0] || '', 0, 1);
    ctx.restore();
  }

  // Center giant editorial cover title
  const subZoneH = isPortrait ? 210 : 148;
  const titleZoneTop = rule2Y + 42;
  const titleZoneBottom = fy + frameH - subZoneH - 28;
  const tFit = fitTextLayout(
    ctx,
    coverTitle,
    innerW - (isPortrait ? 0 : 180),
    isPortrait ? 92 : 96,
    isPortrait ? 46 : 46,
    3,
    900,
    FONT_DISPLAY
  );
  const tlh = tFit.fontSize * 1.08;
  const titleCy = titleZoneTop + (titleZoneBottom - titleZoneTop) * 0.5;
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  tFit.lines.forEach((ln, idx) => {
    const lnP = stageP(phase.enterRaw, 0.24 + idx * 0.1, 0.45);
    drawMaskedLine(
      ctx,
      ln,
      innerX,
      titleCy + (idx - (tFit.lines.length - 1) / 2) * tlh,
      tFit.fontSize,
      lnP,
      'left',
      'middle'
    );
  });

  // Bottom twin editorial teasers
  const subY = fy + frameH - subZoneH;
  const subIn = easeOutCubic(stageP(phase.enterRaw, 0.48, 0.44));
  ctx.save();
  ctx.globalAlpha *= subIn;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.18 : 0.2);
  ctx.fillRect(innerX, subY - 12, innerW, 2);

  // Center vertical separator on 16:9
  const colGap = 48;
  const colW = isPortrait ? innerW : (innerW - colGap) / 2;
  const drawTeaser = (tx: number, ty: number, tw: number, text: string, num: string, align: 'left' | 'right') => {
    ctx.font = `800 18px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    const anchorX = align === 'left' ? tx : tx + tw;
    ctx.fillText(num, anchorX, ty + 4);
    const tf = fitTextLayout(ctx, text, tw, isPortrait ? 30 : 27, 18, 2, 700, FONT_BODY);
    ctx.font = `700 ${tf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    tf.lines.forEach((ln, li) => {
      ctx.fillText(ln, anchorX, ty + 34 + li * tf.fontSize * 1.24);
    });
  };

  if (isPortrait) {
    drawTeaser(innerX, subY + 8, colW, subLeft, '01 / DOSYA', 'left');
    drawTeaser(innerX, subY + 106, colW, subRight, '02 / ANALİZ', 'left');
  } else {
    ctx.fillStyle = hexToRgba(palette.text, light ? 0.14 : 0.16);
    ctx.fillRect(fx + frameW / 2 - 1, subY + 6, 2, subZoneH - 36);
    drawTeaser(innerX, subY + 14, colW, subLeft, '01 / DOSYA', 'left');
    drawTeaser(innerX + colW + colGap, subY + 14, colW, subRight, '02 / ANALİZ', 'right');
  }
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 33. Kural / Şart Tablosu Girişi ("Kurallar")
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioRules(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const heading = trUpper(getTitleFieldValue(scene, 'title'));
  const rules = [
    getTitleFieldValue(scene, 'rule1'),
    getTitleFieldValue(scene, 'rule2'),
    getTitleFieldValue(scene, 'rule3'),
  ];
  const penalty = getTitleFieldValue(scene, 'subtitle');
  const warnAmber = '#F59E0B';

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.5, height * 0.3, Math.max(width, height) * 0.45, palette.accent, light ? 0.1 : 0.2);
  if (!light) drawVignette(ctx, width, height, 0.4);

  const padX = isPortrait ? 58 : 136;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 124 : 74;
  const bottomLimit = height - safeBottom - 32;
  const usableH = bottomLimit - topSafe;

  const rowGap = isPortrait ? 22 : 20;
  const rowH = isPortrait ? 140 : 112;
  const headH = isPortrait ? 116 : 108;
  const noteH = isPortrait ? 118 : 94;
  const totalH = headH + 28 + rowH * 3 + rowGap * 2 + 30 + noteH;
  let curY = topSafe + (usableH - totalH) * 0.44;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Header ledger bar
  const hIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.42));
  ctx.save();
  ctx.globalAlpha *= hIn;
  ctx.translate(0, (1 - hIn) * -28 - exit * 20);
  const hFit = fitTextLayout(ctx, heading, usableW - 120, isPortrait ? 64 : 66, 34, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(hFit.lines[0] || 'KURALLAR', width / 2, curY + headH * 0.44);

  // Flanking ticks
  const lineW = Math.min(260, usableW * 0.28) * hIn;
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, width / 2 - lineW / 2, curY + headH - 18, lineW, 6, 3);
  ctx.fill();
  ctx.restore();

  curY += headH + 28;

  // Sequential active glow moving gently across rules 0 -> 1 -> 2
  const activeRuleIdx = Math.floor(globalTime * 0.85) % 3;

  rules.forEach((ruleText, idx) => {
    const rP = easeOutExpo(stageP(phase.enterRaw, 0.16 + idx * 0.13, 0.44));
    const isSpot = idx === activeRuleIdx && phase.phaseName === 'hold';
    const ry = curY + idx * (rowH + rowGap);

    ctx.save();
    ctx.globalAlpha *= rP;
    ctx.translate((1 - rP) * (idx % 2 === 0 ? -70 : 70) + (isSpot ? 6 : 0), exit * 24);

    ctx.fillStyle = light
      ? hexToRgba(palette.card, isSpot ? 0.99 : 0.92)
      : hexToRgba(palette.card, isSpot ? 0.96 : 0.86);
    drawChamfer(ctx, padX, ry, usableW, rowH, 18);
    ctx.fill();
    ctx.strokeStyle = isSpot ? palette.accent : hexToRgba(palette.text, light ? 0.12 : 0.15);
    ctx.lineWidth = isSpot ? 3 : 1.8;
    ctx.stroke();

    // Left numbered diamond badge
    const badgeSize = isPortrait ? 78 : 68;
    const bx = padX + 26;
    const by = ry + (rowH - badgeSize) / 2;
    ctx.fillStyle = isSpot ? palette.accent : hexToRgba(palette.accent, light ? 0.16 : 0.24);
    drawRoundedRect(ctx, bx, by, badgeSize, badgeSize, 16);
    ctx.fill();

    ctx.font = `900 ${isPortrait ? 34 : 30}px ${FONT_MONO}`;
    ctx.fillStyle = isSpot ? getContrastText(palette.accent) : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`0${idx + 1}`, bx + badgeSize / 2, by + badgeSize / 2 + 1);

    // Rule text
    const tx = bx + badgeSize + 30;
    const maxTW = usableW - badgeSize - 92;
    const rFit = fitTextLayout(ctx, ruleText, maxTW, isPortrait ? 36 : 35, 20, 2, 700, FONT_BODY);
    ctx.font = `700 ${rFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const rlh = rFit.fontSize * 1.2;
    rFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, tx, ry + rowH / 2 + (li - (rFit.lines.length - 1) / 2) * rlh);
    });

    ctx.restore();
  });

  // Bottom Stakes / Penalty Note
  const nY = curY + rowH * 3 + rowGap * 2 + 30;
  const nIn = easeOutBackSoft(stageP(phase.enterRaw, 0.56, 0.42));
  ctx.save();
  ctx.globalAlpha *= clamp(nIn);
  ctx.translate(0, (1 - clamp(nIn)) * 28);

  ctx.fillStyle = hexToRgba(warnAmber, light ? 0.14 : 0.16);
  drawRoundedRect(ctx, padX, nY, usableW, noteH, 20);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(warnAmber, 0.72);
  ctx.lineWidth = 2.4;
  ctx.stroke();

  const pFit = fitTextLayout(ctx, penalty, usableW - 72, isPortrait ? 29 : 28, 17, 2, 700, FONT_BODY);
  ctx.font = `700 ${pFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = light ? '#92400E' : '#FDE68A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const plh = pFit.fontSize * 1.24;
  pFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, nY + noteH / 2 + (li - (pFit.lines.length - 1) / 2) * plh);
  });
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 34. Sır / Gizem Dosyası Açılışı (Split-Slice Title Reveal + Spotlight Beam)
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioMystery(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const stamp = trUpper(getTitleFieldValue(scene, 'kicker'));
  const titleText = getTitleFieldValue(scene, 'title');
  const question = getTitleFieldValue(scene, 'mysteryQuestion');
  const hint = trUpper(getTitleFieldValue(scene, 'mysteryHint'));

  drawStudioBackground(sctx, 'minimal');

  // Sweeping nocturnal spotlight cone gliding gently across backdrop
  const beamX = width * (0.5 + Math.sin(globalTime * 0.75) * 0.24);
  drawDepthPool(
    ctx,
    beamX,
    height * 0.44,
    Math.max(width, height) * 0.42,
    palette.accent,
    light ? 0.1 : 0.24
  );
  if (!light) drawVignette(ctx, width, height, 0.62);
  drawAmbientDots(ctx, width, height, palette.accent, globalTime, 16, light ? 0.18 : 0.3, 34);

  const padX = isPortrait ? 64 : 132;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 132 : 84;
  const bottomLimit = height - safeBottom - 36;
  const midY = topSafe + (bottomLimit - topSafe) * 0.46;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Dark stamped top classification badge
  const stIn = easeOutBackSoft(stageP(phase.enterRaw, 0, 0.44));
  ctx.save();
  ctx.translate(width / 2, midY - (isPortrait ? 240 : 196));
  ctx.scale(lerp(1.38, 1, stIn), lerp(1.38, 1, stIn));
  ctx.rotate(-0.025);
  ctx.globalAlpha *= clamp(stIn);
  ctx.font = `800 ${isPortrait ? 26 : 24}px ${FONT_MONO}`;
  const stW = Math.min(usableW * 0.85, Math.max(260, ctx.measureText(stamp).width + 66));
  ctx.fillStyle = light ? '#0F172A' : '#05080F';
  drawRoundedRect(ctx, -stW / 2, -32, stW, 64, 10);
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  ctx.stroke();
  const sFit = fitTextLayout(ctx, stamp, stW - 36, isPortrait ? 25 : 23, 15, 1, 800, FONT_MONO);
  ctx.font = `800 ${sFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sFit.lines[0] || '', 0, 1);
  ctx.restore();

  // Split-slice giant title reveal (top half slides from left, bottom half from right!)
  const tFit = fitTextLayout(
    ctx,
    titleText,
    usableW - 20,
    isPortrait ? 92 : 112,
    isPortrait ? 46 : 52,
    3,
    900,
    FONT_DISPLAY
  );
  const tlh = tFit.fontSize * 1.1;
  const blockH = tFit.lines.length * tlh;
  const sliceP = easeOutExpo(stageP(phase.enterRaw, 0.14, 0.54));
  const titleYTop = midY - blockH / 2 - (isPortrait ? 18 : 10);

  // Subtle glitch split offset during entrance, snapping perfectly to 0 on hold
  const splitOffset = (1 - sliceP) * (isPortrait ? 130 : 180) + exit * 90;

  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Draw top half clip
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, titleYTop - 40, width, blockH / 2 + 40);
  ctx.clip();
  ctx.globalAlpha = masterAlpha * sliceP;
  tFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2 - splitOffset, titleYTop + (li + 0.5) * tlh);
  });
  ctx.restore();

  // Draw bottom half clip
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, titleYTop + blockH / 2, width, blockH / 2 + 50);
  ctx.clip();
  ctx.globalAlpha = masterAlpha * sliceP;
  tFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2 + splitOffset, titleYTop + (li + 0.5) * tlh);
  });
  ctx.restore();

  // Laser seam line that cuts briefly across the center during reveal
  if (sliceP < 0.96 || phase.phaseName === 'hold') {
    const seamAlpha = sliceP < 0.95 ? (1 - sliceP * 0.5) : 0.18 + 0.12 * Math.sin(globalTime * 4);
    ctx.fillStyle = hexToRgba(palette.accent, seamAlpha);
    ctx.fillRect(padX + (usableW * (1 - sliceP)) * 0.3, titleYTop + blockH / 2 - 1, usableW * (0.4 + 0.6 * sliceP), 2.5);
  }

  // Mystery question line below
  const qY = titleYTop + blockH + (isPortrait ? 64 : 58);
  const qIn = easeOutCubic(stageP(phase.enterRaw, 0.44, 0.44));
  const qFit = fitTextLayout(ctx, question, usableW - 40, isPortrait ? 38 : 38, 20, 2, 600, FONT_BODY);
  ctx.save();
  ctx.globalAlpha *= qIn;
  ctx.translate(0, (1 - qIn) * 22);
  ctx.font = `italic 600 ${qFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.85 : 0.9);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  qFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, qY + li * qFit.fontSize * 1.28);
  });
  ctx.restore();

  // Bottom-right subtle hint plate
  if (hint) {
    const hIn = easeOutCubic(stageP(phase.enterRaw, 0.58, 0.4));
    const hFit = fitTextLayout(ctx, hint, usableW - 60, isPortrait ? 22 : 21, 14, 1, 700, FONT_MONO);
    ctx.save();
    ctx.globalAlpha *= hIn;
    ctx.font = `700 ${hFit.fontSize}px ${FONT_MONO}`;
    const hw = Math.min(usableW, ctx.measureText(hFit.lines[0] || '').width + 48);
    const hx = width - padX - hw;
    const hy = bottomLimit - 64;
    ctx.fillStyle = hexToRgba(palette.card, light ? 0.92 : 0.86);
    drawRoundedRect(ctx, hx, hy, hw, 56, 12);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(hFit.lines[0] || '', hx + hw / 2, hy + 29);
    ctx.restore();
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 35. Üçlü Seviye / Zorluk Girişi
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioDifficulty(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const heading = getTitleFieldValue(scene, 'title');
  const labels = [
    trUpper(getTitleFieldValue(scene, 'lvl1') || 'Başlangıç'),
    trUpper(getTitleFieldValue(scene, 'lvl2') || 'Orta'),
    trUpper(getTitleFieldValue(scene, 'lvl3') || 'Zor'),
  ];
  const rawActive = (getTitleFieldValue(scene, 'lvlActive') || '3').trim().toLocaleLowerCase('tr-TR');
  let activeIdx = 2;
  if (rawActive === '1' || rawActive.includes(labels[0].toLocaleLowerCase('tr-TR'))) activeIdx = 0;
  else if (rawActive === '2' || rawActive.includes(labels[1].toLocaleLowerCase('tr-TR'))) activeIdx = 1;
  else if (rawActive === '3' || rawActive.includes(labels[2].toLocaleLowerCase('tr-TR'))) activeIdx = 2;

  const desc = getTitleFieldValue(scene, 'subtitle');
  const stageColors = ['#10B981', '#F59E0B', '#EF4444'];

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(
    ctx,
    width * (activeIdx === 0 ? 0.25 : activeIdx === 1 ? 0.5 : 0.75),
    height * 0.5,
    Math.max(width, height) * 0.44,
    stageColors[activeIdx],
    light ? 0.1 : 0.22
  );
  if (!light) drawVignette(ctx, width, height, 0.38);

  const padX = isPortrait ? 58 : 112;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 132 : 84;
  const bottomLimit = height - safeBottom - 36;
  const usableH = bottomLimit - topSafe;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  const tFit = fitTextLayout(
    ctx,
    heading,
    usableW - 40,
    isPortrait ? 76 : 84,
    isPortrait ? 40 : 44,
    2,
    900,
    FONT_DISPLAY
  );
  const headH = tFit.lines.length * tFit.fontSize * 1.12 + 28;
  const segGap = isPortrait ? 20 : 28;
  const segBlockH = isPortrait ? 430 : 250;
  const descFit = fitTextLayout(ctx, desc, usableW - 60, isPortrait ? 34 : 33, 20, 3, 500, FONT_BODY);
  const descH = descFit.lines.length * descFit.fontSize * 1.3 + 22;
  const totalH = headH + 54 + segBlockH + 46 + descH;
  const startY = topSafe + (usableH - totalH) * 0.44;

  // Main Headline
  const hIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.42));
  ctx.save();
  ctx.globalAlpha *= hIn;
  ctx.translate(0, (1 - hIn) * -28 - exit * 20);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  tFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, startY + (li + 0.5) * tFit.fontSize * 1.12);
  });
  ctx.restore();

  // 3 Stepped Difficulty Segments
  const segY = startY + headH + 54;
  labels.forEach((lbl, idx) => {
    const isSel = idx === activeIdx;
    const tint = stageColors[idx];
    const pIn = easeOutBackSoft(stageP(phase.enterRaw, 0.16 + idx * 0.12, 0.44));
    const sw = isPortrait ? usableW : (usableW - segGap * 2) / 3;
    const sh = isPortrait ? (segBlockH - segGap * 2) / 3 : segBlockH;
    const sx = isPortrait ? padX : padX + idx * (sw + segGap);
    const sy = isPortrait ? segY + idx * (sh + segGap) : segY;
    const bob = isSel ? Math.sin(globalTime * 4) * 5 : 0;

    ctx.save();
    ctx.globalAlpha *= clamp(pIn);
    ctx.translate(0, (1 - clamp(pIn)) * 40 + (isSel ? -8 + bob : 0));

    // Active glow shadow
    ctx.save();
    if (isSel) {
      ctx.shadowColor = hexToRgba(tint, 0.48);
      ctx.shadowBlur = 42;
      ctx.shadowOffsetY = 12;
    }
    ctx.fillStyle = isSel
      ? tint
      : light
        ? hexToRgba(palette.card, 0.9)
        : hexToRgba(palette.card, 0.8);
    drawRoundedRect(ctx, sx, sy, sw, sh, 24);
    ctx.fill();
    ctx.restore();

    if (!isSel) {
      ctx.strokeStyle = hexToRgba(tint, 0.35);
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, sx, sy, sw, sh, 24);
      ctx.stroke();
    }

    // Power bars (1, 2, or 3 lit bars per difficulty card)
    const barCount = 3;
    const barW = 14;
    const barGap = 8;
    const barsTotalW = barCount * barW + (barCount - 1) * barGap;
    const barsX = isPortrait ? sx + 38 : sx + sw / 2 - barsTotalW / 2;
    const barsBaseY = isPortrait ? sy + sh / 2 + 22 : sy + sh * 0.42;
    for (let bi = 0; bi < barCount; bi++) {
      const bh = 20 + bi * 14;
      const litBar = bi <= idx;
      ctx.fillStyle = litBar
        ? isSel
          ? getContrastText(tint)
          : tint
        : hexToRgba(isSel ? getContrastText(tint) : palette.text, 0.2);
      drawRoundedRect(ctx, barsX + bi * (barW + barGap), barsBaseY - bh, barW, bh, 4);
      ctx.fill();
    }

    // Stage label
    const maxLW = isPortrait ? sw - 160 : sw - 40;
    const lFit = fitTextLayout(ctx, lbl, maxLW, isPortrait ? 40 : 38, 22, 1, 900, FONT_DISPLAY);
    ctx.font = `900 ${lFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = isSel ? getContrastText(tint) : palette.text;
    ctx.textAlign = isPortrait ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      lFit.lines[0] || '',
      isPortrait ? sx + 124 : sx + sw / 2,
      isPortrait ? sy + sh / 2 + 1 : sy + sh * 0.68
    );

    // Selected indicator pill-free check badge on right of portrait card or top of landscape
    if (isSel) {
      const tagText = 'AKTİF';
      ctx.font = `800 16px ${FONT_MONO}`;
      ctx.fillStyle = getContrastText(tint);
      ctx.globalAlpha = (0.75 + 0.25 * Math.sin(globalTime * 5)) * masterAlpha;
      ctx.textAlign = isPortrait ? 'right' : 'center';
      ctx.fillText(
        `● ${tagText}`,
        isPortrait ? sx + sw - 34 : sx + sw / 2,
        isPortrait ? sy + sh / 2 + 1 : sy + 30
      );
    }

    ctx.restore();
  });

  // Short Description Line
  const dY = segY + segBlockH + 46;
  const dIn = easeOutCubic(stageP(phase.enterRaw, 0.52, 0.42));
  ctx.save();
  ctx.globalAlpha *= dIn;
  ctx.translate(0, (1 - dIn) * 20);
  ctx.font = `500 ${descFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, light ? 0.82 : 0.86);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  descFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, dY + li * descFit.fontSize * 1.3);
  });
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 36. Geliştirici Günlüğü (Devlog) Başlığı
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioDevlog(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const project = trUpper(getTitleFieldValue(scene, 'devProject'));
  const devNum = trUpper(getTitleFieldValue(scene, 'devNumber'));
  const topic = getTitleFieldValue(scene, 'title');
  const status = trUpper(getTitleFieldValue(scene, 'devStatus'));

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.5, height * 0.46, Math.max(width, height) * 0.5, palette.accent, light ? 0.1 : 0.22);
  if (!light) drawVignette(ctx, width, height, 0.42);

  const padX = isPortrait ? 58 : 124;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 132 : 84;
  const usableH = height - safeBottom - topSafe - 24;
  const winW = Math.min(usableW, isPortrait ? 964 : 1480);
  const winH = Math.min(usableH * (isPortrait ? 0.62 : 0.78), isPortrait ? 780 : 610);
  const wx = (width - winW) / 2;
  const wy = topSafe + (usableH - winH) * 0.46;

  const winIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.46));
  ctx.save();
  ctx.globalAlpha = masterAlpha * winIn;
  ctx.translate(0, (1 - winIn) * 44 - exit * 28);

  // IDE Window card
  ctx.save();
  ctx.shadowColor = light ? 'rgba(15,23,42,0.16)' : 'rgba(0,0,0,0.58)';
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 22;
  ctx.fillStyle = light ? hexToRgba('#F8FAFC', 0.98) : hexToRgba('#0C111C', 0.95);
  drawRoundedRect(ctx, wx, wy, winW, winH, 24);
  ctx.fill();
  ctx.restore();

  // Top chrome bar
  const chromeH = 66;
  ctx.save();
  drawRoundedRect(ctx, wx, wy, winW, winH, 24);
  ctx.clip();
  ctx.fillStyle = light ? hexToRgba('#E2E8F0', 0.85) : hexToRgba('#151C2B', 0.95);
  ctx.fillRect(wx, wy, winW, chromeH);
  drawSheen(ctx, wx, wy, winW, winH, 24, globalTime * 0.2, palette.accent, light ? 0.08 : 0.09);
  ctx.restore();

  ctx.strokeStyle = hexToRgba(palette.accent, 0.48);
  ctx.lineWidth = 2.2;
  drawRoundedRect(ctx, wx, wy, winW, winH, 24);
  ctx.stroke();

  // Traffic light dots
  ['#EF4444', '#F59E0B', '#10B981'].forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(wx + 34 + i * 24, wy + chromeH / 2, 7.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // Project path in window titlebar
  const pFit = fitTextLayout(ctx, `${project} / ${devNum}`, winW - 220, isPortrait ? 22 : 20, 14, 1, 700, FONT_MONO);
  ctx.font = `700 ${pFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = hexToRgba(palette.text, 0.72);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(pFit.lines[0] || '', wx + winW - 34, wy + chromeH / 2 + 1);

  const innerX = wx + (isPortrait ? 48 : 72);
  const innerW = winW - (isPortrait ? 96 : 144);
  let curY = wy + chromeH + (isPortrait ? 66 : 64);

  // Glowing Devlog Number Badge
  const bIn = easeOutBackSoft(stageP(phase.enterRaw, 0.16, 0.42));
  ctx.save();
  ctx.globalAlpha *= clamp(bIn);
  ctx.font = `800 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
  const bw = Math.min(innerW, Math.max(200, ctx.measureText(devNum).width + 46));
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, innerX, curY, bw, 48, 10);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(devNum, innerX + bw / 2, curY + 25);
  ctx.restore();

  curY += 84;

  // Big episode topic title + blinking terminal cursor
  const tFit = fitTextLayout(
    ctx,
    topic,
    innerW - 24,
    isPortrait ? 68 : 76,
    isPortrait ? 38 : 40,
    3,
    900,
    FONT_DISPLAY
  );
  const tlh = tFit.fontSize * 1.14;
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  tFit.lines.forEach((ln, li) => {
    const lnP = stageP(phase.enterRaw, 0.24 + li * 0.1, 0.44);
    drawMaskedLine(ctx, ln, innerX, curY + li * tlh + tFit.fontSize * 0.45, tFit.fontSize, lnP, 'left', 'middle');
  });

  // Blinking terminal cursor after final line
  const lastLine = tFit.lines[tFit.lines.length - 1] || '';
  const lastW = ctx.measureText(lastLine).width;
  const cursorBlink = Math.floor(globalTime * 2.5) % 2 === 0;
  if (cursorBlink && lastW < innerW - 36) {
    ctx.fillStyle = palette.accent;
    ctx.fillRect(
      innerX + lastW + 12,
      curY + (tFit.lines.length - 1) * tlh + 6,
      10,
      tFit.fontSize * 0.8
    );
  }

  // Bottom Status Bar with live breathing dot
  const stBarH = 68;
  const stY = wy + winH - stBarH - 36;
  const stIn = easeOutCubic(stageP(phase.enterRaw, 0.5, 0.42));
  ctx.save();
  ctx.globalAlpha *= stIn;
  ctx.fillStyle = hexToRgba(palette.accent, light ? 0.1 : 0.15);
  drawRoundedRect(ctx, innerX, stY, innerW, stBarH, 14);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.48);
  ctx.lineWidth = 1.8;
  ctx.stroke();

  const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(globalTime * 4.5));
  ctx.fillStyle = hexToRgba('#10B981', pulse);
  ctx.beginPath();
  ctx.arc(innerX + 28, stY + stBarH / 2, 8, 0, Math.PI * 2);
  ctx.fill();

  const stFit = fitTextLayout(ctx, status, innerW - 90, isPortrait ? 24 : 23, 15, 1, 800, FONT_MONO);
  ctx.font = `800 ${stFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(stFit.lines[0] || '', innerX + 52, stY + stBarH / 2 + 1);
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 37. Sıfırdan Zirveye Yolculuk Girişi
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioJourney(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const heading = getTitleFieldValue(scene, 'title');
  const startLabel = trUpper(getTitleFieldValue(scene, 'jStartLabel'));
  const startDesc = getTitleFieldValue(scene, 'jStartDesc');
  const arrowText = trUpper(getTitleFieldValue(scene, 'jArrowText'));
  const endLabel = trUpper(getTitleFieldValue(scene, 'jEndLabel'));
  const endDesc = getTitleFieldValue(scene, 'jEndDesc');

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(
    ctx,
    width * (isPortrait ? 0.5 : 0.78),
    height * (isPortrait ? 0.66 : 0.34),
    Math.max(width, height) * 0.44,
    palette.accent,
    light ? 0.12 : 0.24
  );
  if (!light) drawVignette(ctx, width, height, 0.38);

  const padX = isPortrait ? 58 : 104;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 124 : 74;
  const bottomLimit = height - safeBottom - 36;
  const usableH = bottomLimit - topSafe;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  // Main Headline
  const hFit = fitTextLayout(ctx, heading, usableW - 40, isPortrait ? 74 : 78, 38, 2, 900, FONT_DISPLAY);
  const hH = hFit.lines.length * hFit.fontSize * 1.12 + 28;
  const hIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.42));
  ctx.save();
  ctx.globalAlpha *= hIn;
  ctx.translate(0, (1 - hIn) * -28 - exit * 20);
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  hFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, topSafe + (li + 0.5) * hFit.fontSize * 1.12);
  });
  ctx.restore();

  const areaTop = topSafe + hH + 40;
  const areaH = Math.max(360, usableH - hH - 40);

  const drawStepCard = (
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    desc: string,
    isApex: boolean,
    pVal: number
  ) => {
    ctx.save();
    ctx.globalAlpha *= clamp(pVal);
    ctx.translate(0, (1 - clamp(pVal)) * 36);

    ctx.save();
    ctx.shadowColor = isApex ? hexToRgba(palette.accent, 0.4) : light ? 'rgba(15,23,42,0.1)' : 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = isApex ? 44 : 22;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = isApex
      ? palette.accent
      : light
        ? hexToRgba(palette.card, 0.94)
        : hexToRgba(palette.card, 0.88);
    drawRoundedRect(ctx, x, y, w, h, 26);
    ctx.fill();
    ctx.restore();

    if (!isApex) {
      ctx.strokeStyle = hexToRgba(palette.text, 0.22);
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, x, y, w, h, 26);
      ctx.stroke();
    } else {
      drawSheen(ctx, x, y, w, h, 26, globalTime * 0.3, '#FFFFFF', 0.22);
    }

    const lf = fitTextLayout(ctx, label, w - 56, isPortrait ? 38 : 34, 20, 1, 900, FONT_MONO);
    const df = fitTextLayout(ctx, desc, w - 56, isPortrait ? 32 : 29, 18, 2, 600, FONT_BODY);
    const fg = isApex ? getContrastText(palette.accent) : palette.text;

    ctx.font = `900 ${lf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = isApex ? fg : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lf.lines[0] || '', x + w / 2, y + h * 0.34);

    ctx.font = `600 ${df.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(fg, isApex ? 0.92 : 0.82);
    const dlh = df.fontSize * 1.24;
    df.lines.forEach((ln, li) => {
      ctx.fillText(ln, x + w / 2, y + h * 0.66 + (li - (df.lines.length - 1) / 2) * dlh);
    });
    ctx.restore();
  };

  const pStart = easeOutBackSoft(stageP(phase.enterRaw, 0.14, 0.42));
  const curveP = easeInOutCubic(stageP(phase.enterRaw, 0.28, 0.48));
  const pEnd = easeOutBackSoft(stageP(phase.enterRaw, 0.44, 0.44));

  if (isPortrait) {
    const cw = usableW - 40;
    const ch = Math.min(240, areaH * 0.31);
    const startX = padX + 20;
    const startY = areaTop;
    const endX = padX + 20;
    const endY = areaTop + areaH - ch - 20;

    // Vertical glowing climbing path
    const rx = width / 2;
    const py1 = startY + ch;
    const py2 = endY;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(rx, py1);
    ctx.lineTo(rx, lerp(py1, py2, curveP));
    ctx.stroke();

    if (curveP > 0.7) {
      const fy = py1 + ((globalTime * 150) % Math.max(10, py2 - py1));
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(rx, fy, 8, 0, Math.PI * 2);
      ctx.fill();
    }

    drawStepCard(startX, startY, cw, ch, startLabel, startDesc, false, pStart);
    drawStepCard(endX, endY, cw, ch, endLabel, endDesc, true, pEnd);

    // Center badge
    const midBy = (py1 + py2) / 2;
    ctx.save();
    ctx.translate(width / 2, midBy);
    ctx.scale(curveP, curveP);
    ctx.font = `800 24px ${FONT_MONO}`;
    const bw = Math.min(usableW - 80, Math.max(250, ctx.measureText(arrowText).width + 58));
    ctx.fillStyle = light ? '#0F172A' : '#111827';
    drawRoundedRect(ctx, -bw / 2, -32, bw, 64, 16);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(arrowText, 0, 1);
    ctx.restore();
  } else {
    // Diagonal rising trajectory! Start low-left -> Apex high-right
    const cw = Math.min(480, usableW * 0.34);
    const ch = Math.min(250, areaH * 0.52);
    const sx = padX;
    const sy = areaTop + areaH - ch - 24;
    const ex = padX + usableW - cw;
    const ey = areaTop + 14;

    const p1x = sx + cw;
    const p1y = sy + ch * 0.35;
    const p2x = ex;
    const p2y = ey + ch * 0.65;
    const cpx = (p1x + p2x) / 2;
    const cpy = p1y + 20;

    // Draw rising curve
    ctx.save();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const steps = 36;
    for (let i = 0; i <= steps * curveP; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const bx = mt * mt * p1x + 2 * mt * t * cpx + t * t * p2x;
      const by = mt * mt * p1y + 2 * mt * t * cpy + t * t * p2y;
      if (i === 0) ctx.moveTo(bx, by);
      else ctx.lineTo(bx, by);
    }
    ctx.stroke();

    // Moving comet dot along trajectory
    if (curveP > 0.7) {
      const ft = (globalTime * 0.6) % 1;
      const mt = 1 - ft;
      const bx = mt * mt * p1x + 2 * mt * ft * cpx + ft * ft * p2x;
      const by = mt * mt * p1y + 2 * mt * ft * cpy + ft * ft * p2y;
      ctx.fillStyle = '#FFFFFF';
      ctx.shadowColor = palette.accent;
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(bx, by, 8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    drawStepCard(sx, sy, cw, ch, startLabel, startDesc, false, pStart);
    drawStepCard(ex, ey, cw, ch, endLabel, endDesc, true, pEnd);

    // Floating milestone tag centered over curve
    const tagX = (p1x + p2x) / 2;
    const tagY = (p1y + p2y) / 2 - 48;
    ctx.save();
    ctx.translate(tagX, tagY);
    ctx.scale(curveP, curveP);
    ctx.font = `800 21px ${FONT_MONO}`;
    const bw = Math.min(usableW * 0.36, Math.max(220, ctx.measureText(arrowText).width + 48));
    ctx.fillStyle = light ? '#0F172A' : '#111827';
    drawRoundedRect(ctx, -bw / 2, -28, bw, 56, 14);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(arrowText, 0, 1);
    ctx.restore();
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 38. Yayın / Etkinlik Afişi Girişi
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioEventPoster(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const slogan = trUpper(getTitleFieldValue(scene, 'kicker'));
  const titleText = getTitleFieldValue(scene, 'title');
  const evDate = trUpper(getTitleFieldValue(scene, 'evDate'));
  const evTime = trUpper(getTitleFieldValue(scene, 'evTime'));
  const evPlatform = trUpper(getTitleFieldValue(scene, 'evPlatform'));
  const reminder = getTitleFieldValue(scene, 'subtitle');

  drawStudioBackground(sctx, 'radial');
  drawDepthPool(ctx, width / 2, height * 0.42, Math.max(width, height) * 0.48, palette.accent, light ? 0.14 : 0.28);
  if (!light) drawVignette(ctx, width, height, 0.48);
  drawAmbientDots(ctx, width, height, palette.accent, globalTime, 20, light ? 0.18 : 0.28, 38);

  const padX = isPortrait ? 58 : 118;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 116 : 68;
  const usableH = height - safeBottom - topSafe - 24;
  const posterW = Math.min(usableW, isPortrait ? 964 : 1500);
  const posterH = Math.min(usableH, isPortrait ? 1180 : 730);
  const px = (width - posterW) / 2;
  const py = topSafe + (usableH - posterH) * 0.46;

  const pIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.48));
  ctx.save();
  ctx.globalAlpha = masterAlpha * pIn;
  ctx.translate(width / 2, py + posterH / 2);
  ctx.scale(lerp(0.94, 1, pIn), lerp(0.94, 1, pIn));
  ctx.translate(-width / 2, -(py + posterH / 2));

  // Poster frame background
  ctx.save();
  ctx.shadowColor = light ? 'rgba(15,23,42,0.18)' : hexToRgba(palette.accent, 0.26);
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 20;
  ctx.fillStyle = light ? hexToRgba(palette.card, 0.96) : hexToRgba(palette.card, 0.92);
  drawRoundedRect(ctx, px, py, posterW, posterH, 32);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = hexToRgba(palette.accent, 0.72 + 0.2 * phase.pulse);
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, px, py, posterW, posterH, 32);
  ctx.stroke();

  // Inner thin poster frame
  ctx.strokeStyle = hexToRgba(palette.text, light ? 0.12 : 0.14);
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, px + 18, py + 18, posterW - 36, posterH - 36, 20);
  ctx.stroke();

  const innerW = posterW - (isPortrait ? 88 : 136);
  let curY = py + (isPortrait ? 78 : 66);

  // Top live slogan pill-free hairline strip
  const slFit = fitTextLayout(ctx, slogan, innerW, isPortrait ? 25 : 23, 15, 1, 800, FONT_MONO);
  ctx.font = `800 ${slFit.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`✦  ${slFit.lines[0] || ''}  ✦`, width / 2, curY);

  curY += isPortrait ? 62 : 52;

  // Giant Event Title
  const tFit = fitTextLayout(
    ctx,
    titleText,
    innerW,
    isPortrait ? 92 : 102,
    isPortrait ? 46 : 48,
    3,
    900,
    FONT_DISPLAY
  );
  const tlh = tFit.fontSize * 1.08;
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const ticketH = isPortrait ? 268 : 128;
  const titleMidY = curY + (py + posterH - ticketH - 126 - curY) / 2;
  tFit.lines.forEach((ln, li) => {
    const lnP = stageP(phase.enterRaw, 0.16 + li * 0.1, 0.45);
    drawMaskedLine(
      ctx,
      ln,
      width / 2,
      titleMidY + (li - (tFit.lines.length - 1) / 2) * tlh,
      tFit.fontSize,
      lnP,
      'center',
      'middle'
    );
  });

  // 3-field Event Ticket Stub Strip (Date | Time | Platform)
  const stubY = py + posterH - ticketH - 96;
  const stubIn = easeOutBackSoft(stageP(phase.enterRaw, 0.36, 0.44));
  const stubX = px + (posterW - innerW) / 2;
  ctx.save();
  ctx.globalAlpha *= clamp(stubIn);
  ctx.translate(0, (1 - clamp(stubIn)) * 28);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, stubX, stubY, innerW, ticketH, 20);
  ctx.fill();
  drawSheen(ctx, stubX, stubY, innerW, ticketH, 20, globalTime * 0.25, '#FFFFFF', 0.2);

  const fg = getContrastText(palette.accent);
  const fields = [
    { lbl: 'TARİH', val: evDate },
    { lbl: 'SAAT', val: evTime },
    { lbl: 'PLATFORM', val: evPlatform },
  ];

  fields.forEach((f, idx) => {
    const fw = isPortrait ? innerW : innerW / 3;
    const fh = isPortrait ? ticketH / 3 : ticketH;
    const fx = isPortrait ? stubX : stubX + idx * fw;
    const fy = isPortrait ? stubY + idx * fh : stubY;

    if (idx > 0) {
      ctx.strokeStyle = hexToRgba(fg, 0.28);
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      if (isPortrait) {
        ctx.moveTo(fx + 28, fy);
        ctx.lineTo(fx + fw - 28, fy);
      } else {
        ctx.moveTo(fx, fy + 22);
        ctx.lineTo(fx, fy + fh - 22);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.font = `700 ${isPortrait ? 16 : 16}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(fg, 0.78);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(f.lbl, fx + fw / 2, fy + fh * 0.3);

    const vf = fitTextLayout(ctx, f.val, fw - 36, isPortrait ? 30 : 30, 17, 1, 900, FONT_DISPLAY);
    ctx.font = `900 ${vf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = fg;
    ctx.fillText(vf.lines[0] || '', fx + fw / 2, fy + fh * 0.66);
  });
  ctx.restore();

  // Bottom small reminder note
  const remFit = fitTextLayout(ctx, reminder, innerW, isPortrait ? 26 : 24, 15, 2, 600, FONT_BODY);
  ctx.font = `600 ${remFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, 0.78);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  remFit.lines.forEach((ln, li) => {
    ctx.fillText(
      ln,
      width / 2,
      py + posterH - 52 + (li - (remFit.lines.length - 1) / 2) * remFit.fontSize * 1.24
    );
  });

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 39. Bölünmüş Başlık + Alt Etiketler (Modern YouTube)
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioSplitTags(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const titleText = getTitleFieldValue(scene, 'title');
  const tags = [
    getTitleFieldValue(scene, 'tag1'),
    getTitleFieldValue(scene, 'tag2'),
    getTitleFieldValue(scene, 'tag3'),
  ];
  const sign = trUpper(getTitleFieldValue(scene, 'channelSign'));

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * (isPortrait ? 0.5 : 0.28), height * 0.48, Math.max(width, height) * 0.46, palette.accent, light ? 0.1 : 0.22);
  if (!light) drawVignette(ctx, width, height, 0.36);

  const padX = isPortrait ? 60 : 108;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 132 : 84;
  const bottomLimit = height - safeBottom - 36;
  const usableH = bottomLimit - topSafe;

  ctx.save();
  ctx.globalAlpha = masterAlpha;

  const activeIdx = Math.floor(globalTime * 0.95) % 3;

  if (isPortrait) {
    // Stacked Modern YouTube Shorts split: big headline top, 3 chamfered tags bottom
    const tFit = fitTextLayout(ctx, titleText, usableW - 44, 108, 52, 3, 900, FONT_DISPLAY);
    const tlh = tFit.fontSize * 1.04;
    const headH = tFit.lines.length * tlh;
    const tagGap = 24;
    const tagH = 122;
    const totalH = headH + 64 + tagH * 3 + tagGap * 2;
    let curY = topSafe + (usableH - totalH - 64) * 0.44;

    // Thick vertical accent bar left of stacked headline
    const barP = easeOutExpo(stageP(phase.enterRaw, 0, 0.44));
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, padX, curY + 6, 12, (headH - 12) * barP, 6);
    ctx.fill();

    ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    tFit.lines.forEach((ln, li) => {
      const lnP = stageP(phase.enterRaw, 0.08 + li * 0.11, 0.44);
      drawMaskedLine(ctx, ln, padX + 36, curY + (li + 0.5) * tlh, tFit.fontSize, lnP, 'left', 'middle');
    });

    curY += headH + 64;
    tags.forEach((tag, idx) => {
      const tP = easeOutExpo(stageP(phase.enterRaw, 0.28 + idx * 0.12, 0.44));
      const lit = idx === activeIdx && phase.phaseName === 'hold';
      const ty = curY + idx * (tagH + tagGap);
      ctx.save();
      ctx.globalAlpha *= tP;
      ctx.translate((1 - tP) * 90 + (lit ? 8 : 0), 0);
      ctx.fillStyle = lit ? palette.accent : hexToRgba(palette.card, light ? 0.96 : 0.9);
      drawChamfer(ctx, padX, ty, usableW, tagH, 20);
      ctx.fill();
      ctx.strokeStyle = lit ? palette.accent : hexToRgba(palette.accent, 0.42);
      ctx.lineWidth = 2.4;
      ctx.stroke();

      const tf = fitTextLayout(ctx, tag, usableW - 110, 38, 22, 1, 800, FONT_DISPLAY);
      ctx.font = `800 ${tf.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = lit ? getContrastText(palette.accent) : palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(tf.lines[0] || '', padX + 36, ty + tagH / 2 + 1);

      ctx.font = `800 22px ${FONT_MONO}`;
      ctx.fillStyle = lit ? getContrastText(palette.accent) : palette.accent;
      ctx.textAlign = 'right';
      ctx.fillText(`0${idx + 1}`, padX + usableW - 32, ty + tagH / 2 + 1);
      ctx.restore();
    });
  } else {
    // True 16:9 Split Grid: Left Giant Headline | Right 3 Stacked Tag Plates
    const gap = 74;
    const leftW = usableW * 0.52;
    const rightW = usableW - leftW - gap;
    const midY = topSafe + usableH * 0.46;

    const tFit = fitTextLayout(ctx, titleText, leftW - 44, 114, 52, 3, 900, FONT_DISPLAY);
    const tlh = tFit.fontSize * 1.04;
    const headH = tFit.lines.length * tlh;
    const hy = midY - headH / 2;

    const barP = easeOutExpo(stageP(phase.enterRaw, 0, 0.44));
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, padX, hy + 8, 14, (headH - 16) * barP, 7);
    ctx.fill();

    ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    tFit.lines.forEach((ln, li) => {
      const lnP = stageP(phase.enterRaw, 0.08 + li * 0.11, 0.44);
      drawMaskedLine(ctx, ln, padX + 42, hy + (li + 0.5) * tlh, tFit.fontSize, lnP, 'left', 'middle');
    });

    const rightX = padX + leftW + gap;
    const tagGap = 24;
    const tagH = 114;
    const rStartY = midY - (tagH * 3 + tagGap * 2) / 2;
    tags.forEach((tag, idx) => {
      const tP = easeOutExpo(stageP(phase.enterRaw, 0.24 + idx * 0.12, 0.44));
      const lit = idx === activeIdx && phase.phaseName === 'hold';
      const ty = rStartY + idx * (tagH + tagGap);
      ctx.save();
      ctx.globalAlpha *= tP;
      ctx.translate((1 - tP) * 110 + (lit ? -10 : 0), 0);
      ctx.fillStyle = lit ? palette.accent : hexToRgba(palette.card, light ? 0.96 : 0.9);
      drawChamfer(ctx, rightX, ty, rightW, tagH, 18);
      ctx.fill();
      ctx.strokeStyle = lit ? palette.accent : hexToRgba(palette.accent, 0.42);
      ctx.lineWidth = 2.4;
      ctx.stroke();

      const tf = fitTextLayout(ctx, tag, rightW - 106, 33, 20, 2, 800, FONT_DISPLAY);
      ctx.font = `800 ${tf.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = lit ? getContrastText(palette.accent) : palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      tf.lines.forEach((ln, li) => {
        ctx.fillText(ln, rightX + 34, ty + tagH / 2 + (li - (tf.lines.length - 1) / 2) * tf.fontSize * 1.18);
      });

      ctx.font = `800 20px ${FONT_MONO}`;
      ctx.fillStyle = lit ? getContrastText(palette.accent) : palette.accent;
      ctx.textAlign = 'right';
      ctx.fillText(`0${idx + 1}`, rightX + rightW - 28, ty + tagH / 2 + 1);
      ctx.restore();
    });
  }

  // Bottom-right Channel Signature
  if (sign) {
    const sIn = easeOutCubic(stageP(phase.enterRaw, 0.56, 0.4));
    ctx.save();
    ctx.globalAlpha *= sIn;
    ctx.font = `800 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.72);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(sign, width - padX, bottomLimit - 6);
    ctx.restore();
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 40. Hızlı Çizgi / Uyarı Kancası ("Sakın Yapma!")
// ─────────────────────────────────────────────────────────────────────────────

function titleStudioWarningHook(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const masterAlpha = 1 - exit;

  const badge = trUpper(getTitleFieldValue(scene, 'kicker'));
  const heading = trUpper(getTitleFieldValue(scene, 'title'));
  const insteadLine = getTitleFieldValue(scene, 'insteadLine');
  const warnWord = trUpper(getTitleFieldValue(scene, 'warnWord'));

  const hazardRed = '#EF4444';
  const hazardAmber = '#F59E0B';

  drawStudioBackground(sctx, 'minimal');
  drawDepthPool(ctx, width / 2, height * 0.42, Math.max(width, height) * 0.48, hazardRed, light ? 0.1 : 0.24);
  if (!light) drawVignette(ctx, width, height, 0.46);

  // Subtle animated hazard chevron stripe band at top & cleanly above waveform bottom
  const drawHazardStripe = (sy: number, sh: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, sy, width, sh);
    ctx.clip();
    const step = 48;
    const shift = (globalTime * 48) % step;
    ctx.fillStyle = hexToRgba(hazardAmber, light ? 0.2 : 0.24);
    for (let x = -step * 2 + shift; x < width + step * 2; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, sy + sh);
      ctx.lineTo(x + 22, sy + sh);
      ctx.lineTo(x + 42, sy);
      ctx.lineTo(x + 20, sy);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };

  ctx.save();
  ctx.globalAlpha = masterAlpha;
  drawHazardStripe(isPortrait ? 52 : 28, 16);
  drawHazardStripe(height - safeBottom - 26, 14);

  const padX = isPortrait ? 60 : 112;
  const usableW = width - padX * 2;
  const topSafe = isPortrait ? 132 : 84;
  const bottomLimit = height - safeBottom - 54;
  const midY = topSafe + (bottomLimit - topSafe) * 0.47;

  // Dynamic razor diagonal accent bars slicing behind title
  const slashP = easeOutExpo(stageP(phase.enterRaw, 0.08, 0.44));
  ctx.save();
  ctx.translate(width / 2, midY - 24);
  ctx.rotate(-0.045);
  ctx.fillStyle = hexToRgba(hazardRed, 0.16 * slashP);
  ctx.fillRect(-usableW * 0.55 * slashP, -108, usableW * 1.1 * slashP, 216);
  ctx.restore();

  // Top "!" Warning Badge
  const bIn = easeOutBackSoft(stageP(phase.enterRaw, 0, 0.4));
  ctx.save();
  ctx.translate(width / 2, midY - (isPortrait ? 236 : 206));
  ctx.scale(bIn, bIn);
  ctx.globalAlpha *= clamp(bIn);
  ctx.font = `900 ${isPortrait ? 26 : 24}px ${FONT_MONO}`;
  const bw = Math.min(usableW * 0.85, Math.max(240, ctx.measureText(badge).width + 64));
  ctx.fillStyle = hazardRed;
  drawRoundedRect(ctx, -bw / 2, -32, bw, 64, 12);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const bf = fitTextLayout(ctx, badge, bw - 34, isPortrait ? 25 : 23, 15, 1, 900, FONT_MONO);
  ctx.font = `900 ${bf.fontSize}px ${FONT_MONO}`;
  ctx.fillText(bf.lines[0] || '', 0, 1);
  ctx.restore();

  // Monumental Punchy Warning Headline ("SAKIN YAPMA!")
  const hFit = fitTextLayout(
    ctx,
    heading,
    usableW - 20,
    isPortrait ? 124 : 138,
    isPortrait ? 58 : 66,
    2,
    900,
    FONT_DISPLAY
  );
  const hIn = easeOutBackSoft(stageP(phase.enterRaw, 0.12, 0.44));
  const hlh = hFit.fontSize * 1.04;
  ctx.save();
  ctx.translate(width / 2, midY - (isPortrait ? 32 : 24));
  ctx.scale(lerp(1.22, 1, hIn), lerp(1.22, 1, hIn));
  ctx.globalAlpha *= clamp(hIn);
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  hFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, 0, (li - (hFit.lines.length - 1) / 2) * hlh);
  });
  ctx.restore();

  // Contrasting "Bunun yerine..." calm solution strip
  const solY = midY + (hFit.lines.length * hlh) / 2 + (isPortrait ? 36 : 32);
  const sIn = easeOutCubic(stageP(phase.enterRaw, 0.34, 0.44));
  const sFit = fitTextLayout(ctx, insteadLine, usableW - 76, isPortrait ? 35 : 34, 20, 2, 700, FONT_BODY);
  const sH = Math.max(88, sFit.lines.length * sFit.fontSize * 1.28 + 38);
  ctx.save();
  ctx.globalAlpha *= sIn;
  ctx.translate(0, (1 - sIn) * 24);
  ctx.fillStyle = light ? hexToRgba(palette.card, 0.96) : hexToRgba(palette.card, 0.92);
  drawRoundedRect(ctx, padX + (isPortrait ? 0 : 90), solY, usableW - (isPortrait ? 0 : 180), sH, 18);
  ctx.fill();
  ctx.strokeStyle = hexToRgba('#10B981', 0.72);
  ctx.lineWidth = 2.6;
  ctx.stroke();

  ctx.font = `700 ${sFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  sFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, solY + sH / 2 + (li - (sFit.lines.length - 1) / 2) * sFit.fontSize * 1.26);
  });
  ctx.restore();

  // Bottom pulsing emphasis word
  if (warnWord) {
    const wY = solY + sH + (isPortrait ? 44 : 36);
    const wIn = easeOutCubic(stageP(phase.enterRaw, 0.5, 0.4));
    const pulse = 1 + 0.045 * Math.sin(globalTime * 4.8);
    ctx.save();
    ctx.translate(width / 2, wY + 28);
    ctx.scale(pulse, pulse);
    ctx.globalAlpha *= wIn;
    const wf = fitTextLayout(ctx, warnWord, usableW - 40, isPortrait ? 38 : 34, 20, 1, 900, FONT_MONO);
    ctx.font = `900 ${wf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = hazardAmber;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`→  ${wf.lines[0] || ''}  ←`, 0, 0);
    ctx.restore();
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher for Title Templates 31–40
// ─────────────────────────────────────────────────────────────────────────────

export function renderTitleStudioTemplate(
  id: number,
  scene: TitleScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 31:
      titleStudioStatHook(scene, sctx);
      break;
    case 32:
      titleStudioMagazine(scene, sctx);
      break;
    case 33:
      titleStudioRules(scene, sctx);
      break;
    case 34:
      titleStudioMystery(scene, sctx);
      break;
    case 35:
      titleStudioDifficulty(scene, sctx);
      break;
    case 36:
      titleStudioDevlog(scene, sctx);
      break;
    case 37:
      titleStudioJourney(scene, sctx);
      break;
    case 38:
      titleStudioEventPoster(scene, sctx);
      break;
    case 39:
      titleStudioSplitTags(scene, sctx);
      break;
    case 40:
    default:
      titleStudioWarningHook(scene, sctx);
      break;
  }
}
