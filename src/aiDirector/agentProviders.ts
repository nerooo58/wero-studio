import { GoogleGenAI } from '@google/genai';
import { GEMINI_MODEL } from '../subtitles/geminiTranscriber';
import { transcribeWithGroqWhisper } from '../subtitles/groqTranscriber';
import { decodeMediaToMonoAnalysisBuffer } from '../subtitles/audioAnalysis';
import { MediaItem } from '../types';
import {
  AGENT_DEFINITIONS,
  AgentConfigsMap,
  AgentId,
  AgentSessionDisabledKeyNote,
  ApiPoolKeyEntry,
  ApiPoolKeyHealth,
  DirectorProvider,
} from './types';
import {
  buildAgentCredentialPool,
  getAgentSourceShortName,
  maskApiKey,
  ResolvedAgentCredential,
} from './settings';
import { RunUsageTracker, estimateTokens } from './usageTracker';
import { AGENT_CONTRACTS, AgentModelTier } from './rulePriority';

export const GROQ_CHAT_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
export const GROQ_MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models';
const GEMINI_MODELS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Maximum per-video analysis window supported by Kesit Çıkarıcı (1 hour). */
export const MAX_VIDEO_ANALYSIS_SEC = 3600;

/** Hard timeout for any single LLM API request so hung sockets never lock the pipeline. */
export const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 40_000;

/** Short cooldown for transient per-minute rate limits or timeouts (no sleeping — other keys serve immediately). */
export const RPM_COOLDOWN_MS = 45_000;
export const TIMEOUT_COOLDOWN_MS = 35_000;

export interface SessionDisabledKeyRecord extends AgentSessionDisabledKeyNote {}

/**
 * Per-run centralized API Pool health & rotation context:
 * - invalid / daily_limit: disabled for the entire run
 * - cooldown (RPM/TPM or timeout): temporarily sidelined until untilMs without sleeping
 * - rrCursors: rotates multi-part jobs evenly across healthy pool keys
 */
export interface AgentSessionContext {
  exhaustedKeys: Map<string, SessionDisabledKeyRecord>;
  keyStatuses: Map<string, ApiPoolKeyHealth>;
  rrCursors: Record<string, number>;
  usageTracker?: RunUsageTracker;
  onPoolChange?: () => void;
}

export function createAgentSessionContext(
  onPoolChange?: () => void,
  usageTracker?: RunUsageTracker
): AgentSessionContext {
  return {
    exhaustedKeys: new Map<string, SessionDisabledKeyRecord>(),
    keyStatuses: new Map<string, ApiPoolKeyHealth>(),
    rrCursors: {},
    usageTracker,
    onPoolChange,
  };
}

export function getCredentialKeyId(provider: DirectorProvider, apiKey: string): string {
  return `${provider}:${apiKey.trim()}`;
}

export function classifyCredentialError(
  err: unknown
): 'invalid' | 'daily_limit' | 'cooldown' | null {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();

  // Explicit invalid / unauthorized key markers
  const hasExplicitInvalidKey =
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('api_key_invalid') ||
    msg.includes('invalid api key') ||
    msg.includes('invalid_api_key') ||
    msg.includes('api key not valid') ||
    msg.includes('api key expired') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthorized') ||
    msg.includes('forbidden') ||
    msg.includes('yetkisiz') ||
    msg.includes('geçersiz api anahtar') ||
    msg.includes('anahtar geçersiz');

  if (hasExplicitInvalidKey) {
    return 'invalid';
  }

  // 404 (not found / unsupported endpoint or model) MUST NEVER mark a key as exhausted
  if (
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('not found') ||
    msg.includes('unsupported gemini api path')
  ) {
    return null;
  }

  // 400 (Bad Request / Invalid Argument) without explicit invalid-key marker MUST NEVER exhaust a key
  if (
    (msg.includes('400') || msg.includes('bad request') || msg.includes('invalid_argument') || msg.includes('invalid argument')) &&
    !hasExplicitInvalidKey
  ) {
    return null;
  }

  // Distinguish transient per-minute limits (RPM/TPM -> short cooldown) from genuine daily quota exhaustion
  const hasDailySignal =
    /per[_ ]?day|\bperday\b|daily|\brpd\b|\btpd\b|günlük|billing|insufficient_quota|exceeded your current quota|generaterequestsperday/.test(
      msg
    );
  const hasPerMinuteSignal =
    /per[_ -]?minute|requests[_ ]?per[_ ]?minute|tokens[_ ]?per[_ ]?minute|requestsperminute|tokensperminute|\brpm\b|\btpm\b|dakikalık|rate[_ ]?limit|too many requests|try again in/.test(
      msg
    );

  if (hasPerMinuteSignal && !hasDailySignal) {
    return 'cooldown';
  }
  if (hasDailySignal) {
    return 'daily_limit';
  }
  if (
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('sınır') ||
    msg.includes('kota')
  ) {
    return 'cooldown';
  }
  if (msg.includes('zaman aşım') || msg.includes('timeout') || msg.includes('timed out')) {
    return 'cooldown';
  }
  return null;
}

export function isKeyExhaustedInSession(
  session: AgentSessionContext | undefined,
  provider: DirectorProvider,
  apiKey: string
): boolean {
  if (!session) return false;
  const rec = session.exhaustedKeys.get(getCredentialKeyId(provider, apiKey));
  if (!rec) return false;
  if (rec.status === 'invalid' || rec.status === 'daily_limit') return true;
  if (rec.status === 'cooldown' && rec.untilMs && Date.now() < rec.untilMs) return true;
  // Cooldown expired naturally while other work progressed — allow key back in rotation
  if (rec.status === 'cooldown') {
    session.exhaustedKeys.delete(getCredentialKeyId(provider, apiKey));
    session.keyStatuses.set(getCredentialKeyId(provider, apiKey), 'ready');
    session.onPoolChange?.();
  }
  return false;
}

export function isFatalCredentialError(err: unknown): boolean {
  const cls = classifyCredentialError(err);
  return cls === 'invalid' || cls === 'daily_limit' || cls === 'cooldown';
}

export function markKeyExhaustedIfFatal(
  session: AgentSessionContext | undefined,
  provider: DirectorProvider,
  apiKey: string,
  err: unknown,
  meta?: { keyId?: string; label?: string }
): boolean {
  if (!session) return false;
  const cls = classifyCredentialError(err);
  if (!cls) return false;

  const id = getCredentialKeyId(provider, apiKey);
  const rawMsg = err instanceof Error ? err.message : String(err || 'Kota/yetki hatası');
  const isTimeout = rawMsg.toLowerCase().includes('zaman aşım') || rawMsg.toLowerCase().includes('timeout');
  const shortReason =
    cls === 'invalid'
      ? 'Hatalı / yetkisiz anahtar'
      : cls === 'daily_limit'
        ? 'Günlük kota doldu (bu kurguda devre dışı)'
        : isTimeout
          ? 'Zaman aşımı (geçici soğumada)'
          : 'Limitte (geçici soğumada)';

  const untilMs =
    cls === 'cooldown'
      ? Date.now() + (isTimeout ? TIMEOUT_COOLDOWN_MS : RPM_COOLDOWN_MS)
      : undefined;

  session.exhaustedKeys.set(id, {
    keyId: meta?.keyId || id,
    label: meta?.label || (provider === 'gemini' ? 'Gemini Anahtarı' : 'Groq Anahtarı'),
    maskedKey: maskApiKey(apiKey),
    provider,
    status: cls,
    reason: shortReason,
    untilMs,
  });
  session.keyStatuses.set(id, cls);
  session.onPoolChange?.();
  return true;
}

