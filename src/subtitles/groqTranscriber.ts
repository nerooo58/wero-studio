import { computeWavChunkPlan } from '../engine/exportHelpers';
import { createId } from '../presets';
import { decodeMediaToAudioBuffer, sliceAudioBufferToWavWithMeta } from './audioAnalysis';
import { distributeWordsInWindow } from './parsers';
import { SubtitleSegment, SubtitleWord } from './types';

export const GROQ_API_KEY_STORAGE_KEY = 'wero_groq_api_key';
export const GROQ_PROMPT_STORAGE_KEY = 'wero_groq_prompt_hint';

const GROQ_TRANSCRIPTION_ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MAX_GROQ_FILE_BYTES = 24 * 1024 * 1024; // 24 MB safe margin under Groq 25 MB limit
const DEFAULT_TR_PROMPT =
  'Türkçe konuşma ve video anlatımı. Noktalama işaretleri ve yazım kuralları düzgün olsun.';
const DEFAULT_EN_PROMPT =
  'Clear English speech and video narration. Use clean punctuation and accurate spelling.';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function loadSavedGroqKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(GROQ_API_KEY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveGroqKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = key.trim();
    if (trimmed) {
      window.localStorage.setItem(GROQ_API_KEY_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(GROQ_API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function clearSavedGroqKey(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GROQ_API_KEY_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function loadSavedGroqPrompt(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(GROQ_PROMPT_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveGroqPrompt(prompt: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = prompt.trim();
    if (trimmed) {
      window.localStorage.setItem(GROQ_PROMPT_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(GROQ_PROMPT_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

interface GroqWord {
  word?: string;
  start?: number;
  end?: number;
}

interface GroqSegment {
  text?: string;
  start?: number;
  end?: number;
}

interface GroqVerboseResponse {
  text?: string;
  words?: GroqWord[];
  segments?: GroqSegment[];
}

const PHANTOM_HALLUCINATION_RE =
  /^(?:altyazı\s*m\.?k\.?|izlediğiniz\s+için\s+teşekkür(?:ler| ederim)\.?|abone\s+olmayı\s+unutmayın\.?|beğenmeyi\s+unutmayın\.?|thank\s+you\s+for\s+watching\.?|subtitles?\s+by.*|\[?müzik\]?|\(?müzik\)?|\.{2,}|♪+|♫+)$/;

export function isLikelyWhisperHallucination(text: string): boolean {
  const clean = text.trim().toLocaleLowerCase('tr-TR');
  if (!clean) return true;
  return PHANTOM_HALLUCINATION_RE.test(clean);
}

/**
 * Enforces monotonic, non-overlapping word and segment bounds so active karaoke highlights
 * never jump backwards or flicker during high-precision MP4 exports.
 */
export function sanitizeSubtitleSegments(segments: SubtitleSegment[]): SubtitleSegment[] {
  const validSegments: SubtitleSegment[] = [];

  for (const seg of segments) {
    const rawWords = seg.words
      .map((w) => {
        const startSec = round3(Math.max(0, Number.isFinite(w.startSec) ? w.startSec : 0));
        const endSec = round3(Math.max(startSec + 0.04, Number.isFinite(w.endSec) ? w.endSec : startSec + 0.08));
        const next: SubtitleWord = {
          text: w.text.trim(),
          startSec,
          endSec,
        };
        if (w.relStartSec !== undefined && Number.isFinite(w.relStartSec)) {
          next.relStartSec = round3(Math.max(0, w.relStartSec));
        }
        if (w.relEndSec !== undefined && Number.isFinite(w.relEndSec)) {
          next.relEndSec = round3(Math.max(0, w.relEndSec));
        }
        return next;
      })
      .filter((w) => w.text.length > 0)
      .sort((a, b) => a.startSec - b.startSec);

    if (rawWords.length === 0) continue;

    // Resolve overlaps by trimming previous word's end cleanly instead of cascading later words forward!
    const fixedWords: SubtitleWord[] = [];
    for (let i = 0; i < rawWords.length; i++) {
      const curr = { ...rawWords[i] };
      if (i > 0) {
        const prev = fixedWords[fixedWords.length - 1];
        if (curr.startSec < prev.startSec + 0.015) {
          // True duplicate timestamp — place gently right after prev without snowballing future anchors
          const minShift = round3(prev.startSec + 0.02);
          const nudge = round3(minShift - curr.startSec);
          curr.startSec = minShift;
          if (curr.relStartSec !== undefined) {
            curr.relStartSec = round3(Math.max(0, curr.relStartSec + nudge));
          }
          if (curr.endSec < curr.startSec + 0.04) {
            curr.endSec = round3(curr.startSec + 0.04);
            if (curr.relStartSec !== undefined) {
              curr.relEndSec = round3(Math.max(curr.relStartSec + 0.04, (curr.relEndSec ?? curr.relStartSec + 0.04)));
            }
          }
        }
        if (prev.endSec > curr.startSec) {
          const prevOrigEnd = prev.endSec;
          prev.endSec = round3(Math.max(prev.startSec + 0.02, curr.startSec));
          if (prev.relStartSec !== undefined && prev.relEndSec !== undefined) {
            const delta = Math.max(0, prevOrigEnd - prev.endSec);
            prev.relEndSec = round3(Math.max(prev.relStartSec + 0.02, prev.relEndSec - delta));
          }
        }
      }
      if (curr.endSec < curr.startSec + 0.04) {
        curr.endSec = round3(curr.startSec + 0.04);
        if (curr.relStartSec !== undefined) {
          curr.relEndSec = round3(Math.max(curr.relStartSec + 0.04, curr.relEndSec ?? curr.relStartSec + 0.04));
        }
      }
      fixedWords.push(curr);
    }

    const first = fixedWords[0];
    const last = fixedWords[fixedWords.length - 1];
    validSegments.push({
      ...seg,
      startSec: first.startSec,
      endSec: Math.max(round3(first.startSec + 0.08), last.endSec),
      relStartSec: first.relStartSec ?? seg.relStartSec,
      relEndSec: last.relEndSec ?? seg.relEndSec,
      words: fixedWords,
    });
  }

  validSegments.sort((a, b) => a.startSec - b.startSec);

  for (let i = 1; i < validSegments.length; i++) {
    const prev = validSegments[i - 1];
    const curr = validSegments[i];
    if (prev.endSec > curr.startSec) {
      prev.endSec = round3(Math.max(prev.startSec + 0.08, curr.startSec));
      const lastWord = prev.words[prev.words.length - 1];
      if (lastWord && lastWord.endSec > prev.endSec) {
        const trimAmount = Math.max(0, lastWord.endSec - prev.endSec);
        lastWord.endSec = round3(Math.max(lastWord.startSec + 0.03, prev.endSec));
        if (lastWord.relStartSec !== undefined && lastWord.relEndSec !== undefined) {
          lastWord.relEndSec = round3(Math.max(lastWord.relStartSec + 0.03, lastWord.relEndSec - trimAmount));
        }
        if (lastWord.relEndSec !== undefined) {
          prev.relEndSec = lastWord.relEndSec;
        }
      }
    }
  }

  return validSegments;
}

function computeAudioWindowPeakRms(
  buffer: AudioBuffer,
  startSec: number,
  durationSec: number
): number {
  const sr = buffer.sampleRate;
  const s0 = Math.max(0, Math.min(buffer.length - 1, Math.floor(startSec * sr)));
  const len = Math.max(1, Math.min(buffer.length - s0, Math.floor(Math.max(0.04, durationSec) * sr)));
  const chCount = buffer.numberOfChannels;
  const channels: Float32Array[] = [];
  for (let c = 0; c < chCount; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const winSamples = Math.max(1, Math.floor(sr * 0.04));
  let peakRms = 0;
  for (let pos = s0; pos < s0 + len; pos += winSamples) {
    const end = Math.min(s0 + len, pos + winSamples);
    let sumSq = 0;
    let cnt = 0;
    for (let i = pos; i < end; i += 2) {
      let v = 0;
      for (let c = 0; c < chCount; c++) v += channels[c][i];
      v /= chCount;
      sumSq += v * v;
      cnt++;
    }
    const rms = cnt > 0 ? Math.sqrt(sumSq / cnt) : 0;
    if (rms > peakRms) peakRms = rms;
  }
  return peakRms;
}

/**
 * Prevents Whisper from keeping the last word before a pause highlighted across dead silence.
 */
function tightenTrailingWordSilence(
  buffer: AudioBuffer,
  sourceSliceStartSec: number,
  rawStartSec: number,
  rawEndSec: number
): number {
  const span = rawEndSec - rawStartSec;
  if (span <= 0.9) return rawEndSec;

  const sr = buffer.sampleRate;
  const absStart = Math.max(0, sourceSliceStartSec + rawStartSec);
  const s0 = Math.max(0, Math.min(buffer.length - 1, Math.floor(absStart * sr)));
  const sEnd = Math.min(buffer.length, Math.floor((sourceSliceStartSec + rawEndSec) * sr));
  if (sEnd <= s0) return rawEndSec;

  const ch0 = buffer.getChannelData(0);
  const stepSamples = Math.max(1, Math.floor(sr * 0.04));
  let lastActiveSec = rawStartSec + 0.25;

  for (let pos = s0; pos < sEnd; pos += stepSamples) {
    const end = Math.min(sEnd, pos + stepSamples);
    let sumSq = 0;
    let cnt = 0;
    for (let i = pos; i < end; i += 2) {
      const v = ch0[i];
      sumSq += v * v;
      cnt++;
    }
    const rms = cnt > 0 ? Math.sqrt(sumSq / cnt) : 0;
    if (rms >= 0.008) {
      lastActiveSec = rawStartSec + (end - s0) / sr;
    }
  }

  return Math.min(rawEndSec, Math.max(rawStartSec + 0.25, lastActiveSec + 0.14));
}

export function buildSegmentsFromGroqResponse(
  data: GroqVerboseResponse,
  timelineOffsetSec: number,
  options?: {
    clipId?: string;
    maxWordsPerSegment?: number;
    maxCharsPerSegment?: number;
    audioBuffer?: AudioBuffer;
    sourceSliceStartSec?: number;
  }
): SubtitleSegment[] {
  const clipId = options?.clipId;
  const maxWordsPerSegment = Math.max(2, Math.min(10, options?.maxWordsPerSegment ?? 6));
  const maxCharsPerSegment = Math.max(18, Math.min(64, options?.maxCharsPerSegment ?? 40));
  const audioBuffer = options?.audioBuffer;
  const sourceSliceStart = options?.sourceSliceStartSec ?? 0;

  const rawWords = Array.isArray(data.words) ? data.words : [];
  const cleanWords: SubtitleWord[] = [];

  for (const w of rawWords) {
    const text = typeof w?.word === 'string' ? w.word.trim() : '';
    if (!text) continue;
    const rawStart = Number(w?.start);
    let rawEnd = Number(w?.end);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;

    if (audioBuffer) {
      const peakRms = computeAudioWindowPeakRms(
        audioBuffer,
        sourceSliceStart + rawStart,
        Math.max(0.08, rawEnd - rawStart)
      );
      if (isLikelyWhisperHallucination(text) && peakRms < 0.005) {
        continue;
      }
      rawEnd = tightenTrailingWordSilence(audioBuffer, sourceSliceStart, rawStart, rawEnd);
    } else if (isLikelyWhisperHallucination(text) && rawEnd - rawStart > 2.2) {
      continue;
    }

    const startSec = round3(Math.max(0, timelineOffsetSec + rawStart));
    const endSec = round3(Math.max(startSec + 0.04, timelineOffsetSec + rawEnd));
    const relStartSec = round3(Math.max(0, sourceSliceStart + rawStart));
    const relEndSec = round3(Math.max(relStartSec + 0.04, sourceSliceStart + rawEnd));
    cleanWords.push({ text, startSec, endSec, relStartSec, relEndSec });
  }

  // Group real word-level timestamps cleanly into readable segments, breaking on pauses/clauses
  if (cleanWords.length > 0) {
    const segments: SubtitleSegment[] = [];
    let bucket: SubtitleWord[] = [];

    const flush = () => {
      if (bucket.length === 0) return;
      const first = bucket[0];
      const last = bucket[bucket.length - 1];
      segments.push({
        id: createId('sub'),
        startSec: first.startSec,
        endSec: Math.max(first.startSec + 0.1, last.endSec),
        relStartSec: first.relStartSec,
        relEndSec: last.relEndSec,
        words: bucket,
        clipId,
      });
      bucket = [];
    };

    const clauseMinWords = Math.max(3, maxWordsPerSegment - 2);

    for (const word of cleanWords) {
      const prev = bucket[bucket.length - 1];
      const bucketChars = bucket.reduce((sum, bw) => sum + bw.text.length, 0) + Math.max(0, bucket.length - 1);
      const nextChars = bucketChars + (bucket.length > 0 ? 1 : 0) + word.text.length;
      if (
        prev &&
        (word.startSec - prev.endSec > 0.36 ||
          bucket.length >= maxWordsPerSegment ||
          (bucket.length >= 2 && nextChars > maxCharsPerSegment))
      ) {
        flush();
      }
      bucket.push(word);
      if (
        (/[.!?…]$/.test(word.text) && bucket.length >= 1 && (word.endSec - bucket[0].startSec >= 0.45 || bucket.length >= 2)) ||
        (/[,;:]$/.test(word.text) && bucket.length >= clauseMinWords)
      ) {
        flush();
      }
    }
    flush();
    return sanitizeSubtitleSegments(segments);
  }

  // Fallback if provider returned segments without word granularity
  const rawSegs = Array.isArray(data.segments) ? data.segments : [];
  const segList: SubtitleSegment[] = [];
  for (const seg of rawSegs) {
    const text = typeof seg?.text === 'string' ? seg.text.trim() : '';
    const s = Number(seg?.start);
    const e = Number(seg?.end);
    if (!text || !Number.isFinite(s) || !Number.isFinite(e)) continue;
    if (audioBuffer && isLikelyWhisperHallucination(text)) {
      const rms = computeAudioWindowPeakRms(audioBuffer, sourceSliceStart + s, Math.max(0.1, e - s));
      if (rms < 0.005) continue;
    }
    const tokens = text.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const startSec = round3(Math.max(0, timelineOffsetSec + s));
    const endSec = round3(Math.max(startSec + 0.2, timelineOffsetSec + e));
    const relStartSec = round3(Math.max(0, sourceSliceStart + s));
    const relEndSec = round3(Math.max(relStartSec + 0.2, sourceSliceStart + e));
    const distributed = distributeWordsInWindow(tokens, startSec, endSec).map((w) => ({
      ...w,
      relStartSec: round3(Math.max(0, relStartSec + (w.startSec - startSec))),
      relEndSec: round3(Math.max(0, relStartSec + (w.endSec - startSec))),
    }));
    segList.push({
      id: createId('sub'),
      startSec,
      endSec,
      relStartSec,
      relEndSec,
      words: distributed,
      clipId,
    });
  }
  return sanitizeSubtitleSegments(segList);
}

export interface TranscribeWithGroqParams {
  apiKey: string;
  mediaId: string;
  mediaUrl: string;
  fileName: string;
  language?: 'tr' | 'en' | 'auto';
  /** Optional custom vocabulary / proper names / context prompt */
  prompt?: string;
  /** If transcribing a specific trimmed speech clip */
  sourceStartSec?: number;
  durationSec?: number;
  timelineOffsetSec?: number;
  clipId?: string;
  maxWordsPerSegment?: number;
  maxCharsPerSegment?: number;
  signal?: AbortSignal;
  onProgress?: (info: { chunkIndex: number; totalChunks: number }) => void;
}

const GROQ_WHISPER_TIMEOUT_MS = 40_000;

async function sendGroqChunkRequest(options: {
  apiKey: string;
  blob: Blob;
  fileName: string;
  language?: 'tr' | 'en' | 'auto';
  prompt?: string;
  signal?: AbortSignal;
}): Promise<GroqVerboseResponse> {
  const models = ['whisper-large-v3-turbo', 'whisper-large-v3'];
  let lastError: Error | null = null;

  for (const model of models) {
    if (options.signal?.aborted) {
      throw new Error('İşlem iptal edildi.');
    }

    const formData = new FormData();
    formData.append('file', options.blob, options.fileName);
    formData.append('model', model);
    formData.append('response_format', 'verbose_json');
    formData.append('temperature', '0');
    formData.append('timestamp_granularities[]', 'word');
    formData.append('timestamp_granularities[]', 'segment');
    if (options.language === 'en') {
      formData.append('language', 'en');
    } else if (options.language !== 'auto') {
      formData.append('language', 'tr');
    }
    if (options.prompt && options.prompt.trim()) {
      formData.append('prompt', options.prompt.trim().slice(0, 480));
    }

    const controller = new AbortController();
    let timedOut = false;
    const onParentAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, GROQ_WHISPER_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(GROQ_TRANSCRIPTION_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
        },
        body: formData,
        signal: controller.signal,
      });
    } catch {
      globalThis.clearTimeout(timer);
      options.signal?.removeEventListener('abort', onParentAbort);
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      if (timedOut) {
        throw new Error('Groq Whisper isteği zaman aşımına uğradı (timeout).');
      }
      throw new Error('Groq sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edin.');
    } finally {
      globalThis.clearTimeout(timer);
      options.signal?.removeEventListener('abort', onParentAbort);
    }

    if (response.ok) {
      return (await response.json()) as GroqVerboseResponse;
    }

    let errText = '';
    try {
      const errJson = (await response.json()) as { error?: { message?: string } };
      errText = errJson?.error?.message || '';
    } catch {
      errText = '';
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('Groq API anahtarı geçersiz veya yetkisiz. Lütfen anahtarınızı kontrol edin.');
    }
    if (response.status === 429) {
      throw new Error(
        `Groq ücretsiz istek sınırı doldu (429)${errText ? `: ${errText}` : '. Biraz bekleyip tekrar deneyin.'}`
      );
    }
    if (response.status === 413) {
      throw new Error('Ses parçası sunucu boyut sınırını aştı. Lütfen tekrar deneyin.');
    }

    lastError = new Error(errText || `Groq Whisper hatası (${response.status}).`);
    const lower = errText.toLowerCase();
    const isModelAccessErr =
      response.status === 404 ||
      lower.includes('does not exist') ||
      lower.includes('do not have access') ||
      lower.includes('model');
    if (!isModelAccessErr) {
      throw lastError;
    }
  }

  throw lastError ?? new Error('Groq Whisper ses çözümleme başarısız oldu.');
}

export async function transcribeWithGroqWhisper(
  params: TranscribeWithGroqParams
): Promise<SubtitleSegment[]> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new Error('Lütfen önce kendi ücretsiz Groq API anahtarınızı girin.');
  }

  const offsetSec = Math.max(0, params.timelineOffsetSec ?? 0);
  const customPrompt = params.prompt?.trim() || '';
  const basePrompt =
    customPrompt ||
    (params.language === 'en'
      ? DEFAULT_EN_PROMPT
      : params.language !== 'auto'
        ? DEFAULT_TR_PROMPT
        : '');

  let decodedBuffer: AudioBuffer | null = null;
  try {
    decodedBuffer = await decodeMediaToAudioBuffer(params.mediaId, params.mediaUrl);
  } catch {
    decodedBuffer = null;
  }

  const hasTrim =
    params.sourceStartSec !== undefined &&
    params.durationSec !== undefined &&
    params.durationSec > 0.2;

  // Fast direct-file path ONLY for short whole-file uploads when AudioBuffer wasn't needed/available
  if (!decodedBuffer) {
    const res = await fetch(params.mediaUrl);
    if (!res.ok) {
      throw new Error('Yüklenen ses/video dosyası okunamadı.');
    }
    const rawBlob = await res.blob();
    if (rawBlob.size > MAX_GROQ_FILE_BYTES) {
      throw new Error(
        'Ses dosyası 24 MB sınırını aşıyor ve çözümlenemedi. Lütfen ses parçasını bölün.'
      );
    }
    params.onProgress?.({ chunkIndex: 1, totalChunks: 1 });
    const payload = await sendGroqChunkRequest({
      apiKey: cleanKey,
      blob: rawBlob,
      fileName: params.fileName || 'audio.mp3',
      language: params.language,
      prompt: basePrompt,
      signal: params.signal,
    });
    const segments = buildSegmentsFromGroqResponse(payload, offsetSec, {
      clipId: params.clipId,
      maxWordsPerSegment: params.maxWordsPerSegment ?? 6,
      maxCharsPerSegment: params.maxCharsPerSegment,
    });
    if (segments.length === 0) {
      throw new Error('Bu ses parçasında konuşma kelimesi algılanamadı.');
    }
    return segments;
  }

  // Decoded AudioBuffer path: supports trimmed clips AND automatic chunking for arbitrarily long audio
  const sliceStart = hasTrim ? Math.max(0, params.sourceStartSec!) : 0;
  const sliceDuration = hasTrim
    ? Math.min(params.durationSec!, Math.max(0.2, decodedBuffer.duration - sliceStart))
    : decodedBuffer.duration;

  const chunks = computeWavChunkPlan(sliceDuration, 450);
  if (chunks.length === 0) {
    throw new Error('Ses süresi analiz edilemeyecek kadar kısa.');
  }

  const allSegments: SubtitleSegment[] = [];
  let rollingTailContext = '';

  for (const chunk of chunks) {
    if (params.signal?.aborted) {
      throw new Error('İşlem iptal edildi.');
    }
    params.onProgress?.({ chunkIndex: chunk.chunkIndex + 1, totalChunks: chunks.length });
    const chunkSourceStart = sliceStart + chunk.startOffsetSec;
    const wavSlice = sliceAudioBufferToWavWithMeta(
      decodedBuffer,
      chunkSourceStart,
      chunk.durationSec,
      16000
    );

    const chunkPrompt = rollingTailContext
      ? `${customPrompt ? `${customPrompt}. ` : ''}${rollingTailContext}`.trim()
      : basePrompt;

    const payload = await sendGroqChunkRequest({
      apiKey: cleanKey,
      blob: wavSlice.blob,
      fileName: chunks.length > 1 ? `clip-part-${chunk.chunkIndex + 1}.wav` : 'clip.wav',
      language: params.language,
      prompt: chunkPrompt,
      signal: params.signal,
    });

    // Lock chunk offset strictly to the sample-exact WAV slice start so rounding never accumulates
    const exactOffsetFromClipStart = wavSlice.exactStartSec - sliceStart;
    const chunkSegments = buildSegmentsFromGroqResponse(
      payload,
      offsetSec + exactOffsetFromClipStart,
      {
        clipId: params.clipId,
        maxWordsPerSegment: params.maxWordsPerSegment ?? 6,
        maxCharsPerSegment: params.maxCharsPerSegment,
        audioBuffer: decodedBuffer,
        sourceSliceStartSec: wavSlice.exactStartSec,
      }
    );

    if (chunkSegments.length > 0) {
      allSegments.push(...chunkSegments);
      const tailWords = chunkSegments
        .flatMap((s) => s.words.map((w) => w.text))
        .slice(-14)
        .join(' ');
      if (tailWords) rollingTailContext = tailWords;
    }
  }

  const sanitized = sanitizeSubtitleSegments(allSegments);
  if (sanitized.length === 0) {
    throw new Error('Bu ses parçasında konuşma kelimesi algılanamadı.');
  }
  return sanitized;
}
