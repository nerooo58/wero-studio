import { OutputLanguage, Scene } from '../types';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { loadApiPool, maskApiKey } from '../aiDirector/settings';
import { ApiPoolKeyEntry } from '../aiDirector/types';
import {
  isPromptCommandOrLeak,
  sanitizePromptLeak,
  stripPromptCommandSentences,
} from '../aiDirector/promptLeakSanitizer';

/**
 * Single model rule preserved strictly:
 * - Text / planning / vision analysis MUST stay on `gemini-3.5-flash-lite`.
 * - Speech synthesis (TTS) uses the dedicated `gemini-3.8-flash-lite-tts` endpoint ONLY.
 */
export const GEMINI_TEXT_MODEL = 'gemini-3.5-flash-lite' as const;
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts' as const;

export const TTS_VOICES = ['Charon', 'Kore', 'Puck', 'Aoede', 'Fenrir'] as const;
export type TtsVoiceName = (typeof TTS_VOICES)[number];
export const DEFAULT_TTS_VOICE: TtsVoiceName = 'Charon';

export interface TtsVoiceOption {
  id: TtsVoiceName;
  label: string;
  desc: string;
}

export const TTS_VOICE_OPTIONS: TtsVoiceOption[] = [
  { id: 'Charon', label: 'Charon', desc: 'Sakin, akıcı anlatım (Varsayılan)' },
  { id: 'Kore', label: 'Kore', desc: 'Net, doğal kadın sesi' },
  { id: 'Puck', label: 'Puck', desc: 'Dinamik, canlı ton' },
  { id: 'Aoede', label: 'Aoede', desc: 'Yumuşak, hikâye anlatıcısı' },
  { id: 'Fenrir', label: 'Fenrir', desc: 'Güçlü, derin belgesel tonu' },
];

export const TTS_TONES = ['calm', 'energetic', 'curious'] as const;
export type TtsToneId = (typeof TTS_TONES)[number];
export const DEFAULT_TTS_TONE: TtsToneId = 'calm';

export interface TtsToneOption {
  id: TtsToneId;
  label: string;
  promptHintTr: string;
  promptHintEn: string;
}

export const TTS_TONE_OPTIONS: TtsToneOption[] = [
  {
    id: 'calm',
    label: 'Sakin / Anlatım',
    promptHintTr: 'Sakin, akıcı, doğal ve anlaşılır bir belgesel anlatımı tonuyla oku:',
    promptHintEn: 'Read in a calm, fluent, natural documentary narration tone:',
  },
  {
    id: 'energetic',
    label: 'Enerjik',
    promptHintTr: 'Enerjik, akıcı, özgüvenli ve temposu canlı bir YouTube anlatımıyla oku:',
    promptHintEn: 'Read in an energetic, fluent, engaging YouTube narration tone:',
  },
  {
    id: 'curious',
    label: 'Merak Uyandıran',
    promptHintTr: 'Merak uyandıran, gizemli ve izleyiciyi içine çeken doğal bir tonla oku:',
    promptHintEn: 'Read in an intriguing, curious, story-driven natural tone:',
  },
];

export const TTS_QUOTA_FALLBACK_MESSAGE =
  'Günlük TTS kotası doldu veya bağlantı hatası; müzik + altyazı modunda devam edildi.';

export const TTS_NO_KEY_WARNING_MESSAGE =
  'API Havuzunda etkin Gemini anahtarı bulunamadı; müzik + altyazı modunda devam edildi.';

/** Safe single-request budget (~8+ min narration stays in 1 request unless extraordinarily long). */
export const TTS_MAX_SINGLE_CHUNK_CHARS = 7000;
const DEFAULT_PCM_SAMPLE_RATE = 24000;
const DEFAULT_PCM_CHANNELS = 1;
const DEFAULT_PCM_BITS_PER_SAMPLE = 16;

export interface TtsCacheRecord {
  key: string;
  projectId: string;
  textHash: string;
  voiceName: TtsVoiceName;
  tone: TtsToneId;
  language: OutputLanguage;
  durationSec: number;
  sizeBytes: number;
  mimeType: 'audio/wav';
  blob: Blob;
  createdAt: number;
}

