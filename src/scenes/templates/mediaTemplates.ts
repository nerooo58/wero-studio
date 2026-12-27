import { MediaScene } from '../../types';
import {
  drawRoundedRect,
  drawUnmodifiedMedia,
  drawWrappedText,
  getContrastText,
  getLuminance,
  hexToRgba,
} from '../../engine/canvasHelpers';
import { easeOutCubic, easeOutExpo, progress } from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';

/**
 * Helper to draw an empty placeholder frame inside any media window when no image/video is assigned yet.
 */
function drawEmptyMediaSlot(
  sctx: SceneRenderContext,
  box: { x: number; y: number; w: number; h: number },
  radius = 16
): void {
  const { ctx, palette, isPortrait } = sctx;
  ctx.save();
  ctx.fillStyle = hexToRgba(palette.card, 0.92);
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();

  ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 10]);
  drawRoundedRect(ctx, box.x + 2, box.y + 2, box.w - 4, box.h - 4, Math.max(4, radius - 2));
  ctx.stroke();
  ctx.setLineDash([]);

  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const iconScale = Math.min(1, Math.min(box.w, box.h) / 360);

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  const iw = 76 * iconScale;
  const ih = 56 * iconScale;
  drawRoundedRect(ctx, cx - iw / 2, cy - ih - 12 * iconScale, iw, ih, 8 * iconScale);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx - iw * 0.2, cy - ih * 0.65 - 12 * iconScale, 6 * iconScale, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - iw * 0.36, cy - 18 * iconScale);
  ctx.lineTo(cx - iw * 0.08, cy - ih * 0.45 - 12 * iconScale);
  ctx.lineTo(cx + iw * 0.12, cy - ih * 0.2 - 12 * iconScale);
  ctx.lineTo(cx + iw * 0.28, cy - ih * 0.4 - 12 * iconScale);
  ctx.lineTo(cx + iw * 0.4, cy - 18 * iconScale);
  ctx.stroke();

  if (box.h > 180) {
    ctx.font = `600 ${Math.max(16, Math.round((isPortrait ? 26 : 24) * Math.max(0.75, iconScale)))}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Medya Seçilmedi', cx, cy + 8 * iconScale, box.w - 32);

    ctx.font = `400 ${Math.max(13, Math.round((isPortrait ? 20 : 18) * Math.max(0.75, iconScale)))}px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText('Sağ panelden ekleyin', cx, cy + 44 * iconScale, box.w - 32);
  }
  ctx.restore();
}

/**
 * Draws the user's uploaded media inside a rectangle with STRICTLY zero filter, tint, or overlay.
 */
function drawRawInBox(
  sctx: SceneRenderContext,
  scene: MediaScene,
  box: { x: number; y: number; w: number; h: number },
  radius = 0,
  forceFit?: 'contain' | 'cover'
): void {
  const { ctx, mediaMap } = sctx;
  const asset = scene.mediaId ? mediaMap.get(scene.mediaId) : undefined;
  if (!asset || asset.width <= 0 || asset.height <= 0) {
    drawEmptyMediaSlot(sctx, box, radius);
    return;
  }

  ctx.save();
  if (radius > 0) {
    drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.clip();
  }
  ctx.filter = 'none';
  drawUnmodifiedMedia(ctx, asset.element, asset.width, asset.height, box, forceFit ?? scene.fit);
  ctx.restore();
}

export function renderMediaTemplate(scene: MediaScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(10, scene.templateId || 1));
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
      mediaSideBySideBadge(scene, sctx);
      break;
    case 10:
      mediaMinimalLowerThird(scene, sctx);
      break;
  }
}

