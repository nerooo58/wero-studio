import {
  drawContrastScrimIfNeeded,
  drawRoundedRect,
  evaluateBackdropContrastProtection,
  getContrastText,
  hexToRgba,
  sampleCanvasRegionLuminance,
} from '../engine/canvasHelpers';
import { easeOutCubic } from '../engine/easing';
import { SubtitleSegment, SubtitleStyle, SubtitleWord } from './types';

export interface RenderSubtitlesOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  isPortrait: boolean;
  timeSec: number;
  segments: SubtitleSegment[];
  style: SubtitleStyle;
  hasBottomWaveform: boolean;
  isExport?: boolean;
}

interface PositionedWord {
  word: SubtitleWord;
  displayText: string;
  isActive: boolean;
  popScale: number;
  baseWidth: number;
}

// Canonical easeOutCubic imported from ../engine/easing

function buildFontString(fontSize: number): string {
  return `800 ${Math.round(fontSize)}px "Plus Jakarta Sans", "Inter", system-ui, sans-serif`;
}

/**
 * Draws word-by-word karaoke subtitles directly onto the 2D Canvas for both
 * live preview and MediaRecorder video export without altering underlying media.
 */
export function renderSubtitlesFrame(opts: RenderSubtitlesOptions): void {
  const { ctx, width, height, isPortrait, timeSec, segments, style, hasBottomWaveform, isExport } = opts;
  if (!style.enabled || segments.length === 0) return;

  // Apply global sync offset (+offsetSec delays subtitles; -offsetSec advances them)
  const shiftedTime = timeSec - style.offsetSec;

  const activeSegment = (() => {
    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i];
      if (shiftedTime >= seg.startSec - 0.002 && shiftedTime <= seg.endSec + 0.002) {
        return seg;
      }
    }
    return undefined;
  })();
  if (!activeSegment || activeSegment.words.length === 0) return;

  // Resolve active word index cleanly via reverse scan so touching/overlapping bounds never flicker
  let activeWordIdx = -1;
  for (let i = activeSegment.words.length - 1; i >= 0; i--) {
    const w = activeSegment.words[i];
    if (shiftedTime >= w.startSec - 0.002 && shiftedTime <= w.endSec + 0.002) {
      activeWordIdx = i;
      break;
    }
  }
  if (activeWordIdx === -1) {
    for (let i = activeSegment.words.length - 1; i >= 0; i--) {
      if (shiftedTime >= activeSegment.words[i].startSec - 0.002) {
        activeWordIdx = i;
        break;
      }
    }
    if (activeWordIdx === -1) activeWordIdx = 0;
  }

  // Slice into deterministic pages of `wordsPerLine` so words stay steady while reading
  const wordsPerPage = Math.max(2, Math.min(7, Math.round(style.wordsPerLine)));
  const pageIdx = Math.floor(activeWordIdx / wordsPerPage);
  const pageStart = pageIdx * wordsPerPage;
  const pageWords = activeSegment.words.slice(pageStart, pageStart + wordsPerPage);
  const localActiveIdx = activeWordIdx - pageStart;
  if (pageWords.length === 0) return;

  const isUppercase = style.preset === 'shorts_bold';
  // Keep 9:16 subtitles safely inside Shorts/Reels left/right icon zones (~118px margins each side)
  const maxSafeWidth = width * (isPortrait ? 0.78 : 0.78);
  let fontSize = Math.max(24, Math.min(110, style.fontSize));

  const prepareMeasuredRows = (fs: number): { rows: PositionedWord[][]; spaceW: number; lineHeight: number } => {
    ctx.font = buildFontString(fs);
    const spaceW = ctx.measureText(' ').width * 1.15;

    const prepared: PositionedWord[] = pageWords.map((w, idx) => {
      const displayText = isUppercase ? w.text.toLocaleUpperCase('tr-TR') : w.text;
      const isActive = idx === localActiveIdx;
      const wordSpan = Math.max(0.08, w.endSec - w.startSec);
      const progress = Math.max(0, Math.min(1, (shiftedTime - w.startSec) / wordSpan));
      const popEase = easeOutCubic(Math.min(1, progress * 3.4));
      const maxBoost = style.preset === 'neon_pop' ? 0.14 : 0.12;
      const popScale = isActive ? 1 + maxBoost * popEase : 1;
      const baseWidth = ctx.measureText(displayText).width;
      return {
        word: w,
        displayText,
        isActive,
        popScale,
        baseWidth,
      };
    });

    const rows: PositionedWord[][] = [];
    let currentRow: PositionedWord[] = [];
    let currentRowW = 0;

    for (const pw of prepared) {
      const neededW = pw.baseWidth * (pw.isActive ? 1.12 : 1.0) + (style.preset === 'box_highlight' && pw.isActive ? fs * 0.36 : 0);
      const nextW = currentRow.length === 0 ? neededW : currentRowW + spaceW + neededW;
      if (currentRow.length > 0 && nextW > maxSafeWidth) {
        rows.push(currentRow);
        currentRow = [pw];
        currentRowW = neededW;
      } else {
        currentRow.push(pw);
        currentRowW = nextW;
      }
    }
    if (currentRow.length > 0) {
      rows.push(currentRow);
    }

    return {
      rows,
      spaceW,
      lineHeight: fs * 1.32,
    };
  };

  // Overflow protection: shrink font smoothly if a single long word or 3+ wrapped rows would crowd screen
  let layout = prepareMeasuredRows(fontSize);
  while (layout.rows.length > 2 && fontSize > 26) {
    fontSize = Math.max(26, Math.round(fontSize * 0.88));
    layout = prepareMeasuredRows(fontSize);
  }

  // Also ensure widest single row fits inside maxSafeWidth
  const computeRowWidth = (row: PositionedWord[], spaceW: number): number => {
    const padExtra = style.preset === 'box_highlight' ? fontSize * 0.36 : 0;
    return row.reduce((acc, pw, i) => {
      const w = pw.baseWidth * (pw.isActive ? 1.12 : 1) + (pw.isActive ? padExtra : 0);
      return acc + w + (i > 0 ? spaceW : 0);
    }, 0);
  };

  const widestRow = Math.max(...layout.rows.map((r) => computeRowWidth(r, layout.spaceW)), 0);
  if (widestRow > maxSafeWidth && widestRow > 0) {
    const shrinkRatio = maxSafeWidth / widestRow;
    fontSize = Math.max(22, Math.floor(fontSize * shrinkRatio));
    layout = prepareMeasuredRows(fontSize);
  }

  const totalBlockH = layout.rows.length * layout.lineHeight;
  let topY: number;
  if (style.positionY === 'top') {
    topY = isPortrait ? 185 : 96;
  } else if (style.positionY === 'center') {
    topY = (height - totalBlockH) / 2;
  } else {
    // 'bottom' — keep clear of waveform pill AND 9:16 Shorts/Reels bottom UI overlay
    const bottomClearance = hasBottomWaveform
      ? isPortrait
        ? 305
        : 192
      : isPortrait
        ? 250
        : 112;
    topY = height - bottomClearance - totalBlockH;
  }

  ctx.save();
  ctx.font = buildFontString(fontSize);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const boxPadX = Math.round(fontSize * 0.36);
  const boxPadY = Math.round(fontSize * 0.18);
  const maxRowW = Math.max(...layout.rows.map((r) => computeRowWidth(r, layout.spaceW)), 0);
  const barW = Math.min(width - (isPortrait ? 120 : 48), maxRowW + boxPadX * 2.2);
  const barH = totalBlockH + boxPadY * 1.4;
  const barX = (width - barW) / 2;
  const barY = topY - boxPadY * 0.7;

  // Clean bar preset draws a cohesive backdrop behind the whole phrase;
  // other presets evaluate actual rendered canvas contrast and add a sleek protective pill only when needed.
  let autoDecision = evaluateBackdropContrastProtection(
    sampleCanvasRegionLuminance(ctx, barX, barY, barW, barH),
    style.textColor
  );

  if (style.preset === 'clean_bar') {
    ctx.save();
    ctx.fillStyle = hexToRgba(style.boxColor, 0.84);
    drawRoundedRect(ctx, barX, barY, barW, barH, Math.min(26, fontSize * 0.42));
    ctx.fill();
    ctx.strokeStyle = hexToRgba('#FFFFFF', 0.14);
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, barX, barY, barW, barH, Math.min(26, fontSize * 0.42));
    ctx.stroke();
    ctx.restore();
  } else if (autoDecision.needsBackdrop) {
    autoDecision = drawContrastScrimIfNeeded(
      ctx,
      barX,
      barY,
      barW,
      barH,
      style.textColor,
      Math.min(24, fontSize * 0.38)
    );
  }

  layout.rows.forEach((row, rowIdx) => {
    const rowY = topY + rowIdx * layout.lineHeight + layout.lineHeight / 2;
    const rowTotalW = computeRowWidth(row, layout.spaceW);
    let cursorX = (width - rowTotalW) / 2;

    row.forEach((pw, wordIdx) => {
      const boxExtra = style.preset === 'box_highlight' && pw.isActive ? fontSize * 0.36 : 0;
      const wordSlotW = pw.baseWidth * (pw.isActive ? 1.12 : 1) + boxExtra;
      const wordCenterX = cursorX + wordSlotW / 2;

      ctx.save();
      ctx.translate(wordCenterX, rowY);
      ctx.scale(pw.popScale, pw.popScale);

      if (style.preset === 'box_highlight' && pw.isActive) {
        const pillW = pw.baseWidth + fontSize * 0.44;
        const pillH = fontSize * 1.16;
        ctx.fillStyle = style.activeColor;
        if (!isExport) {
          ctx.shadowColor = hexToRgba(style.activeColor, 0.45);
          ctx.shadowBlur = 18;
        } else {
          ctx.shadowBlur = 0;
        }
        drawRoundedRect(ctx, -pillW / 2, -pillH / 2, pillW, pillH, Math.min(18, fontSize * 0.28));
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.fillStyle = getContrastText(style.activeColor);
        ctx.fillText(pw.displayText, 0, 1);
      } else {
        // High-contrast outline + shadow automatically reinforced when backdrop is bright or noisy
        const strokeScale = autoDecision.needsBackdrop ? 0.18 : 0.15;
        const strokeW = Math.max(5, Math.round(fontSize * strokeScale));
        ctx.strokeStyle = autoDecision.outlineColor;
        ctx.lineWidth = strokeW;

        if (isExport) {
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
        } else if (style.preset === 'neon_pop' && pw.isActive) {
          ctx.shadowColor = hexToRgba(style.activeColor, 0.85);
          ctx.shadowBlur = 24;
          ctx.shadowOffsetY = 0;
        } else {
          ctx.shadowColor = autoDecision.boostShadow ? 'rgba(0, 0, 0, 0.72)' : 'rgba(0, 0, 0, 0.55)';
          ctx.shadowBlur = autoDecision.boostShadow ? 14 : 10;
          ctx.shadowOffsetY = 3;
        }

        if (style.preset !== 'clean_bar') {
          ctx.strokeText(pw.displayText, 0, 0);
        }

        ctx.shadowBlur = !isExport && pw.isActive && style.preset === 'neon_pop' ? 18 : 0;
        ctx.fillStyle = pw.isActive ? style.activeColor : style.textColor;
        ctx.fillText(pw.displayText, 0, 0);
      }

      ctx.restore();
      cursorX += wordSlotW + (wordIdx < row.length - 1 ? layout.spaceW : 0);
    });
  });

  ctx.restore();
}
