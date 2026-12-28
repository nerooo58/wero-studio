import { TitleScene } from '../../types';
import {
  drawRoundedRect,
  getContrastText,
  getLuminance,
  hexToRgba,
  wrapTextLines,
} from '../../engine/canvasHelpers';
import {
  clamp,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  progress,
} from '../../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  getWaveformSafeBottom,
  SceneRenderContext,
} from '../common';
import { renderTitleProTemplate } from './titleProTemplates';
import { renderTitleStudioTemplate } from './titleStudioTemplates';

export function renderTitleTemplate(scene: TitleScene, sctx: SceneRenderContext): void {
  const id = Math.max(1, Math.min(40, scene.templateId || 1));
  if (id >= 31) {
    renderTitleStudioTemplate(id, scene, sctx);
    return;
  }
  if (id >= 21) {
    renderTitleProTemplate(id, scene, sctx);
    return;
  }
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
    case 11:
      titleUrgentCountdown(scene, sctx);
      break;
    case 12:
      titleChapterPlaque(scene, sctx);
      break;
    case 13:
      titleVersusClash(scene, sctx);
      break;
    case 14:
      titleChallengeStamp(scene, sctx);
      break;
    case 15:
      titleStepByStepGuide(scene, sctx);
      break;
    case 16:
      titleBreakingUpdate(scene, sctx);
      break;
    case 17:
      titleMissionStartedHud(scene, sctx);
      break;
    case 18:
      titleCuriosityHook(scene, sctx);
      break;
    case 19:
      titleSplitContrast(scene, sctx);
      break;
    case 20:
      titleTop5Showcase(scene, sctx);
      break;
  }
}

/* ============================================================================
 *  MOTION GRAPHICS HELPERS (scoped exclusively to Başlık / Açılış)
 * ========================================================================== */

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

function easeInOutQuart(t: number): number {
  const x = clamp(t);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
}

/** Smoothly scales entrance stagger delays relative to scene duration */
function stageP(localTime: number, duration: number, startSec: number, spanSec: number): number {
  const scale = Math.min(1, Math.max(0.45, duration / 3.4));
  return progress(localTime, startSec * scale, Math.max(0.16, spanSec * scale));
}

