import {
  THUMBNAIL_HEIGHT,
  THUMBNAIL_JPEG_QUALITY_LADDER,
  THUMBNAIL_WIDTH,
  ThumbnailDraftState,
  ThumbnailExportFormat,
  ThumbnailTemplateSpec,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  fitThumbnailTextLines,
  getThumbnailTemplateById,
  sanitizeThumbnailText,
} from './templates';

export type LoadedThumbnailMediaMap = Record<string, HTMLImageElement | null>;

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
 * Draws a user image or captured video frame cleanly with object-cover framing.
 * STRICT RULE: Never applies ctx.filter, color grading, or any destructive alteration.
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
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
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

  // Subtle neutral studio placeholder when slot is still empty (never alters media)
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#141923');
  g.addColorStop(1, '#0C0F16');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);

  // Diagonal hairline grid for clear empty slot affordance
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 1.5;
  const step = 42;
  for (let i = -h; i < w + h; i += step) {
    ctx.beginPath();
    ctx.moveTo(x + i, y);
    ctx.lineTo(x + i + h * 0.45, y + h);
    ctx.stroke();
  }
  ctx.restore();

  if (emptyLabel) {
    ctx.save();
    ctx.fillStyle = 'rgba(226,232,240,0.42)';
    ctx.font = '600 22px "DM Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emptyLabel, x + w / 2, y + h / 2);
    ctx.restore();
  }
}

function drawBadgePill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bgColor: string,
  textColor = '#070B10',
  fontSize = 24
): number {
  const clean = sanitizeThumbnailText(text, 22).toLocaleUpperCase('tr-TR');
  if (!clean) return 0;
  ctx.save();
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const tw = ctx.measureText(clean).width;
  const padX = 20;
  const h = Math.round(fontSize * 1.75);
  const w = tw + padX * 2;
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  roundedRectPath(ctx, x, y, w, h, 8);
  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = textColor;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(clean, x + padX, y + h / 2 + 1);
  ctx.restore();
  return h;
}