// 1. Tam ekran (bozmadan)
function mediaFullscreen(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  const hasTitle = scene.showCaption && Boolean(scene.title.trim());
  const hasSub = scene.showCaption && Boolean(scene.subtitle.trim());
  const topBand = hasTitle ? (isPortrait ? 168 : 118) : 0;
  const bottomBand = hasSub
    ? (isPortrait ? 140 : 104) + (sctx.showWaveform ? 86 : 0)
    : sctx.showWaveform
    ? 96
    : 0;

  drawRawInBox(sctx, scene, {
    x: 0,
    y: topBand,
    w: width,
    h: Math.max(100, height - topBand - bottomBand),
  });

  const cp = easeOutCubic(progress(localTime, 0.1, 0.5));
  if (hasTitle) {
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, width, topBand);
    ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.1 : 0.1);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, topBand);
    ctx.lineTo(width, topBand);
    ctx.stroke();

    ctx.save();
    ctx.globalAlpha = cp;
    ctx.font = `700 ${isPortrait ? 44 : 38}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.title, width / 2, topBand / 2, width - 120);
    ctx.restore();
  }

  if (hasSub) {
    const sy = height - bottomBand;
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, sy, width, bottomBand);
    ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.1 : 0.1);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
    ctx.stroke();

    ctx.save();
    ctx.globalAlpha = cp;
    ctx.font = `400 ${isPortrait ? 30 : 26}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.subtitle, width / 2, sy + (bottomBand - (sctx.showWaveform ? 86 : 0)) / 2, width - 120);
    ctx.restore();
  }
}

// 2. Yuvarlak çerçeveli kart
function mediaRoundedCard(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait, mediaMap } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;
  drawStudioBackground(sctx, 'minimal');

  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 68 : 120;
  const topPad = isPortrait ? 104 : 68;
  const hasTitle = scene.showCaption && Boolean(scene.title.trim());
  const hasSub = scene.showCaption && Boolean(scene.subtitle.trim());
  const ep = easeOutExpo(progress(localTime, 0, 0.58));

  let frameTop = topPad;
  if (hasTitle) {
    ctx.save();
    ctx.globalAlpha = ep;
    ctx.font = `700 ${isPortrait ? 52 : 44}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    const th = drawWrappedText(ctx, scene.title, width / 2, topPad, width - padX * 2, isPortrait ? 62 : 52, {
      align: 'center',
      maxLines: 2,
    });
    ctx.restore();
    frameTop = topPad + th + 28;
  }

  const maxW = width - padX * 2;
  const maxH = Math.max(220, height - frameTop - safeBottom - (hasSub ? 100 : 0));
  const asset = scene.mediaId ? mediaMap.get(scene.mediaId) : undefined;
  let box = { x: padX, y: frameTop, w: maxW, h: maxH };
  if (asset && asset.width > 0 && asset.height > 0 && scene.fit === 'contain') {
    const sr = asset.width / asset.height;
    const br = maxW / maxH;
    const w = sr > br ? maxW : maxH * sr;
    const h = sr > br ? maxW / sr : maxH;
    box = { x: (width - w) / 2, y: frameTop + (maxH - h) / 2, w, h };
  }

  const scale = 0.95 + 0.05 * ep;
  ctx.save();
  ctx.translate(box.x + box.w / 2, box.y + box.h / 2);
  ctx.scale(scale, scale);
  ctx.translate(-(box.x + box.w / 2), -(box.y + box.h / 2));

  ctx.save();
  ctx.shadowColor = hexToRgba('#000000', isLight ? 0.14 : 0.42);
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 24);
  ctx.fill();
  ctx.restore();

  drawRawInBox(sctx, scene, box, 24);

  ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.12 : 0.14);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 24);
  ctx.stroke();
  ctx.restore();

  if (hasSub) {
    ctx.save();
    ctx.globalAlpha = ep;
    ctx.font = `400 ${isPortrait ? 30 : 26}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, width / 2, box.y + box.h + 26, maxW, isPortrait ? 40 : 36, {
      align: 'center',
      maxLines: 2,
    });
    ctx.restore();
  }
}

