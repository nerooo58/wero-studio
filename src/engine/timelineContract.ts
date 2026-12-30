import {
  ExportFps,
  ExportResolution,
  ProjectSettings,
  Scene,
  SceneTiming,
  getExportOutputResolution,
} from '../types';
import { SubtitleSegment, SubtitleStyle } from '../subtitles/types';

/**
 * Wero Studio Single-Engine Export Architecture — Phase 1
 * Deterministic timeline contract shared identically by preview & native GL shader export.
 *
 * Design guarantees:
 * - Single microsecond clock source: integer frameIndex / fps -> presentationTimeUs.
 * - Single JS text layout pass: word boxes emitted once as JSON (no measureText vs Paint drift).
 * - Fixed 64–96 MB texture atlas budget tracker with LRU eviction and RGB565 preference for opaque layers.
 * - Core declarative templates routed to GPU GlShaderProgram; unmigrated templates safely flagged
 *   for legacy BitmapOverlay fallback without silent breakage.
 */

export const TIMELINE_CONTRACT_VERSION = 1;
export const MAX_CONCURRENT_VIDEO_DECODERS = 2;
export const MIN_TEXTURE_ATLAS_BUDGET_BYTES = 64 * 1024 * 1024;
export const DEFAULT_TEXTURE_ATLAS_BUDGET_BYTES = 80 * 1024 * 1024;
export const MAX_TEXTURE_ATLAS_BUDGET_BYTES = 96 * 1024 * 1024;

export type ContractEasingType =
  | 'linear'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'spring';

export type ContractTransitionType = 'none' | 'fade' | 'slide' | 'zoom';
export type ContractSlideDirection = 'left' | 'right' | 'up' | 'down';

export type CoreDeclarativeTemplateKind =
  | 'title'
  | 'stat'
  | 'lower_third'
  | 'subtitle'
  | 'cta_outro';

export type TemplateEngineRoute = 'gl_shader' | 'legacy_bitmap_fallback';

export interface DeclarativeTransform {
  x: number; // normalized NDC offset [-2, 2]
  y: number; // normalized NDC offset [-2, 2]
  scale: number; // uniform scale multiplier [0.05, 4]
  rotationDeg: number; // Z-axis rotation in degrees
  alpha: number; // opacity [0, 1]
}

export interface DeclarativeKeyframe {
  timeUs: number; // local layer time in integer microseconds
  easing: ContractEasingType;
  transform: DeclarativeTransform;
}

export interface DeclarativeTransitionSpec {
  type: ContractTransitionType;
  direction?: ContractSlideDirection;
  durationUs: number;
  easing: ContractEasingType;
}

export interface WordLayoutBox {
  text: string;
  x: number; // pixel x relative to target output frame
  y: number; // pixel y (top of box) relative to target output frame
  width: number; // pixel width
  height: number; // pixel height
  lineIndex: number;
  startUs: number; // timeline-aligned presentation time (microseconds)
  endUs: number;
  normalColor: string;
  highlightColor: string;
  boxColor?: string;
  strokeColor?: string;
  fontSizePx: number;
  highlightMode: 'color_sweep' | 'box_pop' | 'neon_glow' | 'none';
}

export interface DeclarativeSubtitleLayer {
  id: string;
  segmentId: string;
  startUs: number;
  endUs: number;
  preset: SubtitleStyle['preset'];
  fontSizePx: number;
  positionY: SubtitleStyle['positionY'];
  needsAlpha: true;
  pixelFormat: 'ARGB_8888';
  words: WordLayoutBox[];
  keyframes: DeclarativeKeyframe[];
}

export interface DeclarativeTemplateLayer {
  id: string;
  sceneId: string;
  templateId: number;
  templateKind: CoreDeclarativeTemplateKind | 'legacy';
  route: TemplateEngineRoute;
  startUs: number;
  endUs: number;
  needsAlpha: boolean;
  pixelFormat: 'ARGB_8888' | 'RGB565';
  titleBoxes: WordLayoutBox[];
  subtitleBoxes: WordLayoutBox[];
  accentColor: string;
  backgroundColor: string;
  keyframes: DeclarativeKeyframe[];
  transitionIn: DeclarativeTransitionSpec;
  transitionOut: DeclarativeTransitionSpec;
}

