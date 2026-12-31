import { EditingIntentSpec, ResearchFact } from '../aiDirector/types';
import { GEMINI_MODEL } from '../subtitles/geminiTranscriber';
import { MediaItem, StockMediaAttribution, VideoFormat } from '../types';

export const MISSING_STOCK_KEY_MESSAGE =
  "Zero Mod otomatik medya için Ayarlar'dan ücretsiz Pexels veya Pixabay API anahtarı ekleyin";

const PEXELS_API_BASE = 'https://api.pexels.com';
const PIXABAY_API_BASE = 'https://pixabay.com/api';
const MAX_VIDEO_DIMENSION = 1080; // 2 GB RAM protection: strictly cap at 1080p, NEVER 4K
const MIN_DIMENSION_PX = 480;
const MIN_VIDEO_DURATION_SEC = 2;
const MAX_VIDEO_DURATION_SEC = 35;

export const THUMB_SAMPLE_WIDTH = 64;
export const THUMB_SAMPLE_HEIGHT = 36;
export const MAX_CHROMA_RATIO = 0.28; // >28% green/blue screen pixels => REJECT
export const MIN_LUMA_STDDEV = 16; // Nearly flat single-color / empty white-black => REJECT

export const STOCK_BLACKLIST_TERMS: readonly string[] = [
  'green screen',
  'greenscreen',
  'chroma',
  'chroma key',
  'chromakey',
  'blue screen',
  'bluescreen',
  'isolated',
  'transparent',
  'alpha channel',
  'white background',
  'solid background',
  'mockup',
  'placeholder',
  'subscribe',
  'lower third',
  'countdown',
  'template',
  'overlay',
  'sticker',
  'emoji',
  'clipart',
];

const WATERMARK_HINT_RE =
  /\b(watermark|shutterstock|gettyimages|istockphoto|adobe\s*stock|alamy|depositphotos|dreamstime|123rf)\b/i;

const CINEMATIC_ATMOSPHERE_TERMS = [
  'cinematic',
  'documentary',
  'realistic',
  'landscape',
  'dramatic',
] as const;

export interface StockCandidate {
  provider: 'pexels' | 'pixabay';
  id: string;
  kind: 'video' | 'image';
  width: number;
  height: number;
  durationSec?: number;
  downloadUrl: string;
  thumbnailUrl?: string;
  sourceUrl: string;
  author: string;
  authorUrl?: string;
  mimeType: string;
  tags: string;
  isWatermarked?: boolean;
  contrastScore?: number;
}

export interface ThumbnailPixelAnalysis {
  ok: boolean;
  reason?: 'green_screen' | 'blue_screen' | 'low_variance' | 'empty_solid';
  greenRatio: number;
  blueRatio: number;
  lumaStdDev: number;
  meanLuma: number;
  contrastScore: number;
}

export interface TranscriptWindowForStock {
  startSec: number;
  endSec: number;
  text: string;
}

export interface BuildStockQueriesOptions {
  prompt: string;
  intentSpec?: EditingIntentSpec;
  researchFacts?: ResearchFact[];
  transcriptWindows?: TranscriptWindowForStock[];
  targetCount: number;
  geminiApiKey?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface FetchStockMediaOptions {
  prompt: string;
  intentSpec?: EditingIntentSpec;
  researchFacts?: ResearchFact[];
  transcriptWindows?: TranscriptWindowForStock[];
  targetFormat: VideoFormat;
  targetCount: number;
  pexelsApiKey?: string;
  pixabayApiKey?: string;
  geminiApiKey?: string;
  existingMediaUrls?: Set<string>;
  signal?: AbortSignal;
  onProgress?: (info: { current: number; total: number; message: string; detail?: string }) => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  pixelCheckImpl?: (thumbnailUrl: string, signal?: AbortSignal) => Promise<ThumbnailPixelAnalysis | null>;
}

export interface FetchStockMediaResult {
  items: MediaItem[];
  attributions: StockMediaAttribution[];
  queriesUsed: string[];
  missingKeys: boolean;
  warning?: string;
  aborted?: boolean;
  rejectedByBlacklistCount: number;
  rejectedByPixelCount: number;
  fallbackReuseCount: number;
  heroMediaId?: string;
}

const TR_TO_EN_DICT: Array<[RegExp, string]> = [
  [/(?:^|[^a-zçğıöşü])(dinozor|jurassic|tarih\s*öncesi|fosil|t-?rex)/i, 'prehistoric volcano forest fog'],
  [/(?:^|[^a-zçğıöşü])(uzay|evren|galaksi|cosmos)/i, 'deep space galaxy stars'],
  [/(?:^|[^a-zçğıöşü])(kara\s*delik)/i, 'black hole nebula space'],
  [/(?:^|[^a-zçğıöşü])(gezegen|mars|dünya|\bay\b)/i, 'planet earth dramatic space'],
  [/(?:^|[^a-zçğıöşü])(bilim|bilimsel|laboratuvar|deney)/i, 'realistic science laboratory cinematic'],
  [/(?:^|[^a-zçğıöşü])(yapay\s*zeka|robot|otomasyon)/i, 'futuristic technology servers cinematic'],
  [/(?:^|[^a-zçğıöşü])(teknoloji|bilgisayar|yazılım|\bkod\b)/i, 'modern technology workspace realistic'],
  [/(?:^|[^a-zçğıöşü])(tarih|tarihi|antik|müze|osmanlı|roma)/i, 'ancient stone ruins documentary'],
  [/(?:^|[^a-zçğıöşü])(doğa|orman|ağaç|dağ|nehir|şelale)/i, 'dramatic landscape clouds forest'],
  [/(?:^|[^a-zçğıöşü])(deniz|okyanus|sahil|dalga|\bsu\b)/i, 'dramatic ocean waves cinematic'],
  [/(?:^|[^a-zçğıöşü])(şehir|istanbul|sokak|gece|bina)/i, 'city skyline night cinematic'],
  [/(?:^|[^a-zçğıöşü])(yemek|mutfak|kahve|tarif|aşçı)/i, 'realistic cooking kitchen cinematic'],
  [/(?:^|[^a-zçğıöşü])(spor|fitness|koşu|antrenman|gym)/i, 'athlete running training dramatic'],
  [/(?:^|[^a-zçğıöşü])(para|finans|ekonomi|borsa|yatırım|kripto)/i, 'modern finance city skyline'],
  [/(?:^|[^a-zçğıöşü])(kitap|eğitim|ders|okul|öğren)/i, 'library books warm light documentary'],
  [/(?:^|[^a-zçğıöşü])(müzik|konser|stüdyo|gitar|piyano)/i, 'music studio stage lights realistic'],
  [/(?:^|[^a-zçğıöşü])(araba|otomobil|trafik|yol|seyahat|gezi)/i, 'scenic mountain road dramatic'],
  [/(?:^|[^a-zçğıöşü])(oyun|gamer|e-spor)/i, 'dark desk monitor lights realistic'],
  [/(?:^|[^a-zçğıöşü])(sağlık|tıp|doktor|hastane|beyin|kalp)/i, 'medical research microscope realistic'],
  [/(?:^|[^a-zçğıöşü])(iklim|küresel|ısınma|enerji|güneş)/i, 'dramatic sky solar wind landscape'],
  [/(?:^|[^a-zçğıöşü])(güneş|gün\s*batımı|gün\s*doğumu|gökyüzü|bulut)/i, 'dramatic sunset clouds landscape'],
  [/(?:^|[^a-zçğıöşü])(hayvan|kedi|köpek|kuş|vahşi)/i, 'wildlife nature documentary realistic'],
  [/(?:^|[^a-zçğıöşü])(insan|ekip|çalışma|ofis|toplantı)/i, 'office teamwork realistic lighting'],
];

const MOOD_FALLBACK_QUERIES: Array<[RegExp, string]> = [
  [/(dinozor|prehistoric|fosil|jurassic|tarih|ancient|antik|osmanlı|roma|volkan|asteroit|meteor)/i, 'prehistoric volcano forest fog'],
  [/(uzay|space|galaxy|galaksi|planet|gezegen|kara\s*delik|black\s*hole|nebula|yıldız)/i, 'deep space galaxy stars'],
  [/(doğa|nature|orman|forest|dağ|mountain|deniz|ocean|okyanus|hava|bulut|iklim)/i, 'dramatic landscape clouds'],
  [/(bilim|science|teknoloji|technology|\bai\b|yapay\s*zeka|robot|kodlama|cyber)/i, 'dark futuristic city lights'],
  [/(şehir|city|istanbul|sokak|street|ekonomi|finans|finance)/i, 'dramatic city skyline night'],
];

const DEFAULT_CINEMATIC_FALLBACK = 'dramatic landscape clouds';

// Shared reusable tiny offscreen canvas for 2 GB RAM safety
let sharedSampleCanvas: HTMLCanvasElement | null = null;

function isSafeHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function isAllowedStockHost(url: string, provider: 'pexels' | 'pixabay'): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    if (provider === 'pexels') {
      return (
        parsed.hostname === 'api.pexels.com' ||
        parsed.hostname === 'images.pexels.com' ||
        parsed.hostname.endsWith('.pexels.com') ||
        parsed.hostname.endsWith('.pexels.net')
      );
    }
    return parsed.hostname === 'pixabay.com' || parsed.hostname.endsWith('.pixabay.com');
  } catch {
    return false;
  }
}