function isLightPalette(bgHex: string): boolean {
  return getLuminance(bgHex) > 0.56;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixHex(a: string, b: string, t: number): string {
  const k = clamp(t);
  const [r1, g1, b1] = parseHexRgb(a);
  const [r2, g2, b2] = parseHexRgb(b);
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return `rgb(${r}, ${g}, ${bl})`;
}

/**
 * Dynamically fits font size so Turkish headlines NEVER clip or overflow
 * on either 16:9 or 9:16 screens.
 */
function fitTextLayout(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  baseSize: number,
  minSize: number,
  weight: number,
  family: string,
  maxLines: number
): { fontSize: number; lines: string[]; lineHeight: number } {
  const safeText = (text || '').trim();
  let size = baseSize;
  let lines: string[] = [];
  const step = 4;

  while (size >= minSize) {
    ctx.font = `${weight} ${size}px ${family}`;
    lines = wrapTextLines(ctx, safeText, maxWidth, maxLines);
    const fitsWidth = lines.every((l) => ctx.measureText(l).width <= maxWidth * 1.02);
    const wordsTotal = safeText.split(/\s+/).filter(Boolean).length;
    const wordsShown = lines.join(' ').split(/\s+/).filter(Boolean).length;
    if (fitsWidth && wordsShown >= wordsTotal) {
      return { fontSize: size, lines, lineHeight: size * 1.08 };
    }
    size -= step;
  }

  ctx.font = `${weight} ${minSize}px ${family}`;
  lines = wrapTextLines(ctx, safeText, maxWidth, maxLines);
  return { fontSize: minSize, lines, lineHeight: minSize * 1.1 };
}

function drawChamferRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number
): void {
  const c = Math.max(0, Math.min(cut, w * 0.4, h * 0.4));
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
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

function drawStarPolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  points: number,
  rot = -Math.PI / 2
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? outerR : innerR;
    const ang = rot + (i * Math.PI) / points;
    const px = cx + Math.cos(ang) * rad;
    const py = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawDepthPool(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number
): void {
  if (alpha <= 0.002 || radius <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, hexToRgba(color, alpha));
  g.addColorStop(0.5, hexToRgba(color, alpha * 0.35));
  g.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function drawVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  isLight: boolean,
  strength = 0.28
): void {
  const cx = width * 0.5;
  const cy = height * 0.5;
  const outer = Math.hypot(width, height) * 0.58;
  const g = ctx.createRadialGradient(cx, cy, outer * 0.35, cx, cy, outer);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, isLight ? `rgba(15,23,42,${strength * 0.28})` : `rgba(2,6,14,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
}

function drawAmbientParticles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color: string,
  secondaryColor: string,
  count: number,
  time: number,
  alphaScale: number,
  mode: 'float' | 'rise' | 'drift' = 'float'
): void {
  if (alphaScale <= 0.01) return;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const seed = i * 1.6180339;
    const baseX = ((i * 239.3 + 73) % width);
    const baseY = ((i * 173.7 + 91) % height);
    let x = baseX;
    let y = baseY;
    if (mode === 'float') {
      x = baseX + Math.sin(time * (0.4 + (i % 3) * 0.14) + seed) * 28;
      y = baseY + Math.cos(time * (0.35 + (i % 4) * 0.1) + seed * 1.3) * 24;
    } else if (mode === 'rise') {
      const spd = 34 + (i % 5) * 18;
      x = baseX + Math.sin(time * 0.9 + seed) * 24;
      y = height + 20 - (((time * spd + i * 127) % (height + 40)));
    } else {
      const spd = 28 + (i % 4) * 14;
      x = (baseX + time * spd) % (width + 20) - 10;
      y = baseY + Math.sin(time * 0.7 + seed) * 14;
    }
    const r = 1.8 + (i % 4) * 1.25;
    const twinkle = 0.55 + 0.45 * Math.sin(time * (1.8 + (i % 5) * 0.4) + seed * 2);
    ctx.fillStyle = hexToRgba(i % 3 === 0 ? color : secondaryColor, (0.14 + (i % 3) * 0.07) * twinkle * alphaScale);
    if (i % 5 === 0) {
      drawDiamond(ctx, x, y, r * 1.45);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Razor-sharp vertical clip-mask reveal for a single text line */
function drawMaskedTextLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  lineHeight: number,
  enterP: number,
  exitP: number,
  align: CanvasTextAlign = 'center',
  fromTop = false
): void {
  const inE = easeOutQuint(enterP);
  const outE = easeInOutCubic(exitP);
  const vis = clamp(inE * 1.2) * (1 - outE * 0.85);
  if (vis <= 0.01) return;

  const dir = fromTop ? -1 : 1;
  const shiftY = (1 - inE) * lineHeight * 1.05 * dir - outE * lineHeight * 0.65 * dir;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 1600, y - lineHeight * 0.16, 3200, lineHeight * 1.32);
  ctx.clip();
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  ctx.globalAlpha *= vis;
  ctx.fillText(text, x, y + shiftY);
  ctx.restore();
}

/** Subtle traveling hairline highlight orbiting a rounded rectangle border */
function drawBorderGlint(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  time: number,
  speed = 0.24,
  alpha = 0.72
): void {
  const perim = 2 * (w + h) - 8 * r + 2 * Math.PI * r;
  if (perim <= 20) return;
  const segLen = Math.min(perim * 0.18, 220);
  const offset = -((time * speed * perim) % perim);
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.setLineDash([segLen, perim]);
  ctx.lineDashOffset = offset;
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawPrecisionTicks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
  lineWidth = 2.5
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'square';
  ctx.beginPath();
  // TL
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  // TR
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + len);
  // BL
  ctx.moveTo(x, y + h - len);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + len, y + h);
  // BR
  ctx.moveTo(x + w - len, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - len);
  ctx.stroke();
  ctx.restore();
}

function drawSubtitleBlock(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  fontSize: number,
  color: string,
  enterP: number,
  exitP: number,
  align: CanvasTextAlign = 'center',
  maxLines = 2,
  weight = 500
): number {
  const trimmed = (text || '').trim();
  if (!trimmed) return 0;
  const inE = easeOutCubic(enterP);
  const outE = easeInOutCubic(exitP);
  const alpha = inE * (1 - outE * 0.85);
  if (alpha <= 0.01) return 0;

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = `${weight} ${fontSize}px ${FONT_BODY}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  const lines = wrapTextLines(ctx, trimmed, maxWidth, maxLines);
  const lh = fontSize * 1.4;
  const offsetY = (1 - inE) * 20 - outE * 14;
  lines.forEach((l, i) => ctx.fillText(l, x, y + offsetY + i * lh));
  ctx.restore();
  return lines.length * lh;
}

/* ============================================================================
 *  1. KİNETİK PATLAMA — Layered Radial Shockwave & Echo-Snap Headline
 * ========================================================================== */
function titleKineticBurst(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignette(ctx, width, height, isLight, 0.34);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;
  const exit = phase.exitEased;
  const alive = 1 - exit * 0.65;

  drawDepthPool(ctx, cx, cy, isPortrait ? 520 : 620, palette.accent, isLight ? 0.14 : 0.22 * alive);
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 18, localTime, alive, 'float');

  // Dual expanding shockwave impact rings
  const shock1 = easeOutExpo(stageP(localTime, duration, 0, 0.95));
  const shock2 = easeOutExpo(stageP(localTime, duration, 0.12, 1.05));
  const maxRing = (isPortrait ? 430 : 500) * (1 - exit * 0.2);

  ctx.save();
  ctx.translate(cx, cy);
  if (shock1 > 0.01 && shock1 < 0.995) {
    ctx.strokeStyle = hexToRgba(palette.accent, (1 - shock1) * 0.72);
    ctx.lineWidth = Math.max(1.5, 8 * (1 - shock1));
    ctx.beginPath();
    ctx.arc(0, 0, maxRing * (0.25 + shock1 * 0.95), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (shock2 > 0.01 && shock2 < 0.995) {
    ctx.strokeStyle = hexToRgba(palette.text, (1 - shock2) * 0.38);
    ctx.lineWidth = Math.max(1, 3 * (1 - shock2));
    ctx.beginPath();
    ctx.arc(0, 0, maxRing * (0.18 + shock2 * 0.8), 0, Math.PI * 2);
    ctx.stroke();
  }

  // Slow counter-rotating kinetic starburst halo (24 precision rays)
  const rayIn = easeOutExpo(stageP(localTime, duration, 0.03, 0.8));
  const raySettle = 1 - exit * 0.45;
  const rays = 24;
  for (let i = 0; i < rays; i++) {
    const isMajor = i % 3 === 0;
    const isMid = i % 2 === 0;
    const angle = (i / rays) * Math.PI * 2 + localTime * (isMajor ? 0.09 : -0.05);
    const baseInner = (isPortrait ? 215 : 250) + Math.sin(localTime * 2.2 + i) * 6;
    const len = (isMajor ? 145 : isMid ? 84 : 46) * rayIn * raySettle;
    const inner = baseInner * (0.55 + 0.45 * rayIn) * raySettle;
    const outer = inner + len;

    const rg = ctx.createLinearGradient(
      Math.cos(angle) * inner,
      Math.sin(angle) * inner,
      Math.cos(angle) * outer,
      Math.sin(angle) * outer
    );
    const col = isMajor ? palette.accent : palette.text;
    const peak = (isMajor ? 0.55 : isMid ? 0.24 : 0.14) * alive;
    rg.addColorStop(0, hexToRgba(col, 0));
    rg.addColorStop(0.25, hexToRgba(col, peak));
    rg.addColorStop(1, hexToRgba(col, 0));

    ctx.strokeStyle = rg;
    ctx.lineWidth = isMajor ? 4.5 : isMid ? 2.5 : 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
    ctx.stroke();
  }

  // Orbiting geometric spark diamonds
  const orbitR = (isPortrait ? 290 : 350) * rayIn * raySettle;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - localTime * 0.28 + 0.3;
    const sx = Math.cos(a) * orbitR;
    const sy = Math.sin(a) * orbitR;
    ctx.fillStyle = hexToRgba(i % 2 === 0 ? palette.accent : palette.text, 0.55 * alive);
    drawDiamond(ctx, sx, sy, i % 2 === 0 ? 7 : 5);
    ctx.fill();
  }

  // Dashed outer calibration arc
  ctx.strokeStyle = hexToRgba(palette.accent, 0.22 * rayIn * alive);
  ctx.lineWidth = 2;
  ctx.setLineDash([16, 22]);
  ctx.beginPath();
  ctx.arc(0, 0, (isPortrait ? 335 : 395) * raySettle, localTime * 0.14, localTime * 0.14 + Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Headline layout fit
  const maxW = isPortrait ? width - 120 : width * 0.72;
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 96 : 122,
    isPortrait ? 52 : 62,
    800,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const hasSub = Boolean(scene.subtitle.trim());
  const titleTopY = cy - blockH / 2 + (scene.kicker.trim() ? 18 : 0) - (hasSub ? 18 : 0);

  // Kicker pill flanked by kinetic ticks
  if (scene.kicker.trim()) {
    const kp = easeOutBackSoft(stageP(localTime, duration, 0.1, 0.5));
    const ky = titleTopY - (isPortrait ? 58 : 54);
    const label = scene.kicker.toLocaleUpperCase('tr-TR');
    ctx.save();
    ctx.translate(cx, ky);
    ctx.scale(0.7 + 0.3 * kp, 0.7 + 0.3 * kp);
    ctx.globalAlpha = clamp(kp * 1.2) * (1 - exit * 0.85);
    ctx.font = `700 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    const kw = Math.min(maxW, Math.max(150, ctx.measureText(label).width + 44));
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, -kw / 2, -20, kw, 40, 20);
    ctx.fill();
    ctx.fillStyle = getContrastText(palette.accent);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 1, kw - 24);

    // Side wing bars
    const wing = 44 * easeOutExpo(stageP(localTime, duration, 0.22, 0.45));
    ctx.strokeStyle = hexToRgba(palette.accent, 0.7);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-kw / 2 - 14 - wing, 0);
    ctx.lineTo(-kw / 2 - 14, 0);
    ctx.moveTo(kw / 2 + 14, 0);
    ctx.lineTo(kw / 2 + 14 + wing, 0);
    ctx.stroke();
    ctx.restore();
  }

  // Hero lines with converging outline echo shadow
  const punchP = easeOutExpo(stageP(localTime, duration, 0.08, 0.55));
  const echoOffset = (1 - punchP) * 26 + Math.sin(localTime * 2.1) * 1.8 + exit * 18;
  ctx.save();
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  layout.lines.forEach((line, i) => {
    const lp = stageP(localTime, duration, 0.1 + i * 0.075, 0.55);
    const lineY = titleTopY + i * layout.lineHeight;
    const inE = easeOutBackSoft(lp);

    // Subtle geometric outline echo behind title
    ctx.save();
    ctx.globalAlpha = 0.28 * clamp(lp * 1.4) * (1 - exit * 0.85);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 2.5;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.strokeText(line, cx + echoOffset, lineY + echoOffset * 0.45 + (1 - inE) * 32);
    ctx.restore();

    // Solid hero line with depth shadow
    ctx.save();
    ctx.shadowColor = isLight ? 'rgba(15,23,42,0.14)' : 'rgba(0,0,0,0.48)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = palette.text;
    drawMaskedTextLine(ctx, line, cx, lineY, layout.lineHeight, lp, exit, 'center');
    ctx.restore();
  });
  ctx.restore();

  // Accent bar below title
  const barW = (isPortrait ? 140 : 180) * easeOutExpo(stageP(localTime, duration, 0.3, 0.5)) * (1 - exit * 0.7);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, cx - barW / 2, titleTopY + blockH + 18, barW, 5, 3);
  ctx.fill();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    titleTopY + blockH + 42,
    maxW * 0.88,
    isPortrait ? 33 : 29,
    palette.muted,
    stageP(localTime, duration, 0.36, 0.52),
    exit,
    'center'
  );
}

/* ============================================================================
 *  2. DAKTİLO + İMLEÇ — Studio Code-Glass Editor Window
 * ========================================================================== */
function titleTypewriter(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.3);

  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 60 : 150;
  const panelW = width - padX * 2;
  const panelH = isPortrait ? 820 : 580;
  const panelX = padX;
  const baseY = (height - safeBottom - panelH) / 2;

  const boxP = easeOutExpo(stageP(localTime, duration, 0, 0.6));
  const exit = phase.exitEased;
  const floatY = Math.sin(localTime * 1.4) * 5;
  const cardScale = (0.94 + 0.06 * boxP) * (1 - exit * 0.05);
  const cx = panelX + panelW / 2;
  const cy = baseY + panelH / 2 + floatY + (1 - boxP) * 34;

  drawDepthPool(ctx, cx, cy, Math.max(panelW, panelH) * 0.6, palette.accent, isLight ? 0.1 : 0.15 * boxP);
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 14, localTime, boxP * (1 - exit * 0.6), 'drift');

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(cardScale, cardScale);
  ctx.translate(-panelW / 2, -panelH / 2);
  ctx.globalAlpha = clamp(boxP * 1.3) * (1 - exit * 0.8);

  // Soft elevation shadow + layered glass card
  ctx.save();
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.16)' : 'rgba(0,0,0,0.58)';
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 22;
  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, 0, 0, panelW, panelH, 26);
  ctx.fill();
  ctx.restore();

  // Subtle internal top rim gradient
  const topGrad = ctx.createLinearGradient(0, 0, 0, 140);
  topGrad.addColorStop(0, hexToRgba(palette.text, isLight ? 0.04 : 0.06));
  topGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = topGrad;
  drawRoundedRect(ctx, 0, 0, panelW, 140, 26);
  ctx.fill();

  ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.12 : 0.13);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 0, 0, panelW, panelH, 26);
  ctx.stroke();

  // Subtle orbiting border glint
  drawBorderGlint(ctx, 0, 0, panelW, panelH, 26, palette.accent, localTime, 0.18, 0.65 * boxP);

  // Window header bar
  const headerH = isPortrait ? 86 : 78;
  ctx.fillStyle = hexToRgba(palette.background, isLight ? 0.55 : 0.42);
  drawRoundedRect(ctx, 2, 2, panelW - 4, headerH, 24);
  ctx.fill();
  ctx.fillRect(2, headerH - 22, panelW - 4, 22);

  ctx.strokeStyle = hexToRgba(palette.text, 0.09);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, headerH);
  ctx.lineTo(panelW, headerH);
  ctx.stroke();

  // Window dots
  const dotColors = ['#FF5F56', '#FFBD2E', '#27C93F'];
  for (let i = 0; i < 3; i++) {
    const dp = easeOutBackSoft(stageP(localTime, duration, 0.12 + i * 0.06, 0.35));
    ctx.fillStyle = dotColors[i];
    ctx.beginPath();
    ctx.arc(42 + i * 26, headerH / 2, 7.5 * dp, 0, Math.PI * 2);
    ctx.fill();
  }

  // Active tab pill on header
  const tabLabel = (scene.kicker.trim() || 'WERO_BASLIK').toLocaleUpperCase('tr-TR');
  ctx.font = `600 ${isPortrait ? 20 : 18}px ${FONT_MONO}`;
  const tabW = Math.min(panelW * 0.55, Math.max(150, ctx.measureText(tabLabel).width + 44));
  const tabX = panelW - tabW - 26;
  ctx.fillStyle = hexToRgba(palette.accent, 0.16);
  drawRoundedRect(ctx, tabX, headerH / 2 - 19, tabW, 38, 10);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, tabX, headerH / 2 - 19, tabW, 38, 10);
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tabLabel, tabX + tabW / 2, headerH / 2 + 1, tabW - 20);

  // Gutter + Typewriter area
  const gutterW = isPortrait ? 66 : 82;
  const contentX = gutterW + (isPortrait ? 26 : 38);
  const contentMaxW = panelW - contentX - (isPortrait ? 44 : 68);
  const contentTopY = headerH + (isPortrait ? 84 : 68);

  const fullText = scene.title || '';
  const typeDur = Math.max(0.75, Math.min(Math.max(1.2, duration * 0.42), fullText.length * 0.055));
  const typeP = progress(localTime, 0.24, typeDur);
  const charCount = Math.floor(typeP * fullText.length);
  const shown = fullText.slice(0, charCount);

  const layout = fitTextLayout(
    ctx,
    fullText,
    contentMaxW,
    isPortrait ? 64 : 78,
    isPortrait ? 38 : 44,
    700,
    FONT_MONO,
    3
  );
  const lh = layout.fontSize * 1.24;
  ctx.font = `700 ${layout.fontSize}px ${FONT_MONO}`;
  const shownLines = wrapTextLines(ctx, shown, contentMaxW, 3);
  const activeLineIdx = Math.max(0, shownLines.length - 1);

  // Subtle vertical gutter separator
  ctx.strokeStyle = hexToRgba(palette.text, 0.07);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gutterW, headerH + 22);
  ctx.lineTo(gutterW, panelH - 80);
  ctx.stroke();

  // Active typing line soft highlight band
  ctx.fillStyle = hexToRgba(palette.accent, isLight ? 0.08 : 0.09);
  drawRoundedRect(ctx, gutterW + 10, contentTopY + activeLineIdx * lh - 8, panelW - gutterW - 36, lh, 10);
  ctx.fill();

  // Line numbers
  const lineTotal = Math.max(1, layout.lines.length);
  ctx.font = `500 ${isPortrait ? 20 : 19}px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < lineTotal; i++) {
    ctx.fillStyle = i === activeLineIdx ? palette.accent : hexToRgba(palette.muted, 0.48);
    ctx.fillText(`0${i + 1}`, gutterW - 16, contentTopY + i * lh + layout.fontSize * 0.5);
  }

  // Render typed lines
  ctx.font = `700 ${layout.fontSize}px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = palette.text;
  shownLines.forEach((line, idx) => {
    ctx.fillText(line, contentX, contentTopY + idx * lh);
  });

  // Crisp glowing block cursor
  const blinkOn = Math.floor(localTime * 2.7) % 2 === 0 || charCount < fullText.length;
  if (blinkOn && exit < 0.7) {
    const lastLine = shownLines[activeLineIdx] || '';
    const cursorX = contentX + ctx.measureText(lastLine).width + 6;
    const cursorY = contentTopY + activeLineIdx * lh + 2;
    ctx.save();
    ctx.shadowColor = palette.accent;
    ctx.shadowBlur = 16;
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, cursorX, cursorY, 11, layout.fontSize * 0.96, 3);
    ctx.fill();
    ctx.restore();
  }

  // Comment-styled subtitle below typed block
  if (scene.subtitle.trim()) {
    const subP = stageP(localTime, duration, 0.35 + typeDur * 0.55, 0.5);
    const subY = contentTopY + lineTotal * lh + (isPortrait ? 44 : 34);
    const inE = easeOutCubic(subP);
    if (inE > 0.01) {
      ctx.save();
      ctx.globalAlpha *= inE;
      ctx.fillStyle = hexToRgba(palette.accent, 0.65);
      drawRoundedRect(ctx, contentX, subY + 4, 5, isPortrait ? 52 : 46, 3);
      ctx.fill();
      ctx.font = `500 ${isPortrait ? 29 : 26}px ${FONT_BODY}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const sLines = wrapTextLines(ctx, scene.subtitle, contentMaxW - 28, 2);
      sLines.forEach((sl, i) => ctx.fillText(sl, contentX + 22, subY + (1 - inE) * 14 + i * (isPortrait ? 40 : 36)));
      ctx.restore();
    }
  }

  // Clean minimal footer bar inside window
  const footH = 54;
  ctx.fillStyle = hexToRgba(palette.background, isLight ? 0.55 : 0.42);
  drawRoundedRect(ctx, 2, panelH - footH - 2, panelW - 4, footH, 24);
  ctx.fill();
  ctx.fillRect(2, panelH - footH - 2, panelW - 4, 22);
  ctx.strokeStyle = hexToRgba(palette.text, 0.08);
  ctx.beginPath();
  ctx.moveTo(0, panelH - footH);
  ctx.lineTo(panelW, panelH - footH);
  ctx.stroke();

  const livePulse = 0.55 + 0.45 * Math.sin(localTime * 3.8);
  ctx.fillStyle = hexToRgba(palette.accent, livePulse);
  ctx.beginPath();
  ctx.arc(36, panelH - footH / 2, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `600 16px ${FONT_MONO}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(charCount < fullText.length ? 'YAZILIYOR...' : 'HAZIR', 54, panelH - footH / 2 + 1);
  ctx.textAlign = 'right';
  ctx.fillText(`${charCount}/${fullText.length}`, panelW - 34, panelH - footH / 2 + 1);

  ctx.restore();
}

/* ============================================================================
 *  3. ÇAPRAZ ŞERİT BANT — Multi-Layered Editorial Diagonal Ribbons
 * ========================================================================== */
function titleDiagonalRibbon(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const exit = phase.exitEased;

  const angle = isPortrait ? -0.17 : -0.12;
  const diagW = Math.hypot(width, height) * 1.4;
  const bandH = isPortrait ? 290 : 260;

  // Ambient slanted guide rails behind
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  const railDrift = (localTime * 38) % 90;
  ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.055 : 0.05);
  ctx.lineWidth = 1.5;
  for (let ry = -460 + railDrift; ry <= 460; ry += 90) {
    ctx.beginPath();
    ctx.moveTo(-diagW / 2, ry);
    ctx.lineTo(diagW / 2, ry);
    ctx.stroke();
  }

  // Layer 1: Offset back shadow strip sliding from left
  const pBack = easeOutExpo(stageP(localTime, duration, 0, 0.62));
  const shearBack = -(1 - pBack) * width * 1.15 - exit * width * 0.55;
  ctx.save();
  ctx.translate(shearBack, isPortrait ? 58 : 48);
  ctx.fillStyle = palette.card;
  ctx.fillRect(-diagW / 2, -bandH / 2, diagW, bandH);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
  ctx.lineWidth = 2.5;
  ctx.strokeRect(-diagW / 2, -bandH / 2, diagW, bandH);

  // Micro ticker pattern along lower shadow edge
  const edgeTag = `◆  ${(scene.kicker.trim() || 'WERO STUDIO').toLocaleUpperCase('tr-TR')}  `;
  ctx.font = `700 17px ${FONT_MONO}`;
  ctx.fillStyle = hexToRgba(palette.muted, 0.58);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  const shiftTick = (localTime * 75) % 280;
  ctx.fillText(edgeTag.repeat(12), -diagW / 2 - shiftTick, bandH / 2 - 12);
  ctx.restore();

  // Layer 2: Thin opposing accent trim bar above
  const pTrim = easeOutExpo(stageP(localTime, duration, 0.06, 0.58));
  ctx.save();
  ctx.translate((1 - pTrim) * width * 0.9 + exit * width * 0.45, -bandH / 2 - 22);
  ctx.fillStyle = hexToRgba(palette.text, isLight ? 0.85 : 0.9);
  ctx.fillRect(-diagW / 2, -6, diagW, 12);
  ctx.restore();

  // Layer 3: Main hero accent ribbon
  const pMain = easeOutExpo(stageP(localTime, duration, 0.04, 0.66));
  const shearMain = (1 - pMain) * width * 1.1 + exit * width * 0.6;
  ctx.save();
  ctx.translate(shearMain, 0);
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.2)' : 'rgba(0,0,0,0.48)';
  ctx.shadowBlur = 42;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(-diagW / 2, -bandH / 2, diagW, bandH);
  ctx.restore();

  // Top & bottom crisp ink lines inside main ribbon
  const ink = getContrastText(palette.accent);
  ctx.save();
  ctx.translate(shearMain, 0);
  ctx.fillStyle = hexToRgba(ink, 0.2);
  ctx.fillRect(-diagW / 2, -bandH / 2 + 12, diagW, 3);
  ctx.fillRect(-diagW / 2, bandH / 2 - 15, diagW, 3);

  // Kicker + auto-fitted headline inside ribbon
  const maxW = isPortrait ? width * 0.86 : width * 0.74;
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 78 : 98,
    isPortrait ? 44 : 52,
    800,
    FONT_DISPLAY,
    2
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const hasKicker = Boolean(scene.kicker.trim());
  const topY = -blockH / 2 + (hasKicker ? 20 : 0);

  if (hasKicker) {
    const kp = easeOutCubic(stageP(localTime, duration, 0.2, 0.45));
    ctx.save();
    ctx.globalAlpha = kp * (1 - exit * 0.8);
    ctx.font = `700 ${isPortrait ? 21 : 19}px ${FONT_MONO}`;
    ctx.fillStyle = hexToRgba(ink, 0.88);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`— ${scene.kicker.toLocaleUpperCase('tr-TR')} —`, 0, topY - 18, maxW);
    ctx.restore();
  }

  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = ink;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      0,
      topY + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.18 + i * 0.08, 0.52),
      exit,
      'center'
    );
  });
  ctx.restore();
  ctx.restore();

  // Floating diamond anchor + clean subtitle below
  if (scene.subtitle.trim()) {
    const subY = cy + (isPortrait ? 255 : 225);
    const subIn = stageP(localTime, duration, 0.36, 0.5);
    const dAlpha = easeOutBackSoft(subIn) * (1 - exit * 0.8);
    ctx.save();
    ctx.globalAlpha = dAlpha;
    ctx.fillStyle = palette.accent;
    drawDiamond(ctx, cx, subY - 22, 8 + Math.sin(localTime * 3.2) * 1.5);
    ctx.fill();
    ctx.restore();

    drawSubtitleBlock(
      ctx,
      scene.subtitle,
      cx,
      subY,
      isPortrait ? width - 120 : width * 0.68,
      isPortrait ? 33 : 29,
      palette.text,
      subIn,
      exit,
      'center',
      2,
      500
    );
  }
}

/* ============================================================================
 *  4. BÖLÜNMÜŞ PERDE — Architectural Double-Fold Curtain Stage Reveal
 * ========================================================================== */
function titleSplitCurtain(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignette(ctx, width, height, isLight, 0.32);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;
  const exit = phase.exitEased;

  drawDepthPool(ctx, cx, cy, isPortrait ? 480 : 620, palette.accent, isLight ? 0.14 : 0.2);
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 16, localTime, 1 - exit * 0.5, 'float');

  // Gallery stage typography underneath
  const maxW = isPortrait ? width - 128 : width * 0.7;
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 90 : 114,
    isPortrait ? 48 : 56,
    800,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const titleTop = cy - blockH / 2 + (scene.kicker.trim() ? 14 : 0) - (scene.subtitle.trim() ? 16 : 0);

  // Fine symmetrical framing brackets around stage center
  const brIn = easeOutExpo(stageP(localTime, duration, 0.22, 0.65));
  const bw = Math.min(width - 140, (isPortrait ? 780 : 1220) * (0.75 + 0.25 * brIn));
  const bh = blockH + (isPortrait ? 270 : 250);
  ctx.save();
  ctx.globalAlpha = 0.5 * brIn * (1 - exit * 0.8);
  drawPrecisionTicks(ctx, cx - bw / 2, cy - bh / 2, bw, bh, 30, palette.accent, 3);
  ctx.restore();

  if (scene.kicker.trim()) {
    const kp = easeOutCubic(stageP(localTime, duration, 0.26, 0.48));
    ctx.save();
    ctx.globalAlpha = kp * (1 - exit * 0.8);
    ctx.font = `700 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(scene.kicker.toLocaleUpperCase('tr-TR'), cx, titleTop - 28, maxW);
    ctx.restore();
  }

  ctx.save();
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.1)' : 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 8;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      cx,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.22 + i * 0.08, 0.55),
      exit,
      'center'
    );
  });
  ctx.restore();

  // Expanding center divider rule
  const divW = (isPortrait ? 180 : 220) * easeOutExpo(stageP(localTime, duration, 0.34, 0.52)) * (1 - exit * 0.8);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, cx - divW / 2, titleTop + blockH + 18, divW, 4, 2);
  ctx.fill();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    titleTop + blockH + 40,
    maxW * 0.86,
    isPortrait ? 33 : 29,
    palette.muted,
    stageP(localTime, duration, 0.4, 0.52),
    exit,
    'center'
  );

  // Twin layered curtain doors parting cleanly and easing gently back on exit
  const curtainOpen = easeInOutQuart(stageP(localTime, duration, 0.08, 0.86));
  const curtainClose = exit * 0.26;
  const openAmt = clamp(curtainOpen - curtainClose);
  const half = width / 2;
  const slideDist = half * (openAmt * 0.94);

  if (openAmt < 0.995) {
    const drawDoor = (x: number, isLeft: boolean) => {
      ctx.save();
      ctx.fillStyle = palette.card;
      ctx.fillRect(x, 0, half, height);

      // Subtle architectural vertical fold stripes
      ctx.fillStyle = hexToRgba(palette.text, isLight ? 0.035 : 0.03);
      for (let fx = 0; fx < half; fx += 96) {
        ctx.fillRect(x + fx, 0, 32, height);
      }

      // Inner bevel depth shadow
      const seamX = isLeft ? x + half : x;
      const g = ctx.createLinearGradient(seamX, 0, seamX + (isLeft ? -56 : 56), 0);
      g.addColorStop(0, hexToRgba(palette.accent, 0.24));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(isLeft ? seamX - 56 : seamX, 0, 56, height);

      // Crisp inner accent seam rail
      ctx.fillStyle = palette.accent;
      ctx.fillRect(isLeft ? seamX - 7 : seamX, 0, 7, height);
      ctx.restore();
    };

    drawDoor(-slideDist, true);
    drawDoor(half + slideDist, false);
  }

  // Opening lock diamond splitting smoothly from center
  if (openAmt < 0.35) {
    const lockFade = 1 - openAmt / 0.35;
    ctx.save();
    ctx.globalAlpha = lockFade;
    ctx.fillStyle = palette.accent;
    drawDiamond(ctx, cx, cy, 28 + openAmt * 90);
    ctx.fill();
    ctx.fillStyle = getContrastText(palette.accent);
    drawDiamond(ctx, cx, cy, 11);
    ctx.fill();
    ctx.restore();
  }
}

