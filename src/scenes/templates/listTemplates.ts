import { ListScene } from '../../types';
import {
  drawRoundedRect,
  drawWrappedText,
  getContrastText,
  getLuminance,
  hexToRgba,
} from '../../engine/canvasHelpers';
import { easeInOutCubic, easeOutBack, easeOutCubic, easeOutExpo, progress } from '../../engine/easing';
import {
  drawSceneText,
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';

function drawListHeader(scene: ListScene, sctx: SceneRenderContext, center = sctx.isPortrait): number {
  const { ctx, width, palette, isPortrait, phase } = sctx;
  const padX = isPortrait ? 72 : 124;
  const top = isPortrait ? 124 : 80;

  ctx.save();
  ctx.globalAlpha = Math.min(1, phase.enterRaw * 1.4);
  const tSize = isPortrait ? 58 : 56;
  ctx.font = `800 ${tSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const th = drawSceneText(
    sctx,
    scene.title,
    center ? width / 2 : padX,
    top,
    width - padX * 2,
    tSize * 1.12,
    { align: center ? 'center' : 'left', maxLines: 2 }
  );
  let y = top + Math.max(tSize, th) + 12;
  if (scene.subtitle.trim()) {
    const sSize = isPortrait ? 28 : 25;
    ctx.font = `400 ${sSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.muted;
    const sh = drawSceneText(
      sctx,
      scene.subtitle,
      center ? width / 2 : padX,
      y,
      isPortrait ? width - padX * 2 : width * 0.72,
      sSize * 1.35,
      { align: center ? 'center' : 'left', maxLines: 1, delayFrac: 0.25 }
    );
    y += sh;
  }
  ctx.restore();
  return y;
}

export function renderListTemplate(scene: ListScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(10, scene.templateId || 1));
  switch (id) {
    case 1:
      listBigNumbered(scene, sctx);
      break;
    case 2:
      listChecklist(scene, sctx);
      break;
    case 3:
      listVerticalTimeline(scene, sctx);
      break;
    case 4:
      listAlternatingRows(scene, sctx);
      break;
    case 5:
      listTagCloud(scene, sctx);
      break;
    case 6:
      listProgressBars(scene, sctx);
      break;
    case 7:
      listIconFeatureTable(scene, sctx);
      break;
    case 8:
      listStairSteps(scene, sctx);
      break;
    case 9:
      listTop5Ribbons(scene, sctx);
      break;
    case 10:
      listComparisonTable(scene, sctx);
      break;
  }
}

// 1. Numaralı büyük sıralama (1-2-3)
function listBigNumbered(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, isPortrait);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 68 : 124;
  const listW = width - padX * 2;
  const availH = height - headBottom - safeBottom - 48;
  const gap = isPortrait ? 24 : 20;
  const rowH = Math.min(isPortrait ? 180 : 120, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 36 + (availH - (n * rowH + (n - 1) * gap)) * 0.25;

  items.forEach((item, i) => {
    const p = easeOutExpo(progress(localTime, 0.16 + i * 0.14, 0.6));
    const y = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate((1 - p) * 60, 0);

    ctx.fillStyle = palette.card;
    drawRoundedRect(ctx, padX, y, listW, rowH, 16);
    ctx.fill();

    // Oversized bold numeral clipped neatly on left
    ctx.save();
    drawRoundedRect(ctx, padX, y, listW, rowH, 16);
    ctx.clip();
    ctx.font = `800 ${Math.round(rowH * 1.15)}px ${FONT_DISPLAY}`;
    ctx.fillStyle = hexToRgba(palette.accent, 0.22);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), padX + 22, y + rowH * 0.56);
    ctx.restore();

    ctx.font = `700 ${isPortrait ? 32 : 30}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.title, padX + (isPortrait ? 115 : 126), y + rowH / 2, listW - (isPortrait ? 150 : 320));

    if (item.value.trim()) {
      ctx.font = `600 ${isPortrait ? 24 : 24}px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'right';
      ctx.fillText(item.value, padX + listW - 32, y + rowH / 2, 220);
    }
    ctx.restore();
  });
}

