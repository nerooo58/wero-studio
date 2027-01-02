import { Capacitor, registerPlugin } from '@capacitor/core';

export type DiagnosticLogLevel = 'INFO' | 'WARN' | 'ERROR';
export type DiagnosticOperationType = 'idle' | 'import' | 'export' | 'youtube' | 'updater' | 'general';

export interface SaveDiagnosticsLogResult {
  fileName: string;
  savedLocation: string;
  uri: string | null;
  lineCount: number;
  isNativeAndroid: boolean;
}

interface CrashLogPluginInterface {
  setLastStep(options: {
    operationType: string;
    step: string;
    detail?: string;
  }): Promise<{ ok: boolean }>;
  setExportContext(options: {
    route: string;
    resolution: string;
    subStage: string;
  }): Promise<{ ok: boolean }>;
  saveDiagnosticLog(options: {
    prefix?: string;
    title?: string;
    reason?: string;
    lastStep?: string;
    memorySummary?: string;
    lines: string[];
  }): Promise<{
    fileName: string;
    savedLocation: string;
    uri: string | null;
    lineCount: number;
  }>;
  saveLogToDownloads(options: {
    prefix?: string;
    title?: string;
    reason?: string;
    lastStep?: string;
    memorySummary?: string;
    lines: string[];
  }): Promise<{
    fileName: string;
    savedLocation: string;
    uri: string | null;
    lineCount: number;
  }>;
}

const CrashLogPlugin = registerPlugin<CrashLogPluginInterface>('CrashLog');

export const MAX_DIAGNOSTIC_LOG_LINES = 200;
const MAX_LOG_LINES = MAX_DIAGNOSTIC_LOG_LINES;
const AUTO_SAVE_COOLDOWN_MS = 15_000;
const NATIVE_STEP_MIN_INTERVAL_MS = 250;
export const LAST_SUCCESSFUL_STAGE_STORAGE_KEY = 'wero_last_successful_stage_v1';

export interface StageTimingEntry {
  stageKey: string;
  label: string;
  durationMs: number;
  status: 'running' | 'done';
  startedAt: number;
  endedAt?: number;
}

export interface LastSuccessfulStageRecord {
  stageKey: string;
  label: string;
  durationMs?: number;
  detail?: string;
  appVersion: string;
  timestamp: string;
}

export interface UiPauseStats {
  longestUiPauseMs: number;
  longTaskCount: number;
  active: boolean;
}

const ringBuffer: string[] = [];
let lastStepSummary = '[idle] Uygulama hazır';
let exportContextSummary = '';
let lastNativeStepSentAt = 0;
let lastAutoSaveAt = 0;
let globalHandlersInstalled = false;

const MAX_STAGE_TIMING_ENTRIES = 24;
const stageTimings = new Map<string, StageTimingEntry>();

let longestUiPauseMs = 0;
let longTaskCount = 0;
let uiMonitorActiveCount = 0;
let uiDriftIntervalId: ReturnType<typeof setInterval> | null = null;
let uiLongTaskObserver: PerformanceObserver | null = null;
let lastSuccessfulStageMemory: LastSuccessfulStageRecord | null = null;

function getSafeAppVersion(): string {
  return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.99';
}

function getSafeAppCode(): number {
  return typeof __APP_VERSION_CODE__ !== 'undefined' ? __APP_VERSION_CODE__ : 100;
}

function nowPerfMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function isNativeAndroidDiagnostics(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/**
 * Masks any potential API keys, OAuth tokens, Google Client IDs, JWTs,
 * Authorization headers, or password/secret values so logs NEVER leak credentials.
 */
export function redactSensitiveText(raw: string): string {
  if (!raw) return '';
  let text = String(raw);

  // Google / Gemini API keys (AIza...)
  text = text.replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[MASKED_API_KEY]');
  // Google OAuth access & refresh tokens
  text = text.replace(/ya29\.[0-9A-Za-z\-_.]+/g, '[MASKED_TOKEN]');
  text = text.replace(/\b1\/\/[0-9A-Za-z\-_.]+/g, '[MASKED_REFRESH_TOKEN]');
  // Google OAuth Client IDs (*.apps.googleusercontent.com)
  text = text.replace(
    /\b\d{6,}-[0-9a-zA-Z_]+\.apps\.googleusercontent\.com\b/g,
    '[MASKED_CLIENT_ID]'
  );
  // JWTs
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g,
    '[MASKED_JWT]'
  );
  // Authorization Bearer / Basic or raw Pexels Authorization token (no Bearer prefix)
  text = text.replace(
    /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/=]{6,}/gi,
    '$1 [MASKED]'
  );
  text = text.replace(
    /\b(Authorization\s*[:=]\s*['"]?)([A-Za-z0-9\-._~+/=]{16,})/gi,
    '$1[MASKED]'
  );
  // Query parameters containing secrets/tokens/keys
  text = text.replace(
    /([?&](?:key|api_key|apikey|access_token|refresh_token|id_token|client_id|client_secret|token|password|passwd|secret|auth)=)([^&\s"']+)/gi,
    '$1[MASKED]'
  );
  // Key-value pairs in headers, JSON, or diagnostic messages
  text = text.replace(
    /(['"]?(?:api[_-]?key|x-goog-api-key|pexels[_-]?(?:api[_-]?)?key|pixabay[_-]?(?:api[_-]?)?key|access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|client[_-]?secret|client[_-]?id|authorization|password|passwd|secret[_-]?key|private[_-]?key)['"]?\s*[:=]\s*['"]?)([^\s"',;}\]]+)/gi,
    '$1[MASKED]'
  );

  return text;
}

function safeFormatExtra(extra: unknown): string {
  if (extra === undefined || extra === null) return '';
  if (extra instanceof Error) {
    const base = extra.stack || `${extra.name}: ${extra.message}`;
    return redactSensitiveText(base).replace(/\s+/g, ' ').slice(0, 320);
  }
  if (typeof extra === 'string') {
    return redactSensitiveText(extra).replace(/\s+/g, ' ').slice(0, 320);
  }
  try {
    const json = JSON.stringify(extra);
    return redactSensitiveText(json).slice(0, 320);
  } catch {
    return redactSensitiveText(String(extra)).slice(0, 320);
  }
}

function formatTimeShort(date: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

function formatFileStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function pushDiagnosticLog(
  level: DiagnosticLogLevel,
  tag: string,
  message: string,
  extra?: unknown
): string {
  const cleanTag = redactSensitiveText(tag).slice(0, 28) || 'APP';
  const cleanMsg = redactSensitiveText(message).replace(/\s+/g, ' ').trim().slice(0, 360);
  const extraStr = extra !== undefined ? safeFormatExtra(extra) : '';
  const ts = formatTimeShort(new Date());
  const line = `[${ts}] [${level}] [${cleanTag}] ${cleanMsg}${extraStr ? ` | ${extraStr}` : ''}`;

  ringBuffer.push(line);
  if (ringBuffer.length > MAX_LOG_LINES) {
    ringBuffer.splice(0, ringBuffer.length - MAX_LOG_LINES);
  }
  return line;
}

export function getDiagnosticBufferLines(): string[] {
  return [...ringBuffer];
}

export function getDiagnosticLastStep(): string {
  return lastStepSummary;
}

export function recordPipelineStageStart(stageKey: string, label?: string): void {
  const cleanKey = redactSensitiveText(stageKey).trim().slice(0, 64);
  if (!cleanKey) return;
  const cleanLabel = redactSensitiveText(label || cleanKey).trim().slice(0, 120);
  if (!stageTimings.has(cleanKey) && stageTimings.size >= MAX_STAGE_TIMING_ENTRIES) {
    const oldestKey = stageTimings.keys().next().value;
    if (oldestKey) stageTimings.delete(oldestKey);
  }
  stageTimings.set(cleanKey, {
    stageKey: cleanKey,
    label: cleanLabel,
    durationMs: 0,
    status: 'running',
    startedAt: nowPerfMs(),
  });
}

export function recordPipelineStageEnd(
  stageKey: string,
  label?: string,
  extra?: string
): number {
  const cleanKey = redactSensitiveText(stageKey).trim().slice(0, 64);
  if (!cleanKey) return 0;
  const existing = stageTimings.get(cleanKey);
  const cleanLabel = redactSensitiveText(label || existing?.label || cleanKey)
    .trim()
    .slice(0, 120);
  const elapsedMs = existing
    ? Math.max(0, Math.round(nowPerfMs() - existing.startedAt))
    : 0;

  if (!existing && stageTimings.size >= MAX_STAGE_TIMING_ENTRIES) {
    const oldestKey = stageTimings.keys().next().value;
    if (oldestKey) stageTimings.delete(oldestKey);
  }

  stageTimings.set(cleanKey, {
    stageKey: cleanKey,
    label: cleanLabel,
    durationMs: elapsedMs,
    status: 'done',
    startedAt: existing?.startedAt ?? nowPerfMs(),
    endedAt: nowPerfMs(),
  });

  pushDiagnosticLog(
    'INFO',
    'STAGE_TIMING',
    `${cleanKey} (${elapsedMs}ms) — ${cleanLabel}`,
    extra
  );
  return elapsedMs;
}

export function getStageTimingsSummary(): Record<string, StageTimingEntry> {
  const out: Record<string, StageTimingEntry> = {};
  for (const [k, v] of stageTimings.entries()) {
    out[k] = {
      ...v,
      durationMs:
        v.status === 'running'
          ? Math.max(0, Math.round(nowPerfMs() - v.startedAt))
          : v.durationMs,
    };
  }
  return out;
}

export function clearStageTimings(): void {
  stageTimings.clear();
}

export function recordUiPauseMs(pauseMs: number): void {
  if (!Number.isFinite(pauseMs) || pauseMs <= 0) return;
  const rounded = Math.max(0, Math.round(pauseMs));
  if (rounded >= 50) {
    longTaskCount += 1;
  }
  if (rounded > longestUiPauseMs) {
    longestUiPauseMs = rounded;
  }
}

export function getLongestUiPauseMs(): number {
  return longestUiPauseMs;
}

export function getUiPauseStats(): UiPauseStats {
  return {
    longestUiPauseMs,
    longTaskCount,
    active: uiMonitorActiveCount > 0,
  };
}

export function resetUiPauseStats(): void {
  longestUiPauseMs = 0;
  longTaskCount = 0;
}

export function startUiLagMonitor(options?: { reset?: boolean }): void {
  if (options?.reset) {
    resetUiPauseStats();
  }
  uiMonitorActiveCount += 1;
  if (uiMonitorActiveCount > 1) return;

  if (typeof PerformanceObserver !== 'undefined') {
    try {
      const supported =
        typeof PerformanceObserver.supportedEntryTypes !== 'undefined' &&
        Array.isArray(PerformanceObserver.supportedEntryTypes)
          ? PerformanceObserver.supportedEntryTypes.includes('longtask')
          : true;
      if (supported) {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (typeof entry.duration === 'number') {
              recordUiPauseMs(entry.duration);
            }
          }
        });
        obs.observe({ type: 'longtask', buffered: true });
        uiLongTaskObserver = obs;
      }
    } catch {
      try {
        const obsFallback = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (typeof entry.duration === 'number') {
              recordUiPauseMs(entry.duration);
            }
          }
        });
        obsFallback.observe({ entryTypes: ['longtask'] });
        uiLongTaskObserver = obsFallback;
      } catch {
        uiLongTaskObserver = null;
      }
    }
  }

  const SAMPLE_MS = 120;
  let lastTickAt = nowPerfMs();
  const handle = globalThis.setInterval(() => {
    const now = nowPerfMs();
    const drift = now - lastTickAt - SAMPLE_MS;
    lastTickAt = now;
    if (drift >= 45) {
      recordUiPauseMs(drift);
    }
  }, SAMPLE_MS);

  if (handle && typeof (handle as { unref?: () => void }).unref === 'function') {
    (handle as { unref: () => void }).unref();
  }
  uiDriftIntervalId = handle;
}

