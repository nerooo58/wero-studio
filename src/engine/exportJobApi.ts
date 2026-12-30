import {
  ExportFps,
  ExportResolution,
  MediaItem,
  ProjectSettings,
  SceneTiming,
} from '../types';
import { MediaAssetEntry } from '../scenes/common';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';
import {
  EXPORT_ROUTE_LABELS,
  ExportIntegrityReport,
  ExportRouteId,
  QualityDowngradeInfo,
  detectQualityDowngrade,
  formatActualExportFileName,
  orchestrateReliableExport,
  validateExportOutputIntegrity,
} from './exportReliability';
import {
  DEFAULT_TEXTURE_ATLAS_BUDGET_BYTES,
  MAX_CONCURRENT_VIDEO_DECODERS,
  TimelineContractPayload,
  buildTimelineContractFromProject,
  clampAtlasBudgetBytes,
} from './timelineContract';

/**
 * Wero Studio Single-Engine Export Architecture — Phase 1
 * Single Unified Export Job API used by:
 *   - "Dışa Aktar"
 *   - "YouTube İçin Hazırla"
 *   - Future batch / automation queues
 *
 * Guarantees:
 * - Zero duplicate export configurations or hidden flags across entrypoints.
 * - Default safe profile: 1080p 30 FPS (user may explicitly choose 1080p 60 FPS or 720p 30 FPS).
 * - Controlled single-step downgrade (_1080p30 / _720p30) with clear Turkish notice on hardware rejection.
 * - Strict YouTube sequence: export finishes 100% FIRST; cover + AI metadata prep runs ONLY after.
 */

export type ExportJobCaller = 'manual_export' | 'youtube_prepare' | 'batch_queue';

export interface UnifiedQualityProfile {
  resolution: ExportResolution;
  fps: ExportFps;
}

export const DEFAULT_EXPORT_QUALITY_PROFILE: UnifiedQualityProfile = {
  resolution: '1080p',
  fps: 30,
};

export interface ResolvedExportJobConfig {
  caller: ExportJobCaller;
  requestedProfile: UnifiedQualityProfile;
  effectiveSettings: ProjectSettings;
  glShaderEngineEnabled: boolean;
  maxConcurrentDecoders: number;
  textureAtlasBudgetBytes: number;
  saveToGallery: boolean;
  keepPreviewCopy: boolean;
  timelineContract: TimelineContractPayload;
}

export interface UnifiedExportProgressInfo {
  progress: number;
  currentTime: number;
  mimeType: string;
  extension: string;
  stageLabel?: string;
  notice?: string;
  route: ExportRouteId;
  routeLabel: string;
}

export interface UnifiedExportJobOutput {
  fileName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  blob: Blob | null;
  previewUrl: string | null;
  nativeUri: string | null;
  previewUri: string | null;
  savedLocation: string | null;
  requestedResolution: ExportResolution;
  requestedFps: ExportFps;
  actualResolution: ExportResolution;
  actualFps: ExportFps;
  downgradeNotice: string | null;
  integritySkipped?: boolean;
  integrityMessage?: string | null;
  engineRouteUsed?: 'gl_shader' | 'legacy_bitmap_fallback' | 'js_fallback';
}

export interface UnifiedExportJobRequest {
  caller: ExportJobCaller;
  timings: SceneTiming[];
  settings: ProjectSettings;
  totalDuration: number;
  mediaMap: Map<string, MediaAssetEntry>;
  masterAudioEl: HTMLAudioElement | null;
  hasAnyAudio: boolean;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  speechClips?: SpeechClip[];
  mediaItems: MediaItem[];
  fileNamePrefix?: string;
  signal: AbortSignal;
  /** Default true on Android native; falls back automatically to BitmapOverlay if unsupported/error */
  glShaderEngineEnabled?: boolean;
  /** Fixed 64–96 MB texture atlas budget (default 80 MB) */
  textureAtlasBudgetBytes?: number;
  /** Optional override when invoked from JS encoder-blocked mode */
  preferSoftwareOnly?: boolean;
  encoderBlockedNotice?: string;
  onEncoderSettingsUpdated?: (updated: unknown) => void;
  onProgress?: (info: UnifiedExportProgressInfo) => void;
  /** Injectable test/adapter hooks so both runtime and Node unit tests share exact config logic */
  adapters?: {
    shouldTryNative: boolean;
    runNative: (
      config: ResolvedExportJobConfig
    ) => Promise<{ output: UnifiedExportJobOutput; durationMs: number; timestampsMonotonic: boolean; playable: boolean; integritySkipped?: boolean }>;
    runJsFallback: (config: ResolvedExportJobConfig) => Promise<UnifiedExportJobOutput>;
    validateNative?: (res: {
      output: UnifiedExportJobOutput;
      durationMs: number;
      timestampsMonotonic: boolean;
      playable: boolean;
      integritySkipped?: boolean;
    }) => ExportIntegrityReport;
  };
}

