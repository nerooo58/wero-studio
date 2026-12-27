import { CardItem, CardsScene } from '../../types';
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

function drawHeader(scene: CardsScene, sctx: SceneRenderContext, center = sctx.isPortrait): number {
  const { ctx, width, palette, isPortrait, phase } = sctx;
  const padX = isPortrait ? 72 : 112;
  const top = isPortrait ? 120 : 76;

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
      isPortrait ? width - padX * 2 : width * 0.68,
      sSize * 1.35,
      { align: center ? 'center' : 'left', maxLines: 1, delayFrac: 0.25 }
    );
    y += sh;
  }
  ctx.restore();
  return y;
}

function drawCardFace(
  sctx: SceneRenderContext,
  card: CardItem,
  index: number,
  x: number,
  y: number,
  w: number,
  h: number,
  options?: { accentFill?: boolean; radius?: number; pad?: number }
): void {
  const { ctx, palette } = sctx;
  const isLight = getLuminance(palette.background) > 0.56;
  const radius = options?.radius ?? 20;
  const pad = options?.pad ?? Math.max(22, Math.min(36, Math.round(w * 0.085)));
  const useAccent = Boolean(options?.accentFill);
  const bg = useAccent ? palette.accent : palette.card;
  const fg = useAccent ? getContrastText(palette.accent) : palette.text;
  const subFg = useAccent ? hexToRgba(fg, 0.85) : palette.muted;

  ctx.save();
  ctx.shadowColor = hexToRgba('#000000', isLight ? 0.09 : 0.34);
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = bg;
  drawRoundedRect(ctx, x, y, w, h, radius);
  ctx.fill();
  ctx.restore();

  // Live hold highlight border pulse cycling subtly across cards
  const wave = 0.5 + 0.5 * Math.sin(sctx.phase.progress * Math.PI * 5 - index * 1.15);
  const borderAlpha = isLight ? 0.12 + wave * 0.16 : 0.1 + wave * 0.24;
  ctx.strokeStyle = hexToRgba(useAccent ? fg : palette.accent, borderAlpha);
  ctx.lineWidth = wave > 0.72 && !useAccent ? 2.5 : 1.5;
  drawRoundedRect(ctx, x, y, w, h, radius);
  ctx.stroke();

  // Top accent rule gently breathing width
  if (!useAccent) {
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, x + pad, y + pad, Math.min(64, w * (0.14 + wave * 0.05)), 5, 3);
    ctx.fill();
  }

  const labelY = y + pad + (useAccent ? 0 : 18);
  ctx.font = `700 ${Math.max(16, Math.min(22, Math.round(h * 0.085)))}px ${FONT_MONO}`;
  ctx.fillStyle = useAccent ? fg : palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(card.label || String(index + 1).padStart(2, '0'), x + pad, labelY);

  const titleSize = Math.max(20, Math.min(38, Math.round(Math.min(w * 0.095, h * 0.145))));
  const titleY = labelY + Math.max(28, titleSize * 0.95);
  ctx.font = `700 ${titleSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = fg;
  const th = drawWrappedText(ctx, card.title, x + pad, titleY, w - pad * 2, titleSize * 1.18, {
    maxLines: 2,
  });

  if (h > 140 && card.description.trim()) {
    const descSize = Math.max(15, Math.min(24, Math.round(Math.min(w * 0.056, h * 0.082))));
    ctx.font = `400 ${descSize}px ${FONT_BODY}`;
    ctx.fillStyle = subFg;
    drawWrappedText(ctx, card.description, x + pad, titleY + th + 12, w - pad * 2, descSize * 1.4, {
      maxLines: h > 260 ? 4 : 2,
    });
  }
}

export function renderCardsTemplate(scene: CardsScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(10, scene.templateId || 1));
  switch (id) {
    case 1:
      cardsFolderDrop(scene, sctx);
      break;
    case 2:
      cardsFanSpread(scene, sctx);
      break;
    case 3:
      cardsHorizontalCarousel(scene, sctx);
      break;
    case 4:
      cardsGridBurst(scene, sctx);
      break;
    case 5:
      cardsStaircase(scene, sctx);
      break;
    case 6:
      cardsSpotlightFocus(scene, sctx);
      break;
    case 7:
      cardsVersusAB(scene, sctx);
      break;
    case 8:
      cardsOrbit(scene, sctx);
      break;
    case 9:
      cardsTimelineBoxes(scene, sctx);
      break;
    case 10:
      cardsStackedDeck(scene, sctx);
      break;
  }
}

// 1. Klasör içine düşen kartlar
function cardsFolderDrop(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = scene.cards.slice(0, 4);

  const folderW = isPortrait ? width - 140 : 960;
  const folderH = isPortrait ? 340 : 280;
  const fx = (width - folderW) / 2;
  const fy = height - safeBottom - folderH - 20;

  // Back folder silhouette
  ctx.fillStyle = hexToRgba(palette.accent, 0.24);
  drawRoundedRect(ctx, fx, fy - 42, 240, 62, 16);
  ctx.fill();
  ctx.fillStyle = hexToRgba(palette.card, 0.96);
  drawRoundedRect(ctx, fx, fy, folderW, folderH, 24);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, fx, fy, folderW, folderH, 24);
  ctx.stroke();

  // Cards dropping into folder pocket
  const cw = isPortrait ? folderW - 96 : Math.min(380, (folderW - 80) / Math.max(2, cards.length) + 70);
  const ch = isPortrait ? 310 : 320;
  const spread = cards.length === 1 ? 0 : (folderW - cw - 80) / Math.max(1, cards.length - 1);

  cards.forEach((card, i) => {
    const delay = 0.2 + i * 0.2;
    const p = easeOutBack(progress(localTime, delay, 0.72));
    const tx = cards.length === 1 ? width / 2 - cw / 2 : fx + 40 + i * spread;
    const startY = headBottom - 160;
    const targetY = fy - 120 - (i % 2 === 0 ? 40 : 0);
    const y = startY + (targetY - startY) * p;
    const rot = ((i - (cards.length - 1) / 2) * 0.045) * p;

    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, delay, 0.35));
    ctx.translate(tx + cw / 2, y + ch / 2);
    ctx.rotate(rot);
    drawCardFace(sctx, card, i, -cw / 2, -ch / 2, cw, ch, { pad: 24 });
    ctx.restore();
  });

  // Folder front pocket lip covering bottom edges
  ctx.save();
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, fx - 6, fy + 92, folderW + 12, folderH - 88, 22);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.font = `700 ${isPortrait ? 28 : 24}px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${cards.length} ÖĞE ARŞİVDE`, width / 2, fy + 92 + (folderH - 88) / 2);
  ctx.restore();
}

// 2. Yelpaze gibi açılan kartlar
function cardsFanSpread(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'radial');
  const headBottom = drawHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = scene.cards.slice(0, 4);
  const n = cards.length;
  if (n === 0) return;

  const pivotX = width / 2;
  const pivotY = height - safeBottom + (isPortrait ? 180 : 210);
  const cw = isPortrait ? 430 : 390;
  const ch = isPortrait ? 520 : 440;
  const maxAngle = n === 1 ? 0 : isPortrait ? 0.34 : 0.48;
  const spreadP = easeOutBack(progress(localTime, 0.16, 0.9));

  cards.forEach((card, i) => {
    const t = n === 1 ? 0 : i / (n - 1) - 0.5;
    const angle = t * maxAngle * 2 * spreadP;
    const dist = Math.max(260, pivotY - headBottom - ch * 0.72);

    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.12 + i * 0.08, 0.45));
    ctx.translate(pivotX, pivotY);
    ctx.rotate(angle);
    drawCardFace(sctx, card, i, -cw / 2, -dist - ch * 0.35, cw, ch, {
      accentFill: i === Math.floor(n / 2),
      radius: 22,
    });
    ctx.restore();
  });
}

// 3. Yatay kayan karusel
function cardsHorizontalCarousel(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawHeader(scene, sctx, isPortrait);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = scene.cards.slice(0, 4);
  const n = cards.length;
  if (n === 0) return;

  const cw = isPortrait ? 680 : 620;
  const ch = isPortrait ? 620 : 430;
  const gap = 52;
  const cy = headBottom + (height - safeBottom - headBottom - ch) * 0.45;

  const scrollProgress = n > 1 ? easeInOutCubic(progress(localTime, 0.4, Math.max(1.2, duration - 1.1))) : 0;
  const activeFloat = scrollProgress * (n - 1);
  const centerX = width / 2;

  cards.forEach((card, i) => {
    const dist = i - activeFloat;
    const scale = Math.max(0.82, 1 - Math.abs(dist) * 0.14);
    const alpha = Math.max(0.32, 1 - Math.abs(dist) * 0.52);
    const x = centerX + dist * (cw + gap) - (cw * scale) / 2;
    const y = cy + (ch * (1 - scale)) / 2;

    ctx.save();
    ctx.globalAlpha = alpha;
    drawCardFace(sctx, card, i, x, y, cw * scale, ch * scale, {
      accentFill: Math.abs(dist) < 0.35,
      radius: 24,
    });
    ctx.restore();
  });

  // Clean progress indicator dots below carousel
  const dotY = cy + ch + 48;
  for (let i = 0; i < n; i++) {
    const isActive = Math.round(activeFloat) === i;
    ctx.fillStyle = isActive ? palette.accent : hexToRgba(palette.muted, 0.35);
    drawRoundedRect(ctx, centerX + (i - (n - 1) / 2) * 38 - (isActive ? 16 : 6), dotY, isActive ? 32 : 12, 10, 5);
    ctx.fill();
  }
}

// 4. 2x2 ızgara patlaması
function cardsGridBurst(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawHeader(scene, sctx, isPortrait);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = scene.cards.slice(0, 4);
  const n = cards.length;
  if (n === 0) return;

  const padX = isPortrait ? 68 : 112;
  const gridW = width - padX * 2;
  const availH = Math.max(260, height - headBottom - safeBottom - 44);
  const gap = isPortrait ? 26 : 32;

  const cols = n === 1 ? 1 : isPortrait && n < 4 ? 1 : n === 3 && !isPortrait ? 3 : 2;
  const rows = Math.ceil(n / cols);
  const cw = (gridW - gap * (cols - 1)) / cols;
  const ch = Math.min(rows === 1 ? 450 : isPortrait ? 340 : 280, (availH - gap * (rows - 1)) / rows);
  const startY = headBottom + 36 + (availH - (rows * ch + (rows - 1) * gap)) * 0.35;

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const tx = padX + col * (cw + gap);
    const ty = startY + row * (ch + gap);
    const p = easeOutBack(progress(localTime, 0.16 + i * 0.12, 0.65));

    const sx = width / 2 - cw / 2;
    const sy = startY + (rows * ch) / 2 - ch / 2;
    const x = sx + (tx - sx) * p;
    const y = sy + (ty - sy) * p;

    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.12 + i * 0.12, 0.38));
    drawCardFace(sctx, card, i, x, y, cw, ch);
    ctx.restore();
  });
}

// 5. Yukarıdan merdiven dizilimi
function cardsStaircase(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const headBottom = drawHeader(scene, sctx, false);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = scene.cards.slice(0, 4);
  const n = cards.length;
  if (n === 0) return;

  const padX = isPortrait ? 64 : 112;
  const availW = width - padX * 2;
  const availH = height - headBottom - safeBottom - 54;
  const cw = isPortrait ? availW * 0.72 : Math.min(460, availW * 0.38);
  const ch = isPortrait ? Math.min(250, availH / n - 20) : Math.min(280, availH * 0.48);

  cards.forEach((card, i) => {
    const frac = n === 1 ? 0 : i / (n - 1);
    const tx = padX + frac * (availW - cw);
    const ty = headBottom + 36 + frac * Math.max(0, availH - ch - 20);
    const p = easeOutExpo(progress(localTime, 0.14 + i * 0.16, 0.65));

    ctx.save();
    ctx.globalAlpha = p;
    drawCardFace(sctx, card, i, tx, ty - (1 - p) * 140, cw, ch, {
      accentFill: i === n - 1,
      pad: 24,
    });
    ctx.restore();
  });
}

// 6. Odak büyütmeli tek-tek geçiş
function cardsSpotlightFocus(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, localTime, duration, isPortrait } = sctx;
  drawStudioBackground(sctx, 'radial');
  const headBottom = drawHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = scene.cards.slice(0, 4);
  const n = cards.length;
  if (n === 0) return;

  const seg = Math.max(0.8, (duration - 0.5) / n);
  const activeIdx = Math.min(n - 1, Math.floor(Math.max(0, localTime - 0.15) / seg));

  const padX = isPortrait ? 64 : 112;
  const gap = isPortrait ? 24 : 30;
  const cols = isPortrait ? 1 : n;
  const rows = isPortrait ? n : 1;
  const availH = height - headBottom - safeBottom - 64;
  const cw = (width - padX * 2 - gap * (cols - 1)) / cols;
  const ch = Math.min(isPortrait ? 245 : 420, (availH - gap * (rows - 1)) / rows);
  const sy = headBottom + 36 + (availH - (rows * ch + (rows - 1) * gap)) * 0.35;

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (cw + gap);
    const y = sy + row * (ch + gap);
    const isFocused = i === activeIdx;
    const enterP = easeOutExpo(progress(localTime, 0.1 + i * 0.08, 0.55));
    const scale = isFocused ? 1.045 : 0.94;

    ctx.save();
    ctx.globalAlpha = enterP * (isFocused ? 1 : 0.42);
    ctx.translate(x + cw / 2, y + ch / 2);
    ctx.scale(scale, scale);
    drawCardFace(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      accentFill: isFocused,
    });
    ctx.restore();
  });
}

// 7. Karşılaştırma ikilisi (A vs B)
function cardsVersusAB(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cardA = scene.cards[0] ?? { id: 'a', label: 'A', title: 'Seçenek A', description: '' };
  const cardB = scene.cards[1] ?? { id: 'b', label: 'B', title: 'Seçenek B', description: '' };

  const pL = easeOutExpo(progress(localTime, 0.14, 0.68));
  const pR = easeOutExpo(progress(localTime, 0.24, 0.68));
  const vsP = easeOutBack(progress(localTime, 0.35, 0.6));

  const padX = isPortrait ? 72 : 120;
  const availH = height - headBottom - safeBottom - 70;

  if (!isPortrait) {
    const gap = 80;
    const cw = (width - padX * 2 - gap) / 2;
    const ch = Math.min(470, availH);
    const y = headBottom + 40 + (availH - ch) * 0.35;

    ctx.save();
    ctx.globalAlpha = pL;
    drawCardFace(sctx, cardA, 0, padX - (1 - pL) * 90, y, cw, ch);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = pR;
    drawCardFace(sctx, cardB, 1, padX + cw + gap + (1 - pR) * 90, y, cw, ch, { accentFill: true });
    ctx.restore();

    // VS Medallion
    ctx.save();
    ctx.translate(width / 2, y + ch / 2);
    ctx.scale(vsP, vsP);
    ctx.fillStyle = palette.background;
    ctx.beginPath();
    ctx.arc(0, 0, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.font = `800 34px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VS', 0, 2);
    ctx.restore();
  } else {
    const gap = 90;
    const cw = width - padX * 2;
    const ch = Math.min(410, (availH - gap) / 2);
    const y1 = headBottom + 36;
    const y2 = y1 + ch + gap;

    ctx.save();
    ctx.globalAlpha = pL;
    drawCardFace(sctx, cardA, 0, padX - (1 - pL) * 70, y1, cw, ch);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = pR;
    drawCardFace(sctx, cardB, 1, padX + (1 - pR) * 70, y2, cw, ch, { accentFill: true });
    ctx.restore();

    ctx.save();
    ctx.translate(width / 2, y1 + ch + gap / 2);
    ctx.scale(vsP, vsP);
    ctx.fillStyle = palette.background;
    ctx.beginPath();
    ctx.arc(0, 0, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.font = `800 30px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VS', 0, 2);
    ctx.restore();
  }
}

// 8. Yörünge/çevre dizilimi
function cardsOrbit(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.5;
  const cards = scene.cards.slice(0, 4);
  const n = cards.length;
  if (n === 0) return;

  const rx = isPortrait ? 280 : 540;
  const ry = isPortrait ? 430 : 250;
  const enterP = easeOutExpo(progress(localTime, 0, 0.9));

  // Orbit ellipse track
  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.3);
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 12]);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * enterP, ry * enterP, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Central hub title
  ctx.save();
  ctx.globalAlpha = enterP;
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(cx, cy, isPortrait ? 120 : 128, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `800 ${isPortrait ? 30 : 32}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawWrappedText(ctx, scene.title, cx, cy - 16, isPortrait ? 190 : 210, 34, {
    align: 'center',
    baseline: 'middle',
    maxLines: 2,
  });
  ctx.restore();

  // Orbiting cards
  const cw = isPortrait ? 350 : 370;
  const ch = isPortrait ? 240 : 210;
  cards.forEach((card, i) => {
    const baseAngle = -Math.PI / 2 + (i / n) * Math.PI * 2 + localTime * 0.14;
    const x = cx + Math.cos(baseAngle) * rx * enterP - cw / 2;
    const y = cy + Math.sin(baseAngle) * ry * enterP - ch / 2;
    ctx.save();
    ctx.globalAlpha = easeOutCubic(progress(localTime, 0.15 + i * 0.12, 0.45));
    drawCardFace(sctx, card, i, x, y, cw, ch, { pad: 22, radius: 18 });
    ctx.restore();
  });
}

// 9. Zaman akışı kutuları
function cardsTimelineBoxes(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  drawStudioBackground(sctx, 'grid');
  const headBottom = drawHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = scene.cards.slice(0, 4);
  const n = cards.length;
  if (n === 0) return;

  const spineP = easeInOutCubic(progress(localTime, 0.08, 0.9));

  if (!isPortrait) {
    const padX = 112;
    const lineY = headBottom + (height - safeBottom - headBottom) * 0.48;
    const lineW = width - padX * 2;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(padX, lineY);
    ctx.lineTo(padX + lineW * spineP, lineY);
    ctx.stroke();

    const cw = Math.min(390, (lineW - 40 * (n - 1)) / n);
    const ch = 235;
    cards.forEach((card, i) => {
      const cx = n === 1 ? width / 2 : padX + cw / 2 + (i / (n - 1)) * (lineW - cw);
      const isTop = i % 2 === 0;
      const p = easeOutExpo(progress(localTime, 0.22 + i * 0.14, 0.58));
      const boxY = isTop ? lineY - ch - 46 : lineY + 46;

      ctx.save();
      ctx.globalAlpha = p;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, lineY);
      ctx.lineTo(cx, isTop ? lineY - 46 : lineY + 46);
      ctx.stroke();

      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(cx, lineY, 10, 0, Math.PI * 2);
      ctx.fill();

      drawCardFace(sctx, card, i, cx - cw / 2, boxY + (1 - p) * (isTop ? -26 : 26), cw, ch, { pad: 22 });
      ctx.restore();
    });
  } else {
    const lineX = 116;
    const topY = headBottom + 56;
    const availH = height - safeBottom - topY - 24;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(lineX, topY);
    ctx.lineTo(lineX, topY + availH * spineP);
    ctx.stroke();

    const gap = 28;
    const ch = Math.min(250, (availH - gap * (n - 1)) / n);
    const cw = width - lineX - 110;
    cards.forEach((card, i) => {
      const y = topY + i * (ch + gap);
      const p = easeOutExpo(progress(localTime, 0.2 + i * 0.14, 0.58));
      ctx.save();
      ctx.globalAlpha = p;
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(lineX, y + ch / 2, 11, 0, Math.PI * 2);
      ctx.fill();
      drawCardFace(sctx, card, i, lineX + 46 + (1 - p) * 38, y, cw, ch, { pad: 24 });
      ctx.restore();
    });
  }
}