/**
 * Checks metadata, tags, title, author, and URLs against the strict green-screen / junk blacklist.
 */
export function isBlacklistedStockCandidate(candidate: Pick<
  StockCandidate,
  'tags' | 'author' | 'sourceUrl' | 'downloadUrl' | 'isWatermarked'
>): boolean {
  if (candidate.isWatermarked) return true;
  const haystack = `${candidate.tags || ''} ${candidate.author || ''} ${candidate.sourceUrl || ''} ${candidate.downloadUrl || ''}`
    .toLowerCase()
    .replace(/[-_/+]+/g, ' ');
  if (WATERMARK_HINT_RE.test(haystack)) return true;
  for (const term of STOCK_BLACKLIST_TERMS) {
    if (haystack.includes(term)) return true;
  }
  return false;
}

/**
 * Analyzes raw RGBA pixel buffer from a tiny thumbnail (e.g. 64x36) to reject:
 * - Bright green-screen chroma key (> 28%)
 * - Bright blue-screen chroma key (> 28%)
 * - Nearly flat single-color / empty solid white or black backgrounds (low luminance variance)
 */
export function analyzeThumbnailRgbaPixels(
  data: Uint8ClampedArray | number[],
  width = THUMB_SAMPLE_WIDTH,
  height = THUMB_SAMPLE_HEIGHT
): ThumbnailPixelAnalysis {
  const totalPixels = Math.min(Math.floor(data.length / 4), Math.max(1, width * height));
  if (totalPixels <= 0) {
    return {
      ok: false,
      reason: 'empty_solid',
      greenRatio: 0,
      blueRatio: 0,
      lumaStdDev: 0,
      meanLuma: 0,
      contrastScore: 0,
    };
  }

  let greenCount = 0;
  let blueCount = 0;
  let lumaSum = 0;
  let lumaSqSum = 0;
  let minLuma = 255;
  let maxLuma = 0;
  let opaqueCount = 0;

  for (let i = 0; i < totalPixels; i += 1) {
    const off = i * 4;
    const r = data[off] ?? 0;
    const g = data[off + 1] ?? 0;
    const b = data[off + 2] ?? 0;
    const a = data[off + 3] ?? 255;
    if (a < 32) continue;
    opaqueCount += 1;

    if (g > 165 && g > r * 1.35 && g > b * 1.35) {
      greenCount += 1;
    }
    if (b > 165 && b > r * 1.35 && b > g * 1.35) {
      blueCount += 1;
    }

    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumaSum += luma;
    lumaSqSum += luma * luma;
    if (luma < minLuma) minLuma = luma;
    if (luma > maxLuma) maxLuma = luma;
  }

  if (opaqueCount === 0) {
    return {
      ok: false,
      reason: 'empty_solid',
      greenRatio: 0,
      blueRatio: 0,
      lumaStdDev: 0,
      meanLuma: 0,
      contrastScore: 0,
    };
  }

  const greenRatio = greenCount / opaqueCount;
  const blueRatio = blueCount / opaqueCount;
  const meanLuma = lumaSum / opaqueCount;
  const variance = Math.max(0, lumaSqSum / opaqueCount - meanLuma * meanLuma);
  const lumaStdDev = Math.sqrt(variance);
  const dynamicRange = maxLuma - minLuma;
  const contrastScore = Math.round(Math.min(100, lumaStdDev * 1.1 + dynamicRange * 0.12));

  if (greenRatio > MAX_CHROMA_RATIO) {
    return {
      ok: false,
      reason: 'green_screen',
      greenRatio,
      blueRatio,
      lumaStdDev,
      meanLuma,
      contrastScore,
    };
  }
  if (blueRatio > MAX_CHROMA_RATIO) {
    return {
      ok: false,
      reason: 'blue_screen',
      greenRatio,
      blueRatio,
      lumaStdDev,
      meanLuma,
      contrastScore,
    };
  }
  if (lumaStdDev < MIN_LUMA_STDDEV || (dynamicRange < 42 && (meanLuma > 235 || meanLuma < 20))) {
    return {
      ok: false,
      reason: dynamicRange < 42 ? 'empty_solid' : 'low_variance',
      greenRatio,
      blueRatio,
      lumaStdDev,
      meanLuma,
      contrastScore,
    };
  }

  return {
    ok: true,
    greenRatio,
    blueRatio,
    lumaStdDev,
    meanLuma,
    contrastScore,
  };
}