export function stopUiLagMonitor(): void {
  if (uiMonitorActiveCount > 0) {
    uiMonitorActiveCount -= 1;
  }
  if (uiMonitorActiveCount > 0) return;

  if (uiDriftIntervalId !== null) {
    globalThis.clearInterval(uiDriftIntervalId);
    uiDriftIntervalId = null;
  }
  if (uiLongTaskObserver) {
    try {
      uiLongTaskObserver.disconnect();
    } catch {
      // ignore disconnect errors
    }
    uiLongTaskObserver = null;
  }
}

export function recordLastSuccessfulStage(input: {
  stageKey: string;
  label: string;
  durationMs?: number;
  detail?: string;
}): LastSuccessfulStageRecord {
  const rec: LastSuccessfulStageRecord = {
    stageKey: redactSensitiveText(input.stageKey).trim().slice(0, 64) || 'unknown',
    label: redactSensitiveText(input.label).trim().slice(0, 140) || 'Aşama tamamlandı',
    durationMs:
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
        ? Math.max(0, Math.round(input.durationMs))
        : undefined,
    detail: input.detail ? redactSensitiveText(input.detail).trim().slice(0, 180) : undefined,
    appVersion: getSafeAppVersion(),
    timestamp: new Date().toISOString(),
  };

  lastSuccessfulStageMemory = rec;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      globalThis.localStorage.setItem(LAST_SUCCESSFUL_STAGE_STORAGE_KEY, JSON.stringify(rec));
    }
  } catch {
    // ignore storage quota errors
  }
  return rec;
}