// 3. Yatay bölünmüş ekran (medya + yazı)
function mediaHorizontalSplit(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0, 0.65));

  if (!isPortrait) {
    // Left half solid text panel, right half pure media
    const splitX = width * 0.42;
    ctx.fillStyle = palette.card;
    ctx.fillRect(0, 0, splitX, height);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(splitX - 4, 0, 4, height);

    drawRawInBox(sctx, scene, {
      x: splitX,
      y: 0,
      w: width - splitX,
      h: height - (sctx.showWaveform ? 104 : 0),
    });

    if (scene.showCaption) {
      const pad = 88;
      const maxTW = splitX - pad * 2;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.fillStyle = palette.accent;
      drawRoundedRect(ctx, pad, height * 0.32, 72 * p, 6, 3);
      ctx.fill();

      ctx.font = `800 58px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      const th = drawWrappedText(ctx, scene.title, pad, height * 0.32 + 34, maxTW, 66, { maxLines: 3 });

      if (scene.subtitle.trim()) {
        ctx.font = `400 28px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        drawWrappedText(ctx, scene.subtitle, pad, height * 0.32 + 34 + th + 24, maxTW, 40, { maxLines: 4 });
      }
      ctx.restore();
    }
  } else {
    // Top media, bottom text panel on 9:16
    const mediaH = height * 0.56;
    drawRawInBox(sctx, scene, { x: 0, y: 0, w: width, h: mediaH });

    ctx.fillStyle = palette.card;
    ctx.fillRect(0, mediaH, width, height - mediaH);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(0, mediaH, width, 5);

    if (scene.showCaption) {
      const pad = 72;
      const maxTW = width - pad * 2;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.font = `800 54px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      const th = drawWrappedText(ctx, scene.title, pad, mediaH + 72, maxTW, 62, { maxLines: 2 });
      if (scene.subtitle.trim()) {
        ctx.font = `400 30px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        drawWrappedText(ctx, scene.subtitle, pad, mediaH + 72 + th + 22, maxTW, 42, { maxLines: 3 });
      }
      ctx.restore();
    }
    void safeBottom;
  }
}

// 4. Telefon mockup çerçevesi
function mediaPhoneMockup(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'radial');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0, 0.72));

  const phoneH = isPortrait ? 1120 : 810;
  const phoneW = Math.round(phoneH * 0.51);
  const bezel = 16;
  const phoneX = isPortrait ? (width - phoneW) / 2 : width * 0.64 - phoneW / 2;
  const phoneY = isPortrait ? 130 + (1 - p) * 40 : (height - safeBottom - phoneH) / 2 + (1 - p) * 40;

  // Phone outer chassis
  ctx.save();
  ctx.globalAlpha = p;
  ctx.shadowColor = hexToRgba('#000000', 0.45);
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 20;
  ctx.fillStyle = '#0A0C10';
  drawRoundedRect(ctx, phoneX, phoneY, phoneW, phoneH, 48);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = hexToRgba('#FFFFFF', 0.18);
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, phoneX, phoneY, phoneW, phoneH, 48);
  ctx.stroke();

  // Inner screen with pure unmodified media
  const screenBox = {
    x: phoneX + bezel,
    y: phoneY + bezel,
    w: phoneW - bezel * 2,
    h: phoneH - bezel * 2,
  };
  ctx.fillStyle = '#11141B';
  drawRoundedRect(ctx, screenBox.x, screenBox.y, screenBox.w, screenBox.h, 36);
  ctx.fill();
  drawRawInBox(sctx, scene, screenBox, 36);

  // Small unobtrusive top notch bar above screen edge
  ctx.fillStyle = '#0A0C10';
  drawRoundedRect(ctx, phoneX + phoneW / 2 - 48, phoneY + 12, 96, 20, 10);
  ctx.fill();

  // Side / Bottom caption
  if (scene.showCaption) {
    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.2, 0.58));
    if (!isPortrait) {
      const tx = 132;
      const maxTW = width * 0.4;
      ctx.fillStyle = palette.accent;
      drawRoundedRect(ctx, tx, height * 0.34, 72, 6, 3);
      ctx.fill();
      ctx.font = `800 62px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      const th = drawWrappedText(ctx, scene.title, tx, height * 0.34 + 34, maxTW, 70, { maxLines: 3 });
      if (scene.subtitle.trim()) {
        ctx.font = `400 28px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        drawWrappedText(ctx, scene.subtitle, tx, height * 0.34 + 34 + th + 22, maxTW, 40, { maxLines: 3 });
      }
    } else {
      const ty = phoneY + phoneH + 54;
      ctx.font = `700 46px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      const th = drawWrappedText(ctx, scene.title, width / 2, ty, width - 120, 56, {
        align: 'center',
        maxLines: 2,
      });
      if (scene.subtitle.trim()) {
        ctx.font = `400 28px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        drawWrappedText(ctx, scene.subtitle, width / 2, ty + th + 16, width - 120, 38, {
          align: 'center',
          maxLines: 2,
        });
      }
    }
    ctx.restore();
  }
}

