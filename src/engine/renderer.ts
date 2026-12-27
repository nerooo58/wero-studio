import { ProjectSettings, Scene, SceneTiming, getResolution } from '../types';
import { renderCardsScene } from '../scenes/cardsScene';
import { MediaAssetEntry, SceneRenderContext } from '../scenes/common';
import { renderCtaScene } from '../scenes/ctaScene';
import { renderListScene } from '../scenes/listScene';
import { renderMediaScene } from '../scenes/mediaScene';
import { renderStatScene } from '../scenes/statScene';
import { renderTitleScene } from '../scenes/titleScene';
import { drawAnimatedTextLines, getScenePhase, renderTransitionFrame } from './animations';
import {
  drawRoundedRect,
  getLuminance,
  hexToRgba,
  setActiveWrappedTextHook,
} from './canvasHelpers';
import { resolveSceneAtTime } from './timeline';

export interface RenderFrameOptions {
  ctx: CanvasRenderingContext2D;
  timings: SceneTiming[];
  settings: ProjectSettings;
  time: number;
  mediaMap: Map<string, MediaAssetEntry>;
  frequencyData: Uint8Array;
  hasAudioSource: boolean;
  isPlaying: boolean;
}

// Reusable scratch buffers for smooth transitions & phase transforms
let scratchPrev: HTMLCanvasElement | null = null;
let scratchCurr: HTMLCanvasElement | null = null;
let scratchPhase: HTMLCanvasElement | null = null;

function ensureScratchCanvas(
  existing: HTMLCanvasElement | null,
  width: number,
  height: number
): HTMLCanvasElement {
  if (typeof document === 'undefined') {
    throw new Error('Canvas ortamı kullanılamıyor');
  }
  const c = existing ?? document.createElement('canvas');
  if (c.width !== width || c.height !== height) {
    c.width = width;
    c.height = height;
  }
  return c;
}

function drawRawScene(scene: Scene, sctx: SceneRenderContext): void {
  switch (scene.type) {
    case 'title':
      renderTitleScene(scene, sctx);
      break;
    case 'media':
      renderMediaScene(scene, sctx);
      break;
    case 'cards':
      renderCardsScene(scene, sctx);
      break;
    case 'list':
      renderListScene(scene, sctx);
      break;
    case 'stat':
      renderStatScene(scene, sctx);
      break;
    case 'cta':
      renderCtaScene(scene, sctx);
      break;
  }
}

/**
 * Draws a scene wrapped in deterministic Enter (0..0.25) + Hold (0.25..0.85 live motion) + Exit (0.85..1.0)
 * choreography so NO template across any of the 6 categories ever sits static.
 * For `media` scenes, raw image/video pixels stay strictly filter-free (`filter: 'none'`).
 */
