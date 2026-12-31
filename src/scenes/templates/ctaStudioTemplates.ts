import { CtaScene } from '../../types';
import { getContrastText, hexToRgba } from '../../engine/canvasHelpers';
import { clamp, progress } from '../../engine/easing';
import { FONT_BODY, FONT_DISPLAY, FONT_MONO, SceneRenderContext } from '../common';
import { getCtaFieldValue } from '../ctaTemplateFields';
import {
  drawAvatarEmblem,
  drawBellVector,
  drawCornerTicks,
  drawCtaAtmosphere,
  drawCtaSurface,
  drawFittedLines,
  drawGlowingCtaButton,
  drawPill,
  drawSafeRoundRect,
  drawSparkle,
  drawThumbsUpVector,
  easeOutBack,
  easeOutQuint,
  fitTextLayout,
  getCtaAnimState,
  getSemanticColors,
  mixHex,
  safeArcRadius,
  safeUpperTr,
} from './ctaTemplates';

/* ============================================================================
 *  CTA STUDIO TEMPLATES (IDs 31–40)
 *  10 distinct editorial, kinetic, broadcast & minimal cinematic outros
 * ========================================================================== */

function drawHeartVector(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, size * 0.42);
  ctx.bezierCurveTo(-size * 0.56, size * 0.08, -size * 0.56, -size * 0.44, 0, -size * 0.14);
  ctx.bezierCurveTo(size * 0.56, -size * 0.44, size * 0.56, size * 0.08, 0, size * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBookmarkVector(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = hexToRgba(color, 0.24);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.6, size * 0.1);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-size * 0.34, -size * 0.44);
  ctx.lineTo(size * 0.34, -size * 0.44);
  ctx.lineTo(size * 0.34, size * 0.44);
  ctx.lineTo(0, size * 0.18);
  ctx.lineTo(-size * 0.34, size * 0.44);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawShareVector(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.8, size * 0.1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-size * 0.26, 0);
  ctx.lineTo(size * 0.28, -size * 0.28);
  ctx.moveTo(-size * 0.26, 0);
  ctx.lineTo(size * 0.28, size * 0.28);
  ctx.stroke();
  const pts = [
    [-size * 0.28, 0],
    [size * 0.28, -size * 0.28],
    [size * 0.28, size * 0.28],
  ];
  pts.forEach(([px, py]) => {
    ctx.beginPath();
    ctx.arc(px, py, safeArcRadius(size * 0.14), 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  });
  ctx.restore();
}

