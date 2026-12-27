import { TitleScene } from '../../types';
import {
  drawRoundedRect,
  drawWrappedText,
  getContrastText,
  getLuminance,
  hexToRgba,
  wrapTextLines,
} from '../../engine/canvasHelpers';
import { easeInOutCubic, easeOutBack, easeOutCubic, easeOutExpo, progress } from '../../engine/easing';
import {
  drawCornerBrackets,
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';

export function renderTitleTemplate(scene: TitleScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(10, scene.templateId || 1));
  switch (id) {
    case 1:
      titleKineticBurst(scene, sctx);
      break;
    case 2:
      titleTypewriter(scene, sctx);
      break;
    case 3:
      titleDiagonalRibbon(scene, sctx);
      break;
    case 4:
      titleSplitCurtain(scene, sctx);
      break;
    case 5:
      titleGiantBgType(scene, sctx);
      break;
    case 6:
      titleCinematicBadge(scene, sctx);
      break;
    case 7:
      titleFrameDraw(scene, sctx);
      break;
    case 8:
      titleSlidingStack(scene, sctx);
      break;
    case 9:
      titleMinimalCircle(scene, sctx);
      break;
    case 10:
      titleDynamicAction(scene, sctx);
      break;
  }
}

// 1. Kinetik patlama
function titleKineticBurst(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;
  drawStudioBackground(sctx, 'grid');

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;

  // Radial exploding vector rays
  const burstP = easeOutExpo(progress(localTime, 0, 0.9));
  const rayFade = 1 - easeInOutCubic(progress(localTime, 0.85, 0.9)) * 0.55;
  ctx.save();
  ctx.translate(cx, cy);
  const rays = 14;
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2 + localTime * 0.08;
    const inner = (isPortrait ? 180 : 210) + burstP * (isPortrait ? 110 : 180);
    const outer = inner + (i % 2 === 0 ? 110 : 62) * (1 - progress(localTime, 0.6, 1.4) * 0.45);
    ctx.strokeStyle = hexToRgba(i % 2 === 0 ? palette.accent : palette.text, (isLight ? 0.35 : 0.38) * rayFade);
    ctx.lineWidth = i % 2 === 0 ? 4 : 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
    ctx.stroke();
  }
  ctx.restore();

  // Center kinetic punch text
  const pScale = easeOutBack(progress(localTime, 0.1, 0.62));
  const subP = easeOutCubic(progress(localTime, 0.45, 0.55));
  const maxW = isPortrait ? width - 130 : width * 0.72;
  const tSize = isPortrait ? 96 : 118;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(0.68 + 0.32 * pScale, 0.68 + 0.32 * pScale);
  ctx.globalAlpha = easeOutCubic(progress(localTime, 0.08, 0.35));

  if (scene.kicker.trim()) {
    ctx.font = `700 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(scene.kicker.toLocaleUpperCase('tr-TR'), 0, -(isPortrait ? 140 : 120));
  }

  ctx.font = `800 ${tSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const lines = wrapTextLines(ctx, scene.title, maxW, 3);
  const lh = tSize * 1.06;
  const startY = -((lines.length * lh) / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  lines.forEach((line, i) => {
    ctx.fillText(line, 0, startY + i * lh);
  });
  ctx.restore();

  if (scene.subtitle.trim()) {
    ctx.save();
    ctx.globalAlpha = subP;
    const sSize = isPortrait ? 34 : 30;
    ctx.font = `400 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, cy + (isPortrait ? 185 : 155) + (1 - subP) * 18, maxW * 0.9, sSize * 1.4, {
      align: 'center',
      maxLines: 2,
    });
    ctx.restore();
  }
}

// 2. Daktilo + imleç
function titleTypewriter(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;
  drawStudioBackground(sctx, 'minimal');

  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 72 : 140;
  const panelW = width - padX * 2;
  const panelH = isPortrait ? 780 : 540;
  const panelX = padX;
  const panelY = (height - safeBottom - panelH) / 2;

  const boxP = easeOutExpo(progress(localTime, 0, 0.55));
  ctx.save();
  ctx.globalAlpha = boxP;
  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, panelX, panelY + (1 - boxP) * 24, panelW, panelH, 24);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.1 : 0.11);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, panelX, panelY + (1 - boxP) * 24, panelW, panelH, 24);
  ctx.stroke();

  // Subtle top bar header dots (window controls)
  const headerY = panelY + 42 + (1 - boxP) * 24;
  ctx.fillStyle = hexToRgba(palette.muted, 0.45);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(panelX + 44 + i * 24, headerY, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = hexToRgba(palette.text, 0.08);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(panelX, headerY + 32);
  ctx.lineTo(panelX + panelW, headerY + 32);
  ctx.stroke();

  if (scene.kicker.trim()) {
    ctx.font = `500 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.kicker.toLocaleUpperCase('tr-TR'), panelX + panelW - 42, headerY);
  }

  // Typewriter text reveal
  const fullText = scene.title || '';
  const typeDur = Math.max(0.9, Math.min(2.2, fullText.length * 0.06));
  const charCount = Math.floor(progress(localTime, 0.25, typeDur) * fullText.length);
  const shown = fullText.slice(0, charCount);

  const innerX = panelX + (isPortrait ? 48 : 74);
  const maxTextW = panelW - (isPortrait ? 96 : 148);
  const tSize = isPortrait ? 68 : 82;
  const lh = tSize * 1.18;
  ctx.font = `700 ${tSize}px ${FONT_MONO}`;
  const fullLines = wrapTextLines(ctx, fullText, maxTextW, 3);
  const shownLines = wrapTextLines(ctx, shown, maxTextW, 3);

  const textStartY = panelY + (isPortrait ? 210 : 155) + (1 - boxP) * 24;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  shownLines.forEach((line, idx) => {
    ctx.fillText(line, innerX, textStartY + idx * lh);
  });

  // Blinking crisp cursor at end of last typed line
  const blink = Math.floor(localTime * 2.4) % 2 === 0 || charCount < fullText.length;
  if (blink) {
    const lastIdx = Math.max(0, shownLines.length - 1);
    const lastLine = shownLines[lastIdx] || '';
    const cursorX = innerX + ctx.measureText(lastLine).width + 6;
    const cursorY = textStartY + lastIdx * lh + 4;
    ctx.fillStyle = palette.accent;
    ctx.fillRect(cursorX, cursorY, 10, tSize * 0.94);
  }

  // Subtitle below
  if (scene.subtitle.trim()) {
    const subP = easeOutCubic(progress(localTime, 0.35 + typeDur * 0.65, 0.55));
    ctx.globalAlpha = subP * boxP;
    const subY = textStartY + Math.max(1, fullLines.length) * lh + 34;
    const sSize = isPortrait ? 30 : 28;
    ctx.font = `400 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, innerX, subY, maxTextW, sSize * 1.42, { maxLines: 3 });
  }
  ctx.restore();
}

// 3. Çapraz şerit bant
function titleDiagonalRibbon(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;

  const ribbonP = easeOutExpo(progress(localTime, 0, 0.72));
  const textP = easeOutExpo(progress(localTime, 0.2, 0.65));

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.14);

  const diagW = Math.hypot(width, height) * 1.25;
  const bandH = isPortrait ? 270 : 240;

  // Secondary offset dark/card ribbon
  ctx.save();
  ctx.translate((1 - ribbonP) * -width * 0.9, isPortrait ? 52 : 44);
  ctx.fillStyle = palette.card;
  ctx.fillRect(-diagW / 2, -bandH / 2, diagW, bandH);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
  ctx.lineWidth = 3;
  ctx.strokeRect(-diagW / 2, -bandH / 2, diagW, bandH);
  ctx.restore();

  // Main sweeping accent ribbon
  ctx.save();
  ctx.translate((1 - ribbonP) * width * 0.9, 0);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(-diagW / 2, -bandH / 2, diagW, bandH);

  // Kicker + Headline inside ribbon
  ctx.globalAlpha = textP;
  const ink = getContrastText(palette.accent);
  ctx.fillStyle = ink;
  const maxW = isPortrait ? width * 0.88 : width * 0.76;
  const tSize = isPortrait ? 78 : 96;
  ctx.font = `800 ${tSize}px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(scene.title, 0, scene.kicker.trim() ? 14 : 0, maxW);

  if (scene.kicker.trim()) {
    ctx.font = `700 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(ink, 0.85);
    ctx.fillText(scene.kicker.toLocaleUpperCase('tr-TR'), 0, -(isPortrait ? 62 : 66), maxW);
  }
  ctx.restore();

  ctx.restore();

  // Calm subtitle below ribbon
  if (scene.subtitle.trim()) {
    const subP = easeOutCubic(progress(localTime, 0.45, 0.6));
    ctx.save();
    ctx.globalAlpha = subP;
    const sSize = isPortrait ? 34 : 30;
    ctx.font = `500 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    drawWrappedText(ctx, scene.subtitle, cx, cy + (isPortrait ? 235 : 210) + (1 - subP) * 16, isPortrait ? width - 120 : width * 0.68, sSize * 1.4, {
      align: 'center',
      maxLines: 2,
    });
    ctx.restore();
  }
}

// 4. Bölünmüş perde açılış
function titleSplitCurtain(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.5;

  // Content underneath revealed as curtains part
  const textP = easeOutExpo(progress(localTime, 0.2, 0.65));
  const maxW = isPortrait ? width - 120 : width * 0.72;
  const tSize = isPortrait ? 90 : 112;

  ctx.save();
  ctx.globalAlpha = textP;
  if (scene.kicker.trim()) {
    ctx.font = `600 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(scene.kicker.toLocaleUpperCase('tr-TR'), cx, cy - (isPortrait ? 130 : 120));
  }
  ctx.font = `800 ${tSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const lines = wrapTextLines(ctx, scene.title, maxW, 3);
  const lh = tSize * 1.08;
  const startY = cy - (lines.length * lh) / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, cx, startY + i * lh));

  if (scene.subtitle.trim()) {
    const sSize = isPortrait ? 34 : 30;
    ctx.font = `400 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, startY + lines.length * lh + 32, maxW * 0.88, sSize * 1.4, {
      align: 'center',
      maxLines: 2,
    });
  }
  ctx.restore();

  // Dual sliding curtains parting left/right
  const curtainP = easeInOutCubic(progress(localTime, 0.08, 0.85));
  const panelW = width / 2;
  const openOffset = panelW * curtainP;

  if (curtainP < 0.999) {
    ctx.save();
    ctx.fillStyle = palette.card;
    ctx.fillRect(-openOffset, 0, panelW, height);
    ctx.fillRect(width / 2 + openOffset, 0, panelW, height);

    // Crisp accent edge on inner seam
    ctx.fillStyle = palette.accent;
    ctx.fillRect(panelW - openOffset - 6, 0, 6, height);
    ctx.fillRect(width / 2 + openOffset, 0, 6, height);
    ctx.restore();
  }
}

// 5. Dev arka plan tipografi
function titleGiantBgType(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;
  drawStudioBackground(sctx, 'minimal');

  const safeBottom = getWaveformSafeBottom(sctx);
  const cy = (height - safeBottom) * 0.49;

  // Scrolling oversized outlined background word
  const bgWord = (scene.kicker.trim() || scene.title.split(' ')[0] || 'KODLA').toLocaleUpperCase('tr-TR');
  const bgSize = isPortrait ? 260 : 320;
  const scrollX = (localTime * 95) % (width + 400);

  ctx.save();
  ctx.font = `800 ${bgSize}px ${FONT_DISPLAY}`;
  ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.09 : 0.085);
  ctx.lineWidth = 3;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const rep = `${bgWord}   ${bgWord}   ${bgWord}`;
  ctx.strokeText(rep, -scrollX, cy - (isPortrait ? 160 : 120));
  ctx.strokeText(rep, -width * 0.4 + scrollX * 0.65, cy + (isPortrait ? 160 : 140));
  ctx.restore();

  // Sharp foreground headline card
  const enterP = easeOutExpo(progress(localTime, 0.1, 0.7));
  const maxW = isPortrait ? width - 120 : width * 0.74;
  const padX = isPortrait ? 64 : 112;
  const tSize = isPortrait ? 86 : 108;
  ctx.font = `800 ${tSize}px ${FONT_DISPLAY}`;
  const lines = wrapTextLines(ctx, scene.title, maxW, 3);
  const lh = tSize * 1.08;
  const startY = cy - (lines.length * lh) / 2 - 24;

  ctx.save();
  ctx.globalAlpha = enterP;
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, padX, startY - 30, 88 * enterP, 7, 4);
  ctx.fill();

  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  lines.forEach((line, i) => {
    const lp = easeOutExpo(progress(localTime, 0.12 + i * 0.09, 0.62));
    ctx.fillText(line, padX + (1 - lp) * -45, startY + i * lh);
  });

  if (scene.subtitle.trim()) {
    const sSize = isPortrait ? 34 : 30;
    ctx.font = `500 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, padX, startY + lines.length * lh + 26, maxW * 0.85, sSize * 1.4, {
      align: 'left',
      maxLines: 2,
    });
  }
  ctx.restore();
}

// 6. Rozetli sinematik başlık
function titleCinematicBadge(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;

  // Cinematic letterbox bars sliding in
  const barP = easeOutExpo(progress(localTime, 0, 0.7));
  const barH = (isPortrait ? 130 : 96) * barP;
  ctx.fillStyle = '#050608';
  ctx.fillRect(0, 0, width, barH);
  ctx.fillRect(0, height - barH, width, barH);

  // Subtle horizontal rule lines
  const lineW = (isPortrait ? 520 : 780) * barP;
  ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - lineW / 2, cy - (isPortrait ? 185 : 152));
  ctx.lineTo(cx + lineW / 2, cy - (isPortrait ? 185 : 152));
  ctx.moveTo(cx - lineW / 2, cy + (isPortrait ? 185 : 152));
  ctx.lineTo(cx + lineW / 2, cy + (isPortrait ? 185 : 152));
  ctx.stroke();

  // Emblem badge above title
  const badgeP = easeOutBack(progress(localTime, 0.14, 0.6));
  const badgeLabel = (scene.kicker.trim() || 'SUNUM').toLocaleUpperCase('tr-TR');
  ctx.save();
  ctx.translate(cx, cy - (isPortrait ? 185 : 152));
  ctx.scale(badgeP, badgeP);
  ctx.font = `700 ${isPortrait ? 20 : 18}px ${FONT_MONO}`;
  const bw = Math.max(160, ctx.measureText(badgeLabel).width + 54);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, -bw / 2, -24, bw, 48, 24);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeLabel, 0, 1);
  ctx.restore();

  // Wide calm cinematic title
  const tP = easeOutCubic(progress(localTime, 0.28, 0.72));
  ctx.save();
  ctx.globalAlpha = tP;
  const maxW = isPortrait ? width - 120 : width * 0.78;
  const tSize = isPortrait ? 82 : 102;
  ctx.font = `700 ${tSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const lines = wrapTextLines(ctx, scene.title, maxW, 2);
  const lh = tSize * 1.1;
  const sy = cy - (lines.length * lh) / 2 - (scene.subtitle.trim() ? 22 : 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, cx, sy + i * lh + (1 - tP) * 14));

  if (scene.subtitle.trim()) {
    const sSize = isPortrait ? 32 : 28;
    ctx.font = `400 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, sy + lines.length * lh + 22, maxW * 0.85, sSize * 1.4, {
      align: 'center',
      maxLines: 2,
    });
  }
  ctx.restore();
}

