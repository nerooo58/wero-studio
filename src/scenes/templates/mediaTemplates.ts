import { MediaScene } from '../../types';
import {
  drawContrastScrimIfNeeded,
  drawRoundedRect,
  drawUnmodifiedMedia,
  getContrastText,
  getLuminance,
  hexToRgba,
  isDrawableSource,
  wrapTextLines,
} from '../../engine/canvasHelpers';
export { isDrawableSource };
import {
  clamp,
  easeInOutCubic,
  easeOutBackSoft,
  easeOutCubic,
  easeOutExpo,
  easeOutQuint,
  progress,
  stageTimeProgress as stageP,
} from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import {
  getMediaSlotShortTag,
  getResolvedMediaSlots,
} from '../mediaSlots';
import { renderMediaProTemplate } from './mediaProTemplates';
import { renderMediaStudioTemplate } from './mediaStudioTemplates';

/* ============================================================================
 *  MOTION GRAPHICS HELPERS (frames, badges & backgrounds ONLY — never on media!)
 * ========================================================================== */

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function isLightPalette(bgHex: string): boolean {
  return getLuminance(bgHex) > 0.56;
}

function fitTextLayout(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  baseSize: number,
  minSize: number,
  weight: number,
  family: string,
  maxLines: number
): { fontSize: number; lines: string[]; lineHeight: number } {
  const safeText = (text || '').trim();
  const safeW = Math.max(80, maxWidth);
  let size = baseSize;
  let lines: string[] = [];

  while (size >= minSize) {
    ctx.font = `${weight} ${size}px ${family}`;
    lines = wrapTextLines(ctx, safeText, safeW, maxLines);
    const fitsWidth = lines.every((l) => ctx.measureText(l).width <= safeW * 1.02);
    const wordsTotal = safeText.split(/\s+/).filter(Boolean).length;
    const wordsShown = lines.join(' ').split(/\s+/).filter(Boolean).length;
    if (fitsWidth && wordsShown >= wordsTotal) {
      return { fontSize: size, lines, lineHeight: size * 1.1 };
    }
    size -= 3;
  }

  ctx.font = `${weight} ${minSize}px ${family}`;
  lines = wrapTextLines(ctx, safeText, safeW, maxLines);
  return { fontSize: minSize, lines, lineHeight: minSize * 1.12 };
}

function drawChamferRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number
): void {
  const c = Math.max(0, Math.min(cut, w * 0.35, h * 0.35));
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

function drawPrecisionTicks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
  lineWidth = 2.5
): void {
  const l = Math.min(len, w * 0.25, h * 0.25);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'square';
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

function drawDepthPool(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number
): void {
  if (alpha <= 0.002 || radius <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, hexToRgba(color, alpha));
  g.addColorStop(0.55, hexToRgba(color, alpha * 0.3));
  g.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/** Subtle traveling hairline glint strictly along a rounded outer frame border */
function drawBorderGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  time: number,
  speed = 0.18,
  alpha = 0.7
): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const perim = 2 * (w + h) - 8 * rr + 2 * Math.PI * rr;
  if (perim <= 20) return;
  const segLen = Math.min(perim * 0.16, 180);
  const offset = -((time * speed * perim) % perim);
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.setLineDash([segLen, perim]);
  ctx.lineDashOffset = offset;
  drawRoundedRect(ctx, x, y, w, h, rr);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/** Delicate floating dust specks strictly in background layer behind frames */
function drawBgDust(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  accent: string,
  text: string,
  count: number,
  time: number,
  alphaScale: number
): void {
  if (alphaScale <= 0.01) return;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const seed = i * 1.618;
    const x = ((i * 251 + 60) % width) + Math.sin(time * 0.45 + seed) * 24;
    const y = ((i * 179 + 80) % height) + Math.cos(time * 0.38 + seed * 1.2) * 20;
    const r = 1.6 + (i % 3) * 1.1;
    const tw = 0.55 + 0.45 * Math.sin(time * 1.8 + seed * 2);
    ctx.fillStyle = hexToRgba(i % 3 === 0 ? accent : text, (0.1 + (i % 3) * 0.05) * tw * alphaScale);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawVignetteBg(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  isLight: boolean,
  strength = 0.28
): void {
  const outer = Math.hypot(width, height) * 0.58;
  const g = ctx.createRadialGradient(width / 2, height / 2, outer * 0.36, width / 2, height / 2, outer);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, isLight ? `rgba(15,23,42,${strength * 0.25})` : `rgba(2,6,14,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
}

function drawMaskedLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  lineHeight: number,
  enterP: number,
  exitP: number,
  align: CanvasTextAlign = 'left'
): void {
  const inE = easeOutQuint(enterP);
  const outE = easeInOutCubic(exitP);
  const vis = clamp(inE * 1.25) * (1 - outE * 0.8);
  if (vis <= 0.01) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 1600, y - lineHeight * 0.14, 3200, lineHeight * 1.3);
  ctx.clip();
  ctx.globalAlpha *= vis;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  ctx.fillText(text, x, y + (1 - inE) * lineHeight * 0.9 - outE * lineHeight * 0.55);
  ctx.restore();
}

/**
 * Clean, refined empty placeholder frame for any unassigned media slot.
 */
function drawEmptyMediaSlot(
  sctx: SceneRenderContext,
  box: Box,
  radius: number,
  slotLabel: string,
  pulse = 0.5
): void {
  const { ctx, palette, isPortrait } = sctx;
  if (box.w < 24 || box.h < 24) return;
  const isLight = isLightPalette(palette.background);

  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.filter = 'none';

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

  ctx.fillStyle = isLight ? hexToRgba(palette.card, 0.96) : hexToRgba(palette.card, 0.94);
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();

  // Subtle recessed inner grid tint
  ctx.save();
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.clip();
  ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.045 : 0.04);
  ctx.lineWidth = 1;
  const gStep = Math.max(36, Math.min(72, box.w / 8));
  for (let gx = box.x; gx < box.x + box.w; gx += gStep) {
    ctx.beginPath();
    ctx.moveTo(gx, box.y);
    ctx.lineTo(gx, box.y + box.h);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = hexToRgba(palette.accent, 0.42 + pulse * 0.16);
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 10]);
  drawRoundedRect(ctx, box.x + 2, box.y + 2, box.w - 4, box.h - 4, Math.max(4, radius - 2));
  ctx.stroke();
  ctx.setLineDash([]);

  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const minDim = Math.min(box.w, box.h);
  const iconScale = clamp(minDim / 340, 0.48, 1.05);

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = Math.max(2, 2.8 * iconScale);
  const iw = 72 * iconScale;
  const ih = 52 * iconScale;
  const iconY = box.h > 170 ? cy - ih - 14 * iconScale : cy - ih / 2;
  drawRoundedRect(ctx, cx - iw / 2, iconY, iw, ih, 9 * iconScale);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx - iw * 0.22, iconY + ih * 0.34, 5.5 * iconScale, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - iw * 0.38, iconY + ih * 0.82);
  ctx.lineTo(cx - iw * 0.08, iconY + ih * 0.48);
  ctx.lineTo(cx + iw * 0.12, iconY + ih * 0.68);
  ctx.lineTo(cx + iw * 0.28, iconY + ih * 0.44);
  ctx.lineTo(cx + iw * 0.42, iconY + ih * 0.82);
  ctx.stroke();

  if (box.h > 160 && box.w > 160) {
    const titleSize = Math.max(15, Math.round((isPortrait ? 25 : 23) * clamp(iconScale, 0.72, 1)));
    ctx.font = `700 ${titleSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(slotLabel, cx, cy + 4 * iconScale, box.w - 28);

    if (box.h > 220) {
      const subSize = Math.max(12, Math.round((isPortrait ? 18 : 16) * clamp(iconScale, 0.74, 1)));
      ctx.font = `500 ${subSize}px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText('Panelden görsel / video ekleyin', cx, cy + titleSize + 14 * iconScale, box.w - 28);
    }
  }
  ctx.restore();
}

/**
 * Draws the user's uploaded media for `slotIndex` with STRICTLY ZERO filter,
 * tint, blur, shadow leak, or overlay over the media pixels.
 */
function drawRawSlot(
  sctx: SceneRenderContext,
  scene: MediaScene,
  slotIndex: number,
  box: Box,
  radius = 0,
  forceFit?: 'contain' | 'cover',
  customLabel?: string
): void {
  const { ctx, mediaMap, palette, phase } = sctx;
  if (box.w < 4 || box.h < 4) return;
  const slots = getResolvedMediaSlots(scene);
  const slot = slots[slotIndex];
  const asset = slot?.mediaId ? mediaMap.get(slot.mediaId) : undefined;

  if (!asset || asset.width <= 0 || asset.height <= 0) {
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
    const label = customLabel ?? `Medya ${slotIndex + 1} · ${getMediaSlotShortTag(scene.templateId, slotIndex)}`;
    drawEmptyMediaSlot(sctx, box, radius, customLabel ? label : slotIndex === 0 && slots.length === 1 ? 'Medya Seçilmedi' : label, phase.pulse);
    return;
  }

  const resolvedFit = forceFit ?? scene.fit;
  const resolvedFocalX = slot?.focusX ?? scene.focusX ?? asset.focalX ?? 0.5;
  const resolvedFocalY = slot?.focusY ?? scene.focusY ?? asset.focalY ?? 0.5;

  if (sctx.suppressVideoSlotDraw && asset.kind === 'video' && slot?.mediaId) {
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

  if (!isDrawableSource(asset.element)) {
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
  if (radius > 0) {
    drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.clip();
  }
  // Clean solid dark/card matte behind 'contain' letterboxing only
  ctx.fillStyle = '#090C12';
  ctx.fillRect(box.x, box.y, box.w, box.h);

  // STRICT RULE: Zero filter, zero tint, zero shadow on raw uploaded pixels!
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.filter = 'none';
  ctx.globalAlpha = 1;
  const useKenBurns = asset.kind === 'image' && Boolean(slot?.kenBurns ?? scene.kenBurns);
  const kbProgress = useKenBurns ? sctx.localTime / Math.max(0.5, sctx.duration) : 0;
  const kbDir = (scene.templateId + slotIndex) % 2 === 0 ? 1 : -1;
  drawUnmodifiedMedia(
    ctx,
    asset.element,
    asset.width,
    asset.height,
    box,
    forceFit ?? scene.fit,
    {
      x: slot?.focusX ?? scene.focusX ?? asset.focalX,
      y: slot?.focusY ?? scene.focusY ?? asset.focalY,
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
  void palette;
  ctx.restore();
}

function getSlotAsset(sctx: SceneRenderContext, scene: MediaScene, slotIndex: number) {
  const slots = getResolvedMediaSlots(scene);
  const mediaId = slots[slotIndex]?.mediaId;
  return mediaId ? sctx.mediaMap.get(mediaId) : undefined;
}

/** Smoothly frames a card container outside the raw pixels with subtle shadow + border */
function drawMediaFrameShell(
  ctx: CanvasRenderingContext2D,
  box: Box,
  radius: number,
  bgColor: string,
  borderColor: string,
  isLight: boolean,
  shadowAlpha = 0.42
): void {
  ctx.save();
  ctx.shadowColor = hexToRgba('#000000', isLight ? shadowAlpha * 0.35 : shadowAlpha);
  ctx.shadowBlur = 38;
  ctx.shadowOffsetY = 16;
  ctx.fillStyle = bgColor;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.stroke();
  ctx.restore();
}

/** Crisp pill header tag placed strictly outside media windows */
function drawCornerBadgeTag(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  bg: string,
  fg: string,
  fontSize = 18
): number {
  ctx.save();
  ctx.font = `800 ${fontSize}px ${FONT_MONO}`;
  const w = Math.max(88, ctx.measureText(label).width + 32);
  const h = fontSize + 18;
  ctx.fillStyle = bg;
  drawRoundedRect(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.restore();
  return w;
}

export function renderMediaTemplate(scene: MediaScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(40, scene.templateId || 1));
  if (id >= 31) {
    renderMediaStudioTemplate(id, scene, sctx);
    return;
  }
  if (id >= 21) {
    renderMediaProTemplate(id, scene, sctx);
    return;
  }
  switch (id) {
    case 1:
      mediaFullscreen(scene, sctx);
      break;
    case 2:
      mediaRoundedCard(scene, sctx);
      break;
    case 3:
      mediaHorizontalSplit(scene, sctx);
      break;
    case 4:
      mediaPhoneMockup(scene, sctx);
      break;
    case 5:
      mediaMonitorMockup(scene, sctx);
      break;
    case 6:
      mediaPolaroid(scene, sctx);
      break;
    case 7:
      mediaDiagonalWindow(scene, sctx);
      break;
    case 8:
      mediaNewsBands(scene, sctx);
      break;
    case 9:
      mediaDualSideBySide(scene, sctx);
      break;
    case 10:
      mediaMinimalLowerThird(scene, sctx);
      break;
    case 11:
      mediaRecGameHud(scene, sctx);
      break;
    case 12:
      mediaShortsHookTop(scene, sctx);
      break;
    case 13:
      mediaReviewScoreCard(scene, sctx);
      break;
    case 14:
      mediaThreeStepShowcase(scene, sctx);
      break;
    case 15:
      mediaBeforeAfterSplit(scene, sctx);
      break;
    case 16:
      mediaCommentReactionDual(scene, sctx);
      break;
    case 17:
      mediaSpeakerTripleShowcase(scene, sctx);
      break;
    case 18:
      mediaCinemaFourStrip(scene, sctx);
      break;
    case 19:
      mediaCautionTipFrame(scene, sctx);
      break;
    case 20:
      mediaQuadMomentsGrid(scene, sctx);
      break;
  }
}

/* ============================================================================
 *  1. TAM EKRAN (1 Medya) — Pure Fullscreen Cinema Matte Bands
 * ========================================================================== */
function mediaFullscreen(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  const hasTitle = scene.showCaption && Boolean(scene.title.trim());
  const hasSub = scene.showCaption && Boolean(scene.subtitle.trim());
  const topBand = hasTitle ? (isPortrait ? 180 : 112) : 0;
  const wavePad = sctx.showWaveform ? (isPortrait ? 245 : 104) : isPortrait && hasSub ? 190 : 0;
  const bottomBand = hasSub ? (isPortrait ? 142 : 92) + wavePad : wavePad;
  const exit = phase.exitEased;

  drawRawSlot(sctx, scene, 0, {
    x: 0,
    y: topBand,
    w: width,
    h: Math.max(120, height - topBand - bottomBand),
  });

  const bandIn = easeOutExpo(stageP(localTime, duration, 0, 0.55));
  if (hasTitle) {
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, width, topBand);
    const barW = width * bandIn * (1 - exit * 0.5);
    ctx.fillStyle = hexToRgba(palette.text, isLight ? 0.1 : 0.1);
    ctx.fillRect(0, topBand - 2, width, 2);
    ctx.fillStyle = palette.accent;
    ctx.fillRect((width - barW) / 2, topBand - 3, barW, 3);

    const safeTopW = width - (isPortrait ? 180 : 120);
    const layout = fitTextLayout(ctx, scene.title, safeTopW, isPortrait ? 44 : 38, 26, 800, FONT_DISPLAY, 1);
    ctx.save();
    ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    const titleY = isPortrait ? Math.max(106, topBand * 0.54 - layout.fontSize * 0.5) : topBand / 2 - layout.fontSize * 0.55;
    drawMaskedLine(ctx, layout.lines[0] || scene.title, width / 2, titleY, layout.lineHeight, stageP(localTime, duration, 0.08, 0.48), exit, 'center');
    ctx.restore();
  }

  if (hasSub) {
    const sy = height - bottomBand;
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, sy, width, bottomBand);
    ctx.fillStyle = hexToRgba(palette.text, 0.1);
    ctx.fillRect(0, sy, width, 2);

    const subAreaH = bottomBand - wavePad;
    const safeSubW = width - (isPortrait ? 220 : 140);
    const layout = fitTextLayout(ctx, scene.subtitle, safeSubW, isPortrait ? 30 : 26, 19, 500, FONT_BODY, 2);
    const totalH = layout.lines.length * layout.lineHeight;
    ctx.save();
    ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.16, 0.5)) * (1 - exit * 0.8);
    ctx.font = `500 ${layout.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    layout.lines.forEach((l, i) => ctx.fillText(l, width / 2, sy + (subAreaH - totalH) / 2 + i * layout.lineHeight));
    ctx.restore();
  }
}

/* ============================================================================
 *  2. YUVARLAK KART (1 Medya) — Floating Studio Card & Orbiting Rim Glint
 * ========================================================================== */
function mediaRoundedCard(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignetteBg(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const ep = easeOutExpo(stageP(localTime, duration, 0, 0.6));
  drawBgDust(ctx, width, height, palette.accent, palette.text, 14, localTime, 1 - exit * 0.5);

  const padX = isPortrait ? 64 : 116;
  const topPad = isPortrait ? 104 : 62;
  const hasTitle = scene.showCaption && Boolean(scene.title.trim());
  const hasSub = scene.showCaption && Boolean(scene.subtitle.trim());
  let frameTop = topPad;

  if (hasTitle) {
    const tLayout = fitTextLayout(ctx, scene.title, width - padX * 2, isPortrait ? 52 : 44, 30, 800, FONT_DISPLAY, 2);
    ctx.save();
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    tLayout.lines.forEach((line, i) => {
      drawMaskedLine(ctx, line, width / 2, topPad + i * tLayout.lineHeight, tLayout.lineHeight, stageP(localTime, duration, 0.06 + i * 0.07, 0.48), exit, 'center');
    });
    ctx.restore();
    frameTop = topPad + tLayout.lines.length * tLayout.lineHeight + 28;
  }

  const maxW = width - padX * 2;
  const maxH = Math.max(220, height - frameTop - safeBottom - (hasSub ? 96 : 16));
  const asset = getSlotAsset(sctx, scene, 0);
  let box: Box = { x: padX, y: frameTop, w: maxW, h: maxH };
  if (asset && asset.width > 0 && asset.height > 0 && scene.fit === 'contain') {
    const sr = asset.width / asset.height;
    const br = maxW / maxH;
    const w = sr > br ? maxW : maxH * sr;
    const h = sr > br ? maxW / sr : maxH;
    box = { x: (width - w) / 2, y: frameTop + (maxH - h) / 2, w, h };
  }

  drawDepthPool(ctx, box.x + box.w / 2, box.y + box.h / 2, Math.max(box.w, box.h) * 0.65, palette.accent, isLight ? 0.08 : 0.14);

  const scale = (0.94 + 0.06 * ep) * (1 - exit * 0.04);
  ctx.save();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2 + (1 - ep) * 24);
  ctx.scale(scale, scale);
  ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));

  drawMediaFrameShell(ctx, box, 26, palette.card, hexToRgba(palette.accent, 0.34), isLight, 0.48);
  drawRawSlot(sctx, scene, 0, box, 24);
  drawBorderGlint(ctx, box.x, box.y, box.w, box.h, 26, palette.accent, localTime, 0.16, 0.72 * ep);
  drawPrecisionTicks(ctx, box.x - 14, box.y - 14, box.w + 28, box.h + 28, 22, hexToRgba(palette.accent, 0.55 * ep * (1 - exit * 0.8)), 2.5);
  ctx.restore();

  if (hasSub) {
    const sLayout = fitTextLayout(ctx, scene.subtitle, maxW, isPortrait ? 30 : 26, 19, 500, FONT_BODY, 2);
    ctx.save();
    ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.22, 0.5)) * (1 - exit * 0.8);
    ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    sLayout.lines.forEach((l, i) => ctx.fillText(l, width / 2, box.y + box.h + 28 + i * sLayout.lineHeight));
    ctx.restore();
  }
}

/* ============================================================================
 *  3. YATAY BÖLÜNMÜŞ (1 Medya) — Editorial Split Pane & Pure Media
 * ========================================================================== */