function drawTypographyBlock(
  ctx: CanvasRenderingContext2D,
  opts: {
    title: string;
    subtitle?: string;
    x: number;
    y: number;
    maxWidth: number;
    maxHeight: number;
    maxFontSize: number;
    minFontSize?: number;
    maxLines?: number;
    align?: CanvasTextAlign;
    valign?: 'top' | 'middle' | 'bottom';
    titleColor?: string;
    subtitleColor?: string;
    strokeColor?: string;
    strokeWidth?: number;
  }
): void {
  const titleText = sanitizeThumbnailText(opts.title, 60);
  const subtitleText = sanitizeThumbnailText(opts.subtitle ?? '', 72);
  if (!titleText && !subtitleText) return;

  const align = opts.align ?? 'left';
  const anchorX =
    align === 'center' ? opts.x + opts.maxWidth / 2 : align === 'right' ? opts.x + opts.maxWidth : opts.x;

  const subSpace = subtitleText ? 48 : 0;
  const titleMaxH = Math.max(48, opts.maxHeight - subSpace);

  const fit = fitThumbnailTextLines({
    text: titleText,
    maxWidth: opts.maxWidth,
    maxHeight: titleMaxH,
    maxFontSize: opts.maxFontSize,
    minFontSize: opts.minFontSize ?? 30,
    maxLines: opts.maxLines ?? 3,
    lineHeightFactor: 1.06,
    measureTextWidth: (s, size) => {
      ctx.font = `900 ${size}px "Plus Jakarta Sans", system-ui, sans-serif`;
      return ctx.measureText(s).width;
    },
  });

  const blockTitleH = fit.lines.length * fit.lineHeight;
  const totalH = blockTitleH + (subtitleText ? 40 : 0);
  let startY = opts.y;
  if (opts.valign === 'middle') {
    startY = opts.y + (opts.maxHeight - totalH) / 2;
  } else if (opts.valign === 'bottom') {
    startY = opts.y + opts.maxHeight - totalH;
  }

  ctx.save();
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  ctx.font = `900 ${fit.fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;

  if (fit.lines.length > 0) {
    fit.lines.forEach((line, idx) => {
      const ly = startY + idx * fit.lineHeight;
      ctx.shadowColor = 'rgba(0,0,0,0.82)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 5;
      if ((opts.strokeWidth ?? 0) > 0) {
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = opts.strokeWidth!;
        ctx.strokeStyle = opts.strokeColor ?? 'rgba(0,0,0,0.92)';
        ctx.strokeText(line, anchorX, ly);
      }
      ctx.fillStyle = opts.titleColor ?? '#FFFFFF';
      ctx.fillText(line, anchorX, ly);
    });
  }

  if (subtitleText) {
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    const subFit = fitThumbnailTextLines({
      text: subtitleText,
      maxWidth: opts.maxWidth,
      maxHeight: 44,
      maxFontSize: 28,
      minFontSize: 18,
      maxLines: 1,
      measureTextWidth: (s, size) => {
        ctx.font = `700 ${size}px "DM Sans", system-ui, sans-serif`;
        return ctx.measureText(s).width;
      },
    });
    ctx.font = `700 ${subFit.fontSize}px "DM Sans", system-ui, sans-serif`;
    ctx.fillStyle = opts.subtitleColor ?? '#E2E8F0';
    ctx.fillText(subFit.lines[0] ?? subtitleText, anchorX, startY + blockTitleH + 10);
  }
  ctx.restore();
}

function drawSafeAreaGuide(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  ctx.save();
  // Outer safe margin
  ctx.setLineDash([10, 8]);
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);

  // YouTube duration badge zone (bottom-right)
  const bx = W - 216;
  const by = H - 78;
  const bw = 192;
  const bh = 54;
  ctx.setLineDash([]);
  roundedRectPath(ctx, bx, by, bw, bh, 10);
  ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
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

function drawFocusArrowAndCircle(
  ctx: CanvasRenderingContext2D,
  accent: string,
  secondary: string
): void {
  ctx.save();
  // Target circle on right side
  const cx = 925;
  const cy = 365;
  const r = 135;
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 12;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, r + 9, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Bold curved pointing arrow from left-bottom towards circle
  ctx.beginPath();
  ctx.moveTo(470, 495);
  ctx.quadraticCurveTo(640, 520, 775, 420);
  ctx.strokeStyle = secondary;
  ctx.lineWidth = 22;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Arrow head
  ctx.fillStyle = secondary;
  ctx.beginPath();
  ctx.moveTo(815, 392);
  ctx.lineTo(745, 392);
  ctx.lineTo(778, 456);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawDiagonalPromoTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  bg: string,
  fg = '#05080D',
  angleDeg = 7
): void {
  const clean = sanitizeThumbnailText(text, 16).toLocaleUpperCase('tr-TR');
  if (!clean) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.font = '900 44px "Plus Jakarta Sans", system-ui, sans-serif';
  const tw = ctx.measureText(clean).width;
  const w = Math.max(150, tw + 56);
  const h = 76;
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  roundedRectPath(ctx, -w / 2, -h / 2, w, h, 14);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, 0, 2);
  ctx.restore();
}

function drawSlotRect(
  ctx: CanvasRenderingContext2D,
  tpl: ThumbnailTemplateSpec,
  slotId: string,
  mediaMap: LoadedThumbnailMediaMap,
  borderColor?: string,
  borderWidth = 0,
  radius = 0
): void {
  const slot = tpl.slots.find((s) => s.id === slotId);
  if (!slot) return;
  const x = Math.round(slot.rect.x * THUMBNAIL_WIDTH);
  const y = Math.round(slot.rect.y * THUMBNAIL_HEIGHT);
  const w = Math.round(slot.rect.w * THUMBNAIL_WIDTH);
  const h = Math.round(slot.rect.h * THUMBNAIL_HEIGHT);

  ctx.save();
  if (radius > 0) {
    roundedRectPath(ctx, x, y, w, h, radius);
    ctx.clip();
  } else {
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
  }
  drawCleanCoverImage(ctx, mediaMap[slotId], x, y, w, h, slot.label);
  ctx.restore();

  if (borderColor && borderWidth > 0) {
    ctx.save();
    if (radius > 0) {
      roundedRectPath(ctx, x, y, w, h, radius);
    } else {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
    }
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = borderWidth;
    ctx.stroke();
    ctx.restore();
  }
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
  const accent = state.accentColor || tpl.defaultAccent;
  const secondary = state.secondaryColor || tpl.defaultSecondary;
  const bg = state.bgColor || tpl.defaultBg;
  const title = sanitizeThumbnailText(state.title, 60);
  const subtitle = sanitizeThumbnailText(state.subtitle, 72);
  const badge = sanitizeThumbnailText(state.badge, 24);
  const tag = sanitizeThumbnailText(state.tag, 18);
  const score = sanitizeThumbnailText(state.score, 14);

  // Base clean matte background
  ctx.save();
  ctx.filter = 'none';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  switch (tpl.id) {
    case 'hero_left_text': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      // Angled solid editorial panel on left (never tints the right image!)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(575, 0);
      ctx.lineTo(475, H);
      ctx.lineTo(0, H);
      ctx.closePath();
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(575, 0);
      ctx.lineTo(475, H);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.restore();

      let ty = 128;
      if (badge) {
        const bh = drawBadgePill(ctx, badge, 58, 72, accent, '#050A0E', 24);
        ty = 72 + bh + 34;
      }
      drawTypographyBlock(ctx, {
        title,
        subtitle,
        x: 58,
        y: ty,
        maxWidth: 420,
        maxHeight: H - ty - 74,
        maxFontSize: 82,
        minFontSize: 34,
        maxLines: 4,
        valign: 'middle',
        titleColor: '#FFFFFF',
        subtitleColor: '#CBD5E1',
      });
      break;
    }

    case 'hero_right_text': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(735, 0);
      ctx.lineTo(W, 0);
      ctx.lineTo(W, H);
      ctx.lineTo(665, H);
      ctx.closePath();
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(735, 0);
      ctx.lineTo(665, H);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.restore();

      let ty = 120;
      if (badge) {
        const bh = drawBadgePill(ctx, badge, 765, 76, accent, '#080A0E', 24);
        ty = 76 + bh + 36;
      }
      drawTypographyBlock(ctx, {
        title,
        subtitle,
        x: 765,
        y: ty,
        maxWidth: 455,
        maxHeight: H - ty - 95,
        maxFontSize: 78,
        minFontSize: 34,
        maxLines: 4,
        valign: 'middle',
      });
      break;
    }

    case 'hero_bottom_bar': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      // Contrast scrim strictly at bottom for legibility
      const scrim = ctx.createLinearGradient(0, H * 0.48, 0, H);
      scrim.addColorStop(0, 'rgba(8,9,11,0)');
      scrim.addColorStop(0.55, 'rgba(8,9,11,0.72)');
      scrim.addColorStop(1, 'rgba(8,9,11,0.95)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, H * 0.48, W, H * 0.52);

      // Bold left accent bar
      ctx.fillStyle = accent;
      ctx.fillRect(48, H - 208, 12, 152);
      if (badge) {
        drawBadgePill(ctx, badge, 48, 42, accent, '#050A0E', 24);
      }
      drawTypographyBlock(ctx, {
        title,
        subtitle,
        x: 82,
        y: H - 216,
        maxWidth: 960,
        maxHeight: 170,
        maxFontSize: 82,
        minFontSize: 36,
        maxLines: 2,
        valign: 'bottom',
        strokeWidth: 6,
      });
      break;
    }

    case 'hero_corner_badge': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      const scrim = ctx.createLinearGradient(0, H * 0.35, 0, H);
      scrim.addColorStop(0, 'rgba(0,0,0,0)');
      scrim.addColorStop(1, 'rgba(5,7,11,0.92)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, H * 0.35, W, H * 0.65);

      if (badge) {
        drawBadgePill(ctx, badge, 48, 44, accent, '#05090D', 30);
      }
      // Two-layer bold lower-left box accent
      if (title || subtitle) {
        ctx.save();
        ctx.fillStyle = 'rgba(8,10,14,0.82)';
        roundedRectPath(ctx, 48, H - 252, 860, 198, 16);
        ctx.fill();
        ctx.fillStyle = accent;
        ctx.fillRect(48, H - 252, 14, 198);
        ctx.restore();
        drawTypographyBlock(ctx, {
          title,
          subtitle,
          x: 84,
          y: H - 236,
          maxWidth: 790,
          maxHeight: 166,
          maxFontSize: 74,
          minFontSize: 34,
          maxLines: 2,
          valign: 'middle',
        });
      }
      break;
    }

    case 'hero_diagonal_banner': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      // Dynamic tilted high-contrast headline strip
      if (title) {
        ctx.save();
        ctx.translate(W / 2, H * 0.72);
        ctx.rotate((-3.8 * Math.PI) / 180);
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 24;
        ctx.fillStyle = '#090B10';
        ctx.fillRect(-W * 0.6, -78, W * 1.2, 156);
        ctx.fillStyle = accent;
        ctx.fillRect(-W * 0.6, -78, W * 1.2, 10);
        ctx.fillRect(-W * 0.6, 68, W * 1.2, 10);
        ctx.shadowColor = 'transparent';
        drawTypographyBlock(ctx, {
          title,
          x: -540,
          y: -60,
          maxWidth: 1080,
          maxHeight: 120,
          maxFontSize: 80,
          minFontSize: 34,
          maxLines: 1,
          align: 'center',
          valign: 'middle',
        });
        ctx.restore();
      }
      if (badge) {
        drawBadgePill(ctx, badge, 48, 44, accent, '#FFFFFF', 24);
      }
      if (tag) {
        drawDiagonalPromoTag(ctx, tag, W - 180, 108, secondary, '#07090D', 6);
      }
      break;
    }

    case 'hero_cinema_frame': {
      // Matte studio frame with crisp border around untouched media
      drawSlotRect(ctx, tpl, 'main', mediaMap, 'rgba(255,255,255,0.16)', 3, 18);
      if (badge) {
        drawBadgePill(ctx, badge, 86, 64, accent, '#060A0E', 20);
      }
      ctx.fillStyle = accent;
      ctx.fillRect(W / 2 - 44, H - 140, 88, 4);
      drawTypographyBlock(ctx, {
        title,
        subtitle,
        x: 90,
        y: H - 128,
        maxWidth: W - 180,
        maxHeight: 104,
        maxFontSize: 56,
        minFontSize: 28,
        maxLines: 1,
        align: 'center',
        valign: 'middle',
      });
      break;
    }

    case 'cmp_vs_duel': {
      drawSlotRect(ctx, tpl, 'left', mediaMap);
      drawSlotRect(ctx, tpl, 'right', mediaMap);
      // Crisp center vertical separator
      ctx.fillStyle = '#08090B';
      ctx.fillRect(W / 2 - 8, 0, 16, H);
      ctx.fillStyle = accent;
      ctx.fillRect(W / 2 - 2, 0, 4, H);

      // Bold VS circle
      ctx.save();
      ctx.translate(W / 2, H / 2 + 12);
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = 24;
      ctx.beginPath();
      ctx.arc(0, 0, 68, 0, Math.PI * 2);
      ctx.fillStyle = '#0B0E14';
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 48px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('VS', 0, 3);
      ctx.restore();

      if (title) {
        const topScrim = ctx.createLinearGradient(0, 0, 0, 190);
        topScrim.addColorStop(0, 'rgba(5,7,10,0.92)');
        topScrim.addColorStop(1, 'rgba(5,7,10,0)');
        ctx.fillStyle = topScrim;
        ctx.fillRect(0, 0, W, 190);
        drawTypographyBlock(ctx, {
          title,
          x: 60,
          y: 34,
          maxWidth: W - 120,
          maxHeight: 112,
          maxFontSize: 74,
          minFontSize: 34,
          maxLines: 1,
          align: 'center',
          valign: 'top',
          strokeWidth: 7,
        });
      }
      if (state.leftLabel.trim()) {
        drawBadgePill(ctx, state.leftLabel, 34, H - 86, 'rgba(8,10,14,0.88)', '#FFFFFF', 22);
      }
      if (state.rightLabel.trim()) {
        drawBadgePill(ctx, state.rightLabel, W - 260, H - 86, accent, '#070A0E', 22);
      }
      break;
    }

    case 'cmp_before_after': {
      drawSlotRect(ctx, tpl, 'left', mediaMap);
      drawSlotRect(ctx, tpl, 'right', mediaMap);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(W / 2 - 4, 0, 8, H);

      drawBadgePill(ctx, state.leftLabel || 'ÖNCESİ', 34, 34, '#1E293B', '#F8FAFC', 24);
      drawBadgePill(ctx, state.rightLabel || 'SONRASI', W / 2 + 28, 34, accent, '#070B0E', 24);

      if (title) {
        const scrim = ctx.createLinearGradient(0, H - 220, 0, H);
        scrim.addColorStop(0, 'rgba(8,9,11,0)');
        scrim.addColorStop(1, 'rgba(8,9,11,0.94)');
        ctx.fillStyle = scrim;
        ctx.fillRect(0, H - 220, W, 220);
        drawTypographyBlock(ctx, {
          title,
          x: 56,
          y: H - 148,
          maxWidth: W - 280,
          maxHeight: 108,
          maxFontSize: 72,
          minFontSize: 32,
          maxLines: 1,
          align: 'left',
          valign: 'bottom',
          strokeWidth: 6,
        });
      }
      break;
    }

    case 'cmp_vertical_split': {
      drawSlotRect(ctx, tpl, 'left', mediaMap);
      drawSlotRect(ctx, tpl, 'right', mediaMap);
      ctx.fillStyle = bg;
      ctx.fillRect(W / 2 - 14, 0, 28, H);
      ctx.fillStyle = accent;
      ctx.fillRect(W / 2 - 3, 0, 6, H);

      if (badge) {
        drawBadgePill(ctx, badge, W / 2 - 90, 34, accent, '#05090C', 22);
      }
      if (title || subtitle) {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.75)';
        ctx.shadowBlur = 22;
        roundedRectPath(ctx, 130, H - 196, W - 260, 152, 18);
        ctx.fillStyle = 'rgba(9,11,15,0.92)';
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.restore();
        drawTypographyBlock(ctx, {
          title,
          subtitle,
          x: 162,
          y: H - 180,
          maxWidth: W - 324,
          maxHeight: 120,
          maxFontSize: 66,
          minFontSize: 30,
          maxLines: 2,
          align: 'center',
          valign: 'middle',
        });
      }
      break;
    }

    case 'cmp_diagonal_split': {
      // Draw left clipped triangle/trapezoid & right clipped triangle/trapezoid
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(W * 0.58, 0);
      ctx.lineTo(W * 0.42, H);
      ctx.lineTo(0, H);
      ctx.closePath();
      ctx.clip();
      drawCleanCoverImage(ctx, mediaMap.left, 0, 0, W * 0.62, H, 'Sol Üst Sahne');
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(W * 0.58, 0);
      ctx.lineTo(W, 0);
      ctx.lineTo(W, H);
      ctx.lineTo(W * 0.42, H);
      ctx.closePath();
      ctx.clip();
      drawCleanCoverImage(ctx, mediaMap.right, W * 0.38, 0, W * 0.62, H, 'Sağ Alt Sahne');
      ctx.restore();

      // Diagonal divider bar
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(W * 0.58, 0);
      ctx.lineTo(W * 0.42, H);
      ctx.strokeStyle = '#08090B';
      ctx.lineWidth = 22;
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.restore();

      if (title) {
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.rotate((-6 * Math.PI) / 180);
        roundedRectPath(ctx, -470, -68, 940, 136, 16);
        ctx.fillStyle = 'rgba(8,10,14,0.92)';
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 5;
        ctx.stroke();
        drawTypographyBlock(ctx, {
          title,
          x: -440,
          y: -52,
          maxWidth: 880,
          maxHeight: 104,
          maxFontSize: 70,
          minFontSize: 32,
          maxLines: 1,
          align: 'center',
          valign: 'middle',
        });
        ctx.restore();
      }
      if (badge) drawBadgePill(ctx, badge, 40, 36, accent, '#FFFFFF', 22);
      if (tag) drawDiagonalPromoTag(ctx, tag, W - 150, 92, secondary, '#080A0E', 5);
      break;
    }

    case 'cmp_main_pip': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      const bottomScrim = ctx.createLinearGradient(0, H * 0.52, 0, H);
      bottomScrim.addColorStop(0, 'rgba(0,0,0,0)');
      bottomScrim.addColorStop(1, 'rgba(5,7,11,0.92)');
      ctx.fillStyle = bottomScrim;
      ctx.fillRect(0, H * 0.52, W, H * 0.48);

      // Inset PiP frame in top-right with crisp shadow & border
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.78)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      roundedRectPath(ctx, Math.round(0.67 * W), Math.round(0.06 * H), Math.round(0.28 * W), Math.round(0.36 * H), 16);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.restore();
      drawSlotRect(ctx, tpl, 'inset', mediaMap, accent, 6, 16);

      if (badge) drawBadgePill(ctx, badge, 48, 44, accent, '#05090C', 24);
      drawTypographyBlock(ctx, {
        title,
        subtitle,
        x: 48,
        y: H - 216,
        maxWidth: 820,
        maxHeight: 168,
        maxFontSize: 78,
        minFontSize: 34,
        maxLines: 2,
        valign: 'bottom',
        strokeWidth: 7,
      });
      break;
    }

    case 'col_main_two_side': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      drawSlotRect(ctx, tpl, 'sideTop', mediaMap);
      drawSlotRect(ctx, tpl, 'sideBottom', mediaMap);
      // Clean dark bottom scrim strictly under left main title area
      const scrim = ctx.createLinearGradient(0, H * 0.56, 0, H);
      scrim.addColorStop(0, 'rgba(8,9,11,0)');
      scrim.addColorStop(1, 'rgba(8,9,11,0.94)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, H * 0.56, Math.round(W * 0.65), H * 0.44);

      if (badge) drawBadgePill(ctx, badge, 36, 36, accent, '#060A0E', 22);
      drawTypographyBlock(ctx, {
        title,
        subtitle,
        x: 38,
        y: H - 208,
        maxWidth: Math.round(W * 0.65) - 72,
        maxHeight: 168,
        maxFontSize: 72,
        minFontSize: 32,
        maxLines: 2,
        valign: 'bottom',
        strokeWidth: 6,
      });
      break;
    }

    case 'col_triple_strip': {
      drawSlotRect(ctx, tpl, 'one', mediaMap);
      drawSlotRect(ctx, tpl, 'two', mediaMap);
      drawSlotRect(ctx, tpl, 'three', mediaMap);

      if (title) {
        ctx.save();
        ctx.fillStyle = 'rgba(8,9,11,0.9)';
        ctx.fillRect(0, H / 2 - 74, W, 148);
        ctx.fillStyle = accent;
        ctx.fillRect(0, H / 2 - 74, W, 8);
        ctx.fillRect(0, H / 2 + 66, W, 8);
        drawTypographyBlock(ctx, {
          title,
          x: 64,
          y: H / 2 - 58,
          maxWidth: W - 128,
          maxHeight: 116,
          maxFontSize: 80,
          minFontSize: 34,
          maxLines: 1,
          align: 'center',
          valign: 'middle',
        });
        ctx.restore();
      }
      if (badge) drawBadgePill(ctx, badge, W / 2 - 78, 36, accent, '#06090D', 24);
      break;
    }

    case 'col_asymmetric_showcase': {
      drawSlotRect(ctx, tpl, 'leftTop', mediaMap, 'rgba(255,255,255,0.14)', 2, 14);
      drawSlotRect(ctx, tpl, 'leftBottom', mediaMap, 'rgba(255,255,255,0.14)', 2, 14);
      drawSlotRect(ctx, tpl, 'rightTall', mediaMap, accent, 4, 16);
      if (badge) drawBadgePill(ctx, badge, 48, 44, accent, '#060A0E', 22);
      if (tag) drawDiagonalPromoTag(ctx, tag, W - 160, 108, secondary, '#080A0E', 6);
      if (title) {
        ctx.save();
        roundedRectPath(ctx, 48, H - 156, 595, 114, 14);
        ctx.fillStyle = 'rgba(9,11,16,0.92)';
        ctx.fill();
        ctx.fillStyle = accent;
        ctx.fillRect(48, H - 156, 12, 114);
        drawTypographyBlock(ctx, {
          title,
          x: 78,
          y: H - 144,
          maxWidth: 540,
          maxHeight: 90,
          maxFontSize: 56,
          minFontSize: 28,
          maxLines: 1,
          valign: 'middle',
        });
        ctx.restore();
      }
      break;
    }

    case 'col_filmstrip_top': {
      drawSlotRect(ctx, tpl, 'topLeft', mediaMap);
      drawSlotRect(ctx, tpl, 'topRight', mediaMap);
      drawSlotRect(ctx, tpl, 'bottomWide', mediaMap);
      // Center seam bar with clean title
      if (title || subtitle) {
        ctx.save();
        ctx.fillStyle = 'rgba(8,10,14,0.92)';
        ctx.fillRect(0, Math.round(H * 0.34), W, 126);
        ctx.fillStyle = accent;
        ctx.fillRect(0, Math.round(H * 0.34), W, 6);
        ctx.fillRect(0, Math.round(H * 0.34) + 120, W, 6);
        drawTypographyBlock(ctx, {
          title,
          subtitle,
          x: 64,
          y: Math.round(H * 0.34) + 12,
          maxWidth: W - 128,
          maxHeight: 102,
          maxFontSize: 64,
          minFontSize: 30,
          maxLines: 2,
          align: 'center',
          valign: 'middle',
        });
        ctx.restore();
      }
      break;
    }

    case 'game_reaction_frame': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      const topScrim = ctx.createLinearGradient(0, 0, 0, 210);
      topScrim.addColorStop(0, 'rgba(5,7,11,0.9)');
      topScrim.addColorStop(1, 'rgba(5,7,11,0)');
      ctx.fillStyle = topScrim;
      ctx.fillRect(0, 0, W, 210);

      // Thick framed reaction box bottom-left
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 28;
      roundedRectPath(ctx, Math.round(0.04 * W), Math.round(0.49 * H), Math.round(0.27 * W), Math.round(0.44 * H), 20);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.restore();
      drawSlotRect(ctx, tpl, 'reaction', mediaMap, accent, 8, 20);

      let tx = 48;
      if (badge) {
        drawBadgePill(ctx, badge, 48, 42, secondary, '#FFFFFF', 24);
        tx = 220;
      }
      drawTypographyBlock(ctx, {
        title,
        x: tx,
        y: 34,
        maxWidth: W - tx - 48,
        maxHeight: 120,
        maxFontSize: 78,
        minFontSize: 34,
        maxLines: 1,
        align: 'left',
        valign: 'top',
        titleColor: '#FFFFFF',
        strokeWidth: 7,
      });
      break;
    }

    case 'game_arrow_focus': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      const leftScrim = ctx.createLinearGradient(0, 0, W * 0.56, 0);
      leftScrim.addColorStop(0, 'rgba(5,7,10,0.82)');
      leftScrim.addColorStop(1, 'rgba(5,7,10,0)');
      ctx.fillStyle = leftScrim;
      ctx.fillRect(0, 0, W * 0.56, H);

      drawFocusArrowAndCircle(ctx, accent, secondary);
      if (badge) drawBadgePill(ctx, badge, 48, 44, accent, '#FFFFFF', 26);
      drawTypographyBlock(ctx, {
        title,
        x: 48,
        y: 126,
        maxWidth: 520,
        maxHeight: 340,
        maxFontSize: 88,
        minFontSize: 38,
        maxLines: 3,
        valign: 'top',
        strokeWidth: 8,
      });
      break;
    }

    case 'game_score_counter': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      const bottomScrim = ctx.createLinearGradient(0, H * 0.52, 0, H);
      bottomScrim.addColorStop(0, 'rgba(8,10,14,0)');
      bottomScrim.addColorStop(1, 'rgba(8,10,14,0.94)');
      ctx.fillStyle = bottomScrim;
      ctx.fillRect(0, H * 0.52, W, H * 0.48);

      // Prominent top-right score/counter card
      const scoreText = score || '9.4/10';
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.72)';
      ctx.shadowBlur = 24;
      roundedRectPath(ctx, W - 294, 42, 248, 138, 18);
      ctx.fillStyle = 'rgba(9,12,17,0.92)';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = secondary;
      ctx.font = '800 20px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(sanitizeThumbnailText(badge || 'SKOR', 16).toLocaleUpperCase('tr-TR'), W - 170, 78);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 56px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(scoreText, W - 170, 128);
      ctx.restore();

      drawTypographyBlock(ctx, {
        title,
        subtitle,
        x: 52,
        y: H - 220,
        maxWidth: 920,
        maxHeight: 170,
        maxFontSize: 82,
        minFontSize: 34,
        maxLines: 2,
        valign: 'bottom',
        strokeWidth: 7,
      });
      break;
    }

    case 'game_promo_tag': {
      drawSlotRect(ctx, tpl, 'main', mediaMap);
      const bottomScrim = ctx.createLinearGradient(0, H * 0.52, 0, H);
      bottomScrim.addColorStop(0, 'rgba(6,8,12,0)');
      bottomScrim.addColorStop(1, 'rgba(6,8,12,0.94)');
      ctx.fillStyle = bottomScrim;
      ctx.fillRect(0, H * 0.52, W, H * 0.48);

      drawDiagonalPromoTag(ctx, tag || 'YENİ', W - 196, 122, accent, '#05080C', 7);
      drawTypographyBlock(ctx, {
        title,
        subtitle,
        x: 52,
        y: H - 226,
        maxWidth: 960,
        maxHeight: 174,
        maxFontSize: 86,
        minFontSize: 36,
        maxLines: 2,
        valign: 'bottom',
        strokeWidth: 7,
      });
      break;
    }

    case 'game_dynamic_tilt': {
      // Matte studio backdrop + subtle rotated framed media card
      ctx.save();
      const cx = Math.round(W * 0.64);
      const cy = Math.round(H * 0.5);
      ctx.translate(cx, cy);
      ctx.rotate((2.6 * Math.PI) / 180);
      const cardW = Math.round(W * 0.64);
      const cardH = Math.round(H * 0.84);
      ctx.shadowColor = 'rgba(0,0,0,0.72)';
      ctx.shadowBlur = 32;
      roundedRectPath(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 20);
      ctx.fillStyle = '#0D1016';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.save();
      roundedRectPath(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 20);
      ctx.clip();
      drawCleanCoverImage(ctx, mediaMap.main, -cardW / 2, -cardH / 2, cardW, cardH, 'Ana Görsel');
      ctx.restore();
      roundedRectPath(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 20);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.restore();

      if (badge) drawBadgePill(ctx, badge, 52, 68, accent, '#060A0E', 24);
      if (tag) drawDiagonalPromoTag(ctx, tag, 175, H - 108, secondary, '#080A0E', -4);

      if (title) {
        ctx.save();
        ctx.translate(310, H * 0.48);
        ctx.rotate((-3.2 * Math.PI) / 180);
        roundedRectPath(ctx, -270, -148, 540, 296, 18);
        ctx.fillStyle = 'rgba(8,10,14,0.95)';
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 6;
        ctx.stroke();
        drawTypographyBlock(ctx, {
          title,
          x: -236,
          y: -120,
          maxWidth: 472,
          maxHeight: 240,
          maxFontSize: 72,
          minFontSize: 32,
          maxLines: 3,
          align: 'left',
          valign: 'middle',
        });
        ctx.restore();
      }
      break;
    }
  }

  if (options?.includeSafeArea) {
    drawSafeAreaGuide(ctx, W, H);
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
 * Automatically steps down JPEG quality until file size is under YouTube's 2 MB cap.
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
    // Immediate GPU/RAM cleanup for 2 GB RAM Android tablets
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Single-seek, single-canvas video frame extractor.
 * Never mutates, re-encodes, or deletes the original user video.
 */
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