// 7. Çerçeve çizim animasyonu
function titleFrameDraw(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');

  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 84 : 180;
  const fw = width - padX * 2;
  const fh = isPortrait ? 680 : 520;
  const fx = padX;
  const fy = (height - safeBottom - fh) / 2;

  // Perimeter stroke-draw animation
  const drawP = easeInOutCubic(progress(localTime, 0, 0.95));
  const perim = (fw + fh) * 2;
  ctx.save();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 5;
  ctx.setLineDash([perim, perim]);
  ctx.lineDashOffset = perim * (1 - drawP);
  ctx.strokeRect(fx, fy, fw, fh);
  ctx.setLineDash([]);

  // Small crisp inner hairline frame
  ctx.strokeStyle = hexToRgba(palette.text, 0.16 * drawP);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(fx + 22, fy + 22, fw - 44, fh - 44);
  ctx.restore();

  const textP = easeOutExpo(progress(localTime, 0.3, 0.65));
  const cx = width / 2;
  const maxW = fw - (isPortrait ? 88 : 140);

  ctx.save();
  ctx.globalAlpha = textP;
  if (scene.kicker.trim()) {
    ctx.font = `600 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.kicker.toLocaleUpperCase('tr-TR'), cx, fy + 68);
  }

  const tSize = isPortrait ? 78 : 96;
  ctx.font = `800 ${tSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const lines = wrapTextLines(ctx, scene.title, maxW, 3);
  const lh = tSize * 1.1;
  const sy = fy + fh / 2 - (lines.length * lh) / 2 - (scene.subtitle.trim() ? 18 : 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, cx, sy + i * lh + (1 - textP) * 18));

  if (scene.subtitle.trim()) {
    const sSize = isPortrait ? 30 : 28;
    ctx.font = `400 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, sy + lines.length * lh + 26, maxW * 0.9, sSize * 1.4, {
      align: 'center',
      maxLines: 2,
    });
  }
  ctx.restore();
}

// 8. Kayan satır yığını
function titleSlidingStack(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');

  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 72 : 128;
  const maxW = width - padX * 2;

  const tSize = isPortrait ? 90 : 108;
  const lh = tSize * 1.14;
  ctx.font = `800 ${tSize}px ${FONT_DISPLAY}`;
  const lines = wrapTextLines(ctx, scene.title, maxW, 3);
  const totalH = lines.length * lh + 110;
  const startY = (height - safeBottom - totalH) / 2;

  lines.forEach((line, i) => {
    const dir = i % 2 === 0 ? -1 : 1;
    const lp = easeOutExpo(progress(localTime, 0.08 + i * 0.14, 0.72));
    const offsetX = (1 - lp) * dir * (width * 0.55);
    const y = startY + i * lh;

    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.06 + i * 0.14, 0.45));
    ctx.fillStyle = i === 1 ? palette.accent : palette.card;
    const tw = Math.min(maxW, ctx.measureText(line).width + 64);
    const bx = i % 2 === 0 ? padX : width - padX - tw;
    drawRoundedRect(ctx, bx + offsetX, y, tw, lh - 14, 14);
    ctx.fill();

    ctx.font = `800 ${tSize * 0.84}px ${FONT_DISPLAY}`;
    ctx.fillStyle = i === 1 ? getContrastText(palette.accent) : palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(line, bx + offsetX + 32, y + (lh - 14) / 2 + 2, tw - 64);
    ctx.restore();
  });

  if (scene.subtitle.trim()) {
    const sp = easeOutCubic(progress(localTime, 0.5, 0.6));
    ctx.save();
    ctx.globalAlpha = sp;
    const sSize = isPortrait ? 32 : 30;
    ctx.font = `500 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, padX, startY + lines.length * lh + 26 + (1 - sp) * 14, maxW * 0.88, sSize * 1.4, {
      align: 'left',
      maxLines: 2,
    });
    ctx.restore();
  }
}