function mediaHorizontalSplit(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  drawStudioBackground(sctx, 'grid');
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.62));
  const wavePad = sctx.showWaveform ? (isPortrait ? 132 : 104) : 0;

  if (!isPortrait) {
    const splitX = width * 0.41;
    // Right pure media first
    drawRawSlot(sctx, scene, 0, {
      x: splitX,
      y: 0,
      w: width - splitX,
      h: height - wavePad,
    });

    // Left editorial text panel sliding cleanly into place
    const panelOff = (1 - p) * -120 - exit * 60;
    ctx.save();
    ctx.fillStyle = palette.card;
    ctx.fillRect(panelOff, 0, splitX, height);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(splitX - 6 + panelOff, 0, 6, height);

    if (scene.showCaption) {
      const pad = 80;
      const maxTW = splitX - pad * 2;
      const topY = height * 0.28;
      ctx.fillStyle = palette.accent;
      drawRoundedRect(ctx, pad + panelOff, topY, 80 * p, 6, 3);
      ctx.fill();

      const tLayout = fitTextLayout(ctx, scene.title, maxTW, 58, 34, 800, FONT_DISPLAY, 3);
      ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      tLayout.lines.forEach((line, i) => {
        drawMaskedLine(ctx, line, pad + panelOff, topY + 34 + i * tLayout.lineHeight, tLayout.lineHeight, stageP(localTime, duration, 0.12 + i * 0.08, 0.5), exit, 'left');
      });

      if (scene.subtitle.trim()) {
        const sLayout = fitTextLayout(ctx, scene.subtitle, maxTW, 27, 20, 500, FONT_BODY, 4);
        ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.3, 0.5)) * (1 - exit * 0.8);
        ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        sLayout.lines.forEach((sl, i) => ctx.fillText(sl, pad + panelOff, topY + 34 + tLayout.lines.length * tLayout.lineHeight + 24 + i * sLayout.lineHeight));
      }
    }
    ctx.restore();
  } else {
    const mediaH = height * 0.56;
    drawRawSlot(sctx, scene, 0, { x: 0, y: 0, w: width, h: mediaH });

    const panelOffY = (1 - p) * 100 + exit * 40;
    ctx.save();
    ctx.fillStyle = palette.card;
    ctx.fillRect(0, mediaH + panelOffY, width, height - mediaH + 80);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(0, mediaH + panelOffY, width, 6);

    if (scene.showCaption) {
      const pad = 68;
      const maxTW = width - pad * 2;
      const topY = mediaH + 56 + panelOffY;
      const tLayout = fitTextLayout(ctx, scene.title, maxTW, 54, 32, 800, FONT_DISPLAY, 2);
      ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      tLayout.lines.forEach((line, i) => {
        drawMaskedLine(ctx, line, pad, topY + i * tLayout.lineHeight, tLayout.lineHeight, stageP(localTime, duration, 0.14 + i * 0.08, 0.5), exit, 'left');
      });

      if (scene.subtitle.trim()) {
        const sLayout = fitTextLayout(ctx, scene.subtitle, maxTW, 29, 20, 500, FONT_BODY, 3);
        ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.28, 0.5)) * (1 - exit * 0.8);
        ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        sLayout.lines.forEach((sl, i) => ctx.fillText(sl, pad, topY + tLayout.lines.length * tLayout.lineHeight + 20 + i * sLayout.lineHeight));
      }
    }
    ctx.restore();
  }
}

/* ============================================================================
 *  4. TELEFON ÇERÇEVESİ (1 Medya) — Sculpted Smartphone Chassis Mockup
 * ========================================================================== */
function mediaPhoneMockup(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'radial');
  drawVignetteBg(ctx, width, height, isLight, 0.3);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.7));
  const floatY = Math.sin(localTime * 1.45) * 6;

  drawBgDust(ctx, width, height, palette.accent, palette.text, 14, localTime, 1 - exit * 0.5);

  const phoneH = isPortrait ? 1120 : 810;
  const phoneW = Math.round(phoneH * 0.51);
  const bezel = 16;
  const phoneX = isPortrait ? (width - phoneW) / 2 : width * 0.65 - phoneW / 2;
  const phoneY =
    (isPortrait ? 116 : (height - safeBottom - phoneH) / 2) +
    (1 - p) * 52 +
    floatY +
    exit * 24;

  drawDepthPool(ctx, phoneX + phoneW / 2, phoneY + phoneH / 2, phoneH * 0.55, palette.accent, isLight ? 0.1 : 0.18 * p);

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.35) * (1 - exit * 0.8);

  // Side hardware buttons
  ctx.fillStyle = '#1E242E';
  drawRoundedRect(ctx, phoneX - 5, phoneY + phoneH * 0.22, 6, 62, 3);
  ctx.fill();
  drawRoundedRect(ctx, phoneX - 5, phoneY + phoneH * 0.31, 6, 62, 3);
  ctx.fill();
  drawRoundedRect(ctx, phoneX + phoneW - 1, phoneY + phoneH * 0.26, 6, 92, 3);
  ctx.fill();

  // Outer titanium chassis
  drawMediaFrameShell(ctx, { x: phoneX, y: phoneY, w: phoneW, h: phoneH }, 50, '#0B0E14', 'rgba(255,255,255,0.2)', isLight, 0.55);
  drawBorderGlint(ctx, phoneX, phoneY, phoneW, phoneH, 50, palette.accent, localTime, 0.14, 0.6 * p);

  // Screen with strictly pure unmodified media
  const screenBox: Box = {
    x: phoneX + bezel,
    y: phoneY + bezel,
    w: phoneW - bezel * 2,
    h: phoneH - bezel * 2,
  };
  drawRawSlot(sctx, scene, 0, screenBox, 38);

  // Subtle hardware dynamic island pill on top bezel edge
  ctx.fillStyle = '#07090D';
  drawRoundedRect(ctx, phoneX + phoneW / 2 - 48, phoneY + 12, 96, 22, 11);
  ctx.fill();
  ctx.restore();

  if (scene.showCaption) {
    if (!isPortrait) {
      const tx = 124;
      const maxTW = width * 0.39;
      const ty = height * 0.31;
      ctx.fillStyle = palette.accent;
      drawRoundedRect(ctx, tx, ty, 78 * p, 6, 3);
      ctx.fill();

      const tLayout = fitTextLayout(ctx, scene.title, maxTW, 62, 36, 800, FONT_DISPLAY, 3);
      ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      tLayout.lines.forEach((line, i) => {
        drawMaskedLine(ctx, line, tx, ty + 34 + i * tLayout.lineHeight, tLayout.lineHeight, stageP(localTime, duration, 0.16 + i * 0.08, 0.5), exit, 'left');
      });

      if (scene.subtitle.trim()) {
        const sLayout = fitTextLayout(ctx, scene.subtitle, maxTW, 28, 20, 500, FONT_BODY, 3);
        ctx.save();
        ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.32, 0.5)) * (1 - exit * 0.8);
        ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        sLayout.lines.forEach((sl, i) => ctx.fillText(sl, tx, ty + 34 + tLayout.lines.length * tLayout.lineHeight + 22 + i * sLayout.lineHeight));
        ctx.restore();
      }
    } else {
      const ty = phoneY + phoneH + 54;
      const tLayout = fitTextLayout(ctx, scene.title, width - 120, 48, 30, 800, FONT_DISPLAY, 2);
      ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      tLayout.lines.forEach((line, i) => {
        drawMaskedLine(ctx, line, width / 2, ty + i * tLayout.lineHeight, tLayout.lineHeight, stageP(localTime, duration, 0.18 + i * 0.08, 0.48), exit, 'center');
      });

      if (scene.subtitle.trim()) {
        const sLayout = fitTextLayout(ctx, scene.subtitle, width - 120, 28, 19, 500, FONT_BODY, 2);
        ctx.save();
        ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.32, 0.48)) * (1 - exit * 0.8);
        ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        sLayout.lines.forEach((sl, i) => ctx.fillText(sl, width / 2, ty + tLayout.lines.length * tLayout.lineHeight + 16 + i * sLayout.lineHeight));
        ctx.restore();
      }
    }
  }
}

/* ============================================================================
 *  5. MONİTÖR ÇERÇEVESİ (1 Medya) — Sculpted Desktop Studio Monitor
 * ========================================================================== */
function mediaMonitorMockup(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignetteBg(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.68));
  drawBgDust(ctx, width, height, palette.accent, palette.text, 12, localTime, 1 - exit * 0.5);

  const hasTitle = scene.showCaption && Boolean(scene.title.trim());
  const monW = isPortrait ? width - 96 : 1280;
  const monH = isPortrait ? 620 : 710;
  const monX = (width - monW) / 2;
  const monY = (hasTitle ? (isPortrait ? 276 : 104) : isPortrait ? 360 : 84) + (1 - p) * 32;
  const bezel = isPortrait ? 18 : 22;

  if (hasTitle) {
    const tLayout = fitTextLayout(ctx, scene.title, width - 120, isPortrait ? 48 : 42, 28, 800, FONT_DISPLAY, 1);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawMaskedLine(ctx, tLayout.lines[0] || scene.title, width / 2, isPortrait ? 148 : 40, tLayout.lineHeight, stageP(localTime, duration, 0.08, 0.48), exit, 'center');
  }

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.35) * (1 - exit * 0.8);

  // Sculpted stand neck & base
  const standTop = monY + monH;
  ctx.fillStyle = '#1B212C';
  ctx.fillRect(width / 2 - 48, standTop - 2, 96, 62);
  ctx.fillStyle = '#2A3342';
  drawRoundedRect(ctx, width / 2 - 150, standTop + 54, 300, 18, 9);
  ctx.fill();

  drawDepthPool(ctx, width / 2, monY + monH / 2, monW * 0.52, palette.accent, isLight ? 0.08 : 0.14 * p);

  drawMediaFrameShell(ctx, { x: monX, y: monY, w: monW, h: monH }, 24, '#0C1016', 'rgba(255,255,255,0.16)', isLight, 0.5);
  drawBorderGlint(ctx, monX, monY, monW, monH, 24, palette.accent, localTime, 0.15, 0.62 * p);

  // Pure raw screen
  const screenBox: Box = {
    x: monX + bezel,
    y: monY + bezel,
    w: monW - bezel * 2,
    h: monH - bezel * 2 - 16,
  };
  drawRawSlot(sctx, scene, 0, screenBox, 10);

  // Tiny pulsing status LED on bottom bezel
  const ledPulse = 0.5 + 0.5 * Math.sin(localTime * 3.5);
  ctx.fillStyle = hexToRgba(palette.accent, ledPulse);
  ctx.beginPath();
  ctx.arc(width / 2, monY + monH - 16, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (scene.showCaption && scene.subtitle.trim()) {
    const sLayout = fitTextLayout(ctx, scene.subtitle, width - 160, isPortrait ? 30 : 26, 19, 500, FONT_BODY, 2);
    const subY = Math.min(height - safeBottom - 54, standTop + 92);
    ctx.save();
    ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.28, 0.5)) * (1 - exit * 0.8);
    ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    sLayout.lines.forEach((l, i) => ctx.fillText(l, width / 2, subY + i * sLayout.lineHeight));
    ctx.restore();
  }
}

/* ============================================================================
 *  6. POLAROİD MASASI (1 Medya) — Layered Photo Print & Tape Accent
 * ========================================================================== */
