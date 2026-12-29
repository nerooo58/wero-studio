import { GoogleGenAI } from '@google/genai';
import { createId } from '../presets';
import { distributeWordsInWindow } from './parsers';
import { SubtitleSegment, SubtitleWord } from './types';

export const GEMINI_API_KEY_STORAGE_KEY = 'wero_gemini_api_key';

const MAX_INLINE_BYTES = 18 * 1024 * 1024; // 18 MB safe inline payload limit

export function loadSavedGeminiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveGeminiKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = key.trim();
    if (trimmed) {
      window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSavedGeminiKey(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Medya dosyası okunamadı.'));
    reader.readAsDataURL(blob);
  });
}

function resolveMimeType(rawMime: string, fileName: string, kind: 'audio' | 'video'): string {
  const clean = (rawMime || '').toLowerCase().trim();
  if (clean) return clean;
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (kind === 'audio') {
    if (ext === 'wav') return 'audio/wav';
    if (ext === 'm4a') return 'audio/m4a';
    if (ext === 'ogg') return 'audio/ogg';
    if (ext === 'webm') return 'audio/webm';
    return 'audio/mp3';
  }
  if (ext === 'webm') return 'video/webm';
  return 'video/mp4';
}

interface RawGeminiWord {
  text?: string;
  startSec?: number;
  endSec?: number;
}

interface RawGeminiSegment {
  text?: string;
  startSec?: number;
  endSec?: number;
  words?: RawGeminiWord[];
}