// 9. Minimal odak daire
function titleMinimalCircle(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  drawCornerBrackets(sctx, 0.2);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;

  // Expanding minimal concentric focus rings
  const ringP = easeOutExpo(progress(localTime, 0, 1.1));
  const breathe = Math.sin(localTime * 1.4) * 6;
  const baseR = isPortrait ? 320 : 295;

  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.36);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, baseR * ringP + breathe, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = hexToRgba(palette.text, 0.14);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, (baseR + 70) * easeOutCubic(progress(localTime, 0.18, 1.0)), 0, Math.PI * 2);
  ctx.stroke();

  // Accent dot orbiting gently on outer ring
  const orbAngle = -Math.PI / 2 + localTime * 0.45;
  const ox = cx + Math.cos(orbAngle) * baseR * ringP;
  const oy = cy + Math.sin(orbAngle) * baseR * ringP;
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(ox, oy, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const textP = easeOutCubic(progress(localTime, 0.22, 0.7));
  ctx.save();
  ctx.globalAlpha = textP;
  const maxW = isPortrait ? width - 160 : width * 0.56;
  const tSize = isPortrait ? 78 : 92;
  ctx.font = `700 ${tSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const lines = wrapTextLines(ctx, scene.title, maxW, 3);
  const lh = tSize * 1.1;
  const sy = cy - (lines.length * lh) / 2 - (scene.subtitle.trim() ? 24 : 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  lines.forEach((l, i) => ctx.fillText(l, cx, sy + i * lh + (1 - textP) * 14));

  if (scene.subtitle.trim()) {
    const sSize = isPortrait ? 30 : 27;
    ctx.font = `400 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, sy + lines.length * lh + 24, maxW * 0.9, sSize * 1.4, {
      align: 'center',
      maxLines: 2,
    });
  }
  ctx.restore();
}