function mediaPolaroid(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignetteBg(ctx, width, height, isLight, 0.3);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutBackSoft(stageP(localTime, duration, 0, 0.68));
  drawBgDust(ctx, width, height, palette.accent, palette.text, 12, localTime, 1 - exit * 0.5);

  const cardW = isPortrait ? 820 : 880;
  const cardH = isPortrait ? 1020 : 790;
  const border = 34;
  const bottomMargin = isPortrait ? 210 : 158;
  const cx = width / 2;
  const cy = (height - safeBottom) / 2;

  // Back tilted shadow card for layered desk realism
  ctx.save();
  ctx.translate(cx, cy + (1 - p) * 70);
  ctx.rotate(0.055 * p + Math.sin(localTime * 0.45) * 0.008);
  ctx.globalAlpha = clamp(p * 1.2) * (1 - exit * 0.8);
  ctx.fillStyle = hexToRgba(palette.card, 0.88);
  drawRoundedRect(ctx, -cardW / 2 - 12, -cardH / 2 + 10, cardW, cardH, 10);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.25);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, -cardW / 2 - 12, -cardH / 2 + 10, cardW, cardH, 10);
  ctx.stroke();
  ctx.restore();

  // Main crisp polaroid print
  ctx.save();
  ctx.translate(cx, cy + (1 - p) * 58 + exit * 20);
  ctx.rotate(-0.036 * p + Math.sin(localTime * 0.65) * 0.007);
  ctx.globalAlpha = clamp(p * 1.35) * (1 - exit * 0.8);

  drawMediaFrameShell(ctx, { x: -cardW / 2, y: -cardH / 2, w: cardW, h: cardH }, 10, '#FAFAF7', 'rgba(0,0,0,0.08)', true, 0.5);

  // Subtle decorative masking tape at top center (outside photo pixels!)
  ctx.fillStyle = hexToRgba(palette.accent, 0.65);
  ctx.save();
  ctx.rotate(-0.03);
  drawRoundedRect(ctx, -68, -cardH / 2 - 20, 136, 36, 4);
  ctx.fill();
  ctx.restore();

  drawRawSlot(
    sctx,
    scene,
    0,
    {
      x: -cardW / 2 + border,
      y: -cardH / 2 + border,
      w: cardW - border * 2,
      h: cardH - border - bottomMargin,
    },
    3
  );

  if (scene.showCaption) {
    const textY = cardH / 2 - bottomMargin + 30;
    const tLayout = fitTextLayout(ctx, scene.title || 'Anı', cardW - 96, isPortrait ? 40 : 34, 24, 800, FONT_DISPLAY, 1);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(tLayout.lines[0] || scene.title || 'Anı', 0, textY, cardW - 96);

    if (scene.subtitle.trim()) {
      const sLayout = fitTextLayout(ctx, scene.subtitle, cardW - 104, isPortrait ? 24 : 22, 17, 500, FONT_BODY, 2);
      ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = '#52525B';
      sLayout.lines.forEach((l, i) => ctx.fillText(l, 0, textY + tLayout.fontSize + 14 + i * sLayout.lineHeight));
    }
  }
  ctx.restore();
}

/* ============================================================================
 *  7. ÇAPRAZ PENCERE (1 Medya) — Angled Viewport & Double Accent Blade
 * ========================================================================== */
function mediaDiagonalWindow(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  drawStudioBackground(sctx, 'grid');
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.7));
  const wave = Math.sin(localTime * 1.1) * 14;

  ctx.save();
  ctx.beginPath();
  if (!isPortrait) {
    const cutX = width * (0.43 + (1 - p) * 0.25) + wave * 0.6;
    ctx.moveTo(cutX + 125, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, height);
    ctx.lineTo(cutX - 125, height);
    ctx.closePath();
    ctx.clip();

    drawRawSlot(sctx, scene, 0, { x: cutX - 135, y: 0, w: width - (cutX - 135), h: height }, 0, 'cover');
  } else {
    const cutY = height * (0.4 + (1 - p) * 0.16) + wave * 0.5;
    ctx.moveTo(0, cutY - 70);
    ctx.lineTo(width, cutY + 70);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.clip();

    drawRawSlot(sctx, scene, 0, { x: 0, y: cutY - 80, w: width, h: height - (cutY - 80) }, 0, 'cover');
  }
  ctx.restore();

  // Sharp double-layered angled accent blade along diagonal cut
  ctx.save();
  ctx.lineCap = 'square';
  if (!isPortrait) {
    const cutX = width * (0.43 + (1 - p) * 0.25) + wave * 0.6;
    ctx.strokeStyle = hexToRgba(palette.background, 0.9);
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(cutX + 125, 0);
    ctx.lineTo(cutX - 125, height);
    ctx.stroke();

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(cutX + 125, 0);
    ctx.lineTo(cutX - 125, height);
    ctx.stroke();
  } else {
    const cutY = height * (0.4 + (1 - p) * 0.16) + wave * 0.5;
    ctx.strokeStyle = hexToRgba(palette.background, 0.9);
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(0, cutY - 70);
    ctx.lineTo(width, cutY + 70);
    ctx.stroke();

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(0, cutY - 70);
    ctx.lineTo(width, cutY + 70);
    ctx.stroke();
  }
  ctx.restore();

  if (scene.showCaption) {
    if (!isPortrait) {
      const tx = 104;
      const maxTW = width * 0.31;
      const ty = height * 0.31;
      ctx.fillStyle = palette.accent;
      drawRoundedRect(ctx, tx, ty, 72 * p, 6, 3);
      ctx.fill();

      const tLayout = fitTextLayout(ctx, scene.title, maxTW, 58, 34, 800, FONT_DISPLAY, 3);
      ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      tLayout.lines.forEach((line, i) => {
        drawMaskedLine(ctx, line, tx, ty + 32 + i * tLayout.lineHeight, tLayout.lineHeight, stageP(localTime, duration, 0.16 + i * 0.08, 0.5), exit, 'left');
      });

      if (scene.subtitle.trim()) {
        const sLayout = fitTextLayout(ctx, scene.subtitle, maxTW, 26, 19, 500, FONT_BODY, 3);
        ctx.save();
        ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.3, 0.5)) * (1 - exit * 0.8);
        ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        sLayout.lines.forEach((sl, i) => ctx.fillText(sl, tx, ty + 32 + tLayout.lines.length * tLayout.lineHeight + 20 + i * sLayout.lineHeight));
        ctx.restore();
      }
    } else {
      const tx = 60;
      const maxTW = width - 176;
      const tLayout = fitTextLayout(ctx, scene.title, maxTW, 54, 34, 800, FONT_DISPLAY, 2);
      ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      drawContrastScrimIfNeeded(ctx, tx - 14, 144, maxTW + 24, tLayout.lines.length * tLayout.lineHeight + 16, palette.text, 14);
      tLayout.lines.forEach((line, i) => {
        drawMaskedLine(ctx, line, tx, 152 + i * tLayout.lineHeight, tLayout.lineHeight, stageP(localTime, duration, 0.16 + i * 0.08, 0.48), exit, 'left');
      });

      if (scene.subtitle.trim()) {
        const sLayout = fitTextLayout(ctx, scene.subtitle, maxTW, 28, 20, 500, FONT_BODY, 2);
        const subTop = 152 + tLayout.lines.length * tLayout.lineHeight + 18;
        ctx.save();
        ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.3, 0.48)) * (1 - exit * 0.8);
        ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        drawContrastScrimIfNeeded(ctx, tx - 12, subTop - 6, maxTW + 20, sLayout.lines.length * sLayout.lineHeight + 12, palette.muted, 12);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        sLayout.lines.forEach((sl, i) => ctx.fillText(sl, tx, subTop + i * sLayout.lineHeight));
        ctx.restore();
      }
    }
  }
}

/* ============================================================================
 *  8. HABER BANDI (1 Medya) — Broadcast Lower-Third & Live Alert Dot
 * ========================================================================== */