export interface TtsCacheAdapter {
  get: (key: string) => Promise<TtsCacheRecord | null>;
  set: (record: TtsCacheRecord) => Promise<void>;
  deleteByProject?: (projectId: string) => Promise<void>;
}

const memoryFallbackCache = new Map<string, TtsCacheRecord>();

let activeCacheAdapter: TtsCacheAdapter = {
  async get(key: string) {
    return memoryFallbackCache.get(key) ?? null;
  },
  async set(record: TtsCacheRecord) {
    memoryFallbackCache.set(record.key, record);
  },
  async deleteByProject(projectId: string) {
    for (const [k, v] of memoryFallbackCache.entries()) {
      if (v.projectId === projectId) {
        memoryFallbackCache.delete(k);
      }
    }
  },
};

export function registerTtsCacheAdapter(adapter: TtsCacheAdapter): void {
  activeCacheAdapter = adapter;
}

export function normalizeTtsVoice(raw?: string | null): TtsVoiceName {
  return TTS_VOICES.includes(raw as TtsVoiceName) ? (raw as TtsVoiceName) : DEFAULT_TTS_VOICE;
}

export function normalizeTtsTone(raw?: string | null): TtsToneId {
  return TTS_TONES.includes(raw as TtsToneId) ? (raw as TtsToneId) : DEFAULT_TTS_TONE;
}

/**
 * User audio priority rule: if the user uploaded their own audio recording/narration,
 * AI TTS MUST NEVER overwrite or replace it.
 */
export function shouldRunTtsForProject(params: {
  ttsEnabled?: boolean;
  hasUserAudio: boolean;
}): boolean {
  if (params.hasUserAudio) return false;
  return Boolean(params.ttsEnabled);
}