export interface DeclarativeTimelineClip {
  id: string;
  sceneId: string;
  kind: 'video' | 'image';
  startUs: number;
  endUs: number;
  durationUs: number;
  needsAlpha: false;
  pixelFormat: 'RGB565';
  transitionIn: DeclarativeTransitionSpec;
  transitionOut: DeclarativeTransitionSpec;
}

export interface TimelineParitySummary {
  totalScenes: number;
  glShaderScenes: number;
  legacyFallbackScenes: number;
  coreTemplateKindsPresent: CoreDeclarativeTemplateKind[];
  hasUnmigratedTemplates: boolean;
  recommendedEngineRoute: TemplateEngineRoute;
}

export interface TimelineContractPayload {
  contractVersion: number;
  fps: number;
  width: number;
  height: number;
  durationUs: number;
  maxConcurrentDecoders: number;
  textureAtlasBudgetBytes: number;
  glShaderEngineEnabled: boolean;
  clips: DeclarativeTimelineClip[];
  layers: DeclarativeTemplateLayer[];
  subtitles: DeclarativeSubtitleLayer[];
  parity: TimelineParitySummary;
}

// ============================================================================
// Single Clock Source (integer microseconds, zero floating drift)
// ============================================================================

export function frameIndexToPresentationTimeUs(frameIndex: number, fps: number): number {
  const safeFps = Math.max(1, Math.round(fps || 30));
  const safeFrame = Math.max(0, Math.round(frameIndex || 0));
  return Math.round((safeFrame * 1_000_000) / safeFps);
}

export function secondsToFrameAlignedUs(seconds: number, fps: number): number {
  const safeFps = Math.max(1, Math.round(fps || 30));
  const safeSec = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const frameIndex = Math.round(safeSec * safeFps);
  return frameIndexToPresentationTimeUs(frameIndex, safeFps);
}

export function msToFrameAlignedUs(ms: number, fps: number): number {
  return secondsToFrameAlignedUs(ms / 1000, fps);
}

// ============================================================================
// Shared Easing & Keyframe Evaluator (identical math in TS & Kotlin GL)
// ============================================================================

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function evaluateContractEasing(t: number, easing: ContractEasingType): number {
  const x = clamp01(t);
  switch (easing) {
    case 'linear':
      return x;
    case 'easeInCubic':
      return x * x * x;
    case 'easeOutCubic': {
      const inv = 1 - x;
      return 1 - inv * inv * inv;
    }
    case 'easeInOutCubic':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'spring': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
  }
}

export const IDENTITY_TRANSFORM: DeclarativeTransform = {
  x: 0,
  y: 0,
  scale: 1,
  rotationDeg: 0,
  alpha: 1,
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function evaluateDeclarativeTransform(
  keyframes: DeclarativeKeyframe[],
  localTimeUs: number
): DeclarativeTransform {
  if (!keyframes || keyframes.length === 0) {
    return { ...IDENTITY_TRANSFORM };
  }
  const tUs = Math.max(0, Math.round(localTimeUs));
  if (keyframes.length === 1 || tUs <= keyframes[0].timeUs) {
    return { ...keyframes[0].transform };
  }
  const last = keyframes[keyframes.length - 1];
  if (tUs >= last.timeUs) {
    return { ...last.transform };
  }

  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    if (tUs >= a.timeUs && tUs <= b.timeUs) {
      const span = Math.max(1, b.timeUs - a.timeUs);
      const eased = evaluateContractEasing((tUs - a.timeUs) / span, b.easing);
      return {
        x: lerp(a.transform.x, b.transform.x, eased),
        y: lerp(a.transform.y, b.transform.y, eased),
        scale: Math.max(0.05, lerp(a.transform.scale, b.transform.scale, eased)),
        rotationDeg: lerp(a.transform.rotationDeg, b.transform.rotationDeg, eased),
        alpha: clamp01(lerp(a.transform.alpha, b.transform.alpha, eased)),
      };
    }
  }

  return { ...last.transform };
}