/**
 * Browser-safe thumbnail pixel pre-check using ONE shared tiny 64x36 canvas.
 * Immediately clears `canvas.width = 0; canvas.height = 0;` after reading pixels for 2 GB RAM safety.
 */
export async function inspectCandidateThumbnailPixels(
  thumbnailUrl: string,
  signal?: AbortSignal
): Promise<ThumbnailPixelAnalysis | null> {
  if (
    !thumbnailUrl ||
    !isSafeHttpsUrl(thumbnailUrl) ||
    signal?.aborted ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined'
  ) {
    return null;
  }

  let img: HTMLImageElement | null = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';

  try {
    const loaded = await new Promise<boolean>((resolve) => {
      if (!img) {
        resolve(false);
        return;
      }
      const timer = setTimeout(() => resolve(false), 4_000);
      const onAbort = () => {
        clearTimeout(timer);
        resolve(false);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      img.onload = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(true);
      };
      img.onerror = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(false);
      };
      img.src = thumbnailUrl;
    });

    if (!loaded || !img || img.naturalWidth <= 0 || img.naturalHeight <= 0 || signal?.aborted) {
      return null;
    }

    if (!sharedSampleCanvas) {
      sharedSampleCanvas = document.createElement('canvas');
    }
    const canvas = sharedSampleCanvas;
    canvas.width = THUMB_SAMPLE_WIDTH;
    canvas.height = THUMB_SAMPLE_HEIGHT;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      return null;
    }

    ctx.drawImage(img, 0, 0, THUMB_SAMPLE_WIDTH, THUMB_SAMPLE_HEIGHT);
    const pixels = ctx.getImageData(0, 0, THUMB_SAMPLE_WIDTH, THUMB_SAMPLE_HEIGHT).data;
    const analysis = analyzeThumbnailRgbaPixels(pixels, THUMB_SAMPLE_WIDTH, THUMB_SAMPLE_HEIGHT);

    // Immediately free canvas backing store (2 GB RAM protection)
    canvas.width = 0;
    canvas.height = 0;
    return analysis;
  } catch {
    // CORS-tainted canvas or offline thumbnail: never crash, return null so metadata rules still guard
    if (sharedSampleCanvas) {
      sharedSampleCanvas.width = 0;
      sharedSampleCanvas.height = 0;
    }
    return null;
  } finally {
    if (img) {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      img = null;
    }
  }
}

/**
 * Enhances an English stock search query with cinematic/realistic atmosphere terms
 * and strips any accidental green-screen/isolated keywords.
 */
export function enhanceStockQueryForCinema(rawQuery: string, seedIdx = 0): string {
  let clean = (rawQuery || '')
    .toLowerCase()
    .replace(/\b(green\s*screen|greenscreen|chroma\s*key|chroma|blue\s*screen|isolated|3d\s*render|transparent|alpha\s*channel|mockup|clipart|sticker|emoji|cartoon|white\s*background|solid\s*background)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) clean = DEFAULT_CINEMATIC_FALLBACK;

  const hasAtmosphere = CINEMATIC_ATMOSPHERE_TERMS.some((term) => clean.includes(term));
  const wordCount = clean.split(' ').filter(Boolean).length;
  if (!hasAtmosphere && wordCount <= 3) {
    const suffix = CINEMATIC_ATMOSPHERE_TERMS[seedIdx % CINEMATIC_ATMOSPHERE_TERMS.length];
    clean = `${clean} ${suffix}`;
  }
  return clean.slice(0, 56).trim();
}

/**
 * Picks a broader 2-word concept query (Tier 2 fallback) from a specific query.
 */
export function broadenQueryToTier2(specificQuery: string): string {
  const stop = new Set([
    'cinematic',
    'documentary',
    'realistic',
    'dramatic',
    'dark',
    'deep',
    'fog',
    'night',
    'modern',
    'ancient',
  ]);
  const words = (specificQuery || '')
    .toLowerCase()
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w));
  if (words.length >= 2) return `${words[0]} ${words[1]}`;
  if (words.length === 1) return `${words[0]} landscape`;
  return 'nature landscape';
}

/**
 * Returns an atmospheric, era-appropriate Tier 3 cinematic fallback query.
 */
export function getTier3MoodFallbackQuery(prompt: string, researchFacts?: ResearchFact[]): string {
  const combined = `${prompt || ''} ${(researchFacts ?? []).map((f) => f.title).join(' ')}`;
  for (const [pattern, query] of MOOD_FALLBACK_QUERIES) {
    if (pattern.test(combined)) return query;
  }
  return DEFAULT_CINEMATIC_FALLBACK;
}

/**
 * Groups spoken subtitle/transcript segments into evenly distributed `[startSec..endSec]`
 * narration windows so Zero Mod fetches & matches stock visuals to the actual spoken story.
 */
export function extractTranscriptWindowsForStockQueries(
  subtitles?: Array<{ startSec: number; endSec: number; words: Array<{ text: string }> }>,
  targetCount = 6
): TranscriptWindowForStock[] {
  if (!Array.isArray(subtitles) || subtitles.length === 0) return [];
  const cleanSegs = subtitles
    .map((s) => ({
      startSec: Number(s.startSec) || 0,
      endSec: Math.max(Number(s.startSec) || 0, Number(s.endSec) || 0),
      text: (s.words ?? []).map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim(),
    }))
    .filter((s) => s.text.length >= 6);
  if (cleanSegs.length === 0) return [];

  const desired = Math.max(1, Math.min(16, Math.round(targetCount)));
  if (cleanSegs.length <= desired) return cleanSegs;

  const chunkSize = cleanSegs.length / desired;
  const windows: TranscriptWindowForStock[] = [];
  for (let i = 0; i < desired; i += 1) {
    const startIdx = Math.floor(i * chunkSize);
    const endIdx = Math.min(cleanSegs.length, Math.max(startIdx + 1, Math.floor((i + 1) * chunkSize)));
    const slice = cleanSegs.slice(startIdx, endIdx);
    if (slice.length === 0) continue;
    windows.push({
      startSec: slice[0].startSec,
      endSec: slice[slice.length - 1].endSec,
      text: slice.map((x) => x.text).join(' ').slice(0, 220).trim(),
    });
  }
  return windows;
}

