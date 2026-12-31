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

const ringBuffer: string[] = [];
let lastStepSummary = '[idle] Uygulama hazır';
let exportContextSummary = '';
let lastNativeStepSentAt = 0;
let lastAutoSaveAt = 0;
let globalHandlersInstalled = false;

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

export function clearDiagnosticBufferForTest(): void {
  ringBuffer.length = 0;
  lastStepSummary = '[idle] Uygulama hazır';
  exportContextSummary = '';
  lastNativeStepSentAt = 0;
  lastAutoSaveAt = 0;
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

  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const finishCurrent = (extra?: string) => {
    if (!currentKey) return;
    const elapsed = Math.max(0, Math.round(nowMs() - currentStartMs));
    durations[currentKey] = (durations[currentKey] ?? 0) + elapsed;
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
  const lines = getDiagnosticBufferLines();
  const memorySummary = collectJsMemorySummary();

  if (isNativeAndroidDiagnostics()) {
    const res = await CrashLogPlugin.saveDiagnosticLog({
      prefix,
      title,
      reason,
      lastStep: lastStepSummary,
      memorySummary,
      lines,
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
  const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.78';
  const appCode = typeof __APP_VERSION_CODE__ !== 'undefined' ? __APP_VERSION_CODE__ : 79;
  const reportText = redactSensitiveText(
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
      `Neden       : ${reason}`,
      '',
      `--- JS Olay Tamponu (Son ${lines.length} Satır) ---`,
      ...(lines.length > 0 ? lines : ['(Henüz kayıtlı olay yok)']),
      '',
    ]
      .filter((line, i, arr) => !(line === '' && i > 0 && arr[i - 1] === ''))
      .join('\n')
  );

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
    lineCount: lines.length,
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
