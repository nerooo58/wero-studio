import {
  THUMBNAIL_HEIGHT,
  THUMBNAIL_JPEG_QUALITY_LADDER,
  THUMBNAIL_WIDTH,
  ThumbnailDraftState,
  ThumbnailExportFormat,
  ThumbnailTemplateSpec,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  fitThumbnailTextLines,
  getContrastingTextColor,
  getThumbnailTemplateById,
  sanitizeThumbnailText,
} from './templates';
import { isDrawableSource } from '../engine/canvasHelpers';

export type LoadedThumbnailMediaMap = Record<string, HTMLImageElement | null>;

const DISPLAY_FONT = '"Plus Jakarta Sans", "Arial Black", system-ui, sans-serif';

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * Draws an original user photo or video frame edge-to-edge (object-cover).
 * STRICT RULE: Never applies ctx.filter, color tint, saturation, or destructive edits.
 */
function drawCleanCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
  emptyLabel?: string
): void {
  if (img && isDrawableSource(img) && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const sw = img.naturalWidth;
    const sh = img.naturalHeight;
    const scale = Math.max(w / sw, h / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = x + (w - dw) / 2;
    const dy = y + (h - dh) / 2;
    ctx.drawImage(img, dx, dy, dw, dh);
    return;
  }

  // Minimal clean dark studio canvas only when a media slot is still empty
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#131720');
  g.addColorStop(1, '#090B10');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);

  if (emptyLabel) {
    ctx.save();
    ctx.fillStyle = 'rgba(226,232,240,0.28)';
    ctx.font = `700 22px ${DISPLAY_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emptyLabel, x + w / 2, y + h / 2);
    ctx.restore();
  }
}

/**
 * Draws the optional transparent PNG foreground character / mascot / logo cleanly,
 * preserving natural aspect ratio and original colors with only a subtle depth shadow.
 */
function drawOptionalForegroundPng(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null | undefined,
  tpl: ThumbnailTemplateSpec
): void {
  if (!img || !isDrawableSource(img) || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;

  const bx = tpl.foreground.box.x * THUMBNAIL_WIDTH;
  const by = tpl.foreground.box.y * THUMBNAIL_HEIGHT;
  const bw = tpl.foreground.box.w * THUMBNAIL_WIDTH;
  const bh = tpl.foreground.box.h * THUMBNAIL_HEIGHT;

  const scale = Math.min(bw / img.naturalWidth, bh / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;

  let dx = bx + (bw - dw) / 2;
  if (tpl.foreground.anchor === 'left') dx = bx;
  else if (tpl.foreground.anchor === 'right') dx = bx + (bw - dw);
  // Anchor bottom cleanly so characters stand grounded on the bottom edge of the thumbnail
  const dy = by + (bh - dh);

  ctx.save();
  ctx.filter = 'none';
  ctx.shadowColor = 'rgba(0,0,0,0.62)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}

/** Very subtle natural gradient scrim placed ONLY under text area for crisp readability */
function drawSoftEdgeScrim(
  ctx: CanvasRenderingContext2D,
  edge: 'top' | 'bottom' | 'left' | 'right' | 'topLeft' | 'topRight' | 'bottomLeft',
  strength = 0.62
): void {
  const W = THUMBNAIL_WIDTH;
  const H = THUMBNAIL_HEIGHT;
  ctx.save();
  let grad: CanvasGradient;
  if (edge === 'top') {
    grad = ctx.createLinearGradient(0, 0, 0, H * 0.52);
    grad.addColorStop(0, `rgba(0,0,0,${strength})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H * 0.52);
  } else if (edge === 'bottom') {
    grad = ctx.createLinearGradient(0, H * 0.44, 0, H);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${strength})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, H * 0.44, W, H * 0.56);
  } else if (edge === 'left') {
    grad = ctx.createLinearGradient(0, 0, W * 0.62, 0);
    grad.addColorStop(0, `rgba(0,0,0,${strength})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W * 0.62, H);
  } else if (edge === 'right') {
    grad = ctx.createLinearGradient(W, 0, W * 0.38, 0);
    grad.addColorStop(0, `rgba(0,0,0,${strength})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(W * 0.38, 0, W * 0.62, H);
  } else if (edge === 'topLeft') {
    grad = ctx.createRadialGradient(180, 120, 40, 260, 160, 680);
    grad.addColorStop(0, `rgba(0,0,0,${strength})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  } else if (edge === 'topRight') {
    grad = ctx.createRadialGradient(W - 180, 120, 40, W - 260, 160, 680);
    grad.addColorStop(0, `rgba(0,0,0,${strength})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  } else {
    grad = ctx.createRadialGradient(200, H - 100, 40, 240, H - 140, 660);
    grad.addColorStop(0, `rgba(0,0,0,${strength})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

function drawRadialFocusVignette(ctx: CanvasRenderingContext2D, strength = 0.68): void {
  const W = THUMBNAIL_WIDTH;
  const H = THUMBNAIL_HEIGHT;
  ctx.save();
  const g = ctx.createRadialGradient(W / 2, H * 0.56, H * 0.24, W / 2, H * 0.52, W * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.65, `rgba(0,0,0,${(strength * 0.42).toFixed(2)})`);
  g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function drawHeavyDisplayLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  fillColor: string,
  align: CanvasTextAlign,
  strokeWidth?: number,
  shadowBlur = 22
): void {
  ctx.save();
  ctx.font = `900 ${fontSize}px ${DISPLAY_FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const sw = strokeWidth ?? Math.max(10, Math.round(fontSize * 0.145));
  ctx.shadowColor = 'rgba(0,0,0,0.88)';
  ctx.shadowBlur = shadowBlur;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = Math.round(fontSize * 0.08);
  ctx.strokeStyle = '#050608';
  ctx.lineWidth = sw;
  ctx.strokeText(text, x, y);

  ctx.shadowColor = 'transparent';
  ctx.fillStyle = fillColor;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawFittedViralBlock(
  ctx: CanvasRenderingContext2D,
  opts: {
    primary: string;
    accent?: string;
    accentColor: string;
    x: number;
    y: number;
    maxWidth: number;
    maxHeight: number;
    maxFontSize: number;
    minFontSize?: number;
    align?: CanvasTextAlign;
    accentStrip?: boolean;
    /** Force inline on single line when both fit comfortably */
    inlineWhenShort?: boolean;
    primaryColor?: string;
    strokeScale?: number;
    valign?: 'top' | 'middle' | 'bottom';
  }
): void {
  const p = sanitizeThumbnailText(opts.primary, 48).toLocaleUpperCase('tr-TR');
  const a = sanitizeThumbnailText(opts.accent ?? '', 36).toLocaleUpperCase('tr-TR');
  if (!p && !a) return;

  const align = opts.align ?? 'left';
  const anchorX =
    align === 'center' ? opts.x + opts.maxWidth / 2 : align === 'right' ? opts.x + opts.maxWidth : opts.x;

  const measure = (s: string, size: number) => {
    ctx.font = `900 ${size}px ${DISPLAY_FONT}`;
    return ctx.measureText(s).width;
  };

  // Optional single-line inline dual-color mode (for Üst Orta İki Renk / Alt Orta İki Renk)
  if (opts.inlineWhenShort && p && a && !opts.accentStrip) {
    const combined = `${p} ${a}`;
    const fitInline = fitThumbnailTextLines({
      text: combined,
      maxWidth: opts.maxWidth,
      maxHeight: opts.maxHeight,
      maxFontSize: opts.maxFontSize,
      minFontSize: opts.minFontSize ?? 52,
      maxLines: 1,
      measureTextWidth: measure,
      lineHeightFactor: 0.96,
    });
    if (fitInline.lines.length === 1 && measure(combined, fitInline.fontSize) <= opts.maxWidth) {
      const fs = fitInline.fontSize;
      const spaceW = measure(' ', fs);
      const pw = measure(p, fs);
      const aw = measure(a, fs);
      const totalW = pw + spaceW + aw;
      const startX =
        align === 'center' ? anchorX - totalW / 2 : align === 'right' ? anchorX - totalW : anchorX;
      const ly =
        opts.valign === 'bottom'
          ? opts.y + opts.maxHeight - fs * 0.98
          : opts.valign === 'middle'
            ? opts.y + (opts.maxHeight - fs * 0.98) / 2
            : opts.y;
      const sw = Math.max(10, Math.round(fs * (opts.strokeScale ?? 0.145)));
      drawHeavyDisplayLine(ctx, p, startX, ly, fs, opts.primaryColor ?? '#FFFFFF', 'left', sw);
      drawHeavyDisplayLine(ctx, a, startX + pw + spaceW, ly, fs, opts.accentColor, 'left', sw);
      return;
    }
  }

  // Two-part stacked mode: Primary (White) above Accent (Colored or Solid Strip)
  const pMaxLines = a ? 2 : 2;
  const pFit = fitThumbnailTextLines({
    text: p,
    maxWidth: opts.maxWidth,
    maxHeight: a ? opts.maxHeight * 0.56 : opts.maxHeight,
    maxFontSize: opts.maxFontSize,
    minFontSize: opts.minFontSize ?? 44,
    maxLines: pMaxLines,
    measureTextWidth: measure,
    lineHeightFactor: 0.94,
  });

  const aFit = fitThumbnailTextLines({
    text: a,
    maxWidth: opts.accentStrip ? Math.max(120, opts.maxWidth - 44) : opts.maxWidth,
    maxHeight: p ? opts.maxHeight * 0.44 : opts.maxHeight,
    maxFontSize: opts.accentStrip
      ? Math.round(Math.min(opts.maxFontSize * 0.82, pFit.fontSize * 0.9))
      : Math.round(opts.maxFontSize),
    minFontSize: opts.minFontSize ?? 42,
    maxLines: 1,
    measureTextWidth: measure,
    lineHeightFactor: 0.95,
  });

  const sharedSize =
    !opts.accentStrip && p && a
      ? Math.min(pFit.fontSize, Math.max(aFit.fontSize, Math.round(pFit.fontSize * 0.86)))
      : pFit.fontSize;

  const pSize = p ? (opts.accentStrip ? pFit.fontSize : Math.min(pFit.fontSize, sharedSize + 10)) : 0;
  const aSize = a ? aFit.fontSize : 0;
  const pLineH = Math.round(pSize * 0.94);
  const stripPadY = opts.accentStrip ? 14 : 0;
  const aBlockH = a ? Math.round(aSize * 0.96) + stripPadY * 2 : 0;
  const gap = p && a ? (opts.accentStrip ? 12 : 4) : 0;
  const totalH = pFit.lines.length * pLineH + gap + aBlockH;

  let curY = opts.y;
  if (opts.valign === 'bottom') curY = opts.y + opts.maxHeight - totalH;
  else if (opts.valign === 'middle') curY = opts.y + (opts.maxHeight - totalH) / 2;

  for (const line of pFit.lines) {
    const sw = Math.max(10, Math.round(pSize * (opts.strokeScale ?? 0.145)));
    drawHeavyDisplayLine(ctx, line, anchorX, curY, pSize, opts.primaryColor ?? '#FFFFFF', align, sw);
    curY += pLineH;
  }

  if (a) {
    curY += gap;
    const accentLine = aFit.lines[0] ?? a;
    if (opts.accentStrip) {
      ctx.save();
      ctx.font = `900 ${aSize}px ${DISPLAY_FONT}`;
      const tw = ctx.measureText(accentLine).width;
      const swRect = Math.min(opts.maxWidth, tw + 44);
      const shRect = Math.round(aSize * 0.98) + stripPadY * 2;
      const sx =
        align === 'center' ? anchorX - swRect / 2 : align === 'right' ? anchorX - swRect : anchorX;
      ctx.shadowColor = 'rgba(0,0,0,0.72)';
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 8;
      roundedRectPath(ctx, sx, curY, swRect, shRect, 10);
      ctx.fillStyle = opts.accentColor;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = getContrastingTextColor(opts.accentColor);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(accentLine, sx + swRect / 2, curY + shRect / 2 + 2);
      ctx.restore();
    } else {
      const sw = Math.max(10, Math.round(aSize * (opts.strokeScale ?? 0.145)));
      drawHeavyDisplayLine(ctx, accentLine, anchorX, curY, aSize, opts.accentColor, align, sw);
    }
  }
}

function drawTiltedTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bgColor: string,
  angleDeg = -5
): void {
  const clean = sanitizeThumbnailText(text, 16).toLocaleUpperCase('tr-TR');
  if (!clean) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.font = `900 38px ${DISPLAY_FONT}`;
  const tw = ctx.measureText(clean).width;
  const w = Math.max(130, tw + 46);
  const h = 64;
  ctx.shadowColor = 'rgba(0,0,0,0.72)';
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 6;
  roundedRectPath(ctx, -w / 2, -h / 2, w, h, 8);
  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = getContrastingTextColor(bgColor);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, 0, 2);
  ctx.restore();
}

function drawSafeAreaGuide(ctx: CanvasRenderingContext2D): void {
  const W = THUMBNAIL_WIDTH;
  const H = THUMBNAIL_HEIGHT;
  ctx.save();
  ctx.setLineDash([10, 8]);
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.52)';
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, W - 40, H - 40);

  const bx = W - 216;
  const by = H - 78;
  const bw = 192;
  const bh = 54;
  ctx.setLineDash([]);
  roundedRectPath(ctx, bx, by, bw, bh, 10);
  ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(248, 113, 113, 0.9)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 18px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SÜRE ALANI', bx + bw / 2, by + bh / 2);
  ctx.restore();
}

function drawBgSlot(
  ctx: CanvasRenderingContext2D,
  tpl: ThumbnailTemplateSpec,
  slotId: string,
  mediaMap: LoadedThumbnailMediaMap
): void {
  const slot = tpl.slots.find((s) => s.id === slotId);
  if (!slot) return;
  const x = Math.round(slot.rect.x * THUMBNAIL_WIDTH);
  const y = Math.round(slot.rect.y * THUMBNAIL_HEIGHT);
  const w = Math.round(slot.rect.w * THUMBNAIL_WIDTH);
  const h = Math.round(slot.rect.h * THUMBNAIL_HEIGHT);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  drawCleanCoverImage(ctx, mediaMap[slotId], x, y, w, h, slot.label);
  ctx.restore();
}

export function renderThumbnailToCanvas(
  ctx: CanvasRenderingContext2D,
  state: ThumbnailDraftState,
  mediaMap: LoadedThumbnailMediaMap,
  options?: { includeSafeArea?: boolean }
): void {
  const W = THUMBNAIL_WIDTH;
  const H = THUMBNAIL_HEIGHT;
  const tpl = getThumbnailTemplateById(state.templateId);
  const accent = state.accentColor || tpl.defaultAccentColor;
  const title = sanitizeThumbnailText(state.title, 48);
  const accentText = sanitizeThumbnailText(state.accentText, 36);
  const fgImg = mediaMap.__fg;

  ctx.save();
  ctx.filter = 'none';
  ctx.fillStyle = '#08090B';
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  switch (tpl.id) {
    // 1. Sol Üst Dev 2 Satır (Beyaz + Sarı vurgu)
    case 'tl_two_line_yellow': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'topLeft', 0.58);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 46,
        y: 38,
        maxWidth: 740,
        maxHeight: 330,
        maxFontSize: 132,
        minFontSize: 54,
      });
      break;
    }

    // 2. Sol Üst Dev 2 Satır (Beyaz + Kırmızı vurgu şeridi)
    case 'tl_two_line_red_strip': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'topLeft', 0.62);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        accentStrip: true,
        x: 46,
        y: 42,
        maxWidth: 790,
        maxHeight: 340,
        maxFontSize: 112,
        minFontSize: 48,
      });
      break;
    }

    // 3. Sol Üst Dev Soru Başlığı (Beyaz)
    case 'tl_question_hero': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'left', 0.56);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 48,
        y: 46,
        maxWidth: 700,
        maxHeight: 380,
        maxFontSize: 140,
        minFontSize: 58,
      });
      break;
    }

    // 4. Üst Orta Dev Tek Satır (Beyaz)
    case 'tc_single_line': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'top', 0.64);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: [title, accentText].filter(Boolean).join(' '),
        accentColor: accent,
        x: 48,
        y: 34,
        maxWidth: W - 96,
        maxHeight: 195,
        maxFontSize: 132,
        minFontSize: 52,
        align: 'center',
      });
      break;
    }

    // 5. Üst Orta İki Renk Dev Başlık
    case 'tc_two_color': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'top', 0.62);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 48,
        y: 30,
        maxWidth: W - 96,
        maxHeight: 220,
        maxFontSize: 132,
        minFontSize: 54,
        align: 'center',
        inlineWhenShort: true,
      });
      break;
    }

    // 6. Üst Tam Şerit Sarı Bant (Siyah kalın yazı) + altta 2 medya VS
    case 'top_yellow_banner_vs': {
      drawBgSlot(ctx, tpl, 'left', mediaMap);
      drawBgSlot(ctx, tpl, 'right', mediaMap);
      // Clean thin center seam
      ctx.fillStyle = '#08090B';
      ctx.fillRect(W / 2 - 4, Math.round(H * 0.19), 8, Math.round(H * 0.81));

      drawOptionalForegroundPng(ctx, fgImg, tpl);

      // Full-width top solid accent strip with thick dark text
      const barH = Math.round(H * 0.19);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, W, barH);
      const bannerText = [title, accentText].filter(Boolean).join(' ').toLocaleUpperCase('tr-TR');
      if (bannerText) {
        const fit = fitThumbnailTextLines({
          text: bannerText,
          maxWidth: W - 80,
          maxHeight: barH - 22,
          maxFontSize: 96,
          minFontSize: 40,
          maxLines: 1,
          measureTextWidth: (s, size) => {
            ctx.font = `900 ${size}px ${DISPLAY_FONT}`;
            return ctx.measureText(s).width;
          },
        });
        ctx.save();
        ctx.font = `900 ${fit.fontSize}px ${DISPLAY_FONT}`;
        ctx.fillStyle = getContrastingTextColor(accent);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fit.lines[0] ?? bannerText, W / 2, barH / 2 + 2);
        ctx.restore();
      }
      break;
    }

    // 7. Sağ Üst Keskin Başlık (Beyaz)
    case 'tr_sharp_white': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'topRight', 0.6);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: W - 760,
        y: 42,
        maxWidth: 712,
        maxHeight: 330,
        maxFontSize: 132,
        minFontSize: 54,
        align: 'right',
      });
      break;
    }

    // 8. Sağ Üst İki Renk Başlık
    case 'tr_two_color': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'topRight', 0.62);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: W - 780,
        y: 40,
        maxWidth: 732,
        maxHeight: 320,
        maxFontSize: 126,
        minFontSize: 52,
        align: 'right',
      });
      break;
    }

    // 9. Alt Orta Dev İki Renk Başlık
    case 'bc_two_color': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'bottom', 0.68);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 56,
        y: H - 270,
        maxWidth: W - 112,
        maxHeight: 224,
        maxFontSize: 132,
        minFontSize: 54,
        align: 'center',
        valign: 'bottom',
        inlineWhenShort: true,
      });
      break;
    }

    // 10. Alt Sol Büyük Başlık + Sol Üst Eğik Sarı Etiket
    case 'bl_title_tilted_tag': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'bottomLeft', 0.66);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      const tagLabel = state.tag.trim() || 'PART 2';
      drawTiltedTag(ctx, tagLabel, 142, 82, accent, -5);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 48,
        y: H - 318,
        maxWidth: 760,
        maxHeight: 274,
        maxFontSize: 128,
        minFontSize: 52,
        valign: 'bottom',
      });
      break;
    }

    // 11. Çapraz Işıklı İkiye Bölünmüş Tam Ekran
    case 'split_diagonal_glow': {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(W * 0.58, 0);
      ctx.lineTo(W * 0.42, H);
      ctx.lineTo(0, H);
      ctx.closePath();
      ctx.clip();
      drawCleanCoverImage(ctx, mediaMap.left, 0, 0, W * 0.60, H, 'Sol Sahne');
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(W * 0.58, 0);
      ctx.lineTo(W, 0);
      ctx.lineTo(W, H);
      ctx.lineTo(W * 0.42, H);
      ctx.closePath();
      ctx.clip();
      drawCleanCoverImage(ctx, mediaMap.right, W * 0.40, 0, W * 0.60, H, 'Sağ Sahne');
      ctx.restore();

      // Thin crisp glowing diagonal seam
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(W * 0.58, 0);
      ctx.lineTo(W * 0.42, H);
      ctx.shadowColor = accent;
      ctx.shadowBlur = 24;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 10;
      ctx.globalAlpha = 0.72;
      ctx.stroke();
      ctx.restore();

      drawSoftEdgeScrim(ctx, 'topLeft', 0.58);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 44,
        y: 36,
        maxWidth: 680,
        maxHeight: 280,
        maxFontSize: 120,
        minFontSize: 50,
      });
      break;
    }

    // 12. Dikey Ortadan İkiye Bölünmüş VS + Orta Karakter
    case 'split_vertical_vs': {
      drawBgSlot(ctx, tpl, 'left', mediaMap);
      drawBgSlot(ctx, tpl, 'right', mediaMap);
      ctx.fillStyle = '#08090B';
      ctx.fillRect(W / 2 - 4, 0, 8, H);
      drawSoftEdgeScrim(ctx, 'top', 0.6);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 52,
        y: 30,
        maxWidth: W - 104,
        maxHeight: 195,
        maxFontSize: 128,
        minFontSize: 52,
        align: 'center',
        inlineWhenShort: true,
      });
      break;
    }

    // 13. Üçlü Alt/Orta Temiz Kolaj
    case 'collage_triple_clean': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      // Clean thin dark hairline separator above lower slices (no card boxes)
      drawBgSlot(ctx, tpl, 'slice1', mediaMap);
      drawBgSlot(ctx, tpl, 'slice2', mediaMap);
      ctx.fillStyle = '#08090B';
      ctx.fillRect(0, Math.round(H * 0.55) - 3, Math.round(W * 0.665), 6);
      ctx.fillRect(Math.round(W * 0.33) - 2, Math.round(H * 0.55), 5, Math.round(H * 0.45));
      ctx.fillRect(Math.round(W * 0.665) - 2, Math.round(H * 0.55), 5, Math.round(H * 0.45));

      drawSoftEdgeScrim(ctx, 'topRight', 0.62);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: W - 720,
        y: 34,
        maxWidth: 676,
        maxHeight: 270,
        maxFontSize: 118,
        minFontSize: 50,
        align: 'right',
      });
      break;
    }

    // 14. Arkada Büyük Eğik Mor/Renkli Dev Yazı (Ön plan PNG'nin arkasında!)
    case 'behind_big_tilt_text': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'top', 0.35);

      // Draw giant tilted colored headline BEFORE foreground PNG so character stands IN FRONT!
      ctx.save();
      ctx.translate(W / 2, H * 0.39);
      ctx.rotate((-5.5 * Math.PI) / 180);
      const backLabel = [title, accentText].filter(Boolean).join(' ').toLocaleUpperCase('tr-TR');
      if (backLabel) {
        const fit = fitThumbnailTextLines({
          text: backLabel,
          maxWidth: W * 0.96,
          maxHeight: 330,
          maxFontSize: 210,
          minFontSize: 80,
          maxLines: 2,
          lineHeightFactor: 0.88,
          measureTextWidth: (s, size) => {
            ctx.font = `900 ${size}px ${DISPLAY_FONT}`;
            return ctx.measureText(s).width;
          },
        });
        const totalH = fit.lines.length * fit.lineHeight;
        fit.lines.forEach((line, idx) => {
          drawHeavyDisplayLine(
            ctx,
            line,
            0,
            -totalH / 2 + idx * fit.lineHeight,
            fit.fontSize,
            idx === 0 ? accent : '#FFFFFF',
            'center',
            Math.max(12, Math.round(fit.fontSize * 0.11)),
            32
          );
        });
      }
      ctx.restore();

      // Now draw optional character/logo PNG strictly IN FRONT of the big tilted headline!
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      break;
    }

    // 15. Sol Alt Karanlık Gecede Dev Beyaz Tek Kelime
    case 'bl_single_word_mystery': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'bottomLeft', 0.72);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title || accentText,
        accentColor: '#FFFFFF',
        x: 52,
        y: H - 230,
        maxWidth: 820,
        maxHeight: 190,
        maxFontSize: 158,
        minFontSize: 64,
        valign: 'bottom',
        strokeScale: 0.13,
      });
      break;
    }

    // 16. Sağ Üst Çift Renk Oyun Logosuna Benzer Başlık + Büyük Sarı Rakam
    case 'tr_logo_tilt_number': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'topRight', 0.58);
      drawOptionalForegroundPng(ctx, fgImg, tpl);

      const numText = sanitizeThumbnailText(state.bigNumber, 6).toLocaleUpperCase('tr-TR');
      const numWidth = numText ? 210 : 0;

      ctx.save();
      ctx.translate(W - 48 - numWidth, 170);
      ctx.rotate((-3.2 * Math.PI) / 180);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: -640,
        y: -120,
        maxWidth: 640,
        maxHeight: 240,
        maxFontSize: 112,
        minFontSize: 48,
        align: 'right',
        valign: 'middle',
        strokeScale: 0.17,
      });
      ctx.restore();

      if (numText) {
        ctx.save();
        ctx.translate(W - 142, 165);
        ctx.rotate((4 * Math.PI) / 180);
        drawHeavyDisplayLine(ctx, numText, 0, -98, 196, accent, 'center', 20, 28);
        ctx.restore();
      }
      break;
    }

    // 17. Alt Sol İki Kutu Seçim Tarzı
    case 'bl_two_choices': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'bottomLeft', 0.68);
      drawOptionalForegroundPng(ctx, fgImg, tpl);

      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 48,
        y: H - 310,
        maxWidth: 740,
        maxHeight: 185,
        maxFontSize: 112,
        minFontSize: 48,
        valign: 'bottom',
      });

      const leftC = sanitizeThumbnailText(state.choiceLeft || 'EVET', 14).toLocaleUpperCase('tr-TR');
      const rightC = sanitizeThumbnailText(state.choiceRight || 'HAYIR', 14).toLocaleUpperCase('tr-TR');
      const btnY = H - 104;
      const drawMiniChoice = (label: string, x: number, bg: string, fg: string) => {
        ctx.save();
        ctx.font = `900 32px ${DISPLAY_FONT}`;
        const w = Math.max(150, ctx.measureText(label).width + 52);
        const h = 58;
        ctx.shadowColor = 'rgba(0,0,0,0.65)';
        ctx.shadowBlur = 16;
        roundedRectPath(ctx, x, btnY, w, h, 10);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = fg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + w / 2, btnY + h / 2 + 2);
        ctx.restore();
        return w;
      };
      const w1 = drawMiniChoice(leftC, 48, accent, getContrastingTextColor(accent));
      drawMiniChoice(rightC, 48 + w1 + 16, 'rgba(15,18,24,0.92)', '#FFFFFF');
      break;
    }

    // 18. Merkezde Tek Büyük Odak + Dairesel Yumuşak Karartma + Üstte 2 Kelime
    case 'center_focus_vignette': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawRadialFocusVignette(ctx, 0.72);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 56,
        y: 34,
        maxWidth: W - 112,
        maxHeight: 195,
        maxFontSize: 132,
        minFontSize: 54,
        align: 'center',
        inlineWhenShort: true,
      });
      break;
    }

    // 19. Sol Ön Plan Karakter + Sağ Ana Ekran
    case 'left_char_right_screen': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'left', 0.56);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 48,
        y: 36,
        maxWidth: 660,
        maxHeight: 245,
        maxFontSize: 118,
        minFontSize: 50,
      });
      break;
    }

    // 20. Üst/Alt Sinematik Boşluklu Dev Tek Başlık
    case 'cinematic_top_bottom': {
      drawBgSlot(ctx, tpl, 'bg', mediaMap);
      drawSoftEdgeScrim(ctx, 'top', 0.58);
      drawSoftEdgeScrim(ctx, 'bottom', 0.36);
      drawOptionalForegroundPng(ctx, fgImg, tpl);
      drawFittedViralBlock(ctx, {
        primary: title,
        accent: accentText,
        accentColor: accent,
        x: 64,
        y: 52,
        maxWidth: W - 128,
        maxHeight: 210,
        maxFontSize: 136,
        minFontSize: 54,
        align: 'center',
        inlineWhenShort: true,
      });
      break;
    }
  }

  if (state.focusOverlay) {
    drawFocusOverlays(ctx, state.focusOverlay);
  }

  if (options?.includeSafeArea) {
    drawSafeAreaGuide(ctx);
  }
}