/**
 * Matches downloaded stock media items directly to each `[startSec..endSec]` narration window
 * using semantic Turkish/English keyword alignment so images match what is actually spoken.
 */
export function matchStockMediaToSceneWindows(params: {
  stockItems: MediaItem[];
  windows: TranscriptWindowForStock[];
}): Array<{ window: TranscriptWindowForStock; mediaId: string; queryHint: string }> {
  const { stockItems, windows } = params;
  if (stockItems.length === 0 || windows.length === 0) return [];

  const tokenize = (text: string): Set<string> => {
    const tokens = (text || '')
      .toLocaleLowerCase('tr-TR')
      .replace(/ğ/g, 'g')
      .replace(/ü/g, 'u')
      .replace(/ş/g, 's')
      .replace(/ı/g, 'i')
      .replace(/ö/g, 'o')
      .replace(/ç/g, 'c')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    return new Set(tokens);
  };

  const itemHints = stockItems.map((it) => {
    const translatedTerms: string[] = [];
    const baseText = `${it.name || ''} ${it.stockAttribution?.author || ''}`;
    const hintText = baseText;
    return { item: it, tokens: tokenize(hintText), raw: translatedTerms.join(' ') || hintText };
  });

  const results: Array<{ window: TranscriptWindowForStock; mediaId: string; queryHint: string }> = [];
  let prevMediaId = '';

  for (let i = 0; i < windows.length; i += 1) {
    const win = windows[i];
    const mappedEn = buildDeterministicStockQueries(win.text, undefined, 2).join(' ');
    const winTokens = tokenize(`${win.text} ${mappedEn}`);

    let bestIdx = i % stockItems.length;
    let bestScore = -1;
    for (let j = 0; j < itemHints.length; j += 1) {
      const candidate = itemHints[j];
      if (stockItems.length > 1 && candidate.item.id === prevMediaId) continue;
      let score = 0;
      for (const tok of winTokens) {
        if (candidate.tokens.has(tok)) score += 3;
      }
      // Gentle positional preference when scores tie so clips flow chronologically
      if (j === i % stockItems.length) score += 0.5;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = j;
      }
    }
    const chosen = stockItems[bestIdx];
    prevMediaId = chosen.id;
    results.push({
      window: win,
      mediaId: chosen.id,
      queryHint: mappedEn,
    });
  }

  return results;
}

/**
 * Deterministic local Turkish-to-English query builder used when Gemini key is absent or fails.
 */
export function buildDeterministicStockQueries(
  prompt: string,
  researchFacts: ResearchFact[] | undefined,
  targetCount: number,
  transcriptWindows?: TranscriptWindowForStock[]
): string[] {
  const queries: string[] = [];
  const seen = new Set<string>();
  const add = (q: string) => {
    const enhanced = enhanceStockQueryForCinema(q, queries.length);
    const key = enhanced.toLowerCase();
    if (enhanced.length < 3 || seen.has(key)) return;
    seen.add(key);
    queries.push(enhanced);
  };

  // Prefer exact per-window [startSec..endSec] narration queries when transcript exists
  if (Array.isArray(transcriptWindows) && transcriptWindows.length > 0) {
    for (const win of transcriptWindows) {
      if (queries.length >= Math.max(2, Math.min(16, targetCount))) break;
      let matched = false;
      for (const [pattern, enQuery] of TR_TO_EN_DICT) {
        pattern.lastIndex = 0;
        if (pattern.test(win.text)) {
          add(enQuery);
          matched = true;
          break;
        }
      }
      if (!matched) {
        const asciiWords = win.text
          .replace(/[^a-zA-Z\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 4);
        if (asciiWords.length >= 2) {
          add(asciiWords.slice(0, 3).join(' '));
        }
      }
    }
  }

  const combined = `${prompt} ${(researchFacts ?? []).map((f) => f.title).join(' ')}`;
  for (const [pattern, enQuery] of TR_TO_EN_DICT) {
    pattern.lastIndex = 0;
    if (pattern.test(combined)) {
      add(enQuery);
    }
  }

  const enFactTitles = (researchFacts ?? [])
    .filter((f) => f.lang === 'en')
    .map((f) => f.title);
  for (const t of enFactTitles) {
    add(t);
  }

  const asciiWords = prompt
    .replace(/[^a-zA-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(
      (w) =>
        w.length >= 4 &&
        !/^(shorts|reels|tiktok|video|youtube|wero|studio|format|dakika|saniye|green|screen|isolated)$/i.test(w)
    );
  if (asciiWords.length > 0) {
    add(asciiWords.slice(0, 3).join(' '));
  }

  if (queries.length === 0) {
    add(getTier3MoodFallbackQuery(prompt, researchFacts));
    add('dramatic sunset clouds landscape');
  }

  return queries.slice(0, Math.max(2, Math.min(16, targetCount)));
}

/**
 * Generates concrete per-scene English stock search queries using ONLY `gemini-3.5-flash-lite`
 * when a Gemini API key is available, falling back deterministically if absent/offline.
 */
export async function buildStockSearchQueries(
  options: BuildStockQueriesOptions
): Promise<string[]> {
  const { prompt, researchFacts, transcriptWindows, targetCount, geminiApiKey, signal } = options;
  const maxQueries = Math.max(2, Math.min(16, targetCount));
  const fallback = buildDeterministicStockQueries(
    prompt,
    researchFacts,
    maxQueries,
    transcriptWindows
  );

  const key = (geminiApiKey ?? '').trim();
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!key || !fetchImpl || signal?.aborted) {
    return fallback;
  }

  const factsText =
    researchFacts && researchFacts.length > 0
      ? researchFacts
          .slice(0, 3)
          .map((f) => `- ${f.title}: ${f.summary.slice(0, 140)}`)
          .join('\n')
      : 'Yok';

  const windowLines =
    transcriptWindows && transcriptWindows.length > 0
      ? transcriptWindows
          .slice(0, maxQueries)
          .map((w) => `[${w.startSec.toFixed(1)}-${w.endSec.toFixed(1)}s] ${w.text.slice(0, 120)}`)
          .join('\n')
      : '';

  const instruction = [
    'Sen bir sinematik stok medya arama uzmanısın. Aşağıdaki Türkçe video fikri, sahne zaman aralıklarındaki anlatım cümleleri ve araştırma özetine göre Pexels/Pixabay araması için gerçekçi, atmosferik İNGİLİZCE arama terimleri üret.',
    windowLines ? 'HER zaman aralığı ([startSec..endSec]) için birebir o cümlede anlatılan görseli yansıtan sorgu üret; rastgele genel sorgu üretme.' : '',
    'KESİN YASAK: ASLA green screen, chroma key, blue screen, isolated, transparent, 3d render isolated, mockup, white background tarzı terimler kullanma.',
    'TERCİH: Uygun olduğunda cinematic, documentary, realistic, landscape, dramatic gibi doğal atmosfer kelimelerini kullan.',
    `Tam olarak ${maxQueries} kısa İngilizce arama ifadesi döndür (her biri 2-4 kelime, yalnızca JSON dizisi: ["query 1","query 2"]). Açıklama yazma.`,
    `Video fikri: ${prompt.slice(0, 400)}`,
    windowLines ? `Anlatım zaman aralıkları:\n${windowLines}` : '',
    `Araştırma özeti:\n${factsText}`,
  ].filter(Boolean).join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: instruction }] }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 240,
          responseMimeType: 'application/json',
        },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const jsonMatch = rawText.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return fallback;
    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed)) return fallback;

    const cleanQueries: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < parsed.length; i += 1) {
      const item = parsed[i];
      if (typeof item !== 'string') continue;
      const q = enhanceStockQueryForCinema(item, i);
      const lower = q.toLowerCase();
      if (q.length >= 3 && !seen.has(lower)) {
        seen.add(lower);
        cleanQueries.push(q);
      }
      if (cleanQueries.length >= maxQueries) break;
    }
    return cleanQueries.length > 0 ? cleanQueries : fallback;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Picks the highest-quality MP4 video variant strictly capped at <= 1080p (NEVER 4K)
 * for 2 GB RAM safety.
 */
