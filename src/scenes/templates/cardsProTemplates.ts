import { CardsScene } from '../../types';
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
import { getCardsFieldValue } from '../cardsTemplateFields';

// ─────────────────────────────────────────────────────────────────────────────
// Shared helpers scoped exclusively to Kartlar / Vurgu templates 21–30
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
  g.addColorStop(0.55, hexToRgba(color, alpha * 0.24));
  g.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(cx - rx, cy - rx, rx * 2, rx * 2);
}

function drawCardShell(
  ctx: CanvasRenderingContext2D,
  box: Box,
  radius: number,
  fill: string,
  border: string,
  light: boolean,
  shadowAlpha = 0.42,
  lineWidth = 2.2
): void {
  ctx.save();
  ctx.shadowColor = light ? `rgba(15,23,42,${shadowAlpha * 0.32})` : `rgba(0,0,0,${shadowAlpha})`;
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = fill;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  ctx.restore();

  if (lineWidth > 0) {
    ctx.save();
    ctx.strokeStyle = border;
    ctx.lineWidth = lineWidth;
    drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.stroke();
    ctx.restore();
  }
}

function drawFrameGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  time: number,
  speed = 0.2,
  alpha = 0.85
): void {
  const perim = Math.max(100, 2 * (w + h));
  const segLen = Math.min(perim * 0.16, 170);
  const offset = -((time * speed * perim) % perim);
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.setLineDash([segLen, perim]);
  ctx.lineDashOffset = offset;
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.stroke();
  ctx.setLineDash([]);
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
  lw = 2.6
): void {
  const l = Math.min(len, w * 0.25, h * 0.25);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(x, y + l);
  ctx.lineTo(x, y);
  ctx.lineTo(x + l, y);
  ctx.moveTo(x + w - l, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + l);
  ctx.moveTo(x, y + h - l);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + l, y + h);
  ctx.moveTo(x + w - l, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - l);
  ctx.stroke();
  ctx.restore();
}

function drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bg: string,
  fg: string,
  fontSize: number,
  align: 'left' | 'center' | 'right' = 'left',
  borderColor?: string
): { x: number; y: number; w: number; h: number } {
  const clean = (text || '').trim();
  if (!clean) return { x, y, w: 0, h: 0 };
  ctx.save();
  ctx.font = `800 ${fontSize}px ${FONT_MONO}`;
  const padX = Math.round(fontSize * 0.92);
  const h = Math.round(fontSize * 2.02);
  const w = Math.max(h * 1.45, ctx.measureText(clean).width + padX * 2);
  const drawX = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.fillStyle = bg;
  drawRoundedRect(ctx, drawX, y, w, h, h / 2);
  ctx.fill();
  if (borderColor) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, drawX, y, w, h, h / 2);
    ctx.stroke();
  }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, drawX + w / 2, y + h / 2 + 1);
  ctx.restore();
  return { x: drawX, y, w, h };
}

function drawTextLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
  align: CanvasTextAlign = 'left'
): void {
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  lines.forEach((ln, i) => ctx.fillText(ln, x, y + i * lineHeight));
}