function drawTrophyVector(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = hexToRgba(color, 0.24);
  ctx.lineWidth = Math.max(3, size * 0.08);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Cup
  ctx.beginPath();
  ctx.moveTo(-size * 0.34, -size * 0.36);
  ctx.lineTo(size * 0.34, -size * 0.36);
  ctx.lineTo(size * 0.24, size * 0.04);
  ctx.quadraticCurveTo(0, size * 0.26, -size * 0.24, size * 0.04);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Handles
  ctx.beginPath();
  ctx.arc(-size * 0.34, -size * 0.18, safeArcRadius(size * 0.14), Math.PI * 0.5, Math.PI * 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(size * 0.34, -size * 0.18, safeArcRadius(size * 0.14), -Math.PI * 0.5, Math.PI * 0.5);
  ctx.stroke();
  // Stem & base
  ctx.beginPath();
  ctx.moveTo(0, size * 0.16);
  ctx.lineTo(0, size * 0.36);
  ctx.moveTo(-size * 0.24, size * 0.38);
  ctx.lineTo(size * 0.24, size * 0.38);
  ctx.stroke();
  ctx.restore();
}

export function renderCtaStudioTemplate(
  scene: CtaScene,
  sctx: SceneRenderContext,
  id: number
): void {
  switch (id) {
    case 31:
      ctaCinemaFrameOutro(scene, sctx);
      break;
    case 32:
      ctaGiantTypographyOutro(scene, sctx);
      break;
    case 33:
      ctaCountdownDialOutro(scene, sctx);
      break;
    case 34:
      ctaThankYouWall(scene, sctx);
      break;
    case 35:
      ctaSaveShareStrip(scene, sctx);
      break;
    case 36:
      ctaSeriesTrackerOutro(scene, sctx);
      break;
    case 37:
      ctaLiveScheduleCard(scene, sctx);
      break;
    case 38:
      ctaRecapFinalCall(scene, sctx);
      break;
    case 39:
      ctaAchievementUnlockedOutro(scene, sctx);
      break;
    case 40:
      ctaMinimalCinemaFade(scene, sctx);
      break;
  }
}

/* ============================================================================
 *  31. KÖŞE ÇERÇEVELİ FİLM ÇIKIŞI — 35mm viewfinder brackets + letterbox bars
 * ========================================================================== */
function ctaCinemaFrameOutro(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal', palette.accent);

  const timecode = getCtaFieldValue(scene, 'timecode').trim();
  const tag = getCtaFieldValue(scene, 'tag').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;

  // Cinematic letterbox bars sliding in smoothly
  const barH = (isPortrait ? height * 0.08 : height * 0.095) * st.enterP;
  ctx.fillStyle = st.isLight ? mixHex(palette.text, '#000000', 0.25) : '#030508';
  ctx.fillRect(0, 0, width, barH);
  ctx.fillRect(0, height - barH, width, barH);

  // Expanding viewfinder corner frame
  const insetX = (isPortrait ? 56 : 96) + (1 - st.enterP) * 70;
  const insetY = barH + (isPortrait ? 52 : 46) + (1 - st.enterP) * 40;
  const fw = width - insetX * 2;
  const fh = height - barH - st.safeMarginBottom * 0.35 - insetY - 36;
  drawCornerTicks(ctx, insetX, insetY, fw, fh, isPortrait ? 44 : 52, palette.accent, 3.6);

  if (timecode) {
    ctx.font = `700 ${isPortrait ? 19 : 17}px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(timecode, insetX + 26, insetY + 34, fw * 0.45);
  }
  if (tag) {
    const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(st.holdT * 4.2));
    ctx.beginPath();
    ctx.arc(insetX + fw - 34, insetY + 34, safeArcRadius(7), 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(palette.accent, pulse);
    ctx.fill();
    ctx.font = `700 ${isPortrait ? 19 : 17}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, insetX + fw - 52, insetY + 34, fw * 0.42);
  }

  const centerY = insetY + fh * 0.48 + st.exitLift;
  if (title) {
    const tL = fitTextLayout(ctx, safeUpperTr(title), fw - 80, isPortrait ? 86 : 108, 36, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, width / 2, centerY - 26, 'center', 'middle');
  }

  // Center expanding hairline rule
  const ruleW = Math.min(360, fw * 0.5) * st.enterP;
  ctx.fillStyle = palette.accent;
  ctx.fillRect(width / 2 - ruleW / 2, centerY + (isPortrait ? 66 : 64), ruleW, 3);

  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, fw - 100, isPortrait ? 32 : 28, 18, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, width / 2, centerY + (isPortrait ? 128 : 122), 'center', 'middle');
  }

  if (channelName || handle) {
    ctx.font = `700 ${isPortrait ? 21 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText([safeUpperTr(channelName), handle].filter(Boolean).join('   •   '), width / 2, insetY + fh - 34, fw - 60);
  }

  ctx.restore();
}

/* ============================================================================
 *  32. DEV TİPOGRAFİ KAPANIŞ — Solid + outlined oversized kinetic wordmark
 * ========================================================================== */
function ctaGiantTypographyOutro(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'radial', palette.accent);

  const line1 = safeUpperTr(getCtaFieldValue(scene, 'line1').trim());
  const line2 = safeUpperTr(getCtaFieldValue(scene, 'line2').trim());
  const title = getCtaFieldValue(scene, 'title').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.48 + st.exitLift;
  const maxW = width * 0.9;

  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const drift1 = (1 - st.enterP) * -140 + Math.sin(st.holdT * 0.9) * 10;
  const drift2 = (1 - st.enterP) * 140 - Math.sin(st.holdT * 0.9) * 10;

  if (line1) {
    const l1 = fitTextLayout(ctx, line1, maxW, isPortrait ? 132 : 168, 44, { maxLines: 1, weight: 900 });
    ctx.font = l1.font;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(l1.lines[0] || line1, drift1, isPortrait ? -180 : -160);
  }

  if (line2) {
    const l2 = fitTextLayout(ctx, line2, maxW, isPortrait ? 120 : 158, 40, { maxLines: 1, weight: 900 });
    ctx.font = l2.font;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = isPortrait ? 3.2 : 4;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText(l2.lines[0] || line2, drift2, isPortrait ? -56 : -14);
  }

  // Sweeping accent underline
  const barW = maxW * 0.56 * st.enterP;
  drawSafeRoundRect(ctx, -barW / 2, isPortrait ? 30 : 78, barW, 8, 4);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  if (title) {
    const tL = fitTextLayout(ctx, title, maxW * 0.86, isPortrait ? 44 : 40, 22, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, isPortrait ? 110 : 148, 'center', 'middle');
  }

  const ctaY = isPortrait ? 236 : 244;
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, handle && !isPortrait ? -110 : 0, ctaY, {
      height: isPortrait ? 74 : 66,
      fontSize: isPortrait ? 25 : 23,
      maxWidth: 340,
    });
  }
  if (handle) {
    ctx.font = `700 ${isPortrait ? 22 : 21}px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = buttonText && !isPortrait ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(handle, buttonText && !isPortrait ? 86 : 0, isPortrait && buttonText ? ctaY + 68 : ctaY, 340);
  }

  ctx.restore();
}

/* ============================================================================
 *  33. GERİ SAYIM SAYACI FİNALİ — Radial countdown ring synced to localTime
 * ========================================================================== */
