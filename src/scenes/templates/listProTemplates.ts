import { ListScene } from '../../types';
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
import { getListFieldValue } from '../listTemplateFields';

// ─────────────────────────────────────────────────────────────────────────────
// Shared helpers scoped exclusively to Madde / Sıralama / Liste templates 21–30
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

function drawSubtleDotMatrix(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color: string,
  alpha: number,
  step: number
): void {
  ctx.save();
  ctx.fillStyle = hexToRgba(color, alpha);
  for (let y = step * 0.5; y < height; y += step) {
    for (let x = step * 0.5; x < width; x += step) {
      ctx.fillRect(x - 1, y - 1, 2, 2);
    }
  }
  ctx.restore();
}

function drawDiagonalStripes(
  ctx: CanvasRenderingContext2D,
  box: Box,
  color: string,
  alpha: number,
  gap: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = 1.5;
  for (let x = box.x - box.h; x < box.x + box.w + box.h; x += gap) {
    ctx.beginPath();
    ctx.moveTo(x, box.y + box.h);
    ctx.lineTo(x + box.h, box.y);
    ctx.stroke();
  }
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
  const shadowAlpha = opts?.shadowAlpha ?? (light ? 0.08 : 0.34);

  ctx.save();
  if (shadowAlpha > 0) {
    ctx.shadowColor = light ? hexToRgba('#0F172A', shadowAlpha) : hexToRgba('#000000', shadowAlpha);
    ctx.shadowBlur = light ? 22 : 28;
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
      box.x + box.w * 0.2,
      box.y + box.h * 0.15,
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
  ctx.lineWidth = opts?.lineWidth ?? 1.5;
  ctx.stroke();

  // Inner top specular rim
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

function drawPhaseMotion(sctx: SceneRenderContext): {
  enterP: number;
  exitP: number;
  vis: number;
  holdT: number;
} {
  const { phase, localTime } = sctx;
  const enterP = phase.enterRaw;
  const exitP = phase.exitRaw;
  const vis = 1 - easeInOutCubic(exitP);
  return {
    enterP,
    exitP,
    vis,
    holdT: localTime,
  };
}

function parseScoreRatio(text: string, fallback = 0.78): number {
  const clean = (text || '').trim();
  const slashMatch = clean.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/);
  if (slashMatch) {
    const a = parseFloat(slashMatch[1].replace(',', '.'));
    const b = parseFloat(slashMatch[2].replace(',', '.'));
    if (b > 0) return clamp(a / b, 0.05, 1);
  }
  const numMatch = clean.match(/(\d+(?:[.,]\d+)?)/);
  if (numMatch) {
    const val = parseFloat(numMatch[1].replace(',', '.'));
    if (clean.includes('%') || val > 10) return clamp(val / 100, 0.05, 1);
    if (val > 0 && val <= 10) return clamp(val / 10, 0.05, 1);
  }
  return fallback;
}

/* ============================================================================
 *  21. DETAYLI TOP 5 PODYUM LİSTESİ
 *  #1 Gold-highlighted hero tower (left on 16:9 / top on 9:16) + #2–#5 deck
 * ========================================================================== */
function listTop5PodiumPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  const gold = '#F59E0B';
  const goldBright = '#FCD34D';
  drawDepthPool(
    ctx,
    isPortrait ? width * 0.5 : area.x + area.w * 0.24,
    isPortrait ? area.y + area.h * 0.25 : area.y + area.h * 0.52,
    isPortrait ? 460 : 540,
    isPortrait ? 320 : 420,
    gold,
    (light ? 0.14 : 0.20) * vis
  );
  drawDepthPool(
    ctx,
    isPortrait ? width * 0.78 : area.x + area.w * 0.8,
    area.y + area.h * 0.78,
    400,
    260,
    palette.accent,
    0.11 * vis
  );
  drawSubtleDotMatrix(ctx, width, height, palette.text, light ? 0.04 : 0.05, isPortrait ? 52 : 60);

  const title = getListFieldValue(scene, 'title');
  const rows = [1, 2, 3, 4, 5].map((i) => ({
    rank: i,
    tag: getListFieldValue(scene, `r${i}Tag`) || `#${i}`,
    name: getListFieldValue(scene, `r${i}Name`),
    desc: getListFieldValue(scene, `r${i}Desc`),
    score: getListFieldValue(scene, `r${i}Score`),
  }));

  // Header
  const headH = isPortrait ? 92 : 84;
  const headP = easeOutExpo(stageP(enterP, 0, 0.42));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-24, 0, headP) - exitP * 20);
  drawPill(
    ctx,
    isPortrait ? area.x + area.w / 2 : area.x,
    area.y + 18,
    'TOP 5 PODYUM',
    isPortrait ? 18 : 16,
    hexToRgba(gold, light ? 0.16 : 0.20),
    light ? '#B45309' : goldBright,
    {
      align: isPortrait ? 'center' : 'left',
      mono: true,
      borderColor: hexToRgba(gold, 0.55),
      borderWidth: 1.5,
    }
  );
  const tFit = fitText(
    ctx,
    title,
    isPortrait ? area.w : area.w * 0.76,
    isPortrait ? 50 : 48,
    28,
    1,
    800,
    FONT_DISPLAY
  );
  ctx.font = `800 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    tFit.lines[0] || '',
    isPortrait ? area.x + area.w / 2 : area.x,
    area.y + (isPortrait ? 44 : 40)
  );
  ctx.restore();

  const bodyTop = area.y + headH + (isPortrait ? 20 : 18);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 18 : 26;

  const champBox: Box = isPortrait
    ? { x: area.x, y: bodyTop, w: area.w, h: Math.round(bodyH * 0.255) }
    : { x: area.x, y: bodyTop, w: Math.round(area.w * 0.37), h: bodyH };

  const restBox: Box = isPortrait
    ? {
        x: area.x,
        y: champBox.y + champBox.h + gap,
        w: area.w,
        h: bodyH - champBox.h - gap,
      }
    : {
        x: champBox.x + champBox.w + gap,
        y: bodyTop,
        w: area.w - champBox.w - gap,
        h: bodyH,
      };

  // #1 CHAMPION HERO CARD
  const c1 = rows[0];
  const c1Enter = easeOutBackSoft(stageP(enterP, 0.14, 0.56));
  const breathe = 1 + Math.sin(holdT * 2.1) * 0.008;
  ctx.save();
  ctx.globalAlpha = vis * clamp(stageP(enterP, 0.12, 0.32));
  const c1cx = champBox.x + champBox.w / 2;
  const c1cy = champBox.y + champBox.h / 2;
  ctx.translate(c1cx, c1cy - exitP * 26);
  ctx.scale(lerp(0.92, 1, c1Enter) * breathe, lerp(0.92, 1, c1Enter) * breathe);
  ctx.translate(-c1cx, -c1cy);

  drawElevatedPanel(
    ctx,
    champBox,
    26,
    palette.background,
    palette.card,
    goldBright,
    0.78 + Math.sin(holdT * 2.6) * 0.14,
    { lineWidth: 2.5, glowColor: gold, glowAlpha: 0.22, shadowAlpha: 0.42 }
  );

  // Subtle gold crown gradient band at top
  ctx.save();
  drawRoundedRect(ctx, champBox.x, champBox.y, champBox.w, champBox.h, 26);
  ctx.clip();
  const topGrad = ctx.createLinearGradient(champBox.x, champBox.y, champBox.x + champBox.w, champBox.y + champBox.h * 0.5);
  topGrad.addColorStop(0, hexToRgba(gold, light ? 0.20 : 0.26));
  topGrad.addColorStop(1, hexToRgba(gold, 0));
  ctx.fillStyle = topGrad;
  ctx.fillRect(champBox.x, champBox.y, champBox.w, champBox.h * 0.45);
  ctx.restore();

  // Hold shimmer sweep on champion card
  const sheenPhase = ((holdT * 0.32) % 1.8) - 0.3;
  drawSheenSweep(ctx, champBox, 26, sheenPhase, goldBright, light ? 0.18 : 0.14);

  // Champion crown emblem + rank badge
  const pad = isPortrait ? 26 : 34;
  if (!isPortrait) {
    // Draw geometric crown above #1 tag
    const crX = champBox.x + pad + 26;
    const crY = champBox.y + pad + 24;
    ctx.save();
    ctx.fillStyle = goldBright;
    ctx.beginPath();
    ctx.moveTo(crX - 24, crY + 14);
    ctx.lineTo(crX - 28, crY - 12);
    ctx.lineTo(crX - 11, crY + 2);
    ctx.lineTo(crX, crY - 18);
    ctx.lineTo(crX + 11, crY + 2);
    ctx.lineTo(crX + 28, crY - 12);
    ctx.lineTo(crX + 24, crY + 14);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    drawPill(ctx, champBox.x + champBox.w - pad, crY, c1.tag, 26, gold, '#111827', {
      align: 'right',
      mono: true,
      weight: 900,
      padX: 22,
      padY: 10,
    });

    // Big #1 watermark
    ctx.save();
    ctx.font = `900 180px ${FONT_DISPLAY}`;
    ctx.fillStyle = hexToRgba(gold, 0.08);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('01', champBox.x + champBox.w - 22, champBox.y + champBox.h - 10);
    ctx.restore();

    const nameTop = champBox.y + 116;
    const nFit = fitText(ctx, c1.name, champBox.w - pad * 2, 54, 30, 2, 900, FONT_DISPLAY);
    ctx.font = `900 ${nFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textBaseline = 'top';
    drawLines(ctx, nFit.lines, champBox.x + pad, nameTop, nFit.fontSize * 1.08, 'left');

    const descTop = nameTop + nFit.lines.length * nFit.fontSize * 1.08 + 20;
    const dFit = fitText(ctx, c1.desc, champBox.w - pad * 2, 26, 18, 4, 500, FONT_BODY);
    ctx.font = `500 ${dFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawLines(ctx, dFit.lines, champBox.x + pad, descTop, dFit.fontSize * 1.38, 'left');

    if (c1.score.trim()) {
      const scBoxY = champBox.y + champBox.h - pad - 56;
      drawRoundedRect(ctx, champBox.x + pad, scBoxY, champBox.w - pad * 2, 66, 16);
      ctx.fillStyle = hexToRgba(gold, light ? 0.16 : 0.18);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(goldBright, 0.55);
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = `700 18px ${FONT_MONO}`;
      ctx.fillStyle = light ? '#92400E' : goldBright;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('LİDER PUANI', champBox.x + pad + 20, scBoxY + 33);

      ctx.font = `800 32px ${FONT_MONO}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'right';
      ctx.fillText(c1.score, champBox.x + champBox.w - pad - 20, scBoxY + 34);
    }
  } else {
    // Portrait champion hero layout
    drawPill(ctx, champBox.x + pad, champBox.y + 42, c1.tag, 26, gold, '#111827', {
      align: 'left',
      mono: true,
      weight: 900,
      padX: 20,
      padY: 10,
    });
    if (c1.score.trim()) {
      drawPill(
        ctx,
        champBox.x + champBox.w - pad,
        champBox.y + 42,
        c1.score,
        24,
        hexToRgba(gold, light ? 0.2 : 0.24),
        light ? '#92400E' : goldBright,
        {
          align: 'right',
          mono: true,
          borderColor: hexToRgba(goldBright, 0.65),
          padX: 20,
          padY: 10,
        }
      );
    }
    const nFit = fitText(ctx, c1.name, champBox.w - pad * 2, 46, 26, 2, 900, FONT_DISPLAY);
    ctx.font = `900 ${nFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textBaseline = 'top';
    drawLines(ctx, nFit.lines, champBox.x + pad, champBox.y + 88, nFit.fontSize * 1.08, 'left');

    const descY = champBox.y + 88 + nFit.lines.length * nFit.fontSize * 1.08 + 14;
    const dFit = fitText(ctx, c1.desc, champBox.w - pad * 2, 24, 17, 2, 500, FONT_BODY);
    ctx.font = `500 ${dFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawLines(ctx, dFit.lines, champBox.x + pad, descY, dFit.fontSize * 1.32, 'left');
  }
  ctx.restore();

  // #2–#5 PODIUM ROWS
  const rowGap = isPortrait ? 14 : 16;
  const rowH = (restBox.h - rowGap * 3) / 4;
  const medalColors = ['#CBD5E1', '#D97706', palette.accent, palette.accent];

  for (let idx = 0; idx < 4; idx++) {
    const row = rows[idx + 1];
    const rEnter = easeOutQuint(stageP(enterP, 0.2 + idx * 0.1, 0.45));
    const rBox: Box = {
      x: restBox.x,
      y: restBox.y + idx * (rowH + rowGap),
      w: restBox.w,
      h: rowH,
    };
    const mColor = medalColors[idx];
    const bob = Math.sin(holdT * 1.9 + idx * 1.1) * 2;

    ctx.save();
    ctx.globalAlpha = vis * rEnter;
    ctx.translate(lerp(56, 0, rEnter), bob + exitP * (20 + idx * 8));

    drawElevatedPanel(
      ctx,
      rBox,
      20,
      palette.background,
      palette.card,
      idx === 0 ? mColor : palette.text,
      idx === 0 ? 0.35 : 0.12,
      { lineWidth: 1.5, shadowAlpha: 0.26 }
    );

    // Left vertical accent rail
    drawRoundedRect(ctx, rBox.x + 12, rBox.y + 16, 6, rBox.h - 32, 3);
    ctx.fillStyle = idx < 2 ? mColor : hexToRgba(palette.accent, 0.72);
    ctx.fill();

    // Rank tag medallion
    const tagBoxW = isPortrait ? 86 : 94;
    const tagBoxH = Math.min(rBox.h - 28, 64);
    const tagX = rBox.x + 30;
    const tagY = rBox.y + (rBox.h - tagBoxH) / 2;
    drawRoundedRect(ctx, tagX, tagY, tagBoxW, tagBoxH, 14);
    ctx.fillStyle = hexToRgba(idx < 2 ? mColor : palette.accent, light ? 0.14 : 0.16);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(idx < 2 ? mColor : palette.accent, 0.45);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = `800 ${isPortrait ? 26 : 28}px ${FONT_MONO}`;
    ctx.fillStyle = idx === 0 && !light ? '#F1F5F9' : idx === 1 ? '#F59E0B' : palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(row.tag, tagX + tagBoxW / 2, tagY + tagBoxH / 2 + 1);

    // Score pill on right
    const scoreX = rBox.x + rBox.w - 22;
    let scoreW = 0;
    if (row.score.trim()) {
      const scBox = drawPill(
        ctx,
        scoreX,
        rBox.y + rBox.h / 2,
        row.score,
        isPortrait ? 21 : 22,
        hexToRgba(palette.accent, light ? 0.12 : 0.16),
        light ? palette.text : '#F8FAFC',
        {
          align: 'right',
          mono: true,
          borderColor: hexToRgba(palette.accent, 0.42),
          padX: 16,
          padY: 8,
          maxW: isPortrait ? 180 : 210,
        }
      );
      scoreW = scBox.w + 18;
    }

    // Name & description
    const textX = tagX + tagBoxW + 22;
    const textW = Math.max(120, rBox.w - (textX - rBox.x) - 24 - scoreW);
    const nFit = fitText(ctx, row.name, textW, isPortrait ? 30 : 32, 20, 1, 800, FONT_DISPLAY);
    const dFit = fitText(ctx, row.desc, textW, isPortrait ? 20 : 21, 15, 2, 500, FONT_BODY);

    const hasDesc = dFit.lines.length > 0;
    const totalTextH = nFit.fontSize + (hasDesc ? 8 + dFit.lines.length * dFit.fontSize * 1.24 : 0);
    const startY = rBox.y + (rBox.h - totalTextH) / 2;

    ctx.font = `800 ${nFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(nFit.lines[0] || '', textX, startY);

    if (hasDesc) {
      ctx.font = `500 ${dFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, dFit.lines, textX, startY + nFit.fontSize + 8, dFit.fontSize * 1.24, 'left');
    }

    ctx.restore();
  }
}