// 5. Tablet/monitör çerçevesi
function mediaMonitorMockup(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0, 0.68));

  const monW = isPortrait ? width - 110 : 1240;
  const monH = isPortrait ? 600 : 700;
  const monX = (width - monW) / 2;
  const hasTitle = scene.showCaption && Boolean(scene.title.trim());
  const topOffset = hasTitle ? (isPortrait ? 300 : 112) : isPortrait ? 380 : 90;
  const monY = topOffset + (1 - p) * 28;
  const bezel = isPortrait ? 18 : 22;

  if (hasTitle) {
    ctx.save();
    ctx.globalAlpha = p;
    ctx.font = `700 ${isPortrait ? 48 : 42}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.title, width / 2, isPortrait ? 150 : 48, width - 120);
    ctx.restore();
  }

  // Stand neck + base
  const standTop = monY + monH;
  ctx.save();
  ctx.globalAlpha = p;
  ctx.fillStyle = '#1E242E';
  ctx.fillRect(width / 2 - 48, standTop, 96, 62);
  drawRoundedRect(ctx, width / 2 - 140, standTop + 56, 280, 18, 9);
  ctx.fill();

  // Monitor outer frame
  ctx.save();
  ctx.shadowColor = hexToRgba('#000000', 0.45);
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 20;
  ctx.fillStyle = '#0D1015';
  drawRoundedRect(ctx, monX, monY, monW, monH, 24);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = hexToRgba('#FFFFFF', 0.16);
  ctx.lineWidth = 2.5;
  drawRoundedRect(ctx, monX, monY, monW, monH, 24);
  ctx.stroke();

  // Screen with raw unmodified media
  const screenBox = {
    x: monX + bezel,
    y: monY + bezel,
    w: monW - bezel * 2,
    h: monH - bezel * 2 - 14,
  };
  ctx.fillStyle = '#050608';
  drawRoundedRect(ctx, screenBox.x, screenBox.y, screenBox.w, screenBox.h, 10);
  ctx.fill();
  drawRawInBox(sctx, scene, screenBox, 10);

  if (scene.showCaption && scene.subtitle.trim()) {
    ctx.font = `400 ${isPortrait ? 30 : 25}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    const subY = Math.min(height - safeBottom - 44, standTop + 100);
    drawWrappedText(ctx, scene.subtitle, width / 2, subY, width - 160, 36, {
      align: 'center',
      maxLines: 2,
    });
  }
  ctx.restore();
}

// 6. Polaroid/fotoğraf masası
function mediaPolaroid(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0, 0.72));

  const cardW = isPortrait ? 820 : 880;
  const cardH = isPortrait ? 1040 : 790;
  const border = 36;
  const bottomMargin = isPortrait ? 210 : 158;
  const cx = width / 2;
  const cy = (height - safeBottom) / 2;

  ctx.save();
  ctx.translate(cx, cy + (1 - p) * 60);
  ctx.rotate(-0.045 * p + Math.sin(localTime * 0.5) * 0.008);

  ctx.save();
  ctx.shadowColor = hexToRgba('#000000', 0.42);
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 24;
  ctx.fillStyle = '#FAFAF7';
  drawRoundedRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 10);
  ctx.fill();
  ctx.restore();

  // Crisp unmodified media inside photo window
  drawRawInBox(
    sctx,
    scene,
    {
      x: -cardW / 2 + border,
      y: -cardH / 2 + border,
      w: cardW - border * 2,
      h: cardH - border - bottomMargin,
    },
    2
  );

  // Caption written on clean lower polaroid strip
  if (scene.showCaption) {
    const textY = cardH / 2 - bottomMargin + 28;
    ctx.font = `700 ${isPortrait ? 40 : 34}px ${FONT_DISPLAY}`;
    ctx.fillStyle = '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.title || 'Anı', 0, textY, cardW - 96);

    if (scene.subtitle.trim()) {
      ctx.font = `400 ${isPortrait ? 24 : 22}px ${FONT_BODY}`;
      ctx.fillStyle = '#52525B';
      ctx.fillText(scene.subtitle, 0, textY + (isPortrait ? 56 : 48), cardW - 96);
    }
  }
  ctx.restore();
}