// 10. Üst üste yığılan deste
function cardsStackedDeck(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, localTime, duration, isPortrait } = sctx;
  drawStudioBackground(sctx, 'minimal');
  const headBottom = drawHeader(scene, sctx, true);
  const safeBottom = getWaveformSafeBottom(sctx);
  const cards = scene.cards.slice(0, 4);
  const n = cards.length;
  if (n === 0) return;

  const cw = isPortrait ? width - 160 : 880;
  const ch = isPortrait ? 640 : 460;
  const baseX = (width - cw) / 2;
  const baseY = headBottom + (height - safeBottom - headBottom - ch) * 0.42;
  const step = Math.max(0.7, (duration - 0.8) / n);

  cards.forEach((card, i) => {
    const startT = 0.15 + i * step;
    const p = easeOutExpo(progress(localTime, startT, 0.6));
    if (p <= 0.01) return;
    const stackOffset = (n - 1 - i) * 14;
    const slideX = (1 - p) * width * 0.55;
    const yOff = i * 16 - stackOffset * 0.4;

    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(baseX + cw / 2 + slideX, baseY + ch / 2 + yOff);
    ctx.rotate((1 - p) * 0.08 + (i % 2 === 0 ? -0.012 : 0.012));
    drawCardFace(sctx, card, i, -cw / 2, -ch / 2, cw, ch, {
      accentFill: i === n - 1,
      radius: 26,
      pad: 42,
    });
    ctx.restore();
  });
}
