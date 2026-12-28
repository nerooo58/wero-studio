import { GoogleGenAI } from '@google/genai';
import { discoverGeminiGenerateModels } from '../subtitles/geminiTranscriber';
import { transcribeWithGroqWhisper } from '../subtitles/groqTranscriber';
import { clearCachedAudioBuffer, decodeMediaToAudioBuffer } from '../subtitles/audioAnalysis';
import { MediaItem } from '../types';
import {
  AGENT_DEFINITIONS,
  AgentConfigsMap,
  AgentId,
  DirectorProvider,
} from './types';
import {
  buildAgentCredentialPool,
  getAgentSourceShortName,
} from './settings';

export const GROQ_CHAT_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
export const GROQ_MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models';

/** Maximum per-video analysis window supported by Kesit Çıkarıcı (1 hour). */
export const MAX_VIDEO_ANALYSIS_SEC = 3600;

/** Hard timeout for any single LLM API request so hung sockets never lock the pipeline. */
export const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 40_000;

/**
 * Per-run credential health cache: once an API key hits quota/429 or 401/403,
 * it is marked disabled for the rest of this pipeline run so subsequent agents
 * and QA rounds skip it immediately instead of wasting time retrying dead keys.
 */
export interface AgentSessionContext {
  exhaustedKeys: Map<string, string>;
}

export function createAgentSessionContext(): AgentSessionContext {
  return {
    exhaustedKeys: new Map<string, string>(),
  };
}

export function getCredentialKeyId(provider: DirectorProvider, apiKey: string): string {
  return `${provider}:${apiKey.trim()}`;
}

export function isKeyExhaustedInSession(
  session: AgentSessionContext | undefined,
  provider: DirectorProvider,
  apiKey: string
): boolean {
  if (!session) return false;
  return session.exhaustedKeys.has(getCredentialKeyId(provider, apiKey));
}

export function isFatalCredentialError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('rate_limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('sınır') ||
    msg.includes('kota') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('api_key_invalid') ||
    msg.includes('invalid api key') ||
    msg.includes('yetkisiz') ||
    msg.includes('geçersiz')
  );
}

export function markKeyExhaustedIfFatal(
  session: AgentSessionContext | undefined,
  provider: DirectorProvider,
  apiKey: string,
  err: unknown
): boolean {
  if (!session || !isFatalCredentialError(err)) return false;
  const reason = err instanceof Error ? err.message : String(err || 'Kota/yetki hatası');
  session.exhaustedKeys.set(getCredentialKeyId(provider, apiKey), reason);
  return true;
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

const GROQ_PREFERRED_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3-32b',
  'moonshotai/kimi-k2-instruct',
  'llama-3.1-8b-instant',
];