/* ============================================================================
 *  5. DEV ARKA TİPOGRAFİ — Parallax Swiss Editorial Poster
 * ========================================================================== */
function titleGiantBgType(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.26);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cy = (height - safeBottom) * 0.49;
  const exit = phase.exitEased;

  // 3-layer opposing parallax outline marquee behind
  const bgWord = (scene.kicker.trim() || scene.title.split(' ')[0] || 'STUDIO').toLocaleUpperCase('tr-TR');
  const bgSize = isPortrait ? 240 : 290;
  ctx.save();
  ctx.font = `800 ${bgSize}px ${FONT_DISPLAY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const unitW = Math.max(460, ctx.measureText(`${bgWord}   `).width);
  const rep = `${bgWord}   ${bgWord}   ${bgWord}   ${bgWord}`;

  const rows = [
    { y: cy - (isPortrait ? 310 : 230), speed: 68, dir: -1, alpha: isLight ? 0.09 : 0.085, color: palette.text },
    { y: cy, speed: 46, dir: 1, alpha: isLight ? 0.13 : 0.12, color: palette.accent },
    { y: cy + (isPortrait ? 310 : 230), speed: 82, dir: -1, alpha: isLight ? 0.09 : 0.08, color: palette.text },
  ];
  rows.forEach((row) => {
    const off = ((localTime * row.speed) % unitW) * row.dir;
    ctx.strokeStyle = hexToRgba(row.color, row.alpha * (1 - exit * 0.55));
    ctx.lineWidth = 2.5;
    ctx.strokeText(rep, -unitW + off, row.y);
  });
  ctx.restore();

  // Foreground editorial left-aligned layout with crisp backdrop shield for legibility
  const padX = isPortrait ? 68 : 124;
  const maxW = isPortrait ? width - padX * 2 : width * 0.72;
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 88 : 114,
    isPortrait ? 48 : 58,
    800,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const startY = cy - blockH / 2 - (scene.subtitle.trim() ? 18 : 0);

  // Soft legibility plate behind left-aligned hero column
  const plateIn = easeOutExpo(stageP(localTime, duration, 0, 0.55));
  drawDepthPool(ctx, padX + maxW * 0.3, cy, isPortrait ? 430 : 540, palette.background, 0.72 * plateIn);

  // Vertical architectural accent bar
  const barIn = easeOutExpo(stageP(localTime, duration, 0.04, 0.55));
  const barH = (blockH + (scene.subtitle.trim() ? 128 : 44)) * barIn * (1 - exit * 0.85);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, padX - 28, startY - 12, 8, barH, 4);
  ctx.fill();

  // Kicker index line
  const kp = easeOutCubic(stageP(localTime, duration, 0.1, 0.45));
  ctx.save();
  ctx.globalAlpha = kp * (1 - exit * 0.85);
  ctx.font = `700 ${isPortrait ? 21 : 19}px ${FONT_MONO}`;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  const kLabel = (scene.kicker.trim() || 'ÖNE ÇIKAN').toLocaleUpperCase('tr-TR');
  ctx.fillText(`01  /  ${kLabel}`, padX + (1 - kp) * -20, startY - 22, maxW);
  ctx.restore();

  // Staggered masked hero lines
  ctx.save();
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  layout.lines.forEach((line, i) => {
    const lp = stageP(localTime, duration, 0.12 + i * 0.09, 0.55);
    const inE = easeOutQuint(lp);
    ctx.save();
    ctx.beginPath();
    ctx.rect(padX - 10, startY + i * layout.lineHeight - 10, maxW + 60, layout.lineHeight * 1.24);
    ctx.clip();
    ctx.globalAlpha = clamp(inE * 1.3) * (1 - exit * 0.85);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(line, padX + (1 - inE) * -65 - exit * 45, startY + i * layout.lineHeight);
    ctx.restore();
  });
  ctx.restore();

  // Drawing hairline rule below title
  const ruleW = Math.min(maxW, 420) * easeOutExpo(stageP(localTime, duration, 0.28, 0.5)) * (1 - exit * 0.8);
  ctx.fillStyle = hexToRgba(palette.text, 0.28);
  ctx.fillRect(padX, startY + blockH + 22, ruleW, 2);

  // Clean subtitle with small accent arrow dot
  if (scene.subtitle.trim()) {
    const sp = stageP(localTime, duration, 0.36, 0.52);
    const inE = easeOutCubic(sp);
    ctx.save();
    ctx.globalAlpha = inE * (1 - exit * 0.85);
    ctx.fillStyle = palette.accent;
    drawDiamond(ctx, padX + 8, startY + blockH + 62 + Math.sin(localTime * 2.5) * 2, 6);
    ctx.fill();
    ctx.restore();

    drawSubtitleBlock(
      ctx,
      scene.subtitle,
      padX + 28,
      startY + blockH + 44,
      maxW - 36,
      isPortrait ? 33 : 29,
      palette.muted,
      sp,
      exit,
      'left'
    );
  }
}

/* ============================================================================
 *  6. ROZETLİ SİNEMATİK — Prestige Film Letterbox Title Card
 * ========================================================================== */
function titleCinematicBadge(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.42);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.5;
  const exit = phase.exitEased;

  // Ambient central film spotlight bloom
  const bloom = easeOutCubic(stageP(localTime, duration, 0.05, 0.9));
  const breathe = 1 + Math.sin(localTime * 1.1) * 0.05;
  drawDepthPool(
    ctx,
    cx,
    cy,
    (isPortrait ? 460 : 580) * breathe,
    palette.accent,
    (isLight ? 0.1 : 0.18) * bloom * (1 - exit * 0.5)
  );
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 20, localTime, bloom * (1 - exit * 0.5), 'float');

  // Cinema letterbox matte bars (top & bottom only — no progress bar!)
  const barP = easeOutExpo(stageP(localTime, duration, 0, 0.72));
  const barH = (isPortrait ? 124 : 92) * (barP + exit * 0.14);
  ctx.fillStyle = '#050609';
  ctx.fillRect(0, 0, width, barH);
  ctx.fillRect(0, height - barH, width, barH);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.35 * barP);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, barH);
  ctx.lineTo(width, barH);
  ctx.moveTo(0, height - barH);
  ctx.lineTo(width, height - barH);
  ctx.stroke();

  // Headline layout
  const maxW = isPortrait ? width - 124 : width * 0.76;
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 82 : 104,
    isPortrait ? 44 : 54,
    700,
    FONT_DISPLAY,
    2
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const hasSub = Boolean(scene.subtitle.trim());
  const topLineY = cy - blockH / 2 - (isPortrait ? 94 : 84);
  const botLineY = cy + blockH / 2 + (hasSub ? (isPortrait ? 122 : 104) : (isPortrait ? 68 : 62));

  // Symmetrical expanding ornamental wing rules
  const wingP = easeOutExpo(stageP(localTime, duration, 0.16, 0.68)) * (1 - exit * 0.75);
  const halfSpan = (isPortrait ? 360 : 490) * wingP;
  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.6);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - halfSpan, topLineY);
  ctx.lineTo(cx + halfSpan, topLineY);
  ctx.moveTo(cx - halfSpan * 0.75, botLineY);
  ctx.lineTo(cx + halfSpan * 0.75, botLineY);
  ctx.stroke();

  if (wingP > 0.2) {
    ctx.fillStyle = palette.accent;
    drawDiamond(ctx, cx - halfSpan, topLineY, 5);
    ctx.fill();
    drawDiamond(ctx, cx + halfSpan, topLineY, 5);
    ctx.fill();
    drawDiamond(ctx, cx, botLineY, 5.5 + Math.sin(localTime * 2.6) * 1.2);
    ctx.fill();
  }
  ctx.restore();

  // Sculpted emblem pill sitting centered on top wing rule
  const badgeP = easeOutBackSoft(stageP(localTime, duration, 0.12, 0.56));
  const badgeText = (scene.kicker.trim() || 'ÖZEL SUNUM').toLocaleUpperCase('tr-TR');
  ctx.save();
  ctx.translate(cx, topLineY);
  ctx.scale(badgeP * (1 - exit * 0.2), badgeP * (1 - exit * 0.2));
  ctx.globalAlpha = clamp(badgeP * 1.2) * (1 - exit * 0.8);
  ctx.font = `700 ${isPortrait ? 19 : 18}px ${FONT_MONO}`;
  const bw = Math.min(maxW, Math.max(190, ctx.measureText(badgeText).width + 74));
  ctx.fillStyle = palette.background;
  drawRoundedRect(ctx, -bw / 2 - 4, -26, bw + 8, 52, 26);
  ctx.fill();
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, -bw / 2, -22, bw, 44, 22);
  ctx.fill();

  const badgeInk = getContrastText(palette.accent);
  ctx.fillStyle = badgeInk;
  drawStarPolygon(ctx, -bw / 2 + 22, 0, 7, 3, 4, localTime * 0.5);
  ctx.fill();
  drawStarPolygon(ctx, bw / 2 - 22, 0, 7, 3, 4, -localTime * 0.5);
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, 0, 1, bw - 68);
  ctx.restore();

  // Hero cinematic masked title
  const titleTop = cy - blockH / 2 - (hasSub ? 14 : 0);
  ctx.save();
  ctx.font = `700 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.1)' : 'rgba(0,0,0,0.48)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 8;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      cx,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.24 + i * 0.1, 0.62),
      exit,
      'center'
    );
  });
  ctx.restore();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    titleTop + blockH + 22,
    maxW * 0.84,
    isPortrait ? 31 : 28,
    palette.muted,
    stageP(localTime, duration, 0.42, 0.58),
    exit,
    'center'
  );
}

/* ============================================================================
 *  7. ÇERÇEVE ÇİZİMİ — Opposite-Corner Drafting Blueprint Frame
 * ========================================================================== */