// 2. Onay işaretli kontrol listesi
function listChecklist(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const headBottom = drawListHeader(scene, sctx, isPortrait);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 72 : 140;
  const listW = width - padX * 2;
  const availH = height - headBottom - safeBottom - 44;
  const rowH = Math.min(isPortrait ? 155 : 108, availH / n);
  const startY = headBottom + 36;

  items.forEach((item, i) => {
    const delay = 0.2 + i * 0.2;
    const rowP = easeOutCubic(progress(localTime, delay, 0.45));
    const checkP = easeOutExpo(progress(localTime, delay + 0.2, 0.45));
    const y = startY + i * rowH;
    const midY = y + rowH / 2;

    ctx.save();
    ctx.globalAlpha = rowP;

    // Divider line
    if (i > 0) {
      ctx.strokeStyle = hexToRgba(palette.text, 0.1);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(padX + listW, y);
      ctx.stroke();
    }

    // Animated check circle
    const r = isPortrait ? 24 : 22;
    const cx = padX + r + 8;
    ctx.fillStyle = checkP > 0.1 ? palette.accent : hexToRgba(palette.text, 0.08);
    ctx.beginPath();
    ctx.arc(cx, midY, r * (0.7 + 0.3 * checkP), 0, Math.PI * 2);
    ctx.fill();

    if (checkP > 0.15) {
      ctx.strokeStyle = getContrastText(palette.accent);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.38, midY + 1);
      ctx.lineTo(cx - r * 0.08, midY + r * 0.32);
      ctx.lineTo(cx + r * 0.42, midY - r * 0.32);
      ctx.stroke();
    }

    ctx.font = `600 ${isPortrait ? 32 : 30}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.title, cx + r + 28, midY, listW - 260);

    if (item.value.trim()) {
      ctx.font = `600 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'right';
      ctx.fillText(item.value, padX + listW - 10, midY, 200);
    }
    ctx.restore();
  });
}

// 3. Dikey zaman çizelgesi
function listVerticalTimeline(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, false);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const lineX = isPortrait ? 112 : 210;
  const startY = headBottom + 56;
  const availH = height - safeBottom - startY - 32;
  const stepY = n > 1 ? Math.min(220, availH / (n - 1) - 18) : 0;
  const totalH = n > 1 ? stepY * (n - 1) : 120;
  const spineP = easeInOutCubic(progress(localTime, 0.1, 0.95));

  ctx.strokeStyle = hexToRgba(palette.text, 0.16);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(lineX, startY);
  ctx.lineTo(lineX, startY + totalH);
  ctx.stroke();

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(lineX, startY);
  ctx.lineTo(lineX, startY + totalH * spineP);
  ctx.stroke();

  items.forEach((item, i) => {
    const p = easeOutExpo(progress(localTime, 0.18 + i * 0.15, 0.56));
    const y = startY + (n > 1 ? i * stepY : 60);

    ctx.save();
    ctx.globalAlpha = p;
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(lineX, y, 13 * p, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette.background;
    ctx.beginPath();
    ctx.arc(lineX, y, 5, 0, Math.PI * 2);
    ctx.fill();

    if (!isPortrait && item.value.trim()) {
      ctx.font = `600 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.value, lineX - 34, y, 140);
    }

    ctx.font = `700 ${isPortrait ? 32 : 30}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.title, lineX + 44 + (1 - p) * 32, y, width - lineX - 110);
    ctx.restore();
  });
}

