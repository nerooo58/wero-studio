import { createId } from '../presets';
import { decodeMediaToAudioBuffer, sliceAudioBufferToWavBlob } from './audioAnalysis';
import { distributeWordsInWindow } from './parsers';
import { SubtitleSegment, SubtitleWord } from './types';

export const GROQ_API_KEY_STORAGE_KEY = 'wero_groq_api_key';

const GROQ_TRANSCRIPTION_ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MAX_GROQ_FILE_BYTES = 24 * 1024 * 1024; // 24 MB safe margin under Groq 25 MB limit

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

function buildSegmentsFromGroqResponse(
  data: GroqVerboseResponse,
  timelineOffsetSec: number,
  clipId?: string,
  maxWordsPerSegment = 6
): SubtitleSegment[] {
  const rawWords = Array.isArray(data.words) ? data.words : [];
  const cleanWords: SubtitleWord[] = [];

  for (const w of rawWords) {
    const text = typeof w?.word === 'string' ? w.word.trim() : '';
    if (!text) continue;
    const rawStart = Number(w?.start);
    const rawEnd = Number(w?.end);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;

    const startSec = round3(Math.max(0, timelineOffsetSec + rawStart));
    const endSec = round3(Math.max(startSec + 0.05, timelineOffsetSec + rawEnd));
    cleanWords.push({ text, startSec, endSec });
  }

  // Group real word-level timestamps cleanly into readable segments, breaking on breaths/pauses
  if (cleanWords.length > 0) {
    const segments: SubtitleSegment[] = [];
    let bucket: SubtitleWord[] = [];

    const flush = () => {
      if (bucket.length === 0) return;
      segments.push({
        id: createId('sub'),
        startSec: bucket[0].startSec,
        endSec: Math.max(bucket[0].startSec + 0.12, bucket[bucket.length - 1].endSec),
        words: bucket,
        clipId,
      });
      bucket = [];
    };

    for (const word of cleanWords) {
      const prev = bucket[bucket.length - 1];
      if (prev && (word.startSec - prev.endSec > 0.45 || bucket.length >= maxWordsPerSegment)) {
        flush();
      }
      bucket.push(word);
      if (/[.!?…]$/.test(word.text) && bucket.length >= 2) {
        flush();
      }
    }
    flush();
    return segments;
  }

  // Fallback if provider returned segments without word granularity
  const rawSegs = Array.isArray(data.segments) ? data.segments : [];
  const segList: SubtitleSegment[] = [];
  for (const seg of rawSegs) {
    const text = typeof seg?.text === 'string' ? seg.text.trim() : '';
    const s = Number(seg?.start);
    const e = Number(seg?.end);
    if (!text || !Number.isFinite(s) || !Number.isFinite(e)) continue;
    const tokens = text.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const startSec = round3(Math.max(0, timelineOffsetSec + s));
    const endSec = round3(Math.max(startSec + 0.25, timelineOffsetSec + e));
    segList.push({
      id: createId('sub'),
      startSec,
      endSec,
      words: distributeWordsInWindow(tokens, startSec, endSec),
      clipId,
    });
  }
  return segList;
}

export interface TranscribeWithGroqParams {
  apiKey: string;
  mediaId: string;
  mediaUrl: string;
  fileName: string;
  language?: 'tr' | 'auto';
  /** If transcribing a specific trimmed speech clip */
  sourceStartSec?: number;
  durationSec?: number;
  timelineOffsetSec?: number;
  clipId?: string;
  maxWordsPerSegment?: number;
}

export async function transcribeWithGroqWhisper(
  params: TranscribeWithGroqParams
): Promise<SubtitleSegment[]> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new Error('Lütfen önce kendi ücretsiz Groq API anahtarınızı girin.');
  }

  let uploadBlob: Blob;
  let uploadName = params.fileName || 'audio.wav';
  const offsetSec = Math.max(0, params.timelineOffsetSec ?? 0);

  if (
    params.sourceStartSec !== undefined &&
    params.durationSec !== undefined &&
    params.durationSec > 0.2
  ) {
    // Slice exact trimmed clip into compact 16kHz mono WAV for fast accurate word timestamps
    const buffer = await decodeMediaToAudioBuffer(params.mediaId, params.mediaUrl);
    uploadBlob = sliceAudioBufferToWavBlob(buffer, params.sourceStartSec, params.durationSec, 16000);
    uploadName = 'clip.wav';
  } else {
    const res = await fetch(params.mediaUrl);
    if (!res.ok) {
      throw new Error('Yüklenen ses/video dosyası okunamadı.');
    }
    const rawBlob = await res.blob();
    if (rawBlob.size <= MAX_GROQ_FILE_BYTES) {
      uploadBlob = rawBlob;
    } else {
      const buffer = await decodeMediaToAudioBuffer(params.mediaId, params.mediaUrl);
      uploadBlob = sliceAudioBufferToWavBlob(buffer, 0, buffer.duration, 16000);
      uploadName = 'audio.wav';
    }
  }

  if (uploadBlob.size > MAX_GROQ_FILE_BYTES) {
    throw new Error(
      'Ses parçası 24 MB sınırını aşıyor. Lütfen ses parçasını bölerek daha kısa bölümler halinde analiz edin.'
    );
  }

  const formData = new FormData();
  formData.append('file', uploadBlob, uploadName);
  formData.append('model', 'whisper-large-v3-turbo');
  formData.append('response_format', 'verbose_json');
  formData.append('timestamp_granularities[]', 'word');
  formData.append('timestamp_granularities[]', 'segment');
  if (params.language !== 'auto') {
    formData.append('language', 'tr');
  }

  let response: Response;
  try {
    response = await fetch(GROQ_TRANSCRIPTION_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanKey}`,
      },
      body: formData,
    });
  } catch {
    throw new Error('Groq sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edin.');
  }

  if (!response.ok) {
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
      throw new Error('Groq ücretsiz istek sınırı doldu. Biraz bekleyip tekrar deneyin.');
    }
    if (response.status === 413) {
      throw new Error('Ses dosyası çok büyük. Parçayı bölerek tekrar deneyin.');
    }
    throw new Error(errText || `Groq Whisper hatası (${response.status}).`);
  }

  const payload = (await response.json()) as GroqVerboseResponse;
  const segments = buildSegmentsFromGroqResponse(
    payload,
    offsetSec,
    params.clipId,
    params.maxWordsPerSegment ?? 6
  );

  if (segments.length === 0) {
    throw new Error('Bu ses parçasında konuşma kelimesi algılanamadı.');
  }

  return segments;
}