const GROQ_FALLBACK_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-20b',
  'qwen/qwen3-32b',
  'llama-3.1-8b-instant',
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
    lower.includes('api key') ||
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('yetkisiz')
  ) {
    return `${agentPrefix}${label} API anahtarı geçersiz veya eksik. Lütfen AI Ayarları bölümünden kontrol edin.`;
  }
  if (
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate') ||
    lower.includes('resource_exhausted') ||
    lower.includes('sınır')
  ) {
    return `${agentPrefix}${label} ücretsiz istek/kota sınırı doldu. Kısa süre bekleyip tekrar deneyin veya bu ajan için farklı bir anahtar girin.`;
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

export async function discoverGroqDirectorModels(
  apiKey: string,
  signal?: AbortSignal
): Promise<string[]> {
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
      return [...GROQ_FALLBACK_MODELS];
    }

    const payload = (await res.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const activeIds = (payload.data ?? [])
      .filter((m) => m.active !== false && typeof m.id === 'string')
      .map((m) => (m.id || '').trim())
      .filter((id) => id.length > 0 && !isExcludedGroqModel(id));

    if (activeIds.length === 0) {
      return [...GROQ_FALLBACK_MODELS];
    }

    const score = (id: string): number => {
      const idx = GROQ_PREFERRED_MODELS.indexOf(id);
      if (idx >= 0) return idx;
      if (id.includes('llama-4')) return 20;
      if (id.includes('70b')) return 25;
      if (id.includes('qwen')) return 30;
      if (id.includes('gpt-oss')) return 35;
      return 50;
    };

    return Array.from(new Set(activeIds)).sort((a, b) => score(a) - score(b));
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
    return [...GROQ_FALLBACK_MODELS];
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
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ text: string; modelUsed: string }> {
  const cleanKey = params.apiKey.trim();
  const requestTimeoutMs = params.timeoutMs ?? DEFAULT_LLM_REQUEST_TIMEOUT_MS;
  let models: string[];
  try {
    models = await raceWithAbortAndTimeout(
      discoverGeminiGenerateModels(cleanKey, params.signal),
      12_000,
      'Gemini model taraması',
      params.signal
    );
  } catch (err) {
    if (params.signal?.aborted) throw new Error('İşlem iptal edildi.');
    if (isFatalCredentialError(err)) throw err;
    models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  }

  const ai = new GoogleGenAI({ apiKey: cleanKey });
  let lastError: unknown = null;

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

  // Try at most 2 top models for this key; immediately abort model loop on quota/429/401/403/timeout
  for (const model of models.slice(0, 2)) {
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
          return { text, modelUsed: model };
        } catch (err) {
          if (params.signal?.aborted) {
            throw new Error('İşlem iptal edildi.');
          }
          lastError = err;
          const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
          if (
            isFatalCredentialError(err) ||
            linked.didTimeout() ||
            msg.includes('zaman aşım')
          ) {
            throw err;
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
}): Promise<{ ok: true; text: string } | { ok: false; status: number; errText: string }> {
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
  };
  const text = data?.choices?.[0]?.message?.content?.trim() || '';
  if (!text) {
    return { ok: false, status: 500, errText: 'Groq boş yanıt döndürdü.' };
  }
  return { ok: true, text };
}

export async function callGroqText(params: {
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  ultraCompactUserPrompt?: string;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ text: string; modelUsed: string }> {
  const requestTimeoutMs = params.timeoutMs ?? DEFAULT_LLM_REQUEST_TIMEOUT_MS;
  const models = await discoverGroqDirectorModels(params.apiKey, params.signal);
  let lastError: unknown = null;

  // Try at most 3 distinct Groq models per key; break immediately on quota/auth/timeout
  for (const model of models.slice(0, 3)) {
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
          return { text: res.text, modelUsed: model };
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

        // True rate-limit / daily quota exhaustion -> fail key immediately so pool advances
        if (res.status === 429 || lower.includes('rate_limit') || lower.includes('quota')) {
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
          throw new Error(`Groq AI zaman aşımına uğradı (${Math.round(requestTimeoutMs / 1000)} sn).`);
        }
        lastError = err;
        if (isFatalCredentialError(err)) {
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
}

/**
 * Invokes an agent using its full deduplicated credential borrowing pool:
 * own key -> all other agents' keys on the same provider -> alternate provider keys.
 * Skips keys already marked exhausted/invalid in `session` and tries each key at most once.
 */
export async function invokeAgentLLM(params: {
  agentId: AgentId;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys?: { groqApiKey?: string; geminiApiKey?: string };
  systemInstruction: string;
  userPrompt: string;
  compactUserPrompt?: string;
  frames?: MultimodalFrame[];
  frameIntro?: string;
  temperature?: number;
  timeoutMs?: number;
  session?: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<AgentLLMResult> {
  const rawPool = buildAgentCredentialPool(
    params.agentId,
    params.configs,
    params.allowFallback,
    params.legacyKeys
  );

  if (rawPool.length === 0) {
    throw new Error(
      `${getAgentLabel(params.agentId)} için geçerli bir API anahtarı bulunamadı. Lütfen AI Ayarları bölümünden anahtar girin.`
    );
  }

  const attempts = rawPool.filter(
    (c) => !isKeyExhaustedInSession(params.session, c.provider, c.apiKey)
  );

  if (attempts.length === 0) {
    throw new Error(
      `${getAgentLabel(params.agentId)} — Tüm tanımlı API anahtarlarının kotası bu oturumda tükendi veya geçersiz.`
    );
  }

  let lastError: string | null = null;

  for (const cred of attempts) {
    throwIfAborted(params.signal);
    const borrowedNote = cred.isFallbackKey
      ? `Yedek anahtar kullanıldı: ${getAgentSourceShortName(cred.sourceAgentId)} (${
          cred.provider === 'gemini' ? 'Gemini' : 'Groq'
        })`
      : undefined;

    try {
      if (cred.provider === 'gemini') {
        const res = await callGeminiMultimodal({
          apiKey: cred.apiKey,
          systemInstruction: params.systemInstruction,
          userPrompt: params.userPrompt,
          frames: params.frames,
          frameIntro: params.frameIntro,
          timeoutMs: params.timeoutMs,
          signal: params.signal,
        });
        return {
          text: res.text,
          providerUsed: 'gemini',
          modelUsed: res.modelUsed,
          borrowedNote,
        };
      } else {
        const res = await callGroqText({
          apiKey: cred.apiKey,
          systemInstruction: params.systemInstruction,
          userPrompt: params.compactUserPrompt || params.userPrompt,
          ultraCompactUserPrompt: params.compactUserPrompt,
          temperature: params.temperature,
          timeoutMs: params.timeoutMs,
          signal: params.signal,
        });
        return {
          text: res.text,
          providerUsed: 'groq',
          modelUsed: res.modelUsed,
          borrowedNote,
        };
      }
    } catch (err) {
      if (params.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      markKeyExhaustedIfFatal(params.session, cred.provider, cred.apiKey, err);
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

export async function renderImageUrlToJpegBase64(url: string, maxDim = 360): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 1600);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const w = img.naturalWidth || img.width || 1;
        const h = img.naturalHeight || img.height || 1;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(16, Math.round(w * scale));
        const ch = Math.max(16, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, cw, ch);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.66);
        canvas.width = 0;
        canvas.height = 0;
        const comma = dataUrl.indexOf(',');
        resolve(comma >= 0 ? dataUrl.slice(comma + 1) : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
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
 * evenly spaced timestamps, downscales frames to <=320px JPEG, measures lightweight
 * scene-change scores, and immediately frees all video/canvas resources.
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

  const maxDim = params.maxDim ?? 320;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.crossOrigin = 'anonymous';

  const cleanup = () => {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore cleanup errors
    }
  };

  try {
    const metadataLoaded = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(ok);
      };
      const timer = window.setTimeout(() => done(false), 6000);
      video.onloadedmetadata = () => done(true);
      video.onerror = () => done(false);
      video.src = params.url;
    });

    if (!metadataLoaded || params.signal?.aborted) {
      cleanup();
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

    // Adaptive sample count to stay light on phone RAM even for 60-minute videos
    const targetFrameCount =
      durationSec <= 25
        ? Math.max(4, Math.min(8, Math.round(durationSec / 3)))
        : durationSec <= 180
          ? 10
          : durationSec <= 900
            ? 14
            : 16;

    const sampleTimes: number[] = [];
    for (let i = 0; i < targetFrameCount; i++) {
      const frac = targetFrameCount === 1 ? 0.2 : (i + 0.35) / targetFrameCount;
      const t = Math.max(0.1, Math.min(Math.max(0.1, durationSec - 0.2), durationSec * frac));
      sampleTimes.push(round3(t));
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const sigCanvas = document.createElement('canvas');
    sigCanvas.width = 32;
    sigCanvas.height = 18;
    const sigCtx = sigCanvas.getContext('2d');

    const frames: MultimodalFrame[] = [];
    let prevSig: Uint8Array | null = null;

    for (let i = 0; i < sampleTimes.length; i++) {
      if (params.signal?.aborted) break;
      const timeSec = sampleTimes[i];
      params.onSampleProgress?.(i + 1, sampleTimes.length, timeSec);

      const seekOk = await new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(tId);
          video.onseeked = null;
          video.onerror = null;
          resolve(ok);
        };
        const tId = window.setTimeout(() => done(false), 3200);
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

      if (!seekOk || !ctx) continue;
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

        const dataUrl = canvas.toDataURL('image/jpeg', 0.62);
        const comma = dataUrl.indexOf(',');
        if (comma >= 0) {
          const tsLabel = formatSecTimestamp(timeSec);
          const changeHint = sceneChangeScore >= 18 ? ' • Sahne değişimi yüksek' : '';
          frames.push({
            label: `[${params.labelPrefix} @ ${tsLabel} (${timeSec.toFixed(1)}s)${changeHint}]`,
            base64Jpeg: dataUrl.slice(comma + 1),
            timeSec,
            sceneChangeScore,
          });
        }
      } catch {
        // Skip unreadable frame without aborting whole video
      }
    }

    canvas.width = 0;
    canvas.height = 0;
    sigCanvas.width = 0;
    sigCanvas.height = 0;
    cleanup();

    return { durationSec: round3(durationSec), frames, wasCappedAtOneHour };
  } catch {
    cleanup();
    return {
      durationSec: Math.min(MAX_VIDEO_ANALYSIS_SEC, params.durationHint ?? 0),
      frames: [],
      wasCappedAtOneHour: (params.durationHint ?? 0) > MAX_VIDEO_ANALYSIS_SEC,
    };
  }
}

export async function resolveAudioDurationSafe(item: MediaItem): Promise<number> {
  if (item.duration && Number.isFinite(item.duration) && item.duration > 0.2) {
    return item.duration;
  }
  try {
    const buf = await decodeMediaToAudioBuffer(item.id, item.url);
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

  try {
    const buffer = await decodeMediaToAudioBuffer(params.item.id, params.item.url);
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

    // Release temporary video PCM immediately on mobile/tablet so RAM stays lean for export!
    if (isMobile) {
      clearCachedAudioBuffer(params.item.id);
    }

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
  session?: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<{ speechSummary: string; hasSpeech: boolean; skippedForMemory: boolean }> {
  const keys = Array.from(
    new Set((params.groqApiKeys ?? []).map((k) => k.trim()).filter(Boolean))
  ).filter((k) => !isKeyExhaustedInSession(params.session, 'groq', k));
  if (keys.length === 0) {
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

  for (const groqKey of keys) {
    try {
      throwIfAborted(params.signal);
      const segments = await transcribeWithGroqWhisper({
        apiKey: groqKey,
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
      if (params.signal?.aborted) throw err;
      markKeyExhaustedIfFatal(params.session, 'groq', groqKey, err);
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      // Retry next distinct Groq key if quota/rate/auth/timeout error; otherwise stop cleanly
      if (
        isFatalCredentialError(err) ||
        msg.includes('bağlanılamadı') ||
        msg.includes('zaman aşım')
      ) {
        continue;
      }
      break;
    }
  }

  return { speechSummary: '', hasSpeech: false, skippedForMemory: false };
}