// 4. Sağ-sol dönüşümlü satırlar
function listAlternatingRows(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const headBottom = drawListHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 64 : 140;
  const maxW = isPortrait ? width - padX * 2 : (width - padX * 2) * 0.72;
  const availH = height - headBottom - safeBottom - 44;
  const gap = isPortrait ? 22 : 20;
  const rowH = Math.min(isPortrait ? 156 : 108, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 32;

  items.forEach((item, i) => {
    const isRight = i % 2 === 1;
    const p = easeOutExpo(progress(localTime, 0.14 + i * 0.14, 0.62));
    const tx = isRight ? width - padX - maxW : padX;
    const offset = (1 - p) * (isRight ? 100 : -100);
    const y = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = p;
    ctx.fillStyle = isRight ? palette.accent : palette.card;
    drawRoundedRect(ctx, tx + offset, y, maxW, rowH, 18);
    ctx.fill();

    const fg = isRight ? getContrastText(palette.accent) : palette.text;
    ctx.font = `700 ${isPortrait ? 30 : 28}px ${FONT_DISPLAY}`;
    ctx.fillStyle = fg;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.title, tx + offset + 32, y + rowH / 2, maxW - 190);

    if (item.value.trim()) {
      ctx.font = `600 22px ${FONT_MONO}`;
      ctx.fillStyle = isRight ? hexToRgba(fg, 0.85) : palette.accent;
      ctx.textAlign = 'right';
      ctx.fillText(item.value, tx + offset + maxW - 32, y + rowH / 2, 140);
    }
    ctx.restore();
  });
}

