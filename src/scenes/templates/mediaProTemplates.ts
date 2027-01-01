import { MediaScene } from '../../types';
import {
  drawRoundedRect,
  drawUnmodifiedMedia,
  getContrastText,
  getLuminance,
  hexToRgba,
  isDrawableSource,
  wrapTextLines,
} from '../../engine/canvasHelpers';
import {
  clamp,
  easeInOutCubic,
  easeOutBackSoft,
  easeOutCubic,
  easeOutExpo,
  easeOutQuint,
  lerp,
  stageProgress as stageP,
} from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import { getMediaSlotShortTag, getResolvedMediaSlots } from '../mediaSlots';
import { getMediaFieldValue } from '../mediaTemplateFields';

// ─────────────────────────────────────────────────────────────────────────────
// Shared deterministic helpers (ZERO effects/filters on user media!)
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

function drawFrameBorderGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  time: number,
  speed = 0.22,
  alpha = 0.8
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

/**
 * Clean non-crashing empty slot placeholder (never applies any filter).
 */
function drawEmptySlotPlaceholder(
  sctx: SceneRenderContext,
  box: Box,
  radius: number,
  label: string
): void {
  const { ctx, palette, globalTime } = sctx;
  if (box.w < 24 || box.h < 24) return;
  const light = isLightPalette(palette.background);
  const pulse = 0.5 + 0.5 * Math.sin(globalTime * 2.4);

  ctx.save();
  ctx.filter = 'none';
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;

  if (sctx.isExport) {
    const grad = ctx.createLinearGradient(box.x, box.y, box.x + box.w, box.y + box.h);
    grad.addColorStop(0, '#090C12');
    grad.addColorStop(1, '#111827');
    ctx.fillStyle = grad;
    drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.fillStyle = light ? hexToRgba('#F1F5F9', 0.96) : hexToRgba('#101725', 0.94);
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();

  // Subtle recessed grid inside placeholder ONLY
  ctx.save();
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.clip();
  ctx.strokeStyle = hexToRgba(palette.text, light ? 0.05 : 0.045);
  ctx.lineWidth = 1;
  const step = Math.max(36, Math.min(68, box.w / 7));
  for (let gx = box.x; gx < box.x + box.w; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, box.y);
    ctx.lineTo(gx, box.y + box.h);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = hexToRgba(palette.accent, 0.36 + 0.22 * pulse);
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  drawRoundedRect(ctx, box.x + 2, box.y + 2, box.w - 4, box.h - 4, Math.max(4, radius - 2));
  ctx.stroke();
  ctx.setLineDash([]);

  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const s = clamp(Math.min(box.w, box.h) / 300, 0.42, 1.0);
  const iw = 68 * s;
  const ih = 48 * s;
  const iy = box.h > 140 ? cy - ih * 0.85 : cy - ih / 2;

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = Math.max(2, 2.6 * s);
  drawRoundedRect(ctx, cx - iw / 2, iy, iw, ih, 8 * s);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx - iw * 0.22, iy + ih * 0.32, 5 * s, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - iw * 0.38, iy + ih * 0.82);
  ctx.lineTo(cx - iw * 0.08, iy + ih * 0.5);
  ctx.lineTo(cx + iw * 0.12, iy + ih * 0.68);
  ctx.lineTo(cx + iw * 0.28, iy + ih * 0.45);
  ctx.lineTo(cx + iw * 0.42, iy + ih * 0.82);
  ctx.stroke();

  if (box.h > 125 && box.w > 125) {
    const fs = Math.max(14, Math.round(21 * clamp(s, 0.7, 1)));
    ctx.font = `700 ${fs}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(label, cx, iy + ih + 12 * s, box.w - 24);
    if (box.h > 200 && box.w > 220) {
      ctx.font = `500 ${Math.max(12, fs - 5)}px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(palette.text, 0.6);
      ctx.fillText('Medya sekmesinden seçin', cx, iy + ih + 12 * s + fs + 6, box.w - 24);
    }
  }

  ctx.restore();
}

/**
 * Draws the user's media STRICTLY unmodified (zero filter, zero tint, zero blur,
 * zero distortion, preserving natural aspect ratio).
 */