function titleFrameDraw(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignette(ctx, width, height, isLight, 0.26);

  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 76 : 176;
  const fw = width - padX * 2;
  const fh = isPortrait ? 700 : 530;
  const fx = padX;
  const fy = (height - safeBottom - fh) / 2;
  const cx = width / 2;
  const cy = fy + fh / 2;
  const exit = phase.exitEased;

  // Dual-point perimeter stroke draw
  const drawP = easeInOutQuart(stageP(localTime, duration, 0, 0.86));
  const strokeAmt = clamp(drawP - exit * 0.65);
  const perim = (fw + fh) * 2;

  ctx.save();
  // Translucent architectural mat fill settling inside frame
  const fillP = easeOutCubic(stageP(localTime, duration, 0.25, 0.55));
  ctx.fillStyle = hexToRgba(palette.card, (isLight ? 0.82 : 0.72) * fillP * (1 - exit * 0.8));
  drawRoundedRect(ctx, fx, fy, fw, fh, 10);
  ctx.fill();

  // Outer perimeter traced clockwise from TL
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 4.5;
  ctx.setLineDash([perim * 0.52 * strokeAmt, perim]);
  ctx.strokeRect(fx, fy, fw, fh);

  // Opposite perimeter traced from BR
  ctx.lineDashOffset = perim * 0.5;
  ctx.strokeRect(fx, fy, fw, fh);
  ctx.setLineDash([]);

  // Fine inner double-mat hairline
  const inset = 22;
  ctx.strokeStyle = hexToRgba(palette.text, 0.16 * strokeAmt);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(fx + inset, fy + inset, fw - inset * 2, fh - inset * 2);

  // Subtle traveling border glint
  if (strokeAmt > 0.85) {
    drawBorderGlint(ctx, fx, fy, fw, fh, 10, palette.text, localTime, 0.16, 0.45 * (1 - exit));
  }

  // Animated breathing L-ticks outside 4 corners
  const tickGap = 14 + Math.sin(localTime * 2.2) * 3;
  drawPrecisionTicks(
    ctx,
    fx - tickGap,
    fy - tickGap,
    fw + tickGap * 2,
    fh + tickGap * 2,
    26,
    hexToRgba(palette.accent, 0.75 * fillP * (1 - exit * 0.8)),
    2.5
  );
  ctx.restore();

  // Subtle floating dust
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 12, localTime, fillP * (1 - exit * 0.6), 'float');

  const maxW = fw - (isPortrait ? 92 : 160);
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 78 : 98,
    isPortrait ? 44 : 52,
    800,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const titleTop = cy - blockH / 2 + (scene.kicker.trim() ? 16 : 0) - (scene.subtitle.trim() ? 16 : 0);

  if (scene.kicker.trim()) {
    const kp = easeOutCubic(stageP(localTime, duration, 0.28, 0.45));
    const ky = titleTop - 48;
    const label = scene.kicker.toLocaleUpperCase('tr-TR');
    ctx.save();
    ctx.globalAlpha = kp * (1 - exit * 0.85);
    ctx.font = `700 ${isPortrait ? 20 : 19}px ${FONT_MONO}`;
    const lw = Math.min(maxW - 40, ctx.measureText(label).width);
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, ky, maxW - 40);
    ctx.beginPath();
    ctx.arc(cx - lw / 2 - 18, ky, 4, 0, Math.PI * 2);
    ctx.arc(cx + lw / 2 + 18, ky, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      cx,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.3 + i * 0.08, 0.54),
      exit,
      'center'
    );
  });
  ctx.restore();

  // Horizontal accent rule
  const ruleW = 92 * easeOutExpo(stageP(localTime, duration, 0.4, 0.45)) * (1 - exit * 0.8);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, cx - ruleW / 2, titleTop + blockH + 18, ruleW, 4, 2);
  ctx.fill();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    titleTop + blockH + 38,
    maxW * 0.9,
    isPortrait ? 30 : 27,
    palette.muted,
    stageP(localTime, duration, 0.44, 0.52),
    exit,
    'center'
  );
}

/* ============================================================================
 *  8. KAYAN SATIR YIĞINI — Keynote Stacked Alternating Blocks
 * ========================================================================== */
function titleSlidingStack(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 64 : 132;
  const maxW = width - padX * 2;
  const exit = phase.exitEased;

  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW - 88,
    isPortrait ? 78 : 96,
    isPortrait ? 44 : 52,
    800,
    FONT_DISPLAY,
    3
  );
  const rowH = layout.fontSize * 1.32;
  const gap = isPortrait ? 18 : 16;
  const totalBlockH = layout.lines.length * rowH + (layout.lines.length - 1) * gap;
  const startY = (height - safeBottom - totalBlockH - (scene.subtitle.trim() ? 80 : 0)) / 2 + (scene.kicker.trim() ? 22 : 0);

  drawDepthPool(ctx, width / 2, startY + totalBlockH / 2, isPortrait ? 460 : 580, palette.accent, isLight ? 0.1 : 0.14);
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 12, localTime, 1 - exit * 0.5, 'drift');

  // Kicker tab perched neatly atop first row
  if (scene.kicker.trim()) {
    const kp = easeOutBackSoft(stageP(localTime, duration, 0.04, 0.48));
    ctx.save();
    ctx.globalAlpha = clamp(kp * 1.2) * (1 - exit * 0.85);
    ctx.font = `700 ${isPortrait ? 19 : 18}px ${FONT_MONO}`;
    const label = scene.kicker.toLocaleUpperCase('tr-TR');
    const kw = Math.min(maxW * 0.8, Math.max(140, ctx.measureText(label).width + 38));
    ctx.fillStyle = hexToRgba(palette.accent, 0.18);
    drawRoundedRect(ctx, padX, startY - 50 + (1 - kp) * 16, kw, 38, 10);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.65);
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, padX, startY - 50 + (1 - kp) * 16, kw, 38, 10);
    ctx.stroke();
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, padX + kw / 2, startY - 30 + (1 - kp) * 16, kw - 18);
    ctx.restore();
  }

  // Stacked beveled blocks with alternating alignment & subtle continuous counter-drift
  layout.lines.forEach((line, i) => {
    const isEven = i % 2 === 0;
    const isAccent = layout.lines.length === 1 ? true : i === 1;
    const dir = isEven ? -1 : 1;
    const lp = easeOutExpo(stageP(localTime, duration, 0.08 + i * 0.11, 0.6));
    const sway = Math.sin(localTime * 1.5 + i * 1.2) * 5 * dir;
    const offX = (1 - lp) * dir * (width * 0.68) + sway + exit * dir * (width * 0.28);

    ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
    const bw = Math.min(maxW, Math.max(220, ctx.measureText(line).width + 82));
    const bx = (isEven ? padX : width - padX - bw) + offX;
    const by = startY + i * (rowH + gap);

    ctx.save();
    ctx.globalAlpha = clamp(lp * 1.4) * (1 - exit * 0.8);

    // Offset solid depth shadow plate
    ctx.fillStyle = isAccent ? mixHex(palette.accent, '#020617', 0.45) : hexToRgba(palette.accent, 0.45);
    drawRoundedRect(ctx, bx + (isEven ? 10 : -10), by + 10, bw, rowH, 16);
    ctx.fill();

    // Main block face
    ctx.fillStyle = isAccent ? palette.accent : palette.card;
    drawRoundedRect(ctx, bx, by, bw, rowH, 16);
    ctx.fill();

    if (!isAccent) {
      ctx.strokeStyle = hexToRgba(palette.text, isLight ? 0.16 : 0.14);
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, bx, by, bw, rowH, 16);
      ctx.stroke();
    } else {
      drawBorderGlint(ctx, bx, by, bw, rowH, 16, getContrastText(palette.accent), localTime, 0.24, 0.65);
    }

    // Inner text mask-sliding slightly after block arrives
    const tp = easeOutQuint(stageP(localTime, duration, 0.18 + i * 0.11, 0.48));
    ctx.save();
    drawRoundedRect(ctx, bx + 4, by + 4, bw - 8, rowH - 8, 12);
    ctx.clip();
    ctx.fillStyle = isAccent ? getContrastText(palette.accent) : palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(line, bx + bw / 2, by + rowH / 2 + (1 - tp) * rowH * 0.55 + 2, bw - 48);
    ctx.restore();
    ctx.restore();
  });

  // Subtitle with crisp vertical lead rule
  if (scene.subtitle.trim()) {
    const sy = startY + totalBlockH + 34;
    const sp = stageP(localTime, duration, 0.38, 0.52);
    const inE = easeOutCubic(sp);
    ctx.save();
    ctx.globalAlpha = inE * (1 - exit * 0.85);
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, padX, sy + 2, 6, isPortrait ? 52 : 46, 3);
    ctx.fill();
    ctx.restore();

    drawSubtitleBlock(
      ctx,
      scene.subtitle,
      padX + 24,
      sy,
      maxW - 36,
      isPortrait ? 32 : 29,
      palette.muted,
      sp,
      exit,
      'left'
    );
  }
}

/* ============================================================================
 *  9. MİNİMAL ODAK DAİRE — Luxury Concentric Orbital Focus Rings
 * ========================================================================== */
function titleMinimalCircle(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.24);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;
  const exit = phase.exitEased;
  const baseR = isPortrait ? 335 : 310;

  // Precision outer corner brackets
  drawPrecisionTicks(
    ctx,
    isPortrait ? 50 : 66,
    isPortrait ? 54 : 52,
    width - (isPortrait ? 100 : 132),
    height - safeBottom - (isPortrait ? 90 : 80),
    30,
    hexToRgba(palette.accent, 0.28 * (1 - exit * 0.8)),
    2
  );

  const ringP = easeOutExpo(stageP(localTime, duration, 0, 0.95));
  const breathe = Math.sin(localTime * 1.4) * 7;
  const scaleOut = 1 - exit * 0.14;
  const rMain = (baseR * ringP + breathe) * scaleOut;

  // Soft translucent focal disc halo
  drawDepthPool(ctx, cx, cy, rMain * 1.45, palette.accent, (isLight ? 0.08 : 0.14) * ringP * (1 - exit * 0.5));

  ctx.save();
  ctx.translate(cx, cy);

  // Inner filled subtle disc
  ctx.fillStyle = hexToRgba(palette.card, (isLight ? 0.5 : 0.42) * ringP * (1 - exit * 0.8));
  ctx.beginPath();
  ctx.arc(0, 0, rMain * 0.88, 0, Math.PI * 2);
  ctx.fill();

  // Hairline crosshairs outside the circle
  const axisIn = easeOutCubic(stageP(localTime, duration, 0.12, 0.7)) * (1 - exit * 0.7);
  ctx.strokeStyle = hexToRgba(palette.text, 0.1 * axisIn);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-rMain - 90 * axisIn, 0);
  ctx.lineTo(-rMain - 14, 0);
  ctx.moveTo(rMain + 14, 0);
  ctx.lineTo(rMain + 90 * axisIn, 0);
  ctx.moveTo(0, -rMain - 76 * axisIn);
  ctx.lineTo(0, -rMain - 14);
  ctx.moveTo(0, rMain + 14);
  ctx.lineTo(0, rMain + 76 * axisIn);
  ctx.stroke();

  // Primary sweeping ring
  ctx.strokeStyle = hexToRgba(palette.accent, 0.52 * (1 - exit * 0.8));
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, rMain, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(ringP * 1.15));
  ctx.stroke();

  // Outer dashed compass ring rotating slowly
  const rOuter = (rMain + 52) * clamp(ringP * 1.05);
  ctx.strokeStyle = hexToRgba(palette.text, 0.18 * ringP * (1 - exit * 0.8));
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 16]);
  ctx.beginPath();
  ctx.arc(0, 0, rOuter, localTime * 0.12, localTime * 0.12 + Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Subtle tilted elliptical orbit ring
  ctx.save();
  ctx.rotate(-0.35 + Math.sin(localTime * 0.4) * 0.06);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.2 * ringP * (1 - exit * 0.8));
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(0, 0, rMain * 1.18, rMain * 0.54, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Dual orbiting accent nodes with smooth fading arc trails
  const orb1 = -Math.PI / 2 + localTime * 0.55;
  const orb2 = Math.PI / 2 + localTime * 0.55;
  [orb1, orb2].forEach((ang, idx) => {
    ctx.strokeStyle = hexToRgba(idx === 0 ? palette.accent : palette.text, 0.55 * ringP * (1 - exit * 0.8));
    ctx.lineWidth = idx === 0 ? 4 : 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, rMain, ang - 0.55, ang);
    ctx.stroke();

    ctx.fillStyle = idx === 0 ? palette.accent : palette.text;
    ctx.beginPath();
    ctx.arc(Math.cos(ang) * rMain, Math.sin(ang) * rMain, idx === 0 ? 8.5 : 6, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();

  // Crisp centered typography strictly inside focus circle
  const maxW = Math.min(isPortrait ? width - 190 : width * 0.48, baseR * 1.62);
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 72 : 84,
    isPortrait ? 40 : 44,
    700,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const titleTop = cy - blockH / 2 + (scene.kicker.trim() ? 10 : 0) - (scene.subtitle.trim() ? 22 : 0);

  if (scene.kicker.trim()) {
    const kp = easeOutCubic(stageP(localTime, duration, 0.2, 0.45));
    ctx.save();
    ctx.globalAlpha = kp * (1 - exit * 0.85);
    ctx.font = `700 ${isPortrait ? 19 : 18}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(scene.kicker.toLocaleUpperCase('tr-TR'), cx, titleTop - 22, maxW);
    ctx.restore();
  }

  ctx.save();
  ctx.font = `700 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      cx,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.22 + i * 0.08, 0.54),
      exit,
      'center'
    );
  });
  ctx.restore();

  if (scene.subtitle.trim()) {
    // Minimal dot separator
    const sp = stageP(localTime, duration, 0.36, 0.52);
    ctx.save();
    ctx.globalAlpha = easeOutCubic(sp) * (1 - exit * 0.85);
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(cx, titleTop + blockH + 16, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawSubtitleBlock(
      ctx,
      scene.subtitle,
      cx,
      titleTop + blockH + 34,
      maxW * 0.96,
      isPortrait ? 28 : 25,
      palette.muted,
      sp,
      exit,
      'center'
    );
  }
}

/* ============================================================================
 *  10. AKSİYON BAŞLIĞI — Esports Skewed Armor Plate & Speed Streaks
 * ========================================================================== */
