import { ExportFps, ExportResolution } from '../types';

export type ExportRouteId = 'media3_native' | 'transmux' | 'js_fallback';

export const EXPORT_ROUTE_LABELS: Record<ExportRouteId, string> = {
  media3_native: 'Media3 Native',
  transmux: 'Transmux',
  js_fallback: 'JS Yedek',
};

const RESOLUTION_RANK: Record<ExportResolution, number> = {
  '720p': 720,
  '1080p': 1080,
  '2k': 1440,
  '4k': 2160,
};

export interface QualityDowngradeInput {
  requestedResolution: ExportResolution;
  requestedFps: ExportFps;
  actualResolution: ExportResolution;
  actualFps: ExportFps;
  reason?: string;
}

export interface QualityDowngradeInfo {
  downgraded: boolean;
  resolutionDowngraded: boolean;
  fpsDowngraded: boolean;
  requestedResolution: ExportResolution;
  requestedFps: ExportFps;
  actualResolution: ExportResolution;
  actualFps: ExportFps;
  /** e.g. "_720p30" when downgraded, "" when unchanged */
  fileTag: string;
  /** Clear Turkish notice explaining the downgrade, or null when unchanged */
  notice: string | null;
}

/**
 * Detects any reduction in output resolution or FPS compared to the user's request.
 * Ensures resolution/FPS changes are never silent.
 */
export function detectQualityDowngrade(input: QualityDowngradeInput): QualityDowngradeInfo {
  const reqRank = RESOLUTION_RANK[input.requestedResolution];
  const actRank = RESOLUTION_RANK[input.actualResolution];
  const resolutionDowngraded = actRank < reqRank;
  const fpsDowngraded = input.actualFps < input.requestedFps;
  const downgraded = resolutionDowngraded || fpsDowngraded;

  const fileTag = downgraded ? `_${input.actualResolution}${input.actualFps}` : '';
  const reasonPrefix = input.reason ? `${input.reason}: ` : 'Cihaz sınırları nedeniyle ';
  const notice = downgraded
    ? `${reasonPrefix}çıktı ${input.requestedResolution} ${input.requestedFps} FPS yerine ${input.actualResolution} ${input.actualFps} FPS olarak oluşturuldu.`
    : null;

  return {
    downgraded,
    resolutionDowngraded,
    fpsDowngraded,
    requestedResolution: input.requestedResolution,
    requestedFps: input.requestedFps,
    actualResolution: input.actualResolution,
    actualFps: input.actualFps,
    fileTag,
    notice,
  };
}

/**
 * Appends an explicit quality tag (e.g. "_720p30") right before the file extension
 * whenever output resolution or FPS was lowered from the user's requested setting.
 */
export function formatActualExportFileName(
  baseFileName: string,
  downgrade: QualityDowngradeInfo
): string {
  if (!downgrade.downgraded || !downgrade.fileTag) {
    return baseFileName;
  }
  const dot = baseFileName.lastIndexOf('.');
  const stem = dot > 0 ? baseFileName.slice(0, dot) : baseFileName;
  const ext = dot > 0 ? baseFileName.slice(dot) : '.mp4';
  if (stem.endsWith(downgrade.fileTag)) {
    return baseFileName;
  }
  return `${stem}${downgrade.fileTag}${ext}`;
}

export interface ExportIntegrityInput {
  fileExists?: boolean;
  fileSizeBytes: number;
  expectedDurationMs: number;
  actualDurationMs: number;
  timestampsMonotonic?: boolean;
  playable?: boolean;
  videoSamplesChecked?: number;
}

export type ExportIntegrityReasonCode =
  | 'ok'
  | 'file_missing_or_empty'
  | 'not_playable'
  | 'timestamps_non_monotonic'
  | 'duration_missing'
  | 'duration_mismatch';

export interface ExportIntegrityChecks {
  hasFile: boolean;
  hasSize: boolean;
  durationConsistent: boolean;
  timestampsMonotonic: boolean;
  playable: boolean;
}

export interface ExportIntegrityReport {
  valid: boolean;
  reasonCode: ExportIntegrityReasonCode;
  durationDiffMs: number;
  toleranceMs: number;
  message: string;
  checks: ExportIntegrityChecks;
}

/**
 * Validates exported MP4 integrity before allowing it to be saved to gallery or presented as done.
 */