// ─────────────────────────────────────────────────────────────────────────────
// 21. Detaylı Oyun Künyesi Kartı
// ─────────────────────────────────────────────────────────────────────────────
function cardsGameDossier(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.72, usableH * 0.48, width * 0.42, palette.accent, light ? 0.1 : 0.18);

  const catTag = trUpper(getCardsFieldValue(scene, 'categoryTag'));
  const genre = trUpper(getCardsFieldValue(scene, 'genreBadge'));
  const title = getCardsFieldValue(scene, 'title');
  const devYear = getCardsFieldValue(scene, 'devYear');
  const sizePrice = trUpper(getCardsFieldValue(scene, 'sizePrice'));
  const scoreVal = getCardsFieldValue(scene, 'scoreValue');
  const scoreLabel = trUpper(getCardsFieldValue(scene, 'scoreLabel'));
  const subtitle = getCardsFieldValue(scene, 'subtitle');

  const eCard = easeOutExpo(stageP(phase.enterRaw, 0.0, 0.55));
  const eScore = easeOutBackSoft(stageP(phase.enterRaw, 0.28, 0.48));
  const eText = easeOutQuint(stageP(phase.enterRaw, 0.16, 0.52));
  const ex = easeInOutCubic(phase.exitRaw);

  const padX = isPortrait ? 48 : 116;
  const cardW = width - padX * 2;
  const cardH = isPortrait ? Math.min(usableH - 180, 960) : Math.min(usableH - 160, 560);
  const cardX = padX;
  const cardY = (usableH - cardH) / 2 + Math.sin(globalTime * 1.35) * 5;
  const box: Box = { x: cardX, y: cardY, w: cardW, h: cardH };

  ctx.save();
  ctx.globalAlpha = eCard * (1 - ex);
  ctx.translate(0, lerp(44, 0, eCard) - ex * 28);

  drawCardShell(ctx, box, 30, light ? '#FFFFFF' : palette.card, hexToRgba(palette.accent, 0.55), light, 0.5, 2.8);
  drawFrameGlint(ctx, box.x, box.y, box.w, box.h, 30, palette.accent, globalTime, 0.16, 0.9);
  drawCornerTicks(ctx, box.x - 14, box.y - 14, box.w + 28, box.h + 28, 30, palette.accent, 2.6);

  // Subtle decorative accent strip along left edge
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, box.x, box.y, 12, box.h, 8);
  ctx.fill();

  const innerPad = isPortrait ? 44 : 58;
  if (isPortrait) {
    // Portrait: metadata stacked top, sculpted score box anchored cleanly at bottom
    const p1 = drawPill(ctx, catTag, box.x + innerPad, box.y + innerPad, palette.accent, getContrastText(palette.accent), 18, 'left');
    drawPill(ctx, genre, box.x + innerPad, p1.y + p1.h + 14, hexToRgba(palette.text, 0.08), palette.text, 17, 'left', hexToRgba(palette.text, 0.2));

    const tY = p1.y + p1.h + 76;
    const tFit = fitText(ctx, title, box.w - innerPad * 2, 72, 38, 2, 900, FONT_DISPLAY);
    ctx.save();
    ctx.globalAlpha *= eText;
    ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawTextLines(ctx, tFit.lines, box.x + innerPad, tY, tFit.fontSize * 1.04);

    const metaY = tY + tFit.lines.length * tFit.fontSize * 1.04 + 24;
    ctx.font = `700 24px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.8);
    ctx.fillText(devYear, box.x + innerPad, metaY, box.w - innerPad * 2);

    const szPill = drawPill(
      ctx,
      sizePrice,
      box.x + innerPad,
      metaY + 48,
      hexToRgba(palette.accent, 0.14),
      palette.accent,
      19,
      'left',
      hexToRgba(palette.accent, 0.45)
    );

    const subY = szPill.y + szPill.h + 32;
    const sFit = fitText(ctx, subtitle, box.w - innerPad * 2, 26, 18, 4, 500, FONT_BODY);
    ctx.font = `500 ${sFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.85);
    drawTextLines(ctx, sFit.lines, box.x + innerPad, subY, sFit.fontSize * 1.32);
    ctx.restore();

    // Bottom score showcase block
    const sbH = 186;
    const sbBox: Box = { x: box.x + innerPad, y: box.y + box.h - sbH - innerPad, w: box.w - innerPad * 2, h: sbH };
    ctx.save();
    ctx.globalAlpha *= clamp(eScore, 0, 1);
    drawCardShell(ctx, sbBox, 22, palette.accent, palette.accent, light, 0.35, 0);
    ctx.font = `900 72px ${FONT_MONO}`;
    ctx.fillStyle = getContrastText(palette.accent);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scoreVal, sbBox.x + sbBox.w / 2, sbBox.y + sbBox.h * 0.44, sbBox.w - 36);
    ctx.font = `800 18px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(getContrastText(palette.accent), 0.86);
    ctx.fillText(scoreLabel, sbBox.x + sbBox.w / 2, sbBox.y + sbBox.h * 0.78, sbBox.w - 36);
    ctx.restore();
  } else {
    // 16:9: Left dossier metadata + right sculpted glowing score panel
    const scoreW = 340;
    const contentW = box.w - innerPad * 2 - scoreW - 48;

    const p1 = drawPill(ctx, catTag, box.x + innerPad, box.y + innerPad, palette.accent, getContrastText(palette.accent), 18, 'left');
    drawPill(ctx, genre, p1.x + p1.w + 14, box.y + innerPad, hexToRgba(palette.text, 0.08), palette.text, 17, 'left', hexToRgba(palette.text, 0.2));

    const tY = box.y + innerPad + p1.h + 34;
    const tFit = fitText(ctx, title, contentW, 74, 38, 2, 900, FONT_DISPLAY);
    ctx.save();
    ctx.globalAlpha *= eText;
    ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawTextLines(ctx, tFit.lines, box.x + innerPad, tY, tFit.fontSize * 1.05);

    const rowY = tY + tFit.lines.length * tFit.fontSize * 1.05 + 24;
    ctx.font = `700 24px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.82);
    ctx.fillText(devYear, box.x + innerPad, rowY, contentW);

    const szP = drawPill(
      ctx,
      sizePrice,
      box.x + innerPad,
      rowY + 46,
      hexToRgba(palette.accent, 0.14),
      palette.accent,
      19,
      'left',
      hexToRgba(palette.accent, 0.48)
    );

    const subY = szP.y + szP.h + 32;
    const sFit = fitText(ctx, subtitle, contentW, 25, 17, 3, 500, FONT_BODY);
    ctx.font = `500 ${sFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.84);
    drawTextLines(ctx, sFit.lines, box.x + innerPad, subY, sFit.fontSize * 1.32);
    ctx.restore();

    // Vertical divider
    const divX = box.x + box.w - innerPad - scoreW - 24;
    ctx.strokeStyle = hexToRgba(palette.text, 0.14);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(divX, box.y + innerPad);
    ctx.lineTo(divX, box.y + box.h - innerPad);
    ctx.stroke();

    // Right glowing score block
    const sbBox: Box = { x: divX + 24, y: box.y + innerPad + 14, w: scoreW, h: box.h - innerPad * 2 - 28 };
    const breath = 1 + 0.02 * Math.sin(globalTime * 2.5);
    ctx.save();
    ctx.globalAlpha *= clamp(eScore, 0, 1);
    const scx = sbBox.x + sbBox.w / 2;
    const scy = sbBox.y + sbBox.h / 2;
    ctx.translate(scx, scy);
    ctx.scale(lerp(0.75, 1, clamp(eScore, 0, 1)) * breath, lerp(0.75, 1, clamp(eScore, 0, 1)) * breath);
    ctx.translate(-scx, -scy);

    drawCardShell(ctx, sbBox, 26, palette.accent, palette.accent, light, 0.45, 0);
    ctx.font = `900 74px ${FONT_MONO}`;
    ctx.fillStyle = getContrastText(palette.accent);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scoreVal, scx, scy - 20, sbBox.w - 30);

    ctx.strokeStyle = hexToRgba(getContrastText(palette.accent), 0.35);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(scx - 70, scy + 38);
    ctx.lineTo(scx + 70, scy + 38);
    ctx.stroke();

    ctx.font = `800 18px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(getContrastText(palette.accent), 0.9);
    ctx.fillText(scoreLabel, scx, scy + 72, sbBox.w - 30);
    ctx.restore();
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 22. İki Seçenekli Karar Kartı (A mı B mi?)
// ─────────────────────────────────────────────────────────────────────────────
function cardsDecisionAB(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.25, usableH * 0.52, width * 0.34, palette.accent, light ? 0.08 : 0.14);
  drawDepthPool(ctx, width * 0.75, usableH * 0.52, width * 0.34, '#38BDF8', light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const midBadge = trUpper(getCardsFieldValue(scene, 'midBadge') || 'YA DA');
  const subtitle = getCardsFieldValue(scene, 'subtitle');

  const padX = isPortrait ? 48 : 96;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eL = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.52));
  const eR = easeOutExpo(stageP(phase.enterRaw, 0.2, 0.52));
  const eMid = easeOutBackSoft(stageP(phase.enterRaw, 0.35, 0.42));
  const eFoot = easeOutQuint(stageP(phase.enterRaw, 0.38, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 66 : 52;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 58 : 54, 30, 2, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  drawTextLines(ctx, tFit.lines, width / 2, topY, tFit.fontSize * 1.1, 'center');
  ctx.restore();

  const footH = isPortrait ? 86 : 70;
  const footY = usableH - footH - (isPortrait ? 38 : 34);
  const bodyY = topY + Math.max(1, tFit.lines.length) * tFit.fontSize * 1.1 + (isPortrait ? 40 : 38);
  const bodyH = Math.max(260, footY - bodyY - (isPortrait ? 36 : 38));

  const drawOptionCard = (
    box: Box,
    tag: string,
    head: string,
    l1: string,
    l2: string,
    accentCol: string,
    enter: number,
    slideDir: number,
    phaseOff: number
  ) => {
    const floatY = Math.sin(globalTime * 1.65 + phaseOff) * 5;
    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(lerp(slideDir * 60, 0, enter), floatY);

    drawCardShell(ctx, box, 26, light ? '#FFFFFF' : palette.card, hexToRgba(accentCol, 0.65), light, 0.44, 2.8);
    ctx.fillStyle = accentCol;
    drawRoundedRect(ctx, box.x + 28, box.y, box.w - 56, 7, 4);
    ctx.fill();

    const p = drawPill(ctx, trUpper(tag), box.x + 34, box.y + 30, accentCol, getContrastText(accentCol), isPortrait ? 18 : 19, 'left');
    const hf = fitText(ctx, head, box.w - 68, isPortrait ? 42 : 44, 24, 2, 900, FONT_DISPLAY);
    const hy = p.y + p.h + 26;
    ctx.font = `900 ${hf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawTextLines(ctx, hf.lines, box.x + 34, hy, hf.fontSize * 1.12);

    const listStart = hy + hf.lines.length * hf.fontSize * 1.12 + 28;
    const rowH = isPortrait ? 66 : 70;
    [l1, l2].forEach((ln, idx) => {
      if (!ln.trim()) return;
      const ry = listStart + idx * (rowH + 14);
      if (ry + rowH > box.y + box.h - 20) return;
      ctx.fillStyle = hexToRgba(accentCol, light ? 0.08 : 0.12);
      drawRoundedRect(ctx, box.x + 30, ry, box.w - 60, rowH, 14);
      ctx.fill();
      ctx.fillStyle = accentCol;
      ctx.beginPath();
      ctx.arc(box.x + 56, ry + rowH / 2, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `700 ${isPortrait ? 24 : 23}px ${FONT_BODY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(ln, box.x + 78, ry + rowH / 2, box.w - 118);
    });
    ctx.restore();
  };

  let midCx = width / 2;
  let midCy = bodyY + bodyH / 2;

  if (isPortrait) {
    const gapY = 66;
    const cH = (bodyH - gapY) / 2;
    drawOptionCard(
      { x: padX, y: bodyY, w: width - padX * 2, h: cH },
      getCardsFieldValue(scene, 'leftTag'),
      getCardsFieldValue(scene, 'leftTitle'),
      getCardsFieldValue(scene, 'leftLine1'),
      getCardsFieldValue(scene, 'leftLine2'),
      palette.accent,
      eL,
      -1,
      0
    );
    drawOptionCard(
      { x: padX, y: bodyY + cH + gapY, w: width - padX * 2, h: cH },
      getCardsFieldValue(scene, 'rightTag'),
      getCardsFieldValue(scene, 'rightTitle'),
      getCardsFieldValue(scene, 'rightLine1'),
      getCardsFieldValue(scene, 'rightLine2'),
      '#38BDF8',
      eR,
      1,
      1.8
    );
    midCy = bodyY + cH + gapY / 2;
  } else {
    const gapX = 96;
    const cW = (width - padX * 2 - gapX) / 2;
    drawOptionCard(
      { x: padX, y: bodyY, w: cW, h: bodyH },
      getCardsFieldValue(scene, 'leftTag'),
      getCardsFieldValue(scene, 'leftTitle'),
      getCardsFieldValue(scene, 'leftLine1'),
      getCardsFieldValue(scene, 'leftLine2'),
      palette.accent,
      eL,
      -1,
      0
    );
    drawOptionCard(
      { x: padX + cW + gapX, y: bodyY, w: cW, h: bodyH },
      getCardsFieldValue(scene, 'rightTag'),
      getCardsFieldValue(scene, 'rightTitle'),
      getCardsFieldValue(scene, 'rightLine1'),
      getCardsFieldValue(scene, 'rightLine2'),
      '#38BDF8',
      eR,
      1,
      1.8
    );
  }

  // Center diamond badge ("YA DA")
  const r = (isPortrait ? 44 : 52) * (0.96 + 0.05 * Math.sin(globalTime * 3.1));
  ctx.save();
  ctx.globalAlpha = clamp(eMid, 0, 1) * (1 - ex);
  ctx.translate(midCx, midCy);
  ctx.scale(lerp(0.3, 1, clamp(eMid, 0, 1)), lerp(0.3, 1, clamp(eMid, 0, 1)));
  ctx.shadowColor = hexToRgba(palette.accent, 0.55);
  ctx.shadowBlur = 28;
  ctx.fillStyle = palette.accent;
  drawDiamond(ctx, 0, 0, r);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = light ? '#FFFFFF' : palette.background;
  ctx.lineWidth = 4;
  drawDiamond(ctx, 0, 0, r);
  ctx.stroke();
  ctx.font = `900 ${isPortrait ? 18 : 20}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(midBadge, 0, 1, r * 1.4);
  ctx.restore();

  // Bottom recommendation strip
  ctx.save();
  ctx.globalAlpha = eFoot * (1 - ex);
  const footBox: Box = { x: padX, y: footY, w: width - padX * 2, h: footH };
  drawCardShell(ctx, footBox, 16, light ? '#FFFFFF' : palette.card, hexToRgba(palette.text, 0.16), light, 0.22, 1.8);
  ctx.font = `700 ${isPortrait ? 22 : 24}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(subtitle, width / 2, footY + footH / 2, footBox.w - 40);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 23. 3'lü Aşama / Yol Haritası Kartları
// ─────────────────────────────────────────────────────────────────────────────
function cardsRoadmap3(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.5, width * 0.48, palette.accent, light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const subtitle = getCardsFieldValue(scene, 'subtitle');
  const steps = [
    { tag: trUpper(getCardsFieldValue(scene, 's1Tag')), head: getCardsFieldValue(scene, 's1Title'), desc: getCardsFieldValue(scene, 's1Desc') },
    { tag: trUpper(getCardsFieldValue(scene, 's2Tag')), head: getCardsFieldValue(scene, 's2Title'), desc: getCardsFieldValue(scene, 's2Desc') },
    { tag: trUpper(getCardsFieldValue(scene, 's3Tag')), head: getCardsFieldValue(scene, 's3Title'), desc: getCardsFieldValue(scene, 's3Desc') },
  ];

  const padX = isPortrait ? 48 : 88;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.42));
  const eLine = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.72));
  const eFoot = easeOutQuint(stageP(phase.enterRaw, 0.45, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 66 : 52;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 54, 30, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const footH = isPortrait ? 86 : 74;
  const footY = usableH - footH - (isPortrait ? 38 : 38);
  const bodyY = topY + tFit.fontSize + (isPortrait ? 42 : 48);
  const bodyH = Math.max(300, footY - bodyY - 40);

  if (isPortrait) {
    // Vertical connected roadmap
    const railX = padX + 26;
    const gapY = 30;
    const cardH = (bodyH - gapY * 2) / 3;
    const lineEnd = bodyY + cardH * 2.5 + gapY * 2;
    const lineStart = bodyY + cardH * 0.5;

    ctx.save();
    ctx.globalAlpha = 1 - ex;
    ctx.strokeStyle = hexToRgba(palette.text, 0.16);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(railX, lineStart);
    ctx.lineTo(railX, lineEnd);
    ctx.stroke();

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(railX, lineStart);
    ctx.lineTo(railX, lerp(lineStart, lineEnd, eLine));
    ctx.stroke();
    ctx.restore();

    steps.forEach((st, idx) => {
      const cy = bodyY + idx * (cardH + gapY);
      const nodeY = cy + cardH / 2;
      const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.12 + idx * 0.14, 0.45));
      const box: Box = { x: railX + 46, y: cy, w: width - padX - (railX + 46), h: cardH };

      ctx.save();
      ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
      ctx.translate(lerp(42, 0, clamp(enter, 0, 1)), Math.sin(globalTime * 1.6 + idx) * 3);

      // Milestone node
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(railX, nodeY, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `900 18px ${FONT_MONO}`;
      ctx.fillStyle = getContrastText(palette.accent);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), railX, nodeY + 1);

      drawCardShell(ctx, box, 22, light ? '#FFFFFF' : palette.card, idx === 2 ? palette.accent : hexToRgba(palette.text, 0.2), light, 0.36, idx === 2 ? 2.8 : 2);
      const p = drawPill(ctx, st.tag, box.x + 26, box.y + 22, hexToRgba(palette.accent, 0.16), palette.accent, 16, 'left');
      ctx.font = `800 32px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(st.head, box.x + 26, p.y + p.h + 14, box.w - 52);
      const df = fitText(ctx, st.desc, box.w - 52, 22, 16, 2, 500, FONT_BODY);
      ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(palette.text, 0.8);
      drawTextLines(ctx, df.lines, box.x + 26, p.y + p.h + 58, df.fontSize * 1.28);
      ctx.restore();
    });
  } else {
    // 16:9 Horizontal connected roadmap with animated glowing progress rail
    const gapX = 52;
    const cardW = (width - padX * 2 - gapX * 2) / 3;
    const railY = bodyY + 26;
    const railStart = padX + cardW / 2;
    const railEnd = width - padX - cardW / 2;

    ctx.save();
    ctx.globalAlpha = 1 - ex;
    ctx.strokeStyle = hexToRgba(palette.text, 0.18);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(railStart, railY);
    ctx.lineTo(railEnd, railY);
    ctx.stroke();

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(railStart, railY);
    ctx.lineTo(lerp(railStart, railEnd, eLine), railY);
    ctx.stroke();
    ctx.restore();

    steps.forEach((st, idx) => {
      const cx = padX + idx * (cardW + gapX);
      const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.12 + idx * 0.14, 0.45));
      const box: Box = { x: cx, y: railY + 46, w: cardW, h: bodyH - 46 };
      const nodeX = cx + cardW / 2;

      ctx.save();
      ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
      ctx.translate(0, lerp(44, 0, clamp(enter, 0, 1)) + Math.sin(globalTime * 1.6 + idx * 1.3) * 4);

      ctx.shadowColor = hexToRgba(palette.accent, 0.55);
      ctx.shadowBlur = 18;
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(nodeX, railY, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.font = `900 22px ${FONT_MONO}`;
      ctx.fillStyle = getContrastText(palette.accent);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), nodeX, railY + 1);

      drawCardShell(ctx, box, 24, light ? '#FFFFFF' : palette.card, idx === 2 ? palette.accent : hexToRgba(palette.text, 0.2), light, 0.4, idx === 2 ? 3 : 2);
      const p = drawPill(ctx, st.tag, nodeX, box.y + 34, hexToRgba(palette.accent, 0.16), palette.accent, 17, 'center');
      const hf = fitText(ctx, st.head, box.w - 48, 36, 22, 2, 900, FONT_DISPLAY);
      const hy = p.y + p.h + 26;
      ctx.font = `900 ${hf.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      drawTextLines(ctx, hf.lines, nodeX, hy, hf.fontSize * 1.12, 'center');
      const df = fitText(ctx, st.desc, box.w - 52, 23, 16, 4, 500, FONT_BODY);
      ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(palette.text, 0.8);
      drawTextLines(ctx, df.lines, nodeX, hy + hf.lines.length * hf.fontSize * 1.12 + 20, df.fontSize * 1.32, 'center');
      ctx.restore();
    });
  }

  // Bottom result banner
  ctx.save();
  ctx.globalAlpha = eFoot * (1 - ex);
  const footBox: Box = { x: padX, y: footY, w: width - padX * 2, h: footH };
  drawCardShell(ctx, footBox, 18, palette.accent, palette.accent, light, 0.35, 0);
  ctx.font = `800 ${isPortrait ? 24 : 26}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(subtitle, width / 2, footY + footH / 2, footBox.w - 48);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 24. Sık Yapılan Hata -> Doğru Yöntem
// ─────────────────────────────────────────────────────────────────────────────
function cardsMistakeToFix(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  const wrongCol = '#EF4444';
  const rightCol = '#10B981';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.25, usableH * 0.55, width * 0.35, wrongCol, light ? 0.08 : 0.14);
  drawDepthPool(ctx, width * 0.75, usableH * 0.55, width * 0.35, rightCol, light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const wrongTag = trUpper(getCardsFieldValue(scene, 'wrongTag') || 'YANLIŞ');
  const rightTag = trUpper(getCardsFieldValue(scene, 'rightTag') || 'DOĞRU');
  const wrongTitle = getCardsFieldValue(scene, 'wrongTitle');
  const rightTitle = getCardsFieldValue(scene, 'rightTitle');
  const wrongDesc = getCardsFieldValue(scene, 'wrongDesc');
  const rightDesc = getCardsFieldValue(scene, 'rightDesc');

  const padX = isPortrait ? 48 : 96;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eW = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.5));
  const eArrow = easeOutBackSoft(stageP(phase.enterRaw, 0.28, 0.4));
  const eR = easeOutExpo(stageP(phase.enterRaw, 0.26, 0.5));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 72 : 56;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 54, 30, 2, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  drawTextLines(ctx, tFit.lines, width / 2, topY, tFit.fontSize * 1.1, 'center');
  ctx.restore();

  const bodyY = topY + Math.max(1, tFit.lines.length) * tFit.fontSize * 1.1 + (isPortrait ? 46 : 50);
  const bodyH = Math.max(300, usableH - bodyY - (isPortrait ? 56 : 64));

  const drawPanel = (
    box: Box,
    badge: string,
    head: string,
    desc: string,
    col: string,
    glyph: string,
    enter: number,
    slideX: number
  ) => {
    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(lerp(slideX, 0, enter), Math.sin(globalTime * 1.5 + (glyph === '✓' ? 2 : 0)) * 4);
    drawCardShell(ctx, box, 26, light ? '#FFFFFF' : palette.card, hexToRgba(col, 0.72), light, 0.45, 3);

    // Top color cap bar
    ctx.fillStyle = col;
    drawRoundedRect(ctx, box.x + 2, box.y + 2, box.w - 4, 12, 6);
    ctx.fill();

    // Big translucent status watermark glyph in corner
    ctx.font = `900 ${isPortrait ? 130 : 170}px ${FONT_DISPLAY}`;
    ctx.fillStyle = hexToRgba(col, 0.11);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(glyph, box.x + box.w - 28, box.y + box.h - 14);

    const p = drawPill(ctx, `${glyph}  ${badge}`, box.x + 36, box.y + 38, col, '#FFFFFF', isPortrait ? 19 : 20, 'left');
    const hf = fitText(ctx, head, box.w - 72, isPortrait ? 42 : 44, 24, 2, 900, FONT_DISPLAY);
    const hy = p.y + p.h + 28;
    ctx.font = `900 ${hf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawTextLines(ctx, hf.lines, box.x + 36, hy, hf.fontSize * 1.12);

    const df = fitText(ctx, desc, box.w - 88, isPortrait ? 26 : 26, 18, 4, 500, FONT_BODY);
    ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.84);
    drawTextLines(ctx, df.lines, box.x + 36, hy + hf.lines.length * hf.fontSize * 1.12 + 22, df.fontSize * 1.32);
    ctx.restore();
  };

  if (isPortrait) {
    const gapY = 82;
    const cH = (bodyH - gapY) / 2;
    drawPanel({ x: padX, y: bodyY, w: width - padX * 2, h: cH }, wrongTag, wrongTitle, wrongDesc, wrongCol, '✕', eW, -50);
    drawPanel({ x: padX, y: bodyY + cH + gapY, w: width - padX * 2, h: cH }, rightTag, rightTitle, rightDesc, rightCol, '✓', eR, 50);

    const ay = bodyY + cH + gapY / 2 + Math.sin(globalTime * 4) * 5;
    ctx.save();
    ctx.globalAlpha = clamp(eArrow, 0, 1) * (1 - ex);
    ctx.translate(width / 2, ay);
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, 0, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = getContrastText(palette.accent);
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-10, -4);
    ctx.lineTo(0, 7);
    ctx.lineTo(10, -4);
    ctx.stroke();
    ctx.restore();
  } else {
    const gapX = 112;
    const cW = (width - padX * 2 - gapX) / 2;
    drawPanel({ x: padX, y: bodyY, w: cW, h: bodyH }, wrongTag, wrongTitle, wrongDesc, wrongCol, '✕', eW, -60);
    drawPanel({ x: padX + cW + gapX, y: bodyY, w: cW, h: bodyH }, rightTag, rightTitle, rightDesc, rightCol, '✓', eR, 60);

    const ax = width / 2 + Math.sin(globalTime * 4) * 6;
    const ay = bodyY + bodyH / 2;
    ctx.save();
    ctx.globalAlpha = clamp(eArrow, 0, 1) * (1 - ex);
    ctx.translate(ax, ay);
    ctx.shadowColor = hexToRgba(rightCol, 0.55);
    ctx.shadowBlur = 24;
    ctx.fillStyle = rightCol;
    ctx.beginPath();
    ctx.arc(0, 0, 36, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-11, 0);
    ctx.lineTo(11, 0);
    ctx.moveTo(2, -9);
    ctx.lineTo(11, 0);
    ctx.lineTo(2, 9);
    ctx.stroke();
    ctx.restore();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 25. Büyük Ödül / Kazanan Vitrin Kartı
// ─────────────────────────────────────────────────────────────────────────────
function cardsWinnerShowcase(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  const gold = '#F59E0B';
  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.44, width * 0.46, gold, light ? 0.14 : 0.2);

  const badge = trUpper(getCardsFieldValue(scene, 'winnerBadge') || '★ KAZANAN');
  const title = getCardsFieldValue(scene, 'title');
  const perks = [
    trUpper(getCardsFieldValue(scene, 'perk1')),
    trUpper(getCardsFieldValue(scene, 'perk2')),
    trUpper(getCardsFieldValue(scene, 'perk3')),
  ].filter(Boolean);
  const metricVal = getCardsFieldValue(scene, 'metricValue');
  const subtitle = getCardsFieldValue(scene, 'subtitle');

  const eCard = easeOutBackSoft(stageP(phase.enterRaw, 0.0, 0.55));
  const ePerks = easeOutQuint(stageP(phase.enterRaw, 0.25, 0.5));
  const ex = easeInOutCubic(phase.exitRaw);

  const padX = isPortrait ? 48 : 148;
  const cardW = width - padX * 2;
  const cardH = isPortrait ? Math.min(usableH - 220, 820) : Math.min(usableH - 180, 560);
  const cardX = padX;
  const cardY = (usableH - cardH) / 2 + Math.sin(globalTime * 1.4) * 5;
  const box: Box = { x: cardX, y: cardY, w: cardW, h: cardH };

  ctx.save();
  ctx.globalAlpha = clamp(eCard, 0, 1) * (1 - ex);
  ctx.translate(width / 2, usableH / 2);
  ctx.scale(lerp(0.84, 1, clamp(eCard, 0, 1)), lerp(0.84, 1, clamp(eCard, 0, 1)));
  ctx.translate(-width / 2, -usableH / 2);

  drawCardShell(ctx, box, 32, light ? '#FFFFFF' : palette.card, gold, light, 0.55, 3.6);
  drawFrameGlint(ctx, box.x, box.y, box.w, box.h, 32, gold, globalTime, 0.2, 0.95);

  // Floating golden winner badge seated along top edge
  drawPill(ctx, badge, width / 2, box.y - 26, gold, '#0F172A', isPortrait ? 21 : 22, 'center');

  // Subtle decorative horizontal gold line
  ctx.strokeStyle = hexToRgba(gold, 0.35);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(box.x + 80, box.y + (isPortrait ? 92 : 84));
  ctx.lineTo(box.x + box.w - 80, box.y + (isPortrait ? 92 : 84));
  ctx.stroke();

  // Giant hero title
  const tY = box.y + (isPortrait ? 124 : 112);
  const tFit = fitText(ctx, title, box.w - 80, isPortrait ? 78 : 82, 36, 2, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  drawTextLines(ctx, tFit.lines, width / 2, tY, tFit.fontSize * 1.05, 'center');

  // 3 separate perk badge boxes
  const perksY = tY + tFit.lines.length * tFit.fontSize * 1.05 + (isPortrait ? 38 : 32);
  ctx.save();
  ctx.globalAlpha *= ePerks;
  if (isPortrait) {
    let py = perksY;
    perks.forEach((pk) => {
      const pr = drawPill(ctx, pk, width / 2, py, hexToRgba(gold, 0.16), light ? '#92400E' : '#FDE68A', 20, 'center', hexToRgba(gold, 0.55));
      py += pr.h + 14;
    });
  } else {
    const gap = 18;
    ctx.font = `800 20px ${FONT_MONO}`;
    const widths = perks.map((pk) => Math.max(130, ctx.measureText(pk).width + 44));
    const totalW = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, perks.length - 1);
    let sx = width / 2 - totalW / 2;
    perks.forEach((pk, i) => {
      drawPill(ctx, pk, sx, perksY, hexToRgba(gold, 0.15), light ? '#92400E' : '#FDE68A', 20, 'left', hexToRgba(gold, 0.55));
      sx += widths[i] + gap;
    });
  }
  ctx.restore();

  // Bottom summary + big golden metric badge
  const footBoxY = box.y + box.h - (isPortrait ? 186 : 138);
  const sFit = fitText(ctx, subtitle, isPortrait ? box.w - 84 : box.w - 360, isPortrait ? 25 : 24, 17, 2, 500, FONT_BODY);

  if (isPortrait) {
    ctx.font = `500 ${sFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.84);
    drawTextLines(ctx, sFit.lines, width / 2, footBoxY - 82, sFit.fontSize * 1.28, 'center');

    const mvBox: Box = { x: width / 2 - 170, y: footBoxY + 26, w: 340, h: 112 };
    drawCardShell(ctx, mvBox, 22, gold, gold, light, 0.36, 0);
    ctx.font = `900 58px ${FONT_MONO}`;
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(metricVal, width / 2, mvBox.y + mvBox.h / 2 + 2, mvBox.w - 24);
  } else {
    const innerPad = 60;
    ctx.fillStyle = hexToRgba(palette.text, 0.05);
    drawRoundedRect(ctx, box.x + innerPad, footBoxY, box.w - innerPad * 2, 102, 20);
    ctx.fill();

    ctx.font = `600 ${sFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.9);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const lh = sFit.fontSize * 1.25;
    const sy = footBoxY + 51 - ((sFit.lines.length - 1) * lh) / 2;
    sFit.lines.forEach((ln, i) => ctx.fillText(ln, box.x + innerPad + 28, sy + i * lh));

    const mvW = 240;
    const mvBox: Box = { x: box.x + box.w - innerPad - mvW - 10, y: footBoxY + 12, w: mvW, h: 78 };
    drawCardShell(ctx, mvBox, 16, gold, gold, light, 0.3, 0);
    ctx.font = `900 44px ${FONT_MONO}`;
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(metricVal, mvBox.x + mvBox.w / 2, mvBox.y + mvBox.h / 2 + 2, mvBox.w - 20);
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 26. 4'lü Hızlı Bilgi Matrisi (2x2)
// ─────────────────────────────────────────────────────────────────────────────
function cardsMatrix2x2(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.52, width * 0.45, palette.accent, light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const cells = [
    { label: trUpper(getCardsFieldValue(scene, 'm1Label')), val: getCardsFieldValue(scene, 'm1Val'), note: getCardsFieldValue(scene, 'm1Note') },
    { label: trUpper(getCardsFieldValue(scene, 'm2Label')), val: getCardsFieldValue(scene, 'm2Val'), note: getCardsFieldValue(scene, 'm2Note') },
    { label: trUpper(getCardsFieldValue(scene, 'm3Label')), val: getCardsFieldValue(scene, 'm3Val'), note: getCardsFieldValue(scene, 'm3Note') },
    { label: trUpper(getCardsFieldValue(scene, 'm4Label')), val: getCardsFieldValue(scene, 'm4Val'), note: getCardsFieldValue(scene, 'm4Note') },
  ];

  const padX = isPortrait ? 44 : 108;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.42));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 72 : 52;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 54, 30, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const areaY = topY + tFit.fontSize + (isPortrait ? 48 : 42);
  const areaH = Math.max(320, usableH - areaY - (isPortrait ? 64 : 58));
  const gap = isPortrait ? 24 : 30;
  const cellW = (width - padX * 2 - gap) / 2;
  const cellH = (areaH - gap) / 2;

  cells.forEach((cell, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.1 + idx * 0.08, 0.46));
    const floatY = Math.sin(globalTime * 1.55 + idx * 1.4) * 3.5;
    const box: Box = { x: padX + col * (cellW + gap), y: areaY + row * (cellH + gap), w: cellW, h: cellH };
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const isHighlight = idx === 3;

    ctx.save();
    ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
    ctx.translate(cx, cy + floatY);
    ctx.scale(lerp(0.82, 1, clamp(enter, 0, 1)), lerp(0.82, 1, clamp(enter, 0, 1)));
    ctx.translate(-cx, -cy);

    drawCardShell(
      ctx,
      box,
      24,
      isHighlight ? palette.accent : light ? '#FFFFFF' : palette.card,
      isHighlight ? palette.accent : hexToRgba(palette.text, 0.2),
      light,
      isHighlight ? 0.45 : 0.34,
      isHighlight ? 0 : 2
    );

    const fg = isHighlight ? getContrastText(palette.accent) : palette.text;
    const fgMuted = isHighlight ? hexToRgba(fg, 0.84) : palette.accent;

    ctx.font = `800 ${isPortrait ? 18 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = fgMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cell.label, cx, box.y + box.h * 0.23, box.w - 32);

    const vf = fitText(ctx, cell.val, box.w - 36, isPortrait ? 56 : 70, 30, 1, 900, FONT_DISPLAY);
    ctx.font = `900 ${vf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(vf.lines[0] || '', cx, box.y + box.h * 0.52, box.w - 34);

    // Subtle animated underline meter
    const barW = Math.min(120, box.w * 0.36);
    const fillW = barW * (0.65 + 0.35 * Math.sin(globalTime * 2 + idx));
    ctx.fillStyle = hexToRgba(fg, 0.16);
    drawRoundedRect(ctx, cx - barW / 2, box.y + box.h * 0.68, barW, 5, 3);
    ctx.fill();
    ctx.fillStyle = isHighlight ? fg : palette.accent;
    drawRoundedRect(ctx, cx - barW / 2, box.y + box.h * 0.68, fillW, 5, 3);
    ctx.fill();

    ctx.font = `500 ${isPortrait ? 19 : 22}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(fg, isHighlight ? 0.92 : 0.76);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cell.note, cx, box.y + box.h * 0.83, box.w - 34);
    ctx.restore();
  });

  // Subtle decorative center diamond at grid intersection
  ctx.save();
  ctx.globalAlpha = clamp(eHead, 0, 1) * (1 - ex);
  ctx.fillStyle = palette.accent;
  drawDiamond(ctx, width / 2, areaY + areaH / 2, 12);
  ctx.fill();
  ctx.strokeStyle = palette.background;
  ctx.lineWidth = 4;
  drawDiamond(ctx, width / 2, areaY + areaH / 2, 12);
  ctx.stroke();
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 27. Sürüm / Yama Özet Dosyası
// ─────────────────────────────────────────────────────────────────────────────
function cardsPatchSummary(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.18, usableH * 0.55, width * 0.28, '#10B981', light ? 0.08 : 0.13);
  drawDepthPool(ctx, width * 0.82, usableH * 0.55, width * 0.28, palette.accent, light ? 0.08 : 0.13);

  const title = getCardsFieldValue(scene, 'title');
  const verBadge = trUpper(getCardsFieldValue(scene, 'verBadge'));
  const rows = [
    { label: 'EKLENEN', glyph: '+', col: '#10B981', head: getCardsFieldValue(scene, 'addTitle'), desc: getCardsFieldValue(scene, 'addDesc') },
    { label: 'DÜZELTİLEN', glyph: '●', col: '#F59E0B', head: getCardsFieldValue(scene, 'fixTitle'), desc: getCardsFieldValue(scene, 'fixDesc') },
    { label: 'DEĞİŞEN', glyph: '↻', col: palette.accent, head: getCardsFieldValue(scene, 'chgTitle'), desc: getCardsFieldValue(scene, 'chgDesc') },
  ];

  const padX = isPortrait ? 48 : 96;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 72 : 54;
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  const vp = drawPill(ctx, verBadge, isPortrait ? width / 2 : padX, topY, palette.accent, getContrastText(palette.accent), isPortrait ? 18 : 19, isPortrait ? 'center' : 'left');
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 56, 30, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? width / 2 : padX, vp.y + vp.h + 18, width - padX * 2);
  ctx.restore();

  const bodyY = topY + vp.h + tFit.fontSize + (isPortrait ? 56 : 52);
  const bodyH = Math.max(320, usableH - bodyY - (isPortrait ? 58 : 64));

  if (isPortrait) {
    const gapY = 24;
    const rH = (bodyH - gapY * 2) / 3;
    rows.forEach((row, idx) => {
      const enter = easeOutExpo(stageP(phase.enterRaw, 0.14 + idx * 0.12, 0.48));
      const box: Box = { x: padX, y: bodyY + idx * (rH + gapY), w: width - padX * 2, h: rH };
      ctx.save();
      ctx.globalAlpha = enter * (1 - ex);
      ctx.translate(lerp(42, 0, enter), Math.sin(globalTime * 1.5 + idx) * 2.5);
      drawCardShell(ctx, box, 22, light ? '#FFFFFF' : palette.card, hexToRgba(row.col, 0.65), light, 0.36, 2.4);
      ctx.fillStyle = row.col;
      drawRoundedRect(ctx, box.x, box.y, 12, box.h, 8);
      ctx.fill();

      drawPill(ctx, `${row.glyph}  ${row.label}`, box.x + 34, box.y + 24, hexToRgba(row.col, 0.16), row.col, 17, 'left');
      ctx.font = `900 32px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(row.head, box.x + 34, box.y + 76, box.w - 60);
      const df = fitText(ctx, row.desc, box.w - 60, 23, 16, 2, 500, FONT_BODY);
      ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(palette.text, 0.8);
      drawTextLines(ctx, df.lines, box.x + 34, box.y + 124, df.fontSize * 1.28);
      ctx.restore();
    });
  } else {
    const gapX = 28;
    const cW = (width - padX * 2 - gapX * 2) / 3;
    rows.forEach((row, idx) => {
      const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.14 + idx * 0.12, 0.48));
      const box: Box = { x: padX + idx * (cW + gapX), y: bodyY, w: cW, h: bodyH };
      ctx.save();
      ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
      ctx.translate(0, lerp(44, 0, clamp(enter, 0, 1)) + Math.sin(globalTime * 1.5 + idx * 1.4) * 4);
      drawCardShell(ctx, box, 26, light ? '#FFFFFF' : palette.card, hexToRgba(row.col, 0.72), light, 0.42, 2.6);
      ctx.fillStyle = row.col;
      drawRoundedRect(ctx, box.x + 2, box.y + 2, box.w - 4, 12, 6);
      ctx.fill();

      const p = drawPill(ctx, `${row.glyph}  ${row.label}`, box.x + 30, box.y + 34, row.col, getContrastText(row.col), 18, 'left');
      const hf = fitText(ctx, row.head, box.w - 60, 36, 22, 2, 900, FONT_DISPLAY);
      const hy = p.y + p.h + 28;
      ctx.font = `900 ${hf.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      drawTextLines(ctx, hf.lines, box.x + 30, hy, hf.fontSize * 1.12);

      const df = fitText(ctx, row.desc, box.w - 60, 24, 17, 4, 500, FONT_BODY);
      ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(palette.text, 0.82);
      drawTextLines(ctx, df.lines, box.x + 30, hy + hf.lines.length * hf.fontSize * 1.12 + 22, df.fontSize * 1.32);
      ctx.restore();
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 28. İki Taraflı Mit vs Gerçek Kartı
// ─────────────────────────────────────────────────────────────────────────────
function cardsMythVsFact(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.72, usableH * 0.5, width * 0.36, '#10B981', light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const mythTitle = getCardsFieldValue(scene, 'mythTitle');
  const factTitle = getCardsFieldValue(scene, 'factTitle');
  const mythDesc = getCardsFieldValue(scene, 'mythDesc');
  const factDesc = getCardsFieldValue(scene, 'factDesc');
  const subtitle = trUpper(getCardsFieldValue(scene, 'subtitle'));

  const padX = isPortrait ? 48 : 96;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eM = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.5));
  const eF = easeOutExpo(stageP(phase.enterRaw, 0.24, 0.5));
  const eFoot = easeOutQuint(stageP(phase.enterRaw, 0.38, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 72 : 52;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 54, 30, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const footH = 56;
  const footY = usableH - footH - (isPortrait ? 38 : 34);
  const bodyY = topY + tFit.fontSize + (isPortrait ? 42 : 44);
  const bodyH = Math.max(280, footY - bodyY - 36);

  const drawSide = (box: Box, label: string, head: string, desc: string, isFact: boolean, enter: number, slide: number) => {
    const col = isFact ? '#10B981' : '#94A3B8';
    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(lerp(slide, 0, enter), Math.sin(globalTime * 1.45 + (isFact ? 1.8 : 0)) * 3.5);
    drawCardShell(
      ctx,
      box,
      26,
      isFact ? (light ? '#FFFFFF' : palette.card) : light ? '#F1F5F9' : hexToRgba('#0F172A', 0.9),
      isFact ? col : hexToRgba(col, 0.42),
      light,
      isFact ? 0.46 : 0.25,
      isFact ? 3 : 2
    );
    if (isFact) {
      drawFrameGlint(ctx, box.x, box.y, box.w, box.h, 26, col, globalTime, 0.17, 0.88);
    }

    drawPill(ctx, label, box.x + 34, box.y + 32, isFact ? col : hexToRgba('#EF4444', 0.2), isFact ? '#FFFFFF' : '#FCA5A5', 18, 'left');
    const hf = fitText(ctx, head, box.w - 68, isPortrait ? 38 : 42, 24, 2, 900, FONT_DISPLAY);
    const hy = box.y + 104;
    ctx.font = `900 ${hf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = isFact ? palette.text : hexToRgba(palette.text, 0.72);
    drawTextLines(ctx, hf.lines, box.x + 34, hy, hf.fontSize * 1.12);

    // Subtle strike-line accent on the myth card header
    if (!isFact && hf.lines.length > 0) {
      ctx.strokeStyle = hexToRgba('#EF4444', 0.65);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(box.x + 34, hy + hf.fontSize * 0.52);
      ctx.lineTo(Math.min(box.x + box.w - 34, box.x + 34 + ctx.measureText(hf.lines[0]).width), hy + hf.fontSize * 0.52);
      ctx.stroke();
    }

    const df = fitText(ctx, desc, box.w - 68, isPortrait ? 25 : 25, 17, 4, 500, FONT_BODY);
    ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, isFact ? 0.9 : 0.72);
    drawTextLines(ctx, df.lines, box.x + 34, hy + hf.lines.length * hf.fontSize * 1.12 + 24, df.fontSize * 1.32);
    ctx.restore();
  };

  if (isPortrait) {
    const gapY = 30;
    const cH = (bodyH - gapY) / 2;
    drawSide({ x: padX, y: bodyY, w: width - padX * 2, h: cH }, 'SANILAN', mythTitle, mythDesc, false, eM, -44);
    drawSide({ x: padX, y: bodyY + cH + gapY, w: width - padX * 2, h: cH }, '✓ GERÇEK', factTitle, factDesc, true, eF, 44);
  } else {
    const gapX = 48;
    const cW = (width - padX * 2 - gapX) / 2;
    drawSide({ x: padX, y: bodyY, w: cW, h: bodyH }, 'SANILAN', mythTitle, mythDesc, false, eM, -56);
    drawSide({ x: padX + cW + gapX, y: bodyY, w: cW, h: bodyH }, '✓ GERÇEK', factTitle, factDesc, true, eF, 56);
  }

  // Bottom mono source note
  ctx.save();
  ctx.globalAlpha = eFoot * (1 - ex);
  drawPill(ctx, subtitle, width / 2, footY, light ? '#FFFFFF' : palette.card, hexToRgba(palette.text, 0.85), isPortrait ? 16 : 18, 'center', hexToRgba(palette.text, 0.18));
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 29. Ekipman / Ayar Tavsiye Kartları (3 Kart)
// ─────────────────────────────────────────────────────────────────────────────
function cardsSettingsRecs(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.5, width * 0.45, palette.accent, light ? 0.09 : 0.15);

  const title = getCardsFieldValue(scene, 'title');
  const configs = [
    { name: trUpper(getCardsFieldValue(scene, 'c1Name')), val: getCardsFieldValue(scene, 'c1Val'), why: getCardsFieldValue(scene, 'c1Why'), ratio: 0.78 },
    { name: trUpper(getCardsFieldValue(scene, 'c2Name')), val: getCardsFieldValue(scene, 'c2Val'), why: getCardsFieldValue(scene, 'c2Why'), ratio: 0.62 },
    { name: trUpper(getCardsFieldValue(scene, 'c3Name')), val: getCardsFieldValue(scene, 'c3Val'), why: getCardsFieldValue(scene, 'c3Why'), ratio: 0.88 },
  ];

  const padX = isPortrait ? 48 : 88;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 72 : 56;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 54, 30, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(width / 2 - 44, topY - 16, 88, 5);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const bodyY = topY + tFit.fontSize + (isPortrait ? 46 : 48);
  const bodyH = Math.max(320, usableH - bodyY - (isPortrait ? 58 : 66));

  configs.forEach((cfg, idx) => {
    const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.12 + idx * 0.11, 0.48));
    const fillAnim = easeOutExpo(stageP(phase.enterRaw, 0.25 + idx * 0.1, 0.6));
    const floatY = Math.sin(globalTime * 1.55 + idx * 1.5) * 4;
    const box: Box = isPortrait
      ? { x: padX, y: bodyY + idx * (((bodyH - 48) / 3) + 24), w: width - padX * 2, h: (bodyH - 48) / 3 }
      : { x: padX + idx * (((width - padX * 2 - 56) / 3) + 28), y: bodyY, w: (width - padX * 2 - 56) / 3, h: bodyH };

    ctx.save();
    ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
    ctx.translate(0, lerp(38, 0, clamp(enter, 0, 1)) + floatY);

    drawCardShell(ctx, box, 26, light ? '#FFFFFF' : palette.card, hexToRgba(palette.accent, idx === 1 ? 0.85 : 0.35), light, 0.42, idx === 1 ? 3 : 2);

    ctx.font = `800 ${isPortrait ? 18 : 19}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.name, box.x + 32, box.y + (isPortrait ? 26 : 36), box.w - 64);

    // Big recommended setting value
    const vf = fitText(ctx, cfg.val, box.w - 64, isPortrait ? 56 : 62, 30, 1, 900, FONT_DISPLAY);
    ctx.font = `900 ${vf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const vY = box.y + (isPortrait ? 60 : 80);
    ctx.fillText(vf.lines[0] || '', box.x + 32, vY, box.w - 64);

    // Animated slider track bar with circular thumb
    const trackY = vY + vf.fontSize + (isPortrait ? 18 : 26);
    const trackW = box.w - 64;
    const thumbX = box.x + 32 + trackW * cfg.ratio * fillAnim;
    ctx.fillStyle = hexToRgba(palette.text, 0.14);
    drawRoundedRect(ctx, box.x + 32, trackY, trackW, 10, 5);
    ctx.fill();
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, box.x + 32, trackY, Math.max(10, thumbX - (box.x + 32)), 10, 5);
    ctx.fill();
    ctx.fillStyle = light ? '#FFFFFF' : palette.background;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(thumbX, trackY + 5, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Reason note below track
    const wf = fitText(ctx, cfg.why, box.w - 64, isPortrait ? 22 : 23, 16, isPortrait ? 2 : 4, 500, FONT_BODY);
    ctx.font = `500 ${wf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.8);
    drawTextLines(ctx, wf.lines, box.x + 32, trackY + (isPortrait ? 30 : 42), wf.fontSize * 1.3);
    ctx.restore();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 30. Öne Çıkan Alıntı + Bağlam Kartı
// ─────────────────────────────────────────────────────────────────────────────
function cardsQuoteContext(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.42, width * 0.45, palette.accent, light ? 0.09 : 0.15);

  const speaker = trUpper(getCardsFieldValue(scene, 'speakerTag'));
  const title = getCardsFieldValue(scene, 'title');
  const quote = getCardsFieldValue(scene, 'quoteText');
  const notes = [
    { label: trUpper(getCardsFieldValue(scene, 'note1Label')), text: getCardsFieldValue(scene, 'note1Text') },
    { label: trUpper(getCardsFieldValue(scene, 'note2Label')), text: getCardsFieldValue(scene, 'note2Text') },
  ];

  const padX = isPortrait ? 48 : 136;
  const eTop = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eCard = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.52));
  const eNotes = easeOutBackSoft(stageP(phase.enterRaw, 0.34, 0.46));
  const ex = easeInOutCubic(phase.exitRaw);

  const cardW = width - padX * 2;
  const noteH = isPortrait ? 124 : 114;
  const mainH = isPortrait ? Math.min(usableH - 390, 620) : Math.min(usableH - 300, 410);
  const totalH = 62 + mainH + 28 + noteH;
  const startY = Math.max(54, (usableH - totalH) / 2);

  // Speaker ribbon above main quote card
  ctx.save();
  ctx.globalAlpha = eTop * (1 - ex);
  drawPill(ctx, speaker, width / 2, startY, palette.accent, getContrastText(palette.accent), isPortrait ? 18 : 19, 'center');
  ctx.restore();

  // Main quote card
  const mainY = startY + 62 + Math.sin(globalTime * 1.35) * 4;
  const mainBox: Box = { x: padX, y: mainY, w: cardW, h: mainH };
  ctx.save();
  ctx.globalAlpha = eCard * (1 - ex);
  ctx.translate(0, lerp(34, 0, eCard));
  drawCardShell(ctx, mainBox, 30, light ? '#FFFFFF' : palette.card, hexToRgba(palette.accent, 0.6), light, 0.48, 2.8);
  drawFrameGlint(ctx, mainBox.x, mainBox.y, mainBox.w, mainBox.h, 30, palette.accent, globalTime, 0.16, 0.85);

  // Giant translucent quote mark ornament
  ctx.font = `900 ${isPortrait ? 200 : 240}px ${FONT_DISPLAY}`;
  ctx.fillStyle = hexToRgba(palette.accent, 0.14);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('“', mainBox.x + 28, mainBox.y - 26);

  // Left vertical accent rule
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, mainBox.x + 44, mainBox.y + 52, 8, mainBox.h - 104, 4);
  ctx.fill();

  const innerX = mainBox.x + 82;
  const innerW = mainBox.w - 130;
  ctx.font = `800 ${isPortrait ? 24 : 24}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(trUpper(title), innerX, mainBox.y + (isPortrait ? 60 : 52), innerW);

  const qFit = fitText(ctx, `“${quote}”`, innerW, isPortrait ? 44 : 48, 24, isPortrait ? 6 : 4, 800, FONT_DISPLAY);
  ctx.font = `italic 800 ${qFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const qAreaTop = mainBox.y + 106;
  const qAreaH = mainBox.h - 146;
  const qBlockH = qFit.lines.length * qFit.fontSize * 1.24;
  drawTextLines(ctx, qFit.lines, innerX, qAreaTop + Math.max(0, (qAreaH - qBlockH) / 2), qFit.fontSize * 1.24);
  ctx.restore();

  // Two supporting context / impact boxes underneath
  const notesY = mainY + mainH + 28;
  const gapX = isPortrait ? 20 : 28;
  const nW = (cardW - gapX) / 2;
  notes.forEach((n, idx) => {
    const nBox: Box = { x: padX + idx * (nW + gapX), y: notesY, w: nW, h: noteH };
    ctx.save();
    ctx.globalAlpha = clamp(eNotes, 0, 1) * (1 - ex);
    ctx.translate(0, lerp(28, 0, clamp(eNotes, 0, 1)));
    drawCardShell(ctx, nBox, 20, light ? '#FFFFFF' : palette.card, hexToRgba(palette.text, 0.2), light, 0.3, 2);
    ctx.font = `800 ${isPortrait ? 16 : 17}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(n.label, nBox.x + 26, nBox.y + 22, nBox.w - 52);

    const tf = fitText(ctx, n.text, nBox.w - 52, isPortrait ? 24 : 26, 16, 2, 700, FONT_BODY);
    ctx.font = `700 ${tf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    drawTextLines(ctx, tf.lines, nBox.x + 26, nBox.y + 52, tf.fontSize * 1.2);
    ctx.restore();
  });
}

export function renderCardsProTemplate(
  id: number,
  scene: CardsScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 21:
      cardsGameDossier(scene, sctx);
      break;
    case 22:
      cardsDecisionAB(scene, sctx);
      break;
    case 23:
      cardsRoadmap3(scene, sctx);
      break;
    case 24:
      cardsMistakeToFix(scene, sctx);
      break;
    case 25:
      cardsWinnerShowcase(scene, sctx);
      break;
    case 26:
      cardsMatrix2x2(scene, sctx);
      break;
    case 27:
      cardsPatchSummary(scene, sctx);
      break;
    case 28:
      cardsMythVsFact(scene, sctx);
      break;
    case 29:
      cardsSettingsRecs(scene, sctx);
      break;
    case 30:
    default:
      cardsQuoteContext(scene, sctx);
      break;
  }
}