export function selectBestCappedPexelsVideoFile(
  files: Array<{
    file_type?: string;
    quality?: string;
    width?: number;
    height?: number;
    link?: string;
  }>,
  targetFormat: VideoFormat
): { link: string; width: number; height: number; mimeType: string } | null {
  const valid = files
    .filter((f) => {
      if (!f.link || !isAllowedStockHost(f.link, 'pexels')) return false;
      const ft = (f.file_type || '').toLowerCase();
      if (ft && !ft.includes('mp4')) return false;
      const w = Number(f.width || 0);
      const h = Number(f.height || 0);
      if (w < MIN_DIMENSION_PX || h < MIN_DIMENSION_PX) return false;
      const shortSide = Math.min(w, h);
      const longSide = Math.max(w, h);
      if (shortSide > MAX_VIDEO_DIMENSION || longSide > 1920) return false;
      return true;
    })
    .map((f) => {
      const w = Number(f.width || 0);
      const h = Number(f.height || 0);
      const isPortrait = h > w;
      const orientBonus =
        targetFormat === '9:16'
          ? isPortrait
            ? 1000
            : 0
          : !isPortrait
            ? 1000
            : 0;
      const shortSide = Math.min(w, h);
      const resScore = shortSide >= 720 ? shortSide : shortSide * 0.7;
      return {
        link: f.link!,
        width: w,
        height: h,
        mimeType: f.file_type || 'video/mp4',
        score: orientBonus + resScore,
      };
    })
    .sort((a, b) => b.score - a.score);

  if (valid.length === 0) return null;
  const best = valid[0];
  return {
    link: best.link,
    width: best.width,
    height: best.height,
    mimeType: best.mimeType,
  };
}

/**
 * Picks the best Pixabay video variant strictly capped at <= 1080p (never 4K).
 */