function titleDynamicAction(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignette(ctx, width, height, isLight, 0.36);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const exit = phase.exitEased;

  // Dynamic background speed streaks flowing continuously
  ctx.save();
  const streakCount = 14;
  for (let i = 0; i < streakCount; i++) {
    const sy = ((i * 151 + 40) % height);
    const speed = 420 + (i % 4) * 210 + exit * 600;
    const len = 140 + (i % 3) * 110;
    const sx = width - (((localTime * speed + i * 310) % (width + len * 2)) - len);
    const sg = ctx.createLinearGradient(sx, sy, sx + len, sy);
    sg.addColorStop(0, 'rgba(0,0,0,0)');
    sg.addColorStop(0.5, hexToRgba(i % 3 === 0 ? palette.accent : palette.text, isLight ? 0.14 : 0.16));
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.strokeStyle = sg;
    ctx.lineWidth = i % 3 === 0 ? 3.5 : 1.5;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + len, sy);
    ctx.stroke();
  }
  ctx.restore();

  const plateW = isPortrait ? width - 110 : 1280;
  const plateH = isPortrait ? 340 : 285;
  const slam = easeOutBackSoft(stageP(localTime, duration, 0.02, 0.52));
  const impactShake = localTime < 0.35 ? Math.sin(localTime * 68) * (1 - localTime / 0.35) * 9 : 0;
  const shearOut = exit * 260;

  drawDepthPool(ctx, cx, cy, isPortrait ? 460 : 620, palette.accent, isLight ? 0.14 : 0.22 * slam);

  // Slanted multi-layer armor plate
  ctx.save();
  ctx.translate(cx + impactShake - shearOut, cy);
  ctx.transform(1, 0, -0.2, 1, 0, 0);
  ctx.scale(0.86 + 0.14 * slam, 0.86 + 0.14 * slam);
  ctx.globalAlpha = clamp(slam * 1.4) * (1 - exit * 0.78);

  // Back solid accent extrusion slab
  ctx.fillStyle = palette.accent;
  ctx.fillRect(-plateW / 2 + 20, -plateH / 2 + 20, plateW, plateH);

  // Front dark/card armor face
  ctx.fillStyle = palette.card;
  ctx.fillRect(-plateW / 2, -plateH / 2, plateW, plateH);
  ctx.strokeStyle = palette.text;
  ctx.lineWidth = 4;
  ctx.strokeRect(-plateW / 2, -plateH / 2, plateW, plateH);

  // Left heavy speed bar + micro diagonal stripes
  ctx.fillStyle = palette.accent;
  ctx.fillRect(-plateW / 2, -plateH / 2, 24, plateH);
  ctx.fillStyle = hexToRgba(palette.accent, 0.3);
  for (let s = 0; s < 3; s++) {
    ctx.fillRect(-plateW / 2 + 34 + s * 14, -plateH / 2 + 12, 7, plateH - 24);
  }

  // Right corner speed notches pulsing subtly
  const notchAlpha = 0.55 + 0.45 * Math.sin(localTime * 6);
  ctx.fillStyle = hexToRgba(palette.accent, notchAlpha);
  for (let n = 0; n < 3; n++) {
    ctx.fillRect(plateW / 2 - 22 - n * 16, -plateH / 2 + 14, 9, 26);
  }
  ctx.restore();

  // Slanted Kicker Tag perched on upper-left lip
  if (scene.kicker.trim()) {
    const kp = easeOutExpo(stageP(localTime, duration, 0.14, 0.44));
    const tagText = scene.kicker.toLocaleUpperCase('tr-TR');
    ctx.save();
    ctx.translate(cx - plateW * 0.28 + (1 - kp) * -80 - shearOut, cy - plateH / 2 - 14);
    ctx.transform(1, 0, -0.2, 1, 0, 0);
    ctx.font = `800 ${isPortrait ? 20 : 19}px ${FONT_MONO}`;
    const tw = Math.min(plateW * 0.65, Math.max(170, ctx.measureText(tagText).width + 44));
    ctx.fillStyle = palette.accent;
    ctx.fillRect(-tw / 2, -24, tw, 48);
    ctx.fillStyle = getContrastText(palette.accent);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, 0, 1, tw - 20);
    ctx.restore();
  }

  // Crisp foreground upright/kinetic headline with extrusion shadow
  const maxW = isPortrait ? width - 220 : plateW - 180;
  const layout = fitTextLayout(
    ctx,
    scene.title.toLocaleUpperCase('tr-TR'),
    maxW,
    isPortrait ? 72 : 94,
    isPortrait ? 40 : 48,
    800,
    FONT_DISPLAY,
    2
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const titleTop = cy - blockH / 2 + 4;
  ctx.save();
  ctx.translate(cx + impactShake - shearOut * 0.7, 0);
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  layout.lines.forEach((line, i) => {
    const lp = stageP(localTime, duration, 0.12 + i * 0.08, 0.46);
    ctx.save();
    ctx.fillStyle = hexToRgba(palette.accent, 0.55);
    drawMaskedTextLine(ctx, line, 5, titleTop + i * layout.lineHeight + 5, layout.lineHeight, lp, exit, 'center');
    ctx.restore();

    ctx.fillStyle = palette.text;
    drawMaskedTextLine(ctx, line, 0, titleTop + i * layout.lineHeight, layout.lineHeight, lp, exit, 'center');
  });
  ctx.restore();

  // Punchy subtitle pill anchored under plate
  if (scene.subtitle.trim()) {
    const sp = stageP(localTime, duration, 0.3, 0.48);
    drawSubtitleBlock(
      ctx,
      scene.subtitle,
      cx - shearOut * 0.3,
      cy + plateH / 2 + 54,
      maxW,
      isPortrait ? 32 : 28,
      palette.text,
      sp,
      exit,
      'center',
      2,
      600
    );
  }
}

/* ============================================================================
 *  11. 3-2-1 ACİL AÇILIŞ — Mechanical Countdown Arena & Tactical Reveal
 * ========================================================================== */