// 7. Çapraz kırpma pencere (video orijinal oynar)
function mediaDiagonalWindow(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const p = easeOutExpo(progress(localTime, 0, 0.72));

  // Diagonal clipped viewport polygon (media pixels inside stay 100% unmodified)
  ctx.save();
  ctx.beginPath();
  if (!isPortrait) {
    const cutX = width * (0.44 + (1 - p) * 0.25);
    ctx.moveTo(cutX + 120, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, height);
    ctx.lineTo(cutX - 120, height);
    ctx.closePath();
    ctx.clip();

    drawRawInBox(
      sctx,
      scene,
      {
        x: cutX - 130,
        y: 0,
        w: width - (cutX - 130),
        h: height,
      },
      0,
      'cover'
    );
  } else {
    const cutY = height * (0.4 + (1 - p) * 0.15);
    ctx.moveTo(0, cutY - 70);
    ctx.lineTo(width, cutY + 70);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.clip();

    drawRawInBox(
      sctx,
      scene,
      {
        x: 0,
        y: cutY - 80,
        w: width,
        h: height - (cutY - 80),
      },
      0,
      'cover'
    );
  }
  ctx.restore();

  // Sharp accent edge along diagonal cut
  ctx.save();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 8;
  ctx.beginPath();
  if (!isPortrait) {
    const cutX = width * (0.44 + (1 - p) * 0.25);
    ctx.moveTo(cutX + 120, 0);
    ctx.lineTo(cutX - 120, height);
  } else {
    const cutY = height * (0.4 + (1 - p) * 0.15);
    ctx.moveTo(0, cutY - 70);
    ctx.lineTo(width, cutY + 70);
  }
  ctx.stroke();
  ctx.restore();

  if (scene.showCaption) {
    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.18, 0.55));
    if (!isPortrait) {
      const tx = 112;
      const maxTW = width * 0.34;
      ctx.font = `800 58px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      const th = drawWrappedText(ctx, scene.title, tx, height * 0.33, maxTW, 66, { maxLines: 3 });
      if (scene.subtitle.trim()) {
        ctx.font = `400 26px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        drawWrappedText(ctx, scene.subtitle, tx, height * 0.33 + th + 20, maxTW, 38, { maxLines: 3 });
      }
    } else {
      const tx = 72;
      ctx.font = `800 58px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      const th = drawWrappedText(ctx, scene.title, tx, 170, width - 144, 66, { maxLines: 2 });
      if (scene.subtitle.trim()) {
        ctx.font = `400 28px ${FONT_BODY}`;
        ctx.fillStyle = palette.muted;
        drawWrappedText(ctx, scene.subtitle, tx, 170 + th + 18, width - 144, 38, { maxLines: 2 });
      }
    }
    ctx.restore();
  }
}

// 8. Üst/alt haber bandı
function mediaNewsBands(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const p = easeOutExpo(progress(localTime, 0, 0.55));

  const topH = isPortrait ? 132 : 92;
  const wavePad = sctx.showWaveform ? 96 : 0;
  const botH = (isPortrait ? 200 : 148) + wavePad;

  // Center pure unmodified media between solid broadcast bands
  drawRawInBox(sctx, scene, {
    x: 0,
    y: topH,
    w: width,
    h: Math.max(120, height - topH - botH),
  });

  // Top solid band
  ctx.fillStyle = palette.card;
  ctx.fillRect(0, 0, width, topH);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, topH - 5, width * p, 5);

  ctx.save();
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, 48, topH / 2 - 18, 128, 36, 6);
  ctx.fill();
  ctx.font = `700 18px ${FONT_MONO}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ÖNE ÇIKAN', 112, topH / 2 + 1);
  ctx.restore();

  // Bottom solid broadcast lower-third band
  const by = height - botH;
  ctx.fillStyle = palette.card;
  ctx.fillRect(0, by, width, botH);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, by, 14, botH - wavePad);

  if (scene.showCaption) {
    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.14, 0.48));
    ctx.font = `800 ${isPortrait ? 44 : 42}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.title, 48, by + (isPortrait ? 38 : 28), width - 96);

    if (scene.subtitle.trim()) {
      ctx.font = `400 ${isPortrait ? 28 : 25}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(scene.subtitle, 48, by + (isPortrait ? 102 : 84), width - 96);
    }
    ctx.restore();
  }
}