export function validateExportOutputIntegrity(input: ExportIntegrityInput): ExportIntegrityReport {
  const hasFile = input.fileExists !== false;
  const hasSize = Number.isFinite(input.fileSizeBytes) && input.fileSizeBytes > 0;
  const expected = Math.max(0, Math.round(input.expectedDurationMs || 0));
  const actual = Math.max(0, Math.round(input.actualDurationMs || 0));
  const toleranceMs = expected > 0 ? Math.max(1500, Math.round(expected * 0.12)) : 0;
  const durationDiffMs = expected > 0 ? Math.abs(actual - expected) : 0;

  const durationConsistent =
    expected <= 0 ? true : actual > 0 && durationDiffMs <= toleranceMs;
  const timestampsMonotonic = input.timestampsMonotonic !== false;
  const playable = input.playable !== false;

  const checks: ExportIntegrityChecks = {
    hasFile,
    hasSize,
    durationConsistent,
    timestampsMonotonic,
    playable,
  };

  if (!hasFile || !hasSize) {
    return {
      valid: false,
      reasonCode: 'file_missing_or_empty',
      durationDiffMs,
      toleranceMs,
      message: 'Çıktı dosyası oluşturulamadı veya boş. Galeriye kaydedilmedi.',
      checks,
    };
  }

  if (!playable) {
    return {
      valid: false,
      reasonCode: 'not_playable',
      durationDiffMs,
      toleranceMs,
      message: 'Çıktı video dosyası oynatılabilir durumda doğrulanamadı. Galeriye kaydedilmedi.',
      checks,
    };
  }

  if (!timestampsMonotonic) {
    return {
      valid: false,
      reasonCode: 'timestamps_non_monotonic',
      durationDiffMs,
      toleranceMs,
      message: 'Video kare zaman damgaları sıralı değil (bozuk akış riski). Galeriye kaydedilmedi.',
      checks,
    };
  }

  if (expected > 0 && actual <= 0) {
    return {
      valid: false,
      reasonCode: 'duration_missing',
      durationDiffMs,
      toleranceMs,
      message: 'Çıktı dosyasının süresi okunamadı. Galeriye kaydedilmedi.',
      checks,
    };
  }

  if (!durationConsistent) {
    return {
      valid: false,
      reasonCode: 'duration_mismatch',
      durationDiffMs,
      toleranceMs,
      message: `Çıktı süresi (${actual} ms) hedef süreyle (${expected} ms) tutarsız (fark ${durationDiffMs} ms). Galeriye kaydedilmedi.`,
      checks,
    };
  }

  return {
    valid: true,
    reasonCode: 'ok',
    durationDiffMs,
    toleranceMs,
    message: 'Çıktı dosyası bütünlük doğrulamasından geçti.',
    checks,
  };
}

export interface OrchestrateReliableExportParams<TNative, TResult> {
  shouldTryNative: boolean;
  preferredNativeRoute?: Exclude<ExportRouteId, 'js_fallback'>;
  signal?: AbortSignal;
  tryNative: () => Promise<TNative>;
  validateNativeResult?: (res: TNative) => ExportIntegrityReport;
  mapNativeResult: (res: TNative, route: Exclude<ExportRouteId, 'js_fallback'>) => TResult;
  detectNativeRoute?: (res: TNative) => Exclude<ExportRouteId, 'js_fallback'>;
  runJsFallback: (fallbackReason: string | null) => Promise<TResult>;
  onRouteSelected?: (route: ExportRouteId, reason: string | null) => void;
}

export interface ReliableExportOutcome<TResult> {
  result: TResult;
  route: ExportRouteId;
  routeLabel: string;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  integrityReport: ExportIntegrityReport | null;
}

/**
 * Orchestrates Native -> JS fallback safely:
 * - Attempts native route when available and eligible.
 * - Verifies native output integrity before accepting it.
 * - On any non-abort native failure or integrity error, automatically invokes the JS
 *   fallback engine (exporter.ts) and clearly reports the active route and reason.
 */
export async function orchestrateReliableExport<TNative, TResult>(
  params: OrchestrateReliableExportParams<TNative, TResult>
): Promise<ReliableExportOutcome<TResult>> {
  const {
    shouldTryNative,
    preferredNativeRoute = 'media3_native',
    signal,
    tryNative,
    validateNativeResult,
    mapNativeResult,
    detectNativeRoute,
    runJsFallback,
    onRouteSelected,
  } = params;

  if (!shouldTryNative) {
    const reason = 'Web / native dışı ortam — JS yedek motoru kullanıldı.';
    onRouteSelected?.('js_fallback', reason);
    const result = await runJsFallback(reason);
    return {
      result,
      route: 'js_fallback',
      routeLabel: EXPORT_ROUTE_LABELS.js_fallback,
      fallbackUsed: false,
      fallbackReason: null,
      integrityReport: null,
    };
  }

  let fallbackReason: string;
  try {
    const nativeRes = await tryNative();
    const resolvedRoute = detectNativeRoute ? detectNativeRoute(nativeRes) : preferredNativeRoute;
    const integrity = validateNativeResult ? validateNativeResult(nativeRes) : null;

    if (integrity && !integrity.valid) {
      fallbackReason = `Native çıktı doğrulaması başarısız (${integrity.message})`;
      onRouteSelected?.('js_fallback', fallbackReason);
      const fallbackResult = await runJsFallback(fallbackReason);
      return {
        result: fallbackResult,
        route: 'js_fallback',
        routeLabel: EXPORT_ROUTE_LABELS.js_fallback,
        fallbackUsed: true,
        fallbackReason,
        integrityReport: integrity,
      };
    }

    onRouteSelected?.(resolvedRoute, null);
    return {
      result: mapNativeResult(nativeRes, resolvedRoute),
      route: resolvedRoute,
      routeLabel: EXPORT_ROUTE_LABELS[resolvedRoute],
      fallbackUsed: false,
      fallbackReason: null,
      integrityReport: integrity,
    };
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    const detail = err instanceof Error && err.message ? err.message : 'Bilinmeyen native hata';
    fallbackReason = `Native dışa aktarma başarısız oldu (${detail}). JS yedek motoruna geçildi.`;
  }

  onRouteSelected?.('js_fallback', fallbackReason);
  const fallbackResult = await runJsFallback(fallbackReason);
  return {
    result: fallbackResult,
    route: 'js_fallback',
    routeLabel: EXPORT_ROUTE_LABELS.js_fallback,
    fallbackUsed: true,
    fallbackReason,
    integrityReport: null,
  };
}