function titleUrgentCountdown(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'radial');
  drawVignette(ctx, width, height, isLight, 0.38);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;
  const exit = phase.exitEased;

  const countWindow = Math.min(1.26, duration * 0.34);
  const stepDur = countWindow / 3;

  if (localTime < countWindow) {
    const idx = Math.min(2, Math.floor(localTime / Math.max(0.08, stepDur)));
    const digit = 3 - idx;
    const stepP = progress(localTime - idx * stepDur, 0, stepDur);
    const punch = easeOutBackSoft(Math.min(1, stepP * 1.45));
    const arenaR = isPortrait ? 235 : 225;

    drawDepthPool(ctx, cx, cy, arenaR * 1.8, palette.accent, isLight ? 0.14 : 0.24 * (1 - stepP * 0.35));

    ctx.save();
    ctx.translate(cx, cy);

    // Expanding shockwave ring on each beat
    ctx.strokeStyle = hexToRgba(palette.accent, (1 - stepP) * 0.9);
    ctx.lineWidth = Math.max(2, 9 * (1 - stepP));
    ctx.beginPath();
    ctx.arc(0, 0, arenaR * (0.78 + stepP * 0.72), 0, Math.PI * 2);
    ctx.stroke();

    // Mechanical outer arc sweeping down
    ctx.strokeStyle = hexToRgba(palette.text, 0.15);
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, arenaR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, arenaR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - stepP));
    ctx.stroke();

    // Radial dial ticks (24 ticks)
    for (let t = 0; t < 24; t++) {
      const a = (t / 24) * Math.PI * 2;
      const major = t % 6 === 0;
      const r1 = arenaR + 18;
      const r2 = r1 + (major ? 22 : 11);
      ctx.strokeStyle = hexToRgba(major ? palette.accent : palette.text, major ? 0.75 : 0.25);
      ctx.lineWidth = major ? 3.5 : 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }

    // Crisp numeral with depth shadow
    ctx.scale(1.38 - 0.38 * punch, 1.38 - 0.38 * punch);
    ctx.font = `800 ${isPortrait ? 250 : 270}px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = hexToRgba(palette.accent, 0.28);
    ctx.fillText(String(digit), 7, 13);
    ctx.fillStyle = palette.text;
    ctx.fillText(String(digit), 0, 6);
    ctx.restore();
    return;
  }

  // Post-countdown hero reveal
  const revealT = localTime - countWindow;
  const burstP = easeOutExpo(progress(revealT, 0, 0.65));
  const titleIn = easeOutBackSoft(progress(revealT, 0, 0.48));
  const alive = 1 - exit * 0.75;

  drawDepthPool(ctx, cx, cy, isPortrait ? 520 : 620, palette.accent, (isLight ? 0.14 : 0.22) * alive);
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 18, localTime, alive, 'float');

  // Flash impact ring expanding cleanly right at reveal
  if (burstP < 0.99) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.accent, (1 - burstP) * 0.75);
    ctx.lineWidth = Math.max(2, 14 * (1 - burstP));
    ctx.beginPath();
    ctx.arc(cx, cy, (isPortrait ? 180 : 200) + burstP * (isPortrait ? 420 : 520), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Rotating segmented tactical radar ring
  const radR = (isPortrait ? 330 : 340) * (0.9 + 0.1 * titleIn) * (1 - exit * 0.12);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.34 * alive);
  ctx.lineWidth = 3;
  ctx.setLineDash([42, 24, 12, 24]);
  ctx.beginPath();
  ctx.arc(0, 0, radR, localTime * 0.38, localTime * 0.38 + Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Tactical framing corners
  const frameW = Math.min(width - 104, isPortrait ? 860 : 1240);
  const frameH = isPortrait ? 560 : 440;
  drawPrecisionTicks(
    ctx,
    cx - frameW / 2,
    cy - frameH / 2,
    frameW,
    frameH,
    36,
    hexToRgba(palette.accent, 0.65 * titleIn * alive),
    3.5
  );

  // Layout hero text
  const maxW = frameW - (isPortrait ? 80 : 120);
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 86 : 112,
    isPortrait ? 46 : 54,
    800,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const titleTop = cy - blockH / 2 + 12 - (scene.subtitle.trim() ? 16 : 0);

  // Alert kicker pill with pulsing beacon dot
  const badgeText = (scene.kicker.trim() || 'ACİL BAŞLANGIÇ').toLocaleUpperCase('tr-TR');
  const bp = easeOutBackSoft(progress(revealT, 0.04, 0.42));
  ctx.save();
  ctx.translate(cx, titleTop - 56);
  ctx.scale(bp, bp);
  ctx.globalAlpha = clamp(bp * 1.2) * alive;
  ctx.font = `800 ${isPortrait ? 21 : 19}px ${FONT_MONO}`;
  const kw = Math.min(maxW, Math.max(190, ctx.measureText(badgeText).width + 66));
  ctx.fillStyle = palette.accent;
  drawChamferRect(ctx, -kw / 2, -22, kw, 44, 10);
  ctx.fill();
  const ink = getContrastText(palette.accent);
  ctx.fillStyle = hexToRgba(ink, 0.45 + 0.55 * Math.abs(Math.sin(localTime * 6.5)));
  ctx.beginPath();
  ctx.arc(-kw / 2 + 22, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, 10, 1, kw - 50);
  ctx.restore();

  // Headline lines
  ctx.save();
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.12)' : 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      cx,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      progress(revealT, 0.02 + i * 0.08, 0.44),
      exit,
      'center'
    );
  });
  ctx.restore();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    titleTop + blockH + 28,
    maxW * 0.9,
    isPortrait ? 32 : 28,
    palette.muted,
    progress(revealT, 0.2, 0.45),
    exit,
    'center'
  );
}

/* ============================================================================
 *  12. BÖLÜM TABELASI — AAA Story-Game Chapter Plaque
 * ========================================================================== */
function titleChapterPlaque(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.4);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;
  const exit = phase.exitEased;

  // Rising atmospheric embers with depth sway
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 22, localTime, 1 - exit * 0.4, 'rise');

  // Horizontal horizon glow line behind plaque
  const hLineP = easeOutExpo(stageP(localTime, duration, 0, 0.65));
  const hg = ctx.createLinearGradient(0, cy, width, cy);
  hg.addColorStop(0, 'rgba(0,0,0,0)');
  hg.addColorStop(0.5, hexToRgba(palette.accent, (isLight ? 0.24 : 0.35) * hLineP * (1 - exit * 0.7)));
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.strokeStyle = hg;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - (width * 0.48) * hLineP, cy);
  ctx.lineTo(cx + (width * 0.48) * hLineP, cy);
  ctx.stroke();

  const plaqueP = easeOutExpo(stageP(localTime, duration, 0.06, 0.68));
  const plaqueW = isPortrait ? width - 96 : 1320;
  const plaqueH = isPortrait ? 560 : 440;
  const unfold = (0.14 + 0.86 * plaqueP) * (1 - exit * 0.14);

  ctx.save();
  ctx.translate(cx, cy + exit * 20);
  ctx.scale(0.94 + 0.06 * plaqueP, unfold);
  ctx.globalAlpha = clamp(plaqueP * 1.35) * (1 - exit * 0.82);

  // Outer drop shadow + chamfered plaque face
  ctx.save();
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.16)' : 'rgba(0,0,0,0.58)';
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = palette.card;
  drawChamferRect(ctx, -plaqueW / 2, -plaqueH / 2, plaqueW, plaqueH, 34);
  ctx.fill();
  ctx.restore();

  // Subtle internal radial accent wash
  drawDepthPool(ctx, 0, -plaqueH * 0.22, plaqueW * 0.42, palette.accent, isLight ? 0.08 : 0.14);

  // Double metallic-feel chamfered bezel
  ctx.strokeStyle = hexToRgba(palette.accent, 0.58 + 0.22 * phase.pulse);
  ctx.lineWidth = 3;
  drawChamferRect(ctx, -plaqueW / 2, -plaqueH / 2, plaqueW, plaqueH, 34);
  ctx.stroke();

  ctx.strokeStyle = hexToRgba(palette.text, 0.14);
  ctx.lineWidth = 1.5;
  drawChamferRect(ctx, -plaqueW / 2 + 18, -plaqueH / 2 + 18, plaqueW - 36, plaqueH - 36, 24);
  ctx.stroke();

  // Corner ornamental diamonds
  const dx = plaqueW / 2 - 42;
  const dy = plaqueH / 2 - 42;
  ctx.fillStyle = hexToRgba(palette.accent, 0.72);
  [[-dx, -dy], [dx, -dy], [-dx, dy], [dx, dy]].forEach(([px, py]) => {
    drawDiamond(ctx, px, py, 6);
    ctx.fill();
  });

  // Top chapter header ribbon flanked by expanding lines
  const chLabel = (scene.kicker.trim() || 'BÖLÜM 1').toLocaleUpperCase('tr-TR');
  const topY = -plaqueH / 2 + (isPortrait ? 86 : 74);
  ctx.font = `700 ${isPortrait ? 23 : 21}px ${FONT_MONO}`;
  const lw = Math.min(plaqueW * 0.5, ctx.measureText(chLabel).width + 44);
  const wingW = Math.max(36, (plaqueW * 0.74 - lw) / 2) * easeOutExpo(stageP(localTime, duration, 0.2, 0.56));
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-lw / 2 - wingW, topY);
  ctx.lineTo(-lw / 2, topY);
  ctx.moveTo(lw / 2, topY);
  ctx.lineTo(lw / 2 + wingW, topY);
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  drawDiamond(ctx, -lw / 2 - wingW, topY, 5);
  ctx.fill();
  drawDiamond(ctx, lw / 2 + wingW, topY, 5);
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(chLabel, 0, topY + 1, lw - 12);

  // Monumental chapter title with subtle gradient sheen
  const maxW = plaqueW - (isPortrait ? 104 : 168);
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 78 : 96,
    isPortrait ? 44 : 52,
    800,
    FONT_DISPLAY,
    2
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const titleTop = -blockH / 2 + (scene.subtitle.trim() ? -4 : 18);

  const tGrad = ctx.createLinearGradient(0, titleTop, 0, titleTop + blockH);
  tGrad.addColorStop(0, palette.text);
  tGrad.addColorStop(1, mixHex(palette.text, palette.muted, isLight ? 0.16 : 0.28));
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = tGrad;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      0,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.22 + i * 0.09, 0.56),
      exit,
      'center'
    );
  });

  // Center bottom notch emblem
  const botY = plaqueH / 2 - (isPortrait ? 52 : 46);
  const botRule = 120 * easeOutExpo(stageP(localTime, duration, 0.36, 0.45));
  ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-botRule, botY);
  ctx.lineTo(-16, botY);
  ctx.moveTo(16, botY);
  ctx.lineTo(botRule, botY);
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  drawDiamond(ctx, 0, botY, 7 + Math.sin(localTime * 3) * 1.4);
  ctx.fill();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    0,
    titleTop + blockH + 22,
    maxW * 0.9,
    isPortrait ? 31 : 28,
    palette.muted,
    stageP(localTime, duration, 0.38, 0.52),
    exit,
    'center'
  );
  ctx.restore();
}

/* ============================================================================
 *  13. VS KARŞILAŞMA — Esports Duel Clash Arena & Hex Shield
 * ========================================================================== */
function titleVersusClash(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignette(ctx, width, height, isLight, 0.36);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const exit = phase.exitEased;

  const raw = scene.title.trim() || 'A vs B';
  const vsParts = raw.split(/\s+(?:vs\.?|karşı|\/|-)\s+/i).filter(Boolean);
  const leftText = vsParts.length >= 2 ? vsParts[0] : (scene.kicker.trim() || 'TARAF A');
  const rightText = vsParts.length >= 2 ? vsParts[1] : raw;

  const pL = easeOutExpo(stageP(localTime, duration, 0.04, 0.56));
  const pR = easeOutExpo(stageP(localTime, duration, 0.12, 0.56));
  const vsP = easeOutBackSoft(stageP(localTime, duration, 0.24, 0.48));
  const exitOff = exit * 260;
  const breath = Math.sin(localTime * 2.1) * 6;

  // Center clash radial sparks
  if (localTime > 0.22 && localTime < 0.95) {
    const sp = progress(localTime, 0.22, 0.72);
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.2;
      const r1 = 60 + sp * 110;
      const r2 = r1 + 38 * (1 - sp);
      ctx.strokeStyle = hexToRgba(palette.accent, (1 - sp) * 0.8);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();
  }

  const drawFighterCard = (
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    isAccent: boolean,
    alpha: number
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha * (1 - exit * 0.82);

    ctx.save();
    ctx.shadowColor = isLight ? 'rgba(15,23,42,0.16)' : 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = isAccent ? palette.accent : palette.card;
    drawChamferRect(ctx, x, y, w, h, 26);
    ctx.fill();
    ctx.restore();

    // Subtle clipped watermark letter inside fighter card
    const ink = isAccent ? getContrastText(palette.accent) : palette.text;
    ctx.save();
    drawChamferRect(ctx, x, y, w, h, 26);
    ctx.clip();
    ctx.font = `800 ${Math.min(w, h) * 0.92}px ${FONT_DISPLAY}`;
    ctx.fillStyle = hexToRgba(ink, isAccent ? 0.1 : 0.055);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((label[0] || 'A').toLocaleUpperCase('tr-TR'), x + w / 2, y + h / 2 + 12);

    // Top-side subtle highlight strip
    ctx.fillStyle = hexToRgba(ink, isAccent ? 0.24 : 0.08);
    ctx.fillRect(x, y, w, 10);
    ctx.restore();

    ctx.strokeStyle = isAccent ? hexToRgba(ink, 0.35) : hexToRgba(palette.accent, 0.55);
    ctx.lineWidth = 3;
    drawChamferRect(ctx, x, y, w, h, 26);
    ctx.stroke();

    // Fighter title fitted cleanly inside card
    const fLayout = fitTextLayout(
      ctx,
      label.toLocaleUpperCase('tr-TR'),
      w - 76,
      isPortrait ? 58 : 62,
      isPortrait ? 34 : 36,
      800,
      FONT_DISPLAY,
      2
    );
    const fH = fLayout.lines.length * fLayout.lineHeight;
    ctx.font = `800 ${fLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    fLayout.lines.forEach((line, i) => ctx.fillText(line, x + w / 2, y + h / 2 - fH / 2 + i * fLayout.lineHeight));
    ctx.restore();
  };

  if (!isPortrait) {
    const cardW = width * 0.39;
    const cardH = 385;
    const lx = cx - 42 - cardW - (1 - pL) * 320 - exitOff - breath * 0.5;
    const rx = cx + 42 + (1 - pR) * 320 + exitOff + breath * 0.5;
    drawFighterCard(lx, cy - cardH / 2, cardW, cardH, leftText, false, clamp(pL * 1.4));
    drawFighterCard(rx, cy - cardH / 2, cardW, cardH, rightText, true, clamp(pR * 1.4));
  } else {
    const cardW = width - 116;
    const cardH = 318;
    const x = (width - cardW) / 2;
    const y1 = cy - cardH - 52 - (1 - pL) * 240 - exitOff * 0.65 - breath * 0.4;
    const y2 = cy + 52 + (1 - pR) * 240 + exitOff * 0.65 + breath * 0.4;
    drawFighterCard(x, y1, cardW, cardH, leftText, false, clamp(pL * 1.4));
    drawFighterCard(x, y2, cardW, cardH, rightText, true, clamp(pR * 1.4));
  }

  // Central Hexagonal VS Emblem with rotating outer ticks
  const vsScale = vsP * (1 + Math.sin(localTime * 4.2) * 0.045) * (1 - exit * 0.5);
  const vsR = isPortrait ? 72 : 82;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(vsScale, vsScale);

  // Rotating dashed energy ring
  ctx.strokeStyle = hexToRgba(palette.accent, 0.72);
  ctx.lineWidth = 3.5;
  ctx.setLineDash([16, 12]);
  ctx.beginPath();
  ctx.arc(0, 0, vsR + 18, localTime * 1.1, localTime * 1.1 + Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Hexagon shield
  ctx.save();
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.28)' : 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 24;
  ctx.fillStyle = palette.background;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    const px = Math.cos(a) * vsR;
    const py = Math.sin(a) * vsR;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.font = `800 ${isPortrait ? 46 : 52}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VS', 0, 3);
  ctx.restore();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    cy + (isPortrait ? 416 : 244),
    width - 160,
    isPortrait ? 31 : 28,
    palette.muted,
    stageP(localTime, duration, 0.36, 0.5),
    exit,
    'center'
  );
}

/* ============================================================================
 *  14. CHALLENGE DAMGASI — Impact Slam Stamp & Caution Drafting Frame
 * ========================================================================== */
function titleChallengeStamp(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.3);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;
  const exit = phase.exitEased;

  // Refined thin diagonal caution stripe bars at top & bottom corners only
  const stripeIn = easeOutExpo(stageP(localTime, duration, 0, 0.55)) * (1 - exit * 0.7);
  ctx.save();
  ctx.globalAlpha = 0.24 * stripeIn;
  ctx.fillStyle = palette.accent;
  const barW = 240;
  const stripeY = isPortrait ? 58 : 42;
  for (let i = 0; i < 8; i++) {
    const sx = 54 + i * 28 + ((localTime * 22) % 28);
    if (sx < barW + 54) {
      ctx.beginPath();
      ctx.moveTo(sx, stripeY);
      ctx.lineTo(sx + 14, stripeY);
      ctx.lineTo(sx + 4, stripeY + 14);
      ctx.lineTo(sx - 10, stripeY + 14);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();

  drawDepthPool(ctx, cx, cy, isPortrait ? 440 : 540, palette.accent, isLight ? 0.1 : 0.15);

  // Brief impact micro-shake when stamp slams
  const stampStart = 0.34;
  const stampRaw = progress(localTime, stampStart, 0.32);
  const impactShake =
    stampRaw > 0.35 && stampRaw < 0.75
      ? Math.sin((localTime - stampStart) * 90) * (1 - (stampRaw - 0.35) / 0.4) * 7
      : 0;

  // Framing brackets
  const frameW = isPortrait ? width - 110 : 1240;
  const frameH = isPortrait ? 560 : 420;
  ctx.save();
  ctx.translate(impactShake, impactShake * 0.5);
  drawPrecisionTicks(
    ctx,
    cx - frameW / 2,
    cy - frameH / 2,
    frameW,
    frameH,
    30,
    hexToRgba(palette.text, 0.22 * (1 - exit * 0.8)),
    2.5
  );

  const maxW = frameW - (isPortrait ? 90 : 160);
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 82 : 104,
    isPortrait ? 46 : 54,
    800,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const titleTop = cy - blockH / 2 + (isPortrait ? 38 : 22) - (scene.subtitle.trim() ? 14 : 0);

  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      cx,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.06 + i * 0.08, 0.52),
      exit,
      'center'
    );
  });

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    titleTop + blockH + 26,
    maxW * 0.9,
    isPortrait ? 31 : 28,
    palette.muted,
    stageP(localTime, duration, 0.28, 0.5),
    exit,
    'center'
  );

  // Heavy slamming rubber/tactical stamp badge
  if (stampRaw > 0.01) {
    const slam = easeOutBackSoft(stampRaw);
    const stampScale = (2.35 - 1.35 * slam) * (1 + Math.sin(localTime * 3.1) * 0.02) * (1 - exit * 0.35);
    const sx = isPortrait ? cx : cx + Math.min(280, maxW * 0.24);
    const sy = titleTop - (isPortrait ? 92 : 66) - exit * 26;
    const stampLabel = (scene.kicker.trim() || 'MEYDAN OKUMA').toLocaleUpperCase('tr-TR');

    // Quick radial impact dust ring
    if (stampRaw > 0.28 && stampRaw < 0.92) {
      const rp = (stampRaw - 0.28) / 0.64;
      ctx.save();
      ctx.strokeStyle = hexToRgba(palette.accent, (1 - rp) * 0.65);
      ctx.lineWidth = 4 * (1 - rp);
      ctx.beginPath();
      ctx.arc(sx, sy, 36 + rp * 150, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = clamp(stampRaw * 2.2) * (1 - exit * 0.85);
    ctx.translate(sx, sy);
    ctx.rotate(-0.12 + Math.sin(localTime * 2) * 0.012);
    ctx.scale(stampScale, stampScale);

    ctx.font = `800 ${isPortrait ? 25 : 23}px ${FONT_MONO}`;
    const sw = Math.min(maxW, Math.max(240, ctx.measureText(stampLabel).width + 72));
    const sh = 66;
    ctx.fillStyle = hexToRgba(palette.accent, isLight ? 0.14 : 0.18);
    drawRoundedRect(ctx, -sw / 2, -sh / 2, sw, sh, 10);
    ctx.fill();

    // Double stamp border
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4.5;
    drawRoundedRect(ctx, -sw / 2, -sh / 2, sw, sh, 10);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, -sw / 2 + 8, -sh / 2 + 8, sw - 16, sh - 16, 6);
    ctx.stroke();

    // Corner rivets
    ctx.fillStyle = palette.accent;
    [[-sw / 2 + 16, 0], [sw / 2 - 16, 0]].forEach(([rx, ry]) => {
      ctx.beginPath();
      ctx.arc(rx, ry, 4, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stampLabel, 0, 2, sw - 48);
    ctx.restore();
  }
  ctx.restore();
}

/* ============================================================================
 *  15. REHBER BAŞLIK BANDI — Connected Steps & Precision Drafting Ruler
 * ========================================================================== */
function titleStepByStepGuide(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignette(ctx, width, height, isLight, 0.25);

  const safeBottom = getWaveformSafeBottom(sctx);
  const padX = isPortrait ? 68 : 144;
  const maxW = width - padX * 2;
  const cy = (height - safeBottom) * 0.48;
  const exit = phase.exitEased;

  const p = easeOutExpo(stageP(localTime, duration, 0, 0.62));
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW - 44,
    isPortrait ? 76 : 96,
    isPortrait ? 44 : 52,
    800,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const hasSub = Boolean(scene.subtitle.trim());
  const topY = cy - (blockH + 130 + (hasSub ? 76 : 0)) / 2;

  ctx.save();
  ctx.globalAlpha = clamp(p * 1.35) * (1 - exit * 0.84);

  // Elevated card backing behind guide headline
  const cardPadY = 44;
  const cardH = blockH + 136 + (hasSub ? 80 : 0) + cardPadY;
  ctx.save();
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.12)' : 'rgba(0,0,0,0.42)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = hexToRgba(palette.card, isLight ? 0.92 : 0.86);
  drawRoundedRect(ctx, padX - 18, topY - 24, maxW + 36, cardH, 24);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = hexToRgba(palette.text, 0.1);
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, padX - 18, topY - 24, maxW + 36, cardH, 24);
  ctx.stroke();

  // Left vertical accent rail shooting down
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, padX - 18, topY - 24, 10, cardH * p, 5);
  ctx.fill();

  const innerX = padX + 26;
  const innerW = maxW - 50;

  // "ADIM ADIM" badge + connected 1-2-3 stepper nodes
  const badgeText = (scene.kicker.trim() || 'ADIM ADIM REHBER').toLocaleUpperCase('tr-TR');
  ctx.font = `700 ${isPortrait ? 20 : 19}px ${FONT_MONO}`;
  const bw = Math.min(innerW * 0.62, Math.max(190, ctx.measureText(badgeText).width + 44));
  const headY = topY + 12;

  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, innerX, headY, bw, 46, 12);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, innerX + bw / 2, headY + 24, bw - 22);

  // Connected 1-2-3 indicator nodes
  const activeStep = Math.floor(localTime * 1.9) % 3;
  const stepStartX = innerX + bw + (isPortrait ? 30 : 42);
  const stepGap = isPortrait ? 52 : 60;
  if (stepStartX + stepGap * 2 + 24 < innerX + innerW) {
    ctx.strokeStyle = hexToRgba(palette.muted, 0.3);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(stepStartX + 16, headY + 23);
    ctx.lineTo(stepStartX + stepGap * 2 + 16, headY + 23);
    ctx.stroke();

    for (let i = 0; i < 3; i++) {
      const nx = stepStartX + i * stepGap + 16;
      const ny = headY + 23;
      const isLit = i === activeStep;
      if (isLit) {
        ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(nx, ny, 21 + Math.sin(localTime * 5) * 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = isLit ? palette.accent : palette.background;
      ctx.strokeStyle = isLit ? palette.accent : hexToRgba(palette.muted, 0.45);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(nx, ny, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = `700 15px ${FONT_MONO}`;
      ctx.fillStyle = isLit ? getContrastText(palette.accent) : palette.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), nx, ny + 1);
    }
  }

  // Left-aligned masked headline
  const titleTop = headY + 76;
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  layout.lines.forEach((line, i) => {
    const lp = easeOutQuint(stageP(localTime, duration, 0.14 + i * 0.08, 0.52));
    ctx.save();
    ctx.beginPath();
    ctx.rect(innerX - 8, titleTop + i * layout.lineHeight - 6, innerW + 20, layout.lineHeight * 1.24);
    ctx.clip();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(line, innerX + (1 - lp) * -48, titleTop + i * layout.lineHeight);
    ctx.restore();
  });

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    innerX,
    titleTop + blockH + 22,
    innerW * 0.94,
    isPortrait ? 31 : 28,
    palette.muted,
    stageP(localTime, duration, 0.34, 0.5),
    exit,
    'left'
  );

  // Scrolling blueprint ruler along bottom border of card
  const rulerY = topY - 24 + cardH - 36;
  const rulerW = innerW * easeOutExpo(stageP(localTime, duration, 0.18, 0.65)) * (1 - exit * 0.7);
  const tickStep = 34;
  const shift = (localTime * 36) % tickStep;
  ctx.strokeStyle = hexToRgba(palette.accent, 0.45);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, rulerY);
  ctx.lineTo(innerX + rulerW, rulerY);
  for (let rx = innerX + shift; rx < innerX + rulerW; rx += tickStep) {
    const tall = Math.round((rx - shift - innerX) / tickStep) % 4 === 0;
    ctx.moveTo(rx, rulerY);
    ctx.lineTo(rx, rulerY + (tall ? 18 : 9));
  }
  ctx.stroke();

  // Gliding pointer marker on ruler
  if (rulerW > 60) {
    const markerX = innerX + rulerW * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(localTime * 0.85)));
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.moveTo(markerX, rulerY - 2);
    ctx.lineTo(markerX - 7, rulerY - 12);
    ctx.lineTo(markerX + 7, rulerY - 12);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/* ============================================================================
 *  16. FLAŞ GÜNCELLEME — Broadcast News Desk & Dual-Speed Live Ticker
 * ========================================================================== */
function titleBreakingUpdate(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'minimal');
  drawVignette(ctx, width, height, isLight, 0.34);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const exit = phase.exitEased;

  // Expanding broadcast signal arcs behind card
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 3; i++) {
    const cyc = (localTime * 0.42 + i / 3) % 1;
    const r = (isPortrait ? 260 : 340) + cyc * 420;
    ctx.strokeStyle = hexToRgba(palette.accent, (1 - cyc) * (isLight ? 0.14 : 0.18) * (1 - exit * 0.6));
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  const p = easeOutExpo(stageP(localTime, duration, 0, 0.6));
  const cardW = isPortrait ? width - 88 : 1360;
  const cardH = isPortrait ? 540 : 410;
  const x = -cardW / 2;
  const y = -cardH / 2;

  ctx.save();
  ctx.translate(cx, cy + (1 - p) * 38 + exit * 26);
  ctx.scale(0.95 + 0.05 * p, 0.95 + 0.05 * p);
  ctx.globalAlpha = clamp(p * 1.4) * (1 - exit * 0.84);

  // Drop shadow & main matte broadcast card
  ctx.save();
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.18)' : 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = palette.card;
  drawRoundedRect(ctx, x, y, cardW, cardH, 22);
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, x, y, cardW, cardH, 22);
  ctx.clip();

  // Top broadcast header bar
  const topBarH = isPortrait ? 82 : 74;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(x, y, cardW, topBarH);

  // Dynamic diagonal chevron stripes on right side of broadcast bar
  const ink = getContrastText(palette.accent);
  ctx.fillStyle = hexToRgba(ink, 0.15);
  const strShift = (localTime * 60) % 36;
  for (let i = 0; i < 6; i++) {
    const sx = x + cardW - 220 + i * 36 + strShift;
    ctx.beginPath();
    ctx.moveTo(sx, y);
    ctx.lineTo(sx + 16, y);
    ctx.lineTo(sx - 10, y + topBarH);
    ctx.lineTo(sx - 26, y + topBarH);
    ctx.closePath();
    ctx.fill();
  }

  // Pulsing live beacon concentric dot
  const bx = x + 46;
  const by = y + topBarH / 2;
  const pulseC = (localTime * 1.6) % 1;
  ctx.strokeStyle = hexToRgba(ink, (1 - pulseC) * 0.8);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(bx, by, 9 + pulseC * 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(bx, by, 9, 0, Math.PI * 2);
  ctx.fill();

  const tag = (scene.kicker.trim() || 'YENİ GÜNCELLEME').toLocaleUpperCase('tr-TR');
  ctx.font = `800 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
  ctx.fillStyle = ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag, bx + 26, by + 1, cardW - 220);

  // Main breaking headline
  const innerPad = isPortrait ? 46 : 56;
  const layout = fitTextLayout(
    ctx,
    scene.title,
    cardW - innerPad * 2,
    isPortrait ? 68 : 84,
    isPortrait ? 40 : 48,
    800,
    FONT_DISPLAY,
    2
  );
  const titleTop = y + topBarH + (isPortrait ? 52 : 42);
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  layout.lines.forEach((line, i) => {
    const lp = easeOutQuint(stageP(localTime, duration, 0.14 + i * 0.08, 0.5));
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + innerPad - 6, titleTop + i * layout.lineHeight - 6, cardW - innerPad * 2 + 12, layout.lineHeight * 1.24);
    ctx.clip();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(line, x + innerPad + (1 - lp) * -42, titleTop + i * layout.lineHeight);
    ctx.restore();
  });

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    x + innerPad,
    titleTop + layout.lines.length * layout.lineHeight + 20,
    cardW - innerPad * 2,
    isPortrait ? 30 : 28,
    palette.muted,
    stageP(localTime, duration, 0.3, 0.48),
    exit,
    'left'
  );

  // Seamless marquee news ticker along bottom
  const tickH = 56;
  const tickY = y + cardH - tickH;
  ctx.fillStyle = hexToRgba(palette.accent, isLight ? 0.12 : 0.16);
  ctx.fillRect(x, tickY, cardW, tickH);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.38);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, tickY);
  ctx.lineTo(x + cardW, tickY);
  ctx.stroke();

  const unit = `◆   ${tag}   ◆   ${scene.title.toLocaleUpperCase('tr-TR')}   `;
  ctx.font = `700 19px ${FONT_MONO}`;
  const unitW = Math.max(260, ctx.measureText(unit).width);
  const offset = (localTime * 125) % unitW;
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(unit.repeat(6), x - offset, tickY + tickH / 2 + 1);
  ctx.restore();

  ctx.strokeStyle = hexToRgba(palette.accent, 0.4);
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, x, y, cardW, cardH, 22);
  ctx.stroke();
  drawBorderGlint(ctx, x, y, cardW, cardH, 22, palette.accent, localTime, 0.22, 0.65);
  ctx.restore();
}