export function selectBestCappedPixabayVideoFile(
  videos?: Record<string, { url?: string; width?: number; height?: number }>
): { link: string; width: number; height: number } | null {
  if (!videos || typeof videos !== 'object') return null;
  const order = ['medium', 'large', 'small'];
  const candidates: Array<{ link: string; width: number; height: number; score: number }> = [];

  for (const key of order) {
    const v = videos[key];
    if (!v?.url || !isAllowedStockHost(v.url, 'pixabay')) continue;
    const w = Number(v.width || 0);
    const h = Number(v.height || 0);
    if (w < MIN_DIMENSION_PX || h < MIN_DIMENSION_PX) continue;
    const shortSide = Math.min(w, h);
    const longSide = Math.max(w, h);
    if (shortSide > MAX_VIDEO_DIMENSION || longSide > 1920) continue;
    candidates.push({
      link: v.url,
      width: w,
      height: h,
      score: shortSide,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length === 0) return null;
  return {
    link: candidates[0].link,
    width: candidates[0].width,
    height: candidates[0].height,
  };
}

/**
 * Metadata-first scoring & filtering:
 * - Strictly blocks green-screen/chroma-key/isolated/watermark/junk metadata
 * - Strictly rejects > 1080p downloads (2 GB RAM protection)
 * - Strongly prefers matching orientation (`9:16` vertical, `16:9` horizontal)
 * - Deduplicates by `provider:id` and `downloadUrl`
 */
export function scoreAndFilterStockCandidates(
  candidates: StockCandidate[],
  targetFormat: VideoFormat,
  usedIds: Set<string>,
  usedUrls: Set<string>,
  onBlacklistReject?: (c: StockCandidate) => void
): StockCandidate[] {
  const scored: Array<{ c: StockCandidate; score: number }> = [];
  const seenLocal = new Set<string>();

  for (const c of candidates) {
    if (isBlacklistedStockCandidate(c)) {
      onBlacklistReject?.(c);
      continue;
    }
    if (!isSafeHttpsUrl(c.downloadUrl)) continue;
    const uniqueKey = `${c.provider}:${c.id}`;
    if (usedIds.has(uniqueKey) || usedUrls.has(c.downloadUrl) || seenLocal.has(uniqueKey)) {
      continue;
    }
    if (c.width < MIN_DIMENSION_PX || c.height < MIN_DIMENSION_PX) continue;

    const shortSide = Math.min(c.width, c.height);
    const longSide = Math.max(c.width, c.height);
    if (shortSide > MAX_VIDEO_DIMENSION || longSide > 1920) continue;

    if (c.kind === 'video') {
      const dur = c.durationSec ?? 0;
      if (dur < MIN_VIDEO_DURATION_SEC || dur > MAX_VIDEO_DURATION_SEC) continue;
    }

    const ratio = c.width / c.height;
    const isPortrait = ratio <= 0.88;
    const isLandscape = ratio >= 1.12;
    let score = 0;

    if (targetFormat === '9:16') {
      score += isPortrait ? 60 : isLandscape ? 12 : 32;
    } else {
      score += isLandscape ? 60 : isPortrait ? 12 : 32;
    }

    score += c.kind === 'video' ? 18 : 12;
    if (shortSide >= 720 && shortSide <= MAX_VIDEO_DIMENSION) score += 15;
    if (c.provider === 'pexels') score += 5;

    if (c.kind === 'video' && c.durationSec) {
      if (c.durationSec >= 4 && c.durationSec <= 15) score += 12;
      else if (c.durationSec > 20) score -= 5;
    }

    if (typeof c.contrastScore === 'number') {
      score += Math.round(c.contrastScore * 0.25);
    }

    seenLocal.add(uniqueKey);
    scored.push({ c, score });
  }

  return scored.sort((a, b) => b.score - a.score).map((x) => x.c);
}

async function fetchJsonSafely(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<unknown | null> {
  if (!isSafeHttpsUrl(url) || signal?.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

async function searchPexelsCandidates(params: {
  query: string;
  targetFormat: VideoFormat;
  apiKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<StockCandidate[]> {
  const { query, targetFormat, apiKey, fetchImpl, timeoutMs, signal } = params;
  const orient = targetFormat === '9:16' ? 'portrait' : 'landscape';
  const headers = { Authorization: apiKey };
  const out: StockCandidate[] = [];

  const videoUrl = `${PEXELS_API_BASE}/videos/search?query=${encodeURIComponent(
    query
  )}&orientation=${orient}&size=medium&per_page=6`;
  const vJson = (await fetchJsonSafely(videoUrl, headers, fetchImpl, timeoutMs, signal)) as {
    videos?: Array<{
      id: number;
      width?: number;
      height?: number;
      duration?: number;
      image?: string;
      url?: string;
      user?: { name?: string; url?: string };
      video_files?: Array<{
        file_type?: string;
        quality?: string;
        width?: number;
        height?: number;
        link?: string;
      }>;
    }>;
  } | null;

  for (const v of vJson?.videos ?? []) {
    const chosen = selectBestCappedPexelsVideoFile(v.video_files ?? [], targetFormat);
    if (!chosen || !v.url) continue;
    out.push({
      provider: 'pexels',
      id: String(v.id),
      kind: 'video',
      width: chosen.width,
      height: chosen.height,
      durationSec: Number(v.duration ?? 0),
      downloadUrl: chosen.link,
      thumbnailUrl: typeof v.image === 'string' && isSafeHttpsUrl(v.image) ? v.image : undefined,
      sourceUrl: v.url,
      author: v.user?.name || 'Pexels Creator',
      authorUrl: v.user?.url,
      mimeType: chosen.mimeType,
      tags: query,
    });
  }

  const photoUrl = `${PEXELS_API_BASE}/v1/search?query=${encodeURIComponent(
    query
  )}&orientation=${orient}&per_page=5`;
  const pJson = (await fetchJsonSafely(photoUrl, headers, fetchImpl, timeoutMs, signal)) as {
    photos?: Array<{
      id: number;
      width?: number;
      height?: number;
      url?: string;
      photographer?: string;
      photographer_url?: string;
      alt?: string;
      src?: { large2x?: string; large?: string; medium?: string; tiny?: string };
    }>;
  } | null;

  for (const p of pJson?.photos ?? []) {
    const link = p.src?.large || p.src?.large2x;
    if (!link || !isAllowedStockHost(link, 'pexels') || !p.url) continue;
    const rawW = Number(p.width || 1280);
    const rawH = Number(p.height || 720);
    const scale = Math.min(1, MAX_VIDEO_DIMENSION / Math.max(1, Math.min(rawW, rawH)));
    const thumb = p.src?.tiny || p.src?.medium || link;
    out.push({
      provider: 'pexels',
      id: `p_${p.id}`,
      kind: 'image',
      width: Math.round(rawW * scale),
      height: Math.round(rawH * scale),
      downloadUrl: link,
      thumbnailUrl: isSafeHttpsUrl(thumb) ? thumb : undefined,
      sourceUrl: p.url,
      author: p.photographer || 'Pexels Photographer',
      authorUrl: p.photographer_url,
      mimeType: 'image/jpeg',
      tags: p.alt || query,
    });
  }

  return out;
}

async function searchPixabayCandidates(params: {
  query: string;
  targetFormat: VideoFormat;
  apiKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<StockCandidate[]> {
  const { query, targetFormat, apiKey, fetchImpl, timeoutMs, signal } = params;
  const out: StockCandidate[] = [];

  const videoUrl = `${PIXABAY_API_BASE}/videos/?key=${encodeURIComponent(
    apiKey
  )}&q=${encodeURIComponent(query)}&per_page=6&safesearch=true`;
  const vJson = (await fetchJsonSafely(videoUrl, {}, fetchImpl, timeoutMs, signal)) as {
    hits?: Array<{
      id: number;
      duration?: number;
      pageURL?: string;
      tags?: string;
      user?: string;
      picture_id?: string;
      videos?: Record<string, { url?: string; width?: number; height?: number; thumbnail?: string }>;
    }>;
  } | null;

  for (const h of vJson?.hits ?? []) {
    const chosen = selectBestCappedPixabayVideoFile(h.videos);
    if (!chosen || !h.pageURL) continue;
    const rawThumb =
      h.videos?.tiny?.thumbnail ||
      h.videos?.small?.thumbnail ||
      h.videos?.medium?.thumbnail ||
      (h.picture_id ? `https://i.vimeocdn.com/video/${h.picture_id}_295x166.jpg` : undefined);
    out.push({
      provider: 'pixabay',
      id: String(h.id),
      kind: 'video',
      width: chosen.width,
      height: chosen.height,
      durationSec: Number(h.duration ?? 0),
      downloadUrl: chosen.link,
      thumbnailUrl: rawThumb && isSafeHttpsUrl(rawThumb) ? rawThumb : undefined,
      sourceUrl: h.pageURL,
      author: h.user || 'Pixabay Creator',
      mimeType: 'video/mp4',
      tags: h.tags || query,
    });
  }

  const orient = targetFormat === '9:16' ? 'vertical' : 'horizontal';
  const photoUrl = `${PIXABAY_API_BASE}/?key=${encodeURIComponent(
    apiKey
  )}&q=${encodeURIComponent(query)}&image_type=photo&orientation=${orient}&per_page=5&safesearch=true`;
  const pJson = (await fetchJsonSafely(photoUrl, {}, fetchImpl, timeoutMs, signal)) as {
    hits?: Array<{
      id: number;
      previewURL?: string;
      webformatURL?: string;
      largeImageURL?: string;
      imageWidth?: number;
      imageHeight?: number;
      pageURL?: string;
      tags?: string;
      user?: string;
    }>;
  } | null;

  for (const p of pJson?.hits ?? []) {
    const link = p.largeImageURL || p.webformatURL;
    if (!link || !isAllowedStockHost(link, 'pixabay') || !p.pageURL) continue;
    const rawW = Number(p.imageWidth || 1280);
    const rawH = Number(p.imageHeight || 720);
    const scale = Math.min(1, MAX_VIDEO_DIMENSION / Math.max(1, Math.min(rawW, rawH)));
    const thumb = p.previewURL || p.webformatURL || link;
    out.push({
      provider: 'pixabay',
      id: `p_${p.id}`,
      kind: 'image',
      width: Math.round(rawW * scale),
      height: Math.round(rawH * scale),
      downloadUrl: link,
      thumbnailUrl: isSafeHttpsUrl(thumb) ? thumb : undefined,
      sourceUrl: p.pageURL,
      author: p.user || 'Pixabay Contributor',
      mimeType: 'image/jpeg',
      tags: p.tags || query,
    });
  }

  return out;
}

async function queryPoolForBothProviders(params: {
  query: string;
  targetFormat: VideoFormat;
  pexelsKey: string;
  pixabayKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<StockCandidate[]> {
  const pool: StockCandidate[] = [];
  if (params.pexelsKey) {
    pool.push(
      ...(await searchPexelsCandidates({
        query: params.query,
        targetFormat: params.targetFormat,
        apiKey: params.pexelsKey,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.timeoutMs,
        signal: params.signal,
      }))
    );
  }
  if (params.pixabayKey) {
    pool.push(
      ...(await searchPixabayCandidates({
        query: params.query,
        targetFormat: params.targetFormat,
        apiKey: params.pixabayKey,
        fetchImpl: params.fetchImpl,
        timeoutMs: params.timeoutMs,
        signal: params.signal,
      }))
    );
  }
  return pool;
}

/**
 * Safely revokes blob object URLs for temporary stock media items (used on Abort or post-export cleanup).
 */
export function cleanupTemporaryStockMedia(items: MediaItem[]): number {
  let cleaned = 0;
  for (const item of items) {
    if (!item.isTemporaryStock) continue;
    if (typeof item.url === 'string' && item.url.startsWith('blob:')) {
      try {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(item.url);
        }
        cleaned += 1;
      } catch {
        // Ignore revoke errors
      }
    }
  }
  return cleaned;
}

/**
 * End-to-end Zero Mod royalty-free stock fetcher with:
 * - Strict green-screen / chroma-key / junk metadata blacklist
 * - Tiny shared 64x36 thumbnail pixel pre-check before video download
 * - 3-tier search fallback (specific -> broader 2-word -> atmospheric cinematic mood)
 * - Highest-contrast clean clip flagged as hero opener
 * - Sequential <=1080p downloads (2 GB RAM safe) + abort cleanup
 */
export async function fetchStockMediaForZeroMode(
  options: FetchStockMediaOptions
): Promise<FetchStockMediaResult> {
  const pexelsKey = (options.pexelsApiKey ?? '').trim();
  const pixabayKey = (options.pixabayApiKey ?? '').trim();

  if (!pexelsKey && !pixabayKey) {
    return {
      items: [],
      attributions: [],
      queriesUsed: [],
      missingKeys: true,
      warning: MISSING_STOCK_KEY_MESSAGE,
      rejectedByBlacklistCount: 0,
      rejectedByPixelCount: 0,
      fallbackReuseCount: 0,
    };
  }

  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) {
    return {
      items: [],
      attributions: [],
      queriesUsed: [],
      missingKeys: false,
      warning: 'Ağ bağlantısı kullanılamıyor.',
      rejectedByBlacklistCount: 0,
      rejectedByPixelCount: 0,
      fallbackReuseCount: 0,
    };
  }

  const targetCount = Math.max(1, Math.min(24, Math.round(options.targetCount || 4)));
  const timeoutMs = options.timeoutMs ?? 12_000;
  const { signal } = options;
  const pixelCheck = options.pixelCheckImpl ?? inspectCandidateThumbnailPixels;

  const queries = await buildStockSearchQueries({
    prompt: options.prompt,
    intentSpec: options.intentSpec,
    researchFacts: options.researchFacts,
    transcriptWindows: options.transcriptWindows,
    targetCount,
    geminiApiKey: options.geminiApiKey,
    signal,
    fetchImpl,
  });

  if (signal?.aborted) {
    return {
      items: [],
      attributions: [],
      queriesUsed: queries,
      missingKeys: false,
      aborted: true,
      rejectedByBlacklistCount: 0,
      rejectedByPixelCount: 0,
      fallbackReuseCount: 0,
    };
  }

  const tier3Query = getTier3MoodFallbackQuery(options.prompt, options.researchFacts);
  const usedIds = new Set<string>();
  const usedUrls = new Set<string>(options.existingMediaUrls ?? []);
  const selectedCandidates: StockCandidate[] = [];
  const allCleanPoolBackup: StockCandidate[] = [];
  const queriesActuallyTried: string[] = [];
  let rejectedByBlacklistCount = 0;
  let rejectedByPixelCount = 0;

  const pickFirstPixelClean = async (ranked: StockCandidate[]): Promise<StockCandidate | null> => {
    for (const cand of ranked.slice(0, 6)) {
      if (signal?.aborted) return null;
      if (cand.thumbnailUrl) {
        const analysis = await pixelCheck(cand.thumbnailUrl, signal);
        if (analysis) {
          if (!analysis.ok) {
            rejectedByPixelCount += 1;
            console.info(
              `[ZeroMod] Aday elendi (piksel: ${analysis.reason}, g=${Math.round(analysis.greenRatio * 100)}%, b=${Math.round(analysis.blueRatio * 100)}%, std=${analysis.lumaStdDev.toFixed(1)}): ${cand.provider}:${cand.id}`
            );
            continue;
          }
          cand.contrastScore = analysis.contrastScore;
        }
      }
      return cand;
    }
    return null;
  };

  // Phase 1: 3-tier metadata + thumbnail pixel pre-check (2 GB RAM safe — zero video bytes loaded yet)
  for (let qi = 0; qi < Math.max(targetCount, queries.length); qi += 1) {
    if (signal?.aborted || selectedCandidates.length >= targetCount) break;
    const baseQuery = queries[qi % queries.length];
    const tierQueries = [
      baseQuery,
      broadenQueryToTier2(baseQuery),
      tier3Query,
    ];

    let pickedForSlot: StockCandidate | null = null;
    for (let tierIdx = 0; tierIdx < tierQueries.length; tierIdx += 1) {
      if (signal?.aborted) break;
      const tq = tierQueries[tierIdx];
      if (!tq) continue;
      if (!queriesActuallyTried.includes(tq)) queriesActuallyTried.push(tq);

      const pool = await queryPoolForBothProviders({
        query: tq,
        targetFormat: options.targetFormat,
        pexelsKey,
        pixabayKey,
        fetchImpl,
        timeoutMs,
        signal,
      });

      const ranked = scoreAndFilterStockCandidates(
        pool,
        options.targetFormat,
        usedIds,
        usedUrls,
        () => {
          rejectedByBlacklistCount += 1;
        }
      );

      if (ranked.length === 0) {
        console.info(`[ZeroMod] Kademe ${tierIdx + 1} sorgusu temiz sonuç vermedi: "${tq}"`);
        continue;
      }

      const clean = await pickFirstPixelClean(ranked);
      if (clean) {
        pickedForSlot = clean;
        allCleanPoolBackup.push(...ranked.filter((c) => c.id !== clean.id && !isBlacklistedStockCandidate(c)));
        if (tierIdx > 0) {
          console.info(`[ZeroMod] Kademe ${tierIdx + 1} yedek sorgusuyla temiz medya bulundu: "${tq}"`);
        }
        break;
      }
    }

    if (pickedForSlot) {
      usedIds.add(`${pickedForSlot.provider}:${pickedForSlot.id}`);
      usedUrls.add(pickedForSlot.downloadUrl);
      selectedCandidates.push(pickedForSlot);
    }
  }

  // If fewer clean unique candidates than targetCount, pull additional verified items from backup pool
  if (selectedCandidates.length < targetCount && allCleanPoolBackup.length > 0 && !signal?.aborted) {
    const extraRanked = scoreAndFilterStockCandidates(
      allCleanPoolBackup,
      options.targetFormat,
      usedIds,
      usedUrls
    );
    for (const cand of extraRanked) {
      if (selectedCandidates.length >= targetCount || signal?.aborted) break;
      if (cand.thumbnailUrl) {
        const analysis = await pixelCheck(cand.thumbnailUrl, signal);
        if (analysis && !analysis.ok) {
          rejectedByPixelCount += 1;
          continue;
        }
        if (analysis) cand.contrastScore = analysis.contrastScore;
      }
      usedIds.add(`${cand.provider}:${cand.id}`);
      usedUrls.add(cand.downloadUrl);
      selectedCandidates.push(cand);
    }
  }

  if (signal?.aborted) {
    return {
      items: [],
      attributions: [],
      queriesUsed: queriesActuallyTried,
      missingKeys: false,
      aborted: true,
      rejectedByBlacklistCount,
      rejectedByPixelCount,
      fallbackReuseCount: 0,
    };
  }

  if (selectedCandidates.length === 0) {
    return {
      items: [],
      attributions: [],
      queriesUsed: queriesActuallyTried,
      missingKeys: false,
      warning: 'Konuyla eşleşen temiz telifsiz stok medya bulunamadı.',
      rejectedByBlacklistCount,
      rejectedByPixelCount,
      fallbackReuseCount: 0,
    };
  }

  // Put the highest-contrast clean candidate first for a dramatic 3-second opening hook
  let heroIdx = 0;
  let bestHeroScore = -1;
  for (let i = 0; i < selectedCandidates.length; i += 1) {
    const s = (selectedCandidates[i].contrastScore ?? 50) + (selectedCandidates[i].kind === 'video' ? 12 : 0);
    if (s > bestHeroScore) {
      bestHeroScore = s;
      heroIdx = i;
    }
  }
  if (heroIdx > 0) {
    const [hero] = selectedCandidates.splice(heroIdx, 1);
    selectedCandidates.unshift(hero);
  }

  // Phase 2: Sequential one-by-one download (2 GB RAM protection)
  const items: MediaItem[] = [];
  const attributions: StockMediaAttribution[] = [];

  for (let i = 0; i < selectedCandidates.length; i += 1) {
    if (signal?.aborted) {
      cleanupTemporaryStockMedia(items);
      return {
        items: [],
        attributions: [],
        queriesUsed: queriesActuallyTried,
        missingKeys: false,
        aborted: true,
        rejectedByBlacklistCount,
        rejectedByPixelCount,
        fallbackReuseCount: 0,
      };
    }

    const cand = selectedCandidates[i];
    options.onProgress?.({
      current: i + 1,
      total: selectedCandidates.length,
      message: `Stok medya indiriliyor: ${i + 1}/${selectedCandidates.length}`,
      detail: `${cand.provider === 'pexels' ? 'Pexels' : 'Pixabay'} · ${cand.kind === 'video' ? 'Video' : 'Fotoğraf'} (${cand.width}×${cand.height})`,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const res = await fetchImpl(cand.downloadUrl, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const blob = await res.blob();
      if (!blob || blob.size === 0) continue;

      const objectUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(blob)
          : cand.downloadUrl;

      const attribution: StockMediaAttribution = {
        provider: cand.provider,
        id: cand.id,
        author: cand.author,
        authorUrl: cand.authorUrl,
        sourceUrl: cand.sourceUrl,
        kind: cand.kind,
      };

      const ext = cand.kind === 'video' ? 'mp4' : 'jpg';
      const cleanLabel = (cand.tags || '').replace(/[^a-zA-Z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 28);
      const item: MediaItem = {
        id: `stock_${cand.provider}_${cand.id}_${Date.now()}_${i}`,
        name: cleanLabel ? `${cleanLabel}.${ext}` : `Stok Sahne ${i + 1}.${ext}`,
        kind: cand.kind,
        mimeType: cand.mimeType || blob.type || (cand.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
        url: objectUrl,
        size: blob.size,
        duration: cand.kind === 'video' ? cand.durationSec : undefined,
        width: cand.width,
        height: cand.height,
        lastModified: Date.now(),
        isTemporaryStock: true,
        stockAttribution: attribution,
      };

      items.push(item);
      attributions.push(attribution);
    } catch {
      if (signal?.aborted) {
        cleanupTemporaryStockMedia(items);
        return {
          items: [],
          attributions: [],
          queriesUsed: queriesActuallyTried,
          missingKeys: false,
          aborted: true,
          rejectedByBlacklistCount,
          rejectedByPixelCount,
          fallbackReuseCount: 0,
        };
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  const fallbackReuseCount =
    items.length > 0 && items.length < targetCount ? targetCount - items.length : 0;
  if (fallbackReuseCount > 0) {
    console.info(
      `[ZeroMod] ${items.length}/${targetCount} benzersiz medya bulundu; kalan ${fallbackReuseCount} sahne odak kırpma (crop/zoom) ile doldurulacak.`
    );
  }

  return {
    items,
    attributions,
    queriesUsed: queriesActuallyTried,
    missingKeys: false,
    warning: items.length === 0 ? 'Stok medyalar indirilemedi; ağ bağlantısını kontrol edin.' : undefined,
    rejectedByBlacklistCount,
    rejectedByPixelCount,
    fallbackReuseCount,
    heroMediaId: items[0]?.id,
  };
}