interface RawGeminiTranscriptResponse {
  segments?: RawGeminiSegment[];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function normalizeGeminiSegments(raw: RawGeminiTranscriptResponse): SubtitleSegment[] {
  const rawList = Array.isArray(raw?.segments) ? raw.segments : [];
  const normalized: SubtitleSegment[] = [];

  for (const item of rawList) {
    const segStart = Number(item?.startSec);
    const segEnd = Number(item?.endSec);
    if (!Number.isFinite(segStart) || !Number.isFinite(segEnd)) continue;

    const safeStart = Math.max(0, round3(segStart));
    const safeEnd = Math.max(round3(safeStart + 0.25), round3(segEnd));

    const rawWords = Array.isArray(item?.words) ? item.words : [];
    const parsedWords: SubtitleWord[] = [];

    for (const w of rawWords) {
      const text = typeof w?.text === 'string' ? w.text.trim() : '';
      if (!text) continue;
      const ws = Number(w?.startSec);
      const we = Number(w?.endSec);
      if (Number.isFinite(ws) && Number.isFinite(we) && we > ws) {
        parsedWords.push({
          text,
          startSec: Math.max(safeStart, round3(ws)),
          endSec: Math.min(safeEnd, Math.max(round3(ws) + 0.05, round3(we))),
        });
      }
    }

    let finalWords = parsedWords;
    if (finalWords.length === 0) {
      const fallbackText =
        typeof item?.text === 'string'
          ? item.text
          : rawWords
              .map((w) => (typeof w?.text === 'string' ? w.text.trim() : ''))
              .filter(Boolean)
              .join(' ');
      const tokens = fallbackText.trim().split(/\s+/).filter(Boolean);
      if (tokens.length === 0) continue;
      finalWords = distributeWordsInWindow(tokens, safeStart, safeEnd);
    }

    normalized.push({
      id: createId('sub'),
      startSec: safeStart,
      endSec: safeEnd,
      words: finalWords,
    });
  }

  return normalized.sort((a, b) => a.startSec - b.startSec);
}

export type ModelTier = 'light' | 'strong';

export const GEMINI_MODEL = 'gemini-3.5-flash-lite';

export function rankGeminiModels(_ids: string[], _tier: ModelTier = 'strong'): string[] {
  return [GEMINI_MODEL];
}

/**
 * Returns the single configured Gemini model (`gemini-3.5-flash-lite`) for all tasks.
 */
export async function discoverGeminiGenerateModels(
  _apiKey: string,
  signal?: AbortSignal,
  _tier: ModelTier = 'strong'
): Promise<string[]> {
  if (signal?.aborted) {
    throw new Error('İşlem iptal edildi.');
  }
  return [GEMINI_MODEL];
}

export interface TranscribeMediaParams {
  apiKey: string;
  mediaUrl: string;
  mimeType: string;
  fileName: string;
  kind: 'audio' | 'video';
}

export async function transcribeMediaWithGemini(
  params: TranscribeMediaParams
): Promise<SubtitleSegment[]> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new Error('Lütfen önce kendi Gemini API anahtarınızı girin.');
  }

  const res = await fetch(params.mediaUrl);
  if (!res.ok) {
    throw new Error('Yüklenen medya dosyası okunamadı.');
  }
  const blob = await res.blob();
  if (blob.size > MAX_INLINE_BYTES) {
    throw new Error(
      'Dosya boyutu 18 MB sınırını aşıyor. Lütfen daha kısa bir ses/video yükleyin veya .srt/.vtt kullanın.'
    );
  }

  const base64Data = await blobToBase64(blob);
  const resolvedMime = resolveMimeType(params.mimeType || blob.type, params.fileName, params.kind);

  const ai = new GoogleGenAI({ apiKey: cleanKey });

  const prompt = [
    'Bu ses/video kaydındaki konuşmaları Türkçe (veya konuşulan dilde) kelimesi kelimesine deşifre et.',
    'Her cümle/ifade segmenti için saniye cinsinden başlangıç (startSec) ve bitiş (endSec) zamanlarını döndür.',
    'Her segmentin içindeki words dizisinde her kelimenin metnini (text), başlangıç saniyesini (startSec) ve bitiş saniyesini (endSec) mümkün olduğunca doğru şekilde belirt.',
    'Sessiz kısımları atla. Zaman damgaları kronolojik sırada ve kesinlikle saniye cinsinden ondalıklı sayı olsun.',
    'Yanıtı yalnızca şu JSON yapısında ver: {"segments":[{"text":"...","startSec":0,"endSec":1.2,"words":[{"text":"...","startSec":0,"endSec":0.4}]}]}',
  ].join(' ');

  let lastError: unknown = null;

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: [
        { text: prompt },
        { inlineData: { data: base64Data, mimeType: resolvedMime } },
      ],
      config: {
        responseMimeType: 'application/json',
      },
    });

    const outputText = (response.text || '').trim();
    if (!outputText) {
      throw new Error('Gemini boş yanıt döndürdü. Kayıtta konuşma sesi bulunamamış olabilir.');
    }

    const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(outputText);
    const rawJson = fenceMatch ? fenceMatch[1].trim() : outputText;
    const sIdx = rawJson.indexOf('{');
    const eIdx = rawJson.lastIndexOf('}');
    const jsonStr = sIdx >= 0 && eIdx > sIdx ? rawJson.slice(sIdx, eIdx + 1) : rawJson;

    const parsed = JSON.parse(jsonStr) as RawGeminiTranscriptResponse;
    const segments = normalizeGeminiSegments(parsed);
    if (segments.length === 0) {
      throw new Error('Konuşma segmenti çıkarılamadı. Farklı bir ses dosyası deneyin.');
    }
    return segments;
  } catch (err) {
    lastError = err;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const lower = rawMsg.toLowerCase();
    if (
      lower.includes('api_key_invalid') ||
      lower.includes('invalid api key') ||
      lower.includes('api key not valid') ||
      lower.includes('401') ||
      lower.includes('403')
    ) {
      throw new Error('Gemini API anahtarı geçersiz veya yetkisiz. Lütfen anahtarınızı kontrol edin.');
    }
  }

  const rawMsg = lastError instanceof Error ? lastError.message : String(lastError || '');
  const lower = rawMsg.toLowerCase();
  if (lower.includes('429') || lower.includes('quota') || lower.includes('rate')) {
    throw new Error('Gemini API istek/kota sınırı aşıldı. Kısa süre sonra tekrar deneyin.');
  }
  if (lastError instanceof Error && lastError.message) {
    throw lastError;
  }
  throw new Error('Ses çözümleme sırasında beklenmeyen bir hata oluştu.');
}