/* ============================================================================
 *  17. GÖREV BAŞLADI HUD — Achievement Medallion & Expanding Bar
 * ========================================================================== */
function titleMissionStartedHud(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignette(ctx, width, height, isLight, 0.32);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.49;
  const exit = phase.exitEased;

  drawDepthPool(ctx, cx, cy, isPortrait ? 430 : 540, palette.accent, isLight ? 0.12 : 0.2);
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 14, localTime, 1 - exit * 0.5, 'float');

  const badgeP = easeOutBackSoft(stageP(localTime, duration, 0, 0.5));
  const expandP = easeOutExpo(stageP(localTime, duration, 0.16, 0.58));
  const barOpen = clamp(expandP - exit * 0.55);

  const drawMedallion = (mx: number, my: number, r: number) => {
    ctx.save();
    ctx.translate(mx, my);
    ctx.scale(badgeP * (1 - exit * 0.25), badgeP * (1 - exit * 0.25));

    // Rotating subtle outer halo ticks
    ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 12]);
    ctx.beginPath();
    ctx.arc(0, 0, r + 14, localTime * 0.6, localTime * 0.6 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Crisp inner ring
    const ink = getContrastText(palette.accent);
    ctx.strokeStyle = hexToRgba(ink, 0.35);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, r - 10, 0, Math.PI * 2);
    ctx.stroke();

    // Sculpted pulsing star crest
    ctx.fillStyle = ink;
    drawStarPolygon(ctx, 0, 0, r * 0.5, r * 0.23, 5, -Math.PI / 2 + Math.sin(localTime * 1.8) * 0.08);
    ctx.fill();
    ctx.restore();
  };

  if (!isPortrait) {
    // Wide landscape expanding toast bar
    const fullW = 1220;
    const barH = 246;
    const barW = Math.max(barH, fullW * barOpen);
    const px = cx - barW / 2;
    const py = cy - barH / 2;

    ctx.save();
    ctx.globalAlpha = clamp(badgeP * 1.3) * (1 - exit * 0.84);
    ctx.save();
    ctx.shadowColor = isLight ? 'rgba(15,23,42,0.16)' : 'rgba(0,0,0,0.52)';
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = palette.card;
    drawChamferRect(ctx, px, py, barW, barH, 32);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3.5;
    drawChamferRect(ctx, px, py, barW, barH, 32);
    ctx.stroke();

    drawMedallion(px + 116, cy, 72);

    if (barOpen > 0.28) {
      const tx = px + 228;
      const maxTW = Math.max(120, px + barW - tx - 56);
      const tA = clamp((barOpen - 0.28) / 0.55);
      ctx.save();
      drawChamferRect(ctx, px + 8, py + 8, barW - 16, barH - 16, 26);
      ctx.clip();
      ctx.globalAlpha *= tA;

      // Kicker + tiny animated signal bars
      const kLabel = (scene.kicker.trim() || 'GÖREV BAŞLADI').toLocaleUpperCase('tr-TR');
      ctx.font = `800 20px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(kLabel, tx, py + 44, maxTW - 60);

      for (let b = 0; b < 4; b++) {
        const bh = 8 + (b + 1) * 3.5 + Math.sin(localTime * 6 + b) * 3;
        ctx.fillStyle = palette.accent;
        drawRoundedRect(ctx, px + barW - 108 + b * 14, py + 62 - bh, 7, bh, 3);
        ctx.fill();
      }

      const layout = fitTextLayout(ctx, scene.title, maxTW, 62, 36, 800, FONT_DISPLAY, 2);
      ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      layout.lines.forEach((line, i) => ctx.fillText(line, tx, py + 82 + i * layout.lineHeight));
      ctx.restore();
    }
    ctx.restore();

    drawSubtitleBlock(
      ctx,
      scene.subtitle,
      cx,
      cy + barH / 2 + 42,
      980,
      28,
      palette.muted,
      stageP(localTime, duration, 0.36, 0.48),
      exit,
      'center'
    );
  } else {
    // Graceful stacked portrait HUD card (zero text squeezing!)
    const cardW = width - 104;
    const cardH = 440;
    const py = cy - cardH / 2;
    ctx.save();
    ctx.globalAlpha = clamp(badgeP * 1.3) * (1 - exit * 0.84);
    ctx.fillStyle = palette.card;
    drawChamferRect(ctx, cx - cardW / 2, py + (1 - barOpen) * 28, cardW, cardH * (0.55 + 0.45 * barOpen), 30);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3.5;
    drawChamferRect(ctx, cx - cardW / 2, py + (1 - barOpen) * 28, cardW, cardH * (0.55 + 0.45 * barOpen), 30);
    ctx.stroke();

    drawMedallion(cx, py + 104, 68);

    if (barOpen > 0.25) {
      ctx.globalAlpha *= clamp((barOpen - 0.25) / 0.5);
      const kLabel = (scene.kicker.trim() || 'GÖREV BAŞLADI').toLocaleUpperCase('tr-TR');
      ctx.font = `800 21px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(kLabel, cx, py + 206, cardW - 80);

      const layout = fitTextLayout(ctx, scene.title, cardW - 92, 60, 36, 800, FONT_DISPLAY, 2);
      ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      layout.lines.forEach((line, i) => ctx.fillText(line, cx, py + 250 + i * layout.lineHeight));
    }
    ctx.restore();

    drawSubtitleBlock(
      ctx,
      scene.subtitle,
      cx,
      py + cardH + 38,
      width - 132,
      32,
      palette.muted,
      stageP(localTime, duration, 0.36, 0.48),
      exit,
      'center'
    );
  }
}

/* ============================================================================
 *  18. MERAK KANCASI (?) — Triple-Layer Depth Question Mark & Highlighter
 * ========================================================================== */
function titleCuriosityHook(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'radial');
  drawVignette(ctx, width, height, isLight, 0.28);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.48;
  const exit = phase.exitEased;

  const pQ = easeOutBackSoft(stageP(localTime, duration, 0, 0.62));
  const sway = Math.sin(localTime * 1.9) * 0.06;

  drawDepthPool(ctx, cx, cy, isPortrait ? 450 : 540, palette.accent, isLight ? 0.14 : 0.22);

  // Triple-layered floating '?' depth sculpture
  ctx.save();
  ctx.translate(cx, cy - 10);
  ctx.rotate(sway);
  ctx.scale((0.78 + 0.22 * pQ) * (1 - exit * 0.18), (0.78 + 0.22 * pQ) * (1 - exit * 0.18));
  ctx.globalAlpha = clamp(pQ * 1.3) * (1 - exit * 0.8);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Outer giant stroke '?'
  ctx.font = `800 ${isPortrait ? 600 : 560}px ${FONT_DISPLAY}`;
  ctx.strokeStyle = hexToRgba(palette.accent, isLight ? 0.2 : 0.22);
  ctx.lineWidth = 4;
  ctx.strokeText('?', 16, 12);

  // Main soft-filled '?'
  ctx.fillStyle = hexToRgba(palette.accent, isLight ? 0.12 : 0.16);
  ctx.fillText('?', 0, 0);
  ctx.restore();

  // Two tiny floating satellite '?' marks for rich parallax depth
  const sats = [
    { x: cx - (isPortrait ? 310 : 470), y: cy - (isPortrait ? 240 : 170), s: 88, rot: -0.25, spd: 1.4 },
    { x: cx + (isPortrait ? 320 : 480), y: cy + (isPortrait ? 210 : 150), s: 74, rot: 0.28, spd: 1.75 },
  ];
  sats.forEach((sat, idx) => {
    const sp = easeOutBackSoft(stageP(localTime, duration, 0.22 + idx * 0.1, 0.5));
    ctx.save();
    ctx.translate(sat.x + exit * (idx === 0 ? -70 : 70), sat.y + Math.sin(localTime * sat.spd + idx) * 14);
    ctx.rotate(sat.rot + Math.cos(localTime * 1.2 + idx) * 0.08);
    ctx.scale(sp, sp);
    ctx.globalAlpha = 0.26 * sp * (1 - exit * 0.8);
    ctx.font = `800 ${sat.s}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 0);
    ctx.restore();
  });

  // Hero question text with strong legibility halo
  const maxW = isPortrait ? width - 116 : 1180;
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 82 : 102,
    isPortrait ? 46 : 54,
    800,
    FONT_DISPLAY,
    3
  );
  const blockH = layout.lines.length * layout.lineHeight;
  const titleTop = cy - blockH / 2 + (scene.kicker.trim() ? 18 : 0) - (scene.subtitle.trim() ? 16 : 0);

  if (scene.kicker.trim()) {
    const kp = easeOutCubic(stageP(localTime, duration, 0.1, 0.44));
    ctx.save();
    ctx.globalAlpha = kp * (1 - exit * 0.85);
    ctx.font = `700 ${isPortrait ? 21 : 19}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`[  ${scene.kicker.toLocaleUpperCase('tr-TR')}  ]`, cx, titleTop - 26, maxW);
    ctx.restore();
  }

  ctx.save();
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.shadowColor = isLight ? 'rgba(255,255,255,0.65)' : 'rgba(2,6,14,0.75)';
  ctx.shadowBlur = 24;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      cx,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.12 + i * 0.08, 0.52),
      exit,
      'center'
    );
  });
  ctx.restore();

  // Animated vibrant highlighter bar wiping beneath the last line
  const lastLine = layout.lines[layout.lines.length - 1] || '';
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  const lastW = Math.min(maxW, Math.max(120, ctx.measureText(lastLine).width));
  const ulP = easeOutExpo(stageP(localTime, duration, 0.3, 0.52)) * (1 - exit * 0.8);
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, cx - (lastW * ulP) / 2, titleTop + blockH + 10, lastW * ulP, 10, 5);
  ctx.fill();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    titleTop + blockH + 40,
    maxW * 0.9,
    isPortrait ? 32 : 28,
    palette.muted,
    stageP(localTime, duration, 0.38, 0.5),
    exit,
    'center'
  );
}