// 9. Yan yana iki alan (medya + başlık rozeti)
function mediaSideBySideBadge(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0, 0.65));

  if (!isPortrait) {
    const pad = 92;
    const gap = 52;
    const badgeW = 460;
    const mediaBox = {
      x: pad,
      y: 92,
      w: width - pad * 2 - badgeW - gap,
      h: height - 92 - safeBottom - 32,
    };

    ctx.save();
    ctx.translate((1 - p) * -40, 0);
    ctx.fillStyle = palette.card;
    drawRoundedRect(ctx, mediaBox.x, mediaBox.y, mediaBox.w, mediaBox.h, 22);
    ctx.fill();
    drawRawInBox(sctx, scene, mediaBox, 22);
    ctx.restore();

    const bx = mediaBox.x + mediaBox.w + gap;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, bx, mediaBox.y, badgeW, mediaBox.h * 0.64, 22);
    ctx.fill();

    const ink = getContrastText(palette.accent);
    ctx.font = `800 48px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink;
    const th = drawWrappedText(ctx, scene.title, bx + 42, mediaBox.y + 56, badgeW - 84, 56, {
      maxLines: 3,
    });
    if (scene.subtitle.trim()) {
      ctx.font = `500 25px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(ink, 0.86);
      drawWrappedText(ctx, scene.subtitle, bx + 42, mediaBox.y + 56 + th + 24, badgeW - 84, 36, {
        maxLines: 4,
      });
    }
    ctx.restore();
  } else {
    const pad = 64;
    const mediaBox = { x: pad, y: 120, w: width - pad * 2, h: 920 };
    drawRawInBox(sctx, scene, mediaBox, 24);

    const by = mediaBox.y + mediaBox.h + 44;
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, pad, by, width - pad * 2, Math.max(220, height - by - safeBottom - 20), 22);
    ctx.fill();
    const ink = getContrastText(palette.accent);
    ctx.font = `800 48px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink;
    const th = drawWrappedText(ctx, scene.title, pad + 42, by + 44, width - pad * 2 - 84, 56, { maxLines: 2 });
    if (scene.subtitle.trim()) {
      ctx.font = `500 28px ${FONT_BODY}`;
      ctx.fillStyle = hexToRgba(ink, 0.86);
      drawWrappedText(ctx, scene.subtitle, pad + 42, by + 44 + th + 18, width - pad * 2 - 84, 38, { maxLines: 3 });
    }
  }
}

// 10. Sade alt yazı bandı
function mediaMinimalLowerThird(scene: MediaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  const wavePad = sctx.showWaveform ? 96 : 0;
  const barH = (scene.showCaption ? (isPortrait ? 190 : 138) : 0) + wavePad;
  drawRawInBox(sctx, scene, {
    x: 0,
    y: 0,
    w: width,
    h: Math.max(120, height - barH),
  });

  if (scene.showCaption) {
    const p = easeOutExpo(progress(localTime, 0.1, 0.55));
    const y = height - barH;
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, y, width, barH);
    ctx.strokeStyle = hexToRgba(palette.text, 0.14);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();

    ctx.save();
    ctx.globalAlpha = p;
    const px = isPortrait ? 64 : 104;
    ctx.fillStyle = palette.accent;
    ctx.fillRect(px, y + (isPortrait ? 38 : 34), 6, isPortrait ? 92 : 66);
    ctx.font = `700 ${isPortrait ? 42 : 38}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.title, px + 26, y + (isPortrait ? 36 : 30), width - px * 2 - 26);

    if (scene.subtitle.trim()) {
      ctx.font = `400 ${isPortrait ? 28 : 24}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(scene.subtitle, px + 26, y + (isPortrait ? 92 : 76), width - px * 2 - 26);
    }
    ctx.restore();
  }
}