function mediaNewsBands(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.56));

  const topH = isPortrait ? 124 : 88;
  const wavePad = sctx.showWaveform ? (isPortrait ? 132 : 98) : 0;
  const botH = (isPortrait ? 196 : 146) + wavePad;

  drawRawSlot(sctx, scene, 0, {
    x: 0,
    y: topH,
    w: width,
    h: Math.max(140, height - topH - botH),
  });

  // Top broadcast strip
  ctx.fillStyle = palette.card;
  ctx.fillRect(0, 0, width, topH);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, topH - 5, width * p * (1 - exit * 0.4), 5);

  // Pulsing live dot + tag pill
  const bx = isPortrait ? 44 : 52;
  const by = topH / 2;
  const pulseC = (localTime * 1.4) % 1;
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, bx, by - 20, 178, 40, 8);
  ctx.fill();
  const ink = getContrastText(palette.accent);
  ctx.strokeStyle = hexToRgba(ink, (1 - pulseC) * 0.7);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(bx + 24, by, 7 + pulseC * 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(bx + 24, by, 6.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `800 18px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('ÖNE ÇIKAN', bx + 42, by + 1);

  // Crisp bottom broadcast lower-third
  const byTop = height - botH;
  ctx.fillStyle = palette.card;
  ctx.fillRect(0, byTop, width, botH);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, byTop, 14, botH - wavePad);

  if (scene.showCaption) {
    const tx = isPortrait ? 44 : 52;
    const maxTW = width - tx * 2;
    const tLayout = fitTextLayout(ctx, scene.title, maxTW, isPortrait ? 44 : 42, 26, 800, FONT_DISPLAY, 1);
    ctx.save();
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawMaskedLine(ctx, tLayout.lines[0] || scene.title, tx, byTop + (isPortrait ? 34 : 26), tLayout.lineHeight, stageP(localTime, duration, 0.14, 0.48), exit, 'left');

    if (scene.subtitle.trim()) {
      const sLayout = fitTextLayout(ctx, scene.subtitle, maxTW, isPortrait ? 28 : 25, 18, 500, FONT_BODY, 2);
      ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.24, 0.48)) * (1 - exit * 0.8);
      ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      sLayout.lines.forEach((l, i) => ctx.fillText(l, tx, byTop + (isPortrait ? 94 : 80) + i * sLayout.lineHeight));
    }
    ctx.restore();
  }
}

/* ============================================================================
 *  9. YAN YANA İKİLİ (2 Medya) — Dual Showcase Frames + Accent Title Badge
 * ========================================================================== */
function mediaDualSideBySide(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignetteBg(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p1 = easeOutExpo(stageP(localTime, duration, 0.04, 0.6));
  const p2 = easeOutExpo(stageP(localTime, duration, 0.14, 0.6));
  drawBgDust(ctx, width, height, palette.accent, palette.text, 14, localTime, 1 - exit * 0.5);

  const hasCaption = scene.showCaption && Boolean(scene.title.trim() || scene.subtitle.trim());
  const padX = isPortrait ? 52 : 84;
  const topPad = isPortrait ? 96 : 62;
  let contentTop = topPad;

  // Header accent badge strip above the two media panes
  if (hasCaption) {
    const bandH = isPortrait ? 148 : 112;
    const bp = easeOutExpo(stageP(localTime, duration, 0, 0.52));
    const bx = padX;
    const by = topPad + (1 - bp) * -22;
    const bw = width - padX * 2;
    ctx.save();
    ctx.globalAlpha = clamp(bp * 1.3) * (1 - exit * 0.8);
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, bx, by, bw, bandH, 20);
    ctx.fill();
    const ink = getContrastText(palette.accent);
    const tLayout = fitTextLayout(ctx, scene.title || 'İkili Vitrin', bw - 72, isPortrait ? 46 : 44, 26, 800, FONT_DISPLAY, 1);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const titleMidY = scene.subtitle.trim() ? by + bandH * 0.38 : by + bandH * 0.52;
    ctx.fillText(tLayout.lines[0] || scene.title, width / 2, titleMidY, bw - 68);
    if (scene.subtitle.trim()) {
      const sLayout = fitTextLayout(ctx, scene.subtitle, bw - 80, isPortrait ? 24 : 22, 16, 600, FONT_BODY, 1);
      ctx.font = `600 ${sLayout.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(ink, 0.84);
      ctx.fillText(sLayout.lines[0] || scene.subtitle, width / 2, by + bandH * 0.72, bw - 80);
    }
    ctx.restore();
    contentTop = topPad + bandH + 28;
  }

  const availH = Math.max(240, height - contentTop - safeBottom - 16);
  const gap = isPortrait ? 26 : 32;
  const box1: Box = isPortrait
    ? { x: padX, y: contentTop, w: width - padX * 2, h: (availH - gap) / 2 }
    : { x: padX, y: contentTop, w: (width - padX * 2 - gap) / 2, h: availH };
  const box2: Box = isPortrait
    ? { x: padX, y: contentTop + (availH - gap) / 2 + gap, w: width - padX * 2, h: (availH - gap) / 2 }
    : { x: padX + (width - padX * 2 - gap) / 2 + gap, y: contentTop, w: (width - padX * 2 - gap) / 2, h: availH };

  [
    { box: box1, idx: 0, p: p1, off: -42 },
    { box: box2, idx: 1, p: p2, off: 42 },
  ].forEach(({ box, idx, p, off }) => {
    const dx = isPortrait ? 0 : (1 - p) * off;
    const dy = isPortrait ? (1 - p) * off : 0;
    const b: Box = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
    const innerTop = 44;

    ctx.save();
    ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.8);
    drawMediaFrameShell(ctx, b, 22, palette.card, hexToRgba(palette.accent, idx === 1 ? 0.55 : 0.28), isLight, 0.42);
    drawBorderGlint(ctx, b.x, b.y, b.w, b.h, 22, palette.accent, localTime + idx * 1.2, 0.14, 0.55);

    // Compact tag header bar strictly outside raw pixels
    ctx.font = `700 17px ${FONT_MONO}`;
    ctx.fillStyle = idx === 1 ? palette.accent : palette.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`0${idx + 1} · ${getMediaSlotShortTag(9, idx).toLocaleUpperCase('tr-TR')}`, b.x + 20, b.y + innerTop / 2 + 1);

    drawRawSlot(sctx, scene, idx, { x: b.x + 12, y: b.y + innerTop, w: b.w - 24, h: Math.max(80, b.h - innerTop - 12) }, 14);
    ctx.restore();
  });
}

/* ============================================================================
 *  10. ALT YAZI BANDI (1 Medya) — Clean Wide Frame & Minimal Lower Third
 * ========================================================================== */
function mediaMinimalLowerThird(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);
  const exit = phase.exitEased;

  const wavePad = sctx.showWaveform ? (isPortrait ? 245 : 98) : isPortrait && scene.showCaption ? 190 : 0;
  const barH = (scene.showCaption ? (isPortrait ? 186 : 134) : 0) + wavePad;
  drawRawSlot(sctx, scene, 0, {
    x: 0,
    y: 0,
    w: width,
    h: Math.max(140, height - barH),
  });

  if (scene.showCaption) {
    const p = easeOutExpo(stageP(localTime, duration, 0.08, 0.52));
    const y = height - barH;
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, y, width, barH);
    ctx.fillStyle = hexToRgba(palette.text, 0.14);
    ctx.fillRect(0, y, width, 2);

    const px = isPortrait ? 56 : 96;
    const rightPad = isPortrait ? 116 : 96;
    const barHeight = (isPortrait ? 92 : 66) * p * (1 - exit * 0.6);
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, px, y + (isPortrait ? 38 : 30), 6, barHeight, 3);
    ctx.fill();

    const maxTW = width - px - rightPad - 28;
    const tLayout = fitTextLayout(ctx, scene.title, maxTW, isPortrait ? 42 : 38, 24, 800, FONT_DISPLAY, 1);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawMaskedLine(ctx, tLayout.lines[0] || scene.title, px + 26, y + (isPortrait ? 34 : 26), tLayout.lineHeight, stageP(localTime, duration, 0.12, 0.48), exit, 'left');

    if (scene.subtitle.trim()) {
      const sLayout = fitTextLayout(ctx, scene.subtitle, maxTW, isPortrait ? 28 : 24, 18, 500, FONT_BODY, 2);
      ctx.save();
      ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0.24, 0.48)) * (1 - exit * 0.8);
      ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      sLayout.lines.forEach((l, i) => ctx.fillText(l, px + 26, y + (isPortrait ? 90 : 74) + i * sLayout.lineHeight));
      ctx.restore();
    }
  }
}

/* ============================================================================
 *  11. REC OYUN EKRANI (1 Medya) — Pro Esports Recording Capture HUD
 * ========================================================================== */
function mediaRecGameHud(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignetteBg(ctx, width, height, isLight, 0.34);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.56));

  const padX = isPortrait ? 48 : 92;
  const topBarH = isPortrait ? 84 : 72;
  const footerH = scene.showCaption && (scene.title.trim() || scene.subtitle.trim()) ? (isPortrait ? 128 : 92) : 16;
  const boxX = padX;
  const boxY = (isPortrait ? 104 : 56) + (1 - p) * 24;
  const boxW = width - padX * 2;
  const boxH = Math.max(260, height - boxY - safeBottom - 20);

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);
  drawMediaFrameShell(ctx, { x: boxX, y: boxY, w: boxW, h: boxH }, 24, palette.card, hexToRgba(palette.accent, 0.48), isLight, 0.48);
  drawBorderGlint(ctx, boxX, boxY, boxW, boxH, 24, palette.accent, localTime, 0.16, 0.68);
  drawPrecisionTicks(ctx, boxX - 10, boxY - 10, boxW + 20, boxH + 20, 26, hexToRgba(palette.accent, 0.6), 3);

  // Top HUD bar outside video
  const recPulse = (localTime * 1.5) % 1;
  ctx.strokeStyle = hexToRgba('#EF4444', (1 - recPulse) * 0.8);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(boxX + 38, boxY + topBarH / 2, 9 + recPulse * 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#EF4444';
  ctx.beginPath();
  ctx.arc(boxX + 38, boxY + topBarH / 2, 9, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `800 ${isPortrait ? 23 : 21}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('REC', boxX + 60, boxY + topBarH / 2 + 1);

  const secs = Math.floor(localTime);
  const timerLabel = `00:${String(secs).padStart(2, '0')} · HD`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'right';
  ctx.fillText(timerLabel, boxX + boxW - 30, boxY + topBarH / 2 + 1);

  const mediaBox: Box = {
    x: boxX + 16,
    y: boxY + topBarH,
    w: boxW - 32,
    h: Math.max(160, boxH - topBarH - footerH - 8),
  };
  drawRawSlot(sctx, scene, 0, mediaBox, 14);

  if (scene.showCaption && (scene.title.trim() || scene.subtitle.trim())) {
    const fy = mediaBox.y + mediaBox.h + 16;
    const tLayout = fitTextLayout(ctx, scene.title || 'Oyun Kaydı', boxW - 60, isPortrait ? 35 : 31, 22, 800, FONT_DISPLAY, 1);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(tLayout.lines[0] || scene.title || 'Oyun Kaydı', boxX + 28, fy, boxW - 56);
    if (scene.subtitle.trim()) {
      ctx.font = `500 ${isPortrait ? 23 : 21}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(scene.subtitle, boxX + 28, fy + tLayout.fontSize + 8, boxW - 56);
    }
  }
  ctx.restore();
}

/* ============================================================================
 *  12. SHORTS KANCA ÜSTÜ (1 Medya) — Bold Viral Hook Banner + Pure Video
 * ========================================================================== */
