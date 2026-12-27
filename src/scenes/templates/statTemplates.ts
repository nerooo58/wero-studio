import { StatScene } from '../../types';
import {
  drawRoundedRect,
  drawWrappedText,
  getContrastText,
  getLuminance,
  hexToRgba,
} from '../../engine/canvasHelpers';
import {
  clamp,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  easeOutQuart,
  formatTurkishNumber,
  progress,
} from '../../engine/easing';
import {
  drawCornerBrackets,
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';

function fmtStat(scene: StatScene, value: number): string {
  return `${scene.prefix}${formatTurkishNumber(value, scene.decimals)}${scene.suffix}`;
}

export function renderStatTemplate(scene: StatScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(10, scene.templateId || 1));
  switch (id) {
    case 1:
      statRollingCounter(scene, sctx);
      break;
    case 2:
      statRadialRing(scene, sctx);
      break;
    case 3:
      statColumnChart(scene, sctx);
      break;
    case 4:
      statHorizontalBarRace(scene, sctx);
      break;
    case 5:
      statBeforeAfter(scene, sctx);
      break;
    case 6:
      statRecordBadge(scene, sctx);
      break;
    case 7:
      statCountdownDial(scene, sctx);
      break;
    case 8:
      statTripleKpi(scene, sctx);
      break;
    case 9:
      statMilestoneLine(scene, sctx);
      break;
    case 10:
      statUpwardArrowChart(scene, sctx);
      break;
  }
}