export function markKeyWorkingInSession(
  session: AgentSessionContext | undefined,
  provider: DirectorProvider,
  apiKey: string,
  working: boolean
): void {
  if (!session) return;
  const id = getCredentialKeyId(provider, apiKey);
  if (session.exhaustedKeys.has(id)) return;
  session.keyStatuses.set(id, working ? 'working' : 'ready');
}

export function getSessionDisabledKeyNotes(
  session: AgentSessionContext | undefined
): AgentSessionDisabledKeyNote[] {
  if (!session) return [];
  const now = Date.now();
  const out: AgentSessionDisabledKeyNote[] = [];
  for (const [id, rec] of session.exhaustedKeys.entries()) {
    if (rec.status === 'cooldown' && rec.untilMs && now >= rec.untilMs) {
      session.exhaustedKeys.delete(id);
      continue;
    }
    out.push({ ...rec });
  }
  return out;
}

/**
 * Returns currently healthy credentials with round-robin rotation so multi-part jobs
 * spread evenly across the pool while honoring an explicitly pinned key first.
 */
export function getRotatedHealthyCredentials(
  rawPool: ResolvedAgentCredential[],
  session: AgentSessionContext | undefined,
  rotationScopeKey: string
): ResolvedAgentCredential[] {
  const healthy = rawPool.filter(
    (c) => !isKeyExhaustedInSession(session, c.provider, c.apiKey)
  );
  if (healthy.length <= 1 || !session) return healthy;

  const pinned = healthy.filter((c) => c.isPinned);
  const unpinned = healthy.filter((c) => !c.isPinned);
  if (unpinned.length <= 1) return [...pinned, ...unpinned];

  const primaryProv = unpinned[0].provider;
  const sameProv = unpinned.filter((c) => c.provider === primaryProv);
  const altProv = unpinned.filter((c) => c.provider !== primaryProv);

  const cursor = (session.rrCursors[rotationScopeKey] ?? 0) % Math.max(1, sameProv.length);
  session.rrCursors[rotationScopeKey] = (cursor + 1) % Math.max(1, sameProv.length);

  const rotatedSame = [...sameProv.slice(cursor), ...sameProv.slice(0, cursor)];
  return [...pinned, ...rotatedSame, ...altProv];
}

/**
 * Zero-token live connection check for a single pooled API key (strict 12s timeout).
 * Uses header-based auth so the raw key is never embedded in URLs or logs.
 */
export async function testApiPoolKey(params: {
  provider: DirectorProvider;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<{ status: 'ready' | 'invalid' | 'limited'; message: string }> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    return { status: 'invalid', message: 'Anahtar boş.' };
  }
  const linked = createLinkedTimeoutController(params.signal, 12_000);
  try {
    const res =
      params.provider === 'groq'
        ? await fetch(GROQ_MODELS_ENDPOINT, {
            method: 'GET',
            headers: { Authorization: `Bearer ${cleanKey}` },
            signal: linked.signal,
          })
        : await fetch(GEMINI_MODELS_ENDPOINT, {
            method: 'GET',
            headers: { 'x-goog-api-key': cleanKey },
            signal: linked.signal,
          });

    if (res.ok) {
      return { status: 'ready', message: 'Bağlantı başarılı · Hazır' };
    }
    if (res.status === 401 || res.status === 403 || res.status === 400) {
      return { status: 'invalid', message: 'Anahtar geçersiz veya yetkisiz.' };
    }
    if (res.status === 429) {
      return { status: 'limited', message: 'Kota / istek sınırında (limitte).' };
    }
    return { status: 'invalid', message: `Sunucu yanıtı: HTTP ${res.status}` };
  } catch {
    if (params.signal?.aborted) {
      return { status: 'invalid', message: 'Test iptal edildi.' };
    }
    if (linked.didTimeout()) {
      return { status: 'limited', message: 'Zaman aşımı (12 sn) — tekrar deneyin.' };
    }
    return { status: 'invalid', message: 'Sunucuya bağlanılamadı. İnterneti kontrol edin.' };
  } finally {
    linked.cleanup();
  }
}

function createLinkedTimeoutController(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number
): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(3000, timeoutMs));

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    },
  };
}

async function raceWithAbortAndTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutLabel: string,
  parentSignal?: AbortSignal,
  onTimeout?: () => void
): Promise<T> {
  if (parentSignal?.aborted) {
    throw new Error('İşlem iptal edildi.');
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;

  const guardPromise = new Promise<never>((_, reject) => {
    timer = globalThis.setTimeout(() => {
      onTimeout?.();
      reject(new Error(`${timeoutLabel} zaman aşımına uğradı (${Math.round(timeoutMs / 1000)} sn).`));
    }, Math.max(3000, timeoutMs));

    if (parentSignal) {
      onAbort = () => reject(new Error('İşlem iptal edildi.'));
      parentSignal.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    return await Promise.race([promise, guardPromise]);
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
    if (parentSignal && onAbort) {
      parentSignal.removeEventListener('abort', onAbort);
    }
  }
}

const GROQ_PREFERRED_STRONG = [
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'openai/gpt-oss-120b',
  'qwen/qwen3-32b',
  'moonshotai/kimi-k2-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
];

const GROQ_PREFERRED_LIGHT = [
  'llama-3.1-8b-instant',
  'openai/gpt-oss-20b',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'qwen/qwen3-32b',
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'openai/gpt-oss-120b',
  'moonshotai/kimi-k2-instruct',
];

const GROQ_FALLBACK_STRONG = [
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'qwen/qwen3-32b',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama-3.1-8b-instant',
];

const GROQ_FALLBACK_LIGHT = [
  'llama-3.1-8b-instant',
  'openai/gpt-oss-20b',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama-3.3-70b-versatile',
];

export interface MultimodalFrame {
  label: string;
  base64Jpeg: string;
  timeSec?: number;
  sceneChangeScore?: number;
  audioEnergyLevel?: 'silent' | 'normal' | 'high';
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function formatSecTimestamp(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('İşlem iptal edildi.');
  }
}

export function getAgentLabel(agentId: AgentId): string {
  return AGENT_DEFINITIONS.find((d) => d.id === agentId)?.name ?? agentId;
}

export function formatProviderError(
  provider: DirectorProvider,
  err: unknown,
  agentId?: AgentId
): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  const label = provider === 'gemini' ? 'Gemini' : 'Groq';
  const agentPrefix = agentId ? `${getAgentLabel(agentId)} — ` : '';

  if (lower.includes('iptal edildi')) return 'İşlem iptal edildi.';
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('invalid_api_key') ||
    lower.includes('api key not valid') ||
    lower.includes('api key expired') ||
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('yetkisiz') ||
    lower.includes('geçersiz api anahtar')
  ) {
    return `${agentPrefix}${label} API anahtarı geçersiz veya yetkisiz. Lütfen AI Ayarları bölümünden kontrol edin.`;
  }
  if (
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate') ||
    lower.includes('resource_exhausted') ||
    lower.includes('sınır')
  ) {
    return `${agentPrefix}${label} istek/kota sınırı (429): ${raw}`;
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('load failed') ||
    lower.includes('bağlanılamadı')
  ) {
    return `${agentPrefix}${label} sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.`;
  }
  return raw ? `${agentPrefix}${raw}` : `${agentPrefix}${label} yanıt verirken bir hata oluştu.`;
}

function isExcludedGroqModel(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    lower.includes('whisper') ||
    lower.includes('tts') ||
    lower.includes('playai') ||
    lower.includes('orpheus') ||
    lower.includes('guard') ||
    lower.includes('safeguard') ||
    lower.includes('nomic') ||
    lower.includes('allam') ||
    lower.includes('distil')
  );
}

