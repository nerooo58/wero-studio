import { CtaScene } from '../../types';
import {
  drawRoundedRect,
  drawWrappedText,
  getContrastText,
  hexToRgba,
} from '../../engine/canvasHelpers';
import { easeOutBack, easeOutCubic, easeOutExpo, progress } from '../../engine/easing';
import {
  drawCornerBrackets,
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';

function getMonogram(name: string): string {
  return (
    (name.trim() || 'K')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toLocaleUpperCase('tr-TR') ?? '')
      .join('') || 'K'
  );
}

function drawCtaButton(
  sctx: SceneRenderContext,
  text: string,
  cx: number,
  cy: number,
  scale = 1
): void {
  if (!text.trim()) return;
  const { ctx, palette, isPortrait } = sctx;
  const fSize = isPortrait ? 30 : 28;
  ctx.font = `700 ${fSize}px ${FONT_DISPLAY}`;
  const btnW = Math.max(isPortrait ? 300 : 260, ctx.measureText(text).width + 104);
  const btnH = isPortrait ? 86 : 74;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, -btnW / 2, -btnH / 2, btnW, btnH, 16);
  ctx.fill();

  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 2);
  ctx.restore();
}

export function renderCtaTemplate(scene: CtaScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(10, scene.templateId || 1));
  switch (id) {
    case 1:
      ctaSubscribeCard(scene, sctx);
      break;
    case 2:
      ctaNextVideoSlots(scene, sctx);
      break;
    case 3:
      ctaBigChannelLines(scene, sctx);
      break;
    case 4:
      ctaRipplingRing(scene, sctx);
      break;
    case 5:
      ctaTopDropBanner(scene, sctx);
      break;
    case 6:
      ctaSplitClosing(scene, sctx);
      break;
    case 7:
      ctaScrollingMarquee(scene, sctx);
      break;
    case 8:
      ctaMinimalMonogram(scene, sctx);
      break;
    case 9:
      ctaClosingFrame(scene, sctx);
      break;
    case 10:
      ctaCommentBubble(scene, sctx);
      break;
  }
}