// 1. Hızlı dönen dev sayaç (odometer-style digit spin)
function statRollingCounter(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;

  const spinP = easeOutQuart(progress(localTime, 0.1, 1.5));
  const finalStr = fmtStat(scene, scene.value);
  const rollingChars = finalStr.split('');
  const enterP = easeOutExpo(progress(localTime, 0, 0.55));

  if (scene.unitLabel.trim()) {
    ctx.save();
    ctx.globalAlpha = enterP;
    ctx.font = `700 ${isPortrait ? 26 : 24}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.fillText(scene.unitLabel.toLocaleUpperCase('tr-TR'), cx, cy - (isPortrait ? 190 : 175));
    ctx.restore();
  }

  // Odometer card slot container
  const boxW = Math.min(width - 110, Math.max(isPortrait ? 520 : 620, rollingChars.length * (isPortrait ? 115 : 132) + 84));
  const boxH = isPortrait ? 250 : 260;
  ctx.save();
  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, cx - boxW / 2, cy - boxH / 2 - 20, boxW, boxH, 28);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, cx - boxW / 2, cy - boxH / 2 - 20, boxW, boxH, 28);
  ctx.stroke();

  // Clip vertical rolling digits
  ctx.beginPath();
  ctx.rect(cx - boxW / 2, cy - boxH / 2 - 14, boxW, boxH - 12);
  ctx.clip();

  let numSize = isPortrait ? 140 : 168;
  ctx.font = `800 ${numSize}px ${FONT_MONO}`;
  const fullW = ctx.measureText(finalStr).width;
  if (fullW > boxW - 60 && fullW > 0) {
    numSize = Math.max(68, Math.floor(numSize * ((boxW - 60) / fullW)));
    ctx.font = `800 ${numSize}px ${FONT_MONO}`;
  }

  const slotStep = (ctx.measureText(finalStr).width / Math.max(1, rollingChars.length)) * 1.02;
  const startX = cx - (slotStep * (rollingChars.length - 1)) / 2;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  rollingChars.forEach((ch, idx) => {
    const isDigit = /[0-9]/.test(ch);
    const charP = easeOutExpo(progress(localTime, 0.08 + idx * 0.08, 1.25));
    if (!isDigit) {
      ctx.fillStyle = palette.accent;
      ctx.fillText(ch, startX + idx * slotStep, cy - 16);
      ctx.fillStyle = palette.text;
      return;
    }
    const targetD = Number(ch);
    const totalScroll = (10 * 2 + targetD) * (1 - charP);
    const currentD = Math.floor(Math.abs(totalScroll)) % 10;
    const displayD = charP >= 0.99 ? targetD : (targetD + currentD) % 10;
    const yJitter = charP >= 0.99 ? 0 : ((totalScroll % 1) - 0.5) * 34;
    ctx.fillText(String(displayD), startX + idx * slotStep, cy - 16 + yJitter);
  });
  ctx.restore();

  void spinP;
  // Headline & subtitle
  const subP = easeOutCubic(progress(localTime, 0.35, 0.55));
  ctx.save();
  ctx.globalAlpha = subP;
  ctx.font = `700 ${isPortrait ? 48 : 44}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const th = drawWrappedText(ctx, scene.title, cx, cy + boxH / 2 + 28, width - 160, 56, {
    align: 'center',
    maxLines: 2,
  });
  if (scene.subtitle.trim()) {
    ctx.font = `400 ${isPortrait ? 28 : 26}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, cy + boxH / 2 + 28 + th + 14, width - 220, 36, {
      align: 'center',
      maxLines: 2,
    });
  }
  ctx.restore();
}

// 2. Dairesel yüzde halkası
function statRadialRing(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;
  drawStudioBackground(sctx, 'radial');
  drawCornerBrackets(sctx, 0.22);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const enterP = easeOutExpo(progress(localTime, 0, 0.6));
  const countP = easeOutQuart(progress(localTime, 0.14, 1.45));
  const barP = easeOutExpo(progress(localTime, 0.22, 1.35));
  const pct = clamp(scene.barProgress, 0, 100) / 100;
  const formatted = fmtStat(scene, scene.value * countP);

  const r = isPortrait ? 300 : 275;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.08 : 0.09);
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx, cy - 28, r, -Math.PI / 2, Math.PI * 1.5);
  ctx.stroke();

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.arc(cx, cy - 28, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct * barP);
  ctx.stroke();
  ctx.restore();

  if (scene.unitLabel.trim()) {
    ctx.save();
    ctx.globalAlpha = enterP;
    ctx.font = `600 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(scene.unitLabel.toLocaleUpperCase('tr-TR'), cx, cy - 118);
    ctx.restore();
  }

  let numSize = isPortrait ? 156 : 172;
  ctx.font = `800 ${numSize}px ${FONT_DISPLAY}`;
  const measured = ctx.measureText(formatted).width;
  if (measured > r * 1.65 && measured > 0) {
    numSize = Math.max(68, Math.floor(numSize * ((r * 1.65) / measured)));
  }

  ctx.save();
  ctx.globalAlpha = enterP;
  ctx.font = `800 ${numSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(formatted, cx, cy - 20);
  ctx.restore();

  const textY = cy + r + 26;
  ctx.save();
  ctx.globalAlpha = easeOutCubic(progress(localTime, 0.35, 0.58));
  ctx.font = `700 ${isPortrait ? 48 : 44}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const th = drawWrappedText(ctx, scene.title, cx, textY, width - 160, 54, { align: 'center', maxLines: 2 });
  if (scene.subtitle.trim()) {
    ctx.font = `400 ${isPortrait ? 28 : 25}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, textY + th + 12, width - 220, 36, { align: 'center', maxLines: 2 });
  }
  ctx.restore();
}

// 3. Sütun grafik büyümesi
function statColumnChart(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 84 : 150;
  const topY = isPortrait ? 140 : 88;
  const baseLine = height - safeBottom - 108;
  const chartW = width - padX * 2;
  const chartH = Math.max(260, baseLine - topY - 190);

  const countP = easeOutQuart(progress(localTime, 0.14, 1.35));
  const formatted = fmtStat(scene, scene.value * countP);

  // Header stat + title
  ctx.save();
  ctx.font = `800 ${isPortrait ? 88 : 94}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(formatted, padX, topY);

  ctx.font = `700 ${isPortrait ? 42 : 42}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.fillText(scene.title, padX, topY + (isPortrait ? 102 : 106), chartW);
  ctx.restore();

  // Animated columns
  const heights = [0.28, 0.44, 0.36, 0.62, 0.54, 0.78, 1.0];
  const gap = isPortrait ? 20 : 32;
  const colW = (chartW - gap * (heights.length - 1)) / heights.length;

  ctx.strokeStyle = hexToRgba(palette.text, 0.18);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, baseLine);
  ctx.lineTo(padX + chartW, baseLine);
  ctx.stroke();

  heights.forEach((hFrac, i) => {
    const p = easeOutExpo(progress(localTime, 0.18 + i * 0.1, 0.72));
    const h = chartH * hFrac * p;
    const x = padX + i * (colW + gap);
    const y = baseLine - h;
    const isPeak = i === heights.length - 1;

    ctx.fillStyle = isPeak ? palette.accent : hexToRgba(palette.card, 0.95);
    drawRoundedRect(ctx, x, y, colW, Math.max(8, h), 12);
    ctx.fill();
    if (!isPeak) {
      ctx.strokeStyle = hexToRgba(palette.text, 0.14);
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, x, y, colW, Math.max(8, h), 12);
      ctx.stroke();
    }
  });

  if (scene.subtitle.trim()) {
    ctx.font = `400 ${isPortrait ? 28 : 24}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.subtitle, width / 2, baseLine + 32, chartW);
  }
}