function mediaShortsHookTop(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignetteBg(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.56));
  const padX = isPortrait ? 52 : 124;
  const maxW = width - padX * 2;
  const topY = isPortrait ? 90 : 48;
  const hookH = isPortrait ? 248 : 162;

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);

  drawMediaFrameShell(ctx, { x: padX, y: topY + (1 - p) * -32, w: maxW, h: hookH }, 26, palette.accent, hexToRgba(getContrastText(palette.accent), 0.16), isLight, 0.36);

  const ink = getContrastText(palette.accent);
  const tLayout = fitTextLayout(
    ctx,
    scene.title || 'Bunu Biliyor muydun?',
    maxW - 72,
    isPortrait ? 54 : 48,
    30,
    800,
    FONT_DISPLAY,
    2
  );
  const hasSub = Boolean(scene.subtitle.trim());
  const blockH = tLayout.lines.length * tLayout.lineHeight;
  const textTop = topY + (hookH - blockH - (hasSub ? 42 : 0)) / 2 + (1 - p) * -32;

  ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = ink;
  tLayout.lines.forEach((line, i) => {
    drawMaskedLine(ctx, line, width / 2, textTop + i * tLayout.lineHeight, tLayout.lineHeight, stageP(localTime, duration, 0.08 + i * 0.08, 0.45), exit, 'center');
  });

  if (hasSub) {
    ctx.font = `700 ${isPortrait ? 25 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(ink, 0.86);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.subtitle.toLocaleUpperCase('tr-TR'), width / 2, textTop + blockH + 14, maxW - 72);
  }

  // Animated bottom accent underline bar on hook card
  const ulW = maxW * 0.28 * easeOutExpo(stageP(localTime, duration, 0.22, 0.48));
  ctx.fillStyle = hexToRgba(ink, 0.35);
  drawRoundedRect(ctx, width / 2 - ulW / 2, topY + hookH - 12 + (1 - p) * -32, ulW, 4, 2);
  ctx.fill();

  const mediaY = topY + hookH + (isPortrait ? 30 : 24);
  const mediaH = Math.max(220, height - mediaY - safeBottom - 16);
  const mediaBox: Box = { x: padX, y: mediaY, w: maxW, h: mediaH };
  drawMediaFrameShell(ctx, mediaBox, 26, palette.card, hexToRgba(palette.accent, 0.35), isLight, 0.46);
  drawRawSlot(sctx, scene, 0, mediaBox, 24);
  drawBorderGlint(ctx, mediaBox.x, mediaBox.y, mediaBox.w, mediaBox.h, 26, palette.accent, localTime, 0.16, 0.65);
  ctx.restore();
}

/* ============================================================================
 *  13. İNCELEME & PUAN (1 Medya) — Review Card with Animated Score Counter
 * ========================================================================== */
function mediaReviewScoreCard(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignetteBg(ctx, width, height, isLight, 0.3);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.62));
  const barAnim = easeOutCubic(stageP(localTime, duration, 0.2, 0.85));
  const score = (9.4 * (0.25 + 0.75 * barAnim)).toFixed(1).replace('.', ',');

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);

  if (!isPortrait) {
    const pad = 76;
    const scoreW = 438;
    const gap = 36;
    const mediaBox: Box = {
      x: pad,
      y: 72,
      w: width - pad * 2 - scoreW - gap,
      h: height - 72 - safeBottom - 20,
    };
    drawMediaFrameShell(ctx, mediaBox, 24, palette.card, hexToRgba(palette.accent, 0.35), isLight, 0.46);
    drawRawSlot(sctx, scene, 0, mediaBox, 22);
    drawBorderGlint(ctx, mediaBox.x, mediaBox.y, mediaBox.w, mediaBox.h, 24, palette.accent, localTime, 0.14, 0.6);

    const sx = mediaBox.x + mediaBox.w + gap + (1 - p) * 52;
    const sy = mediaBox.y;
    const sh = mediaBox.h;
    drawMediaFrameShell(ctx, { x: sx, y: sy, w: scoreW, h: sh }, 24, palette.card, hexToRgba(palette.accent, 0.42), isLight, 0.44);

    // Score hero box
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, sx + 28, sy + 28, scoreW - 56, 158, 18);
    ctx.fill();
    const ink = getContrastText(palette.accent);
    ctx.font = `700 18px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(ink, 0.85);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const isEn = sctx.outputLanguage === 'en';
    ctx.fillText(isEn ? 'REVIEW SCORE' : 'İNCELEME PUANI', sx + scoreW / 2, sy + 48);
    ctx.font = `800 76px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink;
    ctx.fillText(`${score}/10`, sx + scoreW / 2, sy + 82);

    if (scene.showCaption) {
      const tLayout = fitTextLayout(ctx, scene.title, scoreW - 60, 38, 24, 800, FONT_DISPLAY, 2);
      ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      tLayout.lines.forEach((l, i) => ctx.fillText(l, sx + 30, sy + 216 + i * tLayout.lineHeight));
      if (scene.subtitle.trim()) {
        const sLayout = fitTextLayout(ctx, scene.subtitle, scoreW - 60, 23, 17, 500, FONT_BODY, 3);
        ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        sLayout.lines.forEach((l, i) => ctx.fillText(l, sx + 30, sy + 216 + tLayout.lines.length * tLayout.lineHeight + 14 + i * sLayout.lineHeight));
      }
    }

    const metrics = isEn
      ? [
          { label: 'GAMEPLAY', pct: 0.94 },
          { label: 'VISUALS', pct: 0.88 },
          { label: 'FLUIDITY', pct: 0.96 },
        ]
      : [
          { label: 'OYNANIŞ', pct: 0.94 },
          { label: 'GRAFİK', pct: 0.88 },
          { label: 'AKICILIK', pct: 0.96 },
        ];
    metrics.forEach((m, idx) => {
      const my = sy + sh - 196 + idx * 58;
      ctx.font = `700 16px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.fillText(m.label, sx + 30, my);
      ctx.textAlign = 'right';
      ctx.fillStyle = palette.accent;
      ctx.fillText(`%${Math.round(m.pct * 100 * barAnim)}`, sx + scoreW - 30, my);
      ctx.fillStyle = hexToRgba(palette.text, 0.1);
      drawRoundedRect(ctx, sx + 30, my + 24, scoreW - 60, 12, 6);
      ctx.fill();
      ctx.fillStyle = palette.accent;
      drawRoundedRect(ctx, sx + 30, my + 24, (scoreW - 60) * m.pct * barAnim, 12, 6);
      ctx.fill();
    });
  } else {
    const pad = 52;
    const mediaBox: Box = { x: pad, y: 96, w: width - pad * 2, h: 980 };
    drawMediaFrameShell(ctx, mediaBox, 24, palette.card, hexToRgba(palette.accent, 0.36), isLight, 0.45);
    drawRawSlot(sctx, scene, 0, mediaBox, 22);

    const cy = mediaBox.y + mediaBox.h + 28 + (1 - p) * 28;
    const ch = Math.max(240, height - cy - safeBottom - 16);
    drawMediaFrameShell(ctx, { x: pad, y: cy, w: width - pad * 2, h: ch }, 24, palette.card, hexToRgba(palette.accent, 0.42), isLight, 0.4);

    const badgeW = 240;
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, pad + 24, cy + 24, badgeW, ch - 48, 18);
    ctx.fill();
    const ink = getContrastText(palette.accent);
    ctx.font = `800 66px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(score, pad + 24 + badgeW / 2, cy + ch / 2 - 14);
    ctx.font = `700 19px ${FONT_MONO}`;
    ctx.fillText(sctx.outputLanguage === 'en' ? '/ 10 SCORE' : '/ 10 PUAN', pad + 24 + badgeW / 2, cy + ch / 2 + 42);

    const tx = pad + badgeW + 50;
    const tw = width - pad * 2 - badgeW - 76;
    const tLayout = fitTextLayout(ctx, scene.title, tw, 42, 26, 800, FONT_DISPLAY, 2);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    tLayout.lines.forEach((l, i) => ctx.fillText(l, tx, cy + 34 + i * tLayout.lineHeight));
    if (scene.subtitle.trim()) {
      const sLayout = fitTextLayout(ctx, scene.subtitle, tw, 25, 17, 500, FONT_BODY, 3);
      ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      sLayout.lines.forEach((l, i) => ctx.fillText(l, tx, cy + 34 + tLayout.lines.length * tLayout.lineHeight + 12 + i * sLayout.lineHeight));
    }
  }
  ctx.restore();
}

/* ============================================================================
 *  14. 3 ADIM KURULUM VİTRİNİ (3 Medya) — Numbered Step-by-Step Trio
 * ========================================================================== */
function mediaThreeStepShowcase(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignetteBg(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.56));
  const padX = isPortrait ? 52 : 76;
  const maxW = width - padX * 2;
  const topY = isPortrait ? 86 : 52;

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);

  const isEn = sctx.outputLanguage === 'en';
  // Header bar with active step indicator
  const headH = scene.showCaption ? (isPortrait ? 136 : 96) : 52;
  if (scene.showCaption) {
    drawCornerBadgeTag(ctx, isEn ? '3 STEPS' : '3 ADIMDA', padX, topY, palette.accent, getContrastText(palette.accent), isPortrait ? 20 : 18);
    const stepHeadingFallback = isEn ? 'Step-by-Step Setup' : 'Adım Adım Kurulum';
    const tLayout = fitTextLayout(ctx, scene.title || stepHeadingFallback, maxW - 190, isPortrait ? 42 : 38, 24, 800, FONT_DISPLAY, 1);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tLayout.lines[0] || scene.title || stepHeadingFallback, padX + 168, topY + 21, maxW - 180);
    if (scene.subtitle.trim()) {
      ctx.font = `500 ${isPortrait ? 25 : 22}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.textBaseline = 'top';
      ctx.fillText(scene.subtitle, padX, topY + 62, maxW);
    }
  }

  const contentTop = topY + headH;
  const availH = Math.max(300, height - contentTop - safeBottom - 16);
  const gap = isPortrait ? 22 : 28;
  const activeStep = Math.floor(localTime * 1.4) % 3;

  const boxes: Box[] = !isPortrait
    ? [0, 1, 2].map((i) => ({
        x: padX + i * ((maxW - gap * 2) / 3 + gap),
        y: contentTop,
        w: (maxW - gap * 2) / 3,
        h: availH,
      }))
    : [0, 1, 2].map((i) => ({
        x: padX,
        y: contentTop + i * ((availH - gap * 2) / 3 + gap),
        w: maxW,
        h: (availH - gap * 2) / 3,
      }));

  boxes.forEach((b, i) => {
    const sp = easeOutBackSoft(stageP(localTime, duration, 0.08 + i * 0.1, 0.52));
    const isLit = i === activeStep;
    const dy = (1 - sp) * 32;
    const cardBox: Box = { x: b.x, y: b.y + dy, w: b.w, h: b.h };
    const topStrip = isPortrait ? 44 : 50;

    ctx.save();
    ctx.globalAlpha = clamp(sp * 1.35) * (1 - exit * 0.82);
    drawMediaFrameShell(
      ctx,
      cardBox,
      20,
      palette.card,
      isLit ? palette.accent : hexToRgba(palette.text, 0.14),
      isLight,
      isLit ? 0.5 : 0.36
    );
    if (isLit) {
      drawBorderGlint(ctx, cardBox.x, cardBox.y, cardBox.w, cardBox.h, 20, palette.accent, localTime, 0.25, 0.85);
    }

    // Step pill header strictly above media pixels
    ctx.fillStyle = isLit ? palette.accent : hexToRgba(palette.accent, 0.18);
    drawRoundedRect(ctx, cardBox.x + 12, cardBox.y + 9, 108, topStrip - 18, 8);
    ctx.fill();
    ctx.font = `800 15px ${FONT_MONO}`;
    ctx.fillStyle = isLit ? getContrastText(palette.accent) : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${isEn ? 'STEP' : 'ADIM'} 0${i + 1}`, cardBox.x + 66, cardBox.y + topStrip / 2 + 1);

    drawRawSlot(
      sctx,
      scene,
      i,
      {
        x: cardBox.x + 10,
        y: cardBox.y + topStrip,
        w: cardBox.w - 20,
        h: Math.max(80, cardBox.h - topStrip - 10),
      },
      12
    );
    ctx.restore();
  });
  ctx.restore();
}

/* ============================================================================
 *  15. ÖNCE / SONRA MEDYA (2 Medya) — Dual Comparison + Pulsing Swap Medallion
 * ========================================================================== */
function mediaBeforeAfterSplit(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignetteBg(ctx, width, height, isLight, 0.3);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.6));
  const p2 = easeOutExpo(stageP(localTime, duration, 0.12, 0.6));

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);

  const hasCaption = scene.showCaption && Boolean(scene.title.trim());
  const topY = isPortrait ? 92 : 52;
  if (hasCaption) {
    const tLayout = fitTextLayout(ctx, scene.title, width - 120, isPortrait ? 48 : 42, 28, 800, FONT_DISPLAY, 1);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(tLayout.lines[0] || scene.title, width / 2, topY, width - 120);
  }

  const contentTop = hasCaption ? topY + (isPortrait ? 82 : 68) : topY;
  const availH = Math.max(260, height - contentTop - safeBottom - 16);
  const padX = isPortrait ? 52 : 76;
  const gap = isPortrait ? 26 : 36;

  const box1: Box = isPortrait
    ? { x: padX, y: contentTop, w: width - padX * 2, h: (availH - gap) / 2 }
    : { x: padX, y: contentTop, w: (width - padX * 2 - gap) / 2, h: availH };
  const box2: Box = isPortrait
    ? { x: padX, y: contentTop + (availH - gap) / 2 + gap, w: width - padX * 2, h: (availH - gap) / 2 }
    : { x: padX + (width - padX * 2 - gap) / 2 + gap, y: contentTop, w: (width - padX * 2 - gap) / 2, h: availH };

  // Left/Top Window: ÖNCE (Medya 1)
  const b1: Box = {
    x: box1.x + (isPortrait ? 0 : (1 - p) * -48),
    y: box1.y + (isPortrait ? (1 - p) * -32 : 0),
    w: box1.w,
    h: box1.h,
  };
  drawMediaFrameShell(ctx, b1, 22, palette.card, hexToRgba(palette.text, 0.16), isLight, 0.42);
  ctx.font = `800 19px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('ÖNCE', b1.x + 22, b1.y + 26);
  drawRawSlot(sctx, scene, 0, { x: b1.x + 12, y: b1.y + 52, w: b1.w - 24, h: Math.max(90, b1.h - 64) }, 14);

  // Right/Bottom Window: SONRA (Medya 2)
  const b2: Box = {
    x: box2.x + (isPortrait ? 0 : (1 - p2) * 48),
    y: box2.y + (isPortrait ? (1 - p2) * 32 : 0),
    w: box2.w,
    h: box2.h,
  };
  drawMediaFrameShell(ctx, b2, 22, palette.card, palette.accent, isLight, 0.48);
  drawBorderGlint(ctx, b2.x, b2.y, b2.w, b2.h, 22, palette.accent, localTime, 0.2, 0.78);
  drawCornerBadgeTag(ctx, 'SONRA', b2.x + 16, b2.y + 10, palette.accent, getContrastText(palette.accent), 17);
  drawRawSlot(sctx, scene, 1, { x: b2.x + 12, y: b2.y + 52, w: b2.w - 24, h: Math.max(90, b2.h - 64) }, 14);

  // Pulsing center swap medallion
  const mcx = isPortrait ? width / 2 : box1.x + box1.w + gap / 2;
  const mcy = isPortrait ? box1.y + box1.h + gap / 2 : contentTop + availH / 2;
  const ms = (0.78 + 0.22 * p2 + Math.sin(localTime * 3.8) * 0.04) * (1 - exit * 0.4);
  ctx.save();
  ctx.translate(mcx, mcy);
  ctx.scale(ms, ms);
  ctx.fillStyle = palette.background;
  ctx.beginPath();
  ctx.arc(0, 0, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(0, 0, 32, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `800 29px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(isPortrait ? '⇅' : '⇄', 0, 2);
  ctx.restore();
  ctx.restore();
}

/* ============================================================================
 *  16. YORUM & TEPKİ İKİLİSİ (2 Medya) — Main Clip + Reaction Cam + Bubble
 * ========================================================================== */
function mediaCommentReactionDual(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignetteBg(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.56));
  const pb = easeOutExpo(stageP(localTime, duration, 0.14, 0.56));

  const padX = isPortrait ? 52 : 96;
  const maxW = width - padX * 2;
  const topY = isPortrait ? 86 : 48;
  const commentH = isPortrait ? 226 : 168;
  const mediaH = Math.max(240, height - topY - commentH - safeBottom - 34);
  const gap = isPortrait ? 20 : 28;

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);

  // Two distinct unmodified media panes (Main 68% + Reaction 32% in 16:9; Main top + Reaction bottom strip in 9:16)
  const mainBox: Box = !isPortrait
    ? { x: padX, y: topY, w: Math.round((maxW - gap) * 0.66), h: mediaH }
    : { x: padX, y: topY, w: maxW, h: Math.round((mediaH - gap) * 0.64) };
  const reactBox: Box = !isPortrait
    ? { x: padX + mainBox.w + gap, y: topY, w: maxW - mainBox.w - gap, h: mediaH }
    : { x: padX, y: topY + mainBox.h + gap, w: maxW, h: mediaH - mainBox.h - gap };

  drawMediaFrameShell(ctx, mainBox, 24, palette.card, hexToRgba(palette.text, 0.14), isLight, 0.44);
  drawRawSlot(sctx, scene, 0, mainBox, 22);

  drawMediaFrameShell(ctx, reactBox, 24, palette.card, palette.accent, isLight, 0.46);
  drawBorderGlint(ctx, reactBox.x, reactBox.y, reactBox.w, reactBox.h, 24, palette.accent, localTime, 0.18, 0.72);
  drawRawSlot(sctx, scene, 1, reactBox, 22, undefined, 'Medya 2 · Tepki / Ek');

  // Comment / reaction card sliding cleanly below media
  const cy = topY + mediaH + 22 + (1 - pb) * 26;
  drawMediaFrameShell(ctx, { x: padX, y: cy, w: maxW, h: commentH }, 24, palette.card, hexToRgba(palette.accent, 0.45), isLight, 0.4);

  const avR = isPortrait ? 34 : 30;
  const avCx = padX + 46 + avR;
  const avCy = cy + commentH / 2;
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR * (1 + Math.sin(localTime * 3) * 0.04), 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `800 ${isPortrait ? 30 : 26}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('★', avCx, avCy + 1);

  const tx = avCx + avR + 28;
  const tw = padX + maxW - tx - 32;
  const tLayout = fitTextLayout(ctx, scene.title || 'Harika Oyun Anı!', tw, isPortrait ? 38 : 34, 22, 800, FONT_DISPLAY, 2);
  ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const blockH = tLayout.lines.length * tLayout.lineHeight;
  const hasSub = Boolean(scene.subtitle.trim());
  const ty = cy + (commentH - blockH - (hasSub ? 42 : 0)) / 2;
  tLayout.lines.forEach((l, i) => ctx.fillText(l, tx, ty + i * tLayout.lineHeight));
  if (hasSub) {
    const sLayout = fitTextLayout(ctx, scene.subtitle, tw, isPortrait ? 25 : 23, 17, 500, FONT_BODY, 2);
    ctx.font = `500 ${sLayout.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    sLayout.lines.forEach((l, i) => ctx.fillText(l, tx, ty + blockH + 10 + i * sLayout.lineHeight));
  }
  ctx.restore();
}

/* ============================================================================
 *  17. KONUŞMACI & 3'LÜ SAHNE (3 Medya) — 1 Big + 2 Details + Equalizer Card
 * ========================================================================== */
function mediaSpeakerTripleShowcase(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignetteBg(ctx, width, height, isLight, 0.3);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.58));
  const padX = isPortrait ? 50 : 82;
  const topY = isPortrait ? 86 : 52;
  const maxW = width - padX * 2;
  const barH = isPortrait ? 128 : 108;
  const mediaH = Math.max(260, height - topY - barH - safeBottom - 34);
  const gap = isPortrait ? 18 : 24;

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);

  let mainBox: Box;
  let det1: Box;
  let det2: Box;

  if (!isPortrait) {
    const mainW = Math.round((maxW - gap) * 0.65);
    const sideW = maxW - mainW - gap;
    mainBox = { x: padX, y: topY, w: mainW, h: mediaH };
    det1 = { x: padX + mainW + gap, y: topY, w: sideW, h: (mediaH - gap) / 2 };
    det2 = { x: padX + mainW + gap, y: topY + det1.h + gap, w: sideW, h: (mediaH - gap) / 2 };
  } else {
    const mainH = Math.round((mediaH - gap) * 0.62);
    const botH = mediaH - mainH - gap;
    mainBox = { x: padX, y: topY, w: maxW, h: mainH };
    det1 = { x: padX, y: topY + mainH + gap, w: (maxW - gap) / 2, h: botH };
    det2 = { x: padX + (maxW - gap) / 2 + gap, y: topY + mainH + gap, w: (maxW - gap) / 2, h: botH };
  }

  [
    { box: mainBox, idx: 0, delay: 0.04, accentBorder: true },
    { box: det1, idx: 1, delay: 0.14, accentBorder: false },
    { box: det2, idx: 2, delay: 0.22, accentBorder: false },
  ].forEach(({ box, idx, delay, accentBorder }) => {
    const sp = easeOutExpo(stageP(localTime, duration, delay, 0.52));
    ctx.save();
    ctx.globalAlpha = clamp(sp * 1.4) * (1 - exit * 0.82);
    drawMediaFrameShell(ctx, box, 22, palette.card, accentBorder ? palette.accent : hexToRgba(palette.text, 0.16), isLight, 0.44);
    if (accentBorder) drawBorderGlint(ctx, box.x, box.y, box.w, box.h, 22, palette.accent, localTime, 0.16, 0.72);
    drawRawSlot(sctx, scene, idx, box, 20);
    ctx.restore();
  });

  // Animated Speaker Equalizer Card cleanly beneath 3-media showcase
  const spY = topY + mediaH + 20 + (1 - p) * 20;
  const spW = Math.min(maxW, isPortrait ? maxW : 820);
  drawMediaFrameShell(ctx, { x: padX, y: spY, w: spW, h: barH }, 22, palette.card, palette.accent, isLight, 0.4);

  const eqCx = padX + 56;
  const eqCy = spY + barH / 2;
  ctx.fillStyle = hexToRgba(palette.accent, 0.16);
  ctx.beginPath();
  ctx.arc(eqCx, eqCy, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = palette.accent;
  for (let i = 0; i < 5; i++) {
    const bh = 12 + Math.abs(Math.sin(localTime * 7.8 + i * 1.15)) * 28;
    drawRoundedRect(ctx, eqCx - 19 + i * 9, eqCy - bh / 2, 5, bh, 2.5);
    ctx.fill();
  }

  ctx.font = `800 ${isPortrait ? 32 : 30}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(scene.title || 'Canlı Anlatım', padX + 110, spY + (isPortrait ? 26 : 20), spW - 134);
  if (scene.subtitle.trim()) {
    ctx.font = `500 ${isPortrait ? 23 : 21}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(scene.subtitle, padX + 110, spY + (isPortrait ? 68 : 62), spW - 134);
  }
  ctx.restore();
}

/* ============================================================================
 *  18. 4'LÜ SİNEMA ŞERİDİ (4 Medya) — 35mm Filmstrip Quad Collage
 * ========================================================================== */
function mediaCinemaFourStrip(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  ctx.fillStyle = '#07090E';
  ctx.fillRect(0, 0, width, height);

  const exit = phase.exitEased;
  const wavePad = sctx.showWaveform ? (isPortrait ? 132 : 98) : 0;
  const stripH = isPortrait ? 128 : 92;
  const topY = stripH;
  const availH = Math.max(220, height - stripH * 2 - wavePad);
  const gap = isPortrait ? 18 : 20;
  const padX = isPortrait ? 36 : 44;
  const maxW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = easeOutCubic(stageP(localTime, duration, 0, 0.4)) * (1 - exit * 0.8);

  // 4-frame cinema collage (4 horizontal frames in 16:9 OR 2×2 film grid in 9:16)
  const boxes: Box[] = !isPortrait
    ? [0, 1, 2, 3].map((i) => ({
        x: padX + i * ((maxW - gap * 3) / 4 + gap),
        y: topY + 20,
        w: (maxW - gap * 3) / 4,
        h: availH - 40,
      }))
    : [0, 1, 2, 3].map((i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const w = (maxW - gap) / 2;
        const h = (availH - gap - 36) / 2;
        return { x: padX + col * (w + gap), y: topY + 18 + row * (h + gap), w, h };
      });

  boxes.forEach((b, i) => {
    const sp = easeOutExpo(stageP(localTime, duration, 0.05 + i * 0.08, 0.5));
    const sy = (1 - sp) * 28;
    const card: Box = { x: b.x, y: b.y + sy, w: b.w, h: b.h };
    drawRawSlot(sctx, scene, i, card, 8);
    ctx.strokeStyle = hexToRgba(palette.accent, 0.35);
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, card.x, card.y, card.w, card.h, 8);
    ctx.stroke();
  });

  // Top & Bottom cinema sprocket strips scrolling smoothly outside media pixels
  const holeStep = 84;
  const holeShift = (localTime * 68) % holeStep;
  ctx.fillStyle = '#090C12';
  ctx.fillRect(0, 0, width, stripH);
  ctx.fillRect(0, height - stripH - wavePad, width, stripH + wavePad);

  ctx.fillStyle = hexToRgba(palette.accent, 0.36);
  for (let x = -holeStep + holeShift; x < width + holeStep; x += holeStep) {
    drawRoundedRect(ctx, x, 16, 36, 18, 4);
    ctx.fill();
    drawRoundedRect(ctx, x, height - wavePad - 34, 36, 18, 4);
    ctx.fill();
  }

  if (scene.showCaption && scene.title.trim()) {
    ctx.font = `800 ${isPortrait ? 34 : 30}px ${FONT_DISPLAY}`;
    ctx.fillStyle = '#F4F6FA';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.title, width / 2, stripH * 0.68, width - 120);
  }
  if (scene.showCaption && scene.subtitle.trim()) {
    ctx.font = `500 ${isPortrait ? 24 : 22}px ${FONT_BODY}`;
    ctx.fillStyle = '#9AA5BA';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.subtitle, width / 2, height - wavePad - stripH * 0.62, width - 120);
  }
  ctx.restore();
}

/* ============================================================================
 *  19. DİKKAT İPUCU FRAME (1 Medya) — Amber Caution Alert Frame
 * ========================================================================== */
function mediaCautionTipFrame(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignetteBg(ctx, width, height, isLight, 0.32);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.56));
  const amber = '#F59E0B';

  const padX = isPortrait ? 52 : 104;
  const topY = isPortrait ? 88 : 50;
  const bannerH = isPortrait ? 130 : 94;
  const maxW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);

  drawMediaFrameShell(ctx, { x: padX, y: topY + (1 - p) * -22, w: maxW, h: bannerH }, 20, palette.card, amber, isLight, 0.42);
  drawBorderGlint(ctx, padX, topY + (1 - p) * -22, maxW, bannerH, 20, amber, localTime, 0.2, 0.78);

  const warnScale = 1 + Math.sin(localTime * 4.2) * 0.07;
  ctx.save();
  ctx.translate(padX + 56, topY + bannerH / 2 + (1 - p) * -22);
  ctx.scale(warnScale, warnScale);
  ctx.fillStyle = amber;
  ctx.beginPath();
  ctx.moveTo(0, -21);
  ctx.lineTo(23, 18);
  ctx.lineTo(-23, 18);
  ctx.closePath();
  ctx.fill();
  ctx.font = `800 22px ${FONT_MONO}`;
  ctx.fillStyle = '#090B10';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', 0, 5);
  ctx.restore();

  const tLayout = fitTextLayout(ctx, scene.title || 'Dikkat Edilmesi Gereken İpucu', maxW - 134, isPortrait ? 36 : 33, 22, 800, FONT_DISPLAY, 1);
  ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(tLayout.lines[0] || scene.title || 'Dikkat Edilmesi Gereken İpucu', padX + 102, topY + bannerH / 2 + (1 - p) * -22, maxW - 130);

  const mediaY = topY + bannerH + 22 + (1 - p) * 20;
  const mediaH = Math.max(220, height - mediaY - safeBottom - 16);
  const mediaBox: Box = { x: padX, y: mediaY, w: maxW, h: mediaH };
  drawMediaFrameShell(ctx, mediaBox, 22, palette.card, hexToRgba(amber, 0.55), isLight, 0.46);
  drawRawSlot(sctx, scene, 0, mediaBox, 20);
  drawPrecisionTicks(ctx, mediaBox.x - 10, mediaBox.y - 10, mediaBox.w + 20, mediaBox.h + 20, 26, hexToRgba(amber, 0.72), 3);
  ctx.restore();
}

/* ============================================================================
 *  20. 2×2 OYUN ANLARI IZGARASI (4 Medya) — Quad Grid + Active Targeting Ring
 * ========================================================================== */
function mediaQuadMomentsGrid(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignetteBg(ctx, width, height, isLight, 0.3);

  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;
  const p = easeOutExpo(stageP(localTime, duration, 0, 0.56));
  drawBgDust(ctx, width, height, palette.accent, palette.text, 14, localTime, 1 - exit * 0.5);

  const padX = isPortrait ? 48 : 88;
  const maxW = width - padX * 2;
  const topY = isPortrait ? 86 : 48;
  const hasTitle = scene.showCaption && Boolean(scene.title.trim());

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.82);

  if (hasTitle) {
    const tLayout = fitTextLayout(ctx, scene.title, maxW, isPortrait ? 44 : 40, 26, 800, FONT_DISPLAY, 1);
    ctx.font = `800 ${tLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(tLayout.lines[0] || scene.title, width / 2, topY, maxW);
  }

  const gridTop = hasTitle ? topY + (isPortrait ? 74 : 62) : topY;
  const gridH = Math.max(300, height - gridTop - safeBottom - 20);
  const gap = isPortrait ? 20 : 26;
  const cellW = (maxW - gap) / 2;
  const cellH = (gridH - gap) / 2;

  // Highlight frames sequentially 01 -> 04 and hold cleanly on 04 (strictly outside media pixels!)
  const activeIdx = Math.min(
    3,
    Math.floor(clamp((localTime - 0.25) / Math.max(1.2, duration * 0.6)) * 4)
  );
  const bob = Math.sin(localTime * 4.5) * 6;

  for (let i = 0; i < 4; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const sp = easeOutBackSoft(stageP(localTime, duration, 0.05 + i * 0.08, 0.5));
    const isLit = i === activeIdx;
    const card: Box = {
      x: padX + col * (cellW + gap),
      y: gridTop + row * (cellH + gap) + (1 - sp) * 28,
      w: cellW,
      h: cellH,
    };

    ctx.save();
    ctx.globalAlpha = clamp(sp * 1.35) * (1 - exit * 0.82);
    drawMediaFrameShell(
      ctx,
      card,
      20,
      palette.card,
      isLit ? palette.accent : hexToRgba(palette.text, 0.14),
      isLight,
      isLit ? 0.5 : 0.36
    );
    drawRawSlot(sctx, scene, i, { x: card.x + 10, y: card.y + 10, w: card.w - 20, h: card.h - 20 }, 14);

    if (isLit) {
      drawBorderGlint(ctx, card.x, card.y, card.w, card.h, 20, palette.accent, localTime, 0.28, 0.88);
      drawPrecisionTicks(ctx, card.x - 8, card.y - 8, card.w + 16, card.h + 16, 22, palette.accent, 3.5);

      // Clean corner focus ring badge strictly on outer border corner
      const rx = card.x + card.w - 14;
      const ry = card.y + 14;
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(rx, ry, 18 + Math.sin(localTime * 5) * 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `800 15px ${FONT_MONO}`;
      ctx.fillStyle = getContrastText(palette.accent);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`0${i + 1}`, rx, ry + 1);

      // Tiny animated pointer chevron above active cell corner
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(rx - 30 - bob, ry - 20 - bob);
      ctx.lineTo(rx - 14, ry - 14);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}