// 10. Dinamik oyun/aksiyon başlığı
function titleDynamicAction(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;

  const punchP = easeOutBack(progress(localTime, 0.05, 0.52));
  const slashP = easeOutExpo(progress(localTime, 0, 0.55));

  // Skewed kinetic slash plates
  ctx.save();
  ctx.translate(cx, cy);
  ctx.transform(1, 0, -0.22, 1, 0, 0);

  const plateW = (isPortrait ? 790 : 1220) * slashP;
  const plateH = isPortrait ? 310 : 265;

  // Offset shadow slab
  ctx.fillStyle = palette.accent;
  ctx.fillRect(-plateW / 2 + 22, -plateH / 2 + 22, plateW, plateH);

  // Foreground dark/card slab
  ctx.fillStyle = palette.card;
  ctx.fillRect(-plateW / 2, -plateH / 2, plateW, plateH);
  ctx.strokeStyle = palette.text;
  ctx.lineWidth = 4;
  ctx.strokeRect(-plateW / 2, -plateH / 2, plateW, plateH);

  // Diagonal corner speed ticks
  ctx.fillStyle = palette.accent;
  ctx.fillRect(-plateW / 2, -plateH / 2, 26, plateH);
  ctx.restore();

  // Headline slamming into frame
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1.22 - 0.22 * punchP, 1.22 - 0.22 * punchP);
  ctx.globalAlpha = easeOutCubic(progress(localTime, 0.08, 0.35));

  const maxW = isPortrait ? width - 200 : 1080;
  const tSize = isPortrait ? 76 : 96;
  ctx.font = `800 ${tSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(scene.title.toLocaleUpperCase('tr-TR'), 0, scene.kicker.trim() ? 18 : 0, maxW);

  if (scene.kicker.trim()) {
    ctx.font = `700 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.fillText(scene.kicker.toLocaleUpperCase('tr-TR'), 0, -(isPortrait ? 64 : 62), maxW);
  }
  ctx.restore();

  if (scene.subtitle.trim()) {
    const sp = easeOutCubic(progress(localTime, 0.38, 0.52));
    ctx.save();
    ctx.globalAlpha = sp;
    const sSize = isPortrait ? 32 : 28;
    ctx.font = `600 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    drawWrappedText(ctx, scene.subtitle, cx, cy + plateH / 2 + 64 + (1 - sp) * 16, maxW, sSize * 1.4, {
      align: 'center',
      maxLines: 2,
    });
    ctx.restore();
  }
}