/* ============================================================================
 *  19. ESKİ / YENİ KONTRAST — Angled Split Blade & Swap Emblem
 * ========================================================================== */
function titleSplitContrast(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const safeBottom = getWaveformSafeBottom(sctx);
  const exit = phase.exitEased;

  const parts = (scene.title || '').split(/\s*(?:\/|→|vs\.?)\s*/i).filter(Boolean);
  const firstLabel = parts.length >= 2 ? parts[0] : (scene.kicker.trim() || 'ESKİ');
  const secondLabel = parts.length >= 2 ? parts[1] : (scene.title || 'YENİ');
  const accentInk = getContrastText(palette.accent);

  const p = easeOutExpo(stageP(localTime, duration, 0, 0.65));
  const wave = Math.sin(localTime * 1.65) * (isPortrait ? 14 : 24);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.5;

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  if (!isPortrait) {
    const slant = 95;
    const splitX = width * 0.5 + wave;
    const shiftOut = exit * 90;

    // Left (ESKİ) polygon with subtle dot texture
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo((splitX + slant) * p - shiftOut, 0);
    ctx.lineTo((splitX - slant) * p - shiftOut, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fillStyle = palette.card;
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = hexToRgba(palette.text, 0.06);
    for (let dx = 40; dx < splitX + slant; dx += 64) {
      for (let dy = 40; dy < height; dy += 64) {
        ctx.beginPath();
        ctx.arc(dx, dy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // Right (YENİ) polygon with crisp diagonal line texture
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(width - (width - (splitX + slant)) * p + shiftOut, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, height);
    ctx.lineTo(width - (width - (splitX - slant)) * p + shiftOut, height);
    ctx.closePath();
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.clip();
    const lShift = (localTime * 28) % 56;
    ctx.strokeStyle = hexToRgba(accentInk, 0.1);
    ctx.lineWidth = 2;
    for (let lx = splitX - 180 + lShift; lx < width + height; lx += 56) {
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx - 260, height);
      ctx.stroke();
    }
    ctx.restore();

    // Crisp central blade divider
    ctx.save();
    ctx.strokeStyle = palette.background;
    ctx.lineWidth = 10;
    ctx.globalAlpha = p;
    ctx.beginPath();
    ctx.moveTo(splitX + slant, 0);
    ctx.lineTo(splitX - slant, height);
    ctx.stroke();
    ctx.restore();

    // Left / Right tags & auto-fitted headlines
    const textP = stageP(localTime, duration, 0.18, 0.52);
    const lcx = splitX * 0.48 - shiftOut * 0.5;
    const rcx = splitX + (width - splitX) * 0.52 + shiftOut * 0.5;
    const colW = width * 0.34;

    const lLayout = fitTextLayout(ctx, firstLabel, colW, 74, 42, 800, FONT_DISPLAY, 2);
    const rLayout = fitTextLayout(ctx, secondLabel, colW, 74, 42, 800, FONT_DISPLAY, 2);

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(textP) * 1.2) * (1 - exit * 0.85);
    ctx.font = `700 20px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('ÖNCE / ESKİ', lcx, cy - lLayout.lines.length * lLayout.lineHeight * 0.5 - 22);
    ctx.fillStyle = hexToRgba(accentInk, 0.85);
    ctx.fillText('SONRA / YENİ', rcx, cy - rLayout.lines.length * rLayout.lineHeight * 0.5 - 22);
    ctx.restore();

    ctx.font = `800 ${lLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    lLayout.lines.forEach((line, i) =>
      drawMaskedTextLine(ctx, line, lcx, cy - (lLayout.lines.length * lLayout.lineHeight) / 2 + i * lLayout.lineHeight, lLayout.lineHeight, textP, exit, 'center')
    );

    ctx.font = `800 ${rLayout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = accentInk;
    rLayout.lines.forEach((line, i) =>
      drawMaskedTextLine(ctx, line, rcx, cy - (rLayout.lines.length * rLayout.lineHeight) / 2 + i * rLayout.lineHeight, rLayout.lineHeight, stageP(localTime, duration, 0.24, 0.52), exit, 'center')
    );
  } else {
    // Portrait angled top/bottom split
    const slantY = 58;
    const splitY = cy + wave;
    const shiftOut = exit * 90;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, (splitY - slantY) * p - shiftOut);
    ctx.lineTo(0, (splitY + slantY) * p - shiftOut);
    ctx.closePath();
    ctx.fillStyle = palette.card;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, height - (height - (splitY + slantY)) * p + shiftOut);
    ctx.lineTo(width, height - (height - (splitY - slantY)) * p + shiftOut);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = palette.background;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(0, splitY + slantY);
    ctx.lineTo(width, splitY - slantY);
    ctx.stroke();

    const textP = stageP(localTime, duration, 0.18, 0.52);
    const colW = width - 132;
    const t1Layout = fitTextLayout(ctx, firstLabel, colW, 74, 42, 800, FONT_DISPLAY, 2);
    const t2Layout = fitTextLayout(ctx, secondLabel, colW, 74, 42, 800, FONT_DISPLAY, 2);

    ctx.save();
    ctx.globalAlpha = clamp(easeOutCubic(textP) * 1.2) * (1 - exit * 0.85);
    ctx.font = `700 21px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = palette.muted;
    ctx.fillText('ÖNCE / ESKİ', cx, splitY * 0.48 - 64);
    ctx.fillStyle = hexToRgba(accentInk, 0.85);
    ctx.fillText('SONRA / YENİ', cx, splitY + (height - safeBottom - splitY) * 0.48 - 64);
    ctx.restore();

    ctx.font = `800 ${t1Layout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    t1Layout.lines.forEach((line, i) =>
      drawMaskedTextLine(ctx, line, cx, splitY * 0.48 - (t1Layout.lines.length * t1Layout.lineHeight) / 2 + i * t1Layout.lineHeight, t1Layout.lineHeight, textP, exit, 'center')
    );

    ctx.font = `800 ${t2Layout.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = accentInk;
    t2Layout.lines.forEach((line, i) =>
      drawMaskedTextLine(ctx, line, cx, splitY + (height - safeBottom - splitY) * 0.48 - (t2Layout.lines.length * t2Layout.lineHeight) / 2 + i * t2Layout.lineHeight, t2Layout.lineHeight, stageP(localTime, duration, 0.24, 0.52), exit, 'center')
    );
  }

  // Central swap arrow emblem
  const badgeP = easeOutBackSoft(stageP(localTime, duration, 0.2, 0.46));
  const embX = isPortrait ? cx : cx + wave;
  const embY = isPortrait ? cy + wave : cy;
  ctx.save();
  ctx.translate(embX, embY);
  ctx.scale(badgeP * (1 + Math.sin(localTime * 3.5) * 0.05) * (1 - exit * 0.5), badgeP * (1 + Math.sin(localTime * 3.5) * 0.05) * (1 - exit * 0.5));
  ctx.fillStyle = palette.background;
  ctx.beginPath();
  ctx.arc(0, 0, isPortrait ? 48 : 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 4.5;
  ctx.stroke();

  ctx.font = `800 ${isPortrait ? 38 : 42}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(isPortrait ? '⇅' : '⇄', 0, 2);
  ctx.restore();

  // Optional calm subtitle pill at bottom safe area
  if (scene.subtitle.trim()) {
    const subP = stageP(localTime, duration, 0.38, 0.48);
    const subA = easeOutCubic(subP) * (1 - exit * 0.85);
    const sy = height - safeBottom - (isPortrait ? 116 : 96);
    ctx.save();
    ctx.globalAlpha = subA;
    ctx.font = `600 ${isPortrait ? 26 : 24}px ${FONT_BODY}`;
    const sw = Math.min(width - 120, ctx.measureText(scene.subtitle).width + 64);
    ctx.fillStyle = hexToRgba(palette.background, 0.9);
    drawRoundedRect(ctx, cx - sw / 2, sy, sw, 56, 28);
    ctx.fill();
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scene.subtitle, cx, sy + 29, sw - 36);
    ctx.restore();
  }
}

/* ============================================================================
 *  20. EN İYİ 5 VİTRİNİ — Ascending Podium Cascade & Crown Spotlight
 * ========================================================================== */
function titleTop5Showcase(scene: TitleScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait, phase } = sctx;
  const isLight = isLightPalette(palette.background);
  drawStudioBackground(sctx, 'grid');
  drawVignette(ctx, width, height, isLight, 0.34);

  const safeBottom = getWaveformSafeBottom(sctx);
  const cx = width / 2;
  const cy = (height - safeBottom) * 0.5;
  const exit = phase.exitEased;

  // Stage upward spotlight cone behind podium
  const spotP = easeOutCubic(stageP(localTime, duration, 0, 0.8));
  drawDepthPool(ctx, cx, cy - (isPortrait ? 180 : 120), isPortrait ? 480 : 620, palette.accent, (isLight ? 0.12 : 0.22) * spotP * (1 - exit * 0.5));
  drawAmbientParticles(ctx, width, height, palette.accent, palette.text, 18, localTime, spotP * (1 - exit * 0.5), 'rise');

  // Ascending 5-step podium layout (#5 .. #1 with #1 tallest at right or center crown)
  const pillW = isPortrait ? 128 : 162;
  const gap = isPortrait ? 16 : 26;
  const totalW = 5 * pillW + 4 * gap;
  const startX = cx - totalW / 2;
  const baseLineY = cy - (isPortrait ? 130 : 88);
  const order = [5, 4, 3, 2, 1];
  const heights = [64, 82, 102, 126, 158];
  // Cycle smoothly highlighting #5 -> #4 -> #3 -> #2 -> #1 (holding longer on #1)
  const cycleTick = Math.floor(localTime * 2.1) % 7;
  const activeRank = cycleTick >= 4 ? 1 : 5 - cycleTick;

  order.forEach((rank, i) => {
    const p = easeOutBackSoft(stageP(localTime, duration, 0.05 + i * 0.07, 0.5));
    const h = heights[i] * p * (1 - exit * 0.45);
    const x = startX + i * (pillW + gap);
    const y = baseLineY - h;
    const isLit = rank === activeRank;
    const isChampion = rank === 1;

    ctx.save();
    ctx.globalAlpha = clamp(p * 1.3) * (1 - exit * 0.82);

    if (isLit) {
      drawDepthPool(ctx, x + pillW / 2, y + h * 0.4, pillW * 0.95, palette.accent, 0.26);
    }

    // Pedestal body
    ctx.fillStyle = isLit ? palette.accent : palette.card;
    drawChamferRect(ctx, x, y, pillW, Math.max(12, h), 14);
    ctx.fill();
    ctx.strokeStyle = isLit ? palette.accent : isChampion ? hexToRgba(palette.accent, 0.58) : hexToRgba(palette.text, 0.16);
    ctx.lineWidth = isLit || isChampion ? 3 : 2;
    drawChamferRect(ctx, x, y, pillW, Math.max(12, h), 14);
    ctx.stroke();

    // Top sheen rim
    const ink = isLit ? getContrastText(palette.accent) : palette.text;
    ctx.fillStyle = hexToRgba(ink, isLit ? 0.28 : 0.12);
    ctx.fillRect(x + 14, y + 6, pillW - 28, 4);

    if (h > 42) {
      ctx.font = `800 ${isPortrait ? 30 : 34}px ${FONT_MONO}`;
      ctx.fillStyle = ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`#${rank}`, x + pillW / 2, y + Math.min(h * 0.5, 42));
    }

    // Hovering diamond crown above #1 pedestal
    if (isChampion && p > 0.35) {
      const crownY = y - 28 + Math.sin(localTime * 3.4) * 5;
      ctx.fillStyle = palette.accent;
      drawStarPolygon(ctx, x + pillW / 2, crownY, 15, 7, 4, -Math.PI / 2);
      ctx.fill();
    }
    ctx.restore();
  });

  // Crisp podium stage baseline
  const lineP = easeOutExpo(stageP(localTime, duration, 0.08, 0.56)) * (1 - exit * 0.7);
  ctx.fillStyle = hexToRgba(palette.accent, 0.65);
  drawRoundedRect(ctx, cx - (totalW * 0.54) * lineP, baseLineY + 6, totalW * 1.08 * lineP, 4, 2);
  ctx.fill();

  // Showcase Kicker flanked by fine rules
  const kickerText = (scene.kicker.trim() || 'EN İYİ 5 SIRALAMASI').toLocaleUpperCase('tr-TR');
  const kY = baseLineY + 46;
  const kp = easeOutCubic(stageP(localTime, duration, 0.2, 0.48));
  ctx.save();
  ctx.globalAlpha = kp * (1 - exit * 0.85);
  ctx.font = `700 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
  const kw = Math.min(totalW, ctx.measureText(kickerText).width + 32);
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(kickerText, cx, kY, totalW);
  const wLen = Math.max(24, (isPortrait ? 120 : 180) * kp);
  ctx.strokeStyle = hexToRgba(palette.accent, 0.5);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - kw / 2 - 12 - wLen, kY);
  ctx.lineTo(cx - kw / 2 - 12, kY);
  ctx.moveTo(cx + kw / 2 + 12, kY);
  ctx.lineTo(cx + kw / 2 + 12 + wLen, kY);
  ctx.stroke();
  ctx.restore();

  // Hero showcase title
  const maxW = isPortrait ? width - 116 : 1240;
  const layout = fitTextLayout(
    ctx,
    scene.title,
    maxW,
    isPortrait ? 82 : 102,
    isPortrait ? 46 : 54,
    800,
    FONT_DISPLAY,
    2
  );
  const titleTop = kY + 34;
  ctx.save();
  ctx.font = `800 ${layout.fontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  ctx.shadowColor = isLight ? 'rgba(15,23,42,0.12)' : 'rgba(0,0,0,0.46)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;
  layout.lines.forEach((line, i) => {
    drawMaskedTextLine(
      ctx,
      line,
      cx,
      titleTop + i * layout.lineHeight,
      layout.lineHeight,
      stageP(localTime, duration, 0.24 + i * 0.09, 0.52),
      exit,
      'center'
    );
  });
  ctx.restore();

  drawSubtitleBlock(
    ctx,
    scene.subtitle,
    cx,
    titleTop + layout.lines.length * layout.lineHeight + 24,
    maxW * 0.88,
    isPortrait ? 31 : 28,
    palette.muted,
    stageP(localTime, duration, 0.38, 0.5),
    exit,
    'center'
  );
}