/** Deterministic FNV-1a 64-bit hex hash (safe in browser & Node, zero crypto dep). */
export function hashTtsText(input: string): string {
  const normalized = input.replace(/\s+/g, ' ').trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

export function buildTtsCacheKey(params: {
  projectId: string;
  text: string;
  voiceName: TtsVoiceName;
  language: OutputLanguage;
  tone?: TtsToneId;
}): { key: string; textHash: string } {
  const safeProj = (params.projectId || 'global').trim() || 'global';
  const voice = normalizeTtsVoice(params.voiceName);
  const lang: OutputLanguage = params.language === 'en' ? 'en' : 'tr';
  const tone = normalizeTtsTone(params.tone);
  const textHash = hashTtsText(params.text);
  return {
    key: `tts:${safeProj}:${textHash}:${voice}:${lang}:${tone}`,
    textHash,
  };
}

function cleanLineForSpeech(raw: string, language: OutputLanguage): string {
  const text = (raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (isPromptCommandOrLeak(text)) return '';
  const stripped = stripPromptCommandSentences(text);
  const sanitized = sanitizePromptLeak({
    candidate: stripped,
    defaultFallback: '',
    maxLen: 2000,
    outputLanguage: language,
  })
    .replace(/[#*_`~>|[\]]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!sanitized || sanitized.length < 2) return '';
  if (/^(https?:\/\/|www\.)/i.test(sanitized)) return '';
  if (/^(IMG|VID|DSC|Screenshot|PXL)_?\d+/i.test(sanitized)) return '';
  return sanitized;
}

function ensureSentenceEnding(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return '';
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export interface SceneNarrationChunk {
  sceneIndex: number;
  sceneId: string;
  text: string;
}

/**
 * Builds clean, prompt-leak-free narration script aligned strictly to `outputLanguage`.
 * Prefers aligned subtitle text when present; otherwise composes natural sentences from scenes.
 */
export function buildSafeNarrationScript(params: {
  scenes: Scene[];
  subtitles?: SubtitleSegment[];
  outputLanguage: OutputLanguage;
}): { fullText: string; sceneChunks: SceneNarrationChunk[] } {
  const lang: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const seen = new Set<string>();
  const sceneChunks: SceneNarrationChunk[] = [];

  const pushUnique = (sceneIndex: number, sceneId: string, candidate: string) => {
    const cleaned = cleanLineForSpeech(candidate, lang);
    if (!cleaned) return;
    const dedupKey = cleaned.toLowerCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    sceneChunks.push({
      sceneIndex,
      sceneId,
      text: ensureSentenceEnding(cleaned),
    });
  };

  if (params.subtitles && params.subtitles.length > 0) {
    const orderedSubs = [...params.subtitles].sort((a, b) => a.startSec - b.startSec);
    orderedSubs.forEach((seg, idx) => {
      const segText = seg.words.map((w) => w.text).join(' ').trim();
      pushUnique(idx, seg.id || `sub-${idx}`, segText);
    });
  } else {
    params.scenes.forEach((scene, idx) => {
      const parts: string[] = [];
      const titleClean = cleanLineForSpeech(scene.title, lang);
      const subClean = cleanLineForSpeech(scene.subtitle, lang);
      if (titleClean) parts.push(ensureSentenceEnding(titleClean));
      if (subClean && subClean.toLowerCase() !== titleClean.toLowerCase()) {
        parts.push(ensureSentenceEnding(subClean));
      }

      if (scene.type === 'cards') {
        scene.cards.forEach((card) => {
          const ct = cleanLineForSpeech(card.title, lang);
          const cd = cleanLineForSpeech(card.description, lang);
          if (ct) parts.push(ensureSentenceEnding(cd ? `${ct}: ${cd}` : ct));
        });
      } else if (scene.type === 'list') {
        scene.items.forEach((item) => {
          const it = cleanLineForSpeech(item.title, lang);
          const iv = cleanLineForSpeech(item.value, lang);
          if (it) parts.push(ensureSentenceEnding(iv ? `${it} ${iv}` : it));
        });
      } else if (scene.type === 'stat') {
        const valText = `${scene.prefix || ''}${scene.value}${scene.suffix || ''}`.trim();
        const unitClean = cleanLineForSpeech(scene.unitLabel, lang);
        if (valText && unitClean && !parts.join(' ').includes(valText)) {
          parts.push(ensureSentenceEnding(`${valText} ${unitClean}`));
        }
      } else if (scene.type === 'cta') {
        const bridge = scene.endScreenBridgeText
          ? cleanLineForSpeech(scene.endScreenBridgeText, lang)
          : '';
        if (bridge) parts.push(ensureSentenceEnding(bridge));
      }

      const combined = parts.join(' ').trim();
      if (combined) {
        const dedupKey = combined.toLowerCase();
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey);
          sceneChunks.push({
            sceneIndex: idx,
            sceneId: scene.id,
            text: combined,
          });
        }
      }
    });
  }

  return {
    fullText: sceneChunks.map((c) => c.text).join(' ').replace(/\s{2,}/g, ' ').trim(),
    sceneChunks,
  };
}

/**
 * Keeps normal videos (up to ~8 min / 7000 chars) inside ONE single TTS API call
 * to strictly protect daily free TTS quota. Only splits extraordinarily long scripts.
 */
export function splitNarrationForQuotaSafeChunks(
  fullText: string,
  maxChars: number = TTS_MAX_SINGLE_CHUNK_CHARS
): string[] {
  const clean = fullText.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.split(/(?<=[.!?…])\s+/);
  const chunks: string[] = [];
  let current = '';
  for (const s of sentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (!current) {
      current = trimmed;
    } else if (current.length + 1 + trimmed.length <= maxChars) {
      current = `${current} ${trimmed}`;
    } else {
      chunks.push(current);
      current = trimmed;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function parseSampleRateFromMime(mimeType?: string): number {
  if (!mimeType) return DEFAULT_PCM_SAMPLE_RATE;
  const match = mimeType.match(/rate=(\d+)/i);
  const parsed = match ? Number(match[1]) : NaN;
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000
    ? Math.round(parsed)
    : DEFAULT_PCM_SAMPLE_RATE;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const binary = atob(clean);
    const len = binary.length;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  // Node.js fallback (unit tests)
  const buf = Buffer.from(clean, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function readWavMetadata(bytes: Uint8Array): {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataSize: number;
  durationSec: number;
} | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  const wave = String.fromCharCode(
    view.getUint8(8),
    view.getUint8(9),
    view.getUint8(10),
    view.getUint8(11)
  );
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;

  let offset = 12;
  let sampleRate = DEFAULT_PCM_SAMPLE_RATE;
  let channels = DEFAULT_PCM_CHANNELS;
  let bitsPerSample = DEFAULT_PCM_BITS_PER_SAMPLE;
  let dataOffset = 44;
  let dataSize = Math.max(0, bytes.byteLength - 44);

  while (offset + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const size = view.getUint32(offset + 4, true);
    const payloadStart = offset + 8;
    if (id === 'fmt ' && size >= 16 && payloadStart + 16 <= bytes.byteLength) {
      channels = Math.max(1, view.getUint16(payloadStart + 2, true));
      sampleRate = Math.max(8000, view.getUint32(payloadStart + 4, true));
      bitsPerSample = Math.max(8, view.getUint16(payloadStart + 14, true));
    } else if (id === 'data') {
      dataOffset = payloadStart;
      dataSize = Math.min(size, Math.max(0, bytes.byteLength - payloadStart));
      break;
    }
    offset = payloadStart + size + (size % 2);
  }

  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const durationSec = byteRate > 0 ? Math.round((dataSize / byteRate) * 100) / 100 : 0;
  return { sampleRate, channels, bitsPerSample, dataOffset, dataSize, durationSec };
}

/**
 * Wraps raw 16-bit LE PCM bytes into a standard RIFF/WAVE Blob (`audio/wav`)
 * and returns its exact duration without touching OfflineAudioContext.
 */
export function pcm16ToWavBlob(
  pcmBytes: Uint8Array,
  sampleRate: number = DEFAULT_PCM_SAMPLE_RATE,
  channels: number = DEFAULT_PCM_CHANNELS,
  bitsPerSample: number = DEFAULT_PCM_BITS_PER_SAMPLE
): { blob: Blob; durationSec: number; sizeBytes: number } {
  // If Gemini already returned a valid RIFF/WAVE container, keep it directly.
  const existingWav = readWavMetadata(pcmBytes);
  if (existingWav) {
    const exactCopy = new Uint8Array(pcmBytes.byteLength);
    exactCopy.set(pcmBytes);
    return {
      blob: new Blob([exactCopy], { type: 'audio/wav' }),
      durationSec: existingWav.durationSec,
      sizeBytes: exactCopy.byteLength,
    };
  }

  const evenLength = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const wavBuffer = new ArrayBuffer(44 + evenLength);
  const view = new DataView(wavBuffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + evenLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, evenLength, true);

  new Uint8Array(wavBuffer, 44).set(pcmBytes.subarray(0, evenLength));
  const durationSec = byteRate > 0 ? Math.round((evenLength / byteRate) * 100) / 100 : 0;
  return {
    blob: new Blob([wavBuffer], { type: 'audio/wav' }),
    durationSec,
    sizeBytes: wavBuffer.byteLength,
  };
}

/** Concatenates multiple PCM WAV payloads cleanly (only used for rare 8+ min multi-chunk scripts). */
export async function concatWavChunks(
  chunks: Array<{ pcmBytes: Uint8Array; sampleRate: number }>
): Promise<{ blob: Blob; durationSec: number; sizeBytes: number }> {
  if (chunks.length === 0) {
    return pcm16ToWavBlob(new Uint8Array(0), DEFAULT_PCM_SAMPLE_RATE);
  }
  if (chunks.length === 1) {
    return pcm16ToWavBlob(chunks[0].pcmBytes, chunks[0].sampleRate);
  }

  const targetRate = chunks[0].sampleRate || DEFAULT_PCM_SAMPLE_RATE;
  const rawSegments: Uint8Array[] = [];
  let totalBytes = 0;

  for (const c of chunks) {
    const meta = readWavMetadata(c.pcmBytes);
    const payload = meta
      ? c.pcmBytes.subarray(meta.dataOffset, meta.dataOffset + meta.dataSize)
      : c.pcmBytes;
    const evenLen = payload.byteLength - (payload.byteLength % 2);
    const slice = payload.subarray(0, evenLen);
    rawSegments.push(slice);
    totalBytes += evenLen;
  }

  const merged = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const seg of rawSegments) {
    merged.set(seg, cursor);
    cursor += seg.byteLength;
  }
  return pcm16ToWavBlob(merged, targetRate);
}

/** Builds tone instruction prefix strictly matching `outputLanguage`. */
function buildTtsToneDirective(tone: TtsToneId, language: OutputLanguage): string {
  const opt = TTS_TONE_OPTIONS.find((t) => t.id === tone) ?? TTS_TONE_OPTIONS[0];
  return language === 'en' ? opt.promptHintEn : opt.promptHintTr;
}

/**
 * Scales scene & subtitle timings cleanly to the actual synthesized TTS WAV duration
 * without introducing gaps or overlapping subtitle cues.
 */
export function buildTtsSpeechClipAndSubtitles(params: {
  mediaId: string;
  mediaName: string;
  durationSec: number;
  sceneChunks: SceneNarrationChunk[];
  fullText: string;
  scenes: Scene[];
}): {
  speechClip: SpeechClip;
  subtitles: SubtitleSegment[];
  alignedScenes: Scene[];
} {
  const totalDur = Math.max(1, Math.round(params.durationSec * 100) / 100);
  const clipId = `tts-clip-${params.mediaId}`;
  const speechClip: SpeechClip = {
    id: clipId,
    mediaId: params.mediaId,
    name: params.mediaName,
    timelineStartSec: 0,
    sourceStartSec: 0,
    durationSec: totalDur,
    sourceDurationSec: totalDur,
    volume: 1,
    muted: false,
  };

  const chunks =
    params.sceneChunks.length > 0
      ? params.sceneChunks
      : [{ sceneIndex: 0, sceneId: params.scenes[0]?.id || 'scene-0', text: params.fullText }];
  const weights = chunks.map((c) => Math.max(8, c.text.length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;

  let cursor = 0;
  const subtitles: SubtitleSegment[] = chunks.map((chunk, idx) => {
    const share = (weights[idx] / totalWeight) * totalDur;
    const startSec = Math.round(cursor * 100) / 100;
    const isLast = idx === chunks.length - 1;
    const rawEnd = isLast ? totalDur : Math.round(Math.min(totalDur, cursor + share) * 100) / 100;
    const endSec = Math.max(startSec + 0.4, rawEnd);
    cursor = endSec;

    const rawWords = chunk.text.split(/\s+/).filter(Boolean);
    const segDur = Math.max(0.4, endSec - startSec);
    const wordStep = rawWords.length > 0 ? segDur / rawWords.length : segDur;
    const words = rawWords.map((wText, wIdx) => {
      const ws = Math.round((startSec + wIdx * wordStep) * 100) / 100;
      const we = Math.round(
        (wIdx === rawWords.length - 1 ? endSec : startSec + (wIdx + 1) * wordStep) * 100
      ) / 100;
      return {
        text: wText,
        startSec: ws,
        endSec: Math.max(ws + 0.05, we),
        relStartSec: ws,
        relEndSec: Math.max(ws + 0.05, we),
      };
    });

    return {
      id: `tts-sub-${idx + 1}`,
      startSec,
      endSec,
      words,
      clipId,
      relStartSec: startSec,
      relEndSec: endSec,
    };
  });

  // Gently align total scene durations to actual TTS duration (+0.6s breathing room)
  const targetTimelineSec = totalDur + 0.6;
  const currentTotalSec = params.scenes.reduce((acc, s) => acc + Math.max(1, s.duration || 3), 0);
  const alignedScenes: Scene[] =
    params.scenes.length > 0 && currentTotalSec > 0 && Math.abs(targetTimelineSec - currentTotalSec) > 0.8
      ? params.scenes.map((scene) => {
          const ratio = Math.max(1, scene.duration || 3) / currentTotalSec;
          const nextDur = Math.max(2, Math.round(ratio * targetTimelineSec * 10) / 10);
          return { ...scene, duration: nextDur };
        })
      : params.scenes;

  return { speechClip, subtitles, alignedScenes };
}

export interface SynthesizeGeminiTtsParams {
  projectId: string;
  text: string;
  voiceName?: TtsVoiceName;
  tone?: TtsToneId;
  language: OutputLanguage;
  apiPool?: ApiPoolKeyEntry[];
  cacheAdapter?: TtsCacheAdapter;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onLog?: (msg: string) => void;
}

export interface SynthesizeGeminiTtsResult {
  ok: boolean;
  cacheHit: boolean;
  cacheKey: string;
  modelUsed: typeof GEMINI_TTS_MODEL;
  voiceName: TtsVoiceName;
  tone: TtsToneId;
  language: OutputLanguage;
  apiCallsMade: number;
  blob?: Blob;
  durationSec?: number;
  sizeBytes?: number;
  mimeType?: 'audio/wav';
  fallbackToMusicSubtitles: boolean;
  warning?: string;
}

/**
 * Synthesizes natural AI narration via `gemini-3.8-flash-lite-tts`:
 * - Checks disk/IndexedDB cache first (0 API calls on identical text/voice/lang/tone).
 * - Synthesizes the entire script in ONE request (only splits for 8+ min scripts).
 * - Uses ONLY enabled Gemini keys from the user's Central API Pool, masking keys in logs.
 * - Gracefully degrades to music + subtitle mode on 429 quota or network errors.
 */
export async function synthesizeGeminiTts(
  params: SynthesizeGeminiTtsParams
): Promise<SynthesizeGeminiTtsResult> {
  const voiceName = normalizeTtsVoice(params.voiceName);
  const tone = normalizeTtsTone(params.tone);
  const language: OutputLanguage = params.language === 'en' ? 'en' : 'tr';
  const cleanedText = cleanLineForSpeech(params.text, language);
  const { key: cacheKey, textHash } = buildTtsCacheKey({
    projectId: params.projectId,
    text: cleanedText,
    voiceName,
    language,
    tone,
  });

  if (!cleanedText) {
    return {
      ok: false,
      cacheHit: false,
      cacheKey,
      modelUsed: GEMINI_TTS_MODEL,
      voiceName,
      tone,
      language,
      apiCallsMade: 0,
      fallbackToMusicSubtitles: true,
      warning:
        language === 'en'
          ? 'Seslendirilecek temiz metin bulunamadı; müzik + altyazı modunda devam edildi.'
          : 'Seslendirilecek temiz metin bulunamadı; müzik + altyazı modunda devam edildi.',
    };
  }

  const cache = params.cacheAdapter ?? activeCacheAdapter;
  try {
    const cached = await cache.get(cacheKey);
    if (cached && cached.blob && cached.blob.size > 44) {
      params.onLog?.(`[TTS] Önbellek isabeti (${voiceName}/${language}) — 0 yeni API çağrısı`);
      return {
        ok: true,
        cacheHit: true,
        cacheKey,
        modelUsed: GEMINI_TTS_MODEL,
        voiceName,
        tone,
        language,
        apiCallsMade: 0,
        blob: cached.blob,
        durationSec: cached.durationSec,
        sizeBytes: cached.sizeBytes,
        mimeType: 'audio/wav',
        fallbackToMusicSubtitles: false,
      };
    }
  } catch {
    // Cache read failure must never block synthesis.
  }

  const pool = (params.apiPool ?? loadApiPool()).filter(
    (entry) => entry.enabled && entry.provider === 'gemini' && entry.apiKey.trim().length > 0
  );
  if (pool.length === 0) {
    return {
      ok: false,
      cacheHit: false,
      cacheKey,
      modelUsed: GEMINI_TTS_MODEL,
      voiceName,
      tone,
      language,
      apiCallsMade: 0,
      fallbackToMusicSubtitles: true,
      warning: TTS_NO_KEY_WARNING_MESSAGE,
    };
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const chunks = splitNarrationForQuotaSafeChunks(cleanedText, TTS_MAX_SINGLE_CHUNK_CHARS);
  const toneDirective = buildTtsToneDirective(tone, language);
  const pcmChunks: Array<{ pcmBytes: Uint8Array; sampleRate: number }> = [];
  let apiCallsMade = 0;

  for (const chunkText of chunks) {
    let chunkSucceeded = false;
    let lastErrorQuotaOrNet = false;

    for (const entry of pool) {
      if (params.signal?.aborted) {
        return {
          ok: false,
          cacheHit: false,
          cacheKey,
          modelUsed: GEMINI_TTS_MODEL,
          voiceName,
          tone,
          language,
          apiCallsMade,
          fallbackToMusicSubtitles: true,
          warning: TTS_QUOTA_FALLBACK_MESSAGE,
        };
      }

      const masked = maskApiKey(entry.apiKey);
      apiCallsMade += 1;
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`;
        const response = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': entry.apiKey.trim(),
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: `${toneDirective}\n${chunkText}` }],
              },
            ],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName,
                  },
                },
              },
            },
          }),
          signal: params.signal,
        });

        if (response.status === 429 || response.status === 503 || response.status === 500) {
          lastErrorQuotaOrNet = true;
          params.onLog?.(`[TTS] ${masked} -> HTTP ${response.status}, sonraki anahtar deneniyor`);
          continue;
        }
        if (!response.ok) {
          lastErrorQuotaOrNet = true;
          params.onLog?.(`[TTS] ${masked} -> HTTP ${response.status}`);
          continue;
        }

        const payload = (await response.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                inlineData?: { data?: string; mimeType?: string };
              }>;
            };
          }>;
        };
        const inline = payload?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data)
          ?.inlineData;
        if (!inline?.data) {
          lastErrorQuotaOrNet = true;
          params.onLog?.(`[TTS] ${masked} -> boş ses yanıtı`);
          continue;
        }

        const pcmBytes = decodeBase64ToBytes(inline.data);
        const sampleRate = parseSampleRateFromMime(inline.mimeType);
        pcmChunks.push({ pcmBytes, sampleRate });
        chunkSucceeded = true;
        params.onLog?.(`[TTS] ${masked} -> ses üretildi (${GEMINI_TTS_MODEL}, ${voiceName})`);
        break;
      } catch (err) {
        lastErrorQuotaOrNet = true;
        const msg = err instanceof Error ? err.message : 'bağlantı hatası';
        params.onLog?.(`[TTS] ${masked} -> hata: ${msg.slice(0, 80)}`);
      }
    }

    if (!chunkSucceeded) {
      return {
        ok: false,
        cacheHit: false,
        cacheKey,
        modelUsed: GEMINI_TTS_MODEL,
        voiceName,
        tone,
        language,
        apiCallsMade,
        fallbackToMusicSubtitles: true,
        warning: lastErrorQuotaOrNet ? TTS_QUOTA_FALLBACK_MESSAGE : TTS_QUOTA_FALLBACK_MESSAGE,
      };
    }
  }

  const wavResult = await concatWavChunks(pcmChunks);
  const record: TtsCacheRecord = {
    key: cacheKey,
    projectId: params.projectId || 'global',
    textHash,
    voiceName,
    tone,
    language,
    durationSec: wavResult.durationSec,
    sizeBytes: wavResult.sizeBytes,
    mimeType: 'audio/wav',
    blob: wavResult.blob,
    createdAt: Date.now(),
  };

  try {
    await cache.set(record);
  } catch {
    // Cache write failure should not discard generated audio.
  }

  return {
    ok: true,
    cacheHit: false,
    cacheKey,
    modelUsed: GEMINI_TTS_MODEL,
    voiceName,
    tone,
    language,
    apiCallsMade,
    blob: wavResult.blob,
    durationSec: wavResult.durationSec,
    sizeBytes: wavResult.sizeBytes,
    mimeType: 'audio/wav',
    fallbackToMusicSubtitles: false,
  };
}