/* ============================================================================
 *  22. GENİŞLETİLMİŞ TIER LIST PANOSU (S / A / B / C / D)
 *  Editable tier labels + content cells with chip parsing & color-coded rows
 * ========================================================================== */
function listTierListPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + 120, area.y + area.h * 0.25, 420, 260, '#EF4444', 0.12 * vis);
  drawDepthPool(ctx, area.x + area.w - 140, area.y + area.h * 0.78, 420, 280, '#38BDF8', 0.11 * vis);
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.04, 58);

  const title = getListFieldValue(scene, 'title');
  const subtitle = getListFieldValue(scene, 'subtitle');
  const tiers = [
    { key: 's', color: '#EF4444', label: getListFieldValue(scene, 'sLabel') || 'S', text: getListFieldValue(scene, 'sText') },
    { key: 'a', color: '#F59E0B', label: getListFieldValue(scene, 'aLabel') || 'A', text: getListFieldValue(scene, 'aText') },
    { key: 'b', color: '#EAB308', label: getListFieldValue(scene, 'bLabel') || 'B', text: getListFieldValue(scene, 'bText') },
    { key: 'c', color: '#10B981', label: getListFieldValue(scene, 'cLabel') || 'C', text: getListFieldValue(scene, 'cText') },
    { key: 'd', color: '#38BDF8', label: getListFieldValue(scene, 'dLabel') || 'D', text: getListFieldValue(scene, 'dText') },
  ];

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-20, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y + 4);
  // Subtle rainbow tier bar underneath title
  const barW = Math.min(340, area.w * 0.45);
  const segW = barW / tiers.length;
  const barX = area.x + (area.w - barW) / 2;
  const barY = area.y + tFit.fontSize + 14;
  tiers.forEach((tr, i) => {
    ctx.fillStyle = tr.color;
    ctx.fillRect(barX + i * segW, barY, segW - 2, 5);
  });
  ctx.restore();

  const footerH = subtitle.trim() ? (isPortrait ? 86 : 64) : 0;
  const gridTop = area.y + (isPortrait ? 98 : 92);
  const gridH = area.y + area.h - gridTop - (footerH ? footerH + 18 : 0);
  const rowGap = isPortrait ? 14 : 12;
  const rowH = (gridH - rowGap * 4) / 5;
  const labelW = isPortrait ? 124 : 146;

  tiers.forEach((tier, i) => {
    const rEnter = easeOutQuint(stageP(enterP, 0.08 + i * 0.09, 0.46));
    const rBox: Box = {
      x: area.x,
      y: gridTop + i * (rowH + rowGap),
      w: area.w,
      h: rowH,
    };

    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.06 + i * 0.08, 0.28));
    ctx.translate(lerp(-32, 0, rEnter), exitP * (12 + i * 5));

    // Row container
    drawElevatedPanel(ctx, rBox, 18, palette.background, palette.card, tier.color, i === 0 ? 0.48 : 0.22, {
      lineWidth: i === 0 ? 2 : 1.5,
      shadowAlpha: 0.26,
    });

    // Left solid tier letter badge
    const badgeBox: Box = { x: rBox.x + 8, y: rBox.y + 8, w: labelW - 12, h: rBox.h - 16 };
    drawRoundedRect(ctx, badgeBox.x, badgeBox.y, badgeBox.w, badgeBox.h, 13);
    ctx.fillStyle = tier.color;
    ctx.fill();
    drawDiagonalStripes(ctx, badgeBox, '#FFFFFF', 0.14, 18);

    const lFit = fitText(ctx, tier.label, badgeBox.w - 14, isPortrait ? 48 : 54, 22, 1, 900, FONT_DISPLAY);
    ctx.font = `900 ${lFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = i === 2 ? '#111827' : getContrastText(tier.color);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lFit.lines[0] || tier.label, badgeBox.x + badgeBox.w / 2, badgeBox.y + badgeBox.h / 2 + 1);

    // Content channel
    const cX = badgeBox.x + badgeBox.w + 22;
    const cW = rBox.x + rBox.w - cX - 22;

    // Animated wipe clip for content
    ctx.save();
    ctx.beginPath();
    ctx.rect(cX - 6, rBox.y, cW * easeOutExpo(stageP(enterP, 0.16 + i * 0.09, 0.45)) + 12, rBox.h);
    ctx.clip();

    const parts = tier.text
      .split(/[•|,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (parts.length >= 2 && parts.length <= 5) {
      // Render neat styled item chips inside the tier cell
      let fontSize = isPortrait ? 23 : 26;
      ctx.font = `700 ${fontSize}px ${FONT_DISPLAY}`;
      const chipPadX = 18;
      const chipGap = 12;
      const measureTotal = (fs: number) => {
        ctx.font = `700 ${fs}px ${FONT_DISPLAY}`;
        return parts.reduce((acc, p) => acc + ctx.measureText(p).width + chipPadX * 2, 0) + chipGap * (parts.length - 1);
      };
      while (fontSize > 16 && !isPortrait && measureTotal(fontSize) > cW) {
        fontSize -= 2;
      }

      if (!isPortrait && measureTotal(fontSize) <= cW + 4) {
        let curX = cX;
        const cy = rBox.y + rBox.h / 2;
        parts.forEach((p, pi) => {
          const drift = Math.sin(holdT * 1.8 + i + pi * 0.7) * 1.8;
          const b = drawPill(
            ctx,
            curX,
            cy + drift,
            p,
            fontSize,
            hexToRgba(tier.color, light ? 0.12 : 0.14),
            palette.text,
            {
              borderColor: hexToRgba(tier.color, 0.42),
              padX: chipPadX,
              padY: Math.min(14, (rBox.h - fontSize - 24) / 2),
              radius: 12,
              weight: 700,
            }
          );
          curX += b.w + chipGap;
        });
      } else {
        // Multi-line wrapped chips fallback for portrait or long text
        const tWrapped = fitText(ctx, tier.text, cW, isPortrait ? 26 : 26, 17, 2, 700, FONT_DISPLAY);
        ctx.font = `700 ${tWrapped.fontSize}px ${FONT_DISPLAY}`;
        ctx.fillStyle = palette.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const lh = tWrapped.fontSize * 1.28;
        const startY = rBox.y + (rBox.h - tWrapped.lines.length * lh) / 2;
        drawLines(ctx, tWrapped.lines, cX, startY, lh, 'left');
      }
    } else {
      const tWrapped = fitText(ctx, tier.text, cW, isPortrait ? 27 : 29, 17, 2, 700, FONT_DISPLAY);
      ctx.font = `700 ${tWrapped.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lh = tWrapped.fontSize * 1.28;
      const startY = rBox.y + (rBox.h - tWrapped.lines.length * lh) / 2;
      drawLines(ctx, tWrapped.lines, cX, startY, lh, 'left');
    }
    ctx.restore();

    // Hold sheen on S-tier row
    if (i === 0) {
      drawSheenSweep(ctx, rBox, 18, ((holdT * 0.35) % 1.9) - 0.3, '#FCA5A5', 0.16);
    }

    ctx.restore();
  });

  // Footer note strip
  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    const fP = easeOutExpo(stageP(enterP, 0.5, 0.42));
    ctx.save();
    ctx.globalAlpha = vis * fP;
    ctx.translate(0, lerp(18, 0, fP) + exitP * 18);
    drawRoundedRect(ctx, fBox.x, fBox.y, fBox.w, fBox.h, 14);
    ctx.fillStyle = hexToRgba(palette.card, light ? 0.85 : 0.72);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.text, 0.12);
    ctx.lineWidth = 1;
    ctx.stroke();

    const sFit = fitText(ctx, subtitle, fBox.w - 40, isPortrait ? 22 : 22, 15, 2, 600, FONT_BODY);
    ctx.font = `600 ${sFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = sFit.fontSize * 1.25;
    drawLines(ctx, sFit.lines, fBox.x + fBox.w / 2, fBox.y + (fBox.h - sFit.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  23. KURULUM REHBERİ AKIŞI (4 ADIM)
 *  Requirements badge + 4 connected energy-rail step cards
 * ========================================================================== */
function listSetupFlowPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.25, area.y + area.h * 0.3, 460, 280, palette.accent, 0.13 * vis);
  drawDepthPool(ctx, width * 0.78, area.y + area.h * 0.78, 420, 260, '#10B981', 0.10 * vis);
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.045, 54);

  const title = getListFieldValue(scene, 'title');
  const reqBadge = getListFieldValue(scene, 'reqBadge');
  const steps = [1, 2, 3, 4].map((i) => ({
    num: `0${i}`,
    title: getListFieldValue(scene, `s${i}Title`),
    desc: getListFieldValue(scene, `s${i}Desc`),
    meta: getListFieldValue(scene, `s${i}Meta`),
  }));

  // Header + Requirements badge
  const headP = easeOutExpo(stageP(enterP, 0, 0.4));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-20, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);

  if (reqBadge.trim()) {
    drawPill(
      ctx,
      isPortrait ? area.x + area.w / 2 : area.x + area.w,
      area.y + (isPortrait ? tFit.fontSize + 36 : tFit.fontSize / 2 + 4),
      trUpper(reqBadge),
      isPortrait ? 17 : 16,
      hexToRgba(palette.accent, light ? 0.14 : 0.18),
      light ? palette.text : '#F8FAFC',
      {
        align: isPortrait ? 'center' : 'right',
        mono: true,
        borderColor: hexToRgba(palette.accent, 0.55),
        maxW: isPortrait ? area.w : area.w * 0.48,
        padX: 18,
        padY: 9,
      }
    );
  }
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 140 : 96);
  const bodyH = area.y + area.h - bodyTop;

  if (!isPortrait) {
    // 16:9: 2x2 connected serpentine grid
    const colGap = 54;
    const rowGap = 44;
    const cw = (area.w - colGap) / 2;
    const ch = (bodyH - rowGap) / 2;
    const boxes: Box[] = [
      { x: area.x, y: bodyTop, w: cw, h: ch },
      { x: area.x + cw + colGap, y: bodyTop, w: cw, h: ch },
      { x: area.x, y: bodyTop + ch + rowGap, w: cw, h: ch },
      { x: area.x + cw + colGap, y: bodyTop + ch + rowGap, w: cw, h: ch },
    ];

    // Draw animated connecting flow lines between 1->2, 2->3 diagonal, 3->4
    const drawConnector = (x1: number, y1: number, x2: number, y2: number, phaseOffset: number) => {
      const lp = easeOutExpo(stageP(enterP, 0.28 + phaseOffset * 0.15, 0.4));
      ctx.save();
      ctx.globalAlpha = vis * lp;
      ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -holdT * 42;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(lerp(x1, x2, lp), lerp(y1, y2, lp));
      ctx.stroke();
      ctx.setLineDash([]);
      // Traveling pulse dot
      const dotT = (holdT * 0.65 + phaseOffset * 0.3) % 1;
      const dx = lerp(x1, x2, dotT);
      const dy = lerp(y1, y2, dotT);
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(dx, dy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    drawConnector(boxes[0].x + cw, boxes[0].y + ch / 2, boxes[1].x, boxes[1].y + ch / 2, 0);
    drawConnector(boxes[0].x + cw * 0.5, boxes[0].y + ch, boxes[2].x + cw * 0.5, boxes[2].y, 0.5);
    drawConnector(boxes[2].x + cw, boxes[2].y + ch / 2, boxes[3].x, boxes[3].y + ch / 2, 1.0);

    steps.forEach((step, i) => {
      const b = boxes[i];
      const sp = easeOutBackSoft(stageP(enterP, 0.12 + i * 0.11, 0.48));
      const bob = Math.sin(holdT * 1.7 + i * 1.3) * 3;
      ctx.save();
      ctx.globalAlpha = vis * clamp(stageP(enterP, 0.1 + i * 0.1, 0.3));
      ctx.translate(0, lerp(30, 0, sp) + bob + exitP * 20);

      drawElevatedPanel(ctx, b, 24, palette.background, palette.card, palette.accent, 0.28 + (i === 0 ? 0.15 : 0), {
        shadowAlpha: 0.32,
      });

      // Giant watermark numeral
      ctx.font = `900 132px ${FONT_DISPLAY}`;
      ctx.fillStyle = hexToRgba(palette.accent, light ? 0.08 : 0.09);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(step.num, b.x + b.w - 22, b.y + b.h - 4);

      // Step badge + duration chip
      drawPill(ctx, b.x + 28, b.y + 42, `ADIM ${step.num}`, 17, palette.accent, getContrastText(palette.accent), {
        mono: true,
        padX: 16,
        padY: 8,
      });
      if (step.meta.trim()) {
        drawPill(
          ctx,
          b.x + b.w - 28,
          b.y + 42,
          trUpper(step.meta),
          16,
          hexToRgba(palette.text, 0.08),
          palette.muted,
          {
            align: 'right',
            mono: true,
            borderColor: hexToRgba(palette.text, 0.14),
            padX: 14,
            padY: 7,
          }
        );
      }

      const tW = b.w - 56;
      const stFit = fitText(ctx, step.title, tW, 34, 22, 2, 800, FONT_DISPLAY);
      ctx.font = `800 ${stFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      drawLines(ctx, stFit.lines, b.x + 28, b.y + 88, stFit.fontSize * 1.15, 'left');

      const descY = b.y + 88 + stFit.lines.length * stFit.fontSize * 1.15 + 14;
      const sdFit = fitText(ctx, step.desc, tW - 36, 23, 16, 3, 500, FONT_BODY);
      ctx.font = `500 ${sdFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, sdFit.lines, b.x + 28, descY, sdFit.fontSize * 1.35, 'left');

      ctx.restore();
    });
  } else {
    // 9:16: Vertical spine + 4 connected cards
    const spineX = area.x + 34;
    const cardX = area.x + 86;
    const cardW = area.w - 86;
    const gap = 24;
    const cardH = (bodyH - gap * 3) / 4;

    // Spine line
    const spineP = easeOutExpo(stageP(enterP, 0.1, 0.6));
    ctx.save();
    ctx.globalAlpha = vis;
    const yStart = bodyTop + cardH * 0.5;
    const yEnd = bodyTop + 3 * (cardH + gap) + cardH * 0.5;
    ctx.strokeStyle = hexToRgba(palette.accent, 0.35);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(spineX, yStart);
    ctx.lineTo(spineX, lerp(yStart, yEnd, spineP));
    ctx.stroke();

    // Animated traveling glow node
    const pDotY = lerp(yStart, yEnd, (holdT * 0.38) % 1);
    drawDepthPool(ctx, spineX, pDotY, 26, 26, palette.accent, 0.65);
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(spineX, pDotY, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    steps.forEach((step, i) => {
      const cy = bodyTop + i * (cardH + gap);
      const b: Box = { x: cardX, y: cy, w: cardW, h: cardH };
      const sp = easeOutQuint(stageP(enterP, 0.14 + i * 0.11, 0.45));

      ctx.save();
      ctx.globalAlpha = vis * sp;
      // Node circle on spine
      const ny = cy + cardH * 0.5;
      ctx.fillStyle = palette.card;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(spineX, ny, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = `900 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(step.num, spineX, ny + 1);

      ctx.translate(lerp(42, 0, sp), exitP * 18);
      drawElevatedPanel(ctx, b, 20, palette.background, palette.card, palette.accent, 0.25, {
        shadowAlpha: 0.28,
      });

      const pad = 22;
      if (step.meta.trim()) {
        drawPill(
          ctx,
          b.x + b.w - pad,
          b.y + 34,
          trUpper(step.meta),
          15,
          hexToRgba(palette.accent, 0.15),
          light ? palette.text : '#E2E8F0',
          { align: 'right', mono: true, borderColor: hexToRgba(palette.accent, 0.42), padX: 14, padY: 6 }
        );
      }

      const titleMaxW = step.meta.trim() ? b.w - pad * 2 - 170 : b.w - pad * 2;
      const stFit = fitText(ctx, step.title, titleMaxW, 30, 20, 1, 800, FONT_DISPLAY);
      ctx.font = `800 ${stFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(stFit.lines[0] || '', b.x + pad, b.y + 22);

      const sdFit = fitText(ctx, step.desc, b.w - pad * 2, 22, 16, 3, 500, FONT_BODY);
      ctx.font = `500 ${sdFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, sdFit.lines, b.x + pad, b.y + 66, sdFit.fontSize * 1.32, 'left');
      ctx.restore();
    });
  }
}