function drawSceneWithPhase(scene: Scene, sctx: SceneRenderContext): void {
  const { ctx, width, height, palette, phase } = sctx;

  // Render scene into scratch buffer first for clean non-clipped hold/exit motion & shimmer
  scratchPhase = ensureScratchCanvas(scratchPhase, width, height);
  const sCtx = scratchPhase.getContext('2d');
  if (!sCtx) {
    drawRawScene(scene, sctx);
    return;
  }

  sCtx.save();
  sCtx.filter = 'none';
  sCtx.fillStyle = palette.background;
  sCtx.fillRect(0, 0, width, height);

  if (sctx.textAnimation && sctx.textAnimation !== 'normal') {
    setActiveWrappedTextHook((tCtx, text, x, y, maxW, lh, opts) =>
      drawAnimatedTextLines(tCtx, text, x, y, maxW, lh, {
        align: opts?.align,
        baseline: opts?.baseline,
        maxLines: opts?.maxLines,
        phase: sctx.phase,
        textAnimation: sctx.textAnimation,
        motionStyle: sctx.motionStyle,
        accentColor: palette.accent,
      })
    );
  }
  try {
    drawRawScene(scene, { ...sctx, ctx: sCtx });
  } finally {
    setActiveWrappedTextHook(null);
  }
  sCtx.restore();

  // Fill backdrop behind scaled/floating scene frame
  ctx.save();
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  if (scene.type === 'media') {
    // STRICT RULE: Media pixels are NEVER tinted, filtered, shimmered, or distorted.
    // Only gentle outer entrance/exit settle transform and opacity.
    const enterScale = 0.97 + 0.03 * Math.min(1.02, phase.enterEased);
    const exitScale = 1 - phase.exitEased * 0.035;
    const scale = enterScale * exitScale;
    const alpha = Math.min(1, 0.2 + phase.enterRaw * 0.95) * (1 - phase.exitEased * 0.45);

    ctx.globalAlpha = alpha;
    ctx.filter = 'none';
    ctx.translate(width / 2, height / 2);
    ctx.scale(scale, scale);
    ctx.drawImage(scratchPhase, -width / 2, -height / 2);
  } else {
    // Non-media scenes: lively deterministic breathe + micro-float during Hold & clean Exit pull
    const exitLiftY = -phase.exitEased * 44;
    const exitScale = 1 - phase.exitEased * 0.045;
    const holdScale = phase.breatheScale;
    const floatY = phase.floatY * 0.55;
    const scale = holdScale * exitScale;
    const alpha = 1 - phase.exitEased * 0.55;

    ctx.globalAlpha = Math.max(0.05, alpha);
    ctx.translate(width / 2, height / 2 + floatY + exitLiftY);
    ctx.scale(scale, scale);
    ctx.drawImage(scratchPhase, -width / 2, -height / 2);
  }
  ctx.restore();

  // Subtle top hairline scene progress indicator driven deterministically by phase.progress
  ctx.save();
  ctx.fillStyle = hexToRgba(palette.accent, scene.type === 'media' ? 0.55 : 0.72);
  ctx.fillRect(0, 0, width * phase.progress, sctx.isPortrait ? 6 : 4);
  ctx.restore();

  // Subtle traveling chrome accent dot/glint along top bar during hold (never over user media)
  if (scene.type !== 'media' && phase.phaseName === 'hold') {
    const sheenX = phase.shimmerPos * width;
    const sheenW = Math.min(260, width * 0.16);
    const sheenGrad = ctx.createLinearGradient(sheenX - sheenW, 0, sheenX + sheenW, 0);
    sheenGrad.addColorStop(0, hexToRgba(palette.accent, 0));
    sheenGrad.addColorStop(0.5, hexToRgba(palette.accent, 0.065));
    sheenGrad.addColorStop(1, hexToRgba(palette.accent, 0));
    ctx.save();
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(sheenX - sheenW, 0, sheenW * 2, height);
    ctx.restore();
  }
}