// 5. Kapsül/etiket bulutu
function listTagCloud(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'radial');
  const headBottom = drawListHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 64 : 160;
  const maxLineW = width - padX * 2;
  const fSize = isPortrait ? 34 : 36;
  ctx.font = `700 ${fSize}px ${FONT_DISPLAY}`;

  // Compute balanced wrapped rows of capsules
  const rows: { text: string; val: string; w: number; i: number }[][] = [[]];
  let curW = 0;
  const gap = 24;
  items.forEach((item, i) => {
    const label = item.title;
    const tw = Math.min(maxLineW - 40, ctx.measureText(label).width + 92);
    if (curW + tw > maxLineW && rows[rows.length - 1].length > 0) {
      rows.push([]);
      curW = 0;
    }
    rows[rows.length - 1].push({ text: label, val: item.value, w: tw, i });
    curW += tw + gap;
  });

  const rowH = isPortrait ? 108 : 112;
  const totalH = rows.length * rowH + (rows.length - 1) * gap;
  let y = headBottom + (height - safeBottom - headBottom - totalH) * 0.44;

  rows.forEach((row) => {
    const rw = row.reduce((acc, it) => acc + it.w, 0) + (row.length - 1) * gap;
    let x = (width - rw) / 2;
    row.forEach((pill) => {
      const p = easeOutBack(progress(localTime, 0.16 + pill.i * 0.12, 0.58));
      const highlight = pill.i === 0 || pill.i === 2;
      ctx.save();
      ctx.translate(x + pill.w / 2, y + rowH / 2);
      ctx.scale(p, p);
      ctx.fillStyle = highlight ? palette.accent : palette.card;
      drawRoundedRect(ctx, -pill.w / 2, -rowH / 2, pill.w, rowH, rowH / 2);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(palette.text, 0.14);
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, -pill.w / 2, -rowH / 2, pill.w, rowH, rowH / 2);
      ctx.stroke();

      ctx.font = `700 ${fSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = highlight ? getContrastText(palette.accent) : palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pill.text, 0, 2, pill.w - 64);
      ctx.restore();
      x += pill.w + gap;
    });
    y += rowH + gap;
  });
}

// 6. İlerleme çubuklu liste
function listProgressBars(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, isPortrait);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 72 : 132;
  const barW = width - padX * 2;
  const availH = height - headBottom - safeBottom - 48;
  const rowH = Math.min(isPortrait ? 165 : 112, availH / n);
  const startY = headBottom + 36;

  items.forEach((item, i) => {
    const p = easeOutExpo(progress(localTime, 0.16 + i * 0.14, 0.88));
    const y = startY + i * rowH;
    const pct = Math.max(0.28, 1 - i * 0.16);

    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.1 + i * 0.12, 0.4));
    ctx.font = `600 ${isPortrait ? 30 : 28}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(item.title, padX, y, barW - 180);

    if (item.value.trim()) {
      ctx.font = `700 24px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'right';
      ctx.fillText(item.value, padX + barW, y + 2, 160);
    }

    const trackY = y + (isPortrait ? 52 : 48);
    ctx.fillStyle = hexToRgba(palette.text, 0.12);
    drawRoundedRect(ctx, padX, trackY, barW, 20, 10);
    ctx.fill();

    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, padX, trackY, Math.max(18, barW * pct * p), 20, 10);
    ctx.fill();
    ctx.restore();
  });
}

// 7. İkonlu özellik tablosu
function listIconFeatureTable(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const headBottom = drawListHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 64 : 132;
  const tableW = width - padX * 2;
  const availH = height - headBottom - safeBottom - 48;
  const rowH = Math.min(isPortrait ? 150 : 102, availH / n);
  const startY = headBottom + 32;

  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, padX, startY, tableW, n * rowH, 20);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.text, 0.12);
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, padX, startY, tableW, n * rowH, 20);
  ctx.stroke();

  items.forEach((item, i) => {
    const p = easeOutCubic(progress(localTime, 0.16 + i * 0.12, 0.5));
    const y = startY + i * rowH;
    const midY = y + rowH / 2;

    if (i > 0) {
      ctx.strokeStyle = hexToRgba(palette.text, 0.08);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(padX + tableW, y);
      ctx.stroke();
    }

    ctx.save();
    ctx.globalAlpha = p;
    // Geometric glyph badge varying by row index
    const bx = padX + 54;
    ctx.fillStyle = hexToRgba(palette.accent, 0.16);
    drawRoundedRect(ctx, bx - 22, midY - 22, 44, 44, 10);
    ctx.fill();
    ctx.fillStyle = palette.accent;
    if (i % 3 === 0) {
      ctx.beginPath();
      ctx.arc(bx, midY, 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (i % 3 === 1) {
      ctx.fillRect(bx - 8, midY - 8, 16, 16);
    } else {
      ctx.beginPath();
      ctx.moveTo(bx, midY - 10);
      ctx.lineTo(bx + 10, midY);
      ctx.lineTo(bx, midY + 10);
      ctx.lineTo(bx - 10, midY);
      ctx.closePath();
      ctx.fill();
    }

    ctx.font = `600 ${isPortrait ? 30 : 28}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.title, padX + 104, midY, tableW - 290);

    if (item.value.trim()) {
      ctx.font = `600 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'right';
      ctx.fillText(item.value, padX + tableW - 36, midY, 180);
    }
    ctx.restore();
  });
}

// 8. Merdiven basamağı adımlar
function listStairSteps(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, false);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 64 : 112;
  const availW = width - padX * 2;
  const baseLine = height - safeBottom - 36;
  const maxStepH = Math.max(220, baseLine - headBottom - 90);
  const gap = 18;
  const colW = (availW - gap * (n - 1)) / n;

  items.forEach((item, i) => {
    const p = easeOutExpo(progress(localTime, 0.14 + i * 0.15, 0.65));
    const h = maxStepH * ((i + 1) / n) * 0.85 * p;
    const x = padX + i * (colW + gap);
    const y = baseLine - h;

    ctx.save();
    ctx.fillStyle = i === n - 1 ? palette.accent : palette.card;
    drawRoundedRect(ctx, x, y, colW, Math.max(12, h), 14);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.text, 0.12);
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, x, y, colW, Math.max(12, h), 14);
    ctx.stroke();

    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.3 + i * 0.15, 0.45));
    const ink = i === n - 1 ? getContrastText(palette.accent) : palette.text;
    ctx.font = `700 ${isPortrait ? 24 : 26}px ${FONT_MONO}`;
    ctx.fillStyle = i === n - 1 ? ink : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(String(i + 1).padStart(2, '0'), x + colW / 2, y - 14);

    if (h > 80) {
      ctx.font = `600 ${isPortrait ? 20 : 22}px ${FONT_DISPLAY}`;
      ctx.fillStyle = ink;
      drawWrappedText(ctx, item.title, x + colW / 2, y + 20, colW - 22, isPortrait ? 26 : 28, {
        align: 'center',
        maxLines: 3,
      });
    }
    ctx.restore();
  });
}

// 9. Kart şeritli top-5
function listTop5Ribbons(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const headBottom = drawListHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 64 : 132;
  const ribbonW = width - padX * 2;
  const availH = height - headBottom - safeBottom - 44;
  const gap = isPortrait ? 20 : 18;
  const rowH = Math.min(isPortrait ? 148 : 104, (availH - gap * (n - 1)) / n);
  const startY = headBottom + 30;

  items.forEach((item, i) => {
    const p = easeOutExpo(progress(localTime, 0.14 + i * 0.12, 0.6));
    const y = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate((1 - p) * -72, 0);

    // Solid rank block
    const rankW = isPortrait ? 104 : 112;
    ctx.fillStyle = i === 0 ? palette.accent : palette.card;
    drawRoundedRect(ctx, padX, y, rankW, rowH, 14);
    ctx.fill();
    ctx.font = `800 ${isPortrait ? 44 : 42}px ${FONT_DISPLAY}`;
    ctx.fillStyle = i === 0 ? getContrastText(palette.accent) : palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${i + 1}`, padX + rankW / 2, y + rowH / 2 + 2);

    // Ribbon content strip
    ctx.fillStyle = palette.card;
    drawRoundedRect(ctx, padX + rankW + 12, y, ribbonW - rankW - 12, rowH, 14);
    ctx.fill();
    ctx.font = `700 ${isPortrait ? 30 : 28}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.fillText(item.title, padX + rankW + 40, y + rowH / 2, ribbonW - rankW - 220);

    if (item.value.trim()) {
      ctx.font = `700 24px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'right';
      ctx.fillText(item.value, padX + ribbonW - 30, y + rowH / 2, 160);
    }
    ctx.restore();
  });
}