/* ============================================================================
 *  24. İKİLİ KIYASLAMA LİSTESİ (ARTI / EKSİ PUANLI)
 *  Green Pros vs Red Cons dual arena + center divider + bottom summary ribbon
 * ========================================================================== */
function listProsConsPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  const proCol = '#10B981';
  const conCol = '#EF4444';

  drawStudioBackground(sctx);
  drawDepthPool(
    ctx,
    isPortrait ? width * 0.5 : area.x + area.w * 0.25,
    isPortrait ? area.y + area.h * 0.3 : area.y + area.h * 0.5,
    460,
    300,
    proCol,
    (light ? 0.12 : 0.18) * vis
  );
  drawDepthPool(
    ctx,
    isPortrait ? width * 0.5 : area.x + area.w * 0.75,
    isPortrait ? area.y + area.h * 0.7 : area.y + area.h * 0.5,
    460,
    300,
    conCol,
    (light ? 0.12 : 0.17) * vis
  );
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.04, 60);

  const title = getListFieldValue(scene, 'title');
  const proHead = getListFieldValue(scene, 'proHead') || 'Öne Çıkanlar';
  const conHead = getListFieldValue(scene, 'conHead') || 'Eksiler';
  const pros = [1, 2, 3].map((i) => getListFieldValue(scene, `pro${i}`));
  const cons = [1, 2, 3].map((i) => getListFieldValue(scene, `con${i}`));
  const subtitle = getListFieldValue(scene, 'subtitle');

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

  const footerH = subtitle.trim() ? (isPortrait ? 96 : 74) : 0;
  const bodyTop = area.y + (isPortrait ? 84 : 84);
  const bodyH = area.y + area.h - bodyTop - (footerH ? footerH + 22 : 0);
  const gap = isPortrait ? 26 : 42;

  const proBox: Box = isPortrait
    ? { x: area.x, y: bodyTop, w: area.w, h: (bodyH - gap) / 2 }
    : { x: area.x, y: bodyTop, w: (area.w - gap) / 2, h: bodyH };
  const conBox: Box = isPortrait
    ? { x: area.x, y: bodyTop + proBox.h + gap, w: area.w, h: (bodyH - gap) / 2 }
    : { x: area.x + proBox.w + gap, y: bodyTop, w: (area.w - gap) / 2, h: bodyH };

  const drawColumn = (
    box: Box,
    headText: string,
    items: string[],
    color: string,
    isPro: boolean
  ) => {
    const cP = easeOutQuint(stageP(enterP, isPro ? 0.1 : 0.16, 0.48));
    const slideX = isPortrait ? 0 : isPro ? lerp(-48, 0, cP) : lerp(48, 0, cP);
    const slideY = isPortrait ? (isPro ? lerp(-28, 0, cP) : lerp(28, 0, cP)) : 0;

    ctx.save();
    ctx.globalAlpha = vis * cP;
    ctx.translate(slideX, slideY + exitP * (isPro ? -10 : 10));

    const pulseA = 0.42 + Math.sin(holdT * 2.2 + (isPro ? 0 : Math.PI)) * 0.14;
    drawElevatedPanel(ctx, box, 26, palette.background, palette.card, color, pulseA, {
      lineWidth: 2,
      glowColor: color,
      glowAlpha: 0.16,
      shadowAlpha: 0.34,
    });

    // Top color accent strip
    ctx.save();
    drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 26);
    ctx.clip();
    ctx.fillStyle = color;
    ctx.fillRect(box.x, box.y, box.w, 8);
    ctx.restore();

    // Panel header
    const pad = isPortrait ? 26 : 34;
    const iconR = isPortrait ? 22 : 24;
    const iconCx = box.x + pad + iconR;
    const iconCy = box.y + pad + iconR + 4;
    ctx.fillStyle = hexToRgba(color, light ? 0.16 : 0.22);
    ctx.beginPath();
    ctx.arc(iconCx, iconCy, iconR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (isPro) {
      ctx.moveTo(iconCx - 10, iconCy + 1);
      ctx.lineTo(iconCx - 3, iconCy + 8);
      ctx.lineTo(iconCx + 11, iconCy - 8);
    } else {
      ctx.moveTo(iconCx - 8, iconCy - 8);
      ctx.lineTo(iconCx + 8, iconCy + 8);
      ctx.moveTo(iconCx + 8, iconCy - 8);
      ctx.lineTo(iconCx - 8, iconCy + 8);
    }
    ctx.stroke();

    const hFit = fitText(ctx, trUpper(headText), box.w - pad * 2 - iconR * 2 - 20, isPortrait ? 30 : 32, 20, 1, 900, FONT_DISPLAY);
    ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = isPro ? (light ? '#047857' : '#34D399') : light ? '#B91C1C' : '#F87171';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(hFit.lines[0] || headText, iconCx + iconR + 18, iconCy + 1);

    // 3 Item rows
    const listTop = iconCy + iconR + 22;
    const listH = box.y + box.h - listTop - pad;
    const rGap = isPortrait ? 14 : 18;
    const rH = (listH - rGap * 2) / 3;

    items.forEach((txt, idx) => {
      const rp = easeOutExpo(stageP(enterP, 0.24 + idx * 0.1 + (isPro ? 0 : 0.05), 0.4));
      const ry = listTop + idx * (rH + rGap);
      ctx.save();
      ctx.globalAlpha = vis * rp;
      ctx.translate(lerp(isPro ? -20 : 20, 0, rp), 0);

      drawRoundedRect(ctx, box.x + pad, ry, box.w - pad * 2, rH, 16);
      ctx.fillStyle = hexToRgba(color, light ? 0.07 : 0.1);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(color, 0.25);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Bullet symbol
      ctx.font = `900 ${isPortrait ? 26 : 30}px ${FONT_MONO}`;
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isPro ? '+' : '−', box.x + pad + 26, ry + rH / 2 + 1);

      const tx = box.x + pad + 52;
      const tw = box.w - pad * 2 - 68;
      const f = fitText(ctx, txt, tw, isPortrait ? 24 : 26, 16, 2, 600, FONT_BODY);
      ctx.font = `600 ${f.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lh = f.fontSize * 1.28;
      drawLines(ctx, f.lines, tx, ry + (rH - f.lines.length * lh) / 2, lh, 'left');

      ctx.restore();
    });

    ctx.restore();
  };

  drawColumn(proBox, proHead, pros, proCol, true);
  drawColumn(conBox, conHead, cons, conCol, false);

  // Center VS / ± divider pill
  const midX = isPortrait ? area.x + area.w / 2 : proBox.x + proBox.w + gap / 2;
  const midY = isPortrait ? proBox.y + proBox.h + gap / 2 : bodyTop + bodyH / 2;
  const divP = easeOutBackSoft(stageP(enterP, 0.3, 0.45));
  ctx.save();
  ctx.globalAlpha = vis * clamp(divP);
  ctx.translate(midX, midY);
  ctx.scale(divP, divP);
  drawRoundedRect(ctx, -30, -30, 60, 60, 30);
  ctx.fillStyle = palette.background;
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.font = `900 22px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VS', 0, 1);
  ctx.restore();

  // Bottom summary ribbon
  if (subtitle.trim()) {
    const fBox: Box = { x: area.x, y: area.y + area.h - footerH, w: area.w, h: footerH };
    const fp = easeOutExpo(stageP(enterP, 0.48, 0.4));
    ctx.save();
    ctx.globalAlpha = vis * fp;
    ctx.translate(0, lerp(22, 0, fp) + exitP * 18);
    drawElevatedPanel(ctx, fBox, 18, palette.background, palette.card, palette.accent, 0.38, {
      shadowAlpha: 0.25,
    });
    const sFit = fitText(ctx, subtitle, fBox.w - 48, isPortrait ? 24 : 25, 16, 2, 700, FONT_DISPLAY);
    ctx.font = `700 ${sFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = sFit.fontSize * 1.25;
    drawLines(ctx, sFit.lines, fBox.x + fBox.w / 2, fBox.y + (fBox.h - sFit.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  25. KRİTER BAZLI İNCELEME KARNESİ
 *  Subject badge + 4 scored meter bars + sculpted overall average ring box
 * ========================================================================== */
function listScorecardPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.85, area.y + area.h * 0.48, 480, 380, palette.accent, 0.16 * vis);
  drawDepthPool(ctx, area.x + 120, area.y + 160, 320, 220, '#10B981', 0.09 * vis);
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.04, 56);

  const title = getListFieldValue(scene, 'title');
  const subjectName = getListFieldValue(scene, 'subjectName');
  const avgLabel = getListFieldValue(scene, 'avgLabel') || 'GENEL ORTALAMA';
  const avgScore = getListFieldValue(scene, 'avgScore');
  const criteria = [1, 2, 3, 4].map((i) => {
    const scoreText = getListFieldValue(scene, `c${i}Score`);
    return {
      name: getListFieldValue(scene, `c${i}Name`),
      score: scoreText,
      note: getListFieldValue(scene, `c${i}Note`),
      ratio: parseScoreRatio(scoreText, 0.82 - i * 0.06),
    };
  });
  const avgRatio = parseScoreRatio(avgScore, criteria.reduce((a, c) => a + c.ratio, 0) / 4);

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.4));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-20, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.62, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);

  if (subjectName.trim()) {
    drawPill(
      ctx,
      isPortrait ? area.x + area.w / 2 : area.x + area.w,
      area.y + (isPortrait ? tFit.fontSize + 34 : tFit.fontSize / 2 + 4),
      trUpper(subjectName),
      isPortrait ? 18 : 19,
      hexToRgba(palette.accent, light ? 0.14 : 0.2),
      light ? palette.text : '#F8FAFC',
      {
        align: isPortrait ? 'center' : 'right',
        mono: true,
        borderColor: hexToRgba(palette.accent, 0.6),
        padX: 22,
        padY: 9,
      }
    );
  }
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 142 : 94);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 24 : 34;

  const listBox: Box = isPortrait
    ? { x: area.x, y: bodyTop, w: area.w, h: Math.round(bodyH * 0.72) }
    : { x: area.x, y: bodyTop, w: Math.round(area.w * 0.67), h: bodyH };
  const avgBox: Box = isPortrait
    ? { x: area.x, y: listBox.y + listBox.h + gap, w: area.w, h: bodyH - listBox.h - gap }
    : { x: listBox.x + listBox.w + gap, y: bodyTop, w: area.w - listBox.w - gap, h: bodyH };

  // 4 Criteria rows
  const rowGap = isPortrait ? 16 : 18;
  const rowH = (listBox.h - rowGap * 3) / 4;
  criteria.forEach((cr, i) => {
    const rBox: Box = {
      x: listBox.x,
      y: listBox.y + i * (rowH + rowGap),
      w: listBox.w,
      h: rowH,
    };
    const rp = easeOutQuint(stageP(enterP, 0.1 + i * 0.1, 0.45));
    const fillP = easeOutExpo(stageP(enterP, 0.2 + i * 0.1, 0.55));
    const barCol = cr.ratio >= 0.85 ? '#10B981' : cr.ratio >= 0.7 ? palette.accent : '#F59E0B';

    ctx.save();
    ctx.globalAlpha = vis * rp;
    ctx.translate(lerp(-36, 0, rp), exitP * 16);

    drawElevatedPanel(ctx, rBox, 20, palette.background, palette.card, barCol, 0.28, {
      shadowAlpha: 0.28,
    });

    const pad = isPortrait ? 22 : 28;
    const nFit = fitText(ctx, cr.name, rBox.w - pad * 2 - 150, isPortrait ? 26 : 29, 18, 1, 800, FONT_DISPLAY);
    ctx.font = `800 ${nFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(nFit.lines[0] || '', rBox.x + pad, rBox.y + 18);

    ctx.font = `800 ${isPortrait ? 24 : 28}px ${FONT_MONO}`;
    ctx.fillStyle = barCol;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(cr.score, rBox.x + rBox.w - pad, rBox.y + 18);

    // Animated meter bar
    const barY = rBox.y + (isPortrait ? 58 : 62);
    const barH = isPortrait ? 14 : 16;
    const barW = rBox.w - pad * 2;
    drawRoundedRect(ctx, rBox.x + pad, barY, barW, barH, barH / 2);
    ctx.fillStyle = hexToRgba(palette.text, light ? 0.1 : 0.12);
    ctx.fill();

    const curW = Math.max(barH, barW * cr.ratio * fillP);
    drawRoundedRect(ctx, rBox.x + pad, barY, curW, barH, barH / 2);
    const g = ctx.createLinearGradient(rBox.x + pad, 0, rBox.x + pad + curW, 0);
    g.addColorStop(0, hexToRgba(barCol, 0.85));
    g.addColorStop(1, barCol);
    ctx.fillStyle = g;
    ctx.fill();

    // Subtle traveling highlight dot on bar tip during hold
    const pulseR = 4 + Math.sin(holdT * 3 + i) * 1.4;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(rBox.x + pad + curW - barH * 0.5, barY + barH / 2, pulseR * fillP, 0, Math.PI * 2);
    ctx.fill();

    // Note below bar
    if (cr.note.trim()) {
      const noteFit = fitText(ctx, cr.note, barW, isPortrait ? 19 : 21, 14, 2, 500, FONT_BODY);
      ctx.font = `500 ${noteFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      drawLines(ctx, noteFit.lines, rBox.x + pad, barY + barH + 14, noteFit.fontSize * 1.25, 'left');
    }

    ctx.restore();
  });

  // Overall average score showcase box
  const avgP = easeOutBackSoft(stageP(enterP, 0.25, 0.55));
  const ringP = easeOutExpo(stageP(enterP, 0.32, 0.6));
  const ringCol = avgRatio >= 0.85 ? '#10B981' : avgRatio >= 0.7 ? palette.accent : '#F59E0B';
  ctx.save();
  ctx.globalAlpha = vis * clamp(stageP(enterP, 0.22, 0.3));
  const acx = avgBox.x + avgBox.w / 2;
  const acy = avgBox.y + avgBox.h / 2;
  ctx.translate(acx, acy + exitP * 18);
  ctx.scale(lerp(0.92, 1, avgP), lerp(0.92, 1, avgP));
  ctx.translate(-acx, -acy);

  drawElevatedPanel(ctx, avgBox, 28, palette.background, palette.card, ringCol, 0.55, {
    lineWidth: 2.5,
    glowColor: ringCol,
    glowAlpha: 0.2 + Math.sin(holdT * 2.2) * 0.05,
    shadowAlpha: 0.4,
  });

  if (!isPortrait) {
    const rcx = avgBox.x + avgBox.w / 2;
    const rcy = avgBox.y + avgBox.h * 0.42;
    const radius = Math.min(avgBox.w * 0.34, avgBox.h * 0.24, 138);

    ctx.strokeStyle = hexToRgba(palette.text, 0.12);
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.arc(rcx, rcy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = ringCol;
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(rcx, rcy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * avgRatio * ringP);
    ctx.stroke();
    ctx.lineCap = 'butt';

    const sFit = fitText(ctx, avgScore, radius * 1.6, 56, 26, 1, 900, FONT_MONO);
    ctx.font = `900 ${sFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sFit.lines[0] || avgScore, rcx, rcy + 2);

    const lFit = fitText(ctx, trUpper(avgLabel), avgBox.w - 48, 22, 15, 2, 800, FONT_MONO);
    ctx.font = `800 ${lFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = ringCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    drawLines(ctx, lFit.lines, rcx, rcy + radius + 36, lFit.fontSize * 1.25, 'center');

    // Bottom stamp badge
    drawPill(
      ctx,
      rcx,
      avgBox.y + avgBox.h - 46,
      avgRatio >= 0.85 ? 'TAVSİYE EDİLİR' : avgRatio >= 0.7 ? 'BAŞARILI SKOR' : 'ORTALAMA',
      17,
      hexToRgba(ringCol, light ? 0.16 : 0.2),
      light ? palette.text : '#F8FAFC',
      { align: 'center', mono: true, borderColor: hexToRgba(ringCol, 0.5), padX: 20, padY: 9 }
    );
  } else {
    // Portrait horizontal footer card
    const radius = Math.min(avgBox.h * 0.36, 76);
    const rcx = avgBox.x + 36 + radius;
    const rcy = avgBox.y + avgBox.h / 2;

    ctx.strokeStyle = hexToRgba(palette.text, 0.12);
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.arc(rcx, rcy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = ringCol;
    ctx.lineWidth = 16;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(rcx, rcy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * avgRatio * ringP);
    ctx.stroke();
    ctx.lineCap = 'butt';

    ctx.font = `900 ${Math.round(radius * 0.45)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(Math.round(avgRatio * 100) + '%', rcx, rcy + 1);

    const tx = rcx + radius + 34;
    ctx.font = `800 18px ${FONT_MONO}`;
    ctx.fillStyle = ringCol;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(trUpper(avgLabel), tx, rcy - 8);

    const sFit = fitText(ctx, avgScore, avgBox.x + avgBox.w - tx - 28, 56, 30, 1, 900, FONT_MONO);
    ctx.font = `900 ${sFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textBaseline = 'top';
    ctx.fillText(sFit.lines[0] || avgScore, tx, rcy - 2);
  }
  ctx.restore();
}

/* ============================================================================
 *  26. GELİŞTİRİLMİŞ İÇİNDEKİLER / ZAMAN DAMGASI TABLOSU
 *  Glowing chapter rail + active playhead gliding across 5 timestamped lanes
 * ========================================================================== */
function listTimestampsPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + 120, area.y + area.h * 0.5, 420, 460, palette.accent, 0.14 * vis);
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.04, 52);

  const title = getListFieldValue(scene, 'title');
  const chapters = [1, 2, 3, 4, 5].map((i) => ({
    time: getListFieldValue(scene, `t${i}Time`) || `0${i - 1}:00`,
    title: getListFieldValue(scene, `t${i}Title`),
    note: getListFieldValue(scene, `t${i}Note`),
  }));

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  drawPill(
    ctx,
    isPortrait ? area.x + area.w / 2 : area.x,
    area.y + 18,
    'VİDEO BÖLÜMLERİ',
    isPortrait ? 17 : 16,
    hexToRgba(palette.accent, light ? 0.14 : 0.18),
    palette.accent,
    { align: isPortrait ? 'center' : 'left', mono: true, borderColor: hexToRgba(palette.accent, 0.45) }
  );
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y + 42);
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 124 : 112);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 16 : 14;
  const rowH = (bodyH - gap * 4) / 5;

  const railX = area.x + (isPortrait ? 24 : 34);
  const activeIdxFloat = (holdT * 0.55) % 5;
  const activeIdx = Math.floor(activeIdxFloat);

  // Vertical timeline track
  const yStart = bodyTop + rowH * 0.5;
  const yEnd = bodyTop + 4 * (rowH + gap) + rowH * 0.5;
  const railP = easeOutExpo(stageP(enterP, 0.08, 0.55));
  ctx.save();
  ctx.globalAlpha = vis;
  ctx.strokeStyle = hexToRgba(palette.text, 0.16);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(railX, yStart);
  ctx.lineTo(railX, lerp(yStart, yEnd, railP));
  ctx.stroke();

  const playY = lerp(yStart, yEnd, activeIdxFloat / 4);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(railX, yStart);
  ctx.lineTo(railX, lerp(yStart, playY, railP));
  ctx.stroke();
  drawDepthPool(ctx, railX, playY, 28, 28, palette.accent, 0.65);
  ctx.restore();

  chapters.forEach((ch, i) => {
    const isAct = i === activeIdx;
    const rp = easeOutQuint(stageP(enterP, 0.1 + i * 0.09, 0.44));
    const rBox: Box = {
      x: railX + (isPortrait ? 38 : 50),
      y: bodyTop + i * (rowH + gap),
      w: area.x + area.w - (railX + (isPortrait ? 38 : 50)),
      h: rowH,
    };

    ctx.save();
    ctx.globalAlpha = vis * rp;

    // Node dot on rail
    const ny = rBox.y + rBox.h * 0.5;
    ctx.fillStyle = isAct ? palette.accent : palette.card;
    ctx.strokeStyle = isAct ? '#FFFFFF' : hexToRgba(palette.accent, 0.65);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(railX, ny, isAct ? 12 : 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.translate(lerp(42, 0, rp), exitP * (12 + i * 4));

    drawElevatedPanel(
      ctx,
      rBox,
      18,
      palette.background,
      palette.card,
      isAct ? palette.accent : palette.text,
      isAct ? 0.68 : 0.12,
      {
        lineWidth: isAct ? 2.2 : 1.2,
        glowColor: isAct ? palette.accent : undefined,
        glowAlpha: isAct ? 0.16 : 0,
        shadowAlpha: isAct ? 0.36 : 0.22,
      }
    );

    // Mono timestamp chip
    const tsW = isPortrait ? 122 : 138;
    const tsBox: Box = {
      x: rBox.x + 18,
      y: rBox.y + (rBox.h - Math.min(rBox.h - 24, 58)) / 2,
      w: tsW,
      h: Math.min(rBox.h - 24, 58),
    };
    drawRoundedRect(ctx, tsBox.x, tsBox.y, tsBox.w, tsBox.h, 12);
    ctx.fillStyle = isAct ? palette.accent : hexToRgba(palette.accent, light ? 0.12 : 0.16);
    ctx.fill();

    ctx.font = `800 ${isPortrait ? 24 : 26}px ${FONT_MONO}`;
    ctx.fillStyle = isAct ? getContrastText(palette.accent) : palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch.time, tsBox.x + tsBox.w / 2, tsBox.y + tsBox.h / 2 + 1);

    // Title & curiosity note
    const tx = tsBox.x + tsBox.w + 24;
    const tw = rBox.x + rBox.w - tx - (isPortrait ? 22 : 100);
    const ctFit = fitText(ctx, ch.title, tw, isPortrait ? 28 : 30, 19, 1, 800, FONT_DISPLAY);
    const cnFit = fitText(ctx, ch.note, tw, isPortrait ? 20 : 21, 14, 2, 500, FONT_BODY);

    const totalH = ctFit.fontSize + (cnFit.lines.length ? 8 + cnFit.lines.length * cnFit.fontSize * 1.24 : 0);
    const sy = rBox.y + (rBox.h - totalH) / 2;

    ctx.font = `800 ${ctFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(ctFit.lines[0] || '', tx, sy);

    if (cnFit.lines.length) {
      ctx.font = `500 ${cnFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, cnFit.lines, tx, sy + ctFit.fontSize + 8, cnFit.fontSize * 1.24, 'left');
    }

    // Play notch on landscape
    if (!isPortrait) {
      const px = rBox.x + rBox.w - 44;
      const py = rBox.y + rBox.h / 2;
      ctx.fillStyle = isAct ? palette.accent : hexToRgba(palette.text, 0.22);
      ctx.beginPath();
      ctx.moveTo(px - 8, py - 10);
      ctx.lineTo(px + 10, py);
      ctx.lineTo(px - 8, py + 10);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  27. SIK SORULAN SORULAR (S.S.S.) LİSTESİ
 *  3 stacked editorial Q&A pairs with S badge + indented C answer pane
 * ========================================================================== */
function listFaqPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.2, area.y + area.h * 0.25, 380, 260, palette.accent, 0.14 * vis);
  drawDepthPool(ctx, area.x + area.w * 0.85, area.y + area.h * 0.78, 420, 280, '#38BDF8', 0.10 * vis);
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.04, 58);

  const title = getListFieldValue(scene, 'title');
  const pairs = [1, 2, 3].map((i) => ({
    q: getListFieldValue(scene, `q${i}`),
    a: getListFieldValue(scene, `a${i}`),
  }));

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.38));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  drawPill(
    ctx,
    isPortrait ? area.x + area.w / 2 : area.x,
    area.y + 18,
    'S.S.S. REHBERİ',
    isPortrait ? 17 : 16,
    hexToRgba(palette.accent, 0.18),
    palette.accent,
    { align: isPortrait ? 'center' : 'left', mono: true, borderColor: hexToRgba(palette.accent, 0.45) }
  );
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y + 42);
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 126 : 114);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 30 : 26;
  const pairH = (bodyH - gap * 2) / 3;
  const activePair = Math.floor((holdT * 0.42) % 3);

  pairs.forEach((pair, i) => {
    const py = bodyTop + i * (pairH + gap);
    const qH = Math.round(pairH * 0.42);
    const aH = pairH - qH - 12;
    const indent = isPortrait ? 42 : 76;

    const qP = easeOutQuint(stageP(enterP, 0.08 + i * 0.14, 0.42));
    const aP = easeOutExpo(stageP(enterP, 0.2 + i * 0.14, 0.45));
    const isAct = i === activePair;

    const qBox: Box = { x: area.x, y: py, w: area.w - (isPortrait ? 0 : 40), h: qH };
    const aBox: Box = { x: area.x + indent, y: py + qH + 12, w: area.w - indent, h: aH };

    ctx.save();
    ctx.globalAlpha = vis * qP;
    ctx.translate(lerp(-32, 0, qP), exitP * 14);

    // Question card
    drawElevatedPanel(
      ctx,
      qBox,
      18,
      palette.background,
      palette.card,
      isAct ? palette.accent : palette.text,
      isAct ? 0.62 : 0.14,
      {
        lineWidth: isAct ? 2.2 : 1.3,
        glowColor: isAct ? palette.accent : undefined,
        glowAlpha: isAct ? 0.15 : 0,
      }
    );

    // 'S' badge
    const badgeSize = Math.min(qBox.h - 24, 56);
    const bX = qBox.x + 18;
    const bY = qBox.y + (qBox.h - badgeSize) / 2;
    drawRoundedRect(ctx, bX, bY, badgeSize, badgeSize, 14);
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.font = `900 ${Math.round(badgeSize * 0.56)}px ${FONT_DISPLAY}`;
    ctx.fillStyle = getContrastText(palette.accent);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('S', bX + badgeSize / 2, bY + badgeSize / 2 + 1);

    const qFit = fitText(ctx, pair.q, qBox.w - badgeSize - 64, isPortrait ? 27 : 30, 18, 2, 800, FONT_DISPLAY);
    ctx.font = `800 ${qFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const qLh = qFit.fontSize * 1.18;
    drawLines(ctx, qFit.lines, bX + badgeSize + 22, qBox.y + (qBox.h - qFit.lines.length * qLh) / 2, qLh, 'left');

    if (isAct) {
      drawSheenSweep(ctx, qBox, 18, ((holdT * 0.42) % 1.4) - 0.2, '#FFFFFF', 0.08);
    }
    ctx.restore();

    // L-bracket connector + Answer card
    ctx.save();
    ctx.globalAlpha = vis * aP;
    ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(area.x + indent * 0.45, qBox.y + qBox.h);
    ctx.lineTo(area.x + indent * 0.45, aBox.y + aBox.h * 0.5);
    ctx.lineTo(aBox.x - 4, aBox.y + aBox.h * 0.5);
    ctx.stroke();

    ctx.translate(0, lerp(-14, 0, aP) + exitP * 14);
    drawRoundedRect(ctx, aBox.x, aBox.y, aBox.w, aBox.h, 16);
    ctx.fillStyle = hexToRgba(palette.accent, light ? 0.08 : 0.11);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.3);
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // 'C' mini badge
    const cbS = Math.min(aBox.h - 24, 42);
    const cbX = aBox.x + 18;
    const cbY = aBox.y + (aBox.h - cbS) / 2;
    drawRoundedRect(ctx, cbX, cbY, cbS, cbS, 10);
    ctx.fillStyle = hexToRgba(palette.accent, light ? 0.18 : 0.24);
    ctx.fill();
    ctx.font = `900 ${Math.round(cbS * 0.52)}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('C', cbX + cbS / 2, cbY + cbS / 2 + 1);

    const aFit = fitText(ctx, pair.a, aBox.w - cbS - 60, isPortrait ? 22 : 24, 15, 3, 500, FONT_BODY);
    ctx.font = `500 ${aFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = light ? palette.text : '#E2E8F0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const aLh = aFit.fontSize * 1.32;
    drawLines(ctx, aFit.lines, cbX + cbS + 20, aBox.y + (aBox.h - aFit.lines.length * aLh) / 2, aLh, 'left');

    ctx.restore();
  });
}

/* ============================================================================
 *  28. BAŞARI / GÖREV KONTROL PANOSU
 *  Header + progress badge + 4 mission cards with auto status color coding
 * ========================================================================== */
function resolveMissionStatus(status: string, accent: string): { color: string; kind: 'done' | 'prog' | 'wait' } {
  const s = (status || '').toLocaleLowerCase('tr-TR');
  if (s.includes('tamam') || s.includes('bitti') || s.includes('hazır') || s.includes('yapıldı') || s.includes('onay')) {
    return { color: '#10B981', kind: 'done' };
  }
  if (s.includes('devam') || s.includes('sür') || s.includes('aktif') || s.includes('işlem') || s.includes('çalış')) {
    return { color: '#F59E0B', kind: 'prog' };
  }
  return { color: accent, kind: 'wait' };
}

function listMissionBoardPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + 150, area.y + area.h * 0.25, 380, 260, '#10B981', 0.12 * vis);
  drawDepthPool(ctx, area.x + area.w - 150, area.y + area.h * 0.78, 380, 260, '#F59E0B', 0.11 * vis);
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.04, 54);

  const title = getListFieldValue(scene, 'title');
  const progressTag = getListFieldValue(scene, 'progressTag');
  const tasks = [1, 2, 3, 4].map((i) => {
    const status = getListFieldValue(scene, `g${i}Status`);
    return {
      name: getListFieldValue(scene, `g${i}Name`),
      status,
      note: getListFieldValue(scene, `g${i}Note`),
      meta: resolveMissionStatus(status, '#64748B'),
    };
  });
  const doneCount = tasks.filter((t) => t.meta.kind === 'done').length;
  const doneRatio = doneCount / 4;

  // Header + progress pill + slim animated bar
  const headP = easeOutExpo(stageP(enterP, 0, 0.4));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.62, isPortrait ? 50 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);

  if (progressTag.trim()) {
    drawPill(
      ctx,
      isPortrait ? area.x + area.w / 2 : area.x + area.w,
      area.y + (isPortrait ? tFit.fontSize + 34 : tFit.fontSize / 2 + 4),
      trUpper(progressTag),
      isPortrait ? 17 : 18,
      hexToRgba('#10B981', light ? 0.14 : 0.2),
      light ? '#047857' : '#34D399',
      { align: isPortrait ? 'center' : 'right', mono: true, borderColor: hexToRgba('#10B981', 0.55), padX: 20, padY: 9 }
    );
  }

  // Header completion track
  const trackY = area.y + (isPortrait ? 124 : 74);
  drawRoundedRect(ctx, area.x, trackY, area.w, 8, 4);
  ctx.fillStyle = hexToRgba(palette.text, 0.12);
  ctx.fill();
  drawRoundedRect(ctx, area.x, trackY, Math.max(8, area.w * Math.max(0.08, doneRatio) * easeOutExpo(stageP(enterP, 0.18, 0.55))), 8, 4);
  ctx.fillStyle = '#10B981';
  ctx.fill();
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 156 : 112);
  const bodyH = area.y + area.h - bodyTop;
  const cols = isPortrait ? 1 : 2;
  const rows = isPortrait ? 4 : 2;
  const colGap = 28;
  const rowGap = isPortrait ? 20 : 28;
  const cw = (area.w - colGap * (cols - 1)) / cols;
  const ch = (bodyH - rowGap * (rows - 1)) / rows;

  tasks.forEach((task, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const b: Box = { x: area.x + col * (cw + colGap), y: bodyTop + row * (ch + rowGap), w: cw, h: ch };
    const tp = easeOutBackSoft(stageP(enterP, 0.12 + i * 0.1, 0.45));
    const stCol = task.meta.color;

    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.1 + i * 0.09, 0.28));
    ctx.translate(0, lerp(28, 0, tp) + exitP * 18);

    drawElevatedPanel(ctx, b, 22, palette.background, palette.card, stCol, task.meta.kind === 'wait' ? 0.24 : 0.45, {
      lineWidth: 2,
      glowColor: stCol,
      glowAlpha: task.meta.kind === 'wait' ? 0.04 : 0.14,
      shadowAlpha: 0.3,
    });

    // Left vertical status stripe
    drawRoundedRect(ctx, b.x + 10, b.y + 18, 7, b.h - 36, 4);
    ctx.fillStyle = stCol;
    ctx.fill();

    const pad = isPortrait ? 26 : 30;
    // Status icon circle
    const icX = b.x + pad + 26;
    const icY = b.y + (isPortrait ? 46 : 52);
    ctx.fillStyle = hexToRgba(stCol, light ? 0.14 : 0.2);
    ctx.beginPath();
    ctx.arc(icX, icY, 22, 0, Math.PI * 2);
    ctx.fill();
    if (task.meta.kind === 'done') {
      ctx.strokeStyle = stCol;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(icX - 8, icY + 1);
      ctx.lineTo(icX - 2, icY + 7);
      ctx.lineTo(icX + 9, icY - 7);
      ctx.stroke();
    } else if (task.meta.kind === 'prog') {
      const pulse = 7 + Math.sin(holdT * 4.5 + i) * 2.5;
      ctx.fillStyle = stCol;
      ctx.beginPath();
      ctx.arc(icX, icY, pulse, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = stCol;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(icX, icY, 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Status pill right
    if (task.status.trim()) {
      drawPill(
        ctx,
        b.x + b.w - pad,
        icY,
        trUpper(task.status),
        isPortrait ? 15 : 16,
        hexToRgba(stCol, light ? 0.14 : 0.2),
        task.meta.kind === 'done'
          ? light ? '#047857' : '#34D399'
          : task.meta.kind === 'prog'
            ? light ? '#B45309' : '#FCD34D'
            : palette.muted,
        { align: 'right', mono: true, borderColor: hexToRgba(stCol, 0.52), padX: 16, padY: 7 }
      );
    }

    const nY = icY + (isPortrait ? 38 : 48);
    const nFit = fitText(ctx, task.name, b.w - pad * 2 - 12, isPortrait ? 28 : 34, 20, 2, 800, FONT_DISPLAY);
    ctx.font = `800 ${nFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    drawLines(ctx, nFit.lines, b.x + pad + 6, nY, nFit.fontSize * 1.15, 'left');

    if (task.note.trim()) {
      const noteY = nY + nFit.lines.length * nFit.fontSize * 1.15 + 12;
      const dFit = fitText(ctx, task.note, b.w - pad * 2 - 12, isPortrait ? 20 : 23, 15, 3, 500, FONT_BODY);
      ctx.font = `500 ${dFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, dFit.lines, b.x + pad + 6, noteY, dFit.fontSize * 1.32, 'left');
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  29. KISA SÖZLÜK / TERİM REHBERİ
 *  2×2 (16:9) or 4 stacked (9:16) glossary cards with watermark initial & chip
 * ========================================================================== */
function listGlossaryPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.28, area.y + area.h * 0.35, 420, 320, palette.accent, 0.13 * vis);
  drawDepthPool(ctx, width * 0.78, area.y + area.h * 0.7, 420, 300, '#8B5CF6', 0.10 * vis);
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.04, 62);

  const title = getListFieldValue(scene, 'title');
  const terms = [1, 2, 3, 4].map((i) => ({
    term: getListFieldValue(scene, `d${i}Term`),
    def: getListFieldValue(scene, `d${i}Def`),
    ex: getListFieldValue(scene, `d${i}Ex`),
  }));
  const cardAccents = [palette.accent, '#38BDF8', '#A78BFA', '#10B981'];

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.38));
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

  const bodyTop = area.y + (isPortrait ? 90 : 88);
  const bodyH = area.y + area.h - bodyTop;
  const cols = isPortrait ? 1 : 2;
  const rows = isPortrait ? 4 : 2;
  const colGap = 28;
  const rowGap = isPortrait ? 20 : 28;
  const cw = (area.w - colGap * (cols - 1)) / cols;
  const ch = (bodyH - rowGap * (rows - 1)) / rows;

  terms.forEach((item, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const b: Box = { x: area.x + col * (cw + colGap), y: bodyTop + row * (ch + rowGap), w: cw, h: ch };
    const cp = easeOutBackSoft(stageP(enterP, 0.1 + i * 0.1, 0.46));
    const colHex = cardAccents[i % cardAccents.length];
    const floatY = Math.sin(holdT * 1.5 + i * 1.2) * 3;

    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.08 + i * 0.1, 0.28));
    ctx.translate(0, lerp(30, 0, cp) + floatY + exitP * 16);

    drawElevatedPanel(ctx, b, 24, palette.background, palette.card, colHex, 0.34, {
      lineWidth: 1.8,
      glowColor: colHex,
      glowAlpha: 0.12,
      shadowAlpha: 0.3,
    });

    // Oversized initial watermark drifting subtly
    const initial = (item.term || '?').trim().charAt(0).toLocaleUpperCase('tr-TR');
    ctx.save();
    drawRoundedRect(ctx, b.x, b.y, b.w, b.h, 24);
    ctx.clip();
    ctx.font = `900 ${isPortrait ? 150 : 210}px ${FONT_DISPLAY}`;
    ctx.fillStyle = hexToRgba(colHex, light ? 0.08 : 0.09);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(initial, b.x + b.w - 18 + Math.sin(holdT * 1.1 + i) * 5, b.y + b.h + 24);
    ctx.restore();

    const pad = isPortrait ? 24 : 34;
    // Top short accent bar
    drawRoundedRect(ctx, b.x + pad, b.y + pad, 46, 6, 3);
    ctx.fillStyle = colHex;
    ctx.fill();

    // Bold term heading
    const termFit = fitText(ctx, item.term, b.w - pad * 2, isPortrait ? 34 : 42, 22, 1, 900, FONT_DISPLAY);
    ctx.font = `900 ${termFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(termFit.lines[0] || '', b.x + pad, b.y + pad + 18);

    // Definition text
    const defY = b.y + pad + 26 + termFit.fontSize;
    const defFit = fitText(ctx, item.def, b.w - pad * 2 - 20, isPortrait ? 21 : 24, 15, isPortrait ? 2 : 3, 500, FONT_BODY);
    ctx.font = `500 ${defFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawLines(ctx, defFit.lines, b.x + pad, defY, defFit.fontSize * 1.36, 'left');

    // Example recessed chip pinned at bottom
    if (item.ex.trim()) {
      drawPill(
        ctx,
        b.x + pad,
        b.y + b.h - pad - 18,
        `→ ${trUpper(item.ex)}`,
        isPortrait ? 15 : 17,
        hexToRgba(colHex, light ? 0.12 : 0.16),
        light ? palette.text : '#F8FAFC',
        {
          align: 'left',
          mono: true,
          borderColor: hexToRgba(colHex, 0.45),
          padX: 16,
          padY: 8,
          radius: 10,
          maxW: b.w - pad * 2,
        }
      );
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  30. GÜNCELLEME NOTLARI (ÖNCESİ / SONRASI SATIRLARI)
 *  Version badge + 4 diff rows showing Feature Name + Old → Glowing Arrow → New
 * ========================================================================== */
function listBeforeAfterChangelogPro(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = drawPhaseMotion(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  const newCol = '#10B981';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.78, area.y + area.h * 0.35, 440, 300, newCol, 0.14 * vis);
  drawDepthPool(ctx, area.x + 120, area.y + area.h * 0.8, 360, 260, palette.accent, 0.12 * vis);
  drawSubtleDotMatrix(ctx, width, height, palette.text, 0.04, 54);

  const title = getListFieldValue(scene, 'title');
  const verTag = getListFieldValue(scene, 'verTag');
  const updates = [1, 2, 3, 4].map((i) => ({
    name: getListFieldValue(scene, `u${i}Name`),
    oldVal: getListFieldValue(scene, `u${i}Old`),
    newVal: getListFieldValue(scene, `u${i}New`),
  }));

  // Header + version pill
  const headP = easeOutExpo(stageP(enterP, 0, 0.38));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, isPortrait ? area.w : area.w * 0.65, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);

  if (verTag.trim()) {
    drawPill(
      ctx,
      isPortrait ? area.x + area.w / 2 : area.x + area.w,
      area.y + (isPortrait ? tFit.fontSize + 36 : tFit.fontSize / 2 + 4),
      trUpper(verTag),
      isPortrait ? 17 : 18,
      hexToRgba(newCol, light ? 0.15 : 0.2),
      light ? '#047857' : '#34D399',
      { align: isPortrait ? 'center' : 'right', mono: true, borderColor: hexToRgba(newCol, 0.55), padX: 20, padY: 9 }
    );
  }
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 142 : 102);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 20 : 20;
  const rowH = (bodyH - gap * 3) / 4;

  // Column labels on landscape
  if (!isPortrait) {
    ctx.save();
    ctx.globalAlpha = vis * 0.72 * easeOutExpo(stageP(enterP, 0.1, 0.35));
    ctx.font = `700 16px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'left';
    ctx.fillText('ÖZELLİK', area.x + 32, bodyTop - 16);
    ctx.textAlign = 'center';
    ctx.fillText('ÖNCESİ', area.x + area.w * 0.52, bodyTop - 16);
    ctx.fillStyle = newCol;
    ctx.fillText('SONRASI', area.x + area.w * 0.83, bodyTop - 16);
    ctx.restore();
  }

  updates.forEach((up, i) => {
    const rBox: Box = { x: area.x, y: bodyTop + i * (rowH + gap), w: area.w, h: rowH };
    const rp = easeOutQuint(stageP(enterP, 0.1 + i * 0.1, 0.45));
    const newP = easeOutBackSoft(stageP(enterP, 0.24 + i * 0.1, 0.45));

    ctx.save();
    ctx.globalAlpha = vis * rp;
    ctx.translate(lerp(36, 0, rp), exitP * 16);

    drawElevatedPanel(ctx, rBox, 22, palette.background, palette.card, newCol, 0.28, {
      shadowAlpha: 0.3,
    });

    if (!isPortrait) {
      // Feature name on left
      const nameW = rBox.w * 0.36;
      const nFit = fitText(ctx, up.name, nameW, 32, 20, 2, 800, FONT_DISPLAY);
      ctx.font = `800 ${nFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const nLh = nFit.fontSize * 1.15;
      drawLines(ctx, nFit.lines, rBox.x + 32, rBox.y + (rBox.h - nFit.lines.length * nLh) / 2, nLh, 'left');

      // Old pill
      const oldBox: Box = { x: rBox.x + rBox.w * 0.41, y: rBox.y + (rBox.h - 68) / 2, w: rBox.w * 0.22, h: 68 };
      drawRoundedRect(ctx, oldBox.x, oldBox.y, oldBox.w, oldBox.h, 14);
      ctx.fillStyle = hexToRgba(palette.text, light ? 0.06 : 0.07);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(palette.text, 0.16);
      ctx.lineWidth = 1.4;
      ctx.stroke();

      const oFit = fitText(ctx, up.oldVal, oldBox.w - 24, 24, 16, 1, 700, FONT_MONO);
      ctx.font = `700 ${oFit.fontSize}px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(oFit.lines[0] || '', oldBox.x + oldBox.w / 2, oldBox.y + oldBox.h / 2 + 1);

      // Subtle strikethrough across old value
      const oWidth = ctx.measureText(oFit.lines[0] || '').width;
      ctx.strokeStyle = hexToRgba('#EF4444', 0.55);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(oldBox.x + oldBox.w / 2 - oWidth / 2 - 4, oldBox.y + oldBox.h / 2 + 1);
      ctx.lineTo(oldBox.x + oldBox.w / 2 + oWidth / 2 + 4, oldBox.y + oldBox.h / 2 + 1);
      ctx.stroke();

      // Animated glowing arrow between old and new
      const ax1 = oldBox.x + oldBox.w + 18;
      const ax2 = rBox.x + rBox.w * 0.72 - 18;
      const ay = rBox.y + rBox.h / 2;
      const pulseX = Math.sin(holdT * 3 + i) * 4;
      ctx.strokeStyle = newCol;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(ax1, ay);
      ctx.lineTo(ax2 + pulseX, ay);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ax2 - 10 + pulseX, ay - 9);
      ctx.lineTo(ax2 + pulseX, ay);
      ctx.lineTo(ax2 - 10 + pulseX, ay + 9);
      ctx.stroke();

      // New value glowing pill
      const newBox: Box = { x: rBox.x + rBox.w * 0.72, y: rBox.y + (rBox.h - 72) / 2, w: rBox.w * 0.25, h: 72 };
      ctx.save();
      const ncx = newBox.x + newBox.w / 2;
      const ncy = newBox.y + newBox.h / 2;
      ctx.translate(ncx, ncy);
      ctx.scale(lerp(0.88, 1, newP), lerp(0.88, 1, newP));
      ctx.translate(-ncx, -ncy);

      drawRoundedRect(ctx, newBox.x, newBox.y, newBox.w, newBox.h, 16);
      ctx.fillStyle = hexToRgba(newCol, light ? 0.14 : 0.2);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(newCol, 0.72);
      ctx.lineWidth = 2;
      ctx.stroke();

      const nwFit = fitText(ctx, up.newVal, newBox.w - 24, 26, 17, 1, 800, FONT_MONO);
      ctx.font = `800 ${nwFit.fontSize}px ${FONT_MONO}`;
      ctx.fillStyle = light ? '#047857' : '#34D399';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(nwFit.lines[0] || '', ncx, ncy + 1);
      ctx.restore();
    } else {
      // Portrait stacked card: Feature name top, Old -> New pills bottom
      const pad = 24;
      const nFit = fitText(ctx, up.name, rBox.w - pad * 2, 30, 20, 1, 800, FONT_DISPLAY);
      ctx.font = `800 ${nFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(nFit.lines[0] || '', rBox.x + pad, rBox.y + 24);

      const pillH = Math.min(62, rBox.h - 90);
      const pillY = rBox.y + rBox.h - pillH - 22;
      const arrowW = 48;
      const pillW = (rBox.w - pad * 2 - arrowW) / 2;

      // Old pill
      drawRoundedRect(ctx, rBox.x + pad, pillY, pillW, pillH, 12);
      ctx.fillStyle = hexToRgba(palette.text, 0.08);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(palette.text, 0.16);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      const oFit = fitText(ctx, up.oldVal, pillW - 18, 22, 15, 1, 700, FONT_MONO);
      ctx.font = `700 ${oFit.fontSize}px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(oFit.lines[0] || '', rBox.x + pad + pillW / 2, pillY + pillH / 2 + 1);

      // Arrow
      ctx.font = `900 26px ${FONT_MONO}`;
      ctx.fillStyle = newCol;
      ctx.fillText('→', rBox.x + pad + pillW + arrowW / 2 + Math.sin(holdT * 3 + i) * 3, pillY + pillH / 2);

      // New pill
      const nx = rBox.x + pad + pillW + arrowW;
      drawRoundedRect(ctx, nx, pillY, pillW, pillH, 12);
      ctx.fillStyle = hexToRgba(newCol, light ? 0.14 : 0.2);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(newCol, 0.72);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      const nwFit = fitText(ctx, up.newVal, pillW - 18, 23, 15, 1, 800, FONT_MONO);
      ctx.font = `800 ${nwFit.fontSize}px ${FONT_MONO}`;
      ctx.fillStyle = light ? '#047857' : '#34D399';
      ctx.fillText(nwFit.lines[0] || '', nx + pillW / 2, pillY + pillH / 2 + 1);
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  ROUTER — MADDE / SIRALAMA / LİSTE PRO TEMPLATES (21–30)
 * ========================================================================== */
export function renderListProTemplate(
  id: number,
  scene: ListScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 21:
      listTop5PodiumPro(scene, sctx);
      break;
    case 22:
      listTierListPro(scene, sctx);
      break;
    case 23:
      listSetupFlowPro(scene, sctx);
      break;
    case 24:
      listProsConsPro(scene, sctx);
      break;
    case 25:
      listScorecardPro(scene, sctx);
      break;
    case 26:
      listTimestampsPro(scene, sctx);
      break;
    case 27:
      listFaqPro(scene, sctx);
      break;
    case 28:
      listMissionBoardPro(scene, sctx);
      break;
    case 29:
      listGlossaryPro(scene, sctx);
      break;
    case 30:
    default:
      listBeforeAfterChangelogPro(scene, sctx);
      break;
  }
}