export interface UnifiedExportJobResult {
  route: ExportRouteId;
  routeLabel: string;
  engineRouteUsed: 'gl_shader' | 'legacy_bitmap_fallback' | 'js_fallback';
  fallbackReason: string | null;
  config: ResolvedExportJobConfig;
  downgrade: QualityDowngradeInfo;
  output: UnifiedExportJobOutput;
}

/**
 * Resolves the single canonical export quality profile.
 * Default is strictly 1080p 30 FPS unless the user explicitly configured 1080p60 or 720p30.
 */
export function resolveCanonicalQualityProfile(
  settings: Partial<ProjectSettings>
): UnifiedQualityProfile {
  const rawRes = settings.exportResolution;
  const resolution: ExportResolution =
    rawRes === '720p' || rawRes === '1080p' || rawRes === '2k' || rawRes === '4k'
      ? rawRes
      : DEFAULT_EXPORT_QUALITY_PROFILE.resolution;
  const rawFps = settings.exportFps;
  const fps: ExportFps =
    rawFps === 60 || rawFps === 30 || rawFps === 24
      ? rawFps
      : DEFAULT_EXPORT_QUALITY_PROFILE.fps;
  return { resolution, fps };
}

/**
 * Builds the identical resolved configuration regardless of whether the job was
 * triggered from "Dışa Aktar", "YouTube İçin Hazırla", or a batch queue.
 */
export function resolveUnifiedExportJobConfig(params: {
  caller: ExportJobCaller;
  timings: SceneTiming[];
  settings: ProjectSettings;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  glShaderEngineEnabled?: boolean;
  textureAtlasBudgetBytes?: number;
}): ResolvedExportJobConfig {
  const requestedProfile = resolveCanonicalQualityProfile(params.settings);
  const glShaderEngineEnabled = params.glShaderEngineEnabled !== false;
  const textureAtlasBudgetBytes = clampAtlasBudgetBytes(
    params.textureAtlasBudgetBytes ?? DEFAULT_TEXTURE_ATLAS_BUDGET_BYTES
  );
  const effectiveSettings: ProjectSettings = {
    ...params.settings,
    exportResolution: requestedProfile.resolution,
    exportFps: requestedProfile.fps,
  };
  const timelineContract = buildTimelineContractFromProject({
    timings: params.timings,
    settings: effectiveSettings,
    subtitles: params.subtitles,
    subtitleStyle: params.subtitleStyle,
    resolution: requestedProfile.resolution,
    fps: requestedProfile.fps,
    glShaderEngineEnabled,
    textureAtlasBudgetBytes,
  });

  return {
    caller: params.caller,
    requestedProfile,
    effectiveSettings,
    glShaderEngineEnabled,
    maxConcurrentDecoders: MAX_CONCURRENT_VIDEO_DECODERS,
    textureAtlasBudgetBytes,
    saveToGallery: true,
    keepPreviewCopy: true,
    timelineContract,
  };
}

/**
 * Executes the single unified export job for all callers ("Dışa Aktar", "YouTube İçin Hazırla", batch queue).
 * Logs [ExportEngine] clearly showing active engine route, parity coverage, decoder cap, and atlas budget.
 */