function ctaCountdownDialOutro(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid', sem.cyan);

  const rawStartNum = parseFloat(getCtaFieldValue(scene, 'countdownStart'));
  const hasStartNum = Number.isFinite(rawStartNum) && rawStartNum >= 2;
  const startNum = hasStartNum ? Math.max(2, Math.min(10, Math.round(rawStartNum))) : 0;
  const badge = getCtaFieldValue(scene, 'badge').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();

  const p = clamp(localTime / Math.max(0.8, duration));
  const currentNum = hasStartNum ? Math.max(1, Math.ceil(startNum * (1 - p))) : 0;
  const dialCx = isPortrait ? 0 : -Math.min(380, width * 0.24);
  const dialCy = isPortrait ? -180 : 0;
  const dialR = safeArcRadius(isPortrait ? 132 : 148);

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  ctx.translate(width / 2, 48 + usableH * 0.49 + st.exitLift);
  ctx.scale(st.exitScale, st.exitScale);

  // Outer dashed rotating ring
  ctx.save();
  ctx.translate(dialCx, dialCy);
  ctx.rotate(st.holdT * 0.45);
  ctx.setLineDash([12, 16]);
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(dialR + 24), 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(sem.cyan, 0.42);
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Dial background & progress arc
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, dialR, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(palette.card, 0.85);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.text, 0.12);
  ctx.lineWidth = 18;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(dialCx, dialCy, dialR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - p));
  ctx.strokeStyle = sem.cyan;
  ctx.lineWidth = 18;
  ctx.lineCap = 'round';
  ctx.shadowColor = hexToRgba(sem.cyan, 0.55);
  ctx.shadowBlur = 20;
  ctx.stroke();
  ctx.shadowBlur = 0;

  if (hasStartNum) {
    ctx.font = `900 ${isPortrait ? 108 : 118}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(currentNum).padStart(2, '0'), dialCx, dialCy + 4);
  }

  // Text column
  const tx = isPortrait ? 0 : dialCx + dialR + 96;
  const tw = isPortrait ? width * 0.86 : width * 0.46;
  const align: CanvasTextAlign = isPortrait ? 'center' : 'left';
  const baseY = isPortrait ? 78 : -110;

  if (badge) {
    drawPill(ctx, badge, tx, baseY, tw, sem.cyan, palette, {
      align,
      mono: true,
      dot: true,
      fontSize: isPortrait ? 17 : 15,
    });
  }
  if (title) {
    const tL = fitTextLayout(ctx, title, tw, isPortrait ? 58 : 56, 28, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, tx, baseY + (isPortrait ? 92 : 96), align, 'middle');
  }
  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, tw, isPortrait ? 28 : 26, 18, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, tx, baseY + (isPortrait ? 184 : 186), align, 'middle');
  }
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, isPortrait ? 0 : tx + Math.min(tw * 0.36, 175), baseY + (isPortrait ? 276 : 272), {
      color: sem.cyan,
      height: isPortrait ? 72 : 66,
      fontSize: isPortrait ? 24 : 22,
      maxWidth: 340,
    });
  }
  if (channelName && !isPortrait) {
    ctx.font = `700 20px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(channelName, tx, baseY + 340, tw);
  }

  ctx.restore();
}

/* ============================================================================
 *  34. İZLEYİCİ TEŞEKKÜR DUVARI — Staggered floating supporter chips + heart
 * ========================================================================== */