// 1. Abone ol / beğen tarzı sade kart
function ctaSubscribeCard(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;

  const p = easeOutExpo(progress(localTime, 0, 0.65));
  const cardW = isPortrait ? width - 110 : 1020;
  const cardH = isPortrait ? 820 : 520;

  ctx.save();
  ctx.globalAlpha = p;
  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, cx - cardW / 2, cy - cardH / 2 + (1 - p) * 32, cardW, cardH, 32);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.text, 0.12);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, cx - cardW / 2, cy - cardH / 2 + (1 - p) * 32, cardW, cardH, 32);
  ctx.stroke();

  // Avatar monogram
  const avR = isPortrait ? 72 : 66;
  const avY = cy - cardH / 2 + avR + 68;
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(cx, avY, avR, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `800 ${isPortrait ? 52 : 48}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(getMonogram(scene.channelName), cx, avY + 3);

  ctx.font = `800 ${isPortrait ? 52 : 48}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textBaseline = 'top';
  ctx.fillText(scene.channelName || 'Kanal Adınız', cx, avY + avR + 30, cardW - 100);

  if (scene.handle.trim()) {
    ctx.font = `500 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.fillText(scene.handle, cx, avY + avR + 92, cardW - 100);
  }

  ctx.font = `500 ${isPortrait ? 30 : 28}px ${FONT_BODY}`;
  ctx.fillStyle = palette.muted;
  drawWrappedText(ctx, scene.title, cx, avY + avR + 140, cardW - 130, 38, { align: 'center', maxLines: 2 });

  const btnP = easeOutBack(progress(localTime, 0.35, 0.6));
  const btnY = cy + cardH / 2 - (isPortrait ? 110 : 88);
  drawCtaButton(sctx, scene.buttonText, cx, btnY, btnP);
  ctx.restore();
}

// 2. Bir sonraki video penceresi (2 boş çerçeve)
function ctaNextVideoSlots(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0.1, 0.65));

  ctx.save();
  ctx.globalAlpha = p;
  ctx.font = `800 ${isPortrait ? 52 : 48}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(scene.title || 'Sıradaki Videolar', width / 2, isPortrait ? 140 : 96, width - 120);

  if (!isPortrait) {
    const slotW = 600;
    const slotH = 340;
    const gap = 80;
    const startX = (width - (slotW * 2 + gap)) / 2;
    const sy = 250;

    [0, 1].forEach((i) => {
      const sx = startX + i * (slotW + gap);
      ctx.fillStyle = palette.card;
      drawRoundedRect(ctx, sx, sy, slotW, slotH, 20);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 10]);
      drawRoundedRect(ctx, sx, sy, slotW, slotH, 20);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = `600 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textBaseline = 'middle';
      ctx.fillText(i === 0 ? 'ÖNERİLEN VİDEO 1' : 'ÖNERİLEN VİDEO 2', sx + slotW / 2, sy + slotH / 2);
    });

    const cy = sy + slotH + 145;
    drawCtaButton(sctx, scene.buttonText, width / 2, cy, easeOutBack(progress(localTime, 0.35, 0.6)));
    ctx.font = `600 26px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.muted;
    ctx.textBaseline = 'top';
    ctx.fillText(scene.channelName, width / 2, cy + 56);
  } else {
    const slotW = width - 160;
    const slotH = 440;
    const sx = 80;
    [0, 1].forEach((i) => {
      const sy = 270 + i * (slotH + 48);
      ctx.fillStyle = palette.card;
      drawRoundedRect(ctx, sx, sy, slotW, slotH, 24);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 10]);
      drawRoundedRect(ctx, sx, sy, slotW, slotH, 24);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `600 24px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textBaseline = 'middle';
      ctx.fillText(i === 0 ? 'ÖNERİLEN VİDEO 1' : 'ÖNERİLEN VİDEO 2', width / 2, sy + slotH / 2);
    });
    drawCtaButton(sctx, scene.buttonText, width / 2, height - safeBottom - 96, easeOutBack(progress(localTime, 0.35, 0.6)));
  }
  ctx.restore();
}

// 3. Ortada büyük kanal adı + çizgi animasyonu
function ctaBigChannelLines(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const lineP = easeOutExpo(progress(localTime, 0.1, 0.85));

  const halfW = (isPortrait ? 390 : 620) * lineP;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx - halfW, cy - 110);
  ctx.lineTo(cx + halfW, cy - 110);
  ctx.moveTo(cx - halfW, cy + 72);
  ctx.lineTo(cx + halfW, cy + 72);
  ctx.stroke();

  ctx.save();
  ctx.globalAlpha = easeOutCubic(progress(localTime, 0.18, 0.58));
  ctx.font = `800 ${isPortrait ? 86 : 112}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(scene.channelName || 'Kanal Adınız', cx, cy - 18, width - 140);

  if (scene.handle.trim()) {
    ctx.font = `600 ${isPortrait ? 28 : 26}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textBaseline = 'top';
    ctx.fillText(scene.handle, cx, cy + 104);
  }
  ctx.restore();

  drawCtaButton(sctx, scene.buttonText, cx, cy + 205, easeOutBack(progress(localTime, 0.4, 0.6)));
}

// 4. Dalgalanan vurgu halkası
function ctaRipplingRing(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.46;

  // Concentric expanding sonar ripples
  for (let i = 0; i < 3; i++) {
    const cycle = (localTime * 0.45 + i * 0.33) % 1;
    const r = (isPortrait ? 110 : 100) + cycle * (isPortrait ? 320 : 380);
    ctx.strokeStyle = hexToRgba(palette.accent, (1 - cycle) * 0.5);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy - 42, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  const avR = isPortrait ? 92 : 84;
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(cx, cy - 42, avR, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `800 ${isPortrait ? 64 : 58}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(getMonogram(scene.channelName), cx, cy - 38);

  ctx.font = `700 ${isPortrait ? 52 : 48}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textBaseline = 'top';
  ctx.fillText(scene.channelName, cx, cy + avR - 14, width - 160);

  drawCtaButton(sctx, scene.buttonText, cx, cy + avR + 108, easeOutBack(progress(localTime, 0.3, 0.6)));
}

// 5. Üstten inen teşekkür kartı
function ctaTopDropBanner(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0, 0.72));

  const cardW = isPortrait ? width - 110 : 1120;
  const cardH = isPortrait ? 820 : 540;
  const x = (width - cardW) / 2;
  const y = -cardH + ((height - safeBottom - cardH) / 2 + cardH) * p;

  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, x, y, cardW, cardH, 32);
  ctx.fill();
  ctx.fillStyle = palette.accent;
  ctx.fillRect(x, y, cardW, 14);

  const cx = width / 2;
  ctx.font = `800 ${isPortrait ? 66 : 70}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const th = drawWrappedText(ctx, scene.title, cx, y + (isPortrait ? 130 : 104), cardW - 120, 76, {
    align: 'center',
    maxLines: 2,
  });

  if (scene.subtitle.trim()) {
    ctx.font = `400 ${isPortrait ? 30 : 28}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, y + (isPortrait ? 130 : 104) + th + 24, cardW - 160, 40, {
      align: 'center',
      maxLines: 2,
    });
  }

  ctx.font = `600 ${isPortrait ? 28 : 26}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.fillText(scene.channelName, cx, y + cardH - (isPortrait ? 225 : 178));

  drawCtaButton(sctx, scene.buttonText, cx, y + cardH - (isPortrait ? 110 : 94), 1);
}

// 6. Bölünmüş kapanış (sol yazı / sağ ikon)
function ctaSplitClosing(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0, 0.7));

  if (!isPortrait) {
    const padX = 132;
    const leftW = width * 0.5;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.font = `700 24px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.handle || '@kanal', padX, height * 0.28);

    ctx.font = `800 72px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    const th = drawWrappedText(ctx, scene.title, padX, height * 0.34, leftW, 82, { maxLines: 2 });

    ctx.font = `400 28px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, padX, height * 0.34 + th + 24, leftW, 40, { maxLines: 2 });

    drawCtaButton(sctx, scene.buttonText, padX + 145, height * 0.68, easeOutBack(progress(localTime, 0.35, 0.6)));
    ctx.restore();

    // Right giant monogram emblem panel
    const rcx = width * 0.76;
    const rcy = (height - safeBottom) / 2;
    ctx.save();
    ctx.translate(rcx, rcy);
    ctx.scale(easeOutBack(progress(localTime, 0.14, 0.68)), easeOutBack(progress(localTime, 0.14, 0.68)));
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, 0, 175, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `800 132px ${FONT_DISPLAY}`;
    ctx.fillStyle = getContrastText(palette.accent);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getMonogram(scene.channelName), 0, 8);
    ctx.restore();
  } else {
    ctaRipplingRing(scene, sctx);
  }
}

// 7. Kayan teşekkür bandı
function ctaScrollingMarquee(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;

  // Scrolling ticker band
  const bandText = `${(scene.title || 'TEŞEKKÜRLER').toLocaleUpperCase('tr-TR')}  ·  `;
  const offset = (localTime * 140) % 900;
  ctx.save();
  ctx.fillStyle = hexToRgba(palette.accent, 0.14);
  ctx.fillRect(0, cy - 110, width, 220);
  ctx.font = `800 ${isPortrait ? 110 : 128}px ${FONT_DISPLAY}`;
  ctx.fillStyle = hexToRgba(palette.accent, 0.35);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(bandText.repeat(6), -offset, cy);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, cx - (isPortrait ? 390 : 420), cy - 170, isPortrait ? 780 : 840, 340, 28);
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, cx - (isPortrait ? 390 : 420), cy - 170, isPortrait ? 780 : 840, 340, 28);
  ctx.stroke();

  ctx.font = `800 ${isPortrait ? 56 : 58}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(scene.channelName, cx, cy - 112, 700);
  drawCtaButton(sctx, scene.buttonText, cx, cy + 56, easeOutBack(progress(localTime, 0.28, 0.6)));
  ctx.restore();
}

// 8. Minimal logo/harf odaklı final
function ctaMinimalMonogram(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  drawCornerBrackets(sctx, 0.28);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const p = easeOutExpo(progress(localTime, 0.08, 0.78));

  ctx.save();
  ctx.globalAlpha = p;
  const sq = isPortrait ? 260 : 250;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 5;
  drawRoundedRect(ctx, cx - sq / 2, cy - sq / 2 - 58, sq, sq, 36);
  ctx.stroke();

  ctx.font = `800 ${isPortrait ? 132 : 128}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(getMonogram(scene.channelName), cx, cy - 52);

  ctx.font = `700 ${isPortrait ? 44 : 42}px ${FONT_DISPLAY}`;
  ctx.textBaseline = 'top';
  ctx.fillText(scene.channelName, cx, cy + sq / 2 - 12);

  if (scene.handle.trim()) {
    ctx.font = `500 ${isPortrait ? 26 : 24}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.fillText(scene.handle, cx, cy + sq / 2 + 48);
  }
  ctx.restore();
}

// 9. Geri çekilen çerçeve kapanışı
function ctaClosingFrame(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const p = easeOutExpo(progress(localTime, 0, 0.85));

  const insetX = (isPortrait ? 76 : 168) * p;
  const insetY = (isPortrait ? 160 : 108) * p;

  ctx.save();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 6;
  ctx.strokeRect(insetX, insetY, width - insetX * 2, height - insetY * 2 - (sctx.showWaveform ? 70 : 0));
  ctx.restore();

  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  ctx.save();
  ctx.globalAlpha = easeOutCubic(progress(localTime, 0.22, 0.58));
  ctx.font = `800 ${isPortrait ? 70 : 80}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(scene.title, cx, cy - 68, width - insetX * 2 - 120);

  ctx.font = `500 ${isPortrait ? 30 : 28}px ${FONT_BODY}`;
  ctx.fillStyle = palette.muted;
  ctx.fillText(scene.channelName, cx, cy + 16);

  drawCtaButton(sctx, scene.buttonText, cx, cy + 124, easeOutBack(progress(localTime, 0.4, 0.6)));
  ctx.restore();
}

// 10. Soru/yorum çağrı kartı
function ctaCommentBubble(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'radial');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.47;

  const p = easeOutBack(progress(localTime, 0.1, 0.68));
  const bw = isPortrait ? width - 120 : 1040;
  const bh = isPortrait ? 520 : 380;

  ctx.save();
  ctx.translate(cx, cy - 34);
  ctx.scale(0.88 + 0.12 * p, 0.88 + 0.12 * p);

  // Speech bubble body
  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, -bw / 2, -bh / 2, bw, bh, 36);
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 4;
  drawRoundedRect(ctx, -bw / 2, -bh / 2, bw, bh, 36);
  ctx.stroke();

  // Bubble pointer tail
  ctx.fillStyle = palette.card;
  ctx.beginPath();
  ctx.moveTo(-48, bh / 2 - 2);
  ctx.lineTo(0, bh / 2 + 54);
  ctx.lineTo(48, bh / 2 - 2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.beginPath();
  ctx.moveTo(-48, bh / 2);
  ctx.lineTo(0, bh / 2 + 54);
  ctx.lineTo(48, bh / 2);
  ctx.stroke();

  ctx.font = `700 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('YORUMLARDA BULUŞALIM', 0, -bh / 2 + 56);

  ctx.font = `800 ${isPortrait ? 54 : 58}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const th = drawWrappedText(ctx, scene.title, 0, -bh / 2 + 114, bw - 120, 68, {
    align: 'center',
    maxLines: 2,
  });

  if (scene.subtitle.trim()) {
    ctx.font = `400 ${isPortrait ? 28 : 26}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, 0, -bh / 2 + 114 + th + 20, bw - 160, 38, {
      align: 'center',
      maxLines: 2,
    });
  }
  ctx.restore();

  drawCtaButton(sctx, scene.buttonText, cx, cy + bh / 2 + 96, easeOutBack(progress(localTime, 0.35, 0.6)));
}