export async function runUnifiedExportJob(
  request: UnifiedExportJobRequest
): Promise<UnifiedExportJobResult> {
  const config = resolveUnifiedExportJobConfig({
    caller: request.caller,
    timings: request.timings,
    settings: request.settings,
    subtitles: request.subtitles,
    subtitleStyle: request.subtitleStyle,
    glShaderEngineEnabled: request.glShaderEngineEnabled,
    textureAtlasBudgetBytes: request.textureAtlasBudgetBytes,
  });

  const { parity } = config.timelineContract;
  const atlasMb = Math.round(config.textureAtlasBudgetBytes / (1024 * 1024));
  pushDiagnosticLog(
    'INFO',
    'ExportEngine',
    `[ExportEngine] İş başladı (caller=${config.caller}, profil=${config.requestedProfile.resolution} ${config.requestedProfile.fps}fps, ` +
      `yol=${parity.recommendedEngineRoute}, gl=${parity.glShaderScenes}/${parity.totalScenes}, ` +
      `legacyFallback=${parity.legacyFallbackScenes}, decoderLimit=${config.maxConcurrentDecoders}, atlasBudget=${atlasMb}MB)`
  );

  if (!request.adapters) {
    throw new Error('Dışa aktarma motoru bağdaştırıcısı tanımlanmadı.');
  }

  const adapters = request.adapters;
  const expectedDurationMs = Math.max(0, Math.round(request.totalDuration * 1000));

  const reliableOutcome = await orchestrateReliableExport({
    shouldTryNative: adapters.shouldTryNative,
    signal: request.signal,
    tryNative: () => adapters.runNative(config),
    validateNativeResult: (res) =>
      adapters.validateNative
        ? adapters.validateNative(res)
        : validateExportOutputIntegrity({
            fileExists: Boolean(res.output.nativeUri || res.output.previewUri) && res.output.sizeBytes > 0,
            fileSizeBytes: res.output.sizeBytes,
            expectedDurationMs,
            actualDurationMs: res.durationMs > 0 ? res.durationMs : expectedDurationMs,
            timestampsMonotonic: res.timestampsMonotonic,
            playable: res.playable,
            skippedTimeout: Boolean(res.integritySkipped),
          }),
    mapNativeResult: (res) => res.output,
    runJsFallback: () => adapters.runJsFallback(config),
  });

  const output = reliableOutcome.result;
  const downgrade = detectQualityDowngrade({
    requestedResolution: config.requestedProfile.resolution,
    requestedFps: config.requestedProfile.fps,
    actualResolution: output.actualResolution,
    actualFps: output.actualFps,
    reason: 'Cihaz donanım veya termal sınırları nedeniyle',
  });
  const normalizedFileName = formatActualExportFileName(output.fileName, downgrade);
  const engineRouteUsed: UnifiedExportJobResult['engineRouteUsed'] =
    reliableOutcome.route === 'js_fallback'
      ? 'js_fallback'
      : output.engineRouteUsed ?? parity.recommendedEngineRoute;

  const finalOutput: UnifiedExportJobOutput = {
    ...output,
    fileName: normalizedFileName,
    downgradeNotice: output.downgradeNotice ?? downgrade.notice,
    engineRouteUsed,
  };

  pushDiagnosticLog(
    'INFO',
    'ExportEngine',
    `[ExportEngine] İş bitti (caller=${config.caller}, route=${reliableOutcome.route}, engine=${engineRouteUsed}, ` +
      `çıktı=${finalOutput.actualResolution} ${finalOutput.actualFps}fps, dosya=${finalOutput.fileName}, boyut=${finalOutput.sizeBytes}B` +
      `${reliableOutcome.fallbackReason ? `, yedekNedeni=${reliableOutcome.fallbackReason}` : ''})`
  );

  return {
    route: reliableOutcome.route,
    routeLabel: reliableOutcome.routeLabel || EXPORT_ROUTE_LABELS[reliableOutcome.route],
    engineRouteUsed,
    fallbackReason: reliableOutcome.fallbackReason ?? null,
    config,
    downgrade,
    output: finalOutput,
  };
}

/**
 * Enforces the strict v1.0.62 YouTube preparation sequence:
 * 1) Finish the single unified video export job 100% first.
 * 2) ONLY after export completes with a valid result, run cover + AI metadata preparation.
 *
 * If export throws or is aborted, `onPrepareAfterExport` is NEVER invoked.
 */
export async function runYouTubePrepareSequence<TExport, TPrepare>(params: {
  runExport: () => Promise<TExport>;
  onPrepareAfterExport: (exportResult: TExport) => Promise<TPrepare>;
}): Promise<{ exportResult: TExport; prepareResult: TPrepare }> {
  const exportResult = await params.runExport();
  const prepareResult = await params.onPrepareAfterExport(exportResult);
  return { exportResult, prepareResult };
}
