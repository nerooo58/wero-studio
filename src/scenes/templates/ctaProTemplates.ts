import { CtaScene } from '../../types';
import { getContrastText, hexToRgba } from '../../engine/canvasHelpers';
import { clamp, easeOutCubic, progress } from '../../engine/easing';
import { FONT_BODY, FONT_DISPLAY, FONT_MONO, SceneRenderContext } from '../common';
import { getCtaFieldValue } from '../ctaTemplateFields';
import {
  drawAvatarEmblem,
  drawBellVector,
  drawBorderBeam,
  drawCornerTicks,
  drawCtaAtmosphere,
  drawCtaSurface,
  drawDiagonalSheen,
  drawFittedLines,
  drawGlowingCtaButton,
  drawPill,
  drawSafeRoundRect,
  easeOutBack,
  easeOutQuint,
  fitTextLayout,
  getCtaAnimState,
  getMonogram,
  getSemanticColors,
  mixHex,
  safeArcRadius,
  safeUpperTr,
} from './ctaTemplates';

/* ============================================================================
 *  CTA PRO TEMPLATES (IDs 21–30)
 *  10 genuinely distinct closing architectures — responsive across 16:9 & 9:16
 * ========================================================================== */

function parsePct(raw: string, fallback: number): number {
  const cleaned = (raw || '').replace(/[^\d.,-]/g, '').replace(',', '.');
  const num = parseFloat(cleaned);
  if (!Number.isFinite(num)) return fallback;
  return clamp(num, 0, 100);
}