// 4. Yatay bar yarışı
function statHorizontalBarRace(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 72 : 140;
  const maxW = width - padX * 2;
  const topY = isPortrait ? 160 : 108;

  ctx.font = `800 ${isPortrait ? 58 : 54}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(scene.title, padX, topY, maxW);

  const countP = easeOutQuart(progress(localTime, 0.16, 1.5));
  const bars = [
    { label: scene.unitLabel || 'Hedef', frac: clamp(scene.barProgress, 15, 100) / 100, val: scene.value, peak: true },
    { label: 'Ortalama', frac: 0.62, val: scene.value * 0.62, peak: false },
    { label: 'Başlangıç', frac: 0.34, val: scene.value * 0.34, peak: false },
    { label: 'Referans', frac: 0.48, val: scene.value * 0.48, peak: false },
  ];

  const startY = topY + (isPortrait ? 160 : 136);
  const availH = height - safeBottom - startY - 90;
  const rowH = Math.min(isPortrait ? 185 : 130, availH / bars.length);

  bars.forEach((b, i) => {
    const p = easeOutExpo(progress(localTime, 0.2 + i * 0.14, 1.15));
    const y = startY + i * rowH;
    const barH = isPortrait ? 54 : 46;
    const w = Math.max(24, maxW * b.frac * p);

    ctx.font = `600 ${isPortrait ? 26 : 24}px ${FONT_BODY}`;
    ctx.fillStyle = b.peak ? palette.text : palette.muted;
    ctx.textAlign = 'left';
    ctx.fillText(b.label, padX, y);

    ctx.font = `700 ${isPortrait ? 28 : 26}px ${FONT_MONO}`;
    ctx.fillStyle = b.peak ? palette.accent : palette.muted;
    ctx.textAlign = 'right';
    ctx.fillText(fmtStat(scene, b.val * countP), padX + maxW, y);

    ctx.fillStyle = hexToRgba(palette.text, 0.08);
    drawRoundedRect(ctx, padX, y + 38, maxW, barH, 12);
    ctx.fill();

    ctx.fillStyle = b.peak ? palette.accent : palette.card;
    drawRoundedRect(ctx, padX, y + 38, w, barH, 12);
    ctx.fill();
    if (!b.peak) {
      ctx.strokeStyle = hexToRgba(palette.text, 0.14);
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, padX, y + 38, w, barH, 12);
      ctx.stroke();
    }
  });
}

// 5. İki sayının karşılaştırması (Önce / Sonra)
function statBeforeAfter(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const topY = isPortrait ? 150 : 96;

  ctx.font = `800 ${isPortrait ? 56 : 52}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(scene.title, cx, topY, width - 120);

  const countP = easeOutQuart(progress(localTime, 0.18, 1.35));
  const beforeVal = Math.max(0, scene.value * 0.25);
  const afterVal = scene.value;

  const padX = isPortrait ? 72 : 132;
  const availH = height - safeBottom - topY - 190;

  if (!isPortrait) {
    const gap = 96;
    const cw = (width - padX * 2 - gap) / 2;
    const ch = Math.min(430, availH);
    const y = topY + 116 + (availH - ch) * 0.35;

    ctx.fillStyle = palette.card;
    drawRoundedRect(ctx, padX, y, cw, ch, 26);
    ctx.fill();
    ctx.font = `600 24px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText('ÖNCE', padX + cw / 2, y + 58);
    ctx.font = `800 108px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(fmtStat(scene, beforeVal * countP), padX + cw / 2, y + ch / 2 - 20, cw - 60);

    // After card
    const rx = padX + cw + gap;
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, rx, y, cw, ch, 26);
    ctx.fill();
    const ink = getContrastText(palette.accent);
    ctx.font = `700 24px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(ink, 0.85);
    ctx.fillText('SONRA', rx + cw / 2, y + 58);
    ctx.font = `800 120px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink;
    ctx.fillText(fmtStat(scene, afterVal * countP), rx + cw / 2, y + ch / 2 - 20, cw - 60);

    // Arrow between cards
    ctx.font = `700 64px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.accent;
    ctx.textBaseline = 'middle';
    ctx.fillText('→', cx, y + ch / 2);
  } else {
    const gap = 80;
    const cw = width - padX * 2;
    const ch = Math.min(390, (availH - gap) / 2);
    const y1 = topY + 120;
    const y2 = y1 + ch + gap;

    ctx.fillStyle = palette.card;
    drawRoundedRect(ctx, padX, y1, cw, ch, 26);
    ctx.fill();
    ctx.font = `600 24px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText('ÖNCE', cx, y1 + 48);
    ctx.font = `800 108px ${FONT_DISPLAY}`;
    ctx.fillText(fmtStat(scene, beforeVal * countP), cx, y1 + ch / 2 - 16, cw - 60);

    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, padX, y2, cw, ch, 26);
    ctx.fill();
    const ink = getContrastText(palette.accent);
    ctx.font = `700 24px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(ink, 0.85);
    ctx.fillText('SONRA', cx, y2 + 48);
    ctx.font = `800 120px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink;
    ctx.fillText(fmtStat(scene, afterVal * countP), cx, y2 + ch / 2 - 16, cw - 60);

    ctx.font = `700 56px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.accent;
    ctx.textBaseline = 'middle';
    ctx.fillText('↓', cx, y1 + ch + gap / 2);
  }
}

// 6. Puan/rekor rozeti
function statRecordBadge(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'radial');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.46;

  const p = easeOutBack(progress(localTime, 0.05, 0.72));
  const countP = easeOutQuart(progress(localTime, 0.14, 1.3));
  const formatted = fmtStat(scene, scene.value * countP);

  // Scalloped/hexagonal medal crest
  ctx.save();
  ctx.translate(cx, cy - 26);
  ctx.scale(p, p);
  const outerR = isPortrait ? 280 : 250;
  ctx.fillStyle = palette.card;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 8;
  ctx.beginPath();
  const sides = 8;
  for (let i = 0; i < sides; i++) {
    const ang = -Math.PI / 2 + (i / sides) * Math.PI * 2 + Math.PI / sides;
    const x = Math.cos(ang) * outerR;
    const y = Math.sin(ang) * outerR;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner dashed gold/accent ring
  ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
  ctx.lineWidth = 2.5;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.arc(0, 0, outerR * 0.82, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = `700 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((scene.unitLabel || 'YENİ REKOR').toLocaleUpperCase('tr-TR'), 0, -92);

  ctx.font = `800 ${isPortrait ? 128 : 138}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.fillText(formatted, 0, 12, outerR * 1.45);
  ctx.restore();

  const textY = cy + (isPortrait ? 290 : 262);
  ctx.save();
  ctx.globalAlpha = easeOutCubic(progress(localTime, 0.35, 0.55));
  ctx.font = `700 ${isPortrait ? 46 : 42}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const th = drawWrappedText(ctx, scene.title, cx, textY, width - 160, 52, { align: 'center', maxLines: 2 });
  if (scene.subtitle.trim()) {
    ctx.font = `400 ${isPortrait ? 28 : 24}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    drawWrappedText(ctx, scene.subtitle, cx, textY + th + 12, width - 220, 34, { align: 'center', maxLines: 2 });
  }
  ctx.restore();
}

// 7. Geri sayım halkası
function statCountdownDial(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const r = isPortrait ? 290 : 270;

  const progressRatio = clamp(localTime / Math.max(0.5, duration), 0, 1);
  const ticks = 36;
  const activeTicks = Math.round((1 - progressRatio) * ticks);

  ctx.save();
  ctx.translate(cx, cy - 26);
  for (let i = 0; i < ticks; i++) {
    const ang = -Math.PI / 2 + (i / ticks) * Math.PI * 2;
    const isLit = i < activeTicks;
    ctx.strokeStyle = isLit ? palette.accent : hexToRgba(palette.text, 0.14);
    ctx.lineWidth = isLit ? 9 : 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang) * (r - 24), Math.sin(ang) * (r - 24));
    ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
    ctx.stroke();
  }

  const countVal = scene.value * Math.max(0, 1 - easeInOutCubic(progressRatio) * 0.99);
  ctx.font = `800 ${isPortrait ? 148 : 162}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fmtStat(scene, localTime < 0.08 ? scene.value : Math.max(0, countVal)), 0, 4, r * 1.45);
  ctx.restore();

  ctx.font = `700 ${isPortrait ? 46 : 42}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  drawWrappedText(ctx, scene.title, cx, cy + r + 26, width - 160, 52, { align: 'center', maxLines: 2 });
}

// 8. Çoklu 3'lü KPI kutusu
function statTripleKpi(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 72 : 124;
  const topY = isPortrait ? 150 : 104;

  ctx.font = `800 ${isPortrait ? 58 : 56}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(scene.title, width / 2, topY, width - padX * 2);

  const countP = easeOutQuart(progress(localTime, 0.15, 1.35));
  const kpis = [
    { label: 'BAŞLANGIÇ', val: Math.round(scene.value * 0.25), main: false },
    { label: scene.unitLabel || 'ANA SONUÇ', val: scene.value, main: true },
    { label: 'HEDEF', val: Math.round(scene.value * 1.25), main: false },
  ];

  const availH = height - safeBottom - topY - 190;
  const gap = isPortrait ? 28 : 34;
  const cols = isPortrait ? 1 : 3;
  const rows = isPortrait ? 3 : 1;
  const cw = (width - padX * 2 - gap * (cols - 1)) / cols;
  const ch = Math.min(isPortrait ? 260 : 390, (availH - gap * (rows - 1)) / rows);
  const startY = topY + 124 + (availH - (rows * ch + (rows - 1) * gap)) * 0.35;

  kpis.forEach((k, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (cw + gap);
    const y = startY + row * (ch + gap);
    const p = easeOutBack(progress(localTime, 0.14 + i * 0.14, 0.65));

    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.12 + i * 0.14, 0.4));
    ctx.translate(x + cw / 2, y + ch / 2);
    ctx.scale(0.92 + 0.08 * p, 0.92 + 0.08 * p);

    ctx.fillStyle = k.main ? palette.accent : palette.card;
    drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, 24);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.text, 0.12);
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, 24);
    ctx.stroke();

    const fg = k.main ? getContrastText(palette.accent) : palette.text;
    ctx.font = `700 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = k.main ? hexToRgba(fg, 0.85) : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(k.label.toLocaleUpperCase('tr-TR'), 0, -ch * 0.22);

    ctx.font = `800 ${k.main ? (isPortrait ? 96 : 92) : isPortrait ? 78 : 74}px ${FONT_DISPLAY}`;
    ctx.fillStyle = fg;
    ctx.fillText(fmtStat(scene, k.val * countP), 0, ch * 0.08, cw - 48);
    ctx.restore();
  });
}

// 9. Kilometre taşı çizgisi
function statMilestoneLine(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.5;
  const padX = isPortrait ? 92 : 160;
  const trackW = width - padX * 2;
  const p = easeInOutCubic(progress(localTime, 0.16, 1.4));
  const pct = clamp(scene.barProgress, 10, 100) / 100;

  ctx.font = `800 ${isPortrait ? 132 : 148}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(fmtStat(scene, scene.value * p), cx, cy - 88, trackW);

  // Track line
  ctx.strokeStyle = hexToRgba(palette.text, 0.14);
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(padX, cy);
  ctx.lineTo(padX + trackW, cy);
  ctx.stroke();

  const curX = padX + trackW * pct * p;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(padX, cy);
  ctx.lineTo(curX, cy);
  ctx.stroke();

  // Milestone markers
  [0, 0.25, 0.5, 0.75, 1].forEach((m) => {
    const mx = padX + trackW * m;
    const hit = pct * p >= m - 0.01;
    ctx.fillStyle = hit ? palette.accent : palette.card;
    ctx.strokeStyle = hit ? palette.accent : hexToRgba(palette.text, 0.28);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(mx, cy, hit ? 16 : 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = `600 20px ${FONT_MONO}`;
    ctx.fillStyle = hit ? palette.text : palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`%${Math.round(m * 100)}`, mx, cy + 32);
  });

  ctx.font = `700 ${isPortrait ? 46 : 42}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  drawWrappedText(ctx, scene.title, cx, cy + 106, trackW, 52, { align: 'center', maxLines: 2 });
}

// 10. Yükselme ok grafiği
function statUpwardArrowChart(scene: StatScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 84 : 152;
  const chartW = width - padX * 2;
  const topY = isPortrait ? 180 : 120;
  const baseLine = height - safeBottom - 120;
  const chartH = Math.max(260, baseLine - topY - 120);

  const p = easeInOutCubic(progress(localTime, 0.14, 1.35));
  const countP = easeOutQuart(progress(localTime, 0.16, 1.35));

  const pts = [
    [0, 0.12],
    [0.2, 0.24],
    [0.42, 0.2],
    [0.64, 0.56],
    [0.82, 0.68],
    [1, 0.96],
  ].map(([fx, fy]) => ({ x: padX + chartW * fx, y: baseLine - chartH * fy }));

  // Area fill under drawn segment
  ctx.save();
  ctx.beginPath();
  ctx.rect(padX - 20, 0, (chartW + 40) * p, height);
  ctx.clip();

  const grad = ctx.createLinearGradient(0, topY, 0, baseLine);
  grad.addColorStop(0, hexToRgba(palette.accent, 0.3));
  grad.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.beginPath();
  ctx.moveTo(pts[0].x, baseLine);
  pts.forEach((pt) => ctx.lineTo(pt.x, pt.y));
  ctx.lineTo(pts[pts.length - 1].x, baseLine);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach((pt, idx) => {
    if (idx === 0) ctx.moveTo(pt.x, pt.y);
    else ctx.lineTo(pt.x, pt.y);
  });
  ctx.stroke();
  ctx.restore();

  // Arrow head at tip when finished drawing
  if (p > 0.92) {
    const last = pts[pts.length - 1];
    ctx.save();
    ctx.translate(last.x, last.y);
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Hero stat floating top-left
  ctx.save();
  ctx.font = `800 ${isPortrait ? 116 : 128}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(fmtStat(scene, scene.value * countP), padX, topY, chartW * 0.72);
  ctx.font = `700 ${isPortrait ? 40 : 38}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.accent;
  ctx.fillText(scene.title, padX, topY + (isPortrait ? 128 : 140), chartW * 0.7);
  ctx.restore();

  if (scene.subtitle.trim()) {
    ctx.font = `400 ${isPortrait ? 28 : 24}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.subtitle, width / 2, baseLine + 34, chartW);
  }
}
