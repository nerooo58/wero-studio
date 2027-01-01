import { GoogleGenAI } from '@google/genai';
import { GEMINI_MODEL } from '../subtitles/geminiTranscriber';

/** Model tier hint copied from rulePriority.ts to avoid any dependency on aiDirector/. */
export type AgentModelTier = 'light' | 'strong';

/** Hard timeout for any single LLM API request so hung sockets never lock the pipeline. */
export const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 40_000;

export interface MultimodalFrame {
  label: string;
  base64Jpeg: string;
  timeSec?: number;
  sceneChangeScore?: number;
  audioEnergyLevel?: 'silent' | 'normal' | 'high';
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('İşlem iptal edildi.');
  }
}

/**
 * Deterministic token estimation fallback copied from usageTracker.ts so shared/
 * has zero dependency on aiDirector/.
 */
export function estimateTokens(text: string, frameCount = 0): number {
  const charTokens = text ? Math.ceil(text.length / 3.8) : 0;
  const imageTokens = Math.max(0, Math.round(frameCount)) * 258;
  return charTokens + imageTokens;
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

export function isFatalCredentialError(err: unknown): boolean {
  const cls = classifyCredentialError(err);
  return cls === 'invalid' || cls === 'daily_limit' || cls === 'cooldown';
}

export function createLinkedTimeoutController(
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

export async function raceWithAbortAndTimeout<T>(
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
