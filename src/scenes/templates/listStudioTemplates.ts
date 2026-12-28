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
// Shared helpers scoped exclusively to Madde / Sıralama / Liste templates 31–40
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
  ctx.lineWidth = opts?.lineWidth ?? 1.5;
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
  const topY = isPortrait ? 74 : 54;
  const safeBottom = getWaveformSafeBottom(sctx);
  const bottomPad = isPortrait ? 38 : 30;
  return {
    x: padX,
    y: topY,
    w: width - padX * 2,
    h: Math.max(360, height - safeBottom - topY - bottomPad),
  };
}

function getPhase(sctx: SceneRenderContext): {
  enterP: number;
  exitP: number;
  vis: number;
  holdT: number;
} {
  const enterP = sctx.phase.enterRaw;
  const exitP = sctx.phase.exitRaw;
  return {
    enterP,
    exitP,
    vis: 1 - easeInOutCubic(exitP),
    holdT: sctx.localTime,
  };
}

function parseNumericStat(text: string, fallback = 75): number {
  const m = (text || '').match(/(\d+(?:[.,]\d+)?)/);
  if (!m) return fallback;
  const val = parseFloat(m[1].replace(',', '.'));
  if (val <= 10) return clamp(val * 10, 5, 100);
  return clamp(val, 5, 100);
}

/* ============================================================================
 *  31. HAFTALIK / GÜNLÜK YAYIN TAKVİMİ LİSTESİ
 *  Calendar-sheet day badges + 5 schedule lanes + live active-day spotlight
 * ========================================================================== */
function listBroadcastScheduleStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.15, area.y + area.h * 0.25, 420, 280, palette.accent, 0.15 * vis);
  drawDepthPool(ctx, area.x + area.w * 0.85, area.y + area.h * 0.78, 420, 280, '#8B5CF6', 0.12 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, isPortrait ? 64 : 78);

  const title = getListFieldValue(scene, 'title');
  const days = [1, 2, 3, 4, 5].map((i) => ({
    day: getListFieldValue(scene, `d${i}Day`) || `GÜN ${i}`,
    task: getListFieldValue(scene, `d${i}Task`),
    time: getListFieldValue(scene, `d${i}Time`),
  }));
  const dayColors = [palette.accent, '#38BDF8', '#A78BFA', '#10B981', '#F59E0B'];
  const activeDay = Math.floor((holdT * 0.5) % 5);

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.38));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  drawPill(
    ctx,
    isPortrait ? area.x + area.w / 2 : area.x,
    area.y + 18,
    'YAYIN PROGRAMI',
    isPortrait ? 17 : 16,
    hexToRgba(palette.accent, 0.18),
    palette.accent,
    { align: isPortrait ? 'center' : 'left', mono: true, borderColor: hexToRgba(palette.accent, 0.5) }
  );
  const tFit = fitText(ctx, title, area.w, isPortrait ? 50 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y + 42);
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 124 : 112);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 16 : 16;
  const rowH = (bodyH - gap * 4) / 5;

  days.forEach((d, i) => {
    const isAct = i === activeDay;
    const dCol = dayColors[i % dayColors.length];
    const rp = easeOutQuint(stageP(enterP, 0.08 + i * 0.09, 0.44));
    const rBox: Box = {
      x: area.x,
      y: bodyTop + i * (rowH + gap),
      w: area.w,
      h: rowH,
    };

    ctx.save();
    ctx.globalAlpha = vis * rp;
    ctx.translate(lerp(isAct ? 0 : -28, 0, rp) + (isAct ? 6 : 0), exitP * (14 + i * 4));

    drawElevatedPanel(
      ctx,
      rBox,
      20,
      palette.background,
      palette.card,
      isAct ? dCol : palette.text,
      isAct ? 0.72 : 0.12,
      {
        lineWidth: isAct ? 2.4 : 1.3,
        glowColor: isAct ? dCol : undefined,
        glowAlpha: isAct ? 0.18 : 0,
        shadowAlpha: isAct ? 0.36 : 0.24,
      }
    );

    // Calendar sheet badge on left
    const calW = isPortrait ? 166 : 210;
    const calH = rBox.h - 22;
    const calBox: Box = { x: rBox.x + 12, y: rBox.y + 11, w: calW, h: calH };
    drawRoundedRect(ctx, calBox.x, calBox.y, calBox.w, calBox.h, 14);
    ctx.fillStyle = hexToRgba(dCol, light ? 0.12 : 0.14);
    ctx.fill();
    ctx.save();
    drawRoundedRect(ctx, calBox.x, calBox.y, calBox.w, calBox.h, 14);
    ctx.clip();
    // Colored top calendar header strip with two ring binder dots
    ctx.fillStyle = dCol;
    ctx.fillRect(calBox.x, calBox.y, calBox.w, isPortrait ? 20 : 22);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.beginPath();
    ctx.arc(calBox.x + 22, calBox.y + 10, 3.5, 0, Math.PI * 2);
    ctx.arc(calBox.x + calBox.w - 22, calBox.y + 10, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const dFit = fitText(ctx, trUpper(d.day), calBox.w - 16, isPortrait ? 21 : 25, 14, 1, 900, FONT_MONO);
    ctx.font = `900 ${dFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(dFit.lines[0] || d.day, calBox.x + calBox.w / 2, calBox.y + (calBox.h + 20) / 2);

    // Time/tag pill on right (or beneath on very narrow portrait)
    let rightReserve = 24;
    if (d.time.trim()) {
      const tb = drawPill(
        ctx,
        rBox.x + rBox.w - 22,
        rBox.y + rBox.h / 2,
        trUpper(d.time),
        isPortrait ? 16 : 19,
        isAct ? dCol : hexToRgba(dCol, light ? 0.14 : 0.18),
        isAct ? getContrastText(dCol) : palette.text,
        {
          align: 'right',
          mono: true,
          borderColor: hexToRgba(dCol, 0.55),
          padX: isPortrait ? 14 : 20,
          padY: isPortrait ? 8 : 10,
          maxW: isPortrait ? 220 : 280,
        }
      );
      rightReserve = tb.w + 34;
    }

    // Task name
    const tx = calBox.x + calBox.w + (isPortrait ? 20 : 30);
    const tw = Math.max(120, rBox.x + rBox.w - tx - rightReserve);
    const taskFit = fitText(ctx, d.task, tw, isPortrait ? 25 : 32, 17, 2, 800, FONT_DISPLAY);
    ctx.font = `800 ${taskFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const lh = taskFit.fontSize * 1.18;
    drawLines(ctx, taskFit.lines, tx, rBox.y + (rBox.h - taskFit.lines.length * lh) / 2, lh, 'left');

    if (isAct) {
      drawSheenSweep(ctx, rBox, 20, ((holdT * 0.45) % 1.4) - 0.2, dCol, 0.14);
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  32. EN İYİ 3 SEÇİM (ALTIN / GÜMÜŞ / BRONZ)
 *  TRUE 3-pedestal Olympic podium stage on 16:9 / Gold-hero stack on 9:16
 * ========================================================================== */
function listTop3MedalsStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  const gold = '#F59E0B';
  const silver = '#CBD5E1';
  const bronze = '#D97706';

  drawStudioBackground(sctx);
  drawDepthPool(
    ctx,
    width * 0.5,
    isPortrait ? area.y + area.h * 0.28 : area.y + area.h * 0.42,
    isPortrait ? 440 : 520,
    isPortrait ? 300 : 380,
    gold,
    (light ? 0.16 : 0.22) * vis
  );
  drawFineGrid(ctx, width, height, palette.text, 0.035, 72);

  const title = getListFieldValue(scene, 'title');
  const medals = [1, 2, 3].map((i) => ({
    rankNum: i,
    rank: getListFieldValue(scene, `m${i}Rank`) || `#${i}`,
    name: getListFieldValue(scene, `m${i}Name`),
    feat: getListFieldValue(scene, `m${i}Feat`),
    tag: getListFieldValue(scene, `m${i}Tag`),
    color: i === 1 ? gold : i === 2 ? silver : bronze,
    bright: i === 1 ? '#FCD34D' : i === 2 ? '#F1F5F9' : '#FDBA74',
  }));

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.38));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-20, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 88 : 96);
  const bodyH = area.y + area.h - bodyTop;

  if (!isPortrait) {
    // 16:9 Olympic 3-Pedestal Podium: Silver (left), Gold (center tallest), Bronze (right)
    const gap = 30;
    const cw = (area.w - gap * 2) / 3;
    const slots = [
      { m: medals[1], x: area.x, topOffset: 104, delay: 0.16, pedestalH: 68 },
      { m: medals[0], x: area.x + cw + gap, topOffset: 0, delay: 0.28, pedestalH: 108 },
      { m: medals[2], x: area.x + (cw + gap) * 2, topOffset: 150, delay: 0.08, pedestalH: 48 },
    ];

    slots.forEach((slot) => {
      const { m } = slot;
      const isGold = m.rankNum === 1;
      const cardH = bodyH - slot.topOffset - slot.pedestalH;
      const cardBox: Box = { x: slot.x, y: bodyTop + slot.topOffset, w: cw, h: cardH };
      const pedBox: Box = { x: slot.x + 8, y: cardBox.y + cardBox.h + 10, w: cw - 16, h: slot.pedestalH - 10 };
      const cp = easeOutBackSoft(stageP(enterP, slot.delay, 0.56));
      const floatY = Math.sin(holdT * 2 + m.rankNum * 1.4) * (isGold ? 5 : 3);

      ctx.save();
      ctx.globalAlpha = vis * clamp(stageP(enterP, slot.delay - 0.04, 0.28));
      ctx.translate(0, lerp(58, 0, cp) + floatY + exitP * 24);

      // Pedestal riser base
      drawRoundedRect(ctx, pedBox.x, pedBox.y, pedBox.w, pedBox.h, 16);
      const pg = ctx.createLinearGradient(pedBox.x, pedBox.y, pedBox.x, pedBox.y + pedBox.h);
      pg.addColorStop(0, hexToRgba(m.color, light ? 0.35 : 0.42));
      pg.addColorStop(1, hexToRgba(m.color, 0.08));
      ctx.fillStyle = pg;
      ctx.fill();
      ctx.strokeStyle = hexToRgba(m.bright, 0.5);
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = `900 ${Math.min(54, pedBox.h * 0.72)}px ${FONT_DISPLAY}`;
      ctx.fillStyle = hexToRgba(m.bright, 0.65);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`0${m.rankNum}`, pedBox.x + pedBox.w / 2, pedBox.y + pedBox.h / 2 + 2);

      // Main medal card
      drawElevatedPanel(ctx, cardBox, 26, palette.background, palette.card, m.bright, isGold ? 0.85 : 0.45, {
        lineWidth: isGold ? 2.8 : 1.8,
        glowColor: m.color,
        glowAlpha: isGold ? 0.24 : 0.11,
        shadowAlpha: isGold ? 0.46 : 0.3,
      });

      // Top medal circle emblem
      const mCx = cardBox.x + cardBox.w / 2;
      const mCy = cardBox.y + (isGold ? 72 : 62);
      const mR = isGold ? 42 : 34;
      drawDepthPool(ctx, mCx, mCy, mR * 2, mR * 2, m.color, isGold ? 0.38 : 0.18);
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(mCx, mCy, mR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = m.bright;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.font = `900 ${isGold ? 42 : 34}px ${FONT_DISPLAY}`;
      ctx.fillStyle = '#111827';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(m.rankNum), mCx, mCy + 2);

      // Rank pill
      drawPill(
        ctx,
        mCx,
        mCy + mR + 30,
        trUpper(m.rank),
        17,
        hexToRgba(m.color, light ? 0.16 : 0.2),
        light && m.rankNum === 2 ? palette.text : m.bright,
        { align: 'center', mono: true, borderColor: hexToRgba(m.bright, 0.55), padX: 18, padY: 7 }
      );

      // Name
      const nameTop = mCy + mR + 68;
      const nFit = fitText(ctx, m.name, cardBox.w - 44, isGold ? 44 : 36, 22, 2, 900, FONT_DISPLAY);
      ctx.font = `900 ${nFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      drawLines(ctx, nFit.lines, mCx, nameTop, nFit.fontSize * 1.12, 'center');

      // Highlight feature
      const featY = nameTop + nFit.lines.length * nFit.fontSize * 1.12 + 16;
      const fFit = fitText(ctx, m.feat, cardBox.w - 48, isGold ? 23 : 20, 15, 3, 500, FONT_BODY);
      ctx.font = `500 ${fFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, fFit.lines, mCx, featY, fFit.fontSize * 1.32, 'center');

      // Bottom price/score pill
      if (m.tag.trim()) {
        drawPill(
          ctx,
          mCx,
          cardBox.y + cardBox.h - 42,
          m.tag,
          isGold ? 24 : 21,
          isGold ? gold : hexToRgba(m.color, light ? 0.16 : 0.2),
          isGold ? '#111827' : palette.text,
          { align: 'center', mono: true, weight: 900, borderColor: hexToRgba(m.bright, 0.6), padX: 24, padY: 11 }
        );
      }

      if (isGold) {
        drawSheenSweep(ctx, cardBox, 26, ((holdT * 0.34) % 1.8) - 0.3, '#FEF3C7', 0.18);
      }
      ctx.restore();
    });
  } else {
    // 9:16: Gold hero top card + Silver & Bronze crisp medal cards
    const gap = 24;
    const hGold = Math.round(bodyH * 0.39);
    const hOther = (bodyH - hGold - gap * 2) / 2;
    let curY = bodyTop;

    medals.forEach((m, idx) => {
      const h = idx === 0 ? hGold : hOther;
      const b: Box = { x: area.x, y: curY, w: area.w, h };
      curY += h + gap;
      const cp = easeOutBackSoft(stageP(enterP, 0.1 + idx * 0.12, 0.48));
      const isGold = idx === 0;

      ctx.save();
      ctx.globalAlpha = vis * clamp(stageP(enterP, 0.08 + idx * 0.1, 0.28));
      ctx.translate(0, lerp(36, 0, cp) + exitP * 18);

      drawElevatedPanel(ctx, b, 24, palette.background, palette.card, m.bright, isGold ? 0.85 : 0.42, {
        lineWidth: isGold ? 2.5 : 1.6,
        glowColor: m.color,
        glowAlpha: isGold ? 0.24 : 0.11,
      });

      const pad = 28;
      const mR = isGold ? 46 : 36;
      const mCx = b.x + pad + mR;
      const mCy = b.y + b.h / 2;

      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(mCx, mCy, mR, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `900 ${isGold ? 42 : 34}px ${FONT_DISPLAY}`;
      ctx.fillStyle = '#111827';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(m.rankNum), mCx, mCy + 2);

      const tx = mCx + mR + 26;
      const tw = b.x + b.w - tx - pad;
      drawPill(
        ctx,
        tx,
        b.y + 42,
        trUpper(m.rank),
        16,
        hexToRgba(m.color, 0.2),
        light && m.rankNum === 2 ? palette.text : m.bright,
        { mono: true, borderColor: hexToRgba(m.bright, 0.55), padX: 14, padY: 6 }
      );
      if (m.tag.trim()) {
        drawPill(
          ctx,
          b.x + b.w - pad,
          b.y + 42,
          m.tag,
          isGold ? 22 : 19,
          isGold ? gold : hexToRgba(m.color, 0.18),
          isGold ? '#111827' : palette.text,
          { align: 'right', mono: true, weight: 900, padX: 16, padY: 7 }
        );
      }

      const nFit = fitText(ctx, m.name, tw, isGold ? 40 : 32, 22, 1, 900, FONT_DISPLAY);
      ctx.font = `900 ${nFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(nFit.lines[0] || '', tx, b.y + (isGold ? 84 : 78));

      const fFit = fitText(ctx, m.feat, tw, isGold ? 24 : 21, 15, 3, 500, FONT_BODY);
      ctx.font = `500 ${fFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, fFit.lines, tx, b.y + (isGold ? 138 : 120), fFit.fontSize * 1.32, 'left');

      if (isGold) {
        drawSheenSweep(ctx, b, 24, ((holdT * 0.34) % 1.8) - 0.3, '#FEF3C7', 0.16);
      }
      ctx.restore();
    });
  }
}