function drawWaveformBar(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  settings: ProjectSettings,
  frequencyData: Uint8Array,
  hasAudioSource: boolean,
  isPlaying: boolean
): void {
  if (!settings.showWaveform) return;

  const isPortrait = settings.format === '9:16';
  const isLight = getLuminance(settings.palette.background) > 0.56;

  const barCount = isPortrait ? 40 : 64;
  const maxBarH = isPortrait ? 78 : 60;
  const barW = isPortrait ? 10 : 12;
  const gap = isPortrait ? 10 : 11;
  const totalW = barCount * barW + (barCount - 1) * gap;
  const startX = (width - totalW) / 2;
  const bottomY = height - (isPortrait ? 46 : 36);

  ctx.save();

  const pillPadX = 24;
  const pillPadY = 14;
  ctx.fillStyle = hexToRgba(settings.palette.background, isLight ? 0.72 : 0.64);
  drawRoundedRect(
    ctx,
    startX - pillPadX,
    bottomY - maxBarH - pillPadY,
    totalW + pillPadX * 2,
    maxBarH + pillPadY * 2,
    18
  );
  ctx.fill();
  ctx.strokeStyle = hexToRgba(settings.palette.text, isLight ? 0.08 : 0.08);
  ctx.lineWidth = 1;
  drawRoundedRect(
    ctx,
    startX - pillPadX,
    bottomY - maxBarH - pillPadY,
    totalW + pillPadX * 2,
    maxBarH + pillPadY * 2,
    18
  );
  ctx.stroke();

  const binCount = frequencyData.length || 1;
  for (let i = 0; i < barCount; i++) {
    const normIdx = Math.abs((i - (barCount - 1) / 2) / ((barCount - 1) / 2));
    const binIdx = Math.min(binCount - 1, Math.floor(normIdx * Math.min(binCount - 1, 28)));
    const raw = hasAudioSource && isPlaying ? frequencyData[binIdx] / 255 : 0;
    const h = Math.max(5, Math.round(raw * maxBarH));
    const x = startX + i * (barW + gap);
    const y = bottomY - h / 2 - maxBarH / 2;

    ctx.fillStyle = raw > 0.05 ? settings.palette.accent : hexToRgba(settings.palette.muted, 0.4);
    drawRoundedRect(ctx, x, y, barW, h, barW / 2);
    ctx.fill();
  }

  ctx.restore();
}

export function renderFrame(opts: RenderFrameOptions): void {
  const { ctx, timings, settings, time, mediaMap, frequencyData, hasAudioSource, isPlaying } = opts;
  const { width, height } = getResolution(settings.format);
  const isPortrait = settings.format === '9:16';

  const active = resolveSceneAtTime(timings, time);
  if (!active) {
    ctx.fillStyle = settings.palette.background;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const makeCtx = (
    targetCtx: CanvasRenderingContext2D,
    scene: Scene,
    localTime: number,
    duration: number
  ): SceneRenderContext => ({
    ctx: targetCtx,
    width,
    height,
    format: settings.format,
    isPortrait,
    palette: settings.palette,
    localTime,
    duration,
    globalTime: time,
    showWaveform: settings.showWaveform,
    mediaMap,
    phase: getScenePhase(localTime, duration, scene.motionStyle || 'smooth'),
    motionStyle: scene.motionStyle || 'smooth',
    textAnimation: scene.textAnimation || 'normal',
    backgroundMotion: settings.backgroundMotion || 'none',
  });

  const needsTransition =
    active.previous !== null &&
    active.current.scene.transition !== 'none' &&
    active.transitionProgress < 1;

  if (!needsTransition || !active.previous) {
    ctx.save();
    ctx.filter = 'none';
    drawSceneWithPhase(
      active.current.scene,
      makeCtx(ctx, active.current.scene, active.localTime, active.current.scene.duration)
    );
    ctx.restore();
  } else {
    scratchPrev = ensureScratchCanvas(scratchPrev, width, height);
    scratchCurr = ensureScratchCanvas(scratchCurr, width, height);
    const pCtx = scratchPrev.getContext('2d');
    const cCtx = scratchCurr.getContext('2d');

    if (pCtx && cCtx) {
      const prevScene = active.previous.scene;
      const currScene = active.current.scene;

      // Render previous scene at its final settled moment & current scene live
      drawSceneWithPhase(prevScene, makeCtx(pCtx, prevScene, prevScene.duration, prevScene.duration));
      drawSceneWithPhase(currScene, makeCtx(cCtx, currScene, active.localTime, currScene.duration));

      renderTransitionFrame(
        ctx,
        scratchPrev,
        scratchCurr,
        width,
        height,
        currScene.transition,
        active.transitionProgress,
        settings.palette
      );
    } else {
      drawSceneWithPhase(
        active.current.scene,
        makeCtx(ctx, active.current.scene, active.localTime, active.current.scene.duration)
      );
    }
  }

  // Optional bottom live audio waveform (real AnalyserNode data)
  drawWaveformBar(ctx, width, height, settings, frequencyData, hasAudioSource, isPlaying);
}