export function rankGroqModels(ids: string[], tier: AgentModelTier = 'strong'): string[] {
  const preferred = tier === 'light' ? GROQ_PREFERRED_LIGHT : GROQ_PREFERRED_STRONG;
  const score = (id: string): number => {
    const idx = preferred.indexOf(id);
    if (idx >= 0) return idx;
    if (tier === 'light') {
      if (id.includes('8b') || id.includes('20b') || id.includes('scout')) return 20;
      if (id.includes('32b')) return 30;
      if (id.includes('70b') || id.includes('120b') || id.includes('maverick')) return 45;
    } else {
      if (id.includes('70b') || id.includes('120b') || id.includes('maverick')) return 20;
      if (id.includes('llama-4')) return 25;
      if (id.includes('qwen')) return 30;
      if (id.includes('gpt-oss')) return 35;
    }
    return 50;
  };
  return Array.from(new Set(ids)).sort((a, b) => score(a) - score(b));
}

export async function discoverGroqDirectorModels(
  apiKey: string,
  signal?: AbortSignal,
  tier: AgentModelTier = 'strong'
): Promise<string[]> {
  const fallbackList = tier === 'light' ? GROQ_FALLBACK_LIGHT : GROQ_FALLBACK_STRONG;
  const linked = createLinkedTimeoutController(signal, 10_000);
  try {
    const res = await fetch(GROQ_MODELS_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      signal: linked.signal,
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new Error(
          'Groq API anahtarı geçersiz veya yetkisiz. Lütfen AI Ayarları bölümünden kontrol edin.'
        );
      }
      if (res.status === 429) {
        throw new Error('Groq ücretsiz istek/kota sınırı doldu (429).');
      }
      return [...fallbackList];
    }

    const payload = (await res.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const activeIds = (payload.data ?? [])
      .filter((m) => m.active !== false && typeof m.id === 'string')
      .map((m) => (m.id || '').trim())
      .filter((id) => id.length > 0 && !isExcludedGroqModel(id));

    if (activeIds.length === 0) {
      return [...fallbackList];
    }

    return rankGroqModels(activeIds, tier);
  } catch (err) {
    if (signal?.aborted) {
      throw new Error('İşlem iptal edildi.');
    }
    if (
      err instanceof Error &&
      (err.message.includes('Groq API anahtarı geçersiz') || err.message.includes('429'))
    ) {
      throw err;
    }
    return [...fallbackList];
  } finally {
    linked.cleanup();
  }
}

export async function callGeminiMultimodal(params: {
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  frames?: MultimodalFrame[];
  frameIntro?: string;
  modelTier?: AgentModelTier;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{
  text: string;
  modelUsed: string;
  modelFallbackNote?: string;
  usage: { inputTokens: number; outputTokens: number; estimated: boolean };
}> {
  const cleanKey = params.apiKey.trim();
  const requestTimeoutMs = params.timeoutMs ?? DEFAULT_LLM_REQUEST_TIMEOUT_MS;
  const ai = new GoogleGenAI({ apiKey: cleanKey });
  let lastError: unknown = null;
  const primaryModel = GEMINI_MODEL;

  const hasFrames = Boolean(params.frames && params.frames.length > 0);
  const multimodalContents = hasFrames
    ? [
        {
          text:
            params.frameIntro ||
            'Aşağıda yüklenen görsel ve video kare önizlemeleri sırayla verilmiştir. Her karenin içeriğini ve zamanını dikkate alarak yanıt üret.',
        },
        ...params.frames!.flatMap((frame) => [
          { text: frame.label },
          { inlineData: { mimeType: 'image/jpeg', data: frame.base64Jpeg } },
        ]),
        { text: params.userPrompt },
      ]
    : params.userPrompt;

  // Use ONLY the single configured Gemini model (gemini-3.5-flash-lite) across all Gemini calls
  const candidateModels = [GEMINI_MODEL];
  for (let modelIdx = 0; modelIdx < candidateModels.length; modelIdx++) {
    const model = candidateModels[modelIdx];
    const hasNextCandidate = modelIdx + 1 < candidateModels.length;
    throwIfAborted(params.signal);
    const contentModes = hasFrames ? [multimodalContents, params.userPrompt] : [params.userPrompt];

    for (const contents of contentModes) {
      let modelFatal = false;
      for (const useJsonMime of [true, false]) {
        const linked = createLinkedTimeoutController(params.signal, requestTimeoutMs);
        try {
          const response = await raceWithAbortAndTimeout(
            ai.models.generateContent({
              model,
              contents,
              config: {
                systemInstruction: params.systemInstruction,
                abortSignal: linked.signal,
                ...(useJsonMime ? { responseMimeType: 'application/json' } : {}),
              },
            }),
            requestTimeoutMs,
            'Gemini AI',
            params.signal,
            () => linked.cleanup()
          );
          const text = (response.text || '').trim();
          if (!text) {
            throw new Error('Gemini boş yanıt döndürdü.');
          }
          const meta = (response as unknown as {
            usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
            };
          })?.usageMetadata;
          const hasRealUsage =
            typeof meta?.promptTokenCount === 'number' &&
            Number.isFinite(meta.promptTokenCount);
          const usage = hasRealUsage
            ? {
                inputTokens: Math.max(0, Math.round(meta!.promptTokenCount!)),
                outputTokens: Math.max(
                  0,
                  Math.round(
                    typeof meta?.candidatesTokenCount === 'number' &&
                      Number.isFinite(meta.candidatesTokenCount)
                      ? meta.candidatesTokenCount
                      : estimateTokens(text)
                  )
                ),
                estimated: false,
              }
            : {
                inputTokens: estimateTokens(
                  `${params.systemInstruction}\n${params.userPrompt}`,
                  typeof contents === 'string' ? 0 : params.frames?.length ?? 0
                ),
                outputTokens: estimateTokens(text),
                estimated: true,
              };
          const modelFallbackNote =
            primaryModel && model !== primaryModel
              ? `Tercih edilen "${primaryModel}" modeli yanıt vermediği için "${model}" kullanıldı.`
              : undefined;
          return { text, modelUsed: model, modelFallbackNote, usage };
        } catch (err) {
          if (params.signal?.aborted) {
            throw new Error('İşlem iptal edildi.');
          }
          lastError = err;
          const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
          const errKind = classifyCredentialError(err);
          if (errKind === 'invalid') {
            throw err;
          }
          if (
            !hasNextCandidate &&
            (isFatalCredentialError(err) || linked.didTimeout() || msg.includes('zaman aşım'))
          ) {
            throw err;
          }
          if (
            hasNextCandidate &&
            (errKind === 'cooldown' ||
              errKind === 'daily_limit' ||
              linked.didTimeout() ||
              msg.includes('zaman aşım'))
          ) {
            modelFatal = true;
            break;
          }
          const isMimeRejection =
            useJsonMime &&
            (msg.includes('responsemimetype') ||
              msg.includes('response_mime_type') ||
              msg.includes('json mode is not enabled') ||
              msg.includes('invalid argument'));
          if (!isMimeRejection) {
            const isImageUnsupported =
              typeof contents !== 'string' &&
              (msg.includes('image') ||
                msg.includes('multimodal') ||
                msg.includes('inline_data') ||
                msg.includes('unsupported'));
            if (!isImageUnsupported) {
              modelFatal = true;
            }
            break;
          }
        } finally {
          linked.cleanup();
        }
      }
      if (modelFatal) break;
    }
  }

  throw lastError ?? new Error('Gemini yanıt vermedi.');
}

function isGroqSizeOrTpmError(status: number, errText: string): boolean {
  const lower = errText.toLowerCase();
  return (
    status === 413 ||
    lower.includes('too large') ||
    lower.includes('tokens per minute') ||
    lower.includes('request entity') ||
    lower.includes('context_length') ||
    lower.includes('maximum context length') ||
    (status === 429 && lower.includes('requested'))
  );
}

async function sendGroqChatCompletion(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  useJsonFormat: boolean;
  temperature?: number;
  signal?: AbortSignal;
}): Promise<
  | {
      ok: true;
      text: string;
      usage: { inputTokens: number; outputTokens: number; estimated: boolean };
    }
  | { ok: false; status: number; errText: string }