function drawPlayGlyph(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.32, cy - size * 0.44);
  ctx.lineTo(cx + size * 0.48, cy);
  ctx.lineTo(cx - size * 0.32, cy + size * 0.44);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPlatformBadgeIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  kind: number,
  color: string
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, safeArcRadius(r), 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(color, 0.2);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(color, 0.72);
  ctx.lineWidth = 2.2;
  ctx.stroke();

  if (kind === 0) {
    drawPlayGlyph(ctx, 1, 0, r * 0.85, color);
  } else if (kind === 1) {
    drawSafeRoundRect(ctx, -r * 0.42, -r * 0.42, r * 0.84, r * 0.84, r * 0.24);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, safeArcRadius(r * 0.19), 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(r * 0.24, -r * 0.24, safeArcRadius(r * 0.065), 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    drawSafeRoundRect(ctx, -r * 0.46, -r * 0.34, r * 0.92, r * 0.62, r * 0.18);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.14, r * 0.28);
    ctx.lineTo(-r * 0.28, r * 0.46);
    ctx.lineTo(r * 0.08, r * 0.28);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderCtaProTemplate(
  scene: CtaScene,
  sctx: SceneRenderContext,
  id: number
): void {
  switch (id) {
    case 21:
      ctaBellNotificationPanel(scene, sctx);
      break;
    case 22:
      ctaWatchNextCard(scene, sctx);
      break;
    case 23:
      ctaDualRecommendationGrid(scene, sctx);
      break;
    case 24:
      ctaCommentQuestionStage(scene, sctx);
      break;
    case 25:
      ctaAbCommentPoll(scene, sctx);
      break;
    case 26:
      ctaSocialMediaHub(scene, sctx);
      break;
    case 27:
      ctaChannelIdentityShowcase(scene, sctx);
      break;
    case 28:
      ctaEpisodeScoreSummary(scene, sctx);
      break;
    case 29:
      ctaDevlogRoadmapOutro(scene, sctx);
      break;
    case 30:
      ctaSplitCinematicOutro(scene, sctx);
      break;
  }
}

/* ============================================================================
 *  21. ABONE + ZİL BİLDİRİM PANELİ — Animated subscribe toggle & bell swing
 * ========================================================================== */
function ctaBellNotificationPanel(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'radial', sem.crimson);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const notifyNote = getCtaFieldValue(scene, 'notifyNote').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();
  const activeState = getCtaFieldValue(scene, 'activeState').trim();

  // Animated toggle flips from unsubscribed → subscribed mid-scene
  const toggleAt = Math.min(1.15, Math.max(0.6, duration * 0.34));
  const toggleP = easeOutCubic(progress(localTime, toggleAt, toggleAt + 0.34));
  const bellSwing =
    localTime > toggleAt
      ? Math.sin((localTime - toggleAt) * 14) * 0.34 * Math.exp(-(localTime - toggleAt) * 1.45)
      : Math.sin(st.holdT * 2.2) * 0.08;
  const waveAlpha = localTime > toggleAt ? clamp(Math.sin((localTime - toggleAt) * 9) * 0.75 + 0.25) * clamp(1 - (localTime - toggleAt) * 0.32) : 0.2;

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.49 + st.exitLift;
  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const cardW = isPortrait ? width * 0.88 : Math.min(1260, width * 0.82);
  const cardH = isPortrait ? Math.min(820, usableH * 0.72) : Math.min(470, usableH * 0.66);
  const slideY = (1 - st.enterP) * 54;

  // Main notification dock
  ctx.save();
  ctx.translate(0, slideY);
  drawCtaSurface(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 36, palette, {
    tintColor: mixHex(sem.crimson, palette.accent, toggleP),
    tintAlpha: 0.08,
    borderColor: mixHex(palette.accent, sem.emerald, toggleP),
    borderAlpha: 0.42,
    borderWidth: 2.2,
    elevation: 1.5,
  });
  drawBorderBeam(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 36, st.holdT * 0.14, mixHex(sem.crimson, sem.emerald, toggleP), 2.8);

  if (badge) {
    drawPill(ctx, badge, 0, -cardH / 2 + (isPortrait ? 58 : 48), cardW - 80, mixHex(sem.crimson, sem.emerald, toggleP), palette, {
      fontSize: isPortrait ? 18 : 15,
      dot: true,
      dotColor: mixHex(sem.crimson, sem.emerald, toggleP),
      mono: true,
    });
  }

  // Headline
  const titleY = badge ? -cardH / 2 + (isPortrait ? 156 : 124) : -cardH / 2 + (isPortrait ? 120 : 96);
  const titleLayout = fitTextLayout(ctx, title, cardW - 110, isPortrait ? 60 : 54, 28, { maxLines: 2 });
  ctx.fillStyle = palette.text;
  drawFittedLines(ctx, titleLayout, 0, titleY, 'center', 'middle');

  // Horizontal creator + toggle bar inside card
  const barW = cardW - (isPortrait ? 80 : 120);
  const barH = isPortrait ? 310 : 148;
  const barY = isPortrait ? 18 : 14;
  drawSafeRoundRect(ctx, -barW / 2, barY - barH / 2, barW, barH, 28);
  ctx.fillStyle = hexToRgba(st.isLight ? '#0F172A' : '#FFFFFF', st.isLight ? 0.05 : 0.06);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.text, 0.1);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (isPortrait) {
    drawAvatarEmblem(ctx, 0, barY - 82, 50, channelName || title, palette, {
      verified: toggleP > 0.55,
      ringProgress: st.enterP,
    });
    if (channelName) {
      const chL = fitTextLayout(ctx, channelName, barW - 48, 36, 22, { maxLines: 1 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, chL, 0, barY - 2, 'center', 'middle');
    }
    if (handle) {
      ctx.font = `600 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(handle, 0, barY + 34, barW - 48);
    }
    // Subscribe pill + bell row
    const btnLabel = toggleP > 0.5 && activeState ? activeState : buttonText;
    const btnCol = mixHex(sem.crimson, sem.emerald, toggleP);
    if (btnLabel) {
      drawGlowingCtaButton(sctx, btnLabel, -44, barY + 98, {
        color: btnCol,
        fontSize: 24,
        height: 68,
        maxWidth: barW - 140,
      });
    }
    drawBellVector(ctx, barW * 0.34, barY + 98, 42, toggleP > 0.5 ? sem.gold : palette.accent, bellSwing, waveAlpha);
  } else {
    drawAvatarEmblem(ctx, -barW / 2 + 78, barY, 48, channelName || title, palette, {
      verified: toggleP > 0.55,
      ringProgress: st.enterP,
    });
    const textLeft = -barW / 2 + 150;
    const textMaxW = barW * 0.44;
    if (channelName) {
      const chL = fitTextLayout(ctx, channelName, textMaxW, 34, 22, { maxLines: 1 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, chL, textLeft, handle ? barY - 16 : barY, 'left', 'middle');
    }
    if (handle) {
      ctx.font = `600 20px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(handle, textLeft, barY + 20, textMaxW);
    }
    const btnLabel = toggleP > 0.5 && activeState ? activeState : buttonText;
    const btnCol = mixHex(sem.crimson, sem.emerald, toggleP);
    if (btnLabel) {
      drawGlowingCtaButton(sctx, btnLabel, barW / 2 - 210, barY, {
        color: btnCol,
        fontSize: 23,
        height: 68,
        maxWidth: 280,
      });
    }
    drawBellVector(ctx, barW / 2 - 58, barY, 40, toggleP > 0.5 ? sem.gold : palette.accent, bellSwing, waveAlpha);
  }

  if (notifyNote) {
    const nLayout = fitTextLayout(ctx, notifyNote, cardW - 100, isPortrait ? 28 : 24, 18, {
      weight: 600,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, nLayout, 0, cardH / 2 - (isPortrait ? 86 : 56), 'center', 'middle');
  }

  ctx.restore();
  ctx.restore();
}

/* ============================================================================
 *  22. BUNU DA İZLE KARTI — Single featured next-video card with play progress
 * ========================================================================== */
function ctaWatchNextCard(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, duration, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'grid', palette.accent);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const durationTag = getCtaFieldValue(scene, 'durationTag').trim();
  const nextVideoTitle = getCtaFieldValue(scene, 'nextVideoTitle').trim();
  const nextVideoMeta = getCtaFieldValue(scene, 'nextVideoMeta').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();

  const playProg = clamp(localTime / Math.max(0.8, duration));

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.49 + st.exitLift;
  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const totalW = isPortrait ? width * 0.88 : Math.min(1380, width * 0.86);

  const cardW = isPortrait ? totalW : totalW * 0.56;
  const cardH = isPortrait ? Math.round(cardW * 0.58) : Math.round(cardW * 0.58);
  const cardX = isPortrait ? -cardW / 2 : -totalW / 2 + (1 - st.enterP) * -60;
  const cardY = isPortrait ? -usableH * 0.34 + (1 - st.enterP) * 40 : -cardH / 2;

  // Video Preview Card
  drawCtaSurface(ctx, cardX, cardY, cardW, cardH, 30, palette, {
    tintColor: palette.accent,
    tintAlpha: 0.12,
    borderColor: palette.accent,
    borderAlpha: 0.55,
    borderWidth: 2.5,
    elevation: 1.7,
  });

  // Diagonal subtle stripes inside thumbnail card
  ctx.save();
  drawSafeRoundRect(ctx, cardX, cardY, cardW, cardH, 30);
  ctx.clip();
  const g = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  g.addColorStop(0, hexToRgba(palette.accent, st.isLight ? 0.14 : 0.24));
  g.addColorStop(1, hexToRgba(palette.background, 0.72));
  ctx.fillStyle = g;
  ctx.fillRect(cardX, cardY, cardW, cardH);
  const sheenP = ((st.holdT * 0.38) % 2.1) - 0.3;
  drawDiagonalSheen(ctx, cardX, cardY, cardW, cardH, 30, sheenP, '#FFFFFF', 0.18);
  ctx.restore();

  if (badge) {
    drawPill(ctx, badge, cardX + 26, cardY + 38, cardW * 0.56, palette.accent, palette, {
      align: 'left',
      filled: true,
      fontSize: isPortrait ? 16 : 14,
      height: isPortrait ? 38 : 34,
      mono: true,
    });
  }
  if (durationTag) {
    drawPill(ctx, durationTag, cardX + cardW - 24, cardY + cardH - 50, 140, '#0F172A', palette, {
      align: 'right',
      filled: true,
      uppercase: false,
      fontSize: isPortrait ? 16 : 14,
      height: 32,
      mono: true,
    });
  }

  // Center play circle
  const pCx = cardX + cardW / 2;
  const pCy = cardY + cardH / 2 - 14;
  const pR = safeArcRadius(Math.min(cardW, cardH) * 0.145);
  const pulse = 1 + Math.sin(st.holdT * 3.1) * 0.055;
  ctx.save();
  ctx.translate(pCx, pCy);
  ctx.scale(pulse, pulse);
  ctx.beginPath();
  ctx.arc(0, 0, pR, 0, Math.PI * 2);
  ctx.fillStyle = palette.accent;
  ctx.shadowColor = hexToRgba(palette.accent, 0.55);
  ctx.shadowBlur = 24;
  ctx.fill();
  drawPlayGlyph(ctx, 3, 0, pR * 0.85, getContrastText(palette.accent));
  ctx.restore();

  // Animated progress strip along bottom of video card
  const barX = cardX + 22;
  const barY = cardY + cardH - 22;
  const barW = cardW - 44;
  drawSafeRoundRect(ctx, barX, barY, barW, 8, 4);
  ctx.fillStyle = hexToRgba('#FFFFFF', 0.2);
  ctx.fill();
  drawSafeRoundRect(ctx, barX, barY, Math.max(12, barW * playProg), 8, 4);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  // Next video title caption right below card in landscape, or inside bottom area in portrait
  if (nextVideoTitle) {
    const ntLayout = fitTextLayout(ctx, nextVideoTitle, cardW - 48, isPortrait ? 30 : 28, 18, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, ntLayout, cardX + 28, cardY + cardH - (isPortrait ? 90 : 88), 'left', 'bottom');
  }
  if (nextVideoMeta) {
    ctx.font = `600 ${isPortrait ? 18 : 16}px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(nextVideoMeta, cardX + 28, cardY + cardH - (isPortrait ? 52 : 52), cardW - 170);
  }

  // Side / Bottom Info Column
  const infoX = isPortrait ? 0 : -totalW / 2 + cardW + 64 + (1 - st.enterP) * 50;
  const infoW = isPortrait ? totalW : totalW - cardW - 64;
  const infoY = isPortrait ? cardY + cardH + 64 : -cardH * 0.24;
  const align: CanvasTextAlign = isPortrait ? 'center' : 'left';

  if (channelName) {
    drawPill(ctx, channelName, infoX, infoY, infoW, palette.accent, palette, {
      align,
      fontSize: isPortrait ? 17 : 15,
      dot: true,
    });
  }
  if (title) {
    const tL = fitTextLayout(ctx, title, infoW, isPortrait ? 58 : 54, 28, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, infoX, infoY + (isPortrait ? 92 : 94), align, 'middle');
  }
  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, infoW, isPortrait ? 28 : 25, 18, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 3,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, infoX, infoY + (isPortrait ? 190 : 184), align, 'middle');
  }
  if (buttonText) {
    const btnX = isPortrait ? 0 : infoX + Math.min(infoW * 0.38, 175);
    drawGlowingCtaButton(sctx, buttonText, btnX, infoY + (isPortrait ? 290 : 272), {
      showPlayIcon: true,
      maxWidth: Math.min(infoW, 380),
      fontSize: isPortrait ? 26 : 24,
      height: isPortrait ? 76 : 70,
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  23. İKİLİ BÖLÜM ÖNERİSİ — Staggered dual recommendation cards + CTA bar
 * ========================================================================== */
function ctaDualRecommendationGrid(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'radial', palette.accent);

  const title = getCtaFieldValue(scene, 'title').trim();
  const leftTag = getCtaFieldValue(scene, 'leftTag').trim();
  const leftDuration = getCtaFieldValue(scene, 'leftDuration').trim();
  const leftTitle = getCtaFieldValue(scene, 'leftTitle').trim();
  const rightTag = getCtaFieldValue(scene, 'rightTag').trim();
  const rightDuration = getCtaFieldValue(scene, 'rightDuration').trim();
  const rightTitle = getCtaFieldValue(scene, 'rightTitle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.49 + st.exitLift;
  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const wrapW = isPortrait ? width * 0.88 : Math.min(1360, width * 0.84);
  if (title) {
    const tL = fitTextLayout(ctx, title, wrapW, isPortrait ? 58 : 54, 28, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, isPortrait ? -usableH * 0.37 : -usableH * 0.34, 'center', 'middle');
  }

  const drawRecCard = (
    x: number,
    y: number,
    w: number,
    h: number,
    tag: string,
    dur: string,
    cardTitle: string,
    enterDelay: number,
    accentCol: string
  ) => {
    const p = easeOutBack(progress(sctx.localTime, enterDelay, enterDelay + 0.55), 1.3);
    const dy = (1 - p) * 42;
    ctx.save();
    ctx.translate(x, y + dy);
    ctx.globalAlpha *= clamp(p * 1.2);
    drawCtaSurface(ctx, 0, 0, w, h, 26, palette, {
      tintColor: accentCol,
      tintAlpha: 0.08,
      borderColor: accentCol,
      borderAlpha: 0.46,
      borderWidth: 2,
      elevation: 1.4,
    });
    if (tag) {
      drawPill(ctx, tag, 22, 34, w * 0.62, accentCol, palette, {
        align: 'left',
        fontSize: isPortrait ? 14 : 13,
        height: 28,
        mono: true,
      });
    }
    if (dur) {
      drawPill(ctx, dur, w - 22, 34, 108, '#0F172A', palette, {
        align: 'right',
        filled: true,
        uppercase: false,
        fontSize: 13,
        height: 26,
        mono: true,
      });
    }
    const pr = safeArcRadius(Math.min(w, h) * 0.13);
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.44, pr, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(accentCol, 0.22);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(accentCol, 0.72);
    ctx.lineWidth = 2.4;
    ctx.stroke();
    drawPlayGlyph(ctx, w / 2 + 2, h * 0.44, pr * 0.85, accentCol);

    if (cardTitle) {
      const ctL = fitTextLayout(ctx, cardTitle, w - 44, isPortrait ? 28 : 26, 17, { maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, ctL, w / 2, h - (isPortrait ? 52 : 52), 'center', 'middle');
    }
    ctx.restore();
  };

  if (isPortrait) {
    const cw = wrapW;
    const ch = Math.min(280, usableH * 0.26);
    drawRecCard(-cw / 2, -usableH * 0.24, cw, ch, leftTag, leftDuration, leftTitle, 0.08, palette.accent);
    drawRecCard(-cw / 2, -usableH * 0.24 + ch + 28, cw, ch, rightTag, rightDuration, rightTitle, 0.22, getSemanticColors(palette).cyan);
  } else {
    const gap = 44;
    const cw = (wrapW - gap) / 2;
    const ch = Math.min(350, usableH * 0.5);
    drawRecCard(-wrapW / 2, -ch / 2 - 14, cw, ch, leftTag, leftDuration, leftTitle, 0.08, palette.accent);
    drawRecCard(gap / 2, -ch / 2 + 12, cw, ch, rightTag, rightDuration, rightTitle, 0.22, getSemanticColors(palette).cyan);
  }

  const botY = isPortrait ? usableH * 0.34 : usableH * 0.34;
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, handle ? -110 : 0, botY, {
      fontSize: isPortrait ? 24 : 22,
      height: isPortrait ? 70 : 64,
      maxWidth: 320,
    });
  }
  if (handle) {
    ctx.font = `700 ${isPortrait ? 22 : 20}px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = buttonText ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(handle, buttonText ? 76 : 0, botY, 320);
  }

  ctx.restore();
}