function ctaThankYouWall(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'radial', sem.crimson);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const chips = [
    getCtaFieldValue(scene, 'chip1').trim(),
    getCtaFieldValue(scene, 'chip2').trim(),
    getCtaFieldValue(scene, 'chip3').trim(),
  ].filter(Boolean);
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  ctx.translate(width / 2, 48 + usableH * 0.49 + st.exitLift);
  ctx.scale(st.exitScale, st.exitScale);

  const wrapW = isPortrait ? width * 0.88 : Math.min(1300, width * 0.84);
  const heartBeat = 1 + Math.pow(Math.max(0, Math.sin(st.holdT * 3.2)), 4) * 0.14;
  ctx.save();
  ctx.translate(0, isPortrait ? -usableH * 0.34 : -usableH * 0.3);
  ctx.scale(heartBeat, heartBeat);
  drawHeartVector(ctx, 0, 0, isPortrait ? 66 : 62, sem.crimson);
  ctx.restore();
  drawSparkle(ctx, -64, isPortrait ? -usableH * 0.36 : -usableH * 0.32, 16, sem.gold, st.holdT * 0.8, 0.8);
  drawSparkle(ctx, 64, isPortrait ? -usableH * 0.32 : -usableH * 0.28, 13, palette.accent, -st.holdT * 0.9, 0.8);

  if (badge) {
    drawPill(ctx, badge, 0, isPortrait ? -usableH * 0.23 : -usableH * 0.19, wrapW, sem.crimson, palette, {
      mono: true,
      fontSize: isPortrait ? 17 : 15,
    });
  }
  if (title) {
    const tL = fitTextLayout(ctx, title, wrapW, isPortrait ? 58 : 62, 28, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, isPortrait ? -usableH * 0.12 : -usableH * 0.06, 'center', 'middle');
  }

  // 3 floating community shoutout cards
  const chipCols = [palette.accent, sem.crimson, sem.emerald];
  chips.forEach((chip, i) => {
    const bob = Math.sin(st.holdT * 2.1 + i * 1.4) * 8;
    const cp = easeOutBack(progress(sctx.localTime, 0.16 + i * 0.12, 0.68 + i * 0.12), 1.3);
    const col = chipCols[i % chipCols.length];

    if (isPortrait) {
      const cw = wrapW * 0.88;
      const cy = 22 + i * 96 + bob;
      ctx.save();
      ctx.translate(0, cy + (1 - cp) * 32);
      ctx.globalAlpha *= clamp(cp * 1.2);
      drawCtaSurface(ctx, -cw / 2, -36, cw, 72, 36, palette, {
        tintColor: col,
        tintAlpha: 0.1,
        borderColor: col,
        borderAlpha: 0.5,
        borderWidth: 2,
      });
      ctx.font = `800 28px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(chip, 0, 1, cw - 48);
      ctx.restore();
    } else {
      const gap = 28;
      const cw = (wrapW - gap * 2) / Math.max(1, chips.length);
      const cx = -wrapW / 2 + i * (cw + gap) + cw / 2;
      ctx.save();
      ctx.translate(cx, 96 + bob + (1 - cp) * 36);
      ctx.globalAlpha *= clamp(cp * 1.2);
      drawCtaSurface(ctx, -cw / 2, -46, cw, 92, 26, palette, {
        tintColor: col,
        tintAlpha: 0.1,
        borderColor: col,
        borderAlpha: 0.5,
        borderWidth: 2,
      });
      const cL = fitTextLayout(ctx, chip, cw - 40, 28, 18, { maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, cL, 0, 0, 'center', 'middle');
      ctx.restore();
    }
  });

  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, wrapW, isPortrait ? 28 : 25, 18, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, 0, isPortrait ? 316 : 210, 'center', 'middle');
  }
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, 0, isPortrait ? usableH * 0.36 : usableH * 0.36, {
      color: sem.crimson,
      height: isPortrait ? 72 : 64,
      fontSize: isPortrait ? 24 : 22,
      maxWidth: 340,
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  35. KAYDET & PAYLAŞ ŞERİDİ — 3 sequential glowing action icons strip
 * ========================================================================== */
function ctaSaveShareStrip(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid', palette.accent);

  const title = getCtaFieldValue(scene, 'title').trim();
  const action1 = getCtaFieldValue(scene, 'action1').trim();
  const action2 = getCtaFieldValue(scene, 'action2').trim();
  const action3 = getCtaFieldValue(scene, 'action3').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  const actions = [
    { label: action1, color: sem.emerald, kind: 0 },
    { label: action2, color: sem.gold, kind: 1 },
    { label: action3, color: sem.cyan, kind: 2 },
  ].filter((a) => a.label);

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  ctx.translate(width / 2, 48 + usableH * 0.49 + st.exitLift);
  ctx.scale(st.exitScale, st.exitScale);

  const wrapW = isPortrait ? width * 0.88 : Math.min(1260, width * 0.82);

  if (title) {
    const tL = fitTextLayout(ctx, title, wrapW, isPortrait ? 56 : 56, 26, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, isPortrait ? -usableH * 0.3 : -usableH * 0.28, 'center', 'middle');
  }

  // Action Icon Strip
  const activeIdx = Math.floor(st.holdT * 1.45) % Math.max(1, actions.length);
  const count = Math.max(1, actions.length);
  const gap = isPortrait ? 20 : 36;
  const boxW = (wrapW - gap * (count - 1)) / count;
  const boxH = isPortrait ? 210 : 210;

  actions.forEach((act, i) => {
    const ap = easeOutBack(progress(localTime, 0.1 + i * 0.12, 0.56 + i * 0.12), 1.35);
    const isLit = i === activeIdx;
    const x = -wrapW / 2 + i * (boxW + gap);
    const y = -boxH / 2 + (isPortrait ? -40 : 0) + (1 - ap) * 38;

    ctx.save();
    ctx.translate(x + boxW / 2, y + boxH / 2);
    const sc = isLit ? 1.045 : 1;
    ctx.scale(sc, sc);
    ctx.globalAlpha *= clamp(ap * 1.2);

    drawCtaSurface(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 30, palette, {
      tintColor: act.color,
      tintAlpha: isLit ? 0.16 : 0.05,
      borderColor: act.color,
      borderAlpha: isLit ? 0.85 : 0.32,
      borderWidth: isLit ? 3 : 1.8,
      elevation: isLit ? 1.6 : 1,
    });

    if (act.kind === 0) drawThumbsUpVector(ctx, 0, -24, 62, act.color);
    else if (act.kind === 1) drawBookmarkVector(ctx, 0, -24, 62, act.color);
    else drawShareVector(ctx, 0, -24, 62, act.color);

    const aL = fitTextLayout(ctx, act.label, boxW - 28, isPortrait ? 28 : 30, 17, { maxLines: 1 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, aL, 0, 56, 'center', 'middle');
    ctx.restore();
  });

  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, wrapW, isPortrait ? 28 : 25, 18, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, 0, isPortrait ? 138 : 168, 'center', 'middle');
  }

  const ctaY = isPortrait ? usableH * 0.3 : usableH * 0.34;
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, handle && !isPortrait ? -104 : 0, ctaY, {
      height: isPortrait ? 72 : 64,
      fontSize: isPortrait ? 24 : 22,
      maxWidth: 320,
    });
  }
  if (handle) {
    ctx.font = `700 21px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = buttonText && !isPortrait ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(handle, buttonText && !isPortrait ? 80 : 0, isPortrait && buttonText ? ctaY + 66 : ctaY, 320);
  }

  ctx.restore();
}

/* ============================================================================
 *  36. SERİ TAKİP KARTI — Playlist chapter dots & next episode teaser
 * ========================================================================== */
function ctaSeriesTrackerOutro(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'radial', palette.accent);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const rawEpCur = parseFloat(getCtaFieldValue(scene, 'epCurrent'));
  const rawEpTot = parseFloat(getCtaFieldValue(scene, 'epTotal'));
  const hasEpisodeNumbers = Number.isFinite(rawEpCur) && rawEpCur >= 1 && Number.isFinite(rawEpTot) && rawEpTot >= 1;
  const epCur = hasEpisodeNumbers ? Math.max(1, Math.min(8, Math.round(rawEpCur))) : 0;
  const epTot = hasEpisodeNumbers ? Math.max(epCur, Math.min(8, Math.round(rawEpTot))) : 0;
  const title = getCtaFieldValue(scene, 'title').trim();
  const nextTitle = getCtaFieldValue(scene, 'nextTitle').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  ctx.translate(width / 2, 48 + usableH * 0.49 + st.exitLift);
  ctx.scale(st.exitScale, st.exitScale);

  const cardW = isPortrait ? width * 0.88 : Math.min(1220, width * 0.8);
  const cardH = isPortrait ? Math.min(760, usableH * 0.68) : Math.min(480, usableH * 0.68);
  drawCtaSurface(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 34, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.08,
    borderColor: palette.accent,
    borderAlpha: 0.48,
    borderWidth: 2.2,
    elevation: 1.5,
  });

  if (badge) {
    const pillText = hasEpisodeNumbers ? `${badge} • ${epCur}/${epTot}` : badge;
    drawPill(ctx, pillText, 0, -cardH / 2 + 50, cardW - 80, palette.accent, palette, {
      mono: true,
      dot: true,
      fontSize: isPortrait ? 17 : 15,
    });
  }
  if (title) {
    const tL = fitTextLayout(ctx, title, cardW - 96, isPortrait ? 54 : 52, 26, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, -cardH / 2 + (isPortrait ? 148 : 132), 'center', 'middle');
  }

  // Horizontal episode tracker dots connected by rail (only when explicit series counts exist)
  if (hasEpisodeNumbers) {
    const railW = cardW - (isPortrait ? 140 : 220);
    const railY = isPortrait ? -28 : -8;
    ctx.fillStyle = hexToRgba(palette.text, 0.14);
    drawSafeRoundRect(ctx, -railW / 2, railY - 4, railW, 8, 4);
    ctx.fill();
    const activeFrac = epTot === 1 ? 1 : (epCur - 1) / (epTot - 1);
    ctx.fillStyle = palette.accent;
    drawSafeRoundRect(ctx, -railW / 2, railY - 4, Math.max(8, railW * activeFrac * st.enterP), 8, 4);
    ctx.fill();

    for (let i = 0; i < epTot; i++) {
      const frac = epTot === 1 ? 0.5 : i / (epTot - 1);
      const dx = -railW / 2 + railW * frac;
      const isDone = i < epCur;
      const isNext = i === epCur;
      const dr = safeArcRadius(isNext ? 28 : 22);
      ctx.beginPath();
      ctx.arc(dx, railY, dr, 0, Math.PI * 2);
      ctx.fillStyle = isDone ? palette.accent : isNext ? mixHex(palette.accent, palette.card, 0.7) : palette.card;
      ctx.fill();
      ctx.strokeStyle = isDone || isNext ? palette.accent : hexToRgba(palette.text, 0.3);
      ctx.lineWidth = isNext ? 3.5 : 2;
      ctx.stroke();

      ctx.font = `900 18px ${FONT_MONO}`;
      ctx.fillStyle = isDone ? getContrastText(palette.accent) : palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1).padStart(2, '0'), dx, railY + 1);
    }
  }

  // Next Episode Teaser Strip
  if (nextTitle) {
    const stripW = cardW - 100;
    const stripY = isPortrait ? 92 : 84;
    drawSafeRoundRect(ctx, -stripW / 2, stripY - 42, stripW, 84, 20);
    ctx.fillStyle = hexToRgba(palette.accent, 0.14);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.48);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    const ntL = fitTextLayout(ctx, nextTitle, stripW - 60, isPortrait ? 30 : 28, 18, { maxLines: 1 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, ntL, 0, stripY, 'center', 'middle');
  }

  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, cardW - 110, isPortrait ? 26 : 23, 17, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, 0, cardH / 2 - (isPortrait ? 148 : 118), 'center', 'middle');
  }
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, 0, cardH / 2 - (isPortrait ? 68 : 54), {
      height: isPortrait ? 70 : 62,
      fontSize: isPortrait ? 24 : 22,
      maxWidth: 360,
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  37. CANLI YAYIN & TAKVİM — Broadcast schedule card with pulsing live dot
 * ========================================================================== */
function ctaLiveScheduleCard(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid', sem.crimson);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const dayTime = getCtaFieldValue(scene, 'dayTime').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  const pulse = 0.5 + 0.5 * Math.sin(st.holdT * 5.2);

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  ctx.translate(width / 2, 48 + usableH * 0.49 + st.exitLift);
  ctx.scale(st.exitScale, st.exitScale);

  const cardW = isPortrait ? width * 0.88 : Math.min(1260, width * 0.82);
  const cardH = isPortrait ? Math.min(720, usableH * 0.64) : Math.min(430, usableH * 0.62);

  drawCtaSurface(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 32, palette, {
    tintColor: sem.crimson,
    tintAlpha: 0.08,
    borderColor: sem.crimson,
    borderAlpha: 0.52,
    borderWidth: 2.4,
    elevation: 1.5,
  });

  // Top broadcast header strip
  const hdrY = -cardH / 2 + 54;
  ctx.beginPath();
  ctx.arc(-cardW / 2 + 48, hdrY, safeArcRadius(10 + pulse * 3), 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(sem.crimson, 0.25);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-cardW / 2 + 48, hdrY, safeArcRadius(8), 0, Math.PI * 2);
  ctx.fillStyle = sem.crimson;
  ctx.fill();

  if (badge) {
    ctx.font = `900 ${isPortrait ? 20 : 18}px ${FONT_MONO}`;
    ctx.fillStyle = sem.crimson;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(safeUpperTr(badge), -cardW / 2 + 70, hdrY, cardW * 0.45);
  }
  if (dayTime) {
    drawPill(ctx, dayTime, cardW / 2 - 36, hdrY, cardW * 0.5, palette.accent, palette, {
      align: 'right',
      mono: true,
      fontSize: isPortrait ? 16 : 15,
      height: 36,
    });
  }

  // Divider hairline
  ctx.fillStyle = hexToRgba(palette.text, 0.12);
  ctx.fillRect(-cardW / 2 + 36, hdrY + 34, cardW - 72, 2);

  if (title) {
    const tL = fitTextLayout(ctx, title, cardW - 104, isPortrait ? 58 : 56, 28, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, isPortrait ? -56 : -26, 'center', 'middle');
  }
  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, cardW - 120, isPortrait ? 30 : 26, 18, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, 0, isPortrait ? 64 : 58, 'center', 'middle');
  }

  // Bottom reminder row
  const botY = cardH / 2 - (isPortrait ? 92 : 64);
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, channelName && !isPortrait ? -42 : 0, botY, {
      color: sem.crimson,
      height: isPortrait ? 72 : 62,
      fontSize: isPortrait ? 24 : 22,
      maxWidth: 340,
    });
  }
  drawBellVector(ctx, isPortrait ? cardW * 0.34 : 184, botY, 34, sem.gold, Math.sin(st.holdT * 4) * 0.16, 0.5 * pulse);
  if (channelName && !isPortrait) {
    ctx.font = `700 20px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(channelName, -cardW / 2 + 44, botY, 260);
  }

  ctx.restore();
}

/* ============================================================================
 *  38. KISA ÖZET + SON ÇAĞRI — Numbered recap column + right CTA panel
 * ========================================================================== */
function ctaRecapFinalCall(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal', palette.accent);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const points = [
    getCtaFieldValue(scene, 'point1').trim(),
    getCtaFieldValue(scene, 'point2').trim(),
    getCtaFieldValue(scene, 'point3').trim(),
  ].filter(Boolean);
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  ctx.translate(width / 2, 48 + usableH * 0.49 + st.exitLift);
  ctx.scale(st.exitScale, st.exitScale);

  const wrapW = isPortrait ? width * 0.88 : Math.min(1340, width * 0.84);

  if (isPortrait) {
    if (badge) {
      drawPill(ctx, badge, 0, -usableH * 0.35, wrapW, palette.accent, palette, { mono: true, dot: true, fontSize: 17 });
    }
    if (title) {
      const tL = fitTextLayout(ctx, title, wrapW, 54, 28, { maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, tL, 0, -usableH * 0.25, 'center', 'middle');
    }
    points.forEach((pt, i) => {
      const pp = easeOutQuint(progress(localTime, 0.14 + i * 0.14, 0.65 + i * 0.14));
      const py = -usableH * 0.12 + i * 116;
      ctx.save();
      ctx.translate((1 - pp) * -36, py);
      ctx.globalAlpha *= clamp(pp * 1.2);
      drawCtaSurface(ctx, -wrapW / 2, -44, wrapW, 88, 22, palette, {
        borderColor: palette.accent,
        borderAlpha: 0.36,
      });
      ctx.font = `900 28px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`0${i + 1}`, -wrapW / 2 + 28, 0);
      const pL = fitTextLayout(ctx, pt, wrapW - 116, 26, 17, { weight: 600, family: FONT_BODY, maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, pL, -wrapW / 2 + 90, 0, 'left', 'middle');
      ctx.restore();
    });

    drawSafeRoundRect(ctx, -wrapW / 2, usableH * 0.22, wrapW, 3, 2);
    ctx.fillStyle = hexToRgba(palette.accent, 0.5);
    ctx.fill();
    if (channelName) {
      ctx.font = `800 32px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(channelName, 0, usableH * 0.28, wrapW);
    }
    if (buttonText) {
      drawGlowingCtaButton(sctx, buttonText, 0, usableH * 0.37, { height: 72, fontSize: 24, maxWidth: 360 });
    }
  } else {
    const leftW = wrapW * 0.58;
    const rightX = -wrapW / 2 + leftW + 76;
    const rightW = wrapW - leftW - 76;

    if (badge) {
      drawPill(ctx, badge, -wrapW / 2, -206, leftW, palette.accent, palette, { align: 'left', mono: true, dot: true, fontSize: 15 });
    }
    if (title) {
      const tL = fitTextLayout(ctx, title, leftW, 56, 28, { maxLines: 1 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, tL, -wrapW / 2, -132, 'left', 'middle');
    }
    points.forEach((pt, i) => {
      const pp = easeOutQuint(progress(localTime, 0.14 + i * 0.14, 0.65 + i * 0.14));
      const py = -34 + i * 96;
      ctx.save();
      ctx.translate(-wrapW / 2 + (1 - pp) * -36, py);
      ctx.globalAlpha *= clamp(pp * 1.2);
      drawCtaSurface(ctx, 0, -36, leftW, 72, 20, palette, {
        borderColor: palette.accent,
        borderAlpha: 0.34,
      });
      ctx.font = `900 28px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`0${i + 1}`, 24, 1);
      const pL = fitTextLayout(ctx, pt, leftW - 108, 26, 17, { weight: 600, family: FONT_BODY, maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, pL, 84, 0, 'left', 'middle');
      ctx.restore();
    });

    // Vertical divider
    drawSafeRoundRect(ctx, -wrapW / 2 + leftW + 36, -210 * st.enterP, 4, 420 * st.enterP, 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();

    const rCx = rightX + rightW / 2;
    drawAvatarEmblem(ctx, rCx, -82, 62, channelName || title, palette, { verified: true, ringProgress: st.enterP });
    if (channelName) {
      const chL = fitTextLayout(ctx, channelName, rightW, 42, 24, { maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, chL, rCx, 36, 'center', 'middle');
    }
    if (buttonText) {
      drawGlowingCtaButton(sctx, buttonText, rCx, 134, { maxWidth: rightW, height: 68, fontSize: 23 });
    }
  }

  ctx.restore();
}