> {
  const bodyObj: Record<string, unknown> = {
    model: params.model,
    temperature: params.temperature ?? 0.45,
    messages: [
      { role: 'system', content: params.systemInstruction },
      { role: 'user', content: params.userPrompt },
    ],
  };
  if (params.useJsonFormat) {
    bodyObj.response_format = { type: 'json_object' };
  }

  const response = await fetch(GROQ_CHAT_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey.trim()}`,
    },
    body: JSON.stringify(bodyObj),
    signal: params.signal,
  });

  if (!response.ok) {
    let errText = '';
    try {
      const json = (await response.json()) as { error?: { message?: string } };
      errText = json?.error?.message || '';
    } catch {
      errText = '';
    }
    return { ok: false, status: response.status, errText };
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = data?.choices?.[0]?.message?.content?.trim() || '';
  if (!text) {
    return { ok: false, status: 500, errText: 'Groq boş yanıt döndürdü.' };
  }
  const hasRealUsage =
    typeof data?.usage?.prompt_tokens === 'number' &&
    Number.isFinite(data.usage.prompt_tokens);
  const usage = hasRealUsage
    ? {
        inputTokens: Math.max(0, Math.round(data.usage!.prompt_tokens!)),
        outputTokens: Math.max(
          0,
          Math.round(
            typeof data?.usage?.completion_tokens === 'number' &&
              Number.isFinite(data.usage.completion_tokens)
              ? data.usage.completion_tokens
              : estimateTokens(text)
          )
        ),
        estimated: false,
      }
    : {
        inputTokens: estimateTokens(`${params.systemInstruction}\n${params.userPrompt}`),
        outputTokens: estimateTokens(text),
        estimated: true,
      };
  return { ok: true, text, usage };
}

export async function callGroqText(params: {
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  ultraCompactUserPrompt?: string;
  modelTier?: AgentModelTier;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{
  text: string;
  modelUsed: string;
  modelFallbackNote?: string;
  usage: { inputTokens: number; outputTokens: number; estimated: boolean };
}> {
  const tier: AgentModelTier = params.modelTier ?? 'strong';
  const requestTimeoutMs = params.timeoutMs ?? DEFAULT_LLM_REQUEST_TIMEOUT_MS;
  const models = await discoverGroqDirectorModels(params.apiKey, params.signal, tier);
  const primaryModel = models[0] || '';
  let lastError: unknown = null;

  // Try up to 3 distinct Groq models per key; abort immediately on invalid credentials,
  // while letting per-model rate limits fall back cleanly to the next model tier on the same key.
  const candidateModels = models.slice(0, 3);
  for (let modelIdx = 0; modelIdx < candidateModels.length; modelIdx++) {
    const model = candidateModels[modelIdx];
    const hasNextCandidate = modelIdx + 1 < candidateModels.length;
    throwIfAborted(params.signal);
    const promptVariants = params.ultraCompactUserPrompt
      ? [params.userPrompt, params.ultraCompactUserPrompt]
      : [params.userPrompt];

    let activePromptIdx = 0;
    let useJsonFormat = true;

    for (let attempt = 0; attempt < 2; attempt++) {
      const linked = createLinkedTimeoutController(params.signal, requestTimeoutMs);
      try {
        const promptToUse = promptVariants[activePromptIdx] ?? params.userPrompt;
        const res = await sendGroqChatCompletion({
          apiKey: params.apiKey,
          model,
          systemInstruction: params.systemInstruction,
          userPrompt: promptToUse,
          useJsonFormat,
          temperature: params.temperature,
          signal: linked.signal,
        });

        if ('text' in res) {
          const modelFallbackNote =
            primaryModel && model !== primaryModel
              ? `Tercih edilen "${primaryModel}" modeli yerine yedek "${model}" kullanıldı.`
              : undefined;
          return { text: res.text, modelUsed: model, modelFallbackNote, usage: res.usage };
        }

        const err = new Error(res.errText || `Groq HTTP ${res.status}`);
        if (res.status === 401 || res.status === 403) {
          throw err;
        }
        lastError = err;

        const lower = res.errText.toLowerCase();
        const isSizeError = isGroqSizeOrTpmError(res.status, res.errText);
        if (isSizeError && activePromptIdx + 1 < promptVariants.length) {
          activePromptIdx += 1;
          continue;
        }

        if (res.status === 429 || lower.includes('rate_limit') || lower.includes('quota')) {
          if (hasNextCandidate && classifyCredentialError(err) !== 'daily_limit') {
            break;
          }
          throw err;
        }

        if (
          useJsonFormat &&
          res.status === 400 &&
          (lower.includes('response_format') ||
            lower.includes('json_validate_failed') ||
            lower.includes('json'))
        ) {
          useJsonFormat = false;
          continue;
        }

        break;
      } catch (err) {
        if (params.signal?.aborted) {
          throw new Error('İşlem iptal edildi.');
        }
        if (linked.didTimeout()) {
          const tErr = new Error(`Groq AI zaman aşımına uğradı (${Math.round(requestTimeoutMs / 1000)} sn).`);
          if (hasNextCandidate) {
            lastError = tErr;
            break;
          }
          throw tErr;
        }
        lastError = err;
        const errKind = classifyCredentialError(err);
        if (errKind === 'invalid' || (!hasNextCandidate && isFatalCredentialError(err))) {
          throw err;
        }
        break;
      } finally {
        linked.cleanup();
      }
    }
  }

  throw lastError ?? new Error('Groq AI yanıt vermedi.');
}

export interface AgentLLMResult {
  text: string;
  providerUsed: DirectorProvider;
  modelUsed: string;
  borrowedNote?: string;
  modelFallbackNote?: string;
  usage?: { inputTokens: number; outputTokens: number; estimated: boolean };
}

/**
 * Invokes an active agent using its stage-compatible Central API Pool swarm:
 * pinned key (if healthy) -> round-robin healthy pool keys on primary provider -> alternate provider.
 * Skips keys sidelined/invalid in `session` and tries each healthy key at most once (zero sleep!).
 */
export async function invokeAgentLLM(params: {
  agentId: AgentId;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys?: { groqApiKey?: string; geminiApiKey?: string };
  apiPool?: ApiPoolKeyEntry[];
  rotationKey?: string;
  systemInstruction: string;
  userPrompt: string;
  compactUserPrompt?: string;
  frames?: MultimodalFrame[];
  frameIntro?: string;
  modelTier?: AgentModelTier;
  temperature?: number;
  timeoutMs?: number;
  session?: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<AgentLLMResult> {
  const modelTier: AgentModelTier = params.modelTier ?? AGENT_CONTRACTS[params.agentId].modelTier;
  const hasVisionFrames = Boolean(params.frames && params.frames.length > 0);
  const rawPool = buildAgentCredentialPool(
    params.agentId,
    params.configs,
    params.allowFallback || hasVisionFrames,
    params.legacyKeys,
    params.apiPool
  );

  if (rawPool.length === 0) {
    throw new Error(
      `${getAgentLabel(params.agentId)} için geçerli bir API anahtarı bulunamadı. Lütfen AI Ayarları bölümünden anahtar ekleyin.`
    );
  }

  let attempts = getRotatedHealthyCredentials(
    rawPool,
    params.session,
    params.rotationKey || params.agentId
  );

  // Vision frames can ONLY be inspected by Gemini multimodal; never route Vision payloads to text-only Groq first
  if (hasVisionFrames) {
    const geminiFirst = attempts.filter((c) => c.provider === 'gemini');
    const rest = attempts.filter((c) => c.provider !== 'gemini');
    attempts = [...geminiFirst, ...rest];
  }

  if (attempts.length === 0) {
    const disabledNotes = getSessionDisabledKeyNotes(params.session);
    const reasonSuffix =
      disabledNotes.length > 0
        ? ` (${disabledNotes
            .slice(0, 3)
            .map((k) => `${k.label} [${k.maskedKey}]: ${k.reason}`)
            .join('; ')})`
        : '';
    throw new Error(
      `${getAgentLabel(params.agentId)} — Havuzdaki tüm uyumlu API anahtarları geçici/kalıcı devre dışı${reasonSuffix}.`
    );
  }

  let lastError: string | null = null;
  let failoverTriggered = false;

  for (const cred of attempts) {
    throwIfAborted(params.signal);
    const keyLabel = cred.label || getAgentSourceShortName(cred.sourceAgentId);
    const baseBorrowedNote =
      cred.isFallbackProvider
        ? `Yedek sağlayıcı kullanıldı: ${keyLabel} (${cred.provider === 'gemini' ? 'Gemini' : 'Groq'})`
        : failoverTriggered || cred.isFallbackKey
          ? `Havuz yedeği devrede: ${keyLabel} (${cred.provider === 'gemini' ? 'Gemini' : 'Groq'})`
          : undefined;

    markKeyWorkingInSession(params.session, cred.provider, cred.apiKey, true);
    try {
      if (cred.provider === 'gemini') {
        const res = await callGeminiMultimodal({
          apiKey: cred.apiKey,
          systemInstruction: params.systemInstruction,
          userPrompt: params.userPrompt,
          frames: params.frames,
          frameIntro: params.frameIntro,
          modelTier,
          timeoutMs: params.timeoutMs,
          signal: params.signal,
        });
        markKeyWorkingInSession(params.session, cred.provider, cred.apiKey, false);
        params.session?.usageTracker?.recordLLMCall({
          agentId: params.agentId,
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
          estimated: res.usage.estimated,
        });
        const combinedNote = [baseBorrowedNote, res.modelFallbackNote].filter(Boolean).join(' · ') || undefined;
        return {
          text: res.text,
          providerUsed: 'gemini',
          modelUsed: res.modelUsed,
          borrowedNote: combinedNote,
          modelFallbackNote: res.modelFallbackNote,
          usage: res.usage,
        };
      } else {
        const res = await callGroqText({
          apiKey: cred.apiKey,
          systemInstruction: params.systemInstruction,
          userPrompt: params.compactUserPrompt || params.userPrompt,
          ultraCompactUserPrompt: params.compactUserPrompt,
          modelTier,
          temperature: params.temperature,
          timeoutMs: params.timeoutMs,
          signal: params.signal,
        });
        markKeyWorkingInSession(params.session, cred.provider, cred.apiKey, false);
        params.session?.usageTracker?.recordLLMCall({
          agentId: params.agentId,
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
          estimated: res.usage.estimated,
        });
        const combinedNote = [baseBorrowedNote, res.modelFallbackNote].filter(Boolean).join(' · ') || undefined;
        return {
          text: res.text,
          providerUsed: 'groq',
          modelUsed: res.modelUsed,
          borrowedNote: combinedNote,
          modelFallbackNote: res.modelFallbackNote,
          usage: res.usage,
        };
      }
    } catch (err) {
      if (params.signal?.aborted) {
        markKeyWorkingInSession(params.session, cred.provider, cred.apiKey, false);
        throw new Error('İşlem iptal edildi.');
      }
      failoverTriggered = true;
      const marked = markKeyExhaustedIfFatal(params.session, cred.provider, cred.apiKey, err, {
        keyId: cred.keyId,
        label: keyLabel,
      });
      if (!marked) {
        markKeyWorkingInSession(params.session, cred.provider, cred.apiKey, false);
      }
      lastError = formatProviderError(cred.provider, err, params.agentId);
    }
  }

  throw new Error(lastError || `${getAgentLabel(params.agentId)} yanıt veremedi.`);
}

export function extractJsonObjectLoose<T = Record<string, unknown>>(rawText: string): T | null {
  const cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // Try code fence or outer braces
  }
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    return null;
  }
  return null;
}

/** Hard timeout for any media callback (img.onload, canvas.toBlob, FileReader.onload, video.onseeked). */
export const MEDIA_CALLBACK_TIMEOUT_MS = 6_000;

/**
 * Wraps any Promise/callback with a hard timeout so hung WebView callbacks never freeze the pipeline.
 * Resolves to `fallback` instead of hanging forever.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = MEDIA_CALLBACK_TIMEOUT_MS,
  fallback: T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), Math.max(10, timeoutMs));
  });
  try {
    return await Promise.race([promise.catch(() => fallback), timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Yields to the browser/WebView compositor with a real 16ms paint breathing window
 * so scrolling and Cancel buttons stay responsive during Stage 02.
 */
export function yieldWithPaint(delayMs = 16): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, delayMs));
  });
}

export function yieldToMain(): Promise<void> {
  return yieldWithPaint(16);
}

/**
 * Throttles frequent progress updates to ~2x/sec (default 450ms) while guaranteeing
 * the latest trailing update is delivered.
 */
export function createThrottledCallback<A extends unknown[]>(
  fn: (...args: A) => void,
  intervalMs = 450
): { call: (...args: A) => void; flush: () => void; cancel: () => void } {
  let lastInvokeMs = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingArgs: A | null = null;

  const invoke = (args: A) => {
    lastInvokeMs = Date.now();
    pendingArgs = null;
    fn(...args);
  };

  const call = (...args: A) => {
    const now = Date.now();
    const elapsed = now - lastInvokeMs;
    if (lastInvokeMs === 0 || elapsed >= intervalMs) {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      invoke(args);
      return;
    }
    pendingArgs = args;
    if (timer === null) {
      timer = setTimeout(() => {
        timer = null;
        if (pendingArgs) {
          invoke(pendingArgs);
        }
      }, Math.max(0, intervalMs - elapsed));
    }
  };

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingArgs) {
      invoke(pendingArgs);
    }
  };

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pendingArgs = null;
  };

  return { call, flush, cancel };
}

function bytesToBase64Chunked(bytes: Uint8Array): string | null {
  try {
    if (typeof btoa === 'function') {
      const CHUNK_SIZE = 0x2000;
      const chunks: string[] = [];
      for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
        const slice = bytes.subarray(i, i + CHUNK_SIZE);
        chunks.push(String.fromCharCode(...slice));
      }
      return btoa(chunks.join(''));
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
  } catch {
    return null;
  }
  return null;
}

async function blobToBase64Async(blob: Blob): Promise<string | null> {
  if (typeof FileReader !== 'undefined') {
    let readerRef: FileReader | null = null;
    const readerPromise = new Promise<string | null>((resolve) => {
      try {
        const reader = new FileReader();
        readerRef = reader;
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            const comma = reader.result.indexOf(',');
            resolve(comma >= 0 ? reader.result.slice(comma + 1) : null);
          } else {
            resolve(null);
          }
        };
        reader.onerror = () => resolve(null);
        reader.onabort = () => resolve(null);
        reader.readAsDataURL(blob);
      } catch {
        resolve(null);
      }
    });
    const viaReader = await withTimeout(readerPromise, MEDIA_CALLBACK_TIMEOUT_MS, null);
    if (viaReader) return viaReader;
    try {
      if (readerRef && (readerRef as FileReader).readyState === 1) {
        (readerRef as FileReader).abort();
      }
    } catch {
      // Ignore abort cleanup error
    }
  }

  try {
    const buffer = await withTimeout(blob.arrayBuffer(), MEDIA_CALLBACK_TIMEOUT_MS, null);
    if (!buffer) return null;
    return bytesToBase64Chunked(new Uint8Array(buffer));
  } catch {
    return null;
  }
}

async function canvasToJpegBase64OnceAsync(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<string | null> {
  if (typeof canvas.toBlob === 'function') {
    const toBlobPromise = new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((res) => resolve(res), 'image/jpeg', quality);
      } catch {
        resolve(null);
      }
    });
    const blob = await withTimeout(toBlobPromise, MEDIA_CALLBACK_TIMEOUT_MS, null);
    if (blob) {
      return blobToBase64Async(blob);
    }
  }
  try {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const comma = dataUrl.indexOf(',');
    return comma >= 0 ? dataUrl.slice(comma + 1) : null;
  } catch {
    return null;
  }
}

async function encodeCanvasToJpegBase64Async(
  canvas: HTMLCanvasElement,
  primaryQuality: number,
  fallbackQuality: number,
  maxBase64Len: number
): Promise<string | null> {
  let base64 = await canvasToJpegBase64OnceAsync(canvas, primaryQuality);
  if (base64 && base64.length > maxBase64Len) {
    const smaller = await canvasToJpegBase64OnceAsync(canvas, fallbackQuality);
    if (smaller) base64 = smaller;
  }
  return base64;
}

export async function renderImageUrlToJpegBase64(url: string, maxDim = 360): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const clampedMaxDim = Math.min(512, Math.max(16, maxDim));
  const img = new Image();
  img.crossOrigin = 'anonymous';
  const cleanupImg = () => {
    img.onload = null;
    img.onerror = null;
    try {
      img.removeAttribute('src');
    } catch {
      // ignore
    }
  };
  const decodePromise = new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (res: string | null) => {
      if (settled) return;
      settled = true;
      cleanupImg();
      resolve(res);
    };
    img.onload = () => {
      void (async () => {
        const canvas = document.createElement('canvas');
        try {
          const w = img.naturalWidth || img.width || 1;
          const h = img.naturalHeight || img.height || 1;
          const scale = Math.min(1, clampedMaxDim / Math.max(w, h));
          const cw = Math.max(16, Math.round(w * scale));
          const ch = Math.max(16, Math.round(h * scale));
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finish(null);
            return;
          }
          ctx.drawImage(img, 0, 0, cw, ch);
          const base64 = await encodeCanvasToJpegBase64Async(canvas, 0.64, 0.46, 115_000);
          finish(base64);
        } catch {
          finish(null);
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      })();
    };
    img.onerror = () => finish(null);
    img.src = url;
  });

  try {
    return await withTimeout(decodePromise, MEDIA_CALLBACK_TIMEOUT_MS, null);
  } finally {
    cleanupImg();
  }
}

function computeSignatureDiff(a: Uint8Array | null, b: Uint8Array): number {
  if (!a || a.length !== b.length || b.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < b.length; i++) {
    sum += Math.abs(b[i] - a[i]);
  }
  return Math.round((sum / (b.length * 255)) * 100);
}

/**
 * Memory-safe sequential timeline frame sampler for videos up to 1 hour (3600s).
 * Never duplicates video blobs in RAM; seeks one tiny `<video>` element across
 * evenly spaced timestamps (capped at 12 frames), downscales frames to <=512px JPEG
 * asynchronously, measures lightweight scene-change scores, and immediately frees
 * all video/canvas resources.
 */
export async function extractVideoTimelineFrames(params: {
  url: string;
  durationHint?: number;
  labelPrefix: string;
  maxDim?: number;
  signal?: AbortSignal;
  onSampleProgress?: (sampled: number, total: number, timeSec: number) => void;
}): Promise<{ durationSec: number; frames: MultimodalFrame[]; wasCappedAtOneHour: boolean }> {
  if (typeof document === 'undefined') {
    return {
      durationSec: Math.min(MAX_VIDEO_ANALYSIS_SEC, params.durationHint ?? 0),
      frames: [],
      wasCappedAtOneHour: (params.durationHint ?? 0) > MAX_VIDEO_ANALYSIS_SEC,
    };
  }

  const maxDim = Math.min(512, Math.max(16, params.maxDim ?? 320));
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.crossOrigin = 'anonymous';

  let canvas: HTMLCanvasElement | null = null;
  let sigCanvas: HTMLCanvasElement | null = null;

  const cleanup = () => {
    try {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore cleanup errors
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
    if (sigCanvas) {
      sigCanvas.width = 0;
      sigCanvas.height = 0;
      sigCanvas = null;
    }
  };

  try {
    const metadataPromise = new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        video.onloadedmetadata = null;
        video.onerror = null;
        resolve(ok);
      };
      video.onloadedmetadata = () => done(true);
      video.onerror = () => done(false);
      video.src = params.url;
    });
    const metadataLoaded = await withTimeout(metadataPromise, MEDIA_CALLBACK_TIMEOUT_MS, false);
    video.onloadedmetadata = null;
    video.onerror = null;

    if (!metadataLoaded || params.signal?.aborted) {
      return {
        durationSec: Math.min(MAX_VIDEO_ANALYSIS_SEC, params.durationHint ?? 0),
        frames: [],
        wasCappedAtOneHour: (params.durationHint ?? 0) > MAX_VIDEO_ANALYSIS_SEC,
      };
    }

    const rawDuration =
      Number.isFinite(video.duration) && video.duration > 0.2
        ? video.duration
        : params.durationHint && params.durationHint > 0.2
          ? params.durationHint
          : 4;
    const wasCappedAtOneHour = rawDuration > MAX_VIDEO_ANALYSIS_SEC;
    const durationSec = Math.min(MAX_VIDEO_ANALYSIS_SEC, rawDuration);

    // Adaptive sample count capped at 12 frames to avoid tablet UI stalls & RAM spikes
    const targetFrameCount =
      durationSec <= 25
        ? Math.max(4, Math.min(8, Math.round(durationSec / 3)))
        : durationSec <= 180
          ? 10
          : 12;

    const sampleTimes: number[] = [];
    for (let i = 0; i < targetFrameCount; i++) {
      const frac = targetFrameCount === 1 ? 0.2 : (i + 0.35) / targetFrameCount;
      const t = Math.max(0.1, Math.min(Math.max(0.1, durationSec - 0.2), durationSec * frac));
      sampleTimes.push(round3(t));
    }

    canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    sigCanvas = document.createElement('canvas');
    sigCanvas.width = 32;
    sigCanvas.height = 18;
    const sigCtx = sigCanvas.getContext('2d');

    const frames: MultimodalFrame[] = [];
    let prevSig: Uint8Array | null = null;

    for (let i = 0; i < sampleTimes.length; i++) {
      if (params.signal?.aborted) break;
      const timeSec = sampleTimes[i];
      params.onSampleProgress?.(i + 1, sampleTimes.length, timeSec);

      const seekPromise = new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          video.onseeked = null;
          video.onerror = null;
          resolve(ok);
        };
        video.onseeked = () => done(true);
        video.onerror = () => done(false);
        try {
          if (Math.abs(video.currentTime - timeSec) < 0.08 && video.readyState >= 2) {
            done(true);
          } else {
            video.currentTime = timeSec;
          }
        } catch {
          done(false);
        }
      });
      const seekOk = await withTimeout(seekPromise, MEDIA_CALLBACK_TIMEOUT_MS, false);
      video.onseeked = null;
      video.onerror = null;

      if (!seekOk || !ctx || !canvas) {
        await yieldToMain();
        continue;
      }
      try {
        const w = video.videoWidth || 320;
        const h = video.videoHeight || 180;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(16, Math.round(w * scale));
        const ch = Math.max(16, Math.round(h * scale));
        canvas.width = cw;
        canvas.height = ch;
        ctx.drawImage(video, 0, 0, cw, ch);

        let sceneChangeScore = 0;
        if (sigCtx) {
          sigCtx.drawImage(canvas, 0, 0, 32, 18);
          const pixels = sigCtx.getImageData(0, 0, 32, 18).data;
          const sig = new Uint8Array(32 * 18);
          for (let p = 0, s = 0; s < sig.length; p += 4, s++) {
            sig[s] = Math.round(pixels[p] * 0.299 + pixels[p + 1] * 0.587 + pixels[p + 2] * 0.114);
          }
          sceneChangeScore = computeSignatureDiff(prevSig, sig);
          prevSig = sig;
        }

        const base64Jpeg = await encodeCanvasToJpegBase64Async(canvas, 0.6, 0.44, 95_000);
        if (base64Jpeg) {
          const tsLabel = formatSecTimestamp(timeSec);
          const changeHint = sceneChangeScore >= 18 ? ' • Sahne değişimi yüksek' : '';
          frames.push({
            label: `[${params.labelPrefix} @ ${tsLabel} (${timeSec.toFixed(1)}s)${changeHint}]`,
            base64Jpeg,
            timeSec,
            sceneChangeScore,
          });
        }
      } catch {
        // Skip unreadable frame without aborting whole video
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
      await yieldToMain();
    }

    return { durationSec: round3(durationSec), frames, wasCappedAtOneHour };
  } catch {
    return {
      durationSec: Math.min(MAX_VIDEO_ANALYSIS_SEC, params.durationHint ?? 0),
      frames: [],
      wasCappedAtOneHour: (params.durationHint ?? 0) > MAX_VIDEO_ANALYSIS_SEC,
    };
  } finally {
    cleanup();
  }
}

/**
 * Lightweight frame sampler for Hybrid mode: seeks ONLY to pre-selected clip peak timestamps
 * (typically 1 small <=512px JPEG per short clip, encoded asynchronously) and immediately
 * disposes decoder resources.
 */
export async function extractFramesAtTimestamps(params: {
  url: string;
  timestampsSec: Array<{ clipId: string; timeSec: number; label: string }>;
  maxDim?: number;
  signal?: AbortSignal;
}): Promise<Array<MultimodalFrame & { clipId: string }>> {
  if (typeof document === 'undefined' || params.timestampsSec.length === 0) {
    return [];
  }

  const maxDim = Math.min(512, Math.max(16, params.maxDim ?? 240));
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.crossOrigin = 'anonymous';
  let canvas: HTMLCanvasElement | null = null;

  const cleanup = () => {
    try {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore cleanup
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  };

  try {
    const loadPromise = new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        video.onloadedmetadata = null;
        video.onerror = null;
        resolve(ok);
      };
      video.onloadedmetadata = () => done(true);
      video.onerror = () => done(false);
      video.src = params.url;
    });
    const loaded = await withTimeout(loadPromise, MEDIA_CALLBACK_TIMEOUT_MS, false);
    video.onloadedmetadata = null;
    video.onerror = null;

    if (!loaded || params.signal?.aborted) {
      return [];
    }

    const dur = Number.isFinite(video.duration) && video.duration > 0.2 ? video.duration : 600;
    canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const results: Array<MultimodalFrame & { clipId: string }> = [];

    for (const entry of params.timestampsSec) {
      if (params.signal?.aborted) break;
      const t = Math.max(0.1, Math.min(Math.max(0.1, dur - 0.15), entry.timeSec));

      const seekPromise = new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          video.onseeked = null;
          video.onerror = null;
          resolve(ok);
        };
        video.onseeked = () => done(true);
        video.onerror = () => done(false);
        try {
          if (Math.abs(video.currentTime - t) < 0.08 && video.readyState >= 2) {
            done(true);
          } else {
            video.currentTime = t;
          }
        } catch {
          done(false);
        }
      });
      const seekOk = await withTimeout(seekPromise, MEDIA_CALLBACK_TIMEOUT_MS, false);
      video.onseeked = null;
      video.onerror = null;

      if (!seekOk || !ctx || !canvas) {
        await yieldToMain();
        continue;
      }
      try {
        const w = video.videoWidth || 240;
        const h = video.videoHeight || 135;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(16, Math.round(w * scale));
        const ch = Math.max(16, Math.round(h * scale));
        canvas.width = cw;
        canvas.height = ch;
        ctx.drawImage(video, 0, 0, cw, ch);
        const base64Jpeg = await encodeCanvasToJpegBase64Async(canvas, 0.56, 0.42, 75_000);
        if (base64Jpeg) {
          results.push({
            clipId: entry.clipId,
            label: entry.label,
            base64Jpeg,
            timeSec: t,
          });
        }
      } catch {
        // Skip unreadable frame safely
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
      await yieldToMain();
    }

    return results;
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

export async function resolveAudioDurationSafe(item: MediaItem): Promise<number> {
  if (item.duration && Number.isFinite(item.duration) && item.duration > 0.2) {
    return item.duration;
  }
  if (typeof Audio !== 'undefined') {
    const probed = await new Promise<number | null>((resolve) => {
      const probe = new Audio();
      probe.preload = 'metadata';
      const timer = window.setTimeout(() => {
        probe.removeAttribute('src');
        resolve(null);
      }, 2500);
      probe.onloadedmetadata = () => {
        window.clearTimeout(timer);
        const dur = Number.isFinite(probe.duration) && probe.duration > 0.2 ? probe.duration : null;
        probe.removeAttribute('src');
        resolve(dur);
      };
      probe.onerror = () => {
        window.clearTimeout(timer);
        resolve(null);
      };
      probe.src = item.url;
    });
    if (probed !== null) return probed;
  }
  try {
    const buf = await decodeMediaToMonoAnalysisBuffer(item.url, { targetSampleRate: 16000 });
    return Math.max(0.5, buf.duration);
  } catch {
    return 5;
  }
}

/**
 * Computes lightweight RMS audio energy peaks and dead-silence windows for a video
 * only when the file fits safely within device RAM limits. Releases temp PCM buffer
 * immediately if it exceeds mobile/tablet thresholds.
 */
export async function computeSafeVideoAudioEnergy(params: {
  item: MediaItem;
  durationSec: number;
  sampleTimesSec?: number[];
}): Promise<{
  peakMoments: Array<{ timeSec: number; level: 'high' | 'normal' | 'silent'; rms: number }>;
  silentRanges: Array<{ startSec: number; endSec: number }>;
  analyzed: boolean;
}> {
  const isMobile =
    typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 900;
  const maxBytes = isMobile ? 55 * 1024 * 1024 : 110 * 1024 * 1024;
  const maxDur = isMobile ? 420 : 720;

  if (params.item.size > maxBytes || params.durationSec > maxDur || params.durationSec < 1) {
    return { peakMoments: [], silentRanges: [], analyzed: false };
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const buffer = await decodeMediaToMonoAnalysisBuffer(params.item.url, {
      targetSampleRate: 16000,
      maxDurationSec: maxDur,
    });
    const sr = buffer.sampleRate;
    const ch0 = buffer.getChannelData(0);
    const windowSec = 1.0;
    const winCount = Math.max(1, Math.floor(Math.min(params.durationSec, buffer.duration) / windowSec));
    const bucketRms: number[] = [];
    let avgRms = 0;

    for (let i = 0; i < winCount; i++) {
      const s0 = Math.floor(i * windowSec * sr);
      const s1 = Math.min(buffer.length, Math.floor((i + 1) * windowSec * sr));
      let sumSq = 0;
      let count = 0;
      const step = Math.max(1, Math.floor((s1 - s0) / 400));
      for (let p = s0; p < s1; p += step) {
        const v = ch0[p];
        sumSq += v * v;
        count++;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      bucketRms.push(rms);
      avgRms += rms;
    }
    avgRms /= Math.max(1, bucketRms.length);
    const highThreshold = Math.max(0.06, avgRms * 1.45);
    const silentThreshold = Math.min(0.012, Math.max(0.004, avgRms * 0.28));

    const silentRanges: Array<{ startSec: number; endSec: number }> = [];
    let silStart: number | null = null;
    for (let i = 0; i < bucketRms.length; i++) {
      if (bucketRms[i] <= silentThreshold) {
        if (silStart === null) silStart = i * windowSec;
      } else if (silStart !== null) {
        if (i * windowSec - silStart >= 2.0) {
          silentRanges.push({ startSec: round3(silStart), endSec: round3(i * windowSec) });
        }
        silStart = null;
      }
    }
    if (silStart !== null && bucketRms.length * windowSec - silStart >= 2.0) {
      silentRanges.push({
        startSec: round3(silStart),
        endSec: round3(bucketRms.length * windowSec),
      });
    }

    // Collect top energetic peaks spaced at least 5 seconds apart
    const indexed = bucketRms
      .map((rms, idx) => ({ timeSec: round3(idx * windowSec + 0.5), rms }))
      .filter((x) => x.rms >= highThreshold)
      .sort((a, b) => b.rms - a.rms);

    const peakMoments: Array<{ timeSec: number; level: 'high' | 'normal' | 'silent'; rms: number }> = [];
    for (const item of indexed) {
      if (peakMoments.every((p) => Math.abs(p.timeSec - item.timeSec) >= 5)) {
        peakMoments.push({ timeSec: item.timeSec, level: 'high', rms: round3(item.rms) });
        if (peakMoments.length >= 8) break;
      }
    }
    peakMoments.sort((a, b) => a.timeSec - b.timeSec);

    // Also evaluate explicit sampleTimesSec if requested
    if (params.sampleTimesSec) {
      for (const t of params.sampleTimesSec) {
        const bi = Math.max(0, Math.min(bucketRms.length - 1, Math.floor(t / windowSec)));
        const rms = bucketRms[bi] ?? 0;
        const level: 'high' | 'normal' | 'silent' =
          rms >= highThreshold ? 'high' : rms <= silentThreshold ? 'silent' : 'normal';
        if (peakMoments.every((p) => Math.abs(p.timeSec - t) >= 1.5)) {
          peakMoments.push({ timeSec: round3(t), level, rms: round3(rms) });
        }
      }
    }

    const elapsedMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
    );
    console.info(
      `[WeroImport] Video ses enerjisi (mono ${Math.round(sr / 100) / 10}kHz): ${params.item.name} — ${elapsedMs} ms`
    );

    return {
      peakMoments: peakMoments.slice(0, 14),
      silentRanges: silentRanges.slice(0, 10),
      analyzed: true,
    };
  } catch {
    return { peakMoments: [], silentRanges: [], analyzed: false };
  }
}

/**
 * Memory-safe speech snippet extractor for uploaded videos.
 * Only decodes PCM audio in browser RAM when file size & duration are safely within
 * mobile/desktop memory thresholds, preventing OOM crashes on 1-hour videos.
 */
export async function extractSafeVideoSpeechSummary(params: {
  item: MediaItem;
  durationSec: number;
  groqApiKeys?: string[];
  groqCredentials?: Array<{ apiKey: string; keyId?: string; label?: string }>;
  session?: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<{ speechSummary: string; hasSpeech: boolean; skippedForMemory: boolean }> {
  const dedupedCreds: Array<{ apiKey: string; keyId?: string; label?: string }> = [];
  const seenKeys = new Set<string>();
  const sourceList =
    params.groqCredentials && params.groqCredentials.length > 0
      ? params.groqCredentials
      : (params.groqApiKeys ?? []).map((apiKey) => ({ apiKey }));
  for (const c of sourceList) {
    const clean = c.apiKey.trim();
    if (!clean || seenKeys.has(clean)) continue;
    seenKeys.add(clean);
    if (!isKeyExhaustedInSession(params.session, 'groq', clean)) {
      dedupedCreds.push({ ...c, apiKey: clean });
    }
  }
  if (dedupedCreds.length === 0) {
    return { speechSummary: '', hasSpeech: false, skippedForMemory: false };
  }

  const isNarrowMobile =
    typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 768;
  const maxSafeBytes = isNarrowMobile ? 95 * 1024 * 1024 : 150 * 1024 * 1024;
  const maxSafeDuration = isNarrowMobile ? 600 : 900; // 10 min phone / 15 min desktop PCM guard

  if (params.item.size > maxSafeBytes || params.durationSec > maxSafeDuration) {
    return {
      speechSummary: '',
      hasSpeech: false,
      skippedForMemory: true,
    };
  }

  for (const cred of dedupedCreds) {
    markKeyWorkingInSession(params.session, 'groq', cred.apiKey, true);
    try {
      throwIfAborted(params.signal);
      const segments = await transcribeWithGroqWhisper({
        apiKey: cred.apiKey,
        mediaId: params.item.id,
        mediaUrl: params.item.url,
        fileName: params.item.name,
        language: 'tr',
        sourceStartSec: 0,
        durationSec: Math.min(params.durationSec, 480),
        timelineOffsetSec: 0,
        maxWordsPerSegment: 7,
        signal: params.signal,
      });

      markKeyWorkingInSession(params.session, 'groq', cred.apiKey, false);
      if (segments.length === 0) {
        return { speechSummary: '', hasSpeech: false, skippedForMemory: false };
      }

      const lines = segments.slice(0, 60).map((seg) => {
        const txt = seg.words.map((w) => w.text).join(' ');
        return `  ${formatSecTimestamp(seg.startSec)}-${formatSecTimestamp(seg.endSec)} (${seg.startSec.toFixed(1)}-${seg.endSec.toFixed(1)}s): ${txt}`;
      });
      return {
        speechSummary: lines.join('\n'),
        hasSpeech: true,
        skippedForMemory: false,
      };
    } catch (err) {
      if (params.signal?.aborted) {
        markKeyWorkingInSession(params.session, 'groq', cred.apiKey, false);
        throw err;
      }
      const marked = markKeyExhaustedIfFatal(params.session, 'groq', cred.apiKey, err, {
        keyId: cred.keyId,
        label: cred.label,
      });
      if (!marked) {
        markKeyWorkingInSession(params.session, 'groq', cred.apiKey, false);
      }
      // Continue trying remaining healthy Groq keys in the pool before falling back locally
      continue;
    }
  }

  return { speechSummary: '', hasSpeech: false, skippedForMemory: false };
}