function clampNorm(val: number | undefined, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(0.08, Math.min(0.92, val));
}

/**
 * Draws optional viral focus overlays (Before/After split, high-contrast red arrow, giant "?")
 * purely on top of the canvas with ZERO color filters on underlying user media.
 */
function drawFocusOverlays(
  ctx: CanvasRenderingContext2D,
  overlay: NonNullable<ThumbnailDraftState['focusOverlay']>
): void {
  const W = THUMBNAIL_WIDTH;
  const H = THUMBNAIL_HEIGHT;
  ctx.filter = 'none';

  // 1) "Öncesi / Sonrası" vertical split divider + clean high-contrast labels
  if (overlay.showBeforeAfter) {
    ctx.save();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 6;
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(W / 2, 0);
    ctx.lineTo(W / 2, H);
    ctx.stroke();
    ctx.shadowColor = 'transparent';

    const drawSplitBadge = (label: string, centerX: number, bg: string, fg: string) => {
      const clean = sanitizeThumbnailText(label, 14).toLocaleUpperCase('tr-TR');
      if (!clean) return;
      ctx.font = `900 32px ${DISPLAY_FONT}`;
      const padX = 24;
      const bw = Math.max(150, ctx.measureText(clean).width + padX * 2);
      const bh = 54;
      const bx = centerX - bw / 2;
      const by = H - bh - 110; // Keep well clear of YouTube bottom-right duration badge
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 14;
      roundedRectPath(ctx, bx, by, bw, bh, 12);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.stroke();
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(clean, centerX, by + bh / 2 + 2);
    };

    drawSplitBadge(overlay.beforeLabel || 'ÖNCESİ', W * 0.25, '#EF4444', '#FFFFFF');
    drawSplitBadge(overlay.afterLabel || 'SONRASI', W * 0.75, '#10B981', '#05140F');
    ctx.restore();
  }

  // 2) Big high-contrast red focus arrow (respecting bottom-right duration safe-zone)
  if (overlay.showArrow) {
    let ax = clampNorm(overlay.arrowPos?.x, 0.56) * W;
    let ay = clampNorm(overlay.arrowPos?.y, 0.46) * H;
    if (ax > W - 210 && ay > H - 115) {
      ay = H - 140;
    }
    const angleRad = (((overlay.arrowPos?.angleDeg ?? -28) * Math.PI) / 180);

    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(angleRad);
    ctx.shadowColor = 'rgba(0,0,0,0.72)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 5;

    ctx.beginPath();
    ctx.moveTo(-98, -20);
    ctx.lineTo(18, -20);
    ctx.lineTo(18, -50);
    ctx.lineTo(96, 0);
    ctx.lineTo(18, 50);
    ctx.lineTo(18, 20);
    ctx.lineTo(-98, 20);
    ctx.closePath();

    ctx.fillStyle = '#EF4444';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  // 3) Giant high-contrast question mark "?"
  if (overlay.showQuestionMark) {
    let qx = clampNorm(overlay.questionPos?.x, 0.78) * W;
    let qy = clampNorm(overlay.questionPos?.y, 0.34) * H;
    if (qx > W - 210 && qy > H - 120) {
      qy = H - 150;
    }

    ctx.save();
    ctx.translate(qx, qy);
    ctx.rotate((8 * Math.PI) / 180);
    ctx.font = `900 220px ${DISPLAY_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.78)';
    ctx.shadowBlur = 22;
    ctx.lineWidth = 18;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#08090B';
    ctx.strokeText('?', 0, 0);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#FACC15';
    ctx.fillText('?', 0, 0);
    ctx.restore();
  }
}

export interface ThumbnailExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'jpg' | 'png';
  byteSize: number;
  width: number;
  height: number;
  qualityUsed?: number;
  underYouTubeLimit: boolean;
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Kapak görseli oluşturulamadı.'));
      },
      mimeType,
      quality
    );
  });
}

/**
 * 2 GB RAM tablet-safe exporter: uses a SINGLE temporary 1280x720 canvas and resets
 * its dimensions to 0x0 immediately inside finally.
 */
export async function exportThumbnailBlob(
  state: ThumbnailDraftState,
  mediaMap: LoadedThumbnailMediaMap,
  format: ThumbnailExportFormat = state.exportFormat
): Promise<ThumbnailExportResult> {
  const canvas = document.createElement('canvas');
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = THUMBNAIL_HEIGHT;

  try {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Çizim bağlamı (Canvas 2D) oluşturulamadı.');
    }

    renderThumbnailToCanvas(ctx, state, mediaMap, { includeSafeArea: false });

    if (format === 'png') {
      const pngBlob = await canvasToBlobAsync(canvas, 'image/png');
      return {
        blob: pngBlob,
        mimeType: 'image/png',
        extension: 'png',
        byteSize: pngBlob.size,
        width: THUMBNAIL_WIDTH,
        height: THUMBNAIL_HEIGHT,
        underYouTubeLimit: pngBlob.size <= YOUTUBE_THUMBNAIL_MAX_BYTES,
      };
    }

    let bestBlob: Blob | null = null;
    let bestQuality = THUMBNAIL_JPEG_QUALITY_LADDER[THUMBNAIL_JPEG_QUALITY_LADDER.length - 1];
    for (const quality of THUMBNAIL_JPEG_QUALITY_LADDER) {
      const candidate = await canvasToBlobAsync(canvas, 'image/jpeg', quality);
      bestBlob = candidate;
      bestQuality = quality;
      if (candidate.size <= YOUTUBE_THUMBNAIL_MAX_BYTES) {
        break;
      }
    }

    if (!bestBlob) {
      throw new Error('JPG kapak görseli oluşturulamadı.');
    }

    return {
      blob: bestBlob,
      mimeType: 'image/jpeg',
      extension: 'jpg',
      byteSize: bestBlob.size,
      width: THUMBNAIL_WIDTH,
      height: THUMBNAIL_HEIGHT,
      qualityUsed: bestQuality,
      underYouTubeLimit: bestBlob.size <= YOUTUBE_THUMBNAIL_MAX_BYTES,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Single-seek, single-canvas video frame extractor (never alters original video). */
export function captureVideoFrameBlobUrl(
  videoUrl: string,
  timeSec: number,
  timeoutMs = 8000
): Promise<{ objectUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.crossOrigin = 'anonymous';

    const tempCanvas = document.createElement('canvas');
    let settled = false;

    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
      tempCanvas.width = 0;
      tempCanvas.height = 0;
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Video karesi yakalanırken zaman aşımı oluştu.'));
    }, timeoutMs);

    const finishError = (msg: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      reject(new Error(msg));
    };

    video.onerror = () => finishError('Video karesi okunamadı.');

    video.onloadedmetadata = () => {
      if (settled) return;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      const safeTarget = Math.max(0, Math.min(Math.max(0, dur - 0.05), timeSec));
      try {
        video.currentTime = safeTarget;
      } catch {
        finishError('Video zamanına atlanamadı.');
      }
    };

    video.onseeked = () => {
      if (settled) return;
      try {
        const vw = video.videoWidth || 1280;
        const vh = video.videoHeight || 720;
        const scale = Math.min(1, THUMBNAIL_WIDTH / vw);
        const tw = Math.max(2, Math.round(vw * scale));
        const th = Math.max(2, Math.round(vh * scale));
        tempCanvas.width = tw;
        tempCanvas.height = th;
        const ctx = tempCanvas.getContext('2d', { alpha: false });
        if (!ctx) {
          finishError('Kare yakalama tuvali açılamadı.');
          return;
        }
        if (!isDrawableSource(video)) {
          finishError('Video karesi henüz çizilebilir değil.');
          return;
        }
        ctx.drawImage(video, 0, 0, tw, th);
        tempCanvas.toBlob(
          (blob) => {
            if (settled) return;
            if (!blob) {
              finishError('Video karesi görsele çevrilemedi.');
              return;
            }
            settled = true;
            window.clearTimeout(timer);
            const objectUrl = URL.createObjectURL(blob);
            cleanup();
            resolve({ objectUrl, width: tw, height: th });
          },
          'image/jpeg',
          0.92
        );
      } catch {
        finishError('Video karesi çizilirken hata oluştu.');
      }
    };

    video.src = videoUrl;
  });
}

export function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Görsel yüklenemedi.'));
    img.src = url;
  });
}

const EXTENDED_JPEG_QUALITY_LADDER = Array.from(
  new Set([...THUMBNAIL_JPEG_QUALITY_LADDER, 0.56, 0.48, 0.42])
);

/**
 * Single-pass, zero-filter optimizer for user-uploaded custom thumbnail photos.
 * Scales cleanly to 1280×720 (object-cover) without any color filter, tint, or effect,
 * keeps file strictly under YouTube's 2 MB limit, and resets the temporary canvas in finally.
 */
export async function optimizeCustomImageForThumbnail(
  sourceBlob: Blob,
  options?: { format?: ThumbnailExportFormat; maxBytes?: number }
): Promise<ThumbnailExportResult> {
  if (!sourceBlob || sourceBlob.size <= 0) {
    throw new Error('Seçilen kapak fotoğrafı boş veya okunamadı.');
  }

  const format: ThumbnailExportFormat = options?.format ?? 'jpeg';
  const maxBytes = options?.maxBytes ?? YOUTUBE_THUMBNAIL_MAX_BYTES;
  const tempUrl = URL.createObjectURL(sourceBlob);
  const canvas = document.createElement('canvas');
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = THUMBNAIL_HEIGHT;

  try {
    const img = await loadImageElement(tempUrl);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Görsel işleme tuvali (Canvas 2D) oluşturulamadı.');
    }

    ctx.save();
    ctx.filter = 'none';
    ctx.fillStyle = '#08090B';
    ctx.fillRect(0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
    drawCleanCoverImage(ctx, img, 0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
    ctx.restore();

    if (format === 'png') {
      const pngBlob = await canvasToBlobAsync(canvas, 'image/png');
      if (pngBlob.size <= maxBytes) {
        return {
          blob: pngBlob,
          mimeType: 'image/png',
          extension: 'png',
          byteSize: pngBlob.size,
          width: THUMBNAIL_WIDTH,
          height: THUMBNAIL_HEIGHT,
          underYouTubeLimit: true,
        };
      }
      // PNG exceeded 2 MB limit — fall through to lossless-looking high-quality JPG ladder
    }

    let bestBlob: Blob | null = null;
    let bestQuality = EXTENDED_JPEG_QUALITY_LADDER[EXTENDED_JPEG_QUALITY_LADDER.length - 1];
    for (const quality of EXTENDED_JPEG_QUALITY_LADDER) {
      const candidate = await canvasToBlobAsync(canvas, 'image/jpeg', quality);
      bestBlob = candidate;
      bestQuality = quality;
      if (candidate.size <= maxBytes) {
        break;
      }
    }

    if (!bestBlob) {
      throw new Error('Kapak fotoğrafı optimize edilemedi.');
    }

    return {
      blob: bestBlob,
      mimeType: 'image/jpeg',
      extension: 'jpg',
      byteSize: bestBlob.size,
      width: THUMBNAIL_WIDTH,
      height: THUMBNAIL_HEIGHT,
      qualityUsed: bestQuality,
      underYouTubeLimit: bestBlob.size <= maxBytes,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    try {
      URL.revokeObjectURL(tempUrl);
    } catch {
      // ignore
    }
  }
}