// ============================================================================
// Texture Atlas Fixed Budget Tracker (64–96 MB, LRU eviction, RGB565 support)
// ============================================================================

export function clampAtlasBudgetBytes(requestedBytes?: number): number {
  if (typeof requestedBytes !== 'number' || !Number.isFinite(requestedBytes)) {
    return DEFAULT_TEXTURE_ATLAS_BUDGET_BYTES;
  }
  return Math.max(
    MIN_TEXTURE_ATLAS_BUDGET_BYTES,
    Math.min(MAX_TEXTURE_ATLAS_BUDGET_BYTES, Math.round(requestedBytes))
  );
}

export function choosePreferredPixelFormat(needsAlpha: boolean): 'ARGB_8888' | 'RGB565' {
  return needsAlpha ? 'ARGB_8888' : 'RGB565';
}

export function clampTextureSizeToOutput(
  requestedW: number,
  requestedH: number,
  outputWidth: number,
  outputHeight: number
): { width: number; height: number; wasClamped: boolean } {
  const maxLong = Math.max(outputWidth, outputHeight);
  const maxShort = Math.min(outputWidth, outputHeight);
  // Strict 2 GB RAM guard: when outputting <= 1080p, never allow 4K-sized textures into GL memory
  const capLong = maxLong <= 1920 ? 1920 : maxLong;
  const capShort = maxShort <= 1080 ? 1080 : maxShort;

  const w = Math.max(1, Math.round(requestedW));
  const h = Math.max(1, Math.round(requestedH));
  const isLandscape = w >= h;
  const limitW = isLandscape ? capLong : capShort;
  const limitH = isLandscape ? capShort : capLong;

  if (w <= limitW && h <= limitH) {
    return { width: w, height: h, wasClamped: false };
  }
  const scale = Math.min(limitW / w, limitH / h);
  return {
    width: Math.max(1, Math.floor(w * scale)),
    height: Math.max(1, Math.floor(h * scale)),
    wasClamped: true,
  };
}

export interface AtlasEntryRecord {
  key: string;
  width: number;
  height: number;
  pixelFormat: 'ARGB_8888' | 'RGB565';
  byteSize: number;
  lastUsedTick: number;
}

export class TextureAtlasBudgetTracker {
  public readonly budgetBytes: number;
  private readonly entries = new Map<string, AtlasEntryRecord>();
  private usedBytes = 0;
  private tick = 0;
  private evictedCount = 0;

  constructor(budgetBytes: number = DEFAULT_TEXTURE_ATLAS_BUDGET_BYTES) {
    this.budgetBytes = clampAtlasBudgetBytes(budgetBytes);
  }

  public get currentUsedBytes(): number {
    return this.usedBytes;
  }

  public get entryCount(): number {
    return this.entries.size;
  }

  public get totalEvicted(): number {
    return this.evictedCount;
  }

  public has(key: string): boolean {
    return this.entries.has(key);
  }

  public touch(key: string): AtlasEntryRecord | null {
    const existing = this.entries.get(key);
    if (!existing) return null;
    existing.lastUsedTick = ++this.tick;
    return existing;
  }