/* ============================================================================
 *  39. BAŞARIM AÇILDI FİNALİ — Console-style trophy unlock toast banner
 * ========================================================================== */
function ctaAchievementUnlockedOutro(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid', sem.gold);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const rarity = getCtaFieldValue(scene, 'rarity').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const rawXpPct = parseFloat(getCtaFieldValue(scene, 'xpPct'));
  const xpPct = Number.isFinite(rawXpPct) ? Math.max(0, Math.min(100, rawXpPct)) : 0;
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  const xpFill = (xpPct / 100) * easeOutQuint(progress(localTime, 0.25, 1.1));
  const pop = easeOutBack(st.enterP, 1.45);

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  ctx.translate(width / 2, 48 + usableH * 0.49 + st.exitLift);
  ctx.scale(st.exitScale * pop, st.exitScale * pop);

  const cardW = isPortrait ? width * 0.88 : Math.min(1260, width * 0.82);
  const cardH = isPortrait ? Math.min(720, usableH * 0.66) : Math.min(390, usableH * 0.56);

  drawCtaSurface(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 36, palette, {
    tintColor: sem.gold,
    tintAlpha: 0.1,
    borderColor: sem.gold,
    borderAlpha: 0.72,
    borderWidth: 2.8,
    elevation: 1.8,
  });

  // Trophy shield crest
  const tx = isPortrait ? 0 : -cardW / 2 + 168;
  const ty = isPortrait ? -cardH * 0.22 : 0;
  const sr = safeArcRadius(isPortrait ? 92 : 98);
  ctx.save();
  ctx.translate(tx, ty);
  ctx.beginPath();
  ctx.arc(0, 0, sr, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(sem.gold, 0.18);
  ctx.fill();
  ctx.strokeStyle = sem.gold;
  ctx.lineWidth = 4;
  ctx.stroke();
  drawTrophyVector(ctx, 0, 4, sr * 1.1, sem.gold);
  drawSparkle(ctx, -sr * 0.82, -sr * 0.64, 18, sem.gold, st.holdT, 0.9);
  drawSparkle(ctx, sr * 0.88, -sr * 0.46, 14, '#FFFFFF', -st.holdT * 1.1, 0.85);
  ctx.restore();

  const ix = isPortrait ? 0 : -cardW / 2 + 318;
  const iw = isPortrait ? cardW - 96 : cardW - 376;
  const align: CanvasTextAlign = isPortrait ? 'center' : 'left';
  const topY = isPortrait ? -18 : -cardH * 0.28;

  if (badge) {
    drawPill(ctx, badge, isPortrait ? -68 : ix, topY, iw, sem.gold, palette, {
      align: isPortrait ? 'center' : 'left',
      mono: true,
      fontSize: isPortrait ? 16 : 15,
      height: 34,
    });
  }
  if (rarity) {
    drawPill(ctx, rarity, isPortrait ? 104 : ix + iw, topY, 160, sem.emerald, palette, {
      align: isPortrait ? 'center' : 'right',
      filled: true,
      mono: true,
      fontSize: isPortrait ? 15 : 14,
      height: 32,
    });
  }
  if (title) {
    const tL = fitTextLayout(ctx, title, iw, isPortrait ? 52 : 50, 26, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, ix, topY + (isPortrait ? 88 : 80), align, 'middle');
  }
  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, iw, isPortrait ? 27 : 24, 17, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, ix, topY + (isPortrait ? 162 : 148), align, 'middle');
  }

  // XP progress bar
  const barX = isPortrait ? -iw / 2 : ix;
  const barY = topY + (isPortrait ? 228 : 206);
  drawSafeRoundRect(ctx, barX, barY, iw, 20, 10);
  ctx.fillStyle = hexToRgba(palette.text, 0.12);
  ctx.fill();
  drawSafeRoundRect(ctx, barX, barY, Math.max(20, iw * xpFill), 20, 10);
  const xg = ctx.createLinearGradient(barX, 0, barX + iw, 0);
  xg.addColorStop(0, sem.gold);
  xg.addColorStop(1, sem.emerald);
  ctx.fillStyle = xg;
  ctx.fill();

  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, isPortrait ? 0 : ix + Math.min(iw * 0.34, 170), cardH / 2 - (isPortrait ? 66 : 48), {
      color: sem.gold,
      height: isPortrait ? 68 : 58,
      fontSize: isPortrait ? 23 : 21,
      maxWidth: 320,
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  40. SADE SİNEMATİK KARARMA — Ultra-minimal breathing glow + hairline
 * ========================================================================== */
function ctaMinimalCinemaFade(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal', palette.accent);

  const kicker = getCtaFieldValue(scene, 'kicker').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;

  // Delicate breathing center halo
  const breathe = 0.85 + Math.sin(st.holdT * 1.6) * 0.15;
  const hr = safeArcRadius(Math.min(width, height) * 0.42 * breathe);
  const hg = ctx.createRadialGradient(width / 2, height * 0.48, 0, width / 2, height * 0.48, hr);
  hg.addColorStop(0, hexToRgba(palette.accent, st.isLight ? 0.08 : 0.12));
  hg.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, width, height);

  const usableH = st.safeBottomY - 64;
  ctx.translate(width / 2, 48 + usableH * 0.5 + st.exitLift);
  ctx.scale(st.exitScale, st.exitScale);

  const maxW = isPortrait ? width * 0.84 : Math.min(1180, width * 0.76);

  if (kicker) {
    ctx.font = `700 ${isPortrait ? 20 : 18}px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(safeUpperTr(kicker).split('').join(' '), 0, isPortrait ? -110 : -106, maxW);
  }

  if (title) {
    const tL = fitTextLayout(ctx, title, maxW, isPortrait ? 64 : 68, 30, {
      weight: 600,
      family: FONT_DISPLAY,
      maxLines: 3,
      lineHeightRatio: 1.24,
    });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, 0, 'center', 'middle');
  }

  const ruleW = Math.min(260, maxW * 0.36) * st.enterP;
  drawSafeRoundRect(ctx, -ruleW / 2, isPortrait ? 114 : 108, ruleW, 2.5, 2);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  const sig = [channelName, handle].filter(Boolean).join('  —  ');
  if (sig) {
    ctx.font = `600 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sig, 0, isPortrait ? 164 : 156, maxW);
  }

  ctx.restore();
}
