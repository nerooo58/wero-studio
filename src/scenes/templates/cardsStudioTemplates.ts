import { CardsScene } from '../../types';
import {
  drawRoundedRect,
  getContrastText,
  getLuminance,
  hexToRgba,
  wrapTextLines,
} from '../../engine/canvasHelpers';
import { clamp, easeInOutCubic, easeOutExpo, lerp } from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import { getCardsFieldValue } from '../cardsTemplateFields';

// ─────────────────────────────────────────────────────────────────────────────
// Shared deterministic helpers scoped to Kartlar / Vurgu templates 31–40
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

function easeOutQuint(t: number): number {
  const x = clamp(t);
  return 1 - Math.pow(1 - x, 5);
}

function easeOutBackSoft(t: number): number {
  const x = clamp(t);
  const c1 = 1.25;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function stageP(p: number, start: number, span: number): number {
  return clamp((p - start) / Math.max(0.001, span), 0, 1);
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

function drawCardShell(
  ctx: CanvasRenderingContext2D,
  box: Box,
  radius: number,
  fill: string,
  border: string,
  light: boolean,
  shadowAlpha = 0.42,
  lineWidth = 2.2
): void {
  ctx.save();
  ctx.shadowColor = light ? `rgba(15,23,42,${shadowAlpha * 0.32})` : `rgba(0,0,0,${shadowAlpha})`;
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = fill;
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  ctx.restore();

  if (lineWidth > 0) {
    ctx.save();
    ctx.strokeStyle = border;
    ctx.lineWidth = lineWidth;
    drawRoundedRect(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.stroke();
    ctx.restore();
  }
}

function drawFrameGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  time: number,
  speed = 0.19,
  alpha = 0.88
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
  const w = Math.max(h * 1.45, ctx.measureText(clean).width + padX * 2);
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

function drawTextLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
  align: CanvasTextAlign = 'left'
): void {
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  lines.forEach((ln, i) => ctx.fillText(ln, x, y + i * lineHeight));
}

// ─────────────────────────────────────────────────────────────────────────────
// 31. İzleyici Yorumu Vurgu Kartı
// ─────────────────────────────────────────────────────────────────────────────
function cardsViewerComment(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.48, width * 0.46, palette.accent, light ? 0.09 : 0.16);

  const topTag = trUpper(getCardsFieldValue(scene, 'topTag'));
  const userName = getCardsFieldValue(scene, 'userName');
  const commentText = getCardsFieldValue(scene, 'commentText');
  const replyNote = getCardsFieldValue(scene, 'replyNote');
  const likeBadge = trUpper(getCardsFieldValue(scene, 'likeBadge'));

  const eCard = easeOutBackSoft(stageP(phase.enterRaw, 0.0, 0.52));
  const eReply = easeOutQuint(stageP(phase.enterRaw, 0.3, 0.48));
  const ex = easeInOutCubic(phase.exitRaw);

  const padX = isPortrait ? 48 : 138;
  const cardW = width - padX * 2;
  const replyH = isPortrait ? 112 : 96;
  const mainH = isPortrait ? Math.min(usableH - 360, 580) : Math.min(usableH - 290, 410);
  const startY = Math.max(66, (usableH - (mainH + 26 + replyH + 46)) / 2);

  // Top floating badge ("EN İYİ YORUM")
  ctx.save();
  ctx.globalAlpha = clamp(eCard, 0, 1) * (1 - ex);
  drawPill(ctx, topTag, width / 2, startY, palette.accent, getContrastText(palette.accent), isPortrait ? 18 : 19, 'center');
  ctx.restore();

  // Main viewer comment bubble card
  const mainY = startY + 56 + Math.sin(globalTime * 1.45) * 4.5;
  const mainBox: Box = { x: padX, y: mainY, w: cardW, h: mainH };
  ctx.save();
  ctx.globalAlpha = clamp(eCard, 0, 1) * (1 - ex);
  ctx.translate(0, lerp(36, 0, clamp(eCard, 0, 1)));
  drawCardShell(ctx, mainBox, 28, light ? '#FFFFFF' : palette.card, hexToRgba(palette.accent, 0.55), light, 0.48, 2.6);
  drawFrameGlint(ctx, mainBox.x, mainBox.y, mainBox.w, mainBox.h, 28, palette.accent, globalTime, 0.16, 0.85);

  // Avatar circle with user initial
  const avR = isPortrait ? 38 : 42;
  const avCx = mainBox.x + 42 + avR;
  const avCy = mainBox.y + 42 + avR;
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
  ctx.fill();
  const initial = (userName.replace('@', '').trim()[0] || 'Y').toLocaleUpperCase('tr-TR');
  ctx.font = `900 ${isPortrait ? 34 : 38}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initial, avCx, avCy + 2);

  // Username beside avatar
  ctx.font = `800 ${isPortrait ? 32 : 34}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(userName, avCx + avR + 22, avCy, mainBox.w - 300);

  // Comment text body
  const cTop = avCy + avR + 34;
  const cFit = fitText(ctx, `“${commentText}”`, mainBox.w - 88, isPortrait ? 44 : 48, 24, isPortrait ? 6 : 4, 700, FONT_DISPLAY);
  ctx.font = `700 ${cFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  const availH = mainBox.y + mainBox.h - cTop - 86;
  const blockH = cFit.lines.length * cFit.fontSize * 1.24;
  drawTextLines(ctx, cFit.lines, mainBox.x + 44, cTop + Math.max(0, (availH - blockH) / 2), cFit.fontSize * 1.24);

  // Like badge chip in bottom-left inside comment card
  drawPill(
    ctx,
    likeBadge,
    mainBox.x + 44,
    mainBox.y + mainBox.h - 68,
    hexToRgba('#EF4444', 0.16),
    light ? '#B91C1C' : '#FCA5A5',
    isPortrait ? 17 : 18,
    'left',
    hexToRgba('#EF4444', 0.45)
  );
  ctx.restore();

  // Indented creator reply bubble underneath
  const replyW = isPortrait ? cardW - 36 : cardW - 96;
  const replyBox: Box = { x: padX + (cardW - replyW), y: mainY + mainH + 26, w: replyW, h: replyH };
  ctx.save();
  ctx.globalAlpha = eReply * (1 - ex);
  ctx.translate(lerp(42, 0, eReply), 0);
  drawCardShell(ctx, replyBox, 22, light ? '#F8FAFC' : hexToRgba(palette.card, 0.94), palette.accent, light, 0.34, 2.2);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, replyBox.x, replyBox.y, 10, replyBox.h, 6);
  ctx.fill();
  const rf = fitText(ctx, replyNote, replyBox.w - 60, isPortrait ? 24 : 26, 17, 2, 600, FONT_BODY);
  ctx.font = `600 ${rf.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const rlh = rf.fontSize * 1.22;
  const rsy = replyBox.y + replyBox.h / 2 - ((rf.lines.length - 1) * rlh) / 2;
  rf.lines.forEach((ln, i) => ctx.fillText(ln, replyBox.x + 32, rsy + i * rlh));
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 32. Risk / Ödül Terazisi Kartları
// ─────────────────────────────────────────────────────────────────────────────
function cardsRiskRewardBalance(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  const riskCol = '#EF4444';
  const rewCol = '#10B981';

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.24, usableH * 0.5, width * 0.34, riskCol, light ? 0.08 : 0.14);
  drawDepthPool(ctx, width * 0.76, usableH * 0.5, width * 0.34, rewCol, light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const riskLevel = trUpper(getCardsFieldValue(scene, 'riskLevel'));
  const riskDesc = getCardsFieldValue(scene, 'riskDesc');
  const rewardLevel = trUpper(getCardsFieldValue(scene, 'rewardLevel'));
  const rewardDesc = getCardsFieldValue(scene, 'rewardDesc');
  const subtitle = getCardsFieldValue(scene, 'subtitle');

  const padX = isPortrait ? 48 : 96;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const eBeam = easeOutExpo(stageP(phase.enterRaw, 0.12, 0.5));
  const eCards = easeOutBackSoft(stageP(phase.enterRaw, 0.22, 0.48));
  const eFoot = easeOutQuint(stageP(phase.enterRaw, 0.4, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 70 : 52;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 54, 30, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const footH = isPortrait ? 88 : 74;
  const footY = usableH - footH - (isPortrait ? 38 : 34);
  const bodyY = topY + tFit.fontSize + (isPortrait ? 44 : 46);
  const bodyH = Math.max(300, footY - bodyY - 40);

  // Live gentle balance tilt!
  const tilt = Math.sin(globalTime * 1.4) * 5;

  const drawBalanceCard = (box: Box, label: string, level: string, desc: string, col: string, dy: number) => {
    ctx.save();
    ctx.globalAlpha = clamp(eCards, 0, 1) * (1 - ex);
    ctx.translate(0, dy);
    drawCardShell(ctx, box, 26, light ? '#FFFFFF' : palette.card, col, light, 0.44, 3);
    ctx.fillStyle = col;
    drawRoundedRect(ctx, box.x + 2, box.y + 2, box.w - 4, 12, 6);
    ctx.fill();

    ctx.font = `900 ${isPortrait ? 20 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = col;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(label, box.x + 36, box.y + 38);

    const p = drawPill(ctx, level, box.x + 36, box.y + 78, col, '#FFFFFF', isPortrait ? 19 : 21, 'left');
    const df = fitText(ctx, desc, box.w - 72, isPortrait ? 28 : 30, 18, 4, 600, FONT_BODY);
    ctx.font = `600 ${df.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    drawTextLines(ctx, df.lines, box.x + 36, p.y + p.h + 28, df.fontSize * 1.32);
    ctx.restore();
  };

  if (isPortrait) {
    const gapY = 74;
    const cH = (bodyH - gapY) / 2;
    drawBalanceCard({ x: padX, y: bodyY, w: width - padX * 2, h: cH }, 'RİSK', riskLevel, riskDesc, riskCol, tilt * 0.6);
    drawBalanceCard({ x: padX, y: bodyY + cH + gapY, w: width - padX * 2, h: cH }, 'ÖDÜL', rewardLevel, rewardDesc, rewCol, -tilt * 0.6);

    // Horizontal balance bar in middle
    const my = bodyY + cH + gapY / 2;
    ctx.save();
    ctx.globalAlpha = eBeam * (1 - ex);
    ctx.translate(width / 2, my);
    ctx.rotate(tilt * 0.008);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-210, 0);
    ctx.lineTo(210, 0);
    ctx.stroke();
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    const gapX = 128;
    const cW = (width - padX * 2 - gapX) / 2;
    const cH = bodyH - 36;
    drawBalanceCard({ x: padX, y: bodyY + 18, w: cW, h: cH }, 'RİSK', riskLevel, riskDesc, riskCol, -tilt);
    drawBalanceCard({ x: padX + cW + gapX, y: bodyY + 18, w: cW, h: cH }, 'ÖDÜL', rewardLevel, rewardDesc, rewCol, tilt);

    // Center fulcrum beam + pivot triangle
    const cx = width / 2;
    const cy = bodyY + bodyH / 2;
    ctx.save();
    ctx.globalAlpha = eBeam * (1 - ex);
    ctx.strokeStyle = hexToRgba(palette.text, 0.25);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, bodyY + 24);
    ctx.lineTo(cx, bodyY + bodyH - 24);
    ctx.stroke();
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 18);
    ctx.lineTo(cx + 20, cy + 16);
    ctx.lineTo(cx - 20, cy + 16);
    ctx.closePath();
    ctx.fill();
    // Tilting beam across fulcrum
    ctx.translate(cx, cy - 16);
    ctx.rotate(tilt * 0.015);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-48, 0);
    ctx.lineTo(48, 0);
    ctx.stroke();
    ctx.restore();
  }

  // Bottom decision banner
  ctx.save();
  ctx.globalAlpha = eFoot * (1 - ex);
  const footBox: Box = { x: padX, y: footY, w: width - padX * 2, h: footH };
  drawCardShell(ctx, footBox, 18, palette.accent, palette.accent, light, 0.34, 0);
  ctx.font = `800 ${isPortrait ? 23 : 26}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(subtitle, width / 2, footY + footH / 2, footBox.w - 44);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 33. 3'lü Paket / Tier Kartları (Bronz – Gümüş – Altın)
// ─────────────────────────────────────────────────────────────────────────────
function cardsTierPackages(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.78, usableH * 0.5, width * 0.38, '#F59E0B', light ? 0.1 : 0.18);

  const title = getCardsFieldValue(scene, 'title');
  const tiers = [
    { name: trUpper(getCardsFieldValue(scene, 't1Name')), price: getCardsFieldValue(scene, 't1Price'), f1: getCardsFieldValue(scene, 't1F1'), f2: getCardsFieldValue(scene, 't1F2'), col: '#CD7F32', feat: false },
    { name: trUpper(getCardsFieldValue(scene, 't2Name')), price: getCardsFieldValue(scene, 't2Price'), f1: getCardsFieldValue(scene, 't2F1'), f2: getCardsFieldValue(scene, 't2F2'), col: '#94A3B8', feat: false },
    { name: trUpper(getCardsFieldValue(scene, 't3Name')), price: getCardsFieldValue(scene, 't3Price'), f1: getCardsFieldValue(scene, 't3F1'), f2: getCardsFieldValue(scene, 't3F2'), col: '#F59E0B', feat: true },
  ];

  const padX = isPortrait ? 48 : 88;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.42));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 66 : 52;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 54, 30, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const bodyY = topY + tFit.fontSize + (isPortrait ? 40 : 48);
  const bodyH = Math.max(360, usableH - bodyY - (isPortrait ? 54 : 60));

  tiers.forEach((tier, idx) => {
    const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.1 + idx * 0.1, 0.48));
    const floatY = Math.sin(globalTime * 1.55 + idx * 1.2) * (tier.feat ? 5.5 : 3);
    const box: Box = isPortrait
      ? { x: padX, y: bodyY + idx * (((bodyH - 44) / 3) + 22), w: width - padX * 2, h: (bodyH - 44) / 3 }
      : {
          x: padX + idx * (((width - padX * 2 - 56) / 3) + 28),
          y: tier.feat ? bodyY - 18 : bodyY + 12,
          w: (width - padX * 2 - 56) / 3,
          h: tier.feat ? bodyH + 18 : bodyH - 12,
        };

    ctx.save();
    ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
    ctx.translate(0, lerp(44, 0, clamp(enter, 0, 1)) + floatY);

    drawCardShell(
      ctx,
      box,
      26,
      light ? '#FFFFFF' : palette.card,
      tier.feat ? tier.col : hexToRgba(tier.col, 0.55),
      light,
      tier.feat ? 0.52 : 0.34,
      tier.feat ? 3.4 : 2.2
    );
    if (tier.feat) {
      drawFrameGlint(ctx, box.x, box.y, box.w, box.h, 26, tier.col, globalTime, 0.19, 0.92);
    }

    if (isPortrait) {
      drawPill(ctx, tier.name, box.x + 28, box.y + 22, tier.col, '#0F172A', 17, 'left');
      ctx.font = `900 42px ${FONT_MONO}`;
      ctx.fillStyle = tier.feat ? tier.col : palette.text;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(tier.price, box.x + box.w - 30, box.y + 42, 260);

      [tier.f1, tier.f2].forEach((ft, fi) => {
        ctx.font = `600 22px ${FONT_BODY}`;
        ctx.fillStyle = palette.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`•  ${ft}`, box.x + 30, box.y + 104 + fi * 38, box.w - 60);
      });
    } else {
      const cx = box.x + box.w / 2;
      drawPill(ctx, tier.feat ? `★ ${tier.name}` : tier.name, cx, box.y + 34, tier.col, '#0F172A', 19, 'center');
      const pf = fitText(ctx, tier.price, box.w - 48, 56, 30, 1, 900, FONT_MONO);
      ctx.font = `900 ${pf.fontSize}px ${FONT_MONO}`;
      ctx.fillStyle = tier.feat ? tier.col : palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(pf.lines[0] || '', cx, box.y + 104, box.w - 44);

      ctx.strokeStyle = hexToRgba(palette.text, 0.12);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(box.x + 36, box.y + 186);
      ctx.lineTo(box.x + box.w - 36, box.y + 186);
      ctx.stroke();

      [tier.f1, tier.f2].forEach((ft, fi) => {
        const fy = box.y + 218 + fi * 68;
        ctx.fillStyle = hexToRgba(tier.col, light ? 0.12 : 0.16);
        drawRoundedRect(ctx, box.x + 28, fy, box.w - 56, 52, 12);
        ctx.fill();
        ctx.font = `700 22px ${FONT_BODY}`;
        ctx.fillStyle = palette.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ft, cx, fy + 26, box.w - 76);
      });
    }
    ctx.restore();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 34. Süreç Dosyası (Başlangıç -> Sorun -> Çözüm)
// ─────────────────────────────────────────────────────────────────────────────
function cardsProcessFile(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.5, width * 0.45, palette.accent, light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const rows = [
    { badge: trUpper(getCardsFieldValue(scene, 'p1Badge')), head: getCardsFieldValue(scene, 'p1Title'), note: getCardsFieldValue(scene, 'p1Note'), col: '#38BDF8' },
    { badge: trUpper(getCardsFieldValue(scene, 'p2Badge')), head: getCardsFieldValue(scene, 'p2Title'), note: getCardsFieldValue(scene, 'p2Note'), col: '#F59E0B' },
    { badge: trUpper(getCardsFieldValue(scene, 'p3Badge')), head: getCardsFieldValue(scene, 'p3Title'), note: getCardsFieldValue(scene, 'p3Note'), col: '#10B981' },
  ];

  const padX = isPortrait ? 48 : 112;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.42));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 72 : 54;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 54 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', padX, topY, width - padX * 2);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(padX, topY + tFit.fontSize + 10, 110, 5);
  ctx.restore();

  const bodyY = topY + tFit.fontSize + (isPortrait ? 46 : 48);
  const bodyH = Math.max(360, usableH - bodyY - (isPortrait ? 56 : 56));
  const gapY = isPortrait ? 26 : 24;
  const rowH = (bodyH - gapY * 2) / 3;

  rows.forEach((row, idx) => {
    const enter = easeOutExpo(stageP(phase.enterRaw, 0.12 + idx * 0.15, 0.48));
    const box: Box = { x: padX, y: bodyY + idx * (rowH + gapY), w: width - padX * 2, h: rowH };
    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(lerp(idx % 2 === 0 ? -54 : 54, 0, enter), Math.sin(globalTime * 1.5 + idx * 1.2) * 2.5);

    drawCardShell(ctx, box, 22, light ? '#FFFFFF' : palette.card, hexToRgba(row.col, 0.65), light, 0.4, 2.5);
    ctx.fillStyle = row.col;
    drawRoundedRect(ctx, box.x, box.y, 12, box.h, 8);
    ctx.fill();

    const p = drawPill(ctx, row.badge, box.x + 36, box.y + (isPortrait ? 26 : 24), row.col, '#0F172A', isPortrait ? 16 : 17, 'left');
    ctx.font = `900 ${isPortrait ? 32 : 36}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(row.head, box.x + 36, p.y + p.h + 12, box.w - 72);

    const nf = fitText(ctx, row.note, box.w - 72, isPortrait ? 23 : 24, 16, 2, 500, FONT_BODY);
    ctx.font = `500 ${nf.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.82);
    drawTextLines(ctx, nf.lines, box.x + 36, p.y + p.h + (isPortrait ? 54 : 58), nf.fontSize * 1.26);

    // Subtle right step index numeral
    ctx.font = `900 ${Math.round(rowH * 0.52)}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(row.col, 0.14);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`0${idx + 1}`, box.x + box.w - 30, box.y + box.h / 2 + 4);
    ctx.restore();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 35. Üst Düzey İpucu Kartı (Pro Tip)
// ─────────────────────────────────────────────────────────────────────────────
function cardsProTip(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.48, width * 0.48, palette.accent, light ? 0.1 : 0.18);

  const tipBadge = trUpper(getCardsFieldValue(scene, 'tipBadge'));
  const impactTag = trUpper(getCardsFieldValue(scene, 'impactTag'));
  const title = getCardsFieldValue(scene, 'title');
  const descText = getCardsFieldValue(scene, 'descText');
  const exampleText = getCardsFieldValue(scene, 'exampleText');

  const eCard = easeOutExpo(stageP(phase.enterRaw, 0.0, 0.52));
  const eEx = easeOutBackSoft(stageP(phase.enterRaw, 0.3, 0.48));
  const ex = easeInOutCubic(phase.exitRaw);

  const padX = isPortrait ? 48 : 132;
  const cardW = width - padX * 2;
  const cardH = isPortrait ? Math.min(usableH - 220, 820) : Math.min(usableH - 180, 560);
  const box: Box = { x: padX, y: (usableH - cardH) / 2 + Math.sin(globalTime * 1.4) * 5, w: cardW, h: cardH };

  ctx.save();
  ctx.globalAlpha = eCard * (1 - ex);
  ctx.translate(0, lerp(38, 0, eCard));
  drawCardShell(ctx, box, 30, light ? '#FFFFFF' : palette.card, palette.accent, light, 0.5, 3);
  drawFrameGlint(ctx, box.x, box.y, box.w, box.h, 30, palette.accent, globalTime, 0.18, 0.9);

  const inner = isPortrait ? 42 : 58;
  const p1 = drawPill(ctx, tipBadge, box.x + inner, box.y + inner, palette.accent, getContrastText(palette.accent), isPortrait ? 18 : 19, 'left');
  if (!isPortrait) {
    drawPill(ctx, impactTag, box.x + box.w - inner, box.y + inner, '#10B981', '#FFFFFF', 19, 'right');
  } else {
    drawPill(ctx, impactTag, box.x + inner, p1.y + p1.h + 12, '#10B981', '#FFFFFF', 17, 'left');
  }

  const tY = box.y + inner + p1.h + (isPortrait ? 78 : 38);
  const tFit = fitText(ctx, title, box.w - inner * 2, isPortrait ? 64 : 68, 34, 2, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  drawTextLines(ctx, tFit.lines, box.x + inner, tY, tFit.fontSize * 1.06);

  const dY = tY + tFit.lines.length * tFit.fontSize * 1.06 + 24;
  const dFit = fitText(ctx, descText, box.w - inner * 2, isPortrait ? 28 : 29, 18, 4, 500, FONT_BODY);
  ctx.font = `500 ${dFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, 0.85);
  drawTextLines(ctx, dFit.lines, box.x + inner, dY, dFit.fontSize * 1.32);

  // Recessed bottom example callout box
  const exH = isPortrait ? 132 : 104;
  const exBox: Box = { x: box.x + inner, y: box.y + box.h - inner - exH, w: box.w - inner * 2, h: exH };
  ctx.save();
  ctx.globalAlpha *= clamp(eEx, 0, 1);
  ctx.fillStyle = hexToRgba(palette.accent, light ? 0.08 : 0.12);
  drawRoundedRect(ctx, exBox.x, exBox.y, exBox.w, exBox.h, 18);
  ctx.fill();
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, exBox.x, exBox.y, 10, exBox.h, 6);
  ctx.fill();
  const ef = fitText(ctx, exampleText, exBox.w - 58, isPortrait ? 24 : 25, 16, 3, 700, FONT_MONO);
  ctx.font = `700 ${ef.fontSize}px ${FONT_MONO}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const elh = ef.fontSize * 1.24;
  const esy = exBox.y + exBox.h / 2 - ((ef.lines.length - 1) * elh) / 2;
  ef.lines.forEach((ln, i) => ctx.fillText(ln, exBox.x + 32, esy + i * elh));
  ctx.restore();

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 36. Haber / Bilgi Bülteni İkilisi
// ─────────────────────────────────────────────────────────────────────────────
function cardsNewsBulletinDuo(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.25, width * 0.45, '#EF4444', light ? 0.07 : 0.12);

  const title = getCardsFieldValue(scene, 'title');
  const dateTag = trUpper(getCardsFieldValue(scene, 'dateTag'));
  const items = [
    { cat: trUpper(getCardsFieldValue(scene, 'n1Cat')), head: getCardsFieldValue(scene, 'n1Title'), desc: getCardsFieldValue(scene, 'n1Desc'), col: palette.accent },
    { cat: trUpper(getCardsFieldValue(scene, 'n2Cat')), head: getCardsFieldValue(scene, 'n2Title'), desc: getCardsFieldValue(scene, 'n2Desc'), col: '#EF4444' },
  ];

  const padX = isPortrait ? 48 : 96;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 68 : 54;
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  const dp = drawPill(ctx, dateTag, isPortrait ? width / 2 : width - padX, topY, hexToRgba(palette.text, 0.08), palette.text, isPortrait ? 17 : 18, isPortrait ? 'center' : 'right', hexToRgba(palette.text, 0.2));
  const tFit = fitText(ctx, title, isPortrait ? width - padX * 2 : width - padX * 2 - dp.w - 32, isPortrait ? 52 : 54, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = isPortrait ? 'center' : 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', isPortrait ? width / 2 : padX, isPortrait ? dp.y + dp.h + 18 : topY, width - padX * 2);

  const lineY = isPortrait ? dp.y + dp.h + tFit.fontSize + 34 : topY + Math.max(dp.h, tFit.fontSize) + 20;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(padX, lineY, width - padX * 2, 4);
  ctx.restore();

  const bodyY = lineY + (isPortrait ? 34 : 38);
  const bodyH = Math.max(320, usableH - bodyY - (isPortrait ? 52 : 60));

  items.forEach((item, idx) => {
    const enter = easeOutExpo(stageP(phase.enterRaw, 0.14 + idx * 0.14, 0.5));
    const box: Box = isPortrait
      ? { x: padX, y: bodyY + idx * (((bodyH - 28) / 2) + 28), w: width - padX * 2, h: (bodyH - 28) / 2 }
      : { x: padX + idx * (((width - padX * 2 - 36) / 2) + 36), y: bodyY, w: (width - padX * 2 - 36) / 2, h: bodyH };

    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(0, lerp(42, 0, enter) + Math.sin(globalTime * 1.5 + idx * 1.8) * 3.5);
    drawCardShell(ctx, box, 24, light ? '#FFFFFF' : palette.card, hexToRgba(item.col, 0.55), light, 0.42, 2.4);

    const p = drawPill(ctx, item.cat, box.x + 34, box.y + 32, item.col, '#FFFFFF', 17, 'left');
    const hf = fitText(ctx, item.head, box.w - 68, isPortrait ? 38 : 42, 24, 2, 900, FONT_DISPLAY);
    const hy = p.y + p.h + 24;
    ctx.font = `900 ${hf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawTextLines(ctx, hf.lines, box.x + 34, hy, hf.fontSize * 1.12);

    const df = fitText(ctx, item.desc, box.w - 68, isPortrait ? 24 : 26, 17, 4, 500, FONT_BODY);
    ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.82);
    drawTextLines(ctx, df.lines, box.x + 34, hy + hf.lines.length * hf.fontSize * 1.12 + 22, df.fontSize * 1.32);
    ctx.restore();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 37. Klasör + 3 Alt Dosya Kartı
// ─────────────────────────────────────────────────────────────────────────────
function cardsFolderAndFiles(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.48, width * 0.46, palette.accent, light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const subtitle = getCardsFieldValue(scene, 'subtitle');
  const files = [
    { name: getCardsFieldValue(scene, 'f1Name'), desc: getCardsFieldValue(scene, 'f1Desc'), tag: trUpper(getCardsFieldValue(scene, 'f1Tag')) },
    { name: getCardsFieldValue(scene, 'f2Name'), desc: getCardsFieldValue(scene, 'f2Desc'), tag: trUpper(getCardsFieldValue(scene, 'f2Tag')) },
    { name: getCardsFieldValue(scene, 'f3Name'), desc: getCardsFieldValue(scene, 'f3Desc'), tag: trUpper(getCardsFieldValue(scene, 'f3Tag')) },
  ];

  const padX = isPortrait ? 48 : 96;
  const eFolder = easeOutExpo(stageP(phase.enterRaw, 0.0, 0.48));
  const ex = easeInOutCubic(phase.exitRaw);

  const folderY = isPortrait ? 92 : 84;
  const folderH = usableH - folderY - (isPortrait ? 56 : 58);
  const folderW = width - padX * 2;

  ctx.save();
  ctx.globalAlpha = eFolder * (1 - ex);
  ctx.translate(0, lerp(34, 0, eFolder));

  // Classic folder ear tab on top-left corner
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, padX + 24, folderY - 34, isPortrait ? 240 : 280, 48, 16);
  ctx.fill();
  ctx.font = `800 17px ${FONT_MONO}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PROJE KLASÖRÜ', padX + 24 + (isPortrait ? 120 : 140), folderY - 12);

  // Outer folder body
  drawCardShell(ctx, { x: padX, y: folderY, w: folderW, h: folderH }, 26, light ? '#FFFFFF' : palette.card, hexToRgba(palette.accent, 0.6), light, 0.5, 2.8);

  const inner = isPortrait ? 36 : 48;
  const tFit = fitText(ctx, title, folderW - inner * 2, isPortrait ? 50 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', padX + inner, folderY + inner, folderW - inner * 2);

  ctx.font = `500 ${isPortrait ? 23 : 24}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, 0.78);
  ctx.fillText(subtitle, padX + inner, folderY + inner + tFit.fontSize + 10, folderW - inner * 2);

  // 3 nested sub-file cards popping out inside folder
  const fTop = folderY + inner + tFit.fontSize + (isPortrait ? 68 : 66);
  const fAreaH = folderY + folderH - inner - fTop;
  const fAreaW = folderW - inner * 2;

  files.forEach((file, idx) => {
    const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.16 + idx * 0.11, 0.46));
    const floatY = Math.sin(globalTime * 1.6 + idx * 1.3) * 3.5;
    const fBox: Box = isPortrait
      ? { x: padX + inner, y: fTop + idx * (((fAreaH - 36) / 3) + 18), w: fAreaW, h: (fAreaH - 36) / 3 }
      : { x: padX + inner + idx * (((fAreaW - 48) / 3) + 24), y: fTop, w: (fAreaW - 48) / 3, h: fAreaH };

    ctx.save();
    ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
    ctx.translate(0, lerp(34, 0, clamp(enter, 0, 1)) + floatY);
    drawCardShell(
      ctx,
      fBox,
      20,
      light ? '#F8FAFC' : hexToRgba('#0B101B', 0.92),
      hexToRgba(palette.accent, idx === 0 ? 0.8 : 0.3),
      light,
      0.26,
      2
    );
    const p = drawPill(ctx, file.tag, fBox.x + 24, fBox.y + 24, hexToRgba(palette.accent, 0.18), palette.accent, 15, 'left');
    ctx.font = `800 ${isPortrait ? 30 : 32}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(file.name, fBox.x + 24, p.y + p.h + 18, fBox.w - 48);

    const df = fitText(ctx, file.desc, fBox.w - 48, isPortrait ? 22 : 23, 15, 3, 500, FONT_BODY);
    ctx.font = `500 ${df.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.78);
    drawTextLines(ctx, df.lines, fBox.x + 24, p.y + p.h + 62, df.fontSize * 1.28);
    ctx.restore();
  });

  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 38. Kim / Nerede / Ne Zaman Kartları
// ─────────────────────────────────────────────────────────────────────────────
function cardsWhoWhereWhen(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.45, width * 0.44, palette.accent, light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const subtitle = getCardsFieldValue(scene, 'subtitle');
  const items = [
    { q: 'KİM?', val: getCardsFieldValue(scene, 'whoVal'), note: getCardsFieldValue(scene, 'whoNote'), col: '#38BDF8' },
    { q: 'NEREDE?', val: getCardsFieldValue(scene, 'whereVal'), note: getCardsFieldValue(scene, 'whereNote'), col: palette.accent },
    { q: 'NE ZAMAN?', val: getCardsFieldValue(scene, 'whenVal'), note: getCardsFieldValue(scene, 'whenNote'), col: '#10B981' },
  ];

  const padX = isPortrait ? 48 : 88;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.42));
  const eFoot = easeOutQuint(stageP(phase.enterRaw, 0.4, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 70 : 54;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 56 : 54, 30, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const footH = isPortrait ? 86 : 74;
  const footY = usableH - footH - (isPortrait ? 38 : 38);
  const bodyY = topY + tFit.fontSize + (isPortrait ? 44 : 48);
  const bodyH = Math.max(320, footY - bodyY - 40);

  items.forEach((it, idx) => {
    const enter = easeOutBackSoft(stageP(phase.enterRaw, 0.12 + idx * 0.12, 0.46));
    const floatY = Math.sin(globalTime * 1.6 + idx * 1.5) * 4;
    const box: Box = isPortrait
      ? { x: padX, y: bodyY + idx * (((bodyH - 44) / 3) + 22), w: width - padX * 2, h: (bodyH - 44) / 3 }
      : { x: padX + idx * (((width - padX * 2 - 56) / 3) + 28), y: bodyY, w: (width - padX * 2 - 56) / 3, h: bodyH };

    ctx.save();
    ctx.globalAlpha = clamp(enter, 0, 1) * (1 - ex);
    ctx.translate(0, lerp(36, 0, clamp(enter, 0, 1)) + floatY);
    drawCardShell(ctx, box, 26, light ? '#FFFFFF' : palette.card, hexToRgba(it.col, 0.72), light, 0.42, 2.6);

    const cx = box.x + box.w / 2;
    const p = drawPill(ctx, it.q, cx, box.y + (isPortrait ? 24 : 38), it.col, '#0F172A', isPortrait ? 18 : 20, 'center');
    const vf = fitText(ctx, it.val, box.w - 48, isPortrait ? 40 : 44, 24, 2, 900, FONT_DISPLAY);
    const vy = p.y + p.h + (isPortrait ? 18 : 34);
    ctx.font = `900 ${vf.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    drawTextLines(ctx, vf.lines, cx, vy, vf.fontSize * 1.12, 'center');

    ctx.font = `500 ${isPortrait ? 21 : 23}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.78);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(it.note, cx, vy + vf.lines.length * vf.fontSize * 1.12 + 16, box.w - 48);
    ctx.restore();
  });

  ctx.save();
  ctx.globalAlpha = eFoot * (1 - ex);
  drawCardShell(ctx, { x: padX, y: footY, w: width - padX * 2, h: footH }, 18, palette.accent, palette.accent, light, 0.34, 0);
  ctx.font = `800 ${isPortrait ? 22 : 25}px ${FONT_DISPLAY}`;
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(subtitle, width / 2, footY + footH / 2, width - padX * 2 - 44);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// 39. Hızlı Mini Karşılaştırma Şeritleri
// ─────────────────────────────────────────────────────────────────────────────
function cardsMiniComparisonStrips(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.52, width * 0.45, palette.accent, light ? 0.08 : 0.14);

  const title = getCardsFieldValue(scene, 'title');
  const leftCol = trUpper(getCardsFieldValue(scene, 'leftCol'));
  const rightCol = trUpper(getCardsFieldValue(scene, 'rightCol'));
  const rows = [
    { name: getCardsFieldValue(scene, 'r1Name'), l: getCardsFieldValue(scene, 'r1Left'), r: getCardsFieldValue(scene, 'r1Right') },
    { name: getCardsFieldValue(scene, 'r2Name'), l: getCardsFieldValue(scene, 'r2Left'), r: getCardsFieldValue(scene, 'r2Right') },
    { name: getCardsFieldValue(scene, 'r3Name'), l: getCardsFieldValue(scene, 'r3Left'), r: getCardsFieldValue(scene, 'r3Right') },
  ];

  const padX = isPortrait ? 44 : 112;
  const eHead = easeOutQuint(stageP(phase.enterRaw, 0.0, 0.45));
  const ex = easeInOutCubic(phase.exitRaw);

  const topY = isPortrait ? 78 : 64;
  const tFit = fitText(ctx, title, width - padX * 2, isPortrait ? 52 : 52, 28, 1, 900, FONT_DISPLAY);
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(tFit.lines[0] || '', width / 2, topY, width - padX * 2);
  ctx.restore();

  const tableW = width - padX * 2;
  const headY = topY + tFit.fontSize + (isPortrait ? 46 : 42);
  const nameColW = tableW * (isPortrait ? 0.34 : 0.36);
  const valColW = (tableW - nameColW) / 2;
  const leftCx = padX + nameColW + valColW / 2;
  const rightCx = padX + nameColW + valColW + valColW / 2;

  // Column header pills
  ctx.save();
  ctx.globalAlpha = eHead * (1 - ex);
  drawPill(ctx, leftCol, leftCx, headY, hexToRgba(palette.text, 0.1), palette.text, isPortrait ? 17 : 19, 'center', hexToRgba(palette.text, 0.22));
  drawPill(ctx, rightCol, rightCx, headY, palette.accent, getContrastText(palette.accent), isPortrait ? 17 : 19, 'center');
  ctx.restore();

  const rowsTop = headY + (isPortrait ? 64 : 68);
  const gapY = isPortrait ? 24 : 26;
  const availH = Math.max(300, usableH - rowsTop - (isPortrait ? 78 : 74));
  const rowH = Math.min(isPortrait ? 150 : 122, (availH - gapY * 2) / 3);

  rows.forEach((row, idx) => {
    const enter = easeOutExpo(stageP(phase.enterRaw, 0.14 + idx * 0.13, 0.48));
    const box: Box = { x: padX, y: rowsTop + idx * (rowH + gapY), w: tableW, h: rowH };
    const cy = box.y + box.h / 2;

    ctx.save();
    ctx.globalAlpha = enter * (1 - ex);
    ctx.translate(lerp(-48, 0, enter), Math.sin(globalTime * 1.45 + idx * 1.2) * 2.5);
    drawCardShell(ctx, box, 22, light ? '#FFFFFF' : palette.card, hexToRgba(palette.text, 0.18), light, 0.36, 2);

    // Highlighted right column pill backing
    ctx.fillStyle = hexToRgba(palette.accent, light ? 0.1 : 0.16);
    drawRoundedRect(ctx, padX + nameColW + valColW + 8, box.y + 10, valColW - 18, box.h - 20, 14);
    ctx.fill();

    ctx.font = `800 ${isPortrait ? 26 : 30}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(row.name, box.x + 28, cy, nameColW - 40);

    ctx.font = `800 ${isPortrait ? 28 : 34}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(palette.text, 0.78);
    ctx.textAlign = 'center';
    ctx.fillText(row.l, leftCx, cy, valColW - 28);

    ctx.fillStyle = palette.accent;
    ctx.fillText(row.r, rightCx, cy, valColW - 36);
    ctx.restore();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 40. Altın Kural / Önemli Uyarı Vitrini
// ─────────────────────────────────────────────────────────────────────────────
function cardsGoldenRuleAlert(scene: CardsScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, isPortrait, palette, phase, globalTime } = sctx;
  const light = isLightPalette(palette.background);
  const safeBottom = getWaveformSafeBottom(sctx);
  const usableH = height - safeBottom;

  const warn = '#F59E0B';
  drawStudioBackground(sctx);
  drawDepthPool(ctx, width * 0.5, usableH * 0.45, width * 0.48, warn, light ? 0.12 : 0.18);

  const alertTag = trUpper(getCardsFieldValue(scene, 'alertTag'));
  const rememberBadge = trUpper(getCardsFieldValue(scene, 'rememberBadge'));
  const title = getCardsFieldValue(scene, 'title');
  const reasonText = getCardsFieldValue(scene, 'reasonText');
  const subtitle = getCardsFieldValue(scene, 'subtitle');

  const eCard = easeOutBackSoft(stageP(phase.enterRaw, 0.0, 0.52));
  const eFoot = easeOutQuint(stageP(phase.enterRaw, 0.34, 0.46));
  const ex = easeInOutCubic(phase.exitRaw);

  const padX = isPortrait ? 48 : 138;
  const cardW = width - padX * 2;
  const cardH = isPortrait ? Math.min(usableH - 220, 760) : Math.min(usableH - 180, 520);
  const box: Box = { x: padX, y: (usableH - cardH) / 2 + Math.sin(globalTime * 1.4) * 4, w: cardW, h: cardH };

  ctx.save();
  ctx.globalAlpha = clamp(eCard, 0, 1) * (1 - ex);
  ctx.translate(width / 2, usableH / 2);
  ctx.scale(lerp(0.85, 1, clamp(eCard, 0, 1)), lerp(0.85, 1, clamp(eCard, 0, 1)));
  ctx.translate(-width / 2, -usableH / 2);

  drawCardShell(ctx, box, 32, light ? '#FFFFFF' : palette.card, warn, light, 0.54, 3.8);
  drawFrameGlint(ctx, box.x, box.y, box.w, box.h, 32, warn, globalTime, 0.22, 0.94);

  // Top floating warning pill
  drawPill(ctx, alertTag, width / 2, box.y - 26, warn, '#0F172A', isPortrait ? 20 : 22, 'center');

  // Subtle decorative top & bottom warning stripe bands inside card margin
  ctx.fillStyle = hexToRgba(warn, 0.14);
  ctx.fillRect(box.x + 48, box.y + 52, box.w - 96, 6);

  // Giant golden rule title
  const tY = box.y + (isPortrait ? 110 : 88);
  const tFit = fitText(ctx, title, box.w - 92, isPortrait ? 66 : 68, 34, 2, 900, FONT_DISPLAY);
  ctx.font = `900 ${tFit.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  drawTextLines(ctx, tFit.lines, width / 2, tY, tFit.fontSize * 1.06, 'center');

  // Short reason line
  const rY = tY + tFit.lines.length * tFit.fontSize * 1.06 + (isPortrait ? 34 : 28);
  const rFit = fitText(ctx, reasonText, box.w - 110, isPortrait ? 28 : 28, 18, 3, 500, FONT_BODY);
  ctx.font = `500 ${rFit.fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = hexToRgba(palette.text, 0.85);
  drawTextLines(ctx, rFit.lines, width / 2, rY, rFit.fontSize * 1.32, 'center');

  // Bottom "UNUTMA" badge + closing note strip
  ctx.save();
  ctx.globalAlpha *= eFoot;
  const footY = box.y + box.h - (isPortrait ? 150 : 122);
  const rem = drawPill(ctx, rememberBadge, width / 2, footY, hexToRgba(warn, 0.2), light ? '#92400E' : '#FDE68A', isPortrait ? 17 : 18, 'center', warn);
  ctx.font = `700 ${isPortrait ? 23 : 24}px ${FONT_BODY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(subtitle, width / 2, rem.y + rem.h + 16, box.w - 84);
  ctx.restore();

  ctx.restore();
}

export function renderCardsStudioTemplate(
  id: number,
  scene: CardsScene,
  sctx: SceneRenderContext
): void {
  switch (id) {
    case 31:
      cardsViewerComment(scene, sctx);
      break;
    case 32:
      cardsRiskRewardBalance(scene, sctx);
      break;
    case 33:
      cardsTierPackages(scene, sctx);
      break;
    case 34:
      cardsProcessFile(scene, sctx);
      break;
    case 35:
      cardsProTip(scene, sctx);
      break;
    case 36:
      cardsNewsBulletinDuo(scene, sctx);
      break;
    case 37:
      cardsFolderAndFiles(scene, sctx);
      break;
    case 38:
      cardsWhoWhereWhen(scene, sctx);
      break;
    case 39:
      cardsMiniComparisonStrips(scene, sctx);
      break;
    case 40:
    default:
      cardsGoldenRuleAlert(scene, sctx);
      break;
  }
}
