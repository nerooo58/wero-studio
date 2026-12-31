import { MediaItem } from '../types';
import { hasCachedTranscriptForItem, hasCachedVisionForItem } from './analysisCache';
import { AgentId, AgentTokenUsage, DirectorRunMode, RunUsageSummary } from './types';

const DAILY_USAGE_STORAGE_KEY = 'wero_studio_daily_usage_v1';
const MAX_DAILY_DAYS = 7;

// Gentle free-tier reference indicators (NOT billing or monetary cost)
const DAILY_TOKEN_APPROACHING = 120_000;
const DAILY_TOKEN_HIGH = 350_000;
const DAILY_GROQ_AUDIO_APPROACHING_SEC = 1800; // 30 dk
const DAILY_GROQ_AUDIO_HIGH_SEC = 5400; // 90 dk

export interface DailyUsageRecord {
  dateKey: string; // YYYY-MM-DD (local device day)
  inputTokens: number;
  outputTokens: number;
  requests: number;
  groqAudioSec: number;
  groqCachedAudioSec: number;
  cacheHits: number;
  hasEstimatedTokens: boolean;
  runsCount: number;
}

interface DailyUsageStore {
  version: 1;
  days: Record<string, DailyUsageRecord>;
}

export type QuotaStatusLevel = 'ok' | 'approaching' | 'high';

export interface PreflightLoadEstimate {
  isHighLoad: boolean;
  severity: 'none' | 'moderate' | 'high';
  message: string;
  totalAudioSec: number;
  uncachedAudioSec: number;
  cachedAudioCount: number;
  visualCount: number;
  uncachedVisualCount: number;
  estRequests: number;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const ls = (globalThis as unknown as { localStorage?: Storage }).localStorage;
      if (ls) return ls;
    }
  } catch {
    return null;
  }
  return null;
}

export function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Deterministic token estimation fallback used only when a provider omits usage metadata.
 */
export function estimateTokens(text: string, frameCount = 0): number {
  const charTokens = text ? Math.ceil(text.length / 3.8) : 0;
  const imageTokens = Math.max(0, Math.round(frameCount)) * 258;
  return charTokens + imageTokens;
}

export interface RunUsageTracker {
  recordLLMCall: (info: {
    agentId: AgentId;
    inputTokens: number;
    outputTokens: number;
    estimated: boolean;
  }) => void;
  recordGroqAudioSec: (seconds: number) => void;
  recordGroqCachedAudioSec: (seconds: number) => void;
  recordCacheHit: (count?: number) => void;
  getSnapshot: () => RunUsageSummary;
}

export function createRunUsageTracker(): RunUsageTracker {
  const byAgent: Partial<Record<AgentId, AgentTokenUsage>> = {};
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalRequests = 0;
  let groqAudioSec = 0;
  let groqCachedAudioSec = 0;
  let cacheHits = 0;
  let hasEstimatedTokens = false;

  return {
    recordLLMCall({ agentId, inputTokens, outputTokens, estimated }) {
      const inTok = Math.max(0, Math.round(inputTokens || 0));
      const outTok = Math.max(0, Math.round(outputTokens || 0));
      totalInputTokens += inTok;
      totalOutputTokens += outTok;
      totalRequests += 1;
      if (estimated) hasEstimatedTokens = true;

      const prev = byAgent[agentId] ?? {
        inputTokens: 0,
        outputTokens: 0,
        requests: 0,
        estimatedCount: 0,
      };
      byAgent[agentId] = {
        inputTokens: prev.inputTokens + inTok,
        outputTokens: prev.outputTokens + outTok,
        requests: prev.requests + 1,
        estimatedCount: prev.estimatedCount + (estimated ? 1 : 0),
      };
    },
    recordGroqAudioSec(seconds) {
      if (Number.isFinite(seconds) && seconds > 0) {
        groqAudioSec = Math.round((groqAudioSec + seconds) * 10) / 10;
      }
    },
    recordGroqCachedAudioSec(seconds) {
      if (Number.isFinite(seconds) && seconds > 0) {
        groqCachedAudioSec = Math.round((groqCachedAudioSec + seconds) * 10) / 10;
      }
    },
    recordCacheHit(count = 1) {
      if (Number.isFinite(count) && count > 0) {
        cacheHits += Math.round(count);
      }
    },
    getSnapshot(): RunUsageSummary {
      const clonedByAgent: Partial<Record<AgentId, AgentTokenUsage>> = {};
      for (const [k, v] of Object.entries(byAgent)) {
        if (v) {
          clonedByAgent[k as AgentId] = { ...v };
        }
      }
      return {
        totalInputTokens,
        totalOutputTokens,
        totalRequests,
        groqAudioSec: Math.round(groqAudioSec * 10) / 10,
        groqCachedAudioSec: Math.round(groqCachedAudioSec * 10) / 10,
        cacheHits,
        hasEstimatedTokens,
        byAgent: clonedByAgent,
      };
    },
  };
}