/* ============================================================================
 *  24. YORUMDA SORUYU YANITLA — Speech-bubble question + typing dots
 * ========================================================================== */
function ctaCommentQuestionStage(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'minimal', sem.cyan);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const question = getCtaFieldValue(scene, 'question').trim();
  const hintText = getCtaFieldValue(scene, 'hintText').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.48 + st.exitLift;
  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const bw = isPortrait ? width * 0.86 : Math.min(1180, width * 0.78);
  const bh = isPortrait ? Math.min(540, usableH * 0.48) : Math.min(360, usableH * 0.5);
  const bTop = -bh / 2 - 28;
  const pop = easeOutBack(st.enterP, 1.35);

  ctx.save();
  ctx.scale(pop, pop);

  // Oversized quotation speech bubble
  drawCtaSurface(ctx, -bw / 2, bTop, bw, bh, 40, palette, {
    tintColor: sem.cyan,
    tintAlpha: 0.08,
    borderColor: sem.cyan,
    borderAlpha: 0.52,
    borderWidth: 2.6,
    elevation: 1.6,
  });

  // Speech bubble tail triangle
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-42, bTop + bh - 2);
  ctx.lineTo(-10, bTop + bh + 44);
  ctx.lineTo(38, bTop + bh - 2);
  ctx.closePath();
  ctx.fillStyle = mixHex(palette.card, sem.cyan, 0.08);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(sem.cyan, 0.52);
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-42, bTop + bh);
  ctx.lineTo(-10, bTop + bh + 44);
  ctx.lineTo(38, bTop + bh);
  ctx.stroke();
  ctx.restore();

  if (badge) {
    drawPill(ctx, badge, 0, bTop + 50, bw - 80, sem.cyan, palette, {
      dot: true,
      mono: true,
      fontSize: isPortrait ? 17 : 15,
    });
  }

  if (question) {
    const qL = fitTextLayout(ctx, question, bw - 120, isPortrait ? 52 : 50, 26, { maxLines: 3, lineHeightRatio: 1.2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, qL, 0, bTop + bh * 0.5, 'center', 'middle');
  }

  // Animated typing indicator dots in bottom right of bubble
  const dotBaseX = bw / 2 - 96;
  const dotY = bTop + bh - 44;
  for (let i = 0; i < 3; i++) {
    const bounce = Math.sin(st.holdT * 5.2 - i * 0.7) * 5;
    ctx.beginPath();
    ctx.arc(dotBaseX + i * 20, dotY + Math.min(0, bounce), safeArcRadius(6), 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(sem.cyan, 0.55 + 0.45 * clamp(-bounce / 5));
    ctx.fill();
  }

  ctx.restore();

  // Bottom channel & CTA row below bubble tail
  const rowY = bTop + bh + 114;
  if (hintText) {
    const hL = fitTextLayout(ctx, hintText, bw, isPortrait ? 28 : 25, 18, {
      weight: 600,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, hL, 0, rowY - 36, 'center', 'middle');
  }
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, channelName ? (isPortrait ? 0 : -110) : 0, rowY + (isPortrait ? 44 : 42), {
      color: sem.cyan,
      fontSize: isPortrait ? 25 : 23,
      height: isPortrait ? 72 : 66,
      maxWidth: 340,
    });
  }
  if (channelName && !isPortrait) {
    ctx.font = `700 22px ${FONT_DISPLAY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = buttonText ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(channelName, buttonText ? 84 : 0, rowY + 42, 320);
  }

  ctx.restore();
}

/* ============================================================================
 *  25. A/B YORUM OYLAMASI — Head-to-head animated percentage bars + VS diamond
 * ========================================================================== */
function ctaAbCommentPoll(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid', palette.accent);

  const title = getCtaFieldValue(scene, 'title').trim();
  const optALabel = getCtaFieldValue(scene, 'optALabel').trim();
  const optBLabel = getCtaFieldValue(scene, 'optBLabel').trim();
  const optAPctRaw = getCtaFieldValue(scene, 'optAPct').trim();
  const optBPctRaw = getCtaFieldValue(scene, 'optBPct').trim();
  const hasPct = Boolean(optAPctRaw || optBPctRaw);
  const optAPct = hasPct ? parsePct(optAPctRaw, 0) : 0;
  const optBPct = hasPct ? parsePct(optBPctRaw, 0) : 0;
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();

  const fillP = easeOutQuint(progress(localTime, 0.2, 1.05));
  const totalPct = Math.max(1, optAPct + optBPct);
  const shareA = hasPct ? (optAPct / totalPct) * 100 : 0;
  const shareB = hasPct ? (optBPct / totalPct) * 100 : 0;

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.49 + st.exitLift;
  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const wrapW = isPortrait ? width * 0.88 : Math.min(1320, width * 0.84);
  if (title) {
    const tL = fitTextLayout(ctx, title, wrapW, isPortrait ? 58 : 54, 28, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, isPortrait ? -usableH * 0.34 : -usableH * 0.31, 'center', 'middle');
  }

  const colA = palette.accent;
  const colB = sem.amber;

  const drawOptionBox = (
    x: number,
    y: number,
    w: number,
    h: number,
    letter: string,
    label: string,
    pct: number,
    col: string
  ) => {
    drawCtaSurface(ctx, x, y, w, h, 28, palette, {
      tintColor: col,
      tintAlpha: 0.1,
      borderColor: col,
      borderAlpha: 0.56,
      borderWidth: 2.2,
      elevation: 1.4,
    });
    // Animated bar fill from bottom or left
    const barW = w - 52;
    const barH = 22;
    const barX = x + 26;
    const barY = y + h - 46;
    drawSafeRoundRect(ctx, barX, barY, barW, barH, 11);
    ctx.fillStyle = hexToRgba(palette.text, 0.1);
    ctx.fill();
    if (hasPct) {
      drawSafeRoundRect(ctx, barX, barY, Math.max(18, barW * (pct / 100) * fillP), barH, 11);
      ctx.fillStyle = col;
      ctx.fill();
    }

    // Letter badge
    drawSafeRoundRect(ctx, x + 26, y + 26, 56, 56, 16);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.font = `900 30px ${FONT_DISPLAY}`;
    ctx.fillStyle = getContrastText(col);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(letter, x + 54, y + 55);

    // Big live % counter only when percentages were explicitly supplied
    if (hasPct) {
      ctx.font = `900 ${isPortrait ? 44 : 46}px ${FONT_MONO}`;
      ctx.fillStyle = col;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`%${Math.round(pct * fillP)}`, x + w - 26, y + 55);
    }

    if (label) {
      const lL = fitTextLayout(ctx, label, w - 52, isPortrait ? 38 : 34, 22, { maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, lL, x + 26, y + h * 0.52, 'left', 'middle');
    }
  };

  if (isPortrait) {
    const hBox = Math.min(250, usableH * 0.24);
    drawOptionBox(-wrapW / 2, -usableH * 0.22, wrapW, hBox, 'A', optALabel, shareA, colA);
    drawOptionBox(-wrapW / 2, -usableH * 0.22 + hBox + 48, wrapW, hBox, 'B', optBLabel, shareB, colB);
    // VS diamond between stacked cards
    ctx.save();
    ctx.translate(0, -usableH * 0.22 + hBox + 24);
    ctx.rotate(Math.PI / 4);
    drawSafeRoundRect(ctx, -28, -28, 56, 56, 10);
    ctx.fillStyle = palette.background;
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
    ctx.font = `900 20px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VS', 0, -usableH * 0.22 + hBox + 25);
  } else {
    const gap = 56;
    const wBox = (wrapW - gap) / 2;
    const hBox = Math.min(310, usableH * 0.44);
    drawOptionBox(-wrapW / 2, -hBox / 2, wBox, hBox, 'A', optALabel, shareA, colA);
    drawOptionBox(gap / 2, -hBox / 2, wBox, hBox, 'B', optBLabel, shareB, colB);

    ctx.save();
    ctx.rotate(Math.PI / 4);
    drawSafeRoundRect(ctx, -34, -34, 68, 68, 12);
    ctx.fillStyle = palette.background;
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
    ctx.font = `900 22px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VS', 0, 1);
  }

  const botY = isPortrait ? usableH * 0.34 : usableH * 0.31;
  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, wrapW, isPortrait ? 28 : 24, 18, {
      weight: 600,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, 0, botY - 46, 'center', 'middle');
  }
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, handle ? -96 : 0, botY + 26, {
      height: isPortrait ? 68 : 62,
      fontSize: isPortrait ? 23 : 21,
      maxWidth: 320,
    });
  }
  if (handle) {
    ctx.font = `600 20px ${FONT_MONO}`;
    ctx.fillStyle = palette.muted;
    ctx.textAlign = buttonText ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(handle, buttonText ? 84 : 0, botY + 26, 280);
  }

  ctx.restore();
}

/* ============================================================================
 *  26. SOSYAL MEDYA HUB KARTI — Multi-platform identity bento
 * ========================================================================== */
function ctaSocialMediaHub(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'radial', sem.violet);

  const title = getCtaFieldValue(scene, 'title').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();
  const rows = [
    { name: getCtaFieldValue(scene, 'plat1Name').trim(), val: getCtaFieldValue(scene, 'plat1Handle').trim(), color: sem.crimson },
    { name: getCtaFieldValue(scene, 'plat2Name').trim(), val: getCtaFieldValue(scene, 'plat2Handle').trim(), color: sem.violet },
    { name: getCtaFieldValue(scene, 'plat3Name').trim(), val: getCtaFieldValue(scene, 'plat3Handle').trim(), color: sem.cyan },
  ].filter((r) => r.name || r.val);

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.49 + st.exitLift;
  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const wrapW = isPortrait ? width * 0.88 : Math.min(1300, width * 0.84);

  if (isPortrait) {
    // Stacked identity top + 3 platform strips + CTA
    drawAvatarEmblem(ctx, 0, -usableH * 0.34, 58, channelName || title, palette, {
      verified: true,
      ringProgress: st.enterP,
    });
    if (title) {
      const tL = fitTextLayout(ctx, title, wrapW, 50, 26, { maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, tL, 0, -usableH * 0.21, 'center', 'middle');
    }
    if (channelName || handle) {
      ctx.font = `700 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText([channelName, handle].filter(Boolean).join(' • '), 0, -usableH * 0.14, wrapW);
    }

    rows.forEach((row, i) => {
      const rp = easeOutBack(progress(localTime, 0.14 + i * 0.12, 0.62 + i * 0.12), 1.2);
      const ry = -usableH * 0.05 + i * 116;
      ctx.save();
      ctx.translate((1 - rp) * 44, ry);
      ctx.globalAlpha *= clamp(rp * 1.2);
      drawCtaSurface(ctx, -wrapW / 2, -44, wrapW, 88, 22, palette, {
        tintColor: row.color,
        tintAlpha: 0.07,
        borderColor: row.color,
        borderAlpha: 0.44,
        borderWidth: 1.8,
        elevation: 1.1,
      });
      drawPlatformBadgeIcon(ctx, -wrapW / 2 + 52, 0, 26, i, row.color);
      ctx.font = `800 26px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.name || row.val, -wrapW / 2 + 96, row.val && row.name ? -12 : 0, wrapW - 130);
      if (row.val && row.name) {
        ctx.font = `600 19px ${FONT_MONO}`;
        ctx.fillStyle = palette.muted;
        ctx.fillText(row.val, -wrapW / 2 + 96, 18, wrapW - 130);
      }
      ctx.restore();
    });

    if (buttonText) {
      drawGlowingCtaButton(sctx, buttonText, 0, usableH * 0.34, {
        maxWidth: wrapW - 80,
        height: 76,
        fontSize: 26,
      });
    }
  } else {
    // Left creator card + right platform hub rows
    const leftW = wrapW * 0.38;
    const rightW = wrapW - leftW - 44;
    const panelH = Math.min(460, usableH * 0.68);
    drawCtaSurface(ctx, -wrapW / 2, -panelH / 2, leftW, panelH, 32, palette, {
      tintColor: palette.accent,
      tintAlpha: 0.1,
      borderColor: palette.accent,
      borderAlpha: 0.48,
      borderWidth: 2,
      elevation: 1.4,
    });
    const lx = -wrapW / 2 + leftW / 2;
    drawAvatarEmblem(ctx, lx, -panelH * 0.22, 62, channelName || title, palette, {
      verified: true,
      ringProgress: st.enterP,
    });
    if (channelName) {
      const chL = fitTextLayout(ctx, channelName, leftW - 56, 36, 22, { maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, chL, lx, 32, 'center', 'middle');
    }
    if (handle) {
      ctx.font = `600 20px ${FONT_MONO}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(handle, lx, 78, leftW - 56);
    }
    if (buttonText) {
      drawGlowingCtaButton(sctx, buttonText, lx, panelH / 2 - 66, {
        maxWidth: leftW - 64,
        height: 62,
        fontSize: 22,
      });
    }

    const rx = -wrapW / 2 + leftW + 44;
    if (title) {
      const tL = fitTextLayout(ctx, title, rightW, 48, 26, { maxLines: 2 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, tL, rx, -panelH / 2 + 34, 'left', 'middle');
    }

    rows.forEach((row, i) => {
      const rp = easeOutBack(progress(localTime, 0.14 + i * 0.12, 0.62 + i * 0.12), 1.2);
      const ry = -panelH / 2 + 124 + i * 112;
      ctx.save();
      ctx.translate(rx + (1 - rp) * 50, ry);
      ctx.globalAlpha *= clamp(rp * 1.2);
      drawCtaSurface(ctx, 0, 0, rightW, 92, 24, palette, {
        tintColor: row.color,
        tintAlpha: 0.08,
        borderColor: row.color,
        borderAlpha: 0.44,
        borderWidth: 1.8,
        elevation: 1.1,
      });
      drawPlatformBadgeIcon(ctx, 52, 46, 26, i, row.color);
      ctx.font = `800 28px ${FONT_DISPLAY}`;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.name || row.val, 98, 46, rightW * 0.42);
      if (row.val && row.name) {
        ctx.font = `600 21px ${FONT_MONO}`;
        ctx.fillStyle = row.color;
        ctx.textAlign = 'right';
        ctx.fillText(row.val, rightW - 28, 46, rightW * 0.46);
      }
      ctx.restore();
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  27. KANAL KİMLİĞİ VİTRİNİ — Editorial brand stamp with monogram watermark
 * ========================================================================== */
function ctaChannelIdentityShowcase(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal', palette.accent);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const meta1 = getCtaFieldValue(scene, 'meta1').trim();
  const meta2 = getCtaFieldValue(scene, 'meta2').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;

  // Giant translucent monogram watermark behind stage
  const mono = getMonogram(channelName || 'W');
  ctx.save();
  ctx.font = `900 ${Math.round(Math.min(width, height) * (isPortrait ? 0.62 : 0.72))}px ${FONT_DISPLAY}`;
  ctx.fillStyle = hexToRgba(palette.accent, st.isLight ? 0.055 : 0.075);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(mono, isPortrait ? width / 2 : width * 0.74, height * 0.5);
  ctx.restore();

  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.5 + st.exitLift;
  const padX = isPortrait ? width * 0.1 : Math.max(96, width * 0.09);
  const contentW = width - padX * 2;

  ctx.translate(padX, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  // Expanding vertical accent bar
  const barH = Math.min(usableH * 0.64, isPortrait ? 640 : 460) * st.enterP;
  drawSafeRoundRect(ctx, 0, -barH / 2, 10, barH, 5);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  const x = 44;
  const maxW = contentW - 56;
  const topY = isPortrait ? -250 : -180;

  if (badge) {
    drawPill(ctx, badge, x, topY, maxW, palette.accent, palette, {
      align: 'left',
      mono: true,
      dot: true,
      fontSize: isPortrait ? 18 : 15,
    });
  }
  if (channelName) {
    const chL = fitTextLayout(ctx, safeUpperTr(channelName), maxW, isPortrait ? 86 : 96, 36, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, chL, x, topY + (isPortrait ? 120 : 112), 'left', 'middle');
  }
  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, Math.min(maxW, isPortrait ? maxW : 820), isPortrait ? 32 : 30, 19, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 3,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, x, topY + (isPortrait ? 250 : 226), 'left', 'middle');
  }

  // Dual info pills
  const pillsY = topY + (isPortrait ? 360 : 316);
  let px = x;
  if (meta1) {
    const p1 = drawPill(ctx, meta1, px, pillsY, maxW * 0.56, palette.accent, palette, {
      align: 'left',
      mono: true,
      fontSize: isPortrait ? 15 : 14,
      height: 36,
    });
    px += p1.w + 14;
  }
  if (meta2 && px < x + maxW - 120) {
    drawPill(ctx, meta2, px, pillsY, x + maxW - px, palette.muted, palette, {
      align: 'left',
      mono: true,
      fontSize: isPortrait ? 15 : 14,
      height: 36,
    });
  }

  const ctaY = topY + (isPortrait ? 464 : 400);
  if (buttonText) {
    const bw = Math.min(maxW, 340);
    drawGlowingCtaButton(sctx, buttonText, x + bw * 0.44, ctaY, {
      maxWidth: bw,
      height: isPortrait ? 72 : 66,
      fontSize: isPortrait ? 24 : 22,
    });
    if (handle) {
      ctx.font = `700 ${isPortrait ? 22 : 21}px ${FONT_MONO}`;
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(handle, isPortrait ? x : x + bw + 18, isPortrait ? ctaY + 66 : ctaY, maxW);
    }
  } else if (handle) {
    ctx.font = `700 24px ${FONT_MONO}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(handle, x, ctaY, maxW);
  }

  ctx.restore();
}

/* ============================================================================
 *  28. BÖLÜM SKOR ÖZETİ — Gaming/review scorecard with circular rating arc
 * ========================================================================== */
function ctaEpisodeScoreSummary(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid', sem.gold);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const scoreVal = getCtaFieldValue(scene, 'scoreVal').trim();
  const scoreMax = getCtaFieldValue(scene, 'scoreMax').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();
  const stats = [
    { label: getCtaFieldValue(scene, 's1Label').trim(), pct: parsePct(getCtaFieldValue(scene, 's1Val'), 0), col: palette.accent },
    { label: getCtaFieldValue(scene, 's2Label').trim(), pct: parsePct(getCtaFieldValue(scene, 's2Val'), 0), col: sem.emerald },
    { label: getCtaFieldValue(scene, 's3Label').trim(), pct: parsePct(getCtaFieldValue(scene, 's3Val'), 0), col: sem.cyan },
  ].filter((s) => s.label);

  const numericScore = scoreVal ? parseFloat(scoreVal.replace(',', '.')) : 0;
  const maxDenom = Math.max(1, parseFloat(scoreMax.replace(/[^\d.,]/g, '').replace(',', '.')) || 10);
  const ringFill = Number.isFinite(numericScore) && numericScore > 0
    ? clamp(numericScore / maxDenom) * easeOutQuint(progress(localTime, 0.15, 1.0))
    : 0;

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.49 + st.exitLift;
  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const cardW = isPortrait ? width * 0.88 : Math.min(1320, width * 0.84);
  const cardH = isPortrait ? Math.min(920, usableH * 0.78) : Math.min(500, usableH * 0.7);
  drawCtaSurface(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 34, palette, {
    tintColor: sem.gold,
    tintAlpha: 0.06,
    borderColor: sem.gold,
    borderAlpha: 0.44,
    borderWidth: 2.2,
    elevation: 1.5,
  });

  if (badge) {
    drawPill(ctx, badge, 0, -cardH / 2 + 44, cardW - 80, sem.gold, palette, {
      mono: true,
      dot: true,
      fontSize: isPortrait ? 17 : 15,
    });
  }

  const gaugeCx = isPortrait ? 0 : -cardW * 0.27;
  const gaugeCy = isPortrait ? -cardH * 0.2 : 12;
  const gaugeR = safeArcRadius(isPortrait ? 116 : 128);

  // Track ring
  ctx.beginPath();
  ctx.arc(gaugeCx, gaugeCy, gaugeR, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(palette.text, 0.1);
  ctx.lineWidth = 20;
  ctx.stroke();

  // Animated score arc
  ctx.beginPath();
  ctx.arc(gaugeCx, gaugeCy, gaugeR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ringFill);
  ctx.strokeStyle = sem.gold;
  ctx.lineCap = 'round';
  ctx.lineWidth = 20;
  ctx.shadowColor = hexToRgba(sem.gold, 0.5);
  ctx.shadowBlur = 18;
  ctx.stroke();
  ctx.shadowBlur = 0;

  if (scoreVal) {
    ctx.font = `900 ${isPortrait ? 68 : 74}px ${FONT_MONO}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scoreVal, gaugeCx, gaugeCy - 10);
  }
  if (scoreMax) {
    ctx.font = `700 ${isPortrait ? 24 : 26}px ${FONT_MONO}`;
    ctx.fillStyle = sem.gold;
    ctx.fillText(scoreMax, gaugeCx, gaugeCy + 42);
  }

  // Right / Bottom breakdown bars
  const sx = isPortrait ? -cardW / 2 + 54 : -cardW * 0.04;
  const sw = isPortrait ? cardW - 108 : cardW * 0.48;
  const syTop = isPortrait ? 38 : -cardH * 0.28;

  if (title) {
    const tL = fitTextLayout(ctx, title, sw, isPortrait ? 40 : 38, 22, { maxLines: 1 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, isPortrait ? 0 : sx, syTop, isPortrait ? 'center' : 'left', 'middle');
  }

  stats.forEach((stItem, i) => {
    const bp = easeOutQuint(progress(localTime, 0.25 + i * 0.14, 1.0 + i * 0.14));
    const y = syTop + 68 + i * (isPortrait ? 86 : 82);
    ctx.font = `700 ${isPortrait ? 24 : 22}px ${FONT_BODY}`;
    ctx.fillStyle = palette.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(stItem.label, sx, y, sw - 90);
    ctx.font = `800 ${isPortrait ? 24 : 22}px ${FONT_MONO}`;
    ctx.fillStyle = stItem.col;
    ctx.textAlign = 'right';
    ctx.fillText(`%${Math.round(stItem.pct * bp)}`, sx + sw, y);

    drawSafeRoundRect(ctx, sx, y + 22, sw, 16, 8);
    ctx.fillStyle = hexToRgba(palette.text, 0.1);
    ctx.fill();
    drawSafeRoundRect(ctx, sx, y + 22, Math.max(12, sw * (stItem.pct / 100) * bp), 16, 8);
    ctx.fillStyle = stItem.col;
    ctx.fill();
  });

  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, isPortrait ? 0 : sx + sw / 2, cardH / 2 - (isPortrait ? 66 : 60), {
      color: sem.gold,
      maxWidth: Math.min(sw, 360),
      height: isPortrait ? 70 : 62,
      fontSize: isPortrait ? 24 : 22,
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  29. DEVLOG İLERLEME FİNALİ — 3-node milestone roadmap + progress beam
 * ========================================================================== */
function ctaDevlogRoadmapOutro(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, localTime, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  const sem = getSemanticColors(palette);
  drawCtaAtmosphere(sctx, 'grid', sem.emerald);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const pct = parsePct(getCtaFieldValue(scene, 'progressPct'), 0);
  const title = getCtaFieldValue(scene, 'title').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();
  const nodes = [
    getCtaFieldValue(scene, 'm1').trim(),
    getCtaFieldValue(scene, 'm2').trim(),
    getCtaFieldValue(scene, 'm3').trim(),
  ].filter(Boolean);

  const lineP = easeOutQuint(progress(localTime, 0.2, 1.05));
  const fillRatio = (pct / 100) * lineP;

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;
  const usableH = st.safeBottomY - 64;
  const centerY = 48 + usableH * 0.49 + st.exitLift;
  ctx.translate(width / 2, centerY);
  ctx.scale(st.exitScale, st.exitScale);

  const wrapW = isPortrait ? width * 0.88 : Math.min(1320, width * 0.84);
  const topY = isPortrait ? -usableH * 0.31 : -usableH * 0.28;

  if (badge) {
    drawPill(ctx, `${badge} • %${Math.round(pct * lineP)}`, 0, topY, wrapW, sem.emerald, palette, {
      dot: true,
      mono: true,
      fontSize: isPortrait ? 18 : 15,
    });
  }
  if (title) {
    const tL = fitTextLayout(ctx, title, wrapW, isPortrait ? 60 : 58, 28, { maxLines: 2 });
    ctx.fillStyle = palette.text;
    drawFittedLines(ctx, tL, 0, topY + (isPortrait ? 94 : 84), 'center', 'middle');
  }

  // Roadmap track
  const trackY = isPortrait ? -10 : 12;
  const trackW = isPortrait ? wrapW * 0.78 : wrapW * 0.82;
  drawSafeRoundRect(ctx, -trackW / 2, trackY - 7, trackW, 14, 7);
  ctx.fillStyle = hexToRgba(palette.text, 0.12);
  ctx.fill();
  drawSafeRoundRect(ctx, -trackW / 2, trackY - 7, Math.max(14, trackW * fillRatio), 14, 7);
  const rg = ctx.createLinearGradient(-trackW / 2, 0, trackW / 2, 0);
  rg.addColorStop(0, sem.emerald);
  rg.addColorStop(1, palette.accent);
  ctx.fillStyle = rg;
  ctx.fill();

  const count = Math.max(1, nodes.length);
  nodes.forEach((label, i) => {
    const frac = count === 1 ? 0.5 : i / (count - 1);
    const nx = -trackW / 2 + trackW * frac;
    const reached = fillRatio >= frac - 0.02;
    const nr = safeArcRadius(reached ? 26 : 20);

    ctx.beginPath();
    ctx.arc(nx, trackY, nr + 8, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(reached ? sem.emerald : palette.muted, reached ? 0.2 : 0.08);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(nx, trackY, nr, 0, Math.PI * 2);
    ctx.fillStyle = reached ? sem.emerald : palette.card;
    ctx.strokeStyle = reached ? '#FFFFFF' : hexToRgba(palette.text, 0.35);
    ctx.lineWidth = 3;
    ctx.fill();
    ctx.stroke();

    ctx.font = `900 18px ${FONT_MONO}`;
    ctx.fillStyle = reached ? getContrastText(sem.emerald) : palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`0${i + 1}`, nx, trackY + 1);

    const nL = fitTextLayout(ctx, label, isPortrait ? wrapW * 0.32 : trackW * 0.32, isPortrait ? 24 : 26, 16, {
      maxLines: 2,
    });
    ctx.fillStyle = reached ? palette.text : palette.muted;
    drawFittedLines(ctx, nL, nx, trackY + (isPortrait ? 66 : 64), 'center', 'middle');
  });

  if (subtitle) {
    const sL = fitTextLayout(ctx, subtitle, wrapW * 0.9, isPortrait ? 28 : 25, 18, {
      weight: 500,
      family: FONT_BODY,
      maxLines: 2,
    });
    ctx.fillStyle = palette.muted;
    drawFittedLines(ctx, sL, 0, isPortrait ? 186 : 164, 'center', 'middle');
  }
  if (buttonText) {
    drawGlowingCtaButton(sctx, buttonText, 0, isPortrait ? usableH * 0.34 : usableH * 0.34, {
      color: sem.emerald,
      height: isPortrait ? 74 : 66,
      fontSize: isPortrait ? 25 : 23,
      maxWidth: 360,
    });
  }

  ctx.restore();
}

/* ============================================================================
 *  30. BÖLÜNMÜŞ SİNEMATİK KAPANIŞ — Diagonal split stage + sliding beam
 * ========================================================================== */
function ctaSplitCinematicOutro(scene: CtaScene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, isPortrait } = sctx;
  const st = getCtaAnimState(sctx);
  drawCtaAtmosphere(sctx, 'minimal', palette.accent);

  const badge = getCtaFieldValue(scene, 'badge').trim();
  const title = getCtaFieldValue(scene, 'title').trim();
  const subtitle = getCtaFieldValue(scene, 'subtitle').trim();
  const channelName = getCtaFieldValue(scene, 'channelName').trim();
  const handle = getCtaFieldValue(scene, 'handle').trim();
  const scheduleNote = getCtaFieldValue(scene, 'scheduleNote').trim();
  const buttonText = getCtaFieldValue(scene, 'buttonText').trim();

  ctx.save();
  ctx.globalAlpha = st.masterAlpha;

  const splitSlide = (1 - st.enterP) * (isPortrait ? 120 : 180);

  // Diagonal right / bottom accented wedge
  ctx.save();
  ctx.beginPath();
  if (isPortrait) {
    const sy = height * 0.56 + splitSlide * 0.5;
    ctx.moveTo(0, sy + 54);
    ctx.lineTo(width, sy - 54);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
  } else {
    const sx = width * 0.56 + splitSlide;
    ctx.moveTo(sx + 80, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, height);
    ctx.lineTo(sx - 80, height);
  }
  ctx.closePath();
  const wg = ctx.createLinearGradient(0, 0, width, height);
  wg.addColorStop(0, mixHex(palette.accent, '#0F172A', 0.16));
  wg.addColorStop(1, mixHex(palette.accent, palette.background, 0.55));
  ctx.fillStyle = wg;
  ctx.fill();

  // Sliding divider beam line
  ctx.strokeStyle = hexToRgba('#FFFFFF', 0.72);
  ctx.lineWidth = 4;
  ctx.beginPath();
  if (isPortrait) {
    const sy = height * 0.56 + splitSlide * 0.5;
    ctx.moveTo(0, sy + 54);
    ctx.lineTo(width, sy - 54);
  } else {
    const sx = width * 0.56 + splitSlide;
    ctx.moveTo(sx + 80, 0);
    ctx.lineTo(sx - 80, height);
  }
  ctx.stroke();
  ctx.restore();

  const usableH = st.safeBottomY - 64;
  if (isPortrait) {
    const cx = width / 2;
    const maxW = width * 0.84;
    if (badge) {
      drawPill(ctx, badge, cx, height * 0.16, maxW, palette.accent, palette, { mono: true, dot: true, fontSize: 17 });
    }
    if (title) {
      const tL = fitTextLayout(ctx, title, maxW, 66, 30, { maxLines: 3 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, tL, cx, height * 0.29, 'center', 'middle');
    }
    if (subtitle) {
      const sL = fitTextLayout(ctx, subtitle, maxW, 30, 18, { weight: 500, family: FONT_BODY, maxLines: 2 });
      ctx.fillStyle = palette.muted;
      drawFittedLines(ctx, sL, cx, height * 0.43, 'center', 'middle');
    }

    const rCy = Math.min(height * 0.72, st.safeBottomY - 190);
    drawAvatarEmblem(ctx, cx, rCy - 60, 56, channelName || title, palette, { verified: true, accentColor: '#FFFFFF' });
    const fg = '#FFFFFF';
    if (channelName) {
      const chL = fitTextLayout(ctx, channelName, maxW, 44, 24, { maxLines: 1 });
      ctx.fillStyle = fg;
      drawFittedLines(ctx, chL, cx, rCy + 28, 'center', 'middle');
    }
    if (handle || scheduleNote) {
      ctx.font = `600 21px ${FONT_MONO}`;
      ctx.fillStyle = hexToRgba(fg, 0.84);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText([handle, scheduleNote].filter(Boolean).join(' • '), cx, rCy + 74, maxW);
    }
    if (buttonText) {
      drawGlowingCtaButton(sctx, buttonText, cx, rCy + 148, { color: '#0F172A', height: 70, fontSize: 24, maxWidth: 340 });
    }
  } else {
    const leftX = Math.max(88, width * 0.08);
    const leftW = width * 0.42;
    const midY = 48 + usableH * 0.5 + st.exitLift;
    drawCornerTicks(ctx, leftX - 24, midY - 210, leftW + 30, 420, 26, hexToRgba(palette.accent, 0.65), 2.8);

    if (badge) {
      drawPill(ctx, badge, leftX, midY - 150, leftW, palette.accent, palette, { align: 'left', mono: true, dot: true, fontSize: 15 });
    }
    if (title) {
      const tL = fitTextLayout(ctx, title, leftW, 68, 30, { maxLines: 3 });
      ctx.fillStyle = palette.text;
      drawFittedLines(ctx, tL, leftX, midY - 18, 'left', 'middle');
    }
    if (subtitle) {
      const sL = fitTextLayout(ctx, subtitle, leftW, 28, 18, { weight: 500, family: FONT_BODY, maxLines: 2 });
      ctx.fillStyle = palette.muted;
      drawFittedLines(ctx, sL, leftX, midY + 114, 'left', 'middle');
    }

    const rCx = width * 0.78;
    const fg = '#FFFFFF';
    drawAvatarEmblem(ctx, rCx, midY - 108, 68, channelName || title, palette, { verified: true, accentColor: '#0F172A' });
    if (channelName) {
      const chL = fitTextLayout(ctx, channelName, width * 0.34, 48, 26, { maxLines: 2 });
      ctx.fillStyle = fg;
      drawFittedLines(ctx, chL, rCx, midY + 8, 'center', 'middle');
    }
    if (handle || scheduleNote) {
      ctx.font = `600 22px ${FONT_MONO}`;
      ctx.fillStyle = hexToRgba(fg, 0.88);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText([handle, scheduleNote].filter(Boolean).join(' • '), rCx, midY + 62, width * 0.34);
    }
    if (buttonText) {
      drawGlowingCtaButton(sctx, buttonText, rCx, midY + 138, { color: '#0F172A', height: 68, fontSize: 23, maxWidth: 320 });
    }
  }

  ctx.restore();
}