  public put(params: {
    key: string;
    width: number;
    height: number;
    needsAlpha: boolean;
    outputWidth: number;
    outputHeight: number;
  }): { entry: AtlasEntryRecord; evictedKeys: string[]; wasClamped: boolean } {
    const clamped = clampTextureSizeToOutput(
      params.width,
      params.height,
      params.outputWidth,
      params.outputHeight
    );
    const pixelFormat = choosePreferredPixelFormat(params.needsAlpha);
    const bytesPerPixel = pixelFormat === 'RGB565' ? 2 : 4;
    const byteSize = clamped.width * clamped.height * bytesPerPixel;

    // Remove previous record for the same key first
    const prev = this.entries.get(params.key);
    if (prev) {
      this.usedBytes -= prev.byteSize;
      this.entries.delete(params.key);
    }

    const evictedKeys: string[] = [];
    while (this.usedBytes + byteSize > this.budgetBytes && this.entries.size > 0) {
      let oldestKey: string | null = null;
      let oldestTick = Number.POSITIVE_INFINITY;
      for (const [k, rec] of this.entries.entries()) {
        if (rec.lastUsedTick < oldestTick) {
          oldestTick = rec.lastUsedTick;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const victim = this.entries.get(oldestKey);
      if (victim) {
        this.usedBytes -= victim.byteSize;
      }
      this.entries.delete(oldestKey);
      this.evictedCount++;
      evictedKeys.push(oldestKey);
    }

    const entry: AtlasEntryRecord = {
      key: params.key,
      width: clamped.width,
      height: clamped.height,
      pixelFormat,
      byteSize,
      lastUsedTick: ++this.tick,
    };
    this.entries.set(params.key, entry);
    this.usedBytes += byteSize;
    return { entry, evictedKeys, wasClamped: clamped.wasClamped };
  }

  public releaseAll(): void {
    this.entries.clear();
    this.usedBytes = 0;
  }
}

// ============================================================================
// Core Declarative Template Parity Mapping (Phase 1)
// ============================================================================

export function classifyCoreDeclarativeTemplate(scene: Scene): CoreDeclarativeTemplateKind | null {
  if (scene.type === 'title') return 'title';
  if (scene.type === 'stat') return 'stat';
  if (scene.type === 'cta') return 'cta_outro';
  if (scene.type === 'media') {
    if (scene.layout === 'framed' && scene.showCaption) return 'lower_third';
    if (scene.templateId === 1 || !scene.templateId) return 'subtitle';
  }
  return null;
}

export function resolveTemplateEngineRoute(
  scene: Scene,
  glShaderEngineEnabled: boolean
): { kind: CoreDeclarativeTemplateKind | 'legacy'; route: TemplateEngineRoute } {
  if (!glShaderEngineEnabled) {
    return { kind: 'legacy', route: 'legacy_bitmap_fallback' };
  }
  const coreKind = classifyCoreDeclarativeTemplate(scene);
  if (coreKind) {
    return { kind: coreKind, route: 'gl_shader' };
  }
  return { kind: 'legacy', route: 'legacy_bitmap_fallback' };
}

// ============================================================================
// Single JS Text Layout Pass (word boxes -> zero measureText vs Paint drift)
// ============================================================================

export interface LayoutTextWordInput {
  text: string;
  startUs?: number;
  endUs?: number;
}

export interface LayoutTextOptions {
  words: LayoutTextWordInput[];
  outputWidth: number;
  outputHeight: number;
  fontSizePx: number;
  maxWidthRatio: number;
  centerXRatio: number;
  centerYRatio: number;
  maxLines?: number;
  normalColor: string;
  highlightColor: string;
  boxColor?: string;
  strokeColor?: string;
  highlightMode: WordLayoutBox['highlightMode'];
  defaultStartUs: number;
  defaultEndUs: number;
  measureTextWidth?: (text: string, fontSizePx: number) => number;
}

function defaultDeterministicMeasure(text: string, fontSizePx: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ('iIıİl!.,:;\'"'.includes(ch)) units += 0.34;
    else if ('mwMW@%'.includes(ch)) units += 0.86;
    else if (ch === ' ') units += 0.3;
    else if (ch >= 'A' && ch <= 'Z') units += 0.68;
    else units += 0.56;
  }
  return Math.ceil(units * fontSizePx);
}

export function layoutTextWordBoxes(options: LayoutTextOptions): WordLayoutBox[] {
  const cleanWords = options.words
    .map((w) => ({
      text: (w.text || '').trim(),
      startUs: w.startUs ?? options.defaultStartUs,
      endUs: w.endUs ?? options.defaultEndUs,
    }))
    .filter((w) => w.text.length > 0);

  if (cleanWords.length === 0) return [];

  const measure = options.measureTextWidth ?? defaultDeterministicMeasure;
  const maxWidthPx = Math.max(80, Math.round(options.outputWidth * Math.max(0.3, Math.min(0.92, options.maxWidthRatio))));
  const lineHeightPx = Math.round(options.fontSizePx * 1.28);
  const spacePx = Math.max(6, Math.round(options.fontSizePx * 0.28));
  const maxLines = Math.max(1, Math.min(4, options.maxLines ?? 3));

  interface PlacedLine {
    words: Array<{
      text: string;
      width: number;
      startUs: number;
      endUs: number;
    }>;
    totalWidth: number;
  }

  const lines: PlacedLine[] = [];
  let currentLine: PlacedLine = { words: [], totalWidth: 0 };

  for (const word of cleanWords) {
    const wPx = Math.max(4, Math.ceil(measure(word.text, options.fontSizePx)));
    const nextWidth = currentLine.words.length === 0 ? wPx : currentLine.totalWidth + spacePx + wPx;

    if (currentLine.words.length > 0 && nextWidth > maxWidthPx && lines.length < maxLines - 1) {
      lines.push(currentLine);
      currentLine = { words: [{ text: word.text, width: wPx, startUs: word.startUs, endUs: word.endUs }], totalWidth: wPx };
    } else {
      currentLine.words.push({ text: word.text, width: wPx, startUs: word.startUs, endUs: word.endUs });
      currentLine.totalWidth = nextWidth;
    }
  }
  if (currentLine.words.length > 0) {
    lines.push(currentLine);
  }

  const totalBlockHeight = lines.length * lineHeightPx;
  const centerX = options.outputWidth * Math.max(0.05, Math.min(0.95, options.centerXRatio));
  const centerY = options.outputHeight * Math.max(0.05, Math.min(0.95, options.centerYRatio));
  const blockTopY = Math.round(centerY - totalBlockHeight / 2);

  const boxes: WordLayoutBox[] = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    let cursorX = Math.round(centerX - line.totalWidth / 2);
    const y = Math.round(blockTopY + lineIndex * lineHeightPx);

    for (const w of line.words) {
      boxes.push({
        text: w.text,
        x: cursorX,
        y,
        width: w.width,
        height: lineHeightPx,
        lineIndex,
        startUs: w.startUs,
        endUs: Math.max(w.startUs + 1, w.endUs),
        normalColor: options.normalColor,
        highlightColor: options.highlightColor,
        boxColor: options.boxColor,
        strokeColor: options.strokeColor,
        fontSizePx: Math.round(options.fontSizePx),
        highlightMode: options.highlightMode,
      });
      cursorX += w.width + spacePx;
    }
  }