function emptyDailyRecord(dateKey: string): DailyUsageRecord {
  return {
    dateKey,
    inputTokens: 0,
    outputTokens: 0,
    requests: 0,
    groqAudioSec: 0,
    groqCachedAudioSec: 0,
    cacheHits: 0,
    hasEstimatedTokens: false,
    runsCount: 0,
  };
}

function readDailyStore(): DailyUsageStore {
  const storage = getStorage();
  if (!storage) return { version: 1, days: {} };
  try {
    const raw = storage.getItem(DAILY_USAGE_STORAGE_KEY);
    if (!raw) return { version: 1, days: {} };
    const parsed = JSON.parse(raw) as DailyUsageStore;
    if (!parsed || parsed.version !== 1 || !parsed.days || typeof parsed.days !== 'object') {
      return { version: 1, days: {} };
    }
    return parsed;
  } catch {
    return { version: 1, days: {} };
  }
}

export function loadDailyUsage(dateKey = getLocalDateKey()): DailyUsageRecord {
  const store = readDailyStore();
  return store.days[dateKey] ? { ...store.days[dateKey] } : emptyDailyRecord(dateKey);
}

export function recordDailyUsage(run: RunUsageSummary, dateKey = getLocalDateKey()): DailyUsageRecord {
  const store = readDailyStore();
  const prev = store.days[dateKey] ?? emptyDailyRecord(dateKey);
  const next: DailyUsageRecord = {
    dateKey,
    inputTokens: prev.inputTokens + Math.max(0, run.totalInputTokens),
    outputTokens: prev.outputTokens + Math.max(0, run.totalOutputTokens),
    requests: prev.requests + Math.max(0, run.totalRequests),
    groqAudioSec: Math.round((prev.groqAudioSec + Math.max(0, run.groqAudioSec)) * 10) / 10,
    groqCachedAudioSec:
      Math.round((prev.groqCachedAudioSec + Math.max(0, run.groqCachedAudioSec)) * 10) / 10,
    cacheHits: prev.cacheHits + Math.max(0, run.cacheHits),
    hasEstimatedTokens: prev.hasEstimatedTokens || run.hasEstimatedTokens,
    runsCount: prev.runsCount + 1,
  };
  store.days[dateKey] = next;

  // Keep only the latest 7 days
  const keys = Object.keys(store.days).sort();
  let pruneGuard = 0;
  while (keys.length > MAX_DAILY_DAYS && pruneGuard++ < 365) {
    const oldest = keys.shift();
    if (oldest) delete store.days[oldest];
  }

  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(DAILY_USAGE_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Non-fatal
    }
  }
  return next;
}

export function resetTodayUsage(dateKey = getLocalDateKey()): void {
  const store = readDailyStore();
  delete store.days[dateKey];
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(DAILY_USAGE_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Non-fatal
    }
  }
}

export function getQuotaStatusLevel(daily: DailyUsageRecord): QuotaStatusLevel {
  const totalTokens = daily.inputTokens + daily.outputTokens;
  if (totalTokens >= DAILY_TOKEN_HIGH || daily.groqAudioSec >= DAILY_GROQ_AUDIO_HIGH_SEC) {
    return 'high';
  }
  if (
    totalTokens >= DAILY_TOKEN_APPROACHING ||
    daily.groqAudioSec >= DAILY_GROQ_AUDIO_APPROACHING_SEC
  ) {
    return 'approaching';
  }
  return 'ok';
}