/* ============================================================================
 *  33. ESKİ VS YENİ ÖZELLİKLER TABLOSU
 *  Architectural 3-column matrix (16:9) / 2-tone split cards (9:16)
 * ========================================================================== */
function listOldVsNewTableStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  const newCol = '#10B981';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.82, area.y + area.h * 0.45, 420, 340, newCol, 0.14 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getListFieldValue(scene, 'title');
  const leftHead = getListFieldValue(scene, 'leftHead') || 'ESKİ';
  const rightHead = getListFieldValue(scene, 'rightHead') || 'YENİ';
  const rows = [1, 2, 3, 4].map((i) => ({
    title: getListFieldValue(scene, `e${i}Title`),
    left: getListFieldValue(scene, `e${i}Left`),
    right: getListFieldValue(scene, `e${i}Right`),
  }));

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.38));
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

  const bodyTop = area.y + (isPortrait ? 86 : 92);
  const bodyH = area.y + area.h - bodyTop;
  const activeRow = Math.floor((holdT * 0.5) % 4);

  if (!isPortrait) {
    const col1W = Math.round(area.w * 0.28);
    const col2W = Math.round(area.w * 0.34);
    const col3W = area.w - col1W - col2W;
    const hdrH = 62;
    const rAreaH = bodyH - hdrH - 12;
    const rGap = 14;
    const rH = (rAreaH - rGap * 3) / 4;

    // Matrix column headers
    const hp = easeOutExpo(stageP(enterP, 0.06, 0.38));
    ctx.save();
    ctx.globalAlpha = vis * hp;
    drawRoundedRect(ctx, area.x, bodyTop, area.w, hdrH, 16);
    ctx.fillStyle = hexToRgba(palette.card, light ? 0.96 : 0.92);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.text, 0.14);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Right column tinted header
    drawRoundedRect(ctx, area.x + col1W + col2W, bodyTop + 4, col3W - 4, hdrH - 8, 13);
    ctx.fillStyle = hexToRgba(newCol, light ? 0.18 : 0.22);
    ctx.fill();

    ctx.font = `800 18px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('ÖZELLİK', area.x + 28, bodyTop + hdrH / 2 + 1);
    ctx.textAlign = 'center';
    ctx.fillText(trUpper(leftHead), area.x + col1W + col2W / 2, bodyTop + hdrH / 2 + 1);
    ctx.fillStyle = light ? '#047857' : '#34D399';
    ctx.fillText(trUpper(rightHead), area.x + col1W + col2W + col3W / 2, bodyTop + hdrH / 2 + 1);
    ctx.restore();

    rows.forEach((row, i) => {
      const ry = bodyTop + hdrH + 12 + i * (rH + rGap);
      const rBox: Box = { x: area.x, y: ry, w: area.w, h: rH };
      const rp = easeOutQuint(stageP(enterP, 0.12 + i * 0.1, 0.44));
      const isAct = i === activeRow;

      ctx.save();
      ctx.globalAlpha = vis * rp;
      ctx.translate(lerp(-24, 0, rp), exitP * 14);

      drawElevatedPanel(ctx, rBox, 18, palette.background, palette.card, isAct ? newCol : palette.text, isAct ? 0.55 : 0.12, {
        lineWidth: isAct ? 2 : 1.2,
      });

      // Right highlighted lane tint
      drawRoundedRect(ctx, rBox.x + col1W + col2W, rBox.y + 8, col3W - 8, rBox.h - 16, 12);
      ctx.fillStyle = hexToRgba(newCol, isAct ? 0.16 : 0.08);
      ctx.fill();

      // Topic title
      const ttFit = fitText(ctx, row.title, col1W - 44, 28, 18, 2, 800, FONT_DISPLAY);
      ctx.font = `800 ${ttFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lh1 = ttFit.fontSize * 1.18;
      drawLines(ctx, ttFit.lines, rBox.x + 28, rBox.y + (rBox.h - ttFit.lines.length * lh1) / 2, lh1, 'left');

      // Divider
      ctx.strokeStyle = hexToRgba(palette.text, 0.1);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rBox.x + col1W, rBox.y + 20);
      ctx.lineTo(rBox.x + col1W, rBox.y + rBox.h - 20);
      ctx.stroke();

      // Left (Old) text
      const lFit = fitText(ctx, row.left, col2W - 48, 23, 15, 2, 500, FONT_BODY);
      ctx.font = `500 ${lFit.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'center';
      const lh2 = lFit.fontSize * 1.28;
      drawLines(ctx, lFit.lines, rBox.x + col1W + col2W / 2, rBox.y + (rBox.h - lFit.lines.length * lh2) / 2, lh2, 'center');

      // Right (New) text
      const rFit = fitText(ctx, row.right, col3W - 56, 24, 15, 2, 700, FONT_DISPLAY);
      ctx.font = `700 ${rFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = light ? '#047857' : '#34D399';
      ctx.textAlign = 'center';
      const lh3 = rFit.fontSize * 1.26;
      drawLines(ctx, rFit.lines, rBox.x + col1W + col2W + col3W / 2 - 4, rBox.y + (rBox.h - rFit.lines.length * lh3) / 2, lh3, 'center');

      ctx.restore();
    });
  } else {
    // 9:16 stacked comparison cards
    const gap = 20;
    const cardH = (bodyH - gap * 3) / 4;
    rows.forEach((row, i) => {
      const b: Box = { x: area.x, y: bodyTop + i * (cardH + gap), w: area.w, h: cardH };
      const rp = easeOutQuint(stageP(enterP, 0.1 + i * 0.1, 0.44));
      ctx.save();
      ctx.globalAlpha = vis * rp;
      ctx.translate(lerp(30, 0, rp), exitP * 16);

      drawElevatedPanel(ctx, b, 20, palette.background, palette.card, i === activeRow ? newCol : palette.text, i === activeRow ? 0.55 : 0.15);

      const pad = 22;
      const ttFit = fitText(ctx, row.title, b.w - pad * 2, 28, 18, 1, 800, FONT_DISPLAY);
      ctx.font = `800 ${ttFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(ttFit.lines[0] || '', b.x + pad, b.y + 18);

      const cellY = b.y + 60;
      const cellH = b.h - cellY + b.y - 18;
      const halfW = (b.w - pad * 2 - 14) / 2;

      // Left cell
      drawRoundedRect(ctx, b.x + pad, cellY, halfW, cellH, 12);
      ctx.fillStyle = hexToRgba(palette.text, 0.06);
      ctx.fill();
      ctx.font = `700 13px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(trUpper(leftHead), b.x + pad + 14, cellY + 12);
      const lf = fitText(ctx, row.left, halfW - 28, 19, 14, 2, 500, FONT_BODY);
      ctx.font = `500 ${lf.fontSize}px ${FONT_BODY}`;
      drawLines(ctx, lf.lines, b.x + pad + 14, cellY + 34, lf.fontSize * 1.24, 'left');

      // Right cell
      const rx = b.x + pad + halfW + 14;
      drawRoundedRect(ctx, rx, cellY, halfW, cellH, 12);
      ctx.fillStyle = hexToRgba(newCol, light ? 0.12 : 0.16);
      ctx.fill();
      ctx.font = `700 13px ${FONT_MONO}`;
      ctx.fillStyle = newCol;
      ctx.fillText(trUpper(rightHead), rx + 14, cellY + 12);
      const rf = fitText(ctx, row.right, halfW - 28, 19, 14, 2, 700, FONT_DISPLAY);
      ctx.font = `700 ${rf.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = light ? '#047857' : '#34D399';
      drawLines(ctx, rf.lines, rx + 14, cellY + 34, rf.fontSize * 1.24, 'left');

      ctx.restore();
    });
  }
}

/* ============================================================================
 *  34. HIZLI KONTROL LİSTESİ (BAŞLAMADAN ÖNCE)
 *  Animated self-ticking checkmarks + amber warning micro-tags + readiness ring
 * ========================================================================== */
function listPreFlightChecklistStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  const okCol = '#10B981';
  const warnCol = '#F59E0B';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.85, area.y + area.h * 0.28, 380, 280, okCol, 0.15 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 62);

  const title = getListFieldValue(scene, 'title');
  const subtitle = getListFieldValue(scene, 'subtitle');
  const items = [1, 2, 3, 4, 5].map((i) => ({
    title: getListFieldValue(scene, `k${i}Title`),
    warn: getListFieldValue(scene, `k${i}Warn`),
  }));

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.36));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, area.w, isPortrait ? 52 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? area.x + area.w / 2 : area.x, area.y);

  if (subtitle.trim()) {
    const sFit = fitText(ctx, subtitle, area.w, isPortrait ? 23 : 24, 15, 2, 500, FONT_BODY);
    ctx.font = `500 ${sFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(
      sFit.lines[0] || '',
      isPortrait ? area.x + area.w / 2 : area.x,
      area.y + tFit.fontSize + 10
    );
  }
  ctx.restore();

  const bodyTop = area.y + (isPortrait ? 116 : 112);
  const bodyH = area.y + area.h - bodyTop;

  if (!isPortrait) {
    // 16:9: 2-column staggered layout (3 left + 2 right + readiness ring box!)
    const gap = 30;
    const cw = (area.w - gap) / 2;
    const rGap = 20;
    const rH = (bodyH - rGap * 2) / 3;

    const boxes: Box[] = [
      { x: area.x, y: bodyTop, w: cw, h: rH },
      { x: area.x, y: bodyTop + rH + rGap, w: cw, h: rH },
      { x: area.x, y: bodyTop + (rH + rGap) * 2, w: cw, h: rH },
      { x: area.x + cw + gap, y: bodyTop, w: cw, h: rH },
      { x: area.x + cw + gap, y: bodyTop + rH + rGap, w: cw, h: rH },
    ];

    items.forEach((it, i) => {
      const b = boxes[i];
      const rp = easeOutQuint(stageP(enterP, 0.1 + i * 0.09, 0.42));
      const tickP = easeOutBackSoft(stageP(enterP, 0.25 + i * 0.11, 0.36));
      ctx.save();
      ctx.globalAlpha = vis * rp;
      ctx.translate(lerp(i < 3 ? -30 : 30, 0, rp), exitP * 16);

      drawElevatedPanel(ctx, b, 20, palette.background, palette.card, okCol, 0.38, { shadowAlpha: 0.28 });

      // Animated check box
      const cbSize = 54;
      const cbX = b.x + 26;
      const cbY = b.y + (b.h - cbSize) / 2;
      drawRoundedRect(ctx, cbX, cbY, cbSize, cbSize, 14);
      ctx.fillStyle = hexToRgba(okCol, lerp(0.08, 0.2, tickP));
      ctx.fill();
      ctx.strokeStyle = okCol;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      if (tickP > 0.05) {
        ctx.save();
        ctx.strokeStyle = okCol;
        ctx.lineWidth = 4.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(cbX + 14, cbY + 28);
        ctx.lineTo(cbX + 23, cbY + 37);
        ctx.lineTo(cbX + 40, cbY + 18);
        ctx.stroke();
        ctx.restore();
      }

      const tx = cbX + cbSize + 22;
      const tw = b.x + b.w - tx - 24;
      const itFit = fitText(ctx, it.title, tw, 28, 18, 2, 800, FONT_DISPLAY);
      ctx.font = `800 ${itFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(itFit.lines[0] || '', tx, b.y + (it.warn.trim() ? 24 : (b.h - itFit.fontSize) / 2));

      if (it.warn.trim()) {
        drawPill(
          ctx,
          tx,
          b.y + b.h - 32,
          `! ${trUpper(it.warn)}`,
          15,
          hexToRgba(warnCol, light ? 0.14 : 0.18),
          light ? '#B45309' : '#FCD34D',
          { mono: true, borderColor: hexToRgba(warnCol, 0.5), padX: 14, padY: 6, radius: 8 }
        );
      }
      ctx.restore();
    });

    // Bottom-right readiness summary tile (6th slot)
    const readyBox: Box = { x: area.x + cw + gap, y: bodyTop + (rH + rGap) * 2, w: cw, h: rH };
    const rdyP = easeOutBackSoft(stageP(enterP, 0.5, 0.45));
    const pulse = 1 + Math.sin(holdT * 2.5) * 0.015;
    ctx.save();
    ctx.globalAlpha = vis * clamp(rdyP);
    ctx.translate(readyBox.x + readyBox.w / 2, readyBox.y + readyBox.h / 2);
    ctx.scale(pulse, pulse);
    ctx.translate(-(readyBox.x + readyBox.w / 2), -(readyBox.y + readyBox.h / 2));

    drawElevatedPanel(ctx, readyBox, 22, palette.background, palette.card, okCol, 0.72, {
      lineWidth: 2.2,
      glowColor: okCol,
      glowAlpha: 0.22,
    });
    const rad = Math.min(readyBox.h * 0.36, 46);
    const rx = readyBox.x + 36 + rad;
    const ry = readyBox.y + readyBox.h / 2;
    ctx.strokeStyle = hexToRgba(okCol, 0.22);
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(rx, ry, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = okCol;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(rx, ry, rad, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(stageP(enterP, 0.15, 0.7)));
    ctx.stroke();
    ctx.font = `900 24px ${FONT_MONO}`;
    ctx.fillStyle = okCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('5/5', rx, ry + 1);

    ctx.textAlign = 'left';
    ctx.font = `900 28px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.fillText('HAZIR DURUMDA', rx + rad + 28, ry - 12);
    ctx.font = `600 18px ${FONT_BODY}`;
    ctx.fillStyle = okCol;
    ctx.fillText('Tüm kontroller tamamlandı', rx + rad + 28, ry + 20);
    ctx.restore();
  } else {
    // 9:16: 5 stacked sleek checklist strips
    const gap = 18;
    const rowH = (bodyH - gap * 4) / 5;
    items.forEach((it, i) => {
      const b: Box = { x: area.x, y: bodyTop + i * (rowH + gap), w: area.w, h: rowH };
      const rp = easeOutQuint(stageP(enterP, 0.08 + i * 0.09, 0.42));
      ctx.save();
      ctx.globalAlpha = vis * rp;
      ctx.translate(lerp(36, 0, rp), exitP * 14);
      drawElevatedPanel(ctx, b, 18, palette.background, palette.card, okCol, 0.36);

      const cbSize = 48;
      const cbX = b.x + 22;
      const cbY = b.y + (b.h - cbSize) / 2;
      drawRoundedRect(ctx, cbX, cbY, cbSize, cbSize, 12);
      ctx.fillStyle = hexToRgba(okCol, 0.18);
      ctx.fill();
      ctx.strokeStyle = okCol;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.strokeStyle = okCol;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cbX + 12, cbY + 25);
      ctx.lineTo(cbX + 20, cbY + 33);
      ctx.lineTo(cbX + 36, cbY + 16);
      ctx.stroke();

      const tx = cbX + cbSize + 20;
      const tw = b.x + b.w - tx - 22;
      const itFit = fitText(ctx, it.title, tw, 27, 18, 1, 800, FONT_DISPLAY);
      ctx.font = `800 ${itFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(itFit.lines[0] || '', tx, b.y + (it.warn.trim() ? 22 : (b.h - itFit.fontSize) / 2));

      if (it.warn.trim()) {
        drawPill(
          ctx,
          tx,
          b.y + b.h - 32,
          `! ${trUpper(it.warn)}`,
          15,
          hexToRgba(warnCol, 0.18),
          light ? '#B45309' : '#FCD34D',
          { mono: true, borderColor: hexToRgba(warnCol, 0.45), padX: 14, padY: 6, radius: 8 }
        );
      }
      ctx.restore();
    });
  }
}

/* ============================================================================
 *  35. OYUNCU / KARAKTER ÖZELLİKLERİ LİSTESİ
 *  RPG diamond radar chart + character crest + 4 segmented 10-tick stat bars
 * ========================================================================== */
function listCharacterStatsStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, isPortrait ? width * 0.5 : area.x + area.w * 0.22, area.y + area.h * 0.45, 420, 360, palette.accent, 0.2 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.04, 60);

  const name = getListFieldValue(scene, 'title');
  const roleBadge = getListFieldValue(scene, 'roleBadge');
  const stats = [1, 2, 3, 4].map((i) => {
    const valStr = getListFieldValue(scene, `p${i}Val`);
    return {
      name: getListFieldValue(scene, `p${i}Name`),
      valStr,
      num: parseNumericStat(valStr, 78),
      desc: getListFieldValue(scene, `p${i}Desc`),
      color: i === 1 ? '#38BDF8' : i === 2 ? '#EF4444' : i === 3 ? '#10B981' : '#A78BFA',
    };
  });

  const drawRadar = (cx: number, cy: number, radius: number, animP: number) => {
    ctx.save();
    // Concentric diamond web
    [0.33, 0.66, 1].forEach((scale) => {
      ctx.strokeStyle = hexToRgba(palette.text, scale === 1 ? 0.28 : 0.12);
      ctx.lineWidth = scale === 1 ? 1.8 : 1;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 2;
        const px = cx + Math.cos(ang) * radius * scale;
        const py = cy + Math.sin(ang) * radius * scale;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    });
    // Cross axes
    ctx.strokeStyle = hexToRgba(palette.text, 0.14);
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();

    // Stat polygon
    const breath = 1 + Math.sin(holdT * 2.4) * 0.02;
    ctx.beginPath();
    stats.forEach((st, i) => {
      const ang = -Math.PI / 2 + (i * Math.PI) / 2;
      const r = radius * (st.num / 100) * animP * breath;
      const px = cx + Math.cos(ang) * r;
      const py = cy + Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = hexToRgba(palette.accent, 0.28);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Vertices
    stats.forEach((st, i) => {
      const ang = -Math.PI / 2 + (i * Math.PI) / 2;
      const r = radius * (st.num / 100) * animP * breath;
      ctx.fillStyle = st.color;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, 7, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  };

  if (!isPortrait) {
    // 16:9: Left Hero Crest + Radar | Right 4 Segmented Stat Bars
    const leftBox: Box = { x: area.x, y: area.y, w: Math.round(area.w * 0.36), h: area.h };
    const rightBox: Box = { x: leftBox.x + leftBox.w + 32, y: area.y, w: area.w - leftBox.w - 32, h: area.h };

    const lp = easeOutQuint(stageP(enterP, 0.04, 0.5));
    ctx.save();
    ctx.globalAlpha = vis * lp;
    ctx.translate(lerp(-36, 0, lp), exitP * 18);
    drawElevatedPanel(ctx, leftBox, 28, palette.background, palette.card, palette.accent, 0.52, {
      lineWidth: 2,
      glowColor: palette.accent,
      glowAlpha: 0.18,
    });

    if (roleBadge.trim()) {
      drawPill(
        ctx,
        leftBox.x + leftBox.w / 2,
        leftBox.y + 52,
        trUpper(roleBadge),
        17,
        hexToRgba(palette.accent, 0.2),
        palette.accent,
        { align: 'center', mono: true, borderColor: hexToRgba(palette.accent, 0.6), padX: 20, padY: 8 }
      );
    }

    const nFit = fitText(ctx, name, leftBox.w - 56, 48, 26, 2, 900, FONT_DISPLAY);
    ctx.font = `900 ${nFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    drawLines(ctx, nFit.lines, leftBox.x + leftBox.w / 2, leftBox.y + 92, nFit.fontSize * 1.1, 'center');

    // Radar diamond
    drawRadar(
      leftBox.x + leftBox.w / 2,
      leftBox.y + leftBox.h * 0.63,
      Math.min(leftBox.w * 0.34, leftBox.h * 0.23, 175),
      easeOutExpo(stageP(enterP, 0.2, 0.65))
    );
    ctx.restore();

    // Right 4 Segmented stat bars
    const rGap = 22;
    const rH = (rightBox.h - rGap * 3) / 4;
    stats.forEach((st, i) => {
      const b: Box = { x: rightBox.x, y: rightBox.y + i * (rH + rGap), w: rightBox.w, h: rH };
      const sp = easeOutQuint(stageP(enterP, 0.12 + i * 0.1, 0.45));
      const fillP = easeOutExpo(stageP(enterP, 0.22 + i * 0.1, 0.55));
      ctx.save();
      ctx.globalAlpha = vis * sp;
      ctx.translate(lerp(36, 0, sp), exitP * 14);
      drawElevatedPanel(ctx, b, 20, palette.background, palette.card, st.color, 0.35);

      const pad = 28;
      ctx.font = `800 30px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(st.name, b.x + pad, b.y + 20);

      ctx.font = `900 34px ${FONT_MONO}`;
      ctx.fillStyle = st.color;
      ctx.textAlign = 'right';
      ctx.fillText(st.valStr, b.x + b.w - pad, b.y + 18);

      // 10 segmented blocks
      const segs = 10;
      const segGap = 8;
      const barY = b.y + 68;
      const barW = b.w - pad * 2;
      const segW = (barW - segGap * (segs - 1)) / segs;
      const litCount = (st.num / 100) * segs * fillP;
      for (let s = 0; s < segs; s++) {
        const sx = b.x + pad + s * (segW + segGap);
        const lit = clamp(litCount - s, 0, 1);
        drawRoundedRect(ctx, sx, barY, segW, 18, 5);
        ctx.fillStyle = hexToRgba(palette.text, 0.1);
        ctx.fill();
        if (lit > 0.02) {
          drawRoundedRect(ctx, sx, barY, segW * lit, 18, 5);
          ctx.fillStyle = st.color;
          ctx.fill();
        }
      }

      if (st.desc.trim()) {
        const df = fitText(ctx, st.desc, barW, 21, 15, 2, 500, FONT_BODY);
        ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        drawLines(ctx, df.lines, b.x + pad, barY + 30, df.fontSize * 1.25, 'left');
      }
      ctx.restore();
    });
  } else {
    // 9:16 portrait character banner with mini radar + 4 stat cards
    const bannerH = 240;
    const banBox: Box = { x: area.x, y: area.y, w: area.w, h: bannerH };
    ctx.save();
    ctx.globalAlpha = vis * easeOutExpo(stageP(enterP, 0, 0.4));
    drawElevatedPanel(ctx, banBox, 24, palette.background, palette.card, palette.accent, 0.55, {
      glowColor: palette.accent,
      glowAlpha: 0.18,
    });
    if (roleBadge.trim()) {
      drawPill(ctx, banBox.x + 28, banBox.y + 52, trUpper(roleBadge), 16, hexToRgba(palette.accent, 0.2), palette.accent, {
        mono: true,
        borderColor: hexToRgba(palette.accent, 0.55),
      });
    }
    const nFit = fitText(ctx, name, banBox.w * 0.62, 42, 24, 2, 900, FONT_DISPLAY);
    ctx.font = `900 ${nFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    drawLines(ctx, nFit.lines, banBox.x + 28, banBox.y + 94, nFit.fontSize * 1.12, 'left');
    drawRadar(banBox.x + banBox.w - 118, banBox.y + banBox.h / 2, 84, easeOutExpo(stageP(enterP, 0.2, 0.6)));
    ctx.restore();

    const listTop = area.y + bannerH + 26;
    const listH = area.y + area.h - listTop;
    const gap = 18;
    const rH = (listH - gap * 3) / 4;
    stats.forEach((st, i) => {
      const b: Box = { x: area.x, y: listTop + i * (rH + gap), w: area.w, h: rH };
      const sp = easeOutQuint(stageP(enterP, 0.12 + i * 0.1, 0.44));
      const fillP = easeOutExpo(stageP(enterP, 0.2 + i * 0.1, 0.55));
      ctx.save();
      ctx.globalAlpha = vis * sp;
      ctx.translate(lerp(36, 0, sp), exitP * 14);
      drawElevatedPanel(ctx, b, 20, palette.background, palette.card, st.color, 0.36);

      const pad = 24;
      ctx.font = `800 28px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(st.name, b.x + pad, b.y + 20);
      ctx.font = `900 32px ${FONT_MONO}`;
      ctx.fillStyle = st.color;
      ctx.textAlign = 'right';
      ctx.fillText(st.valStr, b.x + b.w - pad, b.y + 18);

      const barW = b.w - pad * 2;
      const segs = 10;
      const sGap = 6;
      const sw = (barW - sGap * (segs - 1)) / segs;
      const barY = b.y + 68;
      for (let s = 0; s < segs; s++) {
        const lit = clamp((st.num / 100) * segs * fillP - s, 0, 1);
        drawRoundedRect(ctx, b.x + pad + s * (sw + sGap), barY, sw, 16, 4);
        ctx.fillStyle = hexToRgba(palette.text, 0.12);
        ctx.fill();
        if (lit > 0.02) {
          drawRoundedRect(ctx, b.x + pad + s * (sw + sGap), barY, sw * lit, 16, 4);
          ctx.fillStyle = st.color;
          ctx.fill();
        }
      }
      if (st.desc.trim()) {
        const df = fitText(ctx, st.desc, barW, 20, 14, 2, 500, FONT_BODY);
        ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        drawLines(ctx, df.lines, b.x + pad, barY + 28, df.fontSize * 1.28, 'left');
      }
      ctx.restore();
    });
  }
}

/* ============================================================================
 *  36. SEBEP – SONUÇ ZİNCİRİ LİSTESİ
 *  Amber Cause → animated energy conduit → Emerald Effect bridges
 * ========================================================================== */
function listCauseEffectChainStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  const causeCol = '#F59E0B';
  const effCol = '#10B981';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.2, area.y + area.h * 0.5, 420, 360, causeCol, 0.13 * vis);
  drawDepthPool(ctx, area.x + area.w * 0.8, area.y + area.h * 0.5, 420, 360, effCol, 0.13 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 68);

  const title = getListFieldValue(scene, 'title');
  const chains = [1, 2, 3].map((i) => ({
    cLbl: getListFieldValue(scene, `z${i}CauseLbl`) || 'SEBEP',
    cText: getListFieldValue(scene, `z${i}Cause`),
    eLbl: getListFieldValue(scene, `z${i}EffectLbl`) || 'SONUÇ',
    eText: getListFieldValue(scene, `z${i}Effect`),
  }));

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

  const bodyTop = area.y + (isPortrait ? 90 : 94);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 28 : 28;
  const rowH = (bodyH - gap * 2) / 3;

  chains.forEach((ch, i) => {
    const ry = bodyTop + i * (rowH + gap);
    const cp = easeOutQuint(stageP(enterP, 0.1 + i * 0.14, 0.44));
    const ep = easeOutBackSoft(stageP(enterP, 0.24 + i * 0.14, 0.44));

    if (!isPortrait) {
      const midW = 104;
      const cw = (area.w - midW) / 2;
      const cBox: Box = { x: area.x, y: ry, w: cw, h: rowH };
      const eBox: Box = { x: area.x + cw + midW, y: ry, w: cw, h: rowH };

      // Cause box
      ctx.save();
      ctx.globalAlpha = vis * cp;
      ctx.translate(lerp(-36, 0, cp), exitP * 14);
      drawElevatedPanel(ctx, cBox, 22, palette.background, palette.card, causeCol, 0.52, {
        lineWidth: 2,
        glowColor: causeCol,
        glowAlpha: 0.13,
      });
      drawPill(ctx, cBox.x + 28, cBox.y + 42, trUpper(ch.cLbl), 16, hexToRgba(causeCol, 0.2), light ? '#B45309' : '#FCD34D', {
        mono: true,
        borderColor: hexToRgba(causeCol, 0.55),
      });
      const cf = fitText(ctx, ch.cText, cBox.w - 56, 30, 19, 2, 700, FONT_DISPLAY);
      ctx.font = `700 ${cf.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      drawLines(ctx, cf.lines, cBox.x + 28, cBox.y + 82, cf.fontSize * 1.24, 'left');
      ctx.restore();

      // Animated energy conduit between Cause and Effect
      const ax1 = cBox.x + cBox.w + 8;
      const ax2 = eBox.x - 8;
      const ay = ry + rowH / 2;
      ctx.save();
      ctx.globalAlpha = vis * clamp(ep);
      ctx.strokeStyle = hexToRgba(effCol, 0.45);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(ax1, ay);
      ctx.lineTo(ax2 - 10, ay);
      ctx.stroke();
      const dotX = lerp(ax1, ax2 - 14, (holdT * 0.8 + i * 0.3) % 1);
      ctx.fillStyle = effCol;
      ctx.beginPath();
      ctx.arc(dotX, ay, 7, 0, Math.PI * 2);
      ctx.fill();
      // Arrowhead
      ctx.beginPath();
      ctx.moveTo(ax2 - 14, ay - 12);
      ctx.lineTo(ax2, ay);
      ctx.lineTo(ax2 - 14, ay + 12);
      ctx.strokeStyle = effCol;
      ctx.stroke();
      ctx.restore();

      // Effect box
      ctx.save();
      ctx.globalAlpha = vis * clamp(stageP(enterP, 0.22 + i * 0.14, 0.3));
      ctx.translate(lerp(36, 0, clamp(ep)), exitP * 14);
      drawElevatedPanel(ctx, eBox, 22, palette.background, palette.card, effCol, 0.6, {
        lineWidth: 2,
        glowColor: effCol,
        glowAlpha: 0.16,
      });
      drawPill(ctx, eBox.x + 28, eBox.y + 42, trUpper(ch.eLbl), 16, hexToRgba(effCol, 0.2), light ? '#047857' : '#34D399', {
        mono: true,
        borderColor: hexToRgba(effCol, 0.55),
      });
      const ef = fitText(ctx, ch.eText, eBox.w - 56, 30, 19, 2, 800, FONT_DISPLAY);
      ctx.font = `800 ${ef.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      drawLines(ctx, ef.lines, eBox.x + 28, eBox.y + 82, ef.fontSize * 1.24, 'left');
      ctx.restore();
    } else {
      // 9:16 stacked Cause -> ↓ -> Effect domino card
      const midH = 44;
      const boxH = (rowH - midH) / 2;
      const cBox: Box = { x: area.x, y: ry, w: area.w, h: boxH };
      const eBox: Box = { x: area.x, y: ry + boxH + midH, w: area.w, h: boxH };

      ctx.save();
      ctx.globalAlpha = vis * cp;
      drawElevatedPanel(ctx, cBox, 20, palette.background, palette.card, causeCol, 0.52);
      drawPill(ctx, cBox.x + 24, cBox.y + 38, trUpper(ch.cLbl), 15, hexToRgba(causeCol, 0.2), light ? '#B45309' : '#FCD34D', { mono: true });
      const cf = fitText(ctx, ch.cText, cBox.w - 48, 25, 16, 2, 700, FONT_DISPLAY);
      ctx.font = `700 ${cf.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      drawLines(ctx, cf.lines, cBox.x + 24, cBox.y + 72, cf.fontSize * 1.25, 'left');

      // Down arrow
      ctx.font = `900 30px ${FONT_MONO}`;
      ctx.fillStyle = effCol;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('↓', area.x + area.w / 2, ry + boxH + midH / 2 + Math.sin(holdT * 4 + i) * 3);

      drawElevatedPanel(ctx, eBox, 20, palette.background, palette.card, effCol, 0.62, { glowColor: effCol, glowAlpha: 0.14 });
      drawPill(ctx, eBox.x + 24, eBox.y + 38, trUpper(ch.eLbl), 15, hexToRgba(effCol, 0.2), light ? '#047857' : '#34D399', { mono: true });
      const ef = fitText(ctx, ch.eText, eBox.w - 48, 25, 16, 2, 800, FONT_DISPLAY);
      ctx.font = `800 ${ef.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      drawLines(ctx, ef.lines, eBox.x + 24, eBox.y + 72, ef.fontSize * 1.25, 'left');
      ctx.restore();
    }
  });
}

/* ============================================================================
 *  37. KATEGORİYE GÖRE ÖNERİLER (3 GRUP)
 *  3 color-coded bento pillars side-by-side (16:9) / 3 horizontal cards (9:16)
 * ========================================================================== */
function listGroupedRecommendationsStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.2, area.y + area.h * 0.5, 380, 320, '#38BDF8', 0.12 * vis);
  drawDepthPool(ctx, width * 0.8, area.y + area.h * 0.5, 380, 320, '#10B981', 0.12 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 70);

  const title = getListFieldValue(scene, 'title');
  const groups = [
    { name: getListFieldValue(scene, 'c1Name'), i1: getListFieldValue(scene, 'c1Item1'), i2: getListFieldValue(scene, 'c1Item2'), note: getListFieldValue(scene, 'c1Note'), color: '#38BDF8' },
    { name: getListFieldValue(scene, 'c2Name'), i1: getListFieldValue(scene, 'c2Item1'), i2: getListFieldValue(scene, 'c2Item2'), note: getListFieldValue(scene, 'c2Note'), color: '#A78BFA' },
    { name: getListFieldValue(scene, 'c3Name'), i1: getListFieldValue(scene, 'c3Item1'), i2: getListFieldValue(scene, 'c3Item2'), note: getListFieldValue(scene, 'c3Note'), color: '#10B981' },
  ];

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

  const bodyTop = area.y + (isPortrait ? 90 : 96);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 24 : 28;

  groups.forEach((g, idx) => {
    const b: Box = isPortrait
      ? { x: area.x, y: bodyTop + idx * ((bodyH - gap * 2) / 3 + gap), w: area.w, h: (bodyH - gap * 2) / 3 }
      : { x: area.x + idx * ((area.w - gap * 2) / 3 + gap), y: bodyTop, w: (area.w - gap * 2) / 3, h: bodyH };

    const gp = easeOutBackSoft(stageP(enterP, 0.1 + idx * 0.12, 0.48));
    const floatY = Math.sin(holdT * 1.7 + idx * 1.3) * 3.5;

    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.08 + idx * 0.1, 0.28));
    ctx.translate(0, lerp(34, 0, gp) + floatY + exitP * 18);

    drawElevatedPanel(ctx, b, 26, palette.background, palette.card, g.color, 0.48, {
      lineWidth: 2,
      glowColor: g.color,
      glowAlpha: 0.14,
    });

    // Top color cap bar
    ctx.save();
    drawRoundedRect(ctx, b.x, b.y, b.w, b.h, 26);
    ctx.clip();
    ctx.fillStyle = g.color;
    ctx.fillRect(b.x, b.y, b.w, 10);
    ctx.restore();

    const pad = isPortrait ? 26 : 30;
    if (!isPortrait) {
      drawPill(ctx, b.x + pad, b.y + 52, `GRUP 0${idx + 1}`, 16, hexToRgba(g.color, 0.2), g.color, {
        mono: true,
        borderColor: hexToRgba(g.color, 0.5),
      });
      const gnFit = fitText(ctx, g.name, b.w - pad * 2, 38, 22, 1, 900, FONT_DISPLAY);
      ctx.font = `900 ${gnFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(gnFit.lines[0] || '', b.x + pad, b.y + 88);

      // Two recommendation slots
      const slotTop = b.y + 168;
      const slotH = Math.min(138, (b.h - 280) / 2);
      [g.i1, g.i2].forEach((txt, si) => {
        const sy = slotTop + si * (slotH + 18);
        drawRoundedRect(ctx, b.x + pad, sy, b.w - pad * 2, slotH, 16);
        ctx.fillStyle = hexToRgba(g.color, light ? 0.08 : 0.11);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(g.color, 0.3);
        ctx.lineWidth = 1.4;
        ctx.stroke();

        ctx.font = `900 22px ${FONT_MONO}`;
        ctx.fillStyle = g.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(`0${si + 1}`, b.x + pad + 18, sy + 18);

        const tf = fitText(ctx, txt, b.w - pad * 2 - 42, 24, 16, 3, 700, FONT_DISPLAY);
        ctx.font = `700 ${tf.fontSize}px ${FONT_DISPLAY}`;
        ctx.fillStyle = palette.text;
        drawLines(ctx, tf.lines, b.x + pad + 18, sy + 50, tf.fontSize * 1.25, 'left');
      });

      // Bottom note
      if (g.note.trim()) {
        const ny = b.y + b.h - 76;
        drawRoundedRect(ctx, b.x + pad, ny, b.w - pad * 2, 52, 12);
        ctx.fillStyle = hexToRgba(palette.text, 0.06);
        ctx.fill();
        const nf = fitText(ctx, g.note, b.w - pad * 2 - 28, 18, 14, 1, 600, FONT_BODY);
        ctx.font = `600 ${nf.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(nf.lines[0] || '', b.x + b.w / 2, ny + 26);
      }
    } else {
      // Portrait horizontal group card
      const gnFit = fitText(ctx, g.name, b.w * 0.62, 32, 20, 1, 900, FONT_DISPLAY);
      ctx.font = `900 ${gnFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(gnFit.lines[0] || '', b.x + pad, b.y + 28);

      drawPill(ctx, b.x + b.w - pad, b.y + 42, `0${idx + 1}`, 18, g.color, getContrastText(g.color), {
        align: 'right',
        mono: true,
        padX: 16,
        padY: 6,
      });

      const slotY = b.y + 84;
      const slotW = (b.w - pad * 2 - 14) / 2;
      const slotH = b.h - (g.note.trim() ? 150 : 112);
      [g.i1, g.i2].forEach((txt, si) => {
        const sx = b.x + pad + si * (slotW + 14);
        drawRoundedRect(ctx, sx, slotY, slotW, slotH, 14);
        ctx.fillStyle = hexToRgba(g.color, 0.12);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(g.color, 0.35);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        const tf = fitText(ctx, txt, slotW - 28, 22, 15, 3, 700, FONT_DISPLAY);
        ctx.font = `700 ${tf.fontSize}px ${FONT_DISPLAY}`;
        ctx.fillStyle = palette.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const lh = tf.fontSize * 1.25;
        drawLines(ctx, tf.lines, sx + 14, slotY + (slotH - tf.lines.length * lh) / 2, lh, 'left');
      });

      if (g.note.trim()) {
        ctx.font = `600 18px ${FONT_BODY}`;
        ctx.fillStyle = g.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(g.note, b.x + pad, b.y + b.h - 20);
      }
    }

    ctx.restore();
  });
}

/* ============================================================================
 *  38. ZAMANLA DEĞİŞİM / EVRİM LİSTESİ
 *  Sweeping horizontal axis with alternating above/below cards (16:9)
 * ========================================================================== */
function listEvolutionTimelineStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.52, 540, 260, palette.accent, 0.14 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 64);

  const title = getListFieldValue(scene, 'title');
  const eras = [1, 2, 3, 4].map((i) => ({
    year: getListFieldValue(scene, `v${i}Year`) || `202${i}`,
    stage: getListFieldValue(scene, `v${i}Stage`),
    note: getListFieldValue(scene, `v${i}Note`),
  }));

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

  const bodyTop = area.y + (isPortrait ? 90 : 96);
  const bodyH = area.y + area.h - bodyTop;
  const activeIdx = Math.floor((holdT * 0.52) % 4);

  if (!isPortrait) {
    // Horizontal evolution axis in the center with alternating above/below cards
    const axisY = bodyTop + bodyH / 2;
    const axisP = easeOutExpo(stageP(enterP, 0.08, 0.58));
    ctx.save();
    ctx.globalAlpha = vis;
    ctx.strokeStyle = hexToRgba(palette.text, 0.18);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(area.x + 60, axisY);
    ctx.lineTo(lerp(area.x + 60, area.x + area.w - 60, axisP), axisY);
    ctx.stroke();

    // Animated traveling glow spark along axis
    const sparkX = lerp(area.x + 90, area.x + area.w - 90, (holdT * 0.28) % 1);
    drawDepthPool(ctx, sparkX, axisY, 64, 24, palette.accent, 0.55);
    ctx.restore();

    const slotW = area.w / 4;
    const cardW = slotW - 22;
    const cardH = Math.min(265, bodyH * 0.41);

    eras.forEach((era, i) => {
      const cx = area.x + slotW * i + slotW / 2;
      const above = i % 2 === 0;
      const isAct = i === activeIdx;
      const cy = above ? axisY - 56 - cardH : axisY + 56;
      const b: Box = { x: cx - cardW / 2, y: cy, w: cardW, h: cardH };
      const ep = easeOutBackSoft(stageP(enterP, 0.12 + i * 0.12, 0.48));

      ctx.save();
      ctx.globalAlpha = vis * clamp(stageP(enterP, 0.1 + i * 0.1, 0.28));

      // Connector stem
      ctx.strokeStyle = isAct ? palette.accent : hexToRgba(palette.accent, 0.5);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx, axisY);
      ctx.lineTo(cx, above ? b.y + b.h : b.y);
      ctx.stroke();

      // Diamond node on axis
      ctx.save();
      ctx.translate(cx, axisY);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = isAct ? palette.accent : palette.card;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.fillRect(-13, -13, 26, 26);
      ctx.strokeRect(-13, -13, 26, 26);
      ctx.restore();

      ctx.translate(0, lerp(above ? -28 : 28, 0, ep) + exitP * 14);
      drawElevatedPanel(ctx, b, 22, palette.background, palette.card, palette.accent, isAct ? 0.72 : 0.28, {
        lineWidth: isAct ? 2.4 : 1.5,
        glowColor: isAct ? palette.accent : undefined,
        glowAlpha: isAct ? 0.18 : 0,
      });

      drawPill(ctx, b.x + 24, b.y + 40, era.year, 20, palette.accent, getContrastText(palette.accent), {
        mono: true,
        padX: 18,
        padY: 8,
      });

      const stFit = fitText(ctx, era.stage, b.w - 48, 28, 18, 2, 800, FONT_DISPLAY);
      ctx.font = `800 ${stFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      drawLines(ctx, stFit.lines, b.x + 24, b.y + 78, stFit.fontSize * 1.15, 'left');

      const ny = b.y + 78 + stFit.lines.length * stFit.fontSize * 1.15 + 10;
      const nf = fitText(ctx, era.note, b.w - 48, 19, 14, 3, 500, FONT_BODY);
      ctx.font = `500 ${nf.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, nf.lines, b.x + 24, ny, nf.fontSize * 1.28, 'left');

      ctx.restore();
    });
  } else {
    // 9:16 vertical evolution track with glowing era pills
    const spineX = area.x + 68;
    const gap = 24;
    const rowH = (bodyH - gap * 3) / 4;
    ctx.save();
    ctx.globalAlpha = vis;
    ctx.strokeStyle = hexToRgba(palette.accent, 0.4);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(spineX, bodyTop + rowH * 0.5);
    ctx.lineTo(spineX, bodyTop + 3 * (rowH + gap) + rowH * 0.5);
    ctx.stroke();
    ctx.restore();

    eras.forEach((era, i) => {
      const cy = bodyTop + i * (rowH + gap);
      const b: Box = { x: area.x + 148, y: cy, w: area.w - 148, h: rowH };
      const isAct = i === activeIdx;
      const ep = easeOutQuint(stageP(enterP, 0.1 + i * 0.11, 0.44));

      ctx.save();
      ctx.globalAlpha = vis * ep;
      drawPill(
        ctx,
        spineX,
        cy + rowH / 2,
        era.year,
        20,
        isAct ? palette.accent : palette.card,
        isAct ? getContrastText(palette.accent) : palette.text,
        { align: 'center', mono: true, borderColor: palette.accent, padX: 18, padY: 12 }
      );

      ctx.translate(lerp(36, 0, ep), exitP * 14);
      drawElevatedPanel(ctx, b, 20, palette.background, palette.card, palette.accent, isAct ? 0.65 : 0.25);

      const stFit = fitText(ctx, era.stage, b.w - 48, 28, 18, 1, 800, FONT_DISPLAY);
      ctx.font = `800 ${stFit.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(stFit.lines[0] || '', b.x + 24, b.y + 24);

      const nf = fitText(ctx, era.note, b.w - 48, 21, 15, 3, 500, FONT_BODY);
      ctx.font = `500 ${nf.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      drawLines(ctx, nf.lines, b.x + 24, b.y + 68, nf.fontSize * 1.32, 'left');
      ctx.restore();
    });
  }
}

/* ============================================================================
 *  39. YAPILACAK & KAÇINILACAK HATALAR (ÇİFT ROZETLİ)
 *  3 topic-headed dual-badge tactical cards (BUNU YAP / BUNU YAPMA)
 * ========================================================================== */
function listDoAndDontErrorsStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  const doCol = '#10B981';
  const dontCol = '#EF4444';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, area.x + area.w * 0.2, area.y + area.h * 0.5, 420, 320, doCol, 0.12 * vis);
  drawDepthPool(ctx, area.x + area.w * 0.8, area.y + area.h * 0.5, 420, 320, dontCol, 0.12 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 64);

  const title = getListFieldValue(scene, 'title');
  const rows = [1, 2, 3].map((i) => ({
    topic: getListFieldValue(scene, `h${i}Topic`),
    doTxt: getListFieldValue(scene, `h${i}Do`),
    dontTxt: getListFieldValue(scene, `h${i}Dont`),
  }));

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

  const bodyTop = area.y + (isPortrait ? 90 : 94);
  const bodyH = area.y + area.h - bodyTop;
  const gap = isPortrait ? 26 : 26;
  const rowH = (bodyH - gap * 2) / 3;
  const actIdx = Math.floor((holdT * 0.45) % 3);

  rows.forEach((row, i) => {
    const b: Box = { x: area.x, y: bodyTop + i * (rowH + gap), w: area.w, h: rowH };
    const rp = easeOutQuint(stageP(enterP, 0.1 + i * 0.12, 0.45));
    const isAct = i === actIdx;

    ctx.save();
    ctx.globalAlpha = vis * rp;
    ctx.translate(lerp(0, 0, rp), lerp(28, 0, rp) + exitP * 16);

    drawElevatedPanel(ctx, b, 24, palette.background, palette.card, palette.text, isAct ? 0.3 : 0.14, {
      lineWidth: isAct ? 2 : 1.4,
    });

    // Topic banner strip at top of card
    const topH = isPortrait ? 58 : 54;
    ctx.save();
    drawRoundedRect(ctx, b.x, b.y, b.w, b.h, 24);
    ctx.clip();
    ctx.fillStyle = hexToRgba(palette.text, light ? 0.06 : 0.07);
    ctx.fillRect(b.x, b.y, b.w, topH);
    ctx.restore();

    ctx.font = `800 ${isPortrait ? 24 : 25}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`0${i + 1} · ${row.topic}`, b.x + 28, b.y + topH / 2 + 1);

    const innerTop = b.y + topH + 16;
    const innerH = b.h - topH - 32;
    const pad = 24;
    const splitGap = isPortrait ? 14 : 22;
    const halfW = (b.w - pad * 2 - splitGap) / 2;

    // DO zone (Left green)
    const doBox: Box = { x: b.x + pad, y: innerTop, w: halfW, h: innerH };
    drawRoundedRect(ctx, doBox.x, doBox.y, doBox.w, doBox.h, 16);
    ctx.fillStyle = hexToRgba(doCol, light ? 0.1 : 0.13);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(doCol, 0.45);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    drawPill(ctx, doBox.x + 18, doBox.y + 30, '✓ BUNU YAP', isPortrait ? 13 : 15, doCol, '#052E16', {
      mono: true,
      weight: 900,
      padX: 14,
      padY: 6,
    });
    const doFit = fitText(ctx, row.doTxt, doBox.w - 36, isPortrait ? 20 : 24, 14, isPortrait ? 3 : 2, 700, FONT_DISPLAY);
    ctx.font = `700 ${doFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    drawLines(ctx, doFit.lines, doBox.x + 18, doBox.y + 58, doFit.fontSize * 1.28, 'left');

    // DON'T zone (Right red)
    const dontBox: Box = { x: doBox.x + halfW + splitGap, y: innerTop, w: halfW, h: innerH };
    drawRoundedRect(ctx, dontBox.x, dontBox.y, dontBox.w, dontBox.h, 16);
    ctx.fillStyle = hexToRgba(dontCol, light ? 0.1 : 0.13);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(dontCol, 0.45);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    drawPill(ctx, dontBox.x + 18, dontBox.y + 30, '✕ BUNU YAPMA', isPortrait ? 13 : 15, dontCol, '#FFFFFF', {
      mono: true,
      weight: 900,
      padX: 14,
      padY: 6,
    });
    const dnFit = fitText(ctx, row.dontTxt, dontBox.w - 36, isPortrait ? 20 : 24, 14, isPortrait ? 3 : 2, 600, FONT_BODY);
    ctx.font = `600 ${dnFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    drawLines(ctx, dnFit.lines, dontBox.x + 18, dontBox.y + 58, dnFit.fontSize * 1.28, 'left');

    ctx.restore();
  });
}

/* ============================================================================
 *  40. ÖZET ANAHTAR KELİME BULUTU + AÇIKLAMA
 *  Constellation cloud of 5 cycling-spotlight keyword pills + summary sentence
 * ========================================================================== */
function listKeywordCloudStudio(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const { enterP, exitP, vis, holdT } = getPhase(sctx);
  const light = isLightPalette(palette.background);
  const area = getSafeArea(sctx);

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, area.y + area.h * 0.45, 500, 340, palette.accent, 0.2 * vis);
  drawFineGrid(ctx, width, height, palette.text, 0.035, 76);

  const title = getListFieldValue(scene, 'title');
  const subtitle = getListFieldValue(scene, 'subtitle');
  const tags = [1, 2, 3, 4, 5].map((i) => trUpper(getListFieldValue(scene, `w${i}`))).filter(Boolean);
  const tagColors = [palette.accent, '#38BDF8', '#A78BFA', '#10B981', '#F59E0B'];

  // Header
  const headP = easeOutExpo(stageP(enterP, 0, 0.38));
  ctx.save();
  ctx.globalAlpha = vis * headP;
  ctx.translate(0, lerp(-18, 0, headP) - exitP * 18);
  const tFit = fitText(ctx, title, area.w, isPortrait ? 56 : 56, 30, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', area.x + area.w / 2, area.y);
  ctx.restore();

  const summaryH = isPortrait ? 180 : 148;
  const cloudTop = area.y + (isPortrait ? 104 : 108);
  const cloudH = area.y + area.h - cloudTop - summaryH - 36;
  const cx = area.x + area.w / 2;
  const cy = cloudTop + cloudH / 2;

  // Compute balanced organic 5-node constellation positions
  const coords = isPortrait
    ? [
        { x: cx, y: cloudTop + cloudH * 0.14 },
        { x: cx - area.w * 0.26, y: cloudTop + cloudH * 0.36 },
        { x: cx + area.w * 0.26, y: cloudTop + cloudH * 0.50 },
        { x: cx - area.w * 0.24, y: cloudTop + cloudH * 0.72 },
        { x: cx + area.w * 0.16, y: cloudTop + cloudH * 0.88 },
      ]
    : [
        { x: cx - area.w * 0.29, y: cloudTop + cloudH * 0.26 },
        { x: cx + area.w * 0.29, y: cloudTop + cloudH * 0.26 },
        { x: cx, y: cloudTop + cloudH * 0.50 },
        { x: cx - area.w * 0.26, y: cloudTop + cloudH * 0.76 },
        { x: cx + area.w * 0.26, y: cloudTop + cloudH * 0.76 },
      ];

  const activeTag = Math.floor((holdT * 0.6) % Math.max(1, tags.length));

  // Constellation connecting lines
  const lineP = easeOutExpo(stageP(enterP, 0.16, 0.55));
  ctx.save();
  ctx.globalAlpha = vis * lineP * 0.45;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.lineDashOffset = -holdT * 28;
  for (let i = 0; i < tags.length; i++) {
    const a = coords[i % coords.length];
    const b = coords[(i + 1) % tags.length];
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    if (!isPortrait && i !== 2) {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(cx, cy);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.restore();

  // Pulsing concentric orbital rings behind center
  ctx.save();
  ctx.globalAlpha = vis * 0.2;
  const ringR = Math.min(area.w, cloudH) * (0.28 + Math.sin(holdT * 1.8) * 0.02);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 5 Keyword Pills
  tags.forEach((tag, i) => {
    const pos = coords[i % coords.length];
    const isAct = i === activeTag;
    const col = tagColors[i % tagColors.length];
    const tp = easeOutBackSoft(stageP(enterP, 0.12 + i * 0.09, 0.48));
    const bob = Math.sin(holdT * 1.9 + i * 1.4) * 6;
    const scale = lerp(0.84, isAct ? 1.12 : 1.0, tp);

    ctx.save();
    ctx.globalAlpha = vis * clamp(stageP(enterP, 0.1 + i * 0.08, 0.28));
    ctx.translate(pos.x, pos.y + bob + exitP * 18);
    ctx.scale(scale, scale);

    if (isAct) {
      drawDepthPool(ctx, 0, 0, 190, 90, col, 0.34);
    }

    drawPill(
      ctx,
      0,
      0,
      tag,
      isPortrait ? (isAct ? 28 : 23) : isAct ? 32 : 26,
      isAct ? col : hexToRgba(palette.card, light ? 0.96 : 0.92),
      isAct ? getContrastText(col) : palette.text,
      {
        align: 'center',
        mono: true,
        weight: 900,
        borderColor: isAct ? '#FFFFFF' : hexToRgba(col, 0.65),
        borderWidth: isAct ? 2.5 : 2,
        padX: isPortrait ? 28 : 34,
        padY: isPortrait ? 18 : 20,
        maxW: isPortrait ? area.w * 0.72 : 460,
      }
    );
    ctx.restore();
  });

  // Anchored single-sentence summary ribbon at bottom
  if (subtitle.trim()) {
    const sBox: Box = { x: area.x, y: area.y + area.h - summaryH, w: area.w, h: summaryH };
    const sp = easeOutExpo(stageP(enterP, 0.45, 0.45));
    ctx.save();
    ctx.globalAlpha = vis * sp;
    ctx.translate(0, lerp(28, 0, sp) + exitP * 20);
    drawElevatedPanel(ctx, sBox, 26, palette.background, palette.card, palette.accent, 0.55, {
      lineWidth: 2,
      glowColor: palette.accent,
      glowAlpha: 0.18,
    });
    const sFit = fitText(ctx, subtitle, sBox.w - 72, isPortrait ? 28 : 30, 18, 3, 700, FONT_DISPLAY);
    ctx.font = `700 ${sFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lh = sFit.fontSize * 1.3;
    drawLines(ctx, sFit.lines, sBox.x + sBox.w / 2, sBox.y + (sBox.h - sFit.lines.length * lh) / 2, lh, 'center');
    ctx.restore();
  }
}

/* ============================================================================
 *  ROUTER — MADDE / SIRALAMA / LİSTE STUDIO TEMPLATES (31–40)
 * ========================================================================== */
export function renderListStudioTemplate(
  id: number,
  scene: ListScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 31:
      listBroadcastScheduleStudio(scene, sctx);
      break;
    case 32:
      listTop3MedalsStudio(scene, sctx);
      break;
    case 33:
      listOldVsNewTableStudio(scene, sctx);
      break;
    case 34:
      listPreFlightChecklistStudio(scene, sctx);
      break;
    case 35:
      listCharacterStatsStudio(scene, sctx);
      break;
    case 36:
      listCauseEffectChainStudio(scene, sctx);
      break;
    case 37:
      listGroupedRecommendationsStudio(scene, sctx);
      break;
    case 38:
      listEvolutionTimelineStudio(scene, sctx);
      break;
    case 39:
      listDoAndDontErrorsStudio(scene, sctx);
      break;
    case 40:
    default:
      listKeywordCloudStudio(scene, sctx);
      break;
  }
}