// 10. Kısa karşılaştırma tablosu
function listComparisonTable(scene: ListScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawListHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const items = scene.items.slice(0, 5);
  const n = items.length;
  if (n === 0) return;

  const padX = isPortrait ? 64 : 160;
  const w = width - padX * 2;
  const colSplit = w * 0.68;
  const headerH = 68;
  const availH = height - headBottom - safeBottom - 44 - headerH;
  const rowH = Math.min(isPortrait ? 136 : 96, availH / n);
  const startY = headBottom + 32;

  // Table header row
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, padX, startY, w, headerH, 14);
  ctx.fill();
  const hInk = getContrastText(palette.accent);
  ctx.font = `700 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
  ctx.fillStyle = hInk;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('BAŞLIK / KRİTER', padX + 32, startY + headerH / 2);
  ctx.textAlign = 'right';
  ctx.fillText('DEĞER', padX + w - 32, startY + headerH / 2);

  items.forEach((item, i) => {
    const p = easeOutCubic(progress(localTime, 0.2 + i * 0.12, 0.45));
    const y = startY + headerH + 10 + i * rowH;

    ctx.save();
    ctx.globalAlpha = p;
    ctx.fillStyle = i % 2 === 0 ? palette.card : hexToRgba(palette.card, isLight ? 0.6 : 0.45);
    drawRoundedRect(ctx, padX, y, w, rowH - 8, 10);
    ctx.fill();

    // Vertical column divider hairline
    ctx.strokeStyle = hexToRgba(palette.text, 0.08);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX + colSplit, y + 12);
    ctx.lineTo(padX + colSplit, y + rowH - 20);
    ctx.stroke();

    ctx.font = `600 ${isPortrait ? 28 : 26}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.title, padX + 32, y + (rowH - 8) / 2, colSplit - 52);

    ctx.font = `700 ${isPortrait ? 26 : 24}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'right';
    ctx.fillText(item.value || '—', padX + w - 32, y + (rowH - 8) / 2, w - colSplit - 52);
    ctx.restore();
  });
}