export function formatTokenCount(count: number): string {
  const safe = Math.max(0, Math.round(count || 0));
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(2)}M`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1)}K`;
  return String(safe);
}

export function formatAudioDurationShort(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s >= 60) {
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${mins} dk ${rem} sn` : `${mins} dk`;
  }
  return `${s} sn`;
}

/**
 * Estimates whether the upcoming run has a high uncached API load so Step 4 can show
 * a gentle, informative notice before starting.
 */
export function estimatePreflightLoad(params: {
  runMode: DirectorRunMode;
  audioItems: MediaItem[];
  visualItems: MediaItem[];
  daily?: DailyUsageRecord;
}): PreflightLoadEstimate {
  const { runMode, audioItems, visualItems, daily } = params;

  if (runMode === 'local_only') {
    return {
      isHighLoad: false,
      severity: 'none',
      message: '',
      totalAudioSec: 0,
      uncachedAudioSec: 0,
      cachedAudioCount: 0,
      visualCount: visualItems.length,
      uncachedVisualCount: 0,
      estRequests: 0,
    };
  }

  let totalAudioSec = 0;
  let uncachedAudioSec = 0;
  let cachedAudioCount = 0;
  for (const a of audioItems) {
    const dur = typeof a.duration === 'number' && Number.isFinite(a.duration) ? a.duration : 0;
    totalAudioSec += dur;
    if (hasCachedTranscriptForItem(a)) {
      cachedAudioCount += 1;
    } else {
      uncachedAudioSec += dur;
    }
  }

  let uncachedVisualCount = 0;
  for (const v of visualItems) {
    if (!hasCachedVisionForItem(v)) {
      uncachedVisualCount += 1;
    }
  }

  const visionBatches = Math.ceil(uncachedVisualCount / 6);
  const whisperCalls = Math.ceil(uncachedAudioSec / 300); // rough chunk count
  const coreCalls = runMode === 'full_ai' ? 5 : 3;
  const estRequests = visionBatches + whisperCalls + coreCalls;

  const reasons: string[] = [];
  let severity: 'none' | 'moderate' | 'high' = 'none';

  if (uncachedAudioSec >= 600) {
    reasons.push(`yaklaşık ${formatAudioDurationShort(uncachedAudioSec)} önbellekte olmayan ses çözümlemesi`);
    severity = 'high';
  } else if (uncachedAudioSec >= 240) {
    reasons.push(`yaklaşık ${formatAudioDurationShort(uncachedAudioSec)} yeni ses çözümlemesi`);
    severity = 'moderate';
  }

  if (uncachedVisualCount >= 18) {
    reasons.push(`${uncachedVisualCount} yeni görsel/video Vision taraması`);
    severity = 'high';
  } else if (uncachedVisualCount >= 10) {
    reasons.push(`${uncachedVisualCount} yeni görsel/video Vision taraması`);
    if (severity === 'none') severity = 'moderate';
  }

  if (daily && getQuotaStatusLevel(daily) === 'high') {
    reasons.push('bugünkü ücretsiz kota kullanımınız yüksek seviyede');
    severity = 'high';
  } else if (daily && getQuotaStatusLevel(daily) === 'approaching' && severity === 'none') {
    reasons.push('bugünkü ücretsiz kota kullanımınız artıyor');
    severity = 'moderate';
  }

  const isHighLoad = reasons.length > 0;
  const message = isHighLoad
    ? `Bu kurguda ${reasons.join(' ve ')} bekleniyor. İsterseniz daha az medya seçebilir veya "Sadece Yerel" moduyla 0 API kullanabilirsiniz.`
    : '';

  return {
    isHighLoad,
    severity,
    message,
    totalAudioSec: Math.round(totalAudioSec),
    uncachedAudioSec: Math.round(uncachedAudioSec),
    cachedAudioCount,
    visualCount: visualItems.length,
    uncachedVisualCount,
    estRequests,
  };
}