  return boxes;
}

// ============================================================================
// Timeline Contract Builder
// ============================================================================

function mapSceneTransitionToContract(
  scene: Scene,
  durationUs: number,
  fps: number
): DeclarativeTransitionSpec {
  const rawType = scene.transition || 'fade';
  const requestedMs = Math.max(120, Math.round((scene.transitionDuration || 0.35) * 1000));
  const clampedUs = Math.min(
    msToFrameAlignedUs(requestedMs, fps),
    Math.round(durationUs * 0.3)
  );
  if (rawType === 'none' || clampedUs <= 0) {
    return { type: 'none', durationUs: 0, easing: 'linear' };
  }
  if (rawType === 'zoomIn' || rawType === 'zoomOut' || rawType === 'zoomPunch') {
    return { type: 'zoom', durationUs: clampedUs, easing: 'easeOutCubic' };
  }
  if (rawType === 'slideLeft' || rawType === 'slideRight' || rawType === 'whipPan') {
    return {
      type: 'slide',
      direction: rawType === 'slideRight' ? 'right' : 'left',
      durationUs: clampedUs,
      easing: 'easeOutCubic',
    };
  }
  return { type: 'fade', durationUs: clampedUs, easing: 'easeInOutCubic' };
}

function buildDefaultLayerKeyframes(
  kind: CoreDeclarativeTemplateKind | 'legacy',
  durationUs: number
): DeclarativeKeyframe[] {
  const introUs = Math.min(350_000, Math.round(durationUs * 0.25));
  const outroStartUs = Math.max(introUs, durationUs - Math.min(280_000, Math.round(durationUs * 0.2)));

  if (kind === 'stat' || kind === 'cta_outro') {
    return [
      {
        timeUs: 0,
        easing: 'linear',
        transform: { x: 0, y: -0.06, scale: 0.9, rotationDeg: 0, alpha: 0 },
      },
      {
        timeUs: introUs,
        easing: 'spring',
        transform: { x: 0, y: 0, scale: 1, rotationDeg: 0, alpha: 1 },
      },
      {
        timeUs: outroStartUs,
        easing: 'linear',
        transform: { x: 0, y: 0, scale: 1, rotationDeg: 0, alpha: 1 },
      },
      {
        timeUs: durationUs,
        easing: 'easeInCubic',
        transform: { x: 0, y: -0.04, scale: 0.96, rotationDeg: 0, alpha: 0 },
      },
    ];
  }

  return [
    {
      timeUs: 0,
      easing: 'linear',
      transform: { x: 0, y: -0.04, scale: 1, rotationDeg: 0, alpha: 0 },
    },
    {
      timeUs: introUs,
      easing: 'easeOutCubic',
      transform: { x: 0, y: 0, scale: 1, rotationDeg: 0, alpha: 1 },
    },
    {
      timeUs: outroStartUs,
      easing: 'linear',
      transform: { x: 0, y: 0, scale: 1, rotationDeg: 0, alpha: 1 },
    },
    {
      timeUs: durationUs,
      easing: 'easeInOutCubic',
      transform: { x: 0, y: 0, scale: 1, rotationDeg: 0, alpha: 0 },
    },
  ];
}