export function getLastSuccessfulStage(): LastSuccessfulStageRecord | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      const raw = globalThis.localStorage.getItem(LAST_SUCCESSFUL_STAGE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LastSuccessfulStageRecord;
        if (parsed && typeof parsed.stageKey === 'string') {
          lastSuccessfulStageMemory = parsed;
          return parsed;
        }
      }
    }
  } catch {
    // ignore parse/storage errors
  }
  return lastSuccessfulStageMemory;
}

export function clearLastSuccessfulStage(): void {
  lastSuccessfulStageMemory = null;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      globalThis.localStorage.removeItem(LAST_SUCCESSFUL_STAGE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearDiagnosticBufferForTest(): void {
  ringBuffer.length = 0;
  lastStepSummary = '[idle] Uygulama hazır';
  exportContextSummary = '';
  lastNativeStepSentAt = 0;
  lastAutoSaveAt = 0;
  stageTimings.clear();
  uiMonitorActiveCount = 0;
  if (uiDriftIntervalId !== null) {
    globalThis.clearInterval(uiDriftIntervalId);
    uiDriftIntervalId = null;
  }
  if (uiLongTaskObserver) {
    try {
      uiLongTaskObserver.disconnect();
    } catch {
      // ignore
    }
    uiLongTaskObserver = null;
  }
  resetUiPauseStats();
  clearLastSuccessfulStage();
}

export function collectJsMemorySummary(): string {
  const parts: string[] = [];
  if (typeof navigator !== 'undefined') {
    const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (typeof devMem === 'number' && Number.isFinite(devMem)) {
      parts.push(`deviceMemory~${devMem}GB`);
    }
    if (typeof navigator.hardwareConcurrency === 'number') {
      parts.push(`cpu=${navigator.hardwareConcurrency}`);
    }
  }
  if (typeof performance !== 'undefined') {
    const perfMem = (
      performance as Performance & {
        memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number };
      }
    ).memory;
    if (perfMem && Number.isFinite(perfMem.usedJSHeapSize)) {
      const usedMb = Math.round(perfMem.usedJSHeapSize / (1024 * 1024));
      const limitMb = Math.round(perfMem.jsHeapSizeLimit / (1024 * 1024));
      parts.push(`jsHeap=${usedMb}/${limitMb}MB`);
    }
  }
  return parts.join(' · ');
}

export function formatDiagnosticTelemetryLines(): string[] {
  const out: string[] = [];
  const lastStage = getLastSuccessfulStage();
  if (lastStage) {
    const durPart =
      typeof lastStage.durationMs === 'number' ? ` (${lastStage.durationMs}ms)` : '';
    const detailPart = lastStage.detail ? ` — ${lastStage.detail}` : '';
    out.push(
      `Son Başarılı Aşama: ${lastStage.stageKey} [${lastStage.label}]${durPart}${detailPart} @ ${lastStage.timestamp}`
    );
  } else {
    out.push('Son Başarılı Aşama: Henüz kayıt yok');
  }

  const pauseStats = getUiPauseStats();
  out.push(
    `En Uzun UI Duraklaması: ${pauseStats.longestUiPauseMs} ms (uzun görev sayısı: ${pauseStats.longTaskCount})`
  );

  const timings = Object.values(getStageTimingsSummary());
  if (timings.length > 0) {
    const compact = timings
      .map(
        (t) =>
          `${t.stageKey}=${t.durationMs}ms${t.status === 'running' ? '*' : ''}`
      )
      .join(' | ');
    out.push(`Aşama Süreleri: ${compact}`);
  } else {
    out.push('Aşama Süreleri: Henüz ölçüm yok');
  }

  return out.map((l) => redactSensitiveText(l));
}

export function buildDiagnosticReportText(options?: {
  title?: string;
  reason?: string;
  now?: Date;
  lines?: string[];
  memorySummary?: string;
}): string {
  const now = options?.now ?? new Date();
  const title = redactSensitiveText(options?.title || 'Wero Studio Tanı Logu');
  const reason = redactSensitiveText(options?.reason || 'Manuel log kaydı');
  const lines = options?.lines ?? getDiagnosticBufferLines();
  const memorySummary = options?.memorySummary ?? collectJsMemorySummary();
  const appVersion = getSafeAppVersion();
  const appCode = getSafeAppCode();
  const telemetryLines = formatDiagnosticTelemetryLines();

  return redactSensitiveText(
    [
      '============================================================',
      title,
      '============================================================',
      `Tarih       : ${now.toISOString()}`,
      `Uygulama    : Wero Studio v${appVersion} (versionCode ${appCode})`,
      `Tarayıcı    : ${typeof navigator !== 'undefined' ? navigator.userAgent : 'Bilinmiyor'}`,
      memorySummary ? `JS Bellek   : ${memorySummary}` : '',
      exportContextSummary ? `Export Özeti: ${exportContextSummary}` : '',
      `Son Adım    : ${lastStepSummary}`,
      ...telemetryLines,
      `Neden       : ${reason}`,
      '',
      `--- JS Olay Tamponu (Son ${lines.length} Satır) ---`,
      ...(lines.length > 0 ? lines : ['(Henüz kayıtlı olay yok)']),
      '',
    ]
      .filter((line, i, arr) => !(line === '' && i > 0 && arr[i - 1] === ''))
      .join('\n')
  );
}

export function updateDiagnosticStep(
  operationType: DiagnosticOperationType,
  step: string,
  detail = '',
  forceNativeSync = false
): void {
  const cleanOp = redactSensitiveText(operationType).slice(0, 32) || 'general';
  const cleanStep = redactSensitiveText(step).slice(0, 180) || 'Belirsiz adım';
  const cleanDetail = redactSensitiveText(detail).slice(0, 220);
  lastStepSummary = cleanDetail
    ? `[${cleanOp}] ${cleanStep} — ${cleanDetail}`
    : `[${cleanOp}] ${cleanStep}`;

  pushDiagnosticLog('INFO', cleanOp.toUpperCase(), cleanStep, cleanDetail || undefined);

  if (!isNativeAndroidDiagnostics()) return;
  const now = Date.now();
  if (!forceNativeSync && now - lastNativeStepSentAt < NATIVE_STEP_MIN_INTERVAL_MS) {
    return;
  }
  lastNativeStepSentAt = now;
  void CrashLogPlugin.setLastStep({
    operationType: cleanOp,
    step: cleanStep,
    detail: cleanDetail,
  }).catch(() => {});
}

export function updateExportDiagnosticContext(context: {
  route: string;
  resolution: string;
  subStage: string;
}): void {
  const cleanRoute = redactSensitiveText(context.route).slice(0, 48) || 'none';
  const cleanRes = redactSensitiveText(context.resolution).slice(0, 48);
  const cleanStage = redactSensitiveText(context.subStage).slice(0, 180);
  exportContextSummary = `${cleanRoute}${cleanRes ? ` · ${cleanRes}` : ''}${cleanStage ? ` — ${cleanStage}` : ''}`;
  lastStepSummary = `[export] ${cleanStage || 'Export sürüyor'} — ${cleanRoute}${cleanRes ? ` · ${cleanRes}` : ''}`;

  if (!isNativeAndroidDiagnostics()) return;
  void CrashLogPlugin.setExportContext({
    route: cleanRoute,
    resolution: cleanRes,
    subStage: cleanStage,
  }).catch(() => {});
}

export interface ExportStageTracker {
  enterStage: (stageKey: string, label: string) => void;
  finishCurrent: (extra?: string) => void;
  getDurationsMs: () => Record<string, number>;
}

export function createExportStageTracker(tag = 'EXPORT_STAGE'): ExportStageTracker {
  let currentKey: string | null = null;
  let currentLabel = '';
  let currentStartMs = 0;
  const durations: Record<string, number> = {};

  const nowMs = () => nowPerfMs();

  const finishCurrent = (extra?: string) => {
    if (!currentKey) return;
    const elapsed = Math.max(0, Math.round(nowMs() - currentStartMs));
    durations[currentKey] = (durations[currentKey] ?? 0) + elapsed;
    recordPipelineStageEnd(`Export:${currentKey}`, currentLabel, extra);
    recordLastSuccessfulStage({
      stageKey: `Export:${currentKey}`,
      label: currentLabel,
      durationMs: elapsed,
      detail: extra,
    });
    pushDiagnosticLog(
      'INFO',
      tag,
      `Aşama bitti: ${currentKey} (${elapsed} ms) — ${currentLabel}`,
      extra
    );
    currentKey = null;
    currentLabel = '';
    currentStartMs = 0;
  };

  const enterStage = (stageKey: string, label: string) => {
    if (currentKey === stageKey) {
      currentLabel = label;
      return;
    }
    finishCurrent();
    currentKey = stageKey;
    currentLabel = label;
    currentStartMs = nowMs();
    recordPipelineStageStart(`Export:${stageKey}`, label);
    pushDiagnosticLog('INFO', tag, `Aşama başladı: ${stageKey} — ${label}`);
  };

  return {
    enterStage,
    finishCurrent,
    getDurationsMs: () => ({ ...durations }),
  };
}

export async function saveDiagnosticsLog(options?: {
  prefix?: string;
  title?: string;
  reason?: string;
}): Promise<SaveDiagnosticsLogResult> {
  const prefix = (options?.prefix || 'wero-log').replace(/[^a-zA-Z0-9_-]/g, '') || 'wero-log';
  const title = redactSensitiveText(options?.title || 'Wero Studio Tanı Logu');
  const reason = redactSensitiveText(options?.reason || 'Manuel log kaydı');
  const bufferLines = getDiagnosticBufferLines();
  const telemetryLines = formatDiagnosticTelemetryLines();
  const memoryBase = collectJsMemorySummary();
  const pauseStats = getUiPauseStats();
  const memorySummary = [
    memoryBase,
    `longestUiPause=${pauseStats.longestUiPauseMs}ms`,
    `longTasks=${pauseStats.longTaskCount}`,
  ]
    .filter(Boolean)
    .join(' · ');

  if (isNativeAndroidDiagnostics()) {
    const combinedLines = [...telemetryLines, ...bufferLines].slice(0, MAX_LOG_LINES + telemetryLines.length);
    const res = await CrashLogPlugin.saveDiagnosticLog({
      prefix,
      title,
      reason,
      lastStep: lastStepSummary,
      memorySummary,
      lines: combinedLines,
    });
    return {
      fileName: res.fileName,
      savedLocation: res.savedLocation,
      uri: res.uri,
      lineCount: res.lineCount,
      isNativeAndroid: true,
    };
  }

  // Web / Desktop browser fallback download
  const now = new Date();
  const fileName = `${prefix}-${formatFileStamp(now)}.txt`;
  const reportText = buildDiagnosticReportText({
    title,
    reason,
    now,
    lines: bufferLines,
    memorySummary,
  });

  if (typeof document !== 'undefined') {
    const blob = new Blob([reportText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  return {
    fileName,
    savedLocation: `Downloads/${fileName}`,
    uri: null,
    lineCount: bufferLines.length + telemetryLines.length,
    isNativeAndroid: false,
  };
}

export async function reportCriticalDiagnosticError(
  tag: string,
  reason: string,
  err?: unknown
): Promise<void> {
  pushDiagnosticLog('ERROR', tag, reason, err);
  if (!isNativeAndroidDiagnostics()) return;

  const now = Date.now();
  if (now - lastAutoSaveAt < AUTO_SAVE_COOLDOWN_MS) {
    return;
  }
  lastAutoSaveAt = now;

  try {
    await saveDiagnosticsLog({
      prefix: 'wero-error',
      title: 'Wero Studio Otomatik Hata Raporu',
      reason: `${tag}: ${reason}${err instanceof Error && err.message ? ` — ${err.message}` : ''}`,
    });
  } catch {
    // Never throw from crash/error logging
  }
}

export function installGlobalDiagnosticsHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  pushDiagnosticLog('INFO', 'SYSTEM', 'Tanı log tamponu başlatıldı');

  window.addEventListener('error', (event) => {
    const location = event.filename
      ? `${event.filename.split('/').pop()}:${event.lineno}:${event.colno}`
      : 'unknown';
    const msg = event.message || 'Yakalanmayan JS hatası';
    void reportCriticalDiagnosticError('WINDOW_ERROR', `${msg} (${location})`, event.error);
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Yakalanmayan Promise reddi';
    void reportCriticalDiagnosticError('UNHANDLED_REJECTION', msg, reason);
  });

  // Mirror console.warn / console.error and Wero tagged info logs lightly without leaking secrets
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);
  const origInfo = console.info.bind(console);

  console.warn = (...args: unknown[]) => {
    try {
      const text = args.map((a) => safeFormatExtra(a)).filter(Boolean).join(' ');
      if (text) pushDiagnosticLog('WARN', 'CONSOLE', text);
    } catch {
      // ignore logger issues
    }
    origWarn(...args);
  };

  console.error = (...args: unknown[]) => {
    try {
      const text = args.map((a) => safeFormatExtra(a)).filter(Boolean).join(' ');
      if (text) pushDiagnosticLog('ERROR', 'CONSOLE', text);
    } catch {
      // ignore logger issues
    }
    origError(...args);
  };

  console.info = (...args: unknown[]) => {
    try {
      const first = typeof args[0] === 'string' ? args[0] : '';
      if (
        first.startsWith('[WeroExport]') ||
        first.startsWith('[WeroImport]') ||
        first.startsWith('[WeroEncode]')
      ) {
        const text = args.map((a) => safeFormatExtra(a)).filter(Boolean).join(' ');
        if (text) pushDiagnosticLog('INFO', 'APP', text);
      }
    } catch {
      // ignore logger issues
    }
    origInfo(...args);
  };
}
