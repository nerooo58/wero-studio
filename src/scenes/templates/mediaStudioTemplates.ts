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
  speed = 0.2,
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
  const w = Math.max(h * 1.6, ctx.measureText(clean).width + padX * 2);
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

function drawFrameShell(
  ctx: CanvasRenderingContext2D,
  box: Box,
  radius: number,
  fill: string,
  border: string,
  light: boolean,
  shadowAlpha = 0.42,
  lineWidth = 2.4
): void {
  ctx.save();
  ctx.shadowColor = light ? `rgba(15,23,42,${shadowAlpha * 0.34})` : `rgba(0,0,0,${shadowAlpha})`;
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = fill;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = border;
  ctx.lineWidth = lineWidth;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.stroke();
  ctx.restore();
}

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
  const iy = box.h > 135 ? cy - ih * 0.85 : cy - ih / 2;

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

  if (box.h > 120 && box.w > 120) {
    const fs = Math.max(14, Math.round(21 * clamp(s, 0.68, 1)));
    ctx.font = `700 ${fs}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(label, cx, iy + ih + 12 * s, box.w - 24);
    if (box.h > 195 && box.w > 220) {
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
  const label = getMediaSlotShortTag(scene.templateId || 31, slotIndex);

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

// ─────────────────────────────────────────────────────────────────────────────
// 31. Çift Telefon Ekranı Kıyaslaması (2 Medya)
// ─────────────────────────────────────────────────────────────────────────────
function mediaDualPhones(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.28, usableH * 0.56, width * 0.34, palette.accent, light ? 0.08 : 0.14);
  drawDepthPool(ctx, width * 0.72, usableH * 0.56, width * 0.34, '#38BDF8', light ? 0.07 : 0.12);

  const title = getMediaFieldValue(scene, 'title');
  const leftTop = trUpper(getMediaFieldValue(scene, 'leftTopLabel'));
  const rightTop = trUpper(getMediaFieldValue(scene, 'rightTopLabel'));
  const leftNote = getMediaFieldValue(scene, 'leftBottomNote');
  const rightNote = getMediaFieldValue(scene, 'rightBottomNote');
  const midBadge = trUpper(getMediaFieldValue(scene, 'midBadge') || 'VS');

  const padX = isPortrait ? 44 : 108;
  const eTitle = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.5));
  const eLeft = easeOutExpo(stageP(phase.enterRaw, 0.14, 0.58));
  const eRight = easeOutExpo(stageP(phase.enterRaw, 0.22, 0.58));
  const eMid = easeOutBackSoft(stageP(phase.enterRaw, 0.38, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const titleY = isPortrait ? 72 : 52;
  const titleFit = fitText(ctx, title, width - padX * 2, isPortrait ? 58 : 54, 30, 2, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eTitle * (1 - ex);
  ctx.translate(0, lerp(28, 0, eTitle) - ex * 20);
  ctx.font = `900 ${titleFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  titleFit.lines.forEach((ln, i) => {
    ctx.fillText(ln, width / 2, titleY + i * (titleFit.fontSize * 1.1));
  });
  ctx.restore();

  const headerEndY = titleY + Math.max(1, titleFit.lines.length) * titleFit.fontSize * 1.1 + (isPortrait ? 30 : 24);
  const topTagH = isPortrait ? 44 : 42;
  const noteAreaH = isPortrait ? 86 : 74;
  const gapCenter = isPortrait ? 64 : 148;
  const availH = Math.max(300, usableH - headerEndY - topTagH - noteAreaH - (isPortrait ? 56 : 44));
  const maxPhoneW = (width - padX * 2 - gapCenter) / 2;
  const phoneRatio = 9 / 17.5;
  let phoneW = Math.min(maxPhoneW, availH * phoneRatio);
  let phoneH = phoneW / phoneRatio;
  if (phoneH > availH) {
    phoneH = availH;
    phoneW = phoneH * phoneRatio;
  }
  if (!isPortrait) {
    phoneW = Math.min(phoneW, 380);
    phoneH = Math.min(availH, phoneW / phoneRatio);
  }

  const leftCx = width / 2 - gapCenter / 2 - phoneW / 2;
  const rightCx = width / 2 + gapCenter / 2 + phoneW / 2;
  const phoneYBase = headerEndY + topTagH + 14 + (availH - phoneH) / 2;

  const drawPhone = (
    cx: number,
    slotIdx: number,
    topTag: string,
    bottomNote: string,
    enter: number,
    slideDir: number,
    accentCol: string,
    idlePhase: number
  ) => {
    const floatY = Math.sin(globalTime * 1.7 + idlePhase) * 6;
    const x = cx - phoneW / 2;
    const y = phoneYBase + floatY;
    const bezel = Math.max(10, Math.round(phoneW * 0.042));
    const notchH = Math.max(18, Math.round(phoneW * 0.072));
    const outerR = Math.round(phoneW * 0.125);
    const innerR = Math.max(12, outerR - bezel);

    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(lerp(slideDir * 90, 0, enter) + slideDir * ex * 70, lerp(36, 0, enter));

    // Top tag strictly above chassis
    drawPill(
      ctx,
      topTag,
      cx,
      y - topTagH - 12,
      slotIdx === 1 ? accentCol : palette.card,
      slotIdx === 1 ? getContrastText(accentCol) : palette.text,
      isPortrait ? 19 : 20,
      'center',
      slotIdx === 1 ? undefined : hexToRgba(palette.text, 0.22)
    );

    // Sleek device chassis (outer shell)
    const chassis: Box = { x, y, w: phoneW, h: phoneH };
    drawFrameShell(
      ctx,
      chassis,
      outerR,
      light ? '#1E293B' : '#0A0E17',
      slotIdx === 1 ? accentCol : hexToRgba(palette.text, 0.28),
      light,
      0.52,
      slotIdx === 1 ? 3.2 : 2.2
    );

    if (slotIdx === 1) {
      drawFrameBorderGlint(ctx, x, y, phoneW, phoneH, outerR, accentCol, globalTime, 0.17, 0.85);
    }

    // Small camera pill inside top bezel ONLY (never overlaps media screen!)
    const notchW = Math.round(phoneW * 0.34);
    ctx.fillStyle = '#020617';
    drawRoundedRect(ctx, cx - notchW / 2, y + bezel * 0.55, notchW, Math.max(10, notchH * 0.65), 10);
    ctx.fill();
    ctx.fillStyle = hexToRgba('#94A3B8', 0.4);
    ctx.beginPath();
    ctx.arc(cx + notchW * 0.28, y + bezel * 0.55 + Math.max(10, notchH * 0.65) / 2, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Unmodified media screen strictly below bezel & notch bar
    const screenBox: Box = {
      x: x + bezel,
      y: y + bezel + notchH,
      w: phoneW - bezel * 2,
      h: phoneH - bezel * 2 - notchH - 12,
    };
    drawRawMediaSlot(sctx, scene, slotIdx, screenBox, innerR);

    // Bottom home indicator bar on chassis rim (outside media)
    const barW = phoneW * 0.34;
    ctx.fillStyle = hexToRgba('#E2E8F0', 0.38);
    drawRoundedRect(ctx, cx - barW / 2, y + phoneH - 10, barW, 4, 2);
    ctx.fill();

    // Bottom note card strictly below phone
    if (bottomNote.trim()) {
      const noteBox: Box = {
        x: x - (isPortrait ? 8 : 16),
        y: y + phoneH + 14,
        w: phoneW + (isPortrait ? 16 : 32),
        h: isPortrait ? 60 : 54,
      };
      drawFrameShell(
        ctx,
        noteBox,
        14,
        light ? hexToRgba('#FFFFFF', 0.94) : hexToRgba(palette.card, 0.92),
        slotIdx === 1 ? hexToRgba(accentCol, 0.6) : hexToRgba(palette.text, 0.16),
        light,
        0.2,
        1.6
      );
      const nf = fitText(ctx, bottomNote, noteBox.w - 22, isPortrait ? 20 : 21, 14, 2, 700, FONT_BODY);
      ctx.font = `700 ${nf.fontSize}px ${FONT_BODY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lh = nf.fontSize * 1.12;
      const startY = noteBox.y + noteBox.h / 2 - ((nf.lines.length - 1) * lh) / 2;
      nf.lines.forEach((ln, idx) => ctx.fillText(ln, cx, startY + idx * lh));
    }

    ctx.restore();
  };

  drawPhone(leftCx, 0, leftTop, leftNote, eLeft, -1, palette.accent, 0);
  drawPhone(rightCx, 1, rightTop, rightNote, eRight, 1, palette.accent, 1.8);

  // Center diamond comparison emblem
  const midY = phoneYBase + phoneH * 0.48;
  const r = (isPortrait ? 34 : 46) * (0.96 + 0.06 * Math.sin(globalTime * 3.1));
  ctx.save();
  ctx.globalAlpha = clamp(eMid, 0, 1) * (1 - ex);
  ctx.translate(width / 2, midY);
  ctx.scale(lerp(0.3, 1, eMid), lerp(0.3, 1, eMid));

  ctx.strokeStyle = hexToRgba(palette.accent, 0.35);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -r - 36);
  ctx.lineTo(0, -r - 8);
  ctx.moveTo(0, r + 8);
  ctx.lineTo(0, r + 36);
  ctx.stroke();

  ctx.shadowColor = hexToRgba(palette.accent, 0.55);
  ctx.shadowBlur = 26;
  ctx.fillStyle = palette.accent;
  drawDiamond(ctx, 0, 0, r);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = light ? '#FFFFFF' : palette.background;
  ctx.lineWidth = 4;
  drawDiamond(ctx, 0, 0, r);
  ctx.stroke();

  ctx.font = `900 ${isPortrait ? 20 : 24}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(midBadge, 0, 1, r * 1.45);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 32. Dergi / Makale Sayfası (2 Medya)
// ─────────────────────────────────────────────────────────────────────────────
function mediaEditorialSpread(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.8, usableH * 0.25, width * 0.4, palette.accent, light ? 0.08 : 0.13);

  const pageTag = trUpper(getMediaFieldValue(scene, 'pageTag'));
  const title = getMediaFieldValue(scene, 'title');
  const intro = getMediaFieldValue(scene, 'intro');
  const detailTitle = getMediaFieldValue(scene, 'detailTitle');
  const sideNote = getMediaFieldValue(scene, 'sideNote');

  const padX = isPortrait ? 52 : 96;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.5));
  const eMain = easeOutExpo(stageP(phase.enterRaw, 0.14, 0.55));
  const eSub = easeOutExpo(stageP(phase.enterRaw, 0.28, 0.55));
  const ex = easeInOutCubic(phase.exitRaw);

  // Subtle editorial top hairline & page number
  const topY = isPortrait ? 64 : 46;
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(padX, topY, 34, 4);
  ctx.font = `800 ${isPortrait ? 19 : 20}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(pageTag, padX + 48, topY + 2);
  ctx.strokeStyle = hexToRgba(palette.text, 0.18);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, topY + 28);
  ctx.lineTo(width - padX, topY + 28);
  ctx.stroke();
  ctx.restore();

  if (isPortrait) {
    // Stacked magazine column layout
    const headY = topY + 48;
    const tFit = fitText(ctx, title, width - padX * 2, 62, 34, 2, 900, FONT_DISPLAY);
    const iFit = fitText(ctx, intro, width - padX * 2, 26, 18, 3, 500, FONT_BODY);

    ctx.save();
    ctx.globalAlpha = eHead * (1 - ex);
    ctx.translate(0, lerp(24, 0, eHead) - ex * 18);
    ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    tFit.lines.forEach((ln, i) => ctx.fillText(ln, padX, headY + i * tFit.fontSize * 1.06));
    const introY = headY + tFit.lines.length * tFit.fontSize * 1.06 + 14;
    ctx.font = `500 ${iFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.8);
    iFit.lines.forEach((ln, i) => ctx.fillText(ln, padX, introY + i * iFit.fontSize * 1.28));
    ctx.restore();

    const mainY = headY + tFit.lines.length * tFit.fontSize * 1.06 + iFit.lines.length * iFit.fontSize * 1.28 + 44;
    const remainH = usableH - mainY - 40;
    const mainH = Math.round(remainH * 0.6);
    const mainBox: Box = { x: padX, y: mainY + Math.sin(globalTime * 1.3) * 3, w: width - padX * 2, h: mainH };

    ctx.save();
    ctx.globalAlpha = eMain * (1 - ex);
    ctx.translate(0, lerp(34, 0, eMain));
    drawFrameShell(ctx, mainBox, 18, palette.card, hexToRgba(palette.text, 0.2), light, 0.4);
    drawRawMediaSlot(sctx, scene, 0, { x: mainBox.x + 8, y: mainBox.y + 8, w: mainBox.w - 16, h: mainBox.h - 16 }, 12);
    drawCornerTicks(ctx, mainBox.x - 8, mainBox.y - 8, mainBox.w + 16, mainBox.h + 16, 22, palette.accent, 2.5);
    ctx.restore();

    // Lower split: detail media left + detail copy right
    const subY = mainY + mainH + 34;
    const subH = Math.max(180, usableH - subY - 36);
    const detW = Math.round((width - padX * 2) * 0.56);
    const detBox: Box = { x: padX, y: subY, w: detW, h: subH };

    ctx.save();
    ctx.globalAlpha = eSub * (1 - ex);
    ctx.translate(lerp(-30, 0, eSub), 0);
    drawFrameShell(ctx, detBox, 14, palette.card, hexToRgba(palette.accent, 0.55), light, 0.34);
    drawRawMediaSlot(sctx, scene, 1, { x: detBox.x + 6, y: detBox.y + 6, w: detBox.w - 12, h: detBox.h - 12 }, 10);

    const noteX = detBox.x + detBox.w + 26;
    const noteW = width - padX - noteX;
    ctx.fillStyle = palette.accent;
    ctx.fillRect(noteX, subY + 8, 42, 4);
    const df = fitText(ctx, detailTitle, noteW, 30, 20, 2, 800, FONT_DISPLAY);
    ctx.font = `800 ${df.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    df.lines.forEach((ln, i) => ctx.fillText(ln, noteX, subY + 24 + i * df.fontSize * 1.12));

    const sideY = subY + 24 + df.lines.length * df.fontSize * 1.12 + 16;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(noteX + 2, sideY);
    ctx.lineTo(noteX + 2, Math.min(subY + subH - 12, sideY + 96));
    ctx.stroke();
    const sf = fitText(ctx, sideNote, noteW - 18, 20, 14, 4, 600, FONT_MONO);
    ctx.font = `600 ${sf.fontSize}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.78);
    sf.lines.forEach((ln, i) => ctx.fillText(ln, noteX + 16, sideY + i * sf.fontSize * 1.28));
    ctx.restore();
  } else {
    // 16:9 Editorial double-column magazine spread
    const bodyY = topY + 48;
    const bodyH = usableH - bodyY - 40;
    const leftW = Math.round((width - padX * 2) * 0.42);
    const gap = 52;
    const rightX = padX + leftW + gap;
    const rightW = width - padX - rightX;

    // Left editorial text column + lower inset detail media
    const tFit = fitText(ctx, title, leftW, 60, 32, 3, 900, FONT_DISPLAY);
    const iFit = fitText(ctx, intro, leftW, 24, 17, 3, 500, FONT_BODY);

    ctx.save();
    ctx.globalAlpha = eHead * (1 - ex);
    ctx.translate(lerp(-32, 0, eHead), 0);
    ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    tFit.lines.forEach((ln, i) => ctx.fillText(ln, padX, bodyY + i * tFit.fontSize * 1.06));
    const introY = bodyY + tFit.lines.length * tFit.fontSize * 1.06 + 18;
    ctx.font = `500 ${iFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.8);
    iFit.lines.forEach((ln, i) => ctx.fillText(ln, padX, introY + i * iFit.fontSize * 1.32));
    ctx.restore();

    const detTop = Math.max(
      bodyY + tFit.lines.length * tFit.fontSize * 1.06 + iFit.lines.length * iFit.fontSize * 1.32 + 34,
      bodyY + bodyH * 0.47
    );
    const detH = Math.max(190, bodyY + bodyH - detTop - 54);
    const detBox: Box = { x: padX, y: detTop, w: leftW, h: detH };

    ctx.save();
    ctx.globalAlpha = eSub * (1 - ex);
    ctx.translate(0, lerp(30, 0, eSub));
    ctx.font = `800 18px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(trUpper(detailTitle), padX, detTop - 10, leftW);

    drawFrameShell(ctx, detBox, 16, palette.card, hexToRgba(palette.accent, 0.55), light, 0.36);
    drawRawMediaSlot(sctx, scene, 1, { x: detBox.x + 7, y: detBox.y + 7, w: detBox.w - 14, h: detBox.h - 14 }, 11);

    // Side note strip under detail media
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(padX + 2, detTop + detH + 14);
    ctx.lineTo(padX + 2, detTop + detH + 44);
    ctx.stroke();
    ctx.font = `600 19px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.78);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(sideNote, padX + 16, detTop + detH + 29, leftW - 20);
    ctx.restore();

    // Right tall hero media frame
    const mainBox: Box = { x: rightX, y: bodyY + Math.sin(globalTime * 1.25) * 4, w: rightW, h: bodyH };
    ctx.save();
    ctx.globalAlpha = eMain * (1 - ex);
    ctx.translate(lerp(42, 0, eMain), 0);
    drawFrameShell(ctx, mainBox, 20, palette.card, hexToRgba(palette.text, 0.24), light, 0.44);
    drawRawMediaSlot(sctx, scene, 0, { x: mainBox.x + 10, y: mainBox.y + 10, w: mainBox.w - 20, h: mainBox.h - 20 }, 14);
    drawCornerTicks(ctx, mainBox.x - 10, mainBox.y - 10, mainBox.w + 20, mainBox.h + 20, 28, palette.accent, 2.8);
    ctx.restore();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 33. Top 4 Hızlı Özet Vitrini (4 Medya, #1 Vurgulu)
// ─────────────────────────────────────────────────────────────────────────────
function mediaTop4Showcase(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.24, usableH * 0.42, width * 0.36, palette.accent, light ? 0.1 : 0.16);

  const title = getMediaFieldValue(scene, 'title');
  const items = [
    { rank: '#1', name: getMediaFieldValue(scene, 'name1'), tag: trUpper(getMediaFieldValue(scene, 'tag1')) },
    { rank: '#2', name: getMediaFieldValue(scene, 'name2'), tag: trUpper(getMediaFieldValue(scene, 'tag2')) },
    { rank: '#3', name: getMediaFieldValue(scene, 'name3'), tag: trUpper(getMediaFieldValue(scene, 'tag3')) },
    { rank: '#4', name: getMediaFieldValue(scene, 'name4'), tag: trUpper(getMediaFieldValue(scene, 'tag4')) },
  ];

  const padX = isPortrait ? 44 : 84;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 60 : 42;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 50, 28, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.translate(0, lerp(20, 0, eHead) - ex * 16);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(padX, topY + tFit.fontSize * 0.22, 8, tFit.fontSize * 0.72);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', padX + 24, topY, width - padX * 2 - 24);
  ctx.restore();

  const areaY = topY + tFit.fontSize + (isPortrait ? 34 : 28);
  const areaH = usableH - areaY - (isPortrait ? 36 : 36);
  const areaW = width - padX * 2;
  const gap = isPortrait ? 22 : 26;

  const drawRankCard = (slotIdx: number, box: Box, featured: boolean) => {
    const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.1 + slotIdx * 0.08, 0.48));
    const item = items[slotIdx];
    const footH = featured ? (isPortrait ? 86 : 92) : (isPortrait ? 72 : 66);
    const pad = featured ? 10 : 7;
    const floatY = Math.sin(globalTime * 1.6 + slotIdx * 1.1) * (featured ? 4.5 : 2.5);

    ctx.save();
    ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
    ctx.translate(0, lerp(36, 0, clamp(enter, 0, 1)) + floatY);

    drawFrameShell(
      ctx,
      box,
      featured ? 22 : 16,
      light ? '#FFFFFF' : palette.card,
      featured ? palette.accent : hexToRgba(palette.text, 0.2),
      light,
      featured ? 0.5 : 0.3,
      featured ? 3.4 : 2
    );

    if (featured) {
      drawFrameBorderGlint(ctx, box.x, box.y, box.w, box.h, 22, palette.accent, globalTime, 0.18, 0.9);
    }

    // Media window strictly above footer band (no overlays on image!)
    const mediaBox: Box = {
      x: box.x + pad,
      y: box.y + pad,
      w: box.w - pad * 2,
      h: Math.max(60, box.h - footH - pad),
    };
    drawRawMediaSlot(sctx, scene, slotIdx, mediaBox, featured ? 15 : 11);

    // Footer metadata strictly outside media pixels
    const fy = box.y + box.h - footH;
    const badgeSize = featured ? (isPortrait ? 52 : 58) : (isPortrait ? 42 : 42);
    const bx = box.x + pad + 4;
    const by = fy + (footH - badgeSize) / 2;
    ctx.fillStyle = featured ? palette.accent : hexToRgba(palette.text, light ? 0.1 : 0.12);
    drawRoundedRect(ctx, bx, by, badgeSize, badgeSize, 12);
    ctx.fill();
    ctx.font = `900 ${featured ? 24 : 20}px ${FONT_DISPLAY}`;
    ctx.fillStyle = featured ? getContrastText(palette.accent) : palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.rank, bx + badgeSize / 2, by + badgeSize / 2 + 1);

    const tx = bx + badgeSize + 14;
    const tw = Math.max(60, box.x + box.w - pad - tx - 8);
    ctx.font = `800 ${featured ? (isPortrait ? 30 : 32) : (isPortrait ? 22 : 22)}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(item.name, tx, by + 2, tw);

    ctx.font = `700 ${featured ? 18 : 15}px ${FONT_MONO}`;
    ctx.fillStyle = featured ? palette.accent : hexToRgba(palette.text, 0.72);
    ctx.fillText(item.tag, tx, by + badgeSize - (featured ? 18 : 15), tw);

    ctx.restore();
  };

  if (isPortrait) {
    // Featured wide #1 on top, then #2/#3 side-by-side + #4 wide strip OR 3 stacked clean rows
    const h1 = Math.round(areaH * 0.42);
    drawRankCard(0, { x: padX, y: areaY, w: areaW, h: h1 }, true);
    const remY = areaY + h1 + gap;
    const remH = areaH - h1 - gap;
    const rowH = Math.round((remH - gap) / 2);
    const halfW = (areaW - gap) / 2;
    drawRankCard(1, { x: padX, y: remY, w: halfW, h: rowH }, false);
    drawRankCard(2, { x: padX + halfW + gap, y: remY, w: halfW, h: rowH }, false);
    drawRankCard(3, { x: padX, y: remY + rowH + gap, w: areaW, h: rowH }, false);
  } else {
    // Hero #1 takes left 48%, #2/#3/#4 neatly stacked on right 52%
    const leftW = Math.round(areaW * 0.49);
    const rightX = padX + leftW + gap;
    const rightW = areaW - leftW - gap;
    const rowH = (areaH - gap * 2) / 3;
    drawRankCard(0, { x: padX, y: areaY, w: leftW, h: areaH }, true);
    drawRankCard(1, { x: rightX, y: areaY, w: rightW, h: rowH }, false);
    drawRankCard(2, { x: rightX, y: areaY + rowH + gap, w: rightW, h: rowH }, false);
    drawRankCard(3, { x: rightX, y: areaY + (rowH + gap) * 2, w: rightW, h: rowH }, false);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 34. Soru – Cevap & Kanıt Ekranı (1 Medya)
// ─────────────────────────────────────────────────────────────────────────────
function mediaQAEvidence(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.22, width * 0.45, palette.accent, light ? 0.08 : 0.14);

  const qTag = trUpper(getMediaFieldValue(scene, 'qTag'));
  const qText = getMediaFieldValue(scene, 'qText');
  const ansTitle = trUpper(getMediaFieldValue(scene, 'ansTitle'));
  const subtitle = getMediaFieldValue(scene, 'subtitle');

  const padX = isPortrait ? 48 : 140;
  const eQ = easeOutBackSoft(stageP(phase.enterRaw, 0.0, 0.45));
  const eMedia = easeOutExpo(stageP(phase.enterRaw, 0.16, 0.55));
  const eAns = easeOutQuint(stageP(phase.enterRaw, 0.34, 0.5));
  const ex = easeInOutCubic(phase.exitRaw);

  const cardW = width - padX * 2;
  const qFit = fitText(ctx, qText, cardW - 120, isPortrait ? 38 : 36, 22, 2, 800, FONT_DISPLAY);
  const qCardH = Math.max(isPortrait ? 148 : 128, 66 + qFit.lines.length * qFit.fontSize * 1.18 + 26);
  const qY = isPortrait ? 66 : 44;

  // Question bubble card at top
  ctx.save();
  ctx.globalAlpha = clamp(eQ, 0, 1) * (1 - ex);
  ctx.translate(0, lerp(-28, 0, clamp(eQ, 0, 1)) - ex * 20);
  drawFrameShell(
    ctx,
    { x: padX, y: qY, w: cardW, h: qCardH },
    24,
    light ? '#FFFFFF' : palette.card,
    hexToRgba(palette.accent, 0.55),
    light,
    0.34,
    2.5
  );
  // Subtle chat bubble pointer triangle underneath question card
  ctx.fillStyle = light ? '#FFFFFF' : palette.card;
  ctx.beginPath();
  ctx.moveTo(padX + 64, qY + qCardH - 2);
  ctx.lineTo(padX + 82, qY + qCardH + 18);
  ctx.lineTo(padX + 102, qY + qCardH - 2);
  ctx.closePath();
  ctx.fill();

  drawPill(ctx, qTag, padX + 28, qY + 18, palette.accent, getContrastText(palette.accent), isPortrait ? 17 : 18, 'left');
  ctx.font = `800 ${qFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  qFit.lines.forEach((ln, i) => ctx.fillText(ln, padX + 28, qY + 64 + i * qFit.fontSize * 1.18));

  // Decorative question mark glyph on right side of bubble
  ctx.font = `900 ${Math.round(qCardH * 0.72)}px ${FONT_DISPLAY}`;
  ctx.fillStyle = hexToRgba(palette.accent, 0.14);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', padX + cardW - 28, qY + qCardH / 2 + 4);
  ctx.restore();

  // Answer deck fixed at bottom
  const ansSubFit = fitText(ctx, subtitle, cardW - 60, isPortrait ? 25 : 23, 16, 2, 500, FONT_BODY);
  const ansH = Math.max(isPortrait ? 132 : 112, 62 + ansSubFit.lines.length * ansSubFit.fontSize * 1.25 + 22);
  const ansY = usableH - ansH - (isPortrait ? 40 : 34);

  // Clean evidence media window strictly between question and answer deck
  const mediaTop = qY + qCardH + 34;
  const mediaH = Math.max(200, ansY - mediaTop - 28);
  const floatY = Math.sin(globalTime * 1.45) * 4;
  const mediaBox: Box = { x: padX, y: mediaTop + floatY, w: cardW, h: mediaH };

  ctx.save();
  ctx.globalAlpha = eMedia * (1 - ex);
  ctx.translate(0, lerp(28, 0, eMedia));
  drawFrameShell(ctx, mediaBox, 20, palette.card, hexToRgba(palette.text, 0.24), light, 0.44, 2.4);
  drawRawMediaSlot(sctx, scene, 0, { x: mediaBox.x + 9, y: mediaBox.y + 9, w: mediaBox.w - 18, h: mediaBox.h - 18 }, 14);
  drawCornerTicks(ctx, mediaBox.x - 10, mediaBox.y - 10, mediaBox.w + 20, mediaBox.h + 20, 26, palette.accent, 2.6);
  ctx.restore();

  // Answer deck
  ctx.save();
  ctx.globalAlpha = eAns * (1 - ex);
  ctx.translate(0, lerp(30, 0, eAns));
  drawFrameShell(
    ctx,
    { x: padX, y: ansY, w: cardW, h: ansH },
    20,
    light ? hexToRgba('#FFFFFF', 0.96) : hexToRgba(palette.card, 0.96),
    palette.accent,
    light,
    0.34,
    2.6
  );
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, padX, ansY, 10, ansH, 6);
  ctx.fill();

  ctx.font = `900 ${isPortrait ? 24 : 23}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(ansTitle, padX + 30, ansY + 20, cardW - 56);

  ctx.font = `500 ${ansSubFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ansSubFit.lines.forEach((ln, i) => ctx.fillText(ln, padX + 30, ansY + 58 + i * ansSubFit.fontSize * 1.25));
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 35. Bölüm Özeti & Sonraki Hedef (2 Medya)
// ─────────────────────────────────────────────────────────────────────────────
function mediaChapterProgress(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.25, usableH * 0.55, width * 0.32, '#10B981', light ? 0.08 : 0.14);
  drawDepthPool(ctx, width * 0.75, usableH * 0.55, width * 0.32, palette.accent, light ? 0.08 : 0.14);

  const title = getMediaFieldValue(scene, 'title');
  const doneBadge = trUpper(getMediaFieldValue(scene, 'doneBadge'));
  const nextBadge = trUpper(getMediaFieldValue(scene, 'nextBadge'));
  const doneNote = getMediaFieldValue(scene, 'doneNote');
  const nextNote = getMediaFieldValue(scene, 'nextNote');

  const padX = isPortrait ? 48 : 88;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eLeft = easeOutExpo(stageP(phase.enterRaw, 0.14, 0.52));
  const eArrow = easeOutBackSoft(stageP(phase.enterRaw, 0.32, 0.42));
  const eRight = easeOutExpo(stageP(phase.enterRaw, 0.26, 0.52));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 66 : 48;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 54 : 50, 28, 2, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  tFit.lines.forEach((ln, i) => ctx.fillText(ln, width / 2, topY + i * tFit.fontSize * 1.1));
  ctx.restore();

  const bodyY = topY + Math.max(1, tFit.lines.length) * tFit.fontSize * 1.1 + (isPortrait ? 38 : 34);
  const bodyH = usableH - bodyY - (isPortrait ? 44 : 44);
  const doneColor = '#10B981';

  const drawStepCard = (
    box: Box,
    slotIdx: number,
    badge: string,
    note: string,
    accentCol: string,
    enter: number,
    slideX: number
  ) => {
    const floatY = Math.sin(globalTime * 1.5 + slotIdx * 2) * 3.5;
    const headH = 58;
    const footH = isPortrait ? 68 : 74;
    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(lerp(slideX, 0, enter), floatY);

    drawFrameShell(ctx, box, 22, light ? '#FFFFFF' : palette.card, accentCol, light, 0.42, 2.8);

    // Header badge strictly above media
    drawPill(ctx, badge, box.x + 18, box.y + 12, accentCol, getContrastText(accentCol), isPortrait ? 18 : 19, 'left');

    // Unmodified media slot
    const mBox: Box = {
      x: box.x + 10,
      y: box.y + headH,
      w: box.w - 20,
      h: Math.max(100, box.h - headH - footH),
    };
    drawRawMediaSlot(sctx, scene, slotIdx, mBox, 14);

    // Bottom note strictly below media
    const nf = fitText(ctx, note, box.w - 36, isPortrait ? 24 : 24, 16, 2, 700, FONT_BODY);
    ctx.font = `700 ${nf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lh = nf.fontSize * 1.15;
    const ny = box.y + box.h - footH / 2 - ((nf.lines.length - 1) * lh) / 2;
    nf.lines.forEach((ln, i) => ctx.fillText(ln, box.x + box.w / 2, ny + i * lh));

    ctx.restore();
  };

  if (isPortrait) {
    const gapY = 74;
    const cardH = Math.max(240, (bodyH - gapY) / 2);
    const topBox: Box = { x: padX, y: bodyY, w: width - padX * 2, h: cardH };
    const botBox: Box = { x: padX, y: bodyY + cardH + gapY, w: width - padX * 2, h: cardH };
    drawStepCard(topBox, 0, doneBadge, doneNote, doneColor, eLeft, -40);
    drawStepCard(botBox, 1, nextBadge, nextNote, palette.accent, eRight, 40);

    // Animated downward chevron connector
    const ay = bodyY + cardH + gapY / 2 + Math.sin(globalTime * 4) * 5;
    ctx.save();
    ctx.globalAlpha = clamp(eArrow, 0, 1) * (1 - ex);
    ctx.translate(width / 2, ay);
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = getContrastText(palette.accent);
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-9, -4);
    ctx.lineTo(0, 6);
    ctx.lineTo(9, -4);
    ctx.stroke();
    ctx.restore();
  } else {
    const gapX = 110;
    const cardW = (width - padX * 2 - gapX) / 2;
    const leftBox: Box = { x: padX, y: bodyY, w: cardW, h: bodyH };
    const rightBox: Box = { x: padX + cardW + gapX, y: bodyY, w: cardW, h: bodyH };
    drawStepCard(leftBox, 0, doneBadge, doneNote, doneColor, eLeft, -60);
    drawStepCard(rightBox, 1, nextBadge, nextNote, palette.accent, eRight, 60);

    // Animated right-pointing arrow connector
    const ax = width / 2 + Math.sin(globalTime * 4) * 6;
    const ay = bodyY + bodyH / 2;
    ctx.save();
    ctx.globalAlpha = clamp(eArrow, 0, 1) * (1 - ex);
    ctx.translate(ax, ay);
    ctx.scale(lerp(0.4, 1, eArrow), lerp(0.4, 1, eArrow));
    ctx.shadowColor = hexToRgba(palette.accent, 0.5);
    ctx.shadowBlur = 22;
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, 0, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = getContrastText(palette.accent);
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-10, 0);
    ctx.lineTo(10, 0);
    ctx.moveTo(2, -9);
    ctx.lineTo(11, 0);
    ctx.lineTo(2, 9);
    ctx.stroke();
    ctx.restore();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 36. Tepki Penceresi + 2 Detay Kartı (3 Medya)
// ─────────────────────────────────────────────────────────────────────────────
function mediaReactionPlusTwo(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.3, usableH * 0.5, width * 0.38, palette.accent, light ? 0.08 : 0.14);

  const title = getMediaFieldValue(scene, 'title');
  const mainTag = trUpper(getMediaFieldValue(scene, 'mainTag'));
  const badge1 = trUpper(getMediaFieldValue(scene, 'badge1'));
  const badge2 = trUpper(getMediaFieldValue(scene, 'badge2'));

  const padX = isPortrait ? 44 : 84;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eMain = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.52));
  const eSub1 = easeOutBackSoft(stageP(phase.enterRaw, 0.24, 0.48));
  const eSub2 = easeOutBackSoft(stageP(phase.enterRaw, 0.34, 0.48));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 60 : 42;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 52 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', padX, topY, width - padX * 2);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(padX, topY + tFit.fontSize + 8, 96, 4);
  ctx.restore();

  const areaY = topY + tFit.fontSize + 32;
  const areaH = usableH - areaY - 38;
  const areaW = width - padX * 2;
  const gap = isPortrait ? 22 : 28;
  const tagH = 44;

  const drawTaggedFrame = (box: Box, slotIdx: number, tag: string, primary: boolean, enter: number, idx: number) => {
    const floatY = Math.sin(globalTime * 1.55 + idx * 1.5) * (primary ? 4 : 3);
    ctx.save();
    ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
    ctx.translate(0, lerp(30, 0, clamp(enter, 0, 1)) + floatY);

    drawFrameShell(
      ctx,
      box,
      primary ? 22 : 18,
      light ? '#FFFFFF' : palette.card,
      primary ? palette.accent : hexToRgba(palette.text, 0.24),
      light,
      primary ? 0.48 : 0.34,
      primary ? 3 : 2.2
    );

    // Tag bar strictly outside media
    const dotCol = primary ? '#EF4444' : palette.accent;
    ctx.fillStyle = dotCol;
    ctx.beginPath();
    ctx.arc(box.x + 22, box.y + tagH / 2 + 2, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `800 ${primary ? 18 : 16}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, box.x + 38, box.y + tagH / 2 + 2, box.w - 54);

    const mBox: Box = {
      x: box.x + 8,
      y: box.y + tagH + 4,
      w: box.w - 16,
      h: Math.max(80, box.h - tagH - 12),
    };
    drawRawMediaSlot(sctx, scene, slotIdx, mBox, primary ? 15 : 12);

    ctx.restore();
  };

  if (isPortrait) {
    const mainH = Math.round(areaH * 0.56);
    drawTaggedFrame({ x: padX, y: areaY, w: areaW, h: mainH }, 0, mainTag, true, eMain, 0);
    const subY = areaY + mainH + gap;
    const subH = areaH - mainH - gap;
    const subW = (areaW - gap) / 2;
    drawTaggedFrame({ x: padX, y: subY, w: subW, h: subH }, 1, badge1, false, eSub1, 1);
    drawTaggedFrame({ x: padX + subW + gap, y: subY, w: subW, h: subH }, 2, badge2, false, eSub2, 2);
  } else {
    const mainW = Math.round(areaW * 0.63);
    const subX = padX + mainW + gap;
    const subW = areaW - mainW - gap;
    const subH = (areaH - gap) / 2;
    drawTaggedFrame({ x: padX, y: areaY, w: mainW, h: areaH }, 0, mainTag, true, eMain, 0);
    drawTaggedFrame({ x: subX, y: areaY, w: subW, h: subH }, 1, badge1, false, eSub1, 1);
    drawTaggedFrame({ x: subX, y: areaY + subH + gap, w: subW, h: subH }, 2, badge2, false, eSub2, 2);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 37. Sinemaskop Şerit + Bilgi Paneli (1 Medya)
// ─────────────────────────────────────────────────────────────────────────────
function mediaCinemascopeBar(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.45, width * 0.5, palette.accent, light ? 0.06 : 0.11);

  const chapTag = trUpper(getMediaFieldValue(scene, 'chapTag'));
  const cols = [
    { label: trUpper(getMediaFieldValue(scene, 'lLabel')), val: getMediaFieldValue(scene, 'lVal') },
    { label: trUpper(getMediaFieldValue(scene, 'mLabel')), val: getMediaFieldValue(scene, 'mVal') },
    { label: trUpper(getMediaFieldValue(scene, 'rLabel')), val: getMediaFieldValue(scene, 'rVal') },
  ];

  const padX = isPortrait ? 40 : 72;
  const eBar = easeOutExpo(stageP(phase.enterRaw, 0.0, 0.55));
  const eMedia = easeOutQuint(stageP(phase.enterRaw, 0.1, 0.55));
  const eMeta = easeOutQuint(stageP(phase.enterRaw, 0.3, 0.5));
  const ex = easeInOutCubic(phase.exitRaw);

  // Subtle top corner chapter tag strictly outside cinema frame
  const barTopH = isPortrait ? 96 : 82;
  const barBotH = isPortrait ? 200 : 126;

  // Cinematic letterbox bars (background chrome ONLY — media never darkened!)
  ctx.save();
  ctx.globalAlpha = eBar * (1 - ex);
  ctx.fillStyle = light ? '#0F172A' : '#03050A';
  ctx.fillRect(0, 0, width, barTopH);
  ctx.fillRect(0, usableH - barBotH, width, barBotH);
  // Crisp accent hairlines on bar edges
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, barTopH - 2, width, 2);
  ctx.fillRect(0, usableH - barBotH, width, 2);

  // Top chapter label inside top letterbox bar
  drawPill(ctx, chapTag, padX, (barTopH - 42) / 2, palette.accent, getContrastText(palette.accent), isPortrait ? 18 : 19, 'left');
  ctx.font = `700 ${isPortrait ? 16 : 17}px ${FONT_MONO}`;
  ctx.fillStyle = hexToRgba('#E2E8F0', 0.65);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(isPortrait ? '9:16 • SİNEMA' : '2.39:1 • SİNEMASKOP', width - padX, barTopH / 2);
  ctx.restore();

  // Wide unobstructed cinema media window
  const gap = isPortrait ? 24 : 20;
  const maxMediaH = Math.max(220, usableH - barTopH - barBotH - gap * 2);
  const targetRatio = isPortrait ? 16 / 10 : 2.25;
  let mW = width - padX * 2;
  let mH = Math.min(maxMediaH, mW / targetRatio);
  if (mH < maxMediaH && !isPortrait) {
    mH = Math.min(maxMediaH, mW / 2.05);
  }
  const mY = barTopH + (usableH - barTopH - barBotH - mH) / 2 + Math.sin(globalTime * 1.15) * 3;
  const mBox: Box = { x: padX, y: mY, w: mW, h: mH };

  ctx.save();
  ctx.globalAlpha = eMedia * (1 - ex);
  ctx.scale(1, 1);
  drawFrameShell(ctx, mBox, 12, '#05070C', hexToRgba('#FFFFFF', 0.2), light, 0.55, 2);
  drawRawMediaSlot(sctx, scene, 0, { x: mBox.x + 2, y: mBox.y + 2, w: mBox.w - 4, h: mBox.h - 4 }, 10);
  drawCornerTicks(ctx, mBox.x - 10, mBox.y - 10, mBox.w + 20, mBox.h + 20, 22, palette.accent, 2.4);
  ctx.restore();

  // 3-column metadata panel inside bottom bar
  ctx.save();
  ctx.globalAlpha = eMeta * (1 - ex);
  ctx.translate(0, lerp(18, 0, eMeta));
  const metaY = usableH - barBotH;
  const panelW = width - padX * 2;
  const colW = panelW / 3;

  cols.forEach((col, i) => {
    const cx = padX + colW * i + colW / 2;
    if (i > 0) {
      ctx.strokeStyle = hexToRgba('#FFFFFF', 0.16);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(padX + colW * i, metaY + 26);
      ctx.lineTo(padX + colW * i, usableH - 26);
      ctx.stroke();
    }
    ctx.font = `800 ${isPortrait ? 16 : 17}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(col.label, cx, metaY + barBotH * 0.34, colW - 22);

    ctx.font = `900 ${isPortrait ? 28 : 34}px ${FONT_DISPLAY}`;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(col.val, cx, metaY + barBotH * 0.66, colW - 22);
  });
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 38. Yama / Güncelleme İnceleme Ekranı (2 Medya)
// ─────────────────────────────────────────────────────────────────────────────
function mediaPatchReview(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.72, usableH * 0.48, width * 0.36, '#10B981', light ? 0.08 : 0.14);

  const title = getMediaFieldValue(scene, 'title');
  const oldLabel = trUpper(getMediaFieldValue(scene, 'oldLabel'));
  const newLabel = trUpper(getMediaFieldValue(scene, 'newLabel'));
  const oldDesc = getMediaFieldValue(scene, 'oldDesc');
  const newDesc = getMediaFieldValue(scene, 'newDesc');
  const subtitle = getMediaFieldValue(scene, 'subtitle');

  const padX = isPortrait ? 44 : 84;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eOld = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.52));
  const eNew = easeOutExpo(stageP(phase.enterRaw, 0.22, 0.52));
  const eFoot = easeOutQuint(stageP(phase.enterRaw, 0.34, 0.5));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 58 : 42;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 50 : 48, 28, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const footH = isPortrait ? 86 : 72;
  const footY = usableH - footH - (isPortrait ? 34 : 32);
  const bodyY = topY + tFit.fontSize + (isPortrait ? 28 : 26);
  const bodyH = Math.max(220, footY - bodyY - 26);

  const oldCol = '#F59E0B';
  const newCol = '#10B981';

  const drawPatchCard = (box: Box, slotIdx: number, badge: string, desc: string, col: string, enter: number, slide: number) => {
    const headH = 54;
    const descH = 60;
    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(lerp(slide, 0, enter), 0);

    drawFrameShell(ctx, box, 18, light ? '#FFFFFF' : palette.card, hexToRgba(col, 0.72), light, 0.4, 2.6);
    drawPill(ctx, badge, box.x + 16, box.y + 10, col, getContrastText(col), isPortrait ? 17 : 18, 'left');

    const mBox: Box = { x: box.x + 8, y: box.y + headH, w: box.w - 16, h: Math.max(80, box.h - headH - descH) };
    drawRawMediaSlot(sctx, scene, slotIdx, mBox, 12);

    ctx.font = `700 ${isPortrait ? 20 : 21}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(desc, box.x + box.w / 2, box.y + box.h - descH / 2, box.w - 28);
    ctx.restore();
  };

  if (isPortrait) {
    const gap = 28;
    const cardH = (bodyH - gap) / 2;
    drawPatchCard({ x: padX, y: bodyY, w: width - padX * 2, h: cardH }, 0, oldLabel, oldDesc, oldCol, eOld, -42);
    drawPatchCard({ x: padX, y: bodyY + cardH + gap, w: width - padX * 2, h: cardH }, 1, newLabel, newDesc, newCol, eNew, 42);
  } else {
    const gap = 42;
    const cardW = (width - padX * 2 - gap) / 2;
    drawPatchCard({ x: padX, y: bodyY, w: cardW, h: bodyH }, 0, oldLabel, oldDesc, oldCol, eOld, -56);
    drawPatchCard({ x: padX + cardW + gap, y: bodyY, w: cardW, h: bodyH }, 1, newLabel, newDesc, newCol, eNew, 56);

    // Animated vertical divider beam between old and new panels
    const pulse = 0.65 + 0.35 * Math.sin(globalTime * 4.2);
    ctx.save();
    ctx.globalAlpha = Math.min(eOld, eNew) * (1 - ex);
    ctx.strokeStyle = hexToRgba(palette.accent, pulse);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(width / 2, bodyY + 24);
    ctx.lineTo(width / 2, bodyY + bodyH - 24);
    ctx.stroke();
    ctx.restore();
  }

  // Bottom "Ne Değişti?" summary banner
  ctx.save();
  ctx.globalAlpha = eFoot * (1 - ex);
  ctx.translate(0, lerp(20, 0, eFoot));
  const footBox: Box = { x: padX, y: footY, w: width - padX * 2, h: footH };
  drawFrameShell(ctx, footBox, 16, palette.accent, palette.accent, light, 0.34, 0);
  const sf = fitText(ctx, subtitle, footBox.w - 48, isPortrait ? 24 : 26, 16, 2, 800, FONT_DISPLAY);
  ctx.font = `800 ${sf.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = sf.fontSize * 1.15;
  const sy = footBox.y + footBox.h / 2 - ((sf.lines.length - 1) * lh) / 2;
  sf.lines.forEach((ln, i) => ctx.fillText(ln, width / 2, sy + i * lh));
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 39. 3'lü Hareketli Albüm Masası (3 Medya)
// ─────────────────────────────────────────────────────────────────────────────
function mediaPolaroidAlbumDesk(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.5, width * 0.48, palette.accent, light ? 0.08 : 0.13);

  const title = getMediaFieldValue(scene, 'title');
  const caps = [
    getMediaFieldValue(scene, 'cap1'),
    getMediaFieldValue(scene, 'cap2'),
    getMediaFieldValue(scene, 'cap3'),
  ];
  const datePlace = trUpper(getMediaFieldValue(scene, 'datePlace'));

  const padX = isPortrait ? 44 : 76;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eFoot = easeOutQuint(stageP(phase.enterRaw, 0.4, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 60 : 44;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 58 : 54, 30, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const drawPolaroid = (cx: number, cy: number, pw: number, ph: number, baseAngle: number, slotIdx: number, cap: string) => {
    const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.12 + slotIdx * 0.1, 0.5));
    const sway = Math.sin(globalTime * 1.3 + slotIdx * 1.8) * 0.018;
    const floatY = Math.cos(globalTime * 1.45 + slotIdx * 1.3) * 6;
    const sidePad = Math.max(12, Math.round(pw * 0.05));
    const bottomMargin = Math.max(58, Math.round(ph * 0.18));

    ctx.save();
    ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
    ctx.translate(cx, cy + lerp(-55, 0, clamp(enter, 0, 1)) + floatY);
    ctx.rotate(baseAngle + sway + lerp(0.14 * (slotIdx - 1), 0, clamp(enter, 0, 1)));
    ctx.scale(lerp(0.85, 1, clamp(enter, 0, 1)), lerp(0.85, 1, clamp(enter, 0, 1)));

    // Clean warm-white album print backing
    const cardBox: Box = { x: -pw / 2, y: -ph / 2, w: pw, h: ph };
    ctx.save();
    ctx.shadowColor = light ? 'rgba(15,23,42,0.22)' : 'rgba(0,0,0,0.58)';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = '#F8FAFC';
    drawRoundedRect(ctx, cardBox.x, cardBox.y, cardBox.w, cardBox.h, 8);
    ctx.fill();
    ctx.restore();

    // Small decorative tape strip on top edge ONLY (never on photo pixels)
    ctx.fillStyle = hexToRgba(palette.accent, 0.78);
    ctx.fillRect(-38, cardBox.y - 12, 76, 22);

    // Unmodified photo inside print margin
    const mBox: Box = {
      x: cardBox.x + sidePad,
      y: cardBox.y + sidePad,
      w: pw - sidePad * 2,
      h: ph - sidePad - bottomMargin,
    };
    drawRawMediaSlot(sctx, scene, slotIdx, mBox, 4);

    // Caption inside white bottom polaroid border
    ctx.font = `italic 700 ${isPortrait ? 24 : 23}px ${FONT_BODY}`;
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cap, 0, cardBox.y + ph - bottomMargin / 2, pw - sidePad * 2);

    ctx.restore();
  };

  if (isPortrait) {
    const midY = usableH * 0.49;
    drawPolaroid(width * 0.34, midY - 210, 440, 460, -0.075, 0, caps[0]);
    drawPolaroid(width * 0.66, midY + 10, 440, 460, 0.068, 1, caps[1]);
    drawPolaroid(width * 0.46, midY + 250, 470, 470, -0.03, 2, caps[2]);
  } else {
    const cy = usableH * 0.51;
    const pw = Math.min(480, (width - padX * 2) * 0.31);
    const ph = Math.min(540, usableH * 0.58);
    drawPolaroid(width * 0.22, cy + 16, pw, ph, -0.07, 0, caps[0]);
    drawPolaroid(width * 0.5, cy - 18, pw * 1.06, ph * 1.05, 0.015, 1, caps[1]);
    drawPolaroid(width * 0.78, cy + 18, pw, ph, 0.065, 2, caps[2]);
  }

  // Bottom date/location stamp
  ctx.save();
  ctx.globalAlpha = eFoot * (1 - ex);
  drawPill(
    ctx,
    datePlace,
    width / 2,
    usableH - (isPortrait ? 86 : 74),
    light ? '#FFFFFF' : palette.card,
    palette.text,
    isPortrait ? 19 : 20,
    'center',
    hexToRgba(palette.accent, 0.65)
  );
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 40. Büyük Final Kolajı (4 Medya + Merkez Başlık)
// ─────────────────────────────────────────────────────────────────────────────
function mediaGrandFinaleCollage(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.5, width * 0.42, palette.accent, light ? 0.1 : 0.18);

  const title = getMediaFieldValue(scene, 'title');
  const subtitle = getMediaFieldValue(scene, 'subtitle');
  const channelTag = trUpper(getMediaFieldValue(scene, 'channelTag'));

  const pad = isPortrait ? 32 : 46;
  const gap = isPortrait ? 20 : 24;
  const colW = (width - pad * 2 - gap) / 2;
  const rowH = (usableH - pad * 2 - gap) / 2;

  const corners: Box[] = [
    { x: pad, y: pad, w: colW, h: rowH },
    { x: pad + colW + gap, y: pad, w: colW, h: rowH },
    { x: pad, y: pad + rowH + gap, w: colW, h: rowH },
    { x: pad + colW + gap, y: pad + rowH + gap, w: colW, h: rowH },
  ];

  const ex = easeInOutCubic(phase.exitRaw);

  corners.forEach((box, idx) => {
    const enter = easeOutExpo(stageP(phase.enterRaw, idx * 0.07, 0.52));
    const dx = (idx % 2 === 0 ? -1 : 1) * lerp(48, 0, enter);
    const dy = (idx < 2 ? -1 : 1) * lerp(36, 0, enter);
    const floatY = Math.sin(globalTime * 1.4 + idx * 1.55) * 3;

    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(dx, dy + floatY);
    drawFrameShell(ctx, box, 20, palette.card, hexToRgba(palette.accent, 0.45), light, 0.4, 2.4);
    drawRawMediaSlot(sctx, scene, idx, { x: box.x + 8, y: box.y + 8, w: box.w - 16, h: box.h - 16 }, 14);
    ctx.restore();
  });

  // Sculpted central finale emblem (sits on top of center cross gutter with clean crisp frame)
  const eCenter = easeOutBackSoft(stageP(phase.enterRaw, 0.28, 0.5));
  const embW = isPortrait ? Math.min(width - 108, 720) : 700;
  const embH = isPortrait ? 250 : 244;
  const embX = (width - embW) / 2;
  const embY = (usableH - embH) / 2;
  const breath = 1 + 0.015 * Math.sin(globalTime * 2.4);

  ctx.save();
  ctx.globalAlpha = clamp(eCenter, 0, 1) * (1 - ex);
  ctx.translate(width / 2, usableH / 2);
  ctx.scale(lerp(0.65, 1, clamp(eCenter, 0, 1)) * breath, lerp(0.65, 1, clamp(eCenter, 0, 1)) * breath);
  ctx.translate(-width / 2, -usableH / 2);

  drawFrameShell(
    ctx,
    { x: embX, y: embY, w: embW, h: embH },
    28,
    light ? '#FFFFFF' : palette.card,
    palette.accent,
    light,
    0.65,
    4
  );
  drawFrameBorderGlint(ctx, embX, embY, embW, embH, 28, palette.accent, globalTime, 0.2, 0.92);

  // Channel tag pill centered along top border of emblem
  drawPill(ctx, channelTag, width / 2, embY - 22, palette.accent, getContrastText(palette.accent), isPortrait ? 18 : 19, 'center');

  const tFit = fitText(ctx, title, embW - 64, isPortrait ? 66 : 70, 34, 2, 900, FONT_DISPLAY);
  const sFit = fitText(ctx, subtitle, embW - 72, isPortrait ? 24 : 25, 16, 2, 600, FONT_BODY);
  const totalTextH = tFit.lines.length * tFit.fontSize * 1.06 + (sFit.lines.length ? 14 + sFit.lines.length * sFit.fontSize * 1.2 : 0);
  const startY = embY + (embH - totalTextH) / 2 + 8;

  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  tFit.lines.forEach((ln, i) => ctx.fillText(ln, width / 2, startY + i * tFit.fontSize * 1.06));

  if (sFit.lines.length) {
    const sy = startY + tFit.lines.length * tFit.fontSize * 1.06 + 14;
    ctx.font = `600 ${sFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.82);
    sFit.lines.forEach((ln, i) => ctx.fillText(ln, width / 2, sy + i * sFit.fontSize * 1.2));
  }

  ctx.restore();
}

export function renderMediaStudioTemplate(
  id: number,
  scene: MediaScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 31:
      mediaDualPhones(scene, sctx);
      break;
    case 32:
      mediaEditorialSpread(scene, sctx);
      break;
    case 33:
      mediaTop4Showcase(scene, sctx);
      break;
    case 34:
      mediaQAEvidence(scene, sctx);
      break;
    case 35:
      mediaChapterProgress(scene, sctx);
      break;
    case 36:
      mediaReactionPlusTwo(scene, sctx);
      break;
    case 37:
      mediaCinemascopeBar(scene, sctx);
      break;
    case 38:
      mediaPatchReview(scene, sctx);
      break;
    case 39:
      mediaPolaroidAlbumDesk(scene, sctx);
      break;
    case 40:
    default:
      mediaGrandFinaleCollage(scene, sctx);
      break;
  }
}