export function buildTimelineContractFromProject(params: {
  timings: SceneTiming[];
  settings: ProjectSettings;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  resolution?: ExportResolution;
  fps?: ExportFps;
  glShaderEngineEnabled?: boolean;
  textureAtlasBudgetBytes?: number;
  measureTextWidth?: (text: string, fontSizePx: number) => number;
}): TimelineContractPayload {
  const fps = Math.max(15, Math.min(60, Math.round(params.fps ?? params.settings.exportFps ?? 30)));
  const resolution = params.resolution ?? params.settings.exportResolution ?? '1080p';
  const dims = getExportOutputResolution(params.settings.format, resolution);
  const glEnabled = params.glShaderEngineEnabled !== false;
  const atlasBudgetBytes = clampAtlasBudgetBytes(params.textureAtlasBudgetBytes);

  const clips: DeclarativeTimelineClip[] = [];
  const layers: DeclarativeTemplateLayer[] = [];
  const coreKindsFound = new Set<CoreDeclarativeTemplateKind>();
  let glShaderScenes = 0;
  let legacyFallbackScenes = 0;
  let totalEndUs = 0;

  for (let i = 0; i < params.timings.length; i++) {
    const timing = params.timings[i];
    const startUs = secondsToFrameAlignedUs(timing.start, fps);
    const endUs = Math.max(startUs + frameIndexToPresentationTimeUs(1, fps), secondsToFrameAlignedUs(timing.end, fps));
    const durationUs = endUs - startUs;
    totalEndUs = Math.max(totalEndUs, endUs);

    const isVideo = timing.scene.type === 'media' && Boolean(timing.scene.mediaId);
    const transitionIn = mapSceneTransitionToContract(timing.scene, durationUs, fps);
    const transitionOut: DeclarativeTransitionSpec =
      i < params.timings.length - 1
        ? { type: 'fade', durationUs: Math.min(msToFrameAlignedUs(220, fps), Math.round(durationUs * 0.25)), easing: 'easeInOutCubic' }
        : { type: 'none', durationUs: 0, easing: 'linear' };

    clips.push({
      id: `clip_${i}_${timing.scene.id || i}`,
      sceneId: timing.scene.id || `scene_${i}`,
      kind: isVideo ? 'video' : 'image',
      startUs,
      endUs,
      durationUs,
      needsAlpha: false,
      pixelFormat: 'RGB565',
      transitionIn,
      transitionOut,
    });

    const routeDecision = resolveTemplateEngineRoute(timing.scene, glEnabled);
    if (routeDecision.route === 'gl_shader' && routeDecision.kind !== 'legacy') {
      glShaderScenes++;
      coreKindsFound.add(routeDecision.kind);
    } else {
      legacyFallbackScenes++;
    }

    const titleText = ('title' in timing.scene && typeof timing.scene.title === 'string'
      ? timing.scene.title
      : ''
    ).trim();
    const subtitleText = ('subtitle' in timing.scene && typeof timing.scene.subtitle === 'string'
      ? timing.scene.subtitle
      : ''
    ).trim();

    const refScale = Math.min(dims.width / (dims.height > dims.width ? 1080 : 1920), dims.height / (dims.height > dims.width ? 1920 : 1080));
    const titleFontPx = Math.max(18, Math.round(56 * refScale));
    const bodyFontPx = Math.max(14, Math.round(32 * refScale));

    const titleBoxes = titleText
      ? layoutTextWordBoxes({
          words: titleText.split(/\s+/).map((w) => ({ text: w })),
          outputWidth: dims.width,
          outputHeight: dims.height,
          fontSizePx: titleFontPx,
          maxWidthRatio: 0.82,
          centerXRatio: 0.5,
          centerYRatio: routeDecision.kind === 'lower_third' ? 0.78 : 0.44,
          maxLines: 2,
          normalColor: params.settings.palette.text || '#FFFFFF',
          highlightColor: params.settings.palette.accent || '#FACC15',
          strokeColor: '#05070A',
          highlightMode: 'none',
          defaultStartUs: startUs,
          defaultEndUs: endUs,
          measureTextWidth: params.measureTextWidth,
        })
      : [];

    const subtitleBoxes = subtitleText
      ? layoutTextWordBoxes({
          words: subtitleText.split(/\s+/).map((w) => ({ text: w })),
          outputWidth: dims.width,
          outputHeight: dims.height,
          fontSizePx: bodyFontPx,
          maxWidthRatio: 0.78,
          centerXRatio: 0.5,
          centerYRatio: routeDecision.kind === 'lower_third' ? 0.85 : 0.58,
          maxLines: 2,
          normalColor: params.settings.palette.muted || '#E2E8F0',
          highlightColor: params.settings.palette.accent || '#FACC15',
          strokeColor: '#05070A',
          highlightMode: 'none',
          defaultStartUs: startUs,
          defaultEndUs: endUs,
          measureTextWidth: params.measureTextWidth,
        })
      : [];

    const needsAlpha = isVideo || routeDecision.kind === 'lower_third' || routeDecision.kind === 'subtitle';
    layers.push({
      id: `layer_${i}_${timing.scene.id || i}`,
      sceneId: timing.scene.id || `scene_${i}`,
      templateId: timing.scene.templateId || 1,
      templateKind: routeDecision.kind,
      route: routeDecision.route,
      startUs,
      endUs,
      needsAlpha,
      pixelFormat: choosePreferredPixelFormat(needsAlpha),
      titleBoxes,
      subtitleBoxes,
      accentColor: params.settings.palette.accent || '#FACC15',
      backgroundColor: params.settings.palette.background || '#0F172A',
      keyframes: buildDefaultLayerKeyframes(routeDecision.kind, durationUs),
      transitionIn,
      transitionOut,
    });
  }

  // Single JS layout pass for subtitles (word-level boxes + highlight mode)
  const subLayers: DeclarativeSubtitleLayer[] = [];
  const subStyle = params.subtitleStyle;
  if (subStyle?.enabled && Array.isArray(params.subtitles) && params.subtitles.length > 0) {
    const offsetSec = subStyle.offsetSec || 0;
    const isPortrait = dims.height > dims.width;
    const refScale = Math.min(dims.width / (isPortrait ? 1080 : 1920), dims.height / (isPortrait ? 1920 : 1080));
    const subFontPx = Math.max(16, Math.round((subStyle.fontSize || 50) * refScale));
    const centerYRatio =
      subStyle.positionY === 'top' ? 0.14 : subStyle.positionY === 'center' ? 0.5 : 0.84;
    const highlightMode: WordLayoutBox['highlightMode'] =
      subStyle.preset === 'box_highlight'
        ? 'box_pop'
        : subStyle.preset === 'neon_pop'
          ? 'neon_glow'
          : subStyle.preset === 'shorts_bold'
            ? 'color_sweep'
            : 'none';

    for (let sIdx = 0; sIdx < params.subtitles.length; sIdx++) {
      const seg = params.subtitles[sIdx];
      const segStartUs = secondsToFrameAlignedUs(seg.startSec + offsetSec, fps);
      const segEndUs = Math.max(
        segStartUs + frameIndexToPresentationTimeUs(1, fps),
        secondsToFrameAlignedUs(seg.endSec + offsetSec, fps)
      );
      if (totalEndUs > 0 && segStartUs >= totalEndUs) continue;

      const wordInputs: LayoutTextWordInput[] = (seg.words || []).map((w) => ({
        text: subStyle.preset === 'shorts_bold' ? w.text.toLocaleUpperCase('tr-TR') : w.text,
        startUs: secondsToFrameAlignedUs(w.startSec + offsetSec, fps),
        endUs: secondsToFrameAlignedUs(w.endSec + offsetSec, fps),
      }));

      const boxes = layoutTextWordBoxes({
        words: wordInputs,
        outputWidth: dims.width,
        outputHeight: dims.height,
        fontSizePx: subFontPx,
        maxWidthRatio: isPortrait ? 0.8 : 0.78,
        centerXRatio: 0.5,
        centerYRatio,
        maxLines: 3,
        normalColor: subStyle.textColor || '#FFFFFF',
        highlightColor: subStyle.activeColor || '#FACC15',
        boxColor: subStyle.boxColor || '#0F172A',
        strokeColor: '#05070A',
        highlightMode,
        defaultStartUs: segStartUs,
        defaultEndUs: segEndUs,
        measureTextWidth: params.measureTextWidth,
      });
      if (boxes.length === 0) continue;

      subLayers.push({
        id: `sub_${sIdx}_${seg.id || sIdx}`,
        segmentId: seg.id || `seg_${sIdx}`,
        startUs: segStartUs,
        endUs: segEndUs,
        preset: subStyle.preset,
        fontSizePx: subFontPx,
        positionY: subStyle.positionY,
        needsAlpha: true,
        pixelFormat: 'ARGB_8888',
        words: boxes,
        keyframes: buildDefaultLayerKeyframes('subtitle', segEndUs - segStartUs),
      });
    }
  }

  const parity: TimelineParitySummary = {
    totalScenes: params.timings.length,
    glShaderScenes,
    legacyFallbackScenes,
    coreTemplateKindsPresent: Array.from(coreKindsFound),
    hasUnmigratedTemplates: legacyFallbackScenes > 0,
    recommendedEngineRoute:
      glEnabled && params.timings.length > 0 && glShaderScenes > 0
        ? 'gl_shader'
        : 'legacy_bitmap_fallback',
  };

  return {
    contractVersion: TIMELINE_CONTRACT_VERSION,
    fps,
    width: dims.width,
    height: dims.height,
    durationUs: totalEndUs,
    maxConcurrentDecoders: MAX_CONCURRENT_VIDEO_DECODERS,
    textureAtlasBudgetBytes: atlasBudgetBytes,
    glShaderEngineEnabled: glEnabled,
    clips,
    layers,
    subtitles: subLayers,
    parity,
  };
}