function drawRawMediaSlot(
  sctx: SceneRenderContext,
  scene: MediaScene,
  slotIndex: number,
  box: Box,
  radius: number
): void {
  const { ctx, mediaMap, palette } = sctx;
  const slots = getResolvedMediaSlots(scene);
  const slot = slots[slotIndex];
  const entry = slot?.mediaId ? mediaMap.get(slot.mediaId) : undefined;
  const label = getMediaSlotShortTag(scene.templateId || 21, slotIndex);

  if (!entry || entry.width <= 0 || entry.height <= 0) {
    if (sctx.isExport || slot?.mediaId) {
      ctx.save();
      ctx.fillStyle = '#090C12';
      if (radius > 0) {
        drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
        ctx.fill();
      } else {
        ctx.fillRect(box.x, box.y, box.w, box.h);
      }
      ctx.restore();
      return;
    }
    drawEmptySlotPlaceholder(sctx, box, radius, label);
    return;
  }

  const resolvedFit = scene.fit || 'cover';
  const resolvedFocalX = slot?.focusX ?? scene.focusX ?? entry.focalX ?? 0.5;
  const resolvedFocalY = slot?.focusY ?? scene.focusY ?? entry.focalY ?? 0.5;

  if (sctx.suppressVideoSlotDraw && entry.kind === 'video' && slot?.mediaId) {
    sctx.onCaptureVideoSlotBox?.({
      mediaId: slot.mediaId,
      slotIndex,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      fit: resolvedFit,
      focalX: Math.max(0, Math.min(1, resolvedFocalX)),
      focalY: Math.max(0, Math.min(1, resolvedFocalY)),
      radius,
    });
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000000';
    if (radius > 0) {
      drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
      ctx.fill();
    } else {
      ctx.fillRect(box.x, box.y, box.w, box.h);
    }
    ctx.restore();
    return;
  }

  if (!isDrawableSource(entry.element)) {
    ctx.save();
    ctx.fillStyle = '#090C12';
    if (radius > 0) {
      drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
      ctx.fill();
    } else {
      ctx.fillRect(box.x, box.y, box.w, box.h);
    }
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.filter = 'none';
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;

  // Clean neutral backing behind 'contain' letterbox gaps (no effect on media pixels)
  ctx.fillStyle = isLightPalette(palette.background) ? '#0F172A' : '#06090F';
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();

  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.clip();
  const useKenBurns = entry.kind === 'image' && Boolean(slot?.kenBurns ?? scene.kenBurns);
  const kbProgress = useKenBurns ? sctx.localTime / Math.max(0.5, sctx.duration) : 0;
  const kbDir = (scene.templateId + slotIndex) % 2 === 0 ? 1 : -1;
  drawUnmodifiedMedia(
    ctx,
    entry.element,
    entry.width,
    entry.height,
    box,
    scene.fit || 'cover',
    {
      x: slot?.focusX ?? scene.focusX ?? entry.focalX,
      y: slot?.focusY ?? scene.focusY ?? entry.focalY,
    },
    useKenBurns
      ? {
          progress: kbProgress,
          zoomFrom: kbDir > 0 ? 1.02 : 1.11,
          zoomTo: kbDir > 0 ? 1.11 : 1.02,
          panX: kbDir * 0.65,
          panY: slotIndex % 2 === 0 ? -0.35 : 0.35,
        }
      : undefined
  );
  ctx.restore();
}

function drawFrameShell(
  ctx: CanvasRenderingContext2D,
  box: Box,
  radius: number,
  fill: string,
  border: string,
  light: boolean,
  shadowAlpha = 0.42
): void {
  ctx.save();
  ctx.shadowColor = light ? `rgba(15,23,42,${shadowAlpha * 0.34})` : `rgba(0,0,0,${shadowAlpha})`;
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = fill;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = border;
  ctx.lineWidth = 2.4;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.stroke();
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 21. Belgesel Kanıt Dosyası (2 Medya)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProDossierEvidence(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const docTag = trUpper(getMediaFieldValue(scene, 'docTag'));
  const leftTitle = trUpper(getMediaFieldValue(scene, 'leftTitle'));
  const leftNote = getMediaFieldValue(scene, 'leftNote');
  const rightTitle = trUpper(getMediaFieldValue(scene, 'rightTitle'));
  const rightNote = getMediaFieldValue(scene, 'rightNote');
  const summary = getMediaFieldValue(scene, 'subtitle');

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.18, height * 0.25, Math.max(width, height) * 0.42, palette.accent, light ? 0.08 : 0.18);

  const padX = isPortrait ? 48 : 84;
  const topSafe = isPortrait ? 104 : 58;
  const bottomLimit = height - safeBottom - 20;
  const usableW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Top folder tag strip
  const tagIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.42));
  const tagH = isPortrait ? 52 : 48;
  ctx.save();
  ctx.globalAlpha *= tagIn;
  ctx.translate((1 - tagIn) * -36, 0);
  ctx.font = `800 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
  const tw = Math.min(usableW * 0.85, Math.max(240, ctx.measureText(docTag).width + 64));
  ctx.fillStyle = palette.accent;
  drawChamfer(ctx, padX, topSafe, tw, tagH, 10);
  ctx.fill();
  const dotA = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(globalTime * 5));
  ctx.fillStyle = hexToRgba('#EF4444', dotA);
  ctx.beginPath();
  ctx.arc(padX + 24, topSafe + tagH / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(docTag, padX + 40, topSafe + tagH / 2 + 1, tw - 54);
  ctx.restore();

  const summaryH = isPortrait ? 82 : 70;
  const cardsTop = topSafe + tagH + (isPortrait ? 24 : 26);
  const cardsBottom = bottomLimit - summaryH - (isPortrait ? 20 : 22);
  const cardsH = Math.max(280, cardsBottom - cardsTop);

  const drawEvidenceCard = (
    box: Box,
    slotIdx: number,
    head: string,
    note: string,
    pVal: number,
    slideDir: number
  ) => {
    const captionH = isPortrait ? 92 : 104;
    const framePad = 12;
    const mediaBox: Box = {
      x: box.x + framePad,
      y: box.y + framePad,
      w: box.w - framePad * 2,
      h: Math.max(80, box.h - captionH - framePad),
    };

    ctx.save();
    ctx.globalAlpha *= pVal;
    ctx.translate((1 - pVal) * slideDir * 44, exit * 20);

    drawFrameShell(
      ctx,
      box,
      20,
      hexToRgba(palette.card, light ? 0.96 : 0.92),
      hexToRgba(palette.accent, 0.45),
      light,
      0.48
    );
    drawCornerTicks(ctx, box.x - 5, box.y - 5, box.w + 10, box.h + 10, 18, palette.accent, 2.5);
    drawRawMediaSlot(sctx, scene, slotIdx, mediaBox, 14);

    // Caption area strictly BELOW media box (never covering user pixels!)
    const tx = box.x + 22;
    const ty = mediaBox.y + mediaBox.h + 14;
    const maxTW = box.w - 44;
    const hFit = fitText(ctx, head, maxTW, isPortrait ? 24 : 24, 15, 1, 800, FONT_MONO);
    ctx.font = `800 ${hFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(hFit.lines[0] || '', tx, ty, maxTW);

    const nFit = fitText(ctx, note, maxTW, isPortrait ? 22 : 22, 14, 2, 500, FONT_BODY);
    ctx.font = `500 ${nFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    nFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, tx, ty + hFit.fontSize + 8 + li * nFit.fontSize * 1.2, maxTW);
    });
    ctx.restore();
  };

  const pL = easeOutExpo(stageP(phase.enterRaw, 0.1, 0.46));
  const pR = easeOutExpo(stageP(phase.enterRaw, 0.22, 0.46));

  if (isPortrait) {
    const gap = 24;
    const ch = (cardsH - gap) / 2;
    drawEvidenceCard({ x: padX, y: cardsTop, w: usableW, h: ch }, 0, leftTitle, leftNote, pL, -1);
    drawEvidenceCard({ x: padX, y: cardsTop + ch + gap, w: usableW, h: ch }, 1, rightTitle, rightNote, pR, 1);
  } else {
    const gap = 36;
    const cw = (usableW - gap) / 2;
    drawEvidenceCard({ x: padX, y: cardsTop, w: cw, h: cardsH }, 0, leftTitle, leftNote, pL, -1);
    drawEvidenceCard({ x: padX + cw + gap, y: cardsTop, w: cw, h: cardsH }, 1, rightTitle, rightNote, pR, 1);
  }

  // Bottom common summary bar
  const sIn = easeOutCubic(stageP(phase.enterRaw, 0.48, 0.42));
  const sy = bottomLimit - summaryH;
  ctx.save();
  ctx.globalAlpha *= sIn;
  ctx.fillStyle = hexToRgba(palette.card, light ? 0.96 : 0.9);
  drawRoundedRect(ctx, padX, sy, usableW, summaryH, 16);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
  ctx.lineWidth = 2;
  ctx.stroke();

  const sf = fitText(ctx, summary, usableW - 56, isPortrait ? 25 : 26, 15, 2, 600, FONT_BODY);
  ctx.font = `600 ${sf.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  sf.lines.forEach((ln, li) => {
    ctx.fillText(ln, width / 2, sy + summaryH / 2 + (li - (sf.lines.length - 1) / 2) * sf.fontSize * 1.2);
  });
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 22. İki Oyunlu Canlı Kıyaslama (2 Medya)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProLiveVersus(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const heading = getMediaFieldValue(scene, 'title');
  const g1Name = trUpper(getMediaFieldValue(scene, 'game1Name'));
  const g1Score = trUpper(getMediaFieldValue(scene, 'game1Score'));
  const g2Name = trUpper(getMediaFieldValue(scene, 'game2Name'));
  const g2Score = trUpper(getMediaFieldValue(scene, 'game2Score'));
  const vsBadge = trUpper(getMediaFieldValue(scene, 'vsBadge') || 'VS');
  const winnerLine = getMediaFieldValue(scene, 'subtitle');

  const tint1 = '#38BDF8';
  const tint2 = palette.accent;

  drawStudioBackground(sctx, 'minimal');
  drawDepthPool(ctx, width * 0.25, height * 0.45, Math.max(width, height) * 0.4, tint1, light ? 0.08 : 0.16);
  drawDepthPool(ctx, width * 0.75, height * 0.55, Math.max(width, height) * 0.4, tint2, light ? 0.08 : 0.18);

  const padX = isPortrait ? 46 : 76;
  const topSafe = isPortrait ? 100 : 54;
  const bottomLimit = height - safeBottom - 18;
  const usableW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Header title
  const hFit = fitText(ctx, heading, usableW - 40, isPortrait ? 48 : 50, 26, 1, 900, FONT_DISPLAY);
  const headH = hFit.fontSize + 24;
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(hFit.lines[0] || '', width / 2, topSafe);

  const footerH = isPortrait ? 78 : 68;
  const arenaTop = topSafe + headH + 16;
  const arenaBottom = bottomLimit - footerH - 20;
  const arenaH = Math.max(260, arenaBottom - arenaTop);

  const drawGameBox = (box: Box, slotIdx: number, name: string, score: string, tint: string, pVal: number, dir: number) => {
    const labelBarH = isPortrait ? 68 : 74;
    const mediaBox: Box = {
      x: box.x + 10,
      y: box.y + labelBarH + 4,
      w: box.w - 20,
      h: Math.max(80, box.h - labelBarH - 14),
    };
    ctx.save();
    ctx.globalAlpha *= pVal;
    ctx.translate((1 - pVal) * dir * 60, 0);

    drawFrameShell(ctx, box, 22, hexToRgba(palette.card, light ? 0.96 : 0.92), hexToRgba(tint, 0.72), light, 0.45);
    drawFrameBorderGlint(ctx, box.x, box.y, box.w, box.h, 22, tint, globalTime, 0.18, 0.75);

    // Header label bar ABOVE media
    const nFit = fitText(ctx, name, box.w * 0.56, isPortrait ? 26 : 26, 15, 1, 900, FONT_DISPLAY);
    ctx.font = `900 ${nFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(nFit.lines[0] || '', box.x + 22, box.y + labelBarH / 2 + 1, box.w * 0.56);

    const sFit = fitText(ctx, score, box.w * 0.36, isPortrait ? 18 : 19, 12, 1, 800, FONT_MONO);
    ctx.font = `800 ${sFit.fontSize}px ${FONT_MONO}`;
    const sw = Math.min(box.w * 0.42, ctx.measureText(sFit.lines[0] || '').width + 26);
    ctx.fillStyle = tint;
    drawRoundedRect(ctx, box.x + box.w - sw - 16, box.y + (labelBarH - 38) / 2, sw, 38, 10);
    ctx.fill();
    ctx.fillStyle = getContrastText(tint);
    ctx.textAlign = 'center';
    ctx.fillText(sFit.lines[0] || '', box.x + box.w - sw / 2 - 16, box.y + labelBarH / 2 + 1, sw - 14);

    drawRawMediaSlot(sctx, scene, slotIdx, mediaBox, 14);
    ctx.restore();
  };

  const p1 = easeOutExpo(stageP(phase.enterRaw, 0.1, 0.45));
  const p2 = easeOutExpo(stageP(phase.enterRaw, 0.18, 0.45));
  let vsCx = width / 2;
  let vsCy = arenaTop + arenaH / 2;

  if (isPortrait) {
    const gap = 58;
    const ch = (arenaH - gap) / 2;
    drawGameBox({ x: padX, y: arenaTop, w: usableW, h: ch }, 0, g1Name, g1Score, tint1, p1, -1);
    drawGameBox({ x: padX, y: arenaTop + ch + gap, w: usableW, h: ch }, 1, g2Name, g2Score, tint2, p2, 1);
    vsCy = arenaTop + ch + gap / 2;
  } else {
    const gap = 64;
    const cw = (usableW - gap) / 2;
    drawGameBox({ x: padX, y: arenaTop, w: cw, h: arenaH }, 0, g1Name, g1Score, tint1, p1, -1);
    drawGameBox({ x: padX + cw + gap, y: arenaTop, w: cw, h: arenaH }, 1, g2Name, g2Score, tint2, p2, 1);
  }

  // Center VS Diamond badge (strictly between the two frames, never covering media!)
  const vsIn = easeOutBackSoft(stageP(phase.enterRaw, 0.28, 0.44));
  const vsR = isPortrait ? 46 : 52;
  ctx.save();
  ctx.translate(vsCx, vsCy);
  ctx.scale(vsIn * (1 + 0.04 * Math.sin(globalTime * 4)), vsIn * (1 + 0.04 * Math.sin(globalTime * 4)));
  ctx.globalAlpha = clamp(vsIn) * alpha;
  ctx.shadowColor = hexToRgba(palette.accent, 0.52);
  ctx.shadowBlur = 24;
  ctx.fillStyle = palette.accent;
  drawDiamond(ctx, 0, 0, vsR);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = light ? '#FFFFFF' : '#0B0F1A';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.font = `900 ${isPortrait ? 30 : 34}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(vsBadge.slice(0, 4), 0, 1);
  ctx.restore();

  // Winner / note bar at bottom
  const fy = bottomLimit - footerH;
  const fIn = easeOutCubic(stageP(phase.enterRaw, 0.46, 0.42));
  ctx.save();
  ctx.globalAlpha *= fIn;
  ctx.fillStyle = hexToRgba(palette.card, light ? 0.96 : 0.92);
  drawRoundedRect(ctx, padX, fy, usableW, footerH, 16);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
  ctx.lineWidth = 2;
  ctx.stroke();
  const wf = fitText(ctx, winnerLine, usableW - 48, isPortrait ? 25 : 26, 15, 1, 700, FONT_BODY);
  ctx.font = `700 ${wf.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(wf.lines[0] || '', width / 2, fy + footerH / 2 + 1);
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 23. 3'lü Vitrin Galerisi (3 Medya)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProShowcaseTrio(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const heading = getMediaFieldValue(scene, 'title');
  const mainLabel = trUpper(getMediaFieldValue(scene, 'mainLabel'));
  const info1 = getMediaFieldValue(scene, 'info1');
  const info2 = getMediaFieldValue(scene, 'info2');

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.35, height * 0.4, Math.max(width, height) * 0.45, palette.accent, light ? 0.1 : 0.2);

  const padX = isPortrait ? 46 : 80;
  const topSafe = isPortrait ? 100 : 54;
  const bottomLimit = height - safeBottom - 18;
  const usableW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  const hFit = fitText(ctx, heading, usableW - 30, isPortrait ? 48 : 50, 26, 1, 900, FONT_DISPLAY);
  const headH = hFit.fontSize + 20;
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(hFit.lines[0] || '', padX, topSafe);

  const infoH = isPortrait ? 78 : 70;
  const galTop = topSafe + headH + 20;
  const galBottom = bottomLimit - infoH - 22;
  const galH = Math.max(260, galBottom - galTop);
  const gap = isPortrait ? 20 : 24;

  const drawTile = (box: Box, slotIdx: number, tag: string | undefined, pVal: number, isMain: boolean) => {
    ctx.save();
    ctx.globalAlpha *= pVal;
    ctx.translate(0, (1 - pVal) * 28);
    drawFrameShell(
      ctx,
      box,
      20,
      hexToRgba(palette.card, light ? 0.96 : 0.92),
      isMain ? palette.accent : hexToRgba(palette.accent, 0.42),
      light,
      isMain ? 0.5 : 0.38
    );
    if (isMain) drawFrameBorderGlint(ctx, box.x, box.y, box.w, box.h, 20, palette.accent, globalTime, 0.16, 0.72);
    const labelH = tag ? 46 : 0;
    if (tag) {
      ctx.font = `800 ${isPortrait ? 19 : 18}px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`●  ${tag}`, box.x + 20, box.y + labelH / 2 + 2, box.w - 40);
    }
    drawRawMediaSlot(
      sctx,
      scene,
      slotIdx,
      { x: box.x + 10, y: box.y + labelH + 4, w: box.w - 20, h: Math.max(60, box.h - labelH - 14) },
      14
    );
    ctx.restore();
  };

  const p0 = easeOutExpo(stageP(phase.enterRaw, 0.08, 0.46));
  const p1 = easeOutExpo(stageP(phase.enterRaw, 0.2, 0.44));
  const p2 = easeOutExpo(stageP(phase.enterRaw, 0.3, 0.44));

  if (isPortrait) {
    const mainH = galH * 0.58;
    const subH = galH - mainH - gap;
    const subW = (usableW - gap) / 2;
    drawTile({ x: padX, y: galTop, w: usableW, h: mainH }, 0, mainLabel, p0, true);
    drawTile({ x: padX, y: galTop + mainH + gap, w: subW, h: subH }, 1, undefined, p1, false);
    drawTile({ x: padX + subW + gap, y: galTop + mainH + gap, w: subW, h: subH }, 2, undefined, p2, false);
  } else {
    const mainW = usableW * 0.65;
    const sideW = usableW - mainW - gap;
    const sideH = (galH - gap) / 2;
    drawTile({ x: padX, y: galTop, w: mainW, h: galH }, 0, mainLabel, p0, true);
    drawTile({ x: padX + mainW + gap, y: galTop, w: sideW, h: sideH }, 1, undefined, p1, false);
    drawTile({ x: padX + mainW + gap, y: galTop + sideH + gap, w: sideW, h: sideH }, 2, undefined, p2, false);
  }

  // Bottom 2 info boxes
  const iIn = easeOutCubic(stageP(phase.enterRaw, 0.44, 0.42));
  const iy = bottomLimit - infoH;
  const iw = (usableW - gap) / 2;
  [info1, info2].forEach((txt, idx) => {
    const ix = padX + idx * (iw + gap);
    ctx.save();
    ctx.globalAlpha *= iIn;
    ctx.fillStyle = hexToRgba(palette.card, light ? 0.96 : 0.9);
    drawRoundedRect(ctx, ix, iy, iw, infoH, 16);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.48);
    ctx.lineWidth = 2;
    ctx.stroke();

    const itf = fitText(ctx, txt, iw - 36, isPortrait ? 23 : 24, 14, 2, 700, FONT_DISPLAY);
    ctx.font = `700 ${itf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    itf.lines.forEach((ln, li) => {
      ctx.fillText(ln, ix + iw / 2, iy + infoH / 2 + (li - (itf.lines.length - 1) / 2) * itf.fontSize * 1.18);
    });
    ctx.restore();
  });

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 24. 4'lü Turnuva / En İyi Anlar Ekranı (4 Medya — 2×2 Izgara)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProTournamentQuad(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const heading = getMediaFieldValue(scene, 'title');
  const labels = [
    trUpper(getMediaFieldValue(scene, 'box1Label')),
    trUpper(getMediaFieldValue(scene, 'box2Label')),
    trUpper(getMediaFieldValue(scene, 'box3Label')),
    trUpper(getMediaFieldValue(scene, 'box4Label')),
  ];
  const summary = getMediaFieldValue(scene, 'subtitle');

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.5, height * 0.48, Math.max(width, height) * 0.48, palette.accent, light ? 0.08 : 0.16);

  const padX = isPortrait ? 42 : 76;
  const topSafe = isPortrait ? 100 : 50;
  const bottomLimit = height - safeBottom - 18;
  const usableW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  const hFit = fitText(ctx, heading, usableW - 24, isPortrait ? 46 : 48, 26, 1, 900, FONT_DISPLAY);
  const headH = hFit.fontSize + 20;
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(hFit.lines[0] || '', width / 2, topSafe);

  const footerH = isPortrait ? 76 : 66;
  const gridTop = topSafe + headH + 16;
  const gridBottom = bottomLimit - footerH - 18;
  const gridH = Math.max(280, gridBottom - gridTop);
  const gap = isPortrait ? 18 : 22;
  const cellW = (usableW - gap) / 2;
  const cellH = (gridH - gap) / 2;

  // Gentle sequential highlight on outer borders only (0 -> 1 -> 2 -> 3)
  const activeIdx = Math.floor(globalTime * 0.9) % 4;

  for (let i = 0; i < 4; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const box: Box = {
      x: padX + col * (cellW + gap),
      y: gridTop + row * (cellH + gap),
      w: cellW,
      h: cellH,
    };
    const pVal = easeOutBackSoft(stageP(phase.enterRaw, 0.08 + i * 0.09, 0.42));
    const lit = i === activeIdx && phase.phaseName === 'hold';
    const labelBarH = isPortrait ? 40 : 42;

    ctx.save();
    ctx.globalAlpha *= clamp(pVal);
    ctx.translate(0, (1 - clamp(pVal)) * 22);
    drawFrameShell(
      ctx,
      box,
      18,
      hexToRgba(palette.card, light ? 0.96 : 0.92),
      lit ? palette.accent : hexToRgba(palette.text, light ? 0.16 : 0.18),
      light,
      lit ? 0.5 : 0.34
    );

    // Label strip above media box (never overlapping user media!)
    ctx.font = `800 ${isPortrait ? 16 : 18}px ${FONT_MONO}`;
    ctx.fillStyle = lit ? palette.accent : palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(labels[i] || `0${i + 1}`, box.x + 16, box.y + labelBarH / 2 + 1, box.w - 32);

    drawRawMediaSlot(
      sctx,
      scene,
      i,
      { x: box.x + 8, y: box.y + labelBarH + 2, w: box.w - 16, h: Math.max(50, box.h - labelBarH - 10) },
      12
    );
    ctx.restore();
  }

  // Bottom common commentary banner
  const fy = bottomLimit - footerH;
  const fIn = easeOutCubic(stageP(phase.enterRaw, 0.48, 0.42));
  ctx.save();
  ctx.globalAlpha *= fIn;
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, padX, fy, usableW, footerH, 16);
  ctx.fill();
  const sf = fitText(ctx, summary, usableW - 44, isPortrait ? 24 : 25, 14, 1, 800, FONT_DISPLAY);
  ctx.font = `800 ${sf.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sf.lines[0] || '', width / 2, fy + footerH / 2 + 1);
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 25. Canlı Yayın / Twitch Tarzı Çerçeve (2 Medya: Oyun + Kamera)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProLiveStream(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const isEn = sctx.outputLanguage === 'en';
  const liveBadge = trUpper(getMediaFieldValue(scene, 'liveBadge') || (isEn ? 'LIVE' : 'CANLI'));
  const channelName = trUpper(getMediaFieldValue(scene, 'channelName'));
  const heading = getMediaFieldValue(scene, 'title');
  const shortMsg = getMediaFieldValue(scene, 'subtitle');

  const liveRed = '#EF4444';

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.16, height * 0.2, Math.max(width, height) * 0.36, liveRed, light ? 0.08 : 0.16);

  const padX = isPortrait ? 44 : 74;
  const topSafe = isPortrait ? 100 : 48;
  const bottomLimit = height - safeBottom - 18;
  const usableW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Top broadcast header bar: LIVE badge + Stream Title
  const barH = isPortrait ? 68 : 62;
  const barIn = easeOutExpo(stageP(phase.enterRaw, 0, 0.42));
  ctx.save();
  ctx.globalAlpha *= barIn;
  ctx.fillStyle = hexToRgba(palette.card, light ? 0.96 : 0.94);
  drawRoundedRect(ctx, padX, topSafe, usableW, barH, 16);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.42);
  ctx.lineWidth = 2;
  ctx.stroke();

  // Pulsing LIVE badge
  const livePulse = 0.5 + 0.5 * Math.sin(globalTime * 5.2);
  ctx.font = `900 ${isPortrait ? 20 : 20}px ${FONT_MONO}`;
  const lw = Math.min(200, Math.max(122, ctx.measureText(liveBadge).width + 52));
  ctx.fillStyle = liveRed;
  drawRoundedRect(ctx, padX + 10, topSafe + 10, lw, barH - 20, 10);
  ctx.fill();
  ctx.fillStyle = hexToRgba('#FFFFFF', 0.45 + 0.55 * livePulse);
  ctx.beginPath();
  ctx.arc(padX + 28, topSafe + barH / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(liveBadge, padX + 42, topSafe + barH / 2 + 1, lw - 44);

  const tFit = fitText(ctx, heading, usableW - lw - 52, isPortrait ? 28 : 30, 16, 1, 800, FONT_DISPLAY);
  ctx.font = `800 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.fillText(tFit.lines[0] || '', padX + lw + 28, topSafe + barH / 2 + 1, usableW - lw - 48);
  ctx.restore();

  const bodyTop = topSafe + barH + 18;
  const bodyH = Math.max(260, bottomLimit - bodyTop);
  const gap = 22;

  if (isPortrait) {
    // Main Gameplay on top (clean!), bottom row = Cam window left + Channel message card right
    const mainH = bodyH * 0.68;
    const subH = bodyH - mainH - gap;
    const mainBox: Box = { x: padX, y: bodyTop, w: usableW, h: mainH };
    const pMain = easeOutExpo(stageP(phase.enterRaw, 0.1, 0.46));
    ctx.save();
    ctx.globalAlpha *= pMain;
    drawFrameShell(ctx, mainBox, 22, hexToRgba(palette.card, 0.94), hexToRgba(palette.accent, 0.62), light, 0.48);
    drawRawMediaSlot(sctx, scene, 0, { x: mainBox.x + 10, y: mainBox.y + 10, w: mainBox.w - 20, h: mainBox.h - 20 }, 15);
    ctx.restore();

    const camW = Math.min(360, usableW * 0.42);
    const camBox: Box = { x: padX, y: bodyTop + mainH + gap, w: camW, h: subH };
    const msgBox: Box = { x: padX + camW + gap, y: bodyTop + mainH + gap, w: usableW - camW - gap, h: subH };

    const pCam = easeOutBackSoft(stageP(phase.enterRaw, 0.24, 0.44));
    ctx.save();
    ctx.globalAlpha *= clamp(pCam);
    drawFrameShell(ctx, camBox, 20, hexToRgba(palette.card, 0.96), palette.accent, light, 0.48);
    drawFrameBorderGlint(ctx, camBox.x, camBox.y, camBox.w, camBox.h, 20, palette.accent, globalTime, 0.22, 0.75);
    drawRawMediaSlot(sctx, scene, 1, { x: camBox.x + 8, y: camBox.y + 8, w: camBox.w - 16, h: camBox.h - 16 }, 14);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha *= clamp(pCam);
    drawFrameShell(ctx, msgBox, 20, hexToRgba(palette.card, 0.92), hexToRgba(palette.accent, 0.42), light, 0.36);
    const cFit = fitText(ctx, channelName, msgBox.w - 36, 22, 14, 1, 800, FONT_MONO);
    const mFit = fitText(ctx, shortMsg, msgBox.w - 36, 26, 15, 3, 600, FONT_BODY);
    ctx.font = `800 ${cFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(cFit.lines[0] || '', msgBox.x + 20, msgBox.y + 24);
    ctx.font = `600 ${mFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    mFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, msgBox.x + 20, msgBox.y + 62 + li * mFit.fontSize * 1.24);
    });
    ctx.restore();
  } else {
    // 16:9 Broadcast Layout: Wide gameplay left + Sidebar (Cam top + Channel message card bottom) — ZERO overlap over gameplay!
    const sideW = Math.min(430, usableW * 0.28);
    const mainW = usableW - sideW - gap;
    const mainBox: Box = { x: padX, y: bodyTop, w: mainW, h: bodyH };
    const camH = Math.min(340, bodyH * 0.56);
    const camBox: Box = { x: padX + mainW + gap, y: bodyTop, w: sideW, h: camH };
    const msgBox: Box = { x: padX + mainW + gap, y: bodyTop + camH + gap, w: sideW, h: bodyH - camH - gap };

    const pMain = easeOutExpo(stageP(phase.enterRaw, 0.1, 0.46));
    ctx.save();
    ctx.globalAlpha *= pMain;
    drawFrameShell(ctx, mainBox, 22, hexToRgba(palette.card, 0.94), hexToRgba(palette.accent, 0.6), light, 0.5);
    drawRawMediaSlot(sctx, scene, 0, { x: mainBox.x + 10, y: mainBox.y + 10, w: mainBox.w - 20, h: mainBox.h - 20 }, 15);
    ctx.restore();

    const pCam = easeOutBackSoft(stageP(phase.enterRaw, 0.24, 0.44));
    ctx.save();
    ctx.globalAlpha *= clamp(pCam);
    drawFrameShell(ctx, camBox, 20, hexToRgba(palette.card, 0.96), palette.accent, light, 0.48);
    drawFrameBorderGlint(ctx, camBox.x, camBox.y, camBox.w, camBox.h, 20, palette.accent, globalTime, 0.22, 0.78);
    drawRawMediaSlot(sctx, scene, 1, { x: camBox.x + 8, y: camBox.y + 8, w: camBox.w - 16, h: camBox.h - 16 }, 14);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha *= clamp(pCam);
    drawFrameShell(ctx, msgBox, 20, hexToRgba(palette.card, 0.92), hexToRgba(palette.accent, 0.42), light, 0.36);
    const cFit = fitText(ctx, channelName, msgBox.w - 40, 22, 14, 1, 800, FONT_MONO);
    const mFit = fitText(ctx, shortMsg, msgBox.w - 40, 26, 15, 4, 600, FONT_BODY);
    ctx.font = `800 ${cFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(cFit.lines[0] || '', msgBox.x + 22, msgBox.y + 24);
    ctx.font = `600 ${mFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    mFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, msgBox.x + 22, msgBox.y + 64 + li * mFit.fontSize * 1.28);
    });
    ctx.restore();
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 26. Haber Stüdyosu Yayını (1 Medya)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProNewsStudio(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const isEn = sctx.outputLanguage === 'en';
  const cat = trUpper(getMediaFieldValue(scene, 'newsCat') || (isEn ? 'BREAKING NEWS' : 'SON DAKİKA'));
  const timeStr = trUpper(getMediaFieldValue(scene, 'newsTime'));
  const headline = getMediaFieldValue(scene, 'title');
  const sub = getMediaFieldValue(scene, 'subtitle');
  const ticker = trUpper(getMediaFieldValue(scene, 'newsTicker'));
  const newsRed = '#DC2626';

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.2, height * 0.22, Math.max(width, height) * 0.42, newsRed, light ? 0.08 : 0.16);

  const padX = isPortrait ? 44 : 78;
  const topSafe = isPortrait ? 100 : 48;
  const tickerH = isPortrait ? 58 : 54;
  const tickerY = height - safeBottom - tickerH - 12;
  const usableW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Top Header: Left category red badge | Right timestamp chip
  const topH = 54;
  ctx.font = `900 ${isPortrait ? 20 : 20}px ${FONT_MONO}`;
  const cw = Math.min(usableW * 0.56, Math.max(210, ctx.measureText(cat).width + 64));
  ctx.fillStyle = newsRed;
  drawChamfer(ctx, padX, topSafe, cw, topH, 10);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(padX + 24, topSafe + topH / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(cat, padX + 40, topSafe + topH / 2 + 1, cw - 52);

  if (timeStr) {
    const tw = Math.min(usableW * 0.42, Math.max(180, ctx.measureText(timeStr).width + 38));
    const tx = width - padX - tw;
    ctx.fillStyle = light ? '#0F172A' : '#090D16';
    drawRoundedRect(ctx, tx, topSafe + 4, tw, topH - 8, 10);
    ctx.fill();
    ctx.strokeStyle = hexToRgba('#EF4444', 0.65);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.fillText(timeStr, tx + tw / 2, topSafe + topH / 2 + 1, tw - 20);
  }

  // Lower-third double-line headline deck (strictly above ticker & below media!)
  const deckH = isPortrait ? 156 : 126;
  const deckY = tickerY - deckH - 14;
  const mediaTop = topSafe + topH + 16;
  const mediaH = Math.max(220, deckY - mediaTop - 16);
  const mediaFrame: Box = { x: padX, y: mediaTop, w: usableW, h: mediaH };

  const mIn = easeOutExpo(stageP(phase.enterRaw, 0.1, 0.46));
  ctx.save();
  ctx.globalAlpha *= mIn;
  drawFrameShell(ctx, mediaFrame, 18, hexToRgba(palette.card, 0.94), hexToRgba('#EF4444', 0.52), light, 0.5);
  drawRawMediaSlot(sctx, scene, 0, { x: mediaFrame.x + 10, y: mediaFrame.y + 10, w: mediaFrame.w - 20, h: mediaFrame.h - 20 }, 12);
  ctx.restore();

  // Headline deck
  const dIn = easeOutExpo(stageP(phase.enterRaw, 0.24, 0.45));
  ctx.save();
  ctx.globalAlpha *= dIn;
  ctx.translate(0, (1 - dIn) * 28);
  ctx.fillStyle = light ? '#FFFFFF' : '#0B101B';
  drawRoundedRect(ctx, padX, deckY, usableW, deckH, 14);
  ctx.fill();
  ctx.fillStyle = newsRed;
  drawRoundedRect(ctx, padX, deckY, 14, deckH, 6);
  ctx.fill();
  ctx.strokeStyle = hexToRgba('#EF4444', 0.48);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, padX, deckY, usableW, deckH, 14);
  ctx.stroke();

  const hFit = fitText(ctx, headline, usableW - 60, isPortrait ? 34 : 38, 19, 2, 900, FONT_DISPLAY);
  const sFit = fitText(ctx, sub, usableW - 60, isPortrait ? 23 : 24, 14, 1, 600, FONT_BODY);
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = light ? '#0F172A' : '#F8FAFC';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  hFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, padX + 34, deckY + 20 + li * hFit.fontSize * 1.12);
  });
  ctx.font = `600 ${sFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = light ? '#475569' : '#CBD5E1';
  ctx.fillText(sFit.lines[0] || '', padX + 34, deckY + deckH - sFit.fontSize - 20);
  ctx.restore();

  // Smooth scrolling ticker tape cleanly above waveform
  ctx.save();
  ctx.fillStyle = newsRed;
  ctx.fillRect(0, tickerY, width, tickerH);
  const unit = `${ticker || (isEn ? 'LIVE STREAM' : 'CANLI YAYIN')}     ◆     `;
  ctx.font = `800 ${isPortrait ? 24 : 23}px ${FONT_MONO}`;
  const unitW = Math.max(220, ctx.measureText(unit).width);
  const offset = (globalTime * 145) % unitW;
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let dx = -offset;
  while (dx < width + unitW) {
    ctx.fillText(unit, dx, tickerY + tickerH / 2 + 1);
    dx += unitW;
  }
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 27. Mobil İnceleme Masası (3 Medya + Puan Rozeti)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProMobileReview(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const heading = getMediaFieldValue(scene, 'title');
  const cardLabels = [
    trUpper(getMediaFieldValue(scene, 'card1Label')),
    trUpper(getMediaFieldValue(scene, 'card2Label')),
    trUpper(getMediaFieldValue(scene, 'card3Label')),
  ];
  const score = trUpper(getMediaFieldValue(scene, 'scoreBadge') || '9/10');

  drawStudioBackground(sctx, 'radial');
  drawDepthPool(ctx, width * 0.5, height * 0.5, Math.max(width, height) * 0.48, palette.accent, light ? 0.1 : 0.2);

  const padX = isPortrait ? 44 : 84;
  const topSafe = isPortrait ? 104 : 58;
  const bottomLimit = height - safeBottom - 20;
  const usableW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Title + Score Badge row
  const hFit = fitText(ctx, heading, usableW - 190, isPortrait ? 46 : 50, 26, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const headCy = topSafe + 42;
  ctx.fillText(hFit.lines[0] || '', padX, headCy);

  // Floating animated score badge on top right
  const scIn = easeOutBackSoft(stageP(phase.enterRaw, 0.36, 0.44));
  const scPulse = 1 + 0.04 * Math.sin(globalTime * 4);
  ctx.save();
  ctx.translate(width - padX - 80, headCy);
  ctx.scale(scIn * scPulse, scIn * scPulse);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, -80, -38, 160, 76, 18);
  ctx.fill();
  ctx.font = `900 34px ${FONT_MONO}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(score, 0, 2);
  ctx.restore();

  // 3 Angled Desk Cards with crisp short labels beneath
  const cardsTop = topSafe + 108;
  const cardsH = Math.max(300, bottomLimit - cardsTop - 20);
  const gap = isPortrait ? 18 : 34;

  const angles = [-0.028, 0.0, 0.028];
  const cw = isPortrait ? (usableW - gap * 2) / 3 : (usableW - gap * 2) / 3;
  const ch = isPortrait ? Math.min(cardsH * 0.72, cw * 2.05) : Math.min(cardsH - 18, 600);
  const cy = cardsTop + (cardsH - ch) * 0.42;

  for (let i = 0; i < 3; i++) {
    const pVal = easeOutBackSoft(stageP(phase.enterRaw, 0.1 + i * 0.12, 0.46));
    const cardX = padX + i * (cw + gap);
    const bob = Math.sin(globalTime * 1.9 + i * 1.4) * 5;
    const labelH = 54;
    const cardBox: Box = { x: -cw / 2, y: -ch / 2, w: cw, h: ch };

    ctx.save();
    ctx.globalAlpha *= clamp(pVal);
    ctx.translate(cardX + cw / 2, cy + ch / 2 + (1 - clamp(pVal)) * 50 + bob);
    ctx.rotate(angles[i]);

    drawFrameShell(
      ctx,
      cardBox,
      24,
      hexToRgba(palette.card, light ? 0.98 : 0.94),
      i === 1 ? palette.accent : hexToRgba(palette.accent, 0.42),
      light,
      0.48
    );

    drawRawMediaSlot(
      sctx,
      scene,
      i,
      { x: cardBox.x + 10, y: cardBox.y + 10, w: cardBox.w - 20, h: Math.max(80, cardBox.h - labelH - 14) },
      16
    );

    const lf = fitText(ctx, cardLabels[i] || `0${i + 1}`, cw - 24, isPortrait ? 19 : 22, 13, 1, 800, FONT_MONO);
    ctx.font = `800 ${lf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = i === 1 ? palette.accent : palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lf.lines[0] || '', 0, cardBox.y + cardBox.h - labelH / 2 - 1);
    ctx.restore();
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 28. Önce → Süreç → Sonuç Üçlüsü (3 Medya)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProProcessFlow(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const heading = getMediaFieldValue(scene, 'title');
  const steps = [
    { lbl: trUpper(getMediaFieldValue(scene, 'step1Label')), note: getMediaFieldValue(scene, 'step1Note') },
    { lbl: trUpper(getMediaFieldValue(scene, 'step2Label')), note: getMediaFieldValue(scene, 'step2Note') },
    { lbl: trUpper(getMediaFieldValue(scene, 'step3Label')), note: getMediaFieldValue(scene, 'step3Note') },
  ];

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.8, height * 0.5, Math.max(width, height) * 0.42, palette.accent, light ? 0.1 : 0.2);

  const padX = isPortrait ? 48 : 74;
  const topSafe = isPortrait ? 100 : 54;
  const bottomLimit = height - safeBottom - 20;
  const usableW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = alpha;

  const hFit = fitText(ctx, heading, usableW - 24, isPortrait ? 46 : 50, 26, 1, 900, FONT_DISPLAY);
  const headH = hFit.fontSize + 24;
  ctx.font = `900 ${hFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(hFit.lines[0] || '', width / 2, topSafe);

  const areaTop = topSafe + headH + 18;
  const areaH = Math.max(300, bottomLimit - areaTop);
  const gap = isPortrait ? 44 : 52;

  for (let i = 0; i < 3; i++) {
    const isFinal = i === 2;
    const pVal = easeOutExpo(stageP(phase.enterRaw, 0.08 + i * 0.16, 0.45));
    const cw = isPortrait ? usableW : (usableW - gap * 2) / 3;
    const ch = isPortrait ? (areaH - gap * 2) / 3 : areaH;
    const cx = isPortrait ? padX : padX + i * (cw + gap);
    const cy = isPortrait ? areaTop + i * (ch + gap) : areaTop;
    const box: Box = { x: cx, y: cy, w: cw, h: ch };
    const headBarH = isPortrait ? 0 : 88;
    const sideTextW = isPortrait ? 260 : 0;

    ctx.save();
    ctx.globalAlpha *= pVal;
    ctx.translate(0, (1 - pVal) * 26);

    drawFrameShell(
      ctx,
      box,
      20,
      hexToRgba(palette.card, light ? 0.96 : 0.92),
      isFinal ? palette.accent : hexToRgba(palette.accent, 0.4),
      light,
      isFinal ? 0.5 : 0.36
    );
    if (isFinal) drawFrameBorderGlint(ctx, box.x, box.y, box.w, box.h, 20, palette.accent, globalTime, 0.2, 0.78);

    if (isPortrait) {
      // Portrait horizontal step row: Media left, Step Label + Note right!
      const mBox: Box = { x: box.x + 10, y: box.y + 10, w: box.w - sideTextW - 22, h: box.h - 20 };
      drawRawMediaSlot(sctx, scene, i, mBox, 14);
      const tx = mBox.x + mBox.w + 20;
      const tw = sideTextW - 24;
      ctx.font = `900 22px ${FONT_MONO}`;
      ctx.fillStyle = isFinal ? palette.accent : palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(steps[i].lbl, tx, box.y + box.h * 0.36, tw);
      const nf = fitText(ctx, steps[i].note, tw, 24, 15, 2, 600, FONT_BODY);
      ctx.font = `600 ${nf.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(palette.text, 0.85);
      nf.lines.forEach((ln, li) => {
        ctx.fillText(ln, tx, box.y + box.h * 0.62 + li * nf.fontSize * 1.2, tw);
      });
    } else {
      // Landscape vertical column: Media top, Step Label + Note bottom!
      const mBox: Box = { x: box.x + 10, y: box.y + 10, w: box.w - 20, h: Math.max(80, box.h - headBarH - 16) };
      drawRawMediaSlot(sctx, scene, i, mBox, 14);
      const ty = mBox.y + mBox.h + 16;
      ctx.font = `900 22px ${FONT_MONO}`;
      ctx.fillStyle = isFinal ? palette.accent : palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(steps[i].lbl, box.x + box.w / 2, ty, box.w - 30);
      const nf = fitText(ctx, steps[i].note, box.w - 34, 24, 15, 1, 600, FONT_BODY);
      ctx.font = `600 ${nf.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(palette.text, 0.85);
      ctx.fillText(nf.lines[0] || '', box.x + box.w / 2, ty + 32, box.w - 30);
    }
    ctx.restore();

    // Animated directional arrow between step i and step i+1
    if (i < 2) {
      const pulse = Math.sin(globalTime * 4.5 - i * 1.2) * 5;
      ctx.save();
      ctx.globalAlpha = easeInOutCubic(stageP(phase.enterRaw, 0.28 + i * 0.16, 0.36)) * alpha;
      ctx.fillStyle = palette.accent;
      if (isPortrait) {
        const ax = width / 2;
        const ay = cy + ch + gap / 2 + pulse;
        ctx.beginPath();
        ctx.moveTo(ax, ay + 14);
        ctx.lineTo(ax - 15, ay - 6);
        ctx.lineTo(ax + 15, ay - 6);
        ctx.closePath();
        ctx.fill();
      } else {
        const ax = cx + cw + gap / 2 + pulse;
        const ay = cy + ch / 2;
        ctx.beginPath();
        ctx.moveTo(ax + 14, ay);
        ctx.lineTo(ax - 8, ay - 16);
        ctx.lineTo(ax - 8, ay + 16);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 29. Eğitim / Adım Kartı + Ekran (1 Medya)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProTutorialStep(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const isEn = sctx.outputLanguage === 'en';
  const badge = trUpper(getMediaFieldValue(scene, 'stepBadge') || (isEn ? 'STEP 01' : 'ADIM 01'));
  const titleText = getMediaFieldValue(scene, 'title');
  const desc = getMediaFieldValue(scene, 'subtitle');
  const b1 = getMediaFieldValue(scene, 'bullet1');
  const b2 = getMediaFieldValue(scene, 'bullet2');
  const tip = trUpper(getMediaFieldValue(scene, 'tipLine'));

  drawStudioBackground(sctx, 'grid');
  drawDepthPool(ctx, width * 0.72, height * 0.45, Math.max(width, height) * 0.44, palette.accent, light ? 0.1 : 0.18);

  const padX = isPortrait ? 48 : 80;
  const topSafe = isPortrait ? 104 : 58;
  const bottomLimit = height - safeBottom - 20;
  const usableW = width - padX * 2;
  const usableH = bottomLimit - topSafe;
  const gap = isPortrait ? 24 : 36;

  ctx.save();
  ctx.globalAlpha = alpha;

  let mediaBox: Box;
  let infoBox: Box;

  if (isPortrait) {
    const mH = usableH * 0.48;
    mediaBox = { x: padX, y: topSafe, w: usableW, h: mH };
    infoBox = { x: padX, y: topSafe + mH + gap, w: usableW, h: usableH - mH - gap };
  } else {
    const iW = Math.min(560, usableW * 0.36);
    mediaBox = { x: padX, y: topSafe, w: usableW - iW - gap, h: usableH };
    infoBox = { x: padX + usableW - iW, y: topSafe, w: iW, h: usableH };
  }

  const mIn = easeOutExpo(stageP(phase.enterRaw, 0.08, 0.46));
  ctx.save();
  ctx.globalAlpha *= mIn;
  drawFrameShell(ctx, mediaBox, 22, hexToRgba(palette.card, 0.94), hexToRgba(palette.accent, 0.55), light, 0.48);
  drawRawMediaSlot(sctx, scene, 0, { x: mediaBox.x + 12, y: mediaBox.y + 12, w: mediaBox.w - 24, h: mediaBox.h - 24 }, 14);
  ctx.restore();

  // Tutorial Step Card
  const cIn = easeOutExpo(stageP(phase.enterRaw, 0.18, 0.46));
  ctx.save();
  ctx.globalAlpha *= cIn;
  ctx.translate((1 - cIn) * 32, 0);
  drawFrameShell(ctx, infoBox, 24, hexToRgba(palette.card, light ? 0.96 : 0.92), hexToRgba(palette.accent, 0.45), light, 0.4);
  drawFrameBorderGlint(ctx, infoBox.x, infoBox.y, infoBox.w, infoBox.h, 24, palette.accent, globalTime, 0.16, 0.65);

  const ix = infoBox.x + 34;
  const iw = infoBox.w - 68;
  let cy = infoBox.y + 34;

  // Step Badge
  ctx.font = `900 ${isPortrait ? 20 : 20}px ${FONT_MONO}`;
  const bw = Math.min(iw, Math.max(150, ctx.measureText(badge).width + 44));
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, ix, cy, bw, 44, 10);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge, ix + bw / 2, cy + 23);
  cy += 68;

  // Step Title
  const tFit = fitText(ctx, titleText, iw, isPortrait ? 40 : 44, 24, 2, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  tFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, ix, cy + li * tFit.fontSize * 1.14);
  });
  cy += tFit.lines.length * tFit.fontSize * 1.14 + 16;

  // Short Description
  const dFit = fitText(ctx, desc, iw, isPortrait ? 24 : 25, 16, 3, 500, FONT_BODY);
  ctx.font = `500 ${dFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, 0.8);
  dFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, ix, cy + li * dFit.fontSize * 1.28);
  });
  cy += dFit.lines.length * dFit.fontSize * 1.28 + 26;

  // 2 Crisp Check Bullets
  [b1, b2].forEach((bTxt, bi) => {
    if (!bTxt.trim()) return;
    const bh = 62;
    ctx.fillStyle = hexToRgba(palette.text, light ? 0.05 : 0.07);
    drawRoundedRect(ctx, ix, cy, iw, bh, 12);
    ctx.fill();
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(ix + 24, cy + bh / 2, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = getContrastText(palette.accent);
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(ix + 19, cy + bh / 2 + 1);
    ctx.lineTo(ix + 23, cy + bh / 2 + 5);
    ctx.lineTo(ix + 29, cy + bh / 2 - 4);
    ctx.stroke();

    const bf = fitText(ctx, bTxt, iw - 62, isPortrait ? 22 : 22, 14, 2, 700, FONT_BODY);
    ctx.font = `700 ${bf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    ctx.textBaseline = 'middle';
    bf.lines.forEach((ln, li) => {
      ctx.fillText(ln, ix + 48, cy + bh / 2 + (li - (bf.lines.length - 1) / 2) * bf.fontSize * 1.15);
    });
    cy += bh + 14;
  });

  // Bottom tip line
  if (tip) {
    const tipFit = fitText(ctx, tip, iw, isPortrait ? 18 : 18, 12, 2, 700, FONT_MONO);
    ctx.font = `700 ${tipFit.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    tipFit.lines.forEach((ln, li) => {
      ctx.fillText(ln, ix, infoBox.y + infoBox.h - 24 - (tipFit.lines.length - 1 - li) * (tipFit.fontSize + 4));
    });
  }

  ctx.restore();
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 30. Sosyal Medya Gönderi Kartı (1 Medya)
// ─────────────────────────────────────────────────────────────────────────────

function mediaProSocialPost(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const alpha = 1 - exit;

  const profileName = getMediaFieldValue(scene, 'profileName');
  const handle = getMediaFieldValue(scene, 'profileHandle');
  const postText = getMediaFieldValue(scene, 'title');
  const postDate = getMediaFieldValue(scene, 'postDate');
  const m1 = getMediaFieldValue(scene, 'metric1');
  const m2 = getMediaFieldValue(scene, 'metric2');

  drawStudioBackground(sctx, 'radial');
  drawDepthPool(ctx, width * 0.5, height * 0.45, Math.max(width, height) * 0.45, palette.accent, light ? 0.1 : 0.2);

  const padX = isPortrait ? 52 : 160;
  const topSafe = isPortrait ? 108 : 58;
  const usableH = height - safeBottom - topSafe - 20;
  const cardW = Math.min(width - padX * 2, isPortrait ? 976 : 1180);
  const cardH = Math.min(usableH, isPortrait ? 1280 : 790);
  const cx = (width - cardW) / 2;
  const cy = topSafe + (usableH - cardH) * 0.45;

  const pIn = easeOutBackSoft(stageP(phase.enterRaw, 0, 0.46));
  const floatY = Math.sin(globalTime * 1.6) * 5;
  ctx.save();
  ctx.globalAlpha = clamp(pIn) * alpha;
  ctx.translate(0, (1 - clamp(pIn)) * 40 + floatY - exit * 24);

  const cardBox: Box = { x: cx, y: cy, w: cardW, h: cardH };
  drawFrameShell(
    ctx,
    cardBox,
    30,
    hexToRgba(palette.card, light ? 0.98 : 0.95),
    hexToRgba(palette.accent, 0.45),
    light,
    0.52
  );

  const innerX = cx + 38;
  const innerW = cardW - 76;
  let ry = cy + 34;

  // Profile Header: Initial Avatar + Name + @handle + Verified dot + Date
  const avSize = 62;
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(innerX + avSize / 2, ry + avSize / 2, avSize / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `900 28px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const initial = (profileName.trim()[0] || 'W').toLocaleUpperCase('tr-TR');
  ctx.fillText(initial, innerX + avSize / 2, ry + avSize / 2 + 1);

  ctx.font = `800 28px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(profileName, innerX + avSize + 18, ry + 4, innerW - avSize - 190);
  ctx.font = `600 20px ${FONT_MONO}`;
  ctx.fillStyle = hexToRgba(palette.text, 0.65);
  ctx.fillText(handle, innerX + avSize + 18, ry + 36, innerW - avSize - 190);

  ctx.font = `600 18px ${FONT_MONO}`;
  ctx.fillStyle = hexToRgba(palette.text, 0.58);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(postDate, cx + cardW - 38, ry + avSize / 2);

  ry += avSize + 24;

  // Post Text
  const ptFit = fitText(ctx, postText, innerW, isPortrait ? 32 : 29, 18, 3, 600, FONT_BODY);
  ctx.font = `600 ${ptFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ptFit.lines.forEach((ln, li) => {
    ctx.fillText(ln, innerX, ry + li * ptFit.fontSize * 1.28);
  });
  ry += ptFit.lines.length * ptFit.fontSize * 1.28 + 20;

  // Bottom editable metrics row height
  const metricsH = 74;
  const mediaH = Math.max(180, cy + cardH - metricsH - 26 - ry);
  const mediaBox: Box = { x: innerX, y: ry, w: innerW, h: mediaH };
  drawRawMediaSlot(sctx, scene, 0, mediaBox, 18);

  // Metrics Bar
  const my = cy + cardH - metricsH - 12;
  ctx.strokeStyle = hexToRgba(palette.text, light ? 0.1 : 0.12);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(innerX, my - 6);
  ctx.lineTo(innerX + innerW, my - 6);
  ctx.stroke();

  const bw = (innerW - 20) / 2;
  [m1, m2].forEach((txt, idx) => {
    const bx = innerX + idx * (bw + 20);
    const pulse = idx === 0 ? 1 + 0.03 * Math.sin(globalTime * 4) : 1;
    ctx.save();
    ctx.translate(bx + bw / 2, my + metricsH / 2);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = hexToRgba(palette.accent, idx === 0 ? (light ? 0.14 : 0.2) : (light ? 0.08 : 0.12));
    drawRoundedRect(ctx, -bw / 2, -24, bw, 48, 12);
    ctx.fill();
    ctx.font = `800 22px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, 0, 1, bw - 20);
    ctx.restore();
  });

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher for Media Templates 21–30
// ─────────────────────────────────────────────────────────────────────────────

export function renderMediaProTemplate(
  id: number,
  scene: MediaScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 21:
      mediaProDossierEvidence(scene, sctx);
      break;
    case 22:
      mediaProLiveVersus(scene, sctx);
      break;
    case 23:
      mediaProShowcaseTrio(scene, sctx);
      break;
    case 24:
      mediaProTournamentQuad(scene, sctx);
      break;
    case 25:
      mediaProLiveStream(scene, sctx);
      break;
    case 26:
      mediaProNewsStudio(scene, sctx);
      break;
    case 27:
      mediaProMobileReview(scene, sctx);
      break;
    case 28:
      mediaProProcessFlow(scene, sctx);
      break;
    case 29:
      mediaProTutorialStep(scene, sctx);
      break;
    case 30:
    default:
      mediaProSocialPost(scene, sctx);
      break;
  }
}
