import { ProjectSettings, Scene, SceneTiming, getResolution } from '../types';
import { renderCardsScene } from '../scenes/cardsScene';
import { CapturedVideoSlotBox, MediaAssetEntry, SceneRenderContext } from '../scenes/common';
import { renderCtaScene } from '../scenes/ctaScene';
import { renderListScene } from '../scenes/listScene';
import { renderMediaScene } from '../scenes/mediaScene';
import { renderStatScene } from '../scenes/statScene';
import { renderTitleScene } from '../scenes/titleScene';
import { renderChartScene } from '../scenes/chartScene';
import { drawAnimatedTextLines, getScenePhase, renderTransitionFrame } from './animations';
import {
  computeTemplateChoreography,
  drawChoreographyPerimeterCue,
} from './templateChoreography';
import {
  drawRoundedRect,
  getLuminance,
  hexToRgba,
  isDrawableSource,
  setActiveWrappedTextHook,
} from './canvasHelpers';
import { resolveSceneAtTime } from './timeline';
import { renderSubtitlesFrame } from '../subtitles/subtitleRenderer';
import { SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { drawEndScreenPreviewGuides } from './endScreenSafeZone';

export interface CapturedVideoOverlayLayout {
  mediaId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fit: 'contain' | 'cover';
  focalX: number;
  focalY: number;
  radius: number;
  alpha: number;
  bgColor: string;
}

export interface RenderFrameOptions {
  ctx: CanvasRenderingContext2D;
  timings: SceneTiming[];
  settings: ProjectSettings;
  time: number;
  mediaMap: Map<string, MediaAssetEntry>;
  /** Optional media map used strictly for the outgoing scene during transitions (e.g. consecutive scenes reusing the same video). */
  previousMediaMap?: Map<string, MediaAssetEntry>;
  frequencyData: Uint8Array;
  hasAudioSource: boolean;
  isPlaying: boolean;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  /** STRICTLY editor-preview-only dashed End Screen safe-zone guides. Never pass true during export. */
  showEndScreenGuides?: boolean;
  /** True during video export so missing-media placeholders & empty boxes never appear in output video. */
  isExport?: boolean;
  /** When true, video slots are carved out as transparent regions for native hardware decode compositing. */
  punchOutVideoSlot?: boolean;
  /** When true, skips drawing scene text onto the rasterized frame so native GPU overlay animates text cleanly. */
  suppressSceneText?: boolean;
  /** Receives final screen-space slot geometry when punchOutVideoSlot succeeds for a single unrotated video slot. */
  onVideoOverlayLayout?: (layout: CapturedVideoOverlayLayout | null) => void;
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

/**
 * Releases offscreen scratch canvases back to the OS/GPU so tablet WebView RAM
 * stays lean after exports or heavy transitions.
 */
export function releaseRendererScratchBuffers(): void {
  const dispose = (c: HTMLCanvasElement | null) => {
    if (!c) return;
    c.width = 0;
    c.height = 0;
  };
  dispose(scratchPrev);
  dispose(scratchCurr);
  dispose(scratchPhase);
  scratchPrev = null;
  scratchCurr = null;
  scratchPhase = null;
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
    case 'chart':
      renderChartScene(scene, sctx);
      break;
  }
}

function withExportShadowBypass<T>(
  contexts: Array<CanvasRenderingContext2D | null | undefined>,
  isExport: boolean,
  fn: () => T
): T {
  if (!isExport) return fn();
  const patched: CanvasRenderingContext2D[] = [];
  for (const c of contexts) {
    if (!c) continue;
    try {
      c.shadowBlur = 0;
      Object.defineProperty(c, 'shadowBlur', {
        configurable: true,
        get: () => 0,
        set: () => {},
      });
      patched.push(c);
    } catch {
      // Ignore if host object disallows overriding shadowBlur
    }
  }
  try {
    return fn();
  } finally {
    for (const c of patched) {
      try {
        delete (c as unknown as { shadowBlur?: number }).shadowBlur;
      } catch {
        // Ignore cleanup failures
      }
    }
  }
}

function withSuppressTextBypass<T>(
  ctx: CanvasRenderingContext2D | null | undefined,
  suppress: boolean,
  fn: () => T
): T {
  if (!suppress || !ctx) return fn();
  const origFillText = ctx.fillText;
  const origStrokeText = ctx.strokeText;
  const noop = () => {};
  try {
    ctx.fillText = noop as typeof ctx.fillText;
    ctx.strokeText = noop as typeof ctx.strokeText;
    return fn();
  } finally {
    try {
      ctx.fillText = origFillText;
      ctx.strokeText = origStrokeText;
    } catch {
      // Ignore cleanup failures
    }
  }
}

/**
 * Draws a scene wrapped in deterministic Enter (0..0.25) + Hold (0.25..0.85 live motion) + Exit (0.85..1.0)
 * choreography so NO template across any of the 6 categories ever sits static.
 * For `media` scenes, raw image/video pixels stay strictly filter-free (`filter: 'none'`).
 */
function drawSceneWithPhase(
  scene: Scene,
  sctx: SceneRenderContext,
  punchOutSlots?: CapturedVideoSlotBox[],
  onTransform?: (layout: CapturedVideoOverlayLayout | null) => void,
  suppressSceneText = false
): void {
  const { ctx, width, height, palette, phase } = sctx;

  // Render scene into scratch buffer first for clean non-clipped hold/exit motion & shimmer
  scratchPhase = ensureScratchCanvas(scratchPhase, width, height);
  const sCtx = scratchPhase.getContext('2d');
  if (!sCtx) {
    withSuppressTextBypass(ctx, suppressSceneText, () => drawRawScene(scene, sctx));
    return;
  }

  const runInScratch = () => {
    sCtx.save();
    sCtx.filter = 'none';
    if (sctx.suppressVideoSlotDraw) {
      sCtx.clearRect(0, 0, width, height);
    }
    sCtx.fillStyle = palette.background;
    sCtx.fillRect(0, 0, width, height);

    if (!suppressSceneText && sctx.textAnimation && sctx.textAnimation !== 'normal') {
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
      withSuppressTextBypass(sCtx, suppressSceneText, () => {
        drawRawScene(scene, { ...sctx, ctx: sCtx });
      });
    } finally {
      setActiveWrappedTextHook(null);
    }
    sCtx.restore();
  };

  withExportShadowBypass([sCtx], sctx.isExport === true, runInScratch);

  const choreo = computeTemplateChoreography(scene, phase, sctx.localTime, width, height);

  if (onTransform) {
    if (
      punchOutSlots &&
      punchOutSlots.length === 1 &&
      Math.abs(choreo.rotation) < 0.002 &&
      punchOutSlots[0].w >= 4 &&
      punchOutSlots[0].h >= 4
    ) {
      const slot = punchOutSlots[0];
      const cx = width / 2 + choreo.offsetX;
      const cy = height / 2 + choreo.offsetY;
      const finalX = cx + (slot.x - width / 2) * choreo.scaleX;
      const finalY = cy + (slot.y - height / 2) * choreo.scaleY;
      const finalW = slot.w * choreo.scaleX;
      const finalH = slot.h * choreo.scaleY;
      const finalRadius = slot.radius * Math.min(choreo.scaleX, choreo.scaleY);
      onTransform({
        mediaId: slot.mediaId,
        x: finalX,
        y: finalY,
        w: finalW,
        h: finalH,
        fit: slot.fit,
        focalX: slot.focalX,
        focalY: slot.focalY,
        radius: finalRadius,
        alpha: choreo.alpha,
        bgColor: palette.background,
      });
    } else {
      onTransform(null);
    }
  }

  // Fill backdrop behind scaled/rotated/floating scene frame (skip solid fill behind transparent video hole)
  ctx.save();
  if (sctx.suppressVideoSlotDraw && punchOutSlots && punchOutSlots.length === 1) {
    ctx.clearRect(0, 0, width, height);
  } else {
    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.save();
  ctx.globalAlpha = choreo.alpha;
  // STRICT RULE: Media pixels are NEVER tinted, filtered, blurred, or distorted.
  ctx.filter = 'none';
  ctx.translate(width / 2 + choreo.offsetX, height / 2 + choreo.offsetY);
  if (choreo.rotation !== 0) {
    ctx.rotate(choreo.rotation);
  }
  ctx.scale(choreo.scaleX, choreo.scaleY);
  if (isDrawableSource(scratchPhase)) {
    ctx.drawImage(scratchPhase, -width / 2, -height / 2);
  }
  ctx.restore();

  // Subtle subject-matched perimeter cue strictly along outer frame edges/corners
  drawChoreographyPerimeterCue(
    ctx,
    scene,
    choreo,
    phase,
    sctx.localTime,
    width,
    height,
    palette.accent,
    sctx.isPortrait
  );

  ctx.restore();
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
  const bottomY = height - (isPortrait ? 156 : 36);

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

  const isExport = opts.isExport === true;
  const punchOut = Boolean(opts.punchOutVideoSlot);

  withExportShadowBypass([ctx], isExport, () => {
    const active = resolveSceneAtTime(timings, time);
    if (!active) {
      ctx.fillStyle = settings.palette.background;
      ctx.fillRect(0, 0, width, height);
      opts.onVideoOverlayLayout?.(null);
      return;
    }

    const capturedSlots: CapturedVideoSlotBox[] = [];
    const needsTransition =
      active.previous !== null &&
      active.current.scene.transition !== 'none' &&
      active.transitionProgress < 1;

    const makeCtx = (
      targetCtx: CanvasRenderingContext2D,
      scene: Scene,
      localTime: number,
      duration: number,
      allowPunchOut: boolean,
      overrideMediaMap?: Map<string, MediaAssetEntry>
    ): SceneRenderContext => ({
      ctx: targetCtx,
      width,
      height,
      format: settings.format,
      outputLanguage: settings.outputLanguage ?? 'tr',
      isPortrait,
      palette: settings.palette,
      localTime,
      duration,
      globalTime: time,
      showWaveform: settings.showWaveform,
      mediaMap: overrideMediaMap ?? mediaMap,
      phase: getScenePhase(localTime, duration, scene.motionStyle || 'smooth'),
      motionStyle: scene.motionStyle || 'smooth',
      textAnimation: scene.textAnimation || 'normal',
      backgroundMotion: settings.backgroundMotion || 'none',
      isExport,
      suppressVideoSlotDraw: allowPunchOut,
      onCaptureVideoSlotBox: allowPunchOut
        ? (slot) => {
            capturedSlots.push(slot);
          }
        : undefined,
    });

    if (!needsTransition || !active.previous) {
      ctx.save();
      ctx.filter = 'none';
      drawSceneWithPhase(
        active.current.scene,
        makeCtx(
          ctx,
          active.current.scene,
          active.localTime,
          active.current.scene.duration,
          punchOut
        ),
        punchOut ? capturedSlots : undefined,
        punchOut ? opts.onVideoOverlayLayout : undefined,
        opts.suppressSceneText === true
      );
      ctx.restore();
    } else {
      opts.onVideoOverlayLayout?.(null);
      scratchPrev = ensureScratchCanvas(scratchPrev, width, height);
      scratchCurr = ensureScratchCanvas(scratchCurr, width, height);
      const pCtx = scratchPrev.getContext('2d');
      const cCtx = scratchCurr.getContext('2d');

      if (pCtx && cCtx) {
        const prevScene = active.previous.scene;
        const currScene = active.current.scene;

        withExportShadowBypass([pCtx, cCtx], isExport, () => {
          // Render previous scene at its final settled moment & current scene live
          drawSceneWithPhase(
            prevScene,
            makeCtx(
              pCtx,
              prevScene,
              prevScene.duration,
              prevScene.duration,
              false,
              opts.previousMediaMap ?? mediaMap
            )
          );
          drawSceneWithPhase(
            currScene,
            makeCtx(cCtx, currScene, active.localTime, currScene.duration, false, mediaMap)
          );

          renderTransitionFrame(
            ctx,
            scratchPrev!,
            scratchCurr!,
            width,
            height,
            currScene.transition,
            active.transitionProgress,
            settings.palette,
            currScene.transitionDirection || 'left'
          );
        });
      } else {
        drawSceneWithPhase(
          active.current.scene,
          makeCtx(ctx, active.current.scene, active.localTime, active.current.scene.duration, false)
        );
      }
    }

    // Optional bottom live audio waveform (real AnalyserNode data)
    drawWaveformBar(ctx, width, height, settings, frequencyData, hasAudioSource, isPlaying);

    // Word-by-word karaoke subtitles rendered cleanly on top
    if (opts.subtitles && opts.subtitleStyle) {
      renderSubtitlesFrame({
        ctx,
        width,
        height,
        isPortrait,
        timeSec: time,
        segments: opts.subtitles,
        style: opts.subtitleStyle,
        hasBottomWaveform: settings.showWaveform,
        isExport,
      });
    }

    // Strictly preview-only dashed End Screen safe-zone guides (NEVER rendered during export)
    if (
      opts.showEndScreenGuides === true &&
      !isPortrait &&
      active.current.scene.type === 'cta' &&
      active.current.scene.endScreenSafeZone !== false
    ) {
      drawEndScreenPreviewGuides(ctx, width, height);
    }
  });
}
